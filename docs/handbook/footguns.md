# Known footguns (full text)

[Shared instructions](../../AGENTS.md) · [Feature guide](features.md)

Moved verbatim from CLAUDE.md on 2026-12-21. Read it when a task touches this area; the one-line rules are in AGENTS.md.

These are the things most likely to burn a future agent working on this codebase.

1. **`job_status_id` and assignment can disagree — trust `delivery_driver_id`.** Cartrack can return status `4 (Assigned)` with `delivery_driver_id` null; it can also return status `2` with a `delivery_driver_id` already set (e.g. after a *manual* assignment the list lags at status 2). So a job is assigned iff `delivery_driver_id` is set, regardless of status — the cycle's status-2/4 partition checks this, otherwise a manually-assigned job gets re-flagged (NO MAPPING, etc.) every cycle.

2. **Use `scheduled_delivery_ts` for the dispatch day.** The engine reads the unrouted pool and timeline, with `getJobsByStatusAndDate` and `getJobsByDate` as REST fallbacks. Filtering by `create_ts` would lose planned and multi-day parked jobs.

3. **`loadConfig` has an in-memory cache** (the Redis L2 blob sits between it and
   Supabase). It only re-reads after `invalidateConfigCache()` moves the shared stamp
   (dashboard Refresh, every config write). A read that parses to zero mappings is
   never cached, and the last good copy keeps serving.

   **Test ids with `isValidDriverId`, never `if (id)`.** A rule's `row_data` was
   imported from the sheet and can still carry junk where an id belongs.

4. **`CARTRACK_WEB_PASS` is required for JSON-RPC calls** (`getFleetwebCookie`). Without it, route optimisation and duplicate-rejection both fail silently at login.

5. **Duplicate detection exempts PSC tỉnh jobs by design.** The exempt label list lives in `DUPLICATE_EXEMPT_LABELS` at the top of `assign.ts`. The label string itself is `PSC_TINH_LABEL` exported from `psc-config.ts` — change it in one place.

6. **Recurring assignment failures appear in Cần xử lý.** Add each recurring reason to `failedJobs` in `assign.ts` for `setCycleSnapshot` and to `LOG_DROP_PATTERNS` in `smart-log-kv.ts` so `shouldStore` filters repeated log entries. Keep one-off errors such as `SMART failed` and `Job failed` visible.

7. **Driver TAT measures LEGS, not jobs.** A leg is the ride between two consecutive
   stops on a driver's route, cut from the order they *actually* worked (stops sorted by
   completion time). A job's pickup→dropoff pair is NOT a leg — a driver collecting at
   three clinics before the lab run rides three legs, and the job-shaped view would
   invent trips starting where they had already left. `distance_km` / `target_mins` are
   frozen onto each row at archive time, so retuning `MINS_PER_KM` never rewrites
   history.

   **`tat_mins` is the FAIR clock, not raw elapsed.** It starts at the later of leaving
   the last stop and the next job becoming available, so time before the job existed is
   not charged to the driver — `idle_mins` records what was taken off, and
   `tat_mins + idle_mins` is the raw span. Without it the report ran backwards: two
   thirds of all flagged waits were simply "the job did not exist yet", and the quieter
   the day the worse a driver scored. Changing the rule requires re-archiving, because
   the clock is frozen onto the row like the distance. See `docs/driver-tat.md`.

8. **TAT archiving shares the dispatch cron.** Keep one seal schedule. Between 05:30 and 06:00 VN, `archiveSealedDays` checks yesterday first, then up to two older days, claiming at most one per ping. Failed seals are retryable. `/api/tat/me` serves closed days and can request a missing archive. See [driver TAT](../driver-tat.md) and `scripts/tat-seal.test.mts`.

9. **A driver is ranked from where they have BEEN, never from where they are due.**
   Distance from one anchor point is the ranking's primary key, so an anchor that is
   only scheduled competes as hard fact. The rule is scoped to **Cartrack plans**, which
   lay a driver's whole day out in advance: an untouched stop of a PLAN job does not
   anchor them. A stop of a plan job already under way still does (a collected pickup
   with the lab run open — they are committed to going), and so does every **ad-hoc**
   stop, planned-looking or not: someone dispatched that job to this driver on purpose.
   Where the anchor is dropped — and for the `start_location` of a driver with no route
   at all — re-anchor onto the best truth available: live GPS → the last stop we know
   they stood on → `start_location` → (nothing better) leave it.
   The route-state LABEL never moves with the anchor: position and availability
   are separate questions, and shifting a mid-route driver into the `Available`
   band would quietly promote them past everyone at an equal-distance tie — which
   is common, since drivers pile up at the same PSC on 0 km.

   Why: on 27/08 a route-free driver whose `start_location` IS the pickup scored 0 km
   road and won the Start-Location priority band, while his own GPS put him 6.3 km away
   — the driver standing on the pickup came second. Same day, 16 of 17 drivers anchored
   on a not-yet-started next stop were still sitting on their last completed one, up to
   14 km from the anchor they were scored against — though only half of those anchors
   carry a plan marker, so only half are re-anchored. `scripts/unstarted-anchor.test.mts`
   pins the rule offline.

