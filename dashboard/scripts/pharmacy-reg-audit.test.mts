/**
 * Danh mục → "Kiểm tra SĐK" — lib/pharmacy-reg-audit.ts.
 * Run: npx tsx scripts/pharmacy-reg-audit.test.mts
 */
import assert from "node:assert/strict";
import { auditProducts, countFlags, inList, namesDiffer, type RegStatus } from "../src/lib/pharmacy-reg-audit.ts";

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
assert.deepEqual(countFlags(rows), { EXPIRED: 1, NOT_IN_DAV: 2, MALFORMED: 1, NAME_DIFFERS: 1, MISSING: 1, OK: 3 });

// Name comparison: first word either way, accents and short words aside.
assert.equal(namesDiffer("Cegaric 80", "Febuxostat SPM 80"), true);
assert.equal(namesDiffer("Levofloxacin SPM 500 (Viên)", "Levofloxacin SPM 500"), false);
assert.equal(namesDiffer("Metronidazol 250mg", "Metronidazol 250 mg"), false);
assert.equal(namesDiffer("Thuốc ho Bảo Thanh", "Bảo Thanh"), false);   // DAV's first word inside ours
assert.equal(namesDiffer("", "X"), false);

// PostgREST list: quoted, "/" and Đ encoded, quotes dropped.
assert.equal(inList(["VD-1-20", "123/2024/ĐKSP"]), 'in.("VD-1-20","123%2F2024%2F%C4%90KSP")');

console.log("pharmacy-reg-audit: ok");
