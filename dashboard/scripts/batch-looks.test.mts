/**
 * Batch trips: the later looks of a ping, and handing driverless trips to the assign loop.
 * Offline: Labcenter, the booking, the lock and the clock are all stand-ins.
 * Run: npx tsx scripts/batch-looks.test.mts
 */
import assert from "node:assert/strict";
import { maybeBookBatchTrips, moreBatchLooks, takeUndrivenTrips, LOOKS_MS, type BatchTripDeps } from "../src/lib/batch-trip-engine";
import { PSC_ROUTES } from "../src/lib/psc-routes-data";
import type { Job } from "../src/lib/types";

const route = PSC_ROUTES.find((r) => r.psc_pickup === "BRA - D015")!;
const CODE = "B015261223090000";
// Each case gets its own hour, clear of the 5-minute retry pause kept in module memory.
const at = (hhmm: string) => Date.parse(`2026-12-23T${hhmm}:00+07:00`);
const trip = (done: boolean): Job => ({
  job_id: 9, job_status_id: 4, item_tracking_numbers: [],
  stops: [
    { stop_type_id: 1, customer_id: route.pickup, stop_status_id: done ? 4 : 1, activity_completed_ts: done ? "2026-12-23 05:40:00" : null },
    { stop_type_id: 2, customer_id: route.dropoff, stop_status_id: 1 },
  ],
} as unknown as Job);

async function ping(o: {
  start: string; jobs: Job[]; transferredAfterSec?: number; cycleSec?: number; allowed?: boolean;
  driverless?: boolean; stale?: boolean; labcenterDown?: boolean;
}) {
  const startedAt = at(o.start);
  let now = startedAt;
  const looks: number[] = [];
  const seen = { books: 0, claims: 0, releases: 0, cycles: 0, waited: null as number | null, handed: [] as number[] };
  let held = false;
  const deps: BatchTripDeps = {
    batches: async () => {
      looks.push((now - startedAt) / 1000);
      if (o.labcenterDown) return null;
      const t = startedAt + (o.transferredAfterSec ?? 1e6) * 1000;
      return now >= t ? [{ batch_code: CODE, status: "transferred", created_at: new Date(t).toISOString(), transferred_at: new Date(t).toISOString() }] as never : [];
    },
    book: async (_c, _r, _p, waited) => { seen.books++; seen.waited = waited; return o.driverless ? 777 : null; },
  };
  await maybeBookBatchTrips(o.jobs, new Date(o.stale ? startedAt - 180_000 : now), deps);
  const first = { books: seen.books, handed: takeUndrivenTrips() };
  now += (o.cycleSec ?? 8) * 1000;
  await moreBatchLooks({
    startedAt, deps, clock: () => now,
    sleep: async (ms) => { assert.equal(held, false, "never waits holding the lock"); now += ms; },
    claim: async () => { seen.claims++; return (held = o.allowed ?? true); },
    release: async () => { seen.releases++; held = false; },
    runCycle: async () => { assert.equal(held, true, "a cycle needs the lock"); seen.cycles++; seen.handed = takeUndrivenTrips(); },
  });
  assert.equal(held, false);
  return { first, looks, ...seen, left: takeUndrivenTrips() };
}

// The last look must leave time for a cycle before the next ping, 180 s after this one.
assert.ok(Math.max(...LOOKS_MS) <= 120_000);

// Nothing transferred → four looks, 40 s apart, and the lock is never asked for.
let r = await ping({ start: "05:45", jobs: [] });
assert.deepEqual([r.looks, r.books, r.claims], [[0, 40, 80, 120], 0, 0]);

// Already transferred at the start → first look books, driverless trip joins this cycle's loop, no more looks.
r = await ping({ start: "06:00", jobs: [], transferredAfterSec: -30, driverless: true });
assert.deepEqual([r.first, r.waited, r.looks, r.cycles], [{ books: 1, handed: [777] }, 30, [0], 0]);

// Transferred mid-ping → the next look books it, one cycle runs for its driver, then the looks stop.
r = await ping({ start: "07:00", jobs: [trip(true)], transferredAfterSec: 50, driverless: true });
assert.deepEqual([r.looks, r.books, r.waited], [[0, 40, 80], 1, 30]);
assert.deepEqual([r.cycles, r.handed, r.left, r.releases], [1, [777], [], 1]);

// Driver already attached at booking → no extra cycle, lock given back.
r = await ping({ start: "08:00", jobs: [], transferredAfterSec: 100 });
assert.deepEqual([r.looks, r.books, r.cycles, r.releases], [[0, 40, 80, 120], 1, 0, 1]);

// A trip is waiting for its pickup → no wait, no further Labcenter call.
r = await ping({ start: "09:00", jobs: [trip(false)], transferredAfterSec: 20 });
assert.deepEqual([r.looks, r.books], [[0], 0]);

// The cycle was still busy at 40 s → that look is skipped, the next one takes it.
r = await ping({ start: "10:00", jobs: [], transferredAfterSec: 20, cycleSec: 50 });
assert.deepEqual([r.looks, r.books], [[0, 80], 1]);

// Engine turned off, or another cycle running → nothing booked, looks end, no lock released that was not ours.
r = await ping({ start: "11:00", jobs: [], transferredAfterSec: 20, allowed: false });
assert.deepEqual([r.looks, r.books, r.cycles, r.releases], [[0, 40], 0, 0, 0]);

// Only an older ping's lists in memory → no further looks.
r = await ping({ start: "12:00", jobs: [], transferredAfterSec: 20, stale: true });
assert.deepEqual([r.looks, r.books], [[0], 0]);

// Labcenter not answering → one more try, then left to the next ping.
r = await ping({ start: "13:00", jobs: [], transferredAfterSec: 20, labcenterDown: true });
assert.deepEqual([r.looks, r.books], [[0, 40], 0]);

// Closing time (19:30) falls inside the ping → the looks stop there; after it, not even a first.
r = await ping({ start: "19:29", jobs: [] });
assert.deepEqual(r.looks, [0, 40]);
r = await ping({ start: "20:00", jobs: [], transferredAfterSec: 20 });
assert.deepEqual(r.looks, []);

console.log("batch-looks: ok");
