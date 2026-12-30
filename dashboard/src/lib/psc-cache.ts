/**
 * Vercel's CDN copy of each branch's driver list (/api/psc-drivers), and how a change
 * drops it. The copy lives 2 h so a branch's PCs share one call; without this a new
 * substitute could take those 2 h to appear.
 *
 * Every answer is tagged with the drivers on it, so one driver's leave drops only the
 * branches they work at, never all 31. A purge is free (Hobby included); what costs is
 * the rebuild, and only when someone at that branch opens the page again.
 *
 * DELETE, not invalidate: invalidate hands the next reader the old list once more.
 * It clears the account that took the write, which is the one holding the domain.
 * Best-effort: off Vercel, or on a failed purge, the 2 h limit still applies.
 */
const ALL = "psc-drivers";
const driverTag = (id: string) => `psc-driver-${id}`;

/** For the Vercel-Cache-Tag header. 128 tags a response is Vercel's limit. */
export function pscDriversTags(driverIds: readonly string[]): string[] {
  return [ALL, ...new Set(driverIds.map(driverTag))].slice(0, 128);
}

/** What to drop: these drivers' branches, or every branch when nobody is named. */
export function pscDropTags(driverIds?: readonly string[]): string[] {
  return driverIds ? [...new Set(driverIds.filter(Boolean).map(driverTag))] : [ALL];
}

/** Call AFTER the caches behind the list are cleared, or the rebuild saves the old answer. */
export async function dropPscDrivers(driverIds?: readonly string[]): Promise<void> {
  const tags = pscDropTags(driverIds);
  if (!tags.length) return;
  try {
    const { dangerouslyDeleteByTag } = await import("@vercel/functions");
    await dangerouslyDeleteByTag(tags);
  } catch (e) {
    console.warn("[psc-cache] purge failed:", e instanceof Error ? e.message : e);
  }
}
