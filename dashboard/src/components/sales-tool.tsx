"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DeliveryBooking } from "@/app/qr/[code]/delivery-booking";
import { LAB_CUSTOMER_ID } from "@/lib/job-filters";
import { PSC_ROUTES } from "@/lib/psc-routes-data";
import { codeLabel } from "@/lib/place-label";
import { cleanWeekHours, weekHoursGroups, WEEKDAYS, WEEKDAY_LABEL, type DayHours, type WeekHours } from "@/lib/location-hours";

type Prediction = {
  place_id: string;
  description: string;
  structured_formatting?: { main_text?: string; secondary_text?: string };
  types?: string[];
  terms?: { offset?: number; value: string }[];
  compound?: { district?: string; commune?: string; province?: string };
};

type ClientResult = { code: string; client_legal_name: string };
export type SalesUser = { email: string; name: string };

// The KQ/VT tab's PSC list, D001 first (every client may take from it). "BRA - D003" → "D003".
const KQVT_PSCS = [...new Map(PSC_ROUTES.map((r) => [r.pickup, r.psc_pickup.replace(/^BRA\s*-\s*/i, "")])).entries()]
  .map(([id, name]) => ({ id, name }))
  .sort((a, b) => (a.id === LAB_CUSTOMER_ID ? -1 : b.id === LAB_CUSTOMER_ID ? 1 : a.name.localeCompare(b.name)));

/** The KQ/VT PSC picker: name with its address small and grey beneath, which a native
 *  <select> cannot draw. A button opens a searchable list; picking closes it. */
function PscPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [addresses, setAddresses] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    fetch("/api/psc-delivery?pscs=1").then((r) => r.json()).then((d) => setAddresses(d.addresses ?? {})).catch(() => {});
  }, []);
  const picked = KQVT_PSCS.find((p) => p.id === value);
  const shown = KQVT_PSCS.filter((p) => tripMatches({ from_name: p.name, code: addresses[p.id] ?? "" }, q));
  const line = (p: { id: string; name: string }) => (<>
    <span className="block text-sm font-semibold text-slate-800">{p.name}</span>
    {addresses[p.id] && <span className="block text-xs text-slate-400 truncate">{addresses[p.id]}</span>}
  </>);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="w-full flex items-center gap-2 border rounded-xl px-3 py-2.5 bg-white text-left focus:outline-none focus:ring-2 focus:ring-slate-400">
        <span className="min-w-0 flex-1">{picked && line(picked)}</span>
        <span aria-hidden className="text-slate-400">▾</span>
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full bg-white border rounded-xl shadow-lg">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm PSC hoặc địa chỉ"
            aria-label="Tìm PSC" className="w-full border-b rounded-t-xl px-3 py-2.5 text-sm focus:outline-none" />
          <ul role="listbox" className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {shown.map((p) => (
              <li key={p.id} role="option" aria-selected={p.id === value}>
                <button type="button" onClick={() => { onChange(p.id); setOpen(false); setQ(""); }}
                  className={`w-full text-left px-3 py-2 hover:bg-slate-50 ${p.id === value ? "bg-blue-50" : ""}`}>
                  {line(p)}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">Không có PSC nào khớp.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Huỷ list filter: every word of the query somewhere in the client name or trip code,
 *  accents and case ignored. */
function tripMatches(t: { from_name: string | null; code: string }, q: string): boolean {
  const hay = stripDiacritics(`${t.from_name ?? ""} ${t.code}`).toLowerCase();
  return stripDiacritics(q).toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const CLIENT_OVERRIDES: Record<string, string> = {
  "21362": "PS315",
  "21361": "TM315",
  "46651876": "ND315",
};

const QUAN_CU_OPTIONS: { label: string; code: string }[] = [
  { label: "Quận 1",     code: "D1"     },
  { label: "Quận 3",     code: "D3"     },
  { label: "Quận 10",    code: "D10"    },
  { label: "Quận 11",    code: "D11"    },
  { label: "Phú Nhuận",  code: "PNhuan" },
  { label: "Bình Thạnh", code: "BThanh" },
  { label: "Tân Bình",   code: "TBinh"  },
  { label: "Gò Vấp",     code: "GVap"   },
  { label: "Quận 4",     code: "D4"     },
  { label: "Quận 5",     code: "D5"     },
  { label: "Quận 6",     code: "D6"     },
  { label: "Quận 7",     code: "D7"     },
  { label: "Quận 8",     code: "D8"     },
  { label: "Quận 12",    code: "D12"    },
  { label: "Tân Phú",    code: "TPhu"   },
  { label: "Bình Tân",   code: "BTan"   },
  { label: "Thủ Đức",    code: "TDuc"   },
  { label: "Quận 2",     code: "D2"     },
  { label: "Quận 9",     code: "D9"     },
  { label: "Bình Chánh", code: "BChanh" },
  { label: "Nhà Bè",     code: "NBe"    },
  { label: "Hóc Môn",    code: "HMon"   },
  { label: "Củ Chi",     code: "CChi"   },
  { label: "Cần Thạnh",  code: "CThanh" },
  { label: "Cần Giờ",    code: "CGio"   },
  { label: "Dĩ An",      code: "DAn"    },
  { label: "Thuận An",   code: "ThAn"   },
  { label: "Thủ Dầu 1",  code: "TD1"    },
  { label: "Tân Uyên",   code: "TUyen"  },
  { label: "Bến Cát",    code: "BCat"   },
  { label: "Biên Hòa",   code: "BHoa"   },
  { label: "Nhơn Trạch", code: "NTrach" },
  { label: "Long Thành", code: "LThanh" },
  { label: "Vĩnh Cửu",   code: "VCuu"   },
  { label: "Tam Phước",  code: "TPhuoc" },
  { label: "Mỹ Tho",     code: "MTho"   },
  { label: "Tân An",     code: "TAn"    },
  { label: "Thủ Thừa",   code: "TThua"  },
  { label: "Bến Lức",    code: "BLuc"   },
  { label: "Trảng Bàng", code: "TBang"  },
  { label: "Vũng Tàu",   code: "VTau"   },
];

// Goong district names that don't match a Quận Cũ label verbatim (normalized → code).
const DISTRICT_ALIASES: Record<string, string> = {
  "thu dau mot": "TD1", // label is "Thủ Dầu 1"
};

function stripDiacritics(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function titleCase(word: string): string {
  if (!word) return "";
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
}

// A real Phòng Khám/Bác Sĩ name must contain at least one letter. A bare client
// code (all digits) or any "full number" name is not usable for sample handover.
function hasLetters(s: string): boolean {
  return /\p{L}/u.test(s);
}

// Map a Goong compound.district name ("Quận 10", "Thành phố Thủ Đức",
// "Huyện Củ Chi") to a Quận Cũ option. Returns null if it isn't in the list.
function optionFromDistrict(district?: string): { label: string; code: string } | null {
  if (!district) return null;
  const norm = (s: string) => stripDiacritics(s).trim().toLowerCase().replace(/\s+/g, " ");
  const d = norm(district);
  const stripped = d.replace(/^(quan|huyen|thanh pho|thi xa|thi tran|tp\.?)\s+/, "");
  const aliasCode = DISTRICT_ALIASES[d] ?? DISTRICT_ALIASES[stripped];
  return (
    (aliasCode ? QUAN_CU_OPTIONS.find((o) => o.code === aliasCode) : null) ??
    QUAN_CU_OPTIONS.find((o) => norm(o.label) === d) ??
    QUAN_CU_OPTIONS.find((o) => norm(o.label) === stripped) ??
    null
  );
}

// "Điện Biên Phủ" → "DBPhu"
function abbrStreet(raw: string): string {
  const cleaned = stripDiacritics(raw).trim();
  if (!cleaned) return "";
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) return titleCase(words[0]);
  const initials = words.slice(0, -1).map((w) => w[0].toUpperCase()).join("");
  return initials + titleCase(words[words.length - 1]);
}

// How many consonants an abbreviation opens with before its first vowel — a stand-in
// for "unreadable". Short initial runs (e.g. "SVHanh", "CThang") read fine; a run of 5+
// (e.g. "NTMKhai" from "Nguyễn Thị Minh Khai") is initials-mashed-into-a-word gibberish.
function consonantsBeforeFirstVowel(s: string): number {
  let count = 0;
  for (const ch of s) {
    if (!/[a-z]/i.test(ch)) continue;
    if (/[aeiou]/i.test(ch)) break;
    count++;
  }
  return count;
}

// Strip a leading house number + "Đường/Phố/Số" prefixes to leave a bare street.
// "341 Sư Vạn Hạnh" → "Sư Vạn Hạnh"; "414-416 Cao Thắng" → "Cao Thắng";
// "Đường số 6" → "6"; numbered streets ("3/2", "6") survive.
function cleanStreet(raw: string): string {
  let out = raw.trim();
  // Drop a leading house-number token (starts with a digit) when street words remain.
  const tokens = out.split(/\s+/);
  if (tokens.length > 1 && /^\d/.test(tokens[0])) {
    const rest = tokens.slice(1).join(" ").trim();
    if (/\p{L}/u.test(rest)) out = rest;
  }
  // Drop leading "Đường"/"Đ."/"Phố"/"Số" prefixes (e.g. "Đường số 6" → "6", "Đ. 3 Tháng 2" → "3 Tháng 2").
  let prev: string;
  do {
    prev = out;
    out = out.replace(/^(đường|đ\.?|phố|duong|pho|số|so)\s+/iu, "").trim();
  } while (out !== prev);
  return out;
}

// Derive a bare street name from a Goong prediction.
// The "<house number> <street>" line is the term that begins with a house number —
// admin terms (Phường/Quận/Thành phố) and POI/building names never start with a digit.
// Streets with no house number (types: street) fall back to main_text.
const ADMIN_TERM_PREFIX = /^(phường|xã|thị trấn|quận|huyện|thị xã|thành phố|tỉnh)\b/iu;

function streetFromPrediction(p: Prediction): string {
  const terms = (p.terms ?? []).map((t) => t.value.trim()).filter(Boolean);
  let candidate = terms.find((v) => /^\d\S*\s+\S/u.test(v)) ?? "";
  if (!candidate && terms.length > 1 && !ADMIN_TERM_PREFIX.test(terms[1])) {
    // A POI/business prediction ("Phòng giao dịch 241 Lê Hồng Phong FUTA Express") leads
    // with the business name — which may itself embed a house number — so main_text would
    // just repeat that whole name. The bare street is the term right after it instead.
    candidate = terms[1];
  }
  if (!candidate) {
    candidate = (p.structured_formatting?.main_text ?? p.description.split(",")[0] ?? "").trim();
  }
  return cleanStreet(candidate);
}

// --- District auto-detection (point-in-polygon) ---
type DistrictFeature = { properties: { code: string }; geometry: { type: string; coordinates: unknown } };
let districtsCache: DistrictFeature[] | null = null;

function raycast(pt: [number, number], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

function ptInGeom(lon: number, lat: number, geom: { type: string; coordinates: unknown }): boolean {
  const pt: [number, number] = [lon, lat];
  if (geom.type === "Polygon") return raycast(pt, (geom.coordinates as number[][][])[0]);
  if (geom.type === "MultiPolygon")
    return (geom.coordinates as number[][][][]).some(poly => raycast(pt, poly[0]));
  return false;
}

async function detectDistrict(lon: number, lat: number): Promise<string | null> {
  if (!districtsCache) {
    try {
      const res = await fetch("/geo/districts.geojson");
      if (!res.ok) return null;
      districtsCache = (await res.json()).features;
    } catch { return null; }
  }
  return districtsCache!.find(f => ptInGeom(lon, lat, f.geometry as { type: string; coordinates: unknown }))?.properties.code ?? null;
}

function Icon({ paths, className }: { paths: string[]; className?: string }) {
  return (
    <svg
      className={`w-4 h-4 ${className ?? ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      viewBox="0 0 24 24"
    >
      {paths.map((d, i) => (
        <path key={i} strokeLinecap="round" strokeLinejoin="round" d={d} />
      ))}
    </svg>
  );
}

function Req() {
  return <span className="text-red-500 ml-0.5 text-[10px] font-normal align-super leading-none" aria-hidden>*</span>;
}

// Shown under a mandatory field once "Tạo" was pressed with it still empty.
const MISSING_MSG: Record<string, string> = {
  address: "Bắt buộc — gõ địa chỉ rồi bấm chọn một dòng trong danh sách gợi ý để lấy toạ độ.",
  quan: "Bắt buộc — chọn Quận Cũ từ danh sách.",
  street: "Bắt buộc — bấm để nhập Tên Đường.",
  phone: "Bắt buộc — nhập số điện thoại liên hệ.",
};

function FieldIcon({ paths }: { paths: string[] }) {
  return (
    <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
      <Icon paths={paths} />
    </span>
  );
}

const ICON_SEARCH = ["M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"];
const ICON_PIN = [
  "M15 10.5a3 3 0 11-6 0 3 3 0 016 0z",
  "M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z",
];
const ICON_PHONE = [
  "M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z",
];

const REJECT_REASONS = [
  "Khách hàng chưa có mẫu",
  "Khách hàng không còn nhu cầu gửi mẫu",
  "Đã book grab",
  "Book dư",
];

// Client lookup against Labcenter, shared by the "Khách hàng mới" and
// "Cập nhật SĐT" tabs. The parent owns what a pick means; this only handles
// the search box, the dropdown and the clear button. Remount it (via `key`)
// to reset the query after a successful submit. On /sales `endpoint` is the
// signed-in rep's own clients; the admin dashboard searches them all.
function ClientSearch({
  display,
  selected,
  onSelect,
  onClear,
  onBlurUnselected,
  endpoint,
}: {
  display: string;
  selected: boolean;
  onSelect: (r: ClientResult) => void;
  onClear: () => void;
  onBlurUnselected?: () => void;
  endpoint: string;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ClientResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (selected) return;
    const q = query.trim();
    if (q.length < 2) { setResults([]); return; }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`${endpoint}?q=${encodeURIComponent(q)}`, { signal: ac.signal });
        const data = await res.json();
        if (res.ok) setResults(data.results ?? []);
      } catch {
        // aborted or network — ignore
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => { clearTimeout(t); ac.abort(); };
  }, [query, selected]);

  const clear = () => {
    setQuery("");
    setResults([]);
    onClear();
  };

  return (
    <div className="relative">
      <div className="relative">
        <FieldIcon paths={ICON_SEARCH} />
        <input
          value={selected ? display : query}
          onChange={(e) => { setQuery(e.target.value); setShowResults(true); }}
          onFocus={() => { if (!selected) setShowResults(true); }}
          onBlur={() => {
            setTimeout(() => setShowResults(false), 150);
            if (!selected && query.trim()) onBlurUnselected?.();
          }}
          readOnly={selected}
          placeholder="Search..."
          className={`w-full border rounded-xl pl-9 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400 ${selected ? "pr-8 cursor-default" : "pr-3"}`}
        />
        {selected && (
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); clear(); }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            aria-label="Xoá"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
      {showResults && !selected && (loading || results.length > 0) && (
        <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
          {loading && results.length === 0 && (
            <li className="px-3 py-2 text-sm text-slate-400">Đang tìm...</li>
          )}
          {results.map((r) => (
            <li
              key={r.code}
              onMouseDown={(e) => { e.preventDefault(); onSelect(r); setShowResults(false); }}
              className="px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer border-b last:border-b-0 border-slate-100"
            >
              <span className="font-mono text-xs text-slate-500 mr-2">{r.code}</span>
              <span className="font-medium text-slate-800">{r.client_legal_name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type SalesLocation = { id: number; name: string; phone: string; address: string; hours?: WeekHours };

// A day in the editor: `on` marks "Mở cửa" picked before any time is typed, and
// `split` a second range added before its times are typed; the server drops both.
// No entry at all = "Chưa rõ" (not given, not the same as closed). `from` = this
// day was filled from that day's hours and still follows it until edited itself.
type DayDraft = DayHours & { on?: boolean; split?: boolean; from?: string };
type WeekDraft = Partial<Record<string, DayDraft>>;

/** Order-proof fingerprint of a week (jsonb hands keys back re-ordered). */
function hoursKey(h: WeekHours | undefined): string {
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
const TIME_INPUT = "flex-1 min-w-0 min-h-[40px] appearance-none [text-align-last:center] border rounded-lg px-1 py-1.5 text-base bg-white focus:outline-none focus:ring-2 focus:ring-slate-400";

/** Giờ làm việc, laid out like Google Business Profile: a switch and a time range
 *  per day, and a lunch break is a SECOND range ("07:00–12:00, 13:00–17:00").
 *  Two ranges map straight onto open / break_from / break_to / close. */
function HoursEditor({ value, onChange }: { value: WeekDraft; onChange: (v: WeekDraft) => void }) {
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
              {/* A saved time off the quarter-hour still shows as itself. */}
              {x?.[f] && !QUARTER_HOURS.includes(x[f]!) && <option value={x[f]}>{x[f]}</option>}
              {QUARTER_HOURS.map((t) => <option key={t} value={t}>{t}</option>)}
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

// `user` = the /sales page (all three tabs, rep-scoped search). Without it this is
// the admin dashboard's "Tạo Mới KH": the new-customer form alone, every client.
export function SalesTool({ user, onLogout }: { user?: SalesUser; onLogout?: () => void }) {
  const clientEndpoint = user ? "/api/sales/clients" : "/api/labcenter/client";
  const [tab, setTab] = useState<"customer" | "edit" | "kqvt" | "reject">("customer");
  // KQ/VT tab: the PSC the items are at now. D001 first — every client may take from it.
  const [kqvtPsc, setKqvtPsc] = useState(LAB_CUSTOMER_ID);

  // Reject job state
  const [rejectReason, setRejectReason] = useState(REJECT_REASONS[0]);
  const [rejectLoading, setRejectLoading] = useState(false);
  const [rejectRetrying, setRejectRetrying] = useState(false);
  const [rejectResult, setRejectResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // "unknown" = the reply never arrived or wasn't JSON. It is NOT a failure: when
  // the request outlives the edge runtime's limit, Vercel returns an HTML error
  // page while the rejection has already landed on Cartrack (Safari renders that
  // as a raw "SyntaxError: The string did not match the expected pattern.").
  // So never call res.json() blind, and never render the exception.
  type RejectOutcome =
    | { kind: "ok"; reference?: string; who?: string | null }
    | { kind: "already_cancelled" }
    | { kind: "failed"; msg: string }
    | { kind: "unknown" };

  const attemptReject = async (ref: string): Promise<RejectOutcome> => {
    let res: Response;
    try {
      res = await fetch("/api/sales/reject-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference_number: ref, reject_reason: rejectReason }),
      });
    } catch {
      return { kind: "unknown" }; // dropped connection — same ambiguity as a timeout
    }
    let data: {
      error?: string;
      code?: string;
      reference_number?: string;
      pickup_customer_name?: string | null;
    };
    try {
      data = JSON.parse(await res.text());
    } catch {
      return { kind: "unknown" };
    }
    if (res.ok) return { kind: "ok", reference: data.reference_number, who: data.pickup_customer_name };
    // Keyed on `code`, never on the message text — a 409 is also how the route
    // refuses a job the driver has already started, which must stay a failure.
    if (data.code === "already_cancelled") return { kind: "already_cancelled" };
    return { kind: "failed", msg: data.error ?? "Huỷ thất bại" };
  };

  // The rep's own cancellable trips, read when the Huỷ tab opens (signed-in only).
  type Trip = { code: string; status: string; from_name: string | null; to_name: string | null; created_at: string | null };
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [tripsError, setTripsError] = useState("");
  const [tripQuery, setTripQuery] = useState("");
  const [confirmRef, setConfirmRef] = useState<string | null>(null);
  const [cancellingRef, setCancellingRef] = useState<string | null>(null);
  const loadTrips = async () => {
    setTrips(null); setTripsError("");
    try {
      const res = await fetch("/api/sales/trips");
      const data = await res.json().catch(() => ({}));
      if (res.ok) setTrips(data.trips ?? []);
      else { setTrips([]); setTripsError(data.error ?? "Không tải được danh sách chuyến"); }
    } catch {
      setTrips([]); setTripsError("Không kết nối được máy chủ");
    }
  };
  useEffect(() => {
    if (user && tab === "reject") loadTrips();
  }, [user, tab]);

  const rejectJob = async (ref: string) => {
    setCancellingRef(ref);
    setRejectLoading(true);
    setRejectRetrying(false);
    setRejectResult(null);
    try {
      let out = await attemptReject(ref);

      // Retry on an unknown outcome rather than dumping the ambiguity on a sales
      // user who has no trip-status view to go and check. Safe by construction:
      // the route refuses a job that is already status 3/7, so a retry can never
      // cancel twice. The pause lets a first attempt that is still running finish,
      // so the two don't race on the same job.
      if (out.kind === "unknown") {
        setRejectRetrying(true);
        await new Promise((r) => setTimeout(r, 3000));
        out = await attemptReject(ref);
        // Only meaningful AFTER our own attempt came back unknown: the trip being
        // already cancelled means that attempt did land. On a first try the same
        // response means somebody else cancelled it, which is worth saying out loud.
        if (out.kind === "already_cancelled") out = { kind: "ok" };
      }

      if (out.kind === "ok") {
        const who = out.who ? `, ${out.who}` : "";
        setRejectResult({ ok: true, msg: `Đã huỷ thành công ${out.reference ?? ref}${who}` });
        setTrips((t) => t?.filter((x) => x.code !== ref) ?? t);
      } else if (out.kind === "already_cancelled") {
        setRejectResult({ ok: false, msg: "Job đã bị huỷ/từ chối trước đó" });
      } else if (out.kind === "failed") {
        setRejectResult({ ok: false, msg: out.msg });
      } else {
        // Twice with no answer. Stop and escalate — a third try cannot tell them
        // anything the second didn't, and dispatch is the only party who can see
        // whether the trip actually died.
        setRejectResult({
          ok: false,
          msg: "Chưa hoàn thành hủy chuyến, vui lòng liên hệ điều phối!",
        });
      }
    } finally {
      setRejectLoading(false);
      setRejectRetrying(false);
      setCancellingRef(null);
    }
  };

  // ── Cập nhật SĐT & Địa Chỉ tab ────────────────────────────────────────────
  // One flow: search a client, pick a location, then edit phone and/or address.
  // Submit writes whichever changed via the two existing endpoints.
  const [edClientSearch, setEdClientSearch] = useState("");
  const [edClientSelected, setEdClientSelected] = useState(false);
  const [edLocations, setEdLocations] = useState<SalesLocation[]>([]);
  const [edLocationsLoading, setEdLocationsLoading] = useState(false);
  const [edLocationId, setEdLocationId] = useState<number | null>(null);
  const [edLocFilter, setEdLocFilter] = useState(""); // type-to-search over the list
  const [edNewPhone, setEdNewPhone] = useState("");
  const [edClientCode, setEdClientCode] = useState("");
  const [edHours, setEdHours] = useState<WeekDraft>({});
  // The new address, picked from Goong. Coords only come from a real pick, so a
  // typed-but-unpicked string can't submit (no coordinates to send).
  const [edAddress, setEdAddress] = useState("");
  const [edLat, setEdLat] = useState<number | null>(null);
  const [edLon, setEdLon] = useState<number | null>(null);
  const [edPredictions, setEdPredictions] = useState<Prediction[]>([]);
  const [edShowPredictions, setEdShowPredictions] = useState(false);
  const [edPredLoading, setEdPredLoading] = useState(false);
  const edSkipFetch = useRef(false);
  const [edLoading, setEdLoading] = useState(false);
  const [edResult, setEdResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const edSelectedLocation = edLocations.find((l) => l.id === edLocationId) ?? null;
  const edPhoneValid = edNewPhone.length >= 9 && edNewPhone.length <= 11;
  const edPhoneChanged =
    edPhoneValid && !!edSelectedLocation && edSelectedLocation.phone.replace(/\D/g, "") !== edNewPhone;
  const edHasNewCoords = edLat != null && edLon != null;
  const edHoursClean = cleanWeekHours(edHours);
  const edHoursError = "error" in edHoursClean ? edHoursClean.error : null;
  const edHoursChanged =
    !!edSelectedLocation && "hours" in edHoursClean && hoursKey(edHoursClean.hours) !== hoursKey(edSelectedLocation.hours);
  const edCanSubmit = !!edSelectedLocation && !edHoursError && (edPhoneChanged || edHasNewCoords || edHoursChanged);

  // Filter the location list by name / address / phone (diacritic-insensitive).
  const edFilteredLocations = edLocFilter.trim()
    ? edLocations.filter((l) => {
        const q = stripDiacritics(edLocFilter).toLowerCase();
        return (
          stripDiacritics(l.name).toLowerCase().includes(q) ||
          stripDiacritics(l.address ?? "").toLowerCase().includes(q) ||
          (l.phone ?? "").includes(edLocFilter.trim())
        );
      })
    : edLocations;

  const edLoadLocations = async (code: string, label: string) => {
    setEdClientSearch(label);
    setEdClientSelected(true);
    setEdClientCode(code);
    setEdHours({});
    setEdLocationId(null);
    setEdLocFilter("");
    setEdNewPhone("");
    setEdAddress(""); setEdLat(null); setEdLon(null);
    setEdResult(null);
    setEdLocationsLoading(true);
    setEdLocations([]);
    try {
      const res = await fetch(`/api/sales/locations?client_code=${encodeURIComponent(code)}`);
      const data = await res.json();
      if (res.ok) setEdLocations(data.locations ?? []);
      else setEdResult({ ok: false, msg: data.error ?? "Không tải được danh sách địa điểm" });
    } catch (e) {
      setEdResult({ ok: false, msg: String(e) });
    } finally {
      setEdLocationsLoading(false);
    }
  };

  const edSelectClient = (r: ClientResult) =>
    edLoadLocations(r.code, `${r.code} — ${r.client_legal_name}`);

  const edClearClient = () => {
    setEdClientSearch(""); setEdClientSelected(false);
    setEdLocations([]); setEdLocationId(null); setEdLocFilter("");
    setEdNewPhone("");
    setEdAddress(""); setEdLat(null); setEdLon(null);
    setEdResult(null);
  };

  const edPickLocation = (l: SalesLocation) => {
    setEdLocationId(l.id);
    setEdNewPhone(l.phone.replace(/\D/g, ""));
    setEdHours(l.hours ?? {});
    setEdAddress(""); setEdLat(null); setEdLon(null);
    setEdResult(null);
  };

  // Goong autocomplete for the new address (same proxy the new-customer tab uses).
  useEffect(() => {
    if (edSkipFetch.current) { edSkipFetch.current = false; return; }
    const q = edAddress.trim();
    if (q.length < 3) { setEdPredictions([]); return; }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setEdPredLoading(true);
      try {
        const res = await fetch(`/api/geo/autocomplete?input=${encodeURIComponent(q)}`, { signal: ac.signal });
        const data = await res.json();
        if (res.ok) setEdPredictions(data.predictions ?? []);
      } catch { /* aborted or network — ignore */ } finally {
        setEdPredLoading(false);
      }
    }, 250);
    return () => { clearTimeout(t); ac.abort(); };
  }, [edAddress]);

  const edSelectPrediction = async (p: Prediction) => {
    edSkipFetch.current = true;
    setEdAddress(p.description);
    setEdShowPredictions(false);
    setEdPredictions([]);
    setEdLat(null); setEdLon(null);
    try {
      const res = await fetch(`/api/geo/place?place_id=${encodeURIComponent(p.place_id)}`);
      const data = await res.json();
      if (res.ok) { setEdLat(data.latitude); setEdLon(data.longitude); }
    } catch { /* user can re-pick */ }
  };

  // Submit whichever changed. Phone first, so the address endpoint's full-record
  // Cartrack PUT reads the already-updated contact_number and preserves it.
  const submitEdits = async () => {
    if (!edCanSubmit || edLoading) return;
    setEdLoading(true);
    setEdResult(null);
    const done: string[] = [];
    let anyFail = false;

    const partial = (data: { cartrack?: { ok: boolean }; labcenter?: { ok: boolean } }) => {
      const parts: string[] = [];
      if (data.cartrack) parts.push(`Cartrack: ${data.cartrack.ok ? "OK" : "lỗi"}`);
      if (data.labcenter) parts.push(`Labcenter: ${data.labcenter.ok ? "OK" : "lỗi"}`);
      return parts.length ? ` (${parts.join(" · ")})` : "";
    };

    try {
      if (edPhoneChanged) {
        const res = await fetch("/api/sales/locations", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ location_id: edLocationId, phone: edNewPhone, customer_name: edSelectedLocation?.name }),
        });
        const data = await res.json();
        if (res.ok) {
          done.push(`SĐT → ${data.phone}`);
          setEdLocations((prev) => prev.map((l) => (l.id === edLocationId ? { ...l, phone: data.phone } : l)));
        } else {
          anyFail = true;
          done.push(`SĐT thất bại: ${data.error ?? "lỗi"}${partial(data)}`);
        }
      }

      if (edHasNewCoords) {
        const res = await fetch("/api/sales/address", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ location_id: edLocationId, address_line_1: edAddress.trim(), latitude: edLat, longitude: edLon, customer_name: edSelectedLocation?.name }),
        });
        const data = await res.json();
        if (res.ok) {
          done.push(`Địa chỉ → ${data.address_line_1}`);
          setEdLocations((prev) => prev.map((l) => (l.id === edLocationId ? { ...l, address: data.address_line_1 } : l)));
          setEdAddress(""); setEdLat(null); setEdLon(null);
        } else {
          anyFail = true;
          done.push(`Địa chỉ thất bại: ${data.error ?? "lỗi"}${partial(data)}`);
        }
      }

      if (edHoursChanged && "hours" in edHoursClean) {
        const res = await fetch("/api/sales/hours", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_code: edClientCode, location_id: edLocationId, hours: edHoursClean.hours, customer_name: edSelectedLocation?.name }),
        });
        const data = await res.json();
        if (res.ok) {
          done.push(data.summary ? `Giờ làm việc → ${data.summary}` : "Đã xoá giờ làm việc");
          setEdLocations((prev) => prev.map((l) => (l.id === edLocationId ? { ...l, hours: data.hours } : l)));
          setEdHours(data.hours);
        } else {
          anyFail = true;
          done.push(`Giờ làm việc thất bại: ${data.error ?? "lỗi"}`);
        }
      }

      setEdResult({
        ok: !anyFail,
        msg: (anyFail ? "Có mục chưa cập nhật được. " : "Đã cập nhật. ") + done.join(" · "),
      });
    } catch (e) {
      setEdResult({ ok: false, msg: String(e) });
    } finally {
      setEdLoading(false);
    }
  };

  // Customer form state
  const [maKh, setMaKh] = useState("");
  const [quanCu, setQuanCu] = useState("");
  const [tenDuong, setTenDuong] = useState("");
  const [showStreetModal, setShowStreetModal] = useState(false);
  // Unreadable (5+ leading consonants) abbreviations mean the auto-derived street is
  // probably wrong, so the popup can't be dismissed until the user actually retypes it.
  const [streetEdited, setStreetEdited] = useState(false);
  const [addressPicked, setAddressPicked] = useState(false);
  const [showClientNameModal, setShowClientNameModal] = useState(false);
  const [tenKh, setTenKh] = useState("");
  const [diaChi, setDiaChi] = useState("");
  const [phone, setPhone] = useState("");
  const [newHours, setNewHours] = useState<WeekDraft>({});
  const newHoursClean = cleanWeekHours(newHours);
  // Set by pressing "Tạo" with fields missing: every missing field turns red.
  const [showMissing, setShowMissing] = useState(false);
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");

  // Quận Cũ search
  const [quanSearch, setQuanSearch] = useState("");
  const [showQuanResults, setShowQuanResults] = useState(false);
  const [quanSelected, setQuanSelected] = useState(false);

  const filteredQuan = quanSearch.trim()
    ? QUAN_CU_OPTIONS.filter((o) => {
        const q = stripDiacritics(quanSearch).toLowerCase();
        return (
          stripDiacritics(o.label).toLowerCase().includes(q) ||
          o.code.toLowerCase().includes(q)
        );
      })
    : QUAN_CU_OPTIONS;

  const selectQuan = (o: { label: string; code: string }) => {
    setQuanCu(o.code);
    setQuanSearch(o.label);
    setQuanSelected(true);
    setShowQuanResults(false);
  };

  const clearQuan = () => {
    setQuanCu("");
    setQuanSearch("");
    setQuanSelected(false);
  };

  // When no option selected, abbreviate free text into quanCu (fallback)
  useEffect(() => {
    if (!quanSelected) setQuanCu(abbrStreet(quanSearch.trim()));
  }, [quanSearch, quanSelected]);

  // Client search (Thông Tin Khách Hàng)
  const [clientSearch, setClientSearch] = useState("");
  const [clientSelected, setClientSelected] = useState(false);
  const [clientBlurred, setClientBlurred] = useState(false);
  // Bumped on a successful submit to remount ClientSearch with an empty query.
  const [clientSearchKey, setClientSearchKey] = useState(0);

  // "-" is the Cartrack name separator (mã - quận - đường - tên), so a dash inside
  // the name would split it; it becomes "|" as it is typed or prefilled.
  const selectClient = (r: ClientResult) => {
    const name = CLIENT_OVERRIDES[r.code] ?? r.client_legal_name;
    setMaKh(r.code);
    setTenKh(name.replace(/-/g, "|"));
    setClientSearch(`${r.code} — ${r.client_legal_name}`);
    setClientSelected(true);
    // Only force the confirm/override prompt when Labcenter has no real name on
    // file (the legal name is just the numeric client code). A proper name is
    // accepted as-is; the user can still edit it via the "Sửa" button.
    if (!hasLetters(name)) setShowClientNameModal(true);
  };

  const clearClient = () => {
    setMaKh("");
    setTenKh("");
    setClientSearch("");
    setClientSelected(false);
    setClientBlurred(false);
  };

  // Address autocomplete
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [showPredictions, setShowPredictions] = useState(false);
  const [predictionsLoading, setPredictionsLoading] = useState(false);
  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    const q = diaChi.trim();
    if (q.length < 3) { setPredictions([]); return; }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setPredictionsLoading(true);
      try {
        const res = await fetch(`/api/geo/autocomplete?input=${encodeURIComponent(q)}`, { signal: ac.signal });
        const data = await res.json();
        if (res.ok) setPredictions(data.predictions ?? []);
      } catch {
        // aborted or network — ignore
      } finally {
        setPredictionsLoading(false);
      }
    }, 250);
    return () => { clearTimeout(t); ac.abort(); };
  }, [diaChi]);

  const selectPrediction = async (p: Prediction) => {
    skipNextFetchRef.current = true;
    setDiaChi(p.description);
    setShowPredictions(false);
    setPredictions([]);
    setAddressPicked(true); // reveal Quận Cũ + Tên Đường
    const street = streetFromPrediction(p);
    setTenDuong(street);
    setStreetEdited(false);
    setShowStreetModal(true); // confirm the derived street
    // Quận Cũ: prefer Goong's compound.district; refresh on every pick.
    const goongOpt = optionFromDistrict(p.compound?.district);
    if (goongOpt) selectQuan(goongOpt);
    try {
      const res = await fetch(`/api/geo/place?place_id=${encodeURIComponent(p.place_id)}`);
      const data = await res.json();
      if (res.ok) {
        const latNum: number = data.latitude;
        const lonNum: number = data.longitude;
        setLat(String(latNum));
        setLon(String(lonNum));
        // Fall back to point-in-polygon only when Goong's district didn't map.
        if (!goongOpt) {
          const code = await detectDistrict(lonNum, latNum);
          if (code) {
            const option = QUAN_CU_OPTIONS.find(o => o.code === code);
            if (option) selectQuan(option);
          }
        }
      }
    } catch {
      // ignore — user can still paste a maps link
    }
  };

  const [loading, setLoading] = useState(false);
  // `pending`: created but held for Logistics (too far from every PSC) — amber, not green.
  const [result, setResult] = useState<{ ok: boolean; msg: string; pending?: boolean } | null>(null);
  const [duplicates, setDuplicates] = useState<{ customer_id: string; customer_name: string; address_line_1?: string; distance_m?: number }[] | null>(null);

  const maKhValid = /^\d{5,8}$/.test(maKh);
  const hasCoords = !Number.isNaN(parseFloat(lat)) && !Number.isNaN(parseFloat(lon));
  // Customer name is mandatory and must not be a bare number — it has to carry a
  // real Phòng Khám/Bác Sĩ name so drivers can hand over samples.
  const nameValid = hasLetters(tenKh);
  const phoneValid = phone.length >= 9 && phone.length <= 11;
  // 5+ consonants before the abbreviation's first vowel reads as gibberish (initials
  // mashed into a word) — block the confirm popup until the user retypes it by hand.
  const streetAbbrTooLong = consonantsBeforeFirstVowel(abbrStreet(tenDuong)) >= 5;
  const streetConfirmBlocked = !tenDuong.trim() || (streetAbbrTooLong && !streetEdited);

  const { customerName, checkPrefix } = useMemo(() => {
    const includeStreet = ["21362", "21361", "46651876"].includes(maKh);
    const abbr = abbrStreet(tenDuong);
    const lastPart = includeStreet
      ? `${tenKh} ${tenDuong}`.trim()
      : tenKh.trim();
    const parts = [maKh, quanCu, abbr, lastPart].filter(Boolean);
    const prefix = [maKh, quanCu, abbr].filter(Boolean).join(" - ");
    return { customerName: parts.join(" - "), checkPrefix: prefix };
  }, [maKh, quanCu, tenDuong, tenKh]);

  // Mandatory fields in on-screen order — the first one is where "Tạo" jumps.
  const missingFields = [
    !maKhValid && "client",
    clientSelected && !nameValid && "name",
    !hasCoords && "address",
    addressPicked && !quanCu.trim() && "quan",
    addressPicked && !tenDuong.trim() && "street",
    !phoneValid && "phone",
  ].filter((k): k is string => !!k);
  const isMissing = (k: string) => showMissing && missingFields.includes(k);
  const hl = (k: string) => (isMissing(k) ? " rounded-xl ring-2 ring-red-400 bg-red-50/60 -mx-3 px-3 py-2.5" : "");
  const missingMsg = (k: string) =>
    isMissing(k) && <p className="text-xs text-red-600 mt-1">{MISSING_MSG[k]}</p>;

  const canSubmit = missingFields.length === 0 && !("error" in newHoursClean) && !loading;

  const doSubmit = async (forceName?: string) => {
    if (!canSubmit) return;
    const name = forceName ?? customerName;
    setLoading(true);
    setResult(null);
    try {
      const payload: Record<string, unknown> = {
        customer_name: name,
        address_line_1: diaChi.trim() || undefined,
        contact_number: phone.trim() || undefined,
        check_prefix: checkPrefix,
        client_code: maKh,
        ...("hours" in newHoursClean && Object.keys(newHoursClean.hours).length ? { hours: newHoursClean.hours } : {}),
        ...(forceName !== undefined ? { force: true } : {}),
      };
      const latNum = parseFloat(lat);
      const lonNum = parseFloat(lon);
      if (!Number.isNaN(latNum) && !Number.isNaN(lonNum)) {
        payload.latitude = latNum;
        payload.longitude = lonNum;
      }
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.blocked) {
          // Same client already has a location within 100m — unforceable, so no list.
          setDuplicates(null);
          setResult(data.pending
            ? { ok: true, pending: true, msg: data.pending }
            : { ok: false, msg: "Địa điểm này đã có sẵn cho khách hàng. Cần tạo cho nhiều khoa? Liên hệ điều phối Logistics." });
        } else if (res.status === 409 && data.matches?.length > 0) {
          setDuplicates(data.matches);
        } else {
          setResult({ ok: false, msg: data.error ?? "Lỗi không xác định" });
        }
      } else {
        // Cartrack is done either way (re-submitting would hit the 100m block), so
        // the form still clears — but a Labcenter miss must not read as success.
        setResult(data.far
          // Held for Logistics, who hear of any Labcenter miss in the same alert.
          ? { ok: true, pending: true, msg: data.far.notice + (data.hours_saved === false ? " Giờ làm việc CHƯA lưu được, gửi giúp cho điều phối." : "") }
          : data.labcenter && !data.labcenter.ok
          ? { ok: false, msg: `Đã tạo trên Cartrack nhưng CHƯA tạo được trên Labcenter (${data.labcenter.error}). Đã báo điều phối Logistics.` }
          : data.hours_saved === false
          ? { ok: false, msg: "Đã tạo địa điểm, nhưng CHƯA lưu được giờ làm việc — nhập lại ở tab SĐT, Địa Chỉ & Giờ." }
          : { ok: true, msg: "Đã tạo địa điểm lấy mẫu thành công." });
        setDuplicates(null);
        setMaKh(""); setQuanCu(""); setTenDuong(""); setTenKh(""); setDiaChi(""); setLat(""); setLon(""); setPhone(""); setNewHours({});
        setClientSearch(""); setClientSelected(false); setClientSearchKey((k) => k + 1);
        setQuanSearch(""); setQuanSelected(false);
        setAddressPicked(false); setShowStreetModal(false); setShowClientNameModal(false);
      }
    } catch (e) {
      setResult({ ok: false, msg: String(e) });
    } finally {
      setLoading(false);
    }
  };

  const submit = () => {
    const first = missingFields[0];
    if (!first && "error" in newHoursClean) {
      // Only the hours are wrong: take the rep to the day that says so.
      document.querySelector<HTMLElement>('[role="alert"]')?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!first) { setShowMissing(false); return doSubmit(); }
    setShowMissing(true);
    if (first === "name") setShowClientNameModal(true);
    if (first === "street") setShowStreetModal(true);
    const el = document.querySelector<HTMLElement>(`[data-field="${first}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  };

  const submitForce = () => {
    const abbr = abbrStreet(tenDuong);
    const houseNo = diaChi.trim().match(/^([\w/]+)/)?.[1] ?? "";
    const lastPart = `${tenKh} ${houseNo} ${tenDuong}`.replace(/\s+/g, " ").trim();
    const forceName = [maKh, quanCu, abbr, lastPart].filter(Boolean).join(" - ");
    if (duplicates?.some((d) => d.customer_name.trim().toLowerCase() === forceName.trim().toLowerCase())) {
      setResult({ ok: false, msg: "Tên địa điểm trùng với địa điểm đã tồn tại. Vui lòng điền số nhà trong trường Địa Chỉ để phân biệt." });
      return;
    }
    doSubmit(forceName);
  };

  return (
    <div className={`flex flex-col items-center p-4 gap-4 ${user ? "min-h-screen bg-slate-100" : ""}`}>
      {/* No overflow-hidden: it clips the Goong/client dropdowns at the card's
          bottom edge. Corners are white-on-white so nothing else changes. */}
      <div className="w-full max-w-md bg-white rounded-2xl shadow border">
        <div className="px-6 pt-5 pb-4">
          {user && <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">Sales</p>
            <p className="text-xs text-slate-400 truncate">
              {user.name || user.email} ·{" "}
              <button onClick={onLogout} className="font-medium text-blue-600 hover:underline">Đăng xuất</button>
            </p>
          </div>}
          <h1 className="text-xl font-bold text-slate-800 mt-0.5">
            {tab === "customer"
              ? "Tạo địa điểm lấy mẫu cho khách hàng mới"
              : tab === "edit"
              ? "Cập Nhật SĐT, Địa Chỉ & Giờ"
              : tab === "kqvt"
              ? "Giao kết quả / vật tư"
              : "Huỷ yêu cầu giao nhận"}
          </h1>
        </div>

        {user && <div className="grid grid-cols-4 border-t border-slate-100">
          {([
            ["customer", "KH mới"],
            ["edit", "SĐT, Địa Chỉ & Giờ"],
            ["kqvt", "KQ/VT"],
            ["reject", "Huỷ"],
          ] as const).map(([key, label], i) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`py-2.5 px-1 text-xs font-semibold leading-tight transition-colors ${i > 0 ? "border-l border-slate-100" : ""} ${
                tab === key ? "bg-blue-600 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>}

        {tab === "edit" && (
          <div className="p-6 space-y-4 border-t border-slate-100 min-h-[340px]">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Thông Tin Khách Hàng</label>
              <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                Điền Client Code hoặc tên khách hàng
              </p>
              <ClientSearch
                endpoint={clientEndpoint}
                display={edClientSearch}
                selected={edClientSelected}
                onSelect={edSelectClient}
                onClear={edClearClient}
              />
            </div>

            {edClientSelected && (
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Chọn Địa Điểm</label>
                {edLocationsLoading ? (
                  <p className="text-sm text-slate-400 py-2">Đang tải địa điểm...</p>
                ) : edLocations.length === 0 ? (
                  <p className="text-sm text-slate-500 py-2">Khách hàng này chưa có địa điểm nào.</p>
                ) : (
                  <>
                    {/* Type-to-search filter — only worth showing once the list is long. */}
                    {edLocations.length > 4 && (
                      <div className="relative mb-1.5">
                        <FieldIcon paths={ICON_SEARCH} />
                        <input
                          value={edLocFilter}
                          onChange={(e) => setEdLocFilter(e.target.value)}
                          placeholder={`Lọc trong ${edLocations.length} địa điểm (tên, địa chỉ, SĐT)...`}
                          className="w-full border rounded-xl pl-9 pr-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                        />
                      </div>
                    )}
                    {edFilteredLocations.length === 0 ? (
                      <p className="text-sm text-slate-500 py-2">Không có địa điểm khớp bộ lọc.</p>
                    ) : (
                      <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-60 overflow-y-auto">
                        {edFilteredLocations.map((l) => (
                          <li key={l.id}>
                            <button
                              type="button"
                              onClick={() => edPickLocation(l)}
                              className={`w-full text-left px-3 py-2.5 transition-colors ${
                                edLocationId === l.id ? "bg-blue-50" : "hover:bg-slate-50"
                              }`}
                            >
                              <p className="text-sm font-medium text-slate-800 break-words">{codeLabel(l.name)}</p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                SĐT: <span className="font-semibold text-slate-700">{l.phone || "(trống)"}</span>
                              </p>
                              {l.address && (
                                <p className="text-[11px] text-slate-400 mt-0.5 break-words">{l.address}</p>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}

            {edSelectedLocation && (
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Số Điện Thoại</label>
                <div className="relative">
                  <FieldIcon paths={ICON_PHONE} />
                  <input
                    value={edNewPhone}
                    onChange={(e) => setEdNewPhone(e.target.value.replace(/\D/g, ""))}
                    inputMode="tel"
                    placeholder="VD: 0909123456"
                    className="w-full border rounded-xl pl-9 pr-3 py-3 text-base bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                  />
                </div>
                {edNewPhone && !edPhoneValid && (
                  <p className="text-xs text-red-600 mt-1">Số điện thoại phải có 9–11 chữ số.</p>
                )}
              </div>
            )}

            {edSelectedLocation && (
              <div className="relative">
                <label className="block text-sm font-semibold text-slate-700 mb-1">Địa Chỉ</label>
                <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                  Để đổi địa chỉ, chọn từ gợi ý để lấy toạ độ mới. Bỏ trống nếu chỉ đổi SĐT.
                </p>
                <div className="relative">
                  <FieldIcon paths={ICON_PIN} />
                  <input
                    value={edAddress}
                    onChange={(e) => { setEdAddress(e.target.value); setEdShowPredictions(true); }}
                    onFocus={() => setEdShowPredictions(true)}
                    onBlur={() => setTimeout(() => setEdShowPredictions(false), 150)}
                    placeholder={edSelectedLocation.address || "Tìm địa chỉ mới..."}
                    className="w-full border rounded-xl pl-9 pr-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                  />
                </div>
                {edShowPredictions && (edPredLoading || edPredictions.length > 0) && (
                  <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
                    {edPredLoading && edPredictions.length === 0 && (
                      <li className="px-3 py-2 text-sm text-slate-400">Đang tìm...</li>
                    )}
                    {edPredictions.map((p) => (
                      <li
                        key={p.place_id}
                        onMouseDown={(e) => { e.preventDefault(); edSelectPrediction(p); }}
                        className="px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer border-b last:border-b-0 border-slate-100"
                      >
                        <div className="font-medium text-slate-800">
                          {p.structured_formatting?.main_text ?? p.description}
                        </div>
                        {p.structured_formatting?.secondary_text && (
                          <div className="text-xs text-slate-500 truncate">
                            {p.structured_formatting.secondary_text}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {edHasNewCoords && (
                  <p className="text-[11px] text-blue-600 mt-1 break-words">
                    Địa chỉ mới: {edAddress} — toạ độ {edLat}, {edLon}
                  </p>
                )}
              </div>
            )}

            {edSelectedLocation && (
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Giờ Làm Việc</label>
                <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                  Không bắt buộc. Giờ nhập ở ngày đầu tiên tự điền cho các ngày còn trống (chữ xám) — sửa hoặc tắt ngày nào khác.
                </p>
                <HoursEditor value={edHours} onChange={setEdHours} />
              </div>
            )}

            {edSelectedLocation && (
              <button
                onClick={submitEdits}
                disabled={!edCanSubmit || edLoading}
                className="w-full py-3.5 rounded-xl font-bold text-white text-base bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                {edLoading ? "Đang cập nhật..." : edHoursError ? "Sửa giờ làm việc để cập nhật" : !edCanSubmit ? "Chưa có thay đổi" : "Cập nhật"}
              </button>
            )}

            {edResult && (
              <div className={`rounded-xl p-3.5 text-sm font-medium ${
                edResult.ok
                  ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                  : "bg-red-50 border border-red-200 text-red-800"
              }`}>
                {edResult.msg}
              </div>
            )}
          </div>
        )}

        {tab === "kqvt" && user && (
          <div className="p-4 space-y-3 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
            <div>
              <span className="block text-sm font-semibold text-slate-700 mb-1">KQ/VT đang ở PSC</span>
              <PscPicker value={kqvtPsc} onChange={setKqvtPsc} />
              <span className="block text-xs text-slate-500 mt-1">Chỉ hiện khách hàng của bạn có điểm giao mặc định, điểm giao thay thế hoặc điểm giao khi đóng cửa là PSC này. D001: mọi khách hàng.</span>
            </div>
            {/* key: a different PSC is a different booking — start the form afresh. */}
            <DeliveryBooking key={kqvtPsc} pickup={kqvtPsc} date="" sales />
          </div>
        )}

        {tab === "reject" && user && (
          <div className="p-6 space-y-3 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Chuyến hôm nay chưa lấy mẫu</p>
              <button onClick={loadTrips} disabled={trips === null || rejectLoading} className="text-xs font-medium text-blue-600 hover:underline disabled:opacity-40">Tải lại</button>
            </div>
            {rejectResult && (
              <div role="status" className={`rounded-xl p-3 text-sm font-medium ${
                rejectResult.ok
                  ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                  : "bg-red-50 border border-red-200 text-red-800"
              }`}>
                {rejectResult.msg}
              </div>
            )}
            {trips === null ? (
              <p className="text-sm text-slate-400 py-6 text-center">Đang tải chuyến...</p>
            ) : tripsError ? (
              <p className="text-sm text-red-600">{tripsError}</p>
            ) : trips.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">Hôm nay không có chuyến nào của khách hàng bạn còn huỷ được.</p>
            ) : (<>
              <input
                value={tripQuery}
                onChange={(e) => setTripQuery(e.target.value)}
                placeholder="Tìm theo tên hoặc mã khách hàng"
                aria-label="Tìm chuyến theo khách hàng"
                className="w-full border rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
              <ul className="divide-y border rounded-xl">
                {trips.filter((t) => tripMatches(t, tripQuery)).map((t) => (
                  <li key={t.code} className="p-3 space-y-2">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-800 break-words">{t.from_name ?? "—"}</p>
                        <p className="text-xs text-slate-500 break-words">→ {t.to_name ?? "—"}</p>
                        <p className="text-xs text-slate-400 truncate">
                          {t.created_at ? new Date(t.created_at).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }) : ""}
                          {" · "}{t.status === "open" ? "Chờ điều phối" : "Đã có tài xế"}
                        </p>
                      </div>
                      {confirmRef !== t.code && (
                        <button
                          onClick={() => { setConfirmRef(t.code); setRejectReason(REJECT_REASONS[0]); setRejectResult(null); }}
                          disabled={rejectLoading}
                          className="shrink-0 px-3 py-2 rounded-lg text-sm font-semibold text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-40"
                        >
                          Huỷ
                        </button>
                      )}
                    </div>
                    {confirmRef === t.code && (
                      <div className="rounded-lg bg-red-50 border border-red-100 p-2.5 space-y-2">
                        <select
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          aria-label="Lý do huỷ"
                          className="w-full border rounded-lg px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-red-300"
                        >
                          {REJECT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                        <div className="flex gap-2">
                          <button
                            onClick={() => setConfirmRef(null)}
                            disabled={rejectLoading}
                            className="flex-1 py-2 rounded-lg text-sm font-semibold text-slate-600 bg-white border hover:bg-slate-50 disabled:opacity-40"
                          >
                            Thôi
                          </button>
                          <button
                            onClick={async () => { await rejectJob(t.code); setConfirmRef(null); }}
                            disabled={rejectLoading}
                            className="flex-1 py-2 rounded-lg text-sm font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60"
                          >
                            {cancellingRef === t.code ? (rejectRetrying ? "Đang thử lại..." : "Đang huỷ...") : "Xác nhận huỷ"}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {!trips.some((t) => tripMatches(t, tripQuery)) && <p className="text-sm text-slate-400">Không có chuyến nào khớp.</p>}
            </>)}
          </div>
        )}

        {tab === "customer" && (
          <div className="p-6 space-y-4 border-t border-slate-100">

            {/* Thông Tin Khách Hàng — search by code or name */}
            <div data-field="client" className={hl("client")}>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Thông Tin Khách Hàng<Req /></label>
              <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                Điền Client Code hoặc tên khách hàng
              </p>
              <ClientSearch
                endpoint={clientEndpoint}
                key={clientSearchKey}
                display={clientSearch}
                selected={clientSelected}
                onSelect={selectClient}
                onClear={clearClient}
                onBlurUnselected={() => setClientBlurred(true)}
              />
              {(clientBlurred || isMissing("client")) && !clientSelected && (
                <p className="text-xs text-red-600 mt-1">Vui lòng chọn khách hàng từ danh sách gợi ý.</p>
              )}
              {maKh && !maKhValid && (
                <p className="text-xs text-red-600 mt-1">Mã KH không hợp lệ.</p>
              )}
            </div>

            {/* Tên Khách Hàng — confirmed via popup after picking a client */}
            {clientSelected && (
              <div data-field="name" className={hl("name")}>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Tên Khách Hàng<Req /></label>
                <button
                  type="button"
                  onClick={() => setShowClientNameModal(true)}
                  aria-label={`Tên Khách Hàng: ${tenKh || "chưa có"} — bấm để sửa`}
                  className={`w-full flex items-center justify-between gap-2 border rounded-xl px-3 py-3 bg-slate-50 text-left hover:bg-slate-100 transition-colors ${
                    nameValid ? "" : "border-red-300"
                  }`}
                >
                  <span className="text-base font-medium text-slate-800 break-words">
                    {tenKh || <span className="text-slate-400 font-normal">(chưa có tên — bấm để nhập)</span>}
                  </span>
                  <span className="text-xs font-semibold text-blue-600 shrink-0">Sửa</span>
                </button>
                {!nameValid && (
                  <p className="text-xs text-red-600 mt-1">
                    Điền đúng tên Phòng Khám/Bác Sĩ để thuận tiện giao nhận mẫu.
                  </p>
                )}
              </div>
            )}

            {/* Địa Chỉ */}
            <div data-field="address" className={"relative" + hl("address")}>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Địa Chỉ<Req /></label>
              <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                Sẽ hiển thị trên giao diện của khách hàng.
              </p>
              <div className="relative">
                <FieldIcon paths={ICON_PIN} />
                <input
                  value={diaChi}
                  onChange={(e) => { setDiaChi(e.target.value); setShowPredictions(true); }}
                  onFocus={() => setShowPredictions(true)}
                  onBlur={() => setTimeout(() => setShowPredictions(false), 150)}
                  placeholder="Search..."
                  className="w-full border rounded-xl pl-9 pr-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                />
              </div>
              {showPredictions && (predictionsLoading || predictions.length > 0) && (
                <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
                  {predictionsLoading && predictions.length === 0 && (
                    <li className="px-3 py-2 text-sm text-slate-400">Đang tìm...</li>
                  )}
                  {predictions.map((p) => (
                    <li
                      key={p.place_id}
                      onMouseDown={(e) => { e.preventDefault(); selectPrediction(p); }}
                      className="px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer border-b last:border-b-0 border-slate-100"
                    >
                      <div className="font-medium text-slate-800">
                        {p.structured_formatting?.main_text ?? p.description}
                      </div>
                      {p.structured_formatting?.secondary_text && (
                        <div className="text-xs text-slate-500 truncate">
                          {p.structured_formatting.secondary_text}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {missingMsg("address")}
            </div>

            {/* Quận Cũ — appears after an address is picked (auto-filled, editable) */}
            {addressPicked && (
            <div data-field="quan" className={hl("quan")}>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Quận Cũ<Req /></label>
              <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                Với khu vực xa trung tâm, chọn tỉnh hoặc thành phố như Thuận An, Dĩ An, Bến Cát, Biên Hòa...
              </p>
              <div className="relative">
                <div className="relative">
                  <input
                    value={quanSearch}
                    onChange={(e) => { setQuanSearch(e.target.value); setShowQuanResults(true); }}
                    onFocus={() => { if (!quanSelected) setShowQuanResults(true); }}
                    onBlur={() => setTimeout(() => setShowQuanResults(false), 150)}
                    readOnly={quanSelected}
                    className={`w-full border rounded-xl pl-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-400 ${quanSelected ? "pr-8 cursor-default" : "pr-3"}`}
                  />
                  {quanSelected && (
                    <button
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); clearQuan(); }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label="Xoá"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </div>
                {showQuanResults && !quanSelected && filteredQuan.length > 0 && (
                  <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-y-auto">
                    {filteredQuan.map((o) => (
                      <li
                        key={o.code}
                        onMouseDown={(e) => { e.preventDefault(); selectQuan(o); }}
                        className="px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer border-b last:border-b-0 border-slate-100"
                      >
                        <span className="font-medium text-slate-800">{o.label}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {missingMsg("quan")}
            </div>
            )}

            {/* Tên Đường — auto-derived from the address pick, confirmed via popup */}
            {addressPicked && (
            <div data-field="street" className={hl("street")}>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Tên Đường<Req /></label>
              {tenDuong ? (
                <button
                  type="button"
                  onClick={() => setShowStreetModal(true)}
                  className="w-full flex items-center justify-between gap-2 border rounded-xl px-3 py-3 bg-slate-50 text-left hover:bg-slate-100 transition-colors"
                >
                  <span className="text-base font-medium text-slate-800 break-words">
                    {tenDuong}
                    <span className="text-slate-400 font-normal text-sm"> · {abbrStreet(tenDuong)}</span>
                  </span>
                  <span className="text-xs font-semibold text-blue-600 shrink-0">Sửa</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowStreetModal(true)}
                  className="w-full border border-dashed rounded-xl px-3 py-3 text-sm text-slate-500 hover:bg-slate-50 transition-colors text-left"
                >
                  Không lấy được tên đường — bấm để nhập
                </button>
              )}
              {missingMsg("street")}
            </div>
            )}

            {/* Client name confirm popup — mandatory: only the "Xác nhận"
                button (enabled once a real name is entered) can dismiss it. */}
            {showClientNameModal && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
                <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3">
                  <h3 className="text-base font-bold text-slate-800">Xác nhận tên khách hàng</h3>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Điền đúng tên Phòng Khám/Bác Sĩ để thuận tiện giao nhận mẫu.
                  </p>
                  <input
                    value={tenKh}
                    onChange={(e) => setTenKh(e.target.value.replace(/-/g, "|"))}
                    onKeyDown={(e) => { if (e.key === "Enter" && nameValid) setShowClientNameModal(false); }}
                    autoFocus
                    placeholder="VD: PK Đa Khoa Sài Gòn"
                    className={`w-full border rounded-xl px-3 py-3 text-base bg-white focus:outline-none focus:ring-2 ${
                      tenKh.trim() && !nameValid
                        ? "border-red-300 focus:ring-red-400"
                        : "focus:ring-slate-400"
                    }`}
                  />
                  {tenKh.trim() && !nameValid && (
                    <p className="text-xs text-red-600">
                      Tên không được chỉ gồm số — điền đúng tên Phòng Khám/Bác Sĩ.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowClientNameModal(false)}
                    disabled={!nameValid}
                    className="w-full py-3 rounded-xl font-bold text-white text-base bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    Xác nhận
                  </button>
                </div>
              </div>
            )}

            {/* Street confirm popup — mandatory (no backdrop dismiss, "Xác nhận"
                disabled) whenever the abbreviation opens with 5+ consonants before
                its first vowel and hasn't been retyped; too likely to be wrong. */}
            {showStreetModal && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                onClick={() => { if (!streetConfirmBlocked) setShowStreetModal(false); }}
              >
                <div
                  className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <h3 className="text-base font-bold text-slate-800">Xác nhận tên đường</h3>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Chỉ tên đường — không số nhà, không "Đường"/"Phố".<br />
                    VD: Sư Vạn Hạnh · 3/2 · Tỉnh Lộ 8
                  </p>
                  <input
                    value={tenDuong}
                    onChange={(e) => { setTenDuong(e.target.value); setStreetEdited(true); }}
                    onKeyDown={(e) => { if (e.key === "Enter" && !streetConfirmBlocked) setShowStreetModal(false); }}
                    autoFocus
                    placeholder="VD: Sư Vạn Hạnh"
                    className="w-full border rounded-xl px-3 py-3 text-base bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                  />
                  {tenDuong.trim() && (
                    <p className="text-xs text-slate-500">
                      Viết tắt: <span className="font-semibold text-slate-700">{abbrStreet(tenDuong)}</span>
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowStreetModal(false)}
                    disabled={streetConfirmBlocked}
                    className="w-full py-3 rounded-xl font-bold text-white text-base bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    Xác nhận
                  </button>
                </div>
              </div>
            )}

            {/* Số Điện Thoại */}
            <div data-field="phone" className={hl("phone")}>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">Số Điện Thoại Liên Hệ Nhận Mẫu<Req /></label>
              <div className="relative">
                <FieldIcon paths={ICON_PHONE} />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                  inputMode="tel"
                  placeholder="VD: 0909123456"
                  className="w-full border rounded-xl pl-9 pr-3 py-3 text-base bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
                />
              </div>
              {phone && !phoneValid
                ? <p className="text-xs text-red-600 mt-1">Số điện thoại phải có 9–11 chữ số.</p>
                : missingMsg("phone")}
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Giờ Làm Việc</label>
              <p className="text-[10.5px] text-slate-400 mb-1.5 leading-relaxed">
                Không bắt buộc. Giờ nhập ở ngày đầu tiên tự điền cho các ngày còn trống (chữ xám) — sửa hoặc tắt ngày nào khác.
              </p>
              <HoursEditor value={newHours} onChange={setNewHours} />
            </div>

            {customerName && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <p className="text-xs font-medium text-slate-500 mb-1">Tên trên Cartrack</p>
                <p className="text-sm font-semibold text-slate-800 break-words">{customerName}</p>
              </div>
            )}

            {showMissing && missingFields.length > 0 && (
              <p className="text-xs text-red-600 font-medium -mt-1">
                Còn {missingFields.length} mục bắt buộc (<span className="text-red-500">*</span>) chưa điền — xem các ô viền đỏ.
              </p>
            )}

            <button
              onClick={submit}
              disabled={loading}
              className="w-full py-3.5 rounded-xl font-bold text-white text-base bg-blue-600 hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
            >
              {loading ? "Đang kiểm tra & tạo..." : "error" in newHoursClean ? "Sửa giờ làm việc để tạo" : "Tạo địa điểm"}
            </button>

            {result && (
              <div className={`rounded-xl p-3.5 text-sm font-medium text-center ${
                result.pending
                  ? "bg-amber-50 border border-amber-300 text-amber-900"
                  : result.ok
                  ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                  : "bg-red-50 border border-red-200 text-red-800"
              }`} role="status">
                {result.msg}
              </div>
            )}

            {duplicates && duplicates.length > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-3">
                  <p className="text-sm font-semibold text-amber-800">
                    Tìm thấy {duplicates.length} khách hàng có thể trùng:
                  </p>
                  <ul className="space-y-2">
                    {duplicates.map((d) => (
                      <li key={d.customer_id} className="text-xs text-amber-700">
                        <span className="font-mono break-all">{d.customer_name}</span>
                        {d.address_line_1 && (
                          <span className="block text-amber-600 mt-0.5">{d.address_line_1}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button
                    onClick={submitForce}
                    disabled={loading}
                    className="w-full py-3.5 rounded-xl font-bold text-white text-base bg-amber-600 hover:bg-amber-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                  >
                    {loading ? "Đang tạo..." : "Khách hàng có nhiều địa điểm trên cùng đường"}
                  </button>
                </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
