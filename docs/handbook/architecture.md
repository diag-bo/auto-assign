# How the application works

[Home](../../README.md) · [Feature guide](features.md) · [Operations](operations.md)

The [Next.js app](../../dashboard/package.json) contains the web UI, API handlers and dispatch engine. The [MISA runner](../../misa-fetcher/lib/run.mjs) is shared with a standalone CLI. Paths below are relative to [dashboard/src](../../dashboard/src/) unless stated otherwise. The alias `@/` resolves there.

```mermaid
flowchart TD
  UI[Dispatcher at /] -->|arm, hold, read status| API[App Router handlers]
  Users[Driver, sales, QR and other pages] --> API
  Ping[External dispatch ping] --> Cron[GET /api/assign/cron]
  Cron -->|active host, armed and locked| Cycle[runArmedCycle]
  API -->|first cycle on arm, with lock| Cycle
  API -->|direct POST /api/assign| Assign[autoAssignCycle]
  Cycle --> Assign
  Cron --> Daily[Morning sync, archiving and maintenance]
  Vercel[Vercel cron] --> Schedule["/api/schedule-job"]
  Schedule --> CT[Cartrack]
  API --> Data[(Supabase and Redis)]
  Daily --> Data
  Assign --> Data
  Assign --> CT
  Assign --> Other[Road matrices and notifications]
```

## Which process runs what?

| Trigger | What actually runs |
| --- | --- |
| [Dashboard](../../dashboard/src/components/dashboard.tsx) | Reads `/api/assign/status`, controls `/api/assign/arm` and reviews held work. [poll-schedule.ts](../../dashboard/src/lib/poll-schedule.ts) estimates when the next cycle should finish from heartbeats and run durations. Its 90-second fallback is independent of the default three-minute engine beat. Closing the browser leaves dispatch running. |
| [Arm handler](../../dashboard/src/app/api/assign/arm/route.ts) | POST records state and schedules a first cycle under the shared lock. DELETE distinguishes a manual hold from an environment switch. [auto-arm.ts](../../dashboard/src/lib/auto-arm.ts) defines the 05:00–22:00 Vietnam auto-arm window. Rollover and the morning proxy sweep wait until 05:30. |
| [External cron ping](../../dashboard/src/app/api/assign/cron/route.ts) | Checks authorization, records heartbeat, handles standby hosts, schedules background work, checks arm state and claims the cycle lock. `ran: true` acknowledges scheduling. Work continues in `after()`. Inspect logs and snapshots for the outcome. |
| [Direct assign](../../dashboard/src/app/api/assign/route.ts) | GET reads the last run. POST loads config and calls the engine directly, outside the armed runner's lock. `skipSmart=1` still allows writes. |
| [Vercel cron](../../dashboard/vercel.json) | `0 22 * * *` UTC is 05:00 the next day in Vietnam. [schedule-job](../../dashboard/src/app/api/schedule-job/route.ts) creates fixed-schedule work. Its GET delegates to POST. On a date in [off-days.ts](../../dashboard/src/lib/off-days.ts) the automatic run and its 05:05 recovery create nothing and the engine does not auto-arm; a person can still do both by hand. Test: `node scripts/off-days.test.cjs`. |

A disarmed engine can still perform maintenance. Read the cron handler **above** the arm check for geofence restoration, pickup ETAs, roster messages, pharmacy sync, bot guides and failed Labcenter delivery alerts. When [pharmacySyncDue](../../dashboard/src/lib/pharmacy-sync.ts) selects a morning ping between 05:00 and 05:30, the handler returns `skipped: "pharmacy-sync"` to reserve that invocation for sync. The archive also runs on several skip paths. Check [self-url.ts](../../dashboard/src/lib/self-url.ts) for the distinction between the public host and callbacks to a specific deployment.

## Trace a dispatch decision

Start with [run-cycle.ts](../../dashboard/src/lib/run-cycle.ts) and search for `autoAssignCycle` in [assign.ts](../../dashboard/src/lib/assign.ts). [engine-trial.ts](../../dashboard/src/lib/engine-trial.ts) records what the cycle did. A trial still executes writes.

