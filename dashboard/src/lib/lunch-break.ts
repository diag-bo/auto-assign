/**
 * Lunch breaks for the D001 midday pool, decided by the engine (supervisor, 2026-12-03).
 *
 * Why: jobs piled up while drivers ate — and in every case looked at, the waiting
 * job was already assigned to the driver who was eating. So a driver is CALLED
 * first (no new smart jobs from then on), eats once their route is empty, and is
 * back in the ranking 60 minutes later.
 *
 * Rules (all here, in lunchStep) — "2 at a time" (supervisor, 2026-12-04; it replaced
 * a 30-min staggering rule that made the driver's message impossible to word):
 * - Mon–Sat. Calls from 11:30; nobody starts before 12:00 or after 14:30.
 * - At most 2 of the pool out (called or eating). When one comes back, the next in
 *   line is called. A called driver eats the moment their route is empty.
 * - Queue = LUNCH_POOL order (shift start), but a driver with 2+ open jobs is
 *   passed over for one who is nearly free, and a driver whose last possible
 *   start is within 30 min goes first.
 * - Tân has his own slot (ownSlot): not in the D001 pool over lunch, so outside the
 *   cap; called once a lunch could start right then (after his 12:10 run).
 * - A lunch never meets a Lịch cố định pickup of that driver: from 15 min before
 *   the lunch to 15 min after it ends must be clear (Tân's 12:10 Victoria run,
 *   Nam's 15:00 HQ run).
 * - Called for 30 min and still holding jobs → the engine's own smart picks not
 *   yet collected move to other drivers (the smart re-check does the move).
 * - No fitting start left → "missed", reported to the admin group.
 *
 * For now the ADMIN Zalo group gets ONE message per lunch, worded so the supervisor
 * can forward it to the driver: ~10 min before the called driver's last trip should
 * end, naming it ("💤 Anh Hà đi xong chuyến MEDFIT → D001 rồi nghỉ trưa nhé!"). The
 * estimate needs every open job collected: the ride from the last stop they
 * completed, at the engine's straight-line 3 min/km. A driver with nothing on hand,
 * or whose trip ended before the estimate fired, gets the start instead ("💤 Anh Hà
 * nghỉ trưa 12:35–13:35 nhé!"). Plus a ⚠️ when someone gets no lunch. Being called
 * and coming back are in the run log only. Nothing goes in the Cartrack route.
 * Off switch: LUNCH_BREAK=off. Prod only (a UAT cycle must not post to the real group).
 * `scripts/lunch-break.test.mts`.
 */
import { sharedRedis } from "./redis";
import { sendZaloMessage } from "./zalo";
import { openJobs } from "./smart-rank";
import { isChamCong } from "./job-filters";
import { isDriverOnLeave, type LeaveEntry } from "./leave-config";
import { masterScheduleRows } from "./master-schedule";
import { vnWeekdayIndex } from "./schedule-job";
import { timeToMins, parseVnTimestamp, vnMinutesSinceMidnight } from "./time";
import { haversineKm } from "./distance";
import { placeLabel } from "./place-label";
import type { TimelineRoute, TimelineStop } from "./types";

/** In queue order: earliest shift start first. `ownSlot`: outside the 2-out cap. */
export const LUNCH_POOL: { id: string; name: string; ownSlot?: true }[] = [
  { id: "a01fefe6-3653-11ed-8128-506b8dbc8dfb", name: "Lý Chánh Hùng" },     // 06:30
  { id: "d389bf9c-9c2f-11f1-9378-fa163ee8d8ac", name: "Trần Đông Hà" },      // 07:00
  { id: "61a566c6-a100-11f1-9378-fa163ee8d8ac", name: "Lý Anh Nam" },        // 07:30
  { id: "b33bbb10-6e25-11f1-9378-fa163ee8d8ac", name: "Nguyễn Hoàng Vũ" },   // 08:30
  { id: "a1b35a06-d676-11f1-9378-fa163ee8d8ac", name: "Nguyễn Đình Tân", ownSlot: true }, // joins the D001 pool at 13:45
];

