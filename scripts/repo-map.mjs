// A local, dependency-free map. Read page and handler source, never env files or exports.
import { git, indexFiles } from "./git-index.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const output = "docs/handbook/catalog.md";
const [mode, ...terms] = process.argv.slice(2);
const staged = terms.includes("--staged") && mode !== "--find";
if ((mode === "--write" || mode === "--check") && terms.some(term => term !== "--staged")) {
  throw new Error("Only --staged may follow --check or --write.");
}
const roots = ["dashboard/src", "dashboard/public", "dashboard/scripts", "misa-fetcher",
  "supabase", ".github/workflows", ".github/scripts"];
const index = staged ? indexFiles(path => path === output ||
  /^dashboard\/src\/app\/(?:.*\/)?(?:page\.tsx|route\.ts)$/.test(path)) : null;
const files = (index
  ? [...index.keys()].filter(f => roots.some(root => f.startsWith(root + "/")))
  : git("ls-files", "-z", "--cached", "--", ...roots)
    .split("\0").filter(f => f && existsSync(f))).sort();
const read = file => index ? index.get(file) : readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const link = (file, name) => `[\`${name}\`](../../${file.split("/").map(encodeURIComponent).join("/")})`;
const src = "dashboard/src/";
const app = src + "app/";
const rows = [];
const sections = [];

function section(title, lines, header = "") {
  sections.push({ title, body: header + lines.join("\n") });
}

function routes(title, suffix) {
  const lines = [];
  for (const file of files.filter(f => f.startsWith(app) && f.endsWith(suffix))) {
    const url = file.slice(app.length - 1, -suffix.length) || "/";
    const code = read(file);
    const methods = [...code.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/gm)]
      .map(m => m[1]).join(", ");
    if (suffix === "/route.ts" && !methods) throw new Error("Check method exports in " + file);
    const imports = [...new Set([...code.matchAll(/(?:from\s+|import\(\s*)["']@\/(lib|components)\/([^"']+)["']/g)]
      .map(m => m[1] === "lib" ? m[2] : "components/" + m[2]))].sort().join(", ");
    rows.push([file, methods, imports].filter(Boolean).join("  "));
    lines.push("| " + link(file, url) + " | " + (methods || "Page") + " | " + (imports || "—") + " |");
  }
  section(title, lines, "| Path | Handler | Direct imports |\n| --- | --- | --- |\n");
}

function directory(title, prefix, include = () => true) {
  const paths = files.filter(f => f.startsWith(prefix) && include(f));
  rows.push(...paths);
  section(title, paths.map(f => "- " + link(f, f.slice(prefix.length))));
}

routes("Pages", "/page.tsx");
routes("API", "/route.ts");
directory("Other app files", src, f => !f.startsWith(src + "components/") && !f.startsWith(src + "lib/")
  && !f.endsWith("/page.tsx") && !f.endsWith("/route.ts"));
directory("Components", src + "components/");
directory("Libraries", src + "lib/");
directory("Public assets", "dashboard/public/");
directory("Dashboard tests", "dashboard/scripts/", f => f.includes(".test."));
directory("Dashboard utilities", "dashboard/scripts/", f => !f.includes(".test."));
directory("MISA", "misa-fetcher/", f => f.endsWith(".mjs") || f.endsWith(".mts"));
directory("Database", "supabase/", f => f.endsWith(".sql"));
directory("Workflows", ".github/workflows/");
directory("Workflow scripts", ".github/scripts/");

const markdown = [
  "# Source catalog",
  "For a commit, regenerate with `node scripts/repo-map.mjs --write --staged` from the Git index. " +
  "See the [feature guide](features.md) for behavior and the [runbook](operations.md) for tests and release steps.",
  // No totals here. Two branches that each add a file merge cleanly but leave a wrong total.
  sections.map(({ title }) =>
    `[${title}](#${title.toLowerCase().replaceAll(" ", "-")})`).join(" · "),
  "Paths link to source. Methods are explicit function or const exports. Imports show literal `@/lib/` names and " +
  "`@/components/` paths, including type imports. Relative imports and transitive calls are omitted. " +
  "Check `src/proxy.ts` and the handler for access and side effects before calling an endpoint.",
  ...sections.map(({ title, body }) => "## " + title + "\n\n" + body),
].join("\n\n") + "\n";

if (mode === "--write") {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, markdown);
  console.log("Updated " + output);
} else if (mode === "--check") {
  if (!(index ? index.has(output) : existsSync(output)) || read(output) !== markdown) {
    console.error("Catalog differs. Run node scripts/repo-map.mjs --write" + (staged ? " --staged" : "") +
      " then review and stage " + output);
    process.exitCode = 1;
  } else console.log("Catalog matches " + rows.length + (staged ? " staged paths." : " working tree paths."));
} else if (mode === "--find" && terms.length) {
  const query = terms.join(" ").toLowerCase();
  console.log(rows.filter(row => row.toLowerCase().includes(query)).join("\n") || "No matches.");
} else {
  console.log("Usage: node scripts/repo-map.mjs --find <text> | --check [--staged] | --write [--staged]");
  process.exitCode = 1;
}
