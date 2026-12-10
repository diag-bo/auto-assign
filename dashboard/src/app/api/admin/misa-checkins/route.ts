import { NextRequest, NextResponse } from "next/server";
import { adminUser } from "@/lib/admin-session";
import { insertTimekeeperData, misaCheckTime, misaOpenConfigured, MISA_PUSH, type TimekeeperRecord } from "@/lib/misa-open";
import { sbInsert, sbSelect, supabaseConfigured } from "@/lib/supabase-rest";

// ── /api/admin/misa-checkins — send PAST app punches to MISA Chấm công ───────
// One-off backfill (user, 2026-12-10: "do it for Long only, I want to review first").
// GET  ?driver=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD → the punches that would go, read
//      from pay_punches (archived days, completed check-in/out jobs), each marked
//      `sent` when a "Chấm công MISA Log" row already carries it with MISA's OK.
// POST {driver, from, to} → sends the ones not yet sent in ONE insert-timekeeper-data
//      call and logs each. Never retried; sending again skips what MISA accepted.
// Only drivers on MISA_PUSH (the pilot list). No GPS: archived punches keep only
// the place, so the place name goes as GPSName.

const LOG_ACTION = "Chấm công MISA Log";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const err = (error: string, status: number) => NextResponse.json({ error }, { status });

type Punch = { trip_date: string; job_id: number; kind: string; location_name: string | null; arrived_ts: string | null; completed_ts: string | null };
const placeName = (n: string | null) => (n ?? "").replace(/^BRA - /, "") || null;

async function plan(driver: string, from: string, to: string) {
  const code = MISA_PUSH.get(driver)!;
  const [punches, logs] = await Promise.all([
    sbSelect<Punch>("pay_punches",
      `select=trip_date,job_id,kind,location_name,arrived_ts,completed_ts&driver_id=eq.${driver}&trip_date=gte.${from}&trip_date=lte.${to}&job_status_id=eq.5&order=trip_date.asc,completed_ts.asc`),
    sbSelect<{ job_id: number | null; details: { result?: { ok?: boolean } } | null }>("master_action_logs",
      `select=job_id,details&action=eq.${encodeURIComponent(LOG_ACTION)}&driver_id=eq.${driver}`),
  ]);
  const sent = new Set(logs.filter((l) => l.details?.result?.ok && l.job_id).map((l) => Number(l.job_id)));
  return punches.flatMap((p) => {
    const at = p.arrived_ts ?? p.completed_ts; // the moment payroll counts from
    if (!at) return [];
    const record: TimekeeperRecord = { CheckTime: misaCheckTime(new Date(at)), EmployeeCode: code, ...(placeName(p.location_name) ? { GPSName: placeName(p.location_name)! } : {}) };
    return [{ job_id: Number(p.job_id), date: p.trip_date, type: p.kind === "in" ? "check-in" : "check-out", record, sent: sent.has(Number(p.job_id)) }];
  });
}

function args(driver: unknown, from: unknown, to: unknown) {
  if (typeof driver !== "string" || !MISA_PUSH.has(driver)) return "Tài xế chưa có trong danh sách đẩy MISA (MISA_PUSH)";
  if (typeof from !== "string" || typeof to !== "string" || !DAY.test(from) || !DAY.test(to) || from > to) return "from/to phải có dạng YYYY-MM-DD, from ≤ to";
  return null;
}

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return err("Supabase chưa cấu hình", 503);
  const q = req.nextUrl.searchParams;
  const [driver, from, to] = [q.get("driver"), q.get("from"), q.get("to")];
  const bad = args(driver, from, to);
  if (bad) return err(bad, 400);
  const items = await plan(driver!, from!, to!);
  return NextResponse.json({ configured: misaOpenConfigured(), employee_code: MISA_PUSH.get(driver!), items });
}

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return err("Supabase chưa cấu hình", 503);
  if (!misaOpenConfigured()) return err("MISA_OPEN_CLIENT_ID / MISA_OPEN_SECRET chưa đặt", 503);
  const body = (await req.json().catch(() => ({}))) as { driver?: unknown; from?: unknown; to?: unknown };
  const bad = args(body.driver, body.from, body.to);
  if (bad) return err(bad, 400);
  const driver = body.driver as string;
  const todo = (await plan(driver, body.from as string, body.to as string)).filter((i) => !i.sent);
  if (!todo.length) return NextResponse.json({ sent: 0, result: null, items: [] });
  const result = await insertTimekeeperData(todo.map((i) => i.record))
    .catch((e) => ({ ok: false, status: 0, code: null, sub_code: null, message: String(e?.message ?? e) }));
  const by = adminUser(req)?.email ?? null;
  const now = new Date().toISOString();
  await sbInsert("master_action_logs", todo.map((i) => ({
    action: LOG_ACTION, occurred_at: now, driver_id: driver, job_id: i.job_id,
    details: { "Nguồn": "backfill", "Người đẩy": by, "Loại": i.type, ...i.record, result },
  }))).catch((e) => console.warn("[misa-checkins] log failed", e));
  return NextResponse.json({ sent: result.ok ? todo.length : 0, result, items: todo });
}
