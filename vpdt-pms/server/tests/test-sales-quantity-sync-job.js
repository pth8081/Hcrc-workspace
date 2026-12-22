// tests/test-sales-quantity-sync-job.js — jobs/salesQuantitySync.js, mirror khuôn
// tests/test-inventory-recon.js (phần "jobs/inventorySync.js") — mock lib/appData.js (dùng CHUNG bởi
// CẢ jobs/inventorySync.js::resolveInventoryApiCreds() LẪN jobs/salesQuantitySync.js::shouldSyncNow())
// và lib/salesQuantitySnapshotStore.js qua require.cache, dựng server HTTP thật cục bộ cho API đối tác.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

// strict (12/2026, LỖI THẬT phát hiện qua Nhật Ký Lỗi Hệ Thống production — mock CŨ coi key chưa tồn
// tại CŨNG NHƯ null, KHÁC HẲN lib/appData.js thật: withLockedAppDataValue() THẬT đòi hỏi dòng đã CÓ
// SẴN trong dbo.AppData, throw "Key không tồn tại..." nếu chưa — mock cũ "dễ dãi" này là lý do bug THẬT
// không bị bộ test cũ bắt được) — strict=true mô phỏng ĐÚNG hành vi throw đó, chỉ setAppDataValue() mới
// tạo được dòng mới (upsert, giống MERGE thật).
function makeFakeAppData(store, { strict = false } = {}) {
  const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    async getAppDataValue(key) { return clone(store[key] !== undefined ? store[key] : null); },
    async getAppDataValueCached(key) { return clone(store[key] !== undefined ? store[key] : null); },
    async setAppDataValue(key, value) { store[key] = clone(value); },
    // setAppDataValueIfMissing — INSERT-ONLY (vá race condition agent review phát hiện ở hotfix #2):
    // CHỈ ghi nếu key CHƯA có, không ghi đè nếu đã tồn tại (mirror ĐÚNG MERGE ... WHEN NOT MATCHED thật,
    // KHÔNG có nhánh WHEN MATCHED như setAppDataValue() ở trên).
    async setAppDataValueIfMissing(key, value) { if (store[key] === undefined) store[key] = clone(value); },
    async withLockedAppDataValue(key, mutatorFn) {
      if (strict && store[key] === undefined) throw new Error(`Key không tồn tại trong AppData: ${key}`);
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
function requireFreshSalesQuantitySync(store, appDataOpts) {
  const appDataPath = require.resolve('../lib/appData');
  const snapshotStorePath = require.resolve('../lib/salesQuantitySnapshotStore');
  const inventorySyncPath = require.resolve('../jobs/inventorySync');
  const jobPath = require.resolve('../jobs/salesQuantitySync');
  require.cache[appDataPath] = { id: appDataPath, filename: appDataPath, loaded: true, exports: makeFakeAppData(store, appDataOpts) };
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

  await test('Chu kỳ 30 phút: force=false lần 2 ngay sau lần 1 -> bỏ qua (skipped), KHÔNG gọi lại đối tác', async () => {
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
        assert.strictEqual(second.skipped, true, 'lần 2 ngay sau lần 1 (chưa tới 30 phút) phải bị bỏ qua');
        assert.strictEqual(callCount, 1, 'KHÔNG được gọi lại đối tác khi chưa tới chu kỳ');
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('Đúng mốc 30 phút: lần trước cách 25 phút -> chưa gọi; cách 31 phút -> gọi lại', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = { salesQuantitySyncState: { lastSyncAt: new Date(Date.now() - 25 * 60000).toISOString() } };
    try {
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${server.address().port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store);
      try {
        assert.strictEqual((await syncTodaySalesQuantity()).skipped, true);
        assert.strictEqual(callCount, 0);
        store.salesQuantitySyncState = { lastSyncAt: new Date(Date.now() - 31 * 60000).toISOString() };
        await syncTodaySalesQuantity();
        assert.strictEqual(callCount, 1);
      } finally { cleanup(); }
    } finally {
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('LỖI THẬT (12/2026, Nhật Ký Lỗi Hệ Thống production — "Key không tồn tại trong AppData: salesQuantitySyncState" lặp lại VÔ THỜI HẠN mỗi 5 phút): key CHƯA TỪNG được seed (mock strict, mô phỏng ĐÚNG hành vi withLockedAppDataValue thật đòi dòng có sẵn) -> PHẢI tự mồi key, KHÔNG log lỗi, VÀ chu kỳ 30 phút phải THỰC SỰ có hiệu lực ngay từ lần đầu', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = {}; // RỖNG HOÀN TOÀN — đúng tình huống thật: key 'salesQuantitySyncState' chưa từng seed.
    const consoleErrors = [];
    const originalConsoleError = console.error;
    console.error = (...args) => { consoleErrors.push(args.join(' ')); };
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store, { strict: true });
      try {
        const first = await syncTodaySalesQuantity({ force: false });
        assert.strictEqual(first.ok, true, 'lần đầu (key chưa seed) vẫn phải đồng bộ thành công');
        assert.strictEqual(callCount, 1);
        assert.ok(store.salesQuantitySyncState !== undefined, 'phải TỰ TẠO (seed) key salesQuantitySyncState sau lần gọi đầu, không được để trống mãi');
        const noisy = consoleErrors.find((m) => m.includes('không khoá được trạng thái chu kỳ'));
        assert.ok(!noisy, `KHÔNG được log lỗi "không khoá được trạng thái chu kỳ" ở lần đầu (key đã được mồi trước khi khoá), thực tế: ${JSON.stringify(consoleErrors)}`);
        // Xác nhận chu kỳ 30 phút giờ THỰC SỰ có hiệu lực (trước khi vá, key không bao giờ seed được nên
        // throttle này KHÔNG BAO GIỜ chặn, job gọi đối tác mỗi 5 phút/lần thay vì đúng 30 phút).
        const second = await syncTodaySalesQuantity({ force: false });
        assert.strictEqual(second.skipped, true, 'lần 2 ngay sau lần 1 phải bị bỏ qua (chu kỳ 30 phút phải THỰC SỰ có hiệu lực)');
        assert.strictEqual(callCount, 1, 'KHÔNG được gọi lại đối tác ở lần 2 (chứng minh throttle hoạt động thật, không chỉ "trông như hoạt động")');
      } finally { cleanup(); }
    } finally {
      console.error = originalConsoleError;
      server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('Vá race condition (agent review phát hiện): tiến trình B "mồi" CHẬM HƠN KHÔNG được ghi đè state tiến trình A vừa ghi xong qua withLockedAppDataValue', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = {};
    try {
      const port = server.address().port;
      process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
      process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${port}`;
      // Tiến trình A: chạy ĐẦY ĐỦ shouldSyncNow() (mồi + khoá + ghi lastSyncAt thật) trên store CHUNG.
      const { syncTodaySalesQuantity, cleanup } = requireFreshSalesQuantitySync(store, { strict: true });
      try {
        await syncTodaySalesQuantity({ force: false });
        const afterA = JSON.parse(JSON.stringify(store.salesQuantitySyncState));
        assert.ok(afterA && afterA.lastSyncAt, 'Tiến trình A phải đã ghi lastSyncAt thật vào store chung');
        // Tiến trình B: "mồi" CHẬM HƠN (giống kịch bản race agent review mô tả — B đọc thấy null TRƯỚC
        // khi A commit xong, nhưng tới lúc B thực sự gọi bước mồi thì A đã ghi xong rồi) — gọi THẲNG
        // setAppDataValueIfMissing() y hệt code thật gọi (qua ĐÚNG module fake appData đang nằm trong
        // require.cache nhờ requireFreshSalesQuantitySync() ở trên), với key ĐÃ CÓ SẴN giá trị thật của A.
        const { setAppDataValueIfMissing } = require('../lib/appData');
        await setAppDataValueIfMissing('salesQuantitySyncState', {});
        assert.deepStrictEqual(store.salesQuantitySyncState, afterA, 'LỖI RACE: bước "mồi" của tiến trình B KHÔNG được ghi đè/xoá mất lastSyncAt tiến trình A vừa ghi xong');
        // Guard tĩnh bổ sung (mock trên chạy đồng bộ nên KHÔNG thể tự ép xảy ra race thật giữa 2 lượt
        // gọi song song — test trên chỉ xác nhận ĐÚNG setAppDataValueIfMissing() có an toàn INSERT-ONLY,
        // không tự xác nhận job THẬT có gọi đúng hàm này hay lỡ quay lại dùng setAppDataValue() upsert):
        // đọc thẳng mã nguồn, xác nhận dòng mồi key gọi ĐÚNG setAppDataValueIfMissing(), không phải
        // setAppDataValue().
        const jobSrc = fs.readFileSync(path.join(__dirname, '..', 'jobs', 'salesQuantitySync.js'), 'utf8');
        assert.ok(/setAppDataValueIfMissing\(\s*['"]salesQuantitySyncState['"]/.test(jobSrc),
          'jobs/salesQuantitySync.js PHẢI mồi key salesQuantitySyncState qua setAppDataValueIfMissing() (INSERT-ONLY), KHÔNG được quay lại dùng setAppDataValue() (upsert, có thể ghi đè race)');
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
        assert.strictEqual(callCount, 2, 'force=true phải luôn gọi lại, không bị chặn bởi chu kỳ 30 phút');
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

  await test('Đối tác trả RỖNG: giữ số đã lưu, báo EMPTY, không cho chạy tự động "Đã bán hết"; có số lại thì hết ghi chú; lỗi thì ghi chú không lộ chi tiết', async () => {
    let mode = 'empty';
    const server = await startServer((req, res) => {
      res.writeHead(mode === 'err' ? 404 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(mode === 'err' ? { error: 'bí mật nội bộ' } : { rows: mode === 'empty' ? [] : [{ maHang: 'A', maDiem: '004', ngay: '2026-12-18', soLuongBan: 1 }] }));
    });
    const store = { salesQuantitySnapshot: { byMaDiem: { '004': { byMaHang: { OLD: 9 } } }, fetchedAt: new Date().toISOString() } };
    process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
    process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${server.address().port}`;
    const { syncTodaySalesQuantity, getSalesQuantitySyncNote, isFetchedToday, cleanup } = requireFreshSalesQuantitySync(store);
    try {
      const r = await syncTodaySalesQuantity({ force: true });
      assert.ok(r.ok && r.skipped, 'skipped để server.js không chạy runShelfAutoSoldOut');
      assert.strictEqual(store.salesQuantitySnapshot.byMaDiem['004'].byMaHang.OLD, 9);
      assert.ok((await getSalesQuantitySyncNote()).includes('chưa có số bán hôm nay'));
      mode = 'ok'; await syncTodaySalesQuantity({ force: true });
      assert.strictEqual(await getSalesQuantitySyncNote(), '');
      mode = 'err'; await syncTodaySalesQuantity({ force: true });
      const note = await getSalesQuantitySyncNote();
      assert.ok(note.includes('bị lỗi') && !note.includes('bí mật'), note);
      assert.ok(isFetchedToday(new Date()) && !isFetchedToday(new Date(Date.now() - 86400e3)) && !isFetchedToday(null));
    } finally {
      cleanup(); server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY; delete process.env.BRGMART_INVENTORY_API_BASE_URL;
    }
  });

  await test('Tải vắt qua nửa đêm: bỏ số của ngày cũ, lượt sau được chạy ngay; đang có số thì không báo EMPTY', async () => {
    const RealDate = Date;
    let now = new RealDate(2026, 11, 22, 23, 59, 40).getTime();
    const server = await startServer((req, res) => {
      now = new RealDate(2026, 11, 23, 0, 0, 15).getTime();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'X', maDiem: '004', ngay: '2026-12-22', soLuongBan: 50 }] }));
    });
    const store = {};
    process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
    process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${server.address().port}`;
    const { syncTodaySalesQuantity, getSalesQuantitySyncNote, cleanup } = requireFreshSalesQuantitySync(store);
    global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
    try {
      const r = await syncTodaySalesQuantity();
      assert.ok(r.skipped, 'không được chạy tự động "Đã bán hết" với số hôm qua');
      assert.strictEqual(store.salesQuantitySnapshot, undefined, 'không lưu số hôm qua');
      assert.strictEqual(store.salesQuantitySyncState.lastSyncAt, null);
      store.salesQuantitySyncState.lastResult = { status: 'EMPTY', at: new RealDate().toISOString() };
      assert.strictEqual(await getSalesQuantitySyncNote({ hasData: true }), '');
      assert.notStrictEqual(await getSalesQuantitySyncNote(), '');
    } finally {
      global.Date = RealDate; cleanup(); server.close();
      delete process.env.BRGMART_INVENTORY_API_KEY; delete process.env.BRGMART_INVENTORY_API_BASE_URL;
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
