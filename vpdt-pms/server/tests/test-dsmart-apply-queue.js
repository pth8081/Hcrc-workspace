// tests/test-dsmart-apply-queue.js — "💰 Cài Đặt Giá Bán Buôn" > hàng đợi nền "Thêm Giá Mới" (12/2026, LẦN
// 8 — POST /apply-jobs + GET /apply-jobs/:id + runApplyQueueDrainLoop()/resumeApplyQueueOnStartup(), xem
// chú thích đầy đủ tại sql/schema.sql ngay trên CREATE TABLE dbo.DsmartPriceApplyJobs). Cùng khuôn
// stubModule()/http.createServer với tests/test-dsmart-wholesale-price.js (test route THẬT, KHÔNG kết nối
// SQL thật) — KHÔNG lặp lại các kịch bản đã test đủ ở file đó (preview, Sửa, Xoá, Cấu Hình Kết Nối...),
// CHỈ tập trung vào hàng đợi nền + 2 lỗi THẬT phát hiện lúc review độc lập trước khi merge:
//   (1) configErrorJobIds từng đặt BÊN TRONG for(;;) của runApplyQueueDrainLoop() — bị reset mỗi lượt rút,
//       khiến 1 job lỗi kết nối kéo dài bị thử lại TOÀN BỘ dòng còn lại ở MỖI lượt rút (tốn connectionTimeout
//       nhiều lần vô ích + chặn job khác). Test "configErrorJobIds" bên dưới xác nhận job 12 dòng lỗi kết
//       nối CHỈ gọi insertWholesalePrice() đúng 5 lần (1 lượt rút đầu, APPLY_ROW_CONCURRENCY=5), KHÔNG phải
//       12 lần.
//   (2) isSchedulerInstance (lib/clusterInstance.js) — PM2 cluster nhiều tiến trình, nếu
//       runApplyQueueDrainLoop() không gác đúng CHỈ 1 tiến trình thì tổng tải xử lý đồng thời trên TOÀN HỆ
//       THỐNG vượt xa APPLY_ROW_CONCURRENCY đã chứng minh an toàn. Vì isSchedulerInstance được destructure
//       MỘT LẦN lúc routes/dsmartWholesalePrice.js load (không phải biến sống động theo dõi được), test
//       "cluster gating" bên dưới tự spawn 2 TIẾN TRÌNH con riêng (chính file này, với biến môi trường
//       DSMART_QUEUE_GATE_CHILD='true'/'false') để xác nhận ĐÚNG module isSchedulerInstance=false thì
//       runApplyQueueDrainLoop() không rút gì (no-op), còn true thì rút/xử lý hết hàng đợi.
//
// Chạy: node server/tests/test-dsmart-apply-queue.js
'use strict';
const assert = require('assert');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

// ===== Chế độ "con" (child process) cho test cluster gating — xem chú thích đầy đủ ở khối "Cluster-mode
// gating" cuối file. PHẢI kiểm tra biến môi trường này TRƯỚC MỌI stubModule()/require khác — xác định
// isSchedulerInstance theo yêu cầu của tiến trình cha, giống thật PM2 gán NODE_APP_INSTANCE. =====
const GATE_CHILD_MODE = process.env.DSMART_QUEUE_GATE_CHILD; // 'true' | 'false' | undefined (chế độ bình thường)
const isSchedulerInstanceForThisProcess = GATE_CHILD_MODE !== 'false';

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

// ===== Giả lập CSPRICE (DSmart16 Trung Tâm) — cùng khuôn tests/test-dsmart-wholesale-price.js. =====
let CSPRICE = [];
let FANOUT_TARGET_LOG = [];
let forceConfigError = false;
function naturalKeyOf(row) { return { custId: row.CUST_ID, skuId: row.SKU_ID }; }
function findByNaturalKey(k) { return CSPRICE.filter(r => r.CUST_ID === k.custId && r.SKU_ID === k.skuId); }

class FakeHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
class DsmartConfigError extends FakeHttpError { constructor(m) { super(400, m); } }
class DsmartSqlError extends FakeHttpError { constructor(m) { super(502, m); } }

// concurrencyProbe (12/2026, vá "tránh trùng Mã Khách B2B trong 1 lượt đồng thời" — xem chú thích đầy đủ
// tại SAME_CUST_ID_CONCURRENCY_WINDOW, routes/dsmartWholesalePrice.js) — mirror ĐÚNG cơ chế đã dùng ở
// tests/test-dsmart-wholesale-price.js (concurrencyProbe cho APPLY_ROW_CONCURRENCY gốc, mục "6ak"): khi
// đặt, insertWholesalePrice() mock TỰ BÁO vào/ra + CHỦ ĐỘNG CHỜ (chỉ resolve khi test gọi release()) để
// chứng minh THẬT SỰ có bao nhiêu lệnh "đang treo" cùng lúc, kèm ghi lại ĐÚNG custId của từng lệnh đang
// treo — đủ để phát hiện nếu 2 lệnh CÙNG custId lỡ chạy đồng thời (lẽ ra phải bị chặn).
let concurrencyProbe = null;
// FORCE_STORE_RESULTS (12/2026, test riêng cho "📡 Tiến Độ Từng Siêu Thị" SỐNG) — khi đặt, insertWholesalePrice()
// mock trả thêm storeResults[] (mặc định undefined, giữ nguyên hành vi mọi test khác trong file không khai
// báo biến này — chỉ tập trung test tầng route/hàng đợi, không phải fan-out, xem test-dsmart-wholesale-
// price.js/test-dsmart-store-fanout.js cho logic fan-out thật).
let FORCE_STORE_RESULTS = null;

