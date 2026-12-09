// The MISA shift push, offline: the order of calls, what stops it, and the body.
import assert from "node:assert/strict";
import { importShiftFile, cookiePage } from "../lib/misa.mjs";

const calls = [];
let validate = { Success: 2, Error: 0, Total: 2, Data: [] };
globalThis.fetch = async (url, opt) => {
  const path = new URL(url).pathname.split("/").slice(-2).join("/");
  calls.push({ path, body: typeof opt.body === "string" ? JSON.parse(opt.body) : opt.body, cookie: opt.headers?.Cookie });
  const data = path.startsWith("BaseImport/load-info") ? { FileName: "srv.xlsx" }
    : path === "BaseImport/validate" ? validate : path === "api/BaseImport" ? { ok: 1 } : { ColumnMappings: [] };
  return { status: 200, text: async () => JSON.stringify({ Success: true, Data: data }) };
};
const page = cookiePage("c=1");
const args = { bytes: new Uint8Array([1, 2]), fileName: "f.xlsx", captions: ["01/02/2027", "02/02/2027"], keepBlank: false };

// check only: upload → mapping → validate, nothing imported
let r = await importShiftFile(page, { ...args, apply: false });
assert.deepEqual(calls.map((c) => c.path), ["BaseImport/load-info", "BaseImport/mapping", "BaseImport/validate"]);
assert.equal(r.imported, false);
assert.ok(calls[0].body instanceof FormData && calls[0].body.get("Files"));
assert.equal(calls[0].cookie, "c=1");
const body = calls[2].body;
assert.equal(body.FileName, "srv.xlsx");
assert.equal(body.HeaderIndex, 5);
assert.equal(body.CustomParam.IsNotUpdateEmptyValue, false);
assert.deepEqual(body.ColumnMappings[1].ImportFields, [{ ImportFieldCaption: "01/02/2027", ImportFieldIndex: 6 }, { ImportFieldCaption: "02/02/2027", ImportFieldIndex: 7 }]);

// apply: beforeSend runs before the import, import posts the same body
calls.length = 0;
const order = [];
r = await importShiftFile(page, { ...args, apply: true, beforeSend: async () => order.push(calls.length) });
assert.deepEqual(calls.map((c) => c.path), ["BaseImport/load-info", "BaseImport/mapping", "BaseImport/validate", "api/BaseImport"]);
assert.deepEqual(order, [3]);
assert.equal(r.imported, true);
assert.deepEqual(calls[3].body, calls[2].body);

// beforeSend throwing stops the import
calls.length = 0;
await assert.rejects(importShiftFile(page, { ...args, apply: true, beforeSend: async () => { throw new Error("no log"); } }));
assert.ok(!calls.some((c) => c.path === "api/BaseImport"));

// a row MISA refuses stops it
calls.length = 0;
validate = { Success: 1, Error: 1, Total: 2, Data: [] };
r = await importShiftFile(page, { ...args, apply: true });
assert.equal(r.imported, false);
assert.ok(!calls.some((c) => c.path === "api/BaseImport"));

console.log("shift-import: all assertions passed");
