"use client";

import { Pill } from "lucide-react";
import { LabcenterGate } from "@/components/labcenter-gate";
import { PharmacyDrugs } from "@/components/pharmacy-drugs";
import { PharmacyPriceCalc } from "@/components/pharmacy-price-calc";

// One screen for the pharmacy (supervisor, 2026-12-08). The price calculator on
// top is open to anyone (it reads and writes nothing — the rule is in
// lib/pharmacy-pricing.ts); the drug list below asks for the điều phối
// dashboard's sign-in (Labcenter "delivery-admin"), and its APIs,
// /api/pharmacy/*, stay gated in src/proxy.ts so the pharmacy's service key
// stays on the server. /pharmacy/gia now redirects here.
export default function PharmacyPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex items-center gap-3 bg-slate-900 px-3 py-2 text-white sm:px-4">
        <h1 className="flex items-center gap-2 text-base font-semibold"><Pill aria-hidden="true" className="size-5" /> Nhà thuốc Diag</h1>
        <nav className="ml-auto flex gap-1 text-sm">
          <a href="#tinh-gia" className="rounded-md px-2.5 py-1.5 text-slate-200 hover:bg-slate-800 hover:text-white">Tính giá bán</a>
          <a href="#danh-muc" className="rounded-md px-2.5 py-1.5 text-slate-200 hover:bg-slate-800 hover:text-white">Danh mục thuốc</a>
        </nav>
      </header>
      <PharmacyPriceCalc />
      <div id="danh-muc" className="scroll-mt-2 border-t border-slate-200">
        <LabcenterGate endpoint="/api/dashboard-login" label="Danh mục thuốc" inline
          hint="Thêm thuốc và gắn tên chưa khớp cần tài khoản điều phối (Labcenter). Phần tính giá ở trên dùng không cần đăng nhập.">
          {(user, logout) => <PharmacyDrugs user={user} onLogout={logout} />}
        </LabcenterGate>
      </div>
    </div>
  );
}
