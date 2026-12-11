"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Building2, CalendarClock, CircleCheck, Download, Info, Loader2, PackageCheck, PackageSearch, RefreshCw, Search, ShoppingCart, Truck, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fold } from "@/lib/pharmacy-drugs";
import { COVER_WEEKS, DEMAND_FROM, MIN_WEEKS, REORDER_WEEKS, WINDOW_WEEKS, lineValue, orderFileName, type MissingDrug, type OrderLine, type RestockLine } from "@/lib/pharmacy-restock";
import { vnDate, addDays } from "@/lib/time";
import type { OpenOrder } from "@/app/api/pharmacy/restock/route";

// /pharmacy → "Đặt hàng" (#dat-hang, the first tab, 2026-12-11): what to order, by vendor.
// Suggestions come from the last 8 weeks of prescriptions against this morning's
// KiotViet stock (lib/pharmacy-restock.ts). Loaded on tab open and on "Tải lại"
// only. "Tạo phiếu đặt hàng" saves one order per vendor and downloads the day's
// sheet in Procurement's own layout ("Order thuoc final - request.xlsx"); the PO
// number they give each vendor's order is typed back here.

interface Vendor { id: number; code: string | null; name: string }
interface Data {
  lines: RestockLine[]; missing: MissingDrug[]; vendors: Vendor[]; orders: OpenOrder[];
  rx_until: string | null; stock_day: string | null; stock_synced_at: string | null;
  rx_from: string | null; rx_days: number;
}

const RULE = `Đề xuất khi tồn + đang về còn dưới ${REORDER_WEEKS} tuần kê đơn; đặt đủ ${COVER_WEEKS} tuần, làm tròn lên cả hộp. `
  + `Kê đơn = tối đa ${WINDOW_WEEKS} tuần gần nhất, chỉ tính từ ${DEMAND_FROM.slice(8, 10)}/${DEMAND_FROM.slice(5, 7)}. Thuốc kê trong ít hơn ${MIN_WEEKS} tuần không được đề xuất.`;
const POLICY: Record<string, string> = { stock: "Giữ trong kho (chưa có trên KiotViet)", on_demand: "Mua khi có đơn", candidate: "Ứng viên nhập mới" };
const input = "h-8 rounded-md border border-slate-300 bg-white px-2 text-sm outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const num = (v: number, d = 0) => v.toLocaleString("vi-VN", { maximumFractionDigits: d });
const day = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");

