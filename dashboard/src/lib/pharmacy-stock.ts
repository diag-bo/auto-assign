import { fold } from "@/lib/pharmacy-drugs";

// /pharmacy → "Tồn kho": one KiotViet product per row, found by code, name, hoạt chất,
// hàm lượng or SĐK (user, 2026-12-24).

export interface StockItem {
  code: string; name: string; unit: string; ingredient: string; strength: string;
  packaging: string; regNo: string; onHand: number; price: number;
}

const tight = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");

/** Every word is somewhere in the row (accents ignored); or the whole query, signs
 *  ignored, is in the code or the SĐK: "propr001", "VD 7868 09". */
export function matchesStock(i: StockItem, query: string): boolean {
  const words = fold(query).split(" ").filter(Boolean);
  const hay = fold([i.code, i.name, i.ingredient, i.strength, i.regNo].join(" "));
  if (words.every((w) => hay.includes(w))) return true;
  const q = tight(query);
  return q.length >= 3 && (tight(i.code).includes(q) || tight(i.regNo).includes(q));
}
