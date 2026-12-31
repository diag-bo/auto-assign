/**
 * Smart re-check rules (lib/smart-recheck.ts): which assigned jobs may be looked
 * at again, and when a better driver is better ENOUGH to move the job.
 *
 * Also the load cap: a driver with MAX_OPEN_TASKS open jobs is left out of smart
 * ranking, unless that leaves nobody.
 *
 * Plus the one trap the re-check exists around: the driver holding a job must be
 * measured with that job taken off their route. Left on, its pickup is their next
 * stop, they score 0 to it, and the job can never move.
 *
 *   npx tsx scripts/smart-recheck.test.mts
 */
import { isRecheckable, isAtPickup, startedInHistory, moveGain, pickMove, relooked, afterMove, moveAlert, recheckMode, RECHECK_MIN_AGE_MIN, RECHECK_MIN_GAIN_MIN, RECHECK_RETURN_GAIN_MIN } from "../src/lib/smart-recheck";
import { selectReferenceStop, openTasks, withoutFullDrivers, MAX_OPEN_TASKS } from "../src/lib/smart-rank";
import type { Job, TimelineStop } from "../src/lib/types";

let failures = 0;
function ok(label: string, cond: boolean) {
  console.log(`  ${cond ? "ok  " : "FAIL"}   ${label}`);
  if (!cond) failures++;
}

const NOW = Date.parse("2026-10-19T09:00:00+07:00");
const MIN = 60_000;
const job = (driver: string | null, pickupStatus: number, extraPickupStatus?: number): Job =>
  ({
    job_id: 1,
    delivery_driver_id: driver,
    stops: [
      { stop_type_id: 1, stop_status_id: pickupStatus },
      ...(extraPickupStatus != null ? [{ stop_type_id: 1, stop_status_id: extraPickupStatus }] : []),
      { stop_type_id: 2, stop_status_id: 1 },
    ],
  }) as unknown as Job;

console.log("Which jobs are re-checked");
const rec = { d: "A", t: NOW - (RECHECK_MIN_AGE_MIN + 1) * MIN };
ok("engine pick, waiting > 10 min, pickup not started → yes", isRecheckable(job("A", 1), rec, NOW));
ok("no engine record (a person assigned it) → no", !isRecheckable(job("A", 1), undefined, NOW));
ok("driver differs from the record (a person moved it) → no", !isRecheckable(job("B", 1), rec, NOW));
ok("only 9 min with the driver → no", !isRecheckable(job("A", 1), { d: "A", t: NOW - 9 * MIN }, NOW));
ok("exactly 10 min → yes", isRecheckable(job("A", 1), { d: "A", t: NOW - RECHECK_MIN_AGE_MIN * MIN }, NOW));
ok("driver set off for the pickup (en route) → locked", !isRecheckable(job("A", 2), rec, NOW));
ok("arrived at the pickup → locked", !isRecheckable(job("A", 3), rec, NOW));
ok("pickup collected → locked", !isRecheckable(job("A", 4), rec, NOW));
ok("two pickups, one under way → locked", !isRecheckable(job("A", 1, 2), rec, NOW));
// A started job is never moved, whichever field or stop says so (2026-12-21).
const stamped = (stop: number, field: string): Job => {
  const j = job("A", 1);
  (j.stops[stop] as Record<string, unknown>)[field] = "2026-10-19 08:58:00";
  return j;
};
for (const f of ["activity_started_ts", "activity_arrived_ts", "activity_completed_ts"]) {
  ok(`pickup status still "created" but ${f} is set → locked`, !isRecheckable(stamped(0, f), rec, NOW));
}
ok("drop-off started before the pickup → locked", !isRecheckable(stamped(1, "activity_started_ts"), rec, NOW));
ok("no pickup stop → no", !isRecheckable({ ...job("A", 1), stops: [{ stop_type_id: 2, stop_status_id: 1 }] } as unknown as Job, rec, NOW));

console.log("Started, then wiped by Cartrack");
// Job 34583635, 26/12: started 13:47, its driver started another stop 16:08, and the job
// read as untouched (status 1, no times) when the engine moved it at 16:18.
const created = { actionType: "CREATE", actorKind: "ADMIN" }, given = { actionType: "ASSIGN_TO_DRIVER", actorKind: "ADMIN" };
ok("the stops alone say it may move", isRecheckable(job("A", 1), rec, NOW));
ok("the history says a driver started it → locked", startedInHistory([{ actionType: "STARTED", actorKind: "DRIVER" }, given, created]));
ok("arrived → locked", startedInHistory([{ actionType: "ARRIVED", actorKind: "DRIVER" }, given, created]));
ok("only created, assigned and edited → may move", !startedInHistory([{ actionType: "UPDATE", actorKind: "ADMIN" }, given, { actionType: "UNASSIGN", actorKind: "ADMIN" }, given, created]));
ok("the lock record matches no driver → never re-checked", !isRecheckable(job("A", 1), { d: "started", t: NOW - 60 * MIN }, NOW));

