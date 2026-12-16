"use client";

/**
 * "Báo lỗi" (lib/issue-report.ts): RIGHT-CLICK anywhere on the điều phối dashboard →
 * the page is captured as a picture and opens in an editor, where the admin draws
 * (khung, mũi tên, bút, chữ) and writes what is wrong, then sends it: one POST to
 * /api/admin/issue-reports, which stores the picture through the Cartrack carrier and
 * posts it to the admin Zalo group. Listed on Tra cứu → "Báo lỗi".
 *
 * The browser's own menu stays one key away and wherever it is needed:
 *   - Shift + right-click            → the normal menu, always
 *   - inside a text box / editable   → the normal menu (copy, paste, "Dán" image boxes)
 *   - over selected text, or a link  → the normal menu (copy, open in new tab)
 *   - a touch long-press             → untouched (phones use it for hints and copy)
 *   - an element that handled it     → untouched (defaultPrevented)
 *
 * Capture runs in the browser (modern-screenshot, MIT, ~30 KB), downloaded on the
 * first right-click only, so ordinary page loads carry none of it. Nothing is sent
 * until "Gửi".
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Bug, Loader2, MousePointerClick, Pencil, Send, Square, Trash2, Type, Undo2, X } from "lucide-react";
import { toast } from "sonner";

type Pt = [number, number];
type Tool = "rect" | "arrow" | "pen" | "text";
type Shape =
  | { kind: "rect" | "arrow" | "pen"; color: string; width: number; points: Pt[] }
  | { kind: "text"; color: string; size: number; at: Pt; text: string };

const COLORS = [
  { value: "#dc2626", label: "Đỏ" },
  { value: "#f59e0b", label: "Vàng" },
  { value: "#2563eb", label: "Xanh dương" },
  { value: "#16a34a", label: "Xanh lá" },
] as const;

const TOOLS: { id: Tool; label: string; Icon: typeof Square; key: string }[] = [
  { id: "rect", label: "Khung", Icon: Square, key: "R" },
  { id: "arrow", label: "Mũi tên", Icon: ArrowUpRight, key: "A" },
  { id: "pen", label: "Bút", Icon: Pencil, key: "P" },
  { id: "text", label: "Chữ", Icon: Type, key: "T" },
];

/** Marks our own UI so the capture leaves it out. */
const SKIP_ATTR = "data-issue-reporter";

/** Should this right-click keep the browser's own menu? */
function keepNativeMenu(e: MouseEvent, lastPointer: string): boolean {
  if (e.defaultPrevented || e.shiftKey) return true;
  if (lastPointer === "touch" || lastPointer === "pen") return true;
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return true;
  if (t.closest(`[${SKIP_ATTR}]`)) return true;
  if (t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], a[href]")) return true;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) return true;
  return false;
}

