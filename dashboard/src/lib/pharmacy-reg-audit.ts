// ── /pharmacy → Danh mục → "Kiểm tra SĐK": every KiotViet product's số đăng ký ──
// One KiotViet product read per click (the route), each number classified by
// lib/pharmacy-decree163.ts and looked up in what we already hold: the DAV registry
// copy and any check recorded in pharmacy_reg_checks (view pharmacy_reg_status).
// Nothing is fetched from a government site. Pure, so
// scripts/pharmacy-reg-audit.test.mts pins it offline.

import { categoryLabel, classifyRegNo, regNoCandidates, type Category } from "@/lib/pharmacy-decree163";

export type AuditFlag = "EXPIRED" | "NOT_IN_DAV" | "MALFORMED" | "NAME_DIFFERS" | "MISSING" | "RENEWED" | "RENEWING" | "OK";

/** Worst first: the order the list is shown in. */
export const FLAG_ORDER: AuditFlag[] = ["EXPIRED", "NOT_IN_DAV", "MALFORMED", "NAME_DIFFERS", "MISSING", "RENEWED", "RENEWING", "OK"];

export const FLAG_LABEL: Record<AuditFlag, string> = {
  EXPIRED: "Hết hiệu lực",
  NOT_IN_DAV: "Không có trên DAV",
  MALFORMED: "SĐK sai mẫu",
  NAME_DIFFERS: "Tên khác DAV",
  MISSING: "Chưa có SĐK",
  RENEWED: "Đã đổi số mới",
  RENEWING: "Đang gia hạn",
  OK: "Đạt",
};

export interface AuditProduct { code: string; name: string; onHand: number; regNo: string }

/** A row of pharmacy_reg_status (or the DAV copy read the same way). */
export interface RegStatus {
  reg_no: string;
  license_status: "HIEU_LUC" | "HET_HIEU_LUC" | null;
  license_expires: string | null;
  dav_product: string | null;
  status_source: string | null;
  /** Past its date, renewal filed, DAV ticks "được tiếp tục sử dụng" (migration
   *  20261216090000; absent before it). license_status is HIEU_LUC then. */
  renewing?: boolean | null;
  renewal_no?: string | null;
  renewal_received?: string | null;
}

export interface AuditRow {
  code: string;
  name: string;
  onHand: number;
  regNo: string;        // as KiotViet holds it
  normalized: string;
  category: Category;
  label: string;        // "Thuốc · kê đơn", "TPCN", …
  flag: AuditFlag;
  detail: string;
  davProduct: string | null;
  expires: string | null;
  /** Valid DAV numbers for a product of the same name and strength: the number the
   *  box probably carries now. A hint for a person to check, never written anywhere. */
  suggest: Suggestion[];
}

/** The licence that replaced an old number: DAV's "SĐK cũ" (migration 20261224090000). */
export interface Successor { reg_no: string; old_reg_no: string; product: string; expires: string | null; expired: boolean; continued: boolean; withdrawn: boolean }

/** A still-valid row of the DAV copy (pharmacy_dav_registry). */
export interface DavCandidate { reg_no: string; product: string; strength: string; expires: string | null }
export interface Suggestion { regNo: string; product: string; expires: string | null }

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
const words = (s: string) => fold(s).replace(/\([^()]*\)\s*$/, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

const compact = (s: string) => fold(s).replace(/\([^()]*\)\s*$/, "").replace(/[^a-z0-9]/g, "");
const sharedPrefix = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };

/** KiotViet's name and DAV's share no first word: "Cegaric 80" vs "Febuxostat SPM 80".
 *  Spacing and short forms are not a difference: "LevoDHG 500" = "LevoDHG500",
 *  "Alphachoay" = "Alphachymotrypsine choay" (7+ letters alike from the start). */
export function namesDiffer(kiot: string, dav: string): boolean {
  const a = words(kiot), b = words(dav);
  if (!a.length || !b.length) return false;
  if (b.includes(a[0]) || a.includes(b[0])) return false;
  return sharedPrefix(compact(kiot), compact(dav)) < 7;
}

// ── The number the box probably carries now ──────────────────────────────────
// An old number (VN-0465-06) or an expired one usually means the drug was
// registered again under a new number. Found by NAME in the DAV copy: same first
// word, same strengths, no variant word KiotViet's name lacks (Clopistad 75 is not
// "Clopistad plus").

