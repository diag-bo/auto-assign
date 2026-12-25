// ── ERP import for new pharmacy items (/pharmacy, "Nhập nhiều thuốc") ────────
// A batch of rows is created in KiotViet one by one, then downloaded as the ERP's
// "Create inventory item" CSV, laid out exactly like Finance's sample (user,
// 2026-12-09: "Create inventory item for new vendor Pharma 1311.csv"). Pure helpers
// only, so scripts/pharmacy-import.test.mts can pin the file offline.

import { prescriptionFromReg } from "@/lib/pharmacy-decree163";
import { maxRetailPrice } from "@/lib/pharmacy-pricing";
import { fold, packOptions, sellingUnit, unitCostFromBox, unitsPerBox, type DavItem } from "@/lib/pharmacy-drugs";

export interface Vendor { id: number; code: string | null; name: string; zalo_group?: string; email?: string }

/** Fired on window after a vendor is added, changed or deleted anywhere on /pharmacy.
 *  The tabs are hidden, never unmounted, so the batch table's vendor picker loads its
 *  list once and would otherwise keep offering a vendor deleted on the "Nhà cung cấp"
 *  tab (user, 2026-12-11). */
export const VENDORS_CHANGED = "pharmacy:vendors-changed";
export const vendorsChanged = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(VENDORS_CHANGED)); };

/** What a row is (user, 2026-12-19): a drug — Nghị định 163 sets its price and its
 *  SĐK comes from DAV — or a TPCN (thực phẩm chức năng) / TBYT (thiết bị, vật tư y
 *  tế), which the decree does not cover: its selling price is typed, it is created in
 *  KiotViet as goods (not a medicine) in its own product group, no kê đơn. */
export type ItemKind = "drug" | "tpcn" | "tbyt";
export const KIND_LABEL: Record<ItemKind, string> = { drug: "Thuốc", tpcn: "TPCN", tbyt: "TBYT" };
export const isDrug = (r: Pick<ImportRow, "kind">) => (r.kind ?? "drug") === "drug";

/** One row of the batch table. Strings, because they come from typing and pasting. */
export interface ImportRow {
  kind: ItemKind;
  name: string;          // Tên thuốc
  code: string;          // Item code = KiotViet Mã hàng
  active: string;        // hoạt chất + hàm lượng, goes after "/" in the display name
  unit: string;          // Đơn vị tính
  packaging: string;     // Package size: the ONE box picked (packOptions), else DAV's text as is
  pack_all: string;      // DAV's packaging as written, every box it names; "" = typed by hand
  vendor_id: number | null;
  box_cost: string;      // buying price of ONE BOX, VAT INCLUDED — what the vendor quotes
  per_box: string;       // selling units in that box; "" = worked out from packaging (unitsPerBox)
  vat: string;           // VAT %, "5"
  reg_no: string;
  rx: boolean;           // thuốc kê đơn (KiotViet only; drugs only)
  sell_price: string;    // TPCN / TBYT only: the selling price of one unit, VAT included, typed
  // Filled by a DAV pick, sent to KiotViet, not to the ERP file.
  ingredient: string; strength: string; company: string; country: string;
  dosage_form: string;   // DAV's Dạng bào chế, for the Danh mục entry the batch makes
  rx_names: string[];    // prescribed names (written_key) this product answers, ticked in "Tên kê đơn"
}

/** A row as kept in the browser or sent back: every field present. A draft from
 *  before 2026-12-09 holds `cost` = one UNIT's price; it reads as a box of 1. */
export function normalizeRow<R extends Partial<ImportRow> & { cost?: string }>(r: R): ImportRow & Omit<R, "cost"> {
  const { cost, ...rest } = r;
  const old = cost !== undefined && rest.box_cost === undefined ? { box_cost: String(cost), per_box: "1" } : {};
  return { ...emptyRow(), ...rest, ...old } as ImportRow & Omit<R, "cost">;
}
export const emptyRow = (): ImportRow => ({
  kind: "drug", name: "", code: "", active: "", unit: "", packaging: "", pack_all: "", vendor_id: null, box_cost: "", per_box: "", vat: "5", reg_no: "", rx: true, sell_price: "",
  ingredient: "", strength: "", company: "", country: "", dosage_form: "", rx_names: [],
});

