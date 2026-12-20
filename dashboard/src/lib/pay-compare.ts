/**
 * Lương PT → "So với tháng trước": each part-time driver's pay change from the
 * previous payroll month, split into what moved it (user, 2026-12-20; Gửi xe
 * added the same day).
 *
 * THE SPLIT IS EXACT. A month's pay is hour_pay + km_pay, and hour_pay already
 * holds the holiday extra (the ×3 on a Ngày lễ), which /api/pay/team now returns
 * on its own as holiday_pay. So
 *
 *   Giờ     = Δ(hour_pay − holiday_pay)   plain hours, BO Runner rate included
 *   Km      = Δ km_pay
 *   Ngày lễ = Δ holiday_pay               only the EXTRA; the holiday's own
 *                                         minutes at the plain rate stay in Giờ
 *   Gửi xe  = Δ parking_pay               Tiền gửi xe APPROVED for the month
 *
 * Here a month's total is total_pay + parking_pay (total_pay itself stays hours
 * + km, as payroll's file has it), and the four add up to its change to the đồng, with no rounding rule of
 * their own — a breakdown that does not add up to its own total gets argued
 * about instead of read.
 *
 * Drivers are matched by ACCOUNT (driver_id), like the pay itself: a person with
 * a PT and a DC account is two lines, and only the PT one is ever priced.
 */

export interface PayMonthRow {
  driver_id: string;
  driver_name: string;
  total_pay: number;
  hour_pay: number;
  km_pay: number;
  /** The holiday extra inside hour_pay. Missing on an older reply → 0. */
  holiday_pay?: number;
  /** Approved Tiền gửi xe for the month, outside total_pay. Missing → 0. */
  parking_pay?: number;
  /** Minutes on the clock (no multiplier). Missing → worked_mins. */
  clocked_mins?: number;
  worked_mins: number;
  holiday_mins?: number;
  km: number;
  days_worked: number;
}

export interface PayChange {
  driver_id: string;
  driver_name: string;
  /** "new" = no pay last month, "gone" = none this month. */
  status: "both" | "new" | "gone";
  prev_total: number;
  cur_total: number;
  delta: number;
  /** Đồng each part moved the total by; they sum to `delta`. */
  by_hours: number;
  by_km: number;
  by_holiday: number;
  by_parking: number;
  /** The quantities behind them. */
  d_mins: number;
  d_km: number;
  d_holiday_mins: number;
  d_days: number;
}

const plainHours = (r: PayMonthRow) => r.hour_pay - (r.holiday_pay ?? 0);
const clocked = (r: PayMonthRow) => r.clocked_mins ?? r.worked_mins;
/** What the month costs: hours + km + approved parking. */
const monthTotal = (r: PayMonthRow) => r.total_pay + (r.parking_pay ?? 0);

const ZERO: PayMonthRow = {
  driver_id: "", driver_name: "", total_pay: 0, hour_pay: 0, km_pay: 0, holiday_pay: 0, parking_pay: 0,
  clocked_mins: 0, worked_mins: 0, holiday_mins: 0, km: 0, days_worked: 0,
};

export function changeOf(prev: PayMonthRow | undefined, cur: PayMonthRow | undefined): PayChange {
  const p = prev ?? ZERO, c = cur ?? ZERO;
  const base = cur ?? prev!;
  return {
    driver_id: base.driver_id,
    driver_name: cur?.driver_name || prev?.driver_name || base.driver_id.slice(0, 8),
    status: prev && cur ? "both" : cur ? "new" : "gone",
    prev_total: monthTotal(p),
    cur_total: monthTotal(c),
    delta: monthTotal(c) - monthTotal(p),
    by_hours: plainHours(c) - plainHours(p),
    by_km: c.km_pay - p.km_pay,
    by_holiday: (c.holiday_pay ?? 0) - (p.holiday_pay ?? 0),
    by_parking: (c.parking_pay ?? 0) - (p.parking_pay ?? 0),
    d_mins: clocked(c) - clocked(p),
    d_km: Math.round((c.km - p.km) * 100) / 100,
    d_holiday_mins: (c.holiday_mins ?? 0) - (p.holiday_mins ?? 0),
    d_days: c.days_worked - p.days_worked,
  };
}

/** Every account paid in either month, the biggest change (either way) first. */
export function comparePayMonths(prev: PayMonthRow[], cur: PayMonthRow[]): PayChange[] {
  const before = new Map(prev.map((r) => [r.driver_id, r]));
  const now = new Map(cur.map((r) => [r.driver_id, r]));
  const ids = new Set([...before.keys(), ...now.keys()]);
  return [...ids]
    .map((id) => changeOf(before.get(id), now.get(id)))
    .filter((x) => x.prev_total !== 0 || x.cur_total !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.driver_name.localeCompare(b.driver_name, "vi"));
}

/** The whole team's change, from the same rows (so it equals the column sums). */
export function totalChange(rows: PayChange[]): Omit<PayChange, "driver_id" | "driver_name" | "status"> {
  const sum = (k: keyof PayChange) => rows.reduce((s, r) => s + (r[k] as number), 0);
  return {
    prev_total: sum("prev_total"), cur_total: sum("cur_total"), delta: sum("delta"),
    by_hours: sum("by_hours"), by_km: sum("by_km"), by_holiday: sum("by_holiday"), by_parking: sum("by_parking"),
    d_mins: sum("d_mins"), d_km: Math.round(sum("d_km") * 100) / 100,
    d_holiday_mins: sum("d_holiday_mins"), d_days: sum("d_days"),
  };
}

/** Columns the compare table sorts on. */
export type ChangeSortKey = "delta" | "by_hours" | "by_km" | "by_holiday" | "by_parking" | "prev_total" | "cur_total";

/** Sort by the SIZE of a column (user, 2026-12-20: "sort by absolute values"),
 *  so a 2 tr drop and a 2 tr rise sit together at the top. Largest first unless
 *  `desc` is false; a tie goes by name. Returns a new array. */
export function sortChanges(rows: PayChange[], key: ChangeSortKey, desc = true): PayChange[] {
  const dir = desc ? -1 : 1;
  return [...rows].sort((a, b) =>
    dir * (Math.abs(a[key]) - Math.abs(b[key])) || a.driver_name.localeCompare(b.driver_name, "vi"));
}
