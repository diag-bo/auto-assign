/**
 * Kết quả / Vật tư from a PSC to a client, in two halves (supervisor, 2026-10-18):
 *
 *   1. COLLECT — a ONE-STOP job at the PSC, one per (PSC, client), carrying a photo
 *      to-do per booking. A later booking for the same client is APPENDED to it while
 *      the driver has not set off (stop still "Chờ lấy"); after that a new one is made.
 *      PARKED on the proxy at booking — every client's, fixed or smart (2026-11-16) —
 *      and given to the driver of the client's sample pickup, or one within
 *      NEAR_PICKUP_KM, once they are at the PSC (smartCollector / nearCollector).
 *   2. HAND OVER — once that stop is done the driver HOLDS the items. The next sample
 *      pickup at the client that is theirs and not yet started gets a photo to-do
 *      "Giao KQ/VT …". For a smart client the engine puts that pickup on the holder
 *      first (rankWithHolderFirst); a fixed client's driver is the holder anyway.
 *
 * Waiting longer than WAIT_ALERT_MS without being collected puts a KQVT_WAITING row in
 * "Cần xử lý". Once a driver holds the items it does not (2026-12-11, raisesWaitRow).
 *
 * State is one small Redis hash, keyed by the collect job. The engine reads it once a
 * cycle and does nothing else when it is empty.
 *
 * MULTI-LEG (supervisor, 2026-10-25): a client whose default drop-off is not the
 * booking PSC is reached by tracing back from that drop-off along the PSC routes
 * (D014 → D007 → D001). When the booking PSC is on that chain the items RIDE THE
 * RETURN TRIPS down it, one hop at a time — never one whose driver is due off within
 * 30 min, the ride home the cleanup cancels. No job exists until the items reach the
 * drop-off: only then is the collect job made there, given to the client's driver.
 * Until that the item is a list entry with a negative key (waitingKey). Anything else
 * that is not the plain case — a booking PSC off the chain, a D001 client booked at
 * another PSC — gets its collect job unassigned, for the dispatcher. (Since 2026-11-03
 * a PSC books only clients whose default drop-off is itself, so only the plain case
 * is reached.)
 *
 * NEAR (supervisor, 2026-10-27): a client less than NEAR_KM by road from the booking
 * PSC gets one DIRECT 2-stop job instead — pick up at the PSC, deliver to the client —
 * given to the client's driver. It wins over multi-leg. Its
 * item is done when the delivery stop is.
 *
 * Adding a to-do to a live job: the REST stop PUT REPLACES a stop's to-do list, so the
 * existing ones are echoed back with their stop_todo_id (kept untouched) plus the new
 * one — verified on throwaway prod jobs 2026-10-18. Only a stop still "Chờ lấy" is ever
 * touched, so no photo a driver already took is at stake.
 */
import { BASE_URL, PROXY_DRIVER_ID, assignJob, cancelJob, createJob, moveStopsToNext, updateJobSendToDriverAt, jobVnDate, getHeaders, getJobDetails, getLiveDrivers, updateJobStops, type Env } from "./cartrack";
import { sharedRedis } from "./redis";
import { haversineKm } from "./distance";
import { MAX_OPEN_TASKS, openTasks } from "./smart-rank";
import { roadDistancesFromPoint } from "./distance-cache";
import { resolveDriverChoices, resolveFixedDriver } from "./fixed-driver";
import { LAB_CUSTOMER_ID, LAB_WATCHED_CLIENTS, PSC_DELIVERY_LABEL, PSC_RETURN_LABEL } from "./job-filters";
import { PSC_ROUTES } from "./psc-routes-data";
import { PSC_TABLE } from "./psc-closing";
import { shortCode } from "./psc-dup";
import { returnRideable, shiftMappingsForPsc, subToCoveredDriver } from "./return-trips";
import { acquireCreateLock, releaseCreateLock } from "./smart-log-kv";
import { sbSelect } from "./supabase-rest";
import { driverDisplayName } from "./display-names";
import { addDays, parseVnTimestamp, vnDate, vnHoursMinutes, vnMinutesSinceMidnight, vnTimestamp } from "./time";
import type { Config, FailedJob, Job, LogLevel, TimelineStop } from "./types";
import type { LeaveEntry } from "./leave-config";

const KEY = "kqvt:pending";
export const WAIT_ALERT_MS = 24 * 3600_000;
/** How often a collect job missing from today's lists is looked up on its own. */
const RECHECK_MS = 30 * 60_000;
const PHOTO = 2;

export interface KqvtItem {
  text: string; note: string; links: string[];
  /** Its row in the booking PSC's record (BookedRow): key suffix "<psc>:<day>" and row id. */
  log?: string; bid?: string;
}
export interface KqvtEntry {
  job_id: number;
  psc: string; psc_name: string;
  client_id: string; client_name: string;
  items: KqvtItem[];
  created_ms: number;
  /** Who the collect job was given at booking — names the holder when it is them. */
  collector?: string; collector_name?: string;
  holder?: string; holder_name?: string; collected_ms?: number;
  /** Last direct lookup of the collect job (see kqvtCycle). */
  checked_ms?: number;
  /** Multi-leg only: the booking PSC, where the items are now, the PSCs still to reach
   *  (next first, last = psc), and the return trip carrying them. */
  origin?: string; at?: string; hops?: string[]; leg_job?: number; leg_checked_ms?: number;
  /** A direct PSC → client job (NEAR_KM): no collect/hand-over halves. */
  direct?: boolean;
  /** A collect job PARKED on the proxy driver (parkCollect) — every one-stop job since
   *  2026-11-16, fixed clients too: the cycle gives it to the driver of the client's
   *  sample pickup (or one nearby) once they are at the PSC (smartCollector). */
  smart?: boolean;
  /** Multi-leg (KQVT_VIA): also collected where it waits, by the driver of the client's
   *  sample pickup, if they are there before a return trip takes it. */
  early?: boolean;
  /** Given to a driver whose pickup is NEAR the client (nearCollector), not at it: once
   *  collected they get a delivery job at the client, having no visit there to hang it on. */
  near_pickup?: boolean;
  /** The client's position, looked up once for nearCollector. */
  client_at?: { lat: number; lon: number };
}

export const NEAR_KM = 3;

/** Under NEAR_KM by road. The road lookup (cached, billed when new) is asked only when
 *  the straight line is already under — a road is never shorter. A failed lookup falls
 *  back to the straight line. */
export async function isNear(psc: { lat: number; lon: number }, client: { lat: number; lon: number } | null): Promise<boolean> {
  if (!client || haversineKm(psc.lat, psc.lon, client.lat, client.lon) >= NEAR_KM) return false;
  const [road] = await roadDistancesFromPoint(psc, [client]).catch(() => [null]);
  return road ? road.distance_km < NEAR_KM : true;
}

/** Cartrack's "Rejected / Failed" job status. A rejected job never runs again (the
 *  stale-trip cleanup and a driver's refusal both end there), so it ends an item
 *  exactly as a cancel does — before 2026-12-11 only 7 did, and a rejected collect
 *  job sat in "Cần xử lý" as "chưa được lấy" for good. */
const JOB_REJECTED = 3;
const JOB_CANCELLED = 7;
const STOP_REJECTED = 5;
const ended = (job: CollectState | null | undefined) =>
  job?.job_status_id === JOB_CANCELLED || job?.job_status_id === JOB_REJECTED;

/** The direct job's state: cancelled/rejected/deleted → drop; delivery stop done → done. */
export function directVerdict(job: CollectState | "gone" | null | undefined): "drop" | "done" | "wait" {
  if (job === "gone" || ended(job)) return "drop";
  if (job?.job_status_id === 5 || job?.stops?.some((s) => s.stop_type_id === 2 && s.stop_status_id === 4)) return "done";
  return "wait";
}

/** The delivery to-do of one item on a direct job. */
export const deliverTodo = (item: KqvtItem) => `Giao ${item.text}${item.note ? ` — ${item.note}` : ""}`.slice(0, 250);

export const pscName = (id: string) => {
  const r = PSC_ROUTES.find((x) => x.pickup === id);
  return r ? shortCode(r.psc_pickup) : id.slice(0, 8);
};

