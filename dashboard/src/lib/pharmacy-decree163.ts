// ── Diag Pharmacy: what a registration number says, and what Nghị định 163 asks ──
// Pure and synchronous, so it runs on every SKU as it is typed or imported, and
// scripts/pharmacy-decree163.test.mts pins it offline. Three parts:
//
//   1. normalizeRegNo — the number as a supplier invoice writes it ("vd 12345/20",
//      "893 1 1 0 0012 24") → one canonical spelling ("VD-12345-20", "893110001224").
//   2. classifyRegNo — DRUG / SUPPLEMENT / MEDICAL_DEVICE / COSMETIC, or UNKNOWN when
//      the text fits no format. Only a DRUG falls under Nghị định 163/2025's price rules.
//   3. checkSale — the price and sales rules for one SKU at one kind of facility.
//
// The retail markup cap is NOT restated here: it is MARKUP_TIERS / maxRetailPrice in
// lib/pharmacy-pricing.ts, the same rule the "Giá bán 1 đv" hover card shows, so the
// two can never disagree. Its top tier is 2% (above 1.000.000đ a unit): that is the
// figure in Nghị định 163/2025 (carried over from Nghị định 54/2017). 2.5% was
// Finance's old sheet and is over the legal cap (decided 2026-12-08).
//
// Nothing here calls a government site. Verification is a link the person opens
// (verificationLinks) plus whatever was recorded in pharmacy_reg_checks / the DAV
// registry copy, passed in as `license` and the declared prices.

import { MARKUP_TIERS, markupFor, maxRetailPrice, overDeclared } from "@/lib/pharmacy-pricing";

export { MARKUP_TIERS, markupFor };

// ── 1. Normalisation ─────────────────────────────────────────────────────────

