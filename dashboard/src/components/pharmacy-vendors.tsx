"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Building2, ChevronDown, CircleCheck, ExternalLink, FileText, Loader2, MessagesSquare, Plus, Search, Trash2, TriangleAlert, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fold } from "@/lib/pharmacy-drugs";
import type { Vendor } from "@/lib/pharmacy-import";
import { DOC_GROUPS, DOC_MAX_BYTES, DOC_SLOTS, DOC_TYPES, missingDocs, type VendorDoc } from "@/lib/pharmacy-vendor-docs";

// /pharmacy, tab "Nhà cung cấp" (user, 2026-12-10): every vendor with its NCC code,
// its Zalo group and the documents Procurement asks of it, in the checklist's own
// layout (product group → document group → document, lib/pharmacy-vendor-docs.ts).
// Files go straight from the browser to the pharmacy project's private Storage
// bucket on a one-time link (/api/pharmacy/vendor-docs); opening one asks for a
// 2-minute link. PDF / JPG / PNG, 10 MB a file.

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { status: res.status });
  return body as T;
}
const send = (method: string, body: unknown) =>
  ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) satisfies RequestInit;
const field = "h-8 rounded border border-slate-300 bg-white px-2 text-xs outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";
const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const day = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "2-digit" });
const isLink = (s: string) => /^https?:\/\//i.test(s) || /^zalo\.me\//i.test(s);
const TINT: Record<string, string> = { "Công ty nói chung": "bg-orange-50", "Thuốc": "bg-violet-50" };

