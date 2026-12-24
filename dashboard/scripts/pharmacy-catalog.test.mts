/**
 * A batch-created drug's Danh mục entry — catalogFields in lib/pharmacy-catalog.ts.
 * Run: npx tsx scripts/pharmacy-catalog.test.mts
 */
import assert from "node:assert/strict";
import { catalogFields, movedCodes, rxNamesFor } from "../src/lib/pharmacy-catalog.ts";

const forms = ["oral solid", "oral liquid", "topical"];

// A DAV pick: its split fields, the form mapped onto one already in use.
assert.deepEqual(catalogFields({ ingredient: "Fenofibrate 145mg", strength: "Fenofibrate 145mg", active: "Fenofibrate 145mg", dosage_form: "Viên nén bao phim" }, forms),
  { ingredient: "Fenofibrate", strength: "145mg", form: "oral solid" });
console.log("dav pick: ok");

// Typed by hand: "Hoạt chất, hàm lượng" is split the same way; no form known.
assert.deepEqual(catalogFields({ active: "Paracetamol 500mg" }, forms), { ingredient: "Paracetamol", strength: "500mg", form: "" });
console.log("typed: ok");

// No amount anywhere: no strength, rather than the ingredient twice.
assert.deepEqual(catalogFields({ active: "Gạc vô trùng" }, forms), { ingredient: "Gạc vô trùng", strength: "", form: "" });
// Nothing at all: no ingredient, so the caller adds nothing.
assert.equal(catalogFields({}, forms).ingredient, "");
console.log("empty: ok");

// A code KiotViet gives to a new product leaves the old row, with its drug if it is the same drug.
const held = [{ kiotviet_id: 1, code: "PROPR-001", name: "Propranolol (Viên)", drug_id: 7 }, { kiotviet_id: 2, code: "TOROP-001", name: "Toropi 10 (Viên)", drug_id: 8 }];
assert.deepEqual(movedCodes(held, [{ id: 9, code: "PROPR-001", name: "Propranolol (Viên)" }, { id: 2, code: "TOROP-001", name: "Toropi 10 (Viên)" }]),
  [{ from: 1, to: 9, parked: "PROPR-001-OLD-1", drug_id: 7 }]);
assert.equal(movedCodes(held, [{ id: 9, code: "PROPR-001", name: "Khác (Viên)" }])[0].drug_id, null);
console.log("moved code: ok");

// Prescribed names it clears: its own name, or ingredient + strength both matching.
const review = [
  { written_key: "a", name: "TOROPI 10", ingredient: "", dosage: "" },
  { written_key: "b", name: "Lipanthyl 145", ingredient: "fenofibrat", dosage: "145 mg" },
  { written_key: "c", name: "Lipanthyl", ingredient: "Fenofibrate", dosage: "145 mg" },
  { written_key: "d", name: "Feno", ingredient: "Fenofibrate", dosage: "" },
  { written_key: "e", name: "Feno 200", ingredient: "Fenofibrate", dosage: "200mg" },
];
assert.deepEqual(rxNamesFor(review, "Toropi 10", { ingredient: "Rosuvastatin", strength: "10mg" }), ["a"]);
assert.deepEqual(rxNamesFor(review, "Fenosup", { ingredient: "Fenofibrate", strength: "145mg" }), ["c"]);
// no strength on the drug: only the name can match
assert.deepEqual(rxNamesFor(review, "Fenosup", { ingredient: "Fenofibrate", strength: "" }), []);
console.log("rx names: ok");

// The picker's order: plainly this product, then same ingredient, then same first word.
import { rxScore } from "../src/lib/pharmacy-rx-match.ts";
const drug = { ingredient: "Fenofibrate", strength: "145mg" };
assert.equal(rxScore(review[2], "Fenosup", drug), 3);           // same ingredient + strength
assert.equal(rxScore(review[4], "Fenosup", drug), 2);           // same ingredient, 200mg
assert.equal(rxScore({ written_key: "x", name: "Fenosup Lidose", ingredient: "", dosage: "" }, "Fenosup 160", drug), 1);
assert.equal(rxScore(review[0], "Fenosup", drug), 0);
console.log("rx order: ok");
