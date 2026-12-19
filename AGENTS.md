# Shared instructions for Fleet Auto-Assign

This file applies across the repository. Use [README.md](README.md) for the layout and [the handbook](docs/handbook/features.md) to find a feature by English or Vietnamese name. No particular assistant, plugin or MCP server is required.

## Required reading before work

Every new or resumed agent must first run `node scripts/agent-start.mjs` from the root and read its output. It prints this file, [README.md](README.md) and [the feature guide](docs/handbook/features.md). If output is truncated, read the files directly. Read the relevant [architecture](docs/handbook/architecture.md), [operations](docs/handbook/operations.md) and any task handoff before editing or running other project commands.

**Before the first edit**, tell the user the branch, short commit, guide version printed by the command, and one rule relevant to this task. If the command is unavailable, read the three files directly, state the limitation and never guess the version. Verify the checkout if a required file is missing. Repeat the check after switching worktrees or receiving a handoff.

1. Check `git status --short --branch`, `git log -1 --oneline` and `git worktree list`. Preserve existing edits and work in the intended checkout. A local branch, a release worktree and the deployed revision can differ.
2. From the root run `node scripts/repo-map.mjs --find <term>`, for example `--find cham-cong`. See the [catalog](docs/handbook/catalog.md) for exact page, route, library, migration and test paths. Verify behavior from the current handler, callers and tests. Earlier notes contain retired Sheet and browser-polling flows.
3. Trace the change through UI → API → library → storage or external service. Check [architecture](docs/handbook/architecture.md) for dispatch, jobs and caches, [operations](docs/handbook/operations.md) for setup and deployment, and [PRODUCT.md](PRODUCT.md) for UI work.

## Where to edit

- `dashboard/` is the Next.js App Router application (React, TypeScript). `@/` maps to `dashboard/src/`. Pages and handlers live in `app/`, shared UI in `components/` and business logic in `lib/`. `auto_assign_source_code/` contains older copies.
- `misa-fetcher/` has a separate npm package and a shared browser runner imported by the dashboard. Check both consumers when changing it.
- `supabase/migrations/` and `supabase/pharmacy/migrations/` target different databases. Check schema changes against the correct project. Keep service credentials server-side.
- For new dashboard-only routes update the literal matcher in [proxy.ts](dashboard/src/proxy.ts) and [admin-gate.test.mts](dashboard/scripts/admin-gate.test.mts). Review separate driver, sales, webhook and cron guards in the handlers.

## Rules to preserve

- All business dates use `Asia/Ho_Chi_Minh`. Use [time.ts](dashboard/src/lib/time.ts). Treat timezone-free Cartrack timestamps as Vietnam time.
- For open jobs, trust `delivery_driver_id` over inconsistent statuses 2 and 4. Fetch the scheduled day using `scheduled_delivery_ts`. Filtering by creation date loses parked and planned jobs.
- [The engine](dashboard/src/lib/assign.ts) runs server-side via `assign/cron` and the first cycle on arm. Preserve locks, holds and idempotency. Direct `POST /api/assign` can change real jobs. Some GETs also write. Localhost and `env=uat` do not guarantee integration isolation.
- Configuration comes from Supabase master rules with process and Redis caches. Preserve ID/revision checks, cache invalidation, Sunday area resolution and leave suppressions. PSC routes and hours live in `psc-routes-data.ts`. Third-party choices come from `master_tpl_entries`.
- Preserve PSC tỉnh and other duplicate exemptions. Check `isDuplicateExemptJob` and the separate creation guards. Keep `PSC_TINH_LABEL` in `psc-config.ts`. Fleetweb rejection and optimization require `CARTRACK_WEB_PASS`.
- Recurring failures go in `failedJobs` via `setCycleSnapshot` and `LOG_DROP_PATTERNS` in `smart-log-kv.ts`. Keep one-off action errors in the rolling log.
- Use mocks for routine checks. Keep secrets, raw API responses, personal records and local browser state out of diffs and handoffs. Run live assignments, imports, notifications, migrations and releases only within the requested scope.

## Checks and handoff

Run dashboard commands from `dashboard/`. Use `npm ci` for a clean install, `npm run dev` for local development and `npm run lint` for ESLint. Run relevant focused tests under `dashboard/scripts/` or `misa-fetcher/scripts/` per their headers. See [test examples](docs/handbook/operations.md#tests). There is no combined test command.

**Always run `npm run build` from `dashboard/` before pushing.** A push to `master` deploys via GitHub → Vercel. Never run `npx vercel --prod` directly or combine a normal push with `deploy.sh`. Check the [release notes](docs/handbook/operations.md#release-and-automation) before considering any fallback.

## Documentation before handoff

1. Review the diff and `git status --short`. Update the relevant [handbook pages](docs/handbook/operations.md#maintaining-the-handbook) in the same change when behavior, routes, data ownership, setup, tests or deployment change. Check specialist references too. Document durable decisions once and link to them from the assistant entry points.
2. Run `node scripts/repo-map.mjs --check` from root for the working tree. When preparing a commit, stage only the intended source and written guide changes. Run `node scripts/repo-map.mjs --write --staged`, review the catalog diff, stage the catalog and run `node scripts/check-docs.mjs`. Follow [documentation checks](docs/handbook/operations.md#documentation-checks) for partial commits. Never stage another agent's work to satisfy a check.
3. Use the [handoff template](docs/handbook/handoff.md) to report decisions, changed paths, checks, outstanding risks and what remains local. Include which docs changed or why the existing docs still apply.
