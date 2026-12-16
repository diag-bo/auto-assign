// npx tsx scripts/vietqr.test.mts — the reference values from the task (user, 2026-12-16).
import assert from "node:assert/strict";
import { asciiNote, buildVietQr, cashDepositNote, crc16, vndAmount } from "../src/lib/vietqr";

assert.equal(crc16("123456789"), "29B1");
assert.equal(
  buildVietQr({ amount: 150000, note: "DH12345" }),
  "00020101021238540010A00000072701240006970436011010369208040208QRIBFTTA530370454061500005802VN62110807DH123456304E964",
);
// No amount → static (11), no 54.
assert.match(buildVietQr({}), /^0002010102113854/);
assert.ok(!buildVietQr({}).includes("5406"));
assert.throws(() => buildVietQr({ amount: 0 }));
assert.throws(() => buildVietQr({ amount: -5 }));
assert.equal(vndAmount("1.489.836"), 1489836);
assert.equal(vndAmount("abc"), null);
assert.equal(vndAmount(0), null);
// Notes: accents stripped, Đ → D, symbols out, ≤25.
assert.equal(asciiNote("Đơn hàng: ĐH-12/34"), "Don hang DH 12 34");
assert.equal(asciiNote("x".repeat(40)).length, 25);
assert.equal(cashDepositNote("2026-12-15"), "Cash Pharma Ngay 15122026");
assert.equal(cashDepositNote("2026-12-15").length, 25);
console.log("ok");
