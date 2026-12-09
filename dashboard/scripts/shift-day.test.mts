/** checkDayWindows — Bảng ca's day editor and the holiday sign-up refuse the same things.
 *   npx tsx scripts/shift-day.test.mts */
import { checkDayWindows, checkHolidayShifts, cleanWindows, shiftKey, windowsFromShifts } from "../src/lib/shift-day";
let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${name}`); if (!ok) failed++; };
const w = (start: string, end: string) => ({ start, end });
check("one shift", checkDayWindows([w("07:00", "12:00")]) === null);
check("split day", checkDayWindows([w("07:00", "11:00"), w("15:00", "20:00")]) === null);
check("day off only when allowed", checkDayWindows([]) !== null && checkDayWindows([], true) === null);
check("end before start refused", checkDayWindows([w("12:00", "07:00")]) !== null);
check("Ca 2 overlapping Ca 1 refused", checkDayWindows([w("07:00", "12:00"), w("11:00", "15:00")]) !== null);
check("Ca 2 starting at Ca 1's end allowed (back-to-back)", checkDayWindows([w("07:00", "14:00"), w("14:00", "20:00")]) === null);
check("back-to-back joined when stored", JSON.stringify(cleanWindows([w("07:00", "14:00"), w("14:00", "20:00")])) === JSON.stringify([w("07:00", "20:00")]));
check("a real break kept as two shifts", cleanWindows([w("07:00", "11:00"), w("15:00", "20:00")]).length === 2);
check("three shifts refused", checkDayWindows([w("06:00", "07:00"), w("08:00", "09:00"), w("10:00", "11:00")]) !== null);
check("bad time refused", checkDayWindows([w("7:00", "12:00")]) !== null && checkDayWindows([w("24:00", "25:00")]) !== null);
check("not an array refused", checkDayWindows({ start: "07:00", end: "12:00" }) !== null);

// Holiday shifts (Lương → Ngày lễ): one per site, overlapping freely.
const hs = (name: string, start: string, end: string) => ({ name, start, end });
const offer = [hs("Q1", "07:00", "15:00"), hs("D003", "07:00", "12:00"), hs("PK Thủ Đức", "08:00", "12:00"),
  hs("D003", "12:00", "17:00"), hs("Q7", "18:00", "22:00")];
check("holiday shifts: overlapping sites are a valid list", checkHolidayShifts(offer) === null && checkHolidayShifts([]) === null);
check("holiday shifts: 150 shifts allowed", checkHolidayShifts(Array.from({ length: 150 }, (_, i) => hs(`Điểm ${i}`, "07:00", "12:00"))) === null);
check("holiday shifts: same site, other hours allowed", checkHolidayShifts([hs("D003", "07:00", "12:00"), hs("D003", "12:00", "17:00")]) === null);
check("holiday shifts: exact duplicate refused (any case)", checkHolidayShifts([hs("Q1", "07:00", "15:00"), hs("q1 ", "07:00", "15:00")]) !== null);
check("holiday shifts: off the half hour refused", checkHolidayShifts([hs("A", "06:15", "12:00")]) !== null);
check("holiday shifts: blank name refused", checkHolidayShifts([hs(" ", "06:00", "12:00")]) !== null);
check("holiday shifts: end before start refused", checkHolidayShifts([hs("A", "12:00", "06:00")]) !== null);
const key = (name: string, start: string, end: string) => shiftKey(hs(name, start, end));
const pick = (keys: unknown) => { const r = windowsFromShifts(offer, keys); return "error" in r ? `ERR ${r.error}` : JSON.stringify(r.windows); };
check("pick one site", pick([key("Q1", "07:00", "15:00")]) === JSON.stringify([w("07:00", "15:00")]));
check("two sites at the same time refused", pick([key("Q1", "07:00", "15:00"), key("D003", "07:00", "12:00")]).startsWith("ERR"));
check("partly overlapping sites refused", pick([key("D003", "07:00", "12:00"), key("PK Thủ Đức", "08:00", "12:00")]).startsWith("ERR"));
check("back-to-back shifts join", pick([key("D003", "12:00", "17:00"), key("D003", "07:00", "12:00")]) === JSON.stringify([w("07:00", "17:00")]));
check("a gap = split day", pick([key("PK Thủ Đức", "08:00", "12:00"), key("Q7", "18:00", "22:00")]) === JSON.stringify([w("08:00", "12:00"), w("18:00", "22:00")]));
check("unknown shift refused", pick([key("Q9", "07:00", "12:00")]).startsWith("ERR"));
check("nothing picked refused", pick([]).startsWith("ERR"));
const three = windowsFromShifts([hs("A", "06:00", "07:00"), hs("B", "08:00", "09:00"), hs("C", "10:00", "11:00")],
  [key("A", "06:00", "07:00"), key("B", "08:00", "09:00"), key("C", "10:00", "11:00")]);
check("three separate stretches refused", "error" in three);
const named = windowsFromShifts(offer, [key("Q7", "18:00", "22:00"), key("PK Thủ Đức", "08:00", "12:00")]);
check("sign-up keeps the picked sites, in time order", "shifts" in named && named.shifts.map((s) => s.name).join(",") === "PK Thủ Đức,Q7");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nAll shift-day checks passed.");
