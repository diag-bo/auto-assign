"use client";

/**
 * /cham-cong/ket-xe — Báo kẹt xe on its own page: one large button, for a driver
 * stopped in traffic who opens it from a pinned Zalo link. Same session as the
 * driver app (/cham-cong); without one it sends the driver there to sign in.
 */
import { useState } from "react";
import Link from "next/link";
import { LogIn } from "lucide-react";
import { TrafficReportButton } from "@/components/traffic-report-button";

export default function KetXePage() {
  const [expired, setExpired] = useState(false);
  return (
    <div className="min-h-screen bg-gray-50 flex items-start justify-center p-4 pt-12">
      <div className="w-full max-w-md space-y-4">
        <h1 className="text-xl font-bold text-gray-900">Báo kẹt xe</h1>
        <p className="text-sm text-gray-500">
          Bấm khi bạn đang bị kẹt xe giữa chuyến. Hệ thống ghi giờ, chặng đang đi và vị trí từ app Cartrack để giải trình TAT.
        </p>
        <TrafficReportButton big onExpired={() => setExpired(true)} />
        {expired && (
          <Link href="/cham-cong" className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 text-white py-3 font-semibold hover:bg-blue-700">
            <LogIn size={18} /> Đăng nhập ở trang tài xế, rồi quay lại
          </Link>
        )}
      </div>
    </div>
  );
}
