"use client";

/**
 * Điều chỉnh job → "Gửi nhà xe": book a run from D001 to a bus station carrying
 * supplies / results / returned samples for a provincial PSC (lib/bus-parcel.ts).
 * Fetches the station list once when opened; nothing else until "Tạo chuyến".
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Bus, CircleCheck, Clock, FileText, MapPin, Package, Send, StickyNote, TestTube, UserRound } from "lucide-react";
import { toast } from "sonner";
import { DriverCombobox } from "./driver-combobox";
import { CONTENTS, type BusStop, type ContentKey } from "@/lib/bus-parcel";
import type { ConfigDriver } from "@/lib/types";

const FIELD = "w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const CONTENT_ICON: Record<ContentKey, typeof Package> = { vat_tu: Package, ket_qua: FileText, tra_mau: TestTube };
const pscLabel = (p: string) => (p === "DANANG" ? "Đà Nẵng" : p);

interface Made { job_id: number | null; reference: string; at: string; assigned: boolean }

const hhmm = () => new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

export function BusParcelPanel({ drivers }: { drivers: ConfigDriver[] }) {
  const ids = useId();
  const [stops, setStops] = useState<BusStop[] | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [psc, setPsc] = useState("");
  const [tpl, setTpl] = useState("");
  const [contents, setContents] = useState<ContentKey[]>([]);
  const [detail, setDetail] = useState("");
  const [deadline, setDeadline] = useState("");
  const [driver, setDriver] = useState<ConfigDriver | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<Made[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch("/api/admin/bus-parcel");
        const d = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setLoadErr(d.error ?? `Lỗi ${r.status}`); return; }
        setStops(d.stops ?? []);
      } catch {
        if (live) setLoadErr("Mất kết nối, mở lại để thử.");
      }
    })();
    return () => { live = false; };
  }, []);

  const pscs = useMemo(() => [...new Set((stops ?? []).map((s) => s.psc))], [stops]);
  const forPsc = useMemo(() => (stops ?? []).filter((s) => s.psc === psc), [stops, psc]);

  const pickPsc = (p: string) => {
    setPsc(p);
    const options = (stops ?? []).filter((s) => s.psc === p);
    setTpl(options.length === 1 ? options[0].tpl_uuid : "");
    setError("");
  };
  const toggle = (k: ContentKey) => setContents((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  const ready = !!tpl && (contents.length > 0 || detail.trim().length > 0);

  const send = async () => {
    if (!ready || sending) return;
    setSending(true);
    setError("");
    try {
      const r = await fetch("/api/admin/bus-parcel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tpl_uuid: tpl, contents, detail, deadline, driver_id: driver?.driver_id ?? "" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? `Lỗi ${r.status}`); return; }
      setMade((m) => [{ job_id: d.job_id ?? null, reference: d.reference ?? "", at: hhmm(), assigned: !!d.assigned }, ...m]);
      toast.success(`Đã tạo Job ${d.job_id ?? ""} tới nhà xe`);
      setContents([]); setDetail(""); setDeadline(""); setDriver(null);
    } catch {
      // The answer was lost, not necessarily the job: never invite a blind retry.
      setError("Mất kết nối khi chờ Cartrack — tìm job ở \"Sửa job\" trước khi tạo lại.");
    } finally {
      setSending(false);
    }
  };

  if (loadErr) return <p role="alert" className="text-xs text-red-700">{loadErr}</p>;
  if (!stops) return <p className="text-xs text-slate-500">Đang tải danh sách nhà xe…</p>;

  const chip = (on: boolean) =>
    `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-indigo-500 ${
      on ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`;

  return (
    <div className="space-y-3">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <fieldset className="space-y-1">
          <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <MapPin aria-hidden className="size-3.5" /> Gửi cho PSC tỉnh
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {pscs.map((p) => (
              <button key={p} type="button" aria-pressed={psc === p} onClick={() => pickPsc(p)} className={chip(psc === p)}>
                {pscLabel(p)}
              </button>
            ))}
          </div>
        </fieldset>

        {psc && (
          <fieldset className="space-y-1">
            <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Bus aria-hidden className="size-3.5" /> Nhà xe
            </legend>
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {forPsc.map((s) => (
                <li key={s.tpl_uuid}>
                  <label className={`flex cursor-pointer items-start gap-2 px-3 py-2 ${tpl === s.tpl_uuid ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
                    <input type="radio" name={`${ids}-tpl`} checked={tpl === s.tpl_uuid} onChange={() => setTpl(s.tpl_uuid)} className="mt-1" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-900">{s.tpl_name}</span>
                      {s.address && <span className="block text-xs text-slate-600">{s.address}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        {tpl && (
          <>
            <fieldset className="space-y-1">
              <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <Package aria-hidden className="size-3.5" /> Hàng gửi
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {CONTENTS.map((c) => {
                  const Icon = CONTENT_ICON[c.key];
                  const on = contents.includes(c.key);
                  return (
                    <button key={c.key} type="button" aria-pressed={on} onClick={() => toggle(c.key)} className={chip(on)}>
                      <Icon aria-hidden className="size-3.5" /> {c.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="space-y-1">
              <label htmlFor={`${ids}-d`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <StickyNote aria-hidden className="size-3.5" /> Chi tiết cho tài xế
              </label>
              <textarea id={`${ids}-d`} rows={2} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)}
                className={FIELD} placeholder="VD: 1 thùng mực in + 1 xấp kết quả, nhận ở quầy lễ tân" />
            </div>

            <div className="flex flex-wrap gap-3">
              <div className="space-y-1">
                <label htmlFor={`${ids}-t`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Clock aria-hidden className="size-3.5" /> Xe chạy lúc <span className="font-normal text-slate-500">(tuỳ chọn)</span>
                </label>
                <input id={`${ids}-t`} type="time" value={deadline} onChange={(e) => setDeadline(e.target.value)}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500" />
              </div>
              <div className="min-w-[220px] flex-1 space-y-1">
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <UserRound aria-hidden className="size-3.5" /> Tài xế <span className="font-normal text-slate-500">(bỏ trống = gán sau)</span>
                </span>
                <DriverCombobox
                  names={driver ? [driver.name] : []}
                  onChange={(names, selected) => setDriver(names.length ? (selected ?? drivers.find((d) => d.name === names[0]) ?? null) : null)}
                  drivers={drivers}
                  max={1}
                  ariaLabel="Chọn tài xế"
                  className="flex w-full flex-wrap items-center gap-1 rounded-md border border-slate-300 bg-white px-1 py-0.5 focus-within:ring-2 focus-within:ring-indigo-400/50"
                />
              </div>
            </div>

            {error && <p role="alert" className="text-xs text-red-700">{error}</p>}

            <button type="submit" disabled={!ready || sending}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              <Send aria-hidden className="size-4" />
              {sending ? "Đang tạo…" : `Tạo chuyến D001 → nhà xe`}
            </button>
          </>
        )}
      </form>

      {made.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-700">Vừa tạo</p>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {made.map((m) => (
              <li key={`${m.job_id}-${m.at}`} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                <CircleCheck aria-hidden className="size-4 shrink-0 text-emerald-600" />
                <span className="min-w-0 flex-1 truncate"><b>Job {m.job_id ?? "?"}</b> · {m.reference} · {m.at}</span>
                {!m.assigned && <span title="Chưa gán tài xế" className="rounded bg-amber-100 px-1.5 text-amber-800">chưa gán</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
