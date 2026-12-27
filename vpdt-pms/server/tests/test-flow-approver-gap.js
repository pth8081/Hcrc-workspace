// tests/test-flow-approver-gap.js — v33.21: bước không còn ai duyệt (nghỉ, khoá, xoá tài khoản) thì chặn gửi phiếu công phép, làm thêm, KPI, báo quản trị viên; khai thêm người thì gửi được. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express');
const RealDate = Date, NOW = new RealDate(2027, 2, 15, 10, 0).getTime(); let skew = 0;
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW + skew])); } static now() { return NOW + skew; } };
const SD = 'Siêu thị Sài Đồng', MK = 'Marketing', M = '2027-03';
const U = (username, name, dept, jobTitle, perms = {}) => ({ username, name, dept, jobTitle, posType: dept === SD ? 'STORE' : 'HO', perms, active: true });
const fresh = () => [U('nv', 'Nguyễn Văn An', MK, 'Nhân viên'), U('nv2', 'Lê Cường', MK, 'Nhân viên'), U('tp', 'Lê Thu Hà', MK, 'Trưởng phòng'), U('gd', 'Nguyễn Hải Nam', 'Ban Giám Đốc', 'Giám đốc'), U('st', 'Lê Thị Dung', SD, 'Nhân viên'), U('gs', 'Trần Văn Giang', SD, 'Giám Đốc Siêu Thị'),
  U('hr', 'Nhân Sự A', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true, kpiManage: true }), U('ns', 'Nhân Sự B', 'Nhân Sự', 'Chuyên viên'), U('ad', 'Quản Trị', 'IT', 'Nhân viên', { admin: true }), { ...U('ad2', 'Quản Trị Cũ', 'IT', 'Nhân viên', { admin: true }), active: false }];
