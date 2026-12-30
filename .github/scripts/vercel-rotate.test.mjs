// Run: node .github/scripts/vercel-rotate.test.mjs — no network.
import assert from "node:assert/strict";
import { BUILD_GRACE_MS, CHECKS, confirmed, isBehind, plan, TURN_MS } from "./vercel-rotate.mjs";

const ids = ["C", "D", "B", "A"];
const all = new Set(ids);
const DAY = 86_400_000;
const p = (o) => plan({ ids, healthy: all, hour: 3, force: "", heldMs: 2 * DAY, ...o });

assert.equal(p({ holder: "C" }), null, "mid-turn → stay");
assert.equal(p({ holder: "C", heldMs: 8 * DAY }), "D", "turn over at night");
assert.equal(p({ holder: "C", heldMs: TURN_MS }), "D", "slack: an hour-early night still hands over");
assert.equal(p({ holder: "C", heldMs: 8 * DAY, hour: 9 }), null, "never by day");
assert.equal(p({ holder: "A", heldMs: 8 * DAY }), "C", "wraps round");
const cd = new Set(["C", "D"]);
assert.equal(p({ holder: "D", heldMs: 8 * DAY, healthy: cd }), "C", "B and A paused → skipped, round robin over C and D");
assert.equal(p({ holder: "C", heldMs: 8 * DAY, healthy: cd }), "D", "…and back");
assert.equal(p({ holder: "C", heldMs: 30 * DAY, healthy: new Set(["C"]) }), null, "only the holder healthy → stay");
assert.equal(p({ holder: "C", hour: 14, healthy: new Set(["B", "A"]) }), "B", "holder paused → move now, next in order");
assert.equal(p({ holder: null }), "C", "nobody holds it → first healthy");
assert.equal(p({ holder: "C", healthy: new Set() }), null, "nothing healthy → stay");
assert.equal(p({ holder: "C", heldMs: NaN, healthy: all }), null, "unknown hold time → no planned move");
assert.equal(p({ holder: "C", hour: 14, force: "B" }), "B", "manual move any time");
assert.equal(p({ holder: "C", force: "A", healthy: new Set(["C"]) }), null, "manual move never into a paused account");

// Old code: no planned turn, but better than a paused holder.
const oldB = new Set(["B"]);
assert.equal(p({ holder: "D", heldMs: 8 * DAY, behind: oldB }), "A", "next account is on old code → skipped");
assert.equal(p({ holder: "D", heldMs: 8 * DAY, behind: new Set(["B", "A", "C"]) }), null, "every other account is on old code → stay");
assert.equal(p({ holder: "D", heldMs: 8 * DAY, behind: new Set(["D"]) }), "B", "holder itself on old code → its turn still ends");
assert.equal(p({ holder: "D", hour: 14, healthy: new Set(["B", "A"]), behind: oldB }), "A", "holder paused → the current one first");
assert.equal(p({ holder: "D", hour: 14, healthy: new Set(["B"]), behind: oldB }), "B", "holder paused, only old code left → old code beats nothing");
assert.equal(p({ holder: "D", hour: 14, force: "B", behind: oldB }), "B", "manual move is not blocked");
const at = (ms) => ({ commit: { committer: { date: new Date(ms).toISOString() } } });
const now = Date.parse("2026-12-29T00:00:00Z");
assert.equal(isBehind([], now), false, "serves the latest master");
assert.equal(isBehind([at(now - 5 * 60_000)], now), false, "just pushed, still building");
assert.equal(isBehind([at(now - BUILD_GRACE_MS - 1000), at(now)], now), true, "lacks an older commit");

// Down only after CHECKS failed checks in a row.
const run = async (...answers) => {
  let n = 0;
  const seen = await confirmed(async () => {
    const a = answers[Math.min(n++, answers.length - 1)];
    if (a === "error") throw new Error("api");
    return { holds: true, healthy: a === "up" };
  }, 0);
  return { ...seen, n };
};
assert.deepEqual(await run("up"), { holds: true, healthy: true, n: 1 }, "healthy → one check");
assert.equal((await run("down", "up")).healthy, true, "one lost request → still healthy");
assert.equal((await run("error", "down", "down", "up")).healthy, true, "healthy on the last check → still healthy");
const down = await run("down");
assert.deepEqual([down.healthy, down.n], [false, CHECKS], "down every time → down");
assert.equal((await run("down", "error")).holds, true, "unreadable later → still known as the holder");
assert.deepEqual([(await run("error")).holds, (await run("error")).error], [false, "api"], "never readable → no claim to hold it");
console.log("vercel-rotate: ok");
