/**
 * VIP clients, second half (Master Setup → "Khách VIP"): follows the samples from the
 * PSC to the lab's own arrival scan. vip-sla.ts stops at the first drop-off.
 *
 *   Rời PSC trong X phút : dropped at the PSC → the bag LEAVES the PSC.
 *   Tới lab trong X phút : booking (same clock as "Lấy mẫu") → every sample of the trip
 *                          is scanned "arrived" at the lab. One warning before the
 *                          deadline, one alert when it passes.
 *
 * Where the facts come from. Orders carry no trip number, so a trip is matched to the
 * client's orders registered at the PSC it dropped at (assignOrders). Labcenter's
 * "transferred" is a hand scan at the PSC: usually the moment the driver leaves, but
 * sometimes stamped only when the bag is already at the lab (3 of 76 batches,
 * 15/10–24/12). So before saying "still at the PSC" the batch code is looked up on
 * Cartrack's own trips (departureByBatch).
 *
 * Unknown is never late: when Labcenter does not answer, nothing is judged that round.
 *
 * Cost: rides the engine cycle's timeline (no Cartrack call, no new schedule), one look
 * per instance per CHECK_EVERY_MS, and no Labcenter call at all unless a VIP trip with
 * one of these two limits has been collected and is not at the lab yet.
 */
import { receptionistFetch } from "./labcenter";
import { placeLabel } from "./place-label";
import { proxyKind } from "./proxy-drivers";
import { claimLateAlert, pushRunLog } from "./smart-log-kv";
import { sbSelect, sbUpsert } from "./supabase-rest";
import { parseVnTimestamp, vnDate, vnTimestamp } from "./time";
import { isD001 } from "./unmapped-row";
import { LATE_ARRIVAL_LOOKBACK_MIN, loadVipRules, pickupClock, recordVipBreach, type VipRule } from "./vip-sla";
import { sendZaloMessage } from "./zalo";
import type { Job, Stop } from "./types";

const MIN = 60_000;
export const CHECK_EVERY_MS = 5 * MIN;
/** The warning never comes later than this before the deadline. */
export const MIN_LEAD_MIN = 15;
/** Driver at D001 → lab scan (median of 69 batches, 15/10–24/12). */
export const SCAN_MIN = 4;
/** An order may be registered a little before the driver taps "completed" at the PSC. */
const REGISTER_EARLY_MS = 10 * MIN;
/** Longer than this after a drop-off, a newer trip on its way in is the likelier source. */
const REGISTER_LATE_MS = 120 * MIN;
/** A trip older than this is no longer followed (documents-only trips never get an order). */
const FOLLOW_MS = 8 * 60 * MIN;
const MAX_ORDERS = 40;
const MAX_BATCHES = 8;

export interface LabTrip {
  job_id: number;
  rule: VipRule;
  customer_name: string | null;
  /** The account code the customer name starts with: Labcenter's client code. */
  client_code: string | null;
  psc_id: string;
  /** "D026"; "D001" when the trip goes straight to the lab. */
  psc: string;
  direct: boolean;
  requested_ms: number;
  start_ref: string;
  collected_ms: number | null;
  dropped_ms: number | null;
  driver_id: string | null;
  driver_name: string | null;
}

export interface LabOrder { id: string; branch: string; registered_ms: number; samples: LabSample[] }
export interface LabSample { id: string; transferred_ms: number | null; arrived_ms: number | null }
export interface LabFacts {
  orders: number;
  /** Set only once EVERY sample carries the stamp: the last one. */
  transferred_ms: number | null;
  arrived_ms: number | null;
}

export type LabAlertKind = "psc" | "lab_soon" | "lab";
export interface LabAlert {
  kind: LabAlertKind;
  trip: LabTrip;
  limit_min: number;
  started_ms: number;
  deadline_ms: number;
  arrived_ms: number | null;
  left_ms: number | null;
  orders: number;
  minutes_over: number;
}

