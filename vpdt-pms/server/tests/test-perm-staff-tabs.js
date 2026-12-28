// tests/test-perm-staff-tabs.js — v33.28: tick module thì tự tick mục con dành cho nhân viên; cảnh báo module không có mục con; người trong Quy Trình Duyệt duyệt được không cần quyền; nhân viên siêu thị xem kết quả checklist.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness'); const PORT = 9943, SD = 'Siêu thị Sài Đồng';
const u = (id, username, perms, o = {}) => ({ id, username, name: `Tên ${username}`, dept: SD, posType: 'STORE', perms, active: true, jobTitle: 'Nhân viên', totpEnabled: true, sessionVersion: 1, ...o });
(async () => {
  const AD = u(1, 'qt', { admin: true }, { dept: 'Phòng IT', posType: 'HO' }), sub = (id, storeCode) => ({ id, templateId: 1, templateName: 'VSATTP', templateType: 'CONTROL_AUDIT', storeCode, status: 'SUBMITTED', submittedByUsername: 'ks', submittedByName: 'Kiểm Soát', submittedAt: '09:00:00 20/12/2026', scorePercent: 90, isPassed: true, answers: [] });
  const state = createMockState({ users: [AD], depts: ['Phòng IT'], stores: [SD], jobTitles: ['Nhân viên'], permGroups: [], checklistTemplates: [{ id: 1, name: 'VSATTP', status: 'ACTIVE', templateType: 'CONTROL_AUDIT', questions: [] }], checklistSubmissions: [sub(1, SD)] });
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state); page.setDefaultTimeout(6000); await page.setViewportSize({ width: 1300, height: 900 }); const run = createRunner(), errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = async (n, sel) => { if (process.env.SHOT_DIR) { await page.waitForTimeout(250); await (sel ? page.locator(sel) : page).screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const login = async (x) => { if (!state.users.some(v => v.username === x.username)) state.users.push(x); return page.evaluate(async v => { await proceedAfterAuth(v); window.alert = (m) => { window.__msg = m; }; window.confirm = (m) => { window.__ask = m; return window.__say !== false; }; }, x); };
  const tick = (key, on = true) => page.evaluate(([k, v]) => { const c = document.getElementById(`pModuleAccess_${k}`); c.checked = v; c.dispatchEvent(new Event('change', { bubbles: true })); }, [key, on]);
  const ticked = () => page.evaluate(() => BUSINESS_MODULES.filter(m => !SELF_TAB_OF_MODULE[m.key] && document.getElementById(`pModuleAccess_${m.key}`)?.checked).map(m => m.key).sort().join());
  const closed = (keys) => ({ moduleAccess: Object.fromEntries(keys.map(k => [k, true])) }), vis = (sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; }, sel);
  try {
    await login(AD); await page.evaluate(() => switchTab('admin')); await page.waitForTimeout(400);
    await run.run('Tick module: tự tick mục con của nhân viên, mục quản lý và báo cáo để trống; tạo mới vẫn trống hoàn toàn', async () => {
      await page.evaluate(() => startCreateGroup()); assertEqual(await ticked(), '');
      await tick('itSupport'); assertEqual(await ticked(), 'itSupport,itSupportTicket');
      await tick('car'); assertEqual(await ticked(), 'car,carCalendar,carDriver,carReg,hanhchinh,itSupport,itSupportTicket', 'không tự tick Phòng Họp, Văn Phòng Phẩm');
      await page.evaluate(() => startCreateGroup()); await tick('internal'); const t = (await ticked()).split(','); for (const k of ['internalNews', 'internalTraining', 'trainingLmsMyRegs', 'internalRecruitmentMyReferrals', 'internalQna']) assert(t.includes(k), k); for (const k of ['trainingLmsTests', 'trainingLmsPlans', 'internalRecruitmentManage']) assert(!t.includes(k), k);
    });
    await run.run('Bỏ tick được từng mục con; tick nhóm module lớn (Nhân Sự) không tự mở module bên trong', async () => {
      await page.evaluate(() => startCreateGroup()); await tick('vpp'); await tick('vppRegister', false); assertEqual(await ticked(), 'hanhchinh,vpp'); await page.evaluate(() => startCreateGroup()); await tick('hr'); assertEqual(await ticked(), 'hr');
    });
    await run.run('Danh sách mục con của nhân viên đều có thật, không lẫn mục quản lý, báo cáo', async () => {
      assertEqual(await page.evaluate(() => STAFF_TABS.filter(k => !BUSINESS_MODULES.find(m => m.key === k)?.parent || /Manage|Report$|Config|Aggregate|Approve/.test(k)).join()), '');
    });
    await run.run('Màn Phân Quyền: không còn hai ô duyệt cũ; mục Duyệt Đơn ghi rõ tự có theo Quy Trình Duyệt; Excel không có cột đó', async () => {
      const r = await page.evaluate(() => ({ old: !!document.getElementById('pHrLeaveApprove') || !!document.getElementById('pHrShiftSwapApprove'), dis: document.getElementById('pModuleAccess_hrAttendanceApproveTab').disabled, text: document.getElementById('pModuleAccess_hrAttendanceApproveTab').closest('label').innerText, cols: collectPermMatrixColumns([{ hrLeaveApprove: true, hrShiftSwapApprove: true, hrAttendanceManage: true, moduleAccess: { hrAttendanceApproveTab: true } }]).join() }));
      assertEqual(r.old, false); assertEqual(r.dis, true); assert(/tự có theo Quy Trình Duyệt/.test(r.text), r.text); assertEqual(r.cols, 'hrAttendanceManage');
    });
    await run.run('Lưu nhóm hoặc người dùng có module chưa tick mục con nào: hỏi trước, Huỷ thì không lưu; đủ mục con thì không hỏi', async () => {
      const r = await page.evaluate(() => { const ma = (o) => ({ moduleAccess: { ...noModuleAccess(), ...o } }); return [modulesWithoutTabs(ma({ vanHanh: true })).length, modulesWithoutTabs(ma({ itSupport: true, itSupportTicket: true })).length, modulesWithoutTabs(ma({ hr: true, hrAttendance: true })).length, modulesWithoutTabs(ma({ hanhchinh: true, uniform: true })).length, modulesWithoutTabs({ nhanSuManage: true, ...ma({ hr: true }) }).length, modulesWithoutTabs({}).length, modulesWithoutTabs({ admin: true, ...ma({ vanHanh: true }) }).length].join(); }); assertEqual(r, '1,0,0,0,0,0,0');
      await page.evaluate(() => { startCreateGroup(); document.getElementById('gGroupName').value = 'Nhóm Kho'; }); await tick('kiemKe'); const save = (say) => page.evaluate(async (v) => { window.__say = v; window.__ask = ''; window.syncStorage = async () => true; window.syncUsersPatchBatch = async () => ({ ok: true, items: [] }); await savePermGroup({ preventDefault() {} }); return [/trang trống/.test(window.__ask) && window.__ask.includes('Kiểm Kê'), DB.permGroups.length].join(); }, say);
      assertEqual(await save(false), 'true,0'); assertEqual(await save(true), 'true,1');
    });
    if (process.env.SHOT_DIR) { await page.evaluate(() => { startCreateGroup(); }); await tick('itSupport'); await tick('hrAttendance'); await page.evaluate(() => { for (let x = document.getElementById('moduleAccessCheckboxes'); x; x = x.parentElement) { if (x.tagName === 'DETAILS') x.open = true; x.classList?.remove('hidden'); } for (const e of document.querySelectorAll('*')) if (['sticky', 'fixed'].includes(getComputedStyle(e).position)) e.style.position = 'static'; }); await shot('1-tick-ho-tro-it', '#moduleAccessCheckboxes_wrap_itSupport'); await shot('2-tick-cong-phep', '#moduleAccessCheckboxes_wrap_hr'); }
    await run.run('Người có tên trong Quy Trình Duyệt, tài khoản mới chỉ tick Công & Phép: thấy Duyệt Đơn và duyệt đổi ca, không thấy bảng xếp lịch', async () => {
      await login(u(2, 'gd', closed(['hr', 'hrAttendance']), { jobTitle: 'Giám đốc siêu thị', moduleAccessClosed: true })); await page.evaluate(async () => { await switchTab('hrAttendance'); }); await page.waitForTimeout(400);
      assertEqual([await vis('#btnHacViewApprove'), await vis('#btnHacViewRoster')].join(), 'false,false', 'chưa có tên trong quy trình');
      await page.evaluate(() => { DB.myAttendanceApprover = true; renderHrAttendanceModule(); }); state.myAttendanceApprover = true; assertEqual([await vis('#btnHacViewApprove'), await vis('#btnHacViewRoster'), await vis('#btnHacViewManage')].join(), 'true,true,false');
      await page.evaluate(() => setHrAttendanceView('ROSTER')); assertEqual([await vis('#hacSwapApproveWrap'), await vis('#hacRosterManageWrap')].join(), 'true,false'); await page.evaluate(() => setHrAttendanceView('APPROVE')); await page.waitForTimeout(300); assertEqual([await page.evaluate(() => activeHrAttendanceView), await vis('#hacViewApprove'), await page.evaluate(() => !!currentUser)].join(), 'APPROVE,true,true'); await shot('3-quan-ly-duyet-don');
      const { hasModuleAccessServer: can } = require('../lib/recordViewScope'), x = { moduleAccessClosed: true, perms: closed(['hr', 'hrAttendance']) }; assertEqual([can(x, 'hrAttendanceApproveTab'), can(x, 'hrAttendanceRosterTab'), can({ moduleAccessClosed: true, perms: closed(['hrAttendanceApproveTab']) }, 'hrAttendanceApproveTab')].join(), 'true,false,false');
    });
    await run.run('Nhân viên siêu thị không có quyền checklist: xem được kết quả siêu thị mình, không có ô phản hồi; văn phòng thì không vào được', async () => {
      await login(u(3, 'nv', closed(['checklist', 'checklistResult']), { moduleAccessClosed: true })); assertEqual(await page.evaluate(() => document.getElementById('btnChecklistNav').classList.contains('hidden')), false); await page.evaluate(() => switchTab('checklist')); await page.waitForTimeout(500);
      assertEqual([await vis('#btnChecklistSubExecute'), await vis('#btnChecklistSubResult'), await vis('#btnChecklistSubReport')].join(), 'false,true,false'); const text = await page.evaluate(() => document.getElementById('checklistResultListWrap').innerText); assert(/VSATTP/.test(text), text); assertEqual(await vis('#checklistStoreResponseInput_1'), false); await shot('4-nhan-vien-xem-ket-qua-checklist');
      const can = await page.evaluate(([a, b, c]) => [a, b, c].map(canAccessChecklistModule).join(), [u(4, 'a', closed(['checklist', 'checklistResult']), { posType: 'HO', dept: 'Phòng IT', moduleAccessClosed: true }), u(5, 'b', closed(['checklist']), { moduleAccessClosed: true }), u(6, 'c', { checklistExecute: true })]); assertEqual(can, 'false,false,true');
    });
    assertEqual(errors.join(), '');
  } finally { await browser.close(); server.close(); }
  run.summary(); process.exit(process.exitCode || 0);
})();
