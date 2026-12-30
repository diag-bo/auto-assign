"use client";

/**
 * Master Setup → "Ca làm từ Fleet": full-time drivers' planned weekly shifts, grouped
 * by identical week so the whole roster reads in a dozen lines. Each change is
 * effective-dated (Áp dụng từ), a handoff moves one driver's week to another, the
 * month's "Bảng phân ca tổng hợp" downloads for MISA, and the last comparison with
 * MISA sits on top. The plan never writes Lịch ca: MISA stays the truth.
 * Fetches only while the tab is open.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRightLeft, CalendarRange, ChevronDown, ChevronRight, Download, Loader2, Pencil, Plus, RefreshCw, Save, History, Search, Upload, UserMinus, X } from "lucide-react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import {
  addDays, clearedCodes, editWeekDay, fmtDay, groupByWeek, dmy, hasMisaCode, isMisaShift, leadDay, MISA_SHIFTS, misaWorkbook, personName, monthBounds, planOn, WEEK_ORDER, WEEKDAY_SHORT, weekError, weekLabel,
  type FtDay, type FtFinding, type FtPlan,
} from "@/lib/ft-plan";
import { byKind, findingSteps, findingText } from "@/lib/ft-plan-text";
import { employmentOf } from "@/lib/driver-label";
import { foldName } from "@/lib/driver-cell";
import { openRange } from "@/lib/pay-corrections";
import { DriverCombobox } from "./driver-combobox";

type FtDriver = { driver_id: string; employee_code: string; name: string };
type Check = { checked_at: string; range_from: string; range_to: string; findings: FtFinding[] };
type MisaPush = { month: string; drivers: number; total: number | null; valid: number | null; invalid: number | null;
  errors: { row: number | null; code: string | null; message: string }[]; imported: boolean; import_error: string | null;
  conflicts?: MisaConflict[]; findings: FtFinding[] | null; skipped?: string; no_code?: string[]; cleared?: string[]; passed?: string[] };
/** What a written month went past, in a few words ("ghi đè ca có sẵn"). */
const passedText = (codes?: string[]) => {
  const words = [...new Set((codes ?? []).map((c) => c === "IMPORT_EXISTING_OVERLAP" ? "ghi đè ca có sẵn" : c === "OVER_RANGE_STANDARD" ? "vượt công chuẩn"
    : c === "IMPORT_MIN_REST_HOURS" ? "nghỉ giữa ca ngắn" : c))];
  return words.length ? ` (${words.join(", ")})` : "";
};
/** "2027-03" → "03/2027". */
const monthLabel = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
type MisaConflict = { code: string; blocking: boolean; employees: { code: string | null; name: string | null }[]; more: number; hours?: number; message?: string | null };

/** What MISA's import objected to, in the words of its own popups. */
const conflictText = (c: MisaConflict) =>
  c.code === "IMPORT_EXISTING_OVERLAP" ? "Trùng với ca đã phân sẵn trong MISA"
  : c.code === "IMPORT_MIN_REST_HOURS" ? `Nghỉ giữa hai ca dưới ${c.hours ?? 12} giờ`
  : c.code === "OVER_RANGE_STANDARD" ? "Vượt giờ công chuẩn"
  : c.code === "IMPORT_SELF_OVERLAP" ? "Hai ca trong file chồng giờ nhau"
  : `MISA báo ${c.code}${c.message ? `: ${c.message}` : ""}`;

/** A saved change being written to MISA for just the people it touched. */
type Sync = { codes: string[]; from: string; past?: boolean; label: string; busy: boolean; code: string; result: MisaPush[] | null; nothing: string | null; error: string | null };

type Data = { plans: FtPlan[]; drivers: FtDriver[]; holidays: { date: string; name: string }[]; check: Check | null };

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
/** Earliest day "Ghi lên MISA" may rewrite: the pay period payroll can still touch (previous one until the 25th). */
const openFrom = () => openRange(today()).from;
const input = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
const btn = "inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50";
const primary = "inline-flex h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";