/** A PSC and the PSCs its samples travel through: D014 → [D014, D007, D001]. */
export function chainFrom(psc: string): string[] {
  const chain = [psc];
  for (;;) {
    const r = PSC_ROUTES.find((x) => x.pickup === chain[chain.length - 1]);
    if (!r || chain.includes(r.dropoff)) return chain;
    chain.push(r.dropoff);
  }
}

/** Where the collect job goes, the return-trip hops to get there, and whether it is
 *  given to the client's driver at booking. See the header. */
export function planDelivery(booking: string, dropoff: string | null): { collectAt: string; hops: string[]; autoAssign: boolean } {
  // No default drop-off on the master list means D001 (supervisor, 2026-10-25).
  dropoff ??= LAB_CUSTOMER_ID;
  // D001 too (supervisor, 2026-11-04): it was left to the dispatcher until then.
  if (dropoff === booking) return { collectAt: booking, hops: [], autoAssign: true };
  const chain = chainFrom(dropoff);
  const k = chain.indexOf(booking);
  if (k > 0) return { collectAt: dropoff, hops: chain.slice(0, k).reverse(), autoAssign: false };
  return { collectAt: booking, hops: [], autoAssign: false };
}

const D019 = "a693faa0-3d8a-11ed-9fed-506b8dbc8dfb";

/** Accounts whose KQ/VT rides the return trip to a PSC near them first, whatever their
 *  default drop-off (supervisor, 2026-11-04). AIH: D001 → D019 → AIH — or straight from
 *  D001 when the driver of AIH's sample pickup is there before a ride (`early`). DYM D7
 *  needs no entry: its default drop-off is already D006. */
export const KQVT_VIA: Record<string, { via: string; early: boolean }> = {
  "46069949": { via: D019, early: true }, // BV Quốc tế Mỹ AIH
};

/** Where a KQ/VT trip plans to: KQVT_VIA's PSC for those accounts, else the client's
 *  default drop-off (null when unknown). */
export async function kqvtDropoff(clientId: string): Promise<{ dropoff: string | null; early: boolean }> {
  const rows = await sbSelect<{ default_dropoff_id: string | null; client_code: string | null }>(
    "master_clients_read", `select=default_dropoff_id,client_code&customer_id=eq.${clientId}&limit=1`,
  ).catch(() => []);
  const via = KQVT_VIA[rows[0]?.client_code ?? ""];
  return via ? { dropoff: via.via, early: via.early } : { dropoff: rows[0]?.default_dropoff_id ?? null, early: false };
}

/** The client's default drop-off from the master client list; null when unknown. */
export async function defaultDropoff(clientId: string): Promise<string | null> {
  const rows = await sbSelect<{ default_dropoff_id: string | null }>(
    "master_clients_read", `select=default_dropoff_id&customer_id=eq.${clientId}&limit=1`,
  ).catch(() => []);
  return rows[0]?.default_dropoff_id ?? null;
}

/** The PSCs whose clients `psc` books for: itself, and at ANY hour every PSC whose
 *  next-best chain in PSC_CLOSING leads to it — D005 takes D010's clinics (supervisor,
 *  2026-11-13). */
export function servedPscs(psc: string): string[] {
  const out = [psc];
  for (const id of PSC_TABLE.keys()) {
    const seen = new Set([id]);
    for (let cur = PSC_TABLE.get(id)?.hubId; cur && !seen.has(cur); cur = PSC_TABLE.get(cur)?.hubId) {
      if (cur === psc) { out.push(id); break; }
      seen.add(cur);
    }
  }
  return out;
}

/** The clients a PSC may book for: those whose default drop-off is that PSC — none on
 *  the master list means D001 (supervisor, 2026-11-03). D001 also books every location
 *  of the accounts its /qr page follows (LAB_WATCHED_CLIENTS, 2026-11-04); one dropping
 *  elsewhere goes multi-leg, riding the return trips to its drop-off (planDelivery).
 *  Throws when the list is unreadable. */
export async function pscClients(psc: string): Promise<Set<string>> {
  const parts = [`default_dropoff_id.in.(${servedPscs(psc).join(",")})`];
  if (psc === LAB_CUSTOMER_ID) parts.push("default_dropoff_id.is.null", `client_code.in.(${LAB_WATCHED_CLIENTS.join(",")})`);
  const f = `or=(${parts.join(",")})`;
  const rows = await sbSelect<{ customer_id: string }>("master_clients_read", `select=customer_id&${f}&limit=5000`);
  return new Set(rows.map((r) => r.customer_id));
}

/** The two to-dos a return trip carries for one item: take it at `at`, leave it at the hop. */
export function legTodos(e: KqvtEntry): { pickup: string; dropoff: string } {
  const [hop, next] = e.hops ?? [];
  const what = `${itemsText(e.items)} cho ${e.client_name}`;
  return {
    pickup: `Nhận ${what} → mang về ${pscName(hop)}`.slice(0, 250),
    dropoff: `Gửi lại ${what} tại ${pscName(hop)}${next ? ` (chuyển tiếp ${pscName(next)})` : ""}`.slice(0, 250),
  };
}

/** A not-started, assigned return trip from where the items are to their next hop. */
export function rideFor(e: KqvtEntry, jobs: Job[], ok: (j: Job) => boolean): Job | null {
  const hop = e.hops?.[0];
  return jobs.find((j) =>
    j.job_status_id !== 7 && !!j.delivery_driver_id && (j.labels ?? []).includes(PSC_RETURN_LABEL) &&
    (j.stops ?? []).some((s) => s.stop_type_id === 1 && s.customer_id === e.at && s.stop_status_id === 1) &&
    (j.stops ?? []).some((s) => s.stop_type_id === 2 && s.customer_id === hop) && ok(j),
  ) ?? null;
}

/** The carrying return trip: drop-off at the hop done → arrived; cancelled/rejected/
 *  deleted, or its drop-off at the hop rejected → lost (the item waits for another ride). */
export function legVerdict(job: CollectState | "gone" | null | undefined, hop: string): "arrived" | "lost" | "wait" {
  if (job === "gone" || ended(job)) return "lost";
  const drop = job?.stops?.find((s) => s.stop_type_id === 2 && s.customer_id === hop);
  if (drop?.stop_status_id === 4) return "arrived";
  if (drop?.stop_status_id === STOP_REJECTED) return "lost";
  return "wait";
}

function redis() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? sharedRedis() : null;
}

export async function loadPending(): Promise<KqvtEntry[]> {
  const r = redis();
  if (!r) return [];
  const all = (await r.hgetall<Record<string, unknown>>(KEY)) ?? {};
  return Object.values(all).map((v) => (typeof v === "string" ? JSON.parse(v) : v) as KqvtEntry);
}
export async function savePending(e: KqvtEntry): Promise<void> {
  await redis()?.hset(KEY, { [String(e.job_id)]: JSON.stringify(e) });
}
export async function dropPending(jobId: number): Promise<void> {
  await redis()?.hdel(KEY, String(jobId));
}

/**
 * What a PSC booked, for its /qr page: one hash per booking PSC per day, a row per
 * item, kept 7 days. How it ENDED is a separate "<bid>:s" field, written once when the
 * item leaves the waiting list; everything before that is read off the list itself.
 */
export interface BookedRow { bid: string; ts: string; client: string; text: string; note: string; links?: string[] }
/** "toi" = a direct job delivered, by `who`. */
type Ending = { state: "giao" | "huy" | "xong" | "psc" | "toi"; job?: number; who?: string };
const BOOKED_TTL_S = 7 * 86400;

export async function logBooking(log: string, row: BookedRow): Promise<void> {
  const r = redis();
  if (!r) return;
  await r.hset(`kqvt:booked:${log}`, { [row.bid]: JSON.stringify(row) });
  await r.expire(`kqvt:booked:${log}`, BOOKED_TTL_S);
}

/** Record how an entry's items ended, on their booking rows. Never fails the caller. */
export async function closeItems(e: KqvtEntry, ending: Ending): Promise<void> {
  const r = redis();
  if (!r) return;
  for (const i of e.items) {
    if (!i.log || !i.bid) continue;
    await r.hset(`kqvt:booked:${i.log}`, { [`${i.bid}:s`]: JSON.stringify(ending) }).catch(() => {});
    await r.expire(`kqvt:booked:${i.log}`, BOOKED_TTL_S).catch(() => {});
  }
}

