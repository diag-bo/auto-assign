/**
 * Smart re-check: the best driver NOW, not when the job was assigned.
 *
 * A smart job is ranked once, at the moment it is assigned, and then left alone.
 * Measured over 15–17/10: the typical smart job then sat 40–57 minutes before its
 * driver set off for it, and by then someone else is often nearer. So every cycle
 * re-ranks the engine's own smart picks whose driver has not set off yet, and moves
 * the job when the winner of the SAME ranking reaches the pickup at least
 * RECHECK_MIN_GAIN_MIN sooner than the driver holding it.
 *
 * Rules (supervisor, 2026-10-19):
 *  - Only jobs the ENGINE smart-assigned. Cartrack does not say who assigned a job,
 *    so the engine records each pick here; a job whose driver no longer matches the
 *    record was moved by a person and is never touched again.
 *  - A started job is never moved (supervisor, 2026-12-21). Checked on the cycle's list
 *    (status or activity timestamp), then on a fresh read AND the job's history right
 *    before the move. The history is the one that counts: starting another stop wipes
 *    the first one's status and times, so a started job looks untouched. That moved
 *    four started jobs on 24-26/12 (34583635: started 13:47, driver started another
 *    16:08, moved 16:18). Either read failing = not moved.
 *  - Nor is a job whose driver is standing at the pickup without having pressed start
 *    (supervisor, 2026-12-27): live fix within AT_PICKUP_M, at most AT_PICKUP_FIX_MIN
 *    old. Uses the driver list the ranking already read, so it costs no call. A driver
 *    due at lunch is still relieved, unless they pressed start.
 *  - Re-checked only after RECHECK_MIN_AGE_MIN with its driver, counted again after
 *    every move. No cap on the number of moves.
 *  - A job goes BACK to a driver it was taken from only for RECHECK_RETURN_GAIN_MIN
 *    (supervisor, 2026-12-31). 33 of the 169 jobs moved on 24-31/12 bounced back: the
 *    holder starts another stop, looks busy and loses it to a "free" driver, who then
 *    starts something else. Never returning was tried on those days and is worse: one
 *    job would have waited 71 minutes longer. A lunch hand-over does not count as
 *    taken away, and ignores the bar.
 *  - Both drivers are measured the way the first assignment measures them (from
 *    their reference stop), the holder with this job taken off their route —
 *    otherwise they are anchored on its own pickup and can never lose it.
 *  - The KQ/VT holder keeps the job: the ranking already puts them first.
 *
 * It moves jobs on its own and asks nobody: each move is a line in the run log
 * and the 14-day list, never a row for a supervisor to act on (supervisor,
 * 2026-11-10). A job's SECOND move is also one Zalo message to the admin group, for
 * information (supervisor, 2026-12-31): there the back-and-forth starts. Every move
 * would have been about 37 messages a day, the second one about 8. Replayed on job 34526718 that day: assigned 08:39, its driver then
 * held 78 minutes at a hospital, collected 11:08 — the re-check moves it at 09:24
 * to a driver who was free two minutes away.
 *
 * SMART_RECHECK: unset = live (moves jobs), "log" = says what it WOULD move and
 * moves nothing, "off" = does nothing.
 */
import type { Driver, Job } from "./types";
import type { JobActivity } from "./cartrack";
import { isStopStarted } from "./job-filters";
import { RECENT_FIX_MIN, recentFixKm } from "./smart-rank";
import { sharedRedis } from "./redis";
import { driverDisplayName } from "./display-names";
import { vnTimestamp } from "./time";

export type RecheckMode = "off" | "log" | "live";

export function recheckMode(): RecheckMode {
  const v = (process.env.SMART_RECHECK ?? "").trim().toLowerCase();
  return v === "off" || v === "log" ? v : "live";
}

export const RECHECK_MIN_AGE_MIN = 10;
export const RECHECK_MIN_GAIN_MIN = 5;
export const RECHECK_RETURN_GAIN_MIN = 10;
export const AT_PICKUP_M = 200;
export const AT_PICKUP_FIX_MIN = RECENT_FIX_MIN;

