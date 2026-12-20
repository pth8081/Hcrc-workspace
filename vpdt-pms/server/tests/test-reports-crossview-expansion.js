// tests/test-reports-crossview-expansion.js — GET /api/reports/:collection (routes/reports.js): mở
// rộng "xem chéo Báo Cáo" (reportViewAll/reportExtraKeys) ra 24 collection KHÔNG thuộc Nhân Sự (12/2026,
// theo yêu cầu TRỰC TIẾP người dùng: "người được cấp quyền xem toàn bộ module báo cáo thì có thể xem
// được tất cả các báo cáo hiện tại ở các module mà không cần phải truy cập vào từng module"). Trước đợt
// này chỉ có 2 collection làm được (checklistSubmissions/rebateCalculations, xem test-checklist-report-
// crossview.js — KHÔNG đổi gì, không cần hồi quy lại ở đây).
//
// Mirror ĐÚNG khuôn stub-module/mount-route-thật của test-khoi0-meeting-periodicreport-gate.js (KHÔNG
// mock lib/recordViewScope.js — giữ nguyên filter*ForUser()/hasModuleAccessServer() THẬT, chỉ mock tầng
// đọc dữ liệu thô bên dưới).
//
// Chạy: node server/tests/test-reports-crossview-expansion.js
'use strict';
const http = require('http');
const path = require('path');
const express = require('express');
const { createRunner, assertEqual, assert } = require('./testHarness');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

const CONTRACTS = [
  { id: 1, dept: 'Phòng A', creator: 'nv-a', approvalStatus: 'APPROVED', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 2, dept: 'Phòng B', creator: 'nv-b', approvalStatus: 'APPROVED', createdAt: '2026-01-02T00:00:00.000Z' }
];
const LICENSES = [
  { id: 10, dept: 'Phòng A', creator: 'nv-a', rootLicenseId: null, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 11, dept: 'Phòng A', creator: 'nv-a', rootLicenseId: 10, createdAt: '2026-01-02T00:00:00.000Z' }, // bản gia hạn con — postFilter PHẢI loại dù cross-view
  { id: 12, dept: 'Phòng B', creator: 'nv-b', rootLicenseId: null, createdAt: '2026-01-03T00:00:00.000Z' }
];
const REBATE_CALCULATIONS = [
  { id: 20, dept: 'Phòng Mua Hàng', createdAt: '2026-01-01T00:00:00.000Z', periodStart: '2026-01-01T00:00:00.000Z' }
];
const TRAINING_CLASSES = [
  { id: 30, dept: 'Siêu Thị A', createdAt: '2026-01-01T00:00:00.000Z' }
];
const STOCKTAKE_SESSIONS = [
  { id: 40, dept: 'Siêu Thị A', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 41, dept: 'Siêu Thị B', createdAt: '2026-01-02T00:00:00.000Z' }
];

const DATA_BY_COLLECTION = {
  contracts: CONTRACTS, licenses: LICENSES, rebateCalculations: REBATE_CALCULATIONS,
  trainingClasses: TRAINING_CLASSES, stocktakeSessions: STOCKTAKE_SESSIONS
};

stubModule('lib/recordStore', {
  DEDICATED_TABLES: {
    contracts: { columns: { Dept: {} } }, licenses: { columns: { Dept: {} } },
    rebateCalculations: { columns: {} }, trainingClasses: { columns: {} },
    stocktakeSessions: { columns: { Dept: {} } }
  },
  getAllForCollectionCached: async () => [],
  queryDedicatedRecords: async (collection, { where } = {}) => {
    let items = (DATA_BY_COLLECTION[collection] || []).map(r => ({ ...r }));
    if (where && where.Dept) items = items.filter(r => r.dept === where.Dept);
    return { items };
  }
});
stubModule('lib/taskStore', { queryTasksInRange: async () => ({ items: [] }) });
stubModule('lib/appData', { getAllAppDataWithVersionsCached: async () => ({ data: { users: [] }, versions: {} }) });
stubModule('lib/operationWorkItemStore', { getAllWorkItemsCached: async () => [] });

