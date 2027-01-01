/**
 * Dates (VN, YYYY-MM-DD) on which nothing starts by itself: the engine does not
 * auto-arm and the 05:00 fixed-schedule run (Lịch cố định) creates no jobs. The next
 * day starts as usual.
 *
 * In code, not a Redis hold: a hold is deleted when Redis rotates to a backup
 * database (lib/redis.ts), and it never covered the fixed-schedule jobs.
 *
 * The one thing that keeps running: trips booked from D015 / D048's Labcenter batches
 * (bookBatchTripsOnly in lib/batch-trip-engine.ts) — those PSCs have no request button.
 * No PSC booking gets its rostered driver on the spot either (/api/psc-assign), and a
 * branch cannot pick or change one on /qr (/api/psc-assign/reassign): dispatch does.
 * Same for a direct KQ/VT delivery (/api/psc-delivery).
 *
 * Deliberately NOT `pay_holidays`: that list decides pay, and drivers may still be
 * dispatched on a paid holiday. A person can still press the switch, or run
 * Lịch cố định by hand, on an off day.
 */
const OFF_DAYS: ReadonlySet<string> = new Set([
  "2027-01-01", // Tết Dương lịch
]);

export const isOffDay = (vnDay: string): boolean => OFF_DAYS.has(vnDay);
