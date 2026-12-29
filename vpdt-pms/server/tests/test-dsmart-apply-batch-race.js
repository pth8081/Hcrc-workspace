// server/tests/test-dsmart-apply-batch-race.js — test RIÊNG (harness nhỏ, độc lập với
// test-dsmart-wholesale-price.js) cho đúng 1 kịch bản race điều kiện mà review độc lập phát hiện CONFIRMED
// (12/2026, cùng đợt vá "chia nhỏ POST /apply + gộp log/email theo applyBatchId"):
//
// 1 lượt CUỐI (isFinalBatch:true) có DÒNG THẬT chạy CHẬM (còn đang ở vòng lặp ghi CSPRICE, nhường CPU qua
// lại event loop mỗi lần `await withAppLock(...)`) có thể trùng lúc với 1 lượt FLUSH rỗng của CÙNG
// applyBatchId (client gửi khi 1 lượt giữa chừng khác lỗi) — nếu KHÔNG khoá đúng, cả 2 cùng đọc rồi xoá
// Map applyBatchAccumulators mà không biết tới nhau, gửi TRÙNG log/email (mỗi cái chỉ có 1 phần dữ liệu).
// Đã vá bằng withAppLock(`dsmartApplyBatch:${applyBatchId}`, ...) bọc TRỌN đoạn accumulate+kiểm tra
// isFinalBatch+log/email+xoá Map (xem routes/dsmartWholesalePrice.js).
//
// test-dsmart-wholesale-price.js KHÔNG mô phỏng được race này (withAppLock mock ở đó chạy `fn()` ngay lập
// tức, không hàng đợi thật — xem chú thích ở file đó) — file NÀY tự dựng 1 mock withAppLock có HÀNG ĐỢI
// THẬT theo TỪNG key (mô phỏng đúng ngữ nghĩa sp_getapplock thật: 2 lượt gọi CÙNG key phải xếp hàng tuần
// tự, không lượt nào chen được vào giữa lượt kia), cộng 1 "cần gạt" (controllable Promise) làm 1 dòng cụ
// thể ghi CHẬM thật sự để tạo đúng cửa sổ race cần kiểm tra.
//
// Chạy: node server/tests/test-dsmart-apply-batch-race.js
'use strict';
const path = require('path');
const http = require('http');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

class FakeHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// ===== Mock withAppLock CÓ HÀNG ĐỢI THẬT theo từng key (khác hẳn mock "chạy ngay" ở
// test-dsmart-wholesale-price.js) — mô phỏng đúng ngữ nghĩa sp_getapplock: 2 lượt gọi CÙNG key PHẢI xếp
// hàng tuần tự (lượt sau đợi lượt trước release xong mới được vào), không có cửa sổ nào cho race. =====
const APP_LOCK_CALLS = [];
const _lockTailByKey = new Map();
// THROW_ON_LOCK_KEY (LỖI ĐÃ VÁ, review độc lập phát hiện MỨC NGHIÊM TRỌNG — cùng đợt) — mô phỏng
// sp_getapplock THẬT SỰ throw (hết hạn chờ khoá 15s, hoặc lỗi SQL Server transient) khi giành key khớp
// chuỗi này, để xác nhận route KHÔNG để lọt lỗi thành unhandledRejection (trước khi vá, 2 lời gọi
// withAppLock(`dsmartApplyBatch:...`) KHÔNG nằm trong try/catch nào -> crash toàn bộ server, xem
// routes/dsmartWholesalePrice.js).
let THROW_ON_LOCK_KEY = null;
async function queuedWithAppLock(lockKeyOrKeys, fn) {
  APP_LOCK_CALLS.push(lockKeyOrKeys);
  const keys = Array.isArray(lockKeyOrKeys) ? [...new Set(lockKeyOrKeys)].sort() : [lockKeyOrKeys];
  const waitFor = Promise.all(keys.map((k) => _lockTailByKey.get(k) || Promise.resolve()));
  let release;
  const myTail = new Promise((r) => { release = r; });
  keys.forEach((k) => _lockTailByKey.set(k, myTail));
  await waitFor;
  try {
    if (THROW_ON_LOCK_KEY && keys.includes(THROW_ON_LOCK_KEY)) throw new FakeHttpError(409, 'Hệ thống đang bận xử lý một yêu cầu trùng (giả lập sp_getapplock hết hạn)');
    return await fn();
  } finally { release(); }
}

