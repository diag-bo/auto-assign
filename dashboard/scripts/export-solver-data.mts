/**
 * Export everything a routing / assignment solver needs into ../../solver-data/ as CSV.
 *
 *   npx tsx --env-file=.env.production.local scripts/export-solver-data.mts
 *
 * Read-only: SELECTs over PostgREST with the service-role key, nothing is written back.
 * Contact details, tokens and bot ids are deliberately left out — a solver never needs them.
 * Timestamps are converted to Vietnam time (+07:00). See solver-data/README.md.
 */
import fs from "node:fs";
import path from "node:path";
import { PSC_ROUTES, PSC_CLOSING } from "../src/lib/psc-routes-data";

const BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!BASE || !KEY) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing — pass --env-file");
const OUT = path.resolve(import.meta.dirname, "../../solver-data");
fs.mkdirSync(OUT, { recursive: true });

type Row = Record<string, any>;

async function all(table: string, select: string, order: string, filter = ""): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const url = `${BASE}/rest/v1/${table}?select=${encodeURIComponent(select)}&order=${order}&limit=1000&offset=${rows.length}${filter && "&" + filter}`;
    const r = await fetch(url, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
    if (!r.ok) throw new Error(`${table}: ${r.status} ${await r.text()}`);
    const page: Row[] = await r.json();
    if (!page.length) return rows;
    rows.push(...page);
  }
}

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
function csv(name: string, rows: Row[], cols: string[]) {
  const body = [cols.join(","), ...rows.map(r => cols.map(c => cell(r[c])).join(","))].join("\n");
  fs.writeFileSync(path.join(OUT, name), "﻿" + body + "\n"); // BOM so Excel reads Vietnamese
  console.log(`${name.padEnd(22)} ${rows.length}`);
}
/** UTC ISO → "YYYY-MM-DDTHH:MM:SS+07:00". */
const vn = (s?: string | null) => s ? new Date(Date.parse(s) + 7 * 3600e3).toISOString().slice(0, 19) + "+07:00" : "";
const hhmm = (t?: string | null) => t ? t.slice(0, 5) : "";

// ── Network ────────────────────────────────────────────────────────────────
const codeOf = (name: string) => name.replace(/^(BRA|3PL)\s*-\s*/, "");
const branchCode = new Map<string, string>();
for (const r of PSC_ROUTES) {
  branchCode.set(r.pickup, codeOf(r.psc_pickup));
  if (r.via_pickup) branchCode.set(r.via_pickup, codeOf(r.via_pickup_name));
}
csv("psc_routes.csv", PSC_ROUTES.map(r => ({
  psc: codeOf(r.psc_pickup), customer_id: r.pickup, lat: r.lat, lng: r.lon,
  dropoff: r.dropoff_location, dropoff_customer_id: r.dropoff,
  tier: r.dropoff_location === "BRA - D001" ? 1 : r.dropoff_location.startsWith("3PL") ? 3 : 2,
  via_pickup: r.via_pickup_name && codeOf(r.via_pickup_name), via_pickup_customer_id: r.via_pickup,
  closes: PSC_CLOSING[codeOf(r.psc_pickup)]?.close ?? "", next_psc_after_close: PSC_CLOSING[codeOf(r.psc_pickup)]?.next ?? "",
  no_request: r.no_request,
})), ["psc", "customer_id", "lat", "lng", "dropoff", "dropoff_customer_id", "tier", "via_pickup", "via_pickup_customer_id", "closes", "next_psc_after_close", "no_request"]);

