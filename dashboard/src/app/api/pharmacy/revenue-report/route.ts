import { NextRequest, NextResponse } from "next/server";
import { pharmacistFetch } from "@/lib/labcenter";
import { pharmacyUser } from "@/lib/pharmacy-session";
import { buildWorkbook, dayTotals, fileName, MAX_DAYS, parseReport, REPORT_URL, reportQuery } from "@/lib/pharmacy-revenue";
import { addDays, vnDate } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

// ── GET /api/pharmacy/revenue-report?from=YYYY-MM-DD&to=YYYY-MM-DD ───────────
// /pharmacy → "Doanh thu": Labcenter's pharmacy cash report for those VN days, as
// Finance's "BẢNG KÊ DOANH THU NHÀ THUỐC" workbook (one sheet per day). One
// Labcenter call per click, nothing stored, no schedule.
//
// Behind a sign-in although the rest of /pharmacy is open: this file names patients
// and what they paid. A pharmacist or delivery-admin Labcenter login
// (lib/pharmacy-session.ts, /api/pharmacy/login); checked here, not in src/proxy.ts,
// because the proxy's cookie is the dashboard's alone. The Labcenter login stays on
// the server (pharmacistFetch); the browser never sees a token.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export async function GET(req: NextRequest) {
  if (!pharmacyUser(req)) return err("Chưa đăng nhập — tải lại trang để đăng nhập", 401);
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  if (!isDay(from) || !isDay(to)) return err("Chọn ngày bắt đầu và ngày kết thúc", 400);
  if (from > to) return err("Ngày bắt đầu sau ngày kết thúc", 400);
  if (addDays(from, MAX_DAYS - 1) < to) return err(`Tối đa ${MAX_DAYS} ngày một lần`, 400);
  if (from > vnDate()) return err("Ngày bắt đầu ở tương lai", 400);

  let res: Response | null;
  try {
    res = await pharmacistFetch(`${REPORT_URL}?${reportQuery(from, to)}`, { headers: { accept: "text/csv, application/json, */*" } });
  } catch {
    return err("Không kết nối được Labcenter, thử lại sau", 502);
  }
  if (!res) return err("Chưa cấu hình tài khoản Labcenter cho báo cáo nhà thuốc", 500);
  if (res.status === 401 || res.status === 403) {
    return err(`Labcenter từ chối tài khoản đọc báo cáo nhà thuốc (${res.status}) — cần tài khoản có quyền dược sĩ`, 502);
  }
  if (!res.ok) return err(`Labcenter trả lỗi ${res.status}`, 502);

  try {
    const lines = parseReport(await res.text());
    // ?summary=1: each day's totals by payment column, for the cash-deposit QR (no file).
    if (req.nextUrl.searchParams.get("summary") === "1") {
      return NextResponse.json({ days: dayTotals(lines) }, { headers: { "Cache-Control": "no-store" } });
    }
    const file = await buildWorkbook(lines);
    if (!file) return err("Không có doanh thu nào trong khoảng ngày này", 404);
    const name = fileName(from, to);
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="bang-ke-doanh-thu.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
        "X-Report-Lines": String(lines.length),
      },
    });
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}
