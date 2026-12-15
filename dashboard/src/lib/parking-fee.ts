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
/** A client as the Gửi xe form reads it: where it is, and whether it may be listed. */
export interface PlaceRow extends ClientRow { latitude: number | null; longitude: number | null; is_active: boolean | null }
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

/** Records this close are one parking: the same building geocoded twice. */
export const SAME_PLACE_M = 50;

/** One building, several client records: a hospital holds a record per department
 *  or doctor. BV Truyền máu Huyết học (1 DK3) is three records on one geocode, two
 *  of them both reading "BV Truyền máu huyết học"; BV Đại học Y Dược (215 Hồng
 *  Bàng) is two records 13 m apart, Trung tâm Pháp Y (DK3) two 37 m apart. A
 *  driver's visits land on whichever record the job named, so per record they
 *  were split and the form refused an honest total (La Quốc Lợi, Lý Chánh Hùng,
 *  2026-12-15). Records within SAME_PLACE_M of each
 *  other (chained) are therefore ONE place: each id → the record standing for it,
 *  the active one with the highest price, then the smallest id. A group with no
 *  active record is dropped, as an inactive record always was. Branches (BRA) with
 *  no price are never a place and never join one; rows with no geocode stand alone.
 *  Pooling never counts more than the records did separately. */
export function samePlace(rows: PlaceRow[]): Map<string, string> {
  const usable = rows.filter((r) => r.parking_fee_vnd != null || !/^BRA\s+-/.test(r.customer_name ?? ""));
  const up = usable.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  const CELL = 0.0006; // ~65 m, so a neighbour within SAME_PLACE_M is in this cell or the next
  const grid = new Map<string, number[]>();
  const located = (r: PlaceRow) => r.latitude != null && r.longitude != null && (r.latitude !== 0 || r.longitude !== 0);
  usable.forEach((r, i) => {
    if (!located(r)) return;
    const cy = Math.floor(r.latitude! / CELL), cx = Math.floor(r.longitude! / CELL);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const j of grid.get(`${cy + dy},${cx + dx}`) ?? []) {
        const o = usable[j];
        const m = 111_320 * Math.hypot(r.latitude! - o.latitude!, (r.longitude! - o.longitude!) * Math.cos(r.latitude! * Math.PI / 180));
        if (m <= SAME_PLACE_M) up[find(i)] = find(j);
      }
    }
    grid.set(`${cy},${cx}`, [...(grid.get(`${cy},${cx}`) ?? []), i]);
  });
  const groups = new Map<number, PlaceRow[]>();
  usable.forEach((r, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), r]));
  const out = new Map<string, string>();
  for (const g of groups.values()) {
    const head = g.filter((r) => r.is_active !== false).sort((a, b) =>
      (b.parking_fee_vnd ?? -1) - (a.parking_fee_vnd ?? -1) || a.customer_id.localeCompare(b.customer_id))[0];
    if (head) for (const r of g) out.set(r.customer_id, head.customer_id);
  }
  return out;
}

/** Visit times moved onto the record that stands for their place. */
export function pooledVisits(times: Map<string, string[]>, place: Map<string, string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [id, at] of times) {
    const head = place.get(id);
    if (head) out.set(head, [...(out.get(head) ?? []), ...at]);
  }
  for (const at of out.values()) at.sort();
  return out;
}

/** Claimed times, per place; `othersOnly` counts only claims filed under a record
 *  that no longer stands for its place (the database already counts its own id). */
export function pooledClaims(claimed: Map<string, number>, place: Map<string, string>, othersOnly = false): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, n] of claimed) {
    const head = place.get(id) ?? id;
    if (othersOnly && head === id) continue;
    out.set(head, (out.get(head) ?? 0) + n);
  }
  return out;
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

/** A visit our records missed, added by an admin (Lương → Gửi xe). */
export interface ExtraVisit {
  id: number; driver_id: string; driver_name: string; place_id: string; place_name: string;
  visit_date: string; note: string; added_by: string; created_at: string;
}

/** Why an admin's added visit is refused, or null. The day must be in the period
 *  shown and already over: today is read from the engine's day, never from the
 *  saved legs, so a visit added for today would not count until tomorrow anyway. */
export function extraVisitProblem(date: unknown, note: unknown, month: string, today: string): string | null {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Chọn ngày.";
  const { from, to } = payrollPeriod(month);
  if (date < from || date > to) return "Ngày phải nằm trong kỳ đang xem.";
  if (date >= today) return "Chỉ thêm được ngày đã qua.";
  if (typeof note !== "string" || !note.trim()) return "Ghi lý do (vd: mã job, ai xác nhận).";
  if (note.length > 300) return "Lý do quá dài.";
  return null;
}
