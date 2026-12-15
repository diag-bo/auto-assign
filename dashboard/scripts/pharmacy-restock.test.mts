/**
 * Restock suggestions and the order sheet — lib/pharmacy-restock.ts.
 * Run: npx tsx scripts/pharmacy-restock.test.mts
 */
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { packLabel, stockWarnings, withPack, withSku, boxWord, weeklyRate, minExpiry, missingDrugs, orderFileName, restockLines, sheetDate, SHEET_COLUMNS, skuBox, spec, suggestBoxes, vendorsFromBatches, packsFromBatches, type RestockRow } from "../src/lib/pharmacy-restock.ts";
import { orderWorkbook } from "../src/lib/pharmacy-order-xlsx.ts";

// The rule: under 2 weeks of cover → order up to 4 weeks, whole boxes.
const base = { weekly: 100, onHand: 0, onOrder: 0, perBox: 30, weeksWithRx: 8 };
assert.equal(suggestBoxes(base), 14);                                 // 400 / 30 → 13.3 → 14
assert.equal(suggestBoxes({ ...base, onHand: 250 }), 0);              // 2.5 weeks: enough
assert.equal(suggestBoxes({ ...base, onHand: 150, onOrder: 50 }), 0); // exactly 2 weeks with what is coming
assert.equal(suggestBoxes({ ...base, onHand: 150 }), 9);              // 250 / 30 → 9
assert.equal(suggestBoxes({ ...base, onHand: -20 }), 14);             // negative stock counts as none
assert.equal(suggestBoxes({ ...base, weeksWithRx: 2 }), 0);           // prescribed in too few weeks
assert.equal(suggestBoxes({ ...base, weekly: 0 }), 0);
assert.equal(suggestBoxes({ ...base, perBox: 0 }), 0);                // no box size yet: nothing until one is picked

// Box sizes from KiotViet's packaging; a product KiotViet counts in boxes is not guessed.
assert.deepEqual(skuBox({ unit: "Viên", packaging: "Hộp 3 vỉ x 10 viên" }), { perBox: 30, word: "hộp", mismatch: false, packs: [{ label: "Hộp 3 vỉ x 10 viên", n: 30 }], saved: false });
assert.equal(skuBox({ unit: "Hộp", packaging: "Hộp 3 vỉ x 10 viên" }).perBox, 1);
assert.equal(skuBox({ unit: "Hộp", packaging: "Hộp 3 vỉ x 10 viên" }).mismatch, true);
// The 15/12 sheet (user): several sizes or none must never be read as 1 unit a box.
assert.equal(skuBox({ unit: "Viên", packaging: "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên" }).perBox, 0);   // LIPAN-001: pick
assert.deepEqual(skuBox({ unit: "Viên", packaging: "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên" }).packs.map((p) => p.n), [30, 100]);
assert.equal(skuBox({ unit: "Viên", packaging: "Hộp 1  vỉ x 30 Viên; Hộp 2  vỉ x 30 Viên" }).perBox, 0);    // VASTA-001
assert.equal(skuBox({ unit: "Viên", packaging: "Hộp" }).perBox, 0);                                          // LYPST-002: type it
assert.equal(skuBox({ unit: "Viên", packaging: "" }).perBox, 0);
assert.equal(skuBox({ unit: "Chai", packaging: "Chai 100ml" }).perBox, 1);                                   // the bottle IS the unit
// The box picked in "Thuốc mới" wins over KiotViet's text (user, 2026-12-15).
{
  const multi = "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên";
  const s1 = skuBox({ unit: "Viên", packaging: multi, saved_pack: { label: "Hộp 10 vỉ x 10 viên", n: 100 } });
  assert.equal(s1.perBox, 100); assert.equal(s1.saved, true); assert.deepEqual(s1.packs.map((p) => p.n), [30, 100]);
  const s2 = skuBox({ unit: "Viên", packaging: "Hộp", saved_pack: { label: "Hộp 2 vỉ x 14 viên", n: 28 } });
  assert.equal(s2.perBox, 28); assert.equal(s2.packs[0].label, "Hộp 2 vỉ x 14 viên");
  assert.equal(skuBox({ unit: "Hộp", packaging: "Hộp", saved_pack: { label: "Hộp 3 vỉ x 10 viên", n: 30 } }).perBox, 1);   // counted in boxes: ignored
  const packs = packsFromBatches([
    { rows: [{ code: "DAGOC-001", packaging: "Hộp 3 vỉ x 10 viên", per_box: "" }, { code: "TOROP-001", packaging: "Hộp 1 vỉ x 30 viên; Hộp 2 vỉ x 30 viên", per_box: "" }, { code: "", packaging: "Hộp 3 vỉ x 10 viên" }] },
    { rows: [{ code: "DAGOC-001", packaging: "Hộp 10 vỉ x 10 viên", per_box: "" }, { code: "LEVOF-001", packaging: "Hộp", per_box: "7" }] },
  ]);
  assert.deepEqual(packs.get("DAGOC-001"), { label: "Hộp 10 vỉ x 10 viên", n: 100 });   // later batch wins
  assert.equal(packs.has("TOROP-001"), false);                                            // two sizes, none typed: no guess
  assert.deepEqual(packs.get("LEVOF-001"), { label: "Hộp", n: 7 });
  const row = { drug_id: 9, ingredient: "X", strength: "", form: "", stock_policy: "stock", vendor_id: null, proposed_product: null, on_hand: 0, on_order: 0, qty_56d: 800, lines_56d: 20, short_56d: 0, weeks_with_rx: 8,
    skus: [{ code: "DAGOC-001", name: "Dagoc", unit: "Viên", packaging: multi, on_hand: 0, cost: null }], rx_until: null, stock_day: null, rx_days: 56 } as RestockRow;
  const [line] = restockLines([row], new Map(), packs);
  assert.equal(line.per_box, 100); assert.equal(line.pack_saved, true); assert.equal(line.suggest_boxes, 4);
  assert.equal(restockLines([row])[0].per_box, 0);
}
assert.equal(boxWord("Chai 100ml"), "chai");
assert.equal(boxWord(""), "hộp");

