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
  active: string;   // DAV's raw "Hoạt chất chính": ingredients WITH amounts, as written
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
      active: String(base.hoatChatChinh ?? "").trim(),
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

// ── Our copy of the DAV registry (pharmacy_dav_registry) ─────────────────────
/** One refresh request = one DAV page. DAV's lookup is not a published API, so the
 *  copy is taken a page at a time with a pause between pages (the browser drives it,
 *  see REFRESH_PAUSE_MS), and only when a person presses "Cập nhật DAV". */
export const REFRESH_PAGE = 500;
export const REFRESH_PAUSE_MS = 1500;

/** A copy run that did not finish, kept in the browser so the next press goes on
 *  from it instead of from page one (user, 2026-12-09). `next` = the first page not
 *  yet asked for; `failed` = pages that still failed after their retries, asked again
 *  first. No database row, no cost: it lives only in the browser that ran it. */
export type RefreshState = { at: string; next: number; total: number; failed: number[] };
export const REFRESH_RETRY_WAITS_MS = [3_000, 8_000];   // a page is tried 1 + 2 times
export const REFRESH_GIVE_UP = 3;                       // this many pages failing IN A ROW = DAV is down: stop

export function newRefresh(at: string): RefreshState { return { at, next: 0, total: 0, failed: [] }; }

/** The run is complete only when every page was read and none is left to retry. */
export function refreshDone(s: RefreshState): boolean {
  return s.failed.length === 0 && s.total > 0 && s.next >= s.total;
}

/** A page that failed after its retries: remember it and move past it, unless the last
 *  REFRESH_GIVE_UP pages in a row all failed — then DAV is down, so those pages are put
 *  back as not-yet-asked (the run resumes at the first of them) and the run stops. */
export function pageFailed(s: RefreshState, skip: number, streak: number): { state: RefreshState; stop: boolean } {
  if (streak + 1 >= REFRESH_GIVE_UP) {
    const back = skip - streak * REFRESH_PAGE;
    return { state: { ...s, next: Math.min(s.next, back), failed: s.failed.filter((f) => f < back || f > skip) }, stop: true };
  }
  return { state: { ...s, next: Math.max(s.next, skip + REFRESH_PAGE), failed: [...new Set([...s.failed, skip])].sort((a, b) => a - b) }, stop: false };
}

/** Parse what the browser kept; anything malformed is treated as no saved run. */
export function readRefreshState(raw: string | null): RefreshState | null {
  try {
    const s = JSON.parse(raw ?? "null");
    if (!s || typeof s.at !== "string" || !Number.isFinite(s.next) || !Number.isFinite(s.total) || !Array.isArray(s.failed)) return null;
    return { at: s.at, next: s.next, total: s.total, failed: s.failed.filter((f: unknown) => Number.isInteger(f) && (f as number) >= 0) };
  } catch { return null; }
}

/** The request for one page of the WHOLE registry: no name, no number. */
export function davPageBody(skip: number, max = REFRESH_PAGE) {
  return { KichHoat: true, skipCount: Math.max(0, Math.floor(skip)), maxResultCount: max, sorting: null, SoDangKyThuoc: {} };
}

export function davRegistryRow(it: DavItem, at: string) {
  return {
    reg_no: it.reg_no.trim().toUpperCase(), product: it.product, ingredient: it.ingredient, strength: it.strength, active: it.active,
    dosage_form: it.dosage_form, packaging: it.packaging, company: it.company, country: it.country,
    expires: it.expires && /^\d{4}-\d{2}-\d{2}$/.test(it.expires) ? it.expires : null, expired: it.expired,
    search: fold([it.product, it.reg_no, it.ingredient].join(" ")), refreshed_at: at,
  };
}

/** Rows to store from one DAV page: no registration number = nothing to key on;
 *  a number repeated in one page keeps its last row (Postgres refuses an upsert
 *  that touches one key twice). */