console.log("Standing at the pickup without having pressed start");
const door = { lat: 10.7712, lon: 106.6668 };
const fix = (metresNorth: number, ts: string | null | undefined) =>
  ({ latitude: door.lat + metresNorth / 111_195, longitude: door.lon, position_ts: ts });
ok("150 m away, fix 1 min old → stays with them", isAtPickup(fix(150, "2026-10-19 08:59:00.123456+07"), door, NOW));
ok("fix exactly 5 min old → stays", isAtPickup(fix(0, "2026-10-19 08:55:00+07"), door, NOW));
ok("fix 6 min old → proves nothing", !isAtPickup(fix(0, "2026-10-19 08:54:00+07"), door, NOW));
ok("250 m away → not there", !isAtPickup(fix(250, "2026-10-19 08:59:00+07"), door, NOW));
ok("no age, no position, no driver → not there", !isAtPickup(fix(0, undefined), door, NOW) && !isAtPickup(fix(0, null), door, NOW)
  && !isAtPickup({ latitude: null, longitude: null, position_ts: "2026-10-19 08:59:00+07" }, door, NOW) && !isAtPickup(undefined, door, NOW));

console.log("When the job moves");
ok(`${RECHECK_MIN_GAIN_MIN} min sooner → moves, gain ${RECHECK_MIN_GAIN_MIN}`, moveGain("A", 12, "B", 7) === 5);
ok("4 min sooner → stays", moveGain("A", 11, "B", 7) === null);
ok("winner IS the holder → stays", moveGain("A", 30, "A", 0) === null);
ok("winner slower → stays", moveGain("A", 5, "B", 20) === null);

console.log("Going back to a driver it was taken from");
const eta = (...xs: [string, number][]) => xs.map(([id, etaMin]) => ({ id, etaMin }));
const goes = (r: { id: string; etaMin: number }[], o: { past?: string[]; draining?: boolean; leave?: string[] } = {}) =>
  pickMove(r, (x) => x.id, "A", { past: o.past, draining: o.draining, canTake: (id) => !o.leave?.includes(id) })?.winner.id ?? null;
ok(`the bar for a return is ${RECHECK_RETURN_GAIN_MIN} min`, RECHECK_RETURN_GAIN_MIN === 10);
ok("never had it, 5 min sooner → moves", goes(eta(["B", 15], ["A", 20])) === "B");
ok("had it before, 9 min sooner → stays", goes(eta(["B", 11], ["A", 20]), { past: ["B"] }) === null);
ok("had it before, 10 min sooner → goes back", goes(eta(["B", 10], ["A", 20]), { past: ["B"] }) === "B");
ok("had it before and short of the bar, a third driver 6 min sooner → the third", goes(eta(["B", 12], ["C", 14], ["A", 20]), { past: ["B"] }) === "C");
ok("the third is only 4 min sooner → stays", goes(eta(["B", 12], ["C", 16], ["A", 20]), { past: ["B"] }) === null);
ok("holder due at lunch → goes back even 1 min sooner", goes(eta(["B", 19], ["A", 20]), { past: ["B"], draining: true }) === "B");
ok("holder due at lunch and fastest → the best other driver", goes(eta(["A", 5], ["B", 19]), { draining: true }) === "B");
ok("on leave → skipped, next in line taken", goes(eta(["B", 5], ["C", 14], ["A", 20]), { leave: ["B"] }) === "C");
ok("holder is fastest → stays", goes(eta(["A", 5], ["B", 19])) === null);
ok("KQ/VT holder ranked first though slower → stays", goes(eta(["A", 30], ["B", 5])) === null);
ok("holder not in the ranking → stays", goes(eta(["B", 5])) === null);

console.log("Telling the admin group");
const t0 = Date.parse("2026-12-30T14:09:00+07:00");
const K = "F - C - DC100001 Nguyễn Văn Khang", N = "F - C - DC100002 Trần Nghĩa";
const first = { d: "K", t: t0 };
const looked = relooked(first, t0 + 11 * MIN);
ok("looked at and kept → the wait restarts, the real start is remembered", looked.t === t0 + 11 * MIN && looked.s === t0 && relooked(looked, t0 + 22 * MIN).s === t0);
const move1 = afterMove(looked, K, "N", false, t0 + 12 * MIN);
const move2 = afterMove(move1, N, "K", false, t0 + 27 * MIN);
const move3 = afterMove(relooked(move2, t0 + 50 * MIN), K, "N", false, t0 + 60 * MIN);
const say = (r: typeof move1, who: string) => moveAlert(r, 7, who, "X → D001", "sớm hơn 12 phút");
ok("first move → no message", say(move1, N) === null);
ok("second move → one message with every hand-over and its time", !!say(move2, K)?.includes("14:09 Văn Khang → 14:21 Trần Nghĩa → 14:36 Văn Khang"));
ok("it carries the route, the reason and the job link", ["X → D001", "Lần này: sớm hơn 12 phút", "job=7"].every((w) => say(move2, K)!.includes(w)));
ok("third move → no second message", say(move3, N) === null);
ok("both drivers count as having lost it, each once", move3.p?.join() === "K,N");
const lunchMove = afterMove(first, K, "N", true, t0 + 12 * MIN);
ok("lunch hand-over: a move, but not taken from them", lunchMove.p === undefined && lunchMove.h?.length === 1);
ok("a record from before this change still works", afterMove({ d: "K", t: t0, p: ["N"] }, K, "Z", false, t0).p?.join() === "N,K");
ok("survives the trip through Redis", JSON.stringify(JSON.parse(JSON.stringify(move2))) === JSON.stringify(move2));

