"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Barcode, BookmarkPlus, BookOpen, Calculator, ClipboardList, Copy, ExternalLink, Globe, Info, Link2, Loader2, LogOut, PackagePlus, Pill, Plus, RefreshCw, RotateCcw, Search, Stethoscope, Store, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LabcenterUser } from "@/components/labcenter-gate";
import { DAV_PAGE, draftFromWritten, matchesDrug, SELLING_UNITS, sellingUnit, unitsPerBox, boxOptions, packFor, packOptions, STOCK_POLICIES, suggestForm, type DavItem, type DrugRow, type StockPolicy } from "@/lib/pharmacy-drugs";
import { codePrefix, existingProduct, isCleanCode, nextDrugCode, sameFamily } from "@/lib/pharmacy-pricing";
import { finalPrice, PackField, PriceCalc, unitCostOf } from "@/components/pharmacy-price-calc";
import { ActiveLine, DavRefresh, DrugNameBox } from "@/components/pharmacy-dav-registry";
import { PharmacyImport } from "@/components/pharmacy-import";
import type { SkuCode, UnmappedName, UnmappedSku } from "@/app/api/pharmacy/drugs/route";

// /pharmacy, signed in: four tabs, one per job — many new drugs to KiotViet + ERP
// (PharmacyImport), one drug (price, KiotViet, catalogue), names and KiotViet products
// still pointing at no drug, and the catalogue itself.

// Four jobs, one tab each, named for the job rather than the data.
type Tab = "nhap" | "mot" | "gan" | "danh-muc";
const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "nhap", label: "Nhập thuốc mới", icon: PackagePlus },
  { id: "mot", label: "Tính giá · tạo 1 thuốc", icon: Calculator },
  { id: "gan", label: "Cần gắn thuốc", icon: Link2 },
  { id: "danh-muc", label: "Danh mục", icon: BookOpen },
];
const tabFromHash = (h: string): Tab =>
  h === "#mot" || h === "#add-drug" ? "mot" : h === "#gan" ? "gan" : h === "#danh-muc" ? "danh-muc" : "nhap";

const POLICY_LABEL: Record<StockPolicy, string> = {
  stock: "Giữ trong kho", on_demand: "Mua khi có đơn", candidate: "Ứng viên nhập mới", not_stocking: "Không kinh doanh",
};

type Data = { drugs: DrugRow[]; forms: string[]; unmappedNames: UnmappedName[]; unmappedSkus: UnmappedSku[]; skuCodes: SkuCode[] };
type Draft = {
  ingredient: string; strength: string; form: string; stock_policy: StockPolicy;
  proposed_product: string; proposed_unit_price: string; price_source: string; note: string;
  link_names: UnmappedName[]; link_skus: UnmappedSku[]; dav_form: string;
  cost: string;     // buying price of one BOX, VAT included — for the KiotViet price only, never stored
  per_box: string;  // selling units in that box; "" = read from the packaging
  // From the DAV row picked, for KiotViet's product form only (not stored on the drug).
  reg_no: string; packaging: string; company: string; country: string; unit: string;
  pack_all: string; // DAV's packaging as written; `packaging` is the one box picked from it
};
const EMPTY: Draft = {
  ingredient: "", strength: "", form: "", stock_policy: "stock", proposed_product: "", proposed_unit_price: "",
  price_source: "", note: "", link_names: [], link_skus: [], dav_form: "", cost: "", per_box: "",
  reg_no: "", packaging: "", company: "", country: "", unit: "", pack_all: "",
};

