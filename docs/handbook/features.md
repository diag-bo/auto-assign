# Feature guide

[Home](../../README.md) · [Architecture](architecture.md) · [Operations](operations.md)

Find the operator's term below, then follow the row from left to right. UI names without a slash live in [components](../../dashboard/src/components/). For an API such as `assign/held` open `dashboard/src/app/api/assign/held/route.ts`. Logic names refer to [lib](../../dashboard/src/lib/). Test names omit `.test.mts`, `.test.cjs`, `.test.mjs` or `.test.sql`. List them with `git ls-files dashboard/scripts`. The tests are starting points, not a coverage guarantee.

## Dispatch and setup

| Screen or problem | API under `/api/` | Logic to trace | Example checks |
| --- | --- | --- | --- |
| Sign-in, dashboard access | `dashboard-login` and [proxy matcher](../../dashboard/src/proxy.ts) | `admin-session`, `sales-session`, `labcenter` | `admin-gate` |
| Điều phối, start/stop, activity log | `assign/arm`, `assign/cron`, `assign/status`, `assign/log` | `auto-arm`, `run-cycle`, `smart-log-kv` | `standby`, `status-payload`, `engine-trial` |
| Cần xử lý, wrong driver or missed pickup | `assign/status`, `admin/assign` | `assign`, `fixed-driver`, `leave-config`, `job-filters` | `dropoff-routing`, `window-late`, `late-alert-stamp` |
| Notes and duplicate bookings | `assign/held`, `assign/note-list`, `psc-assign` | `job-filters`, `psc-dup`, `smart-log-kv` | `note-whitelist`, `duplicate-guards` |
| `/smart-assign` and live ranking | `smart-assign` and armed cycle | `assign`, `smart-rank`, `smart-recheck` | `smart-pool-leave`, `unstarted-anchor`, `smart-recheck` |
| `/distance-checking` and route estimates | `distance-checking`, `geo/*` | `distance-cache`, `distance`, `vietmap` | `distance-chain`, `distance-persistence`, `vietmap-matrix` |
| Job admin, change drop-off, batches | `admin/*` | `cartrack`, `batch-lookup`, `geofence-bypass`, `ride-hail` | `change-dropoff`, `batch-lookup`, `ride-hail` |
| Báo lỗi, `/picture` proof of delivery | `admin/issue-reports`, `admin/photo-review` | `issue-report`, `photo-review`, `cartrack-files` | `issue-report`, `photo-review` |
| Gửi qua Grab (requests, status, the phone that orders) | `admin/grab`, `admin/grab/phone` | `grab-request`, `d001-receivers`; phone: `scripts/grab-phone/` | `grab-request`, `grab-phone/match.test.sh`, `grab-phone/lib.test.sh` |
| Khách VIP, failed delivery notifications | `admin/vip-clients`, `admin/labcenter-failed` | `vip-sla`, `vip-lab` (PSC → lab), `labcenter-failed`, `assign` | `vip-sla`, `vip-lab`, `labcenter-failed` |
| Yêu cầu Sapoche and bus parcels | `admin/sapoche-request`, `admin/bus-parcel` | `sapoche-request`, `bus-parcel`, `psc-config` | `sapoche-request`, `bus-parcel` |
| Morning release, smart scores, refresh timing | `assign/cron`, `assign/status` | `early-dispatch`, `auto-arm`, `smart-rank`, `poll-schedule` | `early-dispatch`, `smart-score`, `poll-schedule` |
| Master Client Info, `/locations`, drivers | `master-client-info/*`, `customers`, `drivers`, `driver-list` | `master-profile`, `master-store`, `master-sync`, `master-public` | `master-profile-edit`, `master-reconcile` |
| Config browser, to-dos, gaps and overlaps | `config/rows`, `config/todo`, `config/save-batch` and individual edits | `master-config-actions`, `config-row-match`, `config-audit`, `config-gen` | `config-cache`, `config-batch`, `coverage-gaps` |
| Lịch Chủ nhật, Sunday areas and publication | `config/sunday-rules`, `sunday-roster/*`, `sunday-schedule` | `sunday-roster`, `sunday-roster-post`, `sunday-roster-zalo` | `sunday-roster`, `sunday-roster-post` |
| Lịch cố định, release or cancel scheduled work | `schedule-job/*` | `master-schedule`, `schedule-job`, `scheduled-dispatch`, `scheduled-pickup-cancel` | `schedule-preassign-sub`, `schedule-supabase`, `scheduled-dedup`, `early-pickup-cancel` |
| Pickup ETA and lab arrival | `pickup-setup`, `labcenter/eta-sync` | `pickup-setup-auto`, `eta-sync`, `batch-arrival` | `pickup-setup`, `batch-arrival` |

## Booking and staff tools

