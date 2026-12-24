/**
 * KQ/VT hand-over rules, offline. Run: npx tsx scripts/kqvt.test.mts
 *
 * Which pickup the hand-over hangs on, when a waiting item is raised, who goes first
 * in a smart ranking, and who collects for a smart client.
 */
import assert from "node:assert/strict";
import { bookedStatus, cancelBlock, goBlock, chainFrom, deliverTodo, directVerdict, isNear, collectVerdict, handoverTarget, itemsText, legTodos, legVerdict, nearest, olderOpen, planDelivery, rankWithHolderFirst, rideFor, smartCollector, pickupDriverAt, KQVT_VIA, nearCollector, openJobs, servedPscs, waitingTooLong, raisesWaitRow, WAIT_ALERT_MS, type KqvtEntry } from "../src/lib/kqvt";
import { collectPayload, photoNote, withPhotoLinks } from "../src/lib/kqvt";
import { parseBooking } from "../src/lib/kqvt-request";
import { returnRideable } from "../src/lib/return-trips";
import { orderWithStopsNext, PROXY_DRIVER_ID } from "../src/lib/cartrack";
import { PSC_ROUTES } from "../src/lib/psc-routes-data";
import { PSC_DELIVERY_LABEL, PSC_RETURN_LABEL } from "../src/lib/job-filters";
import type { Job, Mapping } from "../src/lib/types";

const entry: KqvtEntry = {
  job_id: 1, psc: "PSC", psc_name: "D030", client_id: "X", client_name: "Khách X",
  items: [{ text: "📄 Kết quả", note: "", links: [] }], created_ms: 0, holder: "H",
};
const job = (id: number, driver: string | null, clientStopStatus: number, extra: Partial<Job> = {}) => ({
  job_id: id, job_status_id: driver ? 4 : 2, delivery_driver_id: driver, labels: [],
  stops: [
    { stop_type_id: 1, customer_id: "X", stop_status_id: clientStopStatus },
    { stop_type_id: 2, customer_id: "PSC", stop_status_id: 1 },
  ],
  ...extra,
}) as unknown as Job;

// The holder's not-started pickup at the client — nobody else's, never a started one.
assert.equal(handoverTarget(entry, [job(10, "B", 1), job(11, "H", 2), job(12, "H", 1)])?.job_id, 12);
assert.equal(handoverTarget(entry, [job(10, "B", 1), job(11, "H", 3)]), null);
// Never the collect job itself, never a cancelled job.
assert.equal(handoverTarget(entry, [job(13, "H", 1, { labels: [PSC_DELIVERY_LABEL] })]), null);
assert.equal(handoverTarget(entry, [job(14, "H", 1, { job_status_id: 7 })]), null);
// No holder yet → nothing to hang.
assert.equal(handoverTarget({ ...entry, holder: undefined }, [job(15, "H", 1)]), null);

// 24h counts from collection once collected, from booking before.
assert.equal(waitingTooLong({ ...entry, holder: undefined, created_ms: 0 }, WAIT_ALERT_MS + 1), true);
assert.equal(waitingTooLong({ ...entry, created_ms: 0, collected_ms: 10 }, WAIT_ALERT_MS + 1), false);
// Held by a driver (collect job completed) → no 24h row, however long (user, 2026-12-11).
assert.equal(raisesWaitRow({ ...entry, holder: "H", created_ms: 0, collected_ms: 0 }, WAIT_ALERT_MS * 3), false);
assert.equal(raisesWaitRow({ ...entry, holder: undefined, created_ms: 0 }, WAIT_ALERT_MS + 1), true);

// Holder first, the rest in their order; absent or already first → same array back.
const ranked = ["A", "B", "H", "C"];
assert.deepEqual(rankWithHolderFirst(ranked, "H", (x) => x), ["H", "A", "B", "C"]);
assert.equal(rankWithHolderFirst(ranked, "Z", (x) => x), ranked);
assert.equal(rankWithHolderFirst(["H", "A"], "H", (x) => x)[0], "H");

