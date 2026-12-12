/**
 * /picture: what the verdict is ABOUT, and which jobs are offered.
 *
 * Two things here are worth pinning offline.
 *
 * The DECK. The photos are the ones /qr already keeps per trip; a job without any is
 * left out, and each photo is labelled with the stop it was taken at.
 *
 * The QUEUE. Completed jobs only, newest FINISH first (not scheduled time), minus the
 * reviewed ones, chấm công tasks and proxy-parked jobs. Who filed a verdict is the
 * dashboard sign-in, pinned by scripts/admin-gate.test.mts (/api/admin/* is gated).
 *
 *   npx tsx scripts/photo-review.test.mts
 */

const { shotsOf, withPhotos, reviewQueue, FAIL_REASON_CODES } = await import("../src/lib/photo-review");

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { console.log(`  ok   ${name}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

// The photos /qr keeps per trip (StopNotes): every photo, pickup first, plus which
// were taken at the drop-off, plus the typed notes.
console.log("the deck");
const NOTES = {
  1: { p: "2tui", d: "2tui", imgs: ["https://x/pickup.jpeg", "https://x/dropoff.jpeg"], dimgs: ["https://x/dropoff.jpeg"] },
  2: { p: "ghi chú, không ảnh" },
};
const base = [
  { job_id: 1, reference_number: "A", completed_ts: "t", driver: "Hùng", pickup: "46511528 - D1 - TVCan", dropoff: "BRA - D026" },
  { job_id: 2, reference_number: "B", completed_ts: "t", driver: "Nam", pickup: "X", dropoff: "Y" },
  { job_id: 3, reference_number: "C", completed_ts: "t", driver: "Nam", pickup: "X", dropoff: "Y" },
];
const withP = withPhotos(base, NOTES);
check("a job with no photo is left out (none saved, or notes only)", withP.map((q) => q.job_id).join(",") === "1", withP.map((q) => q.job_id).join(","));
check("notes ride along", withP[0]?.note_p === "2tui" && withP[0]?.note_d === "2tui");
const shots = shotsOf(withP[0]);
check("pickup first, then dropoff", shots[0]?.url.includes("pickup") && shots[1]?.url.includes("dropoff"));
check("each shot says which stop it is from", shots[0]?.where.includes("TVCan") && shots[1]?.where === "BRA - D026",
  JSON.stringify(shots));

// The DB's CHECK constraint lists these three codes. A code added to one side only is
// either a reason the UI offers and Postgres rejects, or a dead option.
console.log("fail reasons");
check("codes match the migration's CHECK list",
  FAIL_REASON_CODES.join(",") === "blurry,qty_mismatch,qty_unclear", FAIL_REASON_CODES.join(","));

console.log("the queue");
const stop = (t: number, name: string, done: string | null) => ({ stop_type_id: t, customer_name: name, activity_completed_ts: done });
const DAY = [
  { job_id: 1, reference_number: "A", job_status_id: 5, driver: { last_name: "Hùng" }, delivery_driver_id: "d1",
    stops: [stop(1, "D014", "2026-12-12 08:10:00"), stop(2, "D001", "2026-12-12 08:40:00")] },
  // scheduled earlier, finished LATER — must come first
  { job_id: 2, reference_number: "B", job_status_id: 5, driver: { last_name: "Nam" }, delivery_driver_id: "d2",
    stops: [stop(1, "D020", "2026-12-12 09:00:00"), stop(2, "D001", "2026-12-12 09:30:00")] },
  { job_id: 3, reference_number: "C", job_status_id: 4, delivery_driver_id: "d1", stops: [stop(1, "D014", null)] },
  { job_id: 4, reference_number: "Chấm Công - Vào", job_status_id: 5, delivery_driver_id: "d1", stops: [stop(3, "D001", "2026-12-12 07:00:00")] },
  { job_id: 5, reference_number: "E", job_status_id: 5, labels: ["check_out"], delivery_driver_id: "d1", stops: [stop(3, "D001", "2026-12-12 17:00:00")] },
  { job_id: 6, reference_number: "F", job_status_id: 5, delivery_driver_id: "proxy", stops: [stop(2, "D001", "2026-12-12 10:00:00")] },
  { job_id: 7, reference_number: "G", job_status_id: 5, delivery_driver_id: "d3", stops: [stop(2, "D001", "2026-12-12 11:00:00")] },
];
const q = reviewQueue(DAY, new Set([7]), (id) => id === "proxy");
check("completed jobs only, newest FINISH first", q.map((x) => x.job_id).join(",") === "2,1", q.map((x) => x.job_id).join(","));
check("pickup / dropoff / driver / finish time carried", q[0]?.pickup === "D020" && q[0]?.dropoff === "D001"
  && q[0]?.driver === "Nam" && q[0]?.completed_ts === "2026-12-12 09:30:00", JSON.stringify(q[0]));
check("an empty day is an empty queue", reviewQueue([], new Set()).length === 0);

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