| Page or panel | API under `/api/` | Logic to trace | Example checks |
| --- | --- | --- | --- |
| `/qr/[code]`, `/qr-preview`, pickup and delivery | `qr-preview`, `psc-assign/*`, `psc-delivery` | `qr-client.tsx` beside the page, `fixed-driver`, `day-snapshot`, `three-pl-handoff`. Trip cards: open trips newest request first, chip "Chuyến HH:MM", tag icon = samples vs KQ/VT only, "Chờ lấy" while other stops come first, the wait box replaces the step bar, the on-the-road line flows (`.trip-flow`). No helper lines | `booking-auto-assign`, `psc-driver-choices`, `snapshot-stamps` |
| Giao Nhận Mẫu, today's or tomorrow's branch roster | `psc-drivers` | `psc-drivers.tsx` beside the QR page, `psc-roster`, `psc-roster-clock` (client-side clock), only rules that pick up at the PSC, `day-config`, `leave-config` | `psc-roster` |
| Branch driver picker and manual reassignment | `psc-assign/reassign`, `location-jobs` | `psc-driver-choices` offers active drivers configured for the route, those on shift at the request time first, with a driver on leave replaced by the substitute. POST rebuilds the list and refuses a pick no longer on it or a trip already collected. When every rostered driver is on leave the branch still books normally; the page then asks whether to send the trip by Grab, pick a driver, or wait for dispatch (user, 2026-12-25). Nothing goes to Grab until they confirm. | `psc-driver-choices` |
| Batch → chuyến replay, automatic PSC bookings, QR wait | `admin/batch-trips` for replay, `psc-assign` for booking | `batch-trip-engine`, `batch-trips`, `psc-wait`. A trip requested after the driver finished at the branch is `returning`, not "here": the earlier run's drop-off comes first | `batch-trips`, `psc-wait` |
| Sendout via hub, GPS completion of returns | Dispatch cycle | `sendout-split`, `return-autocomplete`, `kqvt` | `sendout-split`, `return-autocomplete` |
| `/psc-tinh/[code]`, `/danang`, provincial transport | `psc-tinh`, `psc-routes` | `psc-config`, `psc-routes-data`, `psc-tinh-time`, `danang` | `psc-tinh-time`, `danang`, `3pl-mappings` |
| PSC closing, intermediate and return trips | Dispatch cycle | `psc-closing`, `via-legs`, `return-trips`, `return-suppress` | `psc-closing`, `return-psc-exclusions`, `return-shift-window` |
| `/ao`, printed handovers, KQ/VT | `ao/*`, `labcenter/orders`, `kqvt/*` | `handover`, `ao-print-draft`, `kqvt` | `ao-print-draft`, `handover-remark`, `kqvt` |
| `/corp`, `/ndtp`, `/audit` | `corp`, `ndtp`, `audit` | `pickup-trips`, `corp`, `ndtp`, `diag-locations` | Check create/cancel guards in each handler |
| `/sales`, client details and cancellations | `sales/*`, `customers`, `labcenter/client` | `sales-tool.tsx`, `sales-session`, `location-hours`, `job-filters` | `location-hours`, `labcenter-auth` |
| Nhận Việc, Chấm công, `/cham-cong/tap` | `driver-auth`, `driver-jobs`, `cham-cong`, `cham-cong/tap` | `driver-session`, `cham-cong-geo`, `cham-cong-places`, `cham-cong-state` | `cham-cong-places`, `cham-cong-tap` |
| Báo kẹt xe, `/cham-cong/ket-xe` | `traffic-report` | `traffic-report`, `traffic-color` | `traffic-report`, `traffic-color` |
| Đơn Nghỉ, retraction and cover | `nghi-phep/mine`, `leave-status` | `leave-retract`, `driver-duty`, `thay-ca-reconcile` | `leave-retract`, `driver-duty` |
| Ca làm từ Fleet (formerly Lịch ca năm), MISA file import and punch log | `ft-plan`, `ft-plan/misa`, `admin/misa-checkins` | `ft-plan-store`, `ft-plan-alerts`, `misa-native`, `misa-open` | `ft-plan`, `misa-open`, MISA `shift-import` |
| Ngày lễ and split shifts | `pay/holidays`, `pay/me/holiday`, `driver-shifts` | `holidays`, `shift-day`, `pay-days` | `shift-day`, `pay` |
| Nghỉ phép, Thay ca, shift grid | `nghi-phep`, `leave-status/*`, `driver-shifts`, `shift-grid` | `master-leave`, `leave-suppression`, `pt-companion`, `thay-ca`, `shift-window`, `driver-duty` (card PSCs: where a rule picks up, if a PSC, plus where it delivers), `leave-shift` (card time = the shift on Bảng ca), `duty-label` (route hours: on hover, or on the row when Bảng ca has no shift); a person off on FT and PT is one line in Cần xử lý (`uncoveredItems`), saved to both records in turn | `leave-split`, `leave-suppression`, `thay-ca`, `driver-shifts` |
| Đồng Bộ Thông Tin, MISA and overtime | `morning-sync`, `misa-sync/*`, `overtime/*` | `misa-native`, `misa-sync`, [shared runner](../../misa-fetcher/lib/run.mjs), `overtime-review` | `misa-native`, `misa-cron`, `overtime`, [MISA tests](../../misa-fetcher/scripts/) |
| Hiệu Suất, idle time | `tat/*`, `idle/team` | `tat`, `tat-today`, `tat-archive`, `idle` | `tat-legs`, `tat-today`, `tat-seal`, `idle` |
| Lương, Thu Nhập, corrections, fuel and parking | `pay/*`, `parking-fee` | `pay`, `pay-days`, `pay-corrections`, `pay-compare`, `gas-allowance`, `parking-fee` | `pay`, `pay-period`, `pay-compare`, `gas-allowance`, `parking-fee` |
| `/pharmacy` and `/pharmacy/gia`, drug registry and pricing | `pharmacy/drugs`, `pharmacy/dav-registry/*`, `pharmacy/reg-audit`, `pharmacy/kiotviet` | `pharmacy-catalog`, `pharmacy-decree163`, `pharmacy-pricing`, `kiotviet-drug` | `pharmacy-catalog`, `pharmacy-decree163`, `pharmacy-reg-audit`, `kiotviet-drug` |
| Thuốc mới, TPCN and TBYT import pricing | `pharmacy/kiotviet`, `pharmacy/imports` | `pharmacy-import`, `kiotviet-drug`. Check the item kind before applying drug pricing. | `pharmacy-import`, `kiotviet-drug` |
| Thuốc mới: Zalo, email and ERP file per vendor | `pharmacy/vendors` | `pharmacy-vendor-message`, `pharmacy-import`. Opens the message for a person to send; never sends. | `pharmacy-vendor-message`, `pharmacy-import` |
| Vendors, documents, invoices and shared drafts | `pharmacy/vendors`, `pharmacy/vendor-docs/*`, `pharmacy/imports`, `pharmacy/import-draft`, `pharmacy/shared` | `pharmacy-import`, `pharmacy-shared`, `pharmacy-vendor-docs` | `pharmacy-import`, `pharmacy-import-draft`, `pharmacy-vendor-docs`, `pharmacy-shared` |
| Tồn kho: look up stock, SĐK and hoạt chất by code, name, ingredient or SĐK | `pharmacy/products` | `pharmacy-stock`, `kiotviet`. Live KiotViet read per opening; searched in the browser. | `pharmacy-stock` |
| Chụp hộp: box photos to read the SĐK | `pharmacy/box-photos` | `pharmacy-box-photos` | `pharmacy-box-photos` |
| Restock, order files and stock sync | `pharmacy/restock`, `pharmacy/orders/*` | `pharmacy-restock`, `pharmacy-order-xlsx`, `pharmacy-sync` | `pharmacy-restock` |
| Doanh thu, Zalo revenue and doctor reports | `pharmacy/login`, `pharmacy/revenue-report`, `pharmacy/revenue-stats`, `zalo/daily-report`, `zalo/webhook` | `pharmacy-session`, `pharmacy-revenue`, `pharmacy-sales`, `pharmacy-items`, `pharmacy-split`, `pharmacy-doctors`, `kiot-bot` | `pharmacy-revenue`, `pharmacy-doctors`, `pharmacy-split` |
| Zalo messages, client bots and logistics reporting | `zalo/*`, `client-bots/*` | `client-bot-actions`, `daily-report`, `zalo` | `zalo-webhook-silence`, `zalo-sample-cancel`, `daily-report` |

