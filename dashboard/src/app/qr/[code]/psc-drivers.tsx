"use client";

/**
 * "Giao Nhận Mẫu hôm nay": the drivers today's config gives this PSC (its own run, and
 * the clients whose samples come here), who is off and who covers them — one line per
 * person, a DC (FT) + PT pair merged (lib/psc-roster.ts, user 2026-12-19).
 *
 * Folded by default and asked for only when the branch opens it (and on ⟳): no request
 * with the page, no timer.
 */
import { useCallback, useState } from "react";
import {
  CalendarOff, Clock, Building2, RefreshCw, Repeat, Truck, UserCheck, UserX, Users, Moon, TriangleAlert,
} from "lucide-react";
import type { PersonState, RosterAccount, RosterLeave, RosterPerson } from "@/lib/psc-roster";

const STATE: Record<PersonState, { icon: typeof Users; cls: string; label: string }> = {
  on: { icon: UserCheck, cls: "text-green-700 bg-green-50", label: "Đang trong ca" },
  away_covered: { icon: Repeat, cls: "text-blue-700 bg-blue-50", label: "Nghỉ, có người thay" },
  away: { icon: TriangleAlert, cls: "text-red-700 bg-red-50", label: "Nghỉ, chưa có người thay" },
  off_shift: { icon: Moon, cls: "text-slate-500 bg-slate-100", label: "Ngoài giờ lúc này" },
  resigned: { icon: UserX, cls: "text-slate-500 bg-slate-100", label: "Đã nghỉ việc" },
};

const vnClock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

function leaveText(l: RosterLeave): string {
  if (l.kind === "Nghỉ việc") return "Nghỉ việc";
  if (l.kind === "Thay ca") return `Đi thay ca ${l.window ?? "cả ngày"}`;
  return l.window ? `Nghỉ ${l.window}` : "Nghỉ cả ngày";
}

function AccountLine({ a, chip }: { a: RosterAccount; chip: boolean }) {
  return (
    <div className="mt-1.5">
      <p className="flex flex-wrap items-center gap-1.5 text-[12px] text-slate-700">
        {chip && a.employment && (
          <span className={`px-1.5 rounded text-[10px] font-bold ${a.employment === "FT" ? "bg-slate-800 text-white" : "bg-amber-100 text-amber-800"}`}>{a.employment}</span>
        )}
        <Clock aria-hidden className="w-3.5 h-3.5 text-slate-500" />
        {a.segments.map((s) => (
          <span key={s.text} title={s.fixed ? "Tài xế cố định" : "Một trong nhóm tài xế (smart)"}
            className={`px-1.5 py-0.5 rounded-md tabular-nums ${s.fixed ? "bg-slate-100 font-semibold" : "border border-dashed border-slate-300 text-slate-500"}`}>
            {s.text}
          </span>
        ))}
        {a.runs && <span title="Chạy tuyến PSC (lấy mẫu tại chi nhánh)"><Truck aria-label="Chạy tuyến PSC" className="w-3.5 h-3.5 text-blue-700" /></span>}
        {a.clients > 0 && (
          <span title={`Lấy mẫu ở ${a.clients} khách hàng giao về chi nhánh`} className="inline-flex items-center gap-0.5 text-slate-500">
            <Building2 aria-hidden className="w-3.5 h-3.5" />{a.clients}
          </span>
        )}
      </p>
      {a.leave.map((l, i) => (
        <div key={i} className={`mt-1 text-[12px] ${l.now ? "" : "opacity-70"}`}>
          <p className={`flex items-center gap-1.5 font-semibold ${l.kind === "Nghỉ việc" ? "text-slate-600" : "text-amber-700"}`}>
            <CalendarOff aria-hidden className="w-3.5 h-3.5" />{leaveText(l)}
          </p>
          {l.subs.length > 0 ? l.subs.map((s, k) => (
            <p key={k} className="flex items-center gap-1.5 pl-5 text-blue-800">
              <Repeat aria-hidden className="w-3.5 h-3.5" />Thay: <span className="font-semibold">{s.name}</span>
              {s.window && <span className="tabular-nums text-slate-500">{s.window}</span>}
            </p>
          )) : l.kind !== "Thay ca" && (
            <p className="flex items-center gap-1.5 pl-5 text-red-700"><TriangleAlert aria-hidden className="w-3.5 h-3.5" />Chưa có người thay</p>
          )}
        </div>
      ))}
    </div>
  );
}