stubModule('lib/dsmartSqlClient', {
  DsmartConfigError, DsmartSqlError,
  preValidateCustIdsForExternalApi: async () => null,
  insertWholesalePrice: async ({ custId, skuId, price, frDate, toDate }, targetStoreIds) => {
    FANOUT_TARGET_LOG.push({ op: 'insert', custId, skuId, targetStoreIds });
    if (concurrencyProbe) {
      await new Promise((resolve) => {
        concurrencyProbe.onStart(custId);
        concurrencyProbe.pending.push(() => { concurrencyProbe.onEnd(custId); resolve(); });
      });
    }
    if (forceConfigError) throw new DsmartConfigError('Chưa cấu hình kết nối (giả lập)');
    const storeResults = FORCE_STORE_RESULTS;
    const existing = CSPRICE.find(r => r.CUST_ID === custId && r.SKU_ID === skuId);
    if (existing) {
      existing.WSPRICE = price; existing.FR_DATE = frDate; existing.TO_DATE = toDate;
      return { custId, skuId, wasOverwrite: true, storeResults };
    }
    CSPRICE.push({ CUST_ID: custId, TYPE: '4', STK_ID: '', SKU_ID: skuId, WS_ID: 30, WSPRICE: price, FR_DATE: frDate, TO_DATE: toDate });
    return { custId, skuId, wasOverwrite: false, storeResults };
  },
  updateWholesalePrice: async ({ dsmartKey, price, frDate, toDate }, targetStoreIds) => {
    const matches = findByNaturalKey(dsmartKey);
    if (matches.length !== 1) throw new DsmartSqlError('Không tìm thấy/không duy nhất dòng CSPRICE khớp khoá tự nhiên');
    Object.assign(matches[0], { WSPRICE: price, FR_DATE: frDate, TO_DATE: toDate });
    return naturalKeyOf(matches[0]);
  },
  deleteWholesalePrice: async ({ dsmartKey }) => {
    const matches = findByNaturalKey(dsmartKey);
    if (!matches.length) return { alreadyGone: true };
    CSPRICE.splice(CSPRICE.indexOf(matches[0]), 1);
    return { alreadyGone: false };
  },
  testDsmartConnection: async () => ({ ms: 7 }),
  testSkuDefAccess: async () => ({ ms: 5, sampleRow: {} }),
  getDsmartPool: async () => ({ __fake: 'ho-pool' }),
  checkDealerAndSkuDef: async (custIds, skuIds) => ({ validCustIds: new Set(custIds), skuDefErrors: new Map(skuIds.map(id => [id, null])) }),
  testStoreConnection: async () => ({ ms: 9 }),
  closeStorePool: async () => {}
});

let ENTRIES = [];
let APPLY_LOGS = [];
function collectionArray(c) { if (c === 'dsmartWholesalePriceEntries') return ENTRIES; if (c === 'dsmartPriceApplyLogs') return APPLY_LOGS; return null; }
stubModule('lib/recordStore', {
  isUniqueConstraintViolation: () => false,
  getAllForCollection: async (c) => (collectionArray(c) || []).slice(),
  createForCollection: async (c, builderFn) => {
    const arr = collectionArray(c);
    if (!arr) throw new Error(`Mock createForCollection(): collection "${c}" chưa khai báo`);
    const rec = await builderFn(arr);
    arr.unshift(rec);
    return rec;
  },
  withLockedRecordForCollection: async (c, id, mutatorFn) => {
    const idx = ENTRIES.findIndex(x => x.id === Number(id));
    if (idx === -1) throw new FakeHttpError(404, 'Không tìm thấy hồ sơ');
    ENTRIES[idx] = await mutatorFn(ENTRIES[idx]);
    return ENTRIES[idx];
  },
  queryDedicatedRecords: async (c, { where = {} } = {}) => {
    const arr = (collectionArray(c) || []).slice();
    const items = arr.filter(item => Object.entries(where).every(([col, val]) => {
      if (val == null) return true;
      const field = col.charAt(0).toLowerCase() + col.slice(1);
      return item[field] === val;
    }));
    return { items, total: items.length };
  },
  withAppLock: async (lockKeyOrKeys, fn) => fn()
});

stubModule('lib/httpErrors', { HttpError: FakeHttpError });
stubModule('lib/uploadRateLimiter', (req, res, next) => next());

stubModule('lib/dsmartPriceConfigStore', {
  getRawConfig: async () => ({ host: 'fake-host', port: 1433, database: 'fakedb', user: 'fakeuser', passwordEnc: 'enc', autoDeleteEnabled: false, autoApplyHour: 0, autoApplyMinute: 0 }),
  getSanitizedConfig: async () => ({ host: 'fake-host', port: 1433, database: 'fakedb', user: 'fakeuser', hasPassword: true, priceOperationMode: 'DIRECT_DB' }),
  saveConfig: async (cfg) => ({ ...cfg, hasPassword: true }),
  getAutoDeleteConfig: async () => ({ autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0 }),
  saveAutoDeleteConfig: async (cfg) => cfg,
  getAutoApplyConfig: async () => ({ autoApplyHour: 0, autoApplyMinute: 0 }),
  saveAutoApplyConfig: async (cfg) => cfg,
  getExternalApiConfig: async () => ({ externalApiBaseUrl: '', externalApiKey: null }),
  savePriceOperationMode: async (cfg) => cfg.priceOperationMode,
  saveExternalApiConfig: async (cfg) => cfg,
  decryptSecret: (v) => v
});
stubModule('lib/dsmartPriceExternalApiClient', { testExternalApiConnection: async () => ({ ms: 7 }) });
stubModule('lib/dsmartStorePriceConnectionsStore', {
  listSanitized: async () => [], listRaw: async () => [], getRawById: async () => null,
  createStore: async () => ({}), updateStore: async () => ({}), deleteStore: async () => {}, decryptSecret: (v) => v
});
stubModule('lib/auth', {
  requireAuth: (req, res, next) => { req.user = { username: 'itw1', name: 'IT Giá Bán Buôn' }; req.freshUser = { username: 'itw1', name: 'IT Giá Bán Buôn', perms: { itSupportPriceWriteDsmart: true }, active: true }; next(); },
  blockIfMustChangePassword: (req, res, next) => next()
});
stubModule('lib/recordViewScope', { hasModuleAccessServer: () => true });
const SYSTEM_LOGS = [];
stubModule('lib/systemLogStore', { insertSystemLog: async (entry) => { SYSTEM_LOGS.push(entry); return entry; } });
let NOTIFY_APPLY_CALLS = [];
stubModule('lib/dsmartPriceNotify', {
  notifyDsmartPriceApplyBatch: async (args) => { NOTIFY_APPLY_CALLS.push(args); },
  notifyDsmartPriceDeleteBatch: async () => {},
  notifyDsmartPriceRetryBatch: async () => {}
});
stubModule('lib/dsmartStoreFanOutRetryStore', { enqueueFailedStores: async () => {}, removeByStoreId: async () => {} });

