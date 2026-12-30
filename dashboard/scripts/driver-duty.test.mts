/**
 * Leave panel: a driver's hours + PSCs from that day's config rules.
 *   npx tsx scripts/driver-duty.test.mts
 */
import assert from "node:assert/strict";
import { driverDuty, pscCode, rulePsc, rulePscs, type ClientPsc } from "../src/lib/driver-duty";
import { combineDuty, combineShifts, routeHours } from "../src/lib/duty-label";
import type { Mapping } from "../src/lib/types";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const t = (s: string) => { const [h, m] = s.split(":").map(Number); return { hours: h, minutes: m }; };
const rule = (customer_id: string, start: string | null, end: string | null, fixed: string, smart: string[] = []): Mapping => ({
  customer_id, driver_id: fixed, smart_driver_id: smart, dropoff_id: "", first_name_last_name: "",
  shift_start: start ? t(start) : null, shift_end: end ? t(end) : null, bot_token: "", chat_id: "", alt_drop_off_id: "",
});
const psc: Record<string, string> = { c1: "D026", c2: "D026", c3: "D014", c4: "D001" };
const pscOf = (m: Mapping) => (psc[m.customer_id] ? [psc[m.customer_id]] : []);

// A rule's PSC: its own drop-off when that is a PSC, else the client's default drop-off.
const maps: ClientPsc = { dropoff: new Map([["c9", "D033"]]), own: new Map([["p41", "D041"]]) };
assert.equal(rulePsc(rule("c9", null, null, A), maps), "D033");
assert.equal(rulePsc({ ...rule("c9", null, null, A), dropoff_id: "p41" }, maps), "D041");
assert.equal(rulePsc({ ...rule("c9", null, null, A), dropoff_id: "sendout-lab" }, maps), "D033");
assert.equal(rulePsc(rule("nodefault", null, null, A), maps), null);
// The ALTERNATE drop-off wins: the engine rewrites the job to it (21857 Thủ Đức ca 2,
// default D006, alternate D029 — user 2026-12-20: why is that driver on D006's list).
assert.equal(rulePsc({ ...rule("c9", null, null, A), alt_drop_off_id: "p41" }, maps), "D041");
assert.equal(rulePsc({ ...rule("c9", null, null, A), alt_drop_off_id: "p41", dropoff_id: "sendout-lab" }, maps), "D041");
assert.equal(rulePsc({ ...rule("c9", null, null, A), alt_drop_off_id: "sendout-lab" }, maps), "D033");

assert.equal(pscCode("BRA - D026"), "D026");
assert.equal(pscCode("SENDOUT4 - D5 - NCThanh"), null);

const rules = [
  rule("c1", "05:00", "12:00", A),
  rule("c2", "11:00", "17:00", A),          // overlaps → one block
  rule("c3", "18:00", "20:00", A),
  rule("c4", "06:00", "22:00", "", [A, B]),  // smart pool: not A's hours
  rule("c4", null, null, "", [B]),           // smart pool of one = fixed, whole day
  rule("x", "07:00", "08:00", A),            // client with no PSC: hours still count
];
const d = driverDuty([A, B], rules, pscOf);
assert.deepEqual(d[A].hours, ["05:00–17:00", "18:00–20:00"]);
assert.equal(d[A].smartOnly, false);
assert.deepEqual(d[A].pscs.map((p) => [p.code, p.fixed, p.hours]), [
  ["D026", true, ["05:00–17:00"]],
  ["D014", true, ["18:00–20:00"]],
  ["D001", false, ["06:00–22:00"]],
]);
assert.deepEqual(d[B].hours, ["Cả ngày"]);
assert.deepEqual(d[B].pscs.map((p) => [p.code, p.fixed]), [["D001", true]]);

// Smart-only driver: hours come from the pools.
const s = driverDuty([B], [rule("c1", "08:00", "12:00", "", [A, B])], pscOf);
assert.equal(s[B].smartOnly, true);
assert.deepEqual(s[B].hours, ["08:00–12:00"]);

// Overnight rule splits across midnight; a driver with no rule is left out.
const o = driverDuty([A, "nobody"], [rule("c3", "22:00", "02:00", A)], pscOf);
assert.deepEqual(o[A].hours, ["00:00–02:00", "22:00–24:00"]);
assert.equal(o["nobody"], undefined);

