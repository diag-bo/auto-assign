"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Link2, Loader2, LogOut, Pill, Plus, RefreshCw, Search, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LabcenterUser } from "@/components/labcenter-gate";
import { DAV_PAGE, draftFromWritten, matchesDrug, sellingUnit, STOCK_POLICIES, suggestForm, type DavItem, type DrugRow, type StockPolicy } from "@/lib/pharmacy-drugs";
import { codePrefix, existingProduct, isCleanCode, nextDrugCode, overDeclared, priceFromQuote, sameFamily, VAT_RATES } from "@/lib/pharmacy-pricing";
import type { SkuCode, UnmappedName, UnmappedSku } from "@/app/api/pharmacy/drugs/route";

// /pharmacy (below the price calculator, signed in only) — add a drug (prefilled from DAV when it answers) and point the
// prescribed names and KiotViet products nobody has matched yet at a drug.

const POLICY_LABEL: Record<StockPolicy, string> = {
  stock: "Giữ trong kho", on_demand: "Mua khi có đơn", candidate: "Ứng viên nhập mới", not_stocking: "Không kinh doanh",
};

type Data = { drugs: DrugRow[]; forms: string[]; unmappedNames: UnmappedName[]; unmappedSkus: UnmappedSku[]; skuCodes: SkuCode[] };
type Draft = {
  ingredient: string; strength: string; form: string; stock_policy: StockPolicy;
  proposed_product: string; proposed_unit_price: string; price_source: string; note: string;
  link_names: UnmappedName[]; link_skus: UnmappedSku[]; dav_form: string;
  cost: string; vat: string; cost_incl_vat: "" | "yes" | "no"; declared: string;   // for the KiotViet price only: never sent, never stored
  // From the DAV row picked, for KiotViet's product form only (not stored on the drug).
  reg_no: string; packaging: string; company: string; country: string; unit: string;
};
const EMPTY: Draft = {
  ingredient: "", strength: "", form: "", stock_policy: "stock", proposed_product: "", proposed_unit_price: "",
  price_source: "", note: "", link_names: [], link_skus: [], dav_form: "", cost: "", vat: "0.05", cost_incl_vat: "", declared: "",
  reg_no: "", packaging: "", company: "", country: "", unit: "",
};

const drugLabel = (d: Pick<DrugRow, "ingredient" | "strength" | "form">) => [d.ingredient, d.strength, d.form].filter(Boolean).join(" · ");
const input = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm outline-none focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success(`Đã chép ${text}`), () => toast.error("Không chép được"));
const fmtDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { body, status: res.status });
  return body as T;
}

