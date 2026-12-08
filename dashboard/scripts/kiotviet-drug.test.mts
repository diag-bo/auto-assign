/**
 * Creating a drug in KiotViet — lib/kiotviet-drug.ts.
 * Run: npx tsx scripts/kiotviet-drug.test.mts
 */
import assert from "node:assert/strict";
import { addManyParts, countryCode, newDrugProblem, type NewKiotDrug } from "../src/lib/kiotviet-drug.ts";

const lyp: NewKiotDrug = {
  code: "LYPST-003", name: "Lypstaplus 20/10", unit: "viên", basePrice: 13603, regNo: "890110192823",
  ingredient: "Rosuvastatin, Ezetimibe", strength: "Rosuvastatin 20mg; Ezetimibe 10mg", packaging: "Hộp 3 vỉ x 10 viên",
  manufacturer: "Medreich Limited", country: "India", prescription: true,
};

// The parts come in the web app's order, and the product rides inside ListProductsString.
const parts = addManyParts(lyp, 501132223);
assert.deepEqual(parts.map(([k]) => k), [
  "ListBranchsSelected", "isAddFromOtherForm", "ListProductsString", "CloneProductId", "DeletedImageId",
  "ProductImageSuggestUrl", "IsRetailerMedicine", "DrugCode", "DrugUnit", "PackagingSpecifications",
  "ManufacturerCode", "CountryCode", "DrugGroupCode", "PrescriptionStatus", "Routes", "IsUpdateAllSystem",
  "BranchForProductCostss",
]);
const p = JSON.parse(Object.fromEntries(parts).ListProductsString)[0];
assert.equal(p.Code, "LYPST-003");
assert.equal(p.Name, "Lypstaplus 20/10");
assert.equal(p.Unit, "Viên");                 // KiotViet capitalises the unit
assert.equal(p.BasePrice, 13603);
assert.equal(p.Cost, 0);                      // cost comes from the purchase receipt
assert.equal(p.RegistrationNo, "890110192823");
assert.equal(p.MedicineCode, "890110192823"); // the registry pick sets all three to the SĐK
assert.equal(p.DrugCode, "890110192823");
assert.equal(p.CountryCode, "IN");
assert.equal(p.PrescriptionStatus, 1);
assert.equal(p.RepeatGuarantee.RetailerId, 501132223);
assert.equal(Object.fromEntries(parts).PrescriptionStatus, "1");
assert.equal(Object.fromEntries(parts).DrugGroupCode, "1");

// No SĐK: a free product, no registry group.
const free = Object.fromEntries(addManyParts({ ...lyp, regNo: "", prescription: false }, 1));
assert.equal(free.DrugGroupCode, "");
assert.equal(free.PrescriptionStatus, "0");

// Countries in English or Vietnamese, accents aside; unknown → "".
assert.equal(countryCode("Hy Lạp"), "GR");
assert.equal(countryCode("Taiwan (Province of China)"), "TW");
assert.equal(countryCode(" việt  nam "), "VN");
assert.equal(countryCode("Atlantis"), "");

// Refusals.
assert.equal(newDrugProblem(lyp), "");
assert.match(newDrugProblem({ ...lyp, basePrice: 0 }), /Giá bán/);
assert.match(newDrugProblem({ ...lyp, basePrice: 13603.5 }), /Giá bán/);
assert.match(newDrugProblem({ ...lyp, unit: " " }), /đơn vị/);
assert.match(newDrugProblem({ ...lyp, code: "lypst 3" }), /Mã hàng/);

console.log("kiotviet-drug ok");
