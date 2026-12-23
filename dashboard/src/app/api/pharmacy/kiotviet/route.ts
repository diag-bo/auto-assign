import { NextRequest, NextResponse } from "next/server";
import { createDrugProduct, KiotAuthError, listCategories, listProducts } from "@/lib/kiotviet";
import { newDrugProblem, pickCategory, type NewKiotDrug } from "@/lib/kiotviet-drug";
import { bareName, chooseCode, isSameName } from "@/lib/pharmacy-pricing";
import { catalogNewSku, type CatalogInput } from "@/lib/pharmacy-catalog";
import { missingPharmacySupabaseEnv, sbSelect } from "@/lib/supabase-rest";

// ── /api/pharmacy/kiotviet — create a drug in KiotViet from /pharmacy ────────
// POST {code, name, unit, base_price, reg_no, ingredient, strength, packaging,
//       manufacturer, country, prescription, kind?, vendor_id?, catalog?}
// kind "tpcn" / "tbyt" (user, 2026-12-19): not under Nghị định 163 — created as goods
// in KiotViet's matching product group (one extra read of its group list), never
// added to Danh mục (that is a list of drugs).
// With `catalog` (the batch table: {ingredient, strength, active, dosage_form, rx_names}) the
// product also goes into Danh mục, linked to its drug (lib/pharmacy-catalog.ts) —
// also when KiotViet already had it (409), if that SKU is on no drug yet.
// Behind the dashboard sign-in (proxy matcher /api/pharmacy/*). Reads KiotViet's
// live product list first, because /pharmacy's own copy is only synced each
// morning. The same drug from ANOTHER vendor is a new product under its own code
// (user, 2026-12-22); from the SAME vendor it is refused (422, naming the code it
// has); the very same product sent again answers 409 with its code. Who sold what is
// read from the past submissions. A code taken since the page loaded moves to the
// next free number.

const err = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The vendors each code was submitted under. */
async function vendorsByCode(codes: string[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (missingPharmacySupabaseEnv().length) return out;
  for (const code of codes) {
    const has = encodeURIComponent(JSON.stringify([{ code }]));
    const batches = await sbSelect<{ rows: { code?: string; vendor_id?: number | null }[] }>("pharmacy_import_batches", `select=rows&rows=cs.${has}`);
    out.set(code, batches.flatMap((x) => x.rows).flatMap((r) => (r.code === code && r.vendor_id ? [r.vendor_id] : [])));
  }
  return out;
}

export async function POST(req: NextRequest) {
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return err("Body không phải JSON", 400); }

  const drug: NewKiotDrug = {
    code: str(b.code).toUpperCase(), name: str(b.name), unit: str(b.unit), basePrice: Number(b.base_price),
    regNo: str(b.reg_no), ingredient: str(b.ingredient), strength: str(b.strength), packaging: str(b.packaging),
    manufacturer: str(b.manufacturer), country: str(b.country), prescription: b.prescription === true,
    dosageForm: str(b.dosage_form) || (b.catalog && typeof b.catalog === "object" ? str((b.catalog as Record<string, unknown>).dosage_form) : ""),
    kind: b.kind === "tpcn" || b.kind === "tbyt" ? b.kind : "drug",
  };
  const goods = drug.kind !== "drug";
  if (goods) drug.prescription = false;
  const early = newDrugProblem({ ...drug, categoryId: goods ? 1 : undefined });   // the group is looked up below
  if (early) return err(early, 400);

  try {
    if (goods) {
      const group = pickCategory(drug.kind as "tpcn" | "tbyt", await listCategories());
      if (!group) {
        return err(drug.kind === "tpcn"
          ? "KiotViet chưa có nhóm hàng cho TPCN: tạo nhóm \"Thực phẩm chức năng\" trong KiotViet (Hàng hóa → Nhóm hàng → Tạo mới) rồi gửi lại"
          : "KiotViet chưa có nhóm hàng cho TBYT: tạo nhóm \"Thiết bị y tế\" trong KiotViet rồi gửi lại", 400);
      }
      drug.categoryId = group.id;
    }
    const products = await listProducts();
    const live = products.map((p) => ({ code: p.code, name: bareName(p.name) }));
    const catalog = !goods && b.catalog && typeof b.catalog === "object" && !missingPharmacySupabaseEnv().length
      ? {
        ...Object.fromEntries(["ingredient", "strength", "active", "dosage_form"].map((k) => [k, str((b.catalog as Record<string, unknown>)[k])])),
        ...(Array.isArray((b.catalog as Record<string, unknown>).rx_names)
          ? { rx_names: ((b.catalog as Record<string, unknown>).rx_names as unknown[]).map((k) => String(k)).filter(Boolean).slice(0, 50) }
          : {}),
      } as CatalogInput
      : null;
    const note = `Tạo từ Nhập thuốc mới${drug.regNo ? ` · ${goods ? "Số" : "SĐK"} ${drug.regNo}` : ""}`;
    const vendorId = Number(b.vendor_id) || null;
    const sold = await vendorsByCode(vendorId ? live.filter((p) => isSameName(p.name, drug.name)).map((p) => p.code) : []);
    const choice = chooseCode({ name: drug.name, code: drug.code, vendorId, live, vendorsOf: (c) => sold.get(c) ?? [] });
    if ("refuse" in choice) return err(`Nhà cung cấp này đã có thuốc này trên KiotViet: ${choice.refuse.code}. Xoá dòng, hoặc chuyển sang đúng nhà cung cấp`, 422);
    if ("reuse" in choice) {
      const same = choice.reuse;
      const p = products.find((x) => x.code === same.code);
      const cat = catalog && p ? await catalogNewSku({ id: p.id, code: p.code, name: bareName(p.name), unit: p.unit, packaging: p.packaging, basePrice: p.basePrice }, catalog, note) : undefined;
      return err(`KiotViet đã có ${same.code} (${same.name})`, 409, { code: same.code, catalog: cat });
    }
    drug.code = choice.create;
    if (!drug.code) return err("Không tạo được mã hàng từ tên này", 400);

    const made = await createDrugProduct(drug);
    console.log("[pharmacy] KiotViet product created", made.code, made.basePrice);
    const cat = catalog ? await catalogNewSku({ ...made, unit: drug.unit, packaging: drug.packaging }, catalog, note) : undefined;
    if (cat && "error" in cat) console.warn("[pharmacy] not added to Danh mục", made.code, cat.error);
    return NextResponse.json({ ok: true, product: made, catalog: cat });
  } catch (e) {
    if (e instanceof KiotAuthError) return err(`KiotViet từ chối đăng nhập: ${e.message}`, 502);
    return err(String(e instanceof Error ? e.message : e), 502);
  }
}
