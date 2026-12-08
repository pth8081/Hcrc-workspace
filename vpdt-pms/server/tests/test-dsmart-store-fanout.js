// tests/test-dsmart-store-fanout.js — Test THẬT (không stub lib/dsmartSqlClient.js như
// test-dsmart-wholesale-price.js) cho tính năng FAN-OUT xuống TỪNG siêu thị (12/2026, theo yêu cầu
// người dùng "tôi muốn cài đặt giá đến tận máy chủ db của siêu thị... khi tôi thay đổi như xóa, sửa nó
// cũng truyền xuống tất cả các siêu thị"). Chạy đúng mã nguồn thật của lib/dsmartSqlClient.js (fan-out,
// upsertPriceOnPool/updatePriceOnPool/deletePriceOnPool) + lib/dsmartStorePriceConnectionsStore.js (CRUD
// + mã hoá mật khẩu) — CHỈ giả lập tầng `mssql` (ConnectionPool/Transaction) bằng 1 "đa máy chủ" ảo
// trong bộ nhớ, phân biệt theo chữ ký kết nối (host:port/database/user) — đúng mô hình thật: CSDL app
// (db.js), DSmart16 Trung Tâm (HO), và MỖI siêu thị đều là 1 SQL Server HOÀN TOÀN RIÊNG BIỆT.
//
// Chạy: node server/tests/test-dsmart-store-fanout.js
'use strict';
const path = require('path');
const assert = require('assert');

process.env.EMAIL_ENCRYPTION_KEY = 'test-fanout-key-khong-dung-production';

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

// ===== "Đa máy chủ" SQL Server ảo — mỗi chữ ký kết nối (host:port/database/user) là 1 CSDL HOÀN TOÀN
// RIÊNG, đúng mô hình thật (app DB / DSmart16 HO / từng siêu thị không hề chia sẻ dữ liệu với nhau). =====
const databases = new Map();
function dbKey(cfg) { return `${cfg.server}:${cfg.port}/${cfg.database}/${cfg.user}`; }
function getOrCreateDb(key) {
  if (!databases.has(key)) {
    databases.set(key, {
      csprice: new Map(), skuDef: new Map(), dealer: new Map(),
      dsmartPriceDbConfig: null,
      storeConnections: new Map()
    });
  }
  return databases.get(key);
}
let forceConnectFailFor = null; // key chữ ký kết nối sẽ giả lập connect() thất bại (mô phỏng mất mạng)
// forceOperationTimeoutFor (12/2026, Lần 3) — giả lập connect() THÀNH CÔNG nhưng câu lệnh ghi CSPRICE
// thật sự bị TREO quá requestTimeout, ném lỗi mã 'ETIMEOUT' (đúng mã thật mssql/tedious dùng) — KHÁC
// forceConnectFailFor (connect() thất bại ngay, chưa tới bước ghi).
let forceOperationTimeoutFor = null;
// forceSlowOperationFor (12/2026, LỖI THẬT PRODUCTION đã vá — người dùng báo "chạy cho 1 siêu thị và 2
// siêu thị thì đều ổn, nhưng chọn Tất Cả (34) thì lỗi ngay ở lượt đầu tiên") — giả lập query() THÀNH
// CÔNG (không ném lỗi, KHÁC forceOperationTimeoutFor ở trên) nhưng mất THẬT (real setTimeout, không mock
// Date.now — đáng tin cậy hơn khi chạy đồng thời nhiều siêu thị khác trong cùng Promise.all) gần hết
// requestTimeout, đúng kịch bản "siêu thị LUÔN chậm nhưng không đủ chậm để bị ném lỗi ETIMEOUT".
let forceSlowOperationFor = null;
const FORCE_SLOW_OPERATION_DELAY_MS = 8200; // > STORE_SLOW_THRESHOLD_MS (8000ms, lib/dsmartSqlClient.js)
// forceTimeoutForCustId/forceDelayMsForCustId (12/2026, phát hiện qua review độc lập — RACE CONDITION ở
// callHoOperation() khi NHIỀU dòng chạy ĐỒNG THỜI qua Promise.all, đúng khuôn APPLY_ROW_CONCURRENCY):
// forceConnectFailFor/forceOperationTimeoutFor/forceSlowOperationFor ở trên đều khoá theo CHỮ KÝ POOL
// (dbKey) — áp dụng ĐỒNG LOẠT cho MỌI dòng đang chạy tới pool đó, không mô phỏng được đúng kịch bản "2
// dòng chạy song song, 1 dòng lỗi NHANH còn 1 dòng khác (khởi động TRƯỚC) chỉ thành công SAU đó" cần để
// bắt race condition. 2 biến mới khoá theo CUST_ID (param thật của câu lệnh, đọc qua req.input()) để điều
// khiển ĐỘC LẬP hành vi của TỪNG dòng trong CÙNG 1 Promise.all.
let forceTimeoutForCustId = null; // custId sẽ ném ETIMEOUT (sau 20ms thật, đủ để dòng khác "khởi động trước" còn đang chạy)
let forceDelayMsForCustId = null; // { custId, delayMs } — custId sẽ CHẬM thật (setTimeout) trước khi query thật chạy, vẫn thành công

