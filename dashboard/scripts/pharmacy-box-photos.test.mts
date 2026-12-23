// Run from dashboard/: npx tsx scripts/pharmacy-box-photos.test.mts
import assert from "node:assert/strict";
import { BOX_ITEMS, boxPath, isBoxCode, parseBoxPath } from "../src/lib/pharmacy-box-photos.ts";

assert.equal(BOX_ITEMS.length, 42);
assert.equal(new Set(BOX_ITEMS.map((i) => i.code)).size, 42);
// every product's own object name reads back as that product
for (const i of BOX_ITEMS) assert.deepEqual(parseBoxPath(boxPath(i.code, 1798000000000, 0.5)), { code: i.code, at: new Date(1798000000000).toISOString() });
assert.ok(parseBoxPath(boxPath("EMANE-001", 1798000000000, 0)), "a short random part is padded");
assert.ok(!isBoxCode("AUGME-001"));
for (const bad of ["", "../EMANE-001__1798000000000-ab12cd.jpg", "AUGME-001__1798000000000-ab12cd.jpg", "EMANE-001__1798000000000-ab12cd.png", "EMANE-001/x.jpg"]) assert.equal(parseBoxPath(bad), null, bad);
console.log("pharmacy-box-photos: ok");
