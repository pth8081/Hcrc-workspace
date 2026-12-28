// tests/test-hr-report-numbers.js — v33.22: số liệu Báo Cáo Nhân Sự: ngày vào, ngày nghỉ thật, người vào lại, thiếu ngày, khối Kho, hợp đồng quá hạn, tăng lương, định biên chưa gán vị trí.
// Phần 1 là logic; phần 2 mở màn hình thật với số do chính các hàm này tính. SHOT_DIR: thư mục lưu ảnh.
'use strict';
const assert = require('assert'), path = require('path');
const ep = require('../lib/employeeProfile'), move = require('../lib/hrMovement'), hc = require('../lib/headcountReport');
const P = (employeeCode, o = {}) => ({ ...ep.defaultProfile(employeeCode), username: employeeCode.toLowerCase(), status: 'ACTIVE', dept: 'Phòng IT', createdAt: '09:00:00 15/12/2026', updatedAt: '09:00:00 20/12/2026', ...o });
const C = (employeeCode, startDate, o = {}) => ({ employeeCode, code: `HD-${employeeCode}-${startDate}`, status: 'ACTIVE', renewalIndex: 1, startDate, endDate: null, dept: 'Phòng IT', amendments: [], createdAt: '09:00:00 15/12/2026', ...o });
const OFF = (employeeUsername, lastWorkingDate, o = {}) => ({ id: Math.random(), processType: 'OFFBOARDING', status: 'COMPLETED', employeeUsername, lastWorkingDate, ...o });
const stays = (p, c = [], h = []) => move.movements([p], c, h)[0]?.stays.map(s => [s.join, s.leave, s.missing, s.again].join('|')) || [];
const week = (p, c = [], h = [], weekStart = '2026-12-14', weekEnd = '2026-12-20') => ep.computeWeeklyHeadcountFlow(p, c, { weekStart, weekEnd, hrProcesses: h, storeTypes: {} });
const month = (p, c, m = '2026-12', h = []) => ep.computeMonthlyHrReport(p, c, { month: m, hrProcesses: h }).totals;
const sum = (p, c, from, to, h) => ep.computeHrReportSummary(p, c, { from, to }, h);
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let ok = 0, bad = 0; const test = async (n, f) => { try { await f(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 7).join('\n')}`); } };
(async () => {
  await test('Ngày nghỉ theo ngày làm việc cuối, không theo ngày sửa hồ sơ; không có Offboarding thì theo hợp đồng', () => {
    const p = [P('A', { status: 'INACTIVE', joinDateAtHcrc: '2026-01-05' })], h = [OFF('a', '2026-11-05')];
    assert.deepStrictEqual(sum(p, [], '2026-11-01', '2026-11-30', h).leavers.map(x => x.date), ['2026-11-05']); assert.strictEqual(sum(p, [], '2026-12-01', '2026-12-31', h).counts.leavers, 0);
    assert.deepStrictEqual(stays(p[0], [C('A', '2026-01-05', { status: 'TERMINATED', terminationDate: '2026-10-31' })]), ['2026-01-05|2026-10-31||false']);
    assert.deepStrictEqual(stays(p[0], [C('A', '2026-01-05', { status: 'EXPIRED', endDate: '2026-09-30' })]), ['2026-01-05|2026-09-30||false']);
    assert.deepStrictEqual(stays(p[0], [], [OFF('a', '2026-11-05', { status: 'IN_PROGRESS' })]), ['2026-01-05||LEAVE|false']);
  });
  await test('Ngày vào: Ngày vào HCRC, rồi hợp đồng đầu tiên, rồi Onboarding; thiếu cả thì vào danh sách thiếu, không lấy ngày nhập hồ sơ', () => {
    assert.deepStrictEqual(week([P('B', { joinDateAtHcrc: '2020-01-10' })]).totals, { startOfWeek: 1, increased: 0, decreased: 0, endOfWeek: 1, cumulativeIncreased: 0, cumulativeDecreased: 0 });
    assert.deepStrictEqual(stays(P('B'), [C('B', '2022-02-10'), C('B', '2021-02-10', { status: 'DRAFT' })]), ['2022-02-10|||false']);
    assert.deepStrictEqual(stays(P('B'), [], [{ id: 1, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'B', startDate: '2026-12-01' }]), ['2026-12-01|||false']);
    const w = week([P('B')]); assert.strictEqual(w.rows.length, 0); assert.deepStrictEqual(w.missingDates.map(x => [x.employeeCode, x.kind]), [['B', 'JOIN']]);
  });
  await test('Hồ sơ nháp, đã huỷ nhận việc không vào quân số, không vào tuyển mới, hợp đồng cũng không tính', () => {
    const p = [P('D', { status: 'DRAFT' })], c = [C('D', '2026-12-15', { renewalIndex: 0, status: 'TERMINATED', terminationDate: '2026-12-16' })];
    assert.strictEqual(week(p, c).rows.length, 0); assert.deepStrictEqual(month(p, c), { newHires: 0, rejoins: 0, renewals: 0 }); assert.strictEqual(sum(p, c, '2026-12-01', '2026-12-31').counts.newContracts, 0);
  });
  await test('Tháng: mỗi người một lần vào làm; ký thẳng hợp đồng có thời hạn là tuyển mới; chính thức sau thử việc là ký tiếp; bản thay thế không đếm thêm', () => {
    assert.deepStrictEqual(month([P('E')], [C('E', '2026-12-10')]), { newHires: 1, rejoins: 0, renewals: 0 });
    const c = [C('F', '2026-10-01', { renewalIndex: 0, status: 'SUPERSEDED' }), C('F', '2026-12-01')]; assert.deepStrictEqual(month([P('F')], c), { newHires: 0, rejoins: 0, renewals: 1 }); assert.deepStrictEqual(month([P('F')], c, '2026-10'), { newHires: 1, rejoins: 0, renewals: 0 });
    assert.deepStrictEqual(month([P('G')], [C('G', '2026-12-01', { renewalIndex: 0, status: 'SUPERSEDED' }), C('G', '2026-12-01', { renewalIndex: 0 })]), { newHires: 1, rejoins: 0, renewals: 0 });
    assert.deepStrictEqual(month([P('H', { joinDateAtHcrc: '2020-01-01' })], [C('H', '2026-12-01', { renewalIndex: 2 })]), { newHires: 0, rejoins: 0, renewals: 1 }); // hợp đồng cũ không nhập, Nhân Sự khai lần gia hạn 2
  });
  await test('Nghỉ rồi vào lại: tính một lần nghỉ, một lần vào lại; hợp đồng đầu của lần sau không phải gia hạn', () => {
    const p = P('K', { joinDateAtHcrc: '2024-01-01', rehireHistory: [{ newStartDate: '2026-12-07' }] }), c = [C('K', '2024-01-01'), C('K', '2026-12-07')], h = [OFF('k', '2026-06-30')];
    assert.deepStrictEqual(stays(p, c, h), ['2024-01-01|2026-06-30||false', '2026-12-07|||true']); assert.deepStrictEqual(month([p], c, '2026-12', h), { newHires: 1, rejoins: 1, renewals: 0 });
    assert.deepStrictEqual(stays(P('K', { joinDateAtHcrc: '2024-01-01' }), c, h), ['2024-01-01|2026-06-30||false', '2026-12-07|||true'], 'không ghi Tái Tuyển: theo hợp đồng mới');
    assert.deepStrictEqual(stays(P('K', { joinDateAtHcrc: '2026-12-07' }), c, h), ['2024-01-01|2026-06-30||false', '2026-12-07|||true'], 'ngày vào đã sửa theo lần sau');
    assert.deepStrictEqual(stays(P('K', { joinDateAtHcrc: '2024-01-01' }), [], h), ['2024-01-01|2026-06-30||false', '||JOIN|true'], 'đang làm lại, không rõ ngày');
    assert.deepStrictEqual(stays({ ...p, status: 'INACTIVE' }, c, [...h, OFF('k', '2026-12-18')]), ['2024-01-01|2026-06-30||false', '2026-12-07|2026-12-18||true']);
    assert.deepStrictEqual(stays(P('L', { status: 'INACTIVE' }), [C('L', '2025-01-01', { status: 'SUPERSEDED' }), C('L', '2027-01-01', { status: 'TERMINATED', terminationDate: '2026-12-20' })], [OFF('l', '2026-12-20')]), ['2025-01-01|2026-12-20||false'], 'hợp đồng ký tiếp chưa kịp có hiệu lực');
    const r = P('M', { username: 'moi', joinDateAtHcrc: '2025-01-01', status: 'INACTIVE', accountRelinkHistory: [{ oldUsername: 'cu', relinkedAt: '10:00:00 1/7/2026' }] }); assert.deepStrictEqual(stays(r, [], [OFF('cu', '2026-06-30')]), ['2025-01-01|2026-06-30||false']); assert.deepStrictEqual(stays(r, [], [OFF('cu', '2026-08-30')]), ['2025-01-01||LEAVE|false'], 'tài khoản cũ cấp cho người khác');
  });
  await test('Hết hạn trước hạn; tái tuyển qua Onboarding; ký nối tiếp không phải nghỉ; mã, tài khoản dùng lại; số tiền có phần lẻ', () => {
    const on = (startDate, o = {}) => ({ id: 77, processType: 'ONBOARDING', status: 'COMPLETED', employeeCode: 'N', startDate, ...o }), ex = (time) => ({ history: [{ action: 'EXPIRED', time }] });
    assert.deepStrictEqual(stays(P('N', { status: 'INACTIVE' }), [C('N', '2026-01-01', { status: 'EXPIRED', endDate: '2027-06-30', ...ex('10:00:00 10/12/2026') })]), ['2026-01-01|2026-12-10||false']);
    assert.deepStrictEqual(stays(P('N', { status: 'INACTIVE' }), [C('N', '2026-01-01', { status: 'EXPIRED', ...ex('10:00:00 10/12/2026') })]), ['2026-01-01|2026-12-10||false'], 'không thời hạn');
    const old = C('N', '2024-01-01', { status: 'TERMINATED', terminationDate: '2025-06-30' });
    assert.deepStrictEqual(stays(P('N'), [old, C('N', '2026-12-01')]), ['2024-01-01|2025-06-30||false', '2026-12-01|||true']); assert.deepStrictEqual(stays(P('N'), [old, C('N', '2025-07-01')]), ['2024-01-01|||false'], 'ký nối tiếp');
    assert.deepStrictEqual(stays(P('N'), [C('N', '2024-01-01'), C('N', '2024-03-01', { status: 'TERMINATED', terminationDate: '2025-06-30' }), C('N', '2026-12-01')]), ['2024-01-01|||false'], 'còn hợp đồng khác đang hiệu lực');
    assert.deepStrictEqual(stays(P('N'), [C('N', '2024-01-01', { status: 'EXPIRED', endDate: '2025-12-31' }), C('N', '2026-01-15')]), ['2024-01-01|||false'], 'gia hạn trễ vài ngày');
    assert.deepStrictEqual(stays(P('N'), [C('N', '2024-01-01', { status: 'EXPIRED', endDate: '2025-06-30' })], [on('2026-12-01')]), ['2024-01-01|2025-06-30||false', '2026-12-01|||true']);
    assert.deepStrictEqual(stays(P('N', { joinDateAtHcrc: '2024-01-01' }), [C('N', '2026-12-01', { status: 'DRAFT' })], [OFF('n', '2026-06-30'), on('2026-12-01')]), ['2024-01-01|2026-06-30||false', '2026-12-01|||true']);
    assert.deepStrictEqual(stays(P('N', { joinDateAtHcrc: '2024-01-01', rehireHistory: [{ newStartDate: '2026-06-30' }] }), [], [OFF('n', '2026-06-30')]), ['2024-01-01|2026-06-30||false', '2026-06-30|||true'], 'vào lại đúng ngày làm cuối');
    const cd = (start, end) => C('N', start, { status: 'TERMINATED', terminationDate: end }), th = (start) => C('N', start, { status: 'SUPERSEDED' });
    assert.deepStrictEqual(stays(P('N'), [cd('2024-01-01', '2024-12-31'), th('2025-01-01'), C('N', '2026-01-01')]), ['2024-01-01|||false'], 'nối tiếp qua hợp đồng đã thay thế');
    assert.deepStrictEqual(stays(P('N'), [cd('2024-01-01', '2025-06-30'), th('2025-03-01'), C('N', '2026-01-01')]), ['2024-01-01|||false'], 'chồng nhau');
    assert.deepStrictEqual(stays(P('N'), [th('2024-01-01'), cd('2024-01-01', '2025-06-30'), C('N', '2026-12-01')]), ['2024-01-01|2025-06-30||false', '2026-12-01|||true'], 'bản thay thế cùng ngày không che lần nghỉ thật');
    for (const [hd, ob] of [['2026-06-25', '2026-06-30'], ['2026-06-30', '2026-06-25']]) assert.deepStrictEqual(stays(P('N', { joinDateAtHcrc: '2026-12-01' }), [cd('2024-01-01', hd), C('N', '2026-12-01')], [OFF('n', ob)]), [`2024-01-01|${ob}||false`, '2026-12-01|||true'], 'hai nguồn lệch ngày');
    assert.deepStrictEqual(stays(P('N'), [C('N', '2025-13-01'), C('N', '2026-01-01')]), ['2026-01-01|||false'], 'ngày không có thật');
    const auto = [{ detail: 'Tự đóng khi quy trình Onboarding #5 liên kết bị huỷ/xoá' }]; assert.deepStrictEqual(stays(P('N', { processId: 77 }), [C('N', '2026-05-01', { status: 'TERMINATED', terminationDate: '2026-05-20', hrProcessId: 5, history: auto }), C('N', '2026-12-01', { hrProcessId: 77 })]), ['2026-12-01|||false'], 'mã dùng lại');
    const a = P('X1', { username: 'moi', joinDateAtHcrc: '2024-01-01', accountRelinkHistory: [{ oldUsername: 'chung', relinkedAt: '10:00:00 1/7/2026' }], rehireHistory: [{ newStartDate: '2026-07-01' }] }), b = P('X2', { username: 'chung', joinDateAtHcrc: '2026-12-15' }), m = move.movements([a, b], [], [OFF('chung', '2026-06-30')]);
    assert.deepStrictEqual(m.map(x => x.stays.map(s => [s.join, s.leave, s.missing].join('|'))), [['2024-01-01|2026-06-30|', '2026-07-01||'], ['2026-12-15||']], 'tài khoản cấp lại');
    assert.deepStrictEqual(['12.000.000,00', '12,000,000.00đ', '12.000.000', '12000000', '12,5tr', 'bậc 3'].map(move.moneyOf), [12e6, 12e6, 12e6, 12e6, 12.5e6, null]);
  });
  await test('Tuần: đầu tuần + tăng − giảm = cuối tuần với mọi trường hợp trộn lẫn', () => {
    const rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(7), day = () => `2026-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`, p = [], c = [], h = [];
    for (let i = 0; i < 400; i++) { const k = `R${i}`, status = ['ACTIVE', 'INACTIVE', 'ON_LEAVE', 'DRAFT'][Math.floor(rnd() * 4)]; p.push(P(k, { status, joinDateAtHcrc: rnd() < 0.5 ? day() : null, rehireHistory: rnd() < 0.3 ? [{ newStartDate: day() }] : [] })); for (let n = 0; n < 2; n++) if (rnd() < 0.6) c.push(C(k, day(), rnd() < 0.4 ? { status: 'TERMINATED', terminationDate: day() } : {})); if (rnd() < 0.5) h.push(OFF(k.toLowerCase(), day())); }
    for (const [a, b] of [['2026-03-02', '2026-03-08'], ['2026-06-29', '2026-07-05'], ['2026-12-14', '2026-12-20']]) for (const r of [...week(p, c, h, a, b).rows, week(p, c, h, a, b).totals]) assert.strictEqual(r.startOfWeek + r.increased - r.decreased, r.endOfWeek, JSON.stringify(r));
  });
  await test('Khối: Kho riêng, siêu thị chưa khai loại vẫn là siêu thị, chưa có đơn vị để riêng; đơn vị trống lấy theo tài khoản', () => {
    const st = { 'Kho Tổng': 'WH', 'ST A': 'ST' }, k = (d) => move.classify(d, st, ['ST A', 'ST Mới', 'Kho Tổng']); assert.deepStrictEqual(['Kho Tổng', 'ST A', 'ST Mới', 'Phòng IT', '', null].map(k), ['WH', 'STCH', 'STCH', 'HO', 'NONE', 'NONE']);
    assert.deepStrictEqual(move.withDept([P('A', { dept: null }), P('B', { dept: 'X' }), P('C', { dept: null, username: null, processId: 5 })], [{ username: 'a', dept: 'ST A' }, { username: 'b', dept: 'Y' }], [{ id: 5, employeeDept: 'Phòng IT' }]).map(p => p.dept), ['ST A', 'X', 'Phòng IT']);
  });
  await test('Tổng quan: thử việc tách khỏi chuẩn bị gia nhập; bỏ người đã nghỉ; hợp đồng sắp hết hạn và quá hạn', () => {
    const on = (employeeCode) => ({ processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode }), p = [P('A'), P('B', { status: 'DRAFT' }), P('C', { status: 'INACTIVE', transfers: [{ status: 'IN_PROBATION' }], dependents: [{ fullName: 'x' }] })];
    const c = [C('A', '2025-01-01', { endDate: iso(-3) }), C('A', '2025-02-01', { endDate: iso(10) }), C('C', '2025-01-01', { endDate: iso(5) })], d = ep.computeHrDashboardSummary(p, c, [on('A'), on('B')], {}, []);
    assert.deepStrictEqual([d.totalActive, d.onProbation, d.onboardingInProgress, d.transfersInProbation, d.expiringSoonCount, d.overdueContractCount], [1, 1, 1, 0, 1, 1]); assert.strictEqual(ep.computeDependentsReport(p).total, 0);
    const s = sum(p, c); assert.deepStrictEqual([s.expiringSoon.length, s.overdueContracts.length], [1, 1]);
  });
  await test('Tăng lương: chỉ đếm lần tăng đã áp dụng; giảm, chưa tới ngày, không rõ thì để riêng', () => {
    const a = (oldValue, newValue, effectiveDate = '2026-05-01', amendmentType = 'Điều chỉnh lương') => ({ amendmentType, oldValue, newValue, effectiveDate });
    const s = sum([P('A')], [C('A', '2026-01-01', { amendments: [a('10.000.000 đ', '12.000.000 đ'), a('12tr', '10,5 triệu'), a('10.000.000', '13.000.000', iso(30)), a('', 'theo bậc 3'), a('', 'bậc 3', '2026-05-01', 'Tăng lương'), a('1', '2', '2026-05-01', 'Đổi ca')] })]);
    assert.deepStrictEqual([s.counts.salaryIncreases, s.salaryOthers.map(x => x.note), s.counts.otherAmendments], [2, ['Giảm', 'Chưa tới ngày áp dụng', 'Không rõ tăng hay giảm'], 1]);
  });
  const version = { nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty' }, { nodeId: 2, parentNodeId: 1, nodeType: 'DEPARTMENT', nodeName: 'IT', departmentRef: 'Phòng IT' }, { nodeId: 3, parentNodeId: 2, nodeType: 'POSITION', positionKey: 'k1', jobTitle: 'Nhân viên', headcountQuota: 3 }] };
  await test('Định biên: người chưa gán vị trí hoặc vị trí không còn trong sơ đồ được báo theo đơn vị, có trong Excel', () => {
    const r = hc.buildFlatGroupedHeadcountReport(version, [P('A', { positionKey: 'k1' }), P('B'), P('C', { positionKey: 'cũ' }), P('D', { dept: null }), P('E', { status: 'INACTIVE' })], [], [], {}); assert.strictEqual(r.rootStats.actualTotal, 1); assert.deepStrictEqual(r.unassigned, [{ dept: 'Phòng IT', count: 2 }, { dept: '(Chưa rõ)', count: 1 }]);
    assert(hc.buildFlatHeadcountReportWorkbook(r).getWorksheet('Chưa Gán Vị Trí')); assert.strictEqual(hc.buildFlatHeadcountReportWorkbook({ ...r, unassigned: [] }).worksheets.length, 1);
  });

  // ----- Màn hình -----
  const { startStaticServer, createMockState, launchPage } = require('./testHarness'), HR = { username: 'hr', name: 'Nhân Sự', dept: 'Nhân Sự', perms: { hrProfileManage: true, hrContractManage: true, orgChartView: true }, active: true };
  const server = await startStaticServer(9133), { browser, page } = await launchPage(9133, createMockState({ users: [HR] })), errors = []; page.on('pageerror', e => errors.push(e.message)); await page.setViewportSize({ width: 1280, height: 800 });
  const shot = async (n) => { if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${n}.png`), fullPage: true }); };
  try {
    const stores = ['Siêu thị A', 'Siêu thị B', 'Kho Tổng'], st = { 'Siêu thị A': 'ST', 'Kho Tổng': 'WH' }, depts = ['Phòng IT', 'Phòng Mua Hàng', ...stores], p = [], c = [];
    for (let i = 1; i <= 40; i++) p.push(P(`NV${100 + i}`, { dept: depts[i % 5], joinDateAtHcrc: i % 13 ? `202${i % 6}-0${1 + (i % 9)}-15` : null }));
    p.push(P('NV201', { joinDateAtHcrc: '2026-12-15' }), P('NV202', { dept: 'Siêu thị A', joinDateAtHcrc: '2024-01-01', rehireHistory: [{ newStartDate: '2026-12-16' }] }), P('NV203', { dept: 'Siêu thị B', status: 'INACTIVE', joinDateAtHcrc: '2023-01-01' }));
    c.push(C('NV101', '2024-12-01', { endDate: iso(-20) }), C('NV102', '2025-12-20', { endDate: iso(12), amendments: [{ amendmentType: 'Điều chỉnh lương', oldValue: '10.000.000', newValue: '12.000.000', effectiveDate: '2026-12-01' }, { amendmentType: 'Điều chỉnh lương', oldValue: '12.000.000', newValue: '11.000.000', effectiveDate: '2026-12-10' }] }));
    const h = [OFF('nv202', '2026-06-30'), OFF('nv203', '2026-12-18'), { id: 9, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'NV201' }], opt = { hrProcesses: h, storeTypes: st, stores };
    const data = { '/reports/dashboard': ep.computeHrDashboardSummary(p, c, h, st, stores), '/reports/weekly': ep.computeWeeklyHeadcountFlow(p, c, { ...opt, weekStart: '2026-12-14', weekEnd: '2026-12-20' }), '/reports/monthly': ep.computeMonthlyHrReport(p, c, { ...opt, month: '2026-12' }), '/reports': sum(p, c, '2026-12-01', '2026-12-31', h), headcount: hc.buildFlatGroupedHeadcountReport(version, [P('A', { positionKey: 'k1' }), P('B'), P('C', { dept: 'Siêu thị A' })], [], [], {}) };
    await page.evaluate((d) => { const prev = window.fetch; window.fetch = async (u, o) => { const s = String(u), k = (/hr-profile(\/reports[^?]*)/.exec(s) || [])[1] || (/headcount-report$/.test(s) ? 'headcount' : ''); return k && d[k] ? new Response(JSON.stringify(d[k]), { headers: { 'Content-Type': 'application/json' } }) : prev(u, o); }; window.__sheets = []; window.downloadMultiSheetXlsxFromServer = (n, s) => window.__sheets.push([n, s]); }, data);
    await page.evaluate((u) => proceedAfterAuth(u), HR); await page.click('#btnHrTab'); await page.click('#btnHrReportNav'); await page.waitForSelector('#hrpfDashboardBody .grid');
    const text = (sel) => page.locator(sel).innerText();
    await test('Màn Tổng Quan: có Kho, thử việc, hợp đồng quá hạn; biến động ghi (vào lại), phụ lục giảm lương để riêng', async () => {
      const t = await text('#hrpfDashboardBody'); for (const s of ['Kho', 'Đang thử việc', 'HĐLĐ quá hạn chưa xử lý']) assert(t.includes(s), s); await shot('01-tong-quan');
      await page.click('#hrpfReportPaneBar >> text=Biến Động'); const b = await text('#hrpfReportBody'); for (const s of ['(vào lại)', 'Phụ lục lương khác', 'Giảm', 'thiếu ngày']) assert(b.includes(s), s); await shot('02-bien-dong');
      await page.click('#hrpfReportPaneBar >> text=Hợp Đồng'); assert((await text('#hrpfReportBody')).includes('Hợp đồng quá hạn chưa xử lý (1)')); await shot('03-hop-dong');
    });
    await test('Màn Theo Tuần, Theo Tháng: dòng cộng theo khối, danh sách thiếu ngày; Excel thêm sheet Thiếu Ngày', async () => {
      await page.click('#btnHrpfReportSubWeekly'); await page.waitForSelector('#hrpfWeeklyBody details'); const t = await text('#hrpfWeeklyBody'); for (const s of ['Cộng Văn Phòng', 'Cộng Kho', 'TỔNG CỘNG', 'thiếu ngày']) assert(t.includes(s), s); await page.click('#hrpfWeeklyBody summary'); await shot('04-theo-tuan');
      await page.click('[data-op="exportHrpfWeeklyReport"]'); await page.waitForFunction(() => window.__sheets.length === 1); assert.deepStrictEqual(await page.evaluate(() => window.__sheets[0][1].map(s => s.sheetName)), ['Theo Tuần', 'Thiếu Ngày']);
      await page.click('#btnHrpfReportSubMonthly'); await page.waitForSelector('#hrpfMonthlyBody table'); assert((await text('#hrpfMonthlyBody')).includes('Trong đó vào lại')); await shot('05-theo-thang');
    });
    await test('Màn Định Biên: báo số người chưa gán vị trí; không lỗi trang', async () => {
      await page.evaluate(async () => { _ocCurrentVersion = { id: 1 }; await openOrgChartHeadcountModal(); }); assert((await text('#orgChartHeadcountUnassigned')).includes('2 người đang làm chưa gán vị trí')); await page.click('#orgChartHeadcountUnassigned summary'); if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, '06-dinh-bien.png') });
      assert.deepStrictEqual(errors, []);
    });
  } finally { await browser.close(); server.close(); }
  console.log(`==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
