import { sbInsert, sbPatch, sbSelect, sbSelectAll } from "@/lib/supabase-rest";
import { cleanIngredient, cleanStrength, drugKey, pgInList, sameDrug, suggestForm, type DrugRow } from "@/lib/pharmacy-drugs";
import { rxNamesFor, type RxName } from "@/lib/pharmacy-rx-match";
export { rxNamesFor } from "@/lib/pharmacy-rx-match";
import { isSameName, bareName } from "@/lib/pharmacy-pricing";

// A drug created in KiotViet from the batch table goes straight into Danh mục
// (user, 2026-12-09): otherwise the morning sync brings its SKU in with no drug and
// it comes back as a "Cần gắn thuốc" to-do. The drug is found by ingredient +
// strength + form (the same duplicate rule as the one-drug form) or added, and the
// SKU row is written now, with its drug, so the sync only refreshes it. Prescribed
// names still waiting in "Cần gắn thuốc" are linked too (user, 2026-12-09): the ones
// ticked in the row's "Tên kê đơn" picker, else those plainly this drug.

/** rx_names: the prescribed names the person ticked in the row ("Tên kê đơn"). When
 *  sent, exactly those are linked, none guessed; absent = the plain matches only. */
export interface CatalogInput { ingredient?: string; strength?: string; active?: string; dosage_form?: string; rx_names?: string[] }
export interface NewSku { id: number; code: string; name: string; unit: string; packaging: string; basePrice: number }

/** What Danh mục would hold for this row: DAV's split fields, else the typed "Hoạt chất, hàm lượng". */
export function catalogFields(c: CatalogInput, forms: string[]): { ingredient: string; strength: string; form: string } {
  const active = (c.active ?? "").trim();
  const ingredient = cleanIngredient((c.ingredient ?? "").trim() || active);
  const strength = cleanStrength((c.strength ?? "").trim() || (/\d/.test(active) ? active : ""));
  return { ingredient, strength: /\d/.test(strength) ? strength : "", form: suggestForm(c.dosage_form ?? "", forms) };
}

interface HeldCode { kiotviet_id: number; code: string; name: string; drug_id: number | null }

/** Our rows holding a code KiotViet now gives to ANOTHER product. `drug_id` moves with
 *  the code only when the name is the same: a reused code can be a different drug. */
export function movedCodes(held: HeldCode[], live: { id: number; code: string; name: string }[]): { from: number; to: number; parked: string; drug_id: number | null }[] {
  const byCode = new Map(live.map((p) => [p.code, p]));
  return held.flatMap((h) => {
    const p = byCode.get(h.code);
    return !p || p.id === h.kiotviet_id ? [] : [{
      from: h.kiotviet_id, to: p.id, parked: `${h.code}-OLD-${h.kiotviet_id}`,
      drug_id: isSameName(bareName(h.name), bareName(p.name)) ? h.drug_id : null,
    }];
  });
}

/** A product replaced in KiotViet under the same code (2026-12-24: a type cannot be
 *  changed, so PROPR-001 was made again). `code` is unique here, so the old row must
 *  let go of it first, or the whole morning sync is refused. Returns the links to
 *  put on the new rows once they exist. */
export async function releaseMovedCodes(live: { id: number; code: string; name: string }[], held: HeldCode[]): Promise<{ to: number; drug_id: number }[]> {
  const moved = movedCodes(held, live);
  for (const m of moved) await sbPatch("pharmacy_skus", `kiotviet_id=eq.${m.from}`, { code: m.parked });
  return moved.flatMap((m) => (m.drug_id == null ? [] : [{ to: m.to, drug_id: m.drug_id }]));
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
      await releaseMovedCodes([sku], await sbSelect<HeldCode>("pharmacy_skus", `select=kiotviet_id,code,name,drug_id&code=eq.${encodeURIComponent(sku.code)}`));
      await sbInsert("pharmacy_skus", [{
        kiotviet_id: sku.id, code: sku.code, name: sku.name, unit: sku.unit, packaging: sku.packaging,
        base_price: sku.basePrice, drug_id: drug.id, is_active: true,
      }]);
    } else if (row.drug_id == null) {
      // someone's decision on an SKU already linked is left alone
      await sbPatch("pharmacy_skus", `kiotviet_id=eq.${sku.id}&drug_id=is.null`, { drug_id: drug.id });
    }
    const keys = Array.isArray(c.rx_names)
      ? c.rx_names
      : rxNamesFor(await sbSelectAll<RxName>("pharmacy_rx_map", "select=written_key,name,ingredient,dosage&status=eq.review", "written_key"), sku.name, drug);
    const names = keys.length
      ? (await sbPatch("pharmacy_rx_map", `written_key=in.${encodeURIComponent(pgInList(keys))}&status=eq.review`, { drug_id: drug.id, status: "mapped" })).length
      : 0;
    return { drug_id: drug.id, added, names };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
