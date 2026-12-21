@AGENTS.md

# Claude-only notes

The shared rules are in [AGENTS.md](AGENTS.md), imported above. Only what applies to Claude alone goes here.

## Answering in chat: no inline code spans

Backtick spans render as red monospace blocks in the user's terminal, and a
paragraph naming three files and two functions becomes unreadable. So in chat
replies, write file paths, function names, identifiers and line references as
plain prose -- dashboard/src/lib/job-filters.ts:231, isBlockingPickupStop,
GUARD_MAX_AGE_MS. Fenced code blocks are fine: those are for commands and code
the user will copy, which is what a block is for. This is about prose only and
changes nothing about how code, commits or documentation are written.

## Code graph

This repository has a code-review-graph MCP server. For callers, importers, tests of a symbol, blast radius or what a diff touches, use its tools before Grep. Use Grep for plain text (strings, log lines, env names).
