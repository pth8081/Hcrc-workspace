// tests/test-hr-v3327.js — v33.27: không tự đổi Chức Vụ của mình, gỡ kích hoạt nhầm hợp đồng, nhân viên xem hợp đồng của mình. Route THẬT, CSDL giả.
'use strict';
require('./_hrPinOpen'); // mã PIN cá nhân (v33.78) có test riêng
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express'), eq = assert.strictEqual;
const U = (username, perms = {}, o = {}) => ({ username, name: username.toUpperCase(), dept: 'Phòng IT', posType: 'HO', jobTitle: 'Nhân viên', perms, active: true, sessionVersion: 1, ...o }), appData = {};
const nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async () => {} }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: {} }), col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
store.MIGRATED_COLLECTIONS = new Set(['laborContracts']); store.getTrashItems = async () => []; store.getAllForCollectionCached = store.getAllForCollection; data.getAllAppData = async () => structuredClone(appData); require('./_overtimeStoreStub')([]);
const ep = require('../lib/employeeProfile'), lc = require('../lib/laborContract'), app = express(); app.use(express.json()); app.use('/api/records', require('../routes/records')); app.use('/api/hr-profile', require('../routes/employeeProfile'));
let port; const api = async (u, method, url, body) => { w.user = structuredClone(appData.users.find(x => x.username === u)); const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; }, good = (r) => { eq(r.status, 200, JSON.stringify(r.body)); return r.body; };
const N = (nodeId, jobTitle) => ({ nodeId, parentNodeId: 2, nodeType: 'POSITION', nodeName: jobTitle, jobTitle, positionKey: `k${nodeId}`, requiresDept: true, posType: 'HO' }), nodes = [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'CT' }, { nodeId: 2, parentNodeId: 1, nodeType: 'DEPARTMENT', nodeName: 'Phòng IT', departmentRef: 'Phòng IT' }, N(11, 'Nhân viên'), N(12, 'Trưởng phòng')];
const hd = (id, o = {}) => ({ id, code: `HD${id}`, employeeCode: 'BL1', employeeUsername: 'nv', status: 'ACTIVE', contractType: 'INDEFINITE', startDate: '2026-01-01', baseSalary: 9000000, amendments: [], history: [], ...o });
function reset(c = {}) {
  Object.assign(appData, { users: [U('nv'), U('hr', { hrProfileManage: true, hrContractManage: true }), U('ad', { admin: true, hrProfileManage: true, hrContractManage: true }), U('moi'), U('khoa', { moduleAccess: { hrProfile: false } })], orgChartVersions: [{ id: 1, status: 'APPLIED', nodes }], laborContractTypes: [{ id: 'INDEFINITE', label: 'Không xác định thời hạn' }],
    employeeProfiles: ['nv', 'hr', 'ad'].map((u, i) => ({ ...ep.defaultProfile(`BL${i + 1}`), username: u, status: 'ACTIVE', dept: 'Phòng IT', jobTitle: 'Nhân viên', positionKey: 'k11' })), depts: ['Phòng IT'], stores: [], jobTitles: ['Nhân viên', 'Trưởng phòng'], formTemplates: {}, employmentEndState: { since: '2026-01-01', oldTold: true } });
  for (const k of ['laborContracts', 'payslips', 'payrollPeriods', 'hrProcesses']) col[k] = structuredClone(c[k] || []); w.logs.length = 0;
}
const prof = (c) => appData.employeeProfiles.find(p => p.employeeCode === c), ct = (id) => col.laborContracts.find(c => c.id === id), set = (u, code, positionKey) => api(u, 'POST', `/hr-profile/by-code/${code}/set-position`, { positionKey }), revert = (id, reason = 'nhầm người', u = 'hr') => api(u, 'POST', `/records/laborContracts/${id}/revert-activation`, { reason });
let ok = 0, bad = 0; const test = async (n, f) => { try { reset(); await f(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 9).join('\n')}`); } };
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Chức Vụ: không tự đổi của mình, kể cả quản trị viên; người khác đổi được; gán hàng loạt bỏ qua dòng của mình', async () => {
    for (const [u, code] of [['hr', 'BL2'], ['ad', 'BL3']]) { const r = await set(u, code, 'k12'); eq(r.status, 403); assert.match(r.body.error, /không tự đổi Chức Vụ/); eq(prof(code).positionKey, 'k11'); }
    good(await set('hr', 'BL1', 'k12')); eq(prof('BL1').jobTitle, 'Trưởng phòng'); good(await set('ad', 'BL2', 'k12')); reset();
    const r = good(await api('hr', 'POST', '/hr-profile/position-assign-apply', { items: [{ employeeCode: 'BL1', positionKey: 'k12' }, { employeeCode: 'BL2', positionKey: 'k12' }] })); eq(r.updated.length, 1); eq(r.skipped[0].employeeCode, 'BL2'); eq(prof('BL2').positionKey, 'k11');
  });
  await test('Chức Vụ: xem trước file Excel báo đúng dòng của mình', async () => {
    const X = require('exceljs'), wb = new X.Workbook(), ws = wb.addWorksheet('a'); ws.addRow(['Mã Nhân Viên', 'Phòng Ban/Siêu Thị', 'Chức Danh']); ws.addRow(['BL1', 'Phòng IT', 'Trưởng phòng']); ws.addRow(['BL2', 'Phòng IT', 'Trưởng phòng']);
    const items = await require('../lib/hrProfilePositionAssignImport').parseAssignImportBuffer(Buffer.from(await wb.xlsx.writeBuffer()), appData, 'hr'); eq(items.map(i => i.valid).join(), 'true,false'); assert.match(items[1].errors[0], /Hồ sơ của chính bạn/);
  });
  await test('Chức Vụ: không lách bằng cách tạo hồ sơ hoặc tự liên kết hồ sơ có chức vụ khác; trùng chức vụ thì liên kết được', async () => {
    appData.employeeProfiles = appData.employeeProfiles.filter(p => p.username !== 'hr'); const lone = { ...ep.defaultProfile('BL9'), status: 'ACTIVE', dept: 'Phòng IT', jobTitle: 'Trưởng phòng', positionKey: 'k12' }; appData.employeeProfiles.push(lone);
    const c = await api('hr', 'POST', '/hr-profile', { employeeCode: 'BL8', fullName: 'HR', username: 'hr', positionKey: 'k12' }); eq(c.status, 403, JSON.stringify(c.body)); assert(!prof('BL8'), 'không để lại hồ sơ dở');
    const l = await api('hr', 'POST', '/hr-profile/by-code/BL9/link-account', { username: 'hr' }); eq(l.status, 403); assert.match(l.body.error, /khác Chức Vụ tài khoản/); eq(prof('BL9').username, null); eq(appData.users.find(u => u.username === 'hr').jobTitle, 'Nhân viên');
    Object.assign(prof('BL9'), { jobTitle: 'Nhân viên', positionKey: 'k11' }); good(await api('hr', 'POST', '/hr-profile/by-code/BL9/link-account', { username: 'hr' })); eq(prof('BL9').username, 'hr');
  });
  await test('Gỡ kích hoạt nhầm: về Nháp, hợp đồng bị thay thế hiệu lực trở lại, có lịch sử và nhật ký; kích hoạt lại được', async () => {
    reset({ laborContracts: [hd(1), hd(2, { status: 'DRAFT', startDate: '2026-12-01' })] }); good(await api('hr', 'POST', '/records/laborContracts/2/activate', {})); eq([ct(1).status, ct(2).status, ct(2).activation.supersededId].join(), 'SUPERSEDED,ACTIVE,1');
    for (const reason of ['', '   ']) eq((await revert(2, reason)).status, 400); eq((await revert(2, 'x', 'nv')).status, 403); const r = good(await revert(2)); eq(r.restored.code, 'HD1'); eq(r.warning, ''); eq([ct(1).status, ct(2).status].join(), 'ACTIVE,DRAFT'); assert(!ct(2).activation);
    assert.match(ct(2).history.at(-1).detail, /nhầm người/); eq(ct(1).history.at(-1).action, 'RESTORED'); assert(w.logs.some(l => l.actionType === 'REVERT_ACTIVATION' && /HD1/.test(l.description))); eq((await revert(2)).status, 409);
    good(await api('hr', 'POST', '/records/laborContracts/2/activate', {})); eq([ct(1).status, ct(2).status].join(), 'SUPERSEDED,ACTIVE'); good(await revert(2)); eq(ct(1).status, 'ACTIVE');
  });
  await test('Gỡ kích hoạt: hợp đồng kích hoạt từ bản cũ tìm theo lịch sử; không thay ai thì không trả lại gì; hợp đồng thử việc đã đóng theo quyết định thì giữ nguyên', async () => {
    const closed = (detail) => ({ status: 'SUPERSEDED', history: [{ action: 'SUPERSEDED', detail }] }); reset({ laborContracts: [hd(1, closed('Tự đóng do hợp đồng HD2 được kích hoạt')), hd(3, closed('Tự đóng do hợp đồng HD1 được kích hoạt')), hd(2)] }); good(await revert(2)); eq([1, 2, 3].map(i => ct(i).status).join(), 'ACTIVE,DRAFT,SUPERSEDED');
    reset({ laborContracts: [hd(1, closed('Thử việc đạt yêu cầu — chuyển sang hợp đồng chính thức')), hd(2)] }); const r = good(await revert(2)); eq(r.restored, null); assert.match(r.warning, /không có hợp đồng nào đang hiệu lực/); eq(ct(1).status, 'SUPERSEDED');
  });
  await test('Gỡ kích hoạt: chặn khi kỳ lương đã gửi duyệt, đã duyệt; kỳ Nháp thì phải Tính Lương lại; đang hẹn chấm dứt, hợp đồng của mình thì không gỡ', async () => {
    const world = (status, o = {}) => reset({ laborContracts: [hd(2, o)], payslips: [{ id: 1, periodId: 5, employeeCode: 'BL1', contractId: 2 }], payrollPeriods: [{ id: 5, periodYear: 2026, periodMonth: 12, status, calculatedAtMs: 1 }, { id: 6, periodYear: 2026, periodMonth: 11, status: 'DRAFT' }] });
    for (const s of ['PENDING_APPROVAL', 'APPROVED', 'FINALIZED', 'PUBLISHED']) { world(s); const r = await revert(2); eq(r.status, 409, s); assert.match(r.body.error, /Kỳ lương tháng 12\/2026/); eq(ct(2).status, 'ACTIVE'); }
    world('DRAFT'); good(await revert(2)); assert(col.payrollPeriods[0].leaveChangedAtMs > 1); assert(!col.payrollPeriods[1].leaveChangedAtMs); assert.throws(() => require('../lib/payroll').applySubmitForApproval({ ...col.payrollPeriods[0], employeeCount: 1 }, 'x', 'x', []), /hợp đồng hoặc cấu hình phụ cấp vừa thay đổi/);
    world('DRAFT', { endPlan: { state: 'WAIT_END', lastDay: '2027-01-31' } }); assert.match((await revert(2)).body.error, /hẹn chấm dứt/); world('DRAFT', { employeeUsername: 'hr' }); eq((await revert(2)).status, 403);
  });
  await test('Hợp đồng của tôi: chỉ của mình, không có bản Nháp, ghi chú, lịch sử; chỉ cần vào được module', async () => {
    reset({ laborContracts: [hd(1, { status: 'SUPERSEDED', startDate: '2025-01-01' }), hd(2, { fileUrl: '/uploads/a.pdf', fileName: 'a.pdf', endPlan: { state: 'WAIT_END', lastDay: '2027-01-31' }, terminationReason: 'mật', history: [{ action: 'X', detail: 'mật' }], amendments: [{ id: 'p1', amendmentType: 'Tăng lương', effectiveDate: '2027-02-01', oldValue: '9', newValue: '10', note: 'mật', createdByName: 'HR' }, { id: 'p2', amendmentType: 'Sai', effectiveDate: '2027-01-01', cancelled: { reason: 'x' } }] }), hd(3, { status: 'DRAFT', baseSalary: 1 }), hd(4, { employeeUsername: 'moi', employeeCode: 'BL7' })] });
    const list = good(await api('nv', 'GET', '/hr-profile/my-contracts')).contracts; eq(list.map(c => c.id).join(), '2,1'); eq(list[0].typeLabel, 'Không xác định thời hạn'); eq(list[0].baseSalary, 9000000); eq(list[0].amendments.map(a => a.id).join(), 'p1'); assert(!/mật|HR|endPlan|history/.test(JSON.stringify(list)), JSON.stringify(list));
    eq(good(await api('moi', 'GET', '/hr-profile/my-contracts')).contracts.map(c => c.id).join(), '4'); eq((await api('khoa', 'GET', '/hr-profile/my-contracts')).status, 403);
    const { canViewLaborContract: see } = require('../lib/recordViewScope'); eq([see({ username: 'nv', perms: {} }, ct(3)), see({ username: 'nv', perms: {} }, ct(2)), see({ username: 'moi', perms: {} }, ct(2)), see({ username: 'x', perms: { hrContractManage: true } }, ct(3))].join(), 'false,true,false,true', 'tệp của bản Nháp nhân viên chưa tải được');
  });
  await test('Đường đọc hợp đồng cũ của nhân viên không có ghi chú, lịch sử nội bộ; tự liên kết theo Mã NV không lách quy tắc chức vụ', async () => {
    const { filterLaborContractsForUser: view } = require('../lib/recordViewScope'), c = hd(1, { activation: { supersededId: 9 }, history: [{ detail: 'mật' }], amendments: [{ id: 'p', note: 'mật', newValue: '1' }] }); const mine = view([c, hd(2, { status: 'DRAFT' })], { username: 'nv', perms: {} }); eq(mine.length, 1); assert(!/mật|activation/.test(JSON.stringify(mine))); assert(/mật/.test(JSON.stringify(view([c], { username: 'hr', perms: { hrContractManage: true } }))));
    const link = (jobTitle, by) => { const p = { employeeCode: 'BL9', username: null, positionKey: 'k12', jobTitle, dept: 'Phòng IT' }; ep.autoLinkUnlinkedProfiles([p], [{ username: 'BL9', active: true, jobTitle: 'Nhân viên', dept: 'Phòng IT' }], by); return p.username; }; eq([link('Trưởng phòng', 'BL9'), link('Trưởng phòng', 'ad'), link('Nhân viên', 'BL9')].join(), ',,BL9', 'khác chức vụ thì để Nhân Sự xem (v33.98)');
  });
  console.log(`\n==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); server.close(); process.exit(bad ? 1 : 0);
})();
