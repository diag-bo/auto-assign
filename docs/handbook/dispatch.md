# Dispatch engine, config rules and shared code

[Shared instructions](../../AGENTS.md) · [Feature guide](features.md)

Moved verbatim from CLAUDE.md on 2026-12-21. Read it when a task touches this area; the one-line rules are in AGENTS.md.

## Data Flow

1. **Config** is loaded on each assign cycle via `src/lib/config.ts` — from Supabase master rules (Redis L2 copy first). It maps `customer_id → driver_id` with optional shift windows and Zalo notification tokens.

2. **Dashboard UI** reads `GET /api/assign/status` after the expected cycle finish using `lib/poll-schedule.ts`. The dashboard controls `/api/assign/arm`. The server runs locked cycles on arm and via `GET /api/assign/cron` (roughly every three minutes). Direct `POST /api/assign` runs the engine separately.

3. **Assign cycle** (`src/lib/assign.ts → autoAssignCycle`):
   - Fetches the unrouted pool and timeline via Fleetweb with REST fallbacks.
   - Applies note review, safe-note and window rules in the assign loop.
   - Day-boundary rollover: a once-per-day morning pass (Redis-gated, runs before the fetch on the first eligible cycle from 05:30) reclaims yesterday's unfinished ad-hoc jobs into today. It fetches yesterday's status 2 (unassigned) + status 4 (assigned-but-unfinished, incl. started), keeps only jobs with **no plan attached** (`hasPlanAttached` — plan slots regenerate daily, so rolling one would duplicate it), unassigns any stale driver, and re-dates `scheduled_delivery_ts` to today so the same cycle assigns them. `rolloverUnfinishedJobs` in `assign.ts`. A rolled job is already a day late, so all that day it is sent out NOW: never parked to its pickup window (the re-date keeps yesterday's clock time, so a 14:00 pickup used to wait on the queue driver until 13:00 today) and ruled by the rule on duty now, not by the re-date's ~05:30 stamp (a branch with no rule then failed it as NO DRIVER all day). Known by Redis `rolled_over:<env>:<jobId>` = the day it was rolled to, read in the same MGET as the PSC-closing swap records (`readCarriedJobs`), so no extra command (2026-12-14)
   - Start-of-day dispatch (`lib/early-dispatch.ts`, 2026-12-14): a job that waited since before today began — rolled in, or BOOKED AHEAD (created on an earlier day for today, label none or `Booking - Lấy mẫu`) with a MORNING pickup (before 12:00) more than 60 min away — is sent to a driver at once instead of at window − 60, and its pickup window is re-timed ONCE (earlier or later) to when a driver can make it: the ride from the closest PSC (`nearest_psc_km` × 1.25 through `smartRideMins`), counted from 05:00 (a rolled job: 05:30) or from the first minute a config rule covers that pickup → drop-off (`firstDutyMin`, in memory) if later — a 06:00 driver cannot make a 05:30 pickup — never before the clinic opens (`location_hours`, only ~49 places have them), rounded up to 5 min, keeping the window's length (30 min if it had none). The rule is chosen at the pickup time, not 05:00 (most shifts start later). The engine auto-arms at 05:00 (`WINDOW_START_MIN`, user 2026-12-14: the cron's first ping), but the morning pass (rollover, proxy sweep) still waits for 05:30 (`MORNING_PASS_FROM_MIN`), because the TAT archive seals yesterday from 05:30 off the pre-rollover timeline; and the one ping that runs the pharmacy's morning sync skips its cycle (`pharmacySyncDue`), so the two never share a 60 s invocation. Afternoon booked-ahead slots and anything within 60 min (a dispatcher's "Hẹn giờ") are untouched. Cost: two small Supabase reads per client per instance per day, only when such jobs exist, and one Cartrack stop write per job, never repeated (`earlyRetimed`). `scripts/early-dispatch.test.mts`
   - Checks duplicate routes, exemptions and held twins before proxy assignment and Fleetweb rejection.
   - For each job, chooses path:
     - **Smart path** (`smart_driver_id` populated) checks availability, position, workload and road estimates. See the [dispatch trace](architecture.md#trace-a-dispatch-decision).
     - **Fixed path** (`driver_id` populated): looks up shift schedule; assigns single on-duty driver or logs clash/no-driver

4. **Cartrack APIs** (`src/lib/cartrack.ts`):
   - REST: `https://fleetapi-vn.cartrack.com/rest/delivery` — jobs, drivers, assignment, customers creation
   - JSONRPC: `https://fleetweb-vn.cartrack.com/jsonrpc/index.php` — route optimisation, job rejection

5. **PSC routes** and closing hours live in `src/lib/psc-routes-data.ts`. The PSC tỉnh 3PL list comes from Supabase `master_tpl_entries` through `src/lib/psc-config.ts`.

## Dashboard sign-in (2026-12-03)

The điều phối dashboard ("/") asks for the person's own Labcenter login and lets in
only accounts with Labcenter's `delivery-admin` role (`/api/dashboard-login`, cookie
`admin_session`, 7 days, renewed on every call — `lib/admin-session.ts`, sharing the
/sales signer). The lock is on the server: `src/proxy.ts` answers 401 to every
dashboard-only API without that cookie; `CRON_SECRET` bearer calls and Vercel Cron on
`/api/schedule-job` pass. Run-log names (manual assign, engine on/off) come from the
sign-in, never a typed name. **A new API is a decision:** add it to the proxy's
`matcher` or to `OPEN` in `scripts/admin-gate.test.mts`, which fails on any route in
neither. APIs shared with /qr, /psc-tinh, /ao, /sales or the driver app stay open.


