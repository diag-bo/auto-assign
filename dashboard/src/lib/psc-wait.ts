/**
 * How long a branch waits for the driver it was given: the /qr card's "GNM đang đến".
 *
 * A branch that booked a run sees "Giao Nhận Mẫu đang đến lấy" and nothing else, so the
 * only way to learn when anyone will turn up was to call the driver. Cartrack already
 * says where that driver has been and what is still on their route ahead of the branch
 * — the ordered timeline the assign cycle fetches every ~3 minutes anyway. This reads it.
 *
 * FREE BY CONSTRUCTION. Computed while the day snapshot is assembled, from the payload
 * already in hand: no Cartrack call, no road-distance lookup (a billed request on a
 * cache miss), no live GPS, no extra Redis read. Cartrack gives only WHERE the driver
 * has been and the ORDER of what is left; the minutes are OURS — see RIDE_CURVE.
 *
 * STABLE ROWS. Nothing here reads the clock: the answer is "this many minutes after the
 * driver left / reached that stop", and the phone adds its own now. So a publish that
 * changes nothing on the route rewrites nothing in Redis (the snapshot's delta write).
 */
import { isChamCong } from "./job-filters";
import type { TimelineRoute, TimelineStop } from "./types";

/** Minutes to ride a straight-line distance, from OUR OWN history — the median of
 *  ~26,000 legs in tat_legs over the 30 days to 2026-12-09 (departed → arrived, by
 *  straight-line km between the two stops). The user does not trust Cartrack's ETA
 *  (2026-12-10), so none of it is used. Points: [km, minutes]; straight lines between
 *  them, and past the last one the last slope (~2.4 min/km). Re-measure with the query
 *  in scripts/psc-wait-calibrate.sql rather than editing by eye. */
const RIDE_CURVE: [number, number][] = [
  [0, 1], [0.6, 5], [1.9, 10.8], [4, 20.5], [7.35, 31.1], [12.5, 43.5],
];
/** A stop's own time, arrived → left: the same 30 days' median is 1.3 min (p80 5.7). */
export const WAIT_STOP_MINS = 2;
/** An unmappable hop: the history's median ride, rather than nothing. */
const UNKNOWN_LEG_MINS = 11;

