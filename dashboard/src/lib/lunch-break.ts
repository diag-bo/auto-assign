/**
 * Lunch breaks for the D001 midday pool, decided by the engine (supervisor, 2026-12-03).
 *
 * Why: jobs piled up while drivers ate — and in every case looked at, the waiting
 * job was already assigned to the driver who was eating. So a driver is CALLED
 * first (no new smart jobs from then on), eats once their route is empty, and is
 * back in the ranking 60 minutes later.
 *
 * Rules (all here, in lunchStep):
 * - Mon–Sat. Calls from 11:30; nobody starts before 12:00 or after 14:00.
 * - One driver called at a time; at most 2 out (called or eating) at once.
 *   Tân has his own slot (ownSlot): he is not in the D001 pool over lunch.
 * - A lunch starts at least 30 min after the previous one started.
 * - Queue = LUNCH_POOL order (shift start), but a driver with 2+ open jobs is
 *   passed over for one who is nearly free, and a driver whose last possible
 *   start is within 30 min goes first.
 * - A lunch never meets a Lịch cố định pickup of that driver: from 15 min before
 *   the lunch to 15 min after it ends must be clear (Tân's 12:10 Victoria run,
 *   Nam's 15:00 HQ run).
 * - Called for 30 min and still holding jobs → the engine's own smart picks not
 *   yet collected move to other drivers (the smart re-check does the move).
 * - No fitting start left → "missed", reported to the admin group.
 *
 * For now every step goes to the ADMIN Zalo group as a message the supervisor can
 * forward to the driver as it stands. Nothing is put in the driver's Cartrack route.
 * Off switch: LUNCH_BREAK=off. Prod only (a UAT cycle must not post to the real group).
 * `scripts/lunch-break.test.mts`.
 */
import { sharedRedis } from "./redis";
import { sendZaloMessage } from "./zalo";
import { openTasks } from "./smart-rank";
import { isChamCong } from "./job-filters";
import { isDriverOnLeave, type LeaveEntry } from "./leave-config";
import { masterScheduleRows } from "./master-schedule";
import { vnWeekdayIndex } from "./schedule-job";
import { timeToMins } from "./time";
import type { TimelineRoute } from "./types";

/** In queue order: earliest shift start first. `ownSlot`: not in the D001 pool over
 *  lunch, so outside the 2-out cap and the 30-min spacing — eats as soon as free. */
export const LUNCH_POOL: { id: string; name: string; ownSlot?: true }[] = [
  { id: "a01fefe6-3653-11ed-8128-506b8dbc8dfb", name: "Lý Chánh Hùng" },     // 06:30
  { id: "d389bf9c-9c2f-11f1-9378-fa163ee8d8ac", name: "Trần Đông Hà" },      // 07:00
  { id: "61a566c6-a100-11f1-9378-fa163ee8d8ac", name: "Lý Anh Nam" },        // 07:30
  { id: "b33bbb10-6e25-11f1-9378-fa163ee8d8ac", name: "Nguyễn Hoàng Vũ" },   // 08:30
  { id: "a1b35a06-d676-11f1-9378-fa163ee8d8ac", name: "Nguyễn Đình Tân", ownSlot: true }, // joins the D001 pool at 13:45
];

export const CALL_FROM = 11 * 60 + 30;
export const START_FROM = 12 * 60;
export const LATEST_START = 14 * 60;
export const LUNCH_MIN = 60;
export const SPACING_MIN = 30;
export const DRAIN_MIN = 30;
export const MAX_OUT = 2;
export const SCHEDULE_BUFFER_MIN = 15;
/** "Nearly free": a driver with more open jobs than this is passed over in the queue. */
const LOADED_AT = 2;

export interface LunchEntry {
  phase: "called" | "eating" | "done" | "missed";
  calledAt: number;
  startAt?: number;
}
export type LunchState = Record<string, LunchEntry>;

export interface LunchDriverNow {
  id: string;
  /** On the road today and not on leave right now. */
  working: boolean;
  /** Open jobs (smart-rank's openTasks). */
  open: number;
  /** Today's Lịch cố định pickup times, minutes since midnight. */
  scheduleMins: number[];
}

export type LunchEvent =
  | { kind: "called" | "started" | "ended"; id: string; at: number }
  | { kind: "missed"; id: string; at: number; why: string };

/** Lunch starting at `t` keeps clear of every fixed run (15 min either side). */
export function fitsAt(d: LunchDriverNow, t: number): boolean {
  if (t < START_FROM || t > LATEST_START) return false;
  return d.scheduleMins.every((s) => s < t - SCHEDULE_BUFFER_MIN || s >= t + LUNCH_MIN + SCHEDULE_BUFFER_MIN);
}

