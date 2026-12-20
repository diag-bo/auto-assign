// The same staged snapshot is checked by the pre-commit hook and by CI.
// With --base, CI compares the checked-out index to the PR merge base or previous push.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { git, indexFiles } from "./git-index.mjs";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === "--base" && /^[a-f0-9]{40,64}$/.test(args[1]))) {
  throw new Error("Usage: node scripts/check-docs.mjs [--base <full commit SHA>]");
}
const base = args.length ? [args[1]] : [];
const catalog = "docs/handbook/catalog.md";
const entries = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md"];
const required = [...entries, "README.md", "docs/handbook/features.md", "docs/handbook/architecture.md",
  "docs/handbook/operations.md", "docs/handbook/handoff.md", "scripts/check-docs.mjs",
  "scripts/git-index.mjs", "scripts/repo-map.mjs", "scripts/install-docs-hook.mjs", "scripts/agent-start.mjs",
  "scripts/check-docs.test.mjs",
  ".github/workflows/documentation.yml"];
const docs = indexFiles(f => required.includes(f));
const errors = [];
for (const f of required) {
  if (!docs.get(f)?.trim()) errors.push("Missing or empty in index: " + f);
}
for (const f of entries) {
  const text = docs.get(f) ?? "";
  if (!text.includes("Required reading before work") || !text.includes("scripts/agent-start.mjs") || !text.includes("README.md") ||
      !text.includes("features.md") || (f !== "AGENTS.md" && !text.includes("AGENTS.md"))) {
    errors.push("Restore the required reading instructions in " + f);
  }
}

// Disable rename folding so both the old and new sides of a move are classified.
// An edited guide counts only if it still exists and has a non-whitespace diff.
const paths = (...flags) => git("diff", "--cached", "--no-renames", "--name-only", "-z",
  ...flags, ...base, "--").split("\0").filter(Boolean);
function requiresGuide(f) {
  if (/\.test\.[^/]+$/.test(f) || /(?:\.md|package-lock\.json)$/.test(f)) return false;
  return /^(?:dashboard\/(?:src\/|scripts\/)|misa-fetcher\/|supabase\/(?:pharmacy\/)?migrations\/|\.github\/(?:workflows|scripts)\/|scripts\/)/.test(f)
    || /^dashboard\/(?:package\.json|\.env\.example|vercel\.json|tsconfig\.json|[^/]+\.config\.[^/]+)$/.test(f)
    || f === "deploy.sh";
}
const changed = paths().filter(requiresGuide);
if (changed.length) {
  const candidates = paths("--diff-filter=AM").filter(f => f !== catalog &&
    /^(?:docs\/.*\.md|(?:dashboard\/|misa-fetcher\/)?README\.md|PRODUCT\.md|CLAUDE\.md)$/.test(f));
  const written = candidates.some(f => {
    const stat = git("diff", "--cached", "--no-renames", "--numstat", "--ignore-all-space",
      "--ignore-blank-lines", ...base, "--", ":(literal)" + f);
    return /^\d+\t\d+\t/.test(stat) && git("show", ":" + f).trim().length > 0;
  });
  if (!written) {
    errors.push("Update and stage a relevant guide in docs/, a package or root README, PRODUCT.md or CLAUDE.md. " +
      "The generated catalog alone does not explain a code change.\nChanged: " + changed.slice(0, 5).join(", "));
  }
}
const catalogCheck = spawnSync(process.execPath, ["scripts/repo-map.mjs", "--check", "--staged"], { stdio: "inherit" });
if (catalogCheck.status !== 0) errors.push("The staged catalog must match the staged files.");
if (errors.length) {
  console.error("Documentation check failed:\n- " + errors.join("\n- "));
  console.error("See docs/handbook/operations.md#documentation-checks");
  process.exitCode = 1;
} else {
  console.log("Documentation check passed.");
}
