"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Images, StickyNote, X } from "lucide-react";
import { LabcenterGate, type LabcenterUser } from "@/components/labcenter-gate";
import { FAIL_REASONS, shotsOf, type QueueItem } from "@/lib/photo-review";

/**
 * /picture (or /picture?job=<id>) — POD photo review. A static page: the job being
 * reviewed lives in the address's query, read and written in the browser, so opening
 * the page costs no function call — only its API calls do.
 *
 * A supervisor is shown one completed job's photos, two per screen, and files one
 * verdict per job. Signed in with the điều phối dashboard's own login (delivery-admin
 * only, same cookie). The queue is today's completed jobs newest-finish-first
 * (GET /api/admin/photo-review, read off the day the engine already publishes), and
 * each job arrives WITH its photo links and notes — the same ones /qr shows — so going
 * from job to job asks the server nothing. The photos load straight from Cartrack in
 * the browser; the next job's are warmed while this one is on screen.
 *
 * Pass/Fail stays disabled until every photo has been on screen: a verdict filed
 * without seeing photo 3 of 4 is worse than no verdict, because it reads as one.
 */

const PER_SCREEN = 2;

const hhmm = (ts: string | null) => (ts ? ts.slice(11, 16) : "");

export default function PictureReviewPage() {
  return (
    <LabcenterGate endpoint="/api/dashboard-login" label="Duyệt ảnh giao nhận">
      {(user, logout) => <Review user={user} onLogout={logout} />}
    </LabcenterGate>
  );
}

