/**
 * "Đăng ký làm ngày lễ" — a PT driver offers to work an upcoming public holiday,
 * from Thu Nhập. Driver id from the signed nv_session cookie ONLY; a DC login
 * signs up on the same person's PT account (payAccountFor), as Cập nhật công
 * does. FT holiday work is overtime in MISA and is not signed up here.
 *
 *   GET            upcoming holidays (next 60 days) + this driver's sign-ups
 *   POST {date, shifts|windows, note}   sign up; replaces a pending one for that
 *                  day. A holiday that offers shifts takes `shifts` (their
 *                  shiftKey), stored with their hours as windows; one with none
 *                  takes typed `windows`.
 *   DELETE {id}    withdraw a pending one
 *
 * Nothing a driver sends changes Lịch ca: điều phối approves on Lương → Ngày lễ,
 * which writes the hours. Cost: the holiday list is cached in-process, and the
 * sign-up read happens only when a holiday is coming up.
 */
import { NextRequest, NextResponse } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import { sbInsert, sbPatch, sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { payAccountFor } from "@/lib/pay-days";
import { loadHolidays } from "@/lib/holidays";
import { checkDayWindows, cleanWindows, windowsFromShifts, type DayWindow, type HolidayShift } from "@/lib/shift-day";
import { addDays, vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const AHEAD_DAYS = 60;

async function who(req: NextRequest) {
  const signedIn = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!signedIn) return { error: NextResponse.json({ ok: false, expired: true, error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." }, { status: 401 }) };
  if (!supabaseConfigured()) return { error: NextResponse.json({ ok: false, error: "Hệ thống lưu trữ chưa được cấu hình." }, { status: 503 }) };
  const session = await payAccountFor(signedIn);
  if (!session) return { error: NextResponse.json({ ok: false, not_part_time: true, error: "Chỉ áp dụng cho tài khoản bán thời gian (PT). Tài xế FT đăng ký tăng ca trên MISA." }, { status: 403 }) };
  return { session };
}

async function upcoming() {
  const today = vnDate();
  return (await loadHolidays()).filter((h) => h.holiday_date >= today && h.holiday_date <= addDays(today, AHEAD_DAYS));
}

export async function GET(req: NextRequest) {
  const w = await who(req);
  if (w.error) return w.error;
  try {
    const holidays = await upcoming();
    // select=* so this read works before and after the `shifts` column exists.
    const signups = holidays.length ? await sbSelectAll<{ id: number; holiday_date: string; windows: DayWindow[]; shifts?: HolidayShift[]; note: string; status: string; decision_note: string }>(
      "holiday_signups",
      `select=*&driver_id=eq.${w.session.driver_id}&holiday_date=gte.${holidays[0].holiday_date}&status=neq.withdrawn`,
      "id.asc") : [];
    return NextResponse.json({ ok: true, holidays, signups });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const w = await who(req);
  if (w.error) return w.error;
  const body = (await req.json().catch(() => null)) as { date?: unknown; windows?: unknown; shifts?: unknown; note?: unknown } | null;
  const date = typeof body?.date === "string" ? body.date : "";
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 300) : "";
  try {
    const holiday = (await upcoming()).find((h) => h.holiday_date === date);
    if (!holiday) return NextResponse.json({ ok: false, error: "Ngày này không phải ngày lễ sắp tới." }, { status: 400 });
    // Offered shifts are the only choice when there are any; otherwise typed hours.
    let windows: DayWindow[];
    let picked: HolidayShift[] | null = null;
    if (holiday.shifts.length) {
      const r = windowsFromShifts(holiday.shifts, body?.shifts);
      if ("error" in r) return NextResponse.json({ ok: false, error: r.error }, { status: 400 });
      windows = r.windows;
      picked = r.shifts;
    } else {
      windows = body?.windows as DayWindow[];
    }
    const bad = checkDayWindows(windows);
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400 });
    const id = w.session.driver_id;
    const open = await sbSelectAll<{ id: number; status: string }>("holiday_signups",
      `select=id,status&driver_id=eq.${id}&holiday_date=eq.${date}&status=in.(pending,approved)`, "id.asc");
    if (open.some((s) => s.status === "approved")) {
      return NextResponse.json({ ok: false, error: "Đăng ký ngày này đã được duyệt. Muốn đổi giờ, báo điều phối." }, { status: 409 });
    }
    if (open.length) await sbPatch("holiday_signups", `driver_id=eq.${id}&holiday_date=eq.${date}&status=eq.pending`, { status: "withdrawn" });
    await sbInsert("holiday_signups", [{ holiday_date: date, driver_id: id, driver_name: w.session.driver_name,
      windows: cleanWindows(windows), note, ...(picked ? { shifts: picked } : {}) }]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const w = await who(req);
  if (w.error) return w.error;
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = Number(body?.id);
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ ok: false, error: "Thiếu mã đăng ký." }, { status: 400 });
  const rows = await sbPatch<{ id: number }>("holiday_signups", `id=eq.${id}&driver_id=eq.${w.session.driver_id}&status=eq.pending`, { status: "withdrawn" });
  if (!rows.length) return NextResponse.json({ ok: false, error: "Không huỷ được: đăng ký đã được xử lý." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
