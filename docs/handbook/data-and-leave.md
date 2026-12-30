# Where the data lives, and leave records

[Shared instructions](../../AGENTS.md) · [Feature guide](features.md)

Moved verbatim from CLAUDE.md on 2026-12-21. Read it when a task touches this area; the one-line rules are in AGENTS.md.

## Where the data lives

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
| Nhận Việc / Mở geofence logs, and who pressed Giao ngay, Hẹn giờ, Đổi điểm giao, Hoàn thành job or changed the safe-note list ("Thao tác admin Log") | `master_action_logs` (`action-log.ts`, `admin-action.ts`) |

Config and leave keep a Redis L2 copy (`config:parsed`; leave `leave:master:v2:entries`, both gzipped by `lib/redis-blob.ts`),
so a cold instance reads Redis first, not Supabase. Records are matched by id +
revision, never by row number: config rules, to-dos, gaps and overlaps all carry
`rule_id` + `revision`, and every config route takes an `expected_row` snapshot
carrying both (`parseConfigRowSnapshot` refuses one without). Some sections below were written for
the sheet and still say "row" or "tab" — read them as "record"; the RULES they describe
(duplicate check, tombstones, automated-only blocking, whole-day twin, overlap = CLASH)
are unchanged. PSC routes and PSC closing hours are hard-coded in `psc-routes-data.ts`.


## Leave rows: written by MISA, removable by hand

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
  The same "Rút đơn" shows inside **Lịch Chủ Nhật** (2026-12-30) when the driver is off
  that Sunday: their own lines are listed apart (`mine_off`, no "Nhận ca", which would
  only refuse them), and a claim refused for leave (`on_leave`) brings the đơn up too.
  `GET /api/nghi-phep/mine` runs only in those two cases, not on every open.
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

  Every write ends in `loadLeaveStatus(true)`: ONE request for today, tomorrow and
  the open week. `true` because a plain reload is skipped while the leave stamp has
  not moved, which would leave the panel showing the row that was just deleted and
  invite a second click onto a row nobody meant to remove. Changes made elsewhere
  arrive through the status poll's `leaveGen`. A new writer of leave must call
  `invalidateLeaveCache(driverIds)`: it moves that stamp and drops the driver list
  of the branches those drivers work at (`lib/psc-cache.ts`).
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
