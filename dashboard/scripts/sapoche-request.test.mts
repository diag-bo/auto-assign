// Run: npx tsx scripts/sapoche-request.test.mts
import assert from "node:assert/strict";
import { buildRequestBody, expectedAtUtc, normalizePhone, parseCreated, refusalText } from "../src/lib/sapoche-request";

assert.equal(normalizePhone("0329 030 100"), "0329030100");
assert.equal(normalizePhone("+84329030100"), "0329030100");
assert.equal(normalizePhone("84329030100"), "0329030100");
assert.equal(normalizePhone("0329.030.10"), null);
assert.equal(normalizePhone(""), null);

assert.equal(expectedAtUtc("2026-12-11T14:30"), "2026-12-11T07:30:00+00:00", "VN → UTC");
assert.equal(expectedAtUtc("2026-12-12T03:00"), "2026-12-11T20:00:00+00:00", "crosses midnight");
assert.equal(expectedAtUtc("nonsense"), null);

const now = Date.parse("2026-12-11T05:00:00Z");
// The same body Labcenter's own screen sent (the pasted sample).
assert.deepEqual(buildRequestBody({ location_id: 1755, phone: "0329030100", note: "test", expected_at: "" }, now),
  { ok: true, body: { from_location_id: 1755, from_phone: "0329030100", attachments: [], expected_delivery_at: null, note: "test" } });
const later = buildRequestBody({ location_id: 1755, phone: "0329030100", note: "", expected_at: "2026-12-11T14:30" }, now);
assert.ok(later.ok && later.body.expected_delivery_at === "2026-12-11T07:30:00+00:00");
assert.equal(buildRequestBody({ location_id: 1755, phone: "0329030100", note: "", expected_at: "2026-12-11T08:00" }, now).ok, false, "past time refused");
assert.equal(buildRequestBody({ location_id: 0, phone: "0329030100", note: "", expected_at: "" }, now).ok, false);
assert.equal(buildRequestBody({ location_id: 1755, phone: "123", note: "", expected_at: "" }, now).ok, false);
assert.equal(buildRequestBody({ location_id: 1755, phone: "0329030100", note: "x".repeat(501), expected_at: "" }, now).ok, false);

assert.deepEqual(parseCreated({ data: { id: 9001, code: "DR9001", status: "new" } }), { id: "9001", code: "DR9001", status: "new" });
assert.deepEqual(parseCreated({ data: { data: { id: 7 } } }), { id: "7", code: null, status: null });
assert.deepEqual(parseCreated({ id: 5, code: "X" }), { id: "5", code: "X", status: null });
assert.deepEqual(parseCreated(null), { id: null, code: null, status: null });

assert.equal(refusalText(422, JSON.stringify({ message: "The given data was invalid.", errors: { from_phone: ["Phone invalid"] } })),
  "Labcenter 422: The given data was invalid. · Phone invalid");
assert.equal(refusalText(500, "boom"), "Labcenter 500: boom");

console.log("sapoche-request ok");
