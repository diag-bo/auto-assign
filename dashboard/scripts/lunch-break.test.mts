/**
 * Lunch rota rules (lib/lunch-break.ts): 2 at a time, simulated over a whole midday,
 * plus the one message each driver gets.
 *
 *   npx tsx scripts/lunch-break.test.mts
 */
import {
  lunchStep, lunchNow, fitsAt, lastStart, lunchMessage, sendsToZalo, tripLabel, finishEstimate,
  LUNCH_POOL, type LunchState, type LunchDriverNow,
} from "../src/lib/lunch-break";
import type { TimelineStop } from "../src/lib/types";

let failures = 0;
function ok(label: string, cond: boolean) {
  console.log(`  ${cond ? "ok  " : "FAIL"}   ${label}`);
  if (!cond) failures++;
}
const t = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const fmt = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
const [HUNG, HA, NAM, VU, TAN] = LUNCH_POOL.map((p) => p.id);
const nameOf = (id: string) => LUNCH_POOL.find((p) => p.id === id)!.name;
const drv = (id: string, open = 0, sched: string[] = []): LunchDriverNow => ({ id, working: true, open, scheduleMins: sched.map(t) });

// Fixed runs.
const tan = drv(TAN, 0, ["09:20", "10:40", "12:10", "15:30"]);
const nam = drv(NAM, 0, ["15:00"]);
ok("Tân cannot eat over his 12:10 run", !fitsAt(tan, t("12:00")) && !fitsAt(tan, t("12:20")));
ok("Tân can eat from 12:26", fitsAt(tan, t("12:26")));
ok("Nam must start by 13:45 for his 15:00 run", lastStart(nam, t("12:00")) === t("13:45"));
ok("nobody before 12:00", !fitsAt(drv(HUNG), t("11:59")));

// Simulate a midday: each driver has a trip that ends at a given time.
function simulate(busyUntil: Record<string, string>) {
  let state: LunchState = {};
  const starts: Record<string, number> = {};
  const zalo: string[] = [];
  let maxOut = 0;
  for (let m = t("11:00"); m <= t("15:30"); m += 3) {
    const at = (id: string, sched: string[] = []) => drv(id, busyUntil[id] && m < t(busyUntil[id]) ? 1 : 0, sched);
    const r = lunchStep(state, [at(HUNG), at(HA), at(NAM, ["15:00"]), at(VU), at(TAN, ["09:20", "10:40", "12:10", "15:30"])], m);
    state = r.state;
    for (const e of r.events) {
      if (e.kind === "started") starts[e.id] = m;
      if (sendsToZalo(e, state[e.id])) zalo.push(lunchMessage(e));
    }
    maxOut = Math.max(maxOut, [...lunchNow(state, m).away].filter((id) => id !== TAN).length);
  }
  return { starts, zalo, maxOut, state };
}

{
  const { starts, maxOut } = simulate({});
  console.log("   quiet day:", Object.entries(starts).sort((a, b) => a[1] - b[1]).map(([id, m]) => `${nameOf(id)} ${fmt(m)}`).join(", "));
  ok("all five ate", Object.keys(starts).length === 5);
  ok("Hùng and Hà first, at 12:00", starts[HUNG] === t("12:00") && starts[HA] === t("12:00"));
  ok("Nam and Vũ when they come back", starts[NAM] === t("13:00") && starts[VU] === t("13:00"));
  ok("never more than 2 of the pool out (Tân has his own slot)", maxOut <= 2);
  ok("Tân clear of 12:10 and 15:30", fitsAt(tan, starts[TAN]));
}

{
  const { starts } = simulate({ [HUNG]: "12:40", [NAM]: "13:20" });
  console.log("   busy day:", Object.entries(starts).sort((a, b) => a[1] - b[1]).map(([id, m]) => `${nameOf(id)} ${fmt(m)}`).join(", "));
  ok("a called driver eats the moment his trip ends", starts[HUNG] >= t("12:40") && starts[HUNG] <= t("12:43"));
  ok("the next one is called when a seat frees", starts[NAM] >= t("13:00"));
  ok("Nam still before his 15:00 run", starts[NAM] <= t("13:45"));
}

// Busy at call time: a loaded Hùng is passed over, the free ones go first.
{
  const r = lunchStep({}, [drv(HUNG, 3), drv(HA), nam, drv(VU), tan], t("11:30"));
  ok("loaded Hùng passed over", !r.state[HUNG] && r.state[HA]?.phase === "called" && r.state[NAM]?.phase === "called");
}

