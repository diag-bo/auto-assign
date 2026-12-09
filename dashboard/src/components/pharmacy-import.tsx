"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { BadgeCheck, Building2, Calculator, Search, Stethoscope, CircleCheck, CircleX, ClipboardPaste, Download, FileSpreadsheet, Info, Loader2, Package, Pill, Plus, ShoppingCart, Trash2, TriangleAlert, Upload, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DrugNameBox } from "@/components/pharmacy-dav-registry";
import { finalPrice, PackField, packPending, PerBoxField, vnd } from "@/components/pharmacy-price-calc";
import { cleanIngredient, cleanStrength, fold, type DavItem } from "@/lib/pharmacy-drugs";
import { rxNamesFor, rxScore } from "@/lib/pharmacy-rx-match";
import { nextDrugCode } from "@/lib/pharmacy-pricing";
import {
  costExVat, costInclVat, emptyRow, normalizeRow, packAll, perBox, pickIntoRow, isBlank, parseClipboard, PASTE_COLUMNS, rowProblems, setPasted,
  type ImportRow, type Vendor,
} from "@/lib/pharmacy-import";
import type { SkuCode, UnmappedName } from "@/app/api/pharmacy/drugs/route";

// /pharmacy, tab "Nhập thuốc mới" — a table to type or paste from Excel, one row
// per new item. Submitting creates every row in KiotViet, one at a time, then saves
// the batch and downloads the ERP import file (lib/pharmacy-import.ts). The table
// is kept in this browser until submitted, so a reload loses nothing.

type Row = ImportRow & { _done?: string; _error?: string };
interface Batch { id: number; name: string; row_count: number; created_by: string; created_at: string }

const DRAFT_KEY = "pharmacy-import-draft-v1";
const PAUSE_MS = 1000;
const cell = "h-8 w-full rounded border border-slate-300 bg-white px-1.5 text-xs outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30 disabled:bg-slate-50 disabled:text-slate-500";
const VENDOR_KEY = "pharmacy-import-vendor-v1";
/** A row started from "Cần gắn thuốc": the prescribed name, ticked to link. `nonce` makes each click a new row. */
export interface RowSeed { name: string; active: string; rx_names: string[]; nonce: number }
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

const COLS: { key: (typeof PASTE_COLUMNS)[number]; label: string; w: string }[] = [
  { key: "name", label: "Tên thuốc *", w: "min-w-52" },
  { key: "code", label: "Mã hàng *", w: "min-w-28" },
  { key: "active", label: "Hoạt chất, hàm lượng *", w: "min-w-64" },
  { key: "unit", label: "Đơn vị *", w: "min-w-20" },
  { key: "packaging", label: "Quy cách *", w: "min-w-44" },
  { key: "per_box", label: "Số đv / hộp *", w: "min-w-16" },
  { key: "box_cost", label: "Giá mua 1 hộp gồm VAT *", w: "min-w-28" },
  { key: "vat", label: "VAT % *", w: "min-w-16" },
  { key: "reg_no", label: "SĐK", w: "min-w-28" },
  { key: "rx", label: "Kê đơn", w: "min-w-14" },
];

