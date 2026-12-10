"use client";

/**
 * "Báo kẹt xe" — what a driver taps when traffic holds them up mid-trip
 * (POST /api/traffic-report, lib/traffic-report.ts). The server works out the leg
 * from their Cartrack route and takes the Cartrack app's last position; the page
 * asks the phone for nothing. Tapping again on the same leg updates that report.
 *
 * The TRAFFIC PICTURE is the driver's own screenshot of Google Maps (user,
 * 2026-12-10), and the flow is SCREENSHOT FIRST so it is one tap (user: "more
 * seamless"): a driver stuck in traffic usually has Google Maps open already, takes
 * the screenshot, opens this page and taps the one big button. It opens the photo
 * picker straight away (a page cannot read the gallery or capture another app by
 * itself); picking the screenshot sends the report AND the photo. "Báo không kèm
 * ảnh" reports without one; "Mở Google Maps" is there for a driver who has not got
 * it open. Photos are shrunk here like Cập nhật công's proof and uploaded to Cartrack
 * by the server. Free: no map API is called.
 *
 * Today's last report is kept in localStorage, so a driver who goes off to Google
 * Maps and comes back to a reloaded page can still add a photo to it.
 *
 * `big` is the stand-alone page (/cham-cong/ket-xe, pinned in Zalo).
 */
import { useEffect, useState } from "react";
import { TrafficCone, Loader2, CheckCircle2, AlertCircle, MapPin, ArrowRight, Smartphone, Pencil, Navigation, Camera, ImagePlus } from "lucide-react";
import { shrink } from "@/components/correction-form";
import { MAX_PHOTOS, MAX_PHOTOS_PER_UPLOAD } from "@/lib/traffic-report";
import { placeName } from "@/lib/display-names";
import { cartrackAppLink } from "@/lib/cartrack-app-link";

interface Result {
  id: number;
  taps: number;
  photos: number;
  phone_maps_link: string | null;
  first_at: string;
  from: { name: string } | null;
  to: { stop_id: number; name: string };
  ahead: { stop_id: number; name: string }[];
  position: "fresh" | "stale" | "none";
  position_age_min: number | null;
}

/** Google Maps with the live-traffic layer, around wherever the phone is. */
const TRAFFIC_MAP = "https://www.google.com/maps/@?api=1&map_action=map&layer=traffic";
const LS_KEY = "traffic-report:last";
const vnToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());

type Outcome = { ok: true; data: Result } | { ok: false; error: string; expired?: boolean };

async function postReport(toStopId?: number): Promise<Outcome> {
  const res = await fetch("/api/traffic-report", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(toStopId != null ? { to_stop_id: toStopId } : {}),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) return { ok: false, expired: true, error: data?.error ?? "Phiên đăng nhập đã hết hạn." };
  if (!res.ok || !data?.ok) return { ok: false, error: data?.error ?? "Chưa ghi được, vui lòng thử lại." };
  return { ok: true, data: data as Result };
}

async function putPhotos(reportId: number, files: File[]): Promise<{ ok: true; photos: number } | { ok: false; error: string; expired?: boolean }> {
  const shrunk = await Promise.all(files.map(shrink));
  const res = await fetch("/api/traffic-report", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ report_id: reportId, files: shrunk }),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) return { ok: false, expired: true, error: "Phiên đăng nhập đã hết hạn." };
  if (!res.ok || !data?.ok) return { ok: false, error: data?.error ?? "Chưa gửi được ảnh, vui lòng thử lại." };
  return { ok: true, photos: data.photos };
}

