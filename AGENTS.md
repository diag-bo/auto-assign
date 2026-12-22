# Fleet Auto-Assign: shared instructions

For every assistant (Claude, Codex and others). Claude reads this through [CLAUDE.md](CLAUDE.md). **This file is loaded on every task, so keep it short:** one line per rule, with its reason. Detail belongs in the [handbook pages](#where-the-detail-lives), read only when a task touches that area.

## What this is

A dispatch service for Diag's sample-transport fleet in Ho Chi Minh City. It assigns Cartrack delivery jobs to drivers from config rules in Supabase. The same app serves branch bookings (/qr, /psc-tinh), driver attendance, leave, shifts, TAT, part-time pay and the pharmacy tools. Operator labels are Vietnamese.

## Where to edit

- `dashboard/` is the app: Next.js 16 App Router, React 19, TypeScript, deployed to Vercel. `@/` maps to `dashboard/src/`. Pages and handlers in `app/`, shared UI in `components/`, logic in `lib/`. `auto_assign_source_code/` holds old copies and is not used.
- `misa-fetcher/` is a separate npm package, also imported by the dashboard. Check both consumers when changing it.
- `supabase/migrations/` and `supabase/pharmacy/migrations/` target different databases.
- Commands run from `dashboard/`: `npm ci`, `npm run dev`, `npm run lint`, `npm run build`. Focused tests live in `dashboard/scripts/` and `misa-fetcher/scripts/`, each with its run command in its header. There is no combined test command.

## Hard rules

### Production and money

1. **Never deploy from the command line** (`npx vercel --prod`, `./deploy.sh`). A push to `master` already deploys through GitHub → Vercel. A CLI deploy from `dashboard/` creates an orphan project, and the old script targets a retired account.
2. **Run `npm run build` in `dashboard/` before every push.** Master is production and Vercel runs the same build: if it fails locally, it fails live.
3. **No writes to live Cartrack or Labcenter unless the user asks.** Those are real jobs, drivers and customer records. `POST /api/assign` moves real jobs, some GET routes also write, and localhost or `env=uat` is not a sandbox.
4. **Never replace TAT history (`/api/tat/archive` backfills, deletes on `tat_legs`) unless asked.** It replaces a whole day of records.
5. **After pushing, stop.** Do not check production or watch the deploy. Every probe spends the 4 hours of monthly CPU each free Vercel account gets.
6. **Never add a second schedule** for work that rides the engine's cron: TAT seal, pay archive, failed-delivery alerts, Sunday posts, the daily KiotViet report. A second trigger doubles the work and the Zalo posts, and burns CPU.
7. **App settings live in GitHub secrets, never on one Vercel account.** The domain rotates across four accounts and the env sync overwrites them. One account with a different login broke every AO lookup on 2026-11-09.
8. **Code that calls its own site uses `SELF_URL`, never a fixed host.** The domain moves between accounts.
9. **The morning sync never chains more than 2 calls to itself.** Vercel refuses longer chains (508), which is how MISA leave silently stopped being written from 16/10.
10. **Every new API route is either behind the dashboard sign-in (the matcher in `dashboard/src/proxy.ts`) or listed as open in `dashboard/scripts/admin-gate.test.mts`.** Otherwise dispatch data is public. The test fails on a route in neither.
11. **No secrets, raw API answers or personal records in commits.** The repository is public.

### Working in the repository

12. **Other sessions edit the same folder at the same time.** Stage only the files you wrote, by name, never `git add -A` or `git add .`. Otherwise you ship someone's half-finished work to production. To isolate work, use a worktree with its own `npm ci`, never one that links the main `node_modules`.
13. **Never start `dashboard/scripts/redis-stub.mjs`.** It silently changes what every local dev server sees, outlives the session, and gives false results. Say what could not be verified instead.
14. **Never propose paid plans or paid APIs.** Work within the free tiers.

### Code traps

Full text and the incidents behind them: [footguns](docs/handbook/footguns.md).

15. **A job is assigned when `delivery_driver_id` is set, whatever its status says.** Cartrack's status lags, and manual assignments got re-flagged every cycle.
16. **Pick the dispatch day by `scheduled_delivery_ts`, not creation time.** Creation time loses parked and planned jobs.
17. **All dates are `Asia/Ho_Chi_Minh`, through `lib/time.ts`.** Cartrack timestamps carry no timezone.
18. **Config records are matched by id plus revision, never by row number.** A stale screen would otherwise overwrite the wrong rule.
19. **Never send `customer_name` to Cartrack, only `customer_id`.** A stale name diverges from the customer record.
20. **Never edit stops through the `delivery_update_job` RPC; use the REST PUT.** The RPC is a full replace and wipes the drivers' proof-of-delivery steps without any error. Only exception: `lib/exact-pickup.ts` ("Hẹn giờ"), which echoes every field and reads the job back.
21. **Rank drivers from where they have been, not where they are due, and by our own measured ride minutes, not the map providers' ETAs.** Both caused wrong winners (27/08, 14/12).
22. **The stop-note safe-list matches the whole note exactly, stops at 19:30, and never promotes a sentence by itself.** The words around a safe sentence are the instruction, and a wrongly promoted sentence can never be demoted.
23. **Distance providers run in a fixed order (VietMap, Goong, second Goong), and a cached distance is never asked again.** Daily caps and per-request billing.
24. **TAT legs and pay jobs measure different things.** Never "fix" one to match the other.
25. **MISA overtime approval is sent once and never retried. The MISA shift push only touches months that have not started.** A blank cell in the push clears that day in MISA.

## Where the detail lives

| Page | What is in it |
| --- | --- |
| [Feature guide](docs/handbook/features.md) | Find a screen, API, library and test by English or Vietnamese name |
| [Footguns](docs/handbook/footguns.md) | The traps above in full, with incidents and tests |
| [Dispatch](docs/handbook/dispatch.md) | Engine data flow, sign-in, shared libraries, config rule fields, PSC closing hours, gaps and overlaps |
| [API routes](docs/handbook/api-routes.md) | Behaviour notes per route |
| [Data and leave](docs/handbook/data-and-leave.md) | Which Supabase table holds what; leave, MISA rows, suppressions, resignations |
| [Environment](docs/handbook/environment.md) | Every environment variable and what it switches |
| [Deploy and CPU](docs/handbook/deploy-and-cpu.md) | Push-to-deploy, account rotation, env sync, the CPU budget trace (check it before trimming anything) |
| [Architecture](docs/handbook/architecture.md), [operations](docs/handbook/operations.md) | Caches, background tasks, setup, tests, workflows |
| [Dispatch rules](docs/business-rules.md), [TAT](docs/driver-tat.md), [pay](docs/handbook/driver-pay.md), [Cartrack API](docs/cartrack-api.md) | Domain references |
| [Handoff template](docs/handbook/handoff.md) | When passing work to another assistant |

## When you change something

Update the handbook page for that area in the same change when behaviour changes. A new hard rule gets one line here with its reason; its story goes in the handbook. Nothing checks this automatically.
