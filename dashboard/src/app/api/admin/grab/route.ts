/**
 * Điều chỉnh job → "Gửi qua Grab" (lib/grab-request.ts, components/grab-requests-panel.tsx). Dashboard-only:
 * behind the admin gate (src/proxy.ts matches /api/admin/:path*). Reads and writes
 * grab_requests only: never Grab. Cartrack is only read, for ?job. What Grab's own
 * "delivered" or "cancelled" does to the Cartrack job is lib/grab-settle.ts.
 * While the office phone's helper is on, a new "waiting" request is a real, paid order
 * within a minute (grab_phone_claim in 20261228140000_grab_phone.sql).
 *
 *   GET    → every open request, oldest first, and the phone's state. Also one Grab ended
 *            whose Cartrack job is not settled (for 12 hours) or needs a person (until handled).
 *            With them, Grab's mailed receipts of the last 7 days that fit no request.
 *          ?month=YYYY-MM → that month's requests in any status, newest first.
 *          ?job=ID → { prefill }: a new request filled in from that Cartrack job.
 *   POST   { pickup_*, dropoff_*, note, job_id? } → a new "waiting" request.
 *          With booked: { order_code, fare, driver_name, plate, other_phone }: an order somebody
 *          already placed in Grab. Saved as booked, so the office phone never buys it.
 *   PATCH  { id, from, to, … } → the next status. Lands only while the row is still in
 *          `from`; otherwise 409, someone else moved it first.
 *          { id, handled: true } → a person has dealt with what the red note says.
 *          { receipt, ignored: true } → a receipt that is not one of ours.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { getJobDetailsFast } from "@/lib/cartrack";
import { DIAG_LOCATIONS } from "@/lib/diag-locations";
import { GRAB_OPEN, parseBooked, parseChange, parseNewRequest, PHONE_PLACING_MIN, placeFromStop, UNCLEAR_NOTE, type GrabPhone, type GrabPrefill, type GrabReceipt, type GrabRequest } from "@/lib/grab-request";
import { sbInsertOne, sbPatch, sbSelect, sbSelectAll } from "@/lib/supabase-rest";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
function dbError(e: unknown, doing: string) {
  const s = String(e);
  if (/42P01|42703|PGRST20[45]/.test(s)) return err("Supabase thiếu bảng hoặc cột của Gửi qua Grab — cần chạy migration 20261228120000, 20261228140000, 20261229180000 và 20261229210000", 503);
  if (/grab_requests_one_per_job/.test(s)) return err("Job này đã có một yêu cầu Grab đang chờ hoặc đã đặt.", 409);
  if (/grab_requests_order_code/.test(s)) return err("Mã đơn Grab này đã ghi ở một yêu cầu khác — kiểm tra lại mã.", 409);
  return err(`${doing}: ${s.slice(0, 160)}`, 502);
}

async function phoneState(): Promise<GrabPhone> {
  const [p] = await sbSelect<{ token_hash: string | null; enabled: boolean; last_seen_at: string | null; changed_by: string | null }>("grab_phone", "select=token_hash,enabled,last_seen_at,changed_by&id=eq.1");
  return { enabled: !!p?.enabled, set_up: !!p?.token_hash, last_seen_at: p?.last_seen_at ?? null, changed_by: p?.changed_by ?? null };
}

/** The admin saw "phone off" (or on) when they pressed the button. If that has changed
 *  since, "save to the list" would silently have become "buy it now": refuse and reload. */
async function phoneChanged(body: unknown): Promise<NextResponse | null> {
  const seen = (body as { phone_on?: unknown } | null)?.phone_on === true;
  const { enabled } = await phoneState();
  if (seen === enabled) return null;
  return err(enabled ? "Điện thoại tự đặt vừa được bật: lưu lúc này là đặt Grab thật. Bấm Tải lại rồi thử lại." : "Điện thoại tự đặt vừa bị tắt. Bấm Tải lại rồi thử lại.", 409);
}

async function fromJob(jobId: number) {
  const { data } = await getJobDetailsFast(jobId);
  if (Number(data?.job_id) !== jobId) return err("Không tìm thấy job", 404);
  const stops: Record<string, unknown>[] = data.stops ?? [];
  const side = (type: number) => stops.find((s) => s.stop_type_id === type);
  if (!side(1) || !side(2)) return err("Job này không có đủ điểm lấy và điểm giao.", 422);
  const prefill: GrabPrefill = { job_id: jobId, pickup: placeFromStop(side(1)), dropoff: placeFromStop(side(2)), note: "" };
  return NextResponse.json({ prefill }, { headers: { "Cache-Control": "private, no-store" } });
}

/** A PSC picked from the list has no point of its own: use its Cartrack record's. The
 *  phone needs one to tell the right "495 Cách Mạng Tháng 8" from the ones elsewhere. */
async function branchPoint(name: string): Promise<{ latitude: number; longitude: number } | null> {
  const id = DIAG_LOCATIONS.find((l) => l.name === name)?.customer_id;
  if (!id) return null;
  const [c] = await sbSelect<{ latitude: number; longitude: number }>("master_clients", `select=latitude,longitude&customer_id=eq.${id}&latitude=not.is.null`).catch(() => []);
  return c ?? null;
}