/** `day` is set only on a booking made before the day shown (olderOpen). */
export interface BookedView extends BookedRow { status: string; tone: "wait" | "move" | "done" | "off"; job: number | null; cancellable: boolean; goable: boolean; day?: string }

/** How many days back the dashboard's list looks. The booking record lives 7 days
 *  (BOOKED_TTL_S) and "Huỷ" needs it, so the oldest day shown is 6 days before. */
const OLDER_DAYS = 6;

/**
 * This PSC's bookings from the days before `day` that have not ended, oldest day last
 * (user, 2026-12-23: 34578596, booked the day before, had left the dashboard's list at
 * midnight while still waiting). Built from the waiting list alone, which carries the
 * client, text, photos and booking day of every open item, so no older day is read.
 */
export function olderOpen(psc: string, day: string, open: KqvtEntry[]): BookedView[] {
  const from = addDays(day, -OLDER_DAYS);
  return open
    .flatMap((e) => e.items.flatMap((i): BookedView[] => {
      const [at, booked] = (i.log ?? "").split(":");
      if (!i.bid || at !== psc || !booked || booked >= day || booked < from) return [];
      return [{ bid: i.bid, ts: "", day: booked, client: e.client_name, text: i.text, note: i.note, links: i.links, ...bookedStatus(i.bid, null, open), cancellable: !cancelBlock(e), goable: !goBlock(e, psc) }];
    }))
    .sort((a, b) => b.day!.localeCompare(a.day!));
}

/** `older`: also the earlier days' unfinished bookings, after the day's own. */
export async function loadBooked(psc: string, day: string, older = false): Promise<BookedView[]> {
  const r = redis();
  if (!r) return [];
  const all = (await r.hgetall<Record<string, unknown>>(`kqvt:booked:${psc}:${day}`)) ?? {};
  const parse = <T,>(v: unknown) => (typeof v === "string" ? JSON.parse(v) : v) as T;
  const rows = Object.entries(all).filter(([k]) => !k.endsWith(":s")).map(([, v]) => parse<BookedRow>(v));
  const open = older || rows.some((x) => all[`${x.bid}:s`] == null) ? await loadPending() : [];
  const own = rows
    .map((x) => {
      const ending = all[`${x.bid}:s`] == null ? null : parse<Ending>(all[`${x.bid}:s`]);
      const e = ending ? undefined : open.find((y) => y.items.some((i) => i.bid === x.bid));
      return { ...x, ...bookedStatus(x.bid, ending, open), cancellable: !!e && !cancelBlock(e), goable: !!e && !goBlock(e, psc) };
    })
    .sort((a, b) => b.ts.localeCompare(a.ts));
  return older ? [...own, ...olderOpen(psc, day, open)] : own;
}

/** Why the PSC may no longer call an item off — null while nobody has taken it. */
export function cancelBlock(e: KqvtEntry): string | null {
  if (e.holder || (e.direct && e.collected_ms)) return "Tài xế đã lấy — liên hệ điều phối để huỷ.";
  if (e.job_id < 0 && e.leg_job) return "Đang trên chuyến về — liên hệ điều phối để huỷ.";
  return null;
}

/** Why the PSC may not press "Giao ngay" — null while the items wait at this PSC on a
 *  collect job nobody has done. Once a driver holds them, the dispatcher's own
 *  "Giao ngay" (/api/kqvt/go) is the way. */
export function goBlock(e: KqvtEntry, psc: string): string | null {
  if (e.direct) return "Đã là chuyến giao tận nơi.";
  if (e.holder) return "Tài xế đã lấy — liên hệ điều phối.";
  if (e.job_id < 0 || e.psc !== psc) return "KQ/VT đang chờ chuyến về — liên hệ điều phối.";
  return null;
}

/**
 * The PSC's "Giao ngay" (user, 2026-12-23): stop waiting for the client's sample pickup
 * and send the items on their own trip, PSC → client (convertToDirect). /qr is open to
 * anyone with the link, so the item must be one this PSC booked that day, and nothing
 * changes unless a driver is there to take it. One press per item: a direct job is refused.
 */
export async function goBooking(psc: string, day: string, bid: string, env: Env): Promise<{ ok: true; from: number; jobId: number; client: string } | { ok: false; status: number; error: string }> {
  const e = (await loadPending()).find((x) => x.items.some((i) => i.bid === bid && i.log === `${psc}:${day}`));
  if (!e) return { ok: false, status: 404, error: "Yêu cầu không còn trong danh sách chờ." };
  const block = goBlock(e, psc);
  if (block) return { ok: false, status: 409, error: block };
  // The dispatcher's buttons take this same lock: two presses would make two trips.
  if (!(await acquireCreateLock(`kqvt-direct:${e.job_id}`).catch(() => false))) {
    return { ok: false, status: 409, error: "Đang xử lý yêu cầu này, đợi một lát." };
  }
  const r = await convertToDirect(e.job_id, env, true);
  if (r.ok) return { ...r, from: e.job_id };
  // Refused before anything was created: free the item for another try. After a failed
  // create (502) the lock stays, since the trip may exist.
  if (r.status < 500) await releaseCreateLock(`kqvt-direct:${e.job_id}`).catch(() => {});
  return r;
}

/**
 * The PSC calls one booking off. Still waiting for its first ride → it just leaves the
 * list. On a collect job not yet started: the job is cancelled when this was its only
 * item (as /qr's own "Huỷ"), else only this item's to-do comes off the stop.
 */
export async function cancelBooking(psc: string, day: string, bid: string, env: Env): Promise<{ ok: true; client: string; text: string } | { ok: false; status: number; error: string }> {
  const r = redis();
  if (!r) return { ok: false, status: 503, error: "Chưa huỷ được lúc này — báo điều phối." };
  const key = `kqvt:booked:${psc}:${day}`;
  const [row, ended] = await Promise.all([r.hget(key, bid), r.hget(key, `${bid}:s`)]);
  if (!row) return { ok: false, status: 404, error: "Không tìm thấy yêu cầu." };
  if (ended) return { ok: false, status: 409, error: "Yêu cầu đã kết thúc." };
  const e = (await loadPending()).find((x) => x.items.some((i) => i.bid === bid));
  if (!e) return { ok: false, status: 409, error: "Yêu cầu đang được tạo — thử lại sau ít phút." };
  const block = cancelBlock(e);
  if (block) return { ok: false, status: 409, error: block };
  const item = e.items.find((i) => i.bid === bid)!;
  const rest = e.items.filter((i) => i !== item);

  if (e.job_id > 0) {
    if (rest.length === 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const job: any = (await getJobDetails(e.job_id, env))?.data;
      if (job && Number(job.stops?.[0]?.stop_status_id) !== 1) return { ok: false, status: 409, error: "Tài xế đã bắt đầu đi lấy — liên hệ điều phối để huỷ." };
      if (job && job.job_status_id !== 3 && job.job_status_id !== 7 && !(await cancelJob(e.job_id, jobVnDate(job), env))) {
        return { ok: false, status: 502, error: "Huỷ thất bại, vui lòng thử lại." };
      }
    } else {
      let res = await removeStopTodo(e.job_id, e.psc, collectTodo(item, e.client_name), env);
      // A direct job carries the item twice: collected at the PSC, delivered at the client.
      if (res === "ok" && e.direct) res = await removeStopTodo(e.job_id, e.client_id, deliverTodo(item), env);
      if (res === "started") return { ok: false, status: 409, error: "Tài xế đã bắt đầu đi lấy — liên hệ điều phối để huỷ." };
      if (res !== "ok") return { ok: false, status: 502, error: "Huỷ thất bại, vui lòng thử lại." };
    }
  }
  if (rest.length) await savePending({ ...e, items: rest });
  else await dropPending(e.job_id);
  await closeItems({ ...e, items: [item] }, { state: "psc", ...(e.job_id > 0 ? { job: e.job_id } : {}) });
  return { ok: true, client: e.client_name, text: item.text };
}

/** Take one to-do (by its text) off a not-started stop, keeping the rest, and say so in
 *  the stop note. Same echo-and-read-back rules as appendStopTodos. */