const SPACES = /[  -​ 　﻿\t\r\n]/g;
const DASHES = /[‐-―−]/g;
/** Words an invoice puts in front of the number: "SĐK:", "Số GPLH" … */
const LABEL = /^(?:SỐ\s*)?(?:ĐKSP|DKSP|SĐK|SDK|GPLH|ĐĂNG\s*KÝ|DANG\s*KY|ĐK|DK)(?=[\s:.#-]|$)\s*[:.#-]?\s*/;

const LEGACY_PREFIX = /^(QLĐB|QLSP|QLVX|TCT|VCT|VD|VN|VS|GC)(\d*)$/;

/** "VD 12345/20", "VD12345-20", "vd - 12345 - 20" → "VD-12345-20"; herbal
 *  "V1234 H12 10" → "V1234-H12-10". null when it is not a legacy drug number. */
function legacyCanonical(s: string): string | null {
  const t = s.split(/[\s\-/.]+/).filter(Boolean);
  if (t.length < 2) return null;
  const last = t[t.length - 1];
  // Domestic herbal: V…-H12-YY (prefix may itself be split: "VD-1234-H12-10").
  if (t.length >= 3 && t[t.length - 2] === "H12" && /^\d{2}$/.test(last) && /^V[A-Z0-9]*$/.test(t[0])
      && t.slice(1, -2).every((x) => /^[A-Z0-9]+$/.test(x))) return t.join("-");
  const m = LEGACY_PREFIX.exec(t[0]);
  if (!m || !/^\d{2}$/.test(last)) return null;
  let series = "", number = "";
  if (t.length === 3 && /^\d+$/.test(t[1])) { series = m[2]; number = t[1]; }        // VN2-12345-13, VD-12345-20
  else if (t.length === 2 && m[2]) number = m[2];                                       // VD12345-20
  else return null;
  if (series.length > 1 || number.length > 6) return null;                              // "VD12 345 20": no guessing
  return `${m[1]}${series}-${number}-${last}`;
}

/** One canonical spelling of a registration number. "" for nothing usable. */
export function normalizeRegNo(raw: string | null | undefined): string {
  // Ð/ð (Icelandic eth, U+00D0/U+00F0) looks like Đ and turns up in typed numbers
  // (KiotViet "QLÐB-624-17", 2026-12-15).
  let s = (raw ?? "").normalize("NFC").replace(/[Ðð]/g, "Đ").replace(SPACES, " ").replace(DASHES, "-").trim().toUpperCase();
  s = s.replace(LABEL, "");
  s = s.replace(/\s*([/-])\s*/g, "$1").replace(/\s+/g, " ").trim();
  // The 12-digit number, however it was grouped.
  const digits = s.replace(/[\s.\-]/g, "");
  if (/^\d{12}$/.test(digits)) return digits;
  // Unaccented spellings of the suffixes and prefixes that carry a Đ.
  s = s.replace(/\/DKSP$/, "/ĐKSP").replace(/^QLDB(?=[\s\-/\d]|$)/, "QLĐB").replace(/DKLH/g, "ĐKLH");
  s = s.replace(/\/ATTP[ -]?XNCB$/, "/ATTP-XNCB");
  return legacyCanonical(s) ?? s;
}

/** A field holding several numbers ("VN-9352-05, VN-9794-10": an old and a new
 *  one) split into each, normalised. A ĐKSP number keeps its "/" parts. */
export function regNoCandidates(raw: string | null | undefined): string[] {
  const parts = (raw ?? "").split(/[,;\n]|\s+(?:và|hoặc)\s+/i).map((x) => normalizeRegNo(x)).filter(Boolean);
  return [...new Set(parts)];
}

// ── 2. Classification ────────────────────────────────────────────────────────

export type Category = "DRUG" | "SUPPLEMENT" | "MEDICAL_DEVICE" | "COSMETIC" | "UNKNOWN";
export type Prescription = "OTC" | "ETC" | "UNKNOWN";
export type SpecialControl = "NORMAL" | "CONTROLLED" | "UNKNOWN";
export type DrugGroup = "CHEMICAL" | "HERBAL" | "VACCINE" | "BIOLOGICAL" | "RAW_MATERIAL" | "CONTRACT" | "TRANSFERRED" | "OTHER";

export interface DrugInfo {
  format: "NUMERIC_12" | "LEGACY";
  /** Legacy prefix: VD, VN, VS, GC, QLĐB, QLSP, QLVX, TCT, VCT, or "H12" for herbal. */
  prefix: string | null;
  /** 12-digit: digits 1–3, the GS1 country prefix (893 = Việt Nam). */
  countryCode: string | null;
  country: string | null;
  drugGroup: DrugGroup | null;
  prescription: Prescription;
  specialControl: SpecialControl;
  /** 12-digit digit 6 (1–6 = which special-control list); null on legacy numbers. */
  controlCode: number | null;
  /** That list's name: Gây nghiện, Hướng thần, Tiền chất, Thuốc độc, … */
  controlKind: string | null;
  sequence: string | null;
  year: number | null;
  traditional: boolean;
}

export interface Classification {
  raw: string;
  regNo: string;          // normalised
  category: Category;
  /** Which format matched (or why none did). */
  form: "NUMERIC_12" | "LEGACY_DRUG" | "LEGACY_HERBAL" | "ĐKSP" | "ATTP_XNCB" | "SELF_DECLARED"
      | "PCBA" | "PCBB" | "PCBPL" | "ĐKLH" | "CBMP" | "EMPTY" | "MALFORMED";
  drug: DrugInfo | null;
  /** Things that look wrong inside an otherwise recognised number. */
  warnings: string[];
}

/** GS1 country prefixes seen on DAV's 12-digit numbers. Anything else keeps its code. */
const COUNTRIES: Record<string, string> = {
  "893": "Việt Nam", "890": "Ấn Độ", "880": "Hàn Quốc", "885": "Thái Lan", "888": "Singapore", "899": "Indonesia",
  "955": "Malaysia", "480": "Philippines", "471": "Đài Loan", "489": "Hồng Kông", "896": "Pakistan",
  "500": "Anh", "520": "Hy Lạp", "560": "Bồ Đào Nha", "590": "Ba Lan", "599": "Hungary", "594": "Romania",
  "729": "Israel", "760": "Thuỵ Sĩ", "858": "Slovakia", "859": "Séc", "869": "Thổ Nhĩ Kỳ", "380": "Bulgaria",
  "383": "Slovenia", "385": "Croatia", "750": "Mexico", "789": "Brazil", "600": "Nam Phi", "622": "Ai Cập", "626": "Iran",
};
function countryOf(code: string): string | null {
  if (COUNTRIES[code]) return COUNTRIES[code];
  const n = Number(code);
  const ranges: [number, number, string][] = [
    [0, 139, "Mỹ / Canada"], [300, 379, "Pháp"], [400, 440, "Đức"], [450, 459, "Nhật Bản"], [490, 499, "Nhật Bản"],
    [460, 469, "Nga"], [540, 549, "Bỉ / Luxembourg"], [570, 579, "Đan Mạch"], [640, 649, "Phần Lan"], [690, 699, "Trung Quốc"],
    [700, 709, "Na Uy"], [730, 739, "Thuỵ Điển"], [754, 755, "Canada"], [778, 779, "Argentina"], [800, 839, "Ý"],
    [840, 849, "Tây Ban Nha"], [870, 879, "Hà Lan"], [900, 919, "Áo"], [930, 939, "Úc"], [940, 949, "New Zealand"],
  ];
  return ranges.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}

// The 12-digit layout (Thông tư 12/2025/TT-BYT, Phụ lục V): country (GS1) · group ·
// kê đơn · special control · sequence in the year · year issued.
const GROUPS: Record<string, DrugGroup> = {
  "1": "CHEMICAL", "2": "HERBAL", "3": "VACCINE", "4": "BIOLOGICAL", "5": "RAW_MATERIAL", "6": "CONTRACT", "7": "TRANSFERRED",
};

/** Digit 6. 5 is common on ordinary antibiotics (levofloxacin, metronidazol): it is
 *  the list banned in some sectors, not a narcotic — so the label names the list. */
export const CONTROL_KINDS: Record<number, string> = {
  1: "gây nghiện", 2: "hướng thần", 3: "tiền chất", 4: "thuốc độc", 5: "cấm dùng trong một số ngành", 6: "phóng xạ",
};

/** Two-digit year → full year: 00–69 → 20xx, 70–99 → 19xx (registrations began in the 1990s). */
const fullYear = (yy: string) => { const n = Number(yy); return n < 70 ? 2000 + n : 1900 + n; };

function numeric12(n: string): { drug: DrugInfo; warnings: string[] } {
  const warnings: string[] = [];
  const cc = n.slice(0, 3), g = n[3], z = n[4], w = n[5];
  const prescription: Prescription = z === "0" ? "OTC" : z === "1" ? "ETC" : "UNKNOWN";
  if (prescription === "UNKNOWN") warnings.push(`Chữ số thứ 5 là "${z}", không phải 0 (không kê đơn) hay 1 (kê đơn)`);
  const control = Number(w);
  const specialControl: SpecialControl = w === "0" ? "NORMAL" : control >= 1 && control <= 6 ? "CONTROLLED" : "UNKNOWN";
  if (specialControl === "UNKNOWN") warnings.push(`Chữ số thứ 6 là "${w}", ngoài 0–6`);
  const drugGroup = GROUPS[g] ?? "OTHER";
  return {
    drug: {
      format: "NUMERIC_12", prefix: null, countryCode: cc, country: countryOf(cc), drugGroup, prescription, specialControl,
      controlCode: specialControl === "CONTROLLED" ? control : null,
      controlKind: specialControl === "CONTROLLED" ? CONTROL_KINDS[control] : null,
      // The 12-digit numbers began in 2022, yet DAV lists 893115243700 (Levofloxacin
      // SPM 500, valid to 2029) ending "00": the last two digits are not always a
      // year, so anything before 22 is left blank rather than read as 2000.
      sequence: n.slice(6, 10), year: Number(n.slice(10, 12)) >= 22 ? 2000 + Number(n.slice(10, 12)) : null, traditional: drugGroup === "HERBAL",
    },
    warnings,
  };
}

function legacyDrug(n: string): DrugInfo | null {
  if (/-H12-\d{2}$/.test(n) && /^V/.test(n)) {
    return { format: "LEGACY", prefix: "H12", countryCode: null, country: "Việt Nam", drugGroup: "HERBAL", prescription: "UNKNOWN",
      specialControl: "UNKNOWN", controlCode: null, controlKind: null, sequence: null, year: fullYear(n.slice(-2)), traditional: true };
  }
  const m = /^(QLĐB|QLSP|QLVX|TCT|VCT|VD|VN|VS|GC)\d?-(\d{1,6})-(\d{2})$/.exec(n);
  if (!m) return null;
  const p = m[1];
  const imported = p === "VN";
  return {
    format: "LEGACY", prefix: p, countryCode: null,
    country: imported ? null : p === "QLĐB" || p === "QLSP" || p === "QLVX" ? null : "Việt Nam",
    drugGroup: p === "QLSP" ? "BIOLOGICAL" : p === "QLVX" ? "VACCINE" : p === "TCT" || p === "VCT" ? "HERBAL" : null,
    prescription: "UNKNOWN",
    // QLĐB is the specially-controlled series. Other legacy numbers do not say: some
    // controlled drugs carry a plain VD / VN number, so "not QLĐB" is not "normal".
    specialControl: p === "QLĐB" ? "CONTROLLED" : "UNKNOWN",
    controlCode: null, controlKind: null, sequence: m[2], year: fullYear(m[3]), traditional: p === "TCT" || p === "VCT",
  };
}

/** Which of the five categories a registration number belongs to. */
export function classifyRegNo(raw: string | null | undefined): Classification {
  const r = raw ?? "";
  const n = normalizeRegNo(r);
  const out = (category: Category, form: Classification["form"], drug: DrugInfo | null = null, warnings: string[] = []): Classification =>
    ({ raw: r, regNo: n, category, form, drug, warnings });
  if (!n) return out("UNKNOWN", "EMPTY");

  // Excluded categories first: their numbers can contain digits and slashes that
  // would otherwise read as a supplement or a self-declared food.
  const dev = /\/(PCBA|PCBB|PCBPL)-/.exec(n);
  if (dev) return out("MEDICAL_DEVICE", dev[1] as "PCBA" | "PCBB" | "PCBPL");
  if (/ĐKLH/.test(n)) return out("MEDICAL_DEVICE", "ĐKLH");
  if (/\/CBMP-/.test(n)) return out("COSMETIC", "CBMP");

  if (/^\d+\/\d{4}\/ĐKSP$/.test(n)) return out("SUPPLEMENT", "ĐKSP");
  if (/^\d+\/\d{4}\/ATTP-XNCB$/.test(n)) return out("SUPPLEMENT", "ATTP_XNCB");

  if (/^\d{12}$/.test(n)) { const { drug, warnings } = numeric12(n); return out("DRUG", "NUMERIC_12", drug, warnings); }
  const legacy = legacyDrug(n);
  if (legacy) return out("DRUG", legacy.prefix === "H12" ? "LEGACY_HERBAL" : "LEGACY_DRUG", legacy);

  // Self-declared food: number / company / year — the company has at least one letter.
  const self = /^(\d+)\/([^/]*[A-ZÀ-ỸĐ][^/]*)\/(\d{4})$/.exec(n);
  if (self && Number(self[3]) >= 1990 && Number(self[3]) <= 2100) return out("SUPPLEMENT", "SELF_DECLARED");

  return out("UNKNOWN", "MALFORMED");
}

/** Short Vietnamese label for a chip. */
/** The batch table's "Kê đơn" box, read from the number (user, 2026-12-16):
 *  a 12-digit number says it in digit 5 (0 không kê đơn, 1 kê đơn); an older
 *  VD-/VN- number is không kê đơn only when DAV's "Danh mục thuốc không kê đơn"
 *  lists it (`otcListed`, from our copy). null = the number does not say; keep
 *  what the box holds (ticked by default). Never for a non-drug. */
export function prescriptionFromReg(regNo: string | null | undefined, otcListed?: boolean | null): boolean | null {
  const c = classifyRegNo(regNo);
  if (c.category !== "DRUG" || !c.drug) return null;
  if (c.drug.prescription === "ETC") return true;
  if (c.drug.prescription === "OTC" || otcListed === true) return false;
  return null;
}

export function categoryLabel(c: Classification): string {
  switch (c.category) {
    case "DRUG": {
      const d = c.drug!;
      const rx = d.prescription === "ETC" ? "kê đơn" : d.prescription === "OTC" ? "không kê đơn" : null;
      return ["Thuốc", rx, d.specialControl === "CONTROLLED" ? (d.controlKind ? `KSĐB: ${d.controlKind}` : "kiểm soát đặc biệt") : null].filter(Boolean).join(" · ");
    }
    case "SUPPLEMENT": return c.form === "SELF_DECLARED" ? "Thực phẩm (tự công bố)" : "TPCN";
    case "MEDICAL_DEVICE": return "Thiết bị y tế";
    case "COSMETIC": return "Mỹ phẩm";
    default: return c.form === "EMPTY" ? "Chưa có SĐK" : "SĐK không đúng mẫu";
  }
}

// ── 3. Price and sales rules ─────────────────────────────────────────────────

/** HOSPITAL_RETAIL: a retail pharmacy inside a medical facility — the markup cap
 *  applies. PRIVATE_RETAIL: an independent retail pharmacy — no cap, price tags and
 *  declared prices only. WHOLESALE: manufacturer / importer / wholesaler. */
export type FacilityType = "HOSPITAL_RETAIL" | "PRIVATE_RETAIL" | "WHOLESALE";

/** What Diag Pharmacy is today: the /pharmacy price is the hospital-retail cap
 *  (user, 2026-12-08). */
export const DIAG_FACILITY: FacilityType = "HOSPITAL_RETAIL";

/** Above this share over the public-hospital tender average a wholesale price is flagged. */
export const TENDER_FLAG_RATIO = 0.3;

export type LicenseStatus = "HIEU_LUC" | "HET_HIEU_LUC";

export interface SaleInput {
  regNo: string | Classification;
  facility?: FacilityType;
  /** Purchase price of ONE smallest unit, VAT included (what the markup applies to). */
  purchaseUnitPrice?: number | null;
  vat?: number;
  /** The price we mean to sell one unit at, VAT included. */
  retailPrice?: number | null;
  /** Retail price declared / listed (giá kê khai, Sở Y tế list), if any. */
  declaredRetailPrice?: number | null;
  /** WHOLESALE only: our wholesale price, the declared ceiling, the tender average. */
  wholesalePrice?: number | null;
  declaredWholesaleCeiling?: number | null;
  tenderAveragePrice?: number | null;
  /** On DAV's non-prescription (OTC) list, as checked by a person or the cache. */
  otcVerified?: boolean;
  /** From pharmacy_reg_status (the DAV registry copy, or a recorded check). */
  license?: LicenseStatus | null;
}

export type IssueCode =
  | "NOT_CLASSIFIED" | "NUMBER_WARNING" | "LICENSE_EXPIRED"
  | "NO_PURCHASE_PRICE" | "OVER_MARKUP_CAP" | "OVER_DECLARED_RETAIL"
  | "NO_WHOLESALE_CEILING" | "OVER_WHOLESALE_CEILING" | "OVER_TENDER_AVERAGE";

export interface Issue { code: IssueCode; severity: "block" | "warn"; message: string }

export interface SaleCheck {
  classification: Classification;
  facility: FacilityType;
  /** Nghị định 163/2025's price rules apply (category DRUG). */
  decree163: boolean;
  markup: number | null;
  /** Highest legal retail price for one unit, VAT included (HOSPITAL_RETAIL only). */
  maxRetailPrice: number | null;
  issues: Issue[];
  /** Duties that are not a number to check: "PRICE_TAG" = public price tag. */
  duties: ("PRICE_TAG" | "SELL_AT_OR_BELOW_DECLARED")[];
  online: { allowed: boolean; reason: string };
  /** No issue blocks the sale. */
  ok: boolean;
}

const num = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const vnd = (x: number) => `${Math.round(x).toLocaleString("vi-VN")}đ`;

/** Online checkout: only a drug that is OTC (digit 5 = 0, or on DAV's OTC list) and
 *  not specially controlled. A legacy number says neither, so it needs the OTC list,
 *  which holds no specially-controlled drug. Non-drugs are outside Nghị định 163. */
export function onlineEligibility(c: Classification, otcVerified = false): SaleCheck["online"] {
  if (c.category === "UNKNOWN") return { allowed: false, reason: "SĐK không đọc được: chưa biết có phải thuốc kê đơn không" };
  if (c.category !== "DRUG") return { allowed: true, reason: "Không phải thuốc: ngoài phạm vi Nghị định 163" };
  const d = c.drug!;
  if (d.specialControl === "CONTROLLED") return { allowed: false, reason: `Thuốc kiểm soát đặc biệt${d.controlKind ? ` (${d.controlKind})` : ""}: không bán online` };
  if (d.prescription === "ETC") return { allowed: false, reason: "Thuốc kê đơn: không bán online" };
  const otc = d.prescription === "OTC" || otcVerified;
  if (!otc) return { allowed: false, reason: "Chưa xác nhận có trong danh mục thuốc không kê đơn" };
  if (d.specialControl === "UNKNOWN" && !otcVerified) return { allowed: false, reason: "Chưa xác nhận không thuộc diện kiểm soát đặc biệt" };
  return { allowed: true, reason: "Thuốc không kê đơn" };
}

export function checkSale(input: SaleInput): SaleCheck {
  const c = typeof input.regNo === "string" ? classifyRegNo(input.regNo) : input.regNo;
  const facility = input.facility ?? DIAG_FACILITY;
  const issues: Issue[] = [];
  const duties: SaleCheck["duties"] = [];
  const decree163 = c.category === "DRUG";
  let markup: number | null = null, maxRetail: number | null = null;

  if (c.category === "UNKNOWN") {
    issues.push({ code: "NOT_CLASSIFIED", severity: "warn", message: c.form === "EMPTY" ? "Chưa có số đăng ký" : `"${c.regNo}" không khớp mẫu số đăng ký nào` });
  }
  for (const w of c.warnings) issues.push({ code: "NUMBER_WARNING", severity: "warn", message: w });
  if (input.license === "HET_HIEU_LUC") issues.push({ code: "LICENSE_EXPIRED", severity: "block", message: "Số đăng ký đã hết hiệu lực" });

  if (decree163) {
    const retail = facility !== "WHOLESALE";
    if (retail) duties.push("PRICE_TAG");
    if (facility === "HOSPITAL_RETAIL") {
      if (num(input.purchaseUnitPrice)) {
        const p = maxRetailPrice(input.purchaseUnitPrice, input.vat ?? 0.05);
        if (p) {
          markup = p.markup; maxRetail = p.walkin;
          if (num(input.retailPrice) && input.retailPrice > p.walkin) {
            issues.push({ code: "OVER_MARKUP_CAP", severity: "block",
              message: `Giá bán ${vnd(input.retailPrice)} vượt trần ${vnd(p.walkin)} (giá mua ${vnd(input.purchaseUnitPrice)} + ${p.markup * 100}%)` });
          }
        }
      } else {
        issues.push({ code: "NO_PURCHASE_PRICE", severity: "warn", message: "Chưa có giá mua 1 đơn vị: không tính được trần giá" });
      }
    }
    if (retail) {
      if (num(input.declaredRetailPrice)) duties.push("SELL_AT_OR_BELOW_DECLARED");
      if (num(input.retailPrice) && overDeclared(input.retailPrice, input.declaredRetailPrice)) {
        issues.push({ code: "OVER_DECLARED_RETAIL", severity: "block",
          message: `Giá bán ${vnd(input.retailPrice)} cao hơn giá kê khai ${vnd(input.declaredRetailPrice!)}` });
      }
    } else {
      if (!num(input.declaredWholesaleCeiling)) {
        issues.push({ code: "NO_WHOLESALE_CEILING", severity: "warn", message: "Chưa có giá bán buôn dự kiến tối đa đã kê khai" });
      } else if (num(input.wholesalePrice) && input.wholesalePrice > input.declaredWholesaleCeiling) {
        issues.push({ code: "OVER_WHOLESALE_CEILING", severity: "block",
          message: `Giá bán buôn ${vnd(input.wholesalePrice)} vượt giá kê khai ${vnd(input.declaredWholesaleCeiling)}` });
      }
      if (num(input.wholesalePrice) && num(input.tenderAveragePrice) && input.wholesalePrice > input.tenderAveragePrice * (1 + TENDER_FLAG_RATIO)) {
        issues.push({ code: "OVER_TENDER_AVERAGE", severity: "warn",
          message: `Giá bán buôn cao hơn giá trúng thầu bình quân ${vnd(input.tenderAveragePrice)} quá ${TENDER_FLAG_RATIO * 100}%` });
      }
    }
  }

  return {
    classification: c, facility, decree163, markup, maxRetailPrice: maxRetail, issues, duties,
    online: onlineEligibility(c, input.otcVerified),
    ok: !issues.some((i) => i.severity === "block"),
  };
}

// ── 4. Where a person checks it ─────────────────────────────────────────────
// The government portals have no open API (and some put a captcha in front), so
// nothing is fetched on a schedule: each SKU gets the pages to open, with the
// number to paste. A result someone reads there is recorded in pharmacy_reg_checks.

export const PORTALS = {
  davDrugs: "https://dichvucong.dav.gov.vn/congbothuoc/index",
  davOtc: "https://dichvucong.dav.gov.vn/congbothuockhongkedon/index",
  ydct: "https://ydct-dichvucong.moh.gov.vn/congbothuoc",
  davPrices: "https://dichvucong.dav.gov.vn/",
  vfaDksp: "https://nghidinh15.vfa.gov.vn/",
  vfaLegacy: "https://congbosanpham.vfa.gov.vn/filesAction!toLookupBosungsaucongboHomePage.do",
  vfaRecall: "https://vfa.gov.vn/he-thong-tra-cuu/",
} as const;

export interface VerifyLink { label: string; url: string; paste: string }

export function verificationLinks(c: Classification): VerifyLink[] {
  const paste = c.regNo;
  const at = (label: string, url: string): VerifyLink => ({ label, url, paste });
  switch (c.category) {
    case "DRUG": {
      const d = c.drug!;
      const links = [d.traditional ? at("Tra cứu thuốc cổ truyền (YDCT)", PORTALS.ydct) : at("Tra cứu số đăng ký (DAV)", PORTALS.davDrugs)];
      if (d.traditional) links.push(at("Tra cứu số đăng ký (DAV)", PORTALS.davDrugs));
      if (d.prescription !== "ETC" && d.specialControl !== "CONTROLLED") links.push(at("Danh mục thuốc không kê đơn (DAV)", PORTALS.davOtc));
      links.push(at("Giá kê khai (DAV · Quản lý giá thuốc)", PORTALS.davPrices));
      return links;
    }
    case "SUPPLEMENT":
      return [
        c.form === "ATTP_XNCB" ? at("Tra cứu công bố cũ (ATTP-XNCB)", PORTALS.vfaLegacy) : at("Tra cứu công bố (Nghị định 15)", PORTALS.vfaDksp),
        at("Sản phẩm bị thu hồi (Cục ATTP)", PORTALS.vfaRecall),
      ];
    default:
      return [];
  }
}
