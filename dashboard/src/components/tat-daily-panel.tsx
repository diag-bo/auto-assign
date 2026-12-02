"use client";

/**
 * Hiệu suất → "Theo ngày": one day in the Logistics Daily Report's three tables —
 * TAT by FT/PT, trips by group, attendance. Numbers from /api/tat/daily; the TAT
 * verdict is ours (fair-start clock), not the spreadsheet's stopwatch.
 *
 * Every count opens to the people or rides behind it, for two jobs: checking
 * that a rule judged a case fairly, and having the conversation with a driver.
 * TAT goes driver → their legs (fetched on click, both clocks and both targets
 * shown); attendance goes status → who, with Bảng ca's plan and actual times;
 * "Khác" trips list their labels, so a new label can be given a group.
 */

import { Fragment, useCallback, useEffect, useState } from "react";
import { Loader2, AlertCircle, ChevronRight } from "lucide-react";
import { STATUS_LABEL } from "@/lib/shift-grid";
import { DriverName } from "./driver-name";

type Count = { total: number; pass: number; fail: number };
type DriverTat = Count & { driver_id: string; driver_name: string };
type Person = { driver_id: string; name: string; code: string; type: "FT" | "PT"; s: string; p?: string; a?: string; t?: string[] };
type Leg = {
  seq: number; from_name: string | null; to_name: string | null; departed_ts: string | null; arrived_ts: string | null;
  available_at: string | null; tat_mins: number | null; idle_mins: number; distance_km: number | null;
  target_mins: number | null; eta_mins: number | null; benchmark_mins: number | null;
  on_time: boolean | null; long_gap: boolean; unscored: boolean;
};

/** Bảng ca's statuses, in the report's order. */
const ATT = ["ok", "short", "absent", "leave", "noshift", "approved"] as const;
const GROUPS: [string, string][] = [
  ["PSC", "PSC"], ["C&H", "C&H"], ["AHC", "AHC"], ["KQ/VT", "Giao kết quả + Vật tư + Trả mẫu"], ["Khác", "Khác"],
];

interface DayReport {
  ok: boolean;
  date: string;
  tat: { all: Count; FT: Count; PT: Count };
  drivers: DriverTat[];
  trips: Record<string, number> | null;
  other: { job_id: number; reference: string | null; labels: string[] }[];
  attendance: { FT: Record<string, number>; PT: Record<string, number> };
  people: Person[];
  error?: string;
}

const vnToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
function yesterday(): string {
  const d = new Date(`${vnToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 1000) / 10}%` : "—");
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false });
const hm = (iso: string | null) => (iso ? clock.format(new Date(iso)) : "—");
/** "1234 - D10 - TDao - Phòng Khám…" → the place name; codes are noise in a list. */
const place = (n: string | null) => (n ?? "—").split(" - ").slice(-1)[0];
const groupOf = (n: string) => (n.startsWith("F - ") ? "FT" : n.startsWith("P - ") ? "PT" : null);

const th = "font-semibold px-3 py-2 text-right first:text-left";
const td = "px-3 py-2 text-right first:text-left";
const head = "text-slate-600 text-[11px] uppercase tracking-wide";

function Section({ title, children, extra }: { title: string; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 overflow-hidden">
      <h3 className="text-xs font-semibold text-slate-700 bg-slate-50 px-3 py-2 border-b border-slate-200">{title}</h3>
      <table className="w-full text-sm">{children}</table>
      {extra}
    </section>
  );
}

/** A table row that opens a detail row under it. The name cell holds the button,
 *  so the row works from the keyboard. */
