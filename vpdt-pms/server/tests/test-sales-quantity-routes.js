// tests/test-sales-quantity-routes.js — 3 route mới "Số Lượng Bán" (GET /api/shelf-stock/sales-quantity,
// /sales-quantity/report-all, /sales-quantity/report-range) trong routes/shelfStock.js. CÙNG khuôn
// tests/test-store-external-codes-admin-gate.js: chạy THẬT router express (routes/shelfStock.js) trong
// tiến trình Node, chỉ giả lập lib/auth + lib/appData + lib/salesQuantitySnapshotStore qua require.cache
// — KHÔNG mock lib/salesQuantityApiClient.js (để /report-range thật sự gọi sang 1 server HTTP cục bộ mô
// phỏng đối tác, kiểm chứng đúng luồng end-to-end: xác thực -> phạm vi siêu thị -> gọi đối tác -> cộng
// dồn theo dept -> trả về).
'use strict';
const http = require('http');
const path = require('path');

let PORT = 0;
let PARTNER_PORT = 0;

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

const STORE_A = { username: 'nva', name: 'NV Siêu Thị A', dept: 'Siêu Thị A', perms: { shelfRecordCreate: true }, active: true };
const STORE_B = { username: 'nvb', name: 'NV Siêu Thị B', dept: 'Siêu Thị B', perms: { shelfRecordCreate: true }, active: true };
const ADMIN = { username: 'admin', name: 'Quản Trị', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true };
const USERS = [STORE_A, STORE_B, ADMIN];

const STORES = ['Siêu Thị A', 'Siêu Thị B'];
const ORIGINAL_STORE_EXTERNAL_CODES = { 'Siêu Thị A': '004', 'Siêu Thị B': '001' };
const APP_DATA = {
  stores: STORES,
  storeExternalCodes: { ...ORIGINAL_STORE_EXTERNAL_CODES },
  inventoryApiConfig: null, // ép rơi về nguồn .env (giống requireFreshInventorySync trong test khác)
  // Khoá CHU KỲ 20 phút "vừa chạy xong" NGAY TỪ ĐẦU — 2 route /sales-quantity, /sales-quantity/report-
  // all đều tự kích hoạt đồng bộ NỀN (fire-and-forget, KHÔNG await) mỗi lần gọi; nếu để nó thật sự chạy
  // sẽ ghi đè race SNAPSHOT đang test (replaceSalesQuantitySnapshot() luôn REPLACE TOÀN BỘ) tại 1 thời
  // điểm không chắc chắn giữa các test case — khoá sẵn chu kỳ để fire-and-forget luôn bị `shouldSyncNow`
  // chặn (skipped) trong suốt file test NÀY, vì hành vi ĐÚNG của bản thân job nền đã có
  // tests/test-sales-quantity-sync-job.js kiểm riêng, file này chỉ cần kiểm ĐÚNG route dựa trên snapshot
  // CÓ SẴN.
  salesQuantitySyncState: { lastSyncAt: new Date().toISOString() }
};

const SNAPSHOT = { byMaDiem: {} };

function resetSnapshot() {
  SNAPSHOT.byMaDiem = {
    '004': { byMaHang: { SKU1: 10 }, ngay: '2026-12-18', fetchedAt: new Date().toISOString() },
    '001': { byMaHang: { SKU2: 20 }, ngay: '2026-12-18', fetchedAt: new Date().toISOString() }
  };
}

let CURRENT_USERNAME = STORE_A.username;

stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const fresh = USERS.find(u => u.username === CURRENT_USERNAME);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
  getAppDataValueCached: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
  setAppDataValue: async (key, value) => { APP_DATA[key] = value; },
  withLockedAppDataValue: async (key, fn) => {
    const current = key in APP_DATA ? APP_DATA[key] : null;
    const next = await fn(current);
    APP_DATA[key] = next;
    return next;
  }
});

