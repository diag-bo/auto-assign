/**
 * Lương → "Ngày lễ": the public holidays (`pay_holidays`) and who worked on one.
 *
 *   GET                 the list, plus dates MISA marks as a holiday that the list
 *                       does not hold yet (one click adds them)
 *   GET ?date=YYYY-MM-DD  the list plus that day's record: every driver who worked
 *                       it, FT and PT, with Lịch ca, taps, first/last trip and hours
 *   POST {date, name, multiplier?}   add or rename a holiday (×3 by default)
 *   DELETE {date}       remove one
 *
 * PT hours are Lương PT's own (paidDay, multiplier included), so this page and
 * the payslip can never disagree. FT pay is MISA's: an FT line is a RECORD — the
 * span from the first check-in or pickup to the last check-out or drop-off — for
 * HR to match against the overtime filed in MISA. Nothing here calls Cartrack,
 * and nothing runs unless the tab is opened.
 */
import { NextRequest, NextResponse } from "next/server";
import { sbDelete, sbSelectAll, sbUpsert, supabaseConfigured } from "@/lib/supabase-rest";
import { masterDriverNames } from "@/lib/master-store";
import { employmentOf } from "@/lib/driver-label";
import { staffCode } from "@/lib/display-names";
import { adminName } from "@/lib/admin-session";
import { clearHolidayCache, loadHolidays } from "@/lib/holidays";
import { loadPayDayInputs, dayKey } from "@/lib/pay-days";
import { hoursPayFor, paidDay, suggestedWindow, type PayPunch } from "@/lib/pay";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 30;
export const preferredRegion = "sin1";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const vnClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false });
const hhmm = (iso: string | null | undefined) => (iso ? vnClock.format(new Date(iso)) : null);
const num = (v: number | string | null | undefined) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

export interface HolidayWorker {
  driver_id: string; name: string; code: string; kind: "PT" | "FT" | "?";
  /** Lịch ca that day: "07:00–12:00", or "Nghỉ lễ" / "Nghỉ" / "" (none). */
  shift: string;
  tap_in: string | null; tap_out: string | null; first_task: string | null; last_task: string | null;
  jobs: number; km: number;
  /** Minutes on the clock. PT: Lương PT's rule. FT: first → last activity. */
  clocked: number;
  /** PT only: paid minutes (clocked × multiplier) and their đồng. */
  paid_mins: number | null; hour_pay: number | null;
  no_shift: boolean; corrected: boolean;
}

const KIND_ORDER = { PT: 0, FT: 1, "?": 2 } as const;