/** A DAV pick in a row's "Tên thuốc". A DIFFERENT drug starts the row over (user,
 *  2026-12-09): nothing typed for the old drug — code, price, vendor, VAT, unit,
 *  kê đơn — may ride along onto the new one. Re-picking the SAME registration keeps
 *  the row as typed. Only what the pick itself fills is set; the code is filled
 *  afterwards from the new name. */
export function pickIntoRow<R extends ImportRow>(row: R, it: DavItem): R {
  const same = !!row.reg_no.trim() && row.reg_no.trim().toUpperCase() === it.reg_no.trim().toUpperCase();
  const base = (same ? row : { ...row, ...emptyRow() }) as R;
  return {
    ...base, name: it.product, active: it.active || [it.ingredient, it.strength].filter(Boolean).join(" "),
    unit: sellingUnit(it.packaging) || base.unit, reg_no: it.reg_no,
    // the same drug keeps a Quy cách already there — a box picked, or one pasted from
    // the vendor's sheet; DAV's full text is kept beside it to pick from
    packaging: same && base.packaging.trim() ? base.packaging : it.packaging || base.packaging, pack_all: it.packaging,
    ingredient: it.ingredient, strength: it.strength, company: it.company, country: it.country, dosage_form: it.dosage_form,
    // Kê đơn from the number: digit 5 of a 12-digit SĐK, else DAV's OTC list (user, 2026-12-16)
    rx: prescriptionFromReg(it.reg_no, it.otc) ?? base.rx,
  };
}

/** Same on every row (user, 2026-12-09). */
export const ERP_FIXED = {
  stockCategory: "Pharma", tag: "Pharma", location: "3",
  department: "Branch Operations : Branch Operations General", leadTime: "30",
  cogs: "1046", asset: "1040", income: "1043", gainLoss: "585", variance: "585",
} as const;

export const ERP_HEADER = [
  "ExternalID", "Stock category", "Tag", "Item code (*)", "Display name (*)", "Unit", "Package size (*)", "Location",
  "Vendor (*)", "Purchase price (before VAT)", "VAT rate", "Department (*)", "Lead time delivery (*)", "COGS account",
  "Asset account", "Income account", "Gain loss account", "Variance account",
];

const num = (s: string) => Number(String(s).replace(/[^\d.]/g, ""));
export const vatRate = (r: ImportRow) => num(r.vat);
/** Units in a box: typed, else read from the packaging (0 = unknown). */
export const perBox = (r: ImportRow) => num(r.per_box) || unitsPerBox(r.packaging);
/** Buying price of ONE selling unit, VAT included = box price ÷ units per box. Not
 *  rounded: the selling price and the ERP price round once, at the end. */
export const costInclVat = (r: ImportRow) => unitCostFromBox(num(r.box_cost), perBox(r));
/** The ERP wants the price of one unit BEFORE VAT; the row holds a box with VAT. */
export const costExVat = (r: ImportRow) => Math.round(costInclVat(r) / (1 + vatRate(r) / 100));
/** "Lypstaplus 20/10/ROSUVASTATIN 20MG, EZETIMIBE 10MG"; a TPCN / TBYT with no
 *  ingredient typed is its name alone. */
export const displayName = (r: ImportRow) => (r.active.trim() || isDrug(r) ? `${r.name.trim()}/${r.active.trim().toUpperCase()}` : r.name.trim());
/** A TPCN / TBYT's typed selling price of one unit (0 = none). */
export const sellPrice = (r: Pick<ImportRow, "sell_price">) => num(r.sell_price ?? "");
export const vendorLabel = (v: Vendor) => `${v.code ?? ""} ${v.name}`.trim();

/** What stops a row from being submitted, in the words the table shows. */
/** DAV's full packaging to pick a box from: kept by a DAV pick, else the Quy cách
 *  itself when it names several boxes — a row pasted from Excel, or kept from before
 *  the pick list (2026-12-09), gets the same pick list. */