async function removeStopTodo(jobId: number, customerId: string, description: string, env: Env): Promise<"ok" | "started" | "missing" | "failed"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const job: any = (await getJobDetails(jobId, env))?.data;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stops: any[] = job?.stops ?? [];
  const target = stops.find((s) => s.customer_id === customerId);
  if (!target || job.job_status_id === 7) return "missing";
  if (Number(target.stop_status_id) !== 1) return "started";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const todos: any[] = target.todos ?? [];
  const drop = todos.findIndex((t) => t.description === description);
  if (drop < 0) return "missing";
  const keep = todos.filter((_, i) => i !== drop);
  const res = await updateJobStops(jobId, stops.map((s) => s === target
    ? {
        stop_id: s.stop_id, stop_type_id: s.stop_type_id, customer_id: s.customer_id,
        note: [s.note, `ĐÃ HUỶ: ${description}`].filter(Boolean).join("\n"),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        todos: keep.map((t: any) => ({ stop_todo_id: t.stop_todo_id, todo_type_id: t.todo_type_id, description: t.description, is_required: t.is_required !== false })),
      }
    : { stop_id: s.stop_id, stop_type_id: s.stop_type_id, customer_id: s.customer_id }), env, job.job_type_id);
  if (!res.ok) return "failed";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const after = (await getJobDetails(jobId, env))?.data?.stops?.find((s: any) => s.stop_id === target.stop_id);
  return (after?.todos ?? []).length === keep.length ? "ok" : "failed";
}

/** One booking's state in words for the PSC: its ending, else where it is on the list. */
/** A driver as a PSC reads them: "F - C - DC100320 Lý Chánh Hùng" → "Lý Chánh Hùng".
 *  Applied when SHOWN, so entries saved with the raw Cartrack label read right too. */
const person = (name: string | null | undefined, fallback: string) => driverDisplayName(name) || fallback;

export function bookedStatus(bid: string, ending: Ending | null, entries: KqvtEntry[]): Pick<BookedView, "status" | "tone" | "job"> {
  if (ending?.state === "giao") return { status: "Đã giao cho khách", tone: "done", job: ending.job ?? null };
  if (ending?.state === "huy") return { status: "Chuyến lấy đã bị huỷ", tone: "off", job: ending.job ?? null };
  if (ending?.state === "xong") return { status: "Điều phối đã xử lý", tone: "done", job: ending.job ?? null };
  if (ending?.state === "psc") return { status: "Đã huỷ", tone: "off", job: null };
  if (ending?.state === "toi") return { status: `Đã giao tận nơi${ending.who ? ` — ${person(ending.who, "")}` : ""}`, tone: "done", job: ending.job ?? null };
  const e = entries.find((x) => x.items.some((i) => i.bid === bid));
  if (!e) return { status: "Đang cập nhật", tone: "wait", job: null };
  if (e.job_id < 0) {
    const hop = e.hops?.[0];
    if (e.leg_job && hop) return { status: `Đang trên chuyến về ${pscName(hop)}`, tone: "move", job: e.leg_job };
    if (hop) return { status: `Chờ chuyến về ${pscName(hop)} tại ${pscName(e.at!)}${e.early && e.at === e.origin ? " hoặc tài xế của khách ghé lấy" : ""}`, tone: "wait", job: null };
    return { status: `Đã tới ${e.psc_name}, đang tạo chuyến lấy`, tone: "move", job: null };
  }
  if (e.direct) {
    if (e.collected_ms) return { status: `${person(e.collector_name, "Tài xế")} đang giao tận nơi`, tone: "move", job: e.job_id };
    return { status: `Giao trực tiếp — ${e.collector ? `${person(e.collector_name, "tài xế")}, chưa lấy` : "chờ điều phối"}`, tone: "wait", job: e.job_id };
  }
  if (e.holder) return { status: `${person(e.holder_name, "Tài xế")} đã lấy, sẽ giao kèm khi tới khách`, tone: "move", job: e.job_id };
  if (!e.collector && !e.collector_name) return { status: `Chờ tài xế của khách ghé ${e.psc_name} lấy`, tone: "wait", job: e.job_id };
  return { status: `Chờ ${person(e.collector_name, "điều phối")} lấy tại ${e.psc_name}`, tone: "wait", job: e.job_id };
}

/** The collect to-do / hand-over to-do text for one booking. */
export const collectTodo = (item: KqvtItem, client: string) =>
  `${item.text} cho ${client}${item.note ? ` — ${item.note}` : ""}`.slice(0, 250);
/**
 * The collect stop's note: just the photo links, numbered "1/ …", "2/ …" (user,
 * 2026-12-11 — what is being sent and for whom is already on each to-do). `after` =
 * the note already on the stop, so links added to an open job carry on its numbering.
 */
export function photoNote(links: string[], after = ""): string {
  const taken = (after.match(/^(\d+\/ |Ảnh \d+: )/gm) ?? []).length;
  return links.map((u, i) => `${taken + i + 1}/ ${u}`).join("\n");
}
/** A stop's note with `links` added under what is already there. */
export const withPhotoLinks = (note: string | null | undefined, links: string[]) =>
  [note, photoNote(links, note ?? "")].filter(Boolean).join("\n");

/**
 * The Cartrack create payload of a collect job (createCollectJob), pure so the shape
 * sent to Cartrack is pinned offline (scripts/kqvt.test.mts). An empty note is left
 * OFF the stop rather than sent as "" — the same as every other job we create.
 */
export function collectPayload(
  e: Pick<KqvtEntry, "psc" | "origin" | "client_name" | "items"> & { client_id?: string }, extraNote: string, direct: boolean, hhmm: string,
) {
  const note = [photoNote(e.items.flatMap((i) => i.links)), extraNote].filter(Boolean).join("\n");
  return {
    job_type_id: direct ? 1 : 3,
    schedule_type_id: 1,
    reference_number: `${pscName(e.origin ?? e.psc)}→${e.client_name.slice(0, 60)}_${hhmm}`,
    labels: [PSC_DELIVERY_LABEL],
    stops: [{
      stop_type_id: direct ? 1 : 3, customer_id: e.psc, duration: 5,
      ...(note ? { note } : {}),
      todos: e.items.map((i) => ({ todo_type_id: PHOTO, description: collectTodo(i, e.client_name), is_required: true })),
    }, ...(direct ? [{
      stop_type_id: 2, customer_id: e.client_id, duration: 5,
      todos: e.items.map((i) => ({ todo_type_id: PHOTO, description: deliverTodo(i), is_required: true })),
    }] : [])],
  };
}
export const handoverTodo = (e: KqvtEntry) =>
  `Giao ${itemsText(e.items)} (từ ${e.psc_name})`.slice(0, 250);

/** The list key of a multi-leg item that has no collect job yet: negative, so it never
 *  meets a real job id. */
let seq = 0;
export const waitingKey = () => -(Date.now() * 100 + (seq++ % 100));

/**
 * The one-stop collect job at `e.psc`, a photo to-do per item, given to `who` — or to
 * nobody when Cartrack refuses that driver (4xx costs the driver, not the booking).
 * jobId 0 = not created.
 */
export async function createCollectJob(
  e: Pick<KqvtEntry, "psc" | "origin" | "client_name" | "items"> & { client_id?: string }, extraNote: string, who: { driverId: string } | null, env: Env,
  /** A DIRECT job: also a delivery stop at e.client_id (NEAR_KM). */
  direct = false,
): Promise<{ jobId: number; driverId: string | null; status: number; body: unknown }> {
  const { hours, minutes } = vnHoursMinutes();
  const payload = collectPayload(e, extraNote, direct, `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`);
  let res = await createJob(who ? { ...payload, delivery_driver_id: who.driverId } : payload, env);
  let driverId = who?.driverId ?? null;
  if (!res.ok && who && res.status >= 400 && res.status < 500) { res = await createJob(payload, env); driverId = null; }
  return { jobId: res.ok ? Number(res.body?.data?.job_id) || 0 : 0, driverId, status: res.status, body: res.body };
}

/** "📄 Kết quả ×2 + 📦 Vật tư" — repeats counted, first-seen order kept. */
export function itemsText(items: KqvtItem[]): string {
  const counts = new Map<string, number>();
  for (const i of items) counts.set(i.text, (counts.get(i.text) ?? 0) + 1);
  return [...counts].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)).join(" + ");
}

/** List rows from the route timeline carry the full name in first_name. */
const driverName = (j: Job) => `${j.driver?.first_name ?? ""} ${j.driver?.last_name ?? ""}`.trim() || undefined;

