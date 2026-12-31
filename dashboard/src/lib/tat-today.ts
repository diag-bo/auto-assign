/**
 * Hiệu Suất → "Hôm nay": the rides one driver has finished so far today, as facts —
 * left, arrived, km, target. NO verdict, no percentage and no minutes ridden (user,
 * 2026-12-31): a part-finished day read as a verdict is unfair, and the stored day
 * does not say when a job was handed to the driver, so the fair-start clock cannot
 * be run on it. The graded result is the morning seal's (lib/tat-archive.ts).
 *
 * COSTS NO FETCH. Stops come from the day the assign cycle already stored
 * (day-snapshot), read for this driver only and never rebuilt. Km comes from
 * distances already saved, with coordinates from master_clients; a pair never ridden
 * before has no km until the seal prices it. Nothing here may call Cartrack or a map
 * provider: every driver can open this as often as they like.
 */
import { storedDriverDay, type SnapJob } from "./day-snapshot";
import { savedDistancesForPairs } from "./distance-cache";
import { sbSelect } from "./supabase-rest";
import { benchmarkMinsFor, legsForRoute, targetMinsFor, type TatLeg } from "./tat";
import type { TimelineRoute, TimelineStop } from "./types";
import type { Env } from "./cartrack";

export interface TodayRide {
  seq: number;
  from: string | null;
  to: string | null;
  /** ISO, the raw stamps: when they left the last stop and reached this one. */
  departed_ts: string | null;
  arrived_ts: string | null;
  /** The arrival is really the completion: "đã đến" was never tapped. */
  estimated: boolean;
  distance_km: number | null;
  /** The number the seal will grade against, once the km is known. */
  benchmark_mins: number | null;
}

/** The driver's finished rides, cut by the SAME function as the sealed day (merged
 *  stops, attendance dropped), so today's list and tomorrow's agree. Lab → branch
 *  rides are left out, as they are on every other day the driver sees. */
export function todayLegs(jobs: SnapJob[], driverId: string, date: string): TatLeg[] {
  const orderedStops = jobs.flatMap((j) => j.stops.map((s) => ({
    stopId: s.stop_id,
    jobId: j.job_id,
    customerId: s.customer_id,
    customerName: s.customer_name || null,
    referenceNumber: j.reference_number,
    jobLabels: j.labels,
    activityStartedTs: s.activity_started_ts,
    activityArrivedTs: s.activity_arrived_ts,
    activityCompletedTs: s.activity_completed_ts,
  }) as unknown as TimelineStop));
  const route: TimelineRoute = { routeId: `driver_${driverId}`, orderedStops };
  return legsForRoute(route, date).filter((l) => !l.unscored);
}

type Pt = { lat: number; lon: number };

async function coordsOf(ids: string[]): Promise<Map<string, Pt>> {
  const out = new Map<string, Pt>();
  if (ids.length === 0) return out;
  const filter = `in.(${ids.map((i) => JSON.stringify(i)).join(",")})`;
  const rows = await sbSelect<{ customer_id: string; latitude: number | null; longitude: number | null }>(
    "master_clients", `select=customer_id,latitude,longitude&customer_id=${encodeURIComponent(filter)}`);
  for (const r of rows) {
    if (r.latitude == null || r.longitude == null) continue;
    const lat = Number(r.latitude), lon = Number(r.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) out.set(r.customer_id, { lat, lon });
  }
  return out;
}

/** null = no stored day (the engine is off and its copy expired). */
export async function ridesToday(
  driverId: string, date: string, env: Env,
): Promise<{ builtAt: number; rides: TodayRide[] } | null> {
  const day = await storedDriverDay(date, env, driverId);
  if (!day) return null;
  const legs = todayLegs(day.jobs, driverId, date);

  // Km is an extra: without it the list still says where and when.
  const km = new Map<number, { distance_km: number; eta_mins: number }>();
  try {
    const at = await coordsOf([...new Set(legs.flatMap((l) => [l.from_customer_id, l.to_customer_id]).filter((x): x is string => !!x))]);
    const known = legs.flatMap((l) => {
      const from = at.get(l.from_customer_id ?? ""), to = at.get(l.to_customer_id ?? "");
      return from && to ? [{ seq: l.seq, from, to }] : [];
    });
    const found = await savedDistancesForPairs(known);
    known.forEach((k, i) => { const d = found[i]; if (d) km.set(k.seq, d); });
  } catch (e) {
    console.warn("[tat/me] today's km:", e instanceof Error ? e.message : e);
  }

  return {
    builtAt: day.builtAt,
    rides: legs.map((l) => {
      const d = km.get(l.seq);
      // Rounded exactly as attachDistances does, or the target could differ tomorrow.
      const dist = d ? Math.round(d.distance_km * 100) / 100 : null;
      return {
        seq: l.seq, from: l.from_name, to: l.to_name,
        departed_ts: l.departed_ts, arrived_ts: l.arrived_ts, estimated: l.tat_basis === "completed",
        distance_km: dist,
        benchmark_mins: benchmarkMinsFor(targetMinsFor(dist), d && Number.isFinite(d.eta_mins) ? Math.round(d.eta_mins) : null),
      };
    }),
  };
}
