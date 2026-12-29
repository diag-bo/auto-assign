/**
 * Batch trips: the later looks of a ping, and handing driverless trips to the assign loop.
 * Offline: Labcenter, the booking, the lock and the clock are all stand-ins.
 * Run: npx tsx scripts/batch-looks.test.mts
 */
import assert from "node:assert/strict";
import { BATCH_TRIP_PSCS } from "../src/lib/batch-trips";
import { maybeBookBatchTrips, moreBatchLooks, takeUndrivenTrips, LOOKS_MS, type BatchTripDeps } from "../src/lib/batch-trip-engine";
import { PSC_ROUTES } from "../src/lib/psc-routes-data";
import type { Job } from "../src/lib/types";

const route = PSC_ROUTES.find((r) => r.psc_pickup === "BRA - D015")!;
const others = [...BATCH_TRIP_PSCS].filter((c) => c !== "D015").map((c) => PSC_ROUTES.find((r) => r.psc_pickup === `BRA - ${c}`)!);
const CODE = "B015261223090000";
// Each case gets its own hour, clear of the 5-minute retry pause kept in module memory.
const at = (hhmm: string, day = 23) => Date.parse(`2026-12-${day}T${hhmm}:00+07:00`);
const trip = (done: boolean, r = route, window?: string): Job => ({
  job_id: 9, job_status_id: 4, item_tracking_numbers: [],
  stops: [
    { stop_type_id: 1, customer_id: r.pickup, stop_status_id: done ? 4 : 1, delivery_windows: window ? [{ time_from: window }] : [], activity_completed_ts: done ? "2026-12-23 05:40:00" : null },
    { stop_type_id: 2, customer_id: r.dropoff, stop_status_id: 1 },
  ],
} as unknown as Job);
/** Every other batch PSC has a trip waiting, so only D015 decides what happens. */
const busy = others.map((r) => trip(false, r));

async function ping(o: {
  start: string; day?: number; jobs: Job[]; transferredAfterSec?: number; cycleSec?: number; allowed?: boolean;
  driverless?: boolean; stale?: boolean; labcenterDown?: boolean; codes?: string[]; failFor?: string; alone?: boolean;
}) {
  const startedAt = at(o.start, o.day);
  let now = startedAt;
  const looks: number[] = [];
  const jobs = o.alone === false ? o.jobs : [...busy, ...o.jobs];
  const booked: string[] = [];
  const seen = { alive: 0, books: 0, claims: 0, releases: 0, cycles: 0, waited: null as number | null, handed: [] as number[] };
  let held = false;
  const deps: BatchTripDeps = {
    alive: async () => { seen.alive++; },
    batches: async () => {
      looks.push((now - startedAt) / 1000);
      if (o.labcenterDown) return null;
      const t = startedAt + (o.transferredAfterSec ?? 1e6) * 1000;
      return now >= t ? (o.codes ?? [CODE]).map((batch_code) => ({ batch_code, status: "transferred", created_at: new Date(t).toISOString(), transferred_at: new Date(t).toISOString() })) as never : [];
    },
    book: async (c, _r, _p, waited) => { if (c === o.failFor) throw new Error("booking failed (expected in this test)"); booked.push(c); seen.books++; seen.waited = waited; return o.driverless ? 777 : null; },
  };
  await maybeBookBatchTrips(jobs, new Date(o.stale ? startedAt - 180_000 : now), deps);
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
  return { first, looks, booked, ...seen, left: takeUndrivenTrips() };
}

// The last look must leave time for a cycle before the next ping, 180 s after this one.
assert.ok(Math.max(...LOOKS_MS) <= 120_000);

// Nothing transferred → four looks, 40 s apart, and the lock is never asked for.
let r = await ping({ start: "05:45", jobs: [] });
assert.deepEqual([r.looks, r.books, r.claims, r.alive], [[0, 40, 80, 120], 0, 0, 1]);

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
assert.deepEqual([r.looks, r.books, r.alive], [[0, 40], 0, 0], "no answer: the backup button is let back");

// A slot booked for much later is not a trip on its way → the batch gets its own.
r = await ping({ start: "14:00", jobs: [trip(false, route, "17:30:00+07")], transferredAfterSec: 20 });
assert.deepEqual([r.looks[1], r.books], [40, 1]);
// Within the hour it is the trip the batch rides.
r = await ping({ start: "16:40", jobs: [trip(false, route, "17:30:00+07")], transferredAfterSec: 20 });
assert.deepEqual([r.looks, r.books], [[0], 0]);

// Two PSCs in one look → both booked under one lock; one that fails does not lose the other.
r = await ping({ start: "15:00", jobs: [], alone: false, transferredAfterSec: 20, codes: [CODE, "B002261223090000"] });
assert.deepEqual([r.booked.sort(), r.claims, r.releases], [["D002", "D015"], 1, 1]);
r = await ping({ start: "15:30", jobs: [], alone: false, transferredAfterSec: 20, codes: [CODE, "B002261223090000"], failFor: "D002" });
assert.deepEqual([r.booked, r.releases], [["D015"], 1]);

// No booking hours: long after closing (D015: 19:00) and before opening, a batch still gets its trip.
r = await ping({ start: "20:00", jobs: [], transferredAfterSec: -30 });
assert.deepEqual([r.booked, r.alive], [["D015"], 1]);
r = await ping({ start: "21:50", jobs: [], transferredAfterSec: 20 });
assert.deepEqual([r.looks[1], r.booked], [40, ["D015"]]);
r = await ping({ start: "05:03", day: 24, jobs: [], transferredAfterSec: -30 });
assert.deepEqual(r.booked, ["D015"]);

console.log("batch-looks: ok");