type CollectState = Pick<Job, "job_status_id" | "delivery_driver_id" | "stops">;

/** What the collect job's state means for its waiting item: gone/cancelled/rejected (or
 *  its PSC stop rejected) → drop it; stop done by a real driver → collected; the job
 *  completed with nobody real on it (an admin "Completed manually" while it was parked on
 *  the proxy) → closed, the dispatcher dealt with it; anything else (including "could not
 *  tell") → wait. Before 2026-12-11 the last two read as "wait" — or the proxy as the
 *  holder — and the item stayed in "Cần xử lý" for good. */
export function collectVerdict(job: CollectState | "gone" | null | undefined): "drop" | "closed" | "collected" | "wait" {
  if (job === "gone" || ended(job) || job?.stops?.[0]?.stop_status_id === STOP_REJECTED) return "drop";
  const real = !!job?.delivery_driver_id && job.delivery_driver_id !== PROXY_DRIVER_ID;
  if (real && job?.stops?.[0]?.stop_status_id === 4) return "collected";
  if (job?.job_status_id === 5) return "closed";
  return "wait";
}

/**
 * Admin "Đổi thành giao tận nơi" (supervisor, 2026-11-12): a KQ/VT collect job that has
 * not been started becomes a DIRECT job — pick up at the PSC, deliver to the client —
 * keeping its driver (none if it was parked on the proxy). Made as a new direct job,
 * the same one a near booking gets, then the one-stop job is cancelled; Cartrack is
 * never asked to change a stop's type. If that cancel fails the new job is cancelled
 * instead, so the items are never on two jobs. Only KQ/VT jobs: the client comes from
 * the waiting list, and a one-stop job carries no client of its own.
 * `needDriver` (the PSC's button): refuse rather than make a trip with nobody on it.
 */
export async function convertToDirect(jobId: number, env: Env, needDriver = false): Promise<{ ok: true; jobId: number; client: string } | { ok: false; status: number; error: string }> {
  const e = (await loadPending()).find((x) => x.job_id === jobId);
  if (!e) return { ok: false, status: 404, error: "Job này không phải chuyến lấy KQ/VT đang chờ — không biết giao cho khách nào." };
  if (e.direct) return { ok: false, status: 409, error: "Job này đã là chuyến giao tận nơi." };
  if (e.holder) return { ok: false, status: 409, error: "Tài xế đã lấy KQ/VT — không đổi được nữa." };
  const job = await lookupJob(jobId, env) as (CollectState & { scheduled_delivery_ts?: string | null }) | "gone" | null;
  if (!job || job === "gone") return { ok: false, status: 502, error: "Không đọc được job trên Cartrack, thử lại." };
  if ([3, 5, 7].includes(job.job_status_id ?? 0)) return { ok: false, status: 409, error: "Job đã kết thúc." };
  if ((job.stops ?? []).length !== 1 || job.stops![0].stop_status_id !== 1) return { ok: false, status: 409, error: "Chỉ đổi được job một điểm dừng chưa bắt đầu." };

  // Kept with its driver; a parked one gets the client's driver as a near booking does —
  // the engine never assigns a KQ/VT job, so a driverless one sat unassigned (34536576).
  let driver = job.delivery_driver_id && job.delivery_driver_id !== PROXY_DRIVER_ID ? job.delivery_driver_id : null;
  let name = e.collector_name;
  if (!driver) {
    const [{ loadConfig }, { loadLeaveEntries }] = await Promise.all([import("./config"), import("./leave-config")]);
    const [config, leave] = await Promise.all([loadConfig().catch(() => null), loadLeaveEntries().catch(() => null)]);
    const route = PSC_ROUTES.find((r) => r.pickup === e.psc);
    if (config && leave && route) {
      const who = await pickCollector(config, leave, e.client_id, route, env, true).catch(() => null);
      driver = who?.driverId ?? null;
      name = who?.name ?? undefined;
    }
  }
  if (needDriver && !driver) return { ok: false, status: 409, error: "Hiện chưa có tài xế đi giao — KQ/VT vẫn chờ như cũ. Cần gấp, liên hệ điều phối." };
  const res = await createCollectJob(e, "", driver ? { driverId: driver } : null, env, true);
  if (!res.jobId) return { ok: false, status: 502, error: `Cartrack không tạo được chuyến mới (${res.status}).` };
  if (!(await cancelJob(jobId, jobVnDate(job), env).catch(() => false))) {
    await cancelJob(res.jobId, jobVnDate(null), env).catch(() => false);
    return { ok: false, status: 502, error: "Không huỷ được job cũ — giữ nguyên job cũ, thử lại." };
  }
  await savePending({
    ...e, job_id: res.jobId, direct: true, smart: undefined, checked_ms: undefined,
    collector: res.driverId ?? undefined, collector_name: res.driverId ? name : undefined,
  });
  await dropPending(jobId);
  return { ok: true, jobId: res.jobId, client: e.client_name };
}

/**
 * The client said "no samples" and their pickup was cancelled (supervisor, 2026-11-13):
 * the KQ/VT waiting for them loses the visit it would have ridden, so it goes on its own.
 * Not yet collected → convertToDirect (PSC → client). Already collected → a one-stop
 * "Giao KQ/VT" job at the client for whoever holds the items. Still travelling multi-leg
 * → left alone (no job yet). Returns a run-log line per item.
 */
export async function kqvtGoDirect(clientId: string, env: Env): Promise<string[]> {
  const out: string[] = [];
  for (const e of (await loadPending()).filter((x) => x.client_id === clientId && x.job_id > 0 && !x.direct)) {
    if (!e.holder) {
      const r = await convertToDirect(e.job_id, env);
      out.push(r.ok ? `Job ${e.job_id} → Job ${r.jobId} - KQ/VT giao tận nơi (khách báo không có mẫu) | ${e.client_name}`
        : `Job ${e.job_id} - KQ/VT chưa đổi được thành giao tận nơi: ${r.error} | ${e.client_name}`);
      continue;
    }
    out.push(await deliverFromHolder(e, env, "khách báo không có mẫu"));
  }
  return out;
}

/** A one-stop "Giao KQ/VT" job at the client for the driver holding the items, who has
 *  no visit there to hang the hand-over on. The entry is followed from then on as a
 *  direct job already collected: done when the stop is. Returns a run-log line. */
