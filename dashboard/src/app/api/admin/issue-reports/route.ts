/**
 * Tra cứu → "Báo lỗi" (lib/issue-report.ts, components/issue-reporter.tsx). Dashboard-only:
 * behind the admin gate (src/proxy.ts matches /api/admin/:path*).
 *
 *   GET    ?all=1 → the last 60 days' reports (open ones only without it), newest
 *          first, ≤200. Read when the tab is opened, never polled.
 *   POST   { note, tab, image (JPEG data URL, drawn on in the browser), viewport } →
 *          the picture through the Cartrack carrier (free, permanent public link; a
 *          failed or slow upload never costs the report), one insert, one Zalo post to
 *          the admin group (picture + caption; text with the link if the picture is
 *          refused). The reporter is the sign-in, never the body.
 *   PATCH  { id, status: "open" | "done" } → Xong / Mở lại.
 */
import { NextRequest, NextResponse } from "next/server";
import { adminUser } from "@/lib/admin-session";
import { uploadToCartrack } from "@/lib/cartrack-files";
import { issueZaloText, parseIssueReport, type IssueReport } from "@/lib/issue-report";
import { sbInsertOne, sbPatch, sbSelect } from "@/lib/supabase-rest";
import { vnTimestamp } from "@/lib/time";
import { sendZaloMessage, sendZaloPhoto } from "@/lib/zalo";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
// The picture upload can be slow (KQ/VT saw 17 s+); waiting is not billed CPU.
export const maxDuration = 90;
const UPLOAD_WAIT_MS = 45_000;

const missingTable = (e: unknown) => /issue_reports|42P01|PGRST205/.test(String(e));
const SETUP = "Chưa có bảng issue_reports trên Supabase — cần chạy migration 20261216090000_issue_reports.sql";

export async function GET(req: NextRequest) {
  const all = req.nextUrl.searchParams.get("all") === "1";
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  try {
    const rows = await sbSelect<IssueReport>("issue_reports",
      `select=id,created_at,reporter_email,reporter_name,tab,note,image_url,viewport,status,done_by,done_at&created_at=gte.${since}${all ? "" : "&status=eq.open"}&order=created_at.desc&limit=200`);
    return NextResponse.json({ reports: rows }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (missingTable(e)) return NextResponse.json({ error: SETUP, setup: true }, { status: 503 });
    return NextResponse.json({ error: `Không đọc được danh sách: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const parsed = parseIssueReport(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { note, tab, image, viewport } = parsed.input;
  const who = user.name || user.email;
  const stamp = vnTimestamp();

  let imageUrl: string | null = null;
  let warning: string | null = null;
  if (image) {
    try {
      const ext = image.startsWith("data:image/png") ? "png" : image.startsWith("data:image/webp") ? "webp" : "jpg";
      const upload = uploadToCartrack([{ name: `bao-loi-${stamp.replace(/\D/g, "")}.${ext}`, dataUrl: image }]);
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("quá 45 giây")), UPLOAD_WAIT_MS));
      [imageUrl] = await Promise.race([upload, timeout]);
    } catch (e) {
      warning = `Đã lưu báo lỗi nhưng không tải được ảnh chụp (${String(e instanceof Error ? e.message : e).slice(0, 100)}).`;
    }
  }

  let saved: IssueReport;
  try {
    saved = await sbInsertOne<IssueReport>("issue_reports", {
      reporter_email: user.email, reporter_name: user.name || null, tab, note, image_url: imageUrl, viewport,
      user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
    });
  } catch (e) {
    if (missingTable(e)) return NextResponse.json({ error: SETUP, setup: true }, { status: 503 });
    return NextResponse.json({ error: `Không lưu được: ${String(e).slice(0, 160)}` }, { status: 502 });
  }

  // The report is saved: a Zalo failure only changes what the answer says.
  const token = process.env.ZALO_ADMIN_BOT_TOKEN;
  const chat = process.env.ZALO_ADMIN_CHAT_ID;
  let zalo = false;
  if (token && chat) {
    const at = `${stamp.slice(11, 16)} ${stamp.slice(8, 10)}/${stamp.slice(5, 7)}`;
    const base = { who, tab, note, at, imageUrl };
    if (imageUrl) zalo = await sendZaloPhoto(token, chat, imageUrl, issueZaloText({ ...base, withLink: false }));
    if (!zalo) zalo = await sendZaloMessage(token, chat, issueZaloText({ ...base, withLink: true })).catch(() => false);
  }
  return NextResponse.json({ ok: true, id: saved.id, image_url: imageUrl, warning, zalo });
}

export async function PATCH(req: NextRequest) {
  const user = adminUser(req);
  if (!user) return NextResponse.json({ error: "Chưa đăng nhập Dashboard điều phối" }, { status: 401 });
  const b = await req.json().catch(() => null);
  const id = Number(b?.id);
  const status = b?.status;
  if (!Number.isInteger(id) || id <= 0 || (status !== "open" && status !== "done")) {
    return NextResponse.json({ error: "Thiếu báo lỗi hoặc trạng thái" }, { status: 400 });
  }
  try {
    const done = status === "done";
    const [row] = await sbPatch<IssueReport>("issue_reports", `id=eq.${id}`, {
      status, done_by: done ? user.name || user.email : null, done_at: done ? new Date().toISOString() : null,
    });
    if (!row) return NextResponse.json({ error: "Không thấy báo lỗi này" }, { status: 404 });
    return NextResponse.json({ ok: true, report: row });
  } catch (e) {
    return NextResponse.json({ error: `Không lưu được: ${String(e).slice(0, 160)}` }, { status: 502 });
  }
}
