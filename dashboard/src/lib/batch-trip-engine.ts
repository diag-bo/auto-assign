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
 */
import { NextRequest } from "next/server";
import type { Job } from "./types";
import { receptionistFetch } from "./labcenter";
import { PSC_CLOSING, PSC_ROUTES } from "./psc-routes-data";
import { BATCH_TRIP_PSCS, batchTripDecision, routeFor, type LisBatchRow, type RouteRef } from "./batch-trips";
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

/** Called by the assign cycle with every job of today it holds (unassigned, assigned, done). */
export async function maybeBookBatchTrips(jobs: Job[], now = new Date()): Promise<void> {
  const minute = vnMinutesSinceMidnight(now);
  const pscs = [...BATCH_TRIP_PSCS].filter((code) => {
    const until = BOOK_UNTIL[code];
    if (until) { const [h, m] = until.split(":").map(Number); return minute >= OPEN_MIN && minute < h * 60 + m; }
    const close = PSC_CLOSING[code]?.close;
    const [h, m] = (close ?? "23:59").split(":").map(Number);
    return minute >= OPEN_MIN && minute < h * 60 + m - CLOSE_LEAD_MIN;
  });
  if (!pscs.length) return;
  try {
    const batches = await todaysBatches(pscs.map((c) => c.slice(1)), vnDate(now));
    if (!batches) { console.error("[batch-trip] Labcenter batch list unavailable"); return; }
    for (const code of pscs) {
      const route = routeFor(code.slice(1), PSC_ROUTES);
      if (typeof route === "string") continue;
      const key = `${route.pickup}|${route.dropoff}`;
      if (now.getTime() - (lastTry.get(key) ?? 0) < RETRY_MS) continue;
      const own = batches.filter((b) => b.batch_code?.startsWith(`B${code.slice(1)}`));
      const d = batchTripDecision(route, own, jobs);
      if (!d.book) continue;
      lastTry.set(key, now.getTime());
      await book(code, route, d.pending);
    }
  } catch (e) {
    console.error("[batch-trip]", e);
  }
}

async function book(code: string, route: RouteRef, pending: string[]): Promise<void> {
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
    ? `BATCH ${code}: đặt chuyến ${data.reference ?? data.job_id} (${what})`
    : data.code === "batch_trip_psc"
      ? `BATCH ${code}: bị từ chối — thiếu CRON_SECRET (${what})`
      : res.status === 409
      ? `BATCH ${code}: đã có chuyến ${data.job_id ?? ""} đang chờ lấy — batch đi chung (${what})`
      : `BATCH ${code}: không đặt được chuyến — ${data.error ?? data.message ?? `HTTP ${res.status}`} (${what})`;
  await pushRunLog([{ ts: vnTimestamp(), level: res.ok ? "OK" : res.status === 409 && data.code !== "batch_trip_psc" ? "INFO" : "ERROR", msg }]).catch(() => {});
}
