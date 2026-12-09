"use client";

/**
 * Điều chỉnh job → "Giao KQ/VT": the dispatcher books a results / supplies trip from any
 * PSC to that PSC's clients, the same booking a PSC makes on /qr (/api/psc-delivery,
 * admin mode). Pick the PSC, then clients; below, what that PSC booked today and
 * where each is now. Nothing is fetched until a PSC address list (once) and a search.
 */
import { useState } from "react";
import { PscPicker } from "./sales-tool";
import { DeliveryBooking } from "@/app/qr/[code]/delivery-booking";
import { LAB_CUSTOMER_ID } from "@/lib/job-filters";

const todayVN = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 10);

export function KqvtBookingPanel() {
  const [psc, setPsc] = useState(LAB_CUSTOMER_ID);
  return (
    <div className="space-y-3">
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-700">KQ/VT đang ở PSC</span>
        <PscPicker value={psc} onChange={setPsc} />
      </div>
      <DeliveryBooking key={psc} pickup={psc} date={todayVN()} admin />
    </div>
  );
}
