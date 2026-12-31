"use client";

/**
 * Điều chỉnh job → "Gửi qua Grab": the list of Grab deliveries (lib/grab-request.ts,
 * /api/admin/grab). With the phone switched on it places each new request by itself;
 * otherwise an admin places it in the Grab app and records what happened. Read when it is
 * opened, after each change and on "Tải lại"; on a timer only while the phone is at work.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Bike, CheckCircle2, ChevronLeft, ChevronRight, CircleDot, Clock3, Copy, Loader2, Pencil, MapPin, Phone, Plus, RefreshCw, RotateCcw, Smartphone, TriangleAlert, XCircle } from "lucide-react";
import { toast } from "sonner";
import { D001_RECEIVERS, d001OnDuty } from "@/lib/d001-receivers";
import { DIAG_LOCATIONS } from "@/lib/diag-locations";
import { costOf, GRAB_CONTACT, GRAB_OPEN, GRAB_STATUS_LABEL, isUnclear, missedByPhone, PHONE_QUEUE_MIN, phoneOnline, type GrabExtras, type GrabPhone, type GrabPlaces, type GrabPrefill, type GrabReceipt, type GrabRequest, type GrabStatus, type JobPlace } from "@/lib/grab-request";
import { formatVnd } from "@/lib/ride-hail";
import { vnDate } from "@/lib/time";

const OTHER = "other";
const thisMonth = () => vnDate().slice(0, 7);
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
/** "07:32 16/12", Vietnam time. */
const when = (iso: string) => {
  const s = new Date(Date.parse(iso) + 7 * 3_600_000).toISOString();
  return `${s.slice(11, 16)} ${s.slice(8, 10)}/${s.slice(5, 7)}`;
};

const field = "h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-blue-600";
const btn = "flex h-9 items-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "flex h-9 items-center gap-1.5 rounded-md bg-emerald-700 px-3 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50";
const STATUS_STYLE: Record<GrabStatus, { icon: typeof Clock3; badge: string; card: string }> = {
  waiting: { icon: Clock3, badge: "bg-amber-100 text-amber-900", card: "border-amber-300" },
  placing: { icon: Smartphone, badge: "bg-violet-100 text-violet-900", card: "border-violet-300" },
  booked: { icon: Bike, badge: "bg-blue-100 text-blue-900", card: "border-blue-300" },
  done: { icon: CheckCircle2, badge: "bg-emerald-100 text-emerald-900", card: "border-slate-200" },
  failed: { icon: TriangleAlert, badge: "bg-red-100 text-red-900", card: "border-red-300" },
  cancelled: { icon: XCircle, badge: "bg-slate-200 text-slate-700", card: "border-slate-200" },
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-slate-700">{label}{children}</label>;
}

async function send(method: "POST" | "PATCH", body: unknown): Promise<GrabRequest> {
  const res = await fetch("/api/admin/grab", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status });
  return data.request;
}

// ── New request ───────────────────────────────────────────────────────────────

/** lat/lng: only from a job or a copied request; typing another address drops them. */
interface Place { pick: string; name: string; address: string; contact: string; phone: string; lat: number | null; lng: number | null }
const EMPTY: Place = { pick: "", name: "", address: "", contact: GRAB_CONTACT, phone: "", lat: null, lng: null };
/** A PSC from the list, with the number of the D001 receiver on duty when it is the lab. */
function pscPlace(name: string): Place {
  const loc = DIAG_LOCATIONS.find((l) => l.name === name);
  if (!loc) return { ...EMPTY, pick: name };
  const r = name === "D001" ? d001OnDuty() : undefined;
  return { ...EMPTY, pick: name, name, address: loc.address, phone: r?.phone ?? "" };
}
/** A job's stop. A PSC on our list takes our address and, for the lab, the number of whoever is on duty. */
function jobPlace(p: JobPlace): Place {
  const psc = p.branch && DIAG_LOCATIONS.some((l) => l.name === p.branch) ? pscPlace(p.branch) : null;
  const own = { name: p.name, address: p.address, contact: p.contact, phone: p.phone, lat: p.lat, lng: p.lng };
  return psc ? { ...psc, phone: psc.phone || p.phone, lat: p.lat, lng: p.lng } : { pick: OTHER, ...own };
}
/** What a new request starts from: a job, an old request, or nothing. */
interface Start { pickup: Place; dropoff: Place; note: string; jobId: number | null; receipt?: GrabReceipt }
const fromRequest = (r: GrabPlaces & GrabExtras, side: "pickup" | "dropoff"): Place => {
  const name = r[`${side}_name`];
  return { pick: DIAG_LOCATIONS.some((l) => l.name === name) ? name : OTHER, name, address: r[`${side}_address`], contact: r[`${side}_contact`], phone: r[`${side}_phone`], lat: r[`${side}_lat`], lng: r[`${side}_lng`] };
};
const copyStart = (r: GrabRequest): Start => ({ pickup: fromRequest(r, "pickup"), dropoff: fromRequest(r, "dropoff"), note: r.note ?? "", jobId: r.job_id });
const jobStart = (p: GrabPrefill): Start => ({ pickup: jobPlace(p.pickup), dropoff: jobPlace(p.dropoff), note: p.note, jobId: p.job_id });
const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

