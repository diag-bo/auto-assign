/**
 * Shared primitives for smart-assign driver ranking.
 * Used by lib/assign.ts (production path) and app/api/smart-assign/route.ts (preview endpoint).
 */

import type { TimelineStop } from "./types";
import { isFarWindowPickup } from "./job-filters";
import { GPS_MAX_AGE_MS } from "./far-assign";
import { haversineKm } from "./distance";
import { parseVnTimestamp } from "./time";

export type RefLabel =
  | "Arrived"
  | "En Route"
  | "Next Stop"
  | "First Stop"
  | "Available"
  | "Start Location";

export interface RefStop {
  lat: number;
  lon: number;
  label: RefLabel;
  customerName: string | null;
  /** Timestamp used in tiebreak — semantics depend on label (see selectReferenceStop). */
  tiebreakTs: string | null;
  /**
   * Secondary distance reference: the driver's last completed stop.
   * Only set for "Next Stop" — the driver finished their previous stop but has
   * not started the next leg (status 1, not 2), so they may still be physically
   * at the last completed location. Distance ranking takes the min over
   * {lat,lon} (next stop) and {altLat,altLon} (last completed stop).
   */
  altLat?: number | null;
  altLon?: number | null;
  /**
   * True when this anchor is a stop of a PLANNED job the driver has not started
   * — the job carries a Cartrack plan marker and no stop of it is arrived, en
   * route or completed. A plan lays a driver's whole day out in advance, so its
   * untouched stops are a schedule, not a position; callers re-anchor these (see
   * isUnreachedAnchor). Two pending stops are deliberately NOT flagged:
   *   • a stop of a plan job already under way (pickup collected, lab run open)
   *     — that driver is committed to going;
   *   • an AD-HOC stop, planned or not — someone dispatched that job to this
   *     driver specifically, which is a real commitment to honour.
   */
  plannedUnstarted?: boolean;
}

/**
 * Route-state priority. Higher = more likely to be assigned.
 * Applied between distance and the per-label tiebreak ts.
 */
export const ROUTE_STATE_PRIORITY: Record<RefLabel, number> = {
  "Start Location": 5,
  "Available":      4,
  "Arrived":        3,
  "En Route":       2,
  "First Stop":     1,
  "Next Stop":      1,
};

/**
 * True when a timeline stop belongs to a job released from a Cartrack plan — a
 * recurring route slot, laid out for the whole day in advance. `planId` is set
 * on few stops; `lastAssignedPlanId` is the one actually populated (the same
 * marker the day-boundary rollover reads, in its timeline spelling).
 */
export function isPlanStop(s: TimelineStop): boolean {
  return s.planId != null || s.lastAssignedPlanId != null;
}

/**
 * Select the reference stop for a driver from their ordered timeline stops.
 * Priority: Arrived (3) → En Route (2) → Next pending after last completed → First pending → Available (last stop)
 * Returns null when no usable stop exists.
 *
 * tiebreakTs semantics by label:
 *  - Arrived       → that stop's activityArrivedTs
 *  - En Route      → that stop's activityStartedTs
 *  - Next Stop     → max activityCompletedTs across completed stops
 *  - Available     → max activityCompletedTs across completed stops
 *  - First Stop    → driverShiftStartTs (caller supplies)
 *  - Start Location is assigned by the caller (no route today), not by this function.
 */
