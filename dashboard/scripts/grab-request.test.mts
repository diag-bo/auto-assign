// npx tsx scripts/grab-request.test.mts — "Gửi qua Grab": what a request must hold, which
// status may follow which, and what each one costs the company.
import assert from "node:assert/strict";
import { canMove, costOf, GRAB_STATUSES, isUnclear, missedByPhone, parseBooked, parseChange, parseNewRequest, parsePhone, parsePoint, phoneOnline, placeFromStop, UNCLEAR_NOTE } from "../src/lib/grab-request";
import { d001OnDuty } from "../src/lib/d001-receivers";

for (const ok of ["0900000001", "0900 000 001", "+84 900.000.001", "84900000001"]) assert.equal(parsePhone(ok), "0900000001", ok);
for (const bad of ["", "12345", "900000001", "09000000a1", null]) assert.equal(parsePhone(bad), null, String(bad));

const good = {
  pickup_name: "D006", pickup_address: "198 Nguyễn Thị Thập", pickup_contact: "Lan", pickup_phone: "0900 000 001",
  dropoff_name: "D001", dropoff_address: "414 Cao Thắng", dropoff_contact: "Tú", dropoff_phone: "0900000002", note: " ",
};
const made = parseNewRequest(good);
assert.ok(made.ok && made.value.pickup_phone === "0900000001" && made.value.note === null);
for (const k of ["pickup_name", "pickup_address", "pickup_contact", "pickup_phone", "dropoff_name", "dropoff_address", "dropoff_contact", "dropoff_phone"])
  assert.equal(parseNewRequest({ ...good, [k]: "" }).ok, false, `${k} is required`);
assert.equal(parseNewRequest({ ...good, dropoff_address: good.pickup_address }).ok, false, "same place twice");
assert.equal(parseNewRequest(null).ok, false);

const book = { id: 1, from: "waiting", to: "booked", order_code: " IN-3-ABC ", fare: "17.000", driver_name: "", plate: "59a1-234.56" };
const booked = parseChange(book);
assert.ok(booked.ok);
assert.deepEqual(booked.value.values, { status: "booked", order_code: "IN-3-ABC", fare_vnd: 17000, driver_name: null, plate: "59A1-234.56", status_note: null });
assert.equal(parseChange({ ...book, order_code: "" }).ok, false, "a booked trip names its order");
assert.equal(parseChange({ ...book, fare: "17k" }).ok, false, "a booked trip has a fare");
// Already placed by hand: saved as booked, never as "waiting", which the office phone would buy.
const placed = parseBooked({ ...good, booked: { order_code: " in-3-MAUMAU12 ", fare: "49.000", other_phone: true } });
assert.ok(placed.ok);
assert.deepEqual(placed.value, { status: "booked", other_phone: true, order_code: "in-3-MAUMAU12", fare_vnd: 49000, driver_name: null, plate: null });
assert.deepEqual(parseBooked(good), { ok: true, value: null }, "an ordinary request");
for (const booked of [{}, { order_code: "IN-3-MAUMAU12" }, { fare: "49.000" }, { order_code: "12345678", fare: "49.000" }, true]) assert.equal(parseBooked({ ...good, booked }).ok, false, JSON.stringify(booked));
const office = parseBooked({ booked: { order_code: "IN-3-MAUMAU12", fare: "49.000", other_phone: false } });
assert.ok(office.ok && office.value?.other_phone === false);
// Undoing a wrong "Đã giao" must not touch the order or the fare.
const undo = parseChange({ id: 1, from: "done", to: "booked" });
assert.ok(undo.ok);
assert.deepEqual(undo.value.values, { status: "booked", status_note: null });

const cancel = (from: string, cancel_fee: string) => parseChange({ id: 1, from, to: "cancelled", status_note: "Test", cancel_fee });
const fee = (r: ReturnType<typeof cancel>) => (r.ok ? r.value.values.cancel_fee_vnd : r.error);
assert.equal(fee(cancel("booked", "5.000")), 5000);
assert.equal(fee(cancel("booked", "")), 0);
assert.equal(fee(cancel("booked", "0")), 0);
assert.equal(cancel("booked", "5k").ok, false);
assert.equal(fee(cancel("waiting", "5.000")), 0, "never placed, nothing to charge");
assert.equal(parseChange({ id: 1, from: "booked", to: "cancelled" }).ok, false, "a cancellation says why");
assert.equal(parseChange({ id: 1, from: "waiting", to: "failed" }).ok, false, "a failure says why");

