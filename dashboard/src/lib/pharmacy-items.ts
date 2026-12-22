import { listProducts } from "./kiotviet";
import { receptionistFetch } from "./labcenter";
import { sharedRedis } from "./redis";
import { sbSelect } from "./supabase-rest";
import { emptySplit, itemsOf, kindsByCode, splitPayments, type SaleItem, type Split } from "./pharmacy-split";

// ── What each paid pharmacy order contained, for the drug / non-drug split ───
// The payment report's VID is Labcenter's reference_order_id (checked 2026-12-22), and
// only the ONE-order read lists products, so a month is one small call per order. An
// order's items are kept in Redis, one key a month, so each order is asked once: the
// first report of a month pays for it, later ones only ask for the new orders.

const ORDER = "https://api.labcenter.vn/spc-pos/api/pharmacy/orders/";
const PARALLEL = 25;
const KEEP_S = 40 * 24 * 60 * 60;
const DEADLINE_MS = 18_000; // the 16:00 push has 30 s in all, and must go out split or not

type Payment = { orderCode: string; total: number };

async function fetchItems(orderCode: string): Promise<SaleItem[]> {
  const res = await receptionistFetch(ORDER + encodeURIComponent(orderCode), { signal: AbortSignal.timeout(8_000) });
  if (res?.status === 404) return []; // no such order: nothing says "drug", and asking again won't
  if (!res?.ok) throw new Error(`Labcenter ${res?.status ?? "login failed"}: pharmacy order`);
  return itemsOf(await res.json());
}

async function itemsByOrder(codes: string[], month: string): Promise<Map<string, SaleItem[]>> {
  const redis = sharedRedis();
  const key = `pharmacy:order-items:${month}`;
  const cached = (await redis?.get<Record<string, SaleItem[]>>(key).catch(() => null)) ?? {};
  const known = new Map(Object.entries(cached));
  const missing = [...new Set(codes)].filter((c) => c && !known.has(c));
  for (let i = 0; i < missing.length; i += PARALLEL) {
    const batch = missing.slice(i, i + PARALLEL);
    const got = await Promise.allSettled(batch.map((c) => fetchItems(c).catch(() => fetchItems(c))));
    got.forEach((g, k) => { if (g.status === "fulfilled") known.set(batch[k], g.value); });
    if (got.every((g) => g.status === "rejected")) break; // Labcenter is down: don't ask for the rest
  }
  const unread = missing.filter((c) => !known.has(c)).length;
  if (missing.length > unread) await redis?.set(key, Object.fromEntries(known), { ex: KEEP_S }).catch(() => null);
  // An order that did not answer may well be drugs: no split rather than a wrong one.
  if (unread) throw new Error(`${unread}/${missing.length} pharmacy orders unreadable`);
  return known;
}

async function load(day: Payment[], month: Payment[], monthKey: string): Promise<{ day: Split; month: Split }> {
  if (month.length === 0) return { day: emptySplit(), month: emptySplit() };
  const [items, products, retired, batches] = await Promise.all([
    itemsByOrder(month.map((p) => p.orderCode), monthKey),
    listProducts(),
    // Products taken off sale are gone from KiotViet's list but were sold this month.
    sbSelect<{ code: string; category: string }>("pharmacy_skus", "select=code,category&is_active=is.false").catch((e: unknown) => {
      console.warn("[pharmacy-items] retired products unreadable", e);
      return [];
    }),
    sbSelect<{ rows: unknown }>("pharmacy_import_batches", "select=rows&order=created_at.asc").catch((e: unknown) => {
      console.warn("[pharmacy-items] import batches unreadable", e);
      return [];
    }),
  ]);
  const kinds = kindsByCode([...retired.map((r) => ({ ...r, regNo: "" })), ...products], batches);
  return { day: splitPayments(day, items, kinds), month: splitPayments(month, items, kinds) };
}

/** Drug / non-drug for a day and its month to date (`day` is part of `month`). null when
 *  it cannot be told: the revenue itself is still right and must still be sent. */
export async function revenueSplit(day: Payment[], month: Payment[], monthKey: string): Promise<{ day: Split; month: Split } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), DEADLINE_MS); });
  try {
    return await Promise.race([load(day, month, monthKey), late]);
  } catch (e) {
    console.error("[pharmacy-items] no split", e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
