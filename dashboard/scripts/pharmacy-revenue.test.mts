// npx tsx scripts/pharmacy-revenue.test.mts
// Labcenter's pharmacy cash report (CSV) → Finance's bảng kê. Header as Labcenter
// sent it on 2026-12-10; names and VIDs below are made up.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { amount, buildWorkbook, dayTotals, fileName, parseCsv, parseReport, reportQuery } from "../src/lib/pharmacy-revenue";

const HEADER = `"STT","NGÀY","PSC","VID","TÊN BỆNH NHÂN","TIỀN MẶT (Cash)","QUẸT THẺ (Credit/Debit Card)","CHUYỂN KHOẢN (Bank transfer)","BÁO CÁO THU TIỀN HẰNG NGÀY (Daily Cash Collection Report / VN)","TÍN DỤNG BÁN LẺ (Credit To Sale)","NGƯỜI BÁN LẺ (Saler)","COUPON (Gotit)","COUPON (Urbox)","COUPON (DIAGSPECIAL10)","COUPON (DIAG_SUBSCRIPTION)","MOMO (E-wallet)","VNPay (E-wallet)","PAY ONLINE","REFUND","SỐ TIỀN THỰC NHẬN","NOTE","NGƯỜI THU"`;
const csv = [
  HEADER,
  `"1","2026-12-10","D001","261210000001","NGUYỄN VĂN A","","53155","","","","","","","","","","","","0","53155","","Dang Gia Linh"`,
  `"2","2026-12-09","D001","261209000007","TRẦN, THỊ ""B""","255087","","","","","","","","15000","","","","","0","255087","khách quen","Dang Gia Linh"`,
  `"3","2026-12-10","D001","261210000002","LÊ C","","","441420","","","","","","","","","120000","","-5000","436420","",""`,
  "",
].join("\r\n");

// CSV: quotes, "" and a comma inside a field.
const rows = parseCsv(csv);
assert.equal(rows.length, 4);
assert.equal(rows[2][4], `TRẦN, THỊ "B"`);
assert.equal(amount("53,155"), 53155);
assert.equal(amount(""), null);
assert.equal(amount("Dang Gia Linh"), null);

const lines = parseReport(csv);
assert.equal(lines.length, 3);
assert.equal(lines[0].pay.card, 53155);
assert.equal(lines[1].pay.cash, 255087);
// Amounts the sample has no column for go into NOTE, after the cashier's own note.
assert.equal(lines[1].note, "khách quen · DIAGSPECIAL10: 15,000");
assert.equal(lines[2].pay.vnpay, 120000);
assert.equal(lines[2].pay.bank, 441420);
assert.equal(lines[2].note, "REFUND: -5,000");

// Day totals for the cash-deposit QR.
assert.deepEqual(dayTotals(lines).map((d) => [d.date, d.lines, d.totals.cash, d.totals.card, d.totals.bank]),
  [["2026-12-09", 1, 255087, 0, 0], ["2026-12-10", 2, 0, 53155, 441420]]);

// A column Labcenter drops fails loudly instead of leaving a blank column.
assert.throws(() => parseReport(csv.replace(`"CHUYỂN KHOẢN (Bank transfer)",`, "")), /CHUYỂN KHOẢN/);

// VN days → Labcenter's UTC window (as its own screen sends it).
assert.equal(decodeURIComponent(reportQuery("2026-12-10", "2026-12-10")), "export_option=0&from=2026-12-09T17:00:00+00:00&to=2026-12-10T16:59:59+00:00");
assert.equal(fileName("2026-11-01", "2026-11-30"), "T11.26_BẢNG KÊ DOANH THU NHÀ THUỐC.xlsx");
assert.equal(fileName("2026-11-25", "2026-12-05"), "25.11-05.12.26_BẢNG KÊ DOANH THU NHÀ THUỐC.xlsx");

// The workbook: one sheet per day, oldest first, laid out like the T11.26 sample.
const buf = await buildWorkbook(lines);
assert.ok(buf);
if (process.env.OUT) writeFileSync(process.env.OUT, buf);
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf);
assert.deepEqual(wb.worksheets.map((w) => w.name), ["09.12.2026", "10.12.2026"]);
const ws = wb.getWorksheet("10.12.2026")!;
assert.equal(ws.getCell("B1").value, "BẢNG KÊ THU TIỀN THÁNG 12/2026");
assert.equal(ws.getCell("B14").value, "STT");
assert.equal(ws.getCell("E14").value, "TIỀN MẶT");
assert.equal(ws.getCell("P14").value, "NGƯỜI THU");
assert.equal(ws.getCell("B16").value, 1);
assert.equal(ws.getCell("C16").value, 261210000001);
assert.equal(ws.getCell("F16").value, 53155);
assert.equal(ws.getCell("B17").value, 2);
assert.equal(ws.getCell("H17").value, 120000);
assert.deepEqual(ws.getCell("N17").value, { formula: "SUM(E17:L17)" });
assert.deepEqual(ws.getCell("C5").value, { formula: "SUM(E16:E17)" });
assert.deepEqual(ws.getCell("C12").value, { formula: "SUM(C5:C11)" });
assert.equal(await buildWorkbook([]), null);
console.log("ok");
