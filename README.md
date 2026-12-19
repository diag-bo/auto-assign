# Fleet Auto-Assign

This repository runs dispatch and related operations for a Vietnamese sample transport fleet. The dispatcher assigns Cartrack jobs to drivers. The same app serves pickup bookings, driver attendance, leave, shift planning, performance, payroll and pharmacy tools. Most operator-facing labels are in Vietnamese.

**New or returning agent?** Run `node scripts/agent-start.mjs` first. Read [AGENTS.md](AGENTS.md), this README and [the feature guide](docs/handbook/features.md) before editing or running other project commands. Report the checkout revision, guide version and one relevant rule before editing. Follow any task handoff and the relevant domain references.

**Checking an agent's context?** Run `node scripts/agent-start.mjs --status` and compare the branch, commit and guide version to its starting message. This also checks for the local hook. Reopen or redirect older sessions if their versions differ. A match identifies the source material. Ask the agent how the rule applies to the change to check understanding.

| I need to… | Start here |
| --- | --- |
| Find a screen, API, implementation and related tests | [Feature guide](docs/handbook/features.md) |
| Understand a dispatch decision, cache or background task | [Architecture](docs/handbook/architecture.md) |
| Set up locally, run checks or prepare a release | [Operations](docs/handbook/operations.md) |
| Look up a page, HTTP method, library, script or migration | [Source catalog](docs/handbook/catalog.md) |
| Pass work to another agent or resume it | [Handoff template](docs/handbook/handoff.md) |
| Investigate an operational discrepancy | [Troubleshooting](docs/agent-notes.md), [dispatch](docs/business-rules.md), [TAT](docs/driver-tat.md) and [pay](docs/handbook/driver-pay.md) |
| Plan a UI change | [Product and design principles](PRODUCT.md) |

## Quick start

Run these from the repository root with Git, Node.js and npm available.

```sh
git status --short --branch
node scripts/install-docs-hook.mjs
node scripts/repo-map.mjs --find cham-cong
cd dashboard
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The dispatcher requires sign-in and configured integrations. The catalog search works without installing packages or loading credentials. **Local routes can reach production** with live credentials. See [environment setup](docs/handbook/operations.md#configuration) before testing.

## Repository layout

| Path | Purpose |
| --- | --- |
| [dashboard](dashboard/README.md) | Next.js App Router, React, TypeScript, Tailwind, API handlers, operational scripts and tests. Run npm commands here for the web app. |
| [misa-fetcher](misa-fetcher/README.md) | MISA AMIS browser integration and CLI with its own lockfile. The web app imports its shared library directly. |
| [supabase](supabase/) | Operational schema, historical seeds, checks and separate pharmacy migrations. |
| [.github](.github/) | Workflow definitions, Vercel maintenance scripts and agent support. |
| [scripts](scripts/) | Repository documentation tooling. |
| [docs](docs/) and [reports](reports/) | Shared handbook, domain references, migration history and dated reports. |
| [.agents](.agents/), [.claude](.claude/), [.codex](.codex/), [.impeccable](.impeccable/) | Tool-specific skills, commands, hooks and design notes. No specific assistant or graph server is needed to use the handbook. |
| [auto_assign_source_code](auto_assign_source_code/) | Older copies of assignment code. The application uses [dashboard/src](dashboard/src/). |

Treat root spreadsheets, `response.json` and `session.md` as historical artifacts. Avoid copying their contents into prompts or fixtures. Local experiments and other Git worktrees can appear beside these folders. Check `git ls-files` and `git worktree list` before assuming they belong to the app.

## Keeping the map current

Install the local pre-commit check once per clone with `node scripts/install-docs-hook.mjs`. Application changes need a written guide update. The local hook and [GitHub workflow](.github/workflows/documentation.yml) check the staged catalog, agent reading instructions and documentation changes. They never stage or write your guides. See [documentation checks](docs/handbook/operations.md#documentation-checks).

The [catalog](docs/handbook/catalog.md) reflects the revision where it was generated. Run `node scripts/repo-map.mjs --find pharmacy` for a live search on this checkout. When routes, imports or paths change, follow the [refresh steps](docs/handbook/operations.md#maintaining-the-handbook). Existing specialist docs are indexed with their limitations in the [feature guide](docs/handbook/features.md#further-reading).
