"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Calculator, Copy, LogOut, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LabcenterUser } from "@/components/labcenter-gate";
import { BUY_VAT_RATES, MARKUP_TIERS, priceFromQuote } from "@/lib/pharmacy-pricing";

// /pharmacy/gia — buying price + VAT in, Finance's selling price out. Nothing is
// fetched or saved: the rule lives in lib/pharmacy-pricing.ts.

const input = "h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-base outline-none focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const digits = (s: string) => s.replace(/[^\d]/g, "");
const grouped = (s: string) => (s ? Number(s).toLocaleString("vi-VN") : "");
const copy = (n: number) => navigator.clipboard.writeText(String(n)).then(() => toast.success(`Đã chép ${n}`), () => toast.error("Không chép được"));

function Choice<T extends string | number>({ name, value, options, onChange }: {
  name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label key={String(o.value)} className={`flex h-11 cursor-pointer items-center rounded-md border px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500/40 ${o.value === value ? "border-sky-600 bg-sky-50 font-semibold text-sky-900" : "border-slate-300 bg-white text-slate-700"}`}>
          <input type="radio" name={name} className="sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function PharmacyPriceCalc({ user, onLogout }: { user: LabcenterUser; onLogout: () => void }) {
  const [price, setPrice] = useState("");
  const [includesVat, setIncludesVat] = useState<"no" | "yes" | "">("");
  const [vat, setVat] = useState(0.05);
  const [units, setUnits] = useState("1");

  const r = useMemo(() => includesVat ? priceFromQuote({ price: Number(price), includesVat: includesVat === "yes", vat, units: Number(units) || 0 }) : null,
    [price, includesVat, vat, units]);
  const n = Number(units) || 1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="flex items-center justify-between gap-3 bg-slate-900 px-3 py-2 text-white sm:px-4">
        <h1 className="flex items-center gap-2 text-base font-semibold"><Calculator aria-hidden="true" className="size-5" /> Nhà thuốc Diag · Tính giá bán</h1>
        <Button variant="outline" size="sm" onClick={onLogout} title={`Đăng xuất ${user.email}`} className="h-9 border-slate-600 bg-transparent text-slate-200 hover:bg-slate-800 hover:text-white">
          <span className="hidden max-w-40 truncate sm:inline">{user.name || user.email}</span><LogOut aria-hidden="true" /><span className="sr-only">Đăng xuất</span>
        </Button>
      </header>

      <main className="mx-auto grid max-w-4xl gap-4 p-3 sm:p-4 md:grid-cols-2 md:items-start">
        <section className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4">
          <label className="text-sm font-medium text-slate-700">Giá mua của nhà cung cấp (đ)
            <input className={`${input} mt-1`} inputMode="numeric" autoFocus placeholder="179.400" value={grouped(price)} onChange={(e) => setPrice(digits(e.target.value))} />
          </label>

          <div className="text-sm font-medium text-slate-700">
            <p>Giá này đã gồm VAT chưa? *</p>
            <div className="mt-1">
              <Choice name="Giá mua đã gồm VAT chưa" value={includesVat} onChange={setIncludesVat}
                options={[{ value: "no", label: "Chưa gồm VAT" }, { value: "yes", label: "Đã gồm VAT" }]} />
            </div>
            <p className="mt-1 text-xs font-normal text-slate-500">Xem trên báo giá hoặc hoá đơn. Nếu đã gồm VAT, app trừ VAT ra trước khi tính.</p>
          </div>

          <div className="text-sm font-medium text-slate-700">
            <p>Thuế suất VAT</p>
            <div className="mt-1">
              <Choice name="Thuế suất VAT" value={vat} onChange={setVat}
                options={BUY_VAT_RATES.map((v) => ({ value: v, label: v === 0 ? "0% / KCT" : pct(v) }))} />
            </div>
            <p className="mt-1 text-xs font-normal text-slate-500">Thuốc thường 5%. Vật tư, dụng cụ y tế có thể 8% hoặc 10%.</p>
          </div>

          <label className="text-sm font-medium text-slate-700">Giá mua trên cho bao nhiêu đơn vị bán (viên, gói, chai…)?
            <input className={`${input} mt-1`} inputMode="numeric" value={units} onChange={(e) => setUnits(digits(e.target.value).slice(0, 5))} />
            <span className="mt-1 block text-xs font-normal text-slate-500">1 nếu giá trên là cho 1 viên. Hộp 3 vỉ x 10 viên mà báo giá theo hộp thì nhập 30.</span>
          </label>
        </section>

        <section aria-live="polite" className="rounded-lg border border-slate-200 bg-white p-4">
          {!includesVat ? (
            <p className="text-sm text-slate-500">Chọn “Chưa gồm VAT” hoặc “Đã gồm VAT” để tính.</p>
          ) : !r ? (
            <p className="text-sm text-slate-500">Nhập giá mua để tính.</p>
          ) : (
            <>
              <p className="text-sm text-slate-600">Giá bán lẻ 1 đơn vị (đã gồm VAT)</p>
              <p className="mt-1 flex items-center gap-3">
                <span className="text-3xl font-bold tabular-nums">{vnd(r.walkin)}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void copy(r.walkin)}><Copy aria-hidden="true" /> Chép</Button>
              </p>
              {n > 1 && <p className="mt-1 text-sm text-slate-700">Cả {n.toLocaleString("vi-VN")} đơn vị: <span className="font-semibold tabular-nums">{vnd(r.packWalkin)}</span></p>}

              {r.margin <= 0.005 && (
                <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span><b>{r.margin < 0 ? `Bán giá này là lỗ ${vnd(-r.profitPerUnit)} mỗi đơn vị.` : "Bán giá này gần như không có lãi."}</b> VAT lấy hết phần cộng thêm. Hỏi Tài chính trước khi nhập giá vào KiotViet.</span>
                </p>
              )}

              <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 border-t border-slate-200 pt-3 text-sm tabular-nums">
                <dt className="text-slate-600">Giá mua 1 đơn vị, chưa VAT</dt><dd className="text-right">{vnd(r.cost)}</dd>
                <dt className="text-slate-600">Cộng thêm theo quy tắc</dt><dd className="text-right">+{pct(r.markup)}</dd>
                <dt className="text-slate-600">Giá bán (đã gồm VAT)</dt><dd className="text-right font-semibold">{vnd(r.walkin)}</dd>
                <dt className="text-slate-600">− VAT nộp nhà nước ({pct(r.vat)})</dt><dd className="text-right">{vnd(r.tax)}</dd>
                <dt className="text-slate-600">= Nhà thuốc giữ lại</dt><dd className="text-right">{vnd(r.beforeTax)}</dd>
                <dt className="text-slate-600">− Giá mua chưa VAT</dt><dd className="text-right">{vnd(r.cost)}</dd>
                <dt className="font-medium">= Lãi gộp mỗi đơn vị</dt>
                <dd className={`text-right font-semibold ${r.profitPerUnit < 0 ? "text-red-700" : ""}`}>{vnd(r.profitPerUnit)} ({pct(r.margin)})</dd>
              </dl>
              <p className="mt-2 text-xs text-slate-500">VAT đầu vào được khấu trừ, nên lãi tính trên giá chưa VAT — đúng như cột GM của Tài chính.</p>
            </>
          )}
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-4 text-sm md:col-span-2">
          <h2 className="font-semibold">Quy tắc của Tài chính</h2>
          <p className="mt-1 text-slate-600">Giá bán (đã gồm VAT) = giá mua 1 đơn vị chưa VAT × (1 + phần cộng thêm), làm tròn đến đồng.</p>
          <table className="mt-2 w-full max-w-md text-left tabular-nums">
            <thead className="text-xs text-slate-500"><tr><th className="py-1">Giá mua 1 đơn vị, chưa VAT</th><th className="py-1 text-right">Cộng thêm</th><th className="py-1 text-right">Lãi gộp còn lại (VAT 5%)</th></tr></thead>
            <tbody>
              {MARKUP_TIERS.map((t, i) => {
                const from = i ? MARKUP_TIERS[i - 1].upTo : 0;
                const left = 1 - 1.05 / (1 + t.markup);
                return (
                  <tr key={t.upTo} className={`border-t border-slate-100 ${r && r.markup === t.markup ? "bg-sky-50 font-semibold" : ""}`}>
                    <td className="py-1">{t.upTo === Infinity ? `trên ${vnd(from)}` : from ? `${vnd(from)} – ${vnd(t.upTo)}` : `đến ${vnd(t.upTo)}`}</td>
                    <td className="py-1 text-right">{pct(t.markup)}</td>
                    <td className={`py-1 text-right ${left < 0.0005 ? "text-red-700" : ""}`}>{pct(Math.abs(left) < 0.0005 ? 0 : left)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </main>
    </div>
  );
}
