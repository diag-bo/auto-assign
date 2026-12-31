/**
 * The driver's own TAT report.
 *
 * AUTHORIZATION — the driver_id comes from the signed HttpOnly nv_session cookie
 * and NEVER from a query parameter or body. This is the rule /api/driver-jobs
 * follows and for the same reason: a readable id in the request would let any
 * driver type someone else's uuid and read their performance record.
 *
 * THREE MODES
 *   (no params)  → this month so far: totals and one row per day.
 *   ?date=YYYY-MM-DD → one day's legs, for drilling into a past day.
 *   ?today=1 → the rides finished so far today: times, km and target, never a
 *                verdict. Read from the day the assign cycle stored, so it costs no
 *                fetch and no rebuild (lib/tat-today.ts).
 *
 * "THIS MONTH" is the month of the last sealed day, so on the 1st it is still the
 * month that just ended rather than an empty page.
 *
 * CHEAP BY DESIGN (user, 2026-12-31): opening the month reads this driver's own daily
 * rows (at most 31) and nothing else. It never fetches a day from Cartrack.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import { sbSelect, supabaseConfigured } from "@/lib/supabase-rest";
import {
  summarize, summarizeLegs, MINS_PER_KM, LEG_BUFFER_MINS, type TatRollupRow, type TatLeg,
} from "@/lib/tat";
import { archiveDay } from "@/lib/tat-archive";
import { ridesToday } from "@/lib/tat-today";
import { vnDate, addDays } from "@/lib/time";
import type { Env } from "@/lib/cartrack";

export const runtime = "nodejs";
export const maxDuration = 60;
export const preferredRegion = "sin1";

/**
 * THE GRADED REPORT STOPS AT YESTERDAY. (?today=1 lists today's rides, ungraded.)
 *
 * It used to show today, refreshed whenever the stored rows were more than
 * fifteen minutes old. Every driver opening the tab could therefore trigger a
 * full rebuild of the whole fleet's day — fetch it from Cartrack, re-cut every
 * leg, re-price it, rewrite every row — and the rebuild grew heavier as the day
 * filled up, reaching ~975 legs and six seconds by evening. At four an hour that
 * was comfortably the most expensive thing the system did, all to refresh a
 * report about work already finished.
 *
 * Ending at yesterday removes the reason to rebuild anything on demand. Every
 * span now reads sealed rows written once by the morning pass.
 *
 * It also removes a real unfairness. A part-finished day was being scored as if
 * it were a day: a driver checking at 10am with three legs behind them saw one
 * slow leg render as "33% đúng giờ". That is noise wearing the clothes of a
 * verdict, and it was the number they saw most often.
 */
const latestDayFor = (today: string) => addDays(today, -1);

interface DailyRow extends TatRollupRow {
  trip_date: string;
  avg_tat_mins: number | null;
}

/** One row on the driver's leg list. Times are pre-formatted to HH:mm — the client
 *  should not be re-deriving VN local time from a timestamp. */
interface LegCard {
  seq: number;
  from: string | null;
  to: string | null;
  left_at: string | null;
  arrived_at: string | null;
  distance_km: number | null;
  tat_mins: number | null;
  target_mins: number | null;
  /** Goong's estimate for the same leg. An INPUT to the benchmark, not the verdict. */
  eta_mins: number | null;
  /** What the leg was actually graded against: the higher of target and Goong. */
  benchmark_mins: number | null;
  on_time: boolean | null;
  long_gap: boolean;
  estimated: boolean;
  /** Minutes taken off the clock because the next job did not exist yet. Shown
   *  on the leg so the driver sees the allowance rather than just a shorter
   *  number they have no way to account for. */
  idle_mins: number;
  /** HH:mm the next job became available, when that moved the leg's start. The
   *  deduction is meaningless without it: "25 minutes" under a 08:00 → 11:30 row
   *  reads as a bug until the row also says the work appeared at 11:05. */
  available_at: string | null;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false,
});

const hhmm = (iso: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : timeFmt.format(d);
};

const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
function toCard(l: TatLeg): LegCard {
  return {
    seq: l.seq,
    from: l.from_name,
    to: l.to_name,
    left_at: hhmm(l.departed_ts),
    arrived_at: hhmm(l.arrived_ts),
    distance_km: l.distance_km == null ? null : Number(l.distance_km),
    tat_mins: l.tat_mins,
    target_mins: l.target_mins,
    eta_mins: l.eta_mins ?? null,
    benchmark_mins: l.benchmark_mins ?? l.target_mins ?? null,
    on_time: l.on_time,
    long_gap: l.long_gap,
    // Rows archived before the fair-start rule shipped carry no value; they had
    // nothing deducted, so zero is the truth for them and not merely a default.
    idle_mins: Number(l.idle_mins) || 0,
    available_at: hhmm(l.available_at ?? null),
    // The driver never tapped "đã đến", so the arrival stamp is really the
    // completion stamp and the minutes include time spent at the destination.
    estimated: l.tat_basis === "completed",
  };
}

