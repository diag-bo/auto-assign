/**
 * Reads Grab's "Hoá đơn GrabExpress của bạn" receipts in this Gmail inbox and tells the dispatch
 * list which orders were delivered. Runs inside Google (script.google.com), every 5 minutes, free.
 * It can only read mail (appsscript.json); it never sends, moves or deletes any. Setup: README.md.
 * It calls one Supabase function (grab_mail_receipt) with its own token, never our site.
 */
var SUPABASE_URL = "PASTE_URL";   // https://….supabase.co
var SUPABASE_KEY = "PASTE_KEY";   // the publishable key
var MAIL_TOKEN = "PASTE_TOKEN";   // this script's own; the database keeps only its hash

/** Run once by hand: Google asks for permission, then it runs by itself. Safe to run again. */
function setUp() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "checkReceipts") ScriptApp.deleteTrigger(t); });
  checkReceipts();
  ScriptApp.newTrigger("checkReceipts").timeBased().everyMinutes(5).create();
  console.log("Xong. Script tự chạy mỗi 5 phút.");
}

function checkReceipts() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the last run is still going
  try {
    var store = PropertiesService.getScriptProperties();
    var seen = JSON.parse(store.getProperty("seen") || "[]"), listed = [], handled = [], failed = 0, page;
    do {
      var found = Gmail.Users.Messages.list("me", { q: "from:no-reply@grab.com newer_than:2d", maxResults: 100, pageToken: page });
      (found.messages || []).forEach(function (m) { listed.push(m.id); });
      page = found.nextPageToken;
    } while (page);
    // One by one, never by conversation: Gmail puts receipts with the same subject together.
    listed.forEach(function (id) {
      if (seen.indexOf(id) >= 0) { handled.push(id); return; }
      try {
        var mail = Gmail.Users.Messages.get("me", id, { format: "full" });
        var r = readReceipt(mail.payload.headers, htmlOf(mail.payload));
        if (r.skip) console.log("Bỏ qua: " + r.skip);
        else console.log(r.code + ": " + send(r, Number(mail.internalDate)));
        handled.push(id);
      } catch (e) { failed++; console.error(String(e)); } // not ticked off: tried again in 5 minutes
    });
    store.setProperty("seen", JSON.stringify(handled)); // only the last 2 days' mails, so it stays small
    if (failed) throw new Error(failed + " hóa đơn chưa gửi được, sẽ thử lại."); // Google mails the owner about failures
  } finally { lock.releaseLock(); }
}

function send(r, sentMs) {
  var res = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/rpc/grab_mail_receipt", {
    method: "post", contentType: "application/json", headers: { apikey: SUPABASE_KEY }, muteHttpExceptions: true,
    payload: JSON.stringify({ p_token: MAIL_TOKEN, p_order_code: r.code, p_fare: r.fare, p_sent_at: new Date(sentMs).toISOString(), p_pickup: r.pickup, p_dropoff: r.dropoff }),
  });
  if (res.getResponseCode() !== 200) throw new Error(r.code + ": HTTP " + res.getResponseCode() + " " + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

/** The mail's HTML part, or its plain text when it has none. */
function htmlOf(part) {
  var all = [];
  (function walk(p) { all.push(p); (p.parts || []).forEach(walk); })(part);
  var pick = function (type) { return all.filter(function (p) { return p.mimeType === type && p.body && p.body.data; })[0]; };
  var p = pick("text/html") || pick("text/plain");
  if (!p) return "";
  var data = p.body.data; // Apps Script hands this over already decoded, the plain API does not
  return Utilities.newBlob(typeof data === "string" ? Utilities.base64DecodeWebSafe(data) : data).getDataAsString("UTF-8");
}

function plainText(html) {
  var named = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"' };
  return html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, "\n")
    .replace(/&#(x?)([0-9a-f]+);/gi, function (_, x, n) { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); })
    .replace(/&([a-z]+);/gi, function (all, n) { return named[n.toLowerCase()] || all; })
    .normalize("NFC").replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*/g, "\n").trim();
}

/** { code, fare, pickup, dropoff }, or { skip: why }. Anything unsure is skipped: a receipt completes a real job. */
function readReceipt(headers, html) {
  var get = function (name) { return (headers.filter(function (h) { return h.name.toLowerCase() === name; })[0] || {}).value || ""; };
  // "From" can be forged; the first of these lines is Gmail's own check of who really sent it.
  if (!/(^|<)no-reply@grab\.com>?\s*$/i.test(get("from"))) return { skip: "không phải từ no-reply@grab.com" };
  var check = get("authentication-results");
  if (!/^\s*mx\.google\.com;/i.test(check) || !/\bdkim=pass\b[^;]*@grab\.com\b/i.test(check) && !/\bdmarc=pass\b[^;]*header\.from=grab\.com\b/i.test(check)) return { skip: "Gmail không xác nhận được người gửi là Grab" };
  var text = plainText(html);
  if (!/GrabExpress/i.test(text) || !/Hàng đã được giao/i.test(text)) return { skip: "không phải hóa đơn GrabExpress đã giao" };
  var codes = (text.match(/\bIN-\d+-[A-Z0-9]{8,60}\b/g) || []).filter(function (c, i, a) { return a.indexOf(c) === i; });
  if (codes.length !== 1) return { skip: "không đọc được đúng một mã đơn (" + codes.length + ")" };
  var totals = [], re = /tổng cộng\s*[₫đ]?\s*(\d[\d.,]*)/gi, m;
  while ((m = re.exec(text))) totals.push(Number(m[1].replace(/[.,]\d{0,2}$/, "").replace(/[.,]/g, "")));
  var fare = totals[totals.length - 1];
  if (!fare || totals.some(function (t) { return t !== fare; })) return { skip: codes[0] + ": không đọc được tổng tiền" };
  var between = function (a, b) { return ((new RegExp(a + "\\n([\\s\\S]*?)\\n(?:" + b + ")").exec(text) || [])[1] || "").replace(/\s+/g, " ").trim(); };
  return { code: codes[0], fare: fare, pickup: between("Điểm lấy hàng", "Điểm giao hàng"), dropoff: between("Điểm giao hàng", "Hồ sơ|Bằng chứng|HÓA ĐƠN") };
}
