/**
 * What a driver on leave would have been doing that day: the hours their config
 * rules give them, and the PSCs those rules sit under. Shown beside each name in
 * the leave panel, so whoever arranges cover sees the impact without opening the
 * Config tab (user, 2026-12-10).
 *
 * Read from the rules the leave route ALREADY loads for every date it answers
 * (`mappingsForDate`, which also carries the Sunday roster), plus one map of
 * client → nearest PSC. That map is the only new read: one slim select of
 * `master_clients_read`, kept per instance per day, because a client's nearest
 * PSC moves only when the client moves. It fails open — no map means hours
 * without PSCs, never a failed leave panel.
 *
 * A PSC here is the pickup's NEAREST PSC (`nearest_psc_name`, "BRA - D026" on
 * every client), i.e. the area the driver covers. Not the rule's drop-off: a
 * drop-off can be a send-out lab, which says where samples go, not whose area
 * is left uncovered.
 */
import type { Mapping } from "./types";
import { sbSelectAll } from "./supabase-rest";
import { vnDate } from "./time";

export interface DutyPsc {
  /** "D026". */
  code: string;
  /** True when at least one rule names the driver as the FIXED driver here. */
  fixed: boolean;
  /** Merged duty windows at this PSC, "05:00–18:45"; "Cả ngày" for a rule with no hours. */
  hours: string[];
  rules: number;
}

export interface DriverDuty {
  /** The driver's working hours that day, merged across rules: fixed rules when
   *  they have any (a smart pool is a candidacy, not a shift), else the smart ones. */
  hours: string[];
  /** True when `hours` came from smart pools only. */
  smartOnly: boolean;
  /** Fixed PSCs first, then by rule count. */
  pscs: DutyPsc[];
}

const DAY = 24 * 60;
type Block = [number, number];

function mins(t: { hours: number; minutes: number } | null): number | null {
  return t ? t.hours * 60 + t.minutes : null;
}

/** A rule's hours as blocks on the day. No hours = the whole day; an overnight
 *  rule is two blocks; a zero-length one is nothing (same reading as dutyBlocks). */
function ruleBlocks(m: Mapping): Block[] {
  const s = mins(m.shift_start), e = mins(m.shift_end);
  if (s === null || e === null) return [[0, DAY]];
  if (s === e) return [];
  if (s > e) return [[s, DAY], [0, e]];
  return [[s, e]];
}

function merge(blocks: Block[]): Block[] {
  const sorted = [...blocks].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Block[] = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
    else out.push([b[0], b[1]]);
  }
  return out;
}

function hhmm(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function formatBlocks(blocks: Block[]): string[] {
  return merge(blocks).map(([s, e]) => (s === 0 && e === DAY ? "Cả ngày" : `${hhmm(s)}–${hhmm(e)}`));
}

/** "BRA - D026" → "D026". Anything else is not a PSC name. */
export function pscCode(name: string | null | undefined): string | null {
  const m = /\bD\d{3}\b/.exec(name ?? "");
  return m ? m[0] : null;
}

/** Pure: each asked driver's duty under `rules`. A driver with no rule that day
 *  is left out — the panel then shows nothing rather than an empty line. */
export function driverDuty(
  driverIds: Iterable<string>,
  rules: readonly Mapping[],
  pscOf: (customerId: string) => string | null,
): Record<string, DriverDuty> {
  const asked = new Set(driverIds);
  type Acc = { fixed: Block[]; smart: Block[]; pscs: Map<string, { fixed: boolean; blocks: Block[]; rules: number }> };
  const acc = new Map<string, Acc>();
  for (const m of rules) {
    const fixedId = m.driver_id && asked.has(m.driver_id) ? m.driver_id : null;
    const ids = new Set<string>(fixedId ? [fixedId] : []);
    for (const id of m.smart_driver_id) if (asked.has(id)) ids.add(id);
    if (ids.size === 0) continue;
    const blocks = ruleBlocks(m);
    const code = pscOf(m.customer_id);
    for (const id of ids) {
      // A smart pool of ONE is a fixed rule in all but name (holdsRouteOn reads it so too).
      const fixed = id === fixedId || m.smart_driver_id.length === 1;
      const a = acc.get(id) ?? { fixed: [], smart: [], pscs: new Map() };
      acc.set(id, a);
      (fixed ? a.fixed : a.smart).push(...blocks);
      if (code) {
        const p = a.pscs.get(code) ?? { fixed: false, blocks: [], rules: 0 };
        a.pscs.set(code, p);
        p.fixed ||= fixed;
        p.blocks.push(...blocks);
        p.rules++;
      }
    }
  }
  const out: Record<string, DriverDuty> = {};
  for (const [id, a] of acc) {
    const smartOnly = a.fixed.length === 0;
    out[id] = {
      hours: formatBlocks(smartOnly ? a.smart : a.fixed),
      smartOnly,
      pscs: [...a.pscs.entries()]
        .map(([code, p]) => ({ code, fixed: p.fixed, hours: formatBlocks(p.blocks), rules: p.rules }))
        .sort((x, y) => Number(y.fixed) - Number(x.fixed) || y.rules - x.rules || x.code.localeCompare(y.code)),
    };
  }
  return out;
}

let clientPsc: { day: string; map: Map<string, string> } | null = null;
let inflight: { day: string; p: Promise<Map<string, string>> } | null = null;

/** client customer_id → its nearest PSC code. Per instance per day; empty on a failed read. */
export async function loadClientPsc(): Promise<Map<string, string>> {
  const day = vnDate();
  if (clientPsc?.day === day) return clientPsc.map;
  if (inflight?.day === day) return inflight.p;
  const p = (async () => {
    try {
      const rows = await sbSelectAll<{ customer_id: string; nearest_psc_name: string | null }>(
        "master_clients_read", "select=customer_id,nearest_psc_name", "customer_id.asc");
      const map = new Map<string, string>();
      for (const r of rows) {
        const code = pscCode(r.nearest_psc_name);
        if (code) map.set(r.customer_id, code);
      }
      if (map.size) clientPsc = { day, map };
      return map;
    } catch (e) {
      console.error("[driver-duty] client PSCs:", e instanceof Error ? e.message : e);
      return new Map<string, string>();
    }
  })();
  inflight = { day, p };
  try { return await p; } finally { if (inflight?.p === p) inflight = null; }
}