// Collector for a smart client: a logged-in, not-on-break candidate nearest the PSC.
const live = [
  { deliveryDriverId: "near-break", latitude: 10.0001, longitude: 106, isLoggedIn: true, onBreakSinceTs: "x" },
  { deliveryDriverId: "far", latitude: 10.2, longitude: 106, isLoggedIn: true },
  { deliveryDriverId: "near", latitude: 10.01, longitude: 106, isLoggedIn: true },
  { deliveryDriverId: "not-candidate", latitude: 10, longitude: 106, isLoggedIn: true },
];
assert.equal(nearest(["near-break", "far", "near"], live, 10, 106)?.deliveryDriverId, "near");
assert.equal(nearest(["nobody"], live, 10, 106), null);
// A collect job deleted (404) or cancelled drops its item; done by a driver = collected;
// unreadable, not found today, or still waiting → keep waiting. (34497484 was cancelled
// on 19/10 and sat until the 24h row, because cancelled jobs are on no daily list.)
const one = (status: number, driver: string | null, stop: number) =>
  ({ job_status_id: status, delivery_driver_id: driver, stops: [{ stop_status_id: stop }] }) as unknown as Job;
assert.equal(collectVerdict("gone"), "drop");
assert.equal(collectVerdict(one(7, null, 1)), "drop");
assert.equal(collectVerdict(one(5, "H", 4)), "collected");
assert.equal(collectVerdict(one(4, "H", 2)), "wait");
assert.equal(collectVerdict(one(2, null, 1)), "wait");
assert.equal(collectVerdict(null), "wait");
assert.equal(collectVerdict(undefined), "wait");
// Rejected ends an item like a cancel — the job status (3) or the PSC stop (5) — and a
// job completed with nobody real on it (admin "Completed manually" while parked on the
// proxy) is closed, never "held by the proxy" (2026-12-11: closed jobs stayed in Cần xử lý).
assert.equal(collectVerdict(one(3, "H", 1)), "drop");
assert.equal(collectVerdict(one(4, "H", 5)), "drop");
assert.equal(collectVerdict(one(5, null, 4)), "closed");
assert.equal(collectVerdict(one(5, PROXY_DRIVER_ID, 4)), "closed");
assert.equal(collectVerdict(one(4, PROXY_DRIVER_ID, 4)), "wait");

// Repeats counted, order kept.
const it = (text: string) => ({ text, note: "", links: [] });
assert.equal(itemsText([it("📄 Kết quả"), it("📄 Kết quả")]), "📄 Kết quả ×2");
assert.equal(itemsText([it("📦 Vật tư"), it("📄 Kết quả"), it("📦 Vật tư")]), "📦 Vật tư ×2 + 📄 Kết quả");
// Multi-leg: trace back from the client's default drop-off along the PSC routes.
const D001 = "3927b076-3af9-11ed-b939-506b8dbc8dfb", D002 = "7bc36d6c-3d6a-11ed-a1ac-506b8dbc8dfb";
const D007 = "debfa9a0-3d81-11ed-9ba7-506b8dbc8dfb", D014 = "c79d5fa2-3d85-11ed-a6db-506b8dbc8dfb";
assert.deepEqual(chainFrom(D014), [D014, D007, D001]);
assert.deepEqual(chainFrom(D001), [D001]);
// Plain case: booked where the client drops → auto-assigned there.
assert.deepEqual(planDelivery(D002, D002), { collectAt: D002, hops: [], autoAssign: true });
// Booked at D001 for a D001 client (or one with no drop-off) → auto-assigned too (2026-11-04);
// a D001 client booked elsewhere is not the plain case.
assert.deepEqual(planDelivery(D001, D001), { collectAt: D001, hops: [], autoAssign: true });
assert.deepEqual(planDelivery(D002, D001), { collectAt: D002, hops: [], autoAssign: false });
assert.deepEqual(planDelivery(D001, null), { collectAt: D001, hops: [], autoAssign: true });
assert.deepEqual(planDelivery(D002, null), { collectAt: D002, hops: [], autoAssign: false });
// On the chain → ride the returns down it; collect job waits at the drop-off.
assert.deepEqual(planDelivery(D001, D014), { collectAt: D014, hops: [D007, D014], autoAssign: false });
assert.deepEqual(planDelivery(D007, D014), { collectAt: D014, hops: [D014], autoAssign: false });
// Off the chain (no return runs D007 → D002) → collect at the booking PSC, unassigned.
assert.deepEqual(planDelivery(D007, D002), { collectAt: D007, hops: [], autoAssign: false });

