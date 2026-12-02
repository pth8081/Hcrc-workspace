// server/tests/test-shelf-data-route-staleness-fix.js
//
// Regression test cho GET /api/data (routes/data.js) — LỖI NGHIÊM TRỌNG người dùng báo trực tiếp
// (12/2026): "Điểm 275 Nguyễn Trãi có ghi nhận quầy kệ mà tôi ko nhìn thấy, chỉ thấy đúng 3 ST" + lỗi
// "Mã quầy kệ '01' đã tồn tại" khi tạo mới dù danh sách hiện đang rỗng.
//
// Nguyên nhân: shelfLocations/shelfRecords (Kiểm Soát Hàng Hóa) VÀ stocktakeSessions/stocktakeCounts/
// stocktakeUserAccess/stocktakeShelfConfirmations/stocktakeShelfKiemSoatConfirmations/
// stocktakeShelfGomMaConfirmations/kiemKeShelfLocations (Kiểm Kê) — 9 collection — đều đã "tốt nghiệp"
// bảng riêng (DEDICATED_TABLES, lib/recordStore.js) nhưng CHƯA được thêm vào MIGRATED_COLLECTIONS —
// route GET /api/data (routes/data.js) vẫn đọc `data.<key>` NGUYÊN VĂN từ cachedAppData (snapshot CŨ
// đóng băng đúng lúc "tốt nghiệp" bảng, không bao giờ cập nhật nữa) thay vì đọc bảng thật qua
// getAllForCollectionCached() — mọi Ghi Nhận/Quầy Kệ tạo/sửa SAU thời điểm đó không bao giờ hiện trên
// màn hình ở bất kỳ phiên tải trang nào, dù vẫn ghi đúng vào CSDL thật (nên dup-check lúc Tạo Mới vẫn
// phát hiện đúng trùng mã dù danh sách hiển thị trống — đúng y hệt triệu chứng người dùng báo).
//
// shelfStockThresholds CỐ Ý KHÔNG nằm trong danh sách 9 collection trên (LỖI ĐÃ VÁ, phát hiện qua agent
// review độc lập TRƯỚC khi merge, bản vá lần đầu lỡ gộp nhầm key này vào) — key này CHƯA từng "tốt
// nghiệp" bảng riêng (không có trong DEDICATED_TABLES/schema.sql, vẫn là 1 key AppData thường), nên
// `data.shelfStockThresholds` đọc thẳng từ cachedAppData VỐN LUÔN MỚI SẴN (lib/appData.js tự kiểm
// SELECT MAX(UpdatedAt) mỗi lần gọi) — không hề có lỗi đóng băng. Gộp nhầm key này vào
// getAllForCollectionCached() (rơi về đọc qua collectionCache 3 giây của lib/recordStore.js, writes
// KHÔNG invalidate cache đó) sẽ TẠO MỚI 1 cửa sổ trễ ~3 giây trước đó không hề có — test này cũng canh
// gác luôn để không lặp lại nhầm lẫn đó.
//
// Test này mô phỏng ĐÚNG kiến trúc 2 tầng lưu trữ thật: APP_DATA (đứng thế cachedAppData/dbo.AppData,
// giữ snapshot CŨ cho 9 key đã tốt nghiệp + giá trị LUÔN MỚI cho riêng shelfStockThresholds) tách biệt
// hẳn với mock getAllForCollectionCached() (đứng thế bảng DEDICATED_TABLES thật, giữ dữ liệu MỚI cho 9
// key) — khớp đúng khuôn test-budget-lines-dept-scope.js/test-car-regs-scope.js.
//
// Chạy: node server/tests/test-shelf-data-route-staleness-fix.js
'use strict';
const http = require('http');
const path = require('path');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

const ADMIN = { username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true };
const USERS = [ADMIN];

