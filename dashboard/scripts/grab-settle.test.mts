// npx --no-install tsx scripts/grab-settle.test.mts — after Grab says how an order ended: which
// jobs get completed, and when another order may be bought. No Cartrack, no database.
import assert from "node:assert/strict";
import { MAX_ATTEMPTS, settleOne, type SettleDeps } from "../src/lib/grab-settle";
import type { GrabRequest } from "../src/lib/grab-request";

const row = (x: Partial<GrabRequest>) => ({ id: 7, job_id: 111, attempt: 1, order_code: "IN-3-ABC", created_by: "Mẫu", note: "Hàng dễ vỡ",
  pickup_name: "D020", pickup_phone: "0900000001", dropoff_name: "D001", dropoff_phone: "0900000002", fare_vnd: 36000, driver_name: "X", ...x }) as GrabRequest;
type Job = Awaited<ReturnType<SettleDeps["check"]>>;
const open = { ok: true, jobId: 111, data: { items: [{ tracking_number: "BATCH1" }] } } as Job;
const refused = (status: number, error: string, done?: true) => ({ ok: false, status, error, done }) as Job;
async function run(r: GrabRequest, job: Job, over: Partial<SettleDeps> = {}) {
  const did: unknown[] = [];
  const s = await settleOne(r, {
    check: async (id, env) => { assert.deepEqual([id, env], [111, "prod"]); return job; },
    complete: async (_j, items) => { did.push(["complete", items.map((i) => i.tracking_number)]); return { ok: true }; },
    insert: async (x) => { did.push(["insert", x]); return { id: 8 }; }, ...over,
  }, new Date("2026-12-29T09:00:00Z"));
  return { ...s, did };
}

// Delivered.
const done = await run(row({ job_todo: "complete" }), open);
assert.equal(done.todo, null);
assert.deepEqual(done.did, [["complete", ["BATCH1", "IN-3-ABC"]]], "completed once, batch codes kept, order code added");
const already = await run(row({ job_todo: "complete" }), refused(409, "Chuyến đã hoàn thành rồi", true));
assert.deepEqual([already.todo, already.did], [null, []], "already completed: nothing to do");
const taken = await run(row({ job_todo: "complete" }), refused(409, "tài xế đã hoàn thành lấy mẫu"));
assert.deepEqual([taken.todo, taken.did], ["look", []], "one of our drivers picked it up: a person looks");
const half = await run(row({ job_todo: "complete" }), open, { complete: async () => ({ ok: false, status: 502, error: "x" }) });
assert.equal(half.todo, undefined, "a failed completion is tried again");

// Cancelled.
const again = await run(row({ job_todo: "rebook" }), open);
assert.equal(again.todo, null);
const [, made] = again.did[0] as [string, Record<string, unknown>];
assert.deepEqual([made.job_id, made.attempt, made.rebook_of, made.queued_at, made.pickup_phone, made.note], [111, 2, 7, "2026-12-29T09:00:00.000Z", "0900000001", "Hàng dễ vỡ"]);
for (const k of ["id", "order_code", "fare_vnd", "driver_name", "status"]) assert.ok(!(k in made), `${k} belongs to the cancelled order`);
for (const why of [refused(404, "Job not found"), refused(409, "Chuyến đã huỷ/thất bại"), refused(409, "tài xế đã hoàn thành lấy mẫu")]) {
  const no = await run(row({ job_todo: "rebook" }), why);
  assert.deepEqual([no.todo, no.did], [null, []], "no job left to do: nothing is bought");
}
// Completed by hand when the courier took the samples, then Grab cancelled (seen as a gap 2026-12-29).
const stranded = await run(row({ job_todo: "rebook" }), refused(409, "Chuyến đã hoàn thành rồi", true));
assert.deepEqual([stranded.todo, stranded.did], ["look", []], "a person looks for the samples, nothing is bought");
assert.match(stranded.note, /cần kiểm tra mẫu/);
for (const todo of ["rebook", "complete"] as const) {
  const later = await run(row({ job_todo: todo }), refused(502, "HTTP 503"));
  assert.deepEqual([later.todo, later.did], [undefined, []], "Cartrack silent: try again, buy nothing");
}
const capped = await run(row({ job_todo: "rebook", attempt: MAX_ATTEMPTS }), open);
assert.deepEqual([capped.todo, capped.did], ["look", []], "not a fourth order");
const clash = (name: string) => run(row({ job_todo: "rebook" }), open, { insert: async () => { throw new Error(`duplicate key "${name}"`); } });
assert.equal((await clash("grab_requests_rebook_of")).todo, null, "already copied");
assert.equal((await clash("grab_requests_one_per_job")).todo, null, "someone booked it by hand");
await assert.rejects(clash("connection lost"));
const jobless = await run(row({ job_todo: "rebook", job_id: null }), open);
assert.deepEqual([jobless.todo, jobless.did], ["look", []]);
console.log("grab-settle: ok");
