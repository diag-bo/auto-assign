/**
 * Labcenter outsource delivery requests that FAILED → one Zalo message per new failure.
 *
 * Labcenter's own dispatcher screen lists them under "Thống kê" with
 * status[] = failed / create_platform_failed and type = outsource (the 3PL legs
 * Labcenter books on Grab / Ahamove itself). Nobody watches that screen, so a
 * failed booking sat there until a PSC called.
 *
 * Cost: rides the assign cron ping (no new schedule). At most one Labcenter list
 * call per CHECK_EVERY_MS across ALL instances (a Redis NX gate), one Redis
 * command per NEW failure (SET NX = "posted once"), nothing when the list is
 * empty. The Labcenter login is the service account (LABCENTER_EMAIL, role
 * delivery-admin) that already renews itself — never a pasted browser token.
 */
import { DELIVERY_BASE, getAdminToken, labcenterFetch } from "./labcenter";
import { getRedis } from "./tat-archive";
import { vnTimestamp } from "./time";
import { sendZaloMessage, ZALO_TEXT_LIMIT } from "./zalo";

export const FAILED_STATUSES = ["failed", "create_platform_failed"] as const;
export const CHECK_EVERY_MS = 10 * 60_000;
/** created_at window looked at each check. A failure is posted once, so this only
 *  bounds how far back a first run (or a long outage) reaches. */
export const LOOKBACK_MS = 24 * 60 * 60_000;
const SEEN_TTL_S = 3 * 24 * 60 * 60; // > LOOKBACK, so a row never re-posts while still in the window
const PER_PAGE = 50;
const MAX_PAGES = 5;

export interface FailedRequest {
  id: string;
  code: string;
  status: string;
  created_at: string | null;
  from: string;
  to: string;
  platform: string | null;
  reason: string | null;
}

const str = (v: unknown): string | null => {
  if (v == null) return null;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number") return String(v);
  return null;
};

/** A place may arrive as a name string or as an object ({name, code}). */
const place = (row: Record<string, unknown>, side: "from" | "to"): string => {
  const name = str(row[`${side}_name`]);
  const code = str(row[`${side}_code`]);
  const obj = row[side] ?? row[`${side}_location`];
  const objName = obj && typeof obj === "object" ? str((obj as Record<string, unknown>).name) : null;
  const objCode = obj && typeof obj === "object" ? str((obj as Record<string, unknown>).code) : null;
  const n = name ?? objName ?? "";
  const c = code ?? objCode;
  return c && !n.includes(c) ? `${c} ${n}`.trim() : n || "—";
};

/** The first non-empty field that reads like an error, whatever Labcenter calls it. */
const reasonOf = (row: Record<string, unknown>): string | null => {
  for (const k of ["fail_reason", "failed_reason", "failure_reason", "error_message", "error", "reason", "message", "platform_message", "note"]) {
    const v = row[k];
    const s = str(v) ?? (v && typeof v === "object" ? str((v as Record<string, unknown>).message) : null);
    if (s) return s;
  }
  return null;
};

/** Rows out of a list body, tolerant of {data:[…]}, {data:{data:[…]}} and a bare array. */
export function rowsOf(body: unknown): Record<string, unknown>[] {
  const b = body as { data?: unknown; items?: unknown } | unknown[] | null;
  if (Array.isArray(b)) return b as Record<string, unknown>[];
  const d = b?.data;
  if (Array.isArray(d)) return d as Record<string, unknown>[];
  const inner = (d as { data?: unknown } | undefined)?.data;
  if (Array.isArray(inner)) return inner as Record<string, unknown>[];
  if (Array.isArray(b?.items)) return b.items as Record<string, unknown>[];
  return [];
}

export function parseFailed(row: Record<string, unknown>): FailedRequest | null {
  const id = str(row.id) ?? str(row.code);
  if (!id) return null;
  const status = str(row.status) ?? "";
  if (!(FAILED_STATUSES as readonly string[]).includes(status)) return null;
  return {
    id,
    code: str(row.code) ?? id,
    status,
    created_at: str(row.created_at),
    from: place(row, "from"),
    to: place(row, "to"),
    platform: str(row.delivery_integration_code) ?? str(row.platform) ?? str(row.partner),
    reason: reasonOf(row),
  };
}

/** Labcenter sends ISO with an offset; a bare timestamp is read as VN time. */
export function clock(ts: string | null): string {
  if (!ts) return "—";
  const iso = ts.replace(" ", "T");
  const ms = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : iso + "+07:00");
  if (!Number.isFinite(ms)) return ts;
  const t = vnTimestamp(new Date(ms));
  return `${t.slice(11, 16)} ${t.slice(8, 10)}/${t.slice(5, 7)}`;
}

