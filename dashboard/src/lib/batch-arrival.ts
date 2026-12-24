/**
 * Batches Cartrack delivered to D001 that Labcenter has not received.
 *
 * Cartrack is the start: a job whose D001 drop-off is completed carries its batch
 * codes as item tracking numbers. Labcenter is the check: if one of those codes
 * is still "created"/"transferred" (not "completed") 30 min after the drop-off,
 * the bag is physically at the lab and nobody has scanned it in.
 *
 * A Grab trip (3PL proxy driver) is different: its D001 drop-off is completed by
 * hand the moment the branch hands the bag to the courier, so that time is the
 * hand-over, not the arrival. Its clock is the ETA instead — hand-over + the
 * per-km rule (`targetMinsFor`) on the straight line from the pickup to D001, both
 * read off the same timeline — and it is listed only 1 hour after that
 * (`GRAB_GRACE_MS`, user 2026-12-12). No extra call: coordinates are on the stops.
 *
 * Cost: rides the assign cycle's own timeline (no Cartrack call), two small
 * Labcenter list calls every CHECK_EVERY_MS, and a Redis write only when the list
 * changes. The open list is ~20 rows over two weeks (measured 2026-11-11), so it
 * is never per-code lookups.
 *
 * Today's timeline only covers today, so a row Cartrack confirmed is carried
 * forward until Labcenter completes it — an evening delivery must not vanish at
 * midnight. A batch with no Cartrack D001 drop-off is never listed.
 *
 * "Đã xử lý" on the dashboard sets `resolved` on the row instead of deleting it: the
 * next check would list a deleted row again while Labcenter still has the batch open.
 * The mark is carried forward like the delivery and leaves with the row, once Labcenter
 * receives the batch. The status poll hides marked rows (`getStatusBundle`).
 */
import { haversineKm } from "./distance";
import { receptionistFetch } from "./labcenter";
import { proxyKind } from "./proxy-drivers";
import { getBatchArrivals, setCycleSnapshot } from "./smart-log-kv";
import { targetMinsFor } from "./tat";
import { parseVnTimestamp, vnTimestamp } from "./time";
import { isD001 } from "./unmapped-row";
import type { Job } from "./types";

export const GRACE_MS = 30 * 60_000;
/** A Grab trip waits this long past its ETA before it is listed. */
export const GRAB_GRACE_MS = 60 * 60_000;
const CHECK_EVERY_MS = 10 * 60_000;
const LOOKBACK_MS = 14 * 24 * 60 * 60_000;
const BATCH_RE = /^B\d{15}$/;

export interface LisBatch {
  batch_code: string;
  status?: string;
  source_location?: string;
  destination_location?: string;
  total_sample?: number;
  transferred_at?: string | null;
}

export interface StuckBatch {
  code: string;
  /** "D038" — the branch that made the batch. */
  branch: string;
  /** Labcenter status right now: "created" or "transferred". */
  status: string;
  samples: number | null;
  /** Cartrack D001 drop-off completion, VN "YYYY-MM-DD HH:MM:SS". */
  delivered_at: string;
  /** Labcenter transfer time, ISO UTC. */
  transferred_at: string | null;
  job_id: number | null;
  driver: string | null;
  /** Grab trips only: when the courier should reach D001, VN "YYYY-MM-DD HH:MM:SS".
   *  delivered_at is then the hand-over to the courier. */
  eta_at?: string;
  /** An admin pressed "Đã xử lý": hidden from the dashboard. */
  resolved?: { by: string; at: string };
}

type Delivery = Pick<StuckBatch, "delivered_at" | "job_id" | "driver" | "eta_at">;

/** Hand-over + the per-km rule on the straight line pickup → D001; the hand-over
 *  itself when either end has no coordinates. */
function grabEta(j: Job, handover: string): string {
  const p = (j.stops ?? []).find((s) => s.stop_type_id === 1);
  const d = (j.stops ?? []).find((s) => s.stop_type_id !== 1 && !!s.customer_id && isD001(s.customer_id));
  const km = p?.latitude != null && p.longitude != null && d?.latitude != null && d.longitude != null
    ? haversineKm(p.latitude, p.longitude, d.latitude, d.longitude) : null;
  const mins = targetMinsFor(km) ?? 0;
  return vnTimestamp(new Date(parseVnTimestamp(handover).getTime() + mins * 60_000));
}

/** The moment a batch starts counting as missing. */
function alarmAt(d: Delivery): number {
  return d.eta_at ? parseVnTimestamp(d.eta_at).getTime() + GRAB_GRACE_MS : parseVnTimestamp(d.delivered_at).getTime() + GRACE_MS;
}

