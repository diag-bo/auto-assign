# CLAUDE.md

## Required reading before work

First run `node scripts/agent-start.mjs` at the repository root. Read the output and report the branch, commit, guide version and one applicable rule before editing.

On every new or resumed task, read [AGENTS.md](AGENTS.md), [README.md](README.md) and [the feature guide](docs/handbook/features.md) before edits or project commands. Follow the shared reading order and any task handoff.

Before finishing a change, follow [Documentation before handoff](AGENTS.md#documentation-before-handoff). Update affected guides and verify the catalog.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Start with [AGENTS.md](AGENTS.md) for shared instructions. Use the [feature guide](docs/handbook/features.md), [architecture](docs/handbook/architecture.md), [operations](docs/handbook/operations.md) and [handoff template](docs/handbook/handoff.md) across assistants. The detailed notes below preserve domain decisions and Claude-specific guidance. Check the current source for revision-sensitive details.

## Project Overview

This is a **Fleet Auto-Assign** service for Cartrack (a Telematics fleet management platform). It automatically assigns unassigned delivery jobs to drivers based on customer–driver mappings stored in Supabase (the "master" tables — see "Where the data lives" below).

The active codebase is `dashboard/`, a Next.js 16 application with React 19 and TypeScript deployed to **Vercel**.

## Answering in chat: no inline code spans

Backtick spans render as red monospace blocks in the user's terminal, and a
paragraph naming three files and two functions becomes unreadable. So in chat
replies, write file paths, function names, identifiers and line references as
plain prose -- dashboard/src/lib/job-filters.ts:231, isBlockingPickupStop,
GUARD_MAX_AGE_MS. Fenced code blocks are fine: those are for commands and code
the user will copy, which is what a block is for. This is about prose only and
changes nothing about how code, commits or documentation are written.

## Dashboard Commands

All commands run from `dashboard/`:

```bash
npm run dev     # Start dev server (http://localhost:3000)
npm run build   # Production build
npm run lint    # ESLint
```

## Pre-push Checklist

Always run `npm run build` from `dashboard/` before pushing. Vercel runs the same build — if it fails locally it will fail in production. Common mistake: removing a field from an object/type without grepping for all usages of that field in the same file (TypeScript will catch this at build time, not in the editor).

Run focused tests from `dashboard/scripts/` or `misa-fetcher/scripts/` in their respective packages. See [test commands](docs/handbook/operations.md#tests).

## Environment Variables

Copy `dashboard/.env.example` to `dashboard/.env.local`:

```
CARTRACK_AUTH=Basic ...           # Required: Cartrack REST API auth header
CARTRACK_COOKIE=CTSID=...        # Optional: session cookie for REST calls
CARTRACK_AUTH_UAT=Basic ...      # UAT environment equivalent
CARTRACK_COOKIE_UAT=...
CARTRACK_WEB_PASS=               # Required for JSON-RPC (route optimise, duplicate rejection)
CARTRACK_REJECT_PROXY_DRIVER_ID= # Driver UUID used to proxy-assign then reject duplicate jobs
GOONG_API_KEY=                   # Road distance API (goong.io); falls back to haversine if absent
ROUTE_OPTIMIZE_PILOT=            # Comma-separated driver UUIDs for route optimisation pilot
LABCENTER_EMAIL=                 # Labcenter API login (used by /api/customers POST to sync pick/drop locations)
LABCENTER_PASSWORD=              # Labcenter API password
LABCENTER_RECEPTIONIST_EMAIL=    # Separate receptionist account for /api/labcenter/client (client search in sales form)
LABCENTER_RECEPTIONIST_PASSWORD= # Password for receptionist account
LABCENTER_PHARMACIST_EMAIL=      # Pharmacy cash report (/pharmacy → Doanh thu), only if the receptionist login is refused; logs itself in again
LABCENTER_PHARMACIST_PASSWORD=
LABCENTER_PHARMACIST_TOKEN=      # Last resort for the same report: a pasted pharmacist token, expires 14 days after it was copied
LABCENTER_SALEOPS_EMAIL=         # Sale-ops account that CREATES Labcenter delivery requests (Điều chỉnh job → Sapoche, lib/sapoche-request.ts); delivery-admin may not. Unset = nothing sent
LABCENTER_SALEOPS_PASSWORD=
LABCENTER_WEBHOOK_SECRET=        # Bearer secret Labcenter sends to /api/labcenter/failed-jobs (closed while unset)
LABCENTER_FAIL_ZALO_CHAT_ID=     # Optional: Zalo group for failed outsource deliveries (lib/labcenter-failed.ts); unset = the admin group. The admin bot must be in it
SMART_RECHECK=                   # Smart re-check (lib/smart-recheck.ts): unset = LIVE, moves jobs on its own ("RECHECK chuyển" lines + 14-day list smart:recheck:log:<env>:<date>, no supervisor step); "log" = log-only, "off" = disabled
MISA_OPEN_CLIENT_ID=             # MISA Chấm công open API "Mã kết nối": one-tap punches → MISA raw check-ins (lib/misa-open.ts); unset = off
MISA_OPEN_SECRET=                # its "Khóa bảo mật" (x-token = Base64 HMAC-SHA256 of x-transactionid)
MISA_CHROMIUM_PATH=              # Local dev only: a Chrome/headless-shell exe for the MISA browser (the server build is Linux-only). Unset on Vercel
```

### Where the data lives

Everything is in Supabase. The Google Sheet the config came from is gone from the
code (2026-10-31): no reader, no writer, no fallback switch, no `googleapis`. The
app's Google service account can no longer open the workbook anyway.

| Data | Supabase |
|---|---|
| Weekday config rules | `masterRuleRows("weekday")`; writes via `master-config-actions.ts` (`bulkMasterConfig`, `editMasterConfig`, `replaceMasterConfig`) and `createMasterConfigRows` |
| Sunday config | rules carry areas + the Lịch Chủ nhật roster (`/api/sunday-roster`, `/api/config/sunday-rules`). The line-edit routes (`complete-row`, `bulk-*`, `delete-row`, `stretch-rule`, `replace-driver`, `add-rule`) refuse Sunday (`weekdayOnly`) |
| Driver roster | `master_drivers` (`loadDrivers` in `config.ts`) |
| Leave (Nghỉ phép) | view `master_leave_read` (`masterLeaveGrid`); writes via `appendMasterLeave`, `updateMasterLeave`, `deleteMasterLeave`, `editMasterLeaveSubs`, `splitMasterLeave`. Types and pure matching helpers: `leave-rows.ts` |
| Deleted-day tombstones | `master_leave_suppressions` |
| Lịch cố định | `master_schedule_jobs` (by `schedule_id` + `revision`) |
| PSC tỉnh 3PL list | `master_tpl_entries` |
| Nhận Việc / Mở geofence logs | `master_action_logs` (`action-log.ts`) |

Config and leave keep a Redis L2 copy (`config:parsed`; leave `leave:master:v1:entries`),
so a cold instance reads Redis first, not Supabase. Records are matched by id +
revision, never by row number: config rules, to-dos, gaps and overlaps all carry
`rule_id` + `revision`, and every config route takes an `expected_row` snapshot
carrying both (`parseConfigRowSnapshot` refuses one without). Some sections below were written for
the sheet and still say "row" or "tab" — read them as "record"; the RULES they describe
(duplicate check, tombstones, automated-only blocking, whole-day twin, overlap = CLASH)
are unchanged. PSC routes and PSC closing hours are hard-coded in `psc-routes-data.ts`.


### Leave rows: written by MISA, removable by hand

("Row", "tab" and "sheet" below mean a leave record in Supabase — see "Where the data
lives".)

The MISA sync (`misa-fetcher/`) writes one Nghỉ phép row per day MISA charged,
through the same `POST /api/nghi-phep` a driver's own form uses — so
`findLeaveConflict` makes a re-run idempotent. Two things follow from that:

A supervisor can file leave through that same endpoint from the leave panel
("Thêm ngày nghỉ"). Two differences from the driver's form, both in
`buildLeaveSubmission`: days are a SET rather than a range (Monday and Thursday
off is not Monday-to-Thursday), regrouped into consecutive runs so a week off is
still one request; and the substitute can be named in the same
form, which writes through the panel's own `POST /api/leave-status` once the
rows exist — addressed per DAY, since a whole-day range is one row per day, and
by window for a half day. The twin's row is deliberately not covered by it: a
substitute covers one account, and the twin's row is the evening. It sends no
`automated` flag, so it is never blocked by a suppression — that is the documented way to put a deleted day
back.

**The PART-TIME TWIN is decided by the CONFIG, on the server, for both
writers.** `findPtTwin` (dashboard) and its twin in `misa-fetcher` still decide
WHO the twin is and offer a candidate row flagged `pt_companion: true`;
`/api/nghi-phep` decides whether it is written, because that answer needs the
config and neither writer can see it — the sync is a GitHub Action and the form
is a browser. A refused companion answers `200 {success, skipped:
"pt_no_config_overlap"}`, not an error: nothing was wrong with the request.

`pt-companion.ts` holds the rule. A WHOLE DAY reaches the twin when the twin is
in the config at all; a HALF DAY only where the ORIGINAL window overlaps hours
the twin is actually on duty for (`dutyBlocks`, so blank shifts, overnight wraps
and the exclusive-start convention read as the engine reads them). Both a fixed
`driver_id` and membership of a `smart_driver_id` list count as duty — the smart
list is exactly what smart-assign ranks. The overlap is compared **by the hour**,
not the minute: shift boundaries are hand-typed and drift between rows, and a
rule that answers differently for 16:59 and 17:00 is one nobody can predict.

**A companion is always a WHOLE DAY**, whatever it came from. The hours on the
body are evidence for the gate and nothing more; carrying them onto the twin's
row would file a partial day whose window belongs to the OTHER account's shift.
The rewrite happens after the gate — and `loaiNghiText` is taken after it too.
Taking the label from the type the request arrived with wrote the companion as
"Nghỉ nửa buổi" carrying no hours, a shape `coverageOnDate` refuses: the row sat
on the sheet invisible to every reader, the duplicate check included, so
re-running the sync appended another one each time.

This replaced a NOON CLOCK that was wrong in both directions. "06:00–13:00"
means back at one, and the clock filed the twin off until 23:59 — marking an
evening the person works as absent. And a PT account rostered 06:00–10:00 (there
are several) got nothing for a morning absence that plainly covers it.

A RESIGNATION still copies as nothing, and that stays on the client: people move
from full-time to part-time, so closing the twin would retire a driver who is
still working, and no config could tell the difference. Two namesake PT accounts
resolve to neither. `scripts/leave-add.test.mts`, `scripts/leave-gates.test.mts`,
`misa-fetcher/scripts/pt-companion.test.mjs`.

**Naming a substitute warns when that substitute is already busy.** `POST
/api/leave-status` returns a `warning` (the write still lands) when the sub is
the FIXED driver of their own branches during the hours they are covering —
`sub-duty.ts`. Fixed rows only, and only where the hours actually meet: a smart
row is one candidate among several and would fire on nearly every substitute
ever named, which is how a warning stops being read.

- **Leave MISA stops charging comes back off at the next sync** (2026-11-20; before
  that a supervisor deleted each one by hand, a day at a time). After its push the
  sync removes its OWN single-day rows (note `MISA auto…`, PT twin included) from
  today on where MISA now charges that driver nothing that day —
  `withdrawnMisaRows` in `leave-push.mjs`. A person's filing, a split row, a day
  MISA still charges in any window, and a driver whose code no longer resolves are
  never touched; more than `WITHDRAW_CAP` (15) in one run is read as a bad MISA
  read and nothing goes. It is a plain delete, not the panel's: no tombstone, so a
  day MISA charges again is simply written back.
  `misa-fetcher/scripts/leave-withdraw.test.mjs`.
- **A driver can retract their own đơn nghỉ** (Đơn Nghỉ tab → "Đơn nghỉ của bạn",
  `GET|POST /api/nghi-phep/mine`, rules in `leave-retract.ts`, 2026-12-10). Leave is live
  on filing (no approval step), so retracting switches the rows off. Only what has not
  started: a whole day from tomorrow, a half day before its start time, a resignation
  before it takes effect. Both accounts of a DC/PT pair are listed; consecutive whole
  days are one request. MISA rows are shown but locked (cancel in MISA, or the sync
  writes them back); Thay ca rows and resignation covers are never listed. A day with a
  substitute CAN be retracted: Thay ca is reconciled and the admin Zalo message names
  the substitute. No tombstone, on purpose: a day MISA still charges should come back.
  If a retracted Sunday's line no longer names the person (someone claimed it), the
  driver and điều phối are told. GET is the cached leave list on tab open, no polling.
  `scripts/leave-retract.test.mts`.
- **A partly-approved request can still leave rows behind** where the sync cannot
  see it (a hand-split row, a day MISA charges in another window). `DELETE /api/leave-status` removes ONE record, identified the
  way `editMasterLeaveSubs` identifies one (driver + `leave_from` + window, plus
  the leave id + revision — never a row number the dashboard is holding). Where
  several records answer to the same identity the UNCOVERED one goes first and the
  response says how many are left, so the substitute on a duplicate's twin is
  never the thing that disappears. `scripts/leave-row-delete.test.mts`.

  **A delete IS a tombstone, because on its own it would not be.** The MISA
  pusher re-derives every charged day from today forward on each run and dedupes
  purely on the row being present, so a deleted future day MISA still charges
  would be written straight back at 04:45. Every delete therefore also records
  the day in **`master_leave_suppressions`** ("Nghỉ phép đã xoá"), and
  `/api/nghi-phep` refuses to re-create a day carrying one — see
  `leave-suppression.ts`. Matching is EXACT on driver + day + window: two
  half-days on one date are two rows, and deleting the morning must not silence
  the afternoon.

  Two rules stop that list becoming a second truth that drifts:

  - **It only blocks an AUTOMATED push** (`automated: true`, or a note starting
    `MISA auto`). A person filing leave — the driver's form, the panel — is never
    blocked, so a stale suppression can never be why a real day off failed to
    register, and the way past one is the ordinary action rather than database
    surgery.
  - **It is visible and reversible.** Lines that can still block something are
    listed in the leave panel with a "Khôi phục" button
    (`DELETE /api/leave-status/suppression`); past ones are filtered out because
    the pusher floors its range at today and they can no longer block anything.
    Restoring only lifts the bar — the day returns at the next sync if MISA
    still charges it, and stays gone if it does not.

  The read **fails open**, deliberately: failing closed would refuse every leave
  submission, driver form included, whenever Supabase blinks. An untrusted read
  lets the write through, which is exactly the pre-feature behaviour.
  `scripts/leave-suppression.test.mts`.

  The panel is a **week as seven columns**, paged with the arrows plus named
  "Tuần hiện tại" / "Tuần tới" jumps. It carries no today/tomorrow blocks of its
  own: the always-visible "Cần xử lý" list already holds the two urgent days, so
  repeating them inside the panel you EXPAND for a wider range only showed the
  same rows twice.

  A column is ~150px, which fits a name and nothing else — the substitute editor
  alone is a name field plus two time selects plus two buttons. So the grid
  carries the week's SHAPE, which is what seven columns are uniquely good at,
  and HOVERING a name floats that driver's day beside it (`HoverPanel`) in the
  same `DriverCard` the rest of the panel uses — who is off, which hours, who
  covers them. A click, or any use of the panel, pins it for editing, and a
  pinned panel is never swapped out by hovering another name. It is hand-placed
  (top/left) rather than a Radix popover, because Radix positions with a
  `transform`, which would re-anchor `DriverCombobox`'s `position: fixed` menu.

  One line per PERSON, not per account (`mergePeople`): the grid shows no staff
  code, so a twin pair arrived as the same name twice with nothing to say why.
  Merging is safe only HERE, because the grid carries no actions — the card
  below still shows one `DriverCard` per account, each with its FT/PT chip,
  since a substitute covers one account. Two accounts merge ONLY when they are
  one FT and one PT; Vietnamese names repeat, and merging two same-type accounts
  would delete a whole person from the day. Each line's state is an ICON plus a
  legend under the grid (`STATUS_MARK`), not a bare colour — amber vs grey said
  nothing to a reader who could not separate them, and nothing on the page said
  what either meant. `scripts/leave-week.test.mts` pins the merge rule. The compact view is new; the
  acting view is the one that already works, so there is no second copy of the
  substitute editor or the delete guard to drift. Columns collapse to four then
  two before they get unreadable. The deleted-days list sits LAST — every line
  on it is already handled, so it is reference rather than a task; the
  unreadable-tab alarm stays at the top, because that one IS a fault. The
  whole week arrives in ONE request
  (`?date=<monday>&days=7`) because `loadLeaveEntries` returns the entire sheet
  and each day is a filter over that same cached parse — seven days cost no more
  upstream work than one. `days` is capped at 14: the filtering is free, the
  RESPONSE is not. Week starts Monday (`weekStartOf`, `scripts/leave-week.test.mts`).

  The substitute is PICKED, never typed: `DriverCombobox` (shared with the
  config editor's driver cell, `max={1}` here) filters the roster
  accent-insensitively and can only yield a real sheet label. It replaced an
  input bound to a `<datalist>`, which matched the raw code-prefixed string —
  so "quynh" found nothing and whatever was left in the box got written to the
  sheet, where the xlookup then failed to resolve it.

  Both post-write refreshes pass `fresh=1` (`loadLeaveStatus(true)`). Not for
  the server cache — the write path already cleared that — but because
  `loadLeaveStatus` skips any non-fresh reload inside a 5-minute window, which
  would leave the panel showing the row that was just deleted and invite a
  second click onto a row nobody meant to remove.
- **A day off is filed against the PART-TIME TWIN too.** About a dozen people
  hold both a `DC…` and a `PT…` account and switch to the second for a trip
  running past their shift; MISA only ever names the account it charges. A full
  day off copies as a full day; an afternoon half-day copies as "from when they
  leave until 23:59" — NOT the MISA window, which would leave the evening open
  and make the feature a no-op. A morning half-day copies as nothing. The twin
  must match by name to exactly one active PT account or the day is left alone
  and reported. `misa-fetcher/scripts/pt-companion.test.mjs`.
- **A resignation ends, and is covered one date at a time.** "Nghỉ việc" runs
  from `leave_from` to `leave_to` (blank = forever). Naming a resigned driver as
  anyone's substitute means they are working again: `POST /api/leave-status`
  ends the resignation the day before (or removes it when it starts that day).
  A resignation takes no substitute of its own — a forever-sub outlived the
  sub's own resignation (Phi → Toán, 10/2026). Instead it is listed on every
  date the config still gives the driver work (fixed rule, or the only
  candidate of a smart rule — `holdsRouteOn`), and that date's cover is a
  whole-day row noted `RESIGN_COVER_NOTE`, which counts only while its
  resignation still covers its date (`dropStaleResignCovers`). Moving the
  routes in the Config tab is what ends the to-do. `scripts/resignation-cover.test.mts`.

## Architecture

### Data Flow

1. **Config** is loaded on each assign cycle via `src/lib/config.ts` — from Supabase master rules (Redis L2 copy first). It maps `customer_id → driver_id` with optional shift windows and Zalo notification tokens.

2. **Dashboard UI** reads `GET /api/assign/status` after the expected cycle finish using `lib/poll-schedule.ts`. The dashboard controls `/api/assign/arm`. The server runs locked cycles on arm and via `GET /api/assign/cron` (roughly every three minutes). Direct `POST /api/assign` runs the engine separately.

3. **Assign cycle** (`src/lib/assign.ts → autoAssignCycle`):
   - Fetches the unrouted pool and timeline via Fleetweb with REST fallbacks.
   - Applies note review, safe-note and window rules in the assign loop.
   - Day-boundary rollover: a once-per-day morning pass (Redis-gated, runs before the fetch on the first eligible cycle from 05:30) reclaims yesterday's unfinished ad-hoc jobs into today. It fetches yesterday's status 2 (unassigned) + status 4 (assigned-but-unfinished, incl. started), keeps only jobs with **no plan attached** (`hasPlanAttached` — plan slots regenerate daily, so rolling one would duplicate it), unassigns any stale driver, and re-dates `scheduled_delivery_ts` to today so the same cycle assigns them. `rolloverUnfinishedJobs` in `assign.ts`. A rolled job is already a day late, so all that day it is sent out NOW: never parked to its pickup window (the re-date keeps yesterday's clock time, so a 14:00 pickup used to wait on the queue driver until 13:00 today) and ruled by the rule on duty now, not by the re-date's ~05:30 stamp (a branch with no rule then failed it as NO DRIVER all day). Known by Redis `rolled_over:<env>:<jobId>` = the day it was rolled to, read in the same MGET as the PSC-closing swap records (`readCarriedJobs`), so no extra command (2026-12-14)
   - Start-of-day dispatch (`lib/early-dispatch.ts`, 2026-12-14): a job that waited since before today began — rolled in, or BOOKED AHEAD (created on an earlier day for today, label none or `Booking - Lấy mẫu`) with a MORNING pickup (before 12:00) more than 60 min away — is sent to a driver at once instead of at window − 60, and its pickup window is re-timed ONCE (earlier or later) to when a driver can make it: the ride from the closest PSC (`nearest_psc_km` × 1.25 through `smartRideMins`), counted from 05:00 (a rolled job: 05:30) or from the first minute a config rule covers that pickup → drop-off (`firstDutyMin`, in memory) if later — a 06:00 driver cannot make a 05:30 pickup — never before the clinic opens (`location_hours`, only ~49 places have them), rounded up to 5 min, keeping the window's length (30 min if it had none). The rule is chosen at the pickup time, not 05:00 (most shifts start later). The engine auto-arms at 05:00 (`WINDOW_START_MIN`, user 2026-12-14: the cron's first ping), but the morning pass (rollover, proxy sweep) still waits for 05:30 (`MORNING_PASS_FROM_MIN`), because the TAT archive seals yesterday from 05:30 off the pre-rollover timeline; and the one ping that runs the pharmacy's morning sync skips its cycle (`pharmacySyncDue`), so the two never share a 60 s invocation. Afternoon booked-ahead slots and anything within 60 min (a dispatcher's "Hẹn giờ") are untouched. Cost: two small Supabase reads per client per instance per day, only when such jobs exist, and one Cartrack stop write per job, never repeated (`earlyRetimed`). `scripts/early-dispatch.test.mts`
   - Checks duplicate routes, exemptions and held twins before proxy assignment and Fleetweb rejection.
   - For each job, chooses path:
     - **Smart path** (`smart_driver_id` populated) checks availability, position, workload and road estimates. See the [dispatch trace](docs/handbook/architecture.md#trace-a-dispatch-decision).
     - **Fixed path** (`driver_id` populated): looks up shift schedule; assigns single on-duty driver or logs clash/no-driver

4. **Cartrack APIs** (`src/lib/cartrack.ts`):
   - REST: `https://fleetapi-vn.cartrack.com/rest/delivery` — jobs, drivers, assignment, customers creation
   - JSONRPC: `https://fleetweb-vn.cartrack.com/jsonrpc/index.php` — route optimisation, job rejection

5. **PSC routes** and closing hours live in `src/lib/psc-routes-data.ts`. The PSC tỉnh 3PL list comes from Supabase `master_tpl_entries` through `src/lib/psc-config.ts`.

### Dashboard sign-in (2026-12-03)

The điều phối dashboard ("/") asks for the person's own Labcenter login and lets in
only accounts with Labcenter's `delivery-admin` role (`/api/dashboard-login`, cookie
`admin_session`, 7 days, renewed on every call — `lib/admin-session.ts`, sharing the
/sales signer). The lock is on the server: `src/proxy.ts` answers 401 to every
dashboard-only API without that cookie; `CRON_SECRET` bearer calls and Vercel Cron on
`/api/schedule-job` pass. Run-log names (manual assign, engine on/off) come from the
sign-in, never a typed name. **A new API is a decision:** add it to the proxy's
`matcher` or to `OPEN` in `scripts/admin-gate.test.mts`, which fails on any route in
neither. APIs shared with /qr, /psc-tinh, /ao, /sales or the driver app stay open.

### API Routes

Selected behavior notes follow. See the [generated API catalog](docs/handbook/catalog.md#api) for the complete path and method list in this checkout.

| Route | Purpose |
|---|---|
| `POST /api/assign` | Main assign cycle; `?env=prod\|uat`, `?skipSmart=1` |
| `GET /api/config` | Returns mapping/PSC route counts. `?refresh=1` (the Refresh buttons, morning sync) first busts every config/leave/driver cache and bumps the shared stamp; a plain GET only reads — busting on every dashboard page open forced every instance, the cron engine included, to re-parse the config |
| `GET /api/config/rows` | The config table itself, for the dashboard's Config tab and the copy-a-branch picker. NOT on the status poll — ~1,700 rows, fetched on demand behind a 5-min in-process cache |
| `POST /api/config/delete-row` | Switches off one config rule (history kept), by `expected_row` (rule id + revision). Weekday only |
| `POST /api/config/replace-driver` | Config tab's "Thay tài xế": swaps driver A for B on the ticked rows, NAME BY NAME (a smart row keeps its other candidates; hours and destination untouched). Weekday only; `to` must be on the roster, `from` need not be (a driver who left). One write + one cache bump for the whole set, each rule re-checked by id + revision |
| `POST /api/config/bulk-update` / `bulk-delete` | Config tab's bulk "Đổi tài xế" / "Đổi ca" / "Xoá" on ticked rules. One write for the whole selection (`bulkMasterConfig`); a rule whose revision moved is skipped and listed, not written. Weekday only |
| `GET /api/drivers` | Proxy to Cartrack drivers list |
| `POST /api/psc-assign` | PSC sample-transport job creation (creates unassigned job; auto-assign picks it up) |
| `GET /api/psc-routes` | PSC routes (pickup→dropoff pairs with GPS coords) from the hard-coded `psc-routes-data.ts` |
| `GET /api/psc-tinh` | Provincial PSC route lookup; `?psc=D021` for 3PL options, `?psc=D021&mode=orders` for today's orders; `DELETE` cancels a job |
| `POST /api/smart-assign` | Smart-assign dry-run — returns ranked driver suggestions without assigning |
| `GET /api/audit` | List locations for weekly audit job creation; `POST` creates the audit job and assigns it |
| `GET /api/cham-cong` | Attendance (chấm công) — lists today's check-in/out jobs for a driver (`?driver_id=`); `POST` creates a check-in or check-out job |
| `POST /api/distance-checking` | Batch road-distance queries through the shared distance helpers. |
| `GET /api/location-jobs` | Fetch all jobs for a date+status (`?date=YYYY-MM-DD&status=4`), paginating to exhaustion |
| `GET /api/customers` | Check for duplicate customer name in Cartrack; `POST` creates a new customer and syncs pick/drop location to Labcenter. A location more than `MAX_PSC_KM` (25 km straight line, `lib/far-client.ts`) from its nearest PSC is created but HELD: `{inactive}` in Cartrack + Master and off in Labcenter, red Zalo alert, amber prompt to the rep. `holdFarClient` stores the Labcenter link BEFORE switching off (the metadata sync links active locations only, and an unlinked one would come back in Cartrack alone); Logistics approves with Master Client Info's Trạng thái switch. A resubmit within 100 m of a held one is refused without a second alert. `scripts/far-client.test.mts` |
| `POST /api/geo/resolve` | Geocode/reverse-geocode via Goong |
| `GET /api/sales/locations` | Lists a client's Labcenter locations (`?client_code=`); `PUT` updates the contact phone in **both** Cartrack (`contact_number`) and Labcenter (`phone`), joined via the location's `cartrack_vn` integration link |
| `PUT /api/sales/address` | Updates a location's address + GPS in **both** Cartrack and Labcenter. Cartrack needs a full-record PUT (`address_line_1` is ignored by a partial PUT); Labcenter takes a direct address PUT. Both use read-back guards (the APIs 200 on writes they discard). Body must be proper UTF-8 — a Windows `curl` with inline Vietnamese mangles it and the write no-ops |
| `POST /api/sales/reject-job` | Cancels a sales job by reference number (guards against started jobs). Needs the /sales login and only cancels the rep's OWN clients' trips: the pickup's `customer_id` → its `master_clients_read` row's `sales_email`/`supervisor_email`. Refuses anything `isSalesCancellable` rejects. Announced to the admin Zalo group with the rep's name + email. The Huỷ tab has no paste box — it cancels only from the `/api/sales/trips` list. `SALES_ADMINS` (`sales-session.ts`: long.nguyen@diag.vn, any `+tag` dropped first — long.nguyen+delivery_admin@ is an admin, long.nguyen4@ / long.nguyen4+x@ are not) sees and acts on every client in all /sales routes; `SAME_ACCESS_AS` there gives one rep another's clients too (anh.lai@ as ha.bui@) |
| `POST\|PUT\|DELETE /api/schedule-job/row` | Add / edit / delete a Lịch cố định entry in `master_schedule_jobs` (PUT/DELETE by `schedule_id` + `revision`; pickup, drop-off and driver are ids checked against the master tables, inactive ones refused). Optional driver → at release from the proxy, `releaseDueProxyJobs` assigns the job straight to that driver; if they're on leave with ONE substitute covering the release minute, to the substitute (`scheduleAssignee`, 2026-12-19: Victoria Q2's 19:30 went to the config's driver instead of Tú's named sub); no single sub, or the assign fails → it releases normally and the config decides. `scripts/schedule-preassign-sub.test.mts` |
| `GET\|POST /api/sunday-roster` | Master Setup → "Lịch Chủ nhật": one Sunday's roster (`master_sunday_roster`: area → driver) plus every area a line can take, with how many Sunday rules name it. POST replaces the whole week through `master_write_sunday_roster`, which refuses unless the row ids on the table are exactly the ones the editor loaded (every save mints new ids) and logs the replaced lines to `master_action_logs`. Sunday rules carry `areas` instead of drivers; a rule's drivers are everyone rostered that Sunday on one of its areas (exact area match, case/spacing aside — `sundayDrivers`, the old sheet formula's rule, checked equal on all 1,529 rows 2026-10-14). The engine, day-config, the Config tab and chấm-công's Sunday schedule all read this when `MASTER_CLIENT_INFO_SOURCE=supabase`; the "(NO edit) CONFIG SUNDAY" / "PUBLIC SUNDAY SCHEDULE" tabs are no longer read. On a Sunday a clinic's OVERLAPPING rules share instead of clashing (`mergeSundayOverlaps`, engine + day-config): they are cut into time slices and each slice gets everyone on duty in it — one driver fixed, several smart. Only rules with the same destination scope and alternate drop-off merge; different drop-offs still clash. Weekdays keep the row-count CLASH |
| `POST /api/sunday-roster/claim` | Lịch CN tab's "Nhận ca": the signed-in driver (`nv_session` only) takes an OPEN line of an upcoming Sunday — no driver, or its driver away (resigned, or leave with no sub that meets the shift; `isOpen` in `sunday-roster-post.ts`, shared with the post and the picture). First one in wins via `master_claim_sunday_slot`, which re-inserts the line so its id changes and an admin editor holding the old roster is refused on save rather than erasing the claim. Refuses a claimer with an overlapping line or leave that day. Announced to the ADMIN group only (2026-12-16; it used to go to the drivers' groups too). Admins undo it by editing Lịch Chủ nhật |
| `GET /api/sunday-roster/image` | A roster picture as a PNG — `kind=roster` (two columns, `renderRosterImage`) or `kind=open` (the open slots alone, `renderOpenSlotsImage`), `stage=draft` or `final` (labels the picture). Drawn with next/og + Be Vietnam Pro fetched from Google Fonts per render — the bundled font has no Vietnamese. Public for Zalo's `sendPhoto`, so it needs `sig` (HMAC of the date). Drawing takes 6–8 s and Zalo refuses a link that slow ("photo URL is invalid"), so the bot draws both just before sending and uploads them to Cartrack (`preparedImageUrls`, the proof-photo carrier): Zalo gets Cartrack's permanent public links, because Zalo loads the picture from the link on every view. Only when the upload fails does the post fall back to this route, with a 1-day Redis copy behind the link's `v` |
| `GET\|POST /api/sunday-roster/post` | Lịch Chủ nhật's "Xem ảnh" (GET = an HTML preview of both pictures + the text) / "Đăng Zalo" (POST, sends now) / "Gửi thử" (`POST /api/sunday-roster/post/test`: the same post to the ADMIN group only, marked [GỬI THỬ] — its own path so a deploy without it 404s rather than reaching drivers). The automatic posts ride the assign cron (`maybeSundayRosterPost`): Wednesday 13:00 the DRAFT ("dự kiến"), Friday 13:00 the FINAL ("chính thức") — supervisor, 2026-10-26 — each Redis SET NX once per Sunday. Monday 13:00 (and before every later job) `autoSaveRoster` saves the coming Sunday as a copy of the TEMPLATE ("Lịch CN mẫu", 2026-10-28: never stored — worked out on every read from the last 6 saved Sundays by `averageRoster`: each area to whoever held it most often, a tie to the most recent, a driver resigned by the coming Sunday gets no vote; read-only under Lịch Chủ nhật → "Lịch mẫu") if nobody has saved it; the editor opens an unsaved Sunday from the same template. The template never drives a rule or reaches drivers — never overwriting (`expected_ids: []`) — and tells the admin group. The admin group gets the "Ca còn trống" picture plus the open-slots list the day BEFORE each post — Tuesday and Thursday 13:00 (2026-10-27) — or a warning that the roster is not saved. Do NOT add a cron-job.org entry. Each post = roster picture, a separate "Ca còn trống" picture (only when something is open), then the text. Needs `ZALO_DRIVER_CHAT_ID` (comma-separated: two drivers' groups) and the admin bot in each |
| `POST /api/config/sunday-rules` | Config tab, Chủ nhật: replaces ONE clinic's Sunday rules (hours + areas + alternate drop-off, never a driver) through `master_write_sunday_rules`, which checks `expected` = the clinic's `[[rule_id, revision]]` as loaded, switches the old rules off (history in `master_record_changes`) and refuses a line with no area. The editor suggests areas from same-district clinics with the same hours |
| `GET /api/overtime` | Lương → "Tăng ca": MISA overtime requests waiting for approval (`fetchOvertime`, Status 1 view), each checked by `lib/overtime.ts` against Cartrack legs on the DC account, legs on the same person's PT account in those hours (a PT trip = not full-time work), MISA's own clock-ins (`TimeAttendanceData`), the shift code, Lịch Chủ nhật and leave. A stretch of 60+ min with no trip inside the hours is Cần xem (`OT_GAP_MIN`, 2026-12-01: before it only the first and last trip counted). Read only; approving is the next row. The list is `misa_overtime_snapshot`, saved by the morning MISA sync (`saveOvertimeSnapshot`, never fails the sync); `?live=1` ("Tải lại") reads MISA live and replaces it. Every MISA login (morning sync, Tải lại, approving) keeps its session cookies in Redis `misa:session` (24 h TTL); the next Tải lại or approval sends plain HTTP on them (~1 s, no browser download, no login) and logs in again only when MISA refuses them (`withMisa` in `misa-fetcher/lib/run.mjs`). The cookies act as the MISA login, like its password. Checks run on every read. Days not yet in `tat_legs` (today, future) show "Chưa kiểm được". `scripts/overtime.test.mts` |
| `POST /api/overtime/approve` | Approves ticked requests IN MISA, in the name of the MISA login (`MISA_APPROVER_ID`), so it is the one dashboard write with a gate: that person's 6-digit MISA authenticator code (`lib/approve-code.ts`; a code works once, 5 tries / 15 min, closed without Redis). `{code, items: [{id, rev, accept_warn}]}`, ≤15. Inside one MISA session it re-reads the pending list, judges each again (`reviewRequests`, the list's own path) and sends only one that waits on the login, is unchanged since shown (`rev`), is Khớp (or Cần xem and ticked), does not meet hours already approved, and passes MISA's three pre-checks (hour limit, locked timesheet, deadline). Evidence goes to `master_action_logs` ("Duyệt tăng ca Log") BEFORE sending. approve-request is sent once, never retried; the result is what a re-read of MISA says — a 200/Success reply can carry a refusal in `ValidateInfo`. Rejecting, Không khớp, multi-day and for-others stay in MISA. `misa-fetcher/scripts/overtime-approve.test.mjs` |
| `POST /api/labcenter/failed-jobs` | Labcenter's webhook: `{reference_number, created_at}` (Bearer `LABCENTER_WEBHOOK_SECRET`, refused while unset) whenever it failed to create a job in Cartrack → Supabase `labcenter_failed_jobs`, idempotent per reference, a repeat re-opens it. Nothing displays it yet |
| `GET /api/admin/labcenter-failed` | Preview of the failed-delivery alert (2026-12-11): Labcenter outsource delivery requests with status `failed` / `create_platform_failed` created in the last 24 h, as the cron check reads them, plus the Zalo text and the first raw row. Sends nothing. The live check is `maybeAlertFailedDeliveries` in the assign cron ping: ≤1 Labcenter read per 10 min across all instances (Redis gate `lcfail:gate`), each request posted ONCE (`lcfail:seen:<id>`, SET NX, 3 days), one message per check, to `LABCENTER_FAIL_ZALO_CHAT_ID` or the admin group. Uses the `LABCENTER_EMAIL` service login (delivery-admin), never a pasted browser token. Do NOT add a schedule for it. `scripts/labcenter-failed.test.mts` |
| `GET\|POST\|DELETE /api/admin/vip-clients` | Master Setup → "Khách VIP" ⭐ (2026-12-14): per-client promises in Supabase `vip_clients` — "Lấy mẫu trong X phút" (booking, or the pickup window's START; overnight bookings from 07:00 → driver ARRIVES at the client; unassigned jobs count) and "Giao trong X phút" (pickup completed → driver ARRIVES at the drop-off). The two are separate clocks (user): a late pickup never moves the drop-off one. `alertVipJobs` in `assign.ts`, beside `alertLateJobs` on BOTH exits, judges the cycle's own s2 + s4 + s5 lists (`computeVipBreaches` in `lib/vip-sla.ts`, pure): still not arrived past the deadline, or arrived late within the last 15 min (between two cycles; older = history, so a deploy floods nothing). One admin-group Zalo per job per rule (`claimLateAlert` kind `vip-pickup` / `vip-dropoff`), prod only, until 21:30; each sent alert is a row in `vip_breaches`, listed on the tab for 7 days. No Cartrack call, no road-distance line (billed); the rule list is one tiny read per instance per 10 min (`loadVipRules`), so a save reaches the engine within 10 min. Plan jobs, engine legs, Diag pickups, reject / supply proxy jobs are left out. `scripts/vip-sla.test.mts` |
| `GET\|POST /api/admin/sapoche-request` | Điều chỉnh job → "Tạo task SPC" (2026-12-11; the user's name for it, and the panel shows no Labcenter Location ID): an admin creates a Labcenter (Sapoche) pickup request, the same `POST spc-delivery/api/delivery-requests` Labcenter's screen sends (`{from_location_id, from_phone, attachments: [], expected_delivery_at, note}`), so Labcenter books the Cartrack job itself. GET `?q=` searches active `master_clients_read` rows linked to a Labcenter location (accent-insensitive, `rankCustomers`; a bare number = Location ID or client code), one Supabase read per instance per 5 min. POST uses the `LABCENTER_SALEOPS_EMAIL` / `_PASSWORD` service login (role sale-ops: delivery-admin may not create requests, user 2026-12-11), never a pasted browser token; unset = refused with a message, nothing sent; sent ONCE, never retried; a 120 s create lock per location stops a double click. Who asked = the admin sign-in, written to `master_action_logs` ("Tạo yêu cầu Sapoche Log") and the run log; Labcenter itself only sees the service account. `expected_delivery_at` goes as UTC `+00:00`. `lib/sapoche-request.ts`, `scripts/sapoche-request.test.mts` |
| `GET\|POST /api/admin/bus-parcel` | Điều chỉnh job → "Gửi nhà xe" (2026-12-11): an admin books D001 → a bus station (3PL nhà xe) carrying Vật tư / Kết quả / Trả mẫu for a provincial PSC — the run dispatchers typed into Cartrack by hand ~3 times a week (references like "Gửi vật tư D021"). GET = the stations: the PSC tỉnh 3PL list (`loadTplEntries`, the same cached read /psc-tinh makes), Đà Nẵng left out (user), once when the mode opens. POST = one Cartrack create, label `📦 Booking - Vật tư` (engine leaves it for the dispatcher if no driver; RPC fast path), driver optional (assigned in the create), no time window (the "Xe chạy lúc" field was removed, user 2026-12-11). Drop-off to-dos: parcel photo at the counter, the bus consignment code / plate (required — what the PSC needs to collect it), the counter's name. Photos (user, 2026-12-11): pasted with Ctrl+V anywhere in the form, right-click → Dán on the "Dán" box (`PasteImageBox`, `components/paste-image-box.tsx`: a contentEditable that takes only files, since a browser offers Paste on its menu only over something editable; the KQ/VT booking card uses the same box), or picked, ≤3 / 3 MB (`checkProof` limits), shrunk in the browser like KQ/VT (`fit`), uploaded through the Cartrack carrier (`uploadToCartrack`) and put on the D001 stop's note as "1/ link" lines; an upload that fails or takes over 45 s books the trip without them and says so. 120 s lock per station against a double click; run-log line names the admin. `lib/bus-parcel.ts`, `scripts/bus-parcel.test.mts` |
| `GET\|POST /api/admin/photo-review` | Duyệt ảnh (`/picture`, its own phone-sized page; Tra cứu → "Duyệt ảnh" opens it, 2026-12-12, built 2026-09-20 and ported): a delivery-admin grades each COMPLETED job's POD photos Đạt / Không đạt (reason code `blurry` / `qty_mismatch` / `qty_unclear`, the CHECK list in `photo_reviews`). Same sign-in as the dashboard (`LabcenterGate` on `/api/dashboard-login`); the reviewer on a verdict is that sign-in, never the body. GET = today's completed jobs newest FINISH first minus `photo_reviews` for the day, chấm công and proxy-parked jobs left out (`reviewQueue` in `lib/photo-review.ts`), read off the day the engine publishes (`dayJobs`: one HGETALL of the stored day, ~1 MB, rebuilt only when stale) — no Cartrack call of its own. Each job arrives WITH its photo links and notes — the ones the /qr pages already keep per trip (`notesFor` in `lib/trip-notes.ts`, hash `stopnotes:<env>:<date>`, frozen once a trip is finished): one HMGET for the whole queue, Cartrack asked (50 jobs a call) only for trips no branch page has opened, and those answers saved in the same hash for /qr. So grading a job costs no call; a job with no photo is left out of the queue. The same images /qr shows (every todo image, so an e-Sign picture too when one was taken), the driver's notes above them; images load from Cartrack in the browser and the next job's are warmed while this one is on screen. Buttons stay off until every photo was on screen. `job_id` is the key, so a re-grade replaces. Nothing happens on a fail yet. `scripts/photo-review.test.mts` |
| `GET\|POST\|PATCH /api/admin/issue-reports` | "Báo lỗi" (2026-12-16): RIGHT-CLICK anywhere on the điều phối dashboard → the view is captured in the browser (`modern-screenshot`, MIT, imported on the first right-click only) and opens in an editor (`components/issue-reporter.tsx`: khung / mũi tên / bút / chữ, 4 colours, undo, a required note). The browser menu stays: Shift + right-click, inside an input / textarea / contentEditable (the "Dán" image boxes), over selected text or a link, a touch long-press, or an event a component already handled. POST = the flattened JPEG (≤3 MB) through the Cartrack carrier (`uploadToCartrack`, public link, a failed upload still saves the report), one insert in Supabase `issue_reports`, one admin-group Zalo `sendPhoto` (caption; text + link if refused). Reporter = the sign-in. Listed on Tra cứu → "Báo lỗi" (open / 60 days, Xong / Mở lại), read on tab open only. No Supabase Storage, no polling. `lib/issue-report.ts`, `scripts/issue-report.test.mts` |
| `GET /api/admin/batch-trips` | Tra cứu → "Batch → chuyến" (mô phỏng, 2026-12-09): `?date=` replays one day as if the ENGINE booked PSC trips from Labcenter batches instead of PSC staff tapping "Gọi xe" (user wants PSCs to stop requesting trips). `replayDay` in `lib/batch-trips.ts` (pure): per route, a batch made while the engine's booking still waits for its pickup rides it, else the engine books at creation + 3 min; compared with the PSC's tap time (from the reference `D006→D001_09:20`), batches made after the driver arrived, LIS "transferred" vs pickup, and PSC trips that carried no batch. HBC (B199), 3PL and `no_request` points are skipped. One Cartrack timeline + one day of LIS batches per call, on demand only; "7 ngày" asks seven times. LIVE for the PSCs in `BATCH_TRIP_PSCS` (pilot D015, user 2026-12-16): `maybeBookBatchTrips` (`lib/batch-trip-engine.ts`) runs in the assign cycle beside `maybeCheckBatchArrivals`, 05:30 → closing − 10 min (D015: until 19:30, `BOOK_UNTIL`, user 2026-12-17 — it hands over batches after 18:50), ONE Labcenter read a cycle (today's batches of the pilot PSCs only), decided off the cycle's own s2 + s4 + s5 lists (`batchTripDecision`, pure: a TRANSFERRED batch (user 2026-12-16: not at creation) not cancelled / completed, not scanned onto a collected trip, made after the route's last pickup, and no trip of the route still waiting for its pickup → book). It books through the `/api/psc-assign` handler called IN-PROCESS with the `CRON_SECRET` bearer (same duplicate guard, driver choice and run-log line as a tap; no extra invocation, no self-call hop), 5 min between attempts per route, and writes a `BATCH D015: …` run-log line. Those PSCs' /qr page has no "Đề Nghị Giao Mẫu" (nor the no-driver Grab booking) and `/api/psc-assign` refuses their page bookings (409 `batch_trip_psc`); their trips are also left out of the driver app's Nhận việc (`/api/driver-jobs` lists none and refuses a claim). Undo = remove the code from `BATCH_TRIP_PSCS`. `scripts/batch-trips.test.mts` |
| `GET /api/psc-drivers` | /qr "Giao Nhận Mẫu hôm nay" (2026-12-19): `?code=<PSC customer id>` → the drivers today's config gives the PSC — its own run (rule pickup = the PSC) and clients whose samples go there (`rulePsc`: the rule's alternate drop-off first, since the engine rewrites the job to it — 532 Sunday rules carry one; then its own drop-off; then the client's default. Before 2026-12-20 the alternate was ignored and a Thủ Đức driver whose rule goes to D029 showed on D006's list) — shown SIMPLE (user, 2026-12-19: no FT/PT, no icons legend, no helper text): one line per person = a state dot + name + hours here, and a second line only for leave ("Nghỉ … · Thay: …" or "Chưa có người thay"). A DC (FT) + PT account of one name are one person, hours and leave merged (`hours`, `leave` on the person); namesakes never merge (`pscRoster` in `lib/psc-roster.ts`, pure). "Hôm nay / Ngày mai" switch (user, 2026-12-19): `&day=tomorrow` reads that date's rules through `mappingsForDate` (Sunday roster included) and judges it as a whole day, no clock (`wholeDay`). Shown OPEN and today asked when the page opens (user, 2026-12-20: "without clicking"), tomorrow on a tap; asked again only after 5 min, on opening the block, switching day or the window coming back. A good answer is kept at Vercel's CDN for 2 h (`Vercel-CDN-Cache-Control`, `&d=<date>` in the URL keys it per day; user: leave rarely changes), so a branch's PCs share one call; the page re-reads who is on shift / off NOW on its own clock every minute (`atMinute` in `lib/psc-roster-clock.ts`, client-safe, no request), so a cached copy never shows a stale dot. A newly named sub can take up to 2 h to appear (user, 2026-12-20: "make it longer" than 30 min). D001 and past days have none. Cached reads only (config, leave, `loadDrivers`, `loadClientPsc`), no Cartrack call. Open (shared with /qr). `scripts/psc-roster.test.mts` |
| `GET /api/sales/search-trips` | Searches today's B2B trips by `?ma_kh=` (matches reference_number suffix); returns status 2+4 jobs only |
| `GET /api/sales/trips` | /sales Huỷ tab: the signed-in rep's cancellable trips, from CARTRACK (supervisor, 2026-11-20 — not Labcenter): today's status 2 + 4 by `scheduled_delivery_ts` that pass `isSalesCancellable` (`job-filters.ts`: a reference, NO label — bookings, Lịch cố định, PSC/KQ-VT legs all carry one — no route plan, nothing started) and whose pickup is the rep's client (`master_clients_read` owner). The reason is picked on the trip being cancelled. On tab open only, no poll |
| `GET\|POST /api/psc-delivery` with `sales=1` | /sales KQ/VT tab: the /qr KQ/VT booking in sales mode (needs the sales login). The rep picks the PSC the items are at; the clients offered are the rep's own (`master_clients_read` owner) for whom that PSC is the default drop-off, the PSC taking it over at closing (`servedPscs`), an alternate drop-off in a config rule (`master_rules_read`), or D001 — every client. The reverse of /qr's rule, supervisor 2026-11-20. Search reads Supabase, not the Cartrack directory. Run-log lines name the rep |
| `GET /api/tat/archive` | Manual/backfill archive of route **legs** into Supabase `tat_legs`; `?date=`, `?days=N`, `CRON_SECRET` auth. Idempotent (replaces the day). Routine archiving needs no cron — see footgun 8 |
| `POST /api/traffic-report` | "Báo kẹt xe" (2026-12-10): a driver stuck in traffic taps one button (driver app Chấm Công / Nhận Việc tabs, or `/cham-cong/ket-xe` on its own for a Zalo pin). nv_session only. The server reads the driver's route (`getTimelineRoutes`, for stop ORDER + coordinates) and the Cartrack app's last fix (`getLiveDrivers`) — both free — and `currentLeg` (`lib/traffic-report.ts`) picks the leg: last place reached → next unfinished place. Stored in Supabase `traffic_reports` (one row per driver + day + leg start; a repeat tap updates it, `{to_stop_id}` corrects the destination). A stale/missing fix still records (time + leg are the evidence). NO billed map call: the "picture" is drawn on view — OpenStreetMap (Leaflet) from the stored coordinates and a Google Maps directions URL (no key). Google Static Maps was rejected: billed per image and it cannot show traffic. Shown on Hiệu suất → Theo ngày ("Báo kẹt xe" table with each report's leg verdict via `matchLeg`, 🚦 beside the driver and on the leg) — one small extra read on `/api/tat/daily`. The traffic PICTURE is the driver's own screenshot (user, 2026-12-10), and the flow is TAP FIRST, then GUIDED (user, same day: the app must see their route first and tell them what to do next). The tap records the leg and shows "Lộ trình của bạn" (last place reached → "Đang tới" → up to 3 stops after it, "Sai điểm đến?" picks another) and three numbered steps, the one in hand highlighted: 1. "Mở Google Maps" (`phoneMapsLink`, directions to the next stop, no origin = the phone's location, Google colours it by live traffic), 2. screenshot (Android / iPhone key combos), 3. "Gửi ảnh chụp" — `PUT /api/traffic-report {report_id, files}` (own report, today, ≤3 a send, ≤6 a report, shrunk in the browser) to Cartrack's proof carrier (`uploadToCartrack`, public links) into `photo_urls`. A web page cannot capture another app's screen or read the gallery, so the pick stays. Today's report and whether Maps was opened stay in localStorage, so coming back from Maps lands on step 3. The phone also READS THE COLOURS off each screenshot before sending (`lib/traffic-color.ts`, user 2026-12-11): Google draws the route BLUE when clear, ORANGE slow, RED / dark red jammed, so `scoreJam` gives `{red, orange}` % of the route's pixels (top 12% / bottom 20% skipped, only line-thick shapes counted so pins, food icons and alternative routes' thin outlines drop out; only SATURATED colours count, because Google draws alternative routes and their traffic washed out; fitted to a real iPhone screenshot 2026-12-11, where the chosen route is violet-blue hue ~254 and a short orange stretch read red 0 / orange 7 = Chậm once orange/red patches shorter than ~7% of the width (the pin tip, red text) are dropped; null = no route on screen), stored per photo in `photo_jam` beside `photo_urls`. The driver is told what the picture shows (or asked to retake one with the route), and Theo ngày's "Ảnh cho thấy" column shows Kẹt / Chậm / Thông / Không thấy đường. A hint, not proof; no server or paid API. `scripts/traffic-color.test.mts`. Reports do NOT excuse a leg from TAT. A report COUNTS only once a screenshot is sent (user, 2026-12-14): the tap is still saved first (the page needs the route), but `/api/tat/daily` lists only rows with `photo_urls` and returns the rest as `traffic_unsent` ("N lượt bấm không gửi ảnh"), and the driver card reads "Chưa xong" in red until step 3. `scripts/traffic-report.test.mts` |
| `GET /api/tat/me` | Signed-in driver report through yesterday. Supports a closed date and period rollups. Driver ID comes from `nv_session`. |
| `GET /api/idle/team` | Khoảng cách & Hiệu suất → "Thời gian chết": idle-by-choice minutes ÷ shift hours per driver for `?month=`; `&driver=` adds the day-by-day events. Rules in `lib/idle.ts` (slow ride >15 min past benchmark; scheduled stop late past window END, deadline moves when the job was ready too late; stay >20 min with the next job ready, hubs D004/D007/D009/D015 + 3PL exempt; late first stop from the check-in place, else from the PSC of the driver's weekday config rules covering that hour (view `v_driver_start_psc`, read once per archive); one lunch event 11–14 excused ≤60 min). Computed on read from raw stop facts on `tat_legs` (columns added 2026-11-28). `scripts/idle.test.mts` |
| `GET /api/pay/me` | The signed-in driver's part-time earnings. `?month=YYYY-MM` for the month, `?date=` for one day. Driver id from the `nv_session` cookie only; refuses any account that is not `PT…` |
| `GET /api/pay/team` | Every PT driver's month, for điều phối's "Lương PT" tab. Defaults to LAST month (payroll runs on the 25th). Each driver also carries `holiday_pay` (the Ngày lễ multiplier's extra inside `hour_pay`), `clocked_mins`, `holiday_mins` and `parking_pay` (approved Tiền gửi xe, outside `total_pay`; a DC owner's claim lands on its PT twin), for Lương PT's "So với tháng trước" toggle (2026-12-20): each account's change from the previous month split into Giờ / Km / Ngày lễ / Gửi xe, adding up to the đồng (`lib/pay-compare.ts`); the previous month is one more call of this route, only when the toggle is on, kept for the page's life. `scripts/pay-compare.test.mts` |
| `GET /api/pickup-setup` | Config tab's portal-ETA check: measured **scheduled→arrival** (Supabase view `pickup_eta_stats_30d`; >5 pickups, windowed trips out, and nothing due before 06:00 VN — a 00:00 pickup waits 509 min at the median because no one is on shift — and nothing whose delivery finished on another day) vs the master `pickup_setup`, plus places Labcenter changed behind the master. The proposal is the p80 capped at 2× the median (`targetMins`) — the ETA is a promise, and some clients are bimodal. `POST` applies one admin decision (`approve_eta` / `repush` / `accept_lc`) — Labcenter first with read-back, master second, logged to `pickup_setup_changes`. No Redis, no cache, on demand only. `pickup_eta` rides `archiveDay` off the routes it already fetched (no Cartrack call of its own); one-off history: `GET /api/tat/archive?only=pickup&date=<yesterday>&days=30`. The first panel open adopts every Labcenter place (no seed) and looks up Cartrack ids for the measured ones first |
| `POST /api/driver-shifts` `mode: "day"` | Bảng ca's day editor (tap a PT cell): ONE driver-day = 1–2 shifts, `[]` = off, `null` = back to the weekly shift (`writeShiftDay` → SQL `write_shift_day`, which replaces the day's rows, any slot and source, with `manual` ones; a later weekly shift and the MISA refresh keep them). PT only. Bumps only the shift cache, not the config stamp |
| `POST\|DELETE /api/pay/holidays` (shifts) | Adding a Ngày lễ also turns that day's PT pattern shifts (source `PT` / "CHƯA CÓ CA") into holiday rows — nobody is rostered on a holiday by default; hand-entered days and approved sign-ups (`manual`) stay, FT days are MISA's. Removing it puts the pattern days back (`markPtHoliday` / `restorePtDay`). The sync and "Áp dụng" skip holidays the same way (`expandPtPatterns`'s `holidays`) |
| `POST /api/pay/shifts` | Import payroll's shifts for a period (`{month, rows}`, parsed from the xlsx in the browser) INTO Lịch ca (`driver_shifts`, source `payroll`) via `import_payroll_shifts`; lists accounts it could not match |
| `POST /api/pay/me/correction` | A driver's "cập nhật công" request (nv_session only, PT only): date, giờ vào/ra, reason `forgot_tap` / `system_error` (screenshot required), proof uploaded to Cartrack server-side. Waits for approval |
| `GET/POST /api/pay/corrections` | Supervisor review: the period's requests with the day's evidence (Lịch ca shift, taps, first/last stop); approve / reject (reason required) / create a direct correction (approved at once) |
| `GET\|POST /api/parking-fee` · `/api/pay/parking` | Tiền gửi xe (`lib/parking-fee.ts`). A submission is FINAL and adds to earlier ones: times ≤ visits − times already claimed (pending + approved), checked and saved in one step by SQL `parking_submit`. A place with a recorded price (`master_clients.parking_fee_vnd`) is accepted at once; only a NEW place waits in Lương → "Gửi xe", where approving records its price (`parking_decide`); rejecting or cancelling gives the visits back. Visits = `tat_legs` ride ends plus each day's first stop, plus today from the stored day snapshot (read only, never a rebuild). Nothing in it calls Cartrack. A building is ONE place (`samePlace`, 2026-12-15): client records within 50 m (straight line) of each other (`SAME_PLACE_M`; a hospital holds one per department, BV Truyền máu Huyết học three on one geocode, two named alike) are listed once, under the active record with the highest price, and their visits and earlier claims are pooled onto it — the form used to refuse honest totals split across records. A visit with no completed Cartrack stop (a trip done without a job) is added by an admin on Lương → Gửi xe → "Thêm lượt đến" (2026-12-15): `parking_extra_visits` (driver, place, past day in the period, reason required, admin name), read inside SQL `parking_visits` at noon of its day, so it costs no extra call on the driver's form; the tab lists the period's added visits with a delete. The form's driver and place lists load only when it is opened (`?options=1`). `scripts/parking-fee.test.mts`, `.test.sql` |
| `GET /api/pay/gas` · `POST\|DELETE /api/pay/gas/prices` | Lương → "Phụ cấp xăng" (`lib/gas-allowance.ts`): a month's allowance for every FT (`F - `) and PT (`P - `) account = TAT-leg km ÷ 50 × (avg − 20.150đ); `EXCLUDED_STAFF` (DC100043 Lê Huỳnh Hồng Huệ) never gets it. The avg is PETROLIMEX Vùng 1 Xăng E10 RON 95 Mức 3, weighted by the hours each price held; under 10% above the base nobody is paid. Prices live in Supabase `gas_prices` (one row per time + source). Each GET imports new changes: the TIME from Petrolimex's press-release list (`/ndi/thong-cao-bao-chi.html`, `/2.html`), the FIGURE from giaxanghomnay.com (Petrolimex publishes prices only as pictures; the aggregator once skipped a petrol change, so a release with no figure comes back `missing` and the tab asks for it). A typed price (`manual`) wins over an import; `pvoil` rows are kept for reference and never read — PVOil puts a Cloudflare check in front of everyone, browsers included (2026-11-20). km from RPC `gas_km_by_driver`. `scripts/gas-allowance.test.mts` |
| `GET /api/admin/ride-hail` | Lương → "Xe công nghệ": one month (`?month=YYYY-MM`) of `ride_hail_trips` by admin × provider plus the trip list (`rideHailReport` in `lib/ride-hail.ts`). A send never completed is listed, not counted; a waybill used on another job in any month is flagged. Only sends from Điều chỉnh job — the branch /qr "Gửi mẫu qua Grab" records no amount. `POST`/`PATCH` on the same path send a trip / correct its amount. `scripts/ride-hail.test.mts` |
| `GET\|POST /api/pharmacy/drugs` · `POST /api/pharmacy/link` · `GET /api/pharmacy/dav` · `POST /api/pharmacy/kiotviet` · `/api/pharmacy/vendors` · `/api/pharmacy/imports` | /pharmacy is ONE screen with NO LOGIN (user, 2026-12-10, chosen knowing anyone with the link can read and change it and create products in KiotViet; page and `/api/pharmacy/*` are both open, listed in `OPEN` in `scripts/admin-gate.test.mts`; it was behind the dashboard sign-in until then), in THREE TABS named for the job (2026-12-09, information-scent review; the one-drug tab "Tính giá · tạo 1 thuốc" was REMOVED 2026-12-10 by the user — a batch of one row does the same, price included, and the paragraphs below about the one-drug form describe history; `#mot` / `#add-drug` now land on `#nhap`; the open tab is the address hash, `#nhap` / `#gan` / `#danh-muc`; panels are hidden, never unmounted, so a running KiotViet batch or DAV refresh survives a tab switch): "Nhập thuốc mới" (the batch table), "Tính giá · tạo 1 thuốc" (the one-drug form as three blocks: which drug, price + KiotViet, save to our catalogue — each usable alone). Scent comes from ICONS on tabs, blocks, column groups and row states, with the why on hover (`Hint`), not paragraphs (user, 2026-12-09: "too much helper text"). Kê đơn is ticked by default, batch and one-drug form alike (user, 2026-12-09), "Cần gắn thuốc" (names / SKUs on no drug) and "Danh mục". The drug lists and the add-drug form, whose price block IS the selling-price calculator (`PriceCalc` in `pharmacy-price-calc.tsx`: no API, no DB). ONE price in — the buying price of one BOX, VAT included, as the vendor quotes it, ÷ the units per box (`boxOptions` / `unitsPerBox` in `pharmacy-drugs.ts`: counts multiplied, "Hộp 3 vỉ x 10 viên" → 30, ml/g are sizes not counts; DAV's shorthand "Hộp 3 vỉ, 10 vỉ x 10 viên" → 30 or 100; sizes are split on ";" "," "." line breaks "hoặc" "và" (never a decimal comma), a bare number or a shorthand borrows the next size's units, a kit counts its main pack, only sizes in the first size's unit are offered; checked on the WHOLE registry 2026-12-09 (20,184 texts, 55,016 drugs): 67% one size, 32% several, 0.2% none (bulk raw material); when DAV lists SEVERAL boxes none is guessed: "Quy cách" becomes a pick list of them (`packOptions`, `PackField`; shorthand expanded, "Khác…" types one, ↺ picks again; DAV's full text kept as `pack_all`), the picked box is the Quy cách sent to KiotViet and the ERP file, and the row/form waits amber ("chọn hộp ở quy cách") until one is picked; "Số đv / hộp" then SHOWS the size read from it and stays editable (one choice, asked once — design review 2026-12-09); a Quy cách already pasted for the same SĐK survives the DAV pick; user 2026-12-09) — and ONE result, the price the patient pays for one selling unit (supervisor 2026-12-08: no VAT switch, no rate, no ledger; the markup applies to the VAT-inclusive price, so the rate cannot change it). A "DAV declared" price on the drug caps it quietly. The Nghị định 163 tier table is a hover card on the price, not a section (`TierCard`; since the one-drug form went, it sits on every "Giá bán 1 đv" in the batch table and in past batches, with that price's own sum, plus an ⓘ on the column header — user 2026-12-14: the rule had vanished with the form). /pharmacy/gia redirects to the form. The calculator was public until then; it now needs the sign-in. Drug list: add a drug to `pharmacy_drugs` and point the prescribed names still in `review` and the active KiotViet SKUs with no drug at one. A duplicate is judged on ingredient + strength + form after normalising, not on `drug_key` (the seed's key format is not in the repo). Links write only undecided rows (409 otherwise). `dav` looks a product up by name or số đăng ký in the DAV registry through the JSON endpoint DAV's own public lookup page calls: free and keyless, but unpublished, so on a click only and the page works without it. The form's "Tên thuốc" (stored as `proposed_product`) and "Đơn vị tính" boxes are typed or filled by a DAV pick (unit guessed from the packaging) or an unmapped SKU, so a drug not in DAV can still be created. "Tên thuốc" is a dropdown over OUR copy of the DAV registry (`pharmacy_dav_registry`, migration `supabase/pharmacy/migrations/20261208120000_pharmacy_dav_registry.sql`, run by hand; `GET /api/pharmacy/dav-registry?q=`, every word ILIKE on a folded `search` column, 20 rows). The copy is taken only by the "Cập nhật DAV" button (user, 2026-12-08: store once, refresh by hand): the BROWSER loops `POST /api/pharmacy/dav-registry/refresh?skip=&at=`, one DAV page of 500 per call with a 1.5 s pause, upsert by số đăng ký, nothing deleted. No cron, no Action. A page is tried 3 times (3 s, 8 s waits); one still failing is skipped and remembered, three in a row stop the run (DAV down). An unfinished run is SHARED (2026-12-14: key `dav-refresh`, last run wins), so it can be carried on from any computer, and the button becomes "Chép tiếp". Shared /pharmacy state = `pharmacy_shared_state` (key → value + revision; migration `supabase/pharmacy/migrations/20261214100000_pharmacy_shared_state.sql`, run by hand, seeds one row per key in `SHARED_KEYS`), `GET|PUT /api/pharmacy/shared?key=`, client hook `useSharedState` (`lib/use-shared-state.ts`: read on open + window return, NO polling, saved 1.2 s after a change by revision, merged on 409 — `mergeRestockDraft` per drug / box / product; before the migration the old localStorage copy + "chỉ lưu trên máy này"; each browser's old copy joined in once). Only the "Gợi ý theo đơn kê" switch stays per browser. `scripts/pharmacy-shared.test.mts`: failed pages first, then on from where it stopped (user, 2026-12-09). The live DAV lookup stays as a folded fallback. DAV result lines show Hoạt chất chính (`active`, DAV `hoatChatChinh` raw, migration 20261209090000) in bold green and Hàm lượng in bold blue (user, 2026-12-09). ABOVE the one-drug form, "Nhập nhiều thuốc" (`pharmacy-import.tsx`, `lib/pharmacy-import.ts`): a table typed or pasted from Excel (tab/newline, fills right and down from the cell, columns in table order), SHARED by everyone since 2026-12-14 (user: rows typed on one computer never showed on another): one copy in `pharmacy_import_draft` (migration `supabase/pharmacy/migrations/20261214090000_pharmacy_import_draft.sql`, run by hand; until then the old per-browser localStorage copy and an amber "Chỉ lưu trên máy này"), `GET|PUT /api/pharmacy/import-draft`, saved 1.2 s after typing stops, PUT only if `revision` is unchanged (one conditional PATCH), else 409 with the current copy and the browser merges row by row by `_id` (`mergeDraft` in `lib/pharmacy-import-draft.ts`: one side changed → that side, both → the one typing) and saves again; read on open and when the window comes back, NO polling; a browser's old local table is joined in once (`adoptLocal`). `scripts/pharmacy-import-draft.test.mts`. Picking a DIFFERENT DAV drug in a row clears that row first, so nothing typed for the old drug rides along (`pickIntoRow`, user 2026-12-09); the same số đăng ký again keeps it. Rows sit in VENDOR GROUPS (user, 2026-12-10): each group's header row is the one place its vendor (`pharmacy_vendors`, `/api/pharmacy/vendors`) is picked or given its missing code; the picker is a SEARCHABLE list (`VendorPicker`: name or code, accents folded, portalled; it replaced a native `<select>` the user could not search, 2026-12-16); no "+ Mới" button beside it (user, 2026-12-10), but the picker's last option "+ Thêm nhà cung cấp mới…" adds one (name + code, `POST {name, code?}`) and puts it on the group; vendors are also ADDED and DELETED (`DELETE ?id=`, two clicks, refused only when a saved batch used it or it holds documents — coded or not) on the "Nhà cung cấp" tab. Every add / edit / delete there fires `VENDORS_CHANGED` on window and the batch table reloads its vendor list (the tab is never unmounted, so it used to keep offering a deleted vendor, 2026-12-11). A row moves to another group by dragging its grip (or the grip's menu); a row's `vendor_id` IS its group, so the ERP file is unchanged. No vendor column, no vendor in a paste (a paste fills down its own group). The table has ONE header row, kept on one line (`whitespace-nowrap`); each column group's icon sits on its first column. A vendor without a code blocks its rows. Submit = every row through `POST /api/pharmacy/kiotviet` one at a time with a 1 s pause (409 same name = keep KiotViet's code), then `POST /api/pharmacy/imports`, which rebuilds the ERP CSV on the server from the stored vendors, saves it in `pharmacy_import_batches` and returns it for download as "ERP Pharmacy Import DD.MM.YY.csv" (layout = Finance's "Create inventory item" sample; fixed columns in `ERP_FIXED`; rows carry the BOX price + `per_box` (blank = read from Quy cách); purchase price of one unit before VAT = box ÷ units per box ÷ (1 + VAT), VAT per row, default 5%; a draft from before 2026-12-09 holding a unit `cost` reads as a box of 1, `normalizeRow`). Past batches are listed under the table as "Đã gửi trước đây" (always shown, not collapsed, user 2026-12-14): a click on one opens the drugs it held, as sent (`GET ?id=` returns its `rows` beside the file, read on that click only), and "Tải file ERP" downloads its file again. Every created row also lands in Danh mục (user, 2026-12-09; `lib/pharmacy-catalog.ts`, `catalog` on `POST /api/pharmacy/kiotviet`, also on a 409): the drug is found by ingredient + strength + form or added, the SKU row is written with its drug (the morning sync never overwrites `drug_id`), and prescribed names still in `review` whose name is the product's or whose ingredient AND strength match are mapped — so none of it comes back in "Cần gắn thuốc". A miss there never fails the row. In the table, "#" + Tên thuốc stay in view while it scrolls (sticky cells with a z-index, so the DAV suggestion list is portalled to <body> — inside the cell it was painted under the rows below), each row's state is an icon beside its number, and the first row holding the submit back is named beside the button. The batch table is computer-only (user). "Hoạt chất, hàm lượng" wraps to show in full, and the box price shows thousand separators (user, 2026-12-10). Column "Tên kê đơn" (`RxPicker`) ticks which prescribed names still in `review` the product answers (`lib/pharmacy-rx-match.ts`: exact name or ingredient + strength pre-ticked on a DAV pick, same ingredient / same first word listed next); a row that sends `rx_names` links exactly those, none guessed. In "Cần gắn thuốc", a prescribed name's "Nhập thuốc mới" adds a batch row with the name already ticked, and an unlinked KiotViet product's "Thêm vào danh mục" adds its drug from KiotViet's hoạt chất + hàm lượng (or links the one already there). Adding a drug to Danh mục WITHOUT a KiotViet product (policy, reference price, note) is no longer on the page. `scripts/pharmacy-import.test.mts` rebuilds Finance's sample row byte for byte. TPCN / TBYT (user, 2026-12-19: items sold in the pharmacy that Nghị định 163 does not cover): the old "Kê đơn" tick is now the "Loại" column (`KindSelect`: Thuốc · kê đơn / Thuốc · không kê đơn / TPCN / TBYT; row `kind`, paste position unchanged, "x" still = kê đơn, "TPCN"/"TBYT" or the words set the kind, `kindOf`). A TPCN / TBYT row has a plain name box (no DAV pick), no Tên kê đơn, hoạt chất optional, and a TYPED "Giá bán 1 đv" (`sell_price`, pasted as the last column; red when under the buying price; no tier card). `POST /api/pharmacy/kiotviet {kind}` creates it as GOODS (`IsMedicineProduct: false`, no drug block, no kê đơn, the số công bố / lưu hành + quy cách + hãng in Description) in KiotViet's product group picked by name from `GET api-man1…/api/categories` (`listCategories` → `pickCategory`: TPCN → "Thực phẩm chức năng" / "TPCN" / … / "Thuốc bổ", TBYT → "Thiết bị y tế" / "TBYT" / "Dụng cụ y tế" / "Vật tư y tế"; none → refused with how to make one), and never adds it to Danh mục. The ERP file takes it like any row (display name = the name alone when no ingredient). The add form's "Điền vào KiotViet" lists each KiotViet field (mã, tên, đơn vị, giá bán, SĐK, hoạt chất, hàm lượng, dạng, quy cách, hãng, nước) ready to copy, and "Tạo trong KiotViet" (two clicks: button, then "Tạo thật") creates the product through KiotViet's own form call, `POST api-man1…/api/products/addmany` multipart (`lib/kiotviet-drug.ts`, layout captured from the browser 2026-12-08; internal and undocumented). The drug block is sent the way KiotViet's EDIT form saves a drug not linked to its national catalogue (captured 2026-12-15): `IsMedicineProduct: true`, the SĐK in `RegistrationNo` ONLY, `PackagingSize`, route "Uống" (`GlobalRoaId` 13) for swallowed dosage forms (`oralRoute`). Putting the SĐK in `MedicineCode` / `DrugCode` as a catalogue pick does made KiotViet drop the whole block (batch 1, 14/12: no SĐK, hoạt chất, hàm lượng); after the call the route checks the live list and returns `warning` when the SĐK did not land, and the batch shows it. A free drug has no kê đơn field in KiotViet's form. The route reads KiotViet's LIVE product list first: same name → 409 with its code; a code taken since the morning sync → next free number; after the call the product must be in the list or it reports a failure. `scripts/kiotviet-drug.test.mts`. DAV details land in `proposed_product` + `note`, no schema change. `scripts/pharmacy-drugs.test.mts` |
| `GET\|PATCH /api/pharmacy/restock` · `POST\|PATCH /api/pharmacy/orders` · `GET /api/pharmacy/orders/file?date=` | /pharmacy first tab "Đặt hàng" (#dat-hang, the default; "Thuốc mới" #nhap is its own tab after it, user 2026-12-11). View `pharmacy_restock` (migration `supabase/pharmacy/migrations/20261211090000_pharmacy_restock.sql`, run by hand; the tab says how until then) = per drug: KiotViet stock (morning sync), the last 8 weeks of prescription lines ENDING on the last synced day (fewer only while history is shorter), rate = quantity ÷ weeks really covered, what is coming (open orders, plus ones received since this morning's count; a line marked "Hết hàng" is not coming). Rule in `lib/pharmacy-restock.ts`: stock + coming under 2 weeks → order up to 4 weeks, whole boxes (box size = the box picked for that product in "Thuốc mới" (its import batch row, latest batch wins, `packsFromBatches` off the batch read the route already makes; user 2026-12-15), else KiotViet's packaging when it names exactly ONE size; several sizes, a bare "Hộp" or none → the row's "Quy cách" column asks a person to pick or type the units per box (`PackCell`, stored per drug in the shared draft `pack`, `withPack`) and the line stays off the order until then, user 2026-12-15 — the 15/12 sheet printed "Hộp 03 vỉ x 10 viên; Hộp 10 vỉ x 10 viên" and counted 9 hộp as 9 viên; a product KiotViet counts in Hộp gets no guess, units = boxes); prescribed in <3 of the 8 weeks → no suggestion. Grouped by the drug's usual vendor (`pharmacy_drugs.vendor_id`, picked on the row; seeded from Procurement's "Order thuoc final - request.xlsx" for 220 codes; else guessed from import batches). "Tạo phiếu đặt hàng" = one order per vendor + that day's sheet in Procurement's own columns, every one computed (their hand-typed sheet had 5/155 unit totals wrong, auto-filled dates); NO price on the sheet or the screen (user 2026-12-15: vendors' offers vary), Quy cách printed as "Hộp/30 viên". PO number typed back per vendor order; Đã nhận / Huỷ per order, Hết hàng per line. "Đơn đã đặt trước đây" (user, 2026-12-14; replaced "Đã nhận 14 ngày qua") lists every CLOSED order, received or cancelled, any age, by order day with its Excel sheet: `GET /api/pharmacy/orders` (≤200, lines included, `ORDER_SELECT` shared with the restock route), read only when the section is opened. The DRAFT starts empty (user, 2026-12-11): "Thêm thuốc cần đặt" puts any drug with a KiotViet product on it (any policy; a drug with several products picks one per line, `withSku`; an active KiotViet product on NO drug is listed too and is linked to Danh mục when picked — `POST /api/pharmacy/restock {kiotviet_id}` through `catalogNewSku`, user 2026-12-14 "Barudon not searchable"), and suggestions join only with the "Gợi ý theo đơn kê" switch (off by default, remembered per browser; the DRAFT itself is SHARED by everyone since 2026-12-14, user "share everything": key `restock-draft` in `pharmacy_shared_state`, see the DAV row). "Sắp hết hàng" (user, 2026-12-11; `stockWarnings`) sits above the draft whatever the switch: shelf drugs out now (0 in this morning's count) or under 2 weeks of prescriptions with what is coming, each with "Thêm vào phiếu"; a product KiotViet counts in Hộp warns only when out. On screen only, no Zalo. The migration also adds the 11.12.2026 sheet's one line (BARUD-001, 10 hộp × 20 gói, Pharma Sài Gòn V001187, no PO) as an open order, once. On tab open only, no schedule. `scripts/pharmacy-restock.test.mts` |
| `GET /api/pharmacy/revenue-report` | /pharmacy → "Doanh thu" (`#doanh-thu`, 2026-12-10): `?from=&to=` (VN days, ≤31) → Labcenter's pharmacist cash report (`/spc-pos/api/pharmacy/report?export_option=0`, a CSV, one line per paid order) rebuilt as Finance's "BẢNG KÊ DOANH THU NHÀ THUỐC" xlsx (`lib/pharmacy-revenue.ts`, exceljs: one sheet per day, T11.26 layout). Columns are read by NAME; a missing one fails loudly; an amount the layout has no column for (DIAGSPECIAL10, refund, credit) goes into the line's NOTE. The ONE /api/pharmacy route behind a sign-in (patient names + amounts): its own `pharmacy_session` cookie from `/api/pharmacy/login`, Labcenter role `pharmacist` or `delivery-admin` (user 2026-12-11: pharmacists use it), or a dashboard sign-in; checked in the route, not `src/proxy.ts`, so a pharmacist never gets the dashboard (`lib/pharmacy-session.ts`). Login: `pharmacistFetch` = receptionist → `LABCENTER_PHARMACIST_EMAIL/_PASSWORD` → pasted `LABCENTER_PHARMACIST_TOKEN`. One Labcenter call per click, nothing stored. Below it, "QR nộp tiền mặt trong ngày" (2026-12-16): `&summary=1` returns each day's column totals as JSON (`dayTotals`) and the browser draws a DYNAMIC VietQR (`lib/vietqr.ts`: NAPAS EMVCo TLV + CRC-16/CCITT-FALSE, built locally, no bank API or third party; `qrcode.react`) for that day's TIỀN MẶT total to `PHARMACY_ACCOUNT` (Vietcombank 1036920804, read from a blurry photo of the payment stand: a scan test must confirm it), note `Cash Pharma Ngay ddmmyyyy` (25 ASCII chars, `cashDepositNote`); the amount is editable. `scripts/pharmacy-revenue.test.mts`, `scripts/vietqr.test.mts` |
| `/api/pharmacy/vendor-docs` · `GET /api/pharmacy/vendor-docs/file?id=` | /pharmacy tab "Nhà cung cấp" (`#ncc`, `pharmacy-vendors.tsx`, user 2026-12-10): every vendor with its NCC code and Zalo group (`pharmacy_vendors.zalo_group`, a link or a name; `PATCH /api/pharmacy/vendors {id, code?, zalo_group?}`, saved on Enter / leaving the cell) and the documents Procurement asks of it, laid out like their checklist (`DOC_GROUPS` in `lib/pharmacy-vendor-docs.ts`: product group → document group → document, 5 required slots; keys are stored, never rename one). A slot holds several files, and ONE file can cover several slots (user, 2026-12-10: vendors send one merged PDF): `doc_type` is a comma-separated list of slot keys (`slotsOf` / `joinSlots`; `path` stays unique, so no second row), set by `PATCH {id, slots}` from a slot's "Dùng tệp đã có…" picker; a shared file's bin takes it off that slot only, and the object is deleted only with its last slot. A file opens in an on-page viewer (`DocViewer`: the browser's own PDF viewer in an iframe, or the picture; Tải về / Tab mới). FILES NEVER PASS THROUGH VERCEL: `POST` signs a one-time upload link into the PHARMACY project's private Storage bucket `pharmacy-vendor-docs` (`pharmacyStorage` in `supabase-rest.ts`), the browser PUTs the file there, then `PUT` records it in `pharmacy_vendor_docs` only once Storage lists the object; `/file?id=` redirects to a 2-minute signed link. PDF/JPG/PNG, 10 MB a file (the bucket's own limit). Free plan = 1 GB of files, 5 GB egress a month. Migration `supabase/pharmacy/migrations/20261210090000_pharmacy_vendor_docs.sql`, run by hand; before it the tab says documents cannot be read and the rest still works. A vendor with documents cannot be deleted. `scripts/pharmacy-vendor-docs.test.mts` |
| `GET\|POST\|DELETE /api/pay/holidays` | Lương → "Ngày lễ": the holiday list (`pay_holidays`: date, name, multiplier ×3 by default), MISA's own holiday marks on Lịch ca not yet listed (one click adds), and `?date=` that day's record — every driver who tapped or drove, PT with Lương PT's own hours (`paidDay`, ×3 applied), FT as first → last activity for HR to match against MISA overtime (FT pay stays in MISA). CSV download in the browser. `PATCH {id, action}` approves / rejects a driver's sign-up (`holiday_signups`); approving writes its hours into Lịch ca as that day's `manual` shift (`writeShiftDay`) — Lịch ca first, then the status. `PUT {date, shifts}` sets the shifts a holiday OFFERS (`pay_holidays.shifts`: `[{name, start, end}]`, usually ONE PER SITE — "Q1" 07:00–15:00, "D003" 07:00–12:00 — overlapping freely; half-hour times, ≤200, a shift is name + hours (`shiftKey`), `checkHolidayShifts`). Each shift shows how many drivers signed up for it. `loadHolidays` and both sign-up reads use `select=*` so they never depend on the new columns existing. On tab open only |
| `GET\|POST\|DELETE /api/pay/me/holiday` | Thu Nhập → "Đăng ký làm ngày lễ" (nv_session only; a DC login signs up on the person's PT account via `payAccountFor`, FT holiday work stays MISA overtime): upcoming holidays (60 days) + the driver's sign-ups; POST `{date, windows: 1–2 shifts, note}` replaces a pending one, refused once approved. A holiday that offers shifts takes `{date, shifts: [shiftKey]}` instead (`windowsFromShifts`): OVERLAPPING picks are refused — nobody covers two sites at once — back-to-back ones join, at most 2 stretches; the picked shifts are copied onto `holiday_signups.shifts` (so a later edit of the list never relabels a sign-up) and their hours onto `windows`, which is all approval reads. Sign-ups with typed hours keep `shifts` []; DELETE withdraws a pending one. The sign-up read runs only when a holiday is coming up |
| `GET\|POST /api/ft-plan` | Master Setup → "Lịch ca năm" (`lib/ft-plan.ts` rules, `ft-plan-store.ts` IO): the full-time drivers' PLANNED weekly shift, effective-dated (`ft_shift_plans`, written only through SQL `ft_plan_write`, checked by id + revision). It is what we send MISA — "Tải file MISA" builds a month's "Bảng phân ca tổng hợp" in the browser, holidays (Ngày lễ) blank — and it NEVER writes Lịch ca: MISA stays the truth, and it lives apart from `driver_shift_patterns` because the sync expands every active row of that table. Grouped by identical week; Đổi ca / Giao ca / Ngừng each take a date. After every MISA sync (morning and manual) `saveMisaCheck` compares it with MISA's stored shifts over the sync's two pay periods into `ft_plan_check`; `/api/morning-issues` returns it as `shift_check` and the dashboard shows "Lệch ca MISA". Holidays and leave are never differences. Config → "Thay tài xế" FT→FT offers to hand the week over (`ShiftHandoffPrompt`). A driver with no MISA staff code yet (new hire, Cartrack "DCBU") is planned under `driver:<uuid>`: left out of the MISA file and push (named as "Không gửi"; it made MISA refuse the whole month, Y Quý → Nguyễn Quý Bình 2026-12-14), reported as `no_code`, and re-keyed onto the real code once the master sync reads one (`rekeyPlans`, one PATCH only then). The code is also DETECTED (user, 2026-12-15): after every MISA sync and on "Kiểm tra lại", `linkMisaCodes` gives an active FT driver with no code the DC code of the one MISA person with the same name (accents folded) whom no driver holds, written to `master_drivers.roster.employee_code` only while empty and logged as "Gán mã MISA Log" (`matchMisaCodes`, pure; namesakes are listed, never guessed). No MISA call: it reads the `driver_shifts` rows the check already loads. An ended plan (Giao ca / Ngừng) of a still-active driver goes to MISA as a blank row for 7 months after the end was recorded (`clearedCodes`), so a re-push clears the shifts we sent before; the check reports MISA shifts after the end as `extra`. The screen has a driver search, and the editor opens under the row clicked. Every edit (Đổi ca / Giao ca / Ngừng / Thêm) can be written to MISA on save ("Ghi luôn vào MISA" + the MISA code; blank = plan only, user 2026-12-15: "Giao ca should clear the one that was replaced"): `/api/ft-plan/misa` `{only, from_date}` sends JUST those people, from the effective date (never before today, the running month included) through the last month ever pushed (`Đẩy ca MISA Log`), so the replaced driver's shifts are cleared and nobody else's days are touched. "Ghi lên MISA" on one person of the Lệch ca list may also start on a PAST day (`past: true`), but never before the pay period payroll can still touch (`openRange`: the previous period until the 25th; user 2026-12-16, Y Quý's 14/12 shift had been wiped by hand). A cell is a MISA shift code ("06001500"); its lunch break belongs to that MISA shift, so hours must match a shift already defined in MISA. Seeded from MISA 12/2026. `scripts/ft-plan.test.mts` |
| `POST /api/ft-plan/misa` | Lịch ca năm → "Kiểm tra đẩy lên MISA" / "Đẩy lên MISA": a run of months ("Từ tháng … đến …", `{month, to}`, ≤6, one MISA code for the whole run, months sent one after another in order; the first not imported stops the rest, a run past 170 s leaves the rest for "Đẩy tiếp", `skip_conflicts` covers the FIRST month of the call only; answers `{months: [...]}`) of the plan, each month through MISA's OWN "Bảng phân ca tổng hợp" import (`importShiftFile` in `misa.mjs`: `BaseImport/load-info` multipart upload → `mapping` → `validate` → `POST BaseImport`, captured from MISA's screen 2026-12-09). `{month}` = MISA checks the file, nothing written; `{month, apply: true, code}` = the MISA authenticator code (same gate and lock as approving overtime), a `master_action_logs` "Đẩy ca MISA Log" line BEFORE the import, the import sent once, then the month read back and compared with the plan. A BLANK cell CLEARS that day in MISA (`IsNotUpdateEmptyValue: false`, supervisor 2026-12-09: MISA must match the plan), so only months that have not started are accepted. The import itself can answer 200 with `Success: false` and a `ValidateInfo` list (`IMPORT_EXISTING_OVERLAP`, `IMPORT_MIN_REST_HOURS`, `OVER_RANGE_STANDARD`, `IMPORT_SELF_OVERLAP`): nothing is written then. They come back as `conflicts` (`importConflicts`) and the panel lists them; "Vẫn đẩy, bỏ qua cảnh báo" (new code) re-sends with `SkipConflictCheck: true`, as MISA's own "Tiếp tục" does (`proceedImportAfterConflict` in MISA's TimeWorking page, read 2026-12-09) — never for a code MISA blocks on. MISA's answer is logged beside what was sent (a second "Đẩy ca MISA Log" line with `result`). The file layout is fixed (header row 5, code in B, dates from G — `misaWorkbook`, pinned in `scripts/ft-plan.test.mts`). `misa-fetcher/scripts/shift-import.test.mjs` |
| `GET /api/pay/gas/legs` | The export's "Trip Details" sheet, ≤7 days a call (`?from=&to=`): a month of legs is a 7–8 MB file and a Vercel response stops at 4.5 MB, so the browser fetches 5-day pieces and builds the workbook itself (`lib/gas-allowance-xlsx.ts`, September 2026's layout; no fonts/fills — the `xlsx` package cannot write them) |

### Shared Libraries

| Module | Exports |
|---|---|
| `src/lib/cartrack.ts` | `BASE_URL`, `JSONRPC_URL`, `getHeaders`, all Cartrack REST/JSONRPC wrappers |
| `src/lib/labcenter.ts` | `getAdminToken` / `getReceptionistToken` (cached JWT logins — admin for `spc-delivery`, receptionist for `spc-pos`), `listLocationsByClientCode`, `getCartrackCustomerId`, `updateLocationPhone`, `updateLocationAddress` |
| `src/lib/distance.ts` | `haversineKm`, `goongDistanceKm` (1→1), `goongMatrix` (1→N batch), `goongMatrixMultiOrigin` (N→1, one request — undocumented-but-verified Goong behavior, shape-checked with null-fill fallback); `roadMatrixOneToMany`/`roadMatrixManyToOne` walk the **provider chain: VietMap → Goong → second Goong account** (footgun 12) |
| `src/lib/distance-cache.ts` | `roadDistancesToPoint` and `roadDistancesFromPoint` resolve directional pairs through self, Redis, Supabase and provider calls. Preserve truncated coordinate keys and exact stored coordinates. See [data ownership](docs/handbook/architecture.md#data-ownership). |
| `src/lib/job-filters.ts` | `JOB_STATUS`, `STOP_STATUS` maps; `isActiveStop`, `isCompletedOrRejectedStop`, `isStopStarted` |
| `src/lib/smart-rank.ts` | `RefStop`, `RefLabel`, `selectReferenceStop`, `computeStopStats`, `rankingComparator`; anchor honesty: `isUnreachedAnchor`, `liveGpsRef`, `lastRealPositionRef` (see footgun 9); load cap: `openTasks` / `withoutFullDrivers` — a driver with `MAX_OPEN_TASKS` (3) open jobs (samples on board plus jobs assigned and not yet collected; NOT a pickup whose window opens >60 min from now, nor an untouched Cartrack plan slot) is left out of smart ranking, the preview and the re-check's winners, unless that leaves nobody (then the best of them still wins) |
| `src/lib/time.ts` | `vnDate`, `vnTimestamp`, `vnHoursMinutes`, `vnMinutesSinceMidnight`, `vnDayWindow`, `parseVnTimestamp` |
| `src/lib/tat.ts` | Driver TAT: `legsForRoute` / `buildDayLegs` cut a day into **legs** (rides between consecutive stops, in the order actually worked), `MINS_PER_KM`, `targetMinsFor`, `summarize`. See `docs/driver-tat.md` |
| `src/lib/pay.ts` | Part-time pay: `RATE_PER_HOUR_VND`/`RATE_PER_KM_VND`, `buildDayPay` (routes → paid jobs + chấm-công punches), `workedMinutes` (payroll's hours rule on the imported shift — see footgun 11), `hourPayFor`/`kmPayFor`. See `docs/handbook/driver-pay.md` |
| `src/lib/tat-archive.ts` | `archiveDay` — fetch, price and **replace** one day in Supabase `tat_legs`, and (in the same pass, off the same routes) `pay_jobs` + `pay_punches` |
| `src/lib/smart-recheck.ts` | Re-ranks the engine's OWN smart picks (recorded in `smart:recheck:<env>:<date>`; Cartrack can't say who assigned) whose pickup hasn't started, every cycle after 10 min with the driver; moves when the same ranking's winner arrives 5+ min sooner. Holder is measured with the job OFF their route, or they're anchored on its own pickup. `scripts/smart-recheck.test.mts` |
| `src/lib/return-autocomplete.ts` | `completeArrivedReturns` — an open return ("… (về)") whose driver's live fix sits within 200 m of its drop-off PSC on two cycles ≥90 s apart is force-completed (driver forgot to tap). Reads the cycle's s4 + its live driver list (`getLiveDriversRecent`, one RPC only if smart ranking did not run); Redis only for a driver inside the circle. Never a return carrying KQ/VT, or with ends <0.5 km apart. Runs beside return creation; cleanup is handed s4 without the jobs it completed. `scripts/return-autocomplete.test.mts` |
| `src/lib/sendout-split.ts` | A sendout run via a hub (user, 2026-12-11): `D001 → SENDOUT17 Pháp Y` is parked on the queue driver, leg 1 `D001 → D010` is made at once, leg 2 `D010 → Pháp Y` once leg 1 is done, and the original is completed once leg 2 is. Legs carry `SENDOUT_LEG_LABEL` and end their reference with `_<original job id>`; state is read off the cycle's own lists (no Redis read, no Cartrack read), one Redis SET NX per leg made. Each leg goes to the config's driver for that pickup → drop-off (leg 1 falls back to D010's runner), else unassigned for the cycle. A route is one line in `SPLIT_ROUTES`. `scripts/sendout-split.test.mts` |
| `src/lib/pharmacy-decree163.ts` | /pharmacy: a registration number (SĐK / GPLH / ĐKSP) → `normalizeRegNo` (one spelling: "vd 12345/20" → VD-12345-20, grouped 12 digits joined, DKSP → ĐKSP) → `classifyRegNo` = DRUG (12-digit: country GS1 prefix, group, digit 5 OTC/ETC, digit 6 special control; legacy VD/VN/VS/GC/QLĐB/QLSP/QLVX/TCT/VCT, V…-H12-YY) / SUPPLEMENT (ĐKSP, ATTP-XNCB, number/company/year) / MEDICAL_DEVICE (PCBA, PCBB, PCBPL, ĐKLH) / COSMETIC (CBMP) / UNKNOWN. `checkSale` = Nghị định 163 rules only for DRUG, by facility (`DIAG_FACILITY` = HOSPITAL_RETAIL: the markup cap, which is `MARKUP_TIERS`/`maxRetailPrice` in `pharmacy-pricing.ts` — the hover card's table, top tier 2%, NOT 2.5%; PRIVATE_RETAIL: price tag + declared price; WHOLESALE: declared ceiling, >30% over tender average flagged) + online eligibility (OTC and not controlled; a legacy number needs the OTC list). `verificationLinks` = the portal to open, nothing fetched (no scraper: no API, captchas, cost). Recorded checks: `pharmacy_reg_checks` + view `pharmacy_reg_status` (licence status falls back to the DAV registry copy's `expired`), migration `supabase/pharmacy/migrations/20261214110000_pharmacy_reg_checks.sql`, run by hand; no reader yet. The batch table shows the class under each SĐK (`RegBadge`) and sends the normalised number to KiotViet. `lib/duocquocgia.ts` = interface only, sends nothing. `scripts/pharmacy-decree163.test.mts`. Danh mục → "Kiểm tra SĐK" (`RegAudit`, `GET /api/pharmacy/reg-audit`, 2026-12-15): on click only, ONE `listProducts` read (its `regNo` = KiotViet's RegistrationNo / MedicineCode / DrugCode) + one or two reads of `pharmacy_reg_status` (falls back to `pharmacy_dav_registry` if the view is missing) → each active product flagged Hết hiệu lực / Không có trên DAV / SĐK sai mẫu / Tên khác DAV / Chưa có SĐK / Đạt (`auditProducts` in `lib/pharmacy-reg-audit.ts`, `scripts/pharmacy-reg-audit.test.mts`). A field with several numbers is split (`regNoCandidates`; the one DAV holds as valid is judged), Ð (U+00D0) reads as Đ, a TCCS standard is named as such, and a short form is not a different name (7+ letters alike from the start). Every flagged drug gets up to 2 still-valid DAV numbers of the same name + strengths, no variant word (`pickSuggestions`: an old or expired number usually means the drug was registered again), from ≤1,000-row reads of the DAV copy by name, 5 names a read, flagged products only (2026-12-15). Nothing stored or scheduled. RENEWALS + OTC (user, 2026-12-16; migration `supabase/pharmacy/migrations/20261216090000_pharmacy_dav_renewal_otc.sql`, run by hand, then "Cập nhật DAV" once): DAV's registry carries `isDuocPhep` = its "Được tiếp tục sử dụng GĐKLH" tick (past its date, renewal filed, still sellable under Luật Dược 44/2024 Điều 56 khoản 8 điểm c; DAV labels it "Hiệu lực"), `maSoHoSoGiaHan`, `ngayTiepNhanHSGiaHan`, `isDaRutSoDangKy`; the copy stores them (`continued`, `renewal_no`, `renewal_received`, `withdrawn`), `pharmacy_reg_status` counts a renewal as HIEU_LUC (`renewing`), and the audit shows it as "Đang gia hạn" instead of Hết hiệu lực (Cegaric 80, VD-35087-21, had been flagged by mistake). The registry has NO kê đơn field: after a complete copy the button also reads DAV's "Danh mục thuốc không kê đơn" (same endpoint, `SoDangKyThuoc: {thongTinThuocCoBan_LoaiThuocId: 1}`, ~5,200 rows, `?list=otc`) and marks `otc`; a DAV pick in the batch table sets Kê đơn from the number (`prescriptionFromReg`: 12-digit digit 5, else on the OTC list → không kê đơn, else unchanged). Before the migration the registry pages are stored without the new columns and the OTC pages refuse |
| `src/lib/supabase-rest.ts` | `sbSelect` / `sbInsert` / `sbUpsert` / `sbDelete` — PostgREST over `fetch`, service-role, SERVER ONLY. No SDK dependency by design |

### Key Types (`src/lib/types.ts`)

- `Mapping` — customer→driver config row, from a Supabase rule (includes `smart_driver_id[]`, shift times, Zalo tokens, `alt_drop_off_id`, `dropoff_id`)
- `Job` / `Stop` — Cartrack delivery job with stops (stop_type_id 1=pickup, 2=dropoff, 3=delivery)
- `Driver` — Cartrack driver with GPS coords and status
- `LogEntry` — `{ ts, level: "OK"|"INFO"|"WARN"|"ERROR", msg }`

### Timezone

All business logic uses `Asia/Ho_Chi_Minh` (UTC+7). Cartrack timestamps arrive without timezone suffix and are treated as UTC+7.

## Known Footguns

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

8. **TAT archiving shares the dispatch cron.** Keep one seal schedule. Between 05:30 and 06:00 VN, `archiveSealedDays` checks yesterday first, then up to two older days, claiming at most one per ping. Failed seals are retryable. `/api/tat/me` serves closed days and can request a missing archive. See [driver TAT](docs/driver-tat.md) and `scripts/tat-seal.test.mts`.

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
    shift end (`continuedAt`) — nobody can tap in on the PT account mid-trip. Holidays ×3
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
    `scripts/smart-score.test.mts`.

See `docs/business-rules.md` for deeper detail, `docs/cartrack-api.md` for API reference,
`docs/driver-tat.md` for the TAT module, and `docs/handbook/driver-pay.md` for part-time pay.

## CI/CD

### Standard deploy — just push to `master`

```bash
# From repo root:
git add <files>
git commit -m "..."
git push origin master
```

The **GitHub→Vercel integration auto-deploys `master` to production** within ~2 minutes of the push. That push is the whole deploy — do not also run `./deploy.sh`, or you get two redundant builds of the same commit (one CLI `>_`, one git `-o-`). Always run `npm run build` from `dashboard/` before pushing (Vercel runs the same build).

**Never run `npx vercel --prod` directly.** The historical `./deploy.sh` fallback targets the root account A project described here as retired. Verify the current project and account before considering any fallback. See [release and automation](docs/handbook/operations.md#release-and-automation).

Production URL: **https://diag-logistics.vercel.app** — the one address every link,
QR code, Zalo hook and cron job uses. It is a *movable* address that **rotates across
four Vercel Hobby accounts**, round-robin, 8 days each (C `auto-assign` in team diag4 /
`auto-assign-six.vercel.app`, D `auto-assign` in team diag-bo2 /
`auto-assign-eta.vercel.app`, B `auto-assign` / `diag-bo.vercel.app`, A `diag-logistics`),
so no account reaches its monthly CPU limit. A turn is 8 days of HOLDING the domain
(measured from when it was added to the project), not calendar dates, and a paused
account is skipped — so the healthy ones share the load evenly. The engine runs on a
fixed beat, so days held is runs done. The repo lives at github.com/diag-bo/auto-assign (transferred 2026-11-07):

- **`.github/workflows/vercel-rotate.yml`** runs every 5 minutes and moves the domain to the
  next healthy account once the holder's turn is up (planned moves 00:00–04:59 VN), or
  off a paused account at once. Order and project names: `ACCOUNTS` in `.github/scripts/vercel-accounts.mjs`.
  Run it by hand with `to` = A/B/C/D for an emergency move. Tokens: GitHub secrets
  `VERCEL_TOKEN_A/B/C/D`. Off until the repo variable `VERCEL_ROTATE` is `on`.
- **The engine follows the domain.** A cron ping that arrives on diag-logistics runs
  the engine; each account also gets a backup ping on its OWN address, which idles
  while the domain is being pinged and takes over when it is not (`primaryAlive`).
  No per-account setting — the three accounts carry identical environments.
- **Environment variables live in GitHub, as repo secrets of the same name** — the one
  copy that doesn't move when the accounts do. `.github/workflows/vercel-env-sync.yml`
  writes every one to EVERY account (overwriting what each had) and redeploys; no
  account is a template. Never edit a setting on one Vercel account: the next sync
  overwrites it, and until then that account differs. Why: on 2026-11-09 D, rotated in
  that morning, carried a valid but wrong Labcenter receptionist login (the
  delivery-admin account) and every AO lookup 403'd. Workflow-only secrets
  (`VERCEL_TOKEN_*`, `SHEET_WEBAPP_*`, `GOONG_API_KEY_2`) are excluded by name in the
  script. GitHub holds EVERY app setting; one it doesn't hold yet is left as each
  account has it, listed, and turns the dry run red. Every run also asks each serving account
  what it is RUNNING (`/api/env-fingerprint`: HMAC fingerprints keyed with
  `CRON_SECRET`, never values) and lists every value that differs from GitHub's. A dry
  run goes red whenever anything needs doing.

Code that calls its own site uses `SELF_URL` (`lib/self-url.ts`), never a fixed host.

`.github/workflows/kiotviet-daily-report.yml` is
`workflow_dispatch`-only (manual run + `dry_run` toggle, no `schedule:`). The actual
16:00 Asia/Ho_Chi_Minh trigger is a **cron-job.org** ping at `GET
/api/zalo/daily-report` — same mechanism as the `/api/assign/cron` engine, chosen
because GitHub's own `schedule:` trigger is best-effort and was observed firing
~85 minutes late. Keep the schedule in exactly one place (cron-job.org) or the
report goes out twice; do not re-add `schedule:` to the workflow file.

### Vercel CPU budget — the trace

Each Hobby account allows 4 h of Active CPU a month, and the rotation above spreads
the load. **Before trimming anything, check this list; after trimming, add a dated
line to it** — the same question ("hasn't this been done?") keeps coming back.
Measure in the holder's project → Observability → Vercel Functions → sort by
Active CPU (the API cannot read CPU on Hobby).

Measured 2026-11-09, 05:00–09:30 on D: engine 90 runs = 39 s (~0.43 s a run);
leave sync 209 calls = 17 s; /api/location-jobs 303 calls = 13 s; bookings 10 s;
morning sync 8 s. A weekday is ~8–10 min, so an 8-day turn is ~1–1.5 h.
2026-11-11 (Wed) on D, 06:34–18:34: ~6.8 min in all — engine 252 runs = 2 m
(~0.48 s a run, 0.8% errors); /api/location-jobs 1.1K = 42 s; bookings 219 = 35 s;
/api/leave-status 172 = 34 s (~0.2 s a call, already client-throttled to 5 min);
/api/assign/status 583 = 26 s; driver app (driver-jobs, cham-cong, pay/me) ~41 s.
D's 30-day meter: 34 min after ~2.75 days holding → ~11–12 min a weekday.
Observability on Hobby shows at most the last 12 hours.

Already done — do not redo:
- Dashboard status poll (cycle-aware, 90 s fallback) stops while the tab is hidden and resumes on return.
- /qr and /psc-tinh have NO polling timer: the list loads on open and on returning
  to the tab, at most once a minute (`MIN_REFRESH_MS`). /psc-tinh's 60 s timer only
  moves a local clock — no request. The /qr page shell is static (CDN), so a scan
  costs no function call. Remaining /api/location-jobs calls are real opens.
- Engine and /api/drivers read drivers from the RPC live list, not REST (2026-11-06).
- Lịch cố định's Vercel Cron fires on every account; a once-a-day Redis lock lets
  only the first create jobs (2026-11-09).
- MISA leave sync posts only days not already on file — one read, the route's own
  duplicate rule (`onFile` in `leave-push.mjs`), was ~209 POSTs a morning (2026-11-09).
- Dashboard status poll (/api/assign/status, formerly every 90 s per open tab) answered
  ~160 KB each time, ~150 KB of it config lists (`branchRules`, `gaps`,
  `unfinished`) that change only on a re-parse. The tab now sends the `parsedAt` it
  holds (`?parsed=`) and the server leaves the lists out when it matches (2026-11-11).
  Then removed from the poll outright (2026-11-13): the `?parsed=` skip sent EMPTY
  lists that hid "Cần tạo config" until a reload, and the panel is opened about once
  a week. The Config tab now fetches `/api/config/todo` on open and after a save;
  the status route no longer calls `loadConfig` at all.
- Leave panel (/api/leave-status, ~11 Supabase reads a call): `day-config.ts` now
  shares one in-flight rule read per tab instead of one per date asked, and skips
  the client/driver name lookups it never showed (2026-11-11). A temporary
  `[day-config] load` log line says whether each re-read was a cold instance or the
  config stamp moving — read it in the Logs tab, then decide on caching the answer.
- Sunday roster pictures (~3.5 s CPU a drawing): the same roster is drawn once and
  reused for a day, keyed on what goes into it, so repeated "Xem ảnh" cost nothing
  after the first; 2026-11-12 had 17 drawings for one unchanged roster (2026-11-12).
- Dashboard status poll follows the engine's beat instead of a fixed 90 s timer
  (`lib/poll-schedule.ts`): it asks a few seconds after each cycle should have
  finished (cycle start = the domain's cron heartbeat, end = `warningsAt`; beat and
  cycle length learned from them), so about one /api/assign/status call per ~3-min
  cycle instead of two, and a cycle's results show within seconds. No heartbeat →
  the old 90 s. `scripts/poll-schedule.test.mts` (2026-12-12).
- Pages feel faster with no new calls (2026-12-12): the dashboard opens on this
  device's remembered sign-in while `/api/dashboard-login` checks in parallel
  (`LabcenterGate`; the APIs still check the cookie); a tab once opened stays mounted
  hidden (`KeepTab` in `dashboard.tsx` — none poll on a timer; a panel that adds one
  must pause it while hidden) and every tab but Cần xử lý downloads its code on first
  open (`next/dynamic`; first-open script 1,347 → 1,034 KB); Đổi điểm giao keeps
  Cartrack's location directory for the page and 10 min per instance (it re-read every
  page of it on each open); /qr and /psc-tinh paint the device's last list for today
  (its time shown) while the fresh one loads; a /tap punch answers with the next step
  (`after`), so the page no longer reads Cartrack again 5 s later.
- /qr and /psc-tinh also refresh when the WINDOW takes focus (same 60 s floor): a branch
  PC keeps the page visible behind other windows, so visibilitychange never fired and
  D002 showed a 07:05 list at 12:33. /qr always shows "Danh sách lúc HH:MM", amber past
  5 min, off a local 60 s clock — still no polling request (2026-12-14).
- Posted roster pictures now live in Cartrack, not on our site: Zalo re-fetched the
  picture on every driver view, 31 calls (8 fresh drawings) on the morning of
  2026-11-13 once the 1-day copy expired. Driver views now cost nothing (2026-11-13).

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
## MCP Tools: code-review-graph

**IMPORTANT: This project has a knowledge graph. ALWAYS use the
code-review-graph MCP tools BEFORE using Grep/Glob/Read to explore
the codebase.** The graph is faster, cheaper (fewer tokens), and gives
you structural context (callers, dependents, test coverage) that file
scanning cannot.

### When to use graph tools FIRST

- **Exploring code**: `semantic_search_nodes_tool` or `query_graph_tool` instead of Grep
- **Understanding impact**: `get_impact_radius_tool` instead of manually tracing imports
- **Code review**: `detect_changes_tool` + `get_review_context_tool` instead of reading entire files
- **Finding relationships**: `query_graph_tool` with callers_of/callees_of/imports_of/tests_for
- **Architecture questions**: `get_architecture_overview_tool` + `list_communities_tool`

Fall back to Grep/Glob/Read **only** when the graph doesn't cover what you need.

### Key Tools

| Tool | Use when |
| ------ | ---------- |
| `detect_changes_tool` | Reviewing code changes — gives risk-scored analysis |
| `get_review_context_tool` | Need source snippets for review — token-efficient |
| `get_impact_radius_tool` | Understanding blast radius of a change |
| `get_affected_flows_tool` | Finding which execution paths are impacted |
| `query_graph_tool` | Tracing callers, callees, imports, tests, dependencies |
| `semantic_search_nodes_tool` | Finding functions/classes by name or keyword |
| `get_architecture_overview_tool` | Understanding high-level codebase structure |
| `refactor_tool` | Planning renames, finding dead code |

### Workflow

1. The graph auto-updates on file changes (via hooks).
2. Use `detect_changes_tool` for code review.
3. Use `get_affected_flows_tool` to understand impact.
4. Use `query_graph_tool` pattern="tests_for" to check coverage.
