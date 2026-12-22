/**
 * Reads the traffic colours off a driver's Google Maps screenshot ("Báo kẹt xe").
 *
 * Google draws a directions route BLUE where the road is clear and turns the jammed
 * stretches ORANGE (slow) and RED / DARK RED (stopped) — user, 2026-12-11: "it's blue
 * on Google Maps, not green". So the score is the share of the route's pixels that
 * are orange or red. Pure and free: the driver's browser runs it on the picture it is
 * already shrinking for the upload, and only the two numbers reach the server.
 *
 * It is a HINT for the dispatcher, not proof: it measures colour on the screen, not
 * which road. To stay close to the route line it
 *   - skips the top 12% and bottom 20% of the screen (search box, status bar,
 *     the trip card and buttons), and
 *   - counts only LINE-thick shapes (a run of the same colour between ~0.8% and ~4.5% of the
 *     picture wide in its narrow direction), so the red destination pin, food / shop icons,
 *     the blue time bubble or a big coloured card drop out while the route line, a few % wide, stays.
 *   - drops orange / red patches shorter than ~7% of the width (the pin's tip, red
 *     text), since a jam on the route is a stretch of line.
 * A screenshot with no route at all scores null.
 */

export type Colour = "blue" | "orange" | "red" | "dark";
export interface JamScore { red: number; orange: number }

/** Which traffic colour a pixel is, if any. Fitted to a real driver screenshot
 *  (iPhone Google Maps, motorbike directions, 2026-12-11): the CHOSEN route is a
 *  saturated blue-violet (#460DFB, hue ~254, s 0.95), its slow stretch orange
 *  (#FDB13C, hue ~36, s 0.76), jams red (#EA4335-ish). ALTERNATIVE routes are drawn
 *  washed out (lavender s ~0.3–0.6, pink s 0.3), so the saturation floors keep them
 *  — and their traffic — out of the score. */
export function classify(r: number, g: number, b: number): Colour | null {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === 0) return null;
  const s = (max - min) / max, v = max / 255;
  if (s < 0.6) return null;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  if (h >= 200 && h <= 262 && v >= 0.55 && s >= 0.7) return "blue";
  // Google's traffic orange sits at hue ~36; restaurant / food icons are a redder
  // orange (~26) and stay out.
  if (h >= 30 && h <= 50 && v >= 0.75) return "orange";
  if (h >= 345 || h <= 14) {
    if (v >= 0.7) return "red";
    if (v >= 0.3) return "dark";
  }
  return null;
}

/** Fewer route pixels than this share of the counted area = no route on screen. */
const MIN_ROUTE_SHARE = 0.002;

/** The connected orange / red / dark pixels around `start`, and their bounding box. */
function shape(px: Uint8Array, start: number, seen: Uint8Array, w: number, rows: number): { patch: number[]; bw: number; bh: number } {
  const patch: number[] = [], stack = [start];
  let x0 = w, x1 = 0, y0 = rows, y1 = 0;
  seen[start] = 1;
  while (stack.length) {
    const j = stack.pop()!;
    patch.push(j);
    const x = j % w, y = (j - x) / w;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < rows - 1 ? j + w : -1]) {
      if (k >= 0 && !seen[k] && px[k] >= 2) { seen[k] = 1; stack.push(k); }
    }
  }
  return { patch, bw: x1 - x0 + 1, bh: y1 - y0 + 1 };
}

