// tests/test-dsmart-price-apply-report.js — "📊 Báo Cáo Cài Đặt Giá" (12/2026, theo yêu cầu người dùng:
// "báo cáo cài đặt giá bán buôn thống kê các lần cài giá, bao nhiêu lần cài, số dòng trong mỗi lần cài,
// ai là người cài, thời gian cài... theo tuần, tháng, quý, 6 tháng, 1 năm hoặc theo khoảng từ ngày đến
// ngày"). Test route THẬT (routes/dsmartWholesalePrice.js) qua http.createServer, mirror khuôn
// tests/test-dsmart-wholesale-price.js (stub lib/recordStore bằng mảng trong bộ nhớ theo từng collection).
//
// Phạm vi: recordDsmartPriceApplyLog() (ghi log có cấu trúc khi 1 lượt "Ghi" hoàn tất) + GET /apply-stats
// (dashboard tổng hợp theo kỳ) + GET /apply-logs (danh sách thô, phục vụ bảng + Xuất Excel).
//
// Chạy: node server/tests/test-dsmart-price-apply-report.js
'use strict';

const assert = require('assert');
const path = require('path');
const http = require('http');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

let CSPRICE = [];
let ENTRIES = [];
let APPLY_LOGS = [];
let FORCE_APPLY_LOG_FAIL = false;
// NEXT_STORE_RESULTS (12/2026, "📊 Báo Cáo Cài Đặt Giá" — thêm tổng hợp lượt-siêu-thị) — gán mảng
// storeResults[] mock trả về cho MỖI dòng insertWholesalePrice() tiếp theo (mô phỏng fan-out xuống
// siêu thị thật, xem lib/dsmartSqlClient.js) — reset về null sau mỗi lần dùng bởi reset() của test.
let NEXT_STORE_RESULTS = null;
function collectionArray(c) {
  if (c === 'dsmartWholesalePriceEntries') return ENTRIES;
  if (c === 'dsmartPriceApplyLogs') return FORCE_APPLY_LOG_FAIL ? null : APPLY_LOGS;
  return null;
}
let nextId = 1;
stubModule('lib/recordStore', {
  getAllForCollection: async (c) => (collectionArray(c) || []).slice(),
  queryDedicatedRecords: async (c, { where = {} } = {}) => ({ items: (collectionArray(c) || []).filter(e => Object.entries(where).every(([k, v]) => e[k.charAt(0).toLowerCase() + k.slice(1)] === v)) }),
  createForCollection: async (c, builderFn) => {
    const arr = collectionArray(c);
    if (!arr) throw new Error(`Mock createForCollection(): collection "${c}" chưa được khai báo`);
    const rec = await builderFn(arr);
    if (rec.id == null) rec.id = nextId++;
    arr.unshift(rec);
    return rec;
  },
  withLockedRecordForCollection: async (c, id, mutatorFn) => {
    const arr = collectionArray(c);
    const idx = arr.findIndex(x => x.id === Number(id));
    if (idx === -1) throw new Error('Không tìm thấy hồ sơ');
    arr[idx] = await mutatorFn(arr[idx]);
    return arr[idx];
  },
  withAppLock: async (lockKeyOrKeys, fn) => fn()
});

stubModule('lib/httpErrors', { HttpError: class FakeHttpError extends Error { constructor(status, message) { super(message); this.status = status; } } });
stubModule('lib/uploadRateLimiter', (req, res, next) => next());