function dispatchQuery(db, rawText, params) {
  const t = rawText.replace(/\s+/g, ' ').trim();
  // mergeUpsertRowWithSkuDefJoin() (LẦN 7, 12/2026 — gộp upsertPriceOnPool() thành 1 câu MERGE DUY NHẤT,
  // xem chú thích đầy đủ tại lib/dsmartSqlClient.js) — thay cho UPDATE/INSERT riêng ở đường ghi chính
  // (insertWholesalePrice() CẢ ở HO lẫn fan-out từng siêu thị, cùng dùng upsertPriceOnPool()). PHẢI kiểm
  // tra NGAY ĐẦU (trước nhánh tra SKU_DEF đơn lẻ ngay dưới, không có anchor ^/$ nên sẽ "nuốt" nhầm
  // substring "FROM dbo.SKU_DEF WHERE SKU_ID..." nằm trong mệnh đề USING của MERGE nếu đặt sau).
  if (/^MERGE dbo\.CSPRICE\b/i.test(t)) {
    const info = db.skuDef.get(params.skuId);
    const unit = info ? String(info.PICEUNIT || '').trim() : '';
    const taxCode = info ? String(info.TAX_CODE || '').trim() : '';
    const unitConvNum = info ? Number(info.UNITCONV) : NaN;
    if (!info || !unit || !taxCode || !Number.isFinite(unitConvNum)) return { recordset: [] };
    const key = `${params.custId}|${params.skuId}`;
    if (db.csprice.has(key)) {
      const row = db.csprice.get(key);
      row.WSPRICE = params.price; row.FR_DATE = params.frDate; row.TO_DATE = params.toDate;
      return { recordset: [{ ACT: 'UPDATE', CUST_ID: params.custId, SKU_ID: params.skuId }] };
    }
    db.csprice.set(key, { CUST_ID: params.custId, SKU_ID: params.skuId, WSPRICE: params.price, FR_DATE: params.frDate, TO_DATE: params.toDate });
    return { recordset: [{ ACT: 'INSERT', CUST_ID: params.custId, SKU_ID: params.skuId }] };
  }
  // lookupSkuDefUnitInfo() — CHỈ còn gọi riêng (ngoài mệnh đề USING của MERGE ở trên) khi MERGE trả 0 dòng
  // OUTPUT (SKU_DEF không hợp lệ) để lấy đúng thông báo lỗi, hoặc rơi về fallback khi MERGE bị chặn quyền.
  if (/FROM dbo\.SKU_DEF WHERE SKU_ID/i.test(t)) {
    const row = db.skuDef.get(params.skuId);
    return { recordset: row ? [row] : [] };
  }
  // validateDealerExists() (12/2026, theo yêu cầu người dùng — CHẶN CỨNG Mã Khách B2B không hợp lệ) — chỉ
  // tra ở DSmart16 Trung Tâm (HO), không lặp lại ở từng siêu thị, xem lib/dsmartSqlClient.js.
  if (/^SELECT CUST_ID FROM dbo\.DEALER WHERE CUST_ID = @custId AND BLOCK_CODE = 0;?$/i.test(t)) {
    const row = db.dealer.get(params.custId);
    return { recordset: (row && row.BLOCK_CODE === 0) ? [{ CUST_ID: params.custId }] : [] };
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
  if (/UPDATE dbo\.CSPRICE\s/i.test(t) && /@newPrice/i.test(t)) {
    const key = `${params.kCustId}|${params.kSkuId}`;
    if (!db.csprice.has(key)) return { recordset: [] };
    const row = db.csprice.get(key);
    row.WSPRICE = params.newPrice; row.FR_DATE = params.newFrDate; row.TO_DATE = params.newToDate;
    return { recordset: [{ CUST_ID: params.kCustId, SKU_ID: params.kSkuId }] };
  }
  if (/DELETE FROM dbo\.CSPRICE/i.test(t)) {
    const key = `${params.kCustId}|${params.kSkuId}`;
    if (!db.csprice.has(key)) return { recordset: [] };
    const row = db.csprice.get(key);
    db.csprice.delete(key);
    return { recordset: [{ CUST_ID: row.CUST_ID }] };
  }
  if (/SELECT 1 AS ok/i.test(t)) return { recordset: [{ ok: 1 }] };

  // ---- CSDL app (db.js): dbo.DsmartPriceDbConfig (Id=1 cố định) ----
  if (/FROM dbo\.DsmartPriceDbConfig WHERE Id/i.test(t)) {
    return { recordset: db.dsmartPriceDbConfig ? [db.dsmartPriceDbConfig] : [] };
  }
  if (/INSERT INTO dbo\.DsmartPriceDbConfig/i.test(t)) {
    db.dsmartPriceDbConfig = {
      Id: params.id, Host: params.host, Port: params.port, DatabaseName: params.database, DbUser: params.dbUser,
      PasswordEnc: params.passwordEnc, AutoDeleteEnabled: !!params.autoDeleteEnabled,
      AutoDeleteHour: params.autoDeleteHour, AutoDeleteMinute: params.autoDeleteMinute, UpdatedBy: params.updatedBy
    };
    return { recordset: [] };
  }
  if (/UPDATE dbo\.DsmartPriceDbConfig SET/i.test(t)) {
    Object.assign(db.dsmartPriceDbConfig, {
      Host: params.host, Port: params.port, DatabaseName: params.database, DbUser: params.dbUser,
      PasswordEnc: params.passwordEnc, AutoDeleteEnabled: !!params.autoDeleteEnabled,
      AutoDeleteHour: params.autoDeleteHour, AutoDeleteMinute: params.autoDeleteMinute, UpdatedBy: params.updatedBy
    });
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
    db.storeConnections.set(params.id, {
      Id: params.id, StoreCode: params.storeCode, StoreName: params.storeName, Host: params.host, Port: params.port,
      DatabaseName: params.database, DbUser: params.dbUser, PasswordEnc: params.passwordEnc, Enabled: true, UpdatedBy: params.updatedBy
    });
    return { recordset: [] };
  }
  if (/UPDATE dbo\.DsmartStorePriceConnections SET/i.test(t)) {
    const row = db.storeConnections.get(params.id);
    Object.assign(row, {
      StoreCode: params.storeCode, StoreName: params.storeName, Host: params.host, Port: params.port,
      DatabaseName: params.database, DbUser: params.dbUser, PasswordEnc: params.passwordEnc, Enabled: !!params.enabled
    });
    return { recordset: [] };
  }
  if (/DELETE FROM dbo\.DsmartStorePriceConnections WHERE Id/i.test(t)) {
    db.storeConnections.delete(params.id);
    return { recordset: [] };
  }
  throw new Error('Fake mssql: câu SQL không được hỗ trợ trong test — ' + t.slice(0, 160));
}

class FakeRequest {
  constructor(db, key) { this.db = db; this.key = key; this.params = {}; }
  input(name, _type, value) { this.params[name] = value; return this; }
  async query(text) {
    if (forceOperationTimeoutFor != null && forceOperationTimeoutFor === this.key) {
      const err = new Error('Timeout: Request failed to complete in 15000ms (giả lập treo thật)');
      err.code = 'ETIMEOUT';
      throw err;
    }
    if (forceSlowOperationFor != null && forceSlowOperationFor === this.key) {
      await new Promise((r) => setTimeout(r, FORCE_SLOW_OPERATION_DELAY_MS));
    }
    if (forceTimeoutForCustId != null && this.params.custId === forceTimeoutForCustId) {
      await new Promise((r) => setTimeout(r, 20));
      const err = new Error('Timeout: Request failed to complete in 15000ms (giả lập treo thật, race condition test)');
      err.code = 'ETIMEOUT';
      throw err;
    }
    if (forceDelayMsForCustId != null && this.params.custId === forceDelayMsForCustId.custId) {
      await new Promise((r) => setTimeout(r, forceDelayMsForCustId.delayMs));
    }
    return dispatchQuery(this.db, text, this.params);
  }
}
class FakeTransaction {
  constructor(pool) { this.pool = pool; }
  async begin() {}
  async commit() {}
  async rollback() {}
  request() { return new FakeRequest(this.pool.db, this.pool.key); }
}
class FakeConnectionPool {
  constructor(cfg) { this.cfg = cfg; this.key = dbKey(cfg); this.db = getOrCreateDb(this.key); }
  async connect() {
    if (forceConnectFailFor === this.key) throw new Error('Simulated: mất kết nối mạng');
    return this;
  }
  request() { return new FakeRequest(this.db, this.key); }
  async close() {}
}
const fakeMssql = {
  ConnectionPool: FakeConnectionPool, Transaction: FakeTransaction,
  NVarChar: (n) => `NVarChar(${n})`, Int: 'Int', BigInt: 'BigInt', Bit: 'Bit',
  Decimal: (p, s) => `Decimal(${p},${s})`, DateTime: 'DateTime', MAX: -1
};
// require.resolve('mssql') từ bất kỳ file nào trong server/ đều trỏ về CÙNG 1 đường dẫn thật trong
// node_modules — stub đúng đường dẫn đó (không qua alias 'mssql' vì stubModule() cần path thật).
{
  const mssqlRealPath = require.resolve('mssql');
  require.cache[mssqlRealPath] = { id: mssqlRealPath, filename: mssqlRealPath, path: path.dirname(mssqlRealPath), loaded: true, exports: fakeMssql, children: [], paths: [] };
}

process.env.DB_SERVER = 'app-db-host';
process.env.DB_PORT = '1433';
process.env.DB_NAME = 'VPDT_DMS_TEST';
process.env.DB_USER = 'app_user';
process.env.DB_PASSWORD = 'app_pass';

async function main() {
  freshRequire('db');
  const dsmartPriceConfigStore = freshRequire('lib/dsmartPriceConfigStore');
  const storeConnStore = freshRequire('lib/dsmartStorePriceConnectionsStore');
  const dsmartSqlClient = freshRequire('lib/dsmartSqlClient');

  // ===== Cấu hình DSmart16 Trung Tâm (HO) =====
  await dsmartPriceConfigStore.saveConfig({
    host: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price', password: 'ho-pass',
    autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0
  }, 'tester');

  // Seed SKU_DEF ở CẢ HO lẫn các siêu thị (mỗi CSDL độc lập, phải seed riêng từng nơi — đúng thực tế mỗi
  // siêu thị có catalog riêng, thường đã đồng bộ sẵn qua cơ chế khác của DSmart).
  const skuRow = { PICEUNIT: 'BO ', UNITCONV: 1, TAX_CODE: 'T5' };
  const hoDbForSeed = getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' }));
  hoDbForSeed.skuDef.set('SKU01', skuRow);
  // Seed DEALER ở HO (validateDealerExists() chỉ tra 1 lần tại Trung Tâm, xem dispatchQuery() ở trên) —
  // toàn bộ Mã Khách B2B dùng trong file test này (CUST01-CUST06) đều hợp lệ, không bị khoá.
  for (const custId of ['CUST01', 'CUST02', 'CUST03', 'CUST04', 'CUST04B', 'CUST04C', 'CUST04D', 'CUST05', 'CUST06', 'CUST07', 'CUST08', 'CUST08B', 'CUST09', 'CUST10', 'CUST10B', 'CUST11', 'CUST11B', 'CUST11C', 'CUST12', 'CUST12B', 'CUST13', 'CUST14', 'CUST14B', 'CUST15', 'CUST16', 'CUST17', 'CUST17B']) {
    hoDbForSeed.dealer.set(custId, { BLOCK_CODE: 0 });
  }

  // ===== Chưa cấu hình siêu thị nào -> fan-out trả storeResults rỗng, KHÔNG lỗi, KHÔNG chặn ghi HO =====
  {
    const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST01', skuId: 'SKU01', price: 1000, frDate: '2026-01-01', toDate: '2026-12-31' });
    check('Chưa cấu hình siêu thị nào -> vẫn ghi HO thành công, storeResults rỗng', result.storeResults.length === 0 && !result.storeFanOutError, result);
  }

  // ===== Thêm 2 siêu thị (ST01 bật, ST02 tắt) =====
  const st01 = await storeConnStore.createStore({ storeCode: 'ST01', storeName: 'Siêu Thị 01', host: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user', password: 'st01-pass' }, 'tester');
  const st02 = await storeConnStore.createStore({ storeCode: 'ST02', storeName: 'Siêu Thị 02', host: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user', password: 'st02-pass' }, 'tester');
  await storeConnStore.updateStore(st02.id, { storeCode: 'ST02', storeName: 'Siêu Thị 02', host: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user', enabled: false }, 'tester');
  check('createStore() KHÔNG trả passwordEnc (sanitize)', st01.passwordEnc === undefined && st01.hasPassword === true);
  getOrCreateDb(dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' })).skuDef.set('SKU01', skuRow);
  getOrCreateDb(dbKey({ server: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user' })).skuDef.set('SKU01', skuRow);

  // ===== insertWholesalePrice fan-out: ST01 (bật) nhận được, ST02 (tắt) KHÔNG nhận =====
  {
    const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST02', skuId: 'SKU01', price: 2000, frDate: '2026-02-01', toDate: '2026-12-31' });
    check('Fan-out INSERT: chỉ gọi đúng 1 siêu thị ĐANG BẬT (ST01), bỏ qua ST02 đã tắt',
      result.storeResults.length === 1 && result.storeResults[0].storeCode === 'ST01' && result.storeResults[0].ok === true, result.storeResults);
    const st01Db = getOrCreateDb(dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' }));
    check('Fan-out INSERT: dòng THẬT SỰ xuất hiện trong CSPRICE của ST01', st01Db.csprice.has('CUST02|SKU01'));
    const st02Db = getOrCreateDb(dbKey({ server: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user' }));
    check('Fan-out INSERT: ST02 (đã tắt) KHÔNG có dòng này', !st02Db.csprice.has('CUST02|SKU01'));
    const hoDb = getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' }));
    check('Ghi HO (DSmart16 Trung Tâm) vẫn đúng như cũ, không bị ảnh hưởng bởi fan-out', hoDb.csprice.has('CUST02|SKU01'));
  }

  // ===== Bật lại ST02, thêm giá MỚI khác -> cả 2 siêu thị đều nhận =====
  await storeConnStore.updateStore(st02.id, { storeCode: 'ST02', storeName: 'Siêu Thị 02', host: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user', enabled: true }, 'tester');
  {
    const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST03', skuId: 'SKU01', price: 3000, frDate: '2026-03-01', toDate: '2026-12-31' });
    check('Bật lại ST02 -> fan-out đủ CẢ 2 siêu thị, cả 2 đều thành công',
      result.storeResults.length === 2 && result.storeResults.every(r => r.ok), result.storeResults);
  }

  // ===== 1 siêu thị mất kết nối -> KHÔNG chặn siêu thị khác, KHÔNG chặn/rollback ghi HO đã xong =====
  forceConnectFailFor = dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' });
  // Pool ST01 đã cache từ các lần gọi trước (fan-out insert ở trên) — đổi mật khẩu để buộc mở pool MỚI
  // (đổi "chữ ký" cấu hình -> storeConfigSignature() khác -> fanOutToStores() tự đóng pool cũ, mở lại).
  await storeConnStore.updateStore(st01.id, { storeCode: 'ST01', storeName: 'Siêu Thị 01', host: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user', password: 'doi-mat-khau-de-buoc-mo-pool-moi', enabled: true }, 'tester');
  {
    const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST04', skuId: 'SKU01', price: 4000, frDate: '2026-04-01', toDate: '2026-12-31' });
    const st01Result = result.storeResults.find(r => r.storeCode === 'ST01');
    const st02Result = result.storeResults.find(r => r.storeCode === 'ST02');
    check('1 siêu thị (ST01) mất kết nối -> báo lỗi RÕ RÀNG cho đúng siêu thị đó', st01Result && st01Result.ok === false && !!st01Result.error, st01Result);
    check('Siêu thị khác (ST02) KHÔNG bị ảnh hưởng, vẫn ghi thành công', st02Result && st02Result.ok === true, st02Result);
    const hoDb = getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' }));
    check('Ghi HO vẫn THÀNH CÔNG dù 1 siêu thị lỗi fan-out (không rollback HO)', hoDb.csprice.has('CUST04|SKU01'));
  }

  // ===== LỖI ĐÃ VÁ (12/2026, TÁI DIỄN LẦN 2 — log Nginx xác nhận timeout THẬT trên /apply dù v31.90 đã
  // tăng ngưỡng đồng thời): 1 siêu thị lỗi kết nối LIÊN TỤC nhiều dòng trong 1 lượt /apply TRƯỚC ĐÂY phải
  // trả giá ĐỦ connectionTimeout cho MỖI dòng — ngay dòng kế tiếp (cùng ST01 vẫn đang forceConnectFailFor)
  // PHẢI nhận lỗi "vừa lỗi gần đây" (bỏ qua hẳn, KHÔNG thử connect() lại) thay vì lỗi "Simulated: mất kết
  // nối mạng" (chứng tỏ code đã thử connect() lại — đúng hành vi CŨ, sai).
  {
    const result2 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST04B', skuId: 'SKU01', price: 4100, frDate: '2026-04-01', toDate: '2026-12-31' });
    const st01Result2 = result2.storeResults.find(r => r.storeCode === 'ST01');
    check('Dòng kế tiếp CÙNG lượt: ST01 vừa lỗi -> bỏ qua NGAY (không thử connect() lại), lỗi là thông báo cooldown',
      st01Result2 && st01Result2.ok === false && /vừa lỗi/i.test(st01Result2.error || ''), st01Result2);
  }
  // Hết cooldown (giả lập trôi qua >30s bằng cách tua Date.now(), KHÔNG dùng setTimeout thật để test
  // chạy nhanh) + siêu thị đã phục hồi (bỏ forceConnectFailFor) -> dòng sau đó PHẢI thử connect() lại và
  // thành công, KHÔNG còn bị bỏ qua oan dù đã quá hạn cooldown.
  forceConnectFailFor = null;
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try {
      const result3 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST04C', skuId: 'SKU01', price: 4200, frDate: '2026-04-01', toDate: '2026-12-31' });
      const st01Result3 = result3.storeResults.find(r => r.storeCode === 'ST01');
      check('Hết cooldown (>30s) + siêu thị đã phục hồi -> thử connect() lại, thành công bình thường',
        st01Result3 && st01Result3.ok === true, st01Result3);
    } finally {
      Date.now = realDateNow;
    }
  }
  // Ngay sau khi phục hồi, dòng kế tiếp (thời gian thật, không tua) vẫn phải thành công NGAY — chứng tỏ
  // cooldown đã tự xoá khi có 1 lần thành công, không bị kẹt chờ hết cooldown oan lần nữa.
  {
    const result4 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST04D', skuId: 'SKU01', price: 4300, frDate: '2026-04-01', toDate: '2026-12-31' });
    const st01Result4 = result4.storeResults.find(r => r.storeCode === 'ST01');
    check('Sau 1 lần thành công -> cooldown tự xoá ngay, dòng kế tiếp (không cần đợi) vẫn thành công',
      st01Result4 && st01Result4.ok === true, st01Result4);
  }
  forceConnectFailFor = null;

  // ===== LỖI THẬT PRODUCTION TÁI DIỄN LẦN 3 đã vá (12/2026, log Nginx thật xác nhận "504 Gateway
  // Timeout" lặp lại nhiều lần dù file CHỈ 12-88 dòng — quá nhỏ để tự nó chạm 300s): ST01 kết nối
  // (connect()) THÀNH CÔNG nhưng câu lệnh ghi CSPRICE thật sự TREO quá requestTimeout (mã lỗi ETIMEOUT) —
  // TRƯỚC ĐÂY rơi vào nhánh "lỗi nghiệp vụ" (không cooldown), khiến dòng KẾ TIẾP cùng lượt /apply lại
  // phải trả giá ĐỦ 15s cho ĐÚNG ST01 một lần nữa. Nay ETIMEOUT phải áp cooldown NGAY, giống hệt lỗi
  // kết nối.
  forceOperationTimeoutFor = dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' });
  {
    const result1 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST07', skuId: 'SKU01', price: 7000, frDate: '2026-07-01', toDate: '2026-12-31' });
    const st01Result1 = result1.storeResults.find(r => r.storeCode === 'ST01');
    check('ST01 kết nối tốt nhưng câu lệnh ghi bị treo (ETIMEOUT) -> báo lỗi rõ cho đúng ST01',
      st01Result1 && st01Result1.ok === false && /treo thật/i.test(st01Result1.error || ''), st01Result1);
  }
  {
    const result2 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST08', skuId: 'SKU01', price: 8000, frDate: '2026-07-01', toDate: '2026-12-31' });
    const st01Result2 = result2.storeResults.find(r => r.storeCode === 'ST01');
    check('ĐIỂM MẤU CHỐT (Lần 3): dòng kế tiếp CÙNG lượt -> ST01 bị cooldown NGAY dù lỗi là ETIMEOUT (không phải lỗi connect()) -> bỏ qua nhanh, KHÔNG trả giá 15s lần nữa',
      st01Result2 && st01Result2.ok === false && /vừa lỗi/i.test(st01Result2.error || ''), st01Result2);
  }
  forceOperationTimeoutFor = null;
  // Dọn cooldown ST01 vừa đặt ở trên (thời gian THẬT, không mock) trước khi sang các scenario khác —
  // nếu không, ST01 vẫn còn "vừa lỗi gần đây" trong 30s thật tiếp theo, làm SAI các scenario Sửa/Xoá
  // ngay sau đây (vốn không liên quan/không mong đợi cooldown còn sót lại).
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try {
      await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST08B', skuId: 'SKU01', price: 8100, frDate: '2026-07-01', toDate: '2026-12-31' });
    } finally {
      Date.now = realDateNow;
    }
  }

  // ===== LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo "chạy cho 1 và 2 siêu thị thì đều ổn, nhưng
  // chọn Tất Cả (34) thì lỗi ngay ở lượt ĐẦU TIÊN" — "Unexpected token '<'...", Nginx timeout): ST01
  // LUÔN THÀNH CÔNG nhưng mất gần hết requestTimeout mỗi lần (mạng/VPN chậm thật, KHÔNG đủ chậm để ném
  // ETIMEOUT) — trước bản vá này, cooldown chỉ áp dụng khi operation() THẤT BẠI, nên ST01 không bao giờ
  // bị cooldown dù luôn chậm, khiến MỖI DÒNG trong lượt phải trả giá ĐỦ gần 15s cho ST01. Test này dùng
  // ĐỘ TRỄ THẬT (không mock Date.now — đáng tin cậy hơn khi Promise.all chạy đồng thời với ST02) để xác
  // nhận: (1) lần ĐẦU vẫn ghi THẬT thành công (không mất dữ liệu) dù chậm; (2) dòng kế tiếp CÙNG lượt bị
  // cooldown NGAY (bỏ qua nhanh, không phải đợi lại ~8.2s) — đây chính là cơ chế bảo vệ Nginx timeout khi
  // chọn "Tất Cả" siêu thị. Timeout mặc định mocha/test runner không áp dụng ở đây (file test thuần Node,
  // không giới hạn thời gian) nhưng CHẤP NHẬN tốn thêm ~8.2s thật cho scenario này (đúng tinh thần CLAUDE.md
  // "test thật kỹ, chấp nhận tốn thời gian hơn là lọt lỗi production").
  forceSlowOperationFor = dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' });
  {
    const start = Date.now();
    const result1 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST09', skuId: 'SKU01', price: 9000, frDate: '2026-09-01', toDate: '2026-12-31' });
    const elapsed = Date.now() - start;
    const st01Result1 = result1.storeResults.find(r => r.storeCode === 'ST01');
    check('ST01 chậm (~8.2s, không lỗi) -> VẪN ghi THẬT thành công (không mất dữ liệu dù chậm)',
      st01Result1 && st01Result1.ok === true, st01Result1);
    check('Thời gian chờ thực tế phản ánh đúng độ trễ giả lập (không bị bỏ qua/rút ngắn sai)',
      elapsed >= FORCE_SLOW_OPERATION_DELAY_MS, { elapsed });
  }
  {
    const start = Date.now();
    const result2 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST10', skuId: 'SKU01', price: 10000, frDate: '2026-09-01', toDate: '2026-12-31' });
    const elapsed = Date.now() - start;
    const st01Result2 = result2.storeResults.find(r => r.storeCode === 'ST01');
    check('ĐIỂM MẤU CHỐT: dòng kế tiếp CÙNG lượt -> ST01 bị cooldown NGAY dù THÀNH CÔNG (chỉ chậm) -> bỏ qua nhanh',
      st01Result2 && st01Result2.ok === false && /vừa lỗi.*chậm/i.test(st01Result2.error || ''), st01Result2);
    check('Bỏ qua NHANH THẬT (không phải đợi lại ~8.2s) — đây chính là cơ chế bảo vệ Nginx timeout khi chọn Tất Cả siêu thị',
      elapsed < FORCE_SLOW_OPERATION_DELAY_MS / 2, { elapsed });
  }
  forceSlowOperationFor = null;
  // Dọn cooldown ST01 (thời gian THẬT, không tua) trước khi sang các scenario khác — cùng lý do/khuôn đã
  // áp dụng cho scenario ETIMEOUT ở trên.
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try {
      await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST10B', skuId: 'SKU01', price: 10100, frDate: '2026-09-01', toDate: '2026-12-31' });
    } finally {
      Date.now = realDateNow;
    }
  }

  // ===== updateWholesalePrice (Sửa) fan-out — ST02 CHƯA từng có dòng CUST05 -> báo lỗi rõ cho ST02, HO/ST01 vẫn đúng =====
  {
    const insertResult = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST05', skuId: 'SKU01', price: 5000, frDate: '2026-05-01', toDate: '2026-12-31' });
    // Xoá tay khỏi ST02 để mô phỏng đúng tình huống "siêu thị chưa từng nhận được dòng này" (VD do mới
    // bật fan-out, lịch sử cũ trước đó).
    getOrCreateDb(dbKey({ server: 'store02-host', port: 1433, database: 'CSDL_ST02', user: 'st02_user' })).csprice.delete('CUST05|SKU01');
    const updateResult = await dsmartSqlClient.updateWholesalePrice({ dsmartKey: { custId: 'CUST05', skuId: 'SKU01' }, price: 5500, frDate: '2026-05-01', toDate: '2026-12-31' });
    const st02Result = updateResult.storeResults.find(r => r.storeCode === 'ST02');
    const st01Result = updateResult.storeResults.find(r => r.storeCode === 'ST01');
    check('Sửa fan-out: ST02 chưa từng có dòng này -> báo lỗi rõ (không âm thầm ghi thiếu cột)', st02Result && st02Result.ok === false, st02Result);
    check('Sửa fan-out: ST01 (đã có dòng từ lúc Thêm) vẫn sửa thành công', st01Result && st01Result.ok === true, st01Result);
    const hoDb = getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' }));
    check('Sửa HO: giá đã đổi đúng thành 5500', hoDb.csprice.get('CUST05|SKU01').WSPRICE === 5500);
  }

  // ===== deleteWholesalePrice (Xoá) fan-out — xoá đúng khỏi CẢ HO lẫn ST01 =====
  {
    const delResult = await dsmartSqlClient.deleteWholesalePrice({ dsmartKey: { custId: 'CUST03', skuId: 'SKU01' } });
    check('Xoá fan-out: cả 2 siêu thị (ST01/ST02) đều báo thành công', delResult.storeResults.length === 2 && delResult.storeResults.every(r => r.ok), delResult.storeResults);
    const hoDb = getOrCreateDb(dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' }));
    const st01Db = getOrCreateDb(dbKey({ server: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user' }));
    check('Xoá fan-out: dòng THẬT SỰ biến mất khỏi CSPRICE của HO', !hoDb.csprice.has('CUST03|SKU01'));
    check('Xoá fan-out: dòng THẬT SỰ biến mất khỏi CSPRICE của ST01', !st01Db.csprice.has('CUST03|SKU01'));
  }

  // ===== deleteStore() -> siêu thị đó không còn nhận fan-out ở lượt sau =====
  await storeConnStore.deleteStore(st02.id);
  {
    const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST06', skuId: 'SKU01', price: 6000, frDate: '2026-06-01', toDate: '2026-12-31' });
    check('deleteStore() xong -> fan-out chỉ còn ĐÚNG 1 siêu thị còn lại (ST01)', result.storeResults.length === 1 && result.storeResults[0].storeCode === 'ST01', result.storeResults);
  }

  // ===== testStoreConnection()/testStoreConnection route logic (giả lập mất mạng) =====
  {
    forceConnectFailFor = dbKey({ server: 'khong-ton-tai', port: 1433, database: 'X', user: 'u' });
    let threw = false;
    try {
      await dsmartSqlClient.testStoreConnection({ host: 'khong-ton-tai', port: 1433, database: 'X', user: 'u', password: 'p' });
    } catch (err) { threw = true; check('testStoreConnection() báo lỗi NGUYÊN VĂN khi mất kết nối', err.message.includes('mất kết nối mạng'), err.message); }
    check('testStoreConnection() ném lỗi khi mất kết nối (không trả thành công giả)', threw);
    forceConnectFailFor = null;
    const ok = await dsmartSqlClient.testStoreConnection({ host: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user', password: 'doi-mat-khau-de-buoc-mo-pool-moi' });
    check('testStoreConnection() thành công khi kết nối đúng', Number.isFinite(ok.ms));
  }

  // ===== Mã Siêu Thị trùng -> chặn tạo trùng =====
  {
    let threw = false;
    try { await storeConnStore.createStore({ storeCode: 'ST01', storeName: 'Trùng Mã', host: 'h', port: 1433, database: 'd', user: 'u', password: 'p' }, 'tester'); }
    catch (err) { threw = true; }
    check('createStore() chặn Mã Siêu Thị trùng', threw);
  }

  // ===== updateStore() để trống password -> GIỮ NGUYÊN mật khẩu cũ =====
  {
    const before = await storeConnStore.getRawById(st01.id);
    await storeConnStore.updateStore(st01.id, { storeCode: 'ST01', storeName: 'Siêu Thị 01 (đổi tên)', host: 'store01-host', port: 1433, database: 'CSDL_ST01', user: 'st01_user', password: null, enabled: true }, 'tester');
    const after = await storeConnStore.getRawById(st01.id);
    check('updateStore() để trống mật khẩu -> PasswordEnc GIỮ NGUYÊN', after.passwordEnc === before.passwordEnc);
    check('updateStore() vẫn đổi được StoreName dù không đổi mật khẩu', after.storeName === 'Siêu Thị 01 (đổi tên)');
  }

  // ===== callHoOperation() — cooldown cho pool HO DÙNG CHUNG (12/2026, nghiên cứu hiệu năng sau sự cố
  // mục "6am"/"6an": người dùng báo cáo THẬT "chạy 6 dòng mà lỗi 4" NGAY CẢ SAU KHI đã revert
  // APPLY_ROW_CONCURRENCY về 5) — cùng khuôn 3 scenario đã test ở fanOutToStores() trên (mất kết nối,
  // ETIMEOUT, chậm bất thường nhưng vẫn thành công), áp dụng cho pool HO thay vì pool từng siêu thị. =====
  const hoDbKey = dbKey({ server: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price' });

  // ----- HO mất kết nối -> cooldown NGAY, dòng kế tiếp CÙNG lượt bỏ qua nhanh (không thử connect() lại) -----
  forceConnectFailFor = hoDbKey;
  // Đổi mật khẩu HO để buộc getDsmartPool() mở pool MỚI (đúng khuôn đã dùng cho ST01 ở trên) — nếu không,
  // pool HO đã cache từ các lần gọi trước sẽ không gọi lại connect().
  await dsmartPriceConfigStore.saveConfig({
    host: 'ho-dsmart16', port: 1433, database: 'DSMART16', user: 'b2b_price', password: 'ho-pass-doi-de-buoc-mo-pool-moi',
    autoDeleteEnabled: false, autoDeleteHour: 23, autoDeleteMinute: 0
  }, 'tester');
  {
    let threw = false, err1;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST11', skuId: 'SKU01', price: 11000, frDate: '2026-11-01', toDate: '2026-12-31' }); }
    catch (err) { threw = true; err1 = err; }
    check('HO mất kết nối -> insertWholesalePrice() ném lỗi rõ ràng (toàn bộ dòng, không ghi được gì)', threw && /Không kết nối được/i.test(err1.message || ''), err1 && err1.message);
  }
  {
    let threw = false, err2;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST11B', skuId: 'SKU01', price: 11100, frDate: '2026-11-01', toDate: '2026-12-31' }); }
    catch (err) { threw = true; err2 = err; }
    check('Dòng kế tiếp CÙNG lượt: HO vừa lỗi -> bỏ qua NGAY (cooldown), lỗi là thông báo cooldown chứ không phải lỗi connect() lặp lại',
      threw && /vừa lỗi.*chậm bất thường/i.test(err2.message || ''), err2 && err2.message);
  }
  forceConnectFailFor = null;
  // Hết cooldown (tua Date.now() +31s, không setTimeout thật) + HO đã phục hồi -> dòng sau đó PHẢI thử
  // connect() lại và thành công, KHÔNG còn bị bỏ qua oan dù đã quá hạn cooldown.
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try {
      const result = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST11C', skuId: 'SKU01', price: 11200, frDate: '2026-11-01', toDate: '2026-12-31' });
      check('Hết cooldown (>30s) + HO đã phục hồi -> thử connect() lại, thành công bình thường', !!result.custId || !!result.storeResults, result);
    } finally {
      Date.now = realDateNow;
    }
  }

  // ----- HO kết nối tốt nhưng câu lệnh ghi bị TREO (ETIMEOUT) -> cooldown NGAY giống lỗi kết nối -----
  forceOperationTimeoutFor = hoDbKey;
  {
    let threw = false, err1;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST12', skuId: 'SKU01', price: 12000, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    catch (err) { threw = true; err1 = err; }
    check('HO kết nối tốt nhưng câu lệnh ghi bị treo (ETIMEOUT) -> báo lỗi rõ', threw && /treo thật/i.test(err1.message || ''), err1 && err1.message);
  }
  forceOperationTimeoutFor = null;
  {
    let threw = false, err2;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST12B', skuId: 'SKU01', price: 12100, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    catch (err) { threw = true; err2 = err; }
    check('ĐIỂM MẤU CHỐT: dòng kế tiếp CÙNG lượt -> HO bị cooldown NGAY dù lỗi là ETIMEOUT (không phải lỗi connect()), và dù đã bỏ forceOperationTimeoutFor -> bỏ qua nhanh, KHÔNG thử ghi lại',
      threw && /vừa lỗi.*chậm bất thường/i.test(err2.message || ''), err2 && err2.message);
  }
  // Dọn cooldown HO trước khi sang scenario kế tiếp (cùng lý do/khuôn đã áp dụng cho ST01 ở trên).
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST12B', skuId: 'SKU01', price: 12150, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    finally { Date.now = realDateNow; }
  }

  // ----- HO LUÔN thành công nhưng mất gần hết requestTimeout (chậm bất thường, không đủ chậm để ném
  // ETIMEOUT) -> dòng ĐẦU vẫn ghi thật thành công; dòng kế tiếp CÙNG lượt phải bị cooldown NGAY (bỏ qua
  // nhanh) để không trả giá ~8.2s lặp lại cho mỗi dòng (đây CHÍNH LÀ kịch bản "chạy 6 dòng mà lỗi 4" đã
  // báo cáo thật, root cause không liên quan tới số siêu thị áp dụng). -----
  forceSlowOperationFor = hoDbKey;
  {
    const start = Date.now();
    const result1 = await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST13', skuId: 'SKU01', price: 13000, frDate: '2026-12-01', toDate: '2026-12-31' });
    const elapsed = Date.now() - start;
    check('HO chậm (~8.2s, không lỗi) -> VẪN ghi THẬT thành công (không mất dữ liệu dù chậm)', result1.custId === 'CUST13' || result1.storeResults !== undefined, result1);
    check('Thời gian chờ thực tế phản ánh đúng độ trễ giả lập (không bị bỏ qua/rút ngắn sai)', elapsed >= FORCE_SLOW_OPERATION_DELAY_MS, { elapsed });
  }
  {
    const start = Date.now();
    let threw = false, err2;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST14', skuId: 'SKU01', price: 14000, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    catch (err) { threw = true; err2 = err; }
    const elapsed = Date.now() - start;
    check('ĐIỂM MẤU CHỐT: dòng kế tiếp CÙNG lượt -> HO bị cooldown NGAY dù THÀNH CÔNG (chỉ chậm) -> bỏ qua nhanh',
      threw && /vừa lỗi.*chậm bất thường/i.test(err2.message || ''), err2 && err2.message);
    check('Bỏ qua NHANH THẬT (không phải đợi lại ~8.2s) — đây chính là cơ chế bảo vệ Nginx timeout dù chỉ CHỌN 1 SIÊU THỊ/0 siêu thị',
      elapsed < FORCE_SLOW_OPERATION_DELAY_MS / 2, { elapsed });
  }
  forceSlowOperationFor = null;
  // Dọn cooldown HO (thời gian THẬT, không tua) trước khi kết thúc file test.
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST14B', skuId: 'SKU01', price: 14100, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    finally { Date.now = realDateNow; }
  }

  // ----- RACE CONDITION ở callHoOperation() (phát hiện qua review độc lập, 12/2026): 2 dòng chạy ĐỒNG
  // THỜI (Promise.all, đúng khuôn APPLY_ROW_CONCURRENCY) dùng CHUNG pool HO + CHUNG biến cooldown — dòng B
  // (CUST16) lỗi ETIMEOUT SAU 20ms thật, còn dòng A (CUST15) khởi động CÙNG LÚC nhưng chỉ hoàn tất THÀNH
  // CÔNG sau 150ms thật (SAU khi B đã ghi nhận cooldown). Bản ĐẦU (trước khi vá race condition) sẽ để
  // thành công MUỘN của A ghi đè/xoá MẤT cooldown B vừa set (vì A khởi động TRƯỚC lúc cooldown tồn tại,
  // không phải bằng chứng phục hồi THẬT) — khiến dòng C ngay sau đó KHÔNG còn được bảo vệ dù HO vừa lỗi. -----
  forceDelayMsForCustId = { custId: 'CUST15', delayMs: 150 };
  forceTimeoutForCustId = 'CUST16';
  {
    const [resultA, resultB] = await Promise.allSettled([
      dsmartSqlClient.insertWholesalePrice({ custId: 'CUST15', skuId: 'SKU01', price: 15000, frDate: '2026-12-01', toDate: '2026-12-31' }),
      dsmartSqlClient.insertWholesalePrice({ custId: 'CUST16', skuId: 'SKU01', price: 16000, frDate: '2026-12-01', toDate: '2026-12-31' })
    ]);
    check('Dòng A (CUST15, khởi động CÙNG LÚC nhưng chậm hơn) vẫn ghi THẬT thành công dù dòng B lỗi song song', resultA.status === 'fulfilled', resultA);
    check('Dòng B (CUST16, ETIMEOUT nhanh hơn) ném lỗi rõ ràng', resultB.status === 'rejected' && /treo thật/i.test(resultB.reason?.message || ''), resultB);
  }
  forceDelayMsForCustId = null;
  forceTimeoutForCustId = null;
  {
    let threw = false, err;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST17', skuId: 'SKU01', price: 17000, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    catch (e) { threw = true; err = e; }
    check('ĐIỂM MẤU CHỐT (vá race condition): cooldown của B KHÔNG bị xoá oan bởi thành công MUỘN của A -> dòng kế tiếp (CUST17) vẫn bị cooldown chặn',
      threw && /vừa lỗi.*chậm bất thường/i.test(err && err.message || ''), err && err.message);
  }
  // Dọn cooldown trước khi kết thúc file test.
  {
    const realDateNow = Date.now;
    Date.now = () => realDateNow() + 31000;
    try { await dsmartSqlClient.insertWholesalePrice({ custId: 'CUST17B', skuId: 'SKU01', price: 17100, frDate: '2026-12-01', toDate: '2026-12-31' }); }
    finally { Date.now = realDateNow; }
  }

  await dsmartSqlClient.closeDsmartPool();
  await dsmartSqlClient.closeAllStorePools();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch(err => { console.error('LỖI KHÔNG BẮT ĐƯỢC:', err); process.exit(1); });
