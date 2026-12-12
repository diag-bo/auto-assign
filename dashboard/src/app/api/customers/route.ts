import { NextRequest, NextResponse, after } from "next/server";
import { BASE_URL, getHeaders, type Env } from "@/lib/cartrack";
import { DELIVERY_BASE, getAdminToken, labcenterFetch, listLocationsByClientCode } from "@/lib/labcenter";
import { haversineKm } from "@/lib/distance";
import { notifyAdminGroup } from "@/lib/zalo";
import { requestUser, salesByline } from "@/lib/sales-session";
import { cleanWeekHours, summarizeWeekHours } from "@/lib/location-hours";
import { sbUpsert } from "@/lib/supabase-rest";
import { farAlert, farNotice, holdFarClient, isTooFar, plainForZalo, type FarFrom } from "@/lib/far-client";
import { isInactiveLocation, locationName } from "@/lib/location-status";

// Node modules throughout; it cannot run in Vercel's Edge runtime.
export const runtime = "nodejs";
export const preferredRegion = "sin1";
export const maxDuration = 60;
const COUNTRY_ID = 235;
const DEFAULT_CONTACT_CODE = "84";
const LABCENTER_URL = `${DELIVERY_BASE}/api/locations/update-pick-drop-location`;

// Two same-named locations closer together than this are the same place.
const DUPLICATE_BLOCK_RADIUS_M = 100;

type DuplicateMatch = {
  customer_id: string;
  customer_name: string;
  address_line_1?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
};

// Metres from an existing customer to the new coordinates, or null when the
// existing row has no usable coordinates (can't judge proximity — don't block).
function matchDistanceM(m: DuplicateMatch, lat: number, lon: number): number | null {
  const mLat = typeof m.latitude === "string" ? parseFloat(m.latitude) : m.latitude;
  const mLon = typeof m.longitude === "string" ? parseFloat(m.longitude) : m.longitude;
  if (mLat == null || mLon == null || Number.isNaN(mLat) || Number.isNaN(mLon)) return null;
  if (mLat === 0 && mLon === 0) return null;
  return haversineKm(lat, lon, mLat, mLon) * 1000;
}

