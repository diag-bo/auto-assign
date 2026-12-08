import { NextRequest, NextResponse } from "next/server";
import { createDrugProduct, KiotAuthError, listProducts } from "@/lib/kiotviet";
import { newDrugProblem, type NewKiotDrug } from "@/lib/kiotviet-drug";
import { existingProduct, nextDrugCode } from "@/lib/pharmacy-pricing";

// ── /api/pharmacy/kiotviet — create a drug in KiotViet from /pharmacy ────────
// POST {code, name, unit, base_price, reg_no, ingredient, strength, packaging,
//       manufacturer, country, prescription}
// Behind the dashboard sign-in (proxy matcher /api/pharmacy/*). Reads KiotViet's
// live product list first, because /pharmacy's own copy is only synced each
// morning: a product with the same name is refused (409, its code returned), and a
// code taken since the page loaded moves to the next free number.

const err = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
// The list's FullName carries the unit: "Lypstaplus 20/10 (Viên)".
const bareName = (n: string) => n.replace(/\s*\([^()]*\)\s*$/, "");

export async function POST(req: NextRequest) {
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return err("Body không phải JSON", 400); }

  const drug: NewKiotDrug = {
    code: str(b.code).toUpperCase(), name: str(b.name), unit: str(b.unit), basePrice: Number(b.base_price),
    regNo: str(b.reg_no), ingredient: str(b.ingredient), strength: str(b.strength), packaging: str(b.packaging),
    manufacturer: str(b.manufacturer), country: str(b.country), prescription: b.prescription === true,
  };
  const problem = newDrugProblem(drug);
  if (problem) return err(problem, 400);

  try {
    const live = (await listProducts()).map((p) => ({ code: p.code, name: bareName(p.name) }));
    const same = existingProduct(drug.name, live);
    if (same) return err(`KiotViet đã có ${same.code} (${same.name})`, 409, { code: same.code });
    const codes = live.map((p) => p.code);
    if (!drug.code || codes.includes(drug.code)) drug.code = nextDrugCode(drug.name, codes);
    if (!drug.code) return err("Không tạo được mã hàng từ tên này", 400);

    const made = await createDrugProduct(drug);
    console.log("[pharmacy] KiotViet product created", made.code, made.basePrice);
    return NextResponse.json({ ok: true, product: made });
  } catch (e) {
    if (e instanceof KiotAuthError) return err(`KiotViet từ chối đăng nhập: ${e.message}`, 502);
    return err(String(e instanceof Error ? e.message : e), 502);
  }
}
