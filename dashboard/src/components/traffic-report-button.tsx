"use client";

/**
 * "Báo kẹt xe" — what a driver taps when traffic holds them up mid-trip
 * (POST /api/traffic-report, lib/traffic-report.ts). The server works out the leg
 * from their Cartrack route and takes the Cartrack app's last position; the page
 * asks the phone for nothing. Tapping again on the same leg updates that report.
 *
 * The flow is TAP FIRST, then GUIDED (user, 2026-12-10: "they need to click through
 * app first so that we can see their routes as well as some guideline to tell them
 * what to do next"). The tap records the leg and shows the driver their route (last
 * place → next stop → the stops after it), then three numbered steps: 1. open Google
 * Maps to the next stop (live traffic on the route), 2. take a screenshot, 3. come
 * back and send it. The step in hand is highlighted and the done ones ticked. The
 * TRAFFIC PICTURE is the driver's own screenshot (a page cannot capture another app
 * or read the gallery by itself). Photos are shrunk here like Cập nhật công's proof
 * and uploaded to Cartrack by the server. Free: no map API is called.
 *
 * Today's last report (and whether Maps was opened) is kept in localStorage, so a
 * driver who goes off to Google Maps and comes back to a reloaded page lands on step 3.
 *
 * `big` is the stand-alone page (/cham-cong/ket-xe, pinned in Zalo).
 */
import { useEffect, useState } from "react";
import { TrafficCone, Loader2, CheckCircle2, AlertCircle, Smartphone, Pencil, Navigation, Camera, ImagePlus, Flag, CircleDot, Circle, ShieldAlert, CameraOff } from "lucide-react";
import { shrink } from "@/components/correction-form";
import { MAX_PHOTOS, MAX_PHOTOS_PER_UPLOAD } from "@/lib/traffic-report";
import { scoreJam, worstLevel, type JamScore } from "@/lib/traffic-color";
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

/** Google Maps with the live-traffic layer, when the next stop has no coordinates. */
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

/** Read the traffic colours off one screenshot, on the phone (lib/traffic-color.ts).
 *  360 px wide is plenty for colour shares and quick on an old phone. Never throws. */
async function readJam(file: File): Promise<JamScore | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("img")); img.src = url; });
    const w = Math.min(360, img.naturalWidth), h = Math.round((img.naturalHeight * w) / img.naturalWidth);
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return scoreJam(ctx.getImageData(0, 0, w, h).data, w, h);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function putPhotos(reportId: number, files: File[]): Promise<{ ok: true; photos: number; sent: (JamScore | null)[] } | { ok: false; error: string; expired?: boolean }> {
  const [shrunk, jam] = await Promise.all([Promise.all(files.map(shrink)), Promise.all(files.map(readJam))]);
  const res = await fetch("/api/traffic-report", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ report_id: reportId, files: shrunk, jam }),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) return { ok: false, expired: true, error: "Phiên đăng nhập đã hết hạn." };
  if (!res.ok || !data?.ok) return { ok: false, error: data?.error ?? "Chưa gửi được ảnh, vui lòng thử lại." };
  return { ok: true, photos: data.photos, sent: jam };
}