// ===== Fake lib/dsmartPriceApplyQueueStore.js (12/2026, LẦN 8) — mirror ĐÚNG hình dạng dữ liệu/chữ ký của
// bản thật (xem lib/dsmartPriceApplyQueueStore.js) nhưng lưu trong bộ nhớ (KHÔNG kết nối SQL thật) — đủ để
// test TẦNG ROUTE/vòng lặp rút hàng đợi, không test lại store (store dùng SQL trực tiếp, không mock được
// mà không giả lập nguyên lớp mssql — không cần thiết: logic ĐÁNG test nằm ở route, không ở store). =====
let JOBS = [];
let QUEUE = [];
let STORE_PROGRESS = new Map(); // `${jobId}|${storeId}` -> {jobId, storeId, storeCode, storeName, doneCount, failCount, lastError}
let jobIdSeq = 1, queueIdSeq = 1, queueCreatedSeq = 0;
let listAnyQueueItemsCallCount = 0;
function cloneJob(j) { return { ...j, targetStoreIds: j.targetStoreIds ? [...j.targetStoreIds] : null, failedRows: [...j.failedRows], storeFailures: [...j.storeFailures] }; }
const applyQueueStoreFake = {
  createJob: async ({ actorUsername, actorName, sourceFileName, sourceAction, targetStoreIds, schedule, rows, preFailedRows }) => {
    const id = jobIdSeq++;
    const preFailedCount = (preFailedRows || []).length;
    JOBS.push({
      id, status: 'RUNNING', actor: actorUsername, actorName, sourceFileName, sourceAction,
      targetStoreIds: targetStoreIds || null, schedule: !!schedule,
      totalRows: rows.length + preFailedCount, doneRows: preFailedCount,
      successCount: 0, failCount: preFailedCount, overwriteCount: 0, scheduledCount: 0,
      failedRows: Array.isArray(preFailedRows) ? preFailedRows : [], storeTotalCount: 0, storeDoneCount: 0, storeFailures: [],
      createdAt: new Date(), startedAt: new Date(), finishedAt: null
    });
    for (const r of rows) QUEUE.push({ id: queueIdSeq++, jobId: id, r, createdAt: queueCreatedSeq++ });
    return id;
  },
  getJob: async (id) => { const j = JOBS.find(x => x.id === id); return j ? cloneJob(j) : null; },
  // advanceQueueItem() (mirror ĐÚNG bản thật lib/dsmartPriceApplyQueueStore.js — vá qua review độc lập: cộng
  // dồn tiến độ + xoá dòng hàng đợi PHẢI atomic, gộp chung 1 hàm thay vì 2 lệnh updateJobProgress()/
  // removeQueueItem() riêng như bản đầu).
  advanceQueueItem: async (itemId, jobId, deltas) => {
    const j = JOBS.find(x => x.id === jobId); if (!j) return;
    j.doneRows += deltas.doneRowsDelta || 0; j.successCount += deltas.successCountDelta || 0;
    j.failCount += deltas.failCountDelta || 0; j.overwriteCount += deltas.overwriteCountDelta || 0;
    j.scheduledCount += deltas.scheduledCountDelta || 0;
    QUEUE = QUEUE.filter(q => q.id !== itemId);
  },
  finishJob: async (id, { failedRows, storeTotalCount, storeDoneCount, storeFailures }) => {
    const j = JOBS.find(x => x.id === id); if (!j) return;
    j.status = 'DONE'; j.finishedAt = new Date();
    j.failedRows = Array.isArray(failedRows) ? failedRows : [];
    j.storeTotalCount = storeTotalCount || 0; j.storeDoneCount = storeDoneCount || 0;
    j.storeFailures = Array.isArray(storeFailures) ? storeFailures : [];
  },
  listQueueItems: async (jobId, limit) => QUEUE.filter(q => q.jobId === jobId).slice(0, limit).map(q => ({ id: q.id, jobId: q.jobId, r: q.r, createdAt: q.createdAt })),
  listAnyQueueItems: async (limit) => {
    listAnyQueueItemsCallCount++;
    return QUEUE.slice().sort((a, b) => a.createdAt - b.createdAt).slice(0, limit).map(q => ({ id: q.id, jobId: q.jobId, r: q.r, createdAt: q.createdAt }));
  },
  removeQueueItem: async (id) => { QUEUE = QUEUE.filter(q => q.id !== id); },
  countQueueItemsForJob: async (jobId) => QUEUE.filter(q => q.jobId === jobId).length,
  listJobIdsWithPendingItems: async () => [...new Set(QUEUE.map(q => q.jobId))],
  listRunningJobsWithNoQueueItems: async () => JOBS.filter(j => j.status === 'RUNNING' && !QUEUE.some(q => q.jobId === j.id)).map(cloneJob),
  // recordStoreProgress()/listStoreProgress() (12/2026) — bản giả lập ĐƠN GIẢN (không cần mô phỏng lại
  // toàn bộ logic batch-update/race-PK thật — đã test riêng, kỹ, trong tests/test-dsmart-apply-store-
  // progress.js) — CHỈ đủ để test tầng ROUTE (runApplyQueueDrainLoop() gọi đúng hàm này, KHÔNG bị throw
  // làm rớt cả Promise.all() của lượt đang xử lý — xem try/catch bọc quanh lời gọi này ở route).
  recordStoreProgress: async (jobId, storeResults) => {
    for (const sr of (storeResults || [])) {
      const key = `${jobId}|${sr.storeId}`;
      let row = STORE_PROGRESS.get(key);
      if (!row) { row = { jobId, storeId: sr.storeId, storeCode: sr.storeCode, storeName: sr.storeName, doneCount: 0, failCount: 0, lastError: null }; STORE_PROGRESS.set(key, row); }
      if (sr.ok) row.doneCount++; else { row.failCount++; row.lastError = sr.error; }
    }
  },
  listStoreProgress: async (jobId) => [...STORE_PROGRESS.values()].filter(r => r.jobId === jobId)
};
stubModule('lib/dsmartPriceApplyQueueStore', applyQueueStoreFake);

// ===== lib/clusterInstance.js — THEO MÔI TRƯỜNG (chế độ bình thường luôn true: vòng lặp phải CHẠY THẬT
// để test được happy-path/configErrorJobIds; chế độ con xem chú thích đầu file). =====
stubModule('lib/clusterInstance', { isSchedulerInstance: isSchedulerInstanceForThisProcess });

const dsmartRouter = require('../routes/dsmartWholesalePrice');

