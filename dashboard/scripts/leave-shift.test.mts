/**
 * Leave panel: the time on a row is the driver's shift on Bảng ca.
 *   npx tsx scripts/leave-shift.test.mts
 */
import assert from "node:assert/strict";
import { leaveShiftTexts, loadLeaveShifts, type ShiftLine } from "../src/lib/leave-shift";

const D = "2026-12-31", SUN = "2027-01-03";
const row = (driver_id: string, start: string | null, end: string | null, source = "MISA", shift_date = D): ShiftLine =>
  ({ driver_id, shift_date, start_time: start, end_time: end, source });
const sun = (driver_id: string, shift: string | null, area = "Phòng khám Q12") => ({ driver_id, work_date: SUN, area, shift });

const t = leaveShiftTexts([
  row("long", "06:30", "15:30"), row("nhan", "17:30:00", "21:00:00", "PT"),
  row("split", "13:30", "20:30", "PT"), row("split", "08:00", "11:30", "PT"),
  row("blank", null, null),
  row("paid", "17:00", "20:00", "PT"), row("paid", "18:00", "21:00", "payroll"),
], []);
assert.equal(t.get(`long|${D}`), "06:30–15:30");
assert.equal(t.get(`nhan|${D}`), "17:30–21:00");
assert.equal(t.get(`split|${D}`), "08:00–11:30, 13:30–20:30");
assert.equal(t.has(`blank|${D}`), false);
assert.equal(t.get(`paid|${D}`), "18:00–21:00"); // payroll's file outranks the PT pattern

// Sunday: the roster gives the hours, unless MISA schedules the day itself.
const s = leaveShiftTexts([row("misa", "06:00", "15:00", "MISA", SUN)], [
  sun("roster", "8:00 - 12:00"), sun("misa", "15:00 - 20:00"),
  sun("weekday", "06:00 - 15:00", "BO Runner (Thứ 2 tới 7)"), sun("typed", "sáng"),
]);
assert.equal(s.get(`roster|${SUN}`), "08:00–12:00");
assert.equal(s.get(`misa|${SUN}`), "06:00–15:00");
assert.equal(s.has(`weekday|${SUN}`), false);
assert.equal(s.has(`typed|${SUN}`), false);

// Nobody on leave asks the database nothing.
assert.equal((await loadLeaveShifts([], [D]))?.size, 0);

console.log("leave-shift: ok");
