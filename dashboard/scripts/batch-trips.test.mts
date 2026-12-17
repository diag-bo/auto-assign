/**
 * Batch → chuyến replay, offline. See src/lib/batch-trips.ts.
 * Run: npx tsx scripts/batch-trips.test.mts
 */
import assert from "node:assert/strict";
import { batchTripDecision, isBatchTripPsc, replayDay, summarize, type RouteRef } from "../src/lib/batch-trips";
import type { Job } from "../src/lib/types";

const routes: RouteRef[] = [
  { psc_pickup: "BRA - D006", dropoff_location: "BRA - D001", pickup: "P6", dropoff: "P1", no_request: false },
  { psc_pickup: "BRA - D046", dropoff_location: "BRA - D001", pickup: "P46", dropoff: "P1", no_request: true },
  { psc_pickup: "BRA - D021", dropoff_location: "3PL - D021 - TLT", pickup: "P21", dropoff: "TLT", no_request: false },
];
const D = "2026-12-08";
// LIS times are UTC: 02:00Z = 09:00 VN.
const b = (code: string, utc: string, extra = {}) => ({ batch_code: code, status: "completed", total_sample: 3, created_at: `${D}T${utc}:00.000Z`, ...extra });
const job = (id: number, ref: string, arrived: string, done: string, codes: string[]): Job => ({
  job_id: id, reference_number: ref, labels: ["🛵 Vận chuyển mẫu PSC"], item_tracking_numbers: codes, scheduled_delivery_ts: `${D} 08:00:00`,
  stops: [
    { stop_type_id: 1, customer_id: "P6", activity_arrived_ts: `${D} ${arrived}:00`, activity_completed_ts: `${D} ${done}:00` },
    { stop_type_id: 2, customer_id: "P1" },
  ],
} as Job);

const day = replayDay(D, [
  b("B006261208090000", "02:00"),                      // 09:00 → engine books 09:03
  b("B006261208091000", "02:10"),                      // 09:10, trip not collected yet → rides
  b("B006261208110000", "04:00"),                      // 11:00 after 09:40 pickup → books 11:03
  b("B006261208111500", "04:15", { status: "cancelled" }), // dropped
  b("B046261208090000", "02:00"),                      // via-only point → skip
  b("B021261208090000", "02:00"),                      // 3PL → skip
  b("B199261208090000", "02:00"),                      // HBC → skip
], [
  job(1, "D006→D001_09:20", "09:35", "09:40", ["B006261208090000", "B006261208091000"]),
  job(2, "D006→D001_10:50", "11:20", "11:25", ["B006261208110000"]),   // PSC tapped before the batch existed
  job(3, "D006→D001_15:00", "15:20", "15:25", []),                     // no batch scanned
], routes);

const by = Object.fromEntries(day.rows.map((r) => [r.code, r]));
assert.equal(day.rows.length, 6, "cancelled batch dropped");
assert.equal(by.B006261208090000.verdict, "book");
assert.equal(by.B006261208090000.engine_at, `${D} 09:03:00`);
assert.equal(by.B006261208090000.earlier_min, 17, "PSC tapped 09:20, engine 09:03");
assert.equal(by.B006261208091000.verdict, "ride");
assert.equal(by.B006261208110000.verdict, "book");
assert.equal(by.B006261208110000.earlier_min, -13, "PSC tapped 10:50, before the batch");
assert.equal(by.B046261208090000.verdict, "skip");
assert.equal(by.B021261208090000.skip, "PSC tỉnh (3PL)");
assert.equal(by.B199261208090000.verdict, "skip");
assert.equal(day.no_batch_trips.length, 1);
assert.equal(day.psc_trips, 3);

const s = summarize([day]);
assert.equal(s.engine_trips, 2);
assert.equal(s.rides, 1);
assert.equal(s.later_count, 1);
assert.equal(s.median_earlier, 2);

// ── Live booking decision (pilot) ──
const r6 = routes[0];
const live = (code: string, utc: string, status = "transferred") => ({ batch_code: code, status, created_at: `${D}T${utc}:00.000Z` });
const tj = (id: number, pickupStatus: number, done: string | null, codes: string[]): Job => ({
  job_id: id, job_status_id: 4, item_tracking_numbers: codes,
  stops: [
    { stop_type_id: 1, customer_id: "P6", stop_status_id: pickupStatus, activity_completed_ts: done ? `${D} ${done}:00` : null },
    { stop_type_id: 2, customer_id: "P1", stop_status_id: 1 },
  ],
} as Job);
// No batch → nothing.
assert.deepEqual(batchTripDecision(r6, [], []), { book: false, pending: [], reason: "none" });
// A new batch, no trip → book.
assert.equal(batchTripDecision(r6, [live("B006261208090000", "02:00")], []).book, true);
// A trip already waiting for its pickup → the batch rides it.
const ride = batchTripDecision(r6, [live("B006261208090000", "02:00")], [tj(9, 1, null, [])]);
assert.equal(ride.book, false); assert.equal(ride.book === false && ride.reason, "open");
// Collected and scanned → nothing pending.
assert.equal(batchTripDecision(r6, [live("B006261208090000", "02:00", "transferred")], [tj(9, 4, "09:30", ["B006261208090000"])]).pending.length, 0);
// Made before the last pickup but never scanned → assumed taken, no phantom trip.
assert.equal(batchTripDecision(r6, [live("B006261208090000", "02:00")], [tj(9, 4, "09:30", [])]).book, false);
// Made before the last pickup but TRANSFERRED after it → book.
assert.equal(batchTripDecision(r6, [{ ...live("B006261208090000", "02:00"), transferred_at: `${D}T03:00:00.000Z` }], [tj(9, 4, "09:30", [])]).book, true);
// Made after the last pickup → book the next trip.
assert.equal(batchTripDecision(r6, [live("B006261208100000", "03:00")], [tj(9, 4, "09:30", [])]).book, true);
// Only created, not yet transferred → wait.
assert.equal(batchTripDecision(r6, [live("B006261208100000", "03:00", "created")], [tj(9, 4, "09:30", [])]).book, false);
// Cancelled / completed batches never book.
assert.equal(batchTripDecision(r6, [live("B006261208100000", "03:00", "cancelled"), live("B006261208100100", "03:01", "completed")], []).book, false);
// A cancelled trip is no trip.
assert.equal(batchTripDecision(r6, [live("B006261208100000", "03:00")], [{ ...tj(9, 1, null, []), job_status_id: 7 }]).book, true);
// Pilot list.
assert.equal(isBatchTripPsc("BRA - D015"), true);
assert.equal(isBatchTripPsc("BRA - D006"), false);
console.log("batch-trips: ok");