// ===================== Chế độ CON (cluster gating) — KHÔNG chạy bộ test bình thường, chỉ dựng ĐÚNG 1
// job + 1 dòng hàng đợi rồi gọi trực tiếp runApplyQueueDrainLoop() (không qua HTTP, không cần server), in
// kết quả ra JSON ở stdout cho tiến trình cha đọc. =====
if (GATE_CHILD_MODE) {
  (async () => {
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'gate-test.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows: [{ custId: 'GATE1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }],
      preFailedRows: []
    });
    await dsmartRouter.runApplyQueueDrainLoop();
    const job = await applyQueueStoreFake.getJob(jobId);
    console.log(JSON.stringify({
      listAnyQueueItemsCallCount, remainingQueueCount: QUEUE.length, jobStatus: job.status, insertCalls: FANOUT_TARGET_LOG.filter(x => x.op === 'insert').length
    }));
    process.exit(0);
  })().catch(err => { console.error('GATE_CHILD lỗi:', err.stack || err.message); process.exit(1); });
  return;
}

const express = require('express');
const expressApp = express();
expressApp.use(express.json());
expressApp.use('/', dsmartRouter);

let server, baseUrl;
async function startServer() {
  server = expressApp.listen(0);
  await new Promise(r => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}
async function stopServer() { await new Promise(r => server.close(r)); }

async function apiGet(p) { const res = await fetch(baseUrl + p); return { status: res.status, body: await res.json() }; }
async function apiPost(p, body) {
  const res = await fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: res.status, body: await res.json() };
}

// pollJobUntilDone(): chờ job qua GET /apply-jobs/:id tới khi status==='DONE' — vòng lặp rút hàng đợi chạy
// bất đồng bộ (fire-and-forget ngay sau response 200 của POST /apply-jobs), nên test PHẢI chờ qua polling
// giống ĐÚNG hành vi client thật (dsmartPriceFormatElapsed()/applyDsmartPriceUpload(),
// public/js/module-itsupport-dsmartprice.js) thay vì giả định đã xong ngay khi response trả về.
async function pollJobUntilDone(jobId, maxMs = 5000) {
  const deadline = Date.now() + maxMs;
  for (;;) {
    const res = await apiGet(`/apply-jobs/${jobId}`);
    if (res.body.status === 'DONE') return res.body;
    if (Date.now() > deadline) throw new Error(`Job ${jobId} không DONE sau ${maxMs}ms (status=${res.body.status})`);
    await new Promise(r => setTimeout(r, 20));
  }
}

