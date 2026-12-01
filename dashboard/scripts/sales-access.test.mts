/** Who may see which client on /sales. Run: npx tsx scripts/sales-access.test.mts */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
Object.assign(process.env, { SUPABASE_URL: "https://x.invalid", SUPABASE_SERVICE_ROLE_KEY: "t", LABCENTER_RECEPTIONIST_EMAIL: "t", LABCENTER_RECEPTIONIST_PASSWORD: "t" });
const require = createRequire(import.meta.url);
const { repClients } = require("../src/lib/sales-session.ts");
const { searchManagedClients } = require("../src/lib/labcenter.ts");

// owner, supervisor
const CLIENTS = [["anh.lai@diag.vn", "ha.bui@diag.vn"], ["Hang.Tran@diag.vn", "Ha.Bui@diag.vn"], ["x@diag.vn", "y@diag.vn"], [null, null], ["anh.lai@diag.vn", "y@diag.vn"]];
let url = "";
globalThis.fetch = (async (u: RequestInfo | URL) => {
  if (String(u).includes("/auth/login")) return Response.json({ token: "t" });
  if (String(u).startsWith("https://x.invalid")) {
    url = decodeURIComponent(String(u));
    return Response.json(CLIENTS.map(([o, s], i) => ({ customer_id: String(i), sales_email: o, supervisor_email: s })));
  }
  return Response.json({ data: CLIENTS.map(([o, s], i) => ({ code: String(i), owner: o, supervisor_email: s })) });
}) as typeof fetch;

for (const [who, sees] of [
  ["ha.bui@diag.vn", "01"],
  ["Anh.Lai@diag.vn", "014"],          // everything Hà sees, plus Anh's own
  ["hang.tran@diag.vn", "1"],           // the others gain nothing
  ["anh.lai2@diag.vn", ""], ["anh.lai+x@diag.vn", ""], ["constructor", ""],
  ["long.nguyen+delivery_admin@diag.vn", "01234"], ["long.nguyen4@diag.vn", ""],
]) {
  assert.equal((await repClients(who, "a=eq.1")).map((r: { customer_id: string }) => r.customer_id).join(""), sees, who);
  assert.equal((await searchManagedClients(who, "")).map((r: { code: string }) => r.code).join(""), sees, who);
}
await repClients("anh.lai@diag.vn", "a=eq.1");
assert.match(url, /and=\(or\(sales_email\.ilike\."anh\.lai@diag\.vn",supervisor_email\.ilike\."anh\.lai@diag\.vn",sales_email\.ilike\."ha\.bui@diag\.vn",supervisor_email\.ilike\."ha\.bui@diag\.vn"\)\)/);
console.log("sales-access: ok");
