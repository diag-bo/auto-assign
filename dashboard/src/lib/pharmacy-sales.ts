import { pharmacistFetch } from "./labcenter";
import { amount, parseCsv, REPORT_URL, reportQuery } from "./pharmacy-revenue";

export async function payments(from: string, to: string, clock?: string) {
  const res = await pharmacistFetch(REPORT_URL + "?" + reportQuery(from, to, clock), {
    headers: { Accept: "text/csv, application/json, */*" },
  });
  if (!res?.ok) throw new Error("Labcenter pharmacy report unavailable");
  const [header, ...rows] = parseCsv(await res.text());
  const columns = header?.map(h => h.normalize().trim().toUpperCase());
  const vid = columns?.indexOf("VID");
  const received = columns?.indexOf("SỐ TIỀN THỰC NHẬN");
  if (!columns || vid < 0 || received < 0) throw new Error("Invalid Labcenter report");
  return rows.map(row => {
    const total = amount(row[received]);
    if (total === null) throw new Error("Invalid Labcenter payment");
    const orderCode = row[vid]?.trim() ?? "";
    return { code: orderCode, orderCode, total };
  });
}

async function stats(from: string, to: string, clock?: string) {
  const rows = await payments(from, to, clock);
  return { rows, orders: rows.length, revenue: rows.reduce((sum, r) => sum + r.total, 0) };
}

export const getSalesStats = (date: string, clock?: string) => stats(date, date, clock);
export const getMonthToDateStats = (date: string, clock?: string) => stats(date.slice(0, 7) + "-01", date, clock);
