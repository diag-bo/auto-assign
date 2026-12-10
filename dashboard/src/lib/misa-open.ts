import { createHmac, randomUUID } from "node:crypto";

/**
 * MISA AMIS Chấm công OPEN API (Thiết lập → Kết nối → API Kết nối), per MISA's
 * "Tích hợp API Chấm công" PDF of 01/12/2025. Separate from the browser-session
 * calls in misa-fetcher: this one is keyed by the connection's own pair —
 * MISA_OPEN_CLIENT_ID ("Mã kết nối") and MISA_OPEN_SECRET ("Khóa bảo mật").
 *
 * Used for ONE thing: pushing a one-tap chấm công punch into MISA as a raw
 * check-in record (insert-timekeeper-data), right after the tap, never polled.
 */

/** Drivers whose one-tap punches also go to MISA, driver id → Mã nhân viên in AMIS.
 *  PILOT: hand-kept so only test accounts reach anyone's MISA timesheet.
 *  ponytail: going live = read roster.employee_code (or staffCode) for everyone. */
export const MISA_PUSH = new Map<string, string>([
  ["75d09538-c1ab-4aae-a547-bf61070ba06a", "DC102229"], // F - C Nguyễn Thành Long
]);

const BASE = "https://amisapp.misa.vn/APIS/TimesheetOpenAPI/api/Open";

/** x-token = Base64(HMAC-SHA256(key = Khóa bảo mật, message = x-transactionid)). */
export function misaOpenToken(secret: string, transactionId: string): string {
  return createHmac("sha256", Buffer.from(secret, "utf8")).update(Buffer.from(transactionId, "utf8")).digest("base64");
}

export type TimekeeperRecord = {
  /** "YYYY-MM-DDTHH:mm:ss+07:00" */
  CheckTime: string;
  /** Mã nhân viên in AMIS (DC… / PT…). */
  EmployeeCode: string;
  Latitude?: number;
  Longitude?: number;
  /** Fixed place name MISA shows beside the punch. */
  GPSName?: string;
};

/** A moment as MISA's CheckTime, Vietnam time with its offset. */
export function misaCheckTime(at: Date): string {
  const vn = new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 19);
  return `${vn}+07:00`;
}

export const misaOpenConfigured = () => !!(process.env.MISA_OPEN_CLIENT_ID && process.env.MISA_OPEN_SECRET);

export type MisaOpenResult = { ok: boolean; status: number; code: number | null; sub_code: number | null; message: string | null };

/** POST insert-timekeeper-data. Sent once, never retried: a retry after a reply
 *  that got lost could punch twice, and the driver's Cartrack task is the record
 *  of truth either way. */
export async function insertTimekeeperData(records: TimekeeperRecord[]): Promise<MisaOpenResult> {
  const clientId = process.env.MISA_OPEN_CLIENT_ID;
  const secret = process.env.MISA_OPEN_SECRET;
  if (!clientId || !secret) return { ok: false, status: 0, code: null, sub_code: null, message: "MISA_OPEN_CLIENT_ID / MISA_OPEN_SECRET chưa đặt" };
  const tx = randomUUID();
  const resp = await fetch(`${BASE}/insert-timekeeper-data`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "x-clientid": clientId,
      "x-transactionid": tx,
      "x-token": misaOpenToken(secret, tx),
    },
    body: JSON.stringify(records),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await resp.text();
  let data: { Success?: boolean; Code?: number; SubCode?: number; UserMessage?: string; SystemMessage?: string } | null = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* HTML error page */ }
  return {
    ok: resp.ok && data?.Success === true,
    status: resp.status,
    code: data?.Code ?? null,
    sub_code: data?.SubCode ?? null,
    message: data?.UserMessage || data?.SystemMessage || (data ? null : text.slice(0, 300)),
  };
}
