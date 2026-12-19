import { sharedRedis } from "./redis";
import { vnDate, addDays } from "./time";
import { addManyParts, type KiotCategory, type NewKiotDrug } from "./kiotviet-drug";

// ── KiotViet sales stats (revenue + order count) ─────────────────────────────
// Auth is the internal web session, obtained one of two ways:
//
//   1. auto-login — KIOTVIET_USERNAME/PASSWORD against api/account/login. Mints a
//                   token, caches it in Redis, renews before expiry. No upkeep.
//   2. pasted     — KIOTVIET_SESSION_TOKEN copied from a browser. Fallback for when
//                   credentials aren't configured; dies after ~28 days.
//
// The official Public API was tried and REMOVED. Its client_credentials login worked,
// but every invoice query came back 403 "Invalid Role" — a permission grant that has
// to be made inside KiotViet admin and never took effect. It also can't be reached by
// the SSO password grant (`grant_types_supported` omits `password`), so there was no
// way to drive it from credentials alone. Don't reintroduce it without first
// confirming a plain /invoices call returns 200.

const INTERNAL_API_URL = "https://api-man1.kiotviet.vn";

const RETAILER = process.env.KIOTVIET_RETAILER ?? "nhathuocdiag";
const BRANCH_ID = Number(process.env.KIOTVIET_BRANCH_ID ?? 95562);
const GROUP_ID = process.env.KIOTVIET_GROUP_ID ?? "45";

function getRedis() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return sharedRedis();
}

export type AuthMode = "session";

export interface SalesStats {
  date: string;        // YYYY-MM-DD (VN date)
  revenue: number;     // đồng
  orders: number;      // invoice count
  source: AuthMode;
}

/** A half-open [from, to) window plus the label the resulting stats carry. */
interface Range {
  from: string;  // "YYYY-MM-DDTHH:MM:SS"
  to: string;
  label: string; // the date (or month) the caller asked about
}

/** One VN day. `untilClock` ("HH:MM") caps it, so today-so-far can be compared
 *  against an earlier day cut at the same minute rather than its finished total. */
function dayRange(date: string, untilClock?: string): Range {
  return {
    from: `${date}T00:00:00`,
    to: untilClock ? `${date}T${untilClock}:59` : `${addDays(date, 1)}T00:00:00`,
    label: date,
  };
}

/** Month-to-date: the 1st through the same cut-off `dayRange` would use, so the
 *  running total includes today's trading rather than stopping at midnight. */
function monthToDateRange(date: string, untilClock?: string): Range {
  return {
    from: `${date.slice(0, 7)}-01T00:00:00`,
    to: dayRange(date, untilClock).to,
    label: date.slice(0, 7),
  };
}

/** Headers the KiotViet web UI sends with its session JWT. */
function kiotHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Retailer: RETAILER,
    "X-RETAILER-CODE": RETAILER,
    "X-GROUP-ID": GROUP_ID,
    BranchId: String(BRANCH_ID),
    "X-Language": "vi-VN",
    IsUseKvClient: "1",
    Referer: `https://${RETAILER}.kiotviet.vn/`,
    Accept: "application/json, text/plain, */*",
  };
}

async function assertKiotOk(res: Response): Promise<void> {
  if (res.status === 401 || res.status === 403) {
    throw new KiotAuthError("Session token hết hạn hoặc không hợp lệ.");
  }
  if (!res.ok) {
    throw new Error(`KiotViet ${res.status}: ${await res.text().catch(() => "")}`);
  }
}

/** Completed + in-progress invoices of the branch inside a half-open window — the
 *  same filter for the dashboard totals and the invoice list. */
function invoiceFilter(range: Range): string {
  return (
    `(BranchId eq ${BRANCH_ID} and (Status eq 1 or Status eq 3) and ` +
    `(PurchaseDate ge datetime'${range.from}' and PurchaseDate lt datetime'${range.to}'))`
  );
}

/** Sales stats via the internal dashboard endpoint the KiotViet web UI itself calls.
 *  One request, server-side aggregates already computed. Requires a session JWT. */
