// server/tests/test-uniform-receive-route.js
//
// Gọi ROUTE THẬT POST /api/records/uniformRegistrations/:id/receive (chỉ stub tầng lưu trữ/đăng nhập):
// sinh + tái dùng mã SKU, request bị từ chối không ghi gì, và lỗi CSDL giữa chừng không làm mất hàng.
//
// Chạy: node server/tests/test-uniform-receive-route.js
'use strict';
const assert = require('assert');
const http = require('http');
const path = require('path');
const express = require('express');
const { HttpError } = require('../lib/httpErrors');

function stub(rel, over, keepReal) {
  const f = require.resolve(path.join('..', rel));
  const real = keepReal ? require(f) : {};
  require.cache[f] = { id: f, filename: f, loaded: true, exports: { ...real, ...over }, children: [], paths: [] };
}
const clone = (x) => JSON.parse(JSON.stringify(x));
let db, app, fail, writes, cur; const locks = {};

const USERS = {
  A: { username: 'gdA', name: 'GĐ A', dept: 'ST A', perms: { uniformStoreManage: true } },
  B: { username: 'gdB', name: 'GĐ B', dept: 'ST B', perms: { uniformStoreManage: true } },
  HC: { username: 'hc', name: 'HC', dept: 'Hành Chính', perms: { uniformManage: true } },
  REG: { username: 'regA', name: 'Đăng ký A', dept: 'ST A', perms: { uniformRegister: true } }
};
async function withLocked(c, id, fn) {
  const i = (db[c] || []).findIndex(x => x.id === id);
  if (i < 0) throw new HttpError(404, 'Không tìm thấy hồ sơ');
  fail.beforeLock?.(c, id);
  const next = await fn(clone(db[c][i]));
  db[c][i] = next; writes.push(c);
  return clone(next);
}
stub('lib/auth', {
  requireAuth: (req, res, next) => { req.user = { username: cur.username }; req.freshUser = cur; req.allUsers = Object.values(USERS); next(); },
  blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async p => p, isBcryptHash: () => false, validatePin: () => null
});
stub('lib/recordStore', {
  getAllForCollection: async c => clone(db[c] || []),
  getAllForCollectionCached: async c => clone(db[c] || []),
  withLockedRecordById: withLocked, withLockedRecordForCollection: withLocked,
  insertRecord: async (c, r) => {
    if (fail.insert) { fail.insert = false; throw new Error('SQL timeout'); }
    db[c].push(clone(r)); writes.push(c); return clone(r);
  },
  withAppLock: (k, fn) => { const run = (locks[k] || Promise.resolve()).then(fn); locks[k] = run.catch(() => {}); return run; } // xếp hàng thật như máy chủ
}, true);
stub('lib/appData', {
  getAllAppData: async () => clone(app), getAppDataValue: async k => clone(app[k]),
  withLockedAppDataValue: async (k, fn) => { if (fail.sku) throw new Error('lock timeout'); app[k] = await fn(clone(app[k])); return clone(app[k]); }
}, true);
stub('lib/systemLogStore', { insertSystemLog: async () => {} }, true);

const recordActions = require('../lib/recordActions');
const server = express().use(express.json()).use('/api/records', require('../routes/records'));

function reset() {
  writes = []; fail = {};
  const L = { name: 'Áo sơ mi', size: 'L', qty: 3 };
  app = { uniformCatalog: [{ id: 1, name: 'Áo sơ mi', sizes: ['L'] }], users: Object.values(USERS), stores: ['ST A', 'ST B'], formTemplates: {} };
  db = {
    uniformRegPeriods: [{ id: 10, name: 'K1', regStatus: 'CLOSED' }], uniformPeriods: [],
    uniformRegistrations: [
      { id: 1, periodId: 10, dept: 'ST A', status: 'ALLOCATED', items: [L], adjustedItems: [L] },
      { id: 2, periodId: 10, dept: 'ST B', status: 'ALLOCATED', items: [L], adjustedItems: [L] },
      { id: 3, periodId: 10, dept: 'ST A', status: 'SUBMITTED', items: [L], adjustedItems: [L] }
    ]
  };
}
const stockOf = d => recordActions.computeUniformStock(db.uniformPeriods, d, [], [], []).get('Áo sơ mi|||L')?.stock || 0;