const stamp = (ts: string | null | undefined): number | null => {
  if (!ts) return null;
  const ms = parseVnTimestamp(ts).getTime();
  return Number.isFinite(ms) ? ms : null;
};
/** Labcenter stamps are UTC and say so; one without an offset is Vietnam time. */
const labStamp = (ts: string | null | undefined): number | null => {
  if (!ts) return null;
  const iso = ts.replace(" ", "T");
  const ms = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}+07:00`);
  return Number.isFinite(ms) ? ms : null;
};
const hhmm = (ms: number) => vnTimestamp(new Date(ms)).slice(11, 16);
const pscOf = (name: string | null | undefined) => /\bD\d{3}\b/.exec(name ?? "")?.[0] ?? null;

/** Pure. Today's trips of the clients that have one of the two limits. */
export function findLabTrips(jobs: Job[], rules: ReadonlyMap<string, VipRule>, today: string, skip: (job: Job) => boolean = () => false): LabTrip[] {
  const out = new Map<number, LabTrip>();
  for (const job of jobs) {
    if (!job || out.has(job.job_id) || ![2, 4, 5].includes(job.job_status_id ?? 0)) continue;
    const pickup = job.stops?.find((s) => s.stop_type_id === 1);
    const drop = job.stops?.find((s) => s.stop_type_id === 2);
    const rule = pickup?.customer_id ? rules.get(pickup.customer_id) : undefined;
    if (!rule || !pickup || !drop?.customer_id || (!rule.lab_within_min && !rule.psc_leave_within_min) || skip(job)) continue;
    const direct = isD001(drop.customer_id);
    const psc = direct ? "D001" : pscOf(drop.customer_name);
    const clock = pickupClock(job, pickup, today);
    if (!psc || !clock) continue;
    const collected = stamp(pickup.activity_completed_ts);
    // Closed without a pickup: rejected or cancelled, there are no samples to follow.
    if (job.job_status_id === 5 && collected == null) continue;
    const name = pickup.customer_name ?? rule.customer_name ?? null;
    const d = job.driver;
    out.set(job.job_id, {
      job_id: job.job_id, rule, customer_name: name,
      client_code: /^\s*(\d{4,})\s*-/.exec(name ?? "")?.[1] ?? null,
      psc_id: drop.customer_id, psc, direct,
      requested_ms: clock.started, start_ref: clock.ref,
      collected_ms: collected, dropped_ms: stamp(drop.activity_completed_ts),
      driver_id: job.delivery_driver_id ?? null,
      driver_name: job.delivery_driver_id && d ? `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || null : null,
    });
  }
  return [...out.values()];
}

/**
 * Pure. Which trip brought each order: same client code, registered at the PSC the trip
 * dropped at. The latest trip dropped there in the last two hours wins; otherwise (the
 * driver tapped "completed" late, 03/11) the latest trip collected by then.
 * `trips` must hold the finished trips too, or their orders would fall to the next one.
 */
export function assignOrders(trips: LabTrip[], orders: LabOrder[]): Map<number, LabOrder[]> {
  const out = new Map<number, LabOrder[]>();
  for (const o of orders) {
    const at = trips.filter((t) => t.psc === o.branch && t.collected_ms != null);
    const latest = (list: LabTrip[], key: "dropped_ms" | "collected_ms") => [...list].sort((a, b) => b[key]! - a[key]!)[0];
    const dropped = latest(at.filter((t) => t.dropped_ms != null && t.dropped_ms <= o.registered_ms + REGISTER_EARLY_MS), "dropped_ms");
    const collected = latest(at.filter((t) => t.collected_ms! <= o.registered_ms), "collected_ms");
    const trip = dropped && o.registered_ms - dropped.dropped_ms! <= REGISTER_LATE_MS ? dropped : collected ?? dropped;
    if (trip) out.set(trip.job_id, [...(out.get(trip.job_id) ?? []), o]);
  }
  return out;
}

/** Pure. The trip's samples as one: a stamp counts once every sample has it. */
export function labFacts(orders: LabOrder[]): LabFacts {
  const samples = orders.flatMap((o) => o.samples);
  const last = (key: "transferred_ms" | "arrived_ms") =>
    samples.length && samples.every((s) => s[key] != null) ? Math.max(...samples.map((s) => s[key]!)) : null;
  return { orders: orders.length, transferred_ms: last("transferred_ms"), arrived_ms: last("arrived_ms") };
}