const VARIANTS = new Set(["plus", "forte", "mr", "xr", "sr", "er", "od", "ez", "hct", "duo", "kid", "kids", "extra", "max", "new", "fort", "comp", "am", "co"]);
const nums = (s: string) => new Set((fold(s).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")));
const alpha = (s: string) => fold(s).replace(/\([^()]*\)\s*$/, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !/\d/.test(w));
const wordMatch = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));

/** The word a product is searched by: its first word of 4+ letters, "" if none. */
export function suggestKeyword(name: string): string {
  return alpha(name).find((w) => w.length >= 4) ?? "";
}

export function pickSuggestions(name: string, dav: DavCandidate[], not: string[] = [], today = new Date().toISOString().slice(0, 10)): Suggestion[] {
  const kw = alpha(name);
  const key = suggestKeyword(name);
  if (!key) return [];
  const want = nums(name.replace(/\([^()]*\)\s*$/, ""));
  const scored: { c: DavCandidate; extra: number; hit: number }[] = [];
  for (const c of dav) {
    if (not.includes(c.reg_no.trim().toUpperCase())) continue;
    const dw = alpha(c.product);
    if (!dw.length || (!wordMatch(dw[0], key) && !dw.includes(key))) continue;
    if (dw.some((w) => VARIANTS.has(w) && !kw.includes(w))) continue;
    const have = nums(`${c.product} ${c.strength}`);
    if ([...want].some((n) => !have.has(n))) continue;
    const hit = kw.filter((w) => dw.some((d) => wordMatch(w, d))).length;
    scored.push({ c, hit, extra: dw.filter((d) => !kw.some((w) => wordMatch(w, d))).length });
  }
  // DAV keeps old numbers with no expiry date (VD-12590-10) beside the current one:
  // a dated number wins, and an undated one is offered only when nothing is dated.
  const dated = scored.filter((x) => x.c.expires && x.c.expires.slice(0, 10) >= today);
  const pool = dated.length ? dated : scored.filter((x) => !x.c.expires);
  pool.sort((a, b) => b.hit - a.hit || a.extra - b.extra || (b.c.expires ?? "").localeCompare(a.c.expires ?? ""));
  const seen = new Set<string>();
  return pool.filter((x) => !seen.has(x.c.reg_no) && seen.add(x.c.reg_no)).slice(0, 2)
    .map((x) => ({ regNo: x.c.reg_no.trim(), product: x.c.product, expires: x.c.expires }));
}

/** A tiêu chuẩn cơ sở ("TCCS 01:2009/PG", "03:2020/BBT"): a quality standard number
 *  printed on consumables, not a registration number. */
const STANDARD = /TCCS|^\d+\s*:\s*\d{4}\//i;

const ddmmyyyy = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

/** Which of several numbers in one field to judge: one DAV holds as valid, else one
 *  DAV holds, else the first that has a known shape, else the first. */
function pickNumber(raw: string, statuses: Map<string, RegStatus>) {
  const all = regNoCandidates(raw).map((n) => classifyRegNo(n));
  if (all.length <= 1) return { c: classifyRegNo(raw), others: 0 };
  const c = all.find((x) => statuses.get(x.regNo)?.license_status === "HIEU_LUC")
    ?? all.find((x) => statuses.has(x.regNo)) ?? all.find((x) => x.category !== "UNKNOWN") ?? all[0];
  return { c, others: all.length - 1 };
}

