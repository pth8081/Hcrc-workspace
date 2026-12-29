// v32.71: ghi dấu "đã đồng bộ" gặp CSDL chậm (ETIMEOUT) thì thử lại, lỗi khác thì không.
'use strict';
const assert = require('assert');
const stub = (rel, exports) => { const f = require.resolve(rel); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
let onFail = null; let entry, failures, errCode, calls, queue;
stub('../lib/dsmartSqlClient', { retryStoreFanOut: async () => ({ storeCode: '004', storeName: 'ST 4' }) });
stub('../lib/recordStore', {
  queryDedicatedRecords: async () => ({ items: [entry] }),
  createForCollection: async () => {},
  withLockedRecordForCollection: async (c, id, fn) => { calls++; if (failures-- > 0) { if (onFail) onFail(); onFail = null; } if (failures >= 0) throw Object.assign(new Error('Timeout: Request failed to complete in 15000ms'), { code: errCode }); entry = fn(entry); return entry; }
});
stub('../lib/dsmartStoreFanOutRetryStore', { listAll: async () => queue, removeById: async () => { queue = []; }, markTried: async () => {} });
stub('../lib/dsmartPriceNotify', { notifyDsmartPriceRetryBatch: async () => {} });
stub('../lib/systemLogStore', { insertSystemLog: async () => {} });
const { runDsmartRetryStoreFanOutQueue, MARK_RETRY_DELAYS_MS } = require('../jobs/dsmartRetryStoreFanOutQueue');
MARK_RETRY_DELAYS_MS.splice(0, 3, 1, 1, 1);
async function scenario(nFail, code) {
  entry = { id: 1, status: 'ACTIVE', custId: 'C', skuId: 'S', price: 1, history: [{ storeResults: [{ storeId: 9, ok: false }] }] };
  queue = [{ id: 5, storeId: 9, action: 'APPLY', custId: 'C', skuId: 'S', entryId: 1 }];
  failures = nFail; errCode = code; calls = 0;
  const r = await runDsmartRetryStoreFanOutQueue();
  assert.strictEqual(r.succeededCount, 1);
  return { ok: entry.history[0].storeResults[0].ok, calls };
}
(async () => {
  assert.deepStrictEqual(await scenario(0), { ok: true, calls: 1 });
  assert.deepStrictEqual(await scenario(2, 'ETIMEOUT'), { ok: true, calls: 3 });
  assert.deepStrictEqual(await scenario(99, 'ETIMEOUT'), { ok: false, calls: 4 });
  assert.deepStrictEqual(await scenario(99, 'KHAC'), { ok: false, calls: 1 });
  // Người dùng sửa giá trong lúc chờ: dấu phải vào đúng lần cũ, không vào lần sửa mới.
  onFail = () => { entry = { ...entry, history: [...entry.history, { action: 'UPDATE', storeResults: [{ storeId: 9, ok: false }] }] }; };
  await scenario(1, 'ETIMEOUT');
  assert.deepStrictEqual(entry.history.map(h => h.storeResults[0].ok), [true, false]);
  console.log('PASS 5/5 ghi dấu đồng bộ khi CSDL chậm');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
