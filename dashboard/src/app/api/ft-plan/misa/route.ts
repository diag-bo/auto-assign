/**
 * Lịch ca năm → "Đẩy lên MISA": the plan through MISA's own "Bảng phân ca tổng
 * hợp" import, one file per month, a run of months in one call (≤6; user,
 * 2026-12-09: "push March and April in 1 go" — one MISA code for the run).
 *
 *   POST {month: "YYYY-MM", to?: "YYYY-MM"}    MISA checks each month's file; nothing is written
 *   POST {month, to?, apply: true, code}       each month in order: check, import, read back.
 *                                              Stops at the first month MISA did not take
 *                                              (conflicts, a refused row, an error); later
 *                                              months are listed as not sent
 *   POST {…, skip_conflicts: true}             the FIRST month goes past the conflicts MISA
 *                                              listed last time (its screen's "Tiếp tục");
 *                                              later months are checked as usual
 *
 * Answers {months: [one result per month]}.
 *
 * Writes MISA in the MISA login's name, so the import takes the same gate as
 * approving overtime: that login's authenticator code (lib/approve-code), one run
 * at a time. A blank cell CLEARS the day in MISA (supervisor, 2026-12-09: MISA
 * must match the plan), so only whole months that have not started are accepted.
 * What is sent is logged to master_action_logs before the import.
 */
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { clearedCodes, comparePlan, monthBounds, misaWorkbook } from "@/lib/ft-plan";
import { activeFtCodes, holidayDates, loadPlansFor } from "@/lib/ft-plan-store";
import { shiftDrivers } from "@/lib/driver-shifts";
import { pushMisaShiftPlan } from "@/lib/misa-native";
import { checkApproverCode, lockApprove, unlockApprove } from "@/lib/approve-code";
import { adminName } from "@/lib/admin-session";
import { sbInsert, supabaseConfigured } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "sin1";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_MONTHS = 6;
/** Stop STARTING months past this, so the run ends inside maxDuration; the rest come back "not sent". */
const START_BUDGET_MS = 170_000;

const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

