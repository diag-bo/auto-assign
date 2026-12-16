"use client";

/**
 * Tra cứu → "Báo lỗi": what admins reported with the right-click editor
 * (components/issue-reporter.tsx). Read when the tab is opened and on "Tải lại",
 * never on a timer. Xong / Mở lại is one PATCH.
 */
import { useCallback, useEffect, useState } from "react";
import { Bug, CheckCircle2, CircleDot, ExternalLink, ImageOff, Loader2, MousePointerClick, RefreshCw, RotateCcw, UserRound } from "lucide-react";
import { toast } from "sonner";
import type { IssueReport } from "@/lib/issue-report";

/** "07:32 16/12", Vietnam time. */
const when = (iso: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("hour")}:${get("minute")} ${get("day")}/${get("month")}`;
};

export function IssueReportsPanel() {
  const [all, setAll] = useState(false);
  const [reports, setReports] = useState<IssueReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async (showAll: boolean) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/issue-reports${showAll ? "?all=1" : ""}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setReports(data.reports ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(all); }, [all, load]);

  const setStatus = async (r: IssueReport, status: "open" | "done") => {
    setBusyId(r.id);
    try {
      const res = await fetch("/api/admin/issue-reports", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setReports((prev) => (prev ?? [])
        .map((x) => (x.id === r.id ? data.report as IssueReport : x))
        .filter((x) => all || x.status === "open"));
    } catch (e) {
      toast.error(`Không lưu được: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusyId(null);
    }
  };

  const openCount = (reports ?? []).filter((r) => r.status === "open").length;

  return (
    <section className="flex h-full min-h-0 flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <Bug aria-hidden="true" className="size-5 text-red-600" /> Báo lỗi
          {reports && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{all ? `${reports.length} · ${openCount} đang mở` : `${openCount} đang mở`}</span>}
        </h2>
        <div role="radiogroup" aria-label="Lọc" className="ml-2 flex rounded-md border border-slate-200 p-0.5 text-sm">
          {([[false, "Đang mở", CircleDot], [true, "Tất cả (60 ngày)", Bug]] as const).map(([v, label, Icon]) => (
            <button key={label} role="radio" aria-checked={all === v} onClick={() => setAll(v)}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 ${all === v ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
              <Icon aria-hidden="true" className="size-3.5" /> {label}
            </button>
          ))}
        </div>
        <button onClick={() => void load(all)} disabled={loading} title="Tải lại"
          className="ml-auto grid size-8 place-items-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50">
          <RefreshCw aria-hidden="true" className={`size-4 ${loading ? "motion-safe:animate-spin" : ""}`} /><span className="sr-only">Tải lại</span>
        </button>
      </header>
      <p className="flex items-center gap-1.5 text-xs text-slate-500">
        <MousePointerClick aria-hidden="true" className="size-3.5" />
        Chuột phải ở bất kỳ đâu trên Dashboard để chụp màn hình, vẽ và báo lỗi. Shift + chuột phải = menu trình duyệt.
      </p>

      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      {!reports && !error && <p role="status" className="flex items-center gap-2 p-2 text-sm text-slate-500"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}
      {reports && reports.length === 0 && (
        <p className="flex items-center gap-2 p-4 text-sm text-slate-500"><CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600" /> {all ? "Chưa có báo lỗi nào trong 60 ngày." : "Không còn báo lỗi nào đang mở."}</p>
      )}

      <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2 2xl:grid-cols-3">
        {(reports ?? []).map((r) => {
          const done = r.status === "done";
          return (
            <li key={r.id} className={`flex flex-col overflow-hidden rounded-lg border ${done ? "border-slate-200 opacity-75" : "border-amber-300"}`}>
              {r.image_url ? (
                <a href={r.image_url} target="_blank" rel="noopener noreferrer" title="Mở ảnh cỡ thật" className="group relative block bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a Cartrack link, not ours to optimise */}
                  <img src={r.image_url} alt={`Ảnh báo lỗi #${r.id}`} loading="lazy" className="aspect-video w-full object-cover object-top" />
                  <ExternalLink aria-hidden="true" className="absolute right-2 top-2 size-6 rounded bg-white/90 p-1 text-slate-700 opacity-0 shadow group-hover:opacity-100" />
                </a>
              ) : (
                <div className="flex aspect-video items-center justify-center gap-2 bg-slate-100 text-sm text-slate-500"><ImageOff aria-hidden="true" className="size-4" /> Không có ảnh</div>
              )}
              <div className="flex flex-1 flex-col gap-1.5 p-2.5 text-sm">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  {done
                    ? <span className="flex items-center gap-1 font-medium text-emerald-700"><CheckCircle2 aria-hidden="true" className="size-3.5" /> Xong</span>
                    : <span className="flex items-center gap-1 font-medium text-amber-700"><CircleDot aria-hidden="true" className="size-3.5" /> Đang mở</span>}
                  <span>#{r.id} · {when(r.created_at)}</span>
                </div>
                <p className="whitespace-pre-wrap break-words text-slate-900">{r.note}</p>
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-slate-500">
                  <span className="flex items-center gap-1" title={r.reporter_email}><UserRound aria-hidden="true" className="size-3.5" /> {r.reporter_name || r.reporter_email}</span>
                  {r.tab && <span className="flex items-center gap-1"><MousePointerClick aria-hidden="true" className="size-3.5" /> {r.tab}</span>}
                </div>
                {done && r.done_by && <p className="text-xs text-slate-500">Xong bởi {r.done_by}{r.done_at ? ` · ${when(r.done_at)}` : ""}</p>}
                <div className="flex justify-end pt-1">
                  {done ? (
                    <button onClick={() => void setStatus(r, "open")} disabled={busyId === r.id}
                      className="flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                      <RotateCcw aria-hidden="true" className="size-3.5" /> Mở lại
                    </button>
                  ) : (
                    <button onClick={() => void setStatus(r, "done")} disabled={busyId === r.id}
                      className="flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
                      {busyId === r.id ? <Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> : <CheckCircle2 aria-hidden="true" className="size-3.5" />} Xong
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
