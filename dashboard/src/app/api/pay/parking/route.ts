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
 *
 * Same auth posture as /api/pay/corrections (the dashboard has none).
 */
import { NextRequest, NextResponse } from "next/server";
import { sbRpc, sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { runningPayMonth } from "@/lib/pay-period";
import { peopleAccounts } from "@/lib/pay-days";
import { loadParkingVisits, loadPlaceRows } from "@/lib/parking-visits";
import { pooledVisits, type ClientRow, type ParkingDeclaration } from "@/lib/parking-fee";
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

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) return NextResponse.json({ ok: false, error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  const month = req.nextUrl.searchParams.get("month") || runningPayMonth(vnDate());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ ok: false, error: "month phải có dạng YYYY-MM" }, { status: 400 });
  try {
    const [rows, waitingRows] = await Promise.all([
      sbSelectAll<ParkingDeclaration>("parking_fee_declarations",
        `select=id,driver_id,driver_name,pay_month,lines,claimed_vnd,status,created_at,decided_at,decision_note&pay_month=eq.${month}&status=neq.withdrawn`, "id.desc"),
      sbSelectAll<{ pay_month: string }>("parking_fee_declarations", "select=pay_month&status=eq.pending", "id.asc"),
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
      ok: true, month, waiting,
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
  const body = await req.json().catch(() => null) as { action?: unknown; id?: unknown; note?: unknown; fee?: unknown } | null;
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
