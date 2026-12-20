/**
 * The branch's wait for its driver (lib/psc-wait.ts), offline.
 *
 *   npx tsx scripts/psc-wait.test.mts
 */
import type { TimelineRoute, TimelineStop } from "../src/lib/types";
const { pscWaits, rideMins, WAIT_STOP_MINS } = await import("../src/lib/psc-wait");

let failed = 0;
function ok(label: string, cond: boolean, detail?: string) {
  if (cond) return console.log(`  ok   ${label}`);
  failed++;
  console.log(`  FAIL ${label}${detail ? `\n       ${detail}` : ""}`);
}
const eq = (label: string, got: unknown, want: unknown) =>
  ok(label, JSON.stringify(got) === JSON.stringify(want), `got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`);

let id = 0;
/** One stop. `lat` in hundredths of a degree north of 10.7 (0.01° ≈ 1.11 km). */
function stop(jobId: number, type: number, name: string, cust: string, lat: number, extra: Partial<TimelineStop> = {}): TimelineStop {
  return {
    stopId: ++id, jobId, stopTypeId: type, stopStatusId: 1, customerId: cust, customerName: name,
    jobStatusId: 4, latitude: 10.7 + lat / 100, longitude: 106.7, jobLabels: [], referenceNumber: `R${jobId}`,
    activityCompletedTs: null, activityArrivedTs: null, activityStartedTs: null,
    ...extra,
  } as TimelineStop;
}
const route = (...stops: TimelineStop[]): TimelineRoute => ({ routeId: "driver_d1", orderedStops: stops });
const done = (ts: string) => ({ stopStatusId: 4, activityArrivedTs: ts, activityCompletedTs: ts });

console.log("\nwhere the driver is and what is ahead");
{
  const r = route(
    stop(1, 1, "50873452 - D3 - PK An Khang", "c1", 0, done("2026-12-09 10:05:00")),
    stop(2, 1, "1234 - Q1 - PK X", "c2", 1),
    stop(3, 1, "BRA - D010", "b10", 2),         // the branch's run
    stop(1, 2, "BRA - D001", "lab", 5),
  );
  const w = pscWaits([r]).get(3)!;
  eq("from = the last stop reached", w.from, { name: "50873452 - D3 - PK An Khang", ts: "2026-12-09 10:05:00", left: true });
  eq("one stop ahead", [w.aheadCount, w.ahead], [1, ["1234 - Q1 - PK X"]]);
  // two hops of ~1.11 km off our own history curve, plus one stop worked.
  ok("minutes = two hops + one stop", w.mins === Math.round(2 * rideMins(1.112) + WAIT_STOP_MINS), `got ${w.mins} want ~${2 * rideMins(1.112) + WAIT_STOP_MINS}`);
  ok("a client pickup gets no wait", !pscWaits([r]).has(2));
}

console.log("\nedge cases");
{
  const arrived = route(stop(3, 1, "BRA - D010", "b10", 0, { activityArrivedTs: "2026-12-09 10:30:00", stopStatusId: 3 }));
  eq("driver at the branch → here", pscWaits([arrived]).get(3), { here: true, ahead: [], aheadCount: 0, hereSince: "2026-12-09 10:30:00" });

  const fresh = route(stop(9, 1, "PK Y", "c9", 0), stop(3, 1, "BRA - D010", "b10", 1));
  const w = pscWaits([fresh]).get(3)!;
  ok("no stop reached today → no from, no minutes", !w.from && w.mins == null && w.aheadCount === 1);

  const standing = route(stop(1, 1, "PK A", "c1", 0, { activityArrivedTs: "2026-12-09 10:00:00", stopStatusId: 3 }), stop(3, 1, "BRA - D010", "b10", 1));
  const s = pscWaits([standing]).get(3)!;
  ok("still at a stop → left=false, its own work counted", s.from?.left === false && s.mins === Math.round(rideMins(1.112) + WAIT_STOP_MINS), `got ${JSON.stringify(s)}`);

  const twice = route(
    stop(1, 1, "PK A", "c1", 0, done("2026-12-09 09:00:00")),
    stop(4, 1, "PK B", "c2", 1), stop(5, 1, "PK B", "c2", 1),
    stop(3, 1, "BRA - D010", "b10", 2),
  );
  eq("two jobs at one clinic are one visit", pscWaits([twice]).get(3)!.aheadCount, 1);

  const resequenced = route(
    stop(1, 1, "PK A", "c1", 0, done("2026-12-09 09:00:00")),
    stop(3, 1, "BRA - D010", "b10", 1),
    stop(6, 1, "PK Z", "c6", 3, done("2026-12-09 09:40:00")),
  );
  eq("from = most recent, not last in planned order", pscWaits([resequenced]).get(3)!.from?.name, "PK Z");

  const collected = route(stop(3, 1, "BRA - D010", "b10", 0, done("2026-12-09 10:00:00")));
  ok("collected → no wait", !pscWaits([collected]).has(3));

  const proxy = { routeId: "driver_proxy", orderedStops: [stop(3, 1, "BRA - D010", "b10", 0)] };
  ok("a skipped driver (proxy) gives no wait", !pscWaits([proxy], (d) => d === "proxy").has(3));
}

console.log("\nride minutes follow our history");
eq("the measured medians", [0.6, 1.9, 4, 7.35, 12.5].map((k) => Math.round(rideMins(k) * 10) / 10), [5, 10.8, 20.5, 31.1, 43.5]);
ok("in between is in between", rideMins(3) > 10.8 && rideMins(3) < 20.5);
ok("past the last point keeps climbing", rideMins(20) > 43.5);

