/**
 * SENDOUT VIA A HUB — a lab sendout that cannot go straight to where it is addressed,
 * run as two legs (user, 2026-12-11):
 *
 *   "BRA - D001 → SENDOUT17 - BChanh - YT3 - Trung tâm Pháp Y"
 *     1. the ORIGINAL is parked on the queue driver, where nobody rides it;
 *     2. leg 1 D001 → D010 is created at once;
 *     3. leg 2 D010 → Pháp Y is created only once leg 1 is done;
 *     4. once leg 2 is done the original is completed.
 *
 * This is what dispatchers already did by hand (2026-12-03, 12-09: "<ref>_Mẫu gửi Pháp Y
 * Hub D010" D001 → D010 with D010's runner, then D010 → Pháp Y), now by the engine.
 *
 * STATELESS: everything is read off the day's job lists the cycle already holds. A leg
 * carries SENDOUT_LEG_LABEL and ends its reference with "_<original job id>", which is
 * how a leg finds its original — no Redis read per cycle, no Cartrack read of its own.
 * The only Redis use is one SET NX per leg actually created (a cancelled leg is in no
 * list, so without the mark it would be made again every cycle; with it, a cancelled
 * leg stays cancelled and the dispatcher finishes by hand).
 *
 * Left alone: an original a real driver already holds (someone dispatched it by hand),
 * one scheduled for another day, and one whose pickup window opens more than an hour
 * from now (it is parked, and leg 1 waits — the engine's own window rule).
 *
 * Drivers: each leg goes to whoever config gives that pickup → drop-off now
 * (resolveFixedDriver: leave and substitutes included). Leg 1 has no D001 → D010 rule,
 * so it falls back to the driver of D010's own run to D001 — the D010 runner, as the
 * hand-made legs were. Nobody certain → the leg is created unassigned and the cycle
 * assigns it (or lists it in "Cần xử lý").
 */
import { createJob, completeJobFast, isDriverUnavailableError, friendlyCreateError, parkOnProxy, PROXY_DRIVER_ID, type Env } from "./cartrack";
import { resolveFixedDriver } from "./fixed-driver";
import { LAB_CUSTOMER_ID, PICKUP_PHOTO_TODO, DROPOFF_PHOTO_TODO } from "./job-filters";
import { sharedRedis } from "./redis";
import { vnDate, vnMinutesSinceMidnight } from "./time";
import type { Config, Job, LogLevel, Stop } from "./types";
import type { LeaveEntry } from "./leave-config";

export const SENDOUT_LEG_LABEL = "🔀 Sendout qua hub";

export interface SplitRoute {
  /** Pickup and drop-off of the ORIGINAL job. */
  from: string; to: string;
  /** Where the samples change hands. */
  hub: string; hubCode: string;
  /** Short name of the destination, for references and to-dos. */
  name: string;
}

const D010 = "9a15e7a4-3d83-11ed-be4e-506b8dbc8dfb";

export const SPLIT_ROUTES: SplitRoute[] = [
  { from: LAB_CUSTOMER_ID, to: "9ae5f732-1cbb-11ef-967b-506b8d9879b5", hub: D010, hubCode: "D010", name: "Pháp Y" },
];

/** Leg 1 waits until the original's pickup window is this close (the engine's park rule). */
export const LEG1_LEAD_MIN = 60;

const JOB_DONE = 5;
const ENDED = new Set([3, 7]);   // rejected / cancelled
const STOP_DONE = 4;

const pickupOf = (j: Job) => j.stops?.find((s) => s.stop_type_id === 1);
const dropoffOf = (j: Job) => j.stops?.find((s) => s.stop_type_id === 2);

/** The split route this job is the ORIGINAL of, if any — by its two ends. */
export function splitRouteOf(job: Job, routes = SPLIT_ROUTES): SplitRoute | null {
  if ((job.labels ?? []).includes(SENDOUT_LEG_LABEL)) return null;
  const p = pickupOf(job)?.customer_id, d = dropoffOf(job)?.customer_id;
  return routes.find((r) => r.from === p && r.to === d) ?? null;
}

/** A leg's original and which leg it is (1 leaves from the original's pickup). */
export function legOf(job: Job, routes = SPLIT_ROUTES): { orig: number; kind: 1 | 2 } | null {
  if (!(job.labels ?? []).includes(SENDOUT_LEG_LABEL)) return null;
  const m = /_(\d+)$/.exec(job.reference_number ?? "");
  if (!m) return null;
  const p = pickupOf(job)?.customer_id;
  if (routes.some((r) => r.from === p)) return { orig: Number(m[1]), kind: 1 };
  if (routes.some((r) => r.hub === p)) return { orig: Number(m[1]), kind: 2 };
  return null;
}

/** Done = the job is completed, or its drop-off stop is (the list can lag the job). */
export const legDone = (job: Job) => job.job_status_id === JOB_DONE || dropoffOf(job)?.stop_status_id === STOP_DONE;

