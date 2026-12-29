import { BATCH_TRIP_PSCS } from "./batch-trips";
import { PSC_CLOSING } from "./psc-routes-data";
import { sharedRedis } from "./redis";
import { vnMinutesSinceMidnight } from "./time";

/**
 * The backup request button of the batch-trip PSCs (user, 2026-12-29). Their /qr page has no
 * "Đề Nghị Giao Mẫu" button because the engine books from their Labcenter batches — so when
 * the engine cannot, they had no way to ask at all.
 *
 * A dead man's switch: each ping whose FIRST look got an answer from Labcenter renews one
 * key. Whatever stops the looks — Labcenter down, engine off, the cron dead, Cartrack's list
 * unreadable — the key lapses after TTL_S and the button comes back, with no failure to detect
 * or name. One write a ping while a batch PSC is open (~320 a day), one read per page open.
 */
const KEY = "batch_trip:alive";
const TTL_S = 600;

/** Every PSC opens at 05:30. */
const OPEN_MIN = 5 * 60 + 30;
/** Keep booking this long after closing: staff hand over the last batches then. D015's
 *  B015261217114158 was made at 18:41 for a 19:00 closing (user, 2026-12-17), and D010 and
 *  D040 each ask about once a day after 18:50 (measured 14–28/12). */
const CLOSE_GRACE_MIN = 30;

/** Does the engine book for this PSC ("D015") at this time of day? */
export function batchHoursOpen(code: string, now: Date): boolean {
  const minute = vnMinutesSinceMidnight(now);
  const [h, m] = (PSC_CLOSING[code]?.close ?? "23:29").split(":").map(Number);
  return minute >= OPEN_MIN && minute < h * 60 + m + CLOSE_GRACE_MIN;
}

export async function markBatchLooksAlive(): Promise<void> {
  try {
    await sharedRedis()?.set(KEY, 1, { ex: TTL_S });
  } catch (e) {
    console.error("[batch-backup] mark", e);
  }
}

/** May this batch-trip PSC ask for a trip by hand right now? Unreadable = yes: a button too
 *  many costs nothing (the booking still refuses a duplicate), one too few strands samples. */
export async function batchBackupOpen(
  code: string, now = new Date(),
  alive: () => Promise<unknown> = async () => sharedRedis()?.get(KEY),
): Promise<boolean> {
  if (!BATCH_TRIP_PSCS.has(code)) return false;
  if (!batchHoursOpen(code, now)) return true;
  try {
    return !(await alive());
  } catch {
    return true;
  }
}
