import type { Job, LogLevel } from "./types";
import { completeJobFast, getLiveDriversRecent, isProxyDriver, type LiveDriver, type Env } from "./cartrack";
import { PSC_RETURN_LABEL } from "./job-filters";
import { haversineKm } from "./distance";
import { vnDate, parseVnTimestamp } from "./time";
import { claimTripAction } from "./smart-log-kv";
import { loadPending } from "./kqvt";
import { sharedRedis } from "./redis";

/**
 * Completes a return trip ("🛵 Vận chuyển mẫu PSC (về)") the driver rode but forgot
 * to tap through: when the driver's live position sits within
 * {@link ARRIVE_RADIUS_M} of the return's drop-off PSC on two engine cycles in a
 * row (the second at least {@link DWELL_MS} after the first), the job is
 * force-completed, as an admin would from Cartrack.
 *
 * Cost. Everything is read from what the cycle already holds: the open returns
 * come from the cycle's status-4 list, the drop-off coordinates ride on its
 * stops, and positions are the live driver list the smart ranking fetched this
 * cycle (`getLiveDriversRecent`). Only on a cycle that ranked nothing AND has an
 * open return old enough to have been ridden does it ask Cartrack for the live
 * list itself (one ~0.2 s RPC). Redis is touched only for a driver already inside
 * the circle (≤2 commands), and Cartrack is written only for a return completed.
 *
 * Why two sightings. One fix inside the circle can be a driver passing by on the
 * way elsewhere; two, a cycle apart, is a driver who stopped there. The first
 * sighting is a Redis key that lives {@link DWELL_TTL_SEC}, so a driver who rode
 * past, left, and came back much later is judged afresh.
 *
 * What it never completes:
 *  - a return carrying KQ/VT items (lib/kqvt.ts): those stops require photos of
 *    the hand-over, and a force-complete would mark the items delivered unseen;
 *  - a return whose two ends are within {@link MIN_LEG_KM} of each other: a
 *    driver still standing at the pickup would already be "at" the drop-off;
 *  - a return younger than {@link MIN_AGE_MIN}, or judged on a position taken
 *    before it was created or more than {@link MAX_FIX_AGE_MIN} ago;
 *  - a proxy driver's job.
 */

export const ARRIVE_RADIUS_M = 200; // the Cartrack arrival range and chấm công radius
export const MIN_AGE_MIN = 5;
export const MAX_FIX_AGE_MIN = 10;
export const MIN_LEG_KM = 0.5;
export const DWELL_MS = 90_000;
const DWELL_TTL_SEC = 8 * 60;

type Point = { lat: number; lon: number };

export type OpenReturn = {
  jobId: number;
  driverId: string;
  driverName: string;
  reference: string;
  createdAt: Date;
  from: string;
  to: string;
  dropoff: Point;
};

export type ArrivedReturn = OpenReturn & { distanceM: number; fixAt: Date };

export type Fix = Point & { at: Date };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pointOf = (s: { latitude?: number | null; longitude?: number | null } | undefined): Point | null => {
  const lat = num(s?.latitude), lon = num(s?.longitude);
  return lat != null && lon != null && !(lat === 0 && lon === 0) ? { lat, lon } : null;
};

/** When the return was made. The engine stamps it into the reference
 *  ("D029→D046_13:18"); the timeline carries no create_ts (it substitutes the
 *  scheduled time), so the reference is the reliable clock. */
export function returnCreatedAt(job: Pick<Job, "reference_number" | "create_ts">, today = vnDate()): Date {
  const m = /_(\d{2}):(\d{2})$/.exec(job.reference_number ?? "");
  if (m) return parseVnTimestamp(`${today} ${m[1]}:${m[2]}:00`);
  return parseVnTimestamp(job.create_ts ?? null);
}

/** Today's returns still open on a real driver's drop-off, old enough to have been ridden. */
export function openReturns(jobs: Job[], now: Date, today = vnDate()): OpenReturn[] {
  const out: OpenReturn[] = [];
  for (const j of jobs) {
    if (!(j.labels ?? []).includes(PSC_RETURN_LABEL)) continue;
    const driverId = j.delivery_driver_id;
    if (!driverId || isProxyDriver(driverId)) continue;
    if (j.job_status_id === 5 || j.job_status_id === 3 || j.job_status_id === 7) continue;
    const pickup = (j.stops ?? []).find((s) => s.stop_type_id === 1);
    const dropoff = (j.stops ?? []).find((s) => s.stop_type_id === 2);
    if (!pickup || !dropoff) continue;
    if (dropoff.stop_status_id === 4 || dropoff.stop_status_id === 5) continue;
    const a = pointOf(pickup), b = pointOf(dropoff);
    if (!a || !b) continue;
    if (haversineKm(a.lat, a.lon, b.lat, b.lon) < MIN_LEG_KM) continue;
    const createdAt = returnCreatedAt(j, today);
    if (!Number.isFinite(createdAt.getTime())) continue;
    if (now.getTime() - createdAt.getTime() < MIN_AGE_MIN * 60_000) continue;
    out.push({
      jobId: j.job_id,
      driverId,
      driverName: [j.driver?.first_name, j.driver?.last_name].filter(Boolean).join(" ").trim() || driverId.slice(0, 8),
      reference: j.reference_number ?? String(j.job_id),
      createdAt,
      from: pickup.customer_name ?? pickup.name ?? "",
      to: dropoff.customer_name ?? dropoff.name ?? "",
      dropoff: b,
    });
  }
  return out;
}

