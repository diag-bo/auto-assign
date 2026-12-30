import { NextRequest, NextResponse } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import {
  loadLeaveEntries, loadLeaveEntriesStrict, invalidateLeaveCache, LeaveUnreadableError,
} from "@/lib/leave-config";
import { deleteMasterLeaves } from "@/lib/master-leave";
import { dropResignCovers } from "@/lib/resignation-write";
import { reconcileThayCa } from "@/lib/thay-ca-reconcile";
import { loadDrivers } from "@/lib/config";
import { personIdsIn } from "@/lib/pay-days";
import { sbSelect } from "@/lib/supabase-rest";
import { notifyAdminGroup } from "@/lib/zalo";
import { vnDate, vnMinutesSinceMidnight } from "@/lib/time";
import { myLeaves, sundaysIn, describeMyLeave } from "@/lib/leave-retract";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

/**
 * Đơn Nghỉ tab → "Đơn nghỉ của bạn": the signed-in driver's leave from today on
 * (GET), and retracting one request (POST { key }). The driver comes from the
 * nv_session cookie only. Rules: `lib/leave-retract.ts`.
 *
 * Cost: GET is the cached leave list (Redis copy, the same one the engine reads)
 * plus the cached roster — no Supabase read on a warm instance, called only when
 * the tab is opened. POST forces one fresh leave read (a write guard must not
 * trust a cached copy), one write, and the Thay ca reconcile only when a
 * substitute was named.
 */

const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status });

async function who(req: NextRequest) {
  const s = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!s) return null;
  const roster = await loadDrivers().catch(() => []);
  return { session: s, ids: personIdsIn(s, roster) };
}

export async function GET(req: NextRequest) {
  const w = await who(req);
  if (!w) return fail("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", 401, { expired: true });
  const entries = await loadLeaveEntries();
  return NextResponse.json({ leaves: myLeaves(entries, w.ids, vnDate(), vnMinutesSinceMidnight()) });
}

export async function POST(req: NextRequest) {
  try {
    const w = await who(req);
    if (!w) return fail("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", 401, { expired: true });
    const key = String((await req.json().catch(() => null))?.key ?? "");
    if (!key) return fail("Thiếu đơn cần rút");

    let entries;
    try {
      entries = (await loadLeaveEntriesStrict()).entries;
    } catch (e) {
      if (e instanceof LeaveUnreadableError) return fail("Chưa đọc được bảng nghỉ phép — thử lại sau ít phút.", 503);
      throw e;
    }
    const today = vnDate();
    const leave = myLeaves(entries, w.ids, today, vnMinutesSinceMidnight()).find((l) => l.key === key);
    if (!leave) return fail("Đơn này vừa thay đổi hoặc không còn — tải lại danh sách.", 409, { stale: true });
    if (!leave.retractable) return fail(leave.blocked ?? "Đơn này không rút được nữa — liên hệ Đội điều phối.", 409);

    await deleteMasterLeaves(leave.items.map((i) => i.leave_id), new Map(leave.items.map((i) => [i.leave_id, i.revision])));
    const accountId = entries.find((e) => e.leave_id === leave.items[0].leave_id)?.driver_id ?? w.session.driver_id;
    // A resignation's per-date covers mean nothing without it.
    if (leave.kind === "nghi_viec") {
      await dropResignCovers(accountId, entries.find((e) => e.leave_id === leave.items[0].leave_id)!.leave_from)
        .catch((e) => console.error("[nghi-phep/mine] resign covers", e));
    }
    await invalidateLeaveCache(w.ids);
    // The substitute's own "Thay ca" rows were derived from this leave.
    if (leave.subs.length) {
      await reconcileThayCa().catch((e) => console.error("[nghi-phep/mine] thay ca reconcile", e));
    }

    // A Sunday off opened the line for others; if someone took it, the driver has
    // no line now. Say so rather than let them turn up to a shift that is gone.
    const sundayNotes: string[] = [];
    for (const d of sundaysIn(leave.from, leave.to)) {
      const lines = await sbSelect<{ driver_id: string | null }>(
        "master_sunday_roster", `select=driver_id&work_date=eq.${d}`).catch(() => null);
      if (lines?.length && !lines.some((l) => l.driver_id && w.ids.includes(l.driver_id))) {
        sundayNotes.push(`${d.slice(8, 10)}/${d.slice(5, 7)}`);
      }
    }

    const what = describeMyLeave(leave);
    const parts = [`↩️ Rút đơn nghỉ, ${w.session.driver_name} đã rút ${what}.`];
    if (leave.subs.length) parts.push(`Người thay đã xếp: ${leave.subs.join(", ")} — nhờ điều phối báo lại.`);
    if (sundayNotes.length) parts.push(`Lịch CN ${sundayNotes.join(", ")} không còn ca của tài xế này.`);
    await notifyAdminGroup(parts.join(" "));

    return NextResponse.json({
      success: true,
      summary: `Đã rút ${what}.`,
      sunday: sundayNotes.length
        ? `Lịch Chủ nhật ${sundayNotes.join(", ")} không còn ca của bạn (ca có thể đã có người nhận). Liên hệ Đội điều phối nếu muốn đi làm.`
        : null,
    });
  } catch (e) {
    console.error("[nghi-phep/mine]", e);
    return fail(String(e), 500);
  }
}
