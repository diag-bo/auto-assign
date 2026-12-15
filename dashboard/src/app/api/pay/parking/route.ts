/**
 * Lương → "Gửi xe". Rules in lib/parking-fee.ts.
 *
 *   GET  ?month=YYYY-MM  every submission of that payroll period; a waiting one
 *                        carries the visit times behind it. `waiting` = months
 *                        holding something to decide.
 *   POST {action:"approve", id, fee}    records the new place's price and accepts
 *                        every waiting claim there within it
 *        {action:"reject", id, note}    also cancels an accepted submission; its
 *                        visits become claimable again
 *        {action:"add_visit", month, driver_id, place_id, date, note}
 *                        a visit our records missed (no completed Cartrack stop):
 *                        it counts in parking_visits from then on, so the driver
 *                        can claim it on their own form
 *        {action:"remove_visit", visit_id}
 *   GET  ?options=1      the drivers and places the add-visit form picks from,
 *                        read only when that form is opened
 *
 * Same auth posture as /api/pay/corrections (the dashboard has none).
 */
import { NextRequest, NextResponse } from "next/server";
import { sbDelete, sbInsertOne, sbRpc, sbSelect, sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { adminName } from "@/lib/admin-session";
import { runningPayMonth } from "@/lib/pay-period";
import { peopleAccounts } from "@/lib/pay-days";
import { loadParkingVisits, loadPlaceRows } from "@/lib/parking-visits";
import { extraVisitProblem, payrollPeriod, pooledVisits, shortName, toPlaces, type ClientRow, type ExtraVisit, type ParkingDeclaration } from "@/lib/parking-fee";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 30;
export const preferredRegion = "sin1";

const REFUSED: Record<string, string> = {
  stale: "Phiếu đã được xử lý — tải lại.",
  note: "Ghi lý do để tài xế biết.",
  fee: "Nhập giá gửi xe 1 lần.",
  price: "Giá của điểm này thấp hơn giá tài xế khai — từ chối để tài xế gửi lại.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Roster = { driver_id: string; first_name: string | null; last_name: string | null };
const fullName = (r: Roster) => `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim();

/** The add-visit form's lists: active drivers, and one entry per building (samePlace). */
async function options() {
  const [roster, { rows, place }] = await Promise.all([
    sbSelectAll<Roster>("master_drivers", "select=driver_id,first_name,last_name&is_active=eq.true", "driver_id.asc"),
    loadPlaceRows([]),
  ]);
  return NextResponse.json({
    ok: true,
    drivers: roster.map((r) => ({ driver_id: r.driver_id, driver_name: fullName(r) })).filter((d) => d.driver_name)
      .sort((a, b) => a.driver_name.localeCompare(b.driver_name, "vi")),
    places: toPlaces(rows.filter((r) => place.get(r.customer_id) === r.customer_id)),
  });
}

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  if (req.nextUrl.searchParams.get("options") === "1") {
    try { return await options(); } catch (e) {
      console.error("[pay/parking] options:", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: "Không tải được danh sách tài xế / điểm." }, { status: 502 });
    }
  }
  const month = req.nextUrl.searchParams.get("month") || runningPayMonth(vnDate());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ ok: false, error: "month phải có dạng YYYY-MM" }, { status: 400 });
  try {
    const { from, to } = payrollPeriod(month);
    const [rows, waitingRows, extra] = await Promise.all([
      sbSelectAll<ParkingDeclaration>("parking_fee_declarations",
        `select=id,driver_id,driver_name,pay_month,lines,claimed_vnd,status,created_at,decided_at,decision_note&pay_month=eq.${month}&status=neq.withdrawn`, "id.desc"),
      sbSelectAll<{ pay_month: string }>("parking_fee_declarations", "select=pay_month&status=eq.pending", "id.asc"),
      sbSelectAll<ExtraVisit>("parking_extra_visits", `select=*&visit_date=gte.${from}&visit_date=lte.${to}`, "id.desc")
        .catch(() => null), // before the migration: the rest of the tab still works
    ]);
    const pending = rows.filter((r) => r.status === "pending");
    const people = [...new Map(pending.map((r) => [r.driver_id, r])).values()];
    const accounts = people.length ? await peopleAccounts(people) : [];
    const visits = new Map(await Promise.all(people.map(async (p, i) =>
      [p.driver_id, await loadParkingVisits(accounts[i].ids, month)] as const)));
    const ids = [...new Set(pending.map((r) => r.lines[0].place_id))];
    const places = ids.length === 0 ? [] : await sbSelectAll<ClientRow>("master_clients",
      `select=customer_id,customer_name,address_line_1,parking_fee_vnd&customer_id=in.(${ids.join(",")})`, "customer_id.asc");
    const byId = new Map(places.map((p) => [p.customer_id, p]));
    // A building's records are one place (samePlace): its visits are all of theirs.
    const { place } = pending.length ? await loadPlaceRows([...visits.values()].flatMap((v) => [...v.times.keys()]))
      : { place: new Map<string, string>() };
    const pooled = new Map([...visits].map(([d, v]) => [d, pooledVisits(v.times, place)]));
    const waiting: Record<string, number> = {};
    for (const w of waitingRows) waiting[w.pay_month] = (waiting[w.pay_month] ?? 0) + 1;
    return NextResponse.json({
      ok: true, month, waiting, extra,
      rows: rows.map((r) => {
        if (r.status !== "pending") return r;
        const p = byId.get(r.lines[0].place_id), v = visits.get(r.driver_id);
        return { ...r, evidence: {
          address: p?.address_line_1 ?? "", fee_vnd: p?.parking_fee_vnd ?? null,
          visits: pooled.get(r.driver_id)?.get(r.lines[0].place_id) ?? v?.times.get(r.lines[0].place_id) ?? [], today_missing: !!v?.todayMissing,
        } };
      }),
    });
  } catch (e) {
    console.error("[pay/parking] read:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không tải được danh sách gửi xe." }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.action === "add_visit" || body?.action === "remove_visit") return extraVisit(req, body);
  const action = body?.action, id = Number(body?.id);
  if ((action !== "approve" && action !== "reject") || !Number.isSafeInteger(id) || id < 1) {
    return NextResponse.json({ ok: false, error: "Thao tác không hợp lệ." }, { status: 400 });
  }
  const fee = action === "approve" ? Number(body?.fee) : null;
  if (fee != null && (!Number.isInteger(fee) || fee <= 0 || fee > 1_000_000)) {
    return NextResponse.json({ ok: false, error: REFUSED.fee }, { status: 400 });
  }
  try {
    const done = await sbRpc<{ ok: boolean; reason?: string; others?: number }>("parking_decide", {
      p_id: id, p_action: action, p_note: typeof body?.note === "string" ? body.note.slice(0, 500) : "", p_fee: fee,
    });
    if (!done.ok) {
      return NextResponse.json({ ok: false, error: REFUSED[done.reason ?? ""] ?? "Không lưu được." }, { status: done.reason === "stale" ? 409 : 400 });
    }
    return NextResponse.json({ ok: true, others: done.others ?? 0 });
  } catch (e) {
    console.error("[pay/parking] write:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không lưu được. Thử lại sau." }, { status: 502 });
  }
}

async function extraVisit(req: NextRequest, body: Record<string, unknown>) {
  try {
    if (body.action === "remove_visit") {
      const id = Number(body.visit_id);
      if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ ok: false, error: "Thao tác không hợp lệ." }, { status: 400 });
      await sbDelete("parking_extra_visits", `id=eq.${id}`);
      return NextResponse.json({ ok: true });
    }
    const month = typeof body.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.month) ? body.month : "";
    const driverId = String(body.driver_id ?? ""), placeId = String(body.place_id ?? "");
    if (!month || !UUID.test(driverId) || !UUID.test(placeId)) {
      return NextResponse.json({ ok: false, error: "Chọn tài xế và điểm." }, { status: 400 });
    }
    const problem = extraVisitProblem(body.date, body.note, month, vnDate());
    if (problem) return NextResponse.json({ ok: false, error: problem }, { status: 400 });
    const [[driver], [client]] = await Promise.all([
      sbSelect<Roster>("master_drivers", `select=driver_id,first_name,last_name&driver_id=eq.${driverId}`),
      sbSelect<ClientRow>("master_clients", `select=customer_id,customer_name,address_line_1,parking_fee_vnd&customer_id=eq.${placeId}`),
    ]);
    if (!driver || !client) return NextResponse.json({ ok: false, error: "Không tìm thấy tài xế hoặc điểm — tải lại." }, { status: 400 });
    const made = await sbInsertOne<ExtraVisit>("parking_extra_visits", {
      driver_id: driverId, driver_name: fullName(driver), place_id: placeId,
      place_name: shortName(client.customer_name ?? ""), visit_date: body.date,
      note: String(body.note).trim(), added_by: adminName(req),
    });
    return NextResponse.json({ ok: true, visit: made });
  } catch (e) {
    console.error("[pay/parking] extra visit:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không lưu được. Thử lại sau." }, { status: 502 });
  }
}