// Draining: called 30 min ago and still holding jobs.
{
  const s: LunchState = { [HUNG]: { phase: "called", calledAt: t("11:30") } };
  ok("not draining at 11:50", !lunchNow(s, t("11:50")).draining.has(HUNG));
  ok("draining at 12:00", lunchNow(s, t("12:00")).draining.has(HUNG));
  ok("called driver is away from ranking", lunchNow(s, t("11:31")).away.has(HUNG));
}

// Still holding jobs at the last start → missed, reported.
{
  const s: LunchState = { [VU]: { phase: "called", calledAt: t("13:30") } };
  const r = lunchStep(s, [drv(VU, 2)], t("14:31"));
  ok("missed when no start is left", r.state[VU].phase === "missed" && r.events.some((e) => e.kind === "missed"));
}

// One message per lunch: the heads-up 10 min before the trip ends, else the start.
{
  const called: LunchState = { [HA]: { phase: "called", calledAt: t("12:00") } };
  const onTrip = (finishAt: number): LunchDriverNow => ({ ...drv(HA, 1), finishAt });
  const early = lunchStep(called, [onTrip(t("12:30"))], t("12:15"));
  ok("no heads-up 15 min before", !early.events.some((e) => e.kind === "soon"));
  const soon = lunchStep(called, [onTrip(t("12:30"))], t("12:21"));
  ok("heads-up 10 min before", soon.events.some((e) => e.kind === "soon"));
  const start = lunchStep(soon.state, [drv(HA, 0)], t("12:30"));
  const startEv = start.events.find((e) => e.kind === "started")!;
  ok("no second message at the start", !!startEv && !sendsToZalo(startEv, start.state[HA]));
  const direct = lunchStep(called, [drv(HA, 0)], t("12:30"));
  const directEv = direct.events.find((e) => e.kind === "started")!;
  ok("start message when nothing was on hand", sendsToZalo(directEv, direct.state[HA]));
  ok("being called is not sent", !sendsToZalo({ kind: "called", id: HA, at: 0 }, undefined));

  const trip = tripLabel([
    { stopTypeId: 1, customerName: "21923 - D10 - NTPhuong - Phòng Khám MEDFIT" },
    { stopTypeId: 2, customerName: "BRA - D001" },
  ] as TimelineStop[]);
  const msg = lunchMessage({ kind: "soon", id: HA, at: t("12:21") }, [trip]);
  console.log("  ", msg);
  ok("heads-up names the trip, by given name", msg === "💤 Anh Hà đi xong chuyến Phòng Khám MEDFIT → D001 rồi nghỉ trưa nhé!");
  ok("start message gives the hour", lunchMessage({ kind: "started", id: HA, at: t("12:35") }) === "💤 Anh Hà nghỉ trưa 12:35–13:35 nhé!");
}

// Finish estimate: only once collected; from the last stop done, 3 min a straight km.
{
  const pickup = { jobId: 1, stopTypeId: 1, stopStatusId: 4, activityCompletedTs: "2026-12-04 12:10:00", latitude: 10.77, longitude: 106.66 };
  const drop = { jobId: 1, stopTypeId: 2, stopStatusId: 1, activityCompletedTs: null, latitude: 10.77 + 0.045, longitude: 106.66 }; // ~5 km north
  const est = finishEstimate([[pickup, drop] as TimelineStop[]], [pickup, drop] as TimelineStop[]);
  ok("collected: ~15 min after leaving", est != null && Math.abs(est - t("12:25")) <= 1);
  const notYet = finishEstimate([[{ ...pickup, stopStatusId: 1 }, drop] as TimelineStop[]], [] as TimelineStop[]);
  ok("not collected yet: no estimate", notYet === null);
  // The live route timeline stamps "…12:10:00.704844+07" — this threw "Invalid time value" on 07/12.
  const live = { ...pickup, activityCompletedTs: "2026-12-04 12:10:00.704844+07" };
  const liveEst = finishEstimate([[live, drop] as TimelineStop[]], [live, drop] as TimelineStop[]);
  ok("timeline stamp with offset parses", liveEst != null && Math.abs(liveEst - t("12:25")) <= 1);
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log("\nall passed");
