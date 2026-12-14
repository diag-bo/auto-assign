/**
 * The shared "Thuốc mới" table — lib/pharmacy-import-draft.ts.
 * Run: npx tsx scripts/pharmacy-import-draft.test.mts
 */
import assert from "node:assert/strict";
import { emptyRow } from "../src/lib/pharmacy-import.ts";
import { adoptLocal, cleanDraft, mergeDraft, sameDraft, withIds, type Draft, type DraftRow } from "../src/lib/pharmacy-import-draft.ts";

const row = (id: string, name: string, extra: Partial<DraftRow> = {}): DraftRow => ({ ...emptyRow(), _id: id, name, ...extra });
const names = (d: Draft) => d.rows.map((r) => r.name);

// ids: added where missing, the same array back when none is
{
  const rs = [row("a", "A"), { ...emptyRow(), name: "B" }];
  const ided = withIds(rs);
  assert.notEqual(ided, rs);
  assert.ok(ided.every((r) => r._id));
  assert.equal(ided[0]._id, "a");
  assert.equal(withIds(ided), ided);
}

// blank rows alone are nothing to save; a filled row or a group is
{
  const base: Draft = { rows: [row("a", "A")], groups: [1] };
  assert.ok(sameDraft(base, { rows: [row("a", "A"), row("x", "")], groups: [1] }));
  assert.ok(!sameDraft(base, { rows: [row("a", "A", { code: "A-001" })], groups: [1] }));
  assert.ok(!sameDraft(base, { rows: [row("a", "")], groups: [1] }), "clearing a row is a change");
  assert.ok(!sameDraft(base, { rows: [row("a", "A")], groups: [1, 2] }));
}

const base: Draft = { rows: [row("a", "A"), row("b", "B"), row("c", "C")], groups: [1] };

// two people add rows at once: both kept, theirs first
{
  const mine = { rows: [...base.rows, row("m", "Mine")], groups: [1] };
  const theirs = { rows: [...base.rows, row("t", "Theirs")], groups: [1] };
  assert.deepEqual(names(mergeDraft(base, mine, theirs)), ["A", "B", "C", "Theirs", "Mine"]);
}

// each side edits a different row: both edits land
{
  const mine = { rows: [row("a", "A", { box_cost: "100" }), base.rows[1], base.rows[2]], groups: [1] };
  const theirs = { rows: [base.rows[0], row("b", "B", { box_cost: "200" }), base.rows[2]], groups: [1] };
  const m = mergeDraft(base, mine, theirs);
  assert.equal(m.rows[0].box_cost, "100");
  assert.equal(m.rows[1].box_cost, "200");
}

// both edit the same row: the person merging (the one typing) keeps their own
{
  const mine = { rows: [row("a", "A", { box_cost: "100" }), base.rows[1], base.rows[2]], groups: [1] };
  const theirs = { rows: [row("a", "A", { box_cost: "999" }), base.rows[1], base.rows[2]], groups: [1] };
  assert.equal(mergeDraft(base, mine, theirs).rows[0].box_cost, "100");
}

// a deletion on one side wins over an untouched row on the other
{
  const mine = { rows: [base.rows[0], base.rows[2]], groups: [1] };            // I deleted B
  const theirs = { rows: [base.rows[0], base.rows[1]], groups: [1] };          // they deleted C
  assert.deepEqual(names(mergeDraft(base, mine, theirs)), ["A"]);
}

// but a row deleted on one side and changed on the other comes back changed
{
  const mine = { rows: [base.rows[0], base.rows[2]], groups: [1] };            // I deleted B
  const theirs = { rows: [base.rows[0], row("b", "B", { code: "B-001" }), base.rows[2]], groups: [1] };
  assert.deepEqual(names(mergeDraft(base, mine, theirs)), ["A", "B", "C"]);
  const mine2 = { rows: [base.rows[0], row("b", "B", { code: "B-002" }), base.rows[2]], groups: [1] };
  const theirs2 = { rows: [base.rows[0], base.rows[2]], groups: [1] };         // they deleted B
  assert.deepEqual(names(mergeDraft(base, mine2, theirs2)), ["A", "C", "B"]);
}

// someone submitted (rows marked done, then the table cleared) while I added one: mine survives
{
  const mine = { rows: [...base.rows, row("m", "Mine")], groups: [1] };
  const theirs = { rows: [row("z1", ""), row("z2", "")], groups: [] };
  const m = mergeDraft(base, mine, theirs);
  assert.deepEqual(names(m), ["", "", "Mine"]);
}

// two pages opened on an empty table, each with its own blank rows: no stacking of blanks
{
  const empty: Draft = { rows: [], groups: [] };
  const theirs = { rows: [row("a1", "A"), row("a2", ""), row("a3", "")], groups: [] };
  const mine = { rows: [row("b1", ""), row("b2", "B"), row("b3", "")], groups: [] };
  assert.deepEqual(names(mergeDraft(empty, mine, theirs)), ["A", "", "", "B"]);
  // but a blank row in ANOTHER vendor's group stays
  const mine2 = { rows: [row("v", "", { vendor_id: 7 })], groups: [7] };
  assert.equal(mergeDraft(empty, mine2, theirs).rows.length, 4);
}

// groups: mine added, theirs added, mine dropped
{
  const b: Draft = { rows: [], groups: [1, 2] };
  const m = mergeDraft(b, { rows: [], groups: [1, 3] }, { rows: [], groups: [1, 2, 4] });
  assert.deepEqual(m.groups, [1, 4, 3]);
}

// cleanDraft: junk out, marks kept only as strings, old unit-cost drafts read as a box of 1
{
  const d = cleanDraft({ rows: [null, 3, { name: "X", _id: "x", _done: "", _error: 5 }, { name: "Y", cost: "1000" }], groups: [1, "2", 1.5, 0] });
  assert.equal(d.rows.length, 2);
  assert.equal(d.rows[0]._id, "x");
  assert.ok(!("_done" in d.rows[0]) && !("_error" in d.rows[0]));
  assert.equal(d.rows[1].box_cost, "1000");
  assert.equal(d.rows[1].per_box, "1");
  assert.deepEqual(d.groups, [1, 0]);
  assert.deepEqual(cleanDraft(null), { rows: [], groups: [] });
}

// a browser's old table joins the shared one once: whole when the shared one is empty, else only what is new
{
  const local: Draft = { rows: [{ ...emptyRow(), name: "Old", code: "OLD-001" }, { ...emptyRow() }], groups: [5] };
  const intoEmpty = adoptLocal({ rows: [row("s", "")], groups: [] }, local);
  assert.deepEqual(names(intoEmpty), ["Old", ""]);
  assert.ok(intoEmpty.rows.every((r) => r._id));
  assert.deepEqual(intoEmpty.groups, [5]);

  const shared: Draft = { rows: [row("s", "Shared"), row("o", "old", { code: "old-001" })], groups: [1] };
  assert.equal(adoptLocal(shared, local), shared, "already there (name/code case aside): nothing added");
  const more = adoptLocal(shared, { rows: [...local.rows, { ...emptyRow(), name: "New" }], groups: [5] });
  assert.deepEqual(names(more), ["Shared", "old", "New"]);
  assert.deepEqual(more.groups, [1, 5]);
  assert.equal(adoptLocal(shared, { rows: [{ ...emptyRow() }], groups: [9] }), shared, "a blank local table adds nothing");
}

console.log("pharmacy-import-draft: all passed");