async function statsFromSession(token: string, range: Range): Promise<SalesStats> {
  const res = await fetch(
    `${INTERNAL_API_URL}/api/invoices/dashboard?${new URLSearchParams({ $filter: invoiceFilter(range) })}`,
    { headers: kiotHeaders(token) }
  );
  await assertKiotOk(res);

  const json = (await res.json()) as { Total1Value?: number; Total?: number };
  return {
    date: range.label,
    revenue: json.Total1Value ?? 0,
    orders: json.Total ?? 0,
    source: "session",
  };
}

/** Raised when KiotViet credentials are missing or stale — the bot surfaces this
 *  verbatim so a dead token is visible in chat rather than silently returning 0đ. */
export class KiotAuthError extends Error {}

// Cached auto-login session token, so one login serves every request until it expires.
const SESSION_KEY = "kiot:session_token";

/** Seconds until a JWT's `exp`, or null if it can't be read. */
function secondsUntilExpiry(jwt: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64").toString());
    if (typeof payload.exp !== "number") return null;
    return payload.exp - Math.floor(Date.now() / 1000);
  } catch {
    return null;
  }
}

/** Dig a JWT out of a login response whose exact shape isn't documented. Checks the
 *  plausible field names, then falls back to finding any JWT-shaped string anywhere
 *  in the body — cheaper than guessing wrong and shipping a broken login. */
function extractJwt(body: unknown): string | null {
  const direct = body as Record<string, unknown> | null;
  for (const key of ["Token", "token", "AccessToken", "access_token", "Jwt", "jwt"]) {
    const v = direct?.[key];
    if (typeof v === "string" && v.startsWith("ey")) return v;
  }
  const nested = (direct?.Data ?? direct?.data) as Record<string, unknown> | undefined;
  for (const key of ["Token", "token", "AccessToken", "access_token"]) {
    const v = nested?.[key];
    if (typeof v === "string" && v.startsWith("ey")) return v;
  }
  const m = JSON.stringify(body ?? "").match(/ey[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  return m ? m[0] : null;
}

/** Why the last auto-login gave no token, so the error says it instead of "not set up". */
let lastLoginProblem: string | null = null;

/** KiotViet's own refusal text ("Tên đăng nhập hoặc mật khẩu không đúng"), never our body. */
function kiotMessage(text: string, rawFallback = true): string {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const status = j.ResponseStatus as Record<string, unknown> | undefined;
    const msg = j.Message ?? j.message ?? status?.Message ?? j.error_description ?? j.error;
    if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 160);
  } catch { /* not JSON */ }
  return rawFallback ? text.replace(/\s+/g, " ").trim().slice(0, 160) : "không có token trong câu trả lời";
}

/** Log in with KIOTVIET_USERNAME/PASSWORD to mint a fresh session token.
 *
 *  This is the *internal web* login (api/account/login), NOT the SSO — the SSO has no
 *  password grant, which is why the session token was manual for so long. The payload
 *  is nested under `model`; a flat body is rejected with "nhập đầy đủ thông tin".
 *
 *  The password is read from the environment only. It is never logged, never returned,
 *  and only leaves the server in this one request to KiotViet itself. */
async function loginForSessionToken(): Promise<string | null> {
  lastLoginProblem = null;
  const username = process.env.KIOTVIET_USERNAME?.trim();
  const password = process.env.KIOTVIET_PASSWORD;
  if (!username || !password) return null;

  const res = await fetch(`${INTERNAL_API_URL}/api/account/login?quan-ly=true`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json;charset=utf-8",
      Accept: "application/json, text/plain, */*",
      Retailer: RETAILER,
      "X-Language": "vi-VN",
      IsUseKvClient: "1",
      LatestBranchId: String(BRANCH_ID),
      Origin: `https://${RETAILER}.kiotviet.vn`,
      Referer: `https://${RETAILER}.kiotviet.vn/`,
    },
    body: JSON.stringify({
      model: {
        RememberMe: true,
        ShowCaptcha: false,
        UserName: username,
        Password: password,
        Language: "vi-VN",
        LatestBranchId: BRANCH_ID,
      },
      IsManageSide: true,
      FingerPrintKey: process.env.KIOTVIET_FINGERPRINT ?? "",
    }),
  });

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    console.error("[kiotviet] login failed", res.status, text.slice(0, 200));
    lastLoginProblem = `KiotViet từ chối đăng nhập tự động (HTTP ${res.status}${text ? `: ${kiotMessage(text)}` : ""})`;
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.error("[kiotviet] login returned non-JSON");
    lastLoginProblem = "KiotViet trả lời đăng nhập không đọc được";
    return null;
  }

  const jwt = extractJwt(parsed);
  if (!jwt) {
    // Field names only — never the values, which include the token itself.
    console.error(
      "[kiotviet] login ok but no JWT found; response keys:",
      Object.keys((parsed as Record<string, unknown>) ?? {}).join(",")
    );
    lastLoginProblem = `KiotViet không cho đăng nhập tự động: ${kiotMessage(text, false)}`;
    return null;
  }
  return jwt;
}