const [clients, volume, setup, etaStats] = await Promise.all([
  all("master_clients_read", "customer_id,client_code,customer_name,address_line_1,new_ward,latitude,longitude,nearest_psc_id,nearest_psc_name,nearest_psc_km,default_dropoff_id,default_dropoff_name,is_active", "customer_id"),
  all("pickup_volume_stats", "pickup_customer_id,total_pickups,average_per_day", "pickup_customer_id"),
  all("pickup_setup", "pick_id,eta_mins,drop_id", "lc_location_id"),
  all("pickup_eta_stats_30d", "pickup_customer_id,n,median_mins,p80_mins", "pickup_customer_id"),
]);
const by = (rows: Row[], k: string) => new Map(rows.map(r => [String(r[k]), r]));
const vol = by(volume, "pickup_customer_id"), set = by(setup, "pick_id"), eta = by(etaStats, "pickup_customer_id");
const nameOf = new Map(clients.map(c => [c.customer_id, c.customer_name]));
csv("locations.csv", clients.map(c => ({
  ...c, diag_branch: branchCode.get(c.customer_id) ?? "",
  pickups_60d: vol.get(c.customer_id)?.total_pickups ?? 0, pickups_per_day: vol.get(c.customer_id)?.average_per_day ?? 0,
  promised_eta_mins: set.get(c.customer_id)?.eta_mins ?? "", portal_dropoff_id: set.get(c.customer_id)?.drop_id ?? "",
  measured_median_mins: eta.get(c.customer_id)?.median_mins ?? "", measured_p80_mins: eta.get(c.customer_id)?.p80_mins ?? "",
})), ["customer_id", "client_code", "customer_name", "diag_branch", "is_active", "latitude", "longitude", "address_line_1", "new_ward",
  "nearest_psc_id", "nearest_psc_name", "nearest_psc_km", "default_dropoff_id", "default_dropoff_name", "portal_dropoff_id",
  "pickups_60d", "pickups_per_day", "promised_eta_mins", "measured_median_mins", "measured_p80_mins"]);

csv("tpl_partners.csv", await all("master_tpl_entries", "psc_tinh,tpl_name,tpl_uuid,address", "id", "active=eq.true"),
  ["psc_tinh", "tpl_name", "tpl_uuid", "address"]);

// ── Fleet ──────────────────────────────────────────────────────────────────
const drivers = await all("master_drivers", "driver_id,first_name,last_name,roster,is_active,start_customer_id,end_customer_id,shift_time_start,shift_time_end", "driver_id");
csv("drivers.csv", drivers.map(d => {
  const cartrackName = `${d.last_name ?? ""} ${d.first_name ?? ""}`.trim();
  // Accounts off the roster (mostly inactive) carry the staff code only inside the Cartrack name.
  const code: string = d.roster?.employee_code || cartrackName.match(/\b(DC|PT)\d{6}\b/)?.[0] || "";
  return {
    driver_id: d.driver_id, employee_code: code, is_active: d.is_active,
    full_name: d.roster?.employee_full_name || cartrackName,
    // DCBU / PTBU = backup accounts; anything else without a code is a trainee, test or proxy account.
    contract: /^DC|\bDCBU\b/.test(code || cartrackName) ? "full_time" : /^PT\d|\bPTBU\b/.test(code || cartrackName) ? "part_time" : "other",
    roster_label: d.roster?.Driver ?? "", start_customer_id: d.start_customer_id, end_customer_id: d.end_customer_id,
    cartrack_shift_start: d.shift_time_start, cartrack_shift_end: d.shift_time_end,
  };
}), ["driver_id", "employee_code", "full_name", "contract", "is_active", "roster_label", "start_customer_id", "end_customer_id", "cartrack_shift_start", "cartrack_shift_end"]);

csv("driver_shifts.csv", await all("driver_shifts", "shift_date,employee_code,driver_id,slot,day_type,start_time,end_time,holiday_name,leave_start,leave_end,source", "shift_date,employee_code,slot"),
  ["shift_date", "employee_code", "driver_id", "slot", "day_type", "start_time", "end_time", "holiday_name", "leave_start", "leave_end", "source"]);

