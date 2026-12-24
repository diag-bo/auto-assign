/**
 * Danh mục → "Kiểm tra SĐK" — lib/pharmacy-reg-audit.ts.
 * Run: npx tsx scripts/pharmacy-reg-audit.test.mts
 */
import assert from "node:assert/strict";
import { auditProducts, countFlags, inList, namesDiffer, pickSuggestions, suggestKeyword, type DavCandidate, type RegStatus } from "../src/lib/pharmacy-reg-audit.ts";
import { normalizeRegNo, regNoCandidates } from "../src/lib/pharmacy-decree163.ts";

const st = (reg_no: string, license_status: RegStatus["license_status"], dav_product: string | null, license_expires: string | null = null): RegStatus =>
  ({ reg_no, license_status, license_expires, dav_product, status_source: "dav_registry" });

// The real case from batch 1 (14/12/2026): Cegaric 80 on Febuxostat SPM 80's expired number.
const statuses = new Map<string, RegStatus>([
  ["VD-35087-21", st("VD-35087-21", "HET_HIEU_LUC", "Febuxostat SPM 80", "2026-06-03")],
  ["893115383223", st("893115383223", "HIEU_LUC", "Dovocin 750 mg", "2028-10-19")],
  ["893110540824", st("893110540824", "HIEU_LUC", "Lypstaplus 20/10")],
  ["123/2024/ĐKSP", { reg_no: "123/2024/ĐKSP", license_status: "HIEU_LUC", license_expires: null, dav_product: null, status_source: "manual" }],
]);

const rows = auditProducts([
  { code: "OXYGI-001", name: "Oxy già 3% 60ml", onHand: 12, regNo: "" },
  { code: "DOVOC-001", name: "Dovocin 750 mg (Viên)", onHand: 40, regNo: "893115383223" },
  { code: "CEGAR-001", name: "Cegaric 80 (Viên)", onHand: 30, regNo: "VD-35087-21" },
  { code: "TYPO0-001", name: "Gõ nhầm", onHand: 1, regNo: "VD-12A45-21" },
  { code: "NEWVD-001", name: "Thuốc mới", onHand: 5, regNo: "vd 99999/24" },
  { code: "GEFBI-001", name: "Gefbin (Viên)", onHand: 3, regNo: "893110540824" },
  { code: "TPCN0-001", name: "Viên bổ", onHand: 2, regNo: "123/2024/DKSP" },
  { code: "MASK0-001", name: "Khẩu trang", onHand: 100, regNo: "200/2022/PCBA-HN" },
  { code: "CAODC-001", name: "Cao đông y", onHand: 4, regNo: "TCT-00012-19" },
], statuses);

const by = (code: string) => rows.find((r) => r.code === code)!;
assert.equal(by("CEGAR-001").flag, "EXPIRED");
assert.match(by("CEGAR-001").detail, /03\/06\/2026/);
assert.match(by("CEGAR-001").detail, /Febuxostat SPM 80/);
assert.equal(by("DOVOC-001").flag, "OK");                 // "(Viên)" suffix ignored, same name
assert.match(by("DOVOC-001").detail, /19\/10\/2028/);
assert.equal(by("OXYGI-001").flag, "MISSING");
assert.equal(by("TYPO0-001").flag, "MALFORMED");
assert.equal(by("NEWVD-001").flag, "NOT_IN_DAV");
assert.equal(by("NEWVD-001").normalized, "VD-99999-24");
assert.equal(by("GEFBI-001").flag, "NAME_DIFFERS");
assert.equal(by("TPCN0-001").flag, "OK");                 // "DKSP" read as ĐKSP and found
assert.equal(by("MASK0-001").flag, "OK");                 // a device: nothing to look up
assert.equal(by("MASK0-001").category, "MEDICAL_DEVICE");
assert.equal(by("CAODC-001").flag, "NOT_IN_DAV");
assert.match(by("CAODC-001").detail, /YDCT/);

// Worst first, then most stock.
assert.deepEqual(rows.map((r) => r.flag), ["EXPIRED", "NOT_IN_DAV", "NOT_IN_DAV", "MALFORMED", "NAME_DIFFERS", "MISSING", "OK", "OK", "OK"]);
assert.deepEqual(rows.slice(1, 3).map((r) => r.code), ["NEWVD-001", "CAODC-001"]);
assert.deepEqual(countFlags(rows), { EXPIRED: 1, NOT_IN_DAV: 2, MALFORMED: 1, NAME_DIFFERS: 1, MISSING: 1, RENEWED: 0, RENEWING: 0, OK: 3 });

