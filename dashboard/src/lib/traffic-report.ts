/**
 * "Báo kẹt xe": a driver stuck in traffic taps one button mid-trip, so a TAT miss on
 * that leg can be explained later (2026-12-10).
 *
 * FREE BY CONSTRUCTION. Nothing here calls a billed map API. At the tap the server
 * reads two things Cartrack already gives for nothing — the driver's route in order
 * (delivery_timeline_route_list, with each stop's coordinates) and the Cartrack app's
 * last fix (delivery_drivers_list) — and stores the leg + the fix. The "picture" is
 * drawn when someone LOOKS: an OpenStreetMap view (Leaflet, already in the app) and a
 * Google Maps directions link built from the stored coordinates (Maps URLs, no key,
 * no request billed to us). A Google Static Maps image per tap was considered and left
 * out: it is billed per image, and it cannot show the traffic layer anyway.
 *
 * Caveat the screens repeat: a Google Maps link opened later shows the traffic THEN,
 * not at the tap. The evidence is the tap time, where the driver stood, and the
 * leg's own TAT.
 *
 * The TRAFFIC PICTURE is the driver's own (user, 2026-12-10): after the tap the page
 * opens Google Maps on their phone, directions to the stop they are heading for, which
 * shows live traffic on the route for free; they screenshot it and attach it. The
 * file goes to Cartrack as a public proof link (lib/cartrack-files.ts, the Cập nhật
 * công carrier) — no storage bill, nothing through a paid API.
 */
import { isChamCong } from "./job-filters";
import type { TimelineStop } from "./types";

export interface LegStop {
  stop_id: number;
  job_id: number;
  name: string;
  customer_id: string | null;
  lat: number | null;
  lon: number | null;
}

export interface CurrentLeg {
  /** The place the driver reached most recently today. Null = none yet. */
  from: (LegStop & { at: string }) | null;
  /** The next place on the route that is not done yet. Null = nothing left. */
  to: LegStop | null;
  /** Every other place still ahead, in route order — the driver may be going to one
   *  of these instead (drivers re-sequence their run). Capped. */
  ahead: LegStop[];
}

const STOP_DONE = new Set([4, 5]); // completed, rejected
const SAME_PLACE_KM = 0.05;
const MAX_AHEAD = 6;

const ts19 = (s: string | null | undefined): string | null =>
  typeof s === "string" && s.length >= 19 ? s.slice(0, 19) : null;
const isDone = (s: TimelineStop) => !!s.activityCompletedTs || STOP_DONE.has(s.stopStatusId);
const reachedAt = (s: TimelineStop) =>
  ts19(s.activityCompletedTs) ?? ts19(s.activityArrivedTs) ?? (isDone(s) ? ts19(s.activityStartedTs) : null);
const coords = (s: TimelineStop) =>
  Number.isFinite(s.latitude) && Number.isFinite(s.longitude) && !(s.latitude === 0 && s.longitude === 0)
    ? { lat: s.latitude, lon: s.longitude } : null;

function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Same customer, or the same spot: Cartrack lists each job's stop at one clinic on its own. */
function samePlace(a: TimelineStop, b: TimelineStop): boolean {
  if (a.customerId && a.customerId === b.customerId) return true;
  const ca = coords(a), cb = coords(b);
  return !!ca && !!cb && km(ca, cb) < SAME_PLACE_KM;
}

function ref(s: TimelineStop): LegStop {
  const c = coords(s);
  return { stop_id: s.stopId, job_id: s.jobId, name: s.customerName ?? "", customer_id: s.customerId || null, lat: c?.lat ?? null, lon: c?.lon ?? null };
}

/** The leg a driver is on right now, from their route in Cartrack's order. Chấm công
 *  stops are not trips. "From" is where they most recently were, whatever its place in
 *  the planned order; "to" is the first unfinished place after it in that order, else
 *  the first unfinished one at all. */
export function currentLeg(stops: TimelineStop[]): CurrentLeg {
  const work = stops.filter((s) => s?.jobId != null && !isChamCong(s) && (s.jobStatusId == null || s.jobStatusId === 4 || s.jobStatusId === 5));
  let from: TimelineStop | null = null;
  let fromAt = "";
  for (const s of work) {
    const at = reachedAt(s);
    if (at && at > fromAt) { from = s; fromAt = at; }
  }
  // Unfinished, one entry per place, and never the place they are standing at.
  const open: TimelineStop[] = [];
  const idx = from ? work.indexOf(from) : -1;
  const order = idx >= 0 ? [...work.slice(idx + 1), ...work.slice(0, idx)] : work;
  for (const s of order) {
    if (isDone(s) || s.activityArrivedTs) continue;
    if (from && samePlace(s, from)) continue;
    if (open.some((o) => samePlace(o, s))) continue;
    open.push(s);
  }
  return {
    from: from ? { ...ref(from), at: fromAt } : null,
    to: open[0] ? ref(open[0]) : null,
    ahead: open.slice(1, 1 + MAX_AHEAD).map(ref),
  };
}

