/**
 * Hand-assign distance warning — src/lib/far-assign.ts.
 * Run: npx tsx scripts/far-assign.test.mts
 */
import assert from "node:assert/strict";
import { farFromPickupKm } from "../src/lib/far-assign";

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

console.log("far-assign: ok");