const sku = (code: string, on_hand: number, packaging = "Hộp 3 vỉ x 10 viên", unit = "Viên") => ({ code, name: code, unit, packaging, on_hand, cost: 1000 });
const row = (o: Partial<RestockRow>): RestockRow => ({
  drug_id: 1, ingredient: "Rosuvastatin", strength: "10mg", form: "oral solid", stock_policy: "stock", vendor_id: null, proposed_product: null,
  on_hand: 0, on_order: 0, qty_56d: 800, lines_56d: 40, short_56d: 3, weeks_with_rx: 8, skus: [sku("ROSUV-001", 0)], rx_until: "2026-12-10", stock_day: "2026-12-11", ...o,
});
const lines = restockLines([
  row({ drug_id: 1, on_hand: 50, skus: [sku("ROSUV-001", 50)] }),
  row({ drug_id: 2, on_hand: 500, skus: [sku("LOSTA-001", 500)], vendor_id: 7 }),
  row({ drug_id: 3, stock_policy: "on_demand" }),                       // not kept on the shelf
  row({ drug_id: 4, skus: [] }),                                        // no KiotViet product
  row({ drug_id: 5, on_hand: 10, skus: [sku("BOXED-001", 10, "Hộp 3 vỉ x 10 viên", "Hộp")] }),
], new Map([["ROSUV-001", 3]]));
assert.deepEqual(lines.map((l) => l.drug_id), [5, 1, 2, 3]);           // running out first; no KiotViet product = not listed
const od = lines.find((l) => l.drug_id === 3)!;
assert.equal(od.stocked, false); assert.equal(od.suggest_boxes, 0);    // bought on demand: can be added by hand, never suggested
const rosu = lines.find((l) => l.drug_id === 1)!;
assert.equal(rosu.weekly, 100);
assert.equal(rosu.weeks_left, 0.5);
assert.equal(rosu.suggest_boxes, 12);                                 // 350 / 30
assert.equal(rosu.vendor_id, 3); assert.equal(rosu.vendor_guessed, true);
assert.equal(lines.find((l) => l.drug_id === 2)!.suggest_boxes, 0);
assert.equal(lines.find((l) => l.drug_id === 2)!.vendor_guessed, false);
assert.equal(lines.find((l) => l.drug_id === 5)!.suggest_boxes, 0);  // counted in boxes: typed by hand
assert.equal(lines.find((l) => l.drug_id === 5)!.unit_mismatch, true);

// The rate is over the days the window really covers.
assert.equal(weeklyRate(300, 21), 100);
assert.equal(weeklyRate(50, 1), 50);                                   // one day is never read as a week
assert.equal(weeklyRate(0, 0), 0);
const fresh = restockLines([row({ drug_id: 9, qty_56d: 300, rx_days: 14, weeks_with_rx: 2, skus: [sku("NEW-001", 0)] })])[0];
assert.equal(fresh.weekly, 150);
assert.equal(fresh.suggest_boxes, 0);                                  // two weeks of data: nothing suggested yet

