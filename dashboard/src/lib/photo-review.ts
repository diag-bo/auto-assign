/**
 * What /picture reviews, and what it can say about it.
 *
 * The deck is PHOTO todos only (todo_type_id 2). The e-Sign todo also carries an
 * image — the signature — and putting it in the deck would pad every job with a
 * picture nobody is auditing, and count toward the "seen everything" gate.
 *
 * The typed NOTE (todo_type_id 5, "2tui") is pulled out beside them because one of
 * the three fail reasons is "quantity does not match the note": without the note on
 * screen the reviewer is being asked to compare against something they cannot see.
 *
 * Pure functions, no React — so the rule that decides what a verdict is ABOUT can be
 * pinned by scripts/photo-review.test.mts instead of only existing inside a component.
 */
import { isChamCong } from "./job-filters";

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

export interface ReviewImage { image_id: number; image_url: string; is_deleted?: boolean }
export interface ReviewTodo {
  todo_type_id: number;
  description?: string | null;
  note?: string | null;
  images?: ReviewImage[];
}
export interface ReviewStop { customer_name?: string; todos?: ReviewTodo[] }
export interface ReviewJob { stops?: ReviewStop[] }

export interface Shot { id: number; url: string; where: string; caption: string }

/** Every reviewable photo on the job, in stop order (pickup first, then dropoff). */
export function pickPhotos(job: ReviewJob | null | undefined): Shot[] {
  const out: Shot[] = [];
  for (const s of job?.stops ?? []) {
    for (const t of s.todos ?? []) {
      if (t.todo_type_id !== 2) continue;
      for (const img of t.images ?? []) {
        if (img.is_deleted) continue;
        out.push({
          id: img.image_id,
          url: img.image_url,
          where: s.customer_name ?? "",
          caption: (t.description ?? "").trim(),
        });
      }
    }
  }
  return out;
}

/** The driver's typed notes, one per stop that has one. */
export function pickNotes(job: ReviewJob | null | undefined): { where: string; note: string }[] {
  const out: { where: string; note: string }[] = [];
  for (const s of job?.stops ?? []) {
    for (const t of s.todos ?? []) {
      const note = (t.note ?? "").trim();
      if (t.todo_type_id === 5 && note) out.push({ where: s.customer_name ?? "", note });
    }
  }
  return out;
}

/** One line of the review queue. Built from the stored day (lib/day-snapshot.ts), which
 *  carries no todos — whether a job has photos is only known once its detail is open. */
export interface QueueItem {
  job_id: number;
  reference_number: string | null;
  completed_ts: string | null;
  driver: string | null;
  pickup: string;
  dropoff: string;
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
 * driver (never really driven). `isProxy` is passed in so this stays pure.
 */
export function reviewQueue(
  jobs: QueueJob[],
  reviewed: ReadonlySet<number>,
  isProxy: (driverId: string) => boolean = () => false,
): QueueItem[] {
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
