// Leave drawn over a day off is not a shift; overtime there is. Shapes read from MISA 2026-12-30.
// Run: node scripts/leave-only-day.test.mjs (no network).
import assert from "node:assert/strict";
import { parseShifts } from "../lib/parse.mjs";

const app = (type) => ({ ApplicationID: 1, ApplicationType: type, DisplayFromTime: "06:30", DisplayToTime: "15:30" });
const real = (...apps) => ({ WorkingShiftID: 14420, WorkingShiftCode: "06301530", StartTime: "06:30", EndTime: "15:30", Applications: apps });
const blank = (...apps) => ({ WorkingShiftID: 0, WorkingShiftCode: "", StartTime: "06:30", EndTime: "15:30", Applications: apps });
const day = (...shifts) => ({ Holiday: null, WorkingShifts: shifts });

const leave = [{
  EmployeeCode: "DC1", FullName: "A", FromDate: "2027-01-01T06:30:00.000+07:00", ToDate: "2027-01-04T15:30:00.000+07:00",
  AttendanceData: JSON.stringify([{ Date: "2027-01-02T00:00:00.000+07:00", NumberOfDay: 1 }, { Date: "2027-01-04T00:00:00.000+07:00", NumberOfDay: 1 }]),
}];
const { records, gaps } = parseShifts([{
  EmployeeCode: "DC1", FullName: "A",
  "2027_1_1": { Holiday: { HolidayTypeName: "Tết dương lịch" }, WorkingShifts: [blank(app("Attendance"))] },
  "2027_1_2": day(real(app("Attendance"))),
  "2027_1_3": day(blank(app("Attendance"))),
  "2027_1_4": day(real(app("Attendance"))),
  "2027_1_10": day(blank(app("OverTime"))),
  "2027_1_11": day(blank(app("Attendance")), real()),
  "2027_1_12": day(blank()),
}], {}, leave);
const on = (d) => records.filter((r) => r.shift_date === d).map((r) => `${r.slot} ${r.day_type} ${r.start_time ?? ""}`.trim());

assert.deepEqual(on("2027-01-01"), ["1 holiday"]);
assert.deepEqual(on("2027-01-02"), ["1 working 06:30"], "a leave day keeps its real shift");
assert.deepEqual(on("2027-01-03"), ["1 off"], "leave over a day off is still a day off");
assert.deepEqual(on("2027-01-10"), ["1 working 06:30"], "overtime on a day off is work");
assert.deepEqual(on("2027-01-11"), ["1 working 06:30"], "the real shift keeps slot 1");
assert.deepEqual(on("2027-01-12"), ["1 working 06:30"], "nothing says it is leave: kept");
assert.deepEqual(gaps, [], "a day off is no leave gap");
console.log("leave-only-day: ok");