async function loadPlanData(compare = false): Promise<Data> {
  const res = await fetch(`/api/ft-plan${compare ? "?compare=1" : ""}`, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as Data;
}
const expectedOf = (plans: FtPlan[], code: string) => plans.filter((p) => p.employee_code === code).map((p) => [p.id, p.revision]);
async function postPlan(body: Record<string, unknown>) {
  const res = await fetch("/api/ft-plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
}

/**
 * "B takes A's shift from `from`": B gets A's week (and unit/position), A's week
 * ends the day before — one transaction. Shared with Config → "Thay tài xế".
 * Both people are named by driver id or plan code and resolved against a fresh
 * load, so a driver with no MISA code yet (planned as `driver:<uuid>`) works too.
 * Returns null when A has no plan in force on that date (nothing to hand over),
 * else whether B can go to MISA yet.
 */
export async function handOffShift(src: { code?: string; driver_id?: string }, toDriverId: string, from: string): Promise<{ misa: boolean; name: string; codes: string[] } | null> {
  const { plans, drivers } = await loadPlanData();
  const to = drivers.find((d) => d.driver_id === toDriverId);
  if (!to) throw new Error("Tài xế nhận ca không phải tài xế FT đang hoạt động");
  const fromCode = src.code ?? plans.find((p) => p.driver_id === src.driver_id)?.employee_code
    ?? drivers.find((d) => d.driver_id === src.driver_id)?.employee_code;
  const cur = fromCode ? planOn(plans.filter((p) => p.employee_code === fromCode), from) : null;
  if (!fromCode || !cur) return null;
  if (fromCode === to.employee_code) throw new Error("Hai tài xế trùng nhau");
  await postPlan({ employee_code: to.employee_code, driver_id: to.driver_id, from, days: cur.days,
    expected: expectedOf(plans, to.employee_code), note: `Nhận ca của ${cur.full_name}`,
    handoff: { employee_code: fromCode, expected: expectedOf(plans, fromCode) } });
  return { misa: hasMisaCode(to.employee_code), name: shortName(to.name), codes: [fromCode, to.employee_code] };
}
const shortName = personName;
const NO_CODE_HINT = "chưa có mã nhân viên MISA (DC…), nên chưa gửi được MISA. Khi HR tạo người này trong MISA, lần đồng bộ MISA sau (hoặc bấm Kiểm tra lại) tự gán mã theo tên và nối lịch";

function downloadMisaFile(plans: FtPlan[], holidays: Set<string>, from: string, to: string, activeCodes: Set<string>) {
  const { wb, rows, noCode, fileName } = misaWorkbook(plans, holidays, from, to, clearedCodes(plans, from, activeCodes));
  XLSX.writeFile(wb, fileName);
  return { rows: rows.length, noCode };
}

/** The week editor: Monday first, each day "Nghỉ" or one of MISA's own shifts. */
function WeekEditor({ days, onChange, disabled }: { days: FtDay[]; onChange: (d: FtDay[]) => void; disabled: boolean }) {
  const set = (i: number, v: FtDay) => onChange(editWeekDay(days, i, v));
  const lead = leadDay(days);
  return (
    <div className="flex flex-col gap-1.5">
    {lead >= 0 && <p className="text-xs text-slate-700">Đổi ca {WEEKDAY_SHORT[lead]} thì các ngày làm khác đổi theo; sau đó sửa riêng từng ngày nếu cần.</p>}
    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
      {WEEK_ORDER.map((i) => {
        const d = days[i];
        return (
          <div key={i} className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1.5">
            <label className="flex w-12 shrink-0 items-center gap-1 text-sm font-medium text-slate-800">
              <input type="checkbox" checked={!!d} disabled={disabled} onChange={(e) => set(i, e.target.checked ? { ...(days[lead] ?? { start: "08:00", end: "17:00" }) } : null)} />
              {WEEKDAY_SHORT[i]}
            </label>
            {d ? (
              <select aria-label={`Ca ${WEEKDAY_SHORT[i]}`} disabled={disabled} value={`${d.start}-${d.end}`}
                className={`${input} min-w-0 flex-1 tabular-nums ${isMisaShift(d) ? "" : "border-red-500 text-red-700"}`}
                onChange={(e) => { const [start, end] = e.target.value.split("-"); set(i, { start, end }); }}>
                {/* A saved shift MISA does not have stays visible, but cannot be picked again. */}
                {!isMisaShift(d) && <option value={`${d.start}-${d.end}`} disabled>{fmtDay(d)} (MISA không có)</option>}
                {MISA_SHIFTS.map((s) => <option key={`${s.start}-${s.end}`} value={`${s.start}-${s.end}`}>{fmtDay(s)}</option>)}
              </select>
            ) : <span className="text-sm text-slate-500">Nghỉ</span>}
          </div>
        );
      })}
    </div>
    </div>
  );
}

type Edit =
  | { mode: "week"; code: string; driver_id: string | null; name: string; days: FtDay[]; from: string }
  | { mode: "add"; driver_id: string; days: FtDay[]; from: string }
  | { mode: "end"; code: string; name: string; from: string }
  | { mode: "handoff"; code: string; name: string; to: string; from: string };

export function FtPlanPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // result: one entry per month of the last run; applied = that run was a real push.
  const [push, setPush] = useState<{ busy: boolean; code: string; result: MisaPush[] | null; applied: boolean; error: string | null }>({ busy: false, code: "", result: null, applied: false, error: null });
  const [viewDate, setViewDate] = useState(today);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<Edit | null>(null);
  const [month, setMonth] = useState(() => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1, 1); return d.toISOString().slice(0, 7); });
  const [toMonth, setToMonth] = useState(month);
  const lastMonth = toMonth < month ? month : toMonth;
  const [showCheck, setShowCheck] = useState(false);
  const [query, setQuery] = useState("");
  const editorRef = useRef<HTMLElement>(null);
  // "Ghi luôn vào MISA": the saved change, for just the people it touches, straight to MISA.
  const [writeMisa, setWriteMisa] = useState(true);
  const [sync, setSync] = useState<Sync | null>(null);
  // "Ghi lên MISA" on one person of the plan-vs-MISA list: that person, from a date, any month.
  const [fix, setFix] = useState<{ code: string; name: string; from: string; misa: string } | null>(null);
  const syncRef = useRef<HTMLElement>(null);

  const reload = useCallback(async (compare = false) => {
    setBusy(true); setError(null);
    try { setData(await loadPlanData(compare)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const groups = useMemo(() => (data ? groupByWeek(data.plans, viewDate) : []), [data, viewDate]);
  const holidays = useMemo(() => new Set(data?.holidays.map((h) => h.date) ?? []), [data]);
  const planned = useMemo(() => new Set(data ? groupByWeek(data.plans, viewDate).flatMap((g) => g.people.map((p) => p.employee_code)) : []), [data, viewDate]);
  const unplanned = useMemo(() => (data?.drivers ?? []).filter((d) => !planned.has(d.employee_code)), [data, planned]);
  /** A later version already waiting for someone ("từ 01/03: …"). */
  const nextChange = (code: string) => data?.plans.filter((p) => p.employee_code === code && p.active_from > viewDate).sort((a, b) => a.active_from.localeCompare(b.active_from))[0];
  const endsOn = (code: string) => planOn(data?.plans.filter((p) => p.employee_code === code) ?? [], viewDate)?.active_to;

  /** Send the people a change touched to MISA, from `from`, through the last month
   *  pushed. `resume` keeps the months already done on screen ("Đẩy tiếp"). */
  const pushTargeted = async (codes: string[], from: string, label: string, code: string, opts: { skipConflicts?: boolean; resume?: boolean; past?: boolean } = {}) => {
    setSync((s) => ({ codes, from, past: opts.past, label, busy: true, code: "", result: opts.resume ? s?.result ?? null : null, nothing: null, error: null }));
    try {
      const r = await fetch("/api/ft-plan/misa", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ only: codes, from_date: from, apply: true, code, ...(opts.skipConflicts ? { skip_conflicts: true } : {}), ...(opts.past ? { past: true } : {}) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      const got = (j.months ?? []) as MisaPush[];
      setSync((s) => s && ({ ...s, busy: false, nothing: j.nothing ?? null,
        result: opts.resume && s.result && got.length ? [...s.result.filter((x) => x.month < got[0].month), ...got] : got }));
      if (got.some((x) => x.imported && !x.skipped)) toast.success(`Đã ghi vào MISA: ${label}`);
    } catch (e) { setSync((s) => s && ({ ...s, busy: false, error: e instanceof Error ? e.message : String(e) })); }
  };
  useEffect(() => { if (sync && !sync.busy) syncRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [sync]);

  const save = async () => {
    if (!data || !edit) return;
    setBusy(true);
    let touched: { codes: string[]; from: string; label: string } | null = null;
    try {
      if (edit.mode === "week" || edit.mode === "add") {
        const bad = weekError(edit.days);
        if (bad) throw new Error(bad);
        const drv = edit.mode === "add" ? data.drivers.find((d) => d.driver_id === edit.driver_id) : null;
        if (edit.mode === "add" && !drv) throw new Error("Chọn tài xế");
        const code = edit.mode === "add" ? drv!.employee_code : edit.code;
        await postPlan({ employee_code: code, driver_id: edit.mode === "add" ? edit.driver_id : edit.driver_id, from: edit.from, days: edit.days, expected: expectedOf(data.plans, code) });
        touched = { codes: [code], from: edit.from, label: `${edit.mode === "add" ? shortName(drv!.name) : edit.name} từ ${dmy(edit.from)}` };
      } else if (edit.mode === "end") {
        await postPlan({ employee_code: edit.code, from: addDays(edit.from, 1), days: null, expected: expectedOf(data.plans, edit.code) });
        touched = { codes: [edit.code], from: addDays(edit.from, 1), label: `xoá ca của ${edit.name} từ ${dmy(addDays(edit.from, 1))}` };
      } else {
        if (!edit.to) throw new Error("Chọn tài xế nhận ca");
        const done = await handOffShift({ code: edit.code }, edit.to, edit.from);
        if (!done) throw new Error("Tài xế này không có lịch vào ngày đó");
        if (!done.misa) toast.warning(`${done.name} ${NO_CODE_HINT}`, { duration: 12_000 });
        touched = { codes: done.codes, from: edit.from, label: `${done.name} nhận ca của ${edit.name} từ ${dmy(edit.from)}` };
      }
      toast.success(writeMisa ? "Đã lưu Ca làm từ Fleet — đang ghi vào MISA…" : "Đã lưu Ca làm từ Fleet — chưa ghi MISA");
      setEdit(null);
      await reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); setBusy(false); return; }
    setBusy(false);
    if (touched && writeMisa) await pushTargeted(touched.codes, touched.from, touched.label, "");
  };

  const exportMonth = () => {
    if (!data) return;
    const { from, to } = monthBounds(month);
    const n = downloadMisaFile(data.plans, holidays, from, to, new Set(data.drivers.map((d) => d.employee_code)));
    toast.success(`Đã xuất ${n.rows} tài xế cho tháng ${month.slice(5, 7)}/${month.slice(0, 4)}`);
    if (n.noCode.length) toast.warning(`Không có trong file: ${n.noCode.join(", ")} — ${NO_CODE_HINT}`);
  };

  /** Kiểm tra (apply false) or Đẩy for months `from`…lastMonth. A resumed push (from a
   *  later month) keeps the months already done on screen. */
  const pushToMisa = async (apply: boolean, skipConflicts = false, from = month) => {
    setPush((p) => ({ ...p, busy: true, error: null, ...(apply ? {} : { result: null }) }));
    try {
      const r = await fetch("/api/ft-plan/misa", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: from, to: lastMonth, ...(apply ? { apply, code: push.code, ...(skipConflicts ? { skip_conflicts: true } : {}) } : {}) }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      const got = (j.months ?? []) as MisaPush[];
      setPush((p) => ({ busy: false, code: "", applied: apply, error: null,
        result: apply && from !== month && p.result ? [...p.result.filter((x) => x.month < from), ...got] : got }));
      const done = got.filter((x) => x.imported).map((x) => monthLabel(x.month));
      if (apply && done.length) { toast.success(`Đã đẩy tháng ${done.join(", ")} lên MISA`); void reload(); }
    } catch (e) { setPush((p) => ({ ...p, busy: false, error: e instanceof Error ? e.message : String(e) })); }
  };
  const results = push.result && push.result[0]?.month <= month && push.result.at(-1)!.month >= lastMonth ? push.result : null;
  /** The month a push stopped at, and what can be done about it. */
  const stopped = push.applied ? results?.find((x) => !x.imported) ?? null : null;
  const canResume = stopped && (stopped.skipped ? !results!.some((x) => !x.imported && !x.skipped)
    : !!stopped.conflicts?.length && !stopped.conflicts.some((c) => c.blocking));
  const checkClean = !push.applied && !!results?.length && results.every((x) => !x.invalid && Number(x.valid) > 0 && !x.import_error);

  const findings = useMemo(() => data?.check?.findings ?? [], [data]);
  const byPerson = useMemo(() => {
    const m = new Map<string, FtFinding[]>();
    for (const f of findings) m.set(f.employee_code, [...(m.get(f.employee_code) ?? []), f]);
    return [...m.values()];
  }, [findings]);
  const monthHolidays = (data?.holidays ?? []).filter((h) => h.date.slice(0, 7) >= month && h.date.slice(0, 7) <= lastMonth);

  /** Search: name or staff code, accents folded; a group stays if anyone in it matches. */
  const q = foldName(query.trim());
  const shown = useMemo(() => (q ? groups.map((g) => ({ ...g, people: g.people.filter((p) => foldName(`${p.full_name} ${p.employee_code}`).includes(q)) })).filter((g) => g.people.length) : groups), [groups, q]);
  /** Drivers offered by a picker, labelled when MISA cannot take them yet. */
  const pickable = (list: FtDriver[]) => list.map((d) => ({ driver_id: d.driver_id, name: hasMisaCode(d.employee_code) ? d.name : `${d.name} (chưa có mã MISA)` }));
  const nameOf = (id: string, list: FtDriver[]) => pickable(list).find((d) => d.driver_id === id)?.name;

  // The editor opens beside the button that asked for it; bring it fully into view.
  const editKey = edit ? `${edit.mode}|${"code" in edit ? edit.code : ""}` : "";
  useEffect(() => { if (editKey) editorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [editKey]);

  const editor = edit && data && (
    <section ref={editorRef} className="scroll-mt-2 rounded-md border border-blue-300 bg-blue-50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          {edit.mode === "week" ? <><Pencil className="h-4 w-4" />Đổi ca: {edit.name}</> : edit.mode === "add" ? <><Plus className="h-4 w-4" />Thêm tài xế vào Ca làm từ Fleet</>
            : edit.mode === "end" ? <><UserMinus className="h-4 w-4" />Ngừng lịch: {edit.name}</> : <><ArrowRightLeft className="h-4 w-4" />Giao ca của {edit.name} cho tài xế khác</>}
        </h3>
        <button className="ml-auto rounded p-1 text-blue-900 hover:bg-blue-100" aria-label="Đóng" onClick={() => setEdit(null)}><X className="h-4 w-4" /></button>
      </div>
      <div className="flex flex-col gap-2">
        {edit.mode === "add" && (() => {
          const name = nameOf(edit.driver_id, unplanned);
          return <DriverCombobox max={1} drivers={pickable(unplanned)} names={name ? [name] : []} ariaLabel="Tài xế FT chưa có lịch" placeholder="Tìm tài xế FT chưa có lịch…"
            onChange={(_, d) => setEdit({ ...edit, driver_id: d?.driver_id ?? "" })} />;
        })()}
        {edit.mode === "handoff" && (() => {
          const list = data.drivers.filter((d) => d.employee_code !== edit.code);
          const name = nameOf(edit.to, list);
          const to = list.find((d) => d.driver_id === edit.to);
          return (
            <>
              <DriverCombobox max={1} drivers={pickable(list)} names={name ? [name] : []} ariaLabel="Tài xế nhận ca" placeholder="Tìm tài xế nhận ca…"
                onChange={(_, d) => setEdit({ ...edit, to: d?.driver_id ?? "" })} />
              {to && !hasMisaCode(to.employee_code) && (
                <p className="flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{shortName(to.name)} {NO_CODE_HINT}.
                </p>
              )}
            </>
          );
        })()}
        {(edit.mode === "week" || edit.mode === "add") && <WeekEditor days={edit.days} disabled={busy} onChange={(days) => setEdit({ ...edit, days })} />}
        <label className="text-sm text-slate-700">
          {edit.mode === "end" ? "Ngày làm cuối cùng" : "Áp dụng từ ngày"}
          <input type="date" className={`${input} ml-2`} value={edit.from} onChange={(e) => e.target.value && setEdit({ ...edit, from: e.target.value })} />
        </label>
        {edit.mode === "handoff" && <p className="text-sm text-blue-950">Tài xế nhận ca lấy nguyên tuần làm việc của {edit.name} từ ngày này; lịch của {edit.name} kết thúc ngày hôm trước. Với “Ghi luôn vào MISA”, ghi ngay kể cả giữa tháng: ca của {edit.name} từ ngày này được xoá và người nhận được ghi ca.</p>}
        <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={writeMisa} onChange={(e) => setWriteMisa(e.target.checked)} />
          <Upload className="h-4 w-4" />Ghi luôn vào MISA
          <span className="text-slate-500">{edit.mode === "handoff" ? `xoá ca của ${edit.name} và ghi ca người nhận` : "chỉ tài xế này"}, từ ngày áp dụng (không trước hôm nay) tới tháng cuối đã đẩy; ca có sẵn trong MISA bị ghi đè. Bỏ chọn = chỉ lưu lịch.</span>
        </label>
        <div className="flex gap-2">
          <button className={primary} disabled={busy} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{writeMisa ? "Lưu + ghi MISA" : "Lưu"}</button>
          <button className={btn} disabled={busy} onClick={() => setEdit(null)}>Huỷ</button>
        </div>
      </div>
    </section>
  );

  const syncStopped = sync?.result?.find((x) => !x.imported) ?? null;
  const syncResumeFrom = syncStopped && sync ? (syncStopped.month === sync.from.slice(0, 7) ? sync.from : `${syncStopped.month}-01`) : null;
  const syncCanSkip = !!syncStopped && !syncStopped.skipped && !!syncStopped.conflicts?.length && !syncStopped.conflicts.some((c) => c.blocking);
  const syncPanel = sync && (
    <section ref={syncRef} className="rounded-md border border-slate-300 bg-white p-3 text-sm text-slate-900">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold">{sync.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Ghi vào MISA: {sync.label}</h3>
        <button className="ml-auto rounded p-1 text-slate-700 hover:bg-slate-100" aria-label="Đóng" disabled={sync.busy} onClick={() => setSync(null)}><X className="h-4 w-4" /></button>
      </div>
      {sync.busy && <p className="text-slate-600">Đang gửi MISA từng tháng…</p>}
      {sync.error && <p className="text-red-700">{sync.error} — Ca làm từ Fleet đã lưu; có thể đẩy tháng đó ở trên.</p>}
      {sync.nothing && <p className="text-slate-700">{sync.nothing}</p>}
      {sync.result?.map((r) => (
        <div key={r.month} className="border-t border-slate-100 py-1">
          <span className="font-medium">Tháng {monthLabel(r.month)}: </span>
          {r.skipped ? <span className="text-slate-600">{r.skipped}</span>
            : r.imported ? <span className="text-emerald-800">đã ghi{passedText(r.passed)}{r.findings === null ? " (chưa đọc lại được)" : r.findings.length ? `, MISA đọc lại còn lệch ${r.findings.length} mục` : ", MISA đọc lại khớp"}</span>
            : r.conflicts?.length ? <span className="text-amber-900">MISA chưa ghi — {r.conflicts.map(conflictText).join("; ")}</span>
            : r.import_error ? <span className="text-red-700">MISA từ chối: {r.import_error}</span>
            : <span className="text-red-700">MISA báo {r.invalid}/{r.total} dòng lỗi{r.errors[0] ? `: ${r.errors[0].message}` : ""}</span>}
          {!!r.cleared?.length && <span className="text-slate-600"> · xoá ca: {r.cleared.join(", ")}</span>}
          {!!r.no_code?.length && <span className="text-amber-900"> · không gửi (chưa có mã MISA): {r.no_code.join(", ")}</span>}
        </div>
      ))}
      {!sync.busy && sync.result?.some((r) => r.imported && !r.skipped) && (
        <p className="mt-1 text-xs text-slate-600">Danh sách “Ca trong MISA khác Ca làm từ Fleet” chỉ đổi sau lần đồng bộ MISA tới (05:00, hoặc nút đồng bộ → MISA) rồi Kiểm tra lại.</p>
      )}
      {!sync.busy && syncStopped && (syncCanSkip || syncStopped.skipped) && syncResumeFrom && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>{syncCanSkip ? "Giống nút \"Tiếp tục\" của MISA, cho tháng này và các tháng sau:" : `Đẩy tiếp từ tháng ${monthLabel(syncStopped.month)}:`}</span>
          <button className={primary}
            onClick={() => void pushTargeted(sync.codes, syncResumeFrom, sync.label, sync.code, { skipConflicts: syncCanSkip, resume: true, past: sync.past })}>
            <Upload className="h-4 w-4" />{syncCanSkip ? "Vẫn đẩy, bỏ qua cảnh báo" : "Đẩy tiếp"}
          </button>
        </div>
      )}
    </section>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="mr-auto">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900"><CalendarRange className="h-4 w-4" />Ca làm từ Fleet (FT)</h2>
          <p className="text-sm text-slate-600">Kế hoạch gửi MISA. MISA vẫn là nguồn chính — lịch này không ghi vào Lịch ca.</p>
        </div>
        <label className="text-sm text-slate-700">Xem ngày
          <input type="date" className={`${input} ml-1`} value={viewDate} onChange={(e) => e.target.value && setViewDate(e.target.value)} />
        </label>
        <button className={btn} disabled={busy} onClick={() => reload()}><RefreshCw className="h-4 w-4" />Tải lại</button>
      </div>

      {error && <div className="flex items-center gap-2 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-800"><AlertTriangle className="h-4 w-4" />{error}</div>}
      {!data && !error && <div className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Đang tải…</div>}

      {data && (
        <>
          {/* Export for MISA */}
          <section className="flex flex-wrap items-end gap-2 rounded-md border border-slate-200 bg-slate-50 p-2">
            <label className="text-sm text-slate-700">Từ tháng
              <input type="month" className={`${input} ml-1`} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </label>
            <label className="text-sm text-slate-700">đến
              <input type="month" className={`${input} ml-1`} value={lastMonth} min={month} onChange={(e) => e.target.value && setToMonth(e.target.value)} />
            </label>
            <button className={primary} onClick={exportMonth} title={`Tải file MISA tháng ${monthLabel(month)}`}><Download className="h-4 w-4" />Tải file MISA</button>
            <button className={btn} disabled={push.busy} onClick={() => void pushToMisa(false)}>
              {push.busy && !push.applied ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Kiểm tra đẩy lên MISA
            </button>
            <span className="w-full text-xs text-slate-600">Ở đây là cả tháng, cho tháng chưa bắt đầu. Đổi giữa tháng: Đổi ca / Giao ca với “Ghi luôn vào MISA”, hoặc “Ghi lên MISA” cạnh một người trong khung “Ca trong MISA khác Ca làm từ Fleet”.</span>
            <span className="text-sm text-slate-600">
              {monthHolidays.length ? `Ngày lễ để trống: ${monthHolidays.map((h) => `${dmy(h.date)}${h.name ? ` (${h.name})` : ""}`).join(", ")}` : "Chưa có ngày lễ nào trong Ngày lễ cho các tháng này"}
            </span>
            {push.error && <p className="w-full text-sm text-red-700">{push.error}</p>}
            {results && (
              <div className="w-full space-y-2 rounded-md border border-slate-300 bg-white p-2 text-sm text-slate-900">
                {results.map((r) => (
                  <div key={r.month}>
                    <p className="font-semibold">Tháng {monthLabel(r.month)}</p>
                    {!!r.no_code?.length && (
                      <p className="flex items-start gap-1.5 text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Không gửi: {r.no_code.join(", ")} — {NO_CODE_HINT}.</p>
                    )}
                    {!!r.cleared?.length && <p className="text-slate-700">Gửi dòng trống (xoá ca trong MISA vì lịch đã kết thúc): {r.cleared.join(", ")}</p>}
                    {r.skipped ? (
                      <p className="text-slate-600">{r.skipped}</p>
                    ) : r.imported ? (
                      <p className="font-medium text-emerald-800">
                        Đã đẩy {r.drivers} tài xế lên MISA{passedText(r.passed)}.{" "}
                        {r.findings === null ? "Chưa đọc lại được MISA — bấm Kiểm tra lại sau."
                          : r.findings.length ? `MISA đọc lại còn lệch ${r.findings.length} mục:` : "MISA đọc lại khớp Ca làm từ Fleet."}
                      </p>
                    ) : r.conflicts?.length ? (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-2">
                        <p className="flex items-center gap-1.5 font-medium text-amber-900"><AlertTriangle className="h-4 w-4" />MISA chưa ghi gì. MISA cảnh báo:</p>
                        <ul className="mt-1 list-disc pl-5">
                          {r.conflicts.map((c, i) => {
                            const names = c.employees.map((e) => e.name || e.code).filter(Boolean);
                            const extra = c.more + Math.max(0, names.length - 12);
                            return (
                              <li key={i}>
                                <b>{conflictText(c)}</b>{c.blocking ? " (MISA chặn)" : ""}
                                {names.length > 0 && `: ${names.slice(0, 12).join(", ")}${extra ? ` và ${extra} người khác` : ""}`}
                              </li>
                            );
                          })}
                        </ul>
                        {r.conflicts.some((c) => c.blocking) && <p className="mt-1">MISA không cho nhập tiếp. Sửa Ca làm từ Fleet (hoặc ca trong MISA) rồi Kiểm tra lại.</p>}
                      </div>
                    ) : r.import_error ? (
                      <p className="font-medium text-red-700">MISA từ chối khi nhập: {r.import_error}</p>
                    ) : r.invalid ? (
                      <p className="font-medium text-red-700">MISA báo {r.invalid}/{r.total} dòng lỗi — chưa đẩy gì:</p>
                    ) : (
                      <p>MISA kiểm: {r.valid}/{r.total} dòng hợp lệ ({r.drivers} tài xế).</p>
                    )}
                    {!!r.errors.length && (
                      <ul className="mt-1 list-disc pl-5">{r.errors.map((e, i) => <li key={i}>{[e.code, e.row && `dòng ${e.row}`].filter(Boolean).join(" · ")} {e.message}</li>)}</ul>
                    )}
                    {!!r.findings?.length && (
                      <ul className="mt-1 list-disc pl-5">{r.findings.slice(0, 30).map((f, i) => (
                        <li key={i}><b>{f.full_name}</b> · {findingText(f)}</li>
                      ))}</ul>
                    )}
                  </div>
                ))}
                {checkClean && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2">
                    <span>Ô trống sẽ <b>xoá</b> ca trong MISA ngày đó.</span>
                    <button className={primary} disabled={push.busy} onClick={() => void pushToMisa(true)}>
                      {push.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      Đẩy lên MISA{results.length > 1 ? ` (${results.length} tháng)` : ""}
                    </button>
                  </div>
                )}
                {canResume && stopped && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2">
                    <span>{stopped.skipped ? `Đẩy tiếp từ tháng ${monthLabel(stopped.month)}:` : `Từ tháng ${monthLabel(stopped.month)}: giống nút "Tiếp tục" trên màn hình MISA, cho các tháng còn lại:`}</span>
                    <button className={primary} disabled={push.busy} onClick={() => void pushToMisa(true, !stopped.skipped, stopped.month)}>
                      {push.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {stopped.skipped ? "Đẩy tiếp" : "Vẫn đẩy, bỏ qua cảnh báo"}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Plan vs MISA */}
          <section className={`rounded-md border p-2 ${findings.length ? "border-amber-300 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <button className="flex items-center gap-1 text-sm font-semibold text-slate-900" onClick={() => setShowCheck((v) => !v)} aria-expanded={showCheck}>
                {showCheck ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                {data.check ? (findings.length ? `Ca trong MISA khác Ca làm từ Fleet: ${findings.length} chỗ, ${byPerson.length} tài xế` : "Khớp với MISA") : "Chưa kiểm tra với MISA"}
              </button>
              {data.check && <span className="text-sm text-slate-800">từ {dmy(data.check.range_from)} đến {dmy(data.check.range_to)} · kiểm tra lúc {new Date(data.check.checked_at).toLocaleString("vi-VN")}</span>}
              <button className={`${btn} ml-auto`} disabled={busy} onClick={() => { setShowCheck(true); void reload(true); }}><RefreshCw className="h-4 w-4" />Kiểm tra lại</button>
            </div>
            <p className="mt-1 text-xs text-slate-800">Sửa xong, danh sách này cập nhật ở lần đồng bộ MISA tới (05:00). Muốn thấy ngay: đồng bộ MISA rồi bấm “Kiểm tra lại”. Không tính ngày lễ và nghỉ phép.</p>
            {showCheck && byPerson.length > 0 && (
              <ul className="mt-2 divide-y divide-amber-200 text-sm">
                {byPerson.map((fs) => (
                  <li key={fs[0].employee_code} className="py-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{fs[0].full_name}</span> {hasMisaCode(fs[0].employee_code) && <span className="text-slate-500">{fs[0].employee_code}</span>}
                      {hasMisaCode(fs[0].employee_code) && fs[0].kind !== "not_in_plan" && fix?.code !== fs[0].employee_code && (
                        <button className={`${btn} ml-auto`} title="Ghi Ca làm từ Fleet của người này lên MISA từ một ngày — được cả giữa tháng"
                          onClick={() => setFix({ code: fs[0].employee_code, name: fs[0].full_name, misa: "",
                            from: [today(), ...fs.map((f) => f.date).filter((d): d is string => !!d)].sort().find((d) => d >= openFrom()) ?? today() })}>
                          <Upload className="h-4 w-4" />Ghi lên MISA
                        </button>
                      )}
                    </div>
                    {fix?.code === fs[0].employee_code && (
                      <div className="my-1 flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 p-2">
                        <label className="text-slate-700">Từ ngày
                          <input type="date" className={`${input} ml-1`} min={openFrom()} value={fix.from} onChange={(e) => e.target.value && setFix({ ...fix, from: e.target.value })} />
                        </label>
                        <button className={primary} disabled={fix.from < openFrom() || !!sync?.busy}
                          onClick={() => { const f = fix; setFix(null); void pushTargeted([f.code], f.from, `${shortName(f.name)} từ ${dmy(f.from)}`, "", { past: f.from < today() }); }}>
                          <Upload className="h-4 w-4" />Ghi
                        </button>
                        <button className={btn} onClick={() => setFix(null)}>Huỷ</button>
                        <span className="w-full text-xs text-slate-600">Chỉ người này, từ ngày đó tới tháng cuối đã đẩy, theo Ca làm từ Fleet — ngày Ca làm từ Fleet không có ca hoặc đã hết lịch được xoá trong MISA. Ca có sẵn trong MISA bị ghi đè. Người khác không bị đụng.</span>
                        {fix.from < today() && <span className="flex w-full items-center gap-1 text-xs font-medium text-amber-800"><History className="h-3.5 w-3.5" />Có cả ngày đã qua (kỳ lương chưa chốt, sớm nhất {dmy(openFrom())}): ca trong MISA những ngày đó sẽ thay theo Ca làm từ Fleet.</span>}
                      </div>
                    )}
                    {byKind(fs).map((g) => (
                      <div key={g.kind} className="mt-1">
                        <ul className="ml-4 list-disc text-slate-900">
                          {g.items.slice(0, 8).map((f, i) => (
                            <li key={i}>{findingText(f)}
                              {f.kind === "no_code" && f.misa && <b> MISA có nhiều người cùng tên ({f.misa}): ghi đúng mã vào tên Cartrack.</b>}</li>
                          ))}
                          {g.items.length > 8 && <li>… và {g.items.length - 8} ngày nữa</li>}
                        </ul>
                        <div className="ml-4 mt-0.5 text-slate-700">
                          <span className="font-semibold">Cần làm:</span>
                          <ul className="ml-4 list-[circle]">{findingSteps(g.kind).map((t) => <li key={t}>{t}</li>)}</ul>
                        </div>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Groups — the editor opens right under the row that asked for it */}
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto text-sm font-semibold text-slate-900">{groups.reduce((n, g) => n + g.people.length, 0)} tài xế · {groups.length} mẫu ca ngày {dmy(viewDate)}</h3>
            <label className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input type="search" className={`${input} w-60 pl-8`} placeholder="Tìm tài xế (tên hoặc mã)" aria-label="Tìm tài xế"
                value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button className={btn} onClick={() => setEdit({ mode: "add", driver_id: "", from: viewDate, days: [null, ...Array(6).fill({ start: "08:00", end: "17:00" })] })}>
              <Plus className="h-4 w-4" />Thêm tài xế{unplanned.length ? ` (${unplanned.length} chưa có lịch)` : ""}
            </button>
          </div>
          {syncPanel}
          {edit?.mode === "add" && editor}
          {q && !shown.length && <p className="text-sm text-slate-600">Không có tài xế nào khớp “{query}” trong lịch ngày {dmy(viewDate)}.</p>}
          <ul className="flex flex-col gap-2">
            {shown.map((g) => {
              // A search opens every group it found someone in.
              const isOpen = q ? true : open.has(g.key);
              return (
                <li key={g.key} className="rounded-md border border-slate-200 bg-white">
                  <button className="flex w-full items-center gap-2 px-3 py-2 text-left" aria-expanded={isOpen} disabled={!!q}
                    onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}>
                    {isOpen ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                    <span className="font-medium text-slate-900">{g.label}</span>
                    <span className="ml-auto rounded-full bg-slate-100 px-2 text-sm text-slate-700">{g.people.length} tài xế</span>
                  </button>
                  {isOpen && (
                    <ul className="divide-y divide-slate-100 border-t border-slate-100">
                      {g.people.map((p) => {
                        const next = nextChange(p.employee_code), end = endsOn(p.employee_code);
                        const editing = !!edit && edit.mode !== "add" && edit.code === p.employee_code;
                        return (
                          <li key={p.employee_code} className={editing ? "bg-blue-50/40" : undefined}>
                            <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                              {hasMisaCode(p.employee_code)
                                ? <span className="w-20 text-slate-500">{p.employee_code}</span>
                                : <span className="inline-flex w-fit items-center gap-1 rounded bg-amber-100 px-1.5 text-amber-900" title={`Không gửi MISA: ${NO_CODE_HINT}`}><AlertTriangle className="h-3.5 w-3.5" />Chưa có mã MISA</span>}
                              <span className="min-w-40 font-medium text-slate-900">{p.full_name}</span>
                              <span className="text-slate-600">từ {dmy(p.active_from)}</span>
                              {end && <span className="rounded bg-slate-100 px-1.5 text-slate-700">đến {dmy(end)}</span>}
                              {next && <span className="rounded bg-blue-100 px-1.5 text-blue-900">từ {dmy(next.active_from)}: {weekLabel(next.days)}</span>}
                              <span className="ml-auto flex gap-1">
                                <button className={btn} aria-pressed={editing && edit?.mode === "week"} onClick={() => setEdit({ mode: "week", code: p.employee_code, driver_id: p.driver_id, name: p.full_name, days: p.days, from: viewDate })}><Pencil className="h-4 w-4" />Đổi ca</button>
                                <button className={btn} aria-pressed={editing && edit?.mode === "handoff"} onClick={() => setEdit({ mode: "handoff", code: p.employee_code, name: p.full_name, to: "", from: viewDate })}><ArrowRightLeft className="h-4 w-4" />Giao ca</button>
                                <button className={btn} aria-pressed={editing && edit?.mode === "end"} onClick={() => setEdit({ mode: "end", code: p.employee_code, name: p.full_name, from: viewDate })}><UserMinus className="h-4 w-4" />Ngừng</button>
                              </span>
                            </div>
                            {editing && <div className="px-3 pb-2">{editor}</div>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-slate-500">Mỗi thay đổi có ngày áp dụng; ngày trước đó giữ nguyên. Danh sách ca lấy từ Danh mục ca của MISA (22/12/2026; ca MISA mang sẵn giờ nghỉ trưa) — HR thêm ca mới trong MISA thì báo để thêm vào đây. {fmtDay(null)} = không có ca.</p>
        </>
      )}
    </div>
  );
}

const codeOf = (label: string) => /\b(DC[A-Z0-9]+)\b/.exec(label)?.[1] ?? null;
/** Both labels are full-time accounts (DC…, a new hire's "DCBU" too) and not the
 *  same one — the only case a handoff applies to. */
export const isFtHandoff = (fromLabel: string, toLabel: string) =>
  employmentOf(fromLabel) === "full-time" && employmentOf(toLabel) === "full-time" && fromLabel !== toLabel;

/**
 * Shown after Config → "Thay tài xế" moved a full-time driver's rules to another
 * full-time driver: offer to move the Ca làm từ Fleet week too, from a chosen date.
 * "Bỏ qua" changes nothing — routes and shifts are separate decisions.
 */
export function ShiftHandoffPrompt({ fromLabel, toLabel, fromDriverId, toDriverId, onClose }: { fromLabel: string; toLabel: string; fromDriverId?: string; toDriverId: string; onClose: () => void }) {
  const [from, setFrom] = useState(() => addDays(today(), 1));
  const [busy, setBusy] = useState(false);
  // A real staff code finds the plan even when the config carries no driver id.
  const fromCode = codeOf(fromLabel);
  const src = fromDriverId ? { driver_id: fromDriverId } : hasMisaCode(fromCode ?? "") ? { code: fromCode! } : {};
  const go = async () => {
    setBusy(true);
    try {
      const done = await handOffShift(src, toDriverId, from);
      if (done) {
        toast.success(`${shortName(toLabel)} nhận ca của ${shortName(fromLabel)} từ ${dmy(from)} — nhớ đẩy lại MISA`);
        if (!done.misa) toast.warning(`${done.name} ${NO_CODE_HINT}`, { duration: 12_000 });
        onClose();
      } else toast.error(`${shortName(fromLabel)} không có ca vào ${dmy(from)} — kiểm tra trong Ca làm từ Fleet`);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <div role="dialog" aria-label="Chuyển ca" className="flex flex-wrap items-center gap-2 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-950">
      <ArrowRightLeft className="h-4 w-4 shrink-0" />
      <span>Chuyển ca của <b>{shortName(fromLabel)}</b> cho <b>{shortName(toLabel)}</b> trong Ca làm từ Fleet, từ ngày</span>
      <input type="date" className={input} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
      <button className={primary} disabled={busy} onClick={go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Chuyển ca</button>
      <button className={btn} disabled={busy} onClick={onClose}>Bỏ qua</button>
    </div>
  );
}
