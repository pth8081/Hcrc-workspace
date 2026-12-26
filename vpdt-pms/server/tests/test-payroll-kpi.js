// tests/test-payroll-kpi.js — v33.11: trừ lương tháng theo KPI và thưởng tháng 13. Route THẬT, dữ liệu trong bộ nhớ (_payrollKpiWorld.js).
'use strict';
const assert = require('assert'), eq = assert.strictEqual, w = require('./_payrollKpiWorld')(), pk = require('../lib/payrollKpi'), payroll = require('../lib/payroll');
let bad = 0, ok = 0; const run = async (name, fn) => { try { await fn(); ok++; console.log('  ✅', name); } catch (e) { bad++; console.log('  FAIL', name, '\n   ->', e.stack.split('\n').slice(0, 4).join('\n')); } };
const put = (patch, who = 'luong') => w.api(who, 'PUT', '/kpi-config', w.config(patch)), calc = (p) => w.api('luong', 'POST', `/periods/${p.id}/calculate`), M = '2026-12';
(async () => {
  await w.start(); w.score('an', M, 97, 'A'); w.score('binh', M, 98, 'A'); w.score('cuong', M, 90, 'B'); w.score('dung', M, 84, 'C'); w.score('em', M, 65, 'D'); w.score('quan', M, null, null, 'REVIEW'); let p;
  await run('Đang tắt: phiếu lương giống hệt trước, không đọc phiếu KPI; xem thử vẫn ra số và không ghi gì', async () => {
    p = w.period(12); eq((await calc(p)).status, 200); eq(w.scoreReads, 0); eq(w.slip('cuong', p).kpi, undefined); eq(w.line('cuong', p, 'KPI_DEDUCT'), undefined); const before = JSON.stringify(w.records.payslips);
    const v = await w.api('luong', 'GET', `/periods/${p.id}/kpi`); eq(v.enabled, false); eq(v.applies, false); const c = v.rows.find(r => r.name === 'Lê Văn Cường'); eq(c.kpiSalary, 3000000); eq(c.amount, 300000); eq(JSON.stringify(w.records.payslips), before);
  });
  await run('Quyền: nhân viên không xem, người duyệt chỉ xem, không ai tự khai mức riêng cho mình; kiểm tra số nhập; lưu trùng báo 409', async () => {
    for (const [m, url] of [['GET', '/kpi-config'], ['PUT', '/kpi-config'], ['GET', `/periods/${p.id}/kpi`]]) eq((await w.api('cuong', m, url, m === 'PUT' ? {} : undefined)).status, 403, url);
    const g = await w.api('duyet', 'GET', '/kpi-config'); eq(g.status, 200); eq(g.canEdit, false); assert.deepStrictEqual(g.grades.map(x => x.grade), ['A', 'B', 'C', 'D']); eq((await put({}, 'duyet')).status, 403);
    const cases = [[{ monthly: { enabled: true, from: '' } }, 'tháng'], [{ monthly: { share: 100 } }, '0 đến 99'], [{ monthly: { share: '' } }, 'phải là số'], [{ monthly: { cuts: { A: 0, B: 101, C: 1, D: 1 } } }, 'loại B'], [{ monthly: { cuts: { A: 0, B: 1, C: 1 } } }, 'loại D'], [{ month13: { minMonths: 0 } }, 'tối thiểu'], [{ monthly: { rules: [{ kind: 'TITLE', key: 'Trưởng phòng', share: 40 }, { kind: 'TITLE', key: 'trưởng  phòng', share: 1 }] } }, 'hai dòng']];
    for (const [patch, text] of cases) { const r = await put(patch); eq(r.status, 400, text); assert(r.error.includes(text), r.error); }
    const own = await put({ monthly: { rules: [{ kind: 'PERSON', key: w.codes.luong, share: 0 }] } }); eq(own.status, 403); assert(own.error.includes('chính mình'));
    const stale = w.config(); eq((await put({ monthly: { rules: [{ kind: 'TITLE', key: 'Trưởng phòng', share: 40 }] } })).status, 200); eq((await w.api('luong', 'PUT', '/kpi-config', stale)).status, 409); assert(w.logs.some(l => l.actionType === 'KPI_PAY_CONFIG'));
  });
  await run('Bật: 10 triệu, loại B trừ 10% của 3 triệu; dòng riêng theo chức danh; chưa có KPI thì trả đủ và báo; bảo hiểm không đổi', async () => {
    eq((await put({ monthly: { enabled: true, from: M } })).status, 200); const old = JSON.parse(JSON.stringify(w.slip('cuong', p))), r = await calc(p); eq(r.kpiOn, true); eq(r.kpiMissing, 2); // Quân chưa xong, người quản lý lương không có phiếu
    eq(w.line('cuong', p, 'KPI_DEDUCT').amount, 300000); eq(w.line('dung', p, 'KPI_DEDUCT').amount, 480000); eq(w.line('em', p, 'KPI_DEDUCT').amount, 720000); eq(w.line('binh', p, 'KPI_DEDUCT'), undefined); eq(w.slip('an', p).kpi.kpiSalary, 8000000); eq(w.slip('quan', p).kpi.missing, 'Phiếu KPI chưa hoàn tất'); eq(w.line('quan', p, 'KPI_DEDUCT'), undefined);
    eq(w.slip('cuong', p).netPay, old.netPay - 300000); for (const c of ['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE', 'BASIC_SALARY']) eq(w.line('cuong', p, c).amount, old.details.find(d => d.componentCode === c).amount, c);
    const period = w.records.payrollPeriods.find(x => x.id === p.id); eq(period.totalNet, w.records.payslips.filter(s => s.periodId === p.id).reduce((t, s) => t + s.netPay, 0)); assert(period.history.at(-1).detail.includes('2 người chưa có KPI'));
  });
  await run('Thu nhập chịu thuế giảm theo tiền trừ KPI; Điều Chỉnh tay vẫn giữ cách tính đó; tính lại không trừ hai lần', async () => {
    const c = w.records.laborContracts.find(x => x.employeeCode === w.codes.an); c.baseSalary = 40000000; w.score('an', M, 65, 'D'); await calc(p); const s = w.slip('an', p), cfg = payroll.defaultRateConfig(), ins = ['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE'].reduce((t, k) => t + w.line('an', p, k).amount, 0), tax = (bonus) => payroll.computeTaxFromBrackets(40000000 + bonus - ins - 4800000 - 11000000, cfg.taxBrackets);
    eq(w.line('an', p, 'KPI_DEDUCT').amount, 4800000); eq(w.line('an', p, 'PERSONAL_INCOME_TAX').amount, tax(0)); eq(s.netPay, 40000000 - ins - 4800000 - tax(0));
    eq((await w.api('luong', 'PATCH', `/payslips/${s.id}/details`, { componentCode: 'BONUS_OTHER', amount: 1000000 })).status, 200); eq(w.line('an', p, 'PERSONAL_INCOME_TAX').amount, tax(1000000)); const net = w.slip('an', p).netPay; await calc(p); eq(w.slip('an', p).netPay, net); eq(w.slip('an', p).details.filter(d => d.componentCode === 'KPI_DEDUCT').length, 1);
    eq((await w.api('luong', 'PATCH', `/payslips/${w.slip('an', p).id}/details`, { componentCode: 'KPI_DEDUCT', amount: 0 })).status, 400);
  });
  await run('Nghỉ không lương: phần lương KPI tính trên lương còn lại', async () => {
    const infoOf = (unpaid) => pk.monthlyInfo([{ componentCode: 'BASIC_SALARY', amount: 10000000 }, { componentCode: 'UNPAID_LEAVE_DEDUCT', amount: unpaid }], { status: 'DONE', score: 90, grade: 'B' }, 30, pk.resolveConfig()); eq(infoOf(1000000).amount, 270000); eq(infoOf(10000000).amount, 0);
    eq(pk.monthlyInfo([{ componentCode: 'BASIC_SALARY', amount: 1 }], { status: 'DONE', score: 50, grade: 'E' }, 30, pk.resolveConfig()).missing, 'Loại E chưa khai mức trừ');
  });
  await run('KPI hoặc cấu hình đổi sau khi tính: chặn gửi duyệt và duyệt, tính lại thì qua; kỳ trước tháng bắt đầu không bị trừ', async () => {
    w.score('cuong', M, 80, 'C'); let r = await w.api('luong', 'POST', `/periods/${p.id}/submit`); eq(r.status, 409); assert(r.error.includes(w.codes.cuong), r.error); await calc(p); eq((await w.api('luong', 'POST', `/periods/${p.id}/submit`)).status, 200);
    w.score('cuong', M, 90, 'B'); r = await w.api('duyet', 'POST', `/periods/${p.id}/approve`); eq(r.status, 409); eq((await w.api('cuong', 'POST', `/periods/${p.id}/approve`)).status, 403); eq((await w.api('duyet', 'POST', `/periods/${p.id}/reject`, { reason: 'tính lại' })).status, 200); await calc(p); eq((await w.api('luong', 'POST', `/periods/${p.id}/submit`)).status, 200); eq((await w.api('duyet', 'POST', `/periods/${p.id}/approve`)).status, 200);
    const nov = w.period(11); w.score('cuong', '2026-11', 50, 'D'); eq((await calc(nov)).kpiOn, false); eq(w.line('cuong', nov, 'KPI_DEDUCT'), undefined); eq((await w.api('luong', 'POST', `/periods/${nov.id}/submit`)).status, 200);
    w.score('cuong', M, 10, 'D'); const v = await w.api('duyet', 'GET', `/periods/${p.id}/kpi`); eq(v.draft, false); eq(v.rows.find(x => x.code === w.codes.cuong).score, 90); // đã duyệt: xem đúng số đã ghi
    w.score('cuong', M, 90, 'B');
  });
  await run('Nhân viên chỉ xem được phiếu của mình sau khi công bố, có đủ KPI và tiền trừ', async () => {
    eq((await w.api('cuong', 'GET', `/my-payslips/${p.id}`)).status, 404); for (const s of ['finalize', 'publish']) eq((await w.api('luong', 'POST', `/periods/${p.id}/${s}`)).status, 200); const m = await w.api('cuong', 'GET', `/my-payslips/${p.id}`); eq(m.payslip.kpi.amount, 300000); eq(m.payslip.employeeCode, w.codes.cuong);
  });
  let y;
  await run('Tháng 13: tắt thì chỉ xem thử; lương × hệ số × số tháng; thiếu tháng KPI thì không tính; giữ dòng nhập tay, không tính thuế', async () => {
    const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`); w.scores = []; for (const m of months) { w.score('binh', m, 97, 'A'); w.score('cuong', m, m === M ? 94 : 91, 'B'); w.score('dung', m, 82.5, 'C'); if (m >= '2026-05') w.score('em', m, 88, 'B'); } w.score('quan', M, 99, 'A'); w.score('quan', '2025-12', 99, 'A');
    y = w.period(13); eq(y.periodName, 'Thưởng Tháng 13 Năm 2026'); assert.throws(() => w.period(13), /tháng 13/); eq((await calc(y)).status, 409); const v = await w.api('luong', 'GET', `/periods/${y.id}/kpi`); eq(v.rows.length, 4); eq(v.enabled, false);
    eq((await put({ month13: { enabled: true } })).status, 200); const r = await calc(y); eq(r.status, 200); eq(w.slip('binh', y).netPay, 10000000); eq(w.slip('cuong', y).netPay, 8000000); eq(w.slip('cuong', y).bonus13.average, 91.3); eq(w.slip('dung', y).netPay, 4000000); eq(w.slip('em', y).netPay, 4266667); eq(w.slip('em', y).bonus13.months, 8); assert(r.skipped.find(s => s.employeeCode === w.codes.quan).reason.includes('1 tháng KPI'));
    const s = w.slip('cuong', y); await w.api('luong', 'PATCH', `/payslips/${s.id}/details`, { componentCode: 'BONUS_OTHER', amount: 50000000 }); eq(w.slip('cuong', y).netPay, 58000000); eq(w.line('cuong', y, 'PERSONAL_INCOME_TAX'), undefined); await calc(y); eq(w.slip('cuong', y).netPay, 58000000); eq(w.slip('dung', y).periodMonth, 13);
  });
  await run('Tháng 13: nghỉ trước 31/12 không được, bỏ điều kiện thì tính đến tháng nghỉ; vào lại tính từ lần vào lại; trung bình lương năm', async () => {
    const pr = (k) => w.appData.employeeProfiles.find(x => x.username === k), off = (k, d) => w.records.hrProcesses.push({ processType: 'OFFBOARDING', status: 'COMPLETED', employeeUsername: k, lastWorkingDate: d }); pr('dung').status = 'INACTIVE'; off('dung', '2026-06-20'); off('binh', '2025-03-01'); w.records.laborContracts.push({ id: 99, employeeCode: w.codes.binh, status: 'ACTIVE', contractType: 'INDEFINITE', startDate: '2026-03-01', baseSalary: 12000000 });
    let r = await calc(y); assert(r.skipped.find(s => s.employeeCode === w.codes.dung).reason.includes('20/06/2026')); eq(w.slip('binh', y).bonus13.months, 10); eq((await put({ month13: { stay: false } })).status, 200); await calc(y); eq(w.slip('dung', y).bonus13.months, 6); eq(w.slip('dung', y).netPay, 2000000);
    pr('dung').status = 'ACTIVE'; w.records.hrProcesses = []; w.records.laborContracts = w.records.laborContracts.filter(c => c.id !== 99); eq((await put({ month13: { stay: true, base: 'AVG' } })).status, 200); w.slip('dung', w.records.payrollPeriods.find(x => x.periodMonth === 11)).details[0].amount = 6000000; await calc(y); eq(w.slip('dung', y).bonus13.salary, 7000000);
  });
  await run('Tháng 13: KPI đổi thì chặn gửi duyệt; duyệt, chốt, công bố như kỳ lương; lời báo đúng tên; xuất Excel', async () => {
    w.score('em', '2026-07', 99, 'A'); eq((await w.api('luong', 'POST', `/periods/${y.id}/submit`)).status, 409); await calc(y); eq((await w.api('luong', 'POST', `/periods/${y.id}/submit`)).status, 200); eq((await w.api('duyet', 'POST', `/periods/${y.id}/approve`)).status, 200); for (const s of ['finalize', 'publish']) eq((await w.api('luong', 'POST', `/periods/${y.id}/${s}`)).status, 200);
    assert(w.notified.at(-1).message.startsWith('Thưởng Tháng 13 Năm 2026 đã được công bố')); eq((await w.api('cuong', 'GET', `/my-payslips/${y.id}`)).payslip.bonus13.grade, 'B'); eq(payroll.findLockedPayrollPeriodForDate(w.records.payrollPeriods.filter(x => x.periodMonth === 13), '2026-12-31'), null); assert.throws(() => payroll.assertValidNewPeriod({ periodMonth: 14, periodYear: 2026 }, []));
    for (const x of [y, p]) { w.user = w.users.find(z => z.username === 'duyet'); const r = await fetch(`${w.base}/api/payroll/periods/${x.id}/kpi?format=xlsx`), wb = new (require('exceljs')).Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer())); assert(wb.worksheets[0].rowCount > 3); }
  });
  await run('Đổi tên chức danh, đổi mã nhân viên thì dòng khai riêng đi theo; đọc điểm từ phiếu KPI đã lưu', async () => {
    const saved = { monthly: { rules: [{ kind: 'TITLE', key: 'Trưởng phòng', share: 40 }, { kind: 'PERSON', key: 'BL1', share: 5 }] } }; eq(pk.renameRule(saved, 'TITLE', 'trưởng phòng', 'Trưởng Bộ Phận').monthly.rules[0].key, 'Trưởng Bộ Phận'); eq(pk.renameRule(saved, 'PERSON', 'BL1', 'BL2').monthly.rules[1].key, 'BL2'); eq(pk.renameRule(saved, 'PERSON', 'BL9', 'BL2'), saved); eq(pk.renameRule(null, 'TITLE', 'a', 'b'), null);
    const full = require.resolve('../lib/kpiReviewStore'), db = require.resolve('../db'); delete require.cache[full]; const payload = JSON.stringify({ tasks: [{ title: 'gõ "finalScore": 12 và "grade":"Z"' }], finalScore: 90.5, grade: 'B' }), cut = (f, n) => { const at = payload.indexOf(`"${f}":`); return payload.substr(at + f.length + 3, n); }; let q = '';
    require.cache[db] = { id: db, filename: db, loaded: true, exports: { sql: { NVarChar: () => 0, MAX: 0 }, getPool: async () => ({ request: () => { const r = { input: () => r, query: async (s) => { q = s; return { recordset: [{ EmployeeCode: 'BL1', ReviewMonth: M, Status: 'DONE', Score: cut('finalScore', 20), Grade: cut('grade', 120) }, { EmployeeCode: 'BL2', ReviewMonth: M, Status: 'DRAFT', Score: 'null,"a":1', Grade: null }] }; } }; return r; } }) }, children: [], paths: [] };
    const rows = await require('../lib/kpiReviewStore').queryScores({ from: M, to: M }); eq(rows[0].score, 90.5); eq(rows[0].grade, 'B'); eq(rows[1].score, null); assert(q.includes(`CHARINDEX(N'"finalScore":', Payload) + 13, 20)`) && q.includes(`CHARINDEX(N'"grade":', Payload) + 8, 120)`), q);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); w.server.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
