import { NextRequest, NextResponse } from "next/server";
import { isProxyDriver, type Env } from "@/lib/cartrack";
import { adminUser } from "@/lib/admin-session";
import { dayJobs } from "@/lib/day-snapshot";
import { fetchJobDetail } from "@/lib/job-detail";
import { sbSelect, sbUpsert, supabaseConfigured, missingSupabaseEnv } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";
import { FAIL_REASON_CODES, reviewQueue } from "@/lib/photo-review";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

// Behind the dashboard sign-in (src/proxy.ts gates /api/admin/*): only delivery-admin
// accounts review photos, and the reviewer on every verdict is that sign-in.

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

// ── GET /api/admin/photo-review?date= — the review queue ─────────────────────
// The day's COMPLETED jobs, newest finish first, minus everything already reviewed.
// Read off the day the assign engine already publishes (dayJobs) — NO Cartrack call of
// its own on a normal day; the September version fetched 5 MB of jobs from Cartrack on
// every open. The reviewed set is read fresh from Supabase, so a verdict leaves the
// queue at once. Carries no photos: the page pulls one job's detail at a time with
// ?job_id= below.
export async function GET(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  // ?job_id= — ONE job's photos. Reads the /qr job sheet's cached copy when there is
  // one, but never writes one: each job is graded once, and the page holds the next
  // job's detail in memory itself, so a stored copy here would only cost Redis.
  const jobParam = Number(req.nextUrl.searchParams.get("job_id"));
  if (jobParam) {
    const env = (req.nextUrl.searchParams.get("env") ?? "prod") as Env;
    try {
      const result = await fetchJobDetail(jobParam, env, "qr", false);
      if (!result) return NextResponse.json({ error: "Job not found" }, { status: 404 });
      return NextResponse.json({ job: result.job });
    } catch (e) {
      return NextResponse.json({ error: String(e) }, { status: 500 });
    }
  }
  if (!supabaseConfigured()) {
    return NextResponse.json({ error: `Supabase chưa cấu hình: ${missingSupabaseEnv().join(", ")}` }, { status: 503 });
  }

  const env = (req.nextUrl.searchParams.get("env") ?? "prod") as Env;
  const asked = req.nextUrl.searchParams.get("date") ?? "";
  const date = isDay(asked) ? asked : vnDate();

  try {
    const [jobs, reviewed] = await Promise.all([
      dayJobs(date, env),
      sbSelect<{ job_id: number }>("photo_reviews", `select=job_id&review_date=eq.${date}`),
    ]);
    if (!jobs) return NextResponse.json({ error: "Chưa đọc được danh sách chuyến trong ngày — thử lại sau." }, { status: 503 });
    const done = new Set(reviewed.map((r) => Number(r.job_id)));
    const queue = reviewQueue(jobs, done, isProxyDriver);
    return NextResponse.json({ email: user.email, date, queue, reviewed: done.size });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// ── POST /api/admin/photo-review — file one verdict ──────────────────────────
// Body: { job_id, result: "pass" | "fail", reason?, photo_count?, date? }
// The reviewer comes from the sign-in cookie, never from the body.
export async function POST(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
  }

  const jobId = Number(body?.job_id);
  const result = String(body?.result ?? "");
  const reason = body?.reason ? String(body.reason) : null;
  const date = String(body?.date ?? "");

  if (!Number.isInteger(jobId) || jobId <= 0) return NextResponse.json({ error: "job_id không hợp lệ." }, { status: 400 });
  if (result !== "pass" && result !== "fail") return NextResponse.json({ error: "result phải là pass hoặc fail." }, { status: 400 });
  if (result === "fail" && !(reason && FAIL_REASON_CODES.includes(reason))) {
    return NextResponse.json({ error: "Chọn lý do không đạt." }, { status: 400 });
  }

  try {
    await sbUpsert(
      "photo_reviews",
      [{
        job_id: jobId,
        review_date: isDay(date) ? date : vnDate(),
        result,
        reason: result === "fail" ? reason : null,
        reviewer_email: user.email,
        photo_count: Math.max(0, Math.trunc(Number(body?.photo_count ?? 0)) || 0),
        reviewed_at: new Date().toISOString(),
      }],
      "job_id",
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
