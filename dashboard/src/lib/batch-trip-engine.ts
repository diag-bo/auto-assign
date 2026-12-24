/**
 * The engine books PSC trips from Labcenter batches, for the PSCs in BATCH_TRIP_PSCS
 * (pilot D015, user 2026-12-16). Those PSCs no longer tap "Đề Nghị Giao Mẫu": a batch
 * they make in Labcenter is the request.
 *
 * Each assign cycle, inside the PSC's hours: ONE Labcenter call (today's batches of the
 * pilot PSCs only), then a decision per route off the jobs the cycle already holds — no
 * Cartrack read of its own. A booking goes through the /api/psc-assign handler itself,
 * called in-process (no extra function invocation, no self-call hop), so it gets the
 * exact same duplicate guard, driver choice and run-log line as a tap did.
 *
 * A route needs a trip when it has a PENDING batch — not cancelled or completed, not
 * scanned onto a trip whose pickup is done, and made AFTER the route's last pickup (a
 * batch older than the last pickup but never scanned was almost surely taken; booking
 * for it would send a driver for nothing) — and no trip of its own is still waiting for
 * its pickup (that trip takes the new batch, the one-trip-per-route rule of the page).
 *
 * Faster since 2026-12-23 (user: "every time there is a match, do the assign step"):
 *  - a trip booked without a driver (a smart pool of 2+, D015 06:30–14:45) is handed to
 *    the SAME cycle's assign loop (takeUndrivenTrips), not left for the next ping. It goes
 *    through every normal gate; nothing here picks a driver.
 *  - the cron ping keeps looking at Labcenter after its cycle, at LOOKS_MS from its start
 *    (moreBatchLooks), on the job lists the cycle already read. Those are up to 2 minutes
 *    old, which errs towards NOT booking; the booking handler still searches Cartrack live.
 */
import { NextRequest } from "next/server";
import type { Job } from "./types";
import { receptionistFetch } from "./labcenter";
import { PSC_CLOSING, PSC_ROUTES } from "./psc-routes-data";
import { BATCH_TRIP_PSCS, batchTripDecision, openTripOf, routeFor, type LisBatchRow, type RouteRef } from "./batch-trips";
import { pushRunLog } from "./smart-log-kv";
import { vnDate, vnMinutesSinceMidnight, vnTimestamp } from "./time";

/** Every PSC opens at 05:30; stop booking 10 min before it closes (as psc-closing does). */
const OPEN_MIN = 5 * 60 + 30;
const CLOSE_LEAD_MIN = 10;
/** A PSC that still hands over batches after closing: book until this time instead
 *  (user, 2026-12-17: D015's B015261217114158 was made at 18:41, past the 18:50 cutoff). */
const BOOK_UNTIL: Record<string, string> = { D015: "19:30" };
/** After a booking attempt on a route, let Cartrack index the trip before asking again. */
const RETRY_MS = 5 * 60_000;
/** The later looks, counted from the start of the ping (the cycle itself is the first); one
 *  that falls while the cycle is still busy is skipped. The last leaves the time to book and
 *  run a cycle before the next ping, 180 s after this one. */
export const LOOKS_MS = [40_000, 80_000, 120_000];

async function todaysBatches(codes: string[], date: string): Promise<LisBatchRow[] | null> {
  const p = new URLSearchParams({
    batch_code: "", status: "", per_page: "100", page: "1", order_direction: "desc",
    created_at_from: new Date(`${date}T00:00:00+07:00`).toISOString(),
    created_at_to: new Date(`${date}T23:59:59.999+07:00`).toISOString(),
  });
  for (const c of codes) p.append("source_location[]", c);
  const res = await receptionistFetch(`https://api.labcenter.vn/spc-lis/api/v1/batch?${p}`, {
    headers: { Accept: "application/json", Origin: "https://labcenter.vn", Referer: "https://labcenter.vn/" },
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => null))?.data;
  return Array.isArray(data) ? data : null;
}

const lastTry = new Map<string, number>();
/** The jobs the latest cycle judged by, for the later looks. */
let lastJobs: { jobs: Job[]; at: number } | null = null;
/** Trips booked without a driver that no assign loop has seen yet. */
let undriven: number[] = [];

/** Hand the driverless trips to the assign loop, once. */
export function takeUndrivenTrips(): number[] {
  const ids = undriven;
  undriven = [];
  return ids;
}

/** Swapped out by the offline test. */
export interface BatchTripDeps {
  batches: (codes: string[], date: string) => Promise<LisBatchRow[] | null>;
  /** Books the trip; answers the job id when it still needs a driver. */
  book: (code: string, route: RouteRef, pending: string[], waitedSec: number | null) => Promise<number | null>;
}

const routeKey = (r: RouteRef) => `${r.pickup}|${r.dropoff}`;
const triedLately = (r: RouteRef, now: Date) => now.getTime() - (lastTry.get(routeKey(r)) ?? 0) < RETRY_MS;

/** The pilot PSCs inside their booking hours. */
function openPscs(now: Date): string[] {
  const minute = vnMinutesSinceMidnight(now);
  return [...BATCH_TRIP_PSCS].filter((code) => {
    const until = BOOK_UNTIL[code];
    if (until) { const [h, m] = until.split(":").map(Number); return minute >= OPEN_MIN && minute < h * 60 + m; }
    const close = PSC_CLOSING[code]?.close;
    const [h, m] = (close ?? "23:59").split(":").map(Number);
    return minute >= OPEN_MIN && minute < h * 60 + m - CLOSE_LEAD_MIN;
  });
}

