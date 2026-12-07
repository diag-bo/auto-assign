"use client";

import { LabcenterGate } from "@/components/labcenter-gate";
import { PharmacyPriceCalc } from "@/components/pharmacy-price-calc";

// /pharmacy/gia — Procurement's selling-price calculator. Any Labcenter account
// may open it (the /sales login, so no new role): it reads and writes nothing,
// every number is worked out in the browser, so it costs no function call.
export default function PharmacyPricePage() {
  return (
    <LabcenterGate endpoint="/api/sales/login" label="Nhà thuốc Diag · Tính giá bán">
      {(user, logout) => <PharmacyPriceCalc user={user} onLogout={logout} />}
    </LabcenterGate>
  );
}
