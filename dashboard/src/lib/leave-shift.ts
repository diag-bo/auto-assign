/**
 * The shift Bảng ca gives a driver on leave, for the leave panel (user, 2026-12-30:
 * the config's route hours read as the driver's hours and confused everyone).
 *
 * Same sources and order as Bảng ca (lib/pay-days): Lịch ca, where MISA's hours
 * stand over a Sunday roster line and payroll's file, once in, outranks both.
 * Not `loadPayDayInputs` itself — that reads the whole fleet's corrections, trips
 * and covers, and this wants a handful of drivers on a few dates. Two things it
 * therefore leaves out: hours gained by covering someone else, and the ≤15-minute
 * stretch pay gives a PT shift to meet the same person's DC one.
 *
 * Lịch ca keeps the hours on a leave day, so a driver off all day still has them.
 */
import { sbSelectAll } from "./supabase-rest";
import { bridgeGaps, parseShiftText, type ShiftWindow } from "./pay";
import { dayKey, isWeekdayRoleLine } from "./pay-days";

export interface ShiftLine { driver_id: string; shift_date: string; start_time: string | null; end_time: string | null; source: string }
export interface SundayLine { driver_id: string; work_date: string; area: string; shift: string | null }

/** `driver|date` → "06:30–15:30" ("08:00–11:30, 13:30–20:30" for a split day). No entry = no shift. */
export function leaveShiftTexts(rows: readonly ShiftLine[], sunday: readonly SundayLine[]): Map<string, string> {
  const payroll = new Set(rows.filter((r) => r.source === "payroll").map((r) => dayKey(r.driver_id, r.shift_date)));
  const misa = new Set(rows.filter((r) => r.source === "MISA" && r.start_time && r.end_time).map((r) => dayKey(r.driver_id, r.shift_date)));
  const days = new Map<string, ShiftWindow[]>();
  const add = (k: string, w: ShiftWindow) => { const l = days.get(k); if (l) l.push(w); else days.set(k, [w]); };
  for (const r of rows) {
    const k = dayKey(r.driver_id, r.shift_date);
    if (!r.start_time || !r.end_time) continue;
    if (payroll.has(k) && r.source !== "payroll" && r.source !== "manual") continue;
    add(k, { start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5) });
  }
  for (const r of sunday) {
    const k = dayKey(r.driver_id, r.work_date);
    if (payroll.has(k) || misa.has(k) || isWeekdayRoleLine(r.area)) continue;
    const w = parseShiftText(r.shift);
    if (w) add(k, w);
  }
  return new Map([...days].map(([k, ws]) => [k, bridgeGaps(ws).map((w) => `${w.start}–${w.end}`).join(", ")]));
}

/** Null when it could not be read: the panel then shows route hours, never "Không ca". */
export async function loadLeaveShifts(driverIds: Iterable<string>, dates: Iterable<string>): Promise<Map<string, string> | null> {
  const ids = [...new Set(driverIds)].filter(Boolean), on = [...new Set(dates)];
  if (!ids.length || !on.length) return new Map();
  const who = `driver_id=in.(${ids.join(",")})`, list = on.join(",");
  const sundays = on.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0);
  try {
    const [rows, sunday] = await Promise.all([
      sbSelectAll<ShiftLine>("driver_shifts",
        `select=driver_id,shift_date,start_time,end_time,source&day_type=eq.working&${who}&shift_date=in.(${list})`,
        "shift_date.asc,employee_code.asc,slot.asc"),
      // The Sunday roster also carries weekday-role lines, but only on Sunday dates.
      sundays.length
        ? sbSelectAll<SundayLine>("master_sunday_roster",
          `select=driver_id,work_date,area,shift&${who}&work_date=in.(${sundays.join(",")})`, "work_date.asc,sort.asc")
        : [],
    ]);
    return leaveShiftTexts(rows, sunday);
  } catch (e) {
    console.error("[leave-shift]", e instanceof Error ? e.message : e);
    return null;
  }
}
