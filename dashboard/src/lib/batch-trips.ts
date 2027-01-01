/**
 * "Would the engine have booked it?" — a replay of one day, PSC batches against PSC trips.
 *
 * The plan (user, 2026-12-09): PSC staff stop tapping "Gọi xe"; the engine books the trip
 * itself when a PSC has a batch in Labcenter that no open trip of its route covers. Before
 * the engine books anything, this replays real days in that world so we can see whether a
 * batch's CREATION is early enough to be the trigger, and how the trips would differ.
 *
 * Pure: no IO, no server imports, so the panel can summarise several days itself. The
 * route (`/api/admin/batch-trips`) fetches one day of Labcenter batches + one Cartrack
 * timeline and hands them here. Nothing runs unless someone opens the report.
 *
 * The replay, per route, batches in creation order:
 *  - a batch made while the ENGINE's trip for that route is still waiting for its pickup
 *    rides that trip (the one-trip-per-route rule the /qr button already enforces);
 *  - otherwise the engine books at creation + ENGINE_LAG_MIN (one assign cycle). That
 *    trip's pickup is taken as when the batch was really collected — the driver came when
 *    they came; booking earlier can only bring that forward, so the replay is conservative.
 * Then each engine booking is compared with when the PSC actually tapped for the trip that
 * carried the batch: positive = the engine would have asked sooner.
 */
import type { Job } from "./types";
import { isFarWindowPickup, isStopStarted } from "./job-filters";
import { vnMinutesSinceMidnight } from "./time";

/** PSCs whose trips the ENGINE books from their Labcenter batches (lib/batch-trip-engine.ts).
 *  Their /qr page has no "Đề Nghị Giao Mẫu" button and /api/psc-assign refuses a page
 *  booking for them, except while the engine cannot book (lib/batch-backup.ts).
 *  Pilot: D015 (user, 2026-12-16). D048 added 2026-12-29 (user); D002, D010, D040 and
 *  D041 were on it for part of that day and taken off again (user: "just D015 and D048 for now").
 *  Do NOT add the hubs D004, D007, D009: 25–52% of their trips carry no batch of their own
 *  (measured 22–28/12), so the engine would never book those. */
export const BATCH_TRIP_PSCS: ReadonlySet<string> = new Set(["D015", "D048"]);
export const isBatchTripPsc = (pscPickup: string) => BATCH_TRIP_PSCS.has(`D${/D(\d{3})/.exec(pscPickup)?.[1] ?? ""}`);

/** One assign cycle: the engine sees a new batch at the next cycle after it appears. */
export const ENGINE_LAG_MIN = 3;
const MIN = 60_000;
const BATCH_RE = /^B(\d{3})\d{12}$/;
/** HBC's batches (B199…) are offered to every branch; they have no route of their own. */
const HBC = "199";
const PSC_OUTBOUND_LABEL = "🛵 Vận chuyển mẫu PSC";
const SCHEDULE_LABEL = "📅 Lịch cố định";

export interface LisBatchRow {
  batch_code?: string; status?: string; total_sample?: number; created_at?: string | null;
  created_by?: string | null; transferred_at?: string | null; completed_at?: string | null; cancelled_at?: string | null;
}
export interface RouteRef {
  psc_pickup: string; dropoff_location: string; pickup: string; dropoff: string; no_request: boolean;
}

export type TripSource = "psc" | "schedule" | "other";
export interface TripRef {
  job_id: number; ref: string; source: TripSource; driver: string | null;
  requested: string | null; arrived: string | null; collected: string | null;
}
export interface BatchTripRow {
  code: string; branch: string; samples: number | null; status: string | null;
  created: string | null; transferred: string | null; completed: string | null;
  /** "D006→D001" — the route the engine would book. */
  route: string | null;
  verdict: "book" | "ride" | "skip";
  /** Why the engine would not book this branch at all. */
  skip?: string;
  /** When the engine books (verdict book), or the booking it rides (verdict ride). */
  engine_at: string | null;
  /** The real trip that carried the batch (its code was scanned onto it). */
  trip: TripRef | null;
  /** trip.requested − engine_at in minutes; only for engine bookings vs a real PSC tap. */
  earlier_min: number | null;
  /** The batch was made after the driver was already at the PSC. */
  after_arrival: boolean;
  /** transferred − collected, minutes: is "transferred" the hand-over moment? */
  transfer_vs_pickup_min: number | null;
}
export interface BatchTripDay {
  date: string;
  rows: BatchTripRow[];
  /** PSC-tapped trips carrying no batch code: the engine would never have booked these. */
  no_batch_trips: TripRef[];
  psc_trips: number;
  error?: string;
}

