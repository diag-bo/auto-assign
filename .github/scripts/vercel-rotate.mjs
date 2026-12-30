// Moves diag-logistics.vercel.app round-robin across the healthy accounts: each holds
// it for one turn, then it passes to the next healthy account in order; a paused
// account is skipped, and moved off once CHECKS checks in a row fail; one serving old
// code gets no turn. Run every 5 minutes by .github/workflows/vercel-rotate.yml; every run works the whole answer out again
// from the domain itself, so a missed or late run costs nothing.
import { ACCOUNTS, DOMAIN, api, inspect, servedCommit, serving } from "./vercel-accounts.mjs";

// One turn = 8 days of holding the domain. The engine runs on a fixed beat (every
// 3 minutes, 05:00–22:00), so days held IS runs done — the share is equal without
// counting anything. The 6 h slack keeps the hand-over inside the night window.
export const TURN_MS = 8 * 86_400_000 - 6 * 3_600_000;

// A push takes a few minutes to build, so an account is "behind" only when it lacks a
// commit older than this.
export const BUILD_GRACE_MS = 30 * 60_000;

// An account counts as down only when this many checks in a row fail, so one lost
// request can't move the live site in working hours.
export const CHECKS = 4;
export const CHECK_GAP_MS = 10_000;

/** Repeats look() until it finds the account healthy, at most CHECKS times. A check that
 *  couldn't be read never replaces one that could, so a holder is not forgotten. */
export async function confirmed(look, gapMs = CHECK_GAP_MS) {
  let last;
  for (let i = 1; i <= CHECKS; i++) {
    const seen = await look().catch((e) => ({ error: e.message, holds: false, healthy: false }));
    if (seen.healthy) return i > 1 ? { ...seen, failedChecks: i - 1 } : seen;
    if (!last || last.error || !seen.error) last = seen;
    if (i < CHECKS) await new Promise((r) => setTimeout(r, gapMs));
  }
  return { ...last, failedChecks: CHECKS };
}

/** missing = the master commits an account doesn't serve, as GitHub's compare lists them. */
export function isBehind(missing, now) {
  return missing.some((c) => now - Date.parse(c.commit.committer.date) > BUILD_GRACE_MS);
}

/** Pure decision. ids in rotation order; holder = id or null; healthy = Set of ids;
 *  behind = Set of ids serving old code; heldMs = how long the holder has had the
 *  domain. Returns the id to move to, or null to stay. An account that is behind gets
 *  no planned turn (B put weeks-old code live on 2026-12-21), but old code still beats
 *  a paused holder, and a manual move is a person's decision. */
export function plan({ ids, holder, healthy, behind = new Set(), heldMs, hour, force }) {
  if (force) return healthy.has(force) && force !== holder ? force : null;
  const h = ids.indexOf(holder);
  const able = [...ids.slice(h + 1), ...ids.slice(0, h + 1)].filter((id) => id !== holder && healthy.has(id));
  const next = able.find((id) => !behind.has(id)) ?? null;
  if (!holder || !healthy.has(holder)) return next ?? able[0] ?? null; // holder down: move now
  return hour < 5 && heldMs >= TURN_MS ? next : null; // turn over only 00:00–04:59 VN, engine asleep
}

/** Is this account serving old code? Not being able to tell counts as no, with a
 *  warning: a failed lookup must not stop the rotation. */
async function checkBehind(acct, alias) {
  try {
    const sha = await servedCommit(acct, alias);
    const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/compare/${sha}...master`, {
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error(`GitHub compare → ${res.status}`);
    const { ahead_by, commits } = await res.json();
    const behind = isBehind(commits, Date.now());
    console.log(`${acct.id} serves ${sha.slice(0, 8)}, ${ahead_by} commit(s) behind master`);
    if (behind) console.log(`::warning::${acct.id} is serving old code (${sha.slice(0, 8)}, ${ahead_by} commits behind) — no planned turn until it builds master`);
    return behind;
  } catch (e) {
    console.log(`::warning::could not tell which commit ${acct.id} serves: ${e.message}`);
    return false;
  }
}

async function main() {
  const force = (process.env.FORCE_TO ?? "").trim().toUpperCase();
  const vn = new Date(Date.now() + 7 * 3600_000);
  const state = {};
  await Promise.all(ACCOUNTS.map(async (a) => { state[a.id] = await confirmed(() => inspect(a)); }));
  for (const a of ACCOUNTS) console.log(`${a.id} (${a.project}):`, JSON.stringify(state[a.id]));
  const holder = ACCOUNTS.find((a) => state[a.id].holds)?.id ?? null;
  const healthy = new Set(ACCOUNTS.filter((a) => state[a.id].healthy).map((a) => a.id));
  const behind = new Set();
  for (const a of ACCOUNTS) if (healthy.has(a.id) && await checkBehind(a, state[a.id].alias)) behind.add(a.id);
  // The live address has the last word: while it answers, nothing is moved as "down".
  if (!healthy.has(holder) && await serving(DOMAIN)) {
    console.log(`::warning::${holder ?? "the holder"} failed its checks, but ${DOMAIN} is serving — no emergency move`);
    if (holder) healthy.add(holder);
    else if (!force || force === "AUTO") return; // its account couldn't be read
  }
  const heldMs = holder ? Date.now() - state[holder].since : 0;
  if (holder && !state[holder].since) console.log(`::warning::no start time for ${holder}'s hold — planned turns cannot advance`);
  else if (holder) console.log(`${holder} has held ${DOMAIN} ${(heldMs / 86_400_000).toFixed(1)} days (turn: ${(TURN_MS / 86_400_000).toFixed(2)})`);
  const to = plan({
    ids: ACCOUNTS.map((a) => a.id), holder, healthy, behind, heldMs,
    hour: vn.getUTCHours(), force: force === "AUTO" ? "" : force,
  });
  if (!to) return console.log(`stay: ${DOMAIN} on ${holder ?? "nobody"}`);

  const from = ACCOUNTS.find((a) => a.id === holder);
  const dest = ACCOUNTS.find((a) => a.id === to);
  console.log(`move: ${DOMAIN} ${holder ?? "nobody"} → ${to}`);
  if (from) await api(from, "DELETE", `/v9/projects/${from.project}/domains/${DOMAIN}`);
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      await api(dest, "POST", `/v10/projects/${dest.project}/domains`, { name: DOMAIN });
      return console.log("moved");
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  // Never leave the domain on nobody: hand it back.
  if (from) await api(from, "POST", `/v10/projects/${from.project}/domains`, { name: DOMAIN });
  throw last;
}

if (process.argv[1]?.endsWith("vercel-rotate.mjs")) await main();
