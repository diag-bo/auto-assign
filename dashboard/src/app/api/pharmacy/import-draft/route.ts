import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbPatch, sbSelect } from "@/lib/supabase-rest";
import { cleanDraft, MAX_BYTES, MAX_ROWS, type StoredDraft } from "@/lib/pharmacy-import-draft";

// ── /api/pharmacy/import-draft — the ONE shared "Thuốc mới" table ────────────
// GET: the table as saved. PUT {rows, groups, revision}: saved only if nobody
// saved since `revision` (one conditional PATCH, no read first); otherwise 409
// with the current copy for the browser to merge (lib/pharmacy-import-draft.ts).
// No polling anywhere: the page reads on open and when its window comes back.
// Before migration 20261214090000 is run the table does not exist; GET then
// answers {missing: true} and the page keeps the old per-browser draft.

const TABLE = "pharmacy_import_draft";
const COLS = "select=rows,groups,revision,updated_at,updated_by";
const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const needsMigration = (e: unknown) => /PGRST205|42P01/.test(String(e)) && /HTTP 4\d\d/.test(String(e));

async function current(): Promise<StoredDraft | null> {
  const [d] = await sbSelect<StoredDraft>(TABLE, `${COLS}&id=eq.1`);
  return d ? { ...d, ...cleanDraft(d) } : null;
}

export async function GET() {
  try {
    const d = await current();
    return NextResponse.json(d ?? { rows: [], groups: [], revision: 0, updated_at: null, updated_by: "" });
  } catch (e) {
    if (needsMigration(e)) return NextResponse.json({ missing: true });
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}

export async function PUT(req: NextRequest) {
  const text = await req.text();
  if (text.length > MAX_BYTES) return err("Bảng quá lớn", 413);
  let body: { rows?: unknown; groups?: unknown; revision?: unknown };
  try { body = JSON.parse(text); } catch { return err("Sai dữ liệu", 400); }
  const revision = Number(body.revision);
  if (!Number.isSafeInteger(revision) || revision < 0) return err("Thiếu revision", 400);
  const draft = cleanDraft(body);
  if (draft.rows.length > MAX_ROWS) return err(`Tối đa ${MAX_ROWS} dòng`, 413);
  try {
    const [saved] = await sbPatch<StoredDraft>(TABLE, `id=eq.1&revision=eq.${revision}`, {
      rows: draft.rows, groups: draft.groups, revision: revision + 1,
      updated_at: new Date().toISOString(), updated_by: adminName(req),
    });
    if (saved) return NextResponse.json({ revision: saved.revision, updated_at: saved.updated_at, updated_by: saved.updated_by });
    const now = await current();   // someone saved first: hand their copy back to merge
    return now ? NextResponse.json({ conflict: true, draft: now }, { status: 409 }) : err("Chưa có bảng chung (chạy migration)", 409);
  } catch (e) {
    if (needsMigration(e)) return NextResponse.json({ missing: true }, { status: 409 });
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}