async function record(date: string, multiplier: number): Promise<HolidayWorker[]> {
  const [daily, punches, inputs, shiftRows] = await Promise.all([
    sbSelectAll<{ driver_id: string; driver_name: string | null; jobs_total: number; total_km: number | string | null;
      first_pickup_ts: string | null; last_dropoff_ts: string | null; first_away_ts: string | null;
      dropoff_ts: string[] | null; last_leg_due_ts: string | null }>(
      "v_pay_daily", `select=driver_id,driver_name,jobs_total,total_km,first_pickup_ts,last_dropoff_ts,first_away_ts,dropoff_ts,last_leg_due_ts&trip_date=eq.${date}`, "driver_id.asc"),
    sbSelectAll<PayPunch>("pay_punches", `select=*&trip_date=eq.${date}`, "id.asc"),
    loadPayDayInputs(date, date),
    // Every account's Lịch ca row, MISA's "holiday" ones included — FT accounts
    // read "Nghỉ lễ" there, which is exactly why their work needs this record.
    sbSelectAll<{ driver_id: string; day_type: string; start_time: string | null; end_time: string | null }>(
      "driver_shifts", `select=driver_id,day_type,start_time,end_time&shift_date=eq.${date}&driver_id=not.is.null`, "employee_code.asc,slot.asc"),
  ]);

  const ids = new Set<string>();
  for (const d of daily) if (d.jobs_total > 0) ids.add(d.driver_id);
  for (const p of punches) if (p.started_ts || p.arrived_ts || p.completed_ts) ids.add(p.driver_id);
  for (const c of inputs.corrections) if (c.status === "approved") ids.add(c.driver_id);
  if (!ids.size) return [];

  const names = await masterDriverNames([...ids]);
  const dayBy = new Map(daily.map((d) => [d.driver_id, d]));
  const tapsBy = new Map<string, PayPunch[]>();
  for (const p of punches) tapsBy.set(p.driver_id, [...(tapsBy.get(p.driver_id) ?? []), p]);
  const lichCa = new Map<string, string[]>();
  for (const r of shiftRows) {
    const label = r.day_type === "working" && r.start_time && r.end_time ? `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}`
      : r.day_type === "holiday" ? "Nghỉ lễ" : r.day_type === "off" ? "Nghỉ" : "";
    if (label) lichCa.set(r.driver_id, [...(lichCa.get(r.driver_id) ?? []), label]);
  }

  return [...ids].map((id) => {
    const d = dayBy.get(id), taps = tapsBy.get(id) ?? [];
    const name = names.get(id) || d?.driver_name || taps[0]?.driver_name || id.slice(0, 8);
    const emp = employmentOf(name);
    const kind = emp === "part-time" ? "PT" : emp === "full-time" ? "FT" : "?";
    const s = suggestedWindow(taps, d?.first_pickup_ts ?? null, d?.last_dropoff_ts ?? null, date);
    const k = dayKey(id, date);
    const pt = kind === "PT" ? paidDay(taps, {
      date, shifts: inputs.shifts.get(k) ?? [],
      firstTaskAt: d?.first_pickup_ts ?? null, lastTaskAt: d?.last_dropoff_ts ?? null, firstAwayAt: d?.first_away_ts ?? null,
      continuedAt: inputs.continued.get(k) ?? null, taskEnds: d?.dropoff_ts ?? [], lastLegDueAt: d?.last_leg_due_ts ?? null,
      correction: inputs.approved.get(k) ?? null, multiplier,
    }, staffCode(name)) : null;
    const span = s.in && s.out ? Math.max(0, Math.round((Date.parse(s.out) - Date.parse(s.in)) / 60_000)) : 0;
    return {
      driver_id: id, name, code: staffCode(name), kind,
      shift: (pt && inputs.shifts.get(k)?.length ? inputs.shifts.get(k)!.map((w) => `${w.start}–${w.end}`) : lichCa.get(id) ?? []).join(", "),
      tap_in: hhmm(s.first_in), tap_out: hhmm(s.last_out), first_task: hhmm(d?.first_pickup_ts), last_task: hhmm(d?.last_dropoff_ts),
      jobs: d?.jobs_total ?? 0, km: Math.round(num(d?.total_km) * 10) / 10,
      clocked: pt ? pt.clocked : span,
      paid_mins: pt ? pt.minutes : null, hour_pay: pt ? hoursPayFor(pt.minutes, pt.bo_minutes) : null,
      no_shift: pt?.no_shift ?? false, corrected: pt?.corrected ?? false,
    } satisfies HolidayWorker;
  }).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name, "vi"));
}

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const date = req.nextUrl.searchParams.get("date");
  if (date && !DATE.test(date)) return NextResponse.json({ error: "Ngày không hợp lệ" }, { status: 400 });
  try {
    const today = vnDate(new Date());
    const [holidays, misaRows] = await Promise.all([
      loadHolidays(true),
      // MISA's own holiday marks on Lịch ca (kept for the two open pay periods).
      sbSelectAll<{ shift_date: string; holiday_name: string | null; employee_code: string }>(
        "driver_shifts", `select=shift_date,holiday_name,employee_code&day_type=eq.holiday&shift_date=gte.${today.slice(0, 4)}-01-01`,
        "shift_date.asc,employee_code.asc"),
    ]);
    const listed = new Set(holidays.map((h) => h.holiday_date));
    const misa = new Map<string, string>();
    for (const r of misaRows) if (!listed.has(r.shift_date) && !misa.has(r.shift_date)) misa.set(r.shift_date, r.holiday_name ?? "");
    const h = date ? holidays.find((x) => x.holiday_date === date) : undefined;
    return NextResponse.json({
      holidays,
      misa_suggestions: [...misa].map(([holiday_date, name]) => ({ holiday_date, name })),
      ...(date ? { date, multiplier: h?.multiplier ?? 1, workers: await record(date, h?.multiplier ?? 1) } : {}),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { date?: unknown; name?: unknown; multiplier?: unknown } | null;
  const date = typeof b?.date === "string" && DATE.test(b.date) ? b.date : null;
  const name = typeof b?.name === "string" ? b.name.trim().slice(0, 80) : "";
  const multiplier = b?.multiplier === undefined ? 3 : Number(b.multiplier);
  if (!date || !(multiplier >= 1 && multiplier <= 5)) {
    return NextResponse.json({ error: "Cần ngày và hệ số (1–5) hợp lệ" }, { status: 400 });
  }
  await sbUpsert("pay_holidays", [{ holiday_date: date, name, multiplier, created_by: adminName(req) || null }], "holiday_date");
  clearHolidayCache();
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { date?: unknown } | null;
  const date = typeof b?.date === "string" && DATE.test(b.date) ? b.date : null;
  if (!date) return NextResponse.json({ error: "Cần ngày" }, { status: 400 });
  await sbDelete("pay_holidays", `holiday_date=eq.${date}`);
  clearHolidayCache();
  return NextResponse.json({ ok: true });
}
