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

test('cron ping on Friday: books from Labcenter batches, runs no cycle, stops at 22:00', async () => {
  const oldSecret = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  let books = 0, cycles = 0, armed = null, locked = false, tasks = [];
  const { GET } = load('src/app/api/assign/cron/route.ts', new Proxy({
    'next/server': { NextResponse: { json: (b) => b }, after: (fn) => { tasks.push(fn); } },
    '@/lib/run-cycle': { runArmedCycle: async () => { cycles++; } },
    '@/lib/batch-trip-engine': { moreBatchLooks: async () => {}, bookBatchTripsOnly: async () => { assert.equal(locked, true); books++; } },
    '@/lib/smart-log-kv': {
      getArmState: async () => armed, setCronHeartbeat: async () => {}, primaryAlive: async () => false, beatId: () => '',
      acquireCycleLock: async () => !locked && (locked = true), releaseCycleLock: async () => { locked = false; },
    },
    '@/lib/auto-arm': { inAutoArmWindow: load('src/lib/auto-arm.ts', { './time': time, './off-days': offDays, './smart-log-kv': {} }).inAutoArmWindow,
      autoArmIfDue: async () => null },
    '@/lib/off-days': offDays, '@/lib/time': time,
    '@/lib/pharmacy-sync': { maybePharmacySync: async () => {}, pharmacySyncDue: async () => false },
  }, {
    has: () => true,
    // Everything else on the ping is somebody else's work: a stand-in that does nothing.
    get: (known, id) => known[id] ?? new Proxy({}, { get: () => async () => null }),
  }));
  const ping = (t) => at(t, async () => {
    tasks = [];
    const res = await GET({ headers: new Headers() });
    for (const run of tasks) await run();
    assert.equal(locked, false);
    return res;
  });
  try {
    assert.equal((await ping('2027-01-01T07:00:00+07:00')).skipped, 'disarmed');
    assert.deepEqual([books, cycles], [1, 0]);
    await ping('2027-01-01T21:59:00+07:00');
    assert.deepEqual([books, cycles], [2, 0]);
    for (const t of ['2027-01-01T04:59:00+07:00', '2027-01-01T22:00:00+07:00', '2027-01-04T07:00:00+07:00']) await ping(t);
    assert.deepEqual([books, cycles], [2, 0], 'not at night, not on an ordinary day');
    armed = { env: 'prod' };
    await ping('2027-01-01T08:00:00+07:00');
    assert.deepEqual([books, cycles], [2, 1], 'switched on by hand: the normal cycle, not this');
  } finally {
    if (oldSecret !== undefined) process.env.CRON_SECRET = oldSecret;
  }
});

test('PSC booking on Friday: the trip is made without a driver; Saturday gets the rostered one', async () => {
  const made = [], lines = [];
  const any = () => new Proxy({}, { get: () => async () => null });
  const known = {
    'next/server': { NextResponse: { json: (b, o) => ({ status: o?.status ?? 200, ...b }) } },
    '@/lib/cartrack': { getLiveDrivers: async () => [{ deliveryDriverId: 'd1' }],
      createJob: async (payload) => { made.push(payload); return { ok: true, status: 200, via: 'rpc', body: { data: { job_id: 5 } } }; } },
    '@/lib/job-detail': { stripDriverCode: (n) => n },
    '@/lib/job-filters': { pscPairKey: (a, b) => `${a}|${b}`, PICKUP_PHOTO_TODO: {}, DROPOFF_PHOTO_TODO: {} },
    '@/lib/smart-log-kv': { acquireCreateLock: async () => true, releaseCreateLock: async () => {}, lookupPscPair: async () => null,
      markPscPair: async () => {}, pushRunLog: async (l) => { lines.push(...l); } },
    '@/lib/day-snapshot': { storedDriversJobs: async () => null },
    '@/lib/psc-dup': { livePairDuplicate: async () => null, shortCode: (s) => s.replace('BRA - ', '') },
    '@/lib/config': { loadConfig: async () => ({}) }, '@/lib/leave-config': { loadLeaveEntries: async () => [] },
    '@/lib/fixed-driver': { resolveFixedDriver: () => ({ driverId: 'd1', name: 'Rostered' }) },
    '@/lib/batch-trips': { isBatchTripPsc: () => false },
    '@/lib/off-days': offDays, '@/lib/time': time,
  };
  const { POST } = load('src/app/api/psc-assign/route.ts', new Proxy(known, { has: () => true, get: (k, id) => k[id] ?? any() }));
  const book = (t) => at(t, () => POST({ nextUrl: new URL('https://example.test/api/psc-assign'), headers: new Headers(),
    json: async () => ({ psc_pickup: 'BRA - D010', dropoff_location: 'BRA - D001', pickup: 'p', dropoff: 'q' }) }));
  const friday = await book('2027-01-01T08:00:00+07:00');
  assert.deepEqual([friday.success, friday.job_id, friday.driver_id, friday.driver_name], [true, 5, null, null]);
  assert.equal('delivery_driver_id' in made[0], false);
  assert.equal(lines.length, 0);
  const saturday = await book('2027-01-02T08:00:00+07:00');
  assert.equal(saturday.driver_id, 'd1');
  assert.equal(made[1].delivery_driver_id, 'd1');
  assert.equal(made.length, 2);
});

