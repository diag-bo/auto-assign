import { NextRequest, NextResponse, after } from "next/server";
import { adminName } from "@/lib/admin-session";
import { logAdminAction } from "@/lib/admin-action";
import { setBatchResolved } from "@/lib/smart-log-kv";
import { vnTimestamp } from "@/lib/time";

// ── POST /api/admin/batch-resolve — "Đã xử lý" on a "Batch chưa nhận tại D001" row ──
// Body: { code, undo? }. Hides the row for every dashboard; `undo` lists it again.
// Labcenter is never written: the batch stays "chưa nhận" there until the lab scans it.

export async function POST(req: NextRequest) {
  const { code, undo } = await req.json().catch(() => ({}));
  if (typeof code !== "string" || !/^B\d{15}$/.test(code)) {
    return NextResponse.json({ error: "Mã batch không hợp lệ" }, { status: 400 });
  }
  const who = adminName(req);
  try {
    const row = await setBatchResolved(code, undo ? null : { by: who, at: vnTimestamp() });
    // Already off the list = Labcenter received it meanwhile: nothing left to mark.
    if (row) {
      after(() => logAdminAction({
        who, jobId: row.job_id ?? undefined,
        action: `Batch ${code} - ${undo ? "Bỏ đánh dấu đã xử lý" : "Đã xử lý (Labcenter chưa nhận)"}`,
        route: `${row.branch} → D001`,
      }));
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[batch-resolve]", e);
    return NextResponse.json({ error: "Không lưu được, vui lòng thử lại" }, { status: 502 });
  }
}
