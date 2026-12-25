/**
 * "Cập nhật DAV", run from a PC in Vietnam instead of from our server.
 * DAV has dropped connections from Vercel (Singapore) since about 2026-12-24, so the
 * button on /pharmacy cannot reach it. Same pages, same pause and same rows as
 * /api/pharmacy/dav-registry/refresh: about 1,200 pages, 50 minutes or so.
 *
 * Reads two pages and stores nothing:  npx tsx scripts/dav-copy.mts
 * Takes the copy:  npx tsx --env-file=.env.local scripts/dav-copy.mts --write
 * A run that stops prints the --from (and --otc) to carry on with.
 */
import { DAV_API, davFetchError, davPageBody, davRegistryRows, parseDavItems, REFRESH_PAGE, REFRESH_PAUSE_MS, REFRESH_RETRY_WAITS_MS, type DavList } from "../src/lib/pharmacy-drugs";
import { missingPharmacySupabaseEnv, sbUpsert } from "../src/lib/supabase-rest";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const write = process.argv.includes("--write");
const at = arg("--at") ?? new Date().toISOString();
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
if (write && missingPharmacySupabaseEnv().length) throw new Error(`Missing ${missingPharmacySupabaseEnv().join(", ")}`);

async function onePage(skip: number, list: DavList) {
  const res = await fetch(DAV_API, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(davPageBody(skip, REFRESH_PAGE, list)), signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const total = Number(json?.result?.totalCount ?? 0), items = parseDavItems(json);
  // An empty page before the end is a DAV fault, not the end of the list.
  if (!items.length && (total === 0 || skip < total)) throw new Error(`empty page (total ${total})`);
  const rows = davRegistryRows(items, at, list === "otc");
  if (write) await sbUpsert("pharmacy_dav_registry", rows, "reg_no");
  return { total, rows, raw: Number(json.result.items.length) };
}

async function copy(list: DavList, from: number) {
  let skip = from, total = 0, old = 0;
  do {
    let r: Awaited<ReturnType<typeof onePage>> | undefined;
    for (let i = 0; !r; i++) {
      try { r = await onePage(skip, list); }
      catch (e) {
        console.log(`  ${list} ${skip}: ${davFetchError(e)}`);
        if (i >= REFRESH_RETRY_WAITS_MS.length) {
          console.log(`STOPPED. Carry on with: --write --at ${at} --from ${skip}${list === "otc" ? " --otc" : ""}`);
          process.exit(1);
        }
        await wait(REFRESH_RETRY_WAITS_MS[i]);
      }
    }
    total = r.total; skip += r.raw; old += r.rows.filter((x) => x.old_reg_no).length;
    if (!write || (skip / REFRESH_PAGE) % 20 < 1 || skip >= total) console.log(`${list}: ${Math.min(skip, total)} / ${total}, ${old} with an old number`);
    await wait(REFRESH_PAUSE_MS);
  } while (write && skip < total);
}

const from = Math.max(0, Number(arg("--from")) || 0);
if (!process.argv.includes("--otc")) await copy("all", from);
await copy("otc", process.argv.includes("--otc") ? from : 0);
console.log(write ? "DONE" : "Dry run: nothing stored.");