let CURRENT_USER = null;
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    if (!CURRENT_USER) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: CURRENT_USER.username, name: CURRENT_USER.name };
    req.freshUser = CURRENT_USER;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

const reportsRoutes = require('../routes/reports');

let PORT = 0;
function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function api(collection, asUser) {
  CURRENT_USER = asUser;
  const res = await fetch(`http://127.0.0.1:${PORT}/api/reports/${collection}`);
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

// hasModuleAccessServer() mặc định MỞ (opt-OUT, không phải opt-IN) khi perms.moduleAccess không khai
// báo gì — nên MỌI user dưới đây PHẢI khai báo moduleAccess={<key>: false} TƯỜNG MINH mới thực sự kiểm
// tra đúng "Khối 0" (xem lib/recordViewScope.js::hasModuleAccessServer()), không để mặc định "mở sẵn"
// làm sai lệch ý nghĩa test.
const OUTSIDER_MODULE_OFF = { username: 'ketoan1', dept: 'Phòng Kế Toán', perms: { moduleAccess: { contract: false } } };
const OUTSIDER_VIEWALL = { username: 'ketoan1', dept: 'Phòng Kế Toán', perms: { reportViewAll: true, moduleAccess: { contract: false } } };
const OUTSIDER_EXTRAKEY_CONTRACT = { username: 'ketoan1', dept: 'Phòng Kế Toán', perms: { moduleAccess: { contract: false } }, reportExtraKeys: ['contract'] };
const OUTSIDER_EXTRAKEY_WRONG = { username: 'ketoan1', dept: 'Phòng Kế Toán', perms: { moduleAccess: { contract: false } }, reportExtraKeys: ['car'] };
const ADMIN = { username: 'admin', dept: 'Ban Giám Đốc', perms: { admin: true } };
const STOCKTAKE_OUTSIDER_MODULE_OFF = { username: 'nv-kk', dept: 'Siêu Thị X', perms: { moduleAccess: { kiemKe: false } } };
const STOCKTAKE_OUTSIDER_VIEWALL = { username: 'nv-kk', dept: 'Siêu Thị X', perms: { reportViewAll: true, moduleAccess: { kiemKe: false } } };
const HR_OUTSIDER_MODULE_OFF_VIEWALL = { username: 'nv-hr', dept: 'Siêu Thị X', perms: { reportViewAll: true, moduleAccess: { internal: false } } };
// REBATE_OUTSIDER_VIEWALL — PHẢI tắt tường minh moduleAccess.muaHang (KHÔNG dùng chung OUTSIDER_VIEWALL
// ở trên, vốn chỉ tắt moduleAccess.contract) — nếu không, hasModuleAccessServer() mặc định MỞ cho
// 'muaHang' (chưa khai báo = coi như chưa tắt) khiến test "LỖI ĐÃ VÁ" bên dưới PASS giả (Khối-0 tình cờ
// không chặn gì cả vì chưa từng tắt đúng key, chứ không phải nhờ bản vá hasReportCrossViewAccess()) —
// tự phát hiện lúc self-verify (tạm tắt bản vá vẫn thấy test pass sai) nên sửa lại cho đúng ở đây.
const REBATE_OUTSIDER_VIEWALL = { username: 'ketoan1', dept: 'Phòng Kế Toán', perms: { reportViewAll: true, moduleAccess: { muaHang: false } } };

async function main() {
  const server = await startApp();
  const run = createRunner();

  try {
    await run.run('contracts: moduleAccess.contract=false, KHÔNG reportViewAll -> 403 (Khối 0, hành vi CŨ không đổi)', async () => {
      const res = await api('contracts', OUTSIDER_MODULE_OFF);
      assertEqual(res.status, 403, `phải 403, got ${res.status} ${JSON.stringify(res.body)}`);
    });

    await run.run('contracts: reportViewAll -> 200, thấy TOÀN BỘ (cả Phòng A lẫn Phòng B) dù moduleAccess.contract=false', async () => {
      const res = await api('contracts', OUTSIDER_VIEWALL);
      assertEqual(res.status, 200, `phải 200, got ${res.status} ${JSON.stringify(res.body)}`);
      assertEqual(res.body.items.length, 2, `phải thấy cả 2 hợp đồng, got ${JSON.stringify(res.body.items)}`);
    });

    await run.run('contracts: reportExtraKeys=["contract"] (đúng key) -> 200, thấy TOÀN BỘ', async () => {
      const res = await api('contracts', OUTSIDER_EXTRAKEY_CONTRACT);
      assertEqual(res.status, 200);
      assertEqual(res.body.items.length, 2);
    });

    await run.run('contracts: reportExtraKeys=["car"] (SAI key, không phải "contract") -> vẫn 403 như người ngoài thường (Khối 0 không được bỏ qua)', async () => {
      const res = await api('contracts', OUTSIDER_EXTRAKEY_WRONG);
      assertEqual(res.status, 403, `key không khớp không được cấp cross-view, got ${res.status} ${JSON.stringify(res.body)}`);
    });

    await run.run('contracts: admin -> 200, thấy toàn bộ (hành vi gốc, không đổi)', async () => {
      const res = await api('contracts', ADMIN);
      assertEqual(res.status, 200);
      assertEqual(res.body.items.length, 2);
    });

    await run.run('licenses: reportViewAll -> thấy TOÀN BỘ phòng ban, NHƯNG postFilter (loại bản gia hạn con rootLicenseId!=null) VẪN áp dụng — bypass filterFn KHÔNG được bypass luôn business rule', async () => {
      const res = await api('licenses', OUTSIDER_VIEWALL);
      assertEqual(res.status, 200, JSON.stringify(res.body));
      const ids = res.body.items.map(r => r.id).sort();
      assertEqual(JSON.stringify(ids), JSON.stringify([10, 12]), `phải loại id=11 (bản gia hạn con), got ${JSON.stringify(ids)}`);
    });

    await run.run('LỖI ĐÃ VÁ: rebateCalculations (Mua Hàng/BAS) — reportViewAll + moduleAccess.muaHang=false trước đây vẫn bị 403 ở Khối-0 dù filterFn đã hỗ trợ cross-view -> nay phải 200', async () => {
      const res = await api('rebateCalculations', REBATE_OUTSIDER_VIEWALL);
      assertEqual(res.status, 200, `phải 200 (lỗi Khối-0 đã vá), got ${res.status} ${JSON.stringify(res.body)}`);
      assertEqual(res.body.items.length, 1);
    });

    await run.run('stocktakeSessions (MỚI thêm vào Báo Cáo): moduleAccess.kiemKe=false, KHÔNG reportViewAll -> 403', async () => {
      const res = await api('stocktakeSessions', STOCKTAKE_OUTSIDER_MODULE_OFF);
      assertEqual(res.status, 403, `phải 403, got ${res.status} ${JSON.stringify(res.body)}`);
    });

    await run.run('stocktakeSessions: reportViewAll -> 200, thấy TOÀN BỘ (cả Siêu Thị A lẫn B) dù moduleAccess.kiemKe=false', async () => {
      const res = await api('stocktakeSessions', STOCKTAKE_OUTSIDER_VIEWALL);
      assertEqual(res.status, 200, JSON.stringify(res.body));
      assertEqual(res.body.items.length, 2, `phải thấy cả 2 kỳ kiểm kê, got ${JSON.stringify(res.body.items)}`);
    });

    await run.run('NHÓM NHÂN SỰ (trainingClasses): reportViewAll KHÔNG được bỏ qua Khối-0 (moduleAccess.internal=false) — vẫn 403 như trước (loại trừ theo đúng xác nhận người dùng)', async () => {
      const res = await api('trainingClasses', HR_OUTSIDER_MODULE_OFF_VIEWALL);
      assertEqual(res.status, 403, `Nhân Sự PHẢI vẫn chặn dù có reportViewAll, got ${res.status} ${JSON.stringify(res.body)}`);
    });

    run.summary();
  } finally {
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