/** ISO from LIS is UTC; a time with no offset is Vietnam time (Cartrack). */
export function tsMs(value?: string | null): number | null {
  if (!value) return null;
  const iso = value.replace(" ", "T");
  const ms = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + "+07:00");
  return Number.isFinite(ms) ? ms : null;
}
/** ms → Vietnam "YYYY-MM-DD HH:MM:SS". */
export function vnText(ms: number | null): string | null {
  return ms === null ? null : new Date(ms + 7 * 60 * MIN).toISOString().slice(0, 19).replace("T", " ");
}
const vn = (value?: string | null) => vnText(tsMs(value));
const code3 = (s: string) => /D(\d{3})/.exec(s)?.[1] ?? null;
const roundMin = (ms: number) => Math.round(ms / MIN);

function sourceOf(j: Job): TripSource {
  const labels = j.labels ?? [];
  if (labels.includes(SCHEDULE_LABEL)) return "schedule";
  // /qr bookings: the reference carries the tap time ("D038→D001_17:21").
  if (labels.includes(PSC_OUTBOUND_LABEL) && /^D\d{3}→.*_\d{2}:\d{2}$/.test(j.reference_number ?? "")) return "psc";
  return "other";
}

function tripRef(j: Job, date: string): TripRef & { requested_ms: number | null; collected_ms: number | null; arrived_ms: number | null } {
  const pickup = j.stops.find((s) => s.stop_type_id === 1);
  const source = sourceOf(j);
  const tap = /_(\d{2}:\d{2})$/.exec(j.reference_number ?? "")?.[1];
  const requested_ms = source === "psc" && tap ? tsMs(`${date} ${tap}:00`) : tsMs(j.scheduled_delivery_ts);
  const arrived_ms = tsMs(pickup?.activity_arrived_ts) ?? tsMs(pickup?.activity_completed_ts);
  const collected_ms = tsMs(pickup?.activity_completed_ts);
  return {
    job_id: j.job_id, ref: j.reference_number ?? String(j.job_id), source,
    driver: j.driver?.first_name || null,
    requested: vnText(requested_ms), arrived: vnText(arrived_ms), collected: vnText(collected_ms),
    requested_ms, arrived_ms, collected_ms,
  };
}
const publicRef = ({ job_id, ref, source, driver, requested, arrived, collected }: TripRef): TripRef =>
  ({ job_id, ref, source, driver, requested, arrived, collected });

/** The route the engine would book for a branch, or why it would not book one. */
export function routeFor(branch: string, routes: RouteRef[]): RouteRef | string {
  if (branch === HBC) return "HBC — đi theo chuyến chi nhánh";
  const own = routes.filter((r) => code3(r.psc_pickup) === branch);
  if (!own.length) return "Không có tuyến PSC";
  const city = own.filter((r) => !/^3PL/i.test(r.dropoff_location));
  if (!city.length) return "PSC tỉnh (3PL)";
  if (city.every((r) => r.no_request)) return "Điểm không nhận yêu cầu (đi ghé)";
  return city.find((r) => !r.no_request)!;
}

