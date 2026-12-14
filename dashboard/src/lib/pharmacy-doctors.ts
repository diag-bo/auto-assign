import { receptionistFetch } from "./labcenter";
import { getMonthToDateInvoices, type KiotInvoice } from "./kiotviet";
import { missingPharmacySupabaseEnv, sbSelectAll } from "./supabase-rest";
import { addDays, vnDate } from "./time";

// ── Pharmacy revenue by prescribing doctor, month to date ────────────────────
// Three systems, joined on two keys (verified on November 2026, 93% of revenue
// reached a doctor; the rest were genuine walk-in sales with no visit):
//
//   KiotViet invoice.OrderCode ("DH000534")
//     = Sapoche pharmacy order.kiotviet_order_code      → its reference_vid (the visit)
//     = Sapoche prescription request.access_number      → doctor_name
//
// Both Sapoche reads work on the receptionist login the /sales pages already use;
// no pharmacist account is needed.

const PHARMACY_ORDERS = "https://api.labcenter.vn/spc-pos/api/pharmacy/orders";
const PRESCRIPTIONS = "https://api-bknd.labcenter.vn/api/v1/user/prescription-requests/list";

/** How far before the month a pharmacy order / prescription may have been made for
 *  an invoice issued in it. Measured Nov 2026: every order was made at most 2 hours
 *  before its invoice. */
const ORDER_LOOKBACK_DAYS = 3;
const PRESCRIPTION_LOOKBACK_DAYS = 120;
const PARALLEL = 25;

interface PharmacyOrder {
  kiotviet_order_code: string | null;
  reference_vid: string | null;
  status: string;
}

async function labcenterJson(url: string): Promise<{ data?: unknown }> {
  const res = await receptionistFetch(url);
  if (!res?.ok) throw new Error(`Labcenter ${res?.status ?? "chưa đăng nhập được"}: ${url.split("?")[0]}`);
  return res.json();
}

/** One query per day, all at once. The list costs ~50 ms per row it returns (it
 *  signs a PDF link for each), so a month in one call took 6–13 s; days in
 *  parallel take ~2 s. A day is ~10 orders, far under the 1000 page — the `meta`
 *  block can't confirm that (its `total` echoes the page size), so a full page
 *  throws rather than silently dropping orders. */
async function pharmacyOrders(from: string, to: string): Promise<PharmacyOrder[]> {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const perDay = await Promise.all(
    days.map(async (d) => {
      const j = await labcenterJson(
        `${PHARMACY_ORDERS}?page=1&per_page=1000&created_at_from=${d}T00:00:00.000000&created_at_to=${d}T23:59:59.999999`
      );
      const rows = (j.data ?? []) as PharmacyOrder[];
      if (rows.length >= 1000) throw new Error(`Sapoche: ${d} có hơn 1000 đơn thuốc`);
      return rows;
    })
  );
  return perDay.flat();
}