export function TrafficReportButton({ big = false, onExpired }: { big?: boolean; onExpired?: () => void }) {
  const [busy, setBusy] = useState<null | "report" | "photo">(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoMsg, setPhotoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [picking, setPicking] = useState(false);

  // Today's last report survives a reload (the driver went to Google Maps and back).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
      if (saved?.date === vnToday() && saved.result?.id) setResult(saved.result as Result);
    } catch { /* ignore */ }
  }, []);
  const keep = (r: Result) => {
    setResult(r);
    try { localStorage.setItem(LS_KEY, JSON.stringify({ date: vnToday(), result: r })); } catch { /* ignore */ }
  };

  /** Report (or update today's report on this leg), then attach any photos picked. */
  async function report(files: File[], toStopId?: number) {
    setBusy("report"); setError(null); setPhotoMsg(null);
    try {
      const r = await postReport(toStopId);
      if (!r.ok) { setError(r.error); if (r.expired) onExpired?.(); return; }
      keep(r.data);
      setPicking(false);
      if (files.length) await attach(r.data, files);
    } catch {
      setError("Không kết nối được máy chủ, vui lòng thử lại.");
    } finally {
      setBusy(null);
    }
  }

  async function attach(to: Result, picked: File[]) {
    const files = picked.slice(0, MAX_PHOTOS_PER_UPLOAD);
    setBusy("photo"); setPhotoMsg(null);
    try {
      const p = await putPhotos(to.id, files);
      if (!p.ok) {
        // The report itself is saved; only the photo needs another go.
        setPhotoMsg({ ok: false, text: `Đã ghi kẹt xe, nhưng ảnh chưa gửi được: ${p.error}` });
        if (p.expired) onExpired?.();
        return;
      }
      keep({ ...to, photos: p.photos });
      setPhotoMsg({ ok: true, text: `Đã gửi ${files.length} ảnh.` });
    } catch {
      setPhotoMsg({ ok: false, text: "Đã ghi kẹt xe, nhưng không đọc hoặc gửi được ảnh. Bấm Thêm ảnh để thử lại." });
    } finally {
      setBusy(null);
    }
  }

  const pick = (fn: (files: File[]) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length) fn(files);
  };
  const full = (result?.photos ?? 0) >= MAX_PHOTOS;

  return (
    <div className="space-y-2">
      {/* The one button: opens the photo picker, and picking sends report + photo. */}
      <label
        className={`w-full flex items-center justify-center gap-2 rounded-xl bg-amber-500 text-white font-semibold transition-colors focus-within:ring-2 focus-within:ring-amber-500 focus-within:ring-offset-2 ${
          busy ? "opacity-60" : "hover:bg-amber-600 active:bg-amber-700 cursor-pointer"} ${big ? "py-10 text-2xl" : "py-2.5 text-sm"}`}
      >
        {busy ? <Loader2 size={big ? 32 : 18} className="animate-spin" /> : <TrafficCone size={big ? 36 : 18} />}
        {busy === "report" ? "Đang ghi…" : busy === "photo" ? "Đang gửi ảnh…" : "Báo kẹt xe + gửi ảnh"}
        {!busy && <Camera size={big ? 28 : 16} aria-hidden="true" />}
        <input type="file" accept="image/*" multiple className="sr-only" disabled={!!busy}
          aria-label="Báo kẹt xe và chọn ảnh chụp màn hình Google Maps" onChange={pick((f) => void report(f))} />
      </label>
      <div className={`flex items-center justify-between gap-2 ${big ? "text-sm" : "text-xs"}`}>
        <a href={TRAFFIC_MAP} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
          <Navigation size={big ? 16 : 12} aria-hidden="true" /> Chưa chụp? Mở Google Maps
        </a>
        <button onClick={() => void report([])} disabled={!!busy} className="text-gray-500 underline hover:text-gray-700 disabled:opacity-50">
          Báo không kèm ảnh
        </button>
      </div>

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
            Đã ghi kẹt xe lúc {result.first_at}
            {result.taps > 1 ? ` · ${result.taps} lần` : ""}
            {result.photos > 0 ? ` · ${result.photos} ảnh` : ""}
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
                  <button onClick={() => void report([], a.stop_id)} disabled={!!busy} className="w-full text-left px-3 py-2 hover:bg-blue-50 disabled:opacity-50">
                    {placeName(a.name)}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {photoMsg && <p role="status" className={`text-xs ${photoMsg.ok ? "text-green-700" : "text-red-600"}`}>{photoMsg.text}</p>}
          <div className="flex items-center gap-3 flex-wrap text-xs">
            {!full && (
              <label className={`inline-flex items-center gap-1 font-semibold text-blue-700 ${busy ? "opacity-50" : "cursor-pointer hover:underline"}`}>
                <ImagePlus size={14} aria-hidden="true" /> Thêm ảnh
                <input type="file" accept="image/*" multiple className="sr-only" disabled={!!busy} onChange={pick((f) => void attach(result, f))} />
              </label>
            )}
            {result.phone_maps_link && (
              <a href={result.phone_maps_link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">
                <Navigation size={12} aria-hidden="true" /> Google Maps tới {placeName(result.to.name)}
              </a>
            )}
          </div>
          {result.position !== "fresh" && (
            <div className="flex items-start gap-1.5 text-xs text-gray-600">
              <Smartphone size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {result.position === "none" ? "Chưa có vị trí từ app Cartrack." : `Vị trí từ app Cartrack đã cũ ${result.position_age_min ?? "?"} phút.`}
                {" "}Giờ và chặng đã được ghi. Muốn cập nhật vị trí: mở app Cartrack, làm mới, rồi báo lại.
                <a href={cartrackAppLink()} className="ml-1 font-semibold text-blue-700 underline">Mở app Cartrack</a>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
