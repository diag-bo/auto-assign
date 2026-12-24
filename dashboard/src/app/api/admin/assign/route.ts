import { after, NextRequest, NextResponse } from "next/server";
import { notifyAdminGroup } from "@/lib/zalo";
import { assignJob, getJobDetailsFast, getLiveDrivers, isProxyDriver, type Env } from "@/lib/cartrack";
import { driverDisplayName } from "@/lib/display-names";
import { farFromPickupKm, kmFromFix, todayHours, FAR_ASSIGN_KM } from "@/lib/far-assign";
import { dailyDriverShifts, shiftDrivers } from "@/lib/driver-shifts";
import { JOB_STATUS } from "@/lib/job-filters";
import { loadDrivers } from "@/lib/config";
import { pushRunLog } from "@/lib/smart-log-kv";
import { vnDate, vnMinutesSinceMidnight, vnTimestamp } from "@/lib/time";
import { adminName } from "@/lib/admin-session";

/**
 * GET /api/admin/assign?job_id=&env=
 * For the "Gán thủ công" picker, read once when it opens: every driver's
 * straight-line km to the job's pickup (live fix ≤30 min old; absent = unknown)
 * and today's Lịch ca hours. `gps` / `shifts` false = that read failed, so the
 * picker says nothing rather than "unknown" for everyone.
 */
