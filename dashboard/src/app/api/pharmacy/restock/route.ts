import { NextRequest, NextResponse } from "next/server";
import { sbPatch, sbSelect, sbSelectAll } from "@/lib/supabase-rest";
import { catalogNewSku } from "@/lib/pharmacy-catalog";
import { missingDrugs, restockLines, vendorsFromBatches, type RestockRow } from "@/lib/pharmacy-restock";
import type { Vendor } from "@/lib/pharmacy-import";

export const runtime = "nodejs";

// ── /api/pharmacy/restock — the "Đặt hàng" tab ───────────────────────────────
// GET: every drug we stock with its suggested order (lib/pharmacy-restock.ts), the
// drugs prescribed but not stocked, the vendors and the orders still open. Read on
// tab open only: no schedule, no polling, nothing from KiotViet or Labcenter (stock
// and prescriptions are the morning sync's, lib/pharmacy-sync.ts).
// PATCH {drug_id, vendor_id|null}: the drug's usual vendor.
// POST {kiotviet_id}: a KiotViet product with no drug in Danh mục, picked in "Thêm
// thuốc cần đặt" (user, 2026-12-14: "Barudon not searchable"), is linked first —
// the same rule as the batch table (lib/pharmacy-catalog.ts: its drug found by
// hoạt chất + hàm lượng, or added) — because an order line needs a drug.

const err = (error: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });
// The view or a column is missing until migration 20261211090000 is run by hand.
const needsMigration = (e: unknown) => /PGRST205|PGRST204|42703|42P01|pharmacy_restock|vendor_id/.test(String(e)) && /HTTP 4\d\d/.test(String(e));

/** An active KiotViet product on no drug yet: searchable, linked when picked. */
export interface UnlinkedSku { kiotviet_id: number; code: string; name: string; unit: string; packaging: string; active_element: string; content: string; on_hand: number }

export interface OpenOrder {
  id: number; vendor_id: number | null; supplier: string; status: string; ordered_on: string; received_on: string | null; created_by: string; po_number: string;
  lines: { id: number; drug_id: number; sku_code: string; product: string; boxes: number | null; per_box: number | null; box_word: string; quantity: number; unit_cost: number | null; line_status: string }[];
}

export async function GET() {
  try {
    const [rows, vendors, batches, orders, synced, unlinked] = await Promise.all([
      sbSelectAll<RestockRow>("pharmacy_restock", "select=*", "drug_id.asc"),
      sbSelect<Vendor>("pharmacy_vendors", "select=id,code,name&order=name.asc"),
      sbSelect<{ rows: unknown }>("pharmacy_import_batches", "select=rows&order=created_at.asc"),
      sbSelect<OpenOrder>("pharmacy_orders",
        "select=id,vendor_id,supplier,status,ordered_on,received_on,created_by,po_number,lines:pharmacy_order_lines(id,drug_id,sku_code,product,boxes,per_box,box_word,quantity,unit_cost,line_status)"
        + "&or=(status.eq.ordered,received_on.gte." + new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10) + ")&order=ordered_on.desc,id.desc&limit=100"),
      sbSelect<{ synced_at: string }>("pharmacy_skus", "select=synced_at&is_active=is.true&order=synced_at.desc&limit=1"),
      sbSelectAll<UnlinkedSku>("pharmacy_skus", "select=kiotviet_id,code,name,unit,packaging,active_element,content,on_hand&drug_id=is.null&is_active=is.true", "kiotviet_id"),
    ]);
    return NextResponse.json({
      lines: restockLines(rows, vendorsFromBatches(batches)),
      missing: missingDrugs(rows),
      vendors,
      orders,
      unlinked,
      rx_until: rows[0]?.rx_until ?? null,
      rx_from: rows[0]?.rx_from ?? null,
      rx_days: rows[0]?.rx_days ?? 0,
      stock_day: rows[0]?.stock_day ?? null,
      stock_synced_at: synced[0]?.synced_at ?? null,
    });
  } catch (e) {
    if (needsMigration(e)) return err("Cần chạy bản cập nhật cơ sở dữ liệu cho tab Đặt hàng", 503, { needs_migration: true });
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}

export async function PATCH(req: NextRequest) {
  const b = await req.json().catch(() => null) as { drug_id?: number; vendor_id?: number | null } | null;
  const drug = Number(b?.drug_id);
  const vendor = b?.vendor_id == null ? null : Number(b.vendor_id);
  if (!Number.isSafeInteger(drug) || drug <= 0) return err("Thiếu thuốc", 400);
  if (vendor !== null && (!Number.isSafeInteger(vendor) || vendor <= 0)) return err("Nhà cung cấp không hợp lệ", 400);
  try {
    if (vendor !== null && !(await sbSelect("pharmacy_vendors", `select=id&id=eq.${vendor}`)).length) return err("Không tìm thấy nhà cung cấp", 404);
    const [d] = await sbPatch<{ id: number }>("pharmacy_drugs", `id=eq.${drug}`, { vendor_id: vendor });
    return d ? NextResponse.json({ ok: true }) : err("Không tìm thấy thuốc", 404);
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { kiotviet_id?: unknown } | null;
  const id = Number(b?.kiotviet_id);
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu sản phẩm", 400);
  try {
    const [s] = await sbSelect<UnlinkedSku & { base_price: number | null; drug_id: number | null }>("pharmacy_skus",
      `select=kiotviet_id,code,name,unit,packaging,active_element,content,on_hand,base_price,drug_id&kiotviet_id=eq.${id}`);
    if (!s) return err("Không tìm thấy sản phẩm", 404);
    if (s.drug_id != null) return NextResponse.json({ drug_id: s.drug_id, added: false });
    const r = await catalogNewSku(
      { id: s.kiotviet_id, code: s.code, name: s.name, unit: s.unit, packaging: s.packaging, basePrice: Number(s.base_price) || 0 },
      { active: s.active_element || s.name, strength: s.content },
      "Gắn từ tab Đặt hàng",
    );
    if ("error" in r) return err(`Chưa gắn được ${s.code}: ${r.error}`, 422);
    return NextResponse.json(r);
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
