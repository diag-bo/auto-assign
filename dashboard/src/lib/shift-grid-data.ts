/**
 * Bảng ca's rows for any date range — shared by /api/shift-grid (one pay period)
 * and /api/tat/daily (one day), so the day report counts exactly the verdicts
 * Bảng ca shows. Shifts come from the same loader pay uses (lib/pay-days: Lịch ca
 * + Lịch Chủ nhật + leave covers), so the grid and Lương PT can never disagree
 * about who had a shift.
 */
import { sbSelectAll } from "./supabase-rest";
import { loadPayDayInputs, dayKey } from "./pay-days";
import { suggestedWindow, type PayPunch } from "./pay";
import { shiftDrivers, shiftPatterns } from "./driver-shifts";
import { employmentOf } from "./driver-label";
import { driverDisplayName } from "./display-names";
import { cellStatus } from "./shift-grid";
import { correctionBlocks } from "./pay-corrections";
import { addDays } from "./time";

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false });
const hhmm = (iso: string | null) => (iso ? clock.format(new Date(iso)) : null);

export async function shiftGridRows(from: string, to: string, today: string) {
  const [inputs, drivers, patterns, punches, daily, offRows, leaves] = await Promise.all([
    loadPayDayInputs(from, to),
    shiftDrivers(),
    shiftPatterns(),
    sbSelectAll<PayPunch>("pay_punches", `select=*&trip_date=gte.${from}&trip_date=lte.${to}`, "id.asc"),
    sbSelectAll<{ driver_id: string; trip_date: string; first_pickup_ts: string | null; last_dropoff_ts: string | null }>(
      "v_pay_daily", `select=driver_id,trip_date,first_pickup_ts,last_dropoff_ts&trip_date=gte.${from}&trip_date=lte.${to}`, "trip_date.asc,driver_id.asc"),
    sbSelectAll<{ driver_id: string | null; shift_date: string; day_type: string; holiday_name: string | null }>(
      "driver_shifts", `select=driver_id,shift_date,day_type,holiday_name&day_type=in.(off,holiday)&shift_date=gte.${from}&shift_date=lte.${to}&driver_id=not.is.null`, "shift_date.asc"),
    sbSelectAll<{ linked_driver_id: string | null; starts_on: string; ends_on: string | null; starts_at: string | null }>(
      "master_leave_read", `select=linked_driver_id,starts_on,ends_on,starts_at&active=eq.true&starts_on=lte.${to}&or=(ends_on.gte.${from},ends_on.is.null)`, "id.asc"),
  ]);

  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const byId = new Map(drivers.map((d) => [d.driver_id, d]));
  const name = (id: string) => driverDisplayName(byId.get(id)?.name ?? "") || id.slice(0, 8);

  const punchBy = new Map<string, PayPunch[]>();
  for (const p of punches) { const k = dayKey(p.driver_id, p.trip_date); const l = punchBy.get(k); if (l) l.push(p); else punchBy.set(k, [p]); }
  const dailyBy = new Map(daily.map((d) => [dayKey(d.driver_id, d.trip_date), d]));
  const offBy = new Map(offRows.filter((r) => r.driver_id).map((r) => [dayKey(r.driver_id!, r.shift_date), r]));
  const leaveBy = new Map<string, "whole" | "half">();
  for (const l of leaves) {
    if (!l.linked_driver_id) continue;
    for (let d = l.starts_on < from ? from : l.starts_on; d <= (!l.ends_on || l.ends_on > to ? to : l.ends_on); d = addDays(d, 1)) {
      const k = dayKey(l.linked_driver_id, d);
      if (leaveBy.get(k) !== "whole") leaveBy.set(k, l.starts_at ? "half" : "whole");
    }
  }

  // A row for anyone with anything this period.
  const ids = new Set<string>();
  for (const k of [...inputs.shifts.keys(), ...punchBy.keys(), ...dailyBy.keys(), ...offBy.keys(), ...leaveBy.keys()]) ids.add(k.split("|")[0]);
  const tapped = (ps: PayPunch[] | undefined) => (ps ?? []).some((p) => p.started_ts || p.arrived_ts || p.completed_ts);

  const rows = [...ids].filter((id) => byId.has(id)).map((id) => {
    const full = byId.get(id)?.name ?? "";
    const type: "PT" | "FT" = employmentOf(full) === "part-time" ? "PT" : "FT";
    // The weekly shift in force today (newest version that has started), for the row's own editor.
    const versions = patterns.filter((p) => p.driver_id === id && p.active && !p.review_issues.length && p.days.some(Boolean)
      && (!p.active_from || p.active_from <= today) && (!p.active_to || p.active_to >= today));
    const week = versions.sort((a, b) => (a.active_from ?? "").localeCompare(b.active_from ?? "")).at(-1) ?? null;
    const cells: Record<string, { p?: string; a?: string; s: string; t?: string[]; sug?: [string, string]; w?: [string, string][] }> = {};
    for (const date of days) {
      const k = dayKey(id, date);
      const plan = inputs.shifts.get(k) ?? [];
      const ps = punchBy.get(k);
      const t = dailyBy.get(k);
      const w = tapped(ps) || t ? suggestedWindow(ps ?? [], t?.first_pickup_ts ?? null, t?.last_dropoff_ts ?? null, date) : null;
      const actualIn = hhmm(w?.in ?? null), actualOut = hhmm(w?.out ?? null);
      const leave = leaveBy.get(k);
      const off = offBy.get(k);
      const corr = inputs.latest.get(k);
      const status = cellStatus({
        plan, actualIn, actualOut, wholeDayLeave: leave === "whole", dayOff: !!off,
        approved: inputs.approved.has(k), past: date < today,
      });
      const tags: string[] = [];
      const o = inputs.origin.get(k);
      if (o?.sunday) tags.push("CN");
      for (const c of o?.covers ?? []) tags.push(`Thay ${name(c)}`);
      if (leave === "half") tags.push("Nghỉ nửa ngày");
      if (off?.day_type === "holiday") tags.push(off.holiday_name || "Lễ");
      if (corr?.status === "pending") tags.push("Chờ duyệt");
      if (!status && !tags.length && !plan.length) continue;
      const approvedWin = inputs.approved.get(k);
      cells[date] = {
        ...(plan.length ? { p: plan.map((x) => `${x.start}–${x.end}`).join(", ") } : {}),
        // What the correction pays: a split day's break left out, as pay does.
        ...(approvedWin ? { p: correctionBlocks(approvedWin, plan).map((x) => `${x.start}–${x.end}`).join(", ") } : {}),
        ...(actualIn ? { a: `${actualIn}–${actualOut ?? ""}` } : {}),
        s: status,
        ...(tags.length ? { t: tags } : {}),
        ...(status === "noshift" && type === "PT" && actualIn && actualOut ? { sug: [actualIn, actualOut] as [string, string] } : {}),
        // The day's own shift(s) as rostered — what Bảng ca's day editor opens with.
        ...(type === "PT" && inputs.rostered.get(k)?.length ? { w: inputs.rostered.get(k)!.map((x) => [x.start, x.end] as [string, string]) } : {}),
      };
    }
    return {
      driver_id: id, name: name(id), code: byId.get(id)?.employee_code?.startsWith("driver:") ? "" : byId.get(id)?.employee_code ?? "",
      type, active: byId.get(id)?.active !== false,
      week: week ? { from: week.active_from, days: week.days } : null,
      cells,
    };
  }).filter((r) => Object.keys(r.cells).length)
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "vi") : a.type === "PT" ? -1 : 1));

  return { days, rows };
}