/** "HH:MM" of a window time ("08:30:00+07" / "08:30:00+07:00") → minutes. */
function windowMin(t: string | undefined | null): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export type SplitAction =
  | { kind: "park"; job: Job; route: SplitRoute }
  | { kind: "leg1"; job: Job; route: SplitRoute }
  | { kind: "leg2"; job: Job; route: SplitRoute }
  | { kind: "complete"; job: Job; route: SplitRoute; leg2: Job };

/**
 * What to do this cycle, from the day's lists alone (pure). `jobs` = today's
 * unassigned + assigned + completed. Also returns every original seen, so the cycle
 * keeps them out of its own assign loop whatever happens to the actions.
 */
export function planSplits(
  jobs: Job[],
  today: string,
  nowMin: number,
  routes = SPLIT_ROUTES,
): { actions: SplitAction[]; originals: Set<number> } {
  const legs = new Map<number, { l1: Job[]; l2: Job[] }>();
  for (const j of jobs) {
    const leg = legOf(j, routes);
    if (!leg || ENDED.has(j.job_status_id ?? 0)) continue;
    const e = legs.get(leg.orig) ?? { l1: [], l2: [] };
    (leg.kind === 1 ? e.l1 : e.l2).push(j);
    legs.set(leg.orig, e);
  }

  const actions: SplitAction[] = [];
  const originals = new Set<number>();
  const seen = new Set<number>();
  for (const job of jobs) {
    if (seen.has(job.job_id)) continue;
    seen.add(job.job_id);
    const route = splitRouteOf(job, routes);
    if (!route) continue;
    const status = job.job_status_id ?? 0;
    if (status === JOB_DONE || ENDED.has(status)) continue;
    const driver = job.delivery_driver_id ?? null;
    if (driver && driver !== PROXY_DRIVER_ID) continue;           // a person took it by hand
    if ((job.scheduled_delivery_ts ?? "").slice(0, 10) !== today) continue;
    originals.add(job.job_id);

    if (!driver) actions.push({ kind: "park", job, route });
    const { l1 = [], l2 = [] } = legs.get(job.job_id) ?? {};
    const doneL2 = l2.find(legDone);
    if (doneL2) { actions.push({ kind: "complete", job, route, leg2: doneL2 }); continue; }
    if (l2.length) continue;                                       // leg 2 on its way
    if (l1.some(legDone)) { actions.push({ kind: "leg2", job, route }); continue; }
    if (l1.length) continue;                                       // leg 1 on its way
    const opens = windowMin(pickupOf(job)?.delivery_windows?.[0]?.time_from);
    if (opens != null && opens - nowMin > LEG1_LEAD_MIN) continue; // too early, parked meanwhile
    actions.push({ kind: "leg1", job, route });
  }
  return { actions, originals };
}

// ── Writing ──────────────────────────────────────────────────────────────────

const short = (name: string | undefined) => (name ?? "").replace(/^BRA\s*-\s*/i, "").trim();

/** "08:30:00+07" → "08:30:00+07:00", the form the create call is given elsewhere. */
function fullWindow(stop: Stop | undefined): { time_from: string; time_to: string }[] | undefined {
  const w = stop?.delivery_windows?.[0];
  const fix = (t: string | undefined) => {
    const m = /^(\d{2}:\d{2})(?::(\d{2}))?/.exec(t ?? "");
    return m ? `${m[1]}:${m[2] ?? "00"}+07:00` : null;
  };
  const from = fix(w?.time_from), to = fix(w?.time_to);
  return from && to ? [{ time_from: from, time_to: to }] : undefined;
}

/** One SET NX per leg, kept 3 days (a leg rolled into tomorrow still finds it). */
async function claimLeg(env: Env, orig: number, kind: string): Promise<boolean> {
  const redis = sharedRedis();
  if (!redis) return true;
  try {
    return (await redis.set(`sendout:leg:${env}:${orig}:${kind}`, new Date().toISOString(), { nx: true, ex: 3 * 86_400 })) === "OK";
  } catch {
    return true;   // fail open, like the return / via claims
  }
}
async function releaseLeg(env: Env, orig: number, kind: string): Promise<void> {
  await sharedRedis()?.del(`sendout:leg:${env}:${orig}:${kind}`).catch(() => {});
}

interface LegSpec { from: string; to: string; ref: string; pickupTodo: string; driverId: string | null; pickupWindow?: unknown; dropWindow?: unknown }