export function PharmacyVendors() {
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [docs, setDocs] = useState<VendorDoc[]>([]);
  const [docsError, setDocsError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [add, setAdd] = useState({ name: "", code: "", zalo: "" });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { setVendors((await getJson<{ vendors: Vendor[] }>("/api/pharmacy/vendors")).vendors); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); setVendors([]); }
    try { setDocs((await getJson<{ docs: VendorDoc[] }>("/api/pharmacy/vendor-docs")).docs); setDocsError(""); }
    catch (e) { setDocsError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = useMemo(() => {
    const t = fold(q);
    return (vendors ?? []).filter((v) => !t || fold(`${v.code ?? ""} ${v.name} ${v.zalo_group ?? ""}`).includes(t))
      .sort((a, b) => Number(!!a.code) - Number(!!b.code) || a.name.localeCompare(b.name, "vi"));
  }, [vendors, q]);

  const patch = async (v: Vendor, body: { code?: string; zalo_group?: string }, ok: string) => {
    try {
      const { vendor } = await getJson<{ vendor: Vendor }>("/api/pharmacy/vendors", send("PATCH", { id: v.id, ...body }));
      setVendors((vs) => (vs ?? []).map((x) => (x.id === v.id ? vendor : x)));
      toast.success(ok);
      return true;
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); return false; }
  };
  const create = async () => {
    setSaving(true);
    try {
      const { vendor } = await getJson<{ vendor: Vendor }>("/api/pharmacy/vendors", send("POST", { name: add.name, code: add.code }));
      if (add.zalo.trim()) await getJson("/api/pharmacy/vendors", send("PATCH", { id: vendor.id, zalo_group: add.zalo }));
      setAdd({ name: "", code: "", zalo: "" });
      await load();
      setOpen(vendor.id);
      toast.success(`Đã thêm ${vendor.name}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };

  const [sure, setSure] = useState<number | null>(null);
  const remove = async (v: Vendor) => {
    try {
      await getJson(`/api/pharmacy/vendors?id=${v.id}`, { method: "DELETE" });
      setVendors((vs) => (vs ?? []).filter((x) => x.id !== v.id));
      if (open === v.id) setOpen(null);
      toast.success(`Đã xoá ${v.name}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setSure(null); }
  };

  const required = DOC_SLOTS.filter((s) => s.required).length;

  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
        onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Plus aria-hidden="true" className="size-4 text-sky-700" />
        <input className={`${field} w-80`} value={add.name} placeholder="Tên công ty" aria-label="Tên nhà cung cấp mới" onChange={(e) => setAdd({ ...add, name: e.target.value })} />
        <input className={`${field} w-28`} value={add.code} placeholder="Mã V001234" aria-label="Mã nhà cung cấp mới" onChange={(e) => setAdd({ ...add, code: e.target.value.toUpperCase().trim() })} />
        <input className={`${field} w-64`} value={add.zalo} placeholder="Nhóm Zalo (link zalo.me/g/… hoặc tên)" aria-label="Nhóm Zalo của nhà cung cấp mới" onChange={(e) => setAdd({ ...add, zalo: e.target.value })} />
        <Button type="submit" size="sm" disabled={saving || add.name.trim().length < 3}>Thêm nhà cung cấp</Button>
        <label className="relative ml-auto">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
          <input className={`${field} w-56 pl-7`} value={q} placeholder="Tìm tên, mã, Zalo" aria-label="Tìm nhà cung cấp" onChange={(e) => setQ(e.target.value)} />
        </label>
      </form>

      {docsError && (
        <p role="alert" className="flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <TriangleAlert aria-hidden="true" className="size-4" /> Chưa đọc được tài liệu: {docsError}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="text-left text-slate-600">
              <th className="px-3 py-2 font-medium"><span className="flex items-center gap-1"><Building2 aria-hidden="true" className="size-3.5 text-sky-700" /> Nhà cung cấp</span></th>
              <th className="w-36 px-2 py-2 font-medium">Mã NCC</th>
              <th className="w-80 px-2 py-2 font-medium"><span className="flex items-center gap-1"><MessagesSquare aria-hidden="true" className="size-3.5 text-sky-700" /> Nhóm Zalo</span></th>
              <th className="w-44 px-2 py-2 font-medium" title={`${required} tài liệu bắt buộc`}><span className="flex items-center gap-1"><FileText aria-hidden="true" className="size-3.5 text-sky-700" /> Tài liệu</span></th>
              <th className="w-24"><span className="sr-only">Mở, xoá</span></th>
            </tr>
          </thead>
          <tbody>
            {vendors === null && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500"><Loader2 aria-hidden="true" className="mx-auto size-4 motion-safe:animate-spin" /></td></tr>}
            {vendors && !shown.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">Không có nhà cung cấp nào khớp.</td></tr>}
            {shown.map((v) => {
              const mine = docs.filter((d) => d.vendor_id === v.id);
              const missing = docsError ? null : missingDocs(docs, v.id).length;
              const on = open === v.id;
              return (
                <Fragment key={v.id}>
                  <tr className={on ? "bg-sky-50/60" : "hover:bg-slate-50"}>
                    <td className="border-t border-slate-100 px-3 py-1.5 font-medium text-slate-900">{v.name}</td>
                    <td className="border-t border-slate-100 px-2 py-1.5">
                      <Inline value={v.code ?? ""} placeholder="V001234" label={`Mã NCC của ${v.name}`} warn={!v.code} upper
                        onSave={(code) => patch(v, { code }, `Đã lưu mã của ${v.name}`)} className="w-28 font-mono" />
                    </td>
                    <td className="border-t border-slate-100 px-2 py-1.5">
                      <span className="flex items-center gap-1">
                        <Inline value={v.zalo_group ?? ""} placeholder="Link hoặc tên nhóm" label={`Nhóm Zalo của ${v.name}`}
                          onSave={(zalo_group) => patch(v, { zalo_group }, `Đã lưu nhóm Zalo của ${v.name}`)} className="w-64" allowEmpty />
                        {v.zalo_group && isLink(v.zalo_group) && (
                          <a href={/^https?:/i.test(v.zalo_group) ? v.zalo_group : `https://${v.zalo_group}`} target="_blank" rel="noreferrer"
                            className="rounded p-1 text-sky-700 hover:bg-sky-50" aria-label={`Mở nhóm Zalo của ${v.name}`} title="Mở nhóm Zalo"><ExternalLink aria-hidden="true" className="size-3.5" /></a>
                        )}
                      </span>
                    </td>
                    <td className="border-t border-slate-100 px-2 py-1.5">
                      {missing === null ? <span className="text-slate-400">—</span>
                        : missing === 0 ? <span className="inline-flex items-center gap-1 text-emerald-800"><CircleCheck aria-hidden="true" className="size-3.5" /> Đủ ({mine.length} tệp)</span>
                        : <span className="inline-flex items-center gap-1 text-amber-800"><TriangleAlert aria-hidden="true" className="size-3.5" /> Thiếu {missing}/{required}</span>}
                    </td>
                    <td className="whitespace-nowrap border-t border-slate-100 px-1 py-1.5 text-right">
                      {sure === v.id ? (
                        <span className="inline-flex items-center gap-1">
                          <Button type="button" size="xs" variant="destructive" onClick={() => void remove(v)}>Xoá</Button>
                          <Button type="button" size="xs" variant="ghost" onClick={() => setSure(null)}>Không</Button>
                        </span>
                      ) : (
                        <Button type="button" size="xs" variant="ghost" aria-label={`Xoá ${v.name}`} title="Xoá nhà cung cấp (nhập thử, gõ nhầm). Không xoá được khi đã dùng trong lô đã xuất hoặc còn tài liệu"
                          onClick={() => setSure(v.id)}><Trash2 aria-hidden="true" /></Button>
                      )}
                      <Button type="button" size="xs" variant="ghost" aria-expanded={on} aria-label={`${on ? "Đóng" : "Mở"} tài liệu của ${v.name}`}
                        onClick={() => setOpen(on ? null : v.id)}><ChevronDown aria-hidden="true" className={`transition-transform ${on ? "rotate-180" : ""}`} /></Button>
                    </td>
                  </tr>
                  {on && (
                    <tr>
                      <td colSpan={5} className="border-t border-slate-100 bg-slate-50 px-3 py-3">
                        {docsError ? <p className="text-xs text-amber-900">Tài liệu chưa dùng được: {docsError}</p>
                          : <DocTable vendor={v} docs={mine} onChange={setDocs} />}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A cell saved on Enter or on leaving it, only when it changed. */
function Inline({ value, placeholder, label, className, warn, upper, allowEmpty, onSave }: {
  value: string; placeholder: string; label: string; className?: string; warn?: boolean; upper?: boolean; allowEmpty?: boolean;
  onSave: (v: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(value);
  const busy = useRef(false);
  useEffect(() => { setText(value); }, [value]);
  const save = async () => {
    const t = text.trim();
    if (busy.current || t === value || (!t && !allowEmpty)) { if (!t && !allowEmpty) setText(value); return; }
    busy.current = true;
    if (!(await onSave(t))) setText(value);
    busy.current = false;
  };
  return (
    <input className={`${field} ${className ?? ""} ${warn && !text ? "border-amber-400 bg-amber-50" : ""}`} value={text} placeholder={placeholder} aria-label={label}
      onChange={(e) => setText(upper ? e.target.value.toUpperCase().replace(/\s+/g, "") : e.target.value)}
      onBlur={() => void save()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } if (e.key === "Escape") setText(value); }} />
  );
}

/** The checklist for one vendor, laid out like Procurement's sheet, a file list and an upload per document. */
function DocTable({ vendor, docs, onChange }: { vendor: Vendor; docs: VendorDoc[]; onChange: React.Dispatch<React.SetStateAction<VendorDoc[]>> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<number | null>(null);

  const upload = async (slot: string, files: FileList | null) => {
    if (!files?.length) return;
    setBusy(slot);
    try {
      for (const f of Array.from(files)) {
        if (!DOC_TYPES[f.type]) { toast.error(`${f.name}: chỉ nhận PDF, JPG hoặc PNG`); continue; }
        if (f.size > DOC_MAX_BYTES) { toast.error(`${f.name}: tệp lớn hơn 10 MB`); continue; }
        const meta = { vendor_id: vendor.id, doc_type: slot, file_name: f.name, size: f.size, type: f.type };
        const { path, upload_url } = await getJson<{ path: string; upload_url: string }>("/api/pharmacy/vendor-docs", send("POST", meta));
        const put = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": f.type, "x-upsert": "false" }, body: f });
        if (!put.ok) throw new Error(`${f.name}: tải lên thất bại (HTTP ${put.status})`);
        const { doc } = await getJson<{ doc: VendorDoc }>("/api/pharmacy/vendor-docs", send("PUT", { ...meta, path }));
        onChange((ds) => [...ds, doc]);
        toast.success(`Đã lưu ${f.name}`);
      }
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const remove = async (d: VendorDoc) => {
    try {
      await getJson(`/api/pharmacy/vendor-docs?id=${d.id}`, { method: "DELETE" });
      onChange((ds) => ds.filter((x) => x.id !== d.id));
      toast.success(`Đã xoá ${d.file_name}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setSure(null); }
  };

  return (
    <table className="w-full border-collapse overflow-hidden rounded-md border border-slate-200 bg-white text-xs">
      <thead>
        <tr className="bg-slate-800 text-left text-white">
          <th className="w-36 border border-slate-700 px-2 py-1.5 font-medium">Nhóm sản phẩm</th>
          <th className="w-52 border border-slate-700 px-2 py-1.5 font-medium">Nhóm tài liệu</th>
          <th className="border border-slate-700 px-2 py-1.5 font-medium">Tên tài liệu cần NCC cung cấp</th>
          <th className="w-24 border border-slate-700 px-2 py-1.5 font-medium">Bắt buộc</th>
          <th className="w-[26rem] border border-slate-700 px-2 py-1.5 font-medium">Tệp</th>
        </tr>
      </thead>
      <tbody>
        {DOC_GROUPS.map((g, gi) => {
          const productSpan = DOC_GROUPS.slice(gi).findIndex((x, k) => k > 0 && x.product !== g.product);
          const firstOfProduct = gi === 0 || DOC_GROUPS[gi - 1].product !== g.product;
          const rows = firstOfProduct ? DOC_GROUPS.slice(gi, productSpan < 0 ? undefined : gi + productSpan).reduce((n, x) => n + x.docs.length, 0) : 0;
          return g.docs.map((s, si) => {
            const files = docs.filter((d) => d.doc_type === s.key);
            return (
              <tr key={s.key} className="align-top">
                {firstOfProduct && si === 0 && <td rowSpan={rows} className={`border border-slate-200 px-2 py-1.5 align-middle font-medium ${TINT[g.product] ?? ""}`}>{g.product}</td>}
                {si === 0 && <td rowSpan={g.docs.length} className="border border-slate-200 px-2 py-1.5 align-middle">{g.group}</td>}
                <td className="border border-slate-200 px-2 py-1.5">{s.name}</td>
                <td className="border border-slate-200 px-2 py-1.5">{s.required ? "Bắt buộc" : "Không bắt buộc"}</td>
                <td className="border border-slate-200 px-2 py-1">
                  <ul className="flex flex-col gap-0.5">
                    {files.map((d) => (
                      <li key={d.id} className="flex items-center gap-1.5">
                        <FileText aria-hidden="true" className="size-3.5 shrink-0 text-slate-500" />
                        <a href={`/api/pharmacy/vendor-docs/file?id=${d.id}`} target="_blank" rel="noreferrer" className="min-w-0 truncate text-sky-800 underline-offset-2 hover:underline" title={d.file_name}>{d.file_name}</a>
                        <span className="shrink-0 text-slate-500" title={d.uploaded_by ? `Tải lên bởi ${d.uploaded_by}` : undefined}>{size(d.size_bytes)} · {day(d.uploaded_at)}</span>
                        {sure === d.id ? (
                          <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Button type="button" size="xs" variant="destructive" onClick={() => void remove(d)}>Xoá</Button>
                            <Button type="button" size="xs" variant="ghost" onClick={() => setSure(null)}>Không</Button>
                          </span>
                        ) : (
                          <Button type="button" size="xs" variant="ghost" className="ml-auto shrink-0" aria-label={`Xoá ${d.file_name}`} onClick={() => setSure(d.id)}><Trash2 aria-hidden="true" /></Button>
                        )}
                      </li>
                    ))}
                    <li>
                      <label className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-1 font-medium ${files.length ? "border-slate-300 text-slate-700" : s.required ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-300 text-slate-700"} hover:bg-slate-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500/40`}
                        title="PDF, JPG hoặc PNG, tối đa 10 MB, chọn được nhiều tệp">
                        {busy === s.key ? <Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : <Upload aria-hidden="true" className="size-3.5" />}
                        {files.length ? "Thêm tệp" : "Tải lên"}
                        <input type="file" className="sr-only" multiple accept="application/pdf,image/jpeg,image/png" disabled={busy !== null}
                          aria-label={`Tải lên ${s.name} của ${vendor.name}`}
                          onChange={(e) => { void upload(s.key, e.target.files); e.target.value = ""; }} />
                      </label>
                    </li>
                  </ul>
                </td>
              </tr>
            );
          });
        })}
      </tbody>
    </table>
  );
}
