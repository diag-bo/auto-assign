/**
 * Hiệu Suất → "Hôm nay": today's rides are cut from the stored day (slim jobs), the
 * sealed ones from the raw timeline. Same stops must give the same rides, or a driver's
 * list would change overnight.
 *
 *   npx tsx scripts/tat-today.test.mts
 */
import assert from "node:assert/strict";
import type { TimelineRoute, TimelineStop } from "../src/lib/types";

const { legsForRoute } = await import("../src/lib/tat");
const { timelineRoutesToJobs } = await import("../src/lib/cartrack");
const { slimJob } = await import("../src/lib/day-snapshot");
const { todayLegs } = await import("../src/lib/tat-today");
const { savedDistancesForPairs } = await import("../src/lib/distance-cache");

const DATE = "2026-12-31", DRV = "11111111-1111-1111-1111-111111111111";
const at = (t: string | null) => (t ? `${DATE} ${t}.123456+07` : null);
const stop = (o: { id: number; job: number; type: number; cust: string; name: string; arr: string | null; done: string | null; label?: string; ref?: string }) => ({
  stopId: o.id, jobId: o.job, stopTypeId: o.type, stopStatusId: o.done ? 4 : 2, customerId: o.cust, customerName: o.name,
  deliveryDriverId: DRV, referenceNumber: o.ref ?? "", jobStatusId: 4, jobLabels: o.label ? [{ label: o.label }] : [],
  latitude: 10.7, longitude: 106.6, deliveryWindows: [], scheduledDeliveryTs: at("06:00:00"),
  activityStartedTs: null, activityArrivedTs: at(o.arr), activityCompletedTs: at(o.done),
}) as unknown as TimelineStop;

const route: TimelineRoute = { routeId: `driver_${DRV}`, orderedStops: [
  stop({ id: 9, job: 90, type: 3, cust: "D014", name: "BRA - D014", arr: "06:50:00", done: "06:55:00", ref: "CHAMCONG", label: "check_in" }),
  stop({ id: 1, job: 10, type: 1, cust: "A", name: "Clinic A", arr: "07:00:00", done: "07:10:00" }),
  stop({ id: 2, job: 11, type: 1, cust: "A", name: "Clinic A", arr: null, done: "07:15:00" }),   // same visit
  stop({ id: 3, job: 12, type: 1, cust: "B", name: "Clinic B", arr: null, done: "07:40:00" }),   // never tapped "đã đến"
  stop({ id: 4, job: 10, type: 2, cust: "D001", name: "BRA - D001", arr: "08:05:00", done: "08:10:00" }),
  stop({ id: 5, job: 11, type: 2, cust: "D001", name: "BRA - D001", arr: "08:05:00", done: "08:12:00" }),
  stop({ id: 6, job: 13, type: 2, cust: "D007", name: "BRA - D007", arr: "08:50:00", done: "08:55:00" }), // lab → branch
  stop({ id: 7, job: 14, type: 1, cust: "C", name: "Clinic C", arr: "09:20:00", done: "09:25:00" }),
  stop({ id: 8, job: 12, type: 2, cust: "D001", name: "BRA - D001", arr: null, done: null }),    // still to do
] };

const pick = (l: ReturnType<typeof legsForRoute>[number]) =>
  [l.seq, l.from_name, l.to_name, l.from_customer_id, l.to_customer_id, l.departed_ts, l.arrived_ts, l.tat_basis];
const sealed = legsForRoute(route, DATE).filter((l) => !l.unscored);
const slim = timelineRoutesToJobs([route]).map((j) => slimJob(j, null));
const today = todayLegs(slim, DRV, DATE);

assert.deepEqual(today.map(pick), sealed.map(pick), "today's rides are the sealed day's rides");
assert.deepEqual(today.map((l) => `${l.from_name} > ${l.to_name}`),
  ["Clinic A > Clinic B", "Clinic B > BRA - D001", "BRA - D007 > Clinic C"], "finished rides only, no attendance, no lab → branch");
