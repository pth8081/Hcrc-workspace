// tests/test-attendance-flow.js — v33.01: Quy Trình Duyệt Công & Phép: ai duyệt bước 1 (theo người, theo phòng, chức danh siêu thị), bước 2 Nhân Sự, bật/tắt bước,
// duyệt thay, cấu hình, đổi tên danh mục/tài khoản. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express');
const RealDate = Date, NOW = new RealDate(2027, 2, 15, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const SD = 'Siêu thị Sài Đồng', CB = 'Cửa hàng Chợ Bưởi';
const U = (username, name, dept, jobTitle, perms = {}, o = {}) => ({ username, name, dept, jobTitle, posType: [SD, CB].includes(dept) ? 'STORE' : 'HO', perms, active: true, ...o });
const users = [U('nv', 'Nguyễn Văn An', 'Marketing', 'Nhân viên'), U('tp', 'Lê Thu Hà', 'Marketing', 'Trưởng phòng'), U('pp', 'Phó Hà', 'Marketing', 'Phó phòng'), U('gd', 'Nguyễn Hải Nam', 'Ban Giám Đốc', 'Giám đốc phụ trách'),
  U('kt', 'Đỗ Minh Quân', 'Kế Toán', 'Trưởng phòng'), U('st', 'Lê Thị Dung', SD, 'Nhân viên'), U('gs', 'Trần Văn Giang', SD, 'Giám Đốc Siêu Thị'), U('ch', 'Phạm Em', CB, 'Nhân viên'),
  U('hr', 'Nhân Sự A', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true }), U('hr2', 'Nhân Sự B', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true }), U('ad', 'Quản Trị', 'IT', 'Nhân viên', { admin: true })];
