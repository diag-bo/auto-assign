"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { BadgeCheck, Building2, Calculator, CircleCheck, CircleX, ClipboardPaste, Download, FileSpreadsheet, Loader2, Package, Pill, Plus, ShoppingCart, Trash2, TriangleAlert, Upload, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DrugNameBox } from "@/components/pharmacy-dav-registry";
import { finalPrice, PackField, packPending, PerBoxField, vnd } from "@/components/pharmacy-price-calc";
import { type DavItem } from "@/lib/pharmacy-drugs";
import { nextDrugCode } from "@/lib/pharmacy-pricing";
import {
  costExVat, costInclVat, emptyRow, normalizeRow, packAll, perBox, pickIntoRow, isBlank, parseClipboard, PASTE_COLUMNS, rowProblems, setPasted, vendorLabel,
  type ImportRow, type PasteColumn, type Vendor,
} from "@/lib/pharmacy-import";
import type { SkuCode } from "@/app/api/pharmacy/drugs/route";

// /pharmacy, tab "Nhập thuốc mới" — a table to type or paste from Excel, one row
// per new item. Submitting creates every row in KiotViet, one at a time, then saves
// the batch and downloads the ERP import file (lib/pharmacy-import.ts). The table
// is kept in this browser until submitted, so a reload loses nothing.

type Row = ImportRow & { _done?: string; _error?: string };
interface Batch { id: number; name: string; row_count: number; created_by: string; created_at: string }

const DRAFT_KEY = "pharmacy-import-draft-v1";
const PAUSE_MS = 1000;
const cell = "h-8 w-full rounded border border-slate-300 bg-white px-1.5 text-xs outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30 disabled:bg-slate-50 disabled:text-slate-500";
const ADD_VENDOR = -1;
/** What /api/pharmacy/kiotviet did in Danh mục for the row (lib/pharmacy-catalog.ts). */
type Catalogued = { drug_id: number; added: boolean; names: number } | { error: string };
/** Tên thuốc stays in view beside "#" while the table scrolls right (# is w-12). */
const STICKY_NAME = "sticky left-12 z-10 border-r border-slate-200";

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { body, status: res.status });
  return body as T;
}
const post = (url: string, body: unknown, method = "POST") =>
  ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) satisfies RequestInit;
function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const strip = ({ _done, _error, ...r }: Row): ImportRow => { void _done; void _error; return r; };

const COLS: { key: PasteColumn; label: string; w: string }[] = [
  { key: "name", label: "Tên thuốc *", w: "min-w-52" },
  { key: "code", label: "Mã hàng *", w: "min-w-28" },
  { key: "active", label: "Hoạt chất, hàm lượng *", w: "min-w-44" },
  { key: "unit", label: "Đơn vị *", w: "min-w-20" },
  { key: "packaging", label: "Quy cách *", w: "min-w-44" },
  { key: "per_box", label: "Số đv / hộp *", w: "min-w-16" },
  { key: "vendor_id", label: "Nhà cung cấp *", w: "min-w-44" },
  { key: "box_cost", label: "Giá mua 1 hộp gồm VAT *", w: "min-w-28" },
  { key: "vat", label: "VAT % *", w: "min-w-16" },
  { key: "reg_no", label: "SĐK", w: "min-w-28" },
  { key: "rx", label: "Kê đơn", w: "min-w-14" },
];

