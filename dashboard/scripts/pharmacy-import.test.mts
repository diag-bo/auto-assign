/**
 * The ERP import file for new pharmacy items — lib/pharmacy-import.ts.
 * Run: npx tsx scripts/pharmacy-import.test.mts
 */
import assert from "node:assert/strict";
import { kindOf, isDrug, sellPrice, displayName, batchName, costExVat, costInclVat, displayName, emptyRow, normalizeRow, packAll, perBox, erpCsv, pickIntoRow, matchVendor, parseClipboard, patientPrice, priceCsv, priceName, priceProblems, pasteFrom, PASTE_COLUMNS, rowProblems, setPasted, type Vendor } from "../src/lib/pharmacy-import.ts";

const vendors: Vendor[] = [
  { id: 1, code: "V000227", name: "Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma)" },
  { id: 2, code: "V001210", name: "Công ty Cổ phần Dược phẩm Liviat" },
  { id: 3, code: null, name: "Công ty Mới" },
];

// Finance's own sample row (LYPST-002), rebuilt byte for byte.
const lyp = { ...emptyRow(), name: "Lypstaplus 20/10", code: "LYPST-002", active: "Rosuvastatin 20mg, Ezetimibe 10mg",
  unit: "Viên", packaging: "Hộp 3 vỉ x 10 viên", vendor_id: 1, box_cost: "381390", vat: "5" };
// the vendor's box price ÷ 30 units read from "Hộp 3 vỉ x 10 viên" = 12.713đ a viên
assert.equal(perBox(lyp), 30);
assert.equal(costInclVat(lyp), 12713);
assert.equal(costExVat(lyp), 12108);
assert.equal(displayName(lyp), "Lypstaplus 20/10/ROSUVASTATIN 20MG, EZETIMIBE 10MG");
assert.deepEqual(rowProblems(lyp, vendors), []);
assert.deepEqual(rowProblems({ ...lyp, code: "NABIF-001_NEW" }, vendors), []);   // "_" allowed (user, 2026-12-25)
assert.deepEqual(rowProblems({ ...lyp, code: "NABIF 001" }, vendors), ["mã hàng"]);
const sample = "﻿ExternalID,Stock category,Tag,Item code (*),Display name (*),Unit,Package size (*),Location,Vendor (*),Purchase price (before VAT),VAT rate,Department (*),Lead time delivery (*),COGS account,Asset account,Income account,Gain loss account,Variance account\r\n"
  + 'ITEM_LYPST-002,Pharma,Pharma,LYPST-002,"Lypstaplus 20/10/ROSUVASTATIN 20MG, EZETIMIBE 10MG",Viên,Hộp 3 vỉ x 10 viên,3,V000227 Công ty Cổ phần Dược Liệu Trung Ương 2 (Phytopharma),12108,5%,Branch Operations : Branch Operations General,30,1046,1040,1043,585,585\r\n';
assert.equal(erpCsv([lyp], vendors), sample);

// A vendor with no code yet blocks the row; so does anything mandatory left blank.
assert.deepEqual(rowProblems({ ...lyp, vendor_id: 3 }, vendors), ["mã nhà cung cấp"]);
assert.deepEqual(rowProblems({ ...emptyRow(), vat: "" }, vendors),
  ["tên thuốc", "mã hàng", "hoạt chất", "đơn vị", "quy cách", "nhà cung cấp", "giá mua 1 hộp", "VAT"]);
assert.equal(costExVat({ ...lyp, box_cost: "10800", per_box: "1", vat: "8" }), 10000);
// a typed box size wins over the packaging; an unreadable packaging needs one typed
assert.equal(costInclVat({ ...lyp, per_box: "10" }), 38139);
assert.deepEqual(rowProblems({ ...lyp, packaging: "Đóng theo lô" }, vendors), ["số đơn vị / hộp"]);
assert.deepEqual(rowProblems({ ...lyp, packaging: "Đóng theo lô", per_box: "30" }, vendors), []);
// a price per unit kept by the browser before today reads as a box of 1
const migrated = normalizeRow({ name: "X", cost: "12713" } as never);
assert.equal(migrated.box_cost, "12713");
assert.equal(migrated.per_box, "1");
assert.equal("cost" in migrated, false);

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
assert.equal(setPasted(emptyRow(), "box_cost", "381.390 đ", vendors).box_cost, "381390");
assert.equal(setPasted(emptyRow(), "per_box", "30 viên", vendors).per_box, "30");
assert.equal(setPasted(emptyRow(), "vat", "5%", vendors).vat, "5");
assert.equal(setPasted(emptyRow(), "rx", "x", vendors).rx, true);
assert.equal(setPasted(emptyRow(), "code", "lypst-002 ", vendors).code, "LYPST-002");

