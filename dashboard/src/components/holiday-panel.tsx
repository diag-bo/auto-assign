"use client";

/**
 * Lương → "Ngày lễ": the public holidays hours are multiplied on, and for each
 * one, every driver who worked it. PT lines are Lương PT's own hours (×3 already
 * applied); FT lines are a record — first to last activity — to match against
 * the overtime filed in MISA. Each holiday can offer named shifts (half-hour
 * from–to) that drivers pick from when they sign up in Thu Nhập. Fetches only
 * while the tab is open.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarPlus, Check, Clock, Download, Hand, Loader2, PartyPopper, Plus, Save, X } from "lucide-react";
import type { HolidaySignup, HolidayWorker } from "@/app/api/pay/holidays/route";
import { checkHolidayShifts, MAX_HOLIDAY_SHIFTS, shiftKey, windowsText, type HolidayShift } from "@/lib/shift-day";
import { PatternTimeSelect } from "./pattern-time-select";

interface Holiday { holiday_date: string; name: string; multiplier: number; shifts?: HolidayShift[] }
interface Data {
  holidays: Holiday[]; misa_suggestions: { holiday_date: string; name: string }[]; pending: Record<string, number>;
  date?: string; multiplier?: number; workers?: HolidayWorker[]; signups?: HolidaySignup[];
}

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const hm = (mins: number) => `${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, "0")}`;
const vnd = new Intl.NumberFormat("vi-VN");
const input = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600";
const btn = "inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50";

function csv(date: string, rows: HolidayWorker[]) {
  const head = ["Ngày", "Mã NV", "Tài xế", "Loại", "Lịch ca", "Chấm công vào", "Chấm công ra", "Chuyến đầu", "Chuyến cuối", "Số chuyến", "Km", "Giờ làm (phút)", "Giờ tính lương (phút)", "Tiền giờ (đ)", "Ghi chú"];
  const cell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((r) => [dmy(date), r.code, r.name, r.kind, r.shift, r.tap_in, r.tap_out, r.first_task, r.last_task, r.jobs, r.km,
    r.clocked, r.paid_mins, r.hour_pay, [r.no_shift && "Không ca", r.corrected && "Cập nhật công"].filter(Boolean).join("; ")].map(cell).join(","));
  const blob = new Blob(["﻿" + [head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `ngay-le-${date}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function HolidayPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [newName, setNewName] = useState("");

  const load = useCallback(async (date: string | null) => {
    setError(null);
    const res = await fetch(`/api/pay/holidays${date ? `?date=${date}` : ""}`, { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    return body as Data;
  }, []);

  // First open: the list, then the latest holiday that has already started.
  useEffect(() => {
    let current = true;
    load(null).then((d) => {
      if (!current) return;
      setData(d);
      const last = [...d.holidays].reverse().find((h) => h.holiday_date <= today());
      if (last) setPicked(last.holiday_date);
    }).catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => { current = false; };
  }, [load]);

  useEffect(() => {
    if (!picked) return;
    let current = true;
    setData((d) => d && { ...d, workers: undefined, date: picked });
    load(picked).then((d) => current && setData(d)).catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => { current = false; };
  }, [picked, load]);

  const write = async (method: "POST" | "DELETE" | "PATCH" | "PUT", body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/pay/holidays", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
      setData(await load(picked));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally { setBusy(false); }
  };

  const workers = data?.date === picked ? data?.workers : undefined;
  const pt = workers?.filter((w) => w.kind === "PT") ?? [];
  const ft = workers?.filter((w) => w.kind !== "PT") ?? [];
  const picking = data?.holidays.find((h) => h.holiday_date === picked);
  const offered = picking?.shifts ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <PartyPopper className="size-5 text-indigo-700" aria-hidden />
        <h2 className="text-base font-semibold text-slate-900">Ngày lễ</h2>
        {!data && !error && <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" aria-label="Đang tải" />}
      </div>
      <p className="text-xs text-slate-600">
        Giờ làm ngày lễ được nhân hệ số (mặc định ×3). PT: tính sẵn trong Lương PT. FT: giờ từ lúc vào ca hoặc chuyến đầu đến lúc ra ca hoặc chuyến cuối, để đối chiếu với Tăng ca trên MISA.
      </p>
      {error && <p role="alert" className="text-sm text-red-800">Lỗi: {error}</p>}

      {data && (
        <section aria-label="Danh sách ngày lễ" className="flex shrink-0 flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3">
          <ul className="flex flex-wrap gap-1.5">
            {data.holidays.map((h) => (
              <li key={h.holiday_date} className={`flex items-center rounded-full border text-xs ${picked === h.holiday_date ? "border-indigo-600 bg-indigo-50 text-indigo-900" : "border-slate-300 text-slate-800"}`}>
                <button type="button" aria-pressed={picked === h.holiday_date} onClick={() => setPicked(h.holiday_date)} className="py-1 pl-3 pr-1.5 tabular-nums">
                  {dmy(h.holiday_date)}{h.name && ` · ${h.name}`} · ×{h.multiplier}
                  {data.pending[h.holiday_date] > 0 && (
                    <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900" title="Đăng ký chờ duyệt">
                      <Hand className="size-3" aria-hidden />{data.pending[h.holiday_date]}<span className="sr-only"> đăng ký chờ duyệt</span>
                    </span>
                  )}
                </button>
                <button type="button" aria-label={`Xoá ngày lễ ${dmy(h.holiday_date)}`} disabled={busy}
                  onClick={() => write("DELETE", { date: h.holiday_date })} className="grid size-6 place-items-center rounded-full text-slate-500 hover:bg-red-50 hover:text-red-700">
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
            {!data.holidays.length && <li className="text-xs text-slate-600">Chưa có ngày lễ nào.</li>}
          </ul>
          {data.misa_suggestions.length > 0 && (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-amber-900">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> MISA ghi ngày lễ chưa có trong danh sách:
              {data.misa_suggestions.map((s) => (
                <button key={s.holiday_date} type="button" disabled={busy} onClick={() => write("POST", { date: s.holiday_date, name: s.name })}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 tabular-nums hover:bg-amber-100">
                  <CalendarPlus className="size-3.5" aria-hidden /> {dmy(s.holiday_date)}{s.name && ` · ${s.name}`}
                </button>
              ))}
            </p>
          )}
          <form className="flex flex-wrap items-center gap-2" onSubmit={async (e) => {
            e.preventDefault();
            if (await write("POST", { date: newDate, name: newName })) { setPicked(newDate); setNewDate(""); setNewName(""); }
          }}>
            <label className="sr-only" htmlFor="holiday-date">Ngày</label>
            <input id="holiday-date" type="date" required value={newDate} onChange={(e) => setNewDate(e.target.value)} className={input} />
            <label className="sr-only" htmlFor="holiday-name">Tên ngày lễ</label>
            <input id="holiday-name" placeholder="Tên (vd. Tết Nguyên đán)" value={newName} onChange={(e) => setNewName(e.target.value)} className={`${input} w-56`} />
            <button type="submit" disabled={busy || !newDate} className={btn}><CalendarPlus className="size-4" aria-hidden /> Thêm ngày lễ</button>
          </form>
        </section>
      )}

      {picking && (
        <ShiftEditor key={`${picking.holiday_date}:${JSON.stringify(offered)}`} shifts={offered} busy={busy}
          taken={signupCounts(data?.date === picking.holiday_date ? data?.signups : undefined)}
          onSave={(shifts) => write("PUT", { date: picking.holiday_date, shifts })} />
      )}

      {picked && workers && (data?.signups?.length ?? 0) > 0 && (
        <section aria-label="Đăng ký làm ngày lễ" className="shrink-0 rounded-lg border border-slate-200 bg-white p-3">
          <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Hand className="size-4 text-amber-700" aria-hidden /> Tài xế đăng ký làm</h3>
          <p className="mb-2 text-xs text-slate-600">Duyệt = ghi giờ đăng ký vào Lịch ca ngày này (thay ca cũ của ngày), Lương PT tính ×{picking?.multiplier ?? 3}.</p>
          <ul className="divide-y divide-slate-100 text-xs">
            {data!.signups!.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-40 font-medium text-slate-900">{s.driver_name ?? s.driver_id.slice(0, 8)}</span>
                <span className="tabular-nums text-slate-800">
                  {s.shifts?.length
                    ? s.shifts.map((x) => <span key={shiftKey(x)} className="mr-2"><span className="font-medium">{x.name}</span> {x.start}–{x.end}</span>)
                    : windowsText(s.windows)}
                </span>
                {s.note && <span className="text-slate-600">“{s.note}”</span>}
                {s.status === "pending" ? (
                  <span className="ml-auto flex gap-1.5">
                    <button type="button" disabled={busy} onClick={() => write("PATCH", { id: s.id, action: "approve" })}
                      className="inline-flex h-8 items-center gap-1 rounded-md bg-indigo-600 px-2.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"><Check className="size-3.5" aria-hidden /> Duyệt</button>
                    <button type="button" disabled={busy} onClick={() => { const note = prompt("Lý do không duyệt (không bắt buộc)"); if (note !== null) void write("PATCH", { id: s.id, action: "reject", note }); }}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 px-2.5 font-medium text-slate-800 hover:bg-red-50 hover:text-red-800 disabled:opacity-50"><X className="size-3.5" aria-hidden /> Không duyệt</button>
                  </span>
                ) : (
                  <span className={`ml-auto rounded px-1.5 py-0.5 font-semibold ${s.status === "approved" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>
                    {s.status === "approved" ? "Đã duyệt" : "Không duyệt"}{s.decided_by && ` · ${s.decided_by}`}{s.decision_note && ` · ${s.decision_note}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {picked && (
        <section aria-label="Tài xế làm ngày lễ" className="shrink-0 overflow-x-auto rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900 tabular-nums">
              {dmy(picked)}{picking?.name && ` · ${picking.name}`} · ×{picking?.multiplier ?? 1}
            </h3>
            {workers && <span className="text-xs text-slate-600">{pt.length} PT · {ft.length} FT đi làm</span>}
            {!workers && !error && <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" aria-label="Đang tải" />}
            {workers && workers.length > 0 && (
              <button type="button" onClick={() => csv(picked, workers)} className={`${btn} ml-auto`}><Download className="size-4" aria-hidden /> Tải CSV</button>
            )}
          </div>
          {workers && picked > today() && <p className="text-xs text-slate-600">Ngày này chưa tới.</p>}
          {workers && picked <= today() && workers.length === 0 && <p className="text-xs text-slate-600">Không có tài xế nào chấm công hoặc chạy chuyến ngày này (hoặc ngày chưa được lưu, thường xong trong đêm).</p>}
          {workers && workers.length > 0 && (
            <table className="w-full min-w-[52rem] text-xs tabular-nums">
              <thead className="text-slate-600">
                <tr className="border-b border-slate-200">
                  {["Tài xế", "Loại", "Lịch ca", "Vào", "Ra", "Chuyến đầu", "Chuyến cuối", "Chuyến"].map((h) => (
                    <th scope="col" key={h} className="py-1.5 pr-3 text-left font-semibold">{h}</th>
                  ))}
                  <th scope="col" className="pr-3 text-right font-semibold">Giờ làm</th>
                  <th scope="col" className="pr-3 text-right font-semibold">Giờ tính lương</th>
                  <th scope="col" className="text-right font-semibold">Tiền giờ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {workers.map((w) => (
                  <tr key={w.driver_id}>
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                      {w.name}
                      {(w.no_shift || w.corrected) && (
                        <span className="block text-[11px] text-amber-800">{[w.no_shift && "Không ca: chưa tính giờ", w.corrected && "Cập nhật công"].filter(Boolean).join(" · ")}</span>
                      )}
                    </th>
                    <td className="py-1.5 pr-3">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${w.kind === "PT" ? "bg-sky-100 text-sky-900" : "bg-slate-100 text-slate-800"}`}>{w.kind}</span>
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{w.shift || "–"}</td>
                    <td className="py-1.5 pr-3">{w.tap_in ?? "–"}</td>
                    <td className="py-1.5 pr-3">{w.tap_out ?? "–"}</td>
                    <td className="py-1.5 pr-3">{w.first_task ?? "–"}</td>
                    <td className="py-1.5 pr-3">{w.last_task ?? "–"}</td>
                    <td className="py-1.5 pr-3">{w.jobs}</td>
                    <td className="py-1.5 pr-3 text-right">{w.clocked ? hm(w.clocked) : "–"}</td>
                    <td className="py-1.5 pr-3 text-right">{w.paid_mins != null ? hm(w.paid_mins) : <span className="text-slate-500">MISA</span>}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">{w.hour_pay != null ? `${vnd.format(w.hour_pay)}đ` : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * The shifts a holiday offers drivers: usually one per site (name + from–to on
 * the half hour), overlapping freely. Drivers pick one in Thu Nhập (two if at
 * different times); with none set they type their own hours. Beside each shift:
 * how many drivers signed up for it.
 * Changing the list never touches sign-ups already sent: those keep their hours.
 */
