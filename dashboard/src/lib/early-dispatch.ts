/**
 * Jobs that were waiting before today begins go out at the START of the day.
 *
 * Two kinds (user, 2026-12-14):
 *  - BOOKED AHEAD: made on an earlier day for today (scheduled today, created
 *    before it) — e.g. a Labcenter booking made yesterday 08:52 for today 08:00.
 *  - ROLLED: carried in from yesterday by the morning rollover.
 *
 * The window gate used to park them until 60 minutes before their pickup time,
 * whatever time the driver's shift started (job 34566715: driver on shift from
 * 06:00, job sent 07:04, clinic 31 km away, arrived 08:42 for 08:00–08:30). Now
 * they are sent at once from DAY_START, and the pickup time becomes the time a
 * driver can really get there: the ride from the location's closest PSC, counted
 * from DAY_START or from the first shift that covers the location, whichever is
 * later (user, 2026-12-14: a 06:00 driver cannot make a 05:30 pickup) — and never
 * before the location opens that day.
 *
 * A booked-ahead job keeps its own time when it is an afternoon slot (from
 * MORNING_CUTOFF): a clinic that asked for 15:00 is not sent a driver at 06:30.
 * Nothing is touched once the job is within an hour of its pickup time: by then
 * the ordinary gate would have sent it anyway, and that is also how a job a
 * dispatcher re-timed with "Hẹn giờ" (released an hour before its time) is left
 * alone.
 *
 * Pure: the cycle supplies the facts (lib/assign.ts). scripts/early-dispatch.test.mts.
 */
import type { Job } from "./types";
import type { WeekHours } from "./location-hours";
import { smartRideMins, ROAD_PER_STRAIGHT_KM } from "./smart-rank";

/** The engine's day starts here (auto-arm, 05:00 — user, 2026-12-14). */
export const DAY_START_MIN = 5 * 60;
/** Rolled jobs only exist from the morning pass (MORNING_PASS_FROM_MIN in auto-arm.ts),
 *  so their ride is counted from then, never from a time already past. */
export const ROLLED_START_MIN = 5 * 60 + 30;
/** A booked-ahead slot from this time on is kept as booked. */
export const MORNING_CUTOFF_MIN = 12 * 60;
/** How far ahead the ordinary window gate sends a job (lib/assign.ts). */
export const GATE_LEAD_MIN = 60;
/** Length of a window we write when the job had none. */
const DEFAULT_SLOT_MIN = 30;

const AUTO_LABELS = new Set(["Booking - Lấy mẫu"]);

/** A client trip made on an earlier day for `today`. Any label other than the
 *  sample-pickup booking means one of our own flows made it (Lịch cố định, PSC
 *  tỉnh, KQ/VT, engine legs, hand-dispatched bookings) and is left to that flow. */
export function isBookedAhead(job: Pick<Job, "create_ts" | "scheduled_delivery_ts" | "labels">, today: string): boolean {
  const created = job.create_ts?.slice(0, 10);
  if (!created || created >= today) return false;
  if (job.scheduled_delivery_ts?.slice(0, 10) !== today) return false;
  return (job.labels ?? []).every((l) => AUTO_LABELS.has(l.replace(/^[^\p{L}\p{N}]+/u, "").trim()));
}

/** "08:00:00+07:00" / "08:00:00+07" / "08:00" → minutes since midnight. */
export function clockMin(t: string | null | undefined): number | null {
  const m = typeof t === "string" ? /^(\d{1,2}):(\d{2})/.exec(t) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export const fmtClock = (min: number): string =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** "1" (Mon) … "7" (Sun) for a VN date, the location_hours key. */
export function weekdayKey(dateVn: string): string {
  const d = new Date(`${dateVn}T12:00:00+07:00`).getUTCDay();
  return String(d === 0 ? 7 : d);
}

export interface LocationFacts {
  /** Straight-line km from the location to its closest PSC (master_clients). */
  nearestPscKm: number | null;
  hours: WeekHours | null;
}

/** Earliest a driver can be there: the ride from the closest PSC, counted from
 *  DAY_START or from `dutyFromMin` (the first minute a config rule covers the
 *  location today) if later, not before opening, rounded up to 5 minutes. null when
 *  neither the ride nor the opening is known, or the location is closed today. */
export function earlyPickupMin(facts: LocationFacts, today: string, dutyFromMin?: number | null, dayStartMin = DAY_START_MIN): number | null {
  const day = facts.hours?.[weekdayKey(today)];
  if (day?.closed) return null;
  const open = clockMin(day?.open);
  const ride = facts.nearestPscKm != null && Number.isFinite(facts.nearestPscKm)
    ? Math.ceil(smartRideMins(facts.nearestPscKm * ROAD_PER_STRAIGHT_KM))
    : null;
  if (ride == null && open == null) return null;
  const base = Math.max(dayStartMin, dutyFromMin ?? 0);
  const t = Math.max(ride == null ? 0 : base + ride, open ?? 0, ride == null && dutyFromMin != null ? dutyFromMin : 0);
  return Math.ceil(t / 5) * 5;
}

export interface EarlyPlan {
  /** Send now: never park to the pickup window. */
  sendNow: boolean;
  /** The new pickup window, when it should change. */
  window?: { from: number; to: number };
  /** Choose the on-duty rule at this time (minutes since midnight) rather than now:
   *  at 05:00 most shifts have not started, and the driver who will do a 06:30
   *  pickup is the one on duty at 06:30. Morning slots only. */
  ruleAtMin?: number;
}

/** What to do with one job. `facts` may be null (not looked up / unknown). */
export function earlyPlan(
  job: Pick<Job, "create_ts" | "scheduled_delivery_ts" | "labels" | "stops">,
  opts: {
    today: string; nowMin: number; rolled: boolean; facts: LocationFacts | null;
    /** First minute (from DAY_START, before MORNING_CUTOFF) a config rule covers the
     *  pickup today; null/absent = none found or not asked. */
    dutyFromMin?: number | null;
  },
): EarlyPlan {
  const { today, nowMin, rolled, facts, dutyFromMin } = opts;
  const ahead = !rolled && isBookedAhead(job, today);
  if (!rolled && !ahead) return { sendNow: false };
  const w = job.stops?.find((s) => s.stop_type_id === 1)?.delivery_windows?.[0];
  const from = clockMin(w?.time_from);
  const to = clockMin(w?.time_to);
  const plan: EarlyPlan = { sendNow: rolled };
  // An afternoon slot booked ahead is kept as booked, and left to the gate.
  const afternoon = ahead && from != null && from >= MORNING_CUTOFF_MIN;
  // Within the ordinary lead nothing is brought forward: the gate sends it anyway,
  // and a "Hẹn giờ" job released an hour before its time must keep that time.
  const early = from == null || nowMin < from - GATE_LEAD_MIN;
  if (early && !afternoon) {
    plan.sendNow = true;
    const target = facts ? earlyPickupMin(facts, today, dutyFromMin, rolled ? ROLLED_START_MIN : DAY_START_MIN) : null;
    if (target != null && target !== from) {
      const len = from != null && to != null && to > from ? to - from : DEFAULT_SLOT_MIN;
      plan.window = { from: target, to: target + len };
    }
  }
  const effFrom = plan.window?.from ?? from;
  if (effFrom != null && effFrom < MORNING_CUTOFF_MIN && !afternoon) plan.ruleAtMin = Math.max(nowMin, effFrom);
  return plan;
}
