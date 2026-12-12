/**
 * Báo kẹt xe (lib/traffic-report.ts): which leg a driver is on at the tap, the free
 * Google Maps link, and which archived TAT leg a report belongs to.
 *
 *   npx tsx scripts/traffic-report.test.mts
 */
import assert from "node:assert/strict";
const { currentLeg, mapsLink, matchLeg, phoneMapsLink, checkPhotos } = await import("../src/lib/traffic-report.ts");

let n = 0;
const stop = (o: Record<string, unknown>) => ({
  stopId: ++n, jobId: n, stopTypeId: 1, stopStatusId: 1, customerId: `c${n}`, customerName: `P${n}`,
  jobStatusId: 4, referenceNumber: "", jobLabels: [], latitude: 10.7 + n / 100, longitude: 106.6 + n / 100,
  activityArrivedTs: null, activityCompletedTs: null, activityStartedTs: null, ...o,
}) as never;

// 1. Mid-route: from = last place reached, to = the next unfinished one in route order.
{
  n = 0;
  const a = stop({ customerName: "A", activityCompletedTs: "2026-12-10 08:00:00.1+07", stopStatusId: 5 });
  const b = stop({ customerName: "B", activityCompletedTs: "2026-12-10 08:30:00.1+07", stopStatusId: 5 });
  const c = stop({ customerName: "C" });
  const d = stop({ customerName: "D" });
  const leg = currentLeg([a, b, c, d]);
  assert.equal(leg.from?.name, "B");
  assert.equal(leg.from?.at, "2026-12-10 08:30:00");
  assert.equal(leg.to?.name, "C");
  assert.deepEqual(leg.ahead.map((x) => x.name), ["D"]);
}

// 2. Re-sequenced run: B was done before A in time — "from" is still the latest reached.
{
  n = 0;
  const a = stop({ customerName: "A", activityCompletedTs: "2026-12-10 09:00:00", stopStatusId: 5 });
  const b = stop({ customerName: "B", activityCompletedTs: "2026-12-10 08:00:00", stopStatusId: 5 });
  const c = stop({ customerName: "C" });
  assert.equal(currentLeg([a, b, c]).from?.name, "A");
  assert.equal(currentLeg([a, b, c]).to?.name, "C");
}

// 3. Chấm công stops are not trips; two jobs at one clinic are one place; the place
//    the driver stands at is never the destination.
{
  n = 0;
  const tap = stop({ customerName: "D001", referenceNumber: "Chấm Công - Vào", jobLabels: ["check_in"], activityCompletedTs: "2026-12-10 10:00:00", stopStatusId: 5 });
  const a = stop({ customerName: "A", activityCompletedTs: "2026-12-10 09:00:00", stopStatusId: 5 });
  const a2 = stop({ customerName: "A", customerId: "c2" });
  const b1 = stop({ customerName: "B", customerId: "cb" });
  const b2 = stop({ customerName: "B", customerId: "cb" });
  const leg = currentLeg([tap, a, a2, b1, b2]);
  assert.equal(leg.from?.name, "A", "chấm công tap is not where the trip started");
  assert.equal(leg.to?.name, "B", "a second job at A is the same place");
  assert.equal(leg.ahead.length, 0, "two jobs at B are one place");
}

// 4. Nothing reached yet → from null; nothing left → to null.
{
  n = 0;
  assert.equal(currentLeg([stop({})]).from, null);
  assert.equal(currentLeg([stop({ activityCompletedTs: "2026-12-10 08:00:00", stopStatusId: 5 })]).to, null);
  assert.equal(currentLeg([]).to, null);
}

// 5. The map link: Google's documented Maps URL, the driver as a waypoint, no key.
{
  const url = mapsLink({ lat: 10.1, lon: 106.2 }, { lat: 10.3, lon: 106.4 }, { lat: 10.2, lon: 106.3 })!;
  assert.ok(url.startsWith("https://www.google.com/maps/dir/?api=1"));
  assert.ok(url.includes("origin=10.100000%2C106.200000"));
  assert.ok(url.includes("destination=10.300000%2C106.400000"));
  assert.ok(url.includes("waypoints=10.200000%2C106.300000"));
  assert.ok(!/key=/.test(url));
  assert.equal(mapsLink({ lat: 10.2, lon: 106.3 }, { lat: null, lon: null }), null, "no destination → null");
  assert.equal(mapsLink(null, { lat: 1, lon: 1 }), null);
  assert.ok(!mapsLink({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }, { lat: null, lon: null })!.includes("waypoints"));
}

// 6. Matching a report to an archived leg.
{
  const legs = [
    { seq: 1, from_job_id: 1, to_job_id: 2, departed_ts: "2026-12-10T08:00:00+07:00", arrived_ts: "2026-12-10T08:30:00+07:00" },
    { seq: 2, from_job_id: 2, to_job_id: 3, departed_ts: "2026-12-10T08:32:00+07:00", arrived_ts: "2026-12-10T09:10:00+07:00" },
    { seq: 3, from_job_id: 3, to_job_id: 4, departed_ts: null, arrived_ts: "2026-12-10T09:40:00+07:00" },
  ];
  const at = (t: string, to: number | null = null) => ({ reported_at: `2026-12-10T${t}+07:00`, to_job_id: to });
  assert.equal(matchLeg(at("08:15:00"), legs)?.seq, 1);
  assert.equal(matchLeg(at("08:50:00"), legs)?.seq, 2);
  assert.equal(matchLeg(at("08:31:00"), legs)?.seq, 2, "between two legs, no job: the later leg (just arrived = setting off again)");
  assert.equal(matchLeg(at("08:31:00", 2), legs)?.seq, 1, "the job the driver was heading for wins");
  assert.equal(matchLeg(at("08:40:00", 2), legs)?.seq, 2, "...but only within its own time window");
  assert.equal(matchLeg(at("09:13:00"), legs)?.seq, 2, "a few minutes after arriving still counts");
  assert.equal(matchLeg(at("09:30:00"), legs), null, "a leg with no departure is never matched");
  assert.equal(matchLeg(at("12:00:00"), legs), null);
  assert.equal(matchLeg({ reported_at: "junk", to_job_id: null }, legs), null);
}

// 7. Google Maps on the driver's phone: no origin (= where the phone is), the stop as destination.
{
  const url = phoneMapsLink({ lat: 10.3, lon: 106.4 })!;
  assert.ok(url.startsWith("https://www.google.com/maps/dir/?api=1"));
  assert.ok(url.includes("destination=10.300000%2C106.400000"));
  assert.ok(!url.includes("origin="), "Google Maps starts from the phone's own location");
  assert.equal(phoneMapsLink({ lat: null, lon: null }), null);
}

// 8. Screenshots: images only, ≤3 a send, ≤6 a report, ≤3 MB a send.
{
  const img = { name: "a.jpg", dataUrl: "data:image/jpeg;base64,AAAA" };
  assert.equal(checkPhotos([img], 0), null);
  assert.ok(checkPhotos([], 0));
  assert.ok(checkPhotos([img, img, img, img], 0), "4 at once");
  assert.ok(checkPhotos([img, img], 5), "past 6 on the report");
  assert.ok(checkPhotos([{ name: "a.pdf", dataUrl: "data:application/pdf;base64,AAAA" }], 0), "not a picture");
  assert.ok(checkPhotos([{ name: "a.jpg", dataUrl: "data:image/jpeg;base64," + "A".repeat(4_100_000) }], 0), "too big");
}

console.log("traffic-report: ok");
