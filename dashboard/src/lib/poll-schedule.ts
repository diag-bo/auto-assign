/**
 * When the dashboard's status poll asks next: just after the engine's next cycle
 * should have finished, instead of on a fixed 90 s timer.
 *
 * The engine runs on the cron beat (~3 min). A fixed 90 s poll asked twice per beat,
 * so half its answers carried nothing new, and a cycle's results could sit unseen for
 * up to 90 s. Following the beat asks once per cycle, a few seconds after it ends.
 *
 * Two server stamps the status poll already carries do the timing:
 *  - the cron heartbeat of the domain that runs the engine (`deployments`) = when a
 *    cycle STARTED;
 *  - `warningsAt`, written by both end-of-cycle snapshot writes = when it FINISHED.
 * The beat interval and the cycle's length are learned from them (median of recent
 * gaps, longest recent cycle), so a schedule change on cron-job.org needs no deploy.
 *
 * Times are SERVER time: the client passes its clock offset from the response's
 * `now`, because a phone's clock can be minutes out. Pure, so it is tested offline:
 * scripts/poll-schedule.test.mts.
 */
import { PRIMARY_HOST } from "./self-url";

/** No usable heartbeat (or the read failed): ask on the old fixed timer. */
export const FALLBACK_POLL_MS = 90_000;
export const DEFAULT_BEAT_MS = 180_000;
/** Assumed cycle length before one has been measured. */
export const DEFAULT_CYCLE_MS = 30_000;
/** Asked this long after the cycle's usual end. */
export const SETTLE_MS = 5_000;
/** The cycle of a fresh beat has not finished yet: ask again this soon … */
export const RETRY_MS = 10_000;
/** … at most this many times per beat (a skipped or very slow cycle). */
export const MAX_RETRIES = 3;
const MIN_DELAY_MS = 5_000;
/** A cycle runs in after() with maxDuration 60 s; past that it is not coming. */
const CYCLE_MAX_MS = 60_000;
const BEAT_MIN_MS = 60_000;
const BEAT_MAX_MS = 10 * 60_000;
/** Same window the header pill uses for a stale deployment. */
const BEAT_STALE_MS = 6 * 60_000;
const SAMPLES = 5;
/** beatId(PRIMARY_HOST) in smart-log-kv — not imported, that module is server-only. */
export const PRIMARY_BEAT = PRIMARY_HOST.toLowerCase().split(".")[0];

export interface PollMemory {
  /** Newest engine beat seen. */
  lastBeat: number;
  /** The beat whose cycle length is already recorded (once per beat). */
  measuredBeat: number;
  beatGaps: number[];
  cycles: number[];
  /** Short retries spent on `lastBeat`. */
  retries: number;
}

export const initialPollMemory = (): PollMemory => ({ lastBeat: 0, measuredBeat: 0, beatGaps: [], cycles: [], retries: 0 });

export interface PollStatus {
  armed?: boolean;
  deployments?: { id: string; ts: string }[];
  warningsAt?: string | null;
}

const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const push = (xs: number[], x: number) => [...xs, x].slice(-SAMPLES);

/** The ping that runs the engine: the movable domain's, else (it went quiet and a
 *  backup took over) the newest fresh one. Null = nothing pinging. */
export function engineBeat(deployments: PollStatus["deployments"], now: number): number | null {
  const fresh = (deployments ?? [])
    .map((d) => ({ id: d.id, t: ms(d.ts) }))
    .filter((d): d is { id: string; t: number } => d.t != null && now - d.t < BEAT_STALE_MS);
  const primary = fresh.find((d) => d.id === PRIMARY_BEAT);
  if (primary) return primary.t;
  return fresh.length ? Math.max(...fresh.map((d) => d.t)) : null;
}

/** Delay until the next poll, and what was learned from this answer. `now` is
 *  server time. `status` null = the poll failed. */
export function nextPoll(mem: PollMemory, status: PollStatus | null, now: number): { delay: number; memory: PollMemory } {
  const beat = status ? engineBeat(status.deployments, now) : null;
  if (beat == null) return { delay: FALLBACK_POLL_MS, memory: { ...mem, retries: 0 } };

  let { beatGaps, cycles, measuredBeat } = mem;
  const newBeat = beat > mem.lastBeat;
  if (newBeat && mem.lastBeat) {
    const gap = beat - mem.lastBeat;
    if (gap >= BEAT_MIN_MS && gap <= BEAT_MAX_MS) beatGaps = push(beatGaps, gap);
  }
  const retries = newBeat ? 0 : mem.retries;

  const ended = ms(status?.warningsAt);
  const done = ended != null && ended >= beat;
  if (done && beat !== measuredBeat && ended - beat <= CYCLE_MAX_MS) {
    cycles = push(cycles, ended - beat);
    measuredBeat = beat;
  }

  const period = beatGaps.length ? median(beatGaps) : DEFAULT_BEAT_MS;
  const cycle = cycles.length ? Math.max(...cycles) : DEFAULT_CYCLE_MS;
  const memory = (r: number): PollMemory => ({ lastBeat: Math.max(beat, mem.lastBeat), measuredBeat, beatGaps, cycles, retries: r });

  // When this beat's cycle should be over.
  let target = beat + cycle + SETTLE_MS;

  // Armed and the beat's cycle has not reported yet: wait for its usual end, then a
  // few short retries (a slow cycle). Disarmed, a ping runs no cycle — nothing to wait for.
  if (status?.armed && !done && now - beat < CYCLE_MAX_MS) {
    if (target >= now + MIN_DELAY_MS) return { delay: target - now, memory: memory(retries) };
    if (retries < MAX_RETRIES) return { delay: RETRY_MS, memory: memory(retries + 1) };
  }

  while (target < now + MIN_DELAY_MS) target += period;
  return { delay: target - now, memory: memory(retries) };
}
