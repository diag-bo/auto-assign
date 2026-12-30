// Run: npx tsx scripts/psc-cache.test.mts — fake Redis, Supabase and Vercel purge, no network.
// A leave change drops the CDN copy of only that driver's branches, AFTER the caches behind
// it are cleared; the stamp the dashboard's poll carries is the one its leave was read under.
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { addDays, vnDate } from "../src/lib/time";

process.env.KV_REST_API_URL = "https://psc-cache.test";
process.env.KV_REST_API_TOKEN = "test";
process.env.SUPABASE_URL = "https://supabase.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";

const D = "00000000-0000-0000-0000-000000000001";
const store = new Map<string, string>();
const events: string[] = [];
const redisGets: string[] = [];
const db: string[] = [];
function command([name, key, ...args]: string[]): unknown {
  switch (name.toUpperCase()) {
    case "GET": redisGets.push(key); return store.get(key) ?? null;
    case "MGET": return [key, ...args].map((k) => store.get(k) ?? null);
    case "SET": store.set(key, args[0]); events.push(`set ${key}`); return "OK";
    case "DEL": return [key, ...args].filter((k) => { events.push(`del ${k}`); return store.delete(k); }).length;
    case "LRANGE": case "HGETALL": return [];
    case "HMGET": return args.map(() => null);
    default: throw new Error(`Unexpected Redis command: ${name}`);
  }
}
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("https://psc-cache.test")) {
    const body = JSON.parse(String(init?.body));
    const batched = Array.isArray(body[0]);
    const encode = (v: unknown): unknown => Array.isArray(v) ? v.map(encode)
      : typeof v === "string" && v !== "OK" ? Buffer.from(v).toString("base64") : v;
    const results = (batched ? body : [body]).map((c: unknown[]) => ({ result: encode(command(c.map(String))) }));
    return Response.json(batched ? results : results[0]);
  }
  assert.ok(url.startsWith("https://supabase.invalid/rest/v1/"), `Unexpected request: ${url}`);
  const table = url.slice("https://supabase.invalid/rest/v1/".length).split("?")[0];
  db.push(table);
  if (table === "master_drivers") return Response.json([{ driver_id: D, first_name: "An", last_name: "", roster: { Driver: "DC100001 An" } }]);
  if (table === "master_leave_read") return Response.json([{ id: 1, source_uid: "x", source_row: 2, revision: 1, row_data: { "Loại Nghỉ": "Nghỉ phép" },
    linked_driver_id: D, starts_on: vnDate(), ends_on: vnDate(), starts_at: null, ends_at: null, master_leave_substitutes: [] }]);
  if (table === "driver_shifts") return Response.json([{ driver_id: D, shift_date: vnDate(), start_time: "06:00:00", end_time: "15:00:00", source: "MISA" }]);
  return Response.json([]);
};
const purged: string[][] = [];
(globalThis as Record<symbol, unknown>)[Symbol.for("@vercel/request-context")] = {
  get: () => ({ purge: { dangerouslyDeleteByTag: async (t: string[]) => { purged.push(t); events.push("purge"); }, invalidateByTag: async () => { throw new Error("would serve the old list once more"); } } }),
};

const { pscDriversTags, pscDropTags, dropPscDrivers } = await import("../src/lib/psc-cache");
const { invalidateLeaveCache } = await import("../src/lib/leave-config");
const { invalidateConfigCache } = await import("../src/lib/config");

// A drop for one driver hits a branch that lists them and no other.
const branchA = pscDriversTags([D, "b", "b"]), branchB = pscDriversTags(["c"]);
assert.ok(pscDropTags([D]).some((t) => branchA.includes(t)));
assert.ok(!pscDropTags([D]).some((t) => branchB.includes(t)));
assert.ok(pscDropTags().every((t) => branchA.includes(t) && branchB.includes(t)), "nobody named = every branch");
assert.equal(new Set(branchA).size, branchA.length);
assert.ok(pscDriversTags(Array.from({ length: 300 }, (_, i) => `d${i}`)).length <= 128);

await invalidateLeaveCache([D]);
assert.deepEqual(purged, [[`psc-driver-${D}`]]);
assert.equal(events.at(-1), "purge", "purged last, once Redis is clear");
assert.ok(events.includes("del leave:master:v2:entries") && events.includes("set leave:gen"));
await dropPscDrivers([]);
assert.equal(purged.length, 1, "no driver, no purge");
await invalidateConfigCache();
assert.deepEqual(purged.at(-1), ["psc-drivers"], "a route change drops every branch");
await invalidateConfigCache({ rulesChanged: false });
assert.equal(purged.length, 2, "the engine's gap re-read leaves the branches alone");

// The leave endpoint: one read brings both days and the week, under the poll's stamp.
const { GET } = await import("../src/app/api/leave-status/route");
const { getStatusBundle } = await import("../src/lib/smart-log-kv");
const ask = async () => (await GET(new NextRequest(`http://localhost/api/leave-status?date=${vnDate()}&days=7`))).json();
let body = await ask();
assert.equal(body.today.length, 1);
assert.equal(body.today[0].shift, "06:00–15:00");
assert.equal(body.picked.days.length, 7);
assert.equal(body.picked.days[1].date, addDays(vnDate(), 1));
assert.equal((await getStatusBundle(10, false)).leaveGen, body.gen, "nothing changed: the poll asks for no reload");

// The switch and the stamp share one command; the switch must still read as before.
const armKey = "assign:arm_state";
store.set(armKey, JSON.stringify({ armedUntil: Date.now() + 60_000, armedBy: "test" }));
assert.equal((await getStatusBundle(10, false)).state?.armedBy, "test", "an armed engine still reads armed");
store.set(armKey, JSON.stringify({ armedUntil: Date.now() - 1, armedBy: "test" }));
assert.equal((await getStatusBundle(10, false)).state, null, "an expired one reads off");

redisGets.length = 0; db.length = 0;
body = await ask();
assert.ok(redisGets.filter((k) => k === "config:gen").length <= 2, `rules stamp read per tab, not per date: ${redisGets}`);
assert.ok(!db.includes("master_leave_read"), "unchanged leave is not read again");

// Another server changes leave: the poll's stamp moves, and the re-read agrees with it.
store.set("leave:gen", "moved"); store.delete("leave:master:v2:entries");
assert.notEqual((await getStatusBundle(10, false)).leaveGen, body.gen);
db.length = 0;
body = await ask();
assert.equal(body.gen, "moved");
assert.ok(db.includes("master_leave_read"), "and it reads the change at once, not after 5 minutes");

console.log("PASS: psc cache tags, purge order, leave stamp, one reload");