stubModule('lib/salesQuantitySnapshotStore', {
  getSalesQuantityForMaDiem: async (maDiem) => SNAPSHOT.byMaDiem[maDiem] || null,
  getSalesQuantityMapForMaDiems: async (maDiems) => {
    const out = {};
    for (const c of maDiems) { if (SNAPSHOT.byMaDiem[c]) out[c] = SNAPSHOT.byMaDiem[c]; }
    return out;
  },
  replaceSalesQuantitySnapshot: async (byMaDiem, fetchedAt) => { SNAPSHOT.byMaDiem = byMaDiem; },
  getSalesQuantitySnapshotStats: async () => ({ storeCount: Object.keys(SNAPSHOT.byMaDiem).length, lastFetchedAt: null })
});

// v32.93: số bán các ngày đã qua. DAILY = null: chưa có bảng.
let DAILY = null, SHELF = [];
const inRange = (from, to) => Object.keys(DAILY).filter(d => d >= from && d <= to);
stubModule('lib/salesQuantityDailyStore', {
  getCompletedDays: async (from, to) => (DAILY ? new Map(inRange(from, to).map(d => [d, new Date()])) : null),
  getDailySalesForMaDiems: async (codes, from, to) => (DAILY ? Object.fromEntries(codes.map(c => [c, new Map(inRange(from, to).filter(d => DAILY[d][c]).map(d => [d, DAILY[d][c]]))])) : null)
});
const realStore = require('../lib/recordStore');
stubModule('lib/recordStore', { ...realStore, getAllForCollection: async (c) => (c === 'shelfRecords' ? SHELF : []) });

const express = require('express');
const { createRunner, assertEqual, assertIncludes } = require('./testHarness');
const shelfStockRoutes = require('../routes/shelfStock');

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/shelf-stock', shelfStockRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

// Server mô phỏng đối tác BRGMART — handler THAY ĐỔI ĐƯỢC theo từng test qua `partnerHandler` (đồng bộ
// nền fire-and-forget ở 2 route /sales-quantity, /sales-quantity/report-all CŨNG gọi sang server này —
// mặc định trả rows rỗng để không làm nhiễu SNAPSHOT test đang kiểm).
let partnerHandler = (req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ rows: [] })); };
function startPartnerServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => partnerHandler(req, res));
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PARTNER_PORT = server.address().port; resolve(server); });
  });
}

