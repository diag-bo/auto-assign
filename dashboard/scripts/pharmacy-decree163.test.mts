/**
 * Registration-number classification and Nghị định 163 sale rules — lib/pharmacy-decree163.ts.
 * Run: npx tsx scripts/pharmacy-decree163.test.mts
 */
import assert from "node:assert/strict";
import {
  categoryLabel, checkSale, classifyRegNo, DIAG_FACILITY, MARKUP_TIERS, normalizeRegNo, onlineEligibility, PORTALS, verificationLinks,
} from "../src/lib/pharmacy-decree163.ts";
import { maxRetailPrice } from "../src/lib/pharmacy-pricing.ts";

// ── Normalisation: one spelling however the invoice wrote it ────────────────
for (const raw of ["VD-12345-20", "VD12345-20", "VD 12345/20", "  vd-12345-20 ", "vd – 12345 – 20", "VD - 12345 - 20", "SĐK: VD-12345-20", "Số ĐK VD 12345 20", "VD 12345 20"]) {
  assert.equal(normalizeRegNo(raw), "VD-12345-20", raw);
}
assert.equal(normalizeRegNo("vn2-123-13"), "VN2-123-13");
assert.equal(normalizeRegNo("VN2 123 13"), "VN2-123-13");
assert.equal(normalizeRegNo("qldb-123-20"), "QLĐB-123-20");       // typed without the Đ
assert.equal(normalizeRegNo("QLĐB 123/20"), "QLĐB-123-20");
assert.equal(normalizeRegNo("GC-0123-11"), "GC-0123-11");          // leading zeros kept
assert.equal(normalizeRegNo("v1234 h12 10"), "V1234-H12-10");
assert.equal(normalizeRegNo("893 1 1 0 0012 24"), "893110001224");  // 12 digits, grouped
assert.equal(normalizeRegNo("893.110.001.224"), "893110001224");
assert.equal(normalizeRegNo("893110001224"), "893110001224");
assert.equal(normalizeRegNo("123/2024/dksp"), "123/2024/ĐKSP");
assert.equal(normalizeRegNo("123 / 2024 / ĐKSP"), "123/2024/ĐKSP");
assert.equal(normalizeRegNo("ĐKSP: 123/2024/ĐKSP"), "123/2024/ĐKSP"); // label in front, not the suffix
assert.equal(normalizeRegNo("45/2019/ATTP XNCB"), "45/2019/ATTP-XNCB");
assert.equal(normalizeRegNo("200/2022/pcba-hn"), "200/2022/PCBA-HN");
assert.equal(normalizeRegNo("VD12 345 20"), "VD12 345 20");        // ambiguous: left alone, not guessed
assert.equal(normalizeRegNo(""), "");
assert.equal(normalizeRegNo(null), "");
assert.equal(normalizeRegNo("   "), "");

// ── 12-digit drug numbers ───────────────────────────────────────────────────
{
  const c = classifyRegNo("893110001224");
  assert.equal(c.category, "DRUG");
  assert.equal(c.form, "NUMERIC_12");
  assert.deepEqual(
    { cc: c.drug!.countryCode, country: c.drug!.country, g: c.drug!.drugGroup, rx: c.drug!.prescription, sc: c.drug!.specialControl, seq: c.drug!.sequence, y: c.drug!.year },
    { cc: "893", country: "Việt Nam", g: "CHEMICAL", rx: "ETC", sc: "NORMAL", seq: "0012", y: 2024 },
  );
  assert.equal(categoryLabel(c), "Thuốc · kê đơn");
}
assert.equal(classifyRegNo("890100123423").drug!.country, "Ấn Độ");   // not only 893
assert.equal(classifyRegNo("880100123423").drug!.country, "Hàn Quốc");
assert.equal(classifyRegNo("690100123423").drug!.country, "Trung Quốc");
assert.equal(classifyRegNo("999100123423").drug!.country, null);      // unknown prefix: code kept, no name
assert.equal(classifyRegNo("999100123423").drug!.countryCode, "999");
assert.equal(classifyRegNo("893200123423").drug!.drugGroup, "HERBAL");
assert.equal(classifyRegNo("893200123423").drug!.traditional, true);
assert.equal(classifyRegNo("893300123423").drug!.drugGroup, "VACCINE");
assert.equal(classifyRegNo("893400123423").drug!.drugGroup, "BIOLOGICAL");
assert.equal(classifyRegNo("893500123423").drug!.drugGroup, "RAW_MATERIAL");
assert.equal(classifyRegNo("893600123423").drug!.drugGroup, "CONTRACT");
assert.equal(classifyRegNo("893700123423").drug!.drugGroup, "TRANSFERRED");
assert.equal(classifyRegNo("893900123423").drug!.drugGroup, "OTHER");

