/**
 * Điều chỉnh job → "Gửi nhà xe": an admin books a run from D001 to a bus station
 * (3PL "nhà xe") carrying supplies / results / returned samples for a provincial PSC.
 *
 * Built on the ~30 such jobs dispatchers typed into Cartrack by hand between
 * 2026-10-16 and 2026-12-10 (pay_jobs, pickup D001, drop-off a "3PL - …" place):
 * references like "Gửi vật tư D021" / "Kết quả + Vật tư D023", a Booking label, a
 * hand-picked driver, no window. The best of them (34525398) asked the driver at the
 * bus station for a photo of the parcel at the counter, the counter's name and the
 * bus company's consignment code / plate — the one thing the PSC needs to collect
 * the parcel at the other end. Those to-dos are kept here.
 *
 * The bus stations are the PSC tỉnh 3PL list (master_tpl_entries, the same list the
 * /psc-tinh page books FROM), so a station added there shows up here. Đà Nẵng is not
 * offered (user, 2026-12-11).
 *
 * Pure: no IO. The route (app/api/admin/bus-parcel) reads the list and creates the job.
 */
import { LAB_CUSTOMER_ID, PICKUP_PHOTO_TODO } from "./job-filters";

/** Held for the dispatcher when no driver is picked: the engine leaves every
 *  non-"Lấy mẫu" Booking label alone (isHandDispatchedBooking), and has no config rule
 *  for D001 → a bus station anyway. This one also has an RPC label id, so the create
 *  takes Cartrack's fast path. */
export const BUS_PARCEL_LABEL = "📦 Booking - Vật tư";

export const CONTENTS = [
  { key: "vat_tu", label: "Vật tư" },
  { key: "ket_qua", label: "Kết quả" },
  { key: "tra_mau", label: "Trả mẫu" },
] as const;
export type ContentKey = (typeof CONTENTS)[number]["key"];

/** One bus station a PSC tỉnh receives parcels through. */
export interface BusStop {
  /** Short PSC code as people say it: "D021", "KGiang". */
  psc: string;
  tpl_uuid: string;
  tpl_name: string;
  address: string;
}

export const DROPOFF_PARCEL_PHOTO = { todo_type_id: 2, description: "📦 Chụp kiện đã gửi tại quầy nhà xe" };
export const DROPOFF_CODE_NOTE = { todo_type_id: 5, description: "🎫 Mã gửi nhà xe / biển số xe" };
export const DROPOFF_COUNTER_NOTE = { todo_type_id: 5, description: "👤 Người nhận (quầy nhà xe)", is_required: false };

/** "BRA - D021" → "D021". */
export const pscShort = (name: string) => name.replace(/^BRA\s*-\s*/i, "").trim();

export interface BusParcelInput {
  tpl_uuid: string;
  contents: string[];
  detail: string;
  /** "HH:MM" the parcel must be at the counter by (the bus leaves), or "". */
  deadline: string;
  driver_id: string;
}

export type BuiltParcel =
  | { ok: true; stop: BusStop; payload: Record<string, unknown>; reference: string }
  | { ok: false; error: string };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reference the driver and the dispatcher read: same shape as the hand-made ones
 *  ("Gửi vật tư D021"), PSC last so a list sorted by text groups nothing wrongly. */
export function parcelReference(psc: string, contents: string[], detail: string): string {
  const what = CONTENTS.filter((c) => contents.includes(c.key)).map((c) => c.label).join(" + ");
  const head = what ? `Gửi ${what} ${psc}` : `Gửi ${psc}`;
  const extra = detail.trim().replace(/\s+/g, " ");
  // Cartrack shows the reference on one line; the full detail rides the pickup note.
  return extra && !what ? `${head}: ${extra}`.slice(0, 120) : head;
}

/**
 * Validate the form and build the Cartrack create payload. `links` = the admin's photos,
 * already uploaded (lib/cartrack-files.ts), added to the D001 stop's note. `stops` is the station list
 * as the server read it — the client's tpl_uuid must be on it. `now` = VN minutes since
 * midnight, for the deadline check.
 */
export function buildParcelJob(input: BusParcelInput, stops: BusStop[], nowMin: number, links: string[] = []): BuiltParcel {
  const stop = stops.find((s) => s.tpl_uuid === input.tpl_uuid);
  if (!stop) return { ok: false, error: "Nhà xe này không có trong danh sách 3PL của PSC tỉnh." };

  const contents = [...new Set(input.contents)].filter((c) => CONTENTS.some((x) => x.key === c));
  const detail = (input.detail ?? "").trim();
  if (!contents.length && !detail) return { ok: false, error: "Chọn hàng gửi (Vật tư / Kết quả / Trả mẫu) hoặc ghi rõ gửi gì." };
  if (detail.length > 500) return { ok: false, error: "Mô tả quá 500 ký tự." };

  const driverId = (input.driver_id ?? "").trim();
  if (driverId && !UUID.test(driverId)) return { ok: false, error: "Tài xế không hợp lệ." };

  let window: { time_from: string; time_to: string } | null = null;
  const deadline = (input.deadline ?? "").trim();
  if (deadline) {
    const m = HHMM.exec(deadline);
    if (!m) return { ok: false, error: "Giờ xe chạy không hợp lệ (HH:MM)." };
    const dl = Number(m[1]) * 60 + Number(m[2]);
    if (dl <= nowMin + 10) return { ok: false, error: "Giờ xe chạy phải sau bây giờ ít nhất 10 phút." };
    const from = `${String(Math.floor(nowMin / 60)).padStart(2, "0")}:${String(nowMin % 60).padStart(2, "0")}:00+07:00`;
    window = { time_from: from, time_to: `${deadline}:00+07:00` };
  }

  const reference = parcelReference(stop.psc, contents, detail);
  // Pasted photos ride as public links, numbered "1/ …" like a KQ/VT collect note.
  const pickupNote = [detail, `Gửi nhà xe ${stop.tpl_name} về PSC ${stop.psc}.`, ...links.map((u, i) => `${i + 1}/ ${u}`)]
    .filter(Boolean).join("\n");
  const dropoffNote = `Gửi về PSC ${stop.psc}. Ghi mã gửi / biển số xe để chi nhánh nhận hàng.` +
    (deadline ? ` Xe chạy ${deadline}.` : "");

  const payload: Record<string, unknown> = {
    job_type_id: 1,
    reference_number: reference,
    labels: [BUS_PARCEL_LABEL],
    stops: [
      { stop_type_id: 1, customer_id: LAB_CUSTOMER_ID, duration: 5, note: pickupNote, todos: [PICKUP_PHOTO_TODO] },
      {
        stop_type_id: 2, customer_id: stop.tpl_uuid, duration: 10, note: dropoffNote,
        ...(window ? { delivery_windows: [window] } : {}),
        todos: [DROPOFF_PARCEL_PHOTO, DROPOFF_CODE_NOTE, DROPOFF_COUNTER_NOTE],
      },
    ],
    ...(driverId ? { delivery_driver_id: driverId } : {}),
  };
  return { ok: true, stop, payload, reference };
}