let passed = 0, failed = 0;
async function test(name, fn) {
  reset();
  try { await fn(); passed++; console.log('PASS: ' + name); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.message}`); }
}

const srv = http.createServer(server).listen(0, '127.0.0.1', async () => {
  const receive = async (u, id) => {
    cur = USERS[u];
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/records/uniformRegistrations/${id}/receive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return { status: r.status, body: await r.json() };
  };
  const errorLog = console.error; console.error = () => {};

  await test('Siêu thị đầu sinh SKU, siêu thị sau dùng lại đúng mã, chung 1 shadow period', async () => {
    const a = await receive('A', 1);
    const code = a.body.uniformCatalog[0].codesBySize.L;
    assert.ok(a.status === 200 && code);
    const b = await receive('B', 2);
    assert.strictEqual(b.body.uniformCatalog[0].codesBySize.L, code);
    assert.strictEqual(db.uniformPeriods.length, 1);
    assert.deepStrictEqual([stockOf('ST A'), stockOf('ST B')], [3, 3]);
  });
  await test('Nhận lại lần 2 sau khi đã vào kho -> 409, không cộng thêm', async () => {
    await receive('A', 1);
    assert.strictEqual((await receive('A', 1)).status, 409);
    assert.strictEqual(stockOf('ST A'), 3);
  });
  for (const [u, id, status, label] of [['B', 1, 403, 'khác siêu thị'], ['REG', 1, 403, 'chỉ uniformRegister'], ['A', 3, 409, 'chưa cấp phát'], ['A', 99, 404, 'không tồn tại']]) {
    await test(`Từ chối (${label}) -> ${status}, không ghi gì`, async () => {
      assert.strictEqual((await receive(u, id)).status, status);
      assert.deepStrictEqual(writes, []);
    });
  }
  await test('Kỳ đang mở: route phân bổ, phân bổ tiếp, mở lại, sửa kỳ; nhận phiếu tiếp cộng thêm vào kho (v33.66)', async () => {
    const post = async (u, path, body) => { cur = USERS[u]; const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/records/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return { status: r.status, body: await r.json() }; };
    const L = { name: 'Áo sơ mi', size: 'L' }; db.uniformStockIns = [{ id: 1, ...L, qty: 5 }]; db.uniformRegPeriods = [{ id: 10, name: 'K1', regStatus: 'CLOSED', catalogItems: [L] }]; db.uniformRegistrations = [{ id: 1, periodId: 10, periodName: 'K1', dept: 'ST A', status: 'SUBMITTED', items: [{ ...L, qty: 4 }], adjustedItems: [{ ...L, qty: 4 }] }];
    assert.strictEqual((await post('A', 'uniformRegPeriods/10/reopen')).status, 403); assert.strictEqual((await post('HC', 'uniformRegPeriods/10/reopen')).body.item.regStatus, 'OPEN'); assert.strictEqual((await post('HC', 'uniformRegPeriods/10/reopen')).status, 409);
    assert.strictEqual((await post('HC', 'uniformRegPeriods/10/update', { name: 'K1 mới', catalogItems: [L] })).body.registrations[0].periodName, 'K1 mới');
    assert.strictEqual((await post('HC', 'uniformRegPeriods/10/confirm-allocation', { depts: ['ST A'], seen: { 'ST A': { 'Áo sơ mi|||L': 9 } } })).status, 409); assert.strictEqual(db.uniformRegistrations[0].status, 'SUBMITTED');
    assert.strictEqual((await post('HC', 'uniformRegPeriods/10/confirm-allocation', { depts: ['ST A'], seen: { 'ST A': { 'Áo sơ mi|||L': 4 } }, adjustments: { 'ST A': [{ ...L, qty: 1 }] } })).body.registrations[0].adjustedItems[0].qty, 1);
    assert.strictEqual((await post('A', 'uniformRegPeriods/10/allocate-more', { items: [{ dept: 'ST A', ...L, qty: 2 }] })).status, 403); const more = await post('HC', 'uniformRegPeriods/10/allocate-more', { items: [{ dept: 'ST A', ...L, qty: 2 }] }); assert.strictEqual(more.status, 200); assert.strictEqual((await post('HC', 'uniformRegPeriods/10/allocate-more', { items: [{ dept: 'ST A', ...L, qty: 2 }] })).status, 409);
    const id = more.body.registrations[0].id; assert.strictEqual((await receive('A', id)).status, 200); assert.strictEqual(stockOf('ST A'), 2); assert.strictEqual((await receive('A', 1)).status, 200); assert.strictEqual(stockOf('ST A'), 3); for (const x of [id, 1]) assert.strictEqual((await receive('A', x)).status, 409); assert.strictEqual(stockOf('ST A'), 3);
  });
  await test('Hai lượt phân bổ tiếp cùng lúc chỉ một lượt được; siêu thị sửa đăng ký đúng lúc phân bổ thì dừng; bỏ mặt hàng đúng lúc có người đăng ký thì đưa lại (v33.66)', async () => {
    const post = async (path, body) => { cur = USERS.HC; const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/records/uniformRegPeriods/10/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const L = { name: 'Áo sơ mi', size: 'L' }, M = { name: 'Áo sơ mi', size: 'M' }, seed = (o) => { db.uniformStockIns = [{ id: 1, ...L, qty: 9 }]; db.uniformRegPeriods = [{ id: 10, name: 'K1', regStatus: 'OPEN', catalogItems: [L, M] }]; db.uniformRegistrations = [{ id: 1, periodId: 10, periodName: 'K1', dept: 'ST A', status: 'ALLOCATED', items: [{ ...L, qty: 4 }], adjustedItems: [{ ...L, qty: 1 }], ...o }]; };
    seed(); const two = await Promise.all([1, 2].map(() => post('allocate-more', { items: [{ dept: 'ST A', ...L, qty: 3 }] }))); assert.deepStrictEqual(two.map(x => x.status).sort(), [200, 409]); assert.strictEqual(db.uniformRegistrations.length, 2);
    seed({ status: 'SUBMITTED', adjustedItems: [{ ...L, qty: 4 }] }); fail.beforeLock = (c) => { if (c === 'uniformRegistrations') { fail.beforeLock = null; db.uniformRegistrations[0].items = [{ ...L, qty: 2 }]; } };
    const stop = await post('confirm-allocation', { depts: ['ST A'] }); assert.ok(stop.status === 409 && /vừa sửa/.test(stop.body.error)); assert.strictEqual(db.uniformRegistrations[0].status, 'SUBMITTED');
    seed(); fail.beforeLock = (c) => { if (c === 'uniformRegPeriods') { fail.beforeLock = null; db.uniformRegistrations[0].items.push({ ...M, qty: 1 }); } }; assert.strictEqual((await post('update', { name: 'K1', catalogItems: [L] })).body.item.catalogItems.length, 2);
  });
  await test('Chốt không phân bổ thêm: chỉ Hành Chính, ghi vào kỳ, sau đó không cấp thêm được; chạy cùng lúc với phân bổ tiếp không lệch (v33.70)', async () => {
    const post = async (u, path, body, id = 10) => { cur = USERS[u]; const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/records/uniformRegPeriods/${id}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
    const L = { name: 'Áo sơ mi', size: 'L' }, seed = () => { db.uniformStockIns = [{ id: 1, ...L, qty: 9 }]; db.uniformRegPeriods = [{ id: 10, name: 'K1', regStatus: 'CLOSED', catalogItems: [L] }]; db.uniformRegistrations = [{ id: 1, periodId: 10, periodName: 'K1', dept: 'ST A', status: 'ALLOCATED', items: [{ ...L, qty: 4 }], adjustedItems: [{ ...L, qty: 1 }] }]; }, more = { items: [{ dept: 'ST A', ...L, qty: 3 }] };
    seed(); assert.strictEqual((await post('A', 'no-more', { depts: ['ST A'] })).status, 403); assert.strictEqual((await post('HC', 'no-more', { depts: ['ST B'] })).status, 409); assert.strictEqual((await post('HC', 'no-more', { depts: ['ST A'] }, 99)).status, 404); assert.ok(!db.uniformRegPeriods[0].noMore);
    assert.strictEqual((await post('HC', 'no-more', { depts: ['ST A'], note: 'Hết' })).body.item.noMore.lines[0].qty, 3); assert.strictEqual((await post('HC', 'allocate-more', more)).status, 409); assert.strictEqual((await post('HC', 'no-more', { depts: ['ST A'], resume: true })).body.item.noMore, null); assert.strictEqual((await post('HC', 'allocate-more', more)).status, 200);
    seed(); const both = await Promise.all([post('HC', 'no-more', { depts: ['ST A'] }), post('HC', 'allocate-more', more)]); assert.deepStrictEqual(both.map(x => x.status).sort(), [200, 409]);
  });
  await test('Lỗi sinh SKU không chặn việc nhận hàng', async () => {
    fail.sku = true;
    assert.strictEqual((await receive('A', 1)).status, 200);
    assert.strictEqual(stockOf('ST A'), 3);
  });
  await test('Lỗi CSDL khi ghi kho -> bấm lại thì hàng vào kho đúng 1 lần; siêu thị khác không lợi dụng được', async () => {
    fail.insert = true;
    assert.strictEqual((await receive('A', 1)).status, 500);
    assert.strictEqual(stockOf('ST A'), 0);
    assert.strictEqual((await receive('B', 1)).status, 403);
    assert.strictEqual((await receive('A', 1)).status, 200);
    assert.strictEqual((await receive('A', 1)).status, 409);
    assert.strictEqual(db.uniformRegistrations[0].status, 'RECEIVED');
    assert.strictEqual(stockOf('ST A'), 3);
  });

  console.error = errorLog;
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