/** Type to search the drug list (accents ignored); pick one. */
function DrugPicker({ drugs, onPick, busy, placeholder = "Chọn thuốc có sẵn…" }: {
  drugs: DrugRow[]; onPick: (d: DrugRow) => void; busy?: boolean; placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useMemo(() => (q.trim() ? drugs.filter((d) => matchesDrug(d, q)).slice(0, 8) : []), [drugs, q]);
  return (
    <div className="relative w-full min-w-48">
      <input className={input} value={q} placeholder={placeholder} disabled={busy} aria-label={placeholder}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && q.trim() && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full min-w-72 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {hits.length === 0 && <li className="px-3 py-2 text-slate-500">Không có thuốc khớp — dùng “Tạo thuốc mới”</li>}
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
  const [rx, setRx] = useState(false);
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
        Điền vào KiotViet
        <Button type="button" size="xs" variant="outline" onClick={() => void copy(filled.map(([k, v]) => `${k}: ${v}`).join("\n"))}><Copy aria-hidden="true" /> Chép tất cả</Button>
      </p>
      <dl className="mt-1 grid grid-cols-[7.5rem_1fr_auto] items-center gap-x-2 gap-y-1 text-xs">
        {fields.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd className={`min-w-0 break-words ${v ? "text-slate-900" : "text-slate-400"}`}>{v || "—"}{k === "Đơn vị tính" && v ? <span className="text-slate-400"> (đoán từ quy cách)</span> : null}</dd>
            <dd>{v ? <Button type="button" size="xs" variant="ghost" aria-label={`Chép ${k}`} onClick={() => void copy(v)}><Copy aria-hidden="true" /></Button> : null}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[11px] text-slate-500">Chọn thuốc từ DAV ở trên để có số đăng ký, quy cách, hãng và nước sản xuất. Giá vốn do phiếu nhập hàng ghi.</p>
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
            {stage === "busy" ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Plus aria-hidden="true" />} Tạo trong KiotViet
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
      price: draft.cost_incl_vat ? priceFromQuote({ price: Number(draft.cost), includesVat: draft.cost_incl_vat === "yes", vat: Number(draft.vat), units: 1 }) : null,
      // A price recorded as DAV's declared one is the cap; a typed one wins.
      declared: Number(draft.declared) || (/^DAV declared/i.test(draft.price_source) ? Number(draft.proposed_unit_price) || null : null),
    };
  }, [data, draft.proposed_product, draft.cost, draft.vat, draft.cost_incl_vat, draft.declared, draft.price_source, draft.proposed_unit_price]);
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
      reg_no: it.reg_no, packaging: it.packaging, company: it.company, country: it.country, unit: sellingUnit(it.packaging),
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
    document.getElementById("add-drug")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const startFromSku = (s: UnmappedSku) => {
    setDraft({ ...EMPTY, ingredient: s.active_element || s.name, strength: s.content, proposed_product: s.name, link_skus: [s] });
    setDup(null); setDav(null); setDavQ(s.name);
    document.getElementById("add-drug")?.scrollIntoView({ behavior: "smooth", block: "start" });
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

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-4 sm:px-4">
        <h2 className="flex items-center gap-2 text-base font-semibold"><Pill aria-hidden="true" className="size-5" /> Danh mục thuốc</h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} className="h-9">
            <RefreshCw aria-hidden="true" /> <span className="hidden sm:inline">Tải lại</span>
          </Button>
          <Button variant="outline" size="sm" onClick={onLogout} title={`Đăng xuất ${user.email}`} className="h-9">
            <span className="hidden max-w-40 truncate sm:inline">{user.name || user.email}</span><LogOut aria-hidden="true" /><span className="sr-only">Đăng xuất</span>
          </Button>
        </div>
      </div>

      {loadError && <p role="alert" className="m-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">Không tải được dữ liệu nhà thuốc: {loadError}</p>}
      {!data && !loadError && <p className="m-6 flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}

      {data && (
        <main className="grid gap-4 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_28rem] lg:items-start">
          <div className="flex min-w-0 flex-col gap-4">
            {/* 1. Prescribed names nobody has matched: each one counts as NOT filled. */}
            <section className="rounded-lg border border-slate-200 bg-white">
              <h2 className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">
                Tên kê đơn chưa gắn thuốc <span className="text-slate-500">({data.unmappedNames.length})</span>
                <span className="block text-xs font-normal text-slate-500">Đến khi được gắn, các dòng kê đơn này bị tính là KHÔNG đáp ứng được.</span>
              </h2>
              {data.unmappedNames.length === 0 ? <p className="px-3 py-4 text-sm text-slate-500">Không còn tên nào cần gắn.</p> : (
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
                        <div className="flex flex-wrap items-center gap-2 md:w-[33rem] md:shrink-0 md:flex-nowrap">
                          <DrugPicker drugs={data.drugs} busy={busyKey === key}
                            onPick={(d) => void link({ kind: "name", written_key: n.written_key, drug_id: d.id }, key, `Đã gắn “${n.name}” → ${drugLabel(d)}`)} />
                          <Button size="sm" variant="outline" onClick={() => startFromName(n)} disabled={busyKey === key}><Plus aria-hidden="true" /> Tạo mới</Button>
                          <Button size="sm" variant="ghost" className="text-slate-600" disabled={busyKey === key} title="Không phải thuốc (dụng cụ, ghi chú…): bỏ khỏi tỷ lệ đáp ứng"
                            onClick={() => void link({ kind: "name", written_key: n.written_key, ignore: true }, key, `Đã bỏ qua “${n.name}”`)}>Không phải thuốc</Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 2. KiotViet products on no drug: their stock counts toward nothing. */}
            <section className="rounded-lg border border-slate-200 bg-white">
              <h2 className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">
                Sản phẩm KiotViet chưa gắn thuốc <span className="text-slate-500">({data.unmappedSkus.length})</span>
                <span className="block text-xs font-normal text-slate-500">Tồn kho của sản phẩm chưa gắn không được tính cho thuốc nào.</span>
              </h2>
              {data.unmappedSkus.length === 0 ? <p className="px-3 py-4 text-sm text-slate-500">Mọi sản phẩm đều đã gắn thuốc.</p> : (
                <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-auto">
                  {data.unmappedSkus.map((s) => {
                    const key = `s:${s.kiotviet_id}`;
                    return (
                      <li key={s.kiotviet_id} className="flex flex-col gap-2 px-3 py-2.5 md:flex-row md:items-center">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{s.name} <span className="text-xs font-normal text-slate-500">{s.code}</span></p>
                          <p className="text-xs text-slate-600">{[s.active_element, s.content].filter(Boolean).join(" · ") || "—"} · tồn {Number(s.on_hand).toLocaleString("vi-VN")} {s.unit}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 md:w-[33rem] md:shrink-0 md:flex-nowrap">
                          <DrugPicker drugs={data.drugs} busy={busyKey === key}
                            onPick={(d) => void link({ kind: "sku", kiotviet_id: s.kiotviet_id, drug_id: d.id }, key, `Đã gắn ${s.code} → ${drugLabel(d)}`)} />
                          <Button size="sm" variant="outline" onClick={() => startFromSku(s)} disabled={busyKey === key}><Plus aria-hidden="true" /> Tạo mới</Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 3. The catalogue, to check before adding. */}
            <details className="rounded-lg border border-slate-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Danh mục thuốc <span className="text-slate-500">({data.drugs.length})</span></summary>
              <div className="border-t border-slate-200 p-3">
                <input className={input} value={catalogQ} onChange={(e) => setCatalogQ(e.target.value)} placeholder="Tìm theo hoạt chất, hàm lượng, dạng, tên sản phẩm…" aria-label="Tìm trong danh mục" />
                <table className="mt-2 w-full text-left text-sm">
                  <thead className="text-xs text-slate-500"><tr><th className="py-1 pr-2">Hoạt chất</th><th className="py-1 pr-2">Hàm lượng</th><th className="py-1 pr-2">Dạng</th><th className="py-1">Chính sách</th></tr></thead>
                  <tbody>
                    {catalog.slice(0, 200).map((d) => (
                      <tr key={d.id} className="border-t border-slate-100"><td className="py-1 pr-2">{d.ingredient}</td><td className="py-1 pr-2">{d.strength}</td><td className="py-1 pr-2">{d.form}</td><td className="py-1 text-xs">{POLICY_LABEL[d.stock_policy] ?? d.stock_policy}</td></tr>
                    ))}
                  </tbody>
                </table>
                {catalog.length > 200 && <p className="mt-1 text-xs text-slate-500">Hiện 200 / {catalog.length} — gõ để lọc.</p>}
              </div>
            </details>

            {/* 4. KiotViet codes made before the rule stripped accents and signs. */}
            {badCodes.length > 0 && (
              <details className="rounded-lg border border-amber-200 bg-white">
                <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Mã KiotViet sai chuẩn <span className="text-slate-500">({badCodes.length})</span></summary>
                <div className="border-t border-amber-200 p-3 text-sm">
                  <p className="text-xs text-slate-600">Có dấu, ký tự đặc biệt hoặc sai độ dài. Các mã này được GIỮ NGUYÊN (ví dụ Oral-B giữ ORAL--001): đơn kê bên Labcenter đang trỏ vào chúng. Chỉ sản phẩm mới dùng mã theo quy tắc.</p>
                  <ul className="mt-2 divide-y divide-slate-100">
                    {badCodes.map((c) => <li key={c.code} className="py-1"><span className="font-mono">{c.code}</span> {c.name} <span className="text-xs text-slate-500">· sản phẩm mới cùng loại sẽ bắt đầu bằng {codePrefix(c.name) || "—"}</span></li>)}
                  </ul>
                </div>
              </details>
            )}
          </div>

          {/* The add form: sticky beside the lists on a wide screen. */}
          <section id="add-drug" className="rounded-lg border border-slate-200 bg-white lg:sticky lg:top-4">
            <h2 className="border-b border-slate-200 px-3 py-2 text-sm font-semibold">Thêm thuốc mới</h2>

            <div className="border-b border-slate-200 p-3">
              <label className="text-xs font-medium text-slate-600" htmlFor="dav-q">Tra Cục Quản lý Dược (tên thuốc hoặc số đăng ký)</label>
              <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); void searchDav(); }}>
                <input id="dav-q" className={input} value={davQ} onChange={(e) => setDavQ(e.target.value)} placeholder="Lipanthyl hoặc VN-17205-13" />
                <Button type="submit" size="sm" className="h-9" disabled={davBusy}>{davBusy ? <Loader2 className="motion-safe:animate-spin" /> : <Search aria-hidden="true" />}<span className="sr-only">Tra</span></Button>
              </form>
              {davError && (
                <p role="alert" className="mt-2 text-xs text-amber-800">{davError}. Có thể <a className="underline" href={DAV_PAGE} target="_blank" rel="noreferrer">mở trang DAV <ExternalLink className="inline size-3" /></a> và nhập tay.</p>
              )}
              {dav && (
                <div className="mt-2">
                  <p className="text-xs text-slate-500">{dav.items.length === 0 ? "DAV không có kết quả." : `${dav.total.toLocaleString("vi-VN")} kết quả${dav.total > dav.items.length ? `, hiện ${dav.items.length} — gõ cụ thể hơn` : ""}`}</p>
                  <ul className="mt-1 max-h-64 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200">
                    {dav.items.map((it) => (
                      <li key={it.reg_no + it.product}>
                        <button type="button" onClick={() => applyDav(it)} className="w-full px-2.5 py-1.5 text-left text-sm hover:bg-sky-50 focus-visible:bg-sky-50 outline-none">
                          <span className="font-medium">{it.product}</span> <span className="text-xs text-slate-500">{it.reg_no}</span>
                          {it.expired && <span className="ml-1 rounded bg-red-100 px-1 text-[11px] text-red-800">hết hạn</span>}
                          <span className="block text-xs text-slate-600">{[it.ingredient, it.strength, it.dosage_form].filter(Boolean).join(" · ")}</span>
                          {it.maker && <span className="block text-xs text-slate-500">{it.maker}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <form className="flex flex-col gap-3 p-3" onSubmit={save}>
              {(draft.link_names.length > 0 || draft.link_skus.length > 0) && (
                <div className="rounded-md bg-sky-50 px-2.5 py-2 text-xs text-sky-900">
                  <p className="flex items-center gap-1 font-medium"><Link2 className="size-3.5" aria-hidden="true" /> Sẽ gắn vào thuốc này:</p>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {draft.link_names.map((n) => <li key={n.written_key} className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5">{n.name}
                      <button type="button" aria-label={`Bỏ ${n.name}`} onClick={() => set("link_names", draft.link_names.filter((x) => x !== n))}><X className="size-3" /></button></li>)}
                    {draft.link_skus.map((s) => <li key={s.kiotviet_id} className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5">{s.code}
                      <button type="button" aria-label={`Bỏ ${s.code}`} onClick={() => set("link_skus", draft.link_skus.filter((x) => x !== s))}><X className="size-3" /></button></li>)}
                  </ul>
                </div>
              )}
              <label className="text-xs font-medium text-slate-600">Hoạt chất *
                <input className={`${input} mt-1`} required value={draft.ingredient} onChange={(e) => set("ingredient", e.target.value)} placeholder="Fenofibrate" />
              </label>
              {similar.length > 0 && (
                <div className="-mt-1 text-xs text-slate-600">
                  Đã có cùng hoạt chất:
                  <ul className="mt-0.5">{similar.map((d) => <li key={d.id}>· {drugLabel(d)}</li>)}</ul>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-medium text-slate-600">Hàm lượng
                  <input className={`${input} mt-1`} value={draft.strength} onChange={(e) => set("strength", e.target.value)} placeholder="145mg" />
                </label>
                <label className="text-xs font-medium text-slate-600">Dạng
                  <input className={`${input} mt-1`} list="pharmacy-forms" value={draft.form} onChange={(e) => set("form", e.target.value)} placeholder="Chọn hoặc gõ" />
                  <datalist id="pharmacy-forms">{data.forms.map((f) => <option key={f} value={f} />)}</datalist>
                  {draft.dav_form && <span className="mt-0.5 block font-normal text-slate-500">DAV: {draft.dav_form}</span>}
                </label>
              </div>
              <p className="-mt-1 text-xs text-slate-500">Một thuốc = hoạt chất + hàm lượng + dạng, không theo biệt dược: Lipanthyl NT 145 và fenofibrate 145 generic là một thuốc.</p>
              <label className="text-xs font-medium text-slate-600">Chính sách
                <select className={`${input} mt-1`} value={draft.stock_policy} onChange={(e) => set("stock_policy", e.target.value as StockPolicy)}>
                  {STOCK_POLICIES.map((p) => <option key={p} value={p}>{POLICY_LABEL[p]}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-slate-600">Sản phẩm dự kiến nhập
                <input className={`${input} mt-1`} value={draft.proposed_product} onChange={(e) => set("proposed_product", e.target.value)} placeholder="Lipanthyl NT 145mg" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-medium text-slate-600">Giá / đơn vị kê (đ)
                  <input className={`${input} mt-1`} inputMode="numeric" value={draft.proposed_unit_price} onChange={(e) => set("proposed_unit_price", e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
                <label className="text-xs font-medium text-slate-600">Nguồn giá
                  <input className={`${input} mt-1`} list="price-sources" value={draft.price_source} onChange={(e) => set("price_source", e.target.value)} />
                  <datalist id="price-sources">{["Buymed", "DAV declared", "DAV median", "KiotViet"].map((s) => <option key={s} value={s} />)}</datalist>
                </label>
              </div>
              <fieldset className="rounded-md border border-slate-200 p-2.5">
                <legend className="px-1 text-xs font-semibold text-slate-700">Khi tạo sản phẩm trên KiotViet</legend>
                <p className="text-xs text-slate-600">{kv.existing ? "Sản phẩm này đã có trên KiotViet — giữ mã cũ" : "Mã đề xuất (từ “Sản phẩm dự kiến nhập”)"}</p>
                {kv.code ? (
                  <p className="mt-0.5 flex items-center gap-2">
                    <span className="font-mono text-base font-semibold">{kv.code}</span>
                    <Button type="button" size="xs" variant="outline" onClick={() => void copy(kv.code)}><Copy aria-hidden="true" /> Chép</Button>
                  </p>
                ) : <p className="mt-0.5 text-xs text-slate-500">Nhập tên sản phẩm để có mã.</p>}
                {kv.samePrefix.length > 0 && (
                  <div className="mt-1 text-xs text-slate-600">
                    Đã có sản phẩm cùng đầu mã — nếu là cùng một sản phẩm, dùng mã cũ:
                    <ul className="mt-0.5">{kv.samePrefix.slice(0, 6).map((c) => <li key={c.code}>· <span className="font-mono">{c.code}</span> {c.name}</li>)}</ul>
                    {kv.samePrefix.length > 6 && <p>… và {kv.samePrefix.length - 6} mã nữa</p>}
                  </div>
                )}
                <div className="mt-2.5 grid grid-cols-[1fr_6rem] gap-2">
                  <label className="text-xs font-medium text-slate-600">Giá nhập 1 đơn vị bán (đ)
                    <input className={`${input} mt-1`} inputMode="decimal" value={draft.cost} onChange={(e) => set("cost", e.target.value.replace(/[^\d.]/g, ""))} />
                  </label>
                  <label className="text-xs font-medium text-slate-600">VAT
                    <select className={`${input} mt-1`} value={draft.vat} onChange={(e) => set("vat", e.target.value)}>
                      {VAT_RATES.map((v) => <option key={v} value={String(v)}>{pct(v)}</option>)}
                    </select>
                  </label>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="text-xs font-medium text-slate-600">Giá nhập đã gồm VAT? *
                    <select className={`${input} mt-1`} value={draft.cost_incl_vat} onChange={(e) => set("cost_incl_vat", e.target.value as Draft["cost_incl_vat"])}>
                      <option value="">— Chọn —</option><option value="yes">Đã gồm VAT</option><option value="no">Chưa gồm VAT</option>
                    </select>
                  </label>
                  <label className="text-xs font-medium text-slate-600">Giá kê khai DAV (đ)
                    <input className={`${input} mt-1`} inputMode="numeric" value={draft.declared} placeholder={kv.declared ? String(kv.declared) : "Nếu có"} onChange={(e) => set("declared", e.target.value.replace(/[^\d]/g, ""))} />
                  </label>
                </div>
                {kv.price && (
                  <div className="mt-2 text-xs text-slate-700">
                    <p className="flex items-center gap-2">
                      <span>Giá bán lẻ tối đa (có VAT):</span>
                      <span className="text-base font-semibold text-slate-900">{vnd(kv.price.walkin)}</span>
                      <Button type="button" size="xs" variant="outline" onClick={() => void copy(String(kv.price!.walkin))}><Copy aria-hidden="true" /> Chép</Button>
                    </p>
                    <p className="mt-0.5 text-slate-600">
                      Thặng số {pct(kv.price.markup)} trên giá nhập có VAT {vnd(kv.price.purchase)} · chưa VAT {vnd(kv.price.beforeTax)} · VAT {vnd(kv.price.tax)} · lãi gộp {pct(kv.price.margin)}
                    </p>
                    {overDeclared(kv.price.walkin, kv.declared) && (
                      <p role="alert" className="mt-1 flex items-start gap-1 rounded bg-red-50 px-2 py-1 text-red-800">
                        <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                        Cao hơn giá kê khai DAV ({vnd(kv.declared!)}): chỉ được bán tối đa {vnd(kv.declared!)}.
                      </p>
                    )}
                    {kv.price.margin <= 0.005 && (
                      <p role="alert" className="mt-1 flex items-start gap-1 rounded bg-red-50 px-2 py-1 text-red-800">
                        <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                        {kv.price.margin < 0 ? "Bán giá này là lỗ" : "Bán giá này gần như không lãi"}. Hỏi Tài chính trước khi nhập giá.
                      </p>
                    )}
                  </div>
                )}
                <KiotFields key={`${kv.code}|${draft.reg_no}`} exists={Boolean(kv.existing)} draft={draft} code={kv.code} price={kv.price ? (kv.declared && kv.declared < kv.price.walkin ? kv.declared : kv.price.walkin) : null} />
                <p className="mt-2 text-[11px] text-slate-500">Theo Nghị định 163/2025 (thặng số tối đa): giá bán ≤ giá nhập đã gồm VAT × (1 + 15% đến 1.000đ, 10% đến 5.000đ, 7% đến 100.000đ, 5% đến 1 triệu, 2% trên 1 triệu), và không cao hơn giá kê khai DAV. Mã và giá không được lưu ở đây: bấm “Tạo trong KiotViet” hoặc nhập tay.</p>
              </fieldset>
              <label className="text-xs font-medium text-slate-600">Ghi chú
                <textarea className={`${input} mt-1 h-16 py-1.5`} value={draft.note} onChange={(e) => set("note", e.target.value)} />
              </label>

              {dup && (
                <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                  <p><span className="font-semibold">Thuốc này đã có:</span> {drugLabel(dup)}</p>
                  {(draft.link_names.length > 0 || draft.link_skus.length > 0) &&
                    <Button type="button" size="xs" className="mt-1.5" onClick={() => void linkToExisting(dup)}>Gắn vào thuốc đã có</Button>}
                </div>
              )}
              <div className="flex gap-2">
                <Button type="submit" disabled={saving || !draft.ingredient.trim()}>{saving ? <Loader2 className="motion-safe:animate-spin" /> : <Plus aria-hidden="true" />} Lưu thuốc</Button>
                <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY); setDup(null); }}>Xoá form</Button>
              </div>
            </form>
          </section>
        </main>
      )}
    </div>
  );
}
