// tests/test-payroll-probation-insurance.js — v33.38: bật tắt trích bảo hiểm người thử việc. Route THẬT, CSDL giả.
'use strict';
const w = require('./_payrollKpiWorld')(), assert = require('assert'), al = require('../lib/payrollAllowance'), eq = assert.strictEqual, INS = ['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE'];
const ct = (who) => w.records.laborContracts.find(c => c.employeeCode === w.codes[who]), first = JSON.stringify(w.records.laborContracts), sum = (who, p) => INS.reduce((s, c) => s + (w.line(who, p, c)?.amount || 0), 0);
const go = (who, p, a, b) => w.api(who, 'POST', `/periods/${p.id}/${a}`, b), calc = async (p) => { const r = await go('luong', p, 'calculate'); eq(r.status, 200, JSON.stringify(r)); return r; }, list = async (p) => (await w.api('luong', 'GET', `/periods/${p.id}/contract-changes`)).changes;
const save = async (o, who = 'luong') => { const { config } = await w.api('luong', 'GET', '/rate-config'); return w.api(who, 'PUT', '/rate-config', { ...config, ...o }); };
let ok = 0, bad = 0; const test = async (n, fn) => { Object.assign(w.records, { payrollPeriods: [], payslips: [], attendanceRecords: [], laborContracts: JSON.parse(first) }); delete w.appData[al.CONFIG_KEY]; w.appData.payrollRateConfig = {}; Object.assign(ct('an'), { contractType: 'PROBATION', probationSalaryRate: 85 }); try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 8).join('\n')}`); } };
(async () => {
  await w.start();
  await test('Mặc định vẫn trích như trước', async () => { const p = w.period(12); await calc(p); eq(sum('an', p), 17000000 * 0.105); });
  await test('Tắt từ tháng 12: người thử việc không bị trích, thuế tính lại, có ghi chú; người khác và tháng trước giữ nguyên', async () => {
    const nov = w.period(11), p = w.period(12); await calc(nov); await calc(p); const binh = w.slip('binh', p).netPay; eq((await save({ probationNoInsuranceFrom: '2026-12' })).status, 200); await calc(p); await calc(nov);
    eq(sum('an', p), 0); const s = w.slip('an', p); eq(s.grossIncome, 17000000); eq(w.line('an', p, 'PERSONAL_INCOME_TAX').amount, 350000); eq(s.netPay, 16650000); assert.match(w.line('an', p, 'BASIC_SALARY').note, /thử việc: không trích bảo hiểm/); eq(w.slip('binh', p).netPay, binh); eq(sum('an', nov), 1785000);
  });
  await test('Đổi ô sau khi đã tính: chỉ báo người thử việc, chặn gửi duyệt; hết thử việc cũng vậy', async () => {
    const p = w.period(12); await calc(p); await save({ probationNoInsuranceFrom: '2027-01' }); eq((await list(p)).length, 0); await save({ probationNoInsuranceFrom: '2026-12' }); const l = await list(p); assert.deepStrictEqual(l.map(x => [x.employeeCode, x.items.map(i => i.text)]), [[w.codes.an, ['có trích thành không trích']]]); const r = await go('luong', p, 'submit'); eq(r.status, 409); assert.match(r.error, /bảo hiểm có trích thành không trích/);
    await calc(p); eq((await list(p)).length, 0); Object.assign(ct('an'), { contractType: 'FIXED_TERM', baseSalary: 17000000 }); assert.deepStrictEqual((await list(p))[0].items.map(i => i.text), ['không trích thành có trích']); await calc(p); eq(sum('an', p), 1785000); eq((await go('luong', p, 'submit')).status, 200);
  });
  await test('Phiếu tính trước v33.37 vẫn nhận ra khi tắt', async () => { const p = w.period(12); await calc(p); for (const s of w.records.payslips) delete s.payBasis; eq((await list(p)).length, 0); await save({ probationNoInsuranceFrom: '2026-12' }); eq((await list(p)).length, 1); });
  await test('Đang bật Phụ Cấp & BHXH: vẫn trả phụ cấp, không trích, không cảnh báo mức đóng thấp; đổi mức đóng không bắt tính lại', async () => {
    const c = al.resolveConfig(null); w.appData[al.CONFIG_KEY] = { ...c, enabled: true, from: '2026-12', insurance: 'CONTRACT' }; Object.assign(ct('an'), { lunchAllowance: 700000, socialInsuranceSalary: 6000000 }); const p = w.period(12); assert.deepStrictEqual((await calc(p)).lowInsured, [w.codes.an]); await save({ probationNoInsuranceFrom: '2026-12' }); assert.deepStrictEqual((await calc(p)).lowInsured, []); eq(sum('an', p), 0); eq(w.line('an', p, 'ALW_LUNCH').amount, 700000); ct('an').socialInsuranceSalary = 7000000; eq((await list(p)).length, 0);
  });
  await test('Hợp đồng thử việc quá hạn từ tháng trước: vẫn trích; hết hạn trong kỳ: không trích', async () => { await save({ probationNoInsuranceFrom: '2026-12' }); const p = w.period(12); ct('an').endDate = '2026-11-30'; await calc(p); eq(sum('an', p), 1785000); eq((await list(p)).length, 0); ct('an').endDate = '2026-12-10'; await calc(p); eq(sum('an', p), 0); });
  await test('Nghỉ từ 14 ngày vốn không trích: bật hay tắt đều không bắt tính lại', async () => {
    w.records.attendanceRecords = Array.from({ length: 16 }, (_, i) => ({ id: i + 1, employeeCode: w.codes.an, workDate: `2026-12-${String(i + 1).padStart(2, '0')}`, recordType: 'LEAVE_UNPAID', workModel: 'OFFICE_HOURS' })); const p = w.period(12); await calc(p); eq(sum('an', p), 0); const net = w.slip('an', p).netPay; await save({ probationNoInsuranceFrom: '2026-12' }); eq((await list(p)).length, 0); await calc(p); eq(w.slip('an', p).netPay, net); await save({ probationNoInsuranceFrom: '' }); eq((await list(p)).length, 0);
  });
  await test('Đã giữ số đã tính mà mức đóng BHXH lại đổi: phải hỏi lại', async () => {
    const c = al.resolveConfig(null); w.appData[al.CONFIG_KEY] = { ...c, enabled: true, from: '2026-12', insurance: 'CONTRACT' }; await save({ probationNoInsuranceFrom: '2026-12' }); const p = w.period(12); await calc(p); Object.assign(ct('an'), { contractType: 'FIXED_TERM', baseSalary: 17000000, socialInsuranceSalary: 6000000 });
    const { sign } = await w.api('luong', 'GET', `/periods/${p.id}/contract-changes`); eq((await go('luong', p, 'submit', { keepContract: { sign, reason: 'a' } })).status, 200); ct('an').socialInsuranceSalary = 17000000; const r = await go('duyet', p, 'approve'); eq(r.status, 409); assert(!/mức lương đóng/.test(r.error), r.error);
  });
  await test('Lưu cấu hình: tháng sai bị từ chối; màn cũ không gửi ô thì giữ số đang lưu; bật lại được; nhân viên không sửa được; có nhật ký', async () => {
    for (const x of ['2026-13', 'abc', '12/2026']) eq((await save({ probationNoInsuranceFrom: x })).status, 400); await save({ probationNoInsuranceFrom: '2026-12' }); assert(JSON.stringify(w.logs.at(-1)).includes('không trích từ lương tháng 12/2026')); const { probationNoInsuranceFrom, ...old } = (await w.api('luong', 'GET', '/rate-config')).config; eq((await w.api('luong', 'PUT', '/rate-config', old)).config.probationNoInsuranceFrom, '2026-12'); eq((await save({ probationNoInsuranceFrom: '' }, 'an')).status, 403); eq((await save({ probationNoInsuranceFrom: '' })).config.probationNoInsuranceFrom, '');
  });
  console.log(`==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); w.server.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