/** Who the engine last gave the job to (`d`), and when it was last given or looked at
 *  (`t`, epoch ms). Absent until they mean something: `s` when `d` really got it, once
 *  `t` has moved on; `p` the drivers it was taken from; `h` everyone who held it before,
 *  lunch hand-overs included, as [name, since]. */
export interface SmartAssignRecord { d: string; t: number; s?: number; p?: string[]; h?: [string, number][] }

/** The job stays with its driver and is looked at again in 10 minutes. */
export const relooked = (rec: SmartAssignRecord, nowMs: number): SmartAssignRecord => ({ ...rec, t: nowMs, s: rec.s ?? rec.t });

/** The record after moving the job from `rec.d` to `winnerId`. A lunch hand-over is not
 *  "taken from" (`p`), but it is a move (`h`). */
export function afterMove(rec: SmartAssignRecord, holderName: string, winnerId: string, draining: boolean, nowMs: number): SmartAssignRecord {
  const past = draining ? rec.p : [...new Set([...(rec.p ?? []), rec.d])];
  return { d: winnerId, t: nowMs, ...(past?.length ? { p: past } : {}), h: [...(rec.h ?? []), [holderName, rec.s ?? rec.t]] };
}

/** Moves after which the admin group is told, once per job. */
export const ALERT_AT_MOVES = 2;

/** The admin group's message for a job that has just been moved, or null when this is
 *  not the move that is announced. Names keep two words: several drivers share a given name. */
export function moveAlert(rec: SmartAssignRecord, jobId: number, winnerName: string, route: string, why: string): string | null {
  if (rec.h?.length !== ALERT_AT_MOVES) return null;
  const chain = [...rec.h, [winnerName, rec.t] as [string, number]]
    .map(([name, since]) => `${vnTimestamp(new Date(since)).slice(11, 16)} ${driverDisplayName(name).split(/\s+/).slice(-2).join(" ")}`);
  return [
    `⚠️ Chuyến bị chuyển tài xế ${ALERT_AT_MOVES} lần`,
    route,
    chain.join(" → "),
    `Lần này: ${why}`,
    "Muốn giữ cố định: gán tài xế khác trong Cartrack, hệ thống sẽ không chuyển nữa.",
    `https://fleetweb-vn.cartrack.com/delivery/map?job=${jobId}`,
  ].join("\n");
}

/** Has a pickup, and the driver has not touched any stop. */
export function isWaitingToStart(job: Job): boolean {
  const stops = job.stops ?? [];
  return stops.some((s) => s.stop_type_id === 1) && !stops.some(isStopStarted);
}

/** A driver has started, reached or worked this job at some point, whatever its stops say now. */
export function startedInHistory(history: Pick<JobActivity, "actionType" | "actorKind">[]): boolean {
  return history.some((h) => h.actorKind === "DRIVER" && /^(STARTED|ARRIVED|COMPLETE)/.test(h.actionType));
}

/** The driver's live fix puts them at the pickup. An old fix, or one with no age (the
 *  REST list), proves nothing: false, and the job is judged as before. */
export function isAtPickup(
  driver: Pick<Driver, "latitude" | "longitude" | "position_ts"> | undefined,
  pickup: { lat: number; lon: number },
  nowMs: number,
): boolean {
  const km = recentFixKm(driver, pickup, nowMs);
  return km != null && km * 1000 <= AT_PICKUP_M;
}

/** True when the engine may re-rank this assigned job now, and, asked again of a
 *  fresh read, when it may still move it. */
export function isRecheckable(job: Job, rec: SmartAssignRecord | undefined, nowMs: number): boolean {
  if (!rec || rec.d !== job.delivery_driver_id) return false;
  if (nowMs - rec.t < RECHECK_MIN_AGE_MIN * 60_000) return false;
  return isWaitingToStart(job);
}

