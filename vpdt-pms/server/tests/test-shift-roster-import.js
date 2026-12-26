// tests/test-shift-roster-import.js — v32.97: up lịch phân ca bằng Excel. Route + file Excel THẬT, CSDL giả.
// Đồng hồ: 10:00 thứ Bảy 26/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert');
const http = require('http');
const path = require('path');
const RealDate = Date;
const NOW = new RealDate(2026, 11, 26, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const A = 'Siêu thị Sài Đồng', B = 'Siêu thị Minh Khai';
const U = (username, dept, perms = {}, posType = 'STORE') => ({ username, name: username.toUpperCase(), dept, posType, perms, active: true, managerUsername: null });
const GD = U('gda', A, { hrShiftRosterImport: true }), GDB = U('gdb', B, { hrShiftRosterImport: true }), PC = U('phanca', A, { hrShiftRosterManage: true }), NV = U('nv1', A), NV2 = U('nv2', A), NVB = U('nvb', B),
  HR = U('hr', 'Nhân Sự', { hrAttendanceManage: true }, 'HO');
const users = [GD, GDB, PC, NV, NV2, NVB, HR];
const profiles = users.map((u, i) => ({ employeeCode: `BL${i + 1}`, username: u.username, status: 'ACTIVE', fullName: u.name }));
profiles.push({ employeeCode: 'BL99', username: 'nghi', status: 'INACTIVE' }); // đã nghỉ
const w = require('./_attendanceBoardWorld')({ appData: {
  users, stores: [A, B], employeeProfiles: profiles, publicHolidays: [], storeExternalCodes: { [A]: '268' }, hoLocationCodes: {}, attendanceHoConfig: {},
  attendanceSourceConfig: { enabled: true, passwordEnc: 'x', syncFrom: '2026-12-01', view: 'v' },
  shiftTemplates: [{ id: 1, shiftCode: 'S', shiftName: 'Sáng', startTime: '06:30', endTime: '14:00' }, { id: 2, shiftCode: 'C', shiftName: 'Chiều', startTime: '14:00', endTime: '22:00' }, { id: 3, shiftCode: 'Đ', shiftName: 'Đêm', startTime: '22:00', endTime: '06:00' }, { id: 4, shiftCode: 'CU', shiftName: 'Cũ', startTime: '08:00', endTime: '12:00', isActive: false }]
}, collections: { hrProcesses: [], leaveRequests: [], payrollPeriods: [], shiftSwapRequests: [], shiftRoster: [], attendanceRecords: [] } });
const uploadLimiter = require.resolve(path.join(__dirname, '../lib/uploadRateLimiter'));
require.cache[uploadLimiter] = { id: uploadLimiter, filename: uploadLimiter, loaded: true, exports: (q, r, n) => n(), children: [], paths: [] };
const ExcelJS = require('exceljs');
const express = require('express');
const col = w.collections;
const roster = (code, day) => col.shiftRoster.find(r => r.employeeCode === code && r.workDate === `2026-12-${day}` && r.status !== 'CANCELLED');
const CODE = Object.fromEntries(users.map((u, i) => [u.username, `BL${i + 1}`]));
let port;
const call = async (user, url, opt = {}) => { w.user = user; const r = await fetch(`http://127.0.0.1:${port}/api/shift-roster${url}`, opt); const type = r.headers.get('content-type') || ''; return { status: r.status, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
const parse = (user, buf, store = '', name = 'lich.xlsx') => { const f = new FormData(); f.append('file', new Blob([buf]), name); return call(user, `/parse?store=${encodeURIComponent(store)}`, { method: 'POST', body: f }); };
const apply = (user, items, store, importId = 'lan-up-0001') => call(user, '/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ store, importId, items }) });
const file = async (header, ...rows) => { const wb = new ExcelJS.Workbook(), s = wb.addWorksheet('x'); s.addRow(['Mã NV', 'Họ Tên', ...header]); rows.forEach(r => s.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); };
const reset = () => { col.shiftRoster = []; col.leaveRequests = []; col.payrollPeriods = []; col.shiftSwapRequests = []; delete w.appData.attendanceSyncState; };
const put = (id, code, day, t, over = {}) => col.shiftRoster.push({ id, employeeCode: code, workDate: `2026-12-${day}`, shiftTemplateId: t, storeCode: A, status: 'SCHEDULED', ...over });
let ok = 0, bad = 0;
const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 6).join('\n')}`); } };
(async () => {
  const app = express(); app.use(express.json()); app.use('/api/shift-roster', require('../routes/shiftRosterImport'));
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Quyền: chỉ người có quyền up file; giám đốc bị ép về đúng siêu thị mình; người phân ca chỉ xem', async () => {
    const q = `from=2026-12-01&to=2026-12-07`;
    assert.strictEqual((await call(NV, `/grid?${q}`)).status, 403); assert.strictEqual((await call(PC, `/grid?${q}`)).status, 200); assert.strictEqual((await call(PC, `/template?${q}`)).status, 403);
    assert.strictEqual((await parse(PC, await file([]))).status, 403); assert.strictEqual((await apply(PC, [{ employeeCode: CODE.nv1, workDate: '2026-12-28', shiftTemplateId: 1 }])).status, 403);
    const g = await call(GD, `/grid?${q}&store=${encodeURIComponent(B)}`); assert.strictEqual(g.body.store, A); assert(!g.body.employees.some(e => e.code === CODE.nvb));
    assert.strictEqual((await apply(GD, [{ employeeCode: CODE.nvb, workDate: '2026-12-28', shiftTemplateId: 1 }], B)).status, 400, 'nhân viên siêu thị khác'); assert.strictEqual(col.shiftRoster.length, 0);
    assert.strictEqual((await call(HR, `/grid?${q}`)).status, 400, 'Nhân Sự phải chọn siêu thị'); assert.strictEqual((await call(HR, `/grid?${q}&store=${encodeURIComponent(B)}`)).body.store, B);
    const tat = { ...GD, perms: { ...GD.perms, moduleAccess: { hrAttendanceRosterTab: false } } }; assert.strictEqual((await call(tat, `/grid?${q}`)).status, 403, 'tắt tab phân ca');
  });
  await test('Tải mẫu 1 tuần, 1 tháng, 3 tháng: có sẵn nhân viên, ô ca để trống; up lại nguyên mẫu thì không đổi gì', async () => {
    reset(); put(1, CODE.nv1, '28', 1); put(2, CODE.nv2, '29', 3);
    for (const [to, n] of [['2027-01-03', 7], ['2027-01-27', 31], ['2027-03-27', 90]]) {
      const t = await call(GD, `/template?from=2026-12-28&to=${to}`); assert.strictEqual(t.status, 200);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(t.body); const s = wb.worksheets[0]; assert.strictEqual(s.actualColumnCount, n + 2);
      const codes = []; s.eachRow((r, i) => { if (i > 1) codes.push(r.getCell(1).value); }); assert.deepStrictEqual(codes.sort(), [CODE.gda, CODE.phanca, CODE.nv1, CODE.nv2].sort());
      assert(wb.getWorksheet('Mã Ca').getColumn(1).values.includes('OFF')); assert(!wb.getWorksheet('Mã Ca').getColumn(1).values.includes('CU'), 'ca ngừng dùng');
      const p = (await parse(GD, t.body)).body; assert.deepStrictEqual([p.changes.length, p.errors.length, p.same, p.days.length], [0, 0, 0, n]); assert.strictEqual(p.keptBlank, 2);
    }
    assert.strictEqual((await call(GD, '/template?from=2026-12-28&to=2026-12-01')).status, 400);
  });
  await test('Xuất file: đúng lịch đang có, up lại không đổi gì; gõ lại ngày đầu thì up được sang tuần khác, y lịch cũ', async () => {
    const q = '/export?from=2026-12-28&to=2027-01-03'; reset(); assert.strictEqual((await call(GD, q)).status, 400, 'chưa có lịch'); assert.strictEqual((await call(PC, q)).status, 403);
    put(1, CODE.nv1, '28', 1); put(2, CODE.nv1, '30', 3); put(3, CODE.nv2, '29', 2); put(4, CODE.nv2, '31', 1, { storeCode: B }); put(5, CODE.nv1, '29', 2, { status: 'CANCELLED' });
    const x = await call(GD, q); assert.strictEqual(x.status, 200); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body); const s = wb.worksheets[0];
    const line = (code) => { let v; s.eachRow(r => { if (r.getCell(1).value === code) v = [3, 4, 5, 6, 7].map(i => r.getCell(i).value); }); return v; };
    assert.strictEqual(s.getRow(1).getCell(3).value.toISOString().slice(0, 10), '2026-12-28');
    assert.deepStrictEqual(line(CODE.nv1), ['S', 'OFF', 'Đ', 'OFF', 'OFF']); assert.deepStrictEqual(line(CODE.nv2), ['OFF', 'C', 'OFF', null, 'OFF'], 'ca ở siêu thị khác để trống'); assert.deepStrictEqual(line(CODE.gda), [null, null, null, null, null], 'chưa có lịch thì để trống');
    const same = (await parse(GD, x.body)).body; assert.deepStrictEqual([same.changes.length, same.skipped.length, same.errors.length], [0, 0, 0]);
    // Như Excel: gõ lại C1, các ô công thức tính lại (kết quả lưu dạng ngày hoặc số).
    for (const asNumber of [false, true]) {
      const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(x.body); const h = wb2.worksheets[0].getRow(1);
      for (let i = 0; i < 7; i++) { const d = new Date(RealDate.UTC(2027, 0, 4 + i)); if (i) assert.strictEqual(h.getCell(3 + i).formula, `$C$1+${i}`); h.getCell(3 + i).value = i ? { formula: `$C$1+${i}`, result: asNumber ? 46391 + i : d } : d; if (asNumber && i) h.getCell(3 + i).numFmt = 'General'; }
      const p = (await parse(GD, Buffer.from(await wb2.xlsx.writeBuffer()))).body; assert.deepStrictEqual(p.errors, []); assert.deepStrictEqual([p.days[0], p.days.at(-1)], ['2027-01-04', '2027-01-10']);
      assert.deepStrictEqual(p.changes.map(c => [c.employeeCode, c.workDate, c.shiftTemplateId]), [[CODE.nv1, '2027-01-04', 1], [CODE.nv1, '2027-01-06', 3], [CODE.nv2, '2027-01-05', 2]]);
    }
    // Xoá cột C: công thức hỏng, phải báo rõ chứ không lặng lẽ bỏ cột.
    const wb3 = new ExcelJS.Workbook(); await wb3.xlsx.load(x.body); wb3.worksheets[0].getRow(1).getCell(4).value = { formula: '#REF!+1', result: { error: '#REF!' } };
    const bad3 = await parse(GD, Buffer.from(await wb3.xlsx.writeBuffer())); assert.strictEqual(bad3.status, 400); assert.match(bad3.body.error, /công thức/);
  });
  await test('Xuất file: ngày nghỉ phép và tuần chưa phân để trống, không thành OFF làm mất ca của kỳ khác', async () => {
    reset(); put(1, CODE.nv1, '28', 1); put(2, CODE.nv1, '29', 1, { status: 'CANCELLED' }); put(3, CODE.nv2, '28', 4); col.leaveRequests = [{ id: 1, employeeCode: CODE.nv1, fromDate: '2026-12-29', toDate: '2026-12-29', status: 'APPROVED', leaveType: 'ANNUAL' }];
    const x = await call(GD, '/export?from=2026-12-28&to=2027-01-10'); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body); const s = wb.worksheets[0];
    const row = (code) => { let v; s.eachRow(r => { if (r.getCell(1).value === code) v = r; }); return v; };
    assert.deepStrictEqual([3, 4, 5, 9, 10, 16].map(i => row(CODE.nv1).getCell(i).value), ['S', null, 'OFF', 'OFF', null, null]); assert.strictEqual(row(CODE.nv1).getCell(4).fill.fgColor.argb, 'FFFED7AA');
    assert.strictEqual(row(CODE.nv2).getCell(3).value, null, 'ca đã ngừng dùng'); const p = (await parse(GD, x.body)).body; assert.deepStrictEqual([p.changes.length, p.errors.length], [0, 0]);
  });
  await test('Khoảng ngày rất dài bị chặn ngay; dòng ngày chưa tính lại và ô ca lỗi công thức đều báo rõ', async () => {
    const t0 = RealDate.now(); for (const r of ['grid', 'template', 'export']) assert.strictEqual((await call(GD, `/${r}?from=2026-12-01&to=9999-12-31`)).status, 400); assert(RealDate.now() - t0 < 1000);
    reset(); const d = (i) => new Date(RealDate.UTC(2026, 11, i));
    const stale = await parse(GD, await file([new Date(RealDate.UTC(2027, 0, 4)), { formula: '$C$1+1', result: d(29) }], [CODE.nv1, '', 'S', 'S'])); assert.strictEqual(stale.status, 400); assert.match(stale.body.error, /F9/);
    const p = (await parse(GD, await file(['28/12/2026', '29/12/2026'], [CODE.nv1, '', { formula: 'NA()', result: { error: '#N/A' } }, 'S']))).body; assert.strictEqual(p.errors.length, 1); assert.strictEqual(p.changes.length, 1);
  });
  await test('Bảng lịch: hiện cả ca của nhân viên mình ở nơi khác, kể cả tên siêu thị không có trong danh mục', async () => {
    reset(); put(1, CODE.nv1, '28', 1, { storeCode: 'Siêu thị gõ sai' }); put(2, CODE.nvb, '28', 1, { storeCode: B });
    const g = (await call(GD, '/grid?from=2026-12-28&to=2026-12-31')).body; assert.deepStrictEqual(g.roster.map(r => [r.employeeCode, r.otherStore]), [[CODE.nv1, 'Siêu thị gõ sai']]);
  });
  await test('Ghi: dòng vừa đổi ngay trước lúc ghi thì bỏ qua; lỗi giữa chừng vẫn đóng yêu cầu đổi ca và hẹn tính lại công', async () => {
    const store = require('../lib/recordStore'), real = store.withLockedRecordForCollection; let hook = null; w.beforeLock = (c, id) => hook?.(c, id);
    reset(); put(1, CODE.nv1, '28', 1); put(2, CODE.nv1, '29', 1); put(3, CODE.nv1, '30', 1);
    hook = (c, id) => { const r = col.shiftRoster.find(x => x.id === id); if (c !== 'shiftRoster') return; if (id === 1) r.status = 'CANCELLED'; if (id === 2) Object.assign(r, { employeeCode: CODE.nv2, status: 'SWAPPED' }); };
    const it = (day, t) => ({ employeeCode: CODE.nv1, workDate: `2026-12-${day}`, shiftTemplateId: t });
    const r = (await apply(GD, [it('28', 2), it('29', null), it('30', 2)])).body; assert.deepStrictEqual([r.changed, r.skipped.length], [1, 2]);
    assert.deepStrictEqual(col.shiftRoster.map(x => [x.status, x.shiftTemplateId]), [['CANCELLED', 1], ['SWAPPED', 1], ['SCHEDULED', 2]]);
    reset(); put(1, CODE.nv1, '10', 1); put(2, CODE.nv1, '11', 1); col.shiftSwapRequests = [{ id: 5, requesterEmployeeCode: CODE.nv1, requesterRosterId: 1, targetEmployeeCode: CODE.nv2, status: 'PENDING' }];
    hook = (c, id) => { if (c === 'shiftRoster' && id === 2) throw new Error('mất kết nối'); };
    assert.strictEqual((await apply(GD, [it('10', 2), it('11', 2)])).status, 500); assert.strictEqual(col.shiftSwapRequests[0].status, 'REJECTED'); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom.from, '2026-12-10');
    hook = null; w.beforeLock = null; assert.strictEqual(store.withLockedRecordForCollection, real);
  });
  await test('Đọc file: ca mới, đổi ca, OFF, ô trống giữ nguyên; tiêu đề ngày dạng chữ; mã ca không phân biệt hoa thường', async () => {
    reset(); put(1, CODE.nv1, '28', 1); put(2, CODE.nv1, '29', 1); put(3, CODE.nv1, '30', 1);
    const buf = await file([new Date(Date.UTC(2026, 11, 28)), '29/12/2026', 'T4 30/12/2026', '2026-12-31'], [CODE.nv1, '', 'c', 'off', null, 'đ'], [CODE.nv2.toLowerCase(), '', 'S', null, 'OFF', null]);
    const p = (await parse(GD, buf)).body; assert.deepStrictEqual(p.errors, []); assert.deepStrictEqual(p.days, ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
    assert.deepStrictEqual(p.changes.map(c => [c.employeeCode, c.workDate.slice(8), c.before, c.shiftTemplateId]), [[CODE.nv1, '28', 1, 2], [CODE.nv1, '29', 1, null], [CODE.nv1, '31', null, 3], [CODE.nv2, '28', null, 1]]);
    assert.strictEqual(p.keptBlank, 1); assert.strictEqual(p.same, 1, 'OFF mà chưa có ca'); assert.strictEqual(col.shiftRoster.length, 3, 'xem trước không ghi');
    const r = await apply(GD, p.changes); assert.deepStrictEqual([r.status, r.body.changed], [200, 4]);
    assert.strictEqual(roster(CODE.nv1, '28').shiftTemplateId, 2); assert(!roster(CODE.nv1, '29')); assert.strictEqual(roster(CODE.nv1, '30').shiftTemplateId, 1); assert.strictEqual(roster(CODE.nv2, '28').storeCode, A); assert.strictEqual(roster(CODE.nv2, '28').createdBy, 'gda');
    const again = await apply(GD, p.changes); assert.deepStrictEqual([again.body.changed, again.body.same], [0, 4], 'bấm lại không ghi trùng'); assert.strictEqual(col.shiftRoster.length, 5);
  });
  await test('File sai: báo đúng dòng, các ô đúng vẫn up được', async () => {
    reset(); const p = (await parse(GD, await file(['28/12/2026', 'Ghi chú', '29/12/2026'], [CODE.nv1, '', 'S', 'abc', 'XX'], ['BL000', '', 'S'], [CODE.nvb, '', 'S'], ['BL99', '', 'S'], [CODE.nv1, '', 'C'], ['', 'Ai đó', 'S'], [CODE.nv2, '', 'CU']))).body;
    assert.deepStrictEqual(p.errors.map(e => e.row), [1, 2, 3, 4, 5, 6, 7, 8]); assert.strictEqual(p.changes.length, 1);
    for (const f of [await file([]), await file(['28/12/2026', '28/12/2026'], [CODE.nv1, '', 'S', 'C']), await file(['31/02/2026'], [CODE.nv1, '', 'S'])]) assert.strictEqual((await parse(GD, f)).status, 400);
    assert.strictEqual((await parse(GD, Buffer.from('Mã NV,28/12/2026'), '', 'a.csv')).status, 400);
  });
  await test('Bỏ qua: kỳ lương đã chốt, ngày nghỉ đã duyệt, ca đã đổi, đang có ca ở siêu thị khác', async () => {
    reset(); col.payrollPeriods = [{ id: 1, periodName: 'T11', periodMonth: 11, periodYear: 2026, status: 'FINALIZED' }];
    col.leaveRequests = [{ id: 1, employeeCode: CODE.nv1, fromDate: '2026-12-28', toDate: '2026-12-28', status: 'APPROVED', leaveType: 'ANNUAL' }, { id: 2, employeeCode: CODE.nv2, fromDate: '2026-12-28', toDate: '2026-12-28', status: 'APPROVED', leaveType: 'HOURLY' }];
    put(1, CODE.nv2, '29', 1, { status: 'SWAPPED' }); col.shiftSwapRequests = [{ id: 5, requesterEmployeeCode: CODE.nv1, requesterRosterId: 1, targetEmployeeCode: CODE.nv2, status: 'APPROVED' }]; put(2, CODE.nv1, '30', 1, { storeCode: B });
    const p = (await parse(GD, await file(['30/11/2026', '28/12/2026', '29/12/2026', '30/12/2026'], [CODE.nv1, '', 'S', 'S', 'S', 'C'], [CODE.nv2, '', null, 'S', 'C', null]))).body;
    assert.deepStrictEqual(p.changes.map(c => [c.employeeCode, c.workDate]), [[CODE.nv2, '2026-12-28']], 'nghỉ theo giờ vẫn phân ca'); assert.strictEqual(p.skipped.length, 5); assert.match(p.skipped[0].reason, /chốt/); assert.match(p.skipped[1].reason, /nghỉ/); assert.match(p.skipped[2].reason, /đổi ca/); assert.match(p.skipped[3].reason, /Minh Khai/); assert.match(p.skipped[4].reason, /đổi ca/);
    const r = await apply(GD, p.skipped); assert.strictEqual(r.body.changed, 0, 'gọi thẳng máy chủ cũng bị chặn'); assert.strictEqual(r.body.skipped.length, 5);
  });
  await test('Ghi: kiểm lại dữ liệu trình duyệt gửi; đổi ca thì đóng yêu cầu đổi ca đang chờ; khoá chung với phân ca tay', async () => {
    reset(); put(1, CODE.nv1, '28', 1); col.shiftSwapRequests = [{ id: 5, requesterEmployeeCode: CODE.nv1, requesterRosterId: 1, targetEmployeeCode: CODE.nv2, status: 'PENDING' }];
    const it = (o) => ({ employeeCode: CODE.nv1, workDate: '2026-12-28', shiftTemplateId: 2, ...o });
    for (const items of [[], [it({ shiftTemplateId: 4 })], [it({ shiftTemplateId: 77 })], [it({ workDate: '2026-02-31' })], [it(), it()], [it({ employeeCode: 'BL99' })], Array.from({ length: 201 }, () => it())]) assert.strictEqual((await apply(GD, items)).status, 400);
    assert.strictEqual((await apply(GD, [it()], undefined, 'x')).status, 400); w.locks = [];
    assert.strictEqual((await apply(GD, [it({ status: 'SWAPPED', storeCode: B })])).body.changed, 1); assert.deepStrictEqual([roster(CODE.nv1, '28').storeCode, roster(CODE.nv1, '28').status], [A, 'SCHEDULED']);
    assert.strictEqual(col.shiftSwapRequests[0].status, 'REJECTED'); assert.deepStrictEqual(w.locks, [`shift_roster:${CODE.nv1}:2026-12-28`]);
  });
  await test('Up lịch cho ngày đã qua: lượt lấy máy chấm công kế tiếp tính lại công, xa hơn 7 ngày cũng được', async () => {
    reset(); w.punches.push({ code: CODE.nv1, store: '268', at: '2026-12-10 06:45:00' }, { code: CODE.nv1, store: '268', at: '2026-12-10 14:01:00' }, { code: CODE.nv1, store: '268', at: '2026-12-25 06:20:00' });
    await w.sync(); Object.assign(w.appData.attendanceSyncState, { coveredTo: '2026-12-25' }); const rec = () => col.attendanceRecords.find(r => r.employeeCode === CODE.nv1 && r.workDate === '2026-12-10'); assert.strictEqual(rec().isLate, false);
    await apply(GD, [{ employeeCode: CODE.nv1, workDate: '2026-12-10', shiftTemplateId: 1 }]); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom.from, '2026-12-10');
    await apply(GD, [{ employeeCode: CODE.nv1, workDate: '2026-12-20', shiftTemplateId: 1 }]); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom.from, '2026-12-10', 'giữ ngày sớm nhất');
    await w.sync(); assert.strictEqual(rec().isLate, true); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom, null);
    await apply(GD, [{ employeeCode: CODE.nv1, workDate: '2027-01-05', shiftTemplateId: 1 }]); assert(!w.appData.attendanceSyncState.recheckFrom, 'ngày sắp tới không cần');
  });
  await test('Tính lại công theo lịch vừa up mà ghi lỗi: giữ hẹn cho lượt sau, không thử lại mãi', async () => {
    reset(); col.attendanceRecords = []; w.punches.length = 0; w.punches.push({ code: CODE.nv1, store: '268', at: '2026-11-20 06:45:00' }, { code: CODE.nv1, store: '268', at: '2026-11-20 14:01:00' }, { code: CODE.nv1, store: '268', at: '2026-12-25 06:20:00' });
    w.appData.attendanceSourceConfig.syncFrom = '2026-11-01'; await w.sync(); await apply(GD, [{ employeeCode: CODE.nv1, workDate: '2026-11-20', shiftTemplateId: 1 }]);
    const rec = () => col.attendanceRecords.find(r => r.employeeCode === CODE.nv1 && r.workDate === '2026-11-20'); assert.strictEqual(rec().isLate, false);
    w.beforeLock = (c) => { if (c === 'attendanceRecords') throw new Error('lỗi ghi'); }; await w.sync(); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom.from, '2026-11-20'); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom.tries, 1);
    w.beforeLock = null; await w.sync(); assert.strictEqual(rec().isLate, true); assert.strictEqual(w.appData.attendanceSyncState.recheckFrom, null);
    await apply(GD, [{ employeeCode: CODE.nv1, workDate: '2026-11-20', shiftTemplateId: 2 }]); w.beforeLock = (c) => { if (c === 'attendanceRecords') throw new Error('lỗi ghi'); }; let n = 0; while (w.appData.attendanceSyncState.recheckFrom && n < 30) { await w.sync(); n++; } w.beforeLock = null; assert.strictEqual(n, 11);
  });
  await test('Nhân Sự up cho siêu thị bất kỳ; có nhật ký', async () => {
    reset(); w.logs.length = 0; assert.strictEqual((await apply(HR, [{ employeeCode: CODE.nvb, workDate: '2026-12-28', shiftTemplateId: 1 }], B)).body.changed, 1); assert.strictEqual(roster(CODE.nvb, '28').storeCode, B); assert(w.logs.some(l => l.actionType === 'ROSTER_IMPORT'));
  });
  server.close(); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
