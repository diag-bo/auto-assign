"use client";

import { cleanWeekHours, weekHoursGroups, WEEKDAYS, WEEKDAY_LABEL, type DayHours, type WeekHours } from "@/lib/location-hours";

// A day in the editor: `on` marks "Mở cửa" picked before any time is typed, and
// `split` a second range added before its times are typed; the server drops both.
// No entry at all = "Chưa rõ" (not given, not the same as closed). `from` = this
// day was filled from that day's hours and still follows it until edited itself.
type DayDraft = DayHours & { on?: boolean; split?: boolean; from?: string };
export type WeekDraft = Partial<Record<string, DayDraft>>;

/** Order-proof fingerprint of a week (jsonb hands keys back re-ordered). */
export function hoursKey(h: WeekHours | undefined): string {
  return WEEKDAYS.map((d) => {
    const x = h?.[d];
    return x ? [x.closed ? 1 : 0, x.open ?? "", x.close ?? "", x.break_from ?? "", x.break_to ?? ""].join(",") : "-";
  }).join("|");
}

// A list rather than <input type="time">: phone pickers ignore `step`, and every
// clinic keeps quarter-hour times anyway. 05:30–22:30: the hours anyone keeps.
const QUARTER_HOURS = Array.from({ length: 69 }, (_, i) => {
  const m = 330 + i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});
const IN_ORDER = ["open", "break_from", "break_to", "close"] as const;
/** The times a field may take: after every time set before it in the day and before
 *  every one set after it, so a close earlier than the open is never offered. The
 *  first and last slot are kept for the open and the close. The field's own value
 *  always stays, even one off the quarter-hour. */
export function timeOptions(day: DayDraft | undefined, field: (typeof IN_ORDER)[number]): string[] {
  const i = IN_ORDER.indexOf(field);
  const set = (fs: readonly (typeof IN_ORDER)[number][]) => fs.map((f) => day?.[f]).filter((t): t is string => !!t).sort();
  const lo = set(IN_ORDER.slice(0, i)).at(-1) ?? (i ? QUARTER_HOURS[0] : "");
  const hi = set(IN_ORDER.slice(i + 1))[0] ?? (i < 3 ? QUARTER_HOURS[QUARTER_HOURS.length - 1] : "24:00");
  const own = day?.[field];
  return [...new Set([...QUARTER_HOURS.filter((t) => t > lo && t < hi), ...(own ? [own] : [])])].sort();
}
const TIME_INPUT = "flex-1 min-w-0 min-h-[40px] appearance-none [text-align-last:center] border rounded-lg px-1 py-1.5 text-base bg-white focus:outline-none focus:ring-2 focus:ring-slate-400";

/** Giờ làm việc, laid out like Google Business Profile: a switch and a time range
 *  per day, and a lunch break is a SECOND range ("07:00–12:00, 13:00–17:00").
 *  Two ranges map straight onto open / break_from / break_to / close. */
export function HoursEditor({ value, onChange }: { value: WeekDraft; onChange: (v: WeekDraft) => void }) {
  // Editing a day makes it its own. A day that leads (was not filled from another)
  // also fills every blank day when it opens, and keeps those followers in step
  // until each is edited by hand — so the first day typed sets the whole week.
  const setDay = (d: string, v: DayDraft | null) => {
    const next = { ...value };
    if (v) next[d] = { ...v, from: undefined }; else delete next[d];
    if (!value[d]?.from) {
      for (const o of WEEKDAYS) {
        if (o === d) continue;
        const cur = value[o];
        if (cur ? cur.from !== d : !(v && !v.closed)) continue;
        if (v) next[o] = { ...v, from: d }; else delete next[o];
      }
    }
    onChange(next);
  };
  const groups = weekHoursGroups(value);
  return (
    <div>
      {/* The whole week at a glance, one run of identical days per line. */}
      {groups.length ? (
        <dl className="text-xs rounded-lg px-2.5 py-2 mb-1 bg-blue-50 text-blue-900 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          {groups.map((g) => (
            <div key={g.days} className="contents">
              <dt className="font-semibold">{g.days}</dt>
              <dd>{g.text}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-xs rounded-lg px-2.5 py-2 mb-1 bg-slate-50 text-slate-400">Chưa nhập giờ làm việc</p>
      )}
      <div className="divide-y divide-slate-100">
        {WEEKDAYS.map((d) => {
          const x = value[d];
          const open = !!x && !x.closed;
          const split = open && (!!x.split || !!x.break_from || !!x.break_to);
          const dayCheck = x ? cleanWeekHours({ [d]: x }) : null;
          const dayError = dayCheck && "error" in dayCheck ? dayCheck.error.replace(/^\S+: (.)/, (_, c: string) => c.toUpperCase()) : null;
          const time = (f: "open" | "close" | "break_from" | "break_to", label: string) => (
            <select
              aria-label={`${WEEKDAY_LABEL[d]} ${label}`}
              value={x?.[f] ?? ""}
              onChange={(e) => setDay(d, { ...x, on: true, [f]: e.target.value })}
              className={`${TIME_INPUT} ${dayError ? "border-red-300" : ""} ${x?.from ? "text-slate-400" : "text-slate-800"}`}
            >
              <option value="">--:--</option>
              {timeOptions(x, f).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          );
          return (
            <div key={d} className="py-2">
              <div className="flex items-start gap-2">
                <span className="w-7 pt-2.5 text-sm font-semibold text-slate-700">{WEEKDAY_LABEL[d]}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={open}
                  aria-label={`${WEEKDAY_LABEL[d]} mở cửa`}
                  onClick={() => setDay(d, open ? { closed: true } : { on: true })}
                  className={`mt-2 relative h-6 w-10 shrink-0 rounded-full transition-colors ${open ? "bg-blue-600" : "bg-slate-300"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${open ? "translate-x-4" : ""}`} />
                </button>
                <div className="flex-1 min-w-0">
                  {open ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        {time("open", "giờ mở cửa")}<span className="text-slate-400">–</span>{time(split ? "break_from" : "close", split ? "nghỉ trưa từ" : "giờ đóng cửa")}
                        <span className="w-6 shrink-0" />
                      </div>
                      {split ? (
                        <div className="flex items-center gap-1.5">
                          {time("break_to", "mở lại lúc")}<span className="text-slate-400">–</span>{time("close", "giờ đóng cửa")}
                          <button
                            type="button"
                            aria-label={`${WEEKDAY_LABEL[d]} bỏ giờ nghỉ`}
                            onClick={() => { const { break_from: _f, break_to: _t, split: _s, ...rest } = x!; void _f; void _t; void _s; setDay(d, rest); }}
                            className="w-6 shrink-0 min-h-[40px] text-lg leading-none text-slate-400 hover:text-red-600"
                          >×</button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setDay(d, { ...x, split: true })} className="text-xs font-medium text-blue-600 hover:underline py-1">
                          + Thêm giờ nghỉ trưa
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-2.5">
                      <span className={`text-sm ${x ? "text-slate-700" : "text-slate-400"}`}>{x ? "Đóng cửa" : "Chưa rõ"}</span>
                      <button type="button" onClick={() => setDay(d, x ? null : { closed: true })} className="text-xs text-slate-400 hover:text-slate-600 hover:underline">
                        {x ? "Đặt lại Chưa rõ" : "Đánh dấu đóng cửa"}
                      </button>
                    </div>
                  )}
                  {dayError && <p role="alert" className="text-xs text-red-600 mt-1">{dayError}</p>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
