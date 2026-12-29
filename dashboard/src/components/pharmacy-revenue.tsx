"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Banknote, Download, FileSpreadsheet, Loader2, LogOut, QrCode, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LabcenterGate } from "@/components/labcenter-gate";
import { PharmacyRevenueStats } from "@/components/pharmacy-revenue-stats";
import { addDays, vnDate } from "@/lib/time";
import { buildVietQr, cashDepositNote, PHARMACY_ACCOUNT, vndAmount } from "@/lib/vietqr";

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
      {(user, logout) => (
        <div className="flex flex-col gap-4">
          <PharmacyRevenueStats />
          <Export name={user.name || user.email} logout={logout} />
          <CashQr />
        </div>
      )}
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

const vnd = (n: number) => n.toLocaleString("vi-VN");

/** "QR nộp tiền mặt": the day's cash total (Labcenter's TIỀN MẶT column, the sheet's
 *  "Cash" line) as a dynamic VietQR to the pharmacy's Vietcombank account, note =
 *  the sheet's "Cash Pharma Ngày dd/mm/yyyy" in 25 ASCII characters. Built in the
 *  browser (lib/vietqr.ts): no bank API, nothing sent anywhere. The amount can be
 *  changed when the cash counted differs. */
function CashQr() {
  const today = vnDate();
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [cash, setCash] = useState<{ date: string; total: number; lines: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async (d: string) => {
    setBusy(true); setError(""); setCash(null); setAmount("");
    try {
      const res = await fetch(`/api/pharmacy/revenue-report?from=${d}&to=${d}&summary=1`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? `Lỗi ${res.status}`);
      const day = (j.days ?? []).find((x: { date: string }) => x.date === d);
      const total = day?.totals?.cash ?? 0;
      setCash({ date: d, total, lines: day?.lines ?? 0 });
      setAmount(total > 0 ? String(total) : "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const amt = vndAmount(amount);
  const note = cashDepositNote(cash?.date ?? date);
  const payload = cash && amt ? buildVietQr({ amount: amt, note }) : null;

  return (
    <section className="max-w-xl rounded-lg border border-slate-200 bg-white">
      <h2 className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 text-sm font-semibold">
        <QrCode aria-hidden="true" className="size-4 text-sky-700" /> QR nộp tiền mặt trong ngày
      </h2>
      <div className="flex flex-wrap items-end gap-3 p-3">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-slate-700">Ngày</span>
          <input type="date" value={date} max={today} onChange={(e) => { setDate(e.target.value); setCash(null); }} className={input} />
        </label>
        <Button onClick={() => void load(date)} disabled={busy || !date} title="Lấy tổng tiền mặt của ngày từ Labcenter và tạo mã QR chuyển khoản">
          {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Banknote aria-hidden="true" />} Tạo QR
        </Button>
      </div>
      {error && <p role="alert" className="mx-3 mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
      {cash && (
        <div className="flex flex-col gap-3 px-3 pb-3 sm:flex-row sm:items-start">
          <div className="flex flex-col gap-2 text-sm sm:w-56">
            <p className="text-slate-600">Tiền mặt theo Labcenter: <b className="tabular-nums text-slate-900">{vnd(cash.total)}đ</b> <span className="text-slate-500">({cash.lines} đơn)</span></p>
            <label>
              <span className="mb-1 block font-medium text-slate-700">Số tiền nộp (đ)</span>
              <input inputMode="numeric" value={amount ? vnd(Number(amount.replace(/\D/g, "")) || 0) : ""} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
                className={`${input} w-full`} placeholder="0" />
            </label>
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-slate-600">
              <dt>Ngân hàng</dt><dd className="text-slate-900">{PHARMACY_ACCOUNT.bank}</dd>
              <dt>Số TK</dt><dd className="tabular-nums text-slate-900">{PHARMACY_ACCOUNT.account}</dd>
              <dt>Tên TK</dt><dd className="text-slate-900">{PHARMACY_ACCOUNT.name}</dd>
              <dt>Nội dung</dt><dd className="font-mono text-slate-900">{note}</dd>
            </dl>
          </div>
          {payload ? (
            <div className="flex flex-col items-center gap-1">
              <QRCodeSVG value={payload} size={300} level="M" marginSize={4} className="rounded border border-slate-200" title={`Chuyển ${vnd(amt!)}đ — ${note}`} />
              <p className="text-xs text-slate-500">Quét bằng app ngân hàng bất kỳ</p>
            </div>
          ) : (
            <p className="text-sm text-slate-600">{cash.total === 0 ? "Không có tiền mặt trong ngày này. Nhập số tiền nếu vẫn cần mã." : "Nhập số tiền để tạo mã."}</p>
          )}
        </div>
      )}
      <p className="flex items-start gap-1.5 border-t border-slate-100 px-3 py-2 text-xs text-amber-800">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        Trước khi dùng thật: quét thử mã và so số tài khoản, tên tài khoản app ngân hàng hiện ra với bảng trên.
      </p>
    </section>
  );
}