const moving: KqvtEntry = { ...entry, holder: undefined, psc: D014, at: D001, hops: [D007, D014] };
assert.match(legTodos(moving).pickup, /mang về D007/);
assert.match(legTodos(moving).dropoff, /tại D007 \(chuyển tiếp D014\)/);
const ret = (id: number, from: string, to: string, pick: number, extra: Partial<Job> = {}) => ({
  job_id: id, job_status_id: 4, delivery_driver_id: "R", labels: [PSC_RETURN_LABEL],
  stops: [{ stop_type_id: 1, customer_id: from, stop_status_id: pick }, { stop_type_id: 2, customer_id: to, stop_status_id: 1 }],
  ...extra,
}) as unknown as Job;
const yes = () => true;
// The not-started return from where the items are to the next hop — nothing else.
assert.equal(rideFor(moving, [ret(1, D001, D002, 1), ret(2, D001, D007, 4), ret(3, D001, D007, 1)], yes)?.job_id, 3);
assert.equal(rideFor(moving, [ret(4, D001, D007, 1, { labels: [] })], yes), null);
assert.equal(rideFor(moving, [ret(5, D001, D007, 1)], () => false), null);
// Following the carrying return.
assert.equal(legVerdict({ job_status_id: 5, delivery_driver_id: "R", stops: [{ stop_type_id: 2, customer_id: D007, stop_status_id: 4 }] } as unknown as Job, D007), "arrived");
assert.equal(legVerdict(ret(6, D001, D007, 4), D007), "wait");
assert.equal(legVerdict(ret(7, D001, D007, 1, { job_status_id: 7 }), D007), "lost");
assert.equal(legVerdict("gone", D007), "lost");
assert.equal(legVerdict(null, D007), "wait");
assert.equal(legVerdict(ret(8, D001, D007, 1, { job_status_id: 3 }), D007), "lost");
assert.equal(legVerdict({ job_status_id: 4, delivery_driver_id: "R", stops: [{ stop_type_id: 2, customer_id: D007, stop_status_id: 5 }] } as unknown as Job, D007), "lost");

// Not the end-of-shift ride: due off within 30 min, or off shift, → no ride.
const at = (h: number, m: number) => new Date(Date.UTC(2026, 9, 25, h - 7, m));
const shift = (s: number, e: number) => ({ shift_start: { hours: s, minutes: 0 }, shift_end: { hours: e, minutes: 0 } }) as unknown as Mapping;
assert.equal(returnRideable([shift(7, 17)], at(16, 0)), true);
assert.equal(returnRideable([shift(7, 17)], at(16, 31)), false);
assert.equal(returnRideable([shift(7, 17)], at(18, 0)), false);
assert.equal(returnRideable([shift(7, 17), shift(16, 22)], at(16, 45)), true);
assert.equal(returnRideable([], at(23, 0)), true);
// What the PSC sees on /qr: its ending first, else where the item is on the list.
const tagged = (x: Partial<KqvtEntry>): KqvtEntry => ({ ...entry, holder: undefined, items: [{ text: "📄 Kết quả", note: "", links: [], bid: "b1" }], ...x });
assert.equal(bookedStatus("b1", { state: "giao", job: 9 }, []).tone, "done");
assert.equal(bookedStatus("b1", { state: "huy" }, []).status, "Chuyến lấy đã bị huỷ");
assert.equal(bookedStatus("b1", null, []).status, "Đang cập nhật");
assert.equal(bookedStatus("b1", null, [tagged({ job_id: 5, collector_name: "An" })]).status, "Chờ An lấy tại D030");
// The PSC reads the person, never Cartrack's "F - C - DC… " label.
assert.equal(bookedStatus("b1", null, [tagged({ job_id: 5, collector_name: "F - C - DC100320 Lý Chánh Hùng" })]).status, "Chờ Lý Chánh Hùng lấy tại D030");
assert.equal(bookedStatus("b1", { state: "toi", who: "P - P - PT100074 Võ Văn Tân" }, []).status, "Đã giao tận nơi — Võ Văn Tân");
assert.equal(bookedStatus("b1", null, [tagged({ job_id: 5, holder: "H", holder_name: "An" })]).tone, "move");
assert.deepEqual(bookedStatus("b1", null, [tagged({ job_id: -1, at: D001, hops: [D007, D014] })]), { status: "Chờ chuyến về D007 tại D001", tone: "wait", job: null });
assert.deepEqual(bookedStatus("b1", null, [tagged({ job_id: -1, at: D001, hops: [D007, D014], leg_job: 77 })]), { status: "Đang trên chuyến về D007", tone: "move", job: 77 });
assert.equal(bookedStatus("b2", null, [tagged({ job_id: 5 })]).status, "Đang cập nhật");
assert.equal(bookedStatus("b1", { state: "psc" }, []).status, "Đã huỷ");
// The PSC may cancel only while nobody has taken the item.
assert.equal(cancelBlock(tagged({ job_id: 5 })), null);
assert.equal(cancelBlock(tagged({ job_id: -1, at: D001, hops: [D007] })), null);
assert.match(cancelBlock(tagged({ job_id: 5, holder: "H" }))!, /đã lấy/);
assert.match(cancelBlock(tagged({ job_id: -1, at: D001, hops: [D007], leg_job: 77 }))!, /chuyến về/);
// Direct jobs (under NEAR_KM): done when the delivery stop is, dropped when cancelled.
const two = (status: number, pick: number, drop: number) =>
  ({ job_status_id: status, delivery_driver_id: "H", stops: [{ stop_type_id: 1, stop_status_id: pick }, { stop_type_id: 2, stop_status_id: drop }] }) as unknown as Job;