const drugLabel = (d: Pick<DrugRow, "ingredient" | "strength" | "form">) => [d.ingredient, d.strength, d.form].filter(Boolean).join(" · ");
const input = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success(`Đã chép ${text}`), () => toast.error("Không chép được"));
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
function KiotFields({ draft, code, price, exists }: { draft: Draft; code: string; price: number | null; exists: boolean }) {
  const [rx, setRx] = useState(true);   // kê đơn by default (user, 2026-12-09)
  const [stage, setStage] = useState<"idle" | "confirm" | "busy">("idle");
  const [made, setMade] = useState<{ code: string; name: string; basePrice: number } | null>(null);
  const [fail, setFail] = useState("");
  const name = draft.proposed_product.trim();
  const ready = Boolean(name && draft.unit && price && !exists);
  const create = async () => {
    setStage("busy"); setFail("");
    try {
      const r = await api<{ product: { code: string; name: string; basePrice: number } }>("/api/pharmacy/kiotviet", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code, name, unit: draft.unit, base_price: price, reg_no: draft.reg_no, ingredient: draft.ingredient.trim(),
          strength: draft.strength.trim(), packaging: draft.packaging, manufacturer: draft.company, country: draft.country, prescription: rx,
        }),
      });
      setMade(r.product);
      toast.success(`Đã tạo ${r.product.code} trong KiotViet`);
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
    } finally {
      setStage("idle");
    }
  };
  const fields: [string, string][] = [
    ["Mã hàng", code],
    ["Tên hàng", draft.proposed_product.trim()],
    ["Đơn vị tính", draft.unit],
    ["Giá bán", price ? String(price) : ""],
    ["Số đăng ký", draft.reg_no],
    ["Hoạt chất", draft.ingredient.trim()],
    ["Hàm lượng", draft.strength.trim()],
    ["Dạng bào chế", draft.dav_form],
    ["Quy cách đóng gói", draft.packaging],
    ["Hãng sản xuất", draft.company],
    ["Nước sản xuất", draft.country],
  ];
  const filled = fields.filter(([, v]) => v);
  if (filled.length < 2) return null;
  return (
    <div className="mt-3 border-t border-slate-200 pt-2">
      <p className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
        <span className="flex items-center gap-1"><ClipboardList aria-hidden="true" className="size-3.5" /> Điền vào KiotViet</span>
        <Button type="button" size="xs" variant="outline" onClick={() => void copy(filled.map(([k, v]) => `${k}: ${v}`).join("\n"))}><Copy aria-hidden="true" /> Chép tất cả</Button>
      </p>
      <dl className="mt-1 grid grid-cols-[7.5rem_1fr_auto] items-center gap-x-2 gap-y-1 text-xs">
        {fields.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd className={`min-w-0 break-words ${v ? "text-slate-900" : "text-slate-500"}`}>{v || "—"}{k === "Đơn vị tính" && v && v === sellingUnit(draft.packaging) ? <span className="text-slate-500"> (đoán từ quy cách)</span> : null}</dd>
            <dd>{v ? <Button type="button" size="xs" variant="ghost" aria-label={`Chép ${k}`} onClick={() => void copy(v)}><Copy aria-hidden="true" /></Button> : null}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1 text-slate-700">
          <input type="checkbox" checked={rx} onChange={(e) => { setRx(e.target.checked); setStage("idle"); }} /> Thuốc kê đơn
        </label>
        {made ? (
          <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">Đã tạo {made.code} · {made.name} · {vnd(made.basePrice)}</span>
        ) : stage === "confirm" ? (
          <>
            <span className="text-slate-700">Tạo {code} “{name}” giá {vnd(price ?? 0)}{rx ? ", kê đơn" : ""}?</span>
            <Button type="button" size="xs" onClick={() => void create()}>Tạo thật</Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setStage("idle")}>Huỷ</Button>
          </>
        ) : (
          <Button type="button" size="xs" disabled={!ready || stage === "busy"} onClick={() => setStage("confirm")}
            title={exists ? "Sản phẩm này đã có trong KiotViet" : !ready ? "Cần tên, đơn vị tính và giá bán" : undefined}>
            {stage === "busy" ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Store aria-hidden="true" />} Tạo trong KiotViet
          </Button>
        )}
      </div>
      {fail && <p role="alert" className="mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-800">{fail}</p>}
    </div>
  );
}