/** A usable session token: the cached auto-login one, a fresh login, or the manually
 *  pasted fallback. Auto-login means the 28-day expiry stops being a manual chore. */
async function getSessionToken(): Promise<string | null> {
  const redis = getRedis();
  if (redis) {
    const cached = await redis.get<string>(SESSION_KEY);
    // Re-login early rather than racing the expiry mid-request.
    if (cached && (secondsUntilExpiry(cached) ?? 0) > 300) return cached;
  }

  const fresh = await loginForSessionToken();
  if (fresh) {
    const ttl = secondsUntilExpiry(fresh);
    if (redis && ttl && ttl > 600) {
      await redis.set(SESSION_KEY, fresh, { ex: ttl - 300 });
    }
    return fresh;
  }

  return process.env.KIOTVIET_SESSION_TOKEN?.trim() || null;
}

/** Revenue + order count for a VN date (defaults to today).
 *  `untilClock` ("HH:MM") caps the window, so today-so-far can be compared against
 *  yesterday-to-the-same-minute rather than against yesterday's finished total. */
export async function getSalesStats(
  date: string = vnDate(),
  untilClock?: string
): Promise<SalesStats> {
  return statsForRange(dayRange(date, untilClock));
}

/** Running total for the month containing `date`, from the 1st up to the same
 *  cut-off as the daily figure. One request on the session path — the month is just
 *  a wider window on the same endpoint, not N day-queries summed. */
export async function getMonthToDateStats(
  date: string = vnDate(),
  untilClock?: string
): Promise<SalesStats> {
  return statsForRange(monthToDateRange(date, untilClock));
}

async function statsForRange(range: Range): Promise<SalesStats> {
  return withSession((token) => statsFromSession(token, range));
}

export interface KiotInvoice {
  code: string;      // HD000536
  orderCode: string; // DH000534; "" for a sale rung up straight at the counter
  total: number;     // NewInvoiceTotal, đồng
}

/** Every invoice of the month containing `date`, cut where getMonthToDateStats cuts,
 *  so a per-doctor split adds up to the month's revenue. */
