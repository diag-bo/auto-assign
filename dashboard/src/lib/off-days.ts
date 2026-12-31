/**
 * Dates (VN, YYYY-MM-DD) on which nothing starts by itself: the engine does not
 * auto-arm and the 05:00 fixed-schedule run (Lịch cố định) creates no jobs. The next
 * day starts as usual.
 *
 * In code, not a Redis hold: a hold is deleted when Redis rotates to a backup
 * database (lib/redis.ts), and it never covered the fixed-schedule jobs.
 *
 * Deliberately NOT `pay_holidays`: that list decides pay, and drivers may still be
 * dispatched on a paid holiday. A person can still press the switch, or run
 * Lịch cố định by hand, on an off day.
 */
const OFF_DAYS: ReadonlySet<string> = new Set([
  "2027-01-01", // Tết Dương lịch
]);

export const isOffDay = (vnDay: string): boolean => OFF_DAYS.has(vnDay);
