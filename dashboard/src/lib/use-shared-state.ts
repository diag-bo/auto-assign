"use client";

// One /pharmacy value shared by everyone (lib/pharmacy-shared.ts): read on open
// and when the window comes back (no polling), saved a moment after the last
// change, by revision; a save that lost the race merges with the server's copy and
// goes again. Before its migration is run the server answers {missing} and the
// value lives in this browser's localStorage, as it did before sharing.

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { SharedKey } from "@/lib/pharmacy-shared";

export interface SharedSync { state: "loading" | "local" | "saved" | "saving" | "error"; at?: string | null; by?: string; error?: string }
interface Opts<T> {
  initial: T;
  clean: (raw: unknown) => T;
  /** base = what this browser last saw on the server; mine = now; theirs = the server now. */
  merge: (base: T, mine: T, theirs: T) => T;
  /** This browser's value from before sharing (localStorage key), joined in once. */
  local?: { key: string; adopt: (shared: T, local: T) => T };
  saveAfterMs?: number;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function useSharedState<T>(key: SharedKey, o: Opts<T>): [T, Dispatch<SetStateAction<T>>, SharedSync] {
  const opts = useRef(o); opts.current = o;
  const [value, setValue] = useState<T>(o.initial);
  const [sync, setSync] = useState<SharedSync>({ state: "loading" });
  const latest = useRef(value); latest.current = value;
  const base = useRef<T>(o.initial);
  const rev = useRef(0);
  const shared = useRef(false);
  const loaded = useRef(false);
  const saving = useRef(false);
  const url = `/api/pharmacy/shared?key=${key}`;

  const readLocal = (): T | null => {
    const k = opts.current.local?.key;
    if (!k) return null;
    try { const raw = localStorage.getItem(k); return raw ? opts.current.clean(JSON.parse(raw)) : null; } catch { return null; }
  };

  useEffect(() => {
    let gone = false;
    (async () => {
      const local = readLocal();
      try {
        const res = await fetch(url);
        const d = await res.json().catch(() => ({}));
        if (gone) return;
        if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
        if (d.missing) {
          if (local !== null) setValue(local);
          setSync({ state: "local" });
        } else {
          shared.current = true;
          const server = opts.current.clean(d.value);
          base.current = server; rev.current = d.revision;
          setValue(local !== null && opts.current.local ? opts.current.local.adopt(server, local) : server);
          setSync({ state: "saved", at: d.updated_at, by: d.updated_by });
        }
      } catch (e) {
        if (gone) return;
        if (local !== null) setValue(local);
        setSync({ state: "error", error: `Không đọc được bản chung: ${e instanceof Error ? e.message : String(e)}` });
      }
      loaded.current = true;
    })();
    return () => { gone = true; };
  }, [url]);   // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async () => {
    if (!shared.current || saving.current) return;
    const mine = latest.current;
    if (same(mine, base.current)) return;
    saving.current = true;
    setSync((s) => ({ ...s, state: "saving" }));
    try {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: mine, revision: rev.current }) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        base.current = mine; rev.current = body.revision;
        const k = opts.current.local?.key;
        if (k) { try { localStorage.removeItem(k); } catch { /* no storage */ } }
        setSync({ state: "saved", at: body.updated_at, by: body.updated_by });
      } else if (res.status === 409 && body.current) {
        const theirs = opts.current.clean(body.current.value);
        const merged = opts.current.merge(base.current, latest.current, theirs);
        base.current = theirs; rev.current = body.current.revision;
        setValue(merged);
        setSync({ state: "saved", at: body.current.updated_at, by: body.current.updated_by });
      } else throw new Error(body.error ?? `HTTP ${res.status}`);
    } catch (e) {
      setSync({ state: "error", error: `Chưa lưu được: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      saving.current = false;
    }
    if (!same(latest.current, base.current)) setTimeout(() => void save(), opts.current.saveAfterMs ?? 1200);
  }, [url]);

  useEffect(() => {
    if (!loaded.current) return;
    if (!shared.current) {
      const k = opts.current.local?.key;
      if (sync.state === "local" && k) { try { localStorage.setItem(k, JSON.stringify(value)); } catch { /* private mode */ } }
      return;
    }
    const t = setTimeout(() => void save(), opts.current.saveAfterMs ?? 1200);
    return () => clearTimeout(t);
  }, [value, save, sync.state]);

  const pull = useCallback(async () => {
    if (!shared.current || saving.current) return;
    try {
      const res = await fetch(url);
      const d = await res.json();
      if (!res.ok || d.missing || d.revision === rev.current || saving.current) return;
      const theirs = opts.current.clean(d.value);
      const merged = opts.current.merge(base.current, latest.current, theirs);
      base.current = theirs; rev.current = d.revision;
      setValue(merged);
      setSync({ state: "saved", at: d.updated_at, by: d.updated_by });
    } catch { /* the next save or return tries again */ }
  }, [url]);
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") void pull(); };
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);
    return () => { window.removeEventListener("focus", onShow); document.removeEventListener("visibilitychange", onShow); };
  }, [pull]);

  return [value, setValue, sync];
}