function PlaceFields({ legend, value, onChange }: { legend: string; value: Place; onChange: (p: Place) => void }) {
  const set = (part: Partial<Place>) => onChange({ ...value, ...part });
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-semibold text-slate-900">{legend}</legend>
      <Field label="Địa điểm">
        <select required value={value.pick} onChange={(e) => onChange(pscPlace(e.target.value))} className={field}>
          <option value="" disabled>Chọn PSC…</option>
          <option value={OTHER}>Khác (nhập địa chỉ)</option>
          {DIAG_LOCATIONS.map((l) => <option key={l.name} value={l.name}>{l.name} · {l.address.split(",").slice(0, 2).join(",")}</option>)}
        </select>
      </Field>
      {value.pick === OTHER && <>
        <Field label="Tên nơi này"><input required maxLength={120} value={value.name} onChange={(e) => set({ name: e.target.value })} placeholder="Phòng khám ABC" className={field} /></Field>
        <Field label="Địa chỉ"><input required maxLength={300} value={value.address} onChange={(e) => set({ address: e.target.value, lat: null, lng: null })} placeholder="Số nhà, đường, phường, tỉnh/thành" className={field} /></Field>
      </>}
      {value.pick && value.pick !== OTHER && <p className="text-xs text-slate-600">{value.address}</p>}
      {value.lat != null && value.lng != null && (
        <a href={mapUrl(value.lat, value.lng)} target="_blank" rel="noreferrer" className="flex items-center gap-1 self-start text-xs font-medium text-blue-800 underline-offset-2 hover:underline"><MapPin aria-hidden className="size-3.5" /> Xem vị trí trên bản đồ</a>
      )}
      {value.pick === "D001" && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Người nhận mẫu tại D001">
          {D001_RECEIVERS.map((r) => (
            <button key={r.phone} type="button" aria-pressed={value.phone === r.phone} title={r.hours.join(" · ")} onClick={() => set({ phone: r.phone })}
              className={`h-8 rounded-full border px-3 text-xs font-medium ${value.phone === r.phone ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
              {r.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Người liên hệ"><input required maxLength={80} value={value.contact} onChange={(e) => set({ contact: e.target.value })} className={field} /></Field>
        <Field label="Điện thoại"><input required type="tel" inputMode="tel" maxLength={20} value={value.phone} onChange={(e) => set({ phone: e.target.value })} className={field} /></Field>
      </div>
    </fieldset>
  );
}

function NewRequest({ start, phoneOn, phoneLost, onSaved, onClose }: { start: Start | null; phoneOn: boolean; phoneLost: boolean; onSaved: () => void; onClose: () => void }) {
  const [pickup, setPickup] = useState<Place>(() => start?.pickup ?? EMPTY);
  const [dropoff, setDropoff] = useState<Place>(() => start?.dropoff ?? pscPlace("D001"));
  const [note, setNote] = useState(start?.note ?? "");
  const [placed, setPlaced] = useState(!!start?.receipt); // somebody already booked it in the Grab app
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const buys = phoneOn && !placed;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const order = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true); setError("");
    try {
      await send("POST", {
        pickup_name: pickup.name, pickup_address: pickup.address, pickup_contact: pickup.contact, pickup_phone: pickup.phone,
        dropoff_name: dropoff.name, dropoff_address: dropoff.address, dropoff_contact: dropoff.contact, dropoff_phone: dropoff.phone, note,
        phone_on: phoneOn, job_id: start?.jobId ?? null, pickup_lat: pickup.lat, pickup_lng: pickup.lng, dropoff_lat: dropoff.lat, dropoff_lng: dropoff.lng,
        ...(placed ? { booked: { order_code: order.order_code, fare: order.fare, driver_name: order.driver_name, plate: order.plate, other_phone: order.placed_on !== "office" } } : {}),
      });
      if (buys && phoneLost) toast.warning("Đã lưu, nhưng điện thoại đang mất kết nối: chưa đặt Grab");
      else toast.success(placed ? "Đã ghi đơn Grab, không đặt thêm" : phoneOn ? "Đã gửi cho điện thoại đặt Grab" : "Đã thêm vào danh sách chờ đặt");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} aria-label="Yêu cầu Grab mới" className="flex shrink-0 flex-col gap-3 rounded-lg border border-slate-300 bg-white p-3">
      {start?.jobId && <p className="text-sm text-slate-800"><span className="font-semibold">Từ job {start.jobId}.</span> Kiểm tra địa chỉ và số điện thoại trước khi lưu. Phí ghi ở đây, không nhập lại ở Gửi xe công nghệ.</p>}
      <div className="grid gap-3 @2xl:grid-cols-2">
        <PlaceFields legend="Nơi lấy" value={pickup} onChange={setPickup} />
        <PlaceFields legend="Nơi giao" value={dropoff} onChange={setDropoff} />
      </div>
      <Field label="Ghi chú nội bộ (điện thoại không gửi cho Grab)"><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></Field>
      <label className="flex items-center gap-2 self-start text-sm font-medium text-slate-900"><input type="checkbox" checked={placed} onChange={(e) => setPlaced(e.target.checked)} className="size-4" /> Đã tự đặt trên app Grab rồi</label>
      {placed && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 @2xl:grid-cols-5">
          <Field label="Mã đơn Grab"><input name="order_code" required maxLength={80} defaultValue={start?.receipt?.order_code} placeholder="IN-3-…" className={field} /></Field>
          <Field label="Giá cước (đ)"><input name="fare" required inputMode="numeric" defaultValue={start?.receipt?.fare_vnd.toLocaleString("vi-VN")} placeholder="17.000" className={field} /></Field>
          <Field label="Đặt trên máy nào"><select name="placed_on" className={field}><option value="other">Điện thoại khác</option><option value="office">Điện thoại văn phòng</option></select></Field>
          <Field label="Tài xế (nếu có)"><input name="driver_name" maxLength={80} className={field} /></Field>
          <Field label="Biển số (nếu có)"><input name="plate" maxLength={20} className={field} /></Field>
        </div>
      )}
      {buys && phoneLost && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm font-semibold text-red-800"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">Điện thoại đang mất kết nối nên chưa đặt được. Cần gấp thì tự đặt trong app Grab rồi đánh dấu ô ở trên. Nếu vẫn lưu, điện thoại chỉ đặt khi có kết nối lại trong {PHONE_QUEUE_MIN} phút.</span></p>
      )}
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy ? <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> : placed ? <CheckCircle2 aria-hidden className="size-4" /> : phoneOn ? <Smartphone aria-hidden className="size-4" /> : <Plus aria-hidden className="size-4" />} {placed ? "Ghi đơn đã đặt" : buys && phoneLost ? "Lưu, chờ điện thoại" : phoneOn ? "Đặt Grab ngay" : "Lưu yêu cầu"}</button>
        <button type="button" onClick={onClose} disabled={busy} className={btn}>Đóng</button>
        <span className="text-xs text-slate-600">{placed ? "Chỉ ghi lại. Điện thoại không đặt thêm đơn nào." : buys && phoneLost ? "" : buys ? "Điện thoại sẽ đặt đơn này và công ty trả tiền thật." : "Chỉ lưu vào danh sách. Đơn vẫn phải đặt trong app Grab."}</span>
      </div>
    </form>
  );
}

// ── A receipt nobody wrote down ───────────────────────────────────────────────

async function jobPrefill(jobId: number | string): Promise<GrabPrefill> {
  const res = await fetch(`/api/admin/grab?job=${jobId}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.prefill;
}

function ReceiptCard({ x, onStart, onGone }: { x: GrabReceipt; onStart: (s: Start) => void; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const attach = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const job = String(new FormData(e.currentTarget).get("job") ?? "").trim();
    void act(async () => onStart({ ...jobStart(await jobPrefill(job)), receipt: x }));
  };
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-white p-3 text-sm">
      <p className="break-all"><span className="font-semibold tabular-nums">{formatVnd(x.fare_vnd)}</span> · {x.order_code} · <span className="tabular-nums">{when(x.sent_at)}</span></p>
      <p className="break-words text-xs text-slate-700">{x.pickup_address || "?"} → {x.dropoff_address || "?"}</p>
      <form onSubmit={attach} className="mt-auto flex flex-wrap items-end gap-2">
        <Field label="Job ID trên Cartrack"><input name="job" required inputMode="numeric" pattern="[1-9][0-9]{0,14}" title="Chỉ nhập số" className={`${field} max-w-36`} /></Field>
        <button type="submit" disabled={busy} className={primary}>Gắn với job</button>
        <button type="button" disabled={busy} onClick={() => void act(async () => { await send("PATCH", { receipt: x.order_code, ignored: true }); onGone(); })} className={btn}>Bỏ qua</button>
      </form>
    </li>
  );
}

// ── One request ───────────────────────────────────────────────────────────────

type Editing = "booked" | "failed" | "cancelled" | null;

function StatusForm({ r, to, busy, onSubmit, onClose }: { r: GrabRequest; to: Exclude<Editing, null>; busy: boolean; onSubmit: (body: Record<string, string>) => void; onClose: () => void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-md bg-slate-50 p-2.5">
      {to === "booked" ? <>
        <Field label="Mã đơn Grab"><input name="order_code" required autoFocus maxLength={80} defaultValue={r.order_code ?? ""} placeholder="IN-3-…" className={field} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Giá cước (đ)"><input name="fare" required inputMode="numeric" defaultValue={r.fare_vnd?.toLocaleString("vi-VN") ?? ""} placeholder="17.000" className={field} /></Field>
          <Field label="Tài xế"><input name="driver_name" maxLength={80} defaultValue={r.driver_name ?? ""} className={field} /></Field>
          <Field label="Biển số"><input name="plate" maxLength={20} defaultValue={r.plate ?? ""} className={field} /></Field>
        </div>
      </> : <>
        <Field label={to === "failed" ? "Vì sao không đặt được" : "Lý do hủy"}><input name="status_note" required autoFocus maxLength={300} className={field} /></Field>
        {to === "cancelled" && r.status === "booked" && (
          <Field label="Phí hủy Grab tính (đ)"><input name="cancel_fee" required inputMode="numeric" placeholder="Không mất phí: 0" className={field} /></Field>
        )}
      </>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy && <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />}{to === "cancelled" ? "Xác nhận hủy" : "Lưu"}</button>
        <button type="button" onClick={onClose} disabled={busy} className={btn}>Đóng</button>
      </div>
    </form>
  );
}

function End({ label, name, address, contact, phone }: { label: string; name: string; address: string; contact: string; phone: string }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="text-xs text-slate-600">{label}</p>
      <p className="font-semibold text-slate-900">{name}</p>
      <p className="break-words text-xs text-slate-600">{address}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-800">{contact}
        <a href={`tel:${phone}`} className="inline-flex items-center gap-1 tabular-nums text-blue-700 underline-offset-2 hover:underline"><Phone aria-hidden className="size-3" />{phone}</a>
      </p>
    </div>
  );
}

function RequestCard({ r, phoneOn, onChanged, onStale, onCopy }: { r: GrabRequest; phoneOn: boolean; onChanged: (r: GrabRequest) => void; onStale: () => void; onCopy: () => void }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const style = STATUS_STYLE[r.status];
  const look = r.job_todo === "look"; // stays on the list until a person says it is dealt with
  const move = (to: GrabStatus, body: Record<string, string | boolean> = {}) => save({ ...body, from: r.status, to });
  const save = async (body: Record<string, string | boolean>) => {
    setBusy(true);
    try {
      onChanged(await send("PATCH", { ...body, id: r.id }));
      setEditing(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      // Someone else moved it (their status is not the one on screen): show theirs.
      if ((e as { status?: number }).status === 409 && !/Mã đơn/.test(String(e))) onStale();
    } finally {
      setBusy(false);
    }
  };
  const copyText = async () => {
    const lines = [
      `Lấy: ${r.pickup_name}, ${r.pickup_address} (${r.pickup_contact} ${r.pickup_phone})`,
      `Giao: ${r.dropoff_name}, ${r.dropoff_address} (${r.dropoff_contact} ${r.dropoff_phone})`,
      ...(r.note ? [`Ghi chú: ${r.note}`] : []),
    ];
    try { await navigator.clipboard.writeText(lines.join("\n")); toast.success("Đã sao chép"); } catch { toast.error("Không sao chép được"); }
  };
  return (
    <li className={`flex flex-col gap-2 rounded-lg border bg-white p-3 text-sm ${look ? "border-red-400" : style.card}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${style.badge}`}><style.icon aria-hidden className="size-3.5" /> {GRAB_STATUS_LABEL[r.status]}</span>
        <span className="tabular-nums">#{r.id} · {when(r.created_at)}</span>
        <span>{r.created_by}</span>
        {r.other_phone && <span>Đặt trên máy khác</span>}
        {r.rebook_of && <span>Đặt lại lần {r.attempt - 1}, từ #{r.rebook_of}</span>}
        {r.job_id && <a href={`https://fleetweb-vn.cartrack.com/delivery/map?job=${r.job_id}`} target="_blank" rel="noreferrer" className="font-medium text-blue-800 underline-offset-2 hover:underline">Job {r.job_id}</a>}
        <button type="button" onClick={copyText} title="Sao chép địa chỉ và số điện thoại" className="ml-auto grid size-8 place-items-center rounded-md text-slate-600 hover:bg-slate-100"><Copy aria-hidden className="size-4" /><span className="sr-only">Sao chép địa chỉ</span></button>
      </div>
      <div className="flex items-start gap-2">
        <End label="Lấy" name={r.pickup_name} address={r.pickup_address} contact={r.pickup_contact} phone={r.pickup_phone} />
        <ArrowRight aria-hidden className="mt-5 size-4 shrink-0 text-slate-500" />
        <End label="Giao" name={r.dropoff_name} address={r.dropoff_address} contact={r.dropoff_contact} phone={r.dropoff_phone} />
      </div>
      {r.note && <p className="break-words text-xs text-slate-700">Ghi chú: {r.note}</p>}
      {r.order_code && (
        <p className="break-all text-xs text-slate-800">
          <span className="font-semibold tabular-nums">{r.fare_vnd ? formatVnd(r.fare_vnd) : ""}</span> · {r.order_code}
          {(r.driver_name || r.plate) && <span className="block">{[r.driver_name, r.plate].filter(Boolean).join(" · ")}</span>}
        </p>
      )}
      {r.status_note && <p className="break-words text-xs text-slate-800">Lý do: {r.status_note}{r.cancel_fee_vnd ? ` · Phí hủy ${formatVnd(r.cancel_fee_vnd)}` : ""}</p>}
      {phoneOn && missedByPhone(r) && <p className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm font-semibold text-red-800"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">Chưa đặt Grab: đã chờ điện thoại quá {PHONE_QUEUE_MIN} phút, sẽ không tự đặt nữa. Tự đặt trong app Grab rồi bấm Nhập đơn đã đặt, hoặc bấm Hủy và tạo lại.</span></p>}
      {r.job_note && (look
        ? <p className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm font-semibold text-red-800"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 break-words">{r.job_note}</span></p>
        : <p className="break-words text-xs text-slate-800">{r.job_note}</p>)}
      {!r.job_note && (r.job_todo === "complete" || r.job_todo === "rebook") && <p className="text-xs text-slate-800">{r.job_todo === "complete" ? "Đang chờ hoàn thành job trên Cartrack…" : "Đang chờ kiểm tra job để đặt lại…"}</p>}
      {r.other_phone && r.status === "booked" && <p className="text-xs text-slate-800">Chờ hóa đơn Grab gửi qua email. Nếu Grab hủy đơn này, bấm Hủy: không tự đặt lại.</p>}
      {r.updated_by && <p className="text-xs text-slate-600">Cập nhật: {r.updated_by} · {when(r.updated_at)}</p>}

      {editing ? <StatusForm r={r} to={editing} busy={busy} onSubmit={(b) => void move(editing, b)} onClose={() => setEditing(null)} /> : (
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {look && <button type="button" disabled={busy} onClick={() => void save({ handled: true })} className={primary}><CheckCircle2 aria-hidden className="size-4" /> Đã xử lý</button>}
          {r.status === "waiting" && <>
            <button type="button" onClick={() => setEditing("booked")} className={primary}><Bike aria-hidden className="size-4" /> Nhập đơn đã đặt</button>
            <button type="button" onClick={() => setEditing("failed")} className={btn}>Không đặt được</button>
          </>}
          {r.status === "placing" && <p role="status" className="flex items-center gap-2 text-xs text-slate-700"><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Điện thoại đang đặt đơn này. Đừng đặt thêm trong app Grab.</p>}
          {r.status === "booked" && <>
            <button type="button" disabled={busy} onClick={() => void move("done")} className={primary}>{busy ? <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> : <CheckCircle2 aria-hidden className="size-4" />} Xác nhận đã giao</button>
            <button type="button" onClick={() => setEditing("booked")} className={btn}><Pencil aria-hidden className="size-3.5" /> Sửa</button>
          </>}
          {/* Nobody knows whether Grab took it: ordering again unseen could buy it twice. */}
          {r.status === "failed" && isUnclear(r.status_note) && (
            <label className="flex w-full items-start gap-2 text-xs text-slate-800"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 size-4" /> Đã xem app Grab: không có đơn này</label>
          )}
          {r.status === "failed" && <button type="button" disabled={busy || (isUnclear(r.status_note) && !checked)} onClick={() => void move("waiting", { phone_on: phoneOn })} className={primary}><RotateCcw aria-hidden className="size-4" /> {phoneOn ? "Đặt lại" : "Đưa về chờ đặt"}</button>}
          {GRAB_OPEN.includes(r.status) && r.status !== "placing" && <button type="button" onClick={() => setEditing("cancelled")} className={btn}>Hủy</button>}
          {r.status === "done" && <button type="button" disabled={busy} onClick={() => void move("booked")} className={btn}><RotateCcw aria-hidden className="size-3.5" /> Đưa về đã đặt</button>}
          {(r.status === "done" || r.status === "cancelled") && <button type="button" onClick={onCopy} className={btn}><Plus aria-hidden className="size-3.5" /> Tạo lại</button>}
        </div>
      )}
    </li>
  );
}

// ── The page ──────────────────────────────────────────────────────────────────

/** On = real money without anyone tapping Book, so switching on asks once more. */
function PhoneSwitch({ phone, onChanged }: { phone: GrabPhone; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const online = phoneOnline(phone);
  const set = async (enabled: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/grab/phone", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      toast.success(enabled ? "Đã bật điện thoại đặt Grab" : "Đã tắt điện thoại đặt Grab");
      setAsking(false); onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  return (
    <div className={`flex flex-col gap-2 rounded-lg border p-3 text-sm ${phone.enabled ? "border-violet-300 bg-violet-50" : "border-slate-200 bg-slate-50"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Smartphone aria-hidden className="size-4 text-slate-700" />
        <span className="font-semibold text-slate-900">Điện thoại tự đặt: {phone.enabled ? "đang bật" : "đang tắt"}</span>
        {!asking && <button type="button" disabled={busy} onClick={() => (phone.enabled ? void set(false) : setAsking(true))} className={`${btn} ml-auto bg-white`}>{phone.enabled ? "Tắt" : "Bật…"}</button>}
      </div>
      <p className={`text-xs ${phone.enabled && !online ? "font-medium text-red-800" : "text-slate-700"}`}>
        {online ? "Điện thoại đang kết nối." : phone.last_seen_at ? `Mất kết nối với điện thoại từ ${when(phone.last_seen_at)}.` : "Điện thoại chưa kết nối lần nào."}
        {phone.enabled ? (online ? " Yêu cầu mới sẽ được đặt ngay." : ` Yêu cầu mới chưa được đặt, và quá ${PHONE_QUEUE_MIN} phút sẽ không tự đặt nữa. Kiểm tra pin và Wi-Fi của điện thoại.`) : " Yêu cầu mới phải đặt tay trong app Grab."}
      </p>
      {asking && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="w-full text-xs text-slate-900">Mỗi yêu cầu mới sẽ thành đơn Grab thật, công ty trả tiền, không hỏi lại. Yêu cầu đang chờ dưới {PHONE_QUEUE_MIN} phút cũng được đặt.</p>
          <button type="button" disabled={busy} onClick={() => void set(true)} className={primary}>Bật tự đặt</button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)} className={`${btn} bg-white`}>Thôi</button>
        </div>
      )}
    </div>
  );
}

/** `fromJob`: opened by "Gửi qua Grab" on a job, so start a request filled in from it. */
export function GrabRequestsPanel({ fromJob = null }: { fromJob?: number | null }) {
  /** null = the open list; otherwise one month, every status. */
  const [month, setMonth] = useState<string | null>(null);
  const [rows, setRows] = useState<GrabRequest[] | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  /** Which list the last answer was for; anything else is still on its way. */
  const wanted = `${month}|${reload}`;
  const [answered, setAnswered] = useState("");
  const loading = answered !== wanted;
  const [form, setForm] = useState<{ start: Start | null; key: number } | null>(null);
  const [phone, setPhone] = useState<GrabPhone | null>(null);
  const [receipts, setReceipts] = useState<GrabReceipt[]>([]);
  const phoneOn = !!phone?.enabled;
  const [jobError, setJobError] = useState("");
  const [jobLoading, setJobLoading] = useState(fromJob != null);

  useEffect(() => {
    if (fromJob == null) return;
    let current = true;
    jobPrefill(fromJob)
      .then((prefill) => { if (current) setForm((f) => ({ start: jobStart(prefill), key: (f?.key ?? 0) + 1 })); })
      .catch((e) => { if (current) setJobError(`Job ${fromJob}: ${e instanceof Error ? e.message : String(e)}`); })
      .finally(() => { if (current) setJobLoading(false); });
    return () => { current = false; };
  }, [fromJob]);

  useEffect(() => {
    let current = true; // a slow answer for a list already left must not replace this one
    fetch(`/api/admin/grab${month ? `?month=${month}` : ""}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
        if (current) { setRows(data.requests); setPhone(data.phone ?? null); setReceipts(data.receipts ?? []); setError(""); }
      })
      .catch((e) => { if (current) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (current) setAnswered(wanted); });
    return () => { current = false; };
  }, [month, wanted]);

  const looks = (rows ?? []).filter((r) => r.job_todo === "look").length;
  const show = (m: string | null) => { if (m === month) return; setRows(null); setMonth(m); };
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const openForm = (start: Start | null) => setForm((f) => ({ start, key: (f?.key ?? 0) + 1 }));
  // While the phone is ordering, look again every 15 s; it takes about five minutes. A
  // request it will not take (off, away, too old) must not keep the page asking.
  const working = !month && (rows ?? []).some((r) => r.status === "placing"
    || (r.status === "waiting" && phone?.enabled && phoneOnline(phone) && Date.parse(r.queued_at ?? "") > Date.parse(phone.last_seen_at ?? "") - PHONE_QUEUE_MIN * 60_000));
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 15_000);
    return () => clearInterval(t);
  }, [working, refresh]);
  const changed = (r: GrabRequest) => setRows((prev) => (prev ?? []).map((x) => (x.id === r.id ? r : x)).filter((x) => month || x.job_todo || GRAB_OPEN.includes(x.status)));

  const count = (s: GrabStatus) => (rows ?? []).filter((r) => r.status === s).length;
  const cost = (rows ?? []).reduce((sum, r) => sum + costOf(r), 0);
  const chip = (on: boolean) => `flex items-center gap-1.5 rounded px-2.5 py-1.5 ${on ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`;

  return (
    // Sized by its own width, not the screen's: the panel is 26rem on a wide screen.
    <section aria-label="Gửi qua Grab" className="@container flex flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Danh sách" className="flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
          <button type="button" aria-pressed={!month} onClick={() => show(null)} className={chip(!month)}><CircleDot aria-hidden className="size-3.5" /> Đang xử lý</button>
          <button type="button" aria-pressed={!!month} onClick={() => show(month ?? thisMonth())} className={chip(!!month)}>Theo tháng</button>
        </div>
        {month && (
          <div className="flex items-center gap-1 text-sm">
            <button type="button" aria-label="Tháng trước" onClick={() => show(shiftMonth(month, -1))} className="grid size-9 place-items-center rounded-md hover:bg-slate-200"><ChevronLeft aria-hidden className="size-4" /></button>
            <span className="min-w-20 text-center font-medium tabular-nums">{Number(month.slice(5))}/{month.slice(0, 4)}</span>
            <button type="button" aria-label="Tháng sau" disabled={month >= thisMonth()} onClick={() => show(shiftMonth(month, 1))} className="grid size-9 place-items-center rounded-md hover:bg-slate-200 disabled:opacity-40"><ChevronRight aria-hidden className="size-4" /></button>
          </div>
        )}
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={refresh} disabled={loading} title="Tải lại" className="grid size-9 place-items-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw aria-hidden className={`size-4 ${loading ? "motion-safe:animate-spin" : ""}`} /><span className="sr-only">Tải lại</span>
          </button>
          {!form && <button type="button" onClick={() => openForm(null)} className={primary}><Plus aria-hidden className="size-4" /> Yêu cầu mới</button>}
        </div>
      </header>

      {!month && phone?.set_up && <PhoneSwitch phone={phone} onChanged={refresh} />}
      {jobLoading && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Đang lấy thông tin job {fromJob}…</p>}
      {jobError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{jobError}</p>}
      {form && <NewRequest key={form.key} start={form.start} phoneOn={phoneOn} phoneLost={phoneOn && !!phone && !phoneOnline(phone)} onClose={() => setForm(null)} onSaved={() => { setForm(null); if (month) show(null); else refresh(); }} />}

      {!month && receipts.length > 0 && (
        <section aria-label="Hóa đơn Grab chưa gắn với job" className="flex flex-col gap-2">
          <p className="text-sm text-slate-800"><span className="font-semibold">{receipts.length} hóa đơn Grab chưa gắn với job.</span> Grab báo đã giao, nhưng chưa ai ghi đơn này vào danh sách.</p>
          <ul className="grid auto-rows-min grid-cols-1 gap-3 @2xl:grid-cols-2 @6xl:grid-cols-3">
            {receipts.map((x) => <ReceiptCard key={x.order_code} x={x} onStart={openForm} onGone={() => setReceipts((all) => all.filter((y) => y.order_code !== x.order_code))} />)}
          </ul>
        </section>
      )}
      {rows && rows.length > 0 && (
        <p className="text-sm text-slate-700 tabular-nums">
          {month
            ? <><span className="font-semibold text-slate-900">{formatVnd(cost)}</span> · {count("booked") + count("done")} chuyến{count("cancelled") > 0 && ` · ${count("cancelled")} đã hủy`}</>
            : <>{count("waiting")} chờ đặt{count("placing") > 0 && ` · ${count("placing")} đang đặt`} · {count("booked")} đang giao{count("failed") > 0 && ` · ${count("failed")} không đặt được`}{looks > 0 && <span className="font-semibold text-red-800"> · {looks} cần kiểm tra</span>}</>}
        </p>
      )}
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      {!rows && !error && <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Đang tải…</p>}
      {rows?.length === 0 && <p className="py-6 text-center text-sm text-slate-600">{month ? "Tháng này chưa có yêu cầu nào." : "Không có yêu cầu nào đang chờ."}</p>}

      <ul className="grid auto-rows-min grid-cols-1 gap-3 @2xl:grid-cols-2 @6xl:grid-cols-3">
        {(rows ?? []).map((r) => <RequestCard key={r.id} r={r} phoneOn={phoneOn} onChanged={changed} onStale={refresh} onCopy={() => openForm(copyStart(r))} />)}
      </ul>
    </section>
  );
}