// "Hàm lượng" (2026-12-21) never shifts a wider paste; a paste into it goes on to Đơn vị.
assert.deepEqual(pasteFrom("name"), [...PASTE_COLUMNS]);
assert.ok(!pasteFrom("active").includes("strength"));
assert.deepEqual(pasteFrom("strength").slice(0, 3), ["strength", "unit", "packaging"]);
assert.equal(setPasted(emptyRow(), "strength", "20mg", vendors).strength, "20mg");

// The price file: the user's own sample row (2026-12-22), byte for byte: a 15.400đ
// unit at the 7% tier sells at 16.478đ, 15.693đ before 5% VAT.
const twy = { ...lyp, code: "TWYNS-003", box_cost: "431200", per_box: "28" };
assert.equal(patientPrice(twy), 16478);
assert.equal(priceCsv([twy]), "sku,price_before_tax,price_after_tax,vat_rate\r\nTWYNS-003,15693,16478,5\r\n");
// a TPCN sells at its typed price, at its own VAT, whatever it was bought for
const tp = { ...emptyRow(), kind: "tpcn" as const, name: "Canxi D3", code: "CANXI-001", sell_price: "6500", vat: "8" };
assert.ok(priceCsv([tp]).endsWith("\r\nCANXI-001,6019,6500,8\r\n"));
assert.deepEqual(priceProblems(tp), []);
assert.deepEqual(priceProblems({ ...tp, sell_price: "" }), ["giá bán 1 đv"]);
assert.deepEqual(priceProblems({ ...twy, vendor_id: null, unit: "" }), [], "only what the file says holds a row back");
assert.deepEqual(priceProblems({ ...twy, box_cost: "", vat: "" }), ["giá mua 1 hộp", "VAT"]);
assert.deepEqual(priceProblems({ ...twy, per_box: "", packaging: "Đóng theo lô" }), ["số đơn vị / hộp"]);
assert.equal(priceName(new Date("2026-12-15T17:30:00Z")), "Gia Thuoc 16.12.26");

console.log("pharmacy-import: ok");

// ── a DAV pick over another drug starts the row over (user, 2026-12-09) ──
{
  const dav = (reg_no: string, product: string) => ({ reg_no, product, ingredient: "Fenofibrat", strength: "200mg", active: "Fenofibrate 200mg",
    dosage_form: "Viên nang", packaging: "Hộp 3 vỉ x 10 viên nang cứng", maker: "", company: "Recipharm", country: "France", expires: null, expired: false });
  const old = { ...emptyRow(), name: "Old", code: "OLD-001", reg_no: "VN-1", vendor_id: 2, box_cost: "12000", per_box: "4", vat: "8", rx: false, unit: "ống", active: "X 1mg" };
  const other = pickIntoRow(old, dav("VN-2", "Lipanthyl"));
  assert.equal(other.name, "Lipanthyl");
  assert.equal(other.code, "");          // refilled from the new name by the table
  assert.equal(other.vendor_id, null);
  assert.equal(other.box_cost, "");
  assert.equal(other.per_box, "");
  assert.equal(other.vat, "5");
  assert.equal(other.rx, true);           // back to the default: kê đơn
  assert.equal(other.unit, "viên");
  assert.equal(other.active, "Fenofibrate 200mg");
  // the same registration again keeps what was typed
  const same = pickIntoRow(old, dav("vn-1", "Old"));
  assert.equal(same.box_cost, "12000");
  assert.equal(same.per_box, "4");
  assert.equal(same.vendor_id, 2);
  assert.equal(same.code, "OLD-001");
  // a fresh row (name typed, nothing picked yet) simply fills
  const fresh = pickIntoRow({ ...emptyRow(), name: "lipan" }, dav("VN-2", "Lipanthyl"));
  assert.equal(fresh.name, "Lipanthyl");
}
console.log("pick over another drug: ok");

{ // Kê đơn from the number (user, 2026-12-16)
  const dav = (reg_no: string, otc: boolean | null = null) => ({ reg_no, product: "X", ingredient: "", strength: "", active: "", dosage_form: "",
    packaging: "", maker: "", company: "", country: "", expires: null, expired: false, otc });
  assert.equal(pickIntoRow(emptyRow(), dav("890100221626")).rx, false);            // digit 5 = 0: không kê đơn
  assert.equal(pickIntoRow({ ...emptyRow(), rx: false }, dav("893110157026")).rx, true);   // digit 5 = 1: kê đơn
  assert.equal(pickIntoRow(emptyRow(), dav("VD-35087-21", true)).rx, false);       // old number on DAV's OTC list
  assert.equal(pickIntoRow(emptyRow(), dav("VD-35087-21")).rx, true);             // not listed: the default stays
  const kept = { ...emptyRow(), reg_no: "VD-35087-21", rx: false };
  assert.equal(pickIntoRow(kept, dav("VD-35087-21")).rx, false);                  // same drug, nothing said: the tick a person set stays
}
console.log("kê đơn from SĐK: ok");

