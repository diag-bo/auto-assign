"use client";

/**
 * Lương PT → "So với tháng trước" (user, 2026-12-20): each PT driver's pay this
 * month against the previous payroll month, and what moved it — plain hours,
 * paid km, the holiday extra, or approved parking. The four add up to the change exactly
 * (`lib/pay-compare.ts`).
 *
 * COST: the previous month is ONE /api/pay/team call, made only when the toggle
 * is switched on, and kept for the page's life — switching back and forth, or
 * typing in the search box, asks nothing again. No polling.
 */

import { useEffect, useState } from "react";
import { Loader2, AlertCircle, Clock, Route, PartyPopper, SquareParking, Info, ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { comparePayMonths, totalChange, sortChanges, type PayMonthRow, type PayChange, type ChangeSortKey } from "@/lib/pay-compare";
import { foldName } from "@/lib/driver-cell";
import { DriverName } from "./driver-name";

interface MonthReply {
  ok: boolean; month: string; from: string; to: string; error?: string;
  coverage: { period_closed: boolean; missing_days: string[] };
  drivers: PayMonthRow[];
}

/** Previous months already fetched on this page: a closed month barely moves. */
const cache = new Map<string, MonthReply>();

const vnd = new Intl.NumberFormat("vi-VN");
const signed = (v: number, fmt: (n: number) => string) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${fmt(Math.abs(v))}`);
const money = (v: number) => signed(Math.round(v), (n) => vnd.format(n));
const hours = (m: number) => signed(m, (n) => `${vnd.format(Math.floor(n / 60))}h${String(Math.round(n % 60)).padStart(2, "0")}`);
const km = (k: number) => signed(Math.round(k), (n) => `${vnd.format(n)} km`);
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

const PARTS = [
  { key: "by_hours", label: "Giờ", Icon: Clock, title: "Tiền giờ theo giá thường (gồm giờ BO Runner), không tính phần cộng thêm ngày lễ" },
  { key: "by_km", label: "Km", Icon: Route, title: "Tiền km: km tính tiền × đơn giá" },
  { key: "by_holiday", label: "Ngày lễ", Icon: PartyPopper, title: "Phần CỘNG THÊM của ngày lễ (×3 → thêm 2 lần tiền giờ). Giờ làm ngày lễ theo giá thường nằm ở cột Giờ" },
  { key: "by_parking", label: "Gửi xe", Icon: SquareParking, title: "Tiền gửi xe đã duyệt của kỳ lương (Lương → Gửi xe). Khoản chờ duyệt chưa tính" },
] as const;

type Part = (typeof PARTS)[number]["key"];

/** The quantity behind each part, under its đồng. */
function partQty(r: Pick<PayChange, "d_mins" | "d_km" | "d_holiday_mins" | "d_days">, key: Part): string {
  if (key === "by_hours") return `${hours(r.d_mins)} · ${signed(r.d_days, String)} ngày`;
  if (key === "by_km") return km(r.d_km);
  if (key === "by_parking") return "";
  return r.d_holiday_mins ? `${hours(r.d_holiday_mins)} lễ` : "";
}

/** The part that moved the total most, for emphasis. */
const mainPart = (r: Pick<PayChange, Part>): Part | null => {
  const best = PARTS.map((p) => p.key).reduce((a, b) => (Math.abs(r[b]) > Math.abs(r[a]) ? b : a));
  return r[best] === 0 ? null : best;
};

/** A sortable column header: click sorts by the column's size, largest first;
 *  a second click flips it. */
function SortHead({ k, sort, onSort, className, title, children }: {
  k: ChangeSortKey; sort: { key: ChangeSortKey; desc: boolean }; onSort: (k: ChangeSortKey) => void;
  className: string; title?: string; children: React.ReactNode;
}) {
  const on = sort.key === k;
  const Icon = !on ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp;
  return (
    <th className={className} title={title} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => onSort(k)}
        className={`inline-flex items-center gap-1 rounded px-1 -mx-1 hover:bg-slate-200 hover:text-slate-900 ${on ? "text-slate-900" : ""}`}>
        {children}
        <Icon className={`size-3.5 ${on ? "" : "text-slate-400"}`} aria-hidden />
      </button>
    </th>
  );
}

const tone = (v: number) => (v > 0 ? "text-slate-900" : v < 0 ? "text-rose-700" : "text-slate-400");

export function PayComparePanel({
  cur, prevMonth, curLabel, prevLabel, needle,
}: {
  cur: MonthReply; prevMonth: string; curLabel: string; prevLabel: string; needle: string;
}) {
  // Keyed by month, so a month switch never shows the wrong one while loading.
  const [sort, setSort] = useState<{ key: ChangeSortKey; desc: boolean }>({ key: "delta", desc: true });
  const onSort = (k: ChangeSortKey) => setSort((s) => (s.key === k ? { key: k, desc: !s.desc } : { key: k, desc: true }));
  const [loaded, setLoaded] = useState<{ month: string; reply?: MonthReply; error?: string } | null>(null);
  const hit = cache.get(prevMonth);
  const mine = loaded?.month === prevMonth ? loaded : null;
  const prev = hit ?? mine?.reply ?? null;
  const error = mine?.error ?? null;

  useEffect(() => {
    if (cache.has(prevMonth)) return;
    let live = true;
    fetch(`/api/pay/team?month=${prevMonth}`)
      .then((r) => r.json())
      .then((j: MonthReply) => {
        if (!live) return;
        if (!j.ok) { setLoaded({ month: prevMonth, error: j.error ?? "Không tải được tháng trước." }); return; }
        cache.set(prevMonth, j);
        setLoaded({ month: prevMonth, reply: j });
      })
      .catch(() => live && setLoaded({ month: prevMonth, error: "Không kết nối được máy chủ." }));
    return () => { live = false; };
  }, [prevMonth]);

  if (error) return (
    <div className="flex items-start gap-2 text-sm text-red-600 bg-red-50 m-3 rounded-lg px-4 py-3">
      <AlertCircle className="size-4 mt-0.5 shrink-0" /><span>{error}</span>
    </div>
  );
  if (!prev) return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
      <Loader2 className="size-5 animate-spin" /> Đang tải {prevLabel}…
    </div>
  );

  const all = comparePayMonths(prev.drivers, cur.drivers);
  const team = totalChange(all);
  const rows = sortChanges(needle ? all.filter((r) => foldName(r.driver_name).includes(needle)) : all, sort.key, sort.desc);
  const teamMain = mainPart(team);

  return (
    <div className="flex-1 min-h-0 overflow-auto">
      {/* The team's change, split the same way as every row below. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2 border-b border-slate-200 bg-slate-50">
        <p className="whitespace-nowrap">
          <span className={`text-lg font-bold tabular-nums ${tone(team.delta)}`}>{money(team.delta)}đ</span>{" "}
          <span className="text-xs text-slate-600">{curLabel} so với {prevLabel}</span>
        </p>
        {PARTS.map(({ key, label, Icon, title }) => (
          <p key={key} className="flex items-center gap-1.5 whitespace-nowrap" title={title}>
            <Icon className="size-4 text-slate-500" aria-hidden />
            <span className={`text-sm tabular-nums ${teamMain === key ? "font-bold" : "font-semibold"} ${tone(team[key])}`}>{money(team[key])}đ</span>
            <span className="text-xs text-slate-600">{label}{partQty(team, key) && ` (${partQty(team, key)})`}</span>
          </p>
        ))}
      </div>
      {(!cur.coverage.period_closed || cur.coverage.missing_days.length > 0 || prev.coverage.missing_days.length > 0) && (
        <p className="flex items-start gap-1.5 px-3 py-1.5 text-xs text-amber-800 bg-amber-50 border-b border-amber-200">
          <Info className="size-3.5 mt-0.5 shrink-0" aria-hidden />
          <span>
            {[
              !cur.coverage.period_closed && `${curLabel} chưa kết thúc (đến ${ddmm(cur.to)}), số tháng này còn tăng`,
              cur.coverage.missing_days.length > 0 && `${curLabel} thiếu ${cur.coverage.missing_days.length} ngày dữ liệu`,
              prev.coverage.missing_days.length > 0 && `${prevLabel} thiếu ${prev.coverage.missing_days.length} ngày dữ liệu`,
            ].filter(Boolean).join(" · ")}
          </span>
        </p>
      )}
      {rows.length === 0 ? (
        <p className="py-16 text-center text-sm text-slate-500">Không có tài xế nào khớp.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-20 bg-slate-50 text-slate-600 text-xs">
            <tr className="h-9">
              <th className="text-left font-semibold px-3 py-2">Tài xế</th>
              <SortHead k="prev_total" sort={sort} onSort={onSort} className="text-right font-semibold px-2 py-2">{prevLabel} (đ)</SortHead>
              <SortHead k="cur_total" sort={sort} onSort={onSort} className="text-right font-semibold px-2 py-2">{curLabel} (đ)</SortHead>
              <SortHead k="delta" sort={sort} onSort={onSort} className="text-right font-semibold px-3 py-2 border-r border-slate-200"
                title="Sắp xếp theo độ lớn của chênh lệch, tăng hay giảm đều tính">Chênh lệch</SortHead>
              {PARTS.map(({ key, label, Icon, title }) => (
                <SortHead key={key} k={key} sort={sort} onSort={onSort} className="text-right font-semibold px-3 py-2" title={title}>
                  <Icon className="size-3.5" aria-hidden />{label}
                </SortHead>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {rows.map((r, i) => {
              const main = mainPart(r);
              return (
                <tr key={r.driver_id} className="align-top">
                  <td className="px-3 py-2">
                    <span className="text-slate-500 text-xs mr-1.5">{i + 1}</span>
                    <DriverName full={r.driver_name} className="font-medium text-slate-800" />
                    {r.status !== "both" && (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">
                        {r.status === "new" ? `Không có ở ${prevLabel}` : `Không có ở ${curLabel}`}
                      </span>
                    )}
                  </td>
                  <td className="text-right px-2 py-2 text-slate-600">{vnd.format(Math.round(r.prev_total))}</td>
                  <td className="text-right px-2 py-2 text-slate-600">{vnd.format(Math.round(r.cur_total))}</td>
                  <td className={`text-right px-3 py-2 font-semibold border-r border-slate-200 ${tone(r.delta)}`}>{money(r.delta)}</td>
                  {PARTS.map(({ key }) => (
                    <td key={key} className="text-right px-3 py-2">
                      <span className={`block ${main === key ? "font-bold" : ""} ${tone(r[key])}`}>{r[key] === 0 ? "—" : money(r[key])}</span>
                      {partQty(r, key) && r[key] !== 0 && <span className="block text-xs text-slate-500">{partQty(r, key)}</span>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="flex items-start gap-1.5 px-3 py-2 text-xs text-slate-600 border-t border-slate-200">
        <Info className="size-3.5 mt-0.5 shrink-0" aria-hidden />
        <span>
          Tổng = tiền giờ + tiền km + tiền gửi xe đã duyệt. Giờ + Km + Ngày lễ + Gửi xe = Chênh lệch. Giờ: tiền giờ theo giá thường (gồm BO Runner). Ngày lễ: chỉ phần cộng thêm của hệ số ngày lễ. Gửi xe: chỉ khoản đã duyệt.
          Số in đậm là phần làm thay đổi nhiều nhất. Số đỏ là giảm. Bấm tiêu đề cột để xếp theo độ lớn (tăng hay giảm đều tính), bấm lần nữa để đảo chiều.
        </span>
      </p>
    </div>
  );
}
