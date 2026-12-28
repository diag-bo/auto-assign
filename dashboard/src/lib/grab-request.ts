/**
 * Điều chỉnh job → "Gửi qua Grab" (components/grab-requests-panel.tsx →
 * /api/admin/grab). Pure rules: what a request must hold and which status may follow
 * which. Placing the order itself happens in the Grab app; nothing here calls Grab.
 */
import { parseVnd } from "./ride-hail";

export const GRAB_STATUSES = ["waiting", "booked", "done", "failed", "cancelled"] as const;
export type GrabStatus = (typeof GRAB_STATUSES)[number];
export const GRAB_STATUS_LABEL: Record<GrabStatus, string> = {
  waiting: "Chờ đặt", booked: "Đã đặt", done: "Đã giao", failed: "Không đặt được", cancelled: "Đã hủy",
};
/** Still needs someone. */
export const GRAB_OPEN: readonly GrabStatus[] = ["waiting", "booked", "failed"];

/** from → to. booked → booked corrects the fare or driver; done → booked undoes a wrong
 *  "Đã giao". Cancelled is final (its fee is a cost already paid): "Tạo lại" copies it. */
const NEXT: Record<GrabStatus, readonly GrabStatus[]> = {
  waiting: ["booked", "failed", "cancelled"],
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
export interface GrabRequest extends GrabPlaces {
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
  updated_by: string | null;
  updated_at: string;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const no = (error: string) => ({ ok: false as const, error });
const obj = (b: unknown) => (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** "0703 977 160", "+84 703.977.160" → "0703977160"; null when it is not a VN number. */
export function parsePhone(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/[\s.()-]/g, "").replace(/^\+?84(?=\d{9,10}$)/, "0");
  return /^0\d{9,10}$/.test(s) ? s : null;
}

export function parseNewRequest(b: unknown): Parsed<GrabPlaces & { note: string | null }> {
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
  return { ok: true, value: {
    pickup_name: p.value.name, pickup_address: p.value.address, pickup_contact: p.value.contact, pickup_phone: p.value.phone,
    dropoff_name: d.value.name, dropoff_address: d.value.address, dropoff_contact: d.value.contact, dropoff_phone: d.value.phone,
    note: text(o.note, 500) || null,
  } };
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
    const order_code = text(o.order_code, 80).replace(/\s+/g, "");
    const fare_vnd = parseVnd(String(o.fare ?? ""));
    if (!order_code) return no("Nhập mã đơn Grab.");
    if (fare_vnd == null) return no("Nhập giá cước, ví dụ 17.000.");
    return done({ status: to, order_code, fare_vnd, driver_name: text(o.driver_name, 80) || null, plate: text(o.plate, 20).toUpperCase() || null, status_note: null });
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
