"use client";

/**
 * "Tăng ca": MISA overtime requests waiting for approval, each checked against
 * Cartrack trips (full-time account, and the PT twin's in the same hours), MISA's
 * clock-ins, the shift, Lịch Chủ nhật and leave. Requests waiting on the MISA
 * login can be approved here with that person's authenticator code; the server
 * judges each again before sending (/api/overtime/approve). Rejecting, and
 * anything not matching, stays in MISA.
 *
 * The list is the copy the morning MISA sync saved, so opening is quick; "Tải
 * lại" reads MISA live (~30 s) and replaces that copy. The answer is kept for the
 * life of the page, so switching tabs does not read it again.
 */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { approveBlock, MISA_APPROVER_ID, type OtRequest, type OtVerdict } from "@/lib/overtime";
import { AlertCircle, AlertTriangle, CheckCircle2, CircleDashed, Loader2, RefreshCw, XCircle } from "lucide-react";

type Level = "ok" | "warn" | "bad";
type Status = Level | "unchecked";
type Req = OtRequest & { verdict: OtVerdict; rev: string };
interface Result { id: number; outcome: "approved" | "passed" | "refused" | "unknown"; reason?: string; name: string; date: string }
const MAX_PICK = 15; // the route's own limit

const OUTCOME: Record<Result["outcome"], { label: string; Icon: typeof CheckCircle2; cls: string }> = {
  approved: { label: "Đã duyệt", Icon: CheckCircle2, cls: "text-emerald-800" },
  passed: { label: "Đã duyệt, chuyển tiếp", Icon: CheckCircle2, cls: "text-emerald-800" },
  refused: { label: "Không duyệt được", Icon: XCircle, cls: "text-red-700" },
  unknown: { label: "Chưa rõ kết quả", Icon: AlertTriangle, cls: "text-amber-800" },
};
/** Could be ticked: it is waiting on us and not failed (a Cần xem one included). */
const canPick = (r: Req) => approveBlock(r, r.verdict.status, MISA_APPROVER_ID, true) === null;
interface Report { fetched_at: string; requests: Req[] }

let cached: Report | null = null;

