// tests/test-menu-module-access.js — v33.13: menu chỉ hiện đúng mục được vào (đo bằng hiển thị THẬT, không chỉ class "hidden");
// cấp quyền lúc nhân viên đang đăng nhập thì có hiệu lực ngay; được vào Công & Phép, Lương, KPI là dùng được phần Của Tôi.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const NAV = { hrAttendance: 'btnHrAttendanceNav', hrPayroll: 'btnHrPayrollNav', kpiReview: 'btnKpiReviewNav' }, KEYS = Object.keys(NAV);
const off = { hrAttendance: false, hrAttendanceSelf: false, hrPayroll: false, hrPayrollSelf: false, kpiReview: false };
const NV = { id: 1, username: 'nv', name: 'Nhân Viên', dept: 'IT', posType: 'HO', active: true, perms: { moduleAccess: off } }, AD = { id: 2, username: 'admin', name: 'Quản Trị', dept: 'IT', active: true, totpEnabled: true, perms: { admin: true } };

(async () => {
  const server = await startStaticServer(8973), state = createMockState({ users: [NV, AD] }), { browser, page } = await launchPage(8973, state), run = createRunner();
  const login = (u) => page.evaluate(async (x) => { window.__resetCapture(); await proceedAfterAuth(x); document.getElementById('hrDropdownPanel').classList.remove('hidden'); }, u);
  const shown = () => page.evaluate((nav) => Object.entries(nav).filter(([, id]) => document.getElementById(id).getBoundingClientRect().height > 0).map(([k]) => k).join(), NAV);
  // Mọi mục menu mang class hidden đều phải thật sự không hiện.
  const leaked = () => page.evaluate(() => [...document.querySelectorAll('#userHeader nav .hidden')].filter(el => getComputedStyle(el).display !== 'none').map(el => el.id).join());
  try {
    await run.run('Chưa được cấp: mục không hiện trên menu, kể cả trên điện thoại', async () => {
      for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) { await page.setViewportSize(size); await login(NV); await page.evaluate(() => openMobileSidebar()); assertEqual(await shown(), ''); assertEqual(await leaked(), ''); }
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    await run.run('Quản Trị cấp quyền lúc nhân viên đang mở ứng dụng: lượt cập nhật kế tiếp hiện mục và vào được, dù không có hồ sơ duyệt mới', async () => {
      await page.evaluate(() => { const real = window.fetch; window.__sig = 'cu'; window.fetch = async (url, o) => (String(url).includes('/pending-signature') ? { ok: true, status: 200, json: async () => ({ keys: [], permSignature: window.__sig }) } : real(url, o)); });
      await page.evaluate(() => runApprovalPollTick()); assertEqual(await shown(), '');
      state.users[0] = { ...NV, perms: { moduleAccess: { hrAttendanceSelf: false, hrPayrollSelf: false } } };
      await page.evaluate(() => runApprovalPollTick()); assertEqual(await shown(), '', 'chữ ký chưa đổi thì chưa tải lại');
      await page.evaluate(() => { window.__sig = 'moi'; return runApprovalPollTick(); }); assertEqual(await shown(), KEYS.join());
      for (const k of KEYS) { await page.evaluate((x) => { window.__resetCapture(); return switchTab(x); }, k); assert(await page.evaluate((x) => document.getElementById(`${x}Section`).getBoundingClientRect().height > 0, k), k); }
      assertEqual(await page.evaluate(() => { renderHrAttendanceModule(); renderHrPayrollModule(); return [activeHrAttendanceView, hrpActiveView, document.getElementById('btnHacViewSelf').classList.contains('hidden'), document.getElementById('btnHrpViewSelf').classList.contains('hidden')].join(); }), 'SELF,SELF,false,false');
    });
    await run.run('Cập nhật ngầm không làm mất quyền sửa toàn bộ hồ sơ và thông tin riêng của phiên', async () => {
      const raw = { ...NV, perms: { hrProfileContractFullEdit: true } }; state.users[0] = raw; await login({ ...raw, hasPin: true, perms: { ...raw.perms, hrProfileEdit: true, hrContractManage: true } });
      state.users[0] = { ...raw, perms: { ...raw.perms, taskCreate: true } }; await page.evaluate(() => { window.__sig = 'moi2'; return runApprovalPollTick(); });
      assertEqual(await page.evaluate(() => [currentUser.perms.taskCreate, currentUser.perms.hrProfileEdit, currentUser.perms.hrContractManage, currentUser.hasPin].join()), 'true,true,true,true');
    });
    await run.run('Mục menu khớp với chỗ vào được: người nhập hàng, xem báo cáo, duyệt đơn vẫn thấy; module hoặc tab bị tắt thì ẩn', async () => {
      const ORDER = 'btnOperationOrderNav', SHELF = 'btnVanHanhShelfNav', PRICE = 'btnVanHanhItPriceNav', KK = ['btnKkNavPeriod', 'btnKkNavGomMa', 'btnKkNavReport'];
      const menu = async (perms) => { const u = { ...NV, perms, totpEnabled: true }; state.users[0] = u; await login(u); return page.evaluate(() => { document.querySelectorAll('#userHeader nav [id$="DropdownPanel"]').forEach(x => x.classList.remove('hidden')); return [...document.querySelectorAll('#userHeader nav button[id]')].filter(b => b.getBoundingClientRect().height > 0).map(b => b.id); }); };
      const has = async (perms, yes, no = []) => { const m = await menu(perms); yes.forEach(id => assert(m.includes(id), `${id} phải hiện: ${JSON.stringify(perms)}`)); no.forEach(id => assert(!m.includes(id), `${id} phải ẩn: ${JSON.stringify(perms)}`)); };
      for (const p of [{ operationOrderReceiptManageStore: { all: false, depts: ['IT'] } }, { operationOrderReceiptManageHO: true }, { operationOrderReportView: true }, { operationOrderCreate: true }]) await has(p, [ORDER], [SHELF, PRICE]);
      await has({ shelfRecordCreate: true, operationOrderReceiptManageStore: { all: true, depts: [] } }, [ORDER, SHELF]);
      const all = { operationOrderCreate: true, shelfRecordCreate: true, itPriceProposeCreateWholesale: true, kiemKeGomMaDo: true, kiemKeReportView: true }; await has(all, [ORDER, SHELF, PRICE, ...KK]);
      await has({ ...all, moduleAccess: { vanHanh: false, kiemKe: false } }, [], [ORDER, SHELF, PRICE, ...KK]); await has({ ...all, moduleAccess: { vanHanhOrders: false } }, [SHELF, PRICE], [ORDER]);
      await has({ admin: true }, [ORDER, SHELF, PRICE, ...KK, ...Object.values(NAV), 'btnApprovalHubTab']);
    });
    await run.run('Thử lần lượt TỪNG quyền: vào được module nào thì menu có mục của module đó; lưu lại quyền không mất, không thừa', async () => {
      await login(AD); const r = await page.evaluate(async () => {
        await switchTab('system'); await loadModuleGroup('admin-permgroups'); const saved = currentUser, bad = [], lost = []; document.querySelectorAll('#userHeader nav [id$="DropdownPanel"]').forEach(x => x.classList.remove('hidden')); openMobileSidebar();
        const base = defaultNewUserPerms(), keys = Object.keys(base).filter(k => k !== 'admin' && k !== 'moduleAccess' && k !== 'approverAuthLevel'); let n = 0;
        const skip = new Set(['dashboard', 'approvalHub']);
        for (const k of ['', ...keys]) {
          const v = base[k], on = k === '' ? null : typeof v === 'boolean' ? true : Array.isArray(v) ? ['IT'] : v && typeof v === 'object' ? { all: true, depts: [] } : null; if (k && on === null) continue; n++;
          const perms = { ...JSON.parse(JSON.stringify(base)), ...(k ? { [k]: on } : {}) }; currentUser = { ...saved, username: 'nv', dept: 'IT', perms }; applyNavVisibility(currentUser);
          for (const [tab, can] of Object.entries(TAB_PREFETCH_ACCESS)) {
            if (skip.has(tab) || !can(currentUser)) continue;
            const btn = [...document.querySelectorAll('#userHeader nav button')].some(b => `${b.dataset.opSeq || ''}|${b.dataset.op || ''}(${b.dataset.arg0 || ''})`.replace(/['"]/g, '').includes(`switchTab(${tab})`) && b.getBoundingClientRect().height > 0); if (!btn) bad.push(`${k || '(mặc định)'} -> ${tab}`);
          }
        }
        currentUser = saved; applyNavVisibility(saved);
        // Mở rồi lưu trên màn Phân Quyền: các quyền Công & Phép, KPI, Lương giữ nguyên.
        for (const k of ['hrAttendanceManage', 'hrAttendanceReport', 'hrShiftRosterManage', 'hrShiftRosterImport', 'hrShiftSwapApprove', 'hrLeaveApprove', 'hrPayrollManage', 'hrPayrollApprove', 'kpiManage', 'kpiReportView', 'kpiFlowConfigManage', 'nhanSuManage', 'orgChartManage']) {
          populatePermsForm({ ...JSON.parse(JSON.stringify(base)), [k]: true, moduleAccess: { ...base.moduleAccess, car: false } }, 'IT'); const got = collectPermsFromForm(); if (got[k] !== true || got.moduleAccess.car !== false || got.moduleAccess.hrAttendance !== true) lost.push(k);
        }
        return { n, bad, lost };
      });
      console.log(`  đã thử ${r.n} quyền`); assert(r.n > 60, String(r.n)); assertEqual(r.bad.join('; '), ''); assertEqual(r.lost.join(), '');
    });
    await run.run('Vừa được đặt làm người duyệt: mục Phê Duyệt tự hiện, kể cả khi đăng nhập bằng dữ liệu lưu sẵn trong máy', async () => {
      const u = { ...NV, perms: {} }, seen = () => page.evaluate(() => document.getElementById('btnApprovalHubTab').getBoundingClientRect().height > 0); state.users[0] = u; state.paymentDeptWorkflows = {}; await login(u); assertEqual(await seen(), false);
      state.paymentDeptWorkflows = { IT: { steps: 1, approvers: { 1: ['nv'] } } }; await page.evaluate(() => { window.__sig = 'moi3'; return runApprovalPollTick(); }); assertEqual(await seen(), true, 'sau lượt cập nhật');
      await page.evaluate(() => { DB.paymentDeptWorkflows = {}; saveDbSnapshotToCache(currentUser); applyNavVisibility(currentUser); }); assertEqual(await seen(), false); await login(u); await page.waitForFunction(() => document.getElementById('btnApprovalHubTab').getBoundingClientRect().height > 0, null, { timeout: 5000 });
    });
    await run.run('Máy chủ và trình duyệt hiểu quyền như nhau: phần Của Tôi đi theo module, module cha tắt thì con tắt', async () => {
      const cases = [{ hrAttendanceSelf: false, hrPayrollSelf: false }, off, { hr: false }, { hrAttendance: true, hrAttendanceSelf: false, hrPayroll: false }, {}], keys = [...KEYS, 'hrAttendanceSelf', 'hrPayrollSelf'];
      for (const ma of cases) assertEqual(await page.evaluate((x) => x.keys.map(k => hasModuleAccess({ perms: { moduleAccess: x.ma } }, k)).join(), { ma, keys }), keys.map(k => hasModuleAccessServer({ perms: { moduleAccess: ma } }, k)).join(), JSON.stringify(ma));
      assertEqual(['hrAttendanceSelf', 'hrPayrollSelf'].map(k => hasModuleAccessServer({ perms: { moduleAccess: cases[3] } }, k)).join(), 'true,false');
    });
    await run.run('Màn phân quyền: tick module con thì tick luôn module cha; phần Của Tôi luôn bật, không tắt được', async () => {
      await login(AD); await page.evaluate(async () => { await switchTab('system'); renderModuleAccessCheckboxes(); populateModuleAccessForm({ hr: false, hrPayroll: false, hrPayrollSelf: false, hrPayrollManageTab: false }); });
      const tick = () => page.evaluate(() => ['hr', 'hrPayroll', 'hrPayrollManageTab', 'hrPayrollSelf'].map(k => document.getElementById(`pModuleAccess_${k}`).checked).join()); assertEqual(await tick(), 'false,false,false,true');
      await page.evaluate(() => document.getElementById('pModuleAccess_hrPayrollManageTab').click()); assertEqual(await tick(), 'true,true,true,true');
      await page.evaluate(() => document.getElementById('pModuleAccess_hrPayroll').click()); assertEqual(await tick(), 'true,false,true,true', 'bỏ tick không lan lên cha');
      assert(await page.evaluate(() => document.getElementById('pModuleAccess_hrPayrollSelf').disabled));
      assertEqual(await page.evaluate(() => { const note = () => document.querySelectorAll('.ma-auto-on').length, n = note(); populateModuleAccessForm({}); return [n > 0, note()].join(); }), 'true,0', 'ghi chú tự bật, mở người khác thì xoá');
      assertEqual(await page.evaluate(() => JSON.stringify(diffPerms({ moduleAccess: { hrPayroll: true, hrPayrollSelf: true } }, { moduleAccess: { hrPayroll: true, hrPayrollSelf: false } }))), '{}', 'không sinh quyền riêng thừa');
    });
  } catch (e) { console.log('FATAL', e.stack); process.exitCode = 1; }
  await browser.close(); server.close(); run.summary(); process.exit();
})();