export function davRegistryRows(items: DavItem[], at: string) {
  const byReg = new Map<string, ReturnType<typeof davRegistryRow>>();
  for (const it of items) if (it.reg_no.trim()) { const r = davRegistryRow(it, at); byReg.set(r.reg_no, r); }
  return [...byReg.values()];
}

/** The PostgREST filter for a search: every word must appear (in any order), and
 *  only letters, digits and dashes reach the query. "" when nothing is searchable. */
export function registryFilter(q: string): string {
  const words = fold(q).split(/[^a-z0-9-]+/).filter((w) => w.length > 0).slice(0, 5);
  if (words.join("").length < 2) return "";
  return words.map((w) => `search=ilike.*${w}*`).join("&");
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
/** One packaging DAV lists, as (count, unit) pairs: "hộp 3 vỉ x 10 viên" →
 *  [[3,"vỉ"],[10,"viên"]]. Sizes (ml, g, mg, kg, %) are not units and drop out. */
function countTokens(piece: string): [number, string][] {
  const out: [number, string][] = [];
  for (const m of piece.matchAll(/(\d+)\s*([a-zà-ỹđ]+)/g)) {
    const unit = m[2] === "tube" ? "tuýp" : m[2];
    if (UNITS.includes(unit) && Number(m[1]) > 0) out.push([Number(m[1]), unit]);
  }
  return out;
}

/** Every box size DAV's packaging names, in selling units, distinct and in order.
 *  DAV often lists several: "Hộp 3 vỉ x 10 viên; Hộp 10 vỉ x 10 viên" → [30, 100].
 *  Its shorthand "Hộp 3 vỉ, 10 vỉ x 10 viên" means each vỉ holds 10 viên → [30, 100]:
 *  an option that stops at an outer unit takes the rest from the last option.
 *  A pack that IS the selling unit ("Chai 100ml", "Hộp 1 lọ") → [1]. Checked against
 *  DAV's 100 most common packagings, 2026-12-09. */
export function boxOptions(packaging: string): number[] {
  const pieces = part(packaging).split(/[;,\n]|\s+hoặc\s+/).map((x) => x.trim()).filter(Boolean);
  const tokens = pieces.map(countTokens);
  const last = [...tokens].reverse().find((t) => t.length) ?? [];
  const out: number[] = [];
  pieces.forEach((piece, i) => {
    let t = tokens[i];
    if (t.length && t !== last) {
      const k = last.findIndex(([, u]) => u === t[t.length - 1][1]);
      if (k >= 0 && k < last.length - 1) t = [...t, ...last.slice(k + 1)];
    }
    let n = t.reduce((a, [c]) => a * c, t.length ? 1 : 0);
    if (!n) {   // no count at all: "Chai 100ml", "Túi PE hàn kín chứa 50g" — the pack is the unit
      const head = piece.split(/[\s,x×()]+/).filter(Boolean)[0] ?? "";
      if (UNITS.includes(head === "tube" ? "tuýp" : head) && i === 0) n = 1;
    }
    if (n && !out.includes(n)) out.push(n);
  });
  return out;
}

/** How many selling units one box holds, from DAV's packaging; 0 = DAV names no
 *  size or several different ones, so a person types the box the vendor sells.
 *  Vendors quote a price per box; the price per selling unit is that ÷ this
 *  (user, 2026-12-09). */
export function unitsPerBox(packaging: string): number {
  const o = boxOptions(packaging);
  return o.length === 1 ? o[0] : 0;
}

/** Buying price of ONE selling unit from the box price; 0 when either is missing. */
export const unitCostFromBox = (boxCost: number, perBox: number) => (boxCost > 0 && perBox > 0 ? boxCost / perBox : 0);

/** The units offered in the add form's "Đơn vị tính" box (typing another is allowed). */
export const SELLING_UNITS = UNITS.filter((u) => u !== "tube");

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
