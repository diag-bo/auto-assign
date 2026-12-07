// Run: npx tsx scripts/request-trace.test.mts
// findRequestJob: the client's booking (Client Code + landing PSC) behind a VID.
import assert from "node:assert/strict";
import { findRequestJob, lookupTimestamp } from "../src/lib/batch-lookup";

const stop = (type: number, name: string, at: string | null) => ({ stop_type_id: type, customer_name: name, activity_started_ts: at, activity_arrived_ts: at, activity_completed_ts: at });
type Spec = { id: number; ref: string; from: string; to: string; created: string; landed: string | null; status?: number; code?: string };
const job = ({ id, ref, from, to, created, landed, status = 5, code }: Spec) => ({
  job_id: id, create_ts: created, reference_number: ref, job_status_id: status, delivery_driver_id: "d1",
  driver: { first_name: "A", last_name: "B" }, items: code ? [{ tracking_number: code }] : [],
  stops: [stop(1, from, created), stop(2, to, landed)],
}) as never;
const visit = lookupTimestamp("2026-12-01 10:00:00");

// The plain case: reference carries -<code>, lands at the visit's PSC before the visit.
const hit = job({ id: 1, ref: "Booking-KH00123", from: "Phòng khám An", to: "D014 Bàu Cát", created: "2026-12-01 08:30:00", landed: "2026-12-01 09:40:00" });
// Same client, other PSC: not this visit's samples.
const otherPsc = job({ id: 2, ref: "Booking-KH00123", from: "Phòng khám An", to: "D007 Q7", created: "2026-12-01 08:40:00", landed: "2026-12-01 09:45:00" });
// A longer code that merely starts with ours must not match.
const prefix = job({ id: 3, ref: "Booking-KH001234", from: "Phòng khám B", to: "D014 Bàu Cát", created: "2026-12-01 09:00:00", landed: "2026-12-01 09:50:00" });
// The PSC → lab batch run (tracking code, starts AT the PSC) is never the request.
const batchRun = job({ id: 4, ref: "D014→D001 KH00123", from: "D014 Bàu Cát", to: "D001 HQ", created: "2026-12-01 10:30:00", landed: "2026-12-01 11:00:00", code: "B014261201103000" });
assert.equal(findRequestJob([otherPsc, prefix, batchRun, hit], "KH00123", "D014", visit)?.job.job_id, 1);

// Of two bookings, the one that landed before the visit wins over a later one.
const later = job({ id: 5, ref: "Booking-KH00123", from: "Phòng khám An", to: "D014 Bàu Cát", created: "2026-12-01 10:05:00", landed: "2026-12-01 11:00:00" });
assert.equal(findRequestJob([later, hit], "KH00123", "D014", visit)?.job.job_id, 1);
// A cancelled booking loses to a completed one.
const cancelled = job({ id: 6, ref: "Booking-KH00123", from: "Phòng khám An", to: "D014 Bàu Cát", created: "2026-12-01 09:50:00", landed: null, status: 6 });
assert.equal(findRequestJob([cancelled, hit], "KH00123", "D014", visit)?.job.job_id, 1);

// Code on the pickup stop's name, not the reference: matched, flagged as such.
const byName = job({ id: 7, ref: "Zalo Nhóm An→D014_08:30", from: "KH00123 Phòng khám An", to: "D014 Bàu Cát", created: "2026-12-01 08:30:00", landed: "2026-12-01 09:30:00" });
assert.deepEqual(findRequestJob([byName], "KH00123", "D014", visit)?.match, "pickup");

// Walk-in, no client, no PSC code, or too old: nothing.
assert.equal(findRequestJob([hit], "51222087", "D014", visit), null);
assert.equal(findRequestJob([hit], undefined, "D014", visit), null);
assert.equal(findRequestJob([hit], "KH00123", "Bàu Cát", visit), null);
assert.equal(findRequestJob([hit], "KH00123", "D014", lookupTimestamp("2026-12-04 10:00:00")), null);

console.log("request trace: client code + landing PSC, prefix codes, batch runs, ranking and walk-ins passed");