const by = Object.fromEntries(users.map(u => [u.username, u])), CODE = Object.fromEntries(users.map((u, i) => [u.username, `BL${i + 1}`]));
const appData = { users, employeeProfiles: users.map(u => ({ employeeCode: CODE[u.username], username: u.username, status: 'ACTIVE', fullName: u.name })), depts: ['Marketing', 'Kế Toán', 'Nhân Sự', 'Ban Giám Đốc', 'IT'], stores: [SD, CB], jobTitles: ['Nhân viên', 'Trưởng phòng', 'Phó phòng'], storeJobTitles: [{ label: 'Giám Đốc Siêu Thị' }, { label: 'Cửa Hàng Trưởng' }, { label: 'Tổ trưởng' }], publicHolidays: [], shiftTemplates: [{ id: 1, shiftCode: 'S', startTime: '06:00', endTime: '14:00' }], formTemplates: {}, leavePolicy: { accrual: 'YEARLY' }, attendanceHoConfig: { startTime: '08:00', endTime: '17:30', standardHoursPerDay: 8 } };
const notes = [], nf = require.resolve('../lib/notifications');
require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (u, t, title) => { notes.push([[...u].sort().join(), title]); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: { hrProcesses: [], leaveRequests: [], leaveBalances: [], payrollPeriods: [], shiftRoster: [], attendanceRecords: [] } });
const col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
store.createForCollectionSerialized = async (c, key, fn) => { const rec = await fn(structuredClone(col[c])); rec.id = 1 + Math.max(0, ...col[c].map(r => r.id)); col[c].push(rec); return structuredClone(rec); };
store.getTrashItems = async () => [];
data.getAllAppData = async () => structuredClone(appData);
const table = require('./_overtimeStoreStub')([]);
const flow = require('../lib/attendanceFlow'), scope = require('../lib/recordViewScope');
const app = express(); app.use(express.json());
for (const [p, f] of [['create', 'create'], ['records', 'records'], ['attendance-flow', 'attendanceFlow'], ['attendance-board', 'attendanceBoard'], ['overtime', 'overtime'], ['annual-leave', 'annualLeave']]) app.use(`/api/${p}`, require(`../routes/${f}`));
let port; const api = async (u, method, url, body) => { w.user = by[u] || u; const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const DEPT = (depts, ...levels) => ({ depts, levels }), T = (...titles) => ({ titles }), N = (...usernames) => ({ usernames }), base = () => ({ deptRules: [{ id: 1, ...DEPT(['Marketing'], T('Trưởng phòng')) }], personRules: [{ id: 1, people: ['tp'], levels: [{ usernames: ['gd'] }] }] });
const ctx = (c = appData.attendanceFlow) => flow.context(c, users), chain = (u, c, x = ctx(c)) => flow.planOf(x.ix.byName.get(u), x).steps.filter(s => s.users.length).map(s => s.users.map(y => y.username).join('|')).join('>'), who = (u, c) => chain(u, c);
const leave = async (u, from, o = {}) => (await api(u, 'POST', '/create/leaveRequests', { leaveType: 'ANNUAL', fromDate: from, toDate: from, reason: 'việc nhà', ...o })).body.item;
const act = (u, id, a = 'approve', b = {}) => api(u, 'POST', `/records/leaveRequests/${id}/${a}`, b), lr = (id) => col.leaveRequests.find(r => r.id === id), used = (u) => col.leaveBalances.find(b => b.employeeCode === CODE[u]).usedDays;
const turn = (u) => scope.filterLeaveRequestsForUser(structuredClone(col.leaveRequests), by[u], appData).filter(r => r.myAction).map(r => [r.id, r.myAction]);
let ok = 0, bad = 0;
const test = async (n, fn) => {
  Object.assign(col, { leaveRequests: [], attendanceRecords: [], payrollPeriods: [], shiftRoster: [], leaveBalances: users.map((u, i) => ({ id: i + 1, employeeCode: CODE[u.username], year: 2027, totalDays: 12, usedDays: 0 })) }); table.rows = []; notes.length = 0; appData.attendanceFlow = base();
  try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 12).join('\n')}`); }
};
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Ai duyệt bước 1: theo người trước, rồi theo phòng, siêu thị theo chức danh (không phân biệt hoa thường); người duyệt không tự duyệt cho mình', async () => {
    assert.deepStrictEqual([who('nv'), who('pp'), who('tp'), who('st'), who('gs'), who('ch'), who('kt')], ['tp', 'tp', 'gd', 'gs', '', '', '']);
    assert.match(flow.planOf(by.gs, ctx()).reason, /chưa chọn ai duyệt cho mình/); assert.match(flow.planOf(by.ch, ctx()).reason, /Chưa có ai giữ chức danh/); assert.match(flow.planOf(by.kt, ctx()).reason, /Phòng chưa có cấu hình/);
    const both = { deptRules: [{ id: 1, ...DEPT(['Marketing'], T('Trưởng phòng', 'Phó phòng')) }] }; assert.deepStrictEqual([who('nv', both), who('tp', both)], ['tp|pp', ''], 'cấp phó không duyệt cho trưởng phòng');
    assert.deepStrictEqual(who('st', { deptRules: [{ id: 1, ...DEPT([SD], N('gd', 'kt')) }] }), 'gd|kt', 'siêu thị có dòng riêng');
  });
  await test('Người duyệt bị khoá tài khoản hoặc khoá module: không tính, phiếu chuyển Nhân Sự; bỏ tick mục con Duyệt Đơn, Lịch Trực/Ca vẫn duyệt được (v33.28); kiêm nhiệm chức danh đứng đầu được tính', async () => {
    const swap = (o) => users.map(u => (u.username === 'tp' ? { ...u, ...o } : u)), at = (list, u) => chain(u, null, flow.context(base(), list));
    assert.deepStrictEqual([at(swap({ active: false }), 'nv'), at(swap({ perms: { moduleAccess: { hrAttendance: false } } }), 'nv'), at(swap({ jobTitle: 'Chuyên viên' }), 'nv'), at(swap({ perms: { moduleAccess: { hrAttendanceApproveTab: false, hrAttendanceRosterTab: false } } }), 'nv'), at(swap({ moduleAccessClosed: true, perms: { moduleAccess: { hr: true, hrAttendance: true } } }), 'nv')], ['', '', '', 'tp', 'tp']);
    const plus = users.map(u => (u.username === 'gs' ? { ...u, secondaryPositions: [{ dept: CB, jobTitle: 'Cửa Hàng Trưởng' }] } : u)); assert.strictEqual(at(plus, 'ch'), 'gs');
  });
  await test('Nghỉ phép hai bước: quản lý duyệt chưa trừ phép, chưa ghi công; Nhân Sự duyệt mới xong; báo đúng người từng bước', async () => {
    const r = await leave('nv', '2027-03-22', { approval: { step1: false, step2: false }, status: 'APPROVED' });
    assert.deepStrictEqual([r.status, r.approval, r.waitingFor, r.waitingUsernames], ['PENDING', { step1: true, step2: true, passed: [] }, 'Lê Thu Hà', ['tp']], 'bước duyệt do máy chủ ghi'); assert.deepStrictEqual(notes[0][0], 'tp');
    assert.deepStrictEqual([turn('tp'), turn('hr'), turn('pp'), turn('gd')], [[[r.id, 'TURN']], [[r.id, 'SUBSTITUTE']], [], []]);
    for (const u of ['nv', 'pp', 'gd', 'ad']) assert.strictEqual((await act(u, r.id)).status, 403, u);
    const one = await act('tp', r.id); assert.deepStrictEqual([one.status, one.body.nextStep, one.body.item.status, one.body.item.waitingFor, lr(r.id).approval.log[0].name, used('nv'), col.attendanceRecords.length], [200, true, 'PENDING', 'Nhân Sự', 'Lê Thu Hà', 0, 0]);
    assert.strictEqual(notes.at(-1)[0], 'hr,hr2'); assert.strictEqual((await act('tp', r.id)).status, 403, 'không duyệt hai lần'); assert.deepStrictEqual([turn('tp'), turn('hr')], [[], [[r.id, 'TURN']]]);
    assert.strictEqual(scope.canViewLeaveRequest(by.tp, lr(r.id), appData), true, 'người đã duyệt vẫn xem được');
    const two = await act('hr', r.id); assert.deepStrictEqual([two.status, two.body.nextStep, lr(r.id).status, lr(r.id).approverUsername, used('nv'), col.attendanceRecords[0].recordType], [200, undefined, 'APPROVED', 'hr', 1, 'LEAVE_PAID']); assert.strictEqual(notes.at(-1)[0], 'nv');
  });
  await test('Phó phòng tách riêng cho người khác duyệt: trưởng phòng không thấy, không duyệt được phiếu của phó phòng; nhân viên khác trong phòng vẫn do trưởng phòng', async () => {
    appData.attendanceFlow.personRules.push({ id: 2, people: ['pp'], levels: [{ usernames: ['gd'] }] }); const p = await leave('pp', '2027-03-22'), n = await leave('nv', '2027-03-22'); assert.strictEqual(p.waitingFor, 'Nguyễn Hải Nam');
    assert.deepStrictEqual([turn('tp'), turn('gd')], [[[n.id, 'TURN']], [[p.id, 'TURN']]]); assert.strictEqual(scope.canViewLeaveRequest(by.tp, lr(p.id), appData), false); assert.strictEqual((await act('tp', p.id)).status, 403); assert.strictEqual((await act('gd', p.id)).status, 200);
    const o = (await api('pp', 'POST', '/overtime', { workDate: '2027-03-16', startTime: '18:00', endTime: '20:00', wish: 'PAY', content: 'x' })).body.item; assert.strictEqual((await api('tp', 'POST', `/overtime/${o.id}/decide`, { approve: true })).status, 403); assert.strictEqual((await api('gd', 'POST', `/overtime/${o.id}/decide`, { approve: true })).status, 200);
  });
  await test('Từ chối ở bước 1 hoặc bước 2 đều kết thúc phiếu; huỷ giữa chừng thì không duyệt tiếp được', async () => {
    const a = await leave('nv', '2027-03-22'); assert.strictEqual((await act('tp', a.id, 'reject', { reason: 'bận' })).status, 200); assert.strictEqual(lr(a.id).status, 'REJECTED');
    const b = await leave('nv', '2027-03-23'); await act('tp', b.id); assert.strictEqual((await act('tp', b.id, 'reject', { reason: 'x' })).status, 403); assert.strictEqual((await act('hr', b.id, 'reject', { reason: 'x' })).status, 200);
    const c = await leave('nv', '2027-03-24'); await act('tp', c.id); assert.strictEqual((await act('nv', c.id, 'cancel')).status, 200); assert.notStrictEqual((await act('hr', c.id)).status, 200); assert.strictEqual(used('nv'), 0);
  });
  await test('Bật/tắt bước: tắt bước 2 thì quản lý duyệt là xong; tắt bước 1 thì Nhân Sự duyệt ngay; phiếu nộp trước khi đổi giữ các bước cũ', async () => {
    const old = await leave('nv', '2027-03-22'); appData.attendanceFlow.steps = { LEAVE: { step1: true, step2: false } }; const a = await leave('nv', '2027-03-23');
    await act('tp', a.id); assert.strictEqual(lr(a.id).status, 'APPROVED'); await act('tp', old.id); assert.strictEqual(lr(old.id).status, 'PENDING');
    appData.attendanceFlow.steps = { LEAVE: { step1: false, step2: true } }; const b = await leave('nv', '2027-03-24'); assert.deepStrictEqual([b.waitingFor, turn('tp')], ['Nhân Sự', []]); await act('hr', b.id); assert.strictEqual(lr(b.id).status, 'APPROVED');
    assert.deepStrictEqual(flow.resolveConfig({ steps: { LEAVE: { step1: false, step2: false } } }).steps.LEAVE, { step1: false, step2: true }, 'không bao giờ tắt cả hai');
  });
  await test('Nhân Sự duyệt thay lúc quản lý vắng: xong luôn; tắt duyệt thay thì phải chờ quản lý', async () => {
    const a = await leave('nv', '2027-03-22'); assert.strictEqual((await act('hr', a.id)).status, 200); assert.strictEqual(lr(a.id).status, 'APPROVED'); assert.strictEqual(used('nv'), 1);
    appData.attendanceFlow.hrSubstitute = false; const b = await leave('nv', '2027-03-23'); assert.strictEqual((await act('hr', b.id)).status, 403); await act('tp', b.id); assert.strictEqual((await act('hr', b.id)).status, 200);
  });
  await test('Phiếu của Nhân Sự: người khác trong Nhân Sự duyệt; Nhân Sự duy nhất thì quản lý duyệt là xong, không treo', async () => {
    appData.attendanceFlow.personRules.push({ id: 2, people: ['hr'], levels: [{ usernames: ['gd'] }] }); const a = await leave('hr', '2027-03-22'); await act('gd', a.id); assert.strictEqual((await act('hr', a.id)).status, 403); assert.strictEqual((await act('hr2', a.id)).status, 200);
    by.hr2.active = false; const b = await leave('hr', '2027-03-23'); const d = await act('gd', b.id); by.hr2.active = true; assert.deepStrictEqual([d.status, lr(b.id).status], [200, 'APPROVED']);
    appData.attendanceFlow.personRules.push({ id: 3, people: ['kt'], levels: [{ usernames: ['hr'] }] }); const c = await leave('kt', '2027-03-23'); await act('hr', c.id); assert.strictEqual(lr(c.id).status, 'APPROVED', 'người duyệt bước 1 là Nhân Sự: không phải bấm hai lần');
  });
  await test('Đơn nghỉ nộp trước bản này (không có approval): người trong quy trình hoặc Nhân Sự duyệt một lần là xong; quyền Duyệt Đơn Nghỉ Phép cũ không còn tác dụng', async () => {
    col.leaveRequests.push({ id: 50, employeeCode: 'BL1', leaveType: 'ANNUAL', fromDate: '2027-03-22', toDate: '2027-03-22', daysCount: 1, status: 'PENDING', workModel: 'OFFICE_HOURS' });
    by.nv.managerUsername = 'pp'; by.pp.perms.hrLeaveApprove = true; try { assert.strictEqual((await act('pp', 50)).status, 403); assert.deepStrictEqual([scope.canViewLeaveRequest(by.pp, lr(50), appData), scope.canViewLeaveRequest(by.tp, lr(50), appData)], [false, true]); assert.strictEqual((await act('tp', 50)).status, 200); assert.strictEqual(lr(50).status, 'APPROVED'); } finally { delete by.nv.managerUsername; delete by.pp.perms.hrLeaveApprove; }
  });
  await test('Giải trình hai bước: bước 1 chưa sửa giờ công; nhân viên sửa lại thì duyệt lại từ bước 1; Nhân Sự duyệt mới đủ công', async () => {
    col.attendanceRecords.push({ id: 1, employeeCode: 'BL1', workDate: '2027-03-12', recordType: 'WORK', workModel: 'OFFICE_HOURS', checkInTime: new Date(2027, 2, 12, 7, 55).toISOString(), checkOutTime: null }); appData.attendanceSyncState = { dataDays: ['2027-03-12'] };
    const send = () => api('nv', 'POST', '/attendance-board/explain', { workDate: '2027-03-12', type: 'FORGOT', reason: 'quên', timeIn: '07:55', timeOut: '17:35' }), dec = (u, approve = true) => api(u, 'POST', '/attendance-board/decide', { employeeCode: 'BL1', workDate: '2027-03-12', approve, reason: 'x' }), rec = () => col.attendanceRecords[0], pend = async (u) => (await api(u, 'GET', '/attendance-board/pending')).body.rows.map(r => r.myAction);
    assert.strictEqual((await send()).status, 200); assert.deepStrictEqual([await pend('tp'), await pend('hr'), await pend('pp')], [['TURN'], ['SUBSTITUTE'], []]); assert.strictEqual((await dec('pp')).status, 403);
    const one = await dec('tp'); assert.deepStrictEqual([one.body.nextStep, rec().explain.status, rec().checkOutTime], [true, 'PENDING', null]); assert.strictEqual((await dec('tp')).status, 409);
    const mine = (await api('nv', 'GET', '/attendance-board/self?from=2027-03-12&to=2027-03-12')).body.rows[0]; assert.strictEqual(mine.waitingFor, 'Nhân Sự');
    await send(); assert.strictEqual(rec().explain.approval.passed.length, 0); assert.deepStrictEqual(await pend('tp'), ['TURN']); await dec('tp'); assert.deepStrictEqual(await pend('hr'), ['TURN']); assert.strictEqual((await dec('hr')).status, 200); assert.strictEqual(rec().explain.status, 'APPROVED'); assert(rec().checkOutTime);
  });
  await test('Làm thêm: bước 1 theo quy trình, Nhân Sự chốt; tắt bước 1 thì vào thẳng danh sách chốt; Nhân Sự duyệt thay được', async () => {
    const reg = (d) => ({ workDate: d, startTime: '18:00', endTime: '20:00', wish: 'PAY', content: 'kiểm kê' }), a = (await api('st', 'POST', '/overtime', reg('2027-03-16'))).body.item; assert.deepStrictEqual([a.status, a.managerName], ['PENDING', 'Trần Văn Giang']); assert.strictEqual(notes[0][0], 'gs');
    assert.deepStrictEqual([(await api('gs', 'GET', '/overtime/pending')).body.rows[0].myAction, (await api('hr', 'GET', '/overtime/pending')).body.rows[0].myAction, (await api('tp', 'GET', '/overtime/pending')).body.rows.length], ['TURN', 'SUBSTITUTE', 0]);
    assert.strictEqual((await api('tp', 'POST', `/overtime/${a.id}/decide`, { approve: true })).status, 403); assert.strictEqual((await api('gs', 'POST', `/overtime/${a.id}/decide`, { approve: true })).body.item.status, 'APPROVED');
    const b = (await api('st', 'POST', '/overtime', reg('2027-03-17'))).body.item; assert.strictEqual((await api('hr', 'POST', `/overtime/${b.id}/decide`, { approve: true })).status, 200);
    appData.attendanceFlow.steps = { OVERTIME: { step1: false } }; const c = (await api('st', 'POST', '/overtime', reg('2027-03-18'))).body.item; assert.strictEqual(c.status, 'APPROVED');
  });
  await test('Nhiều bước quản lý: lần lượt từng bước rồi mới tới Nhân Sự; phiếu gửi từ trước bỏ qua bước không còn người; người duyệt nằm trong chuỗi thì phiếu của họ bắt đầu từ bước sau', async () => {
    appData.attendanceFlow = { deptRules: [{ id: 1, ...DEPT(['Marketing'], T('Phó phòng'), T('Trưởng phòng'), T('Chức danh trống'), N('gd')) }] }; assert.deepStrictEqual(['nv', 'pp', 'tp'].map(u => chain(u)), ['pp>tp>gd', 'tp>gd', 'gd']);
    const full = appData.attendanceFlow.deptRules[0].levels; assert.strictEqual(await leave('nv', '2027-03-22'), undefined, 'bước 3 chưa có ai: chặn gửi'); full[2].titles = ['Trưởng phòng']; const r = await leave('nv', '2027-03-22'), seen = []; full[2].titles = ['Chức danh trống']; assert.strictEqual((await act('tp', r.id)).status, 403, 'chưa tới lượt'); for (const u of ['pp', 'tp', 'gd', 'hr']) { const d = await act(u, r.id); assert.strictEqual(d.status, 200, u); seen.push([d.body.item.status, d.body.item.waitingFor || '', used('nv')]); }
    assert.deepStrictEqual(seen, [['PENDING', 'Lê Thu Hà', 0], ['PENDING', 'Nguyễn Hải Nam', 0], ['PENDING', 'Nhân Sự', 0], ['APPROVED', '', 1]]); assert.deepStrictEqual(lr(r.id).approval.log.map(x => x.step), [1, 2, 4, null]);
    full.splice(2, 1); const s2 = await leave('nv', '2027-03-23'); await act('hr', s2.id); assert.strictEqual(lr(s2.id).status, 'PENDING', 'Nhân Sự duyệt thay chỉ qua bước đang chờ'); assert.deepStrictEqual(turn('tp'), [[s2.id, 'TURN']]); await act('tp', s2.id, 'reject', { reason: 'x' }); assert.strictEqual(lr(s2.id).status, 'REJECTED');
    appData.attendanceFlow.deptRules[0].levels = [N('tp'), N('tp', 'gd'), N('gd')]; const s3 = await leave('nv', '2027-03-24'); await act('tp', s3.id); assert.deepStrictEqual(turn('gd'), [[s3.id, 'TURN']], 'cùng người ở hai bước liền nhau: bấm một lần'); await act('gd', s3.id); assert.deepStrictEqual(turn('hr'), [[s3.id, 'TURN']]);
    appData.attendanceFlow.deptRules[0].levels = [N('tp'), N('gd')]; const o = (await api('nv', 'POST', '/overtime', { workDate: '2027-03-16', startTime: '18:00', endTime: '20:00', wish: 'PAY', content: 'x' })).body.item; const d1 = await api('tp', 'POST', `/overtime/${o.id}/decide`, { approve: true }); assert.deepStrictEqual([d1.body.item.status, d1.body.item.managerName], ['PENDING', 'Nguyễn Hải Nam']); assert.strictEqual((await api('tp', 'POST', `/overtime/${o.id}/decide`, { approve: true })).status, 403); assert.strictEqual((await api('gd', 'POST', `/overtime/${o.id}/decide`, { approve: true })).body.item.status, 'APPROVED');
  });
  await test('Đổi ca: Nhân Sự tắt mục Quản Lý vẫn là người duyệt thì phải thấy yêu cầu đang chờ; người ngoài quy trình thì không', async () => {
    const item = { id: 5, status: 'PENDING', creator: 'gs', requesterEmployeeCode: CODE.gs, targetEmployeeCode: CODE.st, requesterRosterId: 1 }, data = { ...appData, shiftRoster: [{ id: 1, storeCode: SD }] }, see = (u, o = {}) => scope.filterShiftSwapRequestsForUser([{ ...item, ...o }], u, data).map(x => x.canDecide ?? 'xem').join();
    const hr = { ...by.hr, perms: { hrAttendanceManage: true, moduleAccess: { hrAttendanceManageTab: false, hrAttendanceRosterTab: false } } }; assert.ok(flow.swapApprovers(by.gs, 'st', ctx()).includes('hr'));
    assert.deepStrictEqual([see(hr), see(hr, { status: 'APPROVED', approverUsername: 'hr2' }), see(hr, { status: 'APPROVED', approverUsername: 'hr' }), see({ ...by.tp, perms: { hrShiftSwapApprove: true } })], ['true', '', 'xem', '']);
  });
  await test('Quyền xem: trưởng phòng có quyền Duyệt nghỉ phép kiểu cũ vẫn không đọc được phiếu của người đã tách riêng; khoá module thì gọi thẳng API cũng không duyệt được', async () => {
    appData.attendanceFlow.personRules.push({ id: 2, people: ['pp'], levels: [N('gd')] }); by.pp.managerUsername = 'tp'; by.tp.perms.hrLeaveApprove = true; const p = await leave('pp', '2027-03-22', { waitingFor: 'giả', note: 'giả', employeeName: 'giả' });
    try { assert.strictEqual(scope.canViewLeaveRequest(by.tp, lr(p.id), appData), false); assert.strictEqual(scope.filterLeaveRequestsForUser(structuredClone(col.leaveRequests), by.tp, appData).length, 0); } finally { delete by.pp.managerUsername; delete by.tp.perms.hrLeaveApprove; }
    assert.deepStrictEqual([lr(p.id).waitingFor, lr(p.id).note, lr(p.id).employeeName], [undefined, undefined, undefined]); by.hr2.perms.moduleAccess = { hrAttendance: false }; try { assert.strictEqual((await act('hr2', p.id)).status, 403); } finally { delete by.hr2.perms.moduleAccess; }
  });
  await test('Không để phiếu treo: Nhân Sự duy nhất mà chưa có quản lý duyệt thì báo ngay lúc nộp; hết Nhân Sự giữa chừng thì người duyệt cuối hoàn tất', async () => {
    by.hr2.active = false; try { const r = await api('hr', 'POST', '/create/leaveRequests', { leaveType: 'ANNUAL', fromDate: '2027-03-22', toDate: '2027-03-22', reason: 'x' }); assert.strictEqual(r.status, 409); assert.match(r.body.error, /Chưa có ai duyệt được/); } finally { by.hr2.active = true; }
    const a = await leave('nv', '2027-03-22'); await act('tp', a.id); by.hr.active = by.hr2.active = false; try { assert.deepStrictEqual(turn('tp'), [[a.id, 'TURN']]); assert.strictEqual((await act('tp', a.id)).status, 200); assert.strictEqual(lr(a.id).status, 'APPROVED'); } finally { by.hr.active = by.hr2.active = true; }
  });
  await test('Lỗi giữa chừng: đơn vẫn đúng trạng thái, lượt chạy sau làm nốt; không trừ hay hoàn phép hai lần', async () => {
    const { retryLeaveEffects } = require('../jobs/leaveEffectsRetry'), a = await leave('nv', '2027-03-22'); await act('tp', a.id); w.failWrite = (r) => r.recordType === 'LEAVE_PAID'; const d = await act('hr', a.id); assert.deepStrictEqual([d.status, lr(a.id).status, lr(a.id).effects, col.attendanceRecords.length, used('nv')], [200, 'APPROVED', true, 0, 1]);
    w.failWrite = null; assert.strictEqual(await retryLeaveEffects(), 1); assert.deepStrictEqual([lr(a.id).effects, col.attendanceRecords.length, used('nv')], [undefined, 1, 1]); assert.strictEqual(await retryLeaveEffects(), 0);
    let n = 0; w.beforeLock = (c) => { if (c === 'leaveBalances' && n++ === 0) throw new Error('mất kết nối'); }; assert.strictEqual((await act('nv', a.id, 'cancel')).status, 200); assert.deepStrictEqual([lr(a.id).status, used('nv')], ['CANCELLED', 1]); w.beforeLock = null; await retryLeaveEffects(); assert.deepStrictEqual([used('nv'), col.attendanceRecords[0].recordType, lr(a.id).effects], [0, 'WORK', undefined]);
    lr(a.id).effects = true; await retryLeaveEffects(); assert.strictEqual(used('nv'), 0, 'chạy lại không hoàn lần hai'); const b = await leave('nv', '2027-03-23'); await act('tp', b.id); w.beforeLock = (c) => { if (c === 'leaveRequests') throw new Error('mất kết nối'); }; await act('hr', b.id); w.beforeLock = null; assert.deepStrictEqual([lr(b.id).status, used('nv')], ['PENDING', 0]); await act('hr', b.id); assert.deepStrictEqual([lr(b.id).status, used('nv')], ['APPROVED', 1]);
  });
  await test('Trừ phép xong mà mất kết nối: từ chối hoặc huỷ đơn chờ thì phép được trả lại; nhân viên nghỉ việc cũng vậy; chưa có quỹ lúc duyệt thì huỷ không hoàn khống', async () => {
    const broken = async (day) => { const a = await leave('nv', day); await act('tp', a.id); let n = 0; w.beforeLock = (c) => { if (c === 'leaveRequests' || (c === 'leaveBalances' && n++)) throw new Error('mất kết nối'); }; await act('hr', a.id); w.beforeLock = null; assert.strictEqual(lr(a.id).status, 'PENDING'); return a; };
    const a = await broken('2027-03-22'); assert.strictEqual(used('nv'), 1); await act('hr', a.id, 'reject', { reason: 'x' }); assert.deepStrictEqual([lr(a.id).status, used('nv'), lr(a.id).effects], ['REJECTED', 0, undefined]);
    const b = await broken('2027-03-23'); await act('nv', b.id, 'cancel'); assert.deepStrictEqual([lr(b.id).status, used('nv')], ['CANCELLED', 0]); const c = await leave('nv', '2027-03-24'); await act('nv', c.id, 'cancel'); assert.strictEqual(used('nv'), 0);
    const d = await leave('nv', '2027-03-25'), bal = col.leaveBalances; await act('tp', d.id); col.leaveBalances = []; await act('hr', d.id); col.leaveBalances = bal; bal.find(x => x.employeeCode === CODE.nv).usedDays = 3; await act('nv', d.id, 'cancel'); assert.deepStrictEqual([lr(d.id).status, used('nv')], ['CANCELLED', 3]);
    const old = { id: 77, employeeCode: CODE.nv, leaveType: 'ANNUAL', fromDate: '2027-03-29', toDate: '2027-03-29', daysCount: 1, status: 'APPROVED', workModel: 'OFFICE_HOURS' }; col.leaveRequests.push(old); await act('nv', 77, 'cancel'); assert.strictEqual(used('nv'), 2, 'đơn duyệt trước bản này vẫn được hoàn');
  });
  await test('Đơn vừa huỷ chưa trả xong ngày công thì chưa cho nộp đơn mới trùng ngày', async () => {
    const a = await leave('nv', '2027-03-22', { leaveType: 'UNPAID' }); await act('tp', a.id); await act('hr', a.id); assert.strictEqual(col.attendanceRecords[0].recordType, 'LEAVE_UNPAID'); w.beforeLock = (c) => { if (c === 'attendanceRecords') throw new Error('mất kết nối'); }; await act('nv', a.id, 'cancel'); w.beforeLock = null; assert.deepStrictEqual([lr(a.id).status, lr(a.id).effects], ['CANCELLED', true]);
    const again = () => api('nv', 'POST', '/create/leaveRequests', { leaveType: 'UNPAID', fromDate: '2027-03-22', toDate: '2027-03-22', reason: 'x' }); assert.match((await again()).body.error, /10 phút/); await require('../jobs/leaveEffectsRetry').retryLeaveEffects(); assert.strictEqual((await again()).status < 300, true);
  });
  await test('Đổi cấu hình khi phiếu đang giữa chừng: xoá bước đã duyệt, chèn bước, sửa người của bước, tách người sang dòng riêng đều không bỏ sót người duyệt', async () => {
    const C = (levels, people) => ({ deptRules: [{ id: 1, depts: ['Marketing'], levels }], personRules: people || [] }), L = (id, ...u) => ({ id, usernames: u }), a = L('a', 'tp'), b = L('b', 'gd'), k = L('c', 'kt'), nx = (cfg, passed, u = 'nv') => flow.waiting(by[u], { step1: true, step2: true, passed }, ctx(cfg)).usernames.join('|');
    assert.strictEqual(nx(C([a, b, k]), ['a']), 'gd'); assert.strictEqual(nx(C([b, k]), ['a']), 'gd', 'xoá bước đã duyệt'); assert.strictEqual(nx(C([b]), ['a']), 'gd'); assert.strictEqual(nx(C([L('p', 'pp'), a, b, k]), ['a']), 'gd', 'chèn lên đầu: không bắt tp duyệt lại'); assert.strictEqual(nx(C([L('a', 'pp'), b]), ['a']), 'gd', 'sửa người của bước đã xong');
    assert.strictEqual(nx(C([a], [{ id: 1, people: ['pp'], levels: [L('z', 'gd')] }]), ['a'], 'pp'), 'gd', 'tách sang dòng riêng');
    let c = flow.saveRule(flow.resolveConfig(C([a, b])), 'DEPT', { depts: ['Marketing'], levels: [{ id: '', titles: [], usernames: ['pp'] }, { id: 'b', titles: [], usernames: ['kt'] }, { id: 'b', titles: [], usernames: ['gd'] }] }, 1); const ids = c.deptRules[0].levels.map(l => l.id); assert.strictEqual(ids[1], 'b'); assert.strictEqual(new Set(ids).size, 3, 'id không trùng');
    appData.attendanceFlow = C([a, L('b', 'kt')]); by.kt.active = false; try { const m = (await api('hr', 'GET', '/attendance-flow')).body.missing.find(x => x.dept === 'Marketing'); assert.match(m.reason, /Bước 2 chưa có ai/); } finally { by.kt.active = true; }
    const both = await api('hr', 'POST', '/attendance-flow/rules', { type: 'DEPT', depts: ['Marketing'], levels: [{ titles: ['Trưởng phòng'], usernames: ['gd'] }] }); assert.strictEqual(both.status, 400);
  });
  await test('Chạy bù ngày công cho đơn đã duyệt trước đây: chỉ thêm ngày trống, bỏ qua kỳ đã chốt và ngày có chấm công, chạy lại không thêm nữa', async () => {
    const { fillMissingDays } = require('../lib/leaveEffects'), old = { id: 5, employeeCode: CODE.nv, leaveType: 'UNPAID', fromDate: '2027-03-22', toDate: '2027-03-25', daysCount: 4, status: 'APPROVED', workModel: 'OFFICE_HOURS' }; col.attendanceRecords = [{ id: 1, employeeCode: CODE.nv, workDate: '2027-03-23', recordType: 'WORK', checkInTime: 'x' }];
    const o = { publicHolidays: [], isLocked: (d) => d === '2027-03-22' }; assert.deepStrictEqual(await fillMissingDays(old, { ...o, apply: false }), { added: ['2027-03-24', '2027-03-25'], locked: ['2027-03-22'], busy: ['2027-03-23'], blank: [] }); assert.strictEqual(col.attendanceRecords.length, 1);
    await fillMissingDays(old, { ...o, apply: true }); assert.deepStrictEqual(col.attendanceRecords.map(r => [r.workDate, r.recordType]), [['2027-03-23', 'WORK'], ['2027-03-24', 'LEAVE_UNPAID'], ['2027-03-25', 'LEAVE_UNPAID']]); assert.strictEqual((await fillMissingDays(old, { ...o, apply: true })).added.length, 0);
    const P = (id, periodMonth, status) => ({ id, periodName: `Kỳ ${periodMonth}`, periodYear: 2027, periodMonth, status }), span = { ...old, fromDate: '2027-03-30', toDate: '2027-04-02' }; col.leaveRequests = [span, { ...span, id: 6, status: 'CANCELLED' }]; col.attendanceRecords = [{ id: 1, employeeCode: CODE.nv, workDate: '2027-04-02', recordType: 'WORK' }]; col.payrollPeriods = [P(1, 3, 'PENDING_APPROVAL'), P(2, 4, 'DRAFT')];
    const { main } = require('../scripts/backfill-leave-attendance'), out = [], real = console.log, argv = process.argv; const go = async (...a) => { out.length = 0; process.argv = ['node', 'x', ...a]; console.log = (t) => out.push(t); try { return await main(); } finally { console.log = real; process.argv = argv; } };
    assert.strictEqual(await go(), 0); assert.strictEqual(col.attendanceRecords.length, 1, 'chỉ xem thì không ghi'); await go('--apply'); assert.deepStrictEqual(col.attendanceRecords.map(r => r.workDate), ['2027-04-02', '2027-04-01']); const t = out.join('\n'); assert.match(t, /PHẢI bấm Tính Lương lại: Kỳ 4/); assert.match(t, /bản ghi trống, cần xem tay: 02\/04\/2027/); assert.match(t, /Không đụng: 2 ngày/);
  });
  await test('Ngày nghỉ phải là ngày có thật, đúng định dạng', async () => {
    for (const [leaveType, d] of [['SICK', '2027-3-22'], ['SICK', '2027-03-22T00:00'], ['ANNUAL', '2027-02-30'], ['HOURLY', '2027']]) assert.strictEqual((await api('nv', 'POST', '/create/leaveRequests', { leaveType, fromDate: d, toDate: d, startTime: '08:00', endTime: '10:00', reason: 'x' })).status, 400, d);
  });
  await test('Màn cấu hình: chỉ Quản Lý Công/Phép; lưu bước; thêm phòng/người chọn nhiều, nhiều bước; mỗi người, mỗi phòng một dòng', async () => {
    for (const u of ['nv', 'tp']) assert.strictEqual((await api(u, 'GET', '/attendance-flow')).status, 403); const g = (await api('hr', 'GET', '/attendance-flow')).body; assert.deepStrictEqual(g.holders[1], [[{ dept: 'Marketing', names: ['Lê Thu Hà'] }]]);
    assert.deepStrictEqual(g.missing.map(m => [m.dept, m.people.length]).sort(), [['Ban Giám Đốc', 1], ['Kế Toán', 1], ['Nhân Sự', 2], ['IT', 1], [SD, 1], [CB, 1]].sort());
    const main = (o) => api('hr', 'PUT', '/attendance-flow/main', { steps: { LEAVE: { step1: true, step2: true }, EXPLAIN: { step1: true, step2: false }, OVERTIME: { step1: true } }, hrSubstitute: false, ...o }); assert.strictEqual((await main({ steps: { LEAVE: { step1: false, step2: false }, EXPLAIN: { step1: true, step2: true }, OVERTIME: { step1: true } } })).status, 400);
    const m = (await main({})).body.config; assert.deepStrictEqual([m.steps.EXPLAIN.step2, m.hrSubstitute, m.deptRules.length], [false, false, 1], 'không mất dòng theo phòng');
    const rule = (o) => api('hr', 'POST', '/attendance-flow/rules', o); let c = (await rule({ type: 'DEPT', depts: ['Marketing', 'Kế Toán'], levels: [T('Trưởng phòng'), N('gd', 'kt')] })).body.config; assert.deepStrictEqual(c.deptRules.map(r => [r.depts, r.levels.length]), [[['Marketing', 'Kế Toán'], 2]], 'phòng chuyển sang dòng mới, dòng cũ trống thì bỏ');
    c = (await rule({ type: 'STORE', levels: [T('Giám Đốc Siêu Thị'), N('gd')] })).body.config; assert.strictEqual(c.storeLevels.length, 2); assert.strictEqual(chain('st'), 'gs>gd'); assert.strictEqual(chain('gs'), 'gd', 'giám đốc siêu thị: bước sau duyệt');
    c = (await rule({ type: 'PERSON', people: ['tp', 'gs', 'kt'], levels: [N('gd')] })).body.config; c = (await rule({ type: 'PERSON', id: c.personRules[0].id, people: ['tp'], levels: [N('gd', 'hr')] })).body.config; assert.deepStrictEqual(c.personRules.map(r => [r.people, r.levels[0].usernames]), [[['tp'], ['gd', 'hr']]]);
    for (const [o, re] of [[{ type: 'PERSON', people: ['tp'], levels: [N('gd'), N('tp')] }, /Bước 2.*tự duyệt/], [{ type: 'PERSON', people: [], levels: [N('gd')] }, /chọn/], [{ type: 'PERSON', people: ['lạ'], levels: [N('gd')] }, /không còn/], [{ type: 'DEPT', depts: ['Marketing'], levels: [T('Trưởng phòng'), {}] }, /Bước 2: vui lòng chọn/], [{ type: 'DEPT', depts: ['Marketing'], levels: [] }, /ít nhất một/], [{ type: 'STORE', levels: Array(7).fill(N('gd')) }, /Tối đa 6/], [{ type: 'PERSON', id: 99, people: ['tp'], levels: [N('gd')] }, /vừa bị xoá/]]) { const r = await rule(o); assert(r.status >= 400 && re.test(r.body.error), r.body.error); }
    const chk = (await api('ad', 'GET', '/attendance-flow/check?username=nv')).body; assert.deepStrictEqual(chk.kinds[0].chain.map(x => x.names.length), [1, 2, 1]); by.gd.active = false; by.hr.active = false; try { const z = (await api('hr2', 'GET', '/attendance-flow')).body.missing.find(x => x.people.some(q => q.username === 'tp')); assert.strictEqual(z.ruleId, c.personRules[0].id, 'mở đúng dòng theo người'); } finally { by.gd.active = by.hr.active = true; }
    c = (await api('hr', 'POST', '/attendance-flow/rules/delete', { type: 'PERSON', id: c.personRules[0].id })).body.config; assert.strictEqual(c.personRules.length, 0); assert(w.logs.some(l => l.actionType === 'FLOW_RULE_SAVE'));
  });
  await test('Tab Duyệt Đơn và nút Xem Quy Trình: đúng người; đổi tên phòng, chức danh, tài khoản thì cấu hình đổi theo', async () => {
    assert.deepStrictEqual(users.filter(u => flow.isApprover(u, ctx())).map(u => u.username), ['tp', 'gd', 'gs', 'hr', 'hr2']); assert.deepStrictEqual((await api('nv', 'GET', '/annual-leave/approvers')).body, { chain: ['Lê Thu Hà', 'Nhân Sự'], usernames: ['tp'] });
    const c = base(); assert.deepStrictEqual(flow.renameInConfig(c, 'dept', 'Marketing', 'MKT').deptRules[0].depts, ['MKT']); const j = flow.renameInConfig(flow.renameInConfig(c, 'jobTitle', 'Trưởng phòng', 'TP'), 'jobTitle', 'Giám Đốc Siêu Thị', 'GĐST'); assert.deepStrictEqual([j.deptRules[0].levels[0].titles, j.storeLevels[0].titles], [['TP'], ['GĐST', 'Cửa hàng trưởng']]);
    assert.deepStrictEqual(flow.renameInConfig(c, 'username', 'gd', 'gd9').personRules[0].levels[0].usernames, ['gd9']); assert.strictEqual(flow.renameInConfig(c, 'username', 'tp', null).personRules.length, 0); const del = flow.renameInConfig(c, 'username', 'gd', null); assert.deepStrictEqual(del.personRules[0].levels[0].usernames, ['(đã xoá)'], 'cấp lại tên đăng nhập cũ cho người mới không thừa kế quyền duyệt'); assert.strictEqual(chain('tp', del), '');
    const cat = require('../lib/catalogRename'); delete appData.attendanceFlow;
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); server.close(); process.exit(bad ? 1 : 0);
})();
