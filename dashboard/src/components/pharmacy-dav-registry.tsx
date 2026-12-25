"use client";

import { useEffect, useRef, useState, type ClipboardEventHandler } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Database, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cleanRefresh } from "@/lib/pharmacy-shared";
import { useSharedState } from "@/lib/use-shared-state";
import {
  newRefresh, pageFailed, refreshDone, REFRESH_GIVE_UP, REFRESH_PAGE, REFRESH_PAUSE_MS, REFRESH_RETRY_WAITS_MS,
  type DavItem, type RefreshState,
} from "@/lib/pharmacy-drugs";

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
      {/* On <body>: inside the import table's sticky name cell the list was painted under the rows below it. */}
      {show && createPortal(
        <ul id="dav-name-list" role="listbox" style={at ? { left: at.left, top: at.top, width: at.width } : undefined}
          className="fixed z-50 max-h-72 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200 bg-white font-normal shadow-lg">
          {items.map((it, i) => (
            <li key={it.reg_no} id={`dav-opt-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(it); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-2.5 py-1.5 text-sm ${i === active ? "bg-sky-50" : ""}`}>
              <span className="font-medium text-slate-900">{it.product}</span> <span className="text-xs text-slate-500">{it.reg_no}{it.old_reg_no ? ` (SĐK cũ: ${it.old_reg_no})` : ""}</span>
              {it.withdrawn ? <span className="ml-1 rounded bg-red-100 px-1 text-[11px] text-red-800">đã rút số</span>
                : it.expired && it.continued ? <span className="ml-1 rounded bg-amber-100 px-1 text-[11px] text-amber-900" title={`Hết hạn nhưng đã nộp hồ sơ gia hạn${it.renewal_no ? ` ${it.renewal_no}` : ""}: được tiếp tục sử dụng (Luật Dược 44/2024, Điều 56 khoản 8 điểm c)`}>đang gia hạn</span>
                : it.expired ? <span className="ml-1 rounded bg-red-100 px-1 text-[11px] text-red-800">hết hạn</span> : null}
              {it.otc && <span className="ml-1 rounded bg-emerald-50 px-1 text-[11px] text-emerald-800">không kê đơn</span>}
              <ActiveLine it={it} />
              {it.maker && <span className="block text-xs text-slate-500">{it.maker}</span>}
            </li>
          ))}
        </ul>,
        document.body,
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
// The resume point is SHARED (user, 2026-12-14): a run stopped on one computer is
// carried on from any other ("Chép tiếp"). lib/pharmacy-shared.ts, last run wins.
const SAVED = "pharmacy-dav-refresh-v1";   // the per-browser resume point before 2026-12-14: joined in once
const sameRun = (a: RefreshState | null, b: RefreshState | null) => JSON.stringify(a) === JSON.stringify(b);
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export function DavRefresh() {
  const [last, setLast] = useState<string | null | undefined>(undefined);
  const [run, setRun] = useState<{ done: number; total: number; note?: string } | null>(null);
  const [saved, setSaved] = useSharedState<RefreshState | null>("dav-refresh", {
    initial: null, clean: cleanRefresh,
    merge: (base, mine, theirs) => (sameRun(mine, base) ? theirs : mine),   // untouched here → theirs; else this run's
    local: { key: SAVED, adopt: (shared, local) => shared ?? local },
  });
  const stop = useRef(false);
  const why = useRef("");   // the last page's own error, shown when the run gives up

  useEffect(() => {
    getJson<{ refreshed_at: string | null }>("/api/pharmacy/dav-registry").then((r) => setLast(r.refreshed_at), () => setLast(null));
  }, []);

  /** One DAV page, tried 1 + REFRESH_RETRY_WAITS_MS.length times. null = still failing. */
  const page = async (skip: number, at: string, show: (note?: string) => void, list: "all" | "otc" = "all") => {
    for (let i = 0; ; i++) {
      try {
        return await getJson<{ got: number; total: number; next: number }>(
          `/api/pharmacy/dav-registry/refresh?skip=${skip}&at=${encodeURIComponent(at)}${list === "otc" ? "&list=otc" : ""}`, { method: "POST" });
      } catch (e) {
        why.current = e instanceof Error ? e.message : String(e);
        if (i >= REFRESH_RETRY_WAITS_MS.length || stop.current || /migration/.test(String(e))) { console.warn(`DAV page ${skip}:`, e); return null; }
        show(`trang lỗi, thử lại lần ${i + 2}…`);
        await wait(REFRESH_RETRY_WAITS_MS[i]);
      }
    }
  };

  /** After a complete copy: DAV's "Danh mục thuốc không kê đơn" (~11 pages), which
   *  marks those rows `otc` so the batch table's Kê đơn box can be filled. Short, so
   *  no resume point: a failure just says to press Cập nhật DAV again. */
  const otcPass = async (at: string): Promise<number | null> => {
    let skip = 0, total = 0;
    do {
      if (stop.current) return null;
      const r = await page(skip, at, (note) => setRun({ done: skip, total, note: note ?? "danh mục không kê đơn" }), "otc");
      if (!r) return null;
      total = r.total; skip = r.next;
      setRun({ done: skip, total, note: "danh mục không kê đơn" });
      if (r.got === 0) break;
      await wait(REFRESH_PAUSE_MS);
    } while (skip < total);
    return total;
  };

  const refresh = async (resume: boolean) => {
    stop.current = false;
    let s: RefreshState = resume && saved ? { ...saved } : newRefresh(new Date().toISOString());
    let streak = 0, down = false;
    const show = (note?: string) => setRun({ done: s.next, total: s.total, note });
    const keep = () => setSaved(s);
    show();
    try {
      // 1. Pages that failed last time, first.
      for (const skip of [...s.failed]) {
        if (stop.current) break;
        const r = await page(skip, s.at, show);
        if (r) { s = { ...s, total: r.total || s.total, failed: s.failed.filter((f) => f !== skip) }; streak = 0; }
        else if (++streak >= REFRESH_GIVE_UP) { down = true; break; }
        keep(); show();
        await wait(REFRESH_PAUSE_MS);
      }
      // 2. Then on from where the copy stopped.
      streak = 0;
      while (!down && !stop.current && (s.total === 0 || s.next < s.total)) {
        const skip = s.next;
        const r = await page(skip, s.at, show);
        if (r) {
          s = { ...s, total: r.total, next: r.next };
          streak = 0;
          if (r.got === 0) { s = { ...s, next: skip, total: skip }; break; }   // DAV has nothing past here
        } else {
          const f = pageFailed(s, skip, streak);
          s = f.state; streak++;
          if (f.stop) { down = true; keep(); break; }
        }
        keep(); show();
        await wait(REFRESH_PAUSE_MS);
      }
    } finally {
      setRun(null);
    }
    const doneCount = n(Math.min(s.next, s.total || s.next));
    if (refreshDone(s)) {
      setSaved(null); setLast(s.at);
      let otc: number | null = null;
      try { otc = await otcPass(s.at); } finally { setRun(null); }
      if (otc === null) toast.warning(`Đã chép xong ${n(s.total)} thuốc từ DAV, nhưng chưa chép được danh mục thuốc không kê đơn — bấm Cập nhật DAV lại sau (cần chạy migration 20261216090000 trước).`);
      else toast.success(`Đã chép xong ${n(s.total)} thuốc từ DAV, ${n(otc)} thuốc không kê đơn`);
      return;
    }
    if (s.next === 0 && s.failed.length === 0) {   // nothing was read: no point keeping a resume point
      setSaved(null);
      if (down) toast.error(`${why.current || "Cục Quản lý Dược không trả lời"} — danh sách giữ nguyên.`);
      else if (!stop.current) toast.error("DAV không trả về thuốc nào — danh sách giữ nguyên.");
      return;
    }
    keep();
    if (s.next > 0) setLast(s.at);
    const failedRows = s.failed.length * REFRESH_PAGE;
    if (down) toast.error(`${why.current || "Cục Quản lý Dược không trả lời"}. Đã lưu chỗ dừng (${doneCount}${s.total ? ` / ${n(s.total)}` : ""} thuốc) — bấm "Chép tiếp" sau.`);
    else if (stop.current) toast.message(`Đã dừng ở ${doneCount} / ${n(s.total)} thuốc. Bấm "Chép tiếp" để đi tiếp.`);
    else toast.message(`Đã chép hết, còn ${s.failed.length} trang (~${n(failedRows)} thuốc) lỗi — bấm "Chép tiếp" để thử lại những trang đó.`);
  };

  const left = saved ? `Lần chép trước chưa xong: ${n(Math.min(saved.next, saved.total || saved.next))}${saved.total ? ` / ${n(saved.total)}` : ""} thuốc${saved.failed.length ? `, ${saved.failed.length} trang lỗi` : ""}.` : "";

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
      {run ? (
        <>
          <span aria-live="polite">Đang chép từ DAV: {n(run.done)}{run.total ? ` / ${n(run.total)}` : ""} thuốc…{run.note ? ` (${run.note})` : ""}</span>
          <Button type="button" size="xs" variant="ghost" onClick={() => { stop.current = true; }}>Dừng</Button>
        </>
      ) : saved ? (
        <>
          <span>{left}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void refresh(true)}><RefreshCw aria-hidden="true" /> Chép tiếp</Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => void refresh(false)}>Chép lại từ đầu</Button>
        </>
      ) : (
        <>
          <span className="flex items-center gap-1" title="Bản chép danh sách thuốc của Cục Quản lý Dược, dùng cho ô Tên thuốc"><Database aria-hidden="true" className="size-3.5" />{last === undefined ? "" : last ? `DAV ${when(last)}` : "Chưa có danh sách DAV — bấm Cập nhật DAV (vài phút)"}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void refresh(false)}><RefreshCw aria-hidden="true" /> Cập nhật DAV</Button>
        </>
      )}
    </div>
  );
}
