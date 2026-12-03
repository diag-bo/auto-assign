import { NextRequest, NextResponse } from "next/server";
import { verifyLabcenterUser } from "@/lib/labcenter";
import { ADMIN_COOKIE, ADMIN_COOKIE_OPTS, ADMIN_ROLE, adminUser, signAdminSession } from "@/lib/admin-session";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

// GET — who is signed in to the dashboard (null = show the login form); renews a live one.
export async function GET(req: NextRequest) {
  const user = adminUser(req);
  const resp = NextResponse.json({ user });
  if (user) resp.cookies.set(ADMIN_COOKIE, signAdminSession(user), ADMIN_COOKIE_OPTS);
  return resp;
}

// POST { email, password } — checked against Labcenter, never stored. Only "delivery-admin".
export async function POST(req: NextRequest) {
  const { email, password } = await req.json().catch(() => ({}));
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return NextResponse.json({ error: "Nhập email và mật khẩu Labcenter" }, { status: 400 });
  }
  try {
    const found = await verifyLabcenterUser(email.trim(), password);
    if (!found) return NextResponse.json({ error: "Sai email hoặc mật khẩu Labcenter" }, { status: 401 });
    if (!found.roles.includes(ADMIN_ROLE)) {
      return NextResponse.json({ error: "Tài khoản Labcenter này không có quyền Delivery Admin" }, { status: 403 });
    }
    const user = { email: found.email, name: found.name };
    const resp = NextResponse.json({ user });
    resp.cookies.set(ADMIN_COOKIE, signAdminSession(user), ADMIN_COOKIE_OPTS);
    return resp;
  } catch {
    return NextResponse.json({ error: "Không kết nối được Labcenter, thử lại sau" }, { status: 502 });
  }
}

// DELETE — sign out
export async function DELETE() {
  const resp = NextResponse.json({ ok: true });
  resp.cookies.set(ADMIN_COOKIE, "", { ...ADMIN_COOKIE_OPTS, maxAge: 0 });
  return resp;
}