/** Pure. What is due now for one trip. `rideMin` = our own measured PSC → D001 minutes. */
export function judgeLabTrip(trip: LabTrip, facts: LabFacts, leftMs: number | null, rideMin: number | null, now: number): LabAlert[] {
  const out: LabAlert[] = [];
  const add = (kind: LabAlertKind, limit: number, started: number, deadline: number, arrived: number | null) =>
    out.push({ kind, trip, limit_min: limit, started_ms: started, deadline_ms: deadline, arrived_ms: arrived, left_ms: leftMs,
      orders: facts.orders, minutes_over: Math.max(0, Math.floor(((arrived ?? now) - deadline) / MIN)) });

  const psc = trip.rule.psc_leave_within_min;
  if (psc && !trip.direct && trip.dropped_ms != null && leftMs == null && facts.arrived_ms == null) {
    const deadline = trip.dropped_ms + psc * MIN;
    if (now >= deadline) add("psc", psc, trip.dropped_ms, deadline, null);
  }

  const lab = trip.rule.lab_within_min;
  if (lab) {
    const deadline = trip.requested_ms + lab * MIN;
    if (facts.arrived_ms != null) {
      if (facts.arrived_ms > deadline && now - facts.arrived_ms <= LATE_ARRIVAL_LOOKBACK_MIN * MIN) add("lab", lab, trip.requested_ms, deadline, facts.arrived_ms);
    } else if (now >= deadline) {
      add("lab", lab, trip.requested_ms, deadline, null);
    } else {
      // The least time still needed, never a guess at the parts nobody has measured.
      const ride = trip.direct || rideMin == null ? 0 : leftMs == null ? rideMin : Math.max(0, rideMin - (now - leftMs) / MIN);
      const lead = Math.max(MIN_LEAD_MIN, ride + (trip.direct ? 0 : SCAN_MIN));
      if (now + lead * MIN >= deadline) add("lab_soon", lab, trip.requested_ms, deadline, null);
    }
  }
  return out;
}

const dur = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m} phút`;
};

/** Pure. Where the samples are, in one line. */
function whereLine(a: LabAlert): string {
  const t = a.trip;
  if (t.collected_ms == null) return "Mẫu chưa được lấy";
  if (t.dropped_ms == null && a.left_ms == null) return `Đang trên đường tới ${t.psc}, lấy lúc ${hhmm(t.collected_ms)}`;
  if (t.direct) return `Đã giao D001 lúc ${hhmm(t.dropped_ms!)}, lab chưa quét nhận${a.orders ? "" : " (chưa thấy đơn trên Labcenter)"}`;
  if (a.left_ms != null) return `Đã rời ${t.psc} lúc ${hhmm(a.left_ms)}, lab chưa quét nhận`;
  return `Mẫu ở ${t.psc} từ ${hhmm(t.dropped_ms!)}, ${a.orders ? "chưa rời đi" : "chưa thấy đơn trên Labcenter"}`;
}

export function formatLabAlert(a: LabAlert, now: number): string {
  const t = a.trip;
  const promise = `cam kết ${dur(a.limit_min)} từ lúc ${t.start_ref}`;
  const head = a.kind === "psc"
    ? `⭐ VIP chờ ở ${t.psc} quá ${dur(a.limit_min)}: đã ${dur(Math.floor((now - a.started_ms) / MIN))}`
    : a.kind === "lab_soon"
      ? `⭐ VIP sắp trễ tới lab: còn ${dur(Math.max(0, Math.ceil((a.deadline_ms - now) / MIN)))}, hạn ${hhmm(a.deadline_ms)} (${promise})`
      : a.arrived_ms != null
        ? `⭐ VIP tới lab trễ ${dur(a.minutes_over)}: lab nhận lúc ${hhmm(a.arrived_ms)} (${promise})`
        : `⭐ VIP trễ tới lab ~${dur(a.minutes_over)} (${promise}, hạn ${hhmm(a.deadline_ms)})`;
  return [
    head,
    t.customer_name ? placeLabel(t.customer_name) : "N/A",
    ...(a.arrived_ms == null ? [whereLine(a)] : []),
    `https://fleetweb-vn.cartrack.com/delivery/map?job=${t.job_id}`,
  ].join("\n");
}

// ── Labcenter reads. null = did not answer, so nothing may be concluded. ─────

