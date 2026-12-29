// tests/test-explain-month.js — v33.29: điền giải trình từng ngày thì chỉ lưu, gửi duyệt cả tháng một lần; quản lý và Nhân Sự duyệt cả phiếu tháng. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express'), eq = assert.strictEqual, same = assert.deepStrictEqual;
const RealDate = Date; let NOW = new RealDate(2026, 11, 28, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const U = (username, name, dept, jobTitle, perms = {}) => ({ username, name, dept, jobTitle, posType: 'HO', perms, active: true });
const users = [U('nv', 'Nguyễn Văn An', 'IT', 'Nhân viên'), U('nv2', 'Lê Bình', 'IT', 'Nhân viên'), U('tp', 'Trần Hà', 'IT', 'Trưởng phòng'), U('tp2', 'Đỗ Quân', 'Kế Toán', 'Trưởng phòng'), U('hr', 'Nhân Sự', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true }), U('hr2', 'Nhân Sự 2', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true })];
const by = Object.fromEntries(users.map(u => [u.username, u])), CODE = Object.fromEntries(users.map((u, i) => [u.username, `BL${i + 1}`])), D = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const appData = { users, employeeProfiles: users.map(u => ({ employeeCode: CODE[u.username], username: u.username, status: 'ACTIVE', fullName: u.name })), depts: ['IT', 'Kế Toán', 'Nhân Sự'], stores: [], attendanceHoConfig: { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 }, publicHolidays: [], shiftTemplates: [] };
const notes = [], nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (u, t, title, msg) => { notes.push({ to: [...u].sort().join(), title, msg }); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: { hrProcesses: [], leaveRequests: [], payrollPeriods: [], shiftRoster: [], attendanceRecords: [] } }), col = w.collections;
const app = express(); app.use(express.json()); app.use('/api', require('../routes/attendanceBoard'));
let port; const api = async (u, method, url, body) => { w.user = by[u]; const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const rec = (u, d) => col.attendanceRecords.find(r => r.employeeCode === CODE[u] && r.workDate === d), work = (u, d, a, b) => { const at = (t) => (t ? new RealDate(`${d}T${t}:00`).toISOString() : null); col.attendanceRecords.push({ id: col.attendanceRecords.length + 1, employeeCode: CODE[u], workDate: d, recordType: 'WORK', workModel: 'OFFICE_HOURS', checkInTime: at(a), checkOutTime: at(b) }); };
const draft = (u, d, o = {}) => api(u, 'POST', '/explain-draft', { workDate: d, type: 'LATE', reason: 'Kẹt xe', ...o }), send = (u, month = '2026-12') => api(u, 'POST', '/explain-month', { month });
const self = async (u, m = '2026-12') => { const r = await api(u, 'GET', `/self?from=${m}-01&to=${m}-${m === '2026-12' ? 31 : 30}`); return Object.fromEntries(r.body.rows.map(x => [x.workDate, x])); }, pend = async (u) => (await api(u, 'GET', '/pending')).body.rows;
const items = async (u, act) => (await pend(u)).map(r => ({ workDate: r.workDate, sentAt: r.explain.sentAt, ...(typeof act === 'function' ? act(r) : act) })), decide = (u, list, who = 'nv') => api(u, 'POST', '/decide-month', { employeeCode: CODE[who], items: list });
let ok = 0, bad = 0;
const test = async (n, fn) => {
  col.attendanceRecords = []; col.payrollPeriods = []; col.leaveRequests = []; notes.length = 0; w.drafts.map.clear(); w.drafts.missing = false; NOW = new RealDate(2026, 11, 28, 10, 0).getTime(); appData.attendanceSyncState = { dataDays: [D(21), D(22), D(23), D(24), D(25)] };
  appData.attendanceFlow = { deptRules: [{ id: 1, depts: ['IT'], levels: [{ titles: ['Trưởng phòng'] }] }] }; work('nv', D(21), '08:41', '17:35'); work('nv', D(22), '07:55', null); work('nv', D(23), '08:17', '17:40'); work('nv', D(24), '07:55', '17:35'); // 25: vắng
  try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 14).join('\n')}`); }
};
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Lưu từng ngày: không đụng bản ghi công, không báo quản lý, quản lý chưa thấy; kiểm nội dung ngay lúc lưu; sửa, bỏ được', async () => {
    const before = JSON.stringify(col.attendanceRecords); eq((await draft('nv', D(21))).status, 200); eq((await draft('nv', D(25), { type: 'SUDDEN', reason: 'Con ốm' })).status, 200); eq(JSON.stringify(col.attendanceRecords), before); eq(notes.length, 0); same([await pend('tp'), await pend('hr')], [[], []]);
    eq((await draft('nv', D(22), { type: 'FORGOT' })).status, 400, 'Quên chấm công thiếu giờ'); eq((await draft('nv', D(21), { reason: ' ' })).status, 400); eq((await draft('nv', D(24))).status, 400, 'ngày đủ công'); eq((await draft('nv', '2026-11-20')).status, 400);
    let s = await self('nv'); same([s[D(21)].draft.reason, s[D(21)].result, s[D(25)].draft.type, s[D(23)].draft], ['Kẹt xe', 'NEED', 'SUDDEN', undefined]); await draft('nv', D(21), { reason: 'Xe hỏng' }); await api('nv', 'POST', '/explain-draft', { workDate: D(25), clear: true }); s = await self('nv'); same([s[D(21)].draft.reason, s[D(25)].draft], ['Xe hỏng', undefined]);
    eq((await self('nv2'))[D(21)].draft, undefined, 'người khác không thấy');
  });
  await test('Gửi cả tháng: một thông báo cho quản lý; ngày chưa điền ở lại; gửi bổ sung sau; bấm hai lần không gửi đè', async () => {
    eq((await send('nv')).status, 400, 'chưa điền gì'); await draft('nv', D(21)); await draft('nv', D(22), { type: 'FORGOT', timeIn: '07:55', timeOut: '17:35' }); await draft('nv', D(25), { type: 'SUDDEN' }); const [a, b] = await Promise.all([send('nv'), send('nv')]), sent = [...(a.body.sent || []), ...(b.body.sent || [])].sort(); same(sent, [D(21), D(22), D(25)]);
    eq(notes.filter(n => n.to === 'tp' && /tháng 12\/2026/.test(n.title)).reduce((x, n) => x + Number(/(\d+) ngày/.exec(n.msg)[1]), 0), 3); eq(w.drafts.map.size, 0); const s = await self('nv'); same([s[D(21)].result, s[D(22)].result, s[D(23)].result, s[D(25)].result], ['PENDING', 'PENDING', 'NEED', 'PENDING']);
    notes.length = 0; await draft('nv', D(23)); same((await send('nv')).body.sent, [D(23)]); eq(notes.length, 1); assert(/1 ngày \(23\/12\)/.test(notes[0].msg)); eq((await draft('nv', D(23))).status, 409, 'đang chờ duyệt thì sửa thẳng, không lưu nháp');
  });
  await test('Quản lý duyệt cả phiếu: mỗi ngày một quyết định, một thông báo; Nhân Sự duyệt tiếp mới sửa công; có chữ ký từng ngày', async () => {
    for (const [d, o] of [[21, {}], [22, { type: 'FORGOT', timeIn: '07:55', timeOut: '17:35' }], [23, {}], [25, { type: 'SUDDEN' }]]) await draft('nv', D(d), o); await send('nv'); notes.length = 0;
    const act = { [D(21)]: { action: 'APPROVE' }, [D(22)]: { action: 'APPROVE' }, [D(23)]: { action: 'ASK', reason: 'Ai xác nhận?' }, [D(25)]: { action: 'REJECT', reason: 'Chưa có đơn' } }, r = await decide('tp', await items('tp', x => act[x.workDate])); same([r.status, r.body.approved, r.body.next, r.body.asked, r.body.rejected, r.body.failed.length], [200, 0, 2, 1, 1, 0]);
    same(notes.map(n => n.to).sort(), ['hr,hr2', 'nv']); assert(/23\/12: Ai xác nhận\?/.test(notes.find(n => n.to === 'nv').msg) && /25\/12: Chưa có đơn/.test(notes.find(n => n.to === 'nv').msg)); eq(rec('nv', D(22)).checkOutTime, null, 'chưa qua Nhân Sự thì chưa sửa giờ công'); assert(rec('nv', D(21)).explain.approval.log[0].hash);
    const hr = (await pend('hr')).filter(x => x.myAction === 'TURN').map(x => x.workDate); same(hr, [D(21), D(22)]); eq((await decide('hr', (await items('hr', { action: 'APPROVE' })).filter(x => hr.includes(x.workDate)))).body.approved, 2); assert(rec('nv', D(22)).checkOutTime); eq((await self('nv'))[D(22)].statusText, 'Đủ công');
    // Trả lời bổ sung đi thẳng về đúng người hỏi; ngày bị từ chối điền lại rồi gửi cùng tháng.
    notes.length = 0; eq((await api('nv', 'POST', '/explain', { workDate: D(23), type: 'LATE', reason: 'Bảo vệ xác nhận' })).status, 200); eq(notes[0].to, 'tp'); eq((await draft('nv', D(25), { type: 'SUDDEN', reason: 'Đã nộp đơn' })).status, 200); same((await send('nv')).body.sent, [D(25)]);
  });
  await test('Quyền: chỉ người đang tới lượt; không tự duyệt; dữ liệu sai thì không ghi gì; ngày nhân viên vừa sửa thì báo riêng ngày đó', async () => {
    await draft('nv', D(21)); await draft('nv', D(23)); await send('nv'); const list = await items('tp', { action: 'APPROVE' }), was = JSON.stringify(col.attendanceRecords); for (const u of ['nv', 'nv2', 'tp2']) { const r = await decide(u, list); assert(r.status === 403 || r.body.failed.length === 2, u); }
    eq((await decide('tp', [])).status, 400); eq((await decide('tp', [{ ...list[0], action: 'XOA' }])).status, 400); eq((await decide('tp', [list[0], list[0]])).status, 400); eq((await decide('tp', [{ ...list[0], sentAt: '' }])).status, 400); eq((await decide('tp', [list[0], { ...list[1], action: 'REJECT', reason: ' ' }])).status, 400); eq((await decide('tp', list, 'nv2')).body.failed.length, 2); eq(JSON.stringify(col.attendanceRecords), was);
    NOW += 60000; await api('nv', 'POST', '/explain', { workDate: D(23), type: 'LATE', reason: 'Sửa lại' }); const r = await decide('tp', list); same([r.body.next, r.body.failed.map(x => x.workDate)], [1, [D(23)]]); assert(/vừa sửa/.test(r.body.failed[0].error));
    by.tp.perms = { moduleAccess: { hrAttendance: false } }; try { eq((await decide('tp', list)).status, 403); } finally { by.tp.perms = {}; }
  });
  await test('Hạn và kỳ lương: hết hạn, kỳ đã chốt thì không lưu, không gửi; tháng trước gửi được tới 03/01; chưa có người duyệt thì giữ nguyên phần đã điền', async () => {
    await draft('nv', D(21)); NOW = new RealDate(2027, 0, 3, 9).getTime(); eq((await draft('nv', D(23))).status, 200); NOW = new RealDate(2027, 0, 4, 9).getTime(); eq((await draft('nv', D(25))).status, 400); const late = await send('nv'); same([late.body.sent.length, late.body.failed.length], [0, 2]); assert(/quá hạn/.test(late.body.failed[0].error)); eq((await self('nv'))[D(21)].draft, undefined); eq(notes.length, 0);
    NOW = new RealDate(2027, 0, 3, 9).getTime(); col.payrollPeriods = [{ id: 1, periodName: 'T12', periodMonth: 12, periodYear: 2026, status: 'FINALIZED' }]; const lock = await send('nv'); eq(lock.body.sent.length, 0, JSON.stringify(lock.body)); col.payrollPeriods = [];
    appData.attendanceFlow = { steps: { EXPLAIN: { step1: true, step2: true } }, deptRules: [{ id: 1, depts: ['IT'], levels: [{ usernames: ['khongco'] }] }] }; eq((await send('nv')).status, 409); eq(w.drafts.map.size, 2); eq(col.attendanceRecords.filter(r => r.explain).length, 0);
  });
  await test('Điền rồi mà ngày hết cần giải trình: gửi thì bỏ qua, tự dọn; chưa chạy schema.sql: báo rõ, màn hình vẫn mở', async () => {
    await draft('nv', D(21)); await draft('nv', D(23)); rec('nv', D(21)).checkInTime = new RealDate(`${D(21)}T07:50:00`).toISOString(); const r = await send('nv'); same([r.body.sent, r.body.skipped, w.drafts.map.size], [[D(23)], [D(21)], 0]);
    w.drafts.missing = true; const x = await draft('nv', D(22), { type: 'FORGOT', timeIn: '07:55', timeOut: '17:35' }); eq(x.status, 503); assert(/schema\.sql/.test(x.body.error)); eq((await api('nv', 'GET', `/self?from=${D(1)}&to=${D(31)}`)).status, 200);
    eq((await send('nv', '2026-13')).status, 400);
  });
  await test('Không gửi ngày màn hình đang ẩn: có đơn nghỉ hoặc đăng ký chờ duyệt, Nhân Sự đã quyết định; giữ phần đã điền và báo rõ', async () => {
    await draft('nv', D(21)); await draft('nv', D(23)); eq((await draft('nv', D(25), { type: 'BUSINESS', reason: 'Gặp khách' })).status, 200); col.leaveRequests = [{ id: 1, employeeCode: CODE.nv, leaveType: 'ANNUAL', status: 'PENDING', fromDate: D(25), toDate: D(25), startDate: D(25), endDate: D(25), daysCount: 1 }];
    rec('nv', D(23)).explain = { plan: { in: '', out: '17:00' }, type: 'EARLY', reason: 'Đón con', flags: ['EARLY'], status: 'PENDING', sentAt: 'x', approval: { step1: true, step2: true, log: [] } }; const s = await self('nv'); same([s[D(25)].draft, s[D(23)].draft], [undefined, undefined]);
    const r = await send('nv'); same([r.body.sent, r.body.skipped, r.body.held.map(x => x.workDate)], [[D(21)], [], [D(23), D(25)]]); eq(w.drafts.map.size, 2, 'giữ phần đã điền'); eq(rec('nv', D(25))?.explain, undefined); eq((await draft('nv', D(25), { type: 'BUSINESS' })).status, 409);
    col.leaveRequests = []; eq((await self('nv'))[D(25)].draft.reason, 'Gặp khách'); same((await send('nv')).body.sent, [D(25)], 'đơn bị huỷ thì gửi lại được');
  });
  await test('Đơn nghỉ đã duyệt sau lúc điền: không hiện, không gửi, tự dọn', async () => {
    for (const type of ['BUSINESS', 'SUDDEN']) {
      col.leaveRequests = []; await draft('nv', D(21)); eq((await draft('nv', D(25), { type })).status, 200); col.leaveRequests = [{ id: 1, employeeCode: CODE.nv, leaveType: 'ANNUAL', status: 'APPROVED', fromDate: D(25), toDate: D(25), startDate: D(25), endDate: D(25), daysCount: 1 }];
      const x = (await self('nv'))[D(25)]; same([x.flags, x.draft, x.oldDraft, x.editable], [[], undefined, undefined, true]); const r = await send('nv'); same([r.body.sent, r.body.skipped, r.body.held, r.body.failed, w.drafts.map.size], [[D(21)], [D(25)], [], [], 0]); eq(rec('nv', D(25)), undefined); delete rec('nv', D(21)).explain;
    }
    eq((await draft('nv', D(25), { type: 'OTHER', reason: 'Có ghé công ty' })).status, 200); eq((await self('nv'))[D(25)].draft.reason, 'Có ghé công ty', 'sửa phần tự điền thì vẫn lưu'); same((await send('nv')).body.sent, [D(25)]);
  });
  await test('v33.48: quản lý xem bảng công cả tháng của người đang chờ mình duyệt; người khác, tháng khác, hết việc thì không xem được', async () => {
    const month = (u, who = 'nv', m = '2026-12') => api(u, 'GET', `/pending-month?employeeCode=${CODE[who]}&month=${m}`); eq((await month('tp')).status, 403, 'chưa gửi gì thì chưa xem được'); await draft('nv', D(21)); await send('nv');
    const r = await month('tp'); same([r.status, r.body.rows.length, r.body.rows.filter(x => x.explain?.status === 'PENDING').map(x => x.workDate)], [200, 31, [D(21)]]); for (const [u, who, m] of [['nv', 'nv'], ['nv2', 'nv'], ['tp2', 'nv'], ['tp', 'nv2'], ['tp', 'nv', '2026-11']]) eq((await month(u, who, m)).status, 403, [u, who, m].join()); eq((await month('tp', 'nv', '2026-13')).status, 400);
    const list = await items('tp', { action: 'APPROVE', reason: 'Đã xác minh' }); eq((await decide('tp', list)).body.next, 1); same(rec('nv', D(21)).explain.managerNotes, [{ name: 'Trần Hà', text: 'Đã xác minh' }]); eq((await month('tp')).status, 403, 'duyệt xong lượt mình'); await decide('hr', await items('hr', { action: 'APPROVE' })); same([rec('nv', D(21)).explain.status, rec('nv', D(21)).explain.managerNotes.length], ['APPROVED', 1]);
    // Bước sau hỏi thêm, nhân viên trả lời: ý kiến của bước đã duyệt còn nguyên. Nhân viên tự sửa lại từ đầu thì bỏ.
    await draft('nv', D(23)); await send('nv'); await decide('tp', await items('tp', { action: 'APPROVE', reason: 'Đúng' })); await decide('hr', (await items('hr', { action: 'ASK', reason: 'Ai xác nhận?' })).filter(x => x.workDate === D(23))); eq((await api('nv', 'POST', '/explain', { workDate: D(23), type: 'LATE', reason: 'Bảo vệ' })).status, 200); eq(rec('nv', D(23)).explain.managerNotes?.[0].text, 'Đúng');
  });
  await test('v33.48: ngày vắng lưu được loại nghỉ; ngày có chấm công, loại lạ, thiếu lý do thì không; gửi giải trình bỏ qua loại nghỉ', async () => {
    const leave = (d, o = {}) => draft('nv', d, { type: 'LEAVE', leaveTypeId: 'UNPAID', reason: 'Việc nhà', ...o }); eq((await leave(D(21))).status, 400); eq((await leave(D(25), { leaveTypeId: 'LA' })).status, 400); eq((await leave(D(25), { reason: ' ' })).status, 400); eq((await leave(D(25))).status, 200);
    same([(await self('nv'))[D(25)].draft.type, (await self('nv'))[D(25)].draft.leaveTypeId], ['LEAVE', 'UNPAID']); const types = (await api('nv', 'GET', '/self?from=2026-12-01&to=2026-12-31')).body.leaveTypes; assert(types.some(x => x.id === 'ANNUAL' && x.label === 'Phép năm')); eq((await send('nv')).status, 400, 'chỉ có loại nghỉ thì không có giải trình để gửi');
    await draft('nv', D(21)); same((await send('nv')).body.sent, [D(21)]); eq(w.drafts.map.size, 1, 'loại nghỉ còn nguyên cho tới khi nộp đơn'); const sentDraft = (await self('nv'))[D(25)].draft; await leave(D(25), { reason: 'Đổi ý' }); await api('nv', 'POST', '/explain-draft', { workDate: D(25), clear: true, only: sentDraft }); eq((await self('nv'))[D(25)].draft.reason, 'Đổi ý', 'chỉ dọn đúng bản đã nộp'); await api('nv', 'POST', '/explain-draft', { workDate: D(25), clear: true, only: (await self('nv'))[D(25)].draft }); eq(w.drafts.map.size, 0); eq(rec('nv', D(25)), undefined);
  });
  await test('Tình trạng mới sau lúc điền: tính là chưa điền, phải xem lại mới gửi; Quên chấm công phủ cả ngày thì gửi được', async () => {
    await draft('nv', D(21)); rec('nv', D(21)).checkOutTime = null; let s = await self('nv'); same([s[D(21)].draft, s[D(21)].oldDraft.reason, s[D(21)].flags], [undefined, 'Kẹt xe', ['MISSING', 'LATE']]);
    const r = await send('nv'); same([r.body.sent, r.body.held.length], [[], 1]); assert(/xem lại/.test(r.body.held[0].error)); eq((await draft('nv', D(21), { type: 'FORGOT', timeIn: '08:41', timeOut: '17:35' })).status, 200); same((await send('nv')).body.sent, [D(21)]);
  });
  await test('Dọn phần đã điền bị lỗi sau khi gửi xong: vẫn là đã gửi, quản lý vẫn được báo một lần; lần sau tự dọn', async () => {
    await draft('nv', D(21)); w.drafts.failDelete = true; try { const r = await send('nv'); same([r.status, r.body.sent, r.body.failed], [200, [D(21)], []]); eq(notes.length, 1); eq((await api('nv', 'POST', '/explain', { workDate: D(23), type: 'LATE', reason: 'Kẹt xe' })).status, 200); eq(notes.length, 2); } finally { w.drafts.failDelete = false; }
    const again = await send('nv'); same([again.body.sent, again.body.skipped, w.drafts.map.size, notes.length], [[], [D(21)], 0, 2]);
  });
  await test('schema.sql có bảng chứa phần đã điền; nhắc việc ghi rõ còn ngày điền mà chưa gửi', async () => {
    const ddl = /CREATE TABLE dbo\.AttendanceExplainDrafts \(([\s\S]*?)\n    \);/.exec(require('fs').readFileSync(require('path').join(__dirname, '../sql/schema.sql'), 'utf8'))[1]; for (const c of ['EmployeeCode', 'WorkDate', 'UpdatedAt', 'Payload']) assert(ddl.includes(c));
    await draft('nv', D(21)); appData.attendanceSourceConfig = { enabled: true }; appData.attendanceSyncState = { ...appData.attendanceSyncState, lastOkAt: new Date().toISOString() }; await require('../jobs/attendanceExplainReminder').runExplainReminder(new Date()); const m = notes.find(n => n.to === 'nv'); assert(/1 ngày đã điền nhưng chưa gửi, nhớ bấm Gửi Duyệt/.test(m?.msg || ''), JSON.stringify(notes));
  });
  server.close(); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
