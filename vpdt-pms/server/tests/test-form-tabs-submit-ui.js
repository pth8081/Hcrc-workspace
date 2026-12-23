// tests/test-form-tabs-submit-ui.js — v32.72: gửi hồ sơ thành công thì form tự đóng, về tab Danh Sách.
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
const SUBMITS = [
  ['car', 'submitCarReq', () => { document.getElementById('carEndTime').value = '2027-01-05T17:00'; carRoutePoints = ['A', 'B']; }],
  ['office', 'submitOfficeReq', () => { officeItems = [{ name: 'Bàn', model: '', unit: 'Cái', qty: 1, unitPrice: 1000, note: '' }]; }],
  ['meeting', 'submitMeetingReq', () => { document.getElementById('meetingEndTime').value = '2027-01-05T10:00'; }],
  ['minutes', 'submitMeetingMinutes', () => { document.getElementById('minutesContent').innerHTML = 'Nội dung'; document.getElementById('minutesTime') && (document.getElementById('minutesTime').value = '09:00'); }],
  ['itTicket', 'submitItTicket'],
  ['itRenewal', 'submitItServiceRenewal'],
  ['opOrder', 'submitOperationOrder', () => { operationOrderItems = [{ name: 'Hàng', unit: 'Cái', qty: 1, unitPrice: 1000, note: '', productCode: '', barcode: '', qtyReceived: null }]; }],
  ['opStoreOpen', 'submitOperationStoreOpening', () => { document.getElementById('vsoPersonInChargeInput').value = ''; }],
  ['opRepair', 'submitOperationRepair', () => { document.getElementById('vrPersonInChargeInput').value = ''; vrPendingAttachments = [new File(['x'], 'a.pdf')]; uploadFileToServer = async () => ({ fileUrl: '/uploads/a.pdf', fileName: 'a.pdf', fileType: 'pdf' }); }]
];
(async () => {
  const state = createMockState({ depts: [D, 'Phòng Kế Toán'], stores: ['Siêu thị Số 1'], users: [ADMIN, VIEWER] });
  const PORT = 8958;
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
    // Gửi THẬT qua nút gửi: chặn API tạo ở client, chạy nguyên hàm submit của từng module.
    for (const [t, fn, prep] of SUBMITS) {
      await run.run(`${t}: gửi thành công thì tự về Danh Sách`, async () => {
        await open(t); await tab(t, 'FORM'); await page.waitForTimeout(80);
        const msg = await page.evaluate(async ([fnName, t2, prepSrc]) => {
          const msgs = []; const a = window.alert; window.alert = (m) => msgs.push(String(m));
          const mk = (c, p) => ({ item: { id: Date.now(), code: 'X1', status: 'PENDING', creator: 'admin', creatorName: 'QT', createdAt: '08:00:00 23/12/2026', history: [], items: [], effectiveApprovers: {}, ...p } });
          const keep = [callCreateAction, callRecordCreate]; callCreateAction = async (c, p) => mk(c, p); callRecordCreate = async (c, p) => mk(c, p);
          // điền mọi ô bắt buộc
          const g = FORM_PANES[t2], root = document.getElementById(g.forms[0][2]);
          root.querySelectorAll('input,textarea,select').forEach((e) => {
            if (e.disabled || e.type === 'file' || e.type === 'checkbox' || e.type === 'radio' || e.type === 'hidden' || (e.readOnly && e.value)) return;
            if (e.tagName === 'SELECT') { if (!e.value) { if (e.options.length < 2) e.add(new Option('A', 'A')); e.selectedIndex = e.options.length - 1; } return; }
            if (e.value) return;
            e.value = e.type === 'date' ? '2027-01-05' : e.type === 'datetime-local' ? '2027-01-05T08:00' : e.type === 'number' ? '2' : 'A';
          });
          if (prepSrc) await new Function('return (' + prepSrc + ')()')();
          try { await window[fnName]({ preventDefault() {}, target: root.matches('form') ? root : root.querySelector('form') }); } catch (e) { msgs.push('LOI ' + e.message); }
          [callCreateAction, callRecordCreate] = keep; window.alert = a; return msgs.join(' | ');
        }, [fn, t, prep && prep.toString()]);
        await page.waitForTimeout(80);
        assert(/✅|⚠️/.test(msg), 'phải gửi thành công: ' + msg);
        assertEqual(await page.evaluate((x) => { const g = FORM_PANES[x]; return document.getElementById(g.forms[0][2]).classList.contains('hidden') && g.side === 'LIST' && !g.drafts.FORM; }, t), true, 'về Danh Sách');
        await page.evaluate(() => document.querySelectorAll('.fixed.inset-0:not(.hidden)').forEach(m => m.classList.add('hidden')));
      });
    }
    await run.run('Không có lỗi JS', async () => assertEqual(errors.join('\n'), ''));
  } finally { await browser.close(); server.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
