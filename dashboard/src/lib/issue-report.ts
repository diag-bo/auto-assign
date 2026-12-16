/**
 * "Báo lỗi" (components/issue-reporter.tsx → POST /api/admin/issue-reports): an admin
 * right-clicks the điều phối dashboard, draws on a screenshot of what they see and
 * writes what is wrong. Pure rules here — what a report must hold, and the Zalo text.
 *
 * The screenshot is taken and drawn on in the BROWSER (modern-screenshot, loaded on the
 * first right-click only) and arrives as one flattened JPEG. It is stored through the
 * Cartrack photo carrier like every other proof picture, never in Supabase Storage.
 */

/** A flattened screenshot is ~0.2–1 MB; the cap stays well under Vercel's 4.5 MB body. */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_NOTE = 2000;
const JPEG_OR_PNG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export interface IssueReportInput {
  note: string;
  tab: string | null;
  image: string | null;
  viewport: string | null;
}

export interface IssueReport {
  id: number;
  created_at: string;
  reporter_email: string;
  reporter_name: string | null;
  tab: string | null;
  note: string;
  image_url: string | null;
  viewport: string | null;
  status: "open" | "done";
  done_by: string | null;
  done_at: string | null;
}

/** Bytes a base64 data URL decodes to. */
export const dataUrlBytes = (dataUrl: string) => Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);

/** The body → a report to save, or the reason it is refused. */
export function parseIssueReport(b: unknown): { ok: true; input: IssueReportInput } | { ok: false; error: string } {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const note = String(o.note ?? "").trim();
  if (!note) return { ok: false, error: "Ghi vài chữ: lỗi gì, ở đâu." };
  if (note.length > MAX_NOTE) return { ok: false, error: `Ghi chú tối đa ${MAX_NOTE} ký tự.` };
  const image = o.image == null || o.image === "" ? null : String(o.image);
  if (image != null) {
    if (!JPEG_OR_PNG.test(image)) return { ok: false, error: "Ảnh chụp không hợp lệ." };
    if (dataUrlBytes(image) > MAX_IMAGE_BYTES) return { ok: false, error: "Ảnh chụp quá lớn (tối đa 3 MB)." };
  }
  const short = (v: unknown, n: number) => (v == null ? null : String(v).trim().slice(0, n) || null);
  return { ok: true, input: { note, tab: short(o.tab, 120), image, viewport: short(o.viewport, 40) } };
}

/** The admin group's message. Zalo caps a caption well below a message, so the note
 *  is cut at 600 characters there; the full text is on the "Báo lỗi" list. */
export function issueZaloText(r: { who: string; tab: string | null; note: string; at: string; imageUrl: string | null; withLink: boolean }): string {
  const note = r.note.length > 600 ? `${r.note.slice(0, 600)}…` : r.note;
  return [
    `🐞 Báo lỗi Dashboard — ${r.who}`,
    r.tab ? `📍 ${r.tab}` : null,
    `📝 ${note}`,
    `🕒 ${r.at}`,
    r.withLink && r.imageUrl ? `🖼️ ${r.imageUrl}` : null,
    r.withLink && !r.imageUrl ? "⚠️ Không tải được ảnh chụp" : null,
    "Xem: Tra cứu → Báo lỗi",
  ].filter(Boolean).join("\n");
}