async function lab<T>(path: string, params: URLSearchParams, missing?: T): Promise<T | null> {
  const res = await receptionistFetch(`https://api.labcenter.vn${path}?${params}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  // A cancelled order has no sample sheet and answers 400.
  if (missing !== undefined && (res?.status === 400 || res?.status === 404)) return missing;
  if (!res?.ok) return null;
  return ((await res.json().catch(() => null))?.data ?? null) as T | null;
}

const segments = new Map<string, string>();
/** The order search returns nothing at all without the client's segment. */
async function segmentOf(code: string): Promise<string | null> {
  const known = segments.get(code);
  if (known) return known;
  const rows = await lab<{ code?: string; customer_segment_id?: number }[]>("/spc-pos/api/client", new URLSearchParams({ q: code, limit: "20" }));
  const id = Array.isArray(rows) ? rows.find((r) => String(r.code) === code)?.customer_segment_id : undefined;
  if (id) segments.set(code, String(id));
  return id ? String(id) : null;
}

const branches = new Map<string, string>();
/** Orders whose samples are all at the lab: nothing about them changes any more. */
const settled = new Map<string, LabOrder>();

type SampleRow = { sample_id: string | number; transferred_time?: string | null; sample_arrived_time?: string | null; sample_canceled_time?: string | null };

async function readOrder(id: string, registered: number): Promise<LabOrder | null> {
  const done = settled.get(id);
  if (done) return done;
  const [order, rows] = await Promise.all([
    branches.has(id) ? { branch_code: branches.get(id) } : lab<{ branch_code?: string }>("/spc-pos/api/orders", new URLSearchParams({ visit_number: id })),
    lab<SampleRow[]>("/spc-lis/api/v1/test-results/order-sample-details", new URLSearchParams({ order_id: id }), []),
  ]);
  if (!order?.branch_code || !Array.isArray(rows)) return null;
  branches.set(id, order.branch_code);
  const out: LabOrder = {
    id, branch: order.branch_code, registered_ms: registered,
    samples: rows.filter((s) => !s.sample_canceled_time).map((s) => ({ id: String(s.sample_id), transferred_ms: labStamp(s.transferred_time), arrived_ms: labStamp(s.sample_arrived_time) })),
  };
  if (out.samples.length && out.samples.every((s) => s.arrived_ms != null)) settled.set(id, out);
  return out;
}

/** The client's orders registered since `since`, with their samples. */
async function clientOrders(code: string, since: number): Promise<LabOrder[] | null> {
  const segment = await segmentOf(code);
  if (!segment) return null;
  const found: { id: string; at: number }[] = [];
  for (let offset = 0; ; offset += 100) {
    const rows = await lab<{ order_id?: string; client_code?: string; created_at?: string }[]>("/spc-pos/api/orders/search", new URLSearchParams({
      client_code: code, segment_id: segment, date_from: vnDate(new Date(since - 24 * 60 * MIN)), limit: "100", offset: String(offset), order_by: "created_at", order_direction: "desc",
    }));
    if (!Array.isArray(rows)) return null;
    for (const r of rows) {
      const at = labStamp(r.created_at);
      if (r.order_id && String(r.client_code) === code && at != null && at >= since) found.push({ id: String(r.order_id), at });
    }
    // Newest first: once a page reaches back past `since`, the rest is older still.
    if (rows.length < 100 || (labStamp(rows.at(-1)?.created_at) ?? 0) < since) break;
  }
  if (found.length > MAX_ORDERS) { console.error(`[vip-lab] ${code}: ${found.length} orders, not judged`); return null; }
  const out: LabOrder[] = [];
  for (let i = 0; i < found.length; i += 5) {
    const part = await Promise.all(found.slice(i, i + 5).map((f) => readOrder(f.id, f.at)));
    if (part.some((o) => !o)) return null;
    out.push(...(part as LabOrder[]));
  }
  return out;
}

/** Pure. When a Cartrack trip collected one of `codes` at the PSC. */
export function departureOnCartrack(codes: ReadonlySet<string>, pscId: string, jobs: Job[]): number | null {
  const left = jobs.filter((j) => (j.item_tracking_numbers ?? []).some((c) => codes.has(c)))
    .map((j) => stamp(j.stops.find((s: Stop) => s.stop_type_id === 1 && s.customer_id === pscId)?.activity_completed_ts))
    .filter((ms): ms is number => ms != null);
  return left.length ? Math.max(...left) : null;
}

/** The bag's departure read from the trip carrying its batch. undefined = Labcenter did not answer. */
async function departureByBatch(trip: LabTrip, orders: LabOrder[], jobs: Job[], now: number): Promise<number | null | undefined> {
  const ids = new Set(orders.flatMap((o) => o.samples.map((s) => s.id)));
  if (!ids.size) return null;
  const from = Math.min(...orders.map((o) => o.registered_ms)) - 5 * MIN;
  const p = new URLSearchParams({ batch_code: "", status: "", created_at_from: new Date(from).toISOString(), created_at_to: new Date(now).toISOString(), page: "1", per_page: "100", order_direction: "desc" });
  p.append("source_location[]", trip.psc.slice(1));
  const list = await lab<{ batch_code: string; status?: string }[]>("/spc-lis/api/v1/batch", p);
  if (!Array.isArray(list)) return undefined;
  // Only a batch some trip already collected can show that the bag left.
  const collected = list.filter((b) => b.status !== "cancelled" && departureOnCartrack(new Set([b.batch_code]), trip.psc_id, jobs) != null).slice(0, MAX_BATCHES);
  const details = await Promise.all(collected.map((b) => lab<{ samples?: { sample_id: string | number }[] }>("/spc-lis/api/v1/batch/details", new URLSearchParams({ batch_code: b.batch_code }))));
  if (details.some((d) => !d)) return undefined;
  const codes = new Set(collected.filter((_, i) => details[i]!.samples?.some((s) => ids.has(String(s.sample_id)))).map((b) => b.batch_code));
  return codes.size ? departureOnCartrack(codes, trip.psc_id, jobs) : null;
}

// ── Our own ride minutes PSC → D001: the median of the last 40 trips. ────────
const RIDE_TTL_MS = 12 * 60 * MIN;
const rides = new Map<string, { at: number; min: number | null }>();
async function rideMinutes(pscId: string, now: number): Promise<number | null> {
  const hit = rides.get(pscId);
  if (hit && now - hit.at < RIDE_TTL_MS) return hit.min;
  let min: number | null = null;
  try {
    const rows = await sbSelect<{ pickup_completed_ts: string; dropoff_completed_ts: string }>("pay_jobs",
      `select=pickup_completed_ts,dropoff_completed_ts&pickup_customer_id=eq.${pscId}&dropoff_name=eq.${encodeURIComponent("BRA - D001")}&order=trip_date.desc&limit=40`);
    // Under 5 minutes is a Grab hand-over closed by hand, not a ride.
    const mins = rows.map((r) => (Date.parse(r.dropoff_completed_ts) - Date.parse(r.pickup_completed_ts)) / MIN).filter((m) => m >= 5).sort((a, b) => a - b);
    min = mins.length ? mins[Math.floor(mins.length / 2)] : null;
  } catch (e) {
    console.error("[vip-lab] ride minutes unreadable:", String(e).slice(0, 160));
  }
  rides.set(pscId, { at: now, min });
  return min;
}

// ── The run ─────────────────────────────────────────────────────────────────
/** Trips already at the lab, and alerts already claimed: not asked again by this instance. */
const finished = new Set<number>();
const claimed = new Set<string>();
let lastRun = 0;

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

/** Called by the assign cycle with today's jobs. Never throws. `mayAlert` = inside alert hours. */
export async function maybeTrackVipLab(jobs: Job[], opts: { skip: (job: Job) => boolean; mayAlert: boolean }, now = Date.now()): Promise<void> {
  if (now - lastRun < CHECK_EVERY_MS) return;
  lastRun = now;
  try {
    const rules = await loadVipRules();
    const trips = findLabTrips(jobs, rules, vnDate(new Date(now)), opts.skip);
    let open = trips.filter((t) => !finished.has(t.job_id) && now - (t.collected_ms ?? t.requested_ms) < FOLLOW_MS && t.requested_ms <= now);
    if (!open.length) return;
    // Another instance may have seen these arrive already.
    const rows = await sbSelect<{ job_id: number }>("vip_lab_trips", `select=job_id&job_id=in.(${open.map((t) => t.job_id).join(",")})`);
    for (const r of rows) finished.add(r.job_id);
    open = open.filter((t) => !finished.has(t.job_id));

    const byCode = new Map<string, LabTrip[]>();
    for (const t of open) if (t.client_code && t.collected_ms != null) byCode.set(t.client_code, [...(byCode.get(t.client_code) ?? []), t]);
    const ordersOf = new Map<number, LabOrder[]>();
    const unknown = new Set<number>();
    await Promise.all([...byCode].map(async ([code, list]) => {
      const orders = await clientOrders(code, Math.min(...list.map((t) => t.collected_ms!)));
      if (!orders) { for (const t of list) unknown.add(t.job_id); return; }
      for (const [id, o] of assignOrders(trips.filter((t) => t.client_code === code), orders)) ordersOf.set(id, o);
    }));
    if (unknown.size) console.error(`[vip-lab] Labcenter unavailable for ${unknown.size} trip(s)`);

    for (const trip of open) {
      // No account code in the name: its orders cannot be looked up, so nothing is known.
      if (unknown.has(trip.job_id) || (trip.collected_ms != null && !trip.client_code)) continue;
      const orders = ordersOf.get(trip.job_id) ?? [];
      const facts = labFacts(orders);
      let left = trip.direct ? null : facts.transferred_ms;
      const ride = trip.direct ? null : await rideMinutes(trip.psc_id, now);
      let due = judgeLabTrip(trip, facts, left, ride, now).filter((a) => !claimed.has(`${trip.job_id}:${a.kind}`));
      // About to say the bag is still at the PSC: check the batch on Cartrack first.
      if (opts.mayAlert && due.length && !trip.direct && left == null && facts.arrived_ms == null && orders.length) {
        const seen = await departureByBatch(trip, orders, jobs, now);
        if (seen === undefined) continue;
        left = seen;
        due = judgeLabTrip(trip, facts, left, ride, now).filter((a) => !claimed.has(`${trip.job_id}:${a.kind}`));
      }
      if (opts.mayAlert) for (const a of due) await send(a, now);
      if (facts.arrived_ms != null) {
        // A transfer scanned as the bag reaches the lab says nothing about when it left.
        if (left != null && facts.arrived_ms - left < 5 * MIN) left = null;
        await sbUpsert("vip_lab_trips", [{
          job_id: trip.job_id, customer_id: trip.rule.customer_id, psc: trip.psc, requested_at: iso(trip.requested_ms), collected_at: iso(trip.collected_ms),
          dropped_at: iso(trip.dropped_ms), left_psc_at: iso(left), lab_at: iso(facts.arrived_ms), lab_within_min: trip.rule.lab_within_min ?? null,
        }], "job_id", 500, true);
        finished.add(trip.job_id);
      }
    }
  } catch (e) {
    console.error("[vip-lab]", String(e).slice(0, 300));
  }
}

async function send(a: LabAlert, now: number): Promise<void> {
  const botToken = process.env.ZALO_ADMIN_BOT_TOKEN, chatId = process.env.ZALO_ADMIN_CHAT_ID;
  if (!botToken || !chatId) return;
  const t = a.trip;
  claimed.add(`${t.job_id}:${a.kind}`);
  if (!(await claimLateAlert(t.job_id, "prod", 86400, `vip-${a.kind}`))) return;
  const sent = await sendZaloMessage(botToken, chatId, formatLabAlert(a, now), "markdown");
  await pushRunLog([{ ts: vnTimestamp(new Date(now)), level: sent ? "INFO" : "WARN",
    msg: `VIP ${a.kind} alert ${sent ? "sent" : "failed"} for job ${t.job_id} (${t.psc}, limit ${a.limit_min} phút)` }]).catch(() => {});
  if (!sent || a.kind === "lab_soon") return;
  await recordVipBreach({
    job_id: t.job_id, kind: a.kind, customer_id: t.rule.customer_id, customer_name: t.customer_name, dropoff_name: a.kind === "psc" ? t.psc : "D001",
    limit_min: a.limit_min, started_ms: a.started_ms, start_ref: t.start_ref, deadline_ms: a.deadline_ms, arrived_ms: a.arrived_ms, minutes_over: a.minutes_over,
    driver_id: t.driver_id, driver_name: proxyKind(t.driver_name, t.driver_id) ? null : t.driver_name,
  });
}
