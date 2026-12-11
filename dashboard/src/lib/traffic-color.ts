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
 *   - counts only THIN shapes (a run of the same colour no wider than ~3.5% of the
 *     picture in at least one direction), so the red destination pin, a red button or
 *     a big coloured card drop out while the route line, a few % wide, stays.
 * Red text still counts a little; a screenshot with no route at all scores null.
 */

export type Colour = "blue" | "orange" | "red" | "dark";
export interface JamScore { red: number; orange: number }

/** Which traffic colour a pixel is, if any. Thresholds fitted to Google's palette
 *  (route #4285F4 / #1A73E8, dark-mode #8AB4F8; slow #F29900-ish; jam #EA4335;
 *  stopped #A50E0E). */
export function classify(r: number, g: number, b: number): Colour | null {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === 0) return null;
  const s = (max - min) / max, v = max / 255;
  if (s < 0.4) return null;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  if (h >= 200 && h <= 232 && v >= 0.55) return "blue";
  if (s < 0.55) return null;
  if (h >= 20 && h <= 50 && v >= 0.75) return "orange";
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
  const maxW = Math.max(4, Math.round(w * 0.035));
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] && Math.min(hRun[i], vRun[i]) <= maxW) n[cls[i]]++;
  }
  const total = n[1] + n[2] + n[3] + n[4];
  if (total < w * rows * MIN_ROUTE_SHARE) return null;
  return { red: Math.round((100 * (n[3] + n[4])) / total), orange: Math.round((100 * n[2]) / total) };
}

export type JamLevel = "jam" | "slow" | "clear" | "none";

/** What a score means, for the dashboard and the driver's card. */
export function jamLevel(s: JamScore | null | undefined): JamLevel {
  if (!s) return "none";
  if (s.red >= 15) return "jam";
  if (s.red + s.orange >= 15) return "slow";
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
