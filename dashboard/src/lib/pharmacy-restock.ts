import { packOptions } from "./pharmacy-drugs";
import { normalizeRow, perBox as importPerBox, type ImportRow } from "./pharmacy-import";

// ── Restock: what to order, from prescriptions vs stock ──────────────────────
// /pharmacy → "Đặt hàng" (2026-12-11). Pure: the numbers come from the view
// pharmacy_restock (supabase/pharmacy/migrations/20261211090000_pharmacy_restock.sql).
//
// The rule, one sentence: when a drug's stock plus what is on its way covers less
// than REORDER_WEEKS of prescriptions, order enough to cover COVER_WEEKS, in
// whole boxes. Demand = the last WINDOW_WEEKS of prescription lines (every
// Labcenter vendor, full quantity, as the fill rate counts it), so the weekly rate
// is quantity ÷ the weeks the window really covers (less than 8 only while the
// history is shorter). A drug prescribed
// in fewer than MIN_WEEKS of those weeks gets no suggestion: one big prescription
// would otherwise order a month of a drug nobody asks for again.

export const WINDOW_WEEKS = 8;
export const REORDER_WEEKS = 2;
export const COVER_WEEKS = 4;
export const MIN_WEEKS = 3;

/** Prescribed units a week over a window of `days` days (never less than one week,
 *  so the first day's prescriptions are not read as a week's). */
export const weeklyRate = (qty: number, days: number) => (qty > 0 ? qty / (Math.max(days, 7) / 7) : 0);

export interface RestockSku {
  code: string; name: string; unit: string; packaging: string; active?: string; content?: string; on_hand: number; cost: number | null;
  /** The box picked for this product when it was created in "Thuốc mới" (its import batch row), if it was. */
  saved_pack?: { label: string; n: number };
}
/** One row of the view. */
export interface RestockRow {
  drug_id: number; ingredient: string; strength: string; form: string; stock_policy: string;
  vendor_id: number | null; proposed_product: string | null;
  on_hand: number; on_order: number; qty_56d: number; lines_56d: number; short_56d: number; weeks_with_rx: number;
  skus: RestockSku[]; rx_until: string | null; stock_day: string | null;
  rx_from?: string | null; rx_days?: number;   // the window: the last 56 days (fewer while history is shorter)
}

