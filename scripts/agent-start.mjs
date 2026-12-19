// A comparable local version for handoffs, including uncommitted edits to the guides.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { git } from "./git-index.mjs";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const guides = ["AGENTS.md", "README.md", "docs/handbook/features.md"];
const hash = createHash("sha256");
const status = process.argv.includes("--status");
for (const path of guides) {
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  if (!text.trim()) throw new Error("Missing guidance in " + path);
  hash.update(path + "\0" + text + "\0");
  if (!status) console.log("\n--- " + path + " ---\n" + text);
}
const head = git("rev-parse", "--short=12", "HEAD").trim();
const branch = git("branch", "--show-current").trim() || "detached";
console.log("Checkout " + process.cwd());
console.log(branch + " @ " + head + " | guides " + hash.digest("hex").slice(0, 12));
if (status) {
  const path = git("rev-parse", "--git-path", "hooks/pre-commit").trim();
  let hook = "";
  try { hook = readFileSync(path, "utf8"); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
  console.log("Documentation pre-commit hook " +
    (hook.includes("node scripts/check-docs.mjs") ? "found" : "not detected") + " at " + path);
} else {
  console.log("Before editing, report the checkout revision, guide version and one applicable rule. Read the task handoff and domain references.");
}
