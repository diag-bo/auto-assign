import { NextRequest, NextResponse } from "next/server";
import { DAV_API, davPageBody, davRegistryRows, parseDavItems, REFRESH_PAGE } from "@/lib/pharmacy-drugs";
import { sbUpsert } from "@/lib/supabase-rest";

// ── POST /api/pharmacy/dav-registry/refresh?skip=N&at=<iso> — copy ONE DAV page ─
// The "Cập nhật DAV" button calls this in a loop, one page per call with a pause
// between calls, so DAV sees one person paging slowly rather than a burst, and no
// single call runs long. Rows are upserted by số đăng ký; `at` (the run's start,
// the same on every page) stamps them, so the copy says when it was last taken.
// Nothing is deleted: a registration DAV stops listing simply stops being refreshed.

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const skip = Math.max(0, Number(req.nextUrl.searchParams.get("skip")) || 0);
  const atRaw = req.nextUrl.searchParams.get("at") ?? "";
  const at = Number.isNaN(Date.parse(atRaw)) ? new Date().toISOString() : new Date(atRaw).toISOString();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 40_000);
  let json: unknown;
  try {
    const res = await fetch(DAV_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(davPageBody(skip, REFRESH_PAGE)),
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
  try {
    const stored = await sbUpsert("pharmacy_dav_registry", davRegistryRows(items, at), "reg_no");
    return NextResponse.json({ got: items.length, stored, total, next: skip + items.length });
  } catch (e) {
    return NextResponse.json({ error: `Không lưu được: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
}
