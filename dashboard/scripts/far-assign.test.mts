/**
 * Hand-assign distance warning — src/lib/far-assign.ts.
 * Run: npx tsx scripts/far-assign.test.mts
 */
import assert from "node:assert/strict";
import { farFromPickupKm, kmFromFix, todayHours } from "../src/lib/far-assign";

const now = Date.parse("2026-12-03T10:00:00+07:00");
const d001 = { latitude: 10.7712, longitude: 106.6668 }; // Cao Thắng, Q10
const fresh = "2026-12-03 09:50:00.123456+07";

// Next door: no warning.
assert.equal(farFromPickupKm({ latitude: 10.7720, longitude: 106.6670, positionUpdatedTs: fresh }, d001, now), null);
// Thủ Đức (~13 km): under the 20 km line, no warning.
assert.equal(farFromPickupKm({ latitude: 10.8500, longitude: 106.7700, positionUpdatedTs: fresh }, d001, now), null);
// Biên Hòa (~28 km): warned, rounded to 0.1 km.
const km = farFromPickupKm({ latitude: 10.9574, longitude: 106.8427, positionUpdatedTs: fresh }, d001, now);
assert.ok(km != null && km > 20 && km < 35 && Math.round(km * 10) === km * 10, String(km));
// Same place, stale or missing fix: no warning.
assert.equal(farFromPickupKm({ latitude: 10.9574, longitude: 106.8427, positionUpdatedTs: "2026-12-03 09:00:00+07" }, d001, now), null);
assert.equal(farFromPickupKm({ latitude: 10.9574, longitude: 106.8427, positionUpdatedTs: null }, d001, now), null);
// No pickup coords or no driver: no warning.
assert.equal(farFromPickupKm({ latitude: 10.9574, longitude: 106.8427, positionUpdatedTs: fresh }, { latitude: null, longitude: null }, now), null);
assert.equal(farFromPickupKm(undefined, d001, now), null);

// The picker's plain distance: shown under the line too, null without a fresh fix.
assert.equal(kmFromFix({ latitude: 10.8500, longitude: 106.7700, positionUpdatedTs: fresh }, d001, now) != null, true);
assert.equal(kmFromFix({ latitude: 10.85, longitude: 106.77, positionUpdatedTs: null }, d001, now), null);

// Lịch ca hours.
const w = (start_time: string, end_time: string) => ({ day_type: "working" as const, start_time, end_time });
assert.equal(todayHours([], 600), null);
assert.deepEqual(todayHours([w("06:00:00", "14:00:00")], 600), { text: "06:00–14:00", on: true });
assert.deepEqual(todayHours([w("06:00:00", "14:00:00")], 14 * 60), { text: "06:00–14:00", on: false }); // end is exclusive
assert.deepEqual(todayHours([w("06:00:00", "10:00:00"), w("17:00:00", "21:00:00")], 18 * 60), { text: "06:00–10:00, 17:00–21:00", on: true });
assert.deepEqual(todayHours([w("22:00:00", "06:00:00")], 60), { text: "22:00–06:00", on: true }); // past midnight
assert.deepEqual(todayHours([{ day_type: "off", start_time: null, end_time: null }], 600), { text: "Nghỉ", on: false });
assert.deepEqual(todayHours([{ day_type: "holiday", start_time: null, end_time: null }], 600), { text: "Nghỉ lễ", on: false });

console.log("far-assign: ok");
