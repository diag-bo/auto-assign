/**
 * Adding a drug on /pharmacy — lib/pharmacy-drugs.ts.
 * Run: npx tsx scripts/pharmacy-drugs.test.mts
 */
import assert from "node:assert/strict";
import { cacheFilter, cacheRows, cleanIngredient, cleanStrength, davRequestBody, fromCacheRow, sellingUnit, toCacheRow, drugKey, looksLikeRegNo, matchesDrug, parseDavItems, pgInList, sameDrug, suggestForm, type DrugRow } from "../src/lib/pharmacy-drugs.ts";

// One drug = ingredient + strength + form, spacing and case aside; judged on the
// columns, so a seeded row whose drug_key is spelled another way still counts.
const rows: DrugRow[] = [
  { id: 1, drug_key: "fenofibrate|145mg|oral solid", ingredient: "Fenofibrate", strength: "145mg", form: "oral solid", stock_policy: "stock", proposed_product: null },
  { id: 2, drug_key: "seed-format-differs", ingredient: "Metformin", strength: "500mg", form: "oral solid", stock_policy: "stock", proposed_product: "Glucophage 500" },
];
assert.equal(drugKey(" Fenofibrate ", "145 mg", "Oral  Solid"), "fenofibrate|145 mg|oral solid");
assert.equal(sameDrug(rows, "FENOFIBRATE", "145mg", "oral  solid")?.id, 1);
assert.equal(sameDrug(rows, "metformin", "500mg", "Oral solid")?.id, 2);
assert.equal(sameDrug(rows, "Fenofibrate", "200mg", "oral solid"), undefined);

// Search ignores accents and needs every word.
assert.ok(matchesDrug(rows[1], "glucophage 500"));
assert.ok(matchesDrug({ ingredient: "Paracetamol", strength: "500mg", form: "viên sủi", proposed_product: null }, "vien sui"));
assert.ok(!matchesDrug(rows[0], "fenofibrate 200"));

// A registration number is looked up as one; anything else by product name.
for (const r of ["VN-17205-13", "539110009825", "VD-12345-10", "893110123423"]) assert.ok(looksLikeRegNo(r), r);
for (const r of ["Lipanthyl", "Lipanthyl NT 145", "panadol 500"]) assert.ok(!looksLikeRegNo(r), r);
assert.deepEqual(davRequestBody("vn-17205-13").SoDangKyThuoc, { soDangKy: "VN-17205-13" });
assert.deepEqual(davRequestBody(" Lipanthyl ").SoDangKyThuoc, { tenThuoc: "Lipanthyl" });

// DAV's answer, as its lookup page received it on 2026-12-07 (trimmed).
const items = parseDavItems({ result: { totalCount: 1, items: [{
  soDangKy: "VN-17205-13", tenThuoc: "Lipanthyl 200M", isHetHan: false,
  thongTinDangKyThuoc: { ngayHetHanSoDangKy: "2027-12-30T00:00:00+07:00" },
  thongTinThuocCoBan: { dangBaoChe: "Viên nang cứng", dongGoi: "Hộp 3 vỉ x 10 viên nang cứng", hamLuong: "Fenofibrate 200mg", hoatChatChinh: "Fenofibrate 200mg" },
  congTySanXuat: { tenCongTySanXuat: "Recipharm Fontaine", nuocSanXuat: "France" },
}] } });
assert.deepEqual(items, [{ reg_no: "VN-17205-13", product: "Lipanthyl 200M", ingredient: "Fenofibrate", strength: "200mg",
  dosage_form: "Viên nang cứng", packaging: "Hộp 3 vỉ x 10 viên nang cứng", maker: "Recipharm Fontaine, France", company: "Recipharm Fontaine", country: "France",
  expires: "2027-12-30", expired: false }]);

// The DAV cache: a row goes in folded for search and comes back as it went in.
const row = toCacheRow(items[0]);
assert.equal(row.reg_no, "VN-17205-13");
assert.equal(row.search_text, "lipanthyl 200m fenofibrate 200mg vn-17205-13 recipharm fontaine");
assert.deepEqual(fromCacheRow(row), items[0]);
assert.equal(fromCacheRow({ ...row, expires: "2020-01-01" }).expired, true); // a stale row still reads as expired
// Each registration number once (a batch upsert refuses the same key twice); no key, not cached.
assert.equal(cacheRows([items[0], { ...items[0], reg_no: "vn-17205-13" }, { ...items[0], reg_no: " " }]).length, 1);
// Search: a registration number exactly, else every word; typed punctuation never reaches the filter.
assert.equal(cacheFilter("vn-17205-13"), "reg_no=eq.VN-17205-13");
assert.equal(cacheFilter("Fénofibrate 200"), "and=(search_text.ilike.*fenofibrate*,search_text.ilike.*200*)");
assert.equal(cacheFilter("a,b)*"), "and=(search_text.ilike.*ab*)");
assert.equal(cacheFilter("* )"), null);
assert.equal(cacheFilter("đường(huyết)"), "and=(search_text.ilike.*duonghuyet*)");

// KiotViet's unit = the innermost unit named in the packaging.
assert.equal(sellingUnit("Hộp 3 vỉ x 10 viên nang cứng"), "viên");
assert.equal(sellingUnit("Hộp 10 ống x 5ml"), "ống");
assert.equal(sellingUnit("Hộp 1 chai 100ml"), "chai");
assert.equal(sellingUnit("Hộp 1 tube 30g"), "tuýp");
assert.equal(sellingUnit("Hộp 20 gói x 3g"), "gói");
assert.equal(sellingUnit(""), "");
assert.deepEqual(parseDavItems(null), []);
assert.equal(cleanStrength("145mg"), "145mg");
assert.equal(cleanStrength("Amoxicilin 500mg; Acid clavulanic 125mg"), "Amoxicilin 500mg; Acid clavulanic 125mg"); // multi: a person tidies
assert.equal(cleanIngredient("Montelukast natri (tương đương 5mg montelukast)"), "Montelukast natri (tương đương 5mg montelukast)");
assert.equal(cleanIngredient("Paracetamol 500 mg"), "Paracetamol");
assert.equal(cleanIngredient("Amoxicilin 500mg, Acid clavulanic 125mg"), "Amoxicilin 500mg, Acid clavulanic 125mg");

// A form is only ever suggested from the forms already in use.
const forms = ["oral solid", "sachet", "oral liquid", "injection"];
assert.equal(suggestForm("Viên nén bao phim", forms), "oral solid");
assert.equal(suggestForm("Thuốc cốm", forms), "sachet");
assert.equal(suggestForm("Siro", forms), "oral liquid");
assert.equal(suggestForm("Bột pha tiêm", forms), "injection");
assert.equal(suggestForm("Kem bôi da", forms), "");
assert.equal(suggestForm("Viên nén", []), "");

// Written keys carry commas, brackets and quotes: every value is quoted.
assert.equal(pgInList(['a,b|x|1', 'say "hi"']), '("a,b|x|1","say \\"hi\\"")');

console.log("pharmacy-drugs: ok");
