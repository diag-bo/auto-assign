// Run: npx tsx scripts/issue-report.test.mts
import assert from "node:assert/strict";
import { issueZaloText, MAX_IMAGE_BYTES, parseIssueReport } from "../src/lib/issue-report";

const jpeg = "data:image/jpeg;base64," + "A".repeat(400);

// A note is required; the picture is optional (an upload can still fail later).
assert.equal(parseIssueReport({ note: "  " }).ok, false);
assert.equal(parseIssueReport(null).ok, false);
const ok = parseIssueReport({ note: " sai tài xế ", tab: "Cần xử lý", image: jpeg, viewport: "1920×1080" });
assert.ok(ok.ok);
if (ok.ok) {
  assert.equal(ok.input.note, "sai tài xế");
  assert.equal(ok.input.tab, "Cần xử lý");
  assert.equal(ok.input.image, jpeg);
}
const noImage = parseIssueReport({ note: "x", image: "" });
assert.ok(noImage.ok && noImage.input.image === null && noImage.input.tab === null);

// Only an image data URL, and under the cap.
assert.equal(parseIssueReport({ note: "x", image: "data:text/html;base64,AAAA" }).ok, false);
assert.equal(parseIssueReport({ note: "x", image: "https://example.com/a.jpg" }).ok, false);
const huge = "data:image/jpeg;base64," + "A".repeat(Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8);
assert.equal(parseIssueReport({ note: "x", image: huge }).ok, false);
assert.equal(parseIssueReport({ note: "x".repeat(2001) }).ok, false);

// Zalo text: caption without the link, text fallback with it (or the warning).
const base = { who: "Long", tab: "Master Setup › Config", note: "dòng này sai", at: "07:30 16/12", imageUrl: "https://img/1.jpg" };
const caption = issueZaloText({ ...base, withLink: false });
assert.match(caption, /^🐞 Báo lỗi Dashboard — Long\n📍 Master Setup › Config\n📝 dòng này sai\n🕒 07:30 16\/12/);
assert.ok(!caption.includes("https://img/1.jpg"));
assert.ok(issueZaloText({ ...base, withLink: true }).includes("🖼️ https://img/1.jpg"));
assert.ok(issueZaloText({ ...base, imageUrl: null, withLink: true }).includes("Không tải được ảnh"));
assert.ok(issueZaloText({ ...base, note: "y".repeat(900), withLink: false }).includes("y".repeat(600) + "…"));

console.log("issue-report: ok");
