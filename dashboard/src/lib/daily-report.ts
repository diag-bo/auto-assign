/**
 * One day of Hiệu suất in the shape of the Logistics Daily Report's "Report" tab:
 * TAT pass/fail by FT/PT and trips by group. Attendance is Bảng ca's own verdict
 * (lib/shift-grid-data), counted in the route.
 *
 * The TAT counts are OUR legs and OUR verdict (tat_legs.on_time — the fair-start
 * clock against the higher of the km rule and the map ETA), not the spreadsheet's
 * raw stopwatch. The two will not agree to the leg, by decision (supervisor,
 * 2026-12-02: "use our logic").
 *
 * Pure: the route does the reading. `scripts/daily-report.test.mts`.
 */
export type Group = "FT" | "PT";

/** "F - …" is a full-time account, "P - …" part-time; anything else is neither. */
export function groupOf(driverName: string | null | undefined): Group | null {
  const n = String(driverName ?? "").trimStart();
  return n.startsWith("F - ") ? "FT" : n.startsWith("P - ") ? "PT" : null;
}

// ── Report 01: TAT ─────────────────────────────────────────────────────────

export interface TatCount { total: number; pass: number; fail: number }

/** Graded legs only (on_time true/false): an unscored or unpriced leg has no
 *  verdict, so it is in neither the pass nor the fail column. */
export function tatByGroup(legs: { driver_name: string | null; on_time: boolean | null }[]) {
  const z = (): TatCount => ({ total: 0, pass: 0, fail: 0 });
  const out = { all: z(), FT: z(), PT: z() };
  for (const l of legs) {
    if (l.on_time == null) continue;
    const g = groupOf(l.driver_name);
    for (const c of g ? [out.all, out[g]] : [out.all]) {
      c.total++;
      if (l.on_time) c.pass++; else c.fail++;
    }
  }
  return out;
}

export interface DriverTat extends TatCount { driver_id: string; driver_name: string }

/** The same counts per driver, worst first: most failed legs, then the lower
 *  pass share — the order a supervisor works down when talking to drivers.
 *  Drivers with no graded leg are left out; there is nothing to discuss. */
export function tatByDriver(legs: { driver_id: string; driver_name: string | null; on_time: boolean | null }[]): DriverTat[] {
  const by = new Map<string, DriverTat>();
  for (const l of legs) {
    if (l.on_time == null) continue;
    const d = by.get(l.driver_id) ?? { driver_id: l.driver_id, driver_name: l.driver_name ?? l.driver_id.slice(0, 8), total: 0, pass: 0, fail: 0 };
    d.total++;
    if (l.on_time) d.pass++; else d.fail++;
    by.set(l.driver_id, d);
  }
  return [...by.values()].sort((a, b) => b.fail - a.fail || a.pass / a.total - b.pass / b.total || b.total - a.total);
}

/** Each driver's Job_ids, in the order first ridden, from every leg (graded or
 *  not): a leg belongs to the job of the stop it leaves and of the stop it
 *  reaches. `trips` counts only the ids in `tripIds` (the completed jobs the trips
 *  table counts), so a driver's "Chuyến" agrees with that table; without the set
 *  (Cartrack down) it is null. Same rows the route already reads, no extra query. */
export function jobsByDriver(
  legs: { driver_id: string; from_job_id?: number | null; to_job_id?: number | null }[],
  tripIds: Set<number> | null,
): Map<string, { jobs: number[]; trips: number | null }> {
  const seen = new Map<string, Set<number>>();
  for (const l of legs) {
    const s = seen.get(l.driver_id) ?? new Set<number>();
    for (const j of [l.from_job_id, l.to_job_id]) if (j != null) s.add(Number(j));
    seen.set(l.driver_id, s);
  }
  const out = new Map<string, { jobs: number[]; trips: number | null }>();
  for (const [id, s] of seen) {
    const jobs = [...s];
    out.set(id, { jobs, trips: tripIds ? jobs.filter((j) => tripIds.has(j)).length : null });
  }
  return out;
}

// ── Report 02: trips by group ──────────────────────────────────────────────

export const TRIP_GROUPS = ["PSC", "C&H", "AHC", "KQ/VT", "Khác"] as const;
export type TripGroup = (typeof TRIP_GROUPS)[number];

/** Label text without the emoji Cartrack labels lead with ("🛵 Vận chuyển mẫu PSC"). */
const bare = (l: string) => l.replace(/^[^\p{L}\p{N}]+/u, "").trim();

const BY_LABEL: Record<string, TripGroup> = {
  "Vận chuyển mẫu PSC": "PSC",
  "Vận chuyển mẫu PSC (ghé)": "PSC",
  "Vận chuyển mẫu tỉnh": "PSC",
  "Lịch cố định": "C&H",
  "Booking - Lấy mẫu": "C&H",
  "Mẫu Corp": "AHC",
  "Giao KQ/VT PSC": "KQ/VT",
  "Booking - Vật tư": "KQ/VT",
  "Booking - Kết quả": "KQ/VT",
  "Booking - Trả mẫu": "KQ/VT",
};

/** The report's grouping. A job with no label and a "26…" reference is a client
 *  booking from Labcenter (C&H). Chấm công taps and return legs are not trips → null. Anything
 *  else lands in "Khác" so a new label shows up instead of vanishing. */
export function tripGroupOf(labels: string[] | undefined, reference: string | null | undefined): TripGroup | null {
  const ls = (labels ?? []).map(bare).filter(Boolean);
  if (ls.some((l) => l === "check_in" || l === "check_out")) return null;
  // A return leg (về) is the empty ride back: never paid, not in the spreadsheet.
  if (ls.some((l) => l.endsWith("(về)"))) return null;
  for (const l of ls) if (BY_LABEL[l]) return BY_LABEL[l];
  if (ls.length === 0 && String(reference ?? "").startsWith("26")) return "C&H";
  return "Khác";
}
