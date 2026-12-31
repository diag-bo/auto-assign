/**
 * GET /api/tat/daily?date=YYYY-MM-DD — one day of Hiệu suất in the Logistics Daily
 * Report's shape (lib/daily-report.ts). Defaults to yesterday: legs are archived
 * once a day is sealed, so today has no TAT yet.
 *
 * &driver=<uuid> instead returns that driver's legs for the day — the detail
 * behind a row of the per-driver table, fetched on click. &driver=all returns
 * every driver's legs, for the per-leg CSV: one read, on the export click only.
 *
 * A "Không chấm" leg (lab → branch) also carries `ref`: the result it would have had
 * under the ordinary rule, worked out here and shown to admins for reference. Its
 * on_time stays null, so no count moves.
 *
 * Same no-auth posture as /api/tat/team (the dashboard has none).
 *
 * Attendance is Bảng ca's verdict for the day, from the same code Bảng ca runs.
 *
 * Báo kẹt xe: the day's traffic_reports ride along (one small read), each matched to
 * the archived leg it fell on (matchLeg), so a TAT miss shows whether the driver
 * reported traffic on it. A missing table (migration not run) reads as no reports.
 *
 * Trips come live from Cartrack — one paginated job list for the date, on panel
 * open only. Labels are not archived anywhere, and a day report is opened a few
 * times a day at most.
 */
import { NextRequest, NextResponse } from "next/server";
import { sbSelect, sbSelectAll, supabaseConfigured } from "@/lib/supabase-rest";
import { getJobsByDate } from "@/lib/cartrack";
import { addDays, vnDate } from "@/lib/time";
import { tatByGroup, tatByDriver, jobsByDriver, tripGroupOf, TRIP_GROUPS, type TripGroup } from "@/lib/daily-report";
import { shiftGridRows } from "@/lib/shift-grid-data";
import { matchLeg, type TrafficReport } from "@/lib/traffic-report";
import { proxyKind } from "@/lib/proxy-drivers";
import { unscoredVerdict, type TatLeg } from "@/lib/tat";

/** Proxy accounts (Grab 3PL, queue, reject, supply) are not people: left out of Hiệu suất. */
const isPerson = (l: { driver_id?: unknown; driver_name?: unknown }) =>
  proxyKind(typeof l.driver_name === "string" ? l.driver_name : null, typeof l.driver_id === "string" ? l.driver_id : null) == null;

type Gradable = Pick<TatLeg, "unscored" | "tat_mins" | "distance_km" | "eta_mins"> & { driver_id?: string; driver_name?: string | null };
const withRef = <T extends Gradable>(l: T) => ({ ...l, ref: unscoredVerdict(l) });

export const runtime = "nodejs";
export const maxDuration = 30;
export const preferredRegion = "sin1";

const COMPLETED = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a leg row needs to explain its verdict: both clocks, both targets. */
const TRAFFIC = "traffic_reports";
const TRAFFIC_COLS = "id,driver_id,driver_name,reported_at,last_reported_at,taps,from_job_id,from_name,from_lat,from_lon,to_job_id,to_name,to_lat,to_lon,driver_lat,driver_lon,position_age_s,photo_urls,photo_jam";
const LEG_COLS = "seq,from_job_id,to_job_id,from_name,to_name,departed_ts,arrived_ts,available_at,tat_mins,idle_mins,distance_km,target_mins,eta_mins,benchmark_mins,on_time,long_gap,unscored";

