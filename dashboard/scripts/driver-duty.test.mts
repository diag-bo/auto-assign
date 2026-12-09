/**
 * Leave panel: a driver's hours + PSCs from that day's config rules.
 *   npx tsx scripts/driver-duty.test.mts
 */
import assert from "node:assert/strict";
import { driverDuty, pscCode, rulePsc, type ClientPsc } from "../src/lib/driver-duty";
import type { Mapping } from "../src/lib/types";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const t = (s: string) => { const [h, m] = s.split(":").map(Number); return { hours: h, minutes: m }; };
const rule = (customer_id: string, start: string | null, end: string | null, fixed: string, smart: string[] = []): Mapping => ({
  customer_id, driver_id: fixed, smart_driver_id: smart, dropoff_id: "", first_name_last_name: "",
  shift_start: start ? t(start) : null, shift_end: end ? t(end) : null, bot_token: "", chat_id: "", alt_drop_off_id: "",
});
const psc: Record<string, string> = { c1: "D026", c2: "D026", c3: "D014", c4: "D001" };
const pscOf = (m: Mapping) => psc[m.customer_id] ?? null;

// A rule's PSC: its own drop-off when that is a PSC, else the client's default drop-off.
const maps: ClientPsc = { dropoff: new Map([["c9", "D033"]]), own: new Map([["p41", "D041"]]) };
assert.equal(rulePsc(rule("c9", null, null, A), maps), "D033");
assert.equal(rulePsc({ ...rule("c9", null, null, A), dropoff_id: "p41" }, maps), "D041");
assert.equal(rulePsc({ ...rule("c9", null, null, A), dropoff_id: "sendout-lab" }, maps), "D033");
assert.equal(rulePsc(rule("nodefault", null, null, A), maps), null);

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

console.log("driver-duty: ok");
