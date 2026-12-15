/**
 * /pharmacy state shared by everyone — lib/pharmacy-shared.ts.
 * Run: npx tsx scripts/pharmacy-shared.test.mts
 */
import assert from "node:assert/strict";
import { adoptRestockDraft, cleanRefresh, cleanRestockDraft, isSharedKey, mergeMap, mergeRestockDraft, type RestockDraft } from "../src/lib/pharmacy-shared.ts";

// keys: only the listed ones
assert.ok(isSharedKey("restock-draft") && isSharedKey("dav-refresh"));
assert.ok(!isSharedKey("anything") && !isSharedKey(""));

// mergeMap: each side's change lands; a removal wins over an untouched key; both changed → mine
{
  const base = { a: "1", b: "2", c: "3" };
  const mine = { a: "10", b: "2" };                 // changed a, removed c
  const theirs = { a: "1", b: "20", c: "3", d: "4" }; // changed b, added d
  assert.deepEqual(mergeMap(base, mine, theirs), { a: "10", b: "20", d: "4" });
  assert.deepEqual(mergeMap({ a: "1" }, { a: "2" }, { a: "3" }), { a: "2" });
  assert.deepEqual(mergeMap({ a: "1" }, {}, { a: "3" }), { a: "3" }, "removed here but changed there: theirs stays");
}

// restock draft: two people adding drugs and typing boxes at once
{
  const base: RestockDraft = { added: [1], typed: { 1: "2" }, sku: {} };
  const mine: RestockDraft = { added: [1, 5], typed: { 1: "2", 5: "3" }, sku: { 5: "ABC-001" } };
  const theirs: RestockDraft = { added: [1, 7], typed: { 1: "4", 7: "1" }, sku: {} };
  assert.deepEqual(mergeRestockDraft(base, mine, theirs), { added: [1, 7, 5], typed: { 1: "4", 5: "3", 7: "1" }, sku: { 5: "ABC-001" }, pack: {} });
  // someone made the order (draft emptied) while nothing changed here: empty
  assert.deepEqual(mergeRestockDraft(base, base, { added: [], typed: {}, sku: {} }), { added: [], typed: {}, sku: {}, pack: {} });
  // ...while I added a drug: only mine is left
  assert.deepEqual(mergeRestockDraft(base, { ...base, added: [1, 9] }, { added: [], typed: {}, sku: {} }).added, [9]);
  // I removed a drug they did not touch
  assert.deepEqual(mergeRestockDraft(base, { added: [], typed: {}, sku: {} }, base).added, []);
}

// cleaning: junk out
assert.deepEqual(cleanRestockDraft({ added: [1, "2", 1, 3.5], typed: { 1: "5", x: "1", 2: 3 }, sku: null }), { added: [1], typed: { 1: "5" }, sku: {}, pack: {} });
assert.deepEqual(cleanRestockDraft(undefined), { added: [], typed: {}, sku: {}, pack: {} });
// A box picked on one computer and another picked elsewhere both survive.
assert.deepEqual(mergeRestockDraft({ added: [], typed: {}, sku: {}, pack: {} }, { added: [], typed: {}, sku: {}, pack: { 1: "30" } }, { added: [], typed: {}, sku: {}, pack: { 2: "100" } }).pack, { 1: "30", 2: "100" });

// a browser's old draft joins in: union of drugs, shared values win
assert.deepEqual(
  adoptRestockDraft({ added: [1], typed: { 1: "2" }, sku: {} }, { added: [1, 3], typed: { 1: "9", 3: "1" }, sku: { 3: "X" } }),
  { added: [1, 3], typed: { 1: "2", 3: "1" }, sku: { 3: "X" }, pack: {} },
);

// DAV resume point
assert.equal(cleanRefresh(null), null);
assert.equal(cleanRefresh({ at: 1 }), null);
assert.deepEqual(cleanRefresh({ at: "2026-12-14T00:00:00Z", next: 500, total: 55000, failed: [0, -1, "x"] }), { at: "2026-12-14T00:00:00Z", next: 500, total: 55000, failed: [0] });

console.log("pharmacy-shared: all passed");