// 10 collection đã "tốt nghiệp" bảng riêng nhưng từng bị bỏ sót khỏi MIGRATED_COLLECTIONS — mỗi key có
// 1 bản ghi STALE (giả lập snapshot cũ còn kẹt trong cachedAppData) và 1 bản ghi FRESH khác hẳn (giả
// lập bảng DEDICATED_TABLES thật, có dữ liệu MỚI tạo sau thời điểm "tốt nghiệp").
const STALE_SHELF_LOCATIONS = [{ id: 'STALE-1', dept: 'Siêu thị cũ', code: 'OLD' }];
const FRESH_SHELF_LOCATIONS = [{ id: 'FRESH-1', dept: 'Siêu thị số 275 Nguyễn Trãi', code: '01' }];
const STALE_SHELF_RECORDS = [{ id: 'STALE-2', dept: 'Siêu thị cũ', maHang: 'OLD' }];
const FRESH_SHELF_RECORDS = [{ id: 'FRESH-2', dept: 'Siêu thị số 275 Nguyễn Trãi', maHang: 'NEW' }];
// shelfStockThresholds: KHÔNG có bản "stale/fresh" tách biệt — collection này KHÔNG thuộc phạm vi bản
// vá (xem giải thích ở đầu file), chỉ có ĐÚNG 1 giá trị đi thẳng từ APP_DATA (luôn mới sẵn trong thật).
const CURRENT_SHELF_THRESHOLDS = [{ id: 'CURRENT-3', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_STOCKTAKE_SESSIONS = [{ id: 'STALE-4', dept: 'Siêu thị cũ' }];
const FRESH_STOCKTAKE_SESSIONS = [{ id: 'FRESH-4', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_STOCKTAKE_COUNTS = [{ id: 'STALE-5', dept: 'Siêu thị cũ' }];
const FRESH_STOCKTAKE_COUNTS = [{ id: 'FRESH-5', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_STOCKTAKE_USER_ACCESS = [{ id: 'STALE-6', username: 'old' }];
const FRESH_STOCKTAKE_USER_ACCESS = [{ id: 'FRESH-6', username: 'new' }];
const STALE_STOCKTAKE_SHELF_CONFIRM = [{ id: 'STALE-7', dept: 'Siêu thị cũ' }];
const FRESH_STOCKTAKE_SHELF_CONFIRM = [{ id: 'FRESH-7', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_STOCKTAKE_SHELF_KS_CONFIRM = [{ id: 'STALE-8', dept: 'Siêu thị cũ' }];
const FRESH_STOCKTAKE_SHELF_KS_CONFIRM = [{ id: 'FRESH-8', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_STOCKTAKE_SHELF_GM_CONFIRM = [{ id: 'STALE-9', dept: 'Siêu thị cũ' }];
const FRESH_STOCKTAKE_SHELF_GM_CONFIRM = [{ id: 'FRESH-9', dept: 'Siêu thị số 275 Nguyễn Trãi' }];
const STALE_KIEMKE_SHELF_LOCATIONS = [{ id: 'STALE-10', dept: 'Siêu thị cũ' }];
const FRESH_KIEMKE_SHELF_LOCATIONS = [{ id: 'FRESH-10', dept: 'Siêu thị số 275 Nguyễn Trãi' }];

const FRESH_BY_COLLECTION = {
  shelfLocations: FRESH_SHELF_LOCATIONS,
  shelfRecords: FRESH_SHELF_RECORDS,
  stocktakeSessions: FRESH_STOCKTAKE_SESSIONS,
  stocktakeCounts: FRESH_STOCKTAKE_COUNTS,
  stocktakeUserAccess: FRESH_STOCKTAKE_USER_ACCESS,
  stocktakeShelfConfirmations: FRESH_STOCKTAKE_SHELF_CONFIRM,
  stocktakeShelfKiemSoatConfirmations: FRESH_STOCKTAKE_SHELF_KS_CONFIRM,
  stocktakeShelfGomMaConfirmations: FRESH_STOCKTAKE_SHELF_GM_CONFIRM,
  kiemKeShelfLocations: FRESH_KIEMKE_SHELF_LOCATIONS
};

// APP_DATA đứng thế cachedAppData.data (dbo.AppData thật) — CỐ Ý giữ nguyên bản STALE cho 9 key đã
// "tốt nghiệp" bảng riêng, mô phỏng CHÍNH XÁC tình huống sản xuất: dữ liệu tốt nghiệp bảng riêng rồi
// nhưng AppData cũ không bao giờ bị xoá/đồng bộ lại. shelfStockThresholds KHÔNG có bản stale/fresh
// riêng (xem giải thích đầu file) — chỉ 1 giá trị CURRENT_SHELF_THRESHOLDS, đứng thế đúng thực tế là
// giá trị AppData này vốn luôn mới, không có khái niệm "cũ" ở đây.
const APP_DATA = {
  users: USERS,
  shelfLocations: STALE_SHELF_LOCATIONS,
  shelfRecords: STALE_SHELF_RECORDS,
  shelfStockThresholds: CURRENT_SHELF_THRESHOLDS,
  stocktakeSessions: STALE_STOCKTAKE_SESSIONS,
  stocktakeCounts: STALE_STOCKTAKE_COUNTS,
  stocktakeUserAccess: STALE_STOCKTAKE_USER_ACCESS,
  stocktakeShelfConfirmations: STALE_STOCKTAKE_SHELF_CONFIRM,
  stocktakeShelfKiemSoatConfirmations: STALE_STOCKTAKE_SHELF_KS_CONFIRM,
  stocktakeShelfGomMaConfirmations: STALE_STOCKTAKE_SHELF_GM_CONFIRM,
  kiemKeShelfLocations: STALE_KIEMKE_SHELF_LOCATIONS
};

let getAllForCollectionCachedCalls = [];

stubModule('lib/appData', {
  getAllAppDataWithVersionsCached: async () => ({ data: APP_DATA, versions: {} })
});
stubModule('lib/taskStore', { getAllTasksCached: async () => [] });
stubModule('lib/operationWorkItemStore', { getAllWorkItemsCached: async () => [] });

stubModule('lib/recordStore', {
  // THẬT khớp sản xuất: 10 key này KHÔNG nằm trong MIGRATED_COLLECTIONS (chính là lỗ hổng vừa vá) — nên
  // migratedList của routes/data.js sẽ KHÔNG đụng tới chúng, y hệt thật.
  MIGRATED_COLLECTIONS: new Set([]),
  getAllForCollectionCached: async (collection) => {
    getAllForCollectionCachedCalls.push(collection);
    if (FRESH_BY_COLLECTION[collection]) return FRESH_BY_COLLECTION[collection].map(r => ({ ...r }));
    return [];
  },
  getForCollectionByDeptCached: async () => [],
  getForCollectionByUsernameCached: async () => [],
  getForCollectionByColumnCached: async () => []
});

let CURRENT_USERNAME = ADMIN.username;
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const fresh = USERS.find(u => u.username === CURRENT_USERNAME);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async (p) => p,
  isBcryptHash: () => false,
  validatePin: () => true
});

const express = require('express');
const { createRunner, assertEqual, assert } = require('./testHarness');
const dataRoutes = require('../routes/data');

let PORT = 0;
function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/data', dataRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function api(method, urlPath) {
  const res = await fetch(`http://127.0.0.1:${PORT}${urlPath}`, { method });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

async function main() {
  const server = await startApp();
  const run = createRunner();

  try {
    getAllForCollectionCachedCalls = [];
    const fetched = await api('GET', '/api/data');
    const body = fetched.body || {};
    await run.run('GET /api/data: trả 200', async () => {
      assertEqual(fetched.status, 200, 'phải trả 200');
    });

    const checks = [
      ['shelfLocations', FRESH_SHELF_LOCATIONS, STALE_SHELF_LOCATIONS],
      ['shelfRecords', FRESH_SHELF_RECORDS, STALE_SHELF_RECORDS],
      ['stocktakeSessions', FRESH_STOCKTAKE_SESSIONS, STALE_STOCKTAKE_SESSIONS],
      ['stocktakeCounts', FRESH_STOCKTAKE_COUNTS, STALE_STOCKTAKE_COUNTS],
      ['stocktakeUserAccess', FRESH_STOCKTAKE_USER_ACCESS, STALE_STOCKTAKE_USER_ACCESS],
      ['stocktakeShelfConfirmations', FRESH_STOCKTAKE_SHELF_CONFIRM, STALE_STOCKTAKE_SHELF_CONFIRM],
      ['stocktakeShelfKiemSoatConfirmations', FRESH_STOCKTAKE_SHELF_KS_CONFIRM, STALE_STOCKTAKE_SHELF_KS_CONFIRM],
      ['stocktakeShelfGomMaConfirmations', FRESH_STOCKTAKE_SHELF_GM_CONFIRM, STALE_STOCKTAKE_SHELF_GM_CONFIRM],
      ['kiemKeShelfLocations', FRESH_KIEMKE_SHELF_LOCATIONS, STALE_KIEMKE_SHELF_LOCATIONS]
    ];

    for (const [key, fresh, stale] of checks) {
      await run.run(`GET /api/data: data.${key} = FRESH (id="${fresh[0].id}"), KHÔNG lẫn bản ghi STALE (id="${stale[0].id}")`, async () => {
        const ids = (body[key] || []).map(r => r.id).sort();
        assertEqual(ids.join(','), fresh.map(r => r.id).sort().join(','), `data.${key} phải ĐÚNG bằng bảng thật (FRESH), không phải snapshot AppData cũ`);
        assert(!ids.includes(stale[0].id), `data.${key} KHÔNG được lẫn bản ghi STALE từ AppData cũ`);
      });
    }

    await run.run('getAllForCollectionCached() ĐÃ được gọi cho cả 9 collection (xác nhận route đọc bảng thật, không bỏ sót key nào)', async () => {
      for (const [key] of checks) {
        assert(getAllForCollectionCachedCalls.includes(key), `phải gọi getAllForCollectionCached('${key}')`);
      }
    });

    // shelfStockThresholds: CỐ Ý KHÔNG thuộc bản vá — vẫn phải đọc thẳng từ APP_DATA (đứng thế
    // cachedAppData, vốn luôn mới sẵn), và PHẢI KHÔNG đi qua getAllForCollectionCached() (canh gác đúng
    // lỗi agent review độc lập phát hiện: gộp nhầm key này vào sẽ tạo ra cửa sổ trễ ~3s không hề có).
    await run.run('GET /api/data: data.shelfStockThresholds đọc THẲNG từ AppData (không qua getAllForCollectionCached — tránh tạo mới cửa sổ trễ 3s)', async () => {
      const ids = (body.shelfStockThresholds || []).map(r => r.id).sort();
      assertEqual(ids.join(','), CURRENT_SHELF_THRESHOLDS.map(r => r.id).sort().join(','), 'data.shelfStockThresholds phải khớp đúng giá trị AppData (đã luôn mới sẵn)');
      assert(!getAllForCollectionCachedCalls.includes('shelfStockThresholds'), 'KHÔNG được gọi getAllForCollectionCached(\'shelfStockThresholds\') — key này chưa "tốt nghiệp" bảng riêng, đọc qua đó sẽ dính cache 3s không được invalidate khi ghi');
    });
  } finally {
    server.close();
  }

  run.summary();
}

main().catch(err => { console.error(err); process.exit(1); });
