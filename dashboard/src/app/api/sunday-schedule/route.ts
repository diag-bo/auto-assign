import { NextResponse, type NextRequest } from "next/server";
import { verifySession, NV_COOKIE } from "@/lib/driver-session";
import { personAccounts } from "@/lib/pay-days";
import { sbSelectAll } from "@/lib/supabase-rest";
import { loadSundayLines } from "@/lib/sunday-roster-zalo";
import { displayArea, displayShift, isMorning, isOpen, isPublished } from "@/lib/sunday-roster-post";

/** The roster ops edit in Lịch Chủ nhật: the next saved Sunday from today on,
 *  else the latest one before. Lines carry their id and whether they are open,
 *  so the tab's "Nhận ca" button claims exactly the line the driver sees. */
async function masterSchedule(today: string): Promise<ScheduleResponse> {
  const dates = (await sbSelectAll<{ work_date: string }>("master_sunday_roster", "select=work_date&work_date=not.is.null", "work_date.desc")).map((d) => d.work_date);
  const date = [...dates].reverse().find((d) => d >= today) ?? dates[0];
  const out: ScheduleResponse = { morning: [], afternoon: [], dateLabel: "" };
  if (!date) return out;
  out.dateLabel = `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
  out.date = date;
  // Past Sundays are shown, never claimable.
  const claimable = date >= today;
  for (const l of await loadSundayLines(date)) {
    if (!isPublished(l.area)) continue;
    const open = isOpen(l);
    const entry: ScheduleEntry = {
      stt: "", name: l.away ? "" : l.name, addr: displayArea(l.area), ca: displayShift(l.shift), note: l.note, phone: l.phone,
      id: l.id, open, driver_id: l.driver_id ?? undefined, ...(l.away ? { away: true } : {}), ...(claimable && open ? { claimable: true } : {}),
    };
    (isMorning(l.shift) ? out.morning : out.afternoon).push(entry);
  }
  out.morning.forEach((e, i) => (e.stt = String(i + 1)));
  out.afternoon.forEach((e, i) => (e.stt = String(i + 1)));
  return out;
}

interface ScheduleEntry {
  stt: string;
  name: string;
  addr: string;
  ca: string;
  note: string;
  phone: string;
  /** The roster line, whether it still needs someone, whether
   *  that is because its driver is away, and whether it can still be claimed. */
  id?: number;
  open?: boolean;
  away?: boolean;
  claimable?: boolean;
  /** Server-side only: stripped before the response, which carries `mine` instead. */
  driver_id?: string;
  /** The signed-in driver's own line on an upcoming Sunday ("Xin nghỉ"). */
  mine?: boolean;
  /** Their own upcoming line, open because THEY are off that day: the tab offers
   *  "Rút đơn" there, not "Nhận ca" (the claim refuses a line already in their name). */
  mine_off?: boolean;
}

/** The cached body is shared by every viewer, so who "mine" is gets decided per request. */
function forViewer(body: ScheduleResponse, me: string[], today: string): ScheduleResponse {
  const upcoming = !!body.date && body.date >= today;
  const f = ({ driver_id, ...e }: ScheduleEntry): ScheduleEntry =>
    !upcoming || !driver_id || !me.includes(driver_id) ? e
      : e.away ? { ...e, claimable: undefined, mine_off: true }
      : { ...e, mine: true };
  return { ...body, morning: body.morning.map(f), afternoon: body.afternoon.map(f) };
}

// Per-instance and in-memory, held for a minute: the read is two cheap Supabase
// queries and claims change it, so a driver must not see a slot as open long
// after someone took it. ?fresh=1 skips it.
let cached: { day: string; at: number; body: ScheduleResponse } | null = null;
const MASTER_TTL_MS = 60_000;

interface ScheduleResponse {
  morning: ScheduleEntry[];
  afternoon: ScheduleEntry[];
  dateLabel: string;
  date?: string;
}

function vnToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 10);
}

export async function GET(req: NextRequest) {
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  const today = vnToday();
  // The viewer is a PERSON: the roster mostly names PT accounts (57 of 62 lines on
  // 06/12), and a DC login must still find its own line.
  const session = verifySession(req.cookies.get(NV_COOKIE)?.value);
  const me = session ? (await personAccounts(session).catch(() => ({ ids: [session.driver_id] }))).ids : [];
  const send = (b: ScheduleResponse) => NextResponse.json(forViewer(b, me, today));
  if (!fresh && cached && cached.day === today && Date.now() - cached.at < MASTER_TTL_MS) return send(cached.body);

  try {
    const body = await masterSchedule(today);
    const { morning, afternoon } = body;
    // Never cache an empty schedule for the rest of the day. The cache is held
    // until the date turns, so one bad read used to blank the driver-facing
    // schedule until midnight with no way back short of ?fresh=1 — and nobody
    // knows to ask for that.
    if (morning.length > 0 || afternoon.length > 0) cached = { day: today, at: Date.now(), body };
    return send(body);
  } catch (e) {
    // Serve a good earlier copy rather than an error screen — the schedule is display-only
    // and yesterday's answer beats none while Supabase is briefly unreachable.
    if (cached) return send(cached.body);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
