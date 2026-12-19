// Per clone. Never replace an existing pre-commit hook or change global Git settings.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./git-index.mjs";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const custom = spawnSync("git", ["config", "--get", "core.hooksPath"]);
if (custom.status !== 1) {
  throw new Error("Check core.hooksPath and add node scripts/check-docs.mjs to the existing pre-commit setup.");
}
const path = git("rev-parse", "--git-path", "hooks/pre-commit").trim();
const hook = [
  "#!/bin/sh",
  "# Fleet Auto-Assign documentation check. Shared Git hooks can serve older worktrees.",
  'if [ -f scripts/check-docs.mjs ]; then',
  '  exec node scripts/check-docs.mjs',
  'fi',
  'if git ls-files --error-unmatch scripts/check-docs.mjs >/dev/null 2>&1; then',
  '  echo "Restore scripts/check-docs.mjs before committing." >&2',
  '  exit 1',
  'fi',
  "",
].join("\n");

mkdirSync(dirname(path), { recursive: true });
try {
  writeFileSync(path, hook, { flag: "wx", mode: 0o755 });
  console.log("Installed " + path);
} catch (err) {
  if (err.code !== "EEXIST") throw err;
  if (readFileSync(path, "utf8") !== hook) {
    throw new Error("Existing hook preserved. Add node scripts/check-docs.mjs to " + path + " manually.");
  }
  console.log("Already installed: " + path);
}
