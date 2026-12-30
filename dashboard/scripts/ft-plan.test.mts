/**
 * Ca làm từ Fleet rules (lib/ft-plan.ts): which week is in force on a date, holidays
 * blank, the grouping label, MISA's cell codes, the export, and plan-vs-MISA.
 * Run: npx tsx scripts/ft-plan.test.mts
 */
import assert from "node:assert/strict";
import { clearedCodes, comparePlan, editWeekDay, groupByWeek, hasMisaCode, isMisaShift, matchMisaCodes, MISA_SHIFTS, misaCode, misaExportRows, misaWorkbook, monthBounds, planOn, plannedDay, weekError, weekLabel, type FtDay, type FtPlan, type MisaDay } from "../src/lib/ft-plan";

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
// Only shifts MISA has: one bad day (T5 06:00–16:00, 2026-12-22) refused the whole month.
const badThu = monSat("07:00", "16:00"); badThu[4] = w("06:00", "16:00");
assert.match(weekError(badThu)!, /^T5: MISA không có ca 06:00–16:00/);
assert.equal(new Set(MISA_SHIFTS.map(misaCode)).size, 48);
assert.ok(MISA_SHIFTS.every((s) => s && s.start < s.end));
// Week editor: the first working day fills the others, a later one changes alone, off stays off.
const filled = editWeekDay(badThu, 1, w("08:00", "17:00"));
assert.deepEqual(filled, monSat("08:00", "17:00"));
const oneOff = editWeekDay(filled, 4, w("07:00", "16:00"));
assert.deepEqual([oneOff[1], oneOff[4], oneOff[5], oneOff[0]], [w("08:00", "17:00"), w("07:00", "16:00"), w("08:00", "17:00"), null]);
assert.deepEqual(editWeekDay(filled, 1, null), filled.map((d, i) => (i === 1 ? null : d)));
assert.deepEqual(editWeekDay([null, null, ...filled.slice(2)], 1, w("06:00", "15:00"))[2], w("08:00", "17:00")); // ticking a day on copies nothing
// Every shift MISA took in past pushes is offered.
for (const c of "06001500 06001900 06301530 06301930 07001600 07002000 07301630 08001700 08002100 08301730 10001900 12002100".split(" "))
  assert.ok(isMisaShift({ start: `${c.slice(0, 2)}:${c.slice(2, 4)}`, end: `${c.slice(4, 6)}:${c.slice(6)}` }), c);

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
  m("DC102229", "2027-01-04", "working"), // admins without annual plans
  m("DC101911", "2027-01-04", "working"),
  m("DC1", "2027-01-04", "working", "06:00", "15:00"), // match
  m("DC1", "2027-01-05", "working", "07:00", "15:00"), // hours
  m("DC1", "2027-01-06", "off"),                       // missing
  m("DC1", "2027-01-03", "working", "06:00", "15:00"), // extra (Sunday)
  m("DC1", "2027-01-01", "holiday"),                   // holiday: never compared
  m("DC9", "2027-01-04", "working", "06:00", "15:00"), // FT driver not in plan
  m("DC8", "2027-01-04", "working", "06:00", "15:00"), // not an FT driver → ignored
];
const f = comparePlan([a1, plan("DC2", monSat("06:00", "15:00"), "2026-12-01", null, 5)], misa, hol, "2027-01-01", "2027-01-06", new Set(["DC1", "DC2", "DC9", "DC102229", "DC101911"]));
const kinds = f.map((x) => `${x.employee_code}:${x.kind}:${x.date ?? ""}`).sort();
assert.deepEqual(kinds, [
  "DC1:extra:2027-01-03", "DC1:hours:2027-01-05", "DC1:missing:2027-01-06",
  "DC2:not_in_misa:", "DC9:not_in_plan:",
].sort());

// A driver with no MISA code yet (a new hire, "F - P - DCBU …") is planned under
// driver:<uuid>: never in the MISA file (it failed the whole month), named instead,
// and reported once as no_code rather than "Không có ca trong MISA".
const nb = { ...plan("driver:fe089052-5f1d-49cb-b16b-d76f80d24f60", monSat("07:00", "20:00"), "2026-12-15", null, 7), full_name: "Nguyễn Quý Bình" };
assert.equal(hasMisaCode(nb.employee_code), false);
assert.equal(hasMisaCode("DC101676"), true);
const exNb = misaExportRows([a1, nb], "2027-01-01", "2027-01-31", hol);
assert.deepEqual(exNb.rows.map((r) => r.code), ["DC1"]);
assert.deepEqual(exNb.noCode, ["Nguyễn Quý Bình"]);
assert.deepEqual(comparePlan([nb], [], hol, "2027-01-01", "2027-01-06", new Set()).map((x) => x.kind), ["no_code"]);

// Detecting the code: a no-code FT driver whose name matches exactly one MISA
// person no driver holds gets that code; namesakes are left to a person.
const drv = (id: string, name: string, code = `driver:${id}`, active = true) => ({ driver_id: id, name, employee_code: code, active });
const roster = [drv("b", "F - P - DCBU Nguyễn Quý Bình"), drv("y", "F - P - DC101676 Y Quý", "DC101676"),
  drv("p", "P - P - PTBU Nguyễn Quý Bình"), drv("h", "F - P - DCBU Lê Văn Hùng"), drv("t", "F - P - DCBU Trần An")];
