/**
 * What happens on Cartrack once the office phone has read in Grab how an order ended
 * (grab_phone_report, 20261229180000_grab_phone_follow.sql). The user's rule, 2026-12-29:
 *   delivered → the job is completed, the same handoff as "Gửi xe công nghệ";
 *   cancelled → if the job still needs doing, Grab is booked again. A job somebody completed
 *   when the courier took the samples is not booked again, but a person must look for them.
 * Rides the engine's cron ping (never a schedule of its own): one small Supabase read,
 * and Cartrack only when there is something to settle.
 *
 * Both steps are safe to repeat: a completed job is left alone, and grab_requests_rebook_of
 * lets a cancelled order be copied once. So a step is done first and ticked off after.
 */
import { logAdminAction } from "./admin-action";
import type { GrabRequest } from "./grab-request";
import { sbInsertOne, sbPatch, sbSelect, supabaseConfigured } from "./supabase-rest";
import { check3plHandoff, complete3plHandoff, handoffItems } from "./three-pl-handoff";

/** Orders bought for one delivery before a person has to look: each rebooking is money. */
export const MAX_ATTEMPTS = 3;
/** A step that keeps failing is tried this long, then left with its note. */
const RETRY_MS = 2 * 60 * 60_000;

export interface SettleDeps {
  check: typeof check3plHandoff;
  complete: typeof complete3plHandoff;
  insert: (row: Record<string, unknown>) => Promise<{ id: number }>;
}
/** todo null = finished, "look" = a person must, undefined = keep it and try again. */
export interface Settled { todo?: null | "look"; note: string }

const REBOOK_FIELDS = ["created_by", "job_id", "note",
  "pickup_name", "pickup_address", "pickup_contact", "pickup_phone", "pickup_lat", "pickup_lng",
  "dropoff_name", "dropoff_address", "dropoff_contact", "dropoff_phone", "dropoff_lat", "dropoff_lng"] as const;

export async function settleOne(r: GrabRequest, deps: SettleDeps, now = new Date()): Promise<Settled> {
  const jobId = r.job_id;
  if (jobId == null) return { todo: "look", note: "Không gắn với job nào." };
  if (r.job_todo === "rebook" && r.attempt >= MAX_ATTEMPTS) return { todo: "look", note: `Grab đã hủy ${r.attempt} lần, không tự đặt nữa. Cần người xử lý job ${jobId}.` };

  const job = await deps.check(jobId, "prod");
  if (!job.ok) {
    if (job.status >= 500) return { note: `Chưa đọc được job trên Cartrack, sẽ thử lại (${job.error}).` };
    if (r.job_todo === "rebook" && job.done) return { todo: "look", note: "Grab đã hủy nhưng job đã hoàn thành: cần kiểm tra mẫu." };
    if (r.job_todo === "rebook") return { todo: null, note: `Không đặt lại: ${job.error}` };
    return job.done ? { todo: null, note: "Job đã hoàn thành trên Cartrack." } : { todo: "look", note: `Grab đã giao nhưng không hoàn thành được job: ${job.error}` };
  }

  if (r.job_todo === "complete") {
    const done = await deps.complete(job, handoffItems(job, "Grab", r.order_code ?? ""), "prod");
    return done.ok ? { todo: null, note: "Đã hoàn thành job trên Cartrack." } : { note: `Chưa hoàn thành được job trên Cartrack, sẽ thử lại (${done.error}).` };
  }
  try {
    const made = await deps.insert({
      ...Object.fromEntries(REBOOK_FIELDS.map((k) => [k, r[k]])),
      attempt: r.attempt + 1, rebook_of: r.id, queued_at: now.toISOString(),
    });
    return { todo: null, note: `Đã đưa vào đặt lại: yêu cầu #${made.id}.` };
  } catch (e) {
    if (/grab_requests_rebook_of/.test(String(e))) return { todo: null, note: "Đã đưa vào đặt lại." };
    if (/grab_requests_one_per_job/.test(String(e))) return { todo: null, note: "Không đặt lại: job này đã có yêu cầu Grab khác." };
    throw e;
  }
}

export async function settleGrabRequests(now = new Date()): Promise<void> {
  if (!supabaseConfigured()) return;
  const since = encodeURIComponent(new Date(now.getTime() - RETRY_MS).toISOString());
  // Only while the row still says what the phone wrote: an admin may have moved it since.
  const rows = await sbSelect<GrabRequest>("grab_requests",
    `select=*&or=(and(job_todo.eq.complete,status.eq.done),and(job_todo.eq.rebook,status.eq.cancelled))&updated_at=gt.${since}&order=id.asc&limit=5`);
  for (const r of rows) {
    const s = await settleOne(r, { check: check3plHandoff, complete: complete3plHandoff, insert: (row) => sbInsertOne("grab_requests", row) })
      .catch((e): Settled => ({ note: `Lỗi, sẽ thử lại: ${String(e).slice(0, 160)}` }));
    await sbPatch("grab_requests", `id=eq.${r.id}&job_todo=eq.${r.job_todo}`, { job_note: s.note, ...(s.todo !== undefined ? { job_todo: s.todo } : {}) });
    if (s.todo !== undefined) await logAdminAction({ who: "Điện thoại Grab", jobId: r.job_id ?? undefined, action: `Gửi qua Grab #${r.id}: ${s.note}` });
  }
}