export function selectReferenceStop(
  stops: TimelineStop[],
  driverShiftStartTs?: string | null
): RefStop | null {
  const valid = stops.filter((s) => s.latitude && s.longitude);
  if (valid.length === 0) return null;

  // Jobs this driver has actually touched — any stop of the job arrived (3),
  // en route (2) or completed (4).
  const startedJobIds = new Set<number>();
  for (const s of stops) if (s.stopStatusId !== 1) startedJobIds.add(s.jobId);

  const toRef = (s: TimelineStop, label: RefLabel, tiebreakTs: string | null): RefStop => ({
    lat: s.latitude,
    lon: s.longitude,
    label,
    customerName: s.customerName ?? null,
    tiebreakTs,
    plannedUnstarted: s.stopStatusId === 1 && isPlanStop(s) && !startedJobIds.has(s.jobId),
  });

  const arrived = valid.find((s) => s.stopStatusId === 3);
  if (arrived) return toRef(arrived, "Arrived", arrived.activityArrivedTs ?? null);

  const enRoute = valid.find((s) => s.stopStatusId === 2);
  if (enRoute) return toRef(enRoute, "En Route", enRoute.activityStartedTs ?? null);

  let lastCompletedIdx = -1;
  let maxCompletedTs: string | null = null;
  let lastDoneByTime: TimelineStop | null = null;
  for (let i = 0; i < valid.length; i++) {
    if (valid[i].stopStatusId !== 4) continue;
    lastCompletedIdx = i;
    const ts = valid[i].activityCompletedTs;
    if (ts && (!maxCompletedTs || ts > maxCompletedTs)) {
      maxCompletedTs = ts;
      lastDoneByTime = valid[i];
    }
  }

  if (lastCompletedIdx === -1) {
    if (valid.every((s) => s.stopStatusId === 1)) {
      return toRef(valid[0], "First Stop", driverShiftStartTs ?? null);
    }
    return null;
  }

  const nextPending = valid.slice(lastCompletedIdx + 1).find((s) => s.stopStatusId === 1);
  if (nextPending) {
    // Driver hasn't started this leg yet → may still be at the last completed
    // stop. Attach it as a secondary distance reference (min of both is used).
    const lastDone = lastDoneByTime ?? valid[lastCompletedIdx];
    return {
      ...toRef(nextPending, "Next Stop", maxCompletedTs),
      altLat: lastDone.latitude ?? null,
      altLon: lastDone.longitude ?? null,
    };
  }

  return toRef(valid[valid.length - 1], "Available", maxCompletedTs);
}

/**
 * Name shown in the log where the anchor is the driver's live GPS fix rather
 * than a named location.
 */
export const LIVE_GPS_NAME = "live GPS";

/** Name shown in the log where the anchor fell back to the driver's last completed stop. */
export const LAST_STOP_NAME = "last stop";

/**
 * True when the anchor is a place the driver has NOT actually been:
 *  - no reference at all → the caller's start_location fallback, which is where
 *    the driver is *rostered* to begin, not where they are;
 *  - an untouched stop of a PLANNED job (`plannedUnstarted`).
 * Both read as fact and can beat a driver standing on the pickup: on 27/08 a
 * route-free driver whose start_location IS the pickup scored 0 km and won the
 * Start-Location priority band, while his own GPS put him 6.3 km away — the
 * driver actually at the pickup came second. Measured the same day, 16 of 17
 * drivers anchored on a not-yet-started next stop were still sitting on their
 * last completed one, up to 14 km from the anchor.
 * "Arrived", "En Route", a completed stop, a stop of a plan job already under
 * way, and every AD-HOC stop are real commitments and are never overridden.
 */
export function isUnreachedAnchor(ref: RefStop | null): boolean {
  return ref === null || ref.plannedUnstarted === true;
}

/**
 * Re-anchor onto the driver's live GPS fix, keeping the route-state label — and
 * therefore the priority band — intact. Position and availability are separate
 * questions: a driver with 30 planned stops ahead is still the least available
 * one, they are just measured from where they actually are.
 */
export function liveGpsRef(
  ref: RefStop | null,
  lat: number,
  lon: number,
  shiftStartTs: string | null
): RefStop {
  return {
    lat,
    lon,
    label: ref?.label ?? "Start Location",
    customerName: LIVE_GPS_NAME,
    tiebreakTs: ref?.tiebreakTs ?? shiftStartTs ?? null,
  };
}

/**
 * No GPS fix, but the driver has a last completed stop attached (the "Next Stop"
 * alt point) — that is the last place we know they stood, so anchor there and
 * drop the unreached point rather than taking the flattering minimum of the two.
 */
export function lastRealPositionRef(ref: RefStop): RefStop | null {
  if (ref.altLat == null || ref.altLon == null) return null;
  return {
    ...ref,
    lat: ref.altLat,
    lon: ref.altLon,
    customerName: LAST_STOP_NAME,
    altLat: null,
    altLon: null,
    plannedUnstarted: false,
  };
}

/** Stats derived from a driver's timeline stops. */
export interface DriverStopStats {
  total: number;
  active: number;
  done: number;
  lastCompletedTs: string | null;
}

export function computeStopStats(stops: TimelineStop[]): DriverStopStats {
  let active = 0;
  let lastCompletedTs: string | null = null;
  for (const s of stops) {
    if (s.stopStatusId !== 4) { active++; continue; }
    if (s.activityCompletedTs && (!lastCompletedTs || s.activityCompletedTs > lastCompletedTs)) {
      lastCompletedTs = s.activityCompletedTs;
    }
  }
  return { total: stops.length, active, done: stops.length - active, lastCompletedTs };
}

