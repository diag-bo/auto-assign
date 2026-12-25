// ── Diag Pharmacy: product code and selling price ────────────────────────────
// The code rule comes from Finance's Excel formula ("Giá thuốc.xlsx"); the price
// is the legal ceiling of Nghị định 163/2025 (below). Pure, so
// scripts/pharmacy-pricing.test.mts pins both offline.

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

/** The list's FullName carries the unit: "Lypstaplus 20/10 (Viên)". */
export const bareName = (n: string) => n.replace(/\s*\([^()]*\)\s*$/, "");
export const isSameName = (a: string, b: string) => !!sameName(a) && sameName(a) === sameName(b);

// One drug bought from two vendors is two products with two codes (user, 2026-12-22;
// until then a same-name product was always reused and the typed code thrown away).
// KiotViet does not hold the vendor, so it comes from the past submissions.
export type CodeChoice =
  | { create: string }        // make a new product under this code ("" = no code possible)
  | { reuse: KnownCode }      // already there under this very code: a retry
  | { refuse: KnownCode };    // this vendor already has the drug, under another code

export function chooseCode(o: { name: string; code: string; vendorId: number | null; live: KnownCode[]; vendorsOf: (code: string) => number[] }): CodeChoice {
  const same = o.live.filter((k) => isSameName(k.name, o.name));
  if (same.length) {
    if (o.vendorId == null) return { reuse: same[0] };   // a page opened before the vendor was sent
    const mine = same.find((k) => o.vendorsOf(k.code).includes(o.vendorId!));
    if (mine) return mine.code === o.code ? { reuse: mine } : { refuse: mine };
    const typed = same.find((k) => k.code === o.code);
    // no submission names it: created by a try whose batch was never saved
    if (typed && !o.vendorsOf(typed.code).length) return { reuse: typed };
  }
  const codes = o.live.map((k) => k.code);
  return { create: o.code && !codes.includes(o.code) ? o.code : nextDrugCode(o.name, codes) };
}

/** Products whose code OR name starts the same way: possible duplicates to check. */
export function sameFamily(name: string, known: KnownCode[]): KnownCode[] {
  const prefix = codePrefix(name);
  if (!prefix) return [];
  return known.filter((k) => k.code.toUpperCase().startsWith(`${prefix}-`) || codePrefix(k.name) === prefix);
}

/** A code made the way the rule makes it: 5 of A–Z/0–9, a dash, 3+ digits. */
export const isCleanCode = (code: string) => /^[A-Z0-9]{5}-\d{3,}$/.test(code.trim());

// ── Selling price: the legal ceiling, Nghị định 163/2025 ────────────────────
// A pharmacy inside a medical facility may sell at most at
//   giá mua vào × (1 + thặng số bán lẻ tối đa)
// with the markup chosen by the purchase price of the smallest unit: 15% to
// 1.000đ, 10% to 5.000đ, 7% to 100.000đ, 5% to 1 triệu, 2% above (Nghị định
// 54/2017 Art. 136, kept by Nghị định 163/2025 from 1 Jul 2025). The purchase
// price is the invoice price WITH VAT (industry practice; the decree's full text
// was not checked on this point), so the markup applies to the VAT-inclusive
// price and the tier is chosen on it (supervisor, 2026-12-08). The retail price
// must also stay at or under the price declared to DAV (giá kê khai).
//
// Finance's sheet ("Giá thuốc.xlsx") applied the markup to the BEFORE-VAT cost
// and used 2.5% at the top: the first priced ~5% under the ceiling and left 1.9%
// after VAT on most drugs; the second was over the legal cap.
//
// The price is rounded DOWN to the đồng (user, 2026-12-25): it is the MAXIMUM, and
// rounding to the nearest put it up to half a đồng over (Nabifar: 1.023,5 → 1.024).
// Finance's sheet still uses ROUND(x, 0), so it can read 1đ higher.

