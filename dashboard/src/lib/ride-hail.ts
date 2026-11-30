// Shared by the "Gửi xe công nghệ" form and /api/admin/ride-hail. The provider
// list is also a CHECK constraint on ride_hail_trips — change both together.
export const RIDE_HAIL_PROVIDERS = ["Grab", "Be", "Xanh SM", "Ahamove", "Khác"] as const;

export const RIDE_HAIL_ADMINS = [
  "Lý Thị Thùy Linh",
  "Lê Thị Thùy Dương",
  "Trần Thanh Vân",
  "Nguyễn Huy Thịnh",
  "Nguyễn Thành Long",
] as const;

export interface RideHailTrip {
  job_id: number;
  provider: string;
  amount_vnd: number;
  waybill: string;
  admin_name: string;
  completed_at: string | null;
}

export const formatVnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;

/** "85.000", "85,000đ", "85000" → 85000. Dots and commas count only as
 *  thousands separators, so "12.5" is refused rather than read as 125. */
export function parseVnd(raw: string): number | null {
  const s = raw.trim().replace(/\s*đ$/i, "");
  if (!/^\d+$|^\d{1,3}([.,\s]\d{3})+$/.test(s)) return null;
  const n = Number(s.replace(/[.,\s]/g, ""));
  return Number.isSafeInteger(n) && n > 0 && n <= 100_000_000 ? n : null;
}

/** One saved trip, as the "Xe công nghệ" report reads it. */
export interface RideHailRow extends RideHailTrip {
  pickup_name: string | null;
  dropoff_name: string | null;
  trip_date: string; // YYYY-MM-DD
}
export interface RideHailLine extends RideHailRow {
  /** Other jobs carrying the same waybill, in any month: usually a copied code, so
   *  the amount is suspect too. */
  same_waybill: { job_id: number; trip_date: string }[];
}
export interface RideHailTotal { trips: number; vnd: number }
export interface RideHailReport {
  month: string;
  total: RideHailTotal;
  providers: string[];
  admins: { name: string; total: RideHailTotal; by: Record<string, RideHailTotal> }[];
  by_provider: Record<string, RideHailTotal>;
  /** Every trip of the month, newest first. One whose completion failed has no
   *  completed_at: it is listed but counted in no total. */
  lines: RideHailLine[];
}

/** The code itself: admins paste things like "Da e gui ma : 01M8…" around it. */
const waybillKey = (w: string) => (w.trim().split(/\s+/).at(-1) ?? "").toUpperCase();
const plus = (t: RideHailTotal | undefined, vnd: number): RideHailTotal => ({ trips: (t?.trips ?? 0) + 1, vnd: (t?.vnd ?? 0) + vnd });

/** One month out of `all`, which must hold every month: a waybill reused from an
 *  earlier month is only visible against it. */
export function rideHailReport(all: RideHailRow[], month: string): RideHailReport {
  const jobsOf = new Map<string, RideHailRow[]>();
  for (const r of all) jobsOf.set(waybillKey(r.waybill), [...(jobsOf.get(waybillKey(r.waybill)) ?? []), r]);

  const lines = all.filter((r) => r.trip_date.startsWith(`${month}-`))
    .sort((a, b) => b.trip_date.localeCompare(a.trip_date) || b.job_id - a.job_id)
    .map((r) => ({
      ...r,
      same_waybill: (jobsOf.get(waybillKey(r.waybill)) ?? []).filter((o) => o.job_id !== r.job_id)
        .map(({ job_id, trip_date }) => ({ job_id, trip_date })),
    }));

  let total: RideHailTotal = { trips: 0, vnd: 0 };
  const by_provider: Record<string, RideHailTotal> = {};
  const admins = new Map<string, RideHailReport["admins"][number]>();
  for (const l of lines) {
    if (!l.completed_at) continue;
    total = plus(total, l.amount_vnd);
    by_provider[l.provider] = plus(by_provider[l.provider], l.amount_vnd);
    const a = admins.get(l.admin_name) ?? { name: l.admin_name, total: { trips: 0, vnd: 0 }, by: {} };
    a.total = plus(a.total, l.amount_vnd);
    a.by[l.provider] = plus(a.by[l.provider], l.amount_vnd);
    admins.set(l.admin_name, a);
  }
  return {
    month, total, by_provider, lines,
    providers: RIDE_HAIL_PROVIDERS.filter((p) => by_provider[p]),
    admins: [...admins.values()].sort((a, b) => b.total.vnd - a.total.vnd),
  };
}