assert.equal(directVerdict(two(4, 4, 1)), "wait");   // collected at the PSC, not yet delivered
assert.equal(directVerdict(two(4, 4, 4)), "done");
assert.equal(directVerdict(two(5, 4, 4)), "done");
assert.equal(directVerdict(two(7, 1, 1)), "drop");
assert.equal(directVerdict("gone"), "drop");
assert.equal(directVerdict(two(3, 1, 1)), "drop");
assert.equal(directVerdict(null), "wait");
assert.equal(deliverTodo({ text: "📄 Kết quả", note: "gửi chị Lan", links: [] }), "Giao 📄 Kết quả — gửi chị Lan");
assert.match(bookedStatus("b1", null, [tagged({ job_id: 5, direct: true, collector: "A", collector_name: "An" })]).status, /Giao trực tiếp — An, chưa lấy/);
assert.match(bookedStatus("b1", null, [tagged({ job_id: 5, direct: true })]).status, /chờ điều phối/);
assert.deepEqual(bookedStatus("b1", null, [tagged({ job_id: 5, direct: true, collector: "A", collector_name: "An", collected_ms: 1 })]), { status: "An đang giao tận nơi", tone: "move", job: 5 });
assert.deepEqual(bookedStatus("b1", { state: "toi", job: 5, who: "An" }, []), { status: "Đã giao tận nơi — An", tone: "done", job: 5 });
assert.match(cancelBlock(tagged({ job_id: 5, direct: true, collected_ms: 1 }))!, /đã lấy/);
// Far by straight line → no road lookup at all, not near (D001 → D014 is ~30 km).
assert.equal(await isNear({ lat: 10.775, lon: 106.673 }, { lat: 10.979, lon: 106.655 }), false);
assert.equal(await isNear({ lat: 10.775, lon: 106.673 }, null), false);

// Smart client: the collect job goes to the driver of the client's not-started pickup,
// only once they are at the PSC — last completed stop a drop-off there, or one there
// in the last 5 minutes.
{
  const now = Date.parse("2026-11-04T10:00:00+07:00");
  const at = (hm: string) => `2026-11-04 ${hm}:00`;
  const done = (id: number, driver: string, stops: [number, string, string][]) => ({
    job_id: id, job_status_id: 5, delivery_driver_id: driver, labels: [],
    stops: stops.map(([type, customer, ts]) => ({ stop_type_id: type, customer_id: customer, stop_status_id: 4, activity_completed_ts: at(ts) })),
  }) as unknown as Job;
  const e = { ...entry, holder: undefined, smart: true };
  const pickupH = job(20, "H", 1);
  // Last stop a drop-off at the PSC, an hour ago → yes.
  assert.equal(smartCollector(e, [pickupH, done(21, "H", [[1, "A", "08:30"], [2, "PSC", "09:00"]])], now)?.driverId, "H");
  // Left the PSC since (last stop elsewhere, PSC drop-off 20 min ago) → no.
  assert.equal(smartCollector(e, [pickupH, done(21, "H", [[2, "PSC", "09:40"]]), done(22, "H", [[2, "B", "09:50"]])], now), null);
  // ...but a PSC drop-off within 5 minutes still counts.
  assert.equal(smartCollector(e, [pickupH, done(21, "H", [[2, "PSC", "09:56"]]), done(22, "H", [[2, "B", "09:58"]])], now)?.driverId, "H");
  // At the PSC but no pickup at the client, or the pickup already started → nobody.
  assert.equal(smartCollector(e, [done(21, "H", [[2, "PSC", "09:00"]])], now), null);
  assert.equal(smartCollector(e, [job(20, "H", 2), done(21, "H", [[2, "PSC", "09:00"]])], now), null);
  // Only collecting AT the PSC (a pickup there) is not "ended up" there.
  assert.equal(smartCollector(e, [pickupH, done(21, "H", [[1, "PSC", "09:59"]])], now), null);
  // The waiting status on /qr.
  assert.match(bookedStatus("b1", null, [tagged({ job_id: 5, smart: true })]).status, /Chờ tài xế của khách ghé D030 lấy/);
}

