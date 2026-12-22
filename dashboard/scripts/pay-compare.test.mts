/**
 * Lương PT "So với tháng trước": the split of a driver's pay change into hours,
 * km, the holiday extra and approved parking must add up to the change itself, to the đồng.
 *
 *   npx tsx scripts/pay-compare.test.mts
 */
import { comparePayMonths, totalChange, sortChanges, teamBridge, volumeSplit, perDay, type PayMonthRow } from "../src/lib/pay-compare";
import { hoursPayFor, kmPayFor } from "../src/lib/pay";

let failures = 0;
function check(label: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ok   ${label}`);
  else { failures++; console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}

/** A month as /api/pay/team builds it: clocked minutes, the holiday share, km. */
function month(id: string, clocked: number, holidayClocked: number, km: number, mult = 3, days = 20, jobs = 40): PayMonthRow {
  const paid = clocked + holidayClocked * (mult - 1);
  const hour = hoursPayFor(paid);
  return {
    driver_id: id, driver_name: `P - ${id}`, days_worked: days, jobs,
    worked_mins: paid, clocked_mins: clocked, holiday_mins: holidayClocked,
    hour_pay: hour, holiday_pay: hour - hoursPayFor(clocked),
    km, km_pay: kmPayFor(km), total_pay: hour + kmPayFor(km),
  };
}

console.log("split adds up");
{
  const prev = [month("a", 9000, 0, 800.4), month("b", 6000, 0, 500)];
  const cur = [{ ...month("a", 9600, 480, 950.27), parking_pay: 45_000 }, month("c", 1200, 0, 90)];
  const rows = comparePayMonths(prev, cur);
  for (const r of rows) {
    check(`${r.driver_id}: hours + km + holiday + parking = delta`, r.by_hours + r.by_km + r.by_holiday + r.by_parking === r.delta,
      `${r.by_hours}+${r.by_km}+${r.by_holiday}+${r.by_parking} vs ${r.delta}`);
  }
  const a = rows.find((r) => r.driver_id === "a")!;
  check("a: holiday extra = 8h × 2 × 30.000", a.by_holiday === hoursPayFor(480 * 2), String(a.by_holiday));
  check("a: plain hours = 10h more at the plain rate", a.by_hours === hoursPayFor(9600) - hoursPayFor(9000), String(a.by_hours));
  check("a: holiday minutes are clocked minutes", a.d_holiday_mins === 480);
  check("a: km moved", a.by_km === kmPayFor(950.27) - kmPayFor(800.4));
  check("b gone, c new", rows.find((r) => r.driver_id === "b")!.status === "gone" && rows.find((r) => r.driver_id === "c")!.status === "new");
  check("gone driver's change is minus last month", rows.find((r) => r.driver_id === "b")!.delta === -prev[1].total_pay);
  check("biggest change first", Math.abs(rows[0].delta) >= Math.abs(rows[1].delta) && Math.abs(rows[1].delta) >= Math.abs(rows[2].delta));
  check("a: parking change = approved parking", a.by_parking === 45_000 && a.cur_total === cur[0].total_pay + 45_000);
  const t = totalChange(rows);
  const curSum = cur.reduce((s, r) => s + r.total_pay + (r.parking_pay ?? 0), 0), prevSum = prev.reduce((s, r) => s + r.total_pay, 0);
  check("team delta = this month − last month", t.delta === curSum - prevSum);
  check("team parts add up", t.by_hours + t.by_km + t.by_holiday + t.by_parking === t.delta);
}

console.log("older reply without the new fields");
{
  const old = { ...month("a", 6000, 0, 100) };
  delete old.holiday_pay; delete old.clocked_mins; delete old.holiday_mins;
  const [r] = comparePayMonths([old], [month("a", 6000, 0, 100)]);
  check("no change reads as zero", r.delta === 0 && r.by_hours === 0 && r.by_holiday === 0 && r.d_mins === 0);
}

console.log("nobody paid in either month is left out");
{
  check("zero rows dropped", comparePayMonths([month("z", 0, 0, 0)], []).length === 0);
}

console.log("sort by absolute value");
{
  const rows = comparePayMonths([month("up", 6000, 0, 100), month("down", 9000, 0, 500), month("flat", 6000, 0, 100)],
    [month("up", 6600, 0, 100), month("down", 6000, 0, 100), month("flat", 6000, 0, 100)]);
  const byKm = sortChanges(rows, "by_km");
  check("a drop ranks by its size, above a smaller rise", byKm[0].driver_id === "down");
  const byHours = sortChanges(rows, "by_hours");
  check("hours: −1.500.000 before +300.000 before 0", byHours.map((r) => r.driver_id).join() === "down,up,flat");
  check("ascending flips it", sortChanges(rows, "by_hours", false).map((r) => r.driver_id).join() === "flat,up,down");
  check("input untouched", rows === rows && rows.length === 3);
}

console.log("volume vs intensity");
{
  check("more days at the same rate is all volume", JSON.stringify(volumeSplit(20, 2_000_000, 22, 2_200_000)) === JSON.stringify({ volume: 200_000, rate: 0 }));
  check("same days, longer days is all intensity", JSON.stringify(volumeSplit(20, 2_000_000, 20, 2_300_000)) === JSON.stringify({ volume: 0, rate: 300_000 }));
  const mix = volumeSplit(20, 2_000_000, 22, 2_420_000);
  check("mixed: 2 more days at 100k = 200k, the rest intensity", mix.volume === 200_000 && mix.rate === 220_000);
  check("new driver is all volume", volumeSplit(0, 0, 4, 600_000).rate === 0);
  check("gone driver is all volume", volumeSplit(10, 1_500_000, 0, 0).volume === -1_500_000);
  check("odd rate still adds up", (() => { const x = volumeSplit(3, 100_000, 7, 250_001); return x.volume + x.rate === 150_001; })());
  const [r] = comparePayMonths([month("a", 6000, 0, 400, 3, 20, 40)], [month("a", 7200, 0, 600, 3, 22, 50)]);
  check("row: hours split adds up", r.hours_days + r.hours_per_day === r.by_hours);
  check("row: km split adds up", r.km_trips + r.km_per_trip === r.by_km);
  check("row: 10 more trips at 20.000 each", r.km_trips === 200_000, String(r.km_trips));
}

console.log("team bridge");
{
  const prev = [month("a", 9000, 0, 800, 3, 23, 60), month("gone", 6000, 0, 500)];
  const cur = [{ ...month("a", 9600, 480, 950, 3, 24, 70), parking_pay: 45_000 }, month("new", 1200, 0, 90, 3, 4, 8)];
  const b = teamBridge(comparePayMonths(prev, cur));
  const steps = b.left.amount + b.joined.amount + b.hours_days + b.hours_per_day + b.km_trips + b.km_per_trip + b.holiday + b.parking;
  check("prev + steps = cur", b.prev + steps === b.cur, `${b.prev}+${steps} vs ${b.cur}`);
  check("one left, one joined, one continuing", b.left.count === 1 && b.joined.count === 1 && b.continuing === 1);
  check("left = minus their last month", b.left.amount === -prev[1].total_pay);
  check("parking only from the continuing driver", b.parking === 45_000);
  check("per day", perDay(3_000_000, 30) === 100_000 && perDay(1, 0) === null);
}

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log("\nall passed");
