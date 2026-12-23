// Run: npx tsx scripts/note-time.test.mts (no credentials or network).
import assert from "node:assert/strict";
import { timesInNote } from "../src/lib/note-time";
import { DAYTIME_NON_BLOCKING } from "../src/lib/job-filters";

const cases: [string, string[]][] = [
  ["Lấy mẫu 18h45-19h giúp em ạ. Ghé PSC lấy Kết quả Gửi Phòng khám luôn ạ", ["18h45", "19h"]],
  ["19h", ["19h"]],
  ["lấy mẫu trước 5 giờ giúp e ạ", ["5 giờ"]],
  ["lấy lúc 18:45", ["18:45"]],
  ["8g30 qua nhé", ["8g30"]],
  ["LẤY 9H SÁNG", ["9H"]],
  ["5 giờ rưỡi", ["5 giờ rưỡi"]],
  ["16h, 16h nha", ["16h"]],
  ["sáng mai lấy giúp em", ["sáng mai"]],
  ["chiều nay có mẫu", ["chiều nay"]],
  ["lấy 5 giờ".normalize("NFD"), ["5 giờ"]],
  // Not a time.
  ["nước tiểu 24h", []],
  ["mẫu 5g", []],
  ["giao giờ hành chính", []],
  ["gọi 0903123456", []],
  ["giao D001, cổng 3", []],
  ["2 hộp, 3 hồ sơ", []],
  ["pha loãng 1:100", []],
  ["", []],
];
for (const [note, want] of cases) assert.deepEqual(timesInNote(note), want, note);
assert.deepEqual(timesInNote(null), []);
for (const s of DAYTIME_NON_BLOCKING) assert.deepEqual(timesInNote(s), [], `safe-list sentence: ${s}`);
console.log("Note time checks passed.");