/** Every batch code whose job completed a drop-off at D001, with when. */
export function deliveriesAtD001(jobs: Job[]): Map<string, Delivery> {
  const out = new Map<string, Delivery>();
  for (const j of jobs) {
    const stop = (j.stops ?? []).find((s) => s.stop_type_id !== 1 && !!s.customer_id && isD001(s.customer_id) && !!s.activity_completed_ts);
    if (!stop) continue;
    for (const code of j.item_tracking_numbers ?? []) {
      if (!BATCH_RE.test(code)) continue;
      const prev = out.get(code);
      if (!prev || stop.activity_completed_ts! < prev.delivered_at!) {
        const grab = proxyKind(j.driver?.first_name, j.delivery_driver_id) === "3pl";
        out.set(code, {
          delivered_at: stop.activity_completed_ts!, job_id: j.job_id, driver: j.driver?.first_name || null,
          ...(grab ? { eta_at: grabEta(j, stop.activity_completed_ts!) } : {}),
        });
      }
    }
  }
  return out;
}

export function findStuckBatches(jobs: Job[], open: LisBatch[], previous: StuckBatch[], now: number): StuckBatch[] {
  const delivered = deliveriesAtD001(jobs);
  const carried = new Map(previous.map((p) => [p.code, p]));
  const rows: StuckBatch[] = [];
  for (const b of open) {
    if (b.destination_location !== "001" || !BATCH_RE.test(b.batch_code)) continue;
    if (b.status !== "created" && b.status !== "transferred") continue;
    const prev = carried.get(b.batch_code);
    const d: Delivery | undefined = delivered.get(b.batch_code) ?? prev;
    if (!d || now < alarmAt(d)) continue;
    rows.push({
      code: b.batch_code, branch: `D${b.source_location ?? b.batch_code.slice(1, 4)}`, status: b.status,
      samples: b.total_sample ?? null, delivered_at: d.delivered_at,
      transferred_at: b.transferred_at ?? null, job_id: d.job_id, driver: d.driver,
      ...(d.eta_at ? { eta_at: d.eta_at } : {}),
      ...(prev?.resolved ? { resolved: prev.resolved } : {}),
    });
  }
  return rows.sort((a, b) => a.delivered_at.localeCompare(b.delivered_at));
}

/** Not-yet-received batches over the lookback window; null when Labcenter did not answer. */
async function openLisBatches(now: number): Promise<LisBatch[] | null> {
  const lists = await Promise.all(["created", "transferred"].map(async (status) => {
    const rows: LisBatch[] = [];
    for (let page = 1; page <= 10; page++) {
      const p = new URLSearchParams({ batch_code: "", status, created_at_from: new Date(now - LOOKBACK_MS).toISOString(),
        created_at_to: new Date(now).toISOString(), page: String(page), per_page: "100", order_direction: "desc" });
      const res = await receptionistFetch(`https://api.labcenter.vn/spc-lis/api/v1/batch?${p}`, { signal: AbortSignal.timeout(8000) });
      if (!res?.ok) return null;
      const data = (await res.json().catch(() => null))?.data;
      if (!Array.isArray(data)) return null;
      rows.push(...data);
      // ponytail: Labcenter's pagination.lastPage reads 1 even with more pages, so length decides.
      if (data.length < 100) break;
    }
    return rows;
  }));
  return lists.every(Boolean) ? lists.flat() as LisBatch[] : null;
}

let lastRun = 0;

/** Called by the assign cycle with today's timeline. In-process gate, so a quiet run costs no Redis. */
export async function maybeCheckBatchArrivals(jobs: Job[], now = Date.now()): Promise<void> {
  if (now - lastRun < CHECK_EVERY_MS) return;
  lastRun = now;
  try {
    const open = await openLisBatches(now);
    if (!open) { console.error("[batch-arrival] Labcenter batch list unavailable"); return; }
    // Compared against what Redis holds, not this instance's last answer: several
    // instances run the cycle, and one that last saw [] would never clear a row
    // another instance wrote (B043261116050549 stayed listed after Labcenter completed it).
    const stored = await getBatchArrivals();
    const rows = findStuckBatches(jobs, open, stored, now);
    if (JSON.stringify(rows) !== JSON.stringify(stored)) await setCycleSnapshot({ batchArrivals: rows });
  } catch (e) {
    console.error("[batch-arrival]", e);
  }
}
