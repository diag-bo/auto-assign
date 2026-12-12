/**
 * The dashboard status poll follows the engine's beat (lib/poll-schedule.ts).
 *
 * Why this is worth a test: the whole point is to ask LESS (once per ~3-min cycle
 * instead of every 90 s) without seeing results LATER. A schedule that drifts, retries
 * forever on a disarmed engine, or trusts a backup ping over the domain's would quietly
 * cost either calls or freshness, and nothing on screen would say so.
 *
 *   npx tsx scripts/poll-schedule.test.mts
 */
const {
  nextPoll, initialPollMemory, engineBeat, PRIMARY_BEAT,
  FALLBACK_POLL_MS, DEFAULT_CYCLE_MS, SETTLE_MS, RETRY_MS, MAX_RETRIES,
} = await import("../src/lib/poll-schedule");

let failures = 0;
function check(label: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ok   ${label}`);
  else { failures++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}

const T0 = Date.parse("2026-12-12T03:00:00Z");
const iso = (t: number) => new Date(t).toISOString();
const beats = (t: number, extra: { id: string; ts: string }[] = []) => [{ id: PRIMARY_BEAT, ts: iso(t) }, ...extra];

// ── Which ping is the engine's ──────────────────────────────────────────────
check("the domain's beat wins over a newer backup ping",
  engineBeat(beats(T0, [{ id: "auto-assign-six", ts: iso(T0 + 50_000) }]), T0 + 60_000) === T0);
check("a stale domain beat gives way to a fresh backup",
  engineBeat([{ id: PRIMARY_BEAT, ts: iso(T0) }, { id: "diag-bo", ts: iso(T0 + 7 * 60_000) }], T0 + 8 * 60_000) === T0 + 7 * 60_000);
check("nothing fresh = no beat", engineBeat(beats(T0), T0 + 7 * 60_000) === null);

// ── Fallbacks ───────────────────────────────────────────────────────────────
check("a failed poll asks again on the old 90 s timer",
  nextPoll(initialPollMemory(), null, T0).delay === FALLBACK_POLL_MS);
check("no heartbeat at all = the old 90 s timer",
  nextPoll(initialPollMemory(), { armed: true, deployments: [] }, T0).delay === FALLBACK_POLL_MS);

// ── Steady state: armed, cycles take 12 s, beat every 180 s ─────────────────
{
  let mem = initialPollMemory();
  let now = T0 + 20_000; // tab opens 20 s after a ping whose cycle ended at +12 s
  let calls = 0;
  const delays: number[] = [];
  const statusAt = (t: number) => {
    const lastBeat = T0 + Math.floor((t - T0) / 180_000) * 180_000;
    const ended = lastBeat + 12_000;
    // A cycle that has not finished yet: the previous one is the newest end stamp.
    const warningsAt = t >= ended ? iso(ended) : iso(lastBeat - 180_000 + 12_000);
    return { armed: true, deployments: beats(lastBeat), warningsAt };
  };
  for (let i = 0; i < 30; i++) {
    const r = nextPoll(mem, statusAt(now), now);
    calls++;
    mem = r.memory;
    delays.push(r.delay);
    now += r.delay;
  }
  const span = now - (T0 + 20_000);
  const perBeat = calls / (span / 180_000);
  check("about one poll per engine beat once learned", perBeat < 1.15, `${perBeat.toFixed(2)} polls per beat`);
  const phase = ((now - T0) % 180_000);
  check("each poll lands just after the cycle ends (12 s + settle)", phase === 12_000 + SETTLE_MS, `phase ${phase} ms`);
  check("the cycle length was learned", mem.cycles.every((c) => c === 12_000) && mem.cycles.length > 0);
  check("the beat interval was learned", mem.beatGaps.length > 0 && mem.beatGaps.every((g) => g === 180_000));
}

// ── First poll inside a running cycle waits for its usual end ────────────────
{
  const now = T0 + 3_000;
  const r = nextPoll(initialPollMemory(), { armed: true, deployments: beats(T0), warningsAt: iso(T0 - 170_000) }, now);
  check("waits until beat + default cycle + settle", r.delay === T0 + DEFAULT_CYCLE_MS + SETTLE_MS - now, `delay ${r.delay}`);
}

// ── A slow cycle gets short retries, bounded ────────────────────────────────
{
  let mem = initialPollMemory();
  let now = T0 + DEFAULT_CYCLE_MS + SETTLE_MS; // usual end passed, nothing written yet
  const st = { armed: true, deployments: beats(T0), warningsAt: iso(T0 - 170_000) };
  const ds: number[] = [];
  for (let i = 0; i < MAX_RETRIES + 1; i++) {
    const r = nextPoll(mem, st, now);
    mem = r.memory; ds.push(r.delay); now += r.delay;
  }
  check(`${MAX_RETRIES} short retries, then back to the beat`,
    ds.slice(0, MAX_RETRIES).every((d) => d === RETRY_MS) && ds[MAX_RETRIES] > RETRY_MS, ds.join(","));
}

// ── Disarmed: pings run nothing, so no retries ──────────────────────────────
{
  const now = T0 + DEFAULT_CYCLE_MS + SETTLE_MS + 1_000;
  const r = nextPoll(initialPollMemory(), { armed: false, deployments: beats(T0), warningsAt: null }, now);
  check("disarmed: next poll is the next beat, not a retry", r.delay > 60_000, `delay ${r.delay}`);
}

// ── A beat missed while the tab was hidden is not learned as the interval ───
{
  let mem = initialPollMemory();
  for (const k of [0, 1, 2, 4, 5, 6]) { // beat 3 never seen
    const t = T0 + k * 180_000;
    mem = nextPoll(mem, { armed: true, deployments: beats(t), warningsAt: iso(t + 10_000) }, t + 15_000).memory;
  }
  const s = [...mem.beatGaps].sort((a, b) => a - b);
  check("the median ignores one doubled gap", s[Math.floor(s.length / 2)] === 180_000, mem.beatGaps.join(","));
}

// ── A schedule change on cron-job.org is picked up without a deploy ─────────
{
  let mem = initialPollMemory();
  for (let k = 0; k < 6; k++) {
    const t = T0 + k * 120_000;
    mem = nextPoll(mem, { armed: true, deployments: beats(t), warningsAt: iso(t + 10_000) }, t + 15_000).memory;
  }
  const t = T0 + 5 * 120_000;
  const r = nextPoll(mem, { armed: true, deployments: beats(t), warningsAt: iso(t + 10_000) }, t + 15_000);
  check("a 2-minute beat is followed", r.delay === 120_000, `delay ${r.delay}`);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
