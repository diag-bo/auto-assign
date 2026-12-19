# Working across agents

Give a new assistant the repository root and the task. If it does not load project instructions automatically, use this prompt.

> Before editing or running project commands, read AGENTS.md, README.md, docs/handbook/features.md and any task handoff. Check the current worktree and revision. Follow the feature guide to the relevant source and tests. Preserve unrelated changes. Update the guides, verify the catalog and finish with a handoff including what remains unverified.

## At a change of agent

Paste the following in the next conversation or task ticket. Keep the actual handoff with the task so simultaneous work does not overwrite a global session file.

```text
Goal and acceptance criteria:
Working directory, branch and short HEAD:
Guide version from node scripts/agent-start.mjs, files read and applicable rule:
Prior changes to preserve, other active worktrees or owners:
Decisions and constraints (include why):
Changes made, with file paths and key functions:
Where the changes exist (local only, commit or PR):
Checks run, working directories and results:
Documentation updated or reason unchanged, catalog check and any untracked source paths:
Unverified behavior, external effects and deployment status:
Next concrete step or open decision:
```

Use synthetic identifiers in examples. Omit credentials, employee details, customer data, raw job payloads, cookies and signed links.

## Resuming

1. Run `git status --short --branch`, `git rev-parse --show-toplevel`, `git log -1 --oneline` and `git worktree list`. Compare them with the handoff. A branch name alone cannot identify uncommitted changes.
2. Review `git diff --stat` and `git diff --cached --stat`, then inspect the relevant files. Untracked files appear in status only. Work in the intended checkout. If a change exists only in another checkout, record the discrepancy before integrating anything.
3. Run `node scripts/repo-map.mjs --find <term>` using a feature stem such as `leave`. Check the UI caller, handler, shared code, storage and focused tests for the affected behavior.
4. If agents share a checkout, agree which files each will edit. Recheck the diff before finishing. Let one person regenerate the catalog after file additions are tracked. If a build predates another agent's edits, name the revision tested and flag the later changes.
5. Report the checks actually run and any limits. Add durable business decisions to the relevant guide or test. Keep temporary progress in the handoff.

## Example of a useful handoff

> Investigating a missing attendance location for a substitute driver. In the root worktree on branch example at abc1234, only reviewed `cham-cong-places.ts` and the tap route. The relevant check is `coverPlaceIds`. Preserve the pre-existing MISA edits. No files changed, tests or external calls made. Next, reproduce with a synthetic leave window in `dashboard/scripts/cham-cong-places.test.mts` and check both ends of the shift.