/**
 * Band width (km) for the En-Route GPS tiebreak. Two en-route drivers whose
 * live-GPS haversine to the pickup falls in different `floor(gpsKm / BAND)`
 * bins are split by GPS; within the same bin we defer to the started-earliest
 * (FIFO) tiebreak so ping jitter (~0.1 km) doesn't override fairness.
 */
export const GPS_TIEBREAK_BAND_KM = 1.2;

/**
 * En-Route-only GPS tiebreak, returned as a comparator delta (0 = defer to the
 * next key). When two drivers are both en route to (effectively) the pickup,
 * the road distance from their reference stop is ~0 for both and discards who
 * is physically closer to arriving; live-GPS haversine recovers that signal.
 *
 * Banded (not a raw `> BAND` deadband) on purpose: a raw deadband is
 * non-transitive and corrupts Array.sort once 3+ candidates straddle the
 * threshold. Comparing `floor(gpsKm / BAND)` bins is a total order, hence
 * transitive. Callers MUST apply this only AFTER the route-state-priority
 * check has found equal priority: "En Route" uniquely owns priority 2, so an
 * equal-priority group is homogeneously En Route and the banded order stays
 * transitive within it. (If another label is ever given priority 2, revisit.)
 */
export function enRouteGpsBand(
  a: { label: RefLabel | null; gpsKm: number },
  b: { label: RefLabel | null; gpsKm: number }
): number {
  if (a.label !== "En Route" || b.label !== "En Route") return 0;
  return Math.floor(a.gpsKm / GPS_TIEBREAK_BAND_KM) - Math.floor(b.gpsKm / GPS_TIEBREAK_BAND_KM);
}

/**
 * Idle-time band width (minutes). Two candidates whose idle time (now − last
 * activity) falls in the same `floor(idleMin / BAND)` bucket are treated as
 * equally idle and defer to jobsDone; a candidate idle a clearly-longer band
 * wins outright. This is the dial between longest-idle fairness (small band)
 * and workload balancing (large band).
 */
export const IDLE_TIEBREAK_BAND_MIN = 30;

/**
 * Idle band for a candidate — higher = idle longer = ranks first. `tiebreakTs`
 * is the per-label last-activity time (Available→completed, En Route→started, …),
 * VN-local possibly with a "+07" offset, so we slice HH:MM (never Date-parse — it
 * NaNs on the offset form; see assign.hhmmVn / [[cartrack_api]]). null/unparseable
 * → maximally idle (preserves the prior "null sorts first" semantics).
 */
export function idleBand(tiebreakTs: string | null, nowMinutes: number): number {
  if (!tiebreakTs) return Number.MAX_SAFE_INTEGER;
  const m = /[ T](\d{2}):(\d{2})/.exec(tiebreakTs);
  if (!m) return Number.MAX_SAFE_INTEGER;
  const tsMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  const idleMin = Math.max(0, nowMinutes - tsMin);
  return Math.floor(idleMin / IDLE_TIEBREAK_BAND_MIN);
}

/**
 * Tiebreaker comparator for ranked driver candidates.
 * Order: sortDist asc → routeStatePriority desc → en-route GPS band asc
 *      → idle band desc (idle longer goes next; coarse so shift length doesn't bias it)
 *      → jobsDone asc (within an idle band, balance workload: fewest completed first)
 *      → tiebreakTs asc (finest idle; null sorts first) → name asc.
 * Idle band is the PRIMARY fairness key (coarse) so it isn't confounded by shift
 * length the way raw jobsDone is — a late-starter naturally has a lower count, so
 * count-first would keep feeding them. jobsDone only balances drivers idle ~the
 * same amount. idleBand is precomputed by the caller (it needs "now").
 */
export function rankingComparator(
  a: { sortDist: number; priority: number; label: RefLabel | null; gpsKm: number; idleBand: number; jobsDone: number; tiebreakTs: string | null; name: string },
  b: { sortDist: number; priority: number; label: RefLabel | null; gpsKm: number; idleBand: number; jobsDone: number; tiebreakTs: string | null; name: string }
): number {
  if (a.sortDist !== b.sortDist) return a.sortDist - b.sortDist;
  if (a.priority !== b.priority) return b.priority - a.priority;
  const band = enRouteGpsBand(a, b);
  if (band !== 0) return band;
  if (a.idleBand !== b.idleBand) return b.idleBand - a.idleBand; // higher = idle longer = first
  if (a.jobsDone !== b.jobsDone) return a.jobsDone - b.jobsDone;
  const aTs = a.tiebreakTs ?? "";
  const bTs = b.tiebreakTs ?? "";
  if (aTs !== bTs) return aTs.localeCompare(bTs);
  return a.name.localeCompare(b.name);
}

