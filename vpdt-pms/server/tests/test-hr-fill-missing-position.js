// v32.92: hồ sơ đi làm nhưng chưa có Chức Vụ chính thức (BL3889, BL3900) — tự gán bù khi Sửa Quy Trình/Đồng Bộ/kích hoạt,
// và màn Mã NV ↔ Tài Khoản hiện đúng Phòng Ban/Chức Danh. Chạy THẬT routes/records.js + routes/employeeProfile.js.
'use strict';
const assert = require('assert');
const http = require('http');
const path = require('path');
const express = require('express');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const HR = { username: 'hr1', name: 'Nhân Sự', dept: 'Nhân Sự', perms: { hrOnboardingManage: true, hrProfileManage: true }, active: true };
const PN = 'Siêu thị BRGMart Phố Nối 2', NT = 'Siêu thị số 275 Nguyễn Trãi', BH = 'Nhân viên bán hàng';
let APP, REC;
const node = (id, parent, o) => ({ nodeId: id, parentNodeId: parent, nodeType: parent ? 'POSITION' : 'DEPARTMENT', nodeName: null, departmentRef: null, jobTitle: null, requiresDept: parent ? true : null, posType: parent ? 'STORE' : null, headcountQuota: null, ...o });
const proc = (id, code, dept, o) => ({ id, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: code, fullName: 'NV ' + id, employeePosType: 'STORE', employeeDept: dept, employeeJobTitle: BH, email: 'a@b.vn', phone: '09', startDate: '2026-12-01', targetEndDate: '2027-01-25', tasks: [], history: [], ...o });
const { defaultProfile } = require('../lib/employeeProfile');
const prof = (code, o) => ({ ...defaultProfile(code), ...o });
const reset = () => {
  APP = { users: [HR], stores: [PN, NT], depts: [], jobTitles: [], storeJobTitles: [{ label: BH }], employeeProfiles: [], orgChartVersions: [{ id: 'v1', status: 'APPLIED', nodes: [
    node(1, null, { nodeName: PN, departmentRef: PN }), node(2, 1, { jobTitle: BH, positionKey: 'pn-bh' }), node(3, null, { nodeName: NT, departmentRef: NT }), node(4, 3, { jobTitle: BH, positionKey: 'nt-bh' })] }] };
  REC = { hrProcesses: [] };
};
const all = (c) => (c === 'employeeProfiles' ? APP.employeeProfiles : REC[c] || []);
stub('lib/appData', { getAllAppData: async () => ({ ...APP }), getAppDataValue: async (k) => APP[k] ?? null, getAppDataValueCached: async (k) => APP[k] ?? null, withLockedAppDataValue: async (k, fn) => (APP[k] = await fn(APP[k])) });
stub('lib/recordStore', { getAllForCollection: async (c) => all(c).slice(), withLockedRecordForCollection: async (c, id, fn) => { const i = REC[c].findIndex(x => x.id === id); return (REC[c][i] = await fn(REC[c][i])); }, withAppLock: async (k, fn) => fn(), MIGRATED_COLLECTIONS: new Set() });
stub('lib/systemLogStore', { insertSystemLog: async () => {} });
stub('lib/uploadedFiles', { assertPayloadFileUrlsOwnedByUser: async () => {} });
stub('lib/auth', { requireAuth: (req, res, next) => { req.user = HR; req.freshUser = HR; req.allUsers = [HR]; next(); }, blockIfMustChangePassword: (req, res, next) => next(), getFreshUser: async () => HR, findUserByUsernameCI: () => null });
const app = express(); app.use(express.json());
app.use('/api/records', require('../routes/records')); app.use('/api/hr-profile', require('../routes/employeeProfile'));
const { computeUsernameMappingReport, prepareBulkCreateAccounts } = require('../lib/hrUsernameMapping');
let port, failed = 0, n = 0;
const call = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return { status: r.status, ...(await r.json()) }; };
const P = (code) => APP.employeeProfiles.find(p => p.employeeCode === code);
const pos = (code) => [P(code).positionKey, P(code).dept, P(code).jobTitle].join('|');
const test = async (name, fn) => { n++; reset(); try { await fn(); console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '\n  ->', e.message); } };
const server = http.createServer(app).listen(0, '127.0.0.1', async () => {
  port = server.address().port;
  await test('BL3889/BL3900: hồ sơ ĐANG LÀM VIỆC chưa có chức vụ, bấm Đồng Bộ Hồ Sơ Nháp -> được gán, vẫn đang làm việc', async () => {
    REC.hrProcesses = [proc(1, 'BL3889', PN)]; APP.employeeProfiles = [prof('BL3889', { status: 'ACTIVE', processId: 1, onboardingQueueStatus: 'CONFIRMED' })];
    const r = await call('POST', '/api/records/hrProcesses/1/sync-draft-profile');
    assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.strictEqual(r.positionAssigned, true); assert.strictEqual(r.positionWarning, null);
    assert.strictEqual(pos('BL3889'), `pn-bh|${PN}|${BH}`); assert.strictEqual(P('BL3889').status, 'ACTIVE'); assert.strictEqual(P('BL3889').positionHistory.length, 1);
    const again = await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.strictEqual(again.positionAssigned, false); assert.strictEqual(P('BL3889').positionHistory.length, 1);
  });
  await test('Đổi sang mã dùng lại ở Sửa Quy Trình -> hồ sơ mới có chức vụ ngay', async () => {
    REC.hrProcesses = [proc(1, 'BL3910', NT)]; APP.employeeProfiles = [prof('BL3910', { processId: 1, onboardingQueueStatus: 'PENDING' })];
    const r = await call('POST', '/api/records/hrProcesses/1/edit', { employeeCode: 'BL3900' });
    assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.strictEqual(pos('BL3900'), `nt-bh|${NT}|${BH}`);
  });
  await test('Kích hoạt hồ sơ (nút Kích Hoạt và nút Lưu) -> gán bù chức vụ', async () => {
    REC.hrProcesses = [proc(1, 'A1', PN), proc(2, 'A2', NT)];
    APP.employeeProfiles = [prof('A1', { processId: 1, onboardingQueueStatus: 'PENDING' }), prof('A2', { processId: 2, onboardingQueueStatus: 'PENDING' })];
    const a = await call('POST', '/api/hr-profile/by-code/A1/activate-onboarding'); const b = await call('PATCH', '/api/hr-profile/by-code/A2', { dateOfBirth: '1999-01-01' });
    assert.deepStrictEqual([a.status, b.status, P('A1').status, P('A2').status], [200, 200, 'ACTIVE', 'ACTIVE'], JSON.stringify([a, b]));
    assert.strictEqual(pos('A1'), `pn-bh|${PN}|${BH}`); assert.strictEqual(pos('A2'), `nt-bh|${NT}|${BH}`);
  });
  await test('Đã có chức vụ chính thức khác với quy trình -> giữ nguyên, không ghi đè', async () => {
    REC.hrProcesses = [proc(1, 'B1', PN)]; APP.employeeProfiles = [prof('B1', { status: 'ACTIVE', processId: 1, positionKey: 'nt-bh', dept: NT, jobTitle: BH })];
    const r = await call('POST', '/api/records/hrProcesses/1/sync-draft-profile');
    assert.strictEqual(r.positionAssigned, false); assert.strictEqual(pos('B1'), `nt-bh|${NT}|${BH}`);
  });
  await test('Không có vị trí khớp hoặc chưa áp dụng Cơ Cấu Tổ Chức -> vẫn xong việc chính, có cảnh báo', async () => {
    REC.hrProcesses = [proc(1, 'C1', 'Siêu thị lạ')]; APP.employeeProfiles = [prof('C1', { processId: 1, onboardingQueueStatus: 'PENDING' })];
    const r = await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.strictEqual(r.status, 200); assert.ok(/KHÔNG tìm được vị trí/.test(r.positionWarning)); assert.strictEqual(P('C1').positionKey, null);
    APP.orgChartVersions = null; const a = await call('POST', '/api/hr-profile/by-code/C1/activate-onboarding'); assert.strictEqual(a.status, 200); assert.strictEqual(P('C1').status, 'ACTIVE');
  });
  const editP = (id, body) => call('POST', `/api/records/hrProcesses/${id}/edit`, body);
  await test('Đổi mã A→B→C rồi người khác dùng lại B: B về đúng người mới, không bị khoá', async () => {
    REC.hrProcesses = [proc(1, 'A', PN), proc(2, 'Z', NT)]; APP.employeeProfiles = [prof('A', { processId: 1, onboardingQueueStatus: 'PENDING' }), prof('Z', { processId: 2, onboardingQueueStatus: 'PENDING' })];
    await editP(1, { employeeCode: 'B' }); assert.strictEqual(P('B').positionKey, 'pn-bh');
    await editP(1, { employeeCode: 'C' }); assert.deepStrictEqual([P('B').positionKey, P('B').dept, P('B').processId, P('B').positionHistory.length], [null, null, null, 0]);
    const r = await editP(2, { employeeCode: 'B' }); assert.strictEqual(r.positionWarning, null, JSON.stringify(r)); assert.strictEqual(P('B').processId, 2); assert.strictEqual(pos('B'), `nt-bh|${NT}|${BH}`); assert.strictEqual(P('C').positionKey, 'pn-bh');
  });
  await test('Đổi mã B, đổi phòng ban, đổi mã C, đổi lại B: chức vụ luôn theo quy trình', async () => {
    REC.hrProcesses = [proc(1, 'A', PN)]; APP.employeeProfiles = [prof('A', { processId: 1, onboardingQueueStatus: 'PENDING' })];
    await editP(1, { employeeCode: 'B' }); await editP(1, { employeePosType: 'STORE', employeeDept: NT, employeeJobTitle: BH }); assert.strictEqual(pos('B'), `nt-bh|${NT}|${BH}`);
    await editP(1, { employeeCode: 'C' }); await editP(1, { employeeCode: 'B' });
    assert.strictEqual(pos('B'), `nt-bh|${NT}|${BH}`); assert.strictEqual(P('B').processId, 1); assert.strictEqual(P('C').positionKey, null);
  });
  await test('Nhân Sự gán tay sau khi hệ thống gán bù: đổi phòng ban ở quy trình không ghi đè', async () => {
    REC.hrProcesses = [proc(1, 'D', PN)]; APP.employeeProfiles = [prof('D', { status: 'ACTIVE', processId: 1 })];
    await call('POST', '/api/records/hrProcesses/1/sync-draft-profile');
    require('../lib/employeeProfile').applyPositionAssignment(P('D'), APP.orgChartVersions[0], 'nt-bh', null, 'hr1', 'NS', 'gán tay');
    await editP(1, { phone: '0999' }); assert.strictEqual(pos('D'), `nt-bh|${NT}|${BH}`);
  });
  await test('Trùng mã với người đang làm việc: Đồng Bộ bị chặn, hồ sơ người đó không đổi', async () => {
    REC.hrProcesses = [proc(1, 'E', PN), proc(2, 'E', NT)]; APP.employeeProfiles = [prof('E', { status: 'ACTIVE', processId: 1, username: 'E' })];
    const r = await call('POST', '/api/records/hrProcesses/2/sync-draft-profile'); assert.strictEqual(r.status, 409); assert.ok(/ĐANG LÀM VIỆC/.test(r.error));
    assert.deepStrictEqual([P('E').processId, P('E').positionKey], [1, null]);
    const s = await editP(2, { phone: '0888' }); assert.strictEqual(s.status, 200); assert.ok(/ĐANG LÀM VIỆC/.test(s.positionWarning));
    REC.hrProcesses[0].status = 'CANCELLED'; assert.strictEqual((await call('POST', '/api/records/hrProcesses/2/sync-draft-profile')).status, 409, 'khác tên thì vẫn chặn');
    REC.hrProcesses[1].fullName = 'nv  1'; assert.strictEqual((await call('POST', '/api/records/hrProcesses/2/sync-draft-profile')).status, 200); assert.strictEqual(P('E').processId, 2);
  });
  await test('Chức vụ Nhân Sự cố ý gỡ, hoặc hồ sơ đã nghỉ việc: không tự gán lại', async () => {
    REC.hrProcesses = [proc(1, 'F', PN), proc(2, 'G', PN)]; APP.employeeProfiles = [prof('F', { status: 'ACTIVE', processId: 1, positionHistory: [{ newPositionKey: null, note: 'Buộc gỡ' }] }), prof('G', { status: 'INACTIVE', processId: 2, updatedAt: 'cũ' })];
    const f = await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); await call('POST', '/api/records/hrProcesses/2/sync-draft-profile'); assert.ok(/gỡ trước đó/.test(f.positionWarning));
    assert.deepStrictEqual([P('F').positionKey, P('G').positionKey, P('G').updatedAt], [null, null, 'cũ']);
  });
  await test('Tên trên cây khác tên danh mục, hoặc cây đổi tên/không đọc được: sửa SĐT không gỡ chức vụ, không thêm dòng lịch sử', async () => {
    REC.hrProcesses = [proc(1, 'H', PN)]; APP.employeeProfiles = [prof('H', { status: 'ACTIVE', processId: 1 })];
    APP.orgChartVersions[0].nodes[0].departmentRef = 'PN2 danh mục';
    await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.strictEqual(P('H').positionKey, 'pn-bh'); assert.strictEqual(P('H').dept, 'PN2 danh mục');
    await editP(1, { phone: '0111' }); await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.strictEqual(P('H').positionHistory.length, 1);
    APP.orgChartVersions[0].nodes[0].nodeName = 'Tên mới'; await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.strictEqual(P('H').positionKey, 'pn-bh');
    APP.orgChartVersions = null; await call('POST', '/api/records/hrProcesses/1/sync-draft-profile'); assert.deepStrictEqual([P('H').positionKey, P('H').positionHistory.length], ['pn-bh', 1]);
  });
  await test('Mã NV ↔ Tài Khoản: hiện tạm theo quy trình + cờ chưa gán; tạo tài khoản lấy đúng Vị Trí siêu thị', async () => {
    const data = { users: [], hrProcesses: [proc(1, 'BL3889', PN)], employeeProfiles: [prof('BL3889', { status: 'ACTIVE', processId: 1 }), prof('X1', { status: 'ACTIVE', dept: NT, jobTitle: BH, posType: 'STORE' }), prof('X2', { status: 'ACTIVE' })] };
    const rows = Object.fromEntries(computeUsernameMappingReport(data).rows.map(r => [r.employeeCode, [r.dept, r.jobTitle, r.posType, r.positionMissing]]));
    assert.deepStrictEqual(rows, { BL3889: [PN, BH, 'STORE', true], X1: [NT, BH, 'STORE', false], X2: [null, null, null, true] });
    assert.strictEqual(prepareBulkCreateAccounts([{ employeeCode: 'BL3889', dept: PN, jobTitle: BH }], data, 1, []).toCreate[0].posType, 'STORE');
  });
  console.log(`==== ${n - failed}/${n} ====`); process.exit(failed ? 1 : 0);
});