test('branch driver picker on Friday: refused before anything is read or changed; Saturday works', async () => {
  let reads = 0, assigned = 0;
  const ID = '00000000-0000-0000-0000-000000000001';
  const known = {
    'next/server': { NextResponse: class { static json(b, o) { return { status: o?.status ?? 200, ...b }; } } },
    '@/lib/cartrack': { assignJob: async () => { assigned++; return { status: 200 }; },
      getJobDetailsFast: async () => { reads++; return { data: { job_id: 7, job_status_id: 4, create_ts: '2027-01-02 08:00:00',
        stops: [{ stop_type_id: 1, customer_id: 'p', stop_status_id: 1 }, { stop_type_id: 2, customer_id: 'q', stop_status_id: 1 }] } }; } },
    '@/lib/job-filters': { isCompletedOrRejectedStop: () => false },
    '@/lib/psc-driver-choices': { loadChoiceInputs: async () => { reads++; return {}; }, driverChoices: () => ({ drivers: [{ driver_id: ID, name: 'Picked' }] }) },
    '@/lib/smart-log-kv': { pushRunLog: async () => {} }, '@/lib/day-snapshot': { storedDriversJobs: async () => null },
    '@/lib/psc-wait': { driverLast: () => null }, '@/lib/off-days': offDays, '@/lib/time': time,
  };
  const { GET, POST } = load('src/app/api/psc-assign/reassign/route.ts', known);
  const url = new URL('https://example.test/api/psc-assign/reassign?pickup=p&dropoff=q&at=08:00');
  const pick = (t) => at(t, () => POST({ nextUrl: url, json: async () => ({ job_id: 7, driver_id: ID }) }));
  const list = (t) => at(t, () => GET({ nextUrl: url }));
  for (const res of [await pick('2027-01-01T09:00:00+07:00'), await list('2027-01-01T09:00:00+07:00')])
    assert.deepEqual([res.status, res.code], [409, 'off_day']);
  assert.deepEqual([reads, assigned], [0, 0]);
  assert.equal((await pick('2027-01-02T09:00:00+07:00')).driver_name, 'Picked');
  assert.equal(assigned, 1);
});

test('direct KQ/VT delivery on Friday: the trip is made without a driver; Saturday gets one', async () => {
  const ID = '00000000-0000-0000-0000-000000000001', created = [];
  let work;
  const none = async () => null;
  const known = {
    'next/server': { NextResponse: { json: (b, o) => ({ status: o?.status ?? 200, ...b }) }, after: (fn) => { work = fn; } },
    '@/lib/cartrack': { BASE_URL: '', getHeaders: () => ({}), getCustomerById: async () => ({ data: { customer_name: 'Client', latitude: 1, longitude: 1 } }) },
    '@/lib/psc-routes-data': { PSC_ROUTES: [{ pickup: 'p', psc_pickup: 'BRA - D006', lat: 1, lon: 1 }] },
    '@/lib/kqvt': { pscClients: async () => new Set([ID]), loadPending: async () => [], kqvtDropoff: async () => ({ dropoff: 'p' }), isNear: async () => true,
      pscName: () => 'D006', pickCollector: async () => ({ driverId: 'rostered', name: 'Rostered' }), savePending: none, logBooking: none,
      createCollectJob: async (_entry, _ref, who) => { created.push(who?.driverId ?? null); return { jobId: 7, driverId: who?.driverId ?? null, status: 200 }; } },
    '@/lib/config': { loadConfig: async () => ({}) }, '@/lib/leave-config': { loadLeaveEntries: async () => [] },
    '@/lib/psc-dup': { shortCode: () => 'D006' }, '@/lib/place-label': { codeLabel: String, placeLabel: String }, '@/lib/customer-search': {},
    '@/lib/smart-log-kv': { acquireCreateLock: async () => true, releaseCreateLock: none, pushRunLog: none },
    '@/lib/cartrack-files': { proofUploadConfigured: () => true }, '@/lib/job-filters': {},
    '@/lib/kqvt-request': { KINDS: { kq: { items: ['KQ'] } }, parseBooking: () => [{ customer_id: ID, kind: 'kq', note: '', files: [] }] },
    '@/lib/sales-session': {}, '@/lib/admin-session': {}, '@/lib/supabase-rest': {}, '@/lib/off-days': offDays, '@/lib/time': time,
  };
  const { POST } = load('src/app/api/psc-delivery/route.ts', known);
  const book = (t) => at(t, async () => {
    const res = await POST({ nextUrl: new URL('https://example.test/api/psc-delivery'), json: async () => ({ pickup: 'p' }) });
    assert.equal(res.status, 202);
    await work();
  });
  await book('2027-01-01T09:00:00+07:00');
  await book('2027-01-02T09:00:00+07:00');
  assert.deepEqual(created, [null, 'rostered']);
});