const STATUS: Record<Status, { label: string; Icon: typeof CheckCircle2; cls: string }> = {
  bad: { label: "Không khớp", Icon: XCircle, cls: "text-red-700 bg-red-50 border-red-200" },
  warn: { label: "Cần xem", Icon: AlertTriangle, cls: "text-amber-800 bg-amber-50 border-amber-200" },
  unchecked: { label: "Chưa kiểm được", Icon: CircleDashed, cls: "text-slate-700 bg-slate-50 border-slate-200" },
  ok: { label: "Khớp", Icon: CheckCircle2, cls: "text-emerald-800 bg-emerald-50 border-emerald-200" },
};
const ORDER: Status[] = ["bad", "warn", "unchecked", "ok"];
const CHECK_ICON: Record<Level, { Icon: typeof CheckCircle2; cls: string }> = {
  ok: { Icon: CheckCircle2, cls: "text-emerald-600" },
  warn: { Icon: AlertTriangle, cls: "text-amber-600" },
  bad: { Icon: XCircle, cls: "text-red-600" },
};
const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dayLabel = (d: string) => `${WEEKDAY[new Date(`${d}T12:00:00+07:00`).getUTCDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
const hrs = (m: number) => `${Math.round(m / 6) / 10}`.replace(".", ",");

export function OvertimeReviewPanel() {
  const [data, setData] = useState<Report | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | Status>("all");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const load = useCallback(async (live: boolean) => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/overtime${live ? "?live=1" : ""}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      cached = body as Report; setData(cached); setPicked(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { if (!cached) void load(false); }, [load]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { bad: 0, warn: 0, unchecked: 0, ok: 0 };
    for (const r of data?.requests ?? []) c[r.verdict.status]++;
    return c;
  }, [data]);
  const rows = useMemo(() => (data?.requests ?? [])
    .filter((r) => filter === "all" || r.verdict.status === filter)
    .sort((a, b) => ORDER.indexOf(a.verdict.status) - ORDER.indexOf(b.verdict.status)
      || a.name.localeCompare(b.name, "vi") || a.date.localeCompare(b.date)), [data, filter]);

  const chosen = (data?.requests ?? []).filter((r) => picked.has(r.id) && canPick(r));
  const matching = rows.filter((r) => r.verdict.status === "ok" && canPick(r)).slice(0, MAX_PICK);
  const waiting = (data?.requests ?? []).filter((r) => r.approverId === MISA_APPROVER_ID).length;
  const warned = chosen.filter((r) => r.verdict.status === "warn");
  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });

  const approve = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || !chosen.length || !/^\d{6}$/.test(code)) return;
    setSending(true); setSendError(null); setResults(null);
    let reload = false;
    try {
      const res = await fetch("/api/overtime/approve", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, items: chosen.map((r) => ({ id: r.id, rev: r.rev, accept_warn: r.verdict.status === "warn" })) }) });
      const body = await res.json().catch(() => ({}));
      // Anything but our own clear refusal (4xx, 503: before MISA) may have reached MISA: say so, and re-read.
      if (!res.ok && body.error && (res.status < 500 || res.status === 503)) throw Object.assign(new Error(body.error), { clear: true });
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setResults(body.results as Result[]); reload = true;
    } catch (err) {
      const clear = err instanceof Error && "clear" in err;
      setSendError(clear ? (err as Error).message : `${err instanceof Error ? err.message : String(err)} — có thể đã duyệt một phần, bấm Tải lại để xem`);
    } finally { setCode(""); setSending(false); }
    if (reload) void load(false);
  };

  const chip = (key: "all" | Status, label: string, n: number) => (
    <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}
      className={`min-h-11 sm:min-h-9 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap ${filter === key ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
      {label} <span className="tabular-nums">{n}</span>
    </button>
  );

  return (
    <div className="h-full flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b border-slate-200 shrink-0">
        <div className="leading-tight mr-1">
          <p className="text-sm font-semibold text-slate-800">Tăng ca chờ duyệt</p>
          <p className="text-xs text-slate-600">Kiểm theo Cartrack, chấm công MISA, Lịch CN{data && ` · ${waiting} đơn đang chờ bạn duyệt`}</p>
        </div>
        {data && <div className="flex flex-wrap items-center gap-1">
          {chip("all", "Tất cả", data.requests.length)}
          {ORDER.map((s) => chip(s, STATUS[s].label, counts[s]))}
        </div>}
        <div className="ml-auto flex items-center gap-2">
          {data && <span className="text-xs text-slate-600 tabular-nums">
            Đọc MISA lúc {new Date(data.fetched_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}
          </span>}
          <button onClick={() => void load(true)} disabled={loading} title="Đọc lại từ MISA (khoảng 30 giây)"
            className="flex items-center gap-1.5 min-h-11 sm:min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            {loading ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw className="size-4" aria-hidden="true" />}
            {loading && data ? "Đang đọc MISA…" : "Tải lại"}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && (
          <p role="alert" className="m-3 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" /> {error}
          </p>
        )}
        {results && (
          <div role="status" className="m-3 rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Kết quả duyệt</p>
              <button onClick={() => setResults(null)} className="min-h-11 sm:min-h-8 px-2 font-semibold text-slate-700 hover:underline">Đóng</button>
            </div>
            <ul className="space-y-0.5">
              {results.map((r) => { const o = OUTCOME[r.outcome]; return (
                <li key={r.id} className="flex items-start gap-1.5">
                  <o.Icon className={`size-3.5 mt-px shrink-0 ${o.cls}`} aria-hidden="true" />
                  <span><span className="font-semibold">{r.name || `Đơn ${r.id}`}</span>{r.date && ` · ${dayLabel(r.date)}`} — {o.label}{r.reason && `: ${r.reason}`}</span>
                </li>
              ); })}
            </ul>
          </div>
        )}
        {loading && !data && (
          <p className="flex items-center gap-2 p-6 text-sm text-slate-600">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Đang tải đơn tăng ca…
          </p>
        )}
        {data && !rows.length && <p className="p-6 text-sm text-slate-600">Không có đơn nào{filter !== "all" ? " ở mục này" : " chờ duyệt"}.</p>}
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => {
            const s = STATUS[r.verdict.status];
            const v = r.verdict;
            return (
              <li key={r.id} className="px-3 py-2.5 grid gap-2 md:grid-cols-[minmax(0,15rem)_minmax(0,13rem)_minmax(0,1fr)]">
                <div className="min-w-0">
                  {canPick(r) && (
                    <label className="flex items-center gap-2 min-h-11 sm:min-h-8 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input type="checkbox" className="size-4 accent-slate-800" checked={picked.has(r.id)} disabled={sending || (!picked.has(r.id) && chosen.length >= MAX_PICK)}
                        onChange={() => toggle(r.id)} aria-label={`Chọn duyệt ${r.name} ${dayLabel(r.date)}`} />
                      {v.status === "warn" ? "Duyệt dù cần xem" : "Duyệt"}
                    </label>
                  )}
                  <p className="text-sm font-semibold text-slate-900 truncate">{r.name} <span className="text-xs font-normal text-slate-600">{r.code}</span></p>
                  <span className={`mt-1 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold ${s.cls}`}>
                    <s.Icon className="size-3.5" aria-hidden="true" /> {s.label}
                  </span>
                </div>
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-slate-800 tabular-nums">{dayLabel(r.date)} · {r.from}–{r.to}</p>
                  <p className="text-xs text-slate-600">
                    {hrs(v.claimedMins)} giờ · {r.kindLabel || "—"}{r.typeLabel && ` · ${r.typeLabel}`}
                    {v.coveredMins != null && v.coveredMins < v.claimedMins - 15 && <> · <span className="font-semibold text-amber-800">có việc {hrs(v.coveredMins)} giờ</span></>}
                  </p>
                  {r.shiftName && <p className="text-xs text-slate-500 truncate" title={r.shiftName}>{r.shiftName}</p>}
                </div>
                <div className="min-w-0">
                  <ul className="space-y-0.5">
                    {v.checks.map((c, i) => {
                      const ci = CHECK_ICON[c.level];
                      return <li key={i} className="flex items-start gap-1.5 text-xs text-slate-700">
                        <ci.Icon className={`size-3.5 mt-px shrink-0 ${ci.cls}`} aria-label={c.level === "ok" ? "khớp" : c.level === "warn" ? "cần xem" : "không khớp"} />
                        <span>{c.text}</span>
                      </li>;
                    })}
                  </ul>
                  <p className="mt-1 text-xs text-slate-500">
                    {r.reason && <>“{r.reason}” · </>}nộp {r.appliedAt.slice(8, 10)}/{r.appliedAt.slice(5, 7)} {r.appliedAt.slice(11)} · {r.approverId === MISA_APPROVER_ID ? "đang chờ bạn duyệt" : `đang chờ ${r.approver || "—"} duyệt`}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {(chosen.length > 0 || matching.length > 0 || sendError) && (
        <form onSubmit={approve} className="shrink-0 border-t border-slate-200 px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
          {sendError && <p role="alert" className="w-full flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-900">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" /> {sendError}
          </p>}
          {matching.length > 0 && <button type="button" disabled={sending} onClick={() => setPicked(new Set(matching.map((r) => r.id)))}
            className="min-h-11 sm:min-h-9 rounded-lg border border-slate-300 px-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            Chọn {matching.length} đơn khớp
          </button>}
          {chosen.length > 0 && <>
            <p className="text-slate-800">
              <span className="font-semibold tabular-nums">{chosen.length} đơn, {hrs(chosen.reduce((n, r) => n + r.verdict.claimedMins, 0))} giờ</span>
              {warned.length > 0 && <span className="font-semibold text-amber-800"> · {warned.length} đơn cần xem</span>}
            </p>
            <label className="ml-auto flex items-center gap-2 text-slate-700">
              Mã xác thực MISA
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code"
                disabled={sending} placeholder="6 số" className="min-h-11 sm:min-h-9 w-24 rounded-lg border border-slate-400 px-2 text-center text-sm tabular-nums" />
            </label>
            <button type="submit" disabled={sending || code.length !== 6}
              className="flex items-center gap-1.5 min-h-11 sm:min-h-9 rounded-lg bg-slate-800 px-3 font-semibold text-white disabled:opacity-60">
              {sending && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              {sending ? "Đang duyệt trong MISA (khoảng 1 phút)…" : `Duyệt ${chosen.length} đơn`}
            </button>
          </>}
        </form>
      )}
    </div>
  );
}