export function PharmacyImport({ skuCodes, onCreated }: { skuCodes: SkuCode[]; onCreated?: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorError, setVendorError] = useState("");
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [stage, setStage] = useState<"idle" | "confirm" | "busy">("idle");
  const [progress, setProgress] = useState("");
  const [newVendor, setNewVendor] = useState<{ row: number; name: string } | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const loaded = useRef(false);

  // The table survives a reload: kept in this browser until it is submitted.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Row[] | null;
      if (Array.isArray(saved) && saved.length) setRows(saved.map((r) => normalizeRow(r)));
    } catch { /* a broken draft is dropped */ }
    loaded.current = true;
  }, []);
  useEffect(() => { if (loaded.current) localStorage.setItem(DRAFT_KEY, JSON.stringify(rows)); }, [rows]);

  const loadVendors = useCallback(async () => {
    try { setVendors((await getJson<{ vendors: Vendor[] }>("/api/pharmacy/vendors")).vendors); setVendorError(""); }
    catch (e) { setVendorError(e instanceof Error ? e.message : String(e)); }
  }, []);
  const loadBatches = useCallback(async () => {
    try { setBatches((await getJson<{ batches: Batch[] }>("/api/pharmacy/imports")).batches); } catch { setBatches([]); }
  }, []);
  useEffect(() => { void loadVendors(); void loadBatches(); }, [loadVendors, loadBatches]);

  const live = rows.filter((r) => !isBlank(r));
  const busy = stage === "busy";
  // A code may be used once: across KiotViet and across this table.
  const takenElsewhere = useCallback((i: number, list: Row[]) =>
    [...skuCodes.map((c) => c.code), ...list.filter((_, j) => j !== i).map((r) => r.code).filter(Boolean)], [skuCodes]);
  const withCode = useCallback((list: Row[], i: number): Row[] => {
    const r = list[i];
    if (!r || r.code.trim() || !r.name.trim() || r._done) return list;
    const code = nextDrugCode(r.name, takenElsewhere(i, list));
    return code ? list.map((x, j) => (j === i ? { ...x, code } : x)) : list;
  }, [takenElsewhere]);

  const problems = useMemo(() => rows.map((r, i) => {
    if (isBlank(r) || r._done) return [];
    const p = rowProblems(r, vendors);
    if (r.code.trim() && rows.some((x, j) => j !== i && x.code.trim() === r.code.trim())) p.push("mã trùng dòng khác");
    if (r.code.trim() && skuCodes.some((c) => c.code === r.code.trim())) p.push("mã đã có trên KiotViet");
    return p;
  }), [rows, vendors, skuCodes]);
  const ready = live.length > 0 && problems.every((p) => p.length === 0);
  const todo = live.filter((r) => !r._done).length;
  const done = live.length - todo;
  const waiting = problems.filter((p) => p.length > 0).length;
  /** The rows holding the submit back, in words beside the button (the column is off to the right). */
  const blockers = problems.flatMap((p, i) => (p.length && !isBlank(rows[i]) && !rows[i]._done ? [[i + 1, p.join(", ")] as const] : []));

  const edit = (i: number, patch: Partial<Row>) => { setStage("idle"); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch, _error: undefined } : r))); };
  const pick = (i: number, it: DavItem) => { setStage("idle"); setRows((rs) => withCode(rs.map((r, j) => (j !== i ? r : { ...pickIntoRow(r, it), _error: undefined })), i)); };

  // Excel: tab between cells, newline between rows. Fills right and down from the
  // cell pasted into, adding rows as needed; a single value pastes normally.
  const paste = (i: number, col: PasteColumn) => (e: ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.replace(/\n$/, ""))) return;
    e.preventDefault();
    const grid = parseClipboard(text);
    const c0 = PASTE_COLUMNS.indexOf(col);
    setStage("idle");
    setRows((rs) => {
      let next = [...rs];
      while (next.length < i + grid.length) next.push(emptyRow());
      grid.forEach((vals, dr) => {
        if (next[i + dr]._done) return;
        let r: Row = { ...next[i + dr], _error: undefined };
        vals.forEach((v, dc) => { const k = PASTE_COLUMNS[c0 + dc]; if (k) r = setPasted(r, k, v, vendors); });
        next[i + dr] = r;
      });
      for (let k = i; k < i + grid.length; k++) next = withCode(next, k);
      return next;
    });
    toast.success(`Đã dán ${grid.length} dòng`);
  };

  const addVendor = async () => {
    if (!newVendor) return;
    try {
      const { vendor } = await getJson<{ vendor: Vendor }>("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { name: newVendor.name }));
      await loadVendors();
      if (newVendor.row >= 0) edit(newVendor.row, { vendor_id: vendor.id });
      setNewVendor(null);
      toast.success(`Đã thêm ${vendor.name} — cần điền mã nhà cung cấp`);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const saveVendorCode = async (v: Vendor) => {
    try {
      await getJson("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { id: v.id, code: codes[v.id] ?? "" }, "PATCH"));
      setCodes((c) => { const n = { ...c }; delete n[v.id]; return n; });
      await loadVendors();
      toast.success("Đã lưu mã nhà cung cấp");
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  const submit = async () => {
    setStage("busy");
    let list = rows;
    const order = list.map((r, i) => i).filter((i) => !isBlank(list[i]) && !list[i]._done);
    const cat = { linked: 0, added: 0, names: 0, missed: 0 };
    const tally = (c?: Catalogued) => {
      if (!c || "error" in c) { cat.missed += 1; return; }
      cat.linked += 1; cat.added += c.added ? 1 : 0; cat.names += c.names;
    };
    try {
      for (const [n, i] of order.entries()) {
        const r = list[i];
        setProgress(`Đang tạo trên KiotViet ${n + 1} / ${order.length}: ${r.name}`);
        const price = finalPrice(String(costInclVat(r) || ""), null)?.price ?? 0;
        let done = "", error = "";
        try {
          const res = await getJson<{ product: { code: string }; catalog?: Catalogued }>("/api/pharmacy/kiotviet", post("/api/pharmacy/kiotviet", {
            code: r.code.trim(), name: r.name.trim(), unit: r.unit.trim(), base_price: price, reg_no: r.reg_no.trim(),
            ingredient: r.ingredient || r.active, strength: r.strength, packaging: r.packaging.trim(),
            manufacturer: r.company, country: r.country, prescription: r.rx,
            catalog: { ingredient: r.ingredient, strength: r.strength, active: r.active, dosage_form: r.dosage_form },
          }));
          done = res.product.code;
          tally(res.catalog);
        } catch (e) {
          const body = (e as { body?: { code?: string; catalog?: Catalogued } }).body;
          if ((e as { status?: number }).status === 409 && body?.code) { done = body.code; tally(body.catalog); }   // already in KiotViet: keep its code
          else error = e instanceof Error ? e.message : String(e);
        }
        list = list.map((x, j) => (j === i ? { ...x, code: done || x.code, _done: done || undefined, _error: error || undefined } : x));
        setRows(list);
        if (error) { toast.error(`Dừng ở dòng ${i + 1}: ${error}`); return; }
        if (n < order.length - 1) await new Promise((ok) => setTimeout(ok, PAUSE_MS));
      }
      setProgress("Đang lưu và xuất file…");
      const out = await getJson<{ name: string; csv: string }>("/api/pharmacy/imports",
        post("/api/pharmacy/imports", { rows: list.filter((r) => !isBlank(r)).map(strip) }));
      download(out.name, out.csv);
      toast.success(`Đã tạo ${order.length} thuốc và tải ${out.name}`, {
        description: `Danh mục: ${cat.linked} sản phẩm đã gắn thuốc (${cat.added} thuốc mới), ${cat.names} tên kê đơn đã gắn${cat.missed ? ` · ${cat.missed} chưa gắn được, xem Cần gắn thuốc` : ""}`,
      });
      setRows([emptyRow(), emptyRow(), emptyRow()]);
      void loadBatches();
      onCreated?.();   // the new drugs are in Danh mục now
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setStage("idle"); setProgress("");
    }
  };

  const redownload = async (b: Batch) => {
    try { const r = await getJson<{ name: string; csv: string }>(`/api/pharmacy/imports?id=${b.id}`); download(r.name, r.csv); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };

  const noCode = vendors.filter((v) => !v.code);
  const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      {vendorError && <p role="alert" className="mx-3 mt-2 text-xs text-red-700">Không tải được nhà cung cấp: {vendorError}</p>}
      {noCode.length > 0 && (
        <div className="mx-3 mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          <p className="flex items-center gap-1 font-semibold"><Building2 aria-hidden="true" className="size-3.5" /> Cần mã nhà cung cấp ({noCode.length}) — dòng dùng nhà cung cấp này chưa tạo được.</p>
          <ul className="mt-1 flex flex-col gap-1">
            {noCode.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-48">{v.name}</span>
                <input className={`${cell.replace("w-full", "w-28")}`} placeholder="V001234" value={codes[v.id] ?? ""} aria-label={`Mã của ${v.name}`}
                  onChange={(e) => setCodes((c) => ({ ...c, [v.id]: e.target.value.toUpperCase().trim() }))} />
                <Button type="button" size="xs" variant="outline" disabled={!codes[v.id]} onClick={() => void saveVendorCode(v)}>Lưu mã</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {newVendor && (
        <form className="mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs"
          onSubmit={(e) => { e.preventDefault(); void addVendor(); }}>
          <label htmlFor="new-vendor" className="font-medium">Nhà cung cấp mới</label>
          <input id="new-vendor" autoFocus className={`${cell.replace("w-full", "w-80")}`} value={newVendor.name} placeholder="Tên công ty"
            onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })} />
          <Button type="submit" size="xs" disabled={newVendor.name.trim().length < 3}>Thêm</Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setNewVendor(null)}>Huỷ</Button>
          <span className="text-slate-500">Mã nhà cung cấp điền sau, ở danh sách “Cần mã”.</span>
        </form>
      )}

      <div className="relative mt-2 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="sticky left-0 z-10 bg-white" />
              <Group span={4} icon={Pill} label="Thuốc" hint="Gõ Tên thuốc rồi chọn từ DAV, hoặc dán từ Excel vào ô đầu (cột theo thứ tự bảng)" />
              <Group span={2} icon={Package} label="Hộp" hint="Ô vàng: DAV ghi nhiều loại hộp — chọn hộp nhà cung cấp bán" />
              <Group span={3} icon={ShoppingCart} label="Mua vào" hint="Giá 1 hộp như nhà cung cấp báo, đã gồm VAT" />
              <Group span={2} icon={BadgeCheck} label="Đăng ký" />
              <Group span={2} icon={Calculator} label="Tự tính" right hint="Giá bán = giá tối đa cho 1 đơn vị theo Nghị định 163/2025" />
              <th colSpan={2} />
            </tr>
            <tr className="text-left text-slate-600">
              <th className="sticky left-0 z-10 w-12 min-w-12 bg-white px-1.5 py-1 font-medium">#</th>
              {COLS.map((c) => <th key={c.key} className={`${c.w} px-1 py-1 font-medium ${c.key === "name" ? STICKY_NAME + " bg-white" : ""}`}>{c.key === "name"
                ? <span className="flex items-center gap-1">{c.label}<span title="Dán được từ Excel vào ô này"><ClipboardPaste aria-hidden="true" className="size-3.5 text-slate-400" /><span className="sr-only">Dán được từ Excel</span></span></span>
                : c.label}</th>)}
              <th className="min-w-24 px-1 py-1 text-right font-medium" title="Giá mua 1 hộp ÷ số đv / hộp ÷ (1 + VAT) — cột giá mua trong file ERP">Giá mua 1 đv trước VAT</th>
              <th className="min-w-24 px-1 py-1 text-right font-medium" title="Giá tối đa cho khách, 1 đơn vị, theo Nghị định 163/2025">Giá bán 1 đv</th>
              <th className="min-w-40 px-1 py-1 font-medium">Tình trạng</th>
              <th className="px-1 py-1"><span className="sr-only">Xoá</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const off = busy || Boolean(r._done);
              const unitCost = costInclVat(r);
              const price = finalPrice(String(unitCost || ""), null)?.price;
              const autoPerBox = perBox({ ...r, per_box: "" });
              const pending = packPending(packAll(r), r.packaging);
              const p = problems[i];
              const bg = r._done ? "bg-emerald-50" : r._error ? "bg-red-50" : "bg-white";
              const field = (k: "code" | "active" | "unit" | "packaging" | "per_box" | "box_cost" | "vat" | "reg_no", extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
                <input className={cell} value={r[k]} disabled={off} onPaste={paste(i, k)} aria-label={`${COLS.find((c) => c.key === k)?.label} dòng ${i + 1}`}
                  onChange={(e) => edit(i, { [k]: k === "code" ? e.target.value.toUpperCase().replace(/\s+/g, "") : k === "box_cost" || k === "per_box" ? e.target.value.replace(/[^\d]/g, "") : e.target.value } as Partial<Row>)}
                  {...extra} />
              );
              return (
                <tr key={i} className={bg}>
                  <td className={`sticky left-0 z-10 w-12 min-w-12 px-1.5 ${bg}`}>
                    <span className="flex items-center gap-1 text-slate-600">{i + 1}<RowMark r={r} p={p} /></span>
                  </td>
                  <td className={`px-0.5 py-0.5 ${STICKY_NAME} ${bg}`}>
                    <DrugNameBox compact className={cell} value={r.name} disabled={off} placeholder="Tên hoặc SĐK"
                      onChange={(v) => edit(i, { name: v })} onPick={(it) => pick(i, it)} onPaste={paste(i, "name")} />
                  </td>
                  <td className="px-0.5 py-0.5">{field("code", { onFocus: () => setRows((rs) => withCode(rs, i)) })}</td>
                  <td className="px-0.5 py-0.5">{field("active", { title: r.name && r.active ? `Tên ERP: ${r.name}/${r.active.toUpperCase()}` : undefined })}</td>
                  <td className="px-0.5 py-0.5">{field("unit", { list: "selling-units" })}</td>
                  <td className="px-0.5 py-0.5">
                    <PackField className={cell} all={packAll(r)} value={r.packaging} disabled={off} onPaste={paste(i, "packaging")}
                      label={`Quy cách dòng ${i + 1}`} onChange={(v) => edit(i, { packaging: v, per_box: "", pack_all: packAll(r) })} />
                  </td>
                  <td className="px-0.5 py-0.5">
                    <PerBoxField className={cell} value={r.per_box} disabled={off} onPaste={paste(i, "per_box")}
                      auto={autoPerBox} pending={pending} label={`Số đv / hộp dòng ${i + 1}`}
                      onChange={(v) => edit(i, { per_box: v })} />
                  </td>
                  <td className="px-0.5 py-0.5">
                    <select className={cell} value={r.vendor_id ?? ""} disabled={off} aria-label={`Nhà cung cấp dòng ${i + 1}`}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (v === ADD_VENDOR) setNewVendor({ row: i, name: "" });
                        else edit(i, { vendor_id: v || null });
                      }}>
                      <option value="">— chọn —</option>
                      {vendors.map((v) => <option key={v.id} value={v.id}>{v.code ? vendorLabel(v) : `${v.name} (chưa có mã)`}</option>)}
                      <option value={ADD_VENDOR}>+ Thêm nhà cung cấp mới…</option>
                    </select>
                  </td>
                  <td className="px-0.5 py-0.5">{field("box_cost", { inputMode: "numeric", className: `${cell} text-right` })}</td>
                  <td className="px-0.5 py-0.5">{field("vat", { inputMode: "decimal", className: `${cell} text-right` })}</td>
                  <td className="px-0.5 py-0.5">{field("reg_no")}</td>
                  <td className="px-0.5 py-0.5 text-center">
                    <input type="checkbox" checked={r.rx} disabled={off} aria-label={`Kê đơn dòng ${i + 1}`} onChange={(e) => edit(i, { rx: e.target.checked })} />
                  </td>
                  <td className="px-1 text-right tabular-nums text-slate-600" title={unitCost > 0 ? `Gồm VAT: ${vnd(unitCost)} / ${r.unit || "đv"}` : undefined}>{unitCost > 0 ? vnd(costExVat(r)) : ""}</td>
                  <td className="px-1 text-right font-semibold tabular-nums">{price ? vnd(price) : ""}</td>
                  <td className="px-1">
                    {r._done ? <Status icon={CircleCheck} tone="text-emerald-800">Đã tạo {r._done}</Status>
                      : r._error ? <Status icon={CircleX} tone="text-red-800">{r._error}</Status>
                      : isBlank(r) ? null
                      : p.length ? <Status icon={TriangleAlert} tone="text-amber-800">{p.join(", ")}</Status>
                      : <Status icon={CircleCheck} tone="text-slate-500">Sẵn sàng</Status>}
                  </td>
                  <td className="px-0.5">
                    <Button type="button" size="xs" variant="ghost" disabled={off} aria-label={`Xoá dòng ${i + 1}`}
                      onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [emptyRow()]))}><Trash2 aria-hidden="true" /></Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setRows((rs) => [...rs, emptyRow()])}><Plus aria-hidden="true" /> Thêm dòng</Button>
        <span className="text-xs text-slate-600">
          {live.length === 0 ? "Chưa có dòng nào" : `${live.length} thuốc`}
          {waiting > 0 && <span className="ml-2 inline-flex items-center gap-0.5 text-amber-800"><TriangleAlert aria-hidden="true" className="size-3.5" /> {waiting} còn thiếu</span>}
          {done > 0 && <span className="ml-2 inline-flex items-center gap-0.5 text-emerald-800"><CircleCheck aria-hidden="true" className="size-3.5" /> {done} đã tạo</span>}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {busy ? (
            <span aria-live="polite" className="flex items-center gap-2 text-xs text-slate-700"><Loader2 className="size-4 motion-safe:animate-spin" /> {progress}</span>
          ) : stage === "confirm" ? (
            <>
              <span className="text-xs text-slate-700">Tạo {todo} thuốc trên KiotViet rồi tải file ERP? Sản phẩm đã tạo chỉ xoá được trong KiotViet.</span>
              <Button type="button" size="sm" onClick={() => void submit()}>Tạo thật</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setStage("idle")}>Huỷ</Button>
            </>
          ) : (
            <>
            {blockers.length > 0 && (
              <span className="inline-flex items-center gap-1 text-xs text-amber-800">
                <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
                Dòng {blockers[0][0]}: {blockers[0][1]}{blockers.length > 1 ? ` · +${blockers.length - 1} dòng` : ""}
              </span>
            )}
            <Button type="button" size="sm" disabled={!ready} onClick={() => setStage("confirm")}><Upload aria-hidden="true" /> {todo > 0 ? `Tạo ${todo} thuốc trên KiotViet + tải file ERP` : "Tạo trên KiotViet + tải file ERP"}</Button>
            </>
          )}
        </div>
      </div>

      <details className="border-t border-slate-200 px-3 py-2">
        <summary className="flex cursor-pointer items-center gap-1 text-xs font-medium text-slate-600"><FileSpreadsheet aria-hidden="true" className="size-3.5" /> File ERP đã xuất {batches ? `(${batches.length})` : ""}</summary>
        {batches && batches.length === 0 && <p className="mt-1 text-xs text-slate-600">Chưa xuất file nào.</p>}
        {batches && batches.length > 0 && (
          <ul className="mt-1 divide-y divide-slate-100 text-xs">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className="font-medium">{b.name}</span>
                <span className="text-slate-500">{b.row_count} thuốc · {when(b.created_at)}{b.created_by ? ` · ${b.created_by}` : ""}</span>
                <Button type="button" size="xs" variant="ghost" className="ml-auto" onClick={() => void redownload(b)}><Download aria-hidden="true" /> Tải lại</Button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}

/** A column group of the table: an icon, a word, and the rule behind it on hover. */
function Group({ span, icon: Icon, label, hint, right }: { span: number; icon: LucideIcon; label: string; hint?: string; right?: boolean }) {
  return (
    <th colSpan={span} title={hint} className={`border-b border-slate-200 px-1 pt-1.5 font-medium ${hint ? "cursor-help" : ""}`}>
      <span className={`flex items-center gap-1 ${right ? "justify-end" : ""}`}><Icon aria-hidden="true" className="size-3.5 text-sky-700" />{label}</span>
    </th>
  );
}

/** A row's state: icon + words, never colour alone. */
function Status({ icon: Icon, tone, children }: { icon: LucideIcon; tone: string; children: React.ReactNode }) {
  return <span className={`flex items-start gap-1 ${tone}`}><Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" /><span>{children}</span></span>;
}

/** The row's state as one icon beside its number, so it shows without scrolling to Tình trạng. */
function RowMark({ r, p }: { r: Row; p: string[] }) {
  const [Icon, tone, text] = r._done ? [CircleCheck, "text-emerald-700", `Đã tạo ${r._done}`]
    : r._error ? [CircleX, "text-red-700", r._error]
    : isBlank(r) ? [null, "", ""]
    : p.length ? [TriangleAlert, "text-amber-700", p.join(", ")]
    : [CircleCheck, "text-slate-500", "Sẵn sàng"];
  if (!Icon) return null;
  return <span title={text} className={tone}><Icon aria-hidden="true" className="size-3.5" /><span className="sr-only">{text}</span></span>;
}
