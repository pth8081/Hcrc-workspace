// tests/test-pane-bar-short-ui.js — hàng tab con (PANE_GROUPS, core.js) ở VPP → Báo Cáo, Phân Ca, Đào Tạo → Dashboard
// và Báo Cáo Định Kỳ → Kỳ Báo Cáo (v32.75). Đặt SHOT_DIR để lưu ảnh, SHOT_WIDTH để đổi bề ngang.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8995, SHOT = process.env.SHOT_DIR, WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const HC = 'Phòng Hành Chính', A = 'ST Sài Đồng';
const AD = { id: 1, username: 'ad', name: 'Quản Trị', dept: HC, active: true, totpEnabled: true, email: 'ad@x.vn', perms: { admin: true } };
const DUYET = { ...AD, id: 2, username: 'gd', name: 'Giám Đốc Siêu Thị', dept: A, posType: 'STORE', jobTitle: 'Giám đốc siêu thị', perms: { moduleAccess: { hrAttendanceRosterTab: false } } };
const item = (name, qty) => ({ catalogId: name === 'Bút bi' ? 1 : 2, name, unit: 'Cái', price: 5000, qty, amount: 5000 * qty });
const reg = (id, dept, status, items) => ({ id, code: `VPP-${id}`, periodId: 1, dept, creator: 'ad', creatorName: 'Quản Trị', status, items, totalAmount: items.reduce((s, i) => s + i.amount, 0), createdAt: '08:00:00 10/12/2026', history: [] });
const state = createMockState({
  depts: [HC, 'Phòng CNTT', A], stores: [A], users: [AD, DUYET],
  vppPeriods: [{ id: 1, name: 'VPP tháng 12/2026', startTime: '2026-12-01T00:00:00Z', endTime: '2026-12-31T00:00:00Z', deptBudgets: {}, items: [] }],
  vppRegistrations: [reg(1, HC, 'APPROVED', [item('Bút bi', 20)]), reg(2, 'Phòng CNTT', 'PENDING', [item('Bút bi', 10), item('Giấy A4', 5)])],
  shiftTemplates: [{ id: 1, shiftCode: 'CA1', name: 'Ca sáng', startTime: '07:00', endTime: '15:00', active: true }],
  shiftRoster: [{ id: 1, employeeCode: 'BL2625', workDate: '2026-12-24', shiftTemplateId: 1, storeCode: A, status: 'PLANNED' }],
  shiftSwapRequests: [{ id: 1, requesterRosterId: 1, requesterEmployeeCode: 'BL2625', targetEmployeeCode: 'BL3905', reason: 'Bận việc gia đình', status: 'PENDING' }],
  reportPeriods: [{ id: 1, name: 'Báo cáo tuần 51', endTime: '2026-12-20T10:00:00Z', deptScope: { all: true, depts: [] }, creator: 'ad', createdAt: '08:00:00 14/12/2026' }]
});

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  const open = async (user, tab, fn, arg) => {
    await page.evaluate(async ([u, t, f, a]) => {
      window.__resetCapture(); localStorage.removeItem('hws_panes'); paneRemembered = null;
      Object.values(PANE_GROUPS).forEach(g => { g.current = null; });
      await proceedAfterAuth(u); await switchTab(t); await window[f](a);
    }, [user, tab, fn, arg]);
    await page.waitForTimeout(250);
  };
  const bar = id => page.$$eval(`#${id} button`, bs => bs.map(b => b.dataset.arg1 + (b.getAttribute('aria-current') ? '*' : '')).join(' '));
  const go = (group, k) => page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${k}"]`);
  const vis = sel => page.$eval(sel, e => !!e.offsetParent);
  const shot = async (sel, name) => { if (!SHOT) return; await page.evaluate(() => { document.getElementById('approvalToastContainer')?.replaceChildren(); window.scrollTo(0, 0); }); await page.locator(sel).screenshot({ path: `${SHOT}/${name}.png` }); };
  try {
    await run.run('VPP Báo Cáo: theo phòng ban / theo mặt hàng, ô chọn kỳ và nút xuất dùng chung', async () => {
      await open(AD, 'vpp', 'setVppSubTab', 'REPORTS');
      assertEqual(await bar('vppReportPaneBar'), 'DEPT* ITEM', 'tab con');
      assert(await vis('#vppReportByDeptBody') && !await vis('#vppReportByItemBody'), 'phòng ban');
      await shot('#vppSubReports', '1-vpp-1-phong-ban');
      await go('vppReport', 'ITEM');
      assert(!await vis('#vppReportByDeptBody') && await vis('#vppReportByItemBody') && await vis('#vppReportPeriodSelect'), 'mặt hàng');
      await shot('#vppSubReports', '1-vpp-2-mat-hang');
    });
    await run.run('Phân Ca: nhãn có số yêu cầu chờ, cập nhật khi hết việc', async () => {
      await open(AD, 'hrAttendance', 'setHrAttendanceView', 'ROSTER');
      assertEqual(await bar('hacRosterPaneBar'), 'ROSTER* SWAP', 'tab con');
      assertEqual((await page.textContent('#hacRosterPaneBar [data-arg1="SWAP"]')).replace(/\D/g, ''), '1', 'số chờ');
      await shot('#hacViewRoster', '2-phan-ca-1-lich');
      await go('hrRoster', 'SWAP'); assert(await vis('#hacSwapBody') && !await vis('#hacRosterGrid'), 'đổi ca');
      await shot('#hacViewRoster', '2-phan-ca-2-doi-ca');
      await page.evaluate(() => { DB.myEmployeeCode = 'BL2625'; renderHacRosterView(); });
      assertEqual((await page.textContent('#hacRosterPaneBar [data-arg1="SWAP"]')).replace(/\D/g, ''), '', 'không đếm đơn của chính mình');
      await page.evaluate(() => { DB.myEmployeeCode = ''; DB.shiftSwapRequests[0].status = 'APPROVED'; renderHacRosterView(); });
      assertEqual(await bar('hacRosterPaneBar'), 'ROSTER SWAP*', 'giữ tab con đang xem');
      assertEqual((await page.textContent('#hacRosterPaneBar [data-arg1="SWAP"]')).replace(/\D/g, ''), '', 'hết số chờ');
    });
    await run.run('Phân Ca: người chỉ duyệt đổi ca thấy thẳng yêu cầu, không có hàng tab con', async () => {
      await open(DUYET, 'hrAttendance', 'setHrAttendanceView', 'ROSTER'); await page.evaluate(() => { DB.myAttendanceApprover = true; renderHrAttendanceModule(); setHrAttendanceView('ROSTER'); }); await page.waitForTimeout(150); // máy chủ trả cờ này cho người có tên trong Quy Trình Duyệt
      assert(!await vis('#hacRosterPaneBar') && await vis('#hacSwapApproveWrap') && !await vis('#hacRosterManageWrap'), 'chỉ 1 khối');
    });
    await run.run('Đào Tạo Dashboard: theo tháng / theo năm', async () => {
      await open(AD, 'internal', 'setInternalSubTab', 'TRAINING');
      await page.evaluate(() => setTrainingLmsTab('DASHBOARD')); await page.waitForTimeout(150);
      assertEqual(await bar('trainingPaneBar'), 'DASH_MONTH* DASH_YEAR', 'tab con');
      await shot('#internalTrainingLmsSection', '3-dao-tao-1-thang');
      await go('training', 'DASH_YEAR'); assert(await vis('#trainingTopScoresBody') && !await vis('#trainingDashboardMonthCards'), 'năm');
      await shot('#internalTrainingLmsSection', '3-dao-tao-2-nam');
      await page.evaluate(() => setTrainingLmsTab('CLASSES'));
      assert(!(await bar('trainingPaneBar')).includes('DASH'), 'tab khác không có tab con này');
    });
    await run.run('Kỳ Báo Cáo: mở vào danh sách, tạo thật xong về danh sách', async () => {
      await open(AD, 'periodicReport', 'setPeriodicReportSubTab', 'PERIODS');
      assertEqual(await bar('prPeriodsPaneBar'), 'LIST* FORM', 'tab con');
      assert(await vis('#prPeriodsTableBody') && !await vis('#prPeriodName'), 'danh sách trước');
      await shot('#prSubPeriods', '4-ky-bao-cao-1-danh-sach');
      await go('reportPeriods', 'FORM');
      await shot('#prSubPeriods', '4-ky-bao-cao-2-tao-moi');
      await page.fill('#prPeriodName', 'Báo cáo tuần 52');
      await go('reportPeriods', 'LIST'); await go('reportPeriods', 'FORM');
      assertEqual(await page.inputValue('#prPeriodName'), 'Báo cáo tuần 52', 'giữ nội dung đang gõ');
      await page.click('#btnPRSubEntry'); await page.click('#btnPRSubPeriods');
      assertEqual(await bar('prPeriodsPaneBar'), 'LIST* FORM', 'rời tab rồi quay lại: về danh sách');
      await go('reportPeriods', 'FORM');
      await page.click('#prSubPeriods form button[type="submit"]');
      assertEqual(await bar('prPeriodsPaneBar'), 'LIST FORM*', 'thiếu hạn chót: vẫn ở form');
      await page.fill('#prPeriodEndTime', '2030-01-01T10:00'); await page.check('#prPeriodDeptAll');
      await page.click('#prSubPeriods form button[type="submit"]');
      await page.waitForFunction(() => document.getElementById('prPeriodsTableBody').textContent.includes('Báo cáo tuần 52'));
      assertEqual(await bar('prPeriodsPaneBar'), 'LIST* FORM', 'về danh sách');
    });
    await run.run('Không lỗi JS, không tràn ngang', async () => {
      assertEqual(errs.join(' | '), '', 'pageerror');
      if (WIDTH >= 1000) assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'tràn ngang');
    });
  } finally { await browser.close(); server.close(); }
  process.exit((run.summary() || {}).failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
