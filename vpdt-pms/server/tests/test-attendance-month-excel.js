// tests/test-attendance-month-excel.js — v33.94: Báo Cáo > Công Trong Tháng > Excel Chi Tiết Từng Ngày. Route THẬT, CSDL giả. Đồng hồ: 10:00 thứ Sáu 25/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), ExcelJS = require('exceljs'), RealDate = Date, clock = new RealDate(2026, 11, 25, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
const A = 'Siêu thị Mẫu 1', u = (username, name, dept, posType, perms = {}) => ({ username, name, dept, posType, perms, active: true });
const HR = u('hr', 'Nhân Sự Mẫu', 'Nhân Sự', 'HO', { hrAttendanceManage: true }), TP = u('tp', 'Trưởng Phòng', 'Kế Toán', 'HO', { hrAttendanceReport: true }), NV = u('nv', '=Văn Phòng', 'Kế Toán', 'HO');
const users = [NV, u('st', 'Bán Hàng', A, 'STORE'), TP, HR], D = (d) => `2026-12-${String(d).padStart(2, '0')}`, iso = (d, t) => t && new RealDate(`${D(d)}T${t}:00`).toISOString();
const rec = (id, code, d, a, z, o = {}) => ({ id, employeeCode: code, workDate: D(d), workModel: code === 'BL2' ? 'SHIFT_BASED' : 'OFFICE_HOURS', recordType: 'WORK', checkInTime: iso(d, a), checkOutTime: iso(d, z), hoursWorked: 8, ...o });
const lv = (id, code, a, z, o = {}) => ({ id, employeeCode: code, leaveType: 'ANNUAL', typeId: 'ANNUAL', typeLabel: 'Phép năm', pay: 'COMPANY', unit: 'DAY', fromDate: D(a), toDate: D(z), daysCount: z - a + 1, status: 'APPROVED', reason: 'về quê', approval: { step1: true, step2: true, passed: [], log: [{ step: 1, by: 'tp', name: 'Trưởng Phòng' }, { by: 'hr', name: 'Nhân Sự Mẫu' }] }, ...o });
const w = require('./_attendanceBoardWorld')({
  appData: { users, stores: [A], attendanceHoConfig: { startTime: '08:00', endTime: '17:00', lateGraceMinutes: 5, standardHoursPerDay: 8 }, publicHolidays: [{ date: '2025-12-24', name: 'Lễ mẫu', yearly: true }], formTemplates: {}, shiftTemplates: [{ id: 1, shiftCode: 'S', shiftName: 'Ca sáng', startTime: '06:00', endTime: '14:00' }],
    attendanceSyncState: { dataDays: Array.from({ length: 24 }, (_, i) => D(i + 1)) }, employeeProfiles: users.map((x, i) => ({ employeeCode: `BL${i + 1}`, username: x.username, status: 'ACTIVE', fullName: x.name })) },
  collections: { hrProcesses: [], laborContracts: [], leaveBalances: [], shiftRoster: [{ id: 1, employeeCode: 'BL2', workDate: D(1), shiftTemplateId: 1, status: 'SCHEDULED' }],
    leaveRequests: [lv(1, 'BL1', 8, 9), lv(2, 'BL1', 10, 10, { leaveType: 'COMP', typeId: 'COMP', typeLabel: 'Nghỉ bù', unit: 'HOUR', startTime: '08:00', endTime: '10:00', hours: 2, compHours: 2, daysCount: 0.25, source: 'EXPLAIN', reason: 'đưa con đi khám' }), lv(3, 'BL1', 14, 14, { leaveType: 'SICK', typeId: 'SICK', typeLabel: 'Con ốm', pay: 'BHXH', reason: 'bệnh riêng', approval: { log: [{ by: 'hr', name: 'Nhân Sự Mẫu' }] } }), lv(4, 'BL1', 15, 15, { status: 'PENDING', approval: { step1: true, step2: true, passed: [] } }), lv(5, 'BL1', 16, 16, { status: 'REJECTED' }), lv(6, 'BL1', 11, 12, { daysCount: 1 })],
    attendanceRecords: [rec(1, 'BL1', 1, '07:55', '17:02'), rec(2, 'BL1', 2, '08:25', '17:02', { explain: { type: 'LATE', reason: '=tắc đường', status: 'APPROVED', flags: ['LATE'], decidedByName: 'Trưởng Phòng' } }), rec(3, 'BL1', 3, '08:20', '16:00'), rec(4, 'BL1', 4, '08:00', null), rec(5, 'BL1', 10, '10:00', '17:01', { hoursWorked: 6 }), rec(6, 'BL2', 1, '05:55', '14:01'), rec(7, 'BL1', 7, '07:58', '17:05')] }
});
require('./_overtimeStoreStub')([{ id: 1, employeeCode: 'BL1', workDate: D(1), status: 'SETTLED', settlement: 'PAY', result: { hours: 2.5 } }, { id: 2, employeeCode: 'BL1', workDate: D(2), status: 'PENDING', result: { hours: 9 } }]);
const logs = []; require('../lib/systemLogStore').insertSystemLog = async (x) => { logs.push(x); };
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.stack.split('\n').slice(0, 14).join('\n')}`); } };
(async () => {
  const express = require('express'), app = express(); app.use('/api/annual-leave', require('../routes/annualLeave')); const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const raw = async (user, q) => { w.user = user; return fetch(`http://127.0.0.1:${server.address().port}/api/annual-leave/attendance?${new URLSearchParams({ month: '2026-12', ...q })}`); };
  const book = async (user, q = {}) => { const r = await raw(user, { format: 'xlsx', detail: 1, ...q }); assert.strictEqual(r.status, 200, r.status === 200 ? '' : await r.clone().text()); const wb = new ExcelJS.Workbook(), buf = Buffer.from(await r.arrayBuffer()); if (process.env.OUT && !Object.keys(q).length && user === HR) require('fs').writeFileSync(process.env.OUT, buf); await wb.xlsx.load(buf); return { name: r.headers.get('content-disposition'), a: wb.getWorksheet('Bảng Công Tháng'), b: wb.getWorksheet('Chi Tiết Từng Ngày') }; };
  const line = (s, code, from) => { for (let i = from; i <= s.rowCount; i++) if (s.getRow(i).getCell(1).value === code) return s.getRow(i); return null; };
  const HEAD = (s) => s.getRow(4).values.slice(1), day = (s, code, d) => { const h = HEAD(s); for (let i = 5; i <= s.rowCount; i++) { const r = s.getRow(i), at = r.getCell(4).value; if (r.getCell(1).value === code && at instanceof RealDate && at.toISOString().slice(0, 10) === D(d)) return Object.fromEntries(h.map((k, j) => [k, r.getCell(j + 1).value ?? ''])); } return null; };

  await test('Trang 1: mỗi người một dòng, đủ 31 ngày theo ký hiệu; số cộng cuối dòng khớp màn Công Trong Tháng', async () => {
    const x = await book(HR), r = line(x.a, 'BL1', 6), codes = Array.from({ length: 31 }, (_, i) => r.getCell(4 + i).value || ''); assert(x.name.includes('BangCongChiTiet_2026-12.xlsx'));
    assert.strictEqual(codes.join(' '), ['X', 'M', 'M/S', 'T', '-', '-', 'X', 'P', 'P', 'X+B', 'P', '-', '-', 'Ô', 'V', 'V', 'V', 'V', '-', '-', 'V', 'V', 'V', 'L', '?', '', '', '', '', '', ''].join(' '));
    const d = await (await raw(HR, {})).json(), s = d.rows.find(y => y.code === 'BL1'), h = x.a.getRow(4).values.slice(35), tot = Object.fromEntries(h.map((k, i) => [k, r.getCell(35 + i).value]));
    assert.deepStrictEqual([tot['Ngày Đi Làm'], tot['Giờ Công'], tot['Đi Muộn (lần)'], tot['Về Sớm (lần)'], tot['Thiếu Giờ Chấm'], tot['Vắng Chưa Có Đơn'], tot['Phép Năm (ngày)'], tot['Ốm, Chế Độ (ngày)'], tot['Giờ Làm Thêm']], [s.worked, s.hours, s.late, s.early, s.missing, s.absent, s.annual, s.sick, s.overtime]); assert.deepStrictEqual([tot['Phép Năm (ngày)'], tot['Nghỉ Bù (giờ)'], tot['Giờ Làm Thêm']], [3, 2, 2.5]);
    const tone = (d) => r.getCell(3 + d).fill?.fgColor?.argb; assert.deepStrictEqual([tone(2) === tone(8), tone(3) === tone(15), tone(16) === tone(17), new Set([2, 3, 16, 5, 1].map(tone)).size], [true, true, true, 5], 'xanh: xong hoặc có nghỉ; vàng: còn vướng, chờ duyệt; đỏ: vắng');
    assert.strictEqual(x.a.getRow(5).getCell(4).value, 'T3', '01/12/2026 là thứ 3');
  });
  await test('Trang 2: đủ mọi ngày của mọi người; ngày nghỉ, giải trình, chờ duyệt, bị từ chối đều ghi đúng', async () => {
    const { b } = await book(HR); assert.strictEqual(b.rowCount, 4 + 4 * 31); const v = (d, ...k) => { const r = day(b, 'BL1', d); return k.map(x => r[x]); };
    assert.deepStrictEqual(v(1, 'Thứ', 'Ca Làm', 'Giờ Đến', 'Giờ Về', 'Tình Trạng', 'Giờ Làm Thêm', 'Trạng Thái Duyệt'), ['T3', 'Hành chính 08:00 – 17:00', '07:55', '17:02', 'Đủ công', 2.5, '']);
    assert.deepStrictEqual(v(2, 'Đi Muộn (phút)', 'Lý Do', 'Giải Thích Chi Tiết', 'Nguồn', 'Trạng Thái Duyệt', 'Người Duyệt', 'Giờ Làm Thêm'), [25, 'Xin đi muộn', "'=tắc đường", 'Giải trình công', 'Đã duyệt', 'Trưởng Phòng', '']);
    assert.deepStrictEqual(v(3, 'Đi Muộn (phút)', 'Về Sớm (phút)', 'Trạng Thái Duyệt'), [20, 60, 'Cần giải trình']);
    assert.deepStrictEqual(v(8, 'Tình Trạng', 'Lý Do', 'Nghỉ Từ', 'Nghỉ Đến', 'Số Giờ Nghỉ', 'Tính Ra Ngày', 'Giải Thích Chi Tiết', 'Nguồn', 'Người Duyệt'), ['Nghỉ phép năm', 'Phép năm', '08/12', '09/12', 8, 1, 'về quê', 'Đơn đăng ký', 'Trưởng Phòng, Nhân Sự Mẫu']);
    assert.deepStrictEqual(v(10, 'Nghỉ Từ', 'Nghỉ Đến', 'Số Giờ Nghỉ', 'Tính Ra Ngày', 'Nguồn'), ['08:00', '10:00', 2, 0.25, 'Giải trình công']);
    assert.deepStrictEqual(v(15, 'Lý Do', 'Số Giờ Nghỉ', 'Trạng Thái Duyệt'), ['Phép năm', '', 'Chờ duyệt'], 'đơn chờ duyệt chưa tính giờ nghỉ'); assert.deepStrictEqual(v(16, 'Lý Do', 'Trạng Thái Duyệt'), ['', 'Cần giải trình'], 'đơn bị từ chối không hiện');
    assert.deepStrictEqual([v(12, 'Tình Trạng', 'Lý Do', 'Số Giờ Nghỉ'), v(24, 'Tình Trạng'), v(31, 'Tình Trạng')], [['Ngày nghỉ', '', ''], ['Nghỉ lễ'], ['Chưa tới']]); assert.strictEqual(day(b, 'BL2', 1)['Ca Làm'], 'Ca sáng 06:00 – 14:00'); assert.strictEqual(day(b, 'BL1', 1)['Họ Tên'], "'=Văn Phòng", 'không để ô thành công thức');
  });
  await test('Quyền: người xem báo cáo của phòng chỉ có phòng mình, đơn ốm không lộ loại và lý do; người không quyền bị chặn; ghi nhật ký xuất file', async () => {
    const { a, b } = await book(TP, { dept: A }); assert.strictEqual(line(a, 'BL2', 6), null); assert.strictEqual(line(a, 'BL1', 6), null); const own = await book(TP), r = day(own.b, 'BL1', 14); assert.strictEqual(line(own.a, 'BL2', 6), null); assert.deepStrictEqual([r['Lý Do'], r['Giải Thích Chi Tiết'], r['Tình Trạng']], ['Nghỉ theo chế độ', '', 'Nghỉ ốm, chế độ']);
    const full = day((await book(HR)).b, 'BL1', 14); assert.deepStrictEqual([full['Lý Do'], full['Giải Thích Chi Tiết']], ['Con ốm', 'bệnh riêng']); assert.strictEqual((await raw(NV, { format: 'xlsx', detail: 1 })).status, 403); assert.strictEqual((await raw(HR, { month: '2026-13', format: 'xlsx', detail: 1 })).status, 400); assert(logs.some(l => l.actionType === 'ATTENDANCE_MONTH_EXPORT' && /tháng 12\/2026: \d+ nhân viên/.test(l.description))); assert(b);
  });
  await test('Lọc theo đơn vị, nhân viên; Excel Tổng Hợp cũ giữ nguyên', async () => {
    const x = await book(HR, { q: 'ban hang' }); assert.strictEqual(x.b.rowCount, 4 + 31); assert(line(x.a, 'BL2', 6)); const r = await raw(HR, { format: 'xlsx' }), wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); assert.deepStrictEqual([wb.worksheets.length, wb.worksheets[0].name, wb.worksheets[0].rowCount], [1, 'CongThang', 5]);
  });
  await test('Người nghỉ việc giữa tháng: có trong file, sau ngày làm cuối ghi Đã nghỉ việc; 600 người xuất trong vài giây', async () => {
    const m = require('../lib/attendanceMonthExcel'), gone = m.dayView({ employeeCode: 'X', workDate: D(20), blank: true, flags: [], off: {}, status: 'NONE', statusText: 'Chưa có dữ liệu chấm công' }, { left: D(15) }); assert.deepStrictEqual([gone.code, gone.statusText], ['', 'Đã nghỉ việc']);
    const keep = [w.appData.users, w.appData.employeeProfiles], more = Array.from({ length: 600 }, (_, i) => u(`m${i}`, `Người ${i}`, 'Kho', 'HO')); w.appData.users = [...users, ...more]; w.appData.employeeProfiles = [...keep[1], ...more.map((x, i) => ({ employeeCode: `KH${i}`, username: x.username, status: 'ACTIVE', fullName: x.name }))];
    try { const t = process.hrtime.bigint(), r = await raw(HR, { format: 'xlsx', detail: 1 }), size = (await r.arrayBuffer()).byteLength, ms = Number(process.hrtime.bigint() - t) / 1e6; console.log(`   ${Math.round(ms)} ms, ${Math.round(size / 1024)} KB`); assert.strictEqual(r.status, 200); assert(ms < 25000, `${ms} ms`); } finally { [w.appData.users, w.appData.employeeProfiles] = keep; }
  });
  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed ====`); server.close(); process.exit(failed ? 1 : 0);
})();
