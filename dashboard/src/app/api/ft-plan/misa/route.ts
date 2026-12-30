/**
 * Ca làm từ Fleet → "Đẩy lên MISA": the plan through MISA's own "Bảng phân ca tổng
 * hợp" import, one file per month, a run of months in one call (≤6; user,
 * 2026-12-09: "push March and April in 1 go" — one press for the run).
 *
 *   POST {month: "YYYY-MM", to?: "YYYY-MM"}    MISA checks each month's file; nothing is written
 *   POST {month, to?, apply: true}       each month in order: check, import, read back.
 *                                              Stops at the first month MISA did not take
 *                                              (conflicts, a refused row, an error); later
 *                                              months are listed as not sent
 *   POST {…, skip_conflicts: true}             every month of the call goes past MISA's
 *                                              non-blocking warnings (its screen's "Tiếp tục":
 *                                              vượt công chuẩn, nghỉ giữa ca ngắn) — one
 *                                              "Vẫn đẩy" for the rest of the run
 *                                              (user 2026-12-16: a press a month was clunky).
 *                                              Shifts already in MISA are overwritten without it
 *                                              (user 2026-12-22).
 *
 * Answers {months: [one result per month]}.
 *
 * Writes MISA in the MISA login's name, one run at a time (the overtime lock). No
 * authenticator code since 2026-12-16 (user: "by pass the code", chosen knowing any
 * signed-in delivery-admin can then write or clear MISA shifts); the dashboard
 * sign-in is the gate and the admin's name is on every log line. Overtime approval
 * keeps its code. A blank cell CLEARS the day in MISA (supervisor, 2026-12-09: MISA
 * must match the plan), so whole months must not have started; a mid-month change
 * goes through `only` below.
 * What is sent is logged to master_action_logs before the import.
 *
 *   POST {only: [codes], from_date, apply}
 *                                              JUST these people (a Giao ca, Đổi ca, Ngừng
 *                                              saved in Ca làm từ Fleet), from from_date (never
 *                                              before today; with past: true, never before
 *                                              the open pay period — openRange) through the last month ever
 *                                              pushed — so a Giao ca clears the replaced
 *                                              driver's shifts at once (user, 2026-12-15),
 *                                              the running month included: only those rows
 *                                              and only those dates are in the file, so
 *                                              nobody else's days are touched (past days only with past).
 */
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { clearedCodes, comparePlan, monthBounds, misaWorkbook } from "@/lib/ft-plan";
import { activeFtCodes, holidayDates, loadPlansFor } from "@/lib/ft-plan-store";
import { shiftDrivers } from "@/lib/driver-shifts";
import { pushMisaShiftPlan } from "@/lib/misa-native";
import { lockApprove, unlockApprove } from "@/lib/approve-code";
import { adminName } from "@/lib/admin-session";
import { sbInsert, sbSelect, supabaseConfigured } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";
import { openRange } from "@/lib/pay-corrections";

