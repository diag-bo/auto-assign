/**
 * A person's parking visits in a payroll period (server only). Past days come from
 * the saved legs, today from the day the engine stored in Redis — read only: no
 * Cartrack call and no rebuild, so after the engine stops for the night today is
 * reported as missing rather than fetched. Today is never read from the legs, so a
 * trip cannot count twice.
 */
import { storedDriversJobs } from "./day-snapshot";
import { payrollPeriod, visitsFromJobs } from "./parking-fee";
import { sbRpc } from "./supabase-rest";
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