export async function getMonthToDateInvoices(
  date: string = vnDate(),
  untilClock?: string
): Promise<KiotInvoice[]> {
  const filter = invoiceFilter(monthToDateRange(date, untilClock));
  return withSession(async (token) => {
    const out: KiotInvoice[] = [];
    for (let skip = 0; ; skip += 100) {
      // Includes=Order is what fills OrderCode; without it the field comes back blank.
      const res = await fetch(`${INTERNAL_API_URL}/api/invoices/list?format=json&Includes=Order`, {
        method: "POST",
        headers: { ...kiotHeaders(token), "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ $inlinecount: "allpages", $format: "json", $top: 100, $skip: skip, $filter: filter }),
      });
      await assertKiotOk(res);
      const json = (await res.json()) as {
        Data?: { Id: number; Code: string; OrderCode?: string; NewInvoiceTotal?: number }[];
      };
      // Id -1 is the summary row KiotViet puts at the top of every page.
      const rows = (json.Data ?? []).filter((d) => d.Id > 0);
      out.push(...rows.map((d) => ({ code: d.Code, orderCode: d.OrderCode ?? "", total: d.NewInvoiceTotal ?? 0 })));
      if (rows.length < 100) return out;
    }
  });
}

export interface KiotProduct {
  id: number;
  code: string;       // LIPAN-001
  name: string;
  unit: string;
  category: string;   // never trust it to mean "drug": real drugs sit under "Dụng cụ y tế"
  activeElement: string;
  content: string;     // strength as KiotViet records it: "50mg, 500mg"
  packaging: string;   // "Hộp 2 vỉ x 7 viên"
  onHand: number;
  cost: number;       // KiotViet Cost = latest purchase price
  basePrice: number;  // sale price
  active: boolean;
  /** Số đăng ký as KiotViet keeps it ("" when none). KiotViet's own create form writes it to
   *  RegistrationNo, MedicineCode and DrugCode alike (lib/kiotviet-drug.ts); the first one set wins. */
  regNo: string;
}

const REG_FIELDS = ["RegistrationNo", "MedicineCode", "DrugCode"] as const;
const regNoOf = (d: Record<string, unknown>): string => {
  for (const k of REG_FIELDS) {
    const v = typeof d[k] === "string" ? (d[k] as string).trim() : "";
    if (v && v.toUpperCase() !== "NULL") return v;
  }
  return "";
};

/** Every product of the branch with its on-hand count — the list the KiotViet web UI's
 *  Hàng hoá page reads. ~200 SKUs, two pages. */
export async function listProducts(): Promise<KiotProduct[]> {
  return withSession(async (token) => {
    const out: KiotProduct[] = [];
    for (let skip = 0; ; skip += 100) {
      const res = await fetch(
        `${INTERNAL_API_URL}/api/branchs/${BRANCH_ID}/masterproducts?format=json&Includes=ProductAttributes&ForSummaryRow=true`,
        {
          method: "POST",
          headers: { ...kiotHeaders(token), "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            $inlinecount: "allpages", $format: "json", CategoryIds: "[]", AttributeFilter: "[]", BranchId: -1,
            ProductTypes: "", IsImei: 2, IsFormulas: 2, IsActive: true, AllowSale: null, IsBatchExpireControl: 2,
            ShelvesIds: "", TrademarkIds: "", StockoutDate: "alltime", CreatedDate: "alltime", supplierIds: "",
            isNewFilter: true, $top: 100, Skip: skip, Take: 100, PageSize: 100, Page: skip / 100 + 1,
          }),
        }
      );
      await assertKiotOk(res);
      const json = (await res.json()) as { Data?: Record<string, unknown>[] };
      const rows = (json.Data ?? []).filter((d) => Number(d.Id) > 0);
      out.push(
        ...rows.map((d) => ({
          id: Number(d.Id),
          code: String(d.Code ?? ""),
          name: String(d.FullName ?? d.Name ?? ""),
          unit: String(d.Unit ?? ""),
          category: String(d.CategoryName ?? ""),
          activeElement: String(d.ActiveElement ?? ""),
          content: ["", "NULL"].includes(String(d.Content ?? "").trim()) ? "" : String(d.Content),
          packaging: String(d.PackagingSize ?? ""),
          onHand: Number(d.OnHand ?? 0),
          cost: Number(d.Cost ?? 0),
          basePrice: Number(d.BasePrice ?? 0),
          active: d.isActive !== false && d.IsActive !== false,
          regNo: regNoOf(d),
        }))
      );
      if (rows.length < 100) return out;
    }
  });
}

/** KiotViet's product groups (Nhóm hàng) — the list its own Hàng hóa page reads
 *  (GET /api/categories, seen 2026-12-19). For creating a TPCN / TBYT in its group. */
export async function listCategories(): Promise<KiotCategory[]> {
  return withSession(async (token) => {
    const res = await fetch(`${INTERNAL_API_URL}/api/categories?IncludeProductNumber=true`, { headers: kiotHeaders(token) });
    await assertKiotOk(res);
    const json = (await res.json()) as unknown;
    const flat: KiotCategory[] = [];
    const walk = (list: unknown) => {
      if (!Array.isArray(list)) return;
      for (const c of list as Record<string, unknown>[]) {
        const id = Number(c?.Id ?? c?.id), name = String(c?.Name ?? c?.name ?? "").trim();
        if (id > 0 && name) flat.push({ id, name });
        walk(c?.Children ?? c?.children);   // sub-groups, if KiotViet nests them
      }
    };
    walk(Array.isArray(json) ? json : (json as { Data?: unknown; data?: unknown })?.Data ?? (json as { data?: unknown })?.data);
    return flat;
  });
}

