import { classifyRegNo, regNoCandidates } from "./pharmacy-decree163";
import { fold } from "./pharmacy-drugs";

// ── Pharmacy revenue split: drug / non-drug ───────────────────────────────────
// The money is Labcenter's payment per order (pharmacy-sales.ts), which names no
// product. The order's items say what was sold, so each payment is shared over its
// items by their value, and the parts always add up to the payment. What cannot be
// told apart is "unknown" and shown as such: never counted as drugs by default.
// Pure: scripts/pharmacy-split.test.mts.

/** Non-drug = TPCN, TBYT, cosmetics (user, 2026-12-22: "its drug and non-drug"). */
export type SaleKind = "drug" | "nonDrug" | "unknown";
export type Split = Record<SaleKind, number>;
export const emptySplit = (): Split => ({ drug: 0, nonDrug: 0, unknown: 0 });

export interface SplitProduct { code: string; regNo: string; category: string }
export interface SaleItem { code: string; amount: number }

/** The items of Labcenter's one-order answer (read 2026-12-22): pharmacy_sku is the
 *  KiotViet code, total the line's value with VAT. Throws when the list is not there,
 *  so a changed layout is not kept as "an order with no items". */
export function itemsOf(answer: unknown): SaleItem[] {
  const lines = (answer as { data?: { order_product_details?: unknown } } | null)?.data?.order_product_details;
  if (!Array.isArray(lines)) throw new Error("Labcenter pharmacy order without order_product_details");
  return (lines as { pharmacy_sku?: string | null; total?: number | string | null; deleted_at?: string | null }[])
    .filter((l) => !l.deleted_at)
    .map((l) => ({ code: String(l.pharmacy_sku ?? ""), amount: Number(l.total) || 0 }));
}

const codeKey = (code: string) => code.trim().toUpperCase();

/** What a KiotViet product is. In order:
 *  1. Loại picked in Thuốc mới (`pickedNonDrug`): a TPCN / TBYT made there carries no SĐK.
 *  2. The registration number, whatever the group: real drugs sit in "Dụng cụ y tế".
 *  3. The group, only where its name settles it. "Thuốc bổ" does not: it holds drugs
 *     and, having no group of their own, TPCN. */
export function saleKind(p: SplitProduct, pickedNonDrug = false): SaleKind {
  if (pickedNonDrug) return "nonDrug";
  const categories = regNoCandidates(p.regNo).map((n) => classifyRegNo(n).category);
  if (categories.includes("DRUG")) return "drug";
  if (categories.some((c) => c !== "UNKNOWN")) return "nonDrug";
  const group = fold(p.category);
  if (group === "thuoc" || group === "thuoc khong ke don") return "drug";
  if (/thuc pham|\btpcn\b|dung cu|thiet bi|vat tu|\btbyt\b|bong bang|chi nha khoa|dung dich ve sinh/.test(group)) return "nonDrug";
  return "unknown";
}

/** Kind by product code. `batches` = the rows of pharmacy_import_batches, latest last. */
export function kindsByCode(products: SplitProduct[], batches: { rows: unknown }[]): Map<string, SaleKind> {
  const nonDrug = new Set<string>();
  for (const b of batches) {
    if (!Array.isArray(b.rows)) continue;
    for (const r of b.rows as { code?: unknown; kind?: unknown }[]) {
      if (typeof r?.code !== "string" || !r.code.trim()) continue;
      if (r.kind === "tpcn" || r.kind === "tbyt") nonDrug.add(codeKey(r.code));
      else nonDrug.delete(codeKey(r.code));
    }
  }
  return new Map(products.map((p) => [codeKey(p.code), saleKind(p, nonDrug.has(codeKey(p.code)))]));
}

/** Share each payment over its order's items. No items, or none with a value: unknown. */
export function splitPayments(
  payments: { orderCode: string; total: number }[],
  itemsByOrder: Map<string, SaleItem[]>,
  kinds: Map<string, SaleKind>
): Split {
  const out = emptySplit();
  for (const p of payments) {
    const byKind = emptySplit();
    let value = 0;
    for (const i of itemsByOrder.get(p.orderCode) ?? []) {
      if (!(i.amount > 0)) continue;
      byKind[kinds.get(codeKey(i.code)) ?? "unknown"] += i.amount;
      value += i.amount;
    }
    if (value <= 0) { out.unknown += p.total; continue; }
    // Rounded to the đồng; the largest part takes the remainder so nothing is lost.
    const order = (Object.keys(byKind) as SaleKind[]).sort((a, b) => byKind[b] - byKind[a]);
    let left = p.total;
    for (const k of order.slice(1)) {
      const part = Math.round((p.total * byKind[k]) / value);
      out[k] += part;
      left -= part;
    }
    out[order[0]] += left;
  }
  return out;
}
