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

/** Why a call to DAV failed, for the person reading it. Node says only "fetch failed"
 *  when no connection was made and keeps the reason in `cause`. DAV has dropped
 *  connections from our server (Vercel, Singapore) since about 2026-12-24 while a PC in
 *  Vietnam gets through: scripts/dav-copy.mts takes the copy from such a PC. */
export function davFetchError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const code = (e.cause as { code?: string } | undefined)?.code;
  return e.message === "fetch failed" ? `DAV không nhận kết nối từ máy chủ của mình${code ? `, ${code}` : ""}` : e.message;
}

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

/** The same lookup by DAV's "SĐK cũ": a renewed licence is listed under its new
 *  number only, while the box on the shelf still carries the old one (VN-15514-12 =
 *  300110035826 since 29/05/2026). Asked only when the number itself finds nothing. */
export function davOldNumberBody(q: string, max = 10) {
  return { KichHoat: true, skipCount: 0, maxResultCount: max, sorting: null, SoDangKyThuoc: { soDangKyCu: q.trim().toUpperCase() } };
}

export interface DavItem {
  /** DAV's "SĐK cũ": the number this licence had before it was renewed; "" when none. */
  old_reg_no?: string;
  reg_no: string; product: string; ingredient: string; strength: string; dosage_form: string;
  active: string;   // DAV's raw "Hoạt chất chính": ingredients WITH amounts, as written
  packaging: string; maker: string; company: string; country: string;
  expires: string | null; expired: boolean;
  /** DAV's "Được tiếp tục sử dụng GĐKLH" tick (isDuocPhep): the licence date has
   *  passed but a renewal was filed, so the drug may still be sold (Luật Dược
   *  44/2024, Điều 56 khoản 8 điểm c). The page shows such a number as "Hiệu lực". */
  continued?: boolean;
  renewal_no?: string;              // mã hồ sơ gia hạn, "127195/TT90"
  renewal_received?: string | null; // ngày tiếp nhận hồ sơ gia hạn, YYYY-MM-DD
  withdrawn?: boolean;              // isDaRutSoDangKy: the licence was withdrawn
  /** On DAV's "Danh mục thuốc không kê đơn" (our copy only; unknown on a live lookup). */
  otc?: boolean | null;
}

/** May the drug be sold on this licence: not withdrawn, and in date or renewing. */
export const licenceValid = (it: Pick<DavItem, "expired" | "continued" | "withdrawn">) =>
  !it.withdrawn && (!it.expired || !!it.continued);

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
    const reg = String(x?.soDangKy ?? ""), old = String(x?.soDangKyCu ?? "").trim().toUpperCase();
    return {
      reg_no: reg,
      old_reg_no: old === reg.trim().toUpperCase() ? "" : old,   // DAV repeats the number itself on some rows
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
      continued: x?.isDuocPhep === true,
      renewal_no: String(x?.maSoHoSoGiaHan ?? "").trim(),
      renewal_received: typeof x?.ngayTiepNhanHSGiaHan === "string" ? x.ngayTiepNhanHSGiaHan.slice(0, 10) : null,
      withdrawn: x?.isDaRutSoDangKy === true,
    };
  }).filter((d) => d.reg_no || d.product);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ── Our copy of the DAV registry (pharmacy_dav_registry) ─────────────────────
/** One refresh request = one DAV page. DAV's lookup is not a published API, so the
 *  copy is taken a page at a time with a pause between pages (the browser drives it,
 *  see REFRESH_PAUSE_MS), and only when a person presses "Cập nhật DAV".
 *  50 is DAV's own ceiling: it answers a larger ask with 50 rows (seen 2026-12-25;
 *  probably 500 until mid December). Keep this at or under it: a failed page is skipped by
 *  REFRESH_PAGE, so a larger number silently loses the rows in between. */
export const REFRESH_PAGE = 50;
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

/** Which DAV list a refresh page reads: the whole registry, or its "Danh mục thuốc
 *  không kê đơn" (~5,200 rows) — the same endpoint, filtered the way DAV's own
 *  /congbothuockhongkedon page filters it (captured 2026-12-16). */
export type DavList = "all" | "otc";

/** The request for one page of the WHOLE registry (no name, no number), or of the OTC list. */
export function davPageBody(skip: number, max = REFRESH_PAGE, list: DavList = "all") {
  return {
    KichHoat: true, skipCount: Math.max(0, Math.floor(skip)), maxResultCount: max, sorting: null,
    SoDangKyThuoc: list === "otc" ? { thongTinThuocCoBan_LoaiThuocId: 1 } : {},
  };
}

/** The columns migration 20261216090000 added; a copy without them drops these. */
export const RENEWAL_COLUMNS = ["continued", "renewal_no", "renewal_received", "withdrawn", "otc"] as const;

/** Added by migration 20261224090000; a copy without it drops only this one. */
export const OLD_REG_COLUMN = "old_reg_no";

