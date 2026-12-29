import { NextRequest, NextResponse } from "next/server";
import { getDayReport } from "@/lib/kiot-bot";
import { getDoctorRevenueMtd } from "@/lib/pharmacy-doctors";
import { pharmacyUser } from "@/lib/pharmacy-session";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 60;

// ── GET /api/pharmacy/revenue-stats?date=YYYY-MM-DD[&view=doctors] ───────────
// /pharmacy → "Doanh thu": the Zalo revenue bot's figures on screen, from the bot's
// own code (lib/kiot-bot.ts getDayReport, lib/pharmacy-doctors.ts), read only.
// `view=doctors` is the bot's "bacsi": month to date up to `date`. It costs Labcenter
// one call per visit, so the page asks for it on a button, never by itself.
//
// Same sign-in as the bảng kê (lib/pharmacy-session.ts), checked here, not in
// src/proxy.ts. Totals and doctors' names only: no patient, no order code.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export async function GET(req: NextRequest) {
  if (!pharmacyUser(req)) return err("Chưa đăng nhập — tải lại trang để đăng nhập", 401);
  const date = req.nextUrl.searchParams.get("date");
  if (!isDay(date)) return err("Chọn ngày cần xem", 400);
  if (date > vnDate()) return err("Ngày cần xem ở tương lai", 400);
  try {
    const body = req.nextUrl.searchParams.get("view") === "doctors" ? await getDoctorRevenueMtd(date) : await getDayReport(date);
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    // Never 0đ on a failed read: it would pass for a real bad day.
    console.error("[revenue-stats] failed", e);
    return err("Lỗi khi lấy số liệu từ Labcenter. Thử lại sau ít phút.", 502);
  }
}