## Finding a new feature

Run these from the root. The first lists the feature's files. The next two find the UI caller and the relevant rule even if they live in differently named files.

```sh
git ls-files dashboard | grep -i cham-cong
git grep -n -F "/api/cham-cong/tap" -- dashboard/src
git grep -n -F "coverPlaceIds" -- dashboard/src dashboard/scripts
```

**Revision matters.** To inspect another locally available revision without changing files, use `git ls-tree -r --name-only <revision> -- dashboard/src/app`. For the history of a decision, use `git log -p -- dashboard/src/lib/early-dispatch.ts` or substitute the affected file.

## Further reading

- [Product brief](../../PRODUCT.md) for UI priorities, language and accessibility.
- [Cartrack protocol notes](../cartrack-api.md), [TAT methodology](../driver-tat.md) and [log formats](../log-templates.md) for domain detail. Check current wrappers, parser and tests before changing behavior.
- [Claude notes](../../CLAUDE.md) include detailed leave, pay, timing, dispatch and deployment decisions. Tool-specific instructions belong to their respective clients.
- [Troubleshooting](../agent-notes.md), [dispatch decisions](../business-rules.md) and [driver pay](driver-pay.md) for recurring operational questions.
- [Sheet retirement](../google-sheet-inventory.md), [Supabase cutover](../non-sunday-supabase.md) and [consolidation report](../../reports/supabase-consolidation-applied-2026-10-04.md) explain why names such as “row” and “sheet” survive in the code.
