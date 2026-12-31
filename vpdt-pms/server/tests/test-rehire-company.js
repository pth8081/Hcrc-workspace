// tests/test-rehire-company.js — v33.86: tái tuyển phải chọn công ty (giữ mã cũ hoặc cấp mã tiếp theo của công ty khác) và cách tính thâm niên, ở cả Hồ Sơ Nhân Sự và Onboarding. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64); require('./_hrPinOpen');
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
store.insertRecord = async (c, rec) => { (col[c] ||= []).push(structuredClone(rec)); return structuredClone(rec); };
store.renameFieldValueInCollection = async (c, fn) => { col[c] = (col[c] || []).map(x => fn(x)); };
store.deleteRecordForCollection = async (c, id, check) => { const r = col[c].find(x => x.id === id); if (!r) throw new HttpError(404, 'không có'); await check(structuredClone(r)); col[c] = col[c].filter(x => x !== r); };
data.getAllAppData = async () => structuredClone(appData);
let writes = []; const locked = data.withLockedAppDataValue; let fail = null, before = null; data.withLockedAppDataValue = async (k, fn) => { writes.push(k); if (fail?.(k)) throw new Error('mất kết nối'); return locked(k, fn); };
const lockedRec = store.withLockedRecordForCollection; store.withLockedRecordForCollection = async (c, id, fn) => { if (fail?.(c)) throw new Error('mất kết nối'); const r = await lockedRec(c, id, fn); await before?.(c, id); return r; };
const ot = require('./_overtimeStoreStub')([]), end = require('../lib/employmentEnd'), ep = require('../lib/employeeProfile'), payroll = require('../lib/payroll');
const app = express(); app.use(express.json()); app.use('/api/create', require('../routes/create')); app.use('/api/records', require('../routes/records')); app.use('/api/hr-profile', require('../routes/employeeProfile')); app.use('/api/payroll', require('../routes/payroll'));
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
const A = 'Công ty HPR', B = 'Công ty BL', C = 'Công ty Mới', rh = require('../lib/rehire'), { createOnboardingProcessRecord: make } = require('../lib/hrProcessOnboardingCreate');
// NV cũ mã HPR137, vào 01/03/2015, nghỉ 31/10/2026. BL0003 là mã lớn nhất của công ty BL.
function world(o = {}) {
  reset('2027-03-15', { hrProcesses: [off({ id: 9, status: 'COMPLETED', employeeUsername: 'cu', offboardCode: 'HPR137', lastWorkingDate: '2026-10-31' })], laborContracts: [hd({ id: 5, code: 'HD5', employeeCode: 'HPR137', employeeUsername: 'cu', status: 'TERMINATED', startDate: '2015-03-01', terminationDate: '2026-10-31' })] });
  appData.orgChartVersions = [{ id: 'v1', status: 'APPLIED', nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Phòng IT', departmentRef: 'Phòng IT' }, { nodeId: 2, parentNodeId: 1, nodeType: 'POSITION', jobTitle: 'Nhân viên', requiresDept: true, positionKey: 'k2', headcount: 99 }] }];
  appData.legalEntities = [A, B, C]; appData.legalEntityCodes = { [A]: 'HPR', [B]: 'BL' }; appData.users.push(U('cu', {}, { active: false }));
  appData.employeeProfiles.push({ ...ep.defaultProfile('HPR137'), status: 'INACTIVE', username: 'cu', fullName: 'Người Cũ', nationalId: '001099000137', dateOfBirth: '1990-01-01', joinDateAtHcrc: '2015-03-01', taxCode: 'MST1', disciplinaryActions: [{ id: 1 }], positionKey: 'x', dept: 'Phòng IT', jobTitle: 'Nhân viên', ...o });
}
const again = (o, code = 'HPR137', u = 'hr') => api(u, 'POST', `/hr-profile/by-code/${code}/rehire`, { newStartDate: '2027-04-01', ...o }), OTHER = { company: 'OTHER', legalEntity: B }, OLD = { company: 'OLD' };
const lap = (rehire, o = {}) => make({ processType: 'ONBOARDING', employeeCode: 'HPR137', fullName: 'Người Cũ', nationalId: '001099000137', dateOfBirth: '1990-01-01', startDate: '2027-04-01', ...(rehire ? { rehire } : {}), ...o }, appData.users.find(x => x.username === 'hr'), structuredClone(appData));
const FORM = { employeeDept: 'Phòng IT', employeeJobTitle: 'Nhân viên', employeePosType: 'HO', phone: '0900000000', email: 'a@b.vn' };
const eq = assert.deepStrictEqual;
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Mã tiếp theo: theo mã lớn nhất của đúng công ty, tránh mã ở Onboarding và tên đăng nhập, giữ số chữ số', () => {
    eq(rh.nextCode('BL', ['BL1', 'BL0009', 'HPR999', 'bl12', 'BLX5']), { code: 'BL0013', max: 'BL0012' }); eq(rh.nextCode('HPR', ['HPR099', 'HPR7']), { code: 'HPR100', max: 'HPR099' }); eq(rh.nextCode('ABC', []), { code: 'ABC0001', max: '' });
    eq(rh.usedCodes([{ employeeCode: 'a' }], [{ employeeCode: 'b' }]), ['a', 'b']);
    eq(rh.nextCode('BL', ['BL0009'], ['bl0010', 'BL0011', 'bl202612']).code, 'BL0012'); // tên đăng nhập chỉ để tránh trùng, không làm nhảy số
  });
  await test('Khai chữ đầu mã: kiểm định dạng, không trùng, đúng quyền; đổi tên công ty thì đi theo; không lộ qua dữ liệu chung', async () => {
    world(); const put = (codes, u = 'hr') => api(u, 'PUT', '/hr-profile/company-codes', { codes });
    for (const [c, re] of [[{ [A]: 'H1' }, /2 đến 10 chữ cái/], [{ [A]: 'bl', [B]: 'BL' }, /đang khai cho cả/]]) { const r = await put(c); eq(r.status, 400); assert.match(r.body.error, re); }
    eq((await put({}, 'nv')).status, 403); eq((await api('nv', 'GET', '/hr-profile/company-codes')).status, 403);
    good(await put({ [A]: 'hpr', [B]: 'BL', [C]: 'MOI', 'Không có': 'XX' })); eq(appData.legalEntityCodes, { [A]: 'HPR', [B]: 'BL', [C]: 'MOI' });
    const v = good(await api('hr', 'GET', '/hr-profile/company-codes')); eq(v.companies.map(c => [c.prefix, c.max, c.next, c.count]), [['HPR', 'HPR137', 'HPR138', 1], ['BL', 'BL0003', 'BL0004', 3], ['MOI', '', 'MOI0001', 0]]); eq(v.canEdit, true);
    await require('../lib/catalogRename').renameCatalogEntry('legalEntities', C, 'Công ty Đổi Tên'); eq(appData.legalEntityCodes['Công ty Đổi Tên'], 'MOI'); eq(C in appData.legalEntityCodes, false);
    assert(require('fs').readFileSync(require.resolve('../routes/data'), 'utf8').includes("delete data[require('../lib/rehire').CODES_KEY]"));
  });
  await test('Thông tin để chọn: phải đúng giấy tờ hoặc ngày sinh; có mã sẽ cấp của từng công ty, ngày tính thâm niên', async () => {
    world(); const get = (q, u = 'hr') => api(u, 'GET', `/hr-profile/rehire-options?code=HPR137&${q}`);
    eq((await get('')).status, 404); eq((await get('nationalId=999')).status, 404); eq((await get('nationalId=001099000137', 'nv')).status, 403);
    const o = good(await get('nationalId=001099000137')); eq([o.company, o.joined, o.left, o.tenureBase, o.account], [A, '2015-03-01', '2026-10-31', '2015-03-01', { username: 'cu', locked: true }]);
    eq(o.companies, [{ name: B, prefix: 'BL', code: 'BL0004', back: false }, { name: C, prefix: '', code: '', back: false }]);
  });
  await test('Chưa chọn đủ thì không làm tiếp; công ty chưa khai mã, chọn lại công ty cũ, ngày trước ngày nghỉ đều chặn', async () => {
    for (const c of [{}, { company: 'OLD' }, { tenure: 'RESET' }, { company: 'X', tenure: 'RESET' }]) { world(); const r = await again(c); eq(r.status, 400); assert.match(r.body.error, /chọn tái tuyển vào công ty nào/); eq(r.body.rehireCode, 'HPR137'); eq(prof('HPR137').status, 'INACTIVE'); }
    for (const [c, re] of [[{ company: 'OTHER' }, /trong danh mục/], [{ company: 'OTHER', legalEntity: A }, /công ty cũ/], [{ company: 'OTHER', legalEntity: C }, /chưa khai chữ đầu/], [{ ...OLD, newStartDate: '2026-10-30' }, /31\/10\/2026/], [{ ...OLD, newStartDate: '2027-02-30' }, /hợp lệ/]]) { world(); const r = await again({ tenure: 'RESET', ...c }); eq(r.status, 400); assert.match(r.body.error, re); }
    world({ joinDateAtHcrc: null }); col.laborContracts = []; assert.match((await again({ ...OLD, tenure: 'CONTINUE' })).body.error, /chưa có ngày vào làm/); good(await again({ ...OLD, tenure: 'RESET' }));
  });
  await test('Công ty cũ: giữ đúng mã; thâm niên theo lựa chọn', async () => {
    for (const [tenure, base] of [['CONTINUE', '2015-03-01'], ['RESET', '2027-04-01']]) {
      world(); const r = good(await again({ ...OLD, tenure })), p = prof('HPR137'); eq([p.status, p.username, p.tenureBaseDate, p.legalEntity, p.rehire.tenure, p.movedTo ?? null, p.joinDateAtHcrc], ['ACTIVE', 'cu', base, A, tenure, null, '2015-03-01']);
      eq(appData.employeeProfiles.length, 4); assert.match(r.accountNote, /đang khoá/); const h = good(await api('hr', 'GET', '/hr-profile/by-code/HPR137/history')).events.filter(e => e.type === 'REHIRE'); eq(h.length, 1); assert.match(h[0].title, /giữ mã HPR137/);
    }
  });
  await test('Công ty khác: mã tiếp theo, chép thông tin cá nhân, không chép kỷ luật và chức vụ; tài khoản chuyển sang; hồ sơ cũ giữ nguyên là đã nghỉ', async () => {
    world(); col.laborContracts.push(hd({ id: 6, employeeCode: 'BL0004', employeeUsername: null, status: 'DRAFT' })); const r = good(await again({ ...OTHER, tenure: 'CONTINUE' })), n = prof('BL0004'), o = prof('HPR137');
    eq([n.status, n.username, n.fullName, n.nationalId, n.taxCode, n.legalEntity, n.joinDateAtHcrc, n.tenureBaseDate], ['ACTIVE', 'cu', 'Người Cũ', '001099000137', 'MST1', B, '2027-04-01', '2015-03-01']); eq([n.disciplinaryActions || [], n.positionKey ?? null], [[], null]);
    eq([o.status, o.username, o.movedTo, o.personKey === n.personKey, !!n.personKey], ['INACTIVE', null, 'BL0004', true, true]); assert.match(r.accountNote, /gán chức vụ/); eq(ct(6).employeeUsername, 'cu'); eq(ct(5).employeeUsername, 'cu');
    const g = good(await api('hr', 'GET', '/hr-profile/by-code/BL0004')); eq(g.previousCodes, [{ code: 'HPR137', company: A, from: '2015-03-01', to: '2026-10-31' }]);
    // Hồ sơ cũ không đưa ra tái tuyển nữa, tìm nhân sự cũ không thấy; sửa hồ sơ mới không báo trùng CCCD với chính người này; người khác thì báo trùng với mã đang làm.
    assert.match((await again({ ...OLD, tenure: 'RESET' })).body.error, /BL0004/); eq(good(await api('hr', 'GET', '/hr-profile/search-inactive?nationalId=001099000137')).results, []);
    good(await api('hr', 'PATCH', '/hr-profile/by-code/BL0004', { nationalId: '001099000137' })); const d = await api('hr', 'POST', '/hr-profile', { nationalId: '001099000137' }); eq(d.status, 409); assert.match(d.body.error, /BL0004/); eq(d.body.rehireCode, undefined);
    const last = require('../lib/hrMovement').movements(appData.employeeProfiles, col.laborContracts, col.hrProcesses).filter(x => ['HPR137', 'BL0004'].includes(x.profile.employeeCode)).map(x => x.stays.map(s => [s.join, s.leave])); eq(last, [[['2015-03-01', '2026-10-31']], [['2027-04-01', '']]]);
  });
  await test('Quay lại công ty từng làm: lấy lại đúng mã cũ của công ty đó', async () => {
    world(); good(await again({ ...OTHER, tenure: 'CONTINUE' })); prof('BL0004').status = 'INACTIVE'; col.laborContracts.push(hd({ id: 7, employeeCode: 'BL0004', employeeUsername: 'cu', status: 'TERMINATED', startDate: '2027-04-01', terminationDate: '2027-12-31' })); goto('2028-02-01');
    const o = good(await api('hr', 'GET', '/hr-profile/rehire-options?code=BL0004&nationalId=001099000137')); eq(o.companies.find(c => c.name === A), { name: A, prefix: 'HPR', code: 'HPR137', back: true });
    good(await again({ company: 'OTHER', legalEntity: A, tenure: 'CONTINUE', newStartDate: '2028-03-01' }, 'BL0004')); eq([prof('HPR137').status, prof('HPR137').username, prof('HPR137').movedTo, prof('BL0004').movedTo, prof('BL0004').username, prof('HPR137').tenureBaseDate], ['ACTIVE', 'cu', null, 'HPR137', null, '2015-03-01']);
  });
  await test('Trùng CCCD với người đã nghỉ: lỗi có mã để mở hộp thoại tái tuyển', async () => {
    world(); const r = await api('hr', 'POST', '/hr-profile', { nationalId: '001099000137' }); eq([r.status, r.body.rehireCode], [409, 'HPR137']);
  });
  // ----- Onboarding -----
  await test('Onboarding: chưa chọn thì chặn; sang công ty khác thì lập hồ sơ Nháp mã mới, tài khoản và hồ sơ cũ chưa đổi; kích hoạt mới có hiệu lực, theo ngày vào làm đang ghi', async () => {
    world(); await assert.rejects(lap(null, FORM), e => e.status === 400 && e.rehireCode === 'HPR137'); await assert.rejects(lap({ ...OTHER, tenure: 'RESET' }, { ...FORM, nationalId: '5', dateOfBirth: '2000-01-01' }), e => e.status === 403);
    for (const how of ['ACTIVATE', 'PATCH', 'COMPLETE']) {
      world(); const rec = await lap({ ...OTHER, tenure: 'RESET' }, FORM); eq([rec.employeeCode, rec.rehire.fromCode, rec.rehire.legalEntity], ['BL0004', 'HPR137', B]);
      let n = prof('BL0004'); eq([n.status, n.username, n.pendingRehire.tenure, n.taxCode, prof('HPR137').username, prof('HPR137').movedTo ?? null, n.rehire], ['DRAFT', null, 'RESET', 'MST1', 'cu', null, undefined]);
      await assert.rejects(lap({ ...OLD, tenure: 'RESET' }, FORM), e => e.status === 409 && /đang có quy trình Onboarding/.test(e.message));
      const p = col.hrProcesses.find(h => h.id === rec.id); p.startDate = '2027-04-10';
      if (how === 'ACTIVATE') good(await api('hr', 'POST', '/hr-profile/by-code/BL0004/activate-onboarding', {})); else if (how === 'PATCH') good(await api('hr', 'PATCH', '/hr-profile/by-code/BL0004', { currentAddress: 'HN' })); else ep.applyProcessCompletion(appData.employeeProfiles, p);
      n = prof('BL0004'); eq([n.status, n.username, n.pendingRehire, n.rehire.startDate, n.tenureBaseDate, n.joinDateAtHcrc, prof('HPR137').username, prof('HPR137').movedTo], ['ACTIVE', 'cu', null, '2027-04-10', '2027-04-10', '2027-04-10', null, 'BL0004'], how);
    }
  });
  await test('Onboarding công ty cũ giữ mã; huỷ quy trình thì hồ sơ cũ như chưa có gì; quy trình tái tuyển không đổi mã được', async () => {
    world(); let rec = await lap({ ...OLD, tenure: 'CONTINUE' }, FORM); eq([rec.employeeCode, prof('HPR137').status, prof('HPR137').pendingRehire.tenure], ['HPR137', 'INACTIVE', 'CONTINUE']);
    good(await api('hr', 'POST', `/records/hrProcesses/${rec.id}/cancel`, { reason: 'Không nhận việc' })); eq([prof('HPR137').status, prof('HPR137').pendingRehire, prof('HPR137').username, prof('HPR137').rehire], ['INACTIVE', null, 'cu', undefined]);
    for (const via of ['process', 'queue']) {
      world(); rec = await lap({ ...OTHER, tenure: 'CONTINUE' }, FORM); ep.linkAccount(appData.employeeProfiles, 'BL0004', 'cu', 'hr'); eq(prof('HPR137').username, null);
      good(via === 'process' ? await api('hr', 'POST', `/records/hrProcesses/${rec.id}/cancel`, { reason: 'x' }) : await api('hr', 'POST', '/hr-profile/by-code/BL0004/onboarding-queue/cancel', { reason: 'x' }));
      const o = prof('HPR137'); eq([o.username, o.status, o.movedTo ?? null, o.accountRelinkHistory], ['cu', 'INACTIVE', null, []], via); good(await again({ ...OLD, tenure: 'RESET' }));
    }
    world(); rec = await lap({ ...OTHER, tenure: 'CONTINUE' }, FORM); const e = await api('hr', 'POST', `/records/hrProcesses/${rec.id}/edit`, { employeeCode: 'BL0099' }); eq(e.status, 400); assert.match(e.body.error, /tái tuyển nên không đổi/);
  });
  await test('Quỹ phép: phép cơ bản từ ngày vào làm lại, ngày phép thâm niên theo lựa chọn; người không tái tuyển như cũ', () => {
    const at = require('../lib/attendance'), days = (p, f, y) => { const b = rh.leaveBasis(p, f); return at.computeAnnualLeaveDays(b.start, y, {}, b.senior); };
    const p = (tenureBaseDate) => ({ tenureBaseDate, rehire: { startDate: '2027-04-01' } });
    eq([days(p('2015-03-01'), null, 2027), days(p('2027-04-01'), null, 2027), days(p('2015-03-01'), null, 2028)], [11, 9, 14]); eq([days({}, '2015-03-01', 2027), at.computeAnnualLeaveDays('2015-03-01', 2027)], [14, 14]); eq(rh.leaveBasis({}, null), { start: null, senior: null });
  });
  // ----- Rà soát 33.86 -----
  await test('Form Onboarding đổi sang người khác mà còn lựa chọn cũ: chặn; đổi số giấy tờ của chính người đó (đúng tên và ngày sinh) thì được', async () => {
    world(); user('cu').name = 'Người Cũ'; await assert.rejects(lap({ ...OTHER, tenure: 'RESET' }, { ...FORM, fullName: 'Người Mới', nationalId: '001099000999' }), e => e.status === 403); await assert.rejects(lap({ ...OLD, tenure: 'RESET' }, { ...FORM, fullName: 'Người Mới', nationalId: '' }), e => e.status === 403); eq(prof('HPR137').nationalId, '001099000137');
    await assert.rejects(lap({ ...OTHER, tenure: 'RESET' }, { ...FORM, nationalId: '001099000999' }), e => e.status === 403, 'hai CCCD 12 số khác nhau');
    world({ nationalId: '011234567' }); user('cu').name = 'Người Cũ'; const rec = await lap({ ...OTHER, tenure: 'RESET' }, { ...FORM, fullName: 'người  cũ', nationalId: '001099000999' }); eq(prof(rec.employeeCode).nationalId, '001099000999');
  });
  await test('Huỷ quy trình tái tuyển: hồ sơ cũ không còn chờ kích hoạt, sửa hồ sơ không thành đang làm; dữ liệu huỷ từ trước cũng vậy', async () => {
    world({ processId: 3 }); const rec = await lap({ ...OLD, tenure: 'RESET' }, FORM); eq(prof('HPR137').onboardingQueueStatus, 'PENDING'); good(await api('hr', 'POST', `/records/hrProcesses/${rec.id}/cancel`, { reason: 'x' })); eq([prof('HPR137').onboardingQueueStatus, prof('HPR137').processId], [null, 3]);
    good(await api('hr', 'PATCH', '/hr-profile/by-code/HPR137', { currentAddress: 'HN' })); eq(prof('HPR137').status, 'INACTIVE');
    world({ onboardingQueueStatus: 'PENDING', processId: 77 }); col.hrProcesses.push({ id: 77, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'HPR137', history: [], tasks: [] }); eq((await api('hr', 'POST', '/hr-profile/by-code/HPR137/activate-onboarding', {})).status, 400); good(await api('hr', 'PATCH', '/hr-profile/by-code/HPR137', { currentAddress: 'HN' })); eq(prof('HPR137').status, 'INACTIVE');
    world({ onboardingQueueStatus: 'PENDING', processId: 78 }); col.hrProcesses.push({ id: 78, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'HPR137', history: [], tasks: [] }); good(await api('hr', 'POST', '/hr-profile/by-code/HPR137/activate-onboarding', {})); eq(prof('HPR137').status, 'ACTIVE'); // lập trước v33.86, đang chạy dở
  });
  await test('Tài khoản đã sang mã mới: hồ sơ cũ vẫn giữ họ tên, đơn vị lúc nghỉ; Offboarding cũ ghi đúng mã cũ', async () => {
    world({ dept: null }); delete col.hrProcesses[0].offboardCode; Object.assign(user('cu'), { name: 'Người Cũ', dept: 'Siêu thị 1', posType: 'STORE' }); good(await again({ ...OTHER, tenure: 'RESET' })); user('cu').dept = 'Phòng IT';
    const o = prof('HPR137'); eq(o.leftIdentity, { name: 'Người Cũ', dept: 'Siêu thị 1', posType: 'STORE', jobTitle: 'Nhân viên' }); eq(ep.resolveProfileDisplayName(o, appData.users, []), 'Người Cũ'); eq(require('../lib/hrMovement').withDept([o], appData.users, [])[0].dept, 'Siêu thị 1'); const st = require('../lib/hrMovement').movements(appData.employeeProfiles, col.laborContracts, col.hrProcesses).find(x => x.profile === o).stays; eq(st.map(s => s.leave), ['2026-10-31']);
    // Tài khoản từng của người khác nghỉ năm 2014: lần nghỉ đó vẫn của người ấy.
    world(); delete col.hrProcesses[0].offboardCode; col.hrProcesses.push(off({ id: 3, status: 'COMPLETED', employeeUsername: 'cu', lastWorkingDate: '2014-01-31' })); appData.employeeProfiles.push({ ...ep.defaultProfile('HPR001'), status: 'INACTIVE', joinDateAtHcrc: '2010-01-01', accountRelinkHistory: [{ oldUsername: 'cu', newUsername: null, relinkedAt: '08:00:00 05/02/2014' }] });
    good(await again({ ...OTHER, tenure: 'RESET' })); const of = (c) => require('../lib/hrMovement').movements(appData.employeeProfiles, col.laborContracts, col.hrProcesses).find(x => x.profile.employeeCode === c).stays.map(s => [s.join, s.leave]); eq(of('HPR001'), [['2010-01-01', '2014-01-31']]); eq(of('HPR137'), [['2015-03-01', '2026-10-31']]);
    world(); Object.assign(col.hrProcesses[0], { status: 'IN_PROGRESS' }); delete col.hrProcesses[0].offboardCode; good(await again({ ...OTHER, tenure: 'RESET' })); eq(col.hrProcesses[0].offboardCode, 'HPR137'); // còn dở thì ghi mã cũ
  });
  await test('Huỷ ở hàng đợi: hồ sơ cũ vẫn trong danh sách là đã nghỉ, tái tuyển lại thì hiện; người mới chưa có tài khoản đã nghỉ thì huỷ quy trình không mất tên; nghỉ rồi thì sửa hồ sơ không thành đang làm', async () => {
    world({ processId: 3 }); const rec = await lap({ ...OLD, tenure: 'RESET' }, FORM); good(await api('hr', 'POST', '/hr-profile/by-code/HPR137/onboarding-queue/cancel', { reason: 'x' })); eq([prof('HPR137').onboardingQueueStatus, prof('HPR137').processId, col.hrProcesses.find(h => h.id === rec.id).status], [null, 3, 'CANCELLED']);
    const row = async (c) => good(await api('hr', 'GET', '/hr-profile')).profiles.find(p => p.employeeCode === c); assert(await row('HPR137')); good(await again({ ...OLD, tenure: 'RESET' })); eq((await row('HPR137')).status, 'ACTIVE');
    world(); user('cu').name = 'Người Cũ'; good(await again({ ...OTHER, tenure: 'RESET' })); eq((await row('HPR137')).leftIdentity.name, 'Người Cũ');
    world(); appData.employeeProfiles.push({ ...ep.defaultProfile('BL0009'), status: 'INACTIVE', processId: 50, onboardingQueueStatus: 'PENDING' }); col.hrProcesses.push({ id: 50, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'BL0009', fullName: 'Người B', creator: 'hr', tasks: [], history: [] }); good(await api('hr', 'POST', '/records/hrProcesses/50/cancel', { reason: 'x' })); eq([prof('BL0009').processId, prof('BL0009').onboardingQueueStatus], [50, null]);
    Object.assign(prof('BL0009'), { onboardingQueueStatus: 'PENDING' }); col.hrProcesses.find(h => h.id === 50).status = 'COMPLETED'; good(await api('hr', 'PATCH', '/hr-profile/by-code/BL0009', { currentAddress: 'HN' })); eq(prof('BL0009').status, 'INACTIVE');
  });
  await test('Pháp nhân đã khai khác chữ đầu của mã: theo pháp nhân, giữ mã cũ thì không đổi pháp nhân', async () => {
    world({ employeeCode: 'BL0500', legalEntity: A }); col.hrProcesses = []; col.laborContracts = []; const o = good(await api('hr', 'GET', '/hr-profile/rehire-options?code=BL0500&nationalId=001099000137')); eq([o.company, o.companies.map(c => c.name)], [A, [B, C]]);
    good(await again({ ...OLD, tenure: 'RESET' }, 'BL0500')); eq(prof('BL0500').legalEntity, A);
  });
  await test('Sửa ngày vào làm sau khi đã kích hoạt: ngày vào, thâm niên đổi theo; đã có mã đang làm cùng CCCD thì chặn; đổi mã nhân viên thì hồ sơ cũ trỏ theo', async () => {
    world(); const rec = await lap({ ...OTHER, tenure: 'RESET' }, FORM); good(await api('hr', 'POST', '/hr-profile/by-code/BL0004/activate-onboarding', {})); good(await api('hr', 'POST', `/records/hrProcesses/${rec.id}/edit`, { startDate: '2027-07-01' })); let n = prof('BL0004'); eq([n.rehire.startDate, n.tenureBaseDate, n.joinDateAtHcrc, n.rehireLog.map(x => x.startDate)], ['2027-07-01', '2027-07-01', '2027-07-01', ['2027-07-01']]);
    ep.renameEmployeeCode(appData.employeeProfiles, 'BL0004', 'BL0044', 'hr'); eq([prof('HPR137').movedTo, prof('BL0044').rehire.code], ['BL0044', 'BL0044']);
    world(); prof('BL2').nationalId = '001099000137'; assert.match((await again({ ...OTHER, tenure: 'RESET' })).body.error, /đang làm việc với mã BL2/);
  });
  await test('Chỉ có quyền Onboarding: mở được hộp thoại khi đúng CCCD, không theo ngày sinh; không xem được bảng mã công ty', async () => {
    world(); appData.users.push(U('td', { hrOnboardingManage: true })); const get = (q) => api('td', 'GET', `/hr-profile/rehire-options?code=HPR137&${q}`); assert.strictEqual((await get('dateOfBirth=1990-01-01')).status, 404); eq(good(await get('nationalId=001099000137')).canSetCodes, false); eq((await api('td', 'GET', '/hr-profile/company-codes')).status, 403);
  });
  await test('Phiếu lương: tái tuyển sang mã mới vẫn tự xem được phiếu ở mã cũ; người khác không xem được', async () => {
    world(); good(await again({ ...OTHER, tenure: 'RESET' })); user('cu').active = true; col.payrollPeriods = [{ id: 1, status: 'PUBLISHED', periodName: 'T3', periodMonth: 3, periodYear: 2027 }]; col.payslips = [{ id: 1, periodId: 1, employeeCode: 'HPR137', periodMonth: 3, periodYear: 2027, netPay: 10, viewedByEmployeeAt: 'x', details: [] }, { id: 2, periodId: 1, employeeCode: 'BL0004', periodMonth: 3, periodYear: 2027, netPay: 20, viewedByEmployeeAt: 'x', details: [] }, { id: 3, periodId: 1, employeeCode: 'BL1', periodMonth: 3, periodYear: 2027, netPay: 30, viewedByEmployeeAt: 'x', details: [] }];
    eq(good(await api('cu', 'GET', '/payroll/my-payslips')).payslips.map(p => [p.employeeCode, p.netPay]), [['HPR137', 10], ['BL0004', 20]]); for (const [q, v] of [['', 20], ['?code=HPR137', 10], ['?code=BL1', 20]]) eq(good(await api('cu', 'GET', `/payroll/my-payslips/1${q}`)).payslip.netPay, v); eq(good(await api('nv', 'GET', '/payroll/my-payslips')).payslips, [{ id: 3, periodId: 1, periodMonth: 3, periodYear: 2027, netPay: 30, viewedByEmployeeAt: 'x' }]);
  });
  server.close(); console.log(`==== ${ok} passed, ${bad} failed ====`); process.exit(bad ? 1 : 0);
})();
