/**
 * Overtime requests waiting for approval in MISA, each with the evidence the
 * dashboard holds for its hours (lib/overtime.ts). READ ONLY: approving
 * is /api/overtime/approve.
 *
 * The list comes from `misa_overtime_snapshot`, which the morning MISA sync
 * writes while its session is open — so opening the tab costs no browser login.
 * `?live=1` ("Tải lại") logs into MISA here (~20–40 s) and replaces the copy;
 * with no copy yet, the first read goes live too. Checks always run on read, so
 * the evidence is current even when the list is from the morning. Like
 * /api/pay/team this carries no auth of its own — it follows the dashboard's
 * posture.
 */
import { NextRequest, NextResponse } from "next/server";
import { readMisaOvertime } from "@/lib/misa-native";
import { sbSelect, supabaseConfigured } from "@/lib/supabase-rest";
import { reviewRequests, type MisaRow } from "@/lib/overtime-review";

export const runtime = "nodejs";
export const maxDuration = 120;
export const preferredRegion = "sin1";

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ error: "Supabase chưa cấu hình" }, { status: 503 });
  let rows: MisaRow[] | null = null;
  let fetchedAt = new Date().toISOString();
  if (req.nextUrl.searchParams.get("live") !== "1") {
    const [snap] = await sbSelect<{ rows: MisaRow[]; fetched_at: string }>("misa_overtime_snapshot", "select=rows,fetched_at&id=eq.pending");
    if (snap) { rows = snap.rows; fetchedAt = snap.fetched_at; }
  }
  if (!rows) {
    try {
      rows = await readMisaOvertime(); // also replaces the saved copy
    } catch (e) {
      return NextResponse.json({ error: `Không đọc được MISA: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
    }
  }
  return NextResponse.json({ fetched_at: fetchedAt, requests: await reviewRequests(rows) });
}
