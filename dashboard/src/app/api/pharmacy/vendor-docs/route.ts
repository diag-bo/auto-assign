import { NextRequest, NextResponse } from "next/server";
import { adminName } from "@/lib/admin-session";
import { pharmacyStorage, pharmacyStorageBase, sbDelete, sbInsert, sbPatch, sbSelect } from "@/lib/supabase-rest";
import { DOC_BUCKET, DOC_MAX_BYTES, DOC_SLOTS, DOC_TYPES, docPath, joinSlots, type VendorDoc } from "@/lib/pharmacy-vendor-docs";

// ── /api/pharmacy/vendor-docs — a vendor's documents (tab "Nhà cung cấp") ─────
// The FILE never passes through here (a Vercel response stops at 4.5 MB): POST
// signs a one-time upload link into the private bucket and the browser sends the
// file straight to Storage; PUT then records it, once the object is really there.
// GET: every document row (no links). PATCH {id, slots}: the checklist items one
// file covers (one merged PDF for several, user 2026-12-10). DELETE ?id=: the
// object, then its row.
// Reading a file: /api/pharmacy/vendor-docs/file?id= (a 2-minute signed link).

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const COLS = "select=id,vendor_id,doc_type,file_name,size_bytes,uploaded_by,uploaded_at";

interface Meta { vendor_id?: number; doc_type?: string; file_name?: string; size?: number; type?: string; path?: string }
function check(b: Meta | null): string | { vendor_id: number; doc_type: string; file_name: string; size: number; type: string } {
  const vendor_id = Number(b?.vendor_id), size = Number(b?.size);
  const doc_type = String(b?.doc_type ?? ""), type = String(b?.type ?? "");
  const file_name = String(b?.file_name ?? "").replace(/[\\/]/g, "_").trim().slice(0, 200);
  if (!Number.isSafeInteger(vendor_id) || vendor_id <= 0) return "Thiếu nhà cung cấp";
  if (!DOC_SLOTS.some((s) => s.key === doc_type)) return "Loại tài liệu không có trong danh sách";
  if (!DOC_TYPES[type]) return "Chỉ nhận PDF, JPG hoặc PNG";
  if (!(size > 0) || size > DOC_MAX_BYTES) return "Tệp tối đa 10 MB";
  if (!file_name) return "Thiếu tên tệp";
  return { vendor_id, doc_type, file_name, size, type };
}

export async function GET() {
  try { return NextResponse.json({ docs: await sbSelect<VendorDoc>("pharmacy_vendor_docs", `${COLS}&order=uploaded_at.asc`) }); }
  catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function POST(req: NextRequest) {
  const m = check(await req.json().catch(() => null));
  if (typeof m === "string") return err(m, 400);
  try {
    const [v] = await sbSelect<{ id: number }>("pharmacy_vendors", `select=id&id=eq.${m.vendor_id}`);
    if (!v) return err("Không tìm thấy nhà cung cấp", 404);
    const path = docPath(m.vendor_id, m.doc_type, m.type);
    const res = await pharmacyStorage("POST", `object/upload/sign/${DOC_BUCKET}/${path}`, {});
    const { url } = await res.json() as { url?: string };
    if (!url) return err("Storage không trả link tải lên", 502);
    return NextResponse.json({ path, upload_url: `${pharmacyStorageBase()}${url}` });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function PUT(req: NextRequest) {
  const b = await req.json().catch(() => null) as Meta | null;
  const m = check(b);
  if (typeof m === "string") return err(m, 400);
  const path = String(b?.path ?? "");
  if (!path.startsWith(`${m.vendor_id}/${m.doc_type}/`) || path.includes("..")) return err("Đường dẫn tệp không hợp lệ", 400);
  try {
    // only what Storage really holds is recorded
    const dir = path.slice(0, path.lastIndexOf("/")), name = path.slice(path.lastIndexOf("/") + 1);
    const list = await (await pharmacyStorage("POST", `object/list/${DOC_BUCKET}`, { prefix: dir, search: name, limit: 1 })).json() as { name: string }[];
    if (!list.some((o) => o.name === name)) return err("Tệp chưa lên tới kho lưu trữ, thử tải lại", 409);
    await sbInsert("pharmacy_vendor_docs", [{ vendor_id: m.vendor_id, doc_type: m.doc_type, file_name: m.file_name, path, size_bytes: m.size, uploaded_by: adminName(req) }]);
    const [doc] = await sbSelect<VendorDoc>("pharmacy_vendor_docs", `${COLS}&path=eq.${encodeURIComponent(path)}`);
    return NextResponse.json({ doc });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function PATCH(req: NextRequest) {
  const b = await req.json().catch(() => null) as { id?: number; slots?: unknown } | null;
  const id = Number(b?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu tài liệu", 400);
  const asked = Array.isArray(b?.slots) ? b.slots.map(String) : [];
  const doc_type = joinSlots(asked);
  if (!doc_type || doc_type.split(",").length !== new Set(asked).size) return err("Loại tài liệu không có trong danh sách", 400);
  try {
    const [d] = await sbSelect<{ id: number }>("pharmacy_vendor_docs", `select=id&id=eq.${id}`);
    if (!d) return err("Không tìm thấy tài liệu", 404);
    await sbPatch("pharmacy_vendor_docs", `id=eq.${id}`, { doc_type });
    const [doc] = await sbSelect<VendorDoc>("pharmacy_vendor_docs", `${COLS}&id=eq.${id}`);
    return NextResponse.json({ doc });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return err("Thiếu tài liệu", 400);
  try {
    const [d] = await sbSelect<{ path: string }>("pharmacy_vendor_docs", `select=path&id=eq.${id}`);
    if (!d) return err("Không tìm thấy tài liệu", 404);
    await pharmacyStorage("DELETE", `object/${DOC_BUCKET}`, { prefixes: [d.path] });
    await sbDelete("pharmacy_vendor_docs", `id=eq.${id}`);
    return NextResponse.json({ deleted: id });
  } catch (e) { return err(e instanceof Error ? e.message : String(e), 502); }
}
