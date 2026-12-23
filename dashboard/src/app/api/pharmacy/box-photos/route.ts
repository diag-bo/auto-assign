import { NextRequest, NextResponse } from "next/server";
import { pharmacyStorage, pharmacyStorageBase } from "@/lib/supabase-rest";
import { BOX_BUCKET, BOX_MAX_PHOTOS, boxPath, isBoxCode, parseBoxPath, type BoxPhoto } from "@/lib/pharmacy-box-photos";

// ── /api/pharmacy/box-photos — /pharmacy → "Chụp hộp" ─────────────────────────
// Like vendor-docs, a photo never passes through here: POST {code} signs a one-time
// upload link into the private bucket and the phone sends the photo straight to
// Storage. No table: the object name holds the product code and the time.
// GET: every photo with a 1-hour link. DELETE ?path=: one photo.

const err = (error: string, status: number) => NextResponse.json({ error }, { status });
const fail = (e: unknown) => err(e instanceof Error ? e.message : String(e), 502);

async function names(search = ""): Promise<string[]> {
  const res = await pharmacyStorage("POST", `object/list/${BOX_BUCKET}`, { prefix: "", search, limit: 1000, sortBy: { column: "name", order: "asc" } });
  return (await res.json() as { name: string }[]).map((o) => o.name).filter((n) => parseBoxPath(n));
}

export async function GET() {
  try {
    const paths = await names();
    if (!paths.length) return NextResponse.json({ photos: [] });
    const res = await pharmacyStorage("POST", `object/sign/${BOX_BUCKET}`, { expiresIn: 3600, paths });
    const signed = await res.json() as { path: string; signedURL: string | null }[];
    const photos: BoxPhoto[] = signed.flatMap((s) => {
      const p = parseBoxPath(s.path);
      return p && s.signedURL ? [{ path: s.path, ...p, url: `${pharmacyStorageBase()}${s.signedURL}` }] : [];
    });
    return NextResponse.json({ photos });
  } catch (e) { return fail(e); }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { code?: string } | null;
  const code = String(b?.code ?? "");
  if (!isBoxCode(code)) return err("Sản phẩm không có trong danh sách cần chụp", 400);
  try {
    if ((await names(`${code}__`)).length >= BOX_MAX_PHOTOS) return err(`Mỗi sản phẩm tối đa ${BOX_MAX_PHOTOS} ảnh. Xóa bớt ảnh cũ rồi chụp lại.`, 409);
    const path = boxPath(code);
    const res = await pharmacyStorage("POST", `object/upload/sign/${BOX_BUCKET}/${path}`, {});
    const { url } = await res.json() as { url?: string };
    if (!url) return err("Storage không trả link tải lên", 502);
    return NextResponse.json({ path, upload_url: `${pharmacyStorageBase()}${url}` });
  } catch (e) { return fail(e); }
}

export async function DELETE(req: NextRequest) {
  const path = req.nextUrl.searchParams.get("path") ?? "";
  if (!parseBoxPath(path)) return err("Ảnh không hợp lệ", 400);
  try {
    await pharmacyStorage("DELETE", `object/${BOX_BUCKET}`, { prefixes: [path] });
    return NextResponse.json({ deleted: path });
  } catch (e) { return fail(e); }
}
