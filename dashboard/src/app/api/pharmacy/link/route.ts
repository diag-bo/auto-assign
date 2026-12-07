import { NextRequest, NextResponse } from "next/server";
import { missingPharmacySupabaseEnv, sbPatch, sbSelect } from "@/lib/supabase-rest";

// ── /api/pharmacy/link — point one prescribed name or KiotViet SKU at a drug ──
// POST {kind: "name", written_key, drug_id}            → mapped
//      {kind: "name", written_key, ignore: true}       → not a drug (status ignore)
//      {kind: "sku",  kiotviet_id, drug_id}
// Only rows still undecided are written (name in 'review', SKU with no drug), so two
// people working the same list cannot overwrite each other: the second gets 409.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  if (missingPharmacySupabaseEnv().length) return err(`Chưa cấu hình ${missingPharmacySupabaseEnv().join(", ")}`, 503);
  try {
    const b = await req.json();
    const ignore = b.ignore === true;
    const drugId = Number(b.drug_id);
    if (!ignore && !(Number.isSafeInteger(drugId) && drugId > 0)) return err("Chọn thuốc", 400);
    if (!ignore && (await sbSelect("pharmacy_drugs", `select=id&id=eq.${drugId}`)).length === 0) return err("Không tìm thấy thuốc", 404);

    let rows: unknown[];
    if (b.kind === "name") {
      const key = String(b.written_key ?? "");
      if (!key) return err("Thiếu tên kê đơn", 400);
      rows = await sbPatch("pharmacy_rx_map", `written_key=eq.${encodeURIComponent(key)}&status=eq.review`,
        ignore ? { status: "ignore", drug_id: null } : { status: "mapped", drug_id: drugId });
    } else if (b.kind === "sku") {
      if (ignore) return err("SKU không có trạng thái bỏ qua", 400);
      const id = Number(b.kiotviet_id);
      if (!Number.isSafeInteger(id)) return err("Thiếu SKU", 400);
      rows = await sbPatch("pharmacy_skus", `kiotviet_id=eq.${id}&drug_id=is.null`, { drug_id: drugId });
    } else {
      return err("kind phải là name hoặc sku", 400);
    }
    if (rows.length === 0) return err("Mục này đã được người khác xử lý — tải lại trang", 409);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return err(String(e instanceof Error ? e.message : e), 500);
  }
}