/** The retailer id inside the session JWT (kvrid), which the product form sends back. */
function retailerIdOf(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64").toString());
    return Number(payload.kvrid) || 0;
  } catch {
    return 0;
  }
}

export interface CreatedProduct {
  id: number; code: string; name: string; basePrice: number;
  /** Set when KiotViet made the product but did not keep a SĐK we sent. */
  warning?: string;
}

/** Create one drug the way KiotViet's own "+ Tạo mới > Thuốc" form does
 *  (kiotviet-drug.ts has the layout), then read the product list back: the answer
 *  of addmany is undocumented, so the product being THERE is the proof. */
export async function createDrugProduct(drug: NewKiotDrug): Promise<CreatedProduct> {
  const created = await withSession(async (token) => {
    const form = new FormData();
    for (const [k, v] of addManyParts(drug, retailerIdOf(token))) form.append(k, v);
    const res = await fetch(`${INTERNAL_API_URL}/api/products/addmany?apiversion=5`, {
      method: "POST",
      headers: kiotHeaders(token),   // fetch sets the multipart boundary itself
      body: form,
    });
    await assertKiotOk(res);
    const text = await res.text();
    console.log("[kiotviet] addmany", res.status, text.slice(0, 300));
    return text;
  });

  const want = drug.code || null;
  const products = await listProducts();
  const hit = products.find((p) => (want ? p.code === want : p.name.trim() === drug.name.trim()));
  if (!hit) {
    throw new Error(`KiotViet không báo lỗi nhưng không thấy sản phẩm mới trong danh sách. Trả lời: ${created.slice(0, 200)}`);
  }
  // KiotViet answers 200 and silently drops a drug block it does not accept (batch 1,
  // 14/12). The same list read shows whether the SĐK landed.
  const warning = (drug.kind ?? "drug") === "drug" && drug.regNo.trim() && !hit.regNo
    ? `KiotViet đã tạo ${hit.code} nhưng không lưu SĐK ${drug.regNo.trim()}: mở sản phẩm trong KiotViet, Chỉnh sửa, điền thông tin thuốc`
    : undefined;
  if (warning) console.warn("[kiotviet] drug block dropped", hit.code);
  return { id: hit.id, code: hit.code, name: hit.name, basePrice: hit.basePrice, ...(warning ? { warning } : {}) };
}

/** Run a KiotViet call with a session token, logging in again once if it was refused. */
async function withSession<T>(call: (token: string) => Promise<T>): Promise<T> {
  const sessionToken = await getSessionToken();
  if (sessionToken) {
    try {
      return await call(sessionToken);
    } catch (e) {
      // A cached token can be dead before its `exp` — logging out elsewhere kills the
      // session server-side. Drop it and log in once more before giving up.
      const canRelogin = Boolean(process.env.KIOTVIET_USERNAME && process.env.KIOTVIET_PASSWORD);
      if (!(e instanceof KiotAuthError) || !canRelogin) throw e;

      console.warn("[kiotviet] session token rejected; re-logging in");
      await getRedis()?.del(SESSION_KEY);
      const retry = await getSessionToken();
      if (!retry) throw e;
      return call(retry);
    }
  }

  // Username + password ARE set but the login gave no token: say what KiotViet said.
  // Calling that "not set up" (until 2026-12-10) sent people looking for a missing setting.
  if (lastLoginProblem) throw new KiotAuthError(lastLoginProblem);
  throw new KiotAuthError(
    "Chưa cấu hình KiotViet: cần KIOTVIET_USERNAME/PASSWORD hoặc KIOTVIET_SESSION_TOKEN."
  );
}

/** "2.069.000đ" */
export function formatVnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")}đ`;
}

/** "31/07/2026" from "2026-07-31" */
export function formatVnDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}
