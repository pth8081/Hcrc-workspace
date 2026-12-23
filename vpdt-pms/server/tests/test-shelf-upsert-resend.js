// tests/test-shelf-upsert-resend.js — v32.86: upsertShelfRecordRow() THẬT (lib/shelfRecordsStore.js) với kho dữ liệu giả.
'use strict';
const assert = require('assert');
let rows = [], inserts = 0;
const stub = (rel, over) => { const f = require.resolve(rel); const real = require(f); require.cache[f].exports = { ...real, ...over }; };
stub('../lib/recordStore', {
  withAppLock: async (_k, fn) => fn(),
  queryDedicatedRecords: async () => ({ items: rows.map(r => ({ ...r })) }),
  insertRecord: async (_c, rec) => { inserts++; rows.push(rec); return rec; },
  withLockedRecordForCollection: async (_c, id, fn) => { const i = rows.findIndex(r => r.id === id); rows[i] = await fn({ ...rows[i] }); return rows[i]; }
});
const { upsertShelfRecordRow } = require('../lib/shelfRecordsStore');
const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
const { computeShelfSalesAllocationByRecordId } = require('../lib/shelfSalesAllocation');
const U = { username: 'a', name: 'A' };
const put = (quantity, id, sold, offline) => upsertShelfRecordRow({ shelfLocationId: 1, productName: 'x', maHang: 'M', maVach: '', quantity, expiryDate: '', note: '' }, 'X', U, id, sold === null ? null : { M: sold }, offline);
const left = (sold) => { const a = computeShelfSalesAllocationByRecordId(rows, { M: sold }); return rows.map(r => a.get(r.id)?.remainingToday ?? r.quantity); };
let passed = 0, failed = 0;
const test = async (name, fn) => { rows = []; inserts = 0; try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.message}`); } };
(async () => {
  await test('Dòng mới ghi mốc số bán; chỉ trừ phần bán sau lúc ghi nhận', async () => {
    await put(20, 'c1', 8); assert.strictEqual(rows[0].qtyNewBase, 8); assert.deepStrictEqual(left(13), [15]);
  });
  await test('Gửi lại đúng lượt cũ sau khi job đã ghi về 0: không chèn dòng thứ hai', async () => {
    await put(5, 'c1', 8);
    rows[0] = applyShelfRecordEdit(rows[0], { quantity: 0 }, { username: 'system', name: 'S', perms: { admin: true } }, [], { M: 13 });
    const r = await put(5, 'c1', 13, { queuedAt: new Date().toISOString(), soldAtCount: 8 });
    assert.strictEqual(inserts, 1); assert.strictEqual(rows.length, 1); assert.strictEqual(r.item.quantity, 0);
  });
  await test('Gửi lại lượt đếm giảm: không cộng phần giảm hai lần; lượt khác thì vẫn ghi', async () => {
    await put(10, 'c1', 0); await put(5, 'c2', 7); const drop = rows[0].qtyDropSum;
    await put(5, 'c2', 7); assert.strictEqual(rows[0].qtyDropSum, drop);
    await put(3, 'c3', 9); assert.strictEqual(rows[0].quantity, 3); assert.strictEqual(inserts, 1);
    await put(2, '', 9); assert.strictEqual(rows[0].quantity, 2, 'lượt trực tuyến không có mã');
  });
  await test('Đếm lại dòng có sẵn lúc mất mạng, không có số bán lúc đếm: tính từ lúc gửi, số vừa đếm giữ nguyên', async () => {
    await put(5, 'c1', 0); await put(5, 'c2', 8, { queuedAt: new Date().toISOString(), soldAtCount: null });
    assert.deepStrictEqual(left(8), [5]);
  });
  await test('Dòng mới lúc mất mạng: có số bán lúc đếm thì dùng, không có thì trừ cả ngày', async () => {
    const now = new Date().toISOString();
    await put(20, 'c1', 18, { queuedAt: now, soldAtCount: 3 }); assert.deepStrictEqual(left(18), [5]);
    rows = []; await put(20, 'c2', 18, { queuedAt: now, soldAtCount: null }); assert.deepStrictEqual(left(18), [2]);
  });
  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`);
  process.exit(failed ? 1 : 0);
})();
