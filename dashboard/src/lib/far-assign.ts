import { haversineKm } from "./distance";

/** A hand-assign whose driver is further than this (straight line) from the pickup
 *  is reported back to the admin. Straight line on purpose: it is free, and a road
 *  lookup is a billed request spent on a warning. ~20 km straight ≈ 25–30 km road. */
export const FAR_ASSIGN_KM = 20;

/** A fix older than this says where the driver WAS, not where they are. */
export const GPS_MAX_AGE_MS = 30 * 60_000;

type Fix = { latitude?: number | null; longitude?: number | null; positionUpdatedTs?: string | null };
type Point = { latitude?: number | null; longitude?: number | null };

/** Straight-line km from the driver's live fix to the pickup when it is more than
 *  FAR_ASSIGN_KM, else null. Null as well without a fix from the last 30 min: a
 *  warning built on a stale position is the kind people learn to ignore. */
export function farFromPickupKm(driver: Fix | null | undefined, pickup: Point | null | undefined, now = Date.now()): number | null {
  if (driver?.latitude == null || driver.longitude == null || pickup?.latitude == null || pickup.longitude == null) return null;
  // "2026-11-03 17:56:51.704844+07" — fleetweb's spelling.
  const at = Date.parse(String(driver.positionUpdatedTs ?? "").replace(" ", "T").replace(/\+07$/, "+07:00"));
  if (!Number.isFinite(at) || now - at > GPS_MAX_AGE_MS) return null;
  const km = haversineKm(driver.latitude, driver.longitude, pickup.latitude, pickup.longitude);
  return km > FAR_ASSIGN_KM ? Math.round(km * 10) / 10 : null;
}
