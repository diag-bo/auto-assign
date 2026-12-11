import { NextRequest, NextResponse } from "next/server";
import { sbSelect } from "@/lib/supabase-rest";
import { orderWorkbook } from "@/lib/pharmacy-order-xlsx";
import { STATUS_TEXT, lineValue, minExpiry, orderFileName, sheetDate, skuBox, spec } from "@/lib/pharmacy-restock";

export const runtime = "nodejs";

// GET /api/pharmacy/orders/file?date=YYYY-MM-DD — that day's order request as one
// sheet of Procurement's file (lib/pharmacy-order-xlsx.ts): every vendor's order of
// the day, cancelled ones too (marked), built from what is stored.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });

interface Stored {
  id: number; supplier: string; ordered_on: string; status: string; po_number: string;
  lines: { id: number; sku_code: string; product: string; boxes: number | null; per_box: number | null; box_word: string; quantity: number; unit_cost: number | null; line_status: string }[];
}

export async function GET(req: NextRequest) {
  const day = req.nextUrl.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return err("Thiếu ngày", 400);
  try {
    const orders = await sbSelect<Stored>("pharmacy_orders",
      `select=id,supplier,ordered_on,status,po_number,lines:pharmacy_order_lines(id,sku_code,product,boxes,per_box,box_word,quantity,unit_cost,line_status)&ordered_on=eq.${day}&order=supplier.asc,id.asc`);
    if (!orders.length) return err("Ngày này chưa có đơn", 404);
    const codes = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.sku_code)).filter(Boolean))];
    const skus = codes.length
      ? await sbSelect<{ code: string; packaging: string; unit: string; active_element: string; content: string }>("pharmacy_skus",
        `select=code,packaging,unit,active_element,content&code=in.(${codes.map((c) => `"${c.replace(/"/g, "")}"`).join(",")})`)
      : [];
    const sku = new Map(skus.map((s) => [s.code, s]));
    const rows = orders.flatMap((o) => [...o.lines].sort((a, b) => a.id - b.id).map((l) => {
      const s = sku.get(l.sku_code);
      const perBox = Number(l.per_box) || 1;
      const boxes = Number(l.boxes) || Math.ceil(l.quantity / perBox);
      const word = l.box_word || skuBox(s ?? { unit: "", packaging: "" }).word;
      return {
        code: l.sku_code, display: l.product, ingredient: [s?.active_element, s?.content].filter(Boolean).join(" ").trim(),
        boxes, spec: spec(word, perBox, s?.unit ?? "", s?.packaging ?? ""), units: boxes * perBox,
        minDate: minExpiry(o.ordered_on), vendor: o.supplier, ticketDate: sheetDate(o.ordered_on),
        status: l.line_status === "stock_out" ? STATUS_TEXT.stock_out : STATUS_TEXT[o.status] ?? o.status, po: o.po_number ?? "",
        unitCost: l.unit_cost != null ? Number(l.unit_cost) : null,
        value: l.unit_cost != null ? Math.round(lineValue({ boxes, per_box: perBox, unit_cost: Number(l.unit_cost) })) : null,
      };
    }));
    const file = await orderWorkbook(day, rows);
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="order-thuoc.xlsx"; filename*=UTF-8''${encodeURIComponent(orderFileName(day))}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
