// npx tsx scripts/ride-hail.test.mts — the amount an admin types is money, and the
// Lương → "Xe công nghệ" report adds it up.
import assert from "node:assert/strict";
import { parseVnd, rideHailReport } from "../src/lib/ride-hail";

assert.equal(parseVnd("85000"), 85000);
assert.equal(parseVnd("85.000"), 85000);
assert.equal(parseVnd("85,000đ"), 85000);
assert.equal(parseVnd(" 1.250.000 "), 1250000);
for (const bad of ["", "0", "-5000", "85k", "12.5", "abc", "999999999"]) assert.equal(parseVnd(bad), null, bad);

let id = 1;
const trip = (trip_date: string, provider: string, amount_vnd: number, admin_name: string, waybill: string, done = true) => ({
  job_id: id++, trip_date, provider, amount_vnd, admin_name, waybill, pickup_name: "A", dropoff_name: "B",
  completed_at: done ? `${trip_date}T10:00:00Z` : null,
});
const r = rideHailReport([
  trip("2026-10-31", "Be", 15000, "Dương", "1520328722"),               // 1: last month
  trip("2026-11-01", "Grab", 64000, "Linh", "IN-3-AAA"),                // 2
  trip("2026-11-02", "Be", 21000, "Dương", "1520328799"),               // 3
  trip("2026-11-23", "Xanh SM", 20000, "Dương", "Da e gui ma : 01M8X"), // 4
  trip("2026-11-23", "Be", 21000, "Dương", " 1520328722 "),             // 5: code of job 1
  trip("2026-11-29", "Grab", 99000, "Dương", "01m8x", false),           // 6: never completed, code of job 4
  trip("2026-12-01", "Ahamove", 50000, "Linh", "Z"),                    // 7: next month
], "2026-11");
assert.deepEqual(r.lines.map((l) => l.job_id), [6, 5, 4, 3, 2], "only the month, newest first");
assert.deepEqual(r.total, { trips: 4, vnd: 126000 }, "an uncompleted send is listed, not counted");
assert.deepEqual(r.admins.map((a) => [a.name, a.total.vnd]), [["Linh", 64000], ["Dương", 62000]], "biggest spender first");
assert.deepEqual(r.admins[1].by, { Be: { trips: 2, vnd: 42000 }, "Xanh SM": { trips: 1, vnd: 20000 } });
assert.deepEqual(r.providers, ["Grab", "Be", "Xanh SM"], "only providers used that month");
assert.equal(r.providers.reduce((t, p) => t + r.by_provider[p].vnd, 0), r.total.vnd, "columns add up");
assert.deepEqual(Object.fromEntries(r.lines.map((l) => [l.job_id, l.same_waybill.map((o) => o.job_id)])),
  { 6: [4], 5: [1], 4: [6], 3: [], 2: [] }, "a reused waybill is flagged across months and through pasted text");
console.log("ride-hail: ok");
