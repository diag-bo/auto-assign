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