/** The last minute this driver could still start, from `now`; null = none left. */
export function lastStart(d: LunchDriverNow, now: number): number | null {
  for (let t = LATEST_START; t >= Math.max(now, START_FROM); t--) if (fitsAt(d, t)) return t;
  return null;
}

/** One engine cycle's worth of lunch decisions. Pure: returns the new state. */
export function lunchStep(prev: LunchState, drivers: LunchDriverNow[], now: number): { state: LunchState; events: LunchEvent[] } {
  const state: LunchState = structuredClone(prev);
  const events: LunchEvent[] = [];
  const byId = new Map(drivers.map((d) => [d.id, d]));
  const own = (id: string) => !!LUNCH_POOL.find((p) => p.id === id)?.ownSlot;
  const shared = () => Object.entries(state).filter(([id]) => !own(id)).map(([, e]) => e);
  const eatingCount = () => shared().filter((e) => e.phase === "eating").length;
  const lastLunchStart = () => Math.max(-Infinity, ...shared().map((e) => e.startAt ?? -Infinity));

  for (const [id, e] of Object.entries(state)) {
    if (e.phase === "eating" && now >= e.startAt! + LUNCH_MIN) {
      e.phase = "done";
      events.push({ kind: "ended", id, at: e.startAt! + LUNCH_MIN });
    }
  }

  for (const [id, e] of Object.entries(state)) {
    if (e.phase !== "called") continue;
    const d = byId.get(id);
    if (d && d.working && d.open === 0 && fitsAt(d, now)
      && (own(id) || (now >= lastLunchStart() + SPACING_MIN && eatingCount() < MAX_OUT))) {
      e.phase = "eating";
      e.startAt = now;
      events.push({ kind: "started", id, at: now });
    } else if (!d || lastStart(d, now) == null) {
      e.phase = "missed";
      events.push({
        kind: "missed", id, at: now,
        why: d && d.open > 0 ? "vẫn còn việc đến hết giờ nghỉ" : "không còn khung giờ trống quanh lịch cố định",
      });
    }
  }

  // Own-slot drivers are called once a start is at most 30 min away.
  for (const d of drivers) {
    if (!own(d.id) || state[d.id] || !d.working || now < CALL_FROM) continue;
    const from = Math.max(now, START_FROM);
    if (Array.from({ length: 31 }, (_, k) => from + k).some((m) => fitsAt(d, m))) {
      state[d.id] = { phase: "called", calledAt: now };
      events.push({ kind: "called", id: d.id, at: now });
    }
  }

  const out = shared().filter((e) => e.phase === "called" || e.phase === "eating").length;
  const anyCalled = shared().some((e) => e.phase === "called");
  if (now >= CALL_FROM && now <= LATEST_START && !anyCalled && out < MAX_OUT) {
    const waiting = drivers
      .filter((d) => !state[d.id] && d.working && !own(d.id))
      .map((d) => ({ d, last: lastStart(d, now), rank: LUNCH_POOL.findIndex((p) => p.id === d.id) }))
      .filter((x) => x.last != null && LUNCH_POOL.some((p) => p.id === x.d.id));
    const urgent = waiting.filter((x) => x.last! - now <= 30).sort((a, b) => a.last! - b.last!);
    const inLine = [...waiting].sort((a, b) => a.rank - b.rank);
    const pick = urgent[0] ?? inLine.find((x) => x.d.open < LOADED_AT) ?? inLine[0];
    if (pick) {
      state[pick.d.id] = { phase: "called", calledAt: now };
      events.push({ kind: "called", id: pick.d.id, at: now });
    }
  }

  // After the last start, whoever worked and was never called missed it.
  if (now > LATEST_START) {
    for (const d of drivers) {
      if (!state[d.id] && d.working) {
        state[d.id] = { phase: "missed", calledAt: now };
        events.push({ kind: "missed", id: d.id, at: now, why: "chưa đến lượt trước 14:00" });
      }
    }
  }
  return { state, events };
}

/** Drivers smart ranking must leave alone right now, and those whose jobs should move. */
export interface LunchNow { away: Set<string>; draining: Set<string> }
export const NO_LUNCH: LunchNow = { away: new Set(), draining: new Set() };