function Hint({ text }: { text: string }) {
  return (
    <span title={text} className="inline-flex cursor-help align-middle text-slate-400 hover:text-slate-600">
      <Info aria-hidden="true" className="size-3.5" /><span className="sr-only">{text}</span>
    </span>
  );
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { body, status: res.status });
  return body as T;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function downloadSheet(date: string) {
  const res = await fetch(`/api/pharmacy/orders/file?date=${date}`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Lỗi ${res.status}`);
  const cd = res.headers.get("content-disposition") ?? "";
  const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = m ? decodeURIComponent(m[1]) : orderFileName(date); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Weeks of stock left, as a coloured chip. */
function Left({ w }: { w: number | null }) {
  if (w === null) return <span className="text-slate-400">—</span>;
  const tone = w < 1 ? "bg-red-100 text-red-900" : w < REORDER_WEEKS ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700";
  return <span className={`rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${tone}`}>{w >= 52 ? "> 1 năm" : `${num(w, 1)} tuần`}</span>;
}

export function PharmacyRestock() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [migration, setMigration] = useState(false);
  const [loading, setLoading] = useState(false);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [all, setAll] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setData(await api<Data>("/api/pharmacy/restock")); setMigration(false); }
    catch (e) {
      setMigration(!!(e as { body?: { needs_migration?: boolean } }).body?.needs_migration);
      setError(e instanceof Error ? e.message : String(e));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const boxesOf = (l: RestockLine) => {
    const t = typed[l.drug_id];
    return t === undefined ? l.suggest_boxes : Math.max(0, Math.floor(Number(t) || 0));
  };

  // Vendor groups, most urgent first; drugs with no vendor in their own group on top.
  const groups = useMemo(() => {
    if (!data) return [];
    const f = fold(q.trim());
    const shown = data.lines.filter((l) => {
      if (f && !fold(`${l.drug} ${l.sku?.name ?? ""} ${l.sku?.code ?? ""}`).includes(f)) return false;
      const t = typed[l.drug_id];
      return all || l.suggest_boxes > 0 || (t !== undefined && Number(t) > 0) || (l.unit_mismatch && (l.weeks_left ?? Infinity) < REORDER_WEEKS);
    });
    const by = new Map<number | null, RestockLine[]>();
    for (const l of shown) by.set(l.vendor_id, [...(by.get(l.vendor_id) ?? []), l]);
    return [...by.entries()]
      .map(([vendor, lines]) => ({ vendor, lines }))
      .sort((a, b) => (a.vendor === null ? -1 : b.vendor === null ? 1 : 0) || (a.lines[0].weeks_left ?? Infinity) - (b.lines[0].weeks_left ?? Infinity));
  }, [data, q, all, typed]);

  const toOrder = data ? data.lines.filter((l) => l.suggest_boxes > 0).length : 0;

  const setVendor = async (l: RestockLine, vendor: number | null) => {
    setBusy(`v:${l.drug_id}`);
    try {
      await api("/api/pharmacy/restock", json("PATCH", { drug_id: l.drug_id, vendor_id: vendor }));
      setData((d) => d && { ...d, lines: d.lines.map((x) => (x.drug_id === l.drug_id ? { ...x, vendor_id: vendor, vendor_guessed: false } : x)) });
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  const orderLines = (lines: RestockLine[]): OrderLine[] => lines
    .filter((l) => l.sku && boxesOf(l) > 0)
    .map((l) => ({ drug_id: l.drug_id, sku_code: l.sku!.code, product: l.sku!.name, boxes: boxesOf(l), per_box: l.per_box, box_word: l.box_word, unit_cost: l.sku!.cost }));

  // Every line with a quantity and a vendor, one order per vendor, one sheet.
  const ready = useMemo(() => {
    if (!data) return { orders: [] as { vendor_id: number; lines: OrderLine[] }[], lines: 0, noVendor: 0, value: 0 };
    const by = new Map<number, OrderLine[]>();
    let noVendor = 0;
    for (const l of data.lines) {
      const [ol] = orderLines([l]);
      if (!ol) continue;
      if (l.vendor_id === null) { noVendor++; continue; }
      by.set(l.vendor_id, [...(by.get(l.vendor_id) ?? []), ol]);
    }
    const orders = [...by.entries()].map(([vendor_id, lines]) => ({ vendor_id, lines }));
    const value = orders.reduce((a, o) => a + o.lines.reduce((b, l) => b + lineValue(l), 0), 0);
    return { orders, lines: orders.reduce((a, o) => a + o.lines.length, 0), noVendor, value };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, typed]);

  const placeAll = async () => {
    if (!data || !ready.lines) return;
    setBusy("order");
    try {
      // A vendor only guessed from an import batch is kept from now on.
      for (const l of data.lines.filter((x) => x.vendor_guessed && x.vendor_id !== null && boxesOf(x) > 0)) {
        await api("/api/pharmacy/restock", json("PATCH", { drug_id: l.drug_id, vendor_id: l.vendor_id }));
      }
      const { date } = await api<{ ids: number[]; date: string }>("/api/pharmacy/orders", json("POST", { orders: ready.orders }));
      toast.success(`Đã lưu phiếu ${ready.lines} thuốc, ${ready.orders.length} nhà cung cấp`);
      await downloadSheet(date).catch((e) => toast.error(`Đã lưu phiếu nhưng chưa tải được file: ${e instanceof Error ? e.message : e}`));
      setTyped({});
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  const setStockOut = async (lineId: number, stockOut: boolean) => {
    try { await api("/api/pharmacy/orders", json("PATCH", { line_id: lineId, stock_out: stockOut })); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  const setPo = async (o: OpenOrder, po: string) => {
    if (po.trim() === (o.po_number ?? "")) return;
    try { await api("/api/pharmacy/orders", json("PATCH", { id: o.id, po_number: po })); toast.success(`Đã lưu PO ${o.supplier}`); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  const closeOrder = async (o: OpenOrder, action: "received" | "cancelled") => {
    setBusy(`c:${o.id}`);
    try {
      await api("/api/pharmacy/orders", json("PATCH", { id: o.id, action }));
      toast.success(action === "received" ? `Đã nhận đơn ${o.supplier}` : `Đã huỷ đơn ${o.supplier}`);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  if (migration) {
    return (
      <div role="alert" className="max-w-2xl rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="flex items-center gap-2 font-semibold"><TriangleAlert aria-hidden="true" className="size-4" /> Tab Đặt hàng cần một bản cập nhật cơ sở dữ liệu</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Mở <a className="font-medium text-sky-800 underline" target="_blank" rel="noreferrer" href="https://github.com/diag-bo/auto-assign/blob/master/supabase/pharmacy/migrations/20261211090000_pharmacy_restock.sql">tệp cập nhật</a>, bấm biểu tượng chép (Copy raw file).</li>
          <li>Mở <a className="font-medium text-sky-800 underline" target="_blank" rel="noreferrer" href="https://supabase.com/dashboard/project/cuwzbfeneiltjxzspdtn/sql/new">SQL Editor của Supabase nhà thuốc</a>, dán vào, bấm Run.</li>
          <li>Quay lại đây, bấm Tải lại.</li>
        </ol>
        <Button className="mt-3" size="sm" variant="outline" onClick={() => void load()}><RefreshCw aria-hidden="true" /> Tải lại</Button>
      </div>
    );
  }
  if (error && !data) return <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">Không tải được: {error}. <button className="underline" onClick={() => void load()}>Thử lại</button></p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 motion-safe:animate-spin" /> Đang tải…</p>;

  const today = vnDate();
  const staleStock = !data.stock_day || data.stock_day < today;
  const staleRx = !data.rx_until || data.rx_until < addDays(today, -2);
  const open = data.orders.filter((o) => o.status === "ordered");
  const received = data.orders.filter((o) => o.status === "received");

  return (
    <div className="space-y-4">
      {/* How fresh the numbers are, and the rule. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className={`flex items-center gap-1.5 ${staleStock ? "font-medium text-amber-800" : "text-slate-600"}`} title="Tồn kho KiotViet được lưu mỗi sáng trước giờ mở cửa">
          {staleStock ? <TriangleAlert aria-hidden="true" className="size-4" /> : <PackageCheck aria-hidden="true" className="size-4 text-slate-400" />}
          Tồn kho sáng {day(data.stock_day)}
        </span>
        <span className={`flex items-center gap-1.5 ${staleRx ? "font-medium text-amber-800" : "text-slate-600"}`} title="Đơn thuốc Labcenter được lưu mỗi sáng (ngày hôm trước)">
          {staleRx ? <TriangleAlert aria-hidden="true" className="size-4" /> : <CalendarClock aria-hidden="true" className="size-4 text-slate-400" />}
          Kê đơn {data.rx_days > 0 ? `${day(data.rx_from)} → ${day(data.rx_until)}` : `từ ${day(DEMAND_FROM)} (chưa có)`}
        </span>
        <span className="flex items-center gap-1 text-slate-600"><ShoppingCart aria-hidden="true" className="size-4 text-slate-400" /> {toOrder} thuốc nên đặt <Hint text={RULE} /></span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2 top-2 size-4 text-slate-400" />
            <input className={`${input} w-56 pl-7`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm thuốc…" aria-label="Tìm thuốc" />
          </label>
          <label className="flex items-center gap-1.5 text-slate-700">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="size-4 accent-sky-600" /> Hiện cả thuốc còn đủ
          </label>
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <RefreshCw aria-hidden="true" />} Tải lại
          </Button>
        </div>
      </div>

      {/* Orders on their way, by order day = one sheet of Procurement's file. */}
      {open.length > 0 && (
        <section className="rounded-lg border border-sky-200 bg-sky-50/50">
          <h2 className="flex items-center gap-2 px-3 py-2 text-sm font-semibold"><Truck aria-hidden="true" className="size-4 text-sky-700" /> Đơn đang chờ hàng ({open.length})</h2>
          {byDay(open).map(([d, list]) => (
            <div key={d} className="border-t border-sky-100">
              <div className="flex items-center gap-2 px-3 pt-2 text-xs font-medium text-slate-600">
                Phiếu {day(d)}
                <Button size="sm" variant="outline" className="h-7" onClick={() => void downloadSheet(d).catch((e) => toast.error(String(e instanceof Error ? e.message : e)))}><Download aria-hidden="true" /> Excel</Button>
              </div>
              <ul className="divide-y divide-sky-100">
                {list.map((o) => <OrderItem key={`${o.id}:${o.po_number}`} o={o} busy={busy === `c:${o.id}`} onClose={closeOrder} onPo={setPo} onStockOut={setStockOut} />)}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* One button for the whole day's request. */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <Button disabled={!ready.lines || busy === "order"} onClick={() => void placeAll()} title="Lưu một đơn cho mỗi nhà cung cấp và tải sheet hôm nay theo mẫu Order thuoc">
          {busy === "order" ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <ShoppingCart aria-hidden="true" />} Tạo phiếu đặt hàng
        </Button>
        <span className="text-sm text-slate-600">{ready.lines ? `${ready.lines} thuốc · ${ready.orders.length} nhà cung cấp${ready.value ? ` · ≈ ${num(ready.value)} đ` : ""}` : "Chưa có dòng nào có số lượng"}</span>
        {ready.noVendor > 0 && <span className="flex items-center gap-1 text-sm text-amber-800"><TriangleAlert aria-hidden="true" className="size-4" /> {ready.noVendor} dòng chưa có nhà cung cấp, không vào phiếu</span>}
      </div>

      {/* What to order, by vendor. */}
      {groups.length === 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-6 text-sm text-slate-600">
          <CircleCheck aria-hidden="true" className="size-4 text-emerald-600" /> {q ? "Không có thuốc khớp."
            : data.rx_days < MIN_WEEKS * 7 ? `Đang gom đơn kê từ ${day(DEMAND_FROM)}: đề xuất sẽ có khi đủ ${MIN_WEEKS} tuần. Bật “Hiện cả thuốc còn đủ” để tự nhập số cần đặt.`
            : "Không có thuốc nào cần đặt lúc này."}
        </p>
      )}
      {groups.map(({ vendor, lines }) => {
        const v = data.vendors.find((x) => x.id === vendor);
        return (
          <section key={vendor ?? "none"} className={`overflow-hidden rounded-lg border bg-white ${vendor === null ? "border-amber-300" : "border-slate-200"}`}>
            <header className={`flex flex-wrap items-center gap-2 px-3 py-2 ${vendor === null ? "bg-amber-50" : "bg-slate-50"}`}>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                {vendor === null ? <TriangleAlert aria-hidden="true" className="size-4 text-amber-600" /> : <Building2 aria-hidden="true" className="size-4 text-sky-700" />}
                {vendor === null ? "Chưa chọn nhà cung cấp" : v?.name ?? `#${vendor}`}
                {v?.code && <span className="font-normal text-slate-500">{v.code}</span>}
                <span className="font-normal text-slate-500">· {lines.length} thuốc</span>
                {(() => { const v = orderLines(lines).reduce((a, l) => a + lineValue(l), 0); return v > 0 && <span className="font-normal text-slate-600" title="Ước tính theo giá vốn KiotViet gần nhất">· ≈ {num(v)} đ</span>; })()}
              </h2>
              {vendor === null && <span className="text-xs text-amber-900">Chọn nhà cung cấp ở từng dòng — lần sau sẽ nhớ.</span>}
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-sm">
                <thead className="border-y border-slate-200 text-left text-xs text-slate-600">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Thuốc</th>
                    <th className="px-2 py-1.5 text-right font-medium">Tồn</th>
                    <th className="px-2 py-1.5 text-right font-medium">Đang về</th>
                    <th className="px-2 py-1.5 text-right font-medium">Kê / tuần <Hint text={`Trung bình theo tuần, tối đa ${WINDOW_WEEKS} tuần gần nhất, từ ${day(DEMAND_FROM)}, mọi đơn Labcenter`} /></th>
                    <th className="px-2 py-1.5 font-medium">Còn</th>
                    <th className="px-2 py-1.5 font-medium">Đặt</th>
                    <th className="px-3 py-1.5 font-medium">Nhà cung cấp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((l) => {
                    const unit = l.sku?.unit || "đv";
                    const boxes = boxesOf(l);
                    return (
                      <tr key={l.drug_id} className="align-top">
                        <td className="px-3 py-1.5">
                          <div className="font-medium">{l.sku?.name ?? l.drug}</div>
                          <div className="text-xs text-slate-500">{l.sku?.code} · {l.drug}{l.sku?.packaging ? ` · ${l.sku.packaging}` : ""}</div>
                          {l.unit_mismatch && <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-800"><TriangleAlert aria-hidden="true" className="size-3.5" /> KiotViet tính theo {unit}: tự nhập số cần đặt</div>}
                          {l.short > 0 && <div className="text-xs text-red-800" title="Số dòng kê đơn trong 8 tuần mà sáng hôm đó tồn kho không đủ">{l.short} đơn thiếu hàng / {l.lines} đơn</div>}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{num(l.on_hand)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{l.on_order ? num(l.on_order) : "—"}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{l.weekly ? num(l.weekly, 1) : "—"} <span className="text-xs text-slate-500">{unit}</span></td>
                        <td className="px-2 py-1.5"><Left w={l.weeks_left} /></td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <input className={`${input} w-16 text-right tabular-nums`} inputMode="numeric" aria-label={`Số ${l.box_word} cần đặt: ${l.sku?.name ?? l.drug}`}
                              value={typed[l.drug_id] ?? (l.suggest_boxes ? String(l.suggest_boxes) : "")} placeholder="0"
                              onChange={(e) => setTyped((t) => ({ ...t, [l.drug_id]: e.target.value.replace(/\D/g, "") }))} />
                            <span className="text-xs text-slate-600">{l.box_word}</span>
                          </div>
                          {boxes > 0 && l.per_box > 1 && <div className="mt-0.5 text-xs text-slate-500 tabular-nums">= {num(boxes * l.per_box)} {unit}</div>}
                        </td>
                        <td className="px-3 py-1.5">
                          <select className={`${input} w-56`} value={l.vendor_id ?? ""} disabled={busy === `v:${l.drug_id}`} aria-label={`Nhà cung cấp của ${l.sku?.name ?? l.drug}`}
                            onChange={(e) => void setVendor(l, e.target.value ? Number(e.target.value) : null)}>
                            <option value="">— Chọn —</option>
                            {data.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                          {l.vendor_guessed && <div className="mt-0.5 text-xs text-slate-500" title="Lấy từ lô Nhập thuốc mới; được lưu khi đặt hàng hoặc khi chọn lại">theo lô nhập thuốc</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {/* Prescribed, not on the shelf: what keeps the fill rate down. */}
      {data.missing.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold">
            <PackageSearch aria-hidden="true" className="size-4 text-sky-700" /> Kê nhiều nhưng chưa có trên kệ <span className="font-normal text-slate-500">({data.missing.length})</span>
            <Hint text={`Thuốc được kê từ ${day(DEMAND_FROM)} (tối đa ${WINDOW_WEEKS} tuần) mà nhà thuốc chưa có sản phẩm KiotViet hoặc chỉ mua khi có đơn. Thêm sản phẩm ở tab Nhập thuốc mới.`} />
          </summary>
          <table className="w-full border-t border-slate-200 text-sm">
            <thead className="text-left text-xs text-slate-600"><tr><th className="px-3 py-1.5 font-medium">Thuốc</th><th className="px-2 py-1.5 font-medium">Hiện tại</th><th className="px-2 py-1.5 text-right font-medium">Dòng kê</th><th className="px-3 py-1.5 text-right font-medium">Số lượng</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.missing.map((m) => (
                <tr key={m.drug_id}>
                  <td className="px-3 py-1.5"><div className="font-medium">{m.drug}</div>{m.proposed_product && <div className="text-xs text-slate-500">{m.proposed_product}</div>}</td>
                  <td className="px-2 py-1.5 text-slate-600">{POLICY[m.stock_policy] ?? m.stock_policy}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{num(m.lines)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{num(m.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {received.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold"><PackageCheck aria-hidden="true" className="size-4 text-emerald-600" /> Đã nhận 14 ngày qua <span className="font-normal text-slate-500">({received.length})</span></summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-200">
            {received.map((o) => <OrderItem key={`${o.id}:${o.po_number}`} o={o} busy={false} onClose={closeOrder} onPo={setPo} onStockOut={setStockOut} />)}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Orders by order day, newest first. */
function byDay(orders: OpenOrder[]): [string, OpenOrder[]][] {
  const m = new Map<string, OpenOrder[]>();
  for (const o of orders) m.set(o.ordered_on, [...(m.get(o.ordered_on) ?? []), o]);
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

function OrderItem({ o, busy, onClose, onPo, onStockOut }: { o: OpenOrder; busy: boolean; onClose: (o: OpenOrder, a: "received" | "cancelled") => void; onPo: (o: OpenOrder, po: string) => void; onStockOut: (lineId: number, stockOut: boolean) => void }) {
  const [confirm, setConfirm] = useState(false);
  const [po, setPo] = useState(o.po_number ?? "");
  const isOpen = o.status === "ordered";
  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
      <span className="font-medium">{o.supplier}</span>
      <span className="text-slate-500">đặt {day(o.ordered_on)}{o.received_on ? ` · nhận ${day(o.received_on)}` : ""} · {o.lines.length} dòng{o.created_by ? ` · ${o.created_by}` : ""}</span>
      <input className={`${input} w-32`} value={po} placeholder="Số PO" aria-label={`Số PO của đơn ${o.supplier}`} title="Số PO Procurement tạo cho đơn này (cột MÃ). Lưu khi nhấn Enter hoặc rời ô."
        onChange={(e) => setPo(e.target.value)} onBlur={() => onPo(o, po)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      <div className="ml-auto flex flex-wrap gap-1.5">
        {isOpen && (
          <Fragment>
            <Button size="sm" disabled={busy} onClick={() => onClose(o, "received")} title="Hàng đã về và đã nhập vào KiotViet"><PackageCheck aria-hidden="true" /> Đã nhận</Button>
            {confirm
              ? <Button size="sm" variant="destructive" disabled={busy} onClick={() => onClose(o, "cancelled")}><X aria-hidden="true" /> Huỷ thật</Button>
              : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(true)} title="Nhà cung cấp hết hàng hoặc không đặt nữa"><X aria-hidden="true" /> Huỷ đơn</Button>}
          </Fragment>
        )}
      </div>
      <details className="basis-full text-xs text-slate-600">
        <summary className="cursor-pointer">Xem {o.lines.length} dòng</summary>
        <ul className="mt-1 space-y-0.5 pl-1">{o.lines.map((l) => {
          const out = l.line_status === "stock_out";
          return (
            <li key={l.id} className="flex flex-wrap items-center gap-2">
              <span className={out ? "text-slate-400 line-through" : ""}>{l.sku_code} {l.product} — {Number(l.boxes) || l.quantity} {l.box_word || "hộp"}</span>
              {isOpen && (
                <button type="button" className="rounded px-1 text-xs text-sky-800 underline hover:bg-sky-50" onClick={() => onStockOut(l.id, !out)}
                  title={out ? "Nhà cung cấp giao được: tính lại là đang về" : "Nhà cung cấp hết hàng: thuốc này sẽ được đề xuất lại để đặt nơi khác"}>{out ? "Hoàn tác" : "Hết hàng"}</button>
              )}
              {out && <span className="text-xs font-medium text-amber-800">Hết hàng</span>}
            </li>
          );
        })}</ul>
      </details>
    </li>
  );
}