export async function deliverFromHolder(e: KqvtEntry, env: Env, why: string): Promise<string> {
  const { hours, minutes } = vnHoursMinutes();
  const res = await createJob({
    job_type_id: 3,
    schedule_type_id: 1,
    reference_number: `${pscName(e.psc)}→${e.client_name.slice(0, 60)}_${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    labels: [PSC_DELIVERY_LABEL],
    delivery_driver_id: e.holder,
    stops: [{
      stop_type_id: 3, customer_id: e.client_id, duration: 5,
      note: e.items.map(deliverTodo).join("\n"),
      todos: e.items.map((i) => ({ todo_type_id: PHOTO, description: deliverTodo(i), is_required: true })),
    }],
  }, env);
  const jobId = res.ok ? Number(res.body?.data?.job_id) || 0 : 0;
  if (!jobId) return `KQ/VT - chưa tạo được chuyến giao cho ${e.holder_name ?? "tài xế"} (${res.status}) | ${e.client_name}`;
  await savePending({ ...e, job_id: jobId, direct: true, smart: undefined, near_pickup: undefined, collector: e.holder, collector_name: e.holder_name, collected_ms: e.collected_ms ?? Date.now(), holder: undefined, holder_name: undefined });
  await dropPending(e.job_id);
  return `Job ${jobId} - giao KQ/VT tận nơi: ${e.holder_name ?? "tài xế"} (${why}) | ${e.client_name}`;
}

/** One job read directly: "gone" only on a 404 (deleted), null when it could not tell. */
async function lookupJob(jobId: number, env: Env): Promise<CollectState | "gone" | null> {
  const res = await fetch(`${BASE_URL}/jobs/${jobId}`, { headers: getHeaders(env), cache: "no-store" }).catch(() => null);
  if (!res) return null;
  if (res.status === 404) return "gone";
  if (!res.ok) return null;
  return ((await res.json().catch(() => null))?.data as CollectState) ?? null;
}

/**
 * Who collects: the client's fixed driver, else — smart client, `smartNearest` only (the
 * direct job) — the candidate on duty now whose live position is nearest the PSC
 * (straight line: one call, no road lookups). A smart client's one-stop collect job
 * passes false and waits for smartCollector. Null = nobody at booking.
 */
export async function pickCollector(
  config: Config, leave: LeaveEntry[], clientId: string, psc: { lat: number | null; lon: number | null }, env: Env,
  smartNearest: boolean,
): Promise<{ driverId: string; name: string | null } | null> {
  const fixed = resolveFixedDriver(config, clientId, new Date(), leave, null, { previewOnly: true });
  if (fixed) return { driverId: fixed.driverId, name: fixed.name };
  if (!smartNearest) return null;
  const choices = resolveDriverChoices(config, clientId, "", leave);
  if (!choices.ok || psc.lat == null || psc.lon == null) return null;
  const live = await getLiveDrivers(env).catch(() => null);
  if (!live) return null;
  const best = nearest(choices.drivers.map((d) => d.driverId), live, psc.lat, psc.lon);
  if (!best) return null;
  return { driverId: best.deliveryDriverId, name: `${best.firstName ?? ""} ${best.lastName ?? ""}`.trim() || null };
}

/** Logged-in, not on break, with a position; nearest to (lat, lon). */
export function nearest<T extends { deliveryDriverId: string; latitude?: number | null; longitude?: number | null; isLoggedIn?: boolean | null; onBreakSinceTs?: string | null }>(
  ids: string[], live: T[], lat: number, lon: number,
): T | null {
  let best: T | null = null, bestKm = Infinity;
  for (const d of live) {
    if (!ids.includes(d.deliveryDriverId) || !d.isLoggedIn || d.onBreakSinceTs || d.latitude == null || d.longitude == null) continue;
    const km = haversineKm(lat, lon, d.latitude, d.longitude);
    if (km < bestKm) { best = d; bestKm = km; }
  }
  return best;
}

/**
 * Add photo to-dos to stops of a live job (customer → descriptions), keeping every
 * existing to-do; `links` go on the first stop's note, numbered on from the links already
 * there (photoNote). Refuses (returns why) unless every
 * stop touched is still "Chờ lấy". Read back: the API answers 200 on writes it discards.
 */
export async function appendStopTodos(
  jobId: number, adds: Record<string, string[]>, env: Env, links: string[] = [],
): Promise<"ok" | "started" | "missing" | "failed"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const job: any = (await getJobDetails(jobId, env))?.data;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stops: any[] = job?.stops ?? [];
  const ids = Object.keys(adds);
  const targets = ids.map((id) => stops.find((s) => s.customer_id === id));
  if (job?.job_status_id === 7 || targets.some((t) => !t)) return "missing";
  if (targets.some((t) => Number(t.stop_status_id) !== 1)) return "started";
  const res = await updateJobStops(jobId, stops.map((s) => {
    const i = targets.indexOf(s);
    if (i < 0) return { stop_id: s.stop_id, stop_type_id: s.stop_type_id, customer_id: s.customer_id };
    return {
      stop_id: s.stop_id, stop_type_id: s.stop_type_id, customer_id: s.customer_id,
      ...(links.length && i === 0 ? { note: withPhotoLinks(s.note, links) } : {}),
      todos: [
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(s.todos ?? []).map((t: any) => ({ stop_todo_id: t.stop_todo_id, todo_type_id: t.todo_type_id, description: t.description, is_required: t.is_required !== false })),
        ...adds[ids[i]].map((description) => ({ todo_type_id: PHOTO, description, is_required: true })),
      ],
    };
  }), env, job.job_type_id);
  if (!res.ok) return "failed";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const after: any[] = (await getJobDetails(jobId, env))?.data?.stops ?? [];
  return targets.every((t, i) =>
    (after.find((s) => s.stop_id === t.stop_id)?.todos ?? []).length === (t.todos ?? []).length + adds[ids[i]].length,
  ) ? "ok" : "failed";
}

/** An assigned, not-started sample pickup at the client (never a KQ/VT job itself). */
const pickupAtClient = (j: Job, clientId: string) =>
  !!j.delivery_driver_id &&
  j.job_status_id !== 7 &&
  !(j.labels ?? []).includes(PSC_DELIVERY_LABEL) &&
  (j.stops ?? []).some((s) => s.stop_type_id === 1 && s.customer_id === clientId && s.stop_status_id === 1);

/** The holder's not-started sample pickup at the client, if today's lists have one. */
export function handoverTarget(e: KqvtEntry, jobs: Job[]): Job | null {
  return jobs.find((j) => j.delivery_driver_id === e.holder && pickupAtClient(j, e.client_id)) ?? null;
}

export const AT_PSC_RECENT_MS = 5 * 60_000;

/**
 * Who takes a smart client's collect job (supervisor, 2026-11-04): a driver who holds
 * the client's not-started sample pickup AND is at the PSC — their last completed stop
 * is a drop-off there, or they completed one there in the last 5 minutes. So the items
 * leave with the driver already going to that client. Null = nobody yet; ask next cycle.
 */
export const smartCollector = (e: KqvtEntry, jobs: Job[], now: number) => pickupDriverAt(e.client_id, e.psc, jobs, now);

/** The driver holding `clientId`'s not-started sample pickup who is at `psc` now (see
 *  smartCollector); null when none. */
export function pickupDriverAt(clientId: string, psc: string, jobs: Job[], now: number): { driverId: string; name: string | undefined } | null {
  for (const p of jobs) {
    if (pickupAtClient(p, clientId) && atPsc(p.delivery_driver_id!, psc, jobs, now)) return { driverId: p.delivery_driver_id!, name: driverName(p) };
  }
  return null;
}

/** At the PSC now: the driver's last completed stop is a drop-off there, or they
 *  completed one there in the last AT_PSC_RECENT_MS. */
export function atPsc(driverId: string, psc: string, jobs: Job[], now: number): boolean {
  let last: { t: number; here: boolean } | null = null, recent = false;
  for (const j of jobs) {
    if (j.delivery_driver_id !== driverId) continue;
    for (const s of j.stops ?? []) {
      const t = s.stop_status_id === 4 ? parseVnTimestamp(s.activity_completed_ts).getTime() : NaN;
      if (!Number.isFinite(t)) continue;
      const here = s.stop_type_id === 2 && s.customer_id === psc;
      if (!last || t > last.t) last = { t, here };
      if (here && now - t <= AT_PSC_RECENT_MS) recent = true;
    }
  }
  return recent || !!last?.here;
}

/** Road distance under which another client's pickup counts as on the way (2026-11-13). */
export const NEAR_PICKUP_KM = 1;

/** Jobs still to work, counted exactly as smart ranking counts them (openTasks, against
 *  MAX_OPEN_TASKS): the cycle's lists carry jobs, so their stops are put in its shape. */
export function openJobs(driverId: string, jobs: Job[], nowMinutes = vnMinutesSinceMidnight()): number {
  const stops = jobs.filter((j) => j.delivery_driver_id === driverId && j.job_status_id !== 7).flatMap((j) =>
    (j.stops ?? []).map((s) => ({
      jobId: j.job_id, stopTypeId: s.stop_type_id, stopStatusId: s.stop_status_id,
      deliveryWindows: s.delivery_windows?.[0] ? [{ timeFrom: s.delivery_windows[0].time_from }] : [],
      planId: null, lastAssignedPlanId: j.last_assigned_plan_id ?? null,
    }) as unknown as TimelineStop));
  return openTasks(stops, nowMinutes);
}

/**
 * Second choice after smartCollector (supervisor, 2026-11-13): a driver at the PSC whose
 * not-started pickup at ANOTHER client is within NEAR_PICKUP_KM by road of this one, and
 * who has fewer than MAX_OPEN_TASKS jobs. The nearest such pickup wins. Straight line
 * first, so only candidates already that close cost a (cached) road lookup.
 * Only `allowed` drivers — the client's config on duty now (supervisor, 2026-11-17:
 * Vũ Tiến Đạt and Nguyễn Minh Hiếu were given clients they are not configured for).
 */
export async function nearCollector(e: KqvtEntry, jobs: Job[], now: number, allowed: string[]): Promise<{ driverId: string; name: string | undefined } | null> {
  const at = e.client_at;
  if (!at) return null;
  const cands: { job: Job; lat: number; lon: number }[] = [];
  for (const j of jobs) {
    const id = j.delivery_driver_id;
    if (!id || !allowed.includes(id) || id === PROXY_DRIVER_ID || j.job_status_id === 7 || (j.labels ?? []).includes(PSC_DELIVERY_LABEL)) continue;
    const s = (j.stops ?? []).find((x) => x.stop_type_id === 1 && x.stop_status_id === 1 && x.customer_id !== e.client_id);
    if (s?.latitude == null || s.longitude == null) continue;
    if (haversineKm(at.lat, at.lon, s.latitude, s.longitude) > NEAR_PICKUP_KM) continue;
    if (!atPsc(id, e.psc, jobs, now) || openJobs(id, jobs, vnMinutesSinceMidnight(new Date(now))) >= MAX_OPEN_TASKS) continue;
    cands.push({ job: j, lat: s.latitude, lon: s.longitude });
  }
  if (!cands.length) return null;
  const road = await roadDistancesFromPoint(at, cands).catch(() => [] as (null)[]);
  const best = cands
    .map((c, i) => ({ c, km: road[i]?.distance_km ?? haversineKm(at.lat, at.lon, c.lat, c.lon) }))
    .filter((x) => x.km <= NEAR_PICKUP_KM)
    .sort((a, b) => a.km - b.km)[0];
  return best ? { driverId: best.c.job.delivery_driver_id!, name: driverName(best.c.job) } : null;
}

/** The client's position from the master client list; null when unknown. */
export async function clientPosition(clientId: string): Promise<{ lat: number; lon: number } | null> {
  const rows = await sbSelect<{ latitude: number | null; longitude: number | null }>(
    "master_clients_read", `select=latitude,longitude&customer_id=eq.${clientId}&limit=1`,
  ).catch(() => []);
  const lat = Number(rows[0]?.latitude), lon = Number(rows[0]?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && lat && lon ? { lat, lon } : null;
}

/** Park a smart client's collect job on the proxy driver, so it is not in the
 *  dispatcher's unassigned pool while it waits for smartCollector. NO release time:
 *  the proxy release skips KQ/VT jobs; a 23:59 stayed on the job when it was handed to
 *  a driver, whose app then hid it until night (34529199, 12/11); and "now" is already
 *  past when it lands, which Cartrack refuses — the park then never assigned the proxy
 *  (34529748, 12/11). */
export const parkCollect = (jobId: number, env: Env) => assignJob(PROXY_DRIVER_ID, jobId, env);

export function waitingTooLong(e: KqvtEntry, now: number): boolean {
  return now - (e.collected_ms ?? e.created_ms) > WAIT_ALERT_MS;
}

/** Whether a waiting item gets its 24h row in "Cần xử lý". Not once a driver HOLDS it:
 *  the collect job is completed, and the user (2026-12-11) wants completed jobs out of
 *  the list. The hand-over still rides the holder's next pickup at the client, and /qr
 *  still shows "<tài xế> đã lấy, sẽ giao kèm khi tới khách". */
export const raisesWaitRow = (e: KqvtEntry, now: number) => !e.holder && waitingTooLong(e, now);

/** Smart ranking with the driver holding this client's items moved to the front;
 *  the rest keep their order, so an unavailable holder still falls through. */
export function rankWithHolderFirst<T>(ranked: T[], holder: string | undefined, idOf: (x: T) => string): T[] {
  const i = holder ? ranked.findIndex((x) => idOf(x) === holder) : -1;
  return i <= 0 ? ranked : [ranked[i], ...ranked.slice(0, i), ...ranked.slice(i + 1)];
}

export interface KqvtCycle {
  /** client_id → driver holding that client's items. */
  holders: Map<string, string>;
  /** Call after the engine assigns `job` to `driverId`: hangs the hand-over on it when
   *  that driver is the holder for its client. */
  afterAssign: (job: Job, driverId: string) => Promise<void>;
}

/**
 * Once a cycle, from the lists the cycle already fetched: note who collected, hang
 * hand-overs on the holders' pickups, raise the 24h rows. One Redis read when there
 * is nothing pending, nothing else.
 */
export async function kqvtCycle(
  jobsToday: Job[], env: Env, log: (msg: string, level?: LogLevel) => void, failed: FailedJob[],
  config: Config, leave: LeaveEntry[],
): Promise<KqvtCycle> {
  const entries = await loadPending();
  const holders = new Map<string, string>();
  const byClient = new Map<string, KqvtEntry[]>();
  if (entries.length === 0) return { holders, afterAssign: async () => {} };

  const byId = new Map(jobsToday.map((j) => [j.job_id, j]));
  const now = Date.now();
  let subCovers: Map<string, string> | null = null;
  const rideable = (j: Job, hop: string) =>
    returnRideable(shiftMappingsForPsc(config, hop, j.delivery_driver_id!, subCovers ??= subToCoveredDriver(config, leave)), new Date(now));

  /** A multi-leg item: follow the return carrying it, load it on one, or — arrived at
   *  the drop-off — make its collect job there. */
  const travel = async (e: KqvtEntry) => {
    if (e.leg_job && e.hops?.length) {
      const hop = e.hops[0];
      let leg: CollectState | "gone" | null | undefined = byId.get(e.leg_job);
      if (!leg && now - (e.leg_checked_ms ?? 0) > RECHECK_MS) {
        leg = await lookupJob(e.leg_job, env);
        e.leg_checked_ms = now;
        await savePending(e);
      }
      const v = legVerdict(leg, hop);
      if (v === "wait") return;
      log(`Job ${e.leg_job} - KQ/VT ${v === "arrived" ? `đã tới ${pscName(hop)}` : `chuyến về bị huỷ, chờ chuyến khác tại ${pscName(e.at!)}`} | ${e.psc_name} → ${e.client_name}`, v === "arrived" ? "OK" : "WARN");
      e.leg_job = undefined;
      if (v === "arrived") { e.at = hop; e.hops.shift(); }
      await savePending(e);
    }
    if (!e.hops?.length) return arrive(e);
    // AIH-style (KQVT_VIA): the client's own driver at the PSC it waits at takes it there,
    // when that comes before a ride. Only before it has left on one.
    if (e.early && !e.leg_job && e.at === e.origin) {
      const who = pickupDriverAt(e.client_id, e.at!, jobsToday, now);
      if (who) return arrive({ ...e, psc: e.at!, psc_name: pscName(e.at!) }, who);
    }
    const ride = rideFor(e, jobsToday, (j) => rideable(j, e.hops![0]));
    if (!ride) return;
    const t = legTodos(e);
    const r = await appendStopTodos(ride.job_id, { [e.at!]: [t.pickup], [e.hops[0]]: [t.dropoff] }, env);
    if (r !== "ok") return;
    e.leg_job = ride.job_id;
    await savePending(e);
    log(`Job ${ride.job_id} - KQ/VT đi kèm chuyến về (${itemsText(e.items)}) | ${pscName(e.at!)} → ${pscName(e.hops[0])} → ${e.client_name}`, "OK");
  };

  /** At the client's drop-off: only now is the collect job made — parked like every
   *  collect job, or given to `given`, the client's driver found at the PSC it waits at
   *  (early). A failed create is retried next cycle — the item stays on the list. */
  const arrive = async (e: KqvtEntry, given?: { driverId: string; name: string | undefined }) => {
    const who = given ?? null;
    const res = await createCollectJob(e, e.origin !== e.psc ? `Chuyển từ ${pscName(e.origin!)} theo chuyến về` : "", who, env);
    if (!res.jobId) {
      log(`Giao KQ/VT FAILED - chưa tạo được chuyến lấy tại ${e.psc_name} (${res.status}) | ${pscName(e.origin!)} → ${e.client_name}`, "WARN");
      return;
    }
    const waitKey = e.job_id;
    Object.assign(e, { job_id: res.jobId, hops: undefined, collector: res.driverId ?? undefined, collector_name: res.driverId ? who?.name ?? undefined : undefined,
      smart: !res.driverId || undefined });
    await savePending(e);
    await dropPending(waitKey);
    if (e.smart) await parkCollect(e.job_id, env).catch(() => null);
    log(`Job ${e.job_id} - lấy KQ/VT tại PSC: ${res.driverId ? who?.name ?? "tài xế" : "đỗ chờ tài xế lấy mẫu tại khách"} | ${e.psc_name} → ${e.client_name}`, "OK");
  };

  const attach = async (e: KqvtEntry, job: Job) => {
    const r = await appendStopTodos(job.job_id, { [e.client_id]: [handoverTodo(e)] }, env);
    if (r === "ok") {
      await dropPending(e.job_id);
      await closeItems(e, { state: "giao", job: job.job_id });
      log(`Job ${job.job_id} - KQ/VT giao kèm (${itemsText(e.items)}) | ${e.psc_name} → ${e.client_name}`, "OK");
      return true;
    }
    if (r === "failed") log(`Job ${job.job_id} - KQ/VT: không thêm được to-do giao | ${e.psc_name} → ${e.client_name}`, "WARN");
    return false;
  };

  for (const e of entries) {
    // Still travelling: no collect job exists yet (job_id is the waiting key, < 0).
    if (e.job_id < 0) await travel(e);
    else if (!e.holder) {
      // Today's lists miss a collect job dated another day, and every cancelled one —
      // so one missing from them is read on its own, at most every RECHECK_MS. Without
      // this a cancelled booking sat here until the 24h row (34497484, 2026-10-20).
      let collect: CollectState | "gone" | null | undefined = byId.get(e.job_id);
      if (!collect && now - (e.checked_ms ?? 0) > RECHECK_MS) {
        collect = await lookupJob(e.job_id, env);
        e.checked_ms = now;
        if ((e.direct ? directVerdict(collect) : collectVerdict(collect)) === "wait") await savePending(e);
      }
      if (e.direct) {
        // Follow the job as Cartrack has it: whoever holds it now (the dispatcher may
        // have given or moved it), and whether the PSC stop is done.
        if (collect && collect !== "gone") {
          const id = collect.delivery_driver_id || undefined;
          const picked = collect.stops?.[0]?.stop_status_id === 4;
          if (id !== e.collector || picked !== !!e.collected_ms) {
            const name = driverName(collect as Job);
            e.collector_name = id === e.collector ? e.collector_name : id ? name : undefined;
            e.collector = id;
            e.collected_ms = picked ? e.collected_ms ?? now : undefined;
            await savePending(e);
          }
        }
        const v = directVerdict(collect);
        if (v !== "wait") {
          await dropPending(e.job_id);
          await closeItems(e, v === "done" ? { state: "toi", job: e.job_id, who: e.collector_name } : { state: "huy", job: e.job_id });
          continue;
        }
      }
      const verdict = e.direct ? "wait" : collectVerdict(collect);
      if (verdict === "drop") { await dropPending(e.job_id); await closeItems(e, { state: "huy", job: e.job_id }); continue; }
      if (verdict === "closed") {
        await dropPending(e.job_id);
        await closeItems(e, { state: "xong", job: e.job_id });
        log(`Job ${e.job_id} - KQ/VT: chuyến lấy đã hoàn thành thủ công, bỏ khỏi danh sách chờ | ${e.psc_name} → ${e.client_name}`, "INFO");
        continue;
      }
      // A collect job parked (or nobody's — rolled over, or booked before every one was
      // parked): give it to the driver of the client's pickup once they are at the PSC,
      // else park it again. Left alone once a real driver holds it.
      const parked = collect && collect !== "gone" ? collect.delivery_driver_id === PROXY_DRIVER_ID : false;
      if (verdict === "wait" && !e.direct && collect && collect !== "gone" && (parked || !collect.delivery_driver_id)) {
        // The client's own pickup first; else one within NEAR_PICKUP_KM of the client.
        let who: { driverId: string; name: string | undefined } | null = smartCollector(e, jobsToday, now);
        let near = false;
        if (!who) {
          if (!e.client_at) {
            const at = await clientPosition(e.client_id);
            if (at) { e.client_at = at; await savePending(e); }
          }
          const choices = resolveDriverChoices(config, e.client_id, "", leave, new Date(now));
          const allowed = choices.ok ? choices.drivers.filter((d) => d.onDuty).map((d) => d.driverId) : [];
          who = allowed.length ? await nearCollector(e, jobsToday, now, allowed).catch(() => null) : null;
          near = !!who;
        }
        // Release time to 2 minutes ahead first (Cartrack takes no past time): the
        // driver's app hides a job until its release time, and one parked by the old
        // code carries 23:59 (34529199, 12/11).
        if (who) await updateJobSendToDriverAt(e.job_id, vnTimestamp(new Date(now + 2 * 60_000)), env).catch(() => null);
        const res = who ? await assignJob(who.driverId, e.job_id, env).catch(() => null) : null;
        if (who && res && res.status >= 200 && res.status < 300) {
          e.collector = who.driverId;
          e.collector_name = who.name;
          e.near_pickup = near || undefined;
          await savePending(e);
          log(`Job ${e.job_id} - lấy KQ/VT tại PSC: ${who.name ?? "tài xế"} (đang ở PSC, có chuyến lấy mẫu ${near ? `cách khách dưới ${NEAR_PICKUP_KM} km` : "tại khách"}) | ${e.psc_name} → ${e.client_name}`, "OK");
          // They are at the PSC: make the KQ/VT pickup their next stop, ahead of the
          // sample pickup it rides with (supervisor, 2026-11-16) — Cartrack appends a
          // newly assigned job to the end of the route.
          const stopId = Number(collect.stops?.[0]?.stop_id);
          if (stopId) {
            const moved = await moveStopsToNext(who.driverId, [stopId], vnDate(), env).catch(() => "failed" as const);
            if (moved === "failed") log(`Job ${e.job_id} - KQ/VT: chưa đưa được lên điểm kế tiếp của tài xế | ${e.psc_name} → ${e.client_name}`, "WARN");
          }
        } else if (!parked) {
          await parkCollect(e.job_id, env).catch(() => null);
          // Its old driver (rolled over) no longer has it: /qr says it waits, not "Chờ <name>".
          if (e.collector || e.collector_name) { e.collector = e.collector_name = undefined; await savePending(e); }
        }
      }
      if (verdict === "collected" && collect && collect !== "gone") {
        e.holder = collect.delivery_driver_id!;
        e.holder_name = e.holder === e.collector ? e.collector_name : driverName(collect as Job);
        e.collected_ms = now;
        await savePending(e);
      }
    }
    if (e.holder) {
      const target = handoverTarget(e, jobsToday);
      if (target && await attach(e, target)) continue;
      // Collected by a driver whose pickup is only NEAR the client: no visit there to
      // hang it on, so the delivery is a job of its own.
      if (e.near_pickup && e.holder === e.collector) {
        const line = await deliverFromHolder(e, env, "lấy mẫu gần khách").catch((x) => `KQ/VT - chưa tạo được chuyến giao: ${String(x).slice(0, 120)}`);
        log(line, line.startsWith("Job") ? "OK" : "WARN");
        if (line.startsWith("Job")) continue;
      }
      holders.set(e.client_id, e.holder);
      byClient.set(e.client_id, [...(byClient.get(e.client_id) ?? []), e]);
    }
    if (raisesWaitRow(e, now)) {
      failed.push({
        job_id: e.job_id,
        customer: `${e.psc_name} → ${e.client_name}`,
        reason: "KQVT_WAITING",
        detail: e.job_id < 0
            ? e.leg_job
              ? `${itemsText(e.items)} đang trên chuyến về ${e.leg_job} tới ${pscName(e.hops![0])}`
              : e.hops?.length
                ? `${itemsText(e.items)} đang ở ${pscName(e.at!)}, chưa có chuyến về ${pscName(e.hops[0])} để đi kèm`
                : `${itemsText(e.items)} đã tới ${e.psc_name}, chưa tạo được chuyến lấy`
            : `${itemsText(e.items)} chưa được lấy tại ${e.psc_name}`,
        level: "WARN",
        ts: vnTimestamp(),
      });
    }
  }

  return {
    holders,
    afterAssign: async (job, driverId) => {
      const client = job.stops?.find((s) => s.stop_type_id === 1)?.customer_id;
      const waiting = (client && byClient.get(client)) || [];
      for (const e of [...waiting]) {
        // Taken off the list once hung, so a second pickup at the client this cycle
        // does not get the same hand-over again.
        if (e.holder === driverId && await attach(e, job).catch(() => false)) waiting.splice(waiting.indexOf(e), 1);
      }
    },
  };
}