/**
 * A driver with this many jobs already on their plate is left out of smart ranking
 * (supervisor: 2026-10-21 for samples on board, 2026-10-25 widened to every open job).
 */
export const MAX_OPEN_TASKS = 3;

/**
 * Jobs a driver still has to work: a sample collected and not yet dropped off, or a
 * job assigned and not yet collected. A pickup not yet started whose window opens
 * more than an hour from now does not count — it is a booking for later, the same
 * 60-minute line the engine parks by. Neither does an untouched Cartrack plan slot:
 * plans lay the whole day out in advance (footgun 9), so counting them would mark
 * every plan driver full from the morning on. Finished and rejected jobs never count.
 */
export function openTasks(stops: TimelineStop[], nowMinutes: number): number {
  return openJobs(stops, nowMinutes).length;
}

/** The jobs openTasks counts, each as its stops in route order. */
export function openJobs(stops: TimelineStop[], nowMinutes: number): TimelineStop[][] {
  const byJob = new Map<number, TimelineStop[]>();
  for (const s of stops) if (s.jobId) byJob.set(s.jobId, [...(byJob.get(s.jobId) ?? []), s]);
  const open: TimelineStop[][] = [];
  for (const js of byJob.values()) {
    const first = js.find((s) => s.stopTypeId === 1) ?? js[0];
    if (first.stopStatusId === 5) continue;
    if (first.stopStatusId === 4) {
      if (js.some((s) => s !== first && s.stopStatusId !== 4 && s.stopStatusId !== 5)) open.push(js);
      continue;
    }
    if (first.stopStatusId === 1) {
      if (js.some(isPlanStop)) continue;
      if (isFarWindowPickup({ delivery_windows: [{ time_from: first.deliveryWindows?.[0]?.timeFrom }] }, nowMinutes)) continue;
    }
    open.push(js);
  }
  return open;
}

/**
 * The pool without drivers at MAX_OPEN_TASKS. When that would leave nobody,
 * everyone stays and `allFull` is set — the job still goes to the best of them
 * (supervisor's choice). `keep` is never left out: the re-check's current holder.
 */
export function withoutFullDrivers<T>(
  pool: T[],
  loadOf: (x: T) => number,
  keep?: (x: T) => boolean,
): { pool: T[]; full: T[]; allFull: boolean } {
  const isFull = (x: T) => loadOf(x) >= MAX_OPEN_TASKS && !keep?.(x);
  const full = pool.filter(isFull);
  if (full.length === 0) return { pool, full, allFull: false };
  const open = pool.filter((x) => !isFull(x));
  return open.length > 0 ? { pool: open, full, allFull: false } : { pool, full, allFull: true };
}

/**
 * Minutes to RIDE a road distance, from OUR OWN history: the median departed →
 * arrived of ~25,000 legs in tat_legs over the 30 days to 2026-12-14, by the leg's
 * road km. Points: [road km, minutes]; straight lines between them, the last slope
 * past the end.
 *
 * Why not the map providers' minutes. Each road pair is answered by VietMap or
 * Goong — whichever was asked first — and cached for good, and the two speed
 * models disagree up to 3×: on 2026-12-14 D001 → DYM held 6 min from D001's own pin
 * and 17 min from a driver's fix 15 m away, CARDIO → DYM held 12 min for 5.8 km,
 * and our 80 real D001 → DYM rides took 23 min. Ranked on those minutes, a driver
 * 5.8 km away beat one 4 km away (jobs 34567956 / 34567957). The km agree across
 * providers; the minutes do not. A monotone curve over km keeps "nearer by road"
 * winning, and gives the re-check's "5 min sooner" a stable scale.
 */
export const SMART_RIDE_CURVE: [number, number][] = [
  [0, 1], [0.65, 4.3], [1.7, 7.9], [3.36, 14.3], [5.06, 21.6], [10.56, 36.2], [16.2, 45.4],
];

