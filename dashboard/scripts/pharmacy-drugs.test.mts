/**
 * Adding a drug on /pharmacy — lib/pharmacy-drugs.ts.
 * Run: npx tsx scripts/pharmacy-drugs.test.mts
 */
import assert from "node:assert/strict";
import { davFetchError, boxOptions, packOptions, packFor, unitsPerBox, unitCostFromBox, newRefresh, pageFailed, readRefreshState, refreshDone, REFRESH_PAGE, cleanIngredient, cleanStrength, davOldNumberBody, davPageBody, davRegistryRows, davRequestBody, licenceValid, registryFilter, sellingUnit, drugKey, looksLikeRegNo, matchesDrug, parseDavItems, pgInList, sameDrug, suggestForm, type DrugRow } from "../src/lib/pharmacy-drugs.ts";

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

// A connection DAV never accepted names its reason; any other error keeps its own text.
assert.match(davFetchError(Object.assign(new Error("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } })), /không nhận kết nối.*UND_ERR_CONNECT_TIMEOUT/);
assert.equal(davFetchError(new Error("HTTP 500")), "HTTP 500");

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
assert.deepEqual(items, [{ reg_no: "VN-17205-13", old_reg_no: "", product: "Lipanthyl 200M", ingredient: "Fenofibrate", strength: "200mg", active: "Fenofibrate 200mg",
  dosage_form: "Viên nang cứng", packaging: "Hộp 3 vỉ x 10 viên nang cứng", maker: "Recipharm Fontaine, France", company: "Recipharm Fontaine", country: "France",
  expires: "2027-12-30", expired: false, continued: false, renewal_no: "", renewal_received: null, withdrawn: false }]);

// Cegaric 80's number as DAV answered on 2026-12-16: past its date, renewal filed,
// "được tiếp tục sử dụng" ticked (isDuocPhep) — still valid.
const [renewing] = parseDavItems({ result: { items: [{
  soDangKy: "VD-35087-21", tenThuoc: "Febuxostat SPM 80", isHetHan: true, isDuocPhep: true, isDaRutSoDangKy: null,
  maSoHoSoGiaHan: "127195/TT90", ngayTiepNhanHSGiaHan: "2026-08-23T13:21:47.11+07:00",
  thongTinDangKyThuoc: { ngayHetHanSoDangKy: "2026-06-03T00:00:00+07:00" }, thongTinThuocCoBan: {}, congTySanXuat: {},
}] } });
assert.equal(renewing.expired, true);
assert.equal(renewing.continued, true);
assert.equal(renewing.renewal_no, "127195/TT90");
assert.equal(renewing.renewal_received, "2026-08-23");
assert.equal(licenceValid(renewing), true);
assert.equal(licenceValid({ expired: true, continued: false }), false);
assert.equal(licenceValid({ expired: false, withdrawn: true }), false);
assert.equal(licenceValid({ expired: false }), true);
const [rowRenewing] = davRegistryRows([renewing], "2026-12-16T00:00:00.000Z");
assert.equal(rowRenewing.continued, true);
assert.equal(rowRenewing.renewal_received, "2026-08-23");
assert.equal("otc" in rowRenewing, false);   // a registry page never touches the OTC mark
assert.equal(davRegistryRows([renewing], "2026-12-16T00:00:00.000Z", true)[0].otc, true);
// Lipanthyl Supra as DAV answered on 2026-12-24: renewed under a new number, the old
// one in soDangKyCu. Found by either number; a row repeating its own number has no old one.
assert.deepEqual(davOldNumberBody("vn-15514-12").SoDangKyThuoc, { soDangKyCu: "VN-15514-12" });
const [renewed, same] = parseDavItems({ result: { items: [
  { soDangKy: "300110035826", soDangKyCu: "VN-15514-12", tenThuoc: "Lipanthyl supra 160mg" },
  { soDangKy: "VN-18154-14", soDangKyCu: "VN-18154-14", tenThuoc: "X" },
] } });
assert.equal(renewed.old_reg_no, "VN-15514-12");
assert.equal(same.old_reg_no, "");
const [rowRenewed] = davRegistryRows([renewed], "2026-12-24T00:00:00.000Z");
assert.equal(rowRenewed.old_reg_no, "VN-15514-12");
assert.match(rowRenewed.search, /300110035826.*vn-15514-12/);
// The OTC list = the same endpoint, filtered the way DAV's /congbothuockhongkedon page does.
assert.deepEqual(davPageBody(500, 500, "otc").SoDangKyThuoc, { thongTinThuocCoBan_LoaiThuocId: 1 });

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

// Our DAV copy: one page of the whole registry; rows keyed on số đăng ký.
assert.deepEqual(davPageBody(1000).SoDangKyThuoc, {});
assert.equal(davPageBody(1000).skipCount, 1000);
const at = "2026-12-08T12:00:00.000Z";
const base = { product: "Lipanthyl NT 145mg", active: "Fenofibrat 145mg", ingredient: "Fenofibrat", strength: "145mg", dosage_form: "Viên nén", packaging: "Hộp 3 vỉ x 10 viên", maker: "", company: "Recipharm", country: "Pháp", expires: "2027-01-31", expired: false };
const regRows = davRegistryRows([
  { ...base, reg_no: "vn-17205-13 " },
  { ...base, reg_no: "" },                                // no number: nothing to key on
  { ...base, reg_no: "VN-17205-13", product: "Lipanthyl NT 145" }, // repeated: last wins
  { ...base, reg_no: "VD-1-10", expires: "31/01/2027" },  // not a date: dropped, row kept
], at);
assert.equal(regRows.length, 2);
assert.equal(regRows[0].reg_no, "VN-17205-13");
assert.equal(regRows[0].product, "Lipanthyl NT 145");
assert.equal(regRows[0].search, "lipanthyl nt 145 vn-17205-13 fenofibrat");
assert.equal(regRows[1].expires, null);
assert.equal(regRows[0].refreshed_at, at);

// Every word must match; accents and odd characters never reach the query.
assert.equal(registryFilter("Lipanthyl  145"), "search=ilike.*lipanthyl*&search=ilike.*145*");
assert.equal(registryFilter("Đường *,()"), "search=ilike.*duong*");
assert.equal(registryFilter("VN-17205"), "search=ilike.*vn-17205*");
assert.equal(registryFilter("a"), "");

console.log("pharmacy-drugs: ok");

// ── "Cập nhật DAV" resume point (2026-12-09) ──
{
  const P = REFRESH_PAGE;
  assert.ok(P <= 50, "DAV answers at most 50 rows a page: a larger step skips rows when a page fails");
  let s = { ...newRefresh("2026-12-09T00:00:00.000Z"), next: 2 * P, total: 10 * P };
  // a lone failed page is remembered and skipped
  let f = pageFailed(s, 2 * P, 0);
  assert.equal(f.stop, false);
  assert.deepEqual(f.state.failed, [2 * P]);
  assert.equal(f.state.next, 3 * P);
  // three in a row: DAV is down — those pages go back to "not asked", resume at the first
  s = f.state;
  f = pageFailed(s, 3 * P, 1); s = f.state; assert.equal(f.stop, false);
  f = pageFailed(s, 4 * P, 2);
  assert.equal(f.stop, true);
  assert.equal(f.state.next, 2 * P);
  assert.deepEqual(f.state.failed, []);
  // an earlier, separate failure survives the roll-back
  const t = pageFailed({ ...newRefresh("x"), next: 5 * P, total: 10 * P, failed: [P] }, 5 * P, 0).state;
  const t3 = pageFailed(pageFailed(t, 6 * P, 1).state, 7 * P, 2);
  assert.deepEqual(t3.state.failed, [P]);
  assert.equal(t3.state.next, 5 * P);
  // done = every page read and nothing to retry
  assert.equal(refreshDone({ at: "x", next: 10 * P, total: 10 * P, failed: [] }), true);
  assert.equal(refreshDone({ at: "x", next: 10 * P, total: 10 * P, failed: [P] }), false);
  assert.equal(refreshDone({ at: "x", next: 0, total: 0, failed: [] }), false);
  // what the browser kept
  assert.equal(readRefreshState("garbage"), null);
  assert.equal(readRefreshState(null), null);
  assert.deepEqual(readRefreshState(JSON.stringify({ at: "x", next: 500, total: 9000, failed: [0, "a", -1] })), { at: "x", next: 500, total: 9000, failed: [0] });
}
console.log("refresh resume: ok");

// ── units per box, from DAV's packaging (2026-12-09) ──
assert.equal(unitsPerBox("Hộp 3 vỉ x 10 viên nang cứng"), 30);
assert.equal(unitsPerBox("Hộp 10 ống x 5ml"), 10);
assert.equal(unitsPerBox("Hộp 1 lọ 30 viên"), 30);
assert.equal(unitsPerBox("Hộp 20 gói x 3g"), 20);
assert.equal(unitsPerBox("Chai 100ml"), 1);
assert.equal(unitsPerBox("Tuýp 15g"), 1);
// several box sizes: none is guessed, all are offered (32% of DAV drugs, 2026-12-09)
assert.equal(unitsPerBox("Hộp 2 vỉ x 14 viên; Hộp 10 vỉ x 10 viên"), 0);
assert.deepEqual(boxOptions("Hộp 2 vỉ x 14 viên; Hộp 10 vỉ x 10 viên"), [28, 100]);
assert.deepEqual(boxOptions("Hộp 03 vỉ x 10 viên, Hộp 05 vỉ x 10 viên, Hộp 10 vỉ x 10 viên"), [30, 50, 100]);
// DAV's shorthand: the inner count belongs to every option
assert.deepEqual(boxOptions("Hộp 3 vỉ, 10 vỉ x 10 viên"), [30, 100]);
assert.deepEqual(boxOptions("Hộp 3 vỉ, 6 vỉ, 10 vỉ x 10 viên"), [30, 60, 100]);
assert.deepEqual(boxOptions("Hộp 1 lọ, 10 lọ"), [1, 10]);
// two packagings that hold the same count are one size
assert.equal(unitsPerBox("Hộp 10 vỉ x 10 viên; Chai 100 viên"), 100);
// real DAV spellings
assert.equal(unitsPerBox("Hộp 03 vỉ x 10 viên"), 30);
assert.equal(unitsPerBox("Hộp 1 vỉ  x 10 viên"), 10);
assert.equal(unitsPerBox("Hộp 1 Lọ"), 1);
assert.equal(unitsPerBox("Hộp 10 lọ"), 10);
assert.equal(unitsPerBox("Hộp 1 lọ x 5ml"), 1);
assert.equal(unitsPerBox("Hộp 1 tuýp x 10g"), 1);
assert.equal(unitsPerBox("Hộp 10 gói"), 10);
assert.equal(unitsPerBox("Túi PE hàn kín chứa 50g, 100g, 250g, 500g, 1kg"), 1);
// misreads found on the whole registry (20,184 packagings, 2026-12-09)
// a point or a line break separates sizes; it never multiplies them together
assert.equal(unitsPerBox("Hộp 10 vỉ x 10 viên. Chai 100 viên"), 100);
assert.deepEqual(boxOptions("Hộp 3 vỉ x 10 viên\nHộp 10 vỉ x 10 viên"), [30, 100]);
assert.deepEqual(boxOptions("Hộp 3 vỉ x 10 viên Hộp 6 vỉ x 10 viên"), [30, 60]);
assert.deepEqual(boxOptions("Chai 500 viên và chai 1000 viên"), [500, 1000]);
// a decimal comma is a size, not a separator
assert.equal(unitsPerBox("Hộp 24 gói x 1,5g"), 24);
assert.equal(unitsPerBox("Hộp 5 ống x 2,5ml"), 5);
// a note in brackets is not a count
assert.equal(unitsPerBox("Hộp 1 vỉ 21 viên (11 viên trắng và 10 viên hồng)"), 21);
// a bare number takes the units of the next size
assert.deepEqual(boxOptions("Hộp 2, 3, 5, 10 vỉ x 10 viên"), [20, 30, 50, 100]);
assert.deepEqual(boxOptions("Hộp 10 vỉ x 10 viên; Chai 100, 200, 500 viên"), [100, 200, 500]);
// shorthand borrows from the next size naming that unit, not from the last one
assert.deepEqual(boxOptions("Hộp 2 vỉ, 3 vỉ x 10 viên; Hộp 1 chai 30 viên, 60 viên"), [20, 30, 60]);
// a kit counts its main pack only
assert.equal(unitsPerBox("Hộp 1 lọ bột + 1 ống nước cất pha tiêm 5ml"), 1);
assert.equal(sellingUnit("Hộp 1 lọ bột + 1 ống nước cất pha tiêm 5ml"), "lọ");
// no spaces, DAV's typos and English
assert.equal(unitsPerBox("Hộp 10vỉ x 10viên"), 100);
assert.equal(unitsPerBox("hop 10 vi x 10 vien"), 100);
assert.equal(unitsPerBox("Hộp 6 bơm tiêm x 0,5ml"), 6);
assert.equal(unitsPerBox("Hộp, 3 vỉ x 10 viên"), 30);
// sizes in another unit are another product: only the first unit's sizes
assert.deepEqual(boxOptions("Hộp 20 ống, hộp 24 ống x 5ml, hộp 1 chai x 60ml"), [20, 24]);
assert.equal(sellingUnit("Hộp 3 vỉ x 10 viên, vỉ Alu - PVC"), "viên");
assert.equal(unitsPerBox("Đóng theo lô"), 0);
assert.equal(unitsPerBox(""), 0);
assert.equal(unitCostFromBox(381390, 30), 12713);
assert.equal(unitCostFromBox(381390, 0), 0);
console.log("units per box: ok");
assert.equal(unitsPerBox("Hộp 10 hoàn mềm x 9g"), 10);

// Quy cách is PICKED from the boxes DAV names (user, 2026-12-09)
assert.deepEqual(packOptions("Hộp 3 vỉ, 10 vỉ x 10 viên"), [{ label: "Hộp 3 vỉ x 10 viên", n: 30 }, { label: "Hộp 10 vỉ x 10 viên", n: 100 }]);
assert.deepEqual(packOptions("Hộp 2, 3 vỉ x 10 viên").map((o) => o.label), ["Hộp 2 vỉ x 10 viên", "Hộp 3 vỉ x 10 viên"]);
assert.deepEqual(packOptions("Hộp 1 chai 30 viên, 60 viên").map((o) => o.label), ["Hộp 1 chai 30 viên", "Hộp 1 chai 60 viên"]);
assert.deepEqual(packOptions("- Hộp 3 vỉ x 10 viên\n- Hộp 6 vỉ x 10 viên").map((o) => o.label), ["Hộp 3 vỉ x 10 viên", "Hộp 6 vỉ x 10 viên"]);
// a picked box is one size: its units per box follow without a second pick
assert.equal(unitsPerBox(packOptions("Hộp 3 vỉ, 10 vỉ x 10 viên")[1].label), 100);
// picking a size picks the box only when one box has it
assert.equal(packFor("Hộp 3 vỉ x 10 viên; Hộp 10 vỉ x 10 viên", 30), "Hộp 3 vỉ x 10 viên");
assert.equal(packFor("Hộp 3 vỉ x 10 viên; Hộp 1 lọ 30 viên", 30), "");
console.log("pick quy cách: ok");
