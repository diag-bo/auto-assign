/**
 * Sign-in for the điều phối dashboard ("/"). Same Labcenter login and signed cookie
 * as /sales (sales-session.ts), its own cookie and kind, and only accounts holding
 * Labcenter's "delivery-admin" role get one (supervisor, 2026-12-03). The cookie is
 * checked on every dashboard-only API by src/proxy.ts; the page itself only shows
 * the login form.
 */
import type { NextRequest } from "next/server";
import { SALES_COOKIE_MAX_AGE, signUserToken, verifyUserToken, type SalesUser } from "./sales-session";

export const ADMIN_COOKIE = "admin_session";
export const ADMIN_ROLE = "delivery-admin";

export const ADMIN_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: SALES_COOKIE_MAX_AGE, // 7 days, renewed on every dashboard call
};

export const signAdminSession = (user: SalesUser) => signUserToken("admin", user);
export const verifyAdminSession = (token: string | undefined | null) => verifyUserToken("admin", token);
export const adminUser = (req: NextRequest) => verifyAdminSession(req.cookies.get(ADMIN_COOKIE)?.value);

/** Who did it, for run-log lines and records: the signed-in name, never a typed one. */
export function adminName(req: NextRequest): string {
  const u = adminUser(req);
  return u ? u.name || u.email : "";
}
