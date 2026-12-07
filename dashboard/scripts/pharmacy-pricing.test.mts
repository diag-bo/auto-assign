/**
 * Product code and selling price on /pharmacy — lib/pharmacy-pricing.ts.
 * Run: npx tsx scripts/pharmacy-pricing.test.mts
 */
import assert from "node:assert/strict";
import { codePrefix, existingProduct, priceFromQuote, isCleanCode, markupFor, nextDrugCode, sameFamily, sellingPrice } from "../src/lib/pharmacy-pricing.ts";

// The sheet's own codes, where the first word was already plain.
assert.equal(codePrefix("Lipanthyl NT 145"), "LIPAN");
assert.equal(codePrefix("Zinc 10"), "ZINC0");                 // short word: padded with 0
assert.equal(codePrefix("Oxy già 3% 60ml"), "OXY00");
assert.equal(codePrefix("Bong Bạch Tuyết 25g"), "BONG0");
assert.equal(codePrefix("Modom-S"), "MODOM");

// The ones the sheet got wrong: accents, Greek letters and signs never reach a code.
assert.equal(codePrefix("Oral-B Pro 100"), "ORALB");          // was ORAL--001
assert.equal(codePrefix("Gạc Y tế Đông Pha 5x6.5"), "GAC00");  // was GẠC00-001
assert.equal(codePrefix("β-sol 5mg/10g"), "BSOL0");            // was Β-SOL-001
assert.equal(codePrefix("NO-SPA 40"), "NOSPA");                // was NO-SP-001
assert.equal(codePrefix("Neo-Penotran"), "NEOPE");             // was NEO-P-001
assert.equal(codePrefix("Đông dược"), "DONG0");
assert.equal(codePrefix("Ưu-tiên"), "UUTIE");
assert.equal(codePrefix("Gạc".normalize("NFD")), "GAC00");     // accents typed as separate marks
assert.equal(codePrefix("Yasmin Plus"), "YASMI");         // pasted non-breaking space still splits
assert.equal(codePrefix("  (Mới) Dầu gió"), "MOI00");
assert.equal(codePrefix("---"), "");
assert.equal(codePrefix(""), "");

// The number follows the highest code in use — never a count of rows, so nothing renumbers.
const inUse = ["LIPAN-001", "LIPAN-003", "LIPIS-001", "ORAL--001", "GẠC00-001"];
assert.equal(nextDrugCode("Lipanthyl Supra 160", inUse), "LIPAN-004");
assert.equal(nextDrugCode("Lipistad 20", inUse), "LIPIS-002");
assert.equal(nextDrugCode("Oral-B", inUse), "ORALB-001");
assert.equal(nextDrugCode("Gạc vô trùng", inUse), "GAC00-001");
assert.equal(nextDrugCode("lipanthyl", ["lipan-009"]), "LIPAN-010");
assert.equal(nextDrugCode("???", inUse), "");
assert.ok(isCleanCode("LIPAN-001") && isCleanCode("ZINC0-012"));
for (const c of ["ORAL--001", "GẠC00-001", "Β-SOL-001", "NO-SP-001"]) assert.ok(!isCleanCode(c), c);

// A product already in KiotViet keeps its code, however it was made (Oral-B stays ORAL--001).
const known = [{ code: "ORAL--001", name: "Oral-B Pro 100" }, { code: "LIPAN-001", name: "Lipanthyl NT 145" }, { code: "GẠC00-001", name: "Gạc Y tế Đông Pha" }];
assert.equal(existingProduct("ORAL-B  pro 100", known)?.code, "ORAL--001");
assert.equal(existingProduct("Gac y te dong pha", known)?.code, "GẠC00-001");
assert.equal(existingProduct("Oral-B Pro 500", known), undefined);
assert.equal(existingProduct("", known), undefined);
assert.deepEqual(sameFamily("Oral-B Pro 500", known).map((k) => k.code), ["ORAL--001"]);   // listed by its name
assert.deepEqual(sameFamily("Lipanthyl 200M", known).map((k) => k.code), ["LIPAN-001"]);

