import { NextRequest, NextResponse } from "next/server";
import { missingPharmacySupabaseEnv, sbSelect, sbUpsert } from "@/lib/supabase-rest";
import { cacheFilter, cacheRows, DAV_API, DAV_PAGE, davRequestBody, fromCacheRow, parseDavItems, type DavCacheRow, type DavItem } from "@/lib/pharmacy-drugs";

// ── /api/pharmacy/dav?q= — look a product up in the DAV public registry ───────
// Free and keyless: the same request DAV's own lookup page makes. On the server
// because DAV sends no CORS headers. Only on a person's click — nothing polls or
// bulk-downloads it.
//
// Our own copy first: every row DAV has ever answered is kept in
// pharmacy_dav_products, so a drug looked up before comes back at once, found by
// ingredient or maker too. `live=1` ("Tìm thêm trên DAV") always asks DAV. The
// cache is best-effort both ways: a missing table or a failed write never stops
// the DAV answer. If DAV is down or blocks us, the page says so and links DAV's
// page; the drug can always be typed by hand.

const CACHE = "pharmacy_dav_products";
const CACHE_COLS = "reg_no,product,ingredient,strength,dosage_form,packaging,company,country,expires,expired,search_text,fetched_at";
const cacheOn = () => missingPharmacySupabaseEnv().length === 0;

async function fromCache(q: string): Promise<DavItem[]> {
  const filter = cacheFilter(q);
  if (!filter || !cacheOn()) return [];
  try {
    const rows = await sbSelect<DavCacheRow>(CACHE, `select=${CACHE_COLS}&${filter}&order=fetched_at.desc&limit=20`);
    return rows.map(fromCacheRow);
  } catch (e) {
    console.warn("[pharmacy/dav] cache read failed", e instanceof Error ? e.message : e);
    return [];
  }
}

async function remember(items: DavItem[]): Promise<void> {
  if (!cacheOn()) return;
  const rows = cacheRows(items).map((r) => ({ ...r, fetched_at: new Date().toISOString() }));
  try { await sbUpsert(CACHE, rows, "reg_no"); }
  catch (e) { console.warn("[pharmacy/dav] cache write failed", e instanceof Error ? e.message : e); }
}

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const live = req.nextUrl.searchParams.get("live") === "1";
  if (q.length < 3) return NextResponse.json({ error: "Nhập ít nhất 3 ký tự" }, { status: 400 });

  if (!live) {
    const cached = await fromCache(q);
    if (cached.length) return NextResponse.json({ items: cached, total: cached.length, source: "cache" });
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12_000);
  try {
    const res = await fetch(DAV_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(davRequestBody(q)),
      signal: ac.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const items = parseDavItems(json);
    await remember(items);
    return NextResponse.json({ items, total: Number(json?.result?.totalCount ?? 0), source: "dav" });
  } catch (e) {
    const why = e instanceof Error && e.name === "AbortError" ? "quá thời gian" : String(e instanceof Error ? e.message : e);
    return NextResponse.json({ error: `Không tra được Cục Quản lý Dược (${why})`, page: DAV_PAGE }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
