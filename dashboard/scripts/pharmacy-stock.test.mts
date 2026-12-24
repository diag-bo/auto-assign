/**
 * /pharmacy → "Tồn kho" search — matchesStock in lib/pharmacy-stock.ts.
 * Run: npx tsx scripts/pharmacy-stock.test.mts
 */
import assert from "node:assert/strict";
import { matchesStock } from "../src/lib/pharmacy-stock.ts";

const p = { code: "PROPR-001", name: "Propranolol (Viên)", unit: "Viên", ingredient: "Propranolol.HCl", strength: "40mg", packaging: "Hộp 10 vỉ x 10 viên", regNo: "893110045423", onHand: 0, price: 1139 };
const d = { ...p, code: "DAU00-001", name: "Dầu gió", ingredient: "Menthol", strength: "", regNo: "VD-7868-09" };
for (const q of ["PROPR-001", "propr001", "propranolol", "HCl 40mg", "8931100454", "", "  "]) assert.ok(matchesStock(p, q), q);
for (const q of ["dau gio", "DẦU", "menthol", "VD-7868-09", "vd 7868 09"]) assert.ok(matchesStock(d, q), q);
for (const q of ["menthol", "propranolol 80mg", "zzz"]) assert.ok(!matchesStock(p, q), q);
console.log("pharmacy-stock: ok");
