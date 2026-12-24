import { NextRequest, NextResponse } from "next/server";
import { DAV_API, davPageBody, davRegistryRows, OLD_REG_COLUMN, parseDavItems, RENEWAL_COLUMNS, REFRESH_PAGE } from "@/lib/pharmacy-drugs";
import { sbUpsert } from "@/lib/supabase-rest";

// ── POST /api/pharmacy/dav-registry/refresh?skip=N&at=<iso> — copy ONE DAV page ─
// The "Cập nhật DAV" button calls this in a loop, one page per call with a pause
// between calls, so DAV sees one person paging slowly rather than a burst, and no
// single call runs long. Rows are upserted by số đăng ký; `at` (the run's start,
// the same on every page) stamps them, so the copy says when it was last taken.
// Nothing is deleted: a registration DAV stops listing simply stops being refreshed.
// `list=otc` reads DAV's "Danh mục thuốc không kê đơn" instead (~11 pages, after the
// registry) and marks those rows `otc`. Before migration 20261216090000 the registry
// pages are stored without the renewal columns and the OTC pages refuse.

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const skip = Math.max(0, Number(req.nextUrl.searchParams.get("skip")) || 0);
  const list = req.nextUrl.searchParams.get("list") === "otc" ? "otc" : "all";
  const atRaw = req.nextUrl.searchParams.get("at") ?? "";
  const at = Number.isNaN(Date.parse(atRaw)) ? new Date().toISOString() : new Date(atRaw).toISOString();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 40_000);
  let json: unknown;
  try {
    const res = await fetch(DAV_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(davPageBody(skip, REFRESH_PAGE, list)),
      signal: ac.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    json = await res.json();
  } catch (e) {
    const why = e instanceof Error && e.name === "AbortError" ? "quá thời gian" : String(e instanceof Error ? e.message : e);
    return NextResponse.json({ error: `Cục Quản lý Dược không trả lời (${why})` }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const total = Number((json as any)?.result?.totalCount ?? 0);
  const items = parseDavItems(json);
  let rows: Record<string, unknown>[] = davRegistryRows(items, at, list === "otc");
  try {
    const stored = await sbUpsert("pharmacy_dav_registry", rows, "reg_no").catch((e) => {
      // Migration 20261224090000 not run: store the rest. `search` still holds the old number.
      if (!String(e).includes(OLD_REG_COLUMN)) throw e;
      rows = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== OLD_REG_COLUMN)));
      return sbUpsert("pharmacy_dav_registry", rows, "reg_no");
    });
    return NextResponse.json({ got: items.length, stored, total, next: skip + items.length });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const noColumns = RENEWAL_COLUMNS.some((c) => msg.includes(`'${c}'`)) || /column .* does not exist|schema cache/i.test(msg);
    if (noColumns && list === "all") {
      try {   // migration 20261216090000 not run yet: keep copying what the table holds
        const legacy = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !(RENEWAL_COLUMNS as readonly string[]).includes(k))));
        const stored = await sbUpsert("pharmacy_dav_registry", legacy, "reg_no");
        return NextResponse.json({ got: items.length, stored, total, next: skip + items.length, migration: false });
      } catch (e2) {
        return NextResponse.json({ error: `Không lưu được: ${e2 instanceof Error ? e2.message : String(e2)}` }, { status: 502 });
      }
    }
    if (noColumns) return NextResponse.json({ error: "Chưa chạy migration 20261216090000 — chưa lưu được danh mục không kê đơn", migration: false }, { status: 409 });
    return NextResponse.json({ error: `Không lưu được: ${msg}` }, { status: 502 });
  }
}
