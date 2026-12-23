"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Camera, CircleCheck, ImagePlus, Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BOX_GROUPS, BOX_ITEMS, BOX_MAX_BYTES, type BoxPhoto } from "@/lib/pharmacy-box-photos";

// /pharmacy → "Chụp hộp": the pharmacist walks the shelf with a phone and takes a
// photo of each box in the list. A photo is shrunk on the phone, then goes straight to
// Storage; a product with a photo is done. Built for one hand: one big camera button a row.

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

/** At most 2000 px on the long side, still sharp enough to read the SĐK. Always JPEG. */
async function shrink(file: File): Promise<Blob> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file); } catch { throw new Error("Không đọc được ảnh này. Chụp lại hoặc chọn ảnh JPG/PNG."); }
  try {
    for (const [side, q] of [[2000, 0.82], [1600, 0.75], [1280, 0.7]] as const) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", q));
      if (blob && blob.size <= BOX_MAX_BYTES) return blob;
    }
  } finally { bmp.close(); }
  throw new Error("Ảnh quá lớn, chụp lại");
}

export function PharmacyBoxPhotos() {
  const [photos, setPhotos] = useState<BoxPhoto[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Record<string, number>>({});
  const [todoOnly, setTodoOnly] = useState(false);
  const [view, setView] = useState<BoxPhoto | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try { setPhotos((await getJson<{ photos: BoxPhoto[] }>("/api/pharmacy/box-photos")).photos); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!view) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setView(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [view]);

  const byCode = useMemo(() => {
    const m = new Map<string, BoxPhoto[]>();
    for (const p of photos ?? []) m.set(p.code, [...(m.get(p.code) ?? []), p]);
    return m;
  }, [photos]);
  const done = BOX_ITEMS.filter((i) => byCode.has(i.code)).length;

  const add = async (code: string, files: File[]) => {
    if (!files.length) return;
    setBusy((b) => ({ ...b, [code]: (b[code] ?? 0) + 1 }));
    let saved = 0;
    try {
      for (const f of files) {
        const blob = await shrink(f);
        const { upload_url } = await getJson<{ upload_url: string }>("/api/pharmacy/box-photos", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }),
        });
        const put = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": "image/jpeg", "x-upsert": "false" }, body: blob });
        if (!put.ok) throw new Error(`Tải ảnh lên thất bại (HTTP ${put.status}), chụp lại`);
        saved++;
      }
      toast.success(`${code}: đã lưu ${saved} ảnh`);
    } catch (e) {
      toast.error(`${code}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (saved) await load();
      setBusy((b) => ({ ...b, [code]: b[code] - 1 }));
    }
  };

  const remove = async (p: BoxPhoto) => {
    if (!window.confirm(`Xóa ảnh này của ${p.code}? Không khôi phục được.`)) return;
    setDeleting(true);
    try {
      await getJson(`/api/pharmacy/box-photos?path=${encodeURIComponent(p.path)}`, { method: "DELETE" });
      setPhotos((ps) => ps?.filter((x) => x.path !== p.path) ?? null);
      setView(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setDeleting(false); }
  };

  const picker = (code: string, camera: boolean) => (
    <input type="file" accept="image/*" className="sr-only" disabled={busy[code] > 0}
      {...(camera ? { capture: "environment" as const } : { multiple: true })}
      aria-label={`${camera ? "Chụp ảnh" : "Chọn ảnh có sẵn"} ${code}`}
      onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; void add(code, fs); }} />
  );

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-base font-semibold">Chụp hộp để đọc số đăng ký</h2>
          {photos && <span className="text-sm tabular-nums text-slate-700">Đã chụp <b>{done}</b>/{BOX_ITEMS.length}</span>}
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant={todoOnly ? "default" : "outline"} aria-pressed={todoOnly} onClick={() => setTodoOnly((v) => !v)}>Chưa chụp</Button>
            <Button size="sm" variant="outline" onClick={() => void load()} aria-label="Tải lại"><RefreshCw aria-hidden="true" className="size-4" /></Button>
          </div>
        </div>
        {photos && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-emerald-600" style={{ width: `${(done / BOX_ITEMS.length) * 100}%` }} /></div>
        )}
        <p className="mt-2 text-sm text-slate-700">Chụp gần, rõ dòng SĐK / GPNK / Reg. No. trên hộp. Thêm một ảnh có số lô. Các lô có số khác nhau thì chụp từng lô. Không để lọt đơn thuốc hay tên bệnh nhân vào ảnh.</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-700">Không tải được ảnh: {error}</p>}
      </div>

      {!photos && !error && <p className="flex items-center gap-2 p-3 text-sm text-slate-600"><Loader2 aria-hidden="true" className="size-4 animate-spin" /> Đang tải…</p>}

      {photos && todoOnly && done === BOX_ITEMS.length && <p className="p-3 text-sm text-emerald-700">Đã chụp đủ {BOX_ITEMS.length} sản phẩm.</p>}
      {photos && BOX_GROUPS.map((g) => {
        const items = BOX_ITEMS.filter((i) => i.group === g.id && (!todoOnly || !byCode.has(i.code)));
        if (!items.length) return null;
        return (
          <section key={g.id} className="mb-4">
            <h3 className="mb-1.5 text-sm font-semibold text-slate-700">{g.label} ({items.length})</h3>
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {items.map((i) => {
                const ps = byCode.get(i.code) ?? [], up = busy[i.code] > 0;
                return (
                  <li key={i.code} className="p-3">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 font-medium">{ps.length > 0 && <CircleCheck aria-label="Đã chụp" className="size-4 shrink-0 text-emerald-600" />}<span className="break-words">{i.name}</span></p>
                        <p className="text-xs text-slate-600"><span className="whitespace-nowrap font-mono">{i.code}</span> · KiotViet: {i.reg.split(", ").map((r) => <span key={r} className="inline-block whitespace-nowrap pr-1 font-mono">{r}</span>)}</p>
                      </div>
                      <label title="Chọn ảnh có sẵn" className={`inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 focus-within:ring-2 focus-within:ring-sky-500 ${up ? "opacity-50" : "cursor-pointer hover:bg-slate-50"}`}>
                        <ImagePlus aria-hidden="true" className="size-5" />{picker(i.code, false)}
                      </label>
                      <label className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-md bg-sky-700 px-3 text-sm font-semibold text-white focus-within:ring-2 focus-within:ring-sky-500 focus-within:ring-offset-1 ${up ? "opacity-60" : "cursor-pointer hover:bg-sky-800"}`}>
                        {up ? <Loader2 aria-hidden="true" className="size-5 animate-spin" /> : <Camera aria-hidden="true" className="size-5" />}{up ? "Đang lưu" : "Chụp"}{picker(i.code, true)}
                      </label>
                    </div>
                    {ps.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {ps.map((p, n) => (
                          <button key={p.path} type="button" onClick={() => setView(p)} aria-label={`Xem ảnh ${n + 1} của ${i.code}`} className="size-16 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.url} alt="" loading="lazy" className="size-full object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {view && (
        <div role="dialog" aria-modal="true" aria-label={`Ảnh ${view.code}`} className="fixed inset-0 z-50 flex flex-col bg-black/90">
          <div className="flex items-center gap-2 p-2 text-white">
            <span className="flex-1 text-sm">{BOX_ITEMS.find((i) => i.code === view.code)?.name} · {new Date(view.at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</span>
            <button type="button" disabled={deleting} onClick={() => void remove(view)} className="inline-flex h-11 items-center gap-1.5 rounded-md px-3 text-sm hover:bg-white/10"><Trash2 aria-hidden="true" className="size-5" /> Xóa</button>
            <button type="button" autoFocus onClick={() => setView(null)} aria-label="Đóng" className="inline-flex size-11 items-center justify-center rounded-md hover:bg-white/10"><X aria-hidden="true" className="size-6" /></button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={view.url} alt={`Hộp ${view.code}`} className="min-h-0 flex-1 object-contain" />
        </div>
      )}
    </div>
  );
}
