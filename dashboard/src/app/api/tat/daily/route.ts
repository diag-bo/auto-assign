/**
 * GET /api/tat/daily?date=YYYY-MM-DD — one day of Hiệu suất in the Logistics Daily
 * Report's shape (lib/daily-report.ts). Defaults to yesterday: legs are archived
 * once a day is sealed, so today has no TAT yet.
 *
 * Same no-auth posture as /api/tat/team (the dashboard has none).
 *
 * Attendance is Bảng ca's verdict for the day, from the same code Bảng ca runs.
 *
 * Trips come live from Cartrack — one paginated job list for the date, on panel
 * open only. Labels are not archived anywhere, and a day report is opened a few
 * times a day at most.
 */
import { NextRequest, NextResponse } from "next/server";
import { sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { getJobsByDate } from "@/lib/cartrack";
import { addDays, vnDate } from "@/lib/time";
import { tatByGroup, tripGroupOf, TRIP_GROUPS, type TripGroup } from "@/lib/daily-report";
import { shiftGridRows } from "@/lib/shift-grid-data";

export const runtime = "nodejs";
export const maxDuration = 30;
export const preferredRegion = "sin1";

const COMPLETED = 5;

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) {
    return NextResponse.json({ ok: false, error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  }
  const date = req.nextUrl.searchParams.get("date") ?? addDays(vnDate(), -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, error: "date phải có dạng YYYY-MM-DD" }, { status: 400 });
  }

  try {
    const [legs, grid, jobs] = await Promise.all([
      sbSelectAll<{ driver_name: string | null; on_time: boolean | null }>(
        "tat_legs", `select=driver_name,on_time&trip_date=eq.${date}`, "id.asc"),
      shiftGridRows(date, date, vnDate()),
      // A Cartrack failure costs the trips table, not the whole report.
      getJobsByDate(date).catch((e) => {
        console.error("[tat/daily] jobs:", e instanceof Error ? e.message : e);
        return null;
      }),
    ]);

    let trips: Record<TripGroup, number> | null = null;
    if (jobs) {
      trips = Object.fromEntries(TRIP_GROUPS.map((g) => [g, 0])) as Record<TripGroup, number>;
      for (const j of jobs) {
        if (j.job_status_id !== COMPLETED) continue;
        const g = tripGroupOf(j.labels, j.reference_number);
        if (g) trips[g]++;
      }
    }

    // Bảng ca's status per FT/PT; "off" and blank days are not attendance.
    const attendance: Record<"FT" | "PT", Record<string, number>> = { FT: {}, PT: {} };
    for (const r of grid.rows) {
      const st = r.cells[date]?.s;
      if (!st || st === "off") continue;
      attendance[r.type][st] = (attendance[r.type][st] ?? 0) + 1;
    }

    return NextResponse.json({
      ok: true,
      date,
      tat: tatByGroup(legs),
      trips,
      attendance,
    });
  } catch (e) {
    console.error("[tat/daily] error:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không tải được báo cáo ngày." }, { status: 502 });
  }
}