export const packAll = (r: Pick<ImportRow, "pack_all" | "packaging">) => r.pack_all || (packOptions(r.packaging).length > 1 ? r.packaging : "");

export function rowProblems(r: ImportRow, vendors: Vendor[]): string[] {
  const out: string[] = [];
  const drug = isDrug(r);
  if (!r.name.trim()) out.push(drug ? "tên thuốc" : "tên sản phẩm");
  if (!/^[A-Z0-9_-]{3,30}$/.test(r.code.trim())) out.push("mã hàng");
  if (drug && !r.active.trim()) out.push("hoạt chất");
  if (!drug && !(sellPrice(r) > 0)) out.push("giá bán 1 đv");
  if (!r.unit.trim()) out.push("đơn vị");
  if (!r.packaging.trim()) out.push("quy cách");
  else if (packOptions(packAll(r)).length > 1 && r.packaging === packAll(r)) out.push("chọn hộp ở quy cách");
  const v = vendors.find((x) => x.id === r.vendor_id);
  if (!v) out.push("nhà cung cấp");
  else if (!v.code) out.push("mã nhà cung cấp");
  if (!(num(r.box_cost) > 0)) out.push("giá mua 1 hộp");
  else if (!(perBox(r) > 0)) out.push("số đơn vị / hộp");
  const vat = vatRate(r);
  if (!(r.vat.trim() !== "" && vat >= 0 && vat <= 20)) out.push("VAT");
  return out;
}
export const isBlank = (r: ImportRow) => !r.name.trim() && !r.code.trim() && !r.box_cost.trim() && !r.active.trim();

const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export function erpCsv(rows: ImportRow[], vendors: Vendor[]): string {
  const lines = rows.map((r) => {
    const v = vendors.find((x) => x.id === r.vendor_id);
    return [
      `ITEM_${r.code.trim()}`, ERP_FIXED.stockCategory, ERP_FIXED.tag, r.code.trim(), displayName(r), r.unit.trim(),
      r.packaging.trim(), ERP_FIXED.location, v ? vendorLabel(v) : "", String(costExVat(r)), `${vatRate(r)}%`,
      ERP_FIXED.department, ERP_FIXED.leadTime, ERP_FIXED.cogs, ERP_FIXED.asset, ERP_FIXED.income, ERP_FIXED.gainLoss,
      ERP_FIXED.variance,
    ].map(cell).join(",");
  });
  return "﻿" + [ERP_HEADER.map(cell).join(","), ...lines].join("\r\n") + "\r\n";
}

/** The price a patient pays for ONE unit, VAT included, 0 = not known yet: the
 *  Nghị định 163 maximum for a drug, the typed price for a TPCN / TBYT. What the
 *  row's product is created with in KiotViet, and what the price file says. */
export const patientPrice = (r: ImportRow) => (isDrug(r) ? maxRetailPrice(costInclVat(r))?.walkin ?? 0 : sellPrice(r));

/** The price file (user, 2026-12-22: "Gia Thuoc 16.12.csv"): SELLING price of one unit
 *  before and after tax, whole đồng, VAT as a plain number. The sample row
 *  TWYNS-003,15693,16478,5 is a 15,400đ unit at the 7% tier. */
export const PRICE_HEADER = ["sku", "price_before_tax", "price_after_tax", "vat_rate"];
export function priceCsv(rows: ImportRow[]): string {
  const lines = rows.map((r) => {
    const after = patientPrice(r), vat = vatRate(r);
    return [r.code.trim(), String(Math.round(after / (1 + vat / 100))), String(after), String(vat)].map(cell).join(",");
  });
  return [PRICE_HEADER.join(","), ...lines].join("\r\n") + "\r\n";
}
/** What keeps a row out of the price file: only what the file itself says, so a row
 *  still missing its vendor's code or its unit name can go. */
