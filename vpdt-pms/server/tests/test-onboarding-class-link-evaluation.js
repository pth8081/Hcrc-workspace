// server/tests/test-onboarding-class-link-evaluation.js
//
// Regression test cho tính năng MỚI (12/2026, theo yêu cầu người dùng):
//   "lộ trình tân binh phải được gắn kết quả sau khi học, và phải có đánh giá hoàn thành hoặc không hoàn
//   thành, và danh sách học viên ở lớp tân binh tổ chức phải tự động chuyển sang lộ trình tân binh để có
//   thể đánh giá"
//
// 2 PHẦN:
//
// PHẦN A — autoAssignOnboardingProgressForClassRegistration() (lib/recordActions.js): tự động tạo 1
// onboardingProgress ngay khi 1 học viên được ghi danh vào 1 trainingClasses MÀ CÓ ÍT NHẤT 1
// onboardingPaths.linkedClassId trỏ về đúng lớp đó — cả 2 nhánh: tự đăng ký (POST
// /api/create/trainingRegistrations, routes/create.js) và HR thêm hàng loạt (POST
// /trainingClasses/:id/bulk-register, routes/records.js). Harness: require THẬT routes/create.js +
// routes/records.js + lib/recordActions.js + lib/createValidation.js (không stub logic nghiệp vụ) —
// chỉ stub tầng lưu trữ (lib/recordStore.js/lib/appData.js) + xác thực (lib/auth.js), mirror ĐÚNG khuôn
// tests/test-training-bulk-register-lock-namespace.js.
//
// PHẦN B — confirmOnboardingStage() (lib/recordActions.js): Giai đoạn 1 của 1 lộ trình CÓ gán "Lớp Học
// Tham Chiếu" (linkedClassId) đổi từ "Xác Nhận" 1 chiều cũ sang đánh giá Hoàn Thành/Không Hoàn Thành
// (PASSED/FAILED) — lộ trình KHÔNG gán lớp giữ nguyên hành vi cũ 100%. Test gọi THẲNG hàm thật (pure
// function, không I/O), không cần harness HTTP.
//
// Chạy: node server/tests/test-onboarding-class-link-evaluation.js
'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const assert = require('assert');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err && err.stack ? err.stack : err}`); }
}

