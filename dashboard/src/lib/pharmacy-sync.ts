import { listProducts } from "./kiotviet";
import { receptionistFetch } from "./labcenter";
import { sharedRedis } from "./redis";
import { releaseMovedCodes } from "./pharmacy-catalog";
import { missingPharmacySupabaseEnv, sbPatch, sbSelectAll, sbUpsert } from "./supabase-rest";
import { addDays, vnDate, vnHoursMinutes } from "./time";

// ── Diag Pharmacy inventory: the morning refresh ─────────────────────────────
// Rides the assign cron like the TAT archive — do NOT give it a schedule of its own.
// Once a day, before the pharmacy opens:
//   1. KiotViet stock → pharmacy_skus (now) + pharmacy_stock_daily (today's opening
//      stock, which the 80% fill rate is measured against).
//   2. Yesterday's Labcenter prescriptions → pharmacy_rx_lines. A line written in a
//      way never seen before, with no KiotViet SKU behind its vendor_sku, gets a
//      'review' row in pharmacy_rx_map: until someone names its drug it counts as
//      NOT filled. Tables and views: supabase/pharmacy/migrations/20261207090000_pharmacy_inventory.sql,
//      in the pharmacy's OWN Supabase project; supabase-rest routes every pharmacy_* table there.

const RX_API = "https://api-bknd.labcenter.vn/api/v1/user/prescription-requests/";
const WINDOW_START_MIN = 5 * 60;      // 05:00 VN — nothing is sold before the clinics open
const WINDOW_END_MIN = 5 * 60 + 30;   // 05:30 VN, where the TAT archive's window starts
const SEAL_TTL_S = 7 * 24 * 60 * 60;
const PARALLEL = 5;

const WS = /[ \t\n\r\f\v  -​  　﻿]+/g;
const part = (s: string | null | undefined) => (s ?? "").normalize("NFC").replace(WS, " ").trim().toLowerCase();

/** How a line is written, as one key: "lipanthyl nt 145|fenofibrate|145mg". Must stay
 *  identical to `wkey` in the seed exporter, or every seeded mapping stops matching. */
export function writtenKey(name: string, ingredient: string, dosage: string): string {
  return [name, ingredient, dosage].map(part).join("|");
}

interface RxContent {
  name?: string; patent_medicine?: string; dosage?: string; unit?: string; vendor_sku?: string; quantity?: number | null;
}
interface RxDetail { id: number; status: string; vendor: string | null; created_at: string; content: RxContent[] | null }

async function labJson<T>(path: string): Promise<T> {
  const res = await receptionistFetch(RX_API + path);
  if (!res?.ok) throw new Error(`Labcenter ${res?.status ?? "chưa đăng nhập được"}: prescription-requests/${path.split("?")[0]}`);
  return ((await res.json()) as { data: T }).data;
}

/** Every SKU's on hand, written as now and as `day`'s opening stock. */
export async function syncStock(day: string): Promise<{ skus: string[] }> {
  const products = await listProducts();
  if (products.length === 0) throw new Error("KiotViet trả về 0 sản phẩm");
  const now = new Date().toISOString();
  const links = await releaseMovedCodes(products, await sbSelectAll("pharmacy_skus", "select=kiotviet_id,code,name,drug_id", "kiotviet_id"));
  await sbUpsert("pharmacy_skus", products.map((p) => ({
    kiotviet_id: p.id, code: p.code, name: p.name, unit: p.unit, category: p.category,
    active_element: p.activeElement, content: p.content, packaging: p.packaging,
    on_hand: p.onHand, cost: p.cost, base_price: p.basePrice, is_active: true, synced_at: now,
  })), "kiotviet_id"); // drug_id is ours: not in the payload, so never overwritten
  for (const l of links) await sbPatch("pharmacy_skus", `kiotviet_id=eq.${l.to}&drug_id=is.null`, { drug_id: l.drug_id });
  await sbPatch("pharmacy_skus", `kiotviet_id=not.in.(${products.map((p) => p.id).join(",")})&is_active=is.true`, { is_active: false });
  await sbUpsert("pharmacy_stock_daily", products.map((p) => ({ day, kiotviet_id: p.id, on_hand: p.onHand })), "day,kiotviet_id");
  return { skus: products.map((p) => p.code) };
}

