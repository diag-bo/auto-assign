import { NextRequest, NextResponse } from "next/server";
import { isValidDriverId, loadConfig, loadDrivers } from "@/lib/config";
import { mappingsForDate } from "@/lib/day-config";
import { pscCode } from "@/lib/driver-duty";
import { loadLeaveEntries } from "@/lib/leave-config";
import { loadPersonShifts } from "@/lib/leave-shift";
import { pscDriverIds, pscRoster } from "@/lib/psc-roster";
import { pscDriversTags } from "@/lib/psc-cache";
import { PSC_ROUTES } from "@/lib/psc-routes-data";
import { addDays, vnDate, vnMinutesSinceMidnight } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

/**
 * GET ?code=<PSC customer id>[&day=tomorrow] — "Giao Nhận Mẫu" on /qr (lib/psc-roster.ts).
 * Tomorrow reads that date's rules (`mappingsForDate`, Sunday roster included) and is
 * judged as a whole day, with no clock.
 *
 * The page asks for today when it opens (tomorrow on a tap), never on a timer. Everything
 * comes from reads the server already caches: today's config (in memory / the Redis L2
 * copy the engine uses), leave (same) and the driver roster (Supabase, 5 min per
 * instance), plus one read of that day's shifts for the drivers the rules name
 * (Lịch ca, Supabase). No Cartrack call.
 *
 * A good answer is kept at Vercel's CDN for CDN_KEEP_S (2 h; user, 2026-12-20: leave rarely
 * changes, "make it longer" than the 30 min first offered), so every PC of a branch shares one call.
 * The clock is NOT in that answer's meaning: the page re-reads who is on shift / off
 * right now on its own clock (psc-roster-clock.ts), so a cached copy never shows a
 * stale dot. A leave, shift or route change drops the copy at once (lib/psc-cache), so the 2 h
 * is only the backstop. The page puts the day in the URL (`&d=`), so a new day is a new cache entry.
 */
const CDN_KEEP_S = 2 * 60 * 60;
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const route = PSC_ROUTES.find((r) => r.pickup === code);
  const psc = pscCode(route?.psc_pickup);
  if (!route || !psc) return NextResponse.json({ error: "Không có PSC này" }, { status: 404 });

  const tomorrow = req.nextUrl.searchParams.get("day") === "tomorrow";
  const date = tomorrow ? addDays(vnDate(), 1) : vnDate();
  try {
    const [config, leave, drivers] = await Promise.all([
      tomorrow ? Promise.resolve(null) : loadConfig({ requireCurrentDay: true }).catch(() => null),
      // "revalidate": this answer is kept for hours, so never build it on this
      // instance's own copy, which may be 5 minutes behind the change that dropped it.
      loadLeaveEntries("revalidate").catch(() => null),
      loadDrivers().catch(() => []),
    ]);
    const rules = config?.mappings ?? (await mappingsForDate(date).catch(() => null));
    if (!rules) return NextResponse.json({ error: "Chưa đọc được config, thử lại sau." }, { status: 503 });
    // Empty is a failed read, never "nobody is off" (leave-config): do not keep it 2 h.
    if (!leave?.length) return NextResponse.json({ error: "Chưa đọc được lịch nghỉ, thử lại sau." }, { status: 503 });

    const ids = pscDriverIds(rules, code, isValidDriverId);
    const shifts = await loadPersonShifts(ids, date, drivers);
    if (!shifts) return NextResponse.json({ error: "Chưa đọc được Lịch ca, thử lại sau." }, { status: 503 });

    const people = pscRoster({
      rules, leave, shifts,
      names: new Map(drivers.map((d) => [d.driver_id, d.name])),
      pscId: code,
      date, nowMin: vnMinutesSinceMidnight(),
      validId: isValidDriverId,
      wholeDay: tomorrow,
    });
    return NextResponse.json({ date, psc, people, at: Date.now() }, {
      headers: {
        // Vercel's cache only; the browser keeps nothing (the page has its own 5-min floor).
        "Vercel-CDN-Cache-Control": `max-age=${CDN_KEEP_S}`,
        // Everyone the rules name, listed or not: a new shift can bring a missing driver back.
        "Vercel-Cache-Tag": pscDriversTags(ids).join(","),
        "Cache-Control": "public, max-age=0, must-revalidate",
      },
    });
  } catch (e) {
    console.error("[psc-drivers]", e);
    return NextResponse.json({ error: "Không tải được danh sách." }, { status: 500 });
  }
}
