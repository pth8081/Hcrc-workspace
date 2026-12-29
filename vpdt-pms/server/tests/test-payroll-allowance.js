// tests/test-payroll-allowance.js — v33.36: phụ cấp theo hợp đồng và lương đóng BHXH trong phiếu lương. Route THẬT, CSDL giả.
'use strict';
const w = require('./_payrollKpiWorld')(), assert = require('assert'), al = require('../lib/payrollAllowance'), M = '2026-12';
const eq = assert.strictEqual, ct = (who) => w.records.laborContracts.find(c => c.employeeCode === w.codes[who]), amount = (who, p, c) => w.line(who, p, c)?.amount;
const cfg = (o = {}) => { const c = al.resolveConfig(w.appData[al.CONFIG_KEY]); return { rev: c.rev, enabled: true, from: M, insurance: 'CONTRACT', items: { ...c.items }, ...o }; };
const save = (o, who = 'luong') => w.api(who, 'PUT', '/allowance-config', cfg(o)), calc = async (p) => { await new Promise(r => setTimeout(r, 3)); /* lưu và tính trong cùng một mili giây thì hệ thống coi như chưa tính lại */ const r = await w.api('luong', 'POST', `/periods/${p.id}/calculate`); eq(r.status, 200, JSON.stringify(r)); return r; };
let ok = 0, bad = 0; const test = async (n, fn) => { w.records.payrollPeriods = []; w.records.payslips = []; w.records.attendanceRecords = []; delete w.appData[al.CONFIG_KEY]; for (const c of w.records.laborContracts) for (const k of [...Object.keys(al.CODES), 'socialInsuranceSalary']) delete c[k]; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 8).join('\n')}`); } };
(async () => {
  await w.start();
  await test('Đang tắt: hợp đồng có phụ cấp mà phiếu lương y như trước', async () => {
    const a = w.period(12); await calc(a); const was = JSON.stringify(w.slip('binh', a).details.map(d => [d.componentCode, d.amount, d.note])); Object.assign(ct('binh'), { lunchAllowance: 1000000, responsibilityAllowance: 2000000, socialInsuranceSalary: 6000000 }); await calc(a);
    eq(JSON.stringify(w.slip('binh', a).details.map(d => [d.componentCode, d.amount, d.note])), was); eq((await w.api('luong', 'GET', '/allowance-config')).config.enabled, false);
  });
  await test('Bật: đúng từng khoản, đóng BHXH trên lương cộng khoản được tick, phần miễn thuế không chịu thuế; người khác không đổi', async () => {
    Object.assign(ct('an'), { lunchAllowance: 1000000, responsibilityAllowance: 3000000, phoneAllowance: 500000 }); eq((await save()).status, 200); const p = w.period(12); await calc(p);
    assert.deepStrictEqual(['ALW_LUNCH', 'ALW_RESPONSIBILITY', 'ALW_PHONE', 'ALW_OTHER', 'SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE'].map(c => amount('an', p, c)), [1000000, 3000000, 500000, undefined, 1840000, 345000, 230000]); eq(w.line('an', p, 'ALW_LUNCH').taxFree, 730000);
    const taxable = 24500000 - 730000 - (1840000 + 345000 + 230000) - 11000000; eq(amount('an', p, 'PERSONAL_INCOME_TAX'), Math.round(250000 + 500000 + (taxable - 10000000) * 0.15)); const s = w.slip('an', p); eq(s.grossIncome, 24500000); eq(s.netPay, s.grossIncome - s.totalDeduction);
    assert.match(w.line('an', p, 'SOCIAL_INSURANCE').note, /23\.000\.000đ \(lương cơ bản \+ phụ cấp trách nhiệm\)/); eq(amount('binh', p, 'SOCIAL_INSURANCE'), 800000);
    // Kế toán chỉnh tay thì thuế tính lại vẫn giữ phần miễn thuế
    const r = await w.api('luong', 'PATCH', `/payslips/${s.id}/details`, { componentCode: 'BONUS_OTHER', amount: 1000000 }); eq(r.status, 200, JSON.stringify(r)); eq(amount('an', p, 'PERSONAL_INCOME_TAX'), Math.round(750000 + (taxable + 1000000 - 10000000) * 0.15));
  });
  await test('Mức lương đóng BHXH trên hợp đồng dùng trước; áp trần; chọn "chỉ lương cơ bản" thì như cũ; kỳ trước tháng áp dụng không đổi', async () => {
    Object.assign(ct('an'), { responsibilityAllowance: 3000000, socialInsuranceSalary: 6000000 }); await save(); let p = w.period(12); await calc(p); eq(amount('an', p, 'SOCIAL_INSURANCE'), 480000); assert.match(w.line('an', p, 'SOCIAL_INSURANCE').note, /trên hợp đồng/);
    w.appData.payrollRateConfig = { bhxhCap: 5000000 }; await calc(p); eq(amount('an', p, 'SOCIAL_INSURANCE'), 400000); assert.match(w.line('an', p, 'SOCIAL_INSURANCE').note, /trần đóng/); delete w.appData.payrollRateConfig;
    await save({ insurance: 'BASE' }); await calc(p); eq(amount('an', p, 'SOCIAL_INSURANCE'), 1600000); const nov = w.period(11); await calc(nov); eq(amount('an', nov, 'ALW_RESPONSIBILITY'), undefined);
  });
  await test('Nghỉ không lương: khoản tick "trừ theo ngày" giảm cùng tỷ lệ, khoản khác giữ đủ', async () => {
    Object.assign(ct('an'), { lunchAllowance: 1100000, phoneAllowance: 500000 }); await save(); w.records.attendanceRecords = ['2026-12-07', '2026-12-08'].map((workDate, i) => ({ id: i + 1, employeeCode: w.codes.an, workDate, recordType: 'LEAVE_UNPAID', workModel: 'OFFICE_HOURS' })); const p = w.period(12); await calc(p);
    eq(amount('an', p, 'ALW_LUNCH'), 1000000); eq(amount('an', p, 'ALW_PHONE'), 500000); assert.match(w.line('an', p, 'ALW_LUNCH').note, /trừ 2\/22 ngày/);
  });
  await test('Đổi cấu hình sau khi đã tính: phải Tính Lương lại mới gửi duyệt; tính lại không nhân đôi; báo người có phụ cấp nhập tay cùng loại', async () => {
    Object.assign(ct('an'), { lunchAllowance: 700000 }); const p = w.period(12); await calc(p); await w.api('luong', 'PATCH', `/payslips/${w.slip('an', p).id}/details`, { componentCode: 'ALLOWANCE_LUNCH', amount: 700000 }); await save();
    const s = await w.api('luong', 'POST', `/periods/${p.id}/submit`); eq(s.status, 409, JSON.stringify(s)); assert.match(s.error, /cấu hình phụ cấp/); let r = await calc(p); assert.deepStrictEqual(r.allowanceDoubled, [w.codes.an]); r = await calc(p); eq(w.slip('an', p).details.filter(d => d.componentCode === 'ALW_LUNCH').length, 1); eq((await w.api('luong', 'POST', `/periods/${p.id}/submit`)).status, 200);
  });
  await test('Nghỉ hưởng BHXH hoặc không lương cả tháng: không trả phụ cấp nào; mức BHXH trên hợp đồng thấp hơn lương cơ bản thì cảnh báo', async () => {
    Object.assign(ct('an'), { responsibilityAllowance: 3000000, phoneAllowance: 500000, socialInsuranceSalary: 15000000 }); await save(); const p = w.period(12); let r = await calc(p); assert.deepStrictEqual(r.lowInsured, [w.codes.an]);
    w.records.attendanceRecords = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, employeeCode: w.codes.an, workDate: `2026-12-${String(i + 1).padStart(2, '0')}`, recordType: 'SICK_LEAVE', leavePay: 'BHXH', workModel: 'OFFICE_HOURS', dayCredit: 1 })); r = await calc(p); eq(w.slip('an', p).netPay, 0, JSON.stringify(w.slip('an', p).details)); eq(amount('an', p, 'ALW_PHONE'), undefined); assert.deepStrictEqual(r.lowInsured, []);
  });
  await test('Đổi cấu hình lúc kỳ đang tính lần đầu, hoặc khi kỳ đã công bố rồi Mở Lại: vẫn buộc Tính Lương lại; kỳ đã duyệt thì báo tên', async () => {
    Object.assign(ct('an'), { lunchAllowance: 700000 }); const p = w.period(12), go = (who, a, b) => w.api(who, 'POST', `/periods/${p.id}/${a}`, b); await calc(p); p.calculatedAtMs = 1; w.records.payrollPeriods[0].employeeCount = 0; await save(); assert(w.records.payrollPeriods[0].leaveChangedAtMs, 'kỳ chưa có số người vẫn được đánh dấu');
    await calc(p); for (const [who, a] of [['luong', 'submit'], ['duyet', 'approve']]) eq((await go(who, a)).status, 200, a); const r = await save({ enabled: false }); assert.deepStrictEqual(r.approved, [w.records.payrollPeriods[0].periodName]); const was = JSON.stringify(w.records.payslips); for (const a of ['finalize', 'publish']) eq((await go('duyet', a)).status, 200, a); await save(); eq(JSON.stringify(w.records.payslips), was, 'phiếu đã chốt không đổi');
    const open = await go('luong', 'reopen', { reason: 'tính lại' }); eq(open.status, 200, JSON.stringify(open)); eq((await go('luong', 'submit')).status, 409); await calc(p); eq((await go('luong', 'submit')).status, 200);
  });
  await test('Quyền và kiểm dữ liệu: chỉ người quản lý lương sửa; bản cũ bị từ chối; thiếu tháng, số sai bị chặn', async () => {
    eq((await w.api('an', 'GET', '/allowance-config')).status, 403); eq((await save({}, 'duyet')).status, 403); eq((await w.api('duyet', 'GET', '/allowance-config')).canEdit, false); eq((await w.api('an', 'POST', '/allowance-config/preview', { month: M, config: cfg() })).status, 403);
    eq((await save({ from: '' })).status, 400); const c = cfg(); eq((await save({ items: { ...c.items, lunchAllowance: { ...c.items.lunchAllowance, taxFree: '' } } })).status, 400); eq((await save()).status, 200); eq((await save({ rev: 0 })).status, 409);
  });
  await test('Xem thử: so trước và sau, không ghi gì, khớp phiếu lương thật', async () => {
    Object.assign(ct('an'), { lunchAllowance: 1000000, responsibilityAllowance: 3000000 }); const was = JSON.stringify([w.records, w.appData]), r = await w.api('duyet', 'POST', '/allowance-config/preview', { month: M, config: cfg({ enabled: false }) }); eq(r.status, 200, JSON.stringify(r)); eq(JSON.stringify([w.records, w.appData]), was);
    const row = r.rows.find(x => x.code === w.codes.an); assert.deepStrictEqual([row.allowance, row.insuredFrom, row.insuredTo, r.totals.withAllowance], [4000000, 20000000, 23000000, 1]); await save(); const p = w.period(12); await calc(p); eq(w.slip('an', p).netPay, row.netTo);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); w.server.close(); process.exit(bad ? 1 : 0);
})();
