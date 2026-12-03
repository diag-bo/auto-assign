"use client";

import { Dashboard } from "@/components/dashboard";
import { LabcenterGate } from "@/components/labcenter-gate";

// Labcenter "delivery-admin" accounts only (api/dashboard-login); its APIs check the
// same cookie server-side (src/proxy.ts).
export default function Home() {
  return (
    <LabcenterGate endpoint="/api/dashboard-login" label="Dashboard điều phối">
      {(user, logout) => <Dashboard user={user} onLogout={logout} />}
    </LabcenterGate>
  );
}
