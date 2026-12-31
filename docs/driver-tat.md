# Driver TAT (Hiệu Suất)

A durable archive of every driver's day, and the plain-language report each driver
reads from it in `/cham-cong`.

## Why it exists

The day's routes already live in Redis (`day:v1:*`, `dashboard/src/lib/day-snapshot.ts`),
but that hash has a **900-second TTL** — it is a cache for today's operational reads,
not a record. Once a day passed, nothing in the system remembered it, so there was no
trend, no week-on-week comparison and nothing to ground an appraisal conversation in.

## The unit is a LEG, not a job

A driver's day is a sequence of stops. The thing that takes time and can be measured
against a distance is the ride **between two consecutive stops**.

That is not the same as a job's pickup→dropoff pair. A driver who collects at three
clinics before running to the lab rides three legs; the job-shaped view would instead
see three "trips" that each begin somewhere the driver had already left, and would
charge them for distance they never covered on that leg.

Legs are cut from the order the driver **actually worked** — stops sorted by their
completion time — not the planned `orderedStops` sequence. Re-sequencing a run is
normal, and measuring against pairs nobody rode would be meaningless.

Attendance stops (`Chấm Công -`) are dropped before the cut. Their completion stamp
is when a button was tapped, not when a vehicle left a place; a check-out tapped from
home would splice a phantom ride across the city into the day.

## The clock

```
tat_mins = arrival at the next stop − completion at this one
```

Time on the road. Loading, queueing and paperwork at either end sit outside it,
because they are neither the driver's choice nor their pace.

Drivers who never tap "đã đến" would otherwise have no measurable legs at all, so the
archiver falls back to the next stop's **completion** stamp and records which was used
in `tat_basis`. The UI marks those with `≈` and a one-line explanation, so an inferred
leg can always be told from a measured one.

### Fair start — the clock cannot begin before the work existed

```
fair start = max(departure from the last stop, when the next job became available)
tat_mins   = arrival − fair start
idle_mins  = fair start − departure     (the excluded time, stored)
```

If the next job was only created an hour after the driver finished the last one, that
hour was never theirs to spend better. Because waits are graded rather than excused,
charging it made the report run **backwards** — the quieter the day, the worse the
driver scored.

Availability is the **latest** of the destination stop's `sendToDriverAt`,
`allowedToStartAt`, `scheduledDeliveryTs` and delivery-window opening: those conditions
are conjunctive, so a job pushed at 09:00 but not startable until 10:00 was not rideable
at 09:00. Across a **merged** visit the rule inverts to the **earliest** — the driver
rode there once, and the first job that existed is what let them go.

Availability that post-dates the **arrival** is ignored entirely rather than clamped.
The driver was already standing there, so it says nothing about when they could have set
off, and honouring it would zero the leg — planned jobs routinely carry a slot time later
than the run that served them, so that would hand out free passes on ordinary rides. The
cost of that choice is a handful of "arrived before the window opened" legs that keep
reading as waits.

Nothing is lost: `departed_ts` and `arrived_ts` both stay on the row, and
`tat_mins + idle_mins` reconstructs the raw elapsed time.

Measured over five days (4,393 legs): 19% of legs got a deduction, median 37 minutes;
on-time rose 63% → 73% and flagged waits fell 438 → 144. Delivery windows are only 4% of
stops but carry signal nothing else does — on the flagged waits that had one, the window
alone cleared 11 that no other stamp explained.

## The target

[Target and grading functions](../dashboard/src/lib/tat.ts) calculate two different values.

```text
target_mins    = max(1, ceil(distance_km)) × 4
benchmark_mins = max(target_mins, eta_mins or 0) + 4
```