/** Minutes gained by moving the job, or null when it stays where it is. */
export function moveGain(holderId: string, holderEta: number, winnerId: string, winnerEta: number): number | null {
  if (winnerId === holderId) return null;
  const gain = holderEta - winnerEta;
  return gain >= RECHECK_MIN_GAIN_MIN ? gain : null;
}

/**
 * Who takes the job from `holderId`, or null when it stays. `ranked` is best first.
 * A driver it was taken from (`past`) needs the bigger gain; when they fall short of it
 * the next in line is judged instead, so a third driver can still take it.
 * `draining`: the holder is due at lunch, so the best other driver takes it whatever
 * the gain and whoever had it before.
 */
export function pickMove<T extends { etaMin: number }>(
  ranked: T[],
  idOf: (x: T) => string,
  holderId: string,
  opts: { past?: string[]; draining?: boolean; canTake: (id: string) => boolean },
): { winner: T; holder: T; gain: number } | null {
  const holder = ranked.find((x) => idOf(x) === holderId);
  if (!holder) return null;
  for (const winner of ranked) {
    const id = idOf(winner);
    if ((opts.draining && id === holderId) || !opts.canTake(id)) continue;
    if (opts.draining) return { winner, holder, gain: holder.etaMin - winner.etaMin };
    const gain = moveGain(holderId, holder.etaMin, id, winner.etaMin);
    if (gain == null) return null;
    if (gain < RECHECK_RETURN_GAIN_MIN && opts.past?.includes(id)) continue;
    return { winner, holder, gain };
  }
  return null;
}

const recKey = (env: string, date: string) => `smart:recheck:${env}:${date}`;
const logKey = (env: string, date: string) => `smart:recheck:log:${env}:${date}`;
const REC_TTL_S = 2 * 86_400;
const LOG_TTL_S = 14 * 86_400;

/** Note that the engine smart-assigned `jobId` to `driverId`. */
export const recordSmartAssign = (env: string, date: string, jobId: number, driverId: string) =>
  saveSmartRecord(env, date, jobId, { d: driverId, t: Date.now() });

/** Best-effort: a missed write only means the job is never re-checked. */
export async function saveSmartRecord(env: string, date: string, jobId: number, rec: SmartAssignRecord): Promise<void> {
  const redis = sharedRedis();
  if (!redis) return;
  try {
    const key = recKey(env, date);
    // HSET answers how many fields were NEW; the expiry is set with the first only.
    const added = await redis.hset(key, { [String(jobId)]: JSON.stringify(rec) });
    if (added > 0) await redis.expire(key, REC_TTL_S);
  } catch { /* best-effort */ }
}

/** The holder has started this job: never look at it again today. A record that names
 *  nobody matches no driver, so isRecheckable refuses it without asking Cartrack. */
export const lockStarted = (env: string, date: string, jobId: number) => recordSmartAssign(env, date, jobId, "started");

/** Every pick the engine recorded today. One command. */
export async function readSmartAssigns(env: string, date: string): Promise<Map<number, SmartAssignRecord>> {
  const out = new Map<number, SmartAssignRecord>();
  const redis = sharedRedis();
  if (!redis) return out;
  try {
    const all = await redis.hgetall<Record<string, unknown>>(recKey(env, date));
    for (const [id, raw] of Object.entries(all ?? {})) {
      // The SDK hands back JSON already parsed; a plain string is parsed here.
      const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<SmartAssignRecord> | null;
      if (v && typeof v.d === "string" && typeof v.t === "number") out.set(Number(id), v as SmartAssignRecord);
    }
  } catch { /* unreadable → nothing is re-checked this cycle */ }
  return out;
}

/** Keep each would-move / move for 14 days, so the log-only stage can be reviewed
 *  after the rolling live log (one day) has moved on. */
export async function logRecheck(env: string, date: string, line: string): Promise<void> {
  const redis = sharedRedis();
  if (!redis) return;
  try {
    const key = logKey(env, date);
    if ((await redis.rpush(key, line)) === 1) await redis.expire(key, LOG_TTL_S);
  } catch { /* best-effort */ }
}
