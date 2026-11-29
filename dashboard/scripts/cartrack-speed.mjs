// REST vs fleetweb JSON-RPC, timed side by side on the calls the app actually makes.
//
// WHY: the job lists, job details, job create and job delete all moved to JSON-RPC
// because REST was far slower (cycle list 6–21 s vs ~2.3 s timeline; create ~6x;
// delete ~4.7 s vs ~2 s, measured 2026-07). Cartrack said in 2026-11 the two are now
// the same speed. This measures it instead of taking it on trust.
//
// Each round runs both sides of every pair, alternating which goes first, so a warm
// connection or a busy second on Cartrack's side does not always favour one path.
// Row counts are printed beside the timings so "faster" never means "returned less".
//
// --create also times job creation: throwaway jobs (no driver, one stop at D001,
// dated 30 days ahead so no cycle, rollover or next-day dispatch ever sees them,
// reference SPEEDTEST-…) — each deleted straight away, the deletes timed too.
// Any id it could not delete is printed at the end.
//
// Needs CARTRACK_AUTH and CARTRACK_WEB_PASS (prod). One ct_login per run.
//
//   node scripts/cartrack-speed.mjs [--rounds 5] [--create]

const REST = "https://fleetapi-vn.cartrack.com/rest/delivery";
const RPC = "https://fleetweb-vn.cartrack.com/jsonrpc/index.php";
const D001 = "3927b076-3af9-11ed-b939-506b8dbc8dfb";

const args = process.argv.slice(2);
const ROUNDS = Number(args[args.indexOf("--rounds") + 1]) || 5;
const CREATE = args.includes("--create");

const AUTH = process.env.CARTRACK_AUTH ?? "";
const PASS = process.env.CARTRACK_WEB_PASS ?? "";
if (!AUTH || !PASS) { console.error("CARTRACK_AUTH and CARTRACK_WEB_PASS are required"); process.exit(1); }
const restHeaders = { Authorization: AUTH, "Content-Type": "application/json", Accept: "application/json" };
if (process.env.CARTRACK_COOKIE) restHeaders.Cookie = process.env.CARTRACK_COOKIE;

const vnDate = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 3600_000 + offsetDays * 86400_000).toISOString().slice(0, 10);
const TODAY = vnDate();
const dayWindow = (d) => ({ from: `${d}T00:00:00+07:00`, to: `${d}T23:59:59+07:00` });

// ── transport ──────────────────────────────────────────────────────────────
let cookie = "";
async function login() {
  const account = atob(AUTH.replace(/^Basic\s+/, "")).split(":")[0];
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: AUTH },
    body: JSON.stringify({
      version: "2.0", method: "ct_login", id: 1,
      params: { x: "x", account, username: "", password: PASS, locale: "en-ZA", otp: "",
        browserName: "", version: "3.9.1", environment: "live", thirdParty: false },
    }),
  });
  const body = await res.json().catch(() => null);
  if (body?.result?.status && body.result.status !== "SUCCEEDED") throw new Error(`ct_login: ${body.result.status}`);
  cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error("ct_login returned no cookie");
}

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: AUTH, Cookie: cookie },
    body: JSON.stringify({ version: "2.0", method, id: 1, params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`${method}: HTTP ${res.status} ${JSON.stringify(body.error ?? "").slice(0, 200)}`);
  return body.result;
}

