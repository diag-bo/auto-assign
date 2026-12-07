"use client";

import { useEffect, useRef, useState } from "react";

const HOLD_MS = 500;
const SHOW_MS = 4000;

/**
 * A control's details on demand: `title` shows them on hover with a mouse, and a
 * long press (≥0.5 s) on a touch screen shows them in a small bubble under the
 * control, where `title` never appears. The press that opened the bubble does
 * NOT also click the control: a long press on the engine switch must not flip
 * it, nor one on the account button sign the person out.
 *
 * Spread `bind` on the control's wrapper (position: relative), call
 * `swallowClick()` first thing in its onClick, and render `bubble`.
 */
export function useHoldHint(text: string) {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (!shown) return;
    const hide = setTimeout(() => setShown(false), SHOW_MS);
    return () => clearTimeout(hide);
  }, [shown]);
  const cancel = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  return {
    bind: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType !== "touch") return;
        held.current = false;
        cancel();
        timer.current = setTimeout(() => { held.current = true; setShown(true); }, HOLD_MS);
      },
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      // The browser's own long-press menu would cover the bubble.
      onContextMenu: (e: React.MouseEvent) => { if (held.current) e.preventDefault(); },
    },
    /** True when this click is the tail of a long press: the caller returns. */
    swallowClick: () => { const was = held.current; held.current = false; return was; },
    bubble: shown ? (
      <span role="tooltip" className="absolute right-0 top-full z-50 mt-2 w-max max-w-[16rem] whitespace-pre-line rounded-md bg-white px-2.5 py-1.5 text-left text-xs font-medium leading-5 text-slate-800 shadow-lg ring-1 ring-slate-200">
        {text}
      </span>
    ) : null,
  };
}