// ===== Dữ liệu giả lập tối giản (CSPRICE/ENTRIES trong bộ nhớ) =====
let CSPRICE = [];
let ENTRIES = [];
// SLOW_CUST_ID: custId MÀ insertWholesalePrice() sẽ CHỦ Ý chờ _slowGate trước khi ghi xong — mô phỏng
// đúng kịch bản gốc (lượt cuối chạy chậm vì chờ API đối tác/SQL Server).
let SLOW_CUST_ID = null;
let _slowGate = null; // { promise, resolve } — set bởi test trước khi gửi request chậm
stubModule('lib/dsmartSqlClient', {
  DsmartConfigError: class extends FakeHttpError { constructor(m) { super(400, m); } },
  DsmartSqlError: class extends FakeHttpError { constructor(m) { super(502, m); } },
  preValidateCustIdsForExternalApi: async () => null,
  insertWholesalePrice: async ({ custId, skuId, price, frDate, toDate }) => {
    if (custId === SLOW_CUST_ID && _slowGate) await _slowGate.promise;
    CSPRICE.push({ CUST_ID: custId, SKU_ID: skuId, WSPRICE: price, FR_DATE: frDate, TO_DATE: toDate });
    return { custId, skuId, wasOverwrite: false };
  },
  updateWholesalePrice: async () => { throw new Error('not used in this test'); },
  deleteWholesalePrice: async () => { throw new Error('not used in this test'); },
  testDsmartConnection: async () => ({ ms: 1 }),
  testSkuDefAccess: async () => ({ ms: 1, sampleRow: {} }),
  getDsmartPool: async () => ({}),
  checkDealerAndSkuDef: async (custIds, skuIds) => ({ validCustIds: new Set(custIds), skuDefErrors: new Map(skuIds.map((id) => [id, null])) }),
  testStoreConnection: async () => ({ ms: 1 }),
  closeStorePool: async () => {}
});
stubModule('lib/recordStore', {
  getAllForCollection: async (c) => (c === 'dsmartWholesalePriceEntries' ? ENTRIES.slice() : []),
  queryDedicatedRecords: async (c, { where = {} } = {}) => ({ items: (c === 'dsmartWholesalePriceEntries' ? ENTRIES : []).filter(e => Object.entries(where).every(([k, v]) => e[k.charAt(0).toLowerCase() + k.slice(1)] === v)) }),
  createForCollection: async (c, builderFn) => { const rec = await builderFn(ENTRIES); ENTRIES.unshift(rec); return rec; },
  withLockedRecordForCollection: async (c, id, mutatorFn) => {
    const idx = ENTRIES.findIndex((x) => x.id === Number(id));
    if (idx === -1) throw new FakeHttpError(404, 'Không tìm thấy hồ sơ');
    ENTRIES[idx] = await mutatorFn(ENTRIES[idx]);
    return ENTRIES[idx];
  },
  withAppLock: queuedWithAppLock
});
stubModule('lib/httpErrors', { HttpError: FakeHttpError });
stubModule('lib/uploadRateLimiter', (req, res, next) => next());
stubModule('lib/dsmartPriceConfigStore', {
  getRawConfig: async () => ({ host: 'h', port: 1, database: 'd', user: 'u', passwordEnc: 'enc', autoDeleteEnabled: false, autoDeleteHour: 0, autoDeleteMinute: 0, autoApplyHour: 0, autoApplyMinute: 0 }),
  getSanitizedConfig: async () => ({}),
  saveConfig: async (c) => c,
  getAutoDeleteConfig: async () => ({ autoDeleteEnabled: false, autoDeleteHour: 0, autoDeleteMinute: 0 }),
  saveAutoDeleteConfig: async (c) => c,
  getAutoApplyConfig: async () => ({ autoApplyHour: 0, autoApplyMinute: 0 }),
  saveAutoApplyConfig: async (c) => c,
  getExternalApiConfig: async () => ({ externalApiBaseUrl: '', externalApiKey: null }),
  savePriceOperationMode: async () => 'DIRECT_DB',
  saveExternalApiConfig: async (c) => c,
  decryptSecret: (v) => v
});
stubModule('lib/dsmartPriceExternalApiClient', { testExternalApiConnection: async () => ({ ms: 1 }) });
stubModule('lib/dsmartStorePriceConnectionsStore', {
  listSanitized: async () => [], listRaw: async () => [], getRawById: async () => null,
  createStore: async (x) => x, updateStore: async (x) => x, deleteStore: async () => {}, decryptSecret: (v) => v
});
const SYSTEM_LOGS = [];
stubModule('lib/systemLogStore', { insertSystemLog: async (entry) => { SYSTEM_LOGS.push(entry); return entry; } });
const NOTIFY_APPLY_CALLS = [];
stubModule('lib/dsmartPriceNotify', {
  notifyDsmartPriceApplyBatch: async (args) => { NOTIFY_APPLY_CALLS.push(args); },
  notifyDsmartPriceDeleteBatch: async () => {},
  notifyDsmartPriceRetryBatch: async () => {}
});
stubModule('lib/dsmartStoreFanOutRetryStore', { enqueueFailedStores: async () => {}, removeByStoreId: async () => {} });
const ADMIN = { username: 'admin1', name: 'Quản Trị', perms: { admin: true }, active: true };
stubModule('lib/auth', {
  requireAuth: (req, res, next) => { req.user = { username: ADMIN.username, name: ADMIN.name }; req.freshUser = ADMIN; next(); },
  blockIfMustChangePassword: (req, res, next) => next()
});
stubModule('lib/recordViewScope', { hasModuleAccessServer: () => true });

