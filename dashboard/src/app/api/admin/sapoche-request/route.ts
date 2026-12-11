/**
 * Điều chỉnh job → "Yêu cầu Sapoche" (lib/sapoche-request.ts). Dashboard-only: behind
 * the admin gate (src/proxy.ts matches /api/admin/:path*).
 *
 *   GET  ?q=…   clients linked to a Labcenter location, accent-insensitive (≥2 chars).
 *               The list is one Supabase read per instance per 5 minutes, searched here.
 *   POST { location_id, phone, note, expected_at }  creates the Labcenter delivery
 *               request with the service login and records the signed-in admin.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminUser } from "@/lib/admin-session";
import { appendSapocheLog } from "@/lib/action-log";
import { indexCustomer, rankCustomers, type Indexed } from "@/lib/customer-search";
import { codeLabel } from "@/lib/place-label";
import { buildRequestBody, createSapocheRequest } from "@/lib/sapoche-request";
import { acquireCreateLock, pushRunLog, releaseCreateLock } from "@/lib/smart-log-kv";
import { sbSelect } from "@/lib/supabase-rest";
import { vnTimestamp } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

interface Place extends Indexed {
  location_id: number;
  client_code: string | null;
  phone: string | null;
  dropoff: string | null;
}

const TTL_MS = 5 * 60_000;
let cache: { at: number; byLocation: Map<number, Place> } | null = null;

async function places(): Promise<Map<number, Place>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.byLocation;
  type Row = { customer_id: string; customer_name: string | null; address_line_1: string | null; contact_number: string | null;
    labcenter_location_id: number | null; client_code: string | null; default_dropoff_name: string | null };
  const rows = await sbSelect<Row>("master_clients_read",
    "select=customer_id,customer_name,address_line_1,contact_number,labcenter_location_id,client_code,default_dropoff_name" +
    "&is_active=eq.true&labcenter_location_id=not.is.null&limit=5000");
  const byLocation = new Map<number, Place>();
  for (const r of rows) {
    if (!r.customer_name || !r.labcenter_location_id) continue;
    byLocation.set(Number(r.labcenter_location_id), {
      ...indexCustomer({ customer_id: r.customer_id, customer_name: codeLabel(r.customer_name), address_line_1: r.address_line_1 }),
      location_id: Number(r.labcenter_location_id), client_code: r.client_code, phone: r.contact_number,
      dropoff: r.default_dropoff_name,
    });
  }
  cache = { at: Date.now(), byLocation };
  return byLocation;
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  if (q.trim().length < 2) return NextResponse.json({ places: [] });
  try {
    const all = await places();
    const byCustomer = new Map([...all.values()].map((p) => [p.customer_id, p]));
    // A bare Labcenter location id or client code finds that place directly.
    const exact = /^\d+$/.test(q.trim())
      ? [...all.values()].filter((p) => p.location_id === Number(q.trim()) || p.client_code === q.trim()).slice(0, 15) : [];
    const hits = exact.length ? exact : rankCustomers(all.values(), q).map((c) => byCustomer.get(c.customer_id)!).filter(Boolean);
    return NextResponse.json({
      places: hits.map((p) => ({ location_id: p.location_id, customer_id: p.customer_id, name: p.customer_name,
        address: p.address_line_1, client_code: p.client_code, phone: p.phone, dropoff: p.dropoff })),
    });
  } catch (e) {
    return NextResponse.json({ error: `Không đọc được danh sách khách: ${String(e).slice(0, 120)}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const b = await req.json().catch(() => null);
  const built = buildRequestBody({
    location_id: Number(b?.location_id), phone: String(b?.phone ?? ""), note: String(b?.note ?? ""), expected_at: String(b?.expected_at ?? ""),
  });
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: 400 });

  const place = (await places().catch(() => null))?.get(built.body.from_location_id);
  if (!place) return NextResponse.json({ error: "Điểm này không có trong Master (hoặc chưa liên kết Labcenter)" }, { status: 400 });

  // A double click must not make two requests; the lock lapses on its own.
  const lock = `sapoche:${place.location_id}`;
  if (!(await acquireCreateLock(lock).catch(() => true))) {
    return NextResponse.json({ error: "Vừa tạo yêu cầu cho điểm này — đợi một lát rồi thử lại nếu cần thêm." }, { status: 409 });
  }

  const who = user.name || user.email;
  let r;
  try {
    r = await createSapocheRequest(built.body);
  } catch (e) {
    return NextResponse.json({ error: `Không gửi được tới Labcenter: ${String(e).slice(0, 160)} — kiểm tra Sapoche trước khi tạo lại` }, { status: 502 });
  }
  // Labcenter answered "no": nothing was created, so a corrected retry need not wait.
  if (!r.ok) {
    await releaseCreateLock(lock).catch(() => {});
    return NextResponse.json({ error: r.error }, { status: r.status });
  }

  const ts = vnTimestamp();
  const code = r.created.code ?? r.created.id ?? "?";
  await Promise.allSettled([
    appendSapocheLog([ts, who, null, null, user.email, r.created.code, r.created.id, place.customer_name, place.location_id,
      built.body.from_phone, built.body.expected_delivery_at, built.body.note || null]),
    pushRunLog([{ ts, level: "INFO", msg: `Sapoche ${code} - Tạo yêu cầu lấy mẫu | ${place.customer_name} | ${who}` }]),
  ]);
  return NextResponse.json({ ok: true, ...r.created, place: place.customer_name, by: who });
}
