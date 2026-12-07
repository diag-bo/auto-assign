/**
 * One-tap chấm công: a substitute takes over the covered driver's check-in places;
 * their own config counts only where they still work their own shift.
 *
 *   npx tsx scripts/cham-cong-places.test.mts
 */
import assert from "node:assert/strict";
import { checkInSources, coverPlaceIds } from "../src/lib/cham-cong-places";
import type { LeaveEntry } from "../src/lib/leave-config";
import type { Mapping } from "../src/lib/types";

const DATE = "2026-12-08";
const LONG = "long", PHI = "phi", OTHER = "other";
const t = (s: string) => ({ hours: Number(s.slice(0, 2)), minutes: Number(s.slice(3, 5)) });
const rule = (customer_id: string, from: string | null, to: string | null, fixed = "", smart: string[] = []): Mapping => ({
  customer_id, driver_id: fixed, smart_driver_id: smart, dropoff_id: "", first_name_last_name: "",
  shift_start: from ? t(from) : null, shift_end: to ? t(to) : null, bot_token: "", chat_id: "", alt_drop_off_id: "",
});
const leave = (driver_id: string, loai_nghi: string, from: string | null, to: string | null, subs: string[] = []): LeaveEntry => ({
  driver_id, driver_name: driver_id, loai_nghi, leave_from: DATE, leave_to: DATE, gio_bat_dau: from, gio_ket_thuc: to,
  subs: subs.map((id) => ({ id, name: id, from: null, to: null })),
});
const ids = (r: Mapping[]) => r.map((m) => m.customer_id).sort();

const longMorning = rule("D001-am", "07:45", "08:15", "", [LONG, OTHER]);
const longLate = rule("D001-late", "08:15", "12:00", "", [LONG, OTHER]);
const longEvening = rule("D002-pm", "15:00", "19:00", LONG);
const phiDay = rule("client-d2", "06:30", "16:40", PHI);
const rules = [longMorning, longLate, longEvening, phiDay];

// Not covering anyone: own config, unchanged — even on a day with leave of their own.
assert.deepEqual(checkInSources(LONG, DATE, [], rules), { covered: [], ownRules: [longMorning, longLate, longEvening] });
assert.deepEqual(checkInSources(LONG, DATE, [leave(LONG, "Thay ca", "07:45", "12:00")], rules).covered, []);

// 08/12: Phi off all day, Long his sub, Long's own morning handed off (Thay ca 07:45–12:00).
const phiOff = leave(PHI, "Nghỉ nguyên buổi", null, null, [LONG]);
const thayCa = leave(LONG, "Thay ca", "07:45", "12:00");
const morningOnly = [longMorning, longLate, phiDay];
assert.deepEqual(checkInSources(LONG, DATE, [phiOff, thayCa], morningOnly), { covered: [PHI], ownRules: [] }, "the sub takes over");

// Own rules outside the handed-off hours are still his shift.
assert.deepEqual(ids(checkInSources(LONG, DATE, [phiOff, thayCa], rules).ownRules), ["D002-pm"]);

// Naming himself on his own Thay ca = he covers his own shift too.
assert.deepEqual(ids(checkInSources(LONG, DATE, [phiOff, leave(LONG, "Thay ca", "07:45", "12:00", [LONG])], morningOnly).ownRules),
  ["D001-am", "D001-late"]);

// Covering someone whose hours never meet his own: no Thay ca, his own shift stands.
assert.deepEqual(ids(checkInSources(LONG, DATE, [phiOff], morningOnly).ownRules), ["D001-am", "D001-late"]);

// A rule only partly inside the handed-off hours is still partly his.
assert.deepEqual(ids(checkInSources(LONG, DATE, [phiOff, leave(LONG, "Thay ca", "07:45", "10:00")], morningOnly).ownRules), ["D001-late"]);

// A whole-day absence of his own (blank hours) hands off every rule, overnight ones too.
const night = rule("D001-night", "22:00", "02:00", LONG);
assert.deepEqual(checkInSources(LONG, DATE, [phiOff, leave(LONG, "Nghỉ nguyên buổi", null, null, [OTHER])], [...rules, night]).ownRules, []);

// Leave on another date, or a half day with no hours, covers nothing.
assert.deepEqual(checkInSources(LONG, DATE, [{ ...phiOff, leave_from: "2026-12-09", leave_to: "2026-12-09" }], rules).covered, []);
assert.deepEqual(checkInSources(LONG, DATE, [leave(PHI, "Nghỉ nửa buổi", null, null, [LONG])], rules).covered, []);

// Someone else's sub does not move Long.
assert.deepEqual(checkInSources(LONG, DATE, [leave(PHI, "Nghỉ nguyên buổi", null, null, [OTHER])], rules).covered, []);

// ── where a covered driver's work goes: default drop-off, never the nearest PSC ──
const clients = new Map([
  ["elite", { default_dropoff_id: "D019", is_active: true }],     // nearest PSC D018, drops at D019
  ["aih", { default_dropoff_id: "D001", is_active: true }],       // default D001, rule rewrites to D019
  ["tqthao", { default_dropoff_id: "D018", is_active: false }],   // switched off: makes no jobs
]);
const withDrop = (customer_id: string, alt = "", dropoff = "") => ({ ...rule(customer_id, "06:30", "16:40", PHI), alt_drop_off_id: alt, dropoff_id: dropoff });
assert.deepEqual(coverPlaceIds([withDrop("elite")], clients).sort(), ["D019", "elite"]);
assert.deepEqual(coverPlaceIds([withDrop("aih", "D019")], clients).sort(), ["D019", "aih"], "the alternate drop-off rewrites the destination");
assert.deepEqual(coverPlaceIds([withDrop("elite", "", "D037")], clients).sort(), ["D037", "elite"], "a rule's own drop-off beats the default");
assert.deepEqual(coverPlaceIds([withDrop("tqthao")], clients), [], "a switched-off client names no place");
assert.deepEqual(coverPlaceIds([withDrop("D001")], new Map()), ["D001"], "a branch pickup counts; an unknown client is not skipped");

console.log("cham-cong-places: all passed");
