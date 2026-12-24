/**
 * VIP clients (Master Setup → "Khách VIP"): per-client promises, checked every engine
 * cycle against the job lists the cycle ALREADY holds, and posted once per job per rule
 * to the admin Zalo group.
 *
 *   Lấy mẫu trong X phút : from booking (scheduled_delivery_ts; overnight bookings from
 *                          07:00) or, for a pickup with a window ("Hẹn giờ"), from the
 *                          window's START → the driver ARRIVES at the client.
 *   Giao trong X phút    : from the sample being collected (pickup completed) → the
 *                          driver ARRIVES at the drop-off.
 *
 * Both rules are checked separately (user, 2026-12-14): a late pickup does not move the
 * drop-off clock, so one late pickup raises one alert, not two.
 *
 * A breach is raised the first cycle that sees it: still not arrived past the deadline,
 * or arrived late within the last LATE_ARRIVAL_LOOKBACK_MIN (it happened between two
 * cycles). Older late arrivals are history, not news, so a deploy does not flood the group.
 *
 * What happens after the first drop-off (PSC wait, arrival at the lab) is lib/vip-lab.ts.
 *
 * Cost: no Cartrack call, no new schedule. The rule list is one tiny Supabase read per
 * instance per RULES_TTL_MS; a breach costs one Redis SET NX (claimLateAlert), one Zalo
 * message and one Supabase insert. The "last action" line comes from the same lists;
 * the road-distance line the general late alarm adds is left out (a billed lookup).
 */
import { isCompletedOrRejectedStop } from "./job-filters";
import { placeLabel } from "./place-label";
import { sbSelect, sbUpsert } from "./supabase-rest";
import { parseVnTimestamp, vnTimestamp } from "./time";

export interface VipRule {
  customer_id: string;
  customer_name: string;
  pickup_within_min: number | null;
  dropoff_within_min: number | null;
  /** Dropped at the PSC → the bag leaves it (lib/vip-lab.ts). */
  psc_leave_within_min?: number | null;
  /** Booking → every sample scanned at the lab (lib/vip-lab.ts). */
  lab_within_min?: number | null;
  note: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

export type VipKind = "pickup" | "dropoff" | "psc" | "lab";

export interface VipBreach {
  job_id: number;
  kind: VipKind;
  customer_id: string;
  /** The pickup client's Cartrack name. */
  customer_name: string | null;
  dropoff_name: string | null;
  limit_min: number;
  /** When the clock started, and what started it ("đặt" / "hẹn" / "lấy mẫu"). */
  started_ms: number;
  start_ref: string;
  deadline_ms: number;
  /** Set when the driver did arrive, late. */
  arrived_ms: number | null;
  minutes_over: number;
  driver_id: string | null;
  driver_name: string | null;
}

/** No clock runs before the working day starts — same floor as the general late alarm. */
export const VIP_CLOCK_START = "07:00:00";
/** A late arrival is still posted if it happened this recently (between two cycles). */
export const LATE_ARRIVAL_LOOKBACK_MIN = 15;
export const MIN_LIMIT = 5;
export const MAX_LIMIT = 720;
export const RULES_TTL_MS = 10 * 60_000;

/** Whole minutes in [MIN_LIMIT, MAX_LIMIT], or null for blank. undefined = invalid. */
export function parseLimit(v: unknown): number | null | undefined {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < MIN_LIMIT || n > MAX_LIMIT) return undefined;
  return n;
}

const hhmm = (ms: number) => vnTimestamp(new Date(ms)).slice(11, 16);

