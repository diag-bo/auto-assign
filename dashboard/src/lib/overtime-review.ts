import { createHash } from "node:crypto";
import { sbSelect, sbSelectAll } from "./supabase-rest";
import { staffCode } from "./display-names";
import { coverageOnDate, loadLeaveEntries } from "./leave-config";
import { checkOvertime, otKind, overlappingRequests, type OtEvidence, type OtRequest, type OtVerdict } from "./overtime";
import { vnDate, vnMinutesSinceMidnight } from "./time";

/** MISA rows → requests with their verdicts. One path for the list and for the
 *  approve route, so what is approved is judged exactly as what was shown. */

export type MisaRow = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** "2026-10-18T08:00:00.000+07:00" → ["2026-10-18", "08:00"]. MISA stamps VN time. */
const splitTs = (v: unknown): [string, string] => { const s = str(v); return [s.slice(0, 10), s.slice(11, 16)]; };

const addDay = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return Number.isNaN(t) ? d : new Date(t + 86_400_000).toISOString().slice(0, 10); };

function toRequest(r: MisaRow): OtRequest {
  const [date, from] = splitTs(r.FromDate);
  const [, to] = splitTs(r.ToDate);
  const [ad, at] = splitTs(r.ApplyDate);
  const kindLabel = str(r.OverTimeInWorkingShiftName);
  return {
    id: Number(r.OverTimeID), code: str(r.EmployeeCode), name: str(r.FullName), date, from, to,
    hours: Number(r.TotalTime) || 0, kind: otKind(kindLabel), kindLabel,
    shiftCode: str(r.WorkingShiftCode) || null, shiftName: str(r.WorkingShiftName) || null,
    taps: str(r.TimeAttendanceData).split(";").map((s) => s.trim()).filter(Boolean),
    reason: str(r.Reason || r.Description), appliedAt: `${ad} ${at}`, approver: str(r.ApprovalName),
    lateFiled: r.IsViolateDeadline === true,
    multiDay: r.IsMultipleDate === true || splitTs(r.ToDate)[0] > addDay(date),
    typeLabel: str(r.OvertimeTypeName), approverId: Number(r.ApprovalToID) || 0,
    forOthers: !!str(r.EmployeeOverTimeIDs) && str(r.EmployeeOverTimeIDs) !== str(r.EmployeeID),
  };
}