At 7 km, the base target is 28 minutes. With a 30-minute road ETA the graded benchmark is 34 minutes. With no ETA it is 32. The four-minute `LEG_BUFFER_MINS` applies to the benchmark only. A missing distance leaves the leg ungraded. The central lab to branch outbound defined by `isUnmeasuredOutbound` is excluded from grading. For admins only, Hiệu suất → Theo ngày shows the result that leg would have had (`unscoredVerdict`, "Không chấm · Đạt" or "Không chấm · Trễ 5'"); it is worked out on read, never stored, and no count or driver page includes it. The reverse sample-carrying direction remains eligible.

### Long gaps

A ride more than 45 minutes over its benchmark is flagged `long_gap`. A scored long gap counts toward the on-time percentage and is excluded from mean ride time. Check `summarizeLegs` when changing the driver and team reports together.

## Distances

[roadDistancesForPairs](../dashboard/src/lib/distance-cache.ts) batches directional pairs. It checks self-pairs, Redis and persistent Supabase distances before querying the [VietMap and Goong provider chain](../dashboard/src/lib/distance.ts). Preserve missing distances as unknown. The dispatcher's smart ranking uses its own ride curve, so a ranking score and a TAT benchmark can differ.

## Storage

The fleet Supabase project holds `tat_legs`, `v_tat_daily`, payroll, shifts and master configuration. See [data ownership](handbook/architecture.md#data-ownership) and [configuration](handbook/operations.md#configuration). Pharmacy uses separate credentials.

[archiveDay](../dashboard/src/lib/tat-archive.ts) upserts a nonempty day's legs on `from_stop_id,to_stop_id`, then removes older rows for that date. An empty rebuild clears the day. The same timeline feeds pay and pickup ETA calculations. A failed phase keeps the seal retryable, and a resumed seal can reuse completed phases. Respect the rolling cutoff in [time.ts](../dashboard/src/lib/time.ts) and [supabase-rest.ts](../dashboard/src/lib/supabase-rest.ts) before backfills.

## Endpoints

| Route | Use |
| --- | --- |
| [GET /api/tat/me](../dashboard/src/app/api/tat/me/route.ts) | Driver identity comes from the signed session. With no parameters it returns the month of the last sealed day (yesterday in Vietnam): totals and one row per day. A date query selects a closed day. `?today=1` lists today's finished rides (times, km, target) with no verdict: it reads the day the assign cycle stored and saved distances only, so it never calls Cartrack or a map provider ([tat-today.ts](../dashboard/src/lib/tat-today.ts)). It is empty once the stored day expires, about 15 minutes after the engine stops. Missing, unarchived days can schedule a refresh after the response. |
| [GET /api/tat/daily](../dashboard/src/app/api/tat/daily/route.ts) and [GET /api/tat/team](../dashboard/src/app/api/tat/team/route.ts) | Dispatcher reports protected by the dashboard proxy. |
| [GET /api/tat/archive](../dashboard/src/app/api/tat/archive/route.ts) | Operational write. The date ends a range of up to 31 days. Check environment, retention, authorization and the `only` option before use. |
| [POST /api/tat/archive](../dashboard/src/app/api/tat/archive/route.ts) | Payroll reconciliation and restore. Inspect the request options and any backups before applying changes. |

## What triggers an archive

[Assignment cron](../dashboard/src/app/api/assign/cron/route.ts) hosts the seal pass. There is no separate TAT schedule. During 05:30–06:00 Vietnam time, `archiveSealedDays` checks the previous three days, starting with yesterday, and claims at most one day per ping. It shares the pre-rollover timeline with dispatch where possible. Several cycle skip paths also schedule the archive.

Redis holds a short claim during work. A successful seal lasts seven days. Failure or a skipped archive releases the claim for retry. Driver lookups of missing days are an additional recovery path.

## Checks

Read [tat-legs.test.mts](../dashboard/scripts/tat-legs.test.mts) and [tat-seal.test.mts](../dashboard/scripts/tat-seal.test.mts) for clock, grading and seal fixtures. Follow the script headers for Redis stub requirements. See [operations](handbook/operations.md#tests) before running a backfill or connecting to a real database.
