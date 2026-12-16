/**
 * Signed session for the /sales page. A sales rep signs in with their own
 * Labcenter account; the session carries the email Labcenter confirmed, and
 * client lookups are scoped to the clients that email owns or supervises
 * (`owner` / `supervisor_email` on the spc-pos client record). Same HMAC shape
 * as driver-session.ts, with a `k` marker so neither cookie verifies as the other.
 */
import crypto from "crypto";
import type { NextRequest } from "next/server";
import { sbSelectAll } from "./supabase-rest";

export const SALES_COOKIE = "sales_session";
// Renewed every time the page opens or comes back to the screen (GET /api/sales/login), so a
// rep who uses it at least once in 7 days never signs in again (supervisor, 2026-12-03: a
// 12-hour login ran out under a page left open, and its submissions reached Zalo unnamed).
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SALES_COOKIE_MAX_AGE = TTL_MS / 1000;

export type SalesUser = { email: string; name: string };

/** Sign-ins that see and act on EVERY client, not only their own. The address with
 *  any "+tag" dropped must match exactly: long.nguyen+delivery_admin@diag.vn is an
 *  admin, long.nguyen4@ / long.nguyen4+x@ are ordinary reps. */
const SALES_ADMINS = new Set(["long.nguyen@diag.vn"]);
export const isSalesAdmin = (email: string) => SALES_ADMINS.has(email.trim().toLowerCase().replace(/\+[^@]*@/, "@"));

/** Reps who also see and act on everything another person does, exact addresses only
 *  (supervisor, 2026-12-01: Lại Quốc Kỳ Anh as Bùi Thị Hà). They still sign in, and are
 *  named in every notice, as themselves. */
const SAME_ACCESS_AS: Record<string, string> = { "anh.lai@diag.vn": "ha.bui@diag.vn" };

/** The addresses whose clients this sign-in may see: its own, plus the one it shares. */
export function accessEmails(email: string): string[] {
  const me = email.trim().toLowerCase();
  return [me, SAME_ACCESS_AS[me]].filter(Boolean);
}

/** The one ownership test: is a client with this owner / supervisor this sign-in's? */
export const ownsClient = (email: string, owner?: string | null, supervisor?: string | null) =>
  isSalesAdmin(email) || [owner, supervisor].some((e) => !!e && accessEmails(email).includes(e.toLowerCase()));

function hmac(body: string): string {
  const s = process.env.DRIVER_SESSION_SECRET || process.env.CARTRACK_WEB_PASS || "";
  return crypto.createHmac("sha256", s).update(body).digest("base64url");
}

/** A Labcenter sign-in as a signed token of one kind: "sales" here, "admin" for the
 *  điều phối dashboard (admin-session.ts). The kind is signed in, so neither cookie
 *  verifies as the other. */
export function signUserToken(kind: string, user: SalesUser): string {
  const body = Buffer.from(JSON.stringify({ k: kind, email: user.email, name: user.name, exp: Date.now() + TTL_MS })).toString("base64url");
  return `${body}.${hmac(body)}`;
}

export const signSalesSession = (user: SalesUser) => signUserToken("sales", user);
export const verifySalesSession = (token: string | undefined | null) => verifyUserToken("sales", token);

export function verifyUserToken(kind: string, token: string | undefined | null): SalesUser | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    if (p.k !== kind || typeof p.exp !== "number" || Date.now() > p.exp || !p.email) return null;
    return { email: p.email, name: p.name ?? "" };
  } catch {
    return null;
  }
}

export const salesUser = (req: NextRequest) => verifySalesSession(req.cookies.get(SALES_COOKIE)?.value);

/** The điều phối dashboard's sign-in cookie. Named here, not in admin-session.ts (which
 *  re-exports it), so the byline below can read it without a circular import. */
export const ADMIN_COOKIE = "admin_session";

/** Who sent this request: the /sales sign-in, else the điều phối dashboard's (its copy
 *  of the form sends no sales cookie, but every dashboard visit carries admin_session,
 *  a Labcenter delivery-admin login). Both are signed, so neither can be typed in. */
export function requestUser(req: NextRequest): (SalesUser & { via: "sales" | "dashboard" }) | null {
  const s = salesUser(req);
  if (s) return { ...s, via: "sales" };
  const a = verifyUserToken("admin", req.cookies.get(ADMIN_COOKIE)?.value);
  return a ? { ...a, via: "dashboard" } : null;
}

/** "\n👤 Name (email)" for an admin-group notice, naming the dashboard admin when it came
 *  from the dashboard's copy of the form. Never blank. */
export function salesByline(req: NextRequest): string {
  const u = requestUser(req);
  if (!u) return "\n👤 Không rõ ai gửi (không đăng nhập)";
  const who = u.name ? `${u.name} (${u.email})` : u.email;
  return `\n👤 ${who}${u.via === "dashboard" ? " · Dashboard điều phối" : ""}`;
}

/** Master client rows (one per Cartrack customer) matching a PostgREST filter that
 *  `email` owns or supervises (every row for a SALES_ADMINS address). Owner and
 *  supervisor come from Labcenter via the morning sync, so a client reassigned today
 *  follows its new rep tomorrow. The database narrows by owner (ilike: Labcenter's
 *  case is not trusted); the exact match is re-checked here, since `_` in an address
 *  is a one-character wildcard to ilike. */
export async function repClients<T extends object = object>(email: string, filter: string, select = "customer_id,client_code"):
  Promise<(T & { customer_id: string; client_code: string | null })[]> {
  const me = email.trim().toLowerCase();
  if (!me || me.includes('"')) return [];
  const admin = isSalesAdmin(me);
  // Paged by customer_id: PostgREST stops at 1,000 rows without saying so, and an
  // admin's "every client" is ~2,200 (2026-12-16). A rep's own list is one page.
  const rows = await sbSelectAll<T & { customer_id: string; client_code: string | null; sales_email: string | null; supervisor_email: string | null }>(
    "master_clients_read",
    `select=${select},sales_email,supervisor_email&${filter}` +
      (admin ? "" : `&and=(or(${accessEmails(me).flatMap((e) => ["sales_email", "supervisor_email"].map((c) => `${c}.ilike.${encodeURIComponent(`"${e}"`)}`)).join(",")}))`),
    "customer_id.asc");
  return rows.filter((r) => ownsClient(me, r.sales_email, r.supervisor_email));
}
