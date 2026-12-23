// tests/test-user-form-group-keeps-own-perms.js — v32.76: form Sửa Người Dùng, tick/bỏ tick nhóm phân quyền không
// làm mất quyền cấp riêng, và không giữ lại quyền của nhóm đã bỏ tick.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8994, HC = 'Phòng Hành Chính', IT = 'Phòng CNTT', A = 'ST Sài Đồng';
// Có sẵn docDownload như bản ghi thật, nếu thiếu thì migrateLegacyPerms() coi là dữ liệu cũ và dựng lại các phạm vi tải.
const noScope = { all: false, depts: [] }, BASE = { docDownload: noScope, submissionDownload: noScope, contractDownload: noScope, officeDownload: noScope };
const U = (id, username, perms, extra) => ({ id, username, name: username.toUpperCase(), dept: HC, posType: 'HO', active: true, email: `${username}@x.vn`, phone: '0900000001', perms: { ...BASE, ...perms }, groupIds: [], ...extra });
const G1 = { ...BASE, minutesCreate: true, licenseView: true, carDownload: { all: false, depts: [HC] }, moduleAccess: { license: false } };
const G2 = { ...BASE, approverAuthLevel: 'PIN', taskView: true, carDownload: { all: false, depts: [IT] } };
const state = createMockState({
  depts: [HC, IT], stores: [A], jobTitles: ['Kế toán'],
  users: [U(1, 'admin', { admin: true }, { totpEnabled: true }), U(2, 'rieng', { taskEdit: true, minutesCreate: true, carDownload: { all: false, depts: [IT] } }),
    U(3, 'conhom', { ...G1, taskEdit: true, licenseView: false }, { groupIds: ['g1'], permOverrides: { taskEdit: true, licenseView: false } }),
    U(4, 'qtri', { admin: true }), U(10, 'trung', { ...G2, taskEdit: true }, { jobTitle: 'Kế toán', jobTitleGroupIds: ['g2'], permOverrides: { taskView: true, taskEdit: true, carDownload: { all: false, depts: [IT] } } }), U(8, 'doicd', { taskEdit: true }), U(9, 'kiemnhiem', { taskEdit: true }), U(6, 'muc', { approverAuthLevel: 'PASSWORD' }), U(7, 'st', {}, { dept: A, posType: 'STORE' }), U(5, 'chucdanh', { ...G2 }, { jobTitle: 'Kế toán', jobTitleGroupIds: ['g2'] })],
  permGroups: [{ id: 'g1', name: 'Nhóm 1', description: '', perms: G1, jobTitles: [] }, { id: 'g2', name: 'Nhóm 2', description: '', perms: G2, jobTitles: ['Kế toán'] }, { id: 'g3', name: 'Nhóm 3', description: '', perms: { ...BASE, kiemKeConfirmDo: true }, jobTitles: [] }]
});

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); await switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('PERMS'); }, state.users[0]);
  const edit = async (id) => { await page.click('[data-op="setPane"][data-arg1="USERS"]'); await page.click(`#userRow_${id} [data-op="editUser"]`); };
  const group = (id) => page.click(`.u-perm-group-cb[value="${id}"]`);
  // Các quyền đang bật, gộp phạm vi phòng ban; "x:" là module đang khoá.
  const form = () => page.evaluate(() => { const p = collectPermsFromForm(); return Object.entries(p).filter(([k, v]) => !['moduleAccess', 'approverAuthLevel'].includes(k) && v !== 'NONE' && v && (typeof v !== 'object' || v.all || v.depts?.length)).map(([k, v]) => (v === true ? k : `${k}=${v.all ? '*' : [...(v.depts || [])].sort().join('+')}`)).concat(Object.entries(p.moduleAccess).filter(([, v]) => !v).map(([k]) => `x:${k}`)).sort().join(' '); });
  const save = async (id) => {
    await page.click('#userPermSaveBar button[type="submit"]:visible');
    await page.waitForFunction(() => document.getElementById('userPermFormWrap').classList.contains('hidden'));
    return page.evaluate(i => { const u = DB.users.find(x => x.id === i); return { groupIds: u.groupIds, own: u.permOverrides, perms: u.perms }; }, id);
  };
  try {
    const own2 = `carDownload=${IT} minutesCreate taskEdit`;
    await run.run('Tick nhóm đầu tiên: giữ quyền riêng, cộng quyền nhóm', async () => {
      await edit(2); assertEqual(await form(), own2, 'lúc mở');
      await group('g1');
      assertEqual(await form(), `carDownload=${[HC, IT].sort().join('+')} licenseView minutesCreate taskEdit x:license`, 'riêng + nhóm');
    });
    await run.run('Bỏ tick (tick nhầm): về đúng như lúc mở, kể cả quyền riêng trùng với nhóm', async () => {
      await group('g1'); assertEqual(await form(), own2, 'như cũ');
    });
    await run.run('Chuyển từ nhóm này sang nhóm kia: không giữ lại quyền của nhóm cũ', async () => {
      await group('g1'); await group('g1'); await group('g2');
      assertEqual(await form(), `carDownload=${IT} minutesCreate taskEdit taskView`, 'riêng + nhóm 2');
    });
    await run.run('Tự tick/bỏ tick thêm trên form rồi đổi nhóm: giữ thay đổi vừa sửa; lưu đúng phần riêng', async () => {
      await page.evaluate(() => { for (const [id, v] of [['pMinutesView', true], ['pTaskEdit', false]]) { const e = document.getElementById(id); e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); } });
      await group('g1');
      assertEqual(await form(), `carDownload=${[HC, IT].sort().join('+')} licenseView minutesCreate minutesView taskView x:license`, 'sau khi sửa');
      await page.evaluate(() => { document.getElementById('uPin').value = '1234'; }); // nhóm 2 yêu cầu PIN
      const r = await save(2);
      assertEqual(r.groupIds.join(), 'g1,g2', 'nhóm'); assertEqual(r.own.minutesView, true, 'quyền riêng được lưu');
      assert(!r.own.taskEdit && !('taskView' in r.own) && !('licenseView' in r.own), 'không đóng băng quyền của nhóm');
    });
    await run.run('Người đã có nhóm: quyền riêng thêm/bớt giữ nguyên khi thêm nhóm; bỏ nhóm thì quyền nhóm mất theo', async () => {
      await edit(3); assertEqual(await form(), `carDownload=${HC} minutesCreate taskEdit x:license`, 'lúc mở');
      await group('g2');
      assertEqual(await form(), `carDownload=${[HC, IT].sort().join('+')} minutesCreate taskEdit taskView x:license`, 'thêm nhóm 2, licenseView vẫn bị bớt riêng');
      await group('g1'); await group('g2');
      assertEqual(await form(), 'taskEdit', 'bỏ hết nhóm: chỉ còn quyền riêng');
    });
    await run.run('Quản trị viên: đổi nhóm không gỡ quyền Quản Trị', async () => {
      await edit(4); await group('g1'); assert(await page.isChecked('#pAdmin'), 'tick'); await group('g1'); assert(await page.isChecked('#pAdmin'), 'bỏ tick');
    });
    await run.run('Nhóm tự khớp theo chức danh vẫn được tính khi tick thêm nhóm khác', async () => {
      await edit(5); await group('g1');
      assertEqual(await form(), `carDownload=${[HC, IT].sort().join('+')} licenseView minutesCreate taskView x:license`, 'cả 2 nhóm');
      const r = await save(5); assertEqual(Object.keys(r.own || {}).join(), '', 'không sinh quyền riêng thừa');
    });
    await run.run('Mức xác thực: vào nhóm lấy mức cao hơn, bỏ nhóm về mức riêng; ô PIN ẩn thì không còn giá trị', async () => {
      const lv = () => page.evaluate(() => `${document.getElementById('pApproverAuthLevel').value}/${document.getElementById('uPin').value}`);
      await edit(6); await group('g1'); assertEqual(await lv(), 'PASSWORD/', 'nhóm không yêu cầu');
      await group('g2'); assertEqual(await lv(), 'PIN/', 'nhóm yêu cầu PIN');
      await page.evaluate(() => { document.getElementById('uPin').value = '9999'; });
      await group('g1'); assertEqual(await lv(), 'PIN/9999', 'giữ PIN đang gõ');
      await group('g2'); assertEqual(await lv(), 'PASSWORD/', 'về mức riêng');
    });
    await run.run('Tắt tay 1 quyền của nhóm rồi đổi nhóm: không dính sang nhóm khác; siêu thị nhận đúng phạm vi của mình', async () => {
      await edit(6); await group('g2');
      await page.evaluate(() => { const e = document.getElementById('pTaskView'); e.checked = false; e.dispatchEvent(new Event('change', { bubbles: true })); });
      await group('g2'); await group('g2'); assert((await form()).includes('taskView'), 'nhóm mới cho quyền thì có quyền');
      await edit(7); await group('g3'); assertEqual(await form(), `kiemKeConfirmDo=${A}`, 'phạm vi siêu thị của người đó');
    });
    const title = async (text) => { await page.fill('#uJobTitle', text); await page.click(`#uJobTitleDatalist :text-is("${text}")`); };
    const autoNote = () => page.$eval('#uAutoGroupsNote', e => (e.classList.contains('hidden') ? '' : e.textContent));
    await run.run('v32.77: đổi Chức Danh sang chức danh có nhóm tự động, không đụng ô nhóm: nhận đủ quyền, không bị ghi "bớt riêng"', async () => {
      await edit(8); assertEqual(await form(), 'taskEdit', 'lúc mở'); assertEqual(await autoNote(), '', 'chưa có nhóm tự động');
      await title('Kế toán');
      assertEqual(await form(), `carDownload=${IT} taskEdit taskView`, 'cây có ngay quyền của nhóm');
      assert((await autoNote()).includes('Nhóm 2'), 'hiện tên nhóm tự áp dụng');
      await page.evaluate(() => { document.getElementById('uPin').value = '1234'; });
      const r = await save(8);
      assertEqual(Object.entries(r.own).filter(([, v]) => v === false || v === 'NONE').length, 0, 'không có quyền bị bớt riêng');
      const M = require('../lib/permGroupMerge');
      const u = { id: 8, groupIds: [], jobTitle: 'Kế toán', permOverrides: r.own, perms: r.perms };
      assert(M.recomputeEffectivePerms(u, state.permGroups).perms.taskView === true, 'máy chủ tính ra cũng có quyền');
    });
    await run.run('v32.77: xoá Chức Danh hoặc đổi Vị Trí Làm Việc: gỡ quyền của nhóm tự động, giữ quyền riêng', async () => {
      await edit(8); await title('Kế toán'); await page.fill('#uJobTitle', ''); await page.press('#uJobTitle', 'Tab');
      assertEqual(await form(), 'taskEdit', 'xoá chức danh'); assertEqual(await autoNote(), '', 'ẩn ghi chú');
      await title('Kế toán'); await page.selectOption('#uPosType', 'STORE');
      assertEqual(await form(), 'taskEdit', 'chức danh khối HO không còn hợp lệ');
    });
    const toggle = (id, on) => page.evaluate(([i, v]) => { const e = document.getElementById(i); e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, on]);
    await run.run('Review: gõ dở chức danh rồi chọn lại: quyền vừa bớt tay không tự bật lại; gõ dở thì không lưu được', async () => {
      await edit(5); await toggle('pTaskView', false);
      await page.fill('#uJobTitle', 'K'); await page.press('#uJobTitle', 'Tab');
      const alerts = page.evaluate(() => { const a = window.alert; let m; window.alert = x => { m = x; }; const r = readUserFormState(); window.alert = a; return [r, m]; });
      const [r, msg] = await alerts; assert(r === null && /Chức Danh không hợp lệ/.test(msg), 'chặn lưu');
      await title('Kế toán'); assert(!(await form()).includes('taskView'), 'vẫn bớt');
    });
    await run.run('Review: quyền riêng trùng với quyền của nhóm vẫn còn khi bỏ chức danh', async () => {
      await edit(10); await page.fill('#uJobTitle', ''); await page.press('#uJobTitle', 'Tab');
      assertEqual(await form(), `carDownload=${IT} taskEdit taskView`, 'còn đủ quyền riêng');
    });
    await run.run('Review: bỏ chức danh rồi tick lại quyền của nhóm: máy chủ lưu đúng như cây', async () => {
      const M = require('../lib/permGroupMerge'), prior = await page.evaluate(() => { const u = DB.users.find(x => x.id === 5); return JSON.parse(JSON.stringify({ ...u, jobTitleGroupIds: ['g2'] })); });
      await edit(5); await page.fill('#uJobTitle', ''); await page.press('#uJobTitle', 'Tab');
      for (const id of await page.$$eval('.u-perm-group-cb:checked', e => e.map(x => x.value))) await group(id);
      assertEqual(await form(), '', 'hết quyền'); await toggle('pTaskView', true);
      const st = await page.evaluate(() => { const { perms, permOverrides, groupIds, jobTitle } = readUserFormState(); return { perms, permOverrides, groupIds, jobTitle }; });
      const rec = { ...prior, ...st, secondaryPositions: [] };
      rec.permOverrides = M.permOverridesAfterLeavingGroups(rec, prior, state.permGroups);
      const saved = M.recomputeEffectivePerms(rec, state.permGroups).perms;
      assertEqual(saved.taskView, true, 'máy chủ giữ taskView');
      const shown = await form(); await page.evaluate(p => populatePermsForm(p), saved);
      assertEqual(await form(), shown, 'mở lại đúng như lúc lưu (không bị coi là dữ liệu đời cũ)');
      assert(saved.docDownload && saved.officeCreate === false, 'lưu đủ mục, kể cả mục đang tắt');
    });
    await run.run('Review: tài khoản "admin" gốc: cây vẫn khoá khi đổi chức danh', async () => {
      await edit(1); const n = () => page.$$eval('#permFieldsContainer input', e => e.filter(x => !x.disabled).length); const before = await n();
      await title('Kế toán'); assertEqual(await n(), before, 'không mở khoá ô nào');
    });
    await run.run('v32.77: thêm Kiêm Nhiệm khớp nhóm; mở người khác ngay sau đó không bị lẫn', async () => {
      await edit(9);
      await page.evaluate(() => renderMultiSelectDropdown('uSecondaryPositionsMultiSelect', [], [encodeWfPositionPair({ jobTitle: 'Kế toán', dept: 'Phòng Hành Chính' })], {}));
      await page.waitForTimeout(50); assertEqual(await form(), `carDownload=${IT} taskEdit taskView`, 'nhận quyền nhóm');
      await edit(2); const opened = await form(); await edit(9); await edit(2); assertEqual(await form(), opened, 'không lẫn');
      assert(!(await autoNote()), 'không dính ghi chú');
    });
    await run.run('Rời nhóm có khoá module rồi vào lại bằng cách khác: khoá của nhóm vẫn có hiệu lực', async () => {
      const M = require('../lib/permGroupMerge'), groups = state.permGroups;
      const before = { id: 8, groupIds: ['g1'], permOverrides: null }; Object.assign(before, M.recomputeEffectivePerms(before, groups));
      const left = { ...before, groupIds: [], permOverrides: null, perms: { ...before.perms, minutesCreate: false, licenseView: false, moduleAccess: { license: true } } };
      left.permOverrides = M.permOverridesAfterLeavingGroups(left, before, groups);
      assertEqual(JSON.stringify(left.permOverrides), '{}', 'không ghi "mở riêng"');
      assertEqual(M.recomputeEffectivePerms({ ...left, groupIds: ['g1'] }, groups).perms.moduleAccess.license, false, 'vào lại nhóm: vẫn khoá');
      const lock = { ...left, permOverrides: null, perms: { ...left.perms, moduleAccess: { license: true, car: false } } };
      assertEqual(JSON.stringify(M.permOverridesAfterLeavingGroups(lock, before, groups)), '{"moduleAccess":{"car":false}}', 'khoá thêm thì vẫn ghi');
    });
    await run.run('Người mới: nhóm cho đúng quyền mặc định + nhóm; mã PIN đang gõ không mất', async () => {
      await page.click('[data-op="setPane"][data-arg1="USERS"]'); await page.click('[data-op="openCreateUserForm"]'); const def = await form();
      await page.evaluate(() => { document.getElementById('pApproverAuthLevel').value = 'PIN'; document.getElementById('uPin').value = '1234'; });
      await group('g1');
      assert((await form()).includes('licenseView') && !(await form()).includes('taskEdit'), 'quyền nhóm, không dính người trước');
      assertEqual(await page.evaluate(() => document.getElementById('uPin').value), '1234', 'PIN');
      await group('g1'); assertEqual(await form(), def, 'về mặc định');
      assertEqual(errs.join('|'), '', 'lỗi JS');
    });
  } finally { await browser.close(); server.close(); }
  process.exit((run.summary() || {}).failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
