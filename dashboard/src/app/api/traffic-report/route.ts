import { NextRequest, NextResponse } from "next/server";
import { getLiveDrivers, getTimelineRoutes, type Env } from "@/lib/cartrack";
import { NV_COOKIE, verifySession } from "@/lib/driver-session";
import { isFreshFix, positionOf } from "@/lib/cham-cong-geo";
import { sbInsert, sbPatch, sbSelect, supabaseConfigured } from "@/lib/supabase-rest";
import { vnDate } from "@/lib/time";
import { checkPhotos, currentLeg, mapsLink, phoneMapsLink, MAX_PHOTOS, type LegStop } from "@/lib/traffic-report";
import { cleanScore, type JamScore } from "@/lib/traffic-color";
import { proofUploadConfigured, uploadToCartrack, type UploadFile } from "@/lib/cartrack-files";

export const runtime = "nodejs";
export const maxDuration = 60;
export const preferredRegion = "sin1";

/**
 * POST /api/traffic-report — "Báo kẹt xe" (lib/traffic-report.ts).
 *
 * The driver comes from the nv_session cookie only, never the body. The server works
 * out the leg (where they last were → the next place on their Cartrack route) and
 * takes the Cartrack app's last fix — the page asks the browser for nothing, as with
 * one-tap chấm công (2026-12-07). Two Cartrack reads, no billed API.
 *
 * A second tap on the same leg (same "from") updates that report — taps + 1, the
 * newest position, and the destination if the driver picked another — so a driver
 * tapping again in a long jam is one report, not ten. Body: { to_stop_id? } to say
 * the leg goes to another place still ahead than the one the route lists next.
 *
 * A stale or missing fix does not refuse the report: the time and the leg are the
 * evidence; the position is stored with its age and the page offers to refresh it.
 *
 * PUT { report_id, files } — the driver's screenshots of Google Maps on their own
 * phone (the page opens it with phoneMapsLink), uploaded to Cartrack as public proof
 * links (lib/cartrack-files.ts) and added to the report's photo_urls. `jam` carries,
 * per file, the traffic colours the phone read off it ({red, orange} % of the route,
 * lib/traffic-color.ts), stored in photo_jam beside each link. Only the
 * driver's own report of today; at most MAX_PHOTOS in all.
 */

const TABLE = "traffic_reports";

type Row = {
  id: number; taps: number; reported_at: string;
  to_stop_id: number | null; to_name: string | null; to_lat: number | null; to_lon: number | null;
  driver_lat: number | null; driver_lon: number | null; photo_urls: string[] | null;
};
const COLS = "id,taps,reported_at,to_stop_id,to_name,to_lat,to_lon,driver_lat,driver_lon,photo_urls";

const vnIso = (local19: string) => `${local19.replace(" ", "T")}+07:00`;

