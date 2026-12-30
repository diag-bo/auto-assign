// Writes one tiny key to each backup Redis so Upstash sees it in use, and fails (with an
// email) if one stops answering. The app moves to a backup only when the main database is
// full, so nothing else would notice a backup that is gone: both had vanished by
// 2026-12-30. Run by .github/workflows/redis-backup-check.yml.
const { env } = process;
const problems = [];

for (const n of [2, 3]) {
  try {
    const url = env[`KV_REST_API_URL_${n}`], token = env[`KV_REST_API_TOKEN_${n}`];
    if (!url || !token) throw new Error("its URL or token secret is missing");
    const redis = async (...cmd) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(cmd),
        signal: AbortSignal.timeout(10_000),
      });
      const { result, error } = await res.json();
      if (!res.ok) throw new Error(`${res.status} ${error}`);
      return result;
    };
    const now = new Date().toISOString();
    await redis("SET", "backup:last_check", now);
    if ((await redis("GET", "backup:last_check")) !== now) throw new Error("it did not return what was written");
    console.log(`backup ${n - 1} (slot ${n}): ok`);
  } catch (e) {
    problems.push(`Backup ${n - 1} (KV_REST_API_URL_${n}): ${e.cause?.code ?? e.message}`);
  }
}

if (problems.length) {
  for (const p of problems) console.log(`::error::${p}`);
  if (env.RESEND_API_KEY && env.ALERT_EMAIL_TO) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "Fleet Auto-Assign <onboarding@resend.dev>",
        to: env.ALERT_EMAIL_TO,
        subject: "⚠️ A backup database is not answering",
        text: `${problems.join("\n")}\n\nThe app still runs on its main database, but it would stop if it had to switch to this backup. Create a new free Upstash database, save its URL and token in the GitHub secrets, then run "Vercel env sync".`,
      }),
    }).catch((e) => ({ ok: false, status: e.message }));
    console.log(res.ok ? "alert email sent" : `::error::alert email failed: ${res.status}`);
  }
  process.exitCode = 1;
}
