// server/tests/test-hr-process-onboarding-create-import.js
//
// Regression test cho tính năng "Nhập Excel TẠO MỚI hàng loạt Onboarding — Theo Quy Trình" (10/2026,
// theo yêu cầu người dùng: "cho tôi nhập hàng loạt, có option theo quy trình hoặc bỏ qua quy trình").
// Xem lib/hrProcessCreateImport.js (mẫu/xem trước), routes/hrProcessImport.js (2 route create-template/
// parse-create-import), lib/hrProcessOnboardingCreate.js (hàm TÁCH DÙNG CHUNG với route tạo tay đơn lẻ),
// route apply-create-import mới ở routes/records.js. Cùng khuôn tests/test-labor-contract-create-import.js
// (Phần A/B).
'use strict';

const assert = require('assert');
const path = require('path');
const express = require('express');
const http = require('http');

// require('../lib/createValidation') NGAY Ở ĐÂY, TRƯỚC bất kỳ require nào khác trong file (11/2026,
// PHÁT HIỆN THẬT lúc vá org-chart hard-block cho Onboarding) — lib/createValidation.js <-> lib/orgChart.js
// <-> lib/recordViewScope.js <-> lib/recordActions.js tạo 1 vòng phụ thuộc: nếu lib/orgChart.js được
// require TRỰC TIẾP trước (VD lib/hrProcessCreateImport.js ở Phần A dưới gọi `require('./orgChart')` ở
// đầu file), rồi SAU ĐÓ mới có thứ gì require tới lib/createValidation.js (VD routes/records.js ở Phần
// B), thì createValidation.js sẽ require lại orgChart.js lúc nó CHƯA chạy xong (đang kẹt ở nhánh
// orgChart->recordViewScope->recordActions->createValidation lồng nhau) — module.exports của orgChart.js
// gán LẠI 1 object MỚI ở cuối file (không mutate object cũ), nên tham khảo `orgChart` bên trong
// createValidation.js bị "đông cứng" vĩnh viễn ở bản RỖNG ban đầu -> mọi lệnh gọi
// orgChart.getAppliedVersion() bên trong createValidation.js ném "orgChart.getAppliedVersion is not a
// function" (đã tự tái hiện bằng `node -e` độc lập, không phải lỗi riêng của mock test này). Production
// (server.js) AN TOÀN vì routes/data.js (dòng 32) là route ĐẦU TIÊN chạm tới cụm này, và nó require
// createValidation.js TRƯỚC — khiến orgChart.js luôn được nạp xong TRỌN VẸN theo đúng nhánh lồng nhau an
// toàn trước khi bất kỳ module nào khác (VD lib/hrProcessCreateImport.js) require thẳng nó. Dòng require
// này CHỈ ép ĐÚNG lại thứ tự an toàn đó cho file test (vốn chạy Phần A trước Phần B, ngược thứ tự an
// toàn) — không che giấu lỗi thật, không đổi hành vi được test.
require('../lib/createValidation');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.message}`); }
}

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

// ORG_CHART_FIXTURE — (11/2026, Onboarding Phòng Ban/Chức Danh ĐỔI SANG lấy từ Cơ Cấu Tổ Chức, xem
// lib/createValidation.js/lib/hrProcessCreateImport.js) — 1 bản APPLIED tối giản khớp đúng các cặp
// {dept, jobTitle} dùng ở các dòng "hợp lệ" của test này (mirror field addNode() thật, lib/orgChart.js).
// Cặp "Chức Danh Không Tồn Tại"/"Chức Danh Không Tồn Tại" CỐ Ý không có trong fixture này (vẫn phải bị
// chặn, đúng tinh thần hard-block).
const ORG_CHART_FIXTURE = [{
  id: 'test-applied-v1', status: 'APPLIED',
  nodes: [
    { nodeId: 1, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Phòng Kế Toán', departmentRef: 'Phòng Kế Toán', jobTitle: null, requiresDept: null, posType: null, positionKey: null },
    { nodeId: 2, parentNodeId: 1, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân viên Kế Toán', requiresDept: true, posType: null, positionKey: 'test-pos-2' },
    { nodeId: 3, parentNodeId: 1, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'NV', requiresDept: true, posType: null, positionKey: 'test-pos-3' },
    { nodeId: 4, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Siêu thị Quận 1', departmentRef: 'Siêu thị Quận 1', jobTitle: null, requiresDept: null, posType: null, positionKey: null },
    { nodeId: 5, parentNodeId: 4, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân viên Siêu thị', requiresDept: true, posType: null, positionKey: 'test-pos-5' }
  ]
}];

// ===================== Phần A: lib/hrProcessCreateImport.js (thuần) =====================
async function partA() {
  console.log('\n== Phần A: lib/hrProcessCreateImport.js (thuần) ==');
  const createImport = require('../lib/hrProcessCreateImport');

  await test('buildCreateTemplateWorkbook() sinh đúng sheet + cột, có cột Mã Nhân Viên (để trống) + Họ Tên (*)', () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    assert.ok(sheet, 'phải có sheet Onboarding (Theo Quy Trình)');
    const headers = sheet.getRow(1).values.filter(Boolean);
    assert.ok(headers.some(h => /Mã Nhân Viên/.test(h)));
    assert.ok(headers.some(h => /Họ Và Tên/.test(h)));
    assert.ok(headers.some(h => /Vị Trí/.test(h)));
    assert.ok(headers.some(h => /Ngày Vào Làm Việc/.test(h)));
  });

  await test('parseCreateImportBuffer(): dòng hợp lệ, employeeCode để trống -> valid, fields đúng', async () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    sheet.spliceRows(2, 1); // bỏ dòng ví dụ in nghiêng
    sheet.addRow({
      fullName: 'Trần Thị B', employeePosType: 'Khối VP/HO', employeeDept: 'Phòng Kế Toán',
      employeeJobTitle: 'Nhân viên Kế Toán', email: '', phone: '0909999999', startDate: '2026-11-15'
    });
    const buffer = await wb.xlsx.writeBuffer();
    const items = await createImport.parseCreateImportBuffer(buffer, { employeeProfiles: [], users: [], orgChartVersions: ORG_CHART_FIXTURE });
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].valid, true, JSON.stringify(items[0].errors));
    assert.strictEqual(items[0].fields.fullName, 'Trần Thị B');
    assert.strictEqual(items[0].fields.employeePosType, 'HO');
    assert.strictEqual(items[0].fields.startDate, '2026-11-15');
    assert.strictEqual(items[0].employeeCode, '');
  });

  await test('parseCreateImportBuffer(): nhân viên Siêu Thị thiếu Email -> báo lỗi dòng đó', async () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    sheet.spliceRows(2, 1);
    sheet.addRow({
      fullName: 'Lê Văn C', employeePosType: 'Siêu Thị', employeeDept: 'Siêu thị Quận 1',
      employeeJobTitle: 'Nhân viên Siêu thị', email: '', phone: '0901111111', startDate: '2026-11-15'
    });
    const buffer = await wb.xlsx.writeBuffer();
    const items = await createImport.parseCreateImportBuffer(buffer, { employeeProfiles: [], users: [], orgChartVersions: ORG_CHART_FIXTURE });
    assert.strictEqual(items[0].valid, false);
    assert.ok(items[0].errors.some(e => /Email/.test(e)), JSON.stringify(items[0].errors));
  });

  await test('parseCreateImportBuffer(): thiếu Ngày Vào Làm Việc -> báo lỗi dòng đó', async () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    sheet.spliceRows(2, 1);
    sheet.addRow({
      fullName: 'Phạm Thị D', employeePosType: 'Khối VP/HO', employeeDept: 'Phòng Kế Toán',
      employeeJobTitle: 'Nhân viên Kế Toán', phone: '0902222222', startDate: ''
    });
    const buffer = await wb.xlsx.writeBuffer();
    const items = await createImport.parseCreateImportBuffer(buffer, { employeeProfiles: [], users: [], orgChartVersions: ORG_CHART_FIXTURE });
    assert.strictEqual(items[0].valid, false);
    assert.ok(items[0].errors.some(e => /Ngày Vào Làm Việc/.test(e)), JSON.stringify(items[0].errors));
  });

  // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "mã sinh tự động mà không được điền mã"): TRƯỚC ĐÂY
  // điền tay Mã Nhân Viên khớp 1 hồ sơ ĐÃ NGHỈ VIỆC (INACTIVE) được coi là Tái Tuyển hợp lệ qua đường
  // Nhập Excel hàng loạt này — nay chặn CỨNG, bất kể mã có khớp hồ sơ nào hay không (Tái Tuyển phải qua
  // "+ Tạo Onboarding" tạo tay, có ô "Kiểm Tra Nhân Sự Cũ" riêng).
  await test('parseCreateImportBuffer(): điền tay Mã Nhân Viên (dù khớp hồ sơ ĐÃ NGHỈ VIỆC) -> báo lỗi, phải để trống; dòng KHÔNG mã vẫn hợp lệ và không bị đánh dấu trùng nhau', async () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    sheet.spliceRows(2, 1);
    sheet.addRow({ employeeCode: 'NV8001', fullName: 'A', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'NV', phone: '01', startDate: '2026-01-01' });
    sheet.addRow({ employeeCode: 'NV8001', fullName: 'B', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'NV', phone: '02', startDate: '2026-01-01' });
    sheet.addRow({ fullName: 'C (mới, không mã)', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'NV', phone: '03', startDate: '2026-01-01' });
    sheet.addRow({ fullName: 'D (mới, không mã)', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'NV', phone: '04', startDate: '2026-01-01' });
    const buffer = await wb.xlsx.writeBuffer();
    const profiles = [{ employeeCode: 'NV8001', status: 'INACTIVE', processId: null }];
    const items = await createImport.parseCreateImportBuffer(buffer, { employeeProfiles: profiles, users: [], orgChartVersions: ORG_CHART_FIXTURE });
    const withCode = items.filter(it => it.employeeCode === 'NV8001');
    assert.strictEqual(withCode.length, 2);
    assert.ok(withCode.every(it => it.valid === false), 'cả 2 dòng điền mã đều phải bị báo lỗi, dù mã khớp hồ sơ INACTIVE');
    assert.ok(withCode.every(it => it.errors.some(e => /phải để TRỐNG/.test(e))), JSON.stringify(withCode.map(it => it.errors)));
    const withoutCode = items.filter(it => !it.employeeCode);
    assert.strictEqual(withoutCode.length, 2);
    assert.ok(withoutCode.every(it => it.valid === true), 'dòng KHÔNG mã vẫn hợp lệ bình thường');
    assert.ok(withoutCode.every(it => it.duplicateInFile === false), 'dòng KHÔNG mã không được coi là trùng nhau');
  });

  await test('parseCreateImportBuffer(): điền tay Mã Nhân Viên trỏ hồ sơ ACTIVE người khác -> cũng báo lỗi "phải để trống" (không còn báo lỗi riêng "đang hoạt động")', async () => {
    const wb = createImport.buildCreateTemplateWorkbook();
    const sheet = wb.getWorksheet('Onboarding (Theo Quy Trình)');
    sheet.spliceRows(2, 1);
    sheet.addRow({ employeeCode: 'NV8002', fullName: 'E', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'NV', phone: '05', startDate: '2026-01-01' });
    const buffer = await wb.xlsx.writeBuffer();
    const profiles = [{ employeeCode: 'NV8002', status: 'ACTIVE', processId: 99 }];
    const items = await createImport.parseCreateImportBuffer(buffer, { employeeProfiles: profiles, users: [], orgChartVersions: ORG_CHART_FIXTURE });
    assert.strictEqual(items[0].valid, false);
    assert.ok(items[0].errors.some(e => /phải để TRỐNG/.test(e)), JSON.stringify(items[0].errors));
  });
}

// ===================== Phần B: HTTP thật (Express + recordStore/appData in-memory) =====================
async function partB() {
  console.log('\n== Phần B: HTTP thật (Express + recordStore in-memory) — POST /api/records/hrProcesses/apply-create-import ==');

  const STORE = { hrProcesses: [] };
  let PROFILES = [];
  stubModule('lib/recordStore', {
    MIGRATED_COLLECTIONS: new Set(['hrProcesses']),
    getAllForCollection: async (c) => (STORE[c] || []).slice(),
    getAllForCollectionCached: async (c) => (STORE[c] || []).slice(),
    getTrashItems: async () => [],
    withAppLock: async (key, fn) => fn(),
    createForCollection: async (c, builderFn) => { const draft = await builderFn(STORE[c]); const item = Object.assign({ id: STORE[c].length + 1 }, draft); STORE[c].push(item); return item; },
    createForCollectionSerialized: async (c, lockKey, builderFn) => { const draft = await builderFn(STORE[c].slice()); const item = Object.assign({ id: STORE[c].length + 1 }, draft); STORE[c].push(item); return item; }
  });
  const USERS = [
    { username: 'hr1', name: 'Nhân Sự Một', dept: 'Nhân Sự', perms: { hrOnboardingManage: true }, active: true },
    { username: 'emp1', name: 'Nhân Viên Thường', dept: 'Kinh Doanh', perms: {}, active: true },
    { username: 'mgr1', name: 'Quản Lý Một', dept: 'Kế Toán', perms: {}, active: true }
  ];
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
    getAppDataValue: async (key) => (key === 'users' ? USERS : (key === 'employeeProfiles' ? PROFILES : null)),
    getAllAppData: async () => ({
      users: USERS, employeeProfiles: PROFILES, hrProcesses: STORE.hrProcesses,
      depts: ['Phòng Kế Toán'], stores: ['Siêu thị Quận 1'], jobTitles: ['Nhân viên Kế Toán'],
      storeJobTitles: [{ label: 'Nhân viên Siêu thị' }], employmentTypes: [], workSchedules: [],
      orgChartVersions: ORG_CHART_FIXTURE,
      hrTaskTemplates: [
        { id: 1, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Gửi thư mời nhận việc', department: 'HR', dueDaysOffset: -3, isRequired: true, isActive: true, displayOrder: 1 },
        { id: 7, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Đón tiếp, ký HĐ chính thức', department: 'HR', dueDaysOffset: 0, isRequired: true, isActive: true, displayOrder: 2 }
      ],
      formTemplates: {}, nationalIdIssuePlaces: [], legalEntities: [], specialLaborStatuses: [], currentWorkStatusDetails: []
    }),
    withLockedAppDataValue: async (key, fn) => {
      if (key === 'users') return fn(USERS);
      if (key === 'employeeProfiles') { const res = await fn(PROFILES); PROFILES = res; return res; }
      return fn([]);
    }
  });

  const recordRoutes = require('../routes/records');
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordRoutes);
  app.use('/api/create', require('../routes/create'));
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

  try {
    // v33.75: liên kết ứng viên chỉ do máy chủ ghi, không nhận từ trình duyệt hay file.
    await test('Không giả được liên kết ứng viên qua nhập Excel hoặc tạo tay; tạo từ ứng viên thì máy chủ tự tra và chỉ nối một lần', async () => {
      const f = (name) => ({ fullName: name, employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '0988888880', startDate: '2026-11-20', candidate: { source: 'FORM', id: 555 } }), n0 = STORE.hrProcesses.length;
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', { items: [{ fullName: 'Giả Một', action: 'add', fields: f('Giả Một') }] }); assert.strictEqual(r.status, 200); assert.strictEqual(STORE.hrProcesses.length, n0 + 1, JSON.stringify(r.json));
      for (const [k, pt] of ['ONBOARDING', ' ONBOARDING '].entries()) { const c = await call('hr1', 'POST', '/api/create/hrProcesses', { ...f(`Giả Tay ${k}`), processType: pt }); assert.strictEqual(c.status, 200, JSON.stringify(c.json)); }
      assert.ok(STORE.hrProcesses.every(p => p.candidate === undefined && p.candidateRef === undefined));
      STORE.recruitmentReferrals = [{ id: 71, jobId: 5, jobTitle: 'Kế toán', candidateName: 'Ứng Viên Thật', candidatePhone: '0988888870', status: 'HIRED' }]; const body = (name) => ({ ...f(name), processType: 'ONBOARDING', candidateRef: { source: 'REFERRAL', id: 71, code: 'GIA' } }), hr = USERS.find(u => u.username === 'hr1');
      assert.strictEqual((await call('hr1', 'POST', '/api/create/hrProcesses', body('Thật Một'))).status, 403); hr.perms = { ...hr.perms, internalRecruitmentCreate: true };
      const ok = await call('hr1', 'POST', '/api/create/hrProcesses', body('Thật Một')); assert.strictEqual(ok.status, 200, JSON.stringify(ok.json)); assert.deepStrictEqual(ok.json.item.candidate, { source: 'REFERRAL', id: 71, code: 'GT-71', jobId: 5, jobTitle: 'Kế toán' }); assert.strictEqual((await call('hr1', 'POST', '/api/create/hrProcesses', body('Thật Hai'))).status, 409);
    });
    await test('apply-create-import: người không có quyền hrOnboardingManage bị chặn 403', async () => {
      const r = await call('emp1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [{ fullName: 'X', action: 'add', fields: { fullName: 'X', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '01', startDate: '2026-01-01' } }]
      });
      assert.strictEqual(r.status, 403, JSON.stringify(r.json));
    });

    await test('apply-create-import: action=add tạo ĐÚNG quy trình Onboarding mới, tự sinh Mã NV, hồ sơ employeeProfiles nhận đủ hook (processId/onboardingQueueStatus/contactPhone)', async () => {
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [{ fullName: 'Nguyễn Văn Mới', action: 'add', fields: {
          fullName: 'Nguyễn Văn Mới', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán',
          phone: '0988888888', startDate: '2026-11-20', gender: 'Nam'
        } }]
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.created.length, 1, JSON.stringify(r.json));
      assert.strictEqual(r.json.skipped.length, 0);
      const created = r.json.created[0];
      assert.strictEqual(created.processType, 'ONBOARDING');
      assert.strictEqual(created.status, 'IN_PROGRESS');
      assert.ok(created.employeeCode, 'phải tự sinh Mã Nhân Viên');
      assert.strictEqual(created.tasks.length, 2, 'phải sinh đủ tasks từ hrTaskTemplates ONBOARDING');
      assert.ok(STORE.hrProcesses.find(p => p.id === created.id), 'phải ghi THẬT vào recordStore, không chỉ trả JSON');
      const profile = PROFILES.find(p => p.employeeCode === created.employeeCode);
      assert.ok(profile, 'phải tự đặt chỗ hồ sơ employeeProfiles DRAFT ứng với mã vừa sinh');
      assert.strictEqual(profile.processId, created.id, 'hook phải gắn processId trỏ đúng quy trình vừa tạo');
      assert.strictEqual(profile.onboardingQueueStatus, 'PENDING');
      assert.strictEqual(profile.contactPhone, '0988888888', 'hook phải copy phone -> contactPhone');
      assert.strictEqual(profile.gender, 'Nam', 'hook phải copy gender');
    });

    await test('apply-create-import: 2 dòng CÙNG LÚC employeeCode đều để trống -> mỗi dòng tự sinh Mã NV RIÊNG, không trùng nhau', async () => {
      const beforeCount = STORE.hrProcesses.length;
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [
          { fullName: 'Người Mới A', action: 'add', fields: { fullName: 'Người Mới A', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '0911', startDate: '2026-11-21' } },
          { fullName: 'Người Mới B', action: 'add', fields: { fullName: 'Người Mới B', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '0912', startDate: '2026-11-21' } }
        ]
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.created.length, 2, JSON.stringify(r.json));
      assert.notStrictEqual(r.json.created[0].employeeCode, r.json.created[1].employeeCode, 'không được trùng Mã NV giữa 2 dòng');
      assert.strictEqual(STORE.hrProcesses.length, beforeCount + 2);
    });

    // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "mã sinh tự động mà không được điền mã"): lớp chặn
    // THỨ 2 ở server (routes/records.js) — request gửi THẲNG employeeCode (bỏ qua bước xem trước xử lý
    // ở client) vẫn phải bị skip, KHÔNG được tạo quy trình/đặt chỗ hồ sơ nào với mã client tự gửi.
    await test('apply-create-import: gửi THẲNG employeeCode trong fields (bỏ qua bước xem trước) -> vẫn bị skip ở server, không tạo gì', async () => {
      const beforeCount = STORE.hrProcesses.length;
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [{ fullName: 'Cố Tình Điền Mã', action: 'add', fields: {
          employeeCode: 'BL9999', fullName: 'Cố Tình Điền Mã', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán',
          employeeJobTitle: 'Nhân viên Kế Toán', phone: '0915', startDate: '2026-11-23'
        } }]
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.created.length, 0, JSON.stringify(r.json));
      assert.strictEqual(r.json.skipped.length, 1);
      assert.ok(/phải để trống/.test(r.json.skipped[0].reason), JSON.stringify(r.json.skipped));
      assert.strictEqual(STORE.hrProcesses.length, beforeCount, 'không được tạo quy trình nào');
      assert.ok(!PROFILES.find(p => p.employeeCode === 'BL9999'), 'không được đặt chỗ hồ sơ nào với mã client tự gửi');
    });

    await test('apply-create-import: dòng thiếu Chức Danh hợp lệ -> bị skip với lý do rõ ràng, KHÔNG chặn dòng còn lại trong cùng lô', async () => {
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [
          { fullName: 'Sai Chức Danh', action: 'add', fields: { fullName: 'Sai Chức Danh', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Chức Danh Không Tồn Tại', phone: '0913', startDate: '2026-11-22' } },
          { fullName: 'Hợp Lệ', action: 'add', fields: { fullName: 'Hợp Lệ', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '0914', startDate: '2026-11-22' } }
        ]
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.created.length, 1, JSON.stringify(r.json));
      assert.strictEqual(r.json.skipped.length, 1);
      assert.strictEqual(r.json.skipped[0].fullName, 'Sai Chức Danh');
      assert.ok(/Chức Danh/.test(r.json.skipped[0].reason), r.json.skipped[0].reason);
    });

    await test('apply-create-import: action=skip -> bỏ qua, không tạo gì', async () => {
      const beforeCount = STORE.hrProcesses.length;
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', {
        items: [{ fullName: 'Bị Bỏ Qua', action: 'skip', fields: { fullName: 'Bị Bỏ Qua', employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '0915', startDate: '2026-11-23' } }]
      });
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.created.length, 0);
      assert.strictEqual(r.json.skipped.length, 1);
      assert.strictEqual(r.json.skipped[0].reason, 'Bỏ qua theo lựa chọn của người dùng');
      assert.strictEqual(STORE.hrProcesses.length, beforeCount);
    });

    await test('apply-create-import: vượt quá MAX_ROWS_PER_IMPORT -> 400', async () => {
      const hrProcessCreateImport = require('../lib/hrProcessCreateImport');
      const items = Array.from({ length: hrProcessCreateImport.MAX_ROWS_PER_IMPORT + 1 }, (_, i) => ({
        fullName: `Dòng ${i}`, action: 'add', fields: { fullName: `Dòng ${i}`, employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên Kế Toán', phone: '01', startDate: '2026-01-01' }
      }));
      const r = await call('hr1', 'POST', '/api/records/hrProcesses/apply-create-import', { items });
      assert.strictEqual(r.status, 400, JSON.stringify(r.json));
    });
  } finally {
    server.close();
  }
}

// ===================== Phần C: logic thuần client (module-hrlifecycle.js) =====================
async function partC() {
  console.log('\n== Phần C: logic thuần client (module-hrlifecycle.js) ==');
  const vm = require('vm');
  const fs = require('fs');
  const sandbox = {
    console,
    escapeHtml: (s) => String(s == null ? '' : s),
    document: { getElementById: () => ({ innerHTML: '', classList: { toggle() {}, add() {}, remove() {} } }) }
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/module-hrlifecycle.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'module-hrlifecycle.js' });

  await test('onHrpOnbCreateImportRowToggle(): đảo đúng action add<->skip của dòng xem trước theo _idx', () => {
    vm.runInContext(`hrpOnbCreateImportPreviewItems = [
      { _idx: 0, fullName: 'A', action: 'add' },
      { _idx: 1, fullName: 'B', action: 'skip' }
    ];`, sandbox);
    vm.runInContext(`onHrpOnbCreateImportRowToggle('0')`, sandbox);
    vm.runInContext(`onHrpOnbCreateImportRowToggle('1')`, sandbox);
    const after = JSON.parse(vm.runInContext('JSON.stringify(hrpOnbCreateImportPreviewItems)', sandbox));
    assert.strictEqual(after[0].action, 'skip');
    assert.strictEqual(after[1].action, 'add');
    assert.strictEqual(after[0].fullName, 'A', 'khớp đúng theo _idx, không phải index mảng');
  });
}

async function main() {
  await partA();
  await partB();
  await partC();
  console.log(failed ? `\n${passed} passed, ${failed} FAILED` : `\n${passed} passed, 0 failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => { console.error('FATAL:', err && err.stack || err); process.exitCode = 1; });
