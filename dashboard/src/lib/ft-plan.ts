import { showPlanAlert } from "./ft-plan-alerts";
/**
 * Lịch ca năm — the full-time drivers' planned weekly shift (Supabase
 * `ft_shift_plans`). Pure rules only, shared by the API, the screen and
 * scripts/ft-plan.test.mts; reads and writes live in ft-plan-store.ts.
 *
 * The plan is what we SEND to MISA (the monthly "Bảng phân ca tổng hợp" file);
 * MISA stays the truth for what is worked, and nothing here ever reaches Lịch ca.
 * The morning check compares the two and lists every day they disagree.
 */

/** One weekday: a window, or null = day off. */
import * as XLSX from "xlsx";
import { foldName } from "./driver-cell";
import { employmentOf } from "./driver-label";

export type FtDay = { start: string; end: string } | null;
/** One version of a person's week. days[0..6] = Sunday..Saturday (getUTCDay). */
export type FtPlan = {
  id: number; driver_id: string | null; employee_code: string; full_name: string;
  unit: string; position: string; labor_type: string; days: FtDay[];
  active_from: string; active_to: string | null; note: string; revision: number; updated_at?: string; updated_by?: string | null;
};
/** A MISA day as the sync stored it in driver_shifts. */
export type MisaDay = { employee_code: string; full_name: string; shift_date: string; slot: number;
  day_type: "working" | "off" | "holiday"; start_time: string | null; end_time: string | null };
export type FtFinding = {
  employee_code: string; full_name: string;
  /** missing = plan has a shift, MISA none; extra = MISA has one, plan none;
   *  hours = both, different times; not_in_plan / not_in_misa = the whole person;
   *  no_code = planned under a driver with no MISA staff code yet (hasMisaCode). */
  kind: "missing" | "extra" | "hours" | "not_in_plan" | "not_in_misa" | "no_code";
  date: string | null; plan: string; misa: string;
};

/**
 * A staff code MISA knows ("DC101676"). A driver whose Cartrack name carries no
 * numbered code yet — a new hire named "F - P - DCBU …" — is planned under
 * `driver:<uuid>` (shiftDrivers' fallback). MISA's import knows nobody by that, so
 * such a row is never sent (it failed the whole month's check: Y Quý → Nguyễn Quý
 * Bình, 2026-12-14); the plan is re-keyed onto the real code once the master sync
 * reads one from the Cartrack name (rekeyPlans in ft-plan-store.ts).
 */
export const hasMisaCode = (code: string) => /^DC\d+$/.test(code);

/** "F - P - DCBU Nguyễn Quý Bình" → "Nguyễn Quý Bình". */
export const personName = (label: string) => label.replace(/^.*?\b(DC|PT)[A-Z0-9]*\s+/, "").trim() || label;

/**
 * Which MISA staff code belongs to a full-time driver who has none yet. Matched by
 * name (accents folded) against the people MISA's sync returned, among codes NO
 * driver holds. Exactly one candidate → `links` (the caller writes it). Two or
 * more → `ambiguous`, left to a person: Vietnamese names repeat. None → nothing,
 * the person is not in MISA yet.
 */
