/**
 * The switch for the office phone that places Grab orders by itself (scripts/grab-phone/).
 * Dashboard-only (src/proxy.ts matches /api/admin/:path*).
 *
 *   PUT { enabled } → on: every new "waiting" request becomes a real, paid order.
 *                     off: the phone finishes the order it is on, then takes no more.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbPatch } from "@/lib/supabase-rest";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

export async function PUT(req: NextRequest) {
  const who = adminName(req);
  if (!who) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const enabled = (await req.json().catch(() => null))?.enabled;
  if (typeof enabled !== "boolean") return NextResponse.json({ error: "Thiếu enabled" }, { status: 400 });
  try {
    // No token means no phone has been set up, so there is nothing to switch on.
    const [row] = await sbPatch<{ enabled: boolean }>("grab_phone", `id=eq.1${enabled ? "&token_hash=not.is.null" : ""}`, {
      enabled, changed_by: who, changed_at: new Date().toISOString(),
    });
    if (!row) return NextResponse.json({ error: "Chưa cài điện thoại đặt Grab." }, { status: 409 });
    return NextResponse.json({ enabled: row.enabled });
  } catch (e) {
    return NextResponse.json({ error: `Không lưu được: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}
