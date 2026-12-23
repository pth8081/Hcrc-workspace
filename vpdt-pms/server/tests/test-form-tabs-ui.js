// tests/test-form-tabs-ui.js — v32.72: 16 màn "form trên danh sách" tách tab con Danh Sách / Tạo Mới (FORM_PANES, core.js).
// SHOT_DIR/SHOT_WIDTH (tuỳ chọn): chụp ảnh demo.
'use strict';
const path = require('path');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const D = 'Phòng Hành Chính';
const ADMIN = { username: 'admin', name: 'Quản Trị', dept: D, perms: { admin: true, hrOnboardingManage: true, hrOffboardingManage: true }, active: true, totpEnabled: true, email: 'a@b.vn' };
const VIEWER = { username: 'xem', name: 'Người Xem', dept: D, perms: { docView: { all: true, depts: [] }, licenseView: { all: true, depts: [] }, hrOnboardingManage: true }, active: true, totpEnabled: true };
const SCREENS = [
  ['contract', 'contractManageFormWrap', 'closeContractManageForm', 'paginationContainer_contract', '#contractForm textarea'],
  ['minutes', 'minutesForm', 'closeMinutesForm', 'paginationContainer_minutes', '#minutesLocation'],
  ['car', 'carForm', 'closeCarForm', 'paginationContainer_car', '#carForm textarea'],
  ['office', 'officeForm', 'closeOfficeForm', 'paginationContainer_office', '#officeForm textarea'],
  ['submission', 'submissionFormWrap', 'closeSubmissionForm', 'paginationContainer_sub', '#submissionForm textarea'],
  ['meeting', 'meetingForm', 'closeMeetingForm', 'paginationContainer_meeting', '#meetingForm textarea'],
  ['doc', 'uploadBox', 'closeUploadBox', 'paginationContainer_doc', '#docForm textarea'],
  ['itTicket', 'itTicketCreateForm', 'closeItTicketForm', 'paginationContainer_itTicket', '#itTicketCreateForm textarea', 'itSupport', () => setItSupportSubTab('TICKET')],
  ['itRenewal', 'itRenewalCreateForm', 'closeItRenewalForm', 'paginationContainer_itRenewal', '#itRenewalCreateForm textarea', 'itSupport', () => setItSupportSubTab('RENEWAL')],
  ['opOrder', 'operationOrderForm', 'closeOperationOrderForm', 'paginationContainer_operationOrder', '#operationOrderForm textarea', 'vanHanh', () => { setVanHanhSubTab('ORDERS'); setOperationOrderSubTab('STORE'); }],
  ['opStoreOpen', 'operationStoreOpenForm', 'closeOperationStoreOpenForm', 'paginationContainer_operationStoreOpen', '#vsoNote', 'vanHanh', () => { setVanHanhSubTab('STORE'); setOperationStoreSubTab('OPEN'); }],
  ['opRepair', 'operationRepairForm', 'closeOperationRepairForm', 'paginationContainer_operationRepair', '#operationRepairForm textarea', 'vanHanh', () => { setVanHanhSubTab('STORE'); setOperationStoreSubTab('REPAIR'); }],
  ['itPriceWholesale', 'itPriceCreateForm', 'closeItPriceCreateForm', 'paginationContainer_vanHanhItPrice', '#itPriceCreateForm textarea', 'vanHanh', () => setVanHanhSubTab('ITPRICE')],
  ['itPriceRetail', 'mhItPriceCreateForm', 'closeMhItPriceCreateForm', 'paginationContainer_mhItPrice', '#mhItPriceCreateForm textarea', 'muaHang', () => setPurchasingSubTab('ITPRICE')],
  ['license', 'licenseUploadBox', 'closeLicenseUploadBox', 'paginationContainer_license', '#licenseForm input[placeholder="Tên Công Ty Chủ Quản"]']
];
(async () => {
  const state = createMockState({ depts: [D, 'Phòng Kế Toán'], stores: ['Siêu thị Số 1'], users: [ADMIN, VIEWER] });
  const PORT = 8957;
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.on('dialog', d => d.accept().catch(() => {}));
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.stack || e)));
  await page.setViewportSize({ width: Number(process.env.SHOT_WIDTH) || 1300, height: 900 });
  const run = createRunner();
  const login = (u) => page.evaluate(async (x) => { window.alert = () => {}; await proceedAfterAuth(x); }, u);
  const open = async (t) => {
    const s = SCREENS.find(x => x[0] === t) || [];
    await page.evaluate((x) => switchTab(x), s[5] || t);
    if (s[6]) { await page.waitForTimeout(150); await page.evaluate(s[6]); }
    await page.waitForFunction((x) => !!document.querySelector(`[data-form-tabs="${x}"]`), t); await page.waitForTimeout(150); };
  const tab = (t, k) => page.click(`[data-form-tabs="${t}"] [data-arg1="${k}"]`);
  const active = (t) => page.evaluate((x) => { const b = document.querySelector(`[data-form-tabs="${x}"]`); return b.offsetParent ? b.querySelector('[aria-current]')?.dataset.arg1 : null; }, t);
  const vis = (id) => page.evaluate((x) => { const e = document.getElementById(x); return !!(e && e.offsetParent); }, id);
  const shot = async (t, n) => { if (process.env.SHOT_DIR) await page.locator(`#${(SCREENS.find(x => x[0] === t) || [])[5] || t}Section`).screenshot({ path: path.join(process.env.SHOT_DIR, `${t}-${n}.png`) }); };
  try {
    await login(ADMIN);
    for (const [t, form, close, list, field] of SCREENS) {
      await run.run(`${t}: Danh Sách trước, Tạo Mới chỉ hiện form, giữ nội dung nhập dở, đóng form về Danh Sách`, async () => {
        await open(t);
        assertEqual(await active(t), 'LIST'); assert(await vis(list), 'thấy danh sách'); assertEqual(await vis(form), false);
        await shot(t, '1-danh-sach');
        await tab(t, 'FORM');
        await page.waitForTimeout(80);
        assertEqual(await active(t), 'FORM'); assert(await vis(form), 'thấy form'); assertEqual(await vis(list), false, 'ẩn danh sách');
        await shot(t, '2-tao-moi');
        const f = page.locator(field).first();
        await f.fill('đang nhập dở');
        await tab(t, 'LIST');
        assert(await vis(list) && !(await vis(form)), 'về danh sách');
        await tab(t, 'FORM');
        assertEqual(await f.inputValue(), 'đang nhập dở', 'còn nội dung');
      });
      await run.run(`${t}: rời module quay lại thấy Danh Sách; module tự đóng form thì về Danh Sách`, async () => {
        await page.evaluate(() => switchTab('dashboard'));
        await open(t);
        if (t !== 'minutes') assertEqual(await active(t), 'LIST');
        await tab(t, 'FORM');
        await page.evaluate((c) => window[c](), close);
        await page.waitForTimeout(50);
        assertEqual(await active(t), 'LIST'); assert(await vis(list), 'thấy danh sách');
      });
    }
    await run.run('Mở form bằng code (Sửa hồ sơ) tự sang tab form, ghi "Đang Sửa"', async () => {
      await open('meeting');
      await page.evaluate(() => { editingMeetingId = 5; document.getElementById('meetingEditingBanner').classList.remove('hidden'); openMeetingForm(); });
      await page.waitForTimeout(50);
      assertEqual(await active('meeting'), 'FORM');
      assert((await page.innerText('[data-form-tabs="meeting"]')).includes('Đang Sửa'), 'nhãn Đang Sửa');
      await tab('meeting', 'LIST');
      assert((await page.innerText('[data-form-tabs="meeting"]')).includes('Đang Sửa'), 'đang cất bản sửa dở vẫn ghi Đang Sửa');
      assertEqual(await vis('meetingEditingBanner'), false, 'dòng báo đang sửa không hiện ở Danh Sách');
      await tab('meeting', 'FORM');
      await page.click('[data-op="cancelEditMeeting"]'); await page.waitForTimeout(50);
      assert(!(await page.innerText('[data-form-tabs="meeting"]')).includes('Đang Sửa'), 'Huỷ Sửa xong hết nhãn');
      await page.evaluate(() => closeMeetingForm());
      await page.waitForTimeout(50);
      assert(!(await page.innerText('[data-form-tabs="meeting"]')).includes('Đang Sửa'), 'hết sửa');
    });
    await run.run('Tải nền xong (sau F5) không đóng form đang gõ; đổi Mua Bán/Sửa Chữa thì về Danh Sách', async () => {
      await open('car'); await tab('car', 'FORM');
      await page.evaluate(() => switchTab('car', true)); await page.waitForTimeout(150);
      assertEqual(await active('car'), 'FORM');
      await open('office'); await tab('office', 'FORM');
      await page.evaluate(() => setOfficeSubTab('SUA_CHUA')); await page.waitForTimeout(80);
      assertEqual(await active('office'), 'LIST'); await page.evaluate(() => setOfficeSubTab('MUA_BAN'));
      await open('opOrder'); await tab('opOrder', 'FORM');
      await page.evaluate(() => setOperationOrderSubTab('HO')); await page.waitForTimeout(80);
      assertEqual(await active('opOrder'), 'LIST'); await page.evaluate(() => setOperationOrderSubTab('STORE'));
    });
    await run.run('Biên Bản: người chỉ sửa được (không có quyền tạo) vẫn quay lại được bản sửa dở', async () => {
      await open('minutes');
      await page.evaluate(() => { document.getElementById('btnMinutesFormNew').classList.add('hidden'); editingMinutesId = 9; document.getElementById('minutesCancelEditBtn').classList.remove('hidden'); openMinutesForm(); });
      await page.waitForTimeout(50); await tab('minutes', 'LIST'); await page.waitForTimeout(50);
      await tab('minutes', 'FORM');
      assert(await vis('minutesForm'), 'mở lại được'); await page.evaluate(() => { closeMinutesForm(); document.getElementById('btnMinutesFormNew').classList.remove('hidden'); });
    });
    await run.run('Bấm Tạo Mới khi module chưa nạp xong thì chờ nạp rồi mở', async () => {
      await open('car');
      await page.evaluate(() => {
        const fn = window.openCarForm, load = loadTabModuleGroups; window.openCarForm = undefined;
        loadTabModuleGroups = async () => { window.openCarForm = fn; loadTabModuleGroups = load; };
      });
      await tab('car', 'FORM'); await page.waitForTimeout(80);
      assertEqual(await active('car'), 'FORM');
    });
    await run.run('Bấm ô thống kê khi đang ở Tạo Mới thì về Danh Sách', async () => {
      await open('car'); await tab('car', 'FORM');
      await page.locator('#carDashboardCards [data-op]').nth(1).click();
      await page.waitForTimeout(80);
      assertEqual(await active('car'), 'LIST'); assert(await vis('paginationContainer_car'));
    });
    await run.run('Tài Liệu: tab Tài Liệu Phát Hành', async () => {
      await open('doc'); await tab('doc', 'HUB');
      assert(await vis('publishedDocsHubWrap') && !(await vis('paginationContainer_doc')) && !(await vis('uploadBox')));
      await shot('doc', '3-phat-hanh');
      await tab('doc', 'LIST');
      assertEqual(await vis('publishedDocsHubWrap'), false);
    });
    await run.run('Onboarding/Offboarding: 3 tab, đổi qua lại giữ nội dung', async () => {
      await open('hrLifecycle'); await page.evaluate(() => setHrLifecycleView('LIST')); await page.waitForTimeout(100);
      await shot('hrLifecycle', '1-danh-sach');
      await tab('hrLifecycle', 'ONBOARDING'); await page.waitForTimeout(200);
      await page.locator('#hrpOnboardingForm input[placeholder="Nguyễn Văn A"]').first().fill('Trần A');
      await shot('hrLifecycle', '2-onboarding');
      await tab('hrLifecycle', 'OFFBOARDING'); await page.waitForTimeout(150);
      assert(await vis('hrpCreateOffboardWrap') && !(await vis('hrpCreateOnboardWrap')) && !(await vis('hrpListContainer')));
      await shot('hrLifecycle', '3-offboarding');
      await tab('hrLifecycle', 'ONBOARDING');
      assertEqual(await page.locator('#hrpOnboardingForm input[placeholder="Nguyễn Văn A"]').first().inputValue(), 'Trần A');
      await page.evaluate(() => hideHrCreateForms()); await page.waitForTimeout(50);
      assertEqual(await active('hrLifecycle'), 'LIST');
    });
    await run.run('Người khác đăng nhập: không thấy tab không có quyền, không lộ bản nhập dở', async () => {
      await login(VIEWER);
      await open('license');
      assertEqual(await active('license'), null, 'chỉ còn danh sách nên không có hàng tab'); assert(await vis('paginationContainer_license'));
      await open('hrLifecycle'); await page.waitForTimeout(100);
      const keys = await page.$$eval('[data-form-tabs="hrLifecycle"] button', b => b.map(x => x.dataset.arg1).join());
      assertEqual(keys, 'LIST,ONBOARDING');
    });
    await run.run('Không có lỗi JS', async () => assertEqual(errors.join('\n'), ''));
  } finally { await browser.close(); server.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