async function api(method, urlPath, asUser) {
  if (asUser) CURRENT_USERNAME = asUser.username;
  const res = await fetch(`http://127.0.0.1:${PORT}${urlPath}`, { method });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

async function main() {
  process.env.BRGMART_INVENTORY_API_KEY = 'test-key';
  const partnerServer = await startPartnerServer();
  process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${PARTNER_PORT}`;
  const server = await startApp();
  const run = createRunner();

  try {
    await run.run('GET /sales-quantity — siêu thị A xem đúng SKU1 của Mã Điểm 004 của chính mình', async () => {
      resetSnapshot();
      const res = await api('GET', '/api/shelf-stock/sales-quantity', STORE_A);
      assertEqual(res.status, 200);
      assertEqual(res.body.byMaHang.SKU1, 10);
      assertEqual(res.body.maDiem, '004');
    });

    await run.run('GET /sales-quantity — siêu thị B xem đúng SKU2 của Mã Điểm 001, KHÔNG thấy SKU1 của A', async () => {
      resetSnapshot();
      const res = await api('GET', '/api/shelf-stock/sales-quantity', STORE_B);
      assertEqual(res.status, 200);
      assertEqual(res.body.byMaHang.SKU2, 20);
      assertEqual(res.body.byMaHang.SKU1, undefined, 'siêu thị B KHÔNG được thấy dữ liệu của siêu thị A');
    });

    await run.run('GET /sales-quantity — siêu thị chưa cấu hình Mã Điểm -> 404 rõ ràng', async () => {
      resetSnapshot();
      delete APP_DATA.storeExternalCodes['Siêu Thị B'];
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity', STORE_B);
        assertEqual(res.status, 404);
        assertIncludes(res.body.error, 'chưa cấu hình Mã Điểm');
      } finally { APP_DATA.storeExternalCodes = { ...ORIGINAL_STORE_EXTERNAL_CODES }; }
    });

    await run.run('GET /sales-quantity — chưa có Số Lượng Bán trong snapshot (job chưa chạy lần nào) -> 404 rõ ràng, KHÔNG 500', async () => {
      SNAPSHOT.byMaDiem = {}; // trống hoàn toàn
      const res = await api('GET', '/api/shelf-stock/sales-quantity', STORE_A);
      assertEqual(res.status, 404);
      assertIncludes(res.body.error, 'Chưa có dữ liệu');
    });

    await run.run('GET /sales-quantity — thiếu cấu hình API đối tác -> 503, KHÔNG lộ lỗi 500', async () => {
      resetSnapshot();
      const savedKey = process.env.BRGMART_INVENTORY_API_KEY;
      delete process.env.BRGMART_INVENTORY_API_KEY;
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity', STORE_A);
        assertEqual(res.status, 503);
      } finally { process.env.BRGMART_INVENTORY_API_KEY = savedKey; }
    });

    await run.run('GET /sales-quantity/report-all — admin (xem tất cả) thấy ĐỦ CẢ 2 siêu thị, đúng (dept -> {maHang: qty})', async () => {
      resetSnapshot();
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-all', ADMIN);
      assertEqual(res.status, 200);
      assertEqual(res.body.byDept['Siêu Thị A'].SKU1, 10);
      assertEqual(res.body.byDept['Siêu Thị B'].SKU2, 20);
    });

    await run.run('GET /sales-quantity/report-all — nhân viên 1 siêu thị (không admin/shelfReportView) CHỈ thấy đúng dept của mình', async () => {
      resetSnapshot();
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-all', STORE_A);
      assertEqual(res.status, 200);
      assertEqual(Object.keys(res.body.byDept).length, 1, 'chỉ được thấy ĐÚNG 1 siêu thị của chính mình');
      assertEqual(res.body.byDept['Siêu Thị A'].SKU1, 10);
      assertEqual(res.body.byDept['Siêu Thị B'], undefined, 'KHÔNG được thấy siêu thị khác');
    });

    await run.run('Số của HÔM QUA còn sót lại không được hiện thành "hôm nay" (cả 2 route), và nói rõ vì sao', async () => {
      resetSnapshot();
      SNAPSHOT.byMaDiem['004'].fetchedAt = new Date(Date.now() - 26 * 3600e3).toISOString();
      APP_DATA.salesQuantitySyncState = { ...APP_DATA.salesQuantitySyncState, lastResult: { status: 'ERROR', at: new Date().toISOString() } };
      delete APP_DATA.storeExternalCodes['Siêu Thị B'];
      try {
        const one = await api('GET', '/api/shelf-stock/sales-quantity', STORE_A);
        assertEqual(one.status, 404); assertIncludes(one.body.error, '004'); assertIncludes(one.body.error, 'bị lỗi');
        const all = await api('GET', '/api/shelf-stock/sales-quantity/report-all', ADMIN);
        assertEqual(JSON.stringify([all.body.byDept, all.body.noData, all.body.noCode]), JSON.stringify([{}, ['Siêu Thị A'], ['Siêu Thị B']]));
        assertIncludes(all.body.note, 'bị lỗi');
        const own = await api('GET', '/api/shelf-stock/sales-quantity/report-all', STORE_A);
        assertEqual(own.body.noCode.length, 0, 'Không lộ tên siêu thị ngoài phạm vi');
      } finally { APP_DATA.storeExternalCodes = { ...ORIGINAL_STORE_EXTERNAL_CODES }; delete APP_DATA.salesQuantitySyncState.lastResult; resetSnapshot(); }
    });

    const dayAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    await run.run('GET /sales-quantity/history (v32.93) — chưa có bảng → ready:false, không lỗi', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/history', ADMIN);
      assertEqual(res.status, 200, 'status'); assertEqual(res.body.ready, false, 'ready');
    });
    await run.run('GET /sales-quantity/history — đúng số từ lúc đếm, 7/30 ngày; nhân viên không thấy siêu thị khác', async () => {
      DAILY = { [dayAgo(1)]: { '004': { SKU1: 2, NGOAIKE: 9 }, '001': { SKU2: 4 } }, [dayAgo(3)]: { '004': { SKU1: 1 } }, [dayAgo(20)]: { '004': { SKU1: 30 } }, [dayAgo(30)]: { '004': { SKU1: 500 } } };
      const at = (n) => `09:00:00 ${dayAgo(n).split('-').reverse().join('/')}`;
      SHELF = [{ id: 1, dept: 'Siêu Thị A', maHang: 'SKU1', quantity: 10, createdAt: at(5) }, { id: 2, dept: 'Siêu Thị B', maHang: 'SKU2', quantity: 10, createdAt: at(5) }];
      try {
        const all = (await api('GET', '/api/shelf-stock/sales-quantity/history', ADMIN)).body;
        assertEqual(JSON.stringify(all.byDept['Siêu Thị A']), JSON.stringify({ prior: { 1: { q: 3, at: at(5) } }, s6: { SKU1: 3 }, s29: { SKU1: 33 } }), 'siêu thị A');
        assertEqual(`${all.have6}/${all.have29}`, '2/3', 'số ngày đã có');
        assertEqual(all.byDept['Siêu Thị B'].prior[2].q, 4, 'siêu thị B');
        for (const q of ['', '?own=1']) {
          const mine = (await api('GET', `/api/shelf-stock/sales-quantity/history${q}`, STORE_A)).body;
          assertEqual(Object.keys(mine.byDept).join(), 'Siêu Thị A', 'chỉ siêu thị mình ' + q);
        }
      } finally { DAILY = null; SHELF = []; }
    });
    await run.run('GET /sales-quantity/report-range — ngày đã lưu lấy từ CSDL, chỉ hỏi đối tác ngày thiếu và hôm nay', async () => {
      const seen = [];
      const prev = partnerHandler;
      partnerHandler = (req, res) => { seen.push(new URL(req.url, 'http://x').searchParams.get('eventDate[from]')); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ rows: [{ maDiem: '004', maHang: 'SKU1', soLuongBan: 1 }] })); };
      DAILY = { [dayAgo(0)]: { '004': { SKU1: 999 } }, [dayAgo(1)]: { '004': { SKU1: 5 } }, [dayAgo(3)]: { '004': { SKU1: 7 }, '001': { SKU2: 3 } } };
      try {
        const res = await api('GET', `/api/shelf-stock/sales-quantity/report-range?dateFrom=${dayAgo(3)}&dateTo=${dayAgo(0)}`, STORE_A);
        assertEqual(seen.join(), `${dayAgo(2)},${dayAgo(0)}`, 'ngày gọi đối tác');
        assertEqual(JSON.stringify(res.body.byDept), JSON.stringify({ 'Siêu Thị A': { SKU1: 14 } }), 'tổng');
      } finally { DAILY = null; partnerHandler = prev; }
    });
    await run.run('GET /sales-quantity/report-range — thiếu dateFrom/dateTo -> 400 rõ ràng', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range', ADMIN);
      assertEqual(res.status, 400);
      assertIncludes(res.body.error, 'dateFrom');
    });

    await run.run('GET /sales-quantity/report-range — sai định dạng ngày -> 400', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=18-12-2026&dateTo=2026-12-18', ADMIN);
      assertEqual(res.status, 400);
    });

    await run.run('GET /sales-quantity/report-range — dateTo trước dateFrom -> 400', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-18&dateTo=2026-12-01', ADMIN);
      assertEqual(res.status, 400);
      assertIncludes(res.body.error, 'sau hoặc bằng');
    });

    await run.run('GET /sales-quantity/report-range — khoảng ngày vượt quá 31 ngày (giới hạn đối tác bản 1.1) -> 400, không gọi đối tác', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-11-01&dateTo=2026-12-02', ADMIN);
      assertEqual(res.status, 400);
      assertIncludes(res.body.error, 'tối đa 31 ngày');
    });

    await run.run('GET /sales-quantity/report-range — đúng 31 ngày -> hợp lệ, gọi 31 lần, mỗi lần đúng 1 ngày', async () => {
      const prevHandler = partnerHandler;
      const days = [];
      partnerHandler = (req, res) => {
        const q = new URL(req.url, 'http://localhost').searchParams;
        assertEqual(q.get('eventDate[from]'), q.get('eventDate[to]'));
        assertIncludes(q.get('fields'), 'maKho');
        days.push(q.get('eventDate[from]'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ rows: [] }));
      };
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-11-15&dateTo=2026-12-15', ADMIN);
        assertEqual(res.status, 200);
        assertEqual(days.length, 31);
        assertEqual(days[0], '2026-11-15');
        assertEqual(days[16], '2026-12-01');
        assertEqual(days[30], '2026-12-15');
        assertEqual(new Set(days).size, 31);
      } finally { partnerHandler = prevHandler; }
    });

    await run.run('GET /sales-quantity/report-range — gọi THẬT sang đối tác (live), cộng dồn đúng theo dept+maHang, admin thấy đủ 2 siêu thị', async () => {
      const prevHandler = partnerHandler;
      partnerHandler = (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        assertEqual(url.pathname, '/api/v1/reports/san-luong-ban-sku/run');
        const day = url.searchParams.get('eventDate[from]');
        assertEqual(url.searchParams.get('eventDate[to]'), day);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          rows: [
            { maHang: 'SKU1', maDiem: '004', ngay: '2026-12-01', soLuongBan: 3 },
            { maHang: 'SKU1', maDiem: '004', ngay: '2026-12-02', soLuongBan: 4 }, // cùng maHang/dept khác ngày -> phải cộng dồn thành 7
            { maHang: 'SKU2', maDiem: '001', ngay: '2026-12-01', soLuongBan: 9 },
            { maHang: 'SKU_NGOAI_PHAM_VI', maDiem: '999-khong-co-trong-he-thong', ngay: '2026-12-01', soLuongBan: 100 } // Mã Điểm không map được dept -> phải BỊ LOẠI, không lộ ra byDept
          ].filter(r => r.ngay === day)
        }));
      };
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-01&dateTo=2026-12-17', ADMIN);
        assertEqual(res.status, 200);
        assertEqual(res.body.dayCount, 17);
        assertEqual(res.body.byDept['Siêu Thị A'].SKU1, 7, 'phải cộng dồn 3+4=7 cho SKU1 trùng dept qua nhiều ngày');
        assertEqual(res.body.byDept['Siêu Thị B'].SKU2, 9);
        assertEqual(Object.values(res.body.byDept).some(d => d.SKU_NGOAI_PHAM_VI), false, 'Mã Điểm lạ (không thuộc siêu thị nào đã cấu hình) không được lọt vào kết quả');
      } finally { partnerHandler = prevHandler; }
    });

    await run.run('GET /sales-quantity/report-range — nhân viên 1 siêu thị gọi -> KHÔNG được thấy dữ liệu dept khác (dù đối tác trả cả 2)', async () => {
      const prevHandler = partnerHandler;
      partnerHandler = (req, res) => {
        const day = new URL(req.url, 'http://localhost').searchParams.get('eventDate[from]');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          rows: [
            { maHang: 'SKU1', maDiem: '004', ngay: '2026-12-01', soLuongBan: 5 },
            { maHang: 'SKU2', maDiem: '001', ngay: '2026-12-01', soLuongBan: 8 }
          ].filter(r => r.ngay === day)
        }));
      };
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-01&dateTo=2026-12-17', STORE_A);
        assertEqual(res.status, 200);
        assertEqual(res.body.byDept['Siêu Thị A'].SKU1, 5);
        assertEqual(res.body.byDept['Siêu Thị B'], undefined, 'nhân viên siêu thị A tuyệt đối KHÔNG được thấy dữ liệu siêu thị B dù đối tác trả về cả 2');
      } finally { partnerHandler = prevHandler; }
    });

    await run.run('GET /sales-quantity/report-range — nhờ đối tác lọc đúng Mã Điểm trong phạm vi được xem, ?dept= chỉ thu hẹp', async () => {
      const prevHandler = partnerHandler;
      let seen = [], reject = false;
      partnerHandler = (req, res) => {
        const f = new URL(req.url, 'http://localhost').searchParams.get('maDiem');
        seen.push(f);
        if (f && reject) { res.writeHead(400); res.end('{"error":"maDiem khong hop le"}'); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ rows: [{ maHang: 'SKU1', maDiem: '004', soLuongBan: 5 }, { maHang: 'SKU2', maDiem: '001', soLuongBan: 8 }] }));
      };
      const get = async (user, extra = '') => { seen = []; return api('GET', `/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-01&dateTo=2026-12-02${extra}`, user); };
      try {
        await get(ADMIN); assertEqual(seen.join('|'), '004,001|004,001');
        let res = await get(ADMIN, `&dept=${encodeURIComponent('Siêu Thị B')}`);
        assertEqual(seen.join('|'), '001|001'); assertEqual(JSON.stringify(res.body.byDept), '{"Siêu Thị B":{"SKU2":16}}');
        res = await get(STORE_A, `&dept=${encodeURIComponent('Siêu Thị B')}`);
        assertEqual(seen.length, 0, 'xin siêu thị ngoài phạm vi: không gọi đối tác'); assertEqual(JSON.stringify(res.body.byDept), '{}');
        reject = true;
        res = await get(ADMIN);
        assertEqual(seen.join('|'), '004,001||', 'có Mã Điểm sai: lấy lại không lọc, các ngày sau không thử lại bộ lọc');
        assertEqual(res.body.byDept['Siêu Thị A'].SKU1, 10); assertEqual(res.body.byDept['Siêu Thị B'].SKU2, 16);
        res = await get(STORE_A);
        assertEqual(res.status, 400); assertIncludes(res.body.error, 'Mã Điểm 004');
        partnerHandler = (req, res) => { res.writeHead(400); res.end('{"error":"fields khong hop le"}'); };
        res = await get(STORE_A);
        assertEqual(/không nhận Mã Điểm/.test(res.body.error || ''), false, 'lỗi 400 khác không được đổ cho Mã Điểm');
        assertEqual(res.status >= 400, true);
      } finally { partnerHandler = prevHandler; }
    });

    await run.run('GET /sales-quantity/report-range — ngày không tồn tại (30/02) -> 400', async () => {
      const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-02-20&dateTo=2026-02-30', ADMIN);
      assertEqual(res.status, 400);
    });

    await run.run('GET /sales-quantity/report-range — ngày giữa khoảng (vắt qua năm mới) bị thiếu dòng hoặc 403 -> 502, dừng ngay, không trả số dở dang', async () => {
      const prevHandler = partnerHandler;
      let mode = 'short'; let calls = 0;
      partnerHandler = (req, res) => {
        calls++;
        const day = new URL(req.url, 'http://localhost').searchParams.get('eventDate[from]');
        const bad = day === '2027-01-01';
        if (bad && mode === '403') { res.writeHead(403); res.end('{"error":"x"}'); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ totalRows: bad ? 5000 : 1, rows: [{ maHang: 'SKU1', maDiem: '004', ngay: day, soLuongBan: 1 }] }));
      };
      try {
        for (mode of ['short', '403']) {
          calls = 0;
          const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-31&dateTo=2027-01-03', ADMIN);
          assertEqual(res.status, 502);
          assertEqual(res.body.byDept, undefined);
          assertEqual(calls, 2);
          if (mode === 'short') assertIncludes(res.body.error, '01-01-2027');
        }
      } finally { partnerHandler = prevHandler; }
    });

    await run.run('GET /sales-quantity/report-range — đối tác trả 403 (báo cáo chưa được bật, mục 9 tài liệu) -> 502 rõ ràng, KHÔNG 500', async () => {
      const prevHandler = partnerHandler;
      partnerHandler = (req, res) => { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'not enabled' })); };
      try {
        const res = await api('GET', '/api/shelf-stock/sales-quantity/report-range?dateFrom=2026-12-01&dateTo=2026-12-17', ADMIN);
        assertEqual(res.status, 502);
        assertIncludes(res.body.error, 'Không gọi được API');
      } finally { partnerHandler = prevHandler; }
    });
  } finally {
    server.close();
    partnerServer.close();
    delete process.env.BRGMART_INVENTORY_API_KEY;
    delete process.env.BRGMART_INVENTORY_API_BASE_URL;
  }

  run.summary();
}

main().catch((err) => { console.error('Lỗi không mong đợi:', err); process.exit(1); });
