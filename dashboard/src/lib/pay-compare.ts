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
  /** Completed trips (paid km comes from these). Missing → 0. */
  jobs?: number;
}

/** One driver's month as the split needs it. */
export interface MonthFacts { days: number; mins: number; jobs: number; km: number }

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
  /** VOLUME vs INTENSITY (user, 2026-12-21: "understand the variance"):
   *  by_hours = hours_days (more or fewer days, at last month's đồng per day)
   *           + hours_per_day (longer or shorter days, on this month's days);
   *  by_km    = km_trips (more or fewer trips, at last month's đồng per trip)
   *           + km_per_trip (longer or shorter trips, on this month's trips).
   *  A driver new this month is all volume; one gone is all volume. */
  hours_days: number;
  hours_per_day: number;
  km_trips: number;
  km_per_trip: number;
  prev_facts: MonthFacts;
  cur_facts: MonthFacts;
}

const plainHours = (r: PayMonthRow) => r.hour_pay - (r.holiday_pay ?? 0);
const clocked = (r: PayMonthRow) => r.clocked_mins ?? r.worked_mins;
/** What the month costs: hours + km + approved parking. */
const monthTotal = (r: PayMonthRow) => r.total_pay + (r.parking_pay ?? 0);

const ZERO: PayMonthRow = {
  driver_id: "", driver_name: "", total_pay: 0, hour_pay: 0, km_pay: 0, holiday_pay: 0, parking_pay: 0,
  clocked_mins: 0, worked_mins: 0, holiday_mins: 0, km: 0, days_worked: 0,
};

/** Volume × rate split of one money change. `n` = the count (days, trips),
 *  `v` = its money; the rate is money per count. The volume part is priced at
 *  LAST month's rate (this month's when there was none), the rest is intensity,
 *  so the two add up to the change exactly. */
export function volumeSplit(n0: number, v0: number, n1: number, v1: number): { volume: number; rate: number } {
  const r0 = n0 > 0 ? v0 / n0 : n1 > 0 ? v1 / n1 : 0;
  const volume = Math.round((n1 - n0) * r0);
  return { volume, rate: (v1 - v0) - volume };
}

const factsOf = (r: PayMonthRow): MonthFacts => ({ days: r.days_worked, mins: clocked(r), jobs: r.jobs ?? 0, km: r.km });

export function changeOf(prev: PayMonthRow | undefined, cur: PayMonthRow | undefined): PayChange {
  const p = prev ?? ZERO, c = cur ?? ZERO;
  const base = cur ?? prev!;
  const h = volumeSplit(p.days_worked, plainHours(p), c.days_worked, plainHours(c));
  const k = volumeSplit(p.jobs ?? 0, p.km_pay, c.jobs ?? 0, c.km_pay);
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
    hours_days: h.volume, hours_per_day: h.rate,
    km_trips: k.volume, km_per_trip: k.rate,
    prev_facts: factsOf(p), cur_facts: factsOf(c),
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

type Numeric = { [K in keyof PayChange]: PayChange[K] extends number ? K : never }[keyof PayChange];

/** The whole team's change, from the same rows (so it equals the column sums). */
export function totalChange(rows: PayChange[]): Pick<PayChange, Numeric> {
  const sum = (k: Numeric) => rows.reduce((s, r) => s + r[k], 0);
  return {
    prev_total: sum("prev_total"), cur_total: sum("cur_total"), delta: sum("delta"),
    by_hours: sum("by_hours"), by_km: sum("by_km"), by_holiday: sum("by_holiday"), by_parking: sum("by_parking"),
    d_mins: sum("d_mins"), d_km: Math.round(sum("d_km") * 100) / 100,
    d_holiday_mins: sum("d_holiday_mins"), d_days: sum("d_days"),
    hours_days: sum("hours_days"), hours_per_day: sum("hours_per_day"),
    km_trips: sum("km_trips"), km_per_trip: sum("km_per_trip"),
  };
}

/** The team BRIDGE, last month → this month: drivers who left, drivers who
 *  joined, then what moved among drivers paid in both months, part by part.
 *  Every step is a sum of rows, so prev + steps = cur exactly. */
export interface Bridge {
  prev: number; cur: number;
  left: { amount: number; count: number };
  joined: { amount: number; count: number };
  /** Continuing drivers only. */
  hours_days: number; hours_per_day: number; km_trips: number; km_per_trip: number;
  holiday: number; parking: number;
  continuing: number;
}

export function teamBridge(rows: PayChange[]): Bridge {
  const gone = rows.filter((r) => r.status === "gone");
  const added = rows.filter((r) => r.status === "new");
  const both = rows.filter((r) => r.status === "both");
  const t = totalChange(both);
  return {
    prev: rows.reduce((s, r) => s + r.prev_total, 0),
    cur: rows.reduce((s, r) => s + r.cur_total, 0),
    left: { amount: gone.reduce((s, r) => s + r.delta, 0), count: gone.length },
    joined: { amount: added.reduce((s, r) => s + r.delta, 0), count: added.length },
    hours_days: t.hours_days, hours_per_day: t.hours_per_day,
    km_trips: t.km_trips, km_per_trip: t.km_per_trip,
    holiday: t.by_holiday, parking: t.by_parking,
    continuing: both.length,
  };
}

/** Đồng per day with data, so a 31-day period and a 30-day one (or one still
 *  running) compare like for like. Null when no day is in yet. */
export const perDay = (amount: number, days: number): number | null => (days > 0 ? Math.round(amount / days) : null);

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