// This call is what CREATES the Labcenter location (Labcenter pulls the Cartrack
// customer in and copies its name). It is the only thing that does, so a miss
// here leaves the client unbookable on the portal — hence the read-back below.
async function registerLabcenterPickDrop(
  pickUuid: string,
  name: string,
  clientCode: string,
  nearestId: string | null,
): Promise<{ ok: boolean; drop_id?: string; location_id?: number; error?: string }> {
  const token = await getAdminToken();
  if (!token) return { ok: false, error: "Labcenter login failed (check LABCENTER_EMAIL/LABCENTER_PASSWORD)" };

  if (!nearestId) return { ok: false, error: "No PSC with coordinates found" };

  // labcenterFetch, not fetch: it renews a session Labcenter has rejected (401)
  // instead of failing on the cached token.
  const res = await labcenterFetch(LABCENTER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ pick_id: pickUuid, drop_id: nearestId, estimate_pick_up: 60 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return { ok: false, drop_id: nearestId, error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
  }
  // Labcenter answers 200 to writes it discards — confirm the place now exists.
  const locations = await listLocationsByClientCode(clientCode, token);
  const made = locations.find((l) => l.name === name);
  if (!made) {
    return { ok: false, drop_id: nearestId, error: "Labcenter trả về 200 nhưng không thấy địa điểm khi đọc lại" };
  }
  return { ok: true, drop_id: nearestId, location_id: made.id };
}

// ── GET /api/customers?name=... — check duplicate by exact customer_name ─────

export async function GET(req: NextRequest) {
  const env  = (req.nextUrl.searchParams.get("env") ?? "prod") as Env;
  const name = req.nextUrl.searchParams.get("name")?.trim();

  if (!name) return NextResponse.json({ error: "Missing name" }, { status: 400 });

  try {
    const headers = getHeaders(env);
    const lower = name.toLowerCase();
    let page = 1;
    const limit = 1000;
    let match: { customer_id: string; customer_name: string } | null = null;

    while (page <= 20) {
      const res = await fetch(`${BASE_URL}/customers?page=${page}&limit=${limit}`, { headers, cache: "no-store" });
      if (!res.ok) break;
      const data = await res.json();
      const rows: { customer_id: string; customer_name: string }[] = data.data ?? [];
      if (rows.length === 0) break;

      const hit = rows.find((r) => (r.customer_name ?? "").trim().toLowerCase() === lower);
      if (hit) { match = hit; break; }

      if (rows.length < limit) break;
      page += 1;
    }

    return NextResponse.json({ duplicate: !!match, match });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// ── POST /api/customers — create new customer ────────────────────────────────

export async function POST(req: NextRequest) {
  const env = (req.nextUrl.searchParams.get("env") ?? "prod") as Env;

  try {
    const body = await req.json();
    const {
      customer_name,
      address_line_1,
      latitude,
      longitude,
      contact_number,
      force,
      check_prefix,
      client_code,
      hours,
    } = body as {
      customer_name: string;
      address_line_1?: string;
      latitude?: number;
      longitude?: number;
      contact_number?: string;
      force?: boolean;
      check_prefix?: string;
      client_code?: string;
      hours?: unknown; // optional opening hours, saved once Labcenter has the location
    };

    if (!customer_name) {
      return NextResponse.json({ error: "Missing customer_name" }, { status: 400 });
    }
    // Checked before anything is created, so a bad time never leaves a customer
    // made without the hours the rep typed.
    const cleanedHours = hours == null ? { hours: {} } : cleanWeekHours(hours);
    if ("error" in cleanedHours) return NextResponse.json({ error: cleanedHours.error }, { status: 400 });
    const hoursSummary = summarizeWeekHours(cleanedHours.hours);

    const headers = getHeaders(env);

    // Too far from every PSC → created, but held for Logistics (lib/far-client.ts).
    // Imported here, not at the top: the ward map behind it is only needed to create.
    const { nearestPsc } = await import("@/lib/master-geo");
    const nearest = latitude != null && longitude != null ? await nearestPsc(Number(latitude), Number(longitude)) : null;
    const far: FarFrom | null = nearest && isTooFar(nearest.km) ? { km: nearest.km, psc: nearest.name } : null;

    // Duplicate guard. One pass over the customer list feeds two checks:
    //
    //  • prefixMatches (maKh - quanCu - street) drives the name warning, which
    //    force=true may waive — a real second branch on the same street.
    //  • codeMatches (same client code, any district/street) drives the 100m
    //    block below. Matching on the code rather than the full prefix is
    //    deliberate: a survey of live data found 9 duplicate pairs sitting 0–58m
    //    apart that a prefix match missed, because the district or street
    //    abbreviation differed (e.g. "21555 - TDuc - 48" vs "21555 - TDuc -
    //    HBinh", 0m apart). The code is what identifies the client.
    //
    // The scan runs even when force=true; force must not waive the 100m rule,
    // or the block would be one click away from useless.
    const prefix = (check_prefix?.trim() ?? customer_name.trim()).toLowerCase();
    const code = (client_code ?? customer_name.split(" - ")[0]).trim();
    const matches: DuplicateMatch[] = [];
    const codeMatches: DuplicateMatch[] = [];
    let page = 1;
    while (page <= 20) {
      const res = await fetch(`${BASE_URL}/customers?page=${page}&limit=1000`, { headers, cache: "no-store" });
      if (!res.ok) break;
      const data = await res.json();
      const rows: DuplicateMatch[] = data.data ?? [];
      if (rows.length === 0) break;
      for (const r of rows) {
        // A far client already held is named "{inactive} …": without stripping that, a
        // second submit would walk past both checks and create it again. Only for a
        // far one — elsewhere a retired location still does not block a new one.
        const name = far ? locationName(r.customer_name ?? "", true) : (r.customer_name ?? "").trim();
        if (name.toLowerCase().startsWith(prefix)) matches.push(r);
        // Exact first-segment match — startsWith would let "2155" hit "21555".
        if (code && name.split(" - ")[0].trim() === code) codeMatches.push(r);
      }
      if (rows.length < 1000) break;
      page += 1;
    }

    // Hard block — the same client already has a location within 100m, so this
    // is the same physical place, not another branch. Unforceable. Only
    // decidable with coordinates; the form requires them before it can submit.
    if (latitude != null && longitude != null) {
      const tooClose = codeMatches
        .map((m) => ({ match: m, distance_m: matchDistanceM(m, latitude, longitude) }))
        .filter((x): x is { match: DuplicateMatch; distance_m: number } => x.distance_m != null)
        .filter((x) => x.distance_m <= DUPLICATE_BLOCK_RADIUS_M)
        .sort((a, b) => a.distance_m - b.distance_m);

      if (tooClose.length > 0) {
        const pending = !!far && tooClose.every((x) => isInactiveLocation(x.match.customer_name));
        return NextResponse.json(
          {
            ...(pending ? { pending: "Địa điểm này đã được ghi nhận và đang ngừng hoạt động / chờ Logistics Team xem xét. Không cần gửi lại, liên hệ điều phối Logistics nếu cần gấp." } : {}),
            error: `Khách hàng này đã có địa điểm cách đây dưới ${DUPLICATE_BLOCK_RADIUS_M}m — không thể tạo trùng.`,
            blocked: true,
            matches: tooClose.map((x) => ({ ...x.match, distance_m: Math.round(x.distance_m) })),
          },
          { status: 409 },
        );
      }
    }

    if (!force && matches.length > 0) {
      return NextResponse.json({ error: "Khách hàng đã tồn tại", matches }, { status: 409 });
    }

    const payload: Record<string, unknown> = {
      customer_name,
      country_id: COUNTRY_ID,
      contact_code: DEFAULT_CONTACT_CODE,
      contact_number: contact_number || "0",
    };
    if (address_line_1) payload.address_line_1 = address_line_1;
    if (latitude != null && longitude != null) {
      payload.latitude = latitude;
      payload.longitude = longitude;
    }

    const createRes = await fetch(`${BASE_URL}/customers`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });

    if (!createRes.ok) {
      const err = await createRes.json().catch(() => ({}));
      return NextResponse.json({ error: "Tạo khách hàng thất bại", details: err }, { status: createRes.status });
    }

    const created = await createRes.json();
    const customer = created.data;

    let labcenter: { ok: boolean; drop_id?: string; location_id?: number; error?: string } | null = null;
    if (customer?.customer_id && latitude != null && longitude != null) {
      try {
        labcenter = await registerLabcenterPickDrop(customer.customer_id, customer_name, code, nearest?.id ?? null);
      } catch (e) {
        labcenter = { ok: false, error: String(e) };
      }
      if (!labcenter.ok) console.error("Labcenter pick/drop for", customer.customer_id, labcenter.error);
    }

    // Hours are keyed by the Labcenter location, so they can only land once it exists.
    let hoursSaved: boolean | null = null;
    if (hoursSummary) {
      hoursSaved = false;
      if (labcenter?.ok && labcenter.location_id && code) {
        try {
          await sbUpsert("location_hours", [{
            lc_location_id: labcenter.location_id,
            client_code: code,
            hours: cleanedHours.hours,
            updated_at: new Date().toISOString(),
            updated_by: requestUser(req)?.email ?? null,
          }], "lc_location_id");
          hoursSaved = true;
        } catch (e) { console.error("New client hours:", e); }
      }
    }

    // Last, so the Labcenter location exists to be switched off. Master (and so the
    // switch) is production only.
    let held = false;
    if (far && env === "prod" && customer?.customer_id) {
      try {
        await holdFarClient(customer.customer_id, labcenter);
        held = true;
      } catch (e) { console.error("Hold far client", customer.customer_id, e); }
    }
    // Labcenter unconfirmed: it may exist and be bookable without us having its id.
    const heldEverywhere = held && !!labcenter?.ok;

    const text = (s: string) => (far ? plainForZalo(s) : s); // only the far alert is markdown
    await notifyAdminGroup(
      (far ? farAlert(far, heldEverywhere) + "\n\n" : "") +
        `🆕 Sales tạo khách hàng mới\n${text(customer_name)}\n${text(address_line_1 || "(không có địa chỉ)")}` +
        (hoursSaved ? `\n🕒 ${hoursSummary}` : "") +
        (labcenter && !labcenter.ok
          ? `\n⚠️ CHƯA tạo được trên Labcenter (${text(labcenter.error ?? "")}). Cartrack id: ${customer.customer_id}`
          : "") +
        text(salesByline(req)),
      far ? "markdown" : undefined,
    );

    if (env === "prod" && customer?.customer_id) {
      after(async () => {
        try {
          const { syncCartrackClient, syncLabcenterMetadata } = await import("@/lib/master-sync");
          const code = await syncCartrackClient(customer.customer_id);
          const { invalidateConfigCache } = await import("@/lib/config");
          await invalidateConfigCache();
          if (code) await syncLabcenterMetadata(0, 200, [code]);
        } catch (e) { console.error("New client profile sync:", e); }
      });
    }

    return NextResponse.json({ success: true, customer, labcenter, hours_saved: hoursSaved,
      ...(far ? { far: { ...far, held: heldEverywhere, notice: farNotice(far, heldEverywhere) } } : {}) });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
