"use client";

/**
 * Lương → "Gửi xe". Claims at places with a recorded price are accepted on their
 * own; only a NEW place waits here, and approving it records the price. Any
 * submission can be cancelled with a reason, which gives its visits back.
 * "Thêm lượt đến" adds a visit our records missed (no completed Cartrack stop),
 * so the driver can then claim it on their own form.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, Loader2, MapPinPlus, Search, Trash2, X } from "lucide-react";
import { driverDisplayName, staffCode } from "@/lib/display-names";
import { payrollPeriod, runningPayMonth } from "@/lib/pay-period";
import type { ExtraVisit, ParkingDeclaration, ParkingPlace } from "@/lib/parking-fee";
import { vnDate } from "@/lib/time";

interface Row extends ParkingDeclaration {
  evidence?: { address: string; fee_vnd: number | null; visits: string[]; today_missing: boolean };
}
interface Data { month: string; waiting: Record<string, number>; rows: Row[]; extra: ExtraVisit[] | null }
interface Options { drivers: { driver_id: string; driver_name: string }[]; places: ParkingPlace[] }

const vnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;
const at = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
const label = (m: string) => `Tháng ${Number(m.slice(5))}/${m.slice(0, 4)}`;
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLowerCase();
const shift = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const STATUS: Record<string, string> = { pending: "Chờ duyệt", approved: "Đã duyệt", rejected: "Từ chối" };
const btn = "min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

/** Type to filter, pick one; the pick shows as a chip with ✕. */
function Picker<T>({ label, items, text, keyOf, value, onPick, sub }: {
  label: string; items: T[]; text: (t: T) => string; keyOf: (t: T) => string;
  value: T | null; onPick: (t: T | null) => void; sub?: (t: T) => string;
}) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const f = fold(q.trim());
    return f ? items.filter((t) => fold(`${text(t)} ${sub?.(t) ?? ""}`).includes(f)).slice(0, 8) : [];
  }, [q, items, text, sub]);
  if (value) return (
    <span className="flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2 text-xs">
      <span className="font-semibold text-slate-900">{text(value)}</span>
      <button type="button" aria-label={`Bỏ chọn ${label}`} onClick={() => onPick(null)} className="text-slate-500 hover:text-slate-900"><X className="size-3.5" /></button>
    </span>
  );
  return (
    <span className="relative">
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={label} placeholder={label}
        className="min-h-9 w-56 rounded-lg border border-slate-300 px-2 text-xs" />
      {hits.length > 0 && (
        <ul className="absolute left-0 top-full z-10 mt-1 w-72 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-lg">
          {hits.map((t) => (
            <li key={keyOf(t)}>
              <button type="button" onClick={() => { onPick(t); setQ(""); }} className="block w-full px-2 py-1.5 text-left hover:bg-slate-100">
                <span className="text-slate-900">{text(t)}</span>
                {sub && <span className="block text-slate-500">{sub(t)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

function AddVisitForm({ month, onDone, onClose }: { month: string; onDone: (msg: string) => Promise<void>; onClose: () => void }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [driver, setDriver] = useState<Options["drivers"][number] | null>(null);
  const [place, setPlace] = useState<ParkingPlace | null>(null);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { from } = payrollPeriod(month);
  const yesterday = new Date(Date.parse(`${vnDate()}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const last = payrollPeriod(month).to < yesterday ? payrollPeriod(month).to : yesterday;

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/pay/parking?options=1", { cache: "no-store" });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setOpts(body);
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    })();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driver || !place) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/pay/parking", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_visit", month, driver_id: driver.driver_id, place_id: place.id, date, note }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? `HTTP ${res.status}`); return; }
      await onDone(`Đã thêm 1 lượt đến ${place.name} ngày ${dm(date)} cho ${driverDisplayName(driver.driver_name)} — tài xế khai lại được ngay.`);
      setPlace(null); setDate(""); setNote("");
    } catch { setError("Mất kết nối — tải lại để xem đã lưu chưa."); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs">
      <p className="text-slate-700">Chỉ dùng khi tài xế có đến mà không có job Cartrack hoàn thành. Lượt thêm được tính như lượt đến thật.</p>
      {!opts && !error && <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" aria-label="Đang tải" />}
      {opts && (
        <div className="flex flex-wrap items-center gap-2">
          <Picker label="Tài xế" items={opts.drivers} value={driver} onPick={setDriver}
            keyOf={(d) => d.driver_id} text={(d) => `${staffCode(d.driver_name)} ${driverDisplayName(d.driver_name)}`} />
          <Picker label="Điểm gửi xe" items={opts.places} value={place} onPick={setPlace}
            keyOf={(p) => p.id} text={(p) => p.name} sub={(p) => p.address} />
          <input type="date" aria-label="Ngày" value={date} min={from} max={last} onChange={(e) => setDate(e.target.value)}
            className="min-h-9 rounded-lg border border-slate-300 px-2 text-xs" />
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} aria-label="Lý do" placeholder="Lý do (vd: mã job, ai xác nhận)"
            className="min-h-9 min-w-48 flex-1 rounded-lg border border-slate-300 px-2 text-xs" />
          <button type="submit" disabled={busy || !driver || !place || !date || !note.trim()}
            className="min-h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Thêm lượt</button>
          <button type="button" onClick={onClose} className={btn}>Đóng</button>
        </div>
      )}
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </form>
  );
}

type Decide = (body: { action: "approve" | "reject"; id: number; fee?: number; note?: string }) => Promise<boolean>;

function RejectForm({ row, decide, busy, onClose }: { row: Row; decide: Decide; busy: boolean; onClose: () => void }) {
  const [note, setNote] = useState("");
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={async (e) => {
      e.preventDefault();
      if (await decide({ action: "reject", id: row.id, note })) onClose();
    }}>
      <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} aria-label="Lý do" placeholder="Lý do (tài xế sẽ thấy)"
        className="min-h-9 min-w-48 flex-1 rounded-lg border border-slate-300 px-2 text-xs" />
      <button type="submit" disabled={busy || !note.trim()} className={`${btn} text-red-800`}>{row.status === "approved" ? "Huỷ phiếu" : "Từ chối"}</button>
      <button type="button" onClick={onClose} className={btn}>Đóng</button>
    </form>
  );
}

function PendingCard({ row, decide, busy }: { row: Row; decide: Decide; busy: boolean }) {
  const line = row.lines[0], ev = row.evidence;
  const [fee, setFee] = useState(String(ev?.fee_vnd ?? line.amount_vnd));
  const [rejecting, setRejecting] = useState(false);
  const known = ev?.fee_vnd != null;
  return (
    <li className="space-y-2 rounded-lg border border-amber-300 bg-white p-3 text-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-slate-900">{staffCode(row.driver_name)} {driverDisplayName(row.driver_name)}</span>
        <span className="text-slate-600">Gửi {at(row.created_at)}</span>
      </div>
      <div>
        <div className="font-semibold text-slate-900">{line.name}</div>
        {ev?.address && <div className="text-slate-600">{ev.address}</div>}
      </div>
      <div className="tabular-nums text-slate-900">Khai {line.times} × {vnd(line.amount_vnd)} = <b>{vnd(row.claimed_vnd)}</b></div>
      <div className="text-slate-700">
        Đã đến {ev?.visits.length ?? 0} lần trong kỳ{ev?.visits.length ? `: ${ev.visits.map(at).join(" · ")}` : ""}
        {ev?.today_missing && " (chưa tính chuyến hôm nay)"}
      </div>
      {ev && ev.visits.length < line.times && !ev.today_missing && <p className="text-red-800">Số lần khai nhiều hơn số lần đã đến.</p>}
      {rejecting ? <RejectForm row={row} decide={decide} busy={busy} onClose={() => setRejecting(false)} /> : (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-slate-700">
            {known ? "Giá đã lưu" : "Giá lưu cho điểm này"}
            <input inputMode="numeric" disabled={known} value={fee ? Number(fee).toLocaleString("vi-VN") : ""}
              onChange={(e) => setFee(e.target.value.replace(/\D/g, ""))}
              className="min-h-9 w-24 rounded-lg border border-slate-300 px-2 text-right tabular-nums disabled:bg-slate-100" />
          </label>
          <button type="button" disabled={busy || Number(fee) < line.amount_vnd} onClick={() => void decide({ action: "approve", id: row.id, fee: Number(fee) })}
            className="min-h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Duyệt</button>
          <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={btn}>Từ chối</button>
          {Number(fee) < line.amount_vnd && <span className="text-red-800">Giá thấp hơn mức tài xế khai — từ chối để tài xế gửi lại.</span>}
        </div>
      )}
    </li>
  );
}

export function ParkingReviewPanel() {
  const [month, setMonth] = useState(() => runningPayMonth(vnDate()));
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [cancelling, setCancelling] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/pay/parking?month=${month}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, [month]);
  useEffect(() => { setData(null); setError(null); setNotice(null); void load(); }, [load]);

  const decide: Decide = async (body) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch("/api/pay/parking", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? `HTTP ${res.status}`); if (res.status === 409) await load(); return false; }
      setNotice(body.action === "approve"
        ? `Đã duyệt và lưu giá.${j.others ? ` ${j.others} phiếu khác cùng điểm cũng được duyệt.` : ""}`
        : "Đã từ chối — tài xế có thể khai lại các lần này.");
      await load();
      return true;
    } catch { setError("Mất kết nối — tải lại để xem phiếu đã được lưu chưa."); return false; }
    finally { setBusy(false); }
  };

  const removeVisit = async (v: ExtraVisit) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch("/api/pay/parking", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_visit", visit_id: v.id }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? `HTTP ${res.status}`); return; }
      setNotice(`Đã xoá lượt ${v.place_name} ngày ${dm(v.visit_date)}.`);
      await load();
    } catch { setError("Mất kết nối — tải lại để xem đã xoá chưa."); }
    finally { setBusy(false); }
  };

  const pending = useMemo(() => (data?.rows ?? []).filter((r) => r.status === "pending"), [data]);
  const decided = useMemo(() => {
    const q = fold(query.trim());
    return (data?.rows ?? []).filter((r) => r.status !== "pending" &&
      (!q || fold(`${r.driver_name} ${r.lines.map((l) => l.name).join(" ")}`).includes(q)));
  }, [data, query]);
  const approved = useMemo(() => (data?.rows ?? []).filter((r) => r.status === "approved"), [data]);
  const total = approved.reduce((t, r) => t + r.claimed_vnd, 0);
  const elsewhere = Object.entries(data?.waiting ?? {}).filter(([m]) => m !== month).sort();
  const { from, to } = payrollPeriod(month);

  const exportXlsx = () => {
    const perDriver = new Map<string, { code: string; name: string; sum: number }>();
    for (const r of approved) {
      const d = perDriver.get(r.driver_id) ?? { code: staffCode(r.driver_name), name: driverDisplayName(r.driver_name), sum: 0 };
      d.sum += r.claimed_vnd;
      perDriver.set(r.driver_id, d);
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Mã NV", "Họ tên", "Tổng tiền gửi xe"],
      ...[...perDriver.values()].sort((a, b) => a.code.localeCompare(b.code)).map((d) => [d.code, d.name, d.sum]), ["", "Cộng", total]]), "Tổng");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Mã NV", "Họ tên", "Điểm gửi xe", "Giá 1 lần", "Số lần", "Thành tiền", "Gửi lúc"],
      ...approved.flatMap((r) => r.lines.map((l) => [staffCode(r.driver_name), driverDisplayName(r.driver_name), l.name, l.amount_vnd, l.times, l.claimed_vnd, at(r.created_at)]))]), "Chi tiết");
    XLSX.writeFile(wb, `Gui xe ${month}.xlsx`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Kỳ trước" onClick={() => setMonth((m) => shift(m, -1))} className="grid size-9 place-items-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"><ChevronLeft className="size-4" /></button>
        <h2 className="text-center text-base font-semibold text-slate-900 tabular-nums">{label(month)} <span className="text-xs font-normal text-slate-600">{dm(from)} – {dm(to)}</span></h2>
        <button type="button" aria-label="Kỳ sau" onClick={() => setMonth((m) => shift(m, 1))} className="grid size-9 place-items-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"><ChevronRight className="size-4" /></button>
        {busy && <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" aria-label="Đang tải" />}
        {elsewhere.map(([m, n]) => <button key={m} type="button" onClick={() => setMonth(m)} className="min-h-9 rounded-lg bg-amber-50 px-3 text-xs font-semibold text-amber-900">{label(m)}: {n} chờ duyệt</button>)}
        <button type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding} className={`${btn} ml-auto flex items-center gap-1.5`}><MapPinPlus className="size-3.5" aria-hidden /> Thêm lượt đến</button>
        <button type="button" onClick={exportXlsx} disabled={approved.length === 0} className={`${btn} flex items-center gap-1.5`}><Download className="size-3.5" aria-hidden /> Xuất Excel</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {adding && <AddVisitForm month={month} onClose={() => setAdding(false)} onDone={async (msg) => { setNotice(msg); await load(); }} />}
      {data?.extra && data.extra.length > 0 && (
        <section aria-label="Lượt đến thêm tay" className="rounded-lg border border-slate-200 bg-white p-3">
          <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900"><MapPinPlus className="size-4" aria-hidden /> Lượt đến thêm tay · {data.extra.length}</h3>
          <ul className="divide-y divide-slate-100 text-xs">
            {data.extra.map((v) => (
              <li key={v.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <span className="font-semibold text-slate-900">{staffCode(v.driver_name)} {driverDisplayName(v.driver_name)}</span>
                <span className="text-slate-700">{v.place_name} · {dm(v.visit_date)}</span>
                <span className="text-slate-600">{v.note}{v.added_by && ` — ${v.added_by}`}</span>
                <button type="button" disabled={busy} onClick={() => void removeVisit(v)} aria-label="Xoá lượt này"
                  className="ml-auto text-slate-500 hover:text-red-800 disabled:opacity-50"><Trash2 className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (
        <section aria-label="Điểm mới chờ duyệt" className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">Điểm mới chờ duyệt · {pending.length}</h3>
          {pending.length === 0
            ? <p className="text-xs text-slate-600">Không có. Điểm đã có giá được duyệt tự động.</p>
            : <ul className="grid gap-2 lg:grid-cols-2">{pending.map((r) => <PendingCard key={r.id} row={r} decide={decide} busy={busy} />)}</ul>}
        </section>
      )}

      {data && (
        <section aria-label="Đã xử lý" className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Đã duyệt <span className="tabular-nums">{vnd(total)}</span></h3>
            <label className="relative ml-auto">
              <span className="sr-only">Tìm tài xế hoặc điểm</span>
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm tài xế hoặc điểm" className="min-h-8 w-48 rounded-lg border border-slate-300 pl-7 pr-2 text-xs" />
            </label>
          </div>
          <ul className="divide-y divide-slate-100 text-xs">
            {decided.map((r) => (
              <li key={r.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-semibold text-slate-900">{staffCode(r.driver_name)} {driverDisplayName(r.driver_name)}</span>
                  <span className="text-slate-600">{at(r.created_at)}</span>
                  <span className={r.status === "approved" ? "text-emerald-800" : "text-red-800"}>{STATUS[r.status]}{r.status === "approved" && !r.decided_at && " tự động"}</span>
                  <span className="ml-auto font-semibold tabular-nums">{vnd(r.claimed_vnd)}</span>
                  {r.status === "approved" && cancelling !== r.id && <button type="button" disabled={busy} onClick={() => setCancelling(r.id)} className="text-slate-600 underline">Huỷ</button>}
                </div>
                <div className="text-slate-700 tabular-nums">{r.lines.map((l) => `${l.name}: ${l.times} × ${vnd(l.amount_vnd)}`).join(" · ")}</div>
                {r.status === "rejected" && <div className="text-slate-600">Lý do: {r.decision_note}</div>}
                {cancelling === r.id && <RejectForm row={r} decide={decide} busy={busy} onClose={() => setCancelling(null)} />}
              </li>
            ))}
            {decided.length === 0 && <li className="py-6 text-center text-slate-500">{query ? "Không tìm thấy." : "Chưa có phiếu nào."}</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
