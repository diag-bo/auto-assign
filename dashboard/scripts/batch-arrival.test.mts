// Run: npx tsx scripts/batch-arrival.test.mts
import assert from "node:assert/strict";
import { findStuckBatches, type LisBatch } from "../src/lib/batch-arrival";
import type { Job } from "../src/lib/types";

const D001 = "3927b076-3af9-11ed-b939-506b8dbc8dfb";
const now = Date.parse("2026-11-11T10:00:00+07:00");
const job = (id: number, codes: string[], dropAt: string | null, dropId = D001): Job => ({
  job_id: id, item_tracking_numbers: codes, driver: { first_name: "Tài xế" },
  stops: [
    { stop_type_id: 1, customer_id: "branch", activity_completed_ts: "2026-11-11 08:00:00" },
    { stop_type_id: 3, customer_id: dropId, activity_completed_ts: dropAt },
  ],
} as unknown as Job);
const lis = (code: string, status = "transferred", transferred = "2026-11-11T01:00:00Z", dst = "001"): LisBatch =>
  ({ batch_code: code, status, source_location: code.slice(1, 4), destination_location: dst, total_sample: 3, transferred_at: transferred });

const A = "B038261111080000", B = "B038261111081000", C = "B005261111082000", D = "B011261101041618", E = "B014261111083000";
const rows = findStuckBatches(
  [job(1, [A], "2026-11-11 09:00:00"),      // 60 min ago → stuck
   job(2, [B], "2026-11-11 09:45:00"),      // 15 min ago → inside grace
   job(3, [C], null),                        // not delivered yet
   job(4, [E], "2026-11-11 09:00:00", "x")], // delivered somewhere else
  [lis(A), lis(B), lis(C), lis(E), lis(D, "transferred", "2026-11-01T04:16:00Z"), lis("B038261111090000", "completed")],
  [], now);
assert.deepEqual(rows.map((r) => r.code), [A], "grace, undelivered, elsewhere, completed and no-Cartrack-trip are left out");
assert.equal(rows[0].job_id, 1);
assert.equal(rows[0].branch, "D038");

// Yesterday's delivery is gone from today's timeline but stays listed while Labcenter still has it open.
const carried = findStuckBatches([], [lis(A)], rows, now + 86_400_000);
assert.deepEqual(carried.map((r) => [r.code, r.delivered_at]), [[A, "2026-11-11 09:00:00"]]);
// …and leaves once Labcenter completes it.
assert.deepEqual(findStuckBatches([], [], rows, now + 86_400_000), []);
// "Đã xử lý" survives later checks, from today's timeline and carried past midnight…
const marked = [{ ...rows[0], resolved: { by: "Admin", at: "2026-11-11 10:05:00" } }];
for (const [jobs, at] of [[[job(1, [A], "2026-11-11 09:00:00")], now], [[], now + 86_400_000]] as [Job[], number][]) {
  assert.deepEqual(findStuckBatches(jobs, [lis(A)], marked, at).map((r) => r.resolved?.by), ["Admin"]);
}
// …applies to that batch only, and an unmarked row carries no field.
assert.equal("resolved" in carried[0], false);
assert.deepEqual(findStuckBatches([job(2, [B], "2026-11-11 09:00:00")], [lis(A), lis(B)], marked, now).map((r) => [r.code, !!r.resolved]), [[A, true], [B, false]]);
// "arrived" and "completed" both mean done: no alarm, even long after the drop-off.
for (const status of ["arrived", "completed"]) {
  assert.deepEqual(findStuckBatches([job(1, [A], "2026-11-11 09:00:00")], [lis(A, status, "2026-11-01T04:16:00Z")], rows, now), [], status);
}
// Not headed to D001 in Labcenter → never listed.
assert.deepEqual(findStuckBatches([job(1, [A], "2026-11-11 09:00:00")], [lis(A, "transferred", "2026-11-11T01:00:00Z", "007")], [], now), []);

// Grab: the D001 drop-off is completed at hand-over, so the clock is the ETA (hand-over +
// 4 min per straight-line km, pickup → D001) and the row waits 1 hour past it.
const GRAB = "6437bace-6578-11f1-9378-fa163ee8d8ac";
const grabJob = (id: number, code: string, handover: string, coords = true): Job => ({
  job_id: id, item_tracking_numbers: [code], delivery_driver_id: GRAB,
  driver: { delivery_driver_id: GRAB, first_name: "Proxy 3PL Express (Grab) Driver" },
  stops: [
    { stop_type_id: 1, customer_id: "branch", activity_completed_ts: handover, ...(coords ? { latitude: 10.80, longitude: 106.70 } : {}) },
    { stop_type_id: 2, customer_id: D001, activity_completed_ts: handover, ...(coords ? { latitude: 10.80 + 9.5 / 111.2, longitude: 106.70 } : {}) },
  ],
} as unknown as Job);
// ~9.5 km → 10 km → 40 min: hand-over 08:00, ETA 08:40, listed from 09:40.
const g = (t: string, coords = true) => findStuckBatches([grabJob(5, A, "2026-11-11 08:00:00", coords)], [lis(A)], [], Date.parse(`2026-11-11T${t}+07:00`));
assert.deepEqual(g("09:00:00"), [], "30 min after hand-over is not late for Grab");
assert.deepEqual(g("09:39:00"), [], "59 min past ETA");
const late = g("09:40:00");
assert.deepEqual(late.map((r) => [r.code, r.eta_at]), [[A, "2026-11-11 08:40:00"]]);
// No coordinates: the ETA is the hand-over itself, so 1 hour after it.
assert.deepEqual(g("08:59:00", false), []);
assert.equal(g("09:00:00", false)[0]?.eta_at, "2026-11-11 08:00:00");
// Carried past midnight with its ETA, and still judged by it.
assert.equal(findStuckBatches([], [lis(A)], late, now + 86_400_000)[0].eta_at, "2026-11-11 08:40:00");
// A Diag driver's trip keeps the 30-minute rule and carries no ETA.
assert.equal(rows[0].eta_at, undefined);
console.log("batch-arrival ok");
