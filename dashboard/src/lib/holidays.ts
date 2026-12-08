/**
 * Ngày lễ (public holidays) — the dates whose hours are paid at a multiple,
 * from Supabase `pay_holidays`. SERVER ONLY.
 *
 * Every pay reader (Lương PT, Thu Nhập, Cập nhật công) needs the list, and it
 * changes a few times a year, so it sits behind a 10-minute in-process cache: a
 * cold instance costs one tiny read, a warm one nothing. A write from this
 * instance clears it at once; another instance catches up within 10 minutes,
 * which is fine for a date added days ahead.
 *
 * The read is NOT fail-open: a holiday silently paid at ×1 is a wrong payslip,
 * so an unreadable table fails the pay read like any other pay input.
 */
import { sbSelectAll } from "./supabase-rest";
import type { HolidayShift } from "./shift-day";

/** `shifts`: what admins offer drivers to sign up for ([] = drivers type their hours). */
export interface Holiday { holiday_date: string; name: string; multiplier: number; shifts: HolidayShift[] }

const TTL_MS = 10 * 60_000;
let cache: { at: number; rows: Holiday[] } | null = null;

export async function loadHolidays(fresh = false): Promise<Holiday[]> {
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  // select=* so a deploy that lands before the `shifts` column still reads.
  const rows = (await sbSelectAll<{ holiday_date: string; name: string | null; multiplier: number | string; shifts?: HolidayShift[] | null }>(
    "pay_holidays", "select=*", "holiday_date.asc"))
    .map((r) => ({ holiday_date: r.holiday_date, name: r.name ?? "", multiplier: Number(r.multiplier) || 1,
      shifts: Array.isArray(r.shifts) ? r.shifts : [] }));
  cache = { at: Date.now(), rows };
  return rows;
}

export const clearHolidayCache = () => { cache = null; };

/** date → multiplier, for DayFacts.multiplier. */
export const holidayMultipliers = (rows: Holiday[]) => new Map(rows.map((h) => [h.holiday_date, h.multiplier]));