1. **Load rules.** [config.ts](../../dashboard/src/lib/config.ts) converts [master rows](../../dashboard/src/lib/master-store.ts) into mappings and reports gaps or overlaps. Sunday rules resolve areas through that Sunday's roster. Check the Vietnam date, caches, active profiles, leave and shift data before blaming ranking.
2. **Find today's work.** Check rollover of yesterday's unfinished jobs and release of parked jobs. The fast path obtains unrouted jobs and the Fleetweb timeline together. A missing fast list falls back to REST status 2. A missing timeline falls back to `getJobsByDate`. Preserve the scheduled day (`scheduled_delivery_ts`). A creation-date filter loses planned jobs. For open statuses 2 and 4 trust `delivery_driver_id` when the two disagree. Retain completed jobs for warnings and follow-ups.
3. **Check work outside the main loop.** PSC closing, KQ/VT handover, lunch and smart rechecks can affect assigned jobs even when there is no new pickup. Check the conditions around the early return.
4. **Check eligibility.** [job-filters.ts](../../dashboard/src/lib/job-filters.ts) and the loop handle special bookings, notes and time windows. Reviewed safe notes, operator approvals and windowed jobs have distinct paths. A held twin can block another pickup. Inspect `buildActiveRouteMap` and `isDuplicateExemptJob` before changing duplicate rejection. PSC tỉnh, returns and fixed-schedule labels have exemptions. Confirmed duplicates can go through proxy assignment and Fleetweb rejection. [PSC creation](../../dashboard/src/app/api/psc-assign/route.ts) has its own lock and pair checks before creating a job.
5. **Resolve the rule.** Check [early dispatch](../../dashboard/src/lib/early-dispatch.ts) first. Rolled jobs bypass window parking. Eligible advance bookings can go out early for morning pickups. The plan uses the closest PSC, first duty time and opening hours to adjust the pickup window. A morning `ruleAtMin` overrides the ordinary clock. Released windows otherwise use current duty, and ordinary ASAP work uses scheduled time with a creation-time fallback. [fixed-driver.ts](../../dashboard/src/lib/fixed-driver.ts) scopes rules by pickup, destination and shift. A matching destination takes priority over general rows. Multiple winning rows clash even when they name the same driver. Check leave and substitute eligibility. Keep immediate booking resolution aligned with the cycle.
6. **Rank smart candidates.** A one-driver pool has a direct path. For multiple candidates trace `buildSmartPool`, `scoreSmartCandidates` and [smart-rank.ts](../../dashboard/src/lib/smart-rank.ts). Check leave, breaks, workload, reached stops and GPS freshness. The score uses historical ride minutes for distance plus time still owed before leaving the reference stop. A future stop alone cannot establish a driver's location. Compare [preview](../../dashboard/src/app/api/smart-assign/route.ts) separately. [smart-recheck.ts](../../dashboard/src/lib/smart-recheck.ts) defaults to **live** and can move eligible jobs. Its `log` and `off` settings govern rechecks only.
7. **Inspect side effects.** `settleDropoff` can run on both paths. Check [PSC closing](../../dashboard/src/lib/psc-closing.ts), [Cartrack](../../dashboard/src/lib/cartrack.ts), notifications, optimization, [via legs](../../dashboard/src/lib/via-legs.ts), [returns](../../dashboard/src/lib/return-trips.ts) and [cleanup](../../dashboard/src/lib/cleanup-trips.ts). A lost response after a create request is ambiguous. Preserve duplicate guards before retrying.

### Special trips and alerts

- [Batch booking](../../dashboard/src/lib/batch-trip-engine.ts) runs during the production timeline path for the PSCs in `BATCH_TRIP_PSCS` (D015; D048 since 2026-12-29). Pending Labcenter batches can trigger a real booking through the PSC handler. A trip booked without a driver (a smart pool of 2+) joins the same cycle's assign loop, through every normal gate. The cron ping keeps looking at Labcenter after its cycle, 40, 80 and 120 s from its start (`moreBatchLooks`; same ping, no second schedule), only while one of those routes has no trip waiting. Each PSC added makes a wait more likely: with six, nearly every ping waits the full 2 minutes. It waits without the cycle lock, so another ping is never skipped for it, and takes the lock only to book. That is why `/api/assign/cron` has `maxDuration` 170, under its 175 s lock and the 180 s between pings. The waiting costs Vercel provisioned memory, not CPU. Bookings of one look run side by side. On an off day the engine stays off and each ping makes one look (`bookBatchTripsOnly`), which books but never runs the assign loop. When the looks stop working the PSCs get their request button back ([batch-backup](../../dashboard/src/lib/batch-backup.ts)). The run log line says how many seconds the batch waited. Test: `dashboard/scripts/batch-looks.test.mts`. The [admin replay](../../dashboard/src/app/api/admin/batch-trips/route.ts) simulates decisions for a date.
- [Sendout splitting](../../dashboard/src/lib/sendout-split.ts) parks the original, creates the first leg to a hub, creates the second after the first finishes and completes the original after the second. Preserve the per-leg claims so cancellation does not recreate work.
- [Return completion](../../dashboard/src/lib/return-autocomplete.ts) can close an eligible return after repeated fresh GPS observations within 200 m of its destination at least 90 seconds apart. Check job age and leg-length guards too. [QR wait estimates](../../dashboard/src/lib/psc-wait.ts) instead use the ordered timeline during snapshot assembly.
- [VIP promises](../../dashboard/src/lib/vip-sla.ts) are checked even on quiet cycles. Alerts are claimed per job and rule. [The lab half](../../dashboard/src/lib/vip-lab.ts) follows the samples from the PSC to Labcenter's arrival scan (`vip_lab_trips`). [Labcenter failed deliveries](../../dashboard/src/lib/labcenter-failed.ts) have their own cron check and notification history.

### Missing from the log?

[smart-log-kv.ts](../../dashboard/src/lib/smart-log-kv.ts) keeps a rolling log and a separate cycle snapshot. `shouldStore` filters recurring failures. Inspect `failedJobs` → `setCycleSnapshot` → [status](../../dashboard/src/app/api/assign/status/route.ts) → [Cần xử lý](../../dashboard/src/components/failed-jobs-panel.tsx). For a new recurring reason, update the snapshot and `LOG_DROP_PATTERNS` together. Keep one-time action errors visible. The [day snapshot](../../dashboard/src/lib/day-snapshot.ts) serves job feeds and has separate freshness and concurrency rules.

