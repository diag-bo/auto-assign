import { BATCH_TRIP_PSCS } from "./batch-trips";
import { sharedRedis } from "./redis";

/**
 * The backup request button of the batch-trip PSCs (user, 2026-12-29). Their /qr page has no
 * "Đề Nghị Giao Mẫu" button because the engine books from their Labcenter batches — so when
 * the engine cannot, they had no way to ask at all.
 *
 * A dead man's switch: each ping whose FIRST look got an answer from Labcenter renews one
 * key. Whatever stops the looks — Labcenter down, engine off, the cron dead, Cartrack's list
 * unreadable — the key lapses after TTL_S and the button comes back, with no failure to detect
 * or name. One write a ping (~340 a day), one read per page open.
 *
 * No booking hours of its own (user, 2026-12-29): the engine books whenever it runs, 05:00–22:00
 * (auto-arm.ts), and at night the key lapses, so the button is there.
 */
const KEY = "batch_trip:alive";
const TTL_S = 600;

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
  code: string,
  alive: () => Promise<unknown> = async () => sharedRedis()?.get(KEY),
): Promise<boolean> {
  if (!BATCH_TRIP_PSCS.has(code)) return false;
  try {
    return !(await alive());
  } catch {
    return true;
  }
}