console.log("\nmerged stops (several jobs at one place)");
{
  // Two clinic jobs merged at PK A: one finished, the other still being worked.
  const r = route(
    stop(1, 1, "PK A", "c1", 0, done("2026-12-09 10:00:00")),
    stop(2, 1, "PK A", "c1", 0),
    stop(7, 1, "PK B", "c7", 1),
    stop(3, 1, "BRA - D010", "b10", 2),
  );
  const w = pscWaits([r]).get(3)!;
  ok("still at the merged clinic → left=false", w.from?.left === false, JSON.stringify(w.from));
  eq("the clinic's other job is not a stop ahead", w.ahead, ["PK B"]);

  // Two requests from the same branch merged into one stop.
  const two = route(
    stop(1, 1, "PK A", "c1", 0, done("2026-12-09 10:00:00")),
    stop(3, 1, "BRA - D010", "b10", 1),
    stop(4, 1, "BRA - D010", "b10", 1),
  );
  const a = pscWaits([two]).get(3)!, b = pscWaits([two]).get(4)!;
  ok("both requests get the same wait", JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  eq("the branch is not ahead of itself", b.aheadCount, 0);

  // Driver finished a drop-off at the branch; the branch's pickup is merged into it.
  const atBranch = route(
    stop(8, 2, "BRA - D010", "b10", 0, done("2026-12-09 10:10:00")),
    stop(3, 1, "BRA - D010", "b10", 0),
  );
  eq("merged with a stop just done at the branch → here", pscWaits([atBranch]).get(3), { here: true, ahead: [], aheadCount: 0, hereSince: "2026-12-09 10:10:00" });

  // D006, 2026-12-20: the 08:37 run collected at 09:12 and the driver rode off to D001;
  // the branch asked again at 09:28. That trip must not read "at the branch since 09:12".
  const d006 = (order: "after" | "before") => {
    const p1 = stop(10, 1, "BRA - D006", "b6", 0, { ...done("2026-12-20 09:12:00"), referenceNumber: "D006→D001_08:37" });
    const d1 = stop(10, 2, "BRA - D001", "lab", 5);
    const p2 = stop(11, 1, "BRA - D006", "b6", 0, { referenceNumber: "D006→D001_09:28" });
    const d2 = stop(11, 2, "BRA - D001", "lab", 5);
    return route(...(order === "after" ? [p1, d1, p2, d2] : [p1, p2, d1, d2]));
  };
  for (const order of ["after", "before"] as const) {
    const w = pscWaits([d006(order)]).get(11)!;
    ok(`requested after the driver left → not here (${order})`, !w.here && w.returning === true, JSON.stringify(w));
    eq(`the earlier run's drop-off is ahead (${order})`, w.ahead, ["BRA - D001"]);
    ok(`minutes = there and back (${order})`, w.mins === Math.round(2 * rideMins(5.56) + WAIT_STOP_MINS), `got ${w.mins}`);
  }
  // Same two trips, but the second asked for BEFORE the first was collected: one visit.
  const sameVisit = route(
    stop(10, 1, "BRA - D006", "b6", 0, { ...done("2026-12-20 09:12:00"), referenceNumber: "D006→D001_08:37" }),
    stop(11, 1, "BRA - D006", "b6", 0, { referenceNumber: "D006→D001_09:05" }),
  );
  eq("requested before the pickup was done → still here", pscWaits([sameVisit]).get(11), { here: true, ahead: [], aheadCount: 0, hereSince: "2026-12-20 09:12:00" });
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
if (failed) process.exit(1);

// ── driverLast: the just-booked card's "last finished stop" ──
{
  const { driverLast } = await import("../src/lib/psc-wait.ts");
  const st = (name: string, completed: string | null, arrived: string | null = null, status = completed ? 4 : 1) =>
    ({ customer_id: name, customer_name: name, stop_status_id: status, activity_arrived_ts: arrived, activity_completed_ts: completed });
  // Idle: everything done — last completed stop, nothing pending.
  const idle = driverLast([
    { job_status_id: 5, reference_number: "x", stops: [st("BRA - D010", "2026-12-11 13:10:00"), st("BRA - D001", "2026-12-11 14:02:00")] },
    { job_status_id: 5, reference_number: "y", stops: [st("Clinic A", "2026-12-11 11:00:00"), st("BRA - D001", "2026-12-11 11:40:00")] },
  ]);
  if (idle.pending !== 0 || idle.at?.name !== "BRA - D001" || idle.at.ts !== "2026-12-11 14:02:00" || !idle.at.left) throw new Error("idle: " + JSON.stringify(idle));
  // Busy: standing at a clinic (arrived, not done), one more place ahead.
  const busy = driverLast([
    { job_status_id: 4, reference_number: "z", stops: [st("Clinic B", null, "2026-12-11 16:50:00", 2), st("BRA - D001", null)] },
    { job_status_id: 5, reference_number: "w", stops: [st("BRA - D010", "2026-12-11 16:20:00")] },
  ]);
  if (busy.at?.name !== "Clinic B" || busy.at.left || busy.pending !== 1) throw new Error("busy: " + JSON.stringify(busy));
  // Nothing today.
  const none = driverLast([]);
  if (none.at || none.pending !== 0) throw new Error("none: " + JSON.stringify(none));
  console.log("driverLast ok");
}