// AIH (KQVT_VIA): booked at D001, planned to D019 → rides the D001 → D019 return first.
{
  const D019 = KQVT_VIA["46069949"].via;
  assert.deepEqual(planDelivery(D001, D019), { collectAt: D019, hops: [D019], autoAssign: false });
  // Waiting at D001: the PSC is told either may come for it.
  const waiting = tagged({ job_id: -5, origin: D001, at: D001, hops: [D019], psc: D019, early: true });
  assert.match(bookedStatus("b1", null, [waiting]).status, /hoặc tài xế của khách ghé lấy/);
  // The client's pickup driver at D001 (last stop a drop-off there) is found for it.
  const now = Date.parse("2026-11-04T10:00:00+07:00");
  const jobs = [
    { job_id: 1, job_status_id: 4, delivery_driver_id: "H", labels: [], stops: [{ stop_type_id: 1, customer_id: "X", stop_status_id: 1 }] },
    { job_id: 2, job_status_id: 5, delivery_driver_id: "H", labels: [], stops: [{ stop_type_id: 2, customer_id: D001, stop_status_id: 4, activity_completed_ts: "2026-11-04 09:30:00" }] },
  ] as unknown as Job[];
  assert.equal(pickupDriverAt("X", D001, jobs, now)?.driverId, "H");
  assert.equal(pickupDriverAt("X", D019, jobs, now), null);
}

// Nearby pickup (nearCollector): a driver at the PSC whose pickup at ANOTHER client is
// within 1 km of this one; the nearest wins; not one with 3 open jobs; never the proxy.
{
  const now = Date.parse("2026-11-13T10:00:00+07:00");
  const at = { lat: 10.78, lon: 106.69 };
  const e = { ...entry, holder: undefined, smart: true, client_at: at };
  const pickupNear = (id: number, driver: string, dLat: number) => ({
    job_id: id, job_status_id: 4, delivery_driver_id: driver, labels: [],
    stops: [{ stop_type_id: 1, stop_status_id: 1, customer_id: `C${id}`, latitude: at.lat + dLat, longitude: at.lon }, { stop_type_id: 2, stop_status_id: 1, customer_id: "PSC" }],
  }) as unknown as Job;
  const atPscJob = (id: number, driver: string) => ({
    job_id: id, job_status_id: 5, delivery_driver_id: driver, labels: [],
    stops: [{ stop_type_id: 2, stop_status_id: 4, customer_id: "PSC", activity_completed_ts: "2026-11-13 09:30:00" }],
  }) as unknown as Job;
  // 0.0045° ≈ 0.5 km, 0.0072° ≈ 0.8 km, 0.02° ≈ 2.2 km.
  const ALL = ["A", "B", "C", "D"];
  const jobs = [pickupNear(1, "A", 0.0072), atPscJob(2, "A"), pickupNear(3, "B", 0.0045), atPscJob(4, "B"), pickupNear(5, "C", 0.02), atPscJob(6, "C")];
  assert.equal((await nearCollector(e, jobs, now, ALL))?.driverId, "B");
  // B not at the PSC → A (0.8 km); nobody within 1 km → null.
  assert.equal((await nearCollector(e, jobs.filter((j) => j.job_id !== 4), now, ALL))?.driverId, "A");
  assert.equal(await nearCollector(e, [pickupNear(5, "C", 0.02), atPscJob(6, "C")], now, ALL), null);
  // B full (3 open jobs) → A.
  const full = [...jobs, pickupNear(7, "B", 0.5), pickupNear(8, "B", 0.5)];
  assert.equal(openJobs("B", full), 3);
  assert.equal((await nearCollector(e, full, now, ALL))?.driverId, "A");
  // The client's own pickup is not "near": that is smartCollector's.
  assert.equal(await nearCollector(e, [{ ...pickupNear(9, "D", 0.001), stops: [{ stop_type_id: 1, stop_status_id: 1, customer_id: "X", latitude: at.lat, longitude: at.lon }] } as unknown as Job, atPscJob(10, "D")], now, ALL), null);
  // No client position → nothing.
  assert.equal(await nearCollector({ ...e, client_at: undefined }, jobs, now, ALL), null);
  // Only the client's config drivers: B is not on it → A.
  assert.equal((await nearCollector(e, jobs, now, ["A", "C"]))?.driverId, "A");
  assert.equal(await nearCollector(e, jobs, now, []), null);
}