stubModule('lib/dsmartPriceConfigStore', {
  getRawConfig: async () => ({ host: 'h', port: 1433, database: 'd', user: 'u', passwordEnc: 'enc', autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0, autoApplyHour: 0, autoApplyMinute: 0 }),
  getSanitizedConfig: async () => ({}),
  saveConfig: async () => ({}),
  getAutoDeleteConfig: async () => ({ autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0 }),
  saveAutoDeleteConfig: async () => ({}),
  getAutoApplyConfig: async () => ({ autoApplyHour: 0, autoApplyMinute: 0 }),
  saveAutoApplyConfig: async () => ({}),
  getExternalApiConfig: async () => ({ externalApiBaseUrl: '', externalApiKey: null }),
  savePriceOperationMode: async () => 'DIRECT_DB',
  saveExternalApiConfig: async () => ({}),
  decryptSecret: (v) => v
});
stubModule('lib/dsmartPriceExternalApiClient', { testExternalApiConnection: async () => ({ ms: 1 }) });
stubModule('lib/dsmartStorePriceConnectionsStore', {
  listSanitized: async () => [], listRaw: async () => [], getRawById: async () => null,
  createStore: async () => { throw new Error('not used'); }, updateStore: async () => { throw new Error('not used'); },
  deleteStore: async () => { throw new Error('not used'); }
});
stubModule('lib/dsmartWholesalePriceFileParser', { parseWholesalePriceFile: async () => ({ rows: [] }), buildWholesalePriceTemplateWorkbook: () => ({}) });
stubModule('lib/dsmartStoreConnectionFileParser', { parseStoreConnectionFile: async () => ({}), buildStoreConnectionTemplateWorkbook: () => ({}), buildStoreConnectionExportWorkbook: () => ({}) });

stubModule('lib/dsmartSqlClient', {
  preValidateCustIdsForExternalApi: async () => null,
  insertWholesalePrice: async ({ custId, skuId, price, frDate, toDate }) => {
    const storeResults = NEXT_STORE_RESULTS;
    const existing = CSPRICE.find(r => r.CUST_ID === custId && r.SKU_ID === skuId);
    if (existing) { Object.assign(existing, { WSPRICE: price, FR_DATE: frDate, TO_DATE: toDate }); return { custId, skuId, wasOverwrite: true, storeResults }; }
    CSPRICE.push({ CUST_ID: custId, SKU_ID: skuId, WSPRICE: price, FR_DATE: frDate, TO_DATE: toDate });
    return { custId, skuId, wasOverwrite: false, storeResults };
  },
  updateWholesalePrice: async () => { throw new Error('not used'); },
  deleteWholesalePrice: async () => { throw new Error('not used'); },
  testDsmartConnection: async () => ({}), testSkuDefAccess: async () => ({}), testDealerAccess: async () => ({}),
  checkDealerAndSkuDef: async () => ({}), inspectCspriceColumns: async () => ({}), testStoreConnection: async () => ({}),
  closeStorePool: async () => {}, DsmartConfigError: class DsmartConfigError extends Error {}
});
stubModule('lib/dsmartPriceNotify', { notifyDsmartPriceApplyBatch: async () => {}, notifyDsmartPriceDeleteBatch: async () => {} });
stubModule('lib/dsmartStoreFanOutRetryStore', { enqueueFailedStores: async () => {} });
let SYSTEM_LOGS = [];
stubModule('lib/systemLogStore', { insertSystemLog: async (entry) => { SYSTEM_LOGS.push(entry); return entry; } });

const USER_ADMIN = { username: 'admin1', name: 'Admin Một', perms: { admin: true }, active: true, moduleAccess: { itSupport: true } };
const USER_PRICE = { username: 'price1', name: 'Nhân Viên Giá 1', perms: { itSupportPriceWriteDsmart: true }, active: true, moduleAccess: { itSupport: true } };
const USER_PRICE2 = { username: 'price2', name: 'Nhân Viên Giá 2', perms: { itSupportPriceWriteDsmart: true }, active: true, moduleAccess: { itSupport: true } };
const USER_NONE = { username: 'none1', name: 'Không Quyền', perms: {}, active: true, moduleAccess: { itSupport: true } };
const USERS = [USER_ADMIN, USER_PRICE, USER_PRICE2, USER_NONE];

stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const username = req.headers['x-test-user'];
    const fresh = USERS.find((u) => u.username === username);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});
stubModule('lib/recordViewScope', { hasModuleAccessServer: (user, key) => !!user?.moduleAccess?.[key] });

const express = require('express');
const dsmartRoutes = require('../routes/dsmartWholesalePrice');

