"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, Loader2, RefreshCw, Stethoscope, TrendingDown, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addDays, vnDate } from "@/lib/time";
import type { DayReport } from "@/lib/kiot-bot";
import type { DoctorReport } from "@/lib/pharmacy-doctors";
import type { Split } from "@/lib/pharmacy-split";

// /pharmacy → "Doanh thu": what the Zalo revenue bot answers to "doanh thu" and
// "bacsi", on screen. The figures come from the bot's own code
// (/api/pharmacy/revenue-stats). Loads when the tab opens or the day changes; no
// timer, and the doctors only on the button (one Labcenter call per visit).

const vnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;
const num = (n: number) => n.toLocaleString("vi-VN");
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((100 * part) / whole)}%` : "–");
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

async function get<T>(query: string): Promise<T> {
  const res = await fetch(`/api/pharmacy/revenue-stats?${query}`);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `Lỗi ${res.status}`);
  return j as T;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PharmacyRevenueStats() {
  const [date, setDate] = useState(() => vnDate());
  const [report, setReport] = useState<DayReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const asked = useRef(0); // only the last day asked for may land on screen

  const load = useCallback(async (d: string) => {
    const mine = ++asked.current;
    setBusy(true); setError("");
    try {
      const r = await get<DayReport>(`date=${d}`);
      if (mine === asked.current) setReport(r);
    } catch (e) {
      if (mine === asked.current) { setReport(null); setError(message(e)); }
    } finally { if (mine === asked.current) setBusy(false); }
  }, []);
  useEffect(() => { if (date) void load(date); }, [date, load]);

  const today = vnDate();
  const r = report?.date === date ? report : null;

  return (
    <section className="max-w-3xl rounded-lg border border-slate-200 bg-white">
      <h2 className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 text-sm font-semibold">
        <ChartNoAxesColumn aria-hidden="true" className="size-4 text-sky-700" /> Doanh thu trong ngày
        {r?.until && <span className="font-normal text-slate-500">tính đến {r.until}</span>}
      </h2>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <input type="date" aria-label="Ngày cần xem" value={date} max={today} onChange={(e) => setDate(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500" />
        <Button variant={date === today ? "secondary" : "outline"} size="sm" aria-pressed={date === today} onClick={() => setDate(today)}>Hôm nay</Button>
        <Button variant={date === addDays(today, -1) ? "secondary" : "outline"} size="sm" aria-pressed={date === addDays(today, -1)} onClick={() => setDate(addDays(today, -1))}>Hôm qua</Button>
        <Button variant="outline" size="sm" disabled={busy || !date} onClick={() => void load(date)}>
          <RefreshCw aria-hidden="true" className={busy ? "motion-safe:animate-spin" : ""} /> Làm mới
        </Button>
      </div>
      {error && <p role="alert" className="mx-3 mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
      {busy && !r && <p role="status" className="px-3 pb-3 text-sm text-slate-600">Đang lấy số liệu từ Labcenter…</p>}
      {r && (
        <div className={`grid gap-3 px-3 pb-3 sm:grid-cols-2 ${busy ? "opacity-60" : ""}`}>
          <Figures title={r.date === today ? "Hôm nay" : `Ngày ${dm(r.date)}`} sales={r.day} split={r.split?.day ?? null}>
            <DeltaText report={r} />
          </Figures>
          <Figures title={`Luỹ kế tháng ${r.date.slice(5, 7)} (01/${r.date.slice(5, 7)}–${dm(r.date)})`} sales={r.month} split={r.split?.month ?? null} />
        </div>
      )}
      {date && date <= today && <Doctors key={date} date={date} />}
    </section>
  );
}

function Figures({ title, sales, split, children }: {
  title: string; sales: { orders: number; revenue: number }; split: Split | null; children?: React.ReactNode;
}) {
  const total = split ? split.drug + split.nonDrug : 0;
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <h3 className="text-sm text-slate-600">{title}</h3>
      <p className="mt-0.5 text-2xl font-semibold text-slate-900">{vnd(sales.revenue)}</p>
      {children}
      <dl className="mt-2 grid grid-cols-[1fr_auto_3rem] gap-x-2 gap-y-1 border-t border-slate-100 pt-2 text-sm tabular-nums">
        {split ? ([["Thuốc", split.drug], ["TPCN/TBYT", split.nonDrug]] as const).map(([label, v]) => (
          <div key={label} className="contents">
            <dt className="text-slate-600">{label}</dt>
            <dd className="text-right text-slate-900">{vnd(v)}</dd>
            <dd className="text-right text-slate-500">{total > 0 ? pct(v, total) : ""}</dd>
          </div>
        )) : <div className="col-span-3 text-amber-800">Chưa tách được Thuốc / TPCN/TBYT, thử lại sau.</div>}
        <dt className="text-slate-600">Số đơn</dt><dd className="text-right text-slate-900">{num(sales.orders)}</dd><dd />
        {sales.orders > 0 && <>
          <dt className="text-slate-600">Trung bình/đơn</dt>
          <dd className="text-right text-slate-900">{vnd(Math.round(sales.revenue / sales.orders))}</dd><dd />
        </>}
      </dl>
    </div>
  );
}

function DeltaText({ report: { delta, previous } }: { report: DayReport }) {
  if (!delta) return null;
  if (delta.dir === "none") return <p className="text-sm text-slate-600">So với {previous.label}: — (chưa có doanh thu)</p>;
  const Icon = delta.dir === "up" ? TrendingUp : delta.dir === "down" ? TrendingDown : null;
  const tone = delta.dir === "up" ? "text-emerald-700" : delta.dir === "down" ? "text-red-700" : "text-slate-700";
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-sm text-slate-600">
      <span className={`flex items-center gap-1 font-medium ${tone}`}>{Icon && <Icon aria-hidden="true" className="size-4" />}{delta.text}</span>
      so với {previous.label} ({vnd(previous.revenue)})
    </p>
  );
}

/** The bot's "bacsi": the month up to `date` by prescribing doctor, on request. */
function Doctors({ date }: { date: string }) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setBusy(true); setError("");
    try { setReport(await get<DoctorReport>(`date=${date}&view=doctors`)); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };

  const stocked = report && !("error" in report.stocked) ? report.stocked : null;
  const stockedOf = new Map(stocked?.doctors.map((d) => [d.name, d]));
  // A doctor whose stocked prescriptions were all left unbought has no revenue line.
  const rows = report ? [
    ...report.doctors,
    ...(stocked?.doctors ?? []).filter((s) => !report.doctors.some((d) => d.name === s.name)).map((s) => ({ name: s.name, revenue: 0, invoices: 0 })),
  ] : [];

  return (
    <div className="border-t border-slate-200 p-3">
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()} title="Đọc từng đơn thuốc trong tháng từ Labcenter, có thể mất đến một phút">
        {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Stethoscope aria-hidden="true" />}
        {report ? "Tải lại theo bác sĩ" : `Doanh thu theo bác sĩ, tháng ${date.slice(5, 7)} đến ${dm(date)}`}
      </Button>
      {busy && <p role="status" className="mt-2 text-sm text-slate-600">Đang đọc từng đơn trong tháng, có thể mất đến một phút…</p>}
      {error && <p role="alert" className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
      {report && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-slate-600">
              <tr className="border-b border-slate-200">
                <th scope="col" className="py-1.5 pr-3 font-medium">Bác sĩ</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Doanh thu</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Số đơn</th>
                {stocked && <th scope="col" className="py-1.5 text-right font-medium" title="Trong các đơn kê mà kho có đủ mọi thuốc, bao nhiêu đơn đã mua">Đơn kê đủ thuốc: đã mua</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const s = stockedOf.get(d.name);
                return (
                  <tr key={d.name} className="border-b border-slate-100">
                    <td className="py-1.5 pr-3">{d.name}</td>
                    <td className="py-1.5 pr-3 text-right">{vnd(d.revenue)}</td>
                    <td className="py-1.5 pr-3 text-right">{num(d.invoices)}</td>
                    {stocked && <td className="py-1.5 text-right">{s ? `${num(s.bought)}/${num(s.stocked)} (${pct(s.bought, s.stocked)})` : "–"}</td>}
                  </tr>
                );
              })}
              {report.unlinked.invoices > 0 && (
                <tr className="border-b border-slate-100 text-slate-600">
                  <td className="py-1.5 pr-3">Không có đơn bác sĩ</td>
                  <td className="py-1.5 pr-3 text-right">{vnd(report.unlinked.revenue)}</td>
                  <td className="py-1.5 pr-3 text-right">{num(report.unlinked.invoices)}</td>
                  {stocked && <td />}
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="py-1.5 pr-3">Tổng</td>
                <td className="py-1.5 pr-3 text-right">{vnd(report.total)}</td>
                <td className="py-1.5 pr-3 text-right">{num(report.invoices)}</td>
                {stocked && <td className="py-1.5 text-right">{num(stocked.stocked.bought)}/{num(stocked.stocked.count)} ({pct(stocked.stocked.bought, stocked.stocked.count)})</td>}
              </tr>
            </tfoot>
          </table>
          {stocked ? (
            <p className="mt-2 text-xs text-slate-600">
              Đủ thuốc: {num(stocked.stocked.count)}/{num(stocked.prescriptions)} đơn kê, đã mua {vnd(stocked.stocked.revenue)}. Đơn thiếu thuốc: đã mua {num(stocked.short.bought)}/{num(stocked.short.count)} ({pct(stocked.short.bought, stocked.short.count)}).
              Đủ thuốc = mọi thuốc trong đơn có đủ số lượng trong tồn kho đầu ngày kê; đơn kê hôm nay vào số sáng mai.
              {stocked.unmeasured > 0 && ` ${num(stocked.unmeasured)} đơn kê vào ngày không có số tồn kho được bỏ qua.`}
            </p>
          ) : <p className="mt-2 text-xs text-amber-800">Đơn kê đủ thuốc: chưa đọc được dữ liệu kho / đơn kê, thử lại sau.</p>}
        </div>
      )}
    </div>
  );
}