/** Score RGBA pixels (canvas getImageData layout). null = no route line found. */
export function scoreJam(data: Uint8ClampedArray | number[], w: number, h: number): JamScore | null {
  const top = Math.floor(h * 0.12), bottom = Math.ceil(h * 0.8);
  const rows = bottom - top;
  if (w <= 0 || rows <= 0) return null;
  const cls = new Uint8Array(w * rows); // 0 none, 1 blue, 2 orange, 3 red, 4 dark
  const code: Record<Colour, number> = { blue: 1, orange: 2, red: 3, dark: 4 };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y + top) * w + x) * 4;
      const c = classify(data[i], data[i + 1], data[i + 2]);
      if (c) cls[y * w + x] = code[c];
    }
  }
  // Run length of the same class through each pixel, across and down.
  const hRun = new Uint16Array(w * rows), vRun = new Uint16Array(w * rows);
  for (let y = 0; y < rows; y++) {
    let x = 0;
    while (x < w) {
      const c = cls[y * w + x];
      let e = x;
      while (e < w && cls[y * w + e] === c) e++;
      if (c) for (let k = x; k < e; k++) hRun[y * w + k] = Math.min(e - x, 65535);
      x = e;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < rows) {
      const c = cls[y * w + x];
      let e = y;
      while (e < rows && cls[e * w + x] === c) e++;
      if (c) for (let k = y; k < e; k++) vRun[k * w + x] = Math.min(e - y, 65535);
      y = e;
    }
  }
  // Thick enough to be the chosen route (alternative routes are drawn with a thin
  // saturated outline only), thin enough not to be a pin, an icon or a card.
  const maxW = Math.max(4, Math.round(w * 0.045));
  const minW = Math.max(2, Math.round(w * 0.008));
  const keep = new Uint8Array(cls.length);
  for (let i = 0; i < cls.length; i++) {
    const t = Math.min(hRun[i], vRun[i]);
    if (cls[i] && t >= minW && t <= maxW) keep[i] = cls[i];
  }
  // The run test alone lets the edges of a big destination pin through: its dark centre
  // breaks it into thin runs (real screenshot, 2026-12-22: a clear route read red 8 =
  // "Kẹt"). So also judge each warm shape WHOLE, before thinning: wider than a line in
  // both directions AND mostly filled is a pin, an icon or a card, never a route (a
  // diagonal or bending stretch fills only a little of its box).
  const solid = new Uint8Array(cls.length);
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] < 2 || solid[i]) continue;
    const { patch, bw, bh } = shape(cls, i, solid, w, rows);
    if (Math.min(bw, bh) > maxW && patch.length > bw * bh * 0.5) for (const j of patch) keep[j] = 0;
  }
  // A jam on the route is a STRETCH of line; the red destination pin's tip, red text
  // or a stray orange speck is a short blob. Drop orange/red patches whose longest
  // side is under ~7% of the picture width (the pin is ~5.5%).
  const minLen = Math.max(6, Math.round(w * 0.07));
  const seen = new Uint8Array(cls.length);
  for (let i = 0; i < keep.length; i++) {
    if (keep[i] < 2 || seen[i]) continue;
    const { patch, bw, bh } = shape(keep, i, seen, w, rows);
    if (Math.max(bw, bh) < minLen) for (const j of patch) keep[j] = 0;
  }
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < keep.length; i++) if (keep[i]) n[keep[i]]++;
  const total = n[1] + n[2] + n[3] + n[4];
  if (total < w * rows * MIN_ROUTE_SHARE) return null;
  return { red: Math.round((100 * (n[3] + n[4])) / total), orange: Math.round((100 * n[2]) / total) };
}

export type JamLevel = "jam" | "slow" | "clear" | "none";

/** What a score means, for the dashboard and the driver's card. */
export function jamLevel(s: JamScore | null | undefined): JamLevel {
  if (!s) return "none";
  // Calibrated on the first real screenshot (2026-12-11): a short orange stretch on
  // QL13 read red 0 / orange 7 → "slow" (the destination pin no longer counts).
  if (s.red >= 8) return "jam";
  if (s.red + s.orange >= 5) return "slow";
  return "clear";
}

/** The worst level across a report's screenshots. */
export function worstLevel(scores: (JamScore | null)[] | null | undefined): JamLevel | null {
  if (!scores?.length) return null;
  const order: JamLevel[] = ["jam", "slow", "clear", "none"];
  return order.find((l) => scores.some((s) => jamLevel(s) === l)) ?? null;
}

/** A score the server will store: integers 0–100, or null. Anything else → null. */
export function cleanScore(v: unknown): JamScore | null {
  if (!v || typeof v !== "object") return null;
  const { red, orange } = v as Record<string, unknown>;
  const ok = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 100;
  return ok(red) && ok(orange) && red + orange <= 100 ? { red, orange } : null;
}
