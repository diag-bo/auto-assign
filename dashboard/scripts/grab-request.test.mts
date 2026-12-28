// npx tsx scripts/grab-request.test.mts — "Gửi qua Grab": what a request must hold, which
// status may follow which, and what each one costs the company.
import assert from "node:assert/strict";
import { canMove, costOf, parseChange, parseNewRequest, parsePhone } from "../src/lib/grab-request";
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

assert.equal(d001OnDuty(new Date("2026-12-28T10:00:00+07:00"))?.name, "Tú", "Monday morning");
assert.equal(d001OnDuty(new Date("2026-12-28T16:00:00+07:00"))?.name, "chị Hoa", "Monday afternoon");
assert.equal(d001OnDuty(new Date("2026-12-27T08:00:00+07:00"))?.name, "Phát", "Sunday");
assert.equal(d001OnDuty(new Date("2026-12-28T22:00:00+07:00")), undefined, "nobody at night");
console.log("grab-request: ok");
