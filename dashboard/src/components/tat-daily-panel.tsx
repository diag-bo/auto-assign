"use client";

/**
 * Hiệu suất → "Theo ngày": one day in the Logistics Daily Report's three tables —
 * TAT by FT/PT, trips by group, attendance. Numbers from /api/tat/daily; the TAT
 * verdict is ours (fair-start clock), not the spreadsheet's stopwatch.
 */

import { useCallback, useEffect, useState } from "react";
import { Loader2, AlertCircle } from "lucide-react";
import { STATUS_LABEL } from "@/lib/shift-grid";

type Count = { total: number; pass: number; fail: number };
/** Bảng ca's statuses, in the report's order. */
const ATT = ["ok", "short", "absent", "leave", "noshift", "approved"] as const;
const GROUPS: [string, string][] = [
  ["PSC", "PSC"], ["C&H", "C&H"], ["AHC", "AHC"], ["KQ/VT", "Giao kết quả + Vật tư + Trả mẫu"], ["Khác", "Khác"],
];

interface DayReport {
  ok: boolean;
  date: string;
  tat: { all: Count; FT: Count; PT: Count };
  trips: Record<string, number> | null;
  attendance: { FT: Record<string, number>; PT: Record<string, number> };
  error?: string;
}

const vnToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
function yesterday(): string {
  const d = new Date(`${vnToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 1000) / 10}%` : "—");

const th = "font-semibold px-3 py-2 text-right first:text-left";
const td = "px-3 py-2 text-right first:text-left";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 overflow-hidden">
      <h3 className="text-xs font-semibold text-slate-700 bg-slate-50 px-3 py-2 border-b border-slate-200">{title}</h3>
      <table className="w-full text-sm">{children}</table>
    </section>
  );
}

export function TatDailyPanel() {
  const [date, setDate] = useState(yesterday);
  const [data, setData] = useState<DayReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (d: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/tat/daily?date=${d}`);
      const j = await res.json();
      if (!res.ok || !j.ok) { setError(j.error ?? "Không tải được báo cáo."); setData(null); return; }
      setData(j as DayReport);
    } catch {
      setError("Không kết nối được máy chủ.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(date); }, [date, load]);

  const tripTotal = data?.trips ? Object.values(data.trips).reduce((a, b) => a + b, 0) : 0;
  const attTotal = (g: "FT" | "PT") => (data ? ATT.reduce((a, st) => a + (data.attendance[g][st] ?? 0), 0) : 0);

  return (
    <div className="h-full flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-200 shrink-0">
        <label className="text-sm font-semibold text-slate-800" htmlFor="tat-day">Báo cáo ngày</label>
        <input
          id="tat-day" type="date" value={date} max={vnToday()}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className="text-sm border border-slate-300 rounded-lg px-2 py-1"
        />
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-16 text-slate-400">
            <Loader2 className="size-6 animate-spin" />
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 rounded-lg px-4 py-3">
            <AlertCircle className="size-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : data && (
          <>
            <Section title="TAT vận chuyển">
              <thead className="text-slate-600 text-[11px] uppercase tracking-wide">
                <tr><th className={th}>Nhóm</th><th className={th}>Tổng chặng</th><th className={th}>Đạt</th><th className={th}>% Đạt</th><th className={th}>Không đạt</th><th className={th}>% Không đạt</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {([["Tất cả", data.tat.all], ["Fulltime", data.tat.FT], ["Parttime", data.tat.PT]] as const).map(([label, c]) => (
                  <tr key={label}>
                    <td className={`${td} font-medium text-slate-800`}>{label}</td>
                    <td className={td}>{c.total}</td>
                    <td className={`${td} text-green-700`}>{c.pass}</td>
                    <td className={`${td} font-semibold text-green-700`}>{pct(c.pass, c.total)}</td>
                    <td className={`${td} text-red-600`}>{c.fail}</td>
                    <td className={`${td} font-semibold text-red-600`}>{pct(c.fail, c.total)}</td>
                  </tr>
                ))}
              </tbody>
              {data.tat.all.total === 0 && (
                <caption className="caption-bottom text-[11px] text-slate-400 py-2">
                  Chưa có chặng nào được lưu cho ngày này — ngày được lưu sau khi kết thúc.
                </caption>
              )}
            </Section>

            <Section title="Số lượng chuyến giao nhận (đã hoàn thành)">
              <thead className="text-slate-600 text-[11px] uppercase tracking-wide">
                <tr><th className={th}>Nhóm chuyến</th><th className={th}>Số chuyến</th><th className={th}>Tỷ lệ</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.trips ? (
                  <>
                    {GROUPS.filter(([k]) => k !== "Khác" || data.trips![k] > 0).map(([k, label]) => (
                      <tr key={k}>
                        <td className={`${td} font-medium text-slate-800`}>{label}</td>
                        <td className={td}>{data.trips![k]}</td>
                        <td className={td}>{pct(data.trips![k], tripTotal)}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-semibold">
                      <td className={td}>Tổng số chuyến</td><td className={td}>{tripTotal}</td><td className={td}>{tripTotal ? "100%" : "—"}</td>
                    </tr>
                  </>
                ) : (
                  <tr><td colSpan={3} className="px-3 py-3 text-sm text-red-600">Không tải được danh sách chuyến từ Cartrack.</td></tr>
                )}
              </tbody>
            </Section>

            <Section title="Chấm công tài xế">
              <thead className="text-slate-600 text-[11px] uppercase tracking-wide">
                <tr><th className={th}>Trạng thái</th><th className={th}>Fulltime</th><th className={th}>Tỷ lệ FT</th><th className={th}>Parttime</th><th className={th}>Tỷ lệ PT</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ATT.filter((st) => st !== "approved" || data.attendance.FT[st] || data.attendance.PT[st]).map((st) => (
                  <tr key={st}>
                    <td className={`${td} font-medium text-slate-800`}>{STATUS_LABEL[st]}</td>
                    <td className={td}>{data.attendance.FT[st] ?? 0}</td>
                    <td className={td}>{pct(data.attendance.FT[st] ?? 0, attTotal("FT"))}</td>
                    <td className={td}>{data.attendance.PT[st] ?? 0}</td>
                    <td className={td}>{pct(data.attendance.PT[st] ?? 0, attTotal("PT"))}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className={td}>Tổng tài xế</td><td className={td}>{attTotal("FT")}</td><td className={td} /><td className={td}>{attTotal("PT")}</td><td className={td} />
                </tr>
              </tbody>
            </Section>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              TAT tính theo chặng, cùng quy tắc với bảng tháng: mục tiêu = số km làm tròn lên × 4 phút,
              hoặc thời gian bản đồ ước tính nếu cao hơn; đồng hồ bắt đầu khi chuyến kế tiếp đã có.
              Chấm công theo Bảng ca: ca trong Lịch ca so với giờ thực tế (chấm công vào, hoặc
              lần lấy mẫu đầu tiên → chấm công ra hoặc chuyến cuối), lệch quá 15 phút là thiếu công.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
