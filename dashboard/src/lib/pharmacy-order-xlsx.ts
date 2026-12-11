import ExcelJS from "exceljs";
import { SHEET_COLUMNS, sheetDate } from "./pharmacy-restock";

// The order request for one day, in Procurement's own layout ("Order thuoc final -
// request.xlsx"): one sheet named "DD.MM.YYYY", the twelve columns of
// SHEET_COLUMNS, lines grouped by vendor. The sheet can be moved into their file
// as it is.

export interface SheetRow {
  code: string; display: string; ingredient: string; boxes: number; spec: string; units: number;
  minDate: string; vendor: string; ticketDate: string; status: string; po: string; unitCost: number | null; value: number | null;
}

const BOX: Partial<ExcelJS.Borders> = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
const WIDTHS = [6, 12, 30, 40, 10, 16, 10, 14, 22, 14, 14, 14, 14, 16];

export async function orderWorkbook(day: string, rows: SheetRow[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetDate(day), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = WIDTHS.map((width) => ({ width }));
  const head = ws.getRow(1);
  head.values = [...SHEET_COLUMNS];
  head.font = { bold: true };
  head.eachCell((c) => { c.border = BOX; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; });
  rows.forEach((r, i) => {
    const row = ws.getRow(2 + i);
    row.values = [i + 1, r.code, r.display, r.ingredient, r.boxes, r.spec, r.units, r.minDate, r.vendor, r.ticketDate, r.status, r.po, r.unitCost ?? "", r.value ?? ""];
    row.eachCell({ includeEmpty: true }, (c) => { c.border = BOX; c.alignment = { vertical: "middle", wrapText: true }; });
    for (const col of [13, 14]) row.getCell(col).numFmt = "#,##0";
  });
  const total = rows.reduce((a, r) => a + (r.status === "" || r.status === "Đã nhận" ? r.value ?? 0 : 0), 0);
  if (total > 0) {
    const t = ws.getRow(2 + rows.length);
    t.getCell(13).value = "Tổng"; t.getCell(14).value = Math.round(total);
    t.getCell(14).numFmt = "#,##0"; t.font = { bold: true };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
