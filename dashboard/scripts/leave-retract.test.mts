/**
 * A driver retracting their own đơn nghỉ — lib/leave-retract.ts.
 *
 * Run: npx tsx scripts/leave-retract.test.mts
 */
import assert from "node:assert/strict";
import { myLeaves, sundaysIn, describeMyLeave, leaveCovers } from "../src/lib/leave-retract.ts";
import type { LeaveEntry } from "../src/lib/leave-config.ts";

let n = 0;
const row = (o: Partial<LeaveEntry>): LeaveEntry => ({
  leave_id: ++n, revision: 1, driver_id: "dc", driver_name: "F - C - DC1 An", loai_nghi: "Nghỉ nguyên buổi",
  leave_from: "2026-12-11", leave_to: "2026-12-11", gio_bat_dau: null, gio_ket_thuc: null, subs: [], note: null, ...o,
});
const TODAY = "2026-12-10", NOON = 12 * 60;

// Consecutive whole days are one request; a gap starts another.
{
  const e = [row({ leave_from: "2026-12-11", leave_to: "2026-12-11" }), row({ leave_from: "2026-12-12", leave_to: "2026-12-12" }),
    row({ leave_from: "2026-12-15", leave_to: "2026-12-15" })];
  const l = myLeaves(e, ["dc"], TODAY, NOON);
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].from, l[0].to, l[0].items.length], ["2026-12-11", "2026-12-12", 2]);
  assert.ok(l.every((x) => x.retractable));
}

// Today's whole day is under way: shown, not retractable, and not merged with tomorrow.
{
  const e = [row({ leave_from: TODAY, leave_to: TODAY }), row({ leave_from: "2026-12-11", leave_to: "2026-12-11" })];
  const l = myLeaves(e, ["dc"], TODAY, NOON);
  assert.equal(l.length, 2);
  assert.equal(l[0].retractable, false);
  assert.ok(l[0].blocked);
  assert.equal(l[1].retractable, true);
}

// Half day today: retractable until its start time.
{
  const e = [row({ loai_nghi: "Nghỉ nửa buổi", leave_from: TODAY, leave_to: TODAY, gio_bat_dau: "14:00", gio_ket_thuc: "17:00" })];
  assert.equal(myLeaves(e, ["dc"], TODAY, NOON)[0].retractable, true);
  assert.equal(myLeaves(e, ["dc"], TODAY, 14 * 60)[0].retractable, false);
  assert.equal(myLeaves(e, ["dc"], TODAY, NOON)[0].hours, "14:00–17:00");
}

// Past rows vanish; MISA rows show but are locked; Thay ca and resign covers are not the driver's.
{
  const e = [
    row({ leave_from: "2026-12-09", leave_to: "2026-12-09" }),
    row({ leave_from: "2026-12-20", leave_to: "2026-12-20", note: "MISA auto 2026-12-01" }),
    row({ loai_nghi: "Thay ca", leave_from: "2026-12-21", leave_to: "2026-12-21", gio_bat_dau: "08:00", gio_ket_thuc: "12:00" }),
    row({ leave_from: "2026-12-22", leave_to: "2026-12-22", note: "Thay người nghỉ việc" }),
    row({ driver_id: "someone-else", leave_from: "2026-12-23", leave_to: "2026-12-23" }),
  ];
  const l = myLeaves(e, ["dc"], TODAY, NOON);
  assert.equal(l.length, 1);
  assert.equal(l[0].misa, true);
  assert.equal(l[0].retractable, false);
}

// Both accounts of one person are listed; MISA and own rows on adjacent days do not merge.
{
  const e = [row({ leave_from: "2026-12-11", leave_to: "2026-12-11" }),
    row({ driver_id: "pt", driver_name: "P - C - PT1 An", leave_from: "2026-12-11", leave_to: "2026-12-11" }),
    row({ leave_from: "2026-12-12", leave_to: "2026-12-12", note: "MISA auto" })];
  const l = myLeaves(e, ["dc", "pt"], TODAY, NOON);
  assert.equal(l.length, 3);
}

// Resignation: retractable until it takes effect (leave_from = last working day + 1).
{
  const r = row({ loai_nghi: "Nghỉ việc", leave_from: "2026-12-11", leave_to: null });
  const [l] = myLeaves([r], ["dc"], TODAY, NOON);
  assert.equal(l.kind, "nghi_viec");
  assert.equal(l.from, TODAY);
  assert.equal(l.retractable, true);
  assert.equal(myLeaves([r], ["dc"], "2026-12-11", NOON)[0].retractable, false);
  // An ended resignation in the past is history.
  assert.equal(myLeaves([row({ loai_nghi: "Nghỉ việc", leave_from: "2026-11-01", leave_to: "2026-11-30" })], ["dc"], TODAY, NOON).length, 0);
}

// Substitutes are carried so the driver and điều phối are told.
{
  const [l] = myLeaves([row({ subs: [{ id: "s", name: "F - C - DC9 Bình", from: null, to: null }] })], ["dc"], TODAY, NOON);
  assert.deepEqual(l.subs, ["F - C - DC9 Bình"]);
  assert.equal(l.retractable, true);
}

assert.deepEqual(sundaysIn("2026-12-11", "2026-12-14"), ["2026-12-13"]);
assert.deepEqual(sundaysIn("2026-12-13", null), ["2026-12-13"]);
assert.equal(describeMyLeave({ kind: "nguyen_buoi", from: "2026-12-11", to: "2026-12-12", hours: null }), "nghỉ nguyên buổi 11/12–12/12");

// Lịch Chủ Nhật shows only the leave that takes the driver off that Sunday.
assert.equal(leaveCovers({ kind: "nguyen_buoi", from: "2027-01-03", to: "2027-01-03" }, "2027-01-03"), true);
assert.equal(leaveCovers({ kind: "nguyen_buoi", from: "2027-01-01", to: "2027-01-04" }, "2027-01-03"), true);
assert.equal(leaveCovers({ kind: "nguyen_buoi", from: "2027-01-04", to: "2027-01-05" }, "2027-01-03"), false);
assert.equal(leaveCovers({ kind: "nghi_viec", from: "2027-01-02", to: null }, "2027-01-03"), true);
assert.equal(leaveCovers({ kind: "nghi_viec", from: "2027-01-03", to: null }, "2027-01-03"), false); // last working day

console.log("leave-retract: ok");
