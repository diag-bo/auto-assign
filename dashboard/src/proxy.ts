/**
 * The dashboard's sign-in, enforced on the server: every API below is used ONLY by
 * the điều phối dashboard ("/"), and answers 401 without its admin cookie
 * (lib/admin-session.ts). A page-only login would just hide the buttons — anyone
 * holding a request could still send it.
 *
 * Deliberately NOT here — each has its own guard or is public by design: the engine
 * cron (/api/assign/cron, CRON_SECRET), the driver app (nv_session), /qr, /psc-tinh,
 * /ao, /sales (sales_session), Zalo and Labcenter webhooks, the roster picture
 * (/api/sunday-roster/image, signed), APIs those pages share with the dashboard, and
 * /api/pharmacy/* (user, 2026-12-10: /pharmacy opens with no login, knowing anyone
 * with the link can then read and change it) — except /api/pharmacy/revenue-report,
 * which names patients and what they paid, so it keeps the dashboard sign-in.
 *
 * Adding a dashboard-only API? Add it to `matcher` (a literal list: Next reads it at
 * build time) and to scripts/admin-gate.test.mts.
 */
import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, ADMIN_COOKIE_OPTS, adminUser, signAdminSession } from "@/lib/admin-session";

export function proxy(req: NextRequest) {
  // Scheduled and server-to-server calls: CRON_SECRET (misa-sync/continue,
  // master-client-info/sync, Vercel Cron sends it too) or Vercel Cron's own agent on
  // Lịch cố định's 05:00 run, which is how that route has always told a cron call apart.
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return NextResponse.next();
  if (req.nextUrl.pathname === "/api/schedule-job" && req.headers.get("user-agent")?.includes("vercel-cron")) {
    return NextResponse.next();
  }

  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối — tải lại trang để đăng nhập" }, { status: 401 });
  // Renewed on every call, so a dashboard left open never runs out under its user.
  const res = NextResponse.next();
  res.cookies.set(ADMIN_COOKIE, signAdminSession(user), ADMIN_COOKIE_OPTS);
  return res;
}

export const config = {
  matcher: [
    "/api/admin/:path*",
    "/api/assign",
    "/api/assign/arm",
    "/api/assign/held",
    "/api/assign/log",
    "/api/assign/note-list",
    "/api/assign/status",
    "/api/client-bots/:path*",
    "/api/config/:path*",
    "/api/driver-list",
    "/api/driver-shifts",
    "/api/ft-plan",
    "/api/ft-plan/misa",
    "/api/idle/:path*",
    "/api/kqvt/:path*",
    "/api/leave-status/:path*",
    "/api/master-client-info/:path*",
    "/api/misa-sync/:path*",
    "/api/morning-issues",
    "/api/overtime/:path*",
    "/api/pay/corrections",
    "/api/pay/gas/:path*",
    "/api/pay/holidays",
    "/api/pay/parking",
    "/api/pay/shifts",
    "/api/pay/team",
    "/api/pharmacy/revenue-report",
    "/api/pickup-setup",
    "/api/schedule-job/:path*",
    "/api/shift-grid",
    "/api/sunday-roster",
    "/api/sunday-roster/post/:path*",
    "/api/tat/daily",
    "/api/tat/team",
  ],
};