## Data ownership

| Data | Source and consistency rules |
| --- | --- |
| Jobs, stops, driver status and GPS | Cartrack REST and Fleetweb JSON-RPC via `cartrack.ts`. Check [types](../../dashboard/src/lib/types.ts), `job-filters.ts` and [time.ts](../../dashboard/src/lib/time.ts). Business days and timezone-free Cartrack times use `Asia/Ho_Chi_Minh`. |
| Clients, drivers and mappings | Operational Supabase via [supabase-rest.ts](../../dashboard/src/lib/supabase-rest.ts). See `master_clients`, `master_drivers`, `master_config_rules`, `master_rules_read` and `master_sunday_roster`. Keep stable IDs and revisions in edits, including `expected_row` where required. |
| Schedules, shifts and leave | `master_schedule_jobs`, `driver_shifts`, `master_leave_read` and `master_leave_suppressions`. `ft_shift_plans` holds proposed full-time schedules for MISA. Worked shifts come through the shift sync. Preserve manual changes, split shifts and leave suppressions. [Holiday rates](../../dashboard/src/lib/holidays.ts) come from `pay_holidays`. |
| PSC routes and third-party transport | [psc-routes-data.ts](../../dashboard/src/lib/psc-routes-data.ts) ships routes and closing hours with the app. [psc-config.ts](../../dashboard/src/lib/psc-config.ts) reads `master_tpl_entries` for provincial 3PL choices. |
| Cache, locks and logs | [redis.ts](../../dashboard/src/lib/redis.ts) coordinates Upstash rotation with `redis_rotation`. Config uses instance memory, a shared generation stamp and a Redis copy. [Config refresh](../../dashboard/src/app/api/config/route.ts) with `refresh=1` invalidates caches. Ordinary GET reads them. Refresh differs from resyncing upstream profiles. |
| Road distance | [distance-cache.ts](../../dashboard/src/lib/distance-cache.ts) resolves fixed, directional pairs from self, Redis, Supabase or provider calls. Preserve truncated coordinate keys and uncached misses. [distance.ts](../../dashboard/src/lib/distance.ts) tries VietMap, Goong and a second Goong account. Live GPS pre-ranking uses haversine. |
| History and pay | [tat-archive.ts](../../dashboard/src/lib/tat-archive.ts) shares the cron and archives legs, pay and pickup ETA data. TAT measures legs between stops. Pay counts qualifying jobs and derives time from shifts, punches and corrections. Respect retention in `supabase-rest.ts`. |
| Pharmacy | `pharmacy_*` routes to a separate Supabase project with [its own migrations](../../supabase/pharmacy/migrations/). No fallback to the fleet database. The revenue tab and Zalo revenue and doctor reports read Labcenter pharmacy payments. Trace [pharmacy-sales.ts](../../dashboard/src/lib/pharmacy-sales.ts), [pharmacy-revenue.ts](../../dashboard/src/lib/pharmacy-revenue.ts) and [pharmacy-doctors.ts](../../dashboard/src/lib/pharmacy-doctors.ts). The Zalo report also splits revenue into Thuốc and TPCN/TBYT ([pharmacy-items.ts](../../dashboard/src/lib/pharmacy-items.ts), [pharmacy-split.ts](../../dashboard/src/lib/pharmacy-split.ts)): each payment is shared over its Labcenter order's items by value, order items are cached in Redis per month, and a product's kind comes from Loại in Thuốc mới, then its SĐK, then its KiotViet group. Whatever nothing shows to be a drug counts as TPCN/TBYT. An order that cannot be read means no split that time, not a wrong one. KiotViet still serves inventory and drug workflows. |

## Morning sync

Keep three MISA flows separate. Morning sync pulls attendance and leave data. The [full-time plan import](../../dashboard/src/app/api/ft-plan/misa/route.ts) sends monthly files in the other direction. The [one-tap attendance route](../../dashboard/src/app/api/cham-cong/tap/route.ts) can forward a successful punch after responding, using [MISA Open API](../../dashboard/src/lib/misa-open.ts) for configured drivers. See the [MISA guide](../../misa-fetcher/README.md).

Follow [morning-sync-trigger.ts](../../dashboard/src/lib/morning-sync-trigger.ts) → [morning-sync](../../dashboard/src/app/api/morning-sync/route.ts) → [misa-sync.ts](../../dashboard/src/lib/misa-sync.ts) and [misa-native.ts](../../dashboard/src/lib/misa-native.ts). The sync coordinates Cartrack profiles, Labcenter metadata, MISA shifts and leave, then cache refresh. The browser code crosses the package boundary into [misa-fetcher/lib](../../misa-fetcher/lib/). Preserve the continuation limit (`MAX_SELF_CALLS`), run locks and resume logic. Check [next.config.ts](../../dashboard/next.config.ts) when moving browser code or routes.
