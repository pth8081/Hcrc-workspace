// tests/test-form-tabs-ui.js — v32.72: 19 màn "form trên danh sách" tách tab con Danh Sách / Tạo Mới (FORM_PANES, core.js).
// SHOT_DIR/SHOT_WIDTH (tuỳ chọn): chụp ảnh demo.
'use strict';
const path = require('path');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const D = 'Phòng Hành Chính';
const ADMIN = { username: 'admin', name: 'Quản Trị', dept: D, perms: { admin: true, vppManage: true, vendorManage: true, rebateTermManage: true, hrOnboardingManage: true, hrOffboardingManage: true }, active: true, totpEnabled: true, email: 'a@b.vn' };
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
  ['mhVendor', 'mhVendorFormWrap', 'closeMhVendorForm', 'mhVendorListWrap', '#mhVendorName', 'muaHang', () => { setPurchasingSubTab('BAS'); setMhBasSubTab('VENDOR'); }],
  ['mhTerm', 'mhTermFormWrap', 'closeMhTermForm', 'mhTermListWrap', '#mhTermName', 'muaHang', () => { setPurchasingSubTab('BAS'); setMhBasSubTab('TERM'); }],
  ['vppPeriod', 'vppNewPeriodFormWrap', 'closeVppNewPeriodForm', 'vppPeriodsTableBody', '#vppNewPeriodName', 'vpp', () => setVppSubTab('PERIODS')],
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
    await run.run('Mua Hàng: sửa NCC / điều khoản ghi "Đang Sửa", lưu xong về Danh Sách và báo đúng câu "đã lưu"', async () => {
      const label = (t) => page.innerText(`[data-form-tabs="${t}"]`);
      await open('mhVendor');
      await page.evaluate(() => {
        window.__alerts = []; window.alert = (m) => window.__alerts.push(m);
        mhVendors = [{ id: 1, vendorCode: 'NCC1', vendorName: 'Công ty A', status: 'ACTIVE' }];
        mhTerms = [{ id: 2, termCode: 'DK1', termName: 'Thưởng quý', vendorId: 1, status: 'DRAFT', termType: 'VOLUME_REBATE', calcBasis: 'PURCHASE_VALUE', tierMode: 'GRADUATED', periodType: 'MONTHLY', effectiveFrom: '2026-01-01', tiers: [{ fromAmount: 0, ratePct: 1 }], scopes: [] }];
        window.__mhApi = mhApi; mhApi = async (url, m, b) => ({ item: url.includes('vendors') ? { ...mhVendors[0], ...b } : { ...mhTerms[0], ...b } });
        renderMhVendorList(); renderMhTermList();
      });
      await page.click('#mhVendorListWrap [data-op="openMhVendorForm"]'); await page.waitForTimeout(50);
      assertEqual(await active('mhVendor'), 'FORM'); assert((await label('mhVendor')).includes('Đang Sửa')); assert(await vis('mhVendorEditNote'));
      await page.fill('#mhVendorName', 'Công ty B'); await page.click('#mhVendorFormWrap button[type="submit"]'); await page.waitForTimeout(80);
      assertEqual(await active('mhVendor'), 'LIST'); assert((await page.innerText('#mhVendorListWrap')).includes('Công ty B'), 'danh sách có tên mới');
      await page.evaluate(() => setMhBasSubTab('TERM')); await page.waitForTimeout(50);
      assert((await page.innerText('#mhTermListWrap')).includes('01/01/2026'), 'ngày hiệu lực dd/mm/yyyy');
      await page.click('#mhTermListWrap [data-op="openMhTermForm"]'); await page.waitForTimeout(50);
      assertEqual(await active('mhTerm'), 'FORM'); assert((await label('mhTerm')).includes('Đang Sửa'));
      await page.click('#mhTermFormWrap button[type="submit"]'); await page.waitForTimeout(80);
      assertEqual(await active('mhTerm'), 'LIST');
      assert((await page.evaluate(() => __alerts.at(-1))).includes('Đã lưu thay đổi điều khoản'), 'câu báo khi SỬA');
      await tab('mhTerm', 'FORM'); await page.waitForTimeout(50);
      assert(!(await label('mhTerm')).includes('Đang Sửa')); assertEqual(await vis('mhTermEditNote'), false);
      await page.evaluate(() => { closeMhTermForm(); mhApi = __mhApi; window.alert = () => {}; });
    });
    await run.run('VPP: Sửa Kỳ ghi "Đang Sửa"; đổi tab giữ cả trường bổ sung; Tạo Kỳ Mới sau đó là form trắng', async () => {
      const label = () => page.innerText('[data-form-tabs="vppPeriod"]');
      await page.evaluate(() => {
        DB.formTemplates.VPP = [{ id: 'f1', label: 'Ghi chú thêm', type: 'text' }];
        DB.vppPeriods = [{ id: 7, name: 'Kỳ 12', status: 'OPEN', perPersonBudget: 100000, catalogItems: [{ code: 'A', name: 'Bút' }], deptBudgetRates: {} }];
      });
      await open('vppPeriod');
      await page.evaluate(() => openVppEditPeriodForm(7)); await page.waitForTimeout(50);
      assertEqual(await active('vppPeriod'), 'FORM'); assert((await label()).includes('Đang Sửa'));
      assertEqual(await page.inputValue('#vppNewPeriodName'), 'Kỳ 12');
      await page.evaluate(() => closeVppNewPeriodForm()); await page.waitForTimeout(50);
      await tab('vppPeriod', 'FORM'); await page.waitForTimeout(50);
      assert(!(await label()).includes('Đang Sửa')); assertEqual(await page.inputValue('#vppNewPeriodName'), '');
      await page.fill('#dynamicFieldsContainer_VPP input', 'chữ bổ sung');
      await page.evaluate(() => switchTab('dashboard')); await open('vppPeriod');
      assertEqual(await active('vppPeriod'), 'LIST'); await tab('vppPeriod', 'FORM');
      assertEqual(await page.inputValue('#dynamicFieldsContainer_VPP input'), 'chữ bổ sung');
      await page.evaluate(() => { closeVppNewPeriodForm(); });
      await tab('vppPeriod', 'FORM');
      assertEqual(await page.inputValue('#dynamicFieldsContainer_VPP input'), '', 'trường bổ sung không dính sang kỳ sau');
      await page.evaluate(() => { closeVppNewPeriodForm(); DB.formTemplates.VPP = []; });
    });
    await run.run('VPP: Sửa Kỳ nạp Số Nhân Sự ĐÃ LƯU, không lấy số tài khoản hay số của form đang nhập dở', async () => {
      await page.evaluate((d) => { DB.vppPeriods[0].deptHeadcounts = { [d]: 15, 'Phòng Kế Toán': 8 }; }, D);
      const nums = () => page.evaluate(() => JSON.stringify(collectVppDeptHeadcounts()));
      const saved = JSON.stringify({ [D]: 15, 'Phòng Kế Toán': 8 });
      await open('vppPeriod');
      await page.evaluate(() => openVppEditPeriodForm(7)); assertEqual(await nums(), saved);
      await page.evaluate(() => closeVppNewPeriodForm());
      await tab('vppPeriod', 'FORM');
      await page.locator('#vppDeptHeadcountBody input').first().fill('99');
      await tab('vppPeriod', 'LIST');
      await page.evaluate(() => { window.__c = 0; window.confirm = () => { window.__c++; return false; }; openVppEditPeriodForm(7); });
      assertEqual(await active('vppPeriod'), 'LIST', 'chọn Không thì giữ bản nhập dở'); assertEqual(await page.evaluate(() => __c), 1);
      await page.evaluate(() => { window.confirm = () => true; openVppEditPeriodForm(7); }); await page.waitForTimeout(50);
      assertEqual(await nums(), saved);
      await page.locator('#vppDeptHeadcountBody input').first().fill('77'); await page.evaluate(() => resetVppNewPeriodForm());
      assertEqual(await nums(), saved, 'Làm Mới khi đang sửa trả về số đã lưu');
      await page.evaluate(() => closeVppNewPeriodForm());
    });
    await run.run('Điều Khoản: đang nhập dở, bấm Sửa cái khác rồi chọn Không -> Lưu vẫn đúng bản đang nhập, không ghi đè', async () => {
      await open('mhTerm');
      await page.evaluate(() => {
        mhVendors = [{ id: 1, vendorCode: 'N1', vendorName: 'N1', status: 'ACTIVE' }];
        const t = (id) => ({ id, termCode: 'DK' + id, termName: 'T' + id, vendorId: 1, status: 'DRAFT', termType: 'VOLUME_REBATE', calcBasis: 'PURCHASE_VALUE', tierMode: 'GRADUATED', periodType: 'MONTHLY', effectiveFrom: '2026-01-01', tiers: [{ fromAmount: 0, ratePct: 1 }], scopes: [] });
        mhTerms = [t(10), t(20)]; renderMhTermList(); window.confirm = () => false;
        window.__urls = []; window.__mhApi = mhApi; mhApi = async (url, m, b) => { __urls.push(url); return { item: { ...t(10), ...b } }; };
      });
      for (const [start, url] of [[() => openMhTermForm(10), '/api/purchasing/terms/10/edit'], [() => openMhTermForm(), '/api/create/rebateTerms']]) {
        await page.evaluate(start); await page.waitForTimeout(50);
        await page.fill('#mhTermCode', 'MOI').catch(() => {}); await page.fill('#mhTermName', 'đang gõ'); await page.fill('#mhTermFrom', '2026-02-01');
        await page.evaluate(() => { document.getElementById('mhTermVendorId').value = '1'; mhTierRows = [{ fromAmount: '0', ratePct: '2' }]; });
        await tab('mhTerm', 'LIST');
        await page.evaluate(() => openMhTermForm(20)); await page.waitForTimeout(50);
        assertEqual(await active('mhTerm'), 'LIST');
        await tab('mhTerm', 'FORM'); assertEqual(await page.inputValue('#mhTermName'), 'đang gõ');
        await page.click('#mhTermFormWrap button[type="submit"]'); await page.waitForTimeout(80);
        assertEqual(await page.evaluate(() => __urls.pop()), url);
      }
      await page.evaluate(() => { mhApi = __mhApi; window.confirm = () => true; });
    });
    await run.run('VPP: Sửa Kỳ có nhóm mức riêng vẽ đúng nhóm của kỳ đó; đổi phòng trong nhóm cũng được hỏi trước khi bỏ', async () => {
      await open('vppPeriod');
      await page.evaluate((d) => { DB.vppPeriods = [[1, d, 200000], [2, 'Phòng Kế Toán', 300000]].map(([id, dept, r]) => ({ id, name: 'K' + id, status: 'OPEN', perPersonBudget: 1, catalogItems: [], deptBudgetRates: { [dept]: r }, deptHeadcounts: { [dept]: 3 } })); }, D);
      const groups = () => page.innerText('#vppRateGroupsList');
      await page.evaluate(() => openVppEditPeriodForm(1)); await page.waitForTimeout(50); assert((await groups()).includes(D), await groups());
      await page.evaluate(() => closeVppNewPeriodForm()); await page.waitForTimeout(50);
      await page.evaluate(() => openVppEditPeriodForm(2)); await page.waitForTimeout(50);
      assert((await groups()).includes('Phòng Kế Toán') && !(await groups()).includes(D), await groups());
      await page.evaluate(() => { vppRateGroups[0].depts = []; renderVppRateGroupsList(); }); await tab('vppPeriod', 'LIST');
      await page.evaluate(() => { window.__c = 0; window.confirm = () => { window.__c++; return false; }; openVppEditPeriodForm(1); });
      assertEqual(await page.evaluate(() => __c), 1);
      await tab('vppPeriod', 'FORM'); await page.evaluate(() => { closeVppNewPeriodForm(); window.confirm = () => true; DB.vppPeriods = []; });
    });
    await run.run('VPP: Sửa Kỳ hiện giá trị trường bổ sung đã lưu và gửi đi khi Lưu, giữ tệp cũ (v32.88)', async () => {
      await open('vppPeriod');
      await page.evaluate(() => {
        DB.formTemplates.VPP = [{ id: 'f1', label: 'Ghi chú', type: 'text' }, { id: 'f2', label: 'Tệp', type: 'file' }, { id: 'f3', label: 'Loại', type: 'select', options: ['A', 'B'] }];
        DB.vppPeriods = [{ id: 7, name: 'K7', status: 'OPEN', catalogItems: [], deptBudgetRates: {}, deptHeadcounts: {}, customData: { 'Ghi chú': 'đã lưu', 'Tệp': { fileUrl: '/uploads/a.pdf' }, 'Loại': 'B' } }];
        window.__act = callRecordAction; callRecordAction = async (c, id, a, p) => { window.__sent = [c, id, a, p.customData]; return { item: { ...DB.vppPeriods[0], customData: p.customData } }; };
        openVppEditPeriodForm(7);
      });
      await page.waitForTimeout(50);
      assertEqual(await page.inputValue('#dynamicFieldsContainer_VPP input[type="text"]'), 'đã lưu'); assertEqual(await page.inputValue('#dynamicFieldsContainer_VPP select'), 'B');
      await page.fill('#dynamicFieldsContainer_VPP input[type="text"]', 'sửa'); await page.click('#btnVppPeriodSave'); await page.waitForTimeout(100);
      assertEqual(JSON.stringify(await page.evaluate(() => __sent)), JSON.stringify(['vppPeriods', 7, 'update', { 'Ghi chú': 'sửa' }]), 'chỉ gửi trường đã đổi');
      assertEqual(await active('vppPeriod'), 'LIST');
      await tab('vppPeriod', 'FORM'); assertEqual(await page.inputValue('#dynamicFieldsContainer_VPP input[type="text"]'), '', 'Tạo Kỳ Mới thì trống');
      await page.evaluate(() => { closeVppNewPeriodForm(); });
      // Đang chờ tải tệp của K7 mà mở Sửa K8: phải lưu đúng K7 và không đóng form K8.
      await page.evaluate(() => {
        DB.vppPeriods = [7, 8].map(id => ({ id, name: 'K' + id, status: 'OPEN', catalogItems: [], deptBudgetRates: {}, deptHeadcounts: {}, customData: {} }));
        window.__up = uploadFileToServer; uploadFileToServer = () => new Promise(r => { window.__go = () => r({ fileUrl: '/uploads/moi.pdf' }); });
        window.confirm = () => true; openVppEditPeriodForm(7);
      });
      await page.setInputFiles('#dynamicFieldsContainer_VPP input[type="file"]', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
      await page.click('#btnVppPeriodSave'); await page.waitForFunction(() => !!window.__go);
      await page.evaluate(() => { openVppEditPeriodForm(8); __go(); }); await page.waitForTimeout(150);
      assertEqual(JSON.stringify(await page.evaluate(() => [__sent[1], __sent[3], vppEditingPeriodId, document.getElementById('vppNewPeriodName').value])), JSON.stringify([7, { 'Tệp': { fileUrl: '/uploads/moi.pdf' } }, 8, 'K8']));
      assertEqual(await active('vppPeriod'), 'FORM');
      await page.evaluate(() => { closeVppNewPeriodForm(); uploadFileToServer = __up; callRecordAction = __act; DB.formTemplates.VPP = []; DB.vppPeriods = []; });
    });
    await run.run('Mua Hàng: lưu NCC khác không đổi NCC của điều khoản đang nhập dở; form trống thì Sửa không hỏi', async () => {
      await open('mhTerm');
      await page.evaluate(() => { mhVendors = [1, 2].map(i => ({ id: i, vendorCode: 'N' + i, vendorName: 'N' + i, status: 'ACTIVE' })); renderMhVendorList(); });
      await tab('mhTerm', 'FORM'); await page.selectOption('#mhTermVendorId', '2'); await tab('mhTerm', 'LIST');
      assertEqual(await page.evaluate(() => { mhVendors.unshift({ id: 3, vendorCode: 'N3', vendorName: 'N3', status: 'ACTIVE' }); populateMhTermVendorSelect(); return document.getElementById('mhTermVendorId').value; }), '2');
      await page.evaluate(() => { closeMhTermForm(); setMhBasSubTab('VENDOR'); }); await tab('mhVendor', 'FORM'); await tab('mhVendor', 'LIST');
      await page.evaluate(() => { window.__c = 0; window.confirm = () => { window.__c++; return false; }; openMhVendorForm(1); }); await page.waitForTimeout(50);
      assertEqual(await active('mhVendor'), 'FORM'); assertEqual(await page.evaluate(() => __c), 0);
      await page.evaluate(() => { closeMhVendorForm(); window.confirm = () => true; });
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
