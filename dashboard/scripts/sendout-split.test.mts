/**
 * Sendout via a hub (lib/sendout-split.ts): D001 → Pháp Y runs as D001 → D010, then
 * D010 → Pháp Y once the first is done, then the original is completed. The plan is
 * read off the day's lists alone; the writes are not covered here.
 *
 *   npx tsx scripts/sendout-split.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { planSplits, legOf, splitRouteOf, SENDOUT_LEG_LABEL, SPLIT_ROUTES, LEG1_LEAD_MIN } from "../src/lib/sendout-split";
import { PROXY_DRIVER_ID } from "../src/lib/cartrack";
import type { Job } from "../src/lib/types";

const TODAY = "2026-12-11";
const R = SPLIT_ROUTES[0];
const OTHER = "00000000-0000-0000-0000-000000000001";
const DRV = "11111111-2222-3333-4444-555555555555";
const NOW = 8 * 60; // 08:00

function job(id: number, from: string, to: string, over: Partial<Job> = {}, drop = 1, window?: string): Job {
  return {
    job_id: id, job_status_id: 2, delivery_driver_id: null, reference_number: "261210231840957",
    scheduled_delivery_ts: `${TODAY} 06:00:00`, labels: [],
    stops: [
      { stop_id: id * 10 + 1, stop_type_id: 1, stop_status_id: 1, customer_id: from,
        delivery_windows: window ? [{ time_from: `${window}:00+07`, time_to: "23:00:00+07" }] : [] },
      { stop_id: id * 10 + 2, stop_type_id: 2, stop_status_id: drop, customer_id: to },
    ],
    ...over,
  } as Job;
}
const orig = (over: Partial<Job> = {}, window?: string) => job(500, R.from, R.to, over, 1, window);
const leg = (id: number, kind: 1 | 2, over: Partial<Job> = {}, drop = 1) =>
  job(id, kind === 1 ? R.from : R.hub, kind === 1 ? R.hub : R.to,
    { labels: [SENDOUT_LEG_LABEL], reference_number: `261210231840957_x_500`, delivery_driver_id: DRV, job_status_id: 4, ...over }, drop);
const kinds = (jobs: Job[], now = NOW) => planSplits(jobs, TODAY, now).actions.map((a) => a.kind);

test("recognises the original by both ends, and a leg by label + reference", () => {
  assert.ok(splitRouteOf(orig()));
  assert.equal(splitRouteOf(job(1, R.from, OTHER)), null);
  assert.equal(splitRouteOf(leg(2, 1)), null);
  assert.deepEqual(legOf(leg(2, 1)), { orig: 500, kind: 1 });
  assert.deepEqual(legOf(leg(3, 2)), { orig: 500, kind: 2 });
  assert.equal(legOf(job(4, R.from, R.hub, { reference_number: "x_500" })), null); // no label
});

test("a new unassigned original is parked and gets leg 1", () => {
  assert.deepEqual(kinds([orig()]), ["park", "leg1"]);
  assert.deepEqual([...planSplits([orig()], TODAY, NOW).originals], [500]);
});

test("parked with leg 1 under way: nothing to do", () => {
  assert.deepEqual(kinds([orig({ delivery_driver_id: PROXY_DRIVER_ID, job_status_id: 4 }), leg(601, 1)]), []);
});

test("leg 2 only once leg 1 is done — job completed or its drop-off stop is", () => {
  const o = orig({ delivery_driver_id: PROXY_DRIVER_ID, job_status_id: 4 });
  assert.deepEqual(kinds([o, leg(601, 1, { job_status_id: 5 })]), ["leg2"]);
  assert.deepEqual(kinds([o, leg(601, 1, {}, 4)]), ["leg2"]);
});

test("leg 2 under way: wait; leg 2 done: complete the original", () => {
  const o = orig({ delivery_driver_id: PROXY_DRIVER_ID, job_status_id: 4 });
  assert.deepEqual(kinds([o, leg(601, 1, { job_status_id: 5 }), leg(602, 2)]), []);
  const plan = planSplits([o, leg(601, 1, { job_status_id: 5 }), leg(602, 2, { job_status_id: 5 })], TODAY, NOW);
  assert.deepEqual(plan.actions.map((a) => a.kind), ["complete"]);
});

test("a cancelled leg counts as missing (the Redis mark stops a remake)", () => {
  const o = orig({ delivery_driver_id: PROXY_DRIVER_ID, job_status_id: 4 });
  assert.deepEqual(kinds([o, leg(601, 1, { job_status_id: 7 })]), ["leg1"]);
});

test("left alone: a real driver holds it, another day, already over", () => {
  assert.deepEqual(kinds([orig({ delivery_driver_id: DRV, job_status_id: 4 })]), []);
  assert.deepEqual(kinds([orig({ scheduled_delivery_ts: "2026-12-12 00:00:00" })]), []);
  assert.deepEqual(kinds([orig({ job_status_id: 5 })]), []);
  assert.equal(planSplits([orig({ delivery_driver_id: DRV })], TODAY, NOW).originals.size, 0);
});

test("a pickup window more than an hour away parks it but holds leg 1", () => {
  assert.deepEqual(kinds([orig({}, "10:00")]), ["park"]);
  const h = Math.floor((NOW + LEG1_LEAD_MIN) / 60), m = (NOW + LEG1_LEAD_MIN) % 60;
  assert.deepEqual(kinds([orig({}, `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`)]), ["park", "leg1"]);
});

test("a leg of another original does not count", () => {
  const o = orig({ delivery_driver_id: PROXY_DRIVER_ID, job_status_id: 4 });
  assert.deepEqual(kinds([o, leg(601, 1, { reference_number: "x_499" })]), ["leg1"]);
});

test("the same job twice in the lists is planned once", () => {
  assert.deepEqual(kinds([orig(), orig()]), ["park", "leg1"]);
});
