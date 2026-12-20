# Operations and verification

[Home](../../README.md) · [Architecture](architecture.md) · [Features](features.md) · [Handoff](handoff.md)

## Local setup

There are two npm packages. Run commands in the package that owns the code. Use a supported Node version satisfying the [dashboard lockfile](../../dashboard/package-lock.json) and the dependencies you run. Next.js 16.1.6 requires Node 20.9 or later. The repository map uses only Node built-ins and Git.

| Directory | Commands and effect |
| --- | --- |
| Root | `git status --short --branch`, `git worktree list`, `node scripts/repo-map.mjs --find <term>`. No root npm install. |
| [dashboard](../../dashboard/) | `npm ci` for a clean install, `npm run dev` for localhost:3000, `npm run lint` for ESLint, `npm run build` for a production build, `npm start` to serve that build. |
| [misa-fetcher](../../misa-fetcher/) | `npm ci` for the standalone package. Read [the CLI](../../misa-fetcher/fetch-shifts.mjs) before running it. `npm run dry-run` can still log in and read external systems. `npm run fetch` can write shifts and leave. |

Keep the sibling packages together. The dashboard traces files from the repository root and imports the shared MISA runner. Browser dependencies are declared separately for Vercel and the standalone CLI. See [next.config.ts](../../dashboard/next.config.ts), [misa-native.ts](../../dashboard/src/lib/misa-native.ts) and [the CLI notes](../../misa-fetcher/README.md).

Refresh dependencies when the lockfile changes. The dashboard now includes `exceljs` for workbook generation and `modern-screenshot` for capturing issue reports. A cold production build needs network access for Inter in [layout.tsx](../../dashboard/src/app/layout.tsx). A font download failure occurs before TypeScript verification.

## Configuration

For local integration work, copy [dashboard/.env.example](../../dashboard/.env.example) to `dashboard/.env.local` only if absent. The CLI uses [misa-fetcher/.env.example](../../misa-fetcher/.env.example) and its own ignored `.env`. Restart the dev server after changing settings. Templates are partial. Check the consumer on your branch for exact requirements.

