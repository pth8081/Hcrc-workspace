// tests/test-dsmart-price-notify-retry.js — Test THẬT (không stub lib/dsmartSqlClient.js/lib/
// dsmartStoreFanOutRetryStore.js/lib/dsmartPriceNotify.js như tests/test-dsmart-wholesale-price.js) cho:
//   1. lib/dsmartStoreFanOutRetryStore.js — CRUD hàng đợi tự động thử lại (bảng dbo.DsmartStoreFanOutRetryQueue).
//   2. lib/dsmartSqlClient.js::retryStoreFanOut() — thử lại ĐÚNG 1 thao tác trên ĐÚNG 1 siêu thị.
//   3. jobs/dsmartRetryStoreFanOutQueue.js — xử lý toàn bộ hàng đợi 1 lượt chạy.
//   4. lib/dsmartPriceNotify.js — gửi email thông báo Áp Giá/Xoá Giá thành công (12/2026, theo yêu cầu
//      người dùng "nếu mà khi nào up giá thành công thì nó sẽ gửi email... và có thông báo là siêu thị
//      nào đã được áp giá, siêu thị nào đã được xóa giá").
// Cùng khuôn tests/test-dsmart-store-fanout.js: CHỈ giả lập tầng `mssql` bằng 1 "đa máy chủ" ảo trong bộ
// nhớ (phân biệt theo chữ ký kết nối host:port/database/user) — chạy ĐÚNG mã nguồn thật của mọi lib trên.
//
// Chạy: node server/tests/test-dsmart-price-notify-retry.js
'use strict';
const path = require('path');
const assert = require('assert');
const ExcelJS = require('exceljs');

// readXlsxAttachmentText(attachment) — (12/2026, cùng đợt gắn file Excel đính kèm thay vì liệt kê thẳng
// trong body, xem lib/dsmartPriceNotify.js::buildItemsXlsxAttachment()) đọc lại buffer file Excel đã dựng
// (ExcelJS thật, KHÔNG mock — buildGenericWorkbook() không phụ thuộc gì tới mssql/CSDL) thành 1 chuỗi
// DUY NHẤT (mỗi dòng nối các ô bằng "|") để test có thể tiếp tục khẳng định bằng regex đơn giản như trước
// khi có đính kèm, thay vì so khớp nội dung body (giờ chỉ còn tóm tắt ngắn gọn).
async function readXlsxAttachmentText(attachment) {
  if (!attachment) return '';
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(attachment.content);
  const lines = [];
  wb.worksheets[0].eachRow(row => { lines.push(row.values.slice(1).join('|')); });
  return lines.join('\n');
}

process.env.EMAIL_ENCRYPTION_KEY = 'test-notify-retry-key-khong-dung-production';
process.env.DB_SERVER = 'app-db-host';
process.env.DB_PORT = '1433';
process.env.DB_NAME = 'VPDT_DMS_TEST';
process.env.DB_USER = 'app_user';
process.env.DB_PASSWORD = 'app_pass';

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail ? '\n      ' + JSON.stringify(detail) : '')); }
}
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}
function freshRequire(relPath) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  delete require.cache[full];
  return require(full);
}

// ===== "Đa máy chủ" SQL Server ảo — mỗi chữ ký kết nối là 1 CSDL RIÊNG (app / DSmart16 HO / từng siêu
// thị), đúng khuôn tests/test-dsmart-store-fanout.js. =====
const databases = new Map();
function dbKey(cfg) { return `${cfg.server}:${cfg.port}/${cfg.database}/${cfg.user}`; }
function getOrCreateDb(key) {
  if (!databases.has(key)) {
    databases.set(key, {
      csprice: new Map(), skuDef: new Map(), dsmartPriceDbConfig: null, storeConnections: new Map(),
      appData: new Map(), retryQueue: new Map()
    });
  }
  return databases.get(key);
}
let forceConnectFailFor = null;

