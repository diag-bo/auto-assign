// npx --no-install tsx scripts/grab-mail/Code.test.mts — which mails count as "delivered", and that
// each is sent once. No Google, no database. Names, codes and addresses are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("./Code.gs", import.meta.url), "utf8");
const FROM = { name: "From", value: "Grab <no-reply@grab.com>" };
const PASS = { name: "Authentication-Results", value: "mx.google.com; dkim=pass header.i=@grab.com header.s=s1; spf=pass smtp.mailfrom=x.grab.com; dmarc=pass header.from=grab.com" };
/** The layout of the real receipt of 2026-12-29. */
const receipt = (o: { order?: string; top?: string; total?: string; head?: string } = {}) => `<html><head><style>p{color:red}</style></head><body>
<h1>${o.head ?? "Hàng đã được giao!"}</h1><td>Tổng cộng</td><td>₫&nbsp;${o.top ?? "49000"}</td><td>Ngày</td><td>29 Dec 26</td>
<p>Dịch vụ</p><b>GrabExpress Nhanh</b><p>Mã đặt xe</p><b>${o.order ?? "IN-3-MAUMAUMAU1"}</b>
<p>Điểm lấy hàng</p><b>1 Duong Mau St.,
 Mau Ward &amp; Co</b><p>Điểm giao hàng</p><b>2 Duong Thu St.</b><p>Hồ sơ</p><b>LOG 2000k</b>
<p>HÓA ĐƠN CỦA BẠN</p><td>Phí dịch vụ</td><td>₫ 53000</td><td>TỔNG CỘNG</td><td>₫ ${o.total ?? o.top ?? "49000"}</td></body></html>`;

interface Mail { id: string; headers: { name: string; value: string }[]; html: string }
function inbox(mails: Mail[], status = 200) {
  const store = new Map<string, string>(), sent: Record<string, unknown>[] = [], triggers: string[] = [], state = { status };
  const ctx = vm.createContext({
    console: { log() {}, error() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => store.get(k) ?? null, setProperty: (k: string, v: string) => store.set(k, v) }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((f) => ({ getHandlerFunction: () => f })), deleteTrigger: () => triggers.pop(),
      newTrigger: (f: string) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => triggers.push(f) }) }) }),
    },
    Utilities: { base64DecodeWebSafe: (s: string) => Buffer.from(s, "base64url"), newBlob: (b: Buffer) => ({ getDataAsString: () => Buffer.from(b).toString("utf8") }) },
    UrlFetchApp: { fetch: (_: string, o: { payload: string }) => { if (state.status === 200) sent.push(JSON.parse(o.payload)); return { getResponseCode: () => state.status, getContentText: () => '"matched"' }; } },
    Gmail: { Users: { Messages: {
      // Two pages, so the second is not forgotten.
      list: (_: string, o: { pageToken?: string }) => (o.pageToken ? { messages: mails.slice(1).map(({ id }) => ({ id })) } : { messages: mails.slice(0, 1).map(({ id }) => ({ id })), nextPageToken: mails.length > 1 ? "2" : undefined }),
      get: (_: string, id: string) => { const m = mails.find((x) => x.id === id)!; return { internalDate: "1798538340000", payload: { headers: m.headers, mimeType: "multipart/alternative", parts: [
        { mimeType: "text/plain", body: { data: Buffer.from("xem bản HTML").toString("base64url") } }, { mimeType: "text/html", body: { data: Buffer.from(m.html).toString("base64url") } }] } }; },
    } } },
  });
  vm.runInContext(code, ctx);
  return { sent, triggers, state, run: (f: string) => vm.runInContext(`${f}()`, ctx) };
}
const one = (html: string, headers = [FROM, PASS]) => { const b = inbox([{ id: "a", headers, html }]); b.run("checkReceipts"); return b.sent; };

const [ok] = one(receipt());
assert.deepEqual([ok.p_order_code, ok.p_fare, ok.p_pickup, ok.p_dropoff, ok.p_sent_at], ["IN-3-MAUMAUMAU1", 49000, "1 Duong Mau St., Mau Ward & Co", "2 Duong Thu St.", new Date(1798538340000).toISOString()]);
for (const [written, fare] of [["49.000", 49000], ["49,000", 49000], ["49000.00", 49000], ["1.049.000", 1049000]] as const) assert.equal(one(receipt({ top: written }))[0]?.p_fare, fare, written);
assert.equal(one(receipt().normalize("NFD")).length, 1, "accents written the other way");
assert.equal(one(receipt(), [{ name: "From", value: "no-reply@grab.com" }, PASS]).length, 1);

// A receipt completes a real job, so anything unsure is left alone.
assert.equal(one(receipt({ head: "Đơn hàng đã bị hủy" })).length, 0, "not delivered");
assert.equal(one(receipt({ order: "không có" })).length, 0, "no code");
assert.equal(one(receipt() + "<p>IN-3-KHACKHAC2</p>").length, 0, "two codes");
assert.equal(one(receipt({ total: "50000" })).length, 0, "two different totals");
assert.equal(one(receipt(), [{ name: "From", value: "no-reply@grab.com.evil.vn" }, PASS]).length, 0, "another sender");
assert.equal(one(receipt(), [{ name: "From", value: '"no-reply@grab.com" <x@evil.vn>' }, PASS]).length, 0, "Grab only in the name");
assert.equal(one(receipt(), [FROM]).length, 0, "nobody checked the sender");
assert.equal(one(receipt(), [FROM, { name: "Authentication-Results", value: "mx.google.com; dkim=fail header.i=@grab.com; dmarc=fail header.from=grab.com" }, PASS]).length, 0, "Gmail's own line comes first; a forged one below it does not count");
assert.equal(one(receipt(), [FROM, { name: "Authentication-Results", value: "evil.vn; dkim=pass header.i=@grab.com" }]).length, 0);

// Each once; a failed one again next time.
const two = inbox([{ id: "a", headers: [FROM, PASS], html: receipt() }, { id: "b", headers: [FROM, PASS], html: receipt({ order: "IN-3-MAUMAUMAU2" }) }], 503);
assert.throws(() => two.run("checkReceipts"), /2 hóa đơn/);
two.state.status = 200; two.run("checkReceipts"); two.run("checkReceipts");
assert.deepEqual(two.sent.map((s) => s.p_order_code), ["IN-3-MAUMAUMAU1", "IN-3-MAUMAUMAU2"]);
two.run("setUp"); two.run("setUp");
assert.deepEqual(two.triggers, ["checkReceipts"], "one timer, however often it is set up");
assert.ok(/gmail\.readonly/.test(readFileSync(new URL("./appsscript.json", import.meta.url), "utf8")) && !/PASTE_/.test(code.replace(/= "PASTE_(URL|KEY|TOKEN)"/g, "")));
for (const name of ["URL", "KEY", "TOKEN"]) assert.ok(code.includes(`"PASTE_${name}"`), "no real keys in the public repository");
console.log("grab-mail: ok");
