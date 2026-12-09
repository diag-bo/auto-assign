import { sbInsert, sbPatch, sbSelect, sbSelectAll } from "@/lib/supabase-rest";
import { cleanIngredient, cleanStrength, drugKey, fold, pgInList, sameDrug, suggestForm, type DrugRow } from "@/lib/pharmacy-drugs";

// A drug created in KiotViet from the batch table goes straight into Danh mục
// (user, 2026-12-09): otherwise the morning sync brings its SKU in with no drug and
// it comes back as a "Cần gắn thuốc" to-do. The drug is found by ingredient +
// strength + form (the same duplicate rule as the one-drug form) or added, and the
// SKU row is written now, with its drug, so the sync only refreshes it. Prescribed
// names still waiting in "Cần gắn thuốc" that are plainly this drug are linked too
// (user, 2026-12-09): the product's own name, or the same ingredient + strength.

export interface CatalogInput { ingredient?: string; strength?: string; active?: string; dosage_form?: string }
export interface NewSku { id: number; code: string; name: string; unit: string; packaging: string; basePrice: number }

/** What Danh mục would hold for this row: DAV's split fields, else the typed "Hoạt chất, hàm lượng". */
export function catalogFields(c: CatalogInput, forms: string[]): { ingredient: string; strength: string; form: string } {
  const active = (c.active ?? "").trim();
  const ingredient = cleanIngredient((c.ingredient ?? "").trim() || active);
  const strength = cleanStrength((c.strength ?? "").trim() || (/\d/.test(active) ? active : ""));
  return { ingredient, strength: /\d/.test(strength) ? strength : "", form: suggestForm(c.dosage_form ?? "", forms) };
}

export interface RxName { written_key: string; name: string; ingredient: string; dosage: string }
const tight = (s: string) => fold(s).replace(/\s+/g, "");

/** The prescribed names a new product answers: its own name as written, or the same
 *  ingredient AND strength (both present, spacing and accents aside). */
export function rxNamesFor(rows: RxName[], product: string, drug: { ingredient: string; strength: string }): string[] {
  const name = tight(product), ing = tight(drug.ingredient), str = tight(drug.strength);
  return rows.filter((r) =>
    (name && tight(r.name) === name) ||
    (ing && str && tight(r.ingredient) === ing && tight(r.dosage) === str),
  ).map((r) => r.written_key);
}

/** Never throws: the KiotViet product exists either way, and a miss here only
 *  leaves the SKU for "Cần gắn thuốc", as before. */
export async function catalogNewSku(sku: NewSku, c: CatalogInput, note: string): Promise<{ drug_id: number; added: boolean; names: number } | { error: string }> {
  try {
    const drugs = await sbSelectAll<DrugRow>("pharmacy_drugs", "select=id,drug_key,ingredient,strength,form,stock_policy,proposed_product", "id");
    const forms = [...new Set(drugs.map((d) => d.form).filter(Boolean))];
    const f = catalogFields(c, forms);
    if (!f.ingredient) return { error: "không có hoạt chất" };
    let drug = sameDrug(drugs, f.ingredient, f.strength, f.form);
    const added = !drug;
    if (!drug) {
      const key = drugKey(f.ingredient, f.strength, f.form);
      await sbInsert("pharmacy_drugs", [{ drug_key: key, ...f, stock_policy: "stock", proposed_product: sku.name, note }]);
      [drug] = await sbSelect<DrugRow>("pharmacy_drugs", `select=id,drug_key,ingredient,strength,form,stock_policy,proposed_product&drug_key=eq.${encodeURIComponent(key)}`);
      if (!drug) return { error: "đã lưu thuốc nhưng không đọc lại được" };
    }
    const [row] = await sbSelect<{ drug_id: number | null }>("pharmacy_skus", `select=drug_id&kiotviet_id=eq.${sku.id}`);
    if (!row) {
      await sbInsert("pharmacy_skus", [{
        kiotviet_id: sku.id, code: sku.code, name: sku.name, unit: sku.unit, packaging: sku.packaging,
        base_price: sku.basePrice, drug_id: drug.id, is_active: true,
      }]);
    } else if (row.drug_id == null) {
      // someone's decision on an SKU already linked is left alone
      await sbPatch("pharmacy_skus", `kiotviet_id=eq.${sku.id}&drug_id=is.null`, { drug_id: drug.id });
    }
    const review = await sbSelectAll<RxName>("pharmacy_rx_map", "select=written_key,name,ingredient,dosage&status=eq.review", "written_key");
    const keys = rxNamesFor(review, sku.name, drug);
    const names = keys.length
      ? (await sbPatch("pharmacy_rx_map", `written_key=in.${encodeURIComponent(pgInList(keys))}&status=eq.review`, { drug_id: drug.id, status: "mapped" })).length
      : 0;
    return { drug_id: drug.id, added, names };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
