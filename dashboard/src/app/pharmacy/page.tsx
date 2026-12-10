"use client";

import { Pill } from "lucide-react";
import { PharmacyDrugs } from "@/components/pharmacy-drugs";

// One screen for the pharmacy (supervisor, 2026-12-08). NO LOGIN (user, 2026-12-10,
// chosen knowing anyone with the link can read and change suppliers, prices and
// documents and create products in KiotViet): neither the page nor /api/pharmacy/*
// asks for the dashboard sign-in. The pharmacy's service key still stays on the
// server. Tabs, one per job: PharmacyDrugs.
export default function PharmacyPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex items-center gap-3 bg-slate-900 px-3 py-2 text-white sm:px-4">
        <h1 className="flex items-center gap-2 text-base font-semibold"><Pill aria-hidden="true" className="size-5" /> Nhà thuốc Diag</h1>
      </header>
      <PharmacyDrugs />
    </div>
  );
}
