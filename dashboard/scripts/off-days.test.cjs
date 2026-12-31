// Off days (lib/off-days.ts): no auto-arm and no automatic fixed-schedule jobs.
// Run: node scripts/off-days.test.cjs (no credentials or network).
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, deps = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (id in deps) return deps[id];
    throw new Error(`Unexpected dependency: ${id}`);
  }, mod, mod.exports);
  return mod.exports;
}
const time = load('src/lib/time.ts');
const offDays = load('src/lib/off-days.ts');
async function at(iso, fn) {
  mock.timers.enable({ apis: ['Date'], now: new Date(iso) });
  try { return await fn(); } finally { mock.timers.reset(); }
}

test('engine: runs Thursday evening, stays off all Friday, starts Saturday 05:00', async () => {
  const armed = [];
  const { autoArmIfDue } = load('src/lib/auto-arm.ts', {
    './time': time, './off-days': offDays,
    './smart-log-kv': {
      getArmHold: async () => null, getLastDisarm: async () => null, clearDisarmAlert: async () => {},
      pushRunLog: async () => {}, setArmState: async (s) => { armed.push(s); },
    },
  });
  assert.equal((await at('2026-12-31T21:57:00+07:00', autoArmIfDue)).kind, 'armed');
  assert.equal(armed[0].armedUntil, Date.parse('2026-12-31T22:00:00+07:00'));
  for (const t of ['00:00', '05:00', '05:30', '12:00', '21:59', '23:59'])
    assert.equal(await at(`2027-01-01T${t}:00+07:00`, autoArmIfDue), null, t);
  assert.equal(armed.length, 1);
  assert.equal(await at('2027-01-02T04:59:00+07:00', autoArmIfDue), null);
  assert.equal((await at('2027-01-02T05:00:00+07:00', autoArmIfDue)).kind, 'armed');
});

test('05:00 run: creates nothing on Friday, runs Saturday; a manual run still works', async () => {
  let runs = 0;
  const { GET, POST } = load('src/app/api/schedule-job/route.ts', {
    'next/server': { NextResponse: { json: (b) => b } },
    '@/lib/schedule-job': { runScheduleJobCycle: async () => { runs++; return { date: '', weekday: 0, results: [] }; } },
    '@/lib/schedule-job-kv': { saveLastRun: async () => {} },
    '@/lib/tat-archive': { getRedis: () => null },
    '@/lib/time': time, '@/lib/off-days': offDays,
  });
  const req = (ua) => ({ nextUrl: new URL('https://example.test/api/schedule-job'), headers: new Headers(ua ? { 'user-agent': ua } : {}) });
  // Vercel's 22:00 UTC cron is 05:00 the NEXT day in Vietnam.
  assert.equal((await at('2026-12-31T22:00:00Z', () => GET(req('vercel-cron/1.0')))).skipped, 'off day');
  assert.equal(runs, 0);
  await at('2027-01-01T22:00:00Z', () => GET(req('vercel-cron/1.0')));
  assert.equal(runs, 1);
  await at('2027-01-01T09:00:00+07:00', () => POST(req()));
  assert.equal(runs, 2);
});

test('05:05 recovery: does not recreate Friday jobs or email about them; Saturday recovers', async () => {
  const oldKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'stub';
  let runs = 0;
  const mails = [], store = new Map();
  const { recoverMorning } = load('src/lib/morning-recovery.ts', {
    './tat-archive': { LOCK_TTL_S: 90, TAT_LOOKBACK_DAYS: 3, getRedis: () => ({
      get: async (k) => store.get(k) ?? null, del: async (k) => { store.delete(k); }, ttl: async () => 604800,
      set: async (k, v, o = {}) => { if (o.nx && store.has(k)) return null; store.set(k, v); return 'OK'; },
    }) },
    './schedule-job-kv': { getLastRun: async () => ({ date: '2026-12-31', results: [] }), saveLastRun: async () => {} },
    './schedule-job': { runScheduleJobCycle: async () => { runs++; return { date: '', weekday: 0, results: [] }; } },
    './smart-log-kv': { getArmState: async () => null },
    './disarm-alert': { sendResendEmail: async (_k, m) => { mails.push(m.html); } },
    './time': time, './off-days': offDays,
  });
  try {
    for (const t of ['05:02', '05:05', '05:30', '05:59', '06:05', '06:08']) await recoverMorning(new Date(`2027-01-01T${t}:00+07:00`));
    assert.equal(runs, 0);
    assert.deepEqual(mails, []);
    await recoverMorning(new Date('2027-01-02T05:05:00+07:00'));
    assert.equal(runs, 1);
  } finally {
    if (oldKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = oldKey;
  }
});
