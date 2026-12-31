// tests/test-attendance-link-ui.js — v33.65: Công & Phép tự nhận hồ sơ vừa liên kết khi người dùng ĐANG đăng nhập, không tải lại trang. Bấm THẬT, gọi routes/attendanceBoard.js THẬT.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 9932, ST = 'Siêu thị Mẫu 1', y = new Date().getFullYear();
const NV = { username: 'moi', name: 'Nguyễn Người Mới', dept: 'Marketing', posType: 'HO', perms: {}, active: true, totpEnabled: true };
const HR = { username: 'hr', name: 'Nhân Sự', dept: 'Nhân Sự', posType: 'HO', perms: { hrAttendanceManage: true }, active: true, totpEnabled: true };
const users = [NV, HR], hoConfig = { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 };
const leave = { id: 1, employeeCode: 'BL0001', employeeName: NV.name, leaveType: 'ANNUAL', status: 'APPROVED', fromDate: `${y}-01-05`, toDate: `${y}-01-05`, days: 1, reason: 'Việc nhà', createdAt: `08:00:00 02/01/${y}` };
(async () => {
  const state = createMockState({ depts: ['Marketing', 'Nhân Sự'], stores: [ST], users, attendanceHoConfig: hoConfig, leaveRequests: [], shiftRoster: [] });
  const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles: [{ id: 9, employeeCode: 'BL0009', username: 'hr', status: 'ACTIVE' }], stores: [ST], storeExternalCodes: {}, hoLocationCodes: {}, attendanceHoConfig: hoConfig, publicHolidays: [], shiftTemplates: [] }, collections: { leaveRequests: [], shiftRoster: [] } });
  let down = false, asked = 0, hold = null; const askedBy = [];
  Object.defineProperty(state, '__attendanceBoard', { value: async (m, url, b, u) => { if (url.endsWith('/me')) { asked++; askedBy.push(u.username); if (hold) await hold; if (down) return { status: 500, body: { error: 'lỗi giả lập' } }; } return w.api(u, m, url, b); } });
  await w.start();
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state); page.setDefaultTimeout(6000); await page.setViewportSize({ width: 1440, height: 900 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.evaluate(() => { window.__lazy = 0; const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/api/data/lazy/attendance')) window.__lazy++; return f(u, o); }; });
  const run = createRunner(), shot = async (n) => { if (process.env.SHOT_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const go = (tab) => page.evaluate(t => switchTab(t), tab), notice = () => page.locator('#hacSelfNoProfile'), body = () => page.locator('#hacSelfBody'), lazy = () => page.evaluate(() => window.__lazy);
  const login = (u) => page.evaluate(async (x) => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab('hrAttendance'); setHrAttendanceView('SELF'); }, u);
  const link = (profile) => { w.appData.employeeProfiles = [w.appData.employeeProfiles[0], ...(profile ? [profile] : [])]; state.myEmployeeCode = profile?.employeeCode || null; state.leaveRequests = profile?.employeeCode ? [leave] : []; };
  await run.run('Đang đăng nhập, chưa liên kết vẫn dùng được với mã tạm (v33.84); Nhân Sự liên kết xong, mở lại màn là dùng được ngay', async () => {
    await login(NV); await body().waitFor({ state: 'visible' }); await page.waitForFunction(() => DB.myEmployeeCode === 'TK-moi'); assert(!(await notice().isVisible())); await page.waitForFunction(() => document.querySelector('#hacSelfAttendanceBody').rows.length > 20); await shot('1-chua-lien-ket');
    link({ id: 1, employeeCode: 'BL0001', username: 'moi', status: 'ACTIVE' }); await go('dashboard'); await go('hrAttendance');
    await page.waitForFunction(() => DB.myEmployeeCode === 'BL0001'); assert(await body().isVisible()); assert(!(await notice().isVisible()));
    await page.waitForFunction(() => document.querySelector('#hacSelfLeaveRequestBody').textContent.includes('05/01')); await page.waitForFunction(() => document.querySelector('#hacSelfAttendanceBody').rows.length > 20); await shot('2-da-nhan-ho-so');
  });
  await run.run('Đã liên kết thì mở lại màn không tải lại dữ liệu; máy chủ lỗi thì giữ nguyên, không hiện lỗi', async () => {
    const n = await lazy(), a = asked; await go('dashboard'); await go('hrAttendance'); await page.waitForTimeout(400); assertEqual(await lazy(), n); assertEqual(asked, a + 1, 'mỗi lần mở hỏi đúng một lần');
    down = true; await page.evaluate(() => { window.__alerts.length = 0; }); await go('dashboard'); await go('hrAttendance'); await page.waitForTimeout(400); assert(await body().isVisible()); assertEqual(await page.evaluate(() => window.__alerts.join()), ''); down = false;
  });
  await run.run('Bấm lại Của Tôi cũng nhận; hồ sơ thiếu Mã nhân viên báo đúng lý do; chuyển sang siêu thị thì theo ca; gỡ liên kết thì về mã tạm', async () => {
    link({ id: 1, username: 'moi', status: 'ACTIVE' }); await login(NV); await page.waitForFunction(() => document.querySelector('#hacSelfNoProfile').innerText.includes('chưa có Mã nhân viên')); await shot('3-thieu-ma');
    link({ id: 1, employeeCode: 'BL0001', username: 'moi', status: 'ACTIVE' }); state.users = state.users.map(u => (u.username === 'moi' ? { ...u, dept: ST, posType: 'STORE' } : u)); await page.evaluate(() => { window.__nav = []; const f = applyNavVisibility; applyNavVisibility = (x) => { window.__nav.push(x.posType); return f(x); }; }); await page.click('#btnHacViewSelf'); await body().waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#hacSelfWorkModel').textContent.includes('theo ca')); assertEqual(await page.evaluate(() => window.__nav.at(-1)), 'STORE', 'menu vẽ lại theo khối mới'); link(null); await go('dashboard'); await go('hrAttendance'); await page.waitForFunction(() => DB.myEmployeeCode === 'TK-moi'); assert(await body().isVisible());
    const mine = await w.api(NV, 'GET', '/api/attendance-board/me'); assertEqual(JSON.stringify(mine.body), '{"employeeCode":"TK-moi","hasProfile":true,"notLinked":true}'); assertEqual(errors.join(), '');
  });
  await run.run('Đổi người dùng giữa lúc đang hỏi thì người mới vẫn được kiểm; đang ở tab khác thì không vẽ lại tab đó', async () => {
    let free; hold = new Promise(r => { free = r; }); askedBy.length = 0; await login(NV); await login(HR); await page.waitForTimeout(200); assertEqual([...new Set(askedBy)].join(), 'moi,hr'); hold = null; free(); await page.waitForTimeout(500);
    w.appData.employeeProfiles = [{ id: 9, employeeCode: 'BL0019', username: 'hr', status: 'ACTIVE' }]; state.myEmployeeCode = 'BL0019'; await page.evaluate(() => { setHrAttendanceView('MANAGE'); window.__draws = 0; const f = renderHacManageView; renderHacManageView = () => { window.__draws++; return f(); }; });
    await page.evaluate(() => checkHacLink()); assertEqual(await page.evaluate(() => `${DB.myEmployeeCode}|${window.__draws}`), 'BL0019|0'); await page.click('#btnHacViewSelf'); await body().waitFor({ state: 'visible' }); assertEqual(errors.join(), '');
  });
  run.summary?.(); await browser.close(); server.close(); w.server.close(); process.exit(run.failed ? 1 : process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
