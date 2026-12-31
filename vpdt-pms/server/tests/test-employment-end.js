// tests/test-employment-end.js — v33.23: kết thúc làm việc theo ngày làm việc cuối (Offboarding, hợp đồng, thử việc), người phụ thuộc tự khai, vị trí kiêm nhiệm. Route THẬT, CSDL giả.
'use strict';
require('./_hrPinOpen'); // mã PIN cá nhân (v33.78) có test riêng
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express');
const RealDate = Date; let now = new RealDate(2027, 2, 15, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
const goto = (d) => { const [y, m, day] = d.split('-').map(Number); now = new RealDate(y, m - 1, day, 10, 0).getTime(); };
const U = (username, perms = {}, o = {}) => ({ username, name: username.toUpperCase(), dept: 'Phòng IT', posType: 'HO', jobTitle: 'Nhân viên', perms, active: true, sessionVersion: 1, ...o });
const appData = {}, sent = [];
const nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (names, mod, title, message) => { sent.push({ names, title, message }); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: {} }), col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
const { HttpError } = require('../lib/httpErrors');
store.MIGRATED_COLLECTIONS = new Set(['hrProcesses', 'laborContracts', 'leaveRequests', 'itSupportTickets', 'shiftRoster']); store.getTrashItems = async () => []; store.getAllForCollectionCached = store.getAllForCollection;
store.createForCollection = store.createForCollectionSerialized = async (c, a, b) => { const rec = await (b || a)(structuredClone(col[c])); rec.id = 1 + Math.max(0, ...col[c].map(r => r.id)); col[c].push(rec); return structuredClone(rec); };
store.renameFieldValueInCollection = async (c, fn) => { col[c] = (col[c] || []).map(x => fn(x)); };
store.deleteRecordForCollection = async (c, id, check) => { const r = col[c].find(x => x.id === id); if (!r) throw new HttpError(404, 'không có'); await check(structuredClone(r)); col[c] = col[c].filter(x => x !== r); };
data.getAllAppData = async () => structuredClone(appData);
let writes = []; const locked = data.withLockedAppDataValue; let fail = null, before = null; data.withLockedAppDataValue = async (k, fn) => { writes.push(k); if (fail?.(k)) throw new Error('mất kết nối'); return locked(k, fn); };
const lockedRec = store.withLockedRecordForCollection; store.withLockedRecordForCollection = async (c, id, fn) => { if (fail?.(c)) throw new Error('mất kết nối'); const r = await lockedRec(c, id, fn); await before?.(c, id); return r; };
const ot = require('./_overtimeStoreStub')([]), end = require('../lib/employmentEnd'), ep = require('../lib/employeeProfile'), payroll = require('../lib/payroll');
const app = express(); app.use(express.json()); app.use('/api/create', require('../routes/create')); app.use('/api/records', require('../routes/records')); app.use('/api/hr-profile', require('../routes/employeeProfile'));
let port; const api = async (u, method, url, body) => { w.user = structuredClone(appData.users.find(x => x.username === u)); const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const good = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
const task = (taskId, o = {}) => ({ taskId, templateId: 100 + taskId, taskName: `Việc ${taskId}`, department: 'HR', stage: 'HANDOVER', isRequired: true, status: 'PENDING', ...o });
const off = (o = {}) => ({ id: 1, processType: 'OFFBOARDING', status: 'IN_PROGRESS', stage: 'HANDOVER', employeeUsername: 'nv', employeeName: 'NV', creator: 'hr', lastWorkingDate: '2027-03-20', tasks: [task(1)], history: [], ...o });
const hd = (o = {}) => ({ id: 1, code: 'HD1', employeeCode: 'BL1', employeeUsername: 'nv', status: 'ACTIVE', contractType: 'INDEFINITE', startDate: '2026-01-01', baseSalary: 22000000, history: [], ...o });
function reset(day = '2027-03-15', c = {}) {
  goto(day); sent.length = 0; ot.rows.length = 0;
  Object.assign(appData, { users: [U('nv'), U('nv2'), U('hr', { hrOnboardingManage: true, hrOffboardingManage: true, hrOffboardingProcessManage: true, hrOnboardingProcessManage: true, hrContractManage: true, hrProfileManage: true, hrSecondaryPositionManage: true, itManage: true, itSupportManage: true }), U('hr2', { hrProfileManage: true })],
    employeeProfiles: ['nv', 'nv2', 'hr'].map((u, i) => ({ ...ep.defaultProfile(`BL${i + 1}`), username: u, status: 'ACTIVE', dept: 'Phòng IT' })), depts: ['Phòng IT'], stores: [], jobTitles: ['Nhân viên', 'Trưởng phòng'], storeJobTitles: [], formTemplates: {}, hrTaskTemplates: [], publicHolidays: [], attendanceFlow: {}, employmentEndState: { since: '2027-03-01', oldTold: true } });
  for (const k of ['hrProcesses', 'laborContracts', 'leaveRequests', 'leaveBalances', 'attendanceRecords', 'shiftRoster', 'itSupportTickets', 'payrollPeriods']) col[k] = structuredClone(c[k] || []);
}
const user = (u = 'nv') => appData.users.find(x => x.username === u), prof = (c = 'BL1') => appData.employeeProfiles.find(p => p.employeeCode === c), pr = () => col.hrProcesses[0], ct = (id = 1) => col.laborContracts.find(c => c.id === id);
const state = () => [prof().status, ct()?.status, user().active, pr()?.endPlan?.state || ct()?.endPlan?.state].join(' '), done = (id = 1, o = {}) => api('hr', 'POST', '/records/hrProcesses/1/complete-task', { taskId: id, ...o });
const work = () => ({ leaveRequests: [{ id: 1, employeeCode: 'BL1', status: 'PENDING', fromDate: '2027-03-25', toDate: '2027-03-25', history: [] }], shiftRoster: ['2027-03-18', '2027-03-20', '2027-03-21'].map((workDate, i) => ({ id: i + 1, employeeCode: 'BL1', workDate, status: 'SCHEDULED', shiftCode: 'S' })) });
let ok = 0, bad = 0; const test = async (n, f) => { try { await f(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 9).join('\n')}`); } };
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Offboarding xong sớm: làm việc bình thường tới hết ngày cuối, sau đó hồ sơ, hợp đồng, ca, đơn, tài khoản mới đổi; chạy lại không đổi thêm', async () => {
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()], ...work() }); ot.rows.push({ id: 1, employeeCode: 'BL1', workDate: '2027-03-19', status: 'APPROVED' }, { id: 2, employeeCode: 'BL1', workDate: '2027-03-22', status: 'APPROVED' });
    good(await done()); assert.strictEqual(pr().status, 'COMPLETED'); assert.strictEqual(state(), 'ACTIVE ACTIVE true WAIT_END'); assert.strictEqual(col.leaveRequests[0].status, 'PENDING');
    goto('2027-03-20'); await end.runDue(); assert.strictEqual(state(), 'ACTIVE ACTIVE true WAIT_END', 'ngày làm cuối vẫn đang làm');
    goto('2027-03-21'); assert.strictEqual(await end.runDue(), 1); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE'); assert.strictEqual(ct().terminationDate, '2027-03-20'); assert.strictEqual(user().sessionVersion, 2);
    assert.strictEqual(col.leaveRequests[0].status, 'CANCELLED'); assert.deepStrictEqual(col.shiftRoster.map(r => r.status), ['SCHEDULED', 'SCHEDULED', 'CANCELLED']); assert.deepStrictEqual(ot.rows.map(r => r.status), ['APPROVED', 'CANCELLED']);
    const was = JSON.stringify([appData, col]); writes = []; assert.strictEqual(await end.runDue(), 0); assert.strictEqual(JSON.stringify([appData, col]), was); assert.deepStrictEqual(writes, [], 'không ghi CSDL khi không có việc');
  });
  await test('Offboarding xong đúng ngày cuối: hồ sơ đổi ngay, tài khoản khoá khi hết ngày; xong sau ngày cuối: khoá ngay', async () => {
    reset('2027-03-20', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); assert.strictEqual(state(), 'INACTIVE TERMINATED true WAIT_LOCK'); await end.runDue(); assert.strictEqual(user().active, true);
    goto('2027-03-21'); await end.runDue(); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE');
    reset('2027-03-25', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE'); assert.strictEqual(ct().terminationDate, '2027-03-20');
  });
  await test('Việc cuối cùng do IT đóng qua phiếu hỗ trợ: xử lý y như bấm trong quy trình', async () => {
    reset('2027-03-25', { hrProcesses: [off({ tasks: [task(1, { department: 'IT', linkedTicketId: 1 })] })], laborContracts: [hd()], itSupportTickets: [{ id: 1, status: 'DOING', assignee: 'hr', assignedTo: 'hr', sourceType: 'HR_PROCESS_TASK', sourceId: 1, sourceTaskId: 1, history: [] }] });
    good(await api('hr', 'POST', '/records/itSupportTickets/1/update-status', { status: 'DONE', resolutionNote: 'đã thu máy' })); assert.strictEqual(pr().status, 'COMPLETED', JSON.stringify(pr())); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE');
  });
  await test('Người đã nghỉ được tái tuyển trước khi khoá: không khoá; rút lịch nghỉ: làm việc tiếp', async () => {
    reset('2027-03-20', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); prof().status = 'ACTIVE'; goto('2027-03-21'); await end.runDue(); assert.strictEqual(user().active, true); assert.strictEqual(pr().endPlan.state, 'CANCELLED');
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); const cancel = (u, b) => api(u, 'POST', '/records/hrProcesses/1/cancel-end-plan', b);
    assert.strictEqual((await cancel('nv2', { reason: 'x' })).status, 403); assert.strictEqual((await cancel('hr', {})).status, 400); good(await cancel('hr', { reason: 'Nhân viên ở lại' })); assert.strictEqual(pr().status, 'CANCELLED'); assert.strictEqual((await cancel('hr', { reason: 'x' })).status, 409);
    goto('2027-03-25'); await end.runDue(); assert.strictEqual(state(), 'ACTIVE ACTIVE true CANCELLED');
  });
  await test('Checklist trễ: khoá tài khoản sau ngày cuối, hồ sơ chờ checklist; lùi ngày hoặc huỷ thì mở lại; người khác mở tay thì không khoá lại', async () => {
    reset('2027-03-20', { hrProcesses: [off()], laborContracts: [hd()] }); await end.runDue(); assert.strictEqual(user().active, true); goto('2027-03-21'); await end.runDue(); assert.strictEqual(user().active, false); assert.strictEqual(prof().status, 'ACTIVE'); assert(pr().accountLockedAt);
    good(await api('hr', 'POST', '/records/hrProcesses/1/edit', { lastWorkingDate: '2027-03-31' })); assert.strictEqual(user().active, true); assert(!pr().accountLockedAt);
    goto('2027-04-01'); await end.runDue(); assert.strictEqual(user().active, false); good(await api('hr', 'POST', '/records/hrProcesses/1/cancel', { reason: 'ở lại' })); assert.strictEqual(user().active, true);
    reset('2027-03-21', { hrProcesses: [off()], laborContracts: [hd()] }); await end.runDue(); user().active = true; await end.runDue(); assert.strictEqual(user().active, true, 'Quản Trị đã mở lại'); good(await done()); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE');
  });
  await test('Quy trình cũ (ngày cuối trước khi bật): không tự khoá, chỉ báo Nhân Sự một lần', async () => {
    reset('2027-03-15', { hrProcesses: [off({ lastWorkingDate: '2027-02-01' })] }); delete appData.employmentEndState; await end.runDue(); await end.runDue(); assert.strictEqual(user().active, true); assert.strictEqual(sent.length, 1); assert.deepStrictEqual(sent[0].names, ['hr']); assert.match(sent[0].message, /nv \(01\/02\/2027\)/); assert.strictEqual(appData.employmentEndState.since, '2027-03-15');
  });
  await test('Chấm dứt hợp đồng: hẹn ngày, bỏ lịch, tới ngày; hôm nay; ngày đã qua; còn hợp đồng khác thì vẫn đang làm', async () => {
    const stop = (o = {}) => api('hr', 'POST', '/records/laborContracts/1/status', { status: 'TERMINATED', terminationReason: 'Theo thoả thuận', ...o });
    reset('2027-03-15', { laborContracts: [hd()], ...work() }); good(await stop({ terminationDate: '2027-03-20' })); assert.strictEqual(state(), 'ACTIVE ACTIVE true WAIT_END');
    assert.strictEqual((await api('nv2', 'POST', '/records/laborContracts/1/cancel-end-plan', {})).status, 403); good(await api('hr', 'POST', '/records/laborContracts/1/cancel-end-plan', {})); goto('2027-03-21'); await end.runDue(); assert.strictEqual(state().slice(0, 18), 'ACTIVE ACTIVE true');
    reset('2027-03-15', { laborContracts: [hd()], ...work() }); good(await stop({ terminationDate: '2027-03-20' })); goto('2027-03-21'); await end.runDue(); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE'); assert.deepStrictEqual([ct().terminationDate, ct().terminationReason], ['2027-03-20', 'Theo thoả thuận']); assert.deepStrictEqual(col.shiftRoster.map(r => r.status), ['SCHEDULED', 'SCHEDULED', 'CANCELLED']);
    reset('2027-03-20', { laborContracts: [hd()], ...work() }); good(await stop()); assert.strictEqual(state(), 'INACTIVE TERMINATED true WAIT_LOCK'); assert.strictEqual(col.leaveRequests[0].status, 'CANCELLED'); goto('2027-03-21'); await end.runDue(); assert.strictEqual(user().active, false);
    reset('2027-03-25', { laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-20' })); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE');
    reset('2027-03-25', { laborContracts: [hd(), hd({ id: 2, code: 'HD2' })] }); good(await stop({ terminationDate: '2027-03-20' })); assert.deepStrictEqual([prof().status, ct().status, ct(2).status, user().active], ['ACTIVE', 'TERMINATED', 'ACTIVE', true]);
    reset('2027-03-25', { laborContracts: [hd({ endDate: '2027-03-24' })] }); good(await api('hr', 'POST', '/records/laborContracts/1/status', { status: 'EXPIRED' })); assert.strictEqual(state(), 'INACTIVE EXPIRED true WAIT_LOCK'); goto('2027-03-26'); await end.runDue(); assert.strictEqual(user().active, false);
  });
  await test('Chấm dứt sau thử việc: hồ sơ "Đã nghỉ", không quay lại "Đang làm" khi xong các việc còn lại; ký chính thức thì vẫn làm', async () => {
    const on = (o = {}) => ({ id: 1, processType: 'ONBOARDING', status: 'IN_PROGRESS', stage: 'PROBATION_REVIEW', employeeCode: 'BL1', fullName: 'NV', startDate: '2027-01-15', creator: 'hr', tasks: [task(1, { templateId: 15, stage: 'PROBATION_REVIEW' }), task(2, { stage: 'PROBATION_REVIEW' })], history: [], ...o }), thu = hd({ contractType: 'PROBATION', renewalIndex: 0, hrProcessId: 1, endDate: '2027-03-15' });
    reset('2027-03-15', { hrProcesses: [on()], laborContracts: [thu], ...work() }); assert.strictEqual((await done()).status, 400); good(await done(1, { decision: 'TERMINATE' })); assert.strictEqual(state(), 'INACTIVE TERMINATED true WAIT_LOCK'); assert.deepStrictEqual(col.shiftRoster.map(r => r.status), ['CANCELLED', 'CANCELLED', 'CANCELLED']);
    good(await done(2)); assert.strictEqual(pr().status, 'COMPLETED'); assert.strictEqual(prof().status, 'INACTIVE'); assert.strictEqual(col.leaveBalances.length, 0); goto('2027-03-16'); await end.runDue(); assert.strictEqual(user().active, false);
    reset('2027-03-15', { hrProcesses: [on()], laborContracts: [thu] }); good(await done(1, { decision: 'SIGN_OFFICIAL' })); good(await done(2)); goto('2027-03-20'); await end.runDue(); assert.deepStrictEqual([prof().status, user().active], ['ACTIVE', true]);
  });
  await test('Chấm Dứt Thử Việc (nghỉ ngang): khoá tài khoản khi hết hôm nay, huỷ ca và đơn', async () => {
    reset('2027-03-15', { laborContracts: [hd({ contractType: 'PROBATION', renewalIndex: 0 })], ...work() }); good(await api('hr', 'POST', '/records/laborContracts/1/terminate-probation', { reason: 'nghỉ ngang' })); assert.strictEqual(state(), 'INACTIVE TERMINATED true WAIT_LOCK'); assert.strictEqual(col.leaveRequests[0].status, 'CANCELLED'); goto('2027-03-16'); await end.runDue(); assert.strictEqual(user().active, false);
  });
  // ----- Các trường hợp review tìm ra -----
  const stop = (o = {}, id = 1) => api('hr', 'POST', `/records/laborContracts/${id}/status`, { status: 'TERMINATED', terminationReason: 'x', ...o });
  // Làm lỗi một lần ghi vào một kho dữ liệu, như mất kết nối CSDL.
  const failOnce = async (key, fn) => { const err = console.error; let left = 1; fail = (k) => k === key && left-- > 0; console.error = () => {}; try { return await fn(); } finally { fail = null; console.error = err; } };
  await test('Chỉ định người kế nhiệm làm Offboarding hoàn tất: xử lý như các đường khác', async () => {
    reset('2027-03-25', { hrProcesses: [off()], laborContracts: [hd()] }); user('nv2').managerUsername = 'nv'; good(await done()); assert.strictEqual(pr().status, 'IN_PROGRESS'); good(await api('hr', 'POST', '/records/hrProcesses/1/assign-successor', { successorUsername: 'hr' })); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE');
  });
  await test('Hẹn chấm dứt một hợp đồng khi còn hợp đồng khác hiệu lực: tới ngày vẫn đang làm', async () => {
    reset('2027-03-15', { laborContracts: [hd(), hd({ id: 2, code: 'HD2' })], ...work() }); good(await stop({ terminationDate: '2027-03-20' })); goto('2027-03-21'); await end.runDue(); assert.deepStrictEqual([prof().status, ct().status, ct(2).status, user().active, ct().endPlan.state, col.shiftRoster[2].status], ['ACTIVE', 'TERMINATED', 'ACTIVE', true, 'DONE', 'SCHEDULED']);
  });
  await test('Lỗi giữa chừng ở bất kỳ bước nào: lượt sau tự làm nốt', async () => {
    for (const key of ['employeeProfiles', 'users', 'laborContracts', 'hrProcesses', 'leaveRequests', 'shiftRoster']) for (const way of ['offboarding', 'job', 'contract']) {
      const c = way === 'contract' ? { laborContracts: [hd()], ...work() } : { hrProcesses: [off()], laborContracts: [hd()], ...work() }; reset(way === 'job' ? '2027-03-15' : '2027-03-25', c);
      if (way === 'offboarding') { const r = await failOnce(key, done); if (r.status !== 200) { assert.strictEqual(pr().status, 'IN_PROGRESS', 'chưa ghi gì thì bấm lại được'); good(await done()); } }
      else if (way === 'contract') { const r = await failOnce(key, () => stop({ terminationDate: '2027-03-20' })); if (r.status !== 200) { assert.strictEqual(ct().status, 'ACTIVE'); good(await stop({ terminationDate: '2027-03-20' })); } }
      else { good(await done()); goto('2027-03-25'); await failOnce(key, () => end.runDue()); }
      await end.runDue(); await end.runDue(); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE', `${way}/${key}`); assert.deepStrictEqual([col.leaveRequests[0].status, col.shiftRoster[2].status], ['CANCELLED', 'CANCELLED'], `${way}/${key}`);
    }
  });
  await test('Tái tuyển khi Offboarding cũ còn dở: không khoá, làm nốt checklist cũ cũng không thành "Đã nghỉ"', async () => {
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-14' })); assert.strictEqual(user().active, false); good(await api('hr', 'POST', '/hr-profile/by-code/BL1/rehire', { newStartDate: '2027-04-01', company: 'OLD', tenure: 'RESET' })); user().active = true; goto('2027-04-02'); await end.runDue(); assert.strictEqual(user().active, true); good(await done()); assert.deepStrictEqual([prof().status, user().active, pr().endPlan.state], ['ACTIVE', true, 'CANCELLED']);
  });
  await test('Đổi tài khoản hoặc đổi mã nhân viên khi đang hẹn: đúng người nghỉ bị khoá, người nhận lại tài khoản cũ không sao', async () => {
    const relink = () => { ep.relinkAccount(appData.employeeProfiles, 'BL1', 'moi', 'hr', 'hr'); appData.users.push(U('moi')); appData.employeeProfiles.push({ ...ep.defaultProfile('BL9'), username: 'nv', status: 'ACTIVE' }); }, check = (n) => assert.deepStrictEqual([prof().status, user('moi').active, prof('BL9').status, user().active], ['INACTIVE', false, 'ACTIVE', true], n);
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); relink(); goto('2027-03-21'); await end.runDue(); check('đã hẹn');
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); await end.runDue(); assert.strictEqual(pr().offboardCode, 'BL1'); relink(); goto('2027-03-21'); await end.runDue(); assert.deepStrictEqual([user('moi').active, user().active], [false, true], 'checklist trễ'); good(await done()); check('hoàn tất trễ');
    const rename = () => { ep.renameEmployeeCode(appData.employeeProfiles, 'BL1', 'BL1A', 'hr'); for (const k of ['hrProcesses', 'laborContracts']) col[k] = col[k].map(x => end.renameCode({ ...x, ...(x.employeeCode === 'BL1' ? { employeeCode: 'BL1A' } : {}) }, 'BL1', 'BL1A')); appData.employeeProfiles.push({ ...ep.defaultProfile('BL1'), username: 'nv2', status: 'ACTIVE' }); };
    for (const c of [{ hrProcesses: [off()], laborContracts: [hd()] }, { laborContracts: [hd()] }]) { reset('2027-03-15', c); appData.employeeProfiles = appData.employeeProfiles.filter(p => p.username !== 'nv2'); good(await (c.hrProcesses ? done() : stop({ terminationDate: '2027-03-20' }))); rename(); goto('2027-03-21'); await end.runDue(); assert.deepStrictEqual([prof('BL1A').status, user().active, prof('BL1').status, user('nv2').active], ['INACTIVE', false, 'ACTIVE', true]); }
  });
  await test('Đã nghỉ qua hợp đồng rồi huỷ hoặc xoá Offboarding thừa: tài khoản vẫn khoá', async () => {
    for (const act of ['cancel', 'delete']) { reset('2027-03-21', { hrProcesses: [off()], laborContracts: [hd()] }); await end.runDue(); good(await stop({ terminationDate: '2027-03-20' })); good(await api('hr', 'POST', `/records/hrProcesses/1/${act}`, { reason: 'thừa' })); assert.deepStrictEqual([prof().status, user().active], ['INACTIVE', false], act); }
    reset('2027-03-21', { hrProcesses: [off()], laborContracts: [hd()] }); await end.runDue(); good(await api('hr', 'POST', '/records/hrProcesses/1/delete', {})); assert.strictEqual(user().active, true, 'xoá quy trình tạo nhầm');
  });
  await test('Đang có lịch nghỉ thì không xoá được quy trình, hợp đồng; bỏ lịch lúc job đang chạy vẫn được tôn trọng; nhắc lịch còn lại', async () => {
    for (const day of ['2027-03-15', '2027-03-20']) { reset(day, { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); assert.strictEqual((await api('hr', 'POST', '/records/hrProcesses/1/delete', {})).status, 409); }
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-20' })); assert.strictEqual((await api('hr', 'POST', '/records/laborContracts/1/delete', {})).status, 409); good(await done()); assert.match(good(await api('hr', 'POST', '/records/hrProcesses/1/cancel-end-plan', { reason: 'ở lại' })).warning, /HD1.*20\/03\/2027/); assert.strictEqual(good(await api('hr', 'POST', '/records/laborContracts/1/cancel-end-plan', {})).warning, null); goto('2027-03-22'); await end.runDue(); assert.deepStrictEqual([prof().status, user().active], ['ACTIVE', true]);
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-20' })); assert.match(good(await api('hr', 'POST', '/records/laborContracts/1/cancel-end-plan', {})).warning, /Offboarding #1/);
    reset('2027-03-15', { laborContracts: [hd(), hd({ id: 2, code: 'HD2', employeeCode: 'BL2', employeeUsername: 'nv2' })] }); good(await stop({ terminationDate: '2027-03-20' })); good(await stop({ terminationDate: '2027-03-20' }, 2)); goto('2027-03-21'); before = async (k, id) => { if (k === 'laborContracts' && id === 1) { before = null; const c = ct(2); c.endPlan = { ...c.endPlan, state: 'CANCELLED' }; } }; await end.runDue(); assert.deepStrictEqual([prof().status, prof('BL2').status, user('nv2').active], ['INACTIVE', 'ACTIVE', true]);
  });
  await test('Đang hẹn nghỉ: tháng 13 vẫn tính, phiếu lương vẫn nhắc nghỉ giữa kỳ, nhân viên không thấy lịch trên hợp đồng của mình', async () => {
    const slip = () => payroll.computeEmployeePayslip('BL1', { id: 1, periodMonth: 3, periodYear: 2027, status: 'DRAFT' }, { ...structuredClone(col), ...structuredClone(appData) }, payroll.defaultRateConfig()).details.map(d => d.note).join(' ');
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); assert.doesNotMatch(slip(), /nghỉ việc ngày/); good(await done()); assert.match(slip(), /nghỉ việc ngày 2027-03-20/);
    reset('2027-03-15', { laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-20' })); assert.match(slip(), /nghỉ việc ngày 2027-03-20/);
    const { filterLaborContractsForUser: view } = require('../lib/recordViewScope'); const mine = view(col.laborContracts, { username: 'nv', perms: {} })[0]; assert(!mine.endPlan && !JSON.stringify(mine.history).includes('Hẹn')); assert(view(col.laborContracts, { username: 'hr', perms: { hrContractManage: true } })[0].endPlan);
    reset('2027-12-28', { hrProcesses: [off({ lastWorkingDate: '2027-12-29' })], laborContracts: [hd()] }); good(await done()); const k = require('../lib/payrollKpi').employmentIn(2027, prof(), col.laborContracts, col.hrProcesses); assert.deepStrictEqual([k.why, k.end], [undefined, '2027-12-29']);
  });
  const onb = (o = {}) => ({ id: 5, processType: 'ONBOARDING', status: 'IN_PROGRESS', stage: 'PROBATION_REVIEW', employeeCode: 'BL1', fullName: 'NV', startDate: '2027-01-15', creator: 'hr', tasks: [task(1, { templateId: 15, stage: 'PROBATION_REVIEW' }), task(2, { stage: 'PROBATION_REVIEW' })], history: [], ...o }), thu = (o = {}) => hd({ contractType: 'PROBATION', renewalIndex: 0, hrProcessId: 5, startDate: '2027-01-15', ...o });
  const pass = (id, taskId, o = {}) => api('hr', 'POST', `/records/hrProcesses/${id}/complete-task`, { taskId, ...o }), both = () => [prof().status, ct().status, user().active].join(' ');
  await test('Thử việc đang hẹn nghỉ mà huỷ hoặc xoá Onboarding: vẫn làm tới ngày hẹn rồi nghỉ đủ các bước', async () => {
    for (const act of ['cancel', 'delete']) { reset('2027-03-15', { hrProcesses: [onb()], laborContracts: [thu()], ...work() }); good(await stop({ terminationDate: '2027-03-20' })); good(await api('hr', 'POST', `/records/hrProcesses/5/${act}`, { reason: 'dọn' })); assert.strictEqual(both(), 'ACTIVE ACTIVE true'); goto('2027-03-21'); await end.runDue(); assert.strictEqual(both(), 'INACTIVE TERMINATED false', act); assert.strictEqual(col.shiftRoster[2].status, 'CANCELLED'); }
    reset('2027-03-15', { laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-20' })); Object.assign(ct(), { status: 'TERMINATED', terminationDate: '2027-03-15' }); goto('2027-03-21'); await end.runDue(); assert.strictEqual(both(), 'INACTIVE TERMINATED false', 'hợp đồng bị đóng bằng đường khác');
  });
  await test('Quyết định sau thử việc lỗi lúc đóng hợp đồng: tự đóng nốt; nghỉ khi Onboarding còn dở: quy trình tự huỷ, không quay lại "Đang làm"', async () => {
    reset('2027-03-15', { hrProcesses: [onb()], laborContracts: [thu()] }); good(await failOnce('laborContracts', () => pass(5, 1, { decision: 'TERMINATE' }))); goto('2027-03-16'); await end.runDue(); await end.runDue(); assert.strictEqual(both(), 'INACTIVE TERMINATED false');
    reset('2027-03-15', { hrProcesses: [onb()], laborContracts: [thu()] }); good(await stop()); assert.strictEqual(pr().status, 'CANCELLED'); assert.notStrictEqual((await pass(5, 2)).body.item?.status, 'COMPLETED'); assert.strictEqual(prof().status, 'INACTIVE'); goto('2027-03-16'); await end.runDue(); assert.strictEqual(both(), 'INACTIVE TERMINATED false');
    reset('2027-03-15', { hrProcesses: [onb({ startDate: '2027-04-01' })], laborContracts: [thu({ startDate: '2027-03-15' })] }); good(await pass(5, 1, { decision: 'TERMINATE' })); assert.strictEqual(prof().status, 'INACTIVE', 'chính quy trình này không phải lần vào lại');
  });
  await test('Nghỉ khi Onboarding còn dở thì đóng cả hợp đồng nháp và phiếu IT; lịch riêng trên hợp đồng không cho nghỉ lần hai; báo cáo không rò biến', async () => {
    reset('2027-03-25', { hrProcesses: [off(), onb()], laborContracts: [hd(), thu({ id: 2, code: 'HD2', status: 'DRAFT' })], itSupportTickets: [{ id: 1, status: 'TODO', sourceType: 'HR_PROCESS_TASK', sourceId: 5, sourceTaskId: 2, history: [] }] }); good(await done()); assert.deepStrictEqual([col.hrProcesses[1].status, ct(2).status, col.itSupportTickets[0].status], ['CANCELLED', 'TERMINATED', 'CANCELLED']);
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await stop({ terminationDate: '2027-03-31' })); goto('2027-03-20'); good(await done()); assert.strictEqual(ct().endPlan.state, 'CANCELLED'); goto('2027-03-21'); await end.runDue(); prof().status = 'ACTIVE'; user().active = true; col.hrProcesses.push(onb({ id: 9, startDate: '2027-03-25' })); goto('2027-04-01'); await end.runDue(); assert.deepStrictEqual([prof().status, user().active, col.hrProcesses[1].status], ['ACTIVE', true, 'IN_PROGRESS']);
    require('../lib/hrMovement').movements(appData.employeeProfiles, col.laborContracts, col.hrProcesses); for (const k of ['left', 'coded', 'off', 'on']) assert(!(k in globalThis), k);
  });
  await test('Tái tuyển ghi trước khi xin nghỉ không cản lần nghỉ mới; quy trình Onboarding vào lại thì có', async () => {
    const h = [{ action: 'CREATED', actionAt: '09:00:00 18/03/2027' }]; reset('2027-03-25', { hrProcesses: [off({ history: h })], laborContracts: [hd()] }); prof().rehireHistory = [{ newStartDate: '2027-03-25', rehiredAt: '10:00:00 16/03/2027' }]; good(await done()); assert.strictEqual(both(), 'INACTIVE TERMINATED false');
    reset('2027-04-02', { hrProcesses: [off({ history: h })], laborContracts: [hd()] }); prof().rehireHistory = [{ newStartDate: '2027-03-19', rehiredAt: '10:00:00 19/03/2027' }]; await end.runDue(); good(await done()); assert.strictEqual(both(), 'ACTIVE ACTIVE true');
    reset('2027-04-02', { hrProcesses: [off({ history: h }), onb({ startDate: '2027-04-01' })], laborContracts: [hd()] }); await end.runDue(); assert.strictEqual(user().active, true);
  });
  await test('Kích hoạt hợp đồng mới khi hợp đồng cũ đang hẹn chấm dứt: bỏ lịch cũ và báo; còn hợp đồng cũ chưa đóng thì ghi lý do', async () => {
    reset('2027-03-15', { laborContracts: [hd(), hd({ id: 2, code: 'HD2', status: 'DRAFT', startDate: '2027-03-15' })] }); good(await stop({ terminationDate: '2027-03-20' })); assert.match(good(await api('hr', 'POST', '/records/laborContracts/2/activate', {})).warning, /20\/03\/2027/); assert.deepStrictEqual([ct().status, ct().endPlan.state], ['SUPERSEDED', 'CANCELLED']); goto('2027-03-21'); await end.runDue(); assert.deepStrictEqual([prof().status, ct(2).status, user().active], ['ACTIVE', 'ACTIVE', true]);
    reset('2027-03-15', { laborContracts: [hd(), hd({ id: 2, code: 'HD2', endDate: '2025-12-31' })] }); const r = good(await stop()); assert.strictEqual(r.profile, null); assert.match(r.item.endPlan.note, /hợp đồng khác/);
  });
  await test('Không tạo được Offboarding thứ hai khi đang hẹn nghỉ; đổi mã, đổi tài khoản thì lương và báo cáo vẫn đúng người', async () => {
    const make = (employeeUsername) => api('hr', 'POST', '/create/hrProcesses', { processType: 'OFFBOARDING', employeeUsername, lastWorkingDate: '2027-04-30' });
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); appData.hrTaskTemplates = [{ id: 1, processType: 'OFFBOARDING', taskName: 'Bàn giao', department: 'HR', stage: 'HANDOVER', isRequired: true, isActive: true }]; good(await done()); const dup = await make('nv'); assert.strictEqual(dup.status, 409); assert.match(dup.body.error, /Rút lịch nghỉ/);
    ep.relinkAccount(appData.employeeProfiles, 'BL1', 'moi', 'hr', 'hr'); appData.users.push(U('moi')); appData.employeeProfiles.push({ ...ep.defaultProfile('BL9'), username: 'nv', status: 'ACTIVE' });
    assert.strictEqual((await make('moi')).status, 409); good(await make('nv')); col.hrProcesses = col.hrProcesses.filter(p => p.id === 1); // người nhận lại tài khoản cũ không bị chặn
    const { findCompletedOffboardingForProfile: find } = require('../lib/attendance'), { movements } = require('../lib/hrMovement'), { employmentIn } = require('../lib/payrollKpi');
    await require('../lib/catalogRename').cascadeEmployeeCodeRename('BL1', 'BL1A').catch(e => { if (!/kpi|SQL|connect/i.test(e.message)) throw e; }); ep.renameEmployeeCode(appData.employeeProfiles, 'BL1', 'BL1A', 'hr'); assert.deepStrictEqual([pr().offboardCode, pr().endPlan.employeeCode, ct().employeeCode], ['BL1A', 'BL1A', 'BL1A']); goto('2027-03-21'); await end.runDue();
    assert.deepStrictEqual([find(prof('BL1A'), col.hrProcesses)?.id, find(prof('BL9'), col.hrProcesses)], [1, null]); const m = Object.fromEntries(movements(appData.employeeProfiles, col.laborContracts, col.hrProcesses).map(x => [x.profile.employeeCode, x.stays.map(y => y.leave).join()])); assert.deepStrictEqual([m.BL1A, m.BL9], ['2027-03-20', '']); assert.strictEqual(employmentIn(2027, prof('BL1A'), col.laborContracts, col.hrProcesses).end, '2027-03-20'); assert.deepStrictEqual([prof('BL1A').status, user('moi').active, user().active], ['INACTIVE', false, true]);
  });
  const DEP = (o = {}) => ({ fullName: 'Con A', relationship: 'Con', dateOfBirth: '2020-01-01', deductionFromMonth: '2027-01', ...o }), review = (u, code, o) => api(u, 'POST', `/hr-profile/by-code/${code}/dependents-review`, o);
  await test('Người phụ thuộc tự khai: chờ Nhân Sự, chưa vào hồ sơ và thuế; duyệt, từ chối có lý do, khai lại; không tự duyệt, không tự sửa', async () => {
    reset(); appData.hrProfileSelfVisibleFields = ['dependents']; const me = (u, list) => api(u, 'PATCH', '/hr-profile/me', { dependents: list });
    const r = good(await me('nv', [DEP()])); assert.strictEqual(r.dependentsSent, true); assert.strictEqual(prof().dependents.length, 0); assert.strictEqual(prof().dependentsPending.list.length, 1); assert.deepStrictEqual(sent[0].names, ['hr', 'hr2']); const at = prof().dependentsPending.submittedAt;
    assert.strictEqual((await review('nv2', 'BL1', { approve: true, submittedAt: at })).status, 403); assert.strictEqual((await review('hr', 'BL1', { approve: true, submittedAt: 1 })).status, 409); assert.strictEqual((await review('hr', 'BL1', { approve: false, submittedAt: at })).status, 400);
    good(await review('hr', 'BL1', { approve: false, reason: 'Thiếu giấy khai sinh', submittedAt: at })); assert.strictEqual(prof().dependents.length, 0); assert.strictEqual(prof().dependentsRejected.reason, 'Thiếu giấy khai sinh');
    now += 1000; good(await me('nv', [DEP()])); assert(!prof().dependentsRejected); good(await review('hr', 'BL1', { approve: true, submittedAt: prof().dependentsPending.submittedAt })); assert.strictEqual(prof().dependents.length, 1); assert(!prof().dependentsPending); assert.strictEqual((await review('hr', 'BL1', { approve: true, submittedAt: at })).status, 409);
    sent.length = 0; assert.strictEqual(good(await me('nv', prof().dependents)).dependentsSent, false, 'không đổi gì'); assert.strictEqual(sent.length, 0);
    good(await me('hr', [DEP()])); const hrAt = prof('BL3').dependentsPending.submittedAt; assert.strictEqual((await review('hr', 'BL3', { approve: true, submittedAt: hrAt })).status, 403); assert.strictEqual((await api('hr', 'PATCH', '/hr-profile/by-code/BL3', { dependents: [DEP()] })).status, 403); assert.strictEqual(prof('BL3').dependents.length, 0); good(await review('hr2', 'BL3', { approve: true, submittedAt: hrAt }));
    good(await api('hr', 'PATCH', '/hr-profile/by-code/BL2', { dependents: [DEP()] })); assert.strictEqual(prof('BL2').dependents.length, 1);
    appData.hrProfileSelfVisibleFields = []; good(await me('nv2', [])); assert(!prof('BL2').dependentsPending, 'trường đang ẩn thì không khai được');
  });
  await test('Giảm trừ theo tháng: chưa tới tháng bắt đầu, đã hết hoặc đã cắt thì không trừ thuế', () => {
    const { dependentsIn } = require('../lib/hrMovement'), n = (o, m) => dependentsIn({ dependents: [DEP({ deductionFromMonth: '', ...o })] }, m);
    assert.deepStrictEqual([n({}, '2027-03'), n({ deductionFromMonth: '2027-04' }, '2027-03'), n({ deductionFromMonth: '2027-03' }, '2027-03'), n({ deductionToMonth: '2027-03' }, '2027-03'), n({ deductionToMonth: '2027-02' }, '2027-03'), n({ deductionCutMonth: '2027-03' }, '2027-03'), n({ deductionCutMonth: '2027-04' }, '2027-03'), n({ deductionToMonth: '2027-03', deductionCutMonth: '2027-03' }, '2027-03')], [1, 0, 1, 1, 0, 0, 1, 1]);
    const slip = (dependents) => payroll.computeEmployeePayslip('BL1', { id: 1, periodMonth: 3, periodYear: 2027, status: 'DRAFT' }, { ...appData, employeeProfiles: [{ ...ep.defaultProfile('BL1'), username: 'nv', status: 'ACTIVE', dependents }], hrProcesses: [], leaveRequests: [], attendanceRecords: [], laborContracts: [hd({ baseSalary: 40000000 })] }, payroll.defaultRateConfig()), tax = (d) => slip(d).details.find(x => /PIT|TAX/.test(x.componentCode)).amount;
    assert.notStrictEqual(tax([DEP()]), tax([])); assert.strictEqual(tax([DEP({ deductionToMonth: '2027-02' })]), tax([])); assert.strictEqual(tax([DEP({ deductionFromMonth: '2027-04' })]), tax([]));
  });
  await test('Vị trí kiêm nhiệm: không có quyền thì không tự gán cho mình, chỉ nhận vị trí trong danh mục, vị trí đang giữ thì giữ được', async () => {
    reset(); const set = (u, username, list) => api(u, 'POST', '/hr-profile/secondary-positions', { username, secondaryPositions: list });
    const self = await set('hr', 'hr', [{ jobTitle: 'Trưởng phòng', dept: 'Phòng IT' }]); assert.strictEqual(self.status, 403); assert.match(self.body.error, /chưa có quyền Tự Gán/); const out = await set('hr', 'nv', [{ jobTitle: 'Tổng Giám Đốc Tự Đặt', dept: '' }]); assert.strictEqual(out.status, 400); assert.match(out.body.error, /danh mục/);
    user().secondaryPositions = [{ jobTitle: 'Chức danh cũ', dept: 'Phòng IT' }]; good(await set('hr', 'nv', [{ jobTitle: 'Chức danh cũ', dept: 'Phòng IT' }])); good(await set('hr', 'nv', [])); assert.deepStrictEqual(user().secondaryPositions, []);
  });
  await test('Đổi ngày làm việc cuối đã hẹn (v33.36): lùi, sớm hơn, đúng hôm nay; ngày sai, thiếu lý do, không quyền, đã tới ngày thì chặn', async () => {
    const move = (u, lastDay, reason = 'Bàn giao thêm') => api(u, 'POST', '/records/hrProcesses/1/change-end-date', { lastDay, reason });
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()], ...work() }); assert.strictEqual((await move('hr', '2027-03-25')).status, 409, 'chưa hoàn tất thì sửa ở Sửa Quy Trình'); good(await done());
    for (const [u, d, r, code] of [['nv', '2027-03-25', 'x', 403], ['nv2', '2027-03-25', 'x', 403], ['hr', '2027-03-14', 'x', 400], ['hr', '2027-02-30', 'x', 400], ['hr', '', 'x', 400], ['hr', '2029-01-01', 'x', 400], ['hr', '2027-03-20', 'x', 400], ['hr', '2027-03-25', ' ', 400]]) assert.strictEqual((await move(u, d, r)).status, code, `${u} ${d}`);
    good(await move('hr', '2027-03-25')); assert.deepStrictEqual([pr().lastWorkingDate, pr().endPlan.lastDay, pr().endPlan.state, pr().status], ['2027-03-25', '2027-03-25', 'WAIT_END', 'COMPLETED']); assert.strictEqual(pr().targetEndDate, '2027-03-25'); assert.match(pr().history.at(-1).detail, /từ 20\/03\/2027 sang 25\/03\/2027 — Lý do: Bàn giao thêm/);
    goto('2027-03-21'); await end.runDue(); assert.strictEqual(state(), 'ACTIVE ACTIVE true WAIT_END', 'ngày cũ qua rồi vẫn đang làm'); assert.strictEqual(col.shiftRoster[2].status, 'SCHEDULED');
    good(await move('hr', '2027-03-23')); goto('2027-03-24'); await end.runDue(); assert.strictEqual(state(), 'INACTIVE TERMINATED false DONE'); assert.strictEqual(ct().terminationDate, '2027-03-23'); assert.strictEqual((await move('hr', '2027-03-30')).status, 409);
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); good(await move('hr', '2027-03-15')); assert.strictEqual(state(), 'INACTIVE TERMINATED true WAIT_LOCK'); assert.strictEqual(ct().terminationDate, '2027-03-15'); goto('2027-03-16'); await end.runDue(); assert.strictEqual(user().active, false);
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd()] }); good(await done()); goto('2027-03-21'); assert.strictEqual((await move('hr', '2027-03-30')).status, 409, 'đã qua ngày cuối, job chưa kịp chạy');
    reset('2027-03-15', { hrProcesses: [off()], laborContracts: [hd({ endPlan: { state: 'WAIT_END', lastDay: '2027-03-22', employeeCode: 'BL1' } })] }); good(await done()); assert.match(good(await move('hr', '2027-03-25')).warning, /hẹn chấm dứt riêng ngày 22\/03\/2027/);
  });
  await test('Đổi ngày Offboarding đã quyết toán phép: cùng năm thì tính lại; sang năm chưa có quỹ hoặc quỹ chưa chuyển phép cũ thì giữ số cũ và nhắc', async () => {
    const pay = () => pr().tasks[0].leavePayoutInfo, move = (lastDay) => api('hr', 'POST', '/records/hrProcesses/1/change-end-date', { lastDay, reason: 'x' }), bal = (year, o = {}) => ({ id: year, employeeCode: 'BL1', year, totalDays: 12, usedDays: 0, ...o });
    const start = async (balances) => { reset('2027-11-15', { hrProcesses: [off({ lastWorkingDate: '2027-11-30', tasks: [task(1, { templateId: 25, taskName: 'Quyết toán' })] })], laborContracts: [hd()], leaveBalances: balances }); good(await done()); }; await start([bal(2027)]); const first = pay().amount; assert(first > 0);
    let r = good(await move('2027-12-31')); assert.strictEqual(r.warning, null); assert(pay().amount > first, `${pay().amount} ${first}`); assert.match(pr().history.at(-1).detail, /Tiền quy đổi phép tính lại/); const full = pay().amount;
    r = good(await move('2028-01-15')); assert.match(r.warning, /giữ nguyên .*chưa có quỹ phép năm 2028/); assert.strictEqual(pay().amount, full); col.leaveBalances.push(bal(2028)); r = good(await move('2028-01-20')); assert.match(r.warning, /chưa chuyển phép năm trước/); assert.strictEqual(pay().amount, full);
    col.leaveBalances[1].carryDays = 5; r = good(await move('2028-01-25')); assert.strictEqual(r.warning, null); assert.notStrictEqual(pay().amount, full); good(await move('2027-12-31')); assert.strictEqual(pay().amount, full);
  });
  server.close(); console.log(`==== ${ok} passed, ${bad} failed ====`); process.exit(bad ? 1 : 0);
})();
