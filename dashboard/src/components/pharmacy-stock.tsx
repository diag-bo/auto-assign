"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RegAudit } from "@/components/pharmacy-reg-audit";
import { matchesStock, type StockItem } from "@/lib/pharmacy-stock";

// /pharmacy → "Tồn kho": look up any KiotViet product. Read once when the tab first
// opens (live stock, not the morning copy), then searched here.

const num = (n: number) => n.toLocaleString("vi-VN");
const at = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
const Dash = () => <span className="text-slate-400">—</span>;

export function PharmacyStock() {
  const [data, setData] = useState<{ items: StockItem[]; read_at: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/pharmacy/products", { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setData(j);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const hits = useMemo(() => (data ? data.items.filter((i) => matchesStock(i, q)) : []), [data, q]);

  return (
    <>
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative block min-w-60 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Mã, tên, hoạt chất hoặc số đăng ký…" aria-label="Tìm sản phẩm"
            className="h-9 w-full rounded-md border border-slate-300 bg-white pl-8 pr-2.5 text-sm outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30" />
        </span>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <RefreshCw aria-hidden="true" />} Tải lại
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">Không đọc được KiotViet: {error}. Bấm Tải lại.</p>}
      {!data && busy && <p className="mt-3 flex items-center gap-2 text-sm text-slate-600"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Đang đọc KiotViet…</p>}
      {data && (
        <>
          <p className="mt-2 text-xs text-slate-600">{q.trim() ? `${num(hits.length)} / ` : ""}{num(data.items.length)} sản phẩm · tồn KiotViet lúc {at(data.read_at)}</p>
          {hits.length === 0 ? <p className="mt-2 text-sm text-slate-600">Không có sản phẩm nào khớp.</p> : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[46rem] text-left text-sm">
                <thead className="text-xs text-slate-600">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Mã</th><th className="py-1 pr-3 text-right font-medium">Tồn</th>
                    <th className="py-1 pr-3 font-medium">Tên</th><th className="py-1 pr-3 font-medium">Hoạt chất, hàm lượng</th>
                    <th className="py-1 pr-3 font-medium">Số đăng ký</th><th className="py-1 text-right font-medium">Giá bán</th>
                  </tr>
                </thead>
                <tbody>
                  {hits.map((i) => (
                    <tr key={i.code} className="border-t border-slate-100 align-top">
                      <td className="whitespace-nowrap py-1.5 pr-3 font-mono text-xs">{i.code}</td>
                      <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums">{i.onHand > 0 ? num(i.onHand) : <span className="font-medium text-red-800">{i.onHand < 0 ? num(i.onHand) : "Hết"}</span>}</td>
                      <td className="py-1.5 pr-3 font-medium">{i.name}{i.packaging && <span className="block text-xs font-normal text-slate-500">{i.packaging}</span>}</td>
                      <td className="max-w-80 break-words py-1.5 pr-3">{[i.ingredient, i.strength].filter(Boolean).join(" · ") || <Dash />}</td>
                      <td className="py-1.5 pr-3 font-mono text-xs">{i.regNo || <Dash />}</td>
                      <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{num(i.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
    {/* From the Danh mục tab, removed 2026-12-24 (user): this one already finds products. */}
    <RegAudit />
    </>
  );
}
