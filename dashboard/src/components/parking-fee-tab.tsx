"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, Trash2, AlertCircle } from "lucide-react";
import { lineProblem, type ParkingPlace, type ParkingDeclaration } from "@/lib/parking-fee";

interface Data {
  month: string; months: string[]; period: { from: string; to: string };
  places: ParkingPlace[]; left: Record<string, number>; today_missing: boolean; history: ParkingDeclaration[];
}
interface Row { key: number; place_id: string; amount: string; times: string }

const vnd = (n: number) => n.toLocaleString("vi-VN") + "đ";
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
const dmy = (d: string) => d.split("-").reverse().join("/");
const STATUS: Record<string, string> = { pending: "Chờ duyệt", approved: "Đã duyệt", rejected: "Từ chối" };
const STATUS_COLOR: Record<string, string> = { pending: "text-amber-700", approved: "text-green-700", rejected: "text-red-700" };
const digits = (s: string) => s.replace(/\D/g, "");
/** crypto.randomUUID is missing on older drivers' phones (iOS before 15.4). */
const newId = () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
  (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));
let nextKey = 1;
const emptyRow = (): Row => ({ key: nextKey++, place_id: "", amount: "", times: "" });

/** Searchable place picker: name, address in small grey text, matched on both. */
function PlacePicker({ places, value, taken, onPick }: {
  places: ParkingPlace[]; value: string; taken: Set<string>; onPick: (p: ParkingPlace) => void;
}) {
  const picked = places.find((p) => p.id === value);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = useMemo(() => {
    const f = fold(q.trim());
    return places.filter((p) => !taken.has(p.id) && (!f || fold(`${p.name} ${p.address}`).includes(f)));
  }, [places, q, taken]);

  return (
    <div className="relative">
      <input
        type="text"
        placeholder="Tìm tên hoặc địa chỉ..."
        value={open ? q : picked?.name ?? q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => { setQ(""); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {!open && picked && <p className="mt-0.5 text-[11px] text-gray-400 truncate">{picked.address}</p>}
      {!open && picked?.fee_vnd === null && <p className="text-[11px] text-amber-700">Điểm mới — cần quản lý duyệt</p>}
      {open && (
        <ul className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg">
          {list.length === 0 && <li className="px-3 py-2 text-xs text-gray-400">Không tìm thấy</li>}
          {list.map((p) => (
            <li key={p.id}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(p); setOpen(false); setQ(""); }}
                className="w-full text-left px-3 py-2 hover:bg-blue-50 focus:bg-blue-50 focus:outline-none">
                <span className="block text-sm text-gray-800">{p.name}{p.fee_vnd === null && <span className="ml-1 text-[11px] text-amber-700">điểm mới</span>}</span>
                <span className="block text-[11px] leading-snug text-gray-400">{p.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Gửi Xe" tab of /cham-cong: the signed-in driver declares the parking they
 *  paid in a payroll period. What was sent is final and listed read only below.
 *  Rules and the check: lib/parking-fee.ts. */
export function ParkingFeeTab({ onExpired }: { onExpired: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // The page re-creates its handler every render; a ref keeps load() stable.
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;

  // One id per form as it stands: a retry after a lost answer is saved once, and
  // any edit makes it a different submission.
  const requestId = useRef(newId());
  const editRows = (f: (rs: Row[]) => Row[]) => { requestId.current = newId(); setRows(f); };

  const load = useCallback(async (month?: string) => {
    setLoadError("");
    const r = await fetch(`/api/parking-fee${month ? `?month=${month}` : ""}`, { cache: "no-store" });
    if (r.status === 401) return expiredRef.current();
    const j = await r.json().catch(() => null);
    if (!j?.ok) { setLoadError(j?.error ?? "Không tải được dữ liệu."); return; }
    setData(j);
  }, []);
  useEffect(() => { load(); }, [load]);

  const byId = useMemo(() => new Map((data?.places ?? []).map((p) => [p.id, p])), [data]);
  const taken = useMemo(() => new Set(rows.map((r) => r.place_id).filter(Boolean)), [rows]);

  // Live copy of the server's check (the server recomputes it on submit).
  const lines = rows.map((r) => {
    const p = byId.get(r.place_id);
    const amount = Number(r.amount) || 0, times = Number(r.times) || 0;
    const left = p ? data?.left[p.id] ?? 0 : 0;
    const filled = !!p && amount > 0 && times > 0;
    return { r, p, amount, times, claimed: amount * times, problem: filled ? lineProblem(amount, times, p!.fee_vnd, left) : null, filled };
  });
  const complete = lines.length > 0 && lines.every((l) => l.filled);
  const invalid = lines.some((l) => l.problem);
  const total = lines.reduce((s, l) => s + l.claimed, 0);

  const setRow = (key: number, patch: Partial<Row>) => editRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function submit() {
    if (!data) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/parking-fee", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month: data.month, request_id: requestId.current,
          lines: lines.map((l) => ({ place_id: l.r.place_id, amount_vnd: l.amount, times: l.times })),
        }),
      });
      if (r.status === 401) return expiredRef.current();
      const j = await r.json().catch(() => null);
      if (!j?.ok) { setMsg({ ok: false, text: j?.error ?? "Không gửi được. Thử lại sau." }); return; }
      setMsg({ ok: true, text: `Đã gửi ${vnd(j.claimed_vnd)}.${j.pending > 0 ? " Điểm mới đang chờ duyệt." : ""}` });
      editRows(() => [emptyRow()]);
      load(data.month);
    } catch {
      setMsg({ ok: false, text: "Mất kết nối. Bấm gửi lại — phiếu đã nhận sẽ không bị ghi trùng." });
    } finally { setBusy(false); }
  }

  if (loadError) return <p className="text-sm text-red-600">{loadError}</p>;
  if (!data) return <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />Đang tải...</p>;

  const monthLabel = (m: string) => { const { from, to } = data.month === m ? data.period : { from: "", to: "" }; return `Kỳ lương tháng ${Number(m.slice(5))}/${m.slice(0, 4)}${from ? ` (${dmy(from)} – ${dmy(to)})` : ""}`; };

  return (
    <div className="space-y-4">
      {data.months.length > 1 ? (
        <select value={data.month} onChange={(e) => { editRows(() => [emptyRow()]); setMsg(null); load(e.target.value); }}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
          {data.months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      ) : <p className="text-sm font-semibold text-gray-700">{monthLabel(data.month)}</p>}

      {data.today_missing && (
        <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-3 py-2">Chưa tính được chuyến hôm nay. Vui lòng thử lại sau.</p>
      )}

      {lines.map((l, i) => (
        <div key={l.r.key} className={`border rounded-xl p-3 space-y-2 ${l.problem ? "border-red-200 bg-red-50" : "border-gray-200"}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500">Điểm {i + 1}</span>
            {rows.length > 1 && (
              <button type="button" aria-label="Xoá điểm này" onClick={() => editRows((rs) => rs.filter((r) => r.key !== l.r.key))}
                className="text-gray-400 hover:text-red-600 p-1"><Trash2 size={14} /></button>
            )}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-700">Địa điểm gửi xe</label>
            <PlacePicker places={data.places} value={l.r.place_id} taken={taken}
              onPick={(p) => setRow(l.r.key, { place_id: p.id })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-gray-700">Số tiền gửi xe 1 lần</label>
              <input inputMode="numeric" value={l.r.amount ? Number(l.r.amount).toLocaleString("vi-VN") : ""}
                onChange={(e) => setRow(l.r.key, { amount: digits(e.target.value) })} placeholder="5.000"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-gray-700">Số lần gửi xe</label>
              <input inputMode="numeric" value={l.r.times} onChange={(e) => setRow(l.r.key, { times: digits(e.target.value) })} placeholder="1"
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>
        </div>
      ))}

      <button type="button" onClick={() => editRows((rs) => [...rs, emptyRow()])}
        className="w-full flex items-center justify-center gap-1.5 border border-dashed border-gray-300 rounded-xl py-2 text-sm text-gray-600 hover:bg-gray-50">
        <Plus size={14} /> Thêm điểm gửi xe
      </button>

      <div className="flex justify-between text-sm font-semibold text-gray-800 border-t border-gray-200 pt-3">
        <span>Tổng cần hoàn trả</span><span>{vnd(total)}</span>
      </div>

      {invalid && (
        <p className="flex items-center gap-1.5 text-xs text-red-700"><AlertCircle size={14} className="shrink-0" />Yêu cầu không hợp lệ</p>
      )}

      <button onClick={submit} disabled={!complete || invalid || busy}
        className="w-full flex items-center justify-center gap-2 bg-blue-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors">
        {busy && <Loader2 size={16} className="animate-spin" />}
        Xác nhận tiền gửi xe cần hoàn trả trong kỳ lương
      </button>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}

      {data.history.length > 0 && (
        <div className="border-t border-gray-200 pt-3 space-y-2">
          <p className="text-xs font-semibold text-gray-700">Đã gửi trong kỳ (không sửa được)</p>
          {data.history.map((d) => (
            <div key={d.id} className="bg-gray-50 rounded-lg px-3 py-2 text-xs text-gray-600 space-y-0.5">
              <div className="flex justify-between gap-2">
                <span>{new Date(d.created_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</span>
                <span className={`font-semibold ${STATUS_COLOR[d.status] ?? ""}`}>{STATUS[d.status] ?? d.status}</span>
              </div>
              {d.lines.map((l) => (
                <div key={l.place_id} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{l.name}</span>
                  <span className="shrink-0 tabular-nums">{l.times} × {vnd(l.amount_vnd)}</span>
                </div>
              ))}
              {d.status === "rejected" && d.decision_note && <p className="text-red-700">Lý do: {d.decision_note}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
