# Dispatch business rules

[Trace a decision](handbook/architecture.md#trace-a-dispatch-decision) · [Related tests](handbook/features.md) · [Cartrack](cartrack-api.md) · [Troubleshooting](agent-notes.md)

Use this as a checklist for a specific job. The order below groups decisions by question. The [engine](../dashboard/src/lib/assign.ts) also runs follow-ups and checks on existing assignments.

## Which day and which job?

- Use [Vietnam business time](../dashboard/src/lib/time.ts) and scheduled delivery date. A prebooked job may have been created on another day. For open statuses 2 and 4, the driver ID decides whether a driver is already assigned.
- Automatic arming begins at 05:00 and ends at 22:00. Respect manual holds. On an off day ([off-days.ts](../dashboard/src/lib/off-days.ts), e.g. 2027-01-01) it does not arm itself, and no fixed-schedule (Lịch cố định) jobs are created. Trips are still booked from D015 / D048's Labcenter batches; no PSC booking or direct KQ/VT delivery gets a driver by itself and branches cannot pick one on /qr, so each waits for dispatch. The morning rollover starts no earlier than 05:30, preserving the pre-rollover timeline for [TAT archiving](driver-tat.md). Check `isRollable` for exceptions including attached plans.
- [Early dispatch](../dashboard/src/lib/early-dispatch.ts) distinguishes yesterday's rolled jobs from bookings made before today. Rolled jobs skip window parking. An eligible advance booking with no window or a morning slot more than an hour away can be sent early. Preserve afternoon slots and the ordinary one-hour release gate. Window retiming considers the first covering shift, ride time and client opening hours.
- The morning rule clock can be the later of now and the effective pickup time. Otherwise check the window, rollover and scheduled timestamp branches in `autoAssignCycle`. The creation timestamp is only a fallback for ordinary work.

## Should it wait?

- [Stop notes](../dashboard/src/lib/job-filters.ts) can hold a job for review. Check the reviewed whole-note list, release cutoff, explicit approval and window exceptions. A held twin can block another booking without rejecting it.
- [PSC creation](../dashboard/src/app/api/psc-assign/route.ts) checks an existing pair and uses a creation lock. The cycle separately checks `buildActiveRouteMap` and `isDuplicateExemptJob` before proxy assignment and Fleetweb rejection. PSC tỉnh, return and fixed-schedule labels have distinct exemptions. Preserve ambiguous-create guards after timeouts.
- Check [PSC closing](../dashboard/src/lib/psc-closing.ts) and the effective destination before classifying a pair. Both smart and fixed assignments can call `settleDropoff`. Retain swap records so the engine can restore a destination.

## Who is eligible?

[Supabase master rules](../dashboard/src/lib/master-store.ts) provide the pickup and optional destination. Validate active profiles, driver UUIDs and shift windows. [Fixed selection](../dashboard/src/lib/fixed-driver.ts) prefers destination-specific on-duty rows. Multiple winning rows cause a clash even for one distinct driver. Check [leave and substitution](../dashboard/src/lib/leave-config.ts) before assigning. Sunday rules resolve roster areas for the relevant date.

For a smart mapping, check the one-driver shortcut separately. A larger pool uses availability, duty, workload and position. `scoreSmartCandidates` converts distance into ride minutes and includes work owed before leaving the reference stop. [Rechecks](../dashboard/src/lib/smart-recheck.ts) can move an eligible job before departure. The preview endpoint does not perform the live assignment.

## Which linked trips are expected?

- The D015 pilot uses [batch decisions](../dashboard/src/lib/batch-trips.ts) for eligible pending Labcenter batches. An outstanding pickup on the route can absorb another batch. A trip whose drop-off was changed after booking still counts for its route, and a batch scanned onto any trip from the branch has left.
- [Sendouts via a hub](../dashboard/src/lib/sendout-split.ts) create legs in order while the original stays parked. [Via legs](../dashboard/src/lib/via-legs.ts) and [return trips](../dashboard/src/lib/return-trips.ts) have separate eligibility and claim checks.
- Completed PSC outbounds from D046, D051, D052 and both D053 customer records are excluded from automatic returns. Cartrack plan jobs with `last_assigned_plan_id` also do not generate one. See [return exclusions](../dashboard/scripts/return-psc-exclusions.test.cjs).
- [GPS return completion](../dashboard/src/lib/return-autocomplete.ts) checks repeated proximity and freshness. A return carrying KQ/VT still needs the driver's proof photo.
- Check [VIP alerts](../dashboard/src/lib/vip-sla.ts) separately from general late warnings. Recurring assignment failures appear in Cần xử lý. See [log formats](log-templates.md).

## Configuration changes

Edit stable IDs with revision checks. Preserve manual shift changes and leave suppressions across syncs. [Cache refresh](../dashboard/src/app/api/config/route.ts) and [master sync](../dashboard/src/lib/master-sync.ts) serve different purposes. Current sources are listed in [data ownership](handbook/architecture.md#data-ownership). The old sheet, polling and Auto-Plan descriptions remain available via `git show 46dc1d59:docs/business-rules.md` for historical investigations.
