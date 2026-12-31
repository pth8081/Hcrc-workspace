// tests/test-attendance-shifts.js — v32.95: ca đêm, ca gãy (chấm 4 hoặc 2 lần), nhóm làm thứ 7 của khối HO. Job + route THẬT, CSDL giả.
// Đồng hồ: 10:00 thứ Sáu 25/12/2026. Thứ 7: 05, 12, 19/12.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert');
const RealDate = Date;
const NOW = new RealDate(2026, 11, 25, 10, 0).getTime();
let clock = NOW;
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
const U = (username, dept, posType, perms = {}) => ({ username, name: username.toUpperCase(), dept, posType, perms, managerUsername: username === 'ql' ? null : 'ql' });
const [ST, ST2, KT, MK, IT, QL] = [U('st', 'Sài Đồng', 'STORE'), U('st2', 'Sài Đồng', 'STORE'), U('kt', 'Kế Toán', 'HO'), U('mk', 'Marketing', 'HO'), U('it', 'IT', 'HO'), U('ql', 'IT', 'HO', { hrLeaveApprove: true, hrAttendanceManage: true })];
const users = [ST, ST2, KT, MK, IT, QL];
const G = (over) => ({ id: 1, name: 'Nhóm', allDepts: false, depts: [], startTime: '08:00', endTime: '12:00', credit: 0.5, cycle: 'WEEKLY', from: '2026-12-01', to: null, standardDays: null, ...over });
const w = require('./_attendanceBoardWorld')({ appData: {
  attendanceFlow: { storeLevels: [] }, // siêu thị để Nhân Sự duyệt thẳng; người duyệt: test-attendance-flow.js
  users, stores: ['Sài Đồng'], storeExternalCodes: { 'Sài Đồng': '268' }, hoLocationCodes: { HO: 'HO01' }, publicHolidays: [],
  attendanceHoConfig: { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5 },
  attendanceSourceConfig: { enabled: true, passwordEnc: 'x', syncFrom: '2026-12-01', view: 'v' },
  shiftTemplates: [{ id: 1, shiftName: 'Ca Đêm', startTime: '22:00', endTime: '06:00' }, { id: 2, shiftName: 'Gãy 4', startTime: '06:00', endTime: '10:00', startTime2: '16:00', endTime2: '20:00', punches: 4 }, { id: 3, shiftName: 'Gãy 2', startTime: '06:00', endTime: '10:00', startTime2: '16:00', endTime2: '20:00', punches: 2 }, { id: 4, shiftName: 'Ca Sáng', startTime: '06:30', endTime: '14:00' }, { id: 6, shiftName: 'Ca Chiều', startTime: '16:00', endTime: '22:00' }, { id: 5, shiftName: 'Khuya', startTime: '00:00', endTime: '08:00' }, { id: 7, shiftName: 'Tối', startTime: '16:00', endTime: '00:00' }, { id: 8, shiftName: 'Gãy tối', startTime: '08:00', endTime: '12:00', startTime2: '18:00', endTime2: '00:00' }],
  employeeProfiles: users.map((u, i) => ({ employeeCode: `B${i + 1}`, username: u.username, status: 'ACTIVE' }))
}, collections: {} });
const attendance = require('../lib/attendance');
const roster = (...list) => { w.collections.shiftRoster = list.map(([code, d, t], i) => ({ id: i + 1, employeeCode: code, workDate: `2026-12-${d}`, shiftTemplateId: t, status: 'SCHEDULED' })); };
const reset = () => { w.punches.length = 0; w.collections.attendanceRecords = []; w.collections.leaveRequests = []; w.collections.payrollPeriods = []; delete w.appData.attendanceSyncState; };
const punch = (code, ...at) => at.forEach(a => w.punches.push({ code, store: code < 'B3' ? '268' : 'HO01', at: `2026-12-${a}:00` }));
const board = async (u, from = '2026-12-01', to = '2026-12-25') => Object.fromEntries((await w.api(u, 'GET', `/api/attendance-board/self?from=${from}&to=${to}`)).body.rows.filter(r => !r.blank).map(r => [r.workDate.slice(8), r]));
const post = (u, url, body) => w.api(u, 'POST', `/api/attendance-board/${url}`, body);
const rec = (code, d) => w.collections.attendanceRecords.find(r => r.employeeCode === code && r.workDate === `2026-12-${d}`);
const show = (r) => r && `${r.in} | ${r.out} | ${r.statusText}`;
let ok = 0, bad = 0;
const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.message}`); } };
(async () => {
  await w.start();
  await test('Ca đêm: giờ về sáng hôm sau tính cho ngày bắt đầu ca; hai đêm liền không lẫn; muộn, sớm, thiếu giờ về đúng ngày', async () => {
    reset(); roster(['B1', '20', 1], ['B1', '21', 1], ['B1', '22', 1], ['B1', '23', 1]);
    punch('B1', '20 21:50', '21 06:05', '21 22:20', '22 05:30', '22 21:55', '23 21:58', '24 06:02'); await w.sync();
    const r = await board(ST);
    assert.strictEqual(show(r['20']), '21:50 | 06:05 (hôm sau) | Đủ công'); assert.strictEqual(rec('B1', '20').hoursWorked, 8.25);
    assert.strictEqual(show(r['21']), '22:20 | 05:30 (hôm sau) | Đi muộn 20 phút, Về sớm 30 phút');
    assert.strictEqual(show(r['22']), '21:55 |  | Thiếu giờ về'); assert.strictEqual(show(r['23']), '21:58 | 06:02 (hôm sau) | Đủ công'); assert(!r['24'], 'sáng 24 không thành ngày công riêng');
    assert.strictEqual(r['20'].inAt + r['20'].outAt, '2026-12-20T21:502026-12-21T06:05', 'form sửa công đúng ngày');
  });
  await test('Ca đêm chưa tan thì chưa báo thiếu giờ về, chưa báo vắng', async () => {
    reset(); roster(['B1', '24', 1], ['B2', '24', 1]); punch('B1', '24 21:55'); clock = new RealDate(2026, 11, 25, 3, 0).getTime(); await w.sync();
    assert.strictEqual((await board(ST))['24'].statusText, 'Đang trong ca'); assert(!(await board(ST2))['24'], '3 giờ sáng chưa kết luận');
    clock = NOW; w.appData.attendanceSyncState.lastFullAt = null; await w.sync(); assert.strictEqual((await board(ST))['24'].statusText, 'Thiếu giờ về'); assert.strictEqual((await board(ST2))['24'].statusText, 'Vắng, chưa có đơn');
  });
  await test('Tan ca đêm rồi vào ca sáng/chiều hôm sau; ca bắt đầu 00:00 mà đến từ tối hôm trước', async () => {
    reset(); roster(['B1', '20', 1], ['B1', '21', 6], ['B2', '22', 5]); punch('B1', '20 21:58', '21 06:01', '21 15:55', '21 22:01'); punch('B2', '21 23:50', '22 08:03'); await w.sync();
    assert.strictEqual(show((await board(ST))['20']), '21:58 | 06:01 (hôm sau) | Đủ công');
    assert.strictEqual(show((await board(ST))['21']), '15:55 | 22:01 | Đủ công');
    assert.strictEqual(show((await board(ST2))['22']), '23:50 (hôm trước) | 08:03 | Đủ công');
  });
  await test('Phân ca đêm sau khi đã có dữ liệu: bản ghi sáng hôm sau được dọn, không thành vắng hay ngày công thừa', async () => {
    reset(); roster(); punch('B1', '22 21:55', '23 06:03'); punch('B2', '23 06:00'); await w.sync(); assert(rec('B1', '23').clockIn);
    roster(['B1', '22', 1]); await w.sync({ force: true });
    const r = await board(ST); assert.strictEqual(show(r['22']), '21:55 | 06:03 (hôm sau) | Đủ công'); assert.strictEqual(r['23'].statusText, 'Giờ chấm đã tính cho ca hôm trước'); assert.deepStrictEqual([r['23'].flags, r['23'].status, r['23'].id], [[], 'OK', rec('B1', '23').id], 'Nhân Sự vẫn sửa được'); assert.notStrictEqual(rec('B1', '23').recordType, 'WORK', 'không tính công thừa');
    w.writes = 0; await w.sync({ force: true }); assert.strictEqual(w.writes, 0, 'chạy lại không ghi thêm');
    roster(); await w.sync({ force: true }); assert.strictEqual(rec('B1', '23').recordType, 'WORK', 'bỏ phân ca thì trở lại'); assert((await board(ST))['23']);
    w.punches.length = 0; punch('B1', '20 08:00'); await w.sync({ force: true }); assert(rec('B1', '23').clockIn, 'nguồn thiếu dữ liệu thì không xoá');
  });
  await test('Quên chấm công ca đêm: nhập 06:00 hiểu là sáng hôm sau', async () => {
    reset(); roster(['B1', '23', 1]); punch('B1', '23 21:55'); await w.sync(); const f = (timeIn, timeOut) => post(ST, 'explain', { workDate: '2026-12-23', type: 'FORGOT', reason: 'x', timeIn, timeOut });
    assert.strictEqual((await f('05:00', '04:00')).status, 400); assert.strictEqual((await f('21:55', '06:05')).status, 200);
    assert.strictEqual((await post(QL, 'decide', { employeeCode: 'B1', workDate: '2026-12-23', approve: true })).status, 200);
    assert.strictEqual(show((await board(ST))['23']), '21:55 | 06:05 (hôm sau) | Đủ công'); assert.strictEqual(rec('B1', '23').hoursWorked, 8.17);
    await w.sync({ force: true }); assert.strictEqual(rec('B1', '23').hoursWorked, 8.17);
  });
  await test('Ca gãy chấm 4 lần: xét từng buổi; bỏ một buổi thì báo ngay; giờ làm không tính khoảng nghỉ', async () => {
    reset(); roster(['B1', '21', 2], ['B1', '22', 2], ['B1', '23', 2], ['B1', '24', 2], ['B2', '24', 2]);
    punch('B1', '21 05:55', '21 10:02', '21 15:58', '21 20:00', '22 06:12', '22 09:30', '22 16:00', '22 20:05', '23 05:58', '23 10:00', '24 05:58', '24 10:00', '24 15:55'); punch('B2', '24 06:00', '24 10:00', '24 16:00', '24 20:00'); await w.sync();
    const r = await board(ST); assert.strictEqual(show(r['21']), '05:55, 15:58 | 10:02, 20:00 | Đủ công'); assert.strictEqual(rec('B1', '21').hoursWorked, 8.15);
    assert.strictEqual(r['22'].statusText, 'Đi muộn buổi 1 12 phút, Về sớm buổi 1 30 phút'); assert.strictEqual(show(r['23']), '05:58, — | 10:00, — | Không chấm buổi 2'); assert.strictEqual(r['24'].statusText, 'Thiếu giờ về buổi 2');
    w.writes = 0; await w.sync({ force: true }); assert.strictEqual(w.writes, 0, 'chạy lại không ghi thêm');
  });
  await test('Ca gãy: Quên chấm công phải nhập đủ 4 mốc; duyệt xong đủ công; Nhân Sự sửa tay thì theo giờ đầu và cuối', async () => {
    const f = (o) => post(ST, 'explain', { workDate: '2026-12-24', type: 'FORGOT', reason: 'x', timeIn: '05:58', timeOut: '10:00', ...o });
    assert.strictEqual((await f({})).status, 400); assert.strictEqual((await f({ timeIn2: '09:00', timeOut2: '20:00' })).status, 400); assert.strictEqual((await f({ timeIn2: '15:55', timeOut2: '20:01' })).status, 200);
    await post(QL, 'decide', { employeeCode: 'B1', workDate: '2026-12-24', approve: true }); let r = (await board(ST))['24'];
    assert.strictEqual(show(r), '05:58, 15:55 | 10:00, 20:01 | Đủ công'); assert.strictEqual(r.result, 'DONE');
    const at = (h, m) => new RealDate(2026, 11, 23, h, m).toISOString(); const i = w.collections.attendanceRecords.findIndex(x => x.id === rec('B1', '23').id);
    w.collections.attendanceRecords[i] = attendance.applyManualAttendanceEdit(rec('B1', '23'), { checkInTime: at(5, 58), checkOutTime: at(20, 0) }, 'hr'); await w.sync({ force: true });
    r = (await board(ST))['23']; assert.strictEqual(show(r), '05:58 | 20:00 | Đủ công');
  });
  await test('Ca gãy chấm 2 lần: chỉ xét đầu và cuối ngày, giờ làm trừ khoảng nghỉ', async () => {
    reset(); roster(['B1', '21', 3], ['B1', '22', 3]); punch('B1', '21 06:00', '21 20:00', '22 06:10', '22 19:00'); await w.sync(); const r = await board(ST);
    assert.strictEqual(show(r['21']), '06:00 | 20:00 | Đủ công'); assert.strictEqual(rec('B1', '21').hoursWorked, 8); assert.strictEqual(r['22'].statusText, 'Đi muộn 10 phút, Về sớm 60 phút');
  });
  const sat = (...groups) => { w.appData.attendanceHoConfig.saturdayGroups = attendance.cleanSaturdayGroups(groups); };
  await test('Thứ 7 theo phòng ban: nhóm nào giờ nấy; phòng ban không thuộc nhóm thì không bị báo vắng; hiệu lực từ ngày', async () => {
    reset(); roster(); sat(G({ id: 1, depts: ['Kế Toán'], from: '2026-12-06' }), G({ id: 2, name: 'MK cả ngày', depts: ['Marketing'], startTime: '08:00', endTime: '17:00', credit: 1 }));
    for (const d of ['05', '12', '19']) punch('B6', `${d} 08:00`, `${d} 12:00`); punch('B3', '12 08:20', '12 12:01'); punch('B4', '12 08:00', '12 12:00'); await w.sync();
    const k = await board(KT), m = await board(MK), i = await board(IT);
    assert.strictEqual(show(k['12']), '08:20 | 12:01 | Đi muộn 20 phút'); assert.strictEqual(k['12'].shift, 'Thứ 7 (0,5 công)'); assert.strictEqual(k['19'].statusText, 'Vắng, chưa có đơn'); assert(!k['05'], 'trước ngày áp dụng');
    assert.strictEqual(m['12'].statusText, 'Về sớm 300 phút'); assert.strictEqual(m['05'].statusText, 'Vắng, chưa có đơn'); for (const d of ['05', '06', '12', '19']) assert(!i[d], 'IT ' + d); assert(!k['13'] && !m['13'], 'chủ nhật');
  });
  await test('Toàn khối HO, cách tuần, nhóm riêng được ưu tiên', async () => {
    const day = (dept, d) => !!attendance.resolveDayShift('OFFICE_HOURS', d, null, { attendanceHoConfig: w.appData.attendanceHoConfig }, dept);
    sat(G({ id: 1, allDepts: true, cycle: 'ALTERNATE', from: '2026-12-07' }), G({ id: 2, name: 'KT', depts: ['Kế Toán'] }));
    assert.deepStrictEqual(['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26', '2027-01-02', '2027-01-09'].map(d => day('IT', d)), [false, true, false, true, false, true]);
    assert(['2026-12-05', '2026-12-12', '2026-12-19'].every(d => day('Kế Toán', d))); assert(!attendance.resolveDayShift('SHIFT_BASED', '2026-12-12', null, { attendanceHoConfig: w.appData.attendanceHoConfig }, 'Sài Đồng'), 'siêu thị không áp dụng');
    w.appData.publicHolidays = [{ date: '2026-12-12' }]; assert(!attendance.resolveDayShift('OFFICE_HOURS', '2026-12-12', null, { attendanceHoConfig: w.appData.attendanceHoConfig, publicHolidays: w.appData.publicHolidays }, 'IT'), 'lễ'); w.appData.publicHolidays = [];
  });
  await test('Kiểm cấu hình: trùng phòng ban cùng thời gian, sai giờ, sai công bị chặn; nối tiếp thời gian thì được', async () => {
    const no = (...g) => assert.throws(() => attendance.cleanSaturdayGroups(g), e => e.status === 400);
    no(G({ depts: ['A'] }), G({ id: 2, depts: ['A', 'B'] })); no(G({ allDepts: true }), G({ id: 2, allDepts: true })); no(G({ depts: ['A'] }), G({ depts: ['B'] })); no(G({ depts: [] })); no(G({ depts: ['A'], endTime: '07:00' })); no(G({ depts: ['A'], credit: 2 })); no(G({ depts: ['A'], from: '2026-13-01' })); no(G({ depts: ['A'], to: '2026-11-01' })); no(G({ depts: ['A'], name: ' ' }));
    assert.strictEqual(attendance.cleanSaturdayGroups([G({ depts: ['A'], to: '2026-12-31' }), G({ id: 2, depts: ['A'], from: '2027-01-01', credit: 1 })]).length, 2);
    const t = (o) => () => attendance.assertSplitShifts([{ shiftName: 'x', startTime: '06:00', endTime: '10:00', ...o }]); t({})(); t({ startTime2: '16:00', endTime2: '20:00' })(); t({ startTime2: '22:00', endTime2: '02:00' })();
    assert.throws(t({ startTime2: '16:00' })); assert.throws(t({ startTime2: '08:00', endTime2: '09:00' }), 'buổi 2 đè buổi 1');
  });
  await test('Đơn nghỉ trùm thứ 7: trừ 0,5 hoặc 1 ngày theo nhóm; ngày thứ 7 ghi nghỉ phép; phòng ban không làm thứ 7 giữ như cũ', async () => {
    sat(G({ id: 1, depts: ['Kế Toán'] }), G({ id: 2, name: 'MK', depts: ['Marketing'], credit: 1 }));
    const f = (dept, model = 'OFFICE_HOURS', from = '2026-12-18', to = '2026-12-21') => attendance.assertValidLeaveRequest({ leaveType: 'ANNUAL', fromDate: from, toDate: to, reason: 'x' }, w.appData, { workModel: model, dept });
    assert.deepStrictEqual([f('Kế Toán').daysCount, f('Marketing').daysCount, f('IT').daysCount, f('Kế Toán', 'SHIFT_BASED').daysCount], [2.5, 3, 2, 2]);
    assert.strictEqual(f('Kế Toán', 'OFFICE_HOURS', '2026-12-19', '2026-12-19').daysCount, 0.5); assert.throws(() => f('IT', 'OFFICE_HOURS', '2026-12-19', '2026-12-19'));
    const days = (dept) => attendance.buildLeaveAttendanceRecords({ employeeCode: 'B3', ...f(dept) }, [], []).map(r => r.record.workDate.slice(8)).join(); assert.strictEqual(days('Kế Toán'), '18,19,21'); assert.strictEqual(days('IT'), '18,21');
  });
  await test('Bảng lương: ngày công và nghỉ không lương thứ 7 tính 0,5; công chuẩn riêng của nhóm; không có nhóm thì như cũ', async () => {
    const payroll = require('../lib/payroll'); const period = { id: 1, periodMonth: 12, periodYear: 2026 };
    const run = (u, code, recs) => payroll.computeEmployeePayslip(code, period, { ...w.appData, hrProcesses: [], laborContracts: [{ id: 1, employeeCode: code, status: 'ACTIVE', contractType: 'INDEFINITE', baseSalary: 24000000, startDate: '2020-01-01', dept: u.dept }], attendanceRecords: recs.map(([d, recordType]) => ({ employeeCode: code, workDate: `2026-12-${d}`, recordType })) }, payroll.defaultRateConfig());
    const recs = [['18', 'WORK'], ['19', 'WORK'], ['12', 'LEAVE_UNPAID'], ['11', 'LEAVE_UNPAID']]; sat(G({ depts: ['Kế Toán'], standardDays: 24 }));
    const a = run(KT, 'B3', recs), b = run(IT, 'B5', recs); assert(!a.skipped, a.reason);
    assert.deepStrictEqual([a.workDays, a.unpaidDays, a.standardDays], [1.5, 1.5, 24]); assert.strictEqual(a.details.find(d => d.componentCode === 'UNPAID_LEAVE_DEDUCT').amount, 1500000);
    assert.deepStrictEqual([b.workDays, b.unpaidDays, b.standardDays], [2, 2, 22]);
  });
  sat();
  await test('Ca tan đúng 00:00: về sau nửa đêm vẫn của ca đó, giải trình nhập được; ca gãy buổi 2 tan 00:00', async () => {
    reset(); roster(['B1', '20', 7], ['B1', '21', 7], ['B1', '22', 7], ['B2', '20', 8]);
    punch('B1', '20 15:55', '21 00:05', '21 15:50', '21 23:58', '22 15:58'); punch('B2', '20 07:58', '20 12:01', '20 17:59', '21 00:04'); await w.sync();
    const r = await board(ST); assert.strictEqual(show(r['20']), '15:55 | 00:05 (hôm sau) | Đủ công'); assert.strictEqual(show(r['21']), '15:50 | 23:58 | Về sớm 2 phút'); assert.strictEqual(r['22'].statusText, 'Thiếu giờ về');
    assert.strictEqual(show((await board(ST2))['20']), '07:58, 17:59 | 12:01, 00:04 (hôm sau) | Đủ công'); assert(!rec('B2', '21'), 'ngày nghỉ hôm sau không có công thừa');
    assert.strictEqual((await post(ST, 'explain', { workDate: '2026-12-22', type: 'FORGOT', reason: 'x', timeIn: '15:58', timeOut: '00:00' })).status, 200);
    await post(QL, 'decide', { employeeCode: 'B1', workDate: '2026-12-22', approve: true }); assert.strictEqual(rec('B1', '22').hoursWorked, 8.03);
  });
  await test('Lượt chấm sáng khi tối mới vào ca đêm: là giờ về của đêm trước chưa phân ca', async () => {
    reset(); roster(['B1', '22', 1]); punch('B1', '21 21:50', '22 06:05', '22 22:20', '23 06:00'); await w.sync(); const r = await board(ST);
    assert.strictEqual(show(r['22']), '22:20 | 06:00 (hôm sau) | Đi muộn 20 phút'); assert.strictEqual(show(r['21']), '21:50 | 06:05 (hôm sau) | Chưa phân ca');
  });
  await test('Phân ca đêm bổ sung ở ngày ngay trước khoảng đồng bộ: lượt chấm chuyển sang đúng ngày, không mất', async () => {
    for (const both of [true, false]) {
      reset(); roster(); punch('B1', ...(both ? ['17 21:55'] : []), '18 06:03', '25 08:00'); await w.sync(); Object.assign(w.appData.attendanceSyncState, { lastFullAt: null, coveredTo: '2026-12-24' }); // lượt sau lấy từ 18/12
      roster(['B1', '17', 1]); await w.sync(); assert.strictEqual(w.calls.at(-1)[0], '2026-12-17', 'lấy lùi 1 ngày'); const r = await board(ST);
      assert.strictEqual(show(r['17']), both ? '21:55 | 06:03 (hôm sau) | Đủ công' : ' | 06:03 (hôm sau) | Thiếu giờ đến'); assert.strictEqual(r['18'].statusText, 'Giờ chấm đã tính cho ca hôm trước');
      assert(!w.appData.attendanceSyncState.dataDays.includes('2026-12-17') || both);
    }
  });
  await test('Không làm trống bản ghi khi ngày nhận thuộc kỳ lương đã chốt, hoặc khi Nhân Sự đã sửa tay', async () => {
    reset(); roster(); punch('B1', '22 21:55', '23 06:03'); punch('B2', '22 21:55', '23 06:03'); await w.sync();
    const i = w.collections.attendanceRecords.findIndex(x => x.id === rec('B2', '23').id); w.collections.attendanceRecords[i] = attendance.applyManualAttendanceEdit(rec('B2', '23'), { checkInTime: new RealDate(2026, 11, 23, 8, 0).toISOString() }, 'hr');
    roster(['B2', '22', 1]); await w.sync({ force: true }); assert.strictEqual(rec('B2', '23').recordType, 'WORK'); assert(rec('B2', '23').manualTimes);
    // Đêm 30/11 thuộc kỳ tháng 11 đã chốt: không ghi được sang đó thì bản ghi sáng 01/12 phải giữ nguyên.
    const cfg = w.appData.attendanceSourceConfig; w.appData.attendanceSourceConfig = { ...cfg, syncFrom: '2026-11-01' };
    reset(); roster(); w.punches.push({ code: 'B1', store: '268', at: '2026-12-01 06:03:00' }); await w.sync(); assert.strictEqual(rec('B1', '01').recordType, 'WORK');
    w.collections.shiftRoster = [{ id: 1, employeeCode: 'B1', workDate: '2026-11-30', shiftTemplateId: 1, status: 'SCHEDULED' }]; w.collections.payrollPeriods = [{ id: 9, periodName: 'T11', periodMonth: 11, periodYear: 2026, status: 'FINALIZED' }];
    await w.sync({ force: true }); assert.strictEqual(rec('B1', '01').recordType, 'WORK', 'kỳ đã chốt'); w.collections.payrollPeriods = [];
    await w.sync({ force: true }); assert.strictEqual(rec('B1', '01').recordType, 'ABSENT', 'chưa chốt thì chuyển'); w.appData.attendanceSourceConfig = cfg;
  });
  await test('Bản ghi trống: giải trình đang chờ tự đóng, không thành Vắng; Nhân Sự nhập giờ được', async () => {
    reset(); roster(); punch('B1', '22 21:55', '23 06:03'); await w.sync(); assert.strictEqual((await post(ST, 'explain', { workDate: '2026-12-23', type: 'OTHER', reason: 'x' })).status, 200);
    roster(['B1', '22', 1], ['B1', '23', 1]); await w.sync({ force: true }); let r = (await board(ST))['23'];
    assert.strictEqual(rec('B1', '23').explain.status, 'REJECTED'); assert.strictEqual(r.statusText, 'Vắng, chưa có đơn', 'đêm 23 có ca mà không chấm'); assert(r.id);
    const i = w.collections.attendanceRecords.findIndex(x => x.id === r.id); w.collections.attendanceRecords[i] = attendance.applyManualAttendanceEdit(rec('B1', '23'), { recordType: 'WORK', checkInTime: new RealDate(2026, 11, 23, 22, 0).toISOString(), checkOutTime: new RealDate(2026, 11, 24, 6, 0).toISOString() }, 'hr');
    await w.sync({ force: true }); r = (await board(ST))['23']; assert.strictEqual(show(r), '22:00 | 06:00 (hôm sau) | Đủ công');
    roster(['B1', '22', 1]); reset(); punch('B1', '22 21:55', '23 06:03'); await w.sync(); assert(!(await board(ST))['23']);
  });
  await test('Ca gãy 4 lần mà bản ghi chưa chia buổi: form 2 ô thì máy chủ nhận 2 mốc; sửa mỗi ghi chú không khoá giờ', async () => {
    reset(); roster(['B1', '24', 2], ['B1', '23', 2]); w.collections.attendanceRecords = [{ id: 1, ...attendance.defaultAttendanceRecord('B1', '2026-12-24', 'SHIFT_BASED'), checkInTime: new RealDate(2026, 11, 24, 6, 0).toISOString() }];
    const r = (await board(ST))['24']; assert.strictEqual(r.slots.length, 1); assert.strictEqual((await post(ST, 'explain', { workDate: '2026-12-24', type: 'FORGOT', reason: 'x', timeIn: '06:00', timeOut: '20:00' })).status, 200);
    punch('B1', '23 05:58', '23 10:00', '23 19:58', '23 20:03'); await w.sync(); const b = (await board(ST))['23'], c = rec('B1', '23');
    assert(!attendance.applyManualAttendanceEdit(c, { checkInTime: new RealDate(b.inAt).toISOString(), checkOutTime: new RealDate(b.outAt).toISOString(), note: 'x' }, 'hr').manualTimes);
  });
  await test('Phân ca đổi giữa lúc gửi và lúc duyệt: giờ giải trình giữ đúng ngày, không ra giờ âm', async () => {
    reset(); roster(['B1', '23', 1]); punch('B1', '23 21:55'); await w.sync(); await post(ST, 'explain', { workDate: '2026-12-23', type: 'FORGOT', reason: 'x', timeIn: '21:55', timeOut: '06:05' });
    roster(); assert.strictEqual((await post(QL, 'decide', { employeeCode: 'B1', workDate: '2026-12-23', approve: true })).status, 200); assert.strictEqual(rec('B1', '23').hoursWorked, 8.17);
  });
  await test('Chỉ có một lượt chấm gần giờ tan: chỉ báo thiếu giờ đến, không kèm về sớm', async () => {
    reset(); roster(); punch('B5', '24 14:30'); await w.sync(); assert.strictEqual((await board(IT))['24'].statusText, 'Thiếu giờ đến');
  });
  await test('Công thứ 7 ghi trên bản ghi: chuyển phòng ban hay xoá nhóm không đổi; đổi số công cùng phòng thì theo; siêu thị không áp dụng', async () => {
    const payroll = require('../lib/payroll'); reset(); roster(); sat(G({ depts: ['Kế Toán'] })); punch('B3', '19 08:00', '19 12:00'); await w.sync(); assert.strictEqual(rec('B3', '19').dayCredit, 0.5);
    const days = (u, code, recs) => payroll.computeEmployeePayslip(code, { id: 1, periodMonth: 12, periodYear: 2026 }, { ...w.appData, hrProcesses: [], laborContracts: [{ id: 1, employeeCode: code, status: 'ACTIVE', contractType: 'INDEFINITE', baseSalary: 24000000, startDate: '2020-01-01', dept: u.dept }], attendanceRecords: recs }, payroll.defaultRateConfig());
    sat(); w.appData.attendanceSyncState.lastFullAt = null; await w.sync(); assert.strictEqual(days(KT, 'B3', w.collections.attendanceRecords).workDays, 0.5, 'xoá nhóm');
    await w.sync({ force: true }); assert.strictEqual(days(KT, 'B3', w.collections.attendanceRecords).workDays, 1, 'khai nhầm rồi xoá: Đồng Bộ Ngay thì tính lại');
    sat(G({ depts: ['Marketing', 'Kế Toán'], credit: 1 })); await w.sync({ force: true }); assert.strictEqual(rec('B3', '19').dayCredit, 1, 'cùng phòng đổi số công');
    const real = w.appData.users; sat(G({ depts: ['Marketing'] })); w.appData.users = real.map(u => (u.username === 'kt' ? { ...u, dept: 'Marketing' } : u)); await w.sync({ force: true }); w.appData.users = real; assert.strictEqual(rec('B3', '19').dayCredit, 1, 'chuyển phòng');
    sat(G({ depts: ['Kế Toán'] })); const lv = { employeeCode: 'B3', workModel: 'OFFICE_HOURS', ...attendance.assertValidLeaveRequest({ leaveType: 'UNPAID', fromDate: '2026-12-12', toDate: '2026-12-12' }, w.appData, { workModel: 'OFFICE_HOURS', dept: 'Kế Toán' }) };
    const recs = attendance.buildLeaveAttendanceRecords(lv, [], []).map(x => x.record); sat(); assert.strictEqual(days(KT, 'B3', recs).unpaidDays, 0.5, 'theo đơn');
    sat(G({ allDepts: true })); assert.strictEqual(days(ST, 'B1', [{ employeeCode: 'B1', workDate: '2026-12-19', recordType: 'WORK' }]).workDays, 1, 'siêu thị');
  });
  await test('Đơn nghỉ qua máy chủ: số công thứ 7 trình duyệt gửi lên bị bỏ, lấy theo nhóm; bảng lương không nhận số lạ', async () => {
    const { CREATE_MODULE_CONFIGS } = require('../lib/createValidation'); const payroll = require('../lib/payroll'); sat(G({ depts: ['Kế Toán'] }));
    const send = (extra) => { const p = { leaveType: 'UNPAID', fromDate: '2026-12-12', toDate: '2026-12-12', reason: 'x', fromExplain: true, ...extra }; CREATE_MODULE_CONFIGS.leaveRequests.extraValidate(p, [], KT, { ...w.appData, hrProcesses: [], leaveBalances: [], formTemplates: {} }); return p; };
    for (const forged of [[0.001], [-5], undefined]) { const p = send({ saturdayCredits: forged, saturdayDept: 'X' }); assert.deepStrictEqual([p.saturdayCredits, p.saturdayDept, p.daysCount], [[0.5], 'Kế Toán', 0.5]); }
    const p = send({ fromDate: '2026-12-14', toDate: '2026-12-14', saturdayCredits: [-5] }); assert.strictEqual(p.saturdayCredits, null);
    const pay = payroll.computeEmployeePayslip('B3', { id: 1, periodMonth: 12, periodYear: 2026 }, { ...w.appData, hrProcesses: [], laborContracts: [{ id: 1, employeeCode: 'B3', status: 'ACTIVE', contractType: 'INDEFINITE', baseSalary: 22000000, startDate: '2020-01-01' }], attendanceRecords: [{ employeeCode: 'B3', workDate: '2026-12-14', recordType: 'LEAVE_UNPAID', dayCredit: -5 }] }, payroll.defaultRateConfig()); assert.strictEqual(pay.unpaidDays, 1); sat();
  });
  await test('Sáng ghé siêu thị, tối mới vào ca đêm: không đẩy sang hôm trước, không thành giờ đến của ca đêm', async () => {
    reset(); roster(['B1', '21', 4], ['B1', '22', 1], ['B2', '22', 1]); punch('B1', '21 06:25', '21 12:00', '22 09:00', '22 21:55', '23 06:00'); punch('B2', '22 09:00', '22 22:20', '23 06:00'); await w.sync();
    const r = await board(ST), s = await board(ST2); assert.strictEqual(show(r['21']), '06:25 | 12:00 | Về sớm 120 phút'); assert.strictEqual(show(r['22']), '21:55 | 06:00 (hôm sau) | Đủ công');
    assert(!rec('B2', '21'), 'ngày nghỉ không thêm công'); assert.strictEqual(show(s['22']), '22:20 | 06:00 (hôm sau) | Đi muộn 20 phút'); w.writes = 0; await w.sync({ force: true }); assert.strictEqual(w.writes, 0);
  });
  await test('Ranh giới lượt sáng: hôm trước chỉ chấm ban ngày thì không nhận; hôm trước có ca tan sau 18:00 thì không nhận', async () => {
    const shifts = { 4: { startMin: 390, endMin: 840 }, 6: { startMin: 960, endMin: 1250 }, 1: { startMin: 1320, endMin: 1800 } }; const run = (prev, ...p) => Object.fromEntries(attendance.assignPunches(p.map(x => `2026-12-${x}:00`), d => (d === '2026-12-22' ? shifts[1] : d === '2026-12-21' ? shifts[prev] || null : null)));
    assert.strictEqual(run(null, '21 08:00', '22 06:05')['2026-12-21'].length, 1); assert.strictEqual(run(6, '21 15:55', '21 20:51', '22 06:05')['2026-12-21'].length, 2); assert.strictEqual(run(null, '21 21:50', '22 06:05')['2026-12-21'].length, 2);
  });
  await test('Ngày sát biên ghi lỗi thì lượt sau lấy lại', async () => {
    reset(); roster(); punch('B1', '17 21:55', '18 06:03', ...['18', '19', '20', '21', '22', '23', '24'].map(d => `${d} 17:00`)); await w.sync(); Object.assign(w.appData.attendanceSyncState, { lastFullAt: null, coveredTo: '2026-12-24' }); roster(['B1', '17', 1]);
    w.beforeWrite = (r) => { if (r.workDate === '2026-12-17') throw new Error('lỗi ghi giả lập'); return r; }; await w.sync(); w.beforeWrite = null; assert.strictEqual(w.appData.attendanceSyncState.coveredTo, '2026-12-16');
    w.appData.attendanceSyncState.lastFullAt = null; await w.sync(); assert.strictEqual(show((await board(ST))['17']), '21:55 | 06:03 (hôm sau) | Đủ công');
  });
  await test('Bản ghi trống chỉ thêm ghi chú thì vẫn trống; bản ghi thuộc kỳ đã chốt không bị làm trống', async () => {
    reset(); roster(); punch('B1', '22 21:55', '23 06:03'); await w.sync(); roster(['B1', '22', 1]); await w.sync({ force: true });
    const i = w.collections.attendanceRecords.findIndex(x => x.id === rec('B1', '23').id); w.collections.attendanceRecords[i] = attendance.applyManualAttendanceEdit(rec('B1', '23'), { recordType: 'ABSENT', checkInTime: null, checkOutTime: null, note: 'x' }, 'hr');
    assert.strictEqual((await board(ST))['23'].statusText, 'Giờ chấm đã tính cho ca hôm trước');
    const cfg = w.appData.attendanceSourceConfig; w.appData.attendanceSourceConfig = { ...cfg, syncFrom: '2026-11-01' }; reset(); roster(); w.punches.push({ code: 'B1', store: '268', at: '2026-12-01 06:03:00' }); await w.sync();
    w.collections.shiftRoster = [{ id: 1, employeeCode: 'B1', workDate: '2026-11-30', shiftTemplateId: 1, status: 'SCHEDULED' }]; w.collections.payrollPeriods = [{ id: 9, periodName: 'T12', periodMonth: 12, periodYear: 2026, status: 'FINALIZED' }];
    await w.sync({ force: true }); assert.strictEqual(rec('B1', '01').recordType, 'WORK'); w.appData.attendanceSourceConfig = cfg; w.collections.payrollPeriods = [];
  });
  await test('Biên khoảng đồng bộ: không ghi trước ngày bắt đầu lấy dữ liệu; ngày sát biên dùng đúng ca hai ngày trước; bản ghi ngoài khoảng giữ nguyên', async () => {
    reset(); roster(); punch('B1', '01 06:03'); w.collections.shiftRoster = [{ id: 1, employeeCode: 'B1', workDate: '2026-11-30', shiftTemplateId: 1, status: 'SCHEDULED' }]; await w.sync(); assert(!w.collections.attendanceRecords.some(r => r.workDate < '2026-12-01'));
    const again = async (...list) => { roster(...list); Object.assign(w.appData.attendanceSyncState, { lastFullAt: null, coveredTo: '2026-12-24' }); await w.sync(); };
    reset(); roster(); punch('B1', '17 06:00', '17 15:55', '18 00:05', '25 08:00'); await w.sync(); await again(['B1', '16', 1], ['B1', '17', 7]); assert.strictEqual(show((await board(ST))['17']), '15:55 | 00:05 (hôm sau) | Đủ công');
    reset(); roster(); punch('B1', '17 06:00', '25 08:00'); await w.sync(); await again(['B1', '16', 1]); assert.strictEqual(rec('B1', '17').recordType, 'WORK', 'chưa ghi được sang 16 thì giữ');
  });
  w.server.close(); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
