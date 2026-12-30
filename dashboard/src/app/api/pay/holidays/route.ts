/**
 * Lương → "Ngày lễ": the public holidays (`pay_holidays`) and who worked on one.
 *
 *   GET                 the list, plus dates MISA marks as a holiday that the list
 *                       does not hold yet (one click adds them)
 *   GET ?date=YYYY-MM-DD  the list plus that day's record: every driver who worked
 *                       it, FT and PT, with Lịch ca, taps, first/last trip and hours
 *   POST {date, name, multiplier?}   add or rename a holiday (×1 by default: no holiday extra, supervisor 2026-12-23)
 *   PUT {date, shifts}  the shifts the holiday offers drivers ([{name, start, end}],
 *                       usually one per site, half-hour times; [] = drivers type
 *                       their own hours)
 *   DELETE {date}       remove one
 *   PATCH {id, action: "approve"|"reject", note?}   decide a driver's sign-up
 *                       (Thu Nhập → "Đăng ký làm ngày lễ"). Approving writes its
 *                       hours into Lịch ca as that day's shift (writeShiftDay), so
 *                       Lương PT pays it like any rostered shift.
 *
 * PT hours are Lương PT's own (paidDay, multiplier included), so this page and
 * the payslip can never disagree. FT pay is MISA's: an FT line is a RECORD — the
 * span from the first check-in or pickup to the last check-out or drop-off — for
 * HR to match against the overtime filed in MISA. Nothing here calls Cartrack,
 * and nothing runs unless the tab is opened.
 */
import { NextRequest, NextResponse } from "next/server";
import { sbDelete, sbPatch, sbSelectAll, sbUpsert, supabaseConfigured } from "@/lib/supabase-rest";
import { markPtHoliday, restorePtDay, writeShiftDay } from "@/lib/driver-shifts";
import { invalidateShiftCache } from "@/lib/shift-window";
import { checkHolidayShifts, cleanHolidayShifts, type DayWindow, type HolidayShift } from "@/lib/shift-day";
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

export interface HolidaySignup {
  id: number; holiday_date: string; driver_id: string; driver_name: string | null; windows: DayWindow[];
  /** The holiday shifts picked (site + hours); absent/[] for typed hours. */
  shifts?: HolidayShift[];
  note: string; status: "pending" | "approved" | "rejected"; decided_by: string | null; decision_note: string; created_at: string;
}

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
    const [holidays, misaRows, pendingRows, signups] = await Promise.all([
      loadHolidays(true),
      // MISA's own holiday marks on Lịch ca (kept for the two open pay periods).
      sbSelectAll<{ shift_date: string; holiday_name: string | null; employee_code: string }>(
        "driver_shifts", `select=shift_date,holiday_name,employee_code&day_type=eq.holiday&shift_date=gte.${today.slice(0, 4)}-01-01`,
        "shift_date.asc,employee_code.asc"),
      // Sign-ups still waiting, for the count on each holiday.
      sbSelectAll<{ holiday_date: string }>("holiday_signups", `select=holiday_date&status=eq.pending&holiday_date=gte.${today}`, "id.asc"),
      // select=*: works before and after the `shifts` column exists.
      date ? sbSelectAll<HolidaySignup>("holiday_signups",
        `select=*&holiday_date=eq.${date}&status=neq.withdrawn`,
        "id.asc") : Promise.resolve([]),
    ]);
    const pending: Record<string, number> = {};
    for (const r of pendingRows) pending[r.holiday_date] = (pending[r.holiday_date] ?? 0) + 1;
    const listed = new Set(holidays.map((h) => h.holiday_date));
    const misa = new Map<string, string>();
    for (const r of misaRows) if (!listed.has(r.shift_date) && !misa.has(r.shift_date)) misa.set(r.shift_date, r.holiday_name ?? "");
    const h = date ? holidays.find((x) => x.holiday_date === date) : undefined;
    return NextResponse.json({
      holidays,
      misa_suggestions: [...misa].map(([holiday_date, name]) => ({ holiday_date, name })),
      pending,
      ...(date ? { date, multiplier: h?.multiplier ?? 1, signups, workers: await record(date, h?.multiplier ?? 1) } : {}),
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
  const multiplier = b?.multiplier === undefined ? 1 : Number(b.multiplier);
  if (!date || !(multiplier >= 1 && multiplier <= 5)) {
    return NextResponse.json({ error: "Cần ngày và hệ số (1–5) hợp lệ" }, { status: 400 });
  }
  await sbUpsert("pay_holidays", [{ holiday_date: date, name, multiplier, created_by: adminName(req) || null }], "holiday_date");
  clearHolidayCache();
  // Nobody is rostered on a holiday by default: the PT pattern days on it go
  // (hand-entered days and approved sign-ups stay). FT days are MISA's.
  const cleared = await markPtHoliday(date, name);
  if (cleared) await invalidateShiftCache();
  return NextResponse.json({ ok: true, cleared });
}

export async function PUT(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { date?: unknown; shifts?: unknown } | null;
  const date = typeof b?.date === "string" && DATE.test(b.date) ? b.date : null;
  if (!date) return NextResponse.json({ error: "Cần ngày" }, { status: 400 });
  const bad = checkHolidayShifts(b?.shifts);
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  try {
    const rows = await sbPatch<{ holiday_date: string }>("pay_holidays", `holiday_date=eq.${date}`,
      { shifts: cleanHolidayShifts(b!.shifts as HolidayShift[]) });
    if (!rows.length) return NextResponse.json({ error: "Không có ngày lễ này" }, { status: 404 });
    clearHolidayCache();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { date?: unknown } | null;
  const date = typeof b?.date === "string" && DATE.test(b.date) ? b.date : null;
  if (!date) return NextResponse.json({ error: "Cần ngày" }, { status: 400 });
  await sbDelete("pay_holidays", `holiday_date=eq.${date}`);
  clearHolidayCache();
  // The PT days the holiday blanked go back to each weekly pattern.
  const restored = await restorePtDay(date);
  if (restored) await invalidateShiftCache();
  return NextResponse.json({ ok: true, restored });
}

export async function PATCH(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  const b = (await req.json().catch(() => null)) as { id?: unknown; action?: unknown; note?: unknown } | null;
  const id = Number(b?.id);
  const action = b?.action === "approve" || b?.action === "reject" ? b.action : null;
  const note = typeof b?.note === "string" ? b.note.trim().slice(0, 300) : "";
  if (!Number.isSafeInteger(id) || id < 1 || !action) return NextResponse.json({ error: "Thiếu đăng ký hoặc thao tác" }, { status: 400 });
  try {
    const [s] = await sbSelectAll<HolidaySignup>("holiday_signups", `select=*&id=eq.${id}`, "id.asc");
    if (!s || s.status !== "pending") return NextResponse.json({ error: "Đăng ký đã được xử lý hoặc đã huỷ" }, { status: 409 });
    if (action === "approve") {
      // Lịch ca first: a sign-up marked approved with no shift behind it would pay nothing.
      await writeShiftDay(s.driver_id, s.holiday_date, s.windows);
      await invalidateShiftCache([s.driver_id]);
    }
    const done = await sbPatch<{ id: number }>("holiday_signups", `id=eq.${id}&status=eq.pending`, {
      status: action === "approve" ? "approved" : "rejected",
      decided_by: adminName(req) || null, decided_at: new Date().toISOString(), decision_note: note,
    });
    if (!done.length) return NextResponse.json({ error: "Đăng ký vừa được xử lý ở nơi khác" }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
