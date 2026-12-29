// tests/test-stocktake-tab7-report.js — test THẬT qua HTTP (không mock dispatch, không gọi hàm nội bộ)
// cho Tab 7 "📊 Báo Cáo" (routes/stocktake.js, GET /report, 11/2026). CÙNG khuôn tests/test-stocktake-
// tab6-confirm.js (stub lib/appData.js in-memory, mount routes/stocktake.js thật, gửi HTTP request
// thật) — thêm stub jobs/inventorySync.js + lib/inventorySnapshotStore.js để kiểm cả nhánh CÓ cấu hình
// API Tồn Kho (systemQty có giá trị) lẫn nhánh CHƯA cấu hình (systemQty null, không throw).
// Chạy: node tests/test-stocktake-tab7-report.js
'use strict';
const http = require('http');
const path = require('path');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

const DEPT1 = 'Siêu thị Quận 1';
const DEPT2 = 'Siêu thị Quận 2';

let appDataStore = {
  kiemKeShelfLocations: [],
  stocktakeSessions: [],
  stocktakeUserAccess: [],
  stocktakeCounts: [],
  stocktakeShelfConfirmations: [],
  storeExternalCodes: { [DEPT1]: '101', [DEPT2]: '102' },
  stores: [DEPT1, DEPT2],
  users: [
    { username: 'nv1', name: 'Nhân Viên 1', dept: DEPT1, perms: { kiemKeKiemDemDo: true, kiemKeKiemSoatDo: true, kiemKeGomMaDo: true }, active: true },
    // nv2: không có kiemKeReportView -> không xem được Báo Cáo dù có quyền module khác.
    { username: 'nv2', name: 'Nhân Viên 2', dept: DEPT1, perms: { kiemKeKiemDemDo: true }, active: true },
    { username: 'qlA', name: 'Quản Lý A', dept: DEPT1, perms: { kiemKeReportView: true }, active: true },
    { username: 'qlB', name: 'Quản Lý B', dept: DEPT2, perms: { kiemKeReportView: true }, active: true },
    { username: 'admin', name: 'Admin', dept: DEPT1, perms: { admin: true }, active: true }
  ]
};
stubModule('lib/appData.js', {
  getAppDataValue: async (key) => appDataStore[key],
  setAppDataValue: async (key, value) => { appDataStore[key] = value; },
  withLockedAppDataValue: async (key, mutatorFn) => {
    if (!(key in appDataStore)) throw new Error(`Key không tồn tại trong AppData: ${key}`);
    appDataStore[key] = await mutatorFn(appDataStore[key]);
    return appDataStore[key];
  }
});
// BƯỚC 8 (12/2026): stocktakeCounts/confirmations giờ đi qua lib/stocktakeCountsStore.js +
// lib/stocktakeConfirmationsStore.js (bảng riêng, không còn qua lib/appData.js) — stub 2 file này bằng
// bản in-memory TÁI DÙNG NGUYÊN các hàm thuần lib/stocktakeEngine.js (mutate đúng mảng appDataStore),
// giữ 100% hành vi/logic nghiệp vụ như store thật, chỉ khác tầng lưu trữ (mảng JS thay vì SQL).
const stocktakeEngine = require('../lib/stocktakeEngine');
function ensureStoreArr(collection) {
  if (!Array.isArray(appDataStore[collection])) appDataStore[collection] = [];
  return appDataStore[collection];
}
stubModule('lib/stocktakeCountsStore.js', {
  getCountsForSession: async (sessionId) => ensureStoreArr('stocktakeCounts').filter(r => r.sessionId === sessionId),
  getCountsForShelf: async (sessionId, shelfLocationId) => ensureStoreArr('stocktakeCounts').filter(r => r.sessionId === sessionId && r.shelfLocationId === shelfLocationId),
  getCountsForSessions: async (sessionIds) => { const ids = new Set(sessionIds || []); return ensureStoreArr('stocktakeCounts').filter(r => ids.has(r.sessionId)); },
  getCountById: async (id) => ensureStoreArr('stocktakeCounts').find(r => r.id === id) || null,
  getSessionIdsWithCounts: async (sessionIds) => { const ids = new Set(sessionIds || []); return new Set(ensureStoreArr('stocktakeCounts').filter(r => ids.has(r.sessionId)).map(r => r.sessionId)); },
  upsertScanCountRow: async (input, extra, user, clientScanId) => stocktakeEngine.upsertScanCount(ensureStoreArr('stocktakeCounts'), input, extra, user, clientScanId),
  editCountValueRow: async (id, mode, newQty, user) => stocktakeEngine.editCountValue(ensureStoreArr('stocktakeCounts'), id, mode, newQty, user),
  deleteCountRowById: async (id) => { stocktakeEngine.deleteCountRow(ensureStoreArr('stocktakeCounts'), id); }
});
stubModule('lib/stocktakeConfirmationsStore.js', {
  getConfirmationsForSession: async (collection, sessionId) => ensureStoreArr(collection).filter(r => r.sessionId === sessionId),
  getConfirmationById: async (collection, id) => ensureStoreArr(collection).find(r => r.id === id) || null,
  confirmShelfRow: async (collection, input, user) => stocktakeEngine.confirmShelf(ensureStoreArr(collection), input, user),
  unconfirmShelfRow: async (collection, id) => { stocktakeEngine.unconfirmShelf(ensureStoreArr(collection), id); }
});
// BƯỚC 8 (12/2026, tiếp tục): stocktakeSessions/stocktakeUserAccess/kiemKeShelfLocations giờ cũng đi
// qua 3 store riêng — stub TƯƠNG TỰ, mutate trực tiếp đúng mảng appDataStore (TÁI DÙNG NGUYÊN các hàm
// thuần lib/stocktakeEngine.js ở nơi gọi — chính route thật, không phải ở đây), không cần persist riêng
// vì mutatorFn/builderFn đã tự mutate ĐÚNG mảng sống (ensureStoreArr trả về cùng reference mỗi lần).
const { HttpError: HttpErrorStub } = require('../lib/httpErrors');
stubModule('lib/stocktakeSessionsStore.js', {
  getAllSessions: async () => ensureStoreArr('stocktakeSessions'),
  createSessionRow: async (builderFn) => {
    const record = builderFn(ensureStoreArr('stocktakeSessions'));
    ensureStoreArr('stocktakeSessions').unshift(record);
    return record;
  },
  transitionSessionRow: async (mutatorFn) => {
    const outcome = mutatorFn(ensureStoreArr('stocktakeSessions'));
    return outcome.result;
  }
});
stubModule('lib/stocktakeUserAccessStore.js', {
  getAllUserAccess: async () => ensureStoreArr('stocktakeUserAccess'),
  upsertUserAccessRowsStore: async (builderFn) => {
    const { access } = builderFn(ensureStoreArr('stocktakeUserAccess'));
    appDataStore.stocktakeUserAccess = access;
    return access;
  },
  removeUserAccessRowStore: async (id) => {
    const arr = ensureStoreArr('stocktakeUserAccess');
    const idx = arr.findIndex(a => a.id === id);
    if (idx === -1) throw new HttpErrorStub(404, 'Không tìm thấy hồ sơ');
    arr.splice(idx, 1);
  }
});
stubModule('lib/kiemKeShelfLocationsStore.js', {
  getAllShelfLocations: async () => ensureStoreArr('kiemKeShelfLocations'),
  findSiblingsInDept: async (dept) => ensureStoreArr('kiemKeShelfLocations').filter(l => l.dept === dept),
  deleteShelfLocationRow: async (id, checkFn) => {
    const arr = ensureStoreArr('kiemKeShelfLocations');
    const idx = arr.findIndex(l => l.id === id);
    if (idx === -1) throw new HttpErrorStub(404, 'Không tìm thấy hồ sơ');
    if (checkFn) checkFn(arr[idx]);
    arr.splice(idx, 1);
  },
  createShelfLocationRow: async (dept, builderFn) => {
    const deptScoped = ensureStoreArr('kiemKeShelfLocations').filter(l => l.dept === dept);
    const record = builderFn(deptScoped);
    ensureStoreArr('kiemKeShelfLocations').push(record);
    return record;
  },
  editShelfLocationRow: async (id, mutatorFn) => {
    const loc = ensureStoreArr('kiemKeShelfLocations').find(l => l.id === id);
    if (!loc) throw new HttpErrorStub(404, 'Không tìm thấy hồ sơ');
    return await mutatorFn(loc);
  },
  bulkSetShelfLocationLocked: async (idSet, locked, user, canManageFn) => {
    const changed = [];
    ensureStoreArr('kiemKeShelfLocations').forEach((loc) => {
      if (!idSet.has(loc.id)) return;
      if (!canManageFn(user, loc.dept)) {
        throw new HttpErrorStub(403, `Quầy kệ "${loc.code}" không thuộc phạm vi siêu thị bạn được phép Khoá/Mở Khoá`);
      }
      loc.kiemKeLocked = locked;
      if (locked) { loc.kiemKeLockedBy = user.username; loc.kiemKeLockedByName = user.name || user.username; loc.kiemKeLockedAt = new Date().toISOString(); }
      else { delete loc.kiemKeLockedBy; delete loc.kiemKeLockedByName; delete loc.kiemKeLockedAt; }
      changed.push(loc);
    });
    return changed;
  }
});
stubModule('lib/auth.js', {
  requireAuth: (req, res, next) => {
    const username = req.get('x-test-username');
    if (!username) return res.status(401).json({ error: 'Chưa đăng nhập' });
    const u = appDataStore.users.find(x => x.username === username);
    if (!u) return res.status(401).json({ error: 'Phiên đăng nhập hết hạn hoặc không hợp lệ' });
    req.user = { username: u.username };
    req.freshUser = u;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

// Mô phỏng API Tồn Kho ĐÃ cấu hình: Mã Điểm "101" (DEPT1) có 2 mã SP001 (50)/SP002 (30); Mã Điểm "102"
// (DEPT2) có SP003 (20). inventoryApiConfigured toggle được giữa các kịch bản để test CẢ 2 nhánh.
let inventoryApiConfigured = false;
const FAKE_SNAPSHOT = {
  '101': { rows: [{ maHang: 'SP001', tenHang: 'Hàng 1', soLuongTon: 50 }, { maHang: 'SP002', tenHang: 'Hàng 2', soLuongTon: 30 }], capNhatLuc: '', fetchedAt: '' },
  '102': { rows: [{ maHang: 'SP003', tenHang: 'Hàng 3', soLuongTon: 20 }], capNhatLuc: '', fetchedAt: '' }
};
stubModule('jobs/inventorySync.js', {
  isInventoryApiConfigured: async () => inventoryApiConfigured,
  syncSystemInventory: async () => {},
  getSystemInventoryForMaDiem: async (maDiemRaw) => {
    if (!inventoryApiConfigured) return null;
    const codes = String(maDiemRaw).split(',').map(s => s.trim()).filter(Boolean);
    const entries = codes.map(c => FAKE_SNAPSHOT[c]).filter(Boolean);
    if (!entries.length) return null;
    return { rows: entries.flatMap(e => e.rows) };
  }
});
stubModule('lib/inventorySnapshotStore.js', {
  getSnapshotMapForMaDiems: async (codes) => {
    const out = {};
    codes.forEach(c => { if (FAKE_SNAPSHOT[c]) out[c] = FAKE_SNAPSHOT[c]; });
    return out;
  }
});

// "💰 Giá Trị Thừa/Thiếu" (12/2026) — Mã Điểm "101" (DEPT1) ĐÃ có giá SP001/SP002 (mô phỏng siêu thị đã
// từng mở "💲 Kiểm Tra Giá"); Mã Điểm "102" (DEPT2) CHƯA có giá nào (mô phỏng siêu thị chưa từng mở tab
// đó) — test CẢ 2 nhánh "có giá" và "thiếu giá, báo rõ số mã".
const FAKE_PRICE_SNAPSHOT = {
  '101': { rows: [{ maHang: 'SP001', giaThuong: 10000 }, { maHang: 'SP002', giaThuong: 2000 }], capNhatLuc: '10:00 01/12/2026', fetchedAt: '2026-12-01T03:00:00.000Z' }
};
let priceSyncTriggeredFor = [];
stubModule('lib/priceSnapshotStore.js', {
  getSnapshotForMaDiem: async (maDiem) => FAKE_PRICE_SNAPSHOT[maDiem] || null,
  getSnapshotForMaDiemMerged: async (maDiemRaw) => {
    const codes = String(maDiemRaw || '').split(',').map(s => s.trim()).filter(Boolean);
    const entries = codes.map(c => FAKE_PRICE_SNAPSHOT[c]).filter(Boolean);
    if (!entries.length) return null;
    return { rows: entries.flatMap(e => e.rows), capNhatLuc: entries[0].capNhatLuc, fetchedAt: entries[0].fetchedAt };
  },
  replaceSnapshotForMaDiem: async () => {},
  getSnapshotStats: async () => ({ storeCount: 0, lastFetchedAt: null })
});
stubModule('jobs/priceSync.js', {
  syncStorePriceCatalog: async (maDiemRaw) => { priceSyncTriggeredFor.push(maDiemRaw); return { skipped: true }; }
});

// v33.42 — bảng tồn kho lúc chốt: giữ trong bộ nhớ, dùng đúng hàm đóng/mở gói thật.
const closingTable = new Map();
let closingBroken = false, closingFailId = null;
const { packClosingStock, unpackClosingStock } = require('../lib/stocktakeClosingStore');
stubModule('lib/stocktakeClosingStore.js', {
  packClosingStock, unpackClosingStock,
  saveClosingStock: async (id, data) => { if (closingBroken || id === closingFailId) throw new Error("Invalid object name 'dbo.StocktakeClosingStocks'"); closingTable.set(id, JSON.stringify(data)); },
  deleteClosingStocks: async (ids) => ids.forEach(id => closingTable.delete(id)),
  getClosingStocks: async (ids) => { if (closingBroken) throw new Error('Invalid object name'); return new Map(ids.filter(id => closingTable.has(id)).map(id => [id, unpackClosingStock(JSON.parse(closingTable.get(id)))])); }
});

const express = require('express');
const stocktakeRoutes = require('../routes/stocktake');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

function request(port, method, urlPath, username, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1', port, path: urlPath, method,
      headers: { 'Content-Type': 'application/json', ...(username ? { 'X-Test-Username': username } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) }
    }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => { let json; try { json = JSON.parse(raw); } catch (e) { json = raw; } resolve({ status: res.statusCode, body: json }); });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/stocktake', stocktakeRoutes);
  const server = app.listen(0);
  const port = server.address().port;

  try {
    const GOMMA_SESSION_ID = 3001;
    const THONGKE_SESSION_ID = 3002;
    const THONGKE_DEPT2_ID = 3003;
    appDataStore.stocktakeSessions.push(
      { id: GOMMA_SESSION_ID, dept: DEPT1, loaiKy: 'GOM_MA', tenKy: 'Gom Mã Q1', trangThai: 'DANG_HOAT_DONG' },
      { id: THONGKE_SESSION_ID, dept: DEPT1, loaiKy: 'THONG_KE', tenKy: 'Thống Kê Q1', trangThai: 'DANG_HOAT_DONG' },
      { id: THONGKE_DEPT2_ID, dept: DEPT2, loaiKy: 'THONG_KE', tenKy: 'Thống Kê Q2', trangThai: 'DA_CHOT' }
    );
    appDataStore.stocktakeUserAccess.push(
      { id: 1, username: 'nv1', dept: DEPT1, shelfLocationId: 20, canGomMa: true, canKiemDem: true, canKiemSoat: true }
    );
    appDataStore.kiemKeShelfLocations.push({ id: 20, dept: DEPT1, code: 'A1', name: 'Kệ A1', active: true });

    // Chuẩn bị dữ liệu: Gom Mã Q1 quét SP001=46 (tham khảo), SP002=118 (lệch cao hơn Kiểm Đếm).
    await request(port, 'POST', '/api/stocktake/counts/scan', 'nv1', { sessionId: GOMMA_SESSION_ID, shelfLocationId: 20, maHang: 'SP001', mode: 'GOM_MA', qty: 46 });
    await request(port, 'POST', '/api/stocktake/counts/scan', 'nv1', { sessionId: GOMMA_SESSION_ID, shelfLocationId: 20, maHang: 'SP002', mode: 'GOM_MA', qty: 118 });
    // Thống Kê Q1: SP001 Kiểm Đếm 48 (chưa soát -> SL Cuối Cùng = 48); SP002 Kiểm Đếm 120 rồi Kiểm Soát
    // lại 108 (A6 ghi đè -> SL Cuối Cùng = 108, KHÔNG phải 120).
    await request(port, 'POST', '/api/stocktake/counts/scan', 'nv1', { sessionId: THONGKE_SESSION_ID, shelfLocationId: 20, maHang: 'SP001', mode: 'KIEM_DEM', qty: 48 });
    await request(port, 'POST', '/api/stocktake/counts/scan', 'nv1', { sessionId: THONGKE_SESSION_ID, shelfLocationId: 20, maHang: 'SP002', mode: 'KIEM_DEM', qty: 120 });
    await request(port, 'POST', '/api/stocktake/counts/scan', 'nv1', { sessionId: THONGKE_SESSION_ID, shelfLocationId: 20, maHang: 'SP002', mode: 'KIEM_SOAT', qty: 108 });

    // 1) Chưa đăng nhập -> 401.
    let res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, null);
    check('Chưa đăng nhập -> 401', res.status === 401, res);

    // 2) nv2 (có quyền Kiểm Đếm nhưng KHÔNG kiemKeReportView) -> 403.
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, 'nv2');
    check('Thiếu quyền kiemKeReportView -> 403', res.status === 403 && /Tab 7/.test(res.body.error || ''), res);

    // 3) sessionId không tồn tại -> 404.
    res = await request(port, 'GET', '/api/stocktake/report?sessionId=999999', 'qlA');
    check('sessionId không tồn tại -> 404', res.status === 404, res);

    // 4) qlB (quản lý DEPT2, có kiemKeReportView) KHÔNG xem được báo cáo của DEPT1 -> 403.
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, 'qlB');
    check('Quản lý siêu thị khác xem báo cáo không thuộc siêu thị mình -> 403', res.status === 403, res);

    // 5) CHƯA cấu hình API Tồn Kho -> report vẫn trả về bình thường, systemQty = null, KHÔNG lỗi.
    inventoryApiConfigured = false;
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, 'qlA');
    check('Chưa cấu hình API Tồn Kho: vẫn trả 200, không throw', res.status === 200, res);
    check('Chưa cấu hình API Tồn Kho: systemConfigured=false, totalSystemSkuCount=null', res.body.systemConfigured === false && res.body.totalSystemSkuCount === null, res.body);
    let sp002 = (res.body.rows || []).find(r => r.maHang === 'SP002');
    check('Chưa cấu hình API Tồn Kho: systemQty null nhưng vẫn có kiemDemQty/kiemSoatQty/finalQty đúng', sp002 && sp002.systemQty === null && sp002.kiemDemQty === 120 && sp002.kiemSoatQty === 108 && sp002.finalQty === 108, sp002);

    // 6) BẬT cấu hình API Tồn Kho -> systemQty có giá trị đúng, Kiểm Đếm/Kiểm Soát ghi đè đúng theo A6
    //    (SP002: Kiểm Đếm 120 bị Kiểm Soát 108 ghi đè -> finalQty = 108, KHÔNG phải 120) — KHÔNG còn trộn
    //    Gom Mã của kỳ khác vào (SỬA 11/2026 theo phản hồi người dùng: mỗi kỳ báo cáo độc lập).
    inventoryApiConfigured = true;
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, 'qlA');
    check('Đã cấu hình API Tồn Kho: 200, systemConfigured=true, totalSystemSkuCount=2', res.status === 200 && res.body.systemConfigured === true && res.body.totalSystemSkuCount === 2, res.body);
    const sp001 = res.body.rows.find(r => r.maHang === 'SP001');
    sp002 = res.body.rows.find(r => r.maHang === 'SP002');
    check('SP001: Tồn Kho Hệ Thống=50, Kiểm Đếm=48, Kiểm Soát=null (chưa soát), SL Cuối Cùng=48', sp001 && sp001.systemQty === 50 && sp001.kiemDemQty === 48 && sp001.kiemSoatQty === null && sp001.finalQty === 48, sp001);
    check('SP002: Tồn Kho Hệ Thống=30, Kiểm Đếm=120, Kiểm Soát=108, SL Cuối Cùng=108 (ghi đè ĐÚNG A6, không phải 120)', sp002 && sp002.systemQty === 30 && sp002.kiemDemQty === 120 && sp002.kiemSoatQty === 108 && sp002.finalQty === 108, sp002);
    check('Báo cáo kỳ Thống Kê KHÔNG còn field gomMaQty nào (đã bỏ trộn Gom Mã)', sp001.gomMaQty === undefined && sp002.gomMaQty === undefined, { sp001, sp002 });
    check('Báo cáo KHÔNG còn field gomMaSession (đã bỏ auto-lookup kỳ Gom Mã)', res.body.gomMaSession === undefined, res.body.gomMaSession);
    check('countedSkuCount = 2 (cả SP001/SP002 đều có finalQty > 0)', res.body.countedSkuCount === 2, res.body);
    check('Người KHÔNG phải Admin: không có storeComparison (Phase 1 không xem chéo nhiều siêu thị)', res.body.storeComparison === undefined, res.body.storeComparison);
    check('Không bật compareSessionId -> compares là mảng rỗng', Array.isArray(res.body.compares) && res.body.compares.length === 0, res.body.compares);

    // 6b) "💰 Giá Trị Thừa/Thiếu" (12/2026, MỚI): SP001 thiếu 2 (48-50) * 10.000đ = -20.000đ; SP002 thừa
    // 78 (108-30) * 2.000đ = +156.000đ -> tổng +136.000đ, cả 2 mã đều có giá sẵn (soMaThieuGia=0).
    check('SP001: giaThuong=10000, chenhLechQty=-2, giaTri=-20000', sp001.giaThuong === 10000 && sp001.chenhLechQty === -2 && sp001.giaTri === -20000, sp001);
    check('SP002: giaThuong=2000, chenhLechQty=78, giaTri=156000', sp002.giaThuong === 2000 && sp002.chenhLechQty === 78 && sp002.giaTri === 156000, sp002);
    check('valueReport: tongGiaTri=136000 (= -20000+156000), soMaThieuGia=0', res.body.valueReport && res.body.valueReport.tongGiaTri === 136000 && res.body.valueReport.soMaThieuGia === 0, res.body.valueReport);
    check('Đã kích hoạt đồng bộ ngầm bảng giá (fire-and-forget) cho đúng Mã Điểm 101', priceSyncTriggeredFor.includes('101'), priceSyncTriggeredFor);
    check('Kỳ Gom Mã KHÔNG tính giá trị thừa/thiếu (không áp dụng, valueReport=null)', (await request(port, 'GET', `/api/stocktake/report?sessionId=${GOMMA_SESSION_ID}`, 'qlA')).body.valueReport === null, null);

    // 7) Kỳ Gom Mã tự xem báo cáo của chính nó: dùng slGomMa làm finalQty, không có kiemDemQty/kiemSoatQty.
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${GOMMA_SESSION_ID}`, 'qlA');
    const gomMaSp001 = res.body.rows.find(r => r.maHang === 'SP001');
    check('Kỳ Gom Mã tự xem báo cáo: finalQty = slGomMa của chính kỳ đó (46), không có kiemDemQty', res.status === 200 && gomMaSp001 && gomMaSp001.finalQty === 46 && gomMaSp001.kiemDemQty === undefined, res.body);

    // 7b) So Sánh Với Kỳ Khác (TÍNH NĂNG MỚI 11/2026, theo đúng phản hồi người dùng; MỞ RỘNG 12/2026 sang
    // N-way): người dùng TỰ CHỌN so sánh kỳ Thống Kê với kỳ Gom Mã -> trả field `compares` (MẢNG, 1 phần
    // tử trong trường hợp 1-vs-1 này) RIÊNG, KHÔNG trộn vào `rows` chính.
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}&compareSessionId=${GOMMA_SESSION_ID}`, 'qlA');
    check('So Sánh Với Kỳ Khác: 200, rows chính VẪN không có gomMaQty (độc lập)', res.status === 200 && res.body.rows.find(r => r.maHang === 'SP002').gomMaQty === undefined, res.body.rows);
    check('So Sánh Với Kỳ Khác: trả đúng compares[0].session = kỳ Gom Mã đã chọn', Array.isArray(res.body.compares) && res.body.compares.length === 1 && res.body.compares[0].session.id === GOMMA_SESSION_ID, res.body.compares);
    const compareSp001 = res.body.compares && res.body.compares[0] && res.body.compares[0].rows.find(r => r.maHang === 'SP001');
    check('So Sánh Với Kỳ Khác: compares[0].rows dùng ĐÚNG giá trị của kỳ Gom Mã (SP001 finalQty=46, tức slGomMa)', compareSp001 && compareSp001.finalQty === 46, compareSp001);
    // 7c) So Sánh N-WAY (MỞ RỘNG 12/2026, theo yêu cầu người dùng "mở rộng so sánh NHIỀU kỳ cùng lúc") —
    // compareSessionId nhận DANH SÁCH id cách nhau dấu phẩy, trả về đúng số lượng + đúng thứ tự trong
    // `compares`.
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}&compareSessionId=${GOMMA_SESSION_ID},${THONGKE_SESSION_ID}`, 'qlA');
    check('So Sánh N-way: 200, compares có ĐÚNG 2 phần tử, đúng thứ tự (Gom Mã trước, Thống Kê sau)', res.status === 200 && Array.isArray(res.body.compares) && res.body.compares.length === 2 && res.body.compares[0].session.id === GOMMA_SESSION_ID && res.body.compares[1].session.id === THONGKE_SESSION_ID, res.body.compares);
    const nwaySp002 = res.body.compares[1].rows.find(r => r.maHang === 'SP002');
    check('So Sánh N-way: compares[1] (tự so với chính Kỳ Thống Kê) SP002 finalQty=108 (ĐÚNG số Kiểm Soát đã ghi đè)', nwaySp002 && nwaySp002.finalQty === 108, nwaySp002);
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}&compareSessionId=${[1, 2, 3, 4, 5, 6, 7].map(n => GOMMA_SESSION_ID).join(',')}`, 'qlA');
    check('So Sánh N-way: quá 6 kỳ -> 400 rõ ràng', res.status === 400, res);

    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}&compareSessionId=999999`, 'qlA');
    check('So Sánh Với Kỳ Khác: compareSessionId không tồn tại -> 404', res.status === 404, res);
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}&compareSessionId=${THONGKE_DEPT2_ID}`, 'qlA');
    check('So Sánh Với Kỳ Khác: compareSessionId thuộc siêu thị khác, không có allowlist -> 403 (quyền xem áp dụng cho CẢ 2 kỳ độc lập)', res.status === 403, res);

    // 8) Admin xem được báo cáo của siêu thị KHÁC dept mình (DEPT2) -> 200, có storeComparison.
    // Reset spy NGAY TRƯỚC request này — sessionId đang xem là của DEPT2 (Mã Điểm "102"), nên nếu sau
    // request này mảng CÓ CẢ "101" (Mã Điểm của DEPT1, không liên quan session chính đang xem) thì CHỈ
    // CÓ THỂ do vòng lặp storeComparison MỚI vá kích hoạt — cô lập đúng hành vi mới, không lẫn với lượt
    // đồng bộ của session chính (đã test riêng ở check "Mã Điểm 101" phía trên).
    priceSyncTriggeredFor = [];
    res = await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_DEPT2_ID}`, 'admin');
    check('Admin xem được báo cáo siêu thị khác -> 200', res.status === 200, res);
    check('Admin: có storeComparison liệt kê CẢ 2 siêu thị (A7 biểu đồ 3)', Array.isArray(res.body.storeComparison) && res.body.storeComparison.length === 2, res.body.storeComparison);
    const cmpDept1 = res.body.storeComparison.find(c => c.dept === DEPT1);
    const cmpDept2 = res.body.storeComparison.find(c => c.dept === DEPT2);
    check('storeComparison DEPT1: dùng ĐÚNG kỳ Thống Kê Q1 (systemQty=80, finalQty=48+108=156)', cmpDept1 && cmpDept1.sessionId === THONGKE_SESSION_ID && cmpDept1.systemQty === 80 && cmpDept1.finalQty === 156, cmpDept1);
    check('storeComparison DEPT2: systemQty=20 (SP003), finalQty=0 (chưa kiểm đếm gì)', cmpDept2 && cmpDept2.sessionId === THONGKE_DEPT2_ID && cmpDept2.systemQty === 20 && cmpDept2.finalQty === 0, cmpDept2);
    // 8b) "💰 Giá Trị Thừa/Thiếu" trong storeComparison: DEPT1 đã có giá -> tongGiaTri=136000 ĐÚNG như
    // báo cáo 1 siêu thị ở trên (6b); DEPT2 CHƯA có giá nào -> tongGiaTri=0, soMaThieuGia=1 (SP003 có
    // systemQty nhưng thiếu giá, báo rõ NGAY LƯỢT NÀY — vì đồng bộ vừa kích hoạt chạy NGẦM, không kịp
    // có kết quả trong response này, lượt xem SAU của DEPT2 mới đủ giá).
    check('storeComparison DEPT1: tongGiaTri=136000 (khớp đúng báo cáo riêng của DEPT1)', cmpDept1.tongGiaTri === 136000 && cmpDept1.soMaThieuGia === 0, cmpDept1);
    check('storeComparison DEPT2: CHƯA có giá nào -> tongGiaTri=0, soMaThieuGia=1 (SP003 thiếu giá)', cmpDept2.tongGiaTri === 0 && cmpDept2.soMaThieuGia === 1, cmpDept2);
    // LỖI THẬT đã vá (12/2026, phản hồi người dùng: "tất cả những mã hàng này đều đã có giá rồi, tại sao
    // nó lại ghi là không có giá... bạn đã lấy giá được ở phần kiểm soát rồi mà") — bảng nhiều siêu thị
    // này TRƯỚC ĐÂY chỉ đọc giá đã có sẵn, KHÔNG tự đồng bộ cho từng Mã Điểm đang hiện. Nay PHẢI kích
    // hoạt đồng bộ ngầm cho CẢ 2 Mã Điểm (101 của DEPT1 LẪN 102 của DEPT2) — không chỉ Mã Điểm của 1
    // siêu thị đang chọn ở sessionId chính (đã kích hoạt riêng, test ở check "Đã kích hoạt đồng bộ ngầm
    // bảng giá... Mã Điểm 101" phía trên) — để DEPT2 dần có giá mà không cần đợi ai đó tự mở Kiểm Soát
    // Hàng Hóa/Kiểm Tra Giá ở đúng DEPT2 trước.
    check('storeComparison: đã kích hoạt đồng bộ ngầm bảng giá cho CẢ 2 Mã Điểm đang hiện (101 VÀ 102, không chỉ Mã Điểm của sessionId chính)', priceSyncTriggeredFor.includes('101') && priceSyncTriggeredFor.includes('102'), priceSyncTriggeredFor);

    // 9) Thiếu sessionId -> 400.
    res = await request(port, 'GET', '/api/stocktake/report', 'qlA');
    check('Thiếu sessionId -> 400', res.status === 400, res);

    // 10) v33.42 — chốt kỳ thì giữ tồn kho và giá lúc chốt.
    const report = async (user = 'admin') => (await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_SESSION_ID}`, user)).body;
    const qtyOf = (b, ma) => b.rows.find(r => r.maHang === ma)?.systemQty;
    check('Kỳ đang mở: so với tồn kho hiện tại', (await report()).stockBasis.mode === 'LIVE');
    res = await request(port, 'POST', `/api/stocktake/sessions/${THONGKE_SESSION_ID}/close`, 'admin');
    check('Chốt kỳ: 200, đã lưu tồn kho, không cảnh báo', res.status === 200 && closingTable.has(THONGKE_SESSION_ID) && !res.body.stockWarning, res);
    FAKE_SNAPSHOT['101'].rows[0].soLuongTon = 7; // hôm sau bán bớt
    FAKE_PRICE_SNAPSHOT['101'].rows[0].giaThuong = 99999;
    let b = await report();
    check('Tồn kho đổi sau khi chốt: báo cáo vẫn dùng số lúc chốt (50)', b.stockBasis.mode === 'CLOSING' && qtyOf(b, 'SP001') === 50, b.stockBasis);
    check('Giá trị thừa thiếu dùng giá lúc chốt (136000)', b.valueReport.tongGiaTri === 136000, b.valueReport);
    check('Bảng so sánh siêu thị cũng dùng số lúc chốt', b.storeComparison.find(c => c.dept === DEPT1).systemQty === 80 && b.storeComparison.find(c => c.dept === DEPT1).tongGiaTri === 136000, b.storeComparison);
    inventoryApiConfigured = false;
    b = await report();
    check('Tắt API tồn kho: kỳ đã chốt vẫn đủ số', b.systemConfigured === true && qtyOf(b, 'SP001') === 50, b.stockBasis);
    inventoryApiConfigured = true;
    b = (await request(port, 'GET', `/api/stocktake/report?sessionId=${THONGKE_DEPT2_ID}`, 'admin')).body;
    check('Kỳ chốt từ trước, không có số lưu: dùng hiện tại và báo rõ', b.stockBasis.mode === 'CLOSED_LIVE' && qtyOf(b, 'SP003') === 20, b.stockBasis);
    res = await request(port, 'POST', `/api/stocktake/sessions/${THONGKE_SESSION_ID}/reopen`, 'admin');
    b = await report();
    check('Mở lại: bỏ số đã lưu, so với hiện tại (7)', res.status === 200 && !closingTable.has(THONGKE_SESSION_ID) && b.stockBasis.mode === 'LIVE' && qtyOf(b, 'SP001') === 7, b.stockBasis);
    closingBroken = true;
    res = await request(port, 'POST', `/api/stocktake/sessions/${THONGKE_SESSION_ID}/close`, 'admin');
    check('Chưa có bảng: vẫn chốt được, có cảnh báo', res.status === 200 && res.body.item.trangThai === 'DA_CHOT' && /chưa lưu được/.test(res.body.stockWarning || ''), res);
    b = await report();
    check('Chưa có bảng: báo cáo vẫn xem được', b.stockBasis?.mode === 'CLOSED_LIVE' && qtyOf(b, 'SP001') === 7, b);
    closingBroken = false;
    closingTable.set(THONGKE_SESSION_ID, JSON.stringify(packClosingStock({ at: '2020-01-01T00:00:00.000Z', stock: new Map([['SP001', { soLuongTon: 1 }]]) })));
    check('Số lưu của lần chốt cũ thì không dùng', qtyOf(await report(), 'SP001') === 7);
    // Chốt cả nhóm: một siêu thị lưu hỏng không làm mất số của siêu thị khác; thiếu mã điểm thì không lưu và báo tên.
    const group = (a, c) => appDataStore.stocktakeSessions.push(...[[a, DEPT1], [c, DEPT2]].map(([id, dept]) => ({ id, dept, loaiKy: 'THONG_KE', tenKy: 'Nhóm', batchId: a, trangThai: 'DANG_HOAT_DONG' })));
    group(4001, 4002); closingFailId = 4001;
    res = await request(port, 'POST', '/api/stocktake/sessions/4001/close', 'admin');
    check('Một siêu thị lưu hỏng: siêu thị kia vẫn lưu, cảnh báo đúng tên', res.status === 200 && !closingTable.has(4001) && closingTable.has(4002) && res.body.stockWarning.includes(DEPT1) && !res.body.stockWarning.includes(DEPT2), res.body);
    closingFailId = null; appDataStore.storeExternalCodes[DEPT1] = '101,999';
    group(4003, 4004);
    FAKE_SNAPSHOT['102'].fetchedAt = '2026-01-01T00:00:00.000Z';
    res = await request(port, 'POST', '/api/stocktake/sessions/4003/close', 'admin');
    check('Thiếu tồn kho một mã điểm: không lưu; tồn kho cũ: lưu và báo', !closingTable.has(4003) && closingTable.has(4004) && /Chưa có đủ/.test(res.body.stockWarning) && /quá 2 giờ/.test(res.body.stockWarning), res.body);

    console.log(`\n==== ${pass} passed, ${fail} failed ====`);
    process.exitCode = fail ? 1 : 0;
  } finally {
    server.close();
  }
})();
