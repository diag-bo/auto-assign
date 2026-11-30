/**
 * Tiền gửi xe — /cham-cong's "Gửi Xe" tab. Driver id from the signed nv_session
 * cookie ONLY. Rules in lib/parking-fee.ts.
 *
 * Filed per PERSON: someone holding both a DC and a PT account files under the
 * DC one, and the trips and claims of both count (personAccounts).
 *
 * GET ?month=YYYY-MM → open payroll months, the places (every one with a recorded
 *   price, plus the un-priced ones the person visited), the times still claimable
 *   per place, and their past submissions (read only).
 * POST {month, request_id, lines} → `parking_submit` re-checks every line in one
 *   step with the save and refuses the whole submission while any line is invalid.
 *   Nothing already sent is changed; the same request_id is saved once.
 */
import { NextRequest, NextResponse } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import { sbRpc, sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { badLines, claimedTimes, toPlaces, openPayMonths,
  type ClientRow, type ParkingDeclaration, type ParkingLineInput, type ParkingPlace } from "@/lib/parking-fee";
import { loadParkingVisits } from "@/lib/parking-visits";
import { personAccounts } from "@/lib/pay-days";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

const EXPIRED = { ok: false, expired: true, error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = "select=customer_id,customer_name,address_line_1,parking_fee_vnd&is_active=eq.true";

async function loadPlaces(visitedIds: Iterable<string>): Promise<ParkingPlace[]> {
  const visited = [...visitedIds].filter((id) => UUID.test(id));
  // Chunked: a month's visited clients would not fit in one URL.
  const chunks: string[][] = [];
  for (let i = 0; i < visited.length; i += 100) chunks.push(visited.slice(i, i + 100));
  const rows = (await Promise.all([
    sbSelectAll<ClientRow>("master_clients", `${COLUMNS}&parking_fee_vnd=not.is.null`, "customer_id.asc"),
    ...chunks.map((ids) => sbSelectAll<ClientRow>("master_clients",
      `${COLUMNS}&parking_fee_vnd=is.null&customer_id=in.(${ids.join(",")})`, "customer_id.asc")),
  ])).flat();
  // Our own branches are never a paid parking a driver may propose.
  return toPlaces(rows.filter((r) => r.parking_fee_vnd != null || !/^BRA\s+-/.test(r.customer_name ?? "")));
}

function pickMonth(raw: unknown, today: string): string | null {
  const open = openPayMonths(today);
  if (raw == null || raw === "") return open[0];
  return typeof raw === "string" && open.includes(raw) ? raw : null;
}

export async function GET(req: NextRequest) {
  const s = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!s) return NextResponse.json(EXPIRED, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Hệ thống lưu trữ chưa được cấu hình." }, { status: 503 });
  const today = vnDate();
  const month = pickMonth(req.nextUrl.searchParams.get("month"), today);
  if (!month) return NextResponse.json({ ok: false, error: "Kỳ lương này đã đóng." }, { status: 400 });
  try {
    const who = await personAccounts(s);
    const [{ times, todayMissing, period }, history] = await Promise.all([
      loadParkingVisits(who.ids, month),
      sbSelectAll<ParkingDeclaration>("parking_fee_declarations",
        `select=id,lines,claimed_vnd,status,created_at,decision_note&driver_id=in.(${who.ids.join(",")})` +
        `&pay_month=eq.${month}&status=neq.withdrawn`, "id.desc"),
    ]);
    const places = await loadPlaces(times.keys());
    const claimed = claimedTimes(history);
    const left = Object.fromEntries([...times].map(([id, at]) => [id, Math.max(0, at.length - (claimed.get(id) ?? 0))]));
    return NextResponse.json({ ok: true, month, months: openPayMonths(today), period, places, left, today_missing: todayMissing, history });
  } catch (e) {
    console.error("[parking-fee] read:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không tải được dữ liệu. Thử lại sau." }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const s = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!s) return NextResponse.json(EXPIRED, { status: 401 });
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Hệ thống lưu trữ chưa được cấu hình." }, { status: 503 });
  const body = await req.json().catch(() => null) as { month?: unknown; lines?: unknown; request_id?: unknown } | null;
  const month = pickMonth(body?.month, vnDate());
  if (!month) return NextResponse.json({ ok: false, error: "Kỳ lương này đã đóng." }, { status: 400 });
  // A page opened before submissions became final sends no id.
  if (typeof body?.request_id !== "string" || !UUID.test(body.request_id)) {
    return NextResponse.json({ ok: false, error: "Vui lòng tải lại trang rồi gửi lại." }, { status: 400 });
  }

  try {
    const who = await personAccounts(s);
    const { times } = await loadParkingVisits(who.ids, month);
    const byId = new Map((await loadPlaces(times.keys())).map((p) => [p.id, p]));
    const bad = badLines(body.lines, byId);
    if (bad) return NextResponse.json({ ok: false, error: bad }, { status: 400 });
    const lines = (body.lines as ParkingLineInput[]).map((l) => ({
      place_id: l.place_id, name: byId.get(l.place_id)!.name, amount_vnd: l.amount_vnd, times: l.times,
    }));
    const done = await sbRpc<{ ok: boolean; pending?: number }>("parking_submit", {
      p_request: body.request_id, p_driver_id: who.owner.driver_id, p_ids: who.ids, p_name: who.owner.driver_name, p_month: month,
      p_lines: lines, p_visits: Object.fromEntries(lines.map((l) => [l.place_id, times.get(l.place_id)?.length ?? 0])),
    });
    if (!done.ok) return NextResponse.json({ ok: false, error: "Có điểm không hợp lệ. Vui lòng kiểm tra lại." }, { status: 400 });
    return NextResponse.json({ ok: true, claimed_vnd: lines.reduce((t, l) => t + l.amount_vnd * l.times, 0), pending: done.pending ?? 0 });
  } catch (e) {
    console.error("[parking-fee] write:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không gửi được. Thử lại sau." }, { status: 502 });
  }
}
