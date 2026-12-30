/**
 * "Giao Nhận Mẫu hôm nay" on /qr (lib/psc-roster.ts): who the config gives a PSC
 * today, their leave and cover, one line per person.
 *
 *   npx tsx scripts/psc-roster.test.mts
 */
import assert from "node:assert/strict";
import { pscDriverIds, pscRoster } from "../src/lib/psc-roster";
import { personShiftTexts } from "../src/lib/leave-shift";
import { atMinute } from "../src/lib/psc-roster-clock";
import type { Mapping } from "../src/lib/types";
import type { LeaveEntry } from "../src/lib/leave-config";

const PSC = "psc-d006";
const U = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const t = (s: string) => { const [h, m] = s.split(":").map(Number); return { hours: h, minutes: m }; };
const rule = (o: Partial<Mapping> & { customer_id: string }, from?: string, to?: string): Mapping => ({
  driver_id: "", smart_driver_id: [], dropoff_id: "", first_name_last_name: "", bot_token: "", chat_id: "",
  alt_drop_off_id: "", shift_start: from ? t(from) : null, shift_end: to ? t(to) : null, ...o,
});
const names = new Map([
  [U(1), "F - C - DC100001 Nguyễn Văn An"],
  [U(2), "P - C - PT100001 Nguyễn Văn An"],
  [U(3), "F - C - DC100003 Trần Bình"],
  [U(4), "F - C - DC100004 Lê Cường"],
  [U(5), "F - C - DC100005 Nguyễn Văn An"], // a namesake FT — must NOT merge
  [U(6), "F - C - DC100006 Phạm Dũng"],
]);
const leave = (o: Partial<LeaveEntry> & { driver_id: string }): LeaveEntry => ({
  driver_name: names.get(o.driver_id) ?? "", loai_nghi: "Nghỉ nguyên buổi", leave_from: "2026-12-19", leave_to: null,
  gio_bat_dau: null, gio_ket_thuc: null, subs: [], ...o,
});

const rules = [
  rule({ customer_id: PSC, driver_id: U(1) }, "07:00", "15:00"),          // An FT runs the PSC
  rule({ customer_id: PSC, driver_id: U(2) }, "15:00", "20:00"),          // An PT runs it later
  rule({ customer_id: PSC, driver_id: U(3) }, "06:00", "12:00"),
  rule({ customer_id: PSC, smart_driver_id: [U(4), U(3)] }, "12:00", "18:00"),
  rule({ customer_id: "client-a", driver_id: U(6), dropoff_id: PSC }, "06:00", "18:00"), // only brings samples here
  rule({ customer_id: "client-b", driver_id: U(4), dropoff_id: PSC }, "04:00", "06:00"), // same, by a driver who also picks up here
];
const base = { rules, names, pscId: PSC, date: "2026-12-19", validId: (id: string) => id.length === 36 };

// 1. Who is here: only drivers who pick up AT the PSC, not those who bring samples to it.
{
  const people = pscRoster({ ...base, leave: [], nowMin: 10 * 60 });
  const ids = people.flatMap((p) => p.accounts.map((a) => a.driver_id)).sort();
  assert.deepEqual(ids, [U(1), U(2), U(3), U(4)].sort());
  // FT + PT of one name merge, FT first.
  const pair = people.find((p) => p.name === "Nguyễn Văn An")!;
  assert.deepEqual(pair.accounts.map((a) => a.employment), ["FT", "PT"]);
  assert.deepEqual(pair.accounts[1].segments, [{ text: "15:00–20:00", fixed: true }]);
  // Bình: fixed 06–12 then pool 12–18, in clock order.
  const binh = people.find((p) => p.name === "Trần Bình")!;
  assert.deepEqual(binh.accounts[0].segments, [{ text: "06:00–12:00", fixed: true }, { text: "12:00–18:00", fixed: false }]);
  // Cường's drop-off hours here (04–06) are not listed, only his pickup hours.
  assert.deepEqual(people.find((p) => p.name === "Lê Cường")!.hours, ["12:00–18:00"]);
  // Pool-only Cường is not on shift at 10:00.
  assert.equal(people.find((p) => p.name === "Lê Cường")!.state, "off_shift");
  assert.equal(pair.state, "on");
  // On shift first.
  assert.equal(people[0].state, "on");
}

// 1b. A second FT of the same name: which FT is the twin is unknowable, so nothing merges.
{
  const people = pscRoster({ ...base, rules: [...rules, rule({ customer_id: PSC, driver_id: U(5) }, "13:00", "17:00")], leave: [], nowMin: 600 });
  assert.equal(people.filter((p) => p.name === "Nguyễn Văn An").length, 3);
}

