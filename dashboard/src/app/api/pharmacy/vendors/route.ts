import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { sbDelete, sbInsert, sbPatch, sbSelect } from "@/lib/supabase-rest";
import type { Vendor } from "@/lib/pharmacy-import";
import { cleanEmails } from "@/lib/pharmacy-vendor-message";

// ── /api/pharmacy/vendors — the vendor list of the ERP import table ──────────
// GET: every vendor. POST {name, code?}: a new vendor, its code optional (one
// added without one is listed as a to-do on the page's vendor panel, the ONE
// place vendors are typed — user 2026-12-10). PATCH {id, code?, zalo_group?, email?}: the
// code (fill or correct), the Zalo group and the email, from the "Nhà cung cấp" tab
// or the Zalo / Email box of Thuốc mới (email: migration 20261222090000).
// DELETE ?id=: remove a vendor (a test or a typo; user 2026-12-10, from the
// "Nhà cung cấp" tab), never one a saved batch used or one holding documents.
// Anyone signed in may do both (user, 2026-12-09: "anyone for now").

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const CODE = /^V\d{3,10}$/;
const shape = (v: Vendor): Vendor => ({ id: v.id, code: v.code, name: v.name, zalo_group: v.zalo_group ?? "", email: v.email ?? "" });

export async function GET() {
  try {
    // select=* so zalo_group and email come along once their migrations are run, and nothing breaks before
    const rows = await sbSelect<Vendor>("pharmacy_vendors", "select=*&order=code.desc.nullsfirst,name.asc");
    return NextResponse.json({ vendors: rows.map(shape) });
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
  const b = await req.json().catch(() => null) as { id?: number; code?: string; zalo_group?: string; email?: string } | null;
  const id = Number(b?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu nhà cung cấp", 400);
  const patch: Record<string, string> = {};
  if (b?.code !== undefined) {
    const code = String(b.code).trim().toUpperCase();
    if (!CODE.test(code)) return err("Mã nhà cung cấp dạng V001210", 400);
    patch.code = code;
  }
  if (b?.zalo_group !== undefined) {
    const z = String(b.zalo_group).replace(/\s+/g, " ").trim();
    if (z.length > 300) return err("Nhóm Zalo tối đa 300 ký tự", 400);
    patch.zalo_group = z;
  }
  if (b?.email !== undefined) {
    const m = cleanEmails(String(b.email));
    if (m === null || m.length > 300) return err("Email chưa đúng", 400);
    patch.email = m;
  }
  if (!Object.keys(patch).length) return err("Không có gì để lưu", 400);
  try {
    if (patch.code) {
      const taken = await sbSelect<Vendor>("pharmacy_vendors", `select=id,name&code=eq.${patch.code}&id=neq.${id}`);
      if (taken.length) return err(`Mã ${patch.code} đã là của ${taken[0].name}`, 409);
    }
    const [v] = await sbPatch<Vendor>("pharmacy_vendors", `id=eq.${id}`, patch);
    if (!v) return err("Không tìm thấy nhà cung cấp", 404);
    return NextResponse.json({ vendor: shape(v) });
  } catch (e) {
    if (patch.email !== undefined && /PGRST204|42703/.test(String(e))) return err("Cột email chưa có: chạy migration 20261222090000_pharmacy_vendor_email.sql trong Supabase nhà thuốc", 503);
    return err(e instanceof Error ? e.message : String(e), 502);
  }
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu nhà cung cấp", 400);
  try {
    const [v] = await sbSelect<Vendor>("pharmacy_vendors", `select=id,code,name&id=eq.${id}`);
    if (!v) return err("Không tìm thấy nhà cung cấp", 404);
    const used = await sbSelect<{ id: number }>("pharmacy_import_batches", `select=id&rows=cs.${encodeURIComponent(JSON.stringify([{ vendor_id: id }]))}&limit=1`);
    if (used.length) return err(`${v.name} đã dùng trong một lô đã xuất, không xoá được`, 409);
    const orders = await sbSelect<{ id: number }>("pharmacy_orders", `select=id&vendor_id=eq.${id}&limit=1`).catch(() => []);   // column absent before migration 20261211090000
    if (orders.length) return err(`${v.name} đã có đơn đặt hàng, không xoá được`, 409);
    const docs = await sbSelect<{ id: number }>("pharmacy_vendor_docs", `select=id&vendor_id=eq.${id}&limit=1`).catch(() => []);   // table absent before migration 20261210090000
    if (docs.length) return err(`${v.name} còn tài liệu, xoá tài liệu ở tab Nhà cung cấp trước`, 409);
    await sbDelete("pharmacy_vendors", `id=eq.${id}`);
    return NextResponse.json({ deleted: id });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
