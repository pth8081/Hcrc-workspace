// tests/test-attendance-shifts-ui.js — v32.95: màn Mẫu Ca (ca gãy, ca đêm), nhóm Làm Thứ 7, bảng công và form giải trình ca gãy, bấm THẬT
// trên trình duyệt, route Bảng Công THẬT. Đặt SHOT_DIR để lưu ảnh.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const RealDate = Date, NOW = new RealDate(2026, 11, 25, 10, 0).getTime(), offset = NOW - RealDate.now(), PORT = 9876;
const u = (username, name, dept, posType, perms) => ({ username, name, dept, posType, perms, active: true, totpEnabled: true });
const HR = u('hr', 'Nhân Sự', 'Nhân Sự', 'HO', { hrAttendanceManage: true, hrPayrollManage: true }), ST = u('pts', 'Phạm Thị S', 'Siêu thị Sài Đồng', 'STORE', {}), KT = u('kt', 'Vũ Kế Toán', 'Kế Toán', 'HO', {});
const users = [HR, ST, KT];
const employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: `BL020${i + 1}`, username: x.username, status: 'ACTIVE' }));
const attendanceHoConfig = { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 };
const shiftTemplates = [{ id: 1, shiftCode: 'CA1', shiftName: 'Ca Sáng', startTime: '06:30', endTime: '14:00', standardHours: 7, isActive: true }, { id: 2, shiftCode: 'CD', shiftName: 'Ca Đêm', startTime: '22:00', endTime: '06:00', isNightShift: true, standardHours: 8, isActive: true }];
(async () => {
  const state = createMockState({ depts: ['Marketing', 'Kế Toán', 'Nhân Sự', 'IT', 'Mua Hàng'], stores: ['Siêu thị Sài Đồng'], users, employeeProfiles, attendanceHoConfig, shiftTemplates });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.setDefaultTimeout(6000);
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1500, height: 1000 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 2, mobile: false });
  await page.clock.setFixedTime(new RealDate(NOW));
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
  const w = require('./_attendanceBoardWorld')({ appData: { attendanceFlow: { storeLevels: [] }, users, employeeProfiles, stores: ['Siêu thị Sài Đồng'], storeExternalCodes: { 'Siêu thị Sài Đồng': '268' }, hoLocationCodes: { HO: 'HO01' }, attendanceHoConfig, publicHolidays: [], shiftTemplates, attendanceSourceConfig: { enabled: true, passwordEnc: 'x', syncFrom: '2026-12-14' } }, collections: { attendanceRecords: [], leaveRequests: [] } });
  Object.defineProperty(state, '__attendanceBoard', { value: (method, url, body, user) => w.api(user, method, url, body) });
  await w.start();
  const run = createRunner();
  const shot = async (n) => { if (process.env.SHOT_DIR) { await page.evaluate(() => document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren())); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const login = async (user, view) => {
    state.myEmployeeCode = employeeProfiles.find(p => p.username === user.username).employeeCode;
    await page.evaluate(async ([x, v]) => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab('hrAttendance'); setHrAttendanceView(v); }, [user, view]);
    // Máy chủ giả của harness không lưu 2 khoá cấu hình này: ghi vào bộ nhớ, dữ liệu thật do test máy chủ kiểm.
    await page.evaluate(() => { window.syncStorage = async (key) => { window.__saved = { key, value: JSON.parse(JSON.stringify(DB[key])) }; return true; }; });
    await page.waitForTimeout(300);
  };
  const pane = async (t) => { await page.evaluate(l => [...document.querySelectorAll('#hacViewManage button')].find(b => b.offsetParent && b.textContent.includes(l)).click(), t); await page.waitForTimeout(200); };
  const saved = () => page.evaluate(() => window.__saved);
  const text = (s) => page.evaluate(q => document.querySelector(q).innerText, s);

  await run.run('Mẫu Ca: thêm ca gãy chấm 4 lần; ô buổi 2 chỉ hiện khi tick; mở lại đúng dữ liệu; đổi về ca thường thì bỏ buổi 2', async () => {
    await login(HR, 'CONFIG'); await pane('Mẫu Ca'); await page.click('[data-op="openHacShiftTemplateModal"]');
    assert(!(await page.isVisible('#hacStStartTime2')));
    for (const [id, v] of Object.entries({ ShiftCode: 'GAY', ShiftName: 'Ca Gãy', StartTime: '06:00', EndTime: '10:00', StandardHours: '8' })) await page.fill('#hacSt' + id, v);
    await page.check('#hacStIsSplit'); await page.fill('#hacStStartTime2', '16:00'); await page.fill('#hacStEndTime2', '20:00'); await shot('1-mau-ca-gay');
    await page.click('#hacShiftTemplateForm button[type=submit]'); await page.waitForTimeout(200);
    const t = (await saved()).value.at(-1); assertEqual([t.startTime2, t.endTime2, t.punches].join(), '16:00,20:00,4'); w.appData.shiftTemplates.push(t);
    const list = await text('#hacShiftTemplateBody'); assert(list.includes('06:00-10:00, 16:00-20:00') && list.includes('chấm 4 lần') && list.includes('22:00-06:00 (hôm sau)'), list); await shot('2-danh-sach-ca');
    await page.locator('#hacShiftTemplateBody tr', { hasText: 'GAY' }).locator('button', { hasText: 'Sửa' }).click(); assertEqual(await page.inputValue('#hacStEndTime2'), '20:00');
    await page.uncheck('#hacStIsSplit'); await page.click('#hacShiftTemplateForm button[type=submit]'); await page.waitForTimeout(200); const x = (await saved()).value.at(-1); assertEqual(x.startTime2, null);
    await page.locator('#hacShiftTemplateBody tr', { hasText: 'CA1' }).locator('button', { hasText: 'Sửa' }).click(); assert(!(await page.isChecked('#hacStIsSplit')) && !(await page.isVisible('#hacStSplitBox'))); await page.evaluate(() => closeHacShiftTemplateModal());
  });
  await run.run('Làm Thứ 7: thêm nhóm nửa công và nhóm một công cách tuần, sửa, xoá; lưu giờ hành chính không làm mất nhóm', async () => {
    await pane('Giờ Hành Chính'); assert((await text('#hacSaturdayEmpty')).includes('nghỉ thứ 7'));
    await page.click('#hacManagePaneBar >> text=Làm Thứ 7');
    const add = async (o, depts) => { await page.click('[data-op="openHacSaturdayModal"]:not([data-arg0])'); for (const [k, v] of Object.entries(o)) ['Credit', 'Cycle'].includes(k) ? await page.selectOption('#hacSat' + k, v) : await page.fill('#hacSat' + k, v); if (depts) for (const d of depts) await page.check(`#hacSatDepts input[value="${d}"]`); else await page.check('#hacSatAllDepts'); };
    await add({ Name: 'Kế toán, mua hàng: nửa ngày', From: '2026-12-14', StandardDays: '24' }, ['Kế Toán', 'Mua Hàng']); await shot('3-them-nhom-thu-7'); await page.click('#hacSaturdayForm button[type=submit]'); await page.waitForTimeout(150);
    await add({ Name: 'Các phòng còn lại: cả ngày, cách tuần', EndTime: '17:00', Credit: '1', Cycle: 'ALTERNATE', From: '2026-12-14' }); assert(!(await page.isVisible('#hacSatDepts')), 'tick toàn khối thì ẩn danh sách'); await page.click('#hacSaturdayForm button[type=submit]'); await page.waitForTimeout(150);
    const g = (await saved()).value.saturdayGroups; assertEqual(g.length, 2); require('../lib/attendance').cleanSaturdayGroups(g); assertEqual(g[0].credit + g[0].depts.join(), '0.5Kế Toán,Mua Hàng'); w.appData.attendanceHoConfig.saturdayGroups = g;
    assert((await text('#hacSaturdayBody')).includes('Cách tuần')); await shot('4-danh-sach-thu-7');
    await shot('cau-hinh-thu-7'); await page.click('#hacManagePaneBar >> text=Giờ Hành Chính'); await shot('cau-hinh-gio-hanh-chinh'); await page.click('#hacViewManage form[data-op-submit="submitHacHoConfig"] button[type=submit]'); await page.waitForTimeout(150); assertEqual((await saved()).value.saturdayGroups.length, 2, 'lưu giờ hành chính');
    await page.click('#hacManagePaneBar >> text=Làm Thứ 7');
    await page.click('#hacSaturdayBody tr:has-text("Kế toán") button:has-text("Sửa")'); assertEqual(await page.inputValue('#hacSatStandardDays'), '24'); assertEqual(await page.locator('#hacSatDepts input:checked').count(), 2); await page.evaluate(() => closeHacSaturdayModal());
    await page.click('#hacSaturdayBody tr:has-text("Các phòng") button:has-text("Xoá")'); await page.waitForTimeout(150); assertEqual((await saved()).value.saturdayGroups.length, 1);
  });
  await run.run('Bảng công nhân viên siêu thị: ca đêm, ca gãy hiện đúng; giải trình ca gãy có 4 ô giờ điền sẵn, ca đêm 2 ô', async () => {
    const splitId = w.appData.shiftTemplates.at(-1).id; w.collections.shiftRoster = [['21', 2], ['23', splitId], ['24', splitId]].map(([d, t], i) => ({ id: i + 1, employeeCode: 'BL0202', workDate: `2026-12-${d}`, shiftTemplateId: t, status: 'SCHEDULED' }));
    ['21 21:52', '22 06:04', '23 05:55', '23 10:03', '23 15:57', '23 20:02', '24 05:58', '24 10:01', '24 15:55'].forEach(a => w.punches.push({ code: 'BL0202', store: '268', at: `2026-12-${a}:00` }));
    for (const d of ['17', '18', '21', '22', '23', '24']) w.punches.push({ code: 'BL0203', store: 'HO01', at: `2026-12-${d} 07:55:00` }, { code: 'BL0203', store: 'HO01', at: `2026-12-${d} 17:35:00` });
    w.punches.push({ code: 'BL0203', store: 'HO01', at: '2026-12-19 08:12:00' }, { code: 'BL0203', store: 'HO01', at: '2026-12-19 12:03:00' }); await w.sync();
    await login(ST, 'SELF'); await page.waitForSelector('#hacSelfAttendanceBody tr'); const t = await text('#hacSelfAttendanceBody');
    for (const x of ['06:04 (hôm sau)', '05:55, 15:57', '10:03, 20:02', 'Thiếu giờ về buổi 2']) assert(t.includes(x), x + ' ← ' + t); await shot('5-bang-cong-sieu-thi');
    const at = '#hacSelfAttendanceBody tr[data-day="2026-12-24"]'; assertEqual((await Promise.all(['In', 'Out', 'In2', 'Out2'].map(k => page.inputValue(`${at} input[data-arg1=time${k}]`)))).join(), '05:58,10:01,15:55,');
    await page.fill(`${at} input[type=text]`, 'Quên chấm lúc về'); await page.press(`${at} input[type=text]`, 'Tab'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('cả hai buổi'), at); assertEqual(w.drafts.map.size, 0, 'thiếu giờ về buổi 2 thì chưa lưu');
    await page.fill(`${at} input[data-arg1=timeOut2]`, '20:05'); await shot('6-giai-trinh-ca-gay'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Đã điền, chưa gửi'), at); assertEqual([...w.drafts.map.values()].map(x => [x.timeIn, x.timeOut, x.timeIn2, x.timeOut2].join()).join(), '05:58,10:01,15:55,20:05');
  });
  await run.run('Bảng công nhân viên văn phòng: thứ 7 có trong bảng, xét đi muộn', async () => {
    await login(KT, 'SELF'); await page.waitForSelector('#hacSelfAttendanceBody tr'); const r = await page.locator('#hacSelfAttendanceBody tr', { hasText: '19/12/2026' }).innerText(); assert(r.includes('T7') && r.includes('Thứ 7 (0,5 công)') && r.includes('12 phút') && r.includes('Đi muộn'), r); await shot('7-bang-cong-van-phong');
  });
  await run.run('Không có lỗi JavaScript', async () => assertEqual(pageErrors.join('|'), ''));
  w.server.close(); await browser.close(); server.close(); run.summary(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
