// Run: npx tsx scripts/vip-lab.test.mts
import assert from "node:assert/strict";
import { assignOrders, departureOnCartrack, findLabTrips, formatLabAlert, judgeLabTrip, labFacts, type LabOrder } from "../src/lib/vip-lab";
import { DIAG_LOCATIONS } from "../src/lib/diag-locations";
import { parseVnTimestamp } from "../src/lib/time";
import type { VipRule } from "../src/lib/vip-sla";
import type { Job } from "../src/lib/types";

const today = "2026-12-14";
const at = (hm: string) => parseVnTimestamp(`${today} ${hm}:00`).getTime();
const D001 = DIAG_LOCATIONS.find((l) => l.name === "D001")!.customer_id;
const VIP = "11111111-2222-3333-4444-555555555555", PSC = "22222222-2222-3333-4444-555555555555";
const rules = (psc: number | null, lab: number | null) => new Map<string, VipRule>([[VIP, {
  customer_id: VIP, customer_name: "46511 - D1 - X - PK VIP", pickup_within_min: null, dropoff_within_min: null,
  psc_leave_within_min: psc, lab_within_min: lab, note: null, updated_by: null, updated_at: null,
}]]);
const stamp = (hm?: string) => (hm ? `${today} ${hm}:00` : null);
function job(id: number, booked: string, collected?: string, dropped?: string, drop: [string, string] = [PSC, "BRA - D026"], extra: object = {}): Job {
  return { job_id: id, job_status_id: dropped ? 5 : 4, scheduled_delivery_ts: `${today} ${booked}:00`, delivery_driver_id: "drv",
    driver: { first_name: "DC1 A", last_name: "" }, stops: [
      { stop_type_id: 1, customer_id: VIP, customer_name: "46511 - D1 - X - PK VIP", activity_completed_ts: stamp(collected), delivery_windows: [] },
      { stop_type_id: 2, customer_id: drop[0], customer_name: drop[1], activity_completed_ts: stamp(dropped), delivery_windows: [] },
    ], ...extra } as unknown as Job;
}
const order = (id: string, reg: string, transferred?: string, arrived?: string, branch = "D026"): LabOrder => ({ id, branch, registered_ms: at(reg),
  samples: [{ id: `${id}-s`, transferred_ms: transferred ? at(transferred) : null, arrived_ms: arrived ? at(arrived) : null }] });
const one = (j: Job, r = rules(30, 100)) => findLabTrips([j], r, today)[0];
const kinds = (j: Job, orders: LabOrder[], now: string, left: string | null = null, ride: number | null = 17, r = rules(30, 100)) =>
  judgeLabTrip(one(j, r), labFacts(orders), left ? at(left) : null, ride, at(now)).map((a) => a.kind);

// Which jobs are followed.
assert.equal(findLabTrips([job(1, "09:00")], rules(null, null), today).length, 0, "no limit set, not followed");
assert.equal(one(job(1, "09:00", "09:30", "09:40")).psc, "D026");
assert.equal(one(job(1, "09:00", "09:30", "09:40")).client_code, "46511");
assert.equal(one(job(1, "09:00", "09:30", "09:40", [D001, "BRA - D001"])).direct, true);
assert.equal(findLabTrips([job(1, "09:00", undefined, "09:40")], rules(30, 100), today).length, 0, "closed without a pickup");
assert.equal(findLabTrips([job(1, "09:00", "09:30")], rules(30, 100), today, () => true).length, 0, "skipped");
assert.equal(one(job(1, "05:30")).requested_ms, at("07:00"), "overnight booking counts from 07:00");