export function lunchNow(state: LunchState, now: number): LunchNow {
  const away = new Set<string>();
  const draining = new Set<string>();
  for (const [id, e] of Object.entries(state)) {
    if (e.phase === "called" || e.phase === "eating") away.add(id);
    if (e.phase === "called" && now - e.calledAt >= DRAIN_MIN) draining.add(id);
  }
  return { away, draining };
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const nameOf = (id: string) => LUNCH_POOL.find((p) => p.id === id)?.name ?? id;

/** Worded for the driver: the supervisor forwards it as it stands. */
export function lunchMessage(ev: LunchEvent): string {
  const n = nameOf(ev.id);
  switch (ev.kind) {
    case "called":
      return `🍱 Nghỉ trưa — ${n}\nTừ ${hhmm(ev.at)} hệ thống không giao thêm việc mới. Làm xong các việc đang nhận thì nghỉ trưa ${LUNCH_MIN} phút.`;
    case "started":
      return `🍱 ${n} nghỉ trưa ${hhmm(ev.at)}–${hhmm(ev.at + LUNCH_MIN)}. Không nhận việc mới đến ${hhmm(ev.at + LUNCH_MIN)}.`;
    case "ended":
      return `✅ ${n} hết giờ nghỉ trưa (${hhmm(ev.at)}). Hệ thống giao việc lại bình thường.`;
    case "missed":
      return `⚠️ ${n} chưa được nghỉ trưa hôm nay: ${ev.why}.`;
  }
}

// ── The engine's side: state in Redis, schedule from Supabase, messages to Zalo ──

const stateKey = (env: string, date: string) => `lunch:${env}:${date}`;

let scheduleMemo: { at: number; byDriver: Map<string, number[]> } | null = null;
async function scheduleByDriver(): Promise<Map<string, number[]>> {
  if (scheduleMemo && Date.now() - scheduleMemo.at < 30 * 60_000) return scheduleMemo.byDriver;
  const weekday = vnWeekdayIndex();
  const byDriver = new Map<string, number[]>();
  for (const r of await masterScheduleRows()) {
    if (!r.driver_id || r.days[weekday] !== true || !r.delivery_window) continue;
    byDriver.set(r.driver_id, [...(byDriver.get(r.driver_id) ?? []), timeToMins(r.delivery_window)]);
  }
  scheduleMemo = { at: Date.now(), byDriver };
  return byDriver;
}

/**
 * Run one lunch step for this cycle and say who to keep out of smart ranking.
 * Any failure answers NO_LUNCH: the engine assigns exactly as it did before.
 */
export async function lunchCycle(
  env: string,
  date: string,
  now: number,
  isSunday: boolean,
  routes: TimelineRoute[],
  leaveEntries: LeaveEntry[],
  log: (msg: string, level?: "OK" | "INFO" | "WARN" | "ERROR") => void,
): Promise<LunchNow> {
  if (env !== "prod" || process.env.LUNCH_BREAK === "off" || isSunday) return NO_LUNCH;
  if (now < CALL_FROM || now > LATEST_START + LUNCH_MIN + SCHEDULE_BUFFER_MIN) return NO_LUNCH;
  const redis = sharedRedis();
  if (!redis) return NO_LUNCH;

  const key = stateKey(env, date);
  const prev = ((await redis.get<LunchState>(key)) ?? {}) as LunchState;
  const schedule = await scheduleByDriver().catch(() => new Map<string, number[]>());
  const stopsById = new Map(routes.map((r) => [r.routeId.replace(/^driver_/, ""), (r.orderedStops ?? []).filter((s) => !isChamCong(s))]));
  const drivers: LunchDriverNow[] = LUNCH_POOL.map(({ id }) => {
    const stops = stopsById.get(id) ?? [];
    return {
      id,
      working: stops.length > 0 && !isDriverOnLeave(id, leaveEntries).onLeave,
      open: openTasks(stops, now),
      scheduleMins: schedule.get(id) ?? [],
    };
  });

  const { state, events } = lunchStep(prev, drivers, now);
  if (events.length > 0) {
    await redis.set(key, state, { ex: 2 * 86_400 });
    const bot = process.env.ZALO_ADMIN_BOT_TOKEN;
    const chat = process.env.ZALO_ADMIN_CHAT_ID;
    for (const ev of events) {
      const text = lunchMessage(ev);
      log(`Nghỉ trưa: ${text.replace(/\n/g, " ")}`, ev.kind === "missed" ? "WARN" : "INFO");
      if (bot && chat) await sendZaloMessage(bot, chat, text).catch(() => false);
    }
  }
  return lunchNow(state, now);
}
