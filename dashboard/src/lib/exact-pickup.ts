import { jsonRpc, type Env } from "./cartrack";

/**
 * Give an EXISTING job an exact pickup time: a window whose start equals its end.
 *
 * The REST PUT refuses a zero-length window (422), so this is the one stop edit that
 * goes through fleetweb's `delivery_update_job`, the call Cartrack's own edit form makes
 * (payload captured 2026-12-22, job 34578693, 18:00-18:00). That call is a FULL REPLACE:
 * any stop field left out is cleared, to-dos included, without an error. So every field
 * the form sends is echoed from a fresh read, and the job is read again afterwards.
 *
 * Anything unfamiliar in the read returns null and nothing is sent; the caller then
 * writes the ordinary 30-minute window through REST.
 */

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const orNull = (v: unknown) => v ?? null;
/** "18:00:00+07" -> "18:00:00+07:00"; Cartrack uses both, the write is strict. */
const fullOffset = (t: string) => t.replace(/([+-]\d{2})$/, "$1:00");

const stopsOf = (job: Raw): Raw[] | null => {
  const stops = job.stop ?? job.stops;
  return Array.isArray(stops) && stops.length > 0 && stops.every(isObj) ? (stops as Raw[]) : null;
};

/** Every key the edit form sends for a stop must be present in the read: a missing one
 *  means the shape changed, and sending without it would clear it. */
const ECHOED = [
  "clientReference", "addressLine1", "addressLine2", "postalCode", "countryId", "email",
  "contactCode", "contactNumber", "note", "isAddressLocked", "latitude", "longitude",
  "priority", "duration",
] as const;

/** The full `delivery_update_job` data for the job with only its pickup time changed.
 *  `hms` is "HH:MM:SS". Null = do not send. */
export function exactPickupPayload(job: unknown, hms: string): Raw | null {
  if (!isObj(job) || !Number.isSafeInteger(job.jobId) || !/^\d{2}:\d{2}:\d{2}$/.test(hms)) return null;
  const stops = stopsOf(job);
  if (!stops || stops.filter((s) => s.stopTypeId === 1).length !== 1) return null;

  const out: Raw[] = [];
  for (const s of stops) {
    if (!s.stopId || !s.stopTypeId || !s.customerId) return null;
    // Work has begun: a replace would race the driver's own taps.
    if (s.stopStatusId !== 1 || s.activityStartedTs || s.activityArrivedTs || s.activityCompletedTs) return null;
    if (ECHOED.some((k) => !(k in s)) || typeof s.duration !== "number") return null;
    if (!Array.isArray(s.todos) || !Array.isArray(s.deliveryWindows)) return null;

    const todos: Raw[] = [];
    for (const t of s.todos) {
      // The id is what makes Cartrack keep a to-do instead of recreating it.
      if (!isObj(t) || !t.stopTodoId || !t.todoTypeId || typeof t.isRequired !== "boolean") return null;
      todos.push({ todoTypeId: t.todoTypeId, description: orNull(t.description), isRequired: t.isRequired, stopTodoId: t.stopTodoId });
    }

    let deliveryWindows: Raw[];
    if (s.stopTypeId === 1) {
      const at = `${hms}+07:00`;
      deliveryWindows = [{ timeFrom: at, timeTo: at, fromDayOffset: 0, toDayOffset: 0 }];
    } else {
      deliveryWindows = [];
      for (const w of s.deliveryWindows) {
        if (!isObj(w) || typeof w.timeFrom !== "string" || typeof w.timeTo !== "string") return null;
        deliveryWindows.push({
          timeFrom: fullOffset(w.timeFrom), timeTo: fullOffset(w.timeTo),
          fromDayOffset: w.fromDayOffset ?? 0, toDayOffset: w.toDayOffset ?? 0,
        });
      }
    }

    const hasGps = s.latitude != null && s.longitude != null;
    out.push({
      stopId: s.stopId,
      customer: null,
      stopTypeId: s.stopTypeId,
      // No customerName: only the id identifies the customer (AGENTS.md rule 19).
      customerId: s.customerId,
      clientReference: orNull(s.clientReference),
      addressLine1: orNull(s.addressLine1),
      addressLine2: orNull(s.addressLine2),
      postalCode: orNull(s.postalCode),
      // The form sends these three as strings, and an empty email as null.
      countryId: s.countryId == null ? null : String(s.countryId),
      latitude: s.latitude == null ? null : String(s.latitude),
      longitude: s.longitude == null ? null : String(s.longitude),
      latLng: hasGps ? `${s.latitude},${s.longitude}` : null,
      email: s.email || null,
      contactCode: orNull(s.contactCode),
      contactNumber: orNull(s.contactNumber),
      note: s.note ?? "",
      saveToAddressBook: false,
      isAddressLocked: s.isAddressLocked ?? false,
      todos,
      country: null,
      priority: orNull(s.priority),
      duration: s.duration,
      deliveryWindows,
    });
  }
  return { jobId: job.jobId, stops: out, checkWindowOrder: false };
}

