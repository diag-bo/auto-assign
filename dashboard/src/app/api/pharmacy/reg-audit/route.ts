import { NextResponse } from "next/server";
import { KiotAuthError, listProducts } from "@/lib/kiotviet";
import { classifyRegNo } from "@/lib/pharmacy-decree163";
import { auditProducts, countFlags, inList, type RegStatus } from "@/lib/pharmacy-reg-audit";
import { sbSelect } from "@/lib/supabase-rest";

// ── GET /api/pharmacy/reg-audit — Danh mục → "Kiểm tra SĐK" ──────────────────
// Every ACTIVE KiotViet product's số đăng ký, classified and looked up in what the
// pharmacy database already holds (lib/pharmacy-reg-audit.ts). Cost per click: the
// same KiotViet product read the morning sync makes (~3 pages) plus one or two
// Supabase reads. Nothing is stored, nothing scheduled, no government site called.

export const maxDuration = 60;

type DavRow = { reg_no: string; product: string; expires: string | null; expired: boolean };

async function statusesFor(regs: string[]): Promise<{ map: Map<string, RegStatus>; source: "view" | "dav" }> {
  const map = new Map<string, RegStatus>();
  const chunks: string[][] = [];
  for (let i = 0; i < regs.length; i += 80) chunks.push(regs.slice(i, i + 80));
  try {
    for (const c of chunks) {
      const rows = await sbSelect<RegStatus>("pharmacy_reg_status", `select=reg_no,license_status,license_expires,dav_product,status_source&reg_no=${inList(c)}`);
      for (const r of rows) map.set(r.reg_no, r);
    }
    return { map, source: "view" };
  } catch {
    // The 20261214110000 migration not run: read the DAV copy itself.
    map.clear();
    for (const c of chunks) {
      const rows = await sbSelect<DavRow>("pharmacy_dav_registry", `select=reg_no,product,expires,expired&reg_no=${inList(c)}`);
      for (const r of rows) {
        map.set(r.reg_no.trim().toUpperCase(), {
          reg_no: r.reg_no, license_status: r.expired ? "HET_HIEU_LUC" : "HIEU_LUC", license_expires: r.expires,
          dav_product: r.product, status_source: "dav_registry",
        });
      }
    }
    return { map, source: "dav" };
  }
}

export async function GET() {
  try {
    const products = (await listProducts()).filter((p) => p.active);
    const regs = [...new Set(products.map((p) => classifyRegNo(p.regNo).regNo).filter(Boolean))];
    const { map, source } = regs.length ? await statusesFor(regs) : { map: new Map<string, RegStatus>(), source: "view" as const };
    const rows = auditProducts(products.map((p) => ({ code: p.code, name: p.name, onHand: p.onHand, regNo: p.regNo })), map);
    return NextResponse.json({
      rows, counts: countFlags(rows), products: products.length, with_reg: products.filter((p) => p.regNo).length,
      source, checked_at: new Date().toISOString(),
    });
  } catch (e) {
    if (e instanceof KiotAuthError) return NextResponse.json({ error: `KiotViet từ chối đăng nhập: ${e.message}` }, { status: 502 });
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e) }, { status: 502 });
  }
}