console.log("Holder measured without the job");
const stop = (jobId: number, status: number, lat: number, completed: string | null = null): TimelineStop =>
  ({ jobId, stopTypeId: 1, stopStatusId: status, latitude: lat, longitude: 106.7, customerName: `c${jobId}`,
     activityCompletedTs: completed, activityArrivedTs: null, activityStartedTs: null,
     planId: null, lastAssignedPlanId: null }) as unknown as TimelineStop;
// Holder finished job 7 at lat 10.90, and the re-checked job 9's pickup (lat 10.70) is next.
const route = [stop(7, 4, 10.9, "2026-10-19 08:30:00"), stop(9, 1, 10.7)];
const withJob = selectReferenceStop(route, null);
const withoutJob = selectReferenceStop(route.filter((s) => s.jobId !== 9), null);
ok("with the job on, the holder is anchored ON its pickup", withJob?.lat === 10.7);
ok("with it off, they are anchored where they really are", withoutJob?.lat === 10.9 && withoutJob?.label === "Available");

console.log("Open jobs");
const s2 = (jobId: number, type: number, status: number, extra: Partial<TimelineStop> = {}) =>
  ({ jobId, stopTypeId: type, stopStatusId: status, deliveryWindows: [], ...extra }) as unknown as TimelineStop;
const at = (from: string) => ({ deliveryWindows: [{ stopId: 0, timeFrom: `${from}:00+07`, timeTo: "" }] });
const TEN_AM = 10 * 60;
const plate = [
  s2(1, 1, 4), s2(1, 2, 1),                    // collected, drop-off open → counts
  s2(2, 1, 4), s2(2, 2, 3),                    // collected, at the drop-off → counts
  s2(3, 1, 4), s2(3, 2, 4),                    // delivered → no
  s2(4, 1, 1), s2(4, 2, 1),                    // assigned, not picked up yet → counts
  s2(5, 1, 2), s2(5, 2, 1),                    // driving to the pickup → counts
  s2(6, 1, 5), s2(6, 2, 1),                    // pickup rejected → no
  s2(7, 1, 1, at("11:00")), s2(7, 2, 1),       // window exactly an hour away → counts
  s2(8, 1, 1, at("11:01")), s2(8, 2, 1),       // window 61 min away → no
  s2(9, 1, 1, { lastAssignedPlanId: 77 } as Partial<TimelineStop>), s2(9, 2, 1), // untouched plan slot → no
  s2(10, 1, 3, { lastAssignedPlanId: 77 } as Partial<TimelineStop>), s2(10, 2, 1), // plan slot under way → counts
  s2(11, 3, 1),                                // delivery-only job, open → counts
];
ok("counts collected, assigned and under-way jobs; not far windows, plan slots, done or rejected", openTasks(plate, TEN_AM) === 7);
ok(`the limit is ${MAX_OPEN_TASKS}`, MAX_OPEN_TASKS === 3);
const load: Record<string, number> = { A: 3, B: 2, C: 4 };
const r1 = withoutFullDrivers(["A", "B", "C"], (x) => load[x]);
ok("drivers at 3 or more are left out", r1.pool.join() === "B" && r1.full.join() === "A,C" && !r1.allFull);
const r2 = withoutFullDrivers(["A", "C"], (x) => load[x]);
ok("everyone full → everyone stays, best of them still wins", r2.pool.join() === "A,C" && r2.allFull);
const r3 = withoutFullDrivers(["A", "C"], (x) => load[x], (x) => x === "A");
ok("re-check: the holder stays even at 3, nobody full can take it", r3.pool.join() === "A" && !r3.allFull);

console.log("Mode");
const modeFor = (v?: string) => {
  if (v === undefined) delete process.env.SMART_RECHECK; else process.env.SMART_RECHECK = v;
  return recheckMode();
};
ok("no setting → live: it moves jobs with nobody asked", modeFor() === "live");
ok('"log" → says what it would move, moves nothing', modeFor("log") === "log");
ok('"off" → does nothing', modeFor("off") === "off");

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
