// v32.91: ghi 1 dòng giá bán buôn không được đọc lại cả bảng DsmartWholesalePriceEntries (thật: 34.000 dòng, 147MB).
// Chạy THẬT lib/recordStore.js + lib/dsmartPriceApplyRowProcessor.js, giả lập db.js để ghi lại mọi câu SQL.
'use strict';
const assert = require('assert');
const path = require('path');
const realSql = require('mssql');
const queries = [];
let failInsert = false, sqlWrites = 0;
class FakeRequest {
  input() { return this; }
  async execute() { return { returnValue: 0 }; }
  async query(q) {
    queries.push(q.replace(/\s+/g, ' ').trim());
    if (failInsert && /^INSERT/.test(q.trim())) throw Object.assign(new Error('Timeout: Request failed to complete in 15000ms'), { code: 'ETIMEOUT' });
    return { recordset: [], recordsets: [[], []], rowsAffected: [1] };
  }
}
class FakeTransaction { async begin() {} async commit() {} async rollback() {} }
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
stub('db', { sql: { ...realSql, Request: FakeRequest, Transaction: FakeTransaction }, getPool: async () => ({ request: () => new FakeRequest() }) });
class DsmartConfigError extends Error {}
stub('lib/dsmartSqlClient', { DsmartConfigError, insertWholesalePrice: async ({ custId, skuId }) => {
  if (skuId === 'HO') throw new Error('Lỗi ghi CSPRICE');
  sqlWrites++; return { custId, skuId, wasOverwrite: false, storeResults: [] };
} });
const { createForCollection } = require('../lib/recordStore');
const { processDsmartPriceApplyRow } = require('../lib/dsmartPriceApplyRowProcessor');
const fullReads = () => queries.filter(q => /^SELECT Payload FROM \S+ ORDER BY/.test(q)).length;
const inserts = () => queries.filter(q => /^INSERT INTO \S*DsmartWholesalePriceEntries/.test(q)).length;
const row = (extra) => processDsmartPriceApplyRow({ r: { custId: 'C1', skuId: 'S1', price: 100, frDate: '2026-01-01', toDate: '2099-12-31', ...extra }, schedule: true, targetStoreIds: null, today: '2026-12-24', dupCountByKey: new Map(), preValidatedCustIds: null, actorUsername: 'it', sourceFileName: 'a.xlsx', sourceAction: 'UPLOAD' });
let failed = 0;
const test = async (name, fn) => { queries.length = 0; failInsert = false; try { await fn(); console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '\n  ->', e.message); } };
(async () => {
  await test('Ghi giá ngay: 1 lệnh thêm, không đọc cả bảng', async () => {
    const r = await row(); assert.ok(r.success && r.entryId, JSON.stringify(r)); assert.deepStrictEqual([fullReads(), inserts()], [0, 1]);
  });
  await test('Đặt lịch: 1 lệnh thêm, không đọc cả bảng', async () => {
    const r = await row({ frDate: '2027-01-01' }); assert.ok(r.success && r.scheduled); assert.deepStrictEqual([fullReads(), inserts()], [0, 1]);
  });
  await test('Mọi nơi khác không truyền skipExisting: vẫn nhận danh sách hiện có như cũ', async () => {
    let got; await createForCollection('dsmartWholesalePriceEntries', (list) => { got = list; return { id: 1, custId: 'C', skuId: 'S', status: 'ACTIVE' }; });
    assert.ok(Array.isArray(got)); assert.strictEqual(fullReads(), 1);
  });
  await test('Giá đã vào DSmart mà lưu theo dõi lỗi: nói rõ giá ĐÃ ghi', async () => {
    failInsert = true; const before = sqlWrites; const r = await row();
    assert.strictEqual(sqlWrites, before + 1); assert.ok(!r.success && !r.isConfigError && /^Giá ĐÃ ghi vào DSmart/.test(r.error) && /15000ms/.test(r.error), r.error);
  });
  await test('Lỗi ngay ở bước ghi DSmart: giữ nguyên câu lỗi', async () => {
    const r = await row({ skuId: 'HO' }); assert.strictEqual(r.error, 'Lỗi ghi CSPRICE'); assert.strictEqual(inserts(), 0);
  });
  console.log(`==== ${5 - failed}/5 ====`); process.exit(failed ? 1 : 0);
})();
