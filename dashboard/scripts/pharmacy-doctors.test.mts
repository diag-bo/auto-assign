// npx tsx scripts/pharmacy-doctors.test.mts
import assert from "node:assert/strict";
import { groupByDoctor, stockedConversion, type RxFillLine } from "../src/lib/pharmacy-doctors";
import { parseCommand, stockedLines } from "../src/lib/kiot-bot";

const r = groupByDoctor(
  [
    { code: "HD1", orderCode: "DH1", total: 1000 },
    { code: "HD2", orderCode: "DH2", total: 300 }, // two doctors on one visit → split
    { code: "HD3", orderCode: "", total: 50 }, // counter sale, no order
    { code: "HD4", orderCode: "DH4", total: 20 }, // order with no prescription
  ],
  new Map([
    ["DH1", ["BS. An"]],
    ["DH2", ["BS. An", "BS. Vui"]],
    ["DH4", []],
  ])
);
assert.deepEqual(r.doctors, [
  { name: "BS. An", revenue: 1150, invoices: 2 },
  { name: "BS. Vui", revenue: 150, invoices: 1 },
]);
assert.deepEqual(r.unlinked, { revenue: 70, invoices: 2 });
assert.equal(r.total, 1370);

for (const t of ["bacsi", "Bác sĩ", "/bacsi", "@Kiot Bot bacsi"]) assert.equal(parseCommand(t).kind, "doctors", t);
for (const t of ["hỏi bác sĩ đi", "bacsi An"]) assert.equal(parseCommand(t).kind, "ignore", t);

// ── Fully stocked prescriptions → bought ──
const L = (rx_id: number, filled: boolean | null, extra: Partial<RxFillLine> = {}): RxFillLine => ({
  rx_id, rx_day: "2026-12-02", quantity: 10, map_state: filled === null ? "unmapped" : "mapped", measured: true, filled, ...extra,
});
const s = stockedConversion(
  [
    L(1, true), L(1, true),                       // stocked, bought (visit V1)
    L(2, true), L(2, true, { map_state: "ignore", filled: null }), // ignored line doesn't spoil it; visit V1 again
    L(3, true), L(3, false),                      // short, bought
    L(4, true), L(4, null),                       // unmapped drug = short, not bought
    L(5, true, { rx_day: "2026-12-05" }),         // stocked, not bought
    L(6, true, { measured: false, filled: null }), // no stock count that day
    L(7, true), L(7, true, { quantity: 0 }),      // zero-quantity line ignored; stocked, no doctor, bought
    L(8, true),                                   // not in Labcenter's list → skipped
  ],
  new Map([
    [1, { visit: "V1", doctor: "BS. An" }],
    [2, { visit: "V1", doctor: "BS. An" }],
    [3, { visit: "V3", doctor: "BS. Vui" }],
    [4, { visit: "V4", doctor: "BS. Vui" }],
    [5, { visit: null, doctor: "BS. Vui" }],
    [6, { visit: "V6", doctor: "BS. An" }],
    [7, { visit: "V7", doctor: "" }],
  ]),
  new Map([["V1", 500], ["V3", 200], ["V7", 40]])
);
assert.equal(s.prescriptions, 6);
assert.equal(s.unmeasured, 1);
assert.deepEqual(s.stocked, { count: 4, bought: 3, revenue: 540 }); // V1 counted once
assert.deepEqual(s.short, { count: 2, bought: 1 });
assert.deepEqual(s.doctors, [
  { name: "BS. An", stocked: 2, bought: 2 },
  { name: "(không rõ bác sĩ)", stocked: 1, bought: 1 },
  { name: "BS. Vui", stocked: 1, bought: 0 },
]);
assert.equal(s.from, "2026-12-02");
assert.equal(s.to, "2026-12-05");
const text = stockedLines(s).join("\n");
assert.match(text, /Đủ thuốc: 4\/6 đơn kê \(67%\)/);
assert.match(text, /Đã mua: \*\*3\/4 \(75%\)\*\*, 540đ/);
assert.match(text, /1\. BS\. An: 2\/2 đã mua \(100%\)/);
assert.match(stockedLines({ error: "x" })[0], /chưa đọc được/);
console.log("ok");