/** What is on screen now, as a canvas at up to 2× (sharp text, ≤ ~1 MB as JPEG). */
async function captureViewport(): Promise<HTMLCanvasElement> {
  const { domToCanvas } = await import("modern-screenshot");
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const full = await domToCanvas(document.body, {
    scale,
    backgroundColor: "#ffffff",
    timeout: 15_000,
    filter: (n) => !(n instanceof Element && n.hasAttribute(SKIP_ATTR)),
    features: { restoreScrollPosition: true },
    // A picture another site will not share (map tiles, Cartrack photos) is left blank
    // rather than failing the whole capture.
    fetch: { placeholderImage: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" },
  });
  // The body can be taller than the window (phones, long lists): keep what was in view.
  const w = Math.round(window.innerWidth * scale), h = Math.round(window.innerHeight * scale);
  const sx = Math.round(window.scrollX * scale), sy = Math.round(window.scrollY * scale);
  if (full.width <= w && full.height <= h && sx === 0 && sy === 0) return full;
  const out = document.createElement("canvas");
  out.width = Math.min(w, full.width - sx);
  out.height = Math.min(h, full.height - sy);
  out.getContext("2d")!.drawImage(full, sx, sy, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

function drawShape(ctx: CanvasRenderingContext2D, s: Shape) {
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.kind === "text") {
    ctx.font = `600 ${s.size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    // A white halo keeps the words readable on any background.
    ctx.lineWidth = Math.max(3, s.size / 4);
    ctx.strokeStyle = "#ffffff";
    s.text.split("\n").forEach((line, i) => {
      ctx.strokeText(line, s.at[0], s.at[1] + i * s.size * 1.25);
      ctx.fillText(line, s.at[0], s.at[1] + i * s.size * 1.25);
    });
  } else {
    ctx.lineWidth = s.width;
    const pts = s.points;
    if (pts.length < 2) { ctx.restore(); return; }
    const [a, b] = [pts[0], pts[pts.length - 1]];
    if (s.kind === "rect") {
      ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    } else if (s.kind === "pen") {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    } else {
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = s.width * 4.5;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0] - Math.cos(ang) * head * 0.6, b[1] - Math.sin(ang) * head * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(b[0], b[1]);
      ctx.lineTo(b[0] - head * Math.cos(ang - Math.PI / 7), b[1] - head * Math.sin(ang - Math.PI / 7));
      ctx.lineTo(b[0] - head * Math.cos(ang + Math.PI / 7), b[1] - head * Math.sin(ang + Math.PI / 7));
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** The picture with everything drawn on it, as small as reads well: JPEG, and a
 *  lower quality only if a huge screen would pass the server's 3 MB cap. */
function flatten(shot: HTMLCanvasElement, shapes: Shape[]): string {
  const c = document.createElement("canvas");
  c.width = shot.width;
  c.height = shot.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(shot, 0, 0);
  for (const s of shapes) drawShape(ctx, s);
  for (const q of [0.85, 0.7, 0.55]) {
    const url = c.toDataURL("image/jpeg", q);
    if (url.length * 0.75 < 2.8 * 1024 * 1024) return url;
  }
  return c.toDataURL("image/jpeg", 0.4);
}

function Editor({ shot, where, onClose }: { shot: HTMLCanvasElement; where: string; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tool, setTool] = useState<Tool>("rect");
  const [color, setColor] = useState<string>(COLORS[0].value);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const drawing = useRef<Shape | null>(null);
  const [typing, setTyping] = useState<{ at: Pt; left: number; top: number; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  // Strokes scale with the picture so they look the same on any screen.
  const stroke = Math.max(3, Math.round(shot.width / 450));
  const fontPx = Math.max(18, Math.round(shot.width / 65));

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(shot, 0, 0);
    for (const s of shapes) drawShape(ctx, s);
    if (drawing.current) drawShape(ctx, drawing.current);
  }, [shot, shapes]);
  useEffect(() => { redraw(); }, [redraw]);

  const toCanvas = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left) * (shot.width / r.width), (e.clientY - r.top) * (shot.height / r.height)];
  };

  const commitText = useCallback(() => {
    setTyping((t) => {
      if (t && t.text.trim()) setShapes((s) => [...s, { kind: "text", color, size: fontPx, at: t.at, text: t.text.trim() }]);
      return null;
    });
  }, [color, fontPx]);

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (tool === "text") {
      if (typing) { commitText(); return; }
      const wrap = wrapRef.current!.getBoundingClientRect();
      setTyping({ at: toCanvas(e), left: e.clientX - wrap.left, top: e.clientY - wrap.top, text: "" });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drawing.current = { kind: tool, color, width: stroke, points: [p, p] };
    redraw();
  };
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drawing.current;
    if (!d || d.kind === "text") return;
    const p = toCanvas(e);
    d.points = d.kind === "pen" ? [...d.points, p] : [d.points[0], p];
    redraw();
  };
  const onUp = () => {
    const d = drawing.current;
    drawing.current = null;
    if (!d || d.kind === "text") return;
    const [a, b] = [d.points[0], d.points[d.points.length - 1]];
    // A click without a drag draws nothing.
    if (d.kind !== "pen" && Math.hypot(b[0] - a[0], b[1] - a[1]) < stroke * 2) { redraw(); return; }
    setShapes((s) => [...s, d]);
  };

  const dirty = shapes.length > 0 || note.trim() !== "";
  const undo = useCallback(() => setShapes((s) => s.slice(0, -1)), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inField = e.target instanceof HTMLElement && e.target.closest("input, textarea");
      if (e.key === "Escape" && !inField) {
        if (!dirty) onClose();
        else toast.info("Bấm ✕ để huỷ báo lỗi này", { id: "issue-esc" });
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inField) { e.preventDefault(); undo(); }
      if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = TOOLS.find((x) => x.key === e.key.toUpperCase());
        if (t) setTool(t.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, onClose, undo]);

  const send = async () => {
    if (!note.trim()) { toast.error("Ghi vài chữ: lỗi gì, ở đâu."); noteRef.current?.focus(); return; }
    setSending(true);
    try {
      const image = flatten(shot, shapes);
      const res = await fetch("/api/admin/issue-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note, tab: where, image, viewport: `${window.innerWidth}×${window.innerHeight}` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (data.warning) toast.warning(data.warning);
      else toast.success(data.zalo ? "Đã gửi báo lỗi — nhóm admin Zalo đã nhận" : "Đã lưu báo lỗi (Tra cứu → Báo lỗi)");
      onClose();
    } catch (e) {
      toast.error(`Không gửi được: ${e instanceof Error ? e.message : e}`);
      setSending(false);
    }
  };

  const toolBtn = (on: boolean) => `flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors ${on ? "bg-white text-slate-900" : "text-slate-200 hover:bg-slate-700"}`;

  return (
    <div {...{ [SKIP_ATTR]: "" }} role="dialog" aria-modal="true" aria-label="Báo lỗi màn hình"
      className="fixed inset-0 z-[1000] flex flex-col bg-slate-950 text-white"
      onContextMenu={(e) => { if (!(e.target instanceof HTMLElement && e.target.closest("input, textarea"))) e.preventDefault(); }}>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
        <span className="flex items-center gap-2 pr-2 font-semibold"><Bug aria-hidden="true" className="size-5 text-red-400" /> Báo lỗi</span>
        <div role="radiogroup" aria-label="Công cụ vẽ" className="flex items-center gap-1 rounded-lg bg-slate-800 p-1">
          {TOOLS.map(({ id, label, Icon, key }) => (
            <button key={id} type="button" role="radio" aria-checked={tool === id} onClick={() => setTool(id)}
              className={toolBtn(tool === id)} title={`${label} (${key})`}>
              <Icon aria-hidden="true" className="size-4" strokeWidth={2} /> <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Màu" className="flex items-center gap-1.5 px-1">
          {COLORS.map((c) => (
            <button key={c.value} type="button" role="radio" aria-checked={color === c.value} aria-label={c.label} title={c.label}
              onClick={() => setColor(c.value)}
              className={`size-7 rounded-full border-2 ${color === c.value ? "border-white ring-2 ring-white/40" : "border-slate-600"}`}
              style={{ backgroundColor: c.value }} />
          ))}
        </div>
        <button type="button" onClick={undo} disabled={!shapes.length} className={`${toolBtn(false)} disabled:opacity-40`} title="Hoàn tác (Ctrl+Z)">
          <Undo2 aria-hidden="true" className="size-4" /> <span className="hidden md:inline">Hoàn tác</span>
        </button>
        <button type="button" onClick={() => setShapes([])} disabled={!shapes.length} className={`${toolBtn(false)} disabled:opacity-40`} title="Xoá mọi nét vẽ">
          <Trash2 aria-hidden="true" className="size-4" /> <span className="hidden md:inline">Xoá nét vẽ</span>
        </button>
        <button type="button" onClick={onClose} className="ml-auto grid size-9 place-items-center rounded-md text-slate-300 hover:bg-slate-700 hover:text-white" title="Huỷ, không gửi">
          <X aria-hidden="true" className="size-5" /><span className="sr-only">Huỷ</span>
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative grid min-h-0 flex-1 place-items-center overflow-auto p-3">
          <div ref={wrapRef} className="relative">
            <canvas ref={canvasRef} width={shot.width} height={shot.height}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              className={`block max-h-[calc(100vh-9rem)] max-w-full touch-none rounded shadow-2xl ring-1 ring-slate-600 lg:max-h-[calc(100vh-5rem)] ${tool === "text" ? "cursor-text" : "cursor-crosshair"}`}
              style={{ width: "auto", height: "auto" }} />
            {typing && (
              <input autoFocus value={typing.text} aria-label="Chữ ghi lên ảnh"
                onChange={(e) => setTyping({ ...typing, text: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") commitText(); if (e.key === "Escape") setTyping(null); }}
                onBlur={commitText}
                placeholder="Gõ chữ, Enter để đặt"
                className="absolute min-w-48 rounded border-2 bg-white/95 px-1.5 py-0.5 text-base font-semibold shadow-lg outline-none"
                style={{ left: typing.left, top: typing.top, color, borderColor: color }} />
            )}
          </div>
        </div>

        <aside className="flex shrink-0 flex-col gap-2 border-t border-slate-700 bg-slate-900 p-3 lg:w-80 lg:border-l lg:border-t-0">
          {where && <p className="flex items-center gap-1.5 text-xs text-slate-400"><MousePointerClick aria-hidden="true" className="size-3.5" /> {where}</p>}
          <label htmlFor="issue-note" className="text-sm font-medium">Lỗi gì? <span className="text-red-400">*</span></label>
          <textarea id="issue-note" ref={noteRef} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000}
            rows={5} placeholder="VD: Chuyến 12345 hiện sai tài xế, đáng ra là Nam"
            className="min-h-24 resize-y rounded-md border border-slate-600 bg-slate-800 px-2.5 py-2 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400 lg:flex-1 lg:max-h-80" />
          <button type="button" onClick={send} disabled={sending}
            className="flex h-10 items-center justify-center gap-2 rounded-md bg-red-600 px-4 font-semibold text-white hover:bg-red-700 disabled:cursor-wait disabled:opacity-70">
            {sending ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Send aria-hidden="true" className="size-4" />}
            {sending ? "Đang gửi…" : "Gửi báo lỗi"}
          </button>
          <p className="text-xs leading-5 text-slate-400">Gửi ảnh + ghi chú vào nhóm admin Zalo và Tra cứu → Báo lỗi. Ảnh có link công khai, đừng chụp thông tin riêng tư.</p>
        </aside>
      </div>
    </div>
  );
}

/** Mount once on the dashboard. `where` names the open tab ("Master Setup › Config"). */
export function IssueReporter({ where }: { where: string }) {
  const [phase, setPhase] = useState<"idle" | "capturing" | "editing">("idle");
  const [shot, setShot] = useState<HTMLCanvasElement | null>(null);
  const lastPointer = useRef("mouse");
  const busy = useRef(false);
  const whereRef = useRef(where);
  const [shotWhere, setShotWhere] = useState(where);
  useEffect(() => { whereRef.current = where; }, [where]);

  useEffect(() => {
    const onPointer = (e: PointerEvent) => { lastPointer.current = e.pointerType; };
    const onMenu = async (e: MouseEvent) => {
      if (busy.current || keepNativeMenu(e, lastPointer.current)) return;
      e.preventDefault();
      busy.current = true;
      setShotWhere(whereRef.current);
      setPhase("capturing");
      try {
        const canvas = await captureViewport();
        setShot(canvas);
        setPhase("editing");
      } catch (err) {
        toast.error(`Không chụp được màn hình: ${err instanceof Error ? err.message : err}`);
        setPhase("idle");
        busy.current = false;
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("contextmenu", onMenu);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("contextmenu", onMenu);
    };
  }, []);

  const close = useCallback(() => { setShot(null); setPhase("idle"); busy.current = false; }, []);

  if (phase === "idle") return null;
  if (phase === "capturing") {
    return createPortal(
      <div {...{ [SKIP_ATTR]: "" }} role="status"
        className="fixed bottom-4 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Đang chụp màn hình…
      </div>, document.body);
  }
  return shot ? createPortal(<Editor shot={shot} where={shotWhere} onClose={close} />, document.body) : null;
}