// Open jobs, counted as smart ranking does: a pickup whose window opens >60 min away
// does not count.
{
  const later = { job_id: 30, job_status_id: 4, delivery_driver_id: "E", labels: [],
    stops: [{ stop_type_id: 1, stop_status_id: 1, customer_id: "Y", delivery_windows: [{ time_from: "15:00:00+07" }] }, { stop_type_id: 2, stop_status_id: 1, customer_id: "PSC" }] } as unknown as Job;
  const soon = { ...later, job_id: 31, stops: [{ stop_type_id: 1, stop_status_id: 1, customer_id: "Y" }, { stop_type_id: 2, stop_status_id: 1, customer_id: "PSC" }] } as unknown as Job;
  assert.equal(openJobs("E", [later, soon], 10 * 60), 1);
  assert.equal(openJobs("E", [later, soon], 14 * 60 + 30), 2);
}

// servedPscs: a PSC also books, at any hour, for every PSC whose next best leads to it —
// D005 takes D010, D039, D041, D043, D049; a PSC with no next best goes to nobody else.
{
  const id = (code: string) => PSC_ROUTES.find((r) => r.psc_pickup === `BRA - ${code}`)!.pickup;
  assert.deepEqual(new Set(servedPscs(id("D005"))), new Set(["D005", "D010", "D039", "D041", "D043", "D049"].map(id)));
  assert.deepEqual(new Set(servedPscs(id("D002"))), new Set(["D002", "D026", "D027", "D044"].map(id)));
  assert.deepEqual(servedPscs(id("D009")), [id("D009")]);
  assert.ok(!servedPscs(id("D001")).includes(id("D009")));
}
// The KQ/VT pickup becomes the driver's next stop: after everything done or under way,
// ahead of every stop not started (the sample pickup it rides with among them).
{
  const r = (...xs: [number, number][]) => xs.map(([stopId, stopStatusId]) => ({ stopId, stopStatusId }));
  assert.deepEqual(orderWithStopsNext(r([1, 4], [2, 3], [3, 1], [4, 1], [9, 1]), [9]), [1, 2, 9, 3, 4]);
  assert.equal(orderWithStopsNext(r([1, 4], [9, 1], [3, 1]), [9]), null); // already next
  assert.equal(orderWithStopsNext(r([1, 4], [3, 1]), [9]), null); // not on the route
  assert.deepEqual(orderWithStopsNext(r([1, 4], [2, 4], [9, 1]), [9]), null); // nothing else left
  assert.deepEqual(orderWithStopsNext(r([3, 1], [1, 4], [9, 1]), [9]), [9, 3, 1]);
}

