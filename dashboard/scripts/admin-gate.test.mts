/**
 * The dashboard sign-in gate — src/proxy.ts + lib/admin-session.ts.
 * Every API route must be either behind the gate or on OPEN below, so a new route is
 * a decision rather than an accident.
 *
 * Run: npx tsx scripts/admin-gate.test.mts
 */
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { NextRequest } from "next/server";

Object.assign(process.env, { DRIVER_SESSION_SECRET: "test-secret", CRON_SECRET: "cron-test" });
const { proxy, config } = await import("../src/proxy.ts");
const { signAdminSession, verifyAdminSession, ADMIN_COOKIE } = await import("../src/lib/admin-session.ts");
const { signSalesSession, verifySalesSession } = await import("../src/lib/sales-session.ts");

// Public by design or guarded on their own (CRON_SECRET, nv_session, sales_session,
// signed links, webhooks), or shared with /qr, /psc-tinh, /ao, /sales, the driver app.
const OPEN = new Set([
  // /pharmacy has no login (user, 2026-12-10)
  "/api/pharmacy/dav", "/api/pharmacy/dav-registry", "/api/pharmacy/dav-registry/refresh", "/api/pharmacy/drugs",
  "/api/pharmacy/imports", "/api/pharmacy/import-draft", "/api/pharmacy/shared", "/api/pharmacy/kiotviet", "/api/pharmacy/link", "/api/pharmacy/vendor-docs",
  "/api/pharmacy/vendor-docs/file", "/api/pharmacy/box-photos", "/api/pharmacy/vendors",
  "/api/pharmacy/restock", "/api/pharmacy/orders", "/api/pharmacy/orders/file", "/api/pharmacy/reg-audit", "/api/pharmacy/products",
  // own sign-in (pharmacist or delivery-admin, lib/pharmacy-session.ts)
  "/api/pharmacy/login", "/api/pharmacy/revenue-report", "/api/pharmacy/revenue-stats",
  "/api/ao", "/api/ao/draft", "/api/ao/exclusions", "/api/ao/prints", "/api/assign/cron", "/api/audit",
  "/api/cham-cong", "/api/cham-cong/tap", "/api/corp", "/api/customers", "/api/dashboard-login",
  "/api/distance-checking", "/api/driver-auth", "/api/driver-jobs", "/api/drivers", "/api/env-fingerprint",
  "/api/export-completed", "/api/geo/autocomplete", "/api/geo/place", "/api/geo/resolve", "/api/labcenter/client",
  "/api/labcenter/eta-sync", "/api/labcenter/failed-jobs", "/api/labcenter/orders", "/api/labcenter/tests",
  "/api/location-jobs", "/api/location-notes", "/api/morning-sync", "/api/ndtp", "/api/nghi-phep", "/api/nghi-phep/mine", "/api/parking-fee",
  "/api/pay/me", "/api/pay/me/correction", "/api/pay/me/holiday", "/api/psc-assign", "/api/psc-assign/batches", "/api/psc-assign/reassign",
  "/api/psc-delivery", "/api/psc-drivers", "/api/psc-routes", "/api/psc-tinh", "/api/qr-preview", "/api/sales/address", "/api/sales/clients",
  "/api/sales/hours", "/api/sales/locations", "/api/sales/login", "/api/sales/reject-job", "/api/sales/search-trips",
  "/api/sales/trips", "/api/smart-assign", "/api/sunday-roster/claim", "/api/sunday-roster/image", "/api/sunday-roster/off",
  "/api/sunday-schedule", "/api/tat/archive", "/api/tat/me", "/api/tender-email", "/api/traffic-report", "/api/zalo/an-sinh",
  "/api/zalo/bot/[id]", "/api/zalo/daily-report", "/api/zalo/sample-cancel", "/api/zalo/webhook",
]);

const matchers = config.matcher.map((p: string) => new RegExp(`^${p.replace(/\/:path\*$/, "(/.*)?")}$`));
const gated = (path: string) => matchers.some((re: RegExp) => re.test(path));

// 1. Every route is decided, and no route is both.
const apiDir = new URL("../src/app/api", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const routes: string[] = [];
(function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f === "route.ts") routes.push("/api/" + relative(apiDir, d).split(sep).join("/"));
  }
})(apiDir);
assert.ok(routes.length > 100);
for (const r of routes) assert.ok(gated(r) !== OPEN.has(r), `${r}: ${gated(r) ? "gated AND on OPEN" : "neither gated nor on OPEN — decide"}`);
for (const r of ["/api/admin/assign", "/api/assign/arm", "/api/config/rows", "/api/leave-status", "/api/sunday-roster/post/test"]) assert.ok(gated(r), r);

// 2. The cookie: admin and sales tokens never verify as each other; tampering fails.
const who = { email: "a@diag.vn", name: "A" };
const admin = signAdminSession(who);
assert.deepEqual(verifyAdminSession(admin), who);
assert.equal(verifySalesSession(admin), null);
// The pharmacy sign-in (pharmacists) never opens the dashboard; a dashboard sign-in opens the pharmacy report.
{
  const { signPharmacySession, verifyPharmacySession, pharmacyUser, PHARMACY_COOKIE } = await import("../src/lib/pharmacy-session.ts");
  const ph = signPharmacySession(who);
  assert.equal(verifyAdminSession(ph), null);
  assert.deepEqual(verifyPharmacySession(ph), who);
  assert.equal(verifyPharmacySession(admin), null);
  const asReq = (name: string, v: string) => new NextRequest("https://x/api/pharmacy/revenue-report", { headers: { cookie: `${name}=${v}` } });
  assert.deepEqual(pharmacyUser(asReq(PHARMACY_COOKIE, ph)), who);
  assert.deepEqual(pharmacyUser(asReq(ADMIN_COOKIE, admin)), who);
  assert.equal(pharmacyUser(new NextRequest("https://x/api/pharmacy/revenue-report")), null);
}
assert.equal(verifyAdminSession(signSalesSession(who)), null);
assert.equal(verifyAdminSession(admin.replace(/.$/, (c) => (c === "A" ? "B" : "A"))), null);

// 3. The proxy: 401 without a session; through with one (renewed), with CRON_SECRET,
//    or Vercel Cron on Lịch cố định.
const call = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`https://x.test${path}`, { headers }));
assert.equal(call("/api/admin/assign").status, 401);
assert.equal(call("/api/admin/assign", { cookie: `${ADMIN_COOKIE}=${signSalesSession(who)}` }).status, 401);
const ok = call("/api/admin/assign", { cookie: `${ADMIN_COOKIE}=${admin}` });
assert.equal(ok.headers.get("x-middleware-next"), "1");
assert.ok(ok.cookies.get(ADMIN_COOKIE)?.value);
assert.equal(call("/api/misa-sync/continue", { authorization: "Bearer cron-test" }).headers.get("x-middleware-next"), "1");
assert.equal(call("/api/misa-sync/continue", { authorization: "Bearer wrong" }).status, 401);
assert.equal(call("/api/schedule-job", { "user-agent": "vercel-cron/1.0" }).headers.get("x-middleware-next"), "1");
assert.equal(call("/api/schedule-job/row", { "user-agent": "vercel-cron/1.0" }).status, 401);

console.log(`admin-gate: ${routes.length} routes, ${routes.filter(gated).length} behind the sign-in — ok`);