// 2. Leave + cover: An FT off all day with a sub → covered; the PT twin still works later.
{
  const people = pscRoster({ ...base, nowMin: 10 * 60, leave: [
    leave({ driver_id: U(1), subs: [{ id: U(6), name: names.get(U(6))!, from: null, to: null }] }),
    leave({ driver_id: U(3), loai_nghi: "Nghỉ nửa buổi", gio_bat_dau: "13:00", gio_ket_thuc: "17:00" }),
  ] });
  const pair = people.find((p) => p.accounts.length === 2)!;
  assert.equal(pair.state, "away_covered");
  assert.deepEqual(pair.accounts[0].leave, [{ kind: "Nghỉ nguyên buổi", window: null, subs: [{ name: "Phạm Dũng", window: null }], now: true }]);
  assert.deepEqual(pair.accounts[1].leave, []);
  // Bình's afternoon leave is not now at 10:00: still on.
  const binh = people.find((p) => p.name === "Trần Bình")!;
  assert.equal(binh.state, "on");
  assert.equal(binh.accounts[0].leave[0].now, false);
  // At 14:00 Bình is off with no cover.
  const later = pscRoster({ ...base, nowMin: 14 * 60, leave: [
    leave({ driver_id: U(3), loai_nghi: "Nghỉ nửa buổi", gio_bat_dau: "13:00", gio_ket_thuc: "17:00" }),
  ] });
  assert.equal(later.find((p) => p.name === "Trần Bình")!.state, "away");
}

// 3. A resignation that still holds a route here is listed, with that day's cover.
{
  const people = pscRoster({ ...base, nowMin: 10 * 60, leave: [
    leave({ driver_id: U(4), loai_nghi: "Nghỉ việc", leave_from: "2026-12-01" }),
  ] });
  const cuong = people.find((p) => p.name === "Lê Cường")!;
  // Cường is only in a pool of two, so holdsRouteOn-style listing is the roster's own call:
  // the resignation is shown because he is on this PSC's rules.
  assert.equal(cuong.accounts[0].leave[0].kind, "Nghỉ việc");
  assert.equal(cuong.state, "resigned");
  assert.equal(people[people.length - 1].name, "Lê Cường");
}

console.log("psc-roster: ok");

// 4. The person summary: hours merged across FT + PT, the same leave once, subs joined.
{
  const people = pscRoster({ ...base, nowMin: 600, leave: [
    leave({ driver_id: U(1), subs: [{ id: U(6), name: names.get(U(6))!, from: null, to: null }] }),
    leave({ driver_id: U(2), subs: [{ id: U(4), name: names.get(U(4))!, from: "18:00", to: "20:00" }] }),
  ] });
  const an = people.find((p) => p.name === "Nguyễn Văn An")!;
  assert.deepEqual(an.hours, ["07:00–20:00"]);
  assert.equal(an.leave.length, 1);
  assert.deepEqual(an.leave[0].subs.map((s) => s.name), ["Phạm Dũng", "Lê Cường"]);
  console.log("psc-roster summary: ok");
}

// 5. Tomorrow (whole day): no clock. Everyone counts as working; any leave that day is in force.
{
  const people = pscRoster({ ...base, date: "2026-12-19", nowMin: 0, wholeDay: true, leave: [
    leave({ driver_id: U(3), loai_nghi: "Nghỉ nửa buổi", gio_bat_dau: "13:00", gio_ket_thuc: "17:00" }),
  ] });
  assert.equal(people.find((p) => p.name === "Lê Cường")!.state, "on"); // pool-only, still listed as working
  assert.equal(people.find((p) => p.name === "Trần Bình")!.state, "away");
  assert.equal(people.find((p) => p.name === "Trần Bình")!.leave[0].now, true);
  console.log("psc-roster tomorrow: ok");
}