/** Live list → each driver's last fix. A row with no position or no stamp is absent. */
export function fixesOf(live: LiveDriver[]): Map<string, Fix> {
  const out = new Map<string, Fix>();
  for (const d of live) {
    const p = pointOf(d);
    if (!p || !d.positionUpdatedTs) continue;
    const at = parseVnTimestamp(d.positionUpdatedTs);
    if (!Number.isFinite(at.getTime())) continue;
    out.set(d.deliveryDriverId, { ...p, at });
  }
  return out;
}

/** The open returns whose driver's last fix — taken after the return was made and
 *  not stale — lies inside the drop-off circle. */
export function insideDropoff(open: OpenReturn[], fixes: Map<string, Fix>, now: Date): ArrivedReturn[] {
  const out: ArrivedReturn[] = [];
  for (const r of open) {
    const f = fixes.get(r.driverId);
    if (!f) continue;
    if (f.at.getTime() < r.createdAt.getTime()) continue;
    if (now.getTime() - f.at.getTime() > MAX_FIX_AGE_MIN * 60_000) continue;
    const distanceM = Math.round(haversineKm(f.lat, f.lon, r.dropoff.lat, r.dropoff.lon) * 1000);
    if (distanceM > ARRIVE_RADIUS_M) continue;
    out.push({ ...r, distanceM, fixAt: f.at });
  }
  return out;
}

function redis() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? sharedRedis() : null;
}

/** First sighting → remember it, false. A later one at least DWELL_MS on → true.
 *  No Redis → false: without the first sighting there is no dwell to prove. */
async function dwelled(env: Env, jobId: number, now: Date): Promise<boolean> {
  const r = redis();
  if (!r) return false;
  const key = `return:arrive:${env}:${jobId}`;
  try {
    const first = await r.set(key, String(now.getTime()), { nx: true, ex: DWELL_TTL_SEC });
    if (first === "OK") return false;
    const seen = Number(await r.get<string | number>(key));
    return Number.isFinite(seen) && now.getTime() - seen >= DWELL_MS;
  } catch {
    return false;
  }
}

const hhmm = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

// A KQ/VT-carrying return is skipped every cycle until the driver taps it; say so once.
const warnedKqvt = new Set<number>();

/**
 * The engine-cycle step. `s4` is the cycle's own status-4 list; null (the shared
 * fetch failed) → do nothing rather than fetch it again. Returns the job ids it
 * completed, so the cleanup pass that follows does not act on them as open.
 */
export async function completeArrivedReturns(
  s4: Job[] | null,
  env: Env,
  log: (msg: string, level?: LogLevel) => void,
  now = new Date(),
): Promise<Set<number>> {
  const done = new Set<number>();
  if (!s4) return done;
  const open = openReturns(s4, now);
  if (open.length === 0) return done;
  const live = await getLiveDriversRecent(env).catch(() => null);
  if (!live) return done;
  const inside = insideDropoff(open, fixesOf(live), now);
  if (inside.length === 0) return done;

  let kqvtP: Promise<Set<number> | null> | null = null;
  for (const r of inside) {
    if (!(await dwelled(env, r.jobId, now))) continue;
    const carrying = await (kqvtP ??= loadPending()
      .then((all) => new Set(all.map((e) => e.leg_job).filter((x): x is number => typeof x === "number" && x > 0)))
      .catch(() => null));
    // Unknown (read failed) counts as carrying: never complete a hand-over unseen.
    if (!carrying || carrying.has(r.jobId)) {
      if (!warnedKqvt.has(r.jobId)) {
        warnedKqvt.add(r.jobId);
        log(`Return trip #${r.jobId} : ${r.driverName} đã ở ${r.to} nhưng chuyến chở KQ/VT — không tự hoàn thành, tài xế cần chụp ảnh giao | ${r.reference}`, "WARN");
      }
      continue;
    }
    if (!(await claimTripAction("return-done", r.jobId, env, 300))) continue;
    const res = await completeJobFast(r.jobId, env).catch(() => ({ ok: false, status: null, via: "rpc" as const }));
    if (res.ok) {
      done.add(r.jobId);
      log(`Return trip #${r.jobId} tự hoàn thành: ${r.driverName} quên bấm, GPS đã ở ${r.to} (${r.distanceM} m, ${hhmm(r.fixAt)}) | ${r.from} → ${r.to}`, "OK");
    } else {
      log(`Return trip #${r.jobId} : không tự hoàn thành được (HTTP ${res.status ?? "?"}) — ${r.driverName} đã ở ${r.to} | ${r.reference}`, "WARN");
    }
  }
  return done;
}
