import { haversineKm } from "./distance";
import type { DriverShift } from "./driver-shifts";

/** A hand-assign whose driver is further than this (straight line) from the pickup
 *  is reported back to the admin. Straight line on purpose: it is free, and a road
 *  lookup is a billed request spent on a warning. ~20 km straight ≈ 25–30 km road. */
export const FAR_ASSIGN_KM = 20;

/** A fix older than this says where the driver WAS, not where they are. */
export const GPS_MAX_AGE_MS = 30 * 60_000;

type Fix = { latitude?: number | null; longitude?: number | null; positionUpdatedTs?: string | null };
type Point = { latitude?: number | null; longitude?: number | null };

/** Straight-line km (0.1) from the driver's live fix to the pickup. Null without a
 *  fix from the last 30 min: a distance built on a stale position is the kind
 *  people learn to ignore. */
export function kmFromFix(driver: Fix | null | undefined, pickup: Point | null | undefined, now = Date.now()): number | null {
  if (driver?.latitude == null || driver.longitude == null || pickup?.latitude == null || pickup.longitude == null) return null;
  // "2026-11-03 17:56:51.704844+07" — fleetweb's spelling.
  const at = Date.parse(String(driver.positionUpdatedTs ?? "").replace(" ", "T").replace(/\+07$/, "+07:00"));
  if (!Number.isFinite(at) || now - at > GPS_MAX_AGE_MS) return null;
  return Math.round(haversineKm(driver.latitude, driver.longitude, pickup.latitude, pickup.longitude) * 10) / 10;
}

/** kmFromFix when it is more than FAR_ASSIGN_KM, else null. */
export function farFromPickupKm(driver: Fix | null | undefined, pickup: Point | null | undefined, now = Date.now()): number | null {
  const km = kmFromFix(driver, pickup, now);
  return km != null && km > FAR_ASSIGN_KM ? km : null;
}

/** One driver's Lịch ca rows for today as "06:00–14:00, 17:00–21:00" and whether
 *  `nowMin` (minutes since VN midnight) falls inside one. Null with no rows. An end
 *  before its start runs past midnight. */
export function todayHours(rows: Pick<DriverShift, "day_type" | "start_time" | "end_time">[], nowMin: number): { text: string; on: boolean } | null {
  if (!rows.length) return null;
  const work = rows.filter((r) => r.day_type === "working" && r.start_time && r.end_time);
  if (!work.length) return { text: rows.some((r) => r.day_type === "holiday") ? "Nghỉ lễ" : "Nghỉ", on: false };
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const on = work.some((r) => {
    const s = min(r.start_time!), e = min(r.end_time!);
    return e > s ? nowMin >= s && nowMin < e : nowMin >= s || nowMin < e;
  });
  return { text: work.map((r) => `${r.start_time!.slice(0, 5)}–${r.end_time!.slice(0, 5)}`).join(", "), on };
}
