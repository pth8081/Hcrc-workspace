// tests/test-annual-leave.js — v33.00: phép năm cộng dần theo tháng, phép năm trước có hạn, up phép bằng Excel, báo cáo, tự chuyển sang năm. Logic và route THẬT, CSDL giả.
// Đồng hồ: 10:00 thứ Hai 15/03/2027.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), ExcelJS = require('exceljs');
const RealDate = Date; let NOW = new RealDate(2027, 2, 15, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const A = 'Siêu thị Sài Đồng', B = 'Siêu thị Hải Dương', MK = 'Marketing';
const U = (username, name, dept, posType, perms = {}) => ({ username, name, dept, posType, perms, active: true });
const NV = U('nv', 'Nguyễn Văn An', MK, 'HO'), NV2 = U('nv2', 'Trần Thị Bình', MK, 'HO'), ST = U('st', 'Lê Thị Dung', A, 'STORE'), GD = U('gd', 'Giám Đốc A', A, 'STORE', { hrAttendanceReport: true }), SB = U('sb', 'Hoàng Em', B, 'STORE'), HR = U('hr', 'Nhân Sự', 'Nhân Sự', 'HO', { hrAttendanceManage: true }), OFF = U('off', 'Đã Nghỉ', A, 'STORE');
const users = [NV, NV2, ST, GD, SB, HR, OFF], CODE = Object.fromEntries(users.map((u, i) => [u.username, `BL${i + 1}`]));
const w = require('./_attendanceBoardWorld')({ appData: { users, stores: [A, B], employeeProfiles: users.map(u => ({ employeeCode: CODE[u.username], username: u.username, status: u === OFF ? 'INACTIVE' : 'ACTIVE', fullName: u.name })), publicHolidays: [{ date: '2027-04-30' }], attendanceHoConfig: { startTime: '08:00', endTime: '17:30', standardHoursPerDay: 8 }, shiftTemplates: [], formTemplates: {} },
  collections: { hrProcesses: [], leaveRequests: [], leaveBalances: [], laborContracts: [], attendanceRecords: [], shiftRoster: [] } });
const table = require('./_overtimeStoreStub')([]), col = w.collections, al = require('../lib/annualLeave'), imp = require('../lib/annualLeaveImport'), express = require('express');
const app = express(); app.use(express.json()); app.use('/api/annual-leave', require('../routes/annualLeave'));
let port; const api = async (user, method, url, body) => { w.user = user; const form = body instanceof FormData; const r = await fetch(`http://127.0.0.1:${port}/api/annual-leave${url}`, { method, headers: form ? {} : { 'Content-Type': 'application/json' }, body: form ? body : body ? JSON.stringify(body) : undefined }); const j = (r.headers.get('content-type') || '').includes('json'); return { status: r.status, body: j ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
const P = al.DEFAULT_POLICY, ctx = (o = {}) => ({ policy: { ...P, ...o }, publicHolidays: w.appData.publicHolidays, day: '2027-03-15' });
const bal = (o = {}) => ({ id: 1, employeeCode: 'BL1', year: 2027, totalDays: 12, usedDays: 0, ...o });
const lv = (from, to, n, status = 'APPROVED', o = {}) => ({ id: Math.random(), employeeCode: 'BL1', leaveType: 'ANNUAL', fromDate: from, toDate: to, daysCount: n, status, ...o });
const xlsx = async (rows, year = 2027) => { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('x'); ws.addRow(['Mã NV', 'Họ Tên', 'Đơn Vị', `Phép Cả Năm ${year}`, `Cộng Thêm ${year}`, `Năm Trước Chuyển ${year}`, 'Lý Do']); rows.forEach(r => ws.addRow(r)); const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'phep.xlsx'); return f; };
const reset = () => { col.leaveRequests = []; col.leaveBalances = []; col.laborContracts = []; col.attendanceRecords = []; table.rows = []; w.logs.length = 0; delete w.appData.leavePolicy; };
let ok = 0, bad = 0;
const test = async (n, fn) => { reset(); try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 9).join('\n')}`); } };
const avail = (b, l, day, o) => al.summarize(b, l, { ...ctx(o), day }).available, ask = (b, l, r, o) => { try { return al.assertCanRequest(b, l, r, ctx(o)); } catch (e) { return e.message; } };
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Cộng dần từng tháng; thâm niên và cộng thêm dùng ngay từ đầu năm; vào giữa năm bắt đầu từ tháng vào làm', () => {
    assert.deepStrictEqual([1, 3, 6, 12].map(m => avail(bal(), [], `2027-${String(m).padStart(2, '0')}-10`)), [1, 3, 6, 12]);
    assert.strictEqual(avail(bal({ totalDays: 14, extraDays: 1 }), [], '2027-01-05'), 4); assert.strictEqual(al.summarize(bal({ totalDays: 14, extraDays: 1 }), [], ctx()).total, 15);
    assert.deepStrictEqual([6, 7, 9, 12].map(m => avail(bal({ totalDays: 6 }), [], `2027-${String(m).padStart(2, '0')}-10`)), [0, 1, 3, 6]);
    assert.strictEqual(avail(bal(), [], '2027-01-05', { accrual: 'YEARLY' }), 12); assert.strictEqual(avail(bal({ totalDays: 14, baseDays: 14 }), [], '2027-06-05'), 7);
  });
  await test('Trừ đã duyệt và chờ duyệt; đơn huỷ, từ chối, loại nghỉ khác, người khác, năm khác không trừ', () => {
    const s = al.summarize(bal({ usedDays: 1, carryDays: 2 }), [lv('2027-02-01', '2027-02-01', 1), lv('2027-03-19', '2027-03-19', 1, 'PENDING'), lv('2027-03-10', '2027-03-10', 1, 'CANCELLED'), lv('2027-03-10', '2027-03-10', 1, 'REJECTED'), lv('2027-03-11', '2027-03-11', 1, 'APPROVED', { leaveType: 'SICK' }), lv('2027-03-12', '2027-03-12', 1, 'APPROVED', { employeeCode: 'BL2' }), lv('2026-03-12', '2026-03-12', 1)], ctx());
    assert.deepStrictEqual([s.available, s.yearLeft, s.used, s.pending, s.carryLeft], [3, 12, 1, 1, 0]); assert.strictEqual(avail(bal({ usedDays: 2 }), [], '2027-03-10'), 1, 'đã trừ mà không còn đơn');
  });
  await test('Phép năm trước: dùng trước, hết tháng 3 thì mất phần chưa dùng, đổi tháng được, tắt được', () => {
    const b = bal({ carryDays: 3 }), used = [lv('2027-02-01', '2027-02-02', 2)]; assert.strictEqual(avail(b, [], '2027-03-31'), 6); assert.strictEqual(avail(b, [], '2027-04-01'), 4);
    assert.strictEqual(avail(b, used, '2027-04-01'), 4, 'hai ngày tháng 2 trừ vào phép năm trước'); const s = al.summarize(b, used, { ...ctx(), day: '2027-04-01' }); assert.deepStrictEqual([s.carryLeft, s.carryExpired, s.yearLeft], [0, 1, 12]);
    assert.strictEqual(avail(b, [], '2027-04-01', { carryUntilMonth: 6 }), 7); assert.strictEqual(avail(b, [], '2027-03-01', { carryOver: false }), 3);
  });
  await test('Nộp đơn: chặn vượt phép; đặt trước tính đến tháng nghỉ; không lấn phép của đơn đã nộp cho tháng sau', () => {
    assert.match(ask(bal(), [], lv('2027-03-22', '2027-03-25', 4)), /cần 4 ngày.*tháng 3\/2027 chỉ còn 3 ngày/); assert.strictEqual(ask(bal(), [], lv('2027-06-07', '2027-06-14', 6)), 6);
    const june = [lv('2027-06-07', '2027-06-14', 6, 'PENDING')]; assert.match(ask(bal(), june, lv('2027-03-22', '2027-03-22', 1)), /chỉ còn 0 ngày\. Bạn đang có đơn chờ duyệt giữ 6 ngày/); assert.strictEqual(ask(bal({ carryDays: 2 }), june, lv('2027-03-22', '2027-03-23', 2)), 2, 'phép năm trước vẫn dùng được');
    assert.match(ask(bal({ carryDays: 5 }), [], lv('2027-03-31', '2027-04-07', 6)), /chỉ dùng cho ngày nghỉ đến hết 31\/03\/2027/); assert.strictEqual(ask(bal(), [], lv('2027-04-29', '2027-05-03', 2)), 4, 'ngày lễ không tính');
  });
  await test('Đăng ký gối một tháng: tháng 3 dùng được phép đến hết tháng 4, chưa dùng được phép tháng 5; tháng 12 dùng trước phép tháng 1', () => {
    const used3 = [lv('2027-03-01', '2027-03-03', 3)], one = (d) => lv(d, d, 1, 'PENDING'), at = (today, l, r, b = bal(), o = {}) => { try { return al.assertCanRequest(b, l, r, { ...ctx(o), today }); } catch (e) { return e.message; } };
    assert.match(at('2027-03-30', used3, one('2027-03-31')), /còn 0 ngày/); assert.strictEqual(at('2027-03-30', used3, one('2027-04-05')), 1, 'gối sang tháng 4'); assert.match(at('2027-03-30', [...used3, one('2027-04-05')], one('2027-05-05')), /còn 0 ngày.*Đang là tháng 3 nên chỉ dùng được phép đến hết tháng 4\/2027/);
    assert.strictEqual(at('2027-04-01', [...used3, one('2027-04-05')], one('2027-05-05')), 1, 'sang tháng 4 thì được'); assert.strictEqual(at('2027-03-30', used3, one('2027-05-05')), 1, 'phép tháng 4 chưa dùng vẫn xin được cho tháng 5'); assert.match(at('2027-03-30', used3, lv('2027-05-05', '2027-05-06', 2)), /cần 2 ngày nhưng chỉ còn 1 ngày/);
    assert.strictEqual(at('2026-12-26', [], one('2027-01-04')), 1); assert.match(at('2026-12-26', [], lv('2027-01-04', '2027-01-05', 2)), /còn 1 ngày/); assert.match(at('2026-11-20', [], one('2027-01-04')), /chưa dùng được phép của năm 2027/); assert.strictEqual(at('2026-12-26', [], lv('2027-01-04', '2027-01-06', 3), bal({ carryDays: 2 })), 3);
    assert.strictEqual(at('2027-03-30', [], lv('2027-06-07', '2027-06-14', 6), bal(), { accrual: 'YEARLY' }), 12); assert.strictEqual(at('2028-01-05', [], lv('2027-12-01', '2027-12-08', 6)), 12, 'nộp bù cho năm trước');
    const far = [lv('2027-06-07', '2027-06-09', 3)], b5 = bal({ carryDays: 5 }), sum = (b, l, d) => al.summarize(b, l, { ...ctx(), day: d, today: d }); assert.strictEqual(at('2027-01-10', far, one('2027-01-20'), b5), sum(b5, far, '2027-01-10').available, 'đơn xa có từ trước không chặn phép năm trước'); assert.strictEqual(sum(b5, far, '2027-01-10').available, 5);
    assert.match(at('2027-03-10', [lv('2027-09-06', '2027-09-10', 5)], one('2027-03-22')), /đơn nghỉ của tháng sau đang giữ 5 ngày/); assert.deepStrictEqual(sum(bal(), used3, '2027-03-30').next, { month: 4, available: 1 }); assert.strictEqual(sum(bal(), [], '2027-12-10').next, null);
    // Số hiện ra luôn khớp với lúc nộp: xin đúng số đó thì được, thêm một ngày thì không.
    let seed = 7; const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n, dd = (m, n) => `2027-${String(m).padStart(2, '0')}-${String(n).padStart(2, '0')}`, req = (m, n) => ({ ...lv(dd(m, 6), dd(m, 6), n, 'PENDING') }); const hol = w.appData.publicHolidays; w.appData.publicHolidays = [];
    for (let i = 0; i < 4000; i++) { const m = 1 + rnd(12), old = Array.from({ length: rnd(4) }, () => req(1 + rnd(12), 1 + rnd(4))), b = bal({ carryDays: rnd(5), extraDays: rnd(2), totalDays: 6 + rnd(9) }), t = dd(1 + rnd(12), 10), n = al.summarize(b, old, { ...ctx(), day: dd(m, 1), today: t }).available; if (n > 0) assert.strictEqual(typeof at(t, old, req(m, n), b), 'number', JSON.stringify([t, m, n, b, old])); assert.strictEqual(typeof at(t, old, req(m, n + 1), b), 'string', JSON.stringify([t, m, n + 1, b, old])); }
    w.appData.publicHolidays = hol;
    const s = al.summarize(bal(), used3, { ...ctx(), day: '2027-06-01', today: '2027-03-30' }); assert.deepStrictEqual([s.available, s.openMonth], [1, 4]); assert.strictEqual(al.summarize(bal(), [], { ...ctx(), today: '2027-03-15' }).openMonth, null);
  });
  await test('Đơn nghỉ thật qua máy chủ: dùng quy định đã lưu, ghi lại số được đăng ký, không nhận số từ trình duyệt; duyệt được phép cộng thêm', () => {
    const cfg = require('../lib/createValidation').CREATE_MODULE_CONFIGS.leaveRequests, at = require('../lib/attendance'), go = (b, o = {}) => { const p = { leaveType: 'ANNUAL', fromDate: '2027-03-22', toDate: '2027-03-25', reason: 'x', availableAtSubmit: 99 }; cfg.extraValidate(p, [], NV, { ...w.appData, hrProcesses: [], leaveBalances: b, ...o }); return p; };
    assert.throws(() => go([bal()]), /chỉ còn 3 ngày/); assert.throws(() => go([]), /chưa có quỹ phép năm 2027/); assert.strictEqual(go([bal({ extraDays: 1 })]).availableAtSubmit, 4); assert.strictEqual(go([bal()], { leavePolicy: { accrual: 'YEARLY' } }).availableAtSubmit, 12);
    assert.strictEqual(at.deductLeaveBalance(bal({ extraDays: 1, carryDays: 2, usedDays: 12 }), 3).usedDays, 15); assert.throws(() => at.deductLeaveBalance(bal({ usedDays: 12 }), 1), /vượt quá quỹ phép/);
    const c = require('../lib/createValidation').CREATE_MODULE_CONFIGS.leaveBalances, raw = { employeeCode: 'BL1', year: 2027, totalDays: 12, extraDays: 50, carryDays: 50 }; c.extraValidate(raw, [], HR); assert.deepStrictEqual([raw.extraDays, raw.carryDays], [undefined, undefined]);
  });
  await test('Đổi phép cơ bản: quỹ sửa bằng file hoặc tạo tay cộng dần đúng theo quy định mới, không thành thâm niên', async () => {
    const c = require('../lib/createValidation').CREATE_MODULE_CONFIGS.leaveBalances; for (const base of [14, 10]) {
      w.appData.leavePolicy = { baseDays: base }; col.leaveBalances = [bal({ baseDays: 12 })]; const r = (await api(HR, 'POST', '/import', { year: 2027, items: [{ employeeCode: 'BL1', before: { totalDays: 12 }, after: { totalDays: base } }] })).body; assert.strictEqual(r.changed, 1); const hand = { employeeCode: 'BL2', year: 2027, totalDays: base }; c.extraValidate(hand, [], HR, w.appData);
      for (const b of [col.leaveBalances[0], hand]) { assert.strictEqual(avail(b, [], '2027-06-10'), base / 2, `${base}`); assert.strictEqual(al.summarize(b, [], ctx()).senior, 0); }
    }
  });
  await test('Phép năm trước đã chuyển thì không nộp lùi được; còn đơn chờ duyệt thì chưa chuyển; phép còn lại lúc nghỉ việc', () => {
    const cfg = require('../lib/createValidation').CREATE_MODULE_CONFIGS.leaveRequests, go = (carryDays) => cfg.extraValidate({ leaveType: 'ANNUAL', fromDate: '2026-12-21', toDate: '2026-12-22', reason: 'x' }, [], NV, { ...w.appData, hrProcesses: [], leaveBalances: [bal({ year: 2026 }), bal({ id: 2, carryDays })] }); assert.throws(() => go(5), /đã chuyển sang năm 2027/); go(undefined); go(0);
    assert.strictEqual(al.carryFrom(bal(), [lv('2027-12-01', '2027-12-03', 3, 'PENDING')], ctx()), null); assert.strictEqual(al.carryFrom(bal({ usedDays: 3 }), [lv('2027-12-01', '2027-12-03', 3)], ctx()), 9);
    const end = { ...ctx(), day: '2027-06-30' }; assert.strictEqual(al.leftAtLeaving(bal({ usedDays: 6 }), [lv('2027-03-01', '2027-03-01', 1), lv('2027-08-02', '2027-08-06', 5), lv('2027-06-10', '2027-06-11', 2, 'PENDING')], end), 5);
  });
  await test('Phép của tôi: chỉ thấy số của mình, xem được theo ngày nghỉ', async () => {
    col.leaveBalances = [bal({ carryDays: 1 }), bal({ id: 2, employeeCode: 'BL2', totalDays: 20 })]; assert.strictEqual((await api(NV, 'GET', '/mine')).body.leave.available, 4); assert.strictEqual((await api(NV, 'GET', '/mine?day=2027-05-02')).body.leave.available, 4, 'đang tháng 3: phép đến hết tháng 4'); assert.strictEqual((await api(NV, 'GET', '/mine?day=2028-01-02')).body.leave, null); assert.strictEqual((await api(NV, 'GET', '/mine?day=x')).status, 400);
  });
  await test('Quyền: nhân viên không xem báo cáo; giám đốc chỉ thấy siêu thị mình dù sửa đường dẫn; chỉ Nhân Sự sửa quy định và up file', async () => {
    col.leaveBalances = [bal({ employeeCode: 'BL3' }), bal({ id: 2, employeeCode: 'BL5' })]; col.leaveRequests = [lv('2027-03-10', '2027-03-10', 1, 'PENDING', { employeeCode: 'BL3' }), lv('2027-03-10', '2027-03-10', 1, 'PENDING', { employeeCode: 'BL5' })];
    for (const u of ['/report', '/requests?from=2027-03-01&to=2027-03-31', '/attendance?month=2027-03']) { assert.strictEqual((await api(NV, 'GET', u)).status, 403, u); const r = (await api(GD, 'GET', `${u}${u.includes('?') ? '&' : '?'}dept=${encodeURIComponent(B)}`)).body; assert.strictEqual(r.rows.length, 0, 'không xem được siêu thị khác'); const own = (await api(GD, 'GET', u)).body.rows; assert(own.length > 0 && own.every(x => x.dept === A), u); }
    assert.deepStrictEqual((await api(GD, 'GET', '/report')).body.depts, [A]); for (const [m, u] of [['GET', '/policy'], ['PUT', '/policy'], ['GET', '/template?year=2027'], ['POST', '/import'], ['POST', '/parse?year=2027']]) for (const who of [NV, GD]) assert.strictEqual((await api(who, m, u, m === 'GET' ? undefined : {})).status, 403, `${m} ${u}`);
  });
  await test('Báo cáo v33.22: tách đã nghỉ và đã duyệt chưa tới ngày; bảng công tháng có người nghỉ việc trong tháng, không báo vắng sau ngày nghỉ', async () => {
    col.leaveBalances = [bal({ usedDays: 3 })]; col.leaveRequests = [lv('2027-02-01', '2027-02-01', 1), lv('2027-03-25', '2027-03-26', 2)];
    const d = (await api(HR, 'GET', '/report')).body, r = d.rows.find(x => x.code === 'BL1').leave; assert.deepStrictEqual([r.used, r.taken, r.upcoming], [3, 1, 2]); assert.deepStrictEqual([d.summary.taken, d.summary.upcoming], [1, 2]);
    const get = async (month, u = HR) => (await api(u, 'GET', `/attendance?month=${month}`)).body.rows.find(x => x.code === 'BL7');
    assert.strictEqual(await get('2027-02'), undefined, 'không có ngày nghỉ, không có công: không hiện');
    col.laborContracts = [{ id: 1, employeeCode: 'BL7', status: 'TERMINATED', startDate: '2026-01-01', terminationDate: '2027-02-10' }];
    assert.strictEqual((await get('2027-02')).left, '2027-02-10'); assert.strictEqual((await get('2027-01')).left, '2027-02-10'); assert.strictEqual(await get('2025-12'), undefined, 'chưa vào làm'); assert.strictEqual(await get('2027-03'), undefined); assert.strictEqual((await get('2027-02', GD)).code, 'BL7', 'giám đốc cùng siêu thị');
    const board = require('../lib/attendanceBoard'), base = { records: [], leaves: [], shiftRoster: [], shiftTemplates: [], hoConfig: w.appData.attendanceHoConfig, publicHolidays: [], from: '2027-02-08', to: '2027-02-12', today: '2027-03-15', nowMinutes: 600, dataDays: { '2027-02-08': 1 } };
    const days = Array.from({ length: 5 }, (_, i) => `2027-02-${String(8 + i).padStart(2, '0')}`), run = (o) => { for (const dataDays of [days, Object.fromEntries(days.map(x => [x, true]))]) { try { return board.buildBoard({ ...base, dataDays, employees: [{ code: 'X', name: 'X', dept: MK, workModel: 'OFFICE_HOURS', active: true, startDate: '', ...o }] }).filter(x => x.flags.includes('ABSENT')).map(x => x.workDate); } catch (e) { if (dataDays !== days) throw e; } } };
    assert.deepStrictEqual(run({}), days); assert.deepStrictEqual(run({ spans: [['2027-02-09', '2027-02-10'], ['2027-02-12', '2027-02-20']] }), [days[1], days[2], days[4]]);
  });
  await test('Báo cáo: từng người, theo đơn vị, tổng khớp nhau, nghỉ bù, lọc tình trạng; người đã nghỉ việc không hiện; xuất Excel', async () => {
    col.leaveBalances = [bal({ usedDays: 1, carryDays: 2 }), bal({ id: 2, employeeCode: 'BL2', totalDays: 13 }), bal({ id: 3, employeeCode: 'BL3', usedDays: 3 }), bal({ id: 4, employeeCode: 'BL7' })];
    col.leaveRequests = [lv('2027-02-01', '2027-02-01', 1), lv('2027-03-19', '2027-03-19', 1, 'PENDING'), lv('2027-03-01', '2027-03-03', 3, 'APPROVED', { employeeCode: 'BL3' }), { id: 9, employeeCode: 'BL1', leaveType: 'COMP_HOURLY', status: 'APPROVED', fromDate: '2027-03-05', toDate: '2027-03-05', startTime: '08:00', endTime: '12:00', compHours: 4 }];
    table.rows.push({ id: 1, employeeCode: 'BL1', workDate: '2027-02-20', status: 'SETTLED', settlement: 'COMP', compHours: 12, settledDay: '2027-02-22', compExpiresOn: '2027-05-20', startTime: '08:00', endTime: '14:00', result: { hours: 6 } });
    const d = (await api(HR, 'GET', '/report')).body, a = d.rows.find(r => r.code === 'BL1'); assert.deepStrictEqual([a.leave.available, a.leave.yearLeft, a.comp.credited, a.comp.used, a.comp.left], [3, 12, 12, 4, 8]); assert(!d.rows.some(r => r.code === 'BL7')); assert.strictEqual(d.rows.find(r => r.code === 'BL4').leave, null);
    for (const k of ['people', 'entitled', 'used', 'pending', 'available', 'yearLeft', 'compLeft']) assert.strictEqual(al.round1(d.units.reduce((s, u) => s + u[k], 0)), d.summary[k], k); assert.deepStrictEqual([d.summary.available, d.summary.used, d.summary.pending], [7, 4, 1]);
    const codes = async (q) => (await api(HR, 'GET', `/report?${q}`)).body.rows.map(r => r.code).join(); assert.strictEqual(await codes('status=OUT'), 'BL3'); assert.strictEqual(await codes('status=PENDING'), 'BL1'); assert.strictEqual(await codes('q=tran+thi'), 'BL2'); assert.strictEqual(await codes('status=COMP'), 'BL1');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await api(HR, 'GET', '/report?format=xlsx')).body); assert.deepStrictEqual(wb.worksheets.map(s => s.name), ['TongHop', 'TheoDonVi']); assert.strictEqual(wb.worksheets[0].actualRowCount, 7);
    const q = (await api(HR, 'GET', '/requests?from=2027-03-01&to=2027-03-31')).body; assert.strictEqual(q.total, 3); assert.strictEqual(q.rows.find(r => r.type === 'Nghỉ bù theo giờ').amount, '4 giờ'); assert.strictEqual((await api(HR, 'GET', '/requests?from=2027-03-31&to=2027-03-01')).status, 400);
    { // Đơn Nghỉ để lưu hồ sơ: thêm đơn của người đã nghỉ việc khi Nhân Sự xin, giám đốc siêu thị thì không; phiếu in chỉ Nhân Sự lấy được
      col.leaveRequests.push(lv('2027-03-08', '2027-03-08', 1, 'APPROVED', { id: 77, employeeCode: 'BL7', approverName: 'X', decidedAt: '10:00:00 05/03/2027', approval: { step1: true, step2: true, passed: [], log: [{ step: 1, by: 'gd', name: 'Giám Đốc A', at: '10:00', hash: 'ab'.repeat(32) }] } }));
      const u = '/requests?from=2027-03-01&to=2027-03-31', find = async (who, q) => (await api(who, 'GET', u + q)).body.rows.find(r => r.id === 77); assert(!(await find(HR, ''))); assert.strictEqual((await find(HR, '&left=1&status=APPROVED')).decidedAt, '10:00:00 05/03/2027'); assert(!(await find(GD, '&left=1')), 'quyền xem báo cáo đơn vị không mở được hồ sơ đã nghỉ việc');
      const s = await api(HR, 'GET', '/slips?ids=77,9'); assert.deepStrictEqual(s.body.items.map(x => x.id), [77, 9], 'giữ thứ tự đã chọn'); assert.deepStrictEqual([s.body.items[0].employeeName, s.body.items[0].employeeDept, s.body.items[0].approval.log[0].hash.length], ['Đã Nghỉ', A, 64]);
      for (const who of [GD, NV]) assert.strictEqual((await api(who, 'GET', '/slips?ids=77')).status, 403); for (const q of ['', '0', 'a', '1.5', Array.from({ length: 101 }, (_, i) => i + 1).join()]) assert.strictEqual((await api(HR, 'GET', `/slips?ids=${q}`)).status, 400, q.slice(0, 9)); assert.strictEqual((await api(HR, 'GET', '/slips?ids=77,123456')).status, 404); col.leaveRequests.pop();
    }
  });
  await test('Công trong tháng: đi làm, muộn, nghỉ phép, làm thêm đã chốt', async () => {
    const iso = (d, t) => new RealDate(`${d}T${t}:00`).toISOString(), rec = (d, a, b) => ({ id: Math.random(), employeeCode: 'BL1', workDate: d, recordType: 'WORK', checkInTime: iso(d, a), checkOutTime: iso(d, b), hoursWorked: 9 });
    col.attendanceRecords = [rec('2027-03-01', '07:55', '17:35'), rec('2027-03-02', '08:30', '17:35'), { id: 7, employeeCode: 'BL1', workDate: '2027-03-03', recordType: 'LEAVE_PAID' }, { id: 8, employeeCode: 'BL1', workDate: '2027-03-04', recordType: 'LEAVE_PAID', compLeave: true }]; table.rows.push({ id: 1, employeeCode: 'BL1', workDate: '2027-03-02', status: 'SETTLED', settlement: 'PAY', startTime: '18:00', endTime: '20:00', result: { hours: 2 } });
    const r = (await api(HR, 'GET', '/attendance?month=2027-03&q=BL1')).body.rows[0]; assert.deepStrictEqual([r.worked, r.hours, r.late, r.annual, r.comp, r.overtime], [2, 18, 1, 1, 1, 2]); assert.strictEqual((await api(HR, 'GET', '/attendance?month=2027-13')).status, 400); assert(Buffer.isBuffer((await api(HR, 'GET', '/attendance?month=2027-03&format=xlsx')).body));
  });
  await test('Up file: mẫu tải về up lại không đổi gì; xem trước không ghi; ghi đúng, có lịch sử; up lại không cộng hai lần; tạo quỹ cho người chưa có', async () => {
    col.leaveBalances = [bal(), bal({ id: 2, employeeCode: 'BL2', extraDays: 1, carryDays: 2 })]; col.laborContracts = [{ employeeCode: 'BL3', startDate: '2016-05-01' }];
    const f = new FormData(); f.append('file', new Blob([(await api(HR, 'GET', '/template?year=2027')).body]), 'mau.xlsx'); const same = (await api(HR, 'POST', '/parse?year=2027', f)).body; assert.deepStrictEqual([same.errors, same.changes.map(c => c.employeeCode)], [[], ['BL3']], 'chỉ người chưa có quỹ');
    const file = async () => (await api(HR, 'POST', '/parse?year=2027', await xlsx([['bl1', '', '', '', '1,5', '', 'Thâm niên 12 năm'], ['BL2', '', '', '', '', 0], ['BL3', '', '', '', 2], ['BL4', '', '', '', 1], ['BL9999', '', '', 12], ['BL5', '', '', 'abc'], ['BL1', '', '', 9], ['BL6', '', '', 12, '', '']]))).body;
    const d = await file(); assert.strictEqual(col.leaveBalances.length, 2, 'chưa ghi'); assert.deepStrictEqual(d.changes.map(c => [c.employeeCode, c.after]), [['BL1', { extraDays: 1.5 }], ['BL2', { carryDays: 0 }], ['BL3', { totalDays: 14, extraDays: 2 }]]);
    assert.deepStrictEqual(d.errors.map(e => e.row), [5, 6, 7, 8, 9]); assert.match(d.errors[4].message, /không được tự sửa phép/); assert.deepStrictEqual((await api(HR, 'POST', '/import', { year: 2027, items: [{ employeeCode: 'BL6', after: { totalDays: 20 } }] })).body.skipped.map(x => x.employeeCode), ['BL6'], 'gọi thẳng cũng bị chặn'); assert.strictEqual(col.leaveBalances.length, 2); assert.match(d.errors[0].message, /Chưa có quỹ phép/); assert.match(d.errors[3].message, /trùng với dòng 2/);
    const r = (await api(HR, 'POST', '/import', { year: 2027, items: d.changes })).body; assert.deepStrictEqual([r.changed, r.skipped], [3, []]); const of = (c) => col.leaveBalances.find(b => b.employeeCode === c); assert.deepStrictEqual([of('BL1').extraDays, of('BL1').changes[0].note, of('BL2').carryDays, of('BL3').totalDays, of('BL3').extraDays], [1.5, 'Thâm niên 12 năm', 0, 14, 2]); assert(w.logs.some(l => l.actionType === 'LEAVE_IMPORT' && l.description.includes('BL1')));
    const again = await file(); assert.deepStrictEqual([again.changes.length, again.same], [0, 3]); const late = (await api(HR, 'POST', '/import', { year: 2027, items: d.changes })).body; assert.strictEqual(late.changed, 0); assert.strictEqual(of('BL1').extraDays, 1.5, 'gửi lại lượt cũ không ghi đè');
  });
  await test('Up file: sai năm, sai mẫu, số âm, dữ liệu tự soạn đều bị chặn', async () => {
    const parse = async (f) => (await api(HR, 'POST', '/parse?year=2027', f)); assert.match((await parse(await xlsx([['BL1', '', '', 12]], 2026))).body.error, /phép năm 2026, bạn đang chọn năm 2027/); assert.match((await parse(await xlsx([['BL1', '', '', -1]]))).body.errors[0].message, /không hợp lệ/);
    for (const items of [[], [{ employeeCode: 'BL7', after: { totalDays: 1 } }], [{ employeeCode: 'BL1', after: { totalDays: 99 } }], [{ employeeCode: 'BL1', after: { totalDays: '5' } }], [{ employeeCode: 'BL1', after: { usedDays: 0 } }], [{ employeeCode: 'BL1', after: { totalDays: 1 } }, { employeeCode: 'BL1', after: { totalDays: 2 } }]]) assert.strictEqual((await api(HR, 'POST', '/import', { year: 2027, items })).status, 400, JSON.stringify(items)); assert.strictEqual(col.leaveBalances.length, 0);
  });
  await test('Quy định phép: kiểm dữ liệu, lưu, có nhật ký, áp dụng ngay', async () => {
    const p = (await api(HR, 'GET', '/policy')).body.policy; assert.deepStrictEqual(p, P); const put = (o) => api(HR, 'PUT', '/policy', { ...p, ...o }); for (const o of [{ baseDays: 0 }, { accrual: 'x' }, { carryUntilMonth: 13 }, { carryUntilMonth: 2.5 }, { seniorityYears: '' }, { carryMax: -1 }]) assert.strictEqual((await put(o)).status, 400, JSON.stringify(o));
    assert.strictEqual((await put({ carryUntilMonth: '5', carryOver: 'true', carryMax: '' })).status, 200); assert.strictEqual(w.appData.leavePolicy.carryUntilMonth, 5); assert(w.logs.some(l => l.actionType === 'LEAVE_POLICY')); col.leaveBalances = [bal({ carryDays: 2 })]; assert.strictEqual((await api(NV, 'GET', '/mine?day=2027-05-10')).body.leave.available, 6);
  });
  await test('Tự tạo quỹ và chuyển phép: 2026 không tự chuyển; 2028 chuyển một lần, không đè số Nhân Sự đã up; tháng 12 tạo sẵn năm sau', async () => {
    const job = require('../jobs/leaveBalanceYearRollover').ensureLeaveBalancesForCurrentYear, real = NOW, of = (c, y) => col.leaveBalances.find(b => b.employeeCode === c && b.year === y); w.appData.leavePolicy = { baseDays: 14 }; col.employeeProfiles = w.appData.employeeProfiles; col.laborContracts = [{ employeeCode: 'BL1', startDate: '2020-01-01' }, { employeeCode: 'BL2', startDate: '2020-01-01' }];
    try {
      col.leaveBalances = [bal({ year: 2026, id: 5 })]; await job(); assert.deepStrictEqual([of('BL1', 2027).totalDays, of('BL1', 2027).baseDays, of('BL1', 2027).carryDays], [15, 14, undefined]); assert.strictEqual(of('BL1', 2028), undefined);
      NOW = new RealDate(2027, 11, 20).getTime(); await job(); assert.strictEqual(of('BL1', 2028).carryDays, undefined, 'chưa sang năm thì chưa chuyển'); of('BL2', 2028).carryDays = 0; col.leaveRequests = [lv('2027-05-04', '2027-05-07', 4)]; of('BL1', 2027).usedDays = 4;
      NOW = new RealDate(2028, 0, 2).getTime(); await job(); assert.strictEqual(of('BL1', 2028).carryDays, 11); assert.strictEqual(of('BL2', 2028).carryDays, 0); of('BL1', 2028).carryDays = 3; await job(); assert.strictEqual(of('BL1', 2028).carryDays, 3); assert.strictEqual(al.carryFrom(bal(), [], ctx({ carryMax: 5 })), 5); assert.strictEqual(al.carryFrom(bal(), [], ctx({ carryOver: false })), null);
    } finally { NOW = real; }
  });
  // v33.47: công ty dùng phần mềm giữa năm, khai phép đã nghỉ và giờ nghỉ bù còn tồn bằng file.
  const x47 = async (rows, year = 2027) => { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('x'); ws.addRow(['Mã NV', 'Họ Tên', 'Đơn Vị', `Phép Cả Năm ${year}`, `Cộng Thêm ${year}`, `Năm Trước Chuyển ${year}`, `Đã Nghỉ Trước Phần Mềm ${year}`, 'Giờ Nghỉ Bù Còn Tồn', 'Lý Do']); rows.forEach(r => ws.addRow(r)); const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'phep.xlsx'); return f; };
  const up = async (rows, year = 2027) => { const d = (await api(HR, 'POST', `/parse?year=${year}`, await x47(rows, year))).body, r = d.changes?.length ? (await api(HR, 'POST', '/import', { year, items: d.changes })).body : null; return { d, r }; };
  const watchLocks = (onKey) => { const lock = []; w.locks = { push: (...k) => { lock.push(...k); k.forEach(onKey); } }; return { lock, restore: () => { delete w.locks; } }; };
  const quota = (c, y = 2027) => col.leaveBalances.find(b => b.employeeCode === c && b.year === y);
  await test('v33.47: đã nghỉ trước phần mềm trừ vào phép còn, dùng phép năm trước trước, chặn duyệt vượt quỹ', () => {
    const att = require('../lib/attendance'), s = al.summarize(bal({ priorUsed: 2 }), [], ctx()); assert.deepStrictEqual([s.used, s.prior, s.available, s.yearLeft], [2, 2, 1, 10]);
    const c = al.summarize(bal({ priorUsed: 2, carryDays: 3 }), [], { ...ctx(), day: '2027-04-10' }); assert.deepStrictEqual([c.available, c.carryExpired, c.yearLeft], [4, 1, 12]);
    const m = al.summarize(bal({ priorUsed: 2, usedDays: 1 }), [lv('2027-03-01', '2027-03-01', 1)], ctx()); assert.deepStrictEqual([m.used, m.available, m.yearLeft], [3, 0, 9], 'đơn trên phần mềm cộng riêng');
    assert.match(ask(bal({ priorUsed: 2 }), [], lv('2027-03-22', '2027-03-23', 2)), /chỉ còn 1 ngày/); assert.strictEqual(ask(bal({ priorUsed: 2 }), [], lv('2027-03-22', '2027-03-22', 1)), 1);
    const b = bal({ priorUsed: 11 }); assert.strictEqual(att.deductLeaveBalance(b, 1, 12).usedDays, 1); assert.throws(() => att.deductLeaveBalance(b, 2, 12), /đã dùng 11\/12 ngày/); assert.strictEqual(att.deductLeaveBalance(b, 1, 12).priorUsed, 11);
    assert.strictEqual(al.carryFrom(bal({ priorUsed: 2 }), [], { policy: P, publicHolidays: [] }) ?? 'năm đầu chưa tự chuyển', 10);
  });
  await test('v33.47: up hai cột mới, ghi lịch sử, up lại không cộng dồn, ô trống giữ nguyên, ghi 0 thì xoá', async () => {
    col.leaveBalances = [bal({ usedDays: 1 }), bal({ id: 2, employeeCode: 'BL2' })]; const { d, r } = await up([['BL1', '', '', '', '', '', 2, 16, 'Trước phần mềm'], ['BL2', '', '', '', '', '', '0,5', '7,5']]);
    assert.deepStrictEqual([d.errors, r.changed, r.skipped], [[], 2, []]); const q = quota('BL1'); assert.deepStrictEqual([q.totalDays, q.usedDays, q.priorUsed, q.compOpening], [12, 1, 2, { hours: 16, day: '2027-03-15', expiresOn: '2027-06-15' }]); assert.deepStrictEqual([quota('BL2').priorUsed, quota('BL2').compOpening.hours], [0.5, 7.5]); assert.strictEqual(q.changes.length, 1);
    const same = await up([['BL1', '', '', '', '', '', 2, 16]]); assert.deepStrictEqual([same.d.changes.length, same.d.same], [0, 1]);
    const real = NOW; try { NOW = new RealDate(2027, 3, 20, 10, 0).getTime(); assert.strictEqual((await up([['BL1', '', '', '', '', '', '', 12]])).r.changed, 1); } finally { NOW = real; } assert.deepStrictEqual([quota('BL1').priorUsed, quota('BL1').compOpening], [2, { hours: 12, day: '2027-03-15', expiresOn: '2027-06-15' }], 'giữ hạn cũ');
    assert.strictEqual((await up([['BL1', '', '', '', '', '', 0, 0]])).r.changed, 1); assert.deepStrictEqual([quota('BL1').priorUsed, 'compOpening' in quota('BL1')], [0, false]);
  });
  await test('v33.47: không hết hạn khi cấu hình 0 tháng; giới hạn từng cột; mẫu cũ vẫn nhận; mẫu tải về up lại được', async () => {
    col.leaveBalances = ['BL1', 'BL2', 'BL3', 'BL4'].map((c, i) => bal({ id: i + 1, employeeCode: c })); w.appData.overtimeConfig = { compMonths: 0 }; try { await up([['BL1', '', '', '', '', '', '', 8]]); assert.strictEqual(quota('BL1').compOpening.expiresOn, null); } finally { delete w.appData.overtimeConfig; }
    const e = (await up([['BL1', '', '', '', '', '', 61], ['BL2', '', '', '', '', '', '', 501], ['BL3', '', '', '', '', '', -1], ['BL4', '', '', '', '', '', '', 200]])).d; assert.deepStrictEqual([e.errors.map(x => x.row), e.changes.map(c => c.employeeCode)], [[2, 3, 4], ['BL4']]);
    const old = (await api(HR, 'POST', '/parse?year=2027', await xlsx([['BL2', '', '', '', 1, '', 'Thâm niên']]))).body; assert.deepStrictEqual([old.errors, old.changes[0].after, old.changes[0].note], [[], { extraDays: 1 }, 'Thâm niên']);
    const f = new FormData(); f.append('file', new Blob([(await api(HR, 'GET', '/template?year=2027')).body]), 'mau.xlsx'); const t = (await api(HR, 'POST', '/parse?year=2027', f)).body; assert.deepStrictEqual([t.errors, t.changes], [[], []]);
  });
  await test('v33.47: giờ còn tồn chỉ khai một năm; không hạ dưới số đã đăng ký nghỉ bù; gọi thẳng cũng bị chặn', async () => {
    col.leaveBalances = [bal(), bal({ id: 2, year: 2028 })]; await up([['BL1', '', '', '', '', '', '', 16]]); const y = (await up([['BL1', '', '', '', '', '', '', 8]], 2028)).d; assert.match(y.errors[0].message, /đã khai ở file phép năm 2027 \(16 giờ\)/);
    const force = (await api(HR, 'POST', '/import', { year: 2028, items: [{ employeeCode: 'BL1', before: { compOpening: 0 }, after: { compOpening: 8 } }] })).body; assert.strictEqual(force.changed, 0); assert.match(JSON.stringify(force.skipped), /năm khác/);
    col.leaveRequests = [lv('2027-03-22', '2027-03-22', 1, 'PENDING', { leaveType: 'COMP', compHours: 8 })]; const low = await up([['BL1', '', '', '', '', '', '', 4]]); assert.strictEqual(low.r.changed, 0); assert.match(JSON.stringify(low.r.skipped), /đã đăng ký nghỉ bù nhiều hơn/); assert.strictEqual(quota('BL1').compOpening.hours, 16);
    assert.strictEqual((await up([['BL1', '', '', '', '', '', '', 8]])).r.changed, 1);
  });
  await test('v33.47: cảnh báo ở bước xem trước; mẫu mới mất tiêu đề thì báo lỗi; mẫu cũ đổi tên cột Lý Do vẫn nhận', async () => {
    col.leaveBalances = [bal({ usedDays: 5 }), bal({ id: 2, employeeCode: 'BL2', carryDays: 5 }), bal({ id: 3, employeeCode: 'BL3', compOpening: { hours: 8, day: '2026-11-01', expiresOn: '2027-02-01' } })];
    const one = async () => (await up([['BL1', '', '', '', '', '', 20], ['BL2', '', '', '', '', '', 4], ['BL3', '', '', '', '', '', '', 24]])).d.changes.map(c => c.warnings.join('|')); const a = await one(); assert.match(a[0], /Tổng đã nghỉ 25 ngày, nhiều hơn phép được có 12 ngày/); assert.strictEqual(a[1], ''); assert.match(a[2], /đã hết hạn ngày 01\/02\/2027/);
    col.leaveBalances = [bal({ id: 2, employeeCode: 'BL2', carryDays: 5 })]; const real = NOW; try { NOW = new RealDate(2027, 9, 5, 10, 0).getTime(); assert.match((await up([['BL2', '', '', '', '', '', 4]])).d.changes[0].warnings[0], /Đã quá hạn phép năm trước \(hết tháng 3\)/); } finally { NOW = real; }
    const raw = async (head, row) => { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('x'); ws.addRow(['Mã NV', 'Họ Tên', 'Đơn Vị', 'Phép Cả Năm 2027', 'Cộng Thêm 2027', 'Năm Trước Chuyển 2027', ...head]); ws.addRow(['BL2', '', '', '', 1, '', ...row]); const f = new FormData(); f.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'x.xlsx'); return (await api(HR, 'POST', '/parse?year=2027', f)).body; };
    assert.match((await raw(['', 'Giờ Nghỉ Bù Còn Tồn', 'Lý Do'], [2, 16])).error, /Cột G phải là/); assert.match((await raw(['Giờ Nghỉ Bù Còn Tồn'], [16])).error, /Cột G phải là/); assert.match((await raw(['Đã Nghỉ Trước Phần Mềm 2027'], [2])).error, /Cột H phải là/);
    assert.deepStrictEqual((await raw(['Ghi chú'], ['Thâm niên'])).changes.map(c => [c.after, c.note]), [[{ extraDays: 1 }, 'Thâm niên']]);
  });
  await test('v33.47: đăng ký nghỉ bù chen vào giữa lượt up thì không hạ số giờ; giữ khoá nộp đơn nghỉ trước khoá quỹ phép', async () => {
    col.leaveBalances = ['BL1', 'BL2'].map((c, i) => bal({ id: i + 1, employeeCode: c, compOpening: { hours: 16, day: '2027-03-01', expiresOn: '2027-06-01' } })); const d = (await api(HR, 'POST', '/parse?year=2027', await x47([['BL2', '', '', '', '', '', '', 0], ['BL1', '', '', '', '', '', '', 0]]))).body; assert.strictEqual(d.changes.length, 2);
    const { lock, restore } = watchLocks((key) => { if (key === 'leave_request:nv') col.leaveRequests = [lv('2027-03-22', '2027-03-22', 1, 'PENDING', { leaveType: 'COMP', compHours: 8 })]; }); let r; try { r = (await api(HR, 'POST', '/import', { year: 2027, items: d.changes })).body; } finally { restore(); }
    assert.deepStrictEqual([r.changed, r.skipped.map(x => x.employeeCode)], [1, ['BL1']]); assert.strictEqual(quota('BL1').compOpening.hours, 16); assert.deepStrictEqual(lock, ['leave_request:nv2', 'leave_balance:BL2:2027', 'leave_request:nv', 'leave_balance:BL1:2027']);
  });
  await test('v33.47: báo cáo và trang của nhân viên cộng cả hai số', async () => {
    col.leaveBalances = [bal()]; await up([['BL1', '', '', '', '', '', 2, 16]]); const me = [(await api(NV, 'GET', '/mine')).body, (await api(NV, 'GET', '/form')).body], row = (await api(HR, 'GET', '/report')).body.rows.find(r => r.employeeCode === 'BL1' || r.code === 'BL1'); assert.match(JSON.stringify(me), /"prior":2/); assert.match(JSON.stringify(me), /"compLeft":16/); assert.match(JSON.stringify(row), /"prior":2/); assert.match(JSON.stringify(row), /"left":16|16/);
  });
  console.log(`==== ${ok}/${ok + bad} scenario(s) passed ====`); server.close(); process.exit(bad ? 1 : 0);
})();