function OpenCell({ open, onClick, children }: { open: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <td className={td}>
      <button onClick={onClick} aria-expanded={open} className="inline-flex items-center gap-1 text-left font-medium text-slate-800 hover:text-blue-700">
        <ChevronRight className={`size-3.5 shrink-0 text-slate-400 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
        {children}
      </button>
    </td>
  );
}

function Verdict({ l }: { l: Leg }) {
  if (l.unscored) return <span className="text-slate-400" title="Chặng từ D001 ra chi nhánh: tính km, không chấm giờ">Không chấm</span>;
  if (l.on_time == null) return <span className="text-slate-400" title="Thiếu giờ hoặc chưa tính được km">—</span>;
  if (l.on_time) return <span className="font-semibold text-green-700">Đạt</span>;
  const over = l.tat_mins != null && l.benchmark_mins != null ? l.tat_mins - l.benchmark_mins : null;
  return <span className="font-semibold text-red-600">Trễ{over != null ? ` ${over}'` : ""}{l.long_gap ? " · lâu" : ""}</span>;
}

/** One driver's legs for the day, in the order ridden. */
function DriverLegs({ driverId, date }: { driverId: string; date: string }) {
  const [legs, setLegs] = useState<Leg[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/tat/daily?date=${date}&driver=${driverId}`)
      .then((r) => r.json())
      .then((j) => { if (!live) return; if (j.ok) setLegs(j.legs); else setError(j.error ?? "Không tải được các chặng."); })
      .catch(() => live && setError("Không kết nối được máy chủ."));
    return () => { live = false; };
  }, [driverId, date]);

  if (error) return <p className="px-3 py-2 text-sm text-red-600">{error}</p>;
  if (!legs) return <div className="flex justify-center py-3 text-slate-400"><Loader2 className="size-4 animate-spin" /></div>;
  return (
    <table className="w-full text-xs">
      <thead className={head}>
        <tr>
          <th className="font-semibold px-2 py-1.5 text-left">Chặng</th>
          <th className="font-semibold px-2 py-1.5 text-right">Giờ</th>
          <th className="font-semibold px-2 py-1.5 text-right">Km</th>
          <th className="font-semibold px-2 py-1.5 text-right" title="Thời gian được chấm: từ lúc rời điểm trước (hoặc lúc chuyến kế tiếp có, nếu muộn hơn) đến lúc tới">Thực tế</th>
          <th className="font-semibold px-2 py-1.5 text-right" title="Số cao hơn giữa quy tắc km (km làm tròn lên × 4 phút) và thời gian bản đồ ước tính">Mục tiêu</th>
          <th className="font-semibold px-2 py-1.5 text-right">Kết quả</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {legs.map((l) => (
          <tr key={l.seq} className={l.on_time === false ? "bg-red-50/60" : undefined}>
            <td className="px-2 py-1.5 text-slate-700">
              <span className="text-slate-400 mr-1">{l.seq}</span>
              <span title={l.from_name ?? ""}>{place(l.from_name)}</span>
              <span className="text-slate-400"> → </span>
              <span title={l.to_name ?? ""}>{place(l.to_name)}</span>
            </td>
            <td className="px-2 py-1.5 text-right text-slate-600 whitespace-nowrap">{hm(l.departed_ts)}–{hm(l.arrived_ts)}</td>
            <td className="px-2 py-1.5 text-right text-slate-600">{l.distance_km ?? "—"}</td>
            <td className="px-2 py-1.5 text-right text-slate-800 whitespace-nowrap">
              {l.tat_mins == null ? "—" : `${l.tat_mins}'`}
              {l.idle_mins > 0 && (
                <span className="block text-[10px] text-slate-400" title={l.available_at ? `Chuyến kế tiếp có lúc ${hm(l.available_at)}` : undefined}>
                  trừ {l.idle_mins}&apos; chờ chuyến
                </span>
              )}
            </td>
            <td className="px-2 py-1.5 text-right text-slate-600 whitespace-nowrap"
                title={`Quy tắc km: ${l.target_mins ?? "—"}' · Bản đồ: ${l.eta_mins ?? "—"}'`}>
              {l.benchmark_mins == null ? "—" : `${l.benchmark_mins}'`}
            </td>
            <td className="px-2 py-1.5 text-right whitespace-nowrap"><Verdict l={l} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TatDailyPanel() {
  const [date, setDate] = useState(yesterday);
  const [data, setData] = useState<DayReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<"all" | "FT" | "PT">("all");
  const [openDriver, setOpenDriver] = useState<string | null>(null);
  const [openStatus, setOpenStatus] = useState<string | null>(null);
  const [openOther, setOpenOther] = useState(false);

  const load = useCallback(async (d: string) => {
    setLoading(true);
    setError(null);
    setOpenDriver(null); setOpenStatus(null); setOpenOther(false);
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
  const drivers = (data?.drivers ?? []).filter((d) => group === "all" || groupOf(d.driver_name) === group);
  const chip = (on: boolean) => `px-2 py-0.5 rounded-md text-xs font-semibold ${on ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`;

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
            <Section
              title="TAT vận chuyển"
              extra={data.drivers.length > 0 && (
                <div className="border-t border-slate-200">
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <p className="text-xs font-semibold text-slate-700">Theo tài xế <span className="font-normal text-slate-500">· nhiều chặng không đạt nhất trước · bấm để xem từng chặng</span></p>
                    <div role="group" aria-label="Lọc nhóm tài xế" className="flex gap-1">
                      {(["all", "FT", "PT"] as const).map((g) => (
                        <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)} className={chip(group === g)}>
                          {g === "all" ? "Tất cả" : g}
                        </button>
                      ))}
                    </div>
                  </div>
                  <table className="w-full text-sm">
                    <thead className={head}>
                      <tr><th className={th}>Tài xế</th><th className={th}>Chặng</th><th className={th}>Đạt</th><th className={th}>Không đạt</th><th className={th}>% Đạt</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drivers.map((d) => {
                        const open = openDriver === d.driver_id;
                        return (
                          <Fragment key={d.driver_id}>
                            <tr className={open ? "bg-slate-50" : "hover:bg-slate-50"}>
                              <OpenCell open={open} onClick={() => setOpenDriver(open ? null : d.driver_id)}>
                                <DriverName full={d.driver_name} className="font-medium text-slate-800" />
                              </OpenCell>
                              <td className={td}>{d.total}</td>
                              <td className={`${td} text-green-700`}>{d.pass}</td>
                              <td className={`${td} ${d.fail ? "font-semibold text-red-600" : "text-slate-400"}`}>{d.fail}</td>
                              <td className={td}>{pct(d.pass, d.total)}</td>
                            </tr>
                            {open && (
                              <tr><td colSpan={5} className="bg-slate-50 px-2 pb-2"><DriverLegs driverId={d.driver_id} date={data.date} /></td></tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            >
              <thead className={head}>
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
              <thead className={head}>
                <tr><th className={th}>Nhóm chuyến</th><th className={th}>Số chuyến</th><th className={th}>Tỷ lệ</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.trips ? (
                  <>
                    {GROUPS.filter(([k]) => k !== "Khác" || data.trips![k] > 0).map(([k, label]) => (
                      <Fragment key={k}>
                        <tr>
                          {k === "Khác" ? (
                            <OpenCell open={openOther} onClick={() => setOpenOther(!openOther)}>{label}</OpenCell>
                          ) : (
                            <td className={`${td} font-medium text-slate-800`}>{label}</td>
                          )}
                          <td className={td}>{data.trips![k]}</td>
                          <td className={td}>{pct(data.trips![k], tripTotal)}</td>
                        </tr>
                        {k === "Khác" && openOther && (
                          <tr><td colSpan={3} className="bg-slate-50 px-3 py-2">
                            <p className="text-[11px] text-slate-500 mb-1">Chuyến không thuộc nhóm nào — nhãn mới cần được xếp nhóm:</p>
                            <ul className="text-xs text-slate-700 space-y-0.5">
                              {data.other.map((j) => (
                                <li key={j.job_id}>
                                  <span className="font-mono">{j.reference ?? j.job_id}</span>
                                  <span className="text-slate-500"> · {j.labels.length ? j.labels.join(", ") : "không nhãn"}</span>
                                </li>
                              ))}
                            </ul>
                          </td></tr>
                        )}
                      </Fragment>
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
              <thead className={head}>
                <tr><th className={th}>Trạng thái</th><th className={th}>Fulltime</th><th className={th}>Tỷ lệ FT</th><th className={th}>Parttime</th><th className={th}>Tỷ lệ PT</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ATT.filter((st) => st !== "approved" || data.attendance.FT[st] || data.attendance.PT[st]).map((st) => {
                  const open = openStatus === st;
                  const who = data.people.filter((p) => p.s === st);
                  return (
                    <Fragment key={st}>
                      <tr className={open ? "bg-slate-50" : undefined}>
                        {who.length ? (
                          <OpenCell open={open} onClick={() => setOpenStatus(open ? null : st)}>{STATUS_LABEL[st]}</OpenCell>
                        ) : (
                          <td className={`${td} font-medium text-slate-800`}>{STATUS_LABEL[st]}</td>
                        )}
                        <td className={td}>{data.attendance.FT[st] ?? 0}</td>
                        <td className={td}>{pct(data.attendance.FT[st] ?? 0, attTotal("FT"))}</td>
                        <td className={td}>{data.attendance.PT[st] ?? 0}</td>
                        <td className={td}>{pct(data.attendance.PT[st] ?? 0, attTotal("PT"))}</td>
                      </tr>
                      {open && (
                        <tr><td colSpan={5} className="bg-slate-50 px-2 pb-2">
                          <table className="w-full text-xs">
                            <thead className={head}>
                              <tr>
                                <th className="font-semibold px-2 py-1.5 text-left">Tài xế</th>
                                <th className="font-semibold px-2 py-1.5 text-left">Ca</th>
                                <th className="font-semibold px-2 py-1.5 text-left" title="Chấm công vào (hoặc lần lấy mẫu đầu tiên) → chấm công ra (hoặc chuyến cuối)">Thực tế</th>
                                <th className="font-semibold px-2 py-1.5 text-left">Ghi chú</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {who.map((p) => (
                                <tr key={p.driver_id}>
                                  <td className="px-2 py-1.5 text-slate-800">
                                    {p.name}
                                    <span className={`ml-1.5 rounded px-1 text-[10px] font-semibold ${p.type === "PT" ? "bg-violet-100 text-violet-700" : "bg-slate-100 text-slate-600"}`}>{p.type}</span>
                                    {p.code && <span className="ml-1 text-slate-400">{p.code}</span>}
                                  </td>
                                  <td className="px-2 py-1.5 text-slate-600">{p.p ?? "—"}</td>
                                  <td className="px-2 py-1.5 text-slate-600">{p.a ?? "—"}</td>
                                  <td className="px-2 py-1.5 text-slate-500">{p.t?.join(" · ") ?? ""}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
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
