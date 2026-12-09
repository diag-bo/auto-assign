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
  // Back-to-back (Ca 2 starts as Ca 1 ends) is one long stretch: allowed, and
  // cleanWindows joins it. Only an overlap or Ca 2 before Ca 1 is refused.
  if (ws.length === 2 && (ws[1] as DayWindow).start < (ws[0] as DayWindow).end) return "Ca 2 không được bắt đầu trước khi ca 1 kết thúc";
  return null;
}

/** Only the two keys, in order — what gets stored. Back-to-back shifts are joined
 *  into one (07:00–14:00 + 14:00–20:00 → 07:00–20:00): there is no break to leave unpaid. */
export const cleanWindows = (ws: DayWindow[]): DayWindow[] => {
  const out: DayWindow[] = [];
  for (const w of ws) {
    const last = out.at(-1);
    if (last && w.start === last.end) last.end = w.end;
    else out.push({ start: w.start, end: w.end });
  }
  return out;
};

export const windowsText = (ws: DayWindow[]) => ws.map((w) => `${w.start}–${w.end}`).join(" + ");

/**
 * A shift a holiday offers (Lương → Ngày lễ): usually a SITE and its hours —
 * "Q1" 07:00–15:00, "D003" 07:00–12:00, "PK Thủ Đức" 08:00–12:00 — so a holiday can
 * list many, overlapping freely. A driver picks the one site they will cover, or
 * two at different times; picks that overlap are refused (nobody is at two sites
 * at once), back-to-back ones are one paid stretch, a gap between them is unpaid.
 * A shift is identified by name + hours, so one site can offer a morning and an
 * evening shift under the same name.
 */
export interface HolidayShift { name: string; start: string; end: string }

export const MAX_HOLIDAY_SHIFTS = 200;
const HALF_HOUR = /^([01]\d|2[0-3]):(00|30)$/;

export const shiftKey = (s: HolidayShift) => `${s.name.trim().toLowerCase()}|${s.start}|${s.end}`;
export const shiftText = (s: HolidayShift) => `${s.name} ${s.start}–${s.end}`;

/** null = fine; otherwise the reason, in Vietnamese. [] is fine (no list = free hours). */
export function checkHolidayShifts(xs: unknown): string | null {
  if (!Array.isArray(xs)) return "Danh sách ca không hợp lệ";
  if (xs.length > MAX_HOLIDAY_SHIFTS) return `Tối đa ${MAX_HOLIDAY_SHIFTS} ca`;
  const keys = new Set<string>();
  for (const x of xs as Partial<HolidayShift>[]) {
    const name = typeof x?.name === "string" ? x.name.trim() : "";
    if (!name) return "Mỗi ca cần có tên (vd. tên điểm)";
    if (name.length > 60) return "Tên ca tối đa 60 ký tự";
    if (typeof x.start !== "string" || typeof x.end !== "string" || !HALF_HOUR.test(x.start) || !HALF_HOUR.test(x.end)) return `Ca ${name}: chọn giờ theo mốc 30 phút`;
    if (x.start >= x.end) return `Ca ${name}: giờ kết thúc phải sau giờ bắt đầu`;
    const key = shiftKey(x as HolidayShift);
    if (keys.has(key)) return `Trùng ca: ${name} ${x.start}–${x.end}`;
    keys.add(key);
  }
  return null;
}

/** Trimmed names, sorted by name then start time — what gets stored. */
export const cleanHolidayShifts = (xs: HolidayShift[]): HolidayShift[] =>
  xs.map((x) => ({ name: x.name.trim(), start: x.start, end: x.end }))
    .sort((a, b) => a.name.localeCompare(b.name, "vi") || a.start.localeCompare(b.start) || a.end.localeCompare(b.end));

/**
 * The picked shifts (by shiftKey) → the shifts themselves and the sign-up's
 * windows. Overlapping picks are refused; back-to-back ones join; ≤ 2 stretches.
 */
export function windowsFromShifts(offered: HolidayShift[], picked: unknown):
  { shifts: HolidayShift[]; windows: DayWindow[] } | { error: string } {
  if (!Array.isArray(picked) || !picked.length) return { error: "Chọn ít nhất một ca" };
  const by = new Map(offered.map((s) => [shiftKey(s), s]));
  const chosen: HolidayShift[] = [];
  for (const p of picked) {
    const s = typeof p === "string" ? by.get(p) : undefined;
    if (!s) return { error: "Ca không còn trong danh sách, tải lại trang" };
    if (!chosen.includes(s)) chosen.push(s);
  }
  chosen.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const windows: DayWindow[] = [];
  for (let i = 0; i < chosen.length; i++) {
    const s = chosen[i], last = windows.at(-1);
    if (i > 0 && s.start < chosen[i - 1].end) return { error: `${shiftText(chosen[i - 1])} trùng giờ với ${shiftText(s)}: chỉ chọn một` };
    if (last && s.start === last.end) last.end = s.end;
    else windows.push({ start: s.start, end: s.end });
  }
  if (windows.length > 2) return { error: "Tối đa 2 khoảng làm một ngày" };
  return { shifts: chosen.map((s) => ({ ...s })), windows };
}
