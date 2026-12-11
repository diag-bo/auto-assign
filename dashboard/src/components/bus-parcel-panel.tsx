"use client";

/**
 * Điều chỉnh job → "Gửi nhà xe": book a run from D001 to a bus station carrying
 * supplies / results / returned samples for a provincial PSC (lib/bus-parcel.ts).
 * Fetches the station list once when opened; nothing else until "Tạo chuyến".
 */
import { useEffect, useId, useMemo, useState, type ClipboardEvent } from "react";
import { Bus, CircleCheck, Clock, FileText, ImagePlus, MapPin, Package, Send, StickyNote, TestTube, TriangleAlert, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { DriverCombobox } from "./driver-combobox";
import { CONTENTS, type BusStop, type ContentKey } from "@/lib/bus-parcel";
import type { ConfigDriver } from "@/lib/types";
import { MAX_PROOF_BYTES, MAX_PROOF_FILES } from "@/lib/pay-corrections";
import { bytesOf, fit } from "@/app/qr/[code]/delivery-booking";

const FIELD = "w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const CONTENT_ICON: Record<ContentKey, typeof Package> = { vat_tu: Package, ket_qua: FileText, tra_mau: TestTube };

interface Made { job_id: number | null; reference: string; at: string; assigned: boolean; photos: number; warning: string | null }
interface Photo { file: File; url: string }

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
  const [photos, setPhotos] = useState<Photo[]>([]);

  // Pasted (Ctrl+V anywhere in the form) or picked; images only, at most MAX_PROOF_FILES.
  const addFiles = (list: File[]) => {
    const imgs = list.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    setPhotos((p) => {
      const room = MAX_PROOF_FILES - p.length;
      if (imgs.length > room) toast.warning(`Tối đa ${MAX_PROOF_FILES} ảnh.`);
      return [...p, ...imgs.slice(0, Math.max(0, room)).map((file) => ({ file, url: URL.createObjectURL(file) }))];
    });
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); addFiles(files); }
  };
  const dropPhoto = (i: number) => setPhotos((p) => { URL.revokeObjectURL(p[i].url); return p.filter((_, j) => j !== i); });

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
      // ~300 KB a photo at most, as KQ/VT does: readable, and quick to send.
      const budget = Math.min(300_000, Math.floor(MAX_PROOF_BYTES * 0.9 / Math.max(1, photos.length)));
      const files = (await Promise.all(photos.map((p) => fit(p.file, budget).catch(() => null))))
        .filter((f): f is { name: string; dataUrl: string } => !!f && bytesOf(f.dataUrl) <= budget);
      if (files.length < photos.length) { setError("Có ảnh quá lớn, không gửi được — chụp / dán lại ảnh nhỏ hơn."); return; }
      const r = await fetch("/api/admin/bus-parcel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tpl_uuid: tpl, contents, detail, deadline, driver_id: driver?.driver_id ?? "", files }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? `Lỗi ${r.status}`); return; }
      setMade((m) => [{ job_id: d.job_id ?? null, reference: d.reference ?? "", at: hhmm(), assigned: !!d.assigned,
        photos: Number(d.photos ?? 0), warning: d.photo_warning ?? null }, ...m]);
      if (d.photo_warning) toast.warning(d.photo_warning);
      else toast.success(`Đã tạo Job ${d.job_id ?? ""} tới nhà xe`);
      setContents([]); setDetail(""); setDeadline(""); setDriver(null);
      photos.forEach((p) => URL.revokeObjectURL(p.url)); setPhotos([]);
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
      <form className="space-y-3" onPaste={onPaste} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <fieldset className="space-y-1">
          <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <MapPin aria-hidden className="size-3.5" /> Gửi cho PSC tỉnh
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {pscs.map((p) => (
              <button key={p} type="button" aria-pressed={psc === p} onClick={() => pickPsc(p)} className={chip(psc === p)}>
                {p}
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

            <div className="space-y-1">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <ImagePlus aria-hidden className="size-3.5" /> Ảnh <span className="font-normal text-slate-500">(dán Ctrl+V hoặc chọn, tối đa {MAX_PROOF_FILES})</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {photos.map((p, i) => (
                  <div key={p.url} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={`Ảnh ${i + 1}`} className="size-16 rounded-md border border-slate-200 object-cover" />
                    <button type="button" onClick={() => dropPhoto(i)} aria-label={`Bỏ ảnh ${i + 1}`} title="Bỏ ảnh"
                      className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-0.5 text-white hover:bg-red-600">
                      <X aria-hidden className="size-3" />
                    </button>
                  </div>
                ))}
                {photos.length < MAX_PROOF_FILES && (
                  <label className="flex size-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border border-dashed border-slate-300 text-[11px] text-slate-600 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-indigo-500">
                    <ImagePlus aria-hidden className="size-4" /> Chọn
                    <input type="file" accept="image/*" multiple className="sr-only"
                      onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
                  </label>
                )}
              </div>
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
                {m.photos > 0 && <span title={`${m.photos} ảnh đính kèm`} className="inline-flex items-center gap-0.5 text-slate-600"><ImagePlus aria-hidden className="size-3.5" />{m.photos}</span>}
                {m.warning && <span title={m.warning} className="text-amber-700"><TriangleAlert aria-label="Ảnh chưa đính kèm" className="size-4" /></span>}
                {!m.assigned && <span title="Chưa gán tài xế" className="rounded bg-amber-100 px-1.5 text-amber-800">chưa gán</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
