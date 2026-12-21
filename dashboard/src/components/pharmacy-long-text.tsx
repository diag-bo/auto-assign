"use client";

import { useLayoutEffect, useRef, useState, type ClipboardEvent } from "react";
import { HoverCard } from "radix-ui";

/** A box whose text can run long (Hoạt chất, Hàm lượng of Thuốc mới): one line with
 *  "…xem thêm" when it does not fit, the whole text on hover, and the box opens to
 *  its full height while it is being edited (user, 2026-12-22; before that every
 *  row was as tall as its longest ingredient list). A row already created cannot be
 *  edited, so there "…xem thêm" opens the hover text instead. */
export function LongText({ value, onChange, onPaste, className, disabled, label, placeholder, note, narrow }: {
  value: string; onChange: (v: string) => void; onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
  className: string; disabled?: boolean; label: string; placeholder?: string;
  note?: string;   // a second line in the hover text
  narrow?: boolean;   // a column too thin for the words: "…" alone
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);

  // Does the one line hold it? Again when the text or the column width changes.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || editing) return;
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, editing]);

  const more = cut && !editing;
  return (
    <HoverCard.Root open={open && !editing && Boolean(value.trim())} onOpenChange={setOpen} openDelay={150} closeDelay={100}>
      <HoverCard.Trigger asChild>
        <span className="relative block">
          <textarea ref={box} rows={1} value={value} disabled={disabled} placeholder={placeholder} aria-label={label} onPaste={onPaste}
            className={`${className.replace("h-8", editing ? "min-h-8" : "h-8")} block resize-none py-1.5 leading-snug ${editing ? "[field-sizing:content]" : "overflow-hidden whitespace-nowrap"}`}
            onFocus={() => setEditing(true)}
            onBlur={(e) => { e.target.scrollLeft = 0; setEditing(false); setOpen(false); }}
            onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} />
          {more && (
            // out of the tab order: the box itself is the next stop and opens the same way
            <button type="button" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()}
              onClick={() => { if (disabled) setOpen((o) => !o); else { box.current?.focus(); box.current?.setSelectionRange(value.length, value.length); } }}
              className={`absolute inset-y-px right-px flex items-center rounded-r pl-1 pr-1.5 text-[11px] text-sky-700 hover:underline ${disabled ? "bg-slate-50" : "bg-white"}`}>
              {narrow ? "…" : "…xem thêm"}
            </button>
          )}
        </span>
      </HoverCard.Trigger>
      {(more || note) && (
        <HoverCard.Portal>
          <HoverCard.Content side="bottom" align="start" sideOffset={4} collisionPadding={12}
            className="z-50 w-max max-w-[min(26rem,calc(100vw-1.5rem))] rounded-lg bg-white p-2.5 text-xs leading-relaxed text-slate-800 shadow-lg shadow-slate-900/15 outline outline-1 outline-slate-200">
            <p className="whitespace-pre-wrap break-words">{value}</p>
            {note && <p className="mt-1 break-words text-slate-500">{note}</p>}
          </HoverCard.Content>
        </HoverCard.Portal>
      )}
    </HoverCard.Root>
  );
}
