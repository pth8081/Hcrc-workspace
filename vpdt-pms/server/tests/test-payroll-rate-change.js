// tests/test-payroll-rate-change.js — v33.39: Cấu Hình Lương đổi sau khi Tính Lương thì phải tính lại hoặc ghi lý do giữ số. Route THẬT, CSDL giả.
'use strict';
const w = require('./_payrollKpiWorld')(), assert = require('assert'), crypto = require('crypto'), chk = require('../lib/payrollContractCheck'), eq = assert.strictEqual;
const first = JSON.stringify([w.records.laborContracts, w.appData.employeeProfiles]), prof = (who) => w.appData.employeeProfiles.find(p => p.employeeCode === w.codes[who]);
const go = (who, p, a, b) => w.api(who, 'POST', `/periods/${p.id}/${a}`, b), calc = async (p) => { const r = await go('luong', p, 'calculate'); eq(r.status, 200, JSON.stringify(r)); return r; }, look = (p) => w.api('luong', 'GET', `/periods/${p.id}/contract-changes`), cur = () => w.records.payrollPeriods[0];
const save = async (o) => { const { config } = await w.api('luong', 'GET', '/rate-config'); const r = await w.api('luong', 'PUT', '/rate-config', { ...config, ...o }); eq(r.status, 200, JSON.stringify(r)); };
let ok = 0, bad = 0; const test = async (n, fn) => { const [c, e] = JSON.parse(first); Object.assign(w.records, { payrollPeriods: [], payslips: [], attendanceRecords: [], laborContracts: c }); w.appData.employeeProfiles = e; w.appData.payrollRateConfig = {}; delete w.appData.attendanceHoConfig; try { await fn(); ok++; console.log('PASS: ' + n); } catch (x) { bad++; console.log(`FAIL: ${n}\n  -> ${x.stack.split('\n').slice(0, 8).join('\n')}`); } };
const unpaid = (who, n) => { w.records.attendanceRecords = Array.from({ length: n }, (_, i) => ({ id: i + 1, employeeCode: w.codes[who], workDate: `2026-12-0${i + 1}`, recordType: 'LEAVE_UNPAID', workModel: 'OFFICE_HOURS' })); };
(async () => {
  await w.start();
  await test('Không đổi gì, hoặc lưu lại đúng số cũ: gửi duyệt và duyệt như thường', async () => { const p = w.period(12); await calc(p); await save({}); const r = await look(p); eq(r.rates.length + r.changes.length, 0); eq((await go('luong', p, 'submit')).status, 200); eq((await go('duyet', p, 'approve')).status, 200); });
  await test('Từng ô đổi đều bị nhận ra, kể đúng một dòng, không kể lặp ở từng người; trả về số cũ thì hết', async () => {
    const p = w.period(12); await calc(p); const base = chk.ratesOf(require('../lib/payroll').defaultRateConfig());
    for (const [k, v] of Object.entries({ bhxhPercent: 9, bhytPercent: 2, bhtnPercent: 0.5, bhxhCap: 46800000, insuranceOffDays: 10, personalDeduction: 15500000, dependentDeduction: 6200000, standardWorkDaysHo: 24, standardWorkDaysStore: 27, standardHoursPerDay: 7.5, otMultiplierNormal: 1.6, otMultiplierWeekend: 2.1, otMultiplierHoliday: 3.5 })) { await save({ [k]: v }); const r = await look(p); eq(r.rates.length, 1, k); eq(r.changes.length, 0, k + JSON.stringify(r.changes)); await save({ [k]: base[k] }); eq((await look(p)).rates.length, 0, k); }
    await save({ taxBrackets: [{ upTo: null, rate: 10 }] }); eq((await look(p)).rates[0].label, 'Biểu thuế TNCN');
  });
  await test('Kỳ Nháp bị chặn, báo số cũ và mới; tính lại thì đúng số mới và gửi được', async () => {
    const p = w.period(12); await calc(p); await save({ bhxhCap: 5000000 }); const r = await go('luong', p, 'submit'); eq(r.status, 409); assert.match(r.error, /Trần đóng BHXH 999\.999\.999đ thành 5\.000\.000đ.*Tính Lương lại/); await calc(p); eq(w.line('an', p, 'SOCIAL_INSURANCE').amount, 400000); eq((await go('luong', p, 'submit')).status, 200);
  });
  await test('Kỳ chờ duyệt: không duyệt được; từ chối rồi giữ số có lý do thì duyệt được; đổi tiếp thì chặn lại', async () => {
    const p = w.period(12); await calc(p); const net = w.slip('an', p).netPay; await go('luong', p, 'submit'); await save({ personalDeduction: 15500000 }); eq((await go('duyet', p, 'approve')).status, 409); await go('duyet', p, 'reject', { reason: 'x' }); const { sign } = await look(p); eq((await go('luong', p, 'submit', { keepContract: { sign, reason: '' } })).status, 409);
    eq((await go('luong', p, 'submit', { keepContract: { sign, reason: 'Áp từ tháng 1/2027' } })).status, 200); eq((await look(p)).kept.reason, 'Áp từ tháng 1/2027'); assert.match(cur().history.at(-1).detail, /Cấu Hình Lương đã đổi \(Giảm trừ bản thân\)\. Lý do: Áp từ tháng 1\/2027/); await save({ personalDeduction: 16000000 }); eq((await go('duyet', p, 'approve')).status, 409); await save({ personalDeduction: 15500000 }); eq((await go('duyet', p, 'approve')).status, 200); eq(w.slip('an', p).netPay, net); eq((await look(p)).rates.length, 1); eq((await go('duyet', p, 'finalize')).status, 200); eq((await look(p)).rates.length, 0);
  });
  await test('Đổi cấu hình lẫn hợp đồng cùng lúc: báo cả hai, mỗi thứ một nơi', async () => { const p = w.period(12); await calc(p); await save({ bhxhPercent: 9 }); w.records.laborContracts.find(c => c.employeeCode === w.codes.an).baseSalary += 1000000; const r = await go('luong', p, 'submit'); assert.match(r.error, /Tỷ lệ BHXH 8% thành 9%\. Lương hoặc phụ cấp của 1 người/); });
  await test('Người phụ thuộc: chỉ báo khi làm thuế khác đi; phiếu cũ không có số này thì không báo', async () => {
    const p = w.period(12); await calc(p); prof('dung').dependents = [{ name: 'a' }]; eq((await look(p)).changes.length, 0); prof('an').dependents = [{ name: 'a' }]; const r = await look(p); assert.deepStrictEqual(r.changes.map(c => [c.employeeCode, c.items[0].text]), [[w.codes.an, '0 thành 1']]); await calc(p); eq((await look(p)).changes.length, 0); prof('an').dependents = []; eq((await look(p)).changes.length, 1); for (const s of w.records.payslips) delete s.payBasis.dependents; eq((await look(p)).changes.length, 0);
  });
  await test('Công chuẩn riêng của nhóm làm thứ 7: chỉ báo người có khoản tính theo ngày', async () => {
    unpaid('an', 2); const p = w.period(12); await calc(p); const it = w.users.find(u => u.username === 'an').dept; w.appData.attendanceHoConfig = { saturdayGroups: [{ id: 1, name: 'n', allDepts: false, depts: [it], startTime: '08:00', endTime: '12:00', credit: 0.5, cycle: 'WEEKLY', from: '2026-01-01', to: '', standardDays: 24 }] }; const r = await look(p); assert.deepStrictEqual(r.changes.map(c => [c.employeeCode, c.items.map(i => i.text)]), [[w.codes.an, ['22 thành 24']]]); await calc(p); eq((await look(p)).changes.length, 0);
  });
  await test('Điều Chỉnh nhập tay sau khi đổi cấu hình: thuế vẫn theo bộ số lúc Tính Lương', async () => {
    const p = w.period(12); await calc(p); const tax = () => w.line('an', p, 'PERSONAL_INCOME_TAX').amount, was = tax(), adjust = async (amount) => eq((await w.api('luong', 'PATCH', `/payslips/${w.slip('an', p).id}/details`, { componentCode: 'BONUS_OTHER', amount })).status, 200); await save({ personalDeduction: 20000000 }); prof('an').dependents = [{ name: 'a' }]; await adjust(1000000); assert(tax() > was, `${tax()}`); await adjust(0); eq(tax(), was);
  });
  await test('Kỳ tính trước v33.39: không báo phần cấu hình chung; dấu giữ số từ v33.37 vẫn dùng được', async () => {
    const p = w.period(12); await calc(p); delete cur().calcRates; await save({ bhxhPercent: 9 }); eq((await look(p)).rates.length, 0); eq((await go('luong', p, 'submit')).status, 200);
    const list = [{ employeeCode: 'B', items: [{ label: 'Lương cơ bản', from: 1, to: 2 }] }]; eq(chk.signOf(list, []), crypto.createHash('sha256').update(JSON.stringify([['B', false, [['Lương cơ bản', 1, 2]]]])).digest('hex').slice(0, 24));
  });
  console.log(`==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); w.server.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
