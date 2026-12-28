/**
 * Điều chỉnh job → "Gửi qua Grab" (lib/grab-request.ts, components/grab-requests-panel.tsx). Dashboard-only:
 * behind the admin gate (src/proxy.ts matches /api/admin/:path*). Reads and writes
 * grab_requests only: never Grab, never Cartrack.
 *
 *   GET    → every open request (waiting, booked, failed), oldest first.
 *          ?month=YYYY-MM → that month's requests in any status, newest first.
 *   POST   { pickup_*, dropoff_*, note } → a new "waiting" request.
 *   PATCH  { id, from, to, … } → the next status. Lands only while the row is still in
 *          `from`; otherwise 409, someone else moved it first.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { GRAB_OPEN, parseChange, parseNewRequest, type GrabRequest } from "@/lib/grab-request";
import { sbInsertOne, sbPatch, sbSelectAll } from "@/lib/supabase-rest";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
function dbError(e: unknown, doing: string) {
  const s = String(e);
  if (/42P01|PGRST205/.test(s)) return err("Chưa có bảng grab_requests trên Supabase — cần chạy migration 20261228120000_grab_requests.sql", 503);
  if (/grab_requests_order_code/.test(s)) return err("Mã đơn Grab này đã ghi ở một yêu cầu khác — kiểm tra lại mã.", 409);
  return err(`${doing}: ${s.slice(0, 160)}`, 502);
}

export async function GET(req: NextRequest) {
  const month = req.nextUrl.searchParams.get("month");
  if (month != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return err("month phải có dạng YYYY-MM", 400);
  try {
    let query = `select=*&status=in.(${GRAB_OPEN.join(",")})`, order = "id.asc";
    if (month) {
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
      const at = (ym: string) => encodeURIComponent(`${ym}-01T00:00:00+07:00`); // Vietnam midnight
      query = `select=*&created_at=gte.${at(month)}&created_at=lt.${at(next)}`;
      order = "id.desc";
    }
    const requests = await sbSelectAll<GrabRequest>("grab_requests", query, order);
    return NextResponse.json({ requests }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return dbError(e, "Không đọc được danh sách");
  }
}

export async function POST(req: NextRequest) {
  const who = adminName(req);
  if (!who) return err("Chưa đăng nhập Dashboard điều phối", 401);
  const parsed = parseNewRequest(await req.json().catch(() => null));
  if (!parsed.ok) return err(parsed.error, 400);
  try {
    const request = await sbInsertOne<GrabRequest>("grab_requests", { ...parsed.value, created_by: who });
    return NextResponse.json({ request });
  } catch (e) {
    return dbError(e, "Không lưu được");
  }
}

export async function PATCH(req: NextRequest) {
  const who = adminName(req);
  if (!who) return err("Chưa đăng nhập Dashboard điều phối", 401);
  const parsed = parseChange(await req.json().catch(() => null));
  if (!parsed.ok) return err(parsed.error, 400);
  const { id, from, values } = parsed.value;
  const now = new Date().toISOString();
  try {
    const [request] = await sbPatch<GrabRequest>("grab_requests", `id=eq.${id}&status=eq.${from}`, {
      ...values, updated_by: who, updated_at: now,
      ...(from === "waiting" && values.status === "booked" ? { booked_at: now } : {}),
    });
    if (!request) return err("Yêu cầu này vừa được người khác cập nhật — đã tải lại danh sách.", 409);
    return NextResponse.json({ request });
  } catch (e) {
    return dbError(e, "Không lưu được");
  }
}
