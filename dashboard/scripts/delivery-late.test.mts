/**
 * The delivery half of the late clock: a sample that WAS collected and is still
 * riding around.
 *
 * The pickup gate stops watching a job the moment collection opens, so before this
 * existed a sample collected at 09:00 and undelivered at 14:00 appeared nowhere —
 * the pickup was no longer late, the job was not yet finished. These rows pin the
 * handover between the two clocks: every job the pickup gate lets go must be picked
 * up by this one, or it is watched by neither.
 *
 * Note what is deliberately ABSENT: the pickup suppressions (driver busy elsewhere,
 * driver finished a stop in the last 30 min) do not apply here. A driver collecting
 * at four more clinics before the lab run is exactly the case that leaves a sample
 * out for hours — suppressing on "the driver is working" would mute the reason this
 * exists.
 *
 *   npx tsx scripts/delivery-late.test.mts
 */

const { computePickupWarnings } = await import("../src/lib/assign");

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const TODAY = "2026-09-09";
const FAKE_NOW = new Date(`${TODAY}T14:00:00+07:00`).getTime();
Date.now = () => FAKE_NOW;

const DRIVER = "driver-uuid-1";
const JOB_ID = 34500001;
// Collected 160 minutes ago: past DELIVERY_OVERDUE_MIN (90) at +70, and past
// LATE_ALERT_MIN (120) too, so it is in the band that also pings Zalo.
const COLLECTED = `${TODAY} 11:20:00`;

type Stop = Record<string, unknown>;

/** One open client job — clinic pickup, lab dropoff, no plan and no engine label,
 *  so nothing exempts it from either clock. */
const job = (pickup: Stop, dropoff: Stop = { stop_status_id: 1 }) => ({
  job_id: JOB_ID,
  job_status_id: 4,
  delivery_driver_id: DRIVER,
  scheduled_delivery_ts: `${TODAY} 11:00:00`,
  create_ts: `${TODAY} 11:00:00`,
  labels: [] as string[],
  driver: { first_name: "Trường Công", last_name: "Hồ" },
  stops: [
    { stop_id: 1, stop_type_id: 1, customer_name: "PK Dr Care", customer_id: "clinic-1", ...pickup },
    { stop_id: 2, stop_type_id: 2, customer_name: "BRA - D001", customer_id: "d001", ...dropoff },
  ],
});

const collected: Stop = { stop_status_id: 4, activity_completed_ts: COLLECTED };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const warn = (dayJobs: unknown[]) =>
  computePickupWarnings(dayJobs as any[], TODAY).find((w) => w.job_id === JOB_ID) ?? null;

// [name, the day's jobs, should this job show as a late DELIVERY]
const cases: [string, unknown[], boolean][] = [
  // ── Must warn ────────────────────────────────────────────────────────────
  ["collected 2h40 ago, dropoff untouched — the reason this exists", [job(collected)], true],
  [
    "driver is collecting elsewhere — busy is not an excuse for a sample in the car",
    [
      job(collected),
      { job_id: 2, job_status_id: 4, delivery_driver_id: DRIVER, scheduled_delivery_ts: COLLECTED, labels: [],
        stops: [{ stop_id: 9, stop_type_id: 1, customer_id: "other-1", stop_status_id: 3, activity_started_ts: `${TODAY} 13:50:00` }] },
    ],
    true,
  ],
  [
    "collection opened and never closed — falls between the two clocks otherwise",
    [job({ stop_status_id: 2, activity_started_ts: COLLECTED })],
    true,
  ],

  // ── Must not warn ────────────────────────────────────────────────────────
  ["collected 30 min ago — inside the grace", [job({ stop_status_id: 4, activity_completed_ts: `${TODAY} 13:30:00` })], false],
  ["driver has reached the lab (arrival stamped)", [job(collected, { stop_status_id: 3, activity_arrived_ts: `${TODAY} 13:55:00` })], false],
  ["unloading has started", [job(collected, { stop_status_id: 3, activity_started_ts: `${TODAY} 13:55:00` })], false],
  ["dropoff completed", [job(collected, { stop_status_id: 4 })], false],
  ["dropoff rejected", [job(collected, { stop_status_id: 5 })], false],
  ["pickup untouched — that is the OTHER clock's job, not a delivery warning", [job({ stop_status_id: 1 })], false],
  ["job already finished (status 5)", [{ ...job(collected), job_status_id: 5 }], false],
  ["internal transport (plan job) is exempt, same as for pickups", [{ ...job(collected), last_assigned_plan_id: 77 }], false],
];

for (const [name, dayJobs, want] of cases) {
  const w = warn(dayJobs);
  const got = w?.reason === "delivery_overdue";
  check(name, got === want, got === want ? "" : `warned=${got}, expected ${want} (reason=${w?.reason ?? "none"})`);
}

// The badge reads minutes PAST the grace — the same measure a late pickup uses, since
// the two share one badge on the panel.
const w = warn([job(collected)]);
check("delay is measured past the grace, not from collection", w?.minutes_late === 70, `minutes_late=${w?.minutes_late}, expected 70`);
check("the anchor carried is the collection stamp", w?.pickup_completed_ts === COLLECTED);
check("the row names where the sample is headed", w?.dropoff_customer_name === "BRA - D001");

console.log(failures === 0 ? "\nAll late-delivery checks passed." : `\n${failures} check(s) FAILED.`);
process.exitCode = failures === 0 ? 0 : 1;
