// tests/test-hrprocess-edit.js
//
// "✏️ Sửa Quy Trình" (11/2026, theo yêu cầu người dùng — "hủy như này nó bị rác hồ sơ... có cho phép
// sửa để nó chạy tiếp đến lúc hoàn thành thì thôi"): trước đây 1 quy trình Onboarding/Offboarding gõ
// sai thông tin (VD sai Mã Nhân Viên) chỉ có "Hủy" (giữ bản ghi "Đã huỷ" MÃI MÃI, gây rối màn theo dõi
// tiến độ, mất hết checklist đã làm). editHrProcess() (lib/recordActions.js) thêm action "Sửa" cho quy
// trình ĐANG THỰC HIỆN — sửa đúng field ĐỊNH DANH hay gõ sai, KHÔNG đụng checklist. employeeCode
// (ONBOARDING) đổi được — route POST /hrProcesses/:id/edit (routes/records.js) tự đồng bộ lại hồ sơ
// employeeProfiles DRAFT đặt chỗ sau đó (syncDraftProfileOnOnboardingEdited()), kể cả BACKFILL hồ sơ
// DRAFT cho quy trình TỪ TRƯỚC TỚI GIỜ chưa từng có hồ sơ nào (dữ liệu cũ).
//
// Chạy: node server/tests/test-hrprocess-edit.js
'use strict';

