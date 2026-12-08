"use client";

/**
 * Thu Nhập → "Đăng ký làm ngày lễ": a PT driver offers to work an upcoming public
 * holiday (next 60 days), with the hours they can do — one shift, or two with a
 * break ("Ca 2"). Điều phối approves on Lương → Ngày lễ, which puts the hours in
 * Lịch ca; the day is then paid ×3 like any holiday shift. Renders nothing when no
 * holiday is coming up. One request when Thu Nhập opens; no polling.
 */
import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, Loader2, PartyPopper, Plus, X } from "lucide-react";
import { PatternTimeSelect } from "./pattern-time-select";
import { checkDayWindows, windowsText, type DayWindow } from "@/lib/shift-day";

interface Holiday { holiday_date: string; name: string; multiplier: number }
interface Signup { id: number; holiday_date: string; windows: DayWindow[]; note: string; status: "pending" | "approved" | "rejected"; decision_note: string }

const WD = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
const label = (d: string) => `${WD[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function HolidaySignup() {
  const [data, setData] = useState<{ holidays: Holiday[]; signups: Signup[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [ws, setWs] = useState<DayWindow[]>([{ start: "", end: "" }]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/pay/me/holiday", { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) {
      if (res.status === 403 || res.status === 401) { setData({ holidays: [], signups: [] }); return; }
      throw new Error(body.error ?? `HTTP ${res.status}`);
    }
    setData(body);
  }, []);
  useEffect(() => { load().catch((e) => setError(e instanceof Error ? e.message : String(e))); }, [load]);

  if (!data?.holidays.length) return error ? <p className="text-xs text-red-700">Không tải được ngày lễ: {error}</p> : null;

  const start = (date: string, mine?: Signup) => {
    setOpen(date); setError(null); setNote(mine?.note ?? "");
    setWs(mine ? mine.windows.map((w) => ({ ...w })) : [{ start: "", end: "" }]);
  };
  const call = async (method: "POST" | "DELETE", body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/pay/me/holiday", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
      setOpen(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const bad = checkDayWindows(ws);
  const set = (i: number, k: "start" | "end", v: string) => setWs((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  return (
    <section aria-label="Đăng ký làm ngày lễ" className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
        <PartyPopper size={16} className="text-rose-600" aria-hidden /> Đăng ký làm ngày lễ
      </h3>
      <p className="text-xs text-gray-600">Ngày lễ tính lương giờ gấp {data.holidays[0].multiplier} lần. Chọn giờ bạn làm được, điều phối duyệt rồi xếp vào lịch ca.</p>
      <ul className="space-y-2">
        {data.holidays.map((h) => {
          const mine = data.signups.filter((s) => s.holiday_date === h.holiday_date).at(-1);
          return (
            <li key={h.holiday_date} className="rounded-lg border border-gray-200 bg-white p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">{label(h.holiday_date)}{h.name && <span className="font-normal text-gray-600"> · {h.name}</span>}</p>
                  {mine && (
                    <p className={`text-xs ${mine.status === "approved" ? "text-emerald-700" : mine.status === "rejected" ? "text-gray-600" : "text-amber-700"}`}>
                      {mine.status === "approved" && <CalendarCheck size={12} className="mr-1 inline" aria-hidden />}
                      {windowsText(mine.windows)} · {mine.status === "approved" ? "Đã duyệt, đã vào lịch ca" : mine.status === "rejected" ? `Không duyệt${mine.decision_note ? `: ${mine.decision_note}` : ""}` : "Chờ duyệt"}
                    </p>
                  )}
                </div>
                {open !== h.holiday_date && mine?.status !== "approved" && (
                  <div className="flex shrink-0 gap-1.5">
                    {mine?.status === "pending" && (
                      <button type="button" disabled={busy} onClick={() => call("DELETE", { id: mine.id })}
                        className="h-9 rounded-lg px-2.5 text-xs font-medium text-gray-600 hover:bg-gray-100 disabled:opacity-50">Huỷ</button>
                    )}
                    <button type="button" disabled={busy} onClick={() => start(h.holiday_date, mine?.status === "pending" ? mine : undefined)}
                      className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                      {mine?.status === "pending" ? "Sửa giờ" : "Đăng ký"}
                    </button>
                  </div>
                )}
              </div>
              {open === h.holiday_date && (
                <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (!bad) void call("POST", { date: h.holiday_date, windows: ws, note }); }}>
                  {ws.map((w, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-10 shrink-0 text-xs font-medium text-gray-700">Ca {i + 1}</span>
                      <PatternTimeSelect label={`Ca ${i + 1} từ`} value={w.start} onChange={(v) => set(i, "start", v)} disabled={busy} />
                      <span className="text-gray-400">–</span>
                      <PatternTimeSelect label={`Ca ${i + 1} đến`} value={w.end} onChange={(v) => set(i, "end", v)} disabled={busy} />
                      {i === 1 && <button type="button" onClick={() => setWs((xs) => xs.slice(0, 1))} aria-label="Bỏ ca 2"
                        className="grid size-9 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100"><X size={16} /></button>}
                    </div>
                  ))}
                  {ws.length < 2 && <button type="button" onClick={() => setWs((xs) => [...xs, { start: "", end: "" }])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-700"><Plus size={14} aria-hidden /> Thêm ca 2 (nghỉ giữa 2 ca không tính công)</button>}
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Ghi chú (không bắt buộc)"
                    className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm" />
                  {bad && ws.every((w) => w.start && w.end) && <p className="text-xs text-red-700">{bad}</p>}
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => setOpen(null)} className="h-10 flex-1 rounded-lg border border-gray-300 text-sm font-medium text-gray-700">Đóng</button>
                    <button type="submit" disabled={busy || !!bad} className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 text-sm font-semibold text-white disabled:opacity-50">
                      {busy && <Loader2 size={14} className="animate-spin" />}Gửi đăng ký
                    </button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </section>
  );
}
