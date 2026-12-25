/**
 * Product code and selling price on /pharmacy — lib/pharmacy-pricing.ts.
 * Run: npx tsx scripts/pharmacy-pricing.test.mts
 */
import assert from "node:assert/strict";
import { chooseCode, codePrefix, existingProduct, priceFromQuote, isCleanCode, markupFor, maxRetailPrice, nextDrugCode, overDeclared, sameFamily, sellingPrice } from "../src/lib/pharmacy-pricing.ts";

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

// One drug, two vendors = two codes (user, 2026-12-22)
const tardy = [{ code: "TARDY-001", name: "Tardyferon B9" }];
const pickCode = (code: string, vendorId: number | null, sold: Record<string, number[]> = { "TARDY-001": [5] }, live = tardy) =>
  chooseCode({ name: "Tardyferon B9", code, vendorId, live, vendorsOf: (c) => sold[c] ?? [] });
assert.deepEqual(pickCode("TARDY-002", 7), { create: "TARDY-002" });          // the typed code is kept
assert.deepEqual(pickCode("TARDY-001", 7), { create: "TARDY-002" });          // a stale code moves on
assert.deepEqual(pickCode("TARDY-002", 5), { refuse: tardy[0] });             // same vendor: said, never swapped
assert.deepEqual(pickCode("TARDY-001", 5), { reuse: tardy[0] });
assert.deepEqual(pickCode("TARDY-001", 7, {}), { reuse: tardy[0] });          // retry of an unsaved batch
assert.deepEqual(pickCode("TARDY-002", 7, {}), { create: "TARDY-002" });      // made by hand in KiotViet
assert.deepEqual(pickCode("TARDY-002", null), { reuse: tardy[0] });           // an old open page
assert.deepEqual(pickCode("TARDY-001", 5, {}, []), { create: "TARDY-001" });
assert.deepEqual(sameFamily("Oral-B Pro 500", known).map((k) => k.code), ["ORAL--001"]);   // listed by its name
assert.deepEqual(sameFamily("Lipanthyl 200M", known).map((k) => k.code), ["LIPAN-001"]);

// Nghị định 163/2025 tiers, on the purchase price of one unit WITH VAT; 2% above 1 triệu.
assert.equal(markupFor(1000), 0.15);
assert.equal(markupFor(1000.01), 0.10);
assert.equal(markupFor(5000), 0.10);
assert.equal(markupFor(100_000), 0.07);
assert.equal(markupFor(1_000_000), 0.05);
assert.equal(markupFor(1_000_001), 0.02);

// The worked example: 12.713đ with 5% VAT → 13.602,91 → 13.602đ, rounded down.
const ex = maxRetailPrice(12_713, 0.05)!;
assert.equal(ex.markup, 0.07);
assert.equal(ex.walkin, 13_602);
assert.equal(ex.beforeTax, 12_954);
assert.equal(ex.tax, 648);
// A before-VAT cost gets VAT added first: 12.107,62đ + 5% = 12.713đ → same price.
assert.equal(sellingPrice(12_713 / 1.05, 0.05)!.walkin, 13_602);
// The tier is chosen on the VAT-inclusive price: 4.900đ before VAT = 5.145đ with → 7%, not 10%.
assert.equal(sellingPrice(4_900, 0.05)!.markup, 0.07);
// After VAT the pharmacy keeps markup / (1 + markup) of its price, whatever the VAT rate.
assert.ok(Math.abs(ex.margin - 0.07 / 1.07) < 0.001);
assert.ok(Math.abs(sellingPrice(54_000, 0.08)!.margin - 0.07 / 1.07) < 0.001);   // Gạc Đông Pha: no longer a loss
assert.ok(Math.abs(maxRetailPrice(2_000_000, 0.05)!.margin - 0.02 / 1.02) < 0.001);
assert.equal(maxRetailPrice(0), null);
assert.equal(maxRetailPrice(NaN), null);
assert.equal(sellingPrice(NaN), null);

// Never over the maximum, by even half a đồng: Trung Sơn's boxes of 14/12/2026, with VAT.
for (const [box, units, price] of [[8_900, 10, 1_023], [172_400, 6, 30_744], [106_000, 50, 2_332], [120_000, 30, 4_400], [207_000, 14, 15_820]])
  assert.equal(maxRetailPrice(box / units)!.walkin, price, `${box} / ${units}`);
// ... and a price that IS a whole đồng is not lost to float noise.
for (let buy = 100; buy <= 200_000; buy += 100) {
  const exact = (buy * Math.round((1 + markupFor(buy)) * 100)) / 100;
  assert.equal(maxRetailPrice(buy)!.walkin, exact, String(buy));
}

// The DAV declared price caps it too.
assert.ok(overDeclared(13_603, 13_000));
assert.ok(!overDeclared(13_603, 13_603));
assert.ok(!overDeclared(13_603, null));
assert.ok(!overDeclared(13_603, 0));

// Procurement's calculator.
assert.equal(priceFromQuote({ price: 12_713, includesVat: true, vat: 0.05, units: 1 })!.walkin, 13_602);
assert.equal(priceFromQuote({ price: 12_107.62, includesVat: false, vat: 0.05, units: 1 })!.walkin, 13_602);
assert.equal(priceFromQuote({ price: 10_000, includesVat: false, vat: 0, units: 1 })!.walkin, 10_700);
assert.equal(priceFromQuote({ price: 990, includesVat: true, vat: 0.05, units: 1 })!.walkin, 1_138);  // 15%
for (const bad of [{ price: 0, units: 1 }, { price: 100, units: 0 }, { price: NaN, units: 1 }])
  assert.equal(priceFromQuote({ ...bad, includesVat: false, vat: 0.05 }), null);

console.log("pharmacy-pricing: ok");