## Shared Libraries

| Module | Exports |
|---|---|
| `src/lib/cartrack.ts` | `BASE_URL`, `JSONRPC_URL`, `getHeaders`, all Cartrack REST/JSONRPC wrappers |
| `src/lib/labcenter.ts` | `getAdminToken` / `getReceptionistToken` (cached JWT logins — admin for `spc-delivery`, receptionist for `spc-pos`), `listLocationsByClientCode`, `getCartrackCustomerId`, `updateLocationPhone`, `updateLocationAddress` |
| `src/lib/distance.ts` | `haversineKm`, `goongDistanceKm` (1→1), `goongMatrix` (1→N batch), `goongMatrixMultiOrigin` (N→1, one request — undocumented-but-verified Goong behavior, shape-checked with null-fill fallback); `roadMatrixOneToMany`/`roadMatrixManyToOne` walk the **provider chain: VietMap → Goong → second Goong account** (footgun 12) |
| `src/lib/distance-cache.ts` | `roadDistancesToPoint` and `roadDistancesFromPoint` resolve directional pairs through self, Redis, Supabase and provider calls. Preserve truncated coordinate keys and exact stored coordinates. See [data ownership](architecture.md#data-ownership). |
| `src/lib/job-filters.ts` | `JOB_STATUS`, `STOP_STATUS` maps; `isActiveStop`, `isCompletedOrRejectedStop`, `isStopStarted` |
| `src/lib/smart-rank.ts` | `RefStop`, `RefLabel`, `selectReferenceStop`, `computeStopStats`, `rankingComparator`; anchor honesty: `isUnreachedAnchor`, `liveGpsRef`, `lastRealPositionRef` (see footgun 9); load cap: `openTasks` / `withoutFullDrivers` — a driver with `MAX_OPEN_TASKS` (3) open jobs (samples on board plus jobs assigned and not yet collected; NOT a pickup whose window opens >60 min from now, nor an untouched Cartrack plan slot) is left out of smart ranking, the preview and the re-check's winners, unless that leaves nobody (then the best of them still wins) |
| `src/lib/time.ts` | `vnDate`, `vnTimestamp`, `vnHoursMinutes`, `vnMinutesSinceMidnight`, `vnDayWindow`, `parseVnTimestamp` |
| `src/lib/tat.ts` | Driver TAT: `legsForRoute` / `buildDayLegs` cut a day into **legs** (rides between consecutive stops, in the order actually worked), `MINS_PER_KM`, `targetMinsFor`, `summarize`. See `docs/driver-tat.md` |
| `src/lib/pay.ts` | Part-time pay: `RATE_PER_HOUR_VND`/`RATE_PER_KM_VND`, `buildDayPay` (routes → paid jobs + chấm-công punches), `workedMinutes` (payroll's hours rule on the imported shift — see footgun 11), `hourPayFor`/`kmPayFor`. See `docs/handbook/driver-pay.md` |
| `src/lib/tat-archive.ts` | `archiveDay` — fetch, price and **replace** one day in Supabase `tat_legs`, and (in the same pass, off the same routes) `pay_jobs` + `pay_punches` |
| `src/lib/smart-recheck.ts` | Re-ranks the engine's OWN smart picks (recorded in `smart:recheck:<env>:<date>`; Cartrack can't say who assigned) that nobody has started, every cycle after 10 min with the driver. A started job never moves: right before a move it reads the job again AND its history (`getJobActivity`), because Cartrack wipes a stop's status and times when the driver starts another stop; unreadable = not moved. Nor does a job whose driver's fix (≤5 min old) is within 200 m of the pickup, lunch hand-overs excepted (`isAtPickup`, no extra call). Moves when the same ranking's winner arrives 5+ min sooner, or 10+ (`RECHECK_RETURN_GAIN_MIN`) to go back to a driver it was taken from that day (record field `p`; short of that, the next in line is judged; lunch hand-overs ignore the bar) — `pickMove`. A job's 2nd move is one Zalo message to the admin group, for information (`moveAlert`, prod only, not retried). Holder is measured with the job OFF their route, or they're anchored on its own pickup. `scripts/smart-recheck.test.mts` |
| `src/lib/return-autocomplete.ts` | `completeArrivedReturns` — an open return ("… (về)") whose driver's live fix sits within 200 m of its drop-off PSC on two cycles ≥90 s apart is force-completed (driver forgot to tap). Reads the cycle's s4 + its live driver list (`getLiveDriversRecent`, one RPC only if smart ranking did not run); Redis only for a driver inside the circle. Never a return carrying KQ/VT, or with ends <0.5 km apart. Runs beside return creation; cleanup is handed s4 without the jobs it completed. `scripts/return-autocomplete.test.mts` |
| `src/lib/sendout-split.ts` | A sendout run via a hub (user, 2026-12-11): `D001 → SENDOUT17 Pháp Y` is parked on the queue driver, leg 1 `D001 → D010` is made at once, leg 2 `D010 → Pháp Y` once leg 1 is done, and the original is completed once leg 2 is. Legs carry `SENDOUT_LEG_LABEL` and end their reference with `_<original job id>`; state is read off the cycle's own lists (no Redis read, no Cartrack read), one Redis SET NX per leg made. Each leg goes to the config's driver for that pickup → drop-off (leg 1 falls back to D010's runner), else unassigned for the cycle. A route is one line in `SPLIT_ROUTES`. `scripts/sendout-split.test.mts` |
| `src/lib/pharmacy-decree163.ts` | /pharmacy: a registration number (SĐK / GPLH / ĐKSP) → `normalizeRegNo` (one spelling: "vd 12345/20" → VD-12345-20, grouped 12 digits joined, DKSP → ĐKSP) → `classifyRegNo` = DRUG (12-digit: country GS1 prefix, group, digit 5 OTC/ETC, digit 6 special control; legacy VD/VN/VS/GC/QLĐB/QLSP/QLVX/TCT/VCT, V…-H12-YY) / SUPPLEMENT (ĐKSP, ATTP-XNCB, number/company/year) / MEDICAL_DEVICE (PCBA, PCBB, PCBPL, ĐKLH) / COSMETIC (CBMP) / UNKNOWN. `checkSale` = Nghị định 163 rules only for DRUG, by facility (`DIAG_FACILITY` = HOSPITAL_RETAIL: the markup cap, which is `MARKUP_TIERS`/`maxRetailPrice` in `pharmacy-pricing.ts` — the hover card's table, top tier 2%, NOT 2.5%; PRIVATE_RETAIL: price tag + declared price; WHOLESALE: declared ceiling, >30% over tender average flagged) + online eligibility (OTC and not controlled; a legacy number needs the OTC list). `verificationLinks` = the portal to open, nothing fetched (no scraper: no API, captchas, cost). Recorded checks: `pharmacy_reg_checks` + view `pharmacy_reg_status` (licence status falls back to the DAV registry copy's `expired`), migration `supabase/pharmacy/migrations/20261214110000_pharmacy_reg_checks.sql`, run by hand; no reader yet. The batch table shows the class under each SĐK (`RegBadge`) and sends the normalised number to KiotViet. `lib/duocquocgia.ts` = interface only, sends nothing. `scripts/pharmacy-decree163.test.mts`. Danh mục → "Kiểm tra SĐK" (`RegAudit`, `GET /api/pharmacy/reg-audit`, 2026-12-15): on click only, ONE `listProducts` read (its `regNo` = KiotViet's RegistrationNo / MedicineCode / DrugCode) + one or two reads of `pharmacy_reg_status` (falls back to `pharmacy_dav_registry` if the view is missing) → each active product flagged Hết hiệu lực / Không có trên DAV / SĐK sai mẫu / Tên khác DAV / Chưa có SĐK / Đạt (`auditProducts` in `lib/pharmacy-reg-audit.ts`, `scripts/pharmacy-reg-audit.test.mts`). A field with several numbers is split (`regNoCandidates`; the one DAV holds as valid is judged), Ð (U+00D0) reads as Đ, a TCCS standard is named as such, and a short form is not a different name (7+ letters alike from the start). Every flagged drug gets up to 2 still-valid DAV numbers of the same name + strengths, no variant word (`pickSuggestions`: an old or expired number usually means the drug was registered again), from ≤1,000-row reads of the DAV copy by name, 5 names a read, flagged products only (2026-12-15). Nothing stored or scheduled. RENEWALS + OTC (user, 2026-12-16; migration `supabase/pharmacy/migrations/20261216090000_pharmacy_dav_renewal_otc.sql`, run by hand, then "Cập nhật DAV" once): DAV's registry carries `isDuocPhep` = its "Được tiếp tục sử dụng GĐKLH" tick (past its date, renewal filed, still sellable under Luật Dược 44/2024 Điều 56 khoản 8 điểm c; DAV labels it "Hiệu lực"), `maSoHoSoGiaHan`, `ngayTiepNhanHSGiaHan`, `isDaRutSoDangKy`; the copy stores them (`continued`, `renewal_no`, `renewal_received`, `withdrawn`), `pharmacy_reg_status` counts a renewal as HIEU_LUC (`renewing`), and the audit shows it as "Đang gia hạn" instead of Hết hiệu lực (Cegaric 80, VD-35087-21, had been flagged by mistake). The registry has NO kê đơn field: after a complete copy the button also reads DAV's "Danh mục thuốc không kê đơn" (same endpoint, `SoDangKyThuoc: {thongTinThuocCoBan_LoaiThuocId: 1}`, ~5,200 rows, `?list=otc`) and marks `otc`; a DAV pick in the batch table sets Kê đơn from the number (`prescriptionFromReg`: 12-digit digit 5, else on the OTC list → không kê đơn, else unchanged). Before the migration the registry pages are stored without the new columns and the OTC pages refuse |
| `src/lib/supabase-rest.ts` | `sbSelect` / `sbInsert` / `sbUpsert` / `sbDelete` — PostgREST over `fetch`, service-role, SERVER ONLY. No SDK dependency by design |

## Key Types (`src/lib/types.ts`)

- `Mapping` — customer→driver config row, from a Supabase rule (includes `smart_driver_id[]`, shift times, Zalo tokens, `alt_drop_off_id`, `dropoff_id`)
- `Job` / `Stop` — Cartrack delivery job with stops (stop_type_id 1=pickup, 2=dropoff, 3=delivery)
- `Driver` — Cartrack driver with GPS coords and status
- `LogEntry` — `{ ts, level: "OK"|"INFO"|"WARN"|"ERROR", msg }`

## Timezone

All business logic uses `Asia/Ho_Chi_Minh` (UTC+7). Cartrack timestamps arrive without timezone suffix and are treated as UTC+7.


## Config rule fields

Removed from the code 2026-10-31; see "Where the data lives". Master rules still
carry the sheet-shaped `row_data` the engine parses (`masterRuleRows` derives it),
with keys `customer_id`, `driver_id`, `smart_driver_id` (comma-separated UUIDs),
`Driver`, `shift_start`, `shift_end`, `bot_token`, `chat_id`, `alt_drop_off_id`,
`dropoff_id`, `Điểm Pick-up`, `Điểm Drop-off`.

`dropoff_id` scopes a row to ONE destination, so a branch can send to two places
under two drivers ("D014 → D001 is Nam, D014 → D007 is Hùng"). Blank = any
destination, which is what every pre-existing row is. Selection is
most-specific-wins and runs AFTER the shift filter: a destination row replaces the
branch's blank row for that destination (so the two never read as a CLASH), but an
off-shift destination row falls back to the blank row rather than blocking the job.
A branch whose rows all name other destinations fails as `NO_DROPOFF_RULE`, not
`NO MAPPING` — different problem, different fix. Do NOT confuse it with
`alt_drop_off_id`, which REWRITES a job's destination; `dropoff_id` only matches.

### PSC closing hours move a job to its next best PSC, and back

Hard-coded in `PSC_CLOSING` (`psc-routes-data.ts`, beside the PSC routes — the source
of truth since the sheet tab was retired): each PSC's closing time and, optionally,
its next best PSC. Unlisted PSCs never close; nothing is read at runtime. The check
runs **only from 18:50, Monday–Saturday** (`isClosingWindow`), and a PSC counts as
closed **10 minutes before** its closing time (`CLOSING_LEAD_MIN`, via
`closingClockMin` — never compare the bare minute); outside that nothing is moved.
Inside it, a job whose drop-off PSC has closed goes to its next best — and on to THAT one's next best if it has closed too; no next best, or
nothing open → left alone. The original is kept in Redis
(`dropoff_swap:<env>:<job>`, 7 days, written only on a swap) and read — one MGET per
cycle, memoised per instance per day — only for jobs **created before today**; when
such a job comes up again (rollover, "Hẹn giờ", re-dated in Cartrack) its own PSC is
tried first, so it goes home in the morning. A hand-edited drop-off wins over the
record. `alt_drop_off_id` needs no record: it re-derives itself on every assign. PSC
tỉnh and engine legs are exempt. The duplicate check also looks under the
post-closing pair, or two after-hours bookings would both pass.

It also moves jobs **already assigned** whose sample is still at the client (pickup
status 1–3, drop-off 1) — `pickAssignedSwitches` over the assigned list the cycle
already fetched, run BEFORE the "No unassigned jobs" exit since that is the exit most
evening cycles take. Same REST stop write as the dashboard's "Đổi điểm giao", which
keeps the driver. Left alone: collected samples, proxy-parked jobs, Cartrack plan
jobs, engine legs / PSC tỉnh, bag runs from a Diag location, multi-drop jobs. At most
10 writes per cycle; a job is tried once per instance per day, so a refused write is
not repeated every three minutes. Changing an hour is
an edit + deploy; `scripts/psc-closing.test.mts` fails on any code that is not a PSC.

### A gap and an overlap are the same fault, so both are to-dos

(A weekday fix writes Supabase through `master-config-actions.ts` — `editMasterConfig` /
`bulkMasterConfig`.)

Two fixed rules covering one branch at the same minute fail the job as `CLASH`,
exactly as an uncovered hour fails it as `NO_DRIVER`. Both are rows in "Cần tạo
config", and `A_OVERLAP` is retracted rather than written (`emitConfigWarnings`).

The fix offered is the same one-boundary move a gap gets, through the same
`/api/config/stretch-rule`: the earlier rule hands over sooner, or the later one
starts later — or the rule is switched off outright via `/api/config/delete-row`,
which is what most same-driver pairs actually need.

`shrinkOptions` refuses a move that would **open a hole** — a rule
wholly inside another looks closable and is not, and trading a CLASH for a
five-hour gap is the worse outcome. Those rows say so and send you to the
full-day editor.

**The engine clashes on ROW COUNT, not on distinct drivers.** `getDriversOnDuty`
returns `clash` as soon as more than one row is on duty, whoever they name — so
one driver on two overlapping rows blocks the branch exactly like two people do.
The audit skipped those pairs as "redundant" until 2026-09-03, when a live CLASH
(Đặng Khắc Huy 07:00–19:00 against himself 15:15–19:30) had nothing beside it on
the dashboard. Refusing is right on the engine's side — two rows for one person
can differ in `alt_drop_off_id`, which REWRITES where the job goes — so this
reports rather than letting the engine pick.

Unlike a gap this needs no runtime record: an overlap is fully visible in the
rules, so it is derived on every parse. That derivation needs the rule rows, which
the cached `Mapping` deliberately does not carry — so `overlaps` is cached in the
L2 blob beside `gaps` and read back, never recomputed from the cached mappings.
`scripts/config-shift.test.mts` pins the arithmetic.

<!-- code-review-graph MCP tools -->