assert.equal(canMove("waiting", "done"), false, "never delivered without an order");
assert.equal(canMove("cancelled", "waiting"), false);
assert.equal(parseChange({ id: 1, from: "cancelled", to: "booked", order_code: "X", fare: "1000" }).ok, false);
assert.equal(parseChange({ id: 1, from: "nope", to: "booked" }).ok, false);

const cost = (status: "waiting" | "booked" | "done" | "failed" | "cancelled") => costOf({ status, fare_vnd: 17000, cancel_fee_vnd: 5000 });
assert.deepEqual((["waiting", "booked", "done", "failed", "cancelled"] as const).map(cost), [0, 17000, 17000, 0, 5000]);

// The phone owns "placing": an admin moving it either way could buy the trip twice.
for (const s of GRAB_STATUSES) { assert.equal(canMove("placing", s), false); assert.equal(canMove(s, "placing"), false); }
assert.ok(isUnclear(UNCLEAR_NOTE) && !isUnclear("Grab đòi chụp selfie") && !isUnclear(null));
assert.equal(phoneOnline({ last_seen_at: "2026-12-28T05:00:00Z" }, Date.parse("2026-12-28T05:02:00Z")), true);
assert.equal(phoneOnline({ last_seen_at: "2026-12-28T05:00:00Z" }, Date.parse("2026-12-28T05:04:00Z")), false);
assert.equal(phoneOnline({ last_seen_at: null }), false);
// 2026-12-31: a request waited all morning for a phone that was off, looking as if it was on its way.
const half = (status: "waiting" | "placing", at: string | null, min: number) => missedByPhone({ status, queued_at: at }, Date.parse("2026-12-28T05:00:00Z") + min * 60_000);
assert.deepEqual([half("waiting", "2026-12-28T05:00:00Z", 29), half("waiting", "2026-12-28T05:00:00Z", 31), half("waiting", null, 31), half("placing", "2026-12-28T05:00:00Z", 31)], [false, true, false, false]);

// Filled in from a job: a client by its own name, a PSC by its code.
const client = placeFromStop({ stop_type_id: 1, customer: { customer_name: "10001 - TD1 - KM - PK Kiểu Mẫu", address_line_1: "1 đường Mẫu", contact_code: "84", contact_number: "900000001", latitude: 10.98, longitude: 106.67 } });
assert.deepEqual(client, { name: "PK Kiểu Mẫu", branch: null, address: "1 đường Mẫu", contact: "Nhân viên y tế", phone: "0900000001", lat: 10.98, lng: 106.67 });
const psc = placeFromStop({ customer_name: "BRA - D014", customer: { customer_name: "BRA - D014", contact_number: "", latitude: null, longitude: null } });
assert.deepEqual([psc.name, psc.branch, psc.phone, psc.lat], ["D014", "D014", "", null]);
assert.equal(placeFromStop(undefined).name, "");
assert.equal(parsePoint(null, null), null); assert.equal(parsePoint(0, 0), null); assert.equal(parsePoint(106.67, 10.98), null, "swapped");
const fromJob = parseNewRequest({ ...good, job_id: 12345678, pickup_lat: 10.98, pickup_lng: 106.67 });
assert.ok(fromJob.ok && fromJob.value.job_id === 12345678 && fromJob.value.pickup_lat === 10.98 && fromJob.value.dropoff_lat === null);
assert.ok(made.value.job_id === null);

assert.equal(d001OnDuty(new Date("2026-12-28T10:00:00+07:00"))?.name, "Tú", "Monday morning");
assert.equal(d001OnDuty(new Date("2026-12-28T16:00:00+07:00"))?.name, "chị Hoa", "Monday afternoon");
assert.equal(d001OnDuty(new Date("2026-12-27T08:00:00+07:00"))?.name, "Phát", "Sunday");
assert.equal(d001OnDuty(new Date("2026-12-28T22:00:00+07:00")), undefined, "nobody at night");
console.log("grab-request: ok");