// Real numbers from the first submitted batch (14/12/2026), all on DAV's register.
{
  const dovocin = classifyRegNo("893115383223");                       // levofloxacin: digit 6 = 5
  assert.equal(dovocin.drug!.specialControl, "CONTROLLED");
  assert.equal(dovocin.drug!.controlKind, "cấm dùng trong một số ngành");
  assert.equal(categoryLabel(dovocin), "Thuốc · kê đơn · KSĐB: cấm dùng trong một số ngành");
  assert.equal(dovocin.drug!.year, 2023);
  assert.equal(classifyRegNo("890110416423").drug!.country, "Ấn Độ");   // Toropi 10
  assert.equal(classifyRegNo("893110540824").drug!.specialControl, "NORMAL"); // Gefbin
  const levo = classifyRegNo("893115243700");                          // valid to 2029, ends "00"
  assert.equal(levo.category, "DRUG");
  assert.equal(levo.drug!.year, null);
  assert.deepEqual(levo.warnings, []);
}
assert.equal(classifyRegNo("893100123423").drug!.prescription, "OTC");
{
  const c = classifyRegNo("893113012324");                             // digit 6 = 3: controlled
  assert.equal(c.drug!.specialControl, "CONTROLLED");
  assert.equal(c.drug!.controlCode, 3);
  assert.equal(c.drug!.controlKind, "tiền chất");
  assert.equal(categoryLabel(c), "Thuốc · kê đơn · KSĐB: tiền chất");
}
{
  const c = classifyRegNo("893170012324");                             // digit 5 = 7, digit 6 = 0
  assert.equal(c.category, "DRUG");
  assert.equal(c.drug!.prescription, "UNKNOWN");
  assert.equal(c.warnings.length, 1);
  const d = classifyRegNo("893119012324");                             // digit 6 = 9
  assert.equal(d.drug!.specialControl, "UNKNOWN");
  assert.equal(d.warnings.length, 1);
}
assert.equal(classifyRegNo("89311000122").category, "UNKNOWN");       // 11 digits
assert.equal(classifyRegNo("8931100012245").category, "UNKNOWN");     // 13 digits (a barcode)
assert.equal(classifyRegNo("89311000122A").category, "UNKNOWN");

// ── Legacy drug numbers ─────────────────────────────────────────────────────
for (const [raw, prefix] of [["VD-12345-20", "VD"], ["VN-17205-13", "VN"], ["VS-4321-15", "VS"], ["GC-0123-11", "GC"], ["QLĐB-123-20", "QLĐB"],
  ["TCT-00012-19", "TCT"], ["VCT-555-21", "VCT"], ["QLSP-1001-18", "QLSP"], ["QLVX-77-19", "QLVX"], ["VN2-123-13", "VN"]] as const) {
  const c = classifyRegNo(raw);
  assert.equal(c.category, "DRUG", raw);
  assert.equal(c.form, "LEGACY_DRUG", raw);
  assert.equal(c.drug!.prefix, prefix, raw);
}
assert.equal(classifyRegNo("VD12345-20").regNo, "VD-12345-20");
assert.equal(classifyRegNo("vd 12345/20").category, "DRUG");
assert.equal(classifyRegNo("VD-12345-20").drug!.year, 2020);
assert.equal(classifyRegNo("VD-12345-99").drug!.year, 1999);
assert.equal(classifyRegNo("VN-17205-13").drug!.country, null);        // imported: country not in the number
assert.equal(classifyRegNo("VD-12345-20").drug!.prescription, "UNKNOWN"); // legacy numbers do not say
assert.equal(classifyRegNo("VD-12345-20").drug!.specialControl, "UNKNOWN");
assert.equal(classifyRegNo("QLĐB-123-20").drug!.specialControl, "CONTROLLED");
assert.equal(classifyRegNo("TCT-00012-19").drug!.traditional, true);
assert.equal(classifyRegNo("QLSP-1001-18").drug!.drugGroup, "BIOLOGICAL");
for (const raw of ["V1234-H12-10", "VD-1234-H12-10", "VA12-H12-16"]) {
  const c = classifyRegNo(raw);
  assert.equal(c.category, "DRUG", raw);
  assert.equal(c.form, "LEGACY_HERBAL", raw);
  assert.equal(c.drug!.traditional, true, raw);
}
// Malformed legacy numbers.
for (const raw of ["VD-12345", "VD--20", "VD-1234567-20", "VD-12345-2020", "VX-123-20", "VD12 345 20", "VD-ABC-20", "12345-20"]) {
  assert.equal(classifyRegNo(raw).category, "UNKNOWN", raw);
  assert.equal(classifyRegNo(raw).form, "MALFORMED", raw);
}

