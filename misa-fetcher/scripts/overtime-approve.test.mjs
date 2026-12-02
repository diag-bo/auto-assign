/**
 * Approving overtime (lib/misa.mjs + lib/run.mjs) against a fake MISA. Offline:
 * nothing here can reach the real one.
 *
 *   node scripts/overtime-approve.test.mjs
 */
import { approveOvertime, fetchOvertime, precheckOvertime } from "../lib/misa.mjs";
import { approvePendingOvertime } from "../lib/run.mjs";

let failures = 0;
const check = (label, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "ok  " : "FAIL"} ${label}${cond ? "" : ` — ${detail}`}`); };

// A page whose in-page fetch answers from a table, recording what was sent.
const fakePage = (answers) => {
  const sent = [];
  return { sent, waitForTimeout: async () => {}, evaluate: async (_f, { url, body }) => {
    const key = url.split("/").pop(); sent.push({ key, body });
    const a = answers[key]; if (a instanceof Error) throw a;
    return { status: a.status ?? 200, text: typeof a.body === "string" ? a.body : JSON.stringify(a.body) };
  } };
};
const yes = (Data) => ({ body: { Success: true, ValidateInfo: [], Data } });
const pass = { "validate-overtime-exceed": yes([]), "check-requests-warnings": yes(null), "check-overdue": yes({ IsAllValid: true }) };

check("all three pre-checks pass", (await precheckOvertime(fakePage(pass), 5)) === null);
const p = fakePage(pass); await precheckOvertime(p, 5);
check("they are sent as MISA's page sends them", JSON.stringify(p.sent) === JSON.stringify([
  { key: "validate-overtime-exceed", body: { OverTimeIDs: "5" } },
  { key: "check-requests-warnings", body: { RequestIDs: "5", CheckRequestWarningType: "ValidateTimesheetLock" } },
  { key: "check-overdue", body: { SubSystemCode: "OverTime", ListRequestID: "5" } }]), JSON.stringify(p.sent));
for (const [label, over] of [
  ["over the hour limit", { "validate-overtime-exceed": yes([{ FullName: "A" }]) }],
  ["limit answer not a list", { "validate-overtime-exceed": yes(null) }],
  ["timesheet locked", { "check-requests-warnings": { body: { Success: false, ValidateInfo: [{ Code: "TimesheetPeriodLocked" }] } } }],
  ["lock check down", { "check-requests-warnings": { status: 403, body: "" } }],
  ["overdue", { "check-overdue": yes({ IsAllValid: false }) }],
  ["overdue answer empty", { "check-overdue": yes(null) }],
]) check(`pre-check refuses: ${label}`, typeof (await precheckOvertime(fakePage({ ...pass, ...over }), 5)) === "string");

const send = async (a) => { const pg = fakePage({ "approve-request": a }); return [await approveOvertime(pg, 5), pg.sent]; };
let [said, sent] = await send(yes({ ValidateInfo: [] }));
check("clean success is a yes", said === null, said);
check("sends exactly the approve body", JSON.stringify(sent[0].body) === JSON.stringify({ RequestIDs: "5", Status: 2, Message: "" }), JSON.stringify(sent));
[said] = await send(yes({ ValidateInfo: [{ Code: "Invalid_Approver_Request" }] }));
check("success with a refusal inside is a NO", typeof said === "string" && said.includes("người duyệt"), said);
[said] = await send({ body: { Success: true, ValidateInfo: [{ Code: "X", ErrorMessage: "no" }], Data: null } });
check("refusal at the top level is a NO", said === "no", said);
[said, sent] = await send({ status: 500, body: "" });
check("a 500 is never sent again", typeof said === "string" && sent.length === 1, `${said} ×${sent.length}`);
[said] = await send(new Error("socket"));
check("a dropped call is not a yes", typeof said === "string", said);

// The whole run: what is sent, and what the re-read says.
const ME = 7, creds = { username: "u", password: "p", totpSecret: "t" };
const run = async ({ ids = [1], verdicts = { 1: null }, before, after, done = [], said = null, pre = null, deadline, vet, rereadFails = false, session, keptAlive = true }) => {
  const calls = { sent: [], saved: null, closed: false, launched: false, pages: [] }; let reads = 0;
  before ??= ids.map((id) => ({ OverTimeID: id, ApprovalToID: ME, FromDate: "2026-11-21T17:00" }));
  const misa = {
    createSession: async () => { calls.launched = true; return { browser: { close: async () => { calls.closed = true; } }, context: { cookies: async () => [{ name: "x-sessionid", value: "new" }] }, page: {} }; },
    ensureLoggedIn: async () => {},
    fetchMisaUserId: async (p) => { calls.pages.push(p.cookie ?? "browser"); if (p.cookie && !keptAlive) throw new Error("401"); return ME; },
    fetchOvertime: async (_p, s) => { reads++; if (reads > 2 && rereadFails) throw new Error("down"); return s === 1 ? (reads > 2 ? after : before) : reads > 2 ? done.map((id) => ({ OverTimeID: id })) : []; },
    precheckOvertime: async () => pre, approveOvertime: async (_p, id) => { calls.sent.push(id); return said; },
    saveOvertimeSnapshot: async (r) => { calls.saved = r; },
  };
  const results = await approvePendingOvertime({ creds, ids, deadline, misa, session, vet: vet ?? (async () => new Map(Object.entries(verdicts).map(([k, v]) => [Number(k), v]))) }).catch((e) => ({ error: e.message }));
  return { results, calls };
};
let r = await run({ after: [], done: [1] });
check("approved when MISA lists it approved", r.results[0].outcome === "approved" && r.calls.saved?.length === 0 && r.calls.closed, JSON.stringify(r));
r = await run({ after: [], done: [1], said: "MISA từ chối (HTTP 500)" });
check("approved after all, though the reply was an error", r.results[0].outcome === "approved");
r = await run({ after: [{ OverTimeID: 1, ApprovalToID: ME }] });
check("a yes MISA did not keep is NOT reported approved", r.results[0].outcome === "refused", JSON.stringify(r.results));
r = await run({ after: [{ OverTimeID: 1, ApprovalToID: 99, ApprovalName: "Z" }] });
check("moved on to the next approver", r.results[0].outcome === "passed" && r.results[0].reason.includes("Z"));
r = await run({ after: [], rereadFails: true });
check("sent but not re-read is 'unknown', never 'refused'", r.results[0].outcome === "unknown", JSON.stringify(r.results));
r = await run({ ids: [1, 2, 3], verdicts: { 1: "no", 3: null }, after: [], done: [3] });
check("only the vetted one is sent; the rest say why", r.calls.sent.join() === "3" && r.results.map((x) => x.outcome).join() === "refused,refused,approved", JSON.stringify(r));
r = await run({ verdicts: { 1: "" } });
check("only an explicit null lets one through", !r.calls.sent.length);
r = await run({ pre: "khoá" });
check("a failed pre-check sends nothing", !r.calls.sent.length && r.results[0].reason === "khoá");
r = await run({ deadline: Date.now() - 1 });
check("past the deadline sends nothing", !r.calls.sent.length);
r = await run({ vet: async () => { throw new Error("log down"); } });
check("no audit log, nothing sent", !r.calls.sent.length && r.results.error === "log down" && r.calls.closed);

// A kept session skips the browser; a refused one logs in and is replaced.
const store = (v) => ({ v, get: async () => store.last.v, set: async (c) => { store.last.v = c; } });
store.last = store("x-sessionid=old");
r = await run({ after: [], done: [1], session: store.last });
check("kept session: approved with no browser", r.results[0].outcome === "approved" && !r.calls.launched && r.calls.pages.join() === "x-sessionid=old", JSON.stringify(r));
r = await run({ after: [], done: [1], session: store.last, keptAlive: false });
check("refused session: logs in, approves, keeps the new one", r.results[0].outcome === "approved" && r.calls.launched && r.calls.closed && store.last.v === "x-sessionid=new", JSON.stringify(r));
store.last = store(null);
r = await run({ after: [], done: [1], session: store.last });
check("no session yet: logs in and keeps it", r.calls.launched && store.last.v === "x-sessionid=new");
r = await run({ after: [], done: [1], session: { get: async () => { throw new Error("redis down"); }, set: async () => { throw new Error("redis down"); } } });
check("store down: still approves through the browser", r.results[0].outcome === "approved" && r.calls.launched);

// Newest-first reading: stops past the day, but never trusts an order it did not see.
const list = (n, day) => Array.from({ length: n }, (_, i) => ({ OverTimeID: `${day}-${i}`, ToDate: `${day}T10:00` }));
const pages = (...ps) => { let n = 0; return { reads: () => n, waitForTimeout: async () => {}, evaluate: async () => ({ status: 200, text: JSON.stringify({ Success: true, Data: ps[n++] ?? [] }) }) }; };
let pg = pages([...list(99, "2026-11-21"), ...list(1, "2026-11-01")], list(100, "2026-10-01"));
check("stops once past the day", (await fetchOvertime(pg, 2, "2026-11-20")).length === 99 && pg.reads() === 1);
pg = pages([...list(1, "2026-11-01"), ...list(99, "2026-10-01")].reverse(), list(5, "2026-11-25"));
check("order not honoured → reads on and still finds it", (await fetchOvertime(pg, 2, "2026-11-20")).length === 5 && pg.reads() === 2);
pg = pages(list(100, "2026-11-25"), [...list(1, "2026-11-22"), ...list(1, "2026-11-01")]);
check("a full page all within the day reads the next", (await fetchOvertime(pg, 2, "2026-11-20")).length === 101);

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log("\nall passed");
