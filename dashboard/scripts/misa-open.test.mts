/**
 * MISA Open API signing + CheckTime format (Tích hợp API Chấm công, 01/12/2025).
 *
 *   npx tsx scripts/misa-open.test.mts
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { misaOpenToken, misaCheckTime } from "../src/lib/misa-open";

// x-token = Base64(HMAC-SHA256(key = secret, data = x-transactionid)), as the PDF's C# sample.
const tx = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
assert.equal(misaOpenToken("khoa-bao-mat", tx), createHmac("sha256", "khoa-bao-mat").update(tx).digest("base64"));
// RFC 4231 test case 2: key "Jefe", data "what do ya want for nothing?"
assert.equal(misaOpenToken("Jefe", "what do ya want for nothing?"),
  Buffer.from("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843", "hex").toString("base64"));

// CheckTime is Vietnam time with its offset, whatever the server's zone.
assert.equal(misaCheckTime(new Date("2026-12-10T00:55:07Z")), "2026-12-10T07:55:07+07:00");
assert.equal(misaCheckTime(new Date("2026-12-09T17:30:00Z")), "2026-12-10T00:30:00+07:00");

console.log("misa-open: ok");