// ── Supplements ─────────────────────────────────────────────────────────────
{
  const c = classifyRegNo("123/2024/ĐKSP");
  assert.equal(c.category, "SUPPLEMENT");
  assert.equal(c.form, "ĐKSP");
  assert.equal(c.drug, null);
}
assert.equal(classifyRegNo("123/2024/DKSP").category, "SUPPLEMENT");    // no accent
assert.equal(classifyRegNo(" 5678/2023/đksp ").form, "ĐKSP");
assert.equal(classifyRegNo("45/2019/ATTP-XNCB").form, "ATTP_XNCB");
assert.equal(classifyRegNo("45/2019/ATTP XNCB").form, "ATTP_XNCB");
assert.equal(classifyRegNo("01/ABCPHARMA/2023").form, "SELF_DECLARED");
assert.equal(classifyRegNo("02/Công ty Sao Thái Dương/2022").form, "SELF_DECLARED");
assert.equal(categoryLabel(classifyRegNo("01/ABCPHARMA/2023")), "Thực phẩm (tự công bố)");
assert.equal(classifyRegNo("123/24/ĐKSP").category, "UNKNOWN");        // year must be 4 digits
assert.equal(classifyRegNo("/2024/ĐKSP").category, "UNKNOWN");
assert.equal(classifyRegNo("01/2023/2024").category, "UNKNOWN");       // "company" has no letter
assert.equal(classifyRegNo("01/ABC/23").category, "UNKNOWN");

// ── Devices and cosmetics: excluded, checked before anything else ──────────
assert.equal(classifyRegNo("200/2022/PCBA-HN").category, "MEDICAL_DEVICE");
assert.equal(classifyRegNo("200/2022/PCBA-HN").form, "PCBA");
assert.equal(classifyRegNo("1234/2021/PCBPL-BYT").form, "PCBPL");
assert.equal(classifyRegNo("55/2023/PCBB-HCM").form, "PCBB");
assert.equal(classifyRegNo("2200123ĐKLH/BYT-HTTB").category, "MEDICAL_DEVICE");
assert.equal(classifyRegNo("2200123DKLH/BYT-HTTB").form, "ĐKLH");
assert.equal(classifyRegNo("123456/23/CBMP-QLD").category, "COSMETIC");
assert.equal(classifyRegNo("789/21/CBMP-HCM").category, "COSMETIC");
assert.equal(classifyRegNo("200/2022/pcba - hn").category, "MEDICAL_DEVICE");

// ── Empty and junk ──────────────────────────────────────────────────────────
assert.equal(classifyRegNo("").form, "EMPTY");
assert.equal(classifyRegNo(undefined).form, "EMPTY");
assert.equal(categoryLabel(classifyRegNo("")), "Chưa có SĐK");
for (const raw of ["abc", "N/A", "không có", "---", "8931", "ĐKSP"]) assert.equal(classifyRegNo(raw).category, "UNKNOWN", raw);

