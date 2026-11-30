"use client";

/**
 * Lương → "Xe công nghệ": what one month of Grab/Be/Xanh SM/Ahamove trips cost, by
 * admin and provider, then every trip behind the figure. Read only — an amount is
 * corrected where it was entered (Điều chỉnh job).
 */

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { formatVnd, type RideHailReport, type RideHailTotal } from "@/lib/ride-hail";

const thisMonth = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 7);
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const dm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const cartrackJob = (id: number) => `https://fleetweb-vn.cartrack.com/delivery/map?job=${id}`;
const monthBtn = "grid size-9 place-items-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40";

/** An amount with its trip count under it. */
function Money({ t, bold = false }: { t?: RideHailTotal; bold?: boolean }) {
  if (!t) return <span className="text-slate-400">–</span>;
  return (
    <>
      <span className={bold ? "font-semibold text-slate-900" : ""}>{formatVnd(t.vnd)}</span>
      <span className="block text-[11px] text-slate-600">{t.trips} chuyến</span>
    </>
  );
}

export function RideHailPanel() {
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<RideHailReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const go = (by: number) => { setData(null); setError(null); setMonth((m) => shiftMonth(m, by)); };
  useEffect(() => {
    let current = true; // a slow answer for a month already left must not replace this one
    fetch(`/api/admin/ride-hail?month=${month}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        if (current) setData(body);
      })
      .catch((e) => { if (current) setError(e instanceof Error ? e.message : String(e)); });
    return () => { current = false; };
  }, [month]);

  const unfinished = data?.lines.filter((l) => !l.completed_at).length ?? 0;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Tháng trước" onClick={() => go(-1)} className={monthBtn}><ChevronLeft className="size-4" /></button>
          <h2 className="min-w-32 text-center text-base font-semibold text-slate-900 tabular-nums">Tháng {Number(month.slice(5))}/{month.slice(0, 4)}</h2>
          <button type="button" aria-label="Tháng sau" disabled={month >= thisMonth()} onClick={() => go(1)} className={monthBtn}><ChevronRight className="size-4" /></button>
        </div>
        {!data && !error && <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" aria-label="Đang tải" />}
        {data && data.total.trips > 0 && (
          <p className="text-sm text-slate-700 tabular-nums">
            <span className="text-lg font-semibold text-slate-900">{formatVnd(data.total.vnd)}</span> · {data.total.trips} chuyến
          </p>
        )}
      </div>
      <p className="text-xs text-slate-600">
        Chuyến gửi từ Điều chỉnh job, theo số tiền đã nhập. Chuyến chi nhánh tự gửi trên trang QR không nhập số tiền nên không có ở đây.
      </p>

      {error && <p role="alert" className="text-sm text-red-800">Không tải được: {error}</p>}
      {unfinished > 0 && (
        <p role="alert" className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {unfinished} chuyến đã lưu nhưng job chưa hoàn thành, chưa tính vào tổng. Mở job trong Điều chỉnh job và gửi lại.
        </p>
      )}
      {data && data.lines.length === 0 && (
        <p className="rounded-md border border-slate-200 bg-white px-3 py-6 text-center text-sm text-slate-600">Tháng này chưa có chuyến xe công nghệ nào.</p>
      )}

      {data && data.admins.length > 0 && (
        <section aria-label="Theo người gửi" className="shrink-0 overflow-x-auto rounded-lg border border-slate-200 bg-white p-3">
          <table className="w-full text-xs tabular-nums">
            <thead className="text-slate-600">
              <tr className="border-b border-slate-200">
                <th scope="col" className="py-1.5 pr-2 text-left font-semibold">Người gửi</th>
                {data.providers.map((p) => <th scope="col" key={p} className="px-2 text-right font-semibold whitespace-nowrap">{p}</th>)}
                <th scope="col" className="pl-2 text-right font-semibold">Cộng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.admins.map((a) => (
                <tr key={a.name}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">{a.name}</th>
                  {data.providers.map((p) => <td key={p} className="px-2 py-1.5 text-right whitespace-nowrap"><Money t={a.by[p]} /></td>)}
                  <td className="py-1.5 pl-2 text-right whitespace-nowrap"><Money t={a.total} bold /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-300">
                <th scope="row" className="py-1.5 pr-2 text-left font-semibold">Cộng</th>
                {data.providers.map((p) => <td key={p} className="px-2 py-1.5 text-right whitespace-nowrap"><Money t={data.by_provider[p]} bold /></td>)}
                <td className="py-1.5 pl-2 text-right whitespace-nowrap"><Money t={data.total} bold /></td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      {data && data.lines.length > 0 && (
        <section aria-label="Danh sách chuyến" className="shrink-0 overflow-x-auto rounded-lg border border-slate-200 bg-white p-3">
          <table className="w-full min-w-[48rem] text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-slate-200">
                {["Ngày", "Job", "Chuyến", "Người gửi", "Hãng xe", "Mã vận đơn"].map((h) => (
                  <th scope="col" key={h} className="py-1.5 pr-3 text-left font-semibold">{h}</th>
                ))}
                <th scope="col" className="text-right font-semibold">Số tiền</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {data.lines.map((l) => (
                <tr key={l.job_id}>
                  <td className="py-1.5 pr-3 tabular-nums whitespace-nowrap">{dm(l.trip_date)}</td>
                  <td className="py-1.5 pr-3">
                    <a href={cartrackJob(l.job_id)} target="_blank" rel="noopener noreferrer" className="tabular-nums text-indigo-700 underline underline-offset-2 hover:text-indigo-900">{l.job_id}</a>
                  </td>
                  <td className="py-1.5 pr-3">{l.pickup_name ?? "?"} → {l.dropoff_name ?? "?"}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{l.admin_name}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{l.provider}</td>
                  <td className="py-1.5 pr-3 break-all">
                    {l.waybill}
                    {l.same_waybill.length > 0 && (
                      <span className="mt-0.5 flex items-start gap-1 break-normal text-amber-800">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                        Trùng mã với {l.same_waybill.map((o) => `job ${o.job_id} (${dm(o.trip_date)})`).join(", ")}, kiểm tra lại mã và số tiền
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-right tabular-nums whitespace-nowrap">
                    <span className={l.completed_at ? "font-semibold" : "text-slate-500"}>{formatVnd(l.amount_vnd)}</span>
                    {!l.completed_at && <span className="block text-[11px] text-amber-800">chưa hoàn thành</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
