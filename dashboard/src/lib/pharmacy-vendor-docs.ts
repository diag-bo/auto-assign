// The documents a pharmacy vendor must provide, as Procurement's checklist lists
// them (user's picture, 2026-12-10): product group → document group → document.
// Pure and client-safe: the vendor tab draws its table from this, and
// /api/pharmacy/vendor-docs refuses a slot that is not here. Keys are stored on
// pharmacy_vendor_docs.doc_type — never rename one, add a new key instead.

export interface DocSlot { key: string; name: string; required: boolean }
export interface DocGroup { product: string; group: string; docs: DocSlot[] }

export const DOC_GROUPS: DocGroup[] = [
  {
    product: "Công ty nói chung", group: "Thành lập và ký kết HĐ", docs: [
      { key: "company_registration", name: "Giấy chứng nhận đăng ký thành lập DN", required: true },
      { key: "legal_rep_authorisation", name: "Giấy ủy quyền của người đại diện pháp luật", required: true },
    ],
  },
  {
    product: "Thuốc", group: "Tài liệu về điều kiện kinh doanh thuốc của NCC", docs: [
      { key: "pharmacy_business_licence", name: "Giấy chứng nhận đủ điều kiện kinh doanh dược (phạm vi: bán buôn)", required: true },
      { key: "gdp", name: "Thực hành tốt phân phối thuốc (bán buôn)", required: true },
    ],
  },
  {
    product: "Thuốc", group: "Tài liệu về điều kiện lưu hành Thuốc", docs: [
      { key: "drug_registration", name: "Giấy đăng ký lưu hành thuốc (GĐKLH); hoặc Giấy phép nhập khẩu nếu thuốc trường hợp được miễn GĐKLH", required: true },
    ],
  },
];

export const DOC_SLOTS: DocSlot[] = DOC_GROUPS.flatMap((g) => g.docs);
export const DOC_BUCKET = "pharmacy-vendor-docs";
export const DOC_MAX_BYTES = 10 * 1024 * 1024;   // the bucket's own limit (migration 20261210090000)
export const DOC_TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

export interface VendorDoc { id: number; vendor_id: number; doc_type: string; file_name: string; size_bytes: number; uploaded_by: string; uploaded_at: string }

/** Required slots of a vendor that hold no file yet. */
/**
 * The slots one file covers. Vendors often send ONE merged PDF for several items
 * (user, 2026-12-10), so `doc_type` holds a comma-separated list of slot keys, in
 * checklist order — no second row per slot, because `path` is unique.
 */
export function slotsOf(d: Pick<VendorDoc, "doc_type">): string[] {
  const keys = new Set(d.doc_type.split(",").map((k) => k.trim()));
  return DOC_SLOTS.filter((s) => keys.has(s.key)).map((s) => s.key);
}
/** A list of slot keys as stored: only known keys, each once, in checklist order ("" when none). */
export function joinSlots(keys: string[]): string {
  return slotsOf({ doc_type: keys.join(",") }).join(",");
}

export function missingDocs(docs: VendorDoc[], vendorId: number): DocSlot[] {
  const have = new Set(docs.filter((d) => d.vendor_id === vendorId).flatMap(slotsOf));
  return DOC_SLOTS.filter((s) => s.required && !have.has(s.key));
}

/** The object's path in the bucket: ASCII only (Storage refuses some characters), the real name stays in the row. */
export function docPath(vendorId: number, slot: string, mime: string, now = Date.now(), rand = Math.random()): string {
  return `${vendorId}/${slot}/${now}-${rand.toString(36).slice(2, 8)}.${DOC_TYPES[mime] ?? "bin"}`;
}
