// tests/test-attendance-credit.js — v34.01: số công mỗi ngày (đi làm + nghỉ có lương + ngày lễ) và giờ công đã trừ giờ nghỉ giữa giờ. Hàm THẬT, không CSDL.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), board = require('../lib/attendanceBoard');
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.stack.split('\n').slice(0, 12).join('\n')}`); } };
// 03/2027: 01 là thứ 2; 06, 13 thứ 7; 07 chủ nhật.
const D = (d) => `2027-03-${String(d).padStart(2, '0')}`, iso = (d, t, n = 0) => new Date(new Date(`${D(d)}T${t}:00`).getTime() + n * 864e5).toISOString();
const HO = { code: 'A', name: 'A', dept: 'Kế Toán', workModel: 'OFFICE_HOURS', active: true, startDate: '2020-01-01' }, ST = { ...HO, code: 'S', dept: 'Siêu thị Mẫu', workModel: 'SHIFT_BASED' };
const cfg = { startTime: '08:00', endTime: '17:00', breakMinutes: 60, standardHoursPerDay: 8, lateGraceMinutes: 5 };
const T = [{ id: 1, shiftName: 'Sáng', startTime: '06:00', endTime: '14:00', breakMinutes: 30 }, { id: 2, shiftName: 'Gãy', startTime: '06:00', endTime: '10:00', startTime2: '16:00', endTime2: '20:00', punches: 2 }, { id: 3, shiftName: 'Đêm', startTime: '22:00', endTime: '07:00', breakMinutes: 30 }, { id: 4, shiftName: 'Chiều', startTime: '14:00', endTime: '22:00' }, { id: 5, shiftName: 'Dài', startTime: '06:00', endTime: '18:00', breakMinutes: 60 }];
const rec = (d, a, z, o = {}, n = 0) => { const i = a && iso(d, a), e = z && iso(d, z, n); return { id: d, workDate: D(d), recordType: 'WORK', checkInTime: i || null, checkOutTime: e || null, hoursWorked: i && e ? Math.round((new Date(e) - new Date(i)) / 36000) / 100 : null, ...o }; };
const run = (emp, records, o = {}) => { const rows = board.buildBoard({ employees: [emp], records: records.map(r => ({ employeeCode: emp.code, ...r })), leaves: (o.leaves || []).map((l, i) => ({ id: i + 1, employeeCode: emp.code, status: 'APPROVED', daysCount: 1, ...l })), shiftRoster: (o.roster || []).map(([d, t]) => ({ employeeCode: emp.code, workDate: D(d), shiftTemplateId: t, status: 'SCHEDULED' })), shiftTemplates: T, hoConfig: { ...cfg, ...o.cfg }, publicHolidays: (o.holidays || []).map(d => ({ date: D(d) })), from: D(1), to: D(31), today: o.today || '2027-04-10', nowMinutes: 600, dataDays: Array.from({ length: 31 }, (_, i) => D(i + 1)), everyDay: true }); return { total: Math.round(rows.reduce((s, r) => s + (r.credit || 0), 0) * 1e4) / 1e4, on: (d) => rows.find(r => r.workDate === D(d)) }; };
const L = (type, a, z = a, o = {}) => ({ leaveType: type, fromDate: D(a), toDate: D(z), unit: 'DAY', ...o }), H = (type, d, s, e, n, o = {}) => ({ leaveType: type, fromDate: D(d), toDate: D(d), unit: 'HOUR', startTime: s, endTime: e, hours: n * 8, daysCount: n, ...o });

test('Giờ công khối văn phòng trừ đúng giờ nghỉ trưa; về trước giờ nghỉ thì không trừ; ngày không có ca giữ nguyên', () => {
  const x = run(HO, [rec(1, '07:55', '17:04'), rec(2, '07:58', '11:00'), rec(3, '13:00', '17:00'), rec(4, '12:30', '17:00'), rec(6, '08:00', '17:00'), rec(5, '08:00', null)]);
  assert.deepStrictEqual([1, 2, 3, 4, 6, 5].map(d => x.on(d).hours), [8.15, 3.03, 4, 4, 9, null]);
});
test('Giờ công siêu thị: trừ số phút nghỉ khai ở ca; ca gãy không trừ hai lần; ca đêm qua ngày; ca không khai nghỉ giữ nguyên', () => {
  const x = run(ST, [rec(1, '06:00', '14:00'), rec(2, '06:00', '20:00', { hoursWorked: 8 }), rec(3, '22:00', '07:00', {}, 1), rec(4, '14:00', '22:00'), rec(5, '06:00', '14:00'), rec(8, '06:00', '20:00'), rec(9, '06:00', '18:00')], { roster: [[1, 1], [2, 2], [3, 3], [4, 4], [8, 2], [9, 5]] });
  assert.deepStrictEqual([1, 2, 3, 4, 5, 8, 9].map(d => x.on(d).hours), [7.5, 8, 8.5, 8, 8, 8, 11], 'ngày 5 chưa xếp ca nên không biết giờ nghỉ; ngày 8 ca gãy Nhân Sự nhập tay giờ thô; ngày 9 ca 12 giờ chỉ trừ đúng 1 giờ đã khai');
  assert.deepStrictEqual([run(HO, [rec(1, '08:00', '17:30')], { cfg: { endTime: '17:30' } }).on(1).hours, run(HO, [rec(1, '08:00', '17:30')], { cfg: { endTime: '17:30', breakMinutes: 90 } }).on(1).hours], [8.5, 8], 'văn phòng trừ đúng số phút nghỉ trưa đã khai');
});
test('Nghỉ có lương tính công, không lương và BHXH không tính, kể cả nghỉ một phần ngày', () => {
  const x = run(HO, [rec(1, '08:00', '17:00'), rec(2, '10:00', '17:00'), rec(3, '10:00', '17:00'), rec(10, '08:20', '17:00'), rec(11, '08:00', null)], { leaves: [H('COMP', 2, '08:00', '10:00', 0.25), H('UNPAID', 3, '08:00', '10:00', 0.25, { pay: 'NONE' }), L('ANNUAL', 4), L('COMP', 5), L('UNPAID', 8, 8, { pay: 'NONE' }), L('SICK', 9, 9, { pay: 'BHXH' }), L('PERSONAL', 12, 12, { pay: 'COMPANY' }), L('ANNUAL', 15, 15, { status: 'PENDING' })] });
  assert.deepStrictEqual([1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 15, 16].map(d => x.on(d).credit), [1, 1, 0.75, 1, 1, 0, 0, 1, 1, 1, 0, 0]); assert.strictEqual(x.total, 7.75);
});
test('Ngày lễ: văn phòng ngày thường 1 công, trùng cuối tuần 0; đi làm ngày lễ không thành 2 công; lễ giữa đợt nghỉ không lương không tính; chưa tới thì chưa tính', () => {
  const x = run(HO, [rec(2, '08:00', '17:00')], { holidays: [2, 3, 7, 17, 24], leaves: [L('UNPAID', 15, 19, { pay: 'NONE' }), L('ANNUAL', 23, 25, { daysCount: 2 })] });
  assert.deepStrictEqual([2, 3, 7, 17, 24].map(d => x.on(d).credit), [1, 1, 0, 0, 1]);
  const y = run(HO, [], { holidays: [3, 24], today: D(10) }); assert.deepStrictEqual([y.on(3).credit, y.on(24).credit, y.total], [1, undefined, 1]);
  assert.deepStrictEqual([run({ ...HO, startDate: D(10) }, [], { holidays: [3, 24] }).total, run({ ...HO, active: false, onLeave: {} }, [], { holidays: [3] }).total, run({ ...HO, active: false, spans: [['2020-01-01', D(10)]] }, [], { holidays: [3, 24] }).total], [1, 0, 1], 'trước ngày vào, đang nghỉ dài ngày, sau ngày nghỉ việc');
});
test('Siêu thị: lễ không có ca 1 công, đi làm ngày lễ 1 công, bỏ ca ngày lễ 0; có chấm mà chưa xếp ca vẫn 1 công', () => {
  const x = run(ST, [rec(3, '06:00', '14:00'), rec(8, '06:00', '14:00'), rec(7, '06:00', '14:00')], { holidays: [2, 3, 4], roster: [[3, 1], [4, 1], [7, 1]] });
  assert.deepStrictEqual([2, 3, 4, 7, 8, 9].map(d => x.on(d).credit), [1, 1, 0, 1, 1, 0]);
});
test('Thứ 7 nửa công; văn phòng đi làm ngày nghỉ không tính; công tác 1 công; tăng ca 0; vắng mà Nhân Sự không trừ thì có công', () => {
  const g = { saturdayGroups: [{ id: 1, name: 'T7', depts: ['Kế Toán'], startTime: '08:00', endTime: '12:00', credit: 0.5, from: '2027-03-10' }] };
  const x = run(HO, [rec(6, '08:00', '17:00'), rec(8, null, null, { recordType: 'BUSINESS_TRIP' }), rec(14, '08:00', '12:00', { recordType: 'OVERTIME' }), rec(9, null, null, { recordType: 'ABSENT', absence: { action: 'KEEP' } }), rec(10, null, null, { recordType: 'LEAVE_UNPAID', absence: { action: 'DEDUCT' } }), rec(13, '08:00', '12:00'), rec(20, '08:00', '12:00', { dayCredit: 0.5 })], { cfg: g, holidays: [27], leaves: [L('ANNUAL', 11), L('PERSONAL', 12, 12, { pay: 'NONE' })] });
  assert.deepStrictEqual([6, 8, 14, 9, 10, 13, 20, 27, 11, 12].map(d => x.on(d).credit), [0, 1, 0, 1, 0, 0.5, 0.5, 0.5, 1, 0]); assert.strictEqual(x.on(13).hours, 4, 'sáng thứ 7 không có giờ nghỉ trưa');
  assert.strictEqual(run(HO, [rec(20, '08:00', '12:00', { dayCredit: 0.5 })]).on(20).credit, 0.5, 'đã ghi số công thì giữ, dù nhóm làm thứ 7 đã bỏ');
});
test('Các trường hợp rà soát: đang nghỉ dài ngày vẫn giữ công lễ tháng cũ; chuyển khối; nửa ngày phép nửa ngày vắng; công tác kèm nghỉ không lương; lễ sau ca đêm; nghỉ việc chưa rõ ngày', () => {
  const late = { ...HO, active: false, onLeave: {} }; assert.strictEqual(run(late, [rec(1, '08:00', '17:00'), rec(3, '08:00', '17:00')], { holidays: [2, 24] }).total, 3, 'lễ ngày 2 giữa hai ngày làm có công, lễ ngày 24 khi đã nghỉ thì không');
  const from = { ...HO, active: false, onLeave: { from: D(2), to: D(20) } }; assert.deepStrictEqual([1, 5, 24].map(d => run(from, [], { holidays: [1, 5, 24] }).on(d).credit), [1, 0, 1], 'hồ sơ có ghi ngày nghỉ thì theo đúng ngày: lễ trước và sau đợt nghỉ có công');
  const back = run(ST, [1, 2, 3, 4, 5, 6].map(d => rec(d, '08:00', '17:00', { workModel: 'OFFICE_HOURS' }))); assert.deepStrictEqual([back.total, back.on(1).hours, back.on(6).credit], [5, 8, 0], 'văn phòng chuyển sang siêu thị: ngày cũ giữ nguyên công và giờ');
  assert.strictEqual(run(ST, [rec(6, '08:00', '12:00', { workModel: 'OFFICE_HOURS', dayCredit: 0.5 })], { holidays: [6] }).on(6).credit, 0.5, 'thứ 7 trùng lễ đã ghi nửa công');
  const { toEmployee } = require('../routes/attendanceBoard'), span = (from, to) => toEmployee({ employeeCode: 'A', status: 'ON_LEAVE', currentWorkStatusFrom: from, currentWorkStatusTo: to }, { processById: new Map(), userByName: new Map() }).onLeave;
  assert.deepStrictEqual([span('2027-03-02', null), span('2020-06-01', '2020-08-31'), span('02/03/2027', ''), span('2027-3-2', ''), span('2027-03-02T00:00:00.000Z', '2999-01-01'), span(null, null)], [{ from: '2027-03-02', to: '' }, {}, {}, {}, { from: '2027-03-02', to: '2999-01-01' }, {}], 'ngày cũ hoặc sai dạng thì bỏ qua');
  assert.strictEqual(run(HO, [rec(1, '06:00', '14:00', { workModel: 'SHIFT_BASED' })], { roster: [[1, 1]] }).on(1).hours, 7.5);
  assert.strictEqual(run({ ...HO, active: false }, [], { leaves: [H('ANNUAL', 3, '08:00', '12:00', 0.5, { unit: 'HALF', half: 'AM' })] }).on(3).credit, 0.5, 'chưa có dữ liệu chấm công, nửa ngày phép vẫn có công');
  const moved = run(HO, [rec(6, '06:00', '14:00', { workModel: 'SHIFT_BASED' }), rec(7, '06:00', '14:00', { workModel: 'SHIFT_BASED' })]); assert.strictEqual(moved.total, 2, 'cuối tuần làm ở siêu thị trước khi chuyển về văn phòng');
  const half = run(HO, [rec(4, null, null, { recordType: 'ABSENT' }), rec(5, null, null, { recordType: 'BUSINESS_TRIP' })], { leaves: [H('ANNUAL', 3, '08:00', '12:00', 0.5, { unit: 'HALF', half: 'AM' }), H('UNPAID', 4, '08:00', '10:00', 0.25, { pay: 'NONE' }), H('UNPAID', 5, '08:00', '10:00', 0.25, { pay: 'NONE' })] });
  assert.deepStrictEqual([3, 4, 5].map(d => half.on(d).credit), [0.5, 0, 0.75]); assert(half.on(3).flags.includes('ABSENT'));
  assert.strictEqual(run(ST, [rec(2, null, null, { recordType: 'ABSENT', emptied: true })], { holidays: [2] }).on(2).credit, 1);
  assert.strictEqual(run({ ...HO, active: false, gone: true }, [rec(1, '08:00', '17:00')], { holidays: [30] }).total, 1);
});
console.log(`==== ${passed} passed, ${failed} FAILED ====`.replace(', 0 FAILED', '')); process.exit(failed ? 1 : 0);
