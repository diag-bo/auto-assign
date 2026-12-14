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
 *
 * The per-driver table can be searched by name or staff code, sorted by any
 * count, narrowed to one Job_id (the drivers who rode it, and in their legs only
 * the legs that leave or reach that job's stops), and downloaded as CSV. All of
 * that runs in the browser on the response already loaded. The CSV has a row per
 * leg (the drivers and Job_id on screen); it reads the day's legs once, on the
 * click, and reuses them for later clicks on the same day.
 *
 * Báo kẹt xe: the day's driver traffic reports come in the same response, each with
 * the leg it fell on. They are listed in their own table (the leg's verdict beside
 * each, the driver's own Google Maps screenshots and a map on click), counted beside
 * the driver's name, and marked on the leg.
 * The map is OpenStreetMap drawn from the stored coordinates, and the Google Maps
 * link is a plain Maps URL: neither bills a request.
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, AlertCircle, ChevronRight, Search, Hash, Download, Sheet, ArrowDown, ArrowUp, ArrowUpDown, X, TrafficCone, Map as MapIcon, ExternalLink, Camera, ImageOff, CameraOff } from "lucide-react";
import { splitDriverName } from "@/lib/driver-label";
import { STATUS_LABEL } from "@/lib/shift-grid";
import { DriverName } from "./driver-name";
import { TrafficMap } from "./traffic-map";
import { mapsLink, matchLeg, type TrafficReport } from "@/lib/traffic-report";
import { jamLevel, worstLevel, type JamLevel, type JamScore } from "@/lib/traffic-color";

type Count = { total: number; pass: number; fail: number };
/** jobs: every Job_id on the driver's legs; trips: how many of them the trips
 *  table counts as completed trips (null when Cartrack could not be read). */
type DriverTat = Count & { driver_id: string; driver_name: string; jobs: number[]; trips: number | null };
type Person = { driver_id: string; name: string; code: string; type: "FT" | "PT"; s: string; p?: string; a?: string; t?: string[] };
type Leg = {
  seq: number; from_job_id: number | null; to_job_id: number | null; from_name: string | null; to_name: string | null; departed_ts: string | null; arrived_ts: string | null;
  available_at: string | null; tat_mins: number | null; idle_mins: number; distance_km: number | null;
  target_mins: number | null; eta_mins: number | null; benchmark_mins: number | null;
  on_time: boolean | null; long_gap: boolean; unscored: boolean;
};

/** Bảng ca's statuses, in the report's order. */
const ATT = ["ok", "short", "absent", "leave", "noshift", "approved"] as const;
const GROUPS: [string, string][] = [
  ["PSC", "PSC"], ["C&H", "C&H"], ["AHC", "AHC"], ["KQ/VT", "Giao kết quả + Vật tư + Trả mẫu"], ["Khác", "Khác"],
];

type LegVerdict = { seq: number; on_time: boolean | null; unscored: boolean; tat_mins: number | null; benchmark_mins: number | null };
type Traffic = TrafficReport & { leg: LegVerdict | null };

interface DayReport {
  ok: boolean;
  date: string;
  tat: { all: Count; FT: Count; PT: Count };
  drivers: DriverTat[];
  trips: Record<string, number> | null;
  other: { job_id: number; reference: string | null; labels: string[] }[];
  attendance: { FT: Record<string, number>; PT: Record<string, number> };
  people: Person[];
  /** Absent from a server that predates Báo kẹt xe. */
  traffic?: Traffic[];
  /** Taps never followed by a screenshot: not reports, only counted. */
  traffic_unsent?: number;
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

/** Case- and accent-free, so "hung" finds "Hùng" and "dc1003" finds the code. */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
const failShare = (d: Count) => (d.total > 0 ? d.fail / d.total : 0);
const pct1 = (n: number, d: number) => (d > 0 ? String(Math.round((n / d) * 1000) / 10) : "");
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** A CSV the browser saves; the BOM makes Excel read the Vietnamese right. */
function downloadCsv(name: string, head: string[], rows: unknown[][]) {
  const cell = (v: unknown) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const body = [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + body], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

type SortKey = "name" | "trips" | "total" | "pass" | "fail" | "failPct";
const SORT_VALUE: Record<SortKey, (d: DriverTat) => number | string> = {
  name: (d) => fold(splitDriverName(d.driver_name).name),
  trips: (d) => d.trips ?? -1,
  total: (d) => d.total,
  pass: (d) => d.pass,
  fail: (d) => d.fail,
  failPct: failShare,
};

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

function verdictText(l: Leg): string {
  if (l.unscored) return "Không chấm";
  if (l.on_time == null) return "";
  if (l.on_time) return "Đạt";
  return l.long_gap ? "Trễ (lâu)" : "Trễ";
}

const LEG_HEAD = ["Ngày", "Mã NV", "Tài xế", "Loại", "Chặng", "Từ", "Đến", "Job_id đi", "Job_id đến", "Rời", "Tới", "Km",
  "Thực tế (phút)", "Chờ chuyến (phút)", "Mục tiêu (phút)", "Quy tắc km (phút)", "Bản đồ (phút)", "Kết quả"];
/** One CSV row per leg, the same columns in the per-driver and the whole-table export. */
function legRow(date: string, driverName: string, l: Leg): unknown[] {
  const { code, name } = splitDriverName(driverName);
  return [dmy(date), code ?? "", name, groupOf(driverName) ?? "", l.seq, l.from_name, l.to_name, l.from_job_id, l.to_job_id,
    l.departed_ts ? hm(l.departed_ts) : "", l.arrived_ts ? hm(l.arrived_ts) : "", l.distance_km, l.tat_mins, l.idle_mins || "",
    l.benchmark_mins, l.target_mins, l.eta_mins, verdictText(l)];
}

/** A Job_id on a leg: tap it to show only that job's legs, tap again to show all. */
function JobChip({ id, active, onPick }: { id: number | null; active: boolean; onPick: (id: number | null) => void }) {
  if (id == null) return <span className="text-slate-300">—</span>;
  return (
    <button
      onClick={() => onPick(active ? null : id)} aria-pressed={active}
      title={active ? "Bỏ lọc Job_id" : "Chỉ xem các chặng của Job_id này"}
      className={`font-mono rounded px-1 ${active ? "bg-blue-600 text-white" : "text-slate-500 hover:bg-blue-50 hover:text-blue-700"}`}
    >{id}</button>
  );
}

/** One driver's legs for the day, in the order ridden. With a Job_id picked,
 *  only the legs that leave or reach that job's stops. */
function DriverLegs({ driverId, driverName, date, job, onPickJob, reports }: {
  driverId: string; driverName: string; date: string; job: number | null; onPickJob: (id: number | null) => void; reports: TrafficReport[];
}) {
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
  const shown = job == null ? legs : legs.filter((l) => l.from_job_id === job || l.to_job_id === job);
  // Which legs the driver reported traffic on (Báo kẹt xe), by leg number.
  const jams = new Map<number, TrafficReport[]>();
  for (const r of reports) { const l = matchLeg(r, legs); if (l) jams.set(l.seq, [...(jams.get(l.seq) ?? []), r]); }
  const exportLegs = () => {
    const { code } = splitDriverName(driverName);
    downloadCsv(`chang-${code ?? driverId.slice(0, 8)}-${date}${job != null ? `-job${job}` : ""}.csv`,
      LEG_HEAD, shown.map((l) => legRow(date, driverName, l)));
  };
  return (
    <>
    <div className="flex items-center justify-between gap-2 px-2 pt-1.5">
      <p className="text-[11px] text-slate-500">
        {job != null ? (
          <>Chỉ các chặng của Job_id <span className="font-mono">{job}</span> · {shown.length}/{legs.length} chặng ·{" "}
            <button onClick={() => onPickJob(null)} className="text-blue-700 hover:underline">xem tất cả</button></>
        ) : <>{legs.length} chặng · bấm Job_id để lọc</>}
      </p>
      <button onClick={exportLegs} disabled={!shown.length} title="Tải các chặng đang xem (CSV)"
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40">
        <Download className="size-3.5" aria-hidden="true" /> CSV
      </button>
    </div>
    <table className="w-full text-xs">
      <thead className={head}>
        <tr>
          <th className="font-semibold px-2 py-1.5 text-left">Chặng</th>
          <th className="font-semibold px-2 py-1.5 text-left" title="Job_id của điểm rời → điểm tới">Job_id</th>
          <th className="font-semibold px-2 py-1.5 text-right">Giờ</th>
          <th className="font-semibold px-2 py-1.5 text-right">Km</th>
          <th className="font-semibold px-2 py-1.5 text-right" title="Thời gian được chấm: từ lúc rời điểm trước (hoặc lúc chuyến kế tiếp có, nếu muộn hơn) đến lúc tới">Thực tế</th>
          <th className="font-semibold px-2 py-1.5 text-right" title="Số cao hơn giữa quy tắc km (km làm tròn lên × 4 phút) và thời gian bản đồ ước tính, cộng thêm 4 phút">Mục tiêu</th>
          <th className="font-semibold px-2 py-1.5 text-right">Kết quả</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {shown.map((l) => (
          <tr key={l.seq} className={l.on_time === false ? "bg-red-50/60" : undefined}>
            <td className="px-2 py-1.5 text-slate-700">
              <span className="text-slate-400 mr-1">{l.seq}</span>
              <span title={l.from_name ?? ""}>{place(l.from_name)}</span>
              <span className="text-slate-400"> → </span>
              <span title={l.to_name ?? ""}>{place(l.to_name)}</span>
            </td>
            <td className="px-2 py-1.5 whitespace-nowrap">
              <JobChip id={l.from_job_id} active={job != null && l.from_job_id === job} onPick={onPickJob} />
              <span className="text-slate-300"> → </span>
              <JobChip id={l.to_job_id} active={job != null && l.to_job_id === job} onPick={onPickJob} />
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
                title={`Quy tắc km: ${l.target_mins ?? "—"}' · Bản đồ: ${l.eta_mins ?? "—"}' · cộng 4'`}>
              {l.benchmark_mins == null ? "—" : `${l.benchmark_mins}'`}
            </td>
            <td className="px-2 py-1.5 text-right whitespace-nowrap">
              {jams.has(l.seq) && (
                <span title={`Báo kẹt xe lúc ${jams.get(l.seq)!.map((r) => hm(r.reported_at)).join(", ")}`}>
                  <TrafficCone className="inline size-3.5 mr-1 align-[-2px] text-amber-500" aria-label="Tài xế báo kẹt xe trên chặng này" />
                </span>
              )}
              <Verdict l={l} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </>
  );
}

/** The TAT verdict of the leg a traffic report fell on. */
function TrafficVerdict({ leg }: { leg: LegVerdict | null }) {
  if (!leg) return <span className="text-slate-400" title="Chưa có chặng TAT khớp giờ báo (hôm nay chưa chốt, hoặc chặng không được lưu)">Chưa có TAT</span>;
  if (leg.unscored) return <span className="text-slate-400">Không chấm</span>;
  if (leg.on_time == null) return <span className="text-slate-400">—</span>;
  if (leg.on_time) return <span className="font-semibold text-green-700">Đạt</span>;
  const over = leg.tat_mins != null && leg.benchmark_mins != null ? leg.tat_mins - leg.benchmark_mins : null;
  return <span className="font-semibold text-red-600">Trễ{over != null ? ` ${over}'` : ""}</span>;
}

/** What the screenshot colours say (lib/traffic-color.ts): Google draws the route blue
 *  where it is clear, orange where slow, red where jammed. A hint read by the phone. */
const JAM_LOOK: Record<JamLevel, { dot: string; label: string; why: string }> = {
  jam: { dot: "bg-red-600", label: "Kẹt", why: "Ảnh có đoạn đường màu đỏ trên lộ trình" },
  slow: { dot: "bg-orange-400", label: "Chậm", why: "Ảnh có đoạn đường màu cam trên lộ trình" },
  clear: { dot: "bg-blue-500", label: "Thông", why: "Lộ trình trong ảnh chủ yếu màu xanh" },
  none: { dot: "bg-slate-300", label: "Không thấy đường", why: "Không tìm thấy lộ trình Google Maps trong ảnh" },
};
const jamPct = (s: JamScore | null | undefined) => (s ? ` · đỏ ${s.red}%, cam ${s.orange}%` : "");

function JamChip({ level, score }: { level: JamLevel; score?: JamScore | null }) {
  const look = JAM_LOOK[level];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-700" title={`${look.why}${jamPct(score)}. Máy đọc màu ảnh, chỉ để tham khảo.`}>
      <span className={`inline-block size-2.5 rounded-full ${look.dot}`} aria-hidden="true" />
      {look.label}
    </span>
  );
}

/** A driver's screenshot of Google Maps, opening full size in a new tab. */
function Shot({ url, n, score }: { url: string; n: number; score?: JamScore | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="shrink-0 space-y-0.5">
    <a href={url} target="_blank" rel="noreferrer" title={`Mở ảnh ${n} (tab mới)`}
      className="block h-40 w-24 rounded-md border border-slate-300 overflow-hidden bg-white hover:border-blue-500">
      {broken
        ? <span className="size-full grid place-items-center text-slate-500 text-[11px]"><ImageOff className="size-4" />Ảnh {n}</span>
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={url} alt={`Ảnh Google Maps tài xế chụp ${n}`} loading="lazy" className="size-full object-cover object-top" onError={() => setBroken(true)} />}
    </a>
    {score !== undefined && <JamChip level={jamLevel(score)} score={score} />}
    </div>
  );
}

const pt = (lat: number | null, lon: number | null, label: string) => (lat != null && lon != null ? { lat, lon, label } : null);

/** Hiệu suất → Theo ngày → "Báo kẹt xe": every report of the day against its leg. */
function TrafficSection({ rows, unsent }: { rows: Traffic[]; unsent: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const late = rows.filter((r) => r.leg?.on_time === false).length;
  return (
    <section className="rounded-lg border border-amber-200 overflow-hidden">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-amber-50 px-3 py-2 border-b border-amber-200">
        <TrafficCone className="size-3.5 text-amber-500" aria-hidden="true" />
        Báo kẹt xe
        <span className="font-normal text-slate-500">· {rows.length} lần báo{rows.length ? ` · ${late} trên chặng trễ` : ""}</span>
        {unsent > 0 && (
          <span className="inline-flex items-center gap-1 font-normal text-slate-400" title="Tài xế bấm Báo kẹt xe nhưng không gửi ảnh Google Maps. Không tính là lần báo.">
            <CameraOff className="size-3.5" aria-hidden="true" />{unsent} lượt bấm không gửi ảnh
          </span>
        )}
      </h3>
      {rows.length === 0 ? (
        <p className="px-3 py-2 text-xs text-slate-500">Không có tài xế nào báo kẹt xe trong ngày này.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className={head}>
            <tr>
              <th className={`${th} w-16`}>Giờ</th>
              <th className={th}>Tài xế</th>
              <th className={th}>Chặng</th>
              <th className={th} title="Kết quả TAT của chặng có giờ báo nằm trong (từ lúc rời điểm trước đến lúc tới)">TAT chặng</th>
              <th className={th} title="Màu đường trong ảnh Google Maps tài xế gửi (xanh = thông, cam = chậm, đỏ = kẹt). Máy đọc màu, chỉ để tham khảo.">Ảnh cho thấy</th>
              <th className={th}>Bản đồ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const isOpen = open === r.id;
              const link = mapsLink({ lat: r.from_lat, lon: r.from_lon }, { lat: r.to_lat, lon: r.to_lon }, { lat: r.driver_lat, lon: r.driver_lon });
              const shots = r.photo_urls ?? [];
              const hasMap = shots.length > 0 || r.driver_lat != null || r.from_lat != null || r.to_lat != null;
              return (
                <Fragment key={r.id}>
                  <tr className={r.leg?.on_time === false ? "bg-red-50/60" : undefined}>
                    <td className={`${td} whitespace-nowrap text-slate-700`}>
                      {hm(r.reported_at)}
                      {r.taps > 1 && <span className="block text-[10px] text-slate-400" title={`Báo lần cuối lúc ${hm(r.last_reported_at)}`}>{r.taps} lần</span>}
                    </td>
                    <td className={td}><DriverName full={r.driver_name ?? ""} className="text-slate-800" /></td>
                    <td className={`${td} text-slate-700`}>
                      <span title={r.from_name ?? ""}>{r.from_name ? place(r.from_name) : "Đầu ca"}</span>
                      <span className="text-slate-400"> → </span>
                      <span title={r.to_name ?? ""}>{place(r.to_name)}</span>
                      {r.leg && <span className="ml-1 text-[10px] text-slate-400">chặng {r.leg.seq}</span>}
                    </td>
                    <td className={`${td} whitespace-nowrap`}><TrafficVerdict leg={r.leg} /></td>
                    <td className={`${td} whitespace-nowrap`}>
                      {(() => {
                        const lvl = worstLevel(shots.map((_, i) => r.photo_jam?.[i] ?? null));
                        if (!lvl) return <span className="text-slate-400">{shots.length ? "—" : "Chưa có ảnh"}</span>;
                        const top = (r.photo_jam ?? []).filter((x): x is JamScore => !!x).sort((a, b) => b.red + b.orange - (a.red + a.orange))[0];
                        return <JamChip level={lvl} score={top} />;
                      })()}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>
                      {hasMap && (
                        <button onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen} title="Xem vị trí lúc báo trên bản đồ"
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${isOpen ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                          {shots.length > 0 ? <Camera className="size-3.5" aria-hidden="true" /> : <MapIcon className="size-3.5" aria-hidden="true" />}
                          Xem{shots.length > 0 ? ` · ${shots.length} ảnh` : ""}
                        </button>
                      )}
                      {link && (
                        <a href={link} target="_blank" rel="noopener noreferrer" title="Mở chặng trên Google Maps (giao thông hiện tại, không phải lúc báo)"
                          className="ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-blue-700 hover:bg-blue-50">
                          <ExternalLink className="size-3.5" aria-hidden="true" /> Google
                        </a>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr><td colSpan={6} className="bg-slate-50 px-3 py-2 space-y-1">
                      {shots.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Ảnh Google Maps tài xế chụp">
                          {shots.map((u, i) => <Shot key={u} url={u} n={i + 1} score={r.photo_jam?.[i] ?? null} />)}
                        </div>
                      )}
                      <TrafficMap
                        from={pt(r.from_lat, r.from_lon, place(r.from_name) || "Điểm trước")}
                        to={pt(r.to_lat, r.to_lon, place(r.to_name) || "Điểm tới")}
                        driver={pt(r.driver_lat, r.driver_lon, `Tài xế lúc ${hm(r.reported_at)}`)} />
                      <p className="text-[11px] text-slate-500">
                        Xanh: điểm rời · Đỏ: điểm tới · Cam: vị trí tài xế từ app Cartrack
                        {r.position_age_s != null && r.position_age_s > 600 ? ` (vị trí cũ ${Math.round(r.position_age_s / 60)} phút lúc báo)` : ""}
                        {r.driver_lat == null ? " (không có vị trí lúc báo)" : ""}.
                        Đường nét đứt nối các điểm, không phải đường đã đi.
                      </p>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A column head that sorts the driver table; tap again to flip the order. */
function SortTh({ k, sort, onSort, children, title }: {
  k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void; children: React.ReactNode; title?: string;
}) {
  const on = sort.key === k;
  const Icon = !on ? ArrowUpDown : sort.dir === -1 ? ArrowDown : ArrowUp;
  return (
    <th className={th} aria-sort={on ? (sort.dir === -1 ? "descending" : "ascending") : "none"}>
      <button onClick={() => onSort(k)} title={title} className={`inline-flex items-center gap-0.5 uppercase ${on ? "text-slate-900" : "hover:text-slate-900"}`}>
        {children}
        <Icon className={`size-3 shrink-0 ${on ? "" : "text-slate-300"}`} aria-hidden="true" />
      </button>
    </th>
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
  const [query, setQuery] = useState("");
  const [jobText, setJobText] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "fail", dir: -1 });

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
  const job = /^\d+$/.test(jobText.trim()) ? Number(jobText.trim()) : null;
  const drivers = useMemo(() => {
    const q = fold(query.trim());
    const rows = (data?.drivers ?? []).filter((d) =>
      (group === "all" || groupOf(d.driver_name) === group) &&
      (!q || fold(d.driver_name).includes(q)) &&
      (job == null || d.jobs.includes(job)));
    const v = SORT_VALUE[sort.key];
    // Stable sort: ties keep the server's worst-first order.
    return rows.sort((a, b) => {
      const x = v(a), y = v(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [data, group, query, job, sort]);
  const jamsBy = useMemo(() => {
    const m = new Map<string, Traffic[]>();
    for (const r of data?.traffic ?? []) m.set(r.driver_id, [...(m.get(r.driver_id) ?? []), r]);
    return m;
  }, [data]);
  const onSort = (k: SortKey) =>
    setSort((s) => (s.key === k ? { key: k, dir: s.dir === 1 ? -1 : 1 } : { key: k, dir: k === "name" ? 1 : -1 }));
  // One driver rode the Job_id typed in: open their legs straight away.
  const only = job != null && drivers.length === 1 ? drivers[0].driver_id : null;
  useEffect(() => { if (only) setOpenDriver(only); }, [only]);
  // The day's legs for the per-leg CSV: read on the first click, kept for the day.
  const [allLegs, setAllLegs] = useState<{ date: string; legs: (Leg & { driver_id: string })[] } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const exportLegs = async () => {
    if (!data) return;
    setExportErr(null);
    let legs = allLegs?.date === data.date ? allLegs.legs : null;
    if (!legs) {
      setExporting(true);
      try {
        const j = await (await fetch(`/api/tat/daily?date=${data.date}&driver=all`)).json();
        if (!j.ok) { setExportErr(j.error ?? "Không tải được các chặng."); return; }
        legs = j.legs as (Leg & { driver_id: string })[];
        setAllLegs({ date: data.date, legs });
      } catch {
        setExportErr("Không kết nối được máy chủ.");
        return;
      } finally {
        setExporting(false);
      }
    }
    // The drivers on screen, in the table's order; with a Job_id, only that job's legs.
    const by = new Map<string, (Leg & { driver_id: string })[]>();
    for (const l of legs) {
      if (job != null && l.from_job_id !== job && l.to_job_id !== job) continue;
      by.set(l.driver_id, [...(by.get(l.driver_id) ?? []), l]);
    }
    const rows = drivers.flatMap((d) => (by.get(d.driver_id) ?? []).sort((a, b) => a.seq - b.seq).map((l) => legRow(data.date, d.driver_name, l)));
    downloadCsv(`hieu-suat-chang-${data.date}${job != null ? `-job${job}` : ""}.csv`, LEG_HEAD, rows);
  };
  const exportDrivers = () => {
    if (!data) return;
    downloadCsv(`hieu-suat-tai-xe-${data.date}${job != null ? `-job${job}` : ""}.csv`,
      ["Ngày", "Mã NV", "Tài xế", "Loại", "Chuyến", "Chặng", "Đạt", "Không đạt", "% Đạt", "% Không đạt", "Job_id"],
      drivers.map((d) => {
        const { code, name } = splitDriverName(d.driver_name);
        return [dmy(data.date), code ?? "", name, groupOf(d.driver_name) ?? "", d.trips ?? "", d.total, d.pass, d.fail,
          pct1(d.pass, d.total), pct1(d.fail, d.total), d.jobs.join(" ")];
      }));
  };
  const field = "h-8 w-full rounded-md border border-slate-300 bg-white pl-7 pr-7 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-600";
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
                    <p className="text-xs font-semibold text-slate-700">Theo tài xế <span className="font-normal text-slate-500">· bấm tên để xem từng chặng · bấm tiêu đề cột để sắp xếp</span></p>
                    <div role="group" aria-label="Lọc nhóm tài xế" className="flex gap-1">
                      {(["all", "FT", "PT"] as const).map((g) => (
                        <button key={g} aria-pressed={group === g} onClick={() => setGroup(g)} className={chip(group === g)}>
                          {g === "all" ? "Tất cả" : g}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
                    <div className="relative flex-1 min-w-40">
                      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm tài xế (tên, mã NV)"
                        aria-label="Tìm tài xế" className={field} />
                    </div>
                    <div className="relative w-36">
                      <Hash className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                      <input value={jobText} onChange={(e) => setJobText(e.target.value.replace(/\D/g, ""))} inputMode="numeric"
                        placeholder="Job_id" aria-label="Lọc theo Job_id" title="Chỉ tài xế có chặng thuộc Job_id này, và chỉ các chặng đó"
                        className={`${field} font-mono`} />
                      {jobText && (
                        <button onClick={() => setJobText("")} aria-label="Bỏ lọc Job_id" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700">
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <button onClick={exportLegs} disabled={!drivers.length || exporting} title="Tải từng chặng của các tài xế đang xem (CSV)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40">
                      {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />} CSV chặng
                    </button>
                    <button onClick={exportDrivers} disabled={!drivers.length} title="Tải bảng tổng hợp theo tài xế (CSV)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                      <Sheet className="size-4" aria-hidden="true" /> Tổng hợp
                    </button>
                    {exportErr && <p role="alert" className="basis-full text-xs text-red-600">{exportErr}</p>}
                  </div>
                  <table className="w-full text-sm">
                    <thead className={head}>
                      <tr>
                        <SortTh k="name" sort={sort} onSort={onSort}>Tài xế</SortTh>
                        <SortTh k="trips" sort={sort} onSort={onSort} title="Số chuyến đã hoàn thành có trong các chặng của tài xế (cùng cách đếm với bảng Số lượng chuyến)">Chuyến</SortTh>
                        <SortTh k="total" sort={sort} onSort={onSort}>Chặng</SortTh>
                        <SortTh k="pass" sort={sort} onSort={onSort}>Đạt</SortTh>
                        <SortTh k="fail" sort={sort} onSort={onSort}>Không đạt</SortTh>
                        <SortTh k="failPct" sort={sort} onSort={onSort}>% Không đạt</SortTh>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drivers.map((d) => {
                        const open = openDriver === d.driver_id;
                        return (
                          <Fragment key={d.driver_id}>
                            <tr className={open ? "bg-slate-50" : "hover:bg-slate-50"}>
                              <OpenCell open={open} onClick={() => setOpenDriver(open ? null : d.driver_id)}>
                                <DriverName full={d.driver_name} className="font-medium text-slate-800" />
                                {(jamsBy.get(d.driver_id)?.length ?? 0) > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-600" title={`Báo kẹt xe ${jamsBy.get(d.driver_id)!.length} lần`}>
                                    <TrafficCone className="size-3.5" aria-label="Báo kẹt xe" />{jamsBy.get(d.driver_id)!.length}
                                  </span>
                                )}
                              </OpenCell>
                              <td className={td}>{d.trips ?? "—"}</td>
                              <td className={td}>{d.total}</td>
                              <td className={`${td} text-green-700`}>{d.pass}</td>
                              <td className={`${td} ${d.fail ? "font-semibold text-red-600" : "text-slate-400"}`}>{d.fail}</td>
                              <td className={`${td} ${d.fail ? "text-red-600" : "text-slate-400"}`}>{pct(d.fail, d.total)}</td>
                            </tr>
                            {open && (
                              <tr><td colSpan={6} className="bg-slate-50 px-2 pb-2">
                                <DriverLegs driverId={d.driver_id} driverName={d.driver_name} date={data.date}
                                  job={job} onPickJob={(id) => setJobText(id == null ? "" : String(id))} reports={jamsBy.get(d.driver_id) ?? []} />
                              </td></tr>
                            )}
                          </Fragment>
                        );
                      })}
                      {!drivers.length && (
                        <tr><td colSpan={6} className="px-3 py-3 text-sm text-slate-500">
                          {job != null ? `Không tài xế nào có chặng thuộc Job_id ${job} trong ngày này.` : "Không có tài xế nào khớp."}
                        </td></tr>
                      )}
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

            {data.traffic && <TrafficSection rows={data.traffic} unsent={data.traffic_unsent ?? 0} />}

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
                        <tr><td colSpan={6} className="bg-slate-50 px-2 pb-2">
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