const dayRow = (d: DailyRow) => ({
  date: d.trip_date,
  legs: d.trips_total,
  avg_tat_mins: d.avg_tat_mins,
  on_time_pct: d.trips_graded > 0 ? Math.round((d.trips_on_time / d.trips_graded) * 100) : null,
});

async function legsForDay(driverId: string, date: string) {
  return sbSelect<TatLeg & { archived_at?: string }>(
    "tat_legs",
    `select=*&driver_id=eq.${driverId}&trip_date=eq.${date}&order=seq.asc`,
  );
}

/**
 * Whether ANY driver has legs on this day — i.e. whether the day was archived.
 *
 * The on-demand archive below used to key off THIS driver's legs. A driver who
 * simply had the day off has none, so every time they opened Hiệu Suất (or tapped
 * a day off) the server re-archived the entire fleet's day: a full Cartrack day
 * fetch, ~900 legs priced, and the payroll rows rewritten — for a day that was
 * already sealed. With part-timers now opening /cham-cong to check Thu Nhập, that
 * became a steady Active-CPU drain. One indexed row answers the real question.
 */
async function dayArchived(date: string): Promise<boolean> {
  const rows = await sbSelect<{ trip_date: string }>("tat_legs", `select=trip_date&trip_date=eq.${date}&limit=1`);
  return rows.length > 0;
}

/** The legs a driver is shown. Unscored ones (lab -> branch repositioning) are
 *  left out of the list, exactly as they are left out of the counts — but they
 *  are still fetched, because summarizeLegs needs their distance for mileage. */
const visibleLegs = <T extends { unscored?: boolean }>(legs: T[]): T[] =>
  legs.filter((l) => !l.unscored);

export async function GET(req: NextRequest) {
  const session = verifySession(req.cookies.get(NV_COOKIE)?.value);
  if (!session) {
    return NextResponse.json(
      { ok: false, expired: true, error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." },
      { status: 401 },
    );
  }

  if (!supabaseConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Báo cáo chưa sẵn sàng — hệ thống lưu trữ chưa được cấu hình." },
      { status: 503 },
    );
  }

  const sp = req.nextUrl.searchParams;
  const env = (sp.get("env") ?? "prod") as Env;
  const driverId = session.driver_id;
  const today = vnDate();
  const latest = latestDayFor(today);

  // ── Today's rides, ungraded ───────────────────────────────────────────────
  if (sp.get("today")) {
    const day = await ridesToday(driverId, today, env);
    return NextResponse.json({
      ok: true, date: today,
      updated_at: day ? new Date(day.builtAt).toISOString() : null,
      rides: (day?.rides ?? []).map(({ departed_ts, arrived_ts, ...r }) => ({
        ...r, left_at: hhmm(departed_ts), arrived_at: hhmm(arrived_ts),
      })),
    });
  }

  // ── Day-detail mode ───────────────────────────────────────────────────────
  const askedDate = sp.get("date");
  if (askedDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(askedDate) || askedDate > latest) {
      return NextResponse.json({ ok: false, error: "Ngày không hợp lệ." }, { status: 400 });
    }
    try {
      const legs = await legsForDay(driverId, askedDate);
      // A past day with no rows has simply never been archived (the nightly seal
      // only reaches back three days). Fetch it in the background so the same tap
      // a moment later finds it, rather than showing a permanent blank.
      // Only a day with NO rows is fetched on demand. Nothing else can go stale
      // now that the report ends at yesterday: a sealed day never changes again.
      const stale = legs.length === 0 && !(await dayArchived(askedDate));
      if (stale) {
        after(async () => {
          try { await archiveDay(askedDate, env); }
          catch (e) { console.error("[tat/me] background archive failed:", e instanceof Error ? e.message : e); }
        });
      }
      return NextResponse.json({
        ok: true, date: askedDate, refreshing: stale,
        summary: summarizeLegs(legs), legs: visibleLegs(legs).map(toCard),
      });
    } catch (e) {
      console.error("[tat/me] day error:", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: "Không tải được dữ liệu ngày này." }, { status: 200 });
    }
  }

  // ── This month ────────────────────────────────────────────────────────────
  const from = monthStart(latest);
  try {
    const days = await sbSelect<DailyRow>("v_tat_daily",
      `select=*&driver_id=eq.${driverId}&trip_date=gte.${from}&trip_date=lte.${latest}&order=trip_date.desc`);
    return NextResponse.json({
      ok: true,
      mins_per_km: MINS_PER_KM,
      buffer_mins: LEG_BUFFER_MINS,
      // Days with no legs are absent rather than zero rows — a day off should not
      // render as a bad day.
      month: { from, to: latest, summary: summarize(days), days: days.map(dayRow) },
    });
  } catch (e) {
    console.error("[tat/me] error:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Không tải được báo cáo. Vui lòng thử lại sau." }, { status: 502 });
  }
}
