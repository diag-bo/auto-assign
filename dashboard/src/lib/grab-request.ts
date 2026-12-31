/**
 * Điều chỉnh job → "Gửi qua Grab" (components/grab-requests-panel.tsx →
 * /api/admin/grab). Pure rules: what a request must hold and which status may follow
 * which. The order itself is placed in the Grab app, by the office phone when its helper
 * is on (scripts/grab-phone/) or by a person; nothing here calls Grab.
 */
import { parseVnd } from "./ride-hail";

export const GRAB_STATUSES = ["waiting", "placing", "booked", "done", "failed", "cancelled"] as const;
export type GrabStatus = (typeof GRAB_STATUSES)[number];
export const GRAB_STATUS_LABEL: Record<GrabStatus, string> = {
  waiting: "Chờ đặt", placing: "Đang đặt", booked: "Đã đặt", done: "Đã giao", failed: "Không đặt được", cancelled: "Đã hủy",
};
/** Still needs someone. */
export const GRAB_OPEN: readonly GrabStatus[] = ["waiting", "placing", "booked", "failed"];

/** The phone ignores a request that has waited longer than this (grab_phone_claim), and one
 *  it started this long ago without an answer is given up as unclear. */
export const PHONE_QUEUE_MIN = 30;
export const PHONE_PLACING_MIN = 10;
/** Written when nobody knows whether Grab took the order: look in Grab before trying again. */
export const UNCLEAR_NOTE = "Không rõ đã đặt hay chưa: kiểm tra app Grab trước khi đặt lại.";
export const isUnclear = (note: string | null) => !!note?.startsWith("Không rõ đã đặt");

/** The sender's and recipient's name every new request starts with (user, 2026-12-31). Can be changed in the form. */
export const GRAB_CONTACT = "Nhân viên y tế";

/** The office phone, as the dashboard shows it. */
export interface GrabPhone { enabled: boolean; set_up: boolean; last_seen_at: string | null; changed_by: string | null }
/** Seen in the last 3 minutes: it asks for work every 20 seconds. */
export const phoneOnline = (p: Pick<GrabPhone, "last_seen_at">, now = Date.now()) =>
  !!p.last_seen_at && now - Date.parse(p.last_seen_at) < 3 * 60_000;

/** Waited too long for the phone: it will never order this one by itself any more. */
export const missedByPhone = (r: Pick<GrabRequest, "status" | "queued_at">, now = Date.now()) =>
  r.status === "waiting" && !!r.queued_at && now - Date.parse(r.queued_at) > PHONE_QUEUE_MIN * 60_000;

/** from → to. "placing" belongs to the phone: an admin moving it could order the trip twice. booked → booked corrects the fare or driver; done → booked undoes a wrong
 *  "Đã giao". Cancelled is final (its fee is a cost already paid): "Tạo lại" copies it. */
const NEXT: Record<GrabStatus, readonly GrabStatus[]> = {
  waiting: ["booked", "failed", "cancelled"],
  placing: [],
  booked: ["booked", "done", "cancelled"],
  done: ["booked"],
  failed: ["waiting", "cancelled"],
  cancelled: [],
};
export const canMove = (from: GrabStatus, to: GrabStatus) => NEXT[from].includes(to);

export interface GrabPlaces {
  pickup_name: string; pickup_address: string; pickup_contact: string; pickup_phone: string;
  dropoff_name: string; dropoff_address: string; dropoff_contact: string; dropoff_phone: string;
}
export interface GrabExtras {
  job_id: number | null;
  pickup_lat: number | null; pickup_lng: number | null;
  dropoff_lat: number | null; dropoff_lng: number | null;
}
export interface GrabRequest extends GrabPlaces, GrabExtras {
  id: number;
  created_at: string;
  created_by: string;
  note: string | null;
  status: GrabStatus;
  order_code: string | null;
  fare_vnd: number | null;
  driver_name: string | null;
  plate: string | null;
  cancel_fee_vnd: number | null;
  status_note: string | null;
  booked_at: string | null;
  queued_at: string | null;
  claimed_at: string | null;
  /** After Grab ended the order: what the site still has to do on Cartrack (lib/grab-settle.ts);
   *  "look" = a person must. */
  job_todo: "complete" | "rebook" | "look" | null;
  job_note: string | null;
  /** 1 = the first order for this delivery; a rebooking counts up and names the one before. */
  attempt: number;
  rebook_of: number | null;
  /** Booked in another Grab account: only Grab's receipt by mail can say it was delivered. */
  other_phone: boolean;
  updated_by: string | null;
  updated_at: string;
}

