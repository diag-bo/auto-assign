import { NextRequest, NextResponse } from "next/server";
import { verifyLabcenterUser } from "@/lib/labcenter";
import { PHARMACY_COOKIE, PHARMACY_COOKIE_OPTS, PHARMACY_ROLES, pharmacyUser, signPharmacySession } from "@/lib/pharmacy-session";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

// /pharmacy → "Doanh thu" sign-in (lib/pharmacy-session.ts). Pharmacists and
// delivery admins only; the password is checked against Labcenter and never stored.

// GET — who is signed in (null = show the form); renews a live one.
export async function GET(req: NextRequest) {
  const user = pharmacyUser(req);
  const resp = NextResponse.json({ user });
  if (user) resp.cookies.set(PHARMACY_COOKIE, signPharmacySession(user), PHARMACY_COOKIE_OPTS);
  return resp;
}

// POST { email, password }
export async function POST(req: NextRequest) {
  const { email, password } = await req.json().catch(() => ({}));
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    return NextResponse.json({ error: "Nhập email và mật khẩu Labcenter" }, { status: 400 });
  }
  try {
    const found = await verifyLabcenterUser(email.trim(), password);
    if (!found) return NextResponse.json({ error: "Sai email hoặc mật khẩu Labcenter" }, { status: 401 });
    if (!found.roles.some((r) => PHARMACY_ROLES.includes(r))) {
      return NextResponse.json({ error: "Tài khoản Labcenter này không có quyền Dược sĩ" }, { status: 403 });
    }
    const user = { email: found.email, name: found.name };
    const resp = NextResponse.json({ user });
    resp.cookies.set(PHARMACY_COOKIE, signPharmacySession(user), PHARMACY_COOKIE_OPTS);
    return resp;
  } catch {
    return NextResponse.json({ error: "Không kết nối được Labcenter, thử lại sau" }, { status: 502 });
  }
}

// DELETE — sign out of the pharmacy tab only (a dashboard sign-in stays).
export async function DELETE() {
  const resp = NextResponse.json({ ok: true });
  resp.cookies.set(PHARMACY_COOKIE, "", { ...PHARMACY_COOKIE_OPTS, maxAge: 0 });
  return resp;
}