function dispatchQuery(db, rawText, params) {
  const t = rawText.replace(/\s+/g, ' ').trim();
  if (/FROM dbo\.SKU_DEF WHERE SKU_ID/i.test(t)) {
    const row = db.skuDef.get(params.skuId);
    return { recordset: row ? [row] : [] };
  }
  if (/UPDATE dbo\.CSPRICE\s/i.test(t) && /SET TYPE = '04'/i.test(t)) {
    const key = `${params.custId}|${params.skuId}`;
    if (!db.csprice.has(key)) return { recordset: [] };
    const row = db.csprice.get(key);
    row.WSPRICE = params.price; row.FR_DATE = params.frDate; row.TO_DATE = params.toDate;
    return { recordset: [{ CUST_ID: params.custId, SKU_ID: params.skuId }] };
  }
  if (/INSERT INTO dbo\.CSPRICE/i.test(t)) {
    const key = `${params.custId}|${params.skuId}`;
    db.csprice.set(key, { CUST_ID: params.custId, SKU_ID: params.skuId, WSPRICE: params.price, FR_DATE: params.frDate, TO_DATE: params.toDate });
    return { recordset: [{ CUST_ID: params.custId, SKU_ID: params.skuId }] };
  }
  if (/DELETE FROM dbo\.CSPRICE/i.test(t)) {
    const key = `${params.kCustId}|${params.kSkuId}`;
    if (!db.csprice.has(key)) return { recordset: [] };
    const row = db.csprice.get(key);
    db.csprice.delete(key);
    return { recordset: [{ CUST_ID: row.CUST_ID }] };
  }
  if (/SELECT 1 AS ok/i.test(t)) return { recordset: [{ ok: 1 }] };

  // ---- CSDL app (db.js): dbo.DsmartPriceDbConfig ----
  if (/FROM dbo\.DsmartPriceDbConfig WHERE Id/i.test(t)) return { recordset: db.dsmartPriceDbConfig ? [db.dsmartPriceDbConfig] : [] };
  if (/INSERT INTO dbo\.DsmartPriceDbConfig/i.test(t)) {
    db.dsmartPriceDbConfig = { Id: params.id, Host: params.host, Port: params.port, DatabaseName: params.database, DbUser: params.dbUser, PasswordEnc: params.passwordEnc, AutoDeleteEnabled: !!params.autoDeleteEnabled, AutoDeleteHour: params.autoDeleteHour, AutoDeleteMinute: params.autoDeleteMinute, UpdatedBy: params.updatedBy };
    return { recordset: [] };
  }

  // ---- CSDL app (db.js): dbo.DsmartStorePriceConnections ----
  if (/SELECT \* FROM dbo\.DsmartStorePriceConnections ORDER BY StoreCode/i.test(t)) {
    return { recordset: [...db.storeConnections.values()].sort((a, b) => a.StoreCode.localeCompare(b.StoreCode)) };
  }
  if (/SELECT Id FROM dbo\.DsmartStorePriceConnections WHERE StoreCode = @code AND Id/i.test(t)) {
    const hit = [...db.storeConnections.values()].find(r => r.StoreCode === params.code && r.Id !== params.id);
    return { recordset: hit ? [{ Id: hit.Id }] : [] };
  }
  if (/SELECT Id FROM dbo\.DsmartStorePriceConnections WHERE StoreCode = @code/i.test(t)) {
    const hit = [...db.storeConnections.values()].find(r => r.StoreCode === params.code);
    return { recordset: hit ? [{ Id: hit.Id }] : [] };
  }
  if (/SELECT \* FROM dbo\.DsmartStorePriceConnections WHERE Id = @id/i.test(t)) {
    const row = db.storeConnections.get(params.id);
    return { recordset: row ? [row] : [] };
  }
  if (/INSERT INTO dbo\.DsmartStorePriceConnections/i.test(t)) {
    db.storeConnections.set(params.id, { Id: params.id, StoreCode: params.storeCode, StoreName: params.storeName, Host: params.host, Port: params.port, DatabaseName: params.database, DbUser: params.dbUser, PasswordEnc: params.passwordEnc, Enabled: true, UpdatedBy: params.updatedBy });
    return { recordset: [] };
  }
  if (/UPDATE dbo\.DsmartStorePriceConnections SET/i.test(t)) {
    const row = db.storeConnections.get(params.id);
    Object.assign(row, { StoreCode: params.storeCode, StoreName: params.storeName, Host: params.host, Port: params.port, DatabaseName: params.database, DbUser: params.dbUser, PasswordEnc: params.passwordEnc, Enabled: !!params.enabled });
    return { recordset: [] };
  }
  if (/DELETE FROM dbo\.DsmartStorePriceConnections WHERE Id/i.test(t)) {
    db.storeConnections.delete(params.id);
    return { recordset: [] };
  }

  // ---- CSDL app (db.js): dbo.AppData (lib/dsmartPriceNotify.js đọc emailConfig) ----
  if (/FROM dbo\.AppData WHERE DataKey/i.test(t)) {
    const value = db.appData.get(params.k);
    return { recordset: value === undefined ? [] : [{ DataValue: value }] };
  }

  // ---- CSDL app (db.js): dbo.DsmartStoreFanOutRetryQueue (lib/dsmartStoreFanOutRetryStore.js) ----
  if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET\s+StoreCode/i.test(t)) {
    const key = `${params.storeId}|${params.custId}|${params.skuId}|${params.action}`;
    const row = db.retryQueue.get(key);
    if (!row) return { recordset: [], rowsAffected: [0] };
    Object.assign(row, { StoreCode: params.storeCode, StoreName: params.storeName, EntryId: params.entryId, PayloadJson: params.payloadJson, LastError: params.lastError });
    row.Attempts += 1;
    return { recordset: [], rowsAffected: [1] };
  }
  if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(t)) {
    const key = `${params.storeId}|${params.custId}|${params.skuId}|${params.action}`;
    db.retryQueue.set(key, { Id: params.id, StoreId: params.storeId, StoreCode: params.storeCode, StoreName: params.storeName, Action: params.action, CustId: params.custId, SkuId: params.skuId, EntryId: params.entryId, PayloadJson: params.payloadJson, Attempts: 1, LastError: params.lastError, CreatedAt: new Date() });
    return { recordset: [], rowsAffected: [1] };
  }
  if (/SELECT \* FROM dbo\.DsmartStoreFanOutRetryQueue ORDER BY CreatedAt/i.test(t)) {
    return { recordset: [...db.retryQueue.values()].sort((a, b) => a.CreatedAt - b.CreatedAt) };
  }
  if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET Attempts = Attempts \+ 1, LastError = @err/i.test(t)) {
    const row = [...db.retryQueue.values()].find(r => r.Id === params.id);
    if (row) { row.Attempts += 1; row.LastError = params.err; }
    return { recordset: [] };
  }
  if (/DELETE FROM dbo\.DsmartStoreFanOutRetryQueue WHERE Id = @id/i.test(t)) {
    for (const [k, v] of db.retryQueue) if (v.Id === params.id) db.retryQueue.delete(k);
    return { recordset: [] };
  }
  if (/DELETE FROM dbo\.DsmartStoreFanOutRetryQueue WHERE StoreId = @storeId/i.test(t)) {
    for (const [k, v] of db.retryQueue) if (v.StoreId === params.storeId) db.retryQueue.delete(k);
    return { recordset: [] };
  }
  throw new Error('Fake mssql: câu SQL không được hỗ trợ trong test — ' + t.slice(0, 200));
}

class FakeRequest {
  constructor(db) { this.db = db; this.params = {}; }
  input(name, _type, value) { this.params[name] = value; return this; }
  async query(text) { return dispatchQuery(this.db, text, this.params); }
}
class FakeTransaction {
  constructor(pool) { this.pool = pool; }
  async begin() {}
  async commit() {}
  async rollback() {}
  request() { return new FakeRequest(this.pool.db); }
}
class FakeConnectionPool {
  constructor(cfg) { this.cfg = cfg; this.key = dbKey(cfg); this.db = getOrCreateDb(this.key); }
  async connect() {
    if (forceConnectFailFor === this.key) throw new Error('Simulated: mất kết nối mạng');
    return this;
  }
  request() { return new FakeRequest(this.db); }
  async close() {}
}
const fakeMssql = {
  ConnectionPool: FakeConnectionPool, Transaction: FakeTransaction,
  NVarChar: (n) => `NVarChar(${n})`, Int: 'Int', BigInt: 'BigInt', Bit: 'Bit',
  Decimal: (p, s) => `Decimal(${p},${s})`, DateTime: 'DateTime', MAX: -1
};
{
  const mssqlRealPath = require.resolve('mssql');
  require.cache[mssqlRealPath] = { id: mssqlRealPath, filename: mssqlRealPath, path: path.dirname(mssqlRealPath), loaded: true, exports: fakeMssql, children: [], paths: [] };
}