export function TrafficReportButton({ big = false, onExpired }: { big?: boolean; onExpired?: () => void }) {
  const [busy, setBusy] = useState<null | "report" | "photo">(null);
  const [result, setResult] = useState<Result | null>(null);
  const [mapsOpened, setMapsOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoMsg, setPhotoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [picking, setPicking] = useState(false);

  // Today's last report survives a reload (the driver went to Google Maps and back).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
      if (saved?.date === vnToday() && saved.result?.id) {
        setResult(saved.result as Result);
        setMapsOpened(!!saved.maps);
      }
    } catch { /* ignore */ }
  }, []);
  const save = (r: Result, maps: boolean) => {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ date: vnToday(), result: r, maps })); } catch { /* ignore */ }
  };
  const keep = (r: Result, maps = mapsOpened) => { setResult(r); save(r, maps); };

  /** Report (or update today's report on this leg). A new leg starts the steps again. */
  async function report(toStopId?: number) {
    setBusy("report"); setError(null); setPhotoMsg(null);
    try {
      const r = await postReport(toStopId);
      if (!r.ok) { setError(r.error); if (r.expired) onExpired?.(); return; }
      const sameLeg = result?.id === r.data.id;
      const maps = sameLeg && toStopId == null ? mapsOpened : false;
      setMapsOpened(maps);
      keep(r.data, maps);
      setPicking(false);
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
        setPhotoMsg({ ok: false, text: `Ảnh chưa gửi được: ${p.error}` });
        if (p.expired) onExpired?.();
        return;
      }
      keep({ ...to, photos: p.photos });
      setPhotoMsg(photoVerdict(files.length, p.sent));
    } catch {
      setPhotoMsg({ ok: false, text: "Không đọc hoặc gửi được ảnh, vui lòng thử lại." });
    } finally {
      setBusy(null);
    }
  }

  const pick = (fn: (files: File[]) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length) fn(files);
  };
  const openMaps = () => { setMapsOpened(true); if (result) save(result, true); };

  const photos = result?.photos ?? 0;
  const full = photos >= MAX_PHOTOS;
  // Which step is in hand: 1 open Maps, 2 screenshot, 3 send, 4 done.
  const step = !result ? 0 : photos > 0 ? 4 : mapsOpened ? 3 : 1;
  const txt = big ? "text-base" : "text-sm";

  return (
    <div className="space-y-2">
      <button
        onClick={() => void report()}
        disabled={!!busy}
        className={`w-full flex items-center justify-center gap-2 rounded-xl bg-amber-500 text-white font-semibold transition-colors hover:bg-amber-600 active:bg-amber-700 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 ${big ? "py-10 text-2xl" : "py-2.5 text-sm"}`}
      >
        {busy === "report" ? <Loader2 size={big ? 32 : 18} className="animate-spin" /> : <TrafficCone size={big ? 36 : 18} />}
        {busy === "report" ? "Đang ghi…" : result ? "Báo kẹt xe lại" : "Báo kẹt xe"}
      </button>

      {error && (
        <div role="alert" className="flex items-start gap-2 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && !error && (
        <div className={`rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 ${txt} text-gray-800 space-y-2.5`}>
          {/* No screenshot yet = not a report (user, 2026-12-14): say so until one is sent. */}
          {photos > 0 ? (
            <p className="flex items-center gap-1.5 font-semibold text-green-800">
              <CheckCircle2 size={16} className="shrink-0" />
              Đã báo kẹt xe lúc {result.first_at} · {photos} ảnh
            </p>
          ) : (
            <p className="flex items-start gap-1.5 font-semibold text-red-700">
              <CameraOff size={16} className="shrink-0 mt-0.5" />
              <span>Chưa xong: cần gửi ảnh Google Maps (bước 3). Không có ảnh thì không tính là báo kẹt xe.</span>
            </p>
          )}

          {/* The route as we read it: where they were, where they are heading, what is after. */}
          <div className="rounded-md bg-white border border-amber-100 px-2.5 py-2">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-gray-500 uppercase">Lộ trình của bạn</span>
              {result.ahead.length > 0 && (
                <button onClick={() => setPicking((v) => !v)} className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">
                  <Pencil size={12} aria-hidden="true" /> Sai điểm đến?
                </button>
              )}
            </div>
            <ol className="space-y-1">
              <li className="flex items-center gap-2 text-gray-500">
                <CheckCircle2 size={14} className="shrink-0 text-green-600" aria-label="Đã đến" />
                {result.from ? placeName(result.from.name) : "Đầu ca"}
              </li>
              <li className="flex items-center gap-2 font-semibold text-amber-900">
                <TrafficCone size={14} className="shrink-0 text-amber-600" aria-label="Đang kẹt trên chặng này" />
                <span>Đang tới: {placeName(result.to.name)}</span>
              </li>
              {!picking && result.ahead.slice(0, 3).map((a) => (
                <li key={a.stop_id} className="flex items-center gap-2 text-gray-400">
                  <Flag size={14} className="shrink-0" aria-label="Điểm sau" />
                  {placeName(a.name)}
                </li>
              ))}
            </ol>
            {picking && (
              <ul className="mt-1.5 rounded-md border border-gray-200 bg-white divide-y divide-gray-100">
                <li className="px-3 py-1.5 text-xs text-gray-500">Bạn đang tới điểm nào?</li>
                {result.ahead.map((a) => (
                  <li key={a.stop_id}>
                    <button onClick={() => void report(a.stop_id)} disabled={!!busy} className="w-full text-left px-3 py-2 hover:bg-blue-50 disabled:opacity-50">
                      {placeName(a.name)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* What to do next. */}
          <ol className="space-y-2">
            <Step n={1} state={step > 1 ? "done" : "now"} title="Mở Google Maps xem đường tới điểm đến">
              <a href={result.phone_maps_link ?? TRAFFIC_MAP} target="_blank" rel="noopener noreferrer" onClick={openMaps}
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-white font-semibold hover:bg-blue-700">
                <Navigation size={14} aria-hidden="true" /> Mở Google Maps
              </a>
            </Step>
            <Step n={2} state={step > 3 ? "done" : step === 3 ? "now" : "todo"} title="Chụp màn hình khi thấy đoạn đường đỏ (kẹt)">
              <p className="text-xs text-gray-600 mt-0.5">Android: giữ nút nguồn + giảm âm lượng. iPhone: nút nguồn + tăng âm lượng.</p>
            </Step>
            <Step n={3} state={step > 3 ? "done" : step === 3 ? "now" : "todo"} title="Quay lại đây, gửi ảnh vừa chụp">
              {!full && (
                <label className={`mt-1 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold ${
                  step >= 3 ? "bg-amber-500 text-white hover:bg-amber-600" : "border border-amber-300 text-amber-800 bg-white"} ${busy ? "opacity-60" : "cursor-pointer"}`}>
                  {busy === "photo" ? <Loader2 size={14} className="animate-spin" /> : photos > 0 ? <ImagePlus size={14} aria-hidden="true" /> : <Camera size={14} aria-hidden="true" />}
                  {busy === "photo" ? "Đang gửi ảnh…" : photos > 0 ? "Thêm ảnh" : "Gửi ảnh chụp"}
                  <input type="file" accept="image/*" multiple className="sr-only" disabled={!!busy} onChange={pick((f) => void attach(result, f))} />
                </label>
              )}
              {photoMsg && <p role="status" className={`text-xs mt-1 ${photoMsg.ok ? "text-green-700" : "text-red-600"}`}>{photoMsg.text}</p>}
            </Step>
          </ol>

          {step === 4 && (
            <p className="flex items-start gap-1.5 text-green-800 font-medium">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              Xong. Điều phối đã thấy báo cáo và ảnh. Tiếp tục chạy tới {placeName(result.to.name)}; còn kẹt lâu thì bấm báo lại.
            </p>
          )}
          <p className="flex items-start gap-1.5 text-xs text-gray-600">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            Chỉ thao tác điện thoại khi xe đã dừng hẳn.
          </p>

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

/** What the driver is told after sending, from the colours read off the pictures. */
function photoVerdict(n: number, sent: (JamScore | null)[]): { ok: boolean; text: string } {
  const lvl = worstLevel(sent);
  const best = sent.filter((x): x is JamScore => !!x).sort((a, b) => b.red + b.orange - (a.red + a.orange))[0];
  if (lvl === "none") {
    return { ok: false, text: `Đã gửi ${n} ảnh, nhưng ảnh không thấy đường đi trên Google Maps. Nếu được, chụp lại màn hình có đường đi màu xanh / đỏ rồi bấm Thêm ảnh.` };
  }
  const what = lvl === "jam" ? "đoạn kẹt màu đỏ" : lvl === "slow" ? "đoạn chậm màu cam" : "đường chủ yếu màu xanh (thông)";
  return { ok: true, text: `Đã gửi ${n} ảnh. Ảnh cho thấy ${what}${best && lvl !== "clear" ? ` (đỏ ${best.red}%, cam ${best.orange}%)` : ""}.` };
}

function Step({ n, state, title, children }: { n: number; state: "done" | "now" | "todo"; title: string; children?: React.ReactNode }) {
  const Icon = state === "done" ? CheckCircle2 : state === "now" ? CircleDot : Circle;
  return (
    <li className={`flex items-start gap-2 rounded-md px-2 py-1.5 ${state === "now" ? "bg-white ring-1 ring-amber-300" : ""}`}>
      <Icon size={18} className={`mt-0.5 shrink-0 ${state === "done" ? "text-green-600" : state === "now" ? "text-amber-600" : "text-gray-300"}`}
        aria-label={state === "done" ? "Đã xong" : state === "now" ? "Bước hiện tại" : "Chưa làm"} />
      <div className="min-w-0">
        <p className={`font-semibold ${state === "todo" ? "text-gray-400" : state === "done" ? "text-gray-500" : "text-gray-900"}`}>{n}. {title}</p>
        {children}
      </div>
    </li>
  );
}
