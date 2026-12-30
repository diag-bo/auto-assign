/**
 * A driver's config ROUTE hours as text, for the leave panel's hover and for a
 * day Bảng ca has no shift on. The time on the row itself is Bảng ca's
 * (lib/leave-shift): route hours start before and run past the shift, and
 * showing both side by side is what confused people (user, 2026-12-30).
 *
 * Pure and free of server imports: the panel is a client component.
 */
import type { DriverDuty } from "./driver-duty";

export type Block = [number, number];

export const DAY = 24 * 60;
const ALL_DAY = "Cả ngày";

export function mergeBlocks(blocks: Block[]): Block[] {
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
  return mergeBlocks(blocks).map(([s, e]) => (s === 0 && e === DAY ? ALL_DAY : `${hhmm(s)}–${hhmm(e)}`));
}

/** The reverse of formatBlocks: the API sends the hours as text. */
function parseBlocks(texts: readonly string[]): Block[] {
  return texts.flatMap((t): Block[] => {
    if (t === ALL_DAY) return [[0, DAY]];
    const m = /^(\d{2}):(\d{2})–(\d{2}):(\d{2})$/.exec(t);
    return m ? [[+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]]] : [];
  });
}

/** The day with touching pieces joined (a real gap stays a gap), and which part is
 *  fixed and which only a smart pool — null when it is all one kind. */
export function routeHours(duty: DriverDuty): { day: string; split: string | null } {
  // Older cached responses carry no segments: the fixed-first hours are all there is.
  const segments = duty.segments ?? duty.hours.map((text) => ({ text, fixed: !duty.smartOnly }));
  const of = (fixed: boolean) => segments.filter((s) => s.fixed === fixed).map((s) => s.text).join(", ");
  return {
    day: formatBlocks(parseBlocks(segments.map((s) => s.text))).join(", "),
    split: of(true) && of(false) ? `cố định ${of(true)}; nhóm smart ${of(false)}` : null,
  };
}

/** The times of a person off on both accounts: "FT 06:00–19:00 · PT 19:00–19:30". Always
 *  both, even when they touch (user, 2026-12-30). Same null / undefined meaning as
 *  LeaveOnDate.shift. */
export function combineShifts(ft: string | null | undefined, pt: string | null | undefined): string | null | undefined {
  if (!ft && !pt) return ft === undefined || pt === undefined ? undefined : null;
  const say = (label: string, s: string | null | undefined) => (s ? `${label} ${s}` : s === null ? `${label} không ca` : "");
  return [say("FT", ft), say("PT", pt)].filter(Boolean).join(" · ");
}

/** Both accounts' routes as one: PSCs listed once, fixed at either account = fixed. */
export function combineDuty(a: DriverDuty | undefined, b: DriverDuty | undefined): DriverDuty | undefined {
  if (!a || !b) return a ?? b;
  const segs = (d: DriverDuty) => d.segments ?? d.hours.map((text) => ({ text, fixed: !d.smartOnly }));
  const join = (texts: string[]) => formatBlocks(parseBlocks(texts));
  const pscs = new Map(a.pscs.map((p) => [p.code, p]));
  for (const p of b.pscs) {
    const had = pscs.get(p.code);
    pscs.set(p.code, had ? { ...had, fixed: had.fixed || p.fixed, hours: join([...had.hours, ...p.hours]), rules: had.rules + p.rules } : p);
  }
  return {
    hours: join([...a.hours, ...b.hours]),
    smartOnly: a.smartOnly && b.smartOnly,
    segments: [...segs(a), ...segs(b)],
    pscs: [...pscs.values()].sort((x, y) => Number(y.fixed) - Number(x.fixed) || y.rules - x.rules || x.code.localeCompare(y.code)),
  };
}
