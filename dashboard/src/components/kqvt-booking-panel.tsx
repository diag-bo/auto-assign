"use client";

/**
 * Dashboard → "Giao KQ/VT": the dispatcher books a results / supplies trip from any
 * PSC to that PSC's clients, the same booking a PSC makes on /qr (/api/psc-delivery,
 * admin mode). Pick the PSC, then clients; below, what that PSC booked today and
 * where each is now. Nothing is fetched until a PSC address list (once) and a search.
 */
import { useState } from "react";
import { Package } from "lucide-react";
import { PscPicker } from "./sales-tool";
import { DeliveryBooking } from "@/app/qr/[code]/delivery-booking";
import { LAB_CUSTOMER_ID } from "@/lib/job-filters";

const todayVN = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 10);

export function KqvtBookingPanel() {
  const [psc, setPsc] = useState(LAB_CUSTOMER_ID);
  return (
    <div className="mx-auto w-full max-w-xl space-y-3 p-1">
      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-800">
          <Package aria-hidden className="size-5 text-blue-700" /> Giao kết quả / vật tư
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">Tạo chuyến như PSC đặt trên trang QR: chọn PSC đang giữ KQ/VT, rồi chọn khách hàng.</p>
        <div className="mt-3">
          <span className="mb-1 block text-sm font-semibold text-slate-700">KQ/VT đang ở PSC</span>
          <PscPicker value={psc} onChange={setPsc} />
        </div>
      </div>
      <DeliveryBooking key={psc} pickup={psc} date={todayVN()} admin />
    </div>
  );
}