const dsmartRouter = require('../routes/dsmartWholesalePrice');
const express = require('express');
const app = express();
app.use(express.json());
app.use('/', dsmartRouter);

// LỖI ĐÃ VÁ (review độc lập, cùng đợt — MỨC NGHIÊM TRỌNG): withAppLock(`dsmartApplyBatch:...`) CÓ THỂ
// throw thật (hết hạn chờ khoá sp_getapplock, lỗi SQL Server transient) — TRƯỚC KHI vá, 2 lời gọi
// (nhánh flush + nhánh finalize) KHÔNG nằm trong try/catch nào, lọt thành unhandledRejection — Node THẬT
// (lib/errorLogCapture.js) sẽ exit(1) ngay khi bắt được sự kiện này, nghĩa là bug đó đồng nghĩa với CRASH
// TOÀN BỘ TIẾN TRÌNH. Bắt sự kiện này ở ĐÚNG tầng Node thật (không mock) — nếu code đã vá đúng (bọc
// try/catch, trả lỗi qua sendCatchError thay vì để throw lọt ra ngoài), sự kiện này KHÔNG BAO GIỜ nổ.
let unhandledRejectionFired = null;
process.on('unhandledRejection', (err) => { unhandledRejectionFired = err; });

async function main() {
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const apiPost = async (p, body) => {
    const res = await fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    return { status: res.status, body: await res.json() };
  };

  try {
    // ===== Kịch bản: lượt 1 (isFinalBatch:false) ghi xong bình thường, tích luỹ vào accumulator. Lượt 2
    // (isFinalBatch:true, CÓ 1 dòng thật) bắt đầu chạy nhưng bị "giữ chậm" (SLOW_CUST_ID) giữa chừng ghi
    // CSPRICE. TRONG LÚC lượt 2 còn đang treo, gửi 1 lượt FLUSH (rows:[], isFinalBatch:true) CÙNG
    // applyBatchId — đúng kịch bản client gửi khi tưởng lượt 2 đã lỗi (dù thực ra lượt 2 chỉ đang CHẬM,
    // không phải lỗi thật — vẫn là tình huống có thể xảy ra nếu client tự ý huỷ/timeout phía nó trong khi
    // server vẫn đang xử lý). Thả "cần gạt" cho lượt 2 chạy tiếp, đợi cả 2 xong. =====
    SLOW_CUST_ID = 'RACE_SLOW';
    let releaseSlowGate;
    _slowGate = { promise: new Promise((r) => { releaseSlowGate = r; }) };

    const res1 = await apiPost('/apply', { rows: [{ custId: 'RACE_FAST', skuId: 'SK1', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: 'RACE-BATCH', isFinalBatch: false });
    check('Lượt 1 (isFinalBatch:false) ghi xong, chưa gửi gì', res1.status === 200 && NOTIFY_APPLY_CALLS.length === 0, res1);

    // Lượt 2 (CHẬM) — KHÔNG await ngay, để nó "treo" giữa chừng.
    const slowFinalPromise = apiPost('/apply', { rows: [{ custId: 'RACE_SLOW', skuId: 'SK2', price: 2, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: 'RACE-BATCH', isFinalBatch: true });

    // Đợi 1 nhịp ngắn để đảm bảo lượt 2 đã THỰC SỰ bắt đầu chạy và đang treo ở _slowGate (không phải
    // chưa kịp nhận request) trước khi gửi flush.
    await new Promise((r) => setTimeout(r, 30));

    // Lượt FLUSH — gửi trong lúc lượt 2 vẫn đang "treo" (SLOW_CUST_ID chưa được thả), rồi đợi nó xong
    // TRƯỚC KHI thả lượt 2 (đúng thứ tự dễ gây race nhất: flush "tới trước" trong khi final đang xử lý
    // dở, đọc được accumulator CHƯA có dòng của lượt final).
    const flushRes = await apiPost('/apply', { rows: [], applyBatchId: 'RACE-BATCH', isFinalBatch: true });
    check('Lượt flush trả về 200', flushRes.status === 200, flushRes);

    // Giờ mới thả cho lượt 2 (final, chậm) tiếp tục ghi xong.
    releaseSlowGate();
    const res2 = await slowFinalPromise;
    check('Lượt 2 (final, chậm) rốt cuộc vẫn ghi xong thành công (không bị lỗi/mất do khoá)', res2.status === 200 && res2.body.successCount === 1, res2);

    // ===== Khẳng định QUAN TRỌNG NHẤT: dù flush "tới trước" lúc lượt final còn dở dang, nhờ khoá
    // dsmartApplyBatch:<id> nối tiếp 2 lượt này thành ĐÚNG 1 chuỗi tuần tự (không chen được vào nhau) ->
    // CHỈ CÓ ĐÚNG 1 LẦN gửi email/log cho CẢ 3 dòng (RACE_FAST + flush-chốt-sớm HOẶC final-chốt-đủ) — bất
    // kể thứ tự xử lý thật sự giữa flush/final là gì, tổng số lần gửi KHÔNG BAO GIỜ được là 2. =====
    check('TỔNG CỘNG chỉ gửi email/log ĐÚNG 1 LẦN cho cả chuỗi (không bị gửi TRÙNG do race flush/lượt-cuối-chậm)',
      NOTIFY_APPLY_CALLS.length === 1, { notifyCalls: NOTIFY_APPLY_CALLS.length, systemLogs: SYSTEM_LOGS.length });
    check('Nhật Ký Hệ Thống cũng chỉ ghi ĐÚNG 1 dòng (không trùng)', SYSTEM_LOGS.length === 1, SYSTEM_LOGS.length);
    // KHÔNG mất dữ liệu: dù log/email có thể "chốt sớm" (chỉ phản ánh RACE_FAST, qua nhánh flush) hay
    // "chốt đủ" (phản ánh cả RACE_FAST+RACE_SLOW, qua nhánh final) tuỳ đúng thứ tự khoá thật sự xếp hàng,
    // CSPRICE vẫn PHẢI có ĐỦ CẢ 2 dòng — log/email chỉ là audit/thông báo, KHÔNG phải nguồn sự thật ghi dữ
    // liệu (ghi CSPRICE không phụ thuộc gì vào khoá dsmartApplyBatch mới thêm).
    check('CSPRICE vẫn có ĐỦ CẢ 2 dòng đã ghi thật (RACE_FAST + RACE_SLOW), không mất dòng nào do khoá',
      CSPRICE.some((r) => r.CUST_ID === 'RACE_FAST') && CSPRICE.some((r) => r.CUST_ID === 'RACE_SLOW'), CSPRICE);
    check('2 lượt CÙNG applyBatchId (flush + final) có giành khoá ĐÚNG key dsmartApplyBatch:RACE-BATCH',
      APP_LOCK_CALLS.filter((k) => k === 'dsmartApplyBatch:RACE-BATCH').length >= 2, APP_LOCK_CALLS);

    // ===== LỖI ĐÃ VÁ (review độc lập, cùng đợt — MỨC NGHIÊM TRỌNG): withAppLock(`dsmartApplyBatch:...`)
    // throw (giả lập sp_getapplock hết hạn/lỗi SQL transient) ở NHÁNH FLUSH — xác nhận route trả lỗi JSON
    // an toàn (KHÔNG hang, KHÔNG unhandledRejection/crash). =====
    {
      THROW_ON_LOCK_KEY = 'dsmartApplyBatch:THROW-FLUSH';
      // Cần ÍT NHẤT 1 lượt trước đó để accumulator có gì (không thì flush tự no-op SỚM hơn, không chạm
      // tới withAppLock của nhánh flush) — gửi 1 lượt chưa-final trước.
      await apiPost('/apply', { rows: [{ custId: 'THROWF1', skuId: 'SKTF1', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: 'THROW-FLUSH', isFinalBatch: false });
      const throwFlushRes = await apiPost('/apply', { rows: [], applyBatchId: 'THROW-FLUSH', isFinalBatch: true });
      check('withAppLock throw ở NHÁNH FLUSH -> route trả lỗi JSON an toàn (status lỗi, có field "error"), KHÔNG hang/crash',
        throwFlushRes.status >= 400 && typeof throwFlushRes.body?.error === 'string', throwFlushRes);
      THROW_ON_LOCK_KEY = null;
    }

    // ===== LỖI ĐÃ VÁ (review độc lập, cùng đợt — MỨC NGHIÊM TRỌNG): withAppLock(`dsmartApplyBatch:...`)
    // throw ở NHÁNH FINALIZE (có dòng thật, isFinalBatch=true) — xác nhận tương tự. =====
    {
      THROW_ON_LOCK_KEY = 'dsmartApplyBatch:THROW-FINAL';
      const throwFinalRes = await apiPost('/apply', { rows: [{ custId: 'THROWFIN1', skuId: 'SKTFN1', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }], applyBatchId: 'THROW-FINAL', isFinalBatch: true });
      check('withAppLock throw ở NHÁNH FINALIZE -> route trả lỗi JSON an toàn, KHÔNG hang/crash',
        throwFinalRes.status >= 400 && typeof throwFinalRes.body?.error === 'string', throwFinalRes);
      THROW_ON_LOCK_KEY = null;
    }

    // Khẳng định CUỐI CÙNG, quan trọng nhất: server THẬT (không mock process.on) vẫn SỐNG, không hề có
    // unhandledRejection nào nổ ra trong suốt 2 kịch bản throw ở trên — đây chính là bug CONFIRMED mức
    // nghiêm trọng nhất mà review độc lập phát hiện (trước khi vá, cả 2 kịch bản trên sẽ làm nổ sự kiện
    // này và tiến trình thật sẽ tự exit(1)).
    check('KHÔNG có unhandledRejection nào nổ ra trong suốt 2 kịch bản withAppLock throw ở trên (tiến trình thật sẽ KHÔNG bị exit(1)/crash)',
      unhandledRejectionFired === null, unhandledRejectionFired && (unhandledRejectionFired.message || String(unhandledRejectionFired)));

    console.log(`\n${pass} passed, ${fail} failed`);
  } finally {
    server.close();
  }
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
