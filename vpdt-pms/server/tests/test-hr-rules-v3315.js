// tests/test-hr-rules-v3315.js — v33.15: nghỉ theo lịch ca ở siêu thị, chặn nghỉ thứ 7/chủ nhật, tiền ca lễ, mốc không trích bảo hiểm, vắng không đơn do Nhân Sự quyết định, chặn tự sửa công.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), eq = assert.strictEqual, RealDate = Date, off = new RealDate(2026, 11, 29, 10, 0).getTime() - RealDate.now();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + off])); } static now() { return RealDate.now() + off; } };
const SM = 'Siêu thị A', u = (username, name, dept, posType, perms = {}, x = {}) => ({ username, name, dept, posType, perms, active: true, ...x });
const NV = u('nv', 'Nguyễn Văn A', SM, 'STORE'), GD = u('gd', 'Giám Đốc', SM, 'STORE', {}, { jobTitle: 'Giám đốc siêu thị' }), HR = u('hr', 'Nhân Sự 1', 'Nhân Sự', 'HO', { hrAttendanceManage: true }), HR2 = u('hr2', 'Nhân Sự 2', 'Nhân Sự', 'HO', { hrAttendanceManage: true }), VP = u('vp', 'Văn Phòng', 'IT', 'HO'), users = [NV, GD, HR, HR2, VP];
const employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: `BL${i + 1}`, username: x.username, status: 'ACTIVE' })), roster = (code, days, status = 'SCHEDULED') => days.map((d, i) => ({ id: Number(code.slice(2)) * 1000 + i, employeeCode: code, workDate: `2026-12-${d}`, shiftTemplateId: 1, status }));
const sent = [], nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (to, t, title, msg) => { sent.push({ to: [].concat(to).sort().join(), title, msg }); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles, stores: [SM], publicHolidays: [], shiftTemplates: [{ id: 1, shiftName: 'Sáng', startTime: '06:00', endTime: '14:00' }], attendanceHoConfig: { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 }, attendanceSyncState: { lastOkAt: '2026-12-29T08:00:00', dataDays: Array.from({ length: 28 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`) } }, collections: { attendanceRecords: [], leaveRequests: [], hrProcesses: [], payrollPeriods: [], shiftRoster: [] } });
const attendance = require('../lib/attendance'), leave = require('../lib/annualLeave'), payroll = require('../lib/payroll'), { warnSelfEdit } = require('../lib/attendanceSelfEdit');
let ok = 0, bad = 0; const run = async (name, fn) => { try { await fn(); ok++; console.log('  ✅', name); } catch (e) { bad++; console.log('  FAIL', name, '\n   ->', e.stack.split('\n').slice(0, 6).join('\n')); } };

(async () => {
  await w.start(); const store = { workModel: 'SHIFT_BASED', dept: SM }, ask = (type, a, b, rows, policy, x = {}) => attendance.assertValidLeaveRequest({ typeId: type, leaveType: type, fromDate: `2026-12-${a}`, toDate: `2026-12-${b}`, ...x }, { shiftRoster: rows, leavePolicy: policy, publicHolidays: [], shiftTemplates: w.appData.shiftTemplates, attendanceHoConfig: w.appData.attendanceHoConfig }, store);
  // Tuần 21/12 (thứ 2) – 27/12 (chủ nhật): nghỉ thứ 4, làm thứ 7 hoặc chủ nhật.
  const week = roster('BL1', ['21', '22', '24', '25', '26', '27']);
  await run('Phép năm, nghỉ bù, không lương ở siêu thị: trừ đúng ngày có ca, kể cả thứ 7, chủ nhật; ngày lịch ca nghỉ không trừ; chọn cách cũ thì như trước', () => {
    for (const t of ['ANNUAL', 'COMP', 'UNPAID']) { const v = ask(t, '21', '27', week); eq(v.daysCount, 6, t); eq(v.offDays.join(), '2026-12-23'); eq(v.saturdayDays.join(), '2026-12-26,2026-12-27'); }
    eq(ask('ANNUAL', '26', '26', week).daysCount, 1); assert.throws(() => ask('ANNUAL', '23', '23', week), /không có ngày làm việc/); eq(ask('ANNUAL', '21', '27', []).daysCount, 5, 'chưa xếp lịch: thứ 2 – thứ 6');
    const old = { storeDays: 'WEEKDAY' }; eq(ask('ANNUAL', '21', '27', week, old).daysCount, 5); eq(ask('ANNUAL', '23', '23', week, old).daysCount, 1); eq(ask('COMP', '26', '27', week).compHours, 16);
    const v = ask('ANNUAL', '21', '27', week), rec = attendance.buildLeaveAttendanceRecords({ ...v, employeeCode: 'BL1', workModel: 'SHIFT_BASED' }, [], []); eq(rec.map(r => r.record.workDate.slice(8)).join(), '21,22,24,25,26,27', 'ngày công khớp số ngày trừ');
    const used = leave.usage({ employeeCode: 'BL1', year: 2026, usedDays: 0 }, [{ ...v, employeeCode: 'BL1', leaveType: 'ANNUAL', status: 'PENDING' }], []).used; eq(used[12], 6);
    const cross = { ...ask('ANNUAL', '21', '27', week), employeeCode: 'BL1', leaveType: 'ANNUAL', status: 'PENDING', fromDate: '2026-11-30', toDate: '2026-12-02', daysCount: 2, offDays: ['2026-11-30'], saturdayDays: [], saturdayCredits: [] }; const m = leave.usage({ employeeCode: 'BL1', year: 2026, usedDays: 0 }, [cross], []).used; eq([m[11], m[12]].join(), '0,2', 'ngày nghỉ theo lịch không tính vào tháng nào');
  });
  await run('Chặn nghỉ thứ 7, chủ nhật: chỉ vướng ngày có ca; siêu thị áp dụng khác; nghỉ nửa ngày cũng chặn; ốm và văn phòng không bị chặn', () => {
    const block = { storeWeekend: 'BLOCK' }; assert.throws(() => ask('ANNUAL', '25', '27', week, block), /không cho nghỉ thứ 7, chủ nhật có ca \(26\/12, 27\/12\)/); eq(ask('ANNUAL', '21', '25', week, block).daysCount, 4);
    eq(ask('ANNUAL', '21', '27', roster('BL1', ['21', '22', '23', '24', '25']), block).daysCount, 5, 'cuối tuần không có ca thì nộp được'); eq(ask('ANNUAL', '26', '26', week, { ...block, storeWeekendOther: [SM] }).daysCount, 1); assert.throws(() => ask('ANNUAL', '26', '26', week, { storeWeekendOther: [SM] }), /không cho nghỉ/);
    assert.throws(() => ask('ANNUAL', '26', '26', week, block, { unit: 'HALF', half: 'AM' }), /không cho nghỉ/); eq(ask('SICK', '26', '27', week, block).daysCount, 2);
    const ho = attendance.assertValidLeaveRequest({ leaveType: 'ANNUAL', fromDate: '2026-12-21', toDate: '2026-12-27' }, { leavePolicy: block, shiftRoster: [] }, { workModel: 'OFFICE_HOURS', dept: 'IT' }); eq(ho.daysCount, 5);
    const good = { baseDays: 12, accrual: 'MONTHLY', seniorityYears: 5, carryOver: true, carryUntilMonth: 3 }; eq(leave.cleanPolicy(good, 'x').storeDays, 'ROSTER'); assert.throws(() => leave.cleanPolicy({ ...good, storeWeekend: 'X' }, 'x'), /Chọn cho phép/); assert.throws(() => leave.cleanPolicy({ ...good, storeWeekendOther: 'A' }, 'x'), /không hợp lệ/);
  });
  const pay = (cfg, records, more = {}, code = 'BL1') => payroll.computeEmployeePayslip(code, { periodYear: 2026, periodMonth: 12 }, { employeeProfiles, users, hrProcesses: [], publicHolidays: [{ date: '2026-12-24', holidayDate: '2026-12-24' }], laborContracts: [{ id: 1, employeeCode: code, status: 'ACTIVE', contractType: 'INDEFINITE', baseSalary: 26000000, startDate: '2025-01-01' }], attendanceRecords: records.map(r => ({ employeeCode: code, ...r })), leaveRequests: [], overtimeRequests: [], holidayRoster: roster(code, ['24']), ...more }, { ...payroll.defaultRateConfig(), ...cfg });
  const line = (r, c) => r.details.find(d => d.componentCode === c)?.amount || 0, W = (d, x = {}) => ({ workDate: `2026-12-${d}`, recordType: 'WORK', checkInTime: `2026-12-${d}T06:00:00`, checkOutTime: `2026-12-${d}T14:00:00`, ...x });
  await run('Tiền ca lễ: mặc định tắt; bật thì cộng thêm theo hệ số, chỉ siêu thị có ca và có chấm công', () => {
    eq(line(pay({}, [W('24')]), 'HOLIDAY_SHIFT'), 0, 'mặc định tắt'); const on = { holidayShiftOn: 1 }; eq(line(pay(on, [W('24'), W('25')]), 'HOLIDAY_SHIFT'), 3000000); eq(line(pay({ ...on, holidayShiftRate: 2 }, [W('24')]), 'HOLIDAY_SHIFT'), 2000000);
    eq(line(pay(on, [W('24')], { holidayRoster: [] }), 'HOLIDAY_SHIFT'), 0, 'không có ca: phải có đơn làm thêm'); eq(line(pay(on, [W('24')], { holidayRoster: roster('BL1', ['24'], 'CANCELLED') }), 'HOLIDAY_SHIFT'), 0); eq(line(pay(on, [W('24', { checkInTime: null, checkOutTime: null })]), 'HOLIDAY_SHIFT'), 0); eq(line(pay(on, [W('24')], {}, 'BL5'), 'HOLIDAY_SHIFT'), 0, 'văn phòng');
    const a = pay({}, [W('24')]), b = pay(on, [W('24')]); eq(b.grossIncome - a.grossIncome, 3000000);
  });
  await run('Mốc không trích bảo hiểm cấu hình được, mặc định 14, đặt 0 thì luôn trích', () => {
    const days = (n) => Array.from({ length: n }, (_, i) => ({ workDate: `2026-12-${String(i + 1).padStart(2, '0')}`, recordType: 'LEAVE_UNPAID' })), bh = (cfg, n) => line(pay(cfg, days(n)), 'SOCIAL_INSURANCE') > 0;
    eq([bh({}, 13), bh({}, 14), bh({ insuranceOffDays: 10 }, 10), bh({ insuranceOffDays: 0 }, 20), bh({ insuranceOffDays: 20 }, 14)].join(), 'true,false,false,true,true');
  });
  const decide = (user, action, days, reason = 'Không liên lạc được', code = 'BL1') => w.api(user, 'POST', '/api/attendance-board/absences/decide', { action, reason, items: days.map(d => ({ employeeCode: code, workDate: `2026-12-${d}` })) }), absences = async () => (await w.api(HR, 'GET', '/api/attendance-board/absences?month=2026-12')).body.rows.filter(r => r.employeeCode === 'BL1');
  await run('Vắng không đơn: không tự trừ; còn hạn giải trình thì chưa quyết định; Trừ, Không trừ, Bỏ quyết định; báo nhân viên', async () => {
    w.collections.shiftRoster = roster('BL1', ['21', '22', '28']); w.collections.attendanceRecords = [{ id: 1, ...attendance.absentRecord('BL1', '2026-12-22', 'SHIFT_BASED') }];
    let rows = await absences(); eq(rows.map(r => `${r.workDate.slice(8)}:${r.wait}`).join(), '21:,22:,28:Còn hạn giải trình'); eq((await decide(NV, 'DEDUCT', ['21'])).status, 403); eq((await decide(HR, 'DEDUCT', ['21'], '')).status, 400);
    const r = await decide(HR, 'DEDUCT', ['21', '22', '28']); eq(r.body.done.length, 2, JSON.stringify(r.body)); assert(/Còn hạn giải trình/.test(r.body.failed[0].error)); assert(sent.some(s => s.to === 'nv' && /bị trừ lương/.test(s.title)));
    eq(w.collections.attendanceRecords.filter(x => x.recordType === 'LEAVE_UNPAID').length, 2); eq(pay({}, w.collections.attendanceRecords).unpaidDays, 2); rows = await absences(); eq(rows.filter(x => x.absence?.action === 'DEDUCT').length, 2);
    eq((await decide(HR, 'KEEP', ['22'], 'Mất điện')).body.done.length, 1); eq(pay({}, w.collections.attendanceRecords).unpaidDays, 1); eq((await decide(HR, 'UNDO', ['21'], '')).body.done.length, 1); const back = w.collections.attendanceRecords.find(x => x.workDate === '2026-12-21'); eq([back.recordType, back.absence, back.leaveLabel].join(), 'ABSENT,,'); eq(pay({}, w.collections.attendanceRecords).unpaidDays, 0);
  });
  await run('Có đơn nghỉ được duyệt sau khi đã trừ: ngày đó về đúng đơn; kỳ lương đã chốt thì không đổi được', async () => {
    await decide(HR, 'DEDUCT', ['21']); const rec = w.collections.attendanceRecords.find(x => x.workDate === '2026-12-21'), out = attendance.buildLeaveAttendanceRecords({ employeeCode: 'BL1', leaveType: 'ANNUAL', pay: 'COMPANY', typeId: 'ANNUAL', fromDate: '2026-12-21', toDate: '2026-12-21', workModel: 'SHIFT_BASED' }, [rec], []); eq([out.length, out[0].record.recordType, out[0].record.absence].join(), '1,LEAVE_PAID,');
    const edited = attendance.applyManualAttendanceEdit(rec, { recordType: 'WORK' }, 'hr', {}); eq(edited.absence, undefined); w.collections.payrollPeriods = [{ id: 1, periodName: 'T12', periodYear: 2026, periodMonth: 12, status: 'FINALIZED' }]; assert(/đã chốt/.test((await decide(HR, 'KEEP', ['21'])).body.failed[0].error)); w.collections.payrollPeriods = [];
  });
  await run('Nhân Sự không tự sửa công của mình; có quyền riêng thì được và cảnh báo người duyệt, Nhân Sự khác, ghi nhật ký', async () => {
    assert.throws(() => attendance.assertMayEditOwn(HR, 'BL3', employeeProfiles), /không được tự sửa công/); eq(attendance.assertMayEditOwn(HR, 'BL1', employeeProfiles), false); eq(attendance.assertMayEditOwn({ ...HR, perms: { ...HR.perms, hrAttendanceSelfEdit: true } }, 'BL3', employeeProfiles), true);
    const sr = roster('BL2', ['21']); w.collections.shiftRoster = sr; const boss = { ...GD, perms: { hrAttendanceManage: true } }; assert(/không được tự sửa/.test((await decide(boss, 'KEEP', ['21'], 'x', 'BL2')).body.failed[0].error));
    sent.length = 0; const me = { ...NV, perms: { hrAttendanceSelfEdit: true, hrAttendanceManage: true } }; await warnSelfEdit({ freshUser: me, ip: '' }, users, '2026-12-21', 'sửa bản ghi công'); eq(sent[0].to, 'gd,hr,hr2'); assert(w.logs.some(l => l.actionType === 'ATTENDANCE_SELF_EDIT'));
  });
  await run('Kỳ lương đã duyệt: không quyết định được; kỳ đã tính: trừ hoặc bỏ trừ thì phải Tính Lương lại, Không Trừ thì không', async () => {
    w.collections.shiftRoster = roster('BL1', ['21', '22']); w.collections.attendanceRecords = []; const period = (status) => { w.collections.payrollPeriods = [{ id: 1, periodName: 'T12', periodYear: 2026, periodMonth: 12, status, calculatedAtMs: 1 }]; }, stale = () => !!w.collections.payrollPeriods[0].leaveChangedAtMs;
    period('APPROVED'); assert(/đã duyệt/.test((await decide(HR, 'DEDUCT', ['21'])).body.failed[0].error)); eq((await absences())[0].wait, 'Kỳ lương đã duyệt');
    period('DRAFT'); await decide(HR, 'KEEP', ['21']); eq(stale(), false); await decide(HR, 'DEDUCT', ['21']); eq(stale(), true); assert.throws(() => payroll.applySubmitForApproval({ ...w.collections.payrollPeriods[0], employeeCount: 1 }, 'x', 'x', []), /Tính Lương lại/);
    period('PENDING_APPROVAL'); await decide(HR, 'UNDO', ['21'], ''); eq(stale(), true); w.collections.payrollPeriods = [];
  });
  await run('Máy chấm công gửi bù: ngày Không Trừ thành ngày công và hết quyết định; ngày đã trừ thì giữ, có cờ xem lại, bỏ quyết định ra ngày công đủ giờ', async () => {
    const place = { workModel: 'SHIFT_BASED', dept: SM }, data = { shiftTemplates: [{ id: 1, startTime: '06:00', endTime: '14:00' }], shiftRoster: roster('BL1', ['21']), publicHolidays: [] }, punch = { employeeCode: 'BL1', workDate: '2026-12-21', times: ['2026-12-21 05:58:00', '2026-12-21 14:03:00'], storeCode: '1', place: '' };
    const absent = attendance.absentRecord('BL1', '2026-12-21', 'SHIFT_BASED'), kept = attendance.applyClockDay(attendance.decideAbsence(absent, 'KEEP', 'x', HR), punch, place, data); eq(kept.recordType, 'WORK'); eq(kept.absence, undefined);
    const cut = attendance.applyClockDay(attendance.decideAbsence(absent, 'DEDUCT', 'x', HR), punch, place, data); eq(cut.recordType, 'LEAVE_UNPAID'); eq(attendance.absenceHasClock(cut), true); eq(attendance.absenceHasClock(attendance.decideAbsence(absent, 'DEDUCT', 'x', HR)), false);
    const back = attendance.decideAbsence(cut, 'UNDO', '', HR, { dept: SM, appData: data }); eq(back.recordType, 'WORK'); assert(back.hoursWorked >= 7.9, String(back.hoursWorked)); eq(back.isLate, false); eq(back.absence, undefined); eq(attendance.applyClockDay(back, punch, place, data)?.recordType ?? 'WORK', 'WORK');
    assert.throws(() => attendance.decideAbsence({ ...kept }, 'DEDUCT', 'x', HR), /không còn là ngày vắng/); const old = { ...kept, absence: { action: 'KEEP', before: { recordType: 'ABSENT' } } }; eq(attendance.decideAbsence(old, 'UNDO', '', HR).recordType, 'WORK', 'không biến ngày công thành vắng');
  });
  await run('Ngày lễ đã trả theo đơn làm thêm thì không trả thêm tiền ca lễ', () => {
    const on = { holidayShiftOn: 1 }, ot = (a, b, minutes) => ({ id: 9, employeeCode: 'BL1', workDate: '2026-12-24', startTime: a, endTime: b, status: 'SETTLED', settlement: 'PAY', result: { hours: minutes / 60, weighted: minutes / 20, bands: [{ dayType: 'HOLIDAY', rate: 3, minutes }] } }), got = (o) => line(pay(on, [W('24')], { overtimeRequests: [o], shiftTemplates: [{ id: 1, startTime: '06:00', endTime: '14:00' }] }), 'HOLIDAY_SHIFT');
    eq(got(ot('06:00', '14:00', 480)), 0, 'đã trả cả ca theo đơn'); eq(got(ot('14:00', '16:00', 120)), 3000000, 'làm thêm sau ca: vẫn được tiền ca lễ'); eq(got(ot('13:00', '16:00', 120)), 3000000, 'giờ trong ca đã trừ lúc chốt đơn');
  });
  await run('Đổi ca: giám đốc siêu thị khai ở Quy Trình Duyệt duyệt được, không cần quyền riêng; không tự duyệt; người khác không', () => {
    const flow = require('../lib/attendanceFlow'), { filterShiftSwapRequestsForUser } = require('../lib/recordViewScope'), ctx = flow.context(null, users), swap = { id: 1, status: 'PENDING', creator: 'nv', requesterEmployeeCode: 'BL1', targetEmployeeCode: 'BL9', requesterRosterId: 1000, dept: SM };
    eq(flow.swapManagers(NV, ctx).join(), 'gd'); assert(flow.swapApprovers(NV, SM, '', ctx).includes('hr')); eq(flow.swapManagers(NV, ctx, 'gd').join(), '', 'giám đốc là người nhận ca thì không duyệt'); eq(flow.swapManagers(GD, ctx).join(), '');
    attendance.assertShiftSwapApprover(GD, { storeCode: SM }, 'nv', 'x', flow.swapManagers(NV, ctx)); assert.throws(() => attendance.assertShiftSwapApprover(GD, { storeCode: SM }, 'gd', 'x', ['gd']), /tự duyệt/); assert.throws(() => attendance.assertShiftSwapApprover(NV, { storeCode: SM }, 'z', 'x', ['gd']), /không có quyền/);
    const see = (who, x = {}) => filterShiftSwapRequestsForUser([{ ...swap, ...x }], who, { users, employeeProfiles, shiftRoster: roster('BL1', ['21']) }); eq(see(GD)[0].canDecide, true); eq(see(NV)[0].canDecide, false); eq(see(u('z', 'Z', 'Siêu thị B', 'STORE')).length, 0); eq(see(HR)[0].canDecide, true);
  });
  await run('Hồ Sơ Của Tôi và Việc Của Tôi đi theo quyền vào module, nhóm quyền cũ tắt riêng cũng không khoá', () => {
    const { hasModuleAccessServer: can } = require('../lib/recordViewScope'), me = (moduleAccess) => ({ perms: { moduleAccess } });
    for (const [self, mod] of [['hrProfileMe', 'hrProfile'], ['hrLifecycleMyTasks', 'hrLifecycle'], ['hrAttendanceSelf', 'hrAttendance'], ['hrPayrollSelf', 'hrPayroll']]) { eq(can(me({ [self]: false }), self), true, self); eq(can(me({ [mod]: false }), self), false, mod); }
  });
  await run('Đơn nghỉ bị huỷ để lại ngày công trống: vẫn quyết định được như ngày vắng', () => {
    const blank = { ...attendance.absentRecord('BL1', '2026-12-21', 'SHIFT_BASED'), recordType: 'WORK', note: 'Đơn nghỉ phép đã bị huỷ' }, cut = attendance.decideAbsence(blank, 'DEDUCT', 'x', HR); eq(cut.recordType, 'LEAVE_UNPAID'); eq(attendance.decideAbsence(cut, 'UNDO', '', HR).recordType, 'ABSENT'); eq(attendance.decideAbsence(blank, 'KEEP', 'x', HR).absence.action, 'KEEP');
  });
  await run('Lương theo hợp đồng của kỳ: kích hoạt sớm hợp đồng mới không đổi lương tháng này; đổi giữa kỳ thì nhắc; hợp đồng chỉ hiệu lực kỳ sau thì báo rõ', () => {
    const c = (id, status, startDate, baseSalary, x = {}) => ({ id, employeeCode: 'BL1', status, contractType: 'INDEFINITE', startDate, baseSalary, history: [], ...x }), get = (list) => pay({}, [W('21')], { laborContracts: list }), base = (r) => r.details.find(d => d.componentCode === 'BASIC_SALARY');
    const early = base(get([c(1, 'SUPERSEDED', '2024-01-01', 10e6), c(2, 'ACTIVE', '2027-01-01', 15e6)])); eq(early.amount, 10e6); assert(/hợp đồng mới hiệu lực từ 01\/01\/2027/.test(early.note), early.note);
    const mid = base(get([c(1, 'SUPERSEDED', '2024-01-01', 10e6), c(2, 'ACTIVE', '2026-12-15', 15e6)])); eq(mid.amount, 15e6); assert(/giữa kỳ/.test(mid.note), mid.note); assert(/sau kỳ lương này/.test(get([c(2, 'ACTIVE', '2027-01-01', 15e6)]).reason)); assert(/đang hiệu lực/.test(base(get([c(2, 'ACTIVE', '2024-01-01', 15e6)])).note));
  });
  await run('Chấm dứt hợp đồng không qua Offboarding: tháng cuối vẫn có phiếu lương kèm nhắc rà soát; các tháng sau thì không', () => {
    const gone = employeeProfiles.map(p => (p.employeeCode === 'BL1' ? { ...p, status: 'INACTIVE' } : p)), k = (terminationDate, status = 'TERMINATED') => [{ id: 1, employeeCode: 'BL1', status, contractType: 'FIXED_TERM', startDate: '2024-01-01', endDate: '2026-12-20', terminationDate, baseSalary: 10e6, history: [] }], get = (list) => pay({}, [W('10')], { employeeProfiles: gone, laborContracts: list });
    const hist = (time) => ({ history: [{ action: 'EXPIRED', time }] }), exp = (endDate, time) => [{ ...k(null, 'EXPIRED')[0], endDate, ...hist(time) }];
    for (const list of [k('2026-12-20'), exp('2026-12-20', '09:00:00 22/12/2026'), exp('2027-06-30', '09:00:00 20/12/2026')]) { const r = get(list); eq(r.skipped, false, r.reason); assert(/nghỉ việc ngày 2026-12-20/.test(r.details[0].note), r.details[0].note); }
    const later = get(k('2027-01-05')); eq(later.details[0].amount, 10e6); assert(!/nghỉ việc/.test(later.details[0].note)); eq(get(k('2026-11-20')).skipped, true);
    eq(get(exp('2027-06-30', '09:00:00 20/11/2026')).skipped, true, 'bấm Hết hạn trước hạn: các tháng sau không còn lương'); eq(get(k(null)).skipped, true, 'không rõ ngày thì không đoán'); eq(get([{ ...k('2026-12-20')[0], contractType: 'PROBATION', hrProcessId: 5 }]).skipped, true, 'thử việc chưa kích hoạt');
    const off = [{ id: 1, processType: 'OFFBOARDING', status: 'COMPLETED', employeeUsername: 'nv', lastWorkingDate: '2026-11-28' }]; eq(pay({}, [], { employeeProfiles: gone, hrProcesses: off, laborContracts: k('2026-12-05') }).skipped, true, 'theo ngày nghỉ của Offboarding');
  });
  await run('Người chỉ được giao việc On/Offboarding không nhận lương, CCCD, địa chỉ; người quản lý quy trình thì đủ', () => {
    const { filterHrProcessesForUser: f } = require('../lib/recordViewScope'), item = { id: 1, processType: 'ONBOARDING', creator: 'z', fullName: 'A', plannedBaseSalary: 9e6, nationalId: '012345678901', currentAddress: 'HN', tasks: [{ templateId: 1, assignedToUsername: 'nv', leavePayoutInfo: { dailyRate: 5e5 } }] };
    const [low] = f([item], NV); eq(low.fullName, 'A'); eq(low.plannedBaseSalary, undefined); eq(low.nationalId, undefined); eq(low.currentAddress, undefined); eq(low.tasks[0].leavePayoutInfo, undefined); eq(low.tasks[0].templateId, 1); eq(item.nationalId, '012345678901', 'không sửa bản gốc');
    eq(f([item], { ...NV, perms: { hrOnboardingManage: true } })[0].plannedBaseSalary, 9e6); eq(f([item], { ...NV, perms: { hrOffboardingManage: true } })[0].plannedBaseSalary, undefined); eq(f([item], { ...NV, perms: { paymentManage: true } })[0].tasks[0].leavePayoutInfo.dailyRate, 5e5);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
