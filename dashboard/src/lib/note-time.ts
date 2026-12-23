/**
 * The times a stop note mentions, as typed ("18h45", "5 giờ", "sáng mai"), so the
 * review panel can ask before "Giao ngay" sends an evening pickup out in the morning
 * (job 34579644, 2026-12-23). It only warns: it never holds or releases a job, so a
 * false hit costs a glance.
 *
 * Hours stop at 23: "nước tiểu 24h" is a kind of sample. A bare "5g" is grams, so
 * "g" counts only with minutes ("8g30").
 */
const HOUR = "(?:[01]?\\d|2[0-3])";
const MIN = "[0-5]\\d";
const CLOCK = `${HOUR}\\s*(?:(?:h|giờ|gio)(?:\\s*(?:${MIN}|rưỡi|ruoi))?|(?:g|:)${MIN})`;
const DAY_PART = "(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|ngày|ngay)\\s+mai|(?:trưa|trua|chiều|chieu|tối|toi)\\s+nay";
const TIME_RE = new RegExp(`(?<![\\p{L}\\d.,:/])(?:${CLOCK}|${DAY_PART})(?![\\p{L}\\d])`, "giu");

export function timesInNote(note?: string | null): string[] {
  const found = (note ?? "").normalize("NFC").match(TIME_RE) ?? [];
  return [...new Set(found.map((t) => t.replace(/\s+/g, " ")))];
}
