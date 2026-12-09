/**
 * The ERP import file for new pharmacy items — lib/pharmacy-import.ts.
 * Run: npx tsx scripts/pharmacy-import.test.mts
 */
import assert from "node:assert/strict";
import { batchName, costExVat, displayName, emptyRow, erpCsv, pickIntoRow, matchVendor, parseClipboard, rowProblems, setPasted, type Vendor } from "../src/lib/pharmacy-import.ts";

const vendors: Vendor[] = [
  { id: 1, code: "V000227", name: "Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma)" },
  { id: 2, code: "V001210", name: "Công ty Cổ phần Dược phẩm Liviat" },
  { id: 3, code: null, name: "Công ty Mới" },
];

// Finance's own sample row (LYPST-002), rebuilt byte for byte.
const lyp = { ...emptyRow(), name: "Lypstaplus 20/10", code: "LYPST-002", active: "Rosuvastatin 20mg, Ezetimibe 10mg",
  unit: "Viên", packaging: "Hộp 3 vỉ x 10 viên", vendor_id: 1, cost: "12713", vat: "5" };
assert.equal(costExVat(lyp), 12108);
assert.equal(displayName(lyp), "Lypstaplus 20/10/ROSUVASTATIN 20MG, EZETIMIBE 10MG");
assert.deepEqual(rowProblems(lyp, vendors), []);
const sample = "﻿ExternalID,Stock category,Tag,Item code (*),Display name (*),Unit,Package size (*),Location,Vendor (*),Purchase price (before VAT),VAT rate,Department (*),Lead time delivery (*),COGS account,Asset account,Income account,Gain loss account,Variance account\r\n"
  + 'ITEM_LYPST-002,Pharma,Pharma,LYPST-002,"Lypstaplus 20/10/ROSUVASTATIN 20MG, EZETIMIBE 10MG",Viên,Hộp 3 vỉ x 10 viên,3,V000227 Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma),12108,5%,Branch Operations : Branch Operations General,30,1046,1040,1043,585,585\r\n';
assert.equal(erpCsv([lyp], vendors), sample);

// A vendor with no code yet blocks the row; so does anything mandatory left blank.
assert.deepEqual(rowProblems({ ...lyp, vendor_id: 3 }, vendors), ["mã nhà cung cấp"]);
assert.deepEqual(rowProblems({ ...emptyRow(), vat: "" }, vendors),
  ["tên thuốc", "mã hàng", "hoạt chất", "đơn vị", "quy cách", "nhà cung cấp", "giá mua", "VAT"]);
assert.equal(costExVat({ ...lyp, cost: "10800", vat: "8" }), 10000);

// File name by Vietnam's date: 9 Dec 2026 00:30 VN is still 8 Dec in UTC.
assert.equal(batchName(new Date("2026-12-08T17:30:00Z")), "ERP Pharmacy Import 09.12.26");

// Pasting from Excel: tabs and newlines, a quoted cell may hold a newline.
assert.deepEqual(parseClipboard("a\tb\r\nc\t\"d\ne\"\r\n"), [["a", "b"], ["c", "d\ne"]]);
assert.deepEqual(parseClipboard("x\ty"), [["x", "y"]]);

// A pasted vendor matches by code, label or name, accents and case aside.
assert.equal(matchVendor("V001210", vendors)?.id, 2);
assert.equal(matchVendor("cong ty co phan duoc pham liviat", vendors)?.id, 2);
assert.equal(matchVendor("V000227 Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma)", vendors)?.id, 1);
assert.equal(matchVendor("Không có", vendors), null);
assert.equal(setPasted(emptyRow(), "cost", "12.713 đ", vendors).cost, "12713");
assert.equal(setPasted(emptyRow(), "vat", "5%", vendors).vat, "5");
assert.equal(setPasted(emptyRow(), "rx", "x", vendors).rx, true);
assert.equal(setPasted(emptyRow(), "code", "lypst-002 ", vendors).code, "LYPST-002");

console.log("pharmacy-import: ok");

// ── a DAV pick over another drug starts the row over (user, 2026-12-09) ──
{
  const dav = (reg_no: string, product: string) => ({ reg_no, product, ingredient: "Fenofibrat", strength: "200mg", active: "Fenofibrate 200mg",
    dosage_form: "Viên nang", packaging: "Hộp 3 vỉ x 10 viên nang cứng", maker: "", company: "Recipharm", country: "France", expires: null, expired: false });
  const old = { ...emptyRow(), name: "Old", code: "OLD-001", reg_no: "VN-1", vendor_id: 2, cost: "12000", vat: "8", rx: true, unit: "ống", active: "X 1mg" };
  const other = pickIntoRow(old, dav("VN-2", "Lipanthyl"));
  assert.equal(other.name, "Lipanthyl");
  assert.equal(other.code, "");          // refilled from the new name by the table
  assert.equal(other.vendor_id, null);
  assert.equal(other.cost, "");
  assert.equal(other.vat, "5");
  assert.equal(other.rx, false);
  assert.equal(other.unit, "viên");
  assert.equal(other.active, "Fenofibrate 200mg");
  // the same registration again keeps what was typed
  const same = pickIntoRow(old, dav("vn-1", "Old"));
  assert.equal(same.cost, "12000");
  assert.equal(same.vendor_id, 2);
  assert.equal(same.code, "OLD-001");
  // a fresh row (name typed, nothing picked yet) simply fills
  const fresh = pickIntoRow({ ...emptyRow(), name: "lipan" }, dav("VN-2", "Lipanthyl"));
  assert.equal(fresh.name, "Lipanthyl");
}
console.log("pick over another drug: ok");
