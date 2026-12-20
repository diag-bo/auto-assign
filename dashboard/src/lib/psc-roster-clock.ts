/**
 * The CLOCK half of "Giao Nhận Mẫu" (lib/psc-roster.ts): who is on shift / off right
 * now. Kept apart, with no server imports, so the /qr page re-reads it on the phone
 * against its own clock — the roster itself can then be cached at the CDN for a long
 * time (leave and config rarely change within the hour; user, 2026-12-20) without the
 * green / amber / red dots going stale.
 *
 * Pure. Tomorrow (`wholeDay`) has no clock: every account counts as on duty and every
 * leave as in force.
 */

export type Block = [number, number];
export const DAY = 24 * 60;

export type PersonState = "on" | "off_shift" | "away_covered" | "away" | "resigned";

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

/** The parts of an account the clock needs. */
export interface ClockAccount {
  /** Minutes since midnight, start exclusive, end inclusive. */
  blocks: Block[];
  leave: RosterLeave[];
  onShiftNow: boolean;
}

export interface ClockPerson<A extends ClockAccount = ClockAccount> {
  name: string;
  leave: RosterLeave[];
  accounts: A[];
  state: PersonState;
}

export function parseWindow(w: string | null): Block | null {
  const m = w ? /^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/.exec(w.trim()) : null;
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
}

/** Start exclusive, end inclusive — the engine's shift convention. */
export const inBlock = ([s, e]: Block, t: number) => (s === 0 && e === DAY ? true : t > s && t <= e);

export function leaveNow(l: RosterLeave, nowMin: number | null): boolean {
  if (nowMin === null || l.kind === "Nghỉ việc") return true;
  const w = parseWindow(l.window);
  return !w || inBlock(w, nowMin);
}

/**
 * The person's one-word state right now. Off while ON SHIFT is what matters to a
 * branch (someone else is coming); off outside their hours changes nothing today,
 * so it does not outrank "ngoài giờ".
 */
export function stateOf(xs: ClockAccount[]): PersonState {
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

const RANK: Record<PersonState, number> = { on: 0, away_covered: 1, away: 1, off_shift: 2, resigned: 3 };

/**
 * Re-read every person at `nowMin` (null = a whole day, no clock): each leave's `now`,
 * each account's `onShiftNow`, the state, and the order (state, first hour, name).
 */
export function atMinute<A extends ClockAccount, P extends ClockPerson<A>>(people: P[], nowMin: number | null): P[] {
  const out = people.map((p) => {
    const accounts = p.accounts.map((a) => ({
      ...a,
      leave: a.leave.map((l) => ({ ...l, now: leaveNow(l, nowMin) })),
      onShiftNow: nowMin === null || a.blocks.some((b) => inBlock(b, nowMin)),
    }));
    return { ...p, accounts, leave: p.leave.map((l) => ({ ...l, now: leaveNow(l, nowMin) })), state: stateOf(accounts) };
  });
  const firstMin = (p: P) => Math.min(...p.accounts.flatMap((a) => a.blocks.map((b) => b[0])));
  return out.sort((a, b) => RANK[a.state] - RANK[b.state] || firstMin(a) - firstMin(b) || a.name.localeCompare(b.name, "vi"));
}
