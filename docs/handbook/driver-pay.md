# Driver pay and attendance

See [TAT](../driver-tat.md) for leg performance and [MISA](../../misa-fetcher/README.md) for shift and punch integrations. The following describes the implementation in this repository.

## Trace one pay day

1. Determine the [payroll period](../../dashboard/src/lib/pay-period.ts). A named month covers the previous month's 15th through its own 14th in Vietnam. December includes November 15 through December 14.
2. [archiveDay](../../dashboard/src/lib/tat-archive.ts) uses the Cartrack timeline to build pay jobs, punches and day facts alongside TAT. Check [pay.ts](../../dashboard/src/lib/pay.ts) for `payEligible`, `payRowsForRoute` and `dropSameTripDuplicates`. Return trips are excluded. A via leg needs tracking data. For one driver and pickup/drop-off pair, duplicate checks compare both ends within the five-minute window.
3. [pay-days.ts](../../dashboard/src/lib/pay-days.ts) combines driver shifts, Sunday roster and substitute coverage. [shift-day.ts](../../dashboard/src/lib/shift-day.ts) validates split shifts. Check the unpaid gap, adjacent windows and actual taps before changing `workedMinutes` or `paidDay`.
4. Check [approved corrections](../../dashboard/src/lib/pay-corrections.ts), [holidays](../../dashboard/src/lib/holidays.ts) and the applicable staff category. Review both [driver earnings](../../dashboard/src/app/api/pay/me/route.ts) and [team payroll](../../dashboard/src/app/api/pay/team/route.ts). A proposed full-time plan does not itself establish worked hours.
5. Lương PT → "So với tháng trước" compares each PT account with the previous payroll month ([pay-compare.ts](../../dashboard/src/lib/pay-compare.ts), [panel](../../dashboard/src/components/pay-compare-panel.tsx)). `/api/pay/team` returns `holiday_pay`, the holiday multiplier's extra inside `hour_pay`, plus `clocked_mins` and `holiday_mins`. It also returns `parking_pay`, the Tiền gửi xe approved for the month (a DC owner's claim lands on its PT twin), kept outside `total_pay`. The change splits exactly into plain hours (`hour_pay − holiday_pay`, BO rate included), `km_pay`, `holiday_pay` and `parking_pay`. Column headers sort by the size of the change, rises and drops together (`sortChanges`). The previous month is one extra `/api/pay/team` call, made only when the toggle is switched on and kept for the page's life. Checked by `scripts/pay-compare.test.mts`.
6. For allowances, trace [fuel](../../dashboard/src/lib/gas-allowance.ts), [parking](../../dashboard/src/lib/parking-fee.ts) and [parking visits](../../dashboard/src/lib/parking-visits.ts) separately. Repeated visits and extra submissions can affect a date's total.

## Checks and operational effects

Search `node scripts/repo-map.mjs --find pay` from the repository root. Start with the pay, pay-period, shift-day, gas-allowance and parking-fee fixtures. Use synthetic cases around the 14th/15th boundary, missing taps, split shifts, substitutions and approved corrections. Check the driver and dispatcher views against the same day.

[Reconciliation](../../dashboard/src/lib/pay-reconcile.ts) and the [manual workflow](../../.github/workflows/pay-reconcile.yml) can rewrite payroll records. Confirm scope and backup availability before applying or restoring a range. Never attach employee-level output to a public issue.
