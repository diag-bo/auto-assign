// Diag Pharmacy one-off loads, into the pharmacy's own Supabase project. Run from dashboard/
// with PHARMACY_SUPABASE_URL + PHARMACY_SUPABASE_SERVICE_ROLE_KEY in .env.local:
//   npx tsx --env-file=.env.local scripts/pharmacy-load.mts seed <seed.json> <stock-day>
//       drugs, KiotViet SKUs, name map and prescription lines from the Sep–Nov buy-report
//       export; the SKUs' on hand becomes <stock-day>'s opening stock.
//   npx tsx --env-file=.env.local scripts/pharmacy-load.mts rx <from> <to>
//       prescriptions for each VN day, straight from Labcenter (the cron's own code).
import { readFileSync } from "node:fs";
import { syncPrescriptions } from "../src/lib/pharmacy-sync";
import { missingPharmacySupabaseEnv, sbSelectAll, sbUpsert } from "../src/lib/supabase-rest";
import { addDays } from "../src/lib/time";

// A local .env.local points Redis at a stub that is not running; nothing here needs
// Redis (the Labcenter login just logs in again), and the clients read env lazily.
for (const k of ["KV_REST_API_URL", "UPSTASH_REDIS_REST_URL", "KV_REST_API_URL_2", "KV_REST_API_URL_3"]) delete process.env[k];

type Row = Record<string, unknown>;
const [cmd, a, b] = process.argv.slice(2);
if (missingPharmacySupabaseEnv().length) throw new Error(`missing ${missingPharmacySupabaseEnv().join(", ")}`);
if (cmd === "seed") {
  const seed = JSON.parse(readFileSync(a, "utf8")) as { drugs: Row[]; skus: Row[]; rxmap: Row[]; lines: Row[] };
  await sbUpsert("pharmacy_drugs", seed.drugs, "drug_key");
  const ids = new Map(
    (await sbSelectAll<{ id: number; drug_key: string }>("pharmacy_drugs", "select=id,drug_key", "id")).map((d) => [d.drug_key, d.id])
  );
  const withId = ({ drug_key, ...r }: Row) => ({ ...r, drug_id: drug_key == null ? null : ids.get(String(drug_key)) ?? null });
  await sbUpsert("pharmacy_skus", seed.skus.map(withId), "kiotviet_id");
  await sbUpsert("pharmacy_rx_map", seed.rxmap.map(withId), "written_key");
  await sbUpsert("pharmacy_rx_lines", seed.lines, "rx_id,line_no", 1000);
  await sbUpsert("pharmacy_stock_daily", seed.skus.map((s) => ({ day: b, kiotviet_id: s.kiotviet_id, on_hand: s.on_hand })), "day,kiotviet_id");
  console.log(`drugs ${seed.drugs.length}, skus ${seed.skus.length}, names ${seed.rxmap.length}, lines ${seed.lines.length}, stock day ${b}`);
} else if (cmd === "rx") {
  const codes = new Set((await sbSelectAll<{ code: string }>("pharmacy_skus", "select=code", "code")).map((s) => s.code));
  for (let d = a; d <= b; d = addDays(d, 1)) console.log(d, JSON.stringify(await syncPrescriptions(d, codes)));
} else {
  throw new Error("usage: seed <seed.json> <stock-day> | rx <from> <to>");
}
