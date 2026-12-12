/**
 * What /picture reviews, and what it can say about it.
 *
 * The photos are the SAME ones the /qr pages already show: the trip-notes hash
 * (lib/trip-notes.ts, `stopnotes:<env>:<date>`) keeps every trip's photo links and the
 * driver's typed notes, frozen once the trip is finished, because each branch's feed
 * asks for them. So the queue carries each job's photos and grading a job costs no
 * call at all; only a job no branch has opened is asked of Cartrack, in batches of 50,
 * and written back to that same hash for /qr to reuse.
 *
 * The typed NOTE (todo 5) is shown beside the photos because one of the three fail
 * reasons is "quantity does not match the note".
 *
 * Pure functions, no React, pinned by scripts/photo-review.test.mts.
 */
import { isChamCong } from "./job-filters";
import type { NoteMap } from "./stop-notes";

/** Fail reasons. The CODE is what is stored and counted; the label is display only, so
 *  rewording one never rewrites history. Adding a code here also needs the CHECK
 *  constraint in supabase/migrations/20260920090000_photo_reviews.sql widened — Postgres
 *  refusing an unknown code is the intended second line of defence. */
export const FAIL_REASONS = [
  { code: "blurry", label: "Ảnh mờ" },
  { code: "qty_mismatch", label: "Số lượng không khớp ghi chú" },
  { code: "qty_unclear", label: "Không thấy rõ số lượng" },
] as const;

export const FAIL_REASON_CODES: readonly string[] = FAIL_REASONS.map((r) => r.code);

export interface Shot { url: string; where: string }

/** One line of the review queue. Built from the stored day (lib/day-snapshot.ts), which
 *  carries no todos — whether a job has photos is only known once its detail is open. */
export interface QueueItem {
  job_id: number;
  reference_number: string | null;
  completed_ts: string | null;
  driver: string | null;
  pickup: string;
  dropoff: string;
  /** Every photo link, pickup's first (StopNotes.imgs). */
  photos: string[];
  /** Which of them were taken at the drop-off (StopNotes.dimgs). */
  dropoff_photos: string[];
  /** The driver's typed notes at pickup / drop-off. */
  note_p: string | null;
  note_d: string | null;
}

export interface QueueJob {
  job_id: number;
  reference_number: string | null;
  job_status_id?: number;
  labels?: unknown;
  delivery_driver_id?: string | null;
  driver?: { last_name?: string | null } | null;
  stops?: { stop_type_id?: number; customer_name?: string | null; activity_completed_ts?: string | null }[];
}

/** The job's finishing time = the last stop it completed. The queue is ordered on this,
 *  not on scheduled_delivery_ts: the reviewer wants what the drivers just shot, and a
 *  job scheduled at 08:00 can finish after one scheduled at 11:00. */
export function completedTs(j: QueueJob): string | null {
  const times = (j.stops ?? [])
    .map((s) => s.activity_completed_ts)
    .filter((t): t is string => !!t)
    .sort();
  return times.length ? times[times.length - 1] : null;
}

/**
 * The day's COMPLETED jobs, newest finish first, minus the ones already reviewed.
 * Left out: chấm công tasks (a check-in, not a delivery) and jobs still on a proxy
 * driver (never really driven). Photos are attached later by `withPhotos`.
 */
export type QueueBase = Omit<QueueItem, "photos" | "dropoff_photos" | "note_p" | "note_d">;
export function reviewQueue(
  jobs: QueueJob[],
  reviewed: ReadonlySet<number>,
  isProxy: (driverId: string) => boolean = () => false,
): QueueBase[] {
  return jobs
    .filter((j) => j.job_status_id === 5
      && !reviewed.has(Number(j.job_id))
      && !isChamCong(j)
      && !(j.delivery_driver_id && isProxy(j.delivery_driver_id)))
    .map((j) => ({
      job_id: j.job_id,
      reference_number: j.reference_number ?? null,
      completed_ts: completedTs(j),
      driver: j.driver?.last_name ?? null,
      pickup: (j.stops ?? []).find((s) => s.stop_type_id === 1)?.customer_name ?? "",
      dropoff: (j.stops ?? []).find((s) => s.stop_type_id !== 1)?.customer_name ?? "",
    }))
    .sort((a, b) => (b.completed_ts ?? "").localeCompare(a.completed_ts ?? ""));
}

/** Attach each job's saved photos and notes; a job with no photo is dropped — there is
 *  nothing to grade, and leaving it out costs nothing. */
export function withPhotos(queue: QueueBase[], notes: NoteMap): QueueItem[] {
  const out: QueueItem[] = [];
  for (const q of queue) {
    const n = notes[q.job_id];
    if (!n?.imgs?.length) continue;
    out.push({ ...q, photos: n.imgs, dropoff_photos: n.dimgs ?? [], note_p: n.p ?? null, note_d: n.d ?? null });
  }
  return out;
}

/** The deck for one job: each photo with the stop it was taken at. */
export function shotsOf(item: Pick<QueueItem, "photos" | "dropoff_photos" | "pickup" | "dropoff">): Shot[] {
  const atDrop = new Set(item.dropoff_photos);
  return item.photos.map((url) => ({ url, where: atDrop.has(url) ? item.dropoff : item.pickup }));
}
