// ── Diag Pharmacy: product code and selling price ────────────────────────────
// Both rules come from Finance's price sheet ("Giá thuốc.xlsx", Detail data,
// 2026-12): the code from the Excel formula that names a product, the price from
// the "Walkin price" column. Pure, so scripts/pharmacy-pricing.test.mts pins them
// against real rows of that file.

// ── Code: first 5 letters of the product name's first word + running number ──
// "Lipanthyl NT 145" → LIPAN-001. The sheet's formula took the first word AS
// TYPED, so accents and punctuation leaked into codes: GẠC00-001, Β-SOL-001,
// NO-SP-001, NEO-P-001 and ORAL--001 (Oral-B). Here a code is only ever A–Z and
// 0–9: accents come off (Đ → D), β → B, µ → M, and any other sign is dropped
// before the first word is taken, so "Oral-B" is one word, ORALB. Spaces (and
// non-breaking spaces, common in pasted names) still separate words.
//
// The number is the highest one already used under that prefix + 1. The sheet
// COUNTED rows above, so sorting or inserting a row renumbered every code below
// it — never reuse or renumber: Labcenter's vendor_sku points at the code.

const GREEK: Record<string, string> = { "β": "B", "Β": "B", "µ": "M", "μ": "M", "Μ": "M" };

export function codePrefix(name: string | null | undefined): string {
  const plain = (name ?? "")
    .replace(/[βΒµμΜ]/g, (c) => GREEK[c])
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "D")
    .toUpperCase()
    .replace(/[\s  -​ 　﻿]+/g, " ")
    .replace(/[^A-Z0-9 ]/g, "")
    .trim();
  const word = plain.split(" ")[0];
  return word ? (word + "00000").slice(0, 5) : "";
}

const CODE = /^(.+)-(\d+)$/;

/** Next free code for a product name, given every code already in use. "" when the
 *  name has no letter or digit at all. */
export function nextDrugCode(name: string, existing: string[]): string {
  const prefix = codePrefix(name);
  if (!prefix) return "";
  let max = 0;
  for (const c of existing) {
    const m = CODE.exec(c.trim().toUpperCase());
    if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

// ── A product already in KiotViet keeps its code ─────────────────────────────
// Codes made before the rule (ORAL--001 for Oral-B, GẠC00-001…) stay as they are:
// Labcenter's prescriptions point at them (supervisor, 2026-12-08). So the same
// product is matched by NAME, and a code under another prefix still counts as
// "same family" when its product name cleans to the same prefix.

const sameName = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface KnownCode { code: string; name: string }

/** The existing KiotViet product with this exact name (accents, case and signs aside). */
export function existingProduct(name: string, known: KnownCode[]): KnownCode | undefined {
  const want = sameName(name);
  return want ? known.find((k) => sameName(k.name) === want) : undefined;
}

/** Products whose code OR name starts the same way: possible duplicates to check. */
export function sameFamily(name: string, known: KnownCode[]): KnownCode[] {
  const prefix = codePrefix(name);
  if (!prefix) return [];
  return known.filter((k) => k.code.toUpperCase().startsWith(`${prefix}-`) || codePrefix(k.name) === prefix);
}

/** A code made the way the rule makes it: 5 of A–Z/0–9, a dash, 3+ digits. */
export const isCleanCode = (code: string) => /^[A-Z0-9]{5}-\d{3,}$/.test(code.trim());

// ── Selling price: cost + a markup that shrinks as the unit gets dearer ──────
// Finance's "Walkin price" = ROUND(cost × (1 + markup), 0), whole đồng, and that
// figure is the price WITH VAT: the sheet backs the tax out of it
// (before tax = ROUND(walk-in / (1 + VAT), 0)) and reads margin as
// 1 − cost / before-tax. So the VAT comes out of the markup, and what is left is
// thin: about 8.7% under 1.000đ, 4.5% to 5.000đ, 1.9% to 100.000đ at 5% VAT —
// and nothing (5%) or a loss (2.5%) on dearer units. Kept exactly as Finance has
// it; the page shows the margin so a loss is never silent.

export const MARKUP_TIERS: { upTo: number; markup: number }[] = [
  { upTo: 1_000, markup: 0.15 },
  { upTo: 5_000, markup: 0.10 },
  { upTo: 100_000, markup: 0.07 },
  { upTo: 1_000_000, markup: 0.05 },
  { upTo: Infinity, markup: 0.025 },
];

export const VAT_RATES = [0.05, 0.08, 0.1] as const;
/** Procurement's calculator also takes 0% (không chịu thuế / KCT). */
export const BUY_VAT_RATES = [0, 0.05, 0.08, 0.1] as const;

export const markupFor = (cost: number) => MARKUP_TIERS.find((t) => cost <= t.upTo)!.markup;

/** Excel's ROUND(x, 0): halves away from zero. A cost carries float noise
 *  (1195.9850000000001), so nudge before rounding as Excel effectively does. */
const round0 = (x: number) => Math.sign(x) * Math.round(Math.abs(x) + 1e-9);

export interface SellingPrice {
  cost: number; vat: number; markup: number;
  walkin: number;      // giá bán lẻ, có VAT
  beforeTax: number;   // giá bán chưa VAT
  tax: number;
  margin: number;      // 1 − cost / beforeTax
}

/** cost = giá nhập per unit sold (viên, gói…), as Finance's "Input price". */
export function sellingPrice(cost: number, vat = 0.05): SellingPrice | null {
  if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(vat) || vat < 0) return null;
  const markup = markupFor(cost);
  const walkin = round0(cost * (1 + markup));
  const beforeTax = round0(walkin / (1 + vat));
  return { cost, vat, markup, walkin, beforeTax, tax: walkin - beforeTax, margin: beforeTax ? 1 - cost / beforeTax : 0 };
}

// ── Procurement's calculator (/pharmacy/gia) ─────────────────────────────────
// Suppliers quote either way, so the person says whether the price includes VAT.
// Finance's rule reads its cost BEFORE VAT (its margin column is 1 − cost /
// price-before-VAT, which is only right when the input VAT is claimed back), so a
// VAT-inclusive quote is brought back to before-VAT first. The tier is chosen on
// the cost of ONE unit sold (viên, gói…), as every row of Finance's file is.

export interface PurchaseQuote {
  price: number;          // what the supplier asks, for `units` units
  includesVat: boolean;
  vat: number;            // same rate in and out
  units: number;          // units sold per quoted price (1 = per unit; 30 = a box of 30)
}

export interface QuotePrice extends SellingPrice {
  units: number;
  packWalkin: number;     // units × walk-in per unit: what a whole box sells for
  profitPerUnit: number;  // beforeTax − cost, đồng
}

export function priceFromQuote(q: PurchaseQuote): QuotePrice | null {
  const units = Math.floor(q.units);
  if (!Number.isFinite(q.price) || q.price <= 0 || !(units >= 1) || !Number.isFinite(q.vat) || q.vat < 0) return null;
  const perUnit = q.price / units;
  const cost = q.includesVat ? perUnit / (1 + q.vat) : perUnit;
  const p = sellingPrice(cost, q.vat);
  if (!p) return null;
  return { ...p, units, packWalkin: p.walkin * units, profitPerUnit: p.beforeTax - cost };
}