export function replayDay(date: string, batches: LisBatchRow[], jobs: Job[], routes: RouteRef[]): BatchTripDay {
  const trips = jobs.map((j) => ({ job: j, ...tripRef(j, date) }));
  const carrier = new Map<string, (typeof trips)[number]>();
  for (const t of trips) for (const c of t.job.item_tracking_numbers ?? []) {
    const prev = carrier.get(c);
    // A batch scanned onto two jobs (PSC → hub → D001): the first pickup is the PSC's trip.
    if (!prev || (t.collected_ms ?? Infinity) < (prev.collected_ms ?? Infinity)) carrier.set(c, t);
  }

  const live = batches
    .filter((b): b is LisBatchRow & { batch_code: string } => !!b.batch_code && BATCH_RE.test(b.batch_code))
    .filter((b) => b.status !== "cancelled" && !b.cancelled_at)
    .sort((a, b) => (tsMs(a.created_at) ?? 0) - (tsMs(b.created_at) ?? 0));

  // The engine's open booking per route: booked at, waiting until the pickup.
  const open = new Map<string, { at: number; until: number | null }>();
  const rows: BatchTripRow[] = live.map((b) => {
    const branch = BATCH_RE.exec(b.batch_code)![1];
    const created = tsMs(b.created_at);
    const t = carrier.get(b.batch_code);
    const trip = t ? publicRef(t) : null;
    const transferred = tsMs(b.transferred_at);
    const base = {
      code: b.batch_code, branch: `D${branch}`, samples: b.total_sample ?? null, status: b.status ?? null,
      created: vnText(created), transferred: vnText(transferred), completed: vn(b.completed_at), trip,
      after_arrival: created !== null && t?.arrived_ms != null && created >= t.arrived_ms,
      transfer_vs_pickup_min: transferred !== null && t?.collected_ms != null ? roundMin(transferred - t.collected_ms) : null,
    };
    const route = routeFor(branch, routes);
    if (typeof route === "string" || created === null) {
      return { ...base, route: null, verdict: "skip", skip: typeof route === "string" ? route : "Batch không có giờ tạo", engine_at: null, earlier_min: null };
    }
    const label = `D${code3(route.psc_pickup)}→${route.dropoff_location.replace(/^BRA - /, "")}`;
    const key = `${route.pickup}|${route.dropoff}`;
    const cur = open.get(key);
    if (cur && (cur.until === null || created < cur.until)) {
      return { ...base, route: label, verdict: "ride", engine_at: vnText(cur.at), earlier_min: null };
    }
    const at = created + ENGINE_LAG_MIN * MIN;
    open.set(key, { at, until: t?.collected_ms ?? null });
    const earlier = t?.source === "psc" && t.requested_ms !== null ? roundMin(t.requested_ms - at) : null;
    return { ...base, route: label, verdict: "book", engine_at: vnText(at), earlier_min: earlier };
  });

  const psc = trips.filter((t) => t.source === "psc");
  const noBatch = psc.filter((t) => !(t.job.item_tracking_numbers ?? []).some((c) => BATCH_RE.test(c)));
  return { date, rows, no_batch_trips: noBatch.map(publicRef), psc_trips: psc.length };
}

export interface BatchTripSummary {
  days: number; batches: number; engine_trips: number; rides: number; skipped: number; psc_trips: number;
  no_batch_trips: number; compared: number; median_earlier: number | null; later_count: number;
  after_arrival: number; median_transfer_vs_pickup: number | null; transfer_samples: number;
}
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export function summarize(days: BatchTripDay[]): BatchTripSummary {
  const rows = days.flatMap((d) => d.rows);
  const bookable = rows.filter((r) => r.verdict !== "skip");
  const earlier = rows.flatMap((r) => (r.earlier_min === null ? [] : [r.earlier_min]));
  const transfer = rows.flatMap((r) => (r.transfer_vs_pickup_min === null ? [] : [r.transfer_vs_pickup_min]));
  return {
    days: days.length, batches: bookable.length,
    engine_trips: rows.filter((r) => r.verdict === "book").length,
    rides: rows.filter((r) => r.verdict === "ride").length,
    skipped: rows.length - bookable.length,
    psc_trips: days.reduce((n, d) => n + d.psc_trips, 0),
    no_batch_trips: days.reduce((n, d) => n + d.no_batch_trips.length, 0),
    compared: earlier.length, median_earlier: median(earlier), later_count: earlier.filter((m) => m < 0).length,
    after_arrival: bookable.filter((r) => r.after_arrival).length,
    median_transfer_vs_pickup: median(transfer), transfer_samples: transfer.length,
  };
}

/* ── Live booking (lib/batch-trip-engine.ts): the decision, pure ─────────────── */

