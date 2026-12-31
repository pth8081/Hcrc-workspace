// server/tests/test-users-session-version-strip.js
//
// BUG THẬT đã sửa (báo cáo thực tế 10/2026: admin chỉ mở ĐÚNG 1 màn hình/1 phiên vẫn nhận cảnh báo
// "⚠️ Đúng bản ghi người dùng bạn đang sửa vừa bị thay đổi ở nơi khác" mỗi khi sửa hồ sơ 1 người dùng)
// — nguyên nhân: sessionVersion (routes/auth.js tăng ở MỌI lượt đăng nhập thành công từ đợt "1 tài khoản
// 1 kết nối", xem lib/auth.js requireAuth so payload.sv) trước đây (1) vẫn lộ ra qua GET /api/data nên
// bản chụp DB.users trên trình duyệt LUÔN có thể lệch với CSDL chỉ vì có người đăng nhập lại — không
// liên quan gì tới nội dung admin đang sửa — khiến retryUsersSaveAfterConflict() (public/js/core.js) so
// sánh sâu 2 bản ghi thấy khác nhau và báo "xung đột thật" một cách oan uổng; và (2) routes/data.js
// prepareUsersForSave() vẫn tin nguyên "u.sessionVersion" do client gửi lên khi ghi NGUYÊN MẢNG "users"
// — nếu client đang cầm bản CŨ, lượt lưu 1 field bất kỳ (VD số điện thoại) sẽ ÂM THẦM GHI ĐÈ
// sessionVersion thật về giá trị CŨ, có thể vô hiệu hoá NGAY phiên đăng nhập vừa cấp của người khác.
//
// Test 2 vế của fix:
//   1. GET /api/data/users — sessionVersion không còn xuất hiện trong response (giống pass/pinHash...).
//   2. POST /api/data/users — "u.sessionVersion" do client gửi lên bị BỎ QUA hoàn toàn, CSDL luôn giữ
//      đúng giá trị đang có (trừ khi CHÍNH lượt lưu này đặt PIN mới cho user đó — vẫn phải tăng đúng
//      như trước, không bị fix này chặn nhầm).
//
// Chạy: node server/tests/test-users-session-version-strip.js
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

const ADMIN = { id: 1, username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true, sessionVersion: 1 };
const NV1 = { id: 2, username: 'nv1', name: 'Nhân Viên 1', dept: 'Phòng A', perms: {}, active: true, sessionVersion: 7 };

let APP_DATA;
function resetData() {
  // depts (Đợt 5, mức Thấp — prepareUsersForSave() giờ validate dept khi THAY ĐỔI/GÁN MỚI so với danh
  // mục, xem routes/data.js) — seed đủ dept dùng trong file này để không bị 400 oan.
  APP_DATA = { users: [{ ...ADMIN }, { ...NV1 }], permGroups: [], depts: ['Ban Giám Đốc', 'Phòng A', 'Phòng B'], stores: [] };
}
resetData();

stubModule('lib/appData', {
  getAppDataValue: async (key) => APP_DATA[key],
  getAppDataValueWithVersion: async (key) => ({ value: APP_DATA[key], version: '1' }),
  getAllAppDataWithVersionsCached: async () => ({ data: APP_DATA, versions: {} }),
  setAppDataValue: async (key, value) => { APP_DATA[key] = value; },
  setAppDataValueIfVersionMatches: async (key, value) => { APP_DATA[key] = value; return { conflict: false, version: '2' }; },
  withLockedAppDataValue: async (key, fn) => { const result = await fn(APP_DATA[key]); APP_DATA[key] = result; return result; }
});
stubModule('lib/auth', {
  requireAuth: (req, res, next) => { req.user = { username: 'admin' }; req.freshUser = ADMIN; next(); },
  blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async (p) => `hashed:${p}`,
  isBcryptHash: () => false,
  validatePin: () => null
});
stubModule('lib/adminAuth', {
  isCurrentlyAdmin: async () => true,
  isCurrentlyAdminOrUniformManage: async () => true
});
// cascadeUsernameChangesToTaskAssignedBy() (re-audit lần 9, lib/taskStore.js) gọi hàm này khi lưu
// 'users' có đổi tên/xoá username — không liên quan tới bài test này, no-op để không vỡ route thật.
stubModule('lib/taskStore', { getAllTasksCached: async () => [], cascadeUsernameChangesToTaskAssignedBy: async () => 0 });
stubModule('lib/operationWorkItemStore', { getAllWorkItemsCached: async () => [], cascadeUsernameChangesToWorkItemAssignment: async () => 0 });
stubModule('lib/recordStore', { MIGRATED_COLLECTIONS: new Set(), getAllForCollectionCached: async () => [], getForCollectionByDeptCached: async () => [], getForCollectionByUsernameCached: async () => [], getForCollectionByColumnCached: async () => [] });

