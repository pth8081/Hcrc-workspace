// tests/test-dsmart-price-slow-db.js — v33.41: giá đã vào DSmart mà CSDL ứng dụng đang chậm thì tự thử lại, không báo
// lỗi oan, không ghi hai dòng; bảng theo dõi lớn được đọc từng lô, không đọc cả khối.
'use strict';
const assert = require('assert');
const path = require('path');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports }; return exports; };
let pass = 0, fail = 0;
const test = async (name, fn) => { try { await fn(); pass++; console.log('PASS:', name); } catch (e) { fail++; console.log('FAIL:', name, '--', e.message); } };
const slow = () => Object.assign(new Error('Timeout: Request failed to complete in 15000ms'), { code: 'ETIMEOUT' });

// ---- CSDL giả ghi lại câu lệnh, dùng recordStore THẬT ----
let rows = [], sent = [], failNext = [];
const sqlFake = new Proxy({}, { get: (t, k) => (k === 'MAX' ? 'MAX' : k === 'Transaction' ? class { async begin() {} async commit() {} async rollback() {} } : k === 'Request' ? class { constructor() { return request(); } } : (...a) => ({ k, a }))});
function request() {
  const p = {};
  const r = {
    input(n, t, v) { p[n] = v === undefined ? t : v; return r; },
    async execute() { return { returnValue: 0 }; },
    async query(q) {
      sent.push(q);
      const f = failNext.find(x => x.re.test(q) && x.times > 0);
      if (f && !f.after) { f.times--; throw f.err ? f.err() : slow(); }
      let out = { recordset: [] };
      if (/^INSERT/.test(q)) rows.push({ Id: p.id, CustId: p.c_CustId, SkuId: p.c_SkuId, Status: p.c_Status, Payload: p.payload });
      else if (/^UPDATE/.test(q)) Object.assign(rows.find(x => x.Id === p.id), { Status: p.c_Status, Payload: p.payload });
      else {
        let list = rows.filter(x => (p.id === undefined || x.Id === p.id) && (p.w_Id === undefined || x.Id === p.w_Id) && (!p.w_CustId || x.CustId === p.w_CustId) && (!p.w_SkuId || x.SkuId === p.w_SkuId) && (!p.w_Status || x.Status === p.w_Status) && (p.afterId === undefined || x.Id > p.afterId));
        if (p.limit) list = list.sort((a, b) => a.Id - b.Id).slice(0, p.limit);
        out = { recordset: list };
      }
      if (f && f.after) { f.times--; throw slow(); } // đã ghi xong nhưng trả lời quá giờ
      return out;
    }
  };
  return r;
}
const realResolve = require.resolve(path.join(__dirname, '..', 'db.js'));
require.cache[realResolve] = { id: realResolve, filename: realResolve, loaded: true, exports: { sql: sqlFake, getPool: async () => ({ request }) } };
let overwrite = true, dsmartWrites = 0;
class DsmartConfigError extends Error {}
stub('lib/dsmartSqlClient', { DsmartConfigError, deleteWholesalePrice: async () => ({ storeResults: [] }), insertWholesalePrice: async (r) => { dsmartWrites++; return { wasOverwrite: overwrite, storeResults: [{ storeId: 1, ok: true }], custId: r.custId, skuId: r.skuId }; } });
let cfg = { autoDeleteEnabled: true, autoDeleteHour: 5, autoDeleteMinute: 0 };
stub('lib/dsmartPriceConfigStore', { getRawConfig: async () => cfg });
stub('lib/systemLogStore', { insertSystemLog: async () => {} });
stub('lib/dsmartPriceNotify', { notifyDsmartPriceDeleteBatch: async () => {} });
stub('lib/dsmartStoreFanOutRetryStore', { enqueueFailedStores: async () => {} });

const store = require('../lib/dsmartPriceEntryStore');
store.RETRY_DELAYS_MS.splice(0, 3, 1, 1, 1);
const { processDsmartPriceApplyRow } = require('../lib/dsmartPriceApplyRowProcessor');
const { runDsmartAutoDeleteIfNeeded } = require('../jobs/dsmartAutoDeleteExpiredPrices');
console.error = () => {};
const add = (id, o) => rows.push({ Id: id, CustId: 'K', SkuId: 'S', Status: 'ACTIVE', ...o, Payload: JSON.stringify({ id, custId: 'K', skuId: 'S', status: 'ACTIVE', price: 1, frDate: '2026-01-01', toDate: '2099-01-01', history: [{ action: 'INSERT' }], ...o.p }) });
const up = () => processDsmartPriceApplyRow({ r: { custId: 'K', skuId: 'S', price: 9, frDate: '2026-12-29', toDate: '2026-12-31' }, today: '2026-12-29', dupCountByKey: new Map(), actorUsername: 'it', sourceAction: 'UPLOAD' });
const reset = (f) => { rows = []; sent = []; failNext = f || []; dsmartWrites = 0; };
const active = () => rows.filter(r => r.Status === 'ACTIVE').map(r => JSON.parse(r.Payload).price);

