import ExcelJS from "exceljs";
import { addDays } from "./time";

// ── Bảng kê doanh thu nhà thuốc — Labcenter's daily cash report → Finance's file ──
// Labcenter (Sapoche, pharmacist screen) exports GET /spc-pos/api/pharmacy/report
// ?export_option=0&from=&to= as a CSV, one line per paid order (read 2026-12-10):
//   STT, NGÀY, PSC, VID, TÊN BỆNH NHÂN, TIỀN MẶT (Cash), QUẸT THẺ, CHUYỂN KHOẢN,
//   BÁO CÁO THU TIỀN HẰNG NGÀY, TÍN DỤNG BÁN LẺ, NGƯỜI BÁN LẺ, COUPON (Gotit),
//   COUPON (Urbox), COUPON (DIAGSPECIAL10), COUPON (DIAG_SUBSCRIPTION), MOMO, VNPay,
//   PAY ONLINE, REFUND, SỐ TIỀN THỰC NHẬN, NOTE, NGƯỜI THU
// Finance's "BẢNG KÊ DOANH THU NHÀ THUỐC" (T11.26 sample) is one sheet per day with
// fewer payment columns. Columns are found by NAME, so a reordered export still
// lands right; a missing one fails loudly rather than leaving a column blank. An
// amount the sample has no column for (DIAGSPECIAL10, refund, credit…) is written
// into that line's NOTE, so no money silently disappears from the file.

export const REPORT_URL = "https://api.labcenter.vn/spc-pos/api/pharmacy/report";
export const MAX_DAYS = 31;

/** Labcenter's from/to for VN days `from`..`to` (UTC, as its own screen sends them). */
export function reportQuery(from: string, to: string, clock?: string): string {
  const f = `${addDays(from, -1)}T17:00:00+00:00`;
  const t = new Date(to + "T" + (clock ?? "23:59") + ":59+07:00").toISOString().slice(0, 19) + "+00:00";
  return `export_option=0&from=${encodeURIComponent(f)}&to=${encodeURIComponent(t)}`;
}

/** RFC 4180: quoted fields, "" inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

/** The sample's payment columns E..M, in order, and the Labcenter header each reads. */
export const PAY_COLUMNS = [
  { key: "cash", head: "TIỀN MẶT", sub: "Cash", from: "TIỀN MẶT" },
  { key: "card", head: "QUẸT THẺ ", sub: "Credit/Debit Card", from: "QUẸT THẺ" },
  { key: "bank", head: "CHUYỂN KHOẢN", sub: "Bank transfer", from: "CHUYỂN KHOẢN" },
  { key: "vnpay", head: "VNPAY", sub: "E-wallet -Esteem", from: "VNPAY" },
  { key: "momo", head: "MOMO ", sub: "E-wallet- Momo", from: "MOMO" },
  { key: "gotit", head: "GOTIT", sub: "Coupon", from: "COUPON (GOTIT)" },
  { key: "urbox", head: "URBOX", sub: "Coupon", from: "COUPON (URBOX)" },
  { key: "payoo", head: "PAYOO ", sub: "(Thanh toán online)", from: "PAY ONLINE" },
  { key: "voucher", head: "DIAG Voucher", sub: "DIAG Subscription", from: "COUPON (DIAG_SUBSCRIPTION)" },
] as const;
type PayKey = (typeof PAY_COLUMNS)[number]["key"];

/** Labcenter columns that are not money or are already placed. */
const NOT_AMOUNTS = ["STT", "NGÀY", "PSC", "VID", "TÊN BỆNH NHÂN", "NGƯỜI BÁN LẺ", "SỐ TIỀN THỰC NHẬN", "NOTE", "NGƯỜI THU"];

export interface ReportLine {
  date: string; // YYYY-MM-DD (VN)
  vid: string;
  name: string;
  pay: Record<PayKey, number>;
  note: string;
  collector: string;
}

const norm = (h: string) => h.normalize("NFC").replace(/\s+/g, " ").trim().toUpperCase();

