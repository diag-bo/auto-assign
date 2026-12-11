"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LabcenterGate } from "@/components/labcenter-gate";
import { addDays, vnDate } from "@/lib/time";

// /pharmacy → "Doanh thu" (#doanh-thu): Labcenter's pharmacy cash report for a range
// of days, downloaded as Finance's "BẢNG KÊ DOANH THU NHÀ THUỐC" (one sheet per day).
// The rest of /pharmacy is open; this tab asks for a pharmacist (or delivery-admin)
// Labcenter sign-in because the file names patients and what they paid (the API
// checks it too, lib/pharmacy-session.ts).

const input = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500";

export function PharmacyRevenue() {
  return (
    <LabcenterGate endpoint="/api/pharmacy/login" label="Doanh thu nhà thuốc" inline
      hint="Bảng kê có tên bệnh nhân: đăng nhập bằng tài khoản Labcenter Dược sĩ của bạn.">
      {(user, logout) => <Export name={user.name || user.email} logout={logout} />}
    </LabcenterGate>
  );
}

function Export({ name, logout }: { name: string; logout: () => void }) {
  const today = vnDate();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const tooLong = from && to && addDays(from, 30) < to;
  const bad = !from || !to || from > to || !!tooLong;

  const download = async () => {
    setBusy(true); setError(""); setDone("");
    try {
      const res = await fetch(`/api/pharmacy/revenue-report?from=${from}&to=${to}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? `Lỗi ${res.status}`);
      }
      const cd = res.headers.get("content-disposition") ?? "";
      const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
      const file = m ? decodeURIComponent(m[1]) : "BẢNG KÊ DOANH THU NHÀ THUỐC.xlsx";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = file; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setDone(`Đã tải ${file} · ${res.headers.get("x-report-lines") ?? "?"} đơn`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <section className="max-w-xl rounded-lg border border-slate-200 bg-white">
      <h2 className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 text-sm font-semibold">
        <span className="flex items-center gap-2"><FileSpreadsheet aria-hidden="true" className="size-4 text-emerald-700" /> Bảng kê doanh thu nhà thuốc</span>
        <button type="button" onClick={logout} title={`Đăng xuất ${name}`} className="flex items-center gap-1 text-xs font-normal text-slate-500 hover:text-slate-800">
          <LogOut aria-hidden="true" className="size-3.5" /> {name}
        </button>
      </h2>
      <div className="flex flex-wrap items-end gap-3 p-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Từ ngày</span>
          <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} className={input} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Đến ngày</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={input} />
        </label>
        <Button onClick={() => void download()} disabled={busy || bad} title="Lấy báo cáo thu tiền của Labcenter và tải file Excel, mỗi ngày một sheet">
          {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Download aria-hidden="true" />} Tải Excel
        </Button>
      </div>
      {tooLong && <p className="px-3 pb-3 text-sm text-amber-800">Tối đa 31 ngày một lần.</p>}
      {error && <p role="alert" className="mx-3 mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
      {done && <p role="status" className="px-3 pb-3 text-sm text-emerald-800">{done}</p>}
    </section>
  );
}
