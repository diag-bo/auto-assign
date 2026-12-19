/**
 * "Giao Nhận Mẫu hôm nay" on a branch's /qr page (user, 2026-12-19): which drivers
 * the CONFIG gives this PSC today, who is off, and who covers them — so a branch can
 * see why a different face turns up without phoning điều phối.
 *
 * A driver is "at" a PSC when one of today's rules either
 *   - picks up AT the PSC (its own run, D006 → D001), or
 *   - sends a client's samples TO the PSC (`rulePsc` in driver-duty.ts: the rule's
 *     drop-off when that is a PSC, else the client's default drop-off — the same
 *     reading the leave panel's PSC chips use).
 *
 * One line per PERSON: a DC (FT) and a PT account of the same name merge into one
 * line, each account keeping its own hours and leave underneath. Only one FT + one
 * PT ever merge — Vietnamese names repeat, and merging two FT namesakes would hide a
 * whole person (the leave panel's `mergePeople` rule).
 *
 * Pure: the route hands in the day's rules, leave, names and the clock.
 */
import type { Mapping } from "./types";
import type { LeaveEntry } from "./leave-config";
import { leaveEntriesOnDate } from "./leave-config";
import { dutySegments, formatBlocks, type DutySegment } from "./driver-duty";
import { driverDisplayName, staffCode } from "./display-names";
import { employmentOf } from "./driver-label";
import { proxyKind } from "./proxy-drivers";

export interface RosterSub {
  name: string;
  /** "07:00–12:00"; null = the whole of the leave it covers. */
  window: string | null;
}

export interface RosterLeave {
  /** "Nghỉ nguyên buổi" / "Nghỉ nửa buổi" / "Nghỉ việc" / "Thay ca" / … as filed. */
  kind: string;
  /** "13:00–17:00"; null = the whole day. */
  window: string | null;
  subs: RosterSub[];
  /** The leave covers this minute. */
  now: boolean;
}

export interface RosterAccount {
  driver_id: string;
  /** "DC100320" / "PT101705"; "" when the label carries none. */
  code: string;
  employment: "FT" | "PT" | null;
  /** This PSC's hours for the account, in clock order; `fixed: false` = one of a pool. */
  segments: DutySegment[];
  /** Picks up at the PSC itself (the PSC's own run). */
  runs: boolean;
  /** Clients whose samples this account brings to the PSC. */
  clients: number;
  leave: RosterLeave[];
  /** A rule here covers this minute. */
  onShiftNow: boolean;
}

export type PersonState = "on" | "off_shift" | "away_covered" | "away" | "resigned";

export interface RosterPerson {
  key: string;
  name: string;
  /** The person's hours here, both accounts merged: "07:00–20:00". */
  hours: string[];
  /** The person's leave today, both accounts merged (same window once, subs joined). */
  leave: RosterLeave[];
  /** FT first. */
  accounts: RosterAccount[];
  state: PersonState;
}

type Block = [number, number];
const DAY = 24 * 60;

function toMin(t: { hours: number; minutes: number } | null): number | null {
  return t ? t.hours * 60 + t.minutes : null;
}

/** Same reading as driver-duty's ruleBlocks: no hours = the whole day, overnight = two. */
function ruleBlocks(m: Mapping): Block[] {
  const s = toMin(m.shift_start), e = toMin(m.shift_end);
  if (s === null || e === null) return [[0, DAY]];
  if (s === e) return [];
  if (s > e) return [[s, DAY], [0, e]];
  return [[s, e]];
}

function parseWindow(w: string | null): Block | null {
  const m = w ? /^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/.exec(w.trim()) : null;
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
}

/** Start exclusive, end inclusive — the engine's shift convention. */
const inBlock = ([s, e]: Block, t: number) => (s === 0 && e === DAY ? true : t > s && t <= e);

function subWindow(from: string | null, to: string | null): string | null {
  const w = from && to ? `${from}–${to}` : null;
  return w && parseWindow(w) ? w : null;
}

export interface RosterInputs {
  /** Today's rules (Sunday already resolved to drivers). */
  rules: readonly Mapping[];
  leave: LeaveEntry[];
  /** driver_id → full roster label ("F - C - DC100320 Lý Chánh Hùng"). */
  names: ReadonlyMap<string, string>;
  /** The PSC's own customer id (the /qr code). */
  pscId: string;
  /** "D006". */
  pscCode: string;
  /** The PSC a rule's samples go to (`rulePsc`). */
  pscOf: (m: Mapping) => string | null;
  /** YYYY-MM-DD, Saigon. */
  date: string;
  /** Minutes since Saigon midnight. */
  nowMin: number;
  /** Drop an id that is not a real driver (isValidDriverId). */
  validId?: (id: string) => boolean;
  /** A day not yet started (tomorrow): no clock — every account counts as on duty and
   *  every leave as in force, so the state says "works / off covered / off uncovered". */
  wholeDay?: boolean;
}

