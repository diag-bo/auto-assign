/**
 * Jobs waiting before the day starts go out at its start (lib/early-dispatch.ts).
 *
 * Case: job 34566715, booked in Labcenter 2026-12-13 08:52 for 2026-12-14 08:00–08:30
 * at Uyên Uyên (Tân Uyên, 18.4 km straight from D014). Parked until 07:00, sent 07:04,
 * the driver (on shift from 06:00) arrived 08:42.
 *
 *   npx tsx scripts/early-dispatch.test.mts
 */
import { earlyPlan, earlyPickupMin, isBookedAhead, fmtClock, weekdayKey, DAY_START_MIN } from "../src/lib/early-dispatch";
import type { Job } from "../src/lib/types";

let failures = 0;
function ok(label: string, cond: boolean) {
  console.log(`  ${cond ? "ok  " : "FAIL"}   ${label}`);
  if (!cond) failures++;
}

const TODAY = "2026-12-14"; // Monday
const job = (o: Partial<Job> & { from?: string; to?: string }): Job => ({
  job_id: 1,
  job_status_id: 2,
  create_ts: "2026-12-13 08:52:11",
  scheduled_delivery_ts: "2026-12-14 00:00:00",
  labels: [],
  stops: [
    { stop_id: 11, stop_type_id: 1, customer_id: "c", delivery_windows: o.from ? [{ time_from: `${o.from}:00+07:00`, time_to: `${o.to ?? o.from}:00+07:00` }] : [] },
    { stop_id: 12, stop_type_id: 2, customer_id: "d", delivery_windows: [] },
  ],
  ...o,
} as Job);
const at = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const uyen = { nearestPscKm: 18.4, hours: null };

console.log("booked ahead");
ok("yesterday's booking for today", isBookedAhead(job({}), TODAY));
ok("booked today is not", !isBookedAhead(job({ create_ts: "2026-12-14 05:10:00" }), TODAY));
ok("for tomorrow is not", !isBookedAhead(job({ scheduled_delivery_ts: "2026-12-15 00:00:00" }), TODAY));
ok("sample-pickup booking label still counts", isBookedAhead(job({ labels: ["🩸 Booking - Lấy mẫu"] }), TODAY));
ok("any other label is another flow's", !isBookedAhead(job({ labels: ["📅 Lịch cố định"] }), TODAY));

console.log("pickup time");
const t = earlyPickupMin(uyen, TODAY)!;
ok(`Uyên Uyên: 05:00 + ride from D014 → ${fmtClock(t)} (05:55–06:05)`, t >= at("05:55") && t <= at("06:05"));
ok("never before opening", earlyPickupMin({ nearestPscKm: 1, hours: { "1": { open: "08:00", close: "17:00" } } }, TODAY) === at("08:00"));
ok("opening only on another day is ignored", earlyPickupMin({ nearestPscKm: 1, hours: { "2": { open: "09:00" } } }, TODAY)! < at("06:00"));
ok("closed today → unchanged", earlyPickupMin({ nearestPscKm: 1, hours: { "1": { closed: true } } }, TODAY) === null);
ok("nothing known → unchanged", earlyPickupMin({ nearestPscKm: null, hours: null }, TODAY) === null);
const t6 = earlyPickupMin(uyen, TODAY, at("06:00"))!;
ok(`first shift 06:00 → ride counted from 06:00: ${fmtClock(t6)}`, t6 === t + 60);
ok("a shift from before the day start changes nothing", earlyPickupMin(uyen, TODAY, at("04:30")) === t);
ok("a rolled job counts its ride from 05:30", earlyPickupMin(uyen, TODAY, null, at("05:30")) === t + 30);
ok("ride unknown, opening unknown: not before the first shift", earlyPickupMin({ nearestPscKm: null, hours: { "1": { open: "05:00" } } }, TODAY, at("07:00")) === at("07:00"));
const p6 = earlyPlan(job({ from: "08:00", to: "08:30" }), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: uyen, dutyFromMin: at("06:00") });
ok("plan with a 06:00 shift: window + rule at shift start + ride", p6.window?.from === t6 && p6.ruleAtMin === t6);
ok("Monday is key 1, Sunday 7", weekdayKey(TODAY) === "1" && weekdayKey("2026-12-13") === "7");

console.log("plans");
const p = earlyPlan(job({ from: "08:00", to: "08:30" }), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: uyen });
ok("34566715 at 05:30: sent now", p.sendNow);
ok("window moved to the ride time, same length", p.window?.from === t && p.window?.to === t + 30);
ok("rule chosen at the new pickup time", p.ruleAtMin === t);
const again = earlyPlan(job({ from: fmtClock(t), to: fmtClock(t + 30) }), { today: TODAY, nowMin: DAY_START_MIN + 3, rolled: false, facts: uyen });
ok("next cycle: nothing to rewrite, same rule time", !again.window && again.ruleAtMin === t);
const afternoon = earlyPlan(job({ from: "15:00", to: "15:30" }), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: uyen });
ok("an afternoon slot booked ahead is kept and parked as usual", !afternoon.sendNow && !afternoon.window && afternoon.ruleAtMin == null);
const heng = earlyPlan(job({ from: "10:00", to: "10:30" }), { today: TODAY, nowMin: at("09:01"), rolled: false, facts: uyen });
ok("a 'Hẹn giờ' job released an hour before keeps its time", !heng.window && !heng.sendNow);
const noWin = earlyPlan(job({}), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: uyen });
ok("no pickup time: one is given", noWin.sendNow && noWin.window?.from === t);
const unknown = earlyPlan(job({ from: "08:00", to: "08:30" }), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: null });
ok("facts unknown: sent now, time kept", unknown.sendNow && !unknown.window && unknown.ruleAtMin === at("08:00"));
const today = earlyPlan(job({ from: "08:00", create_ts: "2026-12-14 05:00:00" }), { today: TODAY, nowMin: DAY_START_MIN, rolled: false, facts: uyen });
ok("a same-day booking is untouched", !today.sendNow && !today.window && today.ruleAtMin == null);

console.log("rolled");
const rolled = (from: string, nowMin: number) => earlyPlan(
  job({ from, create_ts: "2026-12-12 23:10:00", scheduled_delivery_ts: "2026-12-14 05:32:10" }),
  { today: TODAY, nowMin, rolled: true, facts: uyen });
const r23 = rolled("23:00", at("05:30"));
ok("yesterday 23:00 → sent at the 05:30 pass, ride counted from 05:30", r23.sendNow && r23.window?.from === t + 30 && r23.ruleAtMin === t + 30);
const r14 = earlyPlan(job({ from: "14:00", create_ts: "2026-12-13 10:00:00", scheduled_delivery_ts: "2026-12-14 05:32:10" }),
  { today: TODAY, nowMin: DAY_START_MIN, rolled: true, facts: null });
ok("yesterday 14:00, facts unknown → sent now, rule on duty now", r14.sendNow && !r14.window && r14.ruleAtMin == null);
const r6 = rolled("06:00", at("05:30"));
ok("already due → sent now, not re-timed", r6.sendNow && !r6.window);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