const STATUS_VI: Record<string, string> = {
  failed: "Giao thất bại",
  create_platform_failed: "Không tạo được đơn trên nền tảng",
};

export function formatAlert(rows: FailedRequest[]): string {
  const head = `⚠️ Labcenter: ${rows.length} yêu cầu giao ngoài (outsource) bị lỗi`;
  const lines: string[] = [head];
  let shown = 0;
  for (const r of rows) {
    const block = [
      ``,
      `• ${r.code} · ${clock(r.created_at)} · ${STATUS_VI[r.status] ?? r.status}${r.platform ? ` (${r.platform})` : ""}`,
      `  ${r.from} → ${r.to}`,
      ...(r.reason ? [`  Lý do: ${r.reason.slice(0, 200)}`] : []),
    ].join("\n");
    const rest = rows.length - shown - 1;
    const tail = rest > 0 ? `\n\n… và ${rest} yêu cầu khác — xem Labcenter → Thống kê` : "";
    if ((lines.join("\n") + block + tail).length > ZALO_TEXT_LIMIT - 20) {
      lines.push(`\n… và ${rows.length - shown} yêu cầu khác — xem Labcenter → Thống kê`);
      return lines.join("\n");
    }
    lines.push(block);
    shown++;
  }
  return lines.join("\n");
}

/** Labcenter's from/to filters take UTC with an explicit "+00:00". */
const lcTime = (ms: number) => new Date(ms).toISOString().slice(0, 19) + "+00:00";

/** Every failed outsource request created in [now − LOOKBACK, now + 1h]. null = Labcenter unreachable. */
export async function listFailedOutsource(now = Date.now()): Promise<{ rows: FailedRequest[]; sample: Record<string, unknown> | null } | null> {
  const token = await getAdminToken();
  if (!token) return null;
  const rows: FailedRequest[] = [];
  let sample: Record<string, unknown> | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const p = new URLSearchParams();
    for (const s of FAILED_STATUSES) p.append("status[]", s);
    p.set("type", "outsource");
    p.set("from_created_at", lcTime(now - LOOKBACK_MS));
    p.set("to_created_at", lcTime(now + 60 * 60_000));
    p.set("page", String(page));
    p.set("perPage", String(PER_PAGE));
    const res = await labcenterFetch(`${DELIVERY_BASE}/api/delivery-requests/statistic?${p}`, {
      headers: { Authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) { console.error(`[labcenter-failed] statistic ${res.status}`); return null; }
    const raw = rowsOf(await res.json().catch(() => null));
    sample ??= raw[0] ?? null;
    for (const r of raw) { const f = parseFailed(r); if (f) rows.push(f); }
    if (raw.length < PER_PAGE) break;
  }
  return { rows, sample };
}

/** Where the alert goes: LABCENTER_FAIL_ZALO_CHAT_ID if set, else the admin group. Same admin bot either way. */
function target(): { bot: string; chat: string } | null {
  const bot = process.env.ZALO_ADMIN_BOT_TOKEN;
  const chat = process.env.LABCENTER_FAIL_ZALO_CHAT_ID?.trim() || process.env.ZALO_ADMIN_CHAT_ID;
  return bot && chat ? { bot, chat } : null;
}

const SEEN = (id: string) => `lcfail:seen:${id}`;
/** Ids this instance already knows were posted: skips their Redis call on later checks. */
const knownPosted = new Set<string>();
let lastRun = 0;

/** Called from the assign cron ping. Never throws. */
export async function maybeAlertFailedDeliveries(now = Date.now()): Promise<void> {
  if (now - lastRun < CHECK_EVERY_MS) return;
  lastRun = now;
  try {
    const to = target();
    const redis = getRedis();
    if (!to || !redis) return; // no channel or no dedupe store → don't poll at all
    // One Labcenter read per window across every instance and account.
    if (await redis.set("lcfail:gate", "1", { nx: true, px: CHECK_EVERY_MS - 30_000 }) !== "OK") return;

    const list = await listFailedOutsource(now);
    if (!list) return;
    const fresh: FailedRequest[] = [];
    for (const r of list.rows) {
      if (knownPosted.has(r.id)) continue;
      // Claim it BEFORE posting: a lost Zalo message is better than the same
      // failure posted by two instances, and the claim is what "once" means.
      const won = await redis.set(SEEN(r.id), "1", { nx: true, ex: SEEN_TTL_S });
      knownPosted.add(r.id);
      if (won === "OK") fresh.push(r);
    }
    if (!fresh.length) return;
    fresh.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const ok = await sendZaloMessage(to.bot, to.chat, formatAlert(fresh));
    console.log(`[labcenter-failed] ${fresh.length} new → Zalo ${ok ? "sent" : "FAILED"}: ${fresh.map((r) => r.code).join(", ")}`);
  } catch (e) {
    console.error("[labcenter-failed]", e);
  }
}
