/**
 * One-tap chấm công's pure rules: reading Cartrack's last known position, which
 * allowed place the driver is at, and what the one button does next.
 *
 *   npx tsx scripts/cham-cong-tap.test.mts
 */
import assert from "node:assert/strict";
import { positionOf, pickPlace, parseLiveTs, isFreshFix, FIX_MAX_AGE_S, CHAM_CONG_RADIUS_M, type Place } from "../src/lib/cham-cong-geo";
import { nextPunch, sameNext, shiftMidpoint, shiftBlock, type PunchTask } from "../src/lib/cham-cong-state";

const NOW = new Date("2026-11-03T07:20:00+07:00");
const live = (positionUpdatedTs: string | null, latitude: number | null = 10.77846, longitude: number | null = 106.67974) =>
  ({ deliveryDriverId: "d", latitude, longitude, positionUpdatedTs, lastOnlineTs: "2026-11-03 07:19:59.000000+07" });

// ── Cartrack live-list time format (seen on prod 2026-11-03) ──
assert.equal(parseLiveTs("2026-11-03 17:56:51.704844+07"), Date.parse("2026-11-03T17:56:51.704+07:00"));
assert.equal(parseLiveTs("2026-11-03 17:56:51.70484+07"), Date.parse("2026-11-03T17:56:51.704+07:00"), "5-digit fraction");
assert.equal(parseLiveTs("2026-11-03 17:56:51"), Date.parse("2026-11-03T17:56:51+07:00"), "bare = VN time");
assert.equal(parseLiveTs("2026-11-03 10:56:51+00"), Date.parse("2026-11-03T17:56:51+07:00"));
assert.ok(Number.isNaN(parseLiveTs("hôm qua")) && Number.isNaN(parseLiveTs(null)));

// ── position ──
assert.deepEqual(positionOf(undefined, NOW), { ok: false, reason: "no_position" });
assert.deepEqual(positionOf(live("2026-11-03 07:19:00", 0, 0), NOW), { ok: false, reason: "no_position" });
assert.deepEqual(positionOf(live("2026-11-03 07:19:00", null, null), NOW), { ok: false, reason: "no_position" });
const real = positionOf(live("2026-11-03 07:18:20.704844+07"), NOW);
assert.ok(real.ok && real.age_s === 99, "the format Cartrack actually sends");
const old = positionOf(live("2026-11-03 05:00:00.000000+07"), NOW);
assert.ok(old.ok && old.age_s === 8400, "the last known fix is used whatever its age");
const noTime = positionOf(live(null), NOW);
assert.ok(noTime.ok && noTime.age_s === null, "no timestamp still uses the fix");

// ── place ──
const D000: Place = { customer_id: "a", name: "D000", lat: 10.77846, lon: 106.67974, why: "branch" };
const D001: Place = { customer_id: "b", name: "D001", lat: 10.76866, lon: 106.67745, why: "branch" };
const stop: Place = { customer_id: "c", name: "Phòng khám", lat: 10.77900, lon: 106.67974, why: "first_stop" };
assert.deepEqual(pickPlace({ lat: 10.77846, lon: 106.67974 }, []), { near: false, nearest: null, distance_m: null });
const atDepot = pickPlace({ lat: 10.77846, lon: 106.67974 }, [D001, stop, D000]);
assert.ok(atDepot.near && atDepot.place.name === "D000" && atDepot.distance_m === 0, "nearest within the radius wins");
const nearStop = pickPlace({ lat: 10.77905, lon: 106.67974 }, [D000, stop]);
assert.ok(nearStop.near && nearStop.place.why === "first_stop");
const away = pickPlace({ lat: 10.7600, lon: 106.6774 }, [D000, D001]);
assert.ok(!away.near && away.nearest?.name === "D001" && away.distance_m! > CHAM_CONG_RADIUS_M, "too far reports the nearest");

