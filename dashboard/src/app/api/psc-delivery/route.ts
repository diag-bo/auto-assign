/**
 * /qr "Giao Kết Quả / Vật Tư": a PSC sends results or supplies out to clients.
 *
 *   GET  ?q=…&psc=…  search that PSC's own clients (default drop-off = the PSC;
 *              accent-insensitive, 15 hits)
 *   POST       { pickup, deliveries: [{ customer_id, kind, note, files }] }
 *              → 202 at once; then per client a ONE-STOP collect job at the PSC,
 *                given to the client's driver — or a photo to-do added to the open
 *                one for that client. The hand-over at the client: lib/kqvt.ts.
 *                Reference "D002→Mai Hoàng Anh_05:43" (short client name).
 *
 * /sales books through the same route with `sales: 1` (query or body) and a sales
 * login: the clients are then the REP's own for whom that PSC may hold their items
 * (salesCustomers), not the PSC's.
 *
 * The dashboard books with `admin: 1` and the dashboard sign-in (admin_session): any
 * PSC, and every active client that PSC may hold items for — the /sales rule
 * (salesCustomers) without the owner filter. There a `transfer_code` per client may stand
 * in for the photo (parseBooking).
 *
 * Photos/files ride as public links in the drop-off note, uploaded through the same
 * Cartrack carrier as "Cập nhật công" (lib/cartrack-files.ts). The /qr page is open
 * to anyone with the link, so the pickup must be a known PSC and every client a real
 * Cartrack customer; the search never hands out the whole directory.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { BASE_URL, getHeaders, getCustomerById } from "@/lib/cartrack";
import { PSC_ROUTES } from "@/lib/psc-routes-data";
import { appendStopTodos, cancelBooking, collectTodo, goBooking, createCollectJob, deliverTodo, isNear, kqvtDropoff, servedPscs, loadBooked, parkCollect, loadPending, logBooking, pickCollector, planDelivery, pscClients, pscName, savePending, waitingKey, type KqvtEntry, type KqvtItem } from "@/lib/kqvt";
import { loadConfig } from "@/lib/config";
import { loadLeaveEntries } from "@/lib/leave-config";
import { shortCode } from "@/lib/psc-dup";
import { codeLabel, placeLabel } from "@/lib/place-label";
import { indexCustomer, rankCustomers, type Customer, type Indexed } from "@/lib/customer-search";
import { vnDate, vnTimestamp } from "@/lib/time";
import { acquireCreateLock, releaseCreateLock, pushRunLog } from "@/lib/smart-log-kv";
import { uploadToCartrack, proofUploadConfigured } from "@/lib/cartrack-files";
import { KINDS, parseBooking } from "@/lib/kqvt-request";
import { LAB_CUSTOMER_ID } from "@/lib/job-filters";
import { isOffDay } from "@/lib/off-days";
import { repClients, salesUser, type SalesUser } from "@/lib/sales-session";
import { adminUser } from "@/lib/admin-session";
import { sbSelect, sbSelectAll } from "@/lib/supabase-rest";

export const runtime = "nodejs";
export const preferredRegion = "sin1";
// The clock starts when the phone starts sending, and a PSC's photos can take most of a
// minute on a slow line; the upload and the trip run after that in after(). At 60 s a
// booking was cut off mid-upload — photo on the carrier, no trip, no log line (D048,
// 2026-12-04). Waiting is not billed CPU.
export const maxDuration = 300;


// Economy over speed (supervisor, 2026-10-15): ~2,300 customers is 3 Cartrack pages
// (~1.3 MB), fetched one after another, kept an HOUR per instance, and only when someone
// actually searches. A client created in Cartrack today can take up to that hour to
// appear. ponytail: per-instance; share it through Redis only if cold loads add up.
let dir: { at: number; rows: Map<string, Indexed> } | null = null;
let loading: Promise<Map<string, Indexed>> | null = null;
const DIR_TTL_MS = 60 * 60_000;
const PAGE = 1000;

async function page(n: number): Promise<Customer[]> {
  const res = await fetch(`${BASE_URL}/customers?page=${n}&limit=${PAGE}`, { headers: getHeaders("prod"), cache: "no-store" });
  if (!res.ok) throw new Error(`Cartrack HTTP ${res.status}`);
  return (await res.json()).data ?? [];
}

/** All customers, indexed; concurrent callers share one load. ~6.5s cold. */
function directory(): Promise<Map<string, Indexed>> {
  if (dir && Date.now() - dir.at < DIR_TTL_MS) return Promise.resolve(dir.rows);
  loading ??= (async () => {
    const rows = new Map<string, Indexed>();
    for (let n = 1; n <= 30; n++) {
      const list = await page(n);
      for (const c of list) rows.set(c.customer_id, indexCustomer(c));
      if (list.length < PAGE) break;
    }
    dir = { at: Date.now(), rows };
    return rows;
  })().finally(() => { loading = null; });
  return loading;
}

