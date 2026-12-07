import { NextRequest, NextResponse } from "next/server";
import { missingPharmacySupabaseEnv, sbInsert, sbPatch, sbSelect, sbSelectAll } from "@/lib/supabase-rest";
import { drugKey, pgInList, sameDrug, STOCK_POLICIES, type DrugRow, type StockPolicy } from "@/lib/pharmacy-drugs";

// ── /api/pharmacy/drugs — the /pharmacy page ─────────────────────────────────
// GET: every drug, the forms in use, and what still points at no drug: prescribed
//   names in 'review' (with how often they were prescribed) and active KiotViet SKUs;
//   plus every KiotViet code, for the next product code (lib/pharmacy-pricing.ts).
// POST: add a drug, then link the names / SKUs it was opened from. Refused (409,
//   with the drug) when the same ingredient + strength + form already exists.
// Admin-gated (src/proxy.ts); the service key never leaves the server.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const str = (v: unknown, max = 300) => String(v ?? "").trim().slice(0, max);

export interface UnmappedName { written_key: string; name: string; ingredient: string; dosage: string; lines: number; qty: number; last_at: string | null }
export interface UnmappedSku { kiotviet_id: number; code: string; name: string; unit: string; active_element: string; content: string; on_hand: number }
/** Every KiotViet code, active or not: the next product code must not reuse one. */
export interface SkuCode { code: string; name: string }

export async function GET() {
  if (missingPharmacySupabaseEnv().length) return err(`Chưa cấu hình ${missingPharmacySupabaseEnv().join(", ")}`, 503);
  try {
    const [drugs, names, skus, skuCodes] = await Promise.all([
      sbSelectAll<DrugRow>("pharmacy_drugs", "select=id,drug_key,ingredient,strength,form,stock_policy,proposed_product", "id"),
      sbSelectAll<Omit<UnmappedName, "lines" | "qty" | "last_at">>("pharmacy_rx_map", "select=written_key,name,ingredient,dosage&status=eq.review", "written_key"),
      sbSelectAll<UnmappedSku>("pharmacy_skus", "select=kiotviet_id,code,name,unit,active_element,content,on_hand&drug_id=is.null&is_active=is.true", "kiotviet_id"),
      sbSelectAll<SkuCode>("pharmacy_skus", "select=code,name", "code"),
    ]);
    // How often each name was prescribed, so the list starts with the ones that matter.
    const usage = new Map<string, { lines: number; qty: number; last_at: string | null }>();
    for (let i = 0; i < names.length; i += 50) {
      const keys = names.slice(i, i + 50).map((n) => n.written_key);
      const lines = await sbSelectAll<{ written_key: string; quantity: number; prescribed_at: string }>(
        "pharmacy_rx_lines", `select=written_key,quantity,prescribed_at,rx_id,line_no&written_key=in.${encodeURIComponent(pgInList(keys))}`, "rx_id,line_no",
      );
      for (const l of lines) {
        const u = usage.get(l.written_key) ?? { lines: 0, qty: 0, last_at: null };
        u.lines += 1; u.qty += Number(l.quantity) || 0;
        if (!u.last_at || l.prescribed_at > u.last_at) u.last_at = l.prescribed_at;
        usage.set(l.written_key, u);
      }
    }
    const unmappedNames: UnmappedName[] = names
      .map((n) => ({ ...n, ...(usage.get(n.written_key) ?? { lines: 0, qty: 0, last_at: null }) }))
      .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name, "vi"));
    const forms = [...new Set(drugs.map((d) => d.form).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
    return NextResponse.json({
      drugs: drugs.sort((a, b) => a.ingredient.localeCompare(b.ingredient, "vi") || a.strength.localeCompare(b.strength, "vi")),
      forms,
      unmappedNames,
      unmappedSkus: skus.sort((a, b) => a.name.localeCompare(b.name, "vi")),
      skuCodes,
    });
  } catch (e) {
    return err(String(e instanceof Error ? e.message : e), 500);
  }
}

export async function POST(req: NextRequest) {
  if (missingPharmacySupabaseEnv().length) return err(`Chưa cấu hình ${missingPharmacySupabaseEnv().join(", ")}`, 503);
  try {
    const b = await req.json();
    const ingredient = str(b.ingredient), strength = str(b.strength, 120), form = str(b.form, 80);
    const policy = str(b.stock_policy || "stock") as StockPolicy;
    if (!ingredient) return err("Nhập hoạt chất", 400);
    if (!STOCK_POLICIES.includes(policy)) return err("Chính sách tồn kho không hợp lệ", 400);
    const price = b.proposed_unit_price === "" || b.proposed_unit_price == null ? null : Number(b.proposed_unit_price);
    if (price !== null && !(Number.isFinite(price) && price >= 0)) return err("Giá không hợp lệ", 400);
    const linkNames: string[] = Array.isArray(b.link_names) ? b.link_names.map((k: unknown) => String(k)).slice(0, 50) : [];
    const linkSkus: number[] = Array.isArray(b.link_skus) ? b.link_skus.map(Number).filter(Number.isSafeInteger).slice(0, 50) : [];

    const drugs = await sbSelectAll<DrugRow>("pharmacy_drugs", "select=id,drug_key,ingredient,strength,form,stock_policy,proposed_product", "id");
    const dup = sameDrug(drugs, ingredient, strength, form);
    if (dup) return NextResponse.json({ error: "Thuốc này đã có", existing: dup }, { status: 409 });

    const key = drugKey(ingredient, strength, form);
    await sbInsert("pharmacy_drugs", [{
      drug_key: key, ingredient, strength, form, stock_policy: policy,
      proposed_product: str(b.proposed_product) || null, proposed_unit_price: price,
      price_source: str(b.price_source, 80) || null, note: str(b.note, 1000),
    }]);
    const [drug] = await sbSelect<DrugRow>("pharmacy_drugs", `select=id,drug_key,ingredient,strength,form,stock_policy,proposed_product&drug_key=eq.${encodeURIComponent(key)}`);
    if (!drug) return err("Đã lưu nhưng không đọc lại được thuốc", 500);

    // Only what nobody has decided yet: a name someone already mapped or ignored,
    // or a SKU already on a drug, is left as it is.
    let linked = 0;
    if (linkNames.length) {
      linked += (await sbPatch("pharmacy_rx_map", `written_key=in.${encodeURIComponent(pgInList(linkNames))}&status=eq.review`, { drug_id: drug.id, status: "mapped" })).length;
    }
    if (linkSkus.length) {
      linked += (await sbPatch("pharmacy_skus", `kiotviet_id=in.(${linkSkus.join(",")})&drug_id=is.null`, { drug_id: drug.id })).length;
    }
    return NextResponse.json({ drug, linked });
  } catch (e) {
    return err(String(e instanceof Error ? e.message : e), 500);
  }
}