export async function POST(req: NextRequest) {
  const env = (req.nextUrl.searchParams.get("env") ?? "prod") as Env;
  const s = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!s) return NextResponse.json({ expired: true, error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as { to_stop_id?: unknown };
  const wantTo = Number.isSafeInteger(body.to_stop_id) ? Number(body.to_stop_id) : null;
  const today = vnDate();

  const [routes, live] = await Promise.all([
    getTimelineRoutes(today, env).catch(() => null),
    getLiveDrivers(env).catch(() => null),
  ]);
  if (!routes) return NextResponse.json({ error: "Không đọc được chuyến từ Cartrack, vui lòng thử lại." }, { status: 502 });

  const route = routes.find((r) => r?.routeId === `driver_${s.driver_id}`);
  const leg = currentLeg(route?.orderedStops ?? []);
  let to: LegStop | null = leg.to;
  if (wantTo != null) {
    const picked = [leg.to, ...leg.ahead].find((x) => x?.stop_id === wantTo);
    if (!picked) return NextResponse.json({ error: "Điểm đến này không còn trong chuyến của bạn." }, { status: 409 });
    to = picked;
  }
  if (!to) {
    return NextResponse.json({ reason: "no_trip", error: "Không thấy chuyến nào đang chạy của bạn trên Cartrack, nên chưa ghi được. Nếu bạn đang đi giao nhận, báo điều phối." }, { status: 409 });
  }

  const now = new Date();
  const pos = live ? positionOf(live.find((d) => d.deliveryDriverId === s.driver_id), now) : { ok: false as const, reason: "no_position" as const };
  const fresh = isFreshFix(pos);
  const driver = pos.ok ? pos.pos : null;
  const ageS = pos.ok ? pos.age_s : null;

  const from = leg.from;
  const fromKey = from?.stop_id ?? 0;
  const values = {
    driver_name: s.driver_name,
    last_reported_at: now.toISOString(),
    from_stop_id: from?.stop_id ?? null, from_job_id: from?.job_id ?? null, from_name: from?.name ?? null,
    from_lat: from?.lat ?? null, from_lon: from?.lon ?? null, from_at: from ? vnIso(from.at) : null,
  };
  const toValues = { to_stop_id: to.stop_id, to_job_id: to.job_id, to_name: to.name, to_lat: to.lat, to_lon: to.lon };
  // No fix now: keep the one an earlier tap stored rather than blank it.
  const posValues = driver ? { driver_lat: driver.lat, driver_lon: driver.lon, position_age_s: ageS } : {};

  const filter = `driver_id=eq.${s.driver_id}&report_date=eq.${today}&from_key=eq.${fromKey}`;
  let saved: Row | null = null;
  try {
    const [existing] = await sbSelect<Row>(TABLE, `select=${COLS}&${filter}&limit=1`);
    if (existing) {
      // A repeat tap keeps a destination the driver picked earlier, unless they pick again.
      const keepTo = wantTo == null && existing.to_stop_id != null && existing.to_stop_id !== to.stop_id;
      [saved] = await sbPatch<Row>(TABLE, `id=eq.${existing.id}`, { ...values, ...(keepTo ? {} : toValues), ...posValues, taps: existing.taps + (wantTo != null ? 0 : 1) });
    } else {
      try {
        await sbInsert(TABLE, [{ ...values, ...toValues, ...posValues, driver_id: s.driver_id, report_date: today, reported_at: now.toISOString(), taps: 1 }]);
        [saved] = await sbSelect<Row>(TABLE, `select=${COLS}&${filter}&limit=1`);
      } catch {
        // Two taps at once: the other one inserted. Count this one on it.
        const [row] = await sbSelect<Row>(TABLE, `select=${COLS}&${filter}&limit=1`);
        if (row) [saved] = await sbPatch<Row>(TABLE, `id=eq.${row.id}`, { ...values, ...toValues, ...posValues, taps: row.taps + 1 });
      }
    }
  } catch (e) {
    console.error("[traffic-report] save:", e instanceof Error ? e.message : e);
  }
  if (!saved) return NextResponse.json({ error: "Chưa lưu được báo kẹt xe, vui lòng thử lại." }, { status: 502 });

  const at = new Date(saved.reported_at).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });
  return NextResponse.json({
    ok: true,
    id: saved.id,
    taps: saved.taps,
    photos: saved.photo_urls?.length ?? 0,
    first_at: at,
    from: from ? { name: from.name } : null,
    to: { stop_id: saved.to_stop_id ?? to.stop_id, name: saved.to_name ?? to.name },
    // Other places still ahead: "not going there? pick the right one".
    ahead: [leg.to, ...leg.ahead].filter((x): x is LegStop => !!x && x.stop_id !== (saved!.to_stop_id ?? to!.stop_id)).map((x) => ({ stop_id: x.stop_id, name: x.name })),
    position: driver ? (fresh ? "fresh" : "stale") : "none",
    position_age_min: ageS != null ? Math.round(ageS / 60) : null,
    map_link: mapsLink(from, { lat: saved.to_lat, lon: saved.to_lon }, { lat: saved.driver_lat, lon: saved.driver_lon }),
    // Opens Google Maps on the phone with live traffic to the next stop, to screenshot.
    phone_maps_link: phoneMapsLink({ lat: saved.to_lat, lon: saved.to_lon }),
  });
}

export async function PUT(req: NextRequest) {
  const s = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!s) return NextResponse.json({ expired: true, error: "Phiên đăng nhập đã hết hạn." }, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  if (!proofUploadConfigured()) return NextResponse.json({ error: "Chưa cấu hình nơi lưu ảnh." }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { report_id?: unknown; files?: unknown; jam?: unknown } | null;
  const id = Number(body?.report_id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Thiếu lần báo kẹt xe." }, { status: 400 });

  // Own report, today only: the driver id comes from the cookie, never the body.
  const [row] = await sbSelect<{ id: number; photo_urls: string[] | null; photo_jam: (JamScore | null)[] | null }>(TABLE,
    `select=id,photo_urls,photo_jam&id=eq.${id}&driver_id=eq.${s.driver_id}&report_date=eq.${vnDate()}&limit=1`).catch(() => []);
  if (!row) return NextResponse.json({ error: "Không tìm thấy lần báo kẹt xe này (chỉ gửi ảnh trong ngày)." }, { status: 404 });
  const have = row.photo_urls ?? [];
  const bad = checkPhotos(body?.files, have.length);
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });

  let links: string[];
  try {
    links = await uploadToCartrack(body!.files as UploadFile[]);
  } catch (e) {
    console.error("[traffic-report] upload:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Chưa tải được ảnh lên, vui lòng thử lại." }, { status: 502 });
  }
  const all = [...have, ...links].slice(0, MAX_PHOTOS);
  // Traffic colours the phone read off each screenshot (lib/traffic-color.ts), kept
  // index for index with photo_urls; a missing or malformed one is null.
  const sent = Array.isArray(body?.jam) ? body!.jam : [];
  const oldJam = have.map((_, i) => cleanScore(row.photo_jam?.[i]));
  const jam = [...oldJam, ...links.map((_, i) => cleanScore(sent[i]))].slice(0, MAX_PHOTOS);
  try {
    await sbPatch(TABLE, `id=eq.${row.id}&driver_id=eq.${s.driver_id}`, { photo_urls: all, photo_jam: jam });
  } catch (e) {
    console.error("[traffic-report] save photos:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Đã tải ảnh nhưng chưa lưu được, vui lòng thử lại." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, photos: all.length, jam });
}
