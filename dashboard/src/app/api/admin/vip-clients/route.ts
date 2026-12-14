/**
 * Master Setup → "Khách VIP" (lib/vip-sla.ts). Dashboard-only: behind the admin gate
 * (src/proxy.ts matches /api/admin/:path*). Read on tab open only, no polling.
 *
 *   GET     the rules, the client list to pick from (masterChoices, already cached)
 *           and the alerts sent in the last 7 days.
 *   POST    { customer_id, pickup_within_min, dropoff_within_min, note } — add or edit.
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
const missingTable = (e: unknown) => /vip_(clients|breaches)|42P01|PGRST205/.test(String(e));

export async function GET() {
  try {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const [rules, breaches, { locations }] = await Promise.all([
      sbSelect<VipRule>("vip_clients", "select=*&order=customer_name.asc&limit=1000"),
      sbSelect<Record<string, unknown>>("vip_breaches", `select=*&alerted_at=gte.${since}&order=alerted_at.desc&limit=200`),
      masterChoices(),
    ]);
    return NextResponse.json({ rules, breaches, clients: locations }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (missingTable(e)) {
      return NextResponse.json({ error: "Chưa có bảng vip_clients trên Supabase — cần chạy migration 20261214120000_vip_clients.sql", setup: true }, { status: 503 });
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
  if (pickup === undefined || dropoff === undefined) {
    return NextResponse.json({ error: "Số phút phải là số nguyên từ 5 đến 720" }, { status: 400 });
  }
  if (pickup == null && dropoff == null) return NextResponse.json({ error: "Điền ít nhất một mốc: lấy mẫu hoặc giao" }, { status: 400 });
  try {
    // The name comes from the master list, never from the body.
    const { locations } = await masterChoices();
    const client = locations.find((l) => l.id === customerId);
    if (!client) return NextResponse.json({ error: "Không thấy khách này trong Master Client Info (hoặc đã ngừng)" }, { status: 400 });
    const note = String(b?.note ?? "").trim().slice(0, 300) || null;
    await sbUpsert("vip_clients", [{
      customer_id: customerId, customer_name: client.name, pickup_within_min: pickup, dropoff_within_min: dropoff,
      note, updated_by: user, updated_at: new Date().toISOString(),
    }], "customer_id");
    bustVipRules();
    await pushRunLog([{ ts: vnTimestamp(), level: "INFO",
      msg: `⭐ VIP ${client.name}: lấy mẫu ${pickup ?? "—"} phút, giao ${dropoff ?? "—"} phút — ${user}` }]).catch(() => {});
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