/** /sales: the rep's own active clients whose KQ/VT may be at `psc` — the PSC is
 *  their default drop-off, the one that takes it over when it closes (servedPscs),
 *  their alternate drop-off in a config rule, or D001 for every client (supervisor,
 *  2026-11-20; the reverse of /qr's rule). Read from Supabase: no Cartrack directory.
 *  `email` null = the dashboard: every client, whoever owns it. */
async function salesCustomers(email: string | null, psc: string, only?: string[]): Promise<Customer[]> {
  // `only`: the booking's own clients — the send check needs just those rows, so it
  // reads a handful instead of the whole list (~2,100 rows for D001, ~1 s).
  const onlyIds = only ? `&customer_id=in.(${only.join(",")})` : "";
  let scope = "";
  if (psc !== LAB_CUSTOMER_ID) {
    const alt = await sbSelect<{ pickup_customer_id: string }>("master_rules_read",
      `select=pickup_customer_id&active=eq.true&alternate_dropoff_customer_id=eq.${psc}`);
    const ids = [...new Set(alt.map((r) => r.pickup_customer_id).filter((id) => UUID.test(id)))];
    scope = `&or=(default_dropoff_id.in.(${servedPscs(psc).join(",")})${ids.length ? `,customer_id.in.(${ids.join(",")})` : ""})`;
  }
  const select = "customer_id,client_code,customer_name:cartrack->>customer_name,address_line_1:cartrack->>address_line_1";
  type Row = { customer_id: string; customer_name: string | null; address_line_1: string | null };
  // Paged: PostgREST stops at 1,000 rows without saying so, and D001's scope is every
  // active client (~2,140) — the dashboard's search missed half of them (2026-12-16).
  const rows: Row[] = email == null
    ? await sbSelectAll<Row>("master_clients_read", `select=${select}&is_active=eq.true${scope}${onlyIds}`, "customer_id.asc")
    : await repClients<{ customer_name: string | null; address_line_1: string | null }>(email, `is_active=eq.true${scope}${onlyIds}`, select);
  return rows.filter((r) => r.customer_name).map((r) => ({ customer_id: r.customer_id, customer_name: codeLabel(r.customer_name!), address_line_1: r.address_line_1 }));
}

/** The sales login when the request is in sales mode; null for /qr; "denied" for sales
 *  mode without a login. The mode is explicit so a rep's cookie never changes /qr.
 *  Admin mode (the dashboard) is the same with the dashboard sign-in; its `admin` flag
 *  tells the client list to take every owner's clients. */
type Booker = SalesUser & { admin?: true };
function salesMode(req: NextRequest, flag: unknown, adminFlag?: unknown): Booker | null | "denied" {
  if (adminFlag) { const u = adminUser(req); return u ? { ...u, admin: true } : "denied"; }
  if (!flag) return null;
  return salesUser(req) ?? "denied";
}