type Pt = { lat: number | null; lon: number | null } | null | undefined;
const ok = (p: Pt): p is { lat: number; lon: number } =>
  !!p && typeof p.lat === "number" && typeof p.lon === "number" && Number.isFinite(p.lat) && Number.isFinite(p.lon);
const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

/** Google Maps directions from → (where the driver stood) → to, by road. A Maps URL:
 *  it opens Google Maps for whoever clicks it and bills nobody. Null without both ends. */
export function mapsLink(from: Pt, to: Pt, driver?: Pt): string | null {
  if (!ok(from) || !ok(to)) return null;
  const q = new URLSearchParams({ api: "1", origin: ll(from), destination: ll(to), travelmode: "driving" });
  if (ok(driver)) q.set("waypoints", ll(driver));
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Google Maps on the DRIVER's phone: directions from where they are now (no origin
 *  = the phone's own location) to the stop they are heading for. Google colours the
 *  route by live traffic, which is what the driver screenshots. */
export function phoneMapsLink(to: Pt): string | null {
  if (!ok(to)) return null;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: ll(to), travelmode: "driving" }).toString()}`;
}

/** Screenshots on one report, all taps together, and per upload. */
export const MAX_PHOTOS = 6;
export const MAX_PHOTOS_PER_UPLOAD = 3;
const MAX_PHOTO_BYTES = 3_000_000;
const PHOTO_DATA_URL = /^data:image\/(png|jpe?g|webp|heic);base64,[A-Za-z0-9+/=]+$/;

/** The screenshots a driver sends, or why not. Same limits as Cập nhật công's proof. */
export function checkPhotos(files: unknown, already: number): string | null {
  const list = Array.isArray(files) ? files : [];
  if (list.length === 0) return "Chọn ảnh chụp màn hình.";
  if (list.length > MAX_PHOTOS_PER_UPLOAD) return `Tối đa ${MAX_PHOTOS_PER_UPLOAD} ảnh mỗi lần.`;
  if (already + list.length > MAX_PHOTOS) return `Mỗi lần báo kẹt xe giữ tối đa ${MAX_PHOTOS} ảnh.`;
  let bytes = 0;
  for (const f of list) {
    const { name, dataUrl } = (f ?? {}) as { name?: unknown; dataUrl?: unknown };
    if (typeof name !== "string" || name.length > 120 || typeof dataUrl !== "string" || !PHOTO_DATA_URL.test(dataUrl)) return "Chỉ nhận ảnh.";
    bytes += Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);
  }
  if (bytes > MAX_PHOTO_BYTES) return "Ảnh quá lớn — tối đa 3 MB mỗi lần.";
  return null;
}

export interface TrafficReport {
  id: number;
  driver_id: string;
  driver_name: string | null;
  reported_at: string;
  last_reported_at: string;
  taps: number;
  from_job_id: number | null;
  from_name: string | null;
  from_lat: number | null;
  from_lon: number | null;
  to_job_id: number | null;
  to_name: string | null;
  to_lat: number | null;
  to_lon: number | null;
  driver_lat: number | null;
  driver_lon: number | null;
  position_age_s: number | null;
  photo_urls: string[];
  /** Per photo, the traffic colours read off it (lib/traffic-color.ts); null = no route found. */
  photo_jam?: ({ red: number; orange: number } | null)[] | null;
}

export interface LegForMatch {
  seq: number;
  from_job_id: number | null;
  to_job_id: number | null;
  departed_ts: string | null;
  arrived_ts: string | null;
}

/** Minutes either side of a leg in which a tap still counts as on it: the driver may tap
 *  just before Cartrack marks them left, or a little after reaching the stop. */
const GRACE_MS = 5 * 60_000;

/** The archived leg a report belongs to, or null (today, or a leg the archive never cut).
 *  A leg counts when the tap falls inside it (± GRACE_MS); among several, one that ends
 *  at the job the driver was heading for wins, then the one that started last before
 *  the tap. */
export function matchLeg<L extends LegForMatch>(r: Pick<TrafficReport, "reported_at" | "to_job_id">, legs: L[]): L | null {
  const at = Date.parse(r.reported_at);
  if (!Number.isFinite(at)) return null;
  let best: L | null = null;
  let bestScore = -Infinity;
  for (const l of legs) {
    const dep = l.departed_ts ? Date.parse(l.departed_ts) : NaN;
    const arr = l.arrived_ts ? Date.parse(l.arrived_ts) : NaN;
    if (!Number.isFinite(dep) || !Number.isFinite(arr)) continue;
    if (at < dep - GRACE_MS || at > arr + GRACE_MS) continue;
    const inside = at >= dep && at <= arr;
    const score = (r.to_job_id != null && l.to_job_id === r.to_job_id ? 2e13 : 0) + (inside ? 1e13 : 0) + dep;
    if (score > bestScore) { best = l; bestScore = score; }
  }
  return best;
}
