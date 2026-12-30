"use client";

/**
 * Đơn Nghỉ tab → "Đơn nghỉ của bạn": the driver's leave from today on, with
 * "Rút đơn" on anything that has not started. Rules: `lib/leave-retract.ts`.
 * Also shown inside Lịch Chủ Nhật (`on` = that Sunday) when the driver is off that day.
 * Loads when the tab opens and after a new đơn is sent — no polling.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarOff, Clock, Undo2, UserCheck, Lock, Loader2, CheckCircle2, AlertCircle, LogOut } from "lucide-react";
import { leaveCovers, type MyLeave } from "@/lib/leave-retract";
import { driverDisplayName } from "@/lib/display-names";
import { employmentOf } from "@/lib/driver-label";

const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const day = (d: string) =>
  `${WEEKDAY[new Date(d + "T00:00:00Z").getUTCDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;

function when(l: MyLeave): string {
  if (l.kind === "nghi_viec") return `Ngày làm cuối: ${day(l.from)}`;
  if (l.kind === "nua_buoi") return `${day(l.from)} · ${l.hours ?? ""}`;
  return l.to && l.to !== l.from ? `${day(l.from)} → ${day(l.to)}` : day(l.from);
}
const KIND_LABEL: Record<MyLeave["kind"], string> = {
  nguyen_buoi: "Nghỉ nguyên buổi",
  nua_buoi: "Nghỉ nửa buổi",
  nghi_viec: "Nghỉ việc",
};

export function MyLeaveList({ reloadKey, onExpired, on, onRetracted }: {
  reloadKey: number; onExpired: () => void;
  /** Only the leave covering this date. */
  on?: string;
  /** After a retract, with the words to show: the caller may unmount this list. */
  onRetracted?: (text: string) => void;
}) {
  const [all, setLeaves] = useState<MyLeave[] | null>(null);
  const leaves = on && all ? all.filter((l) => leaveCovers(l, on)) : all;
  const [loadError, setLoadError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // The page hands a fresh function each render; keep the load stable so it runs
  // only on open and on `reloadKey`.
  const expired = useRef(onExpired);
  useEffect(() => { expired.current = onExpired; }, [onExpired]);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch("/api/nghi-phep/mine", { cache: "no-store" });
      if (res.status === 401) { expired.current(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setLoadError(data.error ?? "Không tải được đơn nghỉ."); return; }
      setLeaves(data.leaves ?? []);
    } catch {
      setLoadError("Không tải được đơn nghỉ — kiểm tra kết nối.");
    }
  }, []);

  useEffect(() => { void load(); }, [load, reloadKey]);

  async function retract(l: MyLeave) {
    setBusy(l.key);
    setNotice(null);
    try {
      const res = await fetch("/api/nghi-phep/mine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: l.key }),
      });
      if (res.status === 401) { expired.current(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ ok: false, text: data.error ?? "Chưa rút được đơn — thử lại sau." });
      } else {
        const text = [data.summary, "Đội điều phối đã được báo.", data.sunday].filter(Boolean).join(" ");
        setNotice({ ok: true, text });
        onRetracted?.(text);
      }
    } catch (e) {
      setNotice({ ok: false, text: `Lỗi kết nối: ${String(e)}` });
    } finally {
      setBusy(null);
      setConfirming(null);
      void load();
    }
  }

  if (loadError) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
        <AlertCircle size={13} className="shrink-0" /> {loadError}
      </p>
    );
  }
  if (!leaves || (!leaves.length && !notice)) return null;

  const twoAccounts = new Set(leaves.map((l) => l.account)).size > 1;

  return (
    <section className="rounded-xl border border-gray-200 overflow-hidden">
      <h2 className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-gray-800 bg-gray-50 border-b border-gray-200">
        <CalendarOff size={16} className="text-blue-600" /> Đơn nghỉ của bạn
      </h2>

      {notice && (
        <div role="status" className={`flex items-start gap-1.5 px-4 py-2.5 text-sm border-b ${notice.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-700"}`}>
          {notice.ok ? <CheckCircle2 size={15} className="shrink-0 mt-0.5" /> : <AlertCircle size={15} className="shrink-0 mt-0.5" />}
          <span>{notice.text}</span>
        </div>
      )}

      <ul className="divide-y divide-gray-100">
        {leaves.map((l) => {
          const KindIcon = l.kind === "nghi_viec" ? LogOut : l.kind === "nua_buoi" ? Clock : CalendarOff;
          return (
            <li key={l.key} className="px-4 py-3 space-y-2">
              <div className="flex items-start gap-2">
                <KindIcon size={16} className="shrink-0 mt-0.5 text-gray-500" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-gray-900">{when(l)}</p>
                  <p className="text-xs text-gray-500">
                    {KIND_LABEL[l.kind]}
                    {twoAccounts && <> · tài khoản {employmentOf(l.account) === "part-time" ? "PT" : "FT"}</>}
                    {l.misa && <> · từ MISA</>}
                  </p>
                  {l.subs.length > 0 && (
                    <p className="flex items-center gap-1 text-xs text-blue-700 mt-0.5">
                      <UserCheck size={12} className="shrink-0" /> Người thay: {l.subs.map((s) => driverDisplayName(s)).join(", ")}
                    </p>
                  )}
                </div>
                {l.retractable && confirming !== l.key && (
                  <button
                    onClick={() => { setConfirming(l.key); setNotice(null); }}
                    disabled={busy !== null}
                    className="shrink-0 min-h-9 flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                  >
                    <Undo2 size={14} /> Rút đơn
                  </button>
                )}
                {!l.retractable && (
                  <span title={l.blocked ?? undefined} className="shrink-0 text-gray-400 mt-0.5" aria-label="Không rút được">
                    <Lock size={14} />
                  </span>
                )}
              </div>

              {!l.retractable && l.blocked && (
                <p className="text-xs text-gray-500 pl-6">{l.blocked}</p>
              )}

              {confirming === l.key && (
                <div className="ml-6 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 space-y-2">
                  <p className="text-xs text-amber-800">
                    {l.kind === "nghi_viec"
                      ? "Rút đơn nghỉ việc: bạn tiếp tục làm như bình thường."
                      : "Rút đơn: bạn sẽ được giao việc lại như lịch thường."}
                    {l.subs.length > 0 && " Người thay sẽ không thay bạn nữa — điều phối sẽ được báo."}
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => void retract(l)}
                      disabled={busy !== null}
                      className="flex-1 min-h-9 flex items-center justify-center gap-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                    >
                      {busy === l.key ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />}
                      {busy === l.key ? "Đang rút..." : "Rút đơn này"}
                    </button>
                    <button
                      onClick={() => setConfirming(null)}
                      disabled={busy !== null}
                      className="flex-1 min-h-9 rounded-lg border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-white disabled:opacity-50"
                    >
                      Giữ đơn
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {leaves.length === 0 && (
        <p className="px-4 py-3 text-sm text-gray-500">Không còn đơn nghỉ sắp tới.</p>
      )}
    </section>
  );
}
