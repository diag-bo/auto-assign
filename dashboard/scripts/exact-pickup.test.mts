/**
 * "Hẹn giờ" saves an exact pickup time through delivery_update_job, a FULL REPLACE:
 * whatever is not echoed is erased (lib/exact-pickup.ts). Offline, no network.
 *
 *   npx tsx scripts/exact-pickup.test.mts
 */
import assert from "node:assert/strict";
import { exactPickupPayload, lostFields } from "../src/lib/exact-pickup";

/* eslint-disable @typescript-eslint/no-explicit-any */
const stop = (id: number, type: number, extra: object = {}) => ({
  stopId: id, stopTypeId: type, stopStatusId: 1, customerId: `c${id}`, customerName: `Name ${id}`,
  clientReference: null, addressLine1: "1 Đường A", addressLine2: "Lầu 2", postalCode: "700000", countryId: 235,
  email: "", contactCode: "84", contactNumber: "000", note: "1 thùng", isAddressLocked: false,
  latitude: 10.75, longitude: 106.67, priority: null, duration: 5 * type,
  activityStartedTs: null, activityArrivedTs: null, activityCompletedTs: null,
  deliveryWindows: [] as object[],
  todos: [{ stopTodoId: id * 10, todoTypeId: 2, description: "Chụp mẫu", isRequired: true, images: [] }],
  ...extra,
});
const job = (p: object = {}, d: object = {}): any => ({
  jobId: 7, referenceNumber: "R", labels: [{ labelId: 1 }], jobItem: [],
  stop: [stop(1, 1, p), stop(2, 2, d)],
});

// The payload is the edit form's (captured 2026-12-22), less the customer name.
const p = exactPickupPayload(job(), "18:00:00") as any;
assert.deepEqual(p.stops[0], {
  stopId: 1, customer: null, stopTypeId: 1, customerId: "c1", clientReference: null,
  addressLine1: "1 Đường A", addressLine2: "Lầu 2", postalCode: "700000", countryId: "235", email: null,
  contactCode: "84", contactNumber: "000", note: "1 thùng", saveToAddressBook: false, isAddressLocked: false,
  todos: [{ todoTypeId: 2, description: "Chụp mẫu", isRequired: true, stopTodoId: 10 }],
  latitude: "10.75", longitude: "106.67", latLng: "10.75,106.67", country: null, priority: null, duration: 5,
  deliveryWindows: [{ timeFrom: "18:00:00+07:00", timeTo: "18:00:00+07:00", fromDayOffset: 0, toDayOffset: 0 }],
});
assert.equal(p.checkWindowOrder, false);
assert.deepEqual(p.stops[1].deliveryWindows, []);
assert.equal(p.stops[1].duration, 10);

// A drop-off window is kept, its offset completed.
const dw = exactPickupPayload(job({}, { deliveryWindows: [{ timeFrom: "19:00:00+07", timeTo: "20:00:00+07" }] }), "18:00:00") as any;
assert.deepEqual(dw.stops[1].deliveryWindows, [{ timeFrom: "19:00:00+07:00", timeTo: "20:00:00+07:00", fromDayOffset: 0, toDayOffset: 0 }]);

// Any doubt = nothing is sent.
const missing = job(); delete missing.stop[1].contactNumber;
for (const [why, bad] of [
  ["no to-dos in the read", job({ todos: undefined })],
  ["a to-do without its id", job({ todos: [{ todoTypeId: 2, description: "x", isRequired: true }] })],
  ["a field missing from the read", missing],
  ["a started stop", job({ stopStatusId: 2 })],
  ["a tap the status has not caught up with", job({ activityStartedTs: "2026-12-22 10:00:00" })],
  ["no pickup", { jobId: 7, stop: [stop(2, 2)] }],
  ["no job", null],
] as const) assert.equal(exactPickupPayload(bad, "18:00:00"), null, why);
assert.equal(exactPickupPayload(job(), "18:00"), null, "time must carry seconds");

// The read-back names what was lost, and ignores the pickup time itself.
assert.deepEqual(lostFields(job(), job({ deliveryWindows: [{ timeFrom: "18:00:00+07", timeTo: "18:00:00+07" }] })), []);
assert.deepEqual(lostFields(job(), job({ email: null })), [], "blank and null are the same");
assert.deepEqual(lostFields(job(), job({}, { todos: [], duration: 5 })), ["dropoff.duration", "dropoff.todos"]);
assert.deepEqual(lostFields(job(), { ...job(), labels: [] }), ["labels"]);
assert.deepEqual(lostFields(job(), null), ["stops"]);

console.log("exact-pickup: all checks passed");
