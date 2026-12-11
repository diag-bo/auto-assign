"use client";

/**
 * Điều chỉnh job → "Yêu cầu Sapoche": create a Labcenter (Sapoche) pickup request for a
 * client location, the same request Labcenter's own screen makes (lib/sapoche-request.ts).
 * Labcenter books the Cartrack job itself. Nothing is fetched until someone searches;
 * "Tạo" asks twice because the request is real.
 */
import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, ClipboardPlus, Clock, ExternalLink, MapPin, Phone, Search, Send, StickyNote, X } from "lucide-react";
import { toast } from "sonner";

const SAPOCHE_DELIVERY_URL = "https://labcenter.vn/delivery-admin/admin-delivery-management";
const FIELD = "w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";

interface Place {
  location_id: number;
  customer_id: string;
  name: string;
  address: string | null;
  client_code: string | null;
  phone: string | null;
  dropoff: string | null;
}

interface Made { code: string; place: string; at: string; by: string }

const hhmm = () => new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const phoneDigits = (p: string | null) => (p ?? "").replace(/[^\d+]/g, "").replace(/^\+84/, "0");

export function SapocheRequestPanel() {
  const ids = useId();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [phone, setPhone] = useState("");
  const [expected, setExpected] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<Made[]>([]);
  const ac = useRef<AbortController | null>(null);

  useEffect(() => {
    if (place) return;
    const key = q.trim();
    ac.current?.abort();
    if (key.length < 2) { setHits([]); setSearchErr(""); setSearching(false); return; }
    const c = new AbortController();
    ac.current = c;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const r = await fetch(`/api/admin/sapoche-request?q=${encodeURIComponent(key)}`, { signal: c.signal });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { setSearchErr(d.error ?? `Lỗi ${r.status}`); setHits([]); return; }
        setSearchErr("");
        setHits(d.places ?? []);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setSearchErr("Mất kết nối, thử lại.");
      } finally {
        if (ac.current === c) setSearching(false);
      }
    }, 300);
    return () => { clearTimeout(t); c.abort(); };
  }, [q, place]);

  const pick = (p: Place) => {
    setPlace(p);
    setPhone(phoneDigits(p.phone));
    setConfirming(false);
    setError("");
  };
  const clearPlace = () => { setPlace(null); setConfirming(false); setError(""); };

  const send = async () => {
    if (!place) return;
    setSending(true);
    setError("");
    try {
      const r = await fetch("/api/admin/sapoche-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location_id: place.location_id, phone, note, expected_at: expected }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error ?? `Lỗi ${r.status}`); setConfirming(false); return; }
      const code = d.code ?? d.id ?? "—";
      setMade((m) => [{ code: String(code), place: place.name, at: hhmm(), by: d.by ?? "" }, ...m]);
      toast.success(`Đã tạo yêu cầu Sapoche ${code}`);
      setPlace(null); setQ(""); setHits([]); setNote(""); setExpected(""); setPhone(""); setConfirming(false);
    } catch {
      // The answer was lost, not necessarily the request: never invite a blind retry.
      setError("Mất kết nối khi chờ Labcenter trả lời — mở Sapoche kiểm tra trước khi tạo lại.");
      setConfirming(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      {!place ? (
        <div className="space-y-1">
          <label htmlFor={`${ids}-q`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <Search aria-hidden className="size-3.5" /> Điểm lấy mẫu (tên, mã KH hoặc Location ID)
          </label>
          <input id={`${ids}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="VD: Tô Hiến Thành hoặc 1755" className={FIELD} autoComplete="off" />
          {searching && <p className="text-xs text-slate-500">Đang tìm…</p>}
          {searchErr && <p role="alert" className="text-xs text-red-700">{searchErr}</p>}
          {!searching && !searchErr && q.trim().length >= 2 && !hits.length && (
            <p className="text-xs text-slate-500">Không thấy điểm nào đã liên kết Labcenter.</p>
          )}
          {hits.length > 0 && (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
              {hits.map((p) => (
                <li key={p.location_id}>
                  <button type="button" onClick={() => pick(p)}
                    className="w-full px-3 py-2 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
                    <span className="block text-sm font-medium text-slate-900">{p.name}</span>
                    {p.address && <span className="block truncate text-xs text-slate-600">{p.address}</span>}
                    <span className="mt-0.5 flex flex-wrap gap-1 text-[11px] text-slate-600">
                      <span title="Location ID trên Labcenter" className="rounded bg-slate-100 px-1.5">LC #{p.location_id}</span>
                      {p.dropoff && <span title="Điểm giao mặc định" className="rounded bg-slate-100 px-1.5">→ {p.dropoff}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (confirming) void send(); else setConfirming(true); }}>
          <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-slate-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900">{place.name}</p>
              <p className="text-xs text-slate-600">LC #{place.location_id}{place.dropoff ? ` · giao về ${place.dropoff}` : ""}</p>
            </div>
            <button type="button" onClick={clearPlace} aria-label="Chọn điểm khác" title="Chọn điểm khác"
              className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800">
              <X aria-hidden className="size-4" />
            </button>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${ids}-p`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Phone aria-hidden className="size-3.5" /> SĐT liên hệ tại điểm lấy
            </label>
            <input id={`${ids}-p`} inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setConfirming(false); }}
              placeholder="0xxxxxxxxx" className={FIELD} required />
          </div>

          <div className="space-y-1">
            <label htmlFor={`${ids}-t`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Clock aria-hidden className="size-3.5" /> Hẹn giờ <span className="font-normal text-slate-500">(bỏ trống = lấy ngay)</span>
            </label>
            <input id={`${ids}-t`} type="datetime-local" value={expected} onChange={(e) => { setExpected(e.target.value); setConfirming(false); }}
              className={FIELD} />
          </div>

          <div className="space-y-1">
            <label htmlFor={`${ids}-n`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <StickyNote aria-hidden className="size-3.5" /> Ghi chú
            </label>
            <textarea id={`${ids}-n`} rows={2} maxLength={500} value={note} onChange={(e) => { setNote(e.target.value); setConfirming(false); }}
              className={FIELD} placeholder="Ghi chú cho tài xế / Sapoche" />
          </div>

          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}

          <div className="flex gap-2">
            {confirming && (
              <button type="button" onClick={() => setConfirming(false)} disabled={sending}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">Huỷ</button>
            )}
            <button type="submit" disabled={sending}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60 ${confirming ? "bg-red-600 hover:bg-red-700" : "bg-slate-900 hover:bg-slate-800"}`}>
              {confirming ? <Send aria-hidden className="size-4" /> : <ClipboardPlus aria-hidden className="size-4" />}
              {sending ? "Đang gửi…" : confirming ? "Tạo thật trên Sapoche" : "Tạo yêu cầu"}
            </button>
          </div>
        </form>
      )}

      {made.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-700">Vừa tạo</p>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {made.map((m) => (
              <li key={`${m.code}-${m.at}`} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                <CircleCheck aria-hidden className="size-4 shrink-0 text-emerald-600" />
                <span className="min-w-0 flex-1 truncate"><b>{m.code}</b> · {m.place} · {m.at}{m.by ? ` · ${m.by}` : ""}</span>
                <a href={SAPOCHE_DELIVERY_URL} target="_blank" rel="noopener noreferrer" title="Mở Sapoche"
                  aria-label={`Mở Sapoche để xem yêu cầu ${m.code}`} className="text-blue-700 hover:text-blue-900">
                  <ExternalLink aria-hidden className="size-4" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
