// tests/test-sales-quantity-sync-job.js — jobs/salesQuantitySync.js, mirror khuôn
// tests/test-inventory-recon.js (phần "jobs/inventorySync.js") — mock lib/appData.js (dùng CHUNG bởi
// CẢ jobs/inventorySync.js::resolveInventoryApiCreds() LẪN jobs/salesQuantitySync.js::shouldSyncNow())
// và lib/salesQuantitySnapshotStore.js qua require.cache, dựng server HTTP thật cục bộ cho API đối tác.
'use strict';
const http = require('http');
const assert = require('assert');

function makeFakeAppData(store) {
  const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    async getAppDataValue(key) { return clone(store[key] !== undefined ? store[key] : null); },
    async getAppDataValueCached(key) { return clone(store[key] !== undefined ? store[key] : null); },
    async setAppDataValue(key, value) { store[key] = clone(value); },
    async withLockedAppDataValue(key, mutatorFn) {
      const current = store[key] !== undefined ? clone(store[key]) : null;
      const next = await mutatorFn(current);
      store[key] = clone(next);
      return next;
    }
  };
}

function makeFakeSalesQuantitySnapshotStore(store) {
  const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    async getSalesQuantityForMaDiem(maDiem) {
      const snap = store.salesQuantitySnapshot;
      return snap && snap.byMaDiem && snap.byMaDiem[maDiem] ? clone(snap.byMaDiem[maDiem]) : null;
    },
    async getSalesQuantityMapForMaDiems(maDiems) {
      const snap = store.salesQuantitySnapshot;
      const out = {};
      if (snap && snap.byMaDiem) { for (const c of maDiems) { if (snap.byMaDiem[c]) out[c] = clone(snap.byMaDiem[c]); } }
      return out;
    },
    async replaceSalesQuantitySnapshot(byMaDiem, fetchedAt) {
      store.salesQuantitySnapshot = { byMaDiem: clone(byMaDiem), fetchedAt: fetchedAt.toISOString() };
    },
    async getSalesQuantitySnapshotStats() {
      const snap = store.salesQuantitySnapshot;
      return { storeCount: snap && snap.byMaDiem ? Object.keys(snap.byMaDiem).length : 0, lastFetchedAt: snap ? snap.fetchedAt : null };
    }
  };
}