async function rest(path, init = {}) {
  const res = await fetch(`${REST}${path}`, { ...init, headers: restHeaders });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`REST ${init.method ?? "GET"} ${path.split("?")[0]}: HTTP ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

/** Same pagination the app uses (getJobsByStatusAndDate / getJobsByDate). */
async function restJobs(dateVn, statusId) {
  const all = new Map();
  for (let page = 1; page <= 10; page++) {
    const p = new URLSearchParams({
      "filter[scheduled_delivery_ts_from]": `${dateVn} 00:00:00`,
      "filter[scheduled_delivery_ts_to]": `${dateVn} 23:59:59`,
      page: String(page), limit: "1000", per_page: "1000",
    });
    if (statusId != null) p.set("filter[job_status_id]", String(statusId));
    const batch = (await rest(`/jobs?${p}`)).data ?? [];
    let added = 0;
    for (const j of batch) if (!all.has(j.job_id)) { all.set(j.job_id, j); added++; }
    if (batch.length < 1000 || added === 0) break;
  }
  return [...all.values()];
}

// ── the pairs ──────────────────────────────────────────────────────────────
/** What the assign cycle runs every 3 minutes for status 2 (getUnassignedJobsFast vs its REST fallback). */
const unassignedRest = async () => (await restJobs(TODAY, 2)).length;
const unassignedRpc = async () => {
  const ln = await rpc("delivery_jobs_list_new", { data: { scheduleType: "scheduled", filter: dayWindow(TODAY) } });
  const ids = (ln.jobs ?? []).filter((j) => j.jobStatusId === 2 && j.jobId).map((j) => j.jobId);
  if (ids.length === 0) return 0;
  const det = await rpc("delivery_get_job_details", { data: { jobIds: ids } });
  return (det.jobs ?? []).length;
};

/** The rest of the day: REST all-status list (the cycle's fallback) vs the route timeline. */
const dayRest = async () => (await restJobs(TODAY, null)).filter((j) => j.job_status_id === 4 || j.job_status_id === 5).length;
const dayRpc = async () => {
  const r = await rpc("delivery_timeline_route_list", { data: { scheduleType: "scheduled", filter: dayWindow(TODAY) } });
  const ids = new Set();
  for (const route of r.routes ?? []) for (const s of route.orderedStops ?? []) if (s.jobId != null) ids.add(s.jobId);
  return ids.size;
};

/** Status-4 list alone — what /api/sales/trips, cleanup-trips and smart-assign still call on REST. */
const assignedRest = async () => (await restJobs(TODAY, 4)).length;

let sampleJobId = null;
const detailRest = async () => ((await rest(`/jobs/${sampleJobId}`)).data?.job_id === sampleJobId ? 1 : 0);
const detailRpc = async () => ((await rpc("delivery_get_job_details", { data: { jobIds: [sampleJobId] } })).jobs ?? []).length;

// ── create / delete ────────────────────────────────────────────────────────
const FUTURE = vnDate(30);
const leftovers = [];
let seq = 0;
const ref = () => `SPEEDTEST-${Date.now()}-${++seq}`;
const NOTE = "Speed test — created and deleted automatically, ignore";

const createRest = async () => {
  const body = await rest("/jobs", {
    method: "POST",
    body: JSON.stringify({
      job_type_id: 3, schedule_type_id: 1, reference_number: ref(),
      scheduled_delivery_ts: `${FUTURE} 10:00:00`,
      stops: [{ stop_type_id: 3, customer_id: D001, duration: 5, note: NOTE }],
    }),
  });
  const id = body.data?.job_id;
  if (!id) throw new Error(`REST create: no job_id in ${JSON.stringify(body).slice(0, 200)}`);
  leftovers.push(id);
  return id;
};
const createRpc = async () => {
  const r = await rpc("delivery_create_job", {
    data: {
      jobTypeId: 3, scheduleTypeId: 2, referenceNumber: ref(),
      scheduledDeliveryTs: `${FUTURE}T10:00:00+07:00`,
      stops: [{ stopTypeId: 3, customerId: D001, duration: 5, note: NOTE }],
    },
  });
  const id = r?.data?.jobId ?? r?.data?.job_id;
  if (!id) throw new Error(`RPC create: no job id in ${JSON.stringify(r).slice(0, 200)}`);
  leftovers.push(id);
  return id;
};
const forget = (id) => { const i = leftovers.indexOf(id); if (i >= 0) leftovers.splice(i, 1); };
const deleteRest = async (id) => { await rest(`/jobs/${id}?force=true`, { method: "DELETE" }); forget(id); return 1; };
const deleteRpc = async (id) => {
  const r = await rpc("delivery_delete_job", { data: { jobIds: [id] } });
  const echo = r?.deletedJobIds;
  const ok = Array.isArray(echo) ? echo.map(Number).includes(id) : echo?.[id] !== undefined;
  if (!ok) throw new Error(`RPC delete ${id}: not echoed (${JSON.stringify(r).slice(0, 120)})`);
  forget(id);
  return 1;
};

// ── harness ────────────────────────────────────────────────────────────────
const samples = {}; // name → { ms: [], rows: [], errors: [] }
async function time(name, fn) {
  const s = (samples[name] ??= { ms: [], rows: [], errors: [] });
  const t = performance.now();
  try {
    const out = await fn();
    s.ms.push(performance.now() - t);
    s.rows.push(out);
    return out;
  } catch (e) {
    s.errors.push(`${Math.round(performance.now() - t)}ms ${e.message}`);
    return null;
  }
}
const pair = async (round, a, b) => {
  const [first, second] = round % 2 === 0 ? [a, b] : [b, a];
  await time(...first);
  await time(...second);
};

const stats = (xs) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: s[0], med: q(0.5), max: s[s.length - 1] };
};

async function main() {
  console.log(`Cartrack REST vs JSON-RPC — ${new Date().toISOString()} — VN day ${TODAY}, ${ROUNDS} rounds${CREATE ? ", with create/delete" : ""}`);
  const tLogin = performance.now();
  await login();
  console.log(`ct_login: ${Math.round(performance.now() - tLogin)} ms`);

  // A real job id for the detail pair: today's first status-4 job.
  const s4 = await restJobs(TODAY, 4).catch(() => []);
  sampleJobId = s4[0]?.job_id ?? null;

  for (let round = 0; round < ROUNDS; round++) {
    await pair(round, ["unassigned (s2) · REST", unassignedRest], ["unassigned (s2) · RPC", unassignedRpc]);
    await pair(round, ["day s4+s5 · REST", dayRest], ["day s4+s5 · RPC timeline", dayRpc]);
    await time("assigned (s4) · REST", assignedRest);
    if (sampleJobId) await pair(round, ["job detail · REST", detailRest], ["job detail · RPC", detailRpc]);
    if (CREATE) {
      // Each create is deleted by the OTHER path half the time, so both deletes are
      // timed on jobs from both creators.
      const [cFirst, cSecond] = round % 2 === 0 ? [["create · REST", createRest], ["create · RPC", createRpc]] : [["create · RPC", createRpc], ["create · REST", createRest]];
      const id1 = await time(...cFirst);
      const id2 = await time(...cSecond);
      if (id1) await time("delete · REST", () => deleteRest(id1));
      if (id2) await time("delete · RPC", () => deleteRpc(id2));
    }
    process.stdout.write(`round ${round + 1}/${ROUNDS} done\n`);
  }

  console.log("\n| call | n | median ms | min ms | max ms | rows (median) | errors |");
  console.log("|---|---|---|---|---|---|---|");
  for (const [name, s] of Object.entries(samples)) {
    const st = stats(s.ms);
    const rows = stats(s.rows.filter((r) => typeof r === "number"));
    const f = (x) => (x == null ? "–" : String(Math.round(x)));
    console.log(`| ${name} | ${st?.n ?? 0} | ${f(st?.med)} | ${f(st?.min)} | ${f(st?.max)} | ${name.startsWith("create") ? "–" : f(rows?.med)} | ${s.errors.length} |`);
  }
  for (const [name, s] of Object.entries(samples)) for (const e of s.errors) console.log(`  ! ${name}: ${e}`);

  // Anything a delete missed: try once more, then name it.
  for (const id of [...leftovers]) await deleteRest(id).catch(() => deleteRpc(id)).catch(() => {});
  if (leftovers.length) {
    console.log(`\n!! NOT DELETED — remove by hand: ${leftovers.join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch(async (e) => {
  console.error(e);
  for (const id of [...leftovers]) await deleteRest(id).catch(() => deleteRpc(id)).catch(() => {});
  if (leftovers.length) console.error(`!! NOT DELETED — remove by hand: ${leftovers.join(", ")}`);
  process.exit(1);
});
