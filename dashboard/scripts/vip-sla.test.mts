// Run: npx tsx scripts/vip-sla.test.mts
import assert from "node:assert/strict";
import { computeVipBreaches, formatVipAlert, parseLimit, type VipRule } from "../src/lib/vip-sla";
import { parseVnTimestamp } from "../src/lib/time";

const today = "2026-12-14";
const at = (hm: string) => parseVnTimestamp(`${today} ${hm}:00`).getTime();
const VIP = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-2222-3333-4444-555555555555";
const rule = (p: number | null, d: number | null): Map<string, VipRule> => new Map([[VIP, {
  customer_id: VIP, customer_name: "PK VIP", pickup_within_min: p, dropoff_within_min: d,
  note: null, updated_by: null, updated_at: null,
}]]);

type StopIn = { arrived?: string; completed?: string; status?: number; window?: string };
function job(id: number, status: number, booked: string, pickup: StopIn = {}, dropoff: StopIn = {}, customer = VIP) {
  const stamp = (hm?: string) => (hm ? `${today} ${hm}:00` : null);
  return {
    job_id: id, job_status_id: status, scheduled_delivery_ts: `${today} ${booked}:00`,
    delivery_driver_id: status === 2 ? null : "drv-1",
    driver: status === 2 ? null : { first_name: "DC1 - Nguyễn Văn A", last_name: "" },
    stops: [
      { stop_type_id: 1, customer_id: customer, customer_name: "12 - Q1 - PK VIP", stop_status_id: pickup.status ?? 1,
        activity_arrived_ts: stamp(pickup.arrived), activity_completed_ts: stamp(pickup.completed),
        delivery_windows: pickup.window ? [{ time_from: `${pickup.window}:00+07:00`, time_to: null }] : [] },
      { stop_type_id: 2, customer_id: "lab", customer_name: "BRA - D001", stop_status_id: dropoff.status ?? 1,
        activity_arrived_ts: stamp(dropoff.arrived), activity_completed_ts: stamp(dropoff.completed), delivery_windows: [] },
    ],
  };
}

// Limits: blank → null, out of range → undefined.
assert.equal(parseLimit(""), null);
assert.equal(parseLimit("30"), 30);
assert.equal(parseLimit(4), undefined);
assert.equal(parseLimit(721), undefined);
assert.equal(parseLimit(12.5), undefined);

// Pickup: booked 09:00, 30 min → due 09:30.
{
  const j = job(1, 4, "09:00");
  assert.equal(computeVipBreaches([j], rule(30, null), today, at("09:29")).length, 0, "not yet due");
  const [b] = computeVipBreaches([j], rule(30, null), today, at("09:42"));
  assert.equal(b.kind, "pickup");
  assert.equal(b.minutes_over, 12);
  assert.equal(b.start_ref, "đặt 09:00");
  assert.equal(b.arrived_ms, null);
  assert.equal(b.driver_name, "DC1 - Nguyễn Văn A");
}
// Unassigned jobs count too.
{
  const [b] = computeVipBreaches([job(2, 2, "09:00")], rule(30, null), today, at("09:31"));
  assert.equal(b.driver_id, null);
}
// Another client: nothing.
assert.equal(computeVipBreaches([job(3, 4, "09:00", {}, {}, OTHER)], rule(30, null), today, at("12:00")).length, 0);
// Arrived in time → nothing, even if completion came later.
assert.equal(computeVipBreaches([job(4, 4, "09:00", { arrived: "09:25", completed: "09:40" })], rule(30, null), today, at("09:45")).length, 0);
// Arrived late, between two cycles → posted as a late arrival; 15 min later it is history.
{
  const j = job(5, 4, "09:00", { arrived: "09:33" });
  const [b] = computeVipBreaches([j], rule(30, null), today, at("09:35"));
  assert.equal(b.minutes_over, 3);
  assert.equal(b.arrived_ms, at("09:33"));
  assert.equal(computeVipBreaches([j], rule(30, null), today, at("09:49")).length, 0);
}
// Overnight booking: the clock starts at 07:00.
{
  const [b] = computeVipBreaches([job(6, 4, "05:30")], rule(30, null), today, at("07:31"));
  assert.equal(b.start_ref, "tính từ 07:00");
  assert.equal(computeVipBreaches([job(6, 4, "05:30")], rule(30, null), today, at("07:20")).length, 0);
}
// Window: clock from the window start, not the booking.
{
  const j = job(7, 4, "06:00", { window: "10:00" });
  assert.equal(computeVipBreaches([j], rule(30, null), today, at("10:20")).length, 0);
  const [b] = computeVipBreaches([j], rule(30, null), today, at("10:31"));
  assert.equal(b.start_ref, "hẹn 10:00");
}
// A rejected pickup stop is not late.
assert.equal(computeVipBreaches([job(8, 4, "09:00", { status: 5 })], rule(30, null), today, at("11:00")).length, 0);

