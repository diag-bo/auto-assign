"use client";

import { useEffect, useRef, useState, type ClipboardEventHandler } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { REFRESH_PAUSE_MS, type DavItem } from "@/lib/pharmacy-drugs";

// The add form's "Tên thuốc" box searches OUR copy of the DAV registry as you type
// (pharmacy_dav_registry, /api/pharmacy/dav-registry); "Cập nhật DAV" re-takes that
// copy from DAV a page at a time, with a pause between pages, while the page is open.

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}
const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const n = (x: number) => x.toLocaleString("vi-VN");

/** "Tên thuốc": a free text box whose dropdown lists DAV products matching what is
 *  typed. Picking one fills the whole form (onPick); typing a name DAV does not
 *  have is still fine. */
export function DrugNameBox({ value, onChange, onPick, className, compact, disabled, onPaste, placeholder = "Gõ tên hoặc số đăng ký: Lipanthyl, VN-17205-13" }: {
  value: string; onChange: (v: string) => void; onPick: (it: DavItem) => void; className: string;
  compact?: boolean; disabled?: boolean; placeholder?: string; onPaste?: ClipboardEventHandler<HTMLInputElement>;
}) {
  const [items, setItems] = useState<DavItem[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const typed = useRef(false);   // only search what a person typed, not a value set by a pick
  const box = useRef<HTMLInputElement>(null);
  // The list floats in FIXED position under the box, so a scrolling table around
  // it (the import table) cannot clip it.
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);

  useEffect(() => {
    if (!typed.current) return;
    const q = value.trim();
    if (q.length < 2) { setItems([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await getJson<{ items: DavItem[] }>(`/api/pharmacy/dav-registry?q=${encodeURIComponent(q)}`);
        if (live) { setItems(r.items); setActive(-1); }
      } catch { if (live) setItems([]); }
      finally { if (live) setBusy(false); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [value]);

  const pick = (it: DavItem) => { typed.current = false; setOpen(false); setItems([]); onPick(it); };
  const show = open && items.length > 0;
  useEffect(() => {
    if (!show) return;
    const place = () => { const r = box.current?.getBoundingClientRect(); if (r) setAt({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 360) }); };
    place();
    window.addEventListener("scroll", place, true); window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [show]);
  return (
    <div className={compact ? "relative" : "relative mt-1"}>
      <input ref={box} className={className} value={value} placeholder={placeholder} disabled={disabled} onPaste={onPaste}
        role="combobox" aria-expanded={show} aria-controls="dav-name-list" aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `dav-opt-${active}` : undefined}
        onChange={(e) => { typed.current = true; onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!show) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(items[active]); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {busy && <Loader2 aria-hidden="true" className="absolute right-2 top-2.5 size-4 text-slate-400 motion-safe:animate-spin" />}
      {show && (
        <ul id="dav-name-list" role="listbox" style={at ? { left: at.left, top: at.top, width: at.width } : undefined}
          className="fixed z-50 max-h-72 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200 bg-white font-normal shadow-lg">
          {items.map((it, i) => (
            <li key={it.reg_no} id={`dav-opt-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(it); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-2.5 py-1.5 text-sm ${i === active ? "bg-sky-50" : ""}`}>
              <span className="font-medium text-slate-900">{it.product}</span> <span className="text-xs text-slate-500">{it.reg_no}</span>
              {it.expired && <span className="ml-1 rounded bg-red-100 px-1 text-[11px] text-red-800">hết hạn</span>}
              <ActiveLine it={it} />
              {it.maker && <span className="block text-xs text-slate-500">{it.maker}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Hoạt chất chính in bold green, hàm lượng in bold blue (user, 2026-12-09), then the form. */
export function ActiveLine({ it }: { it: DavItem }) {
  return (
    <span className="block text-xs text-slate-600">
      {(it.active || it.ingredient) && <b className="font-semibold text-green-700">{it.active || it.ingredient}</b>}
      {it.strength && <>{" · "}<b className="font-semibold text-blue-700">{it.strength}</b></>}
      {it.dosage_form && ` · ${it.dosage_form}`}
    </span>
  );
}

/** How fresh our DAV copy is, and the button that takes it again. */
export function DavRefresh() {
  const [last, setLast] = useState<string | null | undefined>(undefined);
  const [run, setRun] = useState<{ done: number; total: number } | null>(null);
  const stop = useRef(false);

  useEffect(() => {
    getJson<{ refreshed_at: string | null }>("/api/pharmacy/dav-registry").then((r) => setLast(r.refreshed_at), () => setLast(null));
  }, []);

  const refresh = async () => {
    stop.current = false;
    const at = new Date().toISOString();
    let skip = 0, total = 0;
    setRun({ done: 0, total: 0 });
    try {
      for (;;) {
        const r = await getJson<{ got: number; total: number; next: number }>(
          `/api/pharmacy/dav-registry/refresh?skip=${skip}&at=${encodeURIComponent(at)}`, { method: "POST" });
        total = r.total; skip = r.next;
        setRun({ done: skip, total });
        if (r.got === 0 || skip >= total || stop.current) break;
        await new Promise((ok) => setTimeout(ok, REFRESH_PAUSE_MS));
      }
      if (skip === 0) toast.error("DAV không trả về thuốc nào — danh sách giữ nguyên.");
      else if (stop.current && skip < total) toast.message(`Đã dừng ở ${n(skip)} / ${n(total)} thuốc. Bấm lại để chép lại từ đầu.`);
      else { toast.success(`Đã chép ${n(skip)} thuốc từ DAV`); setLast(at); }
    } catch (e) {
      toast.error(`Dừng ở ${n(skip)}${total ? ` / ${n(total)}` : ""} thuốc: ${e instanceof Error ? e.message : String(e)}`);
      if (skip > 0) setLast(at);
    } finally {
      setRun(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
      {run ? (
        <>
          <span aria-live="polite">Đang chép từ DAV: {n(run.done)}{run.total ? ` / ${n(run.total)}` : ""} thuốc…</span>
          <Button type="button" size="xs" variant="ghost" onClick={() => { stop.current = true; }}>Dừng</Button>
        </>
      ) : (
        <>
          <span>{last === undefined ? "" : last ? `Danh sách DAV chép lúc ${when(last)}` : "Chưa có danh sách DAV — bấm Cập nhật DAV một lần (vài phút)."}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void refresh()}><RefreshCw aria-hidden="true" /> Cập nhật DAV</Button>
        </>
      )}
    </div>
  );
}
