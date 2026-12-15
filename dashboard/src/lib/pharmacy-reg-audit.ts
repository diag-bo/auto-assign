// ── /pharmacy → Danh mục → "Kiểm tra SĐK": every KiotViet product's số đăng ký ──
// One KiotViet product read per click (the route), each number classified by
// lib/pharmacy-decree163.ts and looked up in what we already hold: the DAV registry
// copy and any check recorded in pharmacy_reg_checks (view pharmacy_reg_status).
// Nothing is fetched from a government site. Pure, so
// scripts/pharmacy-reg-audit.test.mts pins it offline.

import { categoryLabel, classifyRegNo, type Category } from "@/lib/pharmacy-decree163";

export type AuditFlag = "EXPIRED" | "NOT_IN_DAV" | "MALFORMED" | "NAME_DIFFERS" | "MISSING" | "OK";

/** Worst first: the order the list is shown in. */
export const FLAG_ORDER: AuditFlag[] = ["EXPIRED", "NOT_IN_DAV", "MALFORMED", "NAME_DIFFERS", "MISSING", "OK"];

export const FLAG_LABEL: Record<AuditFlag, string> = {
  EXPIRED: "Hết hiệu lực",
  NOT_IN_DAV: "Không có trên DAV",
  MALFORMED: "SĐK sai mẫu",
  NAME_DIFFERS: "Tên khác DAV",
  MISSING: "Chưa có SĐK",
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
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
const words = (s: string) => fold(s).replace(/\([^()]*\)\s*$/, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

/** KiotViet's name and DAV's share no first word: "Cegaric 80" vs "Febuxostat SPM 80". */
export function namesDiffer(kiot: string, dav: string): boolean {
  const a = words(kiot), b = words(dav);
  if (!a.length || !b.length) return false;
  return !b.includes(a[0]) && !a.includes(b[0]);
}

const ddmmyyyy = (iso: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

export function auditProducts(products: AuditProduct[], statuses: Map<string, RegStatus>): AuditRow[] {
  const rows = products.map((p): AuditRow => {
    const c = classifyRegNo(p.regNo);
    const st = c.regNo ? statuses.get(c.regNo) : undefined;
    const base = {
      code: p.code, name: p.name, onHand: p.onHand, regNo: p.regNo, normalized: c.regNo, category: c.category,
      label: categoryLabel(c), davProduct: st?.dav_product ?? null, expires: st?.license_expires ?? null,
    };
    if (c.form === "EMPTY") return { ...base, flag: "MISSING", detail: "KiotViet không ghi số đăng ký" };
    if (c.category === "UNKNOWN") return { ...base, flag: "MALFORMED", detail: `"${p.regNo}" không khớp mẫu số đăng ký nào` };
    if (st?.license_status === "HET_HIEU_LUC") {
      const on = ddmmyyyy(st.license_expires);
      return { ...base, flag: "EXPIRED", detail: `${st.status_source === "dav_registry" ? "DAV" : "Đã kiểm tra"}: hết hiệu lực${on ? ` từ ${on}` : ""}${st.dav_product ? ` (DAV ghi: ${st.dav_product})` : ""}` };
    }
    if (c.category === "DRUG" && !st) {
      const traditional = c.drug?.traditional;
      return { ...base, flag: "NOT_IN_DAV", detail: traditional ? "Không có trong bản sao DAV — thuốc cổ truyền, tra ở cổng YDCT" : "Không có trong bản sao DAV (bấm Cập nhật DAV nếu bản sao cũ)" };
    }
    if (c.category === "DRUG" && st?.dav_product && namesDiffer(p.name, st.dav_product)) {
      return { ...base, flag: "NAME_DIFFERS", detail: `DAV ghi số này cho "${st.dav_product}"` };
    }
    const checked = st?.license_status === "HIEU_LUC" ? `Hiệu lực${st.license_expires ? ` đến ${ddmmyyyy(st.license_expires)}` : ""}` : c.category === "DRUG" ? "" : "Không phải thuốc: chưa có tra cứu lưu sẵn";
    return { ...base, flag: "OK", detail: checked };
  });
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
