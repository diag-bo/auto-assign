import { NextRequest, NextResponse } from "next/server";
import { DAV_API, DAV_PAGE, davRequestBody, parseDavItems } from "@/lib/pharmacy-drugs";

// ── /api/pharmacy/dav?q= — look a product up in the DAV public registry ───────
// Free and keyless: the same request DAV's own lookup page makes. On the server
// because DAV sends no CORS headers. Only on a person's click — nothing caches,
// polls or bulk-downloads it. If DAV is down or blocks us, the page says so and
// links DAV's page; the drug can always be typed by hand.

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 3) return NextResponse.json({ error: "Nhập ít nhất 3 ký tự" }, { status: 400 });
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
    return NextResponse.json({ items: parseDavItems(json), total: Number(json?.result?.totalCount ?? 0) });
  } catch (e) {
    const why = e instanceof Error && e.name === "AbortError" ? "quá thời gian" : String(e instanceof Error ? e.message : e);
    return NextResponse.json({ error: `Không tra được Cục Quản lý Dược (${why})`, page: DAV_PAGE }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