// After migration 20261216090000 the same number reads as renewing (DAV ticks
// "được tiếp tục sử dụng"): sellable, shown as Đang gia hạn, no "new number" hunt.
{
  const renew = new Map<string, RegStatus>([["VD-35087-21", { ...st("VD-35087-21", "HIEU_LUC", "Febuxostat SPM 80", "2026-06-03"),
    renewing: true, renewal_no: "127195/TT90", renewal_received: "2026-08-23" }]]);
  const dav: DavCandidate[] = [{ reg_no: "893110157026", product: "Cegaric 80", strength: "80mg", expires: "2031-08-20" }];
  const [r] = auditProducts([{ code: "CEGAR-001", name: "Cegaric 80 (Viên)", onHand: 30, regNo: "VD-35087-21" }], renew, dav);
  assert.equal(r.flag, "RENEWING");
  assert.match(r.detail, /127195\/TT90/);
  assert.match(r.detail, /23\/08\/2026/);
  assert.match(r.detail, /Febuxostat SPM 80/);   // the name DAV holds, still said
  assert.deepEqual(r.suggest, []);
  // ranked after the problems, before OK
  const two = auditProducts([
    { code: "CEGAR-001", name: "Cegaric 80", onHand: 1, regNo: "VD-35087-21" },
    { code: "DOVOC-001", name: "Dovocin 750 mg", onHand: 99, regNo: "893115383223" },
    { code: "OXYGI-001", name: "Oxy già", onHand: 0, regNo: "" },
  ], new Map([...statuses, ...renew]));
  assert.deepEqual(two.map((x) => x.flag), ["MISSING", "RENEWING", "OK"]);
}

// Name comparison: first word either way, accents and short words aside.
assert.equal(namesDiffer("Cegaric 80", "Febuxostat SPM 80"), true);
assert.equal(namesDiffer("Levofloxacin SPM 500 (Viên)", "Levofloxacin SPM 500"), false);
assert.equal(namesDiffer("Metronidazol 250mg", "Metronidazol 250 mg"), false);
assert.equal(namesDiffer("Thuốc ho Bảo Thanh", "Bảo Thanh"), false);   // DAV's first word inside ours
assert.equal(namesDiffer("", "X"), false);

// PostgREST list: quoted, "/" and Đ encoded, quotes dropped.
assert.equal(inList(["VD-1-20", "123/2024/ĐKSP"]), 'in.("VD-1-20","123%2F2024%2F%C4%90KSP")');

// Live run 2026-12-15: short forms and spacing are not a different name …
assert.equal(namesDiffer("LevoDHG 500", "LevoDHG500"), false);
assert.equal(namesDiffer("Alphachoay (Viên)", "Alphachymotrypsine choay"), false);
// … but a brand carrying a generic's number is.
assert.equal(namesDiffer("FORXIGA 10 (viên)", "Daforx 10"), true);
assert.equal(namesDiffer("LIPITOR 10 (Viên)", "Lipitra 10"), true);

// Typed numbers: Icelandic Ð for Đ, two numbers in one field, a TCCS standard.
assert.equal(normalizeRegNo("QLÐB-624-17"), "QLĐB-624-17");
assert.deepEqual(regNoCandidates("VN-9352-05, VN-9794-10"), ["VN-9352-05", "VN-9794-10"]);
assert.deepEqual(regNoCandidates("VD-1234-20"), ["VD-1234-20"]);
assert.deepEqual(regNoCandidates(""), []);
{
  const st = new Map<string, RegStatus>([["VN-9794-10", { reg_no: "VN-9794-10", license_status: "HIEU_LUC", license_expires: "2027-01-01", dav_product: "Amlor 5mg", status_source: "dav_registry" }]]);
  const out = auditProducts([
    { code: "AMLOR-001", name: "AMLOR 5 TAB (Viên)", onHand: 1, regNo: "VN-9352-05, VN-9794-10" },
    { code: "ORAL--001", name: "Oral-B (Cuộn 50m) (Cuộn)", onHand: 1, regNo: "TCCS 01 :2009/PG" },
    { code: "OPEDU-001", name: "Opedulox 40 (Viên)", onHand: 1, regNo: "QLÐB-624-17" },
  ], st);
  const [amlor, oral, opedu] = ["AMLOR-001", "ORAL--001", "OPEDU-001"].map((c) => out.find((r) => r.code === c)!);
  assert.equal(amlor.flag, "OK");
  assert.equal(amlor.normalized, "VN-9794-10");             // the one DAV holds as valid
  assert.match(amlor.detail, /2 số/);
  assert.equal(oral.flag, "MALFORMED");
  assert.match(oral.detail, /TCCS/);
  assert.equal(opedu.category, "DRUG");                     // no longer "sai mẫu"
}

