import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbPatch, sbSelect } from "@/lib/supabase-rest";
import { isSharedKey } from "@/lib/pharmacy-shared";

// ── /api/pharmacy/shared?key= — /pharmacy state shared by everyone ───────────
// One value per key (lib/pharmacy-shared.ts: the Đặt hàng draft, the DAV copy's
// resume point). GET: the value. PUT {value, revision}: saved only if nobody saved
// since `revision` (one conditional PATCH), else 409 with the current copy for the
// browser to merge (lib/use-shared-state.ts). No polling anywhere. Before migration
// 20261214100000 is run GET answers {missing: true} and the page keeps its old
// per-browser copy.

const TABLE = "pharmacy_shared_state";
const MAX_BYTES = 200_000;
interface Stored { value: unknown; revision: number; updated_at: string | null; updated_by: string }
const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const needsMigration = (e: unknown) => /PGRST205|42P01/.test(String(e)) && /HTTP 4\d\d/.test(String(e));
const keyOf = (req: NextRequest) => req.nextUrl.searchParams.get("key") ?? "";

async function current(key: string): Promise<Stored | null> {
  const [d] = await sbSelect<Stored>(TABLE, `select=value,revision,updated_at,updated_by&key=eq.${encodeURIComponent(key)}`);
  return d ?? null;
}

export async function GET(req: NextRequest) {
  const key = keyOf(req);
  if (!isSharedKey(key)) return err("Sai key", 400);
  try {
    return NextResponse.json((await current(key)) ?? { missing: true });   // no seed row = migration not run
  } catch (e) {
    if (needsMigration(e)) return NextResponse.json({ missing: true });
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}

export async function PUT(req: NextRequest) {
  const key = keyOf(req);
  if (!isSharedKey(key)) return err("Sai key", 400);
  const text = await req.text();
  if (text.length > MAX_BYTES) return err("Quá lớn", 413);
  let body: { value?: unknown; revision?: unknown };
  try { body = JSON.parse(text); } catch { return err("Sai dữ liệu", 400); }
  const revision = Number(body.revision);
  if (!Number.isSafeInteger(revision) || revision < 0) return err("Thiếu revision", 400);
  try {
    const [saved] = await sbPatch<Stored>(TABLE, `key=eq.${encodeURIComponent(key)}&revision=eq.${revision}`, {
      value: body.value ?? null, revision: revision + 1, updated_at: new Date().toISOString(), updated_by: adminName(req),
    });
    if (saved) return NextResponse.json({ revision: saved.revision, updated_at: saved.updated_at, updated_by: saved.updated_by });
    const now = await current(key);   // someone saved first: hand their copy back to merge
    return now ? NextResponse.json({ conflict: true, current: now }, { status: 409 }) : err("Chưa có bản chung (chạy migration)", 409);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e), needsMigration(e) ? 409 : 502);
  }
}