/** What the replace lost or altered besides the pickup time, by field name. Empty = intact. */
export function lostFields(before: unknown, after: unknown): string[] {
  const b = isObj(before) ? stopsOf(before) : null;
  const a = isObj(after) ? stopsOf(after) : null;
  if (!b || !a) return ["stops"];
  const lost: string[] = [];
  const norm = (v: unknown) => (v == null ? "" : String(v));
  if (a.length !== b.length) lost.push("stops");
  for (const k of ["referenceNumber", "scheduledDeliveryTs", "sendToDriverAt"]) {
    if (norm((before as Raw)[k]) !== norm((after as Raw)[k])) lost.push(k);
  }
  for (const k of ["labels", "jobItem"]) {
    const n = (j: unknown) => { const v = (j as Raw)[k]; return Array.isArray(v) ? v.length : 0; };
    if (n(before) !== n(after)) lost.push(k);
  }
  const todoKey = (s: Raw) => JSON.stringify((Array.isArray(s.todos) ? (s.todos as Raw[]) : [])
    .map((t) => [t.stopTodoId, t.todoTypeId, norm(t.description), t.isRequired])
    .sort((x, y) => Number(x[0]) - Number(y[0])));
  const windowKey = (s: Raw) => JSON.stringify((Array.isArray(s.deliveryWindows) ? (s.deliveryWindows as Raw[]) : [])
    .map((w) => [fullOffset(norm(w.timeFrom)), fullOffset(norm(w.timeTo))]));
  for (const s of b) {
    const now = a.find((x) => x.stopId === s.stopId);
    const where = s.stopTypeId === 1 ? "pickup" : "dropoff";
    if (!now) { lost.push(`${where}.stop`); continue; }
    for (const k of ["customerId", "customerName", ...ECHOED]) {
      if (norm(s[k]) !== norm(now[k])) lost.push(`${where}.${k}`);
    }
    if (todoKey(s) !== todoKey(now)) lost.push(`${where}.todos`);
    if (s.stopTypeId !== 1 && windowKey(s) !== windowKey(now)) lost.push(`${where}.deliveryWindows`);
  }
  return lost;
}

function pickupIsExact(job: unknown, hms: string): boolean {
  const pickup = isObj(job) ? stopsOf(job)?.find((s) => s.stopTypeId === 1) : undefined;
  const w = Array.isArray(pickup?.deliveryWindows) ? (pickup.deliveryWindows as Raw[])[0] : undefined;
  return String(w?.timeFrom ?? "").slice(0, 8) === hms && String(w?.timeTo ?? "").slice(0, 8) === hms;
}

async function readRaw(jobId: number, env: Env): Promise<Raw | null> {
  const out = await jsonRpc<{ jobs?: unknown[] }>("delivery_get_job_details", { data: { jobIds: [jobId] } }, { env });
  const job = out.ok ? out.result?.jobs?.[0] : undefined;
  return isObj(job) && job.jobId === jobId ? job : null;
}

export type ExactPickupResult =
  /** `lost` lists fields that did not survive; `unverified` = the read-back failed. */
  | { ok: true; lost: string[]; unverified?: boolean }
  /** The time is not exact: write the 30-minute window instead. */
  | { ok: false; reason: string; lost: string[] };

export async function setExactPickupTime(jobId: number, hms: string, env: Env = "prod"): Promise<ExactPickupResult> {
  const before = await readRaw(jobId, env);
  if (!before) return { ok: false, reason: "không đọc được job", lost: [] };
  const data = exactPickupPayload(before, hms);
  if (!data) return { ok: false, reason: "dữ liệu job không đủ để ghi lại an toàn", lost: [] };

  const res = await jsonRpc("delivery_update_job", { data }, { env });
  // Refused outright: nothing was written. A request that may have landed (`sent`) is
  // settled by the read below, like a success.
  if (!res.ok && !res.sent) return { ok: false, reason: res.error, lost: [] };

  const after = await readRaw(jobId, env);
  if (!after) {
    return res.ok ? { ok: true, lost: [], unverified: true } : { ok: false, reason: res.error, lost: [] };
  }
  const lost = lostFields(before, after);
  return pickupIsExact(after, hms)
    ? { ok: true, lost }
    : { ok: false, reason: "Cartrack không lưu giờ chính xác", lost };
}