// ── Photo required + simple note (2026-12-11) ─────────────────────────────────
{
  const L = (n: number) => `https://fleetweb-vn.cartrack.com/files/${n}.jpg`;
  // The note is the links alone, "1/ …", numbered on from what the stop already has.
  assert.equal(photoNote([]), "");
  assert.equal(photoNote([L(1)]), `1/ ${L(1)}`);
  assert.equal(photoNote([L(1), L(2), L(3)]), `1/ ${L(1)}\n2/ ${L(2)}\n3/ ${L(3)}`);
  assert.equal(photoNote([L(3)], `1/ ${L(1)}\n2/ ${L(2)}`), `3/ ${L(3)}`);
  // A job booked before the change carries "Ảnh N: …" lines — still counted.
  assert.equal(photoNote([L(9)], `📄 Kết quả cho X\nẢnh 1: ${L(1)}`), `2/ ${L(9)}`);
  // A note line that merely contains a number is not a link line.
  assert.equal(photoNote([L(9)], "Chuyển từ D030 theo chuyến về\nLấy 2/3 hộp"), `1/ ${L(9)}`);
  assert.equal(withPhotoLinks(null, [L(1)]), `1/ ${L(1)}`);
  assert.equal(withPhotoLinks(`1/ ${L(1)}`, [L(2)]), `1/ ${L(1)}\n2/ ${L(2)}`);
  assert.equal(withPhotoLinks("ĐÃ HUỶ: Giao 📄 Kết quả", [L(5)]), `ĐÃ HUỶ: Giao 📄 Kết quả\n1/ ${L(5)}`);

  const psc = PSC_ROUTES[0].pickup;
  const item = (n: number, note = "") => ({ text: "📄 Kết quả", note, links: Array.from({ length: n }, (_, i) => L(i + 1)) });
  const base = { psc, client_name: "PK Mai Hoàng Anh", client_id: "C1", items: [item(2, "gấp")] };

  // One-stop collect job: the note is just the links; the item stays on the to-do.
  const one = collectPayload(base, "", false, "15:10");
  assert.equal(one.job_type_id, 3);
  assert.equal(one.stops.length, 1);
  assert.equal(one.stops[0].stop_type_id, 3);
  assert.equal(one.stops[0].note, `1/ ${L(1)}\n2/ ${L(2)}`);
  assert.deepEqual(one.stops[0].todos, [{ todo_type_id: 2, description: "📄 Kết quả cho PK Mai Hoàng Anh — gấp", is_required: true }]);
  assert.deepEqual(one.labels, [PSC_DELIVERY_LABEL]);
  assert.match(one.reference_number, /→PK Mai Hoàng Anh_15:10$/);

  // Direct job (near client): pickup at the PSC + drop-off at the client, no note there.
  const direct = collectPayload(base, "", true, "15:10");
  assert.equal(direct.job_type_id, 1);
  assert.deepEqual(direct.stops.map((s) => s.stop_type_id), [1, 2]);
  assert.equal(direct.stops[1].customer_id, "C1");
  assert.equal("note" in direct.stops[1], false);
  assert.equal(direct.stops[1].todos[0].is_required, true);

  // Two items on one job: links numbered straight through, one to-do each.
  const two = collectPayload({ ...base, items: [item(2), item(1)] }, "", false, "15:10");
  assert.equal(two.stops[0].note, `1/ ${L(1)}\n2/ ${L(2)}\n3/ ${L(1)}`);
  assert.equal(two.stops[0].todos.length, 2);

  // Moved on by a return ride: the routing line follows the links.
  const moved = collectPayload(base, "Chuyển từ D030 theo chuyến về", false, "15:10");
  assert.equal(moved.stops[0].note, `1/ ${L(1)}\n2/ ${L(2)}\nChuyển từ D030 theo chuyến về`);

  // No photo (slow-line fallback or a failed upload): NO note key, never note: "".
  const bare = collectPayload({ ...base, items: [item(0)] }, "", false, "15:10");
  assert.equal("note" in bare.stops[0], false);
  assert.equal(bare.stops[0].todos.length, 1);

  // Request rules: a photo per client, except the form's own slow-line resend.
  const img = { name: "a.jpg", dataUrl: "data:image/jpeg;base64,/9j/4AAQ" };
  const pdf = { name: "kq.pdf", dataUrl: "data:application/pdf;base64,JVBERi0x" };
  const ok = (r: unknown) => assert.ok(Array.isArray(r), String(r));
  ok(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [img] }] }, false));
  ok(parseBooking({ deliveries: [{ customer_id: "C1", kind: "VT", files: [pdf] }] }, false));
  ok(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KV", files: [img, pdf, img] }] }, false));
  assert.equal(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [] }] }, false), "Mỗi khách hàng cần ít nhất một ảnh kết quả / vật tư.");
  assert.equal(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ" }] }, false), "Mỗi khách hàng cần ít nhất một ảnh kết quả / vật tư.");
  // One client with, one without → the whole booking is refused.
  assert.equal(typeof parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [img] }, { customer_id: "C2", kind: "VT", files: [] }] }, false), "string");
  ok(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [] }, { customer_id: "C2", kind: "VT", files: [] }] }, true));
  // The dashboard only: an Item Transfer Code stands in for the photo, first in the note.
  const coded = (transfer_code: unknown, note = "") => ({ deliveries: [{ customer_id: "C1", kind: "VT", note, transfer_code, files: [] }] });
  const parsed = parseBooking(coded("  IT  0123 ", "gọi trước"), false, true);
  assert.ok(typeof parsed !== "string");
  assert.equal(parsed[0].note, "Item Transfer Code: IT 0123 — gọi trước");
  assert.equal((parseBooking(coded("IT1"), false, true) as { note: string }[])[0].note, "Item Transfer Code: IT1");
  // Pasted with the slip's label → only the code is kept; the label alone is no code.
  for (const v of ["No/Số:IT3267061", "No/Số: IT3267061", "Số: IT3267061", "IT3267061", "No/Số:IT3267061".normalize("NFD")]) {
    assert.equal((parseBooking(coded(v), false, true) as { note: string }[])[0].note, "Item Transfer Code: IT3267061");
  }
  assert.equal(typeof parseBooking(coded("No/Số:"), false, true), "string");
  assert.equal(parseBooking(coded("IT1"), false), "Mỗi khách hàng cần ít nhất một ảnh kết quả / vật tư.");
  assert.equal(parseBooking(coded("   "), false, true), "Mỗi khách hàng cần ít nhất một ảnh hoặc Item Transfer Code.");
  assert.equal(parseBooking(coded("x".repeat(61)), false, true), "Item Transfer Code tối đa 60 ký tự.");
  // The old limits still hold.
  assert.equal(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [img, img, img, img] }] }, false), "Tối đa 3 ảnh mỗi khách hàng.");
  assert.equal(parseBooking({ deliveries: [{ customer_id: "C1", kind: "KQ", files: [{ name: "x.exe", dataUrl: "data:application/x-msdownload;base64,AA" }] }] }, false), "Chỉ nhận ảnh hoặc PDF.");
  assert.equal(parseBooking({ deliveries: [] }, false), "Chọn ít nhất một khách hàng.");
}
// The dashboard's list keeps another day's unfinished bookings of THIS PSC, newest day
// first; today's come from the day's own record, and 7+ days old has no record to cancel.
{
  const at = (bid: string, log: string | undefined, x: Partial<KqvtEntry> = {}) =>
    tagged({ job_id: 5, items: [{ text: "📄 Kết quả", note: "nipt", links: ["u"], bid, log }], ...x });
  const open = [
    at("old", "PSC:2026-12-17"), at("yday", "PSC:2026-12-22", { job_id: 6, direct: true, collector: "A", collector_name: "An" }),
    at("today", "PSC:2026-12-23"), at("gone", "PSC:2026-12-16"), at("else", "P2:2026-12-22"), at("nolog", undefined),
    at("taken", "PSC:2026-12-21", { holder: "H", holder_name: "An" }),
  ];
  const list = olderOpen("PSC", "2026-12-23", open);
  assert.deepEqual(list.map((b) => [b.bid, b.day, b.cancellable]), [["yday", "2026-12-22", true], ["taken", "2026-12-21", false], ["old", "2026-12-17", true]]);
  assert.deepEqual([list[0].client, list[0].note, list[0].links, list[0].job], ["Khách X", "nipt", ["u"], 6]);
  assert.match(list[0].status, /Giao trực tiếp — An, chưa lấy/);
  // Across a month end.
  assert.deepEqual(olderOpen("PSC", "2027-01-02", [at("b", "PSC:2026-12-31")]).map((b) => b.day), ["2026-12-31"]);
}
// "Giao ngay" on the PSC's list: only while the items wait at THAT PSC on a collect job.
{
  const e = tagged({ job_id: 5, smart: true });
  assert.equal(goBlock(e, "PSC"), null);
  assert.ok(goBlock(e, "P2"));                                   // collected at another PSC
  assert.ok(goBlock({ ...e, job_id: -1 }, "PSC"));               // still riding return trips
  assert.ok(goBlock({ ...e, holder: "H" }, "PSC"));              // a driver has them
  assert.ok(goBlock({ ...e, direct: true }, "PSC"));             // already its own trip
}
console.log("kqvt: ok");
