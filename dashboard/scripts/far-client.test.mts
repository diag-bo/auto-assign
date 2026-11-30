/**
 * A new client too far from every PSC is created but held — src/lib/far-client.ts.
 * Runs the real POST /api/customers with every outside system faked: an unexpected
 * request throws, so nothing real can be created or announced.
 *
 * Run: npx tsx scripts/far-client.test.mts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

Object.assign(process.env, {
  SUPABASE_URL: "https://supabase.invalid", SUPABASE_SERVICE_ROLE_KEY: "t", CARTRACK_AUTH: "t",
  LABCENTER_EMAIL: "t@example.invalid", LABCENTER_PASSWORD: "t", ZALO_ADMIN_BOT_TOKEN: "bot", ZALO_ADMIN_CHAT_ID: "chat",
});
// after() needs a live request scope; the background sync is not what is tested here.
const require = createRequire(import.meta.url);
const server = require("next/server");
server.after = () => {};
const { NextRequest } = server;
const { POST } = require("../src/app/api/customers/route.ts");
const { MAX_PSC_KM, isTooFar, farNotice, plainForZalo } = require("../src/lib/far-client.ts");
const { nearestPsc } = require("../src/lib/master-geo.ts");

const NEW = "11111111-1111-4111-8111-111111111111";
const FAR = { latitude: 11.241535, longitude: 106.571151 };   // 26378 as first pinned, 10/10/2026
const NEAR = { latitude: 10.7751, longitude: 106.6727 };      // beside D001
const NAME = "26378 - BBang - T3ALBinh - HỘ KINH DOANH *NGUYỄN* THU";

// The line itself.
assert.equal(MAX_PSC_KM, 25);
assert.ok(!isTooFar(24.8) && !isTooFar(25) && isTooFar(25.01) && !isTooFar(null));
const near26378 = await nearestPsc(FAR.latitude, FAR.longitude);
assert.ok(isTooFar(near26378.km) && near26378.name === "BRA - D014", "26378 would have been caught at creation");
assert.equal(plainForZalo("a*b{red}`~c"), "abredc");
assert.match(farNotice({ km: 30.66, psc: "BRA - D014" }, true), /D014\) 30,7 km.*Logistics Team.*CHƯA hoạt động/);
assert.doesNotMatch(farNotice({ km: 30.66, psc: "BRA - D014" }, false), /CHƯA hoạt động/, "never claim it is off when it is not");

type Row = Record<string, unknown>;
let book: Row[] = [];
let cartrack: Row = {};
let lc: Row | null = null;
let lcLink: unknown = null;
let order: string[] = [];
let zalo: Row[] = [];
let lcRegisters = true, lcSwitches = true, cartrackRenames = true;
function reset() {
  book = []; cartrack = {}; lc = null; lcLink = null; order = []; zalo = [];
  lcRegisters = lcSwitches = cartrackRenames = true;
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const json = (d: unknown) => Response.json(d);
  if (url.startsWith("https://bot-api.zaloplatforms.com/")) { zalo.push(body); return json({ ok: true }); }
  if (url.endsWith("/api/v1/auth/login")) return json({ token: "t" });
  if (url.includes("/customers?page=")) return json({ data: book });
  if (url.endsWith("/rest/delivery/customers") && method === "POST") {
    order.push("create");
    cartrack = { customer_id: NEW, contact_code: "84", country_id: 235, ...body };
    return json({ data: cartrack });
  }
  if (url.endsWith(`/customers/${NEW}`)) {
    if (method === "PUT") { order.push("cartrack-off"); if (cartrackRenames) cartrack = { ...cartrack, ...body }; }
    return json({ data: cartrack });
  }
  if (url.endsWith("/update-pick-drop-location")) {
    order.push("register");
    if (!lcRegisters) return new Response("no", { status: 500 });
    lc = { id: 2248, name: cartrack.customer_name, is_active: true };
    return json({});
  }
  if (url.includes("/api/locations?")) return json({ data: lc?.is_active ? [lc] : [] });
  if (url.endsWith("/api/locations/2248")) {
    if (method === "PUT") { order.push("labcenter-off"); if (lcSwitches) lc = { ...lc, ...body }; }
    return json({ data: lc });
  }
  if (url.startsWith("https://supabase.invalid/rest/v1/master_clients")) {
    if (method === "PATCH") { order.push("link"); lcLink = body.labcenter_location_id; return json([]); }
    if (method === "POST") return json([]);
    return json([{ customer_id: NEW, cartrack, labcenter_location_id: lcLink }]);
  }
  throw new Error(`Unexpected request: ${method} ${url}`);
}) as typeof fetch;

async function submit(at: object, extra: object = {}) {
  const res = await POST(new NextRequest("https://x.invalid/api/customers", {
    method: "POST", body: JSON.stringify({ customer_name: NAME, client_code: "26378", check_prefix: "26378 - BBang - T3ALBinh", address_line_1: "Long Nguyên, Bàu Bàng", contact_number: "0886949696", ...at, ...extra }),
  }));
  return { status: res.status, data: await res.json() };
}

// 1. Far: created, linked while still active, then off in both systems.
reset();
let r = await submit(FAR);
assert.equal(r.status, 200);
assert.deepEqual(order, ["create", "register", "link", "cartrack-off", "labcenter-off"], "the link must be stored before the location goes off");
assert.equal(cartrack.customer_name, `{inactive} ${NAME}`);
assert.equal((lc as unknown as Row).is_active, false);
assert.equal(lcLink, 2248);
assert.equal(r.data.far.held, true);
assert.match(r.data.far.notice, /Logistics Team/);
assert.equal(zalo.length, 1);
assert.equal(zalo[0].parse_mode, "markdown");
assert.match(String(zalo[0].text), /^🚨 \{red\}\*\*QUÁ XA: cách D014 \(PSC gần nhất\) 30,\d km\*\*\{\/red\}/);
assert.match(String(zalo[0].text), /NGỪNG HOẠT ĐỘNG[\s\S]*HỘ KINH DOANH NGUYỄN THU/, "asterisks in a name are not markup");

// 2. The same place sent again, even forced: no second copy and no second alert.
book = [{ ...cartrack }];
for (const extra of [{}, { force: true }]) {
  order = []; zalo = [];
  r = await submit(FAR, extra);
  assert.equal(r.status, 409);
  assert.match(r.data.pending, /chờ Logistics/);
  assert.deepEqual([order, zalo], [[], []]);
}

// 3. Near: exactly as before — active, the plain notice, no prompt.
reset();
r = await submit(NEAR);
assert.deepEqual(order, ["create", "register"]);
assert.equal(cartrack.customer_name, NAME);
assert.equal(r.data.far, undefined);
assert.equal(zalo[0].parse_mode, undefined);
assert.ok(String(zalo[0].text).startsWith(`🆕 Sales tạo khách hàng mới\n${NAME}\n`));

// 4. A retired location near by still does not block a new one that is in reach.
reset();
book = [{ customer_id: "old", customer_name: `{inactive} ${NAME}`, ...NEAR }];
assert.equal((await submit(NEAR)).status, 200);

// 5. Any side that did not take it is said out loud, and the rep is not told it is off.
for (const breakIt of [() => { lcSwitches = false; }, () => { cartrackRenames = false; }, () => { lcRegisters = false; }]) {
  reset(); breakIt();
  r = await submit(FAR);
  assert.equal(r.status, 200, "the location exists; a failed hold must not read as a failed create");
  assert.equal(r.data.far.held, false);
  assert.doesNotMatch(r.data.far.notice, /CHƯA hoạt động/);
  assert.match(String(zalo[0].text), /CHƯA tắt được/);
}
console.log("far-client: ok");
process.exit(0);
