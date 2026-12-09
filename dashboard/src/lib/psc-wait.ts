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
 * cache miss), no live GPS, no extra Redis read. Legs are straight-line km between the
 * stops' own coordinates, stretched to road km and priced at the TAT rule's 4 min/km
 * (15 km/h with traffic, parking and the walk in — tat.ts). eta-sync.ts walks the same
 * route for Labcenter with billed road distances; a branch's "about 25 minutes" does
 * not need that precision, and it is shown as an estimate.
 *
 * STABLE ROWS. Nothing here reads the clock: the answer is "this many minutes after the
 * driver left / reached that stop", and the phone adds its own now. So a publish that
 * changes nothing on the route rewrites nothing in Redis (the snapshot's delta write).
 */
import { isChamCong } from "./job-filters";
import type { TimelineRoute, TimelineStop } from "./types";

/** tat.ts's MINS_PER_KM, copied rather than imported: tat.ts pulls the Redis distance
 *  cache in with it, and this runs inside every snapshot assembly. */
const MINS_PER_KM = 4;
/** Time to work one stop: park, hand over, paperwork (eta-sync's STOP_SERVICE_MINS). */
export const WAIT_STOP_MINS = 5;
/** Straight line → road. City roads run ~1.3× the crow's distance. */
export const ROAD_FACTOR = 1.3;
/** A hop is never quicker than this, however close the next stop is. */
const MIN_LEG_MINS = 2;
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

/** Road minutes for one hop; an unmappable stop costs a flat 4 km's worth rather than 0. */
function legMins(a: TimelineStop, b: TimelineStop): number {
  const d = km(a, b);
  if (d == null) return 4 * MINS_PER_KM;
  if (d < SAME_PLACE_KM) return 0;
  return Math.max(MIN_LEG_MINS, d * ROAD_FACTOR * MINS_PER_KM);
}

const isBranch = (name: string | null | undefined) => /^\s*BRA\b/i.test(name ?? "");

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
    if (target.activityArrivedTs || (origin && samePlace(origin, target))) {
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
    const names = ahead.map((s) => s.customerName ?? "");
    const wait: PscWait = { ahead: names.slice(0, MAX_AHEAD_NAMES), aheadCount: ahead.length };

    if (origin && originAt) {
      const chain = [origin, ...ahead, target];
      let mins = 0;
      for (let k = 1; k < chain.length; k++) mins += legMins(chain[k - 1], chain[k]);
      // Each stop ahead is worked; so is the one they are standing at, if unfinished.
      mins += ahead.length * WAIT_STOP_MINS + (atOrigin ? WAIT_STOP_MINS : 0);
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
