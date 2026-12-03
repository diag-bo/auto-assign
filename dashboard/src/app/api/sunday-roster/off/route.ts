import { NextRequest, NextResponse } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import { sbSelect } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";
import { loadSundayLines } from "@/lib/sunday-roster-zalo";
import { POST as fileLeave } from "@/app/api/nghi-phep/route";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** POST { id } — Lịch CN's "Xin nghỉ": the signed-in driver asks that Sunday off
 *  from their own roster line. The driver comes from the nv_session cookie only.
 *  Filed as an ordinary whole-day leave through /api/nghi-phep (same duplicate
 *  check, same admin Zalo message), so the line then reads as away with no sub
 *  and shows up under "Ca trống" for someone else to claim. */
export async function POST(req: NextRequest) {
  const session = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!session) return fail("Đăng nhập ở Tab Nhận Việc trước khi xin nghỉ.", 401);
  const id = Number((await req.json().catch(() => null))?.id);
  if (!Number.isSafeInteger(id)) return fail("Ca không hợp lệ");

  const [row] = await sbSelect<{ work_date: string | null }>("master_sunday_roster", `select=work_date&id=eq.${id}`);
  if (!row?.work_date) return fail("Lịch vừa được cập nhật — tải lại trang rồi thử lại.", 409);
  const date = row.work_date;
  if (date < vnDate()) return fail("Ngày này đã qua.");

  const line = (await loadSundayLines(date)).find((l) => l.id === id);
  if (!line || line.driver_id !== session.driver_id) return fail("Ca này không phải của bạn.", 403);
  if (line.away) return fail(`Bạn đã có đơn nghỉ ngày này (${line.away}).`, 409);

  const dl = `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
  return fileLeave(new NextRequest(new URL("/api/nghi-phep", req.url), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      driver_id: session.driver_id, driver_name: session.driver_name,
      loai_nghi: "nguyen_buoi", ngay_bat_dau: date, ngay_ket_thuc: date,
      notify_message: `⚠️ Thông Báo Nghỉ Chủ Nhật, ${session.driver_name} xin nghỉ Chủ nhật ${dl} (ca ${line.area} ${line.shift}). Ca này đã mở cho tài xế khác nhận ở tab Lịch CN.`,
    }),
  }));
}