| Integration | Names and checks |
| --- | --- |
| Cartrack | `CARTRACK_AUTH` for REST, optional `CARTRACK_COOKIE`, `CARTRACK_WEB_PASS` for Fleetweb. Check the corresponding `_UAT` variables in `cartrack.ts`. `CARTRACK_REJECT_PROXY_DRIVER_ID` is the duplicate rejection proxy. |
| Dispatch | `CRON_SECRET` protects scheduled calls and supports continuations. Check each handler for behavior if missing. `SMART_RECHECK` defaults to live reassignment. `ROUTE_OPTIMIZE_PILOT` scopes optimization. |
| Sessions | Configure `DRIVER_SESSION_SECRET`. Driver, admin and sales session helpers can fall back to `CARTRACK_WEB_PASS`. Keep signing secrets server-side. |
| Fleet database | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. The URL can fall back to `NEXT_PUBLIC_SUPABASE_URL`. Service-role keys bypass row-level security. Never expose them in browser code or public variables. |
| Pharmacy database | `PHARMACY_SUPABASE_URL` and `PHARMACY_SUPABASE_SERVICE_ROLE_KEY`. Confirm which database owns the table before applying SQL. |
| Redis | `KV_REST_API_URL` and `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. See [redis.ts](../../dashboard/src/lib/redis.ts) for additional accounts. A shared cache can hold real locks and engine state. |
| Routing | `VIETMAP_API_KEY`, `GOONG_API_KEY`, `GOONG_API_KEY_DISTANCE`. Check [distance.ts](../../dashboard/src/lib/distance.ts) for fallback order and quota handling. |
| Labcenter | `LABCENTER_EMAIL` and `LABCENTER_PASSWORD`, separate `LABCENTER_RECEPTIONIST_EMAIL` and `LABCENTER_RECEPTIONIST_PASSWORD`, `LABCENTER_LOOKUP_TOKEN` and `LABCENTER_WEBHOOK_SECRET` for their respective consumers. |
| Labcenter specialist access | `LABCENTER_PHARMACIST_EMAIL`, `LABCENTER_PHARMACIST_PASSWORD` and optional `LABCENTER_PHARMACIST_TOKEN` for the report reader. `LABCENTER_SALEOPS_EMAIL` and `LABCENTER_SALEOPS_PASSWORD` for sales operations. Check `LABCENTER_FAIL_ZALO_CHAT_ID` for failed delivery alerts. |
| MISA | `MISA_USERNAME`, `MISA_PASSWORD`, `MISA_TOTP_SECRET` and database credentials. `MISA_CHROMIUM_PATH` selects a local browser for the dashboard runner. |
| MISA timekeeping | `MISA_OPEN_CLIENT_ID` and `MISA_OPEN_SECRET` for the separate attendance API. Check `MISA_PUSH` before assuming that a particular driver's punch was forwarded. |
| Messaging and reporting | Check `ZALO_*`, `KIOTVIET_*`, `RESEND_API_KEY` and `ALERT_EMAIL_*` at the handler. `ZALO_REPORT_SECRET` is distinct from the dispatch secret. |

For a source-only search use `git grep -l -F "process.env" -- dashboard/src misa-fetcher/lib`. Share missing variable **names** only.

### Access and live effects

- [Dashboard login](../../dashboard/src/app/api/dashboard-login/route.ts) checks Labcenter's `delivery-admin` role. The [Next proxy](../../dashboard/src/proxy.ts) matches a literal route list. For new handlers classify access, update that list for dashboard-only APIs and update [admin-gate.test.mts](../../dashboard/scripts/admin-gate.test.mts) for both protected and intentionally separate paths.
- Driver and sales actions use their own session helpers. Derive identity and access from verified sessions. Review webhooks, public QR flows, scheduled calls and internal callbacks at the handler.
- Pharmacy routes sit outside the dashboard proxy matcher. Check each handler individually. [Revenue access](../../dashboard/src/lib/pharmacy-session.ts) accepts a pharmacist or delivery admin. Other pharmacy operations can change shared state without the dashboard login. Treat documents, screenshots and payment reports as sensitive.
- The shift-plan validation path contacts MISA. Applying the plan can write multiple months. A later failure can leave earlier months applied. The MISA check-in retry, Sapoche request and bus parcel actions also reach live services.
- A local Next server can use real credentials. `env=uat` selects some Cartrack credentials. It does not isolate all databases, callbacks, notifications or background work. Verify the complete call path before an integration run.
- Read handlers before invoking them. GET can start work, including `assign/cron`, `morning-sync`, `schedule-job` and `zalo/daily-report`. Smart preview can call paid distance services. Use synthetic inputs and mocks for routine checks.

## Tests

There is no aggregate `npm test` script in either package. Select focused checks in the [feature guide](features.md). Read the test header and setup first. Some scripts need a Redis stub, database fixtures or integration access. Avoid running the scripts directory as a batch. It also contains probes, imports, migrations and reconciliation tools.

From `dashboard/`, an offline example using the installed TypeScript compiler is

```sh
node scripts/change-dropoff.test.cjs
```

Many TypeScript checks use `tsx`, for example `npx tsx scripts/admin-gate.test.mts`. It is not pinned as a dashboard dependency in this checkout. npm may need to download it. Other files use `node --test` or a direct Node invocation as specified in their headers.

From `misa-fetcher/`, a pure date calculation check is

```sh
node scripts/pay-period.test.mjs
```

**Baseline at `46dc1d59`** on December 19, 2026. The dashboard build and both examples above passed. Recheck the relevant scripts on your revision.

| Directory | Command | Result |
| --- | --- | --- |
| `dashboard/` | `node --test scripts/return-psc-exclusions.test.cjs` | Three tests passed, including the new D046 and Cartrack plan cases. |
| `misa-fetcher/` | `node scripts/shift-import.test.mjs` | Mocked MISA shift import passed. |
| `dashboard/` | `node scripts/apply-pt-plan.test.cjs` | Fails during fixture setup. The test loader for `driver-shifts.ts` lacks `./shift-day`. Also check the fixed October dates against the retention clock when updating the fixture. |

For SQL changes inspect [fleet migrations](../../supabase/migrations/), [pharmacy migrations](../../supabase/pharmacy/migrations/), [SQL checks](../../supabase/tests/) and the relevant `dashboard/scripts/*.sql`. Review transaction boundaries and write effects, then test against the appropriate disposable database. Historical [seeds](../../supabase/seed/) can contain sensitive data and predate the current schema. A Next build does not validate or apply SQL.

### Before handing off

- Test the changed path and relevant failure cases. For example check stale revisions, a second click on a booking, a shift boundary and an empty lookup where applicable.
- Review `git diff --check`, `git diff --stat` and `git status --short`. Check new files separately. Report any baseline failures with the revision and command.
- Run `npm run lint` for dashboard changes. **Always run `npm run build` from `dashboard/` before pushing**. The TypeScript configuration includes `.mts` scripts too.
- Use the [handoff](handoff.md) to identify work that exists only locally.

## Release and automation

An authorized push to `master` triggers the GitHub → Vercel production deployment. Check the intended commit and deployment status for [the public site](https://diag-logistics.vercel.app). A local build alone does not deploy. Avoid duplicate CLI deployments and never run `npx vercel --prod` directly. The historical [deploy.sh](../../deploy.sh) targets a scope described as retired in [CLAUDE.md](../../CLAUDE.md#cicd). If integration stalls, verify the current project, account, domain and link before considering a fallback.

| Automation | Trigger and effect |
| --- | --- |
| [Documentation checks](../../.github/workflows/documentation.yml) | Pull requests and pushes to `master`. Compares the catalog, agent entry points and written guides with the change set. |
| Dispatch and daily maintenance | External ping, described in [architecture](architecture.md). Vercel's separate scheduled job is defined in [vercel.json](../../dashboard/vercel.json). |
| [Vercel rotate](../../.github/workflows/vercel-rotate.yml) | Five-minute schedule gated by a repository variable, or manual dispatch. Can move the production domain. |
| [Vercel env sync](../../.github/workflows/vercel-env-sync.yml) | Manual. Review source and targets before changing shared deployment settings. |
| [Payroll reconcile](../../.github/workflows/pay-reconcile.yml) | Manual. Check the date range, write settings and sensitive output. |
| [Pharmacy revenue report](../../.github/workflows/kiotviet-daily-report.yml) | Manual entry point with a historical KiotViet filename. The scheduled Zalo push uses an external ping and reads Labcenter payment data through `kiot-bot.ts`. Avoid scheduling a second send. |

Repository definitions document expected wiring. Confirm actual enabled schedules and deployment state in the relevant service when doing operations work.

## Documentation checks

**Start of a task.** Run `node scripts/agent-start.mjs` from the repository root. Read its output, then the task handoff and relevant domain references. Report the checkout revision, guide version and a rule that affects this task before editing. The guide version covers AGENTS.md, README.md and the feature guide, including local edits with normalized line endings. Compare it with `node scripts/agent-start.mjs --status`. The version identifies the files an agent could read. Git cannot attest to comprehension or refresh an existing chat. Ask a running agent to rerun the command after a sync or handoff.

**Once per clone.** Run `node scripts/install-docs-hook.mjs`. It installs a pre-commit hook in the default Git hooks directory. If another hook or `core.hooksPath` exists, keep that setup and integrate `node scripts/check-docs.mjs` with failure propagation. Linked worktrees can share the hook. Older checkouts without the checker are skipped. New clones need the installer even after the workflow is published.

**Before committing**, stage only the intended files, including the affected written guide. Then run these from the root.

```sh
node scripts/repo-map.mjs --write --staged
git diff -- docs/handbook/catalog.md
git add -- docs/handbook/catalog.md
node scripts/check-docs.mjs
```

The generator overwrites the catalog file only. Coordinate with anyone editing that file. The hook checks the actual Git index and never stages files. An unstaged guide cannot satisfy a commit. To exercise the installed hook without making a commit, use `git hook run pre-commit`. Run `node --test scripts/check-docs.test.mjs` for isolated integration tests.

| Change | Requirement |
| --- | --- |
| Dashboard source, operational scripts, dashboard configuration, MISA, database migrations, deployment scripts, workflows or repository tooling | Include a nonempty, non-whitespace change to an applicable `docs/**/*.md` guide, root or package README, `PRODUCT.md` or the root `CLAUDE.md`. Explain the changed behavior, contract or verification steps. |
| Tests, lockfiles and public assets alone | No prose requirement. Indexed path changes still need a catalog refresh. |
| All commits | Keep the catalog current and the required instructions, guides, workflow and checking scripts present. Preserve the reading directions in all four agent entry points. |

The generated catalog alone never satisfies the written guide rule. It lists paths without totals, so branches that add different files can merge without leaving it stale. Regenerate it if the merge conflicts. The check detects text changes, so reviewers must still verify relevance and accuracy.

**On GitHub**, the [workflow](../../.github/workflows/documentation.yml) compares a pull request with its merge base and a push to `master` with the previous tip. The job needs Git and Node only. To require it for merging, make **Documentation checks** a required status check in the branch rules after the workflow has run. A push check reports after a push and cannot prevent a direct Vercel deployment. Local hooks can be bypassed. Neither Git nor CI proves that a particular agent has read a file.

## Maintaining the handbook

Keep stable rules in [AGENTS.md](../../AGENTS.md), feature paths in [features.md](features.md), runtime behavior in [architecture.md](architecture.md) and commands here. Update [dispatch rules](../business-rules.md), [TAT](../driver-tat.md) and [pay](driver-pay.md) when the underlying rules change. Keep provider-specific pointers short. From the root run

```sh
node scripts/repo-map.mjs --find leave
node scripts/repo-map.mjs --check
node scripts/repo-map.mjs --write
```

`--find` searches file paths and selected direct imports. `--check` compares the catalog to tracked working tree files and exits nonzero on drift. `--write` regenerates only [catalog.md](catalog.md). New source paths must be tracked to appear. Without `--staged` the generator includes edits by other agents in the working tree. Add `--staged` to read source from the index when preparing a commit. For a partially staged change, the staged check and working tree check can legitimately differ.

The [generator](../../scripts/repo-map.mjs) follows current `page.tsx` and `route.ts` conventions, scans explicit HTTP exports and selected alias imports, and lists libraries, components, scripts, SQL and workflows. Extend it when those conventions change. It does not infer access rights, validate payloads or execute application code.