10. **A stop note holds a job unless the sentence is on the measured safe-list.** The gate
    used to have exactly one exemption, the literal `"Call before delivery"`, copy-pasted
    into four places. It is now one predicate in `job-filters.ts` (`isBlockingNote` /
    `blockingNotes`) over two sets: `ALWAYS_NON_BLOCKING` (that one old sentence, exempt at
    every hour, because evening jobs relied on it) and `DAYTIME_NON_BLOCKING` (sentences
    measured harmless).

    **Matching is WHOLE-NOTE and exact** after normalization (case, spacing, trailing
    punctuation, ✅ stripped — accents deliberately KEPT). A listed sentence *inside* a
    longer note must never release: the surrounding words are the instruction. A job is
    released only when EVERY note on it is listed.

    **The list is clock-guarded at 19:30** (`NOTE_RELEASE_CUTOFF_MIN`). Bookings after that
    are pushed to the next day by hand because shifts have ended — nothing in the engine
    enforced it before this, and without the guard a released 8pm job would be offered to a
    driver who has gone home. Callers that only DISPLAY or stamp a note (the "Cần xử lý"
    route) pass no `now` and so see the gate exactly as it was.

    **Never seed the list by eye.** `scripts/note-scan.mts` reads N days of history and
    scores each sentence on two signals — the ✅ that "Giao ngay" stamps (approved as-is)
    versus the job ending with a pickup window (rescheduled) — counting evening bookings
    SEPARATELY and excluding them from the verdict, or every sentence common on evening
    bookings is condemned for the hour rather than the words. `scripts/note-simulate.mts`
    prices a chosen list against the same days: coverage is NOT the sum of the appearance
    counts, because a job releases only when all of its notes are listed. The trap the
    counts hide is a note carrying a TIME ("19h", "lấy mẫu trước 5 giờ") — never
    rescheduled, therefore a clean candidate, and genuinely an instruction.
    `scripts/note-whitelist.test.mts` pins all of the above offline.

    **"Giao ngay" asks first when a note names a time** (`lib/note-time.ts`): "18h45",
    "5 giờ", "sáng mai". Job 34579644 (2026-12-23) asked for 18h45-19h and was sent out at
    09:39. It is a warning in the review panel only: the gate and the safe list do not use
    it. "24h" is left out on purpose, being a kind of urine sample.
    `scripts/note-time.test.mts`.

    **The list grows itself, but never promotes itself.** Every "Giao ngay" credits
    each of that job's sentences one CONSECUTIVE approval; every "Hẹn giờ" zeroes the
    run and records a reschedule ("Chọn tài xế" counts for neither — naming a driver by
    hand may mean the note *requires* that driver). At three clean approvals the
    sentence is OFFERED in "Cần xử lý" and a click accepts it; the engine reads accepted
    sentences and unions them with the code list each cycle. Auto-promotion was
    considered and rejected on evidence: the same automatic test that produced the seed
    list also proposed "19h" and "lấy mẫu trước 5 giờ giúp e ạ" — and promotion severs
    its own feedback, since a listed sentence's jobs never reach the review panel again,
    so no reschedule can ever demote it. Acceptance is the last moment a human reads it.

    **Do not move the accepted-list read onto the per-cycle path.** It is behind a
    10-minute in-process TTL for the reason the command-budget header in `smart-log-kv.ts`
    gives; the list changes once or twice a month, so a stale copy costs nothing but a
    cycle's delay.