/** A line of the Đặt hàng table, as the API returns it. */
export interface RestockLine {
  drug_id: number;
  drug: string;              // "Fenofibrate · 145mg · oral solid"
  sku: RestockSku | null;    // the product to order: the one with most on hand
  skus: RestockSku[];        // every active KiotViet product of the drug (to order another one)
  stocked: boolean;          // policy "stock": only these get a suggestion
  vendor_id: number | null;
  vendor_guessed: boolean;   // from a past import batch, not picked on the tab
  on_hand: number; on_order: number;
  weekly: number;            // prescribed units a week
  weeks_left: number | null; // (on hand + coming) ÷ weekly; null = nothing prescribed
  lines: number; short: number; weeks_with_rx: number;
  per_box: number;           // units in one box; 0 = KiotViet's packaging names several sizes or none: a person picks / types it
  pack_saved: boolean;       // per_box is the box picked in "Thuốc mới" for this product
  packs: { label: string; n: number }[]; // the boxes KiotViet's packaging names ("Hộp 3 vỉ x 10 viên" → 30)
  need_units: number;        // units the rule would order (0 = none), so a box picked later still gets a suggestion
  box_word: string;          // "hộp", "chai", "lọ"…
  suggest_boxes: number;     // 0 = nothing to order
  unit_mismatch: boolean;    // KiotViet keeps it in boxes: stock and demand are not in one unit
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const drugLabel = (r: Pick<RestockRow, "ingredient" | "strength" | "form">) => [r.ingredient, r.strength, r.form].filter(Boolean).join(" · ");

/** The word for one box of this packaging: "Hộp 3 vỉ x 10 viên" → "hộp". */
export function boxWord(packaging: string): string {
  const first = packOptions(packaging)[0]?.label ?? packaging;
  const w = first.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return /^(hộp|chai|lọ|tuýp|túi|gói|vỉ|ống|bình|thùng)$/.test(w) ? w : "hộp";
}

/** How a KiotViet product is counted in boxes. A product KiotViet keeps IN boxes
 *  (unit "Hộp") has stock in boxes while prescriptions are in tablets: no
 *  suggestion is made for it (`mismatch`), a person types the boxes, and one
 *  box is one unit. Otherwise the box size comes from KiotViet's packaging only
 *  when it names exactly ONE size; several ("Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x
 *  10 viên") or none give 0, and the line waits for a person to pick or type it
 *  (user, 2026-12-15: the sheet had counted 9 boxes of 30 as 9 tablets). */
export function skuBox(sku: { unit: string; packaging: string; saved_pack?: { label: string; n: number } }): { perBox: number; word: string; mismatch: boolean; packs: { label: string; n: number }[]; saved: boolean } {
  const unit = sku.unit.trim().toLowerCase();
  // A size of 1 is real only when the box IS the selling unit ("Chai 100ml" sold by
  // the Chai); a bare "Hộp" on a product sold by the Viên names no size at all.
  const all = packOptions(sku.packaging).filter((o) => o.n > 0);
  if (/^(hộp|thùng|box)$/.test(unit)) return { perBox: 1, word: unit, mismatch: true, packs: all, saved: false };
  const packs = all.filter((o) => o.n > 1 || o.label.trim().split(/\s+/)[0].toLowerCase() === unit);
  // The box picked in "Thuốc mới" when the product was created there wins (user,
  // 2026-12-15: "unit count should take after what we did with thêm thuốc mới").
  const saved = sku.saved_pack && sku.saved_pack.n > 0 ? sku.saved_pack : null;
  if (saved) {
    const withSaved = packs.some((o) => o.n === saved.n) ? packs : [saved, ...packs];
    return { perBox: saved.n, word: boxWord(saved.label || sku.packaging), mismatch: false, packs: withSaved, saved: true };
  }
  const sizes = [...new Set(packs.map((o) => o.n))];
  return { perBox: sizes.length === 1 ? sizes[0] : 0, word: boxWord(sku.packaging), mismatch: false, packs, saved: false };
}

/** How many prescribed units to order (0 = enough). */
export function needUnits(o: { weekly: number; onHand: number; onOrder: number; weeksWithRx: number }): number {
  if (o.weekly <= 0 || o.weeksWithRx < MIN_WEEKS) return 0;
  const have = Math.max(o.onHand, 0) + Math.max(o.onOrder, 0);
  if (have >= o.weekly * REORDER_WEEKS) return 0;
  return Math.max(o.weekly * COVER_WEEKS - have, 0);
}

/** How many boxes to order. Every input in prescribed units; an unknown box (0) suggests nothing yet. */
export function suggestBoxes(o: { weekly: number; onHand: number; onOrder: number; perBox: number; weeksWithRx: number }): number {
  const need = needUnits(o);
  return need > 0 && o.perBox > 0 ? Math.ceil(need / o.perBox) : 0;
}

/** View rows → the lines of the tab: every drug with a KiotViet product behind
 *  it, so any of them can be added to an order by hand. Only drugs we keep on the
 *  shelf (policy stock) get a suggestion. `pastVendors` = SKU code → vendor, from
 *  the import batches, for a drug nobody has given a vendor yet. */
export function restockLines(rows: RestockRow[], pastVendors: Map<string, number> = new Map(), pastPacks: Map<string, { label: string; n: number }> = new Map()): RestockLine[] {
  const out: RestockLine[] = [];
  for (const r of rows) {
    const skus = (Array.isArray(r.skus) ? r.skus : []).map((s) => (pastPacks.has(s.code) ? { ...s, saved_pack: pastPacks.get(s.code) } : s));
    if (skus.length === 0) continue;
    const stocked = r.stock_policy === "stock";
    const sku = skus[0];
    const { perBox, word, mismatch: unitMismatch, packs, saved } = skuBox(sku);
    const weekly = weeklyRate(n(r.qty_56d), r.rx_days == null ? WINDOW_WEEKS * 7 : n(r.rx_days));
    const onHand = n(r.on_hand), onOrder = n(r.on_order);
    const guessed = r.vendor_id == null ? skus.map((s) => pastVendors.get(s.code)).find((v) => v != null) ?? null : null;
    out.push({
      drug_id: r.drug_id, drug: drugLabel(r), sku, skus, stocked,
      vendor_id: r.vendor_id ?? guessed, vendor_guessed: r.vendor_id == null && guessed != null,
      on_hand: onHand, on_order: onOrder, weekly,
      weeks_left: weekly > 0 ? (onHand + onOrder) / weekly : null,
      lines: n(r.lines_56d), short: n(r.short_56d), weeks_with_rx: n(r.weeks_with_rx),
      per_box: perBox, pack_saved: saved, box_word: word, packs,
      need_units: unitMismatch || !stocked ? 0 : needUnits({ weekly, onHand, onOrder, weeksWithRx: n(r.weeks_with_rx) }),
      suggest_boxes: unitMismatch || !stocked ? 0 : suggestBoxes({ weekly, onHand, onOrder, perBox, weeksWithRx: n(r.weeks_with_rx) }),
      unit_mismatch: unitMismatch,
    });
  }
  // Shelf drugs first, running out first at the top; nothing prescribed last.
  return out.sort((a, b) => Number(b.stocked) - Number(a.stocked) || (a.weeks_left ?? Infinity) - (b.weeks_left ?? Infinity) || b.lines - a.lines);
}

/** "Sắp hết hàng" (user, 2026-12-11): shelf drugs (policy stock) that are out
 *  now, or whose stock + what is coming covers under REORDER_WEEKS of
 *  prescriptions. Shown whether suggestions are on or not. A product KiotViet
 *  counts in boxes is compared in another unit, so only "out" is trusted for it.
 *  Out and prescribed first, then low (fewest weeks first), then out but not
 *  prescribed lately. */
export interface StockWarning { line: RestockLine; level: "out" | "low" }
export function stockWarnings(lines: RestockLine[]): StockWarning[] {
  const out: StockWarning[] = [];
  for (const l of lines) {
    if (!l.stocked) continue;
    if (l.on_hand <= 0) out.push({ line: l, level: "out" });
    else if (!l.unit_mismatch && l.weeks_left !== null && l.weeks_left < REORDER_WEEKS) out.push({ line: l, level: "low" });
  }
  const rank = (w: StockWarning) => (w.level === "out" ? (w.line.lines > 0 ? 0 : 2) : 1);
  return out.sort((a, b) => rank(a) - rank(b) || (a.line.weeks_left ?? Infinity) - (b.line.weeks_left ?? Infinity) || b.line.lines - a.line.lines);
}

/** The same line ordering another KiotViet product of the drug: its box size,
 *  box word and unit follow the product. */
export function withSku(l: RestockLine, code: string): RestockLine {
  const sku = l.skus.find((s) => s.code === code);
  if (!sku || sku.code === l.sku?.code) return l;
  const { perBox, word, mismatch, packs, saved } = skuBox(sku);
  return { ...l, sku, packs, pack_saved: saved, box_word: word, unit_mismatch: mismatch, need_units: mismatch ? 0 : l.need_units, ...boxesFor(l.need_units, perBox, mismatch) };
}

const boxesFor = (need: number, perBox: number, mismatch: boolean) =>
  ({ per_box: perBox, suggest_boxes: !mismatch && need > 0 && perBox > 0 ? Math.ceil(need / perBox) : 0 });

/** The line with the box a person picked or typed: units per box, and the suggestion in those boxes. */
export function withPack(l: RestockLine, perBox: number): RestockLine {
  if (!(perBox > 0) || l.unit_mismatch || perBox === l.per_box) return l;
  return { ...l, pack_saved: false, ...boxesFor(l.need_units, Math.round(perBox), false) };
}

/** The box as the sheet's QUY CÁCH: KiotViet's own label when one matches, else "Hộp/30 viên". */
export function packLabel(l: Pick<RestockLine, "packs" | "per_box" | "box_word" | "unit_mismatch"> & { sku: { unit: string } | null }): string {
  if (l.unit_mismatch) return l.packs.length === 1 ? l.packs[0].label : cap(l.box_word);
  const own = l.packs.filter((p) => p.n === l.per_box);
  if (own.length === 1) return own[0].label;
  return l.per_box > 0 ? `${cap(l.box_word)}/${l.per_box} ${l.sku?.unit.trim().toLowerCase() || "viên"}` : "";
}
const cap = (w: string) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`;

/** Prescribed often, not on our shelf: what keeps the fill rate under 80%. */
export interface MissingDrug { drug_id: number; drug: string; stock_policy: string; proposed_product: string | null; lines: number; qty: number }
export function missingDrugs(rows: RestockRow[], limit = 30): MissingDrug[] {
  return rows
    .filter((r) => (r.stock_policy !== "stock" || !(Array.isArray(r.skus) && r.skus.length)) && r.stock_policy !== "not_stocking" && n(r.lines_56d) > 0)
    .map((r) => ({ drug_id: r.drug_id, drug: drugLabel(r), stock_policy: r.stock_policy, proposed_product: r.proposed_product, lines: n(r.lines_56d), qty: n(r.qty_56d) }))
    .sort((a, b) => b.lines - a.lines)
    .slice(0, limit);
}

/** SKU code → vendor from saved import batches; a later batch wins. */
export function vendorsFromBatches(batches: { rows: unknown }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const b of batches) {
    for (const row of Array.isArray(b.rows) ? b.rows : []) {
      const r = row as { code?: unknown; vendor_id?: unknown };
      const code = String(r.code ?? "").trim();
      const v = Number(r.vendor_id);
      if (code && Number.isSafeInteger(v) && v > 0) m.set(code, v);
    }
  }
  return m;
}

/** SKU code → the box picked for it in "Thuốc mới" (label + units), from saved
 *  import batches; a later batch wins. A row whose box gives no size is skipped. */
export function packsFromBatches(batches: { rows: unknown }[]): Map<string, { label: string; n: number }> {
  const m = new Map<string, { label: string; n: number }>();
  for (const b of batches) {
    for (const row of Array.isArray(b.rows) ? b.rows : []) {
      if (!row || typeof row !== "object") continue;
      const r = normalizeRow(row as Partial<ImportRow>);
      const code = r.code.trim();
      const units = importPerBox(r);
      if (code && units > 0) m.set(code, { label: r.packaging.trim() || `Hộp/${units}`, n: Math.round(units) });
    }
  }
  return m;
}

// ── The order request, in Procurement's own sheet ────────────────────────────
// "Order thuoc final - request.xlsx" (user, 2026-12-11): one sheet per order day,
// named "DD.MM.YYYY", every vendor on it, these twelve columns. Procurement turns
// each vendor's lines into a PO and writes its number under "MÃ".

export interface OrderLine { drug_id: number; sku_code: string; product: string; boxes: number; per_box: number; box_word: string; unit_cost: number | null }

// Their columns, every one worked out rather than typed (155 lines read: 5 with
// SỐ LƯỢNG VIÊN ≠ hộp × quy cách, 16 ticket dates auto-filled a year on per row,
// codes with a stray space or line break), plus the expected cost they never had.
export const SHEET_COLUMNS = ["STT ", "ITEM NAME", "DISPLAY NAME", "THÀNH PHẦN", "SỐ LƯỢNG HỘP", "QUY CÁCH", "SỐ LƯỢNG VIÊN", "DATE TỐI THIỂU", "VENDOR ĐỀ XUẤT", "NGÀY LÀM TICKET", "TÌNH TRẠNG", "MÃ"] as const;


/** "2026-12-11" → "11.12.2026", the sheet's own date style. */
export const sheetDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** A saved line's QUY CÁCH for the sheet, in Procurement's own style "Hộp/30
 *  viên". Never KiotViet's whole multi-size text: that is what made the 15/12
 *  sheet wrong (user). */
export function spec(boxWord: string, perBox: number, unit: string, packaging: string): string {
  if (perBox > 1) return `${cap(boxWord)}/${perBox} ${unit.trim().toLowerCase() || "viên"}`;
  const all = packOptions(packaging);
  return all.length === 1 ? all[0].label : cap(boxWord);
}

export const STATUS_TEXT: Record<string, string> = { ordered: "", received: "Đã nhận", cancelled: "Huỷ", stock_out: "Hết hàng" };

/** The shortest expiry Procurement accepts: the sheet writes the order day one
 *  year on. ponytail: one rule for every drug; the sheet has none written down. */
export const minExpiry = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${Number(iso.slice(0, 4)) + 1}`;

export const orderFileName = (iso: string) => `Order thuoc ${sheetDate(iso)}.xlsx`;

/** An order with its lines, as /api/pharmacy/restock and /api/pharmacy/orders read it. */
export const ORDER_SELECT = "id,vendor_id,supplier,status,ordered_on,received_on,created_by,po_number,lines:pharmacy_order_lines(id,drug_id,sku_code,product,boxes,per_box,box_word,quantity,unit_cost,line_status)";
