// The MISA shift push, offline: the order of calls, what stops it, and the body.
import assert from "node:assert/strict";
import { importShiftFile, importConflicts, nextImportParam, cookiePage } from "../lib/misa.mjs";

const calls = [];
let validate = { Success: 2, Error: 0, Total: 2, Data: [] };
let importReply = null; // null = Success; else the whole body MISA sends back
let mappingFails = 0;    // how many mapping calls answer "Có lỗi trong quá trình xử lý" first
globalThis.fetch = async (url, opt) => {
  const path = new URL(url).pathname.split("/").slice(-2).join("/");
  calls.push({ path, body: typeof opt.body === "string" ? JSON.parse(opt.body) : opt.body, cookie: opt.headers?.Cookie });
  const data = path.startsWith("BaseImport/load-info") ? { FileName: "srv.xlsx" }
    : path === "BaseImport/validate" ? validate : path === "api/BaseImport" ? { ok: 1 } : { ColumnMappings: [] };
  if (path === "BaseImport/mapping" && mappingFails > 0) {
    mappingFails--;
    return { status: 200, text: async () => JSON.stringify({ Success: false, UserMessage: "Có lỗi trong quá trình xử lý" }) };
  }
  // importReply: one body for every import call, or a list answered in turn (then Success)
  const reply = path !== "api/BaseImport" ? null : Array.isArray(importReply) ? importReply.shift() : importReply;
  if (reply) return { status: 200, text: async () => JSON.stringify(reply) };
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

// the import answering 200 + Success false with ValidateInfo: conflicts, not "HTTP 200"
validate = { Success: 2, Error: 0, Total: 2, Data: [] };
importReply = { Success: false, ValidateInfo: [
  { Code: "IMPORT_EXISTING_OVERLAP", AdditionInfo: { ExistingConflicts: { EmployeeConflicts: [{ EmployeeCode: "DC1", FullName: "An" }], RemainingEmployeesCount: 3 } } },
  { Code: "IMPORT_MIN_REST_HOURS", AdditionInfo: { MinRestHoursViolation: { EmployeeViolations: [{ EmployeeCode: "DC2", FullName: "Bình" }], MinRestHours: 12, Action: 0 } } },
] };
calls.length = 0;
r = await importShiftFile(page, { ...args, apply: true });
assert.equal(r.imported, false);
assert.equal(r.error, null);
assert.deepEqual(r.conflicts.map((c) => [c.code, c.blocking, c.employees[0].code, c.more]),
  [["IMPORT_EXISTING_OVERLAP", false, "DC1", 3], ["IMPORT_MIN_REST_HOURS", false, "DC2", 0]]);
assert.ok(r.raw.includes("IMPORT_EXISTING_OVERLAP"));
assert.equal(calls.at(-1).body.CustomParam.SkipConflictCheck, undefined);

// skipConflicts = the screen's "Tiếp tục": same body plus SkipConflictCheck, on the import only
calls.length = 0;
importReply = null;
r = await importShiftFile(page, { ...args, apply: true, skipConflicts: true });
assert.equal(r.imported, true);
assert.equal(calls[2].body.CustomParam.SkipConflictCheck, undefined);
assert.deepEqual(calls[3].body.CustomParam, { ...calls[2].body.CustomParam, SkipConflictCheck: true });

// pure duplicates of what MISA holds go on by themselves (no "Vẫn đẩy", no second code)
const dup = { Code: "IMPORT_EXISTING_OVERLAP", AdditionInfo: { ExistingConflicts: { DuplicateCount: 14, OverlapCount: 0, EmployeeConflicts: [{ EmployeeCode: "DC1" }] } } };
const over = { Code: "OVER_RANGE_STANDARD", AdditionInfo: { IsBlockSave: false, Data: [{ EmployeeCode: "DC1" }] } };
calls.length = 0;
importReply = [{ Success: false, ValidateInfo: [dup] }];
r = await importShiftFile(page, { ...args, apply: true });
assert.equal(r.imported, true);
assert.deepEqual(r.passed, ["IMPORT_EXISTING_OVERLAP"]);
assert.deepEqual(calls.filter((c) => c.path === "api/BaseImport").map((c) => c.body.CustomParam.SkipConflictCheck), [undefined, true]);

// then "vượt công chuẩn" without the go-ahead: stops and asks
calls.length = 0;
importReply = [{ Success: false, ValidateInfo: [dup] }, { Success: false, ValidateInfo: [over] }];
r = await importShiftFile(page, { ...args, apply: true });
assert.equal(r.imported, false);
assert.deepEqual(r.conflicts.map((c) => c.code), ["OVER_RANGE_STANDARD"]);

// with it ("Vẫn đẩy"): CheckValidateImport false, as MISA's own onContinue (typeWarning 4)
calls.length = 0;
importReply = [{ Success: false, ValidateInfo: [over] }];
r = await importShiftFile(page, { ...args, apply: true, skipConflicts: true });
assert.equal(r.imported, true);
assert.deepEqual(calls.filter((c) => c.path === "api/BaseImport").map((c) => [c.body.CustomParam.SkipConflictCheck, c.body.CustomParam.CheckValidateImport]),
  [[true, true], [true, false]]);

// a blocking one never goes on, and nothing is sent more than three times
calls.length = 0;
importReply = [{ Success: false, ValidateInfo: [{ ...over, AdditionInfo: { IsBlockSave: true } }] }];
r = await importShiftFile(page, { ...args, apply: true, skipConflicts: true });
assert.equal(r.imported, false);
assert.equal(calls.filter((c) => c.path === "api/BaseImport").length, 1);
calls.length = 0;
importReply = { Success: false, ValidateInfo: [dup] };
r = await importShiftFile(page, { ...args, apply: true, skipConflicts: true });
assert.equal(r.imported, false);
assert.ok(calls.filter((c) => c.path === "api/BaseImport").length <= 3);
// a different shift already in MISA is overwritten without asking (user 2026-12-22)
const other = { ...dup, AdditionInfo: { ExistingConflicts: { DuplicateCount: 0, OverlapCount: 8 } } };
calls.length = 0;
importReply = [{ Success: false, ValidateInfo: [other] }];
r = await importShiftFile(page, { ...args, apply: true });
assert.equal(r.imported, true);
assert.deepEqual(calls.filter((c) => c.path === "api/BaseImport").map((c) => c.body.CustomParam.SkipConflictCheck), [undefined, true]);
// but not when MISA also warns about something else: that still waits for the person
const rest = { Code: "IMPORT_MIN_REST_HOURS", AdditionInfo: { MinRestHoursViolation: { Action: 0 } } };
assert.equal(nextImportParam({ CheckValidateImport: true }, importConflicts([other, rest]), false), null);
importReply = null;

// 200 with no reason at all still says what MISA sent
importReply = { Success: false };
r = await importShiftFile(page, { ...args, apply: true });
assert.match(r.error, /HTTP 200, MISA không nói lý do: \{"Success":false\}/);

// MISA's mapping hiccup: a fresh upload + mapping again, then on as normal
importReply = null;
calls.length = 0;
mappingFails = 1;
r = await importShiftFile(page, { ...args, apply: false, retryWaitsMs: [1, 1] });
assert.deepEqual(calls.map((c) => c.path), ["BaseImport/load-info", "BaseImport/mapping", "BaseImport/load-info", "BaseImport/mapping", "BaseImport/validate"]);
assert.equal(r.check.Success, 2);

// still refusing after the retries: stops before validate, nothing imported
calls.length = 0;
mappingFails = 3;
await assert.rejects(importShiftFile(page, { ...args, apply: true, retryWaitsMs: [1, 1] }), /mapping failed.*Có lỗi/);
assert.equal(calls.filter((c) => c.path === "BaseImport/mapping").length, 3);
assert.ok(!calls.some((c) => c.path === "BaseImport/validate" || c.path === "api/BaseImport"));
mappingFails = 0;

// blocking codes
assert.equal(importConflicts([{ Code: "IMPORT_MIN_REST_HOURS", AdditionInfo: { MinRestHoursViolation: { Action: 1 } } }])[0].blocking, true);
assert.equal(importConflicts([{ Code: "OVER_RANGE_STANDARD", AdditionInfo: { IsBlockSave: true, Data: [] } }])[0].blocking, true);
assert.equal(importConflicts([{ Code: "OVER_RANGE_STANDARD", AdditionInfo: { IsBlockSave: false } }])[0].blocking, false);
assert.equal(importConflicts([{ Code: "SOMETHING_NEW", Message: "x" }])[0].blocking, true);
assert.deepEqual(importConflicts(null), []);

console.log("shift-import: all assertions passed");
