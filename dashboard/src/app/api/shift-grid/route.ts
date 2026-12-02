/**
 * GET /api/shift-grid?month=YYYY-MM — Bảng ca: one pay period (15 → 14), every
 * driver with anything that period (a shift, a tap, a trip, leave, a day off),
 * each day's plan against what happened. Rows are built by lib/shift-grid-data,
 * shared with the Hiệu suất day report.
 */
import { NextRequest, NextResponse } from "next/server";
import { supabaseConfigured } from "@/lib/supabase-rest";
import { payrollPeriod } from "@/lib/pay-period";
import { periodMonthOf } from "@/lib/shift-grid";
import { shiftGridRows } from "@/lib/shift-grid-data";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  const today = vnDate();
  const month = req.nextUrl.searchParams.get("month") ?? periodMonthOf(today);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "month phải có dạng YYYY-MM" }, { status: 400 });
  const { from, to } = payrollPeriod(month);
  try {
    const { days, rows } = await shiftGridRows(from, to, today);
    return NextResponse.json({ month, from, to, today, days, rows });
  } catch (e) {
    console.error("[shift-grid]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Không tải được bảng ca." }, { status: 502 });
  }
}