/** `otc` is written ONLY by the OTC list's pages, so a registry page never clears it. */
export function davRegistryRow(it: DavItem, at: string, otc = false) {
  const day = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  return {
    continued: !!it.continued, renewal_no: it.renewal_no ?? "", renewal_received: day(it.renewal_received), withdrawn: !!it.withdrawn,
    ...(otc ? { otc: true } : {}),
    reg_no: it.reg_no.trim().toUpperCase(), old_reg_no: it.old_reg_no ?? "", product: it.product, ingredient: it.ingredient, strength: it.strength, active: it.active,
    dosage_form: it.dosage_form, packaging: it.packaging, company: it.company, country: it.country,
    expires: it.expires && /^\d{4}-\d{2}-\d{2}$/.test(it.expires) ? it.expires : null, expired: it.expired,
    search: fold([it.product, it.reg_no, it.ingredient, it.old_reg_no ?? ""].join(" ")), refreshed_at: at,
  };
}

/** Rows to store from one DAV page: no registration number = nothing to key on;
 *  a number repeated in one page keeps its last row (Postgres refuses an upsert
 *  that touches one key twice). */
export function davRegistryRows(items: DavItem[], at: string, otc = false) {
  const byReg = new Map<string, ReturnType<typeof davRegistryRow>>();
  for (const it of items) if (it.reg_no.trim()) { const r = davRegistryRow(it, at, otc); byReg.set(r.reg_no, r); }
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
const UNITS = ["viên", "gói", "ống", "chai", "lọ", "tuýp", "vỉ", "túi", "bình", "bút", "bơm", "miếng", "cái", "hộp", "hoàn", "cốc", "can", "que", "tép", "bộ", "kit"];
/** DAV's spelling slips and English words for the same units (counted on the whole
 *  registry, 2026-12-09: "10 vi x 10 vien", "1 tube", "2 syringe"). */
const UNIT_ALIAS: Record<string, string> = {
  tube: "tuýp", túyp: "tuýp", vi: "vỉ", ví: "vỉ", vĩ: "vỉ", vien: "viên", vên: "viên", viờn: "viên",
  ông: "ống", lo: "lọ", syringe: "bơm", syringes: "bơm", xylanh: "bơm", sachet: "gói", "kít": "kit",
};
const unitOf = (w: string) => { const u = UNIT_ALIAS[w] ?? w; return UNITS.includes(u) ? u : ""; };
/** The packaging text ready to read: lower case, notes in brackets gone ("(11 viên
 *  trắng và 10 viên hồng)" is not a second count), "100.000" read as one number,
 *  "10vỉx10viên" spaced out. Line breaks kept: they separate box sizes. */
function packText(packaging: string): string {
  return (packaging ?? "").normalize("NFC").toLowerCase()
    .replace(/\([^()]*\)/g, " ")
    .replace(/(\d)\.(\d{3})(?!\d)/g, "$1$2")
    .replace(/([a-zà-ỹđ])[x×](\d)/g, "$1 x $2");
}
/** One packaging DAV lists, as (count, unit) pairs: "hộp 3 vỉ x 10 viên" →
 *  [[3,"vỉ"],[10,"viên"]]. Sizes (ml, g, mg, kg, %) are not units and drop out,
 *  and so does a decimal ("1,5 ml"). */
function countTokens(piece: string): [number, string][] {
  const out: [number, string][] = [];
  for (const m of piece.matchAll(/(?<![\d,.])(\d+)\s*([a-zà-ỹđ]+)/g)) {
    const unit = unitOf(m[2]);
    if (unit && Number(m[1]) > 0) out.push([Number(m[1]), unit]);
  }
  return out;
}

/** Each box size DAV's packaging names, as its full (count, unit) chain.
 *  DAV lists several, separated by ";", ",", ".", a line break, "hoặc", "và", or
 *  nothing at all before the next "Hộp …"/"Chai …". A comma or point between two
 *  digits is a decimal ("1,5ml"), never a separator. What follows "+" or "kèm" is
 *  an extra in a kit ("1 lọ bột + 2 ống nước cất"), not part of the count.
 *  DAV's shorthands borrow from the NEXT size that names the rest:
 *  "Hộp 3 vỉ, 10 vỉ x 10 viên" → 3 vỉ x 10 viên; "Hộp 2, 3, 10 vỉ x 10 viên" and
 *  "Chai 100, 200 viên" → a bare number takes the next size's units.
 *  A pack with no count anywhere ("Chai 100ml", "Túi PE hàn kín chứa 50g") is one
 *  unit of itself; "Hộp, 3 vỉ x 10 viên" is 30 viên, not 1 hộp. */
type Chain = [number, string][];
const fmtChain = (t: Chain) => t.map(([c, u]) => `${c} ${u}`).join(" x ");
function packChains(packaging: string): { t: Chain; label: string }[] {
  const pieces = packText(packaging)
    .replace(/(?<=[a-zà-ỹđ])\s+(?=(?:hộp|chai|lọ|túi|tuýp)\s+\d)/g, ";")
    .split(/[;\n\r]|\.(?!\d)|(?<!\d),|,(?!\d)|\s+(?:hoặc|và)\s+/)
    .map((x) => part(x.split(/\+|\skèm\s/)[0]).replace(/^[^\p{L}\d]+/u, "")).filter(Boolean);   // "- Hộp…" bullets
  const tokens = pieces.map(countTokens);
  const counted = tokens.some((t) => t.length);
  // A size written as a bare count takes the words before the same count in an
  // earlier size: "Hộp 3 vỉ, 10 vỉ x 10 viên" → "Hộp 10 vỉ…"; "Hộp 1 chai 30 viên,
  // 60 viên" → "Hộp 1 chai 60 viên". Else the first size's container word.
  const container = pieces[0]?.match(/^([a-zà-ỹđ]+)\s/)?.[1] ?? "";
  const named = (label: string, i: number) => {
    if (!/^\d/.test(label)) return label;
    const unit = label.match(/^\d+\s*([a-zà-ỹđ]+)/)?.[1] ?? "";
    for (let j = i - 1; j >= 0 && unit; j--) {
      const before = pieces[j].match(new RegExp(`^(\\D.*?)\\d+\\s*${unit}(?![a-zà-ỹđ])`))?.[1];
      if (before?.trim()) return `${before.trim()} ${label}`;
    }
    return container ? `${container} ${label}` : label;
  };
  return pieces.map((piece, i): { t: Chain; label: string } => {
    let t = tokens[i];
    const bare = t.length ? null : piece.match(/^(\D*?)(\d+)$/);
    if (bare) {
      const next = tokens.slice(i + 1).find((x) => x.length);
      if (!next) return { t: [], label: "" };
      const chain: Chain = [[Number(bare[2]), next[0][1]], ...next.slice(1)];
      return { t: chain, label: named(`${bare[1]}${fmtChain(chain)}`.trim(), i) };
    }
    if (t.length) {
      const u = t[t.length - 1][1];
      const at = (x: Chain) => x.findIndex(([, v]) => v === u);
      const next = tokens.slice(i + 1).find((x) => at(x) >= 0 && at(x) < x.length - 1);
      const rest = next ? next.slice(at(next) + 1) : [];
      t = [...t, ...rest].filter(([c]) => c > 0);
      return { t, label: named(rest.length ? `${piece} x ${fmtChain(rest)}` : piece, i) };
    }
    const head = unitOf(piece.split(/[\s,x×]+/).filter(Boolean)[0] ?? "");
    return head && i === 0 && !counted ? { t: [[1, head]], label: piece } : { t: [], label: "" };
  }).filter((c) => c.t.length);
}

/** The boxes DAV's packaging names, one per size it lists, each with the text to
 *  use as Quy cách once a person picks it and the selling units it holds:
 *  "Hộp 3 vỉ, 10 vỉ x 10 viên" → "Hộp 3 vỉ x 10 viên" (30), "Hộp 10 vỉ x 10 viên"
 *  (100). Only boxes counted in the same unit as the first; distinct by text. */
export function packOptions(packaging: string): { label: string; n: number }[] {
  const chains = packChains(packaging);
  const unit = chains[0]?.t[chains[0].t.length - 1][1];
  const out: { label: string; n: number }[] = [];
  for (const { t, label } of chains) {
    if (t[t.length - 1][1] !== unit) continue;
    const text = label.charAt(0).toUpperCase() + label.slice(1);
    if (!out.some((o) => o.label === text)) out.push({ label: text, n: t.reduce((a, [c]) => a * c, 1) });
  }
  return out;
}

/** The one box of that size, when exactly one has it ("" otherwise): picking a size
 *  also picks the Quy cách when there is no doubt which box it is. */
export function packFor(packaging: string, n: number): string {
  const hits = packOptions(packaging).filter((o) => o.n === n);
  return hits.length === 1 ? hits[0].label : "";
}

export function sellingUnit(packaging: string): string {
  const first = packChains(packaging)[0]?.t;
  return first ? first[first.length - 1][1] : "";
}

/** Every box size DAV's packaging names, in selling units, distinct and in order:
 *  "Hộp 3 vỉ x 10 viên. Chai 100 viên" → [30, 100]. Only sizes counted in the same
 *  unit as the first one: "Hộp 20 ống x 5ml; Hộp 1 chai 60ml" → [20] (a chai is
 *  another product to stock, with its own unit). Checked against every packaging in
 *  the DAV registry (20,184 texts, 55,016 drugs), 2026-12-09. */
export function boxOptions(packaging: string): number[] {
  const out: number[] = [];
  for (const { n } of packOptions(packaging)) if (!out.includes(n)) out.push(n);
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
export const SELLING_UNITS = UNITS;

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