export function PharmacyDrugs({ user, onLogout }: { user: LabcenterUser; onLogout: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [dup, setDup] = useState<DrugRow | null>(null);
  const [davQ, setDavQ] = useState("");
  const [dav, setDav] = useState<{ items: DavItem[]; total: number } | null>(null);
  const [davBusy, setDavBusy] = useState(false);
  const [davError, setDavError] = useState("");
  const [catalogQ, setCatalogQ] = useState("");
  // The open tab lives in the address (#nhap, #mot, #gan, #danh-muc) so a reload or a link lands on it.
  const [tab, setTab] = useState<Tab>("nhap");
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

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setDraft((d) => ({ ...d, [k]: v })); setDup(null); };

  const similar = useMemo(() => {
    if (!data || draft.ingredient.trim().length < 3) return [];
    return data.drugs.filter((d) => matchesDrug(d, draft.ingredient.split(/[\s,(+]/)[0])).slice(0, 6);
  }, [data, draft.ingredient]);

  // What KiotViet needs when this product is created there: its code and price.
  const kv = useMemo(() => {
    const codes = data?.skuCodes ?? [];
    const existing = existingProduct(draft.proposed_product, codes);
    return {
      existing,
      code: existing ? existing.code : nextDrugCode(draft.proposed_product, codes.map((c) => c.code)),
      samePrefix: sameFamily(draft.proposed_product, codes).filter((c) => c !== existing),
      // A price recorded as DAV's declared one caps the selling price.
      cap: /^DAV declared/i.test(draft.price_source) ? Number(draft.proposed_unit_price) || null : null,
    };
  }, [data, draft.proposed_product, draft.price_source, draft.proposed_unit_price]);
  const badCodes = useMemo(() => (data?.skuCodes ?? []).filter((c) => !isCleanCode(c.code)), [data]);

  const searchDav = async (q = davQ) => {
    if (q.trim().length < 3) { setDavError("Nhập ít nhất 3 ký tự"); return; }
    setDavBusy(true); setDavError(""); setDav(null);
    try {
      setDav(await api<{ items: DavItem[]; total: number }>(`/api/pharmacy/dav?q=${encodeURIComponent(q.trim())}`));
    }
    catch (e) { setDavError(e instanceof Error ? e.message : String(e)); }
    finally { setDavBusy(false); }
  };

  const applyDav = (it: DavItem) => {
    setDraft((d) => ({
      ...d,
      ingredient: it.ingredient || d.ingredient,
      strength: it.strength || d.strength,
      form: suggestForm(it.dosage_form, data?.forms ?? []) || d.form,
      dav_form: it.dosage_form,
      proposed_product: it.product,
      reg_no: it.reg_no, company: it.company, country: it.country, unit: sellingUnit(it.packaging) || d.unit,
      // a picked box and a typed box size belong to the drug they were chosen for
      ...(it.reg_no === d.reg_no && d.pack_all === it.packaging ? {} : { packaging: it.packaging, pack_all: it.packaging, per_box: "" }),
      note: [`SĐK ${it.reg_no}`, it.dosage_form, it.packaging, it.maker, it.expires ? `hết hạn SĐK ${it.expires}` : ""]
        .filter(Boolean).join(" · "),
    }));
    setDup(null);
    toast.success(`Đã điền từ DAV: ${it.product}`);
  };

  const startFromName = (n: UnmappedName) => {
    const w = draftFromWritten(n);
    setDraft({ ...EMPTY, ingredient: w.ingredient, strength: w.strength, proposed_product: w.product, link_names: [n] });
    setDup(null); setDav(null); setDavQ(n.name);
    go("mot"); window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const startFromSku = (s: UnmappedSku) => {
    setDraft({ ...EMPTY, ingredient: s.active_element || s.name, strength: s.content, proposed_product: s.name, unit: (s.unit || "").toLowerCase(), link_skus: [s] });
    setDup(null); setDav(null); setDavQ(s.name);
    go("mot"); window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const link = async (body: Record<string, unknown>, key: string, ok: string) => {
    setBusyKey(key);
    try {
      await api("/api/pharmacy/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      toast.success(ok);
      setDraft((d) => ({ ...d, link_names: d.link_names.filter((n) => `n:${n.written_key}` !== key), link_skus: d.link_skus.filter((s) => `s:${s.kiotviet_id}` !== key) }));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      if ((e as { status?: number }).status === 409) await load();
    } finally { setBusyKey(""); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setDup(null);
    try {
      const r = await api<{ drug: DrugRow; linked: number }>("/api/pharmacy/drugs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, link_names: draft.link_names.map((n) => n.written_key), link_skus: draft.link_skus.map((s) => s.kiotviet_id) }),
      });
      toast.success(`Đã thêm ${drugLabel(r.drug)}${r.linked ? ` · gắn ${r.linked} mục` : ""}`);
      setDraft(EMPTY); setDav(null); setDavQ("");
      await load();
    } catch (err) {
      const existing = (err as { body?: { existing?: DrugRow } }).body?.existing;
      if (existing) setDup(existing);
      else toast.error(err instanceof Error ? err.message : String(err));
    } finally { setSaving(false); }
  };

  /** The duplicate already exists: link what this form was opened from to it instead. */
  const linkToExisting = async (d: DrugRow) => {
    for (const n of draft.link_names) await link({ kind: "name", written_key: n.written_key, drug_id: d.id }, `n:${n.written_key}`, `Đã gắn “${n.name}”`);
    for (const s of draft.link_skus) await link({ kind: "sku", kiotviet_id: s.kiotviet_id, drug_id: d.id }, `s:${s.kiotviet_id}`, `Đã gắn ${s.code}`);
    setDraft(EMPTY); setDup(null);
  };

  const catalog = useMemo(() => (data ? (catalogQ.trim() ? data.drugs.filter((d) => matchesDrug(d, catalogQ)) : data.drugs) : []), [data, catalogQ]);
  const toLink = data ? data.unmappedNames.length + data.unmappedSkus.length : 0;
  const count: Record<Tab, number | null> = { nhap: null, mot: null, gan: data ? toLink : null, "danh-muc": data ? data.drugs.length : null };
  const tabKeys = (e: React.KeyboardEvent, i: number) => {
    const j = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : -1;
    if (j < 0) return;
    e.preventDefault(); go(TABS[j].id); document.getElementById(`tab-${TABS[j].id}`)?.focus();
  };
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
            {/* One copy for both add tabs (a run must survive a tab switch): how fresh our DAV list is. */}
            <div className={tab === "nhap" || tab === "mot" ? "" : "hidden"}><DavRefresh /></div>
            <Button variant="outline" size="sm" onClick={() => void load()} title="Tải lại danh mục và danh sách cần gắn">
              <RefreshCw aria-hidden="true" /> <span className="hidden sm:inline">Tải lại</span>
            </Button>
            <Button variant="outline" size="sm" onClick={onLogout} title={`Đăng xuất ${user.email}`}>
              <span className="hidden max-w-40 truncate sm:inline">{user.name || user.email}</span><LogOut aria-hidden="true" /><span className="sr-only">Đăng xuất</span>
            </Button>
          </div>
        </div>
      </div>

      {loadError && <p role="alert" className="m-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">Không tải được dữ liệu nhà thuốc: {loadError}. Bấm Tải lại.</p>}
      {!data && !loadError && <p className="m-6 flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}


      {data && (
        <>
          {/* 1. Many new drugs at once: KiotViet + the ERP file. */}
          <section {...panel("nhap")}>
            <PharmacyImport skuCodes={data.skuCodes} onCreated={() => void load()} />
          </section>

          {/* 2. One drug: the price, KiotViet, and our own catalogue. */}
          <section {...panel("mot")}>
            <form id="add-drug" onSubmit={save} onKeyDown={noEnterSubmit} className="grid gap-4 lg:grid-cols-2 lg:items-start">
              <Card icon={Pill} title="Thuốc" className="lg:col-start-1 lg:row-start-1">
                {(draft.link_names.length > 0 || draft.link_skus.length > 0) && (
                  <div className="rounded-md bg-sky-50 px-2.5 py-2 text-xs text-sky-900">
                    <p className="flex items-center gap-1 font-medium"><Link2 className="size-3.5" aria-hidden="true" /> Khi lưu vào danh mục, sẽ gắn luôn:</p>
                    <ul className="mt-1 flex flex-wrap gap-1">
                      {draft.link_names.map((n) => <li key={n.written_key} className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5">{n.name}
                        <button type="button" aria-label={`Bỏ ${n.name}`} onClick={() => set("link_names", draft.link_names.filter((x) => x !== n))}><X className="size-3" /></button></li>)}
                      {draft.link_skus.map((s) => <li key={s.kiotviet_id} className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5">{s.code}
                        <button type="button" aria-label={`Bỏ ${s.code}`} onClick={() => set("link_skus", draft.link_skus.filter((x) => x !== s))}><X className="size-3" /></button></li>)}
                    </ul>
                  </div>
                )}
                <div className="grid grid-cols-[1fr_7rem] gap-2">
                  <label className="text-xs font-medium text-slate-700">Tên thuốc <Hint text="Gõ tên hoặc số đăng ký rồi chọn từ danh sách DAV: điền sẵn hoạt chất, hàm lượng, quy cách, hãng." />
                    <DrugNameBox className={input} value={draft.proposed_product} onChange={(v) => set("proposed_product", v)} onPick={applyDav} />
                  </label>
                  <label className="text-xs font-medium text-slate-700">Đơn vị tính
                    <input className={`${input} mt-1`} list="selling-units" value={draft.unit} onChange={(e) => set("unit", e.target.value)} placeholder="viên" />
                    <datalist id="selling-units">{SELLING_UNITS.map((u) => <option key={u} value={u} />)}</datalist>
                  </label>
                </div>
                <details className="text-xs">
                  <summary className="flex cursor-pointer items-center gap-1 font-medium text-slate-600"><Globe aria-hidden="true" className="size-3.5" /> Tra trực tiếp Cục Quản lý Dược</summary>
                  <div className="mt-1 flex gap-2">
                    <input id="dav-q" className={input} value={davQ} onChange={(e) => setDavQ(e.target.value)} placeholder="Lipanthyl hoặc VN-17205-13" aria-label="Tên thuốc hoặc số đăng ký"
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchDav(); } }} />
                    <Button type="button" size="sm" className="h-9" disabled={davBusy} onClick={() => void searchDav()}>{davBusy ? <Loader2 className="motion-safe:animate-spin" /> : <Search aria-hidden="true" />} Tra</Button>
                  </div>
                  {davError && (
                    <p role="alert" className="mt-2 text-amber-800">{davError}. Có thể <a className="underline" href={DAV_PAGE} target="_blank" rel="noreferrer">mở trang DAV <ExternalLink className="inline size-3" /></a> và nhập tay.</p>
                  )}
                  {dav && (
                    <div className="mt-2">
                      <p className="text-slate-600">{dav.items.length === 0 ? "DAV không có kết quả." : `${dav.total.toLocaleString("vi-VN")} kết quả${dav.total > dav.items.length ? `, hiện ${dav.items.length} — gõ cụ thể hơn` : ""}. Bấm một dòng để điền form.`}</p>
                      <ul className="mt-1 max-h-64 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
                        {dav.items.map((it) => (
                          <li key={it.reg_no + it.product}>
                            <button type="button" onClick={() => applyDav(it)} className="w-full px-2.5 py-1.5 text-left text-sm hover:bg-sky-50 focus-visible:bg-sky-50 outline-none">
                              <span className="font-medium">{it.product}</span> <span className="text-xs text-slate-500">{it.reg_no}</span>
                              {it.expired && <span className="ml-1 rounded bg-red-100 px-1 text-[11px] text-red-800">hết hạn</span>}
                              <ActiveLine it={it} />
                              {it.maker && <span className="block text-xs text-slate-500">{it.maker}</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </details>
                <label className="text-xs font-medium text-slate-700">Hoạt chất *
                  <input className={`${input} mt-1`} value={draft.ingredient} onChange={(e) => set("ingredient", e.target.value)} placeholder="Fenofibrate" />
                </label>
                {similar.length > 0 && (
                  <div className="-mt-1 text-xs text-slate-600">
                    <span className="flex items-center gap-1 font-medium"><BookOpen aria-hidden="true" className="size-3.5" /> Đã có trong danh mục:</span>
                    <ul className="mt-0.5">{similar.map((d) => <li key={d.id}>· {drugLabel(d)}</li>)}</ul>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-medium text-slate-700">Hàm lượng
                    <input className={`${input} mt-1`} value={draft.strength} onChange={(e) => set("strength", e.target.value)} placeholder="145mg" />
                  </label>
                  <label className="text-xs font-medium text-slate-700">Dạng
                    <input className={`${input} mt-1`} list="pharmacy-forms" value={draft.form} onChange={(e) => set("form", e.target.value)} placeholder="Chọn hoặc gõ" />
                    <datalist id="pharmacy-forms">{data.forms.map((f) => <option key={f} value={f} />)}</datalist>
                    {draft.dav_form && <span className="mt-0.5 block font-normal text-slate-500">DAV: {draft.dav_form}</span>}
                  </label>
                </div>
              </Card>

              <Card icon={Store} title="Giá bán · KiotViet" className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                {packOptions(draft.pack_all).length > 1 && (
                  <label className="block text-xs font-medium text-slate-700">Quy cách — hộp nhà cung cấp bán
                    <span className="mt-1 block">
                      <PackField className={input} all={draft.pack_all} value={draft.packaging} label="Quy cách"
                        onChange={(v) => setDraft((d) => ({ ...d, packaging: v, per_box: "" }))} />
                    </span>
                  </label>
                )}
                <PriceCalc cost={draft.cost} cap={kv.cap} onChange={(v) => set("cost", v)} unit={draft.unit}
                  perBox={draft.per_box} boxSizes={boxOptions(draft.packaging)}
                  onPerBox={(v) => { const box = packFor(draft.pack_all, Number(v)); setDraft((d) => (box ? { ...d, packaging: box, per_box: "" } : { ...d, per_box: v })); }} />
                <div className="border-t border-slate-200 pt-2.5">
                  <p className="flex items-center gap-1 text-xs font-medium text-slate-700"><Barcode aria-hidden="true" className="size-3.5" /> Mã hàng {kv.existing ? <span className="rounded bg-amber-100 px-1 font-normal text-amber-900">đã có trên KiotViet</span> : <Hint text="Tự đề xuất từ Tên thuốc: bỏ dấu, số thứ tự tiếp theo." />}</p>
                  {kv.code ? (
                    <p className="mt-0.5 flex items-center gap-2">
                      <span className="font-mono text-base font-semibold">{kv.code}</span>
                      <Button type="button" size="xs" variant="outline" onClick={() => void copy(kv.code)}><Copy aria-hidden="true" /> Chép</Button>
                    </p>
                  ) : <p className="mt-0.5 text-xs text-slate-500">—</p>}
                  {kv.samePrefix.length > 0 && (
                    <div className="mt-1 text-xs text-slate-600">
                      Đã có sản phẩm cùng đầu mã — nếu là cùng một sản phẩm, dùng mã cũ:
                      <ul className="mt-0.5">{kv.samePrefix.slice(0, 6).map((c) => <li key={c.code}>· <span className="font-mono">{c.code}</span> {c.name}</li>)}</ul>
                      {kv.samePrefix.length > 6 && <p>… và {kv.samePrefix.length - 6} mã nữa</p>}
                    </div>
                  )}
                </div>
                <KiotFields key={`${kv.code}|${draft.reg_no}`} exists={Boolean(kv.existing)} draft={draft} code={kv.code}
                  price={finalPrice(String(unitCostOf(draft.cost, draft.per_box, unitsPerBox(draft.packaging)) || ""), kv.cap)?.price ?? null} />
              </Card>

              <Card icon={BookmarkPlus} title="Lưu vào danh mục" hint="Để gắn tên kê đơn và sản phẩm KiotViet vào thuốc này. Không cần cho việc tạo trên KiotViet. Một thuốc = hoạt chất + hàm lượng + dạng, không theo biệt dược." className="lg:col-start-1 lg:row-start-2">
                <label className="text-xs font-medium text-slate-700">Chính sách tồn kho
                  <select className={`${input} mt-1`} value={draft.stock_policy} onChange={(e) => set("stock_policy", e.target.value as StockPolicy)}>
                    {STOCK_POLICIES.map((p) => <option key={p} value={p}>{POLICY_LABEL[p]}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-medium text-slate-700">Giá tham khảo / đv kê (đ)
                    <input className={`${input} mt-1`} inputMode="numeric" value={draft.proposed_unit_price} onChange={(e) => set("proposed_unit_price", e.target.value.replace(/[^\d.]/g, ""))} />
                  </label>
                  <label className="text-xs font-medium text-slate-700">Nguồn giá tham khảo
                    <input className={`${input} mt-1`} list="price-sources" value={draft.price_source} onChange={(e) => set("price_source", e.target.value)} />
                    <datalist id="price-sources">{["Buymed", "DAV declared", "DAV median", "KiotViet"].map((s) => <option key={s} value={s} />)}</datalist>
                  </label>
                </div>
                <label className="text-xs font-medium text-slate-700">Ghi chú
                  <textarea className={`${input} mt-1 h-16 py-1.5`} value={draft.note} onChange={(e) => set("note", e.target.value)} />
                </label>
                {dup && (
                  <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                    <p><span className="font-semibold">Danh mục đã có thuốc này:</span> {drugLabel(dup)}</p>
                    {(draft.link_names.length > 0 || draft.link_skus.length > 0) &&
                      <Button type="button" size="xs" className="mt-1.5" onClick={() => void linkToExisting(dup)}>Gắn vào thuốc đã có</Button>}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={saving || !draft.ingredient.trim()} title={draft.ingredient.trim() ? undefined : "Cần Hoạt chất ở bước 1"}>
                    {saving ? <Loader2 className="motion-safe:animate-spin" /> : <BookmarkPlus aria-hidden="true" />} Lưu vào danh mục
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY); setDup(null); setDav(null); setDavQ(""); }}><RotateCcw aria-hidden="true" /> Làm thuốc khác</Button>
                </div>
              </Card>
            </form>
          </section>

          {/* 3. Prescribed names and KiotViet products that point at no drug. */}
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
                            <Button size="sm" variant="outline" onClick={() => startFromName(n)} disabled={busyKey === key} title="Mở “Tính giá · tạo 1 thuốc”, điền sẵn từ tên này"><Plus aria-hidden="true" /> Tạo thuốc mới</Button>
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
                            <Button size="sm" variant="outline" onClick={() => startFromSku(s)} disabled={busyKey === key} title="Mở “Tính giá · tạo 1 thuốc”, điền sẵn từ sản phẩm này"><Plus aria-hidden="true" /> Tạo thuốc mới</Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          </section>

          {/* 4. The catalogue, to check before adding. */}
          <section {...panel("danh-muc")}>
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

/** One block of the one-drug form, named by an icon and a few words. */
function Card({ icon: Icon, title, hint, className = "", children }: { icon: LucideIcon; title: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white ${className}`}>
      <h2 className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 text-sm font-semibold">
        <Icon aria-hidden="true" className="size-4 text-sky-700" />{title}{hint && <Hint text={hint} />}
      </h2>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </section>
  );
}

/** Enter in a box of the one-drug form must not save it: the form spans the price and KiotViet
 *  blocks too, and saving clears them. Only the "Lưu vào danh mục" button saves. */
function noEnterSubmit(e: React.KeyboardEvent<HTMLFormElement>) {
  const t = e.target as HTMLElement;
  if (e.key === "Enter" && t instanceof HTMLInputElement && t.type !== "submit" && t.type !== "button") e.preventDefault();
}