// Drop-off: collected 10:00, 45 min → due 10:45. Separate from a late pickup.
{
  const j = job(9, 4, "09:00", { arrived: "09:50", completed: "10:00", status: 4 });
  assert.equal(computeVipBreaches([j], rule(null, 45), today, at("10:44")).length, 0);
  const [b] = computeVipBreaches([j], rule(null, 45), today, at("10:50"));
  assert.equal(b.kind, "dropoff");
  assert.equal(b.start_ref, "lấy mẫu 10:00");
  assert.equal(b.minutes_over, 5);
  // Both rules: the late pickup arrived long ago (history), the drop-off is late now.
  const both = computeVipBreaches([j], rule(30, 45), today, at("10:50"));
  assert.deepEqual(both.map((x) => x.kind), ["dropoff"]);
}
// Drop-off not started until collected.
assert.equal(computeVipBreaches([job(10, 4, "09:00", { arrived: "09:10" })], rule(null, 10), today, at("12:00")).length, 0);
// Drop-off reached late, just now (job completed, status 5).
{
  const j = job(11, 5, "09:00", { arrived: "09:10", completed: "09:15", status: 4 }, { arrived: "10:20", completed: "10:22", status: 4 });
  const [b] = computeVipBreaches([j], rule(null, 60), today, at("10:25"));
  assert.equal(b.minutes_over, 5);
  assert.equal(computeVipBreaches([j], rule(null, 60), today, at("10:40")).length, 0, "older than the lookback");
}
// The same job twice in the lists counts once; skip() drops a job.
{
  const j = job(12, 4, "09:00");
  assert.equal(computeVipBreaches([j, { ...j }], rule(30, null), today, at("10:00")).length, 1);
  assert.equal(computeVipBreaches([j], rule(30, null), today, at("10:00"), () => true).length, 0);
}

// Text.
{
  const [late] = computeVipBreaches([job(13, 4, "09:00")], rule(30, null), today, at("10:45"));
  const t = formatVipAlert(late, "Tài xế Nguyễn Văn A", "Lần cuối: 10:30 hoàn thành giao D001");
  assert.match(t, /^⭐ VIP trễ lấy mẫu ~1h15 \(cam kết 30 phút từ lúc đặt 09:00, hạn 09:30\)/);
  assert.match(t, /PK VIP/);
  assert.match(t, /Lần cuối/);
  assert.match(t, /job=13$/);
  const d = computeVipBreaches([job(14, 5, "09:00", { completed: "09:15", status: 4 }, { arrived: "10:20", status: 4 })], rule(null, 60), today, at("10:21"))[0];
  const td = formatVipAlert(d, "Tài xế A", "Lần cuối: x");
  assert.match(td, /^⭐ VIP giao mẫu trễ 5 phút: tới lúc 10:20 \(cam kết 60 phút từ lúc lấy mẫu 09:15\)/);
  assert.match(td, /PK VIP → D001/);
  assert.doesNotMatch(td, /Lần cuối/, "an arrival already says where the driver is");
}
console.log("vip-sla: all passed");
