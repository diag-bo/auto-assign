/** checkDayWindows — Bảng ca's day editor and the holiday sign-up refuse the same things.
 *   npx tsx scripts/shift-day.test.mts */
import { checkDayWindows, checkHolidayShifts, shiftNamesIn, windowsFromShifts } from "../src/lib/shift-day";
let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${name}`); if (!ok) failed++; };
const w = (start: string, end: string) => ({ start, end });
check("one shift", checkDayWindows([w("07:00", "12:00")]) === null);
check("split day", checkDayWindows([w("07:00", "11:00"), w("15:00", "20:00")]) === null);
check("day off only when allowed", checkDayWindows([]) !== null && checkDayWindows([], true) === null);
check("end before start refused", checkDayWindows([w("12:00", "07:00")]) !== null);
check("Ca 2 overlapping Ca 1 refused", checkDayWindows([w("07:00", "12:00"), w("11:00", "15:00")]) !== null);
check("Ca 2 starting at Ca 1's end refused (no break)", checkDayWindows([w("07:00", "12:00"), w("12:00", "15:00")]) !== null);
check("three shifts refused", checkDayWindows([w("06:00", "07:00"), w("08:00", "09:00"), w("10:00", "11:00")]) !== null);
check("bad time refused", checkDayWindows([w("7:00", "12:00")]) !== null && checkDayWindows([w("24:00", "25:00")]) !== null);
check("not an array refused", checkDayWindows({ start: "07:00", end: "12:00" }) !== null);

// Holiday shifts (Lương → Ngày lễ) and a driver's picks among them.
const hs = (name: string, start: string, end: string) => ({ name, start, end });
const offer = [hs("Sáng", "06:00", "12:00"), hs("Chiều", "12:00", "18:00"), hs("Tối", "18:00", "22:00"), hs("Trưa", "10:00", "14:00")];
check("holiday shifts: valid list", checkHolidayShifts(offer) === null && checkHolidayShifts([]) === null);
check("holiday shifts: off the half hour refused", checkHolidayShifts([hs("A", "06:15", "12:00")]) !== null);
check("holiday shifts: duplicate name refused (any case)", checkHolidayShifts([hs("Sáng", "06:00", "12:00"), hs("sáng ", "13:00", "14:00")]) !== null);
check("holiday shifts: blank name refused", checkHolidayShifts([hs(" ", "06:00", "12:00")]) !== null);
check("holiday shifts: end before start refused", checkHolidayShifts([hs("A", "12:00", "06:00")]) !== null);
const pick = (names: unknown) => { const r = windowsFromShifts(offer, names); return "error" in r ? r.error : JSON.stringify(r.windows); };
check("pick one shift", pick(["Sáng"]) === JSON.stringify([w("06:00", "12:00")]));
check("back-to-back shifts merge", pick(["Chiều", "Sáng"]) === JSON.stringify([w("06:00", "18:00")]));
check("overlapping shifts merge", pick(["Sáng", "Trưa"]) === JSON.stringify([w("06:00", "14:00")]));
check("two apart = split day", pick(["Sáng", "Tối"]) === JSON.stringify([w("06:00", "12:00"), w("18:00", "22:00")]));
check("unknown shift refused", !pick(["Đêm"]).startsWith("["));
check("nothing picked refused", !pick([]).startsWith("["));
const three = windowsFromShifts([hs("A", "06:00", "07:00"), hs("B", "08:00", "09:00"), hs("C", "10:00", "11:00")], ["A", "B", "C"]);
check("three separate stretches refused", "error" in three);
check("label a sign-up by the shifts it covers", shiftNamesIn(offer, [w("06:00", "18:00")]).join(",") === "Sáng,Chiều,Trưa");
check("old free-hours sign-up gets no false label", shiftNamesIn(offer, [w("08:00", "14:00")]).join(",") === "Trưa");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nAll shift-day checks passed.");
