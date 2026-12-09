import { NextRequest, NextResponse } from "next/server";
import { pharmacyStorage, pharmacyStorageBase, sbSelect } from "@/lib/supabase-rest";
import { DOC_BUCKET } from "@/lib/pharmacy-vendor-docs";

// GET ?id= — open one vendor document: a signed link valid 2 minutes, made on the
// click (the bucket is private), and the browser is sent there. &download=1 saves it.

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Thiếu tài liệu" }, { status: 400 });
  try {
    const [d] = await sbSelect<{ path: string; file_name: string }>("pharmacy_vendor_docs", `select=path,file_name&id=eq.${id}`);
    if (!d) return NextResponse.json({ error: "Không tìm thấy tài liệu" }, { status: 404 });
    const res = await pharmacyStorage("POST", `object/sign/${DOC_BUCKET}/${d.path}`, { expiresIn: 120 });
    const { signedURL } = await res.json() as { signedURL?: string };
    if (!signedURL) return NextResponse.json({ error: "Storage không trả link" }, { status: 502 });
    const dl = req.nextUrl.searchParams.get("download") ? `&download=${encodeURIComponent(d.file_name)}` : "";
    return NextResponse.redirect(`${pharmacyStorageBase()}${signedURL}${dl}`);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
