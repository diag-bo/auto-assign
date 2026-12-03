/**
 * Lunch rota rules (lib/lunch-break.ts), simulated over a whole midday.
 *
 *   npx tsx scripts/lunch-break.test.mts
 */
import { lunchStep, lunchNow, fitsAt, lastStart, LUNCH_POOL, type LunchState, type LunchDriverNow } from "../src/lib/lunch-break";

let failures = 0;
function ok(label: string, cond: boolean) {
  console.log(`  ${cond ? "ok  " : "FAIL"}   ${label}`);
  if (!cond) failures++;
}
const t = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const [HUNG, HA, NAM, VU, TAN] = LUNCH_POOL.map((p) => p.id);
const drv = (id: string, open = 0, sched: string[] = []): LunchDriverNow => ({ id, working: true, open, scheduleMins: sched.map(t) });

// Fixed runs.
const tan = drv(TAN, 0, ["09:20", "10:40", "12:10", "15:30"]);
const nam = drv(NAM, 0, ["15:00"]);
ok("Tân cannot eat over his 12:10 run", !fitsAt(tan, t("12:00")) && !fitsAt(tan, t("12:20")));
ok("Tân can eat from 12:26", fitsAt(tan, t("12:26")));
ok("Nam must start by 13:45 for his 15:00 run", lastStart(nam, t("12:00")) === t("13:45"));
ok("nobody before 12:00", !fitsAt(drv(HUNG), t("11:59")));

// A quiet day: everyone free whenever asked.
let state: LunchState = {};
const starts: Record<string, number> = {};
let maxOut = 0;
for (let m = t("11:00"); m <= t("15:30"); m += 3) {
  const { state: s, events } = lunchStep(state, [drv(HUNG), drv(HA), nam, drv(VU), tan], m);
  state = s;
  for (const e of events) if (e.kind === "started") starts[e.id] = m;
  maxOut = Math.max(maxOut, [...lunchNow(state, m).away].filter((id) => id !== TAN).length);
}
const order = Object.entries(starts).sort((a, b) => a[1] - b[1]).map(([id]) => LUNCH_POOL.find((p) => p.id === id)!.name);
console.log("   quiet day:", Object.entries(starts).map(([id, m]) => `${LUNCH_POOL.find((p) => p.id === id)!.name} ${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`).join(", "));
ok("all five ate", Object.keys(starts).length === 5);
ok("Hùng first, at 12:00", order[0] === "Lý Chánh Hùng" && starts[HUNG] === t("12:00"));
ok("never more than 2 of the pool out (Tân has his own slot)", maxOut <= 2);
const sorted = Object.entries(starts).filter(([id]) => id !== TAN).map(([, m]) => m).sort((a, b) => a - b);
ok("pool starts 30+ min apart", sorted.every((m, i) => i === 0 || m - sorted[i - 1] >= 30));
ok("Nam started by 13:45", starts[NAM] <= t("13:45"));
ok("Tân clear of 12:10 and 15:30", fitsAt(tan, starts[TAN]));

// Busy: Hùng holds jobs at 11:30, so Hà is called instead; Hùng stays first in line.
{
  const r = lunchStep({}, [drv(HUNG, 3), drv(HA), nam, drv(VU), tan], t("11:30"));
  ok("loaded Hùng passed over for Hà", r.state[HA]?.phase === "called" && !r.state[HUNG]);
  const r2 = lunchStep(r.state, [drv(HUNG, 0), drv(HA), nam, drv(VU), tan], t("12:00"));
  ok("Hà starts at 12:00, Hùng called next", r2.state[HA]?.phase === "eating" && r2.state[HUNG]?.phase === "called");
}

// Draining: called 30 min ago and still holding jobs.
{
  const s: LunchState = { [HUNG]: { phase: "called", calledAt: t("11:30") } };
  ok("not draining at 11:50", !lunchNow(s, t("11:50")).draining.has(HUNG));
  ok("draining at 12:00", lunchNow(s, t("12:00")).draining.has(HUNG));
  ok("called driver is away from ranking", lunchNow(s, t("11:31")).away.has(HUNG));
}

// Still holding jobs at 14:00 → missed, reported.
{
  const s: LunchState = { [VU]: { phase: "called", calledAt: t("13:30") } };
  const r = lunchStep(s, [drv(VU, 2)], t("14:01"));
  ok("missed when no start is left", r.state[VU].phase === "missed" && r.events.some((e) => e.kind === "missed"));
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log("\nall passed");
