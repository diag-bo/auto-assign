"use client";

import { LabcenterGate } from "@/components/labcenter-gate";
import { PharmacyDrugs } from "@/components/pharmacy-drugs";

// Same sign-in as the điều phối dashboard (Labcenter "delivery-admin"); its APIs,
// /api/pharmacy/*, are gated in src/proxy.ts so the pharmacy's service key stays
// on the server.
export default function PharmacyPage() {
  return (
    <LabcenterGate endpoint="/api/dashboard-login" label="Nhà thuốc Diag">
      {(user, logout) => <PharmacyDrugs user={user} onLogout={logout} />}
    </LabcenterGate>
  );
}
