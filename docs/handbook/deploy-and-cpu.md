# Deploy, account rotation and CPU budget

[Shared instructions](../../AGENTS.md) · [Feature guide](features.md)

Moved verbatim from CLAUDE.md on 2026-12-21. Read it when a task touches this area; the one-line rules are in AGENTS.md.

## Standard deploy — just push to `master`

```bash
# From repo root:
git add <files>
git commit -m "..."
git push origin master
```

The **GitHub→Vercel integration auto-deploys `master` to production** within ~2 minutes of the push. That push is the whole deploy — do not also run `./deploy.sh`, or you get two redundant builds of the same commit (one CLI `>_`, one git `-o-`). Always run `npm run build` from `dashboard/` before pushing (Vercel runs the same build).

**Never run `npx vercel --prod` directly.** The historical `./deploy.sh` fallback targets the root account A project described here as retired. Verify the current project and account before considering any fallback. See [release and automation](operations.md#release-and-automation).

Production URL: **https://diag-logistics.vercel.app** — the one address every link,
QR code, Zalo hook and cron job uses. It is a *movable* address that **rotates across
five Vercel Hobby accounts**, round-robin, 8 days each (C `auto-assign` in team diag4 /
`auto-assign-six.vercel.app`, D `auto-assign` in team diag-bo2 /
`auto-assign-eta.vercel.app`, B `auto-assign-b` / `auto-assign-b.vercel.app`, A `diag-logistics` / `account-1a.vercel.app`,
E `auto-assign` in team logisitcs / `auto-assign-tau.vercel.app`),
so no account reaches its monthly CPU limit. A turn is 8 days of HOLDING the domain
(measured from when it was added to the project), not calendar dates, and a paused
account is skipped — so the healthy ones share the load evenly. The engine runs on a
fixed beat, so days held is runs done. The repo lives at github.com/diag-bo/auto-assign (transferred 2026-11-07):

- **`.github/workflows/vercel-rotate.yml`** runs every 5 minutes and moves the domain to the
  next healthy account once the holder's turn is up (planned moves 00:00–04:59 VN), or
  off a paused account once four checks in a row, 10 seconds apart, have failed
  and the live address itself doesn't answer either (one lost request must not move the
  site by day). An account lacking a `master` commit older than 30 minutes
  gets no planned turn (a `::warning::` in the run names it; B put weeks-old code live on
  2026-12-21); it is still used if the holder is paused and nothing newer is up, and a move
  by hand is never blocked. Order and project names: `ACCOUNTS` in `.github/scripts/vercel-accounts.mjs`.
  Run it by hand with `to` = A/B/C/D/E for an emergency move. Tokens: GitHub secrets
  `VERCEL_TOKEN_A/B/C/D/E`. Off until the repo variable `VERCEL_ROTATE` is `on`.
- **What starts it every 5 minutes is cron-job.org** (job "Vercel rotation check", since
  2026-12-30): a POST to the workflow's `dispatches` endpoint with a fine-grained GitHub
  token (owner diag-bo, this repo only, Actions read and write). GitHub's own `*/5`
  schedule stays as a fallback, but it really fired only every 3 to 10 hours. If the runs
  thin out to that, the token was revoked or expired: make a new one and paste it into the
  job. Free only while the repo is public: private, it would use about 8,600 Actions
  minutes a month.
- **B's old project (`auto-assign` / `diag-bo.vercel.app`) is retired** since 2026-12-30 and
  stays on old code: never point a ping, a link or the domain at it. It stopped building
  pushes after 2026-08-22; its Git link still names the repo's owner from before the 2026-11-07 transfer
  (likely cause, not proven). `auto-assign-b`, linked to the current owner, does.
- **The engine follows the domain.** A cron ping that arrives on diag-logistics runs
  the engine. The code also accepts a backup ping on an account's OWN address, which idles
  while the domain is being pinged and takes over when it is not (`primaryAlive`), but none
  is set up in the cron-job.org account checked on 2026-12-30: if the holder is paused, the engine waits
  for the rotation to move the domain. No per-account setting — all accounts carry
  identical environments.
- **Environment variables live in GitHub, as repo secrets of the same name** — the one
  copy that doesn't move when the accounts do. `.github/workflows/vercel-env-sync.yml`
  writes every one to EVERY account (overwriting what each had) and redeploys; no
  account is a template. Never edit a setting on one Vercel account: the next sync
  overwrites it, and until then that account differs. Why: on 2026-11-09 D, rotated in
  that morning, carried a valid but wrong Labcenter receptionist login (the
  delivery-admin account) and every AO lookup 403'd. Workflow-only secrets
  (`VERCEL_TOKEN_*`, `VERCEL_HOOK_*`, `SHEET_WEBAPP_*`, `GOONG_API_KEY_2`) are excluded by name in the
  script. GitHub holds EVERY app setting; one it doesn't hold yet is left as each
  account has it, listed, and turns the dry run red. Every run also asks each serving account
  what it is RUNNING (`/api/env-fingerprint`: HMAC fingerprints keyed with
  `CRON_SECRET`, never values) and lists every value that differs from GitHub's. A dry
  run goes red whenever anything needs doing.
- **`.github/workflows/redis-backup-check.yml`** writes one key to each backup Redis
  (`KV_REST_API_URL_2`, `_3`) every Monday and Thursday, and emails `ALERT_EMAIL_TO` if one
  stops answering. The app switches to a backup only when the main database is full and does
  not skip one that is gone; on 2026-12-30 both turned out to have vanished unnoticed.

Code that calls its own site uses `SELF_URL` (`lib/self-url.ts`), never a fixed host.

`.github/workflows/kiotviet-daily-report.yml` is
`workflow_dispatch`-only (manual run + `dry_run` toggle, no `schedule:`). The actual
16:00 Asia/Ho_Chi_Minh trigger is a **cron-job.org** ping at `GET
/api/zalo/daily-report` — same mechanism as the `/api/assign/cron` engine, chosen
because GitHub's own `schedule:` trigger is best-effort and was observed firing
~85 minutes late. Keep the schedule in exactly one place (cron-job.org) or the
report goes out twice; do not re-add `schedule:` to the workflow file.

## Vercel CPU budget — the trace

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
- Leave follows changes, not a clock (2026-12-30). The status poll carries the leave
  stamp (`leaveGen`, in the same MGET as the switch, so no extra Redis command) and the
  dashboard re-reads /api/leave-status only when it moved, or after 30 min on returning to
  the tab (was 5 min). A dashboard left open now shows a newly filed leave within one
  poll; before, not until someone switched tabs and back. A write re-reads once, week
  grid included (`picked`), where it was two or three requests. The route reads its
  sources side by side and the rules once per tab, not per date.
- /qr's driver list keeps its 2 h CDN copy, but a leave or route change drops it at once
  (`lib/psc-cache.ts`, cache tags, free on Hobby): a leave only for the branches that
  driver works at, a rule or Sunday roster for all. The cost is one rebuild per dropped
  branch, when that branch next opens the page (2026-12-30).
