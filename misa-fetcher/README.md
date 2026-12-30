# misa-fetcher

## Integration boundaries

| Workflow | Caller | Effect |
| --- | --- | --- |
| Shift and leave sync | Dashboard morning sync, manual sync or [CLI](fetch-shifts.mjs) | Reads MISA, merges the roster and writes operational data. |
| Overtime | [Overtime routes](../dashboard/src/app/api/overtime/) | Reads pending requests. Approval changes MISA. |
| Full-time shift plan | [Plan import](../dashboard/src/app/api/ft-plan/misa/route.ts) through [misa-native.ts](../dashboard/src/lib/misa-native.ts) and [run.mjs](lib/run.mjs) | Validates monthly files with MISA. With `apply: true` the route imports and checks each month in order, stopping at the first failed month. Earlier months can already be live. |
| One-tap timekeeping | [Tap route](../dashboard/src/app/api/cham-cong/tap/route.ts) via [misa-open.ts](../dashboard/src/lib/misa-open.ts) | Uses a separate API connection for eligible drivers. See `admin/misa-checkins` for the log and retry path. |

Keep [run.d.mts](lib/run.d.mts) aligned with the runner's exports. From this package, `node scripts/shift-import.test.mjs` exercises the import sequence against a stub and `node scripts/pay-period.test.mjs` checks date ranges.

## Shift and leave sync

MISA AMIS shift/leave pipeline. Its roster, PT patterns and leave overlay now come
from Supabase. Shifts are replaced atomically through `replace_driver_shifts`;
manual app edits are preserved. Approved leave is submitted through
`/api/nghi-phep`, backed by Supabase. There are no Google Sheet reads or writes.

The existing 05:00 VN dispatcher and **Đồng Bộ Thông Tin → MISA** run this workflow.
Default range: payroll cutoff month through the end of next month. A specific
month can be requested with `--month=YYYY-MM`. History before the 15th of two
months prior is clipped by the database; future dates are retained.

Full-timers working only their default shift never appear in Phân ca
(ShiftPlanEmployee). Anyone with no working day there takes their days from
Bảng chấm công instead: the company-wide 15th→14th timesheets
(TimeSheet/v2/datapaging → TimeSheetDetail/paging), shift times read off each
"DayN" cell. A real Phân ca plan is never overridden, and part-timers stay
excluded as before. A failed timesheet read logs a warning and the sync carries
on with Phân ca alone.

Leave that runs over a day off comes back from Phân ca as an entry with the leave's
hours, `WorkingShiftID` 0 and no `WorkingShiftCode`. It is not a shift and the day stays
off. Approved overtime on a day off has the same blank ID and code but is kept: it is work.

Drivers without MISA employment can use PT patterns linked to their driver UUID.
New patterns take effect in the next refresh. Multiple effective-dated patterns
use the latest applicable start date. Unlinked/review patterns are excluded.
Blank pattern days mean off; absence of a pattern does not mean off.

The dashboard imports [lib/run.mjs](lib/run.mjs) via [misa-native.ts](../dashboard/src/lib/misa-native.ts).
See [morning sync](../docs/handbook/architecture.md#morning-sync) for the trigger
and [configuration](../docs/handbook/operations.md#configuration) for runtime settings.
Keep MISA credentials, Supabase service keys, browser state and debug artifacts private.

Local flags: `--dry-run`, `--no-leave`, `--leave-dry`, `--month=YYYY-MM`,
`--months=N`, `--start-offset=N`, `--headed`. `--no-supabase` is for local debugging
only. Locally copy `.env.example` to ignored `.env`, install the existing
Playwright runtime, and run `npm run fetch`.

PT companion leave behavior is unchanged: afternoon FT leave extends to 23:59
on its uniquely matched PT account; ambiguous twins are reported. Manual leave
removals are retained in `master_leave_suppressions`. Use the dashboard's
**Khôi phục** action to let an automated leave record return.

Checks: `node scripts/pt-companion.test.mjs`, `node scripts/timesheet.test.mjs`, `node scripts/leave-only-day.test.mjs`; see
[cutover notes](../docs/non-sunday-supabase.md) for database and shift-reader checks.
