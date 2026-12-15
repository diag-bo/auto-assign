"use client";

import { Fragment, useCallback, useEffect, useMemo, useState, type SetStateAction } from "react";
import { toast } from "sonner";
import { Building2, CalendarClock, History, CircleCheck, Download, Info, Loader2, PackageCheck, PackageSearch, Link2, PackageX, Plus, RefreshCw, Search, ShoppingCart, Truck, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fold } from "@/lib/pharmacy-drugs";
import { COVER_WEEKS, MIN_WEEKS, REORDER_WEEKS, WINDOW_WEEKS, orderFileName, packLabel, stockWarnings, withPack, withSku, type MissingDrug, type OrderLine, type RestockLine } from "@/lib/pharmacy-restock";
import { vnDate, addDays } from "@/lib/time";
import type { OpenOrder, UnlinkedSku } from "@/app/api/pharmacy/restock/route";
import { adoptRestockDraft, cleanRestockDraft, emptyRestockDraft, mergeRestockDraft, type RestockDraft } from "@/lib/pharmacy-shared";
import { useSharedState } from "@/lib/use-shared-state";
import { SharedNote } from "@/components/shared-note";

// /pharmacy → "Đặt hàng" (#dat-hang, the first tab, 2026-12-11): what to order, by vendor.
// The draft starts EMPTY (user, 2026-12-11): drugs are put on it with "Thêm thuốc
// cần đặt" (any drug with a KiotViet product, any of its products), and the
// suggestions — the last 8 weeks of prescriptions against this morning's KiotViet
// stock (lib/pharmacy-restock.ts) — join it only when "Gợi ý theo đơn kê" is on.
// The draft (drugs, boxes, product picked) is SHARED by everyone until the order is
// made (user, 2026-12-14; lib/pharmacy-shared.ts) — the switch stays per person. Loaded on tab open and on "Tải lại" only. "Tạo phiếu đặt hàng" saves one order per vendor and downloads the day's
// sheet in Procurement's own layout ("Order thuoc final - request.xlsx"); the PO
// number they give each vendor's order is typed back here.

interface Vendor { id: number; code: string | null; name: string }
interface Data {
  lines: RestockLine[]; missing: MissingDrug[]; vendors: Vendor[]; orders: OpenOrder[]; unlinked?: UnlinkedSku[];
  rx_until: string | null; stock_day: string | null; stock_synced_at: string | null;
  rx_from: string | null; rx_days: number;
}

const RULE = `Đề xuất khi tồn + đang về còn dưới ${REORDER_WEEKS} tuần kê đơn; đặt đủ ${COVER_WEEKS} tuần, làm tròn lên cả hộp. `
  + `Kê đơn = ${WINDOW_WEEKS} tuần gần nhất. Thuốc kê trong ít hơn ${MIN_WEEKS} tuần không được đề xuất.`;