const express = require('express');
const { createRunner, assertEqual } = require('./testHarness');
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

async function api(method, urlPath, body) {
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
    await run.run('GET /api/data/users — sessionVersion KHÔNG xuất hiện trong response (như pass/pinHash)', async () => {
      resetData();
      const res = await api('GET', '/api/data/users');
      assertEqual(res.status, 200, `phải đọc thành công, got: ${JSON.stringify(res.body)}`);
      const nv1 = res.body.find(u => u.username === 'nv1');
      assertEqual(nv1 && !('sessionVersion' in nv1), true, `sessionVersion phải bị lọc khỏi GET /api/data/users, got: ${JSON.stringify(nv1)}`);
    });

    await run.run('POST /api/data/users — sessionVersion client gửi lên (bản CŨ/giả) bị BỎ QUA, CSDL giữ nguyên giá trị thật', async () => {
      resetData();
      const payload = [
        { ...ADMIN },
        // Client đang cầm bản CŨ (sessionVersion=7 lúc tải trang), thật ra CSDL đã tăng lên 9 do người
        // này vừa đăng nhập lại — client KHÔNG hề biết field này (đã bị GET lọc mất) nên gửi lên bất kỳ
        // giá trị nào ở đây (kể cả cố tình gửi số khác) đều phải bị bỏ qua hoàn toàn.
        { id: 2, username: 'nv1', name: 'Nhân Viên 1 (sửa SĐT)', dept: 'Phòng A', perms: {}, active: true, sessionVersion: 999 }
      ];
      APP_DATA.users[1].sessionVersion = 9; // giả lập: CSDL thật đã tăng do người này vừa đăng nhập lại
      const res = await api('POST', '/api/data/users', payload);
      assertEqual(res.status, 200, `phải lưu thành công, got: ${JSON.stringify(res.body)}`);
      const saved = APP_DATA.users.find(u => u.username === 'nv1');
      assertEqual(saved.sessionVersion, 9, `sessionVersion phải giữ ĐÚNG giá trị CSDL (9), KHÔNG bị client (999) ghi đè, got: ${saved.sessionVersion}`);
      assertEqual(saved.name, 'Nhân Viên 1 (sửa SĐT)', 'field admin THẬT SỰ sửa (name) vẫn phải được ghi đúng');
    });

    await run.run('POST /api/data/users — đặt PIN mới cho user khác VẪN tăng sessionVersion như trước (fix không chặn nhầm)', async () => {
      resetData();
      const payload = [
        { ...ADMIN },
        { id: 2, username: 'nv1', name: 'Nhân Viên 1', dept: 'Phòng A', perms: {}, active: true, pin: '123456' }
      ];
      const res = await api('POST', '/api/data/users', payload);
      assertEqual(res.status, 200, `phải lưu thành công, got: ${JSON.stringify(res.body)}`);
      const saved = APP_DATA.users.find(u => u.username === 'nv1');
      assertEqual(saved.sessionVersion, 8, `đặt PIN mới phải tăng sessionVersion (7 -> 8) để đăng xuất phiên cũ, got: ${saved.sessionVersion}`);
    });

    await run.run('POST /api/data/users — tạo user MỚI có mật khẩu -> sessionVersion tự tính = 1 (KHÔNG lấy nhầm giá trị 42 do client tự gửi)', async () => {
      // Kịch bản ĐÃ CẬP NHẬT (Đợt 5, phát hiện phụ khi vá dept validation — KHÔNG liên quan tới dept):
      // trước đây user MỚI không bắt buộc có mật khẩu nên sessionVersion giữ nguyên "undefined" (không
      // qua nhánh đặt mật khẩu ở dưới). Từ khi có chốt chặn "USER-BULK-04" (missingPasswordUsernames,
      // ngay dưới) bắt buộc MỌI user MỚI phải có mật khẩu, user MỚI LUÔN đi qua nhánh đặt mật khẩu ->
      // sessionVersion LUÔN được tính lại = (prior?.sessionVersion || 0) + 1 = 1 (prior không tồn tại) —
      // đây là hành vi ĐÚNG/nhất quán (mật khẩu MỚI luôn vô hiệu hoá phiên cũ, dù "phiên cũ" ở đây chưa
      // từng tồn tại), KHÔNG phải regression. Điều thực sự cần kiểm vẫn giữ nguyên: giá trị 42 client tự
      // gửi KHÔNG được dùng trực tiếp — server LUÔN tự tính lại.
      resetData();
      const payload = [
        { ...ADMIN },
        { ...NV1 },
        { id: 3, username: 'nv3', pass: 'MatKhau@2024', name: 'Nhân Viên 3', dept: 'Phòng B', perms: {}, active: true, sessionVersion: 42 }
      ];
      const res = await api('POST', '/api/data/users', payload);
      assertEqual(res.status, 200, `phải lưu thành công, got: ${JSON.stringify(res.body)}`);
      const saved = APP_DATA.users.find(u => u.username === 'nv3');
      assertEqual(saved.sessionVersion, 1, `user MỚI có mật khẩu -> sessionVersion phải tự tính = 1, KHÔNG lấy 42 do client tự gửi, got: ${saved.sessionVersion}`);
    });

    // ===== activeSessions/maxConcurrentSessions (11/2026, hỗ trợ N phiên đồng thời) — CÙNG LÝ DO/KHUÔN
    // sessionVersion ở trên: activeSessions chỉ được phép sửa qua các luồng đích danh của lib/auth.js/
    // routes/auth.js, KHÔNG BAO GIỜ qua lượt lưu nguyên mảng "users" này; maxConcurrentSessions NGƯỢC
    // LẠI do admin tự gán qua form nên được ghi bình thường, chỉ validate lại ở server. =====
    await run.run('GET /api/data/users — activeSessions KHÔNG xuất hiện trong response (như sessionVersion/pass/pinHash)', async () => {
      resetData();
      APP_DATA.users[1].activeSessions = [{ jti: 'abc', createdAt: '2026-01-01', lastSeenAt: '2026-01-01' }];
      const res = await api('GET', '/api/data/users');
      assertEqual(res.status, 200);
      const nv1 = res.body.find(u => u.username === 'nv1');
      assertEqual(nv1 && !('activeSessions' in nv1), true, `activeSessions phải bị lọc khỏi GET /api/data/users, got: ${JSON.stringify(nv1)}`);
    });

    await run.run('POST /api/data/users — activeSessions client gửi lên (giả) bị BỎ QUA hoàn toàn, CSDL giữ nguyên giá trị thật', async () => {
      resetData();
      APP_DATA.users[1].activeSessions = [{ jti: 'real-session', createdAt: '2026-01-01', lastSeenAt: '2026-01-01' }];
      const payload = [
        { ...ADMIN },
        { id: 2, username: 'nv1', name: 'Nhân Viên 1 (sửa SĐT)', dept: 'Phòng A', perms: {}, active: true, activeSessions: [{ jti: 'fake-injected', createdAt: '2099-01-01', lastSeenAt: '2099-01-01' }] }
      ];
      const res = await api('POST', '/api/data/users', payload);
      assertEqual(res.status, 200, `phải lưu thành công, got: ${JSON.stringify(res.body)}`);
      const saved = APP_DATA.users.find(u => u.username === 'nv1');
      assertEqual(JSON.stringify(saved.activeSessions), JSON.stringify([{ jti: 'real-session', createdAt: '2026-01-01', lastSeenAt: '2026-01-01' }]), `activeSessions phải giữ ĐÚNG giá trị CSDL, KHÔNG bị client ghi đè, got: ${JSON.stringify(saved.activeSessions)}`);
    });

    await run.run('POST /api/data/users — maxConcurrentSessions hợp lệ (VD 3) được admin gán bình thường', async () => {
      resetData();
      const payload = [
        { ...ADMIN },
        { id: 2, username: 'nv1', name: 'Nhân Viên 1', dept: 'Phòng A', perms: {}, active: true, maxConcurrentSessions: 3 }
      ];
      const res = await api('POST', '/api/data/users', payload);
      assertEqual(res.status, 200, `phải lưu thành công, got: ${JSON.stringify(res.body)}`);
      const saved = APP_DATA.users.find(u => u.username === 'nv1');
      assertEqual(saved.maxConcurrentSessions, 3, `maxConcurrentSessions hợp lệ phải được lưu đúng, got: ${saved.maxConcurrentSessions}`);
    });

    await run.run('POST /api/data/users — maxConcurrentSessions KHÔNG hợp lệ (0, âm, >20, chữ) -> 400 rõ ràng, KHÔNG lưu gì', async () => {
      resetData();
      for (const bad of [0, -1, 21, 'abc']) {
        const payload = [
          { ...ADMIN },
          { id: 2, username: 'nv1', name: 'Nhân Viên 1', dept: 'Phòng A', perms: {}, active: true, maxConcurrentSessions: bad }
        ];
        const res = await api('POST', '/api/data/users', payload);
        assertEqual(res.status, 400, `maxConcurrentSessions=${JSON.stringify(bad)} phải bị từ chối 400, got: ${res.status} ${JSON.stringify(res.body)}`);
      }
    });

    run.summary();
  } finally {
    server.close();
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
