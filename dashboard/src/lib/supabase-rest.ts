/**
 * Minimal Supabase (PostgREST) access over plain fetch.
 *
 * WHY NOT @supabase/supabase-js
 *   The dashboard's every other external system — Cartrack REST, Cartrack
 *   JSON-RPC, Labcenter, Goong, Zalo — is a hand-rolled fetch wrapper, and the
 *   two calls this module needs (select with filters, upsert on conflict) are a
 *   query string and a header. The SDK would add a dependency and a lockfile
 *   change for that. misa-fetcher/lib/sinks.mjs already writes driver_shifts
 *   this exact way in CI, so the pattern is proven against this project.
 *
 * SERVER ONLY. SUPABASE_SERVICE_ROLE_KEY bypasses RLS, so importing this into a
 * client component would ship a key that can read and write every table. Every
 * caller here is a route handler that derives its own authorization first.
 */

import { cartrackHistoryCutoff } from "./time";

const REST_TIMEOUT_MS = 15_000;

/** All operational writers share the boundary, including manual reconciliation. */
function checkHistoryDate(table: string, rows: Record<string, unknown>[]): void {
  const dateColumn = table === "photo_reviews" ? "review_date" : "trip_date";
  if (!["tat_legs", "pay_jobs", "pay_punches", "pickup_eta", "pay_days", "photo_reviews"].includes(table)) return;
  const cutoff = cartrackHistoryCutoff();
  if (rows.some(row => typeof row[dateColumn] === "string" && row[dateColumn] < cutoff)) {
    throw new Error(`${table}: archive dates before ${cutoff} are outside retained history`);
  }
}

/**
 * SUPABASE_URL first, NEXT_PUBLIC_SUPABASE_URL only as a fallback.
 *
 * This order is load-bearing, not cosmetic. Next.js substitutes every
 * `process.env.NEXT_PUBLIC_*` reference with a STRING LITERAL at build time —
 * including in server code like this module. So a NEXT_PUBLIC_ variable added to
 * Vercel after a build is invisible to that build no matter how many times it is
 * redeployed, and the failure is silent: the value is simply `undefined` and this
 * module reports "not configured" forever.
 *
 * A plain (non-public) variable is read from the process environment at runtime
 * instead, which is what server-only config should always have been. SUPABASE_URL
 * is also the name misa-fetcher already uses for the same kind of sink.
 */
function creds(path = ""): { url: string; key: string } | null {
  if (isPharmacyPath(path)) {
    const url = process.env.PHARMACY_SUPABASE_URL;
    const key = process.env.PHARMACY_SUPABASE_SERVICE_ROLE_KEY;
    return url && key ? { url: url.replace(/\/$/, ""), key } : null;
  }
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ""), key };
}

/**
 * Diag Pharmacy lives in its OWN Supabase project (user, 2026-12-07). Every
 * `pharmacy_*` table and view is routed there by name, through
 * PHARMACY_SUPABASE_URL / PHARMACY_SUPABASE_SERVICE_ROLE_KEY, with NO fallback:
 * a missing pharmacy key fails rather than writing pharmacy tables into the
 * logistics project. Routing by name keeps every caller on the same sb* helpers.
 */
function isPharmacyPath(path: string): boolean {
  return path.startsWith("pharmacy_");
}

