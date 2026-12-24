/**
 * Master Setup → "Khách VIP" (lib/vip-sla.ts). Dashboard-only: behind the admin gate
 * (src/proxy.ts matches /api/admin/:path*). Read on tab open only, no polling.
 *
 *   GET     the rules, the client list to pick from (masterChoices, already cached)
 *           the alerts sent in the last 7 days, and per client how many of the last
 *           30 days' trips reached the lab in time (vip_lab_trips).
 *   POST    { customer_id, pickup_within_min, dropoff_within_min, psc_leave_within_min, lab_within_min, note } — add or edit.
 *   DELETE  ?customer_id=
 */
import { NextRequest, NextResponse } from "next/server";
import { adminUser } from "@/lib/admin-session";
import { masterChoices } from "@/lib/master-choices";
import { pushRunLog } from "@/lib/smart-log-kv";
import { sbDelete, sbSelect, sbUpsert } from "@/lib/supabase-rest";
import { bustVipRules, parseLimit, type VipRule } from "@/lib/vip-sla";
import { vnTimestamp } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missingTable = (e: unknown) => /vip_(clients|breaches|lab_trips)|42P01|PGRST205/.test(String(e));

export async function GET() {
  try {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const month = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const [rules, breaches, trips, { locations }] = await Promise.all([
      sbSelect<VipRule>("vip_clients", "select=*&order=customer_name.asc&limit=1000"),
      sbSelect<Record<string, unknown>>("vip_breaches", `select=*&alerted_at=gte.${since}&order=alerted_at.desc&limit=200`),
      sbSelect<{ customer_id: string; requested_at: string; lab_at: string }>("vip_lab_trips", `select=customer_id,requested_at,lab_at&requested_at=gte.${month}&limit=1000`),
      masterChoices(),
    ]);
    // Judged against today's limit, so changing a limit shows at once what it would have given.
    const onTime: Record<string, { ok: number; total: number; avg_min: number }> = {};
    for (const r of rules) {
      const mins = trips.filter((t) => t.customer_id === r.customer_id).map((t) => (Date.parse(t.lab_at) - Date.parse(t.requested_at)) / 60_000);
      if (r.lab_within_min && mins.length) onTime[r.customer_id] = {
        ok: mins.filter((m) => m <= r.lab_within_min!).length, total: mins.length, avg_min: Math.round(mins.reduce((a, b) => a + b, 0) / mins.length),
      };
    }
    return NextResponse.json({ rules, breaches, onTime, clients: locations }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (missingTable(e)) {
      return NextResponse.json({ error: "Chưa đủ bảng Khách VIP trên Supabase — cần chạy migration 20261214120000_vip_clients.sql và 20261224100000_vip_lab_tracking.sql", setup: true }, { status: 503 });
    }
    return NextResponse.json({ error: `Không đọc được danh sách VIP: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const b = await req.json().catch(() => null);
  const customerId = String(b?.customer_id ?? "").trim();
  if (!UUID.test(customerId)) return NextResponse.json({ error: "Chọn khách hàng trong danh sách" }, { status: 400 });
  const pickup = parseLimit(b?.pickup_within_min);
  const dropoff = parseLimit(b?.dropoff_within_min);
  const pscLeave = parseLimit(b?.psc_leave_within_min);
  const lab = parseLimit(b?.lab_within_min);
  if (pickup === undefined || dropoff === undefined || pscLeave === undefined || lab === undefined) {
    return NextResponse.json({ error: "Số phút phải là số nguyên từ 5 đến 720" }, { status: 400 });
  }
  if (pickup == null && dropoff == null && pscLeave == null && lab == null) return NextResponse.json({ error: "Điền ít nhất một mốc" }, { status: 400 });
  try {
    // The name comes from the master list, never from the body.
    const { locations } = await masterChoices();
    const client = locations.find((l) => l.id === customerId);
    if (!client) return NextResponse.json({ error: "Không thấy khách này trong Master Client Info (hoặc đã ngừng)" }, { status: 400 });
    const note = String(b?.note ?? "").trim().slice(0, 300) || null;
    await sbUpsert("vip_clients", [{
      customer_id: customerId, customer_name: client.name, pickup_within_min: pickup, dropoff_within_min: dropoff,
      psc_leave_within_min: pscLeave, lab_within_min: lab,
      note, updated_by: user, updated_at: new Date().toISOString(),
    }], "customer_id");
    bustVipRules();
    await pushRunLog([{ ts: vnTimestamp(), level: "INFO",
      msg: `⭐ VIP ${client.name}: lấy mẫu ${pickup ?? "—"} phút, giao ${dropoff ?? "—"} phút, rời PSC ${pscLeave ?? "—"} phút, tới lab ${lab ?? "—"} phút — ${user}` }]).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: `Không lưu được: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const customerId = req.nextUrl.searchParams.get("customer_id") ?? "";
  if (!UUID.test(customerId)) return NextResponse.json({ error: "Thiếu khách hàng" }, { status: 400 });
  try {
    await sbDelete("vip_clients", `customer_id=eq.${customerId}`);
    bustVipRules();
    await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `⭐ Bỏ VIP ${customerId} — ${user}` }]).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: `Không xoá được: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}
