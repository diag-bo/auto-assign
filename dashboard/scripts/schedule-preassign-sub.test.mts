// Run: npx tsx scripts/schedule-preassign-sub.test.mts
// A Lịch cố định trip whose pre-assigned driver is off goes to the leave's
// substitute, not to whoever the config names for that hour (Victoria Q2, 19/12/2026).
import assert from "node:assert/strict";
import { scheduleAssignee } from "../src/lib/assign";
import { vnDate } from "../src/lib/time";
import type { LeaveEntry } from "../src/lib/leave-config";

const TU = "b0ed9d24-2762-11f1-9378-fa163ee8d8ac";
const LONG = "75d09538-c1ab-4aae-a547-bf61070ba06a";
const KHAI = "d2d05138-a0fd-11f1-9378-fa163ee8d8ac";
const today = vnDate();
const leave = (over: Partial<LeaveEntry>): LeaveEntry => ({
  driver_id: TU, driver_name: "P - P - PT101705 Lê Ngọc Anh Tú", loai_nghi: "Nghỉ nửa buổi",
  leave_from: today, leave_to: today, gio_bat_dau: "00:00", gio_ket_thuc: "23:59", subs: [], ...over,
});
const long = { id: LONG, name: "F - C - DC102229 Nguyễn Thành Long", from: null, to: null };

// Not on leave → the row's own driver.
assert.deepEqual(scheduleAssignee(TU, []), { kind: "driver", driverId: TU });
assert.deepEqual(scheduleAssignee(TU, [leave({ driver_id: KHAI })]), { kind: "driver", driverId: TU });

// Off with one substitute (blank sub hours = the leave's own window; the half day runs all day here so the test reads the same at any hour) → the substitute.
const sub = scheduleAssignee(TU, [leave({ subs: [long] })]);
assert.equal(sub.kind, "sub");
assert.equal(sub.kind === "sub" && sub.driverId, LONG);
assert.equal(sub.kind === "sub" && sub.subName, long.name);

// "Thay ca" naming the driver as their own substitute → they keep the trip (job 34580838, 24/12/2026).
const self = { id: TU, name: "P - P - PT101705 Lê Ngọc Anh Tú", from: null, to: null };
assert.deepEqual(scheduleAssignee(TU, [leave({ loai_nghi: "Thay ca", subs: [self] })]), { kind: "driver", driverId: TU });
// Themself only outside this hour → not covering now; the config decides.
assert.equal(scheduleAssignee(TU, [leave({ loai_nghi: "Thay ca", subs: [{ ...self, from: "00:00", to: "00:01" }] })]).kind, "config");
// Themself AND someone else at once → not guessed.
assert.equal(scheduleAssignee(TU, [leave({ loai_nghi: "Thay ca", subs: [self, long] })]).kind, "config");

// Duplicate rows (one blank, one with the sub) → the covered one wins, as the engine's fixed path.
assert.equal(scheduleAssignee(TU, [leave({}), leave({ subs: [long] })]).kind, "sub");

// Off with no substitute → the config decides, as before.
assert.equal(scheduleAssignee(TU, [leave({})]).kind, "config");

// Two substitutes covering at once → not guessed; the config path raises SUB_CLASH.
const two = scheduleAssignee(TU, [leave({ subs: [long, { id: KHAI, name: "Khải", from: null, to: null }] })]);
assert.equal(two.kind, "config");

// A substitute window that does not include now does not cover.
const past = scheduleAssignee(TU, [leave({ subs: [{ ...long, from: "00:00", to: "00:01" }] })]);
assert.equal(past.kind, "config");

// A junk id in the sub slot is never assigned.
assert.equal(scheduleAssignee(TU, [leave({ subs: [{ ...long, id: "#N/A" }] })]).kind, "config");

console.log("schedule-preassign-sub: ok");
