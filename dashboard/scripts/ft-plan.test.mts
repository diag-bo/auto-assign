/**
 * Lịch ca năm rules (lib/ft-plan.ts): which week is in force on a date, holidays
 * blank, the grouping label, MISA's cell codes, the export, and plan-vs-MISA.
 * Run: npx tsx scripts/ft-plan.test.mts
 */
import assert from "node:assert/strict";
import { comparePlan, groupByWeek, misaCode, misaExportRows, misaWorkbook, monthBounds, planOn, plannedDay, weekError, weekLabel, type FtDay, type FtPlan, type MisaDay } from "../src/lib/ft-plan";

const w = (s: string, e: string): FtDay => ({ start: s, end: e });
const monSat = (s: string, e: string): FtDay[] => [null, w(s, e), w(s, e), w(s, e), w(s, e), w(s, e), w(s, e)];
const plan = (code: string, days: FtDay[], from: string, to: string | null = null, id = 1): FtPlan =>
  ({ id, driver_id: null, employee_code: code, full_name: code, unit: "U", position: "Courier", labor_type: "", days, active_from: from, active_to: to, note: "", revision: 0 });

// Effective dating: the latest started version wins; an ended one stops.
const a1 = plan("DC1", monSat("06:00", "15:00"), "2026-12-01", "2027-01-31", 1);
const a2 = plan("DC1", monSat("07:00", "16:00"), "2027-02-01", null, 2);
assert.equal(planOn([a1, a2], "2027-01-31")?.id, 1);
assert.equal(planOn([a1, a2], "2027-02-01")?.id, 2);
assert.equal(planOn([a1], "2027-02-01"), null);
assert.equal(planOn([a1], "2026-11-30"), null);

// Days: Sunday off, holiday blank, no plan = undefined.
const hol = new Set(["2027-01-01"]);
assert.deepEqual(plannedDay([a1], "2027-01-04", hol), w("06:00", "15:00")); // Monday
assert.equal(plannedDay([a1], "2027-01-03", hol), null); // Sunday
assert.equal(plannedDay([a1], "2027-01-01", hol), null); // holiday (Friday)
assert.equal(plannedDay([a1], "2026-11-01", hol), undefined);

// MISA code + label.
assert.equal(misaCode(w("06:30", "15:30")), "06301530");
assert.equal(misaCode(null), "");
assert.equal(weekLabel(monSat("06:00", "15:00")), "T2–T7 06:00–15:00 · CN nghỉ");
assert.equal(weekLabel([w("06:00", "15:00"), w("08:00", "17:00"), w("08:00", "17:00"), w("08:00", "17:00"), w("08:00", "17:00"), w("08:00", "17:00"), null]),
  "T2–T6 08:00–17:00 · T7 nghỉ · CN 06:00–15:00");

// Week validation.
assert.equal(weekError(monSat("06:00", "15:00")), null);
assert.match(weekError([null, null, null, null, null, null, null])!, /ít nhất/);
assert.match(weekError(monSat("15:00", "06:00"))!, /sau giờ bắt đầu/);
assert.match(weekError(monSat("6:00", "15:00"))!, /HH:MM/);

// Grouping: same week = one group; biggest first.
const g = groupByWeek([plan("A", monSat("06:00", "15:00"), "2026-12-01"), plan("B", monSat("06:00", "15:00"), "2026-12-01", null, 2),
  plan("C", monSat("08:00", "17:00"), "2026-12-01", null, 3)], "2027-01-05");
assert.deepEqual(g.map((x) => x.people.length), [2, 1]);

// Export: January 2027 — 01/01 blank, Saturday 02/01 a shift, Sunday 03/01 blank.
const ex = misaExportRows([a1], "2027-01-01", "2027-01-31", hol);
assert.equal(ex.dates.length, 31);
assert.deepEqual(ex.rows[0].cells.slice(0, 4), ["", "06001500", "", "06001500"]);
// A person whose plan ended is not exported for a later month.
assert.equal(misaExportRows([a1], "2027-03-01", "2027-03-31", hol).rows.length, 0);

// Plan vs MISA.
const m = (code: string, date: string, type: MisaDay["day_type"], s: string | null = null, e: string | null = null): MisaDay =>
  ({ employee_code: code, full_name: code, shift_date: date, slot: 1, day_type: type, start_time: s && `${s}:00`, end_time: e && `${e}:00` });
const misa = [
  m("DC1", "2027-01-04", "working", "06:00", "15:00"), // match
  m("DC1", "2027-01-05", "working", "07:00", "15:00"), // hours
  m("DC1", "2027-01-06", "off"),                       // missing
  m("DC1", "2027-01-03", "working", "06:00", "15:00"), // extra (Sunday)
  m("DC1", "2027-01-01", "holiday"),                   // holiday: never compared
  m("DC9", "2027-01-04", "working", "06:00", "15:00"), // FT driver not in plan
  m("DC8", "2027-01-04", "working", "06:00", "15:00"), // not an FT driver → ignored
];
const f = comparePlan([a1, plan("DC2", monSat("06:00", "15:00"), "2026-12-01", null, 5)], misa, hol, "2027-01-01", "2027-01-06", new Set(["DC1", "DC2", "DC9"]));
const kinds = f.map((x) => `${x.employee_code}:${x.kind}:${x.date ?? ""}`).sort();
assert.deepEqual(kinds, [
  "DC1:extra:2027-01-03", "DC1:hours:2027-01-05", "DC1:missing:2027-01-06",
  "DC2:not_in_misa:", "DC9:not_in_plan:",
].sort());

// The sync's PT pattern expansion: a Ngày lễ is a holiday row, never a pattern shift.
const { expandPtPatterns } = await import("../../misa-fetcher/lib/sheet-read.mjs");
const pt = [{ employee_code: "PT1", label: "PT1", driver_id: null, active_from: null, active_to: null, days: [null, ...Array(6).fill({ start: "08:00", end: "12:00", start2: "13:00", end2: "17:00" })] }];
const rows = expandPtPatterns(pt, { monthStart: "2026-12-31", monthEnd: "2027-01-01" }, new Set(), new Map([["2027-01-01", "Tết Dương lịch"]]));
assert.deepEqual(rows.map((r: { shift_date: string; slot: number; day_type: string }) => `${r.shift_date}/${r.slot}/${r.day_type}`),
  ["2026-12-31/1/working", "2026-12-31/2/working", "2027-01-01/1/holiday"]);
assert.equal(rows[2].holiday_name, "Tết Dương lịch");
assert.equal(rows[2].start_time, null);

// The MISA push maps fixed positions: header on row 5, code in B, dates from G.
{
  const wk: FtDay[] = [null, ...Array(6).fill({ start: "06:00", end: "15:00" })];
  const { from, to } = monthBounds("2027-02");
  assert.deepEqual([from, to], ["2027-02-01", "2027-02-28"]);
  const { wb, captions } = misaWorkbook([plan("DC1", wk, "2026-12-01")], new Set(), from, to);
  const cell = (a: string) => wb.Sheets[wb.SheetNames[0]][a]?.v ?? "";
  assert.equal(cell("B5"), "Mã nhân viên");
  assert.equal(cell("G5"), "01/02/2027");
  assert.equal(captions.length, 28);
  assert.equal(cell("B6"), "DC1");
  assert.equal(cell("G6"), "06001500"); // Mon 01/02
  assert.equal(cell("M6"), "");         // Sun 07/02
}

console.log("ft-plan: all assertions passed");