export function pscRoster(inp: RosterInputs): RosterPerson[] {
  const valid = inp.validId ?? ((id: string) => !!id);
  type Acc = { fixed: Block[]; smart: Block[]; runs: boolean; clients: Set<string>; label: string };
  const acc = new Map<string, Acc>();

  for (const m of inp.rules) {
    const runs = m.customer_id === inp.pscId;
    if (!runs && inp.pscOf(m) !== inp.pscCode) continue;
    const ids = m.smart_driver_id.length > 0 ? m.smart_driver_id : [m.driver_id];
    // A pool of ONE is a fixed rule in all but name (holdsRouteOn reads it so too).
    const fixed = m.smart_driver_id.length <= 1;
    const blocks = ruleBlocks(m);
    for (const raw of ids) {
      const id = raw?.trim();
      if (!id || !valid(id) || proxyKind(null, id)) continue;
      const label = inp.names.get(id)
        ?? (m.smart_driver_id.length === 0 ? m.first_name_last_name?.trim() : "")
        ?? "";
      const a = acc.get(id) ?? { fixed: [], smart: [], runs: false, clients: new Set<string>(), label: label || "" };
      acc.set(id, a);
      if (!a.label && label) a.label = label;
      (fixed ? a.fixed : a.smart).push(...blocks);
      if (runs) a.runs = true;
      else a.clients.add(m.customer_id);
    }
  }
  if (acc.size === 0) return [];

  // The day's leave for these accounts, collapsed the way the leave panel collapses it
  // (duplicates → best-covered row; a resignation still holding a route here is listed).
  const onDate = leaveEntriesOnDate(inp.date, inp.leave, (id) => acc.has(id));
  const leaveOf = new Map<string, RosterLeave[]>();
  for (const e of onDate) {
    if (!acc.has(e.driver_id)) continue;
    const a = acc.get(e.driver_id)!;
    if (!a.label && e.driver_name) a.label = e.driver_name;
    const w = parseWindow(e.timeLabel);
    const list = leaveOf.get(e.driver_id) ?? [];
    leaveOf.set(e.driver_id, list);
    list.push({
      kind: e.loai_nghi || "Nghỉ",
      window: e.loai_nghi === "Nghỉ việc" ? null : e.timeLabel,
      subs: e.subs
        .filter((s) => s.id || s.name)
        .map((s) => ({
          name: proxyKind(s.name, s.id) === "3pl" ? "Grab / 3PL" : driverDisplayName(s.name) || s.name,
          window: subWindow(s.from, s.to),
        })),
      now: inp.wholeDay || e.loai_nghi === "Nghỉ việc" || !w || inBlock(w, inp.nowMin),
    });
  }

  const accounts: RosterAccount[] = [...acc.entries()].map(([id, a]) => {
    const emp = employmentOf(a.label);
    return {
      driver_id: id,
      code: staffCode(a.label),
      employment: emp === "full-time" ? "FT" : emp === "part-time" ? "PT" : null,
      segments: dutySegments(a.fixed, a.smart),
      runs: a.runs,
      clients: a.clients.size,
      leave: (leaveOf.get(id) ?? []).sort((x, y) => (x.window ?? "").localeCompare(y.window ?? "")),
      onShiftNow: !!inp.wholeDay || [...a.fixed, ...a.smart].some((b) => inBlock(b, inp.nowMin)),
    };
  });
  const nameOf = (x: RosterAccount) => driverDisplayName(acc.get(x.driver_id)!.label) || "(chưa rõ tên)";

  // Group by person; merge only a true FT + PT pair.
  const byName = new Map<string, RosterAccount[]>();
  for (const x of accounts) {
    const k = nameOf(x).trim().toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), x]);
  }
  const people: RosterPerson[] = [];
  for (const [k, xs] of byName) {
    const pair = xs.length === 2 && xs.every((x) => x.employment) && new Set(xs.map((x) => x.employment)).size === 2;
    const groups = pair ? [xs] : xs.map((x) => [x]);
    for (const g of groups) {
      const sorted = [...g].sort((a, b) => (a.employment === "FT" ? 0 : 1) - (b.employment === "FT" ? 0 : 1));
      const blocks = sorted.flatMap((x) => [...acc.get(x.driver_id)!.fixed, ...acc.get(x.driver_id)!.smart]);
      people.push({
        key: pair ? k : `${k}|${g[0].driver_id}`,
        name: nameOf(sorted[0]),
        hours: formatBlocks(blocks),
        leave: mergeLeave(sorted.flatMap((x) => x.leave)),
        accounts: sorted,
        state: stateOf(sorted),
      });
    }
  }

  const rank: Record<PersonState, number> = { on: 0, away_covered: 1, away: 1, off_shift: 2, resigned: 3 };
  const firstMin = (p: RosterPerson) => Math.min(...p.accounts.flatMap((x) => x.segments.map((s) => parseWindow(s.text)?.[0] ?? 0)));
  return people.sort((a, b) =>
    rank[a.state] - rank[b.state] || firstMin(a) - firstMin(b) || a.name.localeCompare(b.name, "vi"));
}

/** One entry per kind + window; the subs of duplicates joined by name. */
function mergeLeave(ls: RosterLeave[]): RosterLeave[] {
  const out = new Map<string, RosterLeave>();
  for (const l of ls) {
    const k = `${l.kind}|${l.window ?? ""}`;
    const m = out.get(k);
    if (!m) { out.set(k, { ...l, subs: [...l.subs] }); continue; }
    m.now ||= l.now;
    for (const s of l.subs) if (!m.subs.some((x) => x.name === s.name)) m.subs.push(s);
  }
  return [...out.values()];
}

/**
 * The person's one-word state right now. Off while ON SHIFT is what matters to a
 * branch (someone else is coming); off outside their hours changes nothing today,
 * so it does not outrank "ngoài giờ".
 */
function stateOf(xs: RosterAccount[]): PersonState {
  const all = xs.flatMap((x) => x.leave);
  if (all.some((l) => l.kind === "Nghỉ việc") && xs.every((x) => x.leave.some((l) => l.kind === "Nghỉ việc"))) return "resigned";
  const awayOnShift = xs.filter((x) => x.onShiftNow && x.leave.some((l) => l.now));
  const workingNow = xs.some((x) => x.onShiftNow && !x.leave.some((l) => l.now));
  if (workingNow) return "on";
  if (awayOnShift.length) {
    return awayOnShift.every((x) => x.leave.filter((l) => l.now).every((l) => l.subs.length > 0)) ? "away_covered" : "away";
  }
  return "off_shift";
}
