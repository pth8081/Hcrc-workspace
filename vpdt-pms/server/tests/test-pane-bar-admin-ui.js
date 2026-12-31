// tests/test-pane-bar-admin-ui.js — hàng tab con (PANE_GROUPS, core.js) ở 6 màn quản trị (v32.74).
// Đặt SHOT_DIR để lưu ảnh, SHOT_WIDTH để đổi bề ngang.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8997, SHOT = process.env.SHOT_DIR, WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const HC = 'Phòng Hành Chính', A = 'ST Sài Đồng';
const AD = { id: 1, username: 'admin', name: 'Quản Trị', dept: HC, active: true, totpEnabled: true, email: 'ad@x.vn', perms: { admin: true } };
const NV = { id: 2, username: 'nva', name: 'Nguyễn Văn A', dept: HC, posType: 'HO', active: true, email: 'a@x.vn', phone: '0900000001', perms: {}, groupIds: [] };
const NB = { id: 3, username: 'ttb', name: 'Trần Thị B', dept: A, posType: 'STORE', active: true, email: 'b@x.vn', phone: '0900000002', perms: {}, groupIds: [] };
const state = createMockState({ depts: [HC, 'Phòng CNTT'], stores: [A], users: [AD, NV, NB], permGroups: [{ id: 10, name: 'Nhân viên văn phòng', description: 'Quyền cơ bản', perms: {}, jobTitles: [] }] });

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  // Bộ giả lập chung chưa có route lưu nhóm quyền: trả về thành công như server thật.
  await page.evaluate(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).endsWith('/api/data/permGroups') && o?.method === 'POST' ? Promise.resolve(new Response(JSON.stringify({ ok: true, version: 'v2' }), { headers: { 'Content-Type': 'application/json' } })) : real(u, o)); });
  await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); await switchTab('system'); }, AD);
  const admin = async (tab) => { await page.evaluate(t => { setSystemSubTab('ADMIN'); setAdminSubTab(t); }, tab); await page.waitForTimeout(150); };
  const bar = id => page.$$eval(`#${id} button`, bs => bs.map(b => b.dataset.arg1 + (b.getAttribute('aria-current') ? '*' : '')).join(' '));
  const go = (group, k) => page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${k}"]`);
  const vis = sel => page.$eval(sel, e => !!e.offsetParent);
  const shot = async (sel, name) => { if (!SHOT) return; await page.evaluate(() => { document.getElementById('approvalToastContainer')?.replaceChildren(); window.scrollTo(0, 0); ['systemSubTabBar', 'adminSubTabBar'].forEach(id => { document.getElementById(id).style.position = 'static'; }); }); await page.locator(sel).screenshot({ path: `${SHOT}/${name}.png` }); };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  await run.run('Phân Quyền: 4 tab con, mở vào Người Dùng', async () => {
    await admin('PERMS');
    assertEqual(await bar('adminPermsPaneBar'), 'USERS* GROUPS MATRIX RESETPW', 'tab con');
    assert(await vis('#userTableBody') && !await vis('#permGroupsTableBody') && !await vis('#userBulkPeoplePicker'), 'chỉ hiện danh sách người dùng');
    await shot('#adminSubPerms', '01-phan-quyen-nguoi-dung');
    await go('adminPerms', 'MATRIX'); assert(await vis('#userBulkPeoplePicker') && !await vis('#userTableBody'), 'ma trận');
    await shot('#adminSubPerms', '03-phan-quyen-ma-tran');
    await go('adminPerms', 'GROUPS'); assert(await vis('#permGroupsTableBody'), 'nhóm');
    await shot('#adminSubPerms', '02-phan-quyen-nhom');
  });
  await run.run('Sửa nhóm: sang tab form, Hủy thì về lại tab Nhóm', async () => {
    await page.click('#permGroupsTableBody [data-op="editPermGroup"]');
    assertEqual(await bar('adminPermsPaneBar'), 'USERS GROUPS MATRIX RESETPW FORM*', 'có tab form');
    assert(await vis('#gGroupName') && await vis('#permDeptKhoiBanFilter') && !await vis('#permGroupsTableBody'), 'chỉ hiện form');
    await page.fill('#gGroupDesc', 'đang gõ dở');
    await go('adminPerms', 'USERS'); await go('adminPerms', 'FORM');
    assertEqual(await page.inputValue('#gGroupDesc'), 'đang gõ dở', 'giữ nội dung đang gõ');
    await go('adminPerms', 'GROUPS'); await go('adminPerms', 'FORM');
    await page.click('#userPermFormWrap [data-op="cancelPermFormEdit"]');
    assertEqual(await bar('adminPermsPaneBar'), 'USERS GROUPS* MATRIX RESETPW', 'về tab Nhóm');
  });
  await run.run('Lưu nhóm thật: báo thành công, về lại tab Nhóm', async () => {
    await page.click('#permGroupsTableBody [data-op="editPermGroup"]');
    await page.fill('#gGroupDesc', 'Mô tả mới');
    await page.click('#userPermSaveBar button[type="submit"]:visible, #userPermSaveBar [data-op="savePermGroup"]:visible');
    await page.waitForFunction(() => document.getElementById('userPermFormWrap').classList.contains('hidden'));
    assertEqual(await bar('adminPermsPaneBar'), 'USERS GROUPS* MATRIX RESETPW', 'về tab Nhóm');
    assert((await page.textContent('#permGroupsTableBody')).includes('Mô tả mới'), 'đã lưu');
  });
  await run.run('Sửa + lưu người dùng thật: về danh sách, tô sáng đúng dòng', async () => {
    await go('adminPerms', 'USERS');
    await page.click('#userRow_2 [data-op="editUser"]');
    assertEqual(await bar('adminPermsPaneBar'), 'USERS GROUPS MATRIX RESETPW FORM*', 'có tab form');
    await shot('#adminSubPerms > [data-pane="FORM"] #userBasicInfoFieldsWrap', '04-phan-quyen-form');
    await page.fill('#uFullName', 'Nguyễn Văn An');
    await page.click('#userPermSaveBar button[type="submit"]:visible');
    await page.waitForFunction(() => document.getElementById('userPermFormWrap').classList.contains('hidden'));
    assertEqual(await bar('adminPermsPaneBar'), 'USERS* GROUPS MATRIX RESETPW', 'về danh sách');
    assert((await page.textContent('#userRow_2')).includes('Nguyễn Văn An'), 'đã lưu');
    assert(await page.$eval('#userRow_2', e => e.classList.contains('admin-row-saved-highlight')), 'tô sáng');
  });
  await run.run('Cấu Hình Email: nút Lưu có ở 2 tab cấu hình, ẩn ở Người Phụ Trách', async () => {
    await admin('EMAIL');
    assertEqual(await bar('adminEmailPaneBar'), 'SERVER* EXPIRY CONTACTS', 'tab con');
    const save = '#adminSubEmail form button[type="submit"]';
    assert(await vis(save) && await vis('#cfgTestEmailTo') && !await vis('#cfgContractReminderDays'), 'máy chủ');
    await shot('#adminSubEmail', '05-email-may-chu');
    await go('adminEmail', 'EXPIRY'); assert(await vis(save) && await vis('#cfgContractReminderDays') && !await vis('#cfgTestEmailTo'), 'nhắc hạn');
    await shot('#adminSubEmail', '06-email-nhac-han');
    await go('adminEmail', 'CONTACTS'); assert(!await vis(save) && await vis('[data-op="saveContractExpiryDeptContacts"]'), 'phụ trách');
    await shot('#adminSubEmail', '07-email-phu-trach');
  });
  await run.run('Email: ô bắt buộc trống ở tab con đang ẩn thì tự mở tab đó khi bấm Lưu', async () => {
    await go('adminEmail', 'EXPIRY'); await page.fill('#cfgLicenseReminderDays', '');
    await go('adminEmail', 'SERVER'); await page.click('#adminSubEmail form button[type="submit"]');
    assertEqual(await bar('adminEmailPaneBar'), 'SERVER EXPIRY* CONTACTS', 'mở đúng tab');
    assertEqual(await page.evaluate(() => document.activeElement.id === 'cfgLicenseReminderDays' || document.activeElement.id), await page.evaluate(() => [...document.querySelectorAll('#adminSubEmail form :invalid')][0].id === 'cfgLicenseReminderDays' ? true : [...document.querySelectorAll('#adminSubEmail form :invalid')][0].id), 'con trỏ ở ô còn thiếu đầu tiên');
  });
  await run.run('Email: ô sai ở CẢ hai tab con, ô thiếu kiểm bằng JS: luôn mở đúng tab và báo được', async () => {
    await go('adminEmail', 'SERVER'); await page.fill('#cfgSenderEmail', 'sai'); // ô nhắc giấy phép vẫn đang trống
    await page.click('#adminSubEmail form button[type="submit"]');
    assertEqual(await bar('adminEmailPaneBar'), 'SERVER* EXPIRY CONTACTS', 'ở lại tab có ô sai đầu tiên');
    assertEqual(await page.evaluate(() => document.activeElement.id), 'cfgSenderEmail', 'con trỏ ở ô sai đầu tiên');
    await page.fill('#cfgSenderEmail', 'a@x.vn'); await page.click('#adminSubEmail form button[type="submit"]');
    assertEqual(await page.evaluate(() => document.activeElement.id), 'cfgLicenseReminderDays', 'sửa xong ô đầu thì báo ô kế tiếp');
    await page.fill('#cfgLicenseReminderDays', '30');
    await go('adminEmail', 'SERVER'); await page.fill('#cfgSmtpHost', ''); await go('adminEmail', 'EXPIRY');
    await page.click('#adminSubEmail form button[type="submit"]');
    assertEqual(await bar('adminEmailPaneBar'), 'SERVER* EXPIRY CONTACTS', 'thiếu SMTP Server: mở tab Máy Chủ Gửi');
  });
  await run.run('Quản Lý Danh Mục: 5 nhóm, đủ mọi danh mục', async () => {
    await admin('CATALOG');
    assertEqual(await bar('adminCatalogPaneBar'), 'ORG* HR ROOM GOODS OTHER', 'tab con');
    let total = 0;
    for (const [i, k] of ['ORG', 'HR', 'ROOM', 'GOODS', 'OTHER'].entries()) {
      await go('adminCatalog', k); total += await page.$$eval('#adminSubCatalog > details', d => d.filter(e => e.offsetParent).length);
      await shot('#adminSubCatalog', `08-danh-muc-${i + 1}-${k}`);
    }
    assertEqual(total, await page.$$eval('#adminSubCatalog > details', d => d.length), 'mỗi danh mục nằm đúng 1 tab');
  });
  await run.run('Lịch Báo Cáo, Email Phê Duyệt, Nhóm Phê Duyệt', async () => {
    await admin('SHELFDIGEST'); assertEqual(await bar('adminShelfDigestPaneBar'), 'THRESHOLD* RECON RECIPIENTS', 'lịch báo cáo');
    await shot('#adminSubShelfDigest', '10-lich-bao-cao');
    await go('adminShelfDigest', 'RECON'); assert(await vis('#srDigestFrequency') && !await vis('#stDigestFrequency'), 'đối chiếu');
    await admin('APPREMAIL'); assertEqual(await bar('adminApprovalEmailPaneBar'), 'GENERAL* EVENTS', 'email duyệt');
    await shot('#adminSubApprovalEmail', '11-email-phe-duyet');
    await go('adminApprovalEmail', 'EVENTS'); assert(await vis('#adminSubApprovalEmail form button[type="submit"]'), 'nút Lưu dùng chung');
    await page.evaluate(() => { setSystemSubTab('ADVWORKFLOW'); setAdvWorkflowSubTab('GROUPS'); });
    assertEqual(await bar('advGroupsPaneBar'), 'SUBMISSION* CONTRACT', 'nhóm duyệt');
    await shot('#advWorkflowSubGroups', '12-nhom-phe-duyet');
    await go('advGroups', 'CONTRACT');
    await page.evaluate(() => setAdvWorkflowSubTab('MIXED')); await page.evaluate(() => setAdvWorkflowSubTab('GROUPS'));
    assertEqual(await bar('advGroupsPaneBar'), 'SUBMISSION CONTRACT*', 'nhớ tab con');
  });
  await run.run('Không lỗi JS', async () => { assertEqual(errs.join('|'), '', 'pageerror'); if (WIDTH >= 1000) assert(await overflow() <= 0, 'không tràn ngang'); });
  await browser.close(); server.close();
  process.exit((run.summary() || {}).failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
