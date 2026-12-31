// tests/test-pane-bar-modules-ui.js — hàng tab con (PANE_GROUPS, core.js) ở Cài Đặt Giá Bán Buôn, Công & Phép,
// Báo Cáo Đăng Ký Xe và Báo Cáo Checklist (v32.67). Đặt SHOT_DIR để lưu ảnh.
// Chạy: node tests/test-pane-bar-modules-ui.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8997, SHOT = process.env.SHOT_DIR, WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const A = 'ST Sài Đồng', B = 'ST Phố Nối';
const AD = { username: 'ad', name: 'Quản Trị', dept: 'Phòng CNTT', perms: { admin: true }, active: true, totpEnabled: true, email: 'ad@x.vn' };
const IT = { ...AD, username: 'it', name: 'Nhân Viên IT', email: 'it@x.vn', perms: { itSupportPriceWriteDsmart: true } };
const car = (id, dept, driver) => ({ id, code: `XE-${id}`, dept, creator: 'ad', status: 'APPROVED', driver, startTime: '2026-12-10T08:00', endTime: '2026-12-10T10:00', createdAt: '08:00:00 09/12/2026', estimatedKm: 20 });
const state = createMockState({
  depts: ['Phòng CNTT', A, B], stores: [A, B], users: [AD, IT],
  carRegs: [car(1, A, 'Lái xe 1'), car(2, B, 'Lái xe 2')],
  shiftTemplates: [{ id: 1, code: 'CA1', name: 'Ca sáng', startTime: '07:00', endTime: '15:00', standardHours: 8, active: true }],
  publicHolidays: [{ id: 1, date: '2027-01-01', name: 'Tết Dương lịch' }],
  leaveBalances: [{ id: 1, employeeCode: 'BL1', year: 2026, totalDays: 12, usedDays: 3 }],
  checklistTemplates: [{ id: 1, templateName: 'Mở cửa hằng ngày', templateKind: 'QA', checklistType: 'STORE_SELF', status: 'ACTIVE', sections: [] }],
  checklistSubmissions: [{ id: 1, templateId: 1, templateName: 'Mở cửa hằng ngày', checklistType: 'STORE_SELF', storeCode: A, status: 'SUBMITTED', submittedAt: '08:00:00 20/12/2026', submittedByName: 'NV', scorePercent: 90, isPassed: true, passedCount: 9, answeredCount: 10, totalVisibleCount: 10, answers: [] }]
});

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  const login = (user, tab, fn, arg) => page.evaluate(async ([x, t, f, a]) => { window.__resetCapture(); localStorage.removeItem('hws_panes'); paneRemembered = null; Object.values(PANE_GROUPS).forEach(g => { g.current = null; }); await proceedAfterAuth(x); await switchTab(t); if (f) await window[f](a); }, [user, tab, fn, arg]);
  const shot = async (barId, name) => { if (!SHOT) return; await page.evaluate(() => document.getElementById('approvalToastContainer')?.replaceChildren()); await (await page.evaluateHandle(id => document.getElementById(id).parentElement, barId)).screenshot({ path: `${SHOT}/${name}.png` }); };
  const bar = id => page.$$eval(`#${id} button`, bs => bs.map(b => b.dataset.arg1 + (b.getAttribute('aria-current') ? '*' : '')).join(' '));
  const shown = root => page.$$eval(`#${root} [data-pane]`, els => [...new Set(els.filter(e => e.offsetParent).map(e => e.dataset.pane))].join(' '));
  // Bấm lần lượt mọi tab con: mỗi lần chỉ hiện đúng 1 khối, và mọi khối đều có tab con dẫn tới.
  const walk = async (group, barId, root, keys, name) => {
    assertEqual(await bar(barId), keys.map((k, i) => k + (i ? '' : '*')).join(' '), 'hàng tab con');
    for (const k of keys) {
      await page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${k}"]`);
      assertEqual(await shown(root), k, `chỉ hiện khối ${k}`);
      await shot(barId, `${name}-${k}`);
    }
    await page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${keys[0]}"]`);
  };
  try {
    await run.run('Cài Đặt Giá Bán Buôn: 5 tab con, nút quản trị vẫn mở khối riêng ở mọi tab con', async () => {
      await login(AD, 'itSupport', 'setItSupportSubTab', 'DSMARTPRICE');
      await walk('dsmartPrice', 'dsmartPricePaneBar', 'itSubDsmartPrice', ['ADD', 'SCHEDULED', 'MANAGED', 'HISTORY', 'REPORT'], '1-gia');
      await page.click('[data-op="setPane"][data-arg1="HISTORY"]');
      await page.click('#btnDsmartRetryQueueToggle');
      assert(await page.isVisible('#dsmartRetryQueueSection'), 'khối Hàng Đợi mở được');
      await page.click('#btnItSubTicket');
      assert(!(await page.isVisible('#dsmartPricePaneBar')), 'tab khác không có hàng tab con này');
    });
    await run.run('Bấm "Dùng Lại" ở Lịch Sử thì tự sang Quản Lý Giá và thấy form', async () => {
      await login(AD, 'itSupport', 'setItSupportSubTab', 'DSMARTPRICE');
      await page.click('[data-op="setPane"][data-arg1="HISTORY"]');
      await page.evaluate(() => {
        _dsmartPriceEntries = [{ id: 7, custId: '240000000001', skuId: '2900022700', price: 38200, status: 'DELETED' }];
        document.getElementById('dsmartPriceHistoryBody').innerHTML = '<tr><td><button id="tReuse" type="button" data-op="startDsmartPriceReuse" data-arg0="7">x</button></td></tr>';
      });
      await page.click('#tReuse');
      assertEqual(await shown('itSubDsmartPrice'), 'MANAGED');
      assert(await page.evaluate(() => document.getElementById('dsmartPriceReuseForm').offsetHeight > 0), 'form hiện ra');
    });
    await run.run('IT chỉ có quyền ghi giá: đủ tab con, không thấy nút quản trị', async () => {
      await login(IT, 'itSupport', 'setItSupportSubTab', 'DSMARTPRICE');
      assertEqual(await bar('dsmartPricePaneBar'), 'ADD* SCHEDULED MANAGED HISTORY REPORT');
      assert(!(await page.isVisible('#btnDsmartStoreConnToggle')) && !(await page.isVisible('#btnDsmartRetryQueueToggle')));
    });
    await run.run('Công & Phép: Quản Lý có đủ tab con, Cấu Hình có đủ tab con, Báo Cáo có 4 tab con, nút tab lớn sáng đúng', async () => {
      await login(AD, 'hrAttendance', 'setHrAttendanceView', 'MANAGE');
      await walk('hrAttendance', 'hacManagePaneBar', 'hacViewManage', ['ATTENDANCE', 'OTSETTLE', 'ABSENCE', 'LEAVEREQ', 'LEAVE', 'OTCOMP', 'PUNCH', 'SELFEDIT'], '2-cong');
      await page.click('#btnHacViewConfig');
      await walk('hrAttendance', 'hacManagePaneBar', 'hacViewManage', ['HOURS', 'HOASSIGN', 'FLEX', 'SATURDAY', 'HOLIDAYS', 'SHIFT', 'POLICY', 'LEAVETYPE', 'FLOW', 'OTCONFIG', 'DEVICE'], '2-cauhinh');
      assertEqual(await page.$$eval('[data-op="setHrAttendanceView"].bg-teal-600', l => l.map(b => b.id).join()), 'btnHacViewConfig');
      await page.click('#btnHacViewReport');
      for (const [k, only] of [['SUMMARY', '#hacRpBody'], ['UNIT', '#hacRpUnitBody'], ['REQUESTS', '#hacRqBody'], ['WORK', '#hacRwBody']]) { await page.click(`[data-op="setPane"][data-arg0="hrReport"][data-arg1="${k}"]`); assertEqual(await page.$$eval('#hacRpBody, #hacRpUnitBody, #hacRqBody, #hacRwBody', l => l.filter(b => b.closest('[data-pane]').style.display !== 'none').map(b => '#' + b.id).join()), only); }
    });
    await run.run('Đăng Ký Xe: Báo Cáo có 4 tab con, bộ lọc và thẻ tổng luôn hiện', async () => {
      await login(AD, 'car', 'setCarSubTab', 'REPORT');
      await walk('carReport', 'carReportPaneBar', 'carSubReport', ['USAGE', 'TREND', 'GROUP', 'REVIEW'], '3-xe');
      await page.click('[data-op="setPane"][data-arg1="GROUP"]');
      assert(await page.isVisible('#carReportFromDate') && await page.isVisible('#carReportSummaryCards'));
      await page.fill('#carReportFromDate', '2026-12-01');
      assertEqual(await shown('carSubReport'), 'GROUP', 'đổi bộ lọc không nhảy tab con');
    });
    await run.run('Checklist: 2 báo cáo có tab con riêng, lọc xong giữ nguyên tab con', async () => {
      await login(AD, 'checklist', 'setChecklistSubTab', 'REPORT');
      await walk('checklistReport', 'checklistReportPaneBar', 'checklistReportGeneralPanel', ['OVERVIEW', 'MISSING', 'TOP', 'LIST', 'EXPORT'], '4-checklist');
      await page.click('[data-op="setPane"][data-arg1="LIST"]');
      await page.click('[data-op="applyChecklistReportFilter"]');
      assertEqual(await shown('checklistReportGeneralPanel'), 'LIST');
      await page.click('#btnChecklistReportSubVsattp');
      await walk('checklistVsattp', 'checklistVsattpPaneBar', 'checklistReportVsattpPanel', ['OVERVIEW', 'MISSING', 'TOP', 'VIOLATION', 'LIST'], '5-vsattp');
      await page.click('#btnChecklistReportSubGeneral');
      assertEqual(await shown('checklistReportGeneralPanel'), 'LIST', 'quay lại đúng tab con đã nhớ');
    });
    await run.run('Mọi khối data-pane đều có tab con dẫn tới, không tràn ngang, không lỗi JS', async () => {
      const orphan = await page.evaluate(() => ['dsmartPrice', 'hrAttendance', 'carReport', 'checklistReport', 'checklistVsattp'].flatMap(n => {
        const g = PANE_GROUPS[n], keys = Object.values(g.panes).flat().map(([k]) => k);
        return [...document.getElementById(g.rootId).querySelectorAll('[data-pane]')].map(e => e.dataset.pane).filter(k => !keys.includes(k));
      }));
      assertEqual(orphan.length, 0, orphan.join());
      assert(await page.evaluate(() => { const b = document.getElementById('checklistReportPaneBar'); return b.scrollWidth <= b.clientWidth + 1; }), 'hàng tab con không tràn');
      assertEqual(errs.length, 0, errs.join(' | '));
    });
  } finally { await browser.close(); server.close(); }
  const { failed } = run.summary() || {};
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
