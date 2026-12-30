/**
 * "Giao Nhận Mẫu hôm nay" on a branch's /qr page (user, 2026-12-19): which drivers
 * the CONFIG gives this PSC today, who is off, and who covers them — so a branch can
 * see why a different face turns up without phoning điều phối.
 *
 * A driver is "at" a PSC only when one of today's rules picks up AT the PSC (its own
 * run, D006 → D001). Drivers who merely bring clients' samples TO it are left out
 * (user, 2026-12-24), and so are those hours of a driver who does both.
 *
 * The hours are the rule's hours CUT to the person's shift in Lịch ca (user, 2026-12-30:
 * the rules run past the shift at almost every branch, so the card named people who had
 * not started or had gone home). Not the whole shift either: that would show a driver
 * who only covers lunch here as here all day. Nobody whose shift misses the rule is listed.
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
import { dutySegments, type DutySegment } from "./driver-duty";
import { formatBlocks } from "./duty-label";
import { driverDisplayName, staffCode } from "./display-names";
import { employmentOf } from "./driver-label";
import { proxyKind } from "./proxy-drivers";
import {
  atMinute, DAY, parseWindow,
  type Block, type PersonState, type RosterLeave,
} from "./psc-roster-clock";

export type { PersonState, RosterLeave, RosterSub } from "./psc-roster-clock";

export interface RosterAccount {
  driver_id: string;
  /** "DC100320" / "PT101705"; "" when the label carries none. */
  code: string;
  employment: "FT" | "PT" | null;
  /** This PSC's hours for the account, in clock order; `fixed: false` = one of a pool. */
  segments: DutySegment[];
  /** This PSC's hours for the account in minutes, so the page can re-read the clock. */
  blocks: Block[];
  leave: RosterLeave[];
  /** A rule here covers this minute. */
  onShiftNow: boolean;
}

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
  /** YYYY-MM-DD, Saigon. */
  date: string;
  /** Minutes since Saigon midnight. */
  nowMin: number;
  /** driver_id → that day's shift, "08:00–17:00" ("" = no shift that day). No entry =
   *  not known: that account keeps the rule's hours (lib/leave-shift). */
  shifts?: ReadonlyMap<string, string>;
  /** Drop an id that is not a real driver (isValidDriverId). */
  validId?: (id: string) => boolean;
  /** A day not yet started (tomorrow): no clock — every account counts as on duty and
   *  every leave as in force, so the state says "works / off covered / off uncovered". */
  wholeDay?: boolean;
}

/** The part of the rule's hours that falls inside the shift. */
function insideShift(blocks: Block[], shift: Block[]): Block[] {
  return blocks.flatMap(([s, e]) => shift.flatMap(([a, b]): Block[] => {
    const from = Math.max(s, a), to = Math.min(e, b);
    return from < to ? [[from, to]] : [];
  }));
}

/** The real drivers the rules put at this PSC, before anyone's shift is read. */
export function pscDriverIds(rules: readonly Mapping[], pscId: string, valid: (id: string) => boolean): string[] {
  const ids = rules.filter((m) => m.customer_id === pscId)
    .flatMap((m) => (m.smart_driver_id.length > 0 ? m.smart_driver_id : [m.driver_id]))
    .map((id) => id?.trim()).filter((id) => id && valid(id) && !proxyKind(null, id));
  return [...new Set(ids)];
}

export function pscRoster(inp: RosterInputs): RosterPerson[] {
  const valid = inp.validId ?? ((id: string) => !!id);
  type Acc = { fixed: Block[]; smart: Block[]; label: string };
  const acc = new Map<string, Acc>();

  for (const m of inp.rules) {
    if (m.customer_id !== inp.pscId) continue;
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
      const a = acc.get(id) ?? { fixed: [], smart: [], label: label || "" };
      acc.set(id, a);
      if (!a.label && label) a.label = label;
      (fixed ? a.fixed : a.smart).push(...blocks);
    }
  }
  for (const [id, a] of acc) {
    const text = inp.shifts?.get(id);
    if (text === undefined) continue;
    const shift = text.split(", ").map(parseWindow).filter((b): b is Block => !!b);
    a.fixed = insideShift(a.fixed, shift);
    a.smart = insideShift(a.smart, shift);
    if (!a.fixed.length && !a.smart.length) acc.delete(id);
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
      now: false,
    });
  }

  const accounts: RosterAccount[] = [...acc.entries()].map(([id, a]) => {
    const emp = employmentOf(a.label);
    return {
      driver_id: id,
      code: staffCode(a.label),
      employment: emp === "full-time" ? "FT" : emp === "part-time" ? "PT" : null,
      segments: dutySegments(a.fixed, a.smart),
      blocks: [...a.fixed, ...a.smart],
      leave: (leaveOf.get(id) ?? []).sort((x, y) => (x.window ?? "").localeCompare(y.window ?? "")),
      onShiftNow: false,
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
        state: "off_shift",
      });
    }
  }

  // Leave "now", on-shift-now, state and order all come from the clock — the same
  // function the page runs on its own clock (psc-roster-clock.ts).
  return atMinute(people, inp.wholeDay ? null : inp.nowMin);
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