// Admin search reads every client the PSC may serve (~2,300 for D001) on each typed
// query; five minutes per instance keeps a search session to one Supabase read.
const adminScope = new Map<string, { at: number; rows: Customer[] }>();
const ADMIN_TTL_MS = 5 * 60_000;
async function bookerCustomers(rep: Booker, psc: string): Promise<Customer[]> {
  if (!rep.admin) return salesCustomers(rep.email, psc);
  const hit = adminScope.get(psc);
  if (hit && Date.now() - hit.at < ADMIN_TTL_MS) return hit.rows;
  const rows = await salesCustomers(null, psc);
  adminScope.set(psc, { at: Date.now(), rows });
  return rows;
}

export async function GET(req: NextRequest) {
  // ?pscs=1 (sales or dashboard) → every PSC's address, for the KQ/VT PSC picker.
  if (req.nextUrl.searchParams.has("pscs")) {
    if (!salesUser(req) && !adminUser(req)) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
    const ids = [...new Set(PSC_ROUTES.map((r) => r.pickup))];
    try {
      const rows = await sbSelect<{ customer_id: string; address: string | null }>("master_clients_read",
        `select=customer_id,address:cartrack->>address_line_1&customer_id=in.(${ids.join(",")})`);
      return NextResponse.json({ addresses: Object.fromEntries(rows.map((r) => [r.customer_id, r.address ?? ""])) });
    } catch (e) {
      return NextResponse.json({ error: String(e).slice(0, 200) }, { status: 502 });
    }
  }
  // ?booked=<PSC id>&date=YYYY-MM-DD → what that PSC booked that day, with where each is now.
  // &older=1 (the dashboard) adds its unfinished bookings from the days before.
  const booked = req.nextUrl.searchParams.get("booked");
  if (booked) {
    const date = req.nextUrl.searchParams.get("date") ?? vnDate();
    if (!PSC_ROUTES.some((r) => r.pickup === booked) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
    }
    try {
      return NextResponse.json({ bookings: await loadBooked(booked, date, req.nextUrl.searchParams.get("older") === "1") });
    } catch (e) {
      return NextResponse.json({ error: String(e).slice(0, 200) }, { status: 502 });
    }
  }
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const psc = req.nextUrl.searchParams.get("psc") ?? "";
  if (!PSC_ROUTES.some((r) => r.pickup === psc)) return NextResponse.json({ error: "Chi nhánh không hợp lệ." }, { status: 400 });
  const rep = salesMode(req, req.nextUrl.searchParams.get("sales"), req.nextUrl.searchParams.get("admin"));
  if (rep === "denied") return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  if (q.trim().length < 3) return NextResponse.json({ customers: [] });
  try {
    if (rep) return NextResponse.json({ customers: rankCustomers((await bookerCustomers(rep, psc)).map(indexCustomer), q) });
    const [rows, mine] = await Promise.all([directory(), pscClients(psc)]);
    return NextResponse.json({ customers: rankCustomers([...rows.values()].filter((c) => mine.has(c.customer_id)), q) });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 502 });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Answers as soon as the request is checked and locked; the upload and the creates run
 * in after() (supervisor, 2026-10-15: the PSC should not wait ~5s per trip). The
 * branch therefore never hears about a failed create — it lands in the run log as an
 * ERROR line for the dispatcher, who is the one acting on these trips anyway.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const route = PSC_ROUTES.find((r) => r.pickup === body?.pickup);
  if (!route) return NextResponse.json({ error: "Chi nhánh không hợp lệ." }, { status: 400 });
  const photoFallback = body?.photo_fallback === true;
  const deliveries = parseBooking(body, photoFallback, !!body?.admin);
  if (typeof deliveries === "string") return NextResponse.json({ error: deliveries }, { status: 400 });
  if (deliveries.some((d) => !UUID.test(d.customer_id))) {
    return NextResponse.json({ error: "Khách hàng không hợp lệ." }, { status: 400 });
  }
  const rep = salesMode(req, body?.sales, body?.admin);
  if (rep === "denied") return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  // Only the PSC's own clients (supervisor, 2026-11-03); the search shows no others.
  // From /sales: the rep's own clients for whom this PSC is allowed (salesCustomers).
  const asked = [...new Set(deliveries.map((d) => d.customer_id))];
  const mine = rep
    ? await salesCustomers(rep.admin ? null : rep.email, route.pickup, asked).then((l) => new Set(l.map((c) => c.customer_id))).catch(() => null)
    : await pscClients(route.pickup).catch(() => null);
  if (!mine) return NextResponse.json({ error: "Không kiểm tra được khách hàng. Thử lại sau." }, { status: 502 });
  if (deliveries.some((d) => !mine.has(d.customer_id))) {
    return NextResponse.json({ error: rep?.admin
      ? "Khách hàng này không nhận KQ/VT từ chi nhánh này."
      : rep
      ? "Chỉ đặt được cho khách hàng của bạn nhận KQ/VT từ chi nhánh này."
      : "Chỉ đặt được cho khách hàng có điểm giao mặc định là chi nhánh này." }, { status: 400 });
  }
  const allFiles = deliveries.flatMap((d) => d.files);
  if (allFiles.length && !proofUploadConfigured()) {
    return NextResponse.json({ error: "Chưa gửi được ảnh lúc này — báo điều phối." }, { status: 503 });
  }
  // A double tap re-sends the same set; one lock over the whole booking stops the twin.
  const lockKey = `psc-delivery:${route.pickup}:${deliveries.map((d) => d.customer_id).sort().join(",")}`;
  try {
    if (!(await acquireCreateLock(lockKey))) {
      return NextResponse.json({ error: "Yêu cầu này vừa được gửi. Đợi một lát rồi thử lại." }, { status: 409 });
    }
  } catch {
    return NextResponse.json({ error: "Không gửi được yêu cầu. Thử lại sau." }, { status: 502 });
  }

  const psc = shortCode(route.psc_pickup) + (rep ? ` (${rep.admin ? "Điều phối" : "Sales"} ${rep.name || rep.email})` : "");
  const failed = (who: string, why: string) =>
    pushRunLog([{ ts: vnTimestamp(), level: "ERROR", msg: `Giao KQ/VT FAILED - ${why} | ${psc} → ${who}` }]).catch(() => {});

  after(async () => {
    let sent = false;
    if (photoFallback) {
      await pushRunLog([{ ts: vnTimestamp(), level: "WARN", msg: `Giao KQ/VT - mạng chậm, ảnh không gửi kịp: tạo chuyến không kèm ảnh | ${psc}` }]).catch(() => {});
    }
    try {
      // The client's name: from this instance's directory if it holds one, else one
      // small lookup per client — never a whole-directory load just to name a trip.
      const infoOf = async (id: string) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const c: any = dir?.rows.get(id) ?? (await getCustomerById(id, "prod"))?.data;
        const lat = Number(c?.latitude), lon = Number(c?.longitude);
        return c?.customer_name
          ? { name: c.customer_name as string, at: Number.isFinite(lat) && Number.isFinite(lon) && lat && lon ? { lat, lon } : null }
          : null;
      };
      // One upload for the whole booking (one login, one lock), split back per client.
      // Only when there are files: the uploader refuses outright where it is not configured.
      // A failed upload never costs the trip (supervisor, 2026-12-03, after the carrier
      // appointment was cancelled and every upload came back "giữ 0/N tệp"): the trip
      // goes without photos and the run log says so.
      const links = allFiles.length
        ? await uploadToCartrack(allFiles).catch(async (e) => {
          await pushRunLog([{ ts: vnTimestamp(), level: "WARN", msg: `Giao KQ/VT - ảnh không lưu được (${String(e).slice(0, 80)}), tạo chuyến không kèm ảnh | ${psc}` }]).catch(() => {});
          return [] as string[];
        })
        : [];
      // Today's roster or none, and an unreadable leave sheet is not an empty one: either
      // missing → the collect job goes out driverless, for the dispatcher.
      const [config, leave] = await Promise.all([
        loadConfig({ requireCurrentDay: true }).catch(() => null),
        loadLeaveEntries().catch(() => null),
      ]);
      const pending = await loadPending();
      const log = `${route.pickup}:${vnDate()}`;
      let li = 0;
      for (const d of deliveries) {
        const mine = links.slice(li, li += d.files.length);
        const info = await infoOf(d.customer_id);
        const full = info?.name;
        if (!full) { await failed(d.customer_id, "không có khách hàng này trên Cartrack"); continue; }
        const client = placeLabel(full);
        const item: KqvtItem = { text: KINDS[d.kind].items.join(" + "), note: d.note, links: mine, log, bid: crypto.randomUUID().slice(0, 8) };
        // The PSC's own record (shown on /qr), written once the booking is safely held.
        const record = () => logBooking(log, { bid: item.bid!, ts: vnTimestamp().slice(11, 16), client, text: item.text, note: item.note, links: mine }).catch(() => {});
        // Under NEAR_KM by road → one direct PSC → client job; else multi-leg clients ride
        // the return trips to their default drop-off (lib/kqvt.ts). Near wins.
        const { dropoff, early } = await kqvtDropoff(d.customer_id);
        const near = route.lat != null && route.lon != null && await isNear({ lat: route.lat, lon: route.lon }, info.at).catch(() => false);
        const plan = near
          ? { collectAt: route.pickup, hops: [] as string[], autoAssign: true }
          // A closed PSC's clinic booked by its open next best (servedPscs) is that PSC's own.
          : planDelivery(route.pickup, dropoff && servedPscs(route.pickup).includes(dropoff) ? route.pickup : dropoff);
        const route_ = plan.hops.map(pscName).join(" → ");

        // Same client, collect job not yet set off → add to it rather than make another.
        // The NEWEST one: an older one that set off stays on the list until collected.
        // A multi-leg one only while its items still wait here for their first ride —
        // it has no job yet, so the item just joins the list.
        const open = pending.filter((e) => e.client_id === d.customer_id && !e.holder && e.psc === plan.collectAt && !!e.direct === near &&
          (e.origin ? e.job_id < 0 && e.at === route.pickup && !e.leg_job : e.psc === route.pickup))
          .sort((a, b) => b.created_ms - a.created_ms)[0];
        if (open) {
          const adds = { [open.psc]: [collectTodo(item, client)], ...(open.direct ? { [open.client_id]: [deliverTodo(item)] } : {}) };
          const r = open.job_id < 0 ? "ok" : await appendStopTodos(open.job_id, adds, "prod", mine).catch(() => "failed" as const);
          if (r === "ok") {
            open.items.push(item);
            await savePending(open);
            await record();
            await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `${open.job_id < 0 ? "KQ/VT" : `Job ${open.job_id}`} - thêm ${item.text} vào chuyến lấy KQ/VT | ${psc} → ${client}` }]).catch(() => {});
            continue;
          }
          // Set off already, gone, or the write did not hold: a new collect job below.
        }

        const base: KqvtEntry = {
          job_id: 0, psc: plan.collectAt, psc_name: pscName(plan.collectAt), client_id: d.customer_id, client_name: client,
          items: [item], created_ms: Date.now(),
        };
        sent = true;

        // Multi-leg: no job yet. The item waits on the list and rides the return trips;
        // its collect job is made at the drop-off when it arrives (lib/kqvt.ts).
        if (plan.hops.length) {
          const entry: KqvtEntry = { ...base, job_id: waitingKey(), origin: route.pickup, at: route.pickup, hops: plan.hops, ...(early ? { early: true } : {}) };
          await savePending(entry);
          pending.push(entry);
          await record();
          await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `KQ/VT ${item.text} chờ chuyến về qua ${route_} | ${psc} → ${client}` }]).catch(() => {});
          continue;
        }

        // Only a direct job is given at booking. Every one-stop collect job is parked
        // (supervisor, 2026-11-16 — fixed clients too): the cycle hands it to the driver
        // of the client's pickup, or one nearby, once they are at the PSC (lib/kqvt.ts).
        // On an off day not even that one: dispatch hands out every trip (user, 2027-01-01).
        const who = near && !isOffDay(vnDate()) && plan.autoAssign && config && leave ? await pickCollector(config, leave, d.customer_id, route, "prod", true).catch(() => null) : null;
        const res = await createCollectJob(base, "", who, "prod", near);
        if (!res.jobId) {
          console.error("[psc-delivery] create failed:", res.status, JSON.stringify(res.body).slice(0, 300));
          await failed(client, res.status >= 500 ? `chưa xác nhận được (${res.status}), kiểm tra trước khi tạo lại` : `Cartrack từ chối (${res.status})`);
          continue;
        }
        const entry: KqvtEntry = {
          ...base, job_id: res.jobId, collector: res.driverId ?? undefined, collector_name: res.driverId ? who?.name ?? undefined : undefined,
          ...(near ? { direct: true } : {}),
          ...(!near ? { smart: true } : {}),
        };
        await savePending(entry);
        pending.push(entry);
        if (entry.smart) await parkCollect(res.jobId, "prod").catch(() => null);
        await record();
        await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `Job ${res.jobId} - ${near ? "giao trực tiếp" : "lấy"} ${item.text}${near ? "" : " tại PSC"}: ${res.driverId ? who?.name ?? "tài xế" : entry.smart ? "đỗ chờ tài xế lấy mẫu tại khách" : "chờ điều phối"} | ${psc} → ${client}` }]).catch(() => {});
      }
    } catch (e) {
      console.error("[psc-delivery] error:", e);
      await failed(deliveries.length === 1 ? deliveries[0].customer_id : `${deliveries.length} khách hàng`, String(e).slice(0, 120));
      // Nothing created yet (directory or upload failed) → free the booking to retry at once.
      if (!sent) await releaseCreateLock(lockKey).catch(() => {});
    }
  });

  return NextResponse.json({ accepted: true, count: deliveries.length }, { status: 202 });
}