const leave = await all("master_leave_read", "id,linked_driver_id,starts_on,ends_on,starts_at,ends_at,row_data,master_leave_substitutes", "id", "active=eq.true");
csv("leave.csv", leave.map(l => ({
  leave_id: l.id, driver_id: l.linked_driver_id, starts_on: l.starts_on, ends_on: l.ends_on,
  starts_at: hhmm(l.starts_at), ends_at: hhmm(l.ends_at), kind: l.row_data?.["Loại Nghỉ"] ?? "",
  substitutes: (l.master_leave_substitutes ?? []).filter((s: Row) => s?.driver_id)
    .sort((a: Row, b: Row) => a.selection_order - b.selection_order)
    .map((s: Row) => s.driver_id + (s.starts_at ? `@${hhmm(s.starts_at)}-${hhmm(s.ends_at)}` : "")).join("|"),
})), ["leave_id", "driver_id", "starts_on", "ends_on", "starts_at", "ends_at", "kind", "substitutes"]);

csv("sunday_roster.csv", await all("master_sunday_roster", "work_date,area,driver_id,raw_name,shift", "work_date,sort,id"),
  ["work_date", "area", "driver_id", "raw_name", "shift"]);

// ── Assignment rules ───────────────────────────────────────────────────────
const [rules, ruleDrivers] = await Promise.all([
  all("master_config_rules", "id,day_type,assignment_mode,pickup_customer_id,dropoff_customer_id,alternate_dropoff_customer_id,shift_start,shift_end,areas", "id", "active=eq.true"),
  all("master_rule_drivers", "rule_id,driver_id,selection_order", "rule_id,selection_order,driver_id"),
]);
const driversOf = new Map<number, string[]>();
for (const d of ruleDrivers) driversOf.set(d.rule_id, [...(driversOf.get(d.rule_id) ?? []), d.driver_id]);
csv("rules.csv", rules.map(r => ({
  rule_id: r.id, day_type: r.day_type, mode: r.assignment_mode, pickup_customer_id: r.pickup_customer_id,
  pickup_name: nameOf.get(r.pickup_customer_id) ?? "", dropoff_scope_id: r.dropoff_customer_id,
  alt_dropoff_id: r.alternate_dropoff_customer_id, shift_start: hhmm(r.shift_start), shift_end: hhmm(r.shift_end),
  driver_ids: (driversOf.get(r.id) ?? []).join("|"), areas: (r.areas ?? []).join("|"),
})), ["rule_id", "day_type", "mode", "pickup_customer_id", "pickup_name", "dropoff_scope_id", "alt_dropoff_id", "shift_start", "shift_end", "driver_ids", "areas"]);

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
csv("recurring_jobs.csv", (await all("master_schedule_jobs", "id,pickup_id,dropoff_id,driver_id,delivery_window,window_end,sent_to_driver_before,days,reference", "id", "active=eq.true"))
  .map(s => ({ ...s, delivery_window: hhmm(s.delivery_window), window_end: hhmm(s.window_end), days: DAYS.filter((_, i) => s.days?.[i]).join("|") })),
  ["id", "reference", "pickup_id", "dropoff_id", "driver_id", "delivery_window", "window_end", "sent_to_driver_before", "days"]);

// ── Travel ─────────────────────────────────────────────────────────────────
csv("road_distances.csv", (await all("road_distances", "value,created_at", "key")).map(({ value: v, created_at }) => ({
  from_lat: v.from?.lat, from_lng: v.from?.lon, to_lat: v.to?.lat, to_lng: v.to?.lon,
  distance_km: v.distance_km, eta_mins: v.eta_mins, created_at: vn(created_at),
})), ["from_lat", "from_lng", "to_lat", "to_lng", "distance_km", "eta_mins", "created_at"]);

