/**
 * Tiền gửi xe: what a visit is, and when a line is refused. The database half
 * (final submissions, approval) is parking-fee.test.sql.
 * Run: npx tsx scripts/parking-fee.test.mts
 */
import assert from "node:assert/strict";
import { toPlaces, visitsFromJobs, claimedTimes, lineProblem, badLines, shortName, openPayMonths } from "../src/lib/parking-fee";

const places = toPlaces([
  { customer_id: "nd", customer_name: "SENDOUT8 - D5 - VVKiet - BV Nhiệt Đới", address_line_1: "(Cutoff 13h00 thứ 6) 764 Võ Văn Kiệt", parking_fee_vnd: 6000 },
  { customer_id: "tm", customer_name: "NDTP - BChanh - DK3 - BV Truyền Máu Huyết Học", address_line_1: "1 Đ. DK3", parking_fee_vnd: 5000 },
]);
assert.equal(places.find((p) => p.id === "nd")!.address, "764 Võ Văn Kiệt");
assert.equal(shortName("53407684 - D8 - ADLan - Bệnh Viện Phục Hồi Chức Năng - Điều Trị Bệnh Nghề Nghiệp"),
  "Bệnh Viện Phục Hồi Chức Năng - Điều Trị Bệnh Nghề Nghiệp");

// Today, from stops in the order WORKED: the day's first stop counts, a second stop
// there in a row is the same parking, chấm-công and unfinished stops are not visits.
const stop = (customer_id: string, done: string | null) => ({ customer_id, activity_arrived_ts: null, activity_completed_ts: done && `2026-11-28 ${done}:00` });
const job = (...stops: ReturnType<typeof stop>[]) => ({ reference_number: "x", labels: [] as string[], stops });
const visits = visitsFromJobs([
  job(stop("nd", "08:05"), stop("lab", "09:00")),
  job(stop("nd", "08:00"), stop("lab", "09:01")),
  job(stop("nd", "10:00"), stop("lab", null)),
  { ...job(stop("tm", "09:30")), labels: ["check_in"] },
]);
assert.deepEqual(visits.get("nd"), ["2026-11-28T08:00:00+07:00", "2026-11-28T10:00:00+07:00"]);
assert.equal(visits.get("lab")!.length, 1);
assert.equal(visits.has("tm"), false);

// 3 visits: three submissions of 1, and nothing left for a 4th. A rejected one gives its visit back.
const claim = (status: "pending" | "approved" | "rejected") => ({ status, lines: [{ place_id: "nd", name: "", fee_vnd: 6000, amount_vnd: 6000, times: 1, claimed_vnd: 6000 }] });
const left = (...d: ReturnType<typeof claim>[]) => 3 - (claimedTimes(d).get("nd") ?? 0);
assert.equal(lineProblem(6000, 1, 6000, left(claim("approved"), claim("pending"))), null);
assert.ok(lineProblem(6000, 1, 6000, left(claim("approved"), claim("approved"), claim("pending"))));
assert.equal(lineProblem(6000, 1, 6000, left(claim("approved"), claim("approved"), claim("rejected"))), null);
assert.equal(lineProblem(4000, 1, 6000, 1), null); // less is fine
assert.ok(lineProblem(7000, 1, 6000, 1));          // dearer than the record
assert.equal(lineProblem(90000, 1, null, 1), null); // a new place has no price to compare
assert.ok(lineProblem(5000, 1, null, 0));          // never went

const byId = new Map(places.map((p) => [p.id, p]));
assert.equal(badLines([{ place_id: "nd", amount_vnd: 6000, times: 1 }], byId), null);
assert.ok(badLines([{ place_id: "nd", amount_vnd: 6000, times: 1 }, { place_id: "nd", amount_vnd: 6000, times: 1 }], byId));
assert.ok(badLines([{ place_id: "unknown", amount_vnd: 6000, times: 1 }], byId));

assert.deepEqual(openPayMonths("2026-11-19"), ["2026-12", "2026-11"]);
assert.deepEqual(openPayMonths("2026-11-26"), ["2026-12"]);
console.log("parking-fee: ok");
