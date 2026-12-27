// tests/test-attendance-board.js — v32.94: lấy dữ liệu máy chấm công từ CSDL đối tác, Bảng Công, Giải Trình (route + job THẬT, chỉ
// giả lập CSDL). Đồng hồ cố định 10:00 thứ Sáu 25/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert');
const RealDate = Date;
const NOW = new RealDate(2026, 11, 25, 10, 0).getTime();
let clock = NOW;
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };

const NV = { username: 'a', name: 'Nguyễn Văn A', dept: 'Marketing', posType: 'HO', managerUsername: 'ql', perms: {} };
const QL = { username: 'ql', name: 'Quản Lý', dept: 'Marketing', posType: 'HO', perms: { hrLeaveApprove: true } };
const ST = { username: 's', name: 'Trần Thị S', dept: 'Siêu thị Sài Đồng', posType: 'STORE', perms: {} };
const HR = { username: 'hr', name: 'Nhân Sự', dept: 'Nhân Sự', posType: 'HO', perms: { hrAttendanceManage: true } };
const ADMIN = { username: 'admin', name: 'Quản Trị', dept: 'IT', posType: 'HO', perms: { admin: true } };
const SRC = { enabled: true, host: 'h', port: 1433, database: 'd', user: 'u', syncFrom: '2026-12-01', view: 'dbo.vw_ATTLOG_HR', colStore: 'StoreCode', colEmployee: 'EmployeeCode', colTime: 'PunchTime', colStatus: 'MappingStatus' };
const w = require('./_attendanceBoardWorld')({
  appData: {
    attendanceFlow: { steps: { LEAVE: { step1: true, step2: false }, EXPLAIN: { step1: true, step2: false }, OVERTIME: { step1: true } }, personRules: [{ id: 1, people: ['a'], levels: [{ usernames: ['ql'] }] }] }, // hai bước: test-attendance-flow.js
    users: [NV, QL, ST, HR, ADMIN, { username: 'n6', name: 'Nền HO', dept: 'IT', posType: 'HO', perms: {} }, { username: 'n8', name: 'Nền ST', dept: 'Siêu thị Sài Đồng', posType: 'STORE', perms: {} }], stores: ['Siêu thị Sài Đồng'], storeExternalCodes: { 'Siêu thị Sài Đồng': '268' }, hoLocationCodes: { 'Văn phòng HO': 'HO01' },
    attendanceHoConfig: { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5 }, publicHolidays: [{ date: '2026-12-16', name: 'Lễ' }],
    shiftTemplates: [{ id: 1, shiftCode: 'CA1', shiftName: 'Ca Sáng', startTime: '06:30', endTime: '14:00' }],
    employeeProfiles: [
      { employeeCode: 'BL1', username: 'a', status: 'ACTIVE', joinDateAtHcrc: '2026-12-10' }, { employeeCode: 'BL2', username: 'ql', status: 'ACTIVE' },
      { employeeCode: 'BL3', username: 's', status: 'ACTIVE' }, { employeeCode: 'BL4', username: 'hr', status: 'ACTIVE' }, { employeeCode: 'BL6', username: 'n6', status: 'ACTIVE' }, { employeeCode: 'BL8', username: 'n8', status: 'ACTIVE' }, { employeeCode: 'BL9', username: null, status: 'INACTIVE' }
    ]
  },
  collections: { shiftRoster: [{ id: 5, employeeCode: 'BL3', workDate: '2026-12-24', shiftTemplateId: 1, status: 'SCHEDULED' }, { id: 6, employeeCode: 'BL3', workDate: '2026-12-22', shiftTemplateId: 1, status: 'SCHEDULED' }] }
});
const punch = (code, store, ...ats) => ats.forEach(at => w.punches.push({ code, store, at }));
const att = (code, day) => w.collections.attendanceRecords.find(r => r.employeeCode === code && r.workDate === day);
const self = async (user, from = '2026-12-01', to = '2026-12-25') => Object.fromEntries((await w.api(user, 'GET', `/api/attendance-board/self?from=${from}&to=${to}`)).body.rows.map(r => [r.workDate.slice(8), r]));
const explain = (user, body) => w.api(user, 'POST', '/api/attendance-board/explain', { reason: 'lý do', ...body });
const decide = (user, body) => w.api(user, 'POST', '/api/attendance-board/decide', body);
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.message}`); } };

(async () => {
  await w.start();
  const quiet = console.error;
  await test('Cấu hình: chỉ Admin sửa, mật khẩu không trả về, tên bảng lạ bị chặn, đổi máy chủ phải nhập lại mật khẩu', async () => {
    const put = (u, over) => w.api(u, 'PUT', '/api/attendance-board/source', { ...SRC, ...over });
    assert.strictEqual((await put(HR, { password: 'x' })).status, 403);
    assert.strictEqual((await put(ADMIN, {})).status, 400, 'thiếu mật khẩu');
    const ok = await put(ADMIN, { password: 'bí mật' });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body)); assert(!JSON.stringify(ok.body).includes('passwordEnc') && ok.body.config.hasPassword);
    assert(w.appData.attendanceSourceConfig.passwordEnc && !JSON.stringify(w.appData.attendanceSourceConfig).includes('bí mật'));
    for (const over of [{ view: 'x; DROP TABLE y' }, { view: 'a]b' }, { colTime: 'a b' }, { syncFrom: '' }]) assert.strictEqual((await put(ADMIN, over)).status, 400, JSON.stringify(over));
    assert.strictEqual((await put(ADMIN, { host: 'may-la' })).status, 400, 'đổi máy chủ');
    assert.strictEqual((await put(ADMIN, {})).status, 200, 'giữ mật khẩu cũ');
    const hr = (await w.api(HR, 'GET', '/api/attendance-board/source')).body;
    assert.strictEqual(hr.config, null); assert.strictEqual((await w.api(NV, 'GET', '/api/attendance-board/source')).status, 403);
  });
  // BL1: 17 đủ, 18 vắng, 21 thiếu giờ về, 22 nghỉ phép, 24 muộn + sớm, 25 (hôm nay) vừa đến
  punch('BL1', 'HO01', '2026-12-17 07:51:00', '2026-12-17 12:00:00', '2026-12-17 17:35:00', '2026-12-21 08:02:10', '2026-12-21 08:06:00', '2026-12-24 08:17:30', '2026-12-24 16:10:00', '2026-12-25 07:58:00', '2026-12-25 07:59:00');
  punch('bl3', '268', '2026-12-24 06:25:00'); punch('BL3', '010', '2026-12-24 14:05:00');
  punch('BL9', '268', '2026-12-24 08:00:00'); punch('BL777', '268', '2026-12-24 08:00:00'); w.punches.push({ code: null, store: '268', at: '2026-12-24 09:00:00', status: 'Chưa gắn nhân viên' });
  punch('BL4', '999', '2026-12-24 08:00:00', '2026-12-24 17:30:00');
  // Ngày nào HO và siêu thị cũng có người chấm đủ.
  for (let d = 1; d <= 25; d++) for (const [c, s] of [['BL6', 'HO01'], ['BL8', '268']]) punch(c, s, ...['07:50:00', '17:40:00'].map(t => `2026-12-${String(d).padStart(2, '0')} ${t}`));
  w.collections.leaveRequests = [{ id: 1, employeeCode: 'BL1', leaveType: 'ANNUAL', status: 'APPROVED', fromDate: '2026-12-22', toDate: '2026-12-22' }];
  w.collections.attendanceRecords = [{ id: 77, employeeCode: 'BL1', workDate: '2026-12-22', recordType: 'LEAVE_PAID', workModel: 'OFFICE_HOURS', checkInTime: null, checkOutTime: null }];
  await test('Đồng bộ: lần đầu = giờ đến, lần cuối = giờ về; gộp nhiều điểm trong ngày; mã thường/hoa; dòng chưa khớp có lý do', async () => {
    const r = await w.sync();
    assert.strictEqual(r.ok, true, JSON.stringify(r)); assert.deepStrictEqual(w.calls[0], ['2026-11-30', '2026-12-26'], 'lần đầu lấy từ ngày cấu hình');
    const d = att('BL1', '2026-12-17');
    assert.strictEqual(new Date(d.checkInTime).getHours() * 60 + new Date(d.checkInTime).getMinutes(), 471); assert.strictEqual(d.hoursWorked, 9.73); assert.strictEqual(d.clockPlace, 'Văn phòng HO');
    const s = att('BL3', '2026-12-24');
    assert.strictEqual(s.clockPlace, 'Siêu thị Sài Đồng'); assert.strictEqual(s.shiftRosterId, 5); assert.strictEqual(s.isLate || s.isEarlyLeave, false);
    assert(att('BL4', '2026-12-24'), 'Mã Điểm lạ vẫn tính công');
    const reasons = w.appData.attendanceSyncState.unmatched.map(u => u.reason).join(' | ');
    for (const t of ['đã nghỉ việc', 'không có trong Hồ Sơ', 'Chưa gắn nhân viên', 'Mã Điểm chưa khai báo']) assert(reasons.includes(t), t + ' ← ' + reasons);
  });
  await test('Chạy lại không ghi gì thêm; lượt ngắn chỉ lấy hôm qua + hôm nay, 1 giờ sau lấy lại 7 ngày', async () => {
    w.writes = 0; clock += 600000; await w.sync();
    assert.strictEqual(w.writes, 0); assert.deepStrictEqual(w.calls.at(-1), ['2026-12-23', '2026-12-26']);
    clock += 3600000; await w.sync(); assert.strictEqual(w.calls.at(-1)[0], '2026-12-17'); assert.strictEqual(w.writes, 0);
    clock -= 4200000;
  });
  await test('Bảng công của mình: đúng tình trạng từng ngày, không báo vắng trước ngày vào làm/lễ/cuối tuần/hôm nay', async () => {
    const r = await self(NV);
    assert.strictEqual(r['17'].statusText, 'Đủ công');
    assert.strictEqual(r['24'].statusText, 'Đi muộn 17 phút, Về sớm 80 phút'); assert.strictEqual(r['24'].result, 'NEED');
    assert.strictEqual(r['21'].statusText, 'Thiếu giờ về'); assert.strictEqual(r['21'].out, ''); assert.strictEqual(r['21'].result, 'EXPIRED', 'quá 3 ngày');
    assert.strictEqual(r['22'].status, 'LEAVE'); assert(r['22'].autoText.includes('22/12/2026')); assert.strictEqual(r['22'].result, '');
    assert.strictEqual(r['23'].statusText, 'Vắng, chưa có đơn'); assert.strictEqual(r['18'].result, 'EXPIRED');
    assert.strictEqual(r['25'].statusText, 'Đang trong ca');
    for (const d of ['09', '16', '19', '20']) assert(!r[d], 'ngày ' + d);
    assert.strictEqual(r['10'].statusText, 'Vắng, chưa có đơn');
    const s = await self(ST);
    assert.deepStrictEqual(Object.keys(s).sort(), ['22', '24'], 'siêu thị: chỉ ngày có phân ca hoặc có chấm');
    assert.strictEqual(s['24'].statusText, 'Đủ công'); assert.strictEqual(s['22'].statusText, 'Vắng, chưa có đơn');
  });
  await test('Mất kết nối nhiều ngày: KHÔNG kết luận vắng cho những ngày chưa lấy được dữ liệu', async () => {
    const keep = w.appData.attendanceSyncState.lastOkAt, days = w.appData.attendanceSyncState.dataDays;
    assert(days.includes('2026-12-23') && !days.includes('2026-12-25'), 'hôm nay chưa trọn: ' + days);
    w.appData.attendanceSyncState.dataDays = days.filter(d => d !== '2026-12-23');
    assert(!(await self(NV))['23']); w.appData.attendanceSyncState.dataDays = days;
    w.sourceError = 'mất mạng'; console.error = () => {}; const r = await w.sync(); console.error = quiet; w.sourceError = null;
    assert.strictEqual(r.ok, false); assert.strictEqual(w.appData.attendanceSyncState.lastOkAt, keep); assert.strictEqual(w.appData.attendanceSyncState.runningSince, null);
    assert(!JSON.stringify((await w.api(HR, 'GET', '/api/attendance-board/source')).body).includes('mất mạng'), 'chi tiết lỗi chỉ Admin thấy');
  });
  await test('Giải trình: đúng loại, đúng hạn, chỉ của mình; ngày đủ công không gửi được', async () => {
    assert.strictEqual((await explain(NV, { workDate: '2026-12-17', type: 'OTHER' })).status, 400);
    assert.strictEqual((await explain(NV, { workDate: '2026-12-21', type: 'FORGOT', timeIn: '08:00', timeOut: '17:30' })).body.error.includes('quá hạn'), true);
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'FORGOT', timeIn: '08:00', timeOut: '17:30' })).status, 400, 'đã đủ 2 giờ');
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'SUDDEN' })).status, 400);
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'LATE', reason: ' ' })).status, 400);
    assert.strictEqual((await explain(NV, { workDate: '2026-12-23', type: 'FORGOT', timeIn: '18:00', timeOut: '08:00' })).status, 400);
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'LATE', employeeCode: 'BL2' })).status, 200);
    assert.strictEqual(att('BL1', '2026-12-24').explain.type, 'LATE'); assert(!att('BL2', '2026-12-24'));
    assert.strictEqual((await explain(NV, { workDate: '2026-12-23', type: 'FORGOT', timeIn: '8:05', timeOut: '17:40' })).status, 200);
    assert.strictEqual(att('BL1', '2026-12-23').recordType, 'ABSENT', 'chưa duyệt thì chưa tính công');
  });
  await test('Duyệt: quản lý thấy đúng việc của mình; người ngoài, chính mình, bản đã sửa đều bị chặn', async () => {
    const pend = async (u) => (await w.api(u, 'GET', '/api/attendance-board/pending')).body.rows?.length;
    assert.strictEqual(await pend(QL), 2); assert.strictEqual(await pend(NV), 0); assert.strictEqual(await pend(ST), 0);
    const body = { employeeCode: 'BL1', workDate: '2026-12-24', approve: true };
    for (const u of [NV, ST, ADMIN]) assert.strictEqual((await decide(u, body)).status, 403, u.username);
    assert.strictEqual((await decide(QL, { ...body, sentAt: 'cũ' })).status, 409);
    assert.strictEqual((await decide(QL, { ...body, approve: false, reason: '' })).status, 400);
    assert.strictEqual((await decide(QL, body)).status, 200); assert.strictEqual((await decide(QL, body)).status, 409);
    const r = (await self(NV))['24'];
    assert.strictEqual(r.result, 'DONE'); assert.strictEqual(r.statusText, 'Đi muộn 17 phút, Về sớm 80 phút', 'chỉ ghi nhận, giờ giữ nguyên');
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'OTHER' })).status, 409, 'đã duyệt thì không sửa');
  });
  await test('Duyệt Quên chấm công → đủ công với giờ thực tế; lượt đồng bộ sau không ghi đè', async () => {
    assert.strictEqual((await decide(QL, { employeeCode: 'BL1', workDate: '2026-12-23', approve: true })).status, 200);
    let r = (await self(NV))['23'];
    assert.strictEqual(`${r.recordType} ${r.in} ${r.out} ${r.statusText} ${r.result}`, 'WORK 08:05 17:40 Đủ công DONE');
    punch('BL1', 'HO01', '2026-12-23 12:00:00'); await w.sync({ force: true });
    r = (await self(NV))['23']; assert.strictEqual(`${r.in} ${r.out}`, '08:05 17:40');
    assert.strictEqual(new Date(att('BL1', '2026-12-23').clockIn).getHours(), 12, 'vẫn lưu giờ máy');
  });
  await test('Từ chối → gửi lại được; Công tác ngoài ngày vắng được duyệt → tính ngày công tác; Nghỉ đột xuất chỉ ghi nhận', async () => {
    const lack = await explain(ST, { workDate: '2026-12-22', type: 'SUDDEN' }); assert.strictEqual(lack.status, 409); assert(lack.body.error.includes('Giám đốc siêu thị'), 'siêu thị chưa có người duyệt: chặn gửi');
    w.appData.attendanceFlow.personRules.push({ id: 2, people: ['s'], levels: [{ usernames: ['ql'] }] }); assert.strictEqual((await explain(ST, { workDate: '2026-12-22', type: 'SUDDEN' })).status, 200);
    assert.strictEqual((await decide(QL, { employeeCode: 'BL3', workDate: '2026-12-22', approve: false, reason: 'chưa rõ' })).status, 200);
    let r = (await self(ST))['22']; assert.strictEqual(r.result, 'NEED'); assert.strictEqual(r.explain.rejectReason, 'chưa rõ');
    await explain(ST, { workDate: '2026-12-22', type: 'SUDDEN' }); await decide(QL, { employeeCode: 'BL3', workDate: '2026-12-22', approve: true });
    assert.strictEqual(att('BL3', '2026-12-22').recordType, 'ABSENT');
    await explain(QL, { workDate: '2026-12-23', type: 'BUSINESS' });
    assert.strictEqual((await decide(QL, { employeeCode: 'BL2', workDate: '2026-12-23', approve: true })).status, 403, 'tự duyệt');
    assert.strictEqual((await decide(HR, { employeeCode: 'BL2', workDate: '2026-12-23', approve: true })).status, 200);
    assert.strictEqual(att('BL2', '2026-12-23').recordType, 'BUSINESS_TRIP');
  });
  await test('Kỳ lương đã chốt: không gửi, không duyệt, không đồng bộ vào ngày đó', async () => {
    await explain(QL, { workDate: '2026-12-24', type: 'OTHER' });
    w.collections.payrollPeriods = [{ periodYear: 2026, periodMonth: 12, status: 'FINALIZED', periodName: 'T12' }];
    assert.strictEqual((await explain(QL, { workDate: '2026-12-24', type: 'OTHER' })).status, 409);
    assert.strictEqual((await decide(HR, { employeeCode: 'BL2', workDate: '2026-12-24', approve: true })).status, 409);
    punch('BL2', 'HO01', '2026-12-24 08:00:00'); w.writes = 0; const r = await w.sync({ force: true });
    assert.strictEqual(w.writes, 0); assert(r.lockedDays > 0); w.collections.payrollPeriods = [];
  });
  await test('Bảng toàn công ty: chỉ Nhân Sự/Admin, lọc đơn vị + tên không dấu + tình trạng, phân trang, giới hạn 62 ngày', async () => {
    const get = (u, q) => w.api(u, 'GET', `/api/attendance-board?from=2026-12-01&to=2026-12-25${q}`);
    const before = (await get(HR, '')).body.total;
    w.appData.employeeProfiles.push({ employeeCode: 'BL5', status: 'ACTIVE', processId: 50 });
    assert.strictEqual((await get(HR, '')).body.total, before, 'chưa biết thuộc HO hay siêu thị thì không kết luận vắng');
    w.collections.hrProcesses = [{ id: 50, employeeName: 'Lê Văn Năm', employeeDept: 'Kế Toán', employeePosType: 'HO', startDate: '2026-12-01' }];
    for (const u of [NV, QL, ST]) assert.strictEqual((await get(u, '')).status, 403);
    assert.strictEqual((await get({ ...HR, perms: { hrAttendanceManage: true, moduleAccess: { hrAttendanceManageTab: false } } }, '')).status, 403);
    const all = (await get(HR, '')).body; assert.strictEqual(all.rows.length, Math.min(50, all.total)); assert(all.pages >= 2, 'nhiều trang: ' + all.total);
    assert.strictEqual((await get(HR, '&status=absent&cached=1')).body.rows.length > 0, true);
    w.user = HR; const x = await fetch(`http://127.0.0.1:${w.server.address().port}/api/attendance-board?from=2026-12-01&to=2026-12-25&format=xlsx`);
    const wb = new (require('exceljs').Workbook)(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer()));
    assert.strictEqual(wb.worksheets[0].rowCount, all.total + 1, 'Excel đủ mọi dòng');
    const st = (await get(HR, '&q=tran%20thi')).body; assert(st.total > 0 && st.rows.every(r => r.employeeCode === 'BL3'));
    assert((await get(HR, '&status=absent&dept=Marketing')).body.rows.every(r => r.dept === 'Marketing' && r.flags.includes('ABSENT')));
    assert.strictEqual((await w.api(HR, 'GET', '/api/attendance-board?from=2026-10-01&to=2026-12-25')).status, 400);
    assert.strictEqual((await w.api(HR, 'GET', '/api/attendance-board?from=2026-02-30&to=2026-12-25')).status, 400);
  });
  await test('Đơn nghỉ theo giờ đã duyệt che đúng khoảng đi muộn; đơn cả ngày đang chờ thì không giục giải trình', async () => {
    w.collections.leaveRequests.push({ id: 2, employeeCode: 'BL2', leaveType: 'HOURLY', status: 'APPROVED', fromDate: '2026-12-18', toDate: '2026-12-18', startTime: '08:00', endTime: '10:00' }, { id: 3, employeeCode: 'BL4', leaveType: 'ANNUAL', status: 'PENDING', fromDate: '2026-12-23', toDate: '2026-12-23' });
    punch('BL2', 'HO01', '2026-12-18 09:40:00', '2026-12-18 17:45:00', '2026-12-17 10:20:00', '2026-12-17 17:45:00'); await w.sync({ force: true });
    const r = await self(QL); assert.strictEqual(r['18'].statusText, 'Đủ công'); assert(r['18'].autoText.includes('nghỉ theo giờ'));
    const h = await self(HR); assert.strictEqual(h['23'].result, 'PENDING');
  });
  const attendance = require('../lib/attendance');
  await test('Nhân Sự sửa tay: chỉ đổi ghi chú thì không khoá giờ; đổi giờ thì đồng bộ không ghi đè', async () => {
    const rec = { workDate: '2026-12-24', recordType: 'WORK', checkInTime: '2026-12-24T01:17:30.000Z', checkOutTime: '2026-12-24T01:17:30.000Z' };
    const same = attendance.applyManualAttendanceEdit(rec, { recordType: 'WORK', checkInTime: '2026-12-24T01:17:00.000Z', checkOutTime: null, note: 'x' }, 'hr');
    assert.strictEqual(same.manualTimes, undefined);
    assert.strictEqual(attendance.applyManualAttendanceEdit(rec, { checkInTime: '2026-12-24T01:00:00.000Z', checkOutTime: null }, 'hr').manualTimes, true);
  });
  // ===== Các lỗi review v32.94 đã bắt =====
  const at = (d, h, m = 0) => new RealDate(2026, 11, d, h, m).toISOString();
  const world = (punches, records = [], state = null) => {
    w.punches.length = 0; w.calls.length = 0; w.collections.attendanceRecords = records; w.collections.leaveRequests = []; w.collections.payrollPeriods = [];
    if (state) w.appData.attendanceSyncState = state; else delete w.appData.attendanceSyncState;
    punches.forEach(p => punch(...p));
  };
  const everyDay = (from, to) => { const out = []; for (let d = new RealDate(from + 'T00:00:00'); attendance.localDateStr(d) <= to; d.setDate(d.getDate() + 1)) { const day = attendance.localDateStr(d); out.push(['BL2', 'HO01', `${day} 07:50:00`, `${day} 17:40:00`]); } return out; };
  await test('Mất kết nối 14 ngày rồi có lại: lấy bù đủ, người chấm đủ không bị báo vắng ngày nào', async () => {
    world(everyDay('2026-12-01', '2026-12-25')); await w.sync();
    const before = clock; clock = new RealDate(2027, 0, 8, 10, 0).getTime(); // 14 ngày không chạy được lượt nào
    everyDay('2026-12-26', '2027-01-08').forEach(p => punch(...p)); await w.sync();
    const r = (await w.api(QL, 'GET', '/api/attendance-board/self?from=2026-12-14&to=2027-01-08')).body.rows;
    assert(r.length > 15 && r.every(x => !x.flags.includes('ABSENT')), r.filter(x => x.flags.length).map(x => x.workDate).join());
    clock = before;
  });
  await test('Ngày bắt đầu lấy quá 62 ngày, nguồn trả 0 dòng, kỳ lương đã chốt: không kết luận vắng cho những ngày đó', async () => {
    w.appData.attendanceSourceConfig.syncFrom = '2026-09-01'; world(everyDay('2026-09-01', '2026-12-25')); await w.sync();
    const get = async (from, to) => (await w.api(NV, 'GET', `/api/attendance-board/self?from=${from}&to=${to}`)).body.rows;
    w.appData.employeeProfiles[0].joinDateAtHcrc = '2026-01-01';
    assert.strictEqual((await get('2026-09-01', '2026-10-20')).length, 0, 'trước mốc 62 ngày'); assert((await get('2026-11-01', '2026-12-24')).length > 20);
    w.appData.attendanceSourceConfig.syncFrom = '2026-12-01';
    world([]); await w.sync(); assert.strictEqual((await get('2026-12-01', '2026-12-24')).length, 0, 'nguồn không có dữ liệu');
    world(everyDay('2026-12-01', '2026-12-25')); w.collections.payrollPeriods = [{ periodYear: 2026, periodMonth: 12, status: 'FINALIZED', periodName: 'T12' }];
    await w.sync(); assert.strictEqual((await get('2026-12-01', '2026-12-24')).length, 0, 'kỳ đã chốt');
    w.collections.payrollPeriods = []; w.appData.employeeProfiles[0].joinDateAtHcrc = '2026-12-10';
  });
  await test('Ngày ghi lỗi: chưa kết luận vắng và lượt đầy đủ sau lấy lại đúng từ ngày đó', async () => {
    world(everyDay('2026-12-01', '2026-12-25')); w.failWrite = r => r.workDate === '2026-12-14'; console.error = () => {}; await w.sync(); console.error = quiet; w.failWrite = null;
    const st = w.appData.attendanceSyncState; assert(!st.dataDays.includes('2026-12-14') && st.dataDays.includes('2026-12-15')); assert.strictEqual(st.coveredTo, '2026-12-13');
    clock += 3600000; await w.sync(); clock -= 3600000; assert.strictEqual(w.calls.at(-1)[0], '2026-12-13'); assert(att('BL2', '2026-12-14')); assert(w.appData.attendanceSyncState.dataDays.includes('2026-12-14'));
  });
  await test('Giờ Nhân Sự nhập/sửa tay (kể cả từ trước v32.94) và loại Vắng mặt chọn tay: đồng bộ không ghi đè', async () => {
    const base = { recordType: 'WORK', workModel: 'OFFICE_HOURS', checkInTime: at(23, 8), checkOutTime: at(23, 17, 45) };
    world([['BL1', 'HO01', '2026-12-23 12:00:00'], ['BL2', 'HO01', '2026-12-23 12:00:00'], ['BL4', 'HO01', '2026-12-23 12:00:00']], [
      { id: 1, employeeCode: 'BL1', workDate: '2026-12-23', ...base, creator: 'hr' }, { id: 2, employeeCode: 'BL2', workDate: '2026-12-23', ...base, note: 'Đã sửa tay bởi hr' },
      attendance.applyManualAttendanceEdit({ id: 3, employeeCode: 'BL4', workDate: '2026-12-23', recordType: 'WORK', checkInTime: null, checkOutTime: null }, { recordType: 'ABSENT', checkInTime: null, checkOutTime: null }, 'hr')]);
    await w.sync(); await w.sync({ force: true });
    for (const c of ['BL1', 'BL2']) assert.deepStrictEqual([att(c, '2026-12-23').checkInTime, att(c, '2026-12-23').checkOutTime, att(c, '2026-12-23').clockIn], [at(23, 8), at(23, 17, 45), at(23, 12)], c);
    assert.strictEqual(att('BL4', '2026-12-23').recordType, 'ABSENT');
  });
  await test('Đã duyệt "đi muộn" rồi quên chấm về: phải giải trình thêm, gửi được, giữ bản đã duyệt', async () => {
    world([['BL1', 'HO01', '2026-12-24 08:40:00']]); await w.sync(); clock = new RealDate(2026, 11, 24, 10, 0).getTime();
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'LATE' })).status, 200); assert.strictEqual((await decide(QL, { employeeCode: 'BL1', workDate: '2026-12-24', approve: true })).status, 200);
    assert.strictEqual((await self(NV))['24'].result, 'DONE'); clock = NOW;
    assert.strictEqual((await self(NV))['24'].result, 'NEED');
    assert.strictEqual((await explain(NV, { workDate: '2026-12-24', type: 'FORGOT', timeIn: '08:40', timeOut: '17:35' })).status, 200);
    assert.strictEqual(att('BL1', '2026-12-24').explain.previous[0].type, 'LATE');
    await decide(QL, { employeeCode: 'BL1', workDate: '2026-12-24', approve: true }); assert.strictEqual((await self(NV))['24'].result, 'DONE');
  });
  await test('Đối tác chưa gắn Mã Nhân Viên, hoặc máy của một siêu thị mất mạng: không báo vắng nơi đó, nơi khác vẫn báo', async () => {
    const flags = async (u, d) => (await self(u))[d]?.flags.join() || '';
    world([]); for (const d of ['21', '22', '23']) w.punches.push({ code: null, store: '268', at: `2026-12-${d} 08:00:00`, status: 'Chưa gắn' });
    await w.sync(); assert.strictEqual(await flags(NV, '22') + await flags(ST, '22'), '', 'chỉ có lượt không khớp');
    world([['BL6', 'HO01', '2026-12-22 07:50:00', '2026-12-22 17:40:00']]); await w.sync();
    assert.deepStrictEqual(w.appData.attendanceSyncState.silentUnits['2026-12-22'], ['Siêu thị Sài Đồng']);
    assert.strictEqual(await flags(NV, '22'), 'ABSENT'); assert.strictEqual(await flags(ST, '22'), '');
    punch('BL8', '268', '2026-12-22 06:25:00'); await w.sync({ force: true }); assert.strictEqual(await flags(ST, '22'), 'ABSENT', 'máy gửi bù rồi thì kết luận được');
  });
  await test('Sửa tên cột nguồn: lấy lại từ đầu, bỏ kết luận cũ', async () => {
    world(everyDay('2026-12-10', '2026-12-25')); await w.sync(); clock += 600000;
    w.appData.attendanceSourceConfig.colEmployee = 'PIN'; w.punches.length = 0; await w.sync(); clock -= 600000; w.appData.attendanceSourceConfig.colEmployee = 'EmployeeCode';
    assert.strictEqual(w.calls.at(-1)[0], '2026-11-30'); assert.deepStrictEqual(w.appData.attendanceSyncState.dataDays, []);
  });
  await test('Nhân Sự đổi sang Vắng mặt mà còn giờ: bảng công ghi vắng, không cộng vào đủ công', async () => {
    world([['BL1', 'HO01', '2026-12-24 07:50:00', '2026-12-24 17:40:00']]); await w.sync(); const i = w.collections.attendanceRecords.findIndex(r => r.employeeCode === 'BL1');
    w.collections.attendanceRecords[i] = attendance.applyManualAttendanceEdit(att('BL1', '2026-12-24'), { recordType: 'ABSENT' }, 'hr');
    const r = (await w.api(NV, 'GET', '/api/attendance-board/self?from=2026-12-24&to=2026-12-24')).body; assert.deepStrictEqual([r.rows[0].flags.join(), r.summary.ok], ['ABSENT', 0]);
  });
  await test('Bản giải trình sau bị từ chối không làm mất bản đã duyệt trước; lật trang chỉ dùng lại đúng bản đang xem', async () => {
    const late = { type: 'LATE', status: 'APPROVED', flags: ['LATE'] }, again = { type: 'OTHER', status: 'REJECTED', flags: ['LATE', 'MISSING'], previous: [late] };
    assert.strictEqual(attendance.explainCovers(again, ['LATE']), true); assert.strictEqual(attendance.explainCovers(again, ['LATE', 'MISSING']), false); assert.strictEqual(attendance.explainCovers({ ...late, status: 'PENDING' }, ['LATE']), false);
    world(everyDay('2026-12-01', '2026-12-25')); await w.sync(); const get = (q) => w.api(HR, 'GET', `/api/attendance-board?from=2026-12-01&to=2026-12-25${q}`).then(r => r.body);
    const a = await get(''); w.collections.attendanceRecords = []; clock += 5000;
    assert.strictEqual((await get(`&cached=${a.boardAt}`)).total, a.total); assert((await get('&cached=1')).total !== a.total, 'mốc không khớp thì dựng lại'); clock -= 5000;
  });
  await test('Chạy chồng: 2 lượt cùng lúc thì chỉ 1 lượt lấy dữ liệu; đồng bộ giữ khoá theo nhân viên + ngày', async () => {
    world(everyDay('2026-12-20', '2026-12-25')); w.locks = [];
    const r = await Promise.all([w.sync(), w.sync()]); assert.strictEqual(r.filter(x => x.skipped).length, 1); assert.strictEqual(w.calls.length, 1);
    assert(w.locks.includes('attendanceRecords:BL2:2026-12-24'));
  });
  await test('Nhân Sự sửa giờ đúng lúc đồng bộ đang ghi: giữ giờ Nhân Sự', async () => {
    world([['BL1', 'HO01', '2026-12-24 08:00:00']]); await w.sync(); punch('BL1', 'HO01', '2026-12-24 12:00:00');
    w.beforeWrite = (rec) => attendance.applyManualAttendanceEdit(rec, { recordType: 'WORK', checkInTime: at(24, 8), checkOutTime: at(24, 17, 30) }, 'hr');
    await w.sync({ force: true }); w.beforeWrite = null;
    assert.strictEqual(att('BL1', '2026-12-24').checkOutTime, at(24, 17, 30));
  });
  await test('Kế toán chốt lương giữa lượt lấy bù dài: dừng ghi vào kỳ đó', async () => {
    world([]); for (let i = 0; i < 260; i++) { w.appData.employeeProfiles.push({ employeeCode: `Z${i}`, username: 'a', status: 'ACTIVE' }); punch(`Z${i}`, 'HO01', '2026-12-24 08:00:00'); }
    w.afterWrite = (n) => { if (n === 100) w.collections.payrollPeriods = [{ periodYear: 2026, periodMonth: 12, status: 'FINALIZED', periodName: 'T12' }]; };
    w.writes = 0; const r = await w.sync(); w.afterWrite = null; w.appData.employeeProfiles = w.appData.employeeProfiles.filter(p => !p.employeeCode.startsWith('Z'));
    assert.strictEqual(r.written, 200); assert.strictEqual(r.lockedDays, 60);
  });
  w.server.close();
  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed ====`);
  process.exit(failed ? 1 : 0);
})();
