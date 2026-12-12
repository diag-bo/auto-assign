/**
 * Return-trip auto-complete (lib/return-autocomplete.ts): which open returns are
 * candidates, and when a driver's live fix counts as "at the drop-off PSC".
 * The dwell (two sightings a cycle apart) lives in Redis and is not covered here.
 *
 *   npx tsx scripts/return-autocomplete.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openReturns, insideDropoff, fixesOf, returnCreatedAt,
  ARRIVE_RADIUS_M, MIN_AGE_MIN, MAX_FIX_AGE_MIN,
} from "../src/lib/return-autocomplete";
import { PSC_RETURN_LABEL } from "../src/lib/job-filters";
import type { Job } from "../src/lib/types";

const TODAY = "2026-12-11";
const at = (hm: string) => new Date(`${TODAY}T${hm}:00+07:00`);
const LAB = { lat: 10.78, lon: 106.70 };
const PSC = { lat: 10.80, lon: 106.70 }; // ~2.2 km north
const DRV = "11111111-2222-3333-4444-555555555555";

function ret(over: Partial<Job> = {}, dropStatus = 1, pickupAt = LAB): Job {
  return {
    job_id: 900,
    job_status_id: 4,
    delivery_driver_id: DRV,
    reference_number: "D001→D046_13:18",
    labels: [PSC_RETURN_LABEL],
    driver: { delivery_driver_id: DRV, first_name: "Hiếu", last_name: "" },
    stops: [
      { stop_id: 1, stop_type_id: 1, stop_status_id: 1, customer_id: "lab", customer_name: "D001", latitude: pickupAt.lat, longitude: pickupAt.lon },
      { stop_id: 2, stop_type_id: 2, stop_status_id: dropStatus, customer_id: "psc", customer_name: "D046", latitude: PSC.lat, longitude: PSC.lon },
    ],
    ...over,
  } as unknown as Job;
}

const fix = (p: { lat: number; lon: number }, hm: string) => new Map([[DRV, { ...p, at: at(hm) }]]);

test("created time comes from the reference suffix", () => {
  assert.equal(returnCreatedAt(ret(), TODAY).getTime(), at("13:18").getTime());
  assert.equal(returnCreatedAt({ reference_number: "x", create_ts: `${TODAY} 09:05:00` }, TODAY).getTime(), at("09:05").getTime());
});

test("an open return old enough is a candidate", () => {
  const open = openReturns([ret()], at("13:40"), TODAY);
  assert.equal(open.length, 1);
  assert.equal(open[0].to, "D046");
});

test("not a candidate: too young, completed drop-off, other label, no driver, ends too close", () => {
  const young = at("13:18").getTime() + (MIN_AGE_MIN - 1) * 60_000;
  assert.equal(openReturns([ret()], new Date(young), TODAY).length, 0);
  assert.equal(openReturns([ret({}, 4)], at("13:40"), TODAY).length, 0);
  assert.equal(openReturns([ret({ job_status_id: 7 })], at("13:40"), TODAY).length, 0);
  assert.equal(openReturns([ret({ labels: ["🛵 Vận chuyển mẫu PSC"] })], at("13:40"), TODAY).length, 0);
  assert.equal(openReturns([ret({ delivery_driver_id: null })], at("13:40"), TODAY).length, 0);
  assert.equal(openReturns([ret({}, 1, { lat: PSC.lat + 0.001, lon: PSC.lon })], at("13:40"), TODAY).length, 0);
});

test("a driver arrived at the PSC but not tapped (stop status 3) is still a candidate", () => {
  assert.equal(openReturns([ret({}, 3)], at("13:40"), TODAY).length, 1);
});

test("inside the circle with a fresh fix after creation → arrived", () => {
  const open = openReturns([ret()], at("13:40"), TODAY);
  const near = { lat: PSC.lat + 0.001, lon: PSC.lon }; // ~110 m
  const got = insideDropoff(open, fix(near, "13:38"), at("13:40"));
  assert.equal(got.length, 1);
  assert.ok(got[0].distanceM < ARRIVE_RADIUS_M);
});

test("outside the circle, stale fix, or fix from before the return → not arrived", () => {
  const open = openReturns([ret()], at("14:00"), TODAY);
  assert.equal(insideDropoff(open, fix({ lat: PSC.lat + 0.003, lon: PSC.lon }, "13:58"), at("14:00")).length, 0); // ~330 m
  const stale = at("14:00").getTime() - (MAX_FIX_AGE_MIN + 1) * 60_000;
  assert.equal(insideDropoff(open, new Map([[DRV, { ...PSC, at: new Date(stale) }]]), at("14:00")).length, 0);
  assert.equal(insideDropoff(open, fix(PSC, "13:10"), at("14:00")).length, 0);
  assert.equal(insideDropoff(open, new Map(), at("14:00")).length, 0);
});

test("live list → fixes, skipping rows with no position or stamp", () => {
  const m = fixesOf([
    { deliveryDriverId: "a", latitude: 10.8, longitude: 106.7, positionUpdatedTs: "2026-12-11 13:38:51.704844+07" },
    { deliveryDriverId: "b", latitude: null, longitude: null, positionUpdatedTs: "2026-12-11 13:38:51+07" },
    { deliveryDriverId: "c", latitude: 10.8, longitude: 106.7, positionUpdatedTs: null },
    { deliveryDriverId: "d", latitude: 0, longitude: 0, positionUpdatedTs: "2026-12-11 13:38:51+07" },
  ]);
  assert.deepEqual([...m.keys()], ["a"]);
  assert.equal(m.get("a")!.at.getTime(), new Date(`${TODAY}T13:38:51+07:00`).getTime());
});