type MonthResult = { month: string; drivers: number; total: number | null; valid: number | null; invalid: number | null;
  errors: { row: unknown; code: unknown; message: string }[]; imported: boolean; import_error: string | null;
  conflicts: unknown[]; findings: unknown[] | null; skipped?: string;
  /** Left out: planned drivers with no MISA code yet. Sent blank: ended plans being cleared. */
  no_code: string[]; cleared: string[] };

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return fail("Supabase chưa cấu hình", 503);
  const body = await req.json().catch(() => null) as { month?: unknown; to?: unknown; apply?: unknown; code?: unknown; skip_conflicts?: unknown } | null;
  const first = String(body?.month ?? "");
  const last = body?.to == null || body.to === "" ? first : String(body.to);
  if (!MONTH.test(first) || !MONTH.test(last) || last < first) return fail("Tháng không hợp lệ", 400);
  const months = [first];
  while (months[months.length - 1] < last) months.push(nextMonth(months[months.length - 1]));
  if (months.length > MAX_MONTHS) return fail(`Tối đa ${MAX_MONTHS} tháng một lần`, 400);
  if (monthBounds(first).from <= vnDate()) return fail("Chỉ đẩy được tháng chưa bắt đầu — tháng đã chạy sửa trực tiếp trong MISA", 400);
  const apply = body?.apply === true;
  const skipFirst = apply && body?.skip_conflicts === true;

  const [drivers, holidays] = await Promise.all([shiftDrivers(), holidayDates()]);
  const plans = await loadPlansFor(drivers);
  const active = activeFtCodes(drivers);
  const files = months.map((month) => {
    const { from, to } = monthBounds(month);
    const { wb, captions, rows, noCode, fileName } = misaWorkbook(plans, holidays, from, to, clearedCodes(plans, from, active));
    return { month, from, to, captions, rows, noCode, fileName, bytes: new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })) };
  });
  const empty = files.find((f) => !f.rows.length);
  if (empty) return fail(`Tháng ${empty.month.slice(5)}/${empty.month.slice(0, 4)} chưa có tài xế nào${empty.noCode.length ? " có mã MISA" : ""} trong lịch năm`, 400);

  if (apply) {
    const code = await checkApproverCode(String(body?.code ?? "").trim());
    if (!code.ok) return fail(code.error, code.status);
    if (!(await lockApprove(maxDuration + 10).catch(() => false))) return fail("MISA đang có lượt ghi khác — chờ xong rồi thử lại", 409);
  }
  const by = adminName(req) || "dashboard";
  const started = Date.now();
  const results: MonthResult[] = [];
  try {
    for (const [i, f] of files.entries()) {
      const extra = { no_code: f.noCode, cleared: f.rows.filter((r) => r.cleared).map((r) => r.name) };
      const notSent = (why: string): MonthResult => ({ month: f.month, drivers: f.rows.length, total: null, valid: null, invalid: null,
        errors: [], imported: false, import_error: null, conflicts: [], findings: null, skipped: why, ...extra });
      // A push stops at the first month MISA did not take: the person decides on it before the next.
      if (apply && results.some((r) => !r.imported)) { results.push(notSent("Chưa đẩy — tháng trước chưa xong")); continue; }
      if (Date.now() - started > START_BUDGET_MS) { results.push(notSent("Chưa làm — hết thời gian, bấm lại cho tháng này")); continue; }
      const skipConflicts = skipFirst && i === 0;
      const log = (details: Record<string, unknown>) => sbInsert("master_action_logs", [{ action: "Đẩy ca MISA Log",
        occurred_at: new Date().toISOString(), driver_id: null, job_id: null, details: { month: f.month, by, ...details } }]);
      let out;
      try {
        out = await pushMisaShiftPlan({ bytes: f.bytes, fileName: f.fileName, captions: f.captions, keepBlank: false, apply, skipConflicts, month: f.month,
          beforeSend: async () => { await log({ skip_conflicts: skipConflicts, drivers: f.rows.map((r) => ({ code: r.code, cells: r.cells })) }); } });
      } catch (e) {
        console.error(`[ft-plan/misa] ${f.month} failed:`, e);
        if (!results.length) throw e; // nothing else to show: the old single-month answer
        results.push({ ...notSent(""), skipped: undefined, import_error: `MISA không nhận: ${e instanceof Error ? e.message : String(e)}` });
        continue;
      }
      // What MISA answered, beside what was sent: a refusal used to leave only "HTTP 200".
      if (apply && out.check && !Number(out.check.Error) && Number(out.check.Success)) {
        await log({ result: { imported: out.imported, error: out.error ?? null, conflicts: out.conflicts ?? [], raw: out.imported ? undefined : out.raw } })
          .catch((e) => console.error("[ft-plan/misa] result log failed:", e));
      }
      const errors = (out.check?.Data ?? []).filter((r) => r.Success === false || r.IsError === true || r.ErrorMessage)
        .slice(0, 50).map((r) => ({ row: r.RowIndex ?? null, code: r.EmployeeCode ?? null, message: String(r.ErrorMessage ?? r.Message ?? JSON.stringify(r).slice(0, 200)) }));
      results.push({ month: f.month, drivers: f.rows.length, total: out.check?.Total ?? null, valid: out.check?.Success ?? null,
        invalid: out.check?.Error ?? null, errors, imported: out.imported, import_error: out.error ?? null,
        conflicts: out.conflicts ?? [], findings: out.records ? comparePlan(plans, out.records, holidays, f.from, f.to, new Set()) : null, ...extra });
    }
    return NextResponse.json({ months: results });
  } catch (e) {
    console.error("[ft-plan/misa] failed:", e);
    return fail(`MISA không nhận: ${e instanceof Error ? e.message : String(e)}`, 502);
  } finally {
    if (apply) await unlockApprove();
  }
}
