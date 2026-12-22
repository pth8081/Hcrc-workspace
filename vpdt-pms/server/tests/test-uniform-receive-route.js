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
let db, app, fail, writes, cur;

const USERS = {
  A: { username: 'gdA', name: 'GĐ A', dept: 'ST A', perms: { uniformStoreManage: true } },
  B: { username: 'gdB', name: 'GĐ B', dept: 'ST B', perms: { uniformStoreManage: true } },
  REG: { username: 'regA', name: 'Đăng ký A', dept: 'ST A', perms: { uniformRegister: true } }
};
async function withLocked(c, id, fn) {
  const i = (db[c] || []).findIndex(x => x.id === id);
  if (i < 0) throw new HttpError(404, 'Không tìm thấy hồ sơ');
  const next = await fn(clone(db[c][i]));
  if (fail.revert && next.status === 'ALLOCATED') throw new Error('SQL timeout');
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
  withAppLock: async (k, fn) => fn()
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
  await test('Lỗi sinh SKU không chặn việc nhận hàng', async () => {
    fail.sku = true;
    assert.strictEqual((await receive('A', 1)).status, 200);
    assert.strictEqual(stockOf('ST A'), 3);
  });
  await test('Lỗi CSDL khi ghi kho -> đăng ký trở về ALLOCATED, bấm lại thì hàng vào kho đủ', async () => {
    fail.insert = true;
    assert.strictEqual((await receive('A', 1)).status, 500);
    assert.strictEqual(db.uniformRegistrations[0].status, 'ALLOCATED');
    assert.strictEqual((await receive('A', 1)).status, 200);
    assert.strictEqual(stockOf('ST A'), 3);
  });
  await test('Cả bước trả trạng thái cũng lỗi -> gọi lại vẫn ghi nốt được, đúng 1 lần; siêu thị khác không lợi dụng được', async () => {
    fail.insert = true; fail.revert = true;
    await receive('A', 1);
    assert.strictEqual(db.uniformRegistrations[0].status, 'RECEIVED');
    fail = {};
    assert.strictEqual((await receive('B', 1)).status, 403);
    assert.strictEqual((await receive('A', 1)).status, 200);
    assert.strictEqual((await receive('A', 1)).status, 409);
    assert.strictEqual(stockOf('ST A'), 3);
  });

  console.error = errorLog;
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