// ── Sale rules ──────────────────────────────────────────────────────────────
assert.equal(DIAG_FACILITY, "HOSPITAL_RETAIL");
// The cap IS pharmacy-pricing's table — the one the hover card shows. Top tier 2%.
assert.deepEqual(MARKUP_TIERS.map((t) => t.markup), [0.15, 0.10, 0.07, 0.05, 0.02]);

{ // Hospital retail: cap from the VAT-inclusive unit purchase price.
  const ok = checkSale({ regNo: "VD-12345-20", purchaseUnitPrice: 12_713, retailPrice: 13_602 });
  assert.equal(ok.decree163, true);
  assert.equal(ok.markup, 0.07);
  assert.equal(ok.maxRetailPrice, maxRetailPrice(12_713)!.walkin);
  assert.equal(ok.maxRetailPrice, 13_602);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.duties, ["PRICE_TAG"]);
  const over = checkSale({ regNo: "VD-12345-20", purchaseUnitPrice: 12_713, retailPrice: 13_603 });
  assert.equal(over.ok, false);
  assert.equal(over.issues[0].code, "OVER_MARKUP_CAP");
}
// Every tier, at and just above each boundary.
for (const [buy, markup] of [[1_000, 0.15], [1_001, 0.10], [5_000, 0.10], [5_001, 0.07], [100_000, 0.07], [100_001, 0.05], [1_000_000, 0.05], [1_000_001, 0.02]] as const) {
  assert.equal(checkSale({ regNo: "893110001224", purchaseUnitPrice: buy }).markup, markup, String(buy));
}
assert.equal(checkSale({ regNo: "893110001224", purchaseUnitPrice: 2_000_000 }).maxRetailPrice, 2_040_000);
assert.equal(checkSale({ regNo: "893110001224", purchaseUnitPrice: 800 }).maxRetailPrice, 920);
{ // No purchase price: warned, not blocked.
  const r = checkSale({ regNo: "893110001224", retailPrice: 5_000 });
  assert.equal(r.ok, true);
  assert.equal(r.issues[0].code, "NO_PURCHASE_PRICE");
  assert.equal(r.maxRetailPrice, null);
}
{ // The declared retail price caps too, under the markup cap.
  const r = checkSale({ regNo: "893110001224", purchaseUnitPrice: 10_000, retailPrice: 10_600, declaredRetailPrice: 10_500 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues.map((i) => i.code), ["OVER_DECLARED_RETAIL"]);
  assert.ok(r.duties.includes("SELL_AT_OR_BELOW_DECLARED"));
}
{ // Private retail: no markup cap, price tag + declared price only.
  const r = checkSale({ regNo: "893110001224", facility: "PRIVATE_RETAIL", purchaseUnitPrice: 10_000, retailPrice: 50_000 });
  assert.equal(r.ok, true);
  assert.equal(r.maxRetailPrice, null);
  assert.deepEqual(r.duties, ["PRICE_TAG"]);
  assert.equal(checkSale({ regNo: "893110001224", facility: "PRIVATE_RETAIL", retailPrice: 50_000, declaredRetailPrice: 40_000 }).ok, false);
}
{ // Wholesale: declared ceiling, and >30% over the tender average.
  const base = { regNo: "VN-17205-13", facility: "WHOLESALE" as const };
  assert.deepEqual(checkSale({ ...base, wholesalePrice: 100 }).issues.map((i) => i.code), ["NO_WHOLESALE_CEILING"]);
  assert.equal(checkSale({ ...base, wholesalePrice: 100, declaredWholesaleCeiling: 100 }).ok, true);
  assert.deepEqual(checkSale({ ...base, wholesalePrice: 101, declaredWholesaleCeiling: 100 }).issues.map((i) => i.code), ["OVER_WHOLESALE_CEILING"]);
  assert.deepEqual(checkSale({ ...base, wholesalePrice: 130, declaredWholesaleCeiling: 200, tenderAveragePrice: 100 }).issues, []);
  const flagged = checkSale({ ...base, wholesalePrice: 131, declaredWholesaleCeiling: 200, tenderAveragePrice: 100 });
  assert.deepEqual(flagged.issues.map((i) => i.code), ["OVER_TENDER_AVERAGE"]);
  assert.equal(flagged.ok, true);                                      // a flag, not a block
  assert.deepEqual(flagged.duties, []);
}
{ // Not a drug: outside Nghị định 163 — no cap, no issue, whatever the price.
  for (const reg of ["123/2024/ĐKSP", "200/2022/PCBA-HN", "123456/23/CBMP-QLD", "01/ABCPHARMA/2023"]) {
    const r = checkSale({ regNo: reg, purchaseUnitPrice: 10_000, retailPrice: 99_000 });
    assert.equal(r.decree163, false, reg);
    assert.equal(r.ok, true, reg);
    assert.equal(r.maxRetailPrice, null, reg);
    assert.deepEqual(r.issues, [], reg);
  }
}
{ // Unknown number: warned; online refused.
  const r = checkSale({ regNo: "abc", purchaseUnitPrice: 10_000, retailPrice: 99_000 });
  assert.equal(r.decree163, false);
  assert.equal(r.issues[0].code, "NOT_CLASSIFIED");
  assert.equal(r.online.allowed, false);
}
// Licence expired blocks the sale.
assert.equal(checkSale({ regNo: "VD-12345-20", license: "HET_HIEU_LUC" }).ok, false);
assert.equal(checkSale({ regNo: "VD-12345-20", license: "HIEU_LUC", purchaseUnitPrice: 1000 }).ok, true);
// A classification can be passed in instead of the text.
assert.equal(checkSale({ regNo: classifyRegNo("893110001224"), purchaseUnitPrice: 800 }).markup, 0.15);

// ── Online checkout ────────────────────────────────────────────────────────
assert.equal(onlineEligibility(classifyRegNo("893100123423")).allowed, true);    // OTC, normal
assert.equal(onlineEligibility(classifyRegNo("893110123423")).allowed, false);   // ETC
assert.equal(onlineEligibility(classifyRegNo("893110123423"), true).allowed, false); // ETC even if someone ticked OTC
assert.equal(onlineEligibility(classifyRegNo("893103123423")).allowed, false);   // OTC but controlled
assert.equal(onlineEligibility(classifyRegNo("VD-12345-20")).allowed, false);    // legacy: unknown until checked
assert.equal(onlineEligibility(classifyRegNo("VD-12345-20"), true).allowed, true); // on DAV's OTC list
assert.equal(onlineEligibility(classifyRegNo("QLĐB-123-20"), true).allowed, false);
assert.equal(onlineEligibility(classifyRegNo("123/2024/ĐKSP")).allowed, true);   // not a drug
assert.equal(onlineEligibility(classifyRegNo("")).allowed, false);
assert.equal(checkSale({ regNo: "893100123423" }).online.allowed, true);

// ── Where to check ─────────────────────────────────────────────────────────
{
  const l = verificationLinks(classifyRegNo("vd 12345/20"));
  assert.equal(l[0].url, PORTALS.davDrugs);
  assert.equal(l[0].paste, "VD-12345-20");
  assert.ok(l.some((x) => x.url === PORTALS.davOtc));
  assert.ok(l.some((x) => x.url === PORTALS.davPrices));
}
assert.ok(!verificationLinks(classifyRegNo("893110123423")).some((x) => x.url === PORTALS.davOtc)); // ETC: no OTC page
assert.equal(verificationLinks(classifyRegNo("TCT-00012-19"))[0].url, PORTALS.ydct);
assert.equal(verificationLinks(classifyRegNo("893200123423"))[0].url, PORTALS.ydct);
assert.deepEqual(verificationLinks(classifyRegNo("123/2024/ĐKSP")).map((x) => x.url), [PORTALS.vfaDksp, PORTALS.vfaRecall]);
assert.deepEqual(verificationLinks(classifyRegNo("45/2019/ATTP-XNCB")).map((x) => x.url), [PORTALS.vfaLegacy, PORTALS.vfaRecall]);
assert.deepEqual(verificationLinks(classifyRegNo("200/2022/PCBA-HN")), []);
assert.deepEqual(verificationLinks(classifyRegNo("abc")), []);

console.log("pharmacy-decree163: ok");
