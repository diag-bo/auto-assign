import { visiblePlanCheck } from "@/lib/ft-plan-alerts";
/**
 * Ca làm từ Fleet (Master Setup): full-time drivers' planned weekly shifts.
 *
 *   GET                 plans, active FT drivers, holidays, the last MISA check
 *   GET ?compare=1      also compares plan vs MISA now (Supabase only, no MISA call)
 *   POST {employee_code, from, days|null, expected, handoff?}
 *                       change a week from a date / end it / hand it to another driver
 *
 * Admin only (proxy). No cron, no polling, no Cartrack or MISA calls.
 */
import { NextRequest, NextResponse } from "next/server";
import { sbSelect } from "@/lib/supabase-rest";
import { loadHolidays } from "@/lib/holidays";
import { shiftDrivers } from "@/lib/driver-shifts";
import { employmentOf } from "@/lib/driver-label";
import { adminName } from "@/lib/admin-session";
import { comparePlanWithMisa, loadPlans, rekeyPlans, writePlan } from "@/lib/ft-plan-store";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

export async function GET(req: NextRequest) {
  try {
    // "Kiểm tra lại" may link a new hire's MISA code (and re-key their plan): run it
    // before reading the plans and drivers this answer shows.
    const live = req.nextUrl.searchParams.get("compare") === "1" ? await comparePlanWithMisa(adminName(req) || "dashboard") : null;
    const [rawPlans, drivers, holidays, check] = await Promise.all([
      loadPlans(), shiftDrivers(), loadHolidays(true),
      live ? Promise.resolve([]) : sbSelect<{ checked_at: string; range_from: string; range_to: string; findings: { employee_code: string }[] }>("ft_plan_check", "select=checked_at,range_from,range_to,findings&id=eq.1"),
    ]);
    const plans = await rekeyPlans(rawPlans, drivers);
    return NextResponse.json({
      plans,
      drivers: drivers.filter((d) => d.active && employmentOf(d.name) === "full-time")
        .map((d) => ({ driver_id: d.driver_id, employee_code: d.employee_code, name: d.name })),
      holidays: holidays.map((h) => ({ date: h.holiday_date, name: h.name })),
      check: live ? { checked_at: new Date().toISOString(), range_from: live.from, range_to: live.to, findings: live.findings } : visiblePlanCheck(check[0]),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Body không hợp lệ" }, { status: 400 });
    const row = await writePlan(body, adminName(req) || "dashboard");
    return NextResponse.json({ ok: true, row });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