// The number the box probably carries now: same name, same strengths, no variant.
const dav: DavCandidate[] = [
  { reg_no: "893110123626", product: "Clopistad plus", strength: "75mg; 100mg", expires: "2031-06-16" },
  { reg_no: "VN-20549-17", product: "Diamicron MR", strength: "30mg", expires: "2027-09-23" },
  { reg_no: "VN-12558-11", product: "Diamicron MR", strength: "30mg", expires: null },          // old, undated
  { reg_no: "VN-1-10", product: "Diamicron MR", strength: "30mg", expires: "2025-01-01" },       // past, flag lagging
  { reg_no: "VN-20796-17", product: "Diamicron MR 60mg", strength: "60mg", expires: "2027-09-23" },
  { reg_no: "VN-20517-17", product: "Augmentin 1g", strength: "875mg; 125mg", expires: "2027-12-30" },
  { reg_no: "VN-20169-16", product: "Augmentin 625mg tablet", strength: "500mg; 125mg", expires: "2027-12-30" },
  { reg_no: "001110227726", product: "Crestor 10mg", strength: "10mg", expires: "2031-11-20" },
  { reg_no: "VN-18151-14", product: "Crestor 20mg", strength: "20mg", expires: "2027-04-19" },
  { reg_no: "VD-1-24", product: "Metformin Stella 850", strength: "850mg", expires: "2029-01-01" },
  { reg_no: "VD-2-24", product: "Metformin 850", strength: "850mg", expires: "2030-01-01" },
];
const regs = (name: string, not: string[] = []) => pickSuggestions(name, dav, not, "2026-12-15").map((s) => s.regNo);
assert.equal(suggestKeyword("DIAMICRON MR 30 (Viên)"), "diamicron");
assert.equal(suggestKeyword("5 TAB"), "");
assert.deepEqual(regs("Clopistad 75 (Viên)"), []);                    // "plus" is another product
assert.deepEqual(regs("DIAMICRON MR 30 (Viên)"), ["VN-20549-17"]);
assert.deepEqual(regs("AUGMENTIN 1G (Viên)"), ["VN-20517-17"]);
assert.deepEqual(regs("AUGMENTIN 625 (Viên)"), ["VN-20169-16"]);
assert.deepEqual(regs("CRESTOR 10 (Viên)"), ["001110227726"]);
assert.deepEqual(regs("CRESTOR 10 (Viên)", ["001110227726"]), []);   // its own number is no suggestion
assert.deepEqual(regs("Metformin STELLA 850 (Viên)"), ["VD-1-24", "VD-2-24"]); // the maker's own first
assert.deepEqual(regs("Cegaric 80 (Viên)"), []);
assert.deepEqual(pickSuggestions("Oldie 5", [{ reg_no: "VD-9-10", product: "Oldie", strength: "5mg", expires: null }], [], "2026-12-15").map((s) => s.regNo), ["VD-9-10"]); // undated only when nothing is dated

// A box still printed with the number its licence had before renewal (DAV's "SĐK cũ").
const nx = (old_reg_no: string, product: string, over = {}) => ({ reg_no: "300110035826", old_reg_no, product, expires: "2031-05-29", expired: false, continued: false, withdrawn: false, ...over });
const old = (s: ReturnType<typeof nx>[]) => auditProducts([{ code: "LIPAN-002", name: "Lipanthyl Supra 160mg (Viên)", onHand: 180, regNo: "VN-15514-12" }], new Map(), [], s)[0];
assert.equal(old([nx("VN-15514-12", "Lipanthyl supra 160mg")]).flag, "RENEWED");
assert.match(old([nx("VN-15514-12", "Lipanthyl supra 160mg")]).detail, /300110035826.*29\/05\/2031/);
assert.equal(old([nx("VN-15514-12", "Crestor 10mg")]).flag, "NAME_DIFFERS");           // someone else's old number
assert.equal(old([nx("VN-15514-12", "Lipanthyl supra 160mg", { withdrawn: true })]).flag, "NOT_IN_DAV");
assert.equal(old([]).flag, "NOT_IN_DAV");

console.log("pharmacy-reg-audit: ok");