11. **Part-time pay measures JOBS, where TAT measures LEGS — and both are right.**
    A paid kilometre is one job's pickup → dropoff. A TAT leg is the ride between two
    consecutive stops. A driver collecting at three clinics before the lab run rides
    four legs while completing three jobs, so the two km figures on the two tabs will
    never match. Do not "fix" either to agree with the other: the leg is what they
    rode, the job pair is what payroll pays, and the job pair is the same measure
    `/api/export-completed` has produced for the payroll CSV all along.

    **Hours are PAYROLL'S rule, in exactly one function** — `workedMinutes` in
    `pay.ts`. Start = later of the shift start and the EARLIER of the check-in
    ARRIVAL and reaching the first pickup (`pay_jobs.pickup_arrived_ts`, stored
    from 2026-10-16; older rows fall back to the pickup's completion) — a driver
    who taps in after starting work is paid from the work, as payroll does. Past the shift end the last ride is paid only until it should have
    arrived (`last_leg_due_ts` + 15 min hand-over), and a trip completed more than
    5 min after the check-out adds no hours (km still paid) — supervisor,
    2026-10-19, against padded hours. Lương PT's "Nghi vấn" lists the days with a
    sign of it (slow last ride, completed after check-out, geofence opened);
    an admin-completed drop-off (`pay_jobs.dropoff_force_completed`, from
    Cartrack's isForceCompleted, stored from 2026-10-19) is never suspicious. Each listed day takes a ruling (`pay_suspect_reviews`): Giữ giờ = paid as computed, Cắt giờ = the typed hours paid through a supervisor correction carrying the same `decided_at` (Hoàn tác withdraws it); only unruled days count as open. End: no trips → the check-out tap, capped at shift end; trips but no check-out → the
    last trip; both → later of the tap-out and the last trip, never past the
    tap-out just because the shift was still running (supervisor, 2026-10-09).
    A tap stamped on another date is ignored, as trips are. Two windows at most
    15 min apart are one stretch and the gap is paid (`bridgeGaps`), including
    across a person's DC account: a PT window stretches to meet the DC shift
    (supervisor, 2026-10-16). A longer gap is a split shift and is not paid. When a PT shift continues the DC shift that way and
    the DC account was still driving past its end, the PT day starts at the DC
    shift end (`continuedAt`) — nobody can tap in on the PT account mid-trip. Holidays pay no extra
    (×1, supervisor 2026-12-23, from 24/11/2026 on; 01–02/09 stay ×3), read
    from Supabase `pay_holidays` (`lib/holidays.ts`, 10-min in-process cache;
    passed in as `DayFacts.multiplier` — every reader gets it from
    `loadPayDayInputs().holidays`), edited on Lương → "Ngày lễ" (2026-12-08). Reconciled row by row against payroll's
    15/08–14/09 file: 1,003 of 1,042 shifts to the minute before the tap-out
    rule; that rule then pays ~119 h less than payroll did on ~200 days where
    payroll paid an early tap-out to shift end — deliberately. Every other gap
    is a per-day payroll judgement, which is what "cập nhật công" is for.

    **BO Runners are paid 35.000đ/h** (`BO_RUNNERS`, hand-kept by staff code;
    `paidDay` wraps `workedMinutes` and every reader goes through it). Mộng Hoa:
    every hour. Anh Tú: 06:00–15:00 Mon–Sat is a BO shift ADDED to the day, only
    when he checked in at D001 and did not LEAVE D001 before 15:00
    (`v_pay_daily.first_away_ts`; collecting the 14:5x sendout at D001 is the
    handover into his driving shift, not driving) —
    payroll's part-time file does not carry it — unless a file shift already
    covers those hours (holiday driving); after 15:00 and on Sundays he is a
    driver at the normal rate. An APPROVED cập nhật công reaching into
    06:00–15:00 stands in for the D001 check-in (it replaces the taps, so a
    wrong place picked at check-in no longer costs the BO rate — 14/12/2026,
    D002); leaving D001 in the window and Sundays still rule.

    **The shift comes from Lịch ca tài xế (`driver_shifts`), fed by payroll's
    file.** Lịch ca alone matched payroll on only half the days (2026-10-08), so
    "Nhập ca từ file" on Lương PT writes payroll's `…_Parttime Records.xlsx` into it
    (`import_payroll_shifts`: each driver-day in the file becomes exactly payroll's
    windows, source `payroll`). The MISA refresh leaves `payroll` rows alone exactly
    as it does `manual` ones (`replace_driver_shifts`). Once the file is in for a
    period, ONLY `payroll` (and `manual`) rows count there, so a leftover MISA row
    cannot pay a day payroll did not. No shift → no hours, flagged
    "Không ca". `coverage.shifts_imported` = payroll's file has been written for the
    period. Loaded ONE way for every reader: `lib/pay-days.ts`.

    **Drivers see hours (Thu Nhập) from Tháng 10/2026 on** (`HOURS_FROM_MONTH` in
    `/api/pay/me`), straight off Lịch ca — no file needed. A worked day with no
    shift is flagged "Không ca" (driver screen and Lương PT alike) and is fixed in
    Bảng ca (a PT row's weekly shift, or "Duyệt theo chấm công") or by Cập nhật công. Earlier months stay km-only: they were paid on
    their own numbers. Driver-facing text never mentions payroll or a file.

    **A PT account is never rostered from MISA** (supervisor, 2026-10-13): the MISA
    sync drops every `PT…` shift row it parses, so a part-timer's Lịch ca comes only
    from their PT pattern or a hand-entered day. MISA still supplies their leave.
    A PT weekly shift (Bảng ca → ca tuần) can be SPLIT per weekday: `{start, end,
    start2, end2}` ("Ca 2"), written to Lịch ca as slot 1 + slot 2 by
    `expandPtPatterns` (2026-12-08). One-tap chấm công treats each shift of a split
    day as its own in → out (`shiftBlock` in `cham-cong-state.ts`).

    **"Cập nhật công" (`pay_day_corrections`).** An APPROVED correction is the day's
    worked window outright — it replaces the rule, shift or no shift — except a
    SPLIT day's break: a correction reaching from one rostered shift into a later
    one never pays the gap between them (`correctionBlocks` in `pay-corrections.ts`,
    2026-12-08; 08:00–20:30 on 08:00–11:30 + 13:30–20:30 pays 10h30, not 12h30). Drivers ask
    from Thu Nhập (open days only: the running period, plus the previous one until
    the 25th — `openRange`); supervisors approve/reject or correct directly on Lương
    PT. There is NO GPS trail anywhere (Cartrack gives only a current position):
    the evidence shown beside each request is the day's completed stops and taps.
    Proof files go to a Cartrack appointment owned by CNGT00003, logged into
    server-side (`lib/cartrack-files.ts`; `CARTRACK_PROOF_ACCOUNT`,
    `CARTRACK_PROOF_PASSWORD`, `CARTRACK_PROOF_APPOINTMENT_ID` — env only, never in
    code) and come back as PUBLIC links. The POC site shares that appointment.

    Nothing derived is stored: raw taps, shifts and corrections are, and the
    minutes are computed on READ, so a rule change applies to every past month with
    no re-archive and no billed distance lookup behind it.

    Distance is the opposite: `distance_km` is frozen onto the row because resolving
    a new pair costs a billed request, and recomputing it would re-spend money to get
    the same number.

    **Pay rides `archiveDay` — do NOT add a schedule for it** (same rule as footgun 8).
    `archivePay()` runs off the same routes the leg archive already fetched, after the
    legs are written, inside its own try/catch: a pay failure must never release the
    seal and cost the day its legs. `scripts/pay.test.mts`, `docs/handbook/driver-pay.md`.

12. **The road-distance provider chain leads with VIETMAP, then Goong, then the
    second Goong account.** It used to be the other way round. The binding constraint
    on every distance in the system is a DAILY cap rather than answer quality —
    batching and pacing both proved powerless against it, and Goong's cap is what
    repeatedly left days unpriced — so the roomier allowance goes first and the scarce
    one is spent only on what the roomy one could not answer.

    The order lives in ONE place (`roadMatrixOneToMany` / `roadMatrixManyToOne` in
    `distance.ts`) and `scripts/distance-chain.test.mts` pins it, because a chain that
    silently reverts costs real money on the tighter account and says nothing.

    Two consequences worth knowing before touching it:

    - **`signal` brakes the LEAD; `FallbackState` brakes the links behind it.** Its
      fields are `goong` and `goong2` now — renamed from `vietmap` when the order
      flipped, because a field naming the wrong provider is worse than no field.
      `/api/distance-checking`'s `quotaReached` therefore means "VietMap is capped",
      not "nothing will answer"; Goong still fills the gaps behind it, so the flag is
      now conservative advice rather than the literal truth.
    - **Nothing already cached is re-asked.** The switch redirects only genuinely new
      lookups, and a pair once answered keeps its original provider's figure forever
      — which is exactly why no archived number moves when the chain is reordered.

13. **The 05:00 morning sync must never chain more than 2 calls to itself.** Vercel
    answers a deployment calling itself with `508 INFINITE_LOOP_DETECTED` once one request
    chain gets too long; it links the hops itself (our fetch sends only the secret), so
    code cannot start a fresh chain. On 2026-10-19 cron → `/api/morning-sync` → three
    `/api/misa-sync/continue` calls passed and the next was refused, and since the
    Labcenter phase had ~1,600 client codes at 40 a hop (~40 hops) the morning run never
    reached MISA — no MISA leave was written from 16/10. Now: phases run profiles → MISA →
    Labcenter → cache (leave lands on the 2nd self-call). The Labcenter check takes EVERY
    client code each morning, 10 at a time with a 0.3 s pause (~2 min for ~1,600 codes,
    measured 2026-11-03 at ~0.35 s a code), and stops starting codes at 240 s. Each step's
    findings replace the previous run's for the codes it covered, so a fixed client leaves
    "Cần xử lý" the next morning (a seventh a day, until 2026-11-03, kept it there up to a
    week); each chain stops at `MAX_SELF_CALLS` (2) and the next
    cron-job.org ping, a new chain from outside, resumes the run (05:00–08:00 VN only,
    `maybeMorningSync`). A failed or stalled run shows as a red line above the tabs
    (`/api/morning-issues` → `sync_failure`) and counts in the Cần xử lý badge.
    `scripts/misa-native.test.mts`.

    Inside the MISA step (2026-11-20): LEAVE is read and written before shifts, so a
    shift-page failure can no longer cost the morning's leave; every MISA page is
    retried twice on a 5xx/429 (MISA throws the odd transient 500 — the
    "HTTP 500 … null" red line that a re-run always cleared); shifts are read and
    stored for the TWO pay periods payroll can still touch, 15th → 14th
    (`payPeriodRange`; was 4 calendar months — older rows are left as they are),
    while leave is still read to the end of next month. `replace_driver_shifts`
    updates only rows whose values changed (2026-11-20; before that all ~14,000
    were rewritten each morning — the 28/10 fix only parsed the payload once), so a
    shift's `revision` / `synced_at` now mean "last changed by the sync".
    `scripts/pay-period.test.mjs`, `dashboard/scripts/driver-shifts.test.sql`.

14. **Smart ranking scores MINUTES from our own rides, never the map providers'.**
    `scoreSmartCandidates` = `smartRideMins(road km anchor → pickup)` (curve from
    tat_legs, `SMART_RIDE_CURVE`) + `owedMinsBeforeAnchor` (an "En Route" driver still
    rides to the stop they are anchored on, straight line from a fresh fix × 1.25, plus
    2 min for the stop; "Arrived" owes the stop). Provider `eta_mins` disagree up to 3×
    between VietMap and Goong and are cached forever: on 2026-12-14 CARDIO → DYM sat in
    the cache at 12 min (fresh Goong: 23) and a driver still riding to CARDIO beat two
    drivers at D001. `SMART_RANK_BY_DURATION` is no longer read. A GPS fix counts as live
    only if under 30 min old (`hasFreshFix`, `position_ts` from the RPC list); an older
    one is the last-resort anchor after the last stop and start_location.
    A driver BETWEEN stops ("Available", "Next Stop") whose fix is under 5 min old and
    nearer the pickup than their anchor is scored from the fix (`roadKmFromFix`,
    2026-12-31): many seem to press Start late, and until then they look parked at their last
    stop. It only shortens the ride and looks no distance up. The `/smart-assign` preview
    reads the REST list, which has no fix age, so it does not apply this.
    `scripts/smart-score.test.mts`.

**Exact pickup time ("Hẹn giờ", 2026-12-22).** An exact time in Cartrack is a window whose
start equals its end. The REST PUT refuses one (422), so `lib/exact-pickup.ts` uses the
edit form's own `delivery_update_job` with the whole stop echoed from a fresh
`delivery_get_job_details`, to-do ids included, then reads the job back and logs an ERROR
naming any field that changed. A read with a missing field, or a started stop, sends
nothing; that case and a refusal fall back to the old 30-minute window through REST.
Late alerts and TAT read the window END, so an exact job is due 30 minutes sooner than
the same pick used to be. Verified on a throwaway prod job the same day (34578756, deleted):
to-do ids, notes, durations, label, item and drop-off window all kept, and the exact time
survived parking and re-dating; only Cartrack's own `ordering` numbers changed.
`scripts/exact-pickup.test.mts`.

**Which "Cần xử lý" rows offer "Hẹn giờ".** `canSchedule` in `failed-jobs-panel.tsx`:
NO_MAPPING, NO_DRIVER, ON_LEAVE and, since 2026-12-22, UNAVAILABLE (driver on break or
offline: after 20:00 they have gone home, and the row offered only a manual pick). From
19:00 the picker opens on tomorrow 08:00.

See `docs/business-rules.md` for deeper detail, `docs/cartrack-api.md` for API reference,
`docs/driver-tat.md` for the TAT module, and `docs/handbook/driver-pay.md` for part-time pay.