const DRAFT_KEY = "pharmacy-restock-draft-v1";   // the per-browser draft before 2026-12-14: joined in once, then removed
const SUGGEST_KEY = "pharmacy-restock-suggest-v1";
type Draft = RestockDraft;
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
  const [draft, setDraft, sync] = useSharedState<Draft>("restock-draft", {
    initial: emptyRestockDraft(), clean: cleanRestockDraft, merge: mergeRestockDraft,
    local: { key: DRAFT_KEY, adopt: adoptRestockDraft },
  });
  const { typed, added, sku: skuPick, pack: packPick } = draft;
  const part = <K extends keyof Draft>(k: K) => (f: SetStateAction<Draft[K]>) =>
    setDraft((d) => ({ ...d, [k]: typeof f === "function" ? (f as (v: Draft[K]) => Draft[K])(d[k]) : f }));
  const setTyped = part("typed"), setAdded = part("added"), setSkuPick = part("sku"), setPackPick = part("pack");
  const [suggest, setSuggest] = useState(() => typeof window !== "undefined" && localStorage.getItem(SUGGEST_KEY) === "1");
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
  useEffect(() => { try { localStorage.setItem(SUGGEST_KEY, suggest ? "1" : "0"); } catch { /* ignore */ } }, [suggest]);

  /** The line as it will be ordered: with the KiotViet product and the box picked for it. */
  const eff = useCallback((l: RestockLine) => {
    const x = skuPick[l.drug_id] ? withSku(l, skuPick[l.drug_id]) : l;
    const p = Number(packPick[l.drug_id]);
    return p > 0 ? withPack(x, p) : x;
  }, [skuPick, packPick]);
  /** Units per box unknown (KiotViet names several sizes or none): the line waits for a pick. */
  const needsPack = (l: RestockLine) => !l.unit_mismatch && !(l.per_box > 0);
  const boxesOf = (l: RestockLine) => {
    const t = typed[l.drug_id];
    if (t !== undefined) return Math.max(0, Math.floor(Number(t) || 0));
    return suggest || added.includes(l.drug_id) ? eff(l).suggest_boxes : 0;
  };
  const onDraft = useCallback((l: RestockLine) => {
    const t = typed[l.drug_id];
    const e = eff(l);
    return added.includes(l.drug_id) || (t !== undefined && Number(t) > 0)
      || (suggest && (e.suggest_boxes > 0 || (e.stocked && e.unit_mismatch && (e.weeks_left ?? Infinity) < REORDER_WEEKS)));
  }, [added, typed, suggest, eff]);

  // "Thêm thuốc cần đặt": every KiotViet product of every drug, by name, code or ingredient.
  const matches = useMemo(() => {
    const f = fold(q.trim());
    if (!data || f.length < 2) return [];
    const out: { line: RestockLine | null; unlinked?: UnlinkedSku; code: string; name: string; on_hand: number; packaging: string; there: boolean }[] = [];
    for (const l of data.lines) {
      for (const s of l.skus) {
        if (!fold(`${s.name} ${s.code} ${l.drug}`).includes(f)) continue;
        out.push({ line: l, code: s.code, name: s.name, on_hand: s.on_hand, packaging: s.packaging, there: onDraft(l) && eff(l).sku?.code === s.code });
      }
    }
    // KiotViet products on no drug yet: linked to Danh mục when picked.
    for (const u of data.unlinked ?? []) {
      if (!fold(`${u.name} ${u.code} ${u.active_element}`).includes(f)) continue;
      out.push({ line: null, unlinked: u, code: u.code, name: u.name, on_hand: u.on_hand, packaging: u.packaging, there: false });
    }
    return out.slice(0, 12);
  }, [data, q, onDraft, eff]);

  const linkAndAdd = async (u: UnlinkedSku) => {
    setBusy(`l:${u.kiotviet_id}`);
    try {
      const r = await api<{ drug_id: number; added: boolean }>("/api/pharmacy/restock", json("POST", { kiotviet_id: u.kiotviet_id }));
      const fresh = await api<Data>("/api/pharmacy/restock");
      setData(fresh);
      const l = fresh.lines.find((x) => x.drug_id === r.drug_id);
      if (!l) throw new Error(`Đã gắn ${u.code} nhưng chưa thấy trong danh sách, bấm Tải lại`);
      toast.success(`Đã gắn ${u.code} vào danh mục${r.added ? " (thuốc mới)" : ""}`);
      addLine(l, u.code);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  const addLine = (l: RestockLine, code: string) => {
    setAdded((a) => (a.includes(l.drug_id) ? a : [...a, l.drug_id]));
    setSkuPick((p) => {
      const next = { ...p };
      if (code === l.sku?.code) delete next[l.drug_id]; else next[l.drug_id] = code;
      return next;
    });
    setQ("");
    // The new line's box input, once it is drawn.
    setTimeout(() => document.getElementById(`restock-boxes-${l.drug_id}`)?.focus(), 50);
  };
  const removeLine = (id: number) => {
    setAdded((a) => a.filter((x) => x !== id));
    setTyped((t) => { const n = { ...t }; delete n[id]; return n; });
    setSkuPick((p) => { const n = { ...p }; delete n[id]; return n; });
  };

  // Vendor groups, most urgent first; drugs with no vendor in their own group on top.
  const groups = useMemo(() => {
    if (!data) return [];
    const shown = data.lines.filter(onDraft).map(eff);
    const by = new Map<number | null, RestockLine[]>();
    for (const l of shown) by.set(l.vendor_id, [...(by.get(l.vendor_id) ?? []), l]);
    return [...by.entries()]
      .map(([vendor, lines]) => ({ vendor, lines }))
      .sort((a, b) => (a.vendor === null ? -1 : b.vendor === null ? 1 : 0) || (a.lines[0].weeks_left ?? Infinity) - (b.lines[0].weeks_left ?? Infinity));
  }, [data, onDraft, eff]);

  const warnings = useMemo(() => (data ? stockWarnings(data.lines.map(eff)) : []), [data, eff]);
  const toOrder = data ? data.lines.filter((l) => eff(l).suggest_boxes > 0).length : 0;

  const setVendor = async (l: RestockLine, vendor: number | null) => {
    setBusy(`v:${l.drug_id}`);
    try {
      await api("/api/pharmacy/restock", json("PATCH", { drug_id: l.drug_id, vendor_id: vendor }));
      setData((d) => d && { ...d, lines: d.lines.map((x) => (x.drug_id === l.drug_id ? { ...x, vendor_id: vendor, vendor_guessed: false } : x)) });
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  const orderLines = (lines: RestockLine[]): OrderLine[] => lines
    .filter((l) => l.sku && boxesOf(l) > 0 && !needsPack(l))
    .map((l) => ({ drug_id: l.drug_id, sku_code: l.sku!.code, product: l.sku!.name, boxes: boxesOf(l), per_box: l.per_box, box_word: l.box_word, unit_cost: l.sku!.cost }));

  // Every line with a quantity and a vendor, one order per vendor, one sheet.
  const ready = useMemo(() => {
    if (!data) return { orders: [] as { vendor_id: number; lines: OrderLine[] }[], lines: 0, noVendor: 0, noPack: 0 };
    const by = new Map<number, OrderLine[]>();
    let noVendor = 0, noPack = 0;
    for (const l of data.lines.map(eff)) {
      if (l.sku && boxesOf(l) > 0 && needsPack(l)) { noPack++; continue; }
      const [ol] = orderLines([l]);
      if (!ol) continue;
      if (l.vendor_id === null) { noVendor++; continue; }
      by.set(l.vendor_id, [...(by.get(l.vendor_id) ?? []), ol]);
    }
    const orders = [...by.entries()].map(([vendor_id, lines]) => ({ vendor_id, lines }));
    return { orders, lines: orders.reduce((a, o) => a + o.lines.length, 0), noVendor, noPack };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, typed, added, suggest, eff]);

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
      setDraft(emptyRestockDraft());
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  const setStockOut = async (lineId: number, stockOut: boolean) => {
    try { await api("/api/pharmacy/orders", json("PATCH", { line_id: lineId, stock_out: stockOut })); await load(); refreshPast(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  const setPo = async (o: OpenOrder, po: string) => {
    if (po.trim() === (o.po_number ?? "")) return;
    try { await api("/api/pharmacy/orders", json("PATCH", { id: o.id, po_number: po })); toast.success(`Đã lưu PO ${o.supplier}`); await load(); refreshPast(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  // Every closed order, any age (user, 2026-12-14): read when the section opens.
  const [past, setPast] = useState<OpenOrder[] | "loading" | null>(null);
  const loadPast = useCallback(async () => {
    try { setPast((await api<{ orders: OpenOrder[] }>("/api/pharmacy/orders")).orders); }
    catch (e) { setPast(null); toast.error(e instanceof Error ? e.message : String(e)); }
  }, []);
  const refreshPast = () => { if (Array.isArray(past)) void loadPast(); };

  const closeOrder = async (o: OpenOrder, action: "received" | "cancelled") => {
    setBusy(`c:${o.id}`);
    try {
      await api("/api/pharmacy/orders", json("PATCH", { id: o.id, action }));
      toast.success(action === "received" ? `Đã nhận đơn ${o.supplier}` : `Đã huỷ đơn ${o.supplier}`);
      await load(); refreshPast();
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
          Kê đơn {data.rx_days > 0 ? `${day(data.rx_from)} → ${day(data.rx_until)}` : "chưa có"}
        </span>
        <label className="flex items-center gap-1.5 text-slate-700" title={RULE}>
          <input type="checkbox" checked={suggest} onChange={(e) => setSuggest(e.target.checked)} className="size-4 accent-sky-600" />
          Gợi ý theo đơn kê <span className="text-slate-500">({toOrder})</span> <Hint text={RULE} />
        </label>
        <SharedNote sync={sync} what="Phiếu đang soạn" migration="20261214100000_pharmacy_shared_state.sql" />
        <div className="ml-auto flex flex-wrap items-center gap-2">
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

      {/* Stock warning (user, 2026-12-11): shown whether suggestions are on or not. */}
      {warnings.length > 0 && (
        <details open className={`rounded-lg border bg-white ${warnings.some((w) => w.level === "out") ? "border-red-300" : "border-amber-300"}`}>
          <summary className={`flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm font-semibold ${warnings.some((w) => w.level === "out") ? "bg-red-50 text-red-950" : "bg-amber-50 text-amber-950"}`}>
            <PackageX aria-hidden="true" className="size-4" /> Sắp hết hàng ({warnings.length})
            <span className="font-normal">
              {(() => { const o = warnings.filter((w) => w.level === "out").length; return [o && `${o} hết`, warnings.length - o && `${warnings.length - o} còn dưới ${REORDER_WEEKS} tuần`].filter(Boolean).join(" · "); })()}
            </span>
            <Hint text={`Thuốc giữ trên kệ đã hết (tồn KiotViet sáng ${day(data.stock_day)} bằng 0), hoặc tồn + đang về đủ dưới ${REORDER_WEEKS} tuần kê đơn (${WINDOW_WEEKS} tuần gần nhất). Hiện cả khi tắt gợi ý.`} />
          </summary>
          <table className="w-full border-t border-slate-200 text-sm">
            <thead className="text-left text-xs text-slate-600">
              <tr><th className="px-3 py-1.5 font-medium">Thuốc</th><th className="px-2 py-1.5 text-right font-medium">Tồn</th><th className="px-2 py-1.5 text-right font-medium">Đang về</th><th className="px-2 py-1.5 font-medium">Còn</th><th className="px-2 py-1.5 font-medium">Nhà cung cấp</th><th className="px-3 py-1.5" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {warnings.map(({ line: l, level }) => {
                const there = onDraft(l);
                return (
                  <tr key={l.drug_id}>
                    <td className="px-3 py-1.5"><div className="font-medium">{l.sku?.name ?? l.drug}</div><div className="text-xs text-slate-500">{l.sku?.code} · {l.drug}</div></td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{level === "out" ? <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-900">Hết</span> : num(l.on_hand)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{l.on_order ? num(l.on_order) : "—"}</td>
                    <td className="px-2 py-1.5">{level === "out" && !l.lines ? <span className="text-xs text-slate-500">không kê 8 tuần</span> : <Left w={l.weeks_left} />}</td>
                    <td className="px-2 py-1.5 text-slate-600">{data.vendors.find((x) => x.id === l.vendor_id)?.name ?? "—"}</td>
                    <td className="px-3 py-1.5 text-right">
                      {there
                        ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CircleCheck aria-hidden="true" className="size-4" /> Trong phiếu</span>
                        : <Button size="sm" variant="outline" className="h-7" onClick={() => l.sku && addLine(l, l.sku.code)}><Plus aria-hidden="true" /> Thêm vào phiếu</Button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}

      {/* Any drug onto the draft: search every KiotViet product we have. */}
      <div className="relative max-w-xl">
        <label className="relative block">
          <Plus aria-hidden="true" className="pointer-events-none absolute left-2 top-2 size-4 text-sky-700" />
          <input className={`${input} w-full pl-8`} value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setQ(""); if (e.key === "Enter" && matches[0]) { e.preventDefault(); const m = matches[0]; if (m.line) addLine(m.line, m.code); else if (m.unlinked) void linkAndAdd(m.unlinked); } }}
            placeholder="Thêm thuốc cần đặt: tên, mã KiotViet hoặc hoạt chất…" aria-label="Thêm thuốc cần đặt" role="combobox" aria-expanded={matches.length > 0} aria-controls="restock-add-list" />
        </label>
        {q.trim().length >= 2 && (
          <ul id="restock-add-list" role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
            {matches.length === 0 && <li className="px-3 py-2 text-slate-500"><Search aria-hidden="true" className="mr-1 inline size-4" />Không có sản phẩm KiotViet khớp. Thuốc chưa có trên KiotViet: thêm ở tab Thuốc mới.</li>}
            {matches.map((m) => {
              if (!m.line && m.unlinked) {
                const u = m.unlinked;
                return (
                  <li key={m.code} role="option" aria-selected={false}>
                    <button type="button" disabled={busy === `l:${u.kiotviet_id}`} className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-sky-50 focus-visible:bg-sky-50 focus-visible:outline-none disabled:opacity-60" onClick={() => void linkAndAdd(u)}
                      title="Sản phẩm KiotViet chưa gắn thuốc trong Danh mục: bấm để gắn (theo hoạt chất + hàm lượng KiotViet) rồi thêm vào phiếu">
                      {busy === `l:${u.kiotviet_id}` ? <Loader2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" /> : <Link2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-700" />}
                      <span className="min-w-0">
                        <span className="font-medium">{u.name}</span> <span className="text-xs text-slate-500">{u.code}</span>
                        <span className="block text-xs text-slate-500">{[u.active_element, u.content].filter(Boolean).join(" ") || "—"}{u.packaging ? ` · ${u.packaging}` : ""} · tồn {num(u.on_hand)} · <span className="text-amber-800">chưa gắn danh mục, bấm để gắn</span></span>
                      </span>
                    </button>
                  </li>
                );
              }
              if (!m.line) return null;
              const line = m.line;
              const v = data.vendors.find((x) => x.id === line.vendor_id);
              return (
                <li key={m.code} role="option" aria-selected={false}>
                  <button type="button" className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-sky-50 focus-visible:bg-sky-50 focus-visible:outline-none" onClick={() => addLine(line, m.code)}>
                    {m.there ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Plus aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-sky-700" />}
                    <span className="min-w-0">
                      <span className="font-medium">{m.name}</span> <span className="text-xs text-slate-500">{m.code}</span>
                      <span className="block text-xs text-slate-500">{line.drug}{m.packaging ? ` · ${m.packaging}` : ""} · tồn {num(m.on_hand)}{v ? ` · ${v.name}` : ""}{m.there ? " · đã có trong phiếu" : ""}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* One button for the whole day's request. */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <Button disabled={!ready.lines || busy === "order"} onClick={() => void placeAll()} title="Lưu một đơn cho mỗi nhà cung cấp và tải sheet hôm nay theo mẫu Order thuoc">
          {busy === "order" ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <ShoppingCart aria-hidden="true" />} Tạo phiếu đặt hàng
        </Button>
        <span className="text-sm text-slate-600">{ready.lines ? `${ready.lines} thuốc · ${ready.orders.length} nhà cung cấp` : "Chưa có dòng nào có số lượng"}</span>
        {ready.noPack > 0 && <span className="flex items-center gap-1 text-sm text-amber-800"><TriangleAlert aria-hidden="true" className="size-4" /> {ready.noPack} dòng chưa chọn quy cách, không vào phiếu</span>}
        {ready.noVendor > 0 && <span className="flex items-center gap-1 text-sm text-amber-800"><TriangleAlert aria-hidden="true" className="size-4" /> {ready.noVendor} dòng chưa có nhà cung cấp, không vào phiếu</span>}
      </div>

      {/* What to order, by vendor. */}
      {groups.length === 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-6 text-sm text-slate-600">
          {suggest
            ? <><CircleCheck aria-hidden="true" className="size-4 text-emerald-600" /> Không có thuốc nào cần đặt lúc này. Thêm thuốc khác ở ô phía trên.</>
            : <><Plus aria-hidden="true" className="size-4 text-sky-700" /> Phiếu đang trống. Thêm thuốc ở ô phía trên, hoặc bật “Gợi ý theo đơn kê”.</>}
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
                    <th className="px-2 py-1.5 text-right font-medium">Kê / tuần <Hint text={`Trung bình theo tuần, ${WINDOW_WEEKS} tuần gần nhất, mọi đơn Labcenter`} /></th>
                    <th className="px-2 py-1.5 font-medium">Còn</th>
                    <th className="px-2 py-1.5 font-medium">Quy cách <Hint text="Hộp đặt từ nhà cung cấp. KiotViet ghi nhiều cỡ hộp (hoặc không ghi) thì chọn hoặc nhập số đơn vị / hộp; số viên trong phiếu tính theo đây." /></th>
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
                          <div className="flex items-start gap-1.5">
                            <span className="font-medium">{l.sku?.name ?? l.drug}</span>
                            {added.includes(l.drug_id) && <button type="button" className="ml-auto rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-red-700" title="Bỏ khỏi phiếu" aria-label={`Bỏ ${l.sku?.name ?? l.drug} khỏi phiếu`} onClick={() => removeLine(l.drug_id)}><X aria-hidden="true" className="size-4" /></button>}
                          </div>
                          {l.skus.length > 1
                            ? <select className="mt-0.5 h-6 max-w-full rounded border border-slate-200 bg-white text-xs text-slate-600" value={l.sku?.code ?? ""} aria-label={`Sản phẩm KiotViet cần đặt cho ${l.drug}`}
                                onChange={(e) => { setSkuPick((p) => ({ ...p, [l.drug_id]: e.target.value })); setPackPick((p) => { const n = { ...p }; delete n[l.drug_id]; return n; }); }}>
                                {l.skus.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name} (tồn {num(x.on_hand)})</option>)}
                              </select>
                            : null}
                          <div className="text-xs text-slate-500">{l.sku?.code} · {l.drug}</div>
                          {l.unit_mismatch && <div className="mt-0.5 flex items-center gap-1 text-xs text-amber-800"><TriangleAlert aria-hidden="true" className="size-3.5" /> KiotViet tính theo {unit}: tự nhập số cần đặt</div>}
                          {l.short > 0 && <div className="text-xs text-red-800" title="Số dòng kê đơn trong 8 tuần mà sáng hôm đó tồn kho không đủ">{l.short} đơn thiếu hàng / {l.lines} đơn</div>}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{num(l.on_hand)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{l.on_order ? num(l.on_order) : "—"}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{l.weekly ? num(l.weekly, 1) : "—"} <span className="text-xs text-slate-500">{unit}</span></td>
                        <td className="px-2 py-1.5"><Left w={l.weeks_left} /></td>
                        <td className="px-2 py-1.5">
                          <PackCell l={l} value={packPick[l.drug_id] ?? ""} onChange={(v) => setPackPick((p) => { const n = { ...p }; if (v) n[l.drug_id] = v; else delete n[l.drug_id]; return n; })} />
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <input id={`restock-boxes-${l.drug_id}`} className={`${input} w-16 text-right tabular-nums`} inputMode="numeric" aria-label={`Số ${l.box_word} cần đặt: ${l.sku?.name ?? l.drug}`}
                              value={typed[l.drug_id] ?? (boxes ? String(boxes) : "")} placeholder="0"
                              onChange={(e) => setTyped((t) => ({ ...t, [l.drug_id]: e.target.value.replace(/\D/g, "") }))} />
                            <span className="text-xs text-slate-600">{l.box_word}</span>
                          </div>
                          {boxes > 0 && l.per_box > 1 && <div className="mt-0.5 text-xs text-slate-500 tabular-nums">= {num(boxes * l.per_box)} {unit}</div>}
                          {boxes > 0 && needsPack(l) && <div className="mt-0.5 text-xs text-amber-800">chọn quy cách trước</div>}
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
            <Hint text={`Thuốc được kê trong ${WINDOW_WEEKS} tuần gần nhất mà nhà thuốc chưa có sản phẩm KiotViet hoặc chỉ mua khi có đơn. Thêm sản phẩm ở tab Nhập thuốc mới.`} />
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

      <details className="rounded-lg border border-slate-200 bg-white" onToggle={(e) => { if (e.currentTarget.open && past === null) { setPast("loading"); void loadPast(); } }}>
        <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold">
          <History aria-hidden="true" className="size-4 text-slate-500" /> Đơn đã đặt trước đây
          {Array.isArray(past) && <span className="font-normal text-slate-500">({past.length})</span>}
          <Hint text="Đơn đã nhận hoặc đã huỷ, mọi ngày, mới nhất trước. Mở từng đơn để xem các dòng; Excel tải lại phiếu của ngày đó." />
        </summary>
        {past === "loading" && <p className="flex items-center gap-2 border-t border-slate-200 px-3 py-2 text-sm text-slate-600"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}
        {Array.isArray(past) && past.length === 0 && <p className="border-t border-slate-200 px-3 py-2 text-sm text-slate-600">Chưa có đơn nào đã nhận hoặc đã huỷ.</p>}
        {Array.isArray(past) && byDay(past).map(([d, list]) => (
          <div key={d} className="border-t border-slate-200">
            <div className="flex items-center gap-2 px-3 pt-2 text-xs font-medium text-slate-600">
              Phiếu {day(d)}
              <Button size="sm" variant="outline" className="h-7" onClick={() => void downloadSheet(d).catch((e) => toast.error(String(e instanceof Error ? e.message : e)))}><Download aria-hidden="true" /> Excel</Button>
            </div>
            <ul className="divide-y divide-slate-100">
              {list.map((o) => <OrderItem key={`${o.id}:${o.po_number}`} o={o} busy={false} onClose={closeOrder} onPo={setPo} onStockOut={setStockOut} />)}
            </ul>
          </div>
        ))}
      </details>
    </div>
  );
}

/** "Quy cách": the box this line is ordered in. One size in KiotViet's packaging =
 *  shown and kept; several = a pick list (none guessed); none = type the units in
 *  one box. "Khác…" types one anyway. A product KiotViet counts in boxes is one
 *  unit a box, so nothing to pick. */
function PackCell({ l, value, onChange }: { l: RestockLine; value: string; onChange: (v: string) => void }) {
  const [other, setOther] = useState(false);
  if (l.unit_mismatch) return <span className="text-xs text-slate-600">{packLabel(l) || "—"}</span>;
  const sizes = l.packs.filter((p, i, a) => a.findIndex((x) => x.n === p.n) === i);
  const picked = sizes.find((p) => p.n === l.per_box);
  const typing = other || sizes.length === 0 || (value !== "" && !picked);
  const missing = !(l.per_box > 0);
  const unit = l.sku?.unit?.trim().toLowerCase() || "đv";
  if (typing) {
    return (
      <div className="flex items-center gap-1">
        <input className={`${input} w-16 text-right tabular-nums ${missing ? "border-amber-400 bg-amber-50" : ""}`} inputMode="numeric" placeholder="?" value={value}
          aria-label={`Số ${unit} trong một ${l.box_word}: ${l.sku?.name ?? l.drug}`}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))} />
        <span className="whitespace-nowrap text-xs text-slate-600">{unit} / {l.box_word}</span>
        {sizes.length > 0 && <button type="button" className="text-xs text-sky-700 underline" onClick={() => { setOther(false); onChange(""); }}>chọn</button>}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
    <select className={`${input} w-48 ${missing ? "border-amber-400 bg-amber-50 text-amber-950" : ""}`} value={picked ? String(picked.n) : ""}
      aria-label={`Quy cách đặt: ${l.sku?.name ?? l.drug}`}
      onChange={(e) => { if (e.target.value === "other") { setOther(true); onChange(""); } else onChange(e.target.value); }}>
      {!picked && <option value="">— Chọn hộp —</option>}
      {sizes.map((p) => <option key={p.n} value={String(p.n)}>{p.label}</option>)}
      <option value="other">Khác…</option>
    </select>
    {l.pack_saved && value === "" && <Hint text="Hộp đã chọn khi tạo thuốc này ở Thuốc mới. Đổi được nếu đặt hộp khác." />}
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
      {o.status === "received" && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 text-xs font-medium text-emerald-800"><PackageCheck aria-hidden="true" className="size-3.5" /> Đã nhận</span>}
      {o.status === "cancelled" && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 text-xs font-medium text-slate-700"><X aria-hidden="true" className="size-3.5" /> Đã huỷ</span>}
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
