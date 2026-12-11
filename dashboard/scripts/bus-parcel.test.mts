// Run: npx tsx scripts/bus-parcel.test.mts
import assert from "node:assert/strict";
import { BUS_PARCEL_LABEL, buildParcelJob, parcelReference, pscShort, type BusStop } from "../src/lib/bus-parcel";
import { isHandDispatchedBooking, LAB_CUSTOMER_ID } from "../src/lib/job-filters";

const stops: BusStop[] = [
  { psc: "D021", tpl_uuid: "3082e5f8-5eb6-11ee-9a38-506b8d9879b5", tpl_name: "3PL - TLT", address: "84 Hùng Vương" },
  { psc: "D023", tpl_uuid: "af520b90-1736-11f0-8c50-506b8d982279", tpl_name: "3PL - TOT3 - Q5", address: "312 Trần Phú" },
];
const DRIVER = "b33bbb10-6e25-11f1-9378-fa163ee8d8ac";
const noon = 12 * 60;

assert.equal(pscShort("BRA - D021"), "D021");
assert.equal(pscShort("BRA - KGiang"), "KGiang");

// The references read like the hand-made ones ("Kết quả + Vật tư D023").
assert.equal(parcelReference("D023", ["ket_qua", "vat_tu"], ""), "Gửi Vật tư + Kết quả D023");
assert.equal(parcelReference("D021", [], "  2 thùng   đá gel "), "Gửi D021: 2 thùng đá gel");
assert.equal(parcelReference("D021", ["vat_tu"], "mực in"), "Gửi Vật tư D021", "detail rides the note, not the reference");

// The engine must leave an unassigned one for the dispatcher.
assert.ok(isHandDispatchedBooking([BUS_PARCEL_LABEL]));

const ok = buildParcelJob({ tpl_uuid: stops[1].tpl_uuid, contents: ["vat_tu", "ket_qua", "bogus"], detail: "1 thùng mực in",
  deadline: "", driver_id: DRIVER }, stops, noon);
assert.ok(ok.ok);
if (ok.ok) {
  const p = ok.payload as { labels: string[]; delivery_driver_id: string; stops: Array<Record<string, unknown>> };
  assert.deepEqual(p.labels, [BUS_PARCEL_LABEL]);
  assert.equal(p.delivery_driver_id, DRIVER);
  assert.equal(p.stops[0].customer_id, LAB_CUSTOMER_ID);
  assert.equal(p.stops[0].stop_type_id, 1);
  assert.equal(p.stops[1].customer_id, stops[1].tpl_uuid);
  assert.equal(p.stops[1].delivery_windows, undefined, "no deadline → no window");
  const todos = p.stops[1].todos as Array<{ description: string; is_required?: boolean }>;
  assert.ok(todos.some((t) => t.description.includes("Mã gửi nhà xe") && t.is_required !== false), "consignment code is required");
  assert.match(String(p.stops[0].note), /1 thùng mực in/);
  assert.equal(ok.reference, "Gửi Vật tư + Kết quả D023");
}

// No driver → unassigned, no driver field at all.
const free = buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["tra_mau"], detail: "", deadline: "", driver_id: "" }, stops, noon);
assert.ok(free.ok && !("delivery_driver_id" in free.payload));

// Deadline → a drop-off window from now to the bus.
const timed = buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["vat_tu"], detail: "", deadline: "13:30", driver_id: "" }, stops, noon + 5);
assert.ok(timed.ok);
if (timed.ok) {
  const s = (timed.payload.stops as Array<Record<string, unknown>>)[1];
  assert.deepEqual(s.delivery_windows, [{ time_from: "12:05:00+07:00", time_to: "13:30:00+07:00" }]);
}

// Pasted photos: their links go on the D001 stop's note, numbered, after the detail.
const withPics = buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["vat_tu"], detail: "1 thùng", deadline: "", driver_id: "" },
  stops, noon, ["https://x/a.jpg", "https://x/b.jpg"]);
assert.ok(withPics.ok);
if (withPics.ok) {
  const note = String((withPics.payload.stops as Array<Record<string, unknown>>)[0].note);
  assert.equal(note, "1 thùng\nGửi nhà xe 3PL - TLT về PSC D021.\n1/ https://x/a.jpg\n2/ https://x/b.jpg");
}

// Refusals.
const err = (r: ReturnType<typeof buildParcelJob>) => (r.ok ? "" : r.error);
assert.match(err(buildParcelJob({ tpl_uuid: "nope", contents: ["vat_tu"], detail: "", deadline: "", driver_id: "" }, stops, noon)), /không có trong danh sách/);
assert.match(err(buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: [], detail: "  ", deadline: "", driver_id: "" }, stops, noon)), /Chọn hàng gửi/);
assert.match(err(buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["vat_tu"], detail: "", deadline: "12:05", driver_id: "" }, stops, noon)), /10 phút/);
assert.match(err(buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["vat_tu"], detail: "", deadline: "25:00", driver_id: "" }, stops, noon)), /HH:MM/);
assert.match(err(buildParcelJob({ tpl_uuid: stops[0].tpl_uuid, contents: ["vat_tu"], detail: "", deadline: "", driver_id: "x; drop" }, stops, noon)), /Tài xế/);

console.log("bus-parcel: all assertions passed");
