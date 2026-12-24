"use client";

import { useEffect, useState } from "react";
import { AlarmClock, Building2, ExternalLink, FlaskConical, MapPin, Microscope, Pencil, Plus, RefreshCw, Star, Trash2, Truck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { LocationField } from "./schedule-list-panel";
import { placeLabel } from "@/lib/place-label";
import type { VipRule } from "@/lib/vip-sla";

type Client = { id: string; name: string };
type Breach = {
  job_id: number; kind: "pickup" | "dropoff" | "psc" | "lab"; customer_name: string | null; dropoff_name: string | null;
  limit_min: number; deadline_at: string; arrived_at: string | null; minutes_over: number;
  driver_name: string | null; alerted_at: string;
};
type OnTime = Record<string, { ok: number; total: number; avg_min: number }>;
type Draft = { customer_id: string; pickup: string; dropoff: string; psc: string; lab: string; note: string; editing: boolean };

const INPUT = "h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs focus-visible:outline-2 focus-visible:outline-indigo-600";
const LABEL = "flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400";
const NEW: Draft = { customer_id: "", pickup: "", dropoff: "", psc: "", lab: "", note: "", editing: false };
const KIND = {
  pickup: { Icon: FlaskConical, color: "text-indigo-600", title: "Trễ lấy mẫu" },
  dropoff: { Icon: Truck, color: "text-emerald-600", title: "Trễ giao mẫu" },
  psc: { Icon: Building2, color: "text-amber-600", title: "Chờ ở PSC quá lâu" },
  lab: { Icon: Microscope, color: "text-sky-600", title: "Trễ tới lab" },
} as const;

const clock = (iso: string) => new Date(iso).toLocaleString("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit",
});
const dur = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m}′`; };

/** Master Setup → "Khách VIP": per-client promises from booking to the lab scan; a breach goes to the admin Zalo group. */
export function VipClientsPanel() {
  const [rules, setRules] = useState<VipRule[]>([]);
  const [breaches, setBreaches] = useState<Breach[]>([]);
  const [onTime, setOnTime] = useState<OnTime>({});
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true); setError("");
    fetch("/api/admin/vip-clients", { cache: "no-store", signal: ac.signal })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`); return d; })
      .then((d) => { setRules(d.rules); setBreaches(d.breaches); setOnTime(d.onTime ?? {}); setClients(d.clients); })
      .catch((e) => { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!ac.signal.aborted) setLoading(false); });
    return () => ac.abort();
  }, [reload]);

  const send = async (method: "POST" | "DELETE", url: string, body: object | null, done: string) => {
    setBusy(true);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      toast.success(done);
      setDraft(null);
      setReload((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (d: Draft) => send("POST", "/api/admin/vip-clients",
    { customer_id: d.customer_id, pickup_within_min: d.pickup, dropoff_within_min: d.dropoff, psc_leave_within_min: d.psc, lab_within_min: d.lab, note: d.note }, "Đã lưu — áp dụng trong tối đa 10 phút");
  const remove = (r: VipRule) => {
    if (confirm(`Bỏ VIP cho ${placeLabel(r.customer_name)}?`)) void send("DELETE", `/api/admin/vip-clients?customer_id=${r.customer_id}`, null, "Đã bỏ VIP");
  };
  const edit = (r: VipRule) => setDraft({ customer_id: r.customer_id, pickup: r.pickup_within_min?.toString() ?? "",
    dropoff: r.dropoff_within_min?.toString() ?? "",
    psc: r.psc_leave_within_min?.toString() ?? "", lab: r.lab_within_min?.toString() ?? "", note: r.note ?? "", editing: true });

  return <section aria-label="Khách VIP" className="flex h-full min-h-0 flex-col rounded-xl border border-slate-200 bg-white text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3">
      <div>
        <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Star aria-hidden className="size-4 fill-amber-400 text-amber-500" />Khách VIP</h2>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
          <span className="flex items-center gap-1" title="Từ lúc đặt chuyến (hoặc đầu giờ hẹn) tới khi tài xế đến nơi khách. Đặt trước 07:00 thì tính từ 07:00."><FlaskConical aria-hidden className="size-3.5 text-indigo-600" />Lấy mẫu: đặt → tới khách</span>
          <span className="flex items-center gap-1" title="Từ lúc tài xế lấy mẫu xong tới khi đến điểm giao."><Truck aria-hidden className="size-3.5 text-emerald-600" />Giao: lấy xong → tới điểm giao</span>
          <span className="flex items-center gap-1" title="Từ lúc giao mẫu ở PSC tới khi mẫu rời PSC."><Building2 aria-hidden className="size-3.5 text-amber-600" />Rời PSC: tới PSC → mẫu rời đi</span>
          <span className="flex items-center gap-1" title="Từ lúc đặt chuyến (hoặc đầu giờ hẹn) tới khi lab quét nhận đủ mẫu. Báo trước một lần khi sắp trễ, một lần khi đã trễ."><Microscope aria-hidden className="size-3.5 text-sky-600" />Tới lab: đặt → lab quét nhận</span>
          <span className="flex items-center gap-1" title="Mỗi chuyến báo một lần cho mỗi mốc, tới 21:30."><AlarmClock aria-hidden className="size-3.5 text-red-600" />Trễ → báo nhóm Zalo admin</span>
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={loading} onClick={() => setReload((n) => n + 1)}><RefreshCw aria-hidden className="size-4" strokeWidth={1.75} />Tải lại</Button>
        <Button size="sm" disabled={loading || !!error} onClick={() => setDraft({ ...NEW })}><Plus aria-hidden className="size-4" strokeWidth={1.75} />Thêm khách VIP</Button>
      </div>
    </header>

    <div aria-busy={loading} className="min-h-0 flex-1 space-y-4 overflow-auto p-3">
      {draft && <RuleForm draft={draft} clients={clients} busy={busy} onChange={setDraft} onSave={() => save(draft)} onCancel={() => setDraft(null)} />}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p>
        : loading ? <p role="status" className="text-sm text-slate-600">Đang tải…</p>
        : <>
          {!rules.length ? <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500">Chưa có khách VIP.</p>
            : <table className="w-full text-xs">
              <thead className="text-left text-[10px] uppercase tracking-wide text-slate-400">
                <tr className="border-b border-slate-200">
                  <th className="py-1.5 pr-2 font-bold">Khách</th>
                  <th className="px-2 font-bold" title="Lấy mẫu trong (phút)"><span className="flex items-center gap-1"><FlaskConical aria-hidden className="size-3.5 text-indigo-600" />Lấy mẫu</span></th>
                  <th className="px-2 font-bold" title="Giao trong (phút)"><span className="flex items-center gap-1"><Truck aria-hidden className="size-3.5 text-emerald-600" />Giao</span></th>
                  <th className="px-2 font-bold" title="Mẫu rời PSC trong (phút)"><span className="flex items-center gap-1"><Building2 aria-hidden className="size-3.5 text-amber-600" />Rời PSC</span></th>
                  <th className="px-2 font-bold" title="Lab nhận trong (phút), tính từ lúc đặt"><span className="flex items-center gap-1"><Microscope aria-hidden className="size-3.5 text-sky-600" />Tới lab</span></th>
                  <th className="px-2 font-bold">Ghi chú</th>
                  <th className="w-20" />
                </tr>
              </thead>
              <tbody>{rules.map((r) => <tr key={r.customer_id} className="border-b border-slate-100 align-top">
                <td className="py-2 pr-2"><span className="flex items-center gap-1 font-medium"><Star aria-hidden className="size-3 shrink-0 fill-amber-400 text-amber-500" />{placeLabel(r.customer_name)}</span>
                  {r.updated_by && <span className="text-[10px] text-slate-400" title={r.updated_at ? clock(r.updated_at) : undefined}>{r.updated_by}</span>}</td>
                <td className="px-2 py-2 tabular-nums">{r.pickup_within_min ? `${r.pickup_within_min} phút` : <span className="text-slate-300">—</span>}</td>
                <td className="px-2 py-2 tabular-nums">{r.dropoff_within_min ? `${r.dropoff_within_min} phút` : <span className="text-slate-300">—</span>}</td>
                <td className="px-2 py-2 tabular-nums">{r.psc_leave_within_min ? `${r.psc_leave_within_min} phút` : <span className="text-slate-300">—</span>}</td>
                <td className="px-2 py-2 tabular-nums">{r.lab_within_min ? `${r.lab_within_min} phút` : <span className="text-slate-300">—</span>}
                  {onTime[r.customer_id] && <span className="block text-[10px] text-slate-500" title={`30 ngày qua, trung bình ${dur(onTime[r.customer_id].avg_min)}`}>Đúng hẹn {onTime[r.customer_id].ok}/{onTime[r.customer_id].total}</span>}</td>
                <td className="px-2 py-2 text-slate-600">{r.note}</td>
                <td className="py-1 text-right">
                  <Button variant="ghost" size="sm" aria-label={`Sửa ${r.customer_name}`} disabled={busy} onClick={() => edit(r)}><Pencil aria-hidden className="size-4" strokeWidth={1.75} /></Button>
                  <Button variant="ghost" size="sm" aria-label={`Bỏ VIP ${r.customer_name}`} disabled={busy} onClick={() => remove(r)}><Trash2 aria-hidden className="size-4 text-red-600" strokeWidth={1.75} /></Button>
                </td>
              </tr>)}</tbody>
            </table>}

          <div>
            <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><AlarmClock aria-hidden className="size-4 text-red-600" />Đã báo trễ — 7 ngày qua <span className="font-normal text-slate-500">({breaches.length})</span></h3>
            {!breaches.length ? <p className="text-xs text-slate-500">Chưa có lần trễ nào.</p>
              : <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{breaches.map((b) => <li key={`${b.job_id}-${b.kind}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-xs">
                <span className="w-20 shrink-0 tabular-nums text-slate-500">{clock(b.alerted_at)}</span>
                <span className="flex items-center gap-1" title={KIND[b.kind].title}>
                  <KindIcon kind={b.kind} />
                  <span className="font-medium">{b.customer_name ? placeLabel(b.customer_name) : "—"}</span>
                  {b.kind !== "pickup" && b.dropoff_name && <><MapPin aria-hidden className="size-3 text-slate-400" />{placeLabel(b.dropoff_name)}</>}
                </span>
                <span className="rounded bg-red-50 px-1.5 font-semibold text-red-700" title={`Cam kết ${b.limit_min} phút, hạn ${clock(b.deadline_at)}${b.arrived_at ? `, tới lúc ${clock(b.arrived_at)}` : ""}`}>
                  +{dur(b.minutes_over)} / {b.limit_min}′
                </span>
                <span className="text-slate-600">{b.driver_name ?? "Chưa có tài xế"}</span>
                <a className="ml-auto flex items-center gap-0.5 text-indigo-700 hover:underline" target="_blank" rel="noreferrer"
                  href={`https://fleetweb-vn.cartrack.com/delivery/map?job=${b.job_id}`}>{b.job_id}<ExternalLink aria-hidden className="size-3" /></a>
              </li>)}</ul>}
          </div>
        </>}
    </div>
  </section>;
}

function KindIcon({ kind }: { kind: Breach["kind"] }) {
  const { Icon, color } = KIND[kind];
  return <Icon aria-hidden className={`size-3.5 ${color}`} />;
}

function RuleForm({ draft, clients, busy, onChange, onSave, onCancel }: {
  draft: Draft; clients: Client[]; busy: boolean; onChange: (d: Draft) => void; onSave: () => void; onCancel: () => void;
}) {
  const set = (p: Partial<Draft>) => onChange({ ...draft, ...p });
  const ok = (v: string) => v === "" || (/^\d+$/.test(v) && +v >= 5 && +v <= 720);
  const ready = clients.some((c) => c.id === draft.customer_id) && [draft.pickup, draft.dropoff, draft.psc, draft.lab].every(ok)
    && !!(draft.pickup || draft.dropoff || draft.psc || draft.lab);
  return <form className="grid gap-3 rounded-lg border border-amber-200 bg-amber-50/40 p-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); if (ready) onSave(); }}>
    {draft.editing
      ? <div className="sm:col-span-4"><span className={LABEL}>Khách hàng</span><p className="mt-1 text-xs font-medium">{placeLabel(clients.find((c) => c.id === draft.customer_id)?.name ?? draft.customer_id)}</p></div>
      : <div className="sm:col-span-4"><LocationField label="Khách hàng" id={draft.customer_id} name={clients.find((c) => c.id === draft.customer_id)?.name ?? ""} options={clients} onChange={(id) => set({ customer_id: id })} /></div>}
    <label className="space-y-0.5"><span className={LABEL}><FlaskConical aria-hidden className="size-3 text-indigo-600" />Lấy mẫu trong (phút)</span>
      <input inputMode="numeric" value={draft.pickup} onChange={(e) => set({ pickup: e.target.value.trim() })} placeholder="VD 45" className={`${INPUT} ${ok(draft.pickup) ? "" : "border-red-400"}`} />
    </label>
    <label className="space-y-0.5"><span className={LABEL}><Truck aria-hidden className="size-3 text-emerald-600" />Giao trong (phút)</span>
      <input inputMode="numeric" value={draft.dropoff} onChange={(e) => set({ dropoff: e.target.value.trim() })} placeholder="VD 60" className={`${INPUT} ${ok(draft.dropoff) ? "" : "border-red-400"}`} />
    </label>
    <label className="space-y-0.5"><span className={LABEL}><Building2 aria-hidden className="size-3 text-amber-600" />Rời PSC trong (phút)</span>
      <input inputMode="numeric" value={draft.psc} onChange={(e) => set({ psc: e.target.value.trim() })} placeholder="VD 30" className={`${INPUT} ${ok(draft.psc) ? "" : "border-red-400"}`} />
    </label>
    <label className="space-y-0.5"><span className={LABEL}><Microscope aria-hidden className="size-3 text-sky-600" />Tới lab trong (phút)</span>
      <input inputMode="numeric" value={draft.lab} onChange={(e) => set({ lab: e.target.value.trim() })} placeholder="VD 100" className={`${INPUT} ${ok(draft.lab) ? "" : "border-red-400"}`} />
    </label>
    <label className="space-y-0.5 sm:col-span-4"><span className={LABEL}>Ghi chú</span>
      <input value={draft.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} placeholder="VD theo hợp đồng 2027" className={INPUT} />
    </label>
    <div className="flex items-center justify-between gap-2 sm:col-span-4">
      <span className="text-[11px] text-slate-500">5–720 phút. Để trống một ô = không theo dõi mốc đó.</span>
      <span className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>Huỷ</Button>
        <Button type="submit" size="sm" disabled={busy || !ready}>Lưu</Button>
      </span>
    </div>
  </form>;
}