export async function GET(req: NextRequest) {
  if (!supabaseConfigured()) {
    return NextResponse.json({ ok: false, error: "Chưa cấu hình hệ thống lưu trữ." }, { status: 503 });
  }
  const sp = req.nextUrl.searchParams;
  const date = sp.get("date") ?? addDays(vnDate(), -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, error: "date phải có dạng YYYY-MM-DD" }, { status: 400 });
  }

  const driver = sp.get("driver");
  if (driver === "all") {
    try {
      const legs = await sbSelectAll<Gradable>(
        "tat_legs", `select=driver_id,driver_name,${LEG_COLS}&trip_date=eq.${date}`, "driver_id.asc,seq.asc");
      return NextResponse.json({ ok: true, date, legs: legs.filter(isPerson).map(withRef) });
    } catch (e) {
      console.error("[tat/daily] all legs:", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: "Không tải được các chặng." }, { status: 502 });
    }
  }
  if (driver != null) {
    if (!UUID.test(driver)) return NextResponse.json({ ok: false, error: "driver không hợp lệ" }, { status: 400 });
    try {
      const legs = await sbSelectAll<Gradable>(
        "tat_legs", `select=${LEG_COLS}&driver_id=eq.${driver}&trip_date=eq.${date}`, "seq.asc");
      return NextResponse.json({ ok: true, date, driver, legs: legs.map(withRef) });
    } catch (e) {
      console.error("[tat/daily] legs:", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: "Không tải được các chặng." }, { status: 502 });
    }
  }

  try {
    type DayLeg = {
      driver_id: string; driver_name: string | null; on_time: boolean | null; from_job_id: number | null; to_job_id: number | null;
      seq: number; departed_ts: string | null; arrived_ts: string | null; tat_mins: number | null; benchmark_mins: number | null; unscored: boolean;
      distance_km: number | null; eta_mins: number | null;
    };
    const [allLegs, grid, jobs, reports] = await Promise.all([
      sbSelectAll<DayLeg>(
        "tat_legs", `select=driver_id,driver_name,on_time,from_job_id,to_job_id,seq,departed_ts,arrived_ts,tat_mins,benchmark_mins,unscored,distance_km,eta_mins&trip_date=eq.${date}`, "id.asc"),
      shiftGridRows(date, date, vnDate()),
      // A Cartrack failure costs the trips table, not the whole report.
      getJobsByDate(date).catch((e) => {
        console.error("[tat/daily] jobs:", e instanceof Error ? e.message : e);
        return null;
      }),
      sbSelect<TrafficReport>(TRAFFIC, `select=${TRAFFIC_COLS}&report_date=eq.${date}&order=reported_at.asc`).catch((e) => {
        console.warn("[tat/daily] traffic_reports:", e instanceof Error ? e.message : e);
        return [] as TrafficReport[];
      }),
    ]);

    const legs = allLegs.filter(isPerson);
    const legsOf = new Map<string, DayLeg[]>();
    for (const l of legs) legsOf.set(l.driver_id, [...(legsOf.get(l.driver_id) ?? []), l]);
    // A report counts only once the driver sent a screenshot (user, 2026-12-14): the tap
    // is saved first so the page can show the route, but a tap with no picture is not
    // a report. Those are only counted, so admins can see drivers who stopped halfway.
    const sent = reports.filter((r) => (r.photo_urls?.length ?? 0) > 0);
    const trafficUnsent = reports.length - sent.length;
    const traffic = sent.map((r) => {
      const l = matchLeg(r, legsOf.get(r.driver_id) ?? []);
      return { ...r, leg: l ? { seq: l.seq, on_time: l.on_time, unscored: l.unscored, tat_mins: l.tat_mins, benchmark_mins: l.benchmark_mins, ref: unscoredVerdict(l) } : null };
    });

    let trips: Record<TripGroup, number> | null = null;
    // The jobs no group claimed — listed so a new label can be given a home.
    const other: { job_id: number; reference: string | null; labels: string[] }[] = [];
    // The completed jobs the trips table counts, so a driver's "Chuyến" matches it.
    const tripIds = jobs ? new Set<number>() : null;
    if (jobs) {
      trips = Object.fromEntries(TRIP_GROUPS.map((g) => [g, 0])) as Record<TripGroup, number>;
      for (const j of jobs) {
        if (j.job_status_id !== COMPLETED) continue;
        const g = tripGroupOf(j.labels, j.reference_number);
        if (!g) continue;
        trips[g]++;
        tripIds!.add(Number(j.job_id));
        if (g === "Khác") other.push({ job_id: j.job_id, reference: j.reference_number ?? null, labels: j.labels ?? [] });
      }
    }

    // Bảng ca's status per FT/PT; "off" and blank days are not attendance. The
    // people behind each count go along, with the plan and actual times Bảng ca
    // judged them on.
    const attendance: Record<"FT" | "PT", Record<string, number>> = { FT: {}, PT: {} };
    const people: { driver_id: string; name: string; code: string; type: "FT" | "PT"; s: string; p?: string; a?: string; t?: string[] }[] = [];
    for (const r of grid.rows) {
      const c = r.cells[date];
      if (!c?.s || c.s === "off") continue;
      attendance[r.type][c.s] = (attendance[r.type][c.s] ?? 0) + 1;
      people.push({ driver_id: r.driver_id, name: r.name, code: r.code, type: r.type, s: c.s, p: c.p, a: c.a, t: c.t });
    }

    return NextResponse.json({
      ok: true,
      date,
      tat: tatByGroup(legs),
      // Job_ids and trip counts ride along so search, sort, the Job_id filter and
      // the CSV all work in the browser on this one response.
      drivers: (() => {
        const jb = jobsByDriver(legs, tripIds);
        return tatByDriver(legs).map((d) => ({ ...d, ...(jb.get(d.driver_id) ?? { jobs: [], trips: tripIds ? 0 : null }) }));
      })(),
      trips,
      other,
      attendance,
      people,
      traffic,
      traffic_unsent: trafficUnsent,
    });
  } catch (e) {
    console.error("[tat/daily] error:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không tải được báo cáo ngày." }, { status: 502 });
  }
}