/** A Grab receipt from the mail script (scripts/grab-mail) whose order nobody wrote down. */
export interface GrabReceipt { order_code: string; fare_vnd: number; sent_at: string; pickup_address: string | null; dropoff_address: string | null }

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const no = (error: string) => ({ ok: false as const, error });
const obj = (b: unknown) => (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** "0703 977 160", "+84 703.977.160" → "0703977160"; null when it is not a VN number. */
export function parsePhone(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/[\s.()-]/g, "").replace(/^\+?84(?=\d{9,10}$)/, "0");
  return /^0\d{9,10}$/.test(s) ? s : null;
}

/** A point in Vietnam, or null: a wrong one would send the phone looking elsewhere. */
export function parsePoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = Number(lat), b = Number(lng);
  return lat != null && lng != null && a >= 8 && a <= 24 && b >= 102 && b <= 110 ? { lat: a, lng: b } : null;
}

const BRANCH = /^BRA - (D\d{3})$/;
/** One Cartrack stop → one side of a request. A PSC goes by its code ("D014"), a client by
 *  the name without its number and district ("10001 - TD1 - KM - PK Kiểu Mẫu"). */
export function placeFromStop(stop: Record<string, unknown> | undefined) {
  const c = obj(stop?.customer ?? stop);
  const full = text(c.customer_name ?? stop?.customer_name, 200);
  const branch = BRANCH.exec(full)?.[1];
  const name = branch ?? (full.split(" - ").pop() || full).slice(0, 120);
  const digits = String(c.contact_number ?? "").replace(/\D/g, "");
  const point = parsePoint(c.latitude ?? stop?.latitude, c.longitude ?? stop?.longitude);
  return {
    name, branch: branch ?? null, address: text(c.address_line_1 ?? stop?.address_line_1, 300),
    contact: GRAB_CONTACT, phone: parsePhone(digits.length === 9 ? `0${digits}` : digits) ?? "",
    lat: point?.lat ?? null, lng: point?.lng ?? null,
  };
}
export type JobPlace = ReturnType<typeof placeFromStop>;
/** What the form opens with when it is started from a job. */
export interface GrabPrefill { job_id: number; pickup: JobPlace; dropoff: JobPlace; note: string }

export function parseNewRequest(b: unknown): Parsed<GrabPlaces & GrabExtras & { note: string | null }> {
  const o = obj(b);
  const place = (side: "pickup" | "dropoff", label: string): Parsed<{ name: string; address: string; contact: string; phone: string }> => {
    const name = text(o[`${side}_name`], 120), address = text(o[`${side}_address`], 300), contact = text(o[`${side}_contact`], 80);
    const phone = parsePhone(o[`${side}_phone`]);
    if (!name || !address) return no(`${label}: chọn hoặc nhập địa điểm và địa chỉ.`);
    if (!contact) return no(`${label}: nhập tên người liên hệ.`);
    if (!phone) return no(`${label}: số điện thoại không hợp lệ.`);
    return { ok: true, value: { name, address, contact, phone } };
  };
  const p = place("pickup", "Nơi lấy"); if (!p.ok) return p;
  const d = place("dropoff", "Nơi giao"); if (!d.ok) return d;
  if (p.value.address.toLowerCase() === d.value.address.toLowerCase()) return no("Nơi lấy và nơi giao đang trùng nhau.");
  const job = Number(o.job_id);
  const from = parsePoint(o.pickup_lat, o.pickup_lng), to = parsePoint(o.dropoff_lat, o.dropoff_lng);
  return { ok: true, value: {
    job_id: Number.isSafeInteger(job) && job > 0 ? job : null,
    pickup_lat: from?.lat ?? null, pickup_lng: from?.lng ?? null, dropoff_lat: to?.lat ?? null, dropoff_lng: to?.lng ?? null,
    pickup_name: p.value.name, pickup_address: p.value.address, pickup_contact: p.value.contact, pickup_phone: p.value.phone,
    dropoff_name: d.value.name, dropoff_address: d.value.address, dropoff_contact: d.value.contact, dropoff_phone: d.value.phone,
    note: text(o.note, 500) || null,
  } };
}