const vnHhmm = (ts: string) => {
  const m = vnMinutesSinceMidnight(new Date(ts));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const inList = (xs: string[]) => `in.(${[...new Set(xs)].map(encodeURIComponent).join(",")})`;
const nameKey = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");

/** Pending ids whose hours meet a request MISA has already approved for the same
 *  person — the same hours paid twice. Compared on MISA's own stamps. */
export function alreadyApproved(pending: MisaRow[], approved: MisaRow[]): Set<number> {
  return new Set(pending.filter((p) => approved.some((a) => str(a.EmployeeID) === str(p.EmployeeID) && Number(a.OverTimeID) !== Number(p.OverTimeID)
    && str(p.FromDate) < str(a.ToDate) && str(a.FromDate) < str(p.ToDate))).map((p) => Number(p.OverTimeID)));
}

/** What the reviewer saw. Approving refuses when it no longer matches: the hours
 *  were edited in MISA, or the evidence moved, after the list was drawn. */
const revOf = (r: OtRequest, v: OtVerdict) => createHash("sha256")
  .update(JSON.stringify([r.id, r.code, r.date, r.from, r.to, r.hours, r.kindLabel, r.typeLabel, v.status, v.checks])).digest("hex").slice(0, 16);

export type ReviewedRequest = OtRequest & { verdict: OtVerdict; rev: string };

export async function reviewRequests(rows: MisaRow[]): Promise<ReviewedRequest[]> {
  const reqs = rows.map(toRequest).filter((r) => r.code && r.date);
  if (!reqs.length) return [];
  const today = vnDate();

  // Accounts: the DC account by staff code, and the same person's PT accounts by name.
  const drivers = await sbSelectAll<{ driver_id: string; first_name: string | null; last_name: string | null }>(
    "master_drivers", "select=driver_id,first_name,last_name", "driver_id.asc");
  const byCode = new Map<string, { id: string; name: string }>();
  for (const d of drivers) {
    const code = staffCode(d.first_name) || staffCode(d.last_name);
    if (code) byCode.set(code, { id: d.driver_id, name: d.last_name ?? "" });
  }
  const twinsOf = (code: string) => {
    const ft = byCode.get(code);
    if (!ft?.name) return [];
    return [...byCode.entries()]
      .filter(([c, d]) => c.startsWith("PT") && d.id !== ft.id && nameKey(d.name) === nameKey(ft.name))
      .map(([c, d]) => ({ code: c, id: d.id }));
  };

  const dates = [...new Set(reqs.map((r) => r.date).filter((d) => d < today))];
  const ids = reqs.flatMap((r) => [byCode.get(r.code)?.id, ...twinsOf(r.code).map((t) => t.id)]).filter((x): x is string => !!x);

  const [legs, sunday, archived, leave] = await Promise.all([
    dates.length && ids.length
      ? sbSelectAll<{ id: number; driver_id: string; trip_date: string; departed_ts: string | null; arrived_ts: string | null; from_name: string | null }>(
          "tat_legs", `select=id,driver_id,trip_date,departed_ts,arrived_ts,from_name&driver_id=${inList(ids)}&trip_date=${inList(dates)}`, "id.asc")
      : [],
    dates.length && ids.length
      ? sbSelect<{ driver_id: string; work_date: string; shift: string | null }>(
          "master_sunday_roster", `select=driver_id,work_date,shift&driver_id=${inList(ids)}&work_date=${inList(dates)}`)
      : [],
    // Is the day in the trip archive at all? It is filled after midnight, a day per ping.
    Promise.all(dates.map(async (d) => [d, (await sbSelect("tat_legs", `select=id&trip_date=eq.${d}&limit=1`)).length > 0] as const)),
    loadLeaveEntries().catch(() => null),
  ]);
  const isArchived = new Map(archived);
  const legsFor = (id: string | undefined, date: string) =>
    legs.filter((l) => l.driver_id === id && l.trip_date === date && l.departed_ts && l.arrived_ts)
      .map((l) => ({ dep: vnHhmm(l.departed_ts!), arr: vnHhmm(l.arrived_ts!), from: l.from_name }));

  const clashes = overlappingRequests(reqs);
  return reqs.map((r) => {
    const ft = byCode.get(r.code);
    const isSunday = new Date(`${r.date}T12:00:00+07:00`).getUTCDay() === 0;
    const ev: OtEvidence = {
      ftFound: !!ft,
      dayArchived: !!isArchived.get(r.date),
      legs: legsFor(ft?.id, r.date),
      twins: twinsOf(r.code).map((t) => ({ code: t.code, legs: legsFor(t.id, r.date) })),
      sunday: isSunday ? sunday.filter((s) => s.driver_id === ft?.id && s.work_date === r.date).map((s) => s.shift ?? "") : null,
      leave: (leave ?? []).filter((e) => e.driver_id === ft?.id)
        .map((e) => ({ e, c: coverageOnDate(e, r.date) })).filter(({ c }) => c.covers)
        .map(({ e, c }) => ({ label: c.timeLabel ? `${e.loai_nghi} ${c.timeLabel}` : e.loai_nghi, wholeDay: !c.timeLabel })),
    };
    const verdict = checkOvertime(r, ev, today);
    const clash = clashes.get(r.id);
    if (clash && verdict.status !== "unchecked") {
      verdict.checks.push({ level: "bad", text: `Trùng giờ với đơn khác cùng ngày (${clash.map((c) => `${c.from}–${c.to}`).join(", ")})` });
      verdict.status = "bad";
    }
    if (leave === null && verdict.status !== "unchecked") {
      verdict.checks.push({ level: "warn", text: "Không đọc được danh sách nghỉ phép — chưa kiểm ngày nghỉ" });
      if (verdict.status === "ok") verdict.status = "warn";
    }
    return { ...r, verdict, rev: revOf(r, verdict) };
  });
}
