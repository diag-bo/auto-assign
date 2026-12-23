import { appendAdminLog } from "./action-log";
import { pushRunLog } from "./smart-log-kv";
import { vnTimestamp } from "./time";

/**
 * Record what a signed-in admin did: a run-log line for today, a master_action_logs
 * row for later. Call it from after(). It never throws, because the action itself has
 * already happened.
 */
export async function logAdminAction(a: { who: string; jobId?: number; action: string; route?: string }): Promise<void> {
  const ts = vnTimestamp();
  const who = a.who.slice(0, 60) || "?";
  const msg = `${a.jobId ? `Job ${a.jobId} - ` : ""}${a.action} (bởi ${who})${a.route ? ` | ${a.route}` : ""}`;
  const [, kept] = await Promise.allSettled([
    pushRunLog([{ ts, level: "OK", msg }]),
    appendAdminLog([ts, who, null, a.jobId ?? null, a.action, a.route ?? null]),
  ]);
  if (kept.status === "rejected") console.error("[admin-action] history row failed:", kept.reason);
}