async function main() {
  await startServer();

  await test('POST /apply-jobs (happy path): trả jobId ngay, job tự chạy nền tới DONE, ghi đúng CSPRICE + 1 email gộp', async () => {
    CSPRICE = []; ENTRIES = []; APPLY_LOGS = []; NOTIFY_APPLY_CALLS = [];
    const createRes = await apiPost('/apply-jobs', {
      rows: [
        { custId: 'HAPPY1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: 'HAPPY2', skuId: 'SKU1', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: 'HAPPY3', skuId: 'SKU1', price: 300, frDate: '2026-01-01', toDate: '2026-12-31' }
      ]
    });
    assert.strictEqual(createRes.status, 200);
    assert.strictEqual(createRes.body.ok, true);
    assert.strictEqual(createRes.body.totalRows, 3);
    assert.ok(createRes.body.jobId);

    const done = await pollJobUntilDone(createRes.body.jobId);
    assert.strictEqual(done.totalRows, 3);
    assert.strictEqual(done.doneRows, 3);
    assert.strictEqual(done.successCount, 3);
    assert.strictEqual(done.failCount, 0);
    assert.strictEqual(CSPRICE.filter(r => ['HAPPY1', 'HAPPY2', 'HAPPY3'].includes(r.CUST_ID)).length, 3);
    assert.strictEqual(NOTIFY_APPLY_CALLS.length, 1, 'phải gộp đúng 1 lượt notify cho cả job, không phải 1 lần/dòng');
    assert.strictEqual(NOTIFY_APPLY_CALLS[0].items.length, 3);
    assert.strictEqual(APPLY_LOGS.length, 1, 'phải ghi đúng 1 dòng dsmartPriceApplyLogs cho cả job');
  });

  await test('POST /apply-jobs (trùng cặp trong lượt): 2 dòng trùng bị loại NGAY (preFailedRows), 1 dòng hợp lệ vẫn vào hàng đợi và xử lý bình thường', async () => {
    CSPRICE = []; ENTRIES = []; APPLY_LOGS = []; NOTIFY_APPLY_CALLS = [];
    const createRes = await apiPost('/apply-jobs', {
      rows: [
        { custId: 'DUPQ1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: 'DUPQ1', skuId: 'SKU1', price: 150, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: 'DUPQ2', skuId: 'SKU1', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' }
      ]
    });
    assert.strictEqual(createRes.body.totalRows, 3);
    const done = await pollJobUntilDone(createRes.body.jobId);
    assert.strictEqual(done.doneRows, 3);
    assert.strictEqual(done.successCount, 1);
    assert.strictEqual(done.failCount, 2);
    assert.strictEqual(done.failedRows.length, 2);
    assert.ok(done.failedRows.every(r => r.error.includes('Trùng')));
    assert.strictEqual(CSPRICE.filter(r => r.CUST_ID === 'DUPQ2').length, 1);
    assert.strictEqual(CSPRICE.filter(r => r.CUST_ID === 'DUPQ1').length, 0, 'cặp trùng bị loại sơ bộ, KHÔNG được ghi vào CSPRICE');
  });

  await test('POST /apply-jobs (mọi dòng đều trùng — hàng đợi rỗng ngay từ đầu): job vẫn tự chốt DONE ngay, không treo mãi', async () => {
    CSPRICE = []; ENTRIES = [];
    const createRes = await apiPost('/apply-jobs', {
      rows: [
        { custId: 'ALLDUP1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' },
        { custId: 'ALLDUP1', skuId: 'SKU1', price: 150, frDate: '2026-01-01', toDate: '2026-12-31' }
      ]
    });
    const done = await pollJobUntilDone(createRes.body.jobId, 2000);
    assert.strictEqual(done.failCount, 2);
    assert.strictEqual(done.successCount, 0);
  });

  await test('POST /apply-jobs (Đặt Lịch, Ngày Bắt Đầu tương lai): qua ĐÚNG đường hàng đợi, tạo entry SCHEDULED, KHÔNG đụng CSPRICE', async () => {
    CSPRICE = []; ENTRIES = [];
    const createRes = await apiPost('/apply-jobs', {
      schedule: true,
      rows: [{ custId: 'FUTURE1', skuId: 'SKU1', price: 500, frDate: '2099-01-01', toDate: '2099-12-31' }]
    });
    const done = await pollJobUntilDone(createRes.body.jobId);
    assert.strictEqual(done.successCount, 1);
    assert.strictEqual(done.scheduledCount, 1);
    assert.strictEqual(CSPRICE.filter(r => r.CUST_ID === 'FUTURE1').length, 0);
    const entry = ENTRIES.find(e => e.custId === 'FUTURE1');
    assert.ok(entry);
    assert.strictEqual(entry.status, 'SCHEDULED');
  });

  // ===== LỖI THẬT #1 đã vá (review độc lập trước merge) — configErrorJobIds từng đặt BÊN TRONG for(;;) của
  // runApplyQueueDrainLoop(), bị reset mỗi lượt rút nên job lỗi kết nối kéo dài bị thử lại TOÀN BỘ dòng còn
  // lại ở MỖI lượt (tốn connectionTimeout nhiều lần vô ích). Test tạo 1 job RIÊNG 12 dòng (hợp lệ, không
  // trùng cặp) qua applyQueueStoreFake.createJob() trực tiếp (bỏ qua HTTP, đảm bảo toàn bộ 12 dòng CÙNG vào
  // 1 job, không lẫn job khác đang chạy ở test trước) — với forceConfigError=true, insertWholesalePrice()
  // LUÔN throw DsmartConfigError. Với bản ĐÃ VÁ (Set ngoài for(;;)): CHỈ lượt rút ĐẦU TIÊN (tối đa
  // APPLY_ROW_CONCURRENCY=5 dòng) thực sự gọi insertWholesalePrice() — 7 dòng còn lại (2 lượt rút sau) bị
  // fast-skip, KHÔNG gọi lại. Nếu lỗi tái diễn (Set quay lại BÊN TRONG for(;;)), con số này sẽ thành 12
  // (mọi dòng đều bị thử lại ở MỌI lượt rút) — assertion dưới PHẢI bắt được sai khác này.
  await test('runApplyQueueDrainLoop() — job lỗi kết nối kéo dài (configErrorJobIds): CHỈ 5/12 dòng thực sự gọi insertWholesalePrice(), 7 dòng còn lại fast-skip (không thử lại ở các lượt rút sau)', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = [];
    const rows = Array.from({ length: 12 }, (_, i) => ({ custId: `CFGERR${i + 1}`, skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }));
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'cfgerr.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows, preFailedRows: []
    });
    forceConfigError = true;
    try {
      await dsmartRouter.runApplyQueueDrainLoop();
    } finally {
      forceConfigError = false;
    }
    const job = await applyQueueStoreFake.getJob(jobId);
    assert.strictEqual(job.status, 'DONE');
    assert.strictEqual(job.doneRows, 12);
    assert.strictEqual(job.failCount, 12);
    const cfgErrInsertCalls = FANOUT_TARGET_LOG.filter(x => x.op === 'insert' && x.custId.startsWith('CFGERR')).length;
    assert.strictEqual(cfgErrInsertCalls, 5, `phải CHỈ gọi insertWholesalePrice() đúng 5 lần (lượt rút đầu) — nếu ra 12 là lỗi configErrorJobIds đã tái diễn (xem chú thích phía trên). Thực tế: ${cfgErrInsertCalls}`);
    assert.ok(job.failedRows.some(r => r.error.includes('Bỏ qua do lỗi kết nối')), 'các dòng fast-skip phải mang đúng thông báo "Bỏ qua do lỗi kết nối DSmart ở dòng trước"');
  });

  // ===== Phục hồi sau crash (resumeApplyQueueOnStartup) =====
  await test('resumeApplyQueueOnStartup(): job còn dòng dở dang trong hàng đợi (server restart giữa chừng) tự tiếp tục chạy tới DONE', async () => {
    CSPRICE = [];
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'resume.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false,
      rows: [{ custId: 'RESUME1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }],
      preFailedRows: []
    });
    await dsmartRouter.resumeApplyQueueOnStartup();
    // resumeApplyQueueOnStartup() chỉ KHỞI ĐỘNG LẠI vòng lặp nền (fire-and-forget) — chờ qua polling, không
    // giả định đã xong ngay khi hàm resolve (đúng hành vi thật lúc server khởi động).
    const deadline = Date.now() + 3000;
    let job;
    for (;;) {
      job = await applyQueueStoreFake.getJob(jobId);
      if (job.status === 'DONE') break;
      if (Date.now() > deadline) throw new Error('Job không DONE sau resumeApplyQueueOnStartup()');
      await new Promise(r => setTimeout(r, 20));
    }
    assert.strictEqual(job.successCount, 1);
    assert.strictEqual(CSPRICE.filter(r => r.CUST_ID === 'RESUME1').length, 1);
  });

  await test('resumeApplyQueueOnStartup(): job RUNNING mồ côi (hàng đợi đã rút hết nhưng chết trước khi finishJob) tự chốt DONE ngay', async () => {
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'orphan.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows: [{ custId: 'ORPHAN1', skuId: 'SKU1', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }],
      preFailedRows: []
    });
    // Mô phỏng ĐÚNG trạng thái "mồ côi": xoá hết dòng hàng đợi của job này thủ công (như thể vòng lặp đã
    // rút xong dòng CUỐI rồi tiến trình chết NGAY TRƯỚC khi gọi finishJob()) — job vẫn RUNNING, 0 dòng
    // trong hàng đợi.
    QUEUE = QUEUE.filter(q => q.jobId !== jobId);
    await dsmartRouter.resumeApplyQueueOnStartup();
    const job = await applyQueueStoreFake.getJob(jobId);
    assert.strictEqual(job.status, 'DONE', 'job mồ côi phải được tự chốt DONE ngay, không treo mãi ở RUNNING');
  });

  // ===== LỖI THẬT #3 đã vá (review độc lập, mức TRUNG BÌNH) — finalizeOrphanRunningJobs() TRƯỚC ĐÂY chỉ
  // chạy 1 LẦN lúc server khởi động (resumeApplyQueueOnStartup()) — nếu finalizeApplyJob() lỗi do SQL
  // thoáng qua (không crash tiến trình), job mồ côi sẽ kẹt RUNNING MÃI tới lần restart kế tiếp. Vá: gọi
  // lại finalizeOrphanRunningJobs() ở CUỐI MỖI lượt runApplyQueueDrainLoop() (được server.js đánh thức mỗi
  // 5 giây) — test giả lập ĐÚNG tình huống đó: finishJob() throw lỗi 1 LẦN DUY NHẤT (job xử lý xong hàng
  // đợi nhưng lượt finalize ĐẦU TIÊN, gọi ngay sau khi rút hết hàng đợi của job, thất bại) — xác nhận
  // finalizeOrphanRunningJobs() (gọi lại ở CUỐI CÙNG lượt runApplyQueueDrainLoop() này, không cần đợi lượt
  // kế tiếp/không cần restart) tự PHÁT HIỆN job mồ côi + THỬ LẠI finishJob() NGAY, tự chốt DONE.
  await test('runApplyQueueDrainLoop() — job mồ côi do finalizeApplyJob() lỗi thoáng qua: tự phục hồi NGAY trong lượt rút đó (không cần restart/đợi lượt sau)', async () => {
    CSPRICE = [];
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'transient.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false,
      rows: [{ custId: 'TRANSIENT1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }],
      preFailedRows: []
    });
    const realFinishJob = applyQueueStoreFake.finishJob;
    let finishJobCalls = 0;
    applyQueueStoreFake.finishJob = async (...args) => {
      finishJobCalls++;
      if (finishJobCalls === 1) throw new Error('Mất kết nối SQL thoáng qua lúc finishJob() (giả lập)');
      return realFinishJob(...args);
    };
    try {
      await dsmartRouter.runApplyQueueDrainLoop();
      const job = await applyQueueStoreFake.getJob(jobId);
      assert.strictEqual(job.status, 'DONE', 'finalizeOrphanRunningJobs() (gọi cuối lượt rút) phải tự phát hiện + chốt DONE job mồ côi này trong CÙNG lượt — nếu còn RUNNING là lỗi đã tái diễn');
      assert.strictEqual(finishJobCalls, 2, 'phải có ĐÚNG 2 lần gọi finishJob(): lần đầu thất bại (mô phỏng lỗi thoáng qua), lần 2 do finalizeOrphanRunningJobs() tự thử lại thành công');
    } finally {
      applyQueueStoreFake.finishJob = realFinishJob;
    }
  });

  // ===== LỖI THẬT #4 đã vá (review độc lập, mức TRUNG BÌNH) — createJob() TRƯỚC ĐÂY ghi preFailedRows qua
  // 1 lệnh setFailedRowsWhileRunning() RIÊNG, gọi SAU khi job đã tồn tại/hàng đợi đã nạp — có khoảng hở hẹp
  // giữa 2 round-trip SQL đó mà 1 drain loop KHÁC đang chạy có thể rút hết hàng đợi + finalize job này
  // TRƯỚC KHI preFailedRows kịp ghi, làm mất các dòng lỗi sơ bộ khỏi "Xuất File Lỗi". Vá: ghi preFailedRows
  // NGAY TRONG câu INSERT tạo job (CÙNG giao dịch với nạp hàng đợi) — test xác nhận invariant này: job.failedRows
  // đã có đủ NGAY SAU KHI createJob() resolve, TRƯỚC KHI bất kỳ drain loop nào chạy (không cần thêm bước nào khác).
  await test('createJob(): preFailedRows có sẵn NGAY trong job khi tạo xong (atomic với insert, không còn khoảng hở race với drain loop khác)', async () => {
    const preFailedRows = [
      { custId: 'RACEB1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31', error: 'Trùng cặp (giả lập)' },
      { custId: 'RACEB1', skuId: 'SKU1', price: 150, frDate: '2026-01-01', toDate: '2026-12-31', error: 'Trùng cặp (giả lập)' }
    ];
    const jobId = await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'raceb.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false,
      rows: [{ custId: 'RACEB2', skuId: 'SKU1', price: 200, frDate: '2026-01-01', toDate: '2026-12-31' }],
      preFailedRows
    });
    // Đọc lại NGAY, KHÔNG chạy drain loop/không chờ gì — nếu bản vá đúng, failedRows đã có đủ 2 dòng NGAY.
    const job = await applyQueueStoreFake.getJob(jobId);
    assert.strictEqual(job.failedRows.length, 2, 'preFailedRows phải có sẵn NGAY sau createJob(), không cần round-trip SQL riêng nào khác');
    assert.strictEqual(job.failCount, 2);
    assert.strictEqual(job.totalRows, 3);
    // Dọn job này khỏi hàng đợi chung (chưa qua drain loop) để không ảnh hưởng các test SAU trong cùng file.
    await dsmartRouter.runApplyQueueDrainLoop();
  });

  // ===== Vá sự cố THẬT (12/2026, báo cáo người dùng — file 34 dòng CÙNG 1 Mã Khách B2B, 23/34 dòng lỗi
  // "Timeout: Request failed to complete in 15000ms") — xem chú thích đầy đủ tại SAME_CUST_ID_CONCURRENCY_
  // WINDOW, routes/dsmartWholesalePrice.js. 2 kịch bản probe dưới đây CHỨNG MINH THẬT (không chỉ tin cấu
  // trúc code) cả 2 vế: (a) dòng CÙNG Mã Khách B2B KHÔNG BAO GIỜ chạy đồng thời — loại bỏ tự tranh chấp
  // khoá/trang CSPRICE; (b) dòng KHÁC Mã Khách B2B vẫn chạy đồng thời đúng mức APPLY_ROW_CONCURRENCY cũ —
  // KHÔNG giảm tốc oan cho trường hợp phổ biến (nhiều khách hàng khác nhau trong 1 file/nhiều job cùng lúc).
  await test('runApplyQueueDrainLoop() — 10 dòng CÙNG 1 Mã Khách B2B: KHÔNG BAO GIỜ có 2 dòng cùng chạy đồng thời (tự động tuần tự hoá, tránh tự tranh chấp khoá CSPRICE)', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = [];
    const rows = Array.from({ length: 10 }, (_, i) => ({ custId: 'SAMECUST1', skuId: `SKU${i + 1}`, price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }));
    await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'samecust.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows, preFailedRows: []
    });
    let currentlyPending = 0, maxConcurrent = 0;
    const activeCustIds = new Set();
    let concurrencyViolation = false;
    const probe = {
      pending: [],
      onStart: (custId) => {
        currentlyPending++;
        if (currentlyPending > maxConcurrent) maxConcurrent = currentlyPending;
        if (activeCustIds.has(custId)) concurrencyViolation = true;
        activeCustIds.add(custId);
      },
      onEnd: (custId) => { currentlyPending--; activeCustIds.delete(custId); }
    };
    concurrencyProbe = probe;
    const drainPromise = dsmartRouter.runApplyQueueDrainLoop();
    let releasedCount = 0;
    const deadline = Date.now() + 5000;
    while (releasedCount < 10) {
      if (probe.pending.length > 0) {
        assert.strictEqual(probe.pending.length, 1, `Phải KHÔNG BAO GIỜ có >1 lệnh insertWholesalePrice() cùng "đang treo" khi mọi dòng CÙNG 1 Mã Khách B2B — thực tế: ${probe.pending.length}`);
        probe.pending.shift()();
        releasedCount++;
      } else {
        if (Date.now() > deadline) throw new Error(`Chờ quá lâu — chỉ release được ${releasedCount}/10 lệnh`);
        await new Promise(r => setTimeout(r, 5));
      }
    }
    await drainPromise;
    concurrencyProbe = null;
    assert.strictEqual(maxConcurrent, 1, `Số lệnh insertWholesalePrice() cùng đang treo tối đa phải ĐÚNG 1 (tuần tự hoàn toàn) khi mọi dòng cùng khách hàng — thực tế: ${maxConcurrent}`);
    assert.strictEqual(concurrencyViolation, false, 'Không được có 2 lệnh CÙNG Mã Khách B2B chạy đồng thời');
    assert.strictEqual(CSPRICE.filter(r => r.CUST_ID === 'SAMECUST1').length, 10, 'Vẫn phải ghi ĐỦ cả 10 dòng (chỉ tuần tự hoá, không mất dữ liệu)');
  });

  await test('runApplyQueueDrainLoop() — 10 dòng, 5 Mã Khách B2B KHÁC NHAU (2 dòng/khách): VẪN chạy đồng thời tối đa APPLY_ROW_CONCURRENCY=5 dòng (không giảm tốc oan — chỉ dòng CÙNG khách mới bị hoãn)', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = [];
    const custIds = ['MULTIA', 'MULTIB', 'MULTIC', 'MULTID', 'MULTIE'];
    const rows = [];
    for (const c of custIds) {
      rows.push({ custId: c, skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' });
      rows.push({ custId: c, skuId: 'SKU2', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' });
    }
    await applyQueueStoreFake.createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'multicust.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows, preFailedRows: []
    });
    let currentlyPending = 0, maxConcurrent = 0;
    const activeCustIds = new Set();
    let concurrencyViolation = false;
    const probe = {
      pending: [],
      onStart: (custId) => {
        currentlyPending++;
        if (currentlyPending > maxConcurrent) maxConcurrent = currentlyPending;
        if (activeCustIds.has(custId)) concurrencyViolation = true;
        activeCustIds.add(custId);
      },
      onEnd: (custId) => { currentlyPending--; activeCustIds.delete(custId); }
    };
    concurrencyProbe = probe;
    const drainPromise = dsmartRouter.runApplyQueueDrainLoop();
    for (const batchNum of [1, 2]) {
      const deadline = Date.now() + 3000;
      while (probe.pending.length < 5) {
        if (Date.now() > deadline) throw new Error(`Lượt ${batchNum}: không thấy đủ 5 lệnh cùng đang treo — hiện tại: ${probe.pending.length}`);
        await new Promise(r => setTimeout(r, 5));
      }
      assert.strictEqual(probe.pending.length, 5, `Lượt ${batchNum} phải ĐÚNG 5 lệnh cùng đang treo (5 khách khác nhau, không bị hoãn)`);
      probe.pending.splice(0).forEach(release => release());
    }
    await drainPromise;
    concurrencyProbe = null;
    assert.strictEqual(maxConcurrent, 5, `Không được giảm tốc oan khi các dòng KHÁC khách hàng — tối đa đang treo thực tế: ${maxConcurrent}`);
    assert.strictEqual(concurrencyViolation, false, 'Bất biến an toàn (không 2 lệnh cùng khách chạy đồng thời) vẫn phải giữ đúng dù đây là kịch bản nhiều khách khác nhau');
    assert.strictEqual(CSPRICE.length, 10);
  });

  await test('v32.91: file xếp hết khách này mới đến khách kia (45 dòng khách A đứng đầu) vẫn chạy 5 khách cùng lúc, không trùng khách', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = [];
    const mk = (custId, n) => Array.from({ length: n }, (_, i) => ({ custId, skuId: 'S' + i, price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }));
    await applyQueueStoreFake.createJob({ actorUsername: 'itw1', actorName: 'IT', sourceFileName: 'a.xlsx', sourceAction: 'UPLOAD', targetStoreIds: null, schedule: false, preFailedRows: [],
      rows: [...mk('GA', 45), ...mk('GB', 3), ...mk('GC', 3), ...mk('GD', 3), ...mk('GE', 3)] });
    const active = new Set(); let max = 0, dup = false, done = false;
    concurrencyProbe = { pending: [], onStart: (c) => { if (active.has(c)) dup = true; active.add(c); max = Math.max(max, active.size); }, onEnd: (c) => active.delete(c) };
    const drain = dsmartRouter.runApplyQueueDrainLoop().then(() => { done = true; });
    const deadline = Date.now() + 10000;
    while (!done && Date.now() < deadline) { await new Promise(r => setTimeout(r, 5)); concurrencyProbe.pending.splice(0).forEach(f => f()); }
    await drain; concurrencyProbe = null;
    assert.deepStrictEqual([max, dup, CSPRICE.length], [5, false, 57]);
  });

  await test('v32.91: đọc rộng hàng đợi lỗi thì vẫn chạy tiếp; 1 dòng lỗi lưu tiến độ thì chờ các dòng kia xong mới dừng', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = [];
    const mk = (custId, n) => Array.from({ length: n }, (_, i) => ({ custId, skuId: 'S' + i, price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }));
    const base = { actorUsername: 'itw1', actorName: 'IT', sourceFileName: 'a.xlsx', sourceAction: 'UPLOAD', targetStoreIds: null, schedule: false, preFailedRows: [] };
    const list = applyQueueStoreFake.listAnyQueueItems, adv = applyQueueStoreFake.advanceQueueItem;
    try {
      applyQueueStoreFake.listAnyQueueItems = async (n) => { if (n > 100) throw new Error('timeout'); return list(n); };
      const id = await applyQueueStoreFake.createJob({ ...base, rows: [...mk('WA', 42), ...mk('WB', 1)] });
      await dsmartRouter.runApplyQueueDrainLoop();
      const j = await applyQueueStoreFake.getJob(id); assert.deepStrictEqual([j.status, j.successCount], ['DONE', 43]);
      applyQueueStoreFake.listAnyQueueItems = list;
      await applyQueueStoreFake.createJob({ ...base, rows: ['XA', 'XB', 'XC'].flatMap(c => mk(c, 1)) });
      let running = 0; concurrencyProbe = { pending: [], onStart: () => running++, onEnd: () => running-- };
      let first = true; applyQueueStoreFake.advanceQueueItem = async (...a) => { if (first) { first = false; throw new Error('lỗi lưu tiến độ'); } return adv(...a); };
      let runningAtStop = null;
      const p = dsmartRouter.runApplyQueueDrainLoop().catch(() => { runningAtStop = running; });
      while (concurrencyProbe.pending.length < 3) await new Promise(r => setTimeout(r, 5));
      concurrencyProbe.pending.shift()(); await new Promise(r => setTimeout(r, 40));
      assert.strictEqual(runningAtStop, null, 'chưa được dừng khi còn 2 dòng đang ghi');
      concurrencyProbe.pending.splice(0).forEach(f => f()); await p; assert.strictEqual(runningAtStop, 0);
    } finally { applyQueueStoreFake.listAnyQueueItems = list; applyQueueStoreFake.advanceQueueItem = adv; concurrencyProbe = null; }
    await dsmartRouter.runApplyQueueDrainLoop();
    assert.strictEqual((await list(10)).length, 0);
  });

  await test('GET /apply-jobs/:id — trả đúng storeProgress SỐNG, phản ánh storeResults của từng dòng đã xử lý', async () => {
    CSPRICE = []; FANOUT_TARGET_LOG = []; STORE_PROGRESS = new Map();
    FORCE_STORE_RESULTS = [
      { storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 01', ok: true },
      { storeId: 2, storeCode: 'ST02', storeName: 'Siêu Thị 02', ok: false, error: 'Timeout: Request failed to complete in 15000ms' }
    ];
    try {
      const createRes = await apiPost('/apply-jobs', {
        rows: [{ custId: 'STOREPROG1', skuId: 'SKU1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }]
      });
      const done = await pollJobUntilDone(createRes.body.jobId);
      const jobRes = await apiGet(`/apply-jobs/${createRes.body.jobId}`);
      assert.strictEqual(jobRes.status, 200);
      assert.ok(Array.isArray(jobRes.body.storeProgress), 'response phải có mảng storeProgress');
      const st01 = jobRes.body.storeProgress.find(s => s.storeCode === 'ST01');
      const st02 = jobRes.body.storeProgress.find(s => s.storeCode === 'ST02');
      assert.ok(st01 && st01.doneCount === 1, st01);
      assert.ok(st02 && st02.failCount === 1 && st02.lastError.includes('Timeout'), st02);
    } finally {
      FORCE_STORE_RESULTS = null;
    }
  });

  await stopServer();
  console.log(`\n${passed} passed, ${failed} failed`);

  // ===== LỖI THẬT #2 đã vá (review độc lập trước merge) — isSchedulerInstance/lib/clusterInstance.js: PM2
  // cluster nhiều tiến trình, route POST /apply-jobs có thể được BẤT KỲ tiến trình nào xử lý — nếu
  // runApplyQueueDrainLoop() không gác đúng CHỈ 1 tiến trình (worker #0) thì NHIỀU tiến trình có thể mỗi
  // tiến trình tự chạy 1 bản vòng lặp riêng, tổng tải xử lý đồng thời trên TOÀN HỆ THỐNG vượt xa
  // APPLY_ROW_CONCURRENCY=5 đã chứng minh an toàn (ĐÚNG mức đã từng gây sự cố production thật — xem mục
  // "6am"/"6ap" Huong-dan-nghiep-vu.md). Vì isSchedulerInstance được destructure MỘT LẦN lúc
  // routes/dsmartWholesalePrice.js load module (không live), test này PHẢI spawn 2 TIẾN TRÌNH CON riêng
  // (chính file này, với DSMART_QUEUE_GATE_CHILD='false'/'true') để mô phỏng ĐÚNG 2 giá trị
  // isSchedulerInstance khác nhau trong 2 tiến trình độc lập — không thể test cả 2 giá trị trong CÙNG 1
  // tiến trình Node (module đã load/đóng băng giá trị từ lần require đầu tiên).
  console.log('\n🧪 Cluster-mode gating (isSchedulerInstance, spawn tiến trình con riêng):');
  let gateFailed = 0;
  function runGateChild(value) {
    const out = execFileSync(process.execPath, [__filename], {
      env: { ...process.env, DSMART_QUEUE_GATE_CHILD: value },
      encoding: 'utf8', timeout: 15000
    });
    const lastLine = out.trim().split('\n').filter(Boolean).pop();
    return JSON.parse(lastLine);
  }
  try {
    const falseResult = runGateChild('false');
    assert.strictEqual(falseResult.listAnyQueueItemsCallCount, 0, 'isSchedulerInstance=false PHẢI no-op ngay (không rút hàng đợi) — nếu khác 0 là lỗi gating đã tái diễn');
    assert.strictEqual(falseResult.remainingQueueCount, 1, 'dòng trong hàng đợi phải CÒN NGUYÊN (không bị rút/xử lý) khi isSchedulerInstance=false');
    assert.strictEqual(falseResult.jobStatus, 'RUNNING', 'job phải vẫn RUNNING (chưa xử lý gì) khi isSchedulerInstance=false');
    console.log('  ✅ isSchedulerInstance=false: runApplyQueueDrainLoop() no-op, hàng đợi giữ nguyên');
    passed++;
  } catch (err) { gateFailed++; console.error(`  ❌ isSchedulerInstance=false\n     ${err.stack || err.message}`); }
  try {
    const trueResult = runGateChild('true');
    assert.ok(trueResult.listAnyQueueItemsCallCount >= 1, 'isSchedulerInstance=true phải THỰC SỰ rút hàng đợi');
    assert.strictEqual(trueResult.remainingQueueCount, 0, 'hàng đợi phải được rút hết khi isSchedulerInstance=true');
    assert.strictEqual(trueResult.jobStatus, 'DONE');
    assert.strictEqual(trueResult.insertCalls, 1);
    console.log('  ✅ isSchedulerInstance=true: runApplyQueueDrainLoop() rút + xử lý hết hàng đợi như thường');
    passed++;
  } catch (err) { gateFailed++; console.error(`  ❌ isSchedulerInstance=true\n     ${err.stack || err.message}`); }
  failed += gateFailed;

  console.log(`\nTổng: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