function PersonRow({ p }: { p: RosterPerson }) {
  const st = STATE[p.state];
  const Icon = st.icon;
  const pair = p.accounts.length > 1;
  return (
    <li className="flex gap-3 py-2.5">
      <span title={st.label} className={`grid place-items-center w-8 h-8 shrink-0 rounded-full ${st.cls}`}>
        <Icon aria-label={st.label} className="w-4 h-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-slate-800">
          {p.name}
          {pair && <span className="ml-1.5 text-[11px] font-semibold text-slate-500" title="Một người, hai tài khoản (FT + PT)">FT + PT</span>}
        </p>
        {p.accounts.map((a) => <AccountLine key={a.driver_id} a={a} chip={pair} />)}
      </div>
    </li>
  );
}

export function PscDrivers({ pickup }: { pickup: string }) {
  const [people, setPeople] = useState<RosterPerson[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/psc-drivers?code=${encodeURIComponent(pickup)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Không tải được danh sách.");
      setPeople(data.people ?? []);
      setAt(Date.now());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không tải được danh sách.");
    } finally {
      setLoading(false);
    }
  }, [pickup]);

  const away = people?.filter((p) => p.state === "away").length ?? 0;
  return (
    <div className="bg-white rounded-2xl shadow-sm p-4 mb-5">
      <details className="group" onToggle={(e) => {
        // First open, or an open after 5 min: one request. Never on a timer.
        if ((e.target as HTMLDetailsElement).open && !loading && (!people || Date.now() - at > 5 * 60_000)) void load();
      }}>
        <summary className="flex items-center justify-between gap-2 cursor-pointer list-none">
          <h2 className="text-[15px] font-bold text-slate-800 inline-flex items-center gap-2">
            <Users aria-hidden className="w-4 h-4 text-slate-500" />Giao Nhận Mẫu hôm nay
            {away > 0 && <span className="px-1.5 rounded-full text-[11px] font-bold text-white bg-red-600" title="Nghỉ, chưa có người thay">{away}</span>}
          </h2>
          <span className="text-xs font-semibold text-blue-700 group-open:hidden">Xem</span>
        </summary>
        <div className="flex items-center justify-between gap-2 mt-1">
          <p className="text-xs text-slate-500">{at ? `Theo config và lịch nghỉ · lúc ${vnClock(at)}` : "Theo config và lịch nghỉ"}</p>
          <button aria-label="Tải lại" onClick={() => void load()} disabled={loading} className="p-2 -m-2 text-slate-500 disabled:opacity-50">
            <RefreshCw aria-hidden className={`w-4 h-4 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} />
          </button>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 my-2">{error}</p>}
        {loading && !people && <p className="text-sm text-slate-500 py-2">Đang tải…</p>}
        {people && people.length === 0 && <p className="text-sm text-slate-600 py-2">Hôm nay chưa có tài xế nào trong config của chi nhánh.</p>}
        {people && people.length > 0 && (
          <>
            <ul className="divide-y divide-slate-100">
              {people.map((p) => <PersonRow key={p.key} p={p} />)}
            </ul>
            {/* What each mark means, once, under the list. */}
            <ul className="mt-2 pt-2 border-t border-slate-100 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-500">
              {(["on", "away_covered", "away", "off_shift"] as PersonState[]).map((s) => {
                const I = STATE[s].icon;
                return <li key={s} className="flex items-center gap-1"><I aria-hidden className="w-3 h-3" />{STATE[s].label}</li>;
              })}
              <li className="flex items-center gap-1"><Truck aria-hidden className="w-3 h-3" />Chạy tuyến PSC</li>
              <li className="flex items-center gap-1"><Building2 aria-hidden className="w-3 h-3" />Số khách giao về PSC</li>
              <li className="flex items-center gap-1"><span className="inline-block w-3 h-2 rounded-sm bg-slate-200" />Cố định</li>
              <li className="flex items-center gap-1"><span className="inline-block w-3 h-2 rounded-sm border border-dashed border-slate-400" />Nhóm (smart)</li>
            </ul>
          </>
        )}
      </details>
    </div>
  );
}