{ // a DAV pick keeps DAV's full packaging to pick a box from; re-picking the same drug keeps the box picked
  const it = { product: "X", reg_no: "VD-1-23", packaging: "Hộp 3 vỉ, 10 vỉ x 10 viên", ingredient: "", strength: "", company: "", country: "", active: "" } as unknown as Parameters<typeof pickIntoRow>[1];
  const r = pickIntoRow(emptyRow(), it);
  assert.equal(r.pack_all, "Hộp 3 vỉ, 10 vỉ x 10 viên");
  const boxed = { ...r, packaging: "Hộp 10 vỉ x 10 viên" };
  assert.equal(pickIntoRow(boxed, it).packaging, "Hộp 10 vỉ x 10 viên");
  assert.equal(perBox(boxed), 100);
  console.log("pick quy cách row: ok");
}
{ // a box still to pick holds the row; a Quy cách pasted for the same drug survives the DAV pick
  const it = { product: "X", reg_no: "VD-1-23", packaging: "Hộp 3 vỉ, 10 vỉ x 10 viên", ingredient: "", strength: "", company: "", country: "", active: "" } as unknown as Parameters<typeof pickIntoRow>[1];
  const r = pickIntoRow(emptyRow(), it);
  assert.ok(rowProblems(r, []).includes("chọn hộp ở quy cách"));
  assert.ok(!rowProblems({ ...r, packaging: "Hộp 3 vỉ x 10 viên" }, []).includes("chọn hộp ở quy cách"));
  const pasted = { ...emptyRow(), reg_no: "VD-1-23", packaging: "Hộp 3 vỉ x 10 viên nén", per_box: "30" };
  assert.equal(pickIntoRow(pasted, it).packaging, "Hộp 3 vỉ x 10 viên nén");
  assert.equal(pickIntoRow(pasted, it).pack_all, "Hộp 3 vỉ, 10 vỉ x 10 viên");
  console.log("box still to pick: ok");
}
{ // a row with no DAV pick behind it (pasted, or kept from before the pick list) still gets the pick list
  const old = { ...emptyRow(), packaging: "Hộp 3 vỉ, 10 vỉ x 10 viên" };
  assert.equal(packAll(old), "Hộp 3 vỉ, 10 vỉ x 10 viên");
  assert.ok(rowProblems(old, []).includes("chọn hộp ở quy cách"));
  assert.equal(packAll({ ...emptyRow(), packaging: "Hộp 10 vỉ x 10 viên" }), "");
  console.log("old rows pick too: ok");
}

{ // TPCN / TBYT rows (user, 2026-12-19): typed price, no ingredient needed, Loại pasted
  const vendors = [{ id: 1, code: "V001", name: "NCC" }];
  const row = { ...emptyRow(), kind: "tbyt" as const, name: "Bông y tế", code: "BONGY-001", unit: "gói", packaging: "Túi 10 gói", per_box: "10", box_cost: "50000", vendor_id: 1 };
  assert.deepEqual(rowProblems(row, vendors), ["giá bán 1 đv"]);
  assert.deepEqual(rowProblems({ ...row, sell_price: "6500" }, vendors), []);
  assert.deepEqual(rowProblems({ ...row, kind: "drug", sell_price: "6500" }, vendors), ["hoạt chất"]);   // a drug still needs it
  assert.equal(sellPrice({ sell_price: "6500" }), 6500);
  assert.equal(displayName(row), "Bông y tế");
  assert.equal(displayName({ ...row, active: "cotton" }), "Bông y tế/COTTON");
  assert.equal(isDrug(emptyRow()), true);
  assert.equal(kindOf("TPCN"), "tpcn");
  assert.equal(kindOf("Thực phẩm chức năng"), "tpcn");
  assert.equal(kindOf("Vật tư y tế"), "tbyt");
  assert.equal(kindOf("x"), "drug");
  const pasted = setPasted(emptyRow(), "rx", "TBYT", vendors);
  assert.equal(pasted.kind, "tbyt");
  assert.equal(pasted.rx, false);
  const back = setPasted(pasted, "rx", "x", vendors);
  assert.equal(back.kind, "drug");
  assert.equal(back.rx, true);
  assert.equal(setPasted(emptyRow(), "sell_price", "12.000đ", vendors).sell_price, "12000");
  // a draft saved before the column existed reads as a drug
  assert.equal(normalizeRow({ name: "Old" }).kind, "drug");
  // the ERP file takes it like any row
  const csv = erpCsv([{ ...row, sell_price: "6500" }], vendors);
  assert.match(csv, /ITEM_BONGY-001,Pharma,Pharma,BONGY-001,Bông y tế,gói,Túi 10 gói/);
}
console.log("tpcn / tbyt rows: ok");
