import { coverageOnDate, type LeaveEntry } from "./leave-config";
import { timeToMins } from "./time";
import type { Mapping } from "./types";

/**
 * Whose config decides where a driver may check in today (one-tap chấm công).
 *
 * A SUBSTITUTE TAKES OVER (supervisor, 2026-12-08): a driver named as the
 * substitute on someone's leave today checks in at THAT driver's places. Their
 * own config counts only where they still work their own shift too — i.e. for
 * the rules not wholly inside their own leave today. Covering a colleague
 * writes a "Thay ca" row on the sub for the hours their own duty clashes with
 * the cover, so those own rules drop out; a Thay ca the sub covers themself
 * (they named themself as its substitute — doing both areas) keeps them.
 *
 * Case: Nguyễn Thành Long covering Nguyễn Hoàng Phi on 08/12. Long's own rules
 * (07:45–12:00) all fall inside his Thay ca 07:45–12:00, so only Phi's places
 * count; before this, Long could check in at D001 and was refused at D051.
 *
 * Hours are not checked against the tap: the config branches never were
 * ("any hours"), and a check-out comes after the cover window has ended.
 */
export function checkInSources(
  driverId: string,
  date: string,
  entries: readonly LeaveEntry[],
  mappings: readonly Mapping[],
): { covered: string[]; ownRules: Mapping[] } {
  const named = (m: Mapping, id: string) => m.driver_id === id || m.smart_driver_id.includes(id);
  const own = mappings.filter((m) => named(m, driverId));
  const today = entries.filter((e) => coverageOnDate(e, date).covers);
  const covered = [...new Set(today
    .filter((e) => e.driver_id && e.driver_id !== driverId && e.subs.some((s) => s.id === driverId))
    .map((e) => e.driver_id))];
  if (covered.length === 0) return { covered, ownRules: own };

  // The hours of their own day handed to someone else (or to nobody).
  const away = merge(today
    .filter((e) => e.driver_id === driverId && !e.subs.some((s) => s.id === driverId))
    .flatMap((e) => span(e.gio_bat_dau, e.gio_ket_thuc)));
  const hm = (t: Mapping["shift_start"]) => (t ? `${String(t.hours).padStart(2, "0")}:${String(t.minutes).padStart(2, "0")}` : null);
  const ownRules = own.filter((m) => !ruleSpan(hm(m.shift_start), hm(m.shift_end)).every((w) => inside(w, away)));
  return { covered, ownRules };
}

/** Where a covered driver's work goes: for each of their rules, the drop-off a job
 *  there actually takes — the alternate drop-off (it REWRITES the destination),
 *  else the rule's own drop-off, else the client's DEFAULT drop-off — plus the
 *  pickup itself, which is a branch for the sendout / bag runs. Not the nearest
 *  PSC: Phi's D2 clients sit nearest D051 but drop at D019 (supervisor, 2026-12-08).
 *  A switched-off client makes no jobs, so its rule names no place. */
export function coverPlaceIds(
  rules: readonly Mapping[],
  clients: ReadonlyMap<string, { default_dropoff_id: string | null; is_active: boolean | null }>,
): string[] {
  const out = new Set<string>();
  for (const m of rules) {
    const client = clients.get(m.customer_id);
    if (client?.is_active === false) continue;
    out.add(m.customer_id);
    const dest = m.alt_drop_off_id || m.dropoff_id || client?.default_dropoff_id;
    if (dest) out.add(dest);
  }
  return [...out];
}

type Span = [number, number];
const DAY: Span = [0, 24 * 60];

/** A leave window; blank or unreadable hours = the whole day (coverageOnDate's reading). */
function span(from: string | null, to: string | null): Span[] {
  const s = timeToMins(from), e = timeToMins(to);
  return s >= 0 && e > s ? [[s, e]] : [DAY];
}

/** A rule's hours; blank = all day, an end before the start runs past midnight. */
function ruleSpan(from: string | null, to: string | null): Span[] {
  const s = timeToMins(from), e = timeToMins(to);
  if (s < 0 || e < 0 || s === e) return [DAY];
  return s < e ? [[s, e]] : [[s, DAY[1]], [0, e]];
}

function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

const inside = ([s, e]: Span, union: Span[]) => union.some(([a, b]) => a <= s && e <= b);