export function missingPharmacySupabaseEnv(): string[] {
  return ["PHARMACY_SUPABASE_URL", "PHARMACY_SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !process.env[k]);
}

/** Which of the two required variables are missing. Exported so a caller can say
 *  WHICH one rather than "not configured" — the difference between a five-second
 *  fix and an afternoon. */
export function missingSupabaseEnv(): string[] {
  const missing: string[] = [];
  if (!process.env.SUPABASE_URL && !process.env.NEXT_PUBLIC_SUPABASE_URL) missing.push("SUPABASE_URL");
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  return missing;
}

/** Whether Supabase is configured at all. Callers degrade to a clear "chưa cấu
 *  hình" message rather than throwing, so a missing env var reads as a setup
 *  step instead of a 500. */
export function supabaseConfigured(): boolean {
  return creds() !== null;
}

function headers(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function request(path: string, init: RequestInit, timeout = REST_TIMEOUT_MS): Promise<Response> {
  const c = creds(path);
  if (!c) throw new Error(isPharmacyPath(path)
    ? "Pharmacy Supabase not configured (PHARMACY_SUPABASE_URL / PHARMACY_SUPABASE_SERVICE_ROLE_KEY)"
    : "Supabase not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)");

  // PostgREST has no server-side statement timeout on the free tier, so a bad
  // query would otherwise hold a serverless invocation open until the platform
  // kills it — billed the whole time.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  try {
    const res = await fetch(`${c.url}/rest/v1/${path}`, {
      ...init,
      headers: headers(c.key, (init.headers as Record<string, string>) ?? {}),
      signal: ac.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`Supabase ${init.method ?? "GET"} ${path} failed (HTTP ${res.status}): ${body}`);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** SELECT. `query` is a raw PostgREST query string, e.g.
 *  `select=*&driver_id=eq.<uuid>&trip_date=gte.2026-08-01&order=trip_date.desc`. */
export async function sbSelect<T>(table: string, query: string): Promise<T[]> {
  const res = await request(`${table}?${query}`, { method: "GET" });
  return (await res.json()) as T[];
}

export async function sbRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await request(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) }, name === "master_commit_import" ? 60_000 : REST_TIMEOUT_MS);
  const body = await res.text();
  return (body.trim() ? JSON.parse(body) : undefined) as T; // PostgreSQL void functions return no body.
}

/** SELECT every row, paged. PostgREST caps a response at 1,000 rows and says so
 *  only by returning exactly that many — a silent truncation that on the payroll
 *  reads means somebody not getting paid. `order` is REQUIRED, and must end on a
 *  unique column: offset paging over an unstable order skips and repeats rows. */
export async function sbSelectAll<T>(table: string, query: string, order: string, page = 1000): Promise<T[]> {
  if (!order.trim()) throw new Error("sbSelectAll requires a stable order");
  const out: T[] = [];
  for (let offset = 0; ; offset += page) {
    const rows = await sbSelect<T>(table, `${query}&order=${order}&limit=${page}&offset=${offset}`);
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

/** DELETE by filter, e.g. `trip_date=eq.2026-08-12`.
 *
 *  PostgREST will happily delete a whole table if handed an empty filter, so a
 *  filter is required rather than defaulted — the one guardrail that stops a
 *  malformed date from erasing the archive. */
export async function sbDelete(table: string, filter: string): Promise<void> {
  if (!filter.trim()) throw new Error("sbDelete requires a filter — refusing to delete an entire table");
  await request(`${table}?${filter}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
}

/** Conditional update. A zero-row result means the editor's version was stale. */
export async function sbPatch<T>(table: string, filter: string, values: Record<string, unknown>): Promise<T[]> {
  if (!filter.trim()) throw new Error("sbPatch requires a filter");
  const res = await request(`${table}?${filter}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(values),
  });
  return (await res.json()) as T[];
}

/** INSERT rows, batched. */
export async function sbInsert(
  table: string,
  rows: Record<string, unknown>[],
  batchSize = 500,
): Promise<number> {
  checkHistoryDate(table, rows);
  for (let i = 0; i < rows.length; i += batchSize) {
    await request(table, {
      method: "POST",
      body: JSON.stringify(rows.slice(i, i + batchSize)),
      headers: { Prefer: "return=minimal" },
    });
  }
  return rows.length;
}

/** INSERT one row and return it as stored (its generated id included). */
export async function sbInsertOne<T>(table: string, row: Record<string, unknown>): Promise<T> {
  checkHistoryDate(table, [row]);
  const res = await request(table, { method: "POST", body: JSON.stringify([row]), headers: { Prefer: "return=representation" } });
  const [made] = (await res.json()) as T[];
  if (!made) throw new Error(`Supabase POST ${table} returned no row`);
  return made;
}

/** UPSERT. `onConflict` names the conflict target column(s); rows colliding on it
 *  are merged rather than rejected, which is what makes the archiver safe to run
 *  repeatedly against a day that is still in progress.
 *
 *  Batched because PostgREST holds the whole body in memory and a full day of a
 *  42-location network is several hundred rows. */
export async function sbUpsert(
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
  batchSize = 500,
  ignoreDuplicates = false,
): Promise<number> {
  checkHistoryDate(table, rows);
  if (rows.length === 0) return 0;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error("Invalid upsert batch size");
  const shape = (row: Record<string, unknown>) => JSON.stringify(Object.keys(row).filter(k => row[k] !== undefined).sort());
  // PostgREST requires matching keys. Keep omitted columns untouched and retain
  // input order, including successive updates to the same conflict key.
  for (let i = 0; i < rows.length;) {
    const keys = shape(rows[i]);
    let end = i + 1;
    while (end < rows.length && end - i < batchSize && shape(rows[end]) === keys) end++;
    await request(`${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: "POST",
      body: JSON.stringify(rows.slice(i, end)),
      headers: { Prefer: `resolution=${ignoreDuplicates ? "ignore" : "merge"}-duplicates,return=minimal` },
    });
    i = end;
  }
  return rows.length;
}

/**
 * Supabase Storage in the PHARMACY project (vendor documents, private bucket).
 * SERVER ONLY, like everything here: the service key signs links that the
 * browser then uses for ONE upload or a short read, so a file never passes
 * through a Vercel function (a response stops at 4.5 MB).
 */
export async function pharmacyStorage(method: string, path: string, body?: unknown): Promise<Response> {
  const c = creds("pharmacy_storage");
  if (!c) throw new Error("Pharmacy Supabase not configured (PHARMACY_SUPABASE_URL / PHARMACY_SUPABASE_SERVICE_ROLE_KEY)");
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REST_TIMEOUT_MS);
  try {
    const res = await fetch(`${c.url}/storage/v1/${path}`, {
      method, headers: headers(c.key), body: body === undefined ? undefined : JSON.stringify(body), signal: ac.signal, cache: "no-store",
    });
    if (!res.ok) throw new Error(`Supabase Storage ${method} ${path.split("?")[0]} failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** The pharmacy project's public base address, for a signed link handed to the browser. */
export function pharmacyStorageBase(): string {
  const c = creds("pharmacy_storage");
  return c ? `${c.url}/storage/v1` : "";
}
