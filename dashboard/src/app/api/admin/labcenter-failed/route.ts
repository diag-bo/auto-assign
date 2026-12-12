import { NextResponse } from "next/server";
import { formatAlert, listFailedOutsource } from "@/lib/labcenter-failed";

/**
 * Preview of the failed-delivery alert (lib/labcenter-failed.ts): what the cron
 * check would read from Labcenter right now and the Zalo text it would build.
 * Sends nothing, marks nothing as posted. `sample` is the first raw row, so a
 * field Labcenter renamed shows up here first.
 */
export async function GET() {
  const list = await listFailedOutsource().catch((e) => { console.error("[labcenter-failed] preview", e); return null; });
  if (!list) return NextResponse.json({ ok: false, error: "Không đọc được Labcenter (LABCENTER_EMAIL / LABCENTER_PASSWORD)" }, { status: 502 });
  return NextResponse.json({
    ok: true,
    count: list.rows.length,
    rows: list.rows,
    zalo_text: list.rows.length ? formatAlert(list.rows) : null,
    sample: list.sample,
  });
}
