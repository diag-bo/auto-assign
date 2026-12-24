import { NextRequest, NextResponse } from "next/server";
import { DAV_API, DAV_PAGE, davOldNumberBody, davRequestBody, looksLikeRegNo, parseDavItems } from "@/lib/pharmacy-drugs";

// ── /api/pharmacy/dav?q= — look a product up in the DAV public registry ───────
// Free and keyless: the same request DAV's own lookup page makes. On the server
// because DAV sends no CORS headers. Only on a person's click — nothing caches,
// polls or bulk-downloads it. If DAV is down or blocks us, the page says so and
// links DAV's page; the drug can always be typed by hand.

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 3) return NextResponse.json({ error: "Nhập ít nhất 3 ký tự" }, { status: 400 });
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  const ask = async (body: unknown) => {
    const res = await fetch(DAV_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: ac.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  try {
    let json = await ask(davRequestBody(q));
    // A renewed licence is listed under its new number only: try the box's old one.
    if (looksLikeRegNo(q) && !json?.result?.items?.length) json = await ask(davOldNumberBody(q));
    return NextResponse.json({ items: parseDavItems(json), total: Number(json?.result?.totalCount ?? 0) });
  } catch (e) {
    const why = e instanceof Error && e.name === "AbortError" ? "quá thời gian" : String(e instanceof Error ? e.message : e);
    return NextResponse.json({ error: `Không tra được Cục Quản lý Dược (${why})`, page: DAV_PAGE }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