/** Called by the assign cycle with every job of today it holds (unassigned, assigned, done). */
export async function maybeBookBatchTrips(jobs: Job[], now = new Date(), deps: BatchTripDeps = LIVE): Promise<void> {
  lastJobs = { jobs, at: now.getTime() };
  await look(openPscs(now), jobs, now, deps);
}

/**
 * The later looks of a cron ping. Waits only while a booking is possible at all: inside the
 * hours, and with a pilot route that has no trip waiting and was not tried just now — so a
 * ping with nothing to gain ends as early as it always did.
 *
 * Runs WITHOUT the cycle lock, so the wait can never make another ping skip its cycle.
 * `claim` (engine still on + cycle lock) is asked right before a booking; refused, the looks
 * end: a cycle that holds the lock looks for itself. `runCycle` runs one full normal cycle,
 * only when the trip came back without a driver. `release` follows every granted claim.
 */
export async function moreBatchLooks(opts: {
  startedAt: number;
  claim: () => Promise<boolean>;
  release: () => Promise<void>;
  runCycle: () => Promise<unknown>;
  deps?: BatchTripDeps;
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<void> {
  const clock = opts.clock ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (const offset of LOOKS_MS) {
    const wait = opts.startedAt + offset - clock();
    if (wait <= 0) continue;
    // This ping's own lists or newer: a cycle whose timeline read failed leaves an older ping's.
    const jobs = lastJobs && lastJobs.at >= opts.startedAt ? lastJobs.jobs : null;
    if (!jobs) return;
    const at = new Date(clock() + wait);
    const pscs = openPscs(at).filter((code) => {
      const route = routeFor(code.slice(1), PSC_ROUTES);
      return typeof route !== "string" && !openTripOf(route, jobs) && !triedLately(route, at);
    });
    if (!pscs.length) return;
    await sleep(wait);
    let held = false;
    try {
      const goOn = await look(pscs, jobs, new Date(clock()), opts.deps ?? LIVE, async () => held || (held = await opts.claim()));
      if (held && undriven.length) await opts.runCycle();
      if (!goOn) return;
    } finally {
      if (held) await opts.release();
    }
  }
}

/** One look. False when there is no point in another this ping: Labcenter did not answer,
 *  or the booking was not allowed. */
async function look(pscs: string[], jobs: Job[], now: Date, deps: BatchTripDeps, mayBook?: () => Promise<boolean>): Promise<boolean> {
  if (!pscs.length) return false;
  try {
    const batches = await deps.batches(pscs.map((c) => c.slice(1)), vnDate(now));
    if (!batches) { console.error("[batch-trip] Labcenter batch list unavailable"); return false; }
    for (const code of pscs) {
      const route = routeFor(code.slice(1), PSC_ROUTES);
      if (typeof route === "string") continue;
      if (triedLately(route, now)) continue;
      const own = batches.filter((b) => b.batch_code?.startsWith(`B${code.slice(1)}`));
      const d = batchTripDecision(route, own, jobs);
      if (!d.book) continue;
      if (mayBook && !(await mayBook())) return false;
      lastTry.set(routeKey(route), now.getTime());
      // How long the newest batch waited, for the run log: the number this is meant to cut.
      const newest = Math.max(...own.filter((b) => d.pending.includes(b.batch_code!)).map((b) => Date.parse(b.transferred_at ?? "") || 0));
      const id = await deps.book(code, route, d.pending, newest ? Math.round((now.getTime() - newest) / 1000) : null);
      if (id) undriven.push(id);
    }
    return true;
  } catch (e) {
    console.error("[batch-trip]", e);
    return false;
  }
}

async function book(code: string, route: RouteRef, pending: string[], waitedSec: number | null): Promise<number | null> {
  // The page's own handler, in-process. Imported lazily: it is a route module.
  const { POST } = await import("@/app/api/psc-assign/route");
  const full = PSC_ROUTES.find((r) => r.pickup === route.pickup && r.dropoff === route.dropoff);
  const req = new NextRequest("http://engine.internal/api/psc-assign?env=prod", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
    body: JSON.stringify({
      psc_pickup: route.psc_pickup, dropoff_location: route.dropoff_location, pickup: route.pickup, dropoff: route.dropoff,
      via_pickup_name: full?.via_pickup_name || undefined, source: "batch",
    }),
  });
  const res = await POST(req);
  const data = await res.json().catch(() => ({}));
  const what = `${pending.length} batch: ${pending.join(", ")}`;
  const msg = res.ok && data.job_id
    ? `BATCH ${code}: đặt chuyến ${data.reference ?? data.job_id} (${what})${waitedSec === null ? "" : ` · ${waitedSec}s sau khi chuyển batch`}`
    : data.code === "batch_trip_psc"
      ? `BATCH ${code}: bị từ chối — thiếu CRON_SECRET (${what})`
      : res.status === 409
      ? `BATCH ${code}: đã có chuyến ${data.job_id ?? ""} đang chờ lấy — batch đi chung (${what})`
      : `BATCH ${code}: không đặt được chuyến — ${data.error ?? data.message ?? `HTTP ${res.status}`} (${what})`;
  await pushRunLog([{ ts: vnTimestamp(), level: res.ok ? "OK" : res.status === 409 && data.code !== "batch_trip_psc" ? "INFO" : "ERROR", msg }]).catch(() => {});
  return res.ok && data.job_id && !data.driver_id ? Number(data.job_id) : null;
}

const LIVE: BatchTripDeps = { batches: todaysBatches, book };