// requireFreshSalesQuantitySync(store) — nạp lại CẢ jobs/inventorySync.js (vì jobs/salesQuantitySync.js
// require trực tiếp resolveInventoryApiCreds() từ đó) LẪN jobs/salesQuantitySync.js "sạch", trỏ
// lib/appData + lib/salesQuantitySnapshotStore bên trong sang fakeStore CHUNG — mô phỏng đúng 1 tiến
// trình PM2 MỚI, cùng đọc/ghi 1 "CSDL" chung.
function requireFreshSalesQuantitySync(store) {
  const appDataPath = require.resolve('../lib/appData');
  const snapshotStorePath = require.resolve('../lib/salesQuantitySnapshotStore');
  const inventorySyncPath = require.resolve('../jobs/inventorySync');
  const jobPath = require.resolve('../jobs/salesQuantitySync');
  require.cache[appDataPath] = { id: appDataPath, filename: appDataPath, loaded: true, exports: makeFakeAppData(store) };
  require.cache[snapshotStorePath] = { id: snapshotStorePath, filename: snapshotStorePath, loaded: true, exports: makeFakeSalesQuantitySnapshotStore(store) };
  delete require.cache[inventorySyncPath];
  delete require.cache[jobPath];
  const mod = require('../jobs/salesQuantitySync');
  return {
    ...mod,
    cleanup: () => {
      delete require.cache[appDataPath];
      delete require.cache[snapshotStorePath];
      delete require.cache[inventorySyncPath];
      delete require.cache[jobPath];
    }
  };
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.message}`); }
}
function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  console.log('== jobs/salesQuantitySync.js ==');

  await test('Thiếu BRGMART_INVENTORY_API_KEY -> tự vô hiệu hoá (TÁI DÙNG đúng resolveInventoryApiCreds), KHÔNG throw', async () => {
    delete process.env.BRGMART_INVENTORY_API_KEY;
    const store = {};
    const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
    try {
      const result = await syncTodaySalesQuantity();
      assert.strictEqual(result.skipped, true);
      assert.strictEqual(store.salesQuantitySnapshot, undefined, 'bỏ qua hoàn toàn thì không được ghi gì vào "CSDL"');
    } finally { cleanup(); }
  });

  await test('Có API key, đồng bộ thành công -> gộp theo maDiem rồi theo maHang (CỘNG DỒN nếu trùng, đúng tinh thần phòng thủ)', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        rows: [
          { maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 3 },
          { maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 2 }, // trùng maHang cùng maDiem -> phải cộng dồn thành 5
          { maHang: 'B', maDiem: '001', ngay: '2026-12-18', soLuongBan: 7 }
        ]
      }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        const result = await syncTodaySalesQuantity();
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.storeCount, 2);
        assert.ok(store.salesQuantitySnapshot, 'phải có key "salesQuantitySnapshot" trong store sau khi đồng bộ');
        assert.strictEqual(store.salesQuantitySnapshot.byMaDiem['004'].byMaHang.A, 5, 'phải cộng dồn 3+2=5 cho maHang A trùng trong cùng maDiem 004');
        assert.strictEqual(store.salesQuantitySnapshot.byMaDiem['001'].byMaHang.B, 7);
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('LỖI THẬT (12/2026, Nhật Ký Lỗi Hệ Thống sau khi BRGMART cấp quyền): `ngay` đối tác trả về DÀI HƠN 10 ký tự (kèm giờ/timezone) phải bị CHUẨN HOÁ về đúng 10 ký tự trước khi ghi, không được giữ nguyên (sẽ làm hỏng gói tin TDS do cột SQL NVARCHAR(10))', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        rows: [
          { maHang: 'A', maDiem: '004', ngay: '2026-12-18T00:00:00.000Z', soLuongBan: 3 }
        ]
      }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        const result = await syncTodaySalesQuantity();
        assert.strictEqual(result.ok, true);
        const ngay = store.salesQuantitySnapshot.byMaDiem['004'].ngay;
        assert.ok(ngay.length <= 10, `"ngay" phải được cắt về tối đa 10 ký tự trước khi ghi SQL (NVARCHAR(10)), thực tế dài ${ngay.length}: "${ngay}"`);
        assert.strictEqual(ngay, '2026-12-18', `"ngay" phải đúng phần ngày YYYY-MM-DD, thực tế: "${ngay}"`);
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('Chu kỳ 20 phút: force=false lần 2 ngay sau lần 1 -> bỏ qua (skipped), KHÔNG gọi lại đối tác', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        const first = await syncTodaySalesQuantity({ force: false });
        assert.strictEqual(first.ok, true);
        assert.strictEqual(callCount, 1);
        const second = await syncTodaySalesQuantity({ force: false });
        assert.strictEqual(second.skipped, true, 'lần 2 ngay sau lần 1 (chưa tới 20 phút) phải bị bỏ qua');
        assert.strictEqual(callCount, 1, 'KHÔNG được gọi lại đối tác khi chưa tới chu kỳ');
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('force=true BỎ QUA kiểm tra chu kỳ -> luôn gọi lại đối tác (dùng khi route /sales-quantity fire-and-forget mở tab)', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        await syncTodaySalesQuantity({ force: true });
        await syncTodaySalesQuantity({ force: true });
        assert.strictEqual(callCount, 2, 'force=true phải luôn gọi lại, không bị chặn bởi chu kỳ 20 phút');
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('401 từ đối tác (mục 9: báo cáo chưa được bật cho API Key) -> trả {ok:false, error}, KHÔNG throw, giữ nguyên cache cũ', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Report not enabled' }));
    });
    const store = { salesQuantitySnapshot: { byMaDiem: { '004': { byMaHang: { OLD: 99 }, ngay: '2026-12-17' } }, fetchedAt: '2026-12-17T10:00:00.000Z' } };
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        const result = await syncTodaySalesQuantity({ force: true });
        assert.strictEqual(result.ok, false);
        assert.ok(result.error);
        assert.strictEqual(store.salesQuantitySnapshot.byMaDiem['004'].byMaHang.OLD, 99, 'cache cũ phải giữ nguyên khi lượt đồng bộ mới lỗi');
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('getSalesQuantitySyncStatus() phản ánh đúng configured/cachedStoreCount sau khi đồng bộ', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }, { maHang: 'B', maDiem: '001', ngay: '2026-12-18', soLuongBan: 2 }] }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, getSalesQuantitySyncStatus, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        await syncTodaySalesQuantity({ force: true });
        const status = await getSalesQuantitySyncStatus();
        assert.strictEqual(status.configured, true);
        assert.strictEqual(status.cachedStoreCount, 2);
        assert.ok(status.lastSyncSuccessAt);
        assert.strictEqual(status.lastSyncError, null);
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  console.log(`\n== Kết quả: ${passed} passed, ${failed} failed ==`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error('Lỗi không mong đợi:', err); process.exit(1); });