async function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/dsmart-price', dsmartRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
async function api(server, method, pathStr, body, asUser) {
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}${pathStr}`, {
    method, headers: { 'Content-Type': 'application/json', 'x-test-user': asUser.username },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}
function reset() { CSPRICE = []; ENTRIES = []; APPLY_LOGS = []; SYSTEM_LOGS = []; NEXT_STORE_RESULTS = null; }

function applyPayload(overrides) {
  return Object.assign({
    rows: [{ custId: '240000000001', skuId: '2001326541', price: 1000, frDate: '2026-01-01', toDate: '2026-12-31' }],
    sourceFileName: 'test.xlsx', sourceAction: 'UPLOAD'
  }, overrides || {});
}

async function main() {
  const server = await startApp();
  try {
    // ===== recordDsmartPriceApplyLog() — ghi log khi /apply thành công =====
    await test('POST /apply thành công -> ghi ĐÚNG 1 dòng vào dsmartPriceApplyLogs (actor/thời gian/số dòng)', async () => {
      reset();
      const res = await api(server, 'POST', '/api/dsmart-price/apply', applyPayload(), USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(APPLY_LOGS.length, 1, JSON.stringify(APPLY_LOGS));
      const log = APPLY_LOGS[0];
      assert.strictEqual(log.actor, 'price1');
      assert.strictEqual(log.actorName, 'Nhân Viên Giá 1');
      assert.strictEqual(log.totalRows, 1);
      assert.strictEqual(log.successCount, 1);
      assert.strictEqual(log.failCount, 0);
      assert.ok(typeof log.at === 'string' && !isNaN(new Date(log.at).getTime()), 'at phải là chuỗi ISO hợp lệ');
      assert.strictEqual(log.interrupted, false);
    });

    await test('POST /apply chia 2 batch CÙNG applyBatchId -> chỉ ghi ĐÚNG 1 dòng log gộp (không phải 2)', async () => {
      reset();
      const batchId = 'batch-report-1';
      const r1 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'C1', skuId: 'S1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: false }, USER_PRICE);
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      assert.strictEqual(APPLY_LOGS.length, 0, 'batch chưa final -> chưa ghi log');
      const r2 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'C2', skuId: 'S2', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: true }, USER_PRICE);
      assert.strictEqual(r2.status, 200, JSON.stringify(r2.body));
      assert.strictEqual(APPLY_LOGS.length, 1, JSON.stringify(APPLY_LOGS));
      assert.strictEqual(APPLY_LOGS[0].totalRows, 2, 'gộp đúng 2 dòng (1 batch/dòng) của cả chuỗi');
      assert.strictEqual(APPLY_LOGS[0].successCount, 2);
    });

    await test('Lỗi ghi report log KHÔNG được làm hỏng response /apply chính (fire-and-forget, best-effort)', async () => {
      reset();
      // Ép createForCollection('dsmartPriceApplyLogs', ...) ném lỗi (collection "biến mất" tạm thời) ->
      // recordDsmartPriceApplyLog() phải tự bắt (try/catch nội bộ), route /apply vẫn trả 200 bình thường,
      // KHÔNG lọt thành unhandledRejection/lỗi 500 — đúng tinh thần "fire-and-forget, best-effort".
      FORCE_APPLY_LOG_FAIL = true;
      let caughtUnhandled = null;
      const onUnhandled = (err) => { caughtUnhandled = err; };
      process.on('unhandledRejection', onUnhandled);
      try {
        const res = await api(server, 'POST', '/api/dsmart-price/apply', applyPayload({ rows: [{ custId: 'FAILLOG1', skuId: 'SKFL1', price: 50, frDate: '2026-01-01', toDate: '2026-12-31' }] }), USER_PRICE);
        assert.strictEqual(res.status, 200, JSON.stringify(res.body));
        assert.strictEqual(res.body.successCount, 1, 'dòng giá vẫn ghi thành công dù log báo cáo lỗi');
        await new Promise((r) => setTimeout(r, 20)); // nhường 1 nhịp cho fire-and-forget kịp reject/catch
        assert.strictEqual(caughtUnhandled, null, 'KHÔNG được để lọt unhandledRejection');
      } finally {
        FORCE_APPLY_LOG_FAIL = false;
        process.removeListener('unhandledRejection', onUnhandled);
      }
    });

    // ===== failedRows (12/2026, "📥 Xuất File Lỗi" — theo yêu cầu người dùng: "lỗi dòng nào, lỗi mã hàng
    // nào... đẩy ra 1 file để người dùng up lại ĐÚNG mã hàng lỗi thôi") — xem failedRowDetails/
    // recordDsmartPriceApplyLog(), routes/dsmartWholesalePrice.js =====
    await test('POST /apply: dòng lỗi validate -> APPLY_LOGS[0].failedRows có ĐÚNG dòng đó (đủ custId/skuId/price/frDate/toDate/error, đúng khuôn file nhập gốc)', async () => {
      reset();
      const res = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [
        { custId: 'OK1', skuId: 'SK1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: '', skuId: 'SK2', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' } // thiếu custId -> lỗi validate
      ], sourceFileName: 'test.xlsx', sourceAction: 'UPLOAD' }, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(APPLY_LOGS.length, 1);
      const failedRows = APPLY_LOGS[0].failedRows;
      assert.strictEqual(failedRows.length, 1, JSON.stringify(failedRows));
      assert.strictEqual(failedRows[0].custId, '');
      assert.strictEqual(failedRows[0].skuId, 'SK2');
      assert.strictEqual(failedRows[0].price, 200);
      assert.strictEqual(failedRows[0].frDate, '2026-01-01');
      assert.strictEqual(failedRows[0].toDate, '2026-12-31');
      assert.ok(failedRows[0].error.includes('không hợp lệ'), failedRows[0].error);
    });

    await test('POST /apply: không có dòng lỗi nào -> APPLY_LOGS[0].failedRows là mảng RỖNG (không phải undefined)', async () => {
      reset();
      const res = await api(server, 'POST', '/api/dsmart-price/apply', applyPayload(), USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.deepStrictEqual(APPLY_LOGS[0].failedRows, []);
    });

    await test('POST /apply chia 2 batch CÙNG applyBatchId, MỖI batch có 1 dòng lỗi khác nhau -> failedRows GỘP ĐỦ cả 2 batch (không phải chỉ batch cuối)', async () => {
      reset();
      const batchId = 'batch-failedrows-1';
      const r1 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [
        { custId: 'OK1', skuId: 'SK1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: '', skuId: 'SKBAD1', price: 10, frDate: '2026-01-01', toDate: '2026-12-31' }
      ], applyBatchId: batchId, isFinalBatch: false }, USER_PRICE);
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      const r2 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [
        { custId: '', skuId: 'SKBAD2', price: 20, frDate: '2026-01-01', toDate: '2026-12-31' }
      ], applyBatchId: batchId, isFinalBatch: true }, USER_PRICE);
      assert.strictEqual(r2.status, 200, JSON.stringify(r2.body));
      assert.strictEqual(APPLY_LOGS.length, 1);
      const failedRows = APPLY_LOGS[0].failedRows;
      assert.strictEqual(failedRows.length, 2, JSON.stringify(failedRows));
      assert.deepStrictEqual(failedRows.map(r => r.skuId).sort(), ['SKBAD1', 'SKBAD2']);
    });

    await test('POST /apply (applyBatchId, lượt GIỮA CHỪNG lỗi -> client gửi FLUSH rỗng, xem flushApplyBatchAccumulator()): failedRows vẫn GHI ĐỦ cho phần đã chạy TRƯỚC khi dừng, không mất trắng', async () => {
      reset();
      const batchId = 'batch-failedrows-flush-1';
      const r1 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [
        { custId: 'OK1', skuId: 'SK1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: '', skuId: 'SKBADFLUSH', price: 10, frDate: '2026-01-01', toDate: '2026-12-31' }
      ], applyBatchId: batchId, isFinalBatch: false }, USER_PRICE);
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      assert.strictEqual(APPLY_LOGS.length, 0, 'batch chưa final -> chưa ghi log');
      const flushRes = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [], applyBatchId: batchId, isFinalBatch: true }, USER_PRICE);
      assert.strictEqual(flushRes.status, 200, JSON.stringify(flushRes.body));
      assert.strictEqual(APPLY_LOGS.length, 1, JSON.stringify(APPLY_LOGS));
      assert.strictEqual(APPLY_LOGS[0].interrupted, true, 'phải đánh dấu interrupted=true (dừng giữa chừng)');
      const failedRows = APPLY_LOGS[0].failedRows;
      assert.strictEqual(failedRows.length, 1, JSON.stringify(failedRows));
      assert.strictEqual(failedRows[0].skuId, 'SKBADFLUSH');
    });

    // ===== storeTotalCount/storeDoneCount (12/2026, người dùng phát hiện LẦN 2: bản đầu đếm "lượt-siêu
    // thị" = số dòng × số siêu thị (VD 856 dòng × 34 siêu thị = 29104) — SAI hẳn ý người dùng muốn, đã
    // SỬA LẠI đếm đúng theo SỐ SIÊU THỊ RIÊNG BIỆT: "tôi cài cho 35 siêu thị mà done hết sẽ là 35/35, nếu
    // chỉ được 30 thì sẽ là 30/35" — xem tallyStoreSets()/routes/dsmartWholesalePrice.js =====
    await test('POST /apply: 1 dòng, 3 siêu thị (1 lỗi) -> storeTotalCount=3 (3 siêu thị riêng biệt), storeDoneCount=2 (2 siêu thị không lỗi dòng nào)', async () => {
      reset();
      NEXT_STORE_RESULTS = [
        { storeId: 1, storeCode: 'ST01', storeName: 'ST01', ok: true },
        { storeId: 2, storeCode: 'ST02', storeName: 'ST02', ok: false, error: 'Vừa lỗi/chậm bất thường gần đây' },
        { storeId: 3, storeCode: 'ST03', storeName: 'ST03', ok: true }
      ];
      const res = await api(server, 'POST', '/api/dsmart-price/apply', applyPayload(), USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(APPLY_LOGS.length, 1);
      assert.strictEqual(APPLY_LOGS[0].storeTotalCount, 3, 'ĐÚNG 3 siêu thị riêng biệt, KHÔNG phải số dòng×siêu thị');
      assert.strictEqual(APPLY_LOGS[0].storeDoneCount, 2);
    });

    await test('POST /apply: NHIỀU dòng CÙNG fan-out xuống ĐÚNG 1 bộ siêu thị (VD "Tất Cả" 34) -> storeTotalCount vẫn ĐÚNG 34 (không nhân theo số dòng)', async () => {
      reset();
      // Mô phỏng đúng kịch bản thật người dùng nêu: "tôi cài cho 35 siêu thị" — 35 ở đây là SỐ SIÊU THỊ
      // CỐ ĐỊNH, không đổi theo từng dòng (mỗi dòng trong file áp giá đều fan-out xuống CÙNG 1 danh sách
      // siêu thị đã chọn/"Tất Cả"). 3 dòng × CÙNG 35 siêu thị (1 siêu thị ST05 luôn lỗi) vẫn phải ra
      // storeTotalCount=35 (không phải 105), storeDoneCount=34.
      const makeStoreResults = () => Array.from({ length: 35 }, (_, i) => ({
        storeId: i + 1, storeCode: `ST${String(i + 1).padStart(2, '0')}`, storeName: `ST${i + 1}`,
        ok: i !== 4 // storeId=5 (index 4) luôn lỗi ở MỌI dòng
      }));
      let callIdx = 0;
      const originalNext = () => { NEXT_STORE_RESULTS = makeStoreResults(); };
      const batchId = 'batch-report-store-allstores';
      for (let i = 0; i < 3; i++) {
        originalNext();
        const res = await api(server, 'POST', '/api/dsmart-price/apply', {
          rows: [{ custId: `ALLST${i}`, skuId: 'SK1', price: 100 + i, frDate: '2026-01-01', toDate: '2026-12-31' }],
          applyBatchId: batchId, isFinalBatch: i === 2
        }, USER_PRICE);
        assert.strictEqual(res.status, 200, JSON.stringify(res.body));
        callIdx++;
      }
      assert.strictEqual(callIdx, 3);
      assert.strictEqual(APPLY_LOGS.length, 1, JSON.stringify(APPLY_LOGS));
      assert.strictEqual(APPLY_LOGS[0].storeTotalCount, 35, 'KHÔNG được nhân lên theo số dòng (3 dòng × 35 ≠ 105) — phải ĐÚNG 35 siêu thị riêng biệt');
      assert.strictEqual(APPLY_LOGS[0].storeDoneCount, 34, 'ST05 lỗi ở ít nhất 1 dòng -> tính "chưa xong" cho CẢ lượt, 34 siêu thị còn lại xong hết');
    });

    await test('POST /apply chia 2 batch CÙNG applyBatchId, CÙNG 1 siêu thị xuất hiện ở cả 2 batch -> KHÔNG đếm trùng (hợp theo Set, không cộng dồn số lần xuất hiện)', async () => {
      reset();
      const batchId = 'batch-report-store-1';
      // Batch 1: ST01 ok, ST02 lỗi. Batch 2: ST01 (lại xuất hiện, vẫn ok) + ST03 ok. storeTotalCount phải
      // là 3 (ST01/ST02/ST03 riêng biệt), KHÔNG phải 4 (nếu lỡ cộng dồn số lần ST01 xuất hiện).
      NEXT_STORE_RESULTS = [{ storeId: 1, storeCode: 'ST01', storeName: 'ST01', ok: true }, { storeId: 2, storeCode: 'ST02', storeName: 'ST02', ok: false, error: 'lỗi' }];
      const r1 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'SC1', skuId: 'SK1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: false }, USER_PRICE);
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      NEXT_STORE_RESULTS = [{ storeId: 1, storeCode: 'ST01', storeName: 'ST01', ok: true }, { storeId: 3, storeCode: 'ST03', storeName: 'ST03', ok: true }];
      const r2 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'SC2', skuId: 'SK2', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: true }, USER_PRICE);
      assert.strictEqual(r2.status, 200, JSON.stringify(r2.body));
      assert.strictEqual(APPLY_LOGS.length, 1, JSON.stringify(APPLY_LOGS));
      assert.strictEqual(APPLY_LOGS[0].storeTotalCount, 3, 'ST01/ST02/ST03 riêng biệt — ST01 xuất hiện 2 lần vẫn chỉ tính 1');
      assert.strictEqual(APPLY_LOGS[0].storeDoneCount, 2, 'ST01 (ok cả 2 lần) + ST03 (ok) = 2 siêu thị xong, ST02 lỗi = chưa xong');
    });

    await test('POST /apply: siêu thị lỗi ở batch 1 nhưng THÀNH CÔNG ở batch 2 (CÙNG applyBatchId) -> vẫn tính "chưa xong" cho CẢ lượt (có ít nhất 1 lần lỗi)', async () => {
      reset();
      const batchId = 'batch-report-store-recover';
      NEXT_STORE_RESULTS = [{ storeId: 9, storeCode: 'ST09', storeName: 'ST09', ok: false, error: 'lỗi tạm thời' }];
      const r1 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'REC1', skuId: 'SK1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: false }, USER_PRICE);
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));
      NEXT_STORE_RESULTS = [{ storeId: 9, storeCode: 'ST09', storeName: 'ST09', ok: true }];
      const r2 = await api(server, 'POST', '/api/dsmart-price/apply', { rows: [{ custId: 'REC2', skuId: 'SK2', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: batchId, isFinalBatch: true }, USER_PRICE);
      assert.strictEqual(r2.status, 200, JSON.stringify(r2.body));
      assert.strictEqual(APPLY_LOGS[0].storeTotalCount, 1);
      assert.strictEqual(APPLY_LOGS[0].storeDoneCount, 0, 'ST09 có ít nhất 1 lần lỗi trong cả lượt -> "chưa xong đủ" dù lần sau đã thành công');
    });

    await test('POST /apply: dòng LÊN LỊCH (chưa fan-out xuống siêu thị) KHÔNG cộng vào storeTotalCount', async () => {
      reset();
      NEXT_STORE_RESULTS = [{ storeId: 1, storeCode: 'ST01', storeName: 'ST01', ok: true }];
      const futureDate = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
      const res = await api(server, 'POST', '/api/dsmart-price/apply', applyPayload({
        rows: [{ custId: 'SCHED1', skuId: 'SKS1', price: 300, frDate: futureDate, toDate: '2030-12-31' }], schedule: true
      }), USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(APPLY_LOGS[0].scheduledCount, 1);
      assert.strictEqual(APPLY_LOGS[0].storeTotalCount, 0, 'dòng lên lịch không có storeResults, không được tính vào tổng số siêu thị');
    });

    // ===== GET /apply-stats =====
    await test('GET /apply-stats: quyền itSupportPriceWriteDsmart xem được, KHÔNG có quyền -> 403', async () => {
      reset();
      const resNone = await api(server, 'GET', '/api/dsmart-price/apply-stats', undefined, USER_NONE);
      assert.strictEqual(resNone.status, 403, JSON.stringify(resNone.body));
      const resOk = await api(server, 'GET', '/api/dsmart-price/apply-stats', undefined, USER_PRICE);
      assert.strictEqual(resOk.status, 200, JSON.stringify(resOk.body));
    });

    await test('GET /apply-stats: tổng hợp ĐÚNG summary + byDay + byActor từ dữ liệu có sẵn', async () => {
      reset();
      APPLY_LOGS = [
        { id: 1, actor: 'price1', actorName: 'Nhân Viên Giá 1', at: '2026-06-01T02:00:00.000Z', totalRows: 10, successCount: 9, failCount: 1 },
        { id: 2, actor: 'price1', actorName: 'Nhân Viên Giá 1', at: '2026-06-01T08:00:00.000Z', totalRows: 5, successCount: 5, failCount: 0 },
        { id: 3, actor: 'price2', actorName: 'Nhân Viên Giá 2', at: '2026-06-02T02:00:00.000Z', totalRows: 20, successCount: 18, failCount: 2 }
      ];
      const res = await api(server, 'GET', '/api/dsmart-price/apply-stats', undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.summary.totalBatches, 3);
      assert.strictEqual(res.body.summary.totalRows, 35);
      assert.strictEqual(res.body.summary.totalSuccess, 32);
      assert.strictEqual(res.body.summary.totalFail, 3);
      assert.strictEqual(res.body.summary.distinctActors, 2);
      assert.strictEqual(res.body.byDay.length, 2, JSON.stringify(res.body.byDay));
      const day1 = res.body.byDay.find(d => d.date === '2026-06-01');
      assert.ok(day1, 'phải có bucket ngày 2026-06-01');
      assert.strictEqual(day1.batches, 2);
      assert.strictEqual(day1.totalRows, 15);
      const byActorPrice1 = res.body.byActor.find(a => a.actor === 'price1');
      assert.strictEqual(byActorPrice1.batches, 2);
      assert.strictEqual(byActorPrice1.totalRows, 15);
    });

    await test('GET /apply-stats: summary cộng dồn ĐÚNG totalStoreTotal/totalStoreDone (cộng theo TỪNG lượt Ghi riêng lẻ, items cũ thiếu field này mặc định 0, không NaN)', async () => {
      reset();
      APPLY_LOGS = [
        { id: 1, actor: 'price1', actorName: 'A', at: '2026-06-01T00:00:00.000Z', totalRows: 1, successCount: 1, failCount: 0, storeTotalCount: 34, storeDoneCount: 30 },
        { id: 2, actor: 'price1', actorName: 'A', at: '2026-06-02T00:00:00.000Z', totalRows: 2, successCount: 2, failCount: 0, storeTotalCount: 34, storeDoneCount: 34 },
        { id: 3, actor: 'price1', actorName: 'A', at: '2026-06-03T00:00:00.000Z', totalRows: 1, successCount: 1, failCount: 0 } // item CŨ (trước đợt vá) — không có field này
      ];
      const res = await api(server, 'GET', '/api/dsmart-price/apply-stats', undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.summary.totalStoreTotal, 68, '34+34+0 (item cũ coi như 0, không NaN)');
      assert.strictEqual(res.body.summary.totalStoreDone, 64, '30+34+0');
      assert.ok(!Number.isNaN(res.body.summary.totalStoreTotal) && !Number.isNaN(res.body.summary.totalStoreDone));
    });

    await test('GET /apply-logs: items trả đúng storeTotalCount/storeDoneCount nguyên trạng (đếm theo siêu thị, không phải số dòng)', async () => {
      reset();
      NEXT_STORE_RESULTS = [{ storeId: 1, storeCode: 'ST01', storeName: 'ST01', ok: true }, { storeId: 2, storeCode: 'ST02', storeName: 'ST02', ok: false, error: 'lỗi' }];
      await api(server, 'POST', '/api/dsmart-price/apply', applyPayload(), USER_PRICE);
      const res = await api(server, 'GET', '/api/dsmart-price/apply-logs', undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.items[0].storeTotalCount, 2);
      assert.strictEqual(res.body.items[0].storeDoneCount, 1);
    });

    await test('GET /apply-logs: items trả đúng failedRows nguyên trạng (phục vụ "📥 Xuất File Lỗi" phía client, không cần route riêng)', async () => {
      reset();
      await api(server, 'POST', '/api/dsmart-price/apply', { rows: [
        { custId: '', skuId: 'SKBADGET', price: 10, frDate: '2026-01-01', toDate: '2026-12-31' }
      ], sourceFileName: 'test.xlsx', sourceAction: 'UPLOAD' }, USER_PRICE);
      const res = await api(server, 'GET', '/api/dsmart-price/apply-logs', undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.items[0].failedRows.length, 1, JSON.stringify(res.body.items[0]));
      assert.strictEqual(res.body.items[0].failedRows[0].skuId, 'SKBADGET');
    });

    await test('GET /apply-stats: lọc đúng theo from/to (bỏ ngoài khoảng)', async () => {
      reset();
      APPLY_LOGS = [
        { id: 1, actor: 'price1', actorName: 'A', at: '2026-01-01T00:00:00.000Z', totalRows: 1, successCount: 1, failCount: 0 },
        { id: 2, actor: 'price1', actorName: 'A', at: '2026-06-15T00:00:00.000Z', totalRows: 2, successCount: 2, failCount: 0 },
        { id: 3, actor: 'price1', actorName: 'A', at: '2026-12-31T23:59:59.000Z', totalRows: 3, successCount: 3, failCount: 0 }
      ];
      const res = await api(server, 'GET', `/api/dsmart-price/apply-stats?from=${encodeURIComponent('2026-06-01T00:00:00.000Z')}&to=${encodeURIComponent('2026-06-30T23:59:59.999Z')}`, undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.summary.totalBatches, 1);
      assert.strictEqual(res.body.summary.totalRows, 2);
    });

    // ===== GET /apply-logs =====
    await test('GET /apply-logs: trả đúng danh sách thô, mới nhất trước, lọc theo actor', async () => {
      reset();
      APPLY_LOGS = [
        { id: 1, actor: 'price1', actorName: 'A', at: '2026-06-01T00:00:00.000Z', totalRows: 1, successCount: 1, failCount: 0 },
        { id: 2, actor: 'price2', actorName: 'B', at: '2026-06-02T00:00:00.000Z', totalRows: 2, successCount: 2, failCount: 0 }
      ];
      const resAll = await api(server, 'GET', '/api/dsmart-price/apply-logs', undefined, USER_PRICE);
      assert.strictEqual(resAll.status, 200, JSON.stringify(resAll.body));
      assert.strictEqual(resAll.body.items.length, 2);
      assert.strictEqual(resAll.body.items[0].id, 2, 'mới nhất (2026-06-02) phải đứng đầu');
      const resFiltered = await api(server, 'GET', '/api/dsmart-price/apply-logs?actor=price1', undefined, USER_PRICE);
      assert.strictEqual(resFiltered.body.items.length, 1);
      assert.strictEqual(resFiltered.body.items[0].actor, 'price1');
    });

    await test('GET /apply-logs: không giới hạn số dòng trả về (phục vụ Xuất Tất Cả) — trả đủ > 50 dòng', async () => {
      reset();
      APPLY_LOGS = Array.from({ length: 73 }, (_, i) => ({ id: i + 1, actor: 'price1', actorName: 'A', at: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`, totalRows: 1, successCount: 1, failCount: 0 }));
      const res = await api(server, 'GET', '/api/dsmart-price/apply-logs', undefined, USER_PRICE);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body).slice(0, 200));
      assert.strictEqual(res.body.items.length, 73);
    });
  } finally {
    server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exitCode = 1; });