assert.equal(today[0].departed_ts, `${DATE}T07:15:00+07:00`, "leaves when the last job there is done");
assert.equal(today[0].tat_basis, "completed", "no đã-đến tap is marked as estimated");
assert.deepEqual(todayLegs([], DRV, DATE), [], "a driver with no jobs has no rides");

// Never asks a map provider: with nothing saved, an unknown pair is null and no request goes out.
for (const k of ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "SUPABASE_URL"]) delete process.env[k];
let calls = 0;
globalThis.fetch = (async () => { calls++; throw new Error("no network"); }) as typeof fetch;
assert.deepEqual(await savedDistancesForPairs([{ from: { lat: 10.1, lon: 106.1 }, to: { lat: 10.2, lon: 106.2 } }]), [null]);
assert.equal(calls, 0, "no request for an unpriced pair");

// The whole read, against canned answers: this driver's stored jobs, their coordinates and
// one saved distance. Any other request (Cartrack, a map provider, a rebuild) fails the test.
{
  Object.assign(process.env, {
    KV_REST_API_URL: "https://redis.test", KV_REST_API_TOKEN: "t",
    SUPABASE_URL: "https://supabase.test", SUPABASE_SERVICE_ROLE_KEY: "k",
  });
  let stored = true;
  const builtAt = Date.parse(`${DATE}T09:30:00+07:00`);
  const hash = new Map<string, string>([
    ["__built__", String(builtAt)], ["__revision__", "r1"], [`d:${DRV}`, JSON.stringify(slim.map((j) => j.job_id))],
    ...slim.map((j) => [`j:${j.job_id}`, JSON.stringify(j)] as [string, string]),
  ]);
  const seen: string[] = [];
  const answer = (cmd: string[]): unknown => {
    const op = cmd[0].toLowerCase();
    seen.push(op);
    if (op === "hmget") return cmd.slice(2).map((f) => (stored ? hash.get(f) ?? null : null));
    if (op === "mget") return cmd.slice(1).map((k) => (k === "dist:v1:10.70000,106.60000>10.72000,106.62000"
      ? JSON.stringify({ distance_km: 6.2004, eta_mins: 29.6 }) : null));
    throw new Error(`unexpected redis command ${op}`);
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://redis.test")) {
      const body = JSON.parse(String(init?.body));
      return json(Array.isArray(body[0]) ? body.map((c: string[]) => ({ result: answer(c) })) : { result: answer(body) });
    }
    if (url.includes("/master_clients?")) return json([
      { customer_id: "A", latitude: 10.7, longitude: 106.6 }, { customer_id: "B", latitude: 10.72, longitude: 106.62 },
      { customer_id: "D001", latitude: 10.77, longitude: 106.66 },
    ]);
    if (url.includes("/road_distances?")) return json([]);
    throw new Error(`unexpected request ${url}`);
  }) as typeof fetch;

  const { ridesToday } = await import("../src/lib/tat-today");
  const day = await ridesToday(DRV, DATE, "prod");
  assert.equal(day?.builtAt, builtAt, "says when the stored day was fetched");
  assert.deepEqual(day!.rides.map((r) => [r.from, r.distance_km, r.benchmark_mins, r.estimated]), [
    ["Clinic A", 6.2, 34, true],               // 7 km → 28', map 30' → 30 + 4
    ["Clinic B", null, null, false],           // never priced → no km, no target
    ["BRA - D007", null, null, false],         // no coordinates on file
  ]);
  assert.ok(!day!.rides.some((r) => "on_time" in r || "tat_mins" in r), "no verdict and no minutes leave the server");
  assert.ok(!seen.includes("set") && !seen.includes("eval"), "never takes the rebuild lock or writes the day");
  stored = false;
  assert.equal(await ridesToday(DRV, DATE, "prod"), null, "no stored day → nothing, not a rebuild");
}

console.log("tat-today: ok");
