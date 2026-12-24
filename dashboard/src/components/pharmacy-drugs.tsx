"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, BookmarkPlus, BookOpen, Boxes, Building2, Camera, FileSpreadsheet, Info, Link2, Loader2, PackagePlus, RefreshCw, Search, ShoppingCart, Stethoscope, Store, TriangleAlert, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cleanIngredient, cleanStrength, matchesDrug, type DrugRow, type StockPolicy } from "@/lib/pharmacy-drugs";
import { codePrefix, isCleanCode } from "@/lib/pharmacy-pricing";
import { DavRefresh } from "@/components/pharmacy-dav-registry";
import { PharmacyImport, type RowSeed } from "@/components/pharmacy-import";
import { PharmacyVendors } from "@/components/pharmacy-vendors";
import { PharmacyBoxPhotos } from "@/components/pharmacy-box-photos";
import { PharmacyRevenue } from "@/components/pharmacy-revenue";
import { PharmacyRestock } from "@/components/pharmacy-restock";
import { PharmacyStock } from "@/components/pharmacy-stock";
import { RegAudit } from "@/components/pharmacy-reg-audit";
import type { SkuCode, UnmappedName, UnmappedSku } from "@/app/api/pharmacy/drugs/route";

// /pharmacy, signed in: three tabs, one per job — new drugs to KiotViet + ERP +
// Danh mục (PharmacyImport), names and KiotViet products still pointing at no drug,
// and the catalogue itself. The one-drug tab was removed (user, 2026-12-10): a batch
// of one row does the same, price included.

// One tab per job, named for the job rather than the data.
type Tab = "dat-hang" | "ton-kho" | "nhap" | "gan" | "danh-muc" | "ncc" | "chup-hop" | "doanh-thu";
const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  // Đặt hàng first, Thuốc mới its own tab after it (user, 2026-12-11).
  { id: "dat-hang", label: "Đặt hàng", icon: ShoppingCart },
  { id: "ton-kho", label: "Tồn kho", icon: Boxes },
  { id: "nhap", label: "Thuốc mới", icon: PackagePlus },
  { id: "gan", label: "Cần gắn thuốc", icon: Link2 },
  { id: "danh-muc", label: "Danh mục", icon: BookOpen },
  { id: "ncc", label: "Nhà cung cấp", icon: Building2 },
  { id: "chup-hop", label: "Chụp hộp", icon: Camera },
  { id: "doanh-thu", label: "Doanh thu", icon: FileSpreadsheet },
];
// No hash opens Đặt hàng; #mot / #add-drug (the one-drug tab, removed 2026-12-10) land on Thuốc mới.
const tabFromHash = (h: string): Tab => (h === "#nhap" || h === "#mot" || h === "#add-drug" ? "nhap" : h === "#gan" ? "gan" : h === "#danh-muc" ? "danh-muc" : h === "#ncc" ? "ncc" : h === "#ton-kho" ? "ton-kho" : h === "#chup-hop" ? "chup-hop" : h === "#doanh-thu" ? "doanh-thu" : "dat-hang");

const POLICY_LABEL: Record<StockPolicy, string> = {
  stock: "Giữ trong kho", on_demand: "Mua khi có đơn", candidate: "Ứng viên nhập mới", not_stocking: "Không kinh doanh",
};

type Data = { drugs: DrugRow[]; forms: string[]; unmappedNames: UnmappedName[]; unmappedSkus: UnmappedSku[]; skuCodes: SkuCode[] };
const drugLabel = (d: Pick<DrugRow, "ingredient" | "strength" | "form">) => [d.ingredient, d.strength, d.form].filter(Boolean).join(" · ");
const input = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const fmtDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { body, status: res.status });
  return body as T;
}