// ===== lib/mailer.js — KHÔNG gửi SMTP thật, chỉ ghi lại lời gọi để test xác nhận nội dung email =====
let SENT_MAILS = [];
let forceSendMailError = false;
stubModule('lib/mailer', {
  sendMail: async ({ to, subject, text, html, attachments }) => {
    if (forceSendMailError) throw new Error('Mô phỏng gửi SMTP thất bại');
    SENT_MAILS.push({ to, subject, text, html, attachments });
    return { sent: to, failed: [], simulated: false, host: 'fake-smtp' };
  },
  resolveEncryption: () => 'STARTTLS', resolveGraphOption: () => null, resolveEwsOption: () => null
});

let SYSTEM_LOGS = [];
stubModule('lib/systemLogStore', { insertSystemLog: async (entry) => { SYSTEM_LOGS.push(entry); return entry; } });

// ===== lib/recordStore.js — mirror nội bộ dbo.DsmartWholesalePriceEntries (12/2026, kiểm tra lại đủ
// điều kiện trước khi thử lại — xem revalidateQueueItem(), jobs/dsmartRetryStoreFanOutQueue.js). Stub
// đơn giản bằng mảng trong bộ nhớ (đúng khuôn tests/test-dsmart-wholesale-price.js) — KHÔNG phải trọng
// tâm test ở file này (logic mirror thật đã test riêng ở test-dsmart-wholesale-price.js). =====
let ENTRIES = [];
let forceEntriesReadError = false;
// APPLY_LOGS (12/2026, "Báo Cáo"/"Lịch Sử Thao Tác" phải hiện đợt tự đồng bộ bổ sung — xem
// recordDsmartPriceRetrySuccessLog(), jobs/dsmartRetryStoreFanOutQueue.js) — mirror ĐƠN GIẢN
// dbo.DsmartPriceApplyLogs bằng mảng trong bộ nhớ, cùng khuôn ENTRIES ở trên.
let APPLY_LOGS = [];
stubModule('lib/recordStore', {
  queryDedicatedRecords: async (c, { where = {} } = {}) => {
    if (forceEntriesReadError) throw new Error('Mô phỏng lỗi đọc mirror (giả lập)');
    return { items: (c === 'dsmartWholesalePriceEntries' ? ENTRIES : []).filter(e => Object.entries(where).every(([k, v]) => e[k.charAt(0).toLowerCase() + k.slice(1)] === v)) };
  },
  // withLockedRecordForCollection()/createForCollection() (12/2026) — bản giả lập ĐƠN GIẢN (không cần
  // mô phỏng khoá thật — chỉ 1 "tiến trình" duy nhất trong test này) — ĐỦ để test đúng logic
  // markEntryStoreFixedByRetry()/recordDsmartPriceRetrySuccessLog() gọi đúng hàm, đúng dữ liệu.
  withLockedRecordForCollection: async (c, id, mutatorFn) => {
    if (c !== 'dsmartWholesalePriceEntries') return null;
    const idx = ENTRIES.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error('Không tìm thấy hồ sơ (giả lập)');
    ENTRIES[idx] = await mutatorFn(ENTRIES[idx]);
    return ENTRIES[idx];
  },
  createForCollection: async (c, builderFn) => {
    if (c !== 'dsmartPriceApplyLogs') return null;
    const rec = await builderFn(APPLY_LOGS);
    APPLY_LOGS.unshift(rec);
    return rec;
  }
});