/** "53155" / "53,155" / "53155.00" → 53155; blank or text → null. */
export function amount(raw: string | undefined): number | null {
  const t = (raw ?? "").replace(/[\s,]/g, "");
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** "COUPON (DIAGSPECIAL10)" → "DIAGSPECIAL10"; "TÍN DỤNG BÁN LẺ (Credit To Sale)" → "TÍN DỤNG BÁN LẺ". */
function shortName(header: string): string {
  const coupon = /^COUPON \((.+)\)$/i.exec(header.trim());
  return coupon ? coupon[1] : header.replace(/\s*\(.*$/, "").trim();
}

const vnd = (n: number) => n.toLocaleString("en-US");

export function parseReport(csv: string): ReportLine[] {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const header = rows[0].map(norm);
  const at = (name: string) => header.findIndex((h) => h.startsWith(norm(name)));
  const need = (name: string) => {
    const i = at(name);
    if (i < 0) throw new Error(`Labcenter đã đổi mẫu báo cáo: không thấy cột “${name}”`);
    return i;
  };
  const iDate = need("NGÀY"), iVid = need("VID"), iName = need("TÊN BỆNH NHÂN"), iNote = need("NOTE"), iBy = need("NGƯỜI THU");
  const payIdx = PAY_COLUMNS.map((c) => need(c.from));
  const used = new Set([...payIdx, ...NOT_AMOUNTS.map(at).filter((i) => i >= 0)]);
  const extra = header.map((_, i) => i).filter((i) => !used.has(i));

  return rows.slice(1).map((r) => {
    const pay = Object.fromEntries(PAY_COLUMNS.map((c, k) => [c.key, amount(r[payIdx[k]]) ?? 0])) as Record<PayKey, number>;
    const others = extra
      .map((i) => ({ label: shortName(rows[0][i]), v: amount(r[i]) }))
      .filter((x): x is { label: string; v: number } => x.v !== null && x.v !== 0)
      .map((x) => `${x.label}: ${vnd(x.v)}`);
    const note = [(r[iNote] ?? "").trim(), ...others].filter(Boolean).join(" · ");
    return { date: (r[iDate] ?? "").trim().slice(0, 10), vid: (r[iVid] ?? "").trim(), name: (r[iName] ?? "").trim(), pay, note, collector: (r[iBy] ?? "").trim() };
  }).filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.date));
}

/** One sheet per day that has sales, oldest first. */
export function groupByDay(lines: ReportLine[]): Map<string, ReportLine[]> {
  const days = new Map<string, ReportLine[]>();
  for (const l of [...lines].sort((a, b) => a.date.localeCompare(b.date))) {
    const d = days.get(l.date) ?? [];
    d.push(l);
    days.set(l.date, d);
  }
  return days;
}

/** Per day: lines and the sum of each payment column (the sheet's top block). */
export function dayTotals(lines: ReportLine[]): { date: string; lines: number; totals: Record<PayKey, number> }[] {
  return [...groupByDay(lines)].map(([date, rows]) => ({
    date,
    lines: rows.length,
    totals: Object.fromEntries(PAY_COLUMNS.map((c) => [c.key, rows.reduce((s, r) => s + r.pay[c.key], 0)])) as Record<PayKey, number>,
  }));
}

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** "T11.26_BẢNG KÊ DOANH THU NHÀ THUỐC.xlsx" for a month (or part of one), else the dates. */
export function fileName(from: string, to: string): string {
  const tail = "BẢNG KÊ DOANH THU NHÀ THUỐC.xlsx";
  if (from.slice(0, 7) === to.slice(0, 7)) return `T${from.slice(5, 7)}.${from.slice(2, 4)}_${tail}`;
  return `${from.slice(8, 10)}.${from.slice(5, 7)}-${to.slice(8, 10)}.${to.slice(5, 7)}.${to.slice(2, 4)}_${tail}`;
}

// ── The workbook, laid out like the T11.26 sample ────────────────────────────
const MONEY = "#,##0";
const LIGHT = "FFDDEBF7";
const BLUE = "FF4472C4";
const SUB = "FFD9E1F2";
const YELLOW = "FFFFFF00";
const RED = "FFFF0000";
const hair = { style: "hair" as const };
const BOX = { top: hair, left: hair, bottom: hair, right: hair };
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const WIDTHS: Record<string, number> = { A: 8.7, B: 16, C: 16.3, D: 26, E: 15.7, F: 14.8, G: 14, H: 12, I: 12, J: 10.4, K: 13.4, L: 12.6, M: 17.6, N: 13, O: 24, P: 17.9 };

