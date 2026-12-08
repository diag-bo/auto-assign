/** checkDayWindows — Bảng ca's day editor and the holiday sign-up refuse the same things.
 *   npx tsx scripts/shift-day.test.mts */
import { checkDayWindows } from "../src/lib/shift-day";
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
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nAll shift-day checks passed.");