/** The PSC calls off one of its own bookings: ?booked=<PSC id>&date=YYYY-MM-DD&bid=… —
 *  only while nobody has taken the item (lib/kqvt.ts cancelBooking). */
export async function DELETE(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const psc = p.get("booked") ?? "";
  const date = p.get("date") ?? "";
  const bid = p.get("bid") ?? "";
  const route = PSC_ROUTES.find((r) => r.pickup === psc);
  if (!route || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[0-9a-f]{8}$/.test(bid)) {
    return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
  }
  try {
    const r = await cancelBooking(psc, date, bid, "prod");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `KQ/VT ${r.text} - PSC huỷ | ${shortCode(route.psc_pickup)} → ${r.client}` }]).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200) }, { status: 502 });
  }
}

/** PATCH ?booked=<PSC id>&date=&bid= — the PSC's "Giao ngay" on one waiting item. */
export async function PATCH(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const psc = p.get("booked") ?? "";
  const date = p.get("date") ?? "";
  const bid = p.get("bid") ?? "";
  const route = PSC_ROUTES.find((r) => r.pickup === psc);
  if (!route || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[0-9a-f]{8}$/.test(bid)) {
    return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
  }
  try {
    const r = await goBooking(psc, date, bid, "prod");
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await pushRunLog([{ ts: vnTimestamp(), level: "INFO", msg: `Job ${r.from} → Job ${r.jobId} - KQ/VT giao ngay tận nơi (bấm từ danh sách chi nhánh) | ${shortCode(route.psc_pickup)} → ${r.client}` }]).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200) }, { status: 502 });
  }
}
