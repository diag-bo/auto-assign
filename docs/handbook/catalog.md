# Source catalog

For a commit, regenerate with `node scripts/repo-map.mjs --write --staged` from the Git index. See the [feature guide](features.md) for behavior and the [runbook](operations.md) for tests and release steps.

[Pages (20)](#pages) · [API (158)](#api) · [Other app files (13)](#other-app-files) · [Components (91)](#components) · [Libraries (199)](#libraries) · [Public assets (16)](#public-assets) · [Dashboard tests (186)](#dashboard-tests) · [Dashboard utilities (31)](#dashboard-utilities) · [MISA (17)](#misa) · [Database (103)](#database) · [Workflows (5)](#workflows) · [Workflow scripts (4)](#workflow-scripts)

Paths link to source. Methods are explicit function or const exports. Imports show literal `@/lib/` names and `@/components/` paths, including type imports. Relative imports and transitive calls are omitted. Check `src/proxy.ts` and the handler for access and side effects before calling an endpoint.

## Pages

| Path | Handler | Direct imports |
| --- | --- | --- |
| [`/ao`](../../dashboard/src/app/ao/page.tsx) | Page | components/hard-copy-handover, components/trip-steps, place-label |
| [`/audit`](../../dashboard/src/app/audit/page.tsx) | Page | — |
| [`/cham-cong/ket-xe`](../../dashboard/src/app/cham-cong/ket-xe/page.tsx) | Page | components/traffic-report-button |
| [`/cham-cong`](../../dashboard/src/app/cham-cong/page.tsx) | Page | components/correction-form, components/holiday-signup, components/my-leave-list, components/parking-fee-tab, components/traffic-report-button, diag-locations, display-names, driver-label, sunday-roster-post |
| [`/cham-cong/tap`](../../dashboard/src/app/cham-cong/tap/page.tsx) | Page | cartrack-app-link |
| [`/corp`](../../dashboard/src/app/corp/page.tsx) | Page | components/pickup-trip-feed, corp, pickup-trips |
| [`/danang`](../../dashboard/src/app/danang/page.tsx) | Page | — |
| [`/distance-checking`](../../dashboard/src/app/distance-checking/page.tsx) | Page | components/distance-checking-panel |
| [`/export-completed`](../../dashboard/src/app/export-completed/page.tsx) | Page | components/completed-export-panel |
| [`/locations`](../../dashboard/src/app/locations/page.tsx) | Page | components/locations-panel |
| [`/ndtp`](../../dashboard/src/app/ndtp/page.tsx) | Page | components/pickup-trip-feed, components/trip-steps, driver-cell, ndtp, place-label |
| [`/`](../../dashboard/src/app/page.tsx) | Page | components/dashboard, components/labcenter-gate |
| [`/pharmacy/gia`](../../dashboard/src/app/pharmacy/gia/page.tsx) | Page | — |
| [`/pharmacy`](../../dashboard/src/app/pharmacy/page.tsx) | Page | components/pharmacy-drugs |
| [`/picture`](../../dashboard/src/app/picture/page.tsx) | Page | components/labcenter-gate, photo-review |
| [`/psc-tinh/[code]`](../../dashboard/src/app/psc-tinh/%5Bcode%5D/page.tsx) | Page | — |
| [`/qr-preview`](../../dashboard/src/app/qr-preview/page.tsx) | Page | — |
| [`/qr/[code]`](../../dashboard/src/app/qr/%5Bcode%5D/page.tsx) | Page | psc-routes-data |
| [`/sales`](../../dashboard/src/app/sales/page.tsx) | Page | components/labcenter-gate, components/sales-tool |
| [`/smart-assign`](../../dashboard/src/app/smart-assign/page.tsx) | Page | components/driver-name, components/ui/button |

## API

| Path | Handler | Direct imports |
| --- | --- | --- |
| [`/api/admin/assign`](../../dashboard/src/app/api/admin/assign/route.ts) | GET, POST | admin-session, cartrack, config, driver-shifts, far-assign, job-filters, smart-log-kv, time, zalo |
| [`/api/admin/batch-lookup`](../../dashboard/src/app/api/admin/batch-lookup/route.ts) | GET | batch-lookup |
| [`/api/admin/batch-trips`](../../dashboard/src/app/api/admin/batch-trips/route.ts) | GET | batch-trips, cartrack, labcenter, psc-routes-data, time |
| [`/api/admin/bus-parcel`](../../dashboard/src/app/api/admin/bus-parcel/route.ts) | GET, POST | admin-session, bus-parcel, cartrack, cartrack-files, pay-corrections, psc-config, smart-log-kv, time |
| [`/api/admin/change-dropoff`](../../dashboard/src/app/api/admin/change-dropoff/route.ts) | GET, POST | cartrack, job-filters |
| [`/api/admin/complete-job`](../../dashboard/src/app/api/admin/complete-job/route.ts) | POST | cartrack, job-filters |
| [`/api/admin/geofence-bypass`](../../dashboard/src/app/api/admin/geofence-bypass/route.ts) | POST | cartrack, config, geofence-bypass, job-filters, time |
| [`/api/admin/issue-reports`](../../dashboard/src/app/api/admin/issue-reports/route.ts) | GET, POST, PATCH | admin-session, cartrack-files, issue-report, supabase-rest, time, zalo |
| [`/api/admin/job`](../../dashboard/src/app/api/admin/job/route.ts) | GET | cartrack, job-filters, ride-hail, supabase-rest |
| [`/api/admin/kqvt-direct`](../../dashboard/src/app/api/admin/kqvt-direct/route.ts) | POST | cartrack, kqvt, smart-log-kv, time |
| [`/api/admin/labcenter-failed`](../../dashboard/src/app/api/admin/labcenter-failed/route.ts) | GET | labcenter-failed |
| [`/api/admin/misa-checkins`](../../dashboard/src/app/api/admin/misa-checkins/route.ts) | GET, POST | admin-session, misa-open, supabase-rest |
| [`/api/admin/photo-review`](../../dashboard/src/app/api/admin/photo-review/route.ts) | GET, POST | admin-session, cartrack, day-snapshot, photo-review, supabase-rest, time, trip-notes |
| [`/api/admin/ride-hail`](../../dashboard/src/app/api/admin/ride-hail/route.ts) | GET, POST, PATCH | cartrack, ride-hail, supabase-rest, three-pl-handoff |
| [`/api/admin/sapoche-request`](../../dashboard/src/app/api/admin/sapoche-request/route.ts) | GET, POST | action-log, admin-session, customer-search, place-label, sapoche-request, smart-log-kv, supabase-rest, time |
| [`/api/admin/search-jobs`](../../dashboard/src/app/api/admin/search-jobs/route.ts) | GET | cartrack, config, day-snapshot, driver-cell, job-filters, smart-log-kv, time |
| [`/api/admin/vip-clients`](../../dashboard/src/app/api/admin/vip-clients/route.ts) | GET, POST, DELETE | admin-session, master-choices, smart-log-kv, supabase-rest, time, vip-sla |
| [`/api/ao/draft`](../../dashboard/src/app/api/ao/draft/route.ts) | GET, POST, DELETE | ao-print-draft, handover |
| [`/api/ao/exclusions`](../../dashboard/src/app/api/ao/exclusions/route.ts) | GET, PUT | ao-print-draft, handover |
| [`/api/ao/prints`](../../dashboard/src/app/api/ao/prints/route.ts) | GET, PATCH, POST | ao-print-draft, handover, psc-routes-data, supabase-rest |
| [`/api/ao`](../../dashboard/src/app/api/ao/route.ts) | GET, POST, DELETE | cartrack, job-filters, smart-log-kv, time |
| [`/api/assign/arm`](../../dashboard/src/app/api/assign/arm/route.ts) | GET, POST, DELETE | admin-session, auto-arm, run-cycle, smart-log-kv, time |
| [`/api/assign/cron`](../../dashboard/src/app/api/assign/cron/route.ts) | GET | auto-arm, client-bot-actions, disarm-alert, geofence-bypass, labcenter-failed, morning-reads, morning-recovery, morning-sync-trigger, pharmacy-sync, pickup-setup-auto, run-cycle, self-url, smart-log-kv, sunday-roster-zalo, tat-archive |
| [`/api/assign/held`](../../dashboard/src/app/api/assign/held/route.ts) | GET, POST | cartrack, job-filters, smart-log-kv, time |
| [`/api/assign/log`](../../dashboard/src/app/api/assign/log/route.ts) | GET | smart-log-kv |
| [`/api/assign/note-list`](../../dashboard/src/app/api/assign/note-list/route.ts) | GET, POST | job-filters, smart-log-kv, time |
| [`/api/assign`](../../dashboard/src/app/api/assign/route.ts) | GET, POST | assign, cartrack, config, smart-log-kv, time |
| [`/api/assign/status`](../../dashboard/src/app/api/assign/status/route.ts) | GET | smart-log-kv |
| [`/api/audit`](../../dashboard/src/app/api/audit/route.ts) | GET, POST | cartrack, diag-locations, smart-log-kv, time |
| [`/api/cham-cong`](../../dashboard/src/app/api/cham-cong/route.ts) | GET, PATCH, POST | cartrack, day-snapshot, diag-locations, driver-session, job-filters, pay-days, smart-log-kv, time |
| [`/api/cham-cong/tap`](../../dashboard/src/app/api/cham-cong/tap/route.ts) | GET, POST | cartrack, cham-cong-geo, cham-cong-places, cham-cong-state, config, day-snapshot, diag-locations, display-names, driver-session, job-filters, leave-config, misa-open, pay, psc-routes-data, smart-log-kv, supabase-rest, time |
| [`/api/client-bots/bot`](../../dashboard/src/app/api/client-bots/bot/route.ts) | POST, DELETE | client-bots, supabase-rest |
| [`/api/client-bots`](../../dashboard/src/app/api/client-bots/route.ts) | GET, POST, PUT, DELETE | client-bots, master-choices, supabase-rest |
| [`/api/config/add-rule`](../../dashboard/src/app/api/config/add-rule/route.ts) | POST | config, config-day, driver-cell, master-config-actions, master-store, time |
| [`/api/config/bulk-delete`](../../dashboard/src/app/api/config/bulk-delete/route.ts) | POST | config, config-day, config-targets, master-config-actions |
| [`/api/config/bulk-update`](../../dashboard/src/app/api/config/bulk-update/route.ts) | POST | config, config-day, config-targets, driver-cell, master-config-actions |
| [`/api/config/complete-row`](../../dashboard/src/app/api/config/complete-row/route.ts) | POST | config, config-day, config-row-match, driver-cell, master-config-actions, time |
| [`/api/config/delete-row`](../../dashboard/src/app/api/config/delete-row/route.ts) | POST | config, config-day, config-row-match, master-config-actions |
| [`/api/config/dismiss-gap`](../../dashboard/src/app/api/config/dismiss-gap/route.ts) | POST | config, smart-log-kv |
| [`/api/config/replace-driver`](../../dashboard/src/app/api/config/replace-driver/route.ts) | POST | cartrack, config, config-day, config-targets, master-config-actions, master-reconcile, master-store, master-sync, supabase-rest |
| [`/api/config`](../../dashboard/src/app/api/config/route.ts) | GET | assign, config, leave-config, psc-config, shift-window |
| [`/api/config/rows`](../../dashboard/src/app/api/config/rows/route.ts) | GET | config-day, config-gen, driver-shifts, master-public, master-store, pickup-setup, sunday-roster, time |
| [`/api/config/save-batch`](../../dashboard/src/app/api/config/save-batch/route.ts) | POST | config, config-day, master-config-actions |
| [`/api/config/stretch-rule`](../../dashboard/src/app/api/config/stretch-rule/route.ts) | POST | config, config-day, config-row-match, master-config-actions, time |
| [`/api/config/sunday-rules`](../../dashboard/src/app/api/config/sunday-rules/route.ts) | POST | config, master-store, supabase-rest, time |
| [`/api/config/todo`](../../dashboard/src/app/api/config/todo/route.ts) | GET | config |
| [`/api/corp`](../../dashboard/src/app/api/corp/route.ts) | GET, POST, DELETE | cartrack, corp, job-filters, pickup-trips, smart-log-kv, time |
| [`/api/customers`](../../dashboard/src/app/api/customers/route.ts) | GET, POST | cartrack, config, distance, far-client, labcenter, location-hours, location-status, master-geo, master-sync, sales-session, supabase-rest, zalo |
| [`/api/dashboard-login`](../../dashboard/src/app/api/dashboard-login/route.ts) | GET, POST, DELETE | admin-session, labcenter |
| [`/api/distance-checking`](../../dashboard/src/app/api/distance-checking/route.ts) | POST, GET | distance-cache |
| [`/api/driver-auth`](../../dashboard/src/app/api/driver-auth/route.ts) | POST, DELETE | cartrack, driver-app, driver-session |
| [`/api/driver-jobs`](../../dashboard/src/app/api/driver-jobs/route.ts) | GET, POST | action-log, batch-trips, cartrack, config, driver-session, job-filters, psc-routes-data, time, types |
| [`/api/driver-list`](../../dashboard/src/app/api/driver-list/route.ts) | GET | supabase-rest |
| [`/api/driver-shifts`](../../dashboard/src/app/api/driver-shifts/route.ts) | GET, POST | config, driver-shifts, master-store, shift-window, time |
| [`/api/drivers`](../../dashboard/src/app/api/drivers/route.ts) | GET, POST | cartrack, config, master-driver-create |
| [`/api/env-fingerprint`](../../dashboard/src/app/api/env-fingerprint/route.ts) | GET | — |
| [`/api/export-completed`](../../dashboard/src/app/api/export-completed/route.ts) | GET | cartrack, types |
| [`/api/ft-plan/misa`](../../dashboard/src/app/api/ft-plan/misa/route.ts) | POST | admin-session, approve-code, driver-shifts, ft-plan, ft-plan-store, misa-native, pay-corrections, supabase-rest, time |
| [`/api/ft-plan`](../../dashboard/src/app/api/ft-plan/route.ts) | GET, POST | admin-session, driver-label, driver-shifts, ft-plan-alerts, ft-plan-store, holidays, supabase-rest |
| [`/api/geo/autocomplete`](../../dashboard/src/app/api/geo/autocomplete/route.ts) | GET | — |
| [`/api/geo/place`](../../dashboard/src/app/api/geo/place/route.ts) | GET | — |
| [`/api/geo/resolve`](../../dashboard/src/app/api/geo/resolve/route.ts) | POST | — |
| [`/api/idle/team`](../../dashboard/src/app/api/idle/team/route.ts) | GET | idle, master-store, pay, proxy-drivers, supabase-rest, time |
| [`/api/kqvt/go`](../../dashboard/src/app/api/kqvt/go/route.ts) | POST | kqvt, smart-log-kv, time |
| [`/api/kqvt/resolve`](../../dashboard/src/app/api/kqvt/resolve/route.ts) | POST | cartrack, kqvt, smart-log-kv, time |
| [`/api/labcenter/client`](../../dashboard/src/app/api/labcenter/client/route.ts) | GET | labcenter |
| [`/api/labcenter/eta-sync`](../../dashboard/src/app/api/labcenter/eta-sync/route.ts) | GET | eta-sync, redis |
| [`/api/labcenter/failed-jobs`](../../dashboard/src/app/api/labcenter/failed-jobs/route.ts) | POST | supabase-rest, time |
| [`/api/labcenter/orders`](../../dashboard/src/app/api/labcenter/orders/route.ts) | POST | handover, labcenter |
| [`/api/labcenter/tests`](../../dashboard/src/app/api/labcenter/tests/route.ts) | GET | labcenter |
| [`/api/leave-status`](../../dashboard/src/app/api/leave-status/route.ts) | GET, POST, DELETE | config, day-config, driver-duty, leave-config, leave-rows, leave-split, leave-suppression, master-leave, resignation-write, thay-ca, thay-ca-reconcile, time |
| [`/api/leave-status/suppression`](../../dashboard/src/app/api/leave-status/suppression/route.ts) | DELETE | leave-config, leave-rows, leave-suppression, thay-ca, thay-ca-reconcile |
| [`/api/location-jobs`](../../dashboard/src/app/api/location-jobs/route.ts) | GET | cartrack, day-snapshot, job-detail, job-filters, psc-no-driver, supabase-rest, tat, time, trip-notes, types |
| [`/api/location-notes`](../../dashboard/src/app/api/location-notes/route.ts) | GET | cartrack, trip-notes |
| [`/api/master-client-info/removed`](../../dashboard/src/app/api/master-client-info/removed/route.ts) | GET, POST, DELETE | config, master-removed-clients |
| [`/api/master-client-info`](../../dashboard/src/app/api/master-client-info/route.ts) | GET, POST, PATCH, DELETE | config, master-profile, master-public, master-store, master-sync |
| [`/api/master-client-info/sync`](../../dashboard/src/app/api/master-client-info/sync/route.ts) | GET, POST | config, master-sync |
| [`/api/misa-sync/continue`](../../dashboard/src/app/api/misa-sync/continue/route.ts) | POST | misa-sync |
| [`/api/misa-sync`](../../dashboard/src/app/api/misa-sync/route.ts) | GET, POST | misa-sync |
| [`/api/morning-issues`](../../dashboard/src/app/api/morning-issues/route.ts) | GET, POST | ft-plan-alerts, morning-sync-trigger, redis, supabase-rest |
| [`/api/morning-sync`](../../dashboard/src/app/api/morning-sync/route.ts) | GET | misa-sync |
| [`/api/ndtp`](../../dashboard/src/app/api/ndtp/route.ts) | GET, POST, DELETE | cartrack, day-snapshot, job-filters, ndtp, pickup-trips, proxy-drivers, scheduled-dispatch, smart-log-kv, time, zalo |
| [`/api/nghi-phep/mine`](../../dashboard/src/app/api/nghi-phep/mine/route.ts) | GET, POST | config, driver-session, leave-config, leave-retract, master-leave, pay-days, resignation-write, supabase-rest, thay-ca-reconcile, time, zalo |
| [`/api/nghi-phep`](../../dashboard/src/app/api/nghi-phep/route.ts) | POST | day-config, driver-session, leave-config, leave-rows, leave-suppression, master-leave, pt-companion, thay-ca, time, zalo |
| [`/api/overtime/approve`](../../dashboard/src/app/api/overtime/approve/route.ts) | POST | approve-code, misa-native, overtime, overtime-review, supabase-rest |
| [`/api/overtime`](../../dashboard/src/app/api/overtime/route.ts) | GET | misa-native, overtime-review, supabase-rest |
| [`/api/parking-fee`](../../dashboard/src/app/api/parking-fee/route.ts) | GET, POST | driver-session, parking-fee, parking-visits, pay-days, supabase-rest, time |
| [`/api/pay/corrections`](../../dashboard/src/app/api/pay/corrections/route.ts) | GET, POST | display-names, master-store, pay, pay-corrections, pay-days, pay-period, supabase-rest, time |
| [`/api/pay/gas/legs`](../../dashboard/src/app/api/pay/gas/legs/route.ts) | GET | gas-allowance, supabase-rest |
| [`/api/pay/gas/prices`](../../dashboard/src/app/api/pay/gas/prices/route.ts) | POST, DELETE | supabase-rest |
| [`/api/pay/gas`](../../dashboard/src/app/api/pay/gas/route.ts) | GET | gas-allowance, supabase-rest, time |
| [`/api/pay/holidays`](../../dashboard/src/app/api/pay/holidays/route.ts) | GET, POST, PUT, DELETE, PATCH | admin-session, display-names, driver-label, driver-shifts, holidays, master-store, pay, pay-days, shift-day, shift-window, supabase-rest, time |
| [`/api/pay/me/correction`](../../dashboard/src/app/api/pay/me/correction/route.ts) | POST | cartrack-files, driver-session, pay-corrections, pay-days, supabase-rest, time |
| [`/api/pay/me/holiday`](../../dashboard/src/app/api/pay/me/holiday/route.ts) | GET, POST, DELETE | driver-session, holidays, pay-days, shift-day, supabase-rest, time |
| [`/api/pay/me`](../../dashboard/src/app/api/pay/me/route.ts) | GET | display-names, driver-session, master-store, pay, pay-days, pay-period, supabase-rest, time |
| [`/api/pay/parking`](../../dashboard/src/app/api/pay/parking/route.ts) | GET, POST | admin-session, parking-fee, parking-visits, pay-days, pay-period, supabase-rest, time |
| [`/api/pay/shifts`](../../dashboard/src/app/api/pay/shifts/route.ts) | POST | pay-period, pay-shifts, supabase-rest |
| [`/api/pay/team`](../../dashboard/src/app/api/pay/team/route.ts) | GET | display-names, driver-label, master-store, pay, pay-days, pay-period, supabase-rest, time |
| [`/api/pharmacy/dav-registry/refresh`](../../dashboard/src/app/api/pharmacy/dav-registry/refresh/route.ts) | POST | pharmacy-drugs, supabase-rest |
| [`/api/pharmacy/dav-registry`](../../dashboard/src/app/api/pharmacy/dav-registry/route.ts) | GET | pharmacy-drugs, supabase-rest |
| [`/api/pharmacy/dav`](../../dashboard/src/app/api/pharmacy/dav/route.ts) | GET | pharmacy-drugs |
| [`/api/pharmacy/drugs`](../../dashboard/src/app/api/pharmacy/drugs/route.ts) | GET, POST | pharmacy-drugs, supabase-rest |
| [`/api/pharmacy/import-draft`](../../dashboard/src/app/api/pharmacy/import-draft/route.ts) | GET, PUT | admin-session, pharmacy-import-draft, supabase-rest |
| [`/api/pharmacy/imports`](../../dashboard/src/app/api/pharmacy/imports/route.ts) | GET, POST | admin-session, pharmacy-import, supabase-rest |
| [`/api/pharmacy/kiotviet`](../../dashboard/src/app/api/pharmacy/kiotviet/route.ts) | POST | kiotviet, kiotviet-drug, pharmacy-catalog, pharmacy-pricing, supabase-rest |
| [`/api/pharmacy/link`](../../dashboard/src/app/api/pharmacy/link/route.ts) | POST | supabase-rest |
| [`/api/pharmacy/login`](../../dashboard/src/app/api/pharmacy/login/route.ts) | GET, POST, DELETE | labcenter, pharmacy-session |
| [`/api/pharmacy/orders/file`](../../dashboard/src/app/api/pharmacy/orders/file/route.ts) | GET | pharmacy-order-xlsx, pharmacy-restock, supabase-rest |
| [`/api/pharmacy/orders`](../../dashboard/src/app/api/pharmacy/orders/route.ts) | GET, POST, PATCH | admin-session, pharmacy-import, pharmacy-restock, supabase-rest, time |
| [`/api/pharmacy/reg-audit`](../../dashboard/src/app/api/pharmacy/reg-audit/route.ts) | GET | kiotviet, pharmacy-decree163, pharmacy-reg-audit, supabase-rest |
| [`/api/pharmacy/restock`](../../dashboard/src/app/api/pharmacy/restock/route.ts) | GET, PATCH, POST | pharmacy-catalog, pharmacy-import, pharmacy-restock, supabase-rest |
| [`/api/pharmacy/revenue-report`](../../dashboard/src/app/api/pharmacy/revenue-report/route.ts) | GET | labcenter, pharmacy-revenue, pharmacy-session, time |
| [`/api/pharmacy/shared`](../../dashboard/src/app/api/pharmacy/shared/route.ts) | GET, PUT | admin-session, pharmacy-shared, supabase-rest |
| [`/api/pharmacy/vendor-docs/file`](../../dashboard/src/app/api/pharmacy/vendor-docs/file/route.ts) | GET | pharmacy-vendor-docs, supabase-rest |
| [`/api/pharmacy/vendor-docs`](../../dashboard/src/app/api/pharmacy/vendor-docs/route.ts) | GET, POST, PUT, PATCH, DELETE | admin-session, pharmacy-vendor-docs, supabase-rest |
| [`/api/pharmacy/vendors`](../../dashboard/src/app/api/pharmacy/vendors/route.ts) | GET, POST, PATCH, DELETE | admin-session, pharmacy-import, supabase-rest |
| [`/api/pickup-setup`](../../dashboard/src/app/api/pickup-setup/route.ts) | GET, POST | pickup-setup, supabase-rest |
| [`/api/psc-assign/batches`](../../dashboard/src/app/api/psc-assign/batches/route.ts) | GET | labcenter, time |
| [`/api/psc-assign/reassign`](../../dashboard/src/app/api/psc-assign/reassign/route.ts) | GET, POST | cartrack, day-snapshot, job-filters, psc-driver-choices, psc-wait, smart-log-kv, time, types |
| [`/api/psc-assign`](../../dashboard/src/app/api/psc-assign/route.ts) | POST, DELETE, PUT | batch-trips, cartrack, config, day-snapshot, fixed-driver, job-detail, job-filters, leave-config, psc-dup, psc-wait, smart-log-kv, three-pl-handoff, time, types |
| [`/api/psc-delivery`](../../dashboard/src/app/api/psc-delivery/route.ts) | GET, POST, DELETE | admin-session, cartrack, cartrack-files, config, customer-search, job-filters, kqvt, kqvt-request, leave-config, place-label, psc-dup, psc-routes-data, sales-session, smart-log-kv, supabase-rest, time |
| [`/api/psc-drivers`](../../dashboard/src/app/api/psc-drivers/route.ts) | GET | config, day-config, driver-duty, leave-config, psc-roster, psc-routes-data, time |
| [`/api/psc-routes`](../../dashboard/src/app/api/psc-routes/route.ts) | GET | psc-config |
| [`/api/psc-tinh`](../../dashboard/src/app/api/psc-tinh/route.ts) | GET, POST, DELETE | cartrack, danang, job-detail, job-filters, psc-config, psc-tinh-time, scheduled-dispatch, smart-log-kv, time, zalo |
| [`/api/qr-preview`](../../dashboard/src/app/api/qr-preview/route.ts) | GET | branch-visits, cartrack, time |
| [`/api/sales/address`](../../dashboard/src/app/api/sales/address/route.ts) | PUT | cartrack, labcenter, sales-session, zalo |
| [`/api/sales/clients`](../../dashboard/src/app/api/sales/clients/route.ts) | GET | labcenter, sales-session |
| [`/api/sales/hours`](../../dashboard/src/app/api/sales/hours/route.ts) | PUT | labcenter, location-hours, sales-session, supabase-rest, zalo |
| [`/api/sales/locations`](../../dashboard/src/app/api/sales/locations/route.ts) | GET, PUT | cartrack, labcenter, location-hours, sales-session, supabase-rest, zalo |
| [`/api/sales/login`](../../dashboard/src/app/api/sales/login/route.ts) | GET, POST, DELETE | labcenter, sales-session |
| [`/api/sales/reject-job`](../../dashboard/src/app/api/sales/reject-job/route.ts) | POST | cartrack, job-filters, sales-session, smart-log-kv, time, zalo |
| [`/api/sales/search-trips`](../../dashboard/src/app/api/sales/search-trips/route.ts) | GET | cartrack, time |
| [`/api/sales/trips`](../../dashboard/src/app/api/sales/trips/route.ts) | GET | cartrack, job-filters, place-label, sales-session, time |
| [`/api/schedule-job/list`](../../dashboard/src/app/api/schedule-job/list/route.ts) | GET | schedule-job |
| [`/api/schedule-job/locations`](../../dashboard/src/app/api/schedule-job/locations/route.ts) | GET | master-choices |
| [`/api/schedule-job/log`](../../dashboard/src/app/api/schedule-job/log/route.ts) | GET | schedule-job-kv |
| [`/api/schedule-job`](../../dashboard/src/app/api/schedule-job/route.ts) | POST, GET | cartrack, schedule-job, schedule-job-kv, tat-archive, time |
| [`/api/schedule-job/row`](../../dashboard/src/app/api/schedule-job/row/route.ts) | POST, PUT, DELETE | master-reconcile, master-schedule, supabase-rest |
| [`/api/shift-grid`](../../dashboard/src/app/api/shift-grid/route.ts) | GET | holidays, pay-period, shift-grid, shift-grid-data, supabase-rest, time |
| [`/api/smart-assign`](../../dashboard/src/app/api/smart-assign/route.ts) | GET, POST | cartrack, distance, distance-cache, job-filters, smart-rank, time |
| [`/api/sunday-roster/claim`](../../dashboard/src/app/api/sunday-roster/claim/route.ts) | POST | config, driver-session, sunday-roster-post, sunday-roster-zalo, supabase-rest, time, zalo |
| [`/api/sunday-roster/image`](../../dashboard/src/app/api/sunday-roster/image/route.ts) | GET | sunday-roster, sunday-roster-zalo |
| [`/api/sunday-roster/off`](../../dashboard/src/app/api/sunday-roster/off/route.ts) | POST | driver-session, pay-days, sunday-roster-zalo, supabase-rest, time |
| [`/api/sunday-roster/post`](../../dashboard/src/app/api/sunday-roster/post/route.ts) | GET, POST | sunday-roster, sunday-roster-post, sunday-roster-zalo, time |
| [`/api/sunday-roster/post/test`](../../dashboard/src/app/api/sunday-roster/post/test/route.ts) | POST | sunday-roster, sunday-roster-post, sunday-roster-zalo, time |
| [`/api/sunday-roster`](../../dashboard/src/app/api/sunday-roster/route.ts) | GET, POST | config, leave-config, master-store, sunday-roster, sunday-roster-zalo, supabase-rest, time |
| [`/api/sunday-schedule`](../../dashboard/src/app/api/sunday-schedule/route.ts) | GET | driver-session, pay-days, sunday-roster-post, sunday-roster-zalo, supabase-rest |
| [`/api/tat/archive`](../../dashboard/src/app/api/tat/archive/route.ts) | GET, POST | cartrack, distance-cache, pay-reconcile, supabase-rest, tat-archive, time |
| [`/api/tat/daily`](../../dashboard/src/app/api/tat/daily/route.ts) | GET | cartrack, daily-report, proxy-drivers, shift-grid-data, supabase-rest, time, traffic-report |
| [`/api/tat/me`](../../dashboard/src/app/api/tat/me/route.ts) | GET | cartrack, driver-session, master-store, supabase-rest, tat, tat-archive, time |
| [`/api/tat/team`](../../dashboard/src/app/api/tat/team/route.ts) | GET | master-store, proxy-drivers, supabase-rest, tat, time |
| [`/api/tender-email`](../../dashboard/src/app/api/tender-email/route.ts) | POST | disarm-alert |
| [`/api/traffic-report`](../../dashboard/src/app/api/traffic-report/route.ts) | POST, PUT | cartrack, cartrack-files, cham-cong-geo, driver-session, supabase-rest, time, traffic-color, traffic-report |
| [`/api/zalo/an-sinh`](../../dashboard/src/app/api/zalo/an-sinh/route.ts) | POST | client-bot-actions |
| [`/api/zalo/bot/[id]`](../../dashboard/src/app/api/zalo/bot/%5Bid%5D/route.ts) | POST | client-bot-actions, client-bots |
| [`/api/zalo/daily-report`](../../dashboard/src/app/api/zalo/daily-report/route.ts) | GET | kiot-bot, kiotviet, zalo |
| [`/api/zalo/sample-cancel`](../../dashboard/src/app/api/zalo/sample-cancel/route.ts) | POST | client-bot-actions |
| [`/api/zalo/webhook`](../../dashboard/src/app/api/zalo/webhook/route.ts) | POST, GET | client-bot-actions, client-bots, kiot-bot, kiotviet, zalo |

## Other app files

- [`app/favicon.ico`](../../dashboard/src/app/favicon.ico)
- [`app/globals.css`](../../dashboard/src/app/globals.css)
- [`app/layout.tsx`](../../dashboard/src/app/layout.tsx)
- [`app/pharmacy/layout.tsx`](../../dashboard/src/app/pharmacy/layout.tsx)
- [`app/psc-tinh/[code]/psc-tinh-client.tsx`](../../dashboard/src/app/psc-tinh/%5Bcode%5D/psc-tinh-client.tsx)
- [`app/qr-preview/preview-client.tsx`](../../dashboard/src/app/qr-preview/preview-client.tsx)
- [`app/qr/[code]/delivery-booking.tsx`](../../dashboard/src/app/qr/%5Bcode%5D/delivery-booking.tsx)
- [`app/qr/[code]/expected-results.tsx`](../../dashboard/src/app/qr/%5Bcode%5D/expected-results.tsx)
- [`app/qr/[code]/psc-drivers.tsx`](../../dashboard/src/app/qr/%5Bcode%5D/psc-drivers.tsx)
- [`app/qr/[code]/qr-client.tsx`](../../dashboard/src/app/qr/%5Bcode%5D/qr-client.tsx)
- [`app/sales/layout.tsx`](../../dashboard/src/app/sales/layout.tsx)
- [`data/wards.json`](../../dashboard/src/data/wards.json)
- [`proxy.ts`](../../dashboard/src/proxy.ts)

## Components

- [`activity-log.tsx`](../../dashboard/src/components/activity-log.tsx)
- [`ao-exclusions.tsx`](../../dashboard/src/components/ao-exclusions.tsx)
- [`batch-lookup-panel.tsx`](../../dashboard/src/components/batch-lookup-panel.tsx)
- [`batch-trips-panel.tsx`](../../dashboard/src/components/batch-trips-panel.tsx)
- [`bus-parcel-panel.tsx`](../../dashboard/src/components/bus-parcel-panel.tsx)
- [`client-bots-panel.tsx`](../../dashboard/src/components/client-bots-panel.tsx)
- [`completed-export-panel.tsx`](../../dashboard/src/components/completed-export-panel.tsx)
- [`config-browser-panel.tsx`](../../dashboard/src/components/config-browser-panel.tsx)
- [`config-todo-panel.tsx`](../../dashboard/src/components/config-todo-panel.tsx)
- [`correction-form.tsx`](../../dashboard/src/components/correction-form.tsx)
- [`dashboard.tsx`](../../dashboard/src/components/dashboard.tsx)
- [`data-source-icon.tsx`](../../dashboard/src/components/data-source-icon.tsx)
- [`day-time-picker.tsx`](../../dashboard/src/components/day-time-picker.tsx)
- [`distance-checking-panel.tsx`](../../dashboard/src/components/distance-checking-panel.tsx)
- [`distance-tab.tsx`](../../dashboard/src/components/distance-tab.tsx)
- [`driver-combobox.tsx`](../../dashboard/src/components/driver-combobox.tsx)
- [`driver-list-panel.tsx`](../../dashboard/src/components/driver-list-panel.tsx)
- [`driver-name.tsx`](../../dashboard/src/components/driver-name.tsx)
- [`driver-picker.tsx`](../../dashboard/src/components/driver-picker.tsx)
- [`failed-jobs-panel.tsx`](../../dashboard/src/components/failed-jobs-panel.tsx)
- [`filter-multi-select.tsx`](../../dashboard/src/components/filter-multi-select.tsx)
- [`fleet-map-inner.tsx`](../../dashboard/src/components/fleet-map-inner.tsx)
- [`fleet-map.tsx`](../../dashboard/src/components/fleet-map.tsx)
- [`ft-plan-panel.tsx`](../../dashboard/src/components/ft-plan-panel.tsx)
- [`gas-allowance-panel.tsx`](../../dashboard/src/components/gas-allowance-panel.tsx)
- [`hard-copy-handover.tsx`](../../dashboard/src/components/hard-copy-handover.tsx)
- [`hold-hint.tsx`](../../dashboard/src/components/hold-hint.tsx)
- [`holiday-panel.tsx`](../../dashboard/src/components/holiday-panel.tsx)
- [`holiday-signup.tsx`](../../dashboard/src/components/holiday-signup.tsx)
- [`hours-editor.tsx`](../../dashboard/src/components/hours-editor.tsx)
- [`hover-panel.tsx`](../../dashboard/src/components/hover-panel.tsx)
- [`idle-team-panel.tsx`](../../dashboard/src/components/idle-team-panel.tsx)
- [`issue-reporter.tsx`](../../dashboard/src/components/issue-reporter.tsx)
- [`issue-reports-panel.tsx`](../../dashboard/src/components/issue-reports-panel.tsx)
- [`job-admin-panel.tsx`](../../dashboard/src/components/job-admin-panel.tsx)
- [`kqvt-booking-panel.tsx`](../../dashboard/src/components/kqvt-booking-panel.tsx)
- [`labcenter-gate.tsx`](../../dashboard/src/components/labcenter-gate.tsx)
- [`leave-status-panel.tsx`](../../dashboard/src/components/leave-status-panel.tsx)
- [`locations-panel.tsx`](../../dashboard/src/components/locations-panel.tsx)
- [`master-client-info-panel.tsx`](../../dashboard/src/components/master-client-info-panel.tsx)
- [`master-profile-details.tsx`](../../dashboard/src/components/master-profile-details.tsx)
- [`master-profile-editor.tsx`](../../dashboard/src/components/master-profile-editor.tsx)
- [`my-leave-list.tsx`](../../dashboard/src/components/my-leave-list.tsx)
- [`note-review-panel.tsx`](../../dashboard/src/components/note-review-panel.tsx)
- [`note-suggestion-panel.tsx`](../../dashboard/src/components/note-suggestion-panel.tsx)
- [`overtime-review-panel.tsx`](../../dashboard/src/components/overtime-review-panel.tsx)
- [`parking-fee-tab.tsx`](../../dashboard/src/components/parking-fee-tab.tsx)
- [`parking-review-panel.tsx`](../../dashboard/src/components/parking-review-panel.tsx)
- [`paste-image-box.tsx`](../../dashboard/src/components/paste-image-box.tsx)
- [`pattern-time-select.tsx`](../../dashboard/src/components/pattern-time-select.tsx)
- [`pay-compare-panel.tsx`](../../dashboard/src/components/pay-compare-panel.tsx)
- [`pay-corrections-panel.tsx`](../../dashboard/src/components/pay-corrections-panel.tsx)
- [`pay-no-shift-panel.tsx`](../../dashboard/src/components/pay-no-shift-panel.tsx)
- [`pay-team-panel.tsx`](../../dashboard/src/components/pay-team-panel.tsx)
- [`pharmacy-dav-registry.tsx`](../../dashboard/src/components/pharmacy-dav-registry.tsx)
- [`pharmacy-drugs.tsx`](../../dashboard/src/components/pharmacy-drugs.tsx)
- [`pharmacy-import.tsx`](../../dashboard/src/components/pharmacy-import.tsx)
- [`pharmacy-price-calc.tsx`](../../dashboard/src/components/pharmacy-price-calc.tsx)
- [`pharmacy-reg-audit.tsx`](../../dashboard/src/components/pharmacy-reg-audit.tsx)
- [`pharmacy-reg-badge.tsx`](../../dashboard/src/components/pharmacy-reg-badge.tsx)
- [`pharmacy-restock.tsx`](../../dashboard/src/components/pharmacy-restock.tsx)
- [`pharmacy-revenue.tsx`](../../dashboard/src/components/pharmacy-revenue.tsx)
- [`pharmacy-vendors.tsx`](../../dashboard/src/components/pharmacy-vendors.tsx)
- [`pickup-setup-panel.tsx`](../../dashboard/src/components/pickup-setup-panel.tsx)
- [`pickup-trip-feed.tsx`](../../dashboard/src/components/pickup-trip-feed.tsx)
- [`removed-cartrack-clients.tsx`](../../dashboard/src/components/removed-cartrack-clients.tsx)
- [`ride-hail-panel.tsx`](../../dashboard/src/components/ride-hail-panel.tsx)
- [`sales-tool.tsx`](../../dashboard/src/components/sales-tool.tsx)
- [`sapoche-request-panel.tsx`](../../dashboard/src/components/sapoche-request-panel.tsx)
- [`schedule-list-panel.tsx`](../../dashboard/src/components/schedule-list-panel.tsx)
- [`section-header.tsx`](../../dashboard/src/components/section-header.tsx)
- [`shared-note.tsx`](../../dashboard/src/components/shared-note.tsx)
- [`sheet-alarm-banner.tsx`](../../dashboard/src/components/sheet-alarm-banner.tsx)
- [`shift-grid.tsx`](../../dashboard/src/components/shift-grid.tsx)
- [`stats-sidebar.tsx`](../../dashboard/src/components/stats-sidebar.tsx)
- [`sunday-roster-panel.tsx`](../../dashboard/src/components/sunday-roster-panel.tsx)
- [`sunday-rule-editor.tsx`](../../dashboard/src/components/sunday-rule-editor.tsx)
- [`tat-daily-panel.tsx`](../../dashboard/src/components/tat-daily-panel.tsx)
- [`tat-team-panel.tsx`](../../dashboard/src/components/tat-team-panel.tsx)
- [`traffic-map-inner.tsx`](../../dashboard/src/components/traffic-map-inner.tsx)
- [`traffic-map.tsx`](../../dashboard/src/components/traffic-map.tsx)
- [`traffic-report-button.tsx`](../../dashboard/src/components/traffic-report-button.tsx)
- [`trip-sheet.tsx`](../../dashboard/src/components/trip-sheet.tsx)
- [`trip-steps.tsx`](../../dashboard/src/components/trip-steps.tsx)
- [`ui/badge.tsx`](../../dashboard/src/components/ui/badge.tsx)
- [`ui/button.tsx`](../../dashboard/src/components/ui/button.tsx)
- [`ui/card.tsx`](../../dashboard/src/components/ui/card.tsx)
- [`ui/scroll-area.tsx`](../../dashboard/src/components/ui/scroll-area.tsx)
- [`ui/separator.tsx`](../../dashboard/src/components/ui/separator.tsx)
- [`ui/switch.tsx`](../../dashboard/src/components/ui/switch.tsx)
- [`vip-clients-panel.tsx`](../../dashboard/src/components/vip-clients-panel.tsx)

## Libraries

- [`action-log.ts`](../../dashboard/src/lib/action-log.ts)
- [`admin-session.ts`](../../dashboard/src/lib/admin-session.ts)
- [`ao-print-draft.ts`](../../dashboard/src/lib/ao-print-draft.ts)
- [`approve-code.ts`](../../dashboard/src/lib/approve-code.ts)
- [`assign.ts`](../../dashboard/src/lib/assign.ts)
- [`auto-arm.ts`](../../dashboard/src/lib/auto-arm.ts)
- [`batch-arrival.ts`](../../dashboard/src/lib/batch-arrival.ts)
- [`batch-lookup.ts`](../../dashboard/src/lib/batch-lookup.ts)
- [`batch-trip-engine.ts`](../../dashboard/src/lib/batch-trip-engine.ts)
- [`batch-trips.ts`](../../dashboard/src/lib/batch-trips.ts)
- [`branch-visits.ts`](../../dashboard/src/lib/branch-visits.ts)
- [`bus-parcel.ts`](../../dashboard/src/lib/bus-parcel.ts)
- [`cartrack-app-link.ts`](../../dashboard/src/lib/cartrack-app-link.ts)
- [`cartrack-files.ts`](../../dashboard/src/lib/cartrack-files.ts)
- [`cartrack.ts`](../../dashboard/src/lib/cartrack.ts)
- [`cham-cong-geo.ts`](../../dashboard/src/lib/cham-cong-geo.ts)
- [`cham-cong-places.ts`](../../dashboard/src/lib/cham-cong-places.ts)
- [`cham-cong-state.ts`](../../dashboard/src/lib/cham-cong-state.ts)
- [`cleanup-trips.ts`](../../dashboard/src/lib/cleanup-trips.ts)
- [`client-bot-actions.ts`](../../dashboard/src/lib/client-bot-actions.ts)
- [`client-bots.ts`](../../dashboard/src/lib/client-bots.ts)
- [`config-alarms.ts`](../../dashboard/src/lib/config-alarms.ts)
- [`config-audit.ts`](../../dashboard/src/lib/config-audit.ts)
- [`config-day.ts`](../../dashboard/src/lib/config-day.ts)
- [`config-filters.ts`](../../dashboard/src/lib/config-filters.ts)
- [`config-gen.ts`](../../dashboard/src/lib/config-gen.ts)
- [`config-row-match.ts`](../../dashboard/src/lib/config-row-match.ts)
- [`config-shift.ts`](../../dashboard/src/lib/config-shift.ts)
- [`config-targets.ts`](../../dashboard/src/lib/config-targets.ts)
- [`config.ts`](../../dashboard/src/lib/config.ts)
- [`corp.ts`](../../dashboard/src/lib/corp.ts)
- [`create-duty-leave.ts`](../../dashboard/src/lib/create-duty-leave.ts)
- [`customer-search.ts`](../../dashboard/src/lib/customer-search.ts)
- [`daily-report.ts`](../../dashboard/src/lib/daily-report.ts)
- [`danang.ts`](../../dashboard/src/lib/danang.ts)
- [`day-config.ts`](../../dashboard/src/lib/day-config.ts)
- [`day-snapshot.ts`](../../dashboard/src/lib/day-snapshot.ts)
- [`diag-locations.ts`](../../dashboard/src/lib/diag-locations.ts)
- [`disarm-alert.ts`](../../dashboard/src/lib/disarm-alert.ts)
- [`display-names.ts`](../../dashboard/src/lib/display-names.ts)
- [`distance-cache.ts`](../../dashboard/src/lib/distance-cache.ts)
- [`distance.ts`](../../dashboard/src/lib/distance.ts)
- [`driver-app.ts`](../../dashboard/src/lib/driver-app.ts)
- [`driver-cell.ts`](../../dashboard/src/lib/driver-cell.ts)
- [`driver-duty.ts`](../../dashboard/src/lib/driver-duty.ts)
- [`driver-label.ts`](../../dashboard/src/lib/driver-label.ts)
- [`driver-match.ts`](../../dashboard/src/lib/driver-match.ts)
- [`driver-session.ts`](../../dashboard/src/lib/driver-session.ts)
- [`driver-shifts.ts`](../../dashboard/src/lib/driver-shifts.ts)
- [`duocquocgia.ts`](../../dashboard/src/lib/duocquocgia.ts)
- [`early-dispatch.ts`](../../dashboard/src/lib/early-dispatch.ts)
- [`engine-trial.ts`](../../dashboard/src/lib/engine-trial.ts)
- [`eta-sync.ts`](../../dashboard/src/lib/eta-sync.ts)
- [`far-assign.ts`](../../dashboard/src/lib/far-assign.ts)
- [`far-client.ts`](../../dashboard/src/lib/far-client.ts)
- [`fixed-driver.ts`](../../dashboard/src/lib/fixed-driver.ts)
- [`formula-shift.ts`](../../dashboard/src/lib/formula-shift.ts)
- [`ft-plan-alerts.ts`](../../dashboard/src/lib/ft-plan-alerts.ts)
- [`ft-plan-store.ts`](../../dashboard/src/lib/ft-plan-store.ts)
- [`ft-plan.ts`](../../dashboard/src/lib/ft-plan.ts)
- [`gas-allowance-xlsx.ts`](../../dashboard/src/lib/gas-allowance-xlsx.ts)
- [`gas-allowance.ts`](../../dashboard/src/lib/gas-allowance.ts)
- [`geofence-bypass.ts`](../../dashboard/src/lib/geofence-bypass.ts)
- [`handover.ts`](../../dashboard/src/lib/handover.ts)
- [`holidays.ts`](../../dashboard/src/lib/holidays.ts)
- [`idle.ts`](../../dashboard/src/lib/idle.ts)
- [`issue-report.ts`](../../dashboard/src/lib/issue-report.ts)
- [`job-detail.ts`](../../dashboard/src/lib/job-detail.ts)
- [`job-filters.ts`](../../dashboard/src/lib/job-filters.ts)
- [`kiot-bot.ts`](../../dashboard/src/lib/kiot-bot.ts)
- [`kiotviet-drug.ts`](../../dashboard/src/lib/kiotviet-drug.ts)
- [`kiotviet.ts`](../../dashboard/src/lib/kiotviet.ts)
- [`kqvt-request.ts`](../../dashboard/src/lib/kqvt-request.ts)
- [`kqvt.ts`](../../dashboard/src/lib/kqvt.ts)
- [`labcenter-failed.ts`](../../dashboard/src/lib/labcenter-failed.ts)
- [`labcenter.ts`](../../dashboard/src/lib/labcenter.ts)
- [`leave-config.ts`](../../dashboard/src/lib/leave-config.ts)
- [`leave-retract.ts`](../../dashboard/src/lib/leave-retract.ts)
- [`leave-rows.ts`](../../dashboard/src/lib/leave-rows.ts)
- [`leave-split.ts`](../../dashboard/src/lib/leave-split.ts)
- [`leave-suppression.ts`](../../dashboard/src/lib/leave-suppression.ts)
- [`location-hours.ts`](../../dashboard/src/lib/location-hours.ts)
- [`location-status.ts`](../../dashboard/src/lib/location-status.ts)
- [`lunch-break.ts`](../../dashboard/src/lib/lunch-break.ts)
- [`master-choices.ts`](../../dashboard/src/lib/master-choices.ts)
- [`master-config-actions.ts`](../../dashboard/src/lib/master-config-actions.ts)
- [`master-driver-create.ts`](../../dashboard/src/lib/master-driver-create.ts)
- [`master-geo.ts`](../../dashboard/src/lib/master-geo.ts)
- [`master-leave.ts`](../../dashboard/src/lib/master-leave.ts)
- [`master-profile.ts`](../../dashboard/src/lib/master-profile.ts)
- [`master-public.ts`](../../dashboard/src/lib/master-public.ts)
- [`master-reconcile.ts`](../../dashboard/src/lib/master-reconcile.ts)
- [`master-removed-clients.ts`](../../dashboard/src/lib/master-removed-clients.ts)
- [`master-schedule.ts`](../../dashboard/src/lib/master-schedule.ts)
- [`master-store.ts`](../../dashboard/src/lib/master-store.ts)
- [`master-sync.ts`](../../dashboard/src/lib/master-sync.ts)
- [`misa-native.ts`](../../dashboard/src/lib/misa-native.ts)
- [`misa-open.ts`](../../dashboard/src/lib/misa-open.ts)
- [`misa-sync.ts`](../../dashboard/src/lib/misa-sync.ts)
- [`morning-reads.ts`](../../dashboard/src/lib/morning-reads.ts)
- [`morning-recovery.ts`](../../dashboard/src/lib/morning-recovery.ts)
- [`morning-sync-trigger.ts`](../../dashboard/src/lib/morning-sync-trigger.ts)
- [`ndtp.ts`](../../dashboard/src/lib/ndtp.ts)
- [`overtime-review.ts`](../../dashboard/src/lib/overtime-review.ts)
- [`overtime.ts`](../../dashboard/src/lib/overtime.ts)
- [`parking-fee.ts`](../../dashboard/src/lib/parking-fee.ts)
- [`parking-visits.ts`](../../dashboard/src/lib/parking-visits.ts)
- [`pay-compare.ts`](../../dashboard/src/lib/pay-compare.ts)
- [`pay-corrections.ts`](../../dashboard/src/lib/pay-corrections.ts)
- [`pay-days.ts`](../../dashboard/src/lib/pay-days.ts)
- [`pay-period.ts`](../../dashboard/src/lib/pay-period.ts)
- [`pay-reconcile.ts`](../../dashboard/src/lib/pay-reconcile.ts)
- [`pay-shifts.ts`](../../dashboard/src/lib/pay-shifts.ts)
- [`pay.ts`](../../dashboard/src/lib/pay.ts)
- [`pending-cards.ts`](../../dashboard/src/lib/pending-cards.ts)
- [`pharmacy-catalog.ts`](../../dashboard/src/lib/pharmacy-catalog.ts)
- [`pharmacy-decree163.ts`](../../dashboard/src/lib/pharmacy-decree163.ts)
- [`pharmacy-doctors.ts`](../../dashboard/src/lib/pharmacy-doctors.ts)
- [`pharmacy-drugs.ts`](../../dashboard/src/lib/pharmacy-drugs.ts)
- [`pharmacy-import-draft.ts`](../../dashboard/src/lib/pharmacy-import-draft.ts)
- [`pharmacy-import.ts`](../../dashboard/src/lib/pharmacy-import.ts)
- [`pharmacy-order-xlsx.ts`](../../dashboard/src/lib/pharmacy-order-xlsx.ts)
- [`pharmacy-pricing.ts`](../../dashboard/src/lib/pharmacy-pricing.ts)
- [`pharmacy-reg-audit.ts`](../../dashboard/src/lib/pharmacy-reg-audit.ts)
- [`pharmacy-restock.ts`](../../dashboard/src/lib/pharmacy-restock.ts)
- [`pharmacy-revenue.ts`](../../dashboard/src/lib/pharmacy-revenue.ts)
- [`pharmacy-rx-match.ts`](../../dashboard/src/lib/pharmacy-rx-match.ts)
- [`pharmacy-sales.ts`](../../dashboard/src/lib/pharmacy-sales.ts)
- [`pharmacy-session.ts`](../../dashboard/src/lib/pharmacy-session.ts)
- [`pharmacy-shared.ts`](../../dashboard/src/lib/pharmacy-shared.ts)
- [`pharmacy-sync.ts`](../../dashboard/src/lib/pharmacy-sync.ts)
- [`pharmacy-vendor-docs.ts`](../../dashboard/src/lib/pharmacy-vendor-docs.ts)
- [`photo-review.ts`](../../dashboard/src/lib/photo-review.ts)
- [`pickup-setup-auto.ts`](../../dashboard/src/lib/pickup-setup-auto.ts)
- [`pickup-setup.ts`](../../dashboard/src/lib/pickup-setup.ts)
- [`pickup-trips.ts`](../../dashboard/src/lib/pickup-trips.ts)
- [`place-label.ts`](../../dashboard/src/lib/place-label.ts)
- [`poll-schedule.ts`](../../dashboard/src/lib/poll-schedule.ts)
- [`proxy-drivers.ts`](../../dashboard/src/lib/proxy-drivers.ts)
- [`psc-closing.ts`](../../dashboard/src/lib/psc-closing.ts)
- [`psc-config.ts`](../../dashboard/src/lib/psc-config.ts)
- [`psc-driver-choices.ts`](../../dashboard/src/lib/psc-driver-choices.ts)
- [`psc-dup.ts`](../../dashboard/src/lib/psc-dup.ts)
- [`psc-no-driver.ts`](../../dashboard/src/lib/psc-no-driver.ts)
- [`psc-roster-clock.ts`](../../dashboard/src/lib/psc-roster-clock.ts)
- [`psc-roster.ts`](../../dashboard/src/lib/psc-roster.ts)
- [`psc-routes-data.ts`](../../dashboard/src/lib/psc-routes-data.ts)
- [`psc-tinh-time.ts`](../../dashboard/src/lib/psc-tinh-time.ts)
- [`psc-wait.ts`](../../dashboard/src/lib/psc-wait.ts)
- [`pt-companion.ts`](../../dashboard/src/lib/pt-companion.ts)
- [`redis.ts`](../../dashboard/src/lib/redis.ts)
- [`resignation-write.ts`](../../dashboard/src/lib/resignation-write.ts)
- [`return-autocomplete.ts`](../../dashboard/src/lib/return-autocomplete.ts)
- [`return-suppress.ts`](../../dashboard/src/lib/return-suppress.ts)
- [`return-trips.ts`](../../dashboard/src/lib/return-trips.ts)
- [`ride-hail.ts`](../../dashboard/src/lib/ride-hail.ts)
- [`run-cycle.ts`](../../dashboard/src/lib/run-cycle.ts)
- [`sales-session.ts`](../../dashboard/src/lib/sales-session.ts)
- [`sapoche-request.ts`](../../dashboard/src/lib/sapoche-request.ts)
- [`schedule-job-kv.ts`](../../dashboard/src/lib/schedule-job-kv.ts)
- [`schedule-job.ts`](../../dashboard/src/lib/schedule-job.ts)
- [`scheduled-dispatch.ts`](../../dashboard/src/lib/scheduled-dispatch.ts)
- [`scheduled-pickup-cancel.ts`](../../dashboard/src/lib/scheduled-pickup-cancel.ts)
- [`scheduled-pickup-reminder.ts`](../../dashboard/src/lib/scheduled-pickup-reminder.ts)
- [`self-url.ts`](../../dashboard/src/lib/self-url.ts)
- [`sendout-split.ts`](../../dashboard/src/lib/sendout-split.ts)
- [`shift-day.ts`](../../dashboard/src/lib/shift-day.ts)
- [`shift-grid-data.ts`](../../dashboard/src/lib/shift-grid-data.ts)
- [`shift-grid.ts`](../../dashboard/src/lib/shift-grid.ts)
- [`shift-window.ts`](../../dashboard/src/lib/shift-window.ts)
- [`smart-log-kv.ts`](../../dashboard/src/lib/smart-log-kv.ts)
- [`smart-rank.ts`](../../dashboard/src/lib/smart-rank.ts)
- [`smart-recheck.ts`](../../dashboard/src/lib/smart-recheck.ts)
- [`stop-notes.ts`](../../dashboard/src/lib/stop-notes.ts)
- [`sub-duty.ts`](../../dashboard/src/lib/sub-duty.ts)
- [`sunday-roster-image.tsx`](../../dashboard/src/lib/sunday-roster-image.tsx)
- [`sunday-roster-post.ts`](../../dashboard/src/lib/sunday-roster-post.ts)
- [`sunday-roster-zalo.ts`](../../dashboard/src/lib/sunday-roster-zalo.ts)
- [`sunday-roster.ts`](../../dashboard/src/lib/sunday-roster.ts)
- [`supabase-rest.ts`](../../dashboard/src/lib/supabase-rest.ts)
- [`supabase-types.ts`](../../dashboard/src/lib/supabase-types.ts)
- [`tat-archive.ts`](../../dashboard/src/lib/tat-archive.ts)
- [`tat.ts`](../../dashboard/src/lib/tat.ts)
- [`thay-ca-reconcile.ts`](../../dashboard/src/lib/thay-ca-reconcile.ts)
- [`thay-ca.ts`](../../dashboard/src/lib/thay-ca.ts)
- [`three-pl-handoff.ts`](../../dashboard/src/lib/three-pl-handoff.ts)
- [`time.ts`](../../dashboard/src/lib/time.ts)
- [`traffic-color.ts`](../../dashboard/src/lib/traffic-color.ts)
- [`traffic-report.ts`](../../dashboard/src/lib/traffic-report.ts)
- [`trip-notes.ts`](../../dashboard/src/lib/trip-notes.ts)
- [`types.ts`](../../dashboard/src/lib/types.ts)
- [`unmapped-row.ts`](../../dashboard/src/lib/unmapped-row.ts)
- [`use-shared-state.ts`](../../dashboard/src/lib/use-shared-state.ts)
- [`utils.ts`](../../dashboard/src/lib/utils.ts)
- [`via-legs.ts`](../../dashboard/src/lib/via-legs.ts)
- [`vietmap.ts`](../../dashboard/src/lib/vietmap.ts)
- [`vietqr.ts`](../../dashboard/src/lib/vietqr.ts)
- [`vip-sla.ts`](../../dashboard/src/lib/vip-sla.ts)
- [`zalo.ts`](../../dashboard/src/lib/zalo.ts)

## Public assets

- [`cartrack-mark.png`](../../dashboard/public/cartrack-mark.png)
- [`diag-logo.png`](../../dashboard/public/diag-logo.png)
- [`file.svg`](../../dashboard/public/file.svg)
- [`geo/.gitkeep`](../../dashboard/public/geo/.gitkeep)
- [`geo/districts.geojson`](../../dashboard/public/geo/districts.geojson)
- [`globe.svg`](../../dashboard/public/globe.svg)
- [`integrations/cartrack.png`](../../dashboard/public/integrations/cartrack.png)
- [`integrations/labcenter.png`](../../dashboard/public/integrations/labcenter.png)
- [`integrations/misa.png`](../../dashboard/public/integrations/misa.png)
- [`next.svg`](../../dashboard/public/next.svg)
- [`sales-icon-180.png`](../../dashboard/public/sales-icon-180.png)
- [`sales-icon-192.png`](../../dashboard/public/sales-icon-192.png)
- [`sales-icon-512.png`](../../dashboard/public/sales-icon-512.png)
- [`sales.webmanifest`](../../dashboard/public/sales.webmanifest)
- [`vercel.svg`](../../dashboard/public/vercel.svg)
- [`window.svg`](../../dashboard/public/window.svg)

## Dashboard tests

- [`3pl-mappings.test.mts`](../../dashboard/scripts/3pl-mappings.test.mts)
- [`admin-gate.test.mts`](../../dashboard/scripts/admin-gate.test.mts)
- [`alarm-retraction.test.mts`](../../dashboard/scripts/alarm-retraction.test.mts)
- [`ao-print-draft.test.mts`](../../dashboard/scripts/ao-print-draft.test.mts)
- [`apply-pt-plan.test.cjs`](../../dashboard/scripts/apply-pt-plan.test.cjs)
- [`batch-arrival.test.mts`](../../dashboard/scripts/batch-arrival.test.mts)
- [`batch-lookup.test.mts`](../../dashboard/scripts/batch-lookup.test.mts)
- [`batch-trips.test.mts`](../../dashboard/scripts/batch-trips.test.mts)
- [`booking-auto-assign.test.mts`](../../dashboard/scripts/booking-auto-assign.test.mts)
- [`bus-parcel.test.mts`](../../dashboard/scripts/bus-parcel.test.mts)
- [`cham-cong-places.test.mts`](../../dashboard/scripts/cham-cong-places.test.mts)
- [`cham-cong-tap.test.mts`](../../dashboard/scripts/cham-cong-tap.test.mts)
- [`change-dropoff.test.cjs`](../../dashboard/scripts/change-dropoff.test.cjs)
- [`complete-row.test.mts`](../../dashboard/scripts/complete-row.test.mts)
- [`config-audit.test.mts`](../../dashboard/scripts/config-audit.test.mts)
- [`config-batch.test.mts`](../../dashboard/scripts/config-batch.test.mts)
- [`config-cache.test.mts`](../../dashboard/scripts/config-cache.test.mts)
- [`config-day-toggle.test.mts`](../../dashboard/scripts/config-day-toggle.test.mts)
- [`config-nearest-psc.test.mts`](../../dashboard/scripts/config-nearest-psc.test.mts)
- [`config-picker.test.mts`](../../dashboard/scripts/config-picker.test.mts)
- [`config-refresh.test.mts`](../../dashboard/scripts/config-refresh.test.mts)
- [`config-replace-driver.test.mts`](../../dashboard/scripts/config-replace-driver.test.mts)
- [`config-row-match.test.mts`](../../dashboard/scripts/config-row-match.test.mts)
- [`config-search.test.mts`](../../dashboard/scripts/config-search.test.mts)
- [`config-shift.test.mts`](../../dashboard/scripts/config-shift.test.mts)
- [`config-todo-hover.test.mts`](../../dashboard/scripts/config-todo-hover.test.mts)
- [`coverage-gaps.test.mts`](../../dashboard/scripts/coverage-gaps.test.mts)
- [`customer-search.test.mts`](../../dashboard/scripts/customer-search.test.mts)
- [`daily-report.test.mts`](../../dashboard/scripts/daily-report.test.mts)
- [`danang.test.mts`](../../dashboard/scripts/danang.test.mts)
- [`day-config.test.mts`](../../dashboard/scripts/day-config.test.mts)
- [`day-index-split.test.mts`](../../dashboard/scripts/day-index-split.test.mts)
- [`day-time-picker.test.cjs`](../../dashboard/scripts/day-time-picker.test.cjs)
- [`display-names.test.mts`](../../dashboard/scripts/display-names.test.mts)
- [`distance-backoff.test.mts`](../../dashboard/scripts/distance-backoff.test.mts)
- [`distance-batching.test.mts`](../../dashboard/scripts/distance-batching.test.mts)
- [`distance-chain.test.mts`](../../dashboard/scripts/distance-chain.test.mts)
- [`distance-persistence.test.mts`](../../dashboard/scripts/distance-persistence.test.mts)
- [`driver-cell.test.mts`](../../dashboard/scripts/driver-cell.test.mts)
- [`driver-duty.test.mts`](../../dashboard/scripts/driver-duty.test.mts)
- [`driver-label-sort.test.mts`](../../dashboard/scripts/driver-label-sort.test.mts)
- [`driver-name.test.mts`](../../dashboard/scripts/driver-name.test.mts)
- [`driver-picker-search.test.mts`](../../dashboard/scripts/driver-picker-search.test.mts)
- [`driver-shifts.test.cjs`](../../dashboard/scripts/driver-shifts.test.cjs)
- [`driver-shifts.test.sql`](../../dashboard/scripts/driver-shifts.test.sql)
- [`drivers-jobs.test.mts`](../../dashboard/scripts/drivers-jobs.test.mts)
- [`dropoff-routing.test.mts`](../../dashboard/scripts/dropoff-routing.test.mts)
- [`duplicate-guards.test.mts`](../../dashboard/scripts/duplicate-guards.test.mts)
- [`duty-cover.test.mts`](../../dashboard/scripts/duty-cover.test.mts)
- [`early-dispatch.test.mts`](../../dashboard/scripts/early-dispatch.test.mts)
- [`early-pickup-cancel.test.cjs`](../../dashboard/scripts/early-pickup-cancel.test.cjs)
- [`engine-trial.test.mts`](../../dashboard/scripts/engine-trial.test.mts)
- [`far-assign.test.mts`](../../dashboard/scripts/far-assign.test.mts)
- [`far-client.test.mts`](../../dashboard/scripts/far-client.test.mts)
- [`far-window-pickup.test.mts`](../../dashboard/scripts/far-window-pickup.test.mts)
- [`fleetweb-cookie.test.mts`](../../dashboard/scripts/fleetweb-cookie.test.mts)
- [`formula-shift.test.mts`](../../dashboard/scripts/formula-shift.test.mts)
- [`ft-plan.test.mts`](../../dashboard/scripts/ft-plan.test.mts)
- [`gap-choices.test.mts`](../../dashboard/scripts/gap-choices.test.mts)
- [`gas-allowance.test.mts`](../../dashboard/scripts/gas-allowance.test.mts)
- [`gmaps-route.test.mts`](../../dashboard/scripts/gmaps-route.test.mts)
- [`handover-remark.test.mts`](../../dashboard/scripts/handover-remark.test.mts)
- [`idle.test.mts`](../../dashboard/scripts/idle.test.mts)
- [`issue-report.test.mts`](../../dashboard/scripts/issue-report.test.mts)
- [`kiotviet-drug.test.mts`](../../dashboard/scripts/kiotviet-drug.test.mts)
- [`kqvt.test.mts`](../../dashboard/scripts/kqvt.test.mts)
- [`lab-feed.test.mts`](../../dashboard/scripts/lab-feed.test.mts)
- [`labcenter-auth.test.mts`](../../dashboard/scripts/labcenter-auth.test.mts)
- [`labcenter-failed.test.mts`](../../dashboard/scripts/labcenter-failed.test.mts)
- [`late-alert-hours.test.mts`](../../dashboard/scripts/late-alert-hours.test.mts)
- [`late-alert-stamp.test.mts`](../../dashboard/scripts/late-alert-stamp.test.mts)
- [`late-cache.test.mts`](../../dashboard/scripts/late-cache.test.mts)
- [`leave-3pl-cover.test.mts`](../../dashboard/scripts/leave-3pl-cover.test.mts)
- [`leave-add.test.mts`](../../dashboard/scripts/leave-add.test.mts)
- [`leave-gates.test.mts`](../../dashboard/scripts/leave-gates.test.mts)
- [`leave-gen.test.mts`](../../dashboard/scripts/leave-gen.test.mts)
- [`leave-retract.test.mts`](../../dashboard/scripts/leave-retract.test.mts)
- [`leave-row-delete.test.mts`](../../dashboard/scripts/leave-row-delete.test.mts)
- [`leave-self-cover.test.mts`](../../dashboard/scripts/leave-self-cover.test.mts)
- [`leave-spanning-rows.test.mts`](../../dashboard/scripts/leave-spanning-rows.test.mts)
- [`leave-split.test.mts`](../../dashboard/scripts/leave-split.test.mts)
- [`leave-suppression.test.mts`](../../dashboard/scripts/leave-suppression.test.mts)
- [`leave-week.test.mts`](../../dashboard/scripts/leave-week.test.mts)
- [`leave-window-boundary.test.mts`](../../dashboard/scripts/leave-window-boundary.test.mts)
- [`leave-write-guard.test.mts`](../../dashboard/scripts/leave-write-guard.test.mts)
- [`location-hours.test.mts`](../../dashboard/scripts/location-hours.test.mts)
- [`location-status.test.mts`](../../dashboard/scripts/location-status.test.mts)
- [`lunch-break.test.mts`](../../dashboard/scripts/lunch-break.test.mts)
- [`master-create-gps.test.mts`](../../dashboard/scripts/master-create-gps.test.mts)
- [`master-profile-edit.test.mts`](../../dashboard/scripts/master-profile-edit.test.mts)
- [`master-profile-links.test.mts`](../../dashboard/scripts/master-profile-links.test.mts)
- [`master-profile-review.test.cjs`](../../dashboard/scripts/master-profile-review.test.cjs)
- [`master-reconcile.test.mts`](../../dashboard/scripts/master-reconcile.test.mts)
- [`master-source-sync.test.mjs`](../../dashboard/scripts/master-source-sync.test.mjs)
- [`measles-request.test.mts`](../../dashboard/scripts/measles-request.test.mts)
- [`misa-cron.test.cjs`](../../dashboard/scripts/misa-cron.test.cjs)
- [`misa-native.test.mts`](../../dashboard/scripts/misa-native.test.mts)
- [`misa-open.test.mts`](../../dashboard/scripts/misa-open.test.mts)
- [`missing-job-config.test.mts`](../../dashboard/scripts/missing-job-config.test.mts)
- [`mobile-pickup.test.mts`](../../dashboard/scripts/mobile-pickup.test.mts)
- [`morning-archive.test.cjs`](../../dashboard/scripts/morning-archive.test.cjs)
- [`morning-claim-gate.test.mts`](../../dashboard/scripts/morning-claim-gate.test.mts)
- [`morning-cleanup.test.cjs`](../../dashboard/scripts/morning-cleanup.test.cjs)
- [`morning-schedule.test.cjs`](../../dashboard/scripts/morning-schedule.test.cjs)
- [`note-whitelist.test.mts`](../../dashboard/scripts/note-whitelist.test.mts)
- [`overtime.test.mts`](../../dashboard/scripts/overtime.test.mts)
- [`parking-fee.test.mts`](../../dashboard/scripts/parking-fee.test.mts)
- [`parking-fee.test.sql`](../../dashboard/scripts/parking-fee.test.sql)
- [`pay-compare.test.mts`](../../dashboard/scripts/pay-compare.test.mts)
- [`pay-period.test.cjs`](../../dashboard/scripts/pay-period.test.cjs)
- [`pay-reconcile.test.mts`](../../dashboard/scripts/pay-reconcile.test.mts)
- [`pay.test.mts`](../../dashboard/scripts/pay.test.mts)
- [`pharmacy-catalog.test.mts`](../../dashboard/scripts/pharmacy-catalog.test.mts)
- [`pharmacy-decree163.test.mts`](../../dashboard/scripts/pharmacy-decree163.test.mts)
- [`pharmacy-doctors.test.mts`](../../dashboard/scripts/pharmacy-doctors.test.mts)
- [`pharmacy-drugs.test.mts`](../../dashboard/scripts/pharmacy-drugs.test.mts)
- [`pharmacy-import-draft.test.mts`](../../dashboard/scripts/pharmacy-import-draft.test.mts)
- [`pharmacy-import.test.mts`](../../dashboard/scripts/pharmacy-import.test.mts)
- [`pharmacy-pricing.test.mts`](../../dashboard/scripts/pharmacy-pricing.test.mts)
- [`pharmacy-reg-audit.test.mts`](../../dashboard/scripts/pharmacy-reg-audit.test.mts)
- [`pharmacy-restock.test.mts`](../../dashboard/scripts/pharmacy-restock.test.mts)
- [`pharmacy-revenue.test.mts`](../../dashboard/scripts/pharmacy-revenue.test.mts)
- [`pharmacy-shared.test.mts`](../../dashboard/scripts/pharmacy-shared.test.mts)
- [`pharmacy-vendor-docs.test.mts`](../../dashboard/scripts/pharmacy-vendor-docs.test.mts)
- [`photo-review.test.mts`](../../dashboard/scripts/photo-review.test.mts)
- [`pickup-arrived.test.mts`](../../dashboard/scripts/pickup-arrived.test.mts)
- [`pickup-events.test.mts`](../../dashboard/scripts/pickup-events.test.mts)
- [`pickup-setup-auto.test.cjs`](../../dashboard/scripts/pickup-setup-auto.test.cjs)
- [`pickup-setup.test.mts`](../../dashboard/scripts/pickup-setup.test.mts)
- [`place-label.test.mts`](../../dashboard/scripts/place-label.test.mts)
- [`poll-schedule.test.mts`](../../dashboard/scripts/poll-schedule.test.mts)
- [`psc-closing.test.mts`](../../dashboard/scripts/psc-closing.test.mts)
- [`psc-driver-choices.test.mts`](../../dashboard/scripts/psc-driver-choices.test.mts)
- [`psc-roster.test.mts`](../../dashboard/scripts/psc-roster.test.mts)
- [`psc-tinh-time.test.cjs`](../../dashboard/scripts/psc-tinh-time.test.cjs)
- [`psc-wait.test.mts`](../../dashboard/scripts/psc-wait.test.mts)
- [`redis-rotation.test.mts`](../../dashboard/scripts/redis-rotation.test.mts)
- [`redis-stub.test.mjs`](../../dashboard/scripts/redis-stub.test.mjs)
- [`redundant-todo.test.mts`](../../dashboard/scripts/redundant-todo.test.mts)
- [`replace-driver-schedule.test.sql`](../../dashboard/scripts/replace-driver-schedule.test.sql)
- [`report-driver-names.test.mts`](../../dashboard/scripts/report-driver-names.test.mts)
- [`request-trace.test.mts`](../../dashboard/scripts/request-trace.test.mts)
- [`resignation-cover.test.mts`](../../dashboard/scripts/resignation-cover.test.mts)
- [`return-autocomplete.test.mts`](../../dashboard/scripts/return-autocomplete.test.mts)
- [`return-psc-exclusions.test.cjs`](../../dashboard/scripts/return-psc-exclusions.test.cjs)
- [`return-shift-window.test.mts`](../../dashboard/scripts/return-shift-window.test.mts)
- [`ride-hail.test.mts`](../../dashboard/scripts/ride-hail.test.mts)
- [`rollover-eligibility.test.mts`](../../dashboard/scripts/rollover-eligibility.test.mts)
- [`sales-access.test.mts`](../../dashboard/scripts/sales-access.test.mts)
- [`sapoche-request.test.mts`](../../dashboard/scripts/sapoche-request.test.mts)
- [`schedule-preassign-sub.test.mts`](../../dashboard/scripts/schedule-preassign-sub.test.mts)
- [`schedule-supabase.test.mts`](../../dashboard/scripts/schedule-supabase.test.mts)
- [`scheduled-dedup.test.mts`](../../dashboard/scripts/scheduled-dedup.test.mts)
- [`scheduled-pickup-reminder.test.mts`](../../dashboard/scripts/scheduled-pickup-reminder.test.mts)
- [`sendout-split.test.mts`](../../dashboard/scripts/sendout-split.test.mts)
- [`shift-day.test.mts`](../../dashboard/scripts/shift-day.test.mts)
- [`shift-grid.test.mts`](../../dashboard/scripts/shift-grid.test.mts)
- [`shift-pattern-time.test.mts`](../../dashboard/scripts/shift-pattern-time.test.mts)
- [`shift-window.test.mts`](../../dashboard/scripts/shift-window.test.mts)
- [`smart-pool-leave.test.mts`](../../dashboard/scripts/smart-pool-leave.test.mts)
- [`smart-recheck.test.mts`](../../dashboard/scripts/smart-recheck.test.mts)
- [`smart-score.test.mts`](../../dashboard/scripts/smart-score.test.mts)
- [`snapshot-lua.test.mts`](../../dashboard/scripts/snapshot-lua.test.mts)
- [`snapshot-stamps.test.mts`](../../dashboard/scripts/snapshot-stamps.test.mts)
- [`stale-window.test.mts`](../../dashboard/scripts/stale-window.test.mts)
- [`standby.test.mts`](../../dashboard/scripts/standby.test.mts)
- [`status-payload.test.mts`](../../dashboard/scripts/status-payload.test.mts)
- [`sunday-roster-post.test.mts`](../../dashboard/scripts/sunday-roster-post.test.mts)
- [`sunday-roster.test.mts`](../../dashboard/scripts/sunday-roster.test.mts)
- [`supabase-upsert.test.mts`](../../dashboard/scripts/supabase-upsert.test.mts)
- [`tat-legs.test.mts`](../../dashboard/scripts/tat-legs.test.mts)
- [`tat-seal.test.mts`](../../dashboard/scripts/tat-seal.test.mts)
- [`thay-ca.test.mts`](../../dashboard/scripts/thay-ca.test.mts)
- [`time-formatters.test.mts`](../../dashboard/scripts/time-formatters.test.mts)
- [`traffic-color.test.mts`](../../dashboard/scripts/traffic-color.test.mts)
- [`traffic-report.test.mts`](../../dashboard/scripts/traffic-report.test.mts)
- [`unmapped-row.test.mts`](../../dashboard/scripts/unmapped-row.test.mts)
- [`unstarted-anchor.test.mts`](../../dashboard/scripts/unstarted-anchor.test.mts)
- [`vietmap-cache.test.mts`](../../dashboard/scripts/vietmap-cache.test.mts)
- [`vietmap-matrix.test.mts`](../../dashboard/scripts/vietmap-matrix.test.mts)
- [`vietqr.test.mts`](../../dashboard/scripts/vietqr.test.mts)
- [`vip-sla.test.mts`](../../dashboard/scripts/vip-sla.test.mts)
- [`window-late.test.mts`](../../dashboard/scripts/window-late.test.mts)
- [`window-time-parse.test.mts`](../../dashboard/scripts/window-time-parse.test.mts)
- [`zalo-sample-cancel.test.mts`](../../dashboard/scripts/zalo-sample-cancel.test.mts)
- [`zalo-webhook-silence.test.mts`](../../dashboard/scripts/zalo-webhook-silence.test.mts)

## Dashboard utilities

- [`backfill-pickup-events.mts`](../../dashboard/scripts/backfill-pickup-events.mts)
- [`check-master-geo.cjs`](../../dashboard/scripts/check-master-geo.cjs)
- [`cpu-profile.mts`](../../dashboard/scripts/cpu-profile.mts)
- [`distance-revalidate.mts`](../../dashboard/scripts/distance-revalidate.mts)
- [`dup-forensics.mts`](../../dashboard/scripts/dup-forensics.mts)
- [`duplicate-audit.mts`](../../dashboard/scripts/duplicate-audit.mts)
- [`export-distances.mjs`](../../dashboard/scripts/export-distances.mjs)
- [`labcenter-fill-defaults.mts`](../../dashboard/scripts/labcenter-fill-defaults.mts)
- [`late-check-cost-live.mts`](../../dashboard/scripts/late-check-cost-live.mts)
- [`make-lookup.mjs`](../../dashboard/scripts/make-lookup.mjs)
- [`master-parity.mts`](../../dashboard/scripts/master-parity.mts)
- [`master-report.mts`](../../dashboard/scripts/master-report.mts)
- [`master-transaction-check.sql`](../../dashboard/scripts/master-transaction-check.sql)
- [`metadata-refresh-db-check.sql`](../../dashboard/scripts/metadata-refresh-db-check.sql)
- [`migrate-redis.mjs`](../../dashboard/scripts/migrate-redis.mjs)
- [`note-scan.mts`](../../dashboard/scripts/note-scan.mts)
- [`note-simulate.mts`](../../dashboard/scripts/note-simulate.mts)
- [`pay-reconcile.mts`](../../dashboard/scripts/pay-reconcile.mts)
- [`persist-distances.mjs`](../../dashboard/scripts/persist-distances.mjs)
- [`pharmacy-load.mts`](../../dashboard/scripts/pharmacy-load.mts)
- [`psc-wait-calibrate.sql`](../../dashboard/scripts/psc-wait-calibrate.sql)
- [`redis-stub.mjs`](../../dashboard/scripts/redis-stub.mjs)
- [`rpc-create-probe.mts`](../../dashboard/scripts/rpc-create-probe.mts)
- [`schedule-db-check.sql`](../../dashboard/scripts/schedule-db-check.sql)
- [`sync-master.mjs`](../../dashboard/scripts/sync-master.mjs)
- [`tat-calibration.mts`](../../dashboard/scripts/tat-calibration.mts)
- [`tat-fair-start-check.mts`](../../dashboard/scripts/tat-fair-start-check.mts)
- [`tat-idle-probe.mts`](../../dashboard/scripts/tat-idle-probe.mts)
- [`validate-coords.mjs`](../../dashboard/scripts/validate-coords.mjs)
- [`validate-timeline.mjs`](../../dashboard/scripts/validate-timeline.mjs)
- [`vietmap-audit.mjs`](../../dashboard/scripts/vietmap-audit.mjs)

## MISA

- [`fetch-shifts.mjs`](../../misa-fetcher/fetch-shifts.mjs)
- [`lib/grid.mjs`](../../misa-fetcher/lib/grid.mjs)
- [`lib/leave-push.mjs`](../../misa-fetcher/lib/leave-push.mjs)
- [`lib/misa.mjs`](../../misa-fetcher/lib/misa.mjs)
- [`lib/parse.mjs`](../../misa-fetcher/lib/parse.mjs)
- [`lib/run.d.mts`](../../misa-fetcher/lib/run.d.mts)
- [`lib/run.mjs`](../../misa-fetcher/lib/run.mjs)
- [`lib/sheet-read.mjs`](../../misa-fetcher/lib/sheet-read.mjs)
- [`lib/sinks.mjs`](../../misa-fetcher/lib/sinks.mjs)
- [`scripts/leave-withdraw.test.mjs`](../../misa-fetcher/scripts/leave-withdraw.test.mjs)
- [`scripts/login-probe.mjs`](../../misa-fetcher/scripts/login-probe.mjs)
- [`scripts/overtime-approve.test.mjs`](../../misa-fetcher/scripts/overtime-approve.test.mjs)
- [`scripts/pay-period.test.mjs`](../../misa-fetcher/scripts/pay-period.test.mjs)
- [`scripts/probe-statuses.mjs`](../../misa-fetcher/scripts/probe-statuses.mjs)
- [`scripts/pt-companion.test.mjs`](../../misa-fetcher/scripts/pt-companion.test.mjs)
- [`scripts/shift-import.test.mjs`](../../misa-fetcher/scripts/shift-import.test.mjs)
- [`scripts/timesheet.test.mjs`](../../misa-fetcher/scripts/timesheet.test.mjs)

## Database

- [`consolidation.check.sql`](../../supabase/consolidation.check.sql)
- [`master_relationships.check.sql`](../../supabase/master_relationships.check.sql)
- [`migrations/20260704090000_init_config_schema.sql`](../../supabase/migrations/20260704090000_init_config_schema.sql)
- [`migrations/20260718090000_driver_shifts.sql`](../../supabase/migrations/20260718090000_driver_shifts.sql)
- [`migrations/20260812090000_tat_legs.sql`](../../supabase/migrations/20260812090000_tat_legs.sql)
- [`migrations/20260819120000_tat_daily_driver_name.sql`](../../supabase/migrations/20260819120000_tat_daily_driver_name.sql)
- [`migrations/20260819160000_tat_legs_eta_mins.sql`](../../supabase/migrations/20260819160000_tat_legs_eta_mins.sql)
- [`migrations/20260819180000_tat_legs_benchmark.sql`](../../supabase/migrations/20260819180000_tat_legs_benchmark.sql)
- [`migrations/20260819210000_tat_legs_fair_start.sql`](../../supabase/migrations/20260819210000_tat_legs_fair_start.sql)
- [`migrations/20260819220000_tat_legs_unscored.sql`](../../supabase/migrations/20260819220000_tat_legs_unscored.sql)
- [`migrations/20260905090000_driver_pay.sql`](../../supabase/migrations/20260905090000_driver_pay.sql)
- [`migrations/20260916090000_pay_days.sql`](../../supabase/migrations/20260916090000_pay_days.sql)
- [`migrations/20260918090000_pickup_setup.sql`](../../supabase/migrations/20260918090000_pickup_setup.sql)
- [`migrations/20260920090000_photo_reviews.sql`](../../supabase/migrations/20260920090000_photo_reviews.sql)
- [`migrations/20260927090000_master_client_info.sql`](../../supabase/migrations/20260927090000_master_client_info.sql)
- [`migrations/20260927091000_master_driver_roster.sql`](../../supabase/migrations/20260927091000_master_driver_roster.sql)
- [`migrations/20260928090000_master_cartrack_columns.sql`](../../supabase/migrations/20260928090000_master_cartrack_columns.sql)
- [`migrations/20260928110000_master_relationships.sql`](../../supabase/migrations/20260928110000_master_relationships.sql)
- [`migrations/20260928120000_master_rule_shift_columns.sql`](../../supabase/migrations/20260928120000_master_rule_shift_columns.sql)
- [`migrations/20260928121000_master_rule_smart_driver_column.sql`](../../supabase/migrations/20260928121000_master_rule_smart_driver_column.sql)
- [`migrations/20260928130000_master_leave_rows.sql`](../../supabase/migrations/20260928130000_master_leave_rows.sql)
- [`migrations/20260928160000_master_smart_driver_formula.sql`](../../supabase/migrations/20260928160000_master_smart_driver_formula.sql)
- [`migrations/20260929090000_master_identity_review.sql`](../../supabase/migrations/20260929090000_master_identity_review.sql)
- [`migrations/20260929091000_master_rule_edits.sql`](../../supabase/migrations/20260929091000_master_rule_edits.sql)
- [`migrations/20260929092000_master_leave_edits.sql`](../../supabase/migrations/20260929092000_master_leave_edits.sql)
- [`migrations/20260929093000_master_import_idempotency.sql`](../../supabase/migrations/20260929093000_master_import_idempotency.sql)
- [`migrations/20260929094000_master_account_report_links.sql`](../../supabase/migrations/20260929094000_master_account_report_links.sql)
- [`migrations/20260929095000_master_driver_last_online.sql`](../../supabase/migrations/20260929095000_master_driver_last_online.sql)
- [`migrations/20260930164914_road_distances.sql`](../../supabase/migrations/20260930164914_road_distances.sql)
- [`migrations/20261001120000_master_location_status.sql`](../../supabase/migrations/20261001120000_master_location_status.sql)
- [`migrations/20261003082610_master_schedule_jobs.sql`](../../supabase/migrations/20261003082610_master_schedule_jobs.sql)
- [`migrations/20261003083619_master_schedule_days_shape.sql`](../../supabase/migrations/20261003083619_master_schedule_days_shape.sql)
- [`migrations/20261003120734_master_location_metadata_refresh.sql`](../../supabase/migrations/20261003120734_master_location_metadata_refresh.sql)
- [`migrations/20261004030934_cartrack_retention_pickup_events.sql`](../../supabase/migrations/20261004030934_cartrack_retention_pickup_events.sql)
- [`migrations/20261004043318_cartrack_history_retention.sql`](../../supabase/migrations/20261004043318_cartrack_history_retention.sql)
- [`migrations/20261004134509_consolidation_read_views.sql`](../../supabase/migrations/20261004134509_consolidation_read_views.sql)
- [`migrations/20261004150942_consolidate_master_storage.sql`](../../supabase/migrations/20261004150942_consolidate_master_storage.sql)
- [`migrations/20261005074229_pickup_eta_outliers.sql`](../../supabase/migrations/20261005074229_pickup_eta_outliers.sql)
- [`migrations/20261006072222_master_removed_cartrack_clients.sql`](../../supabase/migrations/20261006072222_master_removed_cartrack_clients.sql)
- [`migrations/20261007050200_remaining_sheet_sources.sql`](../../supabase/migrations/20261007050200_remaining_sheet_sources.sql)
- [`migrations/20261007055420_shift_pattern_link_edit.sql`](../../supabase/migrations/20261007055420_shift_pattern_link_edit.sql)
- [`migrations/20261007061044_shift_sync_revisions.sql`](../../supabase/migrations/20261007061044_shift_sync_revisions.sql)
- [`migrations/20261007063500_shift_null_guards.sql`](../../supabase/migrations/20261007063500_shift_null_guards.sql)
- [`migrations/20261007070000_replace_driver_schedule.sql`](../../supabase/migrations/20261007070000_replace_driver_schedule.sql)
- [`migrations/20261008090000_pay_hours_and_corrections.sql`](../../supabase/migrations/20261008090000_pay_hours_and_corrections.sql)
- [`migrations/20261009120000_pay_daily_first_away.sql`](../../supabase/migrations/20261009120000_pay_daily_first_away.sql)
- [`migrations/20261010090000_sunday_areas_roster.sql`](../../supabase/migrations/20261010090000_sunday_areas_roster.sql)
- [`migrations/20261010100000_sunday_roster_write.sql`](../../supabase/migrations/20261010100000_sunday_roster_write.sql)
- [`migrations/20261012090000_ride_hail_trips.sql`](../../supabase/migrations/20261012090000_ride_hail_trips.sql)
- [`migrations/20261013090000_master_sync_issues.sql`](../../supabase/migrations/20261013090000_master_sync_issues.sql)
- [`migrations/20261014090000_shift_pattern_latest_save_wins.sql`](../../supabase/migrations/20261014090000_shift_pattern_latest_save_wins.sql)
- [`migrations/20261014120000_sunday_rules_write.sql`](../../supabase/migrations/20261014120000_sunday_rules_write.sql)
- [`migrations/20261016100000_pay_jobs_pickup_arrived.sql`](../../supabase/migrations/20261016100000_pay_jobs_pickup_arrived.sql)
- [`migrations/20261018100000_route_eta_into.sql`](../../supabase/migrations/20261018100000_route_eta_into.sql)
- [`migrations/20261019090000_pay_fraud_signals.sql`](../../supabase/migrations/20261019090000_pay_fraud_signals.sql)
- [`migrations/20261019120000_pay_suspect_reviews.sql`](../../supabase/migrations/20261019120000_pay_suspect_reviews.sql)
- [`migrations/20261025100000_sunday_roster_claim.sql`](../../supabase/migrations/20261025100000_sunday_roster_claim.sql)
- [`migrations/20261027100000_ao_print_history.sql`](../../supabase/migrations/20261027100000_ao_print_history.sql)
- [`migrations/20261028100000_replace_driver_shifts_once.sql`](../../supabase/migrations/20261028100000_replace_driver_shifts_once.sql)
- [`migrations/20261029100000_ao_print_rows_received_at.sql`](../../supabase/migrations/20261029100000_ao_print_rows_received_at.sql)
- [`migrations/20261103100000_client_bot_groups.sql`](../../supabase/migrations/20261103100000_client_bot_groups.sql)
- [`migrations/20261103110000_client_bots.sql`](../../supabase/migrations/20261103110000_client_bots.sql)
- [`migrations/20261106100000_labcenter_failed_jobs.sql`](../../supabase/migrations/20261106100000_labcenter_failed_jobs.sql)
- [`migrations/20261112090000_retire_missing_client.sql`](../../supabase/migrations/20261112090000_retire_missing_client.sql)
- [`migrations/20261116100000_pay_no_shift_reviews.sql`](../../supabase/migrations/20261116100000_pay_no_shift_reviews.sql)
- [`migrations/20261117100000_misa_overtime_snapshot.sql`](../../supabase/migrations/20261117100000_misa_overtime_snapshot.sql)
- [`migrations/20261120100000_replace_driver_shifts_skip_unchanged.sql`](../../supabase/migrations/20261120100000_replace_driver_shifts_skip_unchanged.sql)
- [`migrations/20261120120000_gas_km_by_driver.sql`](../../supabase/migrations/20261120120000_gas_km_by_driver.sql)
- [`migrations/20261120140000_gas_prices.sql`](../../supabase/migrations/20261120140000_gas_prices.sql)
- [`migrations/20261126100000_location_hours.sql`](../../supabase/migrations/20261126100000_location_hours.sql)
- [`migrations/20261128100000_tat_legs_idle_facts.sql`](../../supabase/migrations/20261128100000_tat_legs_idle_facts.sql)
- [`migrations/20261128110000_v_driver_start_psc.sql`](../../supabase/migrations/20261128110000_v_driver_start_psc.sql)
- [`migrations/20261130100000_parking_fee_final_submissions.sql`](../../supabase/migrations/20261130100000_parking_fee_final_submissions.sql)
- [`migrations/20261201090000_master_clients_opening_hours.sql`](../../supabase/migrations/20261201090000_master_clients_opening_hours.sql)
- [`migrations/20261208090000_shift_pattern_split_day.sql`](../../supabase/migrations/20261208090000_shift_pattern_split_day.sql)
- [`migrations/20261208120000_pay_holidays.sql`](../../supabase/migrations/20261208120000_pay_holidays.sql)
- [`migrations/20261208150000_shift_day_and_holiday_signups.sql`](../../supabase/migrations/20261208150000_shift_day_and_holiday_signups.sql)
- [`migrations/20261208190000_pay_holiday_shifts.sql`](../../supabase/migrations/20261208190000_pay_holiday_shifts.sql)
- [`migrations/20261209100000_ft_shift_plans.sql`](../../supabase/migrations/20261209100000_ft_shift_plans.sql)
- [`migrations/20261209100100_ft_shift_plans_seed.sql`](../../supabase/migrations/20261209100100_ft_shift_plans_seed.sql)
- [`migrations/20261210120000_traffic_reports.sql`](../../supabase/migrations/20261210120000_traffic_reports.sql)
- [`migrations/20261214120000_vip_clients.sql`](../../supabase/migrations/20261214120000_vip_clients.sql)
- [`migrations/20261215090000_parking_extra_visits.sql`](../../supabase/migrations/20261215090000_parking_extra_visits.sql)
- [`migrations/20261216090000_issue_reports.sql`](../../supabase/migrations/20261216090000_issue_reports.sql)
- [`pharmacy/migrations/20261207090000_pharmacy_inventory.sql`](../../supabase/pharmacy/migrations/20261207090000_pharmacy_inventory.sql)
- [`pharmacy/migrations/20261208120000_pharmacy_dav_registry.sql`](../../supabase/pharmacy/migrations/20261208120000_pharmacy_dav_registry.sql)
- [`pharmacy/migrations/20261209090000_pharmacy_vendors_imports.sql`](../../supabase/pharmacy/migrations/20261209090000_pharmacy_vendors_imports.sql)
- [`pharmacy/migrations/20261210090000_pharmacy_vendor_docs.sql`](../../supabase/pharmacy/migrations/20261210090000_pharmacy_vendor_docs.sql)
- [`pharmacy/migrations/20261211090000_pharmacy_restock.sql`](../../supabase/pharmacy/migrations/20261211090000_pharmacy_restock.sql)
- [`pharmacy/migrations/20261214090000_pharmacy_import_draft.sql`](../../supabase/pharmacy/migrations/20261214090000_pharmacy_import_draft.sql)
- [`pharmacy/migrations/20261214100000_pharmacy_shared_state.sql`](../../supabase/pharmacy/migrations/20261214100000_pharmacy_shared_state.sql)
- [`pharmacy/migrations/20261214110000_pharmacy_reg_checks.sql`](../../supabase/pharmacy/migrations/20261214110000_pharmacy_reg_checks.sql)
- [`pharmacy/migrations/20261216090000_pharmacy_dav_renewal_otc.sql`](../../supabase/pharmacy/migrations/20261216090000_pharmacy_dav_renewal_otc.sql)
- [`seed/seed_01_locations.sql`](../../supabase/seed/seed_01_locations.sql)
- [`seed/seed_02_drivers.sql`](../../supabase/seed/seed_02_drivers.sql)
- [`seed/seed_03_mappings.sql`](../../supabase/seed/seed_03_mappings.sql)
- [`seed/seed_04_leave_status.sql`](../../supabase/seed/seed_04_leave_status.sql)
- [`seed/seed_05_leave_subs.sql`](../../supabase/seed/seed_05_leave_subs.sql)
- [`seed/seed_06_scheduled_trips.sql`](../../supabase/seed/seed_06_scheduled_trips.sql)
- [`seed/seed_07_schedule_jobs.sql`](../../supabase/seed/seed_07_schedule_jobs.sql)
- [`seed/seed_08_tpl_entries.sql`](../../supabase/seed/seed_08_tpl_entries.sql)
- [`seed/seed_09_sunday_schedule.sql`](../../supabase/seed/seed_09_sunday_schedule.sql)
- [`tests/cartrack_history_retention.sql`](../../supabase/tests/cartrack_history_retention.sql)

## Workflows

- [`documentation.yml`](../../.github/workflows/documentation.yml)
- [`kiotviet-daily-report.yml`](../../.github/workflows/kiotviet-daily-report.yml)
- [`pay-reconcile.yml`](../../.github/workflows/pay-reconcile.yml)
- [`vercel-env-sync.yml`](../../.github/workflows/vercel-env-sync.yml)
- [`vercel-rotate.yml`](../../.github/workflows/vercel-rotate.yml)

## Workflow scripts

- [`vercel-accounts.mjs`](../../.github/scripts/vercel-accounts.mjs)
- [`vercel-env-sync.mjs`](../../.github/scripts/vercel-env-sync.mjs)
- [`vercel-rotate.mjs`](../../.github/scripts/vercel-rotate.mjs)
- [`vercel-rotate.test.mjs`](../../.github/scripts/vercel-rotate.test.mjs)
