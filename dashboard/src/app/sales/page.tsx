"use client";

import { SalesTool } from "@/components/sales-tool";
import { LabcenterGate } from "@/components/labcenter-gate";

// Sign-in with the rep's own Labcenter account. The server keeps only the
// confirmed email (signed cookie) and scopes every client lookup to it.
export default function SalesPage() {
  return (
    <LabcenterGate endpoint="/api/sales/login" label="Sales">
      {(user, logout) => <SalesTool user={user} onLogout={logout} />}
    </LabcenterGate>
  );
}