export function priceProblems(r: ImportRow): string[] {
  const shown = new Set(["mã hàng", "giá bán 1 đv", "giá mua 1 hộp", "số đơn vị / hộp", "chọn hộp ở quy cách", "VAT"]);
  // a drug's price comes from its box, a TPCN / TBYT's is typed
  if (!isDrug(r)) for (const k of ["giá mua 1 hộp", "số đơn vị / hộp", "chọn hộp ở quy cách"]) shown.delete(k);
  return rowProblems(r, []).filter((p) => shown.has(p));
}
/** "Gia Thuoc 16.12.26", Vietnam's date. */
export const priceName = (at: Date) => batchName(at).replace("ERP Pharmacy Import", "Gia Thuoc");

/** "ERP Pharmacy Import 09.12.26", Vietnam's date. */
export function batchName(at: Date): string {
  const [y, m, d] = at.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).split("-");
  return `ERP Pharmacy Import ${d}.${m}.${y.slice(2)}`;
}

/** The columns a paste fills, left to right, as the table shows them. */
// The vendor is no column: it is picked ONCE for the whole batch (user, 2026-12-10).
// "rx" is the Loại column (Thuốc kê đơn / không kê đơn / TPCN / TBYT); the typed
// selling price of a TPCN / TBYT comes last so pastes laid out before it still fit.
export const PASTE_COLUMNS = ["name", "code", "active", "unit", "packaging", "per_box", "box_cost", "vat", "reg_no", "rx", "sell_price"] as const;
export type PasteColumn = (typeof PASTE_COLUMNS)[number] | "strength" | "vendor_id";
/** The columns a paste fills from the cell it starts in. "Hàm lượng" (2026-12-21) sits
 *  after Hoạt chất on screen but is no part of a wider paste, so sheets laid out before
 *  it still land right; a paste INTO it goes on to Đơn vị as the table shows. */
export const pasteFrom = (col: PasteColumn): PasteColumn[] => (col === "strength"
  ? ["strength", ...PASTE_COLUMNS.slice(PASTE_COLUMNS.indexOf("unit"))]
  : PASTE_COLUMNS.slice(PASTE_COLUMNS.indexOf(col as (typeof PASTE_COLUMNS)[number])));

/** Excel puts tabs between cells and newlines between rows; a quoted cell may hold
 *  a newline. Trailing empty line dropped. */
export function parseClipboard(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"' && cur === "") quoted = true;
    else if (c === "\t") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim()));
}

/** A pasted vendor: its code ("V001210"), its full label, or its name, accents and case aside. */
export function matchVendor(text: string, vendors: Vendor[]): Vendor | null {
  const t = fold(text);
  if (!t) return null;
  const code = t.match(/^v\d{3,}/)?.[0];
  if (code) return vendors.find((v) => fold(v.code) === code) ?? null;
  return vendors.find((v) => fold(v.name) === t || fold(vendorLabel(v)) === t) ?? null;
}

const YES = new Set(["x", "1", "co", "yes", "true", "ke don", "y", "thuoc ke don", "thuoc - ke don", "thuoc · ke don"]);
/** A pasted Loại: "TPCN", "Thực phẩm chức năng" → tpcn; "TBYT", "Thiết bị / vật tư / dụng cụ y tế" → tbyt; anything else is a drug. */
export function kindOf(value: string): ItemKind {
  const t = fold(value);
  if (/\btpcn\b|thuc pham|bao ve suc khoe/.test(t)) return "tpcn";
  if (/\btbyt\b|thiet bi|vat tu|dung cu|trang thiet bi/.test(t)) return "tbyt";
  return "drug";
}
/** Put one pasted value into a row; a vendor that matches nothing is left unset. */
export function setPasted(r: ImportRow, col: PasteColumn, value: string, vendors: Vendor[]): ImportRow {
  if (col === "vendor_id") return { ...r, vendor_id: matchVendor(value, vendors)?.id ?? null };
  if (col === "rx") { const kind = kindOf(value); return kind === "drug" ? { ...r, kind, rx: YES.has(fold(value)) } : { ...r, kind, rx: false }; }
  if (col === "box_cost" || col === "per_box" || col === "sell_price") return { ...r, [col]: value.replace(/[^\d]/g, "") };
  if (col === "vat") return { ...r, vat: value.replace(/[^\d.]/g, "") };
  if (col === "code") return { ...r, code: value.toUpperCase().replace(/\s+/g, "") };
  return { ...r, [col]: value };
}
