// ── /pharmacy state shared by everyone (user, 2026-12-14: "share everything") ─
// What used to be kept in each browser — the Đặt hàng draft and the DAV copy's
// resume point — is one value per key in the pharmacy Supabase
// (pharmacy_shared_state, /api/pharmacy/shared), saved by revision like the Thuốc
// mới table (pharmacy_import_draft). Pure helpers only, so
// scripts/pharmacy-shared.test.mts can pin the merges offline.

import { readRefreshState, type RefreshState } from "@/lib/pharmacy-drugs";

/** The keys the server accepts. A new one needs a seed row in the migration too. */
export const SHARED_KEYS = ["restock-draft", "dav-refresh"] as const;
export type SharedKey = (typeof SHARED_KEYS)[number];
export const isSharedKey = (k: string): k is SharedKey => (SHARED_KEYS as readonly string[]).includes(k);

/** Per key, three-way: changed (or removed) here → mine, else the server's. */
export function mergeMap<V>(base: Record<string, V>, mine: Record<string, V>, theirs: Record<string, V>): Record<string, V> {
  const out: Record<string, V> = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    const inMine = k in mine, inBase = k in base;
    if (inMine && (!inBase || JSON.stringify(mine[k]) !== JSON.stringify(base[k]))) out[k] = mine[k];   // added or changed here
    else if (!inMine && inBase && JSON.stringify(theirs[k]) === JSON.stringify(base[k])) delete out[k];   // removed here, untouched there
  }
  return out;
}

// ── Đặt hàng draft: drugs put on it, boxes typed, KiotViet product picked ──
// pack = units per box a person picked or typed for a drug whose KiotViet packaging names several sizes or none (2026-12-15).
export interface RestockDraft { added: number[]; typed: Record<number, string>; sku: Record<number, string>; pack: Record<number, string> }
export const emptyRestockDraft = (): RestockDraft => ({ added: [], typed: {}, sku: {}, pack: {} });

const strMap = (v: unknown): Record<number, string> => {
  const out: Record<number, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) if (Number.isSafeInteger(Number(k)) && typeof x === "string") out[Number(k)] = x;
  }
  return out;
};
export function cleanRestockDraft(v: unknown): RestockDraft {
  const d = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof RestockDraft, unknown>>;
  return {
    added: [...new Set((Array.isArray(d.added) ? d.added : []).filter((x): x is number => Number.isSafeInteger(x)))],
    typed: strMap(d.typed), sku: strMap(d.sku), pack: strMap(d.pack),
  };
}
const asSet = (xs: number[]) => Object.fromEntries(xs.map((x) => [x, true]));
export function mergeRestockDraft(base: RestockDraft, mine: RestockDraft, theirs: RestockDraft): RestockDraft {
  const added = mergeMap(asSet(base.added), asSet(mine.added), asSet(theirs.added));
  // theirs' order first, then what was added here
  const order = [...theirs.added, ...mine.added].filter((x, i, a) => a.indexOf(x) === i && String(x) in added);
  return { added: order, typed: mergeMap(base.typed, mine.typed, theirs.typed), sku: mergeMap(base.sku, mine.sku, theirs.sku), pack: mergeMap(base.pack ?? {}, mine.pack ?? {}, theirs.pack ?? {}) };
}
/** A browser's draft from before sharing, joined in once: its drugs, boxes and picks where the shared one has none. */
export function adoptRestockDraft(shared: RestockDraft, local: RestockDraft): RestockDraft {
  return {
    added: [...new Set([...shared.added, ...local.added])],
    typed: { ...local.typed, ...shared.typed },
    sku: { ...local.sku, ...shared.sku },
    pack: { ...(local.pack ?? {}), ...(shared.pack ?? {}) },
  };
}

// ── DAV copy's resume point: the last run wins, nothing to merge ──
export const cleanRefresh = (v: unknown): RefreshState | null => (v ? readRefreshState(JSON.stringify(v)) : null);