// PSC wait: 30 min from the drop-off, off as soon as the bag left or is at the lab.
{
  const j = job(1, "09:00", "09:30", "09:40"), o = [order("a", "09:45")];
  assert.deepEqual(kinds(j, o, "10:09"), []);
  assert.deepEqual(kinds(j, o, "10:10"), ["psc"]);
  assert.deepEqual(kinds(j, [], "10:10"), ["psc"], "no order registered: still waiting");
  assert.deepEqual(kinds(j, o, "10:12", "10:05"), [], "left");
  assert.deepEqual(kinds(j, [order("a", "09:45", undefined, "10:08")], "10:12"), [], "already at the lab");
  assert.deepEqual(kinds(job(1, "09:00", "09:30", "09:40", [D001, "BRA - D001"]), [], "10:20"), [], "direct trip has no PSC wait");
}
// Warning: at the PSC 17 + 4 min are still needed, so 21 min before the 10:40 deadline.
{
  const j = job(1, "09:00", "09:50", "10:00"), o = [order("a", "10:01")], r = rules(null, 100);
  assert.deepEqual(kinds(j, o, "10:18", null, 17, r), []);
  assert.deepEqual(kinds(j, o, "10:19", null, 17, r), ["lab_soon"]);
  assert.deepEqual(kinds(j, o, "10:19", "10:10", 17, r), [], "on the road: 8 + 4 min left, so the 15-min floor applies");
  assert.deepEqual(kinds(j, o, "10:25", "10:10", 17, r), ["lab_soon"]);
  assert.deepEqual(kinds(j, o, "10:19", null, null, r), [], "ride unknown: only the 15-min floor");
  assert.deepEqual(kinds(j, o, "10:40", null, 17, r), ["lab"]);
  assert.deepEqual(kinds(j, [order("a", "10:01", "10:12", "10:35")], "10:45", null, 17, r), [], "arrived in time");
  assert.deepEqual(kinds(j, [order("a", "10:01", "10:12", "10:44")], "10:50", null, 17, r), ["lab"], "arrived late, just now");
  assert.deepEqual(kinds(j, [order("a", "10:01", "10:12", "10:44")], "11:30", null, 17, r), [], "history, not news");
}
// One sample still missing: the trip is not at the lab.
{
  const f = labFacts([order("a", "10:01", "10:12", "10:35"), order("b", "10:02", "10:12")]);
  assert.equal(f.arrived_ms, null);
  assert.equal(f.transferred_ms, at("10:12"));
  assert.equal(labFacts([]).arrived_ms, null);
}
// Orders go to the trip that brought them.
{
  const trips = findLabTrips([job(1, "08:00", "08:50", "09:00"), job(2, "10:00", "10:50", "11:00"), job(3, "11:30", "12:00")], rules(30, 100), today);
  const m = assignOrders(trips, [order("a", "08:55"), order("b", "09:50"), order("c", "10:55"), order("d", "12:10"), order("e", "09:10", undefined, undefined, "D006"), order("f", "08:10")]);
  assert.deepEqual(m.get(1)?.map((o) => o.id), ["a", "b"]);
  assert.deepEqual(m.get(2)?.map((o) => o.id), ["c", "d"], "a later order belongs to the last trip that dropped");
  assert.equal(m.get(3), undefined);
  // Driver tapped "completed" long after the PSC registered the order.
  assert.deepEqual(assignOrders(findLabTrips([job(3, "08:13", "08:35", "08:41"), job(4, "15:21", "15:43", "17:01")], rules(30, 100), today), [order("g", "15:49")]).get(4)?.map((o) => o.id), ["g"]);
}
// Departure read off the trip that carries the batch.
{
  const run = { job_id: 9, item_tracking_numbers: ["B026261214030000"], stops: [{ stop_type_id: 1, customer_id: PSC, activity_completed_ts: stamp("10:20") }] } as unknown as Job;
  assert.equal(departureOnCartrack(new Set(["B026261214030000"]), PSC, [run]), at("10:20"));
  assert.equal(departureOnCartrack(new Set(["B026261214039999"]), PSC, [run]), null);
  assert.equal(departureOnCartrack(new Set(["B026261214030000"]), VIP, [run]), null, "collected somewhere else");
}
// Texts.
{
  const j = job(1, "09:00", "09:30", "09:40");
  const [a] = judgeLabTrip(one(j), labFacts([order("a", "09:45")]), null, 17, at("10:12"));
  assert.match(formatLabAlert(a, at("10:12")), /^⭐ VIP chờ ở D026 quá 30 phút: đã 32 phút\nPK VIP\nMẫu ở D026 từ 09:40, chưa rời đi\n/);
  const soon = judgeLabTrip(one(j, rules(null, 100)), labFacts([]), null, 17, at("10:25"))[0];
  assert.match(formatLabAlert(soon, at("10:25")), /còn 15 phút, hạn 10:40 \(cam kết 1h40 từ lúc đặt 09:00\)[\s\S]*chưa thấy đơn trên Labcenter/);
}
console.log("vip-lab: all passed");
