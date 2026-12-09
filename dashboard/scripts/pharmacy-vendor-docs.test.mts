// npx tsx scripts/pharmacy-vendor-docs.test.mts — the vendor document checklist.
import assert from "node:assert/strict";
import { DOC_GROUPS, DOC_SLOTS, docPath, joinSlots, missingDocs, slotsOf, type VendorDoc } from "../src/lib/pharmacy-vendor-docs.ts";

// the checklist as Procurement's sheet lists it: 3 document groups, 5 documents, all required
assert.equal(DOC_GROUPS.length, 3);
assert.equal(DOC_SLOTS.length, 5);
assert.equal(new Set(DOC_SLOTS.map((s) => s.key)).size, 5, "slot keys are unique");
assert.ok(DOC_SLOTS.every((s) => s.required));

const doc = (vendor_id: number, doc_type: string): VendorDoc => ({ id: 1, vendor_id, doc_type, file_name: "a.pdf", size_bytes: 1, uploaded_by: "", uploaded_at: "" });
assert.equal(missingDocs([], 7).length, 5);
assert.deepEqual(missingDocs([doc(7, "gdp"), doc(7, "gdp"), doc(8, "company_registration")], 7).map((s) => s.key),
  ["company_registration", "legal_rep_authorisation", "pharmacy_business_licence", "drug_registration"]);

// object paths are ASCII, under vendor/slot, with the type's extension
assert.equal(docPath(7, "gdp", "application/pdf", 1700000000000, 0.5), "7/gdp/1700000000000-i.pdf");
assert.match(docPath(7, "gdp", "image/png"), /^7\/gdp\/\d+-[a-z0-9]+\.png$/);
// one merged PDF covers several items: stored as a list, read in checklist order
assert.deepEqual(slotsOf({ doc_type: "gdp,company_registration" }), ["company_registration", "gdp"]);
assert.deepEqual(slotsOf({ doc_type: "gdp, nope ,gdp" }), ["gdp"]);
assert.equal(joinSlots(["drug_registration", "gdp", "gdp", "x"]), "gdp,drug_registration");
assert.equal(joinSlots([]), "");
assert.deepEqual(missingDocs([doc(7, "company_registration,legal_rep_authorisation,gdp")], 7).map((s) => s.key),
  ["pharmacy_business_licence", "drug_registration"]);
console.log("pharmacy-vendor-docs: ok");