// 6. The page re-reads the clock on a cached answer (psc-roster-clock.ts): a roster built
//    at 10:00 and re-read at 14:00 says exactly what one built at 14:00 says — JSON round
//    trip included, since that is how it reaches the phone.
{
  const lv = [leave({ driver_id: U(3), loai_nghi: "Nghỉ nửa buổi", gio_bat_dau: "13:00", gio_ket_thuc: "17:00" })];
  const at10 = JSON.parse(JSON.stringify(pscRoster({ ...base, nowMin: 10 * 60, leave: lv })));
  const at14 = pscRoster({ ...base, nowMin: 14 * 60, leave: lv });
  const reread = atMinute(at10, 14 * 60);
  assert.deepEqual(reread.map((p) => [p.name, p.state]), at14.map((p) => [p.name, p.state]));
  assert.equal(reread.find((p) => p.name === "Trần Bình")!.state, "away");
  assert.equal(reread.find((p) => p.name === "Trần Bình")!.leave[0].now, true);
  // And back outside the leave, at 18:00: Bình's shift is over, so "ngoài giờ" rather than away.
  assert.equal(atMinute(at10, 18 * 60).find((p) => p.name === "Trần Bình")!.state, pscRoster({ ...base, nowMin: 18 * 60, leave: lv }).find((p) => p.name === "Trần Bình")!.state);
  console.log("psc-roster clock re-read: ok");
}

// 7. Hours are the rule CUT to the shift: neither the rule's early start nor the rest of the shift.
{
  const shifts = new Map([
    [U(1), "08:00–17:00"],                 // rule 07–15 → 08–15
    [U(2), "15:00–18:30"],                 // rule 15–20 → 15–18:30
    [U(3), "05:00–08:00, 10:00–13:00"],    // rules 06–12 + 12–18, split day → 06–08, 10–13
    [U(4), ""],                            // no shift today → not listed
  ]);
  const at = (nowMin: number) => pscRoster({ ...base, leave: [], nowMin, shifts });
  assert.deepEqual(Object.fromEntries(at(600).map((p) => [p.name, p.hours])),
    { "Nguyễn Văn An": ["08:00–18:30"], "Trần Bình": ["06:00–08:00", "10:00–13:00"] });
  // The dot follows the cut hours: at 07:30 the rule has begun, An's shift has not.
  assert.equal(at(450).find((p) => p.name === "Nguyễn Văn An")!.state, "off_shift");
  assert.equal(at(490).find((p) => p.name === "Nguyễn Văn An")!.state, "on");
  // A shift that misses the rule altogether: here at no time today.
  assert.equal(pscRoster({ ...base, leave: [], nowMin: 600, shifts: new Map([[U(4), "06:00–12:00"]]) }).some((p) => p.name === "Lê Cường"), false);
  // Not known to Lịch ca: the rule's hours stay.
  assert.deepEqual(pscRoster({ ...base, leave: [], nowMin: 600, shifts: new Map() }).find((p) => p.name === "Lê Cường")!.hours, ["12:00–18:00"]);
  // Dropped from the list, still tagged: a new shift must be able to bring him back.
  assert.deepEqual(pscDriverIds(rules, PSC, base.validId).sort(), [U(1), U(2), U(3), U(4)].sort());
  console.log("psc-roster shift hours: ok");
}

// 8. The shift is the PERSON's: FT + PT accounts together; off, unknown and Sunday told apart.
{
  const roster = [...names].filter(([id]) => id !== U(5)).map(([driver_id, name]) => ({ driver_id, name }));
  const row = (driver_id: string, shift_date: string, day_type: string, start_time: string | null = null, end_time: string | null = null, source = "MISA") =>
    ({ driver_id, shift_date, day_type, start_time, end_time, source });
  const wed = "2026-12-30", sun = "2027-01-03";
  const day = personShiftTexts([U(1), U(2), U(3), U(4)], wed, roster,
    [row(U(1), wed, "working", "06:00", "15:00"), row(U(2), wed, "working", "17:00", "21:00", "PT"), row(U(3), wed, "holiday")], []);
  assert.equal(day.get(U(1)), "06:00–15:00, 17:00–21:00");
  assert.equal(day.get(U(2)), day.get(U(1)));
  assert.equal(day.get(U(3)), "");
  assert.equal(day.has(U(4)), false);
  // Sunday: MISA says off, the Sunday roster gives the hours; unreadable hours are unknown, not off.
  const s = personShiftTexts([U(3), U(4), U(6)], sun, roster, [row(U(3), sun, "off"), row(U(4), sun, "off"), row(U(6), sun, "off")],
    [{ driver_id: U(3), work_date: sun, area: "Khu 1", shift: "6:00 - 15:00" }, { driver_id: U(6), work_date: sun, area: "Khu 2", shift: "sáng" }]);
  assert.deepEqual([s.get(U(3)), s.get(U(4)), s.has(U(6))], ["06:00–15:00", "", false]);
  console.log("psc-roster person shifts: ok");
}
