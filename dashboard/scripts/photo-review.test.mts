/**
 * /picture: what the verdict is ABOUT, and which jobs are offered.
 *
 * Two things here are worth pinning offline.
 *
 * The DECK. A job's images are not all photos: the e-Sign todo carries one too. If a
 * signature slipped into the deck, every job would gain a picture nobody is auditing
 * and — worse — one more unit for the "seen everything" gate to demand, so the gate
 * would train reviewers to click through an image that never tells them anything.
 *
 * The QUEUE. Completed jobs only, newest FINISH first (not scheduled time), minus the
 * reviewed ones, chấm công tasks and proxy-parked jobs. Who filed a verdict is the
 * dashboard sign-in, pinned by scripts/admin-gate.test.mts (/api/admin/* is gated).
 *
 *   npx tsx scripts/photo-review.test.mts
 */

const { pickPhotos, pickNotes, reviewQueue, FAIL_REASON_CODES } = await import("../src/lib/photo-review");

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { console.log(`  ok   ${name}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

// A trimmed copy of job 34448099 as Cartrack returns it: a photo + a note + an e-Sign
// at pickup, and the same three at dropoff — where the e-Sign one HAS an image.
const JOB = {
  stops: [
    {
      customer_name: "46511528 - D1 - TVCan",
      todos: [
        { todo_type_id: 5, description: "Note @ pickup", note: "2tui", images: [] },
        {
          todo_type_id: 2, description: "Take a photo @ pickup", note: null,
          images: [{ image_id: 23237014, image_url: "https://x/pickup.jpeg", is_deleted: false }],
        },
        { todo_type_id: 1, description: "e-Sign @ pickup", note: null, images: [] },
      ],
    },
    {
      customer_name: "BRA - D026",
      todos: [
        { todo_type_id: 5, description: "Note @ dropoff", note: "2tui", images: [] },
        {
          todo_type_id: 2, description: "Take a photo @ dropoff", note: null,
          images: [
            { image_id: 23237033, image_url: "https://x/dropoff.jpeg", is_deleted: false },
            { image_id: 99999999, image_url: "https://x/retaken.jpeg", is_deleted: true },
          ],
        },
        {
          todo_type_id: 1, description: "e-Sign @ dropoff", note: null,
          images: [{ image_id: 23237036, image_url: "https://x/signature.jpeg", is_deleted: false }],
        },
      ],
    },
  ],
};

console.log("the deck");
const shots = pickPhotos(JOB);
check("photo todos only — the signature is not in the deck", shots.length === 2, `got ${shots.length}`);
check("a deleted (retaken) image is skipped", !shots.some((s) => s.url.includes("retaken")));
check("no signature url anywhere", !shots.some((s) => s.url.includes("signature")));
check("pickup first, then dropoff", shots[0]?.url.includes("pickup") && shots[1]?.url.includes("dropoff"));
check("each shot says which stop it is from", shots[0]?.where.includes("TVCan") && shots[1]?.where === "BRA - D026");

const notes = pickNotes(JOB);
check("both typed notes are surfaced", notes.length === 2 && notes.every((n) => n.note === "2tui"),
  JSON.stringify(notes));

check("an empty job yields an empty deck, not a throw", pickPhotos(null).length === 0 && pickNotes(undefined).length === 0);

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