export async function GET(req: NextRequest) {
  const jobId = Number(req.nextUrl.searchParams.get("job_id"));
  const env = (req.nextUrl.searchParams.get("env") === "uat" ? "uat" : "prod") as Env;
  if (!Number.isInteger(jobId) || jobId <= 0) return NextResponse.json({ error: "job_id không hợp lệ" }, { status: 400 });

  const [job, live, shifts, roster] = await Promise.all([
    getJobDetailsFast(jobId, env).then((r) => r.data).catch(() => null),
    getLiveDrivers(env).catch(() => null),
    dailyDriverShifts(vnDate()).catch(() => null),
    shiftDrivers().catch(() => []),
  ]);

  const pickup = job?.stops?.find((s: { stop_type_id?: number }) => s.stop_type_id === 1);
  const km: Record<string, number> = {};
  for (const d of live ?? []) {
    const k = kmFromFix(d, pickup);
    if (k != null) km[d.deliveryDriverId] = k;
  }

  // A Lịch ca row names its driver by id, or only by staff code — matched the way
  // the Config tab matches it, and only where that code belongs to one driver.
  const hours: Record<string, { text: string; on: boolean }> = {};
  if (shifts) {
    const codeCounts = new Map<string, number>();
    for (const r of roster) codeCounts.set(r.employee_code, (codeCounts.get(r.employee_code) ?? 0) + 1);
    const nowMin = vnMinutesSinceMidnight();
    for (const r of roster) {
      const rows = shifts.filter((s) => s.driver_id === r.driver_id ||
        (!s.driver_id && codeCounts.get(r.employee_code) === 1 && s.employee_code === r.employee_code));
      const h = todayHours(rows, nowMin);
      if (h) hours[r.driver_id] = h;
    }
  }

  return NextResponse.json(
    { far_km: FAR_ASSIGN_KM, gps: live != null && pickup?.latitude != null, shifts: shifts != null, km, hours },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * POST /api/admin/assign
 * Manually assign a failed job to a driver.
 * Body: { job_id: number, driver_id: string, env?: "prod" | "uat" }
 *
 * The job is re-read live first: the Cần xử lý row the button sat on can be minutes
 * old, and the RPC assign puts a cancelled job straight back on a driver's route
 * (job 34509625, 27/10: cancelled 15:22, assigned from here 15:24, driver sent to a
 * client who had called it off).
 *
 * A job that already has a real driver is refused, whoever was picked: the list only
 * ever offers unassigned jobs, so one with a driver was assigned after the list was
 * built (job 34577544, 21/12: collected 17:28, handed to a driver on leave from here
 * 17:40). The queue/reject proxies are not people, so their jobs can be taken.
 * A deliberate change of driver is made in Cartrack.
 *
 * A driver more than FAR_ASSIGN_KM (live GPS, straight line) from the pickup still
 * gets the job — the admin may know why — but the answer carries a `warning` the
 * dashboard keeps on screen until dismissed, the run-log line says so, and the
 * admin Zalo group is told (prod only).
 */
export async function POST(req: NextRequest) {
  try {
    const reqBody = await req.json();
    const { job_id, driver_id, env = "prod" } = reqBody as {
      job_id?: number;
      driver_id?: string;
      env?: Env;
    };

    if (!job_id || !driver_id) {
      return NextResponse.json(
        { error: "job_id và driver_id là bắt buộc" },
        { status: 400 }
      );
    }

    const job = (await getJobDetailsFast(job_id, env).catch(() => null))?.data;
    if (!job?.job_id) {
      return NextResponse.json({ error: "Không đọc được chuyến từ Cartrack, vui lòng thử lại" }, { status: 502 });
    }
    if ([3, 5, 7].includes(job.job_status_id)) {
      return NextResponse.json(
        { error: `Chuyến ${JOB_STATUS[job.job_status_id].toLowerCase()} — không thể gán` },
        { status: 409 }
      );
    }

    if (job.delivery_driver_id && !isProxyDriver(job.delivery_driver_id)) {
      // The RPC read names the driver in camelCase, its REST fallback in snake_case.
      const d = job.driver ?? {};
      const holder = driverDisplayName(`${d.firstName ?? d.first_name ?? ""} ${d.lastName ?? d.last_name ?? ""}`.trim());
      // 409: the dashboard drops the old row instead of putting it back.
      return NextResponse.json(
        { error: `Chuyến đã có tài xế${holder ? `: ${holder}` : ""} — muốn đổi, vui lòng đổi trong Cartrack` },
        { status: 409 }
      );
    }

    // In parallel with the assign, so the check adds no wait to it.
    const liveP = getLiveDrivers(env).catch(() => null);
    const { status, body } = await assignJob(driver_id, job_id, env);

    if (status !== 200) {
      return NextResponse.json(
        {
          error: `Không thể gán job. Trạng thái: ${status}`,
          details: body,
        },
        { status }
      );
    }

    const pickup = job.stops?.find((s: { stop_type_id?: number }) => s.stop_type_id === 1);
    const farKm = farFromPickupKm((await liveP)?.find((d) => d.deliveryDriverId === driver_id), pickup);
    const warning = farKm != null
      ? `Tài xế đang cách điểm lấy mẫu ${farKm} km (ngưỡng ${FAR_ASSIGN_KM} km) — kiểm tra lại người được gán`
      : undefined;

    // Cartrack records this exactly like an engine assign (an API call, no name), so
    // without this line a hand-assign is indistinguishable from the engine's
    // (job 34544397, 25/11: no way to tell who gave it to Minh Trung).
    if (env === "prod") {
      const driverName = (await loadDrivers().catch(() => [])).find((d) => d.driver_id === driver_id)?.name ?? driver_id;
      const stop = (t: number) => job.stops?.find((s: { stop_type_id?: number }) => s.stop_type_id === t)?.customer_name ?? "—";
      const who = adminName(req).slice(0, 60) || "?";
      await pushRunLog([{
        ts: vnTimestamp(),
        level: farKm != null ? "WARN" : "OK",
        msg: `Job ${job_id} - Gán thủ công cho ${driverName} (bởi ${who}) | ${stop(1)} → ${stop(2)}${farKm != null ? ` | ⚠ cách điểm lấy ${farKm} km` : ""}`,
      }]).catch(() => {});
      // After the reply, so the admin's toast doesn't wait on Zalo.
      if (farKm != null) {
        after(() => notifyAdminGroup(
          `⚠️ Gán thủ công xa điểm lấy mẫu\n` +
          `Job ${job_id} → ${driverName} (bởi ${who})\n` +
          `${stop(1)} → ${stop(2)}\n` +
          `Tài xế đang cách điểm lấy ${farKm} km (ngưỡng ${FAR_ASSIGN_KM} km)`,
        ));
      }
    }

    return NextResponse.json({
      success: true,
      message: `Job ${job_id} đã gán cho tài xế ${driver_id}`,
      job_id,
      driver_id,
      warning,
    });
  } catch (err) {
    return NextResponse.json(
      { error: String(err) },
      { status: 500 }
    );
  }
}
