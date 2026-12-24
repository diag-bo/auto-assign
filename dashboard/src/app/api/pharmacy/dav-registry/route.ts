import { NextRequest, NextResponse } from "next/server";
import { registryFilter, type DavItem } from "@/lib/pharmacy-drugs";
import { sbSelect } from "@/lib/supabase-rest";

// ── /api/pharmacy/dav-registry?q= — search OUR copy of the DAV registry ──────
// The add form's "Tên thuốc" dropdown. Reads pharmacy_dav_registry only: DAV
// itself is never called here. Without q, says how big and how fresh the copy is.

interface Row {
  reg_no: string; product: string; ingredient: string; strength: string; dosage_form: string; active: string;
  packaging: string; company: string; country: string; expires: string | null; expired: boolean;
  old_reg_no?: string; continued?: boolean; renewal_no?: string; renewal_received?: string | null; withdrawn?: boolean; otc?: boolean | null;
}

const BASE = "reg_no,product,ingredient,strength,active,dosage_form,packaging,company,country,expires,expired";
/** Added by migration 20261216090000; read without them until it is run. */
const RENEWAL = ",continued,renewal_no,renewal_received,withdrawn,otc";
/** Added by migration 20261224090000. */
const OLD = ",old_reg_no";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 80);
  try {
    if (!q.trim()) {
      const [last] = await sbSelect<{ refreshed_at: string }>("pharmacy_dav_registry", "select=refreshed_at&order=refreshed_at.desc&limit=1");
      return NextResponse.json({ refreshed_at: last?.refreshed_at ?? null });
    }
    const filter = registryFilter(q);
    if (!filter) return NextResponse.json({ items: [] });
    const read = (cols: string) => sbSelect<Row>("pharmacy_dav_registry", `select=${cols}&${filter}&order=expired.asc,product.asc&limit=20`);
    const rows = await read(BASE + RENEWAL + OLD).catch(() => read(BASE + RENEWAL)).catch(() => read(BASE));
    const items: DavItem[] = rows.map((r) => ({
      ...r, maker: [r.company, r.country].filter(Boolean).join(", "), expires: r.expires,
    }));
    return NextResponse.json({ items });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
