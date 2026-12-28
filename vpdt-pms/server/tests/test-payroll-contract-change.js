// tests/test-payroll-contract-change.js — v33.37: hợp đồng đổi tiền sau khi Tính Lương thì phải tính lại mới gửi duyệt, duyệt được. Route THẬT, CSDL giả.
'use strict';
const w = require('./_payrollKpiWorld')(), assert = require('assert'), al = require('../lib/payrollAllowance'), eq = assert.strictEqual;
const ct = (who) => w.records.laborContracts.find(c => c.employeeCode === w.codes[who]), first = JSON.stringify(w.records.laborContracts);
const go = (who, p, a, b) => w.api(who, 'POST', `/periods/${p.id}/${a}`, b), calc = async (p) => { const r = await go('luong', p, 'calculate'); eq(r.status, 200, JSON.stringify(r)); }, list = async (p) => (await w.api('luong', 'GET', `/periods/${p.id}/contract-changes`)).changes;
let ok = 0, bad = 0; const test = async (n, fn) => { Object.assign(w.records, { payrollPeriods: [], payslips: [], attendanceRecords: [], laborContracts: JSON.parse(first) }); delete w.appData[al.CONFIG_KEY]; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 8).join('\n')}`); } };
const allow = (items = {}) => { const c = al.resolveConfig(null); w.appData[al.CONFIG_KEY] = { ...c, enabled: true, from: '2026-12', insurance: 'CONTRACT', items: { ...c.items, ...items } }; };
(async () => {
  await w.start();
  await test('Không đổi gì: gửi duyệt, duyệt, chốt như cũ, không báo ai', async () => { const p = w.period(12); await calc(p); eq((await list(p)).length, 0); for (const [who, a] of [['luong', 'submit'], ['duyet', 'approve'], ['duyet', 'finalize']]) { const r = await go(who, p, a); eq(r.status, 200, a + JSON.stringify(r)); } });
  await test('Kỳ Nháp: đổi lương thì không gửi duyệt được, báo số cũ và mới; sửa về như cũ hoặc tính lại thì được', async () => {
    const p = w.period(12); await calc(p); const c = ct('an'), was = c.baseSalary; c.baseSalary = was + 1000000; let r = await go('luong', p, 'submit'); eq(r.status, 409); assert(r.error.includes(w.codes.an) && r.error.includes((was + 1000000).toLocaleString('vi-VN')) && /Tính Lương lại/.test(r.error), r.error);
    eq((await list(p))[0].items[0].to, was + 1000000); c.baseSalary = was; eq((await list(p)).length, 0); c.baseSalary = was + 1000000; await calc(p); eq((await go('luong', p, 'submit')).status, 200);
  });
  await test('Chờ duyệt: đổi lương thì không duyệt được; từ chối, tính lại, gửi lại thì duyệt được', async () => {
    const p = w.period(12); await calc(p); await go('luong', p, 'submit'); ct('binh').baseSalary += 500000; const r = await go('duyet', p, 'approve'); eq(r.status, 409); assert.match(r.error, /Từ Chối/); eq((await go('duyet', p, 'reject', { reason: 'tính lại' })).status, 200); await calc(p); eq((await go('luong', p, 'submit')).status, 200); eq((await go('duyet', p, 'approve')).status, 200);
  });
  await test('Đã duyệt: vẫn báo danh sách nhưng không chặn chốt; đã chốt thì thôi', async () => { const p = w.period(12); await calc(p); await go('luong', p, 'submit'); await go('duyet', p, 'approve'); ct('an').baseSalary += 1; eq((await list(p)).length, 1); eq((await go('duyet', p, 'finalize')).status, 200); eq((await list(p)).length, 0); });
  await test('Tăng lương từ tháng sau không ảnh hưởng kỳ này; tăng trong tháng thì có', async () => {
    const p = w.period(12); await calc(p); const c = ct('an'), was = c.baseSalary; Object.assign(c, { baseSalary: was + 2000000, salaryChanges: [{ id: 1, effectiveDate: '2027-01-01', from: was, to: was + 2000000, appliedAt: '28/12/2026 08:00' }] }); eq((await list(p)).length, 0, JSON.stringify(await list(p))); c.salaryChanges[0].effectiveDate = '2026-12-01'; eq((await list(p)).length, 1);
  });
  await test('Phụ cấp và mức BHXH: chỉ xét khi đang bật, chỉ khoản đưa vào lương', async () => {
    let p = w.period(12); await calc(p); Object.assign(ct('an'), { lunchAllowance: 700000, socialInsuranceSalary: 6000000 }); eq((await list(p)).length, 0);
    allow({ phoneAllowance: { ...al.resolveConfig(null).items.phoneAllowance, on: false } }); await calc(p); eq((await list(p)).length, 0); ct('an').phoneAllowance = 900000; eq((await list(p)).length, 0); Object.assign(ct('an'), { lunchAllowance: 800000, socialInsuranceSalary: 7000000 }); assert.deepStrictEqual((await list(p))[0].items.map(i => [i.from, i.to]), [[6000000, 7000000], [700000, 800000]]);
  });
  await test('Phiếu tính trước bản này: chỉ so lương cơ bản', async () => { allow(); const p = w.period(12); await calc(p); for (const s of w.records.payslips) delete s.payBasis; ct('an').lunchAllowance = 800000; eq((await list(p)).length, 0); ct('an').baseSalary += 1000; eq((await list(p)).length, 1); });
  await test('Hợp đồng kích hoạt sau khi tính: phải tính lại; hợp đồng bị xoá sau khi tính: không ép tính lại', async () => {
    const c = ct('an'), old = c.status; c.status = 'DRAFT'; const p = w.period(12); await calc(p); c.status = old; assert.deepStrictEqual((await list(p)).map(x => [x.employeeCode, x.added]), [[w.codes.an, true]]); eq((await go('luong', p, 'submit')).status, 409); await calc(p); eq((await list(p)).length, 0); w.records.laborContracts = w.records.laborContracts.filter(x => x !== c); const g = await list(p); eq(g.length, 1); assert(g[0].removed); eq((await go('luong', p, 'submit')).status, 200);
  });
  await test('Số mới chỉ áp từ tháng sau: ghi lý do thì gửi duyệt và duyệt được với số cũ; phát sinh đổi khác thì lại chặn; không giả được dấu', async () => {
    allow(); ct('an').lunchAllowance = 700000; const p = w.period(12), get = () => w.api('luong', 'GET', `/periods/${p.id}/contract-changes`), cur = () => w.records.payrollPeriods[0]; await calc(p); ct('an').lunchAllowance = 1500000; const { sign } = await get();
    for (const b of [{ keepContract: { sign, reason: ' ' } }, { keepContract: { sign: 'x', reason: 'a' } }, { contractKept: { sign, reason: 'a', codes: [] } }]) eq((await go('luong', p, 'submit', b)).status, 409);
    const r = await go('luong', p, 'submit', { keepContract: { sign, reason: 'Áp từ tháng 1' } }); eq(r.status, 200, JSON.stringify(r)); const s = await get(); eq(s.kept.reason, 'Áp từ tháng 1'); assert(cur().history.at(-1).detail.includes('Áp từ tháng 1')); assert(!JSON.stringify(cur()).includes('1.500.000'));
    ct('binh').baseSalary += 1; eq((await go('duyet', p, 'approve')).status, 409); ct('binh').baseSalary -= 1; eq((await go('duyet', p, 'approve')).status, 200); eq(w.line('an', p, 'ALW_LUNCH').amount, 700000);
  });
  await test('Gửi lại sau khi bị từ chối: phải ghi lý do lần nữa; tính lại thì bỏ dấu giữ số', async () => {
    const p = w.period(12); await calc(p); ct('an').baseSalary += 1000; const { sign } = await w.api('luong', 'GET', `/periods/${p.id}/contract-changes`); eq((await go('luong', p, 'submit', { keepContract: { sign, reason: 'a' } })).status, 200); await go('duyet', p, 'reject', { reason: 'x' }); eq((await go('luong', p, 'submit')).status, 409); await calc(p); eq((await go('luong', p, 'submit')).status, 200); assert(!w.records.payrollPeriods[0].contractKept);
  });
  await test('Nhân viên không xem được danh sách; kỳ chưa tính trả rỗng; kỳ lạ báo 404', async () => { const p = w.period(12); eq((await w.api('an', 'GET', `/periods/${p.id}/contract-changes`)).status, 403); eq((await list(p)).length, 0); eq((await w.api('luong', 'GET', '/periods/999999/contract-changes')).status, 404); });
  console.log(`==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); w.server.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
