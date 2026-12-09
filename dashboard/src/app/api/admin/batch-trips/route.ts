import { NextRequest, NextResponse } from "next/server";
import { getTimelineJobs } from "@/lib/cartrack";
import { receptionistFetch } from "@/lib/labcenter";
import { PSC_ROUTES } from "@/lib/psc-routes-data";
import { replayDay, type LisBatchRow } from "@/lib/batch-trips";
import { vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/admin/batch-trips?date=YYYY-MM-DD — Tra cứu → "Batch → chuyến": one day
 * replayed as if the engine booked PSC trips from Labcenter batches (lib/batch-trips.ts).
 *
 * On demand only — nothing polls it: one Cartrack timeline read (the same call the
 * archive makes for a past day) plus that day's Labcenter batch list, 100 a page.
 */
async function lisBatches(date: string): Promise<LisBatchRow[]> {
  const rows: LisBatchRow[] = [];
  for (let page = 1; page <= 20; page++) {
    const p = new URLSearchParams({
      batch_code: "", status: "", page: String(page), per_page: "100", order_direction: "desc",
      created_at_from: new Date(`${date}T00:00:00+07:00`).toISOString(),
      created_at_to: new Date(`${date}T23:59:59.999+07:00`).toISOString(),
    });
    const res = await receptionistFetch(`https://api.labcenter.vn/spc-lis/api/v1/batch?${p}`, {
      headers: { Accept: "application/json", Origin: "https://labcenter.vn", Referer: "https://labcenter.vn/" },
      cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (!res?.ok) throw new Error(`Labcenter batch list: ${res ? `HTTP ${res.status}` : "không đăng nhập được"}`);
    const data = (await res.json().catch(() => null))?.data;
    if (!Array.isArray(data)) throw new Error("Labcenter trả về dữ liệu lạ");
    rows.push(...data);
    // Labcenter's pagination.lastPage reads 1 even with more pages, so length decides.
    if (data.length < 100) return rows;
  }
  throw new Error("Labcenter: quá 2.000 batch trong ngày, danh sách chưa đủ");
}

export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") ?? vnDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > vnDate()) {
    return NextResponse.json({ error: "Ngày không hợp lệ" }, { status: 400 });
  }
  try {
    const [batches, jobs] = await Promise.all([lisBatches(date), getTimelineJobs(date, "prod")]);
    if (!jobs) throw new Error("Cartrack: không đọc được lộ trình ngày này");
    return NextResponse.json(replayDay(date, batches, jobs, PSC_ROUTES));
  } catch (e) {
    console.error("[batch-trips]", e);
    return NextResponse.json({ date, rows: [], no_batch_trips: [], psc_trips: 0, error: e instanceof Error ? e.message : String(e) });
  }
}