export type BatchTripDecision =
  | { book: true; pending: string[] }
  | { book: false; pending: string[]; reason: "none" | "open"; open_job?: number };

const isPickupDone = (j: Job) => {
  const p = j.stops.find((s) => s.stop_type_id === 1);
  return !!p && (p.stop_status_id === 4 || p.stop_status_id === 5 || !!p.activity_completed_ts);
};

const tripsFrom = (route: RouteRef, jobs: Job[]) => jobs.filter((j) => j.job_status_id !== 3 && j.job_status_id !== 7
  && j.stops.some((s) => s.stop_type_id === 1 && s.customer_id === route.pickup));
/** This route's trips. One booked for it whose drop-off a person changed afterwards still
 *  counts, by its reference: D015→D004 sent to D007 was booked a second time (2027-01-01). */
const ownTrips = (route: RouteRef, jobs: Job[]) => {
  const ref = `${[route.psc_pickup, route.dropoff_location].map((n) => n.replace(/^BRA\s*-\s*/i, "")).join("→")}_`;
  return tripsFrom(route, jobs).filter((j) => j.reference_number?.startsWith(ref)
    || j.stops.some((s) => s.stop_type_id === 2 && s.customer_id === route.dropoff));
};

/** A booked slot more than an hour away (Lịch cố định, Hẹn giờ) that no driver has started:
 *  not a trip on its way, so it must not hold back the batch in front of it. The booking
 *  handler and the engine's duplicate check use the same hour. */
const isLaterTrip = (j: Job, now: Date) => {
  const p = j.stops.find((s) => s.stop_type_id === 1);
  return !!p && !isStopStarted(p) && isFarWindowPickup(p, vnMinutesSinceMidnight(now));
};

/** A trip of this route still waiting for its pickup: while it is there, nothing books. */
export function openTripOf(route: RouteRef, jobs: Job[], now = new Date()): Job | undefined {
  return ownTrips(route, jobs).find((j) => !isPickupDone(j) && !isLaterTrip(j, now));
}

/** Today's batches, plus those made earlier but handed over (transferred) today. One already
 *  transferred on an earlier day is left out: its samples went then, and today's trips cannot
 *  show it, so counting it would send a driver for nothing. */
export function batchesOfDay(rows: LisBatchRow[], date: string): LisBatchRow[] {
  const day = (v?: string | null) => vn(v)?.slice(0, 10);
  return rows.filter((b) => day(b.created_at) === date || (b.status === "transferred" && day(b.transferred_at) === date));
}

/** Does this route need a trip now? See lib/batch-trip-engine.ts for the rule. */
export function batchTripDecision(route: RouteRef, batches: LisBatchRow[], jobs: Job[], now = new Date()): BatchTripDecision {
  const own = ownTrips(route, jobs);
  const done = own.filter(isPickupDone);
  // Scanned onto ANY trip collected here, wherever it goes: the batch has left.
  const carried = new Set(tripsFrom(route, jobs).filter(isPickupDone).flatMap((j) => j.item_tracking_numbers ?? []));
  const lastPickup = Math.max(0, ...done.map((j) => tsMs(j.stops.find((s) => s.stop_type_id === 1)?.activity_completed_ts) ?? 0));
  const pending = batches
    // Only a TRANSFERRED batch books (user, 2026-12-16): the branch hands it over in Labcenter.
    .filter((b) => !!b.batch_code && (b.status === "transferred" || (!!b.transferred_at && b.status !== "created"))
      && b.status !== "cancelled" && b.status !== "completed" && !b.cancelled_at && !b.completed_at)
    // Judged by when it was TRANSFERRED (the trigger), not created: a batch made before a
    // pickup but handed over after it still needs its own trip (B015261217114158, 17/12).
    .filter((b) => !carried.has(b.batch_code!) && (tsMs(b.transferred_at) ?? tsMs(b.created_at) ?? 0) > lastPickup)
    .map((b) => b.batch_code!);
  if (!pending.length) return { book: false, pending, reason: "none" };
  const open = openTripOf(route, own, now);
  if (open) return { book: false, pending, reason: "open", open_job: open.job_id };
  return { book: true, pending };
}

