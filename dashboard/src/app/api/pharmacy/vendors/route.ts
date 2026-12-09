import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbInsert, sbPatch, sbSelect } from "@/lib/supabase-rest";
import type { Vendor } from "@/lib/pharmacy-import";

// ── /api/pharmacy/vendors — the vendor list of the ERP import table ──────────
// GET: every vendor. POST {name, code?}: a new vendor, its code optional (one
// added without one is listed as a to-do on the page's vendor panel, the ONE
// place vendors are typed — user 2026-12-10). PATCH {id, code}: fill the code.
// Anyone signed in may do both (user, 2026-12-09: "anyone for now").

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const CODE = /^V\d{3,10}$/;

export async function GET() {
  try {
    return NextResponse.json({ vendors: await sbSelect<Vendor>("pharmacy_vendors", "select=id,code,name&order=code.desc.nullsfirst,name.asc") });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { name?: string; code?: string } | null;
  const name = String(b?.name ?? "").replace(/\s+/g, " ").trim();
  const code = String(b?.code ?? "").trim().toUpperCase();
  if (name.length < 3 || name.length > 200) return err("Tên nhà cung cấp 3–200 ký tự", 400);
  if (code && !CODE.test(code)) return err("Mã nhà cung cấp dạng V001210", 400);
  try {
    const same = await sbSelect<Vendor>("pharmacy_vendors", `select=id&name=ilike.${encodeURIComponent(name.replace(/[*,()]/g, ""))}`);
    if (same.length) return err("Nhà cung cấp này đã có trong danh sách", 409);
    if (code) {
      const taken = await sbSelect<Vendor>("pharmacy_vendors", `select=id,name&code=eq.${code}`);
      if (taken.length) return err(`Mã ${code} đã là của ${taken[0].name}`, 409);
    }
    await sbInsert("pharmacy_vendors", [{ name, ...(code ? { code } : {}), created_by: adminName(req) }]);
    const [made] = await sbSelect<Vendor>("pharmacy_vendors", `select=id,code,name&name=eq.${encodeURIComponent(name)}`);
    return NextResponse.json({ vendor: made });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function PATCH(req: NextRequest) {
  const b = await req.json().catch(() => null) as { id?: number; code?: string } | null;
  const id = Number(b?.id);
  const code = String(b?.code ?? "").trim().toUpperCase();
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu nhà cung cấp", 400);
  if (!CODE.test(code)) return err("Mã nhà cung cấp dạng V001210", 400);
  try {
    const taken = await sbSelect<Vendor>("pharmacy_vendors", `select=id,name&code=eq.${code}&id=neq.${id}`);
    if (taken.length) return err(`Mã ${code} đã là của ${taken[0].name}`, 409);
    const [v] = await sbPatch<Vendor>("pharmacy_vendors", `id=eq.${id}`, { code });
    if (!v) return err("Không tìm thấy nhà cung cấp", 404);
    return NextResponse.json({ vendor: { id: v.id, code: v.code, name: v.name } });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
