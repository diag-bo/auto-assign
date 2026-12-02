/**
 * Approve overtime in MISA from the Tăng ca list.
 *
 *   POST {code, items: [{id, rev, accept_warn?}]}   up to 15
 *
 * Approves in MISA under the name of the MISA login, so unlike the rest of the
 * dashboard it has a gate: the approver's authenticator code (lib/approve-code).
 *
 * The browser decides nothing. The pending list is re-read from MISA, every
 * request is judged again, and one is sent only when it is waiting on that login,
 * still reads exactly as the reviewer saw it (`rev`), is Khớp — or Cần xem and
 * ticked as such — and passes MISA's own three pre-checks. What was approved, and
 * on what evidence, is written to master_action_logs BEFORE anything is sent; no
 * log, no approval.
 */
import { NextRequest, NextResponse } from "next/server";
import { approveMisaOvertime } from "@/lib/misa-native";
import { alreadyApproved, reviewRequests, type ReviewedRequest } from "@/lib/overtime-review";
import { approveBlock } from "@/lib/overtime";
import { checkApproverCode, lockApprove, unlockApprove } from "@/lib/approve-code";
import { sbInsert, supabaseConfigured } from "@/lib/supabase-rest";

export const runtime = "nodejs";
export const maxDuration = 300;
export const preferredRegion = "sin1";

const MAX = 15;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const log = (details: Record<string, unknown>) => sbInsert("master_action_logs",
  [{ action: "Duyệt tăng ca Log", occurred_at: new Date().toISOString(), driver_id: null, job_id: null, details }]);

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return fail("Supabase chưa cấu hình", 503);
  const body = await req.json().catch(() => null) as { code?: unknown; items?: unknown } | null;
  const raw = Array.isArray(body?.items) ? body.items as { id?: unknown; rev?: unknown; accept_warn?: unknown }[] : [];
  const items = new Map(raw.filter((i) => Number.isSafeInteger(i?.id) && (i.id as number) > 0 && typeof i.rev === "string")
    .map((i) => [i.id as number, { rev: i.rev as string, acceptWarn: i.accept_warn === true }]));
  if (!items.size || items.size !== raw.length || items.size > MAX) return fail(`Chọn từ 1 đến ${MAX} đơn`, 400);

  const code = await checkApproverCode(String(body?.code ?? "").trim());
  if (!code.ok) return fail(code.error, code.status);
  if (!(await lockApprove(maxDuration + 10).catch(() => false))) return fail("Đang có lượt duyệt khác chạy — chờ xong rồi thử lại", 409);

  const ids = [...items.keys()];
  let seen: ReviewedRequest[] = [];
  try {
    const results = await approveMisaOvertime(ids, async (rows, userId, approved) => {
      const [reviewed, approvedRows] = await Promise.all([reviewRequests(rows), approved]);
      seen = reviewed.filter((r) => items.has(r.id));
      const twice = alreadyApproved(rows, approvedRows);
      const verdicts = new Map<number, string | null>(seen.map((r) => {
        const want = items.get(r.id)!;
        return [r.id, r.rev !== want.rev ? "Đơn hoặc bằng chứng đã đổi — tải lại rồi xem lại"
          : twice.has(r.id) ? "Trùng giờ với đơn đã duyệt — xem lại trong MISA"
          : approveBlock(r, r.verdict.status, userId, want.acceptWarn)];
      }));
      const going = seen.filter((r) => verdicts.get(r.id) === null);
      if (going.length) await log({ stage: "gửi", approver_id: userId, requests: going });
      return verdicts;
    }, Date.now() + 150_000);
    const named = results.map((r) => { const s = seen.find((x) => x.id === r.id); return { ...r, name: s?.name ?? "", date: s?.date ?? "" }; });
    await log({ stage: "kết quả", results: named }).catch((e) => console.warn("[overtime] result log failed:", e));
    return NextResponse.json({ results: named });
  } catch (e) {
    console.error("[overtime] approve failed:", e);
    return fail(`Không duyệt được: ${e instanceof Error ? e.message : String(e)}. Tải lại để xem đơn nào đã duyệt.`, 502);
  } finally {
    await unlockApprove();
  }
}