async function main() {
  freshRequire('db');
  const dsmartPriceConfigStore = freshRequire('lib/dsmartPriceConfigStore');
  const storeConnStore = freshRequire('lib/dsmartStorePriceConnectionsStore');
  const dsmartSqlClient = freshRequire('lib/dsmartSqlClient');
  const retryQueueStore = freshRequire('lib/dsmartStoreFanOutRetryStore');
  const dsmartPriceNotify = freshRequire('lib/dsmartPriceNotify');

  await dsmartPriceConfigStore.saveConfig({
    host: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price', password: 'ho-pass',
    autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0
  }, 'tester');
  const skuRow = { PICEUNIT: 'BO ', UNITCONV: 1, TAX_CODE: 'T5' };
  getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' })).skuDef.set('SKU01', skuRow);

  const store1 = await storeConnStore.createStore({ storeCode: 'ST01', storeName: 'Siêu Thị 1', host: 'st01-host', port: 1433, database: 'ST01DB', user: 'st01user', password: 'st01pass' }, 'tester');
  getOrCreateDb(dbKey({ server: 'st01-host', port: 1433, database: 'ST01DB', user: 'st01user' })).skuDef.set('SKU01', skuRow);

  // ===================== 1. lib/dsmartStoreFanOutRetryStore.js — CRUD cơ bản =====================
  {
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'C1', skuId: 'S1', entryId: 111, payload: { price: 10 }, error: 'Mất mạng' });
    const items = await retryQueueStore.listAll();
    check('enqueue(): tạo mới 1 dòng hàng đợi', items.length === 1 && items[0].storeId === store1.id && items[0].action === 'APPLY' && items[0].attempts === 1, items);

    // Lỗi LẶP LẠI cho CÙNG store+custId+skuId+action -> UPDATE ĐÈ (không tạo dòng thứ 2), Attempts tăng lên.
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'C1', skuId: 'S1', entryId: 111, payload: { price: 10 }, error: 'Vẫn mất mạng' });
    const itemsAfter = await retryQueueStore.listAll();
    check('enqueue(): lỗi lặp lại CÙNG tổ hợp -> UPDATE ĐÈ, không tạo dòng thứ 2', itemsAfter.length === 1 && itemsAfter[0].attempts === 2 && itemsAfter[0].lastError === 'Vẫn mất mạng', itemsAfter);

    await retryQueueStore.removeById(itemsAfter[0].id);
    check('removeById(): xoá đúng dòng', (await retryQueueStore.listAll()).length === 0);
  }

  // ===================== 2. enqueueFailedStores() — chỉ enqueue đúng siêu thị ok=false =====================
  {
    await retryQueueStore.enqueueFailedStores({
      action: 'DELETE', entryId: 222, custId: 'C2', skuId: 'S2', payload: { dsmartKey: { custId: 'C2', skuId: 'S2' } },
      storeResults: [
        { storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', ok: false, error: 'Mất mạng' },
        { storeId: 9999, storeCode: 'ST02', storeName: 'Siêu Thị 2', ok: true }
      ]
    });
    const items = await retryQueueStore.listAll();
    check('enqueueFailedStores(): CHỈ enqueue siêu thị ok=false (bỏ qua ok=true)', items.length === 1 && items[0].storeId === store1.id && items[0].action === 'DELETE', items);
    await retryQueueStore.removeById(items[0].id);
  }

  // LỖI ĐÃ VÁ (12/2026, phát hiện qua agent review độc lập) — storeId="UNMAPPED:<storeCode>" (CHUỖI, xem
  // mapApiStoreResults()/lib/dsmartSqlClient.js, chế độ "🌐 Theo API" khi đối tác trả về 1 storeCode KHÔNG
  // khớp danh mục đã khai báo) từng khiến enqueue() ném lỗi (cột StoreId là BigInt, không nhận chuỗi) —
  // lỗi đó bị try/catch của enqueueFailedStores() nuốt im lặng, nên siêu thị đó VĨNH VIỄN không được thử
  // lại mà không ai biết. Nay enqueueFailedStores() tự lọc bỏ ĐÚNG entry này TRƯỚC khi gọi enqueue() (không
  // đụng tới SQL/BigInt thật) — xác nhận: (a) KHÔNG văng lỗi ra ngoài (vẫn đúng tinh thần cũ), (b) entry
  // hợp lệ (storeId số) CÙNG lượt vẫn được enqueue bình thường, (c) đúng entry UNMAPPED KHÔNG xuất hiện
  // trong hàng đợi.
  {
    let threwUnmapped = null;
    try {
      await retryQueueStore.enqueueFailedStores({
        action: 'APPLY', entryId: 223, custId: 'C3', skuId: 'S3', payload: { custId: 'C3', skuId: 'S3', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' },
        storeResults: [
          { storeId: 'UNMAPPED:ST-LA', storeCode: 'ST-LA', storeName: 'Siêu Thị Lạ Chưa Khai Báo', ok: false, error: 'Mất mạng' },
          { storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', ok: false, error: 'Mất mạng' }
        ]
      });
    } catch (err) { threwUnmapped = err; }
    check('enqueueFailedStores(): storeId="UNMAPPED:..." (CHUỖI) -> KHÔNG văng lỗi ra ngoài', threwUnmapped === null, threwUnmapped);
    const itemsAfterUnmapped = await retryQueueStore.listAll();
    check('enqueueFailedStores(): entry UNMAPPED KHÔNG được đưa vào hàng đợi (storeId không phải số, cột StoreId là BigInt)', !itemsAfterUnmapped.some(it => it.storeCode === 'ST-LA'), itemsAfterUnmapped);
    check('enqueueFailedStores(): entry HỢP LỆ (storeId số) CÙNG lượt vẫn được enqueue bình thường', itemsAfterUnmapped.length === 1 && itemsAfterUnmapped[0].storeId === store1.id && itemsAfterUnmapped[0].action === 'APPLY', itemsAfterUnmapped);
    await retryQueueStore.removeById(itemsAfterUnmapped[0].id);
  }

  // ===================== 3. retryStoreFanOut() — thử lại ĐÚNG 1 thao tác trên ĐÚNG 1 siêu thị =====================
  {
    const result = await dsmartSqlClient.retryStoreFanOut(store1.id, 'APPLY', { custId: 'CRETRY1', skuId: 'SKU01', price: 500, frDate: '2026-01-01', toDate: '2026-12-31' });
    check('retryStoreFanOut(APPLY): thành công, trả đúng storeCode', result.skipped === false && result.storeCode === 'ST01', result);
    const stDb = getOrCreateDb(dbKey({ server: 'st01-host', port: 1433, database: 'ST01DB', user: 'st01user' }));
    check('retryStoreFanOut(APPLY): ghi THẬT xuống CSPRICE của siêu thị', stDb.csprice.has('CRETRY1|SKU01') && stDb.csprice.get('CRETRY1|SKU01').WSPRICE === 500);

    const delResult = await dsmartSqlClient.retryStoreFanOut(store1.id, 'DELETE', { dsmartKey: { custId: 'CRETRY1', skuId: 'SKU01' } });
    check('retryStoreFanOut(DELETE): thành công, xoá THẬT khỏi CSPRICE siêu thị', delResult.skipped === false && !stDb.csprice.has('CRETRY1|SKU01'));

    const skippedResult = await dsmartSqlClient.retryStoreFanOut(888888, 'APPLY', { custId: 'X', skuId: 'Y', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' });
    check('retryStoreFanOut(): siêu thị không tồn tại -> skipped=true, reason=store-deleted', skippedResult.skipped === true && skippedResult.reason === 'store-deleted', skippedResult);

    const store2 = await storeConnStore.createStore({ storeCode: 'ST02', storeName: 'Siêu Thị 2 (Tắt)', host: 'st02-host', port: 1433, database: 'ST02DB', user: 'st02user', password: 'pass2' }, 'tester');
    await storeConnStore.updateStore(store2.id, { storeCode: 'ST02', storeName: 'Siêu Thị 2 (Tắt)', host: 'st02-host', port: 1433, database: 'ST02DB', user: 'st02user', enabled: false }, 'tester');
    const disabledResult = await dsmartSqlClient.retryStoreFanOut(store2.id, 'APPLY', { custId: 'X', skuId: 'Y', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' });
    check('retryStoreFanOut(): siêu thị đã TẮT -> skipped=true, reason=store-disabled', disabledResult.skipped === true && disabledResult.reason === 'store-disabled', disabledResult);
  }

  // ===================== 4. jobs/dsmartRetryStoreFanOutQueue.js — xử lý toàn bộ hàng đợi 1 lượt =====================
  {
    const { runDsmartRetryStoreFanOutQueue } = freshRequire('jobs/dsmartRetryStoreFanOutQueue');
    getOrCreateDb(dbKey({ server: 'app-db-host', port: 1433, database: 'VPDT_DMS_TEST', user: 'app_user' })).appData.set('emailConfig', JSON.stringify({ enabled: true, dsmartPriceNotifyEmails: ['it@hcrc.vn'] }));
    SENT_MAILS = []; SYSTEM_LOGS = [];
    // Mirror ENTRIES (12/2026, kiểm tra lại đủ điều kiện trước khi thử) — CJOB1/CJOB3 phải còn ACTIVE để
    // job chịu thử (xem revalidateQueueItem()); CJOB2 (DELETE) không cần entry nào trong mirror.
    // history/storeResults của CJOB1 (12/2026, "Báo Cáo"/"2. Quản Lý Giá Đã Hết Hạn" phải cập nhật lại
    // SAU KHI retry thành công — xem markEntryStoreFixedByRetry()) — ST01 (store1.id) BAN ĐẦU ghi lỗi
    // (đúng ảnh chụp thật lúc lỗi mạng), 1 siêu thị KHÁC (ST99, KHÔNG liên quan tới lượt retry này) vẫn
    // ok=true từ đầu — assertion bên dưới phải xác nhận CHỈ ST01 được cập nhật, ST99 giữ nguyên.
    APPLY_LOGS = [];
    ENTRIES = [
      { id: 1, custId: 'CJOB1', skuId: 'SKU01', price: 100, frDate: '2026-01-01', toDate: '2026-12-31', status: 'ACTIVE',
        history: [{ action: 'INSERT', at: '2026-01-01T00:00:00.000Z', storeResults: [
          { storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', ok: false, error: 'Mất mạng (giả lập lần đầu)' },
          { storeId: 99, storeCode: 'ST99', storeName: 'Siêu Thị 99', ok: true }
        ] }] },
      { id: 3, custId: 'CJOB3', skuId: 'SKU01', price: 1, frDate: '2026-01-01', toDate: '2026-12-31', status: 'ACTIVE' }
    ];

    // Dòng 1: sẽ THÀNH CÔNG (siêu thị ST01 đang bật, kết nối tốt).
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'CJOB1', skuId: 'SKU01', entryId: 1, payload: { custId: 'CJOB1', skuId: 'SKU01', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'Mất mạng (giả lập lần đầu)' });
    // Dòng 2: VẪN LỖI (buộc kết nối thất bại cho store1 lần kế tiếp).
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'DELETE', custId: 'CJOB2', skuId: 'SKU01', entryId: 2, payload: { dsmartKey: { custId: 'CJOB2', skuId: 'SKU01' } }, error: 'Mất mạng (giả lập lần đầu)' });
    // Dòng 3: siêu thị đã bị XOÁ trong lúc chờ -> job phải tự dọn, không lỗi.
    await retryQueueStore.enqueue({ storeId: 777777, storeCode: 'STGHOST', storeName: 'Siêu Thị Ma', action: 'APPLY', custId: 'CJOB3', skuId: 'SKU01', entryId: 3, payload: { custId: 'CJOB3', skuId: 'SKU01', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'x' });

    const beforeItems = await retryQueueStore.listAll();
    assert.strictEqual(beforeItems.length, 3, 'tiền đề: phải có đúng 3 dòng trong hàng đợi trước khi job chạy');

    // Ép dòng 2 (DELETE CJOB2) thất bại thật: payload dsmartKey trỏ tới 1 cặp CHƯA từng có ở ST01 -> deletePriceOnPool
    // trả alreadyGone (KHÔNG lỗi) — vậy để test "vẫn lỗi" thật sự, ép forceConnectFailFor cho đúng chữ ký ST01
    // SAU KHI dòng 1 (APPLY) đã chạy xong (job xử lý tuần tự theo thứ tự enqueue — dòng 1 trước dòng 2).
    // Đơn giản hơn: patch tạm thời getRawById để dòng 2 gặp lỗi SQL thật — ở đây dùng cách trực tiếp: tạm
    // đổi payload dsmartKey thành dạng thiếu trường (ném DsmartSqlError thật từ buildNaturalKeyWhere()).
    const queueNow = await retryQueueStore.listAll();
    const row2 = queueNow.find(it => it.custId === 'CJOB2');
    await retryQueueStore.enqueue({ storeId: row2.storeId, storeCode: row2.storeCode, storeName: row2.storeName, action: 'DELETE', custId: 'CJOB2', skuId: 'SKU01', entryId: 2, payload: { dsmartKey: null }, error: 'reset payload lỗi để ép lỗi thật' });

    const result = await runDsmartRetryStoreFanOutQueue();
    check('job: tổng kết đúng 1 thành công, 1 vẫn lỗi, 1 bỏ qua (siêu thị đã xoá)', result.succeededCount === 1 && result.failedCount === 1 && result.skippedCount === 1, result);

    const afterItems = await retryQueueStore.listAll();
    check('job: chỉ CÒN LẠI đúng dòng vẫn lỗi (CJOB2) trong hàng đợi', afterItems.length === 1 && afterItems[0].custId === 'CJOB2' && afterItems[0].attempts >= 2, afterItems);

    const attText4 = await readXlsxAttachmentText(SENT_MAILS[0]?.attachments?.[0]);
    check('job: đã gửi email thông báo đồng bộ bổ sung thành công (CJOB1), kèm file Excel liệt kê đúng siêu thị/mã', SENT_MAILS.length === 1 && /CJOB1/.test(attText4) && /ST01/.test(attText4), { text: SENT_MAILS[0]?.text, attText4 });
    check('job: ghi System Log đúng nội dung thành công/lỗi/bỏ qua', SYSTEM_LOGS.some(l => l.actionType === 'RETRY_DSMART_STORE_FANOUT' && /1 thành công/.test(l.description) && /1 vẫn lỗi/.test(l.description) && /1 bỏ qua/.test(l.description)), SYSTEM_LOGS);

    // 12/2026: retry thành công (CJOB1/ST01) phải tự cập nhật lại entry.history.storeResults (để "2. Quản
    // Lý Giá Đã Hết Hạn" không còn hiện ST01 là lỗi nữa) — xem markEntryStoreFixedByRetry().
    const entry1After = ENTRIES.find(e => e.id === 1);
    const lastHistory1 = entry1After?.history?.[entry1After.history.length - 1];
    const st01Result = lastHistory1?.storeResults?.find(sr => sr.storeId === store1.id);
    const st99Result = lastHistory1?.storeResults?.find(sr => sr.storeId === 99);
    check('job: retry thành công -> entry.history.storeResults của ST01 (CJOB1) chuyển sang ok=true, có dấu thời gian fixedByAutoRetryAt', st01Result?.ok === true && typeof st01Result?.fixedByAutoRetryAt === 'string', lastHistory1);
    check('job: retry thành công -> storeResults của ST99 (KHÔNG liên quan tới lượt retry) giữ NGUYÊN, không bị đụng vào', st99Result?.ok === true && !st99Result?.fixedByAutoRetryAt, lastHistory1);

    // 12/2026: phải ghi 1 dòng MỚI vào Báo Cáo (dsmartPriceApplyLogs, sourceAction='AUTO_RETRY') — KHÔNG
    // sửa lại số liệu lịch sử cũ (lịch sử là nhật ký, không sửa lại) — xem recordDsmartPriceRetrySuccessLog().
    check('job: retry thành công -> ghi ĐÚNG 1 dòng MỚI vào Báo Cáo (sourceAction=AUTO_RETRY), KHÔNG sửa lại số liệu cũ', APPLY_LOGS.length === 1 && APPLY_LOGS[0].sourceAction === 'AUTO_RETRY' && APPLY_LOGS[0].totalRows === 1 && APPLY_LOGS[0].successCount === 1 && APPLY_LOGS[0].storeTotalCount === 1 && APPLY_LOGS[0].storeDoneCount === 1, APPLY_LOGS);
    check('job: dòng Báo Cáo mới nêu đúng Mã Khách B2B/Mã Sản Phẩm/siêu thị đã tự đồng bộ bổ sung', Array.isArray(APPLY_LOGS[0]?.retryItems) && APPLY_LOGS[0].retryItems.length === 1 && APPLY_LOGS[0].retryItems[0].custId === 'CJOB1' && APPLY_LOGS[0].retryItems[0].skuId === 'SKU01' && APPLY_LOGS[0].retryItems[0].storeCode === 'ST01', APPLY_LOGS[0]?.retryItems);

    await retryQueueStore.removeById(afterItems[0].id); // dọn sạch cho khối test sau
    ENTRIES = [];
    APPLY_LOGS = [];
  }

  // ===================== 4a. Không có dòng nào thành công (chỉ lỗi/bỏ qua) -> KHÔNG ghi gì vào Báo Cáo =====================
  {
    const { runDsmartRetryStoreFanOutQueue } = freshRequire('jobs/dsmartRetryStoreFanOutQueue');
    getOrCreateDb(dbKey({ server: 'app-db-host', port: 1433, database: 'VPDT_DMS_TEST', user: 'app_user' })).appData.set('emailConfig', JSON.stringify({ enabled: true, dsmartPriceNotifyEmails: ['it@hcrc.vn'] }));
    SENT_MAILS = []; SYSTEM_LOGS = []; APPLY_LOGS = [];
    ENTRIES = [];
    // Chỉ 1 dòng, trỏ tới siêu thị đã bị xoá -> job sẽ "bỏ qua" (skipped), không có dòng nào "thành công".
    await retryQueueStore.enqueue({ storeId: 888888, storeCode: 'STGHOST2', storeName: 'Siêu Thị Ma 2', action: 'APPLY', custId: 'CJOB4', skuId: 'SKU01', entryId: 4, payload: { custId: 'CJOB4', skuId: 'SKU01', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'x' });
    await runDsmartRetryStoreFanOutQueue();
    check('job: KHÔNG có dòng nào thành công (chỉ bỏ qua) -> KHÔNG gửi email, KHÔNG ghi gì vào Báo Cáo', SENT_MAILS.length === 0 && APPLY_LOGS.length === 0, { SENT_MAILS, APPLY_LOGS });
  }

  // ===================== 4b. Kiểm tra lại đủ điều kiện TRƯỚC khi thử lại (12/2026, người dùng: "Bạn cần
  // kiểm tra lại trước khi xóa đủ điều kiện... mã hàng, mã nhà cung cấp đúng thì mới xóa, cũng như là
  // update giá mới mất mạng vậy") =====================
  {
    const { runDsmartRetryStoreFanOutQueue } = freshRequire('jobs/dsmartRetryStoreFanOutQueue');
    getOrCreateDb(dbKey({ server: 'app-db-host', port: 1433, database: 'VPDT_DMS_TEST', user: 'app_user' })).appData.set('emailConfig', JSON.stringify({ enabled: true, dsmartPriceNotifyEmails: ['it@hcrc.vn'] }));
    const stDb = getOrCreateDb(dbKey({ server: 'st01-host', port: 1433, database: 'ST01DB', user: 'st01user' }));

    // --- Kịch bản 1: APPLY lỗi thời (entry tham chiếu ĐÃ BỊ XOÁ trong lúc chờ) -> job phải BỎ, KHÔNG ghi
    // giá cũ xuống siêu thị. ---
    SENT_MAILS = []; SYSTEM_LOGS = []; stDb.csprice.clear();
    ENTRIES = [{ id: 501, custId: 'STALE1', skuId: 'SKU01', price: 999, frDate: '2026-01-01', toDate: '2026-12-31', status: 'DELETED' }];
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'STALE1', skuId: 'SKU01', entryId: 501, payload: { custId: 'STALE1', skuId: 'SKU01', price: 999, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'Mất mạng' });
    let result = await runDsmartRetryStoreFanOutQueue();
    check('APPLY lỗi thời (entry đã bị xoá) -> job BỎ, không ghi gì xuống siêu thị', result.staleCount === 1 && result.succeededCount === 0, result);
    check('APPLY lỗi thời -> CSPRICE siêu thị KHÔNG có dòng giá cũ', !stDb.csprice.has('STALE1|SKU01'));
    check('APPLY lỗi thời -> hàng đợi đã được dọn sạch', (await retryQueueStore.listAll()).length === 0);

    // --- Kịch bản 2: APPLY entry CÒN ACTIVE nhưng giá đã bị SỬA (cao hơn) từ lúc enqueue -> job phải ghi
    // giá MỚI NHẤT, không phải giá cũ đông cứng trong payload lúc đầu. ---
    SENT_MAILS = []; SYSTEM_LOGS = []; stDb.csprice.clear();
    ENTRIES = [{ id: 502, custId: 'FRESH1', skuId: 'SKU01', price: 500, frDate: '2026-02-01', toDate: '2026-11-30', status: 'ACTIVE' }];
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'FRESH1', skuId: 'SKU01', entryId: 502, payload: { custId: 'FRESH1', skuId: 'SKU01', price: 100, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'Mất mạng' });
    result = await runDsmartRetryStoreFanOutQueue();
    check('APPLY entry còn ACTIVE (giá đã Sửa) -> thành công, dùng giá MỚI NHẤT (500) chứ không phải giá đông cứng (100)', result.succeededCount === 1 && stDb.csprice.get('FRESH1|SKU01')?.WSPRICE === 500, stDb.csprice.get('FRESH1|SKU01'));

    // --- Kịch bản 3: DELETE lỗi thời (đã có 1 dòng giá MỚI đang ACTIVE cho ĐÚNG cặp này, VD người dùng
    // "Thêm Giá Mới" lại sau khi lượt xoá bị lỗi mạng) -> job phải BỎ, KHÔNG xoá nhầm dòng giá mới. ---
    SENT_MAILS = []; SYSTEM_LOGS = []; stDb.csprice.clear();
    stDb.csprice.set('REUSED1|SKU01', { CUST_ID: 'REUSED1', SKU_ID: 'SKU01', WSPRICE: 777, FR_DATE: '2026-03-01', TO_DATE: '2026-09-30' }); // dòng giá MỚI đã có thật tại siêu thị
    ENTRIES = [{ id: 504, custId: 'REUSED1', skuId: 'SKU01', price: 777, frDate: '2026-03-01', toDate: '2026-09-30', status: 'ACTIVE' }]; // entry MỚI (khác entryId) đang ACTIVE cho đúng cặp
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'DELETE', custId: 'REUSED1', skuId: 'SKU01', entryId: 503, payload: { dsmartKey: { custId: 'REUSED1', skuId: 'SKU01' } }, error: 'Mất mạng' });
    result = await runDsmartRetryStoreFanOutQueue();
    check('DELETE lỗi thời (đã có dòng giá MỚI ACTIVE cho cùng cặp) -> job BỎ, KHÔNG xoá nhầm dữ liệu mới', result.staleCount === 1 && result.succeededCount === 0, result);
    check('DELETE lỗi thời -> dòng giá MỚI tại siêu thị VẪN CÒN NGUYÊN (không bị xoá nhầm)', stDb.csprice.has('REUSED1|SKU01') && stDb.csprice.get('REUSED1|SKU01').WSPRICE === 777);

    // --- Kịch bản 4: không đọc được mirror để kiểm tra lại -> DỪNG CẢ LƯỢT, không thử mù theo payload cũ. ---
    SENT_MAILS = []; SYSTEM_LOGS = [];
    await retryQueueStore.enqueue({ storeId: store1.id, storeCode: 'ST01', storeName: 'Siêu Thị 1', action: 'APPLY', custId: 'READERR1', skuId: 'SKU01', entryId: 505, payload: { custId: 'READERR1', skuId: 'SKU01', price: 1, frDate: '2026-01-01', toDate: '2026-12-31' }, error: 'x' });
    forceEntriesReadError = true;
    result = await runDsmartRetryStoreFanOutQueue();
    forceEntriesReadError = false;
    check('Không đọc được mirror -> job DỪNG cả lượt (skipped=true), KHÔNG thử mù', result.skipped === true && result.reason === 'entries-read-error', result);
    check('Không đọc được mirror -> hàng đợi GIỮ NGUYÊN (chưa xử lý gì)', (await retryQueueStore.listAll()).length === 1);
    await retryQueueStore.removeById((await retryQueueStore.listAll())[0].id);
    ENTRIES = [];
  }

  // ===================== 5. lib/dsmartPriceNotify.js — gửi email thông báo Áp Giá/Xoá Giá =====================
  const appDb = getOrCreateDb(dbKey({ server: 'app-db-host', port: 1433, database: 'VPDT_DMS_TEST', user: 'app_user' }));
  {
    appDb.appData.set('emailConfig', JSON.stringify({})); // CHƯA cấu hình email nhận nào
    SENT_MAILS = []; SYSTEM_LOGS = [];
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: 'it1', items: [{ custId: 'C1', skuId: 'S1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [], storeFanOutError: null }] });
    check('notifyDsmartPriceApplyBatch(): CHƯA cấu hình email nhận -> KHÔNG gửi gì, KHÔNG ghi log (tắt mặc định)', SENT_MAILS.length === 0 && SYSTEM_LOGS.length === 0, { SENT_MAILS, SYSTEM_LOGS });
  }
  {
    appDb.appData.set('emailConfig', JSON.stringify({ enabled: true, dsmartPriceNotifyEmails: ['it@hcrc.vn', 'qldh@hcrc.vn'] }));
    SENT_MAILS = []; SYSTEM_LOGS = [];
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({
      mode: 'MANUAL', actor: 'it1', items: [
        { custId: 'C1', skuId: 'S1', price: 1000, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [{ storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 1', ok: true }, { storeId: 2, storeCode: 'ST02', storeName: 'Siêu Thị 2', ok: false, error: 'Mất mạng' }], storeFanOutError: null }
      ]
    });
    check('notifyDsmartPriceApplyBatch(): đã cấu hình email -> gửi tới ĐÚNG danh sách cấu hình', SENT_MAILS.length === 1 && JSON.stringify(SENT_MAILS[0].to) === JSON.stringify(['it@hcrc.vn', 'qldh@hcrc.vn']), SENT_MAILS);
    check('notifyDsmartPriceApplyBatch(): có đính kèm file Excel', SENT_MAILS[0].attachments?.length === 1 && /\.xlsx$/.test(SENT_MAILS[0].attachments[0].filename), SENT_MAILS[0].attachments);
    const attText392 = await readXlsxAttachmentText(SENT_MAILS[0].attachments?.[0]);
    check('notifyDsmartPriceApplyBatch(): file đính kèm nêu rõ siêu thị nào OK/siêu thị nào đang chờ thử lại', /ST01/.test(attText392) && /ST02/.test(attText392) && /chờ kết nối lại/.test(attText392), attText392);
    check('notifyDsmartPriceApplyBatch(): body có cảnh báo tóm tắt "có siêu thị lỗi mạng, đang tự thử lại" (không cần mở file mới thấy)', /lỗi mạng/.test(SENT_MAILS[0].text) && /thử lại/.test(SENT_MAILS[0].text), SENT_MAILS[0].text);
    // (ST01 OK + ST02 lỗi ở trên — cả 2 PHẢI xuất hiện rõ tên trong file đính kèm, không chỉ số lượng)
    check('notifyDsmartPriceApplyBatch(): subject nêu đúng Mã Khách B2B/Mã Sản Phẩm khi chỉ 1 mục', /C1\/S1/.test(SENT_MAILS[0].subject), SENT_MAILS[0].subject);
    check('notifyDsmartPriceApplyBatch(): ghi System Log SUCCESS', SYSTEM_LOGS.some(l => l.actionType === 'NOTIFY_DSMART_PRICE_APPLIED' && l.status === 'SUCCESS'), SYSTEM_LOGS);
  }
  {
    // notifyDsmartPriceApplyBatch() CẢNH BÁO TÓM TẮT "không áp dụng cho siêu thị nào" NGAY TRONG BODY
    // (12/2026, trả lời THẲNG câu hỏi người dùng thật đã hỏi kèm ảnh email: "tại sao nó lại không áp dụng
    // ở các siêu thị nào, hay do người chọn à?" — xem buildStoreAnomalySummaryLines(),
    // lib/dsmartPriceNotify.js) — không cần mở file đính kèm mới thấy có mục bất thường.
    SENT_MAILS = []; SYSTEM_LOGS = [];
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({
      mode: 'MANUAL', actor: 'BL1646', items: [
        { custId: 'C1', skuId: 'S1', price: 100, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [], storeFanOutError: null },
        { custId: 'C2', skuId: 'S2', price: 200, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [{ storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 1', ok: true }], storeFanOutError: null }
      ]
    });
    check('notifyDsmartPriceApplyBatch(): body cảnh báo RÕ "không đồng bộ xuống siêu thị nào" cho ĐÚNG mục bị (C1/S1), KHÔNG lẫn mục bình thường (C2/S2)', /KHÔNG đồng bộ xuống bất kỳ siêu thị nào/.test(SENT_MAILS[0].text) && /C1\/S1/.test(SENT_MAILS[0].text) && !/C2\/S2/.test(SENT_MAILS[0].text), SENT_MAILS[0].text);
    check('notifyDsmartPriceApplyBatch(): body nêu rõ đây là do người thao tác tự bỏ chọn, không phải lỗi hệ thống', /BỎ CHỌN/.test(SENT_MAILS[0].text) && /không phải lỗi hệ thống/.test(SENT_MAILS[0].text), SENT_MAILS[0].text);
  }
  {
    SENT_MAILS = []; SYSTEM_LOGS = [];
    await dsmartPriceNotify.notifyDsmartPriceDeleteBatch({ mode: 'AUTO', actor: null, items: [{ custId: 'C9', skuId: 'S9', storeResults: [], storeFanOutError: null }] });
    check('notifyDsmartPriceDeleteBatch(): gửi email xoá giá, nêu rõ "tự động" khi mode=AUTO', SENT_MAILS.length === 1 && /tự động/.test(SENT_MAILS[0].text), SENT_MAILS[0]);
    check('notifyDsmartPriceDeleteBatch(): subject chứa đúng C9/S9', /C9\/S9/.test(SENT_MAILS[0].subject), SENT_MAILS[0].subject);
  }
  {
    // Gửi SMTP thất bại -> KHÔNG ném lỗi ra ngoài (không chặn job/route gọi nó), ghi WARNING.
    SENT_MAILS = []; SYSTEM_LOGS = []; forceSendMailError = true;
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: 'it1', items: [{ custId: 'CF', skuId: 'SF', price: 1, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [], storeFanOutError: null }] });
    check('notifyDsmartPriceApplyBatch(): gửi SMTP lỗi -> KHÔNG ném lỗi ra ngoài, ghi System Log WARNING', SYSTEM_LOGS.some(l => l.actionType === 'NOTIFY_DSMART_PRICE_APPLIED' && l.status === 'WARNING'), SYSTEM_LOGS);
    forceSendMailError = false;
  }
  {
    // Nhiều mục (>MAX_ITEM_LINES=50) -> email vẫn gửi 1 lần, file Excel đính kèm liệt kê ĐỦ cả 55 dòng
    // (12/2026, KHÔNG còn cắt bớt — MAX_ITEM_LINES giờ chỉ áp dụng cho phần tóm tắt trong body/bản
    // fallback, xem lib/dsmartPriceNotify.js).
    SENT_MAILS = [];
    const manyItems = Array.from({ length: 55 }, (_, i) => ({ custId: `C${i}`, skuId: `S${i}`, price: 1, frDate: '2026-01-01', toDate: '2026-12-31', storeResults: [], storeFanOutError: null }));
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: 'it1', items: manyItems });
    const wb55 = new ExcelJS.Workbook();
    await wb55.xlsx.load(SENT_MAILS[0]?.attachments?.[0]?.content || Buffer.from(''));
    const dataRowCount55 = (wb55.worksheets[0]?.rowCount || 0) - 1; // trừ dòng tiêu đề
    check('notifyDsmartPriceApplyBatch(): 55 mục -> GỘP 1 email duy nhất, file đính kèm có ĐỦ 55 dòng (không cắt bớt)', SENT_MAILS.length === 1 && dataRowCount55 === 55, { dataRowCount55, mail: SENT_MAILS[0] });
  }
  {
    SENT_MAILS = [];
    await dsmartPriceNotify.notifyDsmartPriceRetryBatch({ items: [{ action: 'APPLY', storeCode: 'ST01', storeName: 'Siêu Thị 1', custId: 'CR1', skuId: 'SR1' }] });
    const attText420 = await readXlsxAttachmentText(SENT_MAILS[0]?.attachments?.[0]);
    check('notifyDsmartPriceRetryBatch(): gửi email đồng bộ bổ sung thành công, file đính kèm nêu đúng siêu thị/mã', SENT_MAILS.length === 1 && /ST01/.test(attText420) && /CR1/.test(attText420) && /SR1/.test(attText420), { text: SENT_MAILS[0]?.text, attText420 });
  }
  {
    SENT_MAILS = [];
    await dsmartPriceNotify.notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: 'it1', items: [] });
    await dsmartPriceNotify.notifyDsmartPriceDeleteBatch({ mode: 'MANUAL', actor: 'it1', items: [] });
    await dsmartPriceNotify.notifyDsmartPriceRetryBatch({ items: [] });
    check('3 hàm notify: items rỗng -> KHÔNG gửi gì (không gọi sendMail)', SENT_MAILS.length === 0);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch(err => { console.error('LỖI CHẠY TEST:', err); process.exit(1); });
