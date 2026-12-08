// ── Diag Pharmacy: adding a drug and linking what points at it ───────────────
// /pharmacy (page) + /api/pharmacy/* (routes, admin-gated in src/proxy.ts). Pure
// helpers live here so scripts/pharmacy-drugs.test.mts can pin them offline.
//
// A DRUG is ingredient + strength + form, never a brand (see the pharmacy migration).
// Two drugs are the same when those three read the same after `part` — the seed's
// own drug_key format is not in the repo, so a duplicate is judged on the COLUMNS,
// never on the key alone.

const WS = new RegExp("[ \\t\\n\\r\\f\\v\\u00a0\\u2000-\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+", "g");
export const part = (s: string | null | undefined) => (s ?? "").normalize("NFC").replace(WS, " ").trim().toLowerCase();

/** Lower case, no accents, đ → d: for searching, never for storing. */
export const fold = (s: string | null | undefined) =>
  part(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");

export function drugKey(ingredient: string, strength: string, form: string): string {
  return [ingredient, strength, form].map(part).join("|");
}

export const STOCK_POLICIES = ["stock", "on_demand", "candidate", "not_stocking"] as const;
export type StockPolicy = (typeof STOCK_POLICIES)[number];

export interface DrugRow {
  id: number; drug_key: string; ingredient: string; strength: string; form: string;
  stock_policy: StockPolicy; proposed_product: string | null;
}

export function sameDrug(rows: DrugRow[], ingredient: string, strength: string, form: string): DrugRow | undefined {
  const key = drugKey(ingredient, strength, form);
  return rows.find((d) => d.drug_key === key || drugKey(d.ingredient, d.strength, d.form) === key);
}

/** Every word of the query appears in the drug's text, accents ignored. */
export function matchesDrug(d: Pick<DrugRow, "ingredient" | "strength" | "form" | "proposed_product">, query: string): boolean {
  const hay = fold([d.ingredient, d.strength, d.form, d.proposed_product ?? ""].join(" "));
  return fold(query).split(" ").filter(Boolean).every((w) => hay.includes(w));
}

// ── DAV (Cục Quản lý Dược) public registry ──────────────────────────────────
// The lookup page https://dichvucong.dav.gov.vn/congbothuoc/index calls this JSON
// endpoint itself, with no login or key. It is NOT a published API: it can change
// or close without notice, so the page always works without it (type by hand).
export const DAV_PAGE = "https://dichvucong.dav.gov.vn/congbothuoc/index";
export const DAV_API = "https://dichvucong.dav.gov.vn/api/services/app/soDangKy/GetAllPublicServerPaging";

/** A registration number: no spaces, has digits — "VN-17205-13", "539110009825",
 *  "VD-12345-10", "893110123423". Anything else is searched as a product name. */
export const looksLikeRegNo = (q: string) => /^[A-Za-z]{0,4}-?\d[\d-]{4,}$/.test(q.trim());

export function davRequestBody(q: string, max = 10) {
  const query = q.trim();
  return {
    KichHoat: true, skipCount: 0, maxResultCount: max, sorting: null,
    SoDangKyThuoc: looksLikeRegNo(query) ? { soDangKy: query.toUpperCase() } : { tenThuoc: query },
  };
}

export interface DavItem {
  reg_no: string; product: string; ingredient: string; strength: string; dosage_form: string;
  packaging: string; maker: string; company: string; country: string;
  expires: string | null; expired: boolean;
}

/** DAV often repeats the ingredient inside the strength ("Fenofibrate 200mg") and the
 *  strength inside the ingredient. Strength keeps everything from its first digit;
 *  an ingredient loses ONE trailing amount. Multi-ingredient rows pass through for a
 *  person to tidy. */
const AMOUNT = /\s+\d[\d.,]*\s*(mg|g|mcg|µg|ml|iu|ui|%)(\s*\/\s*[\d.,]*\s*\S+)?$/i;
export const cleanStrength = (s: string) => (/[;+]/.test(s) ? s : s.trim().match(/\d.*$/)?.[0] ?? s).trim();
export const cleanIngredient = (s: string) => (/[,;+]/.test(s) ? s : s.replace(AMOUNT, "")).trim();

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseDavItems(json: any): DavItem[] {
  const items: any[] = json?.result?.items ?? [];
  return items.map((x) => {
    const base = x?.thongTinThuocCoBan ?? {};
    const mk = x?.congTySanXuat ?? {};
    const exp: string | null = x?.thongTinDangKyThuoc?.ngayHetHanSoDangKy ?? null;
    return {
      reg_no: String(x?.soDangKy ?? ""),
      product: String(x?.tenThuoc ?? "").trim(),
      ingredient: cleanIngredient(String(base.hoatChatChinh ?? "")),
      strength: cleanStrength(String(base.hamLuong ?? "")),
      dosage_form: String(base.dangBaoChe ?? "").trim(),
      packaging: String(base.dongGoi ?? "").trim(),
      maker: [mk.tenCongTySanXuat, mk.nuocSanXuat].filter(Boolean).join(", "),
      company: String(mk.tenCongTySanXuat ?? "").trim(),
      country: String(mk.nuocSanXuat ?? "").trim(),
      expires: exp ? exp.slice(0, 10) : null,
      expired: Boolean(x?.isHetHan),
    };
  }).filter((d) => d.reg_no || d.product);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ── DAV cache (pharmacy_dav_products) ───────────────────────────────────────
// Every DAV row a search brings back is kept, so the next search for it is
// answered from our own table: instant, accent-blind, by ingredient or maker as
// well as by name — and DAV is asked only for what nobody has looked up yet.
// ON DEMAND ONLY (user, 2026-12-08: push back on cost): the registry is never
// bulk-downloaded, which would hammer an unpublished endpoint and grow storage.

export interface DavCacheRow {
  reg_no: string; product: string; ingredient: string; strength: string; dosage_form: string;
  packaging: string; company: string; country: string; expires: string | null; expired: boolean;
  search_text: string; fetched_at?: string;
}

export function toCacheRow(it: DavItem): DavCacheRow {
  return {
    reg_no: it.reg_no.trim().toUpperCase(), product: it.product, ingredient: it.ingredient, strength: it.strength,
    dosage_form: it.dosage_form, packaging: it.packaging, company: it.company, country: it.country,
    expires: it.expires, expired: it.expired,
    search_text: fold([it.product, it.ingredient, it.strength, it.reg_no, it.company].join(" ")),
  };
}

export function fromCacheRow(r: DavCacheRow): DavItem {
  return {
    reg_no: r.reg_no, product: r.product, ingredient: r.ingredient, strength: r.strength, dosage_form: r.dosage_form,
    packaging: r.packaging, maker: [r.company, r.country].filter(Boolean).join(", "), company: r.company, country: r.country,
    expires: r.expires, expired: r.expired || (r.expires != null && r.expires < new Date().toISOString().slice(0, 10)),
  };
}

/** Rows worth caching: a registration number to key on, each one once (an upsert
 *  that meets the same key twice in one batch is refused). */
export function cacheRows(items: DavItem[]): DavCacheRow[] {
  const out = new Map<string, DavCacheRow>();
  for (const it of items) if (it.reg_no.trim()) out.set(it.reg_no.trim().toUpperCase(), toCacheRow(it));
  return [...out.values()];
}

/** The PostgREST filter for a cache search: a registration number exactly, else
 *  every word somewhere in search_text. Words keep letters and digits only, so
 *  nothing typed can reach the filter syntax. null = nothing to search. */
export function cacheFilter(q: string): string | null {
  if (looksLikeRegNo(q)) return `reg_no=eq.${encodeURIComponent(q.trim().toUpperCase())}`;
  const words = fold(q).split(" ").map((w) => w.replace(/[^a-z0-9]/g, "")).filter((w) => w.length >= 2).slice(0, 6);
  if (!words.length) return null;
  return `and=(${words.map((w) => `search_text.ilike.*${w}*`).join(",")})`;
}

/** KiotViet's "Đơn vị tính" is the unit sold: the innermost unit in DAV's
 *  packaging ("Hộp 3 vỉ x 10 viên nang cứng" → viên; "Hộp 10 ống x 5ml" → ống).
 *  A suggestion for a person to check, "" when none is named. */
const UNITS = ["viên", "gói", "ống", "chai", "lọ", "tuýp", "tube", "vỉ", "túi", "bình", "bút", "miếng", "cái", "hộp"];
export function sellingUnit(packaging: string): string {
  const words = part(packaging).split(/[\s,x×()]+/).filter(Boolean);
  for (let i = words.length - 1; i >= 0; i--) if (UNITS.includes(words[i])) return words[i] === "tube" ? "tuýp" : words[i];
  return "";
}

/** DAV writes the dosage form in Vietnamese ("Viên nén bao phim"); our drugs carry
 *  the seed's own words. Suggest one of the forms ALREADY in use, never a new one —
 *  a near-miss spelling would split one drug in two. "" when nothing fits. */
const FORM_HINTS: [RegExp, string[]][] = [
  [/nhỏ mắt|tra mắt/, ["eye", "mắt"]],
  [/nhỏ mũi|xịt mũi/, ["nasal", "mũi"]],
  [/tiêm|truyền/, ["inject", "tiêm"]],
  [/kem|gel|mỡ|thuốc bôi|dùng ngoài/, ["topical", "cream", "kem", "bôi"]],
  [/đặt|đạn/, ["supposit", "đặt"]],
  [/khí dung|hít|xịt/, ["inhal", "spray", "xịt"]],
  [/gói|cốm|bột|thuốc bột/, ["sachet", "powder", "gói", "bột"]],
  [/siro|sirô|dung dịch uống|hỗn dịch|nhũ dịch|ống uống/, ["oral liquid", "liquid", "syrup", "siro"]],
  [/viên/, ["oral solid", "solid", "tablet", "viên"]],
];

export function suggestForm(davForm: string, existing: string[]): string {
  const text = part(davForm);
  if (!text) return "";
  for (const [re, hints] of FORM_HINTS) {
    if (!re.test(text)) continue;
    for (const h of hints) {
      const hit = existing.find((f) => part(f).includes(h));
      if (hit) return hit;
    }
    return "";
  }
  return "";
}

/** Labcenter writes the brand in `name` and the ingredient(s) in `ingredient`; a
 *  new drug starts from what was written, for a person to correct. */
export function draftFromWritten(w: { name: string; ingredient: string; dosage: string }) {
  return { ingredient: w.ingredient.trim() || w.name.trim(), strength: w.dosage.trim(), product: w.name.trim() };
}

/** A PostgREST `in.(...)` list, each value quoted: written keys carry commas,
 *  brackets and quotes. */
export function pgInList(values: string[]): string {
  return `(${values.map((v) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")})`;
}
