import { NextResponse } from "next/server";
import { KiotAuthError, listProducts } from "@/lib/kiotviet";
import { regNoCandidates } from "@/lib/pharmacy-decree163";
import { auditProducts, countFlags, inList, suggestKeyword, type DavCandidate, type RegStatus, type Successor } from "@/lib/pharmacy-reg-audit";
import { sbSelect } from "@/lib/supabase-rest";

// ── GET /api/pharmacy/reg-audit — Danh mục → "Kiểm tra SĐK" ──────────────────
// Every ACTIVE KiotViet product's số đăng ký, classified and looked up in what the
// pharmacy database already holds (lib/pharmacy-reg-audit.ts). Cost per click: the
// same KiotViet product read the morning sync makes (~3 pages) plus a few
// Supabase reads (statuses, then the DAV copy by name for flagged products only). Nothing is stored, nothing scheduled, no government site called.

export const maxDuration = 60;

type DavRow = { reg_no: string; product: string; expires: string | null; expired: boolean };

async function statusesFor(regs: string[]): Promise<{ map: Map<string, RegStatus>; source: "view" | "dav" }> {
  const map = new Map<string, RegStatus>();
  const chunks: string[][] = [];
  for (let i = 0; i < regs.length; i += 80) chunks.push(regs.slice(i, i + 80));
  const base = "reg_no,license_status,license_expires,dav_product,status_source";
  const view = async (cols: string) => {
    for (const c of chunks) {
      const rows = await sbSelect<RegStatus>("pharmacy_reg_status", `select=${cols}&reg_no=${inList(c)}`);
      for (const r of rows) map.set(r.reg_no, r);
    }
  };
  try {
    // renewal columns: migration 20261216090000; the view without them before it
    await view(`${base},renewing,renewal_no,renewal_received`).catch(() => { map.clear(); return view(base); });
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

/** Rows of the DAV copy whose "SĐK cũ" is one of these numbers. Empty before
 *  migration 20261224090000 or when the read fails: the audit then says what it did. */
async function successorsOf(regs: string[]): Promise<Successor[]> {
  const reads: Promise<Successor[]>[] = [];
  for (let i = 0; i < regs.length; i += 80) {
    reads.push(sbSelect<Successor>("pharmacy_dav_registry",
      `select=reg_no,old_reg_no,product,expires,expired,continued,withdrawn&old_reg_no=${inList(regs.slice(i, i + 80))}`).catch(() => []));
  }
  return (await Promise.all(reads)).flat();
}

/** Still-valid DAV rows whose name holds one of the words: candidates for "Số mới".
 *  5 words a read (Supabase answers at most 1,000 rows); a missing table or a failed read only means no suggestions. */
async function davByName(keys: string[]): Promise<DavCandidate[]> {
  const reads: Promise<DavCandidate[]>[] = [];
  for (let i = 0; i < keys.length; i += 5) {
    const or = keys.slice(i, i + 5).map((k) => `search.ilike.*${k}*`).join(",");
    reads.push(sbSelect<DavCandidate>("pharmacy_dav_registry",
      `select=reg_no,product,strength,expires&expired=is.false&or=(${or})&limit=1000`).catch(() => []));
  }
  return (await Promise.all(reads)).flat();
}

export async function GET() {
  try {
    const products = (await listProducts()).filter((p) => p.active);
    const regs = [...new Set(products.flatMap((p) => regNoCandidates(p.regNo)))];
    const { map, source } = regs.length ? await statusesFor(regs) : { map: new Map<string, RegStatus>(), source: "view" as const };
    const items = products.map((p) => ({ code: p.code, name: p.name, onHand: p.onHand, regNo: p.regNo }));
    const successors = await successorsOf(regs.filter((r) => !map.has(r)));
    // First pass finds what is flagged; only those names are looked up for a new number.
    const flagged = auditProducts(items, map, [], successors).filter((r) => r.flag !== "OK" && r.flag !== "RENEWED" && (r.category === "DRUG" || r.category === "UNKNOWN"));
    const keys = [...new Set(flagged.map((r) => suggestKeyword(r.name)).filter(Boolean))];
    const rows = auditProducts(items, map, keys.length ? await davByName(keys) : [], successors);
    return NextResponse.json({
      rows, counts: countFlags(rows), products: products.length, with_reg: products.filter((p) => p.regNo).length,
      source, checked_at: new Date().toISOString(),
    });
  } catch (e) {
    if (e instanceof KiotAuthError) return NextResponse.json({ error: `KiotViet từ chối đăng nhập: ${e.message}` }, { status: 502 });
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e) }, { status: 502 });
  }
}
