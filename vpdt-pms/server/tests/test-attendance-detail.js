// tests/test-attendance-detail.js — v33.80: Báo Cáo > Chi Tiết Chấm Công. Job lấy lượt chấm THẬT + route THẬT, CSDL giả. Đồng hồ: 10:00 thứ Sáu 25/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), ExcelJS = require('exceljs'), RealDate = Date;
let clock = new RealDate(2026, 11, 25, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
const A = 'Siêu thị Mẫu 1', B = 'Siêu thị Mẫu 2', u = (username, name, dept, posType, perms = {}) => ({ username, name, dept, posType, perms, active: true });
const HR = u('hr', 'Nhân Sự', 'Nhân Sự', 'HO', { hrAttendanceManage: true }), GD = u('gd', 'Giám Đốc 1', A, 'STORE', { hrAttendanceReport: true }), NV = u('nv', 'Văn Phòng', 'Kế Toán', 'HO');
const users = [NV, u('s1', 'Bán Hàng Sáng', A, 'STORE'), u('s2', 'Bán Hàng Đêm', A, 'STORE'), u('s3', 'Bán Hàng 2', B, 'STORE'), GD, HR];
const shift = (id, code, day, shiftTemplateId) => ({ id, employeeCode: code, workDate: `2026-12-${day}`, shiftTemplateId, status: 'SCHEDULED' });
const w = require('./_attendanceBoardWorld')({
  appData: { users, stores: [A, B], storeExternalCodes: { [A]: '101', [B]: '102' }, hoLocationCodes: { 'Văn phòng HO': 'HO01' }, attendanceHoConfig: { startTime: '08:00', endTime: '17:00', lateGraceMinutes: 5, standardHoursPerDay: 8 }, publicHolidays: [], formTemplates: {},
    shiftTemplates: [{ id: 1, shiftCode: 'S', shiftName: 'Ca sáng', startTime: '06:00', endTime: '14:00' }, { id: 2, shiftCode: 'D', shiftName: 'Ca đêm', startTime: '22:00', endTime: '06:00' }],
    attendanceSource: null, employeeProfiles: users.map((x, i) => ({ employeeCode: `BL${i + 1}`, username: x.username, status: 'ACTIVE', fullName: x.name })) },
  collections: { hrProcesses: [], laborContracts: [], leaveBalances: [], leaveRequests: [], attendanceRecords: [], shiftRoster: [shift(1, 'BL2', 22, 1), shift(2, 'BL2', 23, 1), shift(3, 'BL3', 22, 2), shift(4, 'BL3', 23, 2), shift(5, 'BL4', 23, 1)] }
});
require('./_overtimeStoreStub')([]);
const punch = (code, store, ...ats) => ats.forEach(at => { w.punches.push({ code, store, at }); });
// Bản ghi công như job đồng bộ ghi; lượt chấm gốc nằm ở kho lượt chấm.
const record = (id, code, day, a, z, model, o = {}) => ({ id, employeeCode: code, workDate: `2026-12-${day}`, workModel: model, recordType: 'WORK', checkInTime: a && new RealDate(a.replace(' ', 'T')).toISOString(), checkOutTime: z && new RealDate(z.replace(' ', 'T')).toISOString(), hoursWorked: 8, ...o });
punch('BL1', 'HO01', '2026-12-22 08:12:20', '2026-12-22 12:01:44', '2026-12-22 17:05:31'); punch('BL1', '102', '2026-12-23 07:55:00'); punch('BL1', 'HO01', '2026-12-23 16:30:10');
punch('BL2', '101', '2026-12-22 05:54:00', '2026-12-22 14:03:00'); punch('BL2', '102', '2026-12-23 06:20:00', '2026-12-23 13:40:00');
punch('BL3', '101', '2026-12-22 21:50:00', '2026-12-23 06:05:00', '2026-12-23 21:55:00', '2026-12-24 06:10:00'); punch('BL4', '999', '2026-12-23 05:50:00', '2026-12-23 14:10:00');
w.collections.attendanceRecords.push(record(1, 'BL1', 22, '2026-12-22 08:12:20', '2026-12-22 17:05:31', 'OFFICE_HOURS'), record(2, 'BL1', 23, '2026-12-23 07:55:00', '2026-12-23 16:30:10', 'OFFICE_HOURS'), record(3, 'BL2', 22, '2026-12-22 05:54:00', '2026-12-22 14:03:00', 'SHIFT_BASED'), record(4, 'BL2', 23, '2026-12-23 06:20:00', '2026-12-23 13:40:00', 'SHIFT_BASED'),
  record(5, 'BL3', 22, '2026-12-22 21:50:00', '2026-12-23 06:05:00', 'SHIFT_BASED'), record(6, 'BL3', 23, '2026-12-23 21:55:00', '2026-12-24 06:10:00', 'SHIFT_BASED'), record(7, 'BL4', 23, '2026-12-23 05:50:00', '2026-12-23 14:10:00', 'SHIFT_BASED'), record(8, 'BL1', 21, '2026-12-21 08:00:00', null, 'OFFICE_HOURS', { clockPlace: 'Văn phòng HO' }));
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.stack.split('\n').slice(0, 3).join(' ')}`); } };
(async () => {
  w.punchTable.rows = w.punches.map(p => ({ PunchAt: p.at, EmployeeCode: p.code, StoreCode: p.store, Status: null }));
  const express = require('express'), app = express(); app.use('/api/annual-leave', require('../routes/annualLeave')); const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const get = async (user, q) => { w.user = user; const r = await fetch(`http://127.0.0.1:${server.address().port}/api/annual-leave/attendance-detail?${new URLSearchParams({ from: '2026-12-21', to: '2026-12-25', ...q })}`); return /sheet/.test(r.headers.get('content-type') || '') ? { status: r.status, file: Buffer.from(await r.arrayBuffer()), name: r.headers.get('content-disposition') } : { status: r.status, ...(await r.json()) }; };
  const row = (r, code, day) => r.rows.find(x => x.code === code && x.workDate === `2026-12-${day}`);

  await test('Mỗi dòng có giờ, nơi chấm đến và về, số phút muộn và sớm, ca, khối, đơn vị, mọi lượt chấm trong ngày', async () => {
    const d = await get(HR); assert.strictEqual(d.status, 200, d.error); const a = row(d, 'BL1', 22);
    assert.deepStrictEqual([a.block, a.dept, a.in, a.out, a.inPlace, a.outPlace, a.lateMin, a.earlyMin, a.weekday, a.shift, a.inElse], ['HO', 'Kế Toán', '08:12', '17:05', 'Văn phòng HO', 'Văn phòng HO', 12, 0, 'Thứ 3', 'Hành chính 08:00 – 17:00', false]);
    assert.deepStrictEqual(a.punches.map(p => p.time), ['08:12:20', '12:01:44', '17:05:31']); assert.strictEqual(row(d, 'BL2', 22).statusText, 'Đủ công'); assert.strictEqual(row(d, 'BL2', 23).lateMin, 20); assert.strictEqual(row(d, 'BL2', 23).earlyMin, 20);
    assert.deepStrictEqual(d.depts.find(x => x.name === A), { name: A, block: 'STORE' }); assert(d.rows[0].workDate >= d.rows.at(-1).workDate); assert(d.places.includes('Văn phòng HO'));
  });
  await test('Khác nơi làm việc: nhân viên siêu thị chấm siêu thị khác, HO chấm ở siêu thị; mã điểm chưa khai tên thì hiện mã, không kết luận', async () => {
    const d = await get(HR); assert.deepStrictEqual([row(d, 'BL2', 23).inElse, row(d, 'BL2', 23).outElse, row(d, 'BL2', 22).inElse], [true, true, false]); assert.deepStrictEqual([row(d, 'BL1', 23).inPlace, row(d, 'BL1', 23).inElse, row(d, 'BL1', 23).outElse], [B, true, false]);
    assert.deepStrictEqual([row(d, 'BL4', 23).inPlace, row(d, 'BL4', 23).inElse], ['999', false]); assert.deepStrictEqual((await get(HR, { status: 'elsewhere' })).rows.map(r => `${r.code}|${r.workDate}`).sort(), ['BL1|2026-12-23', 'BL2|2026-12-23']);
  });
  await test('Ca đêm: lượt tan ca sáng hôm sau thuộc ngày bắt đầu ca, không lặp ở ngày sau; đúng cả khi khoảng xem bắt đầu ngay ngày sau', async () => {
    const d = await get(HR), a = row(d, 'BL3', 22), b = row(d, 'BL3', 23); assert.deepStrictEqual(a.punches.map(p => p.time), ['21:50:00', '23/12 06:05:00']); assert.strictEqual(a.outPlace, A); assert.deepStrictEqual(b.punches.map(p => p.time), ['21:55:00', '24/12 06:10:00']);
    assert.deepStrictEqual(row(await get(HR, { from: '2026-12-23' }), 'BL3', 23).punches.map(p => p.time), ['21:55:00', '24/12 06:10:00']);
  });
  await test('Ca 00:00 đến trước nửa đêm: lượt đó thuộc ca hôm sau, xem dừng ở ngày trước cũng không hiện thừa', async () => {
    const L = w.collections, n = [L.shiftRoster.length, L.attendanceRecords.length, w.punchTable.rows.length]; w.appData.shiftTemplates.push({ id: 3, shiftCode: 'K', shiftName: 'Ca khuya', startTime: '00:00', endTime: '08:00' }); L.shiftRoster.push(shift(9, 'BL4', 24, 3)); L.attendanceRecords.push(record(20, 'BL4', 24, '2026-12-23 23:50:00', '2026-12-24 08:05:00', 'SHIFT_BASED')); w.punchTable.rows.push({ PunchAt: '2026-12-23 23:50:00', EmployeeCode: 'BL4', StoreCode: '102' }, { PunchAt: '2026-12-24 08:05:00', EmployeeCode: 'BL4', StoreCode: '102' });
    for (const to of ['2026-12-23', '2026-12-24']) { const d = await get(HR, { to }); assert.deepStrictEqual(row(d, 'BL4', 23).punches.map(p => p.time), ['05:50:00', '14:10:00'], to); assert(d.rows.every(r => r.workDate <= to)); } const x = row(await get(HR), 'BL4', 24); assert.deepStrictEqual([x.inPlace, x.outPlace, x.punches.map(p => p.time).join()], [B, B, '23/12 23:50:00,08:05:00']);
    L.shiftRoster.length = n[0]; L.attendanceRecords.length = n[1]; w.punchTable.rows.length = n[2]; w.appData.shiftTemplates.pop();
  });
  await test('Tham số tình trạng lạ thì bỏ qua, không lỗi máy chủ', async () => { for (const status of ['__proto__', 'constructor', 'x']) { const d = await get(HR, { status }); assert.strictEqual(d.status, 200); assert.strictEqual(d.total, (await get(HR)).total); } });
  await test('Lọc: khối, đơn vị, nhân viên, tình trạng, nơi chấm, ngày; thống kê không đổi theo tình trạng', async () => {
    const all = await get(HR), n = async (q) => (await get(HR, q)).rows; assert((await n({ block: 'HO' })).every(r => r.block === 'HO')); assert((await n({ block: 'STORE' })).every(r => r.block === 'STORE')); assert((await n({ dept: B })).every(r => r.dept === B)); assert((await n({ q: 'bl2' })).every(r => r.code === 'BL2')); assert((await n({ q: 'ban hang dem' })).every(r => r.code === 'BL3'));
    const key = (l) => l.map(r => `${r.code}|${r.workDate.slice(8)}`).sort().join(); assert.strictEqual(key(await n({ status: 'late' })), 'BL1|22,BL2|23'); assert.strictEqual(key(await n({ status: 'early' })), 'BL1|23,BL2|23'); assert.strictEqual(key(await n({ status: 'lateEarly' })), 'BL1|22,BL1|23,BL2|23'); assert.strictEqual(key(await n({ status: 'missing' })), 'BL1|21'); assert.strictEqual(key(await n({ place: B })), 'BL1|23,BL2|23'); assert.strictEqual(key(await n({ from: '2026-12-22', to: '2026-12-22' })), 'BL1|22,BL2|22,BL3|22');
    assert.deepStrictEqual((await get(HR, { status: 'late' })).summary, all.summary); assert.deepStrictEqual([all.summary.late, all.summary.early], [2, 2]);
  });
  await test('Ngày trước khi lưu lượt chấm: chỉ có nơi chấm đến lấy từ bản ghi công, có báo ngày bắt đầu; giờ Nhân Sự sửa tay thì để trống nơi chấm', async () => {
    const d = await get(HR); assert.deepStrictEqual([row(d, 'BL1', 21).inPlace, row(d, 'BL1', 21).outPlace, row(d, 'BL1', 21).punches.length, d.placesFrom], ['Văn phòng HO', '', 0, '2026-12-22']); assert.strictEqual((await get(HR, { from: '2026-12-22' })).placesFrom, null);
    const rec = w.collections.attendanceRecords.find(r => r.id === 1), old = rec.checkInTime; rec.checkInTime = new RealDate('2026-12-22T08:00:00').toISOString(); const e = row(await get(HR), 'BL1', 22); assert.deepStrictEqual([e.in, e.inPlace, e.outPlace, e.punches.length], ['08:00', '', 'Văn phòng HO', 3]); rec.checkInTime = old;
  });
  await test('Quyền: giám đốc siêu thị chỉ thấy siêu thị mình kể cả khi gọi đơn vị khác, không có bộ lọc toàn công ty; người không quyền bị chặn', async () => {
    const d = await get(GD); assert(d.rows.length && d.rows.every(r => r.dept === A)); assert.strictEqual(d.companyWide, false); assert.strictEqual((await get(GD, { dept: B })).rows.length, 0); assert.strictEqual((await get(NV)).status, 403);
    const hr = await get(HR); assert((await get(GD, { cached: hr.cached })).rows.every(r => r.dept === A), 'không dùng lại kết quả của Nhân Sự');
  });
  await test('Khoảng ngày sai, quá 62 ngày bị báo; ngày tương lai không hiện', async () => {
    for (const q of [{ from: 'x' }, { from: '2026-02-30' }, { from: '2026-12-25', to: '2026-12-01' }, { from: '2026-10-01' }]) assert.strictEqual((await get(HR, q)).status, 400, JSON.stringify(q)); assert.strictEqual((await get(HR, { from: '2026-12-27', to: '2026-12-31' })).total, 0); assert((await get(HR, { to: '2026-12-31' })).rows.every(r => r.workDate <= '2026-12-25'));
  });
  await test('Xuất Excel: đúng các dòng đang lọc, đủ cột, số phút là số', async () => {
    const x = await get(HR, { status: 'lateEarly', format: 'xlsx' }); assert.strictEqual(x.status, 200); assert(x.name.includes('ChiTietChamCong_2026-12-21_2026-12-25.xlsx')); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.file); const s = wb.worksheets[0], head = s.getRow(1).values.slice(1), v = (r, h) => s.getRow(r).getCell(head.indexOf(h) + 1).value; assert.strictEqual(s.rowCount, 4);
    const i = [2, 3, 4].find(r => v(r, 'Mã NV') === 'BL2'); assert.deepStrictEqual(['Ngày', 'Khối', 'Phòng Ban / Siêu Thị', 'Địa Điểm Chấm Đến', 'Đi Muộn (phút)', 'Về Sớm (phút)', 'Khác Nơi Làm Việc', 'Số Lượt Chấm'].map(h => v(i, h)), ['23/12/2026', 'Siêu thị', A, B, 20, 20, 'Có', 2]); assert(String(v(i, 'Các Lượt Chấm')).includes('06:20:00 ' + B));
  });
  await test('Lật trang dùng lại kết quả trong 1 phút; bấm Xem thì tính mới', async () => {
    const d = await get(HR); w.collections.attendanceRecords.push(record(99, 'BL6', 22, '2026-12-22 08:00:00', '2026-12-22 17:00:00', 'OFFICE_HOURS')); assert.strictEqual((await get(HR, { cached: d.cached, page: 1 })).total, d.total); assert.strictEqual((await get(HR)).total, d.total + 1);
  });
  await test('Trên 1000 nhân viên: không vượt số tham số, vẫn chỉ lấy lượt của người cần xem', async () => {
    const { listPunches } = require('../lib/attendancePunchStore'), codes = Array.from({ length: 1500 }, (_, i) => `X${i}`).concat('bl2'), l = await listPunches({ from: '2026-12-22', toExclusive: '2026-12-24', employeeCodes: codes }); assert.strictEqual(l.length, 4); assert(l.every(p => p.employeeCode === 'BL2')); assert.deepStrictEqual(await listPunches({ from: '2026-12-22', toExclusive: '2026-12-24', employeeCodes: [] }), []);
  });
  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`); server.close(); process.exit(failed ? 1 : 0);
})();
