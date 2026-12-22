/**
 * Báo kẹt xe screenshot colours (lib/traffic-color.ts): Google's blue route with
 * orange / red jammed stretches, the destination pin and UI bars ignored.
 *
 *   npx tsx scripts/traffic-color.test.mts
 */
import assert from "node:assert/strict";
const { classify, scoreJam, jamLevel, worstLevel, cleanScore } = await import("../src/lib/traffic-color.ts");

// Google's own colours.
assert.equal(classify(0x42, 0x85, 0xf4), "blue");
assert.equal(classify(0x1a, 0x73, 0xe8), "blue");
assert.equal(classify(70, 13, 251), "blue", "chosen route on iPhone Google Maps");
assert.equal(classify(0xaa, 0xb4, 0xf8), null, "washed-out alternative route");
assert.equal(classify(242, 170, 172), null, "pink jam on an alternative route");
assert.equal(classify(253, 177, 60), "orange", "slow stretch on the chosen route");
assert.equal(classify(0xf2, 0x99, 0x00), "orange");
assert.equal(classify(0xea, 0x43, 0x35), "red");
assert.equal(classify(0xa5, 0x0e, 0x0e), "dark");
assert.equal(classify(0x34, 0xa8, 0x53), null, "green is not on a route");
assert.equal(classify(0xf1, 0xf3, 0xf4), null, "map background");
assert.equal(classify(0x80, 0x86, 0x8b), null, "grey road");

type RGB = [number, number, number];
const W = 200, H = 400;
const BG: RGB = [0xf1, 0xf3, 0xf4], BLUE: RGB = [0x42, 0x85, 0xf4], RED: RGB = [0xea, 0x43, 0x35], ORANGE: RGB = [0xf2, 0x99, 0x00];
function canvas(paint: (x: number, y: number) => RGB | null) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = paint(x, y) ?? BG, i = (y * W + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  return d;
}
// A vertical route 6 px wide down the middle; y 100–200 jammed red, 200–240 orange.
const route = (x: number, y: number): RGB | null =>
  x >= 97 && x < 103 && y >= 50 && y < 320 ? (y >= 100 && y < 200 ? RED : y >= 200 && y < 240 ? ORANGE : BLUE) : null;

{
  const s = scoreJam(canvas(route), W, H)!;
  // Counted: blue 50–99 + 240–319 = 130 rows, red 100, orange 40.
  assert.ok(s, "route found");
  assert.equal(s.red, Math.round(100 * 100 / 270));
  assert.equal(s.orange, Math.round(100 * 40 / 270));
  assert.equal(jamLevel(s), "jam");
}
{
  // A big red pin (30×30) beside a clear route does not count as traffic.
  const pin = (x: number, y: number): RGB | null =>
    x >= 150 && x < 180 && y >= 150 && y < 180 ? RED : x >= 97 && x < 103 && y >= 50 && y < 320 ? BLUE : null;
  const s = scoreJam(canvas(pin), W, H)!;
  assert.equal(s.red, 0);
  assert.equal(jamLevel(s), "clear");
}
{
  // A red bar in the bottom 20% (the trip card) is skipped.
  const bar = (x: number, y: number): RGB | null => (y >= 340 && y < 344 ? RED : x >= 97 && x < 103 && y >= 50 && y < 320 ? BLUE : null);
  assert.equal(scoreJam(canvas(bar), W, H)!.red, 0);
}
{
  // A short red patch (the pin's tip, red text) beside a clear route is dropped.
  const tip = (x: number, y: number): RGB | null =>
    x >= 140 && x < 146 && y >= 150 && y < 160 ? RED : x >= 97 && x < 103 && y >= 50 && y < 320 ? BLUE : null;
  assert.equal(scoreJam(canvas(tip), W, H)!.red, 0);
}
{
  // A big pin with a dark centre, as Google draws it: the centre splits it into thin
  // runs, and it must still not count (real screenshot, 2026-12-22).
  const DARK: RGB = [0xa5, 0x0e, 0x0e];
  const pin = (x: number, y: number): RGB | null => {
    const d = Math.hypot(x - 150, y - 150);
    return d < 4 ? DARK : d < 8 ? RED : x >= 97 && x < 103 && y >= 50 && y < 320 ? BLUE : null;
  };
  assert.equal(scoreJam(canvas(pin), W, H)!.red, 0);
}
{
  // A diagonal jammed stretch is still a jam.
  const diag = (x: number, y: number): RGB | null =>
    y >= 80 && y < 180 && x >= y - 40 && x < y - 31 ? RED : x >= 180 && x < 186 && y >= 50 && y < 320 ? BLUE : null;
  assert.equal(jamLevel(scoreJam(canvas(diag), W, H)), "jam");
}
// No route on screen at all.
assert.equal(scoreJam(canvas(() => null), W, H), null);
assert.equal(jamLevel(null), "none");
assert.equal(jamLevel({ red: 5, orange: 12 }), "slow");
assert.equal(jamLevel({ red: 1, orange: 3 }), "clear");
assert.equal(jamLevel({ red: 0, orange: 7 }), "slow", "the first real screenshot");
assert.equal(worstLevel([{ red: 0, orange: 0 }, { red: 30, orange: 0 }, null]), "jam");
assert.equal(worstLevel([]), null);
assert.deepEqual(cleanScore({ red: 20, orange: 10 }), { red: 20, orange: 10 });
assert.equal(cleanScore({ red: 120, orange: 0 }), null);
assert.equal(cleanScore({ red: 2.5, orange: 0 }), null);
assert.equal(cleanScore("x"), null);

console.log("traffic-color: ok");
