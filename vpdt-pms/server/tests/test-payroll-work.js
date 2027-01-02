// tests/test-payroll-work.js — v34.02: rà soát, xác nhận công cả công ty rồi mới tính lương; lương theo Tổng Công; bảng lương. Route THẬT, CSDL giả. Đồng hồ: 10:00 thứ Hai 04/01/2027, tính lương tháng 12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), ExcelJS = require('exceljs'), RealDate = Date; let clock = new RealDate(2027, 0, 4, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock++; } };
const w = require('./_payrollWorkWorld')(), pw = require('../lib/payrollWork');
let passed = 0, failed = 0; const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.stack.split('\n').slice(0, 14).join('\n')}`); } };
const C = w.codes, D = w.D, work = (p, who = 'luong') => w.api(who, 'GET', `/periods/${p.id}/work`), of = (r, who) => r.rows.find(x => x.code === C[who]), close = (a, b) => assert(Math.abs(a - b) <= 1, `${a} khác ${b}`);
const confirm = async (p, who = 'luong') => w.api(who, 'POST', `/periods/${p.id}/work/confirm`, { sign: (await work(p)).sign, checked: true }), edit = (p, body, who = 'luong') => w.api(who, 'POST', `/periods/${p.id}/work/edit`, body);
(async () => {
  await w.start();
  await test('Công chuẩn: văn phòng theo ngày làm việc thật kể cả ngày lễ và thứ 7 của nhóm; siêu thị 26, tháng 2 là 24', () => {
    const days = (m, n) => Array.from({ length: n }, (_, i) => `2027-${m}-${String(i + 1).padStart(2, '0')}`), rate = { standardWorkDaysStore: 26 }, ho = { workModel: 'OFFICE_HOURS', dept: 'A' }, st = { workModel: 'SHIFT_BASED', dept: 'S' };
    assert.deepStrictEqual([pw.standardOf(ho, days('01', 31), {}, rate), pw.standardOf(ho, days('02', 28), {}, rate), pw.standardOf(st, days('01', 31), {}, rate), pw.standardOf(st, days('02', 28), {}, rate)], [21, 20, 26, 24]);
    assert.strictEqual(pw.standardOf(ho, days('01', 31), { saturdayGroups: [{ id: 1, depts: ['A'], credit: 0.5, from: '2026-01-01', startTime: '08:00', endTime: '12:00' }] }, rate), 23.5);
  });
  const p = w.newPeriod(12);
  await test('Chưa xác nhận công thì không tính lương, không gửi duyệt được', async () => {
    const a = await w.api('luong', 'POST', `/periods/${p.id}/calculate`); assert.strictEqual(a.status, 409); assert(/chưa xác nhận công/.test(a.error), a.error); const b = await w.api('luong', 'POST', `/periods/${p.id}/submit`); assert.strictEqual(b.status, 400); assert(/xác nhận công/.test(b.error)); assert.strictEqual(w.records.payslips.length, 0);
  });
  await test('Bảng rà soát: đủ từng loại công; nêu đúng việc còn phải xử lý; người chưa có hợp đồng không chặn', async () => {
    const r = await work(p), pick = (who, ...k) => k.map(x => of(r, who)[x]); assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(pick('an', 'std', 'credit', 'short', 'worked', 'leave', 'holiday', 'stuck'), [23, 23, 0, 20, 2, 1, false]);
    assert.deepStrictEqual(pick('binh', 'credit', 'short', 'unpaid'), [21, 2, 2]); assert.deepStrictEqual(pick('cuong', 'credit', 'absent', 'stuck'), [22, [D(9)], true]);
    assert.deepStrictEqual(pick('dung', 'joined', 'credit', 'short', 'unclear', 'stuck'), [D(16), 12, 11, 0, false]); assert.deepStrictEqual(pick('em', 'block', 'std', 'credit', 'unclear'), ['STORE', 26, 24, 2]);
    assert(of(r, 'duyet').skip && !of(r, 'duyet').stuck); assert.strictEqual(of(r, 'quan').absent.length, 22); const sync = w.appData.attendanceSyncState; w.appData.attendanceSyncState = { dataDays: [] }; const z = of(await work(p), 'quan'); assert.deepStrictEqual([z.absent.length, z.noData.length, z.stuck], [0, 22, true], 'chưa có dữ liệu chấm công'); w.appData.attendanceSyncState = sync; assert(/Còn 2 người có việc chưa xử lý/.test(r.notReady), r.notReady); assert(r.canEdit && !r.confirm);
  });
  await test('Chặn xác nhận khi còn việc; nhập công phải có lý do, không quá công chuẩn, không tự sửa công của mình; có lịch sử', async () => {
    assert.strictEqual((await confirm(p)).status, 409); assert.strictEqual((await edit(p, { codes: [C.quan], mode: 'FULL' })).status, 400); assert.strictEqual((await edit(p, { codes: [C.cuong], mode: 'SET', credit: 24, reason: 'x' })).status, 400); assert.strictEqual((await edit(p, { codes: [C.luong], mode: 'FULL', reason: 'x' })).status, 403);
    assert.strictEqual((await edit(p, { codes: [C.an], mode: 'FULL', reason: 'x' }, 'duyet')).status, 403); assert.strictEqual((await edit(p, { codes: ['KHONGCO'], mode: 'FULL', reason: 'x' })).status, 404);
    assert.strictEqual((await edit(p, { codes: [C.quan], mode: 'FULL', reason: 'Không dùng máy chấm công' })).status, 200); assert.strictEqual((await edit(p, { codes: [C.cuong], mode: 'SET', credit: 22.5, reason: 'Vắng nửa ngày' })).status, 200);
    const r = await work(p); assert.deepStrictEqual([of(r, 'quan').credit, of(r, 'quan').edit.byName, of(r, 'cuong').credit, of(r, 'cuong').auto, r.notReady], [26, 'Nguyễn Thu Trang', 22.5, 22, '']); assert(w.record(p).history.some(h => h.action === 'WORK_EDITED' && /Không dùng máy chấm công/.test(h.detail)));
    assert.strictEqual((await w.api('luong', 'POST', `/periods/${p.id}/work/confirm`, { sign: r.sign })).status, 400, 'chưa tick đã kiểm tra'); assert.strictEqual((await w.api('luong', 'POST', `/periods/${p.id}/work/confirm`, { sign: 'cu', checked: true })).status, 409); assert.strictEqual((await w.api('duyet', 'POST', `/periods/${p.id}/work/confirm`, { sign: r.sign, checked: true })).status, 403);
  });
  await test('Xác nhận xong tự tính lương: đủ công đủ lương, thiếu công trừ theo công, vào giữa tháng trả theo công', async () => {
    const r = await confirm(p); assert.strictEqual(r.status, 200, JSON.stringify(r)); assert.strictEqual(r.item.workConfirm.byName, 'Nguyễn Thu Trang'); const ded = (who) => w.line(who, p, 'UNPAID_LEAVE_DEDUCT')?.amount || 0;
    assert.strictEqual(ded('an'), 0); close(ded('binh'), 10e6 * 2 / 23); close(ded('cuong'), 10e6 * 0.5 / 23); close(ded('dung'), 8e6 * 11 / 23); close(ded('em'), 8e6 * 2 / 26); assert.strictEqual(ded('quan'), 0);
    const s = w.slip('binh', p); assert.deepStrictEqual([s.workDays, s.standardDays, s.work.unpaid], [21, 23, 2]); close(s.netPay, 10e6 - 10e6 * 2 / 23 - 1050000); assert(/Tổng công 21\/23, thiếu 2 công \(2 nghỉ không lương\)/.test(w.line('binh', p, 'UNPAID_LEAVE_DEDUCT').note)); assert(/vào làm ngày 16\/12\/2026/.test(w.line('dung', p, 'BASIC_SALARY').note) && !/CHƯA trừ/.test(w.line('dung', p, 'BASIC_SALARY').note));
    assert(r.skipped.some(x => x.employeeCode === C.duyet));
  });
  await test('Bảng lương: có họ tên, từng khoản cộng đúng thực lĩnh; Excel có dòng tổng; nhân viên thường không xem được', async () => {
    const r = await w.api('duyet', 'GET', `/periods/${p.id}/sheet`), b = of(r, 'binh'); assert.deepStrictEqual([b.name, b.credit, b.std, b.short], ['Trần Thị Bình', 21, 23, 2]); for (const x of r.rows) close(x.pay + x.allowance + x.overtime + x.bonus - x.kpi - x.insurance - x.tax - x.other, x.net); assert(/2 công không lương/.test(b.note)); assert(/Vào làm 16\/12\/2026/.test(of(r, 'dung').note)); assert(/Nhân Sự nhập công/.test(of(r, 'quan').note));
    w.user = w.users.find(u => u.username === 'luong'); const f = await fetch(`${w.base}/api/payroll/periods/${p.id}/sheet?format=xlsx`), wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await f.arrayBuffer())); const ws = wb.worksheets[0]; assert.strictEqual(ws.rowCount, r.rows.length + 2); assert.strictEqual(ws.lastRow.getCell(2).value, 'TỔNG CỘNG'); close(ws.lastRow.getCell(17).value, r.rows.reduce((s, x) => s + x.net, 0));
    assert.strictEqual((await w.api('an', 'GET', `/periods/${p.id}/sheet`)).status, 403); assert.strictEqual((await work(p, 'an')).status, 403); const one = await w.api('duyet', 'GET', `/periods/${p.id}/sheet/${C.binh}`); assert.strictEqual(one.slip.work.credit, 21);
  });
  await test('Công đổi sau khi xác nhận: không gửi duyệt, không tính lại được cho tới khi xác nhận lại; duyệt cũng chặn', async () => {
    const at = w.records.attendanceRecords, i = at.findIndex(r => r.employeeCode === C.an && r.workDate === D(8)), old = at[i]; at[i] = { ...old, recordType: 'LEAVE_UNPAID', checkInTime: null, checkOutTime: null };
    const s = await w.api('luong', 'POST', `/periods/${p.id}/submit`); assert.strictEqual(s.status, 409); assert(s.error.includes(C.an), s.error); assert(/thay đổi sau khi xác nhận/.test((await w.api('luong', 'POST', `/periods/${p.id}/calculate`)).error)); assert((await work(p)).changed);
    assert.strictEqual((await confirm(p)).status, 200); assert.strictEqual(w.slip('an', p).workDays, 22); assert.strictEqual((await w.api('luong', 'POST', `/periods/${p.id}/submit`)).status, 200);
    at[i] = old; const a = await w.api('duyet', 'POST', `/periods/${p.id}/approve`); assert.strictEqual(a.status, 409); assert(/Từ Chối/.test(a.error)); assert.strictEqual((await edit(p, { codes: [C.an], mode: 'FULL', reason: 'x' })).status, 409, 'đang chờ duyệt thì không sửa công');
    at[i] = { ...old, recordType: 'LEAVE_UNPAID', checkInTime: null, checkOutTime: null }; const ok = await w.api('duyet', 'POST', `/periods/${p.id}/approve`); assert.strictEqual(ok.status, 200, ok.error); at[i] = old;
  });
  await test('Bỏ số nhập tay thì lấy lại theo bảng công; tháng chưa hết không xác nhận được; kỳ tạo trước 34.02 tính như cũ', async () => {
    const q = w.newPeriod(1, 2027); assert(/chưa kết thúc/.test((await work(q)).notReady)); assert.strictEqual((await confirm(q)).status, 409); await edit(q, { codes: [C.an], mode: 'SET', credit: 5, reason: 'thử' }); assert.strictEqual(of(await work(q), 'an').credit, 5); await edit(q, { codes: [C.an], mode: 'CLEAR' }); assert(!of(await work(q), 'an').edit);
    const old = w.period(11); assert.strictEqual((await work(old)).status, 409); const c = await w.api('luong', 'POST', `/periods/${old.id}/calculate`); assert.strictEqual(c.status, 200); assert.deepStrictEqual([w.slip('an', old).standardDays, w.slip('an', old).work], [22, undefined]);
  });
  const sum = (e, rows, o = {}) => pw.summarize({ code: 'X', name: 'X', dept: 'A', workModel: 'OFFICE_HOURS', startDate: '2020-01-01', ...e }, rows.map(r => ({ flags: [], off: {}, status: 'OK', result: '', statusText: '', ...r })), { days: Array.from({ length: 31 }, (_, i) => D(i + 1)), hoConfig: {}, rateConfig: { standardWorkDaysStore: 26 }, publicHolidays: [], ...o });
  await test('Chuyển khối, phòng ban: luôn chặn khi công chuẩn khác nhau, Nhân Sự chọn công chuẩn; đổi tên phòng thì không báo nhầm', async () => {
    const week = Array.from({ length: 31 }, (_, i) => i + 1).filter(d => ![0, 6].includes(new RealDate(`${D(d)}T00:00:00`).getDay())), day = (d, o = {}) => ({ workDate: D(d), credit: 1, in: '08:00', recModels: ['OFFICE_HOURS'], ...o }), store = { workModel: 'SHIFT_BASED', dept: 'S' };
    const a = sum(store, week.map(d => day(d))); assert.deepStrictEqual([a.moved, a.stuck, a.places.map(x => x.std)], [true, true, [26, 23]]); const b = sum(store, week.map(d => day(d)), { edit: { full: true, std: 23, reason: 'x' } }); assert.deepStrictEqual([b.std, b.credit, b.short, b.stuck], [23, 23, 0, false]);
    assert(sum(store, week.map(d => day(d, { recModels: ['SHIFT_BASED', 'OFFICE_HOURS'] }))).stuck, 'đồng bộ đã ghi khối mới vẫn còn dấu khối cũ'); assert(sum({ positionHistory: [{ effectiveDate: '2027-01-01', oldPosType: 'STORE', oldDept: 'S' }] }, week.map(d => day(d))).stuck, 'lịch sử vị trí trên hồ sơ'); assert(!sum({ positionHistory: [{ effectiveDate: '2026-11-15', oldPosType: 'STORE', oldDept: 'S' }] }, week.map(d => day(d))).moved, 'chuyển từ trước tháng này');
    const g = { saturdayGroups: [{ id: 1, depts: ['P'], credit: 1, from: '2026-01-01', startTime: '08:00', endTime: '17:00' }] }, sat = [...week, 5, 12, 19, 26].map(d => day(d, [5, 12, 19, 26].includes(d) ? { recDept: 'P cũ' } : {})); assert.deepStrictEqual([sum({ dept: 'P' }, sat, { hoConfig: g, depts: ['P', 'Q'] })].map(x => [x.std, x.credit, x.moved]), [[27, 27, false]], 'phòng P đã đổi tên'); const q = sum({ dept: 'Q' }, sat.map(r => (r.recDept ? { ...r, recDept: 'P' } : r)), { hoConfig: g, depts: ['P', 'Q'] }); assert.deepStrictEqual([q.stuck, q.places.map(x => x.std)], [true, [23, 27]]);
    const at = require('../lib/attendance'), rec = at.applyClockDay({ id: 1, employeeCode: 'X', workDate: D(1), workModel: 'OFFICE_HOURS', recordType: 'WORK', checkInTime: null, checkOutTime: null }, { employeeCode: 'X', workDate: D(1), times: [`${D(1)} 08:00:00`, `${D(1)} 17:00:00`] }, { workModel: 'SHIFT_BASED', dept: 'S' }, {}); assert.deepStrictEqual([rec.workModel, rec.workModelWas], ['SHIFT_BASED', 'OFFICE_HOURS']);
  });
  await test('Chuyển khối qua route: phải chọn công chuẩn; không nhập chung với người khác; tính lương theo công chuẩn đã chọn', async () => {
    const u = w.users.find(x => x.username === 'an'), old = [u.dept, u.posType], first = w.records.payrollPeriods; u.dept = 'Siêu thị Sài Đồng'; u.posType = 'STORE'; w.records.payrollPeriods = []; const q = w.newPeriod(12);
    try {
      assert(of(await work(q), 'an').stuck); assert.strictEqual((await edit(q, { codes: [C.an, C.quan], mode: 'FULL', reason: 'x' })).status, 400); assert.strictEqual((await edit(q, { codes: [C.an], mode: 'FULL', std: 20, reason: 'x' })).status, 400); assert.strictEqual((await edit(q, { codes: [C.quan], mode: 'FULL', std: 23, reason: 'x' })).status, 400); assert.strictEqual((await edit(q, { codes: [C.an], mode: 'SET', credit: 24, std: 23, reason: 'x' })).status, 400);
      assert.strictEqual((await edit(q, { codes: [C.an], mode: 'SET', credit: 22, std: 23, reason: 'Chuyển siêu thị từ tháng 1' })).status, 200); await edit(q, { codes: [C.quan, C.cuong], mode: 'FULL', reason: 'x' }); const r = await confirm(q); assert.strictEqual(r.status, 200, r.error); close(w.line('an', q, 'UNPAID_LEAVE_DEDUCT').amount, 20e6 / 23); assert.strictEqual(w.slip('an', q).standardDays, 23);
    } finally { [u.dept, u.posType] = old; w.records.payrollPeriods = first; w.records.payslips = w.records.payslips.filter(x => x.periodId !== q.id); }
  });
  await test('Vào làm giữa tháng mà còn thiếu công trong thời gian làm việc thì vẫn cảnh báo; đơn chờ duyệt ngày chưa xếp ca vẫn chặn', async () => {
    const store = { workModel: 'SHIFT_BASED', dept: 'S' }; assert.strictEqual(sum({ ...store, startDate: D(2) }, [{ workDate: D(24), credit: 1, blank: true, status: 'NONE' }]).unclear, 24); assert.strictEqual(sum({ startDate: D(16) }, Array.from({ length: 31 }, (_, i) => i + 1).filter(d => d >= 16 && ![0, 6].includes(new RealDate(`${D(d)}T00:00:00`).getDay())).map(d => ({ workDate: D(d), credit: 1, in: '08:00' }))).unclear, 0);
    assert.strictEqual(sum({ ...store, spans: [['2020-01-01', D(30)]] }, [{ workDate: D(5), credit: 12, in: '08:00' }]).unclear, 13); assert.strictEqual(sum({ onLeave: { from: D(1), to: '' } }, []).unclear, 0); assert.strictEqual(sum({ ...store, onLeave: { from: D(16), to: '' } }, [{ workDate: D(3), credit: 4, in: '08:00' }, { workDate: D(17), status: 'LEAVE', credit: 0, off: { SICK: 14 } }]).unclear, 8, 'đơn BHXH trong đợt nghỉ không trừ hai lần'); const x = sum(store, [{ workDate: D(25), blank: true, status: 'NONE', waiting: true }]); assert.deepStrictEqual([x.pending, x.stuck], [[D(25)], true]);
  });
  await test('Tạo kỳ lương: bỏ mọi trường lạ trình duyệt gửi kèm; tháng 13 không dùng Tổng Công', () => {
    const v = require('../lib/createValidation'), cfg = v.CREATE_MODULE_CONFIGS.payrollPeriods;
    { const make = (o) => { const p = { periodMonth: 3, periodYear: 2027, workEdits: { X: { full: true } }, workConfirm: { sign: 'x' }, calcRates: {}, payByWork: 'x', ...o }; cfg.extraValidate(p, [], w.users.find(u => u.username === 'luong')); return p; }; const p = make({}); assert.deepStrictEqual([p.workEdits, p.workConfirm, p.calcRates, p.payByWork, p.status], [undefined, undefined, undefined, true, 'DRAFT']); assert.strictEqual(make({ periodMonth: 13 }).payByWork, undefined); }
  });
  await test('Phụ cấp không chia theo ngày vẫn nhắc kế toán; nhập đúng công chuẩn thì coi là đủ công', async () => {
    const al = require('../lib/payrollAllowance'), cfg = al.resolveConfig({ enabled: true, from: '2026-12' }), line = (f) => al.linesOf({ [f]: 1000000 }, { ...cfg, items: Object.fromEntries(Object.entries(cfg.items).map(([k, x]) => [k, { ...x, on: true }])) }, { offDays: 10, standardDays: 20, partial: true, byWork: true })[0];
    assert(/CHƯA chia/.test(line('responsibilityAllowance').note)); assert(!/CHƯA chia/.test(line('hazardAllowance').note)); assert.strictEqual(line('hazardAllowance').amount, 500000);
    const q = w.newPeriod(2, 2026); await edit(q, { codes: [C.an], mode: 'SET', credit: of(await work(q), 'an').std, reason: 'đủ' }); assert.strictEqual(w.record(q).workEdits[C.an].full, true);
  });
  console.log(`==== ${passed} passed${failed ? `, ${failed} FAILED` : ''} ====`); w.server.close(); process.exit(failed ? 1 : 0);
})();