// ── is Cartrack's fix recent enough to place the driver? ──
assert.equal(isFreshFix(real), true, "99 s old");
assert.equal(isFreshFix(old), false, "2 h 20 m old: the app was closed");
assert.equal(isFreshFix(noTime), false, "no time cannot show it is recent");
assert.equal(isFreshFix({ ok: false, reason: "no_position" }), false);
assert.equal(isFreshFix({ ok: true, pos: { lat: 10.7, lon: 106.6 }, age_s: FIX_MAX_AGE_S }), true, "the limit itself still counts");
assert.equal(isFreshFix({ ok: true, pos: { lat: 10.7, lon: 106.6 }, age_s: FIX_MAX_AGE_S + 1 }), false);

// ── next punch ──
const t = (job_id: number, type: PunchTask["type"], done: boolean, at: string): PunchTask => ({ job_id, type, done, at });
assert.deepEqual(nextPunch([], NOW), { action: "create", type: "check-in" });
assert.deepEqual(nextPunch([t(1, "check-in", false, "2026-11-03 06:00:00")], NOW), { action: "complete", job_id: 1, type: "check-in" });
const wait = nextPunch([t(1, "check-in", true, "2026-11-03 07:17:00")], NOW);
assert.equal(wait.action, "wait");
assert.ok(wait.action === "wait" && wait.type === "check-out" && Date.parse(wait.until) === Date.parse("2026-11-03T07:27:00+07:00"));
assert.deepEqual(nextPunch([t(1, "check-in", true, "2026-11-03 07:09:00")], NOW), { action: "create", type: "check-out" });
assert.deepEqual(nextPunch([t(1, "check-in", true, "2026-11-03 07:10:00")], NOW), { action: "create", type: "check-out" }, "exactly 10:00 is allowed");
assert.deepEqual(nextPunch([t(1, "check-in", true, "2026-11-03 06:00:00"), t(2, "check-out", true, "2026-11-03 07:00:00")], NOW),
  { action: "create", type: "check-out" }, "after the first tap, every tap is a check-out — the last one counts");
assert.deepEqual(nextPunch([t(2, "check-out", true, "2026-11-03 07:00:00"), t(1, "check-in", true, "2026-11-03 06:00:00")], NOW),
  { action: "create", type: "check-out" }, "order of the list does not matter");
const again = nextPunch([t(1, "check-in", true, "2026-11-03 06:00:00"), t(2, "check-out", true, "2026-11-03 07:15:00")], NOW);
assert.ok(again.action === "wait" && again.type === "check-out", "the 10-minute gap holds between check-outs too");
assert.deepEqual(nextPunch([t(1, "check-out", true, "2026-11-03 06:00:00")], NOW),
  { action: "create", type: "check-in" }, "a day with only a check-out (made by điều phối) still gets its check-in");
assert.deepEqual(nextPunch([t(1, "check-in", true, "?")], NOW), { action: "create", type: "check-out" }, "an unreadable time does not block");
// The format Cartrack really sends (2026-11-04: a 05:42 check-in took a 05:43 check-out).
const real2 = nextPunch([t(1, "check-in", true, "2026-11-03 07:17:00.163837+07")], NOW);
assert.ok(real2.action === "wait" && Date.parse(real2.until) === Date.parse("2026-11-03T07:27:00.163+07:00"), "the gap holds on Cartrack's own stamps");