export function rideMins(km: number): number {
  const c = RIDE_CURVE;
  if (km <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    const [x1, y1] = c[i];
    if (km <= x1) {
      const [x0, y0] = c[i - 1];
      return y0 + ((km - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  const [xa, ya] = c[c.length - 2], [xb, yb] = c[c.length - 1];
  return yb + (km - xb) * ((yb - ya) / (xb - xa));
}
/** Two stops this close are the same building: one visit, not two. */
const SAME_PLACE_KM = 0.05;
/** Names shown on the card; the rest is a count. */
const MAX_AHEAD_NAMES = 4;

const STOP_DONE = new Set([4, 5]); // completed, rejected

export interface PscWait {
  /** The driver is at the branch now (arrived, samples not yet handed over). */
  here?: true;
  /** When they reached it, if known (a merged stop at the branch). */
  hereSince?: string;
  /** The driver last stood at THIS branch, but finished there before this trip was
   *  requested: they left with the earlier run's samples and come back for this one. */
  returning?: true;
  /** The last place the driver reached today, and when. Absent = not started yet. */
  from?: { name: string; ts: string; left: boolean };
  /** Minutes from `from.ts` (left) / from finishing there (still at it) to the branch. */
  mins?: number;
  /** Stops still to work before this branch, in route order (names capped). */
  ahead: string[];
  aheadCount: number;
}

const ts19 = (s: string | null | undefined): string | null =>
  typeof s === "string" && s.length >= 19 ? s.slice(0, 19) : null;

const isDone = (s: TimelineStop) => !!s.activityCompletedTs || STOP_DONE.has(s.stopStatusId);
const isReached = (s: TimelineStop) => !!s.activityArrivedTs || isDone(s);
const hasCoords = (s: TimelineStop) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude)
  && !(s.latitude === 0 && s.longitude === 0);

/** When the driver was last at `s`: finished there, else arrived. */
const reachedAt = (s: TimelineStop) => ts19(s.activityCompletedTs) ?? ts19(s.activityArrivedTs) ?? ts19(s.activityStartedTs);

/** Inlined rather than taken from distance.ts, which pulls the road-distance providers in
 *  — and the /qr page imports this file for its types and WAIT_STOP_MINS. */
function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function km(a: TimelineStop, b: TimelineStop): number | null {
  if (!hasCoords(a) || !hasCoords(b)) return null;
  return haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
}

/** Minutes for one hop, from our history (RIDE_CURVE). */
function legMins(a: TimelineStop, b: TimelineStop): number {
  const d = km(a, b);
  if (d == null) return UNKNOWN_LEG_MINS;
  if (d < SAME_PLACE_KM) return 0;
  return rideMins(d);
}

const isBranch = (name: string | null | undefined) => /^\s*BRA\b/i.test(name ?? "");

/** The minute a /qr booking was requested, from its reference ("D006→D001_09:28"). */
const requestedHm = (s: TimelineStop): string | null => /_(\d{2}:\d{2})/.exec(s.referenceNumber ?? "")?.[1] ?? null;

/** Two stops are one PLACE when they are the same customer or the same spot. Cartrack
 *  merges several jobs at one clinic (or two requests from one branch) into one stop on
 *  the driver's screen, but the timeline still lists each job's stop on its own. */
const samePlace = (a: TimelineStop, b: TimelineStop) =>
  (!!a.customerId && a.customerId === b.customerId) || (km(a, b) ?? 1) < SAME_PLACE_KM;

/** One route: the wait at every branch pickup still ahead on it. */
function routeWaits(stops: TimelineStop[], out: Map<number, PscWait>) {
  const work = stops.filter((s) => s?.jobId != null && !isChamCong(s));
  // Where the driver is: the stop they reached MOST RECENTLY, whatever its place in the
  // planned order — drivers re-sequence their run (tat.ts), and a check-in tap counts,
  // being where they actually stood.
  let origin: TimelineStop | null = null;
  let originAt = "";
  for (const s of stops) {
    if (!s || !isReached(s)) continue;
    const at = reachedAt(s);
    if (at && at > originAt) { origin = s; originAt = at; }
  }

  for (let i = 0; i < work.length; i++) {
    const target = work[i];
    if (target.stopTypeId !== 1 || !isBranch(target.customerName) || isDone(target)) continue;
    if (target.jobStatusId != null && target.jobStatusId !== 4) continue;
    // At the branch: this stop arrived, or the last place the driver reached IS the
    // branch — a merged stop, where they finished another job there and are on this one.
    // But a trip requested AFTER the driver finished there cannot be part of that visit:
    // they collected the earlier run and left with it (D006, 2026-12-20: picked up 09:12,
    // the 09:28 request read "đang ở chi nhánh từ 09:12" while the driver rode to D001).
    const req = requestedHm(target);
    const leftHere = !target.activityArrivedTs && !!origin && samePlace(origin, target) && isDone(origin)
      && !!req && req > originAt.slice(11, 16);
    if (!leftHere && (target.activityArrivedTs || (origin && samePlace(origin, target)))) {
      out.set(target.jobId, { here: true, ahead: [], aheadCount: 0, ...(originAt && origin && samePlace(origin, target) ? { hereSince: originAt } : {}) });
      continue;
    }

    // Still working the place they last reached: another job merged into that stop is
    // not done yet, planned before this pickup.
    const atOrigin = !!origin && (!isDone(origin)
      || work.slice(0, i).some((s) => !isDone(s) && samePlace(s, origin!)));

    // Everything planned before this pickup that is not yet worked, one visit per place.
    // Stops at the driver's current place are that place's work (counted once, above);
    // stops at the branch itself are the same visit as this pickup.
    const ahead: TimelineStop[] = [];
    for (let k = 0; k < i; k++) {
      const s = work[k];
      if (isDone(s) || (origin && samePlace(s, origin)) || samePlace(s, target)) continue;
      const prev = ahead.at(-1);
      if (prev && samePlace(prev, s)) continue;
      ahead.push(s);
    }
    // Left with the earlier run: its samples are delivered before they come back, so its
    // drop-off is ahead whatever order Cartrack lists the stops in.
    if (leftHere) {
      const onBoard = work.filter((s) => s.stopTypeId === 2 && !isDone(s) && !samePlace(s, target)
        && work.some((p) => p.jobId === s.jobId && p.stopTypeId === 1 && isDone(p) && samePlace(p, target)));
      for (const s of onBoard.reverse()) if (!ahead.some((a) => samePlace(a, s))) ahead.unshift(s);
    }
    const names = ahead.map((s) => s.customerName ?? "");
    const wait: PscWait = { ahead: names.slice(0, MAX_AHEAD_NAMES), aheadCount: ahead.length, ...(leftHere ? { returning: true as const } : {}) };

    if (origin && originAt) {
      const chain = [origin, ...ahead, target];
      // Each stop ahead is worked; so is the one they are standing at, if unfinished.
      let mins = atOrigin ? WAIT_STOP_MINS : 0;
      for (let k = 1; k < chain.length; k++) {
        if (k > 1) mins += WAIT_STOP_MINS; // the stop just reached is worked before riding on
        mins += legMins(chain[k - 1], chain[k]);
      }
      wait.from = { name: origin.customerName ?? "", ts: originAt, left: !atOrigin };
      wait.mins = Math.round(mins);
    }
    out.set(target.jobId, wait);
  }
}

/** Waits for every branch pickup a driver is on their way to, keyed by job id. */
export function pscWaits(routes: TimelineRoute[] | null | undefined, skipDriver?: (id: string) => boolean): Map<number, PscWait> {
  const out = new Map<number, PscWait>();
  for (const r of routes ?? []) {
    const driverId = (r?.routeId ?? "").replace(/^driver_/, "");
    if (!driverId || skipDriver?.(driverId)) continue;
    routeWaits(r.orderedStops ?? [], out);
  }
  return out;
}

/** Where a driver was last seen working, for a trip the published day does not carry yet
 *  (a /qr booking made seconds ago: its card shows the driver before any route does). */
export interface DriverLast {
  /** The stop they reached most recently today; absent = nothing reached yet today. */
  at?: { name: string; ts: string; left: boolean };
  /** Other places still on their route today (a merged stop is one place). */
  pending: number;
}

/** The fields of a stored day's job this reads (SnapJob, structurally — no import, so
 *  the /qr bundle stays free of the snapshot module). */
interface LastJob {
  reference_number?: string | null;
  labels?: unknown;
  job_status_id?: number;
  stops?: {
    customer_id?: string;
    customer_name?: string;
    stop_status_id?: number;
    activity_arrived_ts?: string | null;
    activity_completed_ts?: string | null;
  }[];
}

/** From the driver's jobs in the STORED day (no Cartrack call): the last stop they
 *  reached — "left" once it was completed — and how many places are still ahead of them.
 *  A check-in tap counts as a place they stood, as in routeWaits; it is never pending. */
export function driverLast(jobs: readonly LastJob[] | null | undefined): DriverLast {
  let at: DriverLast["at"];
  const open = new Set<string>();
  for (const j of jobs ?? []) {
    const cc = isChamCong(j);
    for (const s of j.stops ?? []) {
      const done = !!s.activity_completed_ts || STOP_DONE.has(s.stop_status_id ?? 0);
      const ts = ts19(s.activity_completed_ts) ?? ts19(s.activity_arrived_ts);
      if (ts && (!at || ts > at.ts)) at = { name: s.customer_name ?? "", ts, left: !!ts19(s.activity_completed_ts) };
      if (!done && !cc && j.job_status_id === 4) open.add(s.customer_id || s.customer_name || "");
    }
  }
  // The place they are standing at is not "ahead" of them.
  if (at && !at.left) {
    for (const j of jobs ?? []) for (const s of j.stops ?? []) {
      if ((s.customer_name ?? "") === at.name) open.delete(s.customer_id || s.customer_name || "");
    }
  }
  return { ...(at ? { at } : {}), pending: open.size };
}
