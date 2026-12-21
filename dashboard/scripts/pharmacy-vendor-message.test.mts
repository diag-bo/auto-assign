/**
 * The Zalo / email text for a vendor of Thuốc mới — lib/pharmacy-vendor-message.ts.
 * Run: npx tsx scripts/pharmacy-vendor-message.test.mts
 */
import assert from "node:assert/strict";
import { emptyRow } from "../src/lib/pharmacy-import.ts";
import { cleanEmails, mailUrl, MAX_GMAIL, MAX_MAILTO, vendorMessage, vendorSubject, zaloUrl } from "../src/lib/pharmacy-vendor-message.ts";

const lyp = { ...emptyRow(), name: "Lypstaplus 20/10", code: "LYPST-002", active: "Rosuvastatin 20mg", strength: "20 mg", packaging: "Hộp 3 vỉ x 10 viên", box_cost: "381390", reg_no: "890110192823" };
const tpcn = { ...emptyRow(), kind: "tpcn" as const, name: "Canxi D3", active: "Canxi", strength: "500mg", box_cost: "150000", sell_price: "6500" };

const text = vendorMessage("Công ty A", [lyp, emptyRow(), tpcn]);
assert.match(text, /^Kính gửi Công ty A,/);
assert.match(text, /nhập 2 sản phẩm/, "blank rows are not counted");
assert.match(text, /1\. Lypstaplus 20\/10\n {3}Hoạt chất: Rosuvastatin 20mg\n {3}Quy cách: Hộp 3 vỉ x 10 viên\n {3}SĐK: 890110192823\n {3}Giá 1 hộp \(gồm VAT\): 381\.390đ/);
assert.match(text, /2\. Canxi D3\n {3}Hoạt chất: Canxi\n {3}Hàm lượng: 500mg/, "a strength the ingredient does not say is told");
assert.ok(!text.includes("6.500") && !text.includes("6500"), "never Diag's selling price");
assert.ok(!/undefined|NaN|false/.test(text));
assert.match(vendorMessage("A", [{ ...lyp, packaging: "Hộp 3 vỉ x 10 viên; Hộp 10 vỉ x 10 viên" }]), /Hộp 10 vỉ x 10 viên \(nhờ xác nhận loại hộp\)/);

// Vietnam's date: 21 Dec 23:30 UTC is already the 22nd there.
assert.equal(vendorSubject(new Date("2026-12-21T23:30:00Z")), "Nhà thuốc Diag - xác nhận hàng và báo giá ngày 22/12/2026");

assert.deepEqual(zaloUrl("https://zalo.me/g/abc"), { url: "https://zalo.me/g/abc", direct: true });
assert.deepEqual(zaloUrl("zalo.me/g/abc"), { url: "https://zalo.me/g/abc", direct: true });
assert.deepEqual(zaloUrl("+84 901.234.567"), { url: "https://zalo.me/0901234567", direct: true });
assert.equal(zaloUrl("Liviat - Diag").direct, false);
for (const bad of ["javascript:alert(1)", "https://evil.com/zalo.me/", "https://evilzalo.me/g/x", ""]) assert.equal(zaloUrl(bad).url, "https://chat.zalo.me/", bad);

assert.equal(cleanEmails(" A@x.vn; b@y.com.vn a@x.vn"), "a@x.vn, b@y.com.vn");
assert.equal(cleanEmails(""), "");
assert.equal(cleanEmails("a@x"), null);
assert.equal(cleanEmails("a@x.vn?bcc=z@z.vn"), null);

const short = mailUrl("app", "a@x.vn, b@y.vn", "Tiêu đề & 1", "dòng 1\ndòng 2");
assert.equal(short.whole, true);
assert.match(short.url, /^mailto:a%40x\.vn,b%40y\.vn\?subject=Ti%C3%AAu%20%C4%91%E1%BB%81%20%26%201&body=/);
assert.match(short.url, /%0D%0A/);
const long = vendorMessage("Công ty A", Array(60).fill(lyp));
for (const [via, max] of [["app", MAX_MAILTO], ["gmail", MAX_GMAIL]] as const) {
  const m = mailUrl(via, "a@x.vn", "S", long);
  assert.equal(m.whole, false);
  assert.ok(m.url.length <= max);
}

console.log("pharmacy-vendor-message: ok");
