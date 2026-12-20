// Integration tests with a private Git index, working directory and hook directory.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function fixture(t) {
  const parent = resolve(tmpdir());
  const cwd = mkdtempSync(join(parent, "fleet-docs-"));
  t.after(() => {
    assert.equal(dirname(resolve(cwd)), parent);
    rmSync(cwd, { recursive: true, force: true });
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(cwd, "no-global-config") });
  const run = (exe, ...args) => {
    const result = spawnSync(exe, args, { cwd, env, encoding: "utf8" });
    if (result.error) throw result.error;
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const ok = (exe, ...args) => {
    const result = run(exe, ...args);
    assert.equal(result.status, 0, result.output);
    return result.output.trim();
  };
  const fail = (pattern, exe, ...args) => {
    const result = run(exe, ...args);
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, pattern);
  };
  const write = (path, data) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), data);
  };
  const git = (...args) => ok("git", ...args);
  const node = (...args) => ok(process.execPath, ...args);
  git("init", "-q");
  git("config", "user.email", "docs@example.invalid");
  git("config", "user.name", "Docs Test");
  mkdirSync(join(cwd, "scripts"));
  for (const file of ["check-docs.mjs", "repo-map.mjs", "git-index.mjs", "install-docs-hook.mjs", "agent-start.mjs", "check-docs.test.mjs"]) {
    copyFileSync(new URL(file, import.meta.url), join(cwd, "scripts", file));
  }
  for (const f of ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md"]) {
    write(f, "## Required reading before work\nRun node scripts/agent-start.mjs. Read AGENTS.md, README.md and docs/handbook/features.md.\n");
  }
  for (const name of ["features", "architecture", "operations", "handoff"]) {
    write("docs/handbook/" + name + ".md", "# " + name + "\n");
  }
  write("README.md", "Fleet\n");
  write(".github/workflows/documentation.yml", "name: Documentation\n");
  write("dashboard/src/lib/dispatch.ts", "export const day = 1;\n");
  git("add", ".");
  const refresh = () => {
    node("scripts/repo-map.mjs", "--write", "--staged");
    git("add", "docs/handbook/catalog.md");
  };
  refresh();
  git("commit", "-qm", "Baseline");
  return { cwd, git, node, write, fail, refresh };
}

const install = "scripts/install-docs-hook.mjs";
const check = "scripts/check-docs.mjs";

test("agent version follows local guide edits and status detects installation", t => {
  const { node, write } = fixture(t);
  const start = "scripts/agent-start.mjs";
  const version = text => text.match(/guides ([a-f0-9]{12})/)[1];
  const initial = node(start);
  assert.match(initial, /--- docs\/handbook\/features.md ---/);
  assert.match(node(start, "--status"), /not detected/);
  node(install);
  const installed = node(start, "--status");
  assert.match(installed, /hook found/);
  assert.equal(version(initial), version(installed));
  write("README.md", "Fleet changed\n");
  assert.notEqual(version(initial), version(node(start, "--status")));
});

test("the installed hook checks staged prose and CI checks the whole change range", t => {
  const { git, node, write, fail } = fixture(t);
  const base = git("rev-parse", "HEAD");
  node(install);
  assert.match(node(install), /Already installed/);
  write("dashboard/src/lib/dispatch.ts", "export const day = 2;\n");
  git("add", "dashboard/src/lib/dispatch.ts");
  write("README.md", "Fleet day 2\n");
  fail(/relevant guide/, "git", "commit", "-qm", "Code without staged guide");
  write("README.md", "Fleet  \n");
  git("add", "README.md");
  fail(/relevant guide/, process.execPath, check);
  git("commit", "--no-verify", "-qm", "Simulate bypassed client");
  fail(/relevant guide/, process.execPath, check, "--base", base);
  write("README.md", "Fleet day 2\n");
  git("add", "README.md");
  git("commit", "-qm", "Explain the change");
  node(check, "--base", base);
});

test("dynamic routes and partial staging use index bytes, including Unicode", t => {
  const { git, node, write, fail, refresh } = fixture(t);
  const path = "dashboard/src/app/api/qr/[code]/route.ts";
  write(path, "// Điều phối\nexport async function GET() {}\n");
  git("add", ".");
  fail(/Catalog differs/, process.execPath, check);
  refresh();
  fail(/relevant guide/, process.execPath, check);
  write("README.md", "GET the QR code\n");
  git("add", "README.md");
  write(path, "export async function POST() {}\n");
  node(check);
  fail(/Catalog differs/, process.execPath, "scripts/repo-map.mjs", "--check");
  git("add", ".");
  fail(/Catalog differs/, process.execPath, check);
  refresh();
  node(check);
});

test("test-only additions require catalog refresh and agent instructions must survive", t => {
  const { git, node, write, fail, refresh } = fixture(t);
  write("dashboard/scripts/example.test.mts", "export {};\n");
  git("add", ".");
  fail(/Catalog differs/, process.execPath, check);
  refresh();
  node(check);
  write("GEMINI.md", "Missing the startup rule\n");
  git("add", "GEMINI.md");
  fail(/required reading/, process.execPath, check);
});

test("CLAUDE.md counts as a written guide only with a real text change", t => {
  const { cwd, git, node, write, fail } = fixture(t);
  const guide = readFileSync(join(cwd, "CLAUDE.md"), "utf8");
  write("dashboard/src/lib/dispatch.ts", "export const day = 2;\n");
  write("CLAUDE.md", guide + "\n\n");
  git("add", ".");
  fail(/relevant guide/, process.execPath, check);
  write("CLAUDE.md", guide + "Dispatch uses day 2.\n");
  git("add", "CLAUDE.md");
  node(check);
});

test("branches that add different files still pass after both merge", t => {
  const { git, node, write, refresh } = fixture(t);
  for (const name of ["a", "m", "z"]) write("dashboard/src/lib/" + name + "-base.ts", "export {};\n");
  git("add", ".");
  refresh();
  git("commit", "-qm", "More libraries");
  const base = git("rev-parse", "HEAD");
  for (const [branch, file, guide] of [["one", "b-new", "features"], ["two", "y-new", "architecture"]]) {
    git("checkout", "-qb", branch, base);
    write("dashboard/src/lib/" + file + ".ts", "export {};\n");
    write("docs/handbook/" + guide + ".md", "# " + guide + "\n" + file + "\n");
    git("add", ".");
    refresh();
    git("commit", "-qm", branch);
    node(check, "--base", base);
  }
  git("merge", "-q", "--no-edit", "one");
  node(check, "--base", base);
});

test("installer preserves custom hooks and respects core.hooksPath", t => {
  const { cwd, git, write, fail } = fixture(t);
  const file = ".git/hooks/pre-commit";
  write(file, "# existing\n");
  fail(/Existing hook preserved/, process.execPath, install);
  assert.equal(readFileSync(join(cwd, file), "utf8"), "# existing\n");
  git("config", "core.hooksPath", "custom");
  fail(/core.hooksPath/, process.execPath, install);
});