/** Type to search the drug list (accents ignored); pick one. */
function DrugPicker({ drugs, onPick, busy, placeholder = "Gắn vào thuốc có sẵn…" }: {
  drugs: DrugRow[]; onPick: (d: DrugRow) => void; busy?: boolean; placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useMemo(() => (q.trim() ? drugs.filter((d) => matchesDrug(d, q)).slice(0, 8) : []), [drugs, q]);
  return (
    <div className="relative w-full min-w-48">
      <Link2 aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
      <input className={`${input} pl-8`} value={q} placeholder={placeholder} disabled={busy} aria-label={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && q.trim() && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full min-w-72 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {hits.length === 0 && <li className="px-3 py-2 text-slate-500">Không có thuốc khớp — bấm “Tạo thuốc mới”</li>}
          {hits.map((d) => (
            <li key={d.id}>
              <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-slate-100 focus-visible:bg-slate-100 outline-none"
                onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(d); setQ(""); setOpen(false); }}>
                <span className="font-medium">{drugLabel(d)}</span>
                {d.proposed_product && <span className="block text-xs text-slate-500">{d.proposed_product}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Everything KiotViet's "Thêm hàng hóa" form asks for, each ready to copy, in the
 *  order the form shows them. Blank where we have nothing; nothing here is saved. */
export function PharmacyDrugs() {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [catalogQ, setCatalogQ] = useState("");
  const [seed, setSeed] = useState<RowSeed | null>(null);
  // The open tab lives in the address (#nhap, #gan, #danh-muc) so a reload or a link lands on it.
  const [tab, setTab] = useState<Tab>("dat-hang");
  useEffect(() => {
    const read = () => setTab(tabFromHash(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const go = (t: Tab) => { setTab(t); history.replaceState(null, "", `#${t}`); };
  // On a phone the tab row scrolls sideways: keep the open tab in view.
  useEffect(() => { document.getElementById(`tab-${tab}`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [tab]);

  const load = useCallback(async () => {
    setLoadError("");
    try { setData(await api<Data>("/api/pharmacy/drugs")); }
    catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const badCodes = useMemo(() => (data?.skuCodes ?? []).filter((c) => !isCleanCode(c.code)), [data]);

  // "Nhập thuốc mới" from a prescribed name: a batch row with the name, ticked to it.
  const startFromName = (n: UnmappedName) => {
    setSeed({ name: n.name, active: [n.ingredient, n.dosage].filter(Boolean).join(" "), rx_names: [n.written_key], nonce: Date.now() });
    go("nhap"); window.scrollTo({ top: 0, behavior: "smooth" });
  };
  // A KiotViet product already exists: only its drug is missing from Danh mục.
  const addSku = async (s: UnmappedSku) => {
    const key = `s:${s.kiotviet_id}`;
    setBusyKey(key);
    try {
      const r = await api<{ drug: DrugRow }>("/api/pharmacy/drugs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ingredient: cleanIngredient(s.active_element || s.name), strength: cleanStrength(s.content), form: "", proposed_product: s.name, link_skus: [s.kiotviet_id] }),
      });
      toast.success(`Đã thêm ${drugLabel(r.drug)} vào danh mục · gắn ${s.code}`);
      await load();
    } catch (e) {
      const existing = (e as { body?: { existing?: DrugRow } }).body?.existing;
      if (existing) { await link({ kind: "sku", kiotviet_id: s.kiotviet_id, drug_id: existing.id }, key, `Đã gắn ${s.code} → ${drugLabel(existing)} (đã có trong danh mục)`); return; }
      toast.error(e instanceof Error ? e.message : String(e));
    } finally { setBusyKey(""); }
  };

  const link = async (body: Record<string, unknown>, key: string, ok: string) => {
    setBusyKey(key);
    try {
      await api("/api/pharmacy/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      toast.success(ok);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      if ((e as { status?: number }).status === 409) await load();
    } finally { setBusyKey(""); }
  };

  const catalog = useMemo(() => (data ? (catalogQ.trim() ? data.drugs.filter((d) => matchesDrug(d, catalogQ)) : data.drugs) : []), [data, catalogQ]);
  const toLink = data ? data.unmappedNames.length + data.unmappedSkus.length : 0;
  const count: Record<Tab, number | null> = { nhap: null, gan: data ? toLink : null, "danh-muc": data ? data.drugs.length : null, ncc: null, "chup-hop": null, "doanh-thu": null, "dat-hang": null, "ton-kho": null };
  const tabKeys = (e: React.KeyboardEvent, i: number) => {
    const j = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : -1;
    if (j < 0) return;
    e.preventDefault(); go(TABS[j].id); document.getElementById(`tab-${TABS[j].id}`)?.focus();
  };
  // these tabs read their own numbers and never wait for the drug data
  const ownData = tab === "doanh-thu" || tab === "ton-kho" || tab === "dat-hang" || tab === "chup-hop";
  const panel = (id: Tab) => ({ role: "tabpanel", id: `panel-${id}`, "aria-labelledby": `tab-${id}`, hidden: tab !== id, className: "p-3 sm:p-4" }) as const;

  return (
    <div>
      <div className="border-b border-slate-200 bg-white">
        <div className="flex flex-wrap items-end justify-between gap-x-4 px-3 pt-2 sm:px-4">
          <div role="tablist" aria-label="Việc trên trang nhà thuốc" className="-mb-px flex max-w-full gap-1 overflow-x-auto">
            {TABS.map((t, i) => {
              const on = tab === t.id;
              const n = count[t.id];
              return (
                <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={on} aria-controls={`panel-${t.id}`} tabIndex={on ? 0 : -1}
                  onClick={() => go(t.id)} onKeyDown={(e) => tabKeys(e, i)}
                  className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium outline-none focus-visible:bg-sky-50 ${on ? "border-sky-600 text-slate-900" : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"}`}>
                  <t.icon aria-hidden="true" className={`size-4 ${on ? "text-sky-700" : "text-slate-400"}`} />{t.label}
                  {n !== null && <span className={`rounded-full px-1.5 text-xs tabular-nums ${t.id === "gan" && n > 0 ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600"}`}>{n.toLocaleString("vi-VN")}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            {/* How fresh our DAV list is; kept mounted so a running refresh survives a tab switch. */}
            <div className={tab === "nhap" ? "" : "hidden"}><DavRefresh /></div>
            <Button variant="outline" size="sm" className={tab === "dat-hang" || tab === "ton-kho" || tab === "chup-hop" ? "hidden" : ""} onClick={() => void load()} title="Tải lại danh mục và danh sách cần gắn">
              <RefreshCw aria-hidden="true" /> <span className="hidden sm:inline">Tải lại</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Doanh thu needs none of the drug data, so it never waits for it (or its errors). */}
      <section {...panel("chup-hop")}>{tab === "chup-hop" && <PharmacyBoxPhotos />}</section>
      <section {...panel("ton-kho")}>{tab === "ton-kho" && <PharmacyStock />}</section>
      <section {...panel("doanh-thu")}>{tab === "doanh-thu" && <PharmacyRevenue />}</section>
      {/* 1. Đặt hàng reads its own numbers (/api/pharmacy/restock), so it never waits for the drug data;
          kept mounted (hidden) so typed quantities survive a tab switch. */}
      <section {...panel("dat-hang")}><PharmacyRestock /></section>

      {loadError && !ownData && <p role="alert" className="m-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">Không tải được dữ liệu nhà thuốc: {loadError}. Bấm Tải lại.</p>}
      {!data && !loadError && !ownData && <p className="m-6 flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}


      {data && (
        <>
          {/* 2. Many new drugs at once: KiotViet + the ERP file. */}
          <section {...panel("nhap")}>
            <PharmacyImport skuCodes={data.skuCodes} rxNames={data.unmappedNames} seed={seed} onCreated={() => void load()} />
          </section>

          {/* 2. Prescribed names and KiotViet products that point at no drug. */}
          <section {...panel("gan")}>
            <div className="flex flex-col gap-4">
              <section className="rounded-lg border border-slate-200 bg-white">
                <h2 className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">
                  <span className="flex items-center gap-2"><Stethoscope aria-hidden="true" className="size-4 text-sky-700" /> Tên kê đơn chưa gắn <span className="font-normal text-slate-500">({data.unmappedNames.length})</span>
                  <Hint text="Đến khi được gắn, các dòng kê đơn này bị tính là KHÔNG đáp ứng được." /></span>
                </h2>
                {data.unmappedNames.length === 0 ? <p className="px-3 py-4 text-sm text-slate-600">Không còn tên nào cần gắn.</p> : (
                  <ul className="divide-y divide-slate-100">
                    {data.unmappedNames.map((n) => {
                      const key = `n:${n.written_key}`;
                      return (
                        <li key={n.written_key} className="flex flex-col gap-2 px-3 py-2.5 md:flex-row md:items-center">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">{n.name || "(không tên)"}</p>
                            <p className="text-xs text-slate-600">{[n.ingredient, n.dosage].filter(Boolean).join(" · ") || "—"}</p>
                            <p className="text-xs text-slate-500">{n.lines} dòng kê · tổng {n.qty.toLocaleString("vi-VN")} · lần cuối {fmtDate(n.last_at)}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 md:w-[36rem] md:shrink-0 md:flex-nowrap">
                            <DrugPicker drugs={data.drugs} busy={busyKey === key}
                              onPick={(d) => void link({ kind: "name", written_key: n.written_key, drug_id: d.id }, key, `Đã gắn “${n.name}” → ${drugLabel(d)}`)} />
                            <Button size="sm" variant="outline" onClick={() => startFromName(n)} disabled={busyKey === key} title="Thêm một dòng ở Nhập thuốc mới với tên này, đã tick để gắn khi tạo"><PackagePlus aria-hidden="true" /> Nhập thuốc mới</Button>
                            <Button size="sm" variant="ghost" className="text-slate-600" disabled={busyKey === key} title="Dụng cụ, ghi chú…: bỏ khỏi tỷ lệ đáp ứng"
                              onClick={() => void link({ kind: "name", written_key: n.written_key, ignore: true }, key, `Đã bỏ qua “${n.name}”`)}><Ban aria-hidden="true" /> Không phải thuốc</Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="rounded-lg border border-slate-200 bg-white">
                <h2 className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">
                  <span className="flex items-center gap-2"><Store aria-hidden="true" className="size-4 text-sky-700" /> Sản phẩm KiotViet chưa gắn <span className="font-normal text-slate-500">({data.unmappedSkus.length})</span>
                  <Hint text="Tồn kho của sản phẩm chưa gắn không được tính cho thuốc nào." /></span>
                </h2>
                {data.unmappedSkus.length === 0 ? <p className="px-3 py-4 text-sm text-slate-600">Mọi sản phẩm đều đã gắn thuốc.</p> : (
                  <ul className="divide-y divide-slate-100">
                    {data.unmappedSkus.map((s) => {
                      const key = `s:${s.kiotviet_id}`;
                      return (
                        <li key={s.kiotviet_id} className="flex flex-col gap-2 px-3 py-2.5 md:flex-row md:items-center">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">{s.name} <span className="font-mono text-xs font-normal text-slate-500">{s.code}</span></p>
                            <p className="text-xs text-slate-600">{[s.active_element, s.content].filter(Boolean).join(" · ") || "—"} · tồn {Number(s.on_hand).toLocaleString("vi-VN")} {s.unit}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 md:w-[36rem] md:shrink-0 md:flex-nowrap">
                            <DrugPicker drugs={data.drugs} busy={busyKey === key}
                              onPick={(d) => void link({ kind: "sku", kiotviet_id: s.kiotviet_id, drug_id: d.id }, key, `Đã gắn ${s.code} → ${drugLabel(d)}`)} />
                            <Button size="sm" variant="outline" onClick={() => void addSku(s)} disabled={busyKey === key} title="Sản phẩm đã có trên KiotViet: thêm thuốc của nó vào danh mục (hoạt chất + hàm lượng KiotViet) và gắn"><BookmarkPlus aria-hidden="true" /> Thêm vào danh mục</Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </section>

          {/* 4. Vendors: NCC code, Zalo group, documents (loaded when the tab is opened). */}
          <section {...panel("ncc")}>{tab === "ncc" && <PharmacyVendors />}</section>

          {/* 3. The catalogue, to check before adding. */}
          <section {...panel("danh-muc")}>
            <RegAudit />
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <span className="relative block">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
                <input className={`${input} pl-8`} value={catalogQ} onChange={(e) => setCatalogQ(e.target.value)} placeholder="Hoạt chất, hàm lượng, dạng, tên sản phẩm…" aria-label="Tìm trong danh mục" />
              </span>
              <table className="mt-2 w-full text-left text-sm">
                <thead className="text-xs text-slate-600"><tr><th className="py-1 pr-2 font-medium">Hoạt chất</th><th className="py-1 pr-2 font-medium">Hàm lượng</th><th className="py-1 pr-2 font-medium">Dạng</th><th className="py-1 font-medium">Chính sách tồn kho</th></tr></thead>
                <tbody>
                  {catalog.slice(0, 200).map((d) => (
                    <tr key={d.id} className="border-t border-slate-100"><td className="py-1 pr-2">{d.ingredient}</td><td className="py-1 pr-2">{d.strength}</td><td className="py-1 pr-2">{d.form}</td><td className="py-1 text-xs">{POLICY_LABEL[d.stock_policy] ?? d.stock_policy}</td></tr>
                  ))}
                </tbody>
              </table>
              {catalog.length === 0 && <p className="mt-2 text-sm text-slate-600">Không có thuốc khớp. Thêm ở “Tính giá · tạo 1 thuốc”.</p>}
              {catalog.length > 200 && <p className="mt-1 text-xs text-slate-600">Hiện 200 / {catalog.length} — gõ để lọc.</p>}
            </div>

            {/* KiotViet codes made before the rule stripped accents and signs. */}
            {badCodes.length > 0 && (
              <details className="mt-4 rounded-lg border border-amber-200 bg-white">
                <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold"><TriangleAlert aria-hidden="true" className="size-4 text-amber-600" /> Mã KiotViet không theo quy tắc <span className="font-normal text-slate-500">({badCodes.length})</span></summary>
                <div className="border-t border-amber-200 p-3 text-sm">
                  <p className="text-xs text-slate-600">Có dấu, ký tự đặc biệt hoặc sai độ dài. Các mã này được GIỮ NGUYÊN (ví dụ Oral-B giữ ORAL--001): đơn kê bên Labcenter đang trỏ vào chúng. Chỉ sản phẩm mới dùng mã theo quy tắc.</p>
                  <ul className="mt-2 divide-y divide-slate-100">
                    {badCodes.map((c) => <li key={c.code} className="py-1"><span className="font-mono">{c.code}</span> {c.name} <span className="text-xs text-slate-500">· sản phẩm mới cùng loại sẽ bắt đầu bằng {codePrefix(c.name) || "—"}</span></li>)}
                  </ul>
                </div>
              </details>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** The why behind a section, on hover or for a screen reader, not as a paragraph. */
export function Hint({ text }: { text: string }) {
  return (
    <span title={text} className="inline-flex cursor-help align-middle text-slate-400 hover:text-slate-600">
      <Info aria-hidden="true" className="size-3.5" /><span className="sr-only">{text}</span>
    </span>
  );
}