// ── History (Cartrack retains ~60 days) ────────────────────────────────────
csv("jobs_history.csv", (await all("pay_jobs", "trip_date,job_id,reference_number,driver_id,pickup_customer_id,pickup_lat,pickup_lng,pickup_arrived_ts,pickup_completed_ts,dropoff_customer_id,dropoff_lat,dropoff_lng,dropoff_completed_ts,distance_km", "id"))
  .map(j => ({ ...j, pickup_arrived_ts: vn(j.pickup_arrived_ts), pickup_completed_ts: vn(j.pickup_completed_ts), dropoff_completed_ts: vn(j.dropoff_completed_ts) })),
  ["trip_date", "job_id", "reference_number", "driver_id", "pickup_customer_id", "pickup_lat", "pickup_lng", "pickup_arrived_ts", "pickup_completed_ts", "dropoff_customer_id", "dropoff_lat", "dropoff_lng", "dropoff_completed_ts", "distance_km"]);

csv("pickup_requests.csv", (await all("pickup_eta", "job_id,trip_date,pickup_customer_id,scheduled_ts,arrived_ts,arrived_basis,has_window,pickup_completed_ts", "job_id"))
  .map(p => ({ ...p, scheduled_ts: vn(p.scheduled_ts), arrived_ts: vn(p.arrived_ts), pickup_completed_ts: vn(p.pickup_completed_ts) })),
  ["job_id", "trip_date", "pickup_customer_id", "scheduled_ts", "arrived_ts", "arrived_basis", "has_window", "pickup_completed_ts"]);

csv("legs_history.csv", (await all("tat_legs", "trip_date,driver_id,seq,from_job_id,from_customer_id,from_lat,from_lng,departed_ts,to_job_id,to_customer_id,to_lat,to_lng,arrived_ts,available_at,tat_mins,idle_mins,distance_km,eta_mins,unscored", "id"))
  .map(l => ({ ...l, departed_ts: vn(l.departed_ts), arrived_ts: vn(l.arrived_ts), available_at: vn(l.available_at) })),
  ["trip_date", "driver_id", "seq", "from_job_id", "from_customer_id", "from_lat", "from_lng", "departed_ts", "to_job_id", "to_customer_id", "to_lat", "to_lng", "arrived_ts", "available_at", "tat_mins", "idle_mins", "distance_km", "eta_mins", "unscored"]);

// ── Business rules the engine enforces in code (values copied from src/lib, 2026-11-14) ──
fs.writeFileSync(path.join(OUT, "constraints.json"), JSON.stringify({
  timezone: "Asia/Ho_Chi_Minh",
  central_lab: "D001",
  engine_hours: { start: "05:30", end: "22:00", cycle_every_mins: 3 },               // auto-arm.ts
  evening_cutoff: { after: "19:30", rule: "bookings after this go to the next day" },  // job-filters.ts NOTE_RELEASE_CUTOFF_MIN
  max_open_tasks_per_driver: 3,       // smart-rank.ts MAX_OPEN_TASKS; ignored if it would leave nobody
  smart_rank: { gps_tiebreak_band_km: 1.2, idle_tiebreak_band_mins: 30, recheck_min_gain_mins: 5, recheck_min_age_mins: 10 },
  travel_target: { mins_per_km: 4, formula: "max(1, ceil(km)) * 4" },               // tat.ts
  psc_closing: { hours: PSC_CLOSING, lead_mins: 10, active_from: "18:50", days: "mon-sat" }, // psc-closing.ts
  rule_semantics: {
    fixed: "one driver; two fixed rules on duty at once for a pickup = CLASH (job blocked)",
    smart: "candidate list; closest by road distance from where the driver has actually been wins",
    dropoff_scope_id: "blank = any destination; set = rule applies only to jobs going there (most specific wins)",
    alt_dropoff_id: "rewrites the job's destination",
    sunday: "rules carry areas; drivers = sunday_roster rows for that date and area",
    duplicate: "same pickup→dropoff already active today is rejected (PSC tỉnh exempt)",
  },
  cost: { part_time_vnd_per_hour: 30000, part_time_vnd_per_km: 2000, bo_runner_vnd_per_hour: 35000, holiday_multiplier: 3 }, // pay.ts
}, null, 2) + "\n");
console.log("constraints.json       written");