export const CALL_FROM = 11 * 60 + 30;
export const START_FROM = 12 * 60;
export const LATEST_START = 14 * 60 + 30;
export const LUNCH_MIN = 60;
export const DRAIN_MIN = 30;
export const MAX_OUT = 2;
export const SCHEDULE_BUFFER_MIN = 15;
/** The heads-up goes this long before the last trip should end. */
export const HEADS_UP_MIN = 10;
/** Minutes a straight-line km takes — the engine's own fallback figure. */
const STRAIGHT_KM_TO_MIN = 3;
/** "Nearly free": a driver with more open jobs than this is passed over in the queue. */
const LOADED_AT = 2;

export interface LunchEntry {
  phase: "called" | "eating" | "done" | "missed";
  calledAt: number;
  startAt?: number;
  /** The "finish this trip, then eat" message went out: no start message after it. */
  warned?: true;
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
  /** When the last open job should be delivered; null = not every one collected yet. */
  finishAt?: number | null;
}

export type LunchEvent =
  | { kind: "called" | "soon" | "started" | "ended"; id: string; at: number }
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

  for (const [id, e] of Object.entries(state)) {
    if (e.phase === "eating" && now >= e.startAt! + LUNCH_MIN) {
      e.phase = "done";
      events.push({ kind: "ended", id, at: e.startAt! + LUNCH_MIN });
    }
  }

  // Own-slot drivers are called once a lunch could start right now.
  for (const d of drivers) {
    if (own(d.id) && !state[d.id] && d.working && fitsAt(d, now)) {
      state[d.id] = { phase: "called", calledAt: now };
      events.push({ kind: "called", id: d.id, at: now });
    }
  }

  // Everyone else: up to 2 out; a free seat goes to the next in line.
  if (now >= CALL_FROM && now <= LATEST_START) {
    const out = () => Object.entries(state).filter(([id, e]) => !own(id) && (e.phase === "called" || e.phase === "eating")).length;
    while (out() < MAX_OUT) {
      const waiting = drivers
        .filter((d) => !state[d.id] && d.working && !own(d.id) && LUNCH_POOL.some((p) => p.id === d.id))
        .map((d) => ({ d, last: lastStart(d, now), rank: LUNCH_POOL.findIndex((p) => p.id === d.id) }))
        .filter((x) => x.last != null);
      const urgent = waiting.filter((x) => x.last! - now <= 30).sort((a, b) => a.last! - b.last!);
      const inLine = [...waiting].sort((a, b) => a.rank - b.rank);
      const pick = urgent[0] ?? inLine.find((x) => x.d.open < LOADED_AT) ?? inLine[0];
      if (!pick) break;
      state[pick.d.id] = { phase: "called", calledAt: now };
      events.push({ kind: "called", id: pick.d.id, at: now });
    }
  }

  // Called drivers: eat once free, or get the heads-up, or miss out. After the
  // calls above, so a seat freed this cycle is taken and eaten in the same cycle.
  for (const [id, e] of Object.entries(state)) {
    if (e.phase !== "called") continue;
    const d = byId.get(id);
    if (d && d.working && d.open === 0 && fitsAt(d, now)) {
      e.phase = "eating";
      e.startAt = now;
      events.push({ kind: "started", id, at: now });
    } else if (d && d.open > 0 && !e.warned && d.finishAt != null && d.finishAt >= START_FROM
      && now >= d.finishAt - HEADS_UP_MIN && fitsAt(d, Math.max(now, d.finishAt))) {
      e.warned = true;
      events.push({ kind: "soon", id, at: now });
    } else if (!d || lastStart(d, now) == null) {
      e.phase = "missed";
      events.push({
        kind: "missed", id, at: now,
        why: d && d.open > 0 ? "vẫn còn việc đến hết giờ nghỉ" : "không còn khung giờ trống quanh lịch cố định",
      });
    }
  }

  // After the last start, whoever worked and was never called missed it.
  if (now > LATEST_START) {
    for (const d of drivers) {
      if (!state[d.id] && d.working) {
        state[d.id] = { phase: "missed", calledAt: now };
        events.push({ kind: "missed", id: d.id, at: now, why: `chưa đến lượt trước ${hhmm(LATEST_START)}` });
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

function hhmm(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/** "Anh Hà": the given name, the way the team addresses each other. */
const anh = (id: string) => `Anh ${(LUNCH_POOL.find((p) => p.id === id)?.name ?? id).split(" ").pop()}`;

/** "soon" and "started" are worded for the driver (the supervisor forwards them as
 *  they stand); the rest are for the run log and the supervisor. `trips` = the
 *  driver's open trips ("Phòng Khám MEDFIT → D001"). */
export function lunchMessage(ev: LunchEvent, trips: string[] = []): string {
  switch (ev.kind) {
    case "called":
      return `${anh(ev.id)}: ngừng nhận chuyến mới từ ${hhmm(ev.at)}, xong chuyến thì nghỉ trưa`;
    case "soon":
      return `💤 ${anh(ev.id)} đi xong chuyến ${trips.join(", ")} rồi nghỉ trưa nhé!`;
    case "started":
      return `💤 ${anh(ev.id)} nghỉ trưa ${hhmm(ev.at)}–${hhmm(ev.at + LUNCH_MIN)} nhé!`;
    case "ended":
      return `${anh(ev.id)} hết giờ nghỉ trưa (${hhmm(ev.at)}), nhận chuyến lại bình thường`;
    case "missed":
      return `⚠️ ${anh(ev.id)} chưa nghỉ trưa được hôm nay: ${ev.why}.`;
  }
}

/** Which events reach the admin Zalo group: one message per lunch, plus the alert. */
export function sendsToZalo(ev: LunchEvent, entry: LunchEntry | undefined): boolean {
  if (ev.kind === "soon" || ev.kind === "missed") return true;
  return ev.kind === "started" && !entry?.warned;
}

/** "Phòng Khám MEDFIT → D001": first pickup to last drop-off, as staff name places. */
export function tripLabel(stops: TimelineStop[]): string {
  const from = stops.find((s) => s.stopTypeId === 1) ?? stops[0];
  const to = [...stops].reverse().find((s) => s.stopTypeId !== 1);
  return to ? `${placeLabel(from.customerName)} → ${placeLabel(to.customerName)}` : placeLabel(from.customerName);
}

/** When the last open job should be delivered: from the last stop completed, the
 *  longest straight-line ride to an open drop-off. Null until every one is collected. */
export function finishEstimate(open: TimelineStop[][], all: TimelineStop[]): number | null {
  if (open.length === 0) return null;
  if (open.some((js) => (js.find((s) => s.stopTypeId === 1) ?? js[0]).stopStatusId !== 4)) return null;
  const last = all.filter((s) => s.activityCompletedTs)
    .sort((a, b) => parseVnTimestamp(b.activityCompletedTs).getTime() - parseVnTimestamp(a.activityCompletedTs).getTime())[0];
  if (!last) return null;
  const ride = Math.max(...open.map((js) => {
    const to = [...js].reverse().find((s) => s.stopTypeId !== 1 && s.stopStatusId !== 4 && s.stopStatusId !== 5);
    return to ? haversineKm(last.latitude, last.longitude, to.latitude, to.longitude) * STRAIGHT_KM_TO_MIN : 0;
  }));
  return Math.round(vnMinutesSinceMidnight(parseVnTimestamp(last.activityCompletedTs)) + ride);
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
  const trips = new Map<string, string[]>();
  const drivers: LunchDriverNow[] = LUNCH_POOL.map(({ id }) => {
    const stops = stopsById.get(id) ?? [];
    const open = openJobs(stops, now);
    trips.set(id, open.map(tripLabel));
    return {
      id,
      working: stops.length > 0 && !isDriverOnLeave(id, leaveEntries).onLeave,
      open: open.length,
      scheduleMins: schedule.get(id) ?? [],
      finishAt: finishEstimate(open, stops),
    };
  });

  const { state, events } = lunchStep(prev, drivers, now);
  if (events.length > 0) {
    await redis.set(key, state, { ex: 2 * 86_400 });
    const bot = process.env.ZALO_ADMIN_BOT_TOKEN;
    const chat = process.env.ZALO_ADMIN_CHAT_ID;
    for (const ev of events) {
      const text = lunchMessage(ev, trips.get(ev.id));
      log(`Nghỉ trưa: ${text}`, ev.kind === "missed" ? "WARN" : "INFO");
      if (bot && chat && sendsToZalo(ev, state[ev.id])) await sendZaloMessage(bot, chat, text).catch(() => false);
    }
  }
  return lunchNow(state, now);
}
