"use client";

/**
 * "Báo kẹt xe" — one button a driver taps when traffic holds them up mid-trip
 * (POST /api/traffic-report, lib/traffic-report.ts). The server works out the leg
 * from their Cartrack route and takes the Cartrack app's last position; the page
 * asks the phone for nothing. Tapping again on the same leg updates that report.
 *
 * `big` is the stand-alone page (/cham-cong/ket-xe, pinned in Zalo): one large
 * button, for a driver who is stopped in traffic and wants it done in one tap.
 */
import { useState } from "react";
import { TrafficCone, Loader2, CheckCircle2, AlertCircle, MapPin, ArrowRight, Smartphone, Map as MapIcon, Pencil } from "lucide-react";
import { placeName } from "@/lib/display-names";
import { cartrackAppLink } from "@/lib/cartrack-app-link";

interface Result {
  taps: number;
  first_at: string;
  from: { name: string } | null;
  to: { stop_id: number; name: string };
  ahead: { stop_id: number; name: string }[];
  position: "fresh" | "stale" | "none";
  position_age_min: number | null;
  map_link: string | null;
}

export function TrafficReportButton({ big = false, onExpired }: { big?: boolean; onExpired?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  async function send(toStopId?: number) {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/traffic-report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toStopId != null ? { to_stop_id: toStopId } : {}),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) { setError(data?.error ?? "Phiên đăng nhập đã hết hạn."); onExpired?.(); return; }
      if (!res.ok || !data?.ok) { setError(data?.error ?? "Chưa ghi được, vui lòng thử lại."); return; }
      setResult(data as Result);
      setPicking(false);
    } catch {
      setError("Không kết nối được máy chủ, vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        onClick={() => send()} disabled={busy}
        className={`w-full flex items-center justify-center gap-2 rounded-xl bg-amber-500 text-white font-semibold hover:bg-amber-600 active:bg-amber-700 disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 ${
          big ? "py-10 text-2xl" : "py-2.5 text-sm"
        }`}
      >
        {busy ? <Loader2 size={big ? 32 : 18} className="animate-spin" /> : <TrafficCone size={big ? 36 : 18} />}
        {busy ? "Đang ghi…" : result ? "Báo kẹt xe lần nữa" : "Báo kẹt xe"}
      </button>

      {error && (
        <div role="alert" className="flex items-start gap-2 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && !error && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-gray-800 space-y-1.5">
          <p className="flex items-center gap-1.5 font-semibold text-amber-800">
            <CheckCircle2 size={16} className="shrink-0" />
            Đã ghi kẹt xe lúc {result.first_at}{result.taps > 1 ? ` · đã báo ${result.taps} lần` : ""}
          </p>
          <p className="flex items-center gap-1.5 flex-wrap">
            <MapPin size={14} className="shrink-0 text-gray-500" aria-label="Chặng" />
            <span>{result.from ? placeName(result.from.name) : "Đầu ca"}</span>
            <ArrowRight size={14} className="shrink-0 text-gray-400" aria-hidden="true" />
            <span className="font-medium">{placeName(result.to.name)}</span>
            {result.ahead.length > 0 && (
              <button onClick={() => setPicking((v) => !v)} className="ml-auto inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
                <Pencil size={12} aria-hidden="true" /> Sai điểm đến?
              </button>
            )}
          </p>
          {picking && (
            <ul className="rounded-md border border-gray-200 bg-white divide-y divide-gray-100">
              {result.ahead.map((a) => (
                <li key={a.stop_id}>
                  <button onClick={() => send(a.stop_id)} disabled={busy} className="w-full text-left px-3 py-2 hover:bg-blue-50 disabled:opacity-50">
                    {placeName(a.name)}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {result.position !== "fresh" && (
            <div className="flex items-start gap-1.5 text-xs text-gray-600">
              <Smartphone size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {result.position === "none" ? "Chưa có vị trí từ app Cartrack." : `Vị trí từ app Cartrack đã cũ ${result.position_age_min ?? "?"} phút.`}
                {" "}Đã ghi nhận giờ và chặng. Muốn cập nhật vị trí: mở app Cartrack, làm mới, rồi bấm lại.
                <a href={cartrackAppLink()} className="ml-1 font-semibold text-blue-700 underline">Mở app Cartrack</a>
              </span>
            </div>
          )}
          {result.map_link && (
            <a href={result.map_link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
              <MapIcon size={12} aria-hidden="true" /> Xem chặng trên Google Maps
            </a>
          )}
        </div>
      )}
    </div>
  );
}