export function auditProducts(products: AuditProduct[], statuses: Map<string, RegStatus>, dav: DavCandidate[] = [], successors: Successor[] = []): AuditRow[] {
  const next = new Map(successors.filter((s) => s.old_reg_no && !s.withdrawn && (!s.expired || s.continued)).map((s) => [s.old_reg_no.trim().toUpperCase(), s]));
  const rows = products.map((p): AuditRow => {
    const { c, others } = pickNumber(p.regNo, statuses);
    const st = c.regNo ? statuses.get(c.regNo) : undefined;
    const base = {
      code: p.code, name: p.name, onHand: p.onHand, regNo: p.regNo, normalized: c.regNo, category: c.category,
      label: categoryLabel(c), davProduct: st?.dav_product ?? null, expires: st?.license_expires ?? null, suggest: [] as Suggestion[],
    };
    if (c.form === "EMPTY") return { ...base, flag: "MISSING", detail: "KiotViet không ghi số đăng ký" };
    if (c.category === "UNKNOWN") {
      return { ...base, flag: "MALFORMED", detail: STANDARD.test(p.regNo)
        ? `"${p.regNo}" là số tiêu chuẩn cơ sở (TCCS), không phải số đăng ký. Vật tư y tế ghi số công bố (…/PCBA-…)`
        : `"${p.regNo}" không khớp mẫu số đăng ký nào` };
    }
    if (st?.license_status === "HET_HIEU_LUC") {
      const on = ddmmyyyy(st.license_expires);
      return { ...base, flag: "EXPIRED", detail: `${st.status_source === "dav_registry" ? "DAV" : "Đã kiểm tra"}: hết hiệu lực${on ? ` từ ${on}` : ""}${st.dav_product ? ` (DAV ghi: ${st.dav_product})` : ""}` };
    }
    const nx = c.category === "DRUG" && !st ? next.get(c.regNo) : undefined;
    if (nx) {
      // Same drug, licence renewed under a new number. Boxes already made keep the old one.
      const on = ddmmyyyy(nx.expires);
      const seen = { ...base, davProduct: nx.product, expires: nx.expires };
      if (namesDiffer(p.name, nx.product)) return { ...seen, flag: "NAME_DIFFERS", detail: `DAV ghi số này (nay là ${nx.reg_no}) cho "${nx.product}"` };
      return { ...seen, flag: "RENEWED", detail: `SĐK cũ, nay là ${nx.reg_no}${on ? ` (hiệu lực đến ${on})` : ""}. Giữ số in trên hộp; đổi khi nhập lô in số mới.` };
    }
    if (c.category === "DRUG" && !st) {
      const traditional = c.drug?.traditional;
      return { ...base, flag: "NOT_IN_DAV", detail: traditional ? "Không có trong bản sao DAV — thuốc cổ truyền, tra ở cổng YDCT" : "Không có trong bản sao DAV (bấm Cập nhật DAV nếu bản sao cũ)" };
    }
    if (st?.license_status === "HIEU_LUC" && st.renewing) {
      // Luật Dược 44/2024, Điều 56 khoản 8 điểm c: sold on while the renewal is decided
      const on = ddmmyyyy(st.license_expires), got = ddmmyyyy(st.renewal_received ?? null);
      const named = st.dav_product && namesDiffer(p.name, st.dav_product) ? ` DAV ghi: ${st.dav_product}.` : "";
      return { ...base, flag: "RENEWING", detail: `Hết hạn${on ? ` ${on}` : ""} nhưng đã nộp hồ sơ gia hạn${st.renewal_no ? ` ${st.renewal_no}` : ""}${got ? ` (nhận ${got})` : ""}: DAV cho tiếp tục sử dụng.${named}` };
    }
    if (c.category === "DRUG" && st?.dav_product && namesDiffer(p.name, st.dav_product)) {
      return { ...base, flag: "NAME_DIFFERS", detail: `DAV ghi số này cho "${st.dav_product}"` };
    }
    if (others) {
      const ok = st?.license_status === "HIEU_LUC" ? `Hiệu lực${st.license_expires ? ` đến ${ddmmyyyy(st.license_expires)}` : ""}` : "";
      return { ...base, flag: "OK", detail: `${ok ? `${ok}. ` : ""}Ô SĐK ghi ${others + 1} số, đã xét ${c.regNo}: nên chỉ giữ một số` };
    }
    const checked = st?.license_status === "HIEU_LUC" ? `Hiệu lực${st.license_expires ? ` đến ${ddmmyyyy(st.license_expires)}` : ""}` : c.category === "DRUG" ? "" : "Không phải thuốc: chưa có tra cứu lưu sẵn";
    return { ...base, flag: "OK", detail: checked };
  });
  for (const r of rows) {
    if (r.flag === "OK" || r.flag === "RENEWED" || r.flag === "RENEWING" || (r.category !== "DRUG" && r.category !== "UNKNOWN")) continue;
    r.suggest = pickSuggestions(r.name, dav, [r.normalized]);
  }
  const rank = (f: AuditFlag) => FLAG_ORDER.indexOf(f);
  return rows.sort((a, b) => rank(a.flag) - rank(b.flag) || b.onHand - a.onHand || a.code.localeCompare(b.code));
}

export function countFlags(rows: AuditRow[]): Record<AuditFlag, number> {
  const out = Object.fromEntries(FLAG_ORDER.map((f) => [f, 0])) as Record<AuditFlag, number>;
  for (const r of rows) out[r.flag] += 1;
  return out;
}

/** PostgREST in.(…) list, each value quoted so "/" and "," inside an ĐKSP number survive. */
export const inList = (values: string[]) => `in.(${values.map((v) => `"${encodeURIComponent(v.replace(/"/g, ""))}"`).join(",")})`;
