// The Vercel accounts the app rotates across, and the few API calls both the
// rotation and the env sync need. Each account's token is a GitHub secret named
// VERCEL_TOKEN_<id>; its team is looked up from the token, so nothing else about an
// account has to be stored.

export const DOMAIN = "diag-logistics.vercel.app";

// Rotation order: the domain passes round-robin in this order, skipping paused
// accounts (turn length: TURN_MS in vercel-rotate.mjs).
export const ACCOUNTS = [
  { id: "C", project: "auto-assign" }, // team diag4 (auto-assign-six.vercel.app)
  { id: "D", project: "auto-assign" }, // team diag-bo2 (auto-assign-eta.vercel.app)
  { id: "B", project: "auto-assign-b" }, // team bologistics283-8297s-projects (auto-assign-b.vercel.app)
  { id: "A", project: "diag-logistics" }, // team longnguyenthanh075-5963s-projects (account-1a.vercel.app)
  { id: "E", project: "auto-assign" }, // team logisitcs, spelled so (auto-assign-tau.vercel.app)
];

const teams = {};

async function call(token, method, path, body) {
  const res = await fetch(`https://api.vercel.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]} → ${res.status} ${json.error?.message ?? ""}`);
  return json;
}

/** One Vercel API call as this account. */
export async function api(acct, method, path, body) {
  const token = process.env[`VERCEL_TOKEN_${acct.id}`];
  if (!token) throw new Error(`secret VERCEL_TOKEN_${acct.id} is missing`);
  if (!teams[acct.id]) {
    const { user } = await call(token, "GET", "/v2/user");
    teams[acct.id] = user.defaultTeamId ?? (await call(token, "GET", "/v2/teams?limit=1")).teams[0].id;
  }
  const sep = path.includes("?") ? "&" : "?";
  return call(token, method, `${path}${sep}teamId=${teams[acct.id]}`, body);
}

/** Is this address serving? A paused account (over a plan limit) answers every request
 *  with an x-vercel-error header before any code runs, and so does a project with no
 *  production deployment yet. The icon comes from Vercel's cache: no CPU. */
export async function serving(host) {
  const res = await fetch(`https://${host}/favicon.ico`, { redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return !!res && !res.headers.get("x-vercel-error");
}

/** Does this account hold the domain (and since when — the time it was added to
 *  this project), and is it serving? */
export async function inspect(acct) {
  const { domains } = await api(acct, "GET", `/v9/projects/${acct.project}/domains?limit=50`);
  const names = domains.map((d) => d.name);
  const alias = names.find((n) => n !== DOMAIN);
  const healthy = !!alias && await serving(alias);
  const since = domains.find((d) => d.name === DOMAIN)?.createdAt ?? null;
  return { holds: names.includes(DOMAIN), since, alias, healthy };
}

/** The commit an account's own address is serving right now (hook builds and redeploys
 *  carry the commit they were built from, so a redeploy of old code shows as old). */
export async function servedCommit(acct, alias) {
  const { meta } = await api(acct, "GET", `/v13/deployments/${alias}`);
  if (!meta?.githubCommitSha) throw new Error("the deployment names no commit");
  return meta.githubCommitSha;
}
