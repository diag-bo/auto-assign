# Agent notes for Fleet Auto-Assign

Start with [AGENTS.md](../AGENTS.md), the [feature guide](handbook/features.md) and the [handoff template](handbook/handoff.md). This page helps diagnose common discrepancies. Check the target revision before treating an old incident as an active bug.

| Observation | What to check first |
| --- | --- |
| The dashboard shows an old run | Compare the cron heartbeat, standby host, arm state, manual hold and lock. `ran: true` means the handler accepted work. [Polling](../dashboard/src/lib/poll-schedule.ts) is a separate browser decision. |
| No driver appears in the log | Check Cần xử lý and held notes. [Recurring failures](handbook/architecture.md#missing-from-the-log) are intentionally filtered from the rolling log. Check the display snapshot date too. |
| The wrong shift won | Check the Vietnam pickup day, `ruleAtMin`, destination scope, overlap, leave cover and the Sunday area roster. [Rule selection](business-rules.md) can use different clocks for different kinds of jobs. |
| Refresh did not change a route | Config refresh invalidates caches. Master sync fetches upstream changes. PSC routes and closing times are compiled from [psc-routes-data.ts](../dashboard/src/lib/psc-routes-data.ts). |
| A nearby smart driver lost | Compare candidate eligibility, reached stops, GPS age, open tasks and the minutes already owed on the route. [Smart scoring](../dashboard/src/lib/smart-rank.ts) uses shared helpers. Inspect both preview and live callers. |
| An integration works in one environment | Check the consumers in [operations](handbook/operations.md#configuration). The Cartrack environment switch does not isolate every external client, browser session, database or message destination. |
| A punch is in Cartrack but missing in MISA | Check pilot membership, API configuration and the check-in log. A successful tap can return before the optional MISA push runs. [MISA integration boundaries](../misa-fetcher/README.md#integration-boundaries) distinguish this from shift imports. |
| Pharmacy revenue differs from a stock report | Trace the report interval and Labcenter payment rows. The historical KiotViet bot name survives in files and configuration. |
| The feature exists on another machine | Compare worktree, commit, unstaged changes and the [catalog](handbook/catalog.md). `git ls-files` omits untracked source, including local experiments. |

## Tools and earlier observations

Use `node scripts/repo-map.mjs --find <term>` and `git grep` in any checkout. Optional local graphs can be stale or infer edges from filenames. Verify findings against imports and tests. [Claude commands](../.claude/commands/) can contact external systems. Review each command and its environment before use.

The pre-handbook observations can be retrieved with `git show 46dc1d59:docs/agent-notes.md`. That version discusses retired wrappers, a spreadsheet reader and a browser timer. For current code, use the links above.