/** One VN day of prescriptions. Idempotent: lines are keyed by request id + position. */
export async function syncPrescriptions(day: string, skuCodes: Set<string>): Promise<{ requests: number; lines: number; newNames: number }> {
  const ids: number[] = [];
  for (let page = 1; ; page++) {
    const rows = await labJson<{ id: number }[]>(
      `list?page=${page}&per_page=100&from=${addDays(day, -1)}T17:00:00.000Z&to=${day}T16:59:59.999Z`
    );
    ids.push(...rows.map((r) => r.id));
    if (rows.length < 100) break;
  }
  const details: RxDetail[] = [];
  for (let i = 0; i < ids.length; i += PARALLEL) {
    details.push(...(await Promise.all(ids.slice(i, i + PARALLEL).map((id) => labJson<RxDetail>(`${id}/detail`)))));
  }

  const lines: Record<string, unknown>[] = [];
  const review = new Map<string, Record<string, unknown>>();
  for (const d of details) {
    (d.content ?? []).forEach((c, i) => {
      const key = writtenKey(c.name ?? "", c.patent_medicine ?? "", c.dosage ?? "");
      const sku = (c.vendor_sku ?? "").trim();
      lines.push({
        rx_id: d.id, line_no: i, prescribed_at: d.created_at, rx_status: d.status ?? "", vendor: d.vendor ?? "",
        name: c.name ?? "", ingredient: c.patent_medicine ?? "", dosage: c.dosage ?? "", unit: c.unit ?? "",
        vendor_sku: sku, quantity: Number(c.quantity) || 0, written_key: key,
      });
      if (!skuCodes.has(sku)) {
        review.set(key, { written_key: key, name: (c.name ?? "").trim(), ingredient: (c.patent_medicine ?? "").trim(), dosage: (c.dosage ?? "").trim(), status: "review" });
      }
    });
  }
  // Insert-if-absent: a decided mapping is never reset to 'review'.
  await sbUpsert("pharmacy_rx_map", [...review.values()], "written_key", 500, true);
  await sbUpsert("pharmacy_rx_lines", lines, "rx_id,line_no");
  return { requests: details.length, lines: lines.length, newNames: review.size };
}

/** Will this ping's maybePharmacySync claim and run the day's sync? The engine arms
 *  at 05:00 too (2026-12-14), and the sync plus a cycle in one 60 s invocation could
 *  be killed together — a kill keeps the 7-day claim, losing the day's stock. So the
 *  cron skips its cycle on exactly that ping. One Redis read, 05:00–05:30 only. */
export async function pharmacySyncDue(now = new Date()): Promise<boolean> {
  const { hours, minutes } = vnHoursMinutes(now);
  const mins = hours * 60 + minutes;
  if (mins < WINDOW_START_MIN || mins >= WINDOW_END_MIN) return false;
  if (missingPharmacySupabaseEnv().length) return false;
  const redis = sharedRedis();
  if (!redis) return false;
  return !(await redis.exists(`pharmacy:sync:${vnDate(now)}`).catch(() => 1));
}

/** The cron's call: free outside 05:00–05:30 VN, one Redis claim a day inside it. A
 *  failure releases the claim so the next ping retries.
 *  ponytail: a whole missed window loses that day's opening stock and prescriptions;
 *  scripts/pharmacy-load.mts can backfill prescriptions for any day. */
export async function maybePharmacySync(now = new Date()): Promise<void> {
  const { hours, minutes } = vnHoursMinutes(now);
  const mins = hours * 60 + minutes;
  if (mins < WINDOW_START_MIN || mins >= WINDOW_END_MIN) return;
  if (missingPharmacySupabaseEnv().length) return;
  const redis = sharedRedis();
  if (!redis) return;
  const today = vnDate(now);
  const key = `pharmacy:sync:${today}`;
  if ((await redis.set(key, Date.now(), { nx: true, ex: SEAL_TTL_S }).catch(() => null)) !== "OK") return;
  try {
    const { skus } = await syncStock(today);
    const rx = await syncPrescriptions(addDays(today, -1), new Set(skus));
    console.log(`[pharmacy] ${today} stock=${skus.length} rx ${addDays(today, -1)}: ${rx.requests} requests, ${rx.lines} lines, ${rx.newNames} names to review`);
  } catch (e) {
    await redis.del(key).catch(() => {});
    throw e;
  }
}
