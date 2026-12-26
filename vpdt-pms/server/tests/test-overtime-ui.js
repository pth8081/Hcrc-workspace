// tests/test-overtime-ui.js — v32.99: làm thêm giờ trên trình duyệt: nhân viên nộp đơn, quản lý duyệt, Nhân Sự chốt, quỹ nghỉ bù, cấu hình, in phiếu.
// Bấm THẬT, route THẬT, CSDL giả. Đặt SHOT_DIR để lưu ảnh. Đồng hồ: 10:00 thứ Hai 28/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const http = require('http');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const RealDate = Date, NOW = new RealDate(2026, 11, 28, 10, 0).getTime(), offset = NOW - RealDate.now(), PORT = 9881;
const u = (username, name, dept, posType, managerUsername, perms = {}) => ({ username, name, dept, posType, managerUsername, perms, active: true, totpEnabled: true, jobTitle: 'Chuyên viên' });
const NV = u('nv', 'Nguyễn Văn An', 'Marketing', 'HO', 'ql'), NV2 = u('nv2', 'Trần Thị Bình', 'Marketing', 'HO', 'ql'), QL = u('ql', 'Lê Quản Lý', 'Marketing', 'HO', null), HR = u('hr', 'Nhân Sự HCRC', 'Nhân Sự', 'HO', 'ql', { hrAttendanceManage: true });
const users = [NV, NV2, QL, HR], employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: `BL010${i + 1}`, username: x.username, status: 'ACTIVE', fullName: x.name }));
(async () => {
  const hoConfig = { startTime: '08:00', endTime: '17:30', standardHoursPerDay: 8 };
  const state = createMockState({ depts: ['Marketing', 'Nhân Sự'], stores: ['Siêu thị Sài Đồng'], users, employeeProfiles, attendanceHoConfig: hoConfig, leaveBalances: [{ id: 1, employeeCode: 'BL0101', year: 2026, totalDays: 12, usedDays: 4 }, { id: 2, employeeCode: 'BL0102', year: 2026, totalDays: 12, usedDays: 0 }], leaveRequests: [{ id: 5, employeeCode: 'BL0101', leaveType: 'ANNUAL', fromDate: '2026-12-30', toDate: '2026-12-31', daysCount: 2, status: 'PENDING', createdAt: '09:00:00 28/12/2026' }] });
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state);
  page.setDefaultTimeout(8000); const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message)); await page.setViewportSize({ width: 1500, height: 1000 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 2, mobile: false });
  await page.clock.setFixedTime(new RealDate(NOW));
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
  const iso = (d, t) => new RealDate(`2026-12-${d}T${t}:00`).toISOString(), rec = (code, d, a, b, id) => ({ id, employeeCode: code, workDate: `2026-12-${d}`, recordType: 'WORK', checkInTime: iso(d, a), checkOutTime: iso(d, b) });
  const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles, stores: [], publicHolidays: [], attendanceHoConfig: hoConfig, shiftTemplates: [] }, collections: { hrProcesses: [], leaveRequests: [], payrollPeriods: [], shiftRoster: [], attendanceRecords: [rec('BL0101', '22', '07:55', '20:30', 1), rec('BL0102', '26', '07:55', '12:10', 2), rec('BL0101', '21', '08:00', '17:35', 3)] } });
  const mk = (id, code, d, a, b, o) => ({ id, employeeCode: code, workDate: `2026-12-${d}`, startTime: a, endTime: b, breakMinutes: 0, wish: 'PAY', content: 'Kiểm kê cuối năm kho trung tâm', status: 'APPROVED', creator: code === 'BL0101' ? 'nv' : 'nv2', createdAt: '08:00:00 18/12/2026', managerUsername: 'ql', managerName: 'Lê Quản Lý', managerAt: '09:00:00 18/12/2026', ...o });
  const table = require('./_overtimeStoreStub')([mk(1, 'BL0101', '22', '18:00', '21:00'), mk(2, 'BL0102', '26', '08:00', '12:00', { wish: 'COMP', content: 'Chốt số liệu báo cáo quý' }), mk(3, 'BL0101', '21', '18:00', '20:00')]);
  const nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async () => [] }, children: [], paths: [] };
  const express = require('express'), app = express(); app.use(express.json()); app.use('/api/overtime', require('../routes/overtime')); const api = http.createServer(app); await new Promise(r => api.listen(0, '127.0.0.1', r));
  await page.exposeFunction('__ot', async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${api.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body || undefined }); return { status: r.status, text: await r.text() }; });
  await page.evaluate(() => { const prev = window.fetch; window.fetch = async (url, opt = {}) => { if (!String(url).startsWith('/api/overtime')) return prev(url, opt); const r = await window.__ot(opt.method || 'GET', String(url), opt.body); return new Response(r.text, { status: r.status, headers: { 'Content-Type': 'application/json' } }); }; });
  const run = createRunner(), text = (s) => page.evaluate(q => document.querySelector(q)?.innerText || '', s), dialogs = []; let answer = 'Lý do thử';
  page.on('dialog', d => { dialogs.push(d.message()); }); await page.evaluate(() => { window.confirm = () => true; window.prompt = () => 'Lý do thử'; });
  const shot = async (n) => { if (process.env.SHOT_DIR) { await page.evaluate(() => { document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren()); scrollTo(0, 0); }); await page.waitForTimeout(200); await page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const login = async (user, v) => { w.user = user; state.myEmployeeCode = employeeProfiles.find(p => p.username === user.username).employeeCode; await page.evaluate(async ([x, view]) => { window.__resetCapture(); await proceedAfterAuth(x); window.confirm = () => true; window.prompt = () => 'Lý do thử'; await switchTab('hrAttendance'); setHrAttendanceView(view); }, [user, v]); await page.waitForTimeout(350); };
  const pane = async (bar, label) => { await page.click(`#${bar} >> text=${label}`); await page.waitForTimeout(300); };
  await run.run('Nhân viên: tab Làm Thêm, xem trước hệ số, gửi đơn, thấy trong danh sách; phép năm trừ cả đơn chờ duyệt', async () => {
    await login(NV, 'SELF'); assert((await text('#hacSelfLeaveBalance')).startsWith('6 / 12 ngày'), await text('#hacSelfLeaveBalance')); await pane('hacSelfPaneBar', 'Làm Thêm'); assert(!(await page.isVisible('#hacSelfAttendanceBody')));
    await page.fill('#hacOtDate', '2026-12-28'); await page.fill('#hacOtFrom', '18:00'); await page.fill('#hacOtTo', '23:00'); await page.waitForFunction(() => document.querySelector('#hacOtPreview').textContent.includes('giờ quy đổi')); const p = await text('#hacOtPreview'); assert(p.includes('5 giờ') && p.includes('8 giờ quy đổi') && p.includes('Lê Quản Lý'), p);
    await page.fill('#hacOtContent', 'Lắp đặt quầy hàng Tết'); await shot('1-nhan-vien'); await page.click('#hacOtForm button[type=submit]'); await page.waitForFunction(() => document.querySelector('#hacOtSelfBody').innerText.includes('Lắp đặt quầy')); assertEqual(table.rows.length, 4); assert((await text('#hacOtSelfBody')).includes('Chờ quản lý duyệt'));
  });
  await run.run('Quản lý trực tiếp không có quyền Duyệt nghỉ phép vẫn thấy tab và duyệt được đơn làm thêm, không thấy đơn nghỉ phép', async () => {
    await login(QL, 'APPROVE'); assert(await page.isVisible('#btnHacViewApprove') && await page.isVisible('#hacOtPendingBody') && !(await page.isVisible('#hacApproveLeaveWrap'))); assert((await text('#hacOtPendingBody')).includes('Nguyễn Văn An')); await shot('2-quan-ly');
    await page.click('#hacOtPendingBody >> text=✅ Duyệt'); await page.waitForFunction(() => document.querySelector('#hacOtPendingEmpty').textContent.includes('Không có')); assertEqual(table.rows[3].status, 'APPROVED');
    await login(NV, 'APPROVE'); assert(!(await page.isVisible('#btnHacViewApprove')), 'nhân viên thường không có tab duyệt');
  });
  await run.run('Nhân Sự chốt: thấy giờ máy, cảnh báo; chốt lương, chốt nghỉ bù hàng loạt, nhập giờ tay, mở lại', async () => {
    await login(HR, 'MANAGE'); await pane('hacManagePaneBar', 'Chốt Làm Thêm'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length === 4); const t = await text('#hacOtsBody'); for (const x of ['07:55 – 20:30', '2,5 giờ', '3,75 giờ', '× 2', 'Không có giờ chấm', 'Chưa qua giờ']) assert(t.includes(x), x + ' ← ' + t); await shot('3-nhan-su-chot');
    await page.click('#hacOtsBody tr:has-text("22/12/2026") >> text=💰 Tính Lương'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length === 3); assertEqual([table.rows[0].settlement, table.rows[0].payMonth].join(), 'PAY,2026-12');
    await page.check('#hacOtsAll'); await page.click('#hacOtsBar >> text=🌴 Chốt Nghỉ Bù'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length === 2); assertEqual(table.rows[1].compHours, 8);
    await page.click('#hacOtsBody tr:has-text("21/12/2026") >> text=✍️ Nhập Giờ'); await page.fill('#hacOtmFrom', '18:00'); await page.fill('#hacOtmTo', '19:00'); await page.fill('#hacOtmReason', 'Máy chấm công hỏng'); await page.selectOption('#hacOtmAction', 'PAY'); await page.click('#hacOtManualModal button[type=submit]'); await page.waitForFunction(() => document.querySelector('#hacOtManualModal').classList.contains('hidden')); assertEqual(table.rows[2].result.hours, 1);
    await page.selectOption('#hacOtsStatus', 'SETTLED'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length === 3); await page.click('#hacOtsBody tr:has-text("21/12/2026") >> text=↩️ Mở Lại'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length === 2); assertEqual(table.rows[2].status, 'APPROVED');
  });
  await run.run('In phiếu: đủ thông tin, chữ ký quản lý và Nhân Sự', async () => {
    await page.click('#hacOtsBody tr:has-text("22/12/2026") >> text=🖨️ In Phiếu'); const s = await text('#viewModalContent'); for (const x of ['Phiếu Đăng Ký Làm Thêm Giờ', 'BL0101', 'Nguyễn Văn An', 'Kiểm kê cuối năm', 'Lê Quản Lý', 'Nhân Sự HCRC', 'Tính lương tháng 12/2026', '3,75']) assert(s.toLowerCase().includes(x.toLowerCase()), x + ' ← ' + s); assert(await page.isVisible('#viewModalPrintBtn')); await shot('6-phieu-in'); await page.evaluate(() => document.getElementById('viewDocModal').classList.add('hidden'));
  });
  await run.run('Bảng Nghỉ Phép & Nghỉ Bù: hai cột còn lại, đơn chờ duyệt đã trừ; Quỹ Nghỉ Bù có chi tiết', async () => {
    await page.evaluate(() => renderHacManageView()); await page.waitForTimeout(300); await pane('hacManagePaneBar', 'Nghỉ Phép & Nghỉ Bù'); const rows = await page.$$eval('#hacMgrLeaveBalanceBody tr', l => l.map(x => [...x.cells].map(c => c.innerText.trim()))); const a = rows.find(r => r[0].startsWith('BL0101')), b = rows.find(r => r[0].startsWith('BL0102')); assertEqual(a.slice(2, 7).join('|'), '12|4|2|6 ngày|0 giờ (0 ngày)'); assertEqual(b.slice(5, 7).join('|'), '12 ngày|8 giờ (1 ngày)'); await shot('5-nghi-phep-nghi-bu');
    await pane('hacManagePaneBar', 'Quỹ Nghỉ Bù'); await page.click('#hacOtCompBody summary'); assert((await text('#hacOtCompBody')).includes('Chốt làm thêm 26/12/2026')); await shot('5b-quy-nghi-bu');
  });
  await run.run('Cấu hình hệ số: thêm, sửa, xoá, lưu, báo lỗi', async () => {
    // Vào lại tab lớn khi tab con đã nhớ là Chốt Làm Thêm: phải tự tải, không để bảng trống.
    await pane('hacManagePaneBar', 'Chốt Làm Thêm'); await page.click('#btnHacViewConfig'); assert(!(await page.isVisible('#hacOtsBody'))); await page.evaluate(() => { document.getElementById('hacOtsBody').innerHTML = ''; }); await page.click('#btnHacViewManage'); await page.waitForFunction(() => document.querySelectorAll('#hacOtsBody tr').length > 0);
    await page.click('#btnHacViewConfig'); await pane('hacManagePaneBar', 'Hệ Số Làm Thêm'); await page.waitForFunction(() => document.querySelectorAll('[data-ot-rule]').length === 6); await shot('4-he-so'); await page.click('#hacOtcAdd'); await page.fill('[data-ot-rule]:last-child [data-k=rate]', '1.6'); await page.click('#hacOtcSave'); await page.waitForFunction(() => document.querySelector('#hacOtcMsg').textContent.includes('Đã lưu')); assertEqual(w.appData.overtimeConfig.rules[6].to, '24:00');
    await page.click('[data-ot-rule]:last-child button'); await page.click('#hacOtcAdd'); await page.click('#hacOtcAdd'); await page.click('#hacOtcSave'); await page.waitForFunction(() => document.querySelector('#hacOtcMsg').textContent.includes('trùng'));
  });
  await run.run('Đơn nghỉ: chọn Nghỉ bù hiện số giờ còn; màn điện thoại không tràn ngang; không có lỗi JavaScript', async () => {
    await login(NV2, 'SELF'); await page.click('[data-op="openHacLeaveRequestModal"]'); await page.selectOption('#hacLrType', 'COMP'); assert((await text('#hacLrCompHint')).includes('8 giờ (1 ngày)')); await page.selectOption('#hacLrType', 'COMP_HOURLY'); assert(await page.isVisible('#hacLrHourlyWrap')); await page.evaluate(() => closeHacLeaveRequestModal());
    await page.setViewportSize({ width: 390, height: 844 }); await pane('hacSelfPaneBar', 'Làm Thêm'); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'tràn ngang'); assertEqual(pageErrors.join('|'), '');
  });
  w.server?.close(); api.close(); await browser.close(); server.close(); run.summary(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
