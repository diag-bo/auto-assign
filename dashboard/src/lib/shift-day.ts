/**
 * One driver-day's shift(s), as Bảng ca's cell editor and a holiday sign-up send
 * them: one shift, or two with an unpaid break between ("Ca 2"). Pure — shared by
 * the browser forms and the routes, so both refuse the same things.
 */
export interface DayWindow { start: string; end: string }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** null = fine; otherwise the reason, in Vietnamese. `allowOff` accepts [] (a day off). */
export function checkDayWindows(ws: unknown, allowOff = false): string | null {
  if (!Array.isArray(ws)) return "Ca không hợp lệ";
  if (ws.length === 0) return allowOff ? null : "Nhập giờ ca";
  if (ws.length > 2) return "Tối đa 2 ca một ngày";
  for (const w of ws as Partial<DayWindow>[]) {
    if (!w || typeof w.start !== "string" || typeof w.end !== "string" || !HHMM.test(w.start) || !HHMM.test(w.end)) return "Nhập đủ giờ bắt đầu và kết thúc";
    if (w.start >= w.end) return "Giờ kết thúc phải sau giờ bắt đầu (ca trong ngày)";
  }
  if (ws.length === 2 && (ws[1] as DayWindow).start <= (ws[0] as DayWindow).end) return "Ca 2 phải bắt đầu sau khi ca 1 kết thúc";
  return null;
}

/** Only the two keys, in order — what gets stored. */
export const cleanWindows = (ws: DayWindow[]): DayWindow[] => ws.map((w) => ({ start: w.start, end: w.end }));

export const windowsText = (ws: DayWindow[]) => ws.map((w) => `${w.start}–${w.end}`).join(" + ");

/**
 * A shift a holiday offers (Lương → Ngày lễ): a name and a from–to on the half
 * hour. Drivers sign up by picking some; the picks become windows by union, so
 * two back-to-back shifts are one stretch and a gap between them is unpaid.
 */
export interface HolidayShift { name: string; start: string; end: string }

export const MAX_HOLIDAY_SHIFTS = 8;
const HALF_HOUR = /^([01]\d|2[0-3]):(00|30)$/;

/** null = fine; otherwise the reason, in Vietnamese. [] is fine (no list = free hours). */
export function checkHolidayShifts(xs: unknown): string | null {
  if (!Array.isArray(xs)) return "Danh sách ca không hợp lệ";
  if (xs.length > MAX_HOLIDAY_SHIFTS) return `Tối đa ${MAX_HOLIDAY_SHIFTS} ca`;
  const names = new Set<string>();
  for (const x of xs as Partial<HolidayShift>[]) {
    const name = typeof x?.name === "string" ? x.name.trim() : "";
    if (!name) return "Mỗi ca cần có tên";
    if (name.length > 40) return "Tên ca tối đa 40 ký tự";
    const key = name.toLowerCase();
    if (names.has(key)) return `Trùng tên ca: ${name}`;
    names.add(key);
    if (typeof x.start !== "string" || typeof x.end !== "string" || !HALF_HOUR.test(x.start) || !HALF_HOUR.test(x.end)) return `Ca ${name}: chọn giờ theo mốc 30 phút`;
    if (x.start >= x.end) return `Ca ${name}: giờ kết thúc phải sau giờ bắt đầu`;
  }
  return null;
}

/** Trimmed names, sorted by start time — what gets stored. */
export const cleanHolidayShifts = (xs: HolidayShift[]): HolidayShift[] =>
  xs.map((x) => ({ name: x.name.trim(), start: x.start, end: x.end }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));

/** The picked shifts (by name) as a sign-up's windows: their union, at most 2 stretches. */
export function windowsFromShifts(shifts: HolidayShift[], picked: unknown): { windows: DayWindow[] } | { error: string } {
  if (!Array.isArray(picked) || !picked.length) return { error: "Chọn ít nhất một ca" };
  const by = new Map(shifts.map((s) => [s.name.toLowerCase(), s]));
  const chosen: HolidayShift[] = [];
  for (const p of picked) {
    const s = typeof p === "string" ? by.get(p.trim().toLowerCase()) : undefined;
    if (!s) return { error: "Ca không còn trong danh sách, tải lại trang" };
    if (!chosen.includes(s)) chosen.push(s);
  }
  const windows: DayWindow[] = [];
  for (const s of [...chosen].sort((a, b) => a.start.localeCompare(b.start))) {
    const last = windows.at(-1);
    if (last && s.start <= last.end) { if (s.end > last.end) last.end = s.end; }
    else windows.push({ start: s.start, end: s.end });
  }
  if (windows.length > 2) return { error: "Tối đa 2 khoảng làm một ngày: chọn các ca liền nhau" };
  return { windows };
}

/** Names of the offered shifts a sign-up's windows cover — to label it, and to pre-tick an edit. */
export const shiftNamesIn = (shifts: HolidayShift[], ws: DayWindow[]): string[] =>
  shifts.filter((s) => ws.some((w) => w.start <= s.start && s.end <= w.end)).map((s) => s.name);
