"use client";

/**
 * A box an image can be pasted into, by Ctrl+V OR by right-click → Dán (user,
 * 2026-12-11). A browser offers "Paste" on its right-click menu only over something
 * editable, so the box is a contentEditable that takes nothing but files: typing,
 * deleting and pasted text are all refused, and inputMode="none" keeps a phone's
 * keyboard down (a long press still offers Dán). Used by Gửi nhà xe and the KQ/VT
 * booking (/qr, /sales, Điều chỉnh job).
 */
import { useState, type ClipboardEvent, type DragEvent } from "react";
import { ClipboardPaste } from "lucide-react";

/** The image (and, if `pdf`, PDF) files on a paste or drop. A screenshot arrives as
 *  "image.png" every time, so pasted ones get a name of their own. */
export function clipboardFiles(data: DataTransfer | null, pdf = false): File[] {
  if (!data) return [];
  const raw = data.files.length
    ? [...data.files]
    : [...data.items].filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter((f): f is File => !!f);
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
  return raw
    .filter((f) => f.type.startsWith("image/") || (pdf && f.type === "application/pdf"))
    .map((f, i) => (f.name && !/^image\.\w+$/i.test(f.name) ? f
      : new File([f], `anh-dan-${stamp}-${i + 1}.${f.type.split("/")[1]?.replace("jpeg", "jpg") || "png"}`, { type: f.type })));
}

export function PasteImageBox({ onFiles, pdf = false, disabled = false, className = "", label = "Dán ảnh" }: {
  onFiles: (files: File[]) => void;
  pdf?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const [miss, setMiss] = useState(false);
  const take = (files: File[]) => {
    if (files.length) { setMiss(false); onFiles(files); return; }
    setMiss(true);
    setTimeout(() => setMiss(false), 2500);
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation(); // a form-wide Ctrl+V handler must not add it a second time
    take(clipboardFiles(e.clipboardData, pdf));
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    take(clipboardFiles(e.dataTransfer, pdf));
  };
  return (
    <div
      role="textbox"
      aria-label={`${label}: Ctrl+V hoặc chuột phải → Dán`}
      title="Ctrl+V hoặc chuột phải → Dán"
      contentEditable={!disabled}
      suppressContentEditableWarning
      inputMode="none"
      spellCheck={false}
      tabIndex={disabled ? -1 : 0}
      onPaste={onPaste}
      onDrop={onDrop}
      onDragOver={(e) => e.preventDefault()}
      onBeforeInput={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") e.preventDefault(); }}
      className={`flex cursor-text select-none items-center justify-center gap-1 rounded-md text-center leading-tight border border-dashed caret-transparent outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
        miss ? "border-amber-400 bg-amber-50 text-amber-800" : "border-slate-300 text-slate-600 hover:bg-slate-50"} ${
        disabled ? "pointer-events-none opacity-50" : ""} ${className}`}
    >
      <span contentEditable={false} className="contents">
        <ClipboardPaste aria-hidden className="size-4 shrink-0" />
        <span>{miss ? "Không có ảnh" : label}</span>
      </span>
    </div>
  );
}
