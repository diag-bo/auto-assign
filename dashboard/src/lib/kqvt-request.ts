/**
 * The /api/psc-delivery booking request, checked (KQ/VT). Pure, so the rules a PSC's
 * booking must meet are pinned offline in scripts/kqvt.test.mts.
 */
import type { UploadFile } from "./cartrack-files";
import { MAX_PROOF_FILES, MAX_PROOF_BYTES } from "./pay-corrections";

// What the PSC sends; KV is both at once — one trip carrying both items.
export const KINDS = {
  KQ: { text: "Kết quả", items: ["📄 Kết quả"] },
  VT: { text: "Vật tư", items: ["📦 Vật tư"] },
  KV: { text: "Kết quả + Vật tư", items: ["📄 Kết quả", "📦 Vật tư"] },
} as const;
export type Kind = keyof typeof KINDS;
const MAX_CLIENTS = 10;
const NOTE_MAX = 300;
export const TRANSFER_CODE_MAX = 60;
/** The code as typed or pasted from the slip, which prints "No/Số:IT3267061": the label
 *  comes off, so the driver reads only the code. "" when nothing is left. */
export const cleanTransferCode = (v: unknown) =>
  typeof v === "string" ? v.normalize("NFC").trim().replace(/^(no\s*\/\s*số|no|số)\s*[:.]\s*/i, "").replace(/\s+/g, " ") : "";
const DATA_URL = /^data:(image\/(png|jpe?g|webp|gif|heic)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;

export interface Delivery { customer_id: string; kind: Kind; note: string; files: UploadFile[] }

/**
 * The request's shape, checked; a Vietnamese message for the PSC, or the deliveries.
 * Every client needs at least one photo or file of what is being sent (user,
 * 2026-12-11). `photoFallback` is the form's own resend WITHOUT photos after a slow
 * upload (PHOTO_WAIT_MS in delivery-booking.tsx): the trip must not be lost to a bad
 * line, so that one resend is let through and the run log says so.
 * `admin` (the dashboard's booking, user 2026-12-24): an Item Transfer Code may stand in
 * for the photo. It goes FIRST in the note, so the driver's to-do (cut at 250 characters)
 * and the booked list both show it. Ignored from /qr and /sales, where a photo is required.
 */
export function parseBooking(body: unknown, photoFallback: boolean, admin = false): string | Delivery[] {
  const list = (body as { deliveries?: unknown } | null)?.deliveries;
  if (!Array.isArray(list) || list.length === 0) return "Chọn ít nhất một khách hàng.";
  if (list.length > MAX_CLIENTS) return `Tối đa ${MAX_CLIENTS} khách hàng mỗi lần.`;
  let bytes = 0;
  const out: Delivery[] = [];
  for (const d of list as Record<string, unknown>[]) {
    if (typeof d?.customer_id !== "string") return "Khách hàng không hợp lệ.";
    if (typeof d.kind !== "string" || !Object.hasOwn(KINDS, d.kind)) return "Chọn Kết quả, Vật tư hoặc cả hai.";
    const note = typeof d.note === "string" ? d.note.trim() : "";
    if (note.length > NOTE_MAX) return `Ghi chú tối đa ${NOTE_MAX} ký tự.`;
    const files = Array.isArray(d.files) ? (d.files as UploadFile[]) : [];
    if (files.length > MAX_PROOF_FILES) return `Tối đa ${MAX_PROOF_FILES} ảnh mỗi khách hàng.`;
    const code = admin ? cleanTransferCode(d.transfer_code) : "";
    if (code.length > TRANSFER_CODE_MAX) return `Item Transfer Code tối đa ${TRANSFER_CODE_MAX} ký tự.`;
    if (!files.length && !code && !photoFallback) {
      return admin ? "Mỗi khách hàng cần ít nhất một ảnh hoặc Item Transfer Code." : "Mỗi khách hàng cần ít nhất một ảnh kết quả / vật tư.";
    }
    for (const f of files) {
      if (typeof f?.name !== "string" || f.name.length > 120 || typeof f.dataUrl !== "string" || !DATA_URL.test(f.dataUrl)) return "Chỉ nhận ảnh hoặc PDF.";
      bytes += Math.floor((f.dataUrl.length - f.dataUrl.indexOf(",") - 1) * 3 / 4);
    }
    out.push({ customer_id: d.customer_id, kind: d.kind as Kind, note: [code && `Item Transfer Code: ${code}`, note].filter(Boolean).join(" — "), files });
  }
  if (bytes > MAX_PROOF_BYTES) return "Ảnh quá lớn — tối đa 3 MB tổng cộng.";
  return out;
}