const users = fresh(), CODE = Object.fromEntries(users.map((u, i) => [u.username, `BL${i + 1}`])), get = (n) => w.appData.users.find(u => u.username === n), set = (n, active) => { w.appData.users = w.appData.users.map(u => (u.username === n ? { ...u, active } : u)); }, off = (n) => set(n, false); // mảng mới như khi đọc lại CSDL
const appData = { users, employeeProfiles: users.map(u => ({ employeeCode: CODE[u.username], username: u.username, status: 'ACTIVE', fullName: u.name })), depts: [MK, 'Nhân Sự', 'IT', 'Ban Giám Đốc'], stores: [SD], jobTitles: [], storeJobTitles: [], hrOvertimeConfig: {} };
const notes = [], nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (to, type, title, message) => { notes.push({ to: [...to].join(), type, title, message }); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: { hrProcesses: [], leaveRequests: [], leaveBalances: [], payrollPeriods: [], shiftRoster: [], attendanceRecords: [] } }), col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
store.createForCollectionSerialized = async (c, key, fn) => { const rec = await fn(structuredClone(col[c])); rec.id = 1 + Math.max(0, ...col[c].map(r => r.id)); col[c].push(rec); return structuredClone(rec); }; store.getTrashItems = async () => []; data.getAllAppData = async () => structuredClone(w.appData);
const table = require('./_overtimeStoreStub')([]), t = require('./_kpiReviewStoreStub')();
const gap = require('../lib/flowApproverGap'), { checkFlowApproverGone } = require('../jobs/flowApproverGone'), { auditWorkflowApproverGaps } = require('../lib/workflowApproverAudit');
const app = express(); app.use(express.json()); for (const [p, f] of [['create', 'create'], ['attendance-board', 'attendanceBoard'], ['overtime', 'overtime'], ['kpi-review', 'kpiReview']]) app.use(`/api/${p}`, require(`../routes/${f}`));
let port; const api = async (u, method, url, body) => { w.user = get(u); const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const lv = (id, titles, usernames = []) => ({ id, titles, usernames }), rules = (levels, hr) => ({ deptRules: [{ id: 1, depts: [MK], levels, ...(hr ? { hr } : {}) }], personRules: [], storeLevels: [lv('S', ['Giám đốc siêu thị'])] });
const admin = () => notes.filter(n => n.type === 'NO_APPROVER'), day = (d) => `2027-03-${d}`, leave = (u, d) => api(u, 'POST', '/create/leaveRequests', { leaveType: 'ANNUAL', fromDate: day(d), toDate: day(d), reason: 'việc nhà' });
const submitKpi = async (u) => { const r = (await api(u, 'GET', `/kpi-review/mine?month=${M}`)).review; return api(u, 'POST', '/kpi-review/mine/submit', { month: M, rev: r.rev, tasks: [{ title: 'x' }], criteria: r.criteria.map(c => ({ id: c.id, self: c.weight })) }); };
const openKpi = (flow, status = 'OPEN') => { w.appData.kpiReviewConfig = { open: true }; w.appData.kpiFlowConfig = flow; w.appData.kpiPeriods = [{ month: M, block: 'HO', status, planDue: day('05'), reviewDue: day('28'), flow: structuredClone(flow), log: [] }]; };
let ok = 0, bad = 0;
const test = async (n, fn) => {
  w.appData.users = fresh(); Object.assign(col, { leaveRequests: [], attendanceRecords: [], payrollPeriods: [], shiftRoster: [], leaveBalances: users.map((u, i) => ({ id: i + 1, employeeCode: CODE[u.username], year: 2027, totalDays: 12, usedDays: 0 })) }); table.rows = []; t.reviews = []; t.events = []; notes.length = 0; skew = 0;
  for (const k of ['kpiFlowConfig', 'kpiPeriods', 'kpiReviewConfig', gap.STATE_KEY]) delete w.appData[k]; w.appData.attendanceFlow = rules([lv('A', [], ['tp']), lv('B', [], ['gd'])]);
  try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 10).join('\n')}`); }
};
const eq = assert.strictEqual;
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Đủ người duyệt: gửi phiếu không có cảnh báo nào', async () => {
    openKpi(rules([lv('A', [], ['tp'])], { dept: '', titles: [], usernames: ['ns'] }));
    for (const r of [await leave('nv', '22'), await leave('st', '22'), await submitKpi('nv')]) { eq(r.status, 200, r.error); assert(!r.notice, r.notice); } eq(admin().length, 0); eq(await checkFlowApproverGone(), 0); eq(gap.scan(w.appData).length, 0);
  });
  await test('Nghỉ phép: bước 1 không còn người duyệt thì chặn gửi, nêu rõ ai; quản trị viên nhận một lần trong ngày; thêm người thì gửi được', async () => {
    off('tp'); const r = await leave('nv', '22'); eq(r.status, 409); assert.match(r.error, /Chưa gửi được đơn nghỉ.*Bước 1: Lê Thu Hà đã khoá tài khoản.*Quản trị viên đã được báo/); eq(col.leaveRequests.length, 0);
    eq(admin().length, 1); eq(admin()[0].to, 'ad', 'không gửi quản trị viên đã khoá'); assert.match(admin()[0].title, /Thiếu người duyệt: đơn nghỉ/); assert.match(admin()[0].message, /Nguyễn Văn An \(Marketing\) vừa bị chặn gửi đơn nghỉ.*Lê Thu Hà đã khoá tài khoản/);
    eq((await leave('nv2', '23')).status, 409); eq(admin().length, 1); skew = 864e5; eq((await leave('nv2', '24')).status, 409); eq(admin().length, 2, 'ngày sau báo lại'); w.appData.attendanceFlow.deptRules[0].levels[0].usernames.push('ns'); const ok = await leave('nv', '25'); eq(ok.status, 200, ok.error); eq(ok.item.waitingFor, 'Nhân Sự B');
  });
  await test('Làm thêm, đi muộn về sớm cũng chặn; bước còn người khác thì gửi bình thường; phiếu đã gửi từ trước vẫn đi tiếp', async () => {
    const old = await leave('nv', '22'); off('tp'); for (const r of [await api('nv', 'POST', '/overtime', { workDate: day('16'), startTime: '18:30', endTime: '20:30', breakMinutes: 0, content: 'kiểm kê', wish: 'PAY' }), await api('nv', 'POST', '/attendance-board/plan', { workDate: day('17'), arrive: '09:00', leave: '', reason: 'khám' })]) { eq(r.status, 409); assert.match(r.error, /Bước 1: Lê Thu Hà đã khoá tài khoản/); } eq(table.rows.length, 0); eq(col.attendanceRecords.length, 0); eq(admin().length, 2, 'mỗi loại phiếu một thông báo');
    const f = require('../lib/attendanceFlow'), c = f.context(w.appData.attendanceFlow, w.appData.users); eq(f.waiting(get('nv'), col.leaveRequests.find(l => l.id === old.item.id).approval, c).text, 'Nguyễn Hải Nam'); w.appData.attendanceFlow.deptRules[0].levels[0].usernames.push('gd'); eq((await leave('nv2', '22')).status, 200);
  });
  await test('Không còn ai duyệt: bị chặn gửi, quản trị viên được báo', async () => {
    off('tp'); off('gd'); off('hr'); const r = await leave('nv', '22'); eq(r.status, 409); assert.match(r.error, /Quản trị viên đã được báo/); eq(col.leaveRequests.length, 0); eq(admin().length, 1); assert.match(admin()[0].message, /bị chặn gửi đơn nghỉ/); for (let i = 0; i < 3; i++) eq((await leave('nv2', '22')).status, 409); eq(admin().length, 1, 'bấm lại nhiều lần không báo thêm'); assert(gap.scan(w.appData).some(f => f.stepName === 'Nhân Sự' && /Quản Lý Công\/Phép/.test(f.reason)));
  });
  await test('Cách tính cũ giữ nguyên: phòng chưa khai và trưởng phòng gửi đơn không bị báo nhầm', async () => {
    const boss = await leave('tp', '22'); eq(boss.status, 200, boss.error); assert(!boss.notice, boss.notice); const none = await leave('ns', '22'); eq(none.status, 200, none.error); assert(!none.notice); eq(admin().length, 0);
  });
  await test('KPI: cấp đánh giá hoặc người Nhân Sự được chọn không còn ai thì chặn gửi phiếu và kế hoạch, phiếu vẫn là nháp; khai lại trong kỳ thì gửi được', async () => {
    openKpi(rules([lv('A', [], ['tp']), lv('B', [], ['gd'])], { dept: '', titles: [], usernames: ['ns'] })); off('gd'); off('ns'); const r = await submitKpi('nv'); eq(r.status, 409); assert.match(r.error, /Cấp 2: Nguyễn Hải Nam đã khoá tài khoản\. Nhân Sự: Nhân Sự B đã khoá tài khoản\..*Bấm Lưu Nháp/); eq(admin().length, 1); eq(t.reviews.length, 0);
    const plan = await api('nv', 'POST', '/kpi-review/mine/plan', { month: M, rev: 0, tasks: [{ title: 'x' }] }); eq(plan.status, 409); set('ns', true); w.appData.kpiPeriods[0].flow.deptRules[0].levels[1].usernames = ['tp']; const ok = await submitKpi('nv'); eq(ok.status, 200, ok.error);
    set('hr', false); w.appData.kpiPeriods[0].flow.deptRules[0].hr = undefined; assert.match((await submitKpi('nv2')).error, /Nhân Sự: chưa có ai có quyền KPI/);
  });
  await test('Đang duyệt dở mà bị hỏi bổ sung: trả lời được dù bước khác vừa mất người; gửi đăng ký mới thì chặn', async () => {
    const plan = (r, d = '17') => api('nv', 'POST', '/attendance-board/plan', { workDate: day(d), arrive: '09:00', leave: '', reason: r }); eq((await plan('khám')).status, 200); const q = await api('tp', 'POST', '/attendance-board/request-info', { employeeCode: CODE.nv, workDate: day('17'), comment: 'khám ở đâu?' }); eq(q.status, 200, q.error); off('gd'); const back = await plan('khám ở viện'); eq(back.status, 200, back.error); eq((await plan('khám', '18')).status, 409);
  });
  await test('KPI: người Nhân Sự được chọn gửi phiếu của chính mình thì không báo là đã nghỉ', async () => {
    openKpi({ deptRules: [{ id: 1, depts: ['Nhân Sự'], levels: [lv('A', [], ['gd'])], hr: { dept: '', titles: [], usernames: ['ns'] } }], personRules: [], storeLevels: [] }); const r = await submitKpi('ns'); eq(r.status, 200, r.error); assert(!r.notice, r.notice); eq(admin().length, 0);
  });
  await test('KPI: người Nhân Sự duy nhất được chọn gửi phiếu của mình khi không ai có quyền KPI thì vẫn gửi được', async () => {
    openKpi({ deptRules: [{ id: 1, depts: ['Nhân Sự'], levels: [lv('A', [], ['gd'])], hr: { dept: '', titles: [], usernames: ['ns'] } }], personRules: [], storeLevels: [] }); set('hr', false); const r = await submitKpi('ns'); eq(r.status, 200, r.error);
  });
  await test('Lệnh kiểm tra trước khi lên bản (check-hr-readiness) nêu đúng những người máy chủ chặn', async () => {
    const { check } = require('../scripts/check-hr-readiness'), who = ['nv', 'tp', 'gd', 'st', 'gs', 'ns'];
    for (const gone of [[], ['tp'], ['gs'], ['gd'], ['tp', 'gd', 'gs'], ['hr']]) {
      for (const n of ['tp', 'gd', 'gs', 'hr']) set(n, !gone.includes(n)); const live = who.filter(n => get(n).active), listed = [...check({ users: w.appData.users, profiles: w.appData.employeeProfiles, balances: [], leaveFlow: w.appData.attendanceFlow }).people].filter(([k]) => /KHÔNG GỬI ĐƯỢC phiếu Công/.test(k)).flatMap(([, v]) => v.map(x => x.split(' ')[0])).filter(n => live.includes(n)).sort().join(); col.leaveRequests = [];
      const blocked = []; for (const n of live) { const r = await leave(n, '22'); if (r.status === 409) blocked.push(n); else eq(r.status, 200, `${n}: ${r.error}`); } eq(listed, blocked.sort().join(), `nghỉ: ${gone}`);
    }
  });
  await test('KPI: quản lý cấp cuối cũng là người Nhân Sự duy nhất được chọn vẫn ghi được mã khen thưởng, người có quyền KPI phê duyệt', async () => {
    openKpi(rules([lv('A', [], ['tp'])], { dept: '', titles: [], usernames: ['tp'] })); const r = await api('tp', 'POST', '/kpi-review/events', { employeeCode: CODE.nv, date: day('10'), code: 'm1', percent: 5, note: 'tốt' }); eq(r.status, 200, r.error); assert(notes.some(n => n.to === 'hr' && /khen thưởng/.test(n.title)));
  });
  await test('Quét định kỳ: người duyệt vừa nghỉ thì báo quản trị viên một lần; có trong Audit Quy Trình; khai lại xong thì hết', async () => {
    openKpi(rules([lv('A', [], ['tp', 'gd'])], { dept: '', titles: [], usernames: ['ns'] })); eq(await checkFlowApproverGone(), 0); off('tp'); off('gs');
    const found = gap.scan(w.appData), pick = (s, n) => found.find(f => f.scopeLabel.includes(s) && f.stepName === n); eq(found.length, 4, JSON.stringify(found.map(f => [f.scopeLabel, f.stepName, f.severity])));
    eq(pick(`Làm Thêm — ${MK}`, 'Bước 1').severity, 'CRITICAL'); eq(pick(`Đánh Giá KPI — ${MK}`, 'Cấp 1').severity, 'WARNING', 'còn giám đốc đánh giá'); assert.match(pick(SD, 'Bước 1').reason, /Trần Văn Giang đã khoá tài khoản/); assert(!pick('KPI tháng', 'Cấp 1'), 'kỳ thiếu giống cấu hình chung thì gộp một dòng'); { const k = structuredClone(w.appData); k.kpiFlowConfig.deptRules = []; assert(gap.scan(k).some(f => f.scopeLabel.includes('KPI tháng 03/2027 Khối HO')), 'kỳ đang mở giữ bản riêng'); }
    eq(await checkFlowApproverGone(), found.length, 'gồm siêu thị ở cấu hình KPI chung'); eq(admin().length, 1); assert(admin()[0].message.length <= 500); eq(await checkFlowApproverGone(), 0); eq(admin().length, 1);
    eq(auditWorkflowApproverGaps(w.appData).filter(f => ['attendanceFlow', 'kpiFlow'].includes(f.module)).length, found.length);
    set('tp', true); set('gs', true); eq(await checkFlowApproverGone(), 0); eq(w.appData[gap.STATE_KEY].gone.length, 0); off('tp'); assert(await checkFlowApproverGone() > 0, 'nghỉ lại thì báo lại');
  });
  await test('Hồ sơ đã nghỉ việc mà tài khoản chưa khoá cũng tính là không còn người: chặn gửi; vào làm lại thì không', async () => {
    const profiles = w.appData.employeeProfiles; try {
      w.appData.employeeProfiles = profiles.map(p => (p.username === 'tp' ? { ...p, status: 'INACTIVE' } : p)); const r = await leave('nv', '22'); eq(r.status, 409); assert.match(r.error, /Bước 1: Lê Thu Hà đã nghỉ việc nhưng chưa khoá tài khoản/); eq(admin().length, 1);
      const f = gap.scan(w.appData); eq(f.length, 1); eq(f[0].severity, 'CRITICAL'); w.appData.employeeProfiles.push({ employeeCode: 'BL99', username: 'tp', status: 'ACTIVE' }); eq(gap.scan(w.appData).length, 0); eq((await leave('nv2', '22')).status, 200); w.appData.employeeProfiles.at(-1).status = 'DRAFT'; eq(gap.scan(w.appData).length, 1, 'hồ sơ Nháp là chưa đi làm');
      w.appData.employeeProfiles = profiles.map(p => (['hr', 'ns'].includes(p.username) ? { ...p, status: 'INACTIVE' } : p)); assert(gap.scan(w.appData).some(f => f.stepName === 'Nhân Sự' && /Nhân Sự A đã nghỉ việc/.test(f.reason))); assert.match((await leave('st', '23')).error, /Nhân Sự: Nhân Sự A đã nghỉ việc/);
      openKpi(rules([lv('A', [], ['tp'])], { dept: '', titles: [], usernames: ['ns'] })); assert.match((await submitKpi('nv')).error, /Nhân Sự: Nhân Sự B đã nghỉ việc/);
    } finally { w.appData.employeeProfiles = profiles; }
  });
  await test('Quét: đổi danh sách người trong dòng, tạo kỳ KPI mới không báo lại chỗ cũ; phòng mà ai cũng có dòng riêng thì không báo', async () => {
    w.appData.attendanceFlow = { ...rules([]), deptRules: [{ id: 1, depts: [MK], levels: [lv('A', ['Trưởng nhóm'])] }], personRules: [{ id: 1, people: ['nv', 'nv2', 'tp'], levels: [lv('P', [], ['gd'])] }] }; eq(gap.scan(w.appData).length, 0); off('gd'); eq(await checkFlowApproverGone(), 1); off('nv2'); eq(await checkFlowApproverGone(), 0);
    w.appData.kpiFlowConfig = rules([lv('A', [], ['gd'])]); eq(await checkFlowApproverGone(), 1); w.appData.kpiPeriods = [{ month: M, block: 'HO', status: 'DRAFT', flow: structuredClone(w.appData.kpiFlowConfig) }]; eq(await checkFlowApproverGone(), 0);
  });
  await test('Quét: kỳ KPI đã khoá và KPI chưa lưu cấu hình thì không báo; công phép chưa lưu thì xét mặc định của siêu thị; tài khoản đã xoá thì báo', async () => {
    delete w.appData.attendanceFlow; openKpi(rules([lv('A', [], ['tp'])]), 'LOCKED'); delete w.appData.kpiFlowConfig; off('tp'); eq(gap.scan(w.appData).length, 0); off('gs'); eq(gap.scan(w.appData).length, 1);
    set('gs', true); w.appData.attendanceFlow = rules([lv('A', [], ['(đã xoá)'])]); assert.match(gap.scan(w.appData)[0].reason, /Một người đã xoá tài khoản/);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
