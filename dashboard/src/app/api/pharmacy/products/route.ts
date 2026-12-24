import { NextResponse } from "next/server";
import { KiotAuthError, listProducts } from "@/lib/kiotviet";
import type { StockItem } from "@/lib/pharmacy-stock";

// ── GET /api/pharmacy/products — /pharmacy → "Tồn kho" ───────────────────────
// Every active KiotViet product with its stock NOW, SĐK and hoạt chất. One product
// read (~3 pages) per tab opening or "Tải lại"; nothing stored, nothing scheduled, and
// searching happens in the browser. No purchase cost in the answer: the page has no login.

export async function GET() {
  try {
    const items: StockItem[] = (await listProducts()).filter((p) => p.active).map((p) => ({
      code: p.code, name: p.name, unit: p.unit, ingredient: p.activeElement, strength: p.content,
      packaging: p.packaging, regNo: p.regNo, onHand: p.onHand, price: p.basePrice,
    })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
    return NextResponse.json({ items, read_at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof KiotAuthError) return NextResponse.json({ error: `KiotViet từ chối đăng nhập: ${e.message}` }, { status: 502 });
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e) }, { status: 502 });
  }
}
