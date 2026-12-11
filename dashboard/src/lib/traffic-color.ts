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
 * Red text still counts a little; a screenshot with no route at all scores null.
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
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < cls.length; i++) {
    const t = Math.min(hRun[i], vRun[i]);
    if (cls[i] && t >= minW && t <= maxW) n[cls[i]]++;
  }
  const total = n[1] + n[2] + n[3] + n[4];
  if (total < w * rows * MIN_ROUTE_SHARE) return null;
  return { red: Math.round((100 * (n[3] + n[4])) / total), orange: Math.round((100 * n[2]) / total) };
}

export type JamLevel = "jam" | "slow" | "clear" | "none";

/** What a score means, for the dashboard and the driver's card. */
export function jamLevel(s: JamScore | null | undefined): JamLevel {
  if (!s) return "none";
  // The red destination pin alone adds ~3% red to a clear route, so the bars sit
  // above it. Calibrated on the first real screenshot (2026-12-11): a short orange
  // stretch on QL13 read red 3 / orange 9 → "slow".
  if (s.red >= 10) return "jam";
  if (s.red + s.orange >= 8) return "slow";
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
