// ── Dược Quốc gia (duocquocgia.com.vn): reserved hooks, NOT connected ──────────
// The national pharmacy database takes a pharmacy's purchase (nhập), transfer /
// return (xuất) and retail sale (bán lẻ) invoices, signed in with the pharmacy's
// own credentials. Only the shape is fixed here so the import / sale code has one
// place to call later. Every call answers { sent: false, reason: "not_configured" }:
// nothing leaves the server until someone with the pharmacy's account wires a real
// client in and the user approves it (it is an outside report, made in Diag's name).

export type DqgInvoiceKind = "NHAP" | "XUAT" | "BAN_LE";

export interface DqgInvoiceLine {
  regNo: string;            // normalizeRegNo(...) — lib/pharmacy-decree163.ts
  drugName: string;
  unit: string;             // smallest selling unit
  quantity: number;
  unitPrice: number;        // VAT included
  batch?: string;           // số lô
  expiry?: string;          // YYYY-MM-DD
}

export interface DqgInvoice {
  kind: DqgInvoiceKind;
  invoiceNo: string;        // our document number (KiotViet order / PO)
  date: string;             // YYYY-MM-DD, Asia/Ho_Chi_Minh
  counterparty?: string;    // vendor on NHAP / XUAT; blank on BAN_LE
  prescriptionNo?: string;  // BAN_LE of a prescription drug
  lines: DqgInvoiceLine[];
}

export type DqgResult = { sent: true; remoteId: string } | { sent: false; reason: "not_configured" | "rejected" | "error"; message?: string };

export interface DuocQuocGiaClient {
  send(invoice: DqgInvoice): Promise<DqgResult>;
}

/** The only client today: says so, sends nothing. */
export const duocQuocGia: DuocQuocGiaClient = {
  async send() {
    return { sent: false, reason: "not_configured", message: "Chưa kết nối Dược Quốc gia" };
  },
};
