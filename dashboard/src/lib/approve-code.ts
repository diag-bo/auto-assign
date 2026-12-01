import { authenticator } from "otplib";
import type { Redis } from "@upstash/redis";
import { sharedRedis } from "./redis";

/**
 * The gate on approving overtime. The dashboard has no login, and approving acts
 * in MISA under the approver's own name — so each batch needs the 6-digit code
 * from the approver's MISA authenticator, the same secret the sync logs in with.
 *
 * A code works once, and 5 tries in 15 minutes is the limit. Fails closed: no
 * Redis or no secret means no approving here (MISA itself still works).
 */
const TRIES = 5, WINDOW_S = 15 * 60;

/** Which 30-second step the code belongs to (the one before or after also passes),
 *  or null when it is wrong. */
export function codeStep(code: string, secret: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  try {
    const delta = authenticator.clone({ window: 1, epoch: now }).checkDelta(code, secret);
    return delta === null ? null : Math.floor(now / 30_000) + delta;
  } catch { return null; }
}

export async function checkApproverCode(code: string, redis: Pick<Redis, "incr" | "ttl" | "expire" | "set" | "del"> | null = sharedRedis()): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const secret = process.env.MISA_TOTP_SECRET;
  if (!secret || !redis) return { ok: false, status: 503, error: "Chưa cấu hình để duyệt từ đây — duyệt trong MISA" };
  try {
    // Counted BEFORE the code is looked at, so parallel guesses cannot slip past.
    const tries = await redis.incr("ot:approve:tries");
    if (tries === 1 || (await redis.ttl("ot:approve:tries")) < 0) await redis.expire("ot:approve:tries", WINDOW_S);
    if (tries > TRIES) return { ok: false, status: 429, error: "Nhập mã quá nhiều lần — thử lại sau 15 phút hoặc duyệt trong MISA" };
    const step = codeStep(code, secret);
    if (step === null) return { ok: false, status: 401, error: "Mã xác thực không đúng" };
    if ((await redis.set(`ot:approve:used:${step}`, 1, { nx: true, ex: 300 })) === null) {
      return { ok: false, status: 401, error: "Mã này đã dùng — chờ mã mới (30 giây)" };
    }
    await redis.del("ot:approve:tries");
    return { ok: true };
  } catch {
    return { ok: false, status: 503, error: "Không kiểm được mã — thử lại hoặc duyệt trong MISA" };
  }
}

const LOCK = "ot:approve:lock";
export const lockApprove = async (seconds: number) => (await sharedRedis()?.set(LOCK, 1, { nx: true, ex: seconds })) === "OK";
export const unlockApprove = async () => { await sharedRedis()?.del(LOCK).catch(() => {}); };
