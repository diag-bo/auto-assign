import { fold } from "@/lib/pharmacy-drugs";

// Which prescribed names still waiting in "Cần gắn thuốc" a new product answers.
// Pure: the batch table uses it to pre-tick and order its "Tên kê đơn" picker, the
// server only when a row sends no list of its own.

export interface RxName { written_key: string; name: string; ingredient: string; dosage: string }
const tight = (s: string) => fold(s).replace(/\s+/g, "");
const firstWord = (s: string) => fold(s).split(/[\s\d/(),.-]+/).find((w) => w.length >= 3) ?? "";

/** Plainly this product: its own name as written, or the same ingredient AND strength
 *  (both present, spacing and accents aside). These are pre-ticked. */
export function rxNamesFor(rows: RxName[], product: string, drug: { ingredient: string; strength: string }): string[] {
  const name = tight(product), ing = tight(drug.ingredient), str = tight(drug.strength);
  return rows.filter((r) =>
    (name && tight(r.name) === name) ||
    (ing && str && tight(r.ingredient) === ing && tight(r.dosage) === str),
  ).map((r) => r.written_key);
}

/** How close a name is, for ordering the picker: 3 = plainly this product, 2 = same
 *  ingredient (another strength, or none written), 1 = same first word of the name. */
export function rxScore(r: RxName, product: string, drug: { ingredient: string; strength: string }): number {
  if (rxNamesFor([r], product, drug).length) return 3;
  const ing = tight(drug.ingredient);
  if (ing.length >= 4 && (tight(r.ingredient).includes(ing) || tight(r.name).includes(ing))) return 2;
  const w = firstWord(product);
  return w && w === firstWord(r.name) ? 1 : 0;
}