async function createLeg(spec: LegSpec, env: Env): Promise<{ ok: true; jobId: number; driverId: string | null } | { ok: false; message: string }> {
  const payload = (driverId: string | null) => ({
    job_type_id: 1,
    schedule_type_id: 1,
    reference_number: spec.ref,
    labels: [SENDOUT_LEG_LABEL],
    ...(driverId ? { delivery_driver_id: driverId } : {}),
    stops: [
      { stop_type_id: 1, customer_id: spec.from, duration: 5,
        ...(spec.pickupWindow ? { delivery_windows: spec.pickupWindow } : {}),
        todos: [{ ...PICKUP_PHOTO_TODO, description: `${PICKUP_PHOTO_TODO.description} — ${spec.pickupTodo}`.slice(0, 250) }] },
      { stop_type_id: 2, customer_id: spec.to, duration: 10,
        ...(spec.dropWindow ? { delivery_windows: spec.dropWindow } : {}),
        todos: [DROPOFF_PHOTO_TODO] },
    ],
    items: [{ description: "🧪 Mẫu", weight: 0, item_type_id: 1, quantity: 1, tracking_number: "" }],
  });
  let res = await createJob(payload(spec.driverId), env);
  let driverId = spec.driverId;
  // On break / offline: make it anyway, unassigned, and let the cycle place it.
  if (!res.ok && driverId && isDriverUnavailableError(res.body)) {
    driverId = null;
    res = await createJob(payload(null), env);
  }
  if (!res.ok) return { ok: false, message: friendlyCreateError(res.body) };
  const jobId = res.body?.data?.job_id;
  if (!jobId) return { ok: false, message: "no job_id in response" };
  return { ok: true, jobId: Number(jobId), driverId };
}

/**
 * The cycle step. Returns the originals, which the caller drops from its assign loop:
 * the engine must never hand the original itself to a driver.
 */
export async function sendoutSplitCycle(
  jobs: Job[],
  config: Config | null,
  leaveEntries: LeaveEntry[],
  env: Env,
  log: (msg: string, level?: LogLevel) => void,
): Promise<Set<number>> {
  const { actions, originals } = planSplits(jobs, vnDate(), vnMinutesSinceMidnight());
  if (!actions.length) return originals;
  const now = new Date();
  const driverFor = (from: string, to: string, fallbackFrom?: string, fallbackTo?: string): string | null => {
    if (!config) return null;
    return resolveFixedDriver(config, from, now, leaveEntries, to)?.driverId
      ?? (fallbackFrom ? resolveFixedDriver(config, fallbackFrom, now, leaveEntries, fallbackTo)?.driverId ?? null : null);
  };

  for (const a of actions) {
    const job = a.job, r = a.route;
    const ref = job.reference_number?.trim() || String(job.job_id);
    const line = `${short(pickupOf(job)?.customer_name)} → ${short(dropoffOf(job)?.customer_name) || r.name}`;
    try {
      if (a.kind === "park") {
        // Parked until the day ends; releaseDueProxyJobs skips it anyway (isSplitOriginal).
        const res = await parkOnProxy(job.job_id, `${vnDate()} 23:59:00`, env);
        log(`Job ${job.job_id} - SENDOUT ${r.name}: ${res.ok ? `parked, đi 2 chặng qua ${r.hubCode}` : `park failed (${res.detail})`} | ${line}`, res.ok ? "INFO" : "WARN");
      } else if (a.kind === "leg1" || a.kind === "leg2") {
        if (!(await claimLeg(env, job.job_id, a.kind))) continue;
        const first = a.kind === "leg1";
        const spec: LegSpec = first
          ? { from: r.from, to: r.hub, ref: `${ref}_Mẫu gửi ${r.name} Hub ${r.hubCode}_${job.job_id}`,
              pickupTodo: `mẫu gửi ${r.name}, giao ${r.hubCode} (job ${job.job_id})`,
              driverId: driverFor(r.from, r.hub, r.hub, r.from), pickupWindow: fullWindow(pickupOf(job)) }
          : { from: r.hub, to: r.to, ref: `${ref}_${r.hubCode} gửi ${r.name}_${job.job_id}`,
              pickupTodo: `mẫu gửi ${r.name} (job ${job.job_id})`,
              driverId: driverFor(r.hub, r.to), dropWindow: fullWindow(dropoffOf(job)) };
        const res = await createLeg(spec, env);
        if (!res.ok) {
          await releaseLeg(env, job.job_id, a.kind);
          log(`Job ${job.job_id} - SENDOUT ${r.name}: chặng ${first ? 1 : 2} failed: ${res.message} | ${line}`, "WARN");
          continue;
        }
        const hop = first ? `D001 → ${r.hubCode}` : `${r.hubCode} → ${r.name}`;
        log(`Job ${job.job_id} - SENDOUT ${r.name}: chặng ${first ? 1 : 2} #${res.jobId} ${hop}${res.driverId ? "" : " (chưa có tài xế, engine gán)"} | ${line}`, "OK");
      } else {
        if (!(await claimLeg(env, job.job_id, "complete"))) continue;
        // Tried once: a refused complete is not repeated every cycle — it is logged for
        // the dispatcher, who completes it by hand.
        const res = await completeJobFast(job.job_id, env);
        log(`Job ${job.job_id} - SENDOUT ${r.name}: ${res.ok ? `hoàn thành (chặng 2 #${a.leg2.job_id} đã giao)` : `complete failed (HTTP ${res.status}) — hoàn thành tay`} | ${line}`, res.ok ? "OK" : "ERROR");
      }
    } catch (e) {
      log(`Job ${job.job_id} - SENDOUT ${r.name}: ${a.kind} failed: ${String(e).slice(0, 120)} | ${line}`, "WARN");
    }
  }
  return originals;
}

/** For releaseDueProxyJobs: a parked original waits for its legs, never for a time. */
export const isSplitOriginal = (job: Job) => splitRouteOf(job) !== null;
