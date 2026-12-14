// ── The shared "Thuốc mới" table (/pharmacy #nhap) ───────────────────────────
// Until 2026-12-14 the batch table lived in each browser's localStorage, so a row
// typed on one computer never showed on another (user, 2026-12-14: "data entered
// by another user doesn't show"). It is now ONE draft in the pharmacy Supabase
// (pharmacy_import_draft, id 1), saved a moment after typing stops and checked by
// revision. When two people save at once the later one gets the other's copy back
// and MERGES row by row (mergeDraft): a row only one of them touched takes that
// side, a row both touched keeps the later typist's own. Pure helpers only, so
// scripts/pharmacy-import-draft.test.mts can pin the merge offline.

import { isBlank, normalizeRow, type ImportRow } from "@/lib/pharmacy-import";

/** A table row: its id (stable across computers) and the submit marks. */
export type DraftRow = ImportRow & { _id?: string; _done?: string; _error?: string };
export interface Draft { rows: DraftRow[]; groups: number[] }
export interface StoredDraft extends Draft { revision: number; updated_at: string | null; updated_by: string }

/** Rows and groups past these are refused by the server: a table this big is a paste gone wrong. */
export const MAX_ROWS = 300;
export const MAX_BYTES = 1_000_000;

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Every row carries an id; the SAME array comes back when none was missing (React bails out on it). */
export function withIds<R extends DraftRow>(rows: R[]): R[] {
  return rows.some((r) => !r._id) ? rows.map((r) => (r._id ? r : { ...r, _id: newId() })) : rows;
}

/** Same content, key order aside. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
    const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}
/** Nothing to save: the same filled rows and groups. Blank rows are not worth a write
 *  (every page opens with three), so adding or removing one alone saves nothing. */
const filledRows = (rs: DraftRow[]) => rs.filter((r) => r._done || !isBlank(r));
export const sameDraft = (a: Draft, b: Draft) => same(filledRows(a.rows), filledRows(b.rows)) && same(a.groups, b.groups);

/**
 * Three-way merge. `base` = the copy both sides started from (what this browser
 * last saw on the server), `mine` = this browser now, `theirs` = the server now.
 * Per row id: changed on one side only → that side (a deletion counts as a change);
 * changed on both → mine, since the person typing it is looking at it. Rows are in
 * the server's order with this browser's new rows after. Groups the same way.
 */
export function mergeDraft(base: Draft, mine: Draft, theirs: Draft): Draft {
  const byId = (rs: DraftRow[]) => new Map(rs.filter((r) => r._id).map((r) => [r._id!, r]));
  const b = byId(base.rows), m = byId(mine.rows);
  const t = byId(theirs.rows);
  const out: DraftRow[] = [];
  for (const tr of theirs.rows) {
    const id = tr._id;
    if (!id) { out.push(tr); continue; }
    const mr = m.get(id), br = b.get(id);
    if (mr) out.push(br && same(mr, br) ? tr : mr);            // untouched here → theirs; touched → mine
    else if (!br || !same(tr, br)) out.push(tr);               // new there, or I deleted what they then changed
    // else: deleted here, untouched there → gone
  }
  for (const mr of mine.rows) {
    const id = mr._id;
    if (id && t.has(id)) continue;
    const br = id ? b.get(id) : undefined;
    if (!br) {
      // a blank row new here is dropped when its vendor group already has one: every
      // page opens with three, and two people opening at once would stack six
      if (isBlank(mr) && !mr._done && out.some((r) => isBlank(r) && !r._done && (r.vendor_id ?? null) === (mr.vendor_id ?? null))) continue;
      out.push(mr);                                            // new here
    } else if (!same(mr, br)) out.push(mr);                    // they deleted what I then changed
  }
  const added = mine.groups.filter((k) => !base.groups.includes(k));
  const dropped = base.groups.filter((k) => !mine.groups.includes(k));
  const groups = [...new Set([...theirs.groups.filter((k) => !dropped.includes(k)), ...added])];
  return { rows: out, groups };
}

/** A draft from the request body or the database, cleaned: rows as ImportRow + marks, groups as integers. */
export function cleanDraft(raw: unknown): Draft {
  const o = (raw && typeof raw === "object" ? raw : {}) as { rows?: unknown; groups?: unknown };
  const rows = (Array.isArray(o.rows) ? o.rows : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => {
      const row = normalizeRow(r as Partial<ImportRow>) as DraftRow & Record<string, unknown>;
      const keep: DraftRow = { ...row };
      for (const k of ["_id", "_done", "_error"] as const) { if (typeof row[k] !== "string" || !row[k]) delete keep[k]; }
      return keep;
    });
  const groups = (Array.isArray(o.groups) ? o.groups : []).filter((k): k is number => Number.isSafeInteger(k));
  return { rows, groups };
}

/**
 * A draft one browser kept before the table was shared (localStorage), joined into
 * the shared one so nobody's half-typed table is lost on the switch. Server empty
 * → the local table as it was; otherwise local rows that are not already there
 * (same name + code + SĐK) go after the shared ones. Blank rows are dropped.
 */
export function adoptLocal(shared: Draft, local: Draft): Draft {
  const filled = local.rows.filter((r) => !isBlank(r));
  if (!filled.length) return shared;
  const key = (r: DraftRow) => [r.name, r.code, r.reg_no].map((s) => s.trim().toLowerCase()).join("|");
  const sharedFilled = shared.rows.filter((r) => !isBlank(r));
  if (!sharedFilled.length) return { rows: withIds(local.rows), groups: [...new Set([...shared.groups, ...local.groups])] };
  const have = new Set(sharedFilled.map(key));
  const extra = withIds(filled.filter((r) => !have.has(key(r))).map((r) => ({ ...r, _id: undefined })));
  return extra.length ? { rows: [...shared.rows, ...extra], groups: [...new Set([...shared.groups, ...local.groups])] } : shared;
}