export function smartRideMins(roadKm: number): number {
  const c = SMART_RIDE_CURVE;
  if (roadKm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    const [x1, y1] = c[i];
    if (roadKm <= x1) {
      const [x0, y0] = c[i - 1];
      return y0 + ((roadKm - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  const [xa, ya] = c[c.length - 2], [xb, yb] = c[c.length - 1];
  return yb + (roadKm - xb) * ((yb - ya) / (xb - xa));
}

/** Road km per straight-line km in the same history (median 1.2–1.37 by band). Used
 *  where only a straight line is known, so no billed lookup is spent on it. */
export const ROAD_PER_STRAIGHT_KM = 1.25;

/** A stop's own time, arrived → left (history median 1.3 min). */
export const SMART_STOP_MINS = 2;

/**
 * Minutes a driver still owes BEFORE leaving their anchor, which the ride from the
 * anchor does not see. An "En Route" driver is anchored on the stop they are riding
 * to, so the rest of that ride (straight line from their live fix, as road km) and
 * the stop itself come first; an "Arrived" driver still has the stop to finish. On
 * 2026-12-14 a driver still riding to CARDIO was scored as if standing there.
 * No fix → the stop alone: we do not know how far they still are.
 * Zero for every other label, and when the driver is riding to the pickup itself.
 */
export function owedMinsBeforeAnchor(
  label: RefLabel | null,
  fixToAnchorKm: number | null,
  anchorToPickupKm: number,
): number {
  if (anchorToPickupKm < 0.05) return 0;               // the anchor IS the pickup
  if (label === "Arrived") return SMART_STOP_MINS;
  if (label !== "En Route") return 0;
  if (fixToAnchorKm == null) return SMART_STOP_MINS;
  return smartRideMins(fixToAnchorKm * ROAD_PER_STRAIGHT_KM) + SMART_STOP_MINS;
}

/**
 * True when the driver's latitude/longitude says where they ARE: taken in the last
 * GPS_MAX_AGE_MS (30 min). On 2026-12-14 two drivers ranked from "live GPS" were
 * ranked from a fix two days old. A stale fix is still kept as the LAST resort
 * anchor (after the last stop and start_location), never as the first.
 * `position_ts` undefined = the REST list, which carries no age: trusted, as before.
 */
export function hasFreshFix(
  d: { latitude: number | null; longitude: number | null; position_ts?: string | null },
  nowMs = Date.now(),
): boolean {
  if (d.latitude == null || d.longitude == null) return false;
  if (d.position_ts === undefined) return true;
  if (!d.position_ts) return false;
  const at = parseVnTimestamp(d.position_ts).getTime();
  return Number.isFinite(at) && nowMs - at <= GPS_MAX_AGE_MS;
}

/** A fix this recent says where a driver is standing or riding NOW. */
export const RECENT_FIX_MIN = 5;

/** Straight km from the driver's live fix to a point, or null when the fix is older than
 *  RECENT_FIX_MIN or carries no age (the REST list): that proves nothing. */
export function recentFixKm(
  d: { latitude: number | null; longitude: number | null; position_ts?: string | null } | undefined,
  to: { lat: number; lon: number },
  nowMs: number,
): number | null {
  if (d?.latitude == null || d.longitude == null || !d.position_ts) return null;
  const at = parseVnTimestamp(d.position_ts).getTime();
  if (!Number.isFinite(at) || nowMs - at > RECENT_FIX_MIN * 60_000) return null;
  return haversineKm(d.latitude, d.longitude, to.lat, to.lon);
}

/**
 * Road km left for a driver between stops whose live fix is already nearer the pickup
 * than the stop they are measured from; null = keep that stop. Many drivers seem to
 * press Start late (61% of 1,764 pickup legs over 1.5 km on 24-31/12 took under 40% of
 * the usual ride after it). Until they do they are scored as still standing at their
 * last stop, and lose a job they are riding to. It only ever SHORTENS the ride: a fix further away changes nothing.
 *
 * The anchor's road km is scaled by the straight lines, so no distance is looked up
 * (they are billed per request) and a driver who has not moved scores what they did.
 * "En Route" and "Arrived" drivers owe a stop first and keep owedMinsBeforeAnchor.
 */
export function roadKmFromFix(
  label: RefLabel | null,
  anchorRoadKm: number,
  anchorStraightKm: number,
  fixStraightKm: number | null,
): number | null {
  if (label !== "Available" && label !== "Next Stop") return null;
  if (fixStraightKm == null || fixStraightKm >= anchorStraightKm) return null;
  return anchorRoadKm * (fixStraightKm / anchorStraightKm);
}

/** Name shown in the log where the only anchor left is a fix older than 30 min. */
export const OLD_GPS_NAME = "GPS cũ";