// Markup tiers on the unit cost.
assert.equal(markupFor(1000), 0.15);
assert.equal(markupFor(1000.01), 0.10);
assert.equal(markupFor(5000), 0.10);
assert.equal(markupFor(100_000), 0.07);
assert.equal(markupFor(1_000_000), 0.05);
assert.equal(markupFor(1_000_001), 0.025);

// Real rows of Finance's "Giá thuốc.xlsx" (Detail data): cost, VAT → walk-in, before tax.
// All 290 rows were checked equal when this was written.
const rows: [string, number, number, number, number][] = [
  ["AMLOD-001", 1195.985, 0.05, 1316, 1253],
  ["ASPIR-001", 349.59375, 0.05, 402, 383],
  ["RUTIN-001", 639.9864, 0.08, 736, 681],
  ["DAVIT-001", 1193.4, 0.08, 1313, 1216],
  ["EZECE-001", 5979.995, 0.05, 6399, 6094],
  ["VEMLI-001", 44114.98035, 0.05, 47203, 44955],
  ["ORAL--001", 54000, 0.08, 57780, 53500],
];
for (const [code, cost, vat, walkin, beforeTax] of rows) {
  const p = sellingPrice(cost, vat)!;
  assert.equal(p.walkin, walkin, `${code} walk-in`);
  assert.equal(p.beforeTax, beforeTax, `${code} before tax`);
  assert.equal(p.tax, walkin - beforeTax, `${code} tax`);
}
assert.equal(sellingPrice(0), null);       // FLUNA-001 / PREGA-001: no cost yet → no price
assert.equal(sellingPrice(NaN), null);

// The margin Finance's own GM column reads: thin, and gone on dear units.
assert.ok(Math.abs(sellingPrice(349.59375)!.margin - 0.0872) < 0.001);
assert.ok(Math.abs(sellingPrice(5979.995)!.margin - 0.0187) < 0.001);
assert.ok(Math.abs(sellingPrice(500_000)!.margin) < 0.001);      // 5% markup − 5% VAT = nothing
assert.ok(sellingPrice(2_000_000)!.margin < 0);                   // 2.5% markup: a loss

// Procurement's calculator: a quote before VAT per unit is exactly Finance's rule.
assert.equal(priceFromQuote({ price: 5979.995, includesVat: false, vat: 0.05, units: 1 })!.walkin, 6399);
// A box of 30 quoted at 179.400đ before VAT = 5.980đ a unit → same price; the box sells for 30 of them.
const box = priceFromQuote({ price: 179_400, includesVat: false, vat: 0.05, units: 30 })!;
assert.equal(box.walkin, 6399);
assert.equal(box.packWalkin, 6399 * 30);
// The same box quoted WITH 5% VAT: 188.370đ → 179.400đ before VAT → the same price.
assert.equal(priceFromQuote({ price: 188_370, includesVat: true, vat: 0.05, units: 30 })!.walkin, 6399);
// The tier is chosen on the before-VAT unit cost: 1.040đ with VAT = 990,5đ before → 15%.
assert.equal(priceFromQuote({ price: 1040, includesVat: true, vat: 0.05, units: 1 })!.markup, 0.15);
// 8% VAT, 54.000đ before VAT: Finance's rule sells at a 500đ loss.
const gac = priceFromQuote({ price: 54_000, includesVat: false, vat: 0.08, units: 1 })!;
assert.equal(gac.walkin, 57_780);
assert.equal(Math.round(gac.profitPerUnit), -500);
// 0% VAT keeps the whole markup.
assert.equal(priceFromQuote({ price: 10_000, includesVat: false, vat: 0, units: 1 })!.beforeTax, 10_700);
for (const bad of [{ price: 0, units: 1 }, { price: 100, units: 0 }, { price: NaN, units: 1 }])
  assert.equal(priceFromQuote({ ...bad, includesVat: false, vat: 0.05 }), null);

console.log("pharmacy-pricing: ok");