/** Pending + approved sign-ups per shift (by shiftKey), to see which sites are covered. */
function signupCounts(signups: HolidaySignup[] | undefined) {
  const m = new Map<string, number>();
  for (const s of signups ?? []) if (s.status !== "rejected") for (const x of s.shifts ?? []) m.set(shiftKey(x), (m.get(shiftKey(x)) ?? 0) + 1);
  return m;
}

function ShiftEditor({ shifts, busy, onSave, taken }: { shifts: HolidayShift[]; busy: boolean; taken: Map<string, number>; onSave: (shifts: HolidayShift[]) => Promise<boolean> }) {
  const [rows, setRows] = useState<HolidayShift[]>(shifts.length ? shifts.map((s) => ({ ...s })) : []);
  const dirty = JSON.stringify(rows) !== JSON.stringify(shifts);
  const bad = checkHolidayShifts(rows);
  const set = (i: number, k: keyof HolidayShift, v: string) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const complete = rows.every((r) => r.name.trim() && r.start && r.end);
  return (
    <section aria-label="Ca làm ngày lễ" className="shrink-0 rounded-lg border border-slate-200 bg-white p-3">
      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Clock className="size-4 text-indigo-700" aria-hidden /> Ca làm ngày lễ</h3>
      <p className="mb-2 text-xs text-slate-600">
        Mỗi ca thường là một điểm và giờ làm (vd. Q1 07:00–15:00, D003 07:00–12:00). Tài xế chọn ca khi đăng ký; chưa có ca nào thì tài xế tự chọn giờ. Đổi danh sách không đổi các đăng ký đã gửi.
      </p>
      {rows.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {rows.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor={`hs-name-${i}`}>Tên ca {i + 1}</label>
              <input id={`hs-name-${i}`} value={r.name} maxLength={60} placeholder="Điểm / tên ca (vd. Q1)" onChange={(e) => set(i, "name", e.target.value)}
                disabled={busy} className={`${input} h-10 w-48`} />
              <span className="w-24"><PatternTimeSelect label={`Ca ${i + 1} từ`} value={r.start} onChange={(v) => set(i, "start", v)} disabled={busy} /></span>
              <span className="text-slate-400" aria-hidden>–</span>
              <span className="w-24"><PatternTimeSelect label={`Ca ${i + 1} đến`} value={r.end} onChange={(v) => set(i, "end", v)} disabled={busy} /></span>
              <button type="button" aria-label={`Xoá ca ${r.name || i + 1}`} disabled={busy} onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}
                className="grid size-9 place-items-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"><X className="size-4" aria-hidden /></button>
              {r.name && r.start && r.end && (taken.get(shiftKey(r)) ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-700"><Hand className="size-3.5 text-amber-700" aria-hidden />{taken.get(shiftKey(r))} đăng ký</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {rows.length < MAX_HOLIDAY_SHIFTS && (
          <button type="button" disabled={busy} onClick={() => setRows((xs) => [...xs, { name: "", start: xs.at(-1)?.start ?? "", end: xs.at(-1)?.end ?? "" }])} className={btn}>
            <Plus className="size-4" aria-hidden /> Thêm ca
          </button>
        )}
        {dirty && (
          <button type="button" disabled={busy || !!bad} onClick={() => void onSave(rows)}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
            <Save className="size-4" aria-hidden /> Lưu ca
          </button>
        )}
        {dirty && bad && complete && <span role="alert" className="text-xs text-red-800">{bad}</span>}
      </div>
    </section>
  );
}