function Review({ user, onLogout }: { user: LabcenterUser; onLogout: () => void }) {
  const [jobId, setJobId] = useState<number | null>(null);
  // ?job=<id> opens that job (a shared link); otherwise the newest unreviewed one.
  useEffect(() => { setJobId(Number(new URLSearchParams(window.location.search).get("job")) || null); }, []);
  const open = useCallback((id: number | null) => {
    setJobId(id);
    window.history.replaceState(null, "", id ? `/picture?job=${id}` : "/picture");
  }, []);

  const [loaded, setLoaded] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [page, setPage] = useState(0);
  const [seen, setSeen] = useState<Set<number>>(new Set());
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState<string>(FAIL_REASONS[0].code);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // ── queue ──────────────────────────────────────────────────────────────────
  const loadQueue = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/photo-review", { cache: "no-store" });
      // The remembered sign-in ran out: back to the form. Only a 401 does that — a
      // server failure must not look like a logged-out session, or the reviewer signs
      // in again, which fixes nothing and hides the real error.
      if (r.status === 401) { onLogout(); return; }
      const d = await r.json();
      if (d.error) { setMsg(d.error); return; }
      setMsg(null);
      setDate(d.date ?? null);
      setQueue(d.queue ?? []);
    } catch {
      setMsg("Không kết nối được máy chủ.");
    } finally {
      setLoaded(true);
    }
  }, [onLogout]);

  useEffect(() => { loadQueue(); }, [loadQueue]);

  // No job in the URL → open the newest unreviewed one.
  useEffect(() => {
    if (!jobId && queue.length) open(queue[0].job_id);
  }, [jobId, queue, open]);

  // ── one job's photos: already in the queue item, no request ─────────────────
  const current = queue.find((q) => q.job_id === jobId) ?? null;
  useEffect(() => { setPage(0); setSeen(new Set()); setFailing(false); }, [jobId]);
  const photos = useMemo(() => (current ? shotsOf(current) : []), [current]);

  // The typed note sits beside the photos because one fail reason compares against it.
  const notes = useMemo(() => [
    ...(current?.note_p ? [{ where: current.pickup, note: current.note_p }] : []),
    ...(current?.note_d ? [{ where: current.dropoff, note: current.note_d }] : []),
  ], [current]);

  const pages = Math.max(1, Math.ceil(photos.length / PER_SCREEN));
  const shown = photos.slice(page * PER_SCREEN, page * PER_SCREEN + PER_SCREEN);

  // Mark what is on screen as seen.
  useEffect(() => {
    if (!photos.length) return;
    setSeen((prev) => {
      const next = new Set(prev);
      for (let i = page * PER_SCREEN; i < Math.min(photos.length, (page + 1) * PER_SCREEN); i++) next.add(i);
      return next;
    });
  }, [page, photos.length]);

  const nextJobId = useMemo(() => {
    const idx = queue.findIndex((q) => q.job_id === jobId);
    if (idx >= 0 && idx + 1 < queue.length) return queue[idx + 1].job_id;
    const rest = queue.filter((q) => q.job_id !== jobId);
    return rest[0]?.job_id ?? null;
  }, [queue, jobId]);

  const goNext = useCallback(() => {
    setQueue((q) => q.filter((x) => x.job_id !== jobId));
    if (nextJobId) open(nextJobId);
    else open(null);
  }, [jobId, nextJobId, open]);

  // Warm the NEXT job's photos in the browser's cache while this one is on screen, so it
  // opens at once after a verdict. Cartrack serves them; nothing passes through us.
  useEffect(() => {
    const next = queue.find((q) => q.job_id === nextJobId);
    for (const url of next?.photos ?? []) { const img = new Image(); img.src = url; }
  }, [queue, nextJobId]);

  const submit = async (result: "pass" | "fail") => {
    if (!jobId || saving) return;
    setSaving(true);
    try {
      const r = await fetch("/api/admin/photo-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_id: jobId,
          result,
          reason: result === "fail" ? reason : undefined,
          photo_count: photos.length,
          date,
        }),
      });
      if (r.status === 401) { onLogout(); return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(d.error ?? "Không lưu được."); return; }
      setMsg(null);
      goNext();
    } catch {
      setMsg("Không kết nối được máy chủ.");
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return <Shell><p className="text-sm text-slate-500">Đang tải…</p></Shell>;

  const allSeen = photos.length > 0 && seen.size >= photos.length;

  return (
    <Shell>
      <header className="flex items-baseline justify-between gap-3 mb-3">
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-slate-800 truncate">
            {current ? `${current.pickup} → ${current.dropoff}` : `Job ${jobId ?? ""}`}
          </h1>
          <p className="text-xs text-slate-500 truncate">
            {current?.driver ?? ""}
            {current?.completed_ts ? ` · xong ${hhmm(current.completed_ts)}` : ""}
            {current?.reference_number ? ` · ${current.reference_number}` : ""}
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-xs text-slate-400 shrink-0" title="Chuyến hoàn thành hôm nay chưa duyệt">
          <Images aria-hidden className="w-3.5 h-3.5" /> Còn {queue.length}
        </span>
      </header>

      {notes.length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
          {notes.map((n, i) => (
            <p key={i} className="flex items-start gap-1.5 text-xs text-amber-900 leading-snug">
              <StickyNote aria-hidden className="w-3.5 h-3.5 shrink-0 mt-px" />
              <span><span className="text-amber-700">{n.where}:</span> {n.note}</span>
            </p>
          ))}
        </div>
      )}


      {/* Only when the queue really is empty — an errored queue is also empty, and
          saying "nothing left to review" over a failure is a lie the reader acts on. */}
      {!jobId && !msg && (
        <p className="text-sm text-slate-500">Hết việc cần duyệt hôm nay.</p>
      )}

      {jobId && !current && !msg && (
        <p className="text-sm text-slate-500">Chuyến này không có trong danh sách chờ duyệt hôm nay (đã duyệt, hoặc không có ảnh).</p>
      )}

      {photos.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3">
            {shown.map((p) => (
              <figure key={p.url} className="min-w-0">
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={`Ảnh giao nhận · ${p.where}`}
                    className="w-full aspect-square object-cover rounded-2xl border border-slate-200 bg-slate-100"
                  />
                </a>
                <figcaption className="text-[11px] text-slate-500 mt-1 leading-tight truncate">
                  {p.where}
                </figcaption>
              </figure>
            ))}
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-center gap-4 mt-3">
              <button
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="p-2 rounded-full border border-slate-200 disabled:opacity-30"
                aria-label="Ảnh trước"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="text-xs text-slate-500">
                {page + 1}/{pages} · đã xem {seen.size}/{photos.length}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
                disabled={page >= pages - 1}
                className="p-2 rounded-full border border-slate-200 disabled:opacity-30"
                aria-label="Ảnh sau"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          )}

          {failing ? (
            <div className="mt-4 space-y-2">
              <select
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                {FAIL_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
              </select>
              <div className="flex gap-2">
                <button
                  onClick={() => setFailing(false)}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm text-slate-600"
                >
                  Huỷ
                </button>
                <button
                  onClick={() => submit("fail")}
                  disabled={saving}
                  className="flex-1 rounded-xl bg-rose-600 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                >
                  Gửi không đạt
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              <button
                onClick={() => submit("pass")}
                disabled={!allSeen || saving}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-3 text-sm font-medium text-white disabled:opacity-40"
              >
                <Check aria-hidden className="w-4 h-4" /> Đạt
              </button>
              <button
                onClick={() => setFailing(true)}
                disabled={!allSeen || saving}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600/90 py-3 text-sm font-medium text-white disabled:opacity-40"
              >
                <X aria-hidden className="w-4 h-4" /> Không đạt
              </button>
              {!allSeen && (
                <p className="text-center text-xs text-slate-400">
                  Xem hết {photos.length} ảnh trước khi duyệt.
                </p>
              )}
            </div>
          )}
        </>
      )}

      {msg && <p className="mt-3 text-xs text-rose-600">{msg}</p>}

      <footer className="mt-6 flex items-center justify-between text-[11px] text-slate-400">
        <span className="truncate">{user.name || user.email}</span>
        <button onClick={onLogout} className="underline shrink-0">
          Đăng xuất
        </button>
      </footer>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50 p-4">
      <div className="mx-auto max-w-lg rounded-2xl bg-white border border-slate-200 p-4">{children}</div>
    </main>
  );
}