export function matchMisaCodes(
  drivers: { driver_id: string; name: string; employee_code: string; active: boolean }[],
  misa: { employee_code: string; full_name: string }[],
) {
  const held = new Set(drivers.map((d) => d.employee_code));
  const free = new Map<string, Set<string>>(); // folded name → codes
  for (const r of misa) {
    if (!hasMisaCode(r.employee_code) || held.has(r.employee_code)) continue;
    const k = foldName(r.full_name.trim());
    free.set(k, (free.get(k) ?? new Set()).add(r.employee_code));
  }
  const links: { driver_id: string; name: string; code: string }[] = [];
  const ambiguous: { driver_id: string; name: string; candidates: string[] }[] = [];
  const want = drivers.filter((d) => d.active && !hasMisaCode(d.employee_code) && employmentOf(d.name) === "full-time");
  const wanted = new Map<string, number>();
  for (const d of want) { const k = foldName(personName(d.name)); wanted.set(k, (wanted.get(k) ?? 0) + 1); }
  for (const d of want) {
    const k = foldName(personName(d.name));
    const codes = [...(free.get(k) ?? [])].sort();
    if (!codes.length) continue;
    // Two drivers of the same name asking for one code is as unclear as two codes.
    if (codes.length === 1 && wanted.get(k) === 1) links.push({ driver_id: d.driver_id, name: personName(d.name), code: codes[0] });
    else ambiguous.push({ driver_id: d.driver_id, name: personName(d.name), candidates: codes });
  }
  return { links, ambiguous };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEKDAY_SHORT = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
/** Monday first, as people read a week. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
export function* eachDay(from: string, to: string) { for (let d = from; d <= to; d = addDays(d, 1)) yield d; }

/**
 * The shifts MISA's import accepts from a plan: Chấm công → Ca làm việc → Danh mục ca,
 * "Đang sử dụng", read 2026-12-22. A cell is start+end ("07001600"), so only shifts
 * whose code is exactly their hours are here; hours MISA has no code for (06:00–16:00)
 * fail the person's whole month with "Mã ca không tồn tại". Left out on purpose:
 * overnight and all-day shifts, the BE_/BO_/HC codes, and 07001130 (MISA has it
 * starting at 08:00). HR adds a shift in MISA → add its code here.
 */
const MISA_SHIFT_CODES = `05300930 05301200 05301330 05301430 06001000 06001200 06001400 06001500 06001900
 06301430 06301530 06301930 07001100 07001200 07001500 07001600 07002000 07301530 07301630 08001200 08001500
 08001600 08001700 08002100 08301630 08301730 09001700 09001800 09002200 10001800 10001900 11001500 11001900
 11002000 11301930 12002000 12002100 12302130 13002100 13002200 14002200 15001900 15002000 15002100 17002000
 17002100 17302130 18002200`.split(/\s+/);
export const MISA_SHIFTS: NonNullable<FtDay>[] = MISA_SHIFT_CODES.map((c) =>
  ({ start: `${c.slice(0, 2)}:${c.slice(2, 4)}`, end: `${c.slice(4, 6)}:${c.slice(6)}` }));
export const isMisaShift = (d: NonNullable<FtDay>) => MISA_SHIFTS.some((s) => s.start === d.start && s.end === d.end);

/** A week as saved: 7 entries, each null or a shift MISA has. Null = fine. */
export function weekError(days: unknown): string | null {
  if (!Array.isArray(days) || days.length !== 7) return "Cần đủ 7 ngày trong tuần";
  for (const [i, d] of days.entries()) {
    if (d === null) continue;
    const w = d as { start?: unknown; end?: unknown };
    if (typeof w.start !== "string" || typeof w.end !== "string" || !HHMM.test(w.start) || !HHMM.test(w.end))
      return "Giờ phải theo dạng HH:MM";
    if (w.start >= w.end) return "Giờ kết thúc phải sau giờ bắt đầu, trong cùng ngày";
    if (!isMisaShift({ start: w.start, end: w.end }))
      return `${WEEKDAY_SHORT[i]}: MISA không có ca ${w.start}–${w.end} — chọn một ca trong danh sách`;
  }
  if (!days.some(Boolean)) return "Tuần phải có ít nhất một ngày làm — muốn ngừng thì dùng \"Ngừng lịch\"";
  return null;
}
/** The day the week editor copies from: the first working day, Monday first. */
export const leadDay = (days: FtDay[]) => WEEK_ORDER.find((i) => days[i]) ?? -1;
/** One day changed in the editor. Hours set on the first working day go to every
 *  other working day too; any later day changes alone, and a day off stays off. */
export function editWeekDay(days: FtDay[], i: number, v: FtDay): FtDay[] {
  const all = !!v && !!days[i] && i === leadDay(days);
  return days.map((d, j) => (j === i ? v : all && d ? { ...v } : d));
}
export const cleanWeek = (days: FtDay[]): FtDay[] => days.map((d) => (d ? { start: d.start, end: d.end } : null));

/** The version of a person's week in force on `date`: the latest start that has
 *  begun and not ended. Null = no plan that day (before they started, after they left). */
export function planOn(versions: FtPlan[], date: string): FtPlan | null {
  let best: FtPlan | null = null;
  for (const v of versions) {
    if (date < v.active_from || (v.active_to && date > v.active_to)) continue;
    if (!best || v.active_from >= best.active_from) best = v;
  }
  return best;
}
/** What the plan says for one person on one date. A holiday is always blank. */
export function plannedDay(versions: FtPlan[], date: string, holidays: Set<string>): FtDay | undefined {
  const p = planOn(versions, date);
  if (!p) return undefined; // no plan at all
  return holidays.has(date) ? null : p.days[dow(date)] ?? null;
}

/** The last day of a person's plan when every version has ended, else null. */
export function planEnd(versions: FtPlan[]): string | null {
  let end: string | null = null;
  for (const v of versions) {
    if (!v.active_to) return null;
    if (!end || v.active_to > end) end = v.active_to;
  }
  return end;
}
/** plannedDay, except that after a plan has ENDED (Giao ca, Ngừng) the day is "no
 *  shift" rather than "no plan": a shift MISA still holds then is a difference. */
function dayAfterEnd(versions: FtPlan[], date: string, holidays: Set<string>, end: string | null): FtDay | undefined {
  const d = plannedDay(versions, date, holidays);
  return d === undefined && end && date > end ? null : d;
}

/**
 * People whose plan ENDED and whose MISA shifts may still stand after it: the end
 * was recorded (or falls) within 7 months of `from` — a push reaches at most 6
 * months ahead, so nothing older can still be sitting in MISA from us — and they
 * are still an active driver (`activeCodes`; someone who left is closed in MISA,
 * and a row for them could make MISA refuse the whole month). They go to MISA as
 * blank rows, which CLEARS those days.
 */
export function clearedCodes(plans: FtPlan[], from: string, activeCodes: Set<string>): Set<string> {
  const byPerson = new Map<string, FtPlan[]>();
  for (const p of plans) byPerson.set(p.employee_code, [...(byPerson.get(p.employee_code) ?? []), p]);
  const d = new Date(`${from}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 7);
  const since = d.toISOString().slice(0, 10);
  const out = new Set<string>();
  for (const [code, versions] of byPerson) {
    const end = planEnd(versions);
    if (!end || end >= from || !hasMisaCode(code) || !activeCodes.has(code)) continue;
    const recorded = versions.map((v) => (v.updated_at ?? "").slice(0, 10)).reduce((a, b) => (b > a ? b : a), end);
    if (recorded >= since) out.add(code);
  }
  return out;
}

export const fmtDay = (d: FtDay | undefined) => (d ? `${d.start}–${d.end}` : d === null ? "Nghỉ" : "—");
/** The cell MISA's import expects: "06001500". */
export const misaCode = (d: FtDay | undefined) => (d ? d.start.replace(":", "") + d.end.replace(":", "") : "");
/** Identity of a week, for grouping. */
export const weekKey = (days: FtDay[]) => days.map((d) => (d ? `${d.start}-${d.end}` : "-")).join("|");

/** "T2–T7 06:00–15:00 · CN nghỉ": runs of consecutive days (Monday first) with
 *  the same window, so a group reads at a glance. */
export function weekLabel(days: FtDay[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < WEEK_ORDER.length) {
    const w = days[WEEK_ORDER[i]], key = w ? `${w.start}-${w.end}` : "-";
    let j = i;
    while (j + 1 < WEEK_ORDER.length) {
      const n = days[WEEK_ORDER[j + 1]];
      if ((n ? `${n.start}-${n.end}` : "-") !== key) break;
      j++;
    }
    const span = i === j ? WEEKDAY_SHORT[WEEK_ORDER[i]] : `${WEEKDAY_SHORT[WEEK_ORDER[i]]}–${WEEKDAY_SHORT[WEEK_ORDER[j]]}`;
    parts.push(w ? `${span} ${w.start}–${w.end}` : `${span} nghỉ`);
    i = j + 1;
  }
  return parts.join(" · ");
}

/** People grouped by the week in force on `date`, biggest group first. */
export function groupByWeek(plans: FtPlan[], date: string) {
  const byPerson = new Map<string, FtPlan[]>();
  for (const p of plans) byPerson.set(p.employee_code, [...(byPerson.get(p.employee_code) ?? []), p]);
  const groups = new Map<string, { key: string; label: string; days: FtDay[]; people: FtPlan[] }>();
  for (const versions of byPerson.values()) {
    const p = planOn(versions, date);
    if (!p) continue;
    const key = weekKey(p.days);
    const g = groups.get(key) ?? { key, label: weekLabel(p.days), days: p.days, people: [] };
    g.people.push(p);
    groups.set(key, g);
  }
  for (const g of groups.values()) g.people.sort((a, b) => a.full_name.localeCompare(b.full_name, "vi"));
  return [...groups.values()].sort((a, b) => b.people.length - a.people.length || a.label.localeCompare(b.label));
}

/**
 * Plan vs MISA over [from, to]. A holiday — in Ngày lễ, or marked so by MISA — is
 * never compared. Leave is not a difference: MISA keeps the shift on a leave day.
 * `ftCodes` = active full-time drivers; one of them with working days in MISA and
 * no plan at all is reported once, not per day.
 */
export function comparePlan(plans: FtPlan[], misa: MisaDay[], holidays: Set<string>, from: string, to: string, ftCodes: Set<string>): FtFinding[] {
  const byPerson = new Map<string, FtPlan[]>();
  for (const p of plans) byPerson.set(p.employee_code, [...(byPerson.get(p.employee_code) ?? []), p]);
  const misaDay = new Map<string, MisaDay>();
  const misaPeople = new Map<string, string>();
  for (const r of misa) {
    if (r.shift_date < from || r.shift_date > to || r.slot !== 1) continue;
    misaDay.set(`${r.employee_code}|${r.shift_date}`, r);
    if (r.day_type === "working") misaPeople.set(r.employee_code, r.full_name);
  }
  const out: FtFinding[] = [];
  for (const [code, versions] of byPerson) {
    const name = versions[versions.length - 1].full_name;
    if (!hasMisaCode(code)) {
      if ([...eachDay(from, to)].some((d) => plannedDay(versions, d, holidays) !== undefined))
        out.push({ employee_code: code, full_name: name, kind: "no_code", date: null, plan: "", misa: "" });
      continue;
    }
    const end = planEnd(versions);
    let planned = false, seen = false;
    for (const date of eachDay(from, to)) {
      const want = dayAfterEnd(versions, date, holidays, end);
      if (want === undefined) continue;
      if (!end || date <= end) planned = true;
      const got = misaDay.get(`${code}|${date}`);
      if (got) seen = true;
      if (holidays.has(date) || got?.day_type === "holiday") continue;
      const has = got?.day_type === "working" && got.start_time && got.end_time
        ? { start: got.start_time.slice(0, 5), end: got.end_time.slice(0, 5) } : null;
      if (!got) continue; // a day MISA did not return at all is "not_in_misa" below, not 300 findings
      const kind = want && !has ? "missing" : !want && has ? "extra"
        : want && has && (want.start !== has.start || want.end !== has.end) ? "hours" : null;
      if (kind) out.push({ employee_code: code, full_name: name, kind, date, plan: fmtDay(want), misa: fmtDay(has) });
    }
    if (planned && !seen) out.push({ employee_code: code, full_name: name, kind: "not_in_misa", date: null, plan: "", misa: "" });
  }
  for (const [code, name] of misaPeople)
    if (!byPerson.has(code) && ftCodes.has(code)) out.push({ employee_code: code, full_name: name, kind: "not_in_plan", date: null, plan: "", misa: "" });
  return out.filter(showPlanAlert).sort((a, b) => a.full_name.localeCompare(b.full_name, "vi") || (a.date ?? "").localeCompare(b.date ?? ""));
}

/** One difference as a sentence that names both sides ("Lịch ca năm" is ours). The
 *  old "MISA có ca, lịch năm nghỉ — lịch năm Nghỉ, MISA 13:32–15:30" said it twice
 *  and still read as a riddle (user, 2026-12-30). */
export function findingText(f: Pick<FtFinding, "kind" | "plan" | "misa">): string {
  switch (f.kind) {
    case "missing": return `Lịch ca năm có ca ${f.plan}, nhưng MISA không có ca`;
    case "extra": return `Lịch ca năm là ngày nghỉ, nhưng MISA có ca ${f.misa}`;
    case "hours": return `Lịch ca năm ${f.plan}, nhưng MISA ${f.misa}`;
    case "not_in_plan": return "MISA có ca, nhưng Lịch ca năm chưa có người này";
    case "not_in_misa": return "Lịch ca năm có ca, nhưng MISA không có ca nào của người này";
    case "no_code": return "Chưa có mã nhân viên MISA (DC…) — chưa gửi được MISA. Khi HR tạo người này trong MISA, lần đồng bộ MISA sau tự gán mã theo tên (hoặc ghi mã vào tên Cartrack)";
  }
}

/** The rows of MISA's "Bảng phân ca tổng hợp" for [from, to]: one per person with a
 *  plan on any of those days, ordered by staff code; holidays blank. A person in
 *  `clear` (clearedCodes) gets a row too, blank after their plan ended. A person
 *  with no MISA code is left out and named in `noCode`. `only` = just these people
 *  (a Giao ca / Đổi ca sent straight to MISA). */
export function misaExportRows(plans: FtPlan[], from: string, to: string, holidays: Set<string>, clear: Set<string> = new Set(), only?: Set<string>) {
  const byPerson = new Map<string, FtPlan[]>();
  for (const p of plans) if (!only || only.has(p.employee_code)) byPerson.set(p.employee_code, [...(byPerson.get(p.employee_code) ?? []), p]);
  const dates = [...eachDay(from, to)];
  const rows: { code: string; name: string; unit: string; position: string; labor_type: string; cells: string[]; cleared: boolean }[] = [];
  const noCode: string[] = [];
  for (const [code, versions] of byPerson) {
    const cleared = clear.has(code);
    const end = cleared ? planEnd(versions) : null;
    const days = dates.map((d) => dayAfterEnd(versions, d, holidays, end));
    if (days.every((d) => d === undefined)) continue;
    if (!hasMisaCode(code)) { noCode.push(versions[versions.length - 1].full_name); continue; }
    const latest = [...versions].sort((a, b) => a.active_from.localeCompare(b.active_from)).filter((v) => v.active_from <= to).pop() ?? versions[0];
    rows.push({ code, name: latest.full_name, unit: latest.unit, position: latest.position, labor_type: latest.labor_type, cells: days.map(misaCode),
      cleared: cleared && !days.some(Boolean) });
  }
  return { dates, rows: rows.sort((a, b) => a.code.localeCompare(b.code)), noCode: noCode.sort((a, b) => a.localeCompare(b, "vi")) };
}

export const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
export const monthBounds = (month: string) => ({ from: `${month}-01`,
  to: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) });

/** MISA's "Bảng phân ca tổng hợp" for [from, to], laid out like the file MISA
 *  exports: header on row 5, staff code in column B, dates from column G. The
 *  MISA push (/api/ft-plan/misa) maps exactly these positions. */
export function misaWorkbook(plans: FtPlan[], holidays: Set<string>, from: string, to: string, clear: Set<string> = new Set(), only?: Set<string>) {
  const { dates, rows, noCode } = misaExportRows(plans, from, to, holidays, clear, only);
  const captions = dates.map(dmy);
  const head = ["STT", "Mã nhân viên", "Họ và tên", "Đơn vị công tác", "Vị trí công việc", "Tính chất lao động", ...captions];
  const aoa = [[], ["BẢNG PHÂN CA TỔNG HỢP"], [`Tất cả đơn vị - Từ ${dmy(from)} đến ${dmy(to)}`], [], head,
    ...rows.map((r, i) => [i + 1, r.code, r.name, r.unit, r.position, r.labor_type, ...r.cells])];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!merges"] = [1, 2].map((r) => ({ s: { r, c: 0 }, e: { r, c: head.length - 1 } }));
  ws["!cols"] = [{ wch: 5 }, { wch: 12 }, { wch: 24 }, { wch: 36 }, { wch: 16 }, { wch: 10 }, ...dates.map(() => ({ wch: 10 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Bảng phân ca tổng hợp");
  const f = (d: string) => `${d.slice(8, 10)}_${d.slice(5, 7)}_${d.slice(0, 4)}`;
  return { wb, captions, rows, noCode, fileName: `Bảng phân ca tổng hợp_Tất cả đơn vị_${f(from)}-${f(to)}.xlsx` };
}
