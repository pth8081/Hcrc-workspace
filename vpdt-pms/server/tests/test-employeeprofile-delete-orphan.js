// server/tests/test-employeeprofile-delete-orphan.js
//
// "🗑️ Xoá Hồ Sơ Nháp Mồ Côi" (12/2026, theo yêu cầu người dùng — ngay sau đợt vá trùng Mã Nhân Viên
// Onboarding Hiếu/Phương): mỗi lần "✏️ Sửa Quy Trình" đổi Mã Nhân Viên của 1 quy trình Onboarding
// (routes/records.js::syncDraftProfileOnOnboardingEdited(), nhánh (a)), hồ sơ Nháp ở Mã CŨ cố ý KHÔNG bị
// xoá (chỉ gỡ processId/onboardingQueueStatus) — giữ lại để tra soát nếu cần. Qua nhiều lần đổi mã
// thử-sai, những hồ sơ "mồ côi" này tích tụ trong "Quản Lý Hồ Sơ" với tên "(chưa rõ)" + Phòng Ban trống,
// trước đây KHÔNG CÓ route xoá employeeProfiles nào cả. Route mới POST /by-code/:employeeCode/delete-
// orphan CHỈ cho phép xoá hồ sơ THẬT SỰ vô hại — CẢ 3 điều kiện: còn DRAFT, KHÔNG gắn processId nào,
// CHƯA liên kết tài khoản VPDT nào.
//
// Chạy: node server/tests/test-employeeprofile-delete-orphan.js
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

const HR_MGR = { username: 'hr1', name: 'Nhân Sự Trưởng', dept: 'Phòng Nhân Sự', perms: { hrProfileManage: true }, active: true };
const HR_EDIT_ONLY = { username: 'hredit1', name: 'HR Chỉ Sửa', dept: 'Phòng Nhân Sự', perms: { hrProfileEdit: true }, active: true };
let USERS = [HR_MGR, HR_EDIT_ONLY];

let APP_DATA;
function resetAppData() {
  APP_DATA = {
    users: USERS,
    employeeProfiles: [
      { employeeCode: 'BL9201', status: 'DRAFT', processId: null, username: null, dept: null, jobTitle: null },
      { employeeCode: 'BL9202', status: 'DRAFT', processId: 501, username: null, dept: 'Siêu thị A' },
      { employeeCode: 'BL9203', status: 'DRAFT', processId: null, username: 'nv9203', dept: 'Siêu thị A' },
      { employeeCode: 'BL9204', status: 'ACTIVE', processId: null, username: 'nv9204', dept: 'Siêu thị A' }
    ]
  };
}
resetAppData();

let PORT = 0;
let CURRENT_USERNAME = HR_MGR.username;
let SYSTEM_LOGS_CAPTURED = [];

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
  getAllAppData: async () => APP_DATA,
  withLockedAppDataValue: async (key, fn) => { APP_DATA[key] = await fn(APP_DATA[key]); return APP_DATA[key]; }
});
stubModule('lib/recordStore', {
  getAllForCollection: async () => [],
  withLockedRecordForCollection: async () => { throw new Error('not used in this test'); }
});
stubModule('lib/systemLogStore', {
  insertSystemLog: async (entry) => { SYSTEM_LOGS_CAPTURED.push(entry); },
  querySystemLogs: async () => ({ items: [], total: 0 })
});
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

const express = require('express');
const { createRunner, assertEqual, assert } = require('./testHarness');
const employeeProfileRoutes = require('../routes/employeeProfile');

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/hr-profile', employeeProfileRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function api(method, urlPath, body, asUser) {
  if (asUser) CURRENT_USERNAME = asUser.username;
  const res = await fetch(`http://127.0.0.1:${PORT}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

async function main() {
  const server = await startApp();
  const run = createRunner();
  try {
    await run.run('POST /delete-orphan: hồ sơ KHÔNG tồn tại -> 404', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL_KHONG_TON_TAI/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 404, JSON.stringify(r.body));
    });

    await run.run('POST /delete-orphan: actor KHÔNG có hrProfileManage (chỉ hrProfileEdit) -> 403', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL9201/delete-orphan', {}, HR_EDIT_ONLY);
      assertEqual(r.status, 403, JSON.stringify(r.body));
      assert(APP_DATA.employeeProfiles.some(p => p.employeeCode === 'BL9201'), 'Hồ sơ KHÔNG được xoá khi bị chặn 403');
    });

    await run.run('POST /delete-orphan: hồ sơ ĐANG gắn processId (chưa mồ côi) -> 409, KHÔNG xoá', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL9202/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 409, JSON.stringify(r.body));
      assert(APP_DATA.employeeProfiles.some(p => p.employeeCode === 'BL9202'), 'Hồ sơ còn gắn quy trình KHÔNG được xoá');
    });

    await run.run('POST /delete-orphan: hồ sơ ĐÃ liên kết tài khoản VPDT -> 409, KHÔNG xoá', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL9203/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 409, JSON.stringify(r.body));
      assert(APP_DATA.employeeProfiles.some(p => p.employeeCode === 'BL9203'), 'Hồ sơ đã liên kết tài khoản KHÔNG được xoá');
    });

    await run.run('POST /delete-orphan: hồ sơ status ACTIVE (không còn DRAFT) -> 409, KHÔNG xoá', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL9204/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 409, JSON.stringify(r.body));
      assert(APP_DATA.employeeProfiles.some(p => p.employeeCode === 'BL9204'), 'Hồ sơ ACTIVE KHÔNG được xoá');
    });

    await run.run('POST /delete-orphan: hồ sơ THẬT SỰ mồ côi (DRAFT, không processId, không username) + actor có hrProfileManage -> 200, xoá hẳn khỏi danh sách + ghi System Log', async () => {
      SYSTEM_LOGS_CAPTURED = [];
      const before = APP_DATA.employeeProfiles.length;
      const r = await api('POST', '/api/hr-profile/by-code/BL9201/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 200, JSON.stringify(r.body));
      assertEqual(r.body.removed, true);
      assertEqual(APP_DATA.employeeProfiles.length, before - 1, 'Danh sách phải giảm đúng 1 bản ghi');
      assert(!APP_DATA.employeeProfiles.some(p => p.employeeCode === 'BL9201'), 'Hồ sơ mồ côi phải biến mất hẳn khỏi danh sách');
      assert(SYSTEM_LOGS_CAPTURED.some(l => l.actionType === 'DELETE_ORPHAN_DRAFT_PROFILE' && l.targetObject === 'BL9201'),
        'Phải ghi System Log đúng actionType + targetObject');
    });

    await run.run('POST /delete-orphan: xoá LẠI đúng mã vừa xoá -> 404 (không còn để xoá lần 2)', async () => {
      const r = await api('POST', '/api/hr-profile/by-code/BL9201/delete-orphan', {}, HR_MGR);
      assertEqual(r.status, 404, JSON.stringify(r.body));
    });

    run.summary();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