// ── first tap after the middle of today's shift is a check-out ──
const D = "2026-11-03";
const at = (hhmm: string) => new Date(`${D}T${hhmm}:00+07:00`);
const hoaMid = shiftMidpoint([{ start: "07:00", end: "15:00" }], D);
assert.equal(hoaMid, Date.parse(`${D}T11:00:00+07:00`));
const tuMid = shiftMidpoint([{ start: "15:00", end: "21:30" }, { start: "06:00", end: "15:00" }], D);
assert.equal(tuMid, Date.parse(`${D}T13:45:00+07:00`), "Anh Tú: BO 06:00 to driving 21:30");
assert.equal(shiftMidpoint([], D), null);
assert.equal(shiftMidpoint([{ start: "15:00", end: "15:00" }], D), null);
assert.deepEqual(nextPunch([], at("06:55"), hoaMid), { action: "create", type: "check-in" }, "before the middle: check-in");
assert.deepEqual(nextPunch([], at("15:05"), hoaMid), { action: "create", type: "check-out" }, "forgot to tap in: the lone tap is the check-out");
assert.deepEqual(nextPunch([], at("11:00"), hoaMid), { action: "create", type: "check-out" }, "exactly the middle counts as after");
assert.deepEqual(nextPunch([t(1, "check-out", true, `${D} 15:05:00`)], at("16:00"), hoaMid),
  { action: "create", type: "check-out" }, "after a midpoint check-out, still check-out — the last one counts");
assert.deepEqual(nextPunch([t(1, "check-in", true, `${D} 06:00:00`)], at("09:00"), tuMid), { action: "create", type: "check-out" });
assert.deepEqual(nextPunch([], at("15:05"), null), { action: "create", type: "check-in" }, "no shift: first tap in, then out");
assert.deepEqual(nextPunch([t(1, "check-in", true, `${D} 15:05:00`)], at("15:20"), null), { action: "create", type: "check-out" });

// ── A split day: each shift is its own in → out ──
const splitDay = [{ start: "08:00", end: "11:30" }, { start: "17:00", end: "20:30" }];
const blk = (hhmm: string) => shiftBlock(splitDay, D, at(hhmm))!;
const punch = (tasks: PunchTask[], hhmm: string) => nextPunch(tasks, at(hhmm), blk(hhmm).midpoint, blk(hhmm).opensAt);
assert.deepEqual(blk("07:55"), { midpoint: at("09:45").getTime(), opensAt: null }, "morning: the first shift's middle");
assert.deepEqual(blk("16:55"), { midpoint: at("18:45").getTime(), opensAt: at("14:15").getTime() }, "after the break's middle: the evening shift");
assert.deepEqual(punch([], "16:55"), { action: "create", type: "check-in" }, "evening only: the first tap is a check-in, not a check-out");
const morningDone = [t(1, "check-in", true, `${D} 07:58:00`), t(2, "check-out", true, `${D} 11:32:00`)];
assert.deepEqual(punch(morningDone, "16:55"), { action: "create", type: "check-in" }, "after the morning's in and out, the evening opens with a check-in");
assert.deepEqual(punch([...morningDone, t(3, "check-in", true, `${D} 16:57:00`)], "20:31"), { action: "create", type: "check-out" });
assert.deepEqual(punch([t(1, "check-in", true, `${D} 07:58:00`)], "11:31"), { action: "create", type: "check-out" }, "morning check-out");
assert.deepEqual(punch([], "11:31"), { action: "create", type: "check-out" }, "forgot the morning check-in: past the morning's middle → check-out");
assert.deepEqual(shiftBlock([{ start: "06:00", end: "15:00" }, { start: "15:00", end: "21:30" }], D, at("16:00")), { midpoint: shiftMidpoint([{ start: "06:00", end: "15:00" }, { start: "15:00", end: "21:30" }], D), opensAt: null }, "back-to-back shifts are one stretch, as before");
assert.deepEqual(shiftBlock([{ start: "07:00", end: "15:00" }], D, at("16:00")), { midpoint: hoaMid, opensAt: null }, "one shift: unchanged");
assert.equal(shiftBlock([], D, at("16:00")), null);

assert.ok(sameNext({ action: "create", type: "check-in" }, { action: "create", type: "check-in" }));
assert.ok(!sameNext({ action: "create", type: "check-in" }, { action: "create", type: "check-out" }));
assert.ok(!sameNext({ action: "complete", job_id: 1, type: "check-in" }, { action: "complete", job_id: 2, type: "check-in" }));

console.log("cham-cong-tap: all assertions passed");
