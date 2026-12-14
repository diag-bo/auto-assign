import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbInsert, sbSelect } from "@/lib/supabase-rest";
import { batchName, erpCsv, isBlank, normalizeRow, rowProblems, type ImportRow, type Vendor } from "@/lib/pharmacy-import";

// ── /api/pharmacy/imports — submissions of the ERP import table ──────────────
// POST {rows}: called once every row is in KiotViet. The FILE is built here from
// the rows and the vendor list as stored, so what is kept is what was sent; it is
// saved, then returned for the browser to download. GET: the past submissions;
// GET ?id=: one of them again — its file and the rows it held (shown on the page
// when a past batch is opened, user 2026-12-14; read on that click only).

const err = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  try {
    if (Number.isSafeInteger(id) && id > 0) {
      const [b] = await sbSelect<{ name: string; csv: string; rows: unknown }>("pharmacy_import_batches", `select=name,csv,rows&id=eq.${id}`);
      return b ? NextResponse.json(b) : err("Không tìm thấy", 404);
    }
    const batches = await sbSelect("pharmacy_import_batches", "select=id,name,row_count,created_by,created_at&order=created_at.desc&limit=50");
    return NextResponse.json({ batches });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { rows?: ImportRow[] } | null;
  const rows = (Array.isArray(b?.rows) ? b.rows : []).filter((r) => r && typeof r === "object").map((r) => normalizeRow(r)).filter((r) => !isBlank(r)).slice(0, 200);
  if (!rows.length) return err("Không có dòng nào", 400);
  try {
    const vendors = await sbSelect<Vendor>("pharmacy_vendors", "select=id,code,name");
    const bad = rows.map((r, i) => ({ i, p: rowProblems(r, vendors) })).filter((x) => x.p.length);
    if (bad.length) return err(`Dòng ${bad[0].i + 1} thiếu: ${bad[0].p.join(", ")}`, 400);
    const base = batchName(new Date());
    const same = await sbSelect<{ id: number }>("pharmacy_import_batches", `select=id&name=like.${encodeURIComponent(base)}*`);
    const name = same.length ? `${base} (${same.length + 1})` : base;
    const csv = erpCsv(rows, vendors);
    await sbInsert("pharmacy_import_batches", [{ name, row_count: rows.length, rows, csv, created_by: adminName(req) }]);
    return NextResponse.json({ name, csv });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