// Segments: fixed hours plus the smart hours outside them, in clock order.
assert.deepEqual(d[A].segments, [
  { text: "05:00–17:00", fixed: true },
  { text: "17:00–18:00", fixed: false },
  { text: "18:00–20:00", fixed: true },
  { text: "20:00–22:00", fixed: false },
]);
assert.deepEqual(s[B].segments, [{ text: "08:00–12:00", fixed: false }]);

// The PT evening driver (Võ Minh Vũ, 2026-12-11): fixed only on the last 45
// minutes at D007, smart in the pools from 16:00. The line must show the evening,
// not just 21:45–22:30.
const vu = driverDuty([A], [
  rule("c4", "21:45", "22:30", A),
  rule("c1", "16:00", "21:45", "", [B, A]),
  rule("c2", "16:45", "22:00", "", [B, A]),
], pscOf);
assert.deepEqual(vu[A].hours, ["21:45–22:30"]);
assert.deepEqual(vu[A].segments, [
  { text: "16:00–21:45", fixed: false },
  { text: "21:45–22:30", fixed: true },
]);

// Branch runs (user, 2026-12-24): fixed at D029 (default drop-off D001),
// in D052's pool with no default drop-off. The card said only D001.
const runs: ClientPsc = {
  dropoff: new Map([["p29", "D001"]]),
  own: new Map([["p29", "D029"], ["p52", "D052"], ["p1", "D001"]]),
};
const run = driverDuty([A], [
  rule("p29", "05:45", "14:45", A),
  rule("p52", "05:45", "14:45", "", [A, B]),
], (m) => rulePscs(m, runs));
assert.deepEqual(run[A].pscs.map((p) => [p.code, p.fixed, p.rules]), [
  ["D001", true, 1], ["D029", true, 1], ["D052", false, 1],
]);
// Pickup and drop-off at the same PSC count once.
assert.deepEqual(rulePscs({ ...rule("p1", null, null, A), dropoff_id: "p1" }, runs), ["D001"]);

// Route hours for the hover: touching pieces join, a real gap stays, the split is spelled out.
const long = routeHours(driverDuty([A], [
  rule("c1", "05:00", "07:15", A), rule("c3", "07:15", "15:00", "", [A, B]),
], pscOf)[A]);
assert.deepEqual(long, { day: "05:00–15:00", split: "cố định 05:00–07:15; nhóm smart 07:15–15:00" });
assert.deepEqual(routeHours(driverDuty([A], [
  rule("c1", "05:00", "09:00", A), rule("c3", "17:00", "20:00", A),
], pscOf)[A]), { day: "05:00–09:00, 17:00–20:00", split: null });
assert.equal(routeHours(d[B]).day, "Cả ngày");
// An older cached response without segments still reads.
assert.equal(routeHours({ hours: ["08:00–12:00"], smartOnly: true, pscs: [] }).day, "08:00–12:00");

// A person off on both accounts: always both times, touching or not (user, 2026-12-30).
assert.equal(combineShifts("06:00–19:00", "19:00–19:30"), "FT 06:00–19:00 · PT 19:00–19:30");
assert.equal(combineShifts("06:00–15:00", "17:00–21:00"), "FT 06:00–15:00 · PT 17:00–21:00");
assert.equal(combineShifts("06:00–15:00", null), "FT 06:00–15:00 · PT không ca");
assert.equal(combineShifts(null, null), null);
assert.equal(combineShifts(undefined, undefined), undefined);
// Their PSCs are listed once; fixed at either account counts as fixed.
const both = combineDuty(
  { hours: ["06:00–19:00"], smartOnly: false, pscs: [{ code: "D016", fixed: true, hours: ["06:00–19:00"], rules: 3 }, { code: "D007", fixed: false, hours: ["06:00–19:00"], rules: 1 }] },
  { hours: ["18:45–21:45"], smartOnly: false, pscs: [{ code: "D007", fixed: true, hours: ["18:45–21:45"], rules: 1 }] },
)!;
assert.deepEqual(both.pscs, [
  { code: "D016", fixed: true, hours: ["06:00–19:00"], rules: 3 },
  { code: "D007", fixed: true, hours: ["06:00–21:45"], rules: 2 },
]);
assert.equal(routeHours(both).day, "06:00–21:45");
assert.equal(combineDuty(undefined, undefined), undefined);

console.log("driver-duty: ok");