export const MARKUP_TIERS: { upTo: number; markup: number }[] = [
  { upTo: 1_000, markup: 0.15 },
  { upTo: 5_000, markup: 0.10 },
  { upTo: 100_000, markup: 0.07 },
  { upTo: 1_000_000, markup: 0.05 },
  { upTo: Infinity, markup: 0.02 },
];

export const VAT_RATES = [0.05, 0.08, 0.1] as const;
/** Procurement's calculator also takes 0% (không chịu thuế / KCT). */
export const BUY_VAT_RATES = [0, 0.05, 0.08, 0.1] as const;

/** The tier for a VAT-inclusive purchase price of one unit. */
export const markupFor = (purchase: number) => MARKUP_TIERS.find((t) => purchase <= t.upTo)!.markup;

/** ROUND(x, 0): halves away from zero; nudged past float noise (12713/1.05*1.05). */
const round0 = (x: number) => Math.sign(x) * Math.round(Math.abs(x) + 1e-6);

/** Whole đồng at or under x; nudged so that float noise under a whole number keeps it. */
const floor0 = (x: number) => Math.floor(x + 1e-6);

export interface SellingPrice {
  purchase: number;    // giá mua vào 1 đơn vị, ĐÃ gồm VAT — what the markup applies to
  cost: number;        // the same, before VAT (input VAT is claimed back)
  vat: number; markup: number;
  walkin: number;      // giá bán lẻ tối đa, có VAT
  beforeTax: number;   // giá bán chưa VAT
  tax: number;
  margin: number;      // 1 − cost / beforeTax
}

/** The legal maximum retail price for one unit bought at `purchase` đồng WITH VAT. */
export function maxRetailPrice(purchase: number, vat = 0.05): SellingPrice | null {
  if (!Number.isFinite(purchase) || purchase <= 0 || !Number.isFinite(vat) || vat < 0) return null;
  const markup = markupFor(round0(purchase * 100) / 100);
  const walkin = floor0(purchase * (1 + markup));
  const beforeTax = round0(walkin / (1 + vat));
  const cost = purchase / (1 + vat);
  return { purchase, cost, vat, markup, walkin, beforeTax, tax: walkin - beforeTax, margin: beforeTax ? 1 - cost / beforeTax : 0 };
}

/** Same, from a cost BEFORE VAT: VAT is added first. */
export const sellingPrice = (costBeforeVat: number, vat = 0.05) =>
  Number.isFinite(costBeforeVat) && Number.isFinite(vat) ? maxRetailPrice(costBeforeVat * (1 + vat), vat) : null;

/** The DAV declared price (giá kê khai) caps the retail price too. */
export const overDeclared = (walkin: number, declared: number | null | undefined) =>
  declared != null && Number.isFinite(declared) && declared > 0 && walkin > declared;

// ── Procurement's calculator (top of /pharmacy) ─────────────────────────────────
// Suppliers quote either way, so the person says whether the price includes VAT;
// a before-VAT quote has VAT added before the markup. The price is for ONE
// selling unit (viên, gói…) — supervisor, 2026-12-08.

export interface PurchaseQuote {
  price: number;          // what the supplier asks for `units` units
  includesVat: boolean;
  vat: number;            // same rate in and out
  units: number;          // 1 on the calculator
}

export interface QuotePrice extends SellingPrice {
  units: number;
  packWalkin: number;     // units × walk-in per unit
  profitPerUnit: number;  // beforeTax − cost, đồng
}

export function priceFromQuote(q: PurchaseQuote): QuotePrice | null {
  const units = Math.floor(q.units);
  if (!Number.isFinite(q.price) || q.price <= 0 || !(units >= 1) || !Number.isFinite(q.vat) || q.vat < 0) return null;
  const perUnit = q.price / units;
  const p = maxRetailPrice(q.includesVat ? perUnit : perUnit * (1 + q.vat), q.vat);
  if (!p) return null;
  return { ...p, units, packWalkin: p.walkin * units, profitPerUnit: p.beforeTax - p.cost };
}