export async function GET(req: NextRequest) {
  const job = req.nextUrl.searchParams.get("job");
  if (job != null) {
    if (!/^[1-9]\d{0,14}$/.test(job)) return err("Job ID không hợp lệ", 400);
    try { return await fromJob(Number(job)); } catch (e) { return err(`Không đọc được job: ${String(e).slice(0, 160)}`, 502); }
  }
  const month = req.nextUrl.searchParams.get("month");
  if (month != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return err("month phải có dạng YYYY-MM", 400);
  try {
    const recent = new Date(Date.now() - 12 * 60 * 60_000).toISOString();
    let query = `select=*&or=(status.in.(${GRAB_OPEN.join(",")}),job_todo.eq.look,and(job_todo.not.is.null,updated_at.gt.${recent}))`, order = "id.asc";
    if (month) {
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
      const at = (ym: string) => encodeURIComponent(`${ym}-01T00:00:00+07:00`); // Vietnam midnight
      query = `select=*&created_at=gte.${at(month)}&created_at=lt.${at(next)}`;
      order = "id.desc";
    }
    const week = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    const [requests, phone, receipts] = await Promise.all([
      sbSelectAll<GrabRequest>("grab_requests", query, order), phoneState(),
      month ? [] : sbSelect<GrabReceipt>("grab_receipts", `select=order_code,fare_vnd,sent_at,pickup_address,dropoff_address&request_id=is.null&ignored_at=is.null&created_at=gt.${week}&order=sent_at.asc&limit=100`),
    ]);
    // The phone normally gives up its own stuck order; this is for a phone that has died.
    const stuck = new Date(Date.now() - PHONE_PLACING_MIN * 60_000).toISOString();
    if (requests.some((r) => r.status === "placing" && Date.parse(r.claimed_at ?? "") < Date.parse(stuck))) {
      const given = await sbPatch<GrabRequest>("grab_requests", `status=eq.placing&claimed_at=lt.${encodeURIComponent(stuck)}`, {
        status: "failed", status_note: UNCLEAR_NOTE, updated_by: "Điện thoại", updated_at: new Date().toISOString(),
      });
      for (const g of given) requests.splice(requests.findIndex((r) => r.id === g.id), 1, g);
    }
    return NextResponse.json({ requests, phone, receipts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return dbError(e, "Không đọc được danh sách");
  }
}

export async function POST(req: NextRequest) {
  const who = adminName(req);
  if (!who) return err("Chưa đăng nhập Dashboard điều phối", 401);
  const body = await req.json().catch(() => null);
  const parsed = parseNewRequest(body);
  if (!parsed.ok) return err(parsed.error, 400);
  const booked = parseBooked(body);
  if (!booked.ok) return err(booked.error, 400);
  const v = parsed.value;
  const now = new Date().toISOString();
  try {
    const changed = booked.value ? null : await phoneChanged(body);
    if (changed) return changed;
    const [from, to] = await Promise.all([v.pickup_lat == null ? branchPoint(v.pickup_name) : null, v.dropoff_lat == null ? branchPoint(v.dropoff_name) : null]);
    const request = await sbInsertOne<GrabRequest>("grab_requests", {
      ...v, created_by: who, ...(booked.value ? { ...booked.value, booked_at: now, updated_by: who } : { queued_at: now }),
      ...(from ? { pickup_lat: from.latitude, pickup_lng: from.longitude } : {}),
      ...(to ? { dropoff_lat: to.latitude, dropoff_lng: to.longitude } : {}),
    });
    return NextResponse.json({ request });
  } catch (e) {
    return dbError(e, "Không lưu được");
  }
}

export async function PATCH(req: NextRequest) {
  const who = adminName(req);
  if (!who) return err("Chưa đăng nhập Dashboard điều phối", 401);
  const body = await req.json().catch(() => null);
  if (body?.ignored === true) {
    if (typeof body.receipt !== "string" || !/^IN-\d+-[A-Z0-9]+$/.test(body.receipt)) return err("Thiếu hóa đơn.", 400);
    try {
      await sbPatch("grab_receipts", `order_code=eq.${body.receipt}&request_id=is.null`, { ignored_by: who, ignored_at: new Date().toISOString() });
      return NextResponse.json({ ok: true });
    } catch (e) {
      return dbError(e, "Không lưu được");
    }
  }
  if (body?.handled === true) {
    if (!Number.isSafeInteger(body.id) || body.id <= 0) return err("Thiếu yêu cầu.", 400);
    try {
      const [request] = await sbPatch<GrabRequest>("grab_requests", `id=eq.${body.id}&job_todo=eq.look`, { job_todo: null, updated_by: who, updated_at: new Date().toISOString() });
      return request ? NextResponse.json({ request }) : err("Yêu cầu này vừa được người khác xử lý — đã tải lại danh sách.", 409);
    } catch (e) {
      return dbError(e, "Không lưu được");
    }
  }
  const parsed = parseChange(body);
  if (!parsed.ok) return err(parsed.error, 400);
  const { id, from, values } = parsed.value;
  const now = new Date().toISOString();
  try {
    const changed = values.status === "waiting" ? await phoneChanged(body) : null;
    if (changed) return changed;
    const [request] = await sbPatch<GrabRequest>("grab_requests", `id=eq.${id}&status=eq.${from}`, {
      ...values, updated_by: who, updated_at: now, job_todo: null, job_note: null, // a person has decided
      ...(from === "waiting" && values.status === "booked" ? { booked_at: now } : {}),
      ...(values.status === "waiting" ? { queued_at: now, claimed_at: null } : {}),
    });
    if (!request) return err("Yêu cầu này vừa được người khác cập nhật — đã tải lại danh sách.", 409);
    return NextResponse.json({ request });
  } catch (e) {
    return dbError(e, "Không lưu được");
  }
}