async function main() {
  console.log('== PHẦN A: tự động "Phân Công" Lộ Trình Tân Binh khi ghi danh vào Lớp Tân Binh ==');

  const HR = { username: 'hr1', name: 'Cán Bộ Nhân Sự', dept: 'Phòng Nhân Sự', perms: { trainingManage: true }, active: true, startDate: '2020-01-01' };
  const STUDENT1 = { username: 'hv1', name: 'Học Viên Một', dept: 'Phòng CNTT', perms: {}, active: true, startDate: '2026-12-01' };
  const STUDENT2 = { username: 'hv2', name: 'Học Viên Hai', dept: 'Phòng CNTT', perms: {}, active: true, startDate: '2026-12-01' };
  const STUDENT_NO_STARTDATE = { username: 'hv3', name: 'Học Viên Ba (chưa có Ngày Vào Làm)', dept: 'Phòng CNTT', perms: {}, active: true };
  const USERS = [HR, STUDENT1, STUDENT2, STUDENT_NO_STARTDATE];

  let STORE;
  function resetStore() {
    STORE = {
      trainingClasses: [
        { id: 101, title: 'Lớp Tân Binh Tháng 12', category: 'Tân binh', status: 'OPEN', capacity: 50, creator: 'hr1' },
        { id: 102, title: 'Lớp Kỹ Năng Mềm (không liên quan Tân Binh)', category: 'Kỹ năng mềm', status: 'OPEN', capacity: 50, creator: 'hr1' }
      ],
      trainingRegistrations: [],
      onboardingPaths: [
        { id: 9001, name: 'Lộ Trình Tân Binh Mẫu', stage1Criteria: 'GĐ1', stage2Criteria: 'GĐ2', stage3Criteria: '', linkedClassId: 101 },
        { id: 9002, name: 'Lộ Trình Tân Binh Mẫu 2 (cùng trỏ lớp 101)', stage1Criteria: 'GĐ1', stage2Criteria: 'GĐ2', stage3Criteria: '', linkedClassId: 101 },
        { id: 9003, name: 'Lộ Trình Không Liên Kết Lớp Nào', stage1Criteria: 'GĐ1', stage2Criteria: 'GĐ2', stage3Criteria: '', linkedClassId: null }
      ],
      onboardingProgress: []
    };
  }
  resetStore();

  stubModule('lib/recordStore', {
    getAllForCollection: async (c) => (STORE[c] || []).slice(),
    withAppLock: async (key, fn) => fn(),
    insertRecord: async (c, record) => { const item = { ...record }; (STORE[c] = STORE[c] || []).push(item); return item; },
    createForCollection: async (c, builderFn) => { const record = await builderFn((STORE[c] || []).slice()); (STORE[c] = STORE[c] || []).unshift(record); return record; },
    createForCollectionSerialized: async (c, lockKey, builderFn) => { const record = await builderFn((STORE[c] || []).slice()); (STORE[c] = STORE[c] || []).push(record); return record; },
    getTrashItems: async () => []
  });
  stubModule('lib/auth', {
    requireAuth: (req, res, next) => {
      const fresh = USERS.find(u => u.username === req.headers['x-demo-user']);
      if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
      req.user = { username: fresh.username, name: fresh.name };
      req.freshUser = fresh; req.allUsers = USERS;
      next();
    },
    blockIfMustChangePassword: (req, res, next) => next()
  });
  stubModule('lib/appData', {
    getAppDataValue: async () => null,
    getAllAppData: async () => ({ users: USERS, depts: [], stores: [] }),
    withLockedAppDataValue: async (k, fn) => fn(null)
  });

  // require SAU KHI stub (cùng thứ tự tests/test-training-bulk-register-lock-namespace.js) — cả 2 route
  // + lib/recordActions.js + lib/createValidation.js đều là CODE THẬT, không mock lại logic nghiệp vụ.
  const createRoutes = require('../routes/create');
  const recordRoutes = require('../routes/records');
  const app = express();
  app.use(express.json());
  app.use('/api/create', createRoutes);
  app.use('/api/records', recordRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  async function selfRegister(username, classId) {
    return fetch(`http://127.0.0.1:${port}/api/create/trainingRegistrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-user': username },
      body: JSON.stringify({ classId })
    });
  }
  async function bulkRegister(actorUsername, classId, usernames) {
    return fetch(`http://127.0.0.1:${port}/api/records/trainingClasses/${classId}/bulk-register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-user': actorUsername },
      body: JSON.stringify({ usernames })
    });
  }

  await test('Tự đăng ký vào lớp CÓ linkedClassId -> tự tạo onboardingProgress cho đúng CẢ 2 lộ trình cùng trỏ lớp đó', async () => {
    resetStore();
    const res = await selfRegister('hv1', 101);
    assert.strictEqual(res.status, 200, 'đăng ký phải thành công');
    const created = STORE.onboardingProgress.filter(p => p.employeeUsername === 'hv1');
    assert.strictEqual(created.length, 2, `phải tạo đúng 2 bản ghi (2 lộ trình cùng trỏ lớp 101) — có: ${created.length}`);
    assert.ok(created.some(p => p.pathId === 9001), 'phải có bản ghi cho lộ trình 9001');
    assert.ok(created.some(p => p.pathId === 9002), 'phải có bản ghi cho lộ trình 9002');
    created.forEach(p => {
      assert.strictEqual(p.stage1Result, null, 'stage1Result phải khởi tạo null (chưa đánh giá gì)');
      assert.strictEqual(p.creator, 'hr1', 'creator phải là người TẠO LỚP HỌC (hr1), không phải "system" giả hay chính học viên');
      assert.strictEqual(p.employeeUsername, 'hv1');
    });
  });

  await test('Tự đăng ký vào lớp KHÔNG có onboardingPaths nào trỏ tới (lớp 102) -> KHÔNG tạo onboardingProgress nào', async () => {
    resetStore();
    const res = await selfRegister('hv1', 102);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(STORE.onboardingProgress.length, 0, 'không có lộ trình nào gán linkedClassId=102 -> không được tự tạo gì');
  });

  await test('Tự đăng ký của học viên THIẾU Ngày Vào Làm Việc -> đăng ký lớp vẫn THÀNH CÔNG (không bị chặn bởi bước tự động phụ), nhưng không tạo được onboardingProgress', async () => {
    resetStore();
    const res = await selfRegister('hv3', 101);
    assert.strictEqual(res.status, 200, 'việc CHÍNH (đăng ký lớp) không được phép bị lỗi tự động PHỤ làm hỏng');
    assert.strictEqual(STORE.onboardingProgress.length, 0, 'thiếu Ngày Vào Làm Việc -> validateAndPrepareCreate ném lỗi -> bị nuốt, không tạo được, nhưng KHÔNG ảnh hưởng response');
  });

  await test('HR bulk-register NHIỀU học viên vào lớp CÓ linkedClassId -> mỗi học viên tự có onboardingProgress riêng', async () => {
    resetStore();
    const res = await bulkRegister('hr1', 101, ['hv1', 'hv2']);
    assert.strictEqual(res.status, 200);
    const forHv1 = STORE.onboardingProgress.filter(p => p.employeeUsername === 'hv1');
    const forHv2 = STORE.onboardingProgress.filter(p => p.employeeUsername === 'hv2');
    assert.strictEqual(forHv1.length, 2, 'hv1 phải có đúng 2 bản ghi (2 lộ trình trỏ lớp 101)');
    assert.strictEqual(forHv2.length, 2, 'hv2 phải có đúng 2 bản ghi (2 lộ trình trỏ lớp 101)');
  });

  await test('HR bulk-register vào lớp KHÔNG liên kết lộ trình nào (lớp 102) -> KHÔNG tạo gì (giữ nguyên hành vi cũ)', async () => {
    resetStore();
    const res = await bulkRegister('hr1', 102, ['hv1']);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(STORE.onboardingProgress.length, 0);
  });

  await test('Học viên ĐÃ có onboardingProgress cho 1 trong 2 lộ trình từ trước -> bulk-register KHÔNG tạo trùng (chỉ bù thêm lộ trình còn thiếu)', async () => {
    resetStore();
    STORE.onboardingProgress.push({ id: 7001, employeeUsername: 'hv1', pathId: 9001, pathName: 'x', startDate: '2026-12-01', stage1Result: null, stage2Result: null, stage3Evaluation: null, creator: 'hr1' });
    const res = await bulkRegister('hr1', 101, ['hv1']);
    assert.strictEqual(res.status, 200);
    const forHv1 = STORE.onboardingProgress.filter(p => p.employeeUsername === 'hv1');
    assert.strictEqual(forHv1.length, 2, 'phải vẫn đúng 2 dòng tổng cộng — 1 dòng cũ (9001, không bị tạo trùng) + 1 dòng mới bù (9002)');
    assert.strictEqual(forHv1.filter(p => p.pathId === 9001).length, 1, 'KHÔNG được tạo trùng cho lộ trình 9001 đã có sẵn');
    assert.strictEqual(forHv1.filter(p => p.pathId === 9002).length, 1, 'VẪN phải tự bù cho lộ trình 9002 còn thiếu');
  });

  server.close();

  console.log('\n== PHẦN B: confirmOnboardingStage() — đánh giá Hoàn Thành/Không Hoàn Thành khi GĐ1 có Lớp Học Tham Chiếu ==');
  // require THẬT (không stub) — hàm thuần, không I/O, không cần harness HTTP.
  delete require.cache[require.resolve('../lib/recordActions')];
  delete require.cache[require.resolve('../lib/createValidation')];
  const recordActions = require('../lib/recordActions');

  const trainingManageUser = { username: 'hr2', name: 'Nhân Sự 2', dept: 'Phòng Nhân Sự', perms: { trainingManage: true } };
  const LINKED_PATH = { id: 1, name: 'Có liên kết lớp', linkedClassId: 101 };
  const UNLINKED_PATH = { id: 2, name: 'Không liên kết lớp', linkedClassId: null };
  function freshProgress(overrides) {
    return Object.assign({
      id: 1, employeeUsername: 'nv.khac', pathId: 1, stage1Result: null, stage1ConfirmedBy: null,
      stage2Result: null, stage2ConfirmedBy: null, stage3Evaluation: null
    }, overrides);
  }

  await test('GĐ1 CÓ linkedClassId + evaluation=PASSED -> stage1Result = CONFIRMED (Hoàn Thành)', async () => {
    const p = freshProgress();
    const result = recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'PASSED' }, trainingManageUser, p, LINKED_PATH);
    assert.strictEqual(result.stage1Result, 'CONFIRMED');
    assert.strictEqual(result.stage1ConfirmedBy, 'hr2');
  });

  await test('GĐ1 CÓ linkedClassId + evaluation=FAILED -> stage1Result = FAILED (Không Hoàn Thành), KHÔNG phải CONFIRMED', async () => {
    const p = freshProgress();
    const result = recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'FAILED' }, trainingManageUser, p, LINKED_PATH);
    assert.strictEqual(result.stage1Result, 'FAILED');
  });

  await test('GĐ1 đang FAILED -> đánh giá LẠI thành PASSED phải THÀNH CÔNG (không phải ngõ cụt vĩnh viễn)', async () => {
    const p = freshProgress({ stage1Result: 'FAILED' });
    const result = recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'PASSED' }, trainingManageUser, p, LINKED_PATH);
    assert.strictEqual(result.stage1Result, 'CONFIRMED');
  });

  await test('GĐ1 đang FAILED -> đánh giá LẠI thành FAILED (vẫn chưa đạt) phải THÀNH CÔNG, không bị chặn', async () => {
    const p = freshProgress({ stage1Result: 'FAILED' });
    const result = recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'FAILED' }, trainingManageUser, p, LINKED_PATH);
    assert.strictEqual(result.stage1Result, 'FAILED');
  });

  await test('GĐ1 đã CONFIRMED (Hoàn Thành) -> đánh giá lại bị CHẶN 409 (không cho hạ kết quả đã đạt)', async () => {
    const p = freshProgress({ stage1Result: 'CONFIRMED' });
    assert.throws(
      () => recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'FAILED' }, trainingManageUser, p, LINKED_PATH),
      (err) => err.status === 409,
      'phải ném lỗi 409'
    );
  });

  await test('GĐ1 CÓ linkedClassId nhưng thiếu/sai payload.evaluation -> 400 lỗi rõ ràng', async () => {
    const p = freshProgress();
    assert.throws(
      () => recordActions.confirmOnboardingStage({ stage: 1 }, trainingManageUser, p, LINKED_PATH),
      (err) => err.status === 400,
      'phải ném lỗi 400 khi thiếu evaluation'
    );
    assert.throws(
      () => recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'DUNNO' }, trainingManageUser, p, LINKED_PATH),
      (err) => err.status === 400,
      'phải ném lỗi 400 khi evaluation không hợp lệ'
    );
  });

  await test('GĐ1 KHÔNG có linkedClassId (path cũ) -> hành vi CŨ giữ nguyên 100%: không cần payload.evaluation, luôn set CONFIRMED', async () => {
    const p = freshProgress();
    const result = recordActions.confirmOnboardingStage({ stage: 1 }, trainingManageUser, p, UNLINKED_PATH);
    assert.strictEqual(result.stage1Result, 'CONFIRMED', 'không gán linkedClassId -> vẫn chỉ 1 chiều Xác Nhận như cũ, không đòi evaluation');
  });

  await test('GĐ1 KHÔNG có linkedClassId -> dù client CÓ gửi kèm evaluation=FAILED thì vẫn bị BỎ QUA, luôn set CONFIRMED (không đổi hành vi cũ)', async () => {
    const p = freshProgress();
    const result = recordActions.confirmOnboardingStage({ stage: 1, evaluation: 'FAILED' }, trainingManageUser, p, UNLINKED_PATH);
    assert.strictEqual(result.stage1Result, 'CONFIRMED', 'path không gán lớp -> evaluation field không có ý nghĩa gì, giữ nguyên hành vi Xác Nhận cũ');
  });

  await test('GĐ2 KHÔNG bị ảnh hưởng bởi cơ chế evaluation mới, dù path CÓ linkedClassId', async () => {
    const p = freshProgress({ stage1Result: 'CONFIRMED' });
    const result = recordActions.confirmOnboardingStage({ stage: 2 }, trainingManageUser, p, LINKED_PATH);
    assert.strictEqual(result.stage2Result, 'CONFIRMED', 'GĐ2 vẫn luôn chỉ 1 chiều Xác Nhận, không có khái niệm Hoàn Thành/Không Hoàn Thành');
  });

  await test('GĐ1 = FAILED vẫn CHẶN GĐ2 (y hệt null) — điều kiện unlock GĐ2 không đổi', async () => {
    const p = freshProgress({ stage1Result: 'FAILED' });
    assert.throws(
      () => recordActions.confirmOnboardingStage({ stage: 2 }, trainingManageUser, p, LINKED_PATH),
      (err) => err.status === 409,
      'GĐ1 FAILED (chưa CONFIRMED) phải vẫn chặn GĐ2 như trường hợp null'
    );
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error('FATAL:', (e && e.stack) || e);
  process.exitCode = 1;
});
