/**
 * Tiền gửi xe: what a visit is, and when a line is refused. The database half
 * (final submissions, approval) is parking-fee.test.sql.
 * Run: npx tsx scripts/parking-fee.test.mts
 */
import assert from "node:assert/strict";
import { toPlaces, visitsFromJobs, claimedTimes, lineProblem, badLines, shortName, openPayMonths, extraVisitProblem } from "../src/lib/parking-fee";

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

// One building, several records (2026-12-15): visits pool onto one place.
{
  const { samePlace, pooledVisits, pooledClaims } = await import("../src/lib/parking-fee");
  const row = (id: string, name: string, fee: number | null, lat: number | null, lng: number | null, is_active = true) =>
    ({ customer_id: id, customer_name: name, address_line_1: "", parking_fee_vnd: fee, latitude: lat, longitude: lng, is_active });
  const place = samePlace([
    row("tm-ndtp", "NDTP - BChanh - DK3 - BV Truyền Máu Huyết Học", 5000, 10.709293, 106.576039),
    row("tm-s20", "SENDOUT20 - BChanh - DK3 - BV Truyền máu huyết học", 5000, 10.709293, 106.576039),
    row("tm-s15", "SENDOUT15 - BChanh - DK3 - BV TMHH", null, 10.709293, 106.576039),
    row("py-s17", "SENDOUT17 - BChanh - YT3 - Trung tâm Pháp Y", 5000, 10.710995, 106.576522),  // 197 m away
    row("py-ndtp", "NDTP - BChanh - YT3 - Trung Tâm Pháp Y", 5000, 10.711246, 106.57675),     // 37 m from py-s17
    row("yd-s16", "SENDOUT16 - D5 - HBang - BV Đại học Y Dược", 4000, 10.75524, 106.664471),
    row("yd-new", "44677545 - D5 - HBang - Bệnh Viện Đại Học Y Dược", 4000, 10.755358, 106.664485), // 13 m
    row("yd-217", "NDTP - D5 - HBang - BV Đại Học Y Dược", null, 10.754367, 106.663313),     // 160 m: another building
    row("bra", "BRA - D010", null, 10.709293, 106.576039),
    row("off", "X - D1 - A - Off", 9000, 10.8, 106.7, false),
    row("off2", "X - D1 - A - Off twin", null, 10.8, 106.7, false),
    row("nogeo", "X - D1 - A - No geocode", 3000, null, null),
  ]);
  assert.equal(place.get("tm-s15"), "tm-ndtp");
  assert.equal(place.get("tm-s20"), "tm-ndtp");
  assert.equal(place.get("py-ndtp"), place.get("py-s17"));
  assert.notEqual(place.get("py-s17"), "tm-ndtp");
  assert.equal(place.get("yd-new"), place.get("yd-s16"));
  assert.equal(place.get("yd-217"), "yd-217");
  assert.equal(place.has("bra"), false);   // a branch is never a place
  assert.equal(place.has("off"), false);   // a building with no active record is dropped
  assert.equal(place.get("nogeo"), "nogeo");

  // La Quốc Lợi: 2 visits on SENDOUT20 + 2 on SENDOUT15 = 4 at BV Truyền máu Huyết học.
  const times = new Map([["tm-s20", ["2026-12-11T07:05:24+00:00", "2026-12-01T03:38:13+00:00"]], ["tm-s15", ["2026-12-02T03:29:23+00:00", "2026-12-14T03:12:18+00:00"]]]);
  const pooled = pooledVisits(times, place);
  assert.equal(pooled.get("tm-ndtp")!.length, 4);
  assert.equal(pooled.get("tm-ndtp")![0], "2026-12-01T03:38:13+00:00");
  // A claim filed under a record that no longer stands for the place still counts.
  const claims = new Map([["tm-s20", 1], ["tm-ndtp", 2]]);
  assert.equal(pooledClaims(claims, place).get("tm-ndtp"), 3);
  assert.equal(pooledClaims(claims, place, true).get("tm-ndtp"), 1);
}
console.log("parking-fee places: ok");

// An admin's added visit: inside the period shown, a day already over, with a reason.
{
  const ok = (d: unknown, n: unknown = "Job 123, điều phối xác nhận") => extraVisitProblem(d, n, "2026-12", "2026-12-15");
  assert.equal(ok("2026-12-11"), null);
  assert.equal(ok("2026-11-15"), null);                  // first day of 12/2026
  assert.equal(ok("2026-11-14"), "Ngày phải nằm trong kỳ đang xem.");
  assert.equal(extraVisitProblem("2026-12-15", "x", "2027-01", "2026-12-15"), "Chỉ thêm được ngày đã qua.");
  assert.equal(extraVisitProblem("2026-12-14", "x", "2026-12", "2026-12-14"), "Chỉ thêm được ngày đã qua.");
  assert.equal(ok("2026-12-11", "  "), "Ghi lý do (vd: mã job, ai xác nhận).");
  assert.equal(ok("11/12/2026"), "Chọn ngày.");
}
console.log("parking-fee extra visits: ok");
