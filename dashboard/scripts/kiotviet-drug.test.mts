/**
 * Creating a drug in KiotViet — lib/kiotviet-drug.ts.
 * Run: npx tsx scripts/kiotviet-drug.test.mts
 */
import assert from "node:assert/strict";
import { addManyParts, countryCode, newDrugProblem, oralRoute, ORAL_ROA_ID, type NewKiotDrug } from "../src/lib/kiotviet-drug.ts";

const lyp: NewKiotDrug = {
  code: "LYPST-003", name: "Lypstaplus 20/10", unit: "viên", basePrice: 13603, regNo: "890110192823",
  ingredient: "Rosuvastatin, Ezetimibe", strength: "Rosuvastatin 20mg; Ezetimibe 10mg", packaging: "Hộp 3 vỉ x 10 viên",
  manufacturer: "Medreich Limited", country: "India", prescription: true, dosageForm: "Viên nén bao phim",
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
// The shape KiotViet's own edit form saves (2026-12-15): a drug block flagged by
// IsMedicineProduct, the SĐK in RegistrationNo only — never MedicineCode / DrugCode,
// which tie the product to KiotViet's catalogue and made it drop the block.
assert.equal(p.IsMedicineProduct, true);
assert.equal(p.RegistrationNo, "890110192823");
assert.equal("MedicineCode" in p, false);
assert.equal(p.DrugCode, "");
assert.equal(p.DrugGroupCode, "");
assert.equal(p.ActiveElement, "Rosuvastatin, Ezetimibe");
assert.equal(p.Content, "Rosuvastatin 20mg; Ezetimibe 10mg");
assert.equal(p.PackagingSize, "Hộp 3 vỉ x 10 viên");
assert.equal(p.PackagingSpecifications, "Hộp 3 vỉ x 10 viên");
assert.equal(p.RouteOfAdministration, "Uống");
assert.equal(p.GlobalRoaId, ORAL_ROA_ID);
assert.equal(p.GlobalManufacturerCountryName, "India");
assert.equal(p.GlobalManufacturerCountryId, null); // only Việt Nam's id is known
assert.equal(JSON.parse(Object.fromEntries(addManyParts({ ...lyp, country: "Việt Nam" }, 1)).ListProductsString)[0].GlobalManufacturerCountryId, 15);
assert.equal(p.CountryCode, "IN");
assert.equal(p.PrescriptionStatus, 1);
assert.equal(p.RepeatGuarantee.RetailerId, 501132223);
assert.equal(Object.fromEntries(parts).PrescriptionStatus, "1");
assert.equal(Object.fromEntries(parts).DrugGroupCode, "");
assert.equal(Object.fromEntries(parts).DrugCode, "");

const free = Object.fromEntries(addManyParts({ ...lyp, regNo: "", prescription: false, dosageForm: "" }, 1));
assert.equal(free.PrescriptionStatus, "0");
const fp = JSON.parse(free.ListProductsString)[0];
assert.equal(fp.RouteOfAdministration, "");
assert.equal(fp.GlobalRoaId, null);

// Route: only plainly swallowed forms get "Uống".
for (const f of ["Viên nén bao phim", "Viên nang mềm", "Thuốc bột pha hỗn dịch uống", "Siro", "Dung dịch uống", "Cốm pha hỗn dịch uống"]) assert.equal(oralRoute(f), "Uống", f);
for (const f of ["Dung dịch tiêm", "Thuốc nhỏ mắt", "Viên đặt âm đạo", "Kem bôi da", "Viên ngậm", "Thuốc xịt mũi", "", undefined]) assert.equal(oralRoute(f), "", String(f));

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
