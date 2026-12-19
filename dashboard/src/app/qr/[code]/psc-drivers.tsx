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
import { RefreshCw, Users } from "lucide-react";
import type { PersonState, RosterLeave, RosterPerson } from "@/lib/psc-roster";

const DOT: Record<PersonState, string> = {
  on: "bg-green-500", away_covered: "bg-amber-400", away: "bg-red-500", off_shift: "bg-slate-300", resigned: "bg-slate-300",
};
const DOT_TITLE: Record<PersonState, string> = {
  on: "Đang trong ca", away_covered: "Nghỉ, có người thay", away: "Nghỉ, chưa có người thay",
  off_shift: "Ngoài giờ lúc này", resigned: "Đã nghỉ việc",
};

const vnClock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

/** "Nghỉ cả ngày · Thay: Dũng, Cường" — one short line per leave. */
function LeaveLine({ l }: { l: RosterLeave }) {
  const what = l.kind === "Nghỉ việc" ? "Nghỉ việc" : l.kind === "Thay ca" ? `Đi thay ca ${l.window ?? ""}`.trim()
    : l.window ? `Nghỉ ${l.window}` : "Nghỉ cả ngày";
  const subs = l.subs.map((s) => (s.window ? `${s.name} (${s.window})` : s.name)).join(", ");
  return (
    <p className={`text-[12px] ${l.now ? "" : "opacity-60"}`}>
      <span className="text-amber-700">{what}</span>
      {subs ? <span className="text-slate-700"> · Thay: <span className="font-semibold">{subs}</span></span>
        : l.kind !== "Thay ca" && <span className="text-red-700 font-semibold"> · Chưa có người thay</span>}
    </p>
  );
}

function PersonRow({ p, tomorrow }: { p: RosterPerson; tomorrow: boolean }) {
  const dim = p.state === "off_shift" || p.state === "resigned";
  const title = tomorrow && p.state === "on" ? "Làm ngày mai" : DOT_TITLE[p.state];
  return (
    <li className="flex gap-2.5 py-2">
      <span title={title} aria-label={title} className={`mt-1.5 w-2.5 h-2.5 shrink-0 rounded-full ${DOT[p.state]}`} />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline justify-between gap-2">
          <span className={`text-sm font-semibold truncate ${dim ? "text-slate-500" : "text-slate-800"}`}>{p.name}</span>
          <span className="text-[12px] tabular-nums text-slate-500 shrink-0">{p.hours.join(", ")}</span>
        </p>
        {p.leave.map((l, i) => <LeaveLine key={i} l={l} />)}
      </div>
    </li>
  );
}

type Day = "today" | "tomorrow";
type Loaded = { people: RosterPerson[]; at: number };

export function PscDrivers({ pickup }: { pickup: string }) {
  const [day, setDay] = useState<Day>("today");
  const [data, setData] = useState<Partial<Record<Day, Loaded>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (d: Day) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/psc-drivers?code=${encodeURIComponent(pickup)}${d === "tomorrow" ? "&day=tomorrow" : ""}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Không tải được danh sách.");
      setData((x) => ({ ...x, [d]: { people: body.people ?? [], at: Date.now() } }));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không tải được danh sách.");
    } finally {
      setLoading(false);
    }
  }, [pickup]);
  // A day is asked for the first time it is shown, or again after 5 min. Never on a timer.
  const show = (d: Day) => {
    setDay(d);
    const have = data[d];
    if (!loading && (!have || Date.now() - have.at > 5 * 60_000)) void load(d);
  };

  const cur = data[day];
  const people = cur?.people ?? null;
  const away = data.today?.people.filter((p) => p.state === "away").length ?? 0;
  return (
    <div className="bg-white rounded-2xl shadow-sm p-4 mb-5">
      <details className="group" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) show(day); }}>
        <summary className="flex items-center justify-between gap-2 cursor-pointer list-none">
          <h2 className="text-[15px] font-bold text-slate-800 inline-flex items-center gap-2">
            <Users aria-hidden className="w-4 h-4 text-slate-500" />Giao Nhận Mẫu
            {away > 0 && <span className="px-1.5 rounded-full text-[11px] font-bold text-white bg-red-600" title="Hôm nay: nghỉ, chưa có người thay">{away}</span>}
          </h2>
          <span className="text-xs font-semibold text-blue-700 group-open:hidden">Xem</span>
        </summary>
        <div className="flex items-center justify-between gap-2 mt-2">
          <div role="group" aria-label="Ngày" className="inline-flex rounded-lg bg-slate-200/70 p-0.5">
            {(["today", "tomorrow"] as Day[]).map((d) => (
              <button key={d} aria-pressed={day === d} onClick={() => show(d)}
                className={`px-3 py-1.5 rounded-md text-[12px] font-semibold transition-colors ${day === d ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}>
                {d === "today" ? "Hôm nay" : "Ngày mai"}
              </button>
            ))}
          </div>
          <span className="flex items-center gap-2">
            {cur && <span className="text-xs text-slate-500">Lúc {vnClock(cur.at)}</span>}
            <button aria-label="Tải lại" onClick={() => void load(day)} disabled={loading} className="p-2 -m-2 text-slate-500 disabled:opacity-50">
              <RefreshCw aria-hidden className={`w-4 h-4 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} />
            </button>
          </span>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 my-2">{error}</p>}
        {loading && !people && <p className="text-sm text-slate-500 py-2">Đang tải…</p>}
        {people && people.length === 0 && <p className="text-sm text-slate-600 py-2">{day === "today" ? "Hôm nay" : "Ngày mai"} chưa có tài xế nào trong config của chi nhánh.</p>}
        {people && people.length > 0 && (
          <ul className="mt-1 divide-y divide-slate-100">
            {people.map((p) => <PersonRow key={p.key} p={p} tomorrow={day === "tomorrow"} />)}
          </ul>
        )}
      </details>
    </div>
  );
}
