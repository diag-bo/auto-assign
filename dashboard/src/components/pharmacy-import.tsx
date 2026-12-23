"use client";

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type InputHTMLAttributes } from "react";
import { toast } from "sonner";
import { Popover } from "radix-ui";
import { BadgeCheck, Building2, ChevronDown, ChevronRight, History, Calculator, Cloud, GripVertical, Mail, MessagesSquare, Search, X, Stethoscope, Tag, CircleCheck, CircleX, ClipboardPaste, Download, Loader2, Package, Pill, Plus, ShoppingCart, Trash2, TriangleAlert, Upload, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DrugNameBox } from "@/components/pharmacy-dav-registry";
import { LongText } from "@/components/pharmacy-long-text";
import { RegBadge } from "@/components/pharmacy-reg-badge";
import { VendorSend, type SendVia } from "@/components/pharmacy-vendor-send";
import { finalPrice, PackField, packPending, PerBoxField, TierCard, vnd } from "@/components/pharmacy-price-calc";
import { cleanIngredient, cleanStrength, fold, type DavItem } from "@/lib/pharmacy-drugs";
import { rxNamesFor, rxScore } from "@/lib/pharmacy-rx-match";
import { bareName, isSameName, nextDrugCode } from "@/lib/pharmacy-pricing";
import { normalizeRegNo } from "@/lib/pharmacy-decree163";
import { adoptLocal, cleanDraft, mergeDraft, sameDraft, withIds, type Draft, type DraftRow, type StoredDraft } from "@/lib/pharmacy-import-draft";
import {
  batchName, costExVat, costInclVat, emptyRow, erpCsv, isDrug, KIND_LABEL, normalizeRow, packAll, pasteFrom, patientPrice, perBox, priceCsv, priceName, priceProblems, pickIntoRow, isBlank, parseClipboard, rowProblems, sellPrice, setPasted,
  type ImportRow, type ItemKind, type PasteColumn, type Vendor, vendorLabel, VENDORS_CHANGED,
} from "@/lib/pharmacy-import";
import type { SkuCode, UnmappedName } from "@/app/api/pharmacy/drugs/route";

// /pharmacy, tab "Nhập thuốc mới" — a table to type or paste from Excel, one row
// per new item. Submitting creates every row in KiotViet, one at a time, then saves
// the batch and downloads the ERP import file (lib/pharmacy-import.ts). The table
// is SHARED (2026-12-14): one copy in the pharmacy database, saved a moment after
// typing stops, read on open and when the window comes back — no polling
// (lib/pharmacy-import-draft.ts, /api/pharmacy/import-draft). Until its migration
// is run it falls back to this browser's own copy, as before.

type Row = DraftRow;
interface Batch { id: number; name: string; row_count: number; created_by: string; created_at: string }

const DRAFT_KEY = "pharmacy-import-draft-v1";   // the per-browser table before 2026-12-14: adopted once, then removed
const SAVE_AFTER_MS = 1200;
const PAUSE_MS = 1000;
const cell = "h-8 w-full rounded border border-slate-300 bg-white px-1.5 text-xs outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30 disabled:bg-slate-50 disabled:text-slate-500";
const VENDOR_KEY = "pharmacy-import-vendor-v1";   // one vendor per batch, 2026-12-10 (read once to migrate)
const GROUPS_KEY = "pharmacy-import-groups-v1";
/** A row started from "Cần gắn thuốc": the prescribed name, ticked to link. `nonce` makes each click a new row. */
export interface RowSeed { name: string; active: string; rx_names: string[]; nonce: number }
/** What /api/pharmacy/kiotviet did in Danh mục for the row (lib/pharmacy-catalog.ts). */
type Catalogued = { drug_id: number; added: boolean; names: number } | { error: string };
/** A title starts (or, over numbers, ends) where the text INSIDE the box below it does:
 *  2px cell + 1px border + 6px box padding. */
const HEAD = "px-[9px] py-1.5 font-medium";
/** Text with no box of its own, on the same first line and edge as the boxes beside it.
 *  Rows are aligned to the TOP: the note under a SĐK or a wrapped ingredient used to
 *  push that one box up out of its row (user, 2026-12-21). */
const PLAIN = "px-[9px] pb-0.5 pt-[11px] leading-4";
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
/** A row's vendor group: its vendor, 0 = none yet. */
const keyOf = (r: ImportRow) => r.vendor_id ?? 0;
const strip = ({ _done, _error, _id, ...r }: Row): ImportRow => { void _done; void _error; void _id; return r; };
const blankTable = (): Row[] => withIds([emptyRow(), emptyRow(), emptyRow()]);
type Sync = { state: "loading" | "local" | "saved" | "saving" | "error"; at?: string | null; by?: string; error?: string };

/** One header row (user, 2026-12-10): the old group words live on as an icon + hover hint on the first column of each group. */
const COLS: { key: PasteColumn; label: string; w: string; icon?: LucideIcon; hint?: string; right?: boolean }[] = [
  { key: "name", label: "Tên thuốc / sản phẩm *", w: "min-w-52", icon: Pill, hint: "Thuốc: gõ tên rồi chọn từ DAV. TPCN / TBYT: gõ tên (đổi Loại ở cột Loại). Hoặc dán từ Excel vào ô này (cột theo thứ tự bảng, bỏ qua Hàm lượng)" },
  { key: "code", label: "Mã hàng *", w: "min-w-28" },
  { key: "active", label: "Hoạt chất *", w: "min-w-52", hint: "Như DAV ghi, thường kèm hàm lượng — phần sau dấu / của tên ERP" },
  { key: "strength", label: "Hàm lượng", w: "min-w-24", hint: "DAV tự điền khi chọn thuốc; gõ tay được. Gửi sang KiotViet và Danh mục, file ERP không có cột này" },
  { key: "unit", label: "Đơn vị *", w: "min-w-20" },
  { key: "packaging", label: "Quy cách *", w: "min-w-44", icon: Package, hint: "Ô vàng: DAV ghi nhiều loại hộp — chọn hộp nhà cung cấp bán" },
  { key: "per_box", label: "Số đv / hộp *", w: "min-w-16", right: true },
  { key: "box_cost", label: "Giá mua 1 hộp gồm VAT *", w: "min-w-28", right: true, icon: ShoppingCart, hint: "Giá 1 hộp như nhà cung cấp báo, đã gồm VAT" },
  { key: "vat", label: "VAT % *", w: "min-w-16", right: true },
  { key: "reg_no", label: "SĐK / số công bố", w: "min-w-28", icon: BadgeCheck },
  { key: "rx", label: "Loại", w: "min-w-32", hint: "Thuốc (kê đơn / không kê đơn): giá theo Nghị định 163. TPCN, TBYT: ngoài Nghị định 163 — tự gõ giá bán, tạo trên KiotViet là hàng hóa, không vào Danh mục thuốc" },
];