/** The order somebody placed in the Grab app. */
function parseOrder(o: Record<string, unknown>) {
  const order_code = text(o.order_code, 80).replace(/\s+/g, "");
  const fare_vnd = parseVnd(String(o.fare ?? ""));
  if (!order_code) return no("Nhập mã đơn Grab.");
  if (fare_vnd == null) return no("Nhập giá cước, ví dụ 17.000.");
  return { ok: true as const, value: { order_code, fare_vnd, driver_name: text(o.driver_name, 80) || null, plate: text(o.plate, 20).toUpperCase() || null } };
}

/** A new request for an order that is already placed: written down as booked, so no phone buys it. */
export function parseBooked(b: unknown): Parsed<{ status: "booked"; other_phone: boolean; order_code: string; fare_vnd: number; driver_name: string | null; plate: string | null } | null> {
  const o = obj(b);
  if (o.booked == null) return { ok: true, value: null };
  const order = parseOrder(obj(o.booked));
  if (!order.ok) return order;
  if (!/^IN-\d+-[A-Z0-9]{8,}$/i.test(order.value.order_code)) return no("Mã đơn Grab phải có dạng IN-3-… (xem trong app Grab hoặc hóa đơn).");
  return { ok: true, value: { status: "booked", other_phone: obj(o.booked).other_phone !== false, ...order.value } };
}

export interface GrabChange { id: number; from: GrabStatus; values: Partial<GrabRequest> & { status: GrabStatus } }

/** { id, from, to, … } → the columns to write. `from` is the status the admin was looking
 *  at: the write only lands on a row still in it, so two admins cannot undo each other. */
export function parseChange(b: unknown): Parsed<GrabChange> {
  const o = obj(b);
  const id = Number(o.id);
  const from = o.from as GrabStatus, to = o.to as GrabStatus;
  if (!Number.isSafeInteger(id) || id <= 0) return no("Thiếu yêu cầu.");
  if (!GRAB_STATUSES.includes(from) || !GRAB_STATUSES.includes(to)) return no("Trạng thái không hợp lệ.");
  if (!canMove(from, to)) return no(`Không chuyển được từ "${GRAB_STATUS_LABEL[from]}" sang "${GRAB_STATUS_LABEL[to]}".`);
  const done = (values: GrabChange["values"]): Parsed<GrabChange> => ({ ok: true, value: { id, from, values } });

  if (to === "booked" && from !== "done") {
    const order = parseOrder(o);
    return order.ok ? done({ status: to, ...order.value, status_note: null }) : order;
  }
  if (to === "failed" || to === "cancelled") {
    const status_note = text(o.status_note, 300);
    if (!status_note) return no("Ghi lý do.");
    if (to === "failed") return done({ status: to, status_note });
    // Only a placed order can be charged for being cancelled.
    const raw = String(o.cancel_fee ?? "").trim();
    const fee = from !== "booked" || raw === "" || /^0\s*đ?$/i.test(raw) ? 0 : parseVnd(raw);
    if (fee == null) return no("Phí hủy không hợp lệ. Không mất phí thì nhập 0.");
    return done({ status: to, status_note, cancel_fee_vnd: fee });
  }
  return done({ status: to, status_note: null });
}

/** What the company pays: the fare of a placed order, or only the fee of a cancelled one. */
export const costOf = (r: Pick<GrabRequest, "status" | "fare_vnd" | "cancel_fee_vnd">) =>
  r.status === "booked" || r.status === "done" ? r.fare_vnd ?? 0 : r.status === "cancelled" ? r.cancel_fee_vnd ?? 0 : 0;
