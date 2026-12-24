/**
 * What a driver on leave would have been doing that day: the hours their config
 * rules give them, and the PSCs those rules sit under. Shown beside each name in
 * the leave panel, so whoever arranges cover sees the impact without opening the
 * Config tab (user, 2026-12-10).
 *
 * Read from the rules the leave route ALREADY loads for every date it answers
 * (`mappingsForDate`, which also carries the Sunday roster), plus one map of
 * client → PSC. That map is the only new read: one slim select of
 * `master_clients_read`, kept per instance per day. It fails open — no map
 * means hours without PSCs, never a failed leave panel.
 *
 * A rule's PSC is where its samples go: the rule's ALTERNATE drop-off when that is
 * a PSC (`alt_drop_off_id` — the engine REWRITES the job's destination to it; 532
 * Sunday rules carry one, e.g. 21857 Thủ Đức ca 2 → D029 although its default is
 * D006, which put Huỳnh Tấn Phát on D006's /qr list, user 2026-12-20), else the
 * rule's own drop-off when that is a PSC, else the pickup's DEFAULT drop-off (`default_dropoff_name`, from
 * pickup_setup). NOT the nearest PSC — the user (2026-12-10): a client nearest
 * D041 that drops at D033 is D033's work. A client with no default drop-off
 * adds hours but no PSC.
 *
 * The leave panel also counts the PSC a rule picks up AT (`rulePscs`): a branch run
 * D029 → D001 is work at both, and showing only D001 hid the branches that lose
 * their driver (a D029 + D052 driver, user 2026-12-24). psc-roster.ts
 * reads "at a PSC" the same way.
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
  /** The whole day in clock order: fixed hours, plus the smart-pool hours that
   *  fall OUTSIDE them, each piece marked. `hours` alone hid the pools whenever
   *  the driver had any fixed rule, so a PT driver fixed 21:45–22:30 at one
   *  branch but in smart pools 16:00–22:00 read as a 45-minute day (user,
   *  2026-12-11). Optional: an older cached response has none. */
  segments?: DutySegment[];
  /** Fixed PSCs first, then by rule count. */
  pscs: DutyPsc[];
}

export interface DutySegment {
  /** "16:00–21:45", or "Cả ngày". */
  text: string;
  /** False = only as one of a smart pool. */
  fixed: boolean;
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

/** `from` with every block of `cut` taken out. Both merged first. */
function subtract(from: Block[], cut: Block[]): Block[] {
  const c = merge(cut);
  const out: Block[] = [];
  for (const [s0, e0] of merge(from)) {
    let s = s0;
    for (const [cs, ce] of c) {
      if (ce <= s || cs >= e0) continue;
      if (cs > s) out.push([s, cs]);
      s = Math.max(s, ce);
      if (s >= e0) break;
    }
    if (s < e0) out.push([s, e0]);
  }
  return out;
}

/** Fixed hours plus the smart hours outside them, in clock order. */
export function dutySegments(fixed: Block[], smart: Block[]): DutySegment[] {
  const pieces = [
    ...merge(fixed).map((b) => ({ b, fixed: true })),
    ...subtract(smart, fixed).map((b) => ({ b, fixed: false })),
  ].sort((x, y) => x.b[0] - y.b[0]);
  return pieces.map(({ b, fixed: f }) => ({ text: formatBlocks([b])[0], fixed: f }));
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
  pscsOf: (rule: Mapping) => readonly string[],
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
    const codes = new Set(pscsOf(m));
    for (const id of ids) {
      // A smart pool of ONE is a fixed rule in all but name (holdsRouteOn reads it so too).
      const fixed = id === fixedId || m.smart_driver_id.length === 1;
      const a = acc.get(id) ?? { fixed: [], smart: [], pscs: new Map() };
      acc.set(id, a);
      (fixed ? a.fixed : a.smart).push(...blocks);
      for (const code of codes) {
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
      segments: dutySegments(a.fixed, a.smart),
      pscs: [...a.pscs.entries()]
        .map(([code, p]) => ({ code, fixed: p.fixed, hours: formatBlocks(p.blocks), rules: p.rules }))
        .sort((x, y) => Number(y.fixed) - Number(x.fixed) || y.rules - x.rules || x.code.localeCompare(y.code)),
    };
  }
  return out;
}

export interface ClientPsc {
  /** client → its default drop-off's PSC code. */
  dropoff: Map<string, string>;
  /** a PSC's own customer id → its code, for a rule that names its drop-off. */
  own: Map<string, string>;
}

/** The PSC a rule's samples go to — see the header. */
export function rulePsc(m: Mapping, p: ClientPsc): string | null {
  return (m.alt_drop_off_id && p.own.get(m.alt_drop_off_id))
    || (m.dropoff_id && p.own.get(m.dropoff_id))
    || p.dropoff.get(m.customer_id) || null;
}

/** Every PSC a rule is work at: the one it picks up at, then the one it delivers to. */
export function rulePscs(m: Mapping, p: ClientPsc): string[] {
  const at = p.own.get(m.customer_id), to = rulePsc(m, p);
  return [...new Set([at, to].filter((c): c is string => !!c))];
}

let clientPsc: { day: string; map: ClientPsc } | null = null;
let inflight: { day: string; p: Promise<ClientPsc> } | null = null;

/** Per instance per day; empty on a failed read. */
export async function loadClientPsc(): Promise<ClientPsc> {
  const day = vnDate();
  if (clientPsc?.day === day) return clientPsc.map;
  if (inflight?.day === day) return inflight.p;
  const p = (async (): Promise<ClientPsc> => {
    const map: ClientPsc = { dropoff: new Map(), own: new Map() };
    try {
      const rows = await sbSelectAll<{ customer_id: string; customer_name: string | null; default_dropoff_name: string | null }>(
        "master_clients_read", "select=customer_id,customer_name,default_dropoff_name", "customer_id.asc");
      for (const r of rows) {
        const drop = pscCode(r.default_dropoff_name);
        if (drop) map.dropoff.set(r.customer_id, drop);
        if (/^BRA - D\d{3}$/.test((r.customer_name ?? "").trim())) map.own.set(r.customer_id, pscCode(r.customer_name)!);
      }
      if (map.dropoff.size) clientPsc = { day, map };
    } catch (e) {
      console.error("[driver-duty] client PSCs:", e instanceof Error ? e.message : e);
    }
    return map;
  })();
  inflight = { day, p };
  try { return await p; } finally { if (inflight?.p === p) inflight = null; }
}
