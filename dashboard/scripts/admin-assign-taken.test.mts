/**
 * "Gán thủ công" (POST /api/admin/assign) refuses a job that already has a real driver,
 * and still takes one that has none or is parked on a proxy.
 *
 * Offline: fetch is stubbed, no Redis, no Supabase.
 * Run: npx tsx scripts/admin-assign-taken.test.mts
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

for (const k of Object.keys(process.env)) if (/^(KV_|UPSTASH_|SUPABASE|NEXT_PUBLIC_SUPABASE)/.test(k)) delete process.env[k];
process.env.CARTRACK_AUTH = `Basic ${Buffer.from("TEST:pw").toString("base64")}`;
process.env.CARTRACK_WEB_PASS = "pw";
process.env.CARTRACK_REJECT_PROXY_DRIVER_ID = "00000000-0000-4000-8000-00000000000f";

const HOLDER = "00000000-0000-4000-8000-000000000001";
const PICKED = "00000000-0000-4000-8000-000000000002";
const stops = [
  { stopId: 1, stopTypeId: 1, stopStatusId: 1, customerId: "c1" },
  { stopId: 2, stopTypeId: 2, stopStatusId: 1, customerId: "c2" },
];

let rpcJob: Record<string, unknown> | null = null; // null = the RPC read fails, REST answers
let restJob: Record<string, unknown> = {};
let assigns: string[] = [];
const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body, headers: { getSetCookie: () => ["CTSID=test; Path=/"] } });

globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const url = String(input);
  const method = /"method":"(\w+)"/.exec(String(init?.body ?? ""))?.[1] ?? "";
  if (method === "ct_login") return reply({ result: { status: "SUCCEEDED" } });
  if (method === "delivery_get_job_details") return rpcJob ? reply({ result: { jobs: [rpcJob] } }) : reply({}, false);
  if (method === "delivery_route_slice_jobs_assign") { assigns.push(url); return reply({ result: { assignedJobIds: [7] } }); }
  if (url.includes("/jobs/assign/")) { assigns.push(url); return reply({ data: {} }); }
  if (/\/jobs\/7$/.test(url)) {
    assert.notEqual(init?.method, "PUT", "unexpected job write");
    return reply({ data: restJob });
  }
  return reply({}, false); // live GPS, driver list: unreadable
}) as unknown as typeof fetch;

const { POST } = await import("../src/app/api/admin/assign/route.ts");
const { PROXY_DRIVER_ID } = await import("../src/lib/cartrack.ts");

async function assign(driverId = PICKED) {
  assigns = [];
  // env=uat: the same guard, without the run-log and Zalo steps that follow a prod assign.
  const res = await POST(new NextRequest("http://localhost/api/admin/assign", {
    method: "POST", body: JSON.stringify({ job_id: 7, driver_id: driverId, env: "uat" }),
  }));
  return { status: res.status, body: await res.json(), writes: assigns.length };
}
process.env.CARTRACK_AUTH_UAT = process.env.CARTRACK_AUTH;
process.env.CARTRACK_WEB_PASS_UAT = "pw";

const job = (extra: Record<string, unknown>) => ({ jobId: 7, jobStatusId: 4, stops, ...extra });

// A real driver holds it: refused by name, nothing written.
rpcJob = job({ deliveryDriverId: HOLDER, driver: { firstName: "F - C - DC000001", lastName: "Tài Xế A" } });
let r = await assign();
assert.equal(r.status, 409);
assert.match(r.body.error, /Chuyến đã có tài xế: Tài Xế A —/);
assert.equal(r.writes, 0);

// Same driver picked again: also refused, there is nothing to do.
r = await assign(HOLDER);
assert.deepEqual([r.status, r.writes], [409, 0]);

// Cartrack's status can lag behind the driver id (AGENTS.md rule 15).
rpcJob = job({ jobStatusId: 2, deliveryDriverId: HOLDER, driver: null });
r = await assign();
assert.deepEqual([r.status, r.writes], [409, 0]);
assert.match(r.body.error, /^Chuyến đã có tài xế —/);

// RPC read down: the REST answer spells the name differently and is refused the same way.
rpcJob = null;
restJob = { job_id: 7, job_status_id: 4, delivery_driver_id: HOLDER, driver: { first_name: "P - C - PT000001", last_name: "Tài Xế B" }, stops: [] };
r = await assign();
assert.equal(r.status, 409);
assert.match(r.body.error, /Tài Xế B/);
assert.equal(r.writes, 0);

// Nobody, or a proxy: assigned as before.
for (const holder of [null, PROXY_DRIVER_ID, process.env.CARTRACK_REJECT_PROXY_DRIVER_ID!]) {
  rpcJob = job({ jobStatusId: holder ? 4 : 2, deliveryDriverId: holder, driver: null });
  r = await assign();
  assert.deepEqual([r.status, r.writes], [200, 1], `holder ${holder}: ${JSON.stringify(r.body)}`);
}

// The closed-job guard still answers first.
rpcJob = job({ jobStatusId: 5, deliveryDriverId: HOLDER, driver: null });
r = await assign();
assert.equal(r.status, 409);
assert.match(r.body.error, /không thể gán/);

console.log("admin-assign-taken: ok");