const assert = require('assert');
const express = require('express');
const http = require('http');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(require('path').join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: require('path').dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err && err.stack ? err.stack : err}`); }
}

// ===================== Phần A: lib/recordActions.js::editHrProcess() (thuần) =====================
function partA() {
  console.log('== Phần A: recordActions.editHrProcess() (thuần) ==');
  const recordActions = require('../lib/recordActions');
  const HR1 = { username: 'hr1', name: 'Nhân Sự Một', perms: { hrOnboardingManage: true } };
  const EMP1 = { username: 'emp1', name: 'Nhân Viên Thường', perms: {} };

  function freshOnboarding(overrides) {
    return Object.assign({
      id: 1, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1',
      employeeCode: 'BL0001', fullName: 'Nguyễn Văn A', employeePosType: 'HO',
      employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán',
      email: '', phone: '0900000001', startDate: '2026-01-01', targetEndDate: '2026-03-01',
      history: []
    }, overrides);
  }
  function freshOffboarding(overrides) {
    return Object.assign({
      id: 2, processType: 'OFFBOARDING', status: 'IN_PROGRESS', creator: 'hr1',
      employeeUsername: 'kd1', fullName: 'Nguyễn Văn B', employeeDept: 'Phòng Kinh Doanh',
      lastWorkingDate: '2026-02-01', targetEndDate: '2026-02-01', reason: '', resignationReason: null, note: '',
      history: []
    }, overrides);
  }
  const APP_DATA = {
    depts: ['Phòng Kế Toán', 'Phòng Kinh Doanh'], stores: ['Siêu thị Quận 1'],
    jobTitles: ['Nhân viên Kế Toán', 'Trưởng Phòng Kế Toán'], storeJobTitles: [{ label: 'Nhân viên Siêu thị' }],
    employeeProfiles: [], hrProcesses: [],
    // orgChartVersions — (11/2026) editHrProcess() ONBOARDING giờ bắt buộc employeeDept/employeeJobTitle
    // khớp 1 node POSITION thật trong bản APPLIED (xem lib/recordActions.js) — seed đúng 2 cặp dept/
    // jobTitle các kịch bản dưới đây mong đợi THÀNH CÔNG ('Phòng Kế Toán'/'Nhân viên Kế Toán' và
    // 'Siêu thị Quận 1'/'Nhân viên Siêu thị'). 'Phòng Không Tồn Tại' CỐ Ý không có node nào — vẫn phải
    // bị chặn 400 (chỉ đổi thông báo lỗi mong đợi, không nới lỏng ý định của test).
    orgChartVersions: [{
      id: 'v1', status: 'APPLIED',
      nodes: [
        { nodeId: 1, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Phòng Kế Toán', departmentRef: 'Phòng Kế Toán', jobTitle: null, requiresDept: null, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: false },
        { nodeId: 2, parentNodeId: 1, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân viên Kế Toán', requiresDept: true, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: null, positionKey: 'pos-ketoan-nv' },
        { nodeId: 3, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Siêu thị Quận 1', departmentRef: 'Siêu thị Quận 1', jobTitle: null, requiresDept: null, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: false },
        { nodeId: 4, parentNodeId: 3, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân viên Siêu thị', requiresDept: true, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: null, positionKey: 'pos-st-nv' }
      ]
    }]
  };

  test('editHrProcess(): người không có hrOnboardingManage/không phải creator bị chặn 403', () => {
    const item = freshOnboarding();
    assert.throws(() => recordActions.editHrProcess(EMP1, item, { fullName: 'Khác' }, APP_DATA), /không có quyền sửa/i);
  });

  test('editHrProcess(): quy trình KHÔNG còn IN_PROGRESS (đã Hoàn tất) -> 409', () => {
    const item = freshOnboarding({ status: 'COMPLETED' });
    assert.throws(() => recordActions.editHrProcess(HR1, item, { fullName: 'Khác' }, APP_DATA), /409|không còn ở trạng thái/i);
  });

  test('editHrProcess(): không gửi field nào thay đổi -> 400 "Không có thay đổi"', () => {
    const item = freshOnboarding();
    assert.throws(() => recordActions.editHrProcess(HR1, item, { fullName: 'Nguyễn Văn A' }, APP_DATA), /không có thay đổi/i);
  });

  test('editHrProcess(): ONBOARDING sửa Họ Tên -> thành công, ghi 1 dòng history EDITED, KHÔNG đụng field khác', () => {
    const item = freshOnboarding();
    const result = recordActions.editHrProcess(HR1, item, { fullName: 'Nguyễn Văn A Đã Sửa' }, APP_DATA);
    assert.strictEqual(result.fullName, 'Nguyễn Văn A Đã Sửa');
    assert.strictEqual(result.employeeCode, 'BL0001', 'không đụng field khác');
    assert.strictEqual(result.history.length, 1);
    assert.strictEqual(result.history[0].action, 'EDITED');
    assert.ok(result.history[0].detail.includes('fullName'));
  });

  test('editHrProcess(): ONBOARDING sửa Phòng Ban không có trong danh mục -> 400', () => {
    const item = freshOnboarding();
    // Chức Danh "Nhân viên Kế Toán" tồn tại thật (ở "Phòng Kế Toán") nên diagnosePositionMismatch()
    // (lib/orgChart.js) trả thông báo gợi ý cụ thể hơn ("...nhưng KHÔNG phải ở...") thay vì thông báo
    // chung "Không tìm thấy Vị Trí..." — vẫn đúng 400, chỉ đổi đúng nội dung thông báo mong đợi.
    assert.throws(() => recordActions.editHrProcess(HR1, item, { employeePosType: 'HO', employeeDept: 'Phòng Không Tồn Tại', employeeJobTitle: 'Nhân viên Kế Toán' }, APP_DATA), /không tìm thấy vị trí|không phải ở/i);
  });

  test('editHrProcess(): ONBOARDING đổi sang Siêu Thị nhưng để trống Email -> 400 bắt buộc Email', () => {
    const item = freshOnboarding();
    assert.throws(() => recordActions.editHrProcess(HR1, item, { employeePosType: 'STORE', employeeDept: 'Siêu thị Quận 1', employeeJobTitle: 'Nhân viên Siêu thị', email: '' }, APP_DATA), /bắt buộc phải nhập email/i);
  });

  test('editHrProcess(): ONBOARDING sửa Mã Nhân Viên sang mã đang gắn hồ sơ ACTIVE người khác -> 409', () => {
    const item = freshOnboarding();
    const appData = Object.assign({}, APP_DATA, { employeeProfiles: [{ employeeCode: 'BL0002', status: 'ACTIVE', processId: 99 }] });
    assert.throws(() => recordActions.editHrProcess(HR1, item, { employeeCode: 'BL0002' }, appData), /đang gắn với 1 hồ sơ đang hoạt động khác/i);
  });

  test('editHrProcess(): ONBOARDING sửa Mã Nhân Viên sang mã đang dùng ở 1 quy trình Onboarding IN_PROGRESS khác -> 409', () => {
    const item = freshOnboarding();
    const appData = Object.assign({}, APP_DATA, { hrProcesses: [freshOnboarding({ id: 5, employeeCode: 'BL0005' })] });
    assert.throws(() => recordActions.editHrProcess(HR1, item, { employeeCode: 'BL0005' }, appData), /đang được dùng ở 1 quy trình Onboarding khác/i);
  });

  test('editHrProcess(): ONBOARDING sửa Mã Nhân Viên sang mã CHƯA ai dùng -> thành công, changedFields ghi "employeeCode"', () => {
    const item = freshOnboarding();
    const result = recordActions.editHrProcess(HR1, item, { employeeCode: 'BL9999' }, APP_DATA);
    assert.strictEqual(result.employeeCode, 'BL9999');
    assert.ok(result.history[0].detail.includes('employeeCode'));
  });

  test('editHrProcess(): ONBOARDING sửa Mã Nhân Viên sang mã đang gắn hồ sơ DRAFT/INACTIVE -> cho phép (không chặn oan)', () => {
    const item = freshOnboarding();
    const appData = Object.assign({}, APP_DATA, { employeeProfiles: [{ employeeCode: 'BL0003', status: 'DRAFT', processId: null }] });
    const result = recordActions.editHrProcess(HR1, item, { employeeCode: 'BL0003' }, appData);
    assert.strictEqual(result.employeeCode, 'BL0003');
  });

  test('editHrProcess(): OFFBOARDING sửa Ngày nghỉ dự kiến -> targetEndDate tự đồng bộ theo lastWorkingDate (đúng khuôn lúc tạo)', () => {
    const item = freshOffboarding();
    const result = recordActions.editHrProcess(HR1, item, { lastWorkingDate: '2026-03-15' }, APP_DATA);
    assert.strictEqual(result.lastWorkingDate, '2026-03-15');
    assert.strictEqual(result.targetEndDate, '2026-03-15');
  });

  test('editHrProcess(): OFFBOARDING sửa Lý do nghỉ việc/Ghi chú -> thành công', () => {
    const item = freshOffboarding();
    const result = recordActions.editHrProcess(HR1, item, { resignationReason: 'Chuyển việc khác', note: 'Đã bàn giao xong việc A' }, APP_DATA);
    assert.strictEqual(result.resignationReason, 'Chuyển việc khác');
    assert.strictEqual(result.note, 'Đã bàn giao xong việc A');
  });

  test('editHrProcess(): OFFBOARDING gửi kèm employeeUsername trong body -> bị LỜ ĐI hoàn toàn (không có field nào cho sửa Tài Khoản ở action này)', () => {
    const item = freshOffboarding();
    const result = recordActions.editHrProcess(HR1, item, { employeeUsername: 'ketoan1', note: 'ghi chú mới' }, APP_DATA);
    assert.strictEqual(result.employeeUsername, 'kd1', 'Tài Khoản KHÔNG được đổi dù body có gửi kèm');
    assert.strictEqual(result.note, 'ghi chú mới');
  });

  test('editHrProcess(): creator (không có hrOnboardingManage) vẫn sửa được quy trình CHÍNH MÌNH tạo', () => {
    const item = freshOnboarding({ creator: 'emp1' });
    const result = recordActions.editHrProcess(EMP1, item, { fullName: 'Sửa bởi creator' }, APP_DATA);
    assert.strictEqual(result.fullName, 'Sửa bởi creator');
  });
}

// ===================== Phần B: HTTP thật (Express + recordStore/appData in-memory) =====================
async function partB() {
  console.log('\n== Phần B: HTTP thật — POST /api/records/hrProcesses/:id/edit ==');

  const STORE = { hrProcesses: [
    { id: 1, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL1001', fullName: 'Ứng Viên A',
      employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', email: '', phone: '0911',
      startDate: '2026-01-01', targetEndDate: '2026-03-01', history: [] },
    { id: 2, processType: 'OFFBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeUsername: 'kd1', fullName: 'Nhân Viên B',
      employeeDept: 'Phòng Kinh Doanh', lastWorkingDate: '2026-02-01', targetEndDate: '2026-02-01', reason: '', note: '', history: [] },
    // #3: quy trình "mồ côi" KHÔNG hề có hồ sơ DRAFT nào trong PROFILES (mô phỏng dữ liệu CŨ trước khi
    // chặn điền tay Mã Nhân Viên ở Nhập Excel hàng loạt — xem lib/hrProcessCreateImport.js cùng đợt).
    { id: 3, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL1003', fullName: 'Mồ Côi C',
      employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', email: '', phone: '0913',
      startDate: '2026-01-01', targetEndDate: '2026-03-01', history: [] }
  ] };
  let PROFILES = [
    { employeeCode: 'BL1001', status: 'DRAFT', processId: 1, onboardingQueueStatus: 'PENDING' }
    // CỐ Ý không có profile nào cho BL1003 -> test backfill.
  ];
  const USERS = [
    { username: 'hr1', name: 'Nhân Sự Một', perms: { hrOnboardingManage: true, hrOffboardingManage: true }, active: true },
    { username: 'emp1', name: 'Nhân Viên Thường', perms: {}, active: true }
  ];
  stubModule('lib/recordStore', {
    MIGRATED_COLLECTIONS: new Set(['hrProcesses']),
    getAllForCollection: async (c) => (STORE[c] || []).slice(),
    getAllForCollectionCached: async (c) => (STORE[c] || []).slice(),
    withLockedRecordForCollection: async (collection, id, mutatorFn) => {
      const arr = STORE[collection];
      const idx = arr.findIndex(it => it.id === id);
      if (idx === -1) { const { HttpError } = require('../lib/httpErrors'); throw new HttpError(404, 'Không tìm thấy hồ sơ'); }
      const result = await mutatorFn(arr[idx]);
      arr[idx] = result;
      return result;
    }
  });
  stubModule('lib/auth', {
    requireAuth: (req, res, next) => {
      const username = req.headers['x-demo-user'];
      const fresh = USERS.find(u => u.username === username);
      if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
      req.user = { username: fresh.username, name: fresh.name };
      req.freshUser = fresh;
      req.allUsers = USERS;
      next();
    },
    blockIfMustChangePassword: (req, res, next) => next()
  });
  stubModule('lib/appData', {
    getAppDataValue: async (key) => (key === 'users' ? USERS : (key === 'employeeProfiles' ? PROFILES : (key === 'hrProcesses' ? STORE.hrProcesses : null))),
    getAllAppData: async () => ({
      users: USERS, depts: ['Phòng Kế Toán', 'Phòng Kinh Doanh'], stores: ['Siêu thị Quận 1'],
      jobTitles: ['Nhân viên Kế Toán'], storeJobTitles: [{ label: 'Nhân viên Siêu thị' }]
    }),
    withLockedAppDataValue: async (key, fn) => {
      if (key === 'employeeProfiles') { const res = await fn(PROFILES); PROFILES = Array.isArray(res) ? res : PROFILES; return PROFILES; }
      return fn([]);
    }
  });
  stubModule('lib/systemLogStore', { insertSystemLog: async () => {}, querySystemLogs: async () => ({ items: [], total: 0 }) });

  const recordRoutes = require('../routes/records');
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordRoutes);
  const server = http.createServer(app);
  const port = await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
  const base = `http://127.0.0.1:${port}`;
  async function call(username, method, urlPath, body) {
    const res = await fetch(`${base}${urlPath}`, {
      method, headers: Object.assign({ 'x-demo-user': username }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let json = null; try { json = await res.json(); } catch (e) {}
    return { status: res.status, json };
  }

  await test('POST /hrProcesses/:id/edit: người không có quyền bị chặn 403', async () => {
    const r = await call('emp1', 'POST', '/api/records/hrProcesses/1/edit', { fullName: 'X' });
    assert.strictEqual(r.status, 403, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/edit: id không tồn tại -> 404', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/999/edit', { fullName: 'X' });
    assert.strictEqual(r.status, 404, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/edit: sửa Mã Nhân Viên ONBOARDING -> đổi thành công, hồ sơ DRAFT cũ được gỡ liên kết, hồ sơ mã mới được tạo/link PENDING (draftProfileSynced=true)', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/1/edit', { employeeCode: 'BL1001-FIXED' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.item.employeeCode, 'BL1001-FIXED');
    assert.strictEqual(r.json.draftProfileSynced, true);
    const oldProfile = PROFILES.find(p => p.employeeCode === 'BL1001');
    assert.ok(oldProfile, 'hồ sơ cũ KHÔNG bị xoá (khác hẳn Huỷ quy trình)');
    assert.strictEqual(oldProfile.processId, null, 'hồ sơ cũ phải được gỡ processId');
    assert.strictEqual(oldProfile.onboardingQueueStatus, null, 'hồ sơ cũ phải được gỡ khỏi hàng đợi');
    const newProfile = PROFILES.find(p => p.employeeCode === 'BL1001-FIXED');
    assert.ok(newProfile, 'phải tự tạo hồ sơ DRAFT mới ở mã đã sửa');
    assert.strictEqual(newProfile.processId, 1);
    assert.strictEqual(newProfile.onboardingQueueStatus, 'PENDING', 'phải vào lại hàng đợi Onboarding để HR Xác Nhận được');
  });

  await test('POST /hrProcesses/:id/edit: quy trình "mồ côi" (chưa từng có hồ sơ DRAFT) -> sửa field bất kỳ cũng tự BACKFILL hồ sơ DRAFT mới vào hàng đợi PENDING', async () => {
    assert.ok(!PROFILES.find(p => p.employeeCode === 'BL1003'), 'trước khi sửa: chưa có hồ sơ nào cho BL1003');
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/3/edit', { phone: '0999888777' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true);
    const profile = PROFILES.find(p => p.employeeCode === 'BL1003');
    assert.ok(profile, 'phải tự tạo bù hồ sơ DRAFT — HR cuối cùng cũng Xác Nhận được');
    assert.strictEqual(profile.processId, 3);
    assert.strictEqual(profile.onboardingQueueStatus, 'PENDING');
  });

  await test('POST /hrProcesses/:id/edit: sửa OFFBOARDING (Ngày nghỉ dự kiến) -> thành công, KHÔNG đụng gì tới employeeProfiles (draftProfileSynced=false)', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/2/edit', { lastWorkingDate: '2026-04-01' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.item.lastWorkingDate, '2026-04-01');
    assert.strictEqual(r.json.item.targetEndDate, '2026-04-01');
    assert.strictEqual(r.json.draftProfileSynced, false);
  });

  await test('POST /hrProcesses/:id/edit: quy trình đã CANCELLED -> 409, không sửa được nữa', async () => {
    STORE.hrProcesses.push({ id: 4, processType: 'ONBOARDING', status: 'CANCELLED', creator: 'hr1', employeeCode: 'BL1004', fullName: 'Đã Huỷ', history: [] });
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/4/edit', { fullName: 'Sửa Lại' });
    assert.strictEqual(r.status, 409, JSON.stringify(r.json));
  });

  // ===== "🔄 Đồng Bộ Hồ Sơ Nháp" (POST /hrProcesses/:id/sync-draft-profile) — theo yêu cầu người dùng:
  // "4 mã đang xử lý... cho nó thành 4 hồ sơ ở onboarding" (quy trình "mồ côi" KHÔNG hiện trong hàng đợi
  // "🕐 Hồ Sơ Onboarding" dù vẫn đang thực hiện bình thường) — nút RIÊNG, không cần bịa 1 field thay đổi
  // giả để kích hoạt editHrProcess() như test ở trên (BL1003).
  STORE.hrProcesses.push(
    { id: 5, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL1005', fullName: 'Mồ Côi D', history: [] },
    { id: 6, processType: 'ONBOARDING', status: 'CANCELLED', creator: 'hr1', employeeCode: 'BL1006', fullName: 'Đã Huỷ Khác', history: [] },
    { id: 7, processType: 'OFFBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeUsername: 'kd2', fullName: 'Nhân Viên E', employeeDept: 'Phòng Kinh Doanh', lastWorkingDate: '2026-05-01', targetEndDate: '2026-05-01', reason: '', note: '', history: [] }
  );

  await test('POST /hrProcesses/:id/sync-draft-profile: người không có quyền bị chặn 403', async () => {
    const r = await call('emp1', 'POST', '/api/records/hrProcesses/5/sync-draft-profile', {});
    assert.strictEqual(r.status, 403, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: id không tồn tại -> 404', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/999/sync-draft-profile', {});
    assert.strictEqual(r.status, 404, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: OFFBOARDING -> 400 (chỉ áp dụng Onboarding)', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/7/sync-draft-profile', {});
    assert.strictEqual(r.status, 400, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: quy trình đã CANCELLED -> 409', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/6/sync-draft-profile', {});
    assert.strictEqual(r.status, 409, JSON.stringify(r.json));
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: quy trình "mồ côi" -> tự BACKFILL hồ sơ DRAFT mới vào hàng đợi PENDING, KHÔNG cần sửa field nào, KHÔNG đụng hrProcesses (không trả "item")', async () => {
    assert.ok(!PROFILES.find(p => p.employeeCode === 'BL1005'), 'trước khi đồng bộ: chưa có hồ sơ nào cho BL1005');
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/5/sync-draft-profile', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true);
    assert.strictEqual(r.json.item, undefined, 'route này KHÔNG mutate/trả lại hrProcesses');
    const profile = PROFILES.find(p => p.employeeCode === 'BL1005');
    assert.ok(profile, 'phải tự tạo bù hồ sơ DRAFT — HR cuối cùng cũng thấy quy trình này trong hàng đợi');
    assert.strictEqual(profile.processId, 5);
    assert.strictEqual(profile.onboardingQueueStatus, 'PENDING');
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: gọi LẠI LẦN NỮA sau khi đã đồng bộ -> vẫn 200/true (mirror ĐÚNG syncDraftProfileOnOnboardingEdited() — hồ sơ còn DRAFT thì luôn báo true, idempotent, KHÔNG tạo thêm hồ sơ trùng)', async () => {
    const before = PROFILES.length;
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/5/sync-draft-profile', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true);
    assert.strictEqual(PROFILES.length, before, 'không được tạo thêm hồ sơ trùng');
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: hồ sơ đã CONFIRMED (không còn DRAFT) -> draftProfileSynced=false (không còn gì để đồng bộ, không hồi tố hồ sơ đã xác nhận)', async () => {
    STORE.hrProcesses.push({ id: 8, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL1008', fullName: 'Đã Xác Nhận', history: [] });
    PROFILES.push({ employeeCode: 'BL1008', status: 'ACTIVE', processId: 8, onboardingQueueStatus: 'CONFIRMED' });
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/8/sync-draft-profile', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, false);
  });

  // ===== LỚP CHẮN MỚI (12/2026, báo cáo thật người dùng — "Hoàng Văn Hiếu (BL3904)"/"Chu Thị Phương
  // (BL3904)" trùng Mã Nhân Viên, bấm "🔄 Đồng Bộ Hồ Sơ Nháp" NHIỀU LẦN ở quy trình Phương vẫn không sửa
  // được Phòng Ban/Chức Danh hiển thị sai — "Ko đổi được"): mô phỏng ĐÚNG trạng thái này — 2 quy trình
  // ONBOARDING KHÁC NGƯỜI cùng employeeCode BL9000, hồ sơ Nháp DUY NHẤT của mã này ĐÃ có Chức Vụ/Phòng
  // Ban CHÍNH THỨC (positionKey/dept, mô phỏng autoAssignOnboardingPosition() lúc tạo quy trình #9) và
  // đang trỏ processId=9 (Hiếu). Bấm "🔄 Đồng Bộ Hồ Sơ Nháp" ở quy trình #10 (Phương, KHÁC employeeCode
  // thật nhưng do lỗi dữ liệu lại cùng mã) phải bị CHẶN (409) — KHÔNG được âm thầm đổi processId sang 10
  // rồi báo "thành công" trong khi profile.dept vẫn hiện sai cho Phương.
  STORE.hrProcesses.push(
    { id: 9, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL9000', fullName: 'Hoàng Văn Hiếu', employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên bán hàng', history: [] },
    { id: 10, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL9000', fullName: 'Chu Thị Phương', employeeDept: 'Siêu thị Phố Nối 2', employeeJobTitle: 'Nhân viên bán hàng', history: [] }
  );
  PROFILES.push({ employeeCode: 'BL9000', status: 'DRAFT', processId: 9, onboardingQueueStatus: 'PENDING', positionKey: 'pos-minh-khai-nvbh', dept: 'Siêu thị Minh Khai', jobTitle: 'Nhân viên bán hàng' });

  await test('POST /hrProcesses/:id/sync-draft-profile: hồ sơ Nháp ĐÃ CÓ Chức Vụ chính thức đang trỏ quy trình KHÁC (trùng mã) -> 409, KHÔNG đổi processId/dept, nêu rõ lý do', async () => {
    const before = JSON.parse(JSON.stringify(PROFILES.find(p => p.employeeCode === 'BL9000')));
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/10/sync-draft-profile', {});
    assert.strictEqual(r.status, 409, JSON.stringify(r.json));
    assert.match(r.json.error, /KHÔNG KHỚP/, 'thông báo phải nêu rõ Chức Vụ đã gán không khớp quy trình này');
    assert.match(r.json.error, /Sửa Quy Trình/, 'thông báo phải hướng dẫn đổi Mã Nhân Viên qua "✏️ Sửa Quy Trình"');
    const after = PROFILES.find(p => p.employeeCode === 'BL9000');
    assert.deepStrictEqual(after, before, 'hồ sơ Nháp KHÔNG được đổi gì (processId/dept giữ nguyên của Hiếu)');
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: quy trình ĐANG giữ đúng hồ sơ (Hiếu, id=9) vẫn đồng bộ lại bình thường (không tự chặn chính nó)', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/9/sync-draft-profile', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true);
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: sau khi đổi Mã Nhân Viên của Phương sang mã RIÊNG (qua "✏️ Sửa Quy Trình") -> tự tạo hồ sơ Nháp MỚI, SẠCH (không dính dept của Hiếu), đồng bộ đúng', async () => {
    const r1 = await call('hr1', 'POST', '/api/records/hrProcesses/10/edit', { employeeCode: 'BL9001' });
    assert.strictEqual(r1.status, 200, JSON.stringify(r1.json));
    assert.strictEqual(r1.json.draftProfileSynced, true);
    const phuongProfile = PROFILES.find(p => p.employeeCode === 'BL9001');
    assert.ok(phuongProfile, 'phải tự tạo hồ sơ Nháp mới riêng cho Phương ở mã đã đổi');
    assert.strictEqual(phuongProfile.processId, 10);
    assert.ok(!phuongProfile.dept, 'hồ sơ MỚI phải SẠCH — không dính Phòng Ban của Hiếu');
    const hieuProfile = PROFILES.find(p => p.employeeCode === 'BL9000');
    assert.strictEqual(hieuProfile.processId, 9, 'hồ sơ cũ (BL9000) vẫn thuộc đúng Hiếu, không bị đụng');
    assert.strictEqual(hieuProfile.dept, 'Siêu thị Minh Khai', 'Phòng Ban của Hiếu không bị mất');
  });

  // ===== LỚP CHẮN MỚI, LẦN 2 (12/2026, báo cáo thật người dùng NGAY SAU đợt vá đầu — tự đổi qua đổi lại
  // Mã Nhân Viên giữa Hiếu/Phương nhiều lần, "đổi về 3904 thì lại hiện Minh Khai"): hồ sơ Nháp có thể bị
  // "mồ côi" (processId=null) rồi SAU ĐÓ được dùng lại — cần phân biệt ĐÚNG giữa (a) CHÍNH CHỦ quay lại
  // đúng mã gốc của mình (Phòng Ban/Chức Danh đã cam kết KHỚP với quy trình đang đồng bộ -> phải cho
  // qua, KHÔNG chặn oan) và (b) người KHÁC tái sử dụng mã đó (KHÔNG khớp -> vẫn phải chặn, dù hồ sơ đã
  // "mồ côi" chứ không còn ai SỐNG tranh chấp trực tiếp nữa).
  await test('POST /hrProcesses/:id/edit: Hiếu rời BL9000 sang mã mới BL9002 -> hồ sơ BL9000 cũ "mồ côi" (processId=null), vẫn giữ nguyên dept Minh Khai', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/9/edit', { employeeCode: 'BL9002' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true);
    const orphaned = PROFILES.find(p => p.employeeCode === 'BL9000');
    assert.strictEqual(orphaned.processId, null, 'hồ sơ BL9000 phải mồ côi sau khi Hiếu rời đi');
    assert.strictEqual(orphaned.dept, 'Siêu thị Minh Khai', 'Phòng Ban cũ của Hiếu vẫn giữ nguyên, không bị xoá');
  });

  await test('POST /hrProcesses/:id/edit: Hiếu quay LẠI đúng mã gốc BL9000 -> Phòng Ban/Chức Danh đã cam kết KHỚP với chính quy trình này -> PHẢI relink bình thường, KHÔNG chặn oan (chính chủ quay lại dữ liệu của mình)', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/9/edit', { employeeCode: 'BL9000' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true, 'phải relink thành công — đây LÀ dữ liệu của chính Hiếu, không phải của người khác');
    const profile = PROFILES.find(p => p.employeeCode === 'BL9000');
    assert.strictEqual(profile.processId, 9);
    assert.strictEqual(profile.dept, 'Siêu thị Minh Khai');
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: Phương (BL9001) thử đồng bộ sang đúng mã BL9000 (giờ đang SỐNG của Hiếu, Phòng Ban KHÔNG khớp Phương) -> vẫn CHẶN 409 như cũ', async () => {
    STORE.hrProcesses.push({ id: 11, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL9000', fullName: 'Chu Thị Phương (thử lại)', employeeDept: 'Siêu thị Phố Nối 2', employeeJobTitle: 'Nhân viên bán hàng', history: [] });
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/11/sync-draft-profile', {});
    assert.strictEqual(r.status, 409, JSON.stringify(r.json));
    assert.match(r.json.error, /KHÔNG KHỚP/);
    const profile = PROFILES.find(p => p.employeeCode === 'BL9000');
    assert.strictEqual(profile.processId, 9, 'hồ sơ BL9000 vẫn phải thuộc đúng Hiếu, không bị cướp sang Phương');
  });

  // ===== LỖI ĐÃ VÁ (12/2026, báo cáo thật TRỰC TIẾP người dùng kèm ảnh chụp — "mã này cũng chưa thực sự
  // có ai dùng mà": BL3900 hiện ✅ TRỐNG trong panel "♻️ Mã Đã Giải Phóng" (xác nhận đúng), nhưng "🔄 Đồng
  // Bộ Hồ Sơ Nháp" vẫn báo "đang gắn Chức Vụ CHÍNH THỨC KHÔNG KHỚP"): hồ sơ Nháp duy nhất của mã BL3900 là
  // "mẩu ghi chú báo cáo" (Huỷ qua "✖ Hủy" ở tab Hồ Sơ Onboarding — Mai Thị Trúc Quỳnh, status=DRAFT,
  // onboardingQueueStatus=CANCELLED, KHÔNG liên kết tài khoản) còn sót dept/jobTitle CŨ — belongsToOther()
  // TRƯỚC ĐÂY chưa biết phân biệt loại hồ sơ này, chặn nhầm 1 quy trình HOÀN TOÀN KHÁC muốn dùng mã đã
  // trống thật =====
  STORE.hrProcesses.push({ id: 12, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL3900', fullName: 'Nguyễn Thế Duy', employeeDept: 'Siêu thị số 275 Nguyễn Trãi', employeeJobTitle: 'Nhân viên bán hàng', history: [] });
  PROFILES.push({
    employeeCode: 'BL3900', status: 'DRAFT', processId: 999, username: null, onboardingQueueStatus: 'CANCELLED',
    onboardingQueueCancelReason: 'Không tuyển ứng viên (Hủy ở tab Hồ Sơ Onboarding) — Ứng viên từ chối đi làm',
    positionKey: 'pos-thanh-xuan-nvbh', dept: 'Siêu thị C12 Thanh Xuân', jobTitle: 'Nhân viên bán hàng'
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: mã còn "mẩu ghi chú báo cáo" (Huỷ qua Hồ Sơ Onboarding, KHÔNG phải nhân viên thật) -> PHẢI relink thành công (200), KHÔNG chặn oan', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/12/sync-draft-profile', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.draftProfileSynced, true, 'phải relink thành công — mẩu ghi chú báo cáo không phải dữ liệu thật của người khác');
  });

  await test('POST /hrProcesses/:id/sync-draft-profile: hồ sơ MỚI ở BL3900 phải SẠCH — KHÔNG thừa kế dept/jobTitle CŨ của Mai Thị Trúc Quỳnh, gắn đúng processId quy trình mới', async () => {
    const profile = PROFILES.find(p => p.employeeCode === 'BL3900');
    assert.strictEqual(profile.processId, 12, 'phải gắn đúng quy trình #12 (Nguyễn Thế Duy)');
    assert.strictEqual(profile.dept, null, 'KHÔNG được còn dept CŨ "Siêu thị C12 Thanh Xuân" của Mai Thị Trúc Quỳnh');
    assert.strictEqual(profile.positionKey, null, 'KHÔNG được còn positionKey CŨ');
    assert.strictEqual(profile.onboardingQueueStatus, 'PENDING');
  });

  // ===== PHÒNG VỆ THÊM (theo khuyến nghị agent review độc lập, 12/2026): kịch bản GIẢ ĐỊNH (không tái
  // hiện được qua route thật hiện có, nhưng cần "bẫy" canh gác cho tương lai) — 1 hồ sơ "mẩu ghi chú báo
  // cáo" mà processId của nó LỠ vẫn trỏ tới 1 quy trình KHÁC đang CÒN SỐNG (IN_PROGRESS, không phải đã
  // Huỷ) — KHÔNG được splice xoá hồ sơ đó (sẽ làm quy trình kia mất liên kết hồ sơ của chính nó) =====
  STORE.hrProcesses.push(
    { id: 20, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL8000', fullName: 'Người Đang Thực Hiện Khác', employeeDept: 'Siêu thị X', employeeJobTitle: 'Nhân viên bán hàng', history: [] },
    { id: 21, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL7000', fullName: 'Ứng Viên Muốn Dùng Mã BL7000', employeeDept: 'Siêu thị Y', employeeJobTitle: 'Thủ kho', history: [] }
  );
  PROFILES.push({
    employeeCode: 'BL7000', status: 'DRAFT', processId: 20, username: null, onboardingQueueStatus: 'CANCELLED',
    dept: 'Siêu thị Z', jobTitle: 'Nhân viên khác'
  });

  await test('PHÒNG VỆ: mẩu ghi chú báo cáo nhưng processId CŨ vẫn trỏ tới 1 quy trình KHÁC đang IN_PROGRESS -> KHÔNG splice xoá, CHẶN 409 thay vì xoá nhầm hồ sơ của quy trình #20', async () => {
    const r = await call('hr1', 'POST', '/api/records/hrProcesses/21/sync-draft-profile', {});
    assert.strictEqual(r.status, 409, JSON.stringify(r.json));
    const profile = PROFILES.find(p => p.employeeCode === 'BL7000');
    assert.ok(profile, 'hồ sơ BL7000 KHÔNG được xoá mất');
    assert.strictEqual(profile.processId, 20, 'vẫn phải thuộc đúng quy trình #20 (Người Đang Thực Hiện Khác), không bị cướp sang #21');
  });

  server.close();
}

(async () => {
  partA();
  await partB();
  console.log('');
  console.log(`${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})();
