// Run: node scripts/admin-action.test.cjs (no credentials or network).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const run = [], kept = [];
let historyFails = false;
const deps = {
  './time': { vnTimestamp: () => '2026-12-23 09:38:35' },
  './smart-log-kv': { pushRunLog: async rows => { run.push(...rows); } },
  './action-log': { appendAdminLog: async row => { if (historyFails) throw new Error('down'); kept.push(row); } },
};
const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/admin-action.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const lib = {};
vm.runInNewContext(outputText, { exports: lib, require: n => deps[n], console: { error() {} } });

(async () => {
  await lib.logAdminAction({ who: 'Chị A', jobId: 42, action: 'Đã duyệt ghi chú', route: 'PK → D032' });
  assert.equal(run[0].msg, 'Job 42 - Đã duyệt ghi chú (bởi Chị A) | PK → D032', 'route stays the one trailing field');
  assert.deepEqual([...kept[0]], ['2026-12-23 09:38:35', 'Chị A', null, 42, 'Đã duyệt ghi chú', 'PK → D032']);
  await lib.logAdminAction({ who: '', action: 'X' });
  assert.equal(run[1].msg, 'X (bởi ?)');
  historyFails = true;
  await lib.logAdminAction({ who: 'Chị A', action: 'Y' });
  assert.equal(run[2].msg, 'Y (bởi Chị A)', 'a history failure neither throws nor loses the log line');
  console.log('Admin action log checks passed.');
})().catch(e => { console.error(e); process.exitCode = 1; });
