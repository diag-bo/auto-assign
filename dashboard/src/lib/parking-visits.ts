/**
 * A person's parking visits in a payroll period (server only). Past days come from
 * the saved legs, today from the day the engine stored in Redis — read only: no
 * Cartrack call and no rebuild, so after the engine stops for the night today is
 * reported as missing rather than fetched. Today is never read from the legs, so a
 * trip cannot count twice.
 */
import { storedDriversJobs } from "./day-snapshot";
import { payrollPeriod, samePlace, visitsFromJobs, type PlaceRow } from "./parking-fee";
import { sbRpc, sbSelectAll } from "./supabase-rest";
import { addDays, vnDate } from "./time";

export async function loadParkingVisits(driverIds: string[], month: string) {
  const { from, to } = payrollPeriod(month);
  const today = vnDate();
  const open = today >= from && today <= to;
  const [saved, stored] = await Promise.all([
    sbRpc<Record<string, string[]>>("parking_visits", { p_ids: driverIds, p_from: from, p_to: open ? addDays(today, -1) : to }),
    open ? storedDriversJobs(today, "prod", driverIds) : null,
  ]);
  const times = new Map(Object.entries(saved));
  for (const id of driverIds) {
    for (const [place, at] of visitsFromJobs(stored?.get(id) ?? [])) times.set(place, [...(times.get(place) ?? []), ...at]);
  }
  return { times, todayMissing: open && stored === null, period: { from, to } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = "select=customer_id,customer_name,address_line_1,parking_fee_vnd,latitude,longitude,is_active";

/** The clients a driver may claim at: every active one with a recorded price, plus
 *  the ones they visited (any state, so a visit to a record since switched off still
 *  counts toward its building's place). `place` maps each id to the record standing
 *  for its building (samePlace). */
export async function loadPlaceRows(visitedIds: Iterable<string>) {
  const visited = [...new Set(visitedIds)].filter((id) => UUID.test(id));
  // Chunked: a month's visited clients would not fit in one URL.
  const chunks: string[][] = [];
  for (let i = 0; i < visited.length; i += 100) chunks.push(visited.slice(i, i + 100));
  const fetched = (await Promise.all([
    sbSelectAll<PlaceRow>("master_clients", `${COLUMNS}&is_active=eq.true&parking_fee_vnd=not.is.null`, "customer_id.asc"),
    ...chunks.map((ids) => sbSelectAll<PlaceRow>("master_clients",
      `${COLUMNS}&customer_id=in.(${ids.join(",")})`, "customer_id.asc")),
  ])).flat();
  const rows = [...new Map(fetched.map((r) => [r.customer_id, r])).values()];
  return { rows, place: samePlace(rows) };
}