/** "  BS.  Trần Thanh An" → "BS. Trần Thanh An" */
function cleanName(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

/** Distinct doctors who wrote a prescription for this visit. */
async function doctorsOfVisit(vid: string, from: string, to: string): Promise<string[]> {
  const j = await labcenterJson(
    `${PRESCRIPTIONS}?page=1&per_page=100&access_number=${encodeURIComponent(vid)}` +
      `&from=${from}T00:00:00.000Z&to=${to}T23:59:59.999Z`
  );
  const rows = (j.data ?? []) as { access_number: string; doctor_name: string | null }[];
  return [...new Set(rows.filter((p) => p.access_number === vid).map((p) => cleanName(p.doctor_name)).filter(Boolean))];
}

export interface DoctorLine {
  name: string;
  revenue: number;
  invoices: number;
}

export interface DoctorReport {
  month: string; // YYYY-MM
  total: number;
  invoices: number;
  doctors: DoctorLine[]; // highest revenue first
  unlinked: { revenue: number; invoices: number }; // no visit / prescription behind the sale
  /** Conversion of prescriptions the shelf could fill; an error message when it
   *  could not be read (the revenue part above is still right). */
  stocked: StockedReport | { error: string };
}

// ── Conversion of FULLY STOCKED prescriptions ────────────────────────────────
// "Of the prescriptions we could have filled completely, how many were bought?"
// isolates conversion from stock: a prescription the shelf could not fill is lost
// for a different reason.
//
// Fully stocked = every line of it (quantity > 0, not marked "ignore") had its drug
// in stock, in at least the prescribed quantity, at the START of the day it was
// written — `pharmacy_rx_fill.filled`, the same measure as the fill rate. That is a
// proxy: stock at the moment of prescribing is not recorded, only the morning count,
// so a drug sold out during the day still reads as in stock. A line whose drug is not
// identified yet reads as NOT in stock. Days with no morning count are left out.
//
// Bought = the prescription's visit (Labcenter access_number) has a KiotViet invoice
// this month, through the same pharmacy-order link as the revenue above; partly
// bought counts as bought. Prescription lines reach Supabase the morning after
// (pharmacy-sync.ts), so today's prescriptions are not in yet.

export interface RxFillLine {
  rx_id: number;
  rx_day: string;
  quantity: number;
  map_state: string; // mapped | unmapped | ignore
  measured: boolean;
  filled: boolean | null;
}

export interface RxRequestInfo {
  visit: string | null; // access_number
  doctor: string;
}

export interface StockedDoctorLine {
  name: string;
  stocked: number; // fully stocked prescriptions
  bought: number; // of those, bought
}

export interface StockedReport {
  from: string | null; // first / last prescription day measured
  to: string | null;
  prescriptions: number; // measured
  unmeasured: number; // no morning stock count that day
  stocked: { count: number; bought: number; revenue: number };
  short: { count: number; bought: number };
  doctors: StockedDoctorLine[]; // most fully stocked prescriptions first
}

const NO_DOCTOR = "(không rõ bác sĩ)";

export function stockedConversion(
  lines: RxFillLine[],
  rxInfo: Map<number, RxRequestInfo>,
  revenueByVisit: Map<string, number>
): StockedReport {
  const byRx = new Map<number, RxFillLine[]>();
  for (const l of lines) {
    if (l.map_state === "ignore" || !(Number(l.quantity) > 0)) continue;
    const arr = byRx.get(l.rx_id) ?? byRx.set(l.rx_id, []).get(l.rx_id)!;
    arr.push(l);
  }

  const out: StockedReport = {
    from: null, to: null, prescriptions: 0, unmeasured: 0,
    stocked: { count: 0, bought: 0, revenue: 0 }, short: { count: 0, bought: 0 }, doctors: [],
  };
  const doctors = new Map<string, StockedDoctorLine>();
  const boughtVisits = new Set<string>();
  for (const [rxId, rxLines] of byRx) {
    // A request missing from Labcenter's list (deleted) cannot be judged bought or not.
    const info = rxInfo.get(rxId);
    if (!info) continue;
    if (rxLines.some((l) => !l.measured)) {
      out.unmeasured++;
      continue;
    }
    out.prescriptions++;
    const day = rxLines[0].rx_day;
    if (!out.from || day < out.from) out.from = day;
    if (!out.to || day > out.to) out.to = day;
    const bought = !!info.visit && revenueByVisit.has(info.visit);
    if (rxLines.every((l) => l.filled === true)) {
      out.stocked.count++;
      const name = info.doctor || NO_DOCTOR;
      const d = doctors.get(name) ?? doctors.set(name, { name, stocked: 0, bought: 0 }).get(name)!;
      d.stocked++;
      if (bought) {
        out.stocked.bought++;
        d.bought++;
        boughtVisits.add(info.visit!);
      }
    } else {
      out.short.count++;
      if (bought) out.short.bought++;
    }
  }
  // A visit's invoices once, however many of its prescriptions were fully stocked.
  for (const v of boughtVisits) out.stocked.revenue += revenueByVisit.get(v) ?? 0;
  out.doctors = [...doctors.values()].sort((a, b) => b.stocked - a.stocked || b.bought - a.bought || a.name.localeCompare(b.name, "vi"));
  return out;
}

/** Every prescription request written on `day` (VN), with its visit and doctor. */
async function prescriptionsOn(day: string): Promise<{ id: number; access_number: string | null; doctor_name: string | null }[]> {
  const out: { id: number; access_number: string | null; doctor_name: string | null }[] = [];
  for (let page = 1; ; page++) {
    const j = await labcenterJson(
      `${PRESCRIPTIONS}?page=${page}&per_page=100&from=${addDays(day, -1)}T17:00:00.000Z&to=${day}T16:59:59.999Z`
    );
    const rows = (j.data ?? []) as { id: number; access_number: string | null; doctor_name: string | null }[];
    out.push(...rows);
    if (rows.length < 100) return out;
  }
}

/** Prescription lines with their morning-stock verdict, and who wrote each request. */
async function loadStockedInputs(from: string, to: string): Promise<{ lines: RxFillLine[]; rxInfo: Map<number, RxRequestInfo> }> {
  const missing = missingPharmacySupabaseEnv();
  if (missing.length) throw new Error(`thiếu ${missing.join(", ")}`);
  const lines = await sbSelectAll<RxFillLine>(
    "pharmacy_rx_fill",
    `select=rx_id,line_no,rx_day,quantity,map_state,measured,filled&rx_day=gte.${from}&rx_day=lte.${to}`,
    "rx_id.asc,line_no.asc"
  );
  const days = [...new Set(lines.map((l) => l.rx_day))].sort();
  const perDay = await Promise.all(days.map(prescriptionsOn));
  const rxInfo = new Map<number, RxRequestInfo>();
  for (const r of perDay.flat()) rxInfo.set(Number(r.id), { visit: r.access_number || null, doctor: cleanName(r.doctor_name) });
  return { lines, rxInfo };
}

/** Group invoices by the doctor(s) behind them. A visit with prescriptions from
 *  several doctors is split evenly — nothing says which line came from whom — so
 *  the doctors still add up to the month's revenue. */
export function groupByDoctor(
  invoices: KiotInvoice[],
  doctorsByOrderCode: Map<string, string[]>
): Omit<DoctorReport, "month" | "stocked"> {
  const byName = new Map<string, DoctorLine>();
  const unlinked = { revenue: 0, invoices: 0 };
  let total = 0;
  for (const inv of invoices) {
    total += inv.total;
    const names = doctorsByOrderCode.get(inv.orderCode) ?? [];
    if (names.length === 0) {
      unlinked.revenue += inv.total;
      unlinked.invoices++;
      continue;
    }
    for (const name of names) {
      const line = byName.get(name) ?? byName.set(name, { name, revenue: 0, invoices: 0 }).get(name)!;
      line.revenue += inv.total / names.length;
      line.invoices++;
    }
  }
  const doctors = [...byName.values()]
    .map((d) => ({ ...d, revenue: Math.round(d.revenue) }))
    .sort((a, b) => b.revenue - a.revenue);
  return { total, invoices: invoices.length, doctors, unlinked };
}

export async function getDoctorRevenueMtd(date: string = vnDate()): Promise<DoctorReport> {
  const monthStart = `${date.slice(0, 7)}-01`;
  const to = addDays(date, 1);
  const [invoices, orders, stockedInputs] = await Promise.all([
    getMonthToDateInvoices(date),
    pharmacyOrders(addDays(monthStart, -ORDER_LOOKBACK_DAYS), to),
    loadStockedInputs(monthStart, date).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })),
  ]);

  // A cancelled order can share its KiotViet code with the one re-made after it.
  const visitByOrderCode = new Map<string, string>();
  for (const o of orders) {
    if (!o.kiotviet_order_code || !o.reference_vid) continue;
    if (o.status === "canceled" && visitByOrderCode.has(o.kiotviet_order_code)) continue;
    visitByOrderCode.set(o.kiotviet_order_code, o.reference_vid);
  }

  const visits = [...new Set(invoices.map((i) => visitByOrderCode.get(i.orderCode)).filter((v): v is string => !!v))];
  const prescFrom = addDays(monthStart, -PRESCRIPTION_LOOKBACK_DAYS);
  const doctorsByVisit = new Map<string, string[]>();
  for (let i = 0; i < visits.length; i += PARALLEL) {
    const batch = visits.slice(i, i + PARALLEL);
    const found = await Promise.all(batch.map((v) => doctorsOfVisit(v, prescFrom, to)));
    batch.forEach((v, k) => doctorsByVisit.set(v, found[k]));
  }

  const doctorsByOrderCode = new Map<string, string[]>();
  for (const [code, vid] of visitByOrderCode) doctorsByOrderCode.set(code, doctorsByVisit.get(vid) ?? []);

  const revenueByVisit = new Map<string, number>();
  for (const inv of invoices) {
    const vid = visitByOrderCode.get(inv.orderCode);
    if (vid) revenueByVisit.set(vid, (revenueByVisit.get(vid) ?? 0) + inv.total);
  }
  if ("error" in stockedInputs) console.error("[bacsi] fully stocked conversion:", stockedInputs.error);
  const stocked =
    "error" in stockedInputs ? stockedInputs : stockedConversion(stockedInputs.lines, stockedInputs.rxInfo, revenueByVisit);

  return { month: date.slice(0, 7), ...groupByDoctor(invoices, doctorsByOrderCode), stocked };
}