const seen = [{ employee_code: "DC102300", full_name: "Nguyen Quy Binh" }, { employee_code: "DC101676", full_name: "Y Quý" },
  { employee_code: "DC102301", full_name: "Lê Văn Hùng" }, { employee_code: "DC102302", full_name: "Lê văn hùng" }];
const mm = matchMisaCodes(roster, seen);
assert.deepEqual(mm.links, [{ driver_id: "b", name: "Nguyễn Quý Bình", code: "DC102300" }]); // PT twin never; held code never
assert.deepEqual(mm.ambiguous, [{ driver_id: "h", name: "Lê Văn Hùng", candidates: ["DC102301", "DC102302"] }]);
assert.equal(matchMisaCodes([drv("b", "F - P - DCBU Nguyễn Quý Bình", undefined, false)], seen).links.length, 0); // inactive
assert.equal(matchMisaCodes([drv("b", "F - P - DCBU Nguyễn Quý Bình"), drv("c", "F - C - DCBU Nguyễn Quý Bình")], seen).links.length, 0); // two asking

// Giao ca: Y Quý's plan ended 14/12, recorded that day. MISA still holds his
// pushed January → the check reports it, and January's file CLEARS him (a blank
// row) while he is still an active driver. Someone who left is not sent.
const yq = { ...plan("DC101676", monSat("07:00", "20:00"), "2026-12-01", "2026-12-14", 8), updated_at: "2026-12-14T09:13:15Z" };
const cl = clearedCodes([yq], "2027-01-01", new Set(["DC101676"]));
assert.deepEqual([...cl], ["DC101676"]);
assert.equal(clearedCodes([yq], "2027-01-01", new Set()).size, 0);       // not active any more
assert.equal(clearedCodes([yq], "2027-08-01", new Set(["DC101676"])).size, 0); // > 7 months on: nothing of ours left there
const exYq = misaExportRows([yq], "2027-01-01", "2027-01-31", hol, cl);
assert.equal(exYq.rows.length, 1);
assert.ok(exYq.rows[0].cleared && exYq.rows[0].cells.every((c) => c === ""));
assert.equal(misaExportRows([yq], "2027-01-01", "2027-01-31", hol).rows.length, 0); // without `clear`: as before
// Giao ca straight to MISA: just the two people, from the handoff date — the
// replaced one blank (cleared), the receiver left out while he has no code.
const tgt = misaExportRows([a1, yq, nb], "2026-12-15", "2026-12-31", hol, new Set(["DC101676", nb.employee_code]), new Set(["DC101676", nb.employee_code]));
assert.equal(tgt.dates[0], "2026-12-15");
assert.deepEqual(tgt.rows.map((r) => r.code), ["DC101676"]);
assert.ok(tgt.rows[0].cells.every((c) => c === ""));
assert.deepEqual(tgt.noCode, ["Nguyễn Quý Bình"]);
const fYq = comparePlan([yq], [m("DC101676", "2026-12-15", "working", "07:00", "20:00"), m("DC101676", "2026-12-12", "working", "07:00", "20:00")],
  hol, "2026-12-12", "2026-12-15", new Set(["DC101676"]));
assert.deepEqual(fYq.map((x) => `${x.kind}:${x.date}`), ["extra:2026-12-15"]);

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

// A difference reads as one sentence naming both sides.
const { byKind, dayLabel, findingSteps, findingText } = await import("../src/lib/ft-plan-text");
assert.equal(dayLabel("2027-01-03"), "Chủ nhật 03/01/2027");
assert.equal(dayLabel("2027-01-04"), "Thứ Hai 04/01/2027");
const day = { date: "2027-01-03", plan: "06:00–15:00", misa: "13:32–15:30" };
assert.equal(findingText({ ...day, kind: "extra", plan: "Nghỉ" }), "Chủ nhật 03/01/2027: MISA có ca 13:32–15:30, nhưng Ca làm từ Fleet không có ca ngày này.");
assert.equal(findingText({ ...day, kind: "missing", misa: "Nghỉ" }), "Chủ nhật 03/01/2027: Ca làm từ Fleet là 06:00–15:00, nhưng MISA không có ca.");
assert.equal(findingText({ ...day, kind: "hours" }), "Chủ nhật 03/01/2027: Sai giờ. Ca trong MISA là 13:32–15:30, Ca làm từ Fleet là 06:00–15:00.");
// Every kind says what to do; days of one kind share the steps.
for (const kind of ["missing", "extra", "hours", "not_in_plan", "not_in_misa", "no_code"] as const) {
  assert.ok(findingSteps(kind).length, kind);
  assert.doesNotMatch(findingText({ kind, date: null, plan: "", misa: "" }), /undefined|null/);
}
assert.deepEqual(byKind([{ kind: "extra" as const, n: 1 }, { kind: "hours" as const, n: 2 }, { kind: "extra" as const, n: 3 }]).map((g) => g.items.map((x) => x.n)), [[1, 3], [2]]);

console.log("ft-plan: all assertions passed");