function daySheet(wb: ExcelJS.Workbook, date: string, lines: ReportLine[]) {
  const ws = wb.addWorksheet(`${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`, { views: [{ state: "frozen", ySplit: 15 }] });
  for (const [c, w] of Object.entries(WIDTHS)) ws.getColumn(c).width = w;
  ws.getColumn("D").alignment = { horizontal: "left" };

  ws.mergeCells("B1:P1");
  const title = ws.getCell("B1");
  title.value = `BẢNG KÊ THU TIỀN THÁNG ${date.slice(5, 7)}/${date.slice(0, 4)}`;
  title.font = { bold: true, size: 20 };
  title.alignment = { horizontal: "center" };
  ws.getRow(1).height = 24.75;

  const bold = { bold: true };
  ws.getCell("B3").value = "LOCATION:"; ws.getCell("C3").value = "Pharma";
  ws.getCell("B4").value = "DATE: ";
  const [y, m, d] = date.split("-").map(Number);
  ws.getCell("C4").value = new Date(Date.UTC(y, m - 1, d));
  ws.getCell("C4").numFmt = "dd/mm/yyyy";
  for (const a of ["B3", "C3", "B4", "C4"]) ws.getCell(a).font = bold;
  for (const a of ["B3", "B4"]) ws.getCell(a).alignment = { horizontal: "center" };
  for (const a of ["C3", "C4"]) ws.getCell(a).alignment = { horizontal: "left" };

  const first = 16;
  const last = Math.max(first, first + lines.length - 1);
  const sum = (col: string) => `SUM(${col}${first}:${col}${last})`;
  const totals: [string, string][] = [
    ["Cash", sum("E")],
    ["Credit/Debit Card", sum("F")],
    ["Bank Transfer", sum("G")],
    ["Coupon", `${sum("J")}+${sum("K")}`],
    ["E-Wallet", `${sum("H")}+${sum("I")}`],
    ["DIAG Voucher", sum("M")],
    ["Payoo", sum("L")],
    ["TOTAL BILL", "SUM(C5:C11)"],
  ];
  totals.forEach(([label, f], k) => {
    const r = 5 + k;
    const b = ws.getCell(`B${r}`), c = ws.getCell(`C${r}`);
    b.value = label; b.font = bold; b.alignment = { horizontal: "center" }; b.border = BOX;
    b.fill = fill(label === "TOTAL BILL" ? YELLOW : LIGHT);
    c.value = { formula: f }; c.numFmt = MONEY; c.border = BOX;
    if (label !== "TOTAL BILL") c.font = bold;
    if (label === "DIAG Voucher") b.font = { bold: true, color: { argb: RED } };
  });
  ws.getRow(5).height = 28.35;
  const memo = ws.getCell("E5");
  memo.value = `Nội dung nộp tiền: Cash Pharma\n Ngày ${dmy(date)}`;
  memo.font = { color: { argb: RED } };
  memo.alignment = { wrapText: true, vertical: "top" };
  ws.mergeCells("E5:G6");

  const hint = ws.getCell("M13");
  hint.value = "Cột này chỉ điền đối với các VID đến sử dụng gói Hội viên và không thu tiền";
  hint.fill = fill(YELLOW);
  hint.alignment = { wrapText: true, vertical: "top" };
  ws.getRow(13).height = 68.65;

  const heads: [string, string, string, string?][] = [
    ["B", "STT", ""], ["C", "VID", ""], ["D", "TÊN KH", ""],
    ...PAY_COLUMNS.map((p, k) => [String.fromCharCode(69 + k), p.head, p.sub] as [string, string, string]),
    ["N", "TOTAL", ""], ["O", "NOTE", ""], ["P", "NGƯỜI THU", ""],
  ];
  for (const [col, head, sub] of heads) {
    const red = col === "M" || col === "N";
    const h = ws.getCell(`${col}14`), s = ws.getCell(`${col}15`);
    h.value = head; s.value = sub || null;
    h.fill = fill(col >= "E" && col <= "L" ? BLUE : LIGHT); s.fill = fill(SUB);
    for (const c of [h, s]) {
      c.font = { bold: true, color: { argb: red ? RED : "FF000000" } };
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = BOX;
    }
  }
  ws.getRow(14).height = 28.35;
  ws.getRow(15).height = 47.5;

  lines.forEach((l, k) => {
    const r = first + k;
    const row = ws.getRow(r);
    row.getCell("B").value = k + 1;
    row.getCell("B").alignment = { horizontal: "center" };
    row.getCell("C").value = /^\d{1,15}$/.test(l.vid) ? Number(l.vid) : l.vid;
    row.getCell("C").alignment = { horizontal: "center" };
    row.getCell("D").value = l.name;
    PAY_COLUMNS.forEach((p, i) => {
      const c = row.getCell(String.fromCharCode(69 + i));
      c.value = l.pay[p.key] || null;
      c.numFmt = MONEY;
    });
    row.getCell("N").value = { formula: `SUM(E${r}:L${r})` };
    row.getCell("N").numFmt = MONEY;
    row.getCell("O").value = l.note || null;
    row.getCell("O").font = { color: { argb: RED } };
    row.getCell("O").alignment = { wrapText: true, vertical: "top" };
    row.getCell("P").value = l.collector;
    for (let c = 2; c <= 16; c++) row.getCell(c).border = BOX;
  });
}

/** null = no sales in the range (nothing to download). */
export async function buildWorkbook(lines: ReportLine[]): Promise<Buffer | null> {
  const days = groupByDay(lines);
  if (!days.size) return null;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Nhà thuốc Diag";
  for (const [date, rows] of days) daySheet(wb, date, rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