// Stock warnings: out first (prescribed before not), then under 2 weeks; enough = none.
const warn = stockWarnings(restockLines([
  row({ drug_id: 1, on_hand: 0, qty_56d: 0, lines_56d: 0, weeks_with_rx: 0 }),   // out, not prescribed lately
  row({ drug_id: 2, on_hand: 150 }),                                               // 1.5 weeks
  row({ drug_id: 3, on_hand: 0 }),                                                 // out, prescribed
  row({ drug_id: 4, on_hand: 500 }),                                               // 5 weeks: fine
  row({ drug_id: 5, on_hand: 100, on_order: 200 }),                                // 3 weeks with what is coming: fine
  row({ drug_id: 6, on_hand: 0, stock_policy: "on_demand" }),                      // not a shelf drug
  row({ drug_id: 7, on_hand: 2, skus: [sku("BOX-001", 2, "Hộp 3 vỉ x 10 viên", "Hộp")] }), // counted in boxes, not out
]));
assert.deepEqual(warn.map((w) => [w.line.drug_id, w.level]), [[3, "out"], [2, "low"], [1, "out"]]);

// Another product of the same drug: box size and word follow it.
const two = restockLines([row({ drug_id: 8, skus: [sku("A-001", 5), sku("A-002", 0, "Chai 100ml", "Chai")] })])[0];
assert.equal(two.per_box, 30);
const other = withSku(two, "A-002");
assert.equal(other.sku?.code, "A-002"); assert.equal(other.per_box, 1); assert.equal(other.box_word, "chai");
assert.equal(withSku(two, "NOPE"), two);

// Not on the shelf, most prescribed first; not_stocking never listed.
assert.deepEqual(missingDrugs([row({ drug_id: 3, stock_policy: "on_demand", lines_56d: 5 }), row({ drug_id: 4, skus: [], lines_56d: 9 }), row({ drug_id: 6, stock_policy: "not_stocking" })]).map((m) => m.drug_id), [4, 3]);

// Past import batches: a later batch wins.
assert.deepEqual([...vendorsFromBatches([{ rows: [{ code: "A-001", vendor_id: 1 }] }, { rows: [{ code: "A-001", vendor_id: 2 }, { code: "", vendor_id: 3 }] }])], [["A-001", 2]]);

// A box picked later: suggestion follows it, the sheet shows KiotViet's own label.
const multi = restockLines([row({ drug_id: 20, on_hand: 0, skus: [sku("LIPAN-001", 0, "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên")] })])[0];
assert.equal(multi.per_box, 0); assert.equal(multi.suggest_boxes, 0); assert.equal(multi.need_units, 400);
const p30 = withPack(multi, 30);
assert.equal(p30.per_box, 30); assert.equal(p30.suggest_boxes, 14);                      // 400 / 30
assert.equal(packLabel(p30), "Hộp 03 vỉ x 10 viên");
assert.equal(packLabel(withPack(multi, 100)), "Hộp 10 vỉ x 10 viên");
assert.equal(packLabel(withPack(multi, 28)), "Hộp/28 viên");                           // typed: not one of KiotViet's

// The sheet, as Procurement's file writes it.
assert.equal(sheetDate("2026-12-07"), "07.12.2026");
assert.equal(minExpiry("2026-12-07"), "07.12.2027");
assert.equal(spec("hộp", 30, "Viên", "Hộp 3 vỉ x 10 viên"), "Hộp/30 viên");
assert.equal(spec("chai", 1, "Chai", "Chai 100ml"), "Chai 100ml");
assert.equal(spec("hộp", 30, "Viên", "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên"), "Hộp/30 viên");
assert.equal(spec("hộp", 1, "Viên", "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên"), "Hộp");   // an old line: never the whole multi-size text
assert.equal(orderFileName("2026-12-11"), "Order thuoc 11.12.2026.xlsx");

const buf = await orderWorkbook("2026-12-11", [
  { code: "ROSUV-001", display: "Rosuvastatin STELLA 10", ingredient: "Rosuvastatin 10mg", boxes: 30, spec: "Hộp/30 viên", units: 900, minDate: "11.12.2027", vendor: "Khương Duy", ticketDate: "11.12.2026", status: "", po: "PO014600" },
  { code: "LOSTA-001", display: "Lostad T25", ingredient: "Losartan 25mg", boxes: 5, spec: "Hộp/30 viên", units: 150, minDate: "11.12.2027", vendor: "Khương Duy", ticketDate: "11.12.2026", status: "Hết hàng", po: "PO014600" },
]);
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf as unknown as ArrayBuffer);
const ws = wb.worksheets[0];
assert.equal(ws.name, "11.12.2026");
assert.deepEqual((ws.getRow(1).values as unknown[]).slice(1), [...SHEET_COLUMNS]);
assert.deepEqual((ws.getRow(2).values as unknown[]).slice(1), [1, "ROSUV-001", "Rosuvastatin STELLA 10", "Rosuvastatin 10mg", 30, "Hộp/30 viên", 900, "11.12.2027", "Khương Duy", "11.12.2026", "", "PO014600"]);
assert.equal(ws.getRow(1).cellCount, 12);                                // no price columns (user, 2026-12-15)
assert.equal(ws.rowCount, 3);                                            // no total row

console.log("pharmacy-restock: all good");
