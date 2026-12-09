"use client";

import { Pill } from "lucide-react";
import { LabcenterGate } from "@/components/labcenter-gate";
import { PharmacyDrugs } from "@/components/pharmacy-drugs";

// One screen for the pharmacy (supervisor, 2026-12-08): the drug list and the
// add-drug form, whose price block is the selling-price calculator (Nghị định
// 163/2025) and whose last step creates the product in KiotViet. It asks for the
// điều phối dashboard's sign-in (Labcenter "delivery-admin"), and its APIs,
// /api/pharmacy/*, stay gated in src/proxy.ts so the pharmacy's service key stays
// on the server. Four tabs, one per job (PharmacyDrugs); /pharmacy/gia lands on
// the one-drug tab.
export default function PharmacyPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex items-center gap-3 bg-slate-900 px-3 py-2 text-white sm:px-4">
        <h1 className="flex items-center gap-2 text-base font-semibold"><Pill aria-hidden="true" className="size-5" /> Nhà thuốc Diag</h1>
      </header>
      <LabcenterGate endpoint="/api/dashboard-login" label="Nhà thuốc Diag" inline
        hint="Nhập thuốc mới, tính giá bán và tạo trên KiotViet cần tài khoản điều phối (Labcenter).">
        {(user, logout) => <PharmacyDrugs user={user} onLogout={logout} />}
      </LabcenterGate>
    </div>
  );
}
