// Run: npx tsx scripts/leave-gen.test.mts — fake Redis + fake Supabase, no network.
// A warm instance re-reads the leave blob only when the leave:gen stamp moves,
// or after the 1h backstop — never on the plain 5-minute clock it used to.
import assert from "node:assert/strict";
import { vnDate } from "../src/lib/time";

process.env.KV_REST_API_URL = "https://leave-gen.test";
process.env.KV_REST_API_TOKEN = "test";
process.env.SUPABASE_URL = "https://supabase.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";

const store = new Map<string, string>();
const L2 = "leave:master:v2:entries";
const OLD_L2 = "leave:master:v1:entries";
let l2Reads = 0;
let dbReads = 0;
let leaveFrom = vnDate();

function command([name, key, ...args]: string[]): unknown {
  switch (name.toUpperCase()) {
    case "GET": if (key === L2) l2Reads++; return store.get(key) ?? null;
    case "SET": store.set(key, args[0]); return "OK";
    case "DEL": return [key, ...args].filter((k) => store.delete(k)).length;
    default: throw new Error(`Unexpected Redis command: ${name}`);
  }
}

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("https://leave-gen.test")) {
    const body = JSON.parse(String(init?.body));
    const batched = Array.isArray(body[0]);
    const encode = (v: unknown): unknown => typeof v === "string" && v !== "OK" ? Buffer.from(v).toString("base64") : v;
    const results = (batched ? body : [body]).map((c: unknown[]) => ({ result: encode(command(c.map(String))) }));
    return Response.json(batched ? results : results[0]);
  }
  assert.ok(url.startsWith("https://supabase.invalid/rest/v1/"), `Unexpected request: ${url}`);
  if (url.includes("master_drivers")) return Response.json([{ driver_id: "00000000-0000-0000-0000-000000000001", first_name: "An", last_name: "", roster: { Driver: "DC100001 An" } }]);
  assert.ok(url.includes("master_leave_read"), `Unexpected request: ${url}`);
  dbReads++;
  return Response.json([{ id: 1, source_uid: "x", source_row: 2, revision: 1, row_data: { "Loại Nghỉ": "Nghỉ phép" },
    linked_driver_id: "00000000-0000-0000-0000-000000000001", starts_on: leaveFrom, ends_on: leaveFrom,
    starts_at: null, ends_at: null, master_leave_substitutes: [] }]);
};

let now = Date.now();
Date.now = () => now;
const minutes = (m: number) => { now += m * 60_000; };
const { loadLeaveEntries, invalidateLeaveCache } = await import("../src/lib/leave-config");
const { packBlob, unpackBlob } = await import("../src/lib/redis-blob");
type Blob = { gen: string | null; entries: { leave_from: string }[]; invalid: unknown[] };

await loadLeaveEntries();
assert.equal(dbReads, 1, "first load reads Supabase");
assert.ok(store.get(L2)?.startsWith("gz1:"), "the shared copy is packed");
assert.equal(store.has(OLD_L2), false, "and never written where older code would read it");
assert.equal(unpackBlob<Blob>(store.get(L2))?.entries[0]?.leave_from, leaveFrom, "and unpacks to the same leave");
const firstReads = l2Reads; // the cold load checks the blob once before Supabase

minutes(6);
await loadLeaveEntries();
assert.equal(l2Reads, firstReads, "past the 5-min clock with the stamp unchanged: no blob re-read");
assert.equal(dbReads, 1);

// Another instance files leave: it moves the stamp and drops the blob.
leaveFrom = "2099-01-01";
store.set("leave:gen", "moved");
store.delete(L2);
minutes(6);
const after = await loadLeaveEntries();
assert.equal(dbReads, 2, "a moved stamp reloads");
assert.equal(after[0]?.leave_from, "2099-01-01", "and serves the new leave");

const reads = l2Reads;
minutes(30);
await loadLeaveEntries();
assert.equal(l2Reads, reads, "still unchanged at 36 min: no blob re-read");
minutes(31);
await loadLeaveEntries();
assert.equal(l2Reads, reads + 1, "past the 1h backstop the blob is re-read even with no stamp change");

// Another server changed leave but its delete missed this key (older code only knows v1):
// the packed copy still carries the old stamp, so it is refused.
leaveFrom = "2099-02-02";
store.set("leave:gen", "moved-again");
minutes(6);
const beforeStale = dbReads;
assert.equal((await loadLeaveEntries())[0]?.leave_from, "2099-02-02", "a copy from before the change is never served");
assert.equal(dbReads, beforeStale + 1);

// A copy under the current stamp is used without Supabase, and an empty one never is.
store.set("leave:gen", "g3");
store.set(L2, packBlob({ gen: "g3", entries: [{ driver_id: "d", leave_from: "2099-03-03", subs: [] }], invalid: [] }));
minutes(6);
assert.equal((await loadLeaveEntries())[0]?.leave_from, "2099-03-03", "reads the packed copy");
assert.equal(dbReads, beforeStale + 1, "without Supabase");
for (const bad of [packBlob({ gen: "g4", entries: [], invalid: [] }), "gz1:broken"]) {
  store.set("leave:gen", "g4"); store.set(L2, bad);
  minutes(66);
  assert.equal((await loadLeaveEntries())[0]?.leave_from, "2099-02-02", "an empty or broken copy falls back to Supabase");
}
store.set(OLD_L2, "[]");

// Our own invalidation moves the stamp too, so other instances notice.
await invalidateLeaveCache();
assert.notEqual(store.get("leave:gen"), "moved", "invalidateLeaveCache moves the stamp");
assert.equal(store.has(L2) || store.has(OLD_L2), false, "and drops the blob, the old key's too");

console.log("PASS: leave blob re-read only on a stamp change or the 1h backstop");
