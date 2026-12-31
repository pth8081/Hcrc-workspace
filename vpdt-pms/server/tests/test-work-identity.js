// tests/test-work-identity.js — v33.84: tài khoản chưa liên kết Hồ Sơ Nhân Sự vẫn dùng được Công & Phép (phép, giải trình, làm thêm); liên kết xong thì dữ liệu sang mã thật.
// Route THẬT, CSDL giả. Đồng hồ: 10:00 thứ Hai 15/03/2027. Phần KPI: test-kpi-eligibility.js.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express'), eq = assert.strictEqual;
const RealDate = Date, NOW = new RealDate(2027, 2, 15, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const MK = 'Marketing', U = (username, o = {}) => ({ id: username, username, name: `Tên ${username}`, dept: MK, posType: 'HO', jobTitle: 'Nhân viên', perms: {}, active: true, ...o });
// tuan: tên đăng nhập thường; bl533: tên đăng nhập chính là mã; bl700: hồ sơ BL700 có nhưng chưa liên kết; cu: đã nghỉ; khoa: tài khoản khoá; kho: bị tắt module
const users = [U('tuan'), U('bl533'), U('bl700'), U('ql', { jobTitle: 'Trưởng phòng' }), U('hr', { dept: 'Nhân Sự', perms: { hrAttendanceManage: true, hrProfileManage: true } }), U('cu'), U('khoa', { active: false }), U('kho', { perms: { moduleAccess: { hrAttendance: false } } })], by = Object.fromEntries(users.map(u => [u.username, u]));
const profiles = () => [{ employeeCode: 'BL2', username: 'ql', status: 'ACTIVE' }, { employeeCode: 'BL3', username: 'hr', status: 'ACTIVE' }, { employeeCode: 'BL700', username: null, status: 'ACTIVE', fullName: 'Có hồ sơ' }, { employeeCode: 'BL9', username: 'cu', status: 'INACTIVE' }];
const appData = { users, employeeProfiles: profiles(), stores: [], hoLocationCodes: { HO: 'HO01' }, publicHolidays: [], formTemplates: {}, attendanceFlow: { deptRules: [{ id: 1, depts: [MK], levels: [{ usernames: ['ql'] }] }], storeLevels: [] }, attendanceHoConfig: { startTime: '08:00', endTime: '17:00', breakMinutes: 60, standardHoursPerDay: 8 }, shiftTemplates: [],
  attendanceSourceConfig: { enabled: true, host: 'h', port: 1433, database: 'd', user: 'u', passwordEnc: 'x', syncFrom: '2027-03-01', view: 'dbo.v', colStore: 'a', colEmployee: 'b', colTime: 'c' } };
const mod = (rel, exports) => { const f = require.resolve(rel); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
mod('../lib/notifications', { notifyUsers: async () => {} }); mod('../lib/uploadedFiles', { assertPayloadFileUrlsOwnedByUser: async () => {} });
const w = require('./_attendanceBoardWorld')({ appData, collections: {} }), col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
store.createForCollectionSerialized = async (c, key, fn) => { const rec = await fn(structuredClone(col[c] ||= [])); rec.id = 1 + Math.max(0, ...col[c].map(r => r.id)); col[c].push(rec); return structuredClone(rec); };
store.getTrashItems = async () => []; store.getAllForCollectionCached = store.getAllForCollection; data.getAllAppData = async () => structuredClone(appData);
const table = require('./_overtimeStoreStub')([]), kpi = require('./_kpiReviewStoreStub')(), W = require('../lib/workIdentity');
const app = express(); app.use(express.json()); for (const [p, f] of [['create', 'create'], ['records', 'records'], ['annual-leave', 'annualLeave'], ['overtime', 'overtime'], ['attendance-board', 'attendanceBoard'], ['hr-profile', 'employeeProfile']]) app.use(`/api/${p}`, require(`../routes/${f}`));
let port; const api = async (u, method, url, body) => { w.user = by[u]; const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const must = async (...a) => { const r = await api(...a); eq(r.status, 200, `${a.slice(0, 3).join(' ')} → ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
let ok = 0, bad = 0;
const test = async (n, fn) => {
  for (const c of ['hrProcesses', 'leaveRequests', 'leaveBalances', 'payrollPeriods', 'shiftRoster', 'attendanceRecords', 'shiftSwapRequests', 'laborContracts']) col[c] = [];
  appData.employeeProfiles = profiles(); table.rows = []; kpi.reviews = []; kpi.events = []; w.drafts.map.clear(); w.logs.length = 0; w.punches.length = 0; delete appData.attendanceSyncState;
  try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 8).join('\n')}`); }
};
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Mã dùng tạm: theo tên đăng nhập, hồ sơ chưa liên kết cùng mã, không đụng hồ sơ thật và người đã nghỉ', async () => {
    const list = profiles(), out = W.withAccounts(list, users), codeOf = (u) => out.find(p => p.username === u)?.employeeCode;
    eq(codeOf('tuan'), 'TK-tuan'); eq(codeOf('bl533'), 'BL533'); eq(codeOf('bl700'), 'BL700'); eq(out.filter(p => p.employeeCode === 'BL700').length, 1); eq(codeOf('khoa'), undefined); eq(codeOf('kho'), undefined); eq(out.filter(p => p.username === 'cu').length, 1); eq(out.find(p => p.username === 'cu').status, 'INACTIVE');
    assert.deepStrictEqual(list, profiles(), 'danh sách gốc giữ nguyên'); eq(W.withAccounts(list, users), out, 'cùng dữ liệu thì dùng lại'); eq(W.withAccounts([{ employeeCode: 'BL533', username: 'nguoikhac', status: 'ACTIVE' }], [by.bl533]).at(-1).employeeCode, 'TK-bl533', 'mã đã của người khác');
    eq(W.withAccounts([{ employeeCode: 'BL533', username: null, status: 'INACTIVE' }], [by.bl533]).at(-1).employeeCode, 'TK-bl533', 'mã của người đã nghỉ thì không nhận'); assert.deepStrictEqual(W.withAccounts(null, null), []);
  });
  await test('Chưa có hồ sơ: mở được màn Của Tôi, nộp đơn nghỉ, quản lý duyệt được; người đã nghỉ và tài khoản tắt module vẫn bị chặn', async () => {
    const me = await must('tuan', 'GET', '/attendance-board/me'); eq(me.employeeCode, 'TK-tuan'); eq(me.notLinked, true); const s = await must('tuan', 'GET', '/attendance-board/self?from=2027-03-01&to=2027-03-15'); eq(s.noProfile, undefined); assert(s.rows.length > 0);
    await must('tuan', 'GET', '/annual-leave/form'); const D = { typeId: 'UNPAID', unit: 'DAY', fromDate: '2027-03-16', toDate: '2027-03-16', reason: 'việc nhà' }; assert.match((await must('tuan', 'POST', '/annual-leave/preview', D)).text, /không hưởng lương/);
    const { item } = await must('tuan', 'POST', '/create/leaveRequests', D); eq(item.employeeCode, 'TK-tuan'); eq((await api('tuan', 'POST', `/records/leaveRequests/${item.id}/approve`, {})).status, 403, 'không tự duyệt');
    const done = await must('ql', 'POST', `/records/leaveRequests/${item.id}/approve`, {}); eq(done.item.employeeName, 'Tên tuan'); await must('hr', 'POST', `/records/leaveRequests/${item.id}/approve`, {}); eq(col.leaveRequests[0].status, 'APPROVED');
    eq(col.leaveRequests[0].employeeCode, 'TK-tuan'); eq((await api('cu', 'POST', '/create/leaveRequests', D)).status, 400); eq((await api('kho', 'GET', '/attendance-board/me')).status, 403);
    eq((await api('tuan', 'POST', '/create/leaveRequests', { ...D, typeId: 'ANNUAL' })).status, 400, 'chưa có quỹ phép thì vẫn báo'); assert.deepStrictEqual(appData.employeeProfiles, profiles(), 'không ghi gì vào Hồ Sơ Nhân Sự');
  });
  await test('Giải trình công và làm thêm: gửi được, quản lý duyệt được', async () => {
    appData.attendanceSyncState = { dataDays: ['2027-03-12'] }; await must('tuan', 'POST', '/attendance-board/explain', { workDate: '2027-03-12', type: 'FORGOT', reason: 'quên chấm', timeIn: '08:00', timeOut: '17:00' });
    const p = await must('ql', 'GET', '/attendance-board/pending'); assert(JSON.stringify(p).includes('TK-tuan')); await must('ql', 'POST', '/attendance-board/decide', { employeeCode: 'TK-tuan', workDate: '2027-03-12', approve: true, action: 'approve' });
    const r = await must('tuan', 'POST', '/overtime', { workDate: '2027-03-16', startTime: '18:00', endTime: '20:00', content: 'kiểm kê', wish: 'PAY' }); eq(table.rows[0].employeeCode, 'TK-tuan'); assert(r); eq((await must('tuan', 'GET', '/overtime/mine')).requests.length, 1);
  });
  await test('Máy chấm công: tên đăng nhập là mã nhân viên thì vào công ngay, không cần hồ sơ', async () => {
    w.punches.push(...['08:00:00', '17:05:00'].map(t => ({ code: 'BL533', store: 'HO01', at: `2027-03-12 ${t}` })), { code: 'BL999', store: 'HO01', at: '2027-03-12 08:00:00' }); const r = await w.sync({ force: true }).catch(e => ({ error: e.message })); assert(!r.error, r.error); eq(col.attendanceRecords.filter(x => x.employeeCode === 'BL533').length, 1, JSON.stringify(r)); assert(!col.attendanceRecords.some(x => x.employeeCode === 'BL999'));
    const s = await must('bl533', 'GET', '/attendance-board/self?from=2027-03-12&to=2027-03-12'); assert(s.rows[0].checkInTime || s.rows[0].in || JSON.stringify(s.rows[0]).includes('08:00'), JSON.stringify(s.rows[0]).slice(0, 300));
  });
  await test('Nhân Sự liên kết hồ sơ: đơn, làm thêm, giải trình, KPI sang mã thật; trùng ngày thì giữ giờ chấm của mã thật và mang giải trình sang', async () => {
    appData.employeeProfiles.push({ employeeCode: 'BL800', username: null, status: 'ACTIVE' }); const T = 'TK-tuan';
    col.leaveRequests = [{ id: 1, employeeCode: T, status: 'APPROVED', leaveType: 'UNPAID', fromDate: '2027-03-02', toDate: '2027-03-02' }, { id: 2, employeeCode: 'BL2', status: 'APPROVED', leaveType: 'UNPAID', fromDate: '2027-03-02', toDate: '2027-03-02' }]; col.leaveBalances = [{ id: 1, employeeCode: T, year: 2027, totalDays: 5 }, { id: 2, employeeCode: 'BL800', year: 2027, totalDays: 12 }];
    col.attendanceRecords = [{ id: 1, employeeCode: T, workDate: '2027-03-03', explain: { status: 'APPROVED' } }, { id: 2, employeeCode: 'BL800', workDate: '2027-03-03', checkInTime: 'x' }, { id: 3, employeeCode: T, workDate: '2027-03-04', explain: { status: 'PENDING' } }]; col.shiftSwapRequests = [{ id: 1, requesterEmployeeCode: 'BL2', targetEmployeeCode: T }];
    table.rows = [{ id: 1, employeeCode: T, workDate: '2027-03-05', status: 'PENDING' }]; w.drafts.map.set(`${T}|2027-03-08`, { type: 'FORGOT' }); kpi.reviews = [{ id: 1, employeeCode: T, month: '2027-02', status: 'DRAFT' }]; kpi.events = [{ id: 1, employeeCode: T, date: '2027-02-10' }];
    await must('hr', 'POST', '/hr-profile/by-code/BL800/link-account', { username: 'tuan' }); eq(col.leaveRequests.map(r => r.employeeCode).join(), 'BL800,BL2'); eq(col.leaveBalances.find(b => b.id === 2).totalDays, 12); eq(col.leaveBalances.filter(b => b.employeeCode === 'BL800').length, 1, 'không thành hai quỹ cùng năm');
    eq(col.attendanceRecords.find(r => r.id === 2).explain.status, 'APPROVED'); eq(col.attendanceRecords.find(r => r.id === 2).checkInTime, 'x'); eq(col.attendanceRecords.find(r => r.id === 3).employeeCode, 'BL800'); eq(col.attendanceRecords.filter(r => r.employeeCode === 'BL800' && r.workDate === '2027-03-03').length, 1); eq(col.shiftSwapRequests[0].targetEmployeeCode, 'BL800');
    eq(table.rows[0].employeeCode, 'BL800'); assert(w.drafts.map.has('BL800|2027-03-08')); eq(kpi.reviews[0].employeeCode, 'BL800'); assert(w.logs.some(l => l.actionType === 'ADOPT_ACCOUNT_DATA' && l.status === 'SUCCESS')); eq((await must('tuan', 'GET', '/attendance-board/me')).notLinked, false);
  });
  await test('Mã đang là của hồ sơ thật thì không bao giờ bị chuyển; lỗi khi chuyển không làm hỏng việc liên kết', async () => {
    col.leaveRequests = [{ id: 1, employeeCode: 'BL2', status: 'APPROVED' }]; eq((await W.moveCodes([{ from: 'BL2', to: 'BL800' }])).length, 0); eq(col.leaveRequests[0].employeeCode, 'BL2'); assert.deepStrictEqual(W.pairsFor('bl533', 'BL533'), [{ from: 'TK-bl533', to: 'BL533' }]);
    appData.employeeProfiles.push({ employeeCode: 'BL801', username: null, status: 'ACTIVE' }); col.leaveRequests = [{ id: 1, employeeCode: 'TK-tuan' }]; const real = store.renameFieldValueInCollection, err = console.error; store.renameFieldValueInCollection = async () => { throw new Error('mất kết nối'); }; console.error = () => {};
    try { await must('hr', 'POST', '/hr-profile/by-code/BL801/link-account', { username: 'tuan' }); } finally { store.renameFieldValueInCollection = real; console.error = err; } assert(w.logs.some(l => l.actionType === 'ADOPT_ACCOUNT_DATA' && l.status === 'FAILURE')); eq(appData.employeeProfiles.at(-1).username, 'tuan');
  });
  await test('Lỗi giữa chừng thì tự chạy lại tới khi xong; hai mã nguồn cùng có quỹ phép không tạo dòng trùng', async () => {
    delete appData[W.PENDING_KEY]; const T = 'TK-tuan', real = store.renameFieldValueInCollection, err = console.error; col.leaveRequests = [{ id: 1, employeeCode: T }]; table.rows = [{ id: 1, employeeCode: T, workDate: '2027-03-05' }]; console.error = () => {};
    store.renameFieldValueInCollection = async (c, ...a) => { if (c === 'leaveBalances') throw new Error('mất kết nối'); return real(c, ...a); }; await W.adoptAccounts([{ from: T, to: 'BL700' }], by.hr); eq(col.leaveRequests[0].employeeCode, 'BL700'); eq(table.rows[0].employeeCode, T, 'dở dang'); eq(appData[W.PENDING_KEY].length, 1); eq(await W.retryMoves(), 0); eq(appData[W.PENDING_KEY].length, 1, 'chưa được thì giữ lại');
    store.renameFieldValueInCollection = real; console.error = err; eq(await W.retryMoves(), 1); eq(table.rows[0].employeeCode, 'BL700'); eq(appData[W.PENDING_KEY].length, 0); eq(await W.retryMoves(), 0);
    col.leaveBalances = [{ id: 1, employeeCode: 'BL533', year: 2027 }, { id: 2, employeeCode: 'TK-bl533', year: 2027 }]; await W.moveCodes(W.pairsFor('bl533', 'BL900')); eq(col.leaveBalances.filter(b => b.employeeCode === 'BL900').length, 1);
  });
  await test('Hai người đổi tên đăng nhập cho nhau thì dữ liệu không lẫn; xoá tài khoản thì người mới trùng tên không thấy dữ liệu cũ', async () => {
    table.rows = [{ id: 1, employeeCode: 'TK-a', workDate: '2027-03-05' }, { id: 2, employeeCode: 'TK-b', workDate: '2027-03-05' }]; col.leaveRequests = [{ id: 1, employeeCode: 'TK-a' }, { id: 2, employeeCode: 'TK-b' }]; await W.moveCodes([{ from: 'TK-a', to: 'TK-b' }, { from: 'TK-b', to: 'TK-a' }]); eq(table.rows.map(r => r.employeeCode).join(), 'TK-b,TK-a'); eq(col.leaveRequests.map(r => r.employeeCode).join(), 'TK-b,TK-a');
    const m = W.archiveMove('a', '20270315'), long = 'x'.repeat(45); eq(m.to, 'TK-a#20270315'); assert.notStrictEqual(W.archiveMove(`${long}1`).to, W.archiveMove(`${long}2`).to); assert(W.archiveMove(long).to.length <= 50); await W.moveCodes([m]); eq(table.rows.map(r => r.employeeCode).join(), 'TK-b,TK-a#20270315');
  });
  await test('Đổi tên cho nhau hoặc nối tiếp mà lỗi ở bất kỳ lần ghi nào: tự thử lại xong thì dữ liệu ai vẫn của người đó, không sót mã trung gian', async () => {
    const R = store.renameFieldValueInCollection, err = console.error, ot = require('../lib/overtimeStore'), O = ot.renameOvertimeEmployee, K = require('../lib/kpiReviewStore'), KR = K.renameReviewEmployee; console.error = () => {};
    const chains = [[{ from: 'TK-a', to: 'TK-b' }, { from: 'TK-b', to: 'TK-a' }], [{ from: 'TK-a', to: 'TK-b' }, { from: 'TK-b', to: 'TK-c' }]]; let cases = 0;
    try {
      for (const moves of chains) for (let at = 1; at < 60; at++) {
        let n = 0; const trip = () => { if (++n === at || n === at + 3) throw new Error('mất kết nối'); }; delete appData[W.PENDING_KEY]; // lỗi hai lần, lượt thử lại đầu cũng có thể lỗi
        const seed = (o) => ['TK-a', 'TK-b'].map((c, i) => ({ id: i + 1, employeeCode: c, own: c, ...o })); col.leaveRequests = seed(); col.leaveBalances = seed({ year: 2027 }); col.attendanceRecords = seed({ workDate: '2027-03-03' }); col.shiftRoster = seed({ workDate: '2027-03-03' }); table.rows = seed({ workDate: '2027-03-05' }); kpi.reviews = seed({ month: '2027-02' });
        store.renameFieldValueInCollection = async (...a) => { trip(); return R(...a); }; ot.renameOvertimeEmployee = async (...a) => { trip(); return O(...a); }; K.renameReviewEmployee = async (...a) => { trip(); return KR(...a); };
        await W.adoptAccounts(moves, by.hr); for (let k = 0; k < 4; k++) await W.retryMoves(); const want = Object.fromEntries(moves.map(m => [m.from, m.to]));
        for (const [name, rows] of Object.entries({ don: col.leaveRequests, quy: col.leaveBalances, cong: col.attendanceRecords, ca: col.shiftRoster, ot: table.rows, kpi: kpi.reviews })) for (const r of rows) eq(r.employeeCode, want[r.own], `${name} của ${r.own}, lỗi ở lần ghi ${at}`);
        eq((appData[W.PENDING_KEY] || []).length, 0); cases++; if (n < at) break;
      }
    } finally { store.renameFieldValueInCollection = R; ot.renameOvertimeEmployee = O; K.renameReviewEmployee = KR; console.error = err; }
    assert(cases > 40, `mới thử ${cases} ca`);
    appData[W.PENDING_KEY] = [{ id: 'cu', steps: [{ from: 'TK-a', to: 'BL2' }] }]; await W.adoptAccounts([{ from: 'TK-a', to: 'BL700' }], by.hr); eq(appData[W.PENDING_KEY].length, 0, 'liên kết sang mã khác thì bỏ việc cũ');
  });
  await test('Mã tạm TK- không có trên máy chấm công: danh sách chung không ghi vắng oan; màn của chính mình vẫn giải trình được; tài khoản admin gốc không tính là nhân viên', async () => {
    const B = require('../routes/attendanceBoard'), people = await B.loadPeople({ allUsers: users }), of = (u) => people.profiles.find(p => p.username === u); eq(B.toEmployee(of('tuan'), people).active, false); eq(B.toEmployee(of('tuan'), people, true).active, true); eq(B.toEmployee(of('bl533'), people).active, true); eq(B.toEmployee(of('ql'), people).active, true, 'người đã liên kết giữ nguyên');
    eq(W.withAccounts([], [U('admin', { perms: { admin: true } })]).length, 0);
  });
  server.close(); console.log(`==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); process.exit(bad ? 1 : 0);
})();
