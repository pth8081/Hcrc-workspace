// tests/test-payroll-submit-lock.js — v33.39: Gửi Duyệt phải chờ Tính Lương ghi xong, và luôn nhả khoá. Khoá giả nhưng chặn thật theo tên.
'use strict';
const assert = require('assert'), http = require('http'), express = require('express'), P = require.resolve('../lib/recordStore');
const held = new Map(), log = []; let failLock = false;
const withAppLock = async (key, fn) => { if (failLock) throw Object.assign(new (require('../lib/httpErrors').HttpError)(409, 'Hệ thống đang bận')); const before = held.get(key) || Promise.resolve(); let free; held.set(key, before.then(() => new Promise(r => { free = r; }))); await before; await null; try { return await fn(); } finally { free(); } };
require.cache[P] = { id: P, filename: P, loaded: true, exports: { withAppLock, getAllForCollection: async () => [] } };
const { calculateLock } = require('../routes/payrollContract'), wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const app = express(); app.post('/periods/:id/submit', calculateLock, async (req, res) => { log.push('gui-' + req.params.id); if (req.query.bad) return res.status(409).json({ error: 'x' }); res.json({ ok: true }); });
  const srv = http.createServer(app); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const go = (id, q = '') => fetch(`http://127.0.0.1:${srv.address().port}/periods/${id}/submit${q}`, { method: 'POST' });
  const calc = withAppLock('payroll_calculate:7', async () => { await wait(150); log.push('tinh-xong'); }); const s = go(7); const other = await go(8); assert.equal(other.status, 200); assert.equal((await s).status, 200); await calc; assert.deepStrictEqual(log, ['gui-8', 'tinh-xong', 'gui-7']); console.log('PASS: chờ Tính Lương của đúng kỳ đó, kỳ khác không phải chờ');
  assert.equal((await go(7, '?bad=1')).status, 409); let done = false; await Promise.race([withAppLock('payroll_calculate:7', async () => { done = true; }), wait(1000)]); assert(done); console.log('PASS: bị từ chối vẫn nhả khoá');
  failLock = true; const r = await go(7); assert.equal(r.status, 409); assert.match((await r.json()).error, /đang bận/); console.log('PASS: không lấy được khoá thì báo bận, không treo');
  console.log('==== 3/3 passed, 0 FAILED ===='); srv.close(); process.exit(0);
})().catch(e => { console.log('FAIL: ' + e.stack); process.exit(1); });
