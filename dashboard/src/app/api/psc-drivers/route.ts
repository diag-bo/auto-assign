import { NextRequest, NextResponse } from "next/server";
import { isValidDriverId, loadConfig, loadDrivers } from "@/lib/config";
import { mappingsForDate } from "@/lib/day-config";
import { loadClientPsc, pscCode, rulePsc } from "@/lib/driver-duty";
import { loadLeaveEntries } from "@/lib/leave-config";
import { pscRoster } from "@/lib/psc-roster";
import { PSC_ROUTES } from "@/lib/psc-routes-data";
import { addDays, vnDate, vnMinutesSinceMidnight } from "@/lib/time";

export const runtime = "nodejs";
export const preferredRegion = "sin1";

/**
 * GET ?code=<PSC customer id>[&day=tomorrow] — "Giao Nhận Mẫu" on /qr (lib/psc-roster.ts).
 * Tomorrow reads that date's rules (`mappingsForDate`, Sunday roster included) and is
 * judged as a whole day, with no clock.
 *
 * Asked only when the branch OPENS the block, never on a timer. Everything comes from
 * reads the server already caches: today's config (in memory / the Redis L2 copy the
 * engine uses), leave (same), the driver roster (Supabase, 5 min per instance) and the
 * client → PSC map (Supabase, once per instance per day). No Cartrack call.
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const route = PSC_ROUTES.find((r) => r.pickup === code);
  const psc = pscCode(route?.psc_pickup);
  if (!route || !psc) return NextResponse.json({ error: "Không có PSC này" }, { status: 404 });

  const tomorrow = req.nextUrl.searchParams.get("day") === "tomorrow";
  const date = tomorrow ? addDays(vnDate(), 1) : vnDate();
  try {
    const [config, leave, drivers, clientPsc] = await Promise.all([
      tomorrow ? Promise.resolve(null) : loadConfig({ requireCurrentDay: true }).catch(() => null),
      loadLeaveEntries().catch(() => null),
      loadDrivers().catch(() => []),
      loadClientPsc(),
    ]);
    const rules = config?.mappings ?? (await mappingsForDate(date).catch(() => null));
    if (!rules) return NextResponse.json({ error: "Chưa đọc được config, thử lại sau." }, { status: 503 });
    if (!leave) return NextResponse.json({ error: "Chưa đọc được lịch nghỉ, thử lại sau." }, { status: 503 });

    const people = pscRoster({
      rules, leave,
      names: new Map(drivers.map((d) => [d.driver_id, d.name])),
      pscId: code, pscCode: psc,
      pscOf: (m) => rulePsc(m, clientPsc),
      date, nowMin: vnMinutesSinceMidnight(),
      validId: isValidDriverId,
      wholeDay: tomorrow,
    });
    return NextResponse.json({ date, psc, people });
  } catch (e) {
    console.error("[psc-drivers]", e);
    return NextResponse.json({ error: "Không tải được danh sách." }, { status: 500 });
  }
}