export function PharmacyImport({ skuCodes, rxNames = [], seed, onCreated }: { skuCodes: SkuCode[]; rxNames?: UnmappedName[]; seed?: RowSeed | null; onCreated?: () => void }) {
  const [rows, setRows] = useState<Row[]>(blankTable);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorError, setVendorError] = useState("");
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [stage, setStage] = useState<"idle" | "confirm" | "busy">("idle");
  const [progress, setProgress] = useState("");
  // Rows sit in VENDOR GROUPS (user, 2026-12-10): each group's header is the one
  // place its vendor is picked, added or given its code, and a row moves to
  // another group by dragging its handle (or the handle's menu). The row still
  // carries vendor_id — that IS its group — so the ERP file is unchanged. `groups`
  // only keeps the order and the empty groups; 0 = the group with no vendor yet.
  const [groups, setGroups] = useState<number[]>([]);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const loaded = useRef(false);
  const [sync, setSync] = useState<Sync>({ state: "loading" });
  // What this browser last saw on the server (the merge base) and its revision.
  const base = useRef<Draft>({ rows: [], groups: [] });
  const rev = useRef(0);
  const shared = useRef(false);
  const saving = useRef(false);
  const latest = useRef<Draft>({ rows, groups });
  latest.current = { rows, groups };
  const busyRef = useRef(false);

  const readLocal = (): Draft | null => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Row[] | null;
      const batchVendor = Number(localStorage.getItem(VENDOR_KEY)) || null;   // a draft from the one-vendor days
      const g = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]") as number[];
      if (!Array.isArray(saved) || !saved.length) return null;
      return cleanDraft({ rows: saved.map((r) => ({ ...r, vendor_id: r.vendor_id ?? batchVendor })), groups: Array.isArray(g) ? g : [] });
    } catch { return null; }   // a broken draft is dropped
  };
  const dropLocal = () => { try { for (const k of [DRAFT_KEY, VENDOR_KEY, GROUPS_KEY]) localStorage.removeItem(k); } catch { /* no storage */ } };
  const show = (d: Draft) => { setRows(d.rows.length ? withIds(d.rows) : blankTable()); setGroups(d.groups); };

  // Open: the shared table, with this browser's old table joined in once.
  useEffect(() => {
    let gone = false;
    (async () => {
      const local = readLocal();
      try {
        const d = await getJson<StoredDraft & { missing?: boolean }>("/api/pharmacy/import-draft");
        if (gone) return;
        if (d.missing) {   // migration not run yet: the per-browser table, as before
          if (local) show(local);
          setSync({ state: "local" });
        } else {
          shared.current = true;
          const server = cleanDraft(d);
          base.current = server; rev.current = d.revision;
          show(local ? adoptLocal(server, local) : server);
          setSync({ state: "saved", at: d.updated_at, by: d.updated_by });
        }
      } catch (e) {
        if (gone) return;
        if (local) show(local);
        setSync({ state: "error", error: `Không đọc được bảng chung: ${e instanceof Error ? e.message : String(e)}` });
      }
      loaded.current = true;
    })();
    return () => { gone = true; };
  }, []);

  /** Save what is on screen if it differs from the server; on a lost race, merge and go again. */
  const save = useCallback(async () => {
    if (!shared.current || saving.current || busyRef.current) return;   // a submit saves once it is over
    const mine = latest.current;
    const ided = withIds(mine.rows);
    if (ided !== mine.rows) { setRows(ided); return; }   // ids first; the change brings us back here
    if (sameDraft(mine, base.current)) return;
    saving.current = true;
    setSync((s) => ({ ...s, state: "saving" }));
    try {
      const res = await fetch("/api/pharmacy/import-draft", post("", { ...mine, revision: rev.current }, "PUT"));
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        base.current = mine; rev.current = body.revision;
        dropLocal();
        setSync({ state: "saved", at: body.updated_at, by: body.updated_by });
      } else if (res.status === 409 && body.draft) {
        const theirs = cleanDraft(body.draft);
        const merged = mergeDraft(base.current, latest.current, theirs);
        base.current = theirs; rev.current = body.draft.revision;
        show(merged);
        setSync({ state: "saved", at: body.draft.updated_at, by: body.draft.updated_by });
      } else {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
    } catch (e) {
      setSync({ state: "error", error: `Chưa lưu được: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      saving.current = false;
    }
    if (!sameDraft(latest.current, base.current)) setTimeout(() => void save(), SAVE_AFTER_MS);
  }, []);

  // A moment after the last change, save; before the migration, this browser only.
  useEffect(() => {
    if (!loaded.current) return;
    if (!shared.current) {
      if (sync.state === "local") { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(rows)); localStorage.setItem(GROUPS_KEY, JSON.stringify(groups)); } catch { /* private mode */ } }
      return;
    }
    const t = setTimeout(() => void save(), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [rows, groups, save, sync.state]);

  // Coming back to the window: what others typed meanwhile (one small read, no timer).
  const pull = useCallback(async () => {
    if (!shared.current || saving.current || busyRef.current) return;
    try {
      const d = await getJson<StoredDraft & { missing?: boolean }>("/api/pharmacy/import-draft");
      if (d.missing || d.revision === rev.current || saving.current || busyRef.current) return;
      const theirs = cleanDraft(d);
      const merged = mergeDraft(base.current, latest.current, theirs);
      base.current = theirs; rev.current = d.revision;
      show(merged);
      setSync({ state: "saved", at: d.updated_at, by: d.updated_by });
    } catch { /* the next save or return tries again */ }
  }, []);
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") void pull(); };
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);
    return () => { window.removeEventListener("focus", onShow); document.removeEventListener("visibilitychange", onShow); };
  }, [pull]);

  // "Nhập thuốc mới" on a prescribed name: into the first empty row, else a new one.
  useEffect(() => {
    if (!seed) return;
    setRows((rs) => {
      const row = { ...emptyRow(), name: seed.name, active: seed.active, rx_names: seed.rx_names };
      const i = rs.findIndex((r) => isBlank(r) && !r._done);
      return i < 0 ? [...rs, { ...row, vendor_id: rs.at(-1)?.vendor_id ?? null }] : rs.map((r, j) => (j === i ? { ...row, vendor_id: r.vendor_id } : r));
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
  useEffect(() => {
    const reload = () => void loadVendors();
    window.addEventListener(VENDORS_CHANGED, reload);
    return () => window.removeEventListener(VENDORS_CHANGED, reload);
  }, [loadVendors]);

  const live = rows.filter((r) => !isBlank(r));
  const busy = stage === "busy";
  busyRef.current = busy;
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
    // one drug, two vendors = two codes; twice under ONE vendor is a slip (user, 2026-12-22)
    if (r.vendor_id && rows.some((x, j) => j !== i && x.vendor_id === r.vendor_id && isSameName(x.name, r.name))) p.push("trùng thuốc cùng nhà cung cấp");
    if (r.code.trim() && skuCodes.some((c) => c.code === r.code.trim())) p.push("mã đã có trên KiotViet");
    return p;
  }), [rows, vendors, skuCodes]);
  const ready = live.length > 0 && problems.every((p) => p.length === 0);
  const todo = live.filter((r) => !r._done).length;
  const done = live.length - todo;
  const waiting = problems.filter((p) => p.length > 0).length;
  /** The rows holding the submit back, in words beside the button (the column is off to the right). */
  // Groups in the order kept, then any vendor only the rows name; rows in table order inside.
  const keys = useMemo(() => [...new Set([...groups, ...rows.map(keyOf)])], [groups, rows]);
  const order = useMemo(() => keys.flatMap((k) => rows.flatMap((r, i) => (keyOf(r) === k ? [i] : []))), [keys, rows]);
  const shownAs = useMemo(() => { const m: number[] = []; order.forEach((i, n) => { m[i] = n + 1; }); return m; }, [order]);
  const blockers = order.flatMap((i) => (problems[i].length && !isBlank(rows[i]) && !rows[i]._done ? [[shownAs[i], problems[i].join(", ")] as const] : []));

  const edit = (i: number, patch: Partial<Row>) => { setStage("idle"); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch, _error: undefined } : r))); };
  const pick = (i: number, it: DavItem) => {
    setStage("idle");
    setRows((rs) => withCode(rs.map((r, j) => {
      if (j !== i) return r;
      const next = { ...pickIntoRow(r, it), vendor_id: r.vendor_id };   // the row stays in its vendor's group
      // a new drug starts with the prescribed names plainly its own ticked; the same drug keeps what was ticked
      const plain = rxNamesFor(rxNames, it.product, drugOf(next));
      // a row never picked before keeps what it was started with ("Nhập thuốc mới" from a name)
      const kept = r.reg_no.trim() ? next.rx_names : r.rx_names;
      return { ...next, rx_names: kept.length && r.reg_no.trim() ? kept : [...new Set([...kept, ...plain])], _error: undefined };
    }), i));
  };

  // Excel: tab between cells, newline between rows. Fills right and down from the
  // cell pasted into, adding rows as needed; a single value pastes normally.
  const paste = (i: number, col: PasteColumn) => (e: ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (!/[\t\n]/.test(text.replace(/\n$/, ""))) return;
    e.preventDefault();
    const grid = parseClipboard(text);
    const into = pasteFrom(col);
    setStage("idle");
    setRows((rs) => {
      // down the rows of the SAME vendor group, as shown, adding rows to that group
      let next = [...rs];
      const vendor_id = rs[i]?.vendor_id ?? null;
      const mine = next.flatMap((r, j) => ((r.vendor_id ?? null) === vendor_id && j >= i ? [j] : []));
      while (mine.length < grid.length) { next.push({ ...emptyRow(), vendor_id }); mine.push(next.length - 1); }
      grid.forEach((vals, dr) => {
        const at = mine[dr];
        if (next[at]._done) return;
        let r: Row = { ...next[at], _error: undefined };
        vals.forEach((v, dc) => { const k = into[dc]; if (k) r = setPasted(r, k, v, vendors); });
        next[at] = r;
      });
      for (const k of mine.slice(0, grid.length)) next = withCode(next, k);
      return next;
    });
    toast.success(`Đã dán ${grid.length} dòng`);
  };

  const submit = async () => {
    setStage("busy");
    let list = rows;
    const seq = order.filter((i) => !isBlank(list[i]) && !list[i]._done);
    const cat = { linked: 0, added: 0, names: 0, missed: 0 };
    let existed = 0;   // already in KiotViet, nothing created
    const noReg: string[] = [];   // created, but KiotViet did not keep the SĐK
    const tally = (c?: Catalogued) => {
      if (!c || "error" in c) { cat.missed += 1; return; }
      cat.linked += 1; cat.added += c.added ? 1 : 0; cat.names += c.names;
    };
    try {
      for (const [n, i] of seq.entries()) {
        const r = list[i];
        setProgress(`Đang tạo trên KiotViet ${n + 1} / ${seq.length}: ${r.name}`);
        const drugRow = isDrug(r);
        // a TPCN / TBYT is outside Nghị định 163: its price is the one typed (user, 2026-12-19)
        const price = patientPrice(r);
        let done = "", error = "";
        try {
          const res = await getJson<{ product: { code: string; warning?: string }; catalog?: Catalogued }>("/api/pharmacy/kiotviet", post("/api/pharmacy/kiotviet", {
            code: r.code.trim(), name: r.name.trim(), unit: r.unit.trim(), base_price: price, reg_no: normalizeRegNo(r.reg_no) || r.reg_no.trim(),
            ingredient: r.ingredient || r.active, strength: r.strength, packaging: r.packaging.trim(),
            manufacturer: r.company, country: r.country, prescription: drugRow && r.rx, kind: r.kind ?? "drug", vendor_id: r.vendor_id,
            ...(drugRow ? { catalog: { ingredient: r.ingredient, strength: r.strength, active: r.active, dosage_form: r.dosage_form, rx_names: r.rx_names.filter((k) => rxNames.some((n) => n.written_key === k)) } } : {}),
          }));
          done = res.product.code;
          if (res.product.warning) noReg.push(res.product.code);
          if (drugRow) tally(res.catalog);
        } catch (e) {
          const body = (e as { body?: { code?: string; catalog?: Catalogued } }).body;
          if ((e as { status?: number }).status === 409 && body?.code) { done = body.code; existed += 1; if (drugRow) tally(body.catalog); }   // already in KiotViet: keep its code
          else error = e instanceof Error ? e.message : String(e);
        }
        list = list.map((x, j) => (j === i ? { ...x, code: done || x.code, _done: done || undefined, _error: error || undefined } : x));
        setRows(list);
        if (error) { toast.error(`Dừng ở dòng ${shownAs[i] ?? i + 1}: ${error}`); return; }
        if (n < seq.length - 1) await new Promise((ok) => setTimeout(ok, PAUSE_MS));
      }
      setProgress("Đang lưu và xuất file…");
      const out = await getJson<{ name: string; csv: string }>("/api/pharmacy/imports",
        post("/api/pharmacy/imports", { rows: order.map((i) => list[i]).filter((r) => !isBlank(r)).map(strip) }));
      download(out.name, out.csv);
      toast.success(`Đã tạo ${seq.length - existed} sản phẩm${existed ? `, ${existed} đã có sẵn trên KiotViet` : ""} và tải ${out.name}`, {
        description: `Danh mục: ${cat.linked} sản phẩm đã gắn thuốc (${cat.added} thuốc mới), ${cat.names} tên kê đơn đã gắn${cat.missed ? ` · ${cat.missed} chưa gắn được, xem Cần gắn thuốc` : ""}`,
      });
      setRows(blankTable());
      setGroups([]);
      if (noReg.length) {
        toast.warning(`KiotViet không lưu SĐK cho ${noReg.length} thuốc: ${noReg.join(", ")}`, {
          description: "Mở từng sản phẩm trong KiotViet → Chỉnh sửa → điền Số đăng ký, hoạt chất, hàm lượng. Danh mục → Kiểm tra SĐK liệt kê lại.",
          duration: 30000,
        });
      }
      void loadBatches();
      onCreated?.();   // the new drugs are in Danh mục now
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setStage("idle"); setProgress("");
    }
  };

  // A past batch's rows, read on the click that opens it (and kept for the page).
  const [opened, setOpened] = useState<Record<number, ImportRow[] | "loading">>({});
  const batchFile = async (b: Batch) => {
    const r = await getJson<{ name: string; csv: string; rows: unknown }>(`/api/pharmacy/imports?id=${b.id}`);
    const list = (Array.isArray(r.rows) ? r.rows : []).filter((x) => x && typeof x === "object").map((x) => normalizeRow(x as Partial<ImportRow>));
    setOpened((o) => ({ ...o, [b.id]: list }));
    return r;
  };
  const redownload = async (b: Batch) => {
    try { const r = await batchFile(b); download(r.name, r.csv); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const batchPrices = async (b: Batch) => {
    try {
      const { rows: raw } = await batchFile(b);
      const list = (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x === "object").map((x) => normalizeRow(x as Partial<ImportRow>));
      download(b.name.replace("ERP Pharmacy Import", "Gia Thuoc"), priceCsv(list));
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const toggleBatch = async (b: Batch) => {
    if (opened[b.id]) { setOpened(({ [b.id]: _gone, ...o }) => { void _gone; return o; }); return; }
    setOpened((o) => ({ ...o, [b.id]: "loading" }));
    try { await batchFile(b); }
    catch (e) { setOpened(({ [b.id]: _gone, ...o }) => { void _gone; return o; }); toast.error(e instanceof Error ? e.message : String(e)); }
  };

  // ── vendor groups ──
  const vid = (k: number) => (k ? k : null);
  const addRow = (k: number) => { setStage("idle"); setRows((rs) => [...rs, { ...emptyRow(), vendor_id: vid(k) }]); };
  const moveRow = (i: number, k: number) => {
    if (rows[i]?._done || keyOf(rows[i]) === k) return;
    setGroups((g) => (g.includes(k) ? g : [...keys.filter((x) => x !== k), k]));
    edit(i, { vendor_id: vid(k) });
  };
  /** A group's header picked another vendor: its rows follow (into that vendor's group if there is one). */
  const regroup = (from: number, to: number | null) => {
    setStage("idle");
    setRows((rs) => rs.map((r) => (keyOf(r) === from && !r._done ? { ...r, vendor_id: to } : r)));
    setGroups(() => [...new Set(keys.map((k) => (k === from ? to ?? 0 : k)))]);
  };
  const dropGroup = (k: number) => {
    setRows((rs) => { const left = rs.filter((r) => keyOf(r) !== k); return left.length ? left : [emptyRow()]; });
    setGroups(() => keys.filter((x) => x !== k));
  };
  const addGroup = () => {
    if (!keys.includes(0)) setGroups([...keys, 0]);
    addRow(0);
  };
  const [moveMenu, setMoveMenu] = useState<{ i: number; top: number; left: number } | null>(null);
  useEffect(() => {
    if (!moveMenu) return;
    const close = () => setMoveMenu(null);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("mousedown", close); window.addEventListener("scroll", close, true); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("scroll", close, true); window.removeEventListener("keydown", key); };
  }, [moveMenu]);
  const groupName = (k: number) => (k ? vendors.find((v) => v.id === k)?.name ?? "Nhà cung cấp đã xoá" : "Chưa chọn nhà cung cấp");

  // ── one vendor's rows, out of the page (user, 2026-12-21) ──
  const [sending, setSending] = useState<{ via: SendVia; vendor: Vendor; rows: ImportRow[] } | null>(null);
  const rowsOf = (k: number) => order.filter((i) => keyOf(rows[i]) === k && !isBlank(rows[i]));
  const send = (via: SendVia, k: number) => {
    const vendor = vendors.find((v) => v.id === k);
    if (vendor) setSending({ via, vendor, rows: rowsOf(k).map((i) => strip(rows[i])) });
  };
  /** Rows that cannot go into a file yet, named in a toast. */
  const missing = (mine: number[], check: (r: Row) => string[]) => {
    const bad = mine.map((i) => ({ i, p: check(rows[i]) })).filter((x) => x.p.length);
    if (bad.length) toast.error(`Chưa xuất được: ${bad.length} dòng còn thiếu`, { description: bad.slice(0, 5).map(({ i, p }) => `Dòng ${shownAs[i]}: ${p.join(", ")}`).join(" · ") });
    return bad.length > 0;
  };
  /** The selling prices of ONE vendor's rows (user, 2026-12-22). */
  const exportPrices = (k: number) => {
    const mine = rowsOf(k);
    if (missing(mine, priceProblems)) return;
    const name = `${priceName(new Date())} - ${vendors.find((v) => v.id === k)?.code ?? groupName(k)}`;
    download(name, priceCsv(mine.map((i) => strip(rows[i]))));
    toast.success(`Đã tải ${name}.csv`, { description: "Giá bán 1 đơn vị, trước và sau VAT" });
  };
  /** The ERP file of ONE vendor, built here: nothing is created in KiotViet, no batch is kept. */
  const exportErp = (k: number) => {
    const mine = rowsOf(k);
    if (missing(mine, (r) => rowProblems(r, vendors))) return;
    const name = `${batchName(new Date())} - ${vendors.find((v) => v.id === k)?.code}`;
    download(name, erpCsv(mine.map((i) => strip(rows[i])), vendors));
    toast.success(`Đã tải ${name}.csv`, { description: "Chỉ là file: chưa tạo sản phẩm trên KiotViet" });
  };

  const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      {vendorError && <p role="alert" className="mx-3 mt-2 text-xs text-red-700">Không tải được nhà cung cấp: {vendorError}</p>}

      <div className="relative mt-2 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="whitespace-nowrap text-left text-slate-600">
              <th className="sticky left-0 z-10 w-12 min-w-12 bg-white px-1.5 py-1.5 font-medium">#</th>
              {COLS.map((c) => (
                <th key={c.key} title={c.hint} className={`${c.w} ${HEAD} ${c.key === "name" ? STICKY_NAME + " bg-white" : ""} ${c.hint ? "cursor-help" : ""}`}>
                  <Head icon={c.icon} right={c.right}>{c.label}{c.key === "name" && <ClipboardPaste aria-hidden="true" className="size-3.5 text-slate-400" />}</Head>
                </th>
              ))}
              <th className={`min-w-20 cursor-help ${HEAD}`} title="Tên bác sĩ đã kê mà chưa gắn thuốc: tick tên thuốc này đáp ứng, sẽ gắn khi tạo"><Head icon={Stethoscope}>Tên kê đơn</Head></th>
              <th className={`min-w-24 cursor-help text-right ${HEAD}`} title="Tự tính: giá mua 1 hộp ÷ số đv / hộp ÷ (1 + VAT) — cột giá mua trong file ERP"><Head icon={Calculator} right>Giá mua 1 đv trước VAT</Head></th>
              <th className={`min-w-24 text-right ${HEAD}`}><span className="inline-flex items-center justify-end gap-0.5">Giá bán 1 đv <TierCard markup={null} /></span></th>
              <th className={`min-w-40 ${HEAD}`}>Tình trạng</th>
              <th className="px-1 py-1.5"><span className="sr-only">Xoá</span></th>
            </tr>
          </thead>
          {keys.map((k) => {
            const mine = order.filter((i) => keyOf(rows[i]) === k);
            const filled = mine.filter((i) => !isBlank(rows[i])).length;
            const target = dragging !== null && keyOf(rows[dragging]) !== k;
            return (
          <tbody key={k}
            onDragOver={(e) => { if (!target) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(k); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === k ? null : o)); }}
            onDrop={(e) => { e.preventDefault(); if (dragging !== null) moveRow(dragging, k); setDragging(null); setOver(null); }}>
            <tr>
              <td colSpan={COLS.length + 6} className={`border-y px-1.5 py-1.5 ${over === k && target ? "border-sky-400 bg-sky-50" : "border-slate-200 bg-slate-50"}`}>
                <div className="sticky left-1.5 flex w-max max-w-[calc(100vw-5rem)] flex-wrap items-center gap-2">
                  <VendorBox vendors={vendors} value={vid(k)} taken={keys.filter((x) => x !== k)} disabled={busy}
                    onChange={(to) => regroup(k, to)} onChanged={loadVendors} />
                  {filled > 0 && <span className="text-xs text-slate-600">{filled} thuốc</span>}
                  <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => addRow(k)}><Plus aria-hidden="true" /> Dòng</Button>
                  {k > 0 && filled > 0 && (
                    <>
                      <span aria-hidden="true" className="h-5 w-px bg-slate-300" />
                      <Button type="button" size="xs" variant="outline" disabled={busy} title="Soạn tin rồi mở Zalo của nhà cung cấp; bạn bấm gửi" onClick={() => send("zalo", k)}><MessagesSquare aria-hidden="true" /> Zalo</Button>
                      <Button type="button" size="xs" variant="outline" disabled={busy} title="Soạn thư rồi mở Gmail hoặc ứng dụng email; bạn bấm gửi" onClick={() => send("email", k)}><Mail aria-hidden="true" /> Email</Button>
                      <Button type="button" size="xs" variant="outline" disabled={busy} title="Tải file ERP của riêng nhà cung cấp này. Không tạo sản phẩm trên KiotViet" onClick={() => exportErp(k)}><Download aria-hidden="true" /> File ERP</Button>
                      <Button type="button" size="xs" variant="outline" disabled={busy} title="Tải file giá bán 1 đơn vị của nhà cung cấp này: sku, giá trước VAT, giá sau VAT, VAT %" onClick={() => exportPrices(k)}><Tag aria-hidden="true" /> File giá</Button>
                    </>
                  )}
                  {filled === 0 && keys.length > 1 && (
                    <Button type="button" size="xs" variant="ghost" disabled={busy} aria-label={`Bỏ nhóm ${groupName(k)}`} title="Bỏ nhóm trống này" onClick={() => dropGroup(k)}><X aria-hidden="true" /></Button>
                  )}
                  {target && <span className="text-xs font-medium text-sky-700">Thả vào đây</span>}
                </div>
              </td>
            </tr>
            {mine.map((i) => {
              const r = rows[i];
              const num = shownAs[i];
              const off = busy || Boolean(r._done);
              const unitCost = costInclVat(r);
              const priced = finalPrice(String(unitCost || ""), null);
              const price = priced?.price;
              const autoPerBox = perBox({ ...r, per_box: "" });
              const pending = packPending(packAll(r), r.packaging);
              const p = problems[i];
              const twin = skuCodes.find((c) => isSameName(bareName(c.name), r.name));
              const bg = r._done ? "bg-emerald-50" : r._error ? "bg-red-50" : "bg-white";
              const drugRow = isDrug(r);
              const typedPrice = sellPrice(r);
              const field = (k: "code" | "active" | "strength" | "unit" | "packaging" | "per_box" | "box_cost" | "vat" | "reg_no" | "sell_price", extra: Partial<InputHTMLAttributes<HTMLInputElement>> = {}) => (
                <input className={cell} value={r[k]} disabled={off} onPaste={paste(i, k)} aria-label={`${COLS.find((c) => c.key === k)?.label} dòng ${num}`}
                  onChange={(e) => edit(i, { [k]: k === "code" ? e.target.value.toUpperCase().replace(/\s+/g, "") : k === "box_cost" || k === "per_box" || k === "sell_price" ? e.target.value.replace(/[^\d]/g, "") : e.target.value } as Partial<Row>)}
                  {...extra} />
              );
              return (
                <Fragment key={r._id ?? i}>
                <tr className={`align-top ${bg} ${dragging === i ? "opacity-40" : ""}`}>
                  <td className={`sticky left-0 z-10 w-12 min-w-12 px-0.5 ${bg}`}>
                    <span className="flex h-9 items-center gap-0.5 text-slate-600">
                      <button type="button" draggable={!off} disabled={off} aria-label={`Chuyển dòng ${num} sang nhà cung cấp khác`}
                        title="Kéo sang nhóm nhà cung cấp khác, hoặc bấm để chọn"
                        className="cursor-grab rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing disabled:invisible"
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(num)); setDragging(i); }}
                        onDragEnd={() => { setDragging(null); setOver(null); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => { const at = spot(e.currentTarget); if (at) setMoveMenu(moveMenu?.i === i ? null : { i, ...at }); }}>
                        <GripVertical aria-hidden="true" className="size-3.5" />
                      </button>
                      {num}<RowMark r={r} p={p} />
                    </span>
                  </td>
                  <td className={`px-0.5 py-0.5 ${STICKY_NAME} ${bg}`}>
                    {drugRow ? (
                      <DrugNameBox compact className={cell} value={r.name} disabled={off} placeholder="Tên hoặc SĐK"
                        onChange={(v) => edit(i, { name: v })} onPick={(it) => pick(i, it)} onPaste={paste(i, "name")} />
                    ) : (
                      <input className={cell} value={r.name} disabled={off} placeholder={`Tên ${r.kind === "tbyt" ? "thiết bị / vật tư" : "sản phẩm"}`}
                        aria-label={`Tên sản phẩm dòng ${num}`} onPaste={paste(i, "name")} onChange={(e) => edit(i, { name: e.target.value })} />
                    )}
                  </td>
                  <td className="px-0.5 py-0.5">{field("code", { onFocus: () => setRows((rs) => withCode(rs, i)) })}</td>
                  <td className="px-0.5 py-0.5">
                    <LongText className={cell} value={r.active} disabled={off} label={`Hoạt chất dòng ${num}`}
                      placeholder={drugRow ? undefined : "Thành phần (không bắt buộc)"} onPaste={paste(i, "active")}
                      note={r.name && r.active ? `Tên ERP: ${r.name}/${r.active.toUpperCase()}` : undefined}
                      onChange={(v) => edit(i, { active: v })} />
                  </td>
                  <td className="px-0.5 py-0.5">
                    <LongText narrow className={cell} value={r.strength} disabled={off} label={`Hàm lượng dòng ${num}`}
                      onPaste={paste(i, "strength")} onChange={(v) => edit(i, { strength: v })} />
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
                  <td className="px-0.5 py-0.5">
                    {/* one spelling however the invoice wrote it, and what the number says (lib/pharmacy-decree163.ts) */}
                    {field("reg_no", { onBlur: (e) => { const n = normalizeRegNo(e.target.value); if (n && n !== r.reg_no) edit(i, { reg_no: n }); } })}
                    <RegBadge value={r.reg_no} rx={r.rx} />
                  </td>
                  <td className="px-0.5 py-0.5 text-center">
                    <KindSelect kind={r.kind ?? "drug"} rx={r.rx} disabled={off} row={num} onChange={(kind, rx) => edit(i, { kind, rx })} />
                  </td>
                  <td className="px-0.5 py-0.5">
                    {drugRow && (
                      <RxPicker names={rxNames} product={r.name} drug={drugOf(r)} value={r.rx_names} disabled={off} row={num}
                        onChange={(v) => edit(i, { rx_names: v })} />
                    )}
                  </td>
                  <td className={`${PLAIN} text-right tabular-nums text-slate-600`} title={unitCost > 0 ? `Gồm VAT: ${vnd(unitCost)} / ${r.unit || "đv"}` : undefined}>{unitCost > 0 ? vnd(costExVat(r)) : ""}</td>
                  {drugRow ? (
                    <td className={`${PLAIN} text-right font-semibold tabular-nums`}>{priced && price ? <TierCard markup={priced.markup} cost={unitCost}>{vnd(price)}</TierCard> : ""}</td>
                  ) : (
                    <td className="px-0.5 py-0.5">
                      {/* outside Nghị định 163: the price is typed, VAT included (user, 2026-12-19) */}
                      {field("sell_price", { inputMode: "numeric", placeholder: "Gõ giá bán", className: `${cell} text-right font-semibold tabular-nums`,
                        value: r.sell_price ? Number(r.sell_price).toLocaleString("vi-VN") : "",
                        title: unitCost > 0 && typedPrice > 0 ? `Giá mua gồm VAT ${vnd(unitCost)} / ${r.unit || "đv"} · lãi ${Math.round((typedPrice / unitCost - 1) * 1000) / 10}%` : "Giá bán 1 đơn vị, đã gồm VAT" })}
                      {unitCost > 0 && typedPrice > 0 && typedPrice < unitCost && <span className="block text-right text-[11px] text-red-700">thấp hơn giá mua</span>}
                    </td>
                  )}
                  <td className={PLAIN}>
                    {r._done ? <Status icon={CircleCheck} tone="text-emerald-800">Đã tạo {r._done}</Status>
                      : r._error ? <Status icon={CircleX} tone="text-red-800">{r._error}</Status>
                      : isBlank(r) ? null
                      : p.length ? <Status icon={TriangleAlert} tone="text-amber-800">{p.join(", ")}</Status>
                      : twin ? <Status icon={CircleCheck} tone="text-slate-500">{`Sẵn sàng · tạo mã mới, đã có ${twin.code} cùng tên`}</Status>
                      : <Status icon={CircleCheck} tone="text-slate-500">Sẵn sàng</Status>}
                  </td>
                  <td className="px-0.5 py-1.5">
                    <Button type="button" size="xs" variant="ghost" disabled={off} aria-label={`Xoá dòng ${num}`}
                      onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [emptyRow()]))}><Trash2 aria-hidden="true" /></Button>
                  </td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
            );
          })}
        </table>
      </div>
      {sending && <VendorSend {...sending} onClose={() => setSending(null)} />}
      {moveMenu && rows[moveMenu.i] && (
        <div role="menu" style={{ top: moveMenu.top, left: moveMenu.left }} onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 flex w-80 flex-col rounded-md border border-slate-200 bg-white py-1 text-xs shadow-lg">
          <p className="px-2.5 py-1 font-medium text-slate-500">Chuyển dòng {shownAs[moveMenu.i]} sang</p>
          {[...keys.filter((k) => k !== keyOf(rows[moveMenu.i])), ...(keys.includes(0) ? [] : [0])].map((k) => (
            <button key={k} type="button" role="menuitem" className="flex items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-slate-50"
              onClick={() => { moveRow(moveMenu.i, k); setMoveMenu(null); }}>
              {k ? <Building2 aria-hidden="true" className="size-3.5 shrink-0 text-sky-700" /> : <Plus aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />}
              <span className="truncate">{k ? groupName(k) : "Nhóm mới (chọn nhà cung cấp sau)"}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button type="button" size="sm" variant="outline" disabled={busy || keys.includes(0)} onClick={addGroup}
          title={keys.includes(0) ? "Chọn nhà cung cấp cho nhóm đang trống trước" : undefined}><Building2 aria-hidden="true" /> Thêm nhà cung cấp</Button>
        <span className="text-xs text-slate-600">
          {live.length === 0 ? "Chưa có dòng nào" : `${live.length} thuốc`}
          {waiting > 0 && <span className="ml-2 inline-flex items-center gap-0.5 text-amber-800"><TriangleAlert aria-hidden="true" className="size-3.5" /> {waiting} còn thiếu</span>}
          {done > 0 && <span className="ml-2 inline-flex items-center gap-0.5 text-emerald-800"><CircleCheck aria-hidden="true" className="size-3.5" /> {done} đã tạo</span>}
        </span>
        <SyncNote sync={sync} when={when} />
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

      <div className="border-t border-slate-200 px-3 py-2">
        <h3 className="flex items-center gap-1 text-xs font-semibold text-slate-700"><History aria-hidden="true" className="size-3.5" /> Đã gửi trước đây {batches ? `(${batches.length})` : ""}</h3>
        {batches && batches.length === 0 && <p className="mt-1 text-xs text-slate-600">Chưa gửi lần nào.</p>}
        {batches && batches.length > 0 && (
          <ul className="mt-1 divide-y divide-slate-100 text-xs">
            {batches.map((b) => {
              const got = opened[b.id];
              const Chevron = got ? ChevronDown : ChevronRight;
              return (
                <li key={b.id} className="py-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="flex items-center gap-1 rounded text-left hover:text-sky-800 focus-visible:outline-2 focus-visible:outline-sky-600" aria-expanded={!!got} onClick={() => void toggleBatch(b)}>
                      <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
                      <span className="font-medium">{b.name}</span>
                    </button>
                    <span className="text-slate-500">{b.row_count} thuốc · {when(b.created_at)}{b.created_by ? ` · ${b.created_by}` : ""}</span>
                    <Button type="button" size="xs" variant="ghost" className="ml-auto" onClick={() => void redownload(b)}><Download aria-hidden="true" /> Tải file ERP</Button>
                    <Button type="button" size="xs" variant="ghost" title="Giá bán 1 đơn vị: sku, giá trước VAT, giá sau VAT, VAT %" onClick={() => void batchPrices(b)}><Tag aria-hidden="true" /> Tải file giá</Button>
                  </div>
                  {got === "loading" && <p className="flex items-center gap-1 py-1 pl-5 text-slate-500"><Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Đang mở…</p>}
                  {Array.isArray(got) && <PastRows rows={got} vendors={vendors} />}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** The drugs one past submission held, as they were sent (read-only). */
function PastRows({ rows, vendors }: { rows: ImportRow[]; vendors: Vendor[] }) {
  if (!rows.length) return <p className="py-1 pl-5 text-slate-500">Không có dòng nào.</p>;
  const vendorOf = (id: number | null) => { const v = vendors.find((x) => x.id === id); return v ? vendorLabel(v) : id ? `#${id}` : ""; };
  return (
    <div className="mt-1 overflow-x-auto pl-5">
      <table className="w-full text-xs">
        <thead className="text-left text-slate-500">
          <tr>
            <th className="px-1 font-medium">#</th>
            <th className="px-1 font-medium">Tên thuốc</th>
            <th className="px-1 font-medium">Mã hàng</th>
            <th className="px-1 font-medium">Hoạt chất</th>
            <th className="px-1 font-medium">Hàm lượng</th>
            <th className="px-1 font-medium">Quy cách</th>
            <th className="px-1 text-right font-medium">Giá 1 hộp gồm VAT</th>
            <th className="px-1 text-right font-medium">Giá bán / đv</th>
            <th className="px-1 font-medium">Nhà cung cấp</th>
            <th className="px-1 font-medium">SĐK</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => {
            const box = Number(r.box_cost.replace(/\D/g, ""));
            const unit = costInclVat(r);
            const priced = finalPrice(String(unit || ""), null);
            return (
              <tr key={i} className="align-top">
                <td className="px-1 tabular-nums text-slate-500">{i + 1}</td>
                <td className="px-1 font-medium">{r.name}{r.unit ? <span className="font-normal text-slate-500"> · {r.unit}</span> : null}{!isDrug(r) && <span className="ml-1 rounded bg-violet-100 px-1 text-[11px] font-normal text-violet-900">{KIND_LABEL[r.kind]}</span>}</td>
                <td className="px-1 font-mono">{r.code}</td>
                <td className="px-1">{r.active}</td>
                <td className="px-1">{r.strength}</td>
                <td className="px-1">{r.packaging}{perBox(r) ? <span className="text-slate-500"> ({perBox(r)} đv)</span> : null}</td>
                <td className="px-1 text-right tabular-nums">{box ? vnd(box) : ""}</td>
                <td className="px-1 text-right tabular-nums">{!isDrug(r) ? (sellPrice(r) ? vnd(sellPrice(r)) : "") : priced ? <TierCard markup={priced.markup} cost={unit}>{vnd(priced.price)}</TierCard> : ""}</td>
                <td className="px-1">{vendorOf(r.vendor_id)}</td>
                <td className="px-1">{r.reg_no}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A column title, with the icon of the kind of field it starts (drug, box, purchase, registration…). */
function Head({ icon: Icon, right, children }: { icon?: LucideIcon; right?: boolean; children: React.ReactNode }) {
  return <span className={`flex items-center gap-1 ${right ? "justify-end" : ""}`}>{Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0 text-sky-700" />}{children}</span>;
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
// ── A vendor group's header: its vendor is picked here (a new vendor is added on
// the "Nhà cung cấp" tab, user 2026-12-10, and deleted there too) or given the code
// it lacks. A vendor with no code blocks its rows.
function VendorBox({ vendors, value, taken, disabled, onChange, onChanged }: {
  vendors: Vendor[]; value: number | null; taken: number[]; disabled: boolean;
  onChange: (id: number | null) => void; onChanged: () => Promise<void>;
}) {
  const [fix, setFix] = useState("");
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState<{ name: string; code: string } | null>(null);
  const v = vendors.find((x) => x.id === value) ?? null;
  const small = cell.replace("w-full", "");
  const sorted = [...vendors].sort((a, b) => a.name.localeCompare(b.name, "vi"));

  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    try { await fn(); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); }
  };
  const saveCode = () => run(async () => {
    if (!v) return;
    await getJson("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { id: v.id, code: fix }, "PATCH"));
    await onChanged();
    setFix("");
    toast.success(`Đã lưu mã của ${v.name}`);
  });

  // a new vendor straight from the picker's last option (user, 2026-12-10); the full
  // record (Zalo, documents) is on the Nhà cung cấp tab
  const addVendor = () => run(async () => {
    if (!adding) return;
    const { vendor } = await getJson<{ vendor: Vendor }>("/api/pharmacy/vendors", post("/api/pharmacy/vendors", { name: adding.name, code: adding.code || undefined }));
    await onChanged();
    onChange(vendor.id);
    setAdding(null);
    toast.success(`Đã thêm ${vendor.name}`);
  });

  if (adding) return (
    <form className="flex flex-wrap items-center gap-1.5 text-xs" onSubmit={(e) => { e.preventDefault(); void addVendor(); }}>
      <Building2 aria-hidden="true" className="size-4 text-sky-700" />
      <input autoFocus className={`${small} w-80`} value={adding.name} placeholder="Tên công ty" aria-label="Tên nhà cung cấp mới"
        onChange={(e) => setAdding({ ...adding, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") setAdding(null); }} />
      <input className={`${small} w-28`} value={adding.code} placeholder="Mã V001234" aria-label="Mã nhà cung cấp mới"
        onChange={(e) => setAdding({ ...adding, code: e.target.value.toUpperCase().trim() })} onKeyDown={(e) => { if (e.key === "Escape") setAdding(null); }} />
      <Button type="submit" size="xs" disabled={saving || adding.name.trim().length < 3}>{saving ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Plus aria-hidden="true" />}Thêm</Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(null)}>Huỷ</Button>
    </form>
  );

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Building2 aria-hidden="true" className="size-4 text-sky-700" />
      <VendorPicker vendors={sorted} value={v} taken={taken} disabled={disabled}
        onPick={(id) => { setFix(""); onChange(id); }} onNew={() => setAdding({ name: "", code: "" })} />
      {v && !v.code && (
        <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void saveCode(); }}>
          <TriangleAlert aria-hidden="true" className="size-3.5 text-amber-700" />
          <input className={`${small} w-28 border-amber-400`} value={fix} placeholder="V001234" aria-label={`Mã của ${v.name}`}
            onChange={(e) => setFix(e.target.value.toUpperCase().trim())} />
          <Button type="submit" size="xs" disabled={saving || !fix}>Lưu mã</Button>
        </form>
      )}
    </div>
  );
}

/** The group's vendor, picked from a list you can SEARCH (user, 2026-12-16: the native
 *  <select> could not be searched, and with a dozen long company names it read as no
 *  list at all). Code and name, accents folded; arrows + Enter; the list is portalled
 *  so the sticky header cell does not clip it. Last line adds a new vendor. */
function VendorPicker({ vendors, value, taken, disabled, onPick, onNew }: {
  vendors: Vendor[]; value: Vendor | null; taken: number[]; disabled: boolean;
  onPick: (id: number | null) => void; onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const t = fold(q.trim());
  const matches = vendors.filter((x) => !t || fold(`${x.code ?? ""} ${x.name}`).includes(t));
  const total = matches.length + 1;   // + "Thêm nhà cung cấp mới…"
  const choose = (i: number) => {
    setOpen(false); setQ("");
    if (i < matches.length) onPick(matches[i].id); else onNew();
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % total); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i - 1 + total) % total); }
    else if (e.key === "Enter") { e.preventDefault(); choose(Math.min(active, total - 1)); }
  };
  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) { setQ(""); setActive(0); } }}>
      <Popover.Trigger asChild>
        <button type="button" disabled={disabled} aria-label="Nhà cung cấp của nhóm" aria-haspopup="listbox" aria-expanded={open}
          className={`flex h-8 w-96 items-center gap-1 rounded border px-2 text-left text-xs font-semibold disabled:opacity-60 ${value ? "border-slate-300 bg-white" : "border-amber-400 bg-amber-50"}`}>
          <span className="min-w-0 flex-1 truncate">{value ? `${value.name}${value.code ? ` · ${value.code}` : " · chưa có mã"}` : "— chọn nhà cung cấp —"}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={2} collisionPadding={8}
          className="z-50 flex w-[28rem] max-w-[calc(100vw-16px)] flex-col rounded-md border border-slate-200 bg-white shadow-lg">
          <div className="relative border-b border-slate-200 p-1.5">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <input autoFocus type="text" role="combobox" aria-expanded aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={`${listId}-${active}`} aria-label="Tìm nhà cung cấp"
              value={q} placeholder="Tìm tên hoặc mã nhà cung cấp…" onKeyDown={onKey}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              className="w-full rounded border border-slate-300 py-1 pl-7 pr-2 text-xs outline-none focus:ring-2 focus:ring-sky-400/50" />
          </div>
          <ul id={listId} role="listbox" aria-label="Nhà cung cấp" className="max-h-72 overflow-y-auto py-1"
            style={{ maxHeight: "min(18rem, var(--radix-popover-content-available-height))" }}>
            {matches.length === 0 && <li className="px-2 py-1 text-xs text-slate-500">Không có nhà cung cấp nào khớp.</li>}
            {matches.map((x, i) => (
              <li key={x.id} id={`${listId}-${i}`} role="option" aria-selected={value?.id === x.id}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}
                className={`flex cursor-pointer items-baseline gap-1.5 px-2 py-1 text-xs ${i === active ? "bg-sky-50" : ""} ${value?.id === x.id ? "font-semibold" : ""}`}>
                <span className="min-w-0 flex-1">{x.name}</span>
                <span className={`shrink-0 ${x.code ? "text-slate-500" : "text-amber-700"}`}>{x.code ?? "chưa có mã"}</span>
                {taken.includes(x.id) && <span className="shrink-0 text-slate-400">gộp vào nhóm đã có</span>}
              </li>
            ))}
            <li id={`${listId}-${matches.length}`} role="option" aria-selected={false}
              onMouseEnter={() => setActive(matches.length)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(matches.length)}
              className={`flex cursor-pointer items-center gap-1 border-t border-slate-100 px-2 py-1.5 text-xs font-medium text-sky-700 ${active === matches.length ? "bg-sky-50" : ""}`}>
              <Plus aria-hidden="true" className="size-3.5" /> Thêm nhà cung cấp mới…
            </li>
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Where the table is kept, beside the row count: shared and when, saving, or why not. */
function SyncNote({ sync, when }: { sync: Sync; when: (iso: string) => string }) {
  if (sync.state === "loading") return <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> Đang tải bảng chung…</span>;
  if (sync.state === "saving") return <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> Đang lưu…</span>;
  if (sync.state === "local") return (
    <span className="inline-flex cursor-help items-center gap-1 text-xs text-amber-800" title="Chạy migration 20261214090000_pharmacy_import_draft.sql trong Supabase nhà thuốc để mọi người cùng thấy bảng này">
      <TriangleAlert aria-hidden="true" className="size-3.5" /> Chỉ lưu trên máy này
    </span>
  );
  if (sync.state === "error") return <span role="alert" className="inline-flex items-center gap-1 text-xs text-red-700"><CircleX aria-hidden="true" className="size-3.5" /> {sync.error}</span>;
  return (
    <span className="inline-flex cursor-help items-center gap-1 text-xs text-slate-500" title="Mọi người mở trang này đều thấy cùng một bảng. Bảng tự cập nhật khi bạn quay lại cửa sổ này.">
      <Cloud aria-hidden="true" className="size-3.5" /> Bảng chung{sync.at ? ` · lưu ${when(sync.at)}${sync.by ? ` · ${sync.by}` : ""}` : ""}
    </span>
  );
}

/** Column "Loại" (user, 2026-12-19): a drug, kê đơn or not, or a TPCN / TBYT that
 *  Nghị định 163 does not cover. Replaces the old Kê đơn tick; pastes "x" as before. */
function KindSelect({ kind, rx, disabled, row, onChange }: { kind: ItemKind; rx: boolean; disabled: boolean; row: number; onChange: (kind: ItemKind, rx: boolean) => void }) {
  const value = kind === "drug" ? (rx ? "rx" : "otc") : kind;
  return (
    <select className={`${cell} ${kind === "drug" ? "" : "border-violet-300 bg-violet-50 text-violet-900"}`} value={value} disabled={disabled} aria-label={`Loại dòng ${row}`}
      onChange={(e) => { const v = e.target.value; onChange(v === "tpcn" || v === "tbyt" ? v : "drug", v === "rx"); }}>
      <option value="rx">Thuốc · kê đơn</option>
      <option value="otc">Thuốc · không kê đơn</option>
      <option value="tpcn">TPCN</option>
      <option value="tbyt">TBYT</option>
    </select>
  );
}
