/**
 * Điều chỉnh job → "Yêu cầu Sapoche": an admin creates a Labcenter (Sapoche)
 * delivery request from the dashboard, the same POST Labcenter's own screen sends:
 *
 *   POST spc-delivery/api/delivery-requests
 *   { from_location_id, from_phone, attachments: [], expected_delivery_at, note }
 *
 * Labcenter then books the trip itself (into Cartrack through its cartrack_vn link),
 * exactly as if the client had asked, so the request shows in Sapoche's own lists,
 * TAT and the failed-delivery alert like any other.
 *
 * Login: the LABCENTER_SALEOPS_EMAIL service account (role sale-ops, the role the
 * Labcenter screen creates requests with; delivery-admin may not), which renews
 * itself — never a pasted browser token. Unset = the panel says so, nothing is sent. WHO asked is the dashboard sign-in (admin_session),
 * kept in master_action_logs ("Tạo yêu cầu Sapoche Log") and the run log.
 *
 * Cost: one Supabase read per instance per 5 minutes for the client list (searched
 * in memory), one Labcenter POST per request, one Supabase insert for the log. No
 * polling, nothing scheduled.
 */
import { DELIVERY_BASE, getSaleOpsToken, labcenterFetch } from "./labcenter";

export interface SapocheInput {
  location_id: number;
  phone: string;
  note: string;
  /** "YYYY-MM-DDTHH:mm" as a datetime-local input gives it, VN time; "" = none. */
  expected_at: string;
}

export const NOTE_MAX = 500;

/** 0xxxxxxxxx after dropping spaces, dots and dashes; +84 / 84 become 0. null = not a VN phone. */
export function normalizePhone(raw: string): string | null {
  let p = String(raw ?? "").replace(/[\s.\-()]/g, "");
  if (p.startsWith("+84")) p = "0" + p.slice(3);
  else if (/^84\d{9}$/.test(p)) p = "0" + p.slice(2);
  return /^0\d{9}$/.test(p) ? p : null;
}

/** datetime-local (VN) → UTC ISO with "+00:00", the form Labcenter's own filters take. */
export function expectedAtUtc(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5]);
  return new Date(ms).toISOString().slice(0, 19) + "+00:00";
}

export type BuildResult =
  | { ok: true; body: { from_location_id: number; from_phone: string; attachments: never[]; expected_delivery_at: string | null; note: string } }
  | { ok: false; error: string };

/** The exact body Labcenter's screen sends, or why the form is not ready. */
export function buildRequestBody(i: SapocheInput, now = Date.now()): BuildResult {
  if (!Number.isInteger(i.location_id) || i.location_id <= 0) return { ok: false, error: "Chọn điểm lấy mẫu đã liên kết Labcenter" };
  const phone = normalizePhone(i.phone);
  if (!phone) return { ok: false, error: "Số điện thoại phải có 10 số, bắt đầu bằng 0" };
  const note = String(i.note ?? "").trim();
  if (note.length > NOTE_MAX) return { ok: false, error: `Ghi chú tối đa ${NOTE_MAX} ký tự` };
  let expected: string | null = null;
  if (i.expected_at?.trim()) {
    expected = expectedAtUtc(i.expected_at);
    if (!expected) return { ok: false, error: "Giờ hẹn giao không hợp lệ" };
    if (Date.parse(expected) < now - 5 * 60_000) return { ok: false, error: "Giờ hẹn giao đã qua" };
  }
  return { ok: true, body: { from_location_id: i.location_id, from_phone: phone, attachments: [], expected_delivery_at: expected, note } };
}

export interface Created { id: string | null; code: string | null; status: string | null }

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

/** The new request out of {data:{…}}, {data:{data:{…}}} or a bare object. */
export function parseCreated(body: unknown): Created {
  let o = body as Record<string, unknown> | null;
  for (let i = 0; i < 2 && o && typeof o.data === "object" && o.data && !Array.isArray(o.data); i++) o = o.data as Record<string, unknown>;
  return { id: s(o?.id), code: s(o?.code), status: s(o?.status) };
}

/** Labcenter's own words for a refusal: {message}, {errors:{field:[…]}} or text. */
export function refusalText(status: number, text: string): string {
  try {
    const j = JSON.parse(text) as { message?: unknown; errors?: Record<string, unknown> };
    const errs = j.errors && typeof j.errors === "object"
      ? Object.values(j.errors).flat().filter((e): e is string => typeof e === "string") : [];
    const msg = [s(j.message), ...errs].filter(Boolean).join(" · ");
    if (msg) return `Labcenter ${status}: ${msg.slice(0, 300)}`;
  } catch { /* not JSON */ }
  return `Labcenter ${status}${text ? `: ${text.slice(0, 200)}` : ""}`;
}

export type CreateResult = { ok: true; created: Created } | { ok: false; status: number; error: string };

/** Sends the request ONCE (never retried: a retry after a lost answer makes a second request). */
export async function createSapocheRequest(body: Extract<BuildResult, { ok: true }>["body"]): Promise<CreateResult> {
  if (!process.env.LABCENTER_SALEOPS_EMAIL || !process.env.LABCENTER_SALEOPS_PASSWORD) {
    return { ok: false, status: 503, error: "Chưa cài tài khoản Labcenter sale-ops (LABCENTER_SALEOPS_EMAIL / _PASSWORD) — chưa gửi gì" };
  }
  const token = await getSaleOpsToken();
  if (!token) return { ok: false, status: 503, error: "Labcenter từ chối đăng nhập tài khoản sale-ops — kiểm tra email / mật khẩu" };
  const res = await labcenterFetch(`${DELIVERY_BASE}/api/delivery-requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  }, "saleops");
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    const error = res.status === 403
      ? "Tài khoản sale-ops trên Labcenter không có quyền tạo yêu cầu (403) — cần cấp quyền cho tài khoản này"
      : refusalText(res.status, text);
    return { ok: false, status: res.status === 403 ? 403 : 502, error };
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { /* keep null */ }
  return { ok: true, created: parseCreated(parsed) };
}
