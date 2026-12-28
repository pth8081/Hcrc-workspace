// tests/test-request-info.js — v33.05: Yêu Cầu Bổ Sung và Từ Chối ở mọi bước duyệt của Công & Phép (quản lý và Nhân Sự): đơn nghỉ, làm thêm, đổi ca, giải trình công. Route THẬT, CSDL giả.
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
  const info = (u, base, id, comment) => api(u, 'POST', `${base}/${id}/request-info`, { comment }), reply = (u, base, id, answer) => api(u, 'POST', `${base}/${id}/supplement`, { answer }), L = '/records/leaveRequests', W = '/records/shiftSwapRequests';
  await test('Đơn nghỉ: quản lý rồi Nhân Sự đều yêu cầu bổ sung được; đơn vẫn chờ đúng bước; nhân viên trả lời thì báo lại người hỏi', async () => {
    const r = await leave('nv', '2027-03-22'); for (const [u, code] of [['nv', 403], ['pp', 403], ['kt', 403]]) assert.strictEqual((await info(u, L, r.id, 'x')).status, code, u); assert.strictEqual((await info('tp', L, r.id, '  ')).status, 400, 'phải ghi cần gì');
    const a = await info('tp', L, r.id, 'Nghỉ việc gì?'); assert.strictEqual(a.status, 200); assert.deepStrictEqual([lr(r.id).status, a.body.item.waitingFor, notes.at(-1)[0]], ['PENDING', 'Lê Thu Hà', 'nv']); assert.match(notes.at(-1)[1], /Nghỉ việc gì/); assert.strictEqual((await info('tp', L, r.id, 'nữa')).status, 409, 'chưa trả lời thì không hỏi chồng');
    assert.strictEqual((await reply('pp', L, r.id, 'x')).status, 403); assert.strictEqual((await reply('nv', L, r.id, '')).status, 400); assert.strictEqual((await reply('nv', L, r.id, 'Đưa con đi khám')).status, 200); assert.strictEqual(notes.at(-1)[0], 'tp'); assert.strictEqual((await reply('nv', L, r.id, 'x')).status, 409);
    assert.strictEqual((await act('tp', r.id)).status, 200); assert.strictEqual((await info('tp', L, r.id, 'x')).status, 403, 'đã qua bước của quản lý'); assert.strictEqual((await info('hr', L, r.id, 'Bổ sung giấy khám')).status, 200); assert.strictEqual((await reply('nv', L, r.id, 'Đã nộp')).status, 200); assert.strictEqual(notes.at(-1)[0], 'hr,hr2'); assert.strictEqual((await act('hr', r.id)).status, 200);
    assert.deepStrictEqual(lr(r.id).infoRequests.map(x => [x.by, x.answer]), [['tp', 'Đưa con đi khám'], ['hr', 'Đã nộp']]); assert.strictEqual(used('nv'), 1); assert.strictEqual((await info('hr', L, r.id, 'x')).status, 409);
  });
  await test('Quản lý hỏi rồi vẫn duyệt khi chưa có trả lời: câu hỏi tự đóng, Nhân Sự hỏi được ở bước sau (nghỉ, làm thêm)', async () => {
    const r = await leave('nv', '2027-03-24'); await info('tp', L, r.id, 'x'); assert.strictEqual((await act('tp', r.id)).status, 200); assert.match(lr(r.id).infoRequests[0].answer, /không cần bổ sung/); assert.strictEqual((await info('hr', L, r.id, 'y')).status, 200); assert.strictEqual((await act('hr', r.id)).status, 200); assert.match(lr(r.id).infoRequests[1].answer, /không cần bổ sung/);
    const o = (await api('nv', 'POST', '/overtime', { workDate: '2027-03-16', startTime: '18:00', endTime: '20:00', wish: 'PAY', content: 'x' })).body.item; await info('tp', '/overtime', o.id, 'x'); await api('tp', 'POST', `/overtime/${o.id}/decide`, { approve: true }); assert.strictEqual((await info('hr', '/overtime', o.id, 'y')).status, 200);
  });
  await test('Từ chối đơn nghỉ và đổi ca phải ghi lý do; đang chờ bổ sung vẫn từ chối được', async () => {
    const r = await leave('nv', '2027-03-23'); await info('tp', L, r.id, 'x'); assert.strictEqual((await act('tp', r.id, 'reject', {})).status, 400); assert.strictEqual((await act('tp', r.id, 'reject', { reason: 'Trùng lịch họp' })).status, 200); assert.strictEqual((await reply('nv', L, r.id, 'x')).status, 409);
  });
  await test('Làm thêm: quản lý hỏi lúc duyệt, Nhân Sự hỏi lúc chốt; quản lý không hỏi được khi đã sang Nhân Sự', async () => {
    const o = (await api('nv', 'POST', '/overtime', { workDate: '2027-03-16', startTime: '18:00', endTime: '20:00', wish: 'PAY', content: 'Kiểm kê' })).body.item, O = '/overtime', row = () => table.rows.find(x => x.id === o.id);
    assert.strictEqual((await info('pp', O, o.id, 'x')).status, 403); assert.strictEqual((await info('nv', O, o.id, 'x')).status, 403); assert.strictEqual((await info('tp', O, o.id, 'Kiểm kê kho nào?')).status, 200); assert.strictEqual((await reply('pp', O, o.id, 'x')).status, 403); assert.strictEqual((await reply('nv', O, o.id, 'Kho A')).status, 200); assert.strictEqual(notes.at(-1)[0], 'tp');
    assert.strictEqual((await api('tp', 'POST', `/overtime/${o.id}/decide`, { approve: true })).status, 200); assert.strictEqual((await info('tp', O, o.id, 'x')).status, 403); assert.strictEqual((await info('hr', O, o.id, 'Gửi biên bản')).status, 200); assert.strictEqual(row().status, 'APPROVED'); assert.strictEqual((await reply('nv', O, o.id, 'Đã gửi')).status, 200); assert.strictEqual(row().infoRequests.length, 2);
    const no = await api('hr', 'POST', '/overtime/settle', { items: [{ id: o.id }], action: 'REJECT', reason: 'Không có biên bản' }); assert.strictEqual(no.body.done, 1); assert.strictEqual((await info('hr', O, o.id, 'x')).status, 409);
  });
  await test('Đổi ca: giám đốc siêu thị hoặc Nhân Sự hỏi, người xin đổi trả lời', async () => {
    col.shiftRoster.push({ id: 5, employeeCode: CODE.st, workDate: '2027-03-20', storeCode: SD, shiftTemplateId: 1, status: 'PLANNED' }); col.shiftSwapRequests = [{ id: 7, requesterRosterId: 5, requesterEmployeeCode: CODE.st, targetEmployeeCode: CODE.ch, creator: 'st', status: 'PENDING', reason: '' }]; const sw = () => col.shiftSwapRequests[0];
    assert.strictEqual((await info('tp', W, 7, 'x')).status, 403); assert.strictEqual((await info('hr', W, 7, 'Lý do đổi?')).status, 200); assert.strictEqual(notes.at(-1)[0], 'st'); assert.strictEqual((await reply('ch', W, 7, 'x')).status, 403); assert.strictEqual((await reply('st', W, 7, 'Việc gia đình')).status, 200); assert.strictEqual(sw().infoRequests[0].answer, 'Việc gia đình');
    assert.strictEqual((await api('hr', 'POST', `${W}/7/reject`, {})).status, 400); assert.strictEqual((await api('hr', 'POST', `${W}/7/reject`, { reason: 'Thiếu người' })).status, 200); assert.deepStrictEqual([sw().status, sw().rejectReason, notes.at(-1)[0]], ['REJECTED', 'Thiếu người', 'st']);
  });
  await test('Giải trình công: hỏi bổ sung, nhân viên gửi lại kể cả khi đã quá hạn, giữ lịch sử hỏi; Nhân Sự hỏi ở bước 2', async () => {
    const day = '2027-02-12', E = (b) => api('nv', 'POST', '/attendance-board/explain', { workDate: day, type: 'OTHER', reason: 'Tắc đường', ...b }), ask = (u, c) => api(u, 'POST', '/attendance-board/request-info', { employeeCode: CODE.nv, workDate: day, comment: c }), rec = () => col.attendanceRecords.find(r => r.workDate === day), dec = (u) => api(u, 'POST', '/attendance-board/decide', { employeeCode: CODE.nv, workDate: day, approve: true });
    col.attendanceRecords.push({ id: 1, employeeCode: CODE.nv, workDate: day, recordType: 'WORK', workModel: 'OFFICE_HOURS', checkInTime: new Date(2027, 1, 12, 9, 0).toISOString(), checkOutTime: null }); appData.attendanceSyncState = { dataDays: [day] }; appData.attendanceHoConfig = { ...appData.attendanceHoConfig, explainDays: 31 };
    const first = await E(); assert.strictEqual(first.status, 200, JSON.stringify(first.body)); assert.strictEqual((await ask('pp', 'x')).status, 403); assert.strictEqual((await ask('nv', 'x')).status, 403); assert.strictEqual((await ask('tp', 'Tắc ở đâu?')).status, 200); assert.strictEqual(notes.at(-1)[0], 'nv');
    appData.attendanceHoConfig = { ...appData.attendanceHoConfig, explainDays: 1 }; assert.strictEqual((await E({ reason: 'Cầu Chương Dương' })).status, 200, 'đang được hỏi thì gửi lại được dù quá hạn'); assert.deepStrictEqual([rec().explain.reason, rec().explain.infoRequests[0].answer], ['Cầu Chương Dương', 'Đã gửi lại giải trình']); assert.strictEqual((await E()).status, 400, 'không còn câu hỏi thì theo hạn cũ');
    assert.strictEqual((await dec('tp')).status, 200); assert.strictEqual((await ask('tp', 'x')).status, 403); assert.strictEqual((await ask('hr', 'Có ai xác nhận?')).status, 200); assert.strictEqual(rec().explain.infoRequests.length, 2); assert.strictEqual((await E({ reason: 'Có anh Bình xác nhận' })).status, 200); assert.deepStrictEqual([rec().explain.approval.log.length, notes.at(-1)[0]], [1, 'hr,hr2'], 'gửi lại thì vẫn ở bước Nhân Sự'); assert.strictEqual((await dec('hr')).status, 200); assert.strictEqual(rec().explain.status, 'APPROVED'); assert.strictEqual((await ask('hr', 'x')).status, 409);
  });
  console.log(`\n==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); server.close(); process.exit(bad ? 1 : 0);
})();
