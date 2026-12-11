/**
 * Điều chỉnh job → "Gửi nhà xe" (lib/bus-parcel.ts): a run from D001 to a bus station
 * carrying supplies / results for a provincial PSC. Dashboard-only: behind the admin
 * gate (src/proxy.ts matches /api/admin/:path*).
 *
 *   GET   the bus stations, from the PSC tỉnh 3PL list (loadTplEntries: cached 5 min,
 *         the same read /psc-tinh already makes) plus Đà Nẵng's. Fetched once, when
 *         the mode is opened.
 *   POST  { tpl_uuid, contents[], detail, deadline, driver_id } → one Cartrack create
 *         (assigned at once when a driver is picked), one run-log line naming the admin.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminUser } from "@/lib/admin-session";
import { buildParcelJob, pscShort, type BusStop } from "@/lib/bus-parcel";
import { createJob, isDriverUnavailableError } from "@/lib/cartrack";
import { DANANG_PICKUP_ADDRESS, DANANG_PICKUP_NAME, DANANG_PICKUP_UUID, loadTplEntries } from "@/lib/psc-config";
import { acquireCreateLock, pushRunLog, releaseCreateLock } from "@/lib/smart-log-kv";
import { vnHoursMinutes, vnTimestamp } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 30;

async function busStops(): Promise<BusStop[]> {
  const entries = await loadTplEntries();
  const stops: BusStop[] = entries.map((e) => ({
    psc: pscShort(e.psc_tinh), tpl_uuid: e.tpl_uuid, tpl_name: e.tpl_name, address: e.address,
  }));
  stops.push({ psc: "DANANG", tpl_uuid: DANANG_PICKUP_UUID, tpl_name: DANANG_PICKUP_NAME, address: DANANG_PICKUP_ADDRESS });
  return stops;
}

export async function GET() {
  try {
    return NextResponse.json({ stops: await busStops() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return NextResponse.json({ error: `Không đọc được danh sách nhà xe: ${String(e).slice(0, 120)}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const b = await req.json().catch(() => null);
  let stops: BusStop[];
  try {
    stops = await busStops();
  } catch (e) {
    return NextResponse.json({ error: `Không đọc được danh sách nhà xe: ${String(e).slice(0, 120)}` }, { status: 502 });
  }
  const { hours, minutes } = vnHoursMinutes();
  const built = buildParcelJob({
    tpl_uuid: String(b?.tpl_uuid ?? ""),
    contents: Array.isArray(b?.contents) ? b.contents.map(String) : [],
    detail: String(b?.detail ?? ""),
    deadline: String(b?.deadline ?? ""),
    driver_id: String(b?.driver_id ?? ""),
  }, stops, hours * 60 + minutes);
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: 400 });

  // A double click must not book two runs; the lock lapses on its own (a second parcel
  // to the same station minutes later is rare, and the message says to wait).
  const lock = `busparcel:${built.stop.tpl_uuid}`;
  if (!(await acquireCreateLock(lock).catch(() => true))) {
    return NextResponse.json({ error: "Vừa tạo chuyến tới nhà xe này — đợi một lát rồi thử lại nếu cần thêm." }, { status: 409 });
  }

  const who = user.name || user.email;
  const res = await createJob(built.payload);
  if (!res.ok) {
    // Refused at create: nothing was booked, so a corrected retry need not wait.
    await releaseCreateLock(lock).catch(() => {});
    if (isDriverUnavailableError(res.body)) {
      return NextResponse.json({ error: "Tài xế này đang nghỉ / không nhận job lúc này. Chọn người khác hoặc bỏ trống để gán sau." }, { status: 422 });
    }
    const detail = typeof res.body === "object" ? JSON.stringify(res.body).slice(0, 200) : String(res.body);
    return NextResponse.json({ error: `Cartrack từ chối (${res.status}): ${detail}` }, { status: 502 });
  }
  const jobId: number | null = res.body?.data?.job_id ?? null;
  const assigned = !!res.body?.data?.delivery_driver_id;
  void pushRunLog([{
    ts: vnTimestamp(), level: "OK",
    msg: `[Nhà xe] Job ${jobId ?? "?"} - Tạo chuyến D001 → ${built.stop.tpl_name} (gửi ${built.stop.psc}): ${built.reference}` +
      `${assigned ? "" : " · chưa gán tài xế"} | ${who}`,
  }]);
  return NextResponse.json({ ok: true, job_id: jobId, reference: built.reference, assigned, by: who });
}