/** The window's start on `today` ("09:00:00+07:00" / "09:00"), as epoch ms. */
function windowStartMs(timeFrom: unknown, today: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(timeFrom ?? ""));
  if (!m) return null;
  const ms = parseVnTimestamp(`${today} ${m[1].padStart(2, "0")}:${m[2]}:00`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Earliest of arrived / completed — the moment the driver was at the stop. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reachedMs(stop: any): number | null {
  const ts = [stop?.activity_arrived_ts, stop?.activity_completed_ts]
    .filter((t): t is string => typeof t === "string" && t.length >= 16)
    .map((t) => parseVnTimestamp(t).getTime())
    .filter(Number.isFinite);
  return ts.length ? Math.min(...ts) : null;
}

/** When a client's clock starts: the pickup window's START, else the booking (07:00 at the earliest). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pickupClock(job: any, pickup: any, today: string): { started: number; ref: string } | null {
  const win = pickup?.delivery_windows?.[0];
  const fromWin = win?.time_from ? windowStartMs(win.time_from, today) : null;
  if (fromWin != null) return { started: fromWin, ref: `hẹn ${hhmm(fromWin)}` };
  const booked = parseVnTimestamp(job.scheduled_delivery_ts).getTime();
  if (!Number.isFinite(booked)) return null;
  const clockStart = parseVnTimestamp(`${today} ${VIP_CLOCK_START}`).getTime();
  return { started: Math.max(booked, clockStart), ref: booked < clockStart ? `tính từ ${VIP_CLOCK_START.slice(0, 5)}` : `đặt ${hhmm(booked)}` };
}

/**
 * Pure. Every VIP breach due now in `jobs` (today's unassigned, open and completed jobs;
 * a job id seen twice counts once). `skip` drops jobs that are not client requests
 * (plan slots, engine legs, Diag-location pickups — assign.ts's isInternalOrPlanJob).
 */
export function computeVipBreaches(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  jobs: any[],
  rules: ReadonlyMap<string, VipRule>,
  today: string,
  now: number = Date.now(),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  skip: (job: any) => boolean = () => false,
): VipBreach[] {
  if (!rules.size) return [];
  const lookback = LATE_ARRIVAL_LOOKBACK_MIN * 60_000;
  const seen = new Set<number>();
  const out: VipBreach[] = [];

  for (const job of jobs) {
    if (!job || seen.has(job.job_id)) continue;
    seen.add(job.job_id);
    if (![2, 4, 5].includes(job.job_status_id)) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stops = (job.stops ?? []) as any[];
    const pickup = stops.find((s) => s.stop_type_id === 1);
    const rule = pickup?.customer_id ? rules.get(pickup.customer_id) : undefined;
    if (!rule || skip(job)) continue;
    const dropoff = stops.find((s) => s.stop_type_id === 2) ?? null;
    const d = job.driver;
    const base = {
      job_id: job.job_id,
      customer_id: rule.customer_id,
      customer_name: pickup.customer_name ?? rule.customer_name ?? null,
      dropoff_name: dropoff?.customer_name ?? null,
      driver_id: job.delivery_driver_id ?? null,
      driver_name: job.delivery_driver_id && d ? `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || null : null,
    };

    /** Late = not reached past the deadline, or reached late and recently. */
    const judge = (kind: VipKind, limit: number, started: number, ref: string, reached: number | null, closed: boolean) => {
      const deadline = started + limit * 60_000;
      if (reached != null) {
        if (reached > deadline && now - reached <= lookback) {
          out.push({ ...base, kind, limit_min: limit, started_ms: started, start_ref: ref, deadline_ms: deadline,
            arrived_ms: reached, minutes_over: Math.floor((reached - deadline) / 60_000) });
        }
        return;
      }
      if (closed || now < deadline) return;
      out.push({ ...base, kind, limit_min: limit, started_ms: started, start_ref: ref, deadline_ms: deadline,
        arrived_ms: null, minutes_over: Math.floor((now - deadline) / 60_000) });
    };

    // ── Pickup: booking / window start → arrived at the client.
    if (rule.pickup_within_min) {
      const clock = pickupClock(job, pickup, today);
      const started = clock?.started ?? null, ref = clock?.ref ?? "";
      if (started != null && started <= now) {
        const reached = reachedMs(pickup);
        const closed = isCompletedOrRejectedStop(pickup.stop_status_id ?? 0) || job.job_status_id === 5;
        judge("pickup", rule.pickup_within_min, started, ref, reached, closed);
      }
    }

    // ── Drop-off: sample collected → arrived at the drop-off.
    if (rule.dropoff_within_min && dropoff) {
      const collected = typeof pickup.activity_completed_ts === "string" && pickup.activity_completed_ts.startsWith(today)
        ? parseVnTimestamp(pickup.activity_completed_ts).getTime() : NaN;
      if (Number.isFinite(collected)) {
        const reached = reachedMs(dropoff);
        const closed = isCompletedOrRejectedStop(dropoff.stop_status_id ?? 0) || job.job_status_id === 5;
        judge("dropoff", rule.dropoff_within_min, collected, `lấy mẫu ${hhmm(collected)}`, reached, closed);
      }
    }
  }
  return out;
}

const dur = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m} phút`;
};

/** The Zalo text. `driverLine` / `lastLine` come from the caller (assign.ts owns them). */
export function formatVipAlert(b: VipBreach, driverLine: string, lastLine: string | null): string {
  const what = b.kind === "pickup" ? "lấy mẫu" : "giao mẫu";
  const promise = `cam kết ${b.limit_min} phút từ lúc ${b.start_ref}`;
  const head = b.arrived_ms != null
    ? `⭐ VIP ${what} trễ ${dur(b.minutes_over)}: tới lúc ${hhmm(b.arrived_ms)} (${promise})`
    : `⭐ VIP trễ ${what} ~${dur(b.minutes_over)} (${promise}, hạn ${hhmm(b.deadline_ms)})`;
  const client = b.customer_name ? placeLabel(b.customer_name) : "N/A";
  const place = b.kind === "dropoff" && b.dropoff_name ? `${client} → ${placeLabel(b.dropoff_name)}` : client;
  return [
    head,
    place,
    driverLine,
    ...(lastLine && b.arrived_ms == null ? [lastLine] : []),
    `https://fleetweb-vn.cartrack.com/delivery/map?job=${b.job_id}`,
  ].join("\n");
}

// ── Rules: one small read per instance per RULES_TTL_MS ─────────────────────
let cache: { at: number; rules: Map<string, VipRule> } | null = null;

/** Every VIP rule by pickup customer id. A failed read keeps the last good list (or
 *  none) until the next TTL, so a missing table never costs a read every cycle. */
export async function loadVipRules(now = Date.now()): Promise<Map<string, VipRule>> {
  if (cache && now - cache.at < RULES_TTL_MS) return cache.rules;
  try {
    const rows = await sbSelect<VipRule>("vip_clients", "select=*&limit=1000");
    cache = { at: now, rules: new Map(rows.map((r) => [r.customer_id, r])) };
  } catch (e) {
    console.error("[vip-sla] rules unreadable:", String(e).slice(0, 160));
    cache = { at: now, rules: cache?.rules ?? new Map() };
  }
  return cache.rules;
}

/** After a save on this instance; others pick it up within RULES_TTL_MS. */
export function bustVipRules(): void { cache = null; }

/** Records a sent alert for the tab's "Lần trễ gần đây". Never throws. */
export async function recordVipBreach(b: VipBreach): Promise<void> {
  const iso = (ms: number) => new Date(ms).toISOString();
  try {
    await sbUpsert("vip_breaches", [{
      job_id: b.job_id, kind: b.kind, customer_id: b.customer_id, customer_name: b.customer_name,
      dropoff_name: b.dropoff_name, limit_min: b.limit_min, started_at: iso(b.started_ms),
      deadline_at: iso(b.deadline_ms), arrived_at: b.arrived_ms == null ? null : iso(b.arrived_ms),
      minutes_over: b.minutes_over, driver_name: b.driver_name,
    }], "job_id,kind", 500, true);
  } catch (e) {
    console.error("[vip-sla] breach not recorded:", String(e).slice(0, 160));
  }
}
