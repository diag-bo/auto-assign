// Run: npx tsx scripts/labcenter-failed.test.mts
import assert from "node:assert/strict";
import { clock, formatAlert, parseFailed, rowsOf } from "../src/lib/labcenter-failed";
import { ZALO_TEXT_LIMIT } from "../src/lib/zalo";

// Body shapes Labcenter lists come in.
const row = { id: 812, code: "DR812", status: "create_platform_failed", created_at: "2026-12-11T02:15:00+00:00",
  from_name: "PK Tô Hiến Thành", to_name: "D001 Diag Lab", delivery_integration_code: "ahamove", error_message: "Out of service area" };
assert.equal(rowsOf({ data: [row] }).length, 1);
assert.equal(rowsOf({ data: { data: [row] } }).length, 1);
assert.equal(rowsOf([row]).length, 1);
assert.equal(rowsOf(null).length, 0);

const f = parseFailed(row)!;
assert.equal(f.id, "812");
assert.equal(f.platform, "ahamove");
assert.equal(f.reason, "Out of service area");
assert.equal(clock(f.created_at), "09:15 11/12", "UTC shown in VN time");
assert.equal(clock("2026-12-11 09:15:00"), "09:15 11/12", "bare = VN time");

// Only the two failed statuses; an id is required.
assert.equal(parseFailed({ ...row, status: "completed" }), null);
assert.equal(parseFailed({ status: "failed" }), null);
// Places as objects.
assert.equal(parseFailed({ id: 1, status: "failed", from: { code: "D006", name: "PSC Q3" }, to: { name: "Lab" } })!.from, "D006 PSC Q3");

const text = formatAlert([f]);
assert.match(text, /1 yêu cầu/);
assert.match(text, /DR812 · 09:15 11\/12 · Không tạo được đơn trên nền tảng \(ahamove\)/);
assert.match(text, /PK Tô Hiến Thành → D001 Diag Lab/);

// A burst stays inside Zalo's limit and says how many were left out.
const many = Array.from({ length: 60 }, (_, i) => ({ ...f, id: String(i), code: `DR${i}`, reason: "x".repeat(150) }));
const big = formatAlert(many);
assert.ok(big.length <= ZALO_TEXT_LIMIT, `burst is ${big.length} chars`);
assert.match(big, /… và \d+ yêu cầu khác/);
console.log("labcenter-failed: ok");