(async () => {
  await test('Đánh dấu giá cũ quá giờ 2 lần -> tự thử lại, thành công, DSmart chỉ ghi 1 lần', async () => {
    reset([{ re: /^SELECT Payload/, times: 2 }]); add(1, {});
    const r = await up();
    assert.ok(r.success, r.error); assert.strictEqual(dsmartWrites, 1); assert.deepStrictEqual(active(), [9]);
  });
  await test('Lưu dòng mới đã ghi xong nhưng trả lời quá giờ -> không ghi thành hai dòng', async () => {
    reset([{ re: /^INSERT/, times: 1, after: true }]);
    const r = await up();
    assert.ok(r.success, r.error); assert.strictEqual(rows.length, 1); assert.strictEqual(r.entryId, rows[0].Id);
  });
  await test('Dòng cũ còn sót (đã xoá ở DSmart, chưa ghi được ở đây): up giá mới vẫn đóng dòng cũ, không để hai dòng hiệu lực', async () => {
    reset(); add(1, { p: { toDate: '2026-12-01' } }); overwrite = false;
    const r = await up(); overwrite = true;
    assert.ok(r.success, r.error); assert.deepStrictEqual(active(), [9]);
  });
  await test('CSDL chậm mãi -> báo rõ giá đã vào DSmart, thử đủ 4 lần', async () => {
    reset([{ re: /^INSERT/, times: 99 }]);
    const r = await up();
    assert.strictEqual(r.success, false); assert.match(r.error, /^Giá ĐÃ ghi vào DSmart/); assert.strictEqual(sent.filter(q => /^INSERT/.test(q)).length, 4);
  });
  await test('Lỗi không phải do CSDL bận -> không thử lại', async () => {
    reset([{ re: /^INSERT/, times: 99, err: () => new Error('Invalid column') }]);
    assert.strictEqual((await up()).success, false); assert.strictEqual(sent.filter(q => /^INSERT/.test(q)).length, 1);
  });
  await test('Up một dòng không đọc cả bảng và không bắt SQL sắp xếp', async () => {
    reset(); add(1, {}); await up();
    const reads = sent.filter(q => /^SELECT Payload/.test(q));
    assert.ok(reads.length && reads.every(q => /WHERE/.test(q) && !/ORDER BY CreatedAt/.test(q)), reads.join('\n'));
  });
  await test('Quét bảng lớn: đủ dòng, không trùng, mỗi lô tối đa 1000', async () => {
    reset(); for (let i = 1; i <= 2500; i++) add(i, i % 5 ? {} : { Status: 'DELETED' });
    const all = [], act = [];
    await store.scanEntries({}, e => all.push(e.id)); const n = sent.length; await store.scanEntries({ Status: 'ACTIVE' }, e => act.push(e.id));
    assert.strictEqual(new Set(all).size, 2500); assert.strictEqual(all.length, 2500); assert.strictEqual(n, 3); assert.strictEqual(act.length, 2000);
    assert.ok(sent.every(q => /TOP \(@limit\)/.test(q)));
  });
  await test('Tự xoá giá hết hạn: 10 phút gọi một lần nhưng chỉ đọc bảng khi cần', async () => {
    reset(); add(1, { p: { toDate: '2026-12-29' } });
    const at = (h, m, d = 29) => new Date(2026, 11, d, h, m);
    const read = async (t) => { const n = sent.length; const r = await runDsmartAutoDeleteIfNeeded(t); return [sent.length > n, r.deletedCount || 0]; };
    assert.deepStrictEqual((await read(at(4, 0)))[0], true);
    assert.deepStrictEqual(await read(at(4, 10)), [false, 0], 'chưa có gì mới thì không đọc');
    assert.strictEqual((await read(at(5, 1)))[0], true, 'vừa qua giờ xoá thì đọc ngay');
    assert.strictEqual((await read(at(5, 11)))[0], false);
    assert.strictEqual((await read(at(6, 5)))[0], true, 'quá 60 phút thì đọc lại');
    assert.strictEqual((await read(at(0, 5, 30)))[0], true, 'sang ngày mới thì đọc ngay');
    failNext = [{ re: /TOP/, times: 1 }];
    await runDsmartAutoDeleteIfNeeded(at(5, 1, 30));
    assert.strictEqual((await read(at(5, 11, 30)))[0], true, 'lượt trước không đọc được thì lượt sau thử lại');
  });
  console.log(`\n==== ${pass}/${pass + fail} scenario(s) passed ====`);
  process.exit(fail ? 1 : 0);
})();
