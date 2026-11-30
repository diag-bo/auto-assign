/**
 * Tiền gửi xe — a driver declares, per payroll period, the parking they paid:
 * per place, the price of one parking and how many times. A place is one
 * Cartrack client (master_clients row); its standard price is
 * master_clients.parking_fee_vnd (null = a NEW place).
 *
 * A submission is FINAL and adds to the ones before it. Per line: the price may
 * not exceed the standard price (supervisor, 2026-11-19 — some places are free for
 * the first hour), and the count may not exceed the driver's VISITS in the period
 * minus what they already claimed there. A known place that passes is accepted at
 * once; a new place waits for a supervisor, whose approval records its price
 * (2026-11-30). The check that counts is SQL `parking_submit`; this file is the
 * browser's copy of it plus the parts that need no database.
 *
 * A visit is an arrival at the client from a different client — consecutive stops
 * there are one parking — or the first stop of the day. Past days come from
 * tat_legs (SQL `parking_visits`), today from the day the engine stored.
 */
import { isChamCong } from "./job-filters";
import { payrollPeriod, runningPayMonth } from "./pay-period";

export interface ClientRow {
  customer_id: string; customer_name: string | null; address_line_1: string | null; parking_fee_vnd: number | null;
}
/** fee_vnd null = a new place: no price recorded yet, so a claim there waits. */
export interface ParkingPlace { id: string; name: string; address: string; fee_vnd: number | null }
export interface ParkingLineInput { place_id: string; amount_vnd: number; times: number }
/** A line as stored on a submission. */
export interface ParkingLine extends ParkingLineInput { name: string; fee_vnd: number | null; claimed_vnd: number }
export interface ParkingDeclaration {
  id: number; driver_id: string; driver_name: string; pay_month: string; lines: ParkingLine[]; claimed_vnd: number;
  status: "pending" | "approved" | "rejected" | "withdrawn"; created_at: string; decided_at: string | null; decision_note: string;
}

/** "SENDOUT4 - D5 - NCThanh - Bệnh Viện Chợ Rẫy" → "Bệnh Viện Chợ Rẫy". Code,
 *  district and street are the first three parts; the name may itself hold " - ". */
export function shortName(full: string): string {
  const parts = full.split(/\s+-\s+/);
  return (parts.length > 3 ? parts.slice(3).join(" - ") : parts[parts.length - 1]).trim();
}

/** Drop the dispatcher notes some addresses open with: "(Cutoff 13h00 thứ 6) …". */
const cleanAddress = (a: string) => a.replace(/^\s*\([^)]*\)\s*/, "").trim();

export function toPlaces(rows: ClientRow[]): ParkingPlace[] {
  return rows.map((r) => ({
    id: r.customer_id, name: shortName(r.customer_name ?? ""),
    address: cleanAddress(r.address_line_1 ?? ""), fee_vnd: r.parking_fee_vnd,
  })).sort((a, b) => a.name.localeCompare(b.name, "vi") || a.address.localeCompare(b.address, "vi"));
}

interface VisitJob {
  reference_number: string | null; labels: string[];
  stops: { customer_id: string | undefined; activity_arrived_ts: string | null; activity_completed_ts: string | null }[];
}

/** One account's visits today, {place: [arrival]}: the stops they finished, in the
 *  order worked, consecutive stops at one client being one visit. Cartrack times
 *  carry no zone and are VN. */
export function visitsFromJobs(jobs: VisitJob[]): Map<string, string[]> {
  const iso = (ts: string) => `${ts.replace(" ", "T")}+07:00`;
  const stops = jobs.filter((j) => !isChamCong(j)).flatMap((j) => j.stops)
    .filter((s) => s.activity_completed_ts)
    .sort((x, y) => x.activity_completed_ts!.localeCompare(y.activity_completed_ts!));
  const out = new Map<string, string[]>();
  let prev: string | undefined;
  for (const s of stops) {
    if (s.customer_id && s.customer_id !== prev) {
      out.set(s.customer_id, [...(out.get(s.customer_id) ?? []), iso(s.activity_arrived_ts ?? s.activity_completed_ts!)]);
    }
    prev = s.customer_id;
  }
  return out;
}

/** Times already claimed per place: waiting and accepted submissions, never rejected ones. */
export function claimedTimes(rows: Pick<ParkingDeclaration, "lines" | "status">[]): Map<string, number> {
  const n = new Map<string, number>();
  for (const d of rows) {
    if (d.status !== "pending" && d.status !== "approved") continue;
    for (const l of d.lines) n.set(l.place_id, (n.get(l.place_id) ?? 0) + l.times);
  }
  return n;
}

/** Payroll months a driver may still declare for: the running one, plus the one
 *  just ended until payroll runs on the 25th (as Cập nhật công). */
export function openPayMonths(today: string): string[] {
  const running = runningPayMonth(today);
  const day = Number(today.slice(8, 10));
  return day >= 15 && day <= 25 ? [running, today.slice(0, 7)] : [running];
}

export { payrollPeriod };

/** Validates shape; returns a Vietnamese message or null. */
export function badLines(lines: unknown, places: Map<string, ParkingPlace>): string | null {
  if (!Array.isArray(lines) || lines.length === 0) return "Thêm ít nhất một điểm gửi xe.";
  if (lines.length > 50) return "Tối đa 50 dòng.";
  const seen = new Set<string>();
  for (const l of lines as Partial<ParkingLineInput>[]) {
    const p = places.get(String(l?.place_id ?? ""));
    if (!p) return "Chọn điểm gửi xe từ danh sách.";
    if (seen.has(p.id)) return `${p.name}: mỗi điểm chỉ nhập một dòng.`;
    seen.add(p.id);
    if (!Number.isInteger(l.amount_vnd) || l.amount_vnd! <= 0 || l.amount_vnd! > 1_000_000) return `${p.name}: số tiền 1 lần không hợp lệ.`;
    if (!Number.isInteger(l.times) || l.times! <= 0 || l.times! > 1_000) return `${p.name}: số lần không hợp lệ.`;
  }
  return null;
}

/** The driver is told THAT a line is wrong, never why (supervisor, 2026-11-19):
 *  naming the limit would tell them what to type. */
export function lineProblem(amount: number, times: number, fee: number | null, left: number): string | null {
  return (fee != null && amount > fee) || times > left ? "Yêu cầu không hợp lệ" : null;
}