export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "sin1";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The latest month ever pushed from here ("Đẩy ca MISA Log"), or null. */
async function lastPushedMonth(): Promise<string | null> {
  const rows = await sbSelect<{ month: string | null }>("master_action_logs",
    `select=month:details->>month&action=eq.${encodeURIComponent("Đẩy ca MISA Log")}&order=details->>month.desc.nullslast&limit=1`);
  const m = rows[0]?.month ?? null;
  return m && MONTH.test(m) ? m : null;
}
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
  /** MISA warnings the import went past (shifts already there always; the rest on "Vẫn đẩy"). */
  passed?: string[];
  /** Left out: planned drivers with no MISA code yet. Sent blank: ended plans being cleared. */
  no_code: string[]; cleared: string[] };

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return fail("Supabase chưa cấu hình", 503);
  const body = await req.json().catch(() => null) as { month?: unknown; to?: unknown; apply?: unknown; code?: unknown; skip_conflicts?: unknown;
    only?: unknown; from_date?: unknown; past?: unknown } | null;
  // Targeted: a few people, from a date, through the last month we ever pushed.
  const only = Array.isArray(body?.only) ? body.only.filter((c): c is string => typeof c === "string" && !!c.trim()).slice(0, 4) : null;
  let start: string | null = null;
  let first: string, last: string;
  if (only) {
    if (!only.length || typeof body?.from_date !== "string" || !DATE.test(body.from_date)) return fail("Thiếu tài xế hoặc ngày áp dụng", 400);
    // Past days only when asked ("Ghi lên MISA" in the "Ca trong MISA khác Ca làm từ Fleet" box), and only inside the pay
    // period payroll can still touch; an editor save never rewrites a day gone by.
    const floor = body?.past === true ? openRange(vnDate()).from : vnDate();
    start = body.from_date < floor ? floor : body.from_date;
    first = start.slice(0, 7);
    const pushed = await lastPushedMonth();
    if (!pushed || pushed < first) return NextResponse.json({ months: [], nothing: "Chưa đẩy tháng nào từ ngày này lên MISA — đẩy tháng đó như thường khi tới lượt" });
    last = pushed;
  } else {
    first = String(body?.month ?? "");
    last = body?.to == null || body.to === "" ? first : String(body.to);
  }
  if (!MONTH.test(first) || !MONTH.test(last) || last < first) return fail("Tháng không hợp lệ", 400);
  const months = [first];
  while (months[months.length - 1] < last) months.push(nextMonth(months[months.length - 1]));
  if (months.length > MAX_MONTHS) return fail(`Tối đa ${MAX_MONTHS} tháng một lần`, 400);
  if (!only && monthBounds(first).from <= vnDate()) return fail("Nút này đẩy cả tháng, chỉ cho tháng chưa bắt đầu. Đổi giữa tháng: Đổi ca / Giao ca với \"Ghi luôn vào MISA\", hoặc \"Ghi lên MISA\" cạnh một người trong khung “Ca trong MISA khác Ca làm từ Fleet”", 400);
  const apply = body?.apply === true;
  const skipAll = apply && body?.skip_conflicts === true;

  const [drivers, holidays] = await Promise.all([shiftDrivers(), holidayDates()]);
  const plans = await loadPlansFor(drivers);
  const active = activeFtCodes(drivers);
  const onlySet = only ? new Set(only) : undefined;
  const files = months.map((month) => {
    const b = monthBounds(month);
    const from = start && start > b.from ? start : b.from, to = b.to;
    // Targeted: the named people are sent even when their plan has ended (that is the clearing).
    const { wb, captions, rows, noCode, fileName } = misaWorkbook(plans, holidays, from, to, onlySet ?? clearedCodes(plans, from, active), onlySet);
    return { month, from, to, captions, rows, noCode, fileName, bytes: new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })) };
  });
  if (only && files.every((f) => !f.rows.length)) {
    const nc = [...new Set(files.flatMap((f) => f.noCode))];
    return fail(nc.length ? `Không có ai gửi được MISA: ${nc.join(", ")} chưa có mã nhân viên MISA` : "Không có ca nào của các tài xế này để gửi", 400);
  }
  const empty = only ? undefined : files.find((f) => !f.rows.length);
  if (empty) return fail(`Tháng ${empty.month.slice(5)}/${empty.month.slice(0, 4)} chưa có tài xế nào${empty.noCode.length ? " có mã MISA" : ""} trong Ca làm từ Fleet`, 400);

  if (apply) {
    if (!(await lockApprove(maxDuration + 10).catch(() => false))) return fail("MISA đang có lượt ghi khác — chờ xong rồi thử lại", 409);
  }
  const by = adminName(req) || "dashboard";
  const started = Date.now();
  const results: MonthResult[] = [];
  try {
    for (const f of files) {
      const extra = { no_code: f.noCode, cleared: f.rows.filter((r) => r.cleared).map((r) => r.name) };
      const notSent = (why: string): MonthResult => ({ month: f.month, drivers: f.rows.length, total: null, valid: null, invalid: null,
        errors: [], imported: false, import_error: null, conflicts: [], findings: null, skipped: why, ...extra });
      // A push stops at the first month MISA did not take: the person decides on it before the next.
      if (apply && results.some((r) => !r.imported)) { results.push(notSent("Chưa đẩy — tháng trước chưa xong")); continue; }
      if (Date.now() - started > START_BUDGET_MS) { results.push(notSent("Chưa làm — hết thời gian, bấm lại cho tháng này")); continue; }
      if (!f.rows.length) { results.push({ ...notSent("Không có ai gửi được tháng này"), imported: true }); continue; }
      const skipConflicts = skipAll;
      const log = (details: Record<string, unknown>) => sbInsert("master_action_logs", [{ action: "Đẩy ca MISA Log",
        occurred_at: new Date().toISOString(), driver_id: null, job_id: null, details: { month: f.month, by, ...(only ? { only, from: f.from } : {}), ...details } }]);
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
        await log({ result: { imported: out.imported, error: out.error ?? null, conflicts: out.conflicts ?? [], passed: out.passed ?? [], raw: out.imported ? undefined : out.raw } })
          .catch((e) => console.error("[ft-plan/misa] result log failed:", e));
      }
      const errors = (out.check?.Data ?? []).filter((r) => r.Success === false || r.IsError === true || r.ErrorMessage)
        .slice(0, 50).map((r) => ({ row: r.RowIndex ?? null, code: r.EmployeeCode ?? null, message: String(r.ErrorMessage ?? r.Message ?? JSON.stringify(r).slice(0, 200)) }));
      results.push({ month: f.month, drivers: f.rows.length, total: out.check?.Total ?? null, valid: out.check?.Success ?? null,
        invalid: out.check?.Error ?? null, errors, imported: out.imported, import_error: out.error ?? null,
        conflicts: out.conflicts ?? [], passed: out.passed ?? [], findings: out.records ? comparePlan(plans, out.records, holidays, f.from, f.to, new Set()).filter((x) => !onlySet || onlySet.has(x.employee_code)) : null, ...extra });
    }
    return NextResponse.json({ months: results });
  } catch (e) {
    console.error("[ft-plan/misa] failed:", e);
    return fail(`MISA không nhận: ${e instanceof Error ? e.message : String(e)}`, 502);
  } finally {
    if (apply) await unlockApprove();
  }
}
