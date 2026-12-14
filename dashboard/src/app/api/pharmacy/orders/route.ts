import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbInsert, sbInsertOne, sbPatch, sbSelect } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";
import type { Vendor } from "@/lib/pharmacy-import";
import { ORDER_SELECT } from "@/lib/pharmacy-restock";
import type { OpenOrder } from "@/app/api/pharmacy/restock/route";

// ── /api/pharmacy/orders — order requests from the "Đặt hàng" tab ───────────
// POST {orders: [{vendor_id, lines: [{drug_id, sku_code, product, boxes, per_box,
// box_word}]}]}: one order per vendor, all dated today, which together are that
// day's sheet in Procurement's file (orders/file?date=). What is on an open order
// counts as "đang về" in pharmacy_restock. PATCH {id, po_number}: the PO number
// Procurement gave it. PATCH {id, action: received|cancelled} closes it. PATCH
// {line_id, stock_out: true|false}: the vendor cannot supply that line ("Hết
// hàng"), so it no longer counts as coming. GET: every CLOSED order (received or
// cancelled, any age, newest first, ≤200) with its lines, for "Đơn đã đặt trước
// đây" — read only when that section is opened (user, 2026-12-14). Nothing here
// contacts a vendor.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const MAX_LINES = 300;

interface LineIn { drug_id?: unknown; sku_code?: unknown; product?: unknown; boxes?: unknown; per_box?: unknown; box_word?: unknown; unit_cost?: unknown }
const cleanLine = (l: LineIn) => ({
  drug_id: Number(l?.drug_id), sku_code: String(l?.sku_code ?? "").trim().slice(0, 50),
  product: String(l?.product ?? "").trim().slice(0, 300), boxes: Number(l?.boxes), per_box: Number(l?.per_box) || 1,
  box_word: String(l?.box_word ?? "").trim().toLowerCase().slice(0, 20) || "hộp",
  unit_cost: Number(l?.unit_cost) > 0 && Number(l?.unit_cost) < 1e9 ? Number(l?.unit_cost) : null,
});

export async function GET() {
  try {
    const orders = await sbSelect<OpenOrder>("pharmacy_orders",
      `select=${ORDER_SELECT}&status=in.(received,cancelled)&order=ordered_on.desc,id.desc&limit=200`);
    return NextResponse.json({ orders });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { orders?: { vendor_id?: unknown; lines?: LineIn[] }[] } | null;
  const orders = (Array.isArray(b?.orders) ? b.orders : []).map((o) => ({
    vendor_id: Number(o?.vendor_id),
    lines: (Array.isArray(o?.lines) ? o.lines : []).map(cleanLine).filter((l) => l.boxes > 0),
  })).filter((o) => o.lines.length);
  if (!orders.length) return err("Chưa có dòng nào có số lượng", 400);
  if (orders.some((o) => !Number.isSafeInteger(o.vendor_id) || o.vendor_id <= 0)) return err("Mỗi dòng cần nhà cung cấp", 400);
  if (new Set(orders.map((o) => o.vendor_id)).size !== orders.length) return err("Một nhà cung cấp chỉ một đơn", 400);
  if (orders.reduce((a, o) => a + o.lines.length, 0) > MAX_LINES) return err(`Tối đa ${MAX_LINES} dòng một phiếu`, 400);
  if (orders.some((o) => o.lines.some((l) => !Number.isSafeInteger(l.drug_id) || l.drug_id <= 0 || !Number.isInteger(l.boxes) || l.boxes > 100_000 || l.per_box <= 0 || l.per_box > 100_000))) {
    return err("Số lượng phải là số hộp nguyên", 400);
  }
  try {
    const vendors = await sbSelect<Vendor>("pharmacy_vendors", `select=id,code,name&id=in.(${orders.map((o) => o.vendor_id).join(",")})`);
    const byId = new Map(vendors.map((v) => [v.id, v]));
    const missing = orders.find((o) => !byId.has(o.vendor_id));
    if (missing) return err("Không tìm thấy nhà cung cấp", 404);
    const day = vnDate();
    const ids: number[] = [];
    for (const o of orders) {
      const v = byId.get(o.vendor_id)!;
      const made = await sbInsertOne<{ id: number }>("pharmacy_orders", { supplier: v.name, vendor_id: v.id, status: "ordered", ordered_on: day, created_by: adminName(req) });
      await sbInsert("pharmacy_order_lines", o.lines.map((l) => ({
        order_id: made.id, drug_id: l.drug_id, sku_code: l.sku_code, product: l.product,
        boxes: l.boxes, per_box: l.per_box, box_word: l.box_word, unit_cost: l.unit_cost, quantity: l.boxes * l.per_box,
      })));
      ids.push(made.id);
    }
    return NextResponse.json({ ids, date: day });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function PATCH(req: NextRequest) {
  const b = await req.json().catch(() => null) as { id?: unknown; action?: unknown; po_number?: unknown; line_id?: unknown; stock_out?: unknown } | null;
  const lineId = Number(b?.line_id);
  if (b?.line_id !== undefined) {
    if (!Number.isSafeInteger(lineId) || lineId <= 0 || typeof b.stock_out !== "boolean") return err("Thiếu dòng", 400);
    try {
      const [l] = await sbPatch<{ id: number }>("pharmacy_order_lines", `id=eq.${lineId}`, { line_status: b.stock_out ? "stock_out" : "" });
      return l ? NextResponse.json({ ok: true }) : err("Không tìm thấy dòng", 404);
    } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
  }
  const id = Number(b?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu đơn", 400);
  try {
    if (b?.po_number !== undefined) {
      const po = String(b.po_number).replace(/\s+/g, " ").trim();
      if (po.length > 40) return err("Số PO tối đa 40 ký tự", 400);
      const [o] = await sbPatch<{ id: number }>("pharmacy_orders", `id=eq.${id}`, { po_number: po });
      return o ? NextResponse.json({ ok: true }) : err("Không tìm thấy đơn", 404);
    }
    const action = b?.action;
    if (action !== "received" && action !== "cancelled") return err("Thao tác không hợp lệ", 400);
    const patch = action === "received" ? { status: "received", received_on: vnDate() } : { status: "cancelled" };
    const [o] = await sbPatch<{ id: number }>("pharmacy_orders", `id=eq.${id}&status=eq.ordered`, patch);
    return o ? NextResponse.json({ ok: true }) : err("Đơn này đã được đóng", 409);
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
