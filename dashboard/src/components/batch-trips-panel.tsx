"use client";

import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, Bot, Boxes, CalendarDays, Hand, Loader2, PackageOpen, Timer, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ENGINE_LAG_MIN, summarize, type BatchTripDay, type BatchTripRow } from "@/lib/batch-trips";
import { addDays, vnDate } from "@/lib/time";

/**
 * Tra cứu → "Batch → chuyến": replays past days as if the engine booked PSC trips from
 * Labcenter batches instead of PSC staff tapping "Gọi xe" (lib/batch-trips.ts). Read only,
 * fetches only when asked — one day per request, "7 ngày" asks seven times in a row.
 */
const hm = (v?: string | null) => v?.slice(11, 16) || "—";
const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2";
const signed = (m: number | null) => m === null ? "—" : `${m > 0 ? "+" : m < 0 ? "−" : ""}${Math.abs(m)}′`;

function Tile({ icon: Icon, label, value, hint, tone = "slate" }: { icon: typeof Truck; label: string; value: string; hint: string; tone?: "slate" | "green" | "amber" }) {
  const color = tone === "green" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-800";
  return <div title={hint} className="flex min-w-[10rem] flex-1 items-start gap-2 rounded-lg border border-slate-200 px-3 py-2">
    <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${color}`} strokeWidth={1.75} />
    <div className="min-w-0"><p className="text-[11px] text-slate-600">{label}</p><p className={`text-base font-semibold tabular-nums ${color}`}>{value}</p></div>
  </div>;
}

function EngineCell({ row }: { row: BatchTripRow }) {
  if (row.verdict === "skip") return <span className="text-slate-500">{row.skip}</span>;
  if (row.verdict === "ride") return <span className="inline-flex items-center gap-1 text-slate-600" title="Batch tạo khi chuyến engine đặt trước đó chưa lấy mẫu — đi chung chuyến đó"><Boxes aria-hidden="true" className="size-3.5" /> đi chung {hm(row.engine_at)}</span>;
  return <span className="inline-flex items-center gap-1 font-medium text-indigo-700" title={`Engine đặt chuyến ${ENGINE_LAG_MIN}′ sau khi batch được tạo`}><Bot aria-hidden="true" className="size-3.5" /> đặt {hm(row.engine_at)}</span>;
}

export function BatchTripsPanel() {
  const today = vnDate();
  const [date, setDate] = useState(today);
  const [days, setDays] = useState<BatchTripDay[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [hideSkipped, setHideSkipped] = useState(true);

  async function load(dates: string[]) {
    const out: BatchTripDay[] = [];
    setDays([]); setShown(null);
    for (const d of dates) {
      setBusy(`Đang đọc ${d.split("-").reverse().join("/")} (${out.length + 1}/${dates.length})…`);
      const day: BatchTripDay = await fetch(`/api/admin/batch-trips?date=${d}`, { cache: "no-store" })
        .then((r) => r.json()).catch(() => ({ date: d, rows: [], no_batch_trips: [], psc_trips: 0, error: "Không kết nối được" }));
      out.push(day);
      setDays([...out]);
    }
    setShown(dates.at(-1) ?? null);
    setBusy("");
  }
  const week = () => load(Array.from({ length: 7 }, (_, i) => addDays(today, i - 7)));

  const s = days.length ? summarize(days.filter((d) => !d.error)) : null;
  const day = days.find((d) => d.date === shown);
  const rows = (day?.rows ?? []).filter((r) => !hideSkipped || r.verdict !== "skip");

  return <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto bg-white p-3 text-slate-800 sm:p-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><Boxes aria-hidden="true" className="size-4" strokeWidth={1.75} /> Batch → chuyến <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">mô phỏng</span></h2>
        <p className="mt-0.5 text-xs text-slate-600">Nếu engine tự đặt chuyến PSC khi có batch mới trên Labcenter, thay cho PSC bấm gọi xe.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="batch-trips-date" className="sr-only">Ngày</label>
        <input id="batch-trips-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} disabled={!!busy}
          className={`h-9 rounded-md border border-slate-300 px-2 text-sm tabular-nums ${focus}`} />
        <Button className="h-9" disabled={!!busy || !date} onClick={() => load([date])}>Xem ngày</Button>
        <Button className="h-9" variant="outline" disabled={!!busy} onClick={week}><CalendarDays aria-hidden="true" className="size-4" /> 7 ngày trước</Button>
      </div>
    </header>

    {busy && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 aria-hidden="true" className="size-4 animate-spin" /> {busy}</p>}
    {days.filter((d) => d.error).map((d) => <p key={d.date} role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{d.date.split("-").reverse().join("/")}: {d.error}</p>)}

    {s && s.batches > 0 && <section aria-label="Tổng hợp" className="flex flex-wrap gap-2">
      <Tile icon={Bot} label="Engine sẽ đặt" value={`${s.engine_trips} chuyến`} hint={`Từ ${s.batches} batch có tuyến; ${s.rides} batch đi chung chuyến đã đặt`} />
      <Tile icon={Hand} label="PSC đã bấm gọi xe" value={`${s.psc_trips} chuyến`} hint="Chuyến tạo từ trang /qr của PSC trong cùng các ngày" />
      <Tile icon={Timer} label="Engine đặt sớm hơn PSC" value={signed(s.median_earlier)} tone={s.median_earlier !== null && s.median_earlier >= 0 ? "green" : "amber"}
        hint={`Trung vị trên ${s.compared} chuyến. ${s.later_count} lần engine đặt MUỘN hơn PSC (PSC gọi xe trước khi tạo batch)`} />
      <Tile icon={PackageOpen} label="Batch tạo sau khi tài xế đến" value={`${s.after_arrival}/${s.batches}`} tone={s.after_arrival > s.batches * 0.2 ? "amber" : "slate"}
        hint="Nhiều batch tạo lúc tài xế đã tới nghĩa là giờ tạo batch là quá muộn để làm mốc gọi xe" />
      <Tile icon={ArrowLeftRight} label="Chuyển (LIS) so với lấy mẫu" value={signed(s.median_transfer_vs_pickup)}
        hint={`Trung vị trên ${s.transfer_samples} batch. Gần 0′ = PSC bấm "chuyển" lúc giao cho tài xế, nên không dùng làm mốc gọi xe được`} />
      <Tile icon={AlertTriangle} label="Chuyến PSC không có batch" value={String(s.no_batch_trips)} tone={s.no_batch_trips ? "amber" : "slate"}
        hint="Chuyến PSC đã gọi nhưng không quét mã batch nào — engine sẽ không đặt những chuyến này" />
    </section>}
    {s && s.batches === 0 && !busy && <p className="text-sm text-slate-600">Không có batch nào có tuyến PSC trong ngày đã chọn.</p>}

    {days.length > 1 && <nav aria-label="Ngày" className="flex flex-wrap gap-1">
      {days.map((d) => { const n = summarize([d]); return <button key={d.date} type="button" aria-pressed={shown === d.date} onClick={() => setShown(d.date)}
        className={`rounded-md px-2.5 py-1 text-xs ${focus} ${shown === d.date ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
        {d.date.slice(8)}/{d.date.slice(5, 7)} · <Bot aria-hidden="true" className="inline size-3" /> {n.engine_trips} · <Hand aria-hidden="true" className="inline size-3" /> {n.psc_trips}
      </button>; })}
    </nav>}

    {day && !day.error && <section aria-label="Chi tiết ngày" className="min-h-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{day.date.split("-").reverse().join("/")} <span className="font-normal text-slate-600">· {rows.length} batch</span></h3>
        <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={hideSkipped} onChange={(e) => setHideSkipped(e.target.checked)} /> Ẩn batch không đặt (HBC, 3PL, điểm ghé)</label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-600"><tr>
            <th className="px-2 py-1.5 font-medium">PSC</th><th className="px-2 py-1.5 font-medium">Batch</th>
            <th className="px-2 py-1.5 font-medium">Tạo</th><th className="px-2 py-1.5 font-medium"><Bot aria-hidden="true" className="inline size-3.5" /> Engine</th>
            <th className="px-2 py-1.5 font-medium"><Hand aria-hidden="true" className="inline size-3.5" /> PSC gọi</th>
            <th className="px-2 py-1.5 font-medium"><Truck aria-hidden="true" className="inline size-3.5" /> Tài xế đến · lấy</th>
            <th className="px-2 py-1.5 font-medium" title="Chuyển (LIS)">Chuyển</th>
            <th className="px-2 py-1.5 text-right font-medium" title="Giờ PSC gọi − giờ engine đặt. Dương = engine sớm hơn">Sớm hơn</th>
          </tr></thead>
          <tbody>{rows.map((r) => <tr key={r.code} className="border-t border-slate-100 align-top">
            <td className="whitespace-nowrap px-2 py-1 font-medium">{r.route ?? r.branch}</td>
            <td className="px-2 py-1"><span className="font-mono">{r.code}</span> <span className="text-slate-500">· {r.samples ?? "?"} mẫu</span></td>
            <td className="px-2 py-1 tabular-nums">{hm(r.created)}{r.after_arrival && <span title="Batch tạo khi tài xế đã đến PSC" className="ml-1 text-amber-700">⚑</span>}</td>
            <td className="whitespace-nowrap px-2 py-1"><EngineCell row={r} /></td>
            <td className="px-2 py-1">{r.trip ? <span title={r.trip.ref}>{r.trip.source === "psc" ? hm(r.trip.requested) : r.trip.source === "schedule" ? `Lịch cố định ${hm(r.trip.requested)}` : r.trip.ref}</span> : <span className="text-slate-500">chưa thấy chuyến</span>}</td>
            <td className="whitespace-nowrap px-2 py-1 tabular-nums">{r.trip ? `${hm(r.trip.arrived)} · ${hm(r.trip.collected)}` : "—"}{r.trip?.driver && <span className="ml-1 text-slate-500">{r.trip.driver}</span>}</td>
            <td className="px-2 py-1 tabular-nums">{hm(r.transferred)}</td>
            <td className={`px-2 py-1 text-right font-semibold tabular-nums ${r.earlier_min === null ? "text-slate-400" : r.earlier_min >= 0 ? "text-emerald-700" : "text-amber-700"}`}>{signed(r.earlier_min)}</td>
          </tr>)}</tbody>
        </table>
        {!rows.length && <p className="p-3 text-sm text-slate-600">Không có batch.</p>}
      </div>
      {!!day.no_batch_trips.length && <details className="mt-2 text-xs"><summary className="cursor-pointer text-amber-800"><AlertTriangle aria-hidden="true" className="inline size-3.5" /> {day.no_batch_trips.length} chuyến PSC gọi không có mã batch</summary>
        <ul className="mt-1 space-y-0.5 pl-5 text-slate-700">{day.no_batch_trips.map((t) => <li key={t.job_id}>{t.ref} · lấy {hm(t.collected)}{t.driver && ` · ${t.driver}`}</li>)}</ul>
      </details>}
    </section>}
  </div>;
}