export function PharmacyImport({ skuCodes, rxNames = [], seed, onCreated }: { skuCodes: SkuCode[]; rxNames?: UnmappedName[]; seed?: RowSeed | null; onCreated?: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorError, setVendorError] = useState("");
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [stage, setStage] = useState<"idle" | "confirm" | "busy">("idle");
  const [progress, setProgress] = useState("");
  // ONE vendor for the whole batch, picked (or added, code included) at the top
  // — rows carry no vendor of their own (user, 2026-12-10). Each row still
  // stores it as vendor_id, filled from here, so the ERP file is unchanged.
  const [vendorId, setVendorId] = useState<number | null>(null);
  const loaded = useRef(false);

  // The table survives a reload: kept in this browser until it is submitted.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Row[] | null;
      if (Array.isArray(saved) && saved.length) setRows(saved.map((r) => normalizeRow(r)));
      const v = Number(localStorage.getItem(VENDOR_KEY)) || (Array.isArray(saved) ? saved.find((r) => r?.vendor_id)?.vendor_id : null) || null;
      setVendorId(v);
    } catch { /* a broken draft is dropped */ }
    loaded.current = true;
  }, []);
  useEffect(() => { if (loaded.current) localStorage.setItem(DRAFT_KEY, JSON.stringify(rows)); }, [rows]);
  useEffect(() => { if (loaded.current) localStorage.setItem(VENDOR_KEY, vendorId ? String(vendorId) : ""); }, [vendorId]);
  const withVendor = useCallback((r: Row): Row => (r._done ? r : { ...r, vendor_id: vendorId }), [vendorId]);
  // "Nhập thuốc mới" on a prescribed name: into the first empty row, else a new one.
  useEffect(() => {
    if (!seed) return;
    setRows((rs) => {
      const row = { ...emptyRow(), name: seed.name, active: seed.active, rx_names: seed.rx_names };
      const i = rs.findIndex((r) => isBlank(r) && !r._done);
      return i < 0 ? [...rs, row] : rs.map((r, j) => (j === i ? row : r));
    });
  }, [seed]);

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
    const p = rowProblems(withVendor(r), vendors).filter((x) => x !== "nhà cung cấp" && x !== "mã nhà cung cấp");
    if (r.code.trim() && rows.some((x, j) => j !== i && x.code.trim() === r.code.trim())) p.push("mã trùng dòng khác");
    if (r.code.trim() && skuCodes.some((c) => c.code === r.code.trim())) p.push("mã đã có trên KiotViet");
    return p;
  }), [rows, vendors, skuCodes, withVendor]);
  const vendor = vendors.find((v) => v.id === vendorId) ?? null;
  const vendorProblem = !vendor ? "chọn nhà cung cấp của lô" : !vendor.code ? `điền mã nhà cung cấp ${vendor.name}` : "";
  const ready = live.length > 0 && !vendorProblem && problems.every((p) => p.length === 0);
  const todo = live.filter((r) => !r._done).length;
  const done = live.length - todo;
  const waiting = problems.filter((p) => p.length > 0).length;
  /** The rows holding the submit back, in words beside the button (the column is off to the right). */
  const order = useMemo(() => rows.map((_, i) => i), [rows]);
  const shownAs = useMemo(() => { const m: number[] = []; order.forEach((i, n) => { m[i] = n + 1; }); return m; }, [order]);
  const blockers = order.flatMap((i) => (problems[i].length && !isBlank(rows[i]) && !rows[i]._done ? [[shownAs[i], problems[i].join(", ")] as const] : []));

  const edit = (i: number, patch: Partial<Row>) => { setStage("idle"); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch, _error: undefined } : r))); };
  const pick = (i: number, it: DavItem) => {
    setStage("idle");
    setRows((rs) => withCode(rs.map((r, j) => {
      if (j !== i) return r;
      const next = pickIntoRow(r, it);
      // a new drug starts with the prescribed names plainly its own ticked; the same drug keeps what was ticked
      const plain = rxNamesFor(rxNames, it.product, drugOf(next));
      // a row never picked before keeps what it was started with ("Nhập thuốc mới" from a name)
      const kept = r.reg_no.trim() ? next.rx_names : r.rx_names;
      return { ...next, rx_names: kept.length && r.reg_no.trim() ? kept : [...new Set([...kept, ...plain])], _error: undefined };
    }), i));
  };

  // Excel: tab between cells, newline between rows. Fills right and down from the
  // cell pasted into, adding rows as needed; a single value pastes normally.
  const paste = (i: number, col: (typeof PASTE_COLUMNS)[number]) => (e: ClipboardEvent) => {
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

  const submit = async () => {
    setStage("busy");
    let list = rows.map(withVendor);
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
            catalog: { ingredient: r.ingredient, strength: r.strength, active: r.active, dosage_form: r.dosage_form, rx_names: r.rx_names.filter((k) => rxNames.some((n) => n.written_key === k)) },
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
        if (error) { toast.error(`Dừng ở dòng ${shownAs[i] ?? i + 1}: ${error}`); return; }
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
      setVendorId(null);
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

  const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      {vendorError && <p role="alert" className="mx-3 mt-2 text-xs text-red-700">Không tải được nhà cung cấp: {vendorError}</p>}
      <BatchVendor vendors={vendors} value={vendorId} disabled={busy || done > 0} onChange={(id) => { setStage("idle"); setVendorId(id); }} onChanged={loadVendors} />

      <div className="relative mt-2 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="sticky left-0 z-10 bg-white" />
              <Group span={4} icon={Pill} label="Thuốc" hint="Gõ Tên thuốc rồi chọn từ DAV, hoặc dán từ Excel vào ô đầu (cột theo thứ tự bảng)" />
              <Group span={2} icon={Package} label="Hộp" hint="Ô vàng: DAV ghi nhiều loại hộp — chọn hộp nhà cung cấp bán" />
              <Group span={2} icon={ShoppingCart} label="Mua vào" hint="Giá 1 hộp như nhà cung cấp báo, đã gồm VAT" />
              <Group span={2} icon={BadgeCheck} label="Đăng ký" />
              <Group span={1} icon={Stethoscope} label="Bác sĩ kê" hint="Tên bác sĩ đã kê mà chưa gắn thuốc: tick tên thuốc này đáp ứng, sẽ gắn khi tạo" />
              <Group span={2} icon={Calculator} label="Tự tính" right hint="Giá bán = giá tối đa cho 1 đơn vị theo Nghị định 163/2025" />
              <th colSpan={2} />
            </tr>
            <tr className="text-left text-slate-600">
              <th className="sticky left-0 z-10 w-12 min-w-12 bg-white px-1.5 py-1 font-medium">#</th>
              {COLS.map((c) => <th key={c.key} className={`${c.w} px-1 py-1 font-medium ${c.key === "name" ? STICKY_NAME + " bg-white" : ""}`}>{c.key === "name"
                ? <span className="flex items-center gap-1">{c.label}<span title="Dán được từ Excel vào ô này"><ClipboardPaste aria-hidden="true" className="size-3.5 text-slate-400" /><span className="sr-only">Dán được từ Excel</span></span></span>
                : c.label}</th>)}
              <th className="min-w-20 px-1 py-1 font-medium">Tên kê đơn</th>
              <th className="min-w-24 px-1 py-1 text-right font-medium" title="Giá mua 1 hộp ÷ số đv / hộp ÷ (1 + VAT) — cột giá mua trong file ERP">Giá mua 1 đv trước VAT</th>
              <th className="min-w-24 px-1 py-1 text-right font-medium" title="Giá tối đa cho khách, 1 đơn vị, theo Nghị định 163/2025">Giá bán 1 đv</th>
              <th className="min-w-40 px-1 py-1 font-medium">Tình trạng</th>
              <th className="px-1 py-1"><span className="sr-only">Xoá</span></th>
            </tr>
          </thead>
          <tbody>
            {order.map((i, n) => {
              const r = rows[i];
              const num = n + 1;
              const off = busy || Boolean(r._done);
              const unitCost = costInclVat(r);
              const price = finalPrice(String(unitCost || ""), null)?.price;
              const autoPerBox = perBox({ ...r, per_box: "" });
              const pending = packPending(packAll(r), r.packaging);
              const p = problems[i];
              const bg = r._done ? "bg-emerald-50" : r._error ? "bg-red-50" : "bg-white";
              const field = (k: "code" | "active" | "unit" | "packaging" | "per_box" | "box_cost" | "vat" | "reg_no", extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
                <input className={cell} value={r[k]} disabled={off} onPaste={paste(i, k)} aria-label={`${COLS.find((c) => c.key === k)?.label} dòng ${num}`}
                  onChange={(e) => edit(i, { [k]: k === "code" ? e.target.value.toUpperCase().replace(/\s+/g, "") : k === "box_cost" || k === "per_box" ? e.target.value.replace(/[^\d]/g, "") : e.target.value } as Partial<Row>)}
                  {...extra} />
              );
              return (
                <Fragment key={i}>
                <tr className={bg}>
                  <td className={`sticky left-0 z-10 w-12 min-w-12 px-1.5 ${bg}`}>
                    <span className="flex items-center gap-1 text-slate-600">{num}<RowMark r={r} p={p} /></span>
                  </td>
                  <td className={`px-0.5 py-0.5 ${STICKY_NAME} ${bg}`}>
                    <DrugNameBox compact className={cell} value={r.name} disabled={off} placeholder="Tên hoặc SĐK"
                      onChange={(v) => edit(i, { name: v })} onPick={(it) => pick(i, it)} onPaste={paste(i, "name")} />
                  </td>
                  <td className="px-0.5 py-0.5">{field("code", { onFocus: () => setRows((rs) => withCode(rs, i)) })}</td>
                  <td className="px-0.5 py-0.5">
                    {/* the whole text, wrapped: an ingredient list with its strengths runs long (user, 2026-12-10) */}
                    <textarea rows={1} className={`${cell.replace("h-8", "min-h-8")} block resize-none py-1.5 leading-snug [field-sizing:content]`} value={r.active} disabled={off}
                      onPaste={paste(i, "active")} aria-label={`Hoạt chất, hàm lượng dòng ${num}`}
                      title={r.name && r.active ? `Tên ERP: ${r.name}/${r.active.toUpperCase()}` : undefined}
                      onChange={(e) => edit(i, { active: e.target.value.replace(/\n/g, " ") })} />
                  </td>
                  <td className="px-0.5 py-0.5">{field("unit", { list: "selling-units" })}</td>
                  <td className="px-0.5 py-0.5">
                    <PackField className={cell} all={packAll(r)} value={r.packaging} disabled={off} onPaste={paste(i, "packaging")}
                      label={`Quy cách dòng ${num}`} onChange={(v) => edit(i, { packaging: v, per_box: "", pack_all: packAll(r) })} />
                  </td>
                  <td className="px-0.5 py-0.5">
                    <PerBoxField className={cell} value={r.per_box} disabled={off} onPaste={paste(i, "per_box")}
                      auto={autoPerBox} pending={pending} label={`Số đv / hộp dòng ${num}`}
                      onChange={(v) => edit(i, { per_box: v })} />
                  </td>
                  <td className="px-0.5 py-0.5">{field("box_cost", { inputMode: "numeric", className: `${cell} text-right tabular-nums`, value: r.box_cost ? Number(r.box_cost).toLocaleString("vi-VN") : "" })}</td>
                  <td className="px-0.5 py-0.5">{field("vat", { inputMode: "decimal", className: `${cell} text-right` })}</td>
                  <td className="px-0.5 py-0.5">{field("reg_no")}</td>
                  <td className="px-0.5 py-0.5 text-center">
                    <input type="checkbox" checked={r.rx} disabled={off} aria-label={`Kê đơn dòng ${num}`} onChange={(e) => edit(i, { rx: e.target.checked })} />
                  </td>
                  <td className="px-0.5">
                    <RxPicker names={rxNames} product={r.name} drug={drugOf(r)} value={r.rx_names} disabled={off} row={num}
                      onChange={(v) => edit(i, { rx_names: v })} />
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
                    <Button type="button" size="xs" variant="ghost" disabled={off} aria-label={`Xoá dòng ${num}`}
                      onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [emptyRow()]))}><Trash2 aria-hidden="true" /></Button>
                  </td>
                </tr>
                </Fragment>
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
            {vendorProblem && live.length > 0 ? (
              <span className="inline-flex items-center gap-1 text-xs text-amber-800">
                <Building2 aria-hidden="true" className="size-3.5 shrink-0" /> Cả lô: {vendorProblem}
              </span>
            ) : blockers.length > 0 && (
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

/** The drug a row stands for, as the prescribed-name matching reads it. */
const drugOf = (r: ImportRow) => ({
  ingredient: cleanIngredient(r.ingredient || r.active),
  strength: cleanStrength(r.strength || (/\d/.test(r.active) ? r.active : "")),
});

/** Where the picker's list floats: under its button, or above it near the bottom. */
function spot(b: HTMLElement | null): { top: number; left: number } | null {
  const r = b?.getBoundingClientRect();
  if (!r) return null;
  const below = window.innerHeight - r.bottom > 340;
  return { top: below ? r.bottom + 4 : Math.max(8, r.top - 344), left: Math.max(8, Math.min(r.left, window.innerWidth - 368)) };
}

/** "Tên kê đơn": which prescribed names still waiting in "Cần gắn thuốc" this product
 *  answers. Closest first; the ticked ones are linked when the row is created. The
 *  list floats (position: fixed) because the table scrolls and would clip it. */
function RxPicker({ names, product, drug, value, disabled, row, onChange }: {
  names: UnmappedName[]; product: string; drug: { ingredient: string; strength: string }; value: string[];
  disabled?: boolean; row: number; onChange: (v: string[]) => void;
}) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [q, setQ] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const ranked = useMemo(() => names
    .map((n) => ({ n, score: rxScore(n, product, drug) }))
    .sort((a, b) => b.score - a.score || b.n.lines - a.n.lines), [names, product, drug]);
  const related = ranked.filter((x) => x.score >= 2 && !value.includes(x.n.written_key)).length;
  const shown = ranked.filter(({ n }) => !q.trim() || fold(q).split(" ").filter(Boolean).every((w) => fold(`${n.name} ${n.ingredient} ${n.dosage}`).includes(w))).slice(0, 60);

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => { if (!panel.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setAt(null); btn.current?.focus(); } };
    // the table scrolls sideways (and the page down): follow the button rather than close
    const away = (e: Event) => { if (!panel.current?.contains(e.target as Node)) { const p = spot(btn.current); if (p) setAt(p); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", away, true);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", key); window.removeEventListener("scroll", away, true); };
  }, [at]);

  const open = () => { setQ(""); setAt(spot(btn.current)); };
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  const label = value.length ? `${value.length} tên kê đơn sẽ gắn` : related ? `${related} tên kê đơn có thể là thuốc này` : "Chưa gắn tên kê đơn nào";

  return (
    <>
      <button ref={btn} type="button" disabled={disabled || names.length === 0} onClick={() => (at ? setAt(null) : open())}
        aria-label={`Tên kê đơn dòng ${row}: ${label}`} aria-expanded={Boolean(at)} title={label}
        className={`flex h-8 w-full items-center justify-center gap-1 rounded border px-1.5 text-xs disabled:opacity-50 ${value.length ? "border-emerald-300 bg-emerald-50 text-emerald-800" : related ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-300 bg-white text-slate-500"}`}>
        <Stethoscope aria-hidden="true" className="size-3.5" />{value.length || (related ? `${related}?` : "—")}
      </button>
      {at && (
        <div ref={panel} role="dialog" aria-label={`Tên kê đơn dòng ${row}`} style={{ top: at.top, left: at.left }}
          className="fixed z-50 flex max-h-80 w-90 flex-col rounded-md border border-slate-200 bg-white text-xs shadow-lg">
          <label className="relative border-b border-slate-200 p-1.5">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 size-3.5 text-slate-500" />
            <span className="sr-only">Tìm tên kê đơn</span>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tên, hoạt chất…"
              className="h-8 w-full rounded border border-slate-300 pl-7 pr-2 outline-none placeholder:text-slate-500 focus-visible:border-sky-500" />
          </label>
          <ul className="overflow-y-auto py-1">
            {shown.length === 0 && <li className="px-3 py-2 text-slate-600">Không có tên nào khớp</li>}
            {shown.map(({ n, score }) => (
              <li key={n.written_key}>
                <label className="flex cursor-pointer items-start gap-2 px-3 py-1.5 hover:bg-slate-50">
                  <input type="checkbox" className="mt-0.5" checked={value.includes(n.written_key)} onChange={() => toggle(n.written_key)} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-slate-900">{n.name || "(không tên)"}</span>
                    {score >= 2 && <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] font-medium text-sky-800">{score === 3 ? "trùng" : "cùng hoạt chất"}</span>}
                    <span className="block text-slate-600">{[n.ingredient, n.dosage].filter(Boolean).join(" · ") || "—"} · {n.lines} lần kê</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// ── Nhà cung cấp của lô: ONE vendor for every row (user, 2026-12-10) ────────
// The one place a vendor is picked, added (name + code together) or given the
// code it still lacks. A vendor without a code holds the whole batch back.
const ONE_VENDOR = "Mọi dòng trong bảng dùng nhà cung cấp này. Hàng của nhà cung cấp khác: tạo xong lô này rồi nhập lô sau.";
function BatchVendor({ vendors, value, disabled, onChange, onChanged }: {
  vendors: Vendor[]; value: number | null; disabled: boolean;
  onChange: (id: number | null) => void; onChanged: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [fix, setFix] = useState("");
  const [saving, setSaving] = useState(false);
  const v = vendors.find((x) => x.id === value) ?? null;
  const small = cell.replace("w-full", "");
  const sorted = [...vendors].sort((a, b) => a.name.localeCompare(b.name, "vi"));

  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    try { await fn(); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const add = () => run(async () => {
    const { vendor } = await getJson<{ vendor: Vendor }>("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { name, code }));
    await onChanged();
    onChange(vendor.id);
    setAdding(false); setName(""); setCode("");
    toast.success(`Đã thêm ${vendor.name}`);
  });
  const saveCode = () => run(async () => {
    if (!v) return;
    await getJson("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { id: v.id, code: fix }, "PATCH"));
    await onChanged();
    setFix("");
    toast.success(`Đã lưu mã của ${v.name}`);
  });

  return (
    <div className={`mx-3 mt-2 flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-2 text-xs ${v?.code ? "border-slate-200" : "border-amber-300 bg-amber-50"}`}>
      <label htmlFor="batch-vendor" className="flex items-center gap-1.5 font-semibold text-slate-800">
        <Building2 aria-hidden="true" className="size-4 text-sky-700" /> Nhà cung cấp của lô *
      </label>
      {adding ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input autoFocus className={`${small} w-80`} value={name} placeholder="Tên công ty" aria-label="Tên nhà cung cấp mới"
            onChange={(e) => setName(e.target.value)} />
          <input className={`${small} w-28`} value={code} placeholder="Mã V001234" aria-label="Mã nhà cung cấp mới"
            onChange={(e) => setCode(e.target.value.toUpperCase().trim())} />
          <Button type="submit" size="xs" disabled={saving || name.trim().length < 3}>Thêm</Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(false)}>Huỷ</Button>
        </form>
      ) : (
        <>
          <select id="batch-vendor" className={`${small} w-96`} value={value ?? ""} disabled={disabled}
            onChange={(e) => { setFix(""); onChange(Number(e.target.value) || null); }}>
            <option value="">— chọn nhà cung cấp —</option>
            {sorted.map((x) => <option key={x.id} value={x.id}>{x.code ? `${x.name} · ${x.code}` : `${x.name} · chưa có mã`}</option>)}
          </select>
          {v && !v.code && (
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void saveCode(); }}>
              <TriangleAlert aria-hidden="true" className="size-3.5 text-amber-700" />
              <input className={`${small} w-28 border-amber-400`} value={fix} placeholder="V001234" aria-label={`Mã của ${v.name}`}
                onChange={(e) => setFix(e.target.value.toUpperCase().trim())} />
              <Button type="submit" size="xs" disabled={saving || !fix}>Lưu mã</Button>
            </form>
          )}
          {!disabled && (
            <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Nhà cung cấp mới</Button>
          )}
          <span title={ONE_VENDOR} className="inline-flex cursor-help text-slate-400 hover:text-slate-600">
            <Info aria-hidden="true" className="size-3.5" /><span className="sr-only">{ONE_VENDOR}</span>
          </span>
        </>
      )}
    </div>
  );
}
