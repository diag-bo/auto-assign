// Git sets GIT_INDEX_FILE for partial commits. Always inherit it.
import { execFileSync } from "node:child_process";

export function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

// Batch by object ID so staged content never comes from the working tree.
// Only load the text files selected by the caller, even with large binary assets.
export function indexFiles(select) {
  const files = new Map();
  const selected = [];
  for (const record of git("ls-files", "--stage", "-z").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const path = record.slice(tab + 1);
    const [mode, oid, stage] = record.slice(0, tab).split(" ");
    if (stage !== "0") throw new Error("Resolve index conflicts before checking documentation.");
    files.set(path, null);
    if (select(path)) {
      if (!mode.startsWith("100")) throw new Error("Expected regular file: " + path);
      selected.push({ path, oid });
    }
  }
  if (!selected.length) return files;
  const data = execFileSync("git", ["cat-file", "--batch"], {
    input: selected.map(x => x.oid + "\n").join(""),
    maxBuffer: 64 * 1024 * 1024,
  });
  let offset = 0;
  for (const { path, oid } of selected) {
    const end = data.indexOf(10, offset);
    const [id, type, size] = data.toString("ascii", offset, end).split(" ");
    if (id !== oid || type !== "blob") throw new Error("Cannot read staged file: " + path);
    offset = end + 1;
    files.set(path, data.toString("utf8", offset, offset + Number(size)).replace(/\r\n/g, "\n"));
    offset += Number(size) + 1;
  }
  return files;
}
