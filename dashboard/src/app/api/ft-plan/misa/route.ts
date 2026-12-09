/**
 * Lịch ca năm → "Đẩy lên MISA": one month of the plan through MISA's own
 * "Bảng phân ca tổng hợp" import.
 *
 *   POST {month: "YYYY-MM"}                    MISA checks the file; nothing is written
 *   POST {month, apply: true, code}            check, then import, then read the month back
 *   POST {month, apply: true, code, skip_conflicts: true}
 *                                              the same, telling MISA to go past the conflicts
 *                                              it listed last time (its screen's "Tiếp tục")
 *
 * Writes MISA in the MISA login's name, so the import takes the same gate as
 * approving overtime: that login's authenticator code (lib/approve-code), one run
 * at a time. A blank cell CLEARS the day in MISA (supervisor, 2026-12-09: MISA
 * must match the plan), so only whole months that have not started are accepted.
 * What is sent is logged to master_action_logs before the import.
 */
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { comparePlan, monthBounds, misaWorkbook } from "@/lib/ft-plan";
import { holidayDates, loadPlans } from "@/lib/ft-plan-store";
import { pushMisaShiftPlan } from "@/lib/misa-native";
import { checkApproverCode, lockApprove, unlockApprove } from "@/lib/approve-code";
import { adminName } from "@/lib/admin-session";
import { sbInsert, supabaseConfigured } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "sin1";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return fail("Supabase chưa cấu hình", 503);
  const body = await req.json().catch(() => null) as { month?: unknown; apply?: unknown; code?: unknown; skip_conflicts?: unknown } | null;
  const month = String(body?.month ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("Tháng không hợp lệ", 400);
  const { from, to } = monthBounds(month);
  if (from <= vnDate()) return fail("Chỉ đẩy được tháng chưa bắt đầu — tháng đã chạy sửa trực tiếp trong MISA", 400);
  const apply = body?.apply === true;
  const skipConflicts = apply && body?.skip_conflicts === true;

  const [plans, holidays] = await Promise.all([loadPlans(), holidayDates()]);
  const { wb, captions, rows, fileName } = misaWorkbook(plans, holidays, from, to);
  if (!rows.length) return fail("Tháng này chưa có tài xế nào trong lịch năm", 400);
  const bytes = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));

  if (apply) {
    const code = await checkApproverCode(String(body?.code ?? "").trim());
    if (!code.ok) return fail(code.error, code.status);
    if (!(await lockApprove(maxDuration + 10).catch(() => false))) return fail("MISA đang có lượt ghi khác — chờ xong rồi thử lại", 409);
  }
  const by = adminName(req) || "dashboard";
  try {
    const log = (details: Record<string, unknown>) => sbInsert("master_action_logs", [{ action: "Đẩy ca MISA Log",
      occurred_at: new Date().toISOString(), driver_id: null, job_id: null, details: { month, by, ...details } }]);
    const out = await pushMisaShiftPlan({ bytes, fileName, captions, keepBlank: false, apply, skipConflicts, month,
      beforeSend: async () => { await log({ skip_conflicts: skipConflicts, drivers: rows.map((r) => ({ code: r.code, cells: r.cells })) }); } });
    // What MISA answered, beside what was sent: a refusal used to leave only "HTTP 200".
    if (apply && out.check && !Number(out.check.Error) && Number(out.check.Success)) {
      await log({ result: { imported: out.imported, error: out.error ?? null, conflicts: out.conflicts ?? [], raw: out.imported ? undefined : out.raw } })
        .catch((e) => console.error("[ft-plan/misa] result log failed:", e));
    }
    const errors = (out.check?.Data ?? []).filter((r) => r.Success === false || r.IsError === true || r.ErrorMessage)
      .slice(0, 50).map((r) => ({ row: r.RowIndex ?? null, code: r.EmployeeCode ?? null, message: String(r.ErrorMessage ?? r.Message ?? JSON.stringify(r).slice(0, 200)) }));
    const findings = out.records ? comparePlan(plans, out.records, holidays, from, to, new Set()) : null;
    return NextResponse.json({ month, drivers: rows.length, total: out.check?.Total ?? null, valid: out.check?.Success ?? null,
      invalid: out.check?.Error ?? null, errors, imported: out.imported, import_error: out.error ?? null,
      conflicts: out.conflicts ?? [], findings });
  } catch (e) {
    console.error("[ft-plan/misa] failed:", e);
    return fail(`MISA không nhận: ${e instanceof Error ? e.message : String(e)}`, 502);
  } finally {
    if (apply) await unlockApprove();
  }
}
