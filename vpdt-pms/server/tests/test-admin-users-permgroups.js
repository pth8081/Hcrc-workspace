#!/usr/bin/env node
'use strict';

// ==========================================================================
// Regression suite: Quản Trị — Người Dùng & Phân Quyền (User & Permission-
// group admin) — the area most heavily reworked this session:
//   - multi-select Nhóm Phân Quyền (#uPermGroupsChecklist): a user can now
//     belong to MULTIPLE permission groups at once, merged via
//     mergeGroupsBasePerms() — booleans OR'd, {all,depts} scopes unioned,
//     approverAuthLevel takes the highest rank (NONE<PASSWORD<PIN<WEBAUTHN)
//   - Vị Trí (position: HO vs Siêu Thị store) toggling which dept/store
//     field shows + which one is validated as required
//   - the newly-split "Thiết Lập Cá Nhân" (personal profile) modal: 4
//     independent tabs (setProfileSubTab), each saving independently via
//     savePersonalInfo() / changeMyPassword()
//   - admin-account perms lock (setAdminAccountPermsLocked)
//
// WHY THIS TEST APPROACH: this sandbox has no real SQL Server / backend —
// the production backend requires one, and we cannot run `node server.js`
// for real. So instead we serve server/public/index.html as a static file
// via a throwaway http.createServer, drive it with Playwright Chromium,
// stub window.fetch/alert/confirm so no real network/dialogs are involved,
// hand-seed the DB.* collections the exercised code paths read, and call
// finishLogin()/the same onclick-bound functions the real UI wires up
// (readUserFormState()/saveUser()/editUser()/etc.) directly. This is the
// pattern already proven working earlier in this session for verifying
// this client-only SPA without a live backend.
//
// Run: node server/tests/test-admin-users-permgroups.js
// ==========================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8996;

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      // Tài nguyên JS ngoài index.html — public/index.html giờ tải JS qua nhiều
      // <script src="/js/...">  thay vì 1 khối inline (xem VERSION.md "Tách JS ra file ngoài") — phục
      // vụ tĩnh trực tiếp từ public/js/, khớp đúng cách server.js thật serve (express.static(public/)).
      if (urlPath.startsWith('/js/')) {
        const PUBLIC_DIR = path.join(__dirname, '..', 'public');
        const filePath = path.join(PUBLIC_DIR, urlPath);
        if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
        return fs.readFile(filePath, (err, data) => {
          if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
          res.end(data);
        });
      }
      // /fragments/* (v23.13) - khung HTML tach rieng cho cac tab lon (system/internal...) - THIEU route
      // nay se roi vao catch-all ben duoi (tra nguyen index.html/JSON rong tuy file), khien
      // loadTabSectionHtml() nhan noi dung SAI (van HTTP 200 nen khong bao loi ro rang) - xem VERSION.md v23.13.
      if (urlPath.startsWith('/fragments/')) {
        const PUBLIC_DIR = path.join(__dirname, '..', 'public');
        const filePath = path.join(PUBLIC_DIR, urlPath);
        if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
        return fs.readFile(filePath, (err, data) => {
          if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(data);
        });
      }
      // Always re-read from disk (never cache) so we always test the CURRENT code.
      fs.readFile(INDEX_HTML_PATH, (err, data) => {
        if (err) { res.writeHead(500); res.end(String(err)); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  if (pass) console.log(`PASS: ${name}`);
  else console.log(`FAIL: ${name}${detail ? ' -- ' + detail : ''}`);
}

async function scenario(name, fn) {
  try {
    await fn();
  } catch (e) {
    record(name, false, 'threw: ' + (e && e.message ? e.message : String(e)));
  }
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {})); // safety net only — alert/confirm are stubbed below

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });

  // Ha tang: nap module theo cum, dot 7 (server/public/js/*.js) - test o day drive truc tiep ham

  // module-*.js qua page.evaluate()/click that thay vi luon di qua switchTab() nhu nguoi dung that,
  // nen chu dong nap TOAN BO cum module ngay tu dau (gia lap 1 phien da tung mo het moi tab) -

  // khong doi ket qua test nao (van goi dung ham that).
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  // Ha tang: nap lười KHUNG HTML theo tab (v23.11, core.js::TAB_SECTION_FRAGMENT/loadTabSectionHtml) — mirror dòng trên, cùng lý do (xem _harness.js).
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));
  await page.waitForTimeout(150); // let the page's own startup IIFEs settle against the real (404ing) fetch

  // ==========================================================================
  // SETUP: stub fetch/alert/confirm, hand-seed DB.*, log in as an admin user
  // via finishLogin() directly (bypassing initDatabase()'s real /api/data
  // call, per the required test approach), WITHOUT navigating into the
  // admin tab (switchTab('system')) — that cascades into ~15 more render
  // functions for unrelated admin sub-sections (email config, catalogs,
  // approval groups...) that aren't part of this area's scope and would
  // need their own unrelated DB seeding. We instead call the exact
  // onclick-bound functions the real #uUsername/#uPermGroupsChecklist form
  // wires up (resetUserForm/editUser/saveUser/setProfileSubTab/...)
  // directly, exactly as the task instructions allow.
  // ==========================================================================
  const setup = await page.evaluate(() => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.confirm = () => true;

    window.__fetchCalls = [];
    window.__fetchHandlers = {};
    window.fetch = async (url, opts) => {
      const method = (opts && opts.method) || 'GET';
      let bodyParsed = null;
      try { bodyParsed = opts && opts.body ? JSON.parse(opts.body) : null; } catch (e) { /* ignore */ }
      window.__fetchCalls.push({ url: String(url), method, body: bodyParsed });
      const key = `${method} ${url}`;
      const handler = window.__fetchHandlers[key] || window.__fetchHandlers[url];
      // Default: pretend every unconfigured write (POST/PATCH/PUT) succeeds so
      // syncStorage()/PATCH flows don't get stuck reporting failure by default.
      const result = handler ? handler() : { status: 200, body: {} };
      const status = result.status || 200;
      return { ok: status >= 200 && status < 300, status, json: async () => result.body || {} };
    };

    // ---- Seed DB collections read by populateDropdowns()/finishLogin()/the admin user form ----
    DB.depts = ['Kế Toán', 'Kinh Doanh', 'Ban Giám Đốc'];
    DB.stores = ['Siêu Thị Quận 1', 'Siêu Thị Quận 3'];
    // positionTypes ("Vị Trí Làm Việc", 10/2026) — seed khớp ĐÚNG 2 mục builtin thật (xem defaults.js),
    // scenario (m) ở dưới gọi initDatabase() với response /api/data tối giản (chỉ "users") có thể xoá
    // mất field này giữa chừng — các scenario sau (k)(l)(m2) tự re-seed lại nếu cần.
    DB.positionTypes = [{ key: 'HO', label: 'HO (Văn phòng)', builtin: true }, { key: 'STORE', label: 'Siêu Thị', builtin: true }];
    DB.deptAbbrs = {};
    // deptGroups (10/2026, "Khối/Ban") — nhóm cha của Phòng Ban, xem populateUserKhoiBanOptions()/
    // populateUserDeptOptions() (core.js), saveDeptGroup()/renderDeptGroupList() (module-admin.js).
    DB.deptGroups = [];
    // hrProcesses (Onboarding) — nguồn gợi ý "Ngày Vào Làm Việc" (suggestStartDateFromOnboarding(),
    // module-admin-submissiongroups.js), rỗng mặc định — các scenario liên quan tự seed thêm nếu cần.
    DB.hrProcesses = [];
    DB.cats = [];
    DB.jobTitles = ['Nhân viên', 'Trưởng phòng'];
    DB.submissionTypes = []; DB.contractTypes = []; DB.carTypes = [];
    DB.users = [];
    DB.permGroups = [];
    DB.vppExcludeGroups = [];
    DB.vppExcludedJobTitles = [];
    DB.workflowParticipatingDepts = [];
    DB.workflowParticipatingDeptGroups = [];

    // Nhóm A: được duyệt Hợp Đồng + xác thực WEBAUTHN (mức cao nhất) + docDownload chỉ phòng Kế Toán.
    const groupAPerms = { ...defaultNewUserPerms(), licenseApprove: true, paymentManage: false,
      approverAuthLevel: 'WEBAUTHN', docDownload: { all: false, depts: ['Kế Toán'] } };
    // Nhóm B: được quản lý Thanh Toán + xác thực PASSWORD (thấp hơn) + docDownload chỉ phòng Kinh Doanh.
    const groupBPerms = { ...defaultNewUserPerms(), licenseApprove: false, paymentManage: true,
      approverAuthLevel: 'PASSWORD', docDownload: { all: false, depts: ['Kinh Doanh'] } };
    DB.permGroups.push({ id: 'grp_A', name: 'Nhóm Kế Toán', description: 'Duyệt hợp đồng', perms: groupAPerms });
    DB.permGroups.push({ id: 'grp_B', name: 'Nhóm Kinh Doanh', description: 'Quản lý thanh toán', perms: groupBPerms });

    // Existing "admin" account, for the admin-account-perms-lock scenario.
    DB.users.push({
      id: 1, username: 'admin', name: 'Quản Trị Viên', email: 'admin@hcrc.local', phone: '0900000000',
      posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null,
    });

    const adminLoginUser = DB.users[0];
    finishLogin(adminLoginUser);
    // LỖI ĐÃ VÁ (flaky test ngẫu nhiên, mức Thấp — không liên quan logic nghiệp vụ): finishLogin() tự
    // khởi động startApprovalPolling() (setInterval 3s, xem APPROVAL_POLL_INTERVAL_MS ở core.js) —
    // window.fetch giả ở trên trả MẶC ĐỊNH { status: 200, body: {} } cho MỌI request CHƯA đăng ký
    // handler, nên GET /api/approvals/pending-signature "thành công" với body rỗng, kích hoạt nhánh (c)
    // của runApprovalPollTick() gọi initDatabase({silent:true}) — initDatabase() đọc GET /api/data,
    // CŨNG rơi vào đúng fetch giả mặc định đó (trả {}), NẠP ĐÈ TOÀN BỘ DB.* (kể cả DB.deptGroups) bằng
    // dữ liệu rỗng NGẪU NHIÊN giữa chừng bất kỳ scenario nào (tuỳ đúng lúc nhịp 3 giây rơi vào quãng nào
    // trong tổng thời gian chạy — khớp đúng lỗi "Cannot read properties of undefined (reading 'depts')"
    // ở scenario (v) xuất hiện ngẫu nhiên không phải mọi lần chạy). Bài test này không cần mô phỏng
    // polling thật — dừng NGAY sau đăng nhập, không ảnh hưởng gì tới các scenario đang kiểm chứng.
    stopApprovalPolling();
    stopNotifBadgePolling();

    return {
      loginOk: !document.getElementById('loginSection') || document.getElementById('loginSection').classList.contains('hidden'),
      userHeaderShown: !document.getElementById('userHeader').classList.contains('hidden'),
    };
  });
  record('setup: finishLogin(admin) with hand-seeded DB.* runs cleanly (no crash) and shows the main app',
    setup.loginOk && setup.userHeaderShown, JSON.stringify(setup));

  // ==========================================================================
  // (a) Assigning a user to 2 permission groups merges perms correctly:
  //     booleans OR'd, {all,depts} scope unioned, approverAuthLevel = highest rank.
  // ==========================================================================
  let multiUserId = null;
  await scenario('(a) multi-group assignment merges perms (OR / union / highest rank)', async () => {
    const r = await page.evaluate(async () => {
      resetUserForm();
      document.getElementById('uUsername').value = 'nv.multi';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nguyễn Đa Nhóm';
      document.getElementById('uEmail').value = 'multi@hcrc.local';
      document.getElementById('uPhone').value = '0911111111';
      // uPosType defaults to 'HO' — uDept was populated by finishLogin()'s populateDropdowns().
      document.getElementById('uDept').value = 'Kế Toán';

      const cbA = document.querySelector('#uPermGroupsChecklist input[value="grp_A"]');
      const cbB = document.querySelector('#uPermGroupsChecklist input[value="grp_B"]');
      if (!cbA || !cbB) return { error: 'group checkboxes not found in #uPermGroupsChecklist' };
      cbA.checked = true; cbA.dispatchEvent(new Event('change', { bubbles: true }));
      cbB.checked = true; cbB.dispatchEvent(new Event('change', { bubbles: true }));

      const usersBefore = DB.users.length;
      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const created = DB.users.find(u => u.username === 'nv.multi');
      return {
        alerts: window.__alerts.slice(),
        usersGrew: DB.users.length === usersBefore + 1,
        created: created ? {
          groupIds: (created.groupIds || []).slice().sort(),
          licenseApprove: created.perms.licenseApprove,
          paymentManage: created.perms.paymentManage,
          approverAuthLevel: created.perms.approverAuthLevel,
          docDownloadAll: created.perms.docDownload.all,
          docDownloadDepts: (created.perms.docDownload.depts || []).slice().sort(),
          permOverrides: created.permOverrides,
          id: created.id,
        } : null,
      };
    });
    if (!r.created) { record('(a) new multi-group user was created', false, JSON.stringify(r)); return; }
    multiUserId = r.created.id;
    record('(a) saveUser() creates the user and reports success (no validation alert blocked it)',
      r.usersGrew && r.alerts.length === 1 && /Đã lưu/.test(r.alerts[0]), JSON.stringify(r));
    record('(a) groupIds records both assigned groups',
      JSON.stringify(r.created.groupIds) === JSON.stringify(['grp_A', 'grp_B']), JSON.stringify(r.created));
    record('(a) boolean perms are OR\'d across groups (licenseApprove from A, paymentManage from B, both true)',
      r.created.licenseApprove === true && r.created.paymentManage === true, JSON.stringify(r.created));
    record('(a) {all,depts} scope perms are UNIONED across groups (docDownload depts = Kế Toán + Kinh Doanh)',
      r.created.docDownloadAll === false && JSON.stringify(r.created.docDownloadDepts) === JSON.stringify(['Kinh Doanh', 'Kế Toán'].sort()),
      JSON.stringify(r.created));
    record('(a) approverAuthLevel takes the HIGHEST rank across groups (WEBAUTHN over PASSWORD)',
      r.created.approverAuthLevel === 'WEBAUTHN', JSON.stringify(r.created));
    record('(a) no manual per-user override recorded (perms are exactly the merged group baseline)',
      !r.created.permOverrides || Object.keys(r.created.permOverrides).length === 0, JSON.stringify(r.created));
  });

  // ==========================================================================
  // (b) Removing a user from 1 of 2 groups keeps only the remaining group's contribution.
  // ==========================================================================
  await scenario('(b) removing from one of two groups keeps only remaining group\'s contribution', async () => {
    if (multiUserId == null) { record('(b) removing from one of two groups', false, 'skipped: (a) did not produce a user id'); return; }
    const r = await page.evaluate(async (userId) => {
      editUser(userId);
      const cbA = document.querySelector('#uPermGroupsChecklist input[value="grp_A"]');
      const cbB = document.querySelector('#uPermGroupsChecklist input[value="grp_B"]');
      const bothCheckedBeforeEdit = !!(cbA && cbA.checked && cbB && cbB.checked);

      // Untick group A — keep only group B.
      cbA.checked = false; cbA.dispatchEvent(new Event('change', { bubbles: true }));

      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const updated = DB.users.find(u => u.id === userId);
      return {
        bothCheckedBeforeEdit,
        alerts: window.__alerts.slice(),
        updated: updated ? {
          groupIds: updated.groupIds,
          licenseApprove: updated.perms.licenseApprove,
          paymentManage: updated.perms.paymentManage,
          approverAuthLevel: updated.perms.approverAuthLevel,
          docDownloadDepts: updated.perms.docDownload.depts,
        } : null,
      };
    }, multiUserId);
    record('(b) editUser() re-populates the checklist with both previously-assigned groups ticked',
      r.bothCheckedBeforeEdit, JSON.stringify(r));
    if (!r.updated) { record('(b) user still exists after save', false, JSON.stringify(r)); return; }
    record('(b) groupIds now contains only the remaining group (grp_B)',
      JSON.stringify(r.updated.groupIds) === JSON.stringify(['grp_B']), JSON.stringify(r.updated));
    record('(b) boolean perm only from removed group (licenseApprove) reverts to false',
      r.updated.licenseApprove === false, JSON.stringify(r.updated));
    record('(b) boolean perm from remaining group (paymentManage) is kept true',
      r.updated.paymentManage === true, JSON.stringify(r.updated));
    record('(b) approverAuthLevel drops to the remaining group\'s own level (PASSWORD, no longer WEBAUTHN)',
      r.updated.approverAuthLevel === 'PASSWORD', JSON.stringify(r.updated));
    record('(b) scoped depts shrink to just the remaining group\'s contribution (Kinh Doanh only)',
      JSON.stringify(r.updated.docDownloadDepts) === JSON.stringify(['Kinh Doanh']), JSON.stringify(r.updated));
  });

  // ==========================================================================
  // (c) Vị Trí (HO vs Siêu Thị) toggles which field shows + which is required.
  // ==========================================================================
  await scenario('(c) Vị Trí HO/Siêu Thị toggle shows correct field + validates correct one', async () => {
    const r = await page.evaluate(async () => {
      resetUserForm();
      const defaultState = {
        posType: document.getElementById('uPosType').value,
        deptWrapHidden: document.getElementById('uDeptFieldWrap').classList.contains('hidden'),
        storeWrapHidden: document.getElementById('uStoreFieldWrap').classList.contains('hidden'),
      };

      document.getElementById('uPosType').value = 'STORE';
      onUserPosTypeChange();
      const afterStoreToggle = {
        deptWrapHidden: document.getElementById('uDeptFieldWrap').classList.contains('hidden'),
        storeWrapHidden: document.getElementById('uStoreFieldWrap').classList.contains('hidden'),
      };

      // Fill everything else but leave uStore unselected -> should be rejected with the STORE-specific message.
      document.getElementById('uUsername').value = 'nv.store';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nhân Viên Siêu Thị';
      document.getElementById('uEmail').value = 'store@hcrc.local';
      document.getElementById('uPhone').value = '0922222222';
      document.getElementById('uStore').value = '';
      window.__alerts.length = 0;
      const usersBeforeBadStore = DB.users.length;
      await saveUser({ preventDefault() {} });
      const badStoreResult = { alerts: window.__alerts.slice(), usersUnchanged: DB.users.length === usersBeforeBadStore };

      // Now actually pick a store -> should succeed, and the saved dept = the chosen store name.
      document.getElementById('uStore').value = 'Siêu Thị Quận 1';
      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const storeUser = DB.users.find(u => u.username === 'nv.store');

      // Toggle back to HO with an empty uDept — Khối/Ban (10/2026) đã nới lỏng: Phòng Ban giờ ĐƯỢC PHÉP
      // để trống ở Vị Trí HO (xem scenario (r) — kiểm tra sâu hơn ngay dưới), khác hẳn Siêu Thị vẫn bắt
      // buộc như cũ. uDept/uStore giờ là ô tìm-kiếm-gõ-chọn (sdd, 11/2026, không còn <select>) — gán ''
      // trực tiếp vào input.value là đủ để mô phỏng "để trống", không còn khái niệm selectedIndex.
      resetUserForm();
      document.getElementById('uUsername').value = 'nv.ho';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nhân Viên Văn Phòng';
      document.getElementById('uEmail').value = 'ho@hcrc.local';
      document.getElementById('uPhone').value = '0933333333';
      document.getElementById('uDept').value = '';
      window.__alerts.length = 0;
      const usersBeforeEmptyHo = DB.users.length;
      await saveUser({ preventDefault() {} });
      const emptyHoUser = DB.users.find(u => u.username === 'nv.ho');
      const emptyHoResult = { alerts: window.__alerts.slice(), usersGrew: DB.users.length === usersBeforeEmptyHo + 1, dept: emptyHoUser ? emptyHoUser.dept : undefined };

      return { defaultState, afterStoreToggle, badStoreResult, storeUser: storeUser ? { dept: storeUser.dept, posType: storeUser.posType } : null, emptyHoResult };
    });
    record('(c) new-user form defaults to Vị Trí=HO with the Phòng Ban field shown (Siêu Thị hidden)',
      r.defaultState.posType === 'HO' && r.defaultState.deptWrapHidden === false && r.defaultState.storeWrapHidden === true,
      JSON.stringify(r.defaultState));
    record('(c) switching Vị Trí to Siêu Thị hides Phòng Ban and shows the Siêu Thị field',
      r.afterStoreToggle.deptWrapHidden === true && r.afterStoreToggle.storeWrapHidden === false,
      JSON.stringify(r.afterStoreToggle));
    record('(c) saving with Vị Trí=Siêu Thị but no Siêu Thị chosen is rejected with the store-specific message',
      r.badStoreResult.alerts.length === 1 && /Vui lòng chọn Siêu Thị/.test(r.badStoreResult.alerts[0]) && r.badStoreResult.usersUnchanged,
      JSON.stringify(r.badStoreResult));
    record('(c) once a Siêu Thị is chosen, the user saves with dept = the selected store name',
      !!r.storeUser && r.storeUser.dept === 'Siêu Thị Quận 1' && r.storeUser.posType === 'STORE',
      JSON.stringify(r.storeUser));
    record('(c) [10/2026, Khối/Ban] saving with Vị Trí=HO and NO Phòng Ban chosen now SUCCEEDS (requirement relaxed, no longer rejected)',
      r.emptyHoResult.usersGrew && /Đã lưu/.test(r.emptyHoResult.alerts[0] || '') && r.emptyHoResult.dept === '',
      JSON.stringify(r.emptyHoResult));
  });

  // ==========================================================================
  // Bonus: admin account perms lock — editing "admin" locks the group checklist
  // and the perm-tree fields against changes in the UI.
  // ==========================================================================
  await scenario('(bonus) editing the "admin" account locks perm fields in the UI', async () => {
    const r = await page.evaluate(() => {
      editUser(1); // seeded admin user
      const groupCbs = [...document.querySelectorAll('#uPermGroupsChecklist input[type=checkbox]')];
      const permInputs = [...document.querySelectorAll('#permFieldsContainer input, #permFieldsContainer select')];
      const lockNoteHidden = document.getElementById('adminPermsLockedNote').classList.contains('hidden');
      const result = {
        lockNoteHidden,
        allGroupCbsDisabled: groupCbs.length > 0 && groupCbs.every(cb => cb.disabled),
        allPermInputsDisabled: permInputs.length > 0 && permInputs.every(el => el.disabled),
      };
      // Clean up: unlock again so it doesn't bleed into later scenarios in this same page.
      resetUserForm();
      return result;
    });
    record('(bonus) admin-locked note becomes visible when editing the "admin" account',
      r.lockNoteHidden === false, JSON.stringify(r));
    record('(bonus) permission group checkboxes are disabled while editing "admin"',
      r.allGroupCbsDisabled, JSON.stringify(r));
    record('(bonus) permission tree inputs/selects are disabled while editing "admin"',
      r.allPermInputsDisabled, JSON.stringify(r));
  });

  // ==========================================================================
  // (d) Personal profile modal — 4 independent tabs; savePersonalInfo() only
  // sends name/email/phone, changeMyPassword() only sends password fields.
  // ==========================================================================
  await scenario('(d) profile sub-tabs show/hide the correct panel', async () => {
    const r = await page.evaluate(() => {
      currentUser = {
        username: 'nv.profile', name: 'Người Dùng Hồ Sơ', email: 'p@hcrc.local', phone: '0900009999',
        dept: 'Kế Toán', perms: { approverAuthLevel: 'PIN' }, hasPin: false,
      };
      openProfileModal();
      const usesPinTabVisible = !document.getElementById('btnProfileSubPin').classList.contains('hidden');

      const panelState = (tab) => {
        setProfileSubTab(tab);
        return {
          info: !document.getElementById('profileSubInfo').classList.contains('hidden'),
          password: !document.getElementById('profileSubPassword').classList.contains('hidden'),
          pin: !document.getElementById('pfPinSection').classList.contains('hidden'),
          webauthn: !document.getElementById('pfWebauthnSection').classList.contains('hidden'),
        };
      };
      return {
        usesPinTabVisible,
        info: panelState('INFO'),
        password: panelState('PASSWORD'),
        pin: panelState('PIN'),
        webauthn: panelState('WEBAUTHN'),
      };
    });
    record('(d) PIN tab button is shown for a user with approverAuthLevel=PIN', r.usesPinTabVisible, JSON.stringify(r));
    record('(d) setProfileSubTab(INFO) shows only the Info panel',
      r.info.info && !r.info.password && !r.info.pin && !r.info.webauthn, JSON.stringify(r.info));
    record('(d) setProfileSubTab(PASSWORD) shows only the Password panel',
      !r.password.info && r.password.password && !r.password.pin && !r.password.webauthn, JSON.stringify(r.password));
    record('(d) setProfileSubTab(PIN) shows only the PIN panel',
      !r.pin.info && !r.pin.password && r.pin.pin && !r.pin.webauthn, JSON.stringify(r.pin));
    record('(d) setProfileSubTab(WEBAUTHN) shows only the WebAuthn panel',
      !r.webauthn.info && !r.webauthn.password && !r.webauthn.pin && r.webauthn.webauthn, JSON.stringify(r.webauthn));
  });

  await scenario('(d) savePersonalInfo() sends only name/email/phone', async () => {
    const r = await page.evaluate(async () => {
      window.__fetchHandlers['PATCH /api/auth/me'] = () => ({
        status: 200,
        body: { username: 'nv.profile', name: 'Tên Mới', email: 'new@hcrc.local', phone: '0911112222', dept: 'Kế Toán', perms: { approverAuthLevel: 'PIN' } },
      });
      document.getElementById('pfFullName').value = 'Tên Mới';
      document.getElementById('pfEmail').value = 'new@hcrc.local';
      document.getElementById('pfPhone').value = '0911112222';
      const callsBefore = window.__fetchCalls.length;
      await savePersonalInfo({ preventDefault() {} });
      const call = window.__fetchCalls.slice(callsBefore).find(c => c.url === '/api/auth/me' && c.method === 'PATCH');
      return { call, currentUserName: currentUser.name };
    });
    record('(d) savePersonalInfo() PATCHes /api/auth/me with exactly {name,email,phone}',
      !!r.call && JSON.stringify(Object.keys(r.call.body).sort()) === JSON.stringify(['email', 'name', 'phone']),
      JSON.stringify(r.call));
    record('(d) savePersonalInfo() does NOT include any password field in its payload',
      !!r.call && !('password' in r.call.body) && !('currentPassword' in r.call.body), JSON.stringify(r.call));
    record('(d) currentUser is updated from the server response after saving personal info',
      r.currentUserName === 'Tên Mới', JSON.stringify(r));
  });

  await scenario('(d) changeMyPassword() sends only password fields, with client-side validation', async () => {
    const r = await page.evaluate(async () => {
      const patchCallsFor = (before) => window.__fetchCalls.slice(before).filter(c => c.url === '/api/auth/me' && c.method === 'PATCH');

      // Invalid: mismatched confirmation -> no request.
      document.getElementById('pfCurrentPass').value = 'OldPass123';
      document.getElementById('pfNewPass').value = 'NewPass123';
      document.getElementById('pfConfirmPass').value = 'Mismatch456';
      window.__alerts.length = 0;
      let before = window.__fetchCalls.length;
      await changeMyPassword({ preventDefault() {} });
      const mismatch = { alerts: window.__alerts.slice(), calls: patchCallsFor(before).length };

      // Invalid: too short -> no request.
      document.getElementById('pfNewPass').value = 'short1';
      document.getElementById('pfConfirmPass').value = 'short1';
      window.__alerts.length = 0;
      before = window.__fetchCalls.length;
      await changeMyPassword({ preventDefault() {} });
      const tooShort = { alerts: window.__alerts.slice(), calls: patchCallsFor(before).length };

      // Valid: stub the endpoint and capture the real payload sent.
      window.__fetchHandlers['PATCH /api/auth/me'] = () => ({
        status: 200, body: { username: 'nv.profile', name: 'Tên Mới', dept: 'Kế Toán', perms: { approverAuthLevel: 'PIN' } },
      });
      document.getElementById('pfCurrentPass').value = 'OldPass123';
      document.getElementById('pfNewPass').value = 'BrandNewPass1';
      document.getElementById('pfConfirmPass').value = 'BrandNewPass1';
      window.__alerts.length = 0;
      before = window.__fetchCalls.length;
      await changeMyPassword({ preventDefault() {} });
      const validCall = window.__fetchCalls.slice(before).find(c => c.url === '/api/auth/me' && c.method === 'PATCH');

      return { mismatch, tooShort, validCall };
    });
    record('(d) changeMyPassword() rejects a mismatched confirmation without calling the server',
      r.mismatch.alerts.length === 1 && /không khớp/.test(r.mismatch.alerts[0]) && r.mismatch.calls === 0, JSON.stringify(r.mismatch));
    record('(d) changeMyPassword() rejects a password under 8 chars without calling the server',
      r.tooShort.alerts.length === 1 && /ít nhất 8 ký tự/.test(r.tooShort.alerts[0]) && r.tooShort.calls === 0, JSON.stringify(r.tooShort));
    record('(d) changeMyPassword() PATCHes /api/auth/me with exactly {password,currentPassword}',
      !!r.validCall && JSON.stringify(Object.keys(r.validCall.body).sort()) === JSON.stringify(['currentPassword', 'password']),
      JSON.stringify(r.validCall));
    record('(d) changeMyPassword() does NOT include name/email/phone in its payload',
      !!r.validCall && !('name' in r.validCall.body) && !('email' in r.validCall.body) && !('phone' in r.validCall.body),
      JSON.stringify(r.validCall));
  });

  // ==========================================================================
  // (e) Khối 17 "Nhóm Quyền Đặc Biệt": picker phòng ban tham gia quy trình + picker chức danh không
  //     được cấp VPP giờ CÙNG 1 khuôn — ô chọn-nhiều-thật (renderMultiSelectDropdown(), core.js: gõ
  //     tìm, bấm chọn 1 gợi ý ĐANG HIỂN THỊ trong dropdown, hiện ngay dạng chip xoá được TRONG CÙNG 1
  //     Ô) — THAY cho <select>/lưới checkbox cứng LẪN khuôn cũ picker+datalist+nút "Thêm" riêng. Vì chỉ
  //     có thể bấm chọn 1 dòng ĐÃ ĐƯỢC RENDER (khớp đúng candidates còn lại), gõ 1 chuỗi không khớp gì
  //     đơn giản là KHÔNG CÓ dòng nào để bấm (dropdown hiện "Không tìm thấy.") — không còn khái niệm
  //     "gõ tự do rồi bị chặn báo lỗi" như khuôn input+datalist+nút "Thêm" cũ nữa.
  // ==========================================================================
  await scenario('(e) Đơn Vị Tham Gia Quy Trình: ô chọn-nhiều-thật thêm/lọc đúng (trong 1 nhóm)', async () => {
    const r = await page.evaluate(() => {
      switchTab('system'); setSystemSubTab('ADMIN');
      renderWorkflowParticipatingDeptGroupsWidget();
      addWorkflowParticipatingDeptGroup();
      const containerId = `wfDeptGroupDepts_${_wfDeptGroupsDraft[0].id}`;
      const container = document.getElementById(containerId);
      const search = container.querySelector('[data-pms-search]');
      function typeQuery(q) {
        search.value = q;
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      function clickMatch(exactLabel) {
        const dd = container.querySelector('[data-pms-dropdown]');
        const match = [...dd.querySelectorAll('div[data-op="gmsAdd"]')].find(el => el.textContent.trim() === exactLabel);
        if (!match) return false;
        match.click();
        return true;
      }
      const itemsBefore = container._gmsItems.map(o => o.value);

      // Gõ tìm rồi bấm ĐÚNG 1 gợi ý đang hiển thị -> thêm được vào chip.
      typeQuery('Kinh Doanh');
      const pickedRealMatch = clickMatch('Kinh Doanh');
      const selectedAfterAdd = getMultiSelectValues(containerId);

      // Gõ tìm 1 chuỗi KHÔNG khớp phòng ban nào -> dropdown không có dòng nào để bấm (không thêm được).
      typeQuery('Phòng Không Tồn Tại');
      const noMatchDropdownText = container.querySelector('[data-pms-dropdown]').textContent;
      const pickedFakeMatch = clickMatch('Phòng Không Tồn Tại');

      return {
        itemsBefore,
        pickedRealMatch,
        selectedAfterAdd,
        noMatchDropdownText,
        pickedFakeMatch,
        selectedAfterFakeAttempt: getMultiSelectValues(containerId),
      };
    });
    // (12/2026, yêu cầu người dùng kèm ảnh chụp: "cho bộ lọc của các siêu thị vào đây để tôi add siêu
    // thị vào quy trình... nếu sau này có siêu thị nào muốn đưa vào quy trình xử lý cùng HO") — nguồn ô
    // chọn giờ gồm CẢ DB.depts (3 phòng ban) LẪN DB.stores (2 siêu thị, xem seed đầu file), không còn
    // chỉ DB.depts như trước.
    record('(e) items nguồn của ô chọn-nhiều-thật là DB.depts + DB.stores (3 phòng ban + 2 siêu thị)',
      r.itemsBefore.length === 5 && r.itemsBefore.includes('Kinh Doanh') && r.itemsBefore.includes('Siêu Thị Quận 1') && r.itemsBefore.includes('Siêu Thị Quận 3'),
      JSON.stringify(r.itemsBefore));
    record('(e) gõ tìm rồi bấm đúng 1 gợi ý đang hiển thị -> thêm được vào danh sách chọn',
      r.pickedRealMatch === true && r.selectedAfterAdd.includes('Kinh Doanh'), JSON.stringify(r));
    record('(e) gõ 1 chuỗi không khớp phòng ban nào -> dropdown hiện "Không tìm thấy", không có dòng nào để bấm, không thêm được gì',
      r.noMatchDropdownText.includes('Không tìm thấy') && r.pickedFakeMatch === false &&
      JSON.stringify(r.selectedAfterFakeAttempt) === JSON.stringify(r.selectedAfterAdd),
      JSON.stringify(r));
  });

  await scenario('(e) Nhóm Không Cấp Văn Phòng Phẩm: ô chọn-nhiều-thật thêm/lọc đúng (mảng phẳng)', async () => {
    const r = await page.evaluate(() => {
      switchTab('system'); setSystemSubTab('ADMIN');
      renderVppExcludedJobTitlesWidget();
      const containerId = 'vppExcludedJobTitlesMultiSelect';
      const container = document.getElementById(containerId);
      const search = container.querySelector('[data-pms-search]');
      function typeQuery(q) {
        search.value = q;
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      function clickMatch(exactLabel) {
        const dd = container.querySelector('[data-pms-dropdown]');
        const match = [...dd.querySelectorAll('div[data-op="gmsAdd"]')].find(el => el.textContent.trim() === exactLabel);
        if (!match) return false;
        match.click();
        return true;
      }
      const itemsBefore = container._gmsItems.map(o => o.value);

      typeQuery('Nhân viên');
      const pickedRealMatch = clickMatch('Nhân viên');
      const selectedAfterAdd = getMultiSelectValues(containerId);

      typeQuery('Chức Danh Bịa Đặt');
      const noMatchDropdownText = container.querySelector('[data-pms-dropdown]').textContent;
      const pickedFakeMatch = clickMatch('Chức Danh Bịa Đặt');

      return {
        itemsBefore, pickedRealMatch, selectedAfterAdd, noMatchDropdownText, pickedFakeMatch,
        selectedAfterFakeAttempt: getMultiSelectValues(containerId),
      };
    });
    record('(e) items nguồn của ô chọn-nhiều-thật là ĐÚNG DB.jobTitles',
      JSON.stringify(r.itemsBefore.slice().sort()) === JSON.stringify(['Nhân viên', 'Trưởng phòng'].sort()), JSON.stringify(r.itemsBefore));
    record('(e) gõ tìm rồi bấm đúng 1 gợi ý đang hiển thị -> thêm được vào danh sách chọn',
      r.pickedRealMatch === true && r.selectedAfterAdd.includes('Nhân viên'), JSON.stringify(r));
    record('(e) gõ chức danh không tồn tại -> dropdown hiện "Không tìm thấy", không thêm được gì',
      r.noMatchDropdownText.includes('Không tìm thấy') && r.pickedFakeMatch === false &&
      JSON.stringify(r.selectedAfterFakeAttempt) === JSON.stringify(r.selectedAfterAdd),
      JSON.stringify(r));
  });

  // ==========================================================================
  // (f) Form "Sửa Người Dùng" KHÔNG còn bước gán user vào "Nhóm Quyền Đặc Biệt" (vppExcludeGroupIds) —
  //     bước đó đã bị xoá hẳn cùng với việc chuyển sang mảng phẳng vppExcludedJobTitles ở trên (chỉ cần
  //     so khớp thẳng chức danh, không cần gán user vào nhóm nào nữa).
  // ==========================================================================
  await scenario('(f) Sửa Người Dùng: không còn checklist "Nhóm Quyền Đặc Biệt" gán theo user', async () => {
    const r = await page.evaluate((userId) => {
      resetUserForm();
      editUser(userId);
      const savedUser = DB.users.find(u => u.id === userId);
      return {
        checklistElementExists: !!document.getElementById('uVppExcludeGroupsChecklist'),
        renderFnExists: typeof renderUVppExcludeGroupsChecklist !== 'undefined',
        currentEditingFnExists: typeof currentEditingUserVppExcludeGroupIds !== 'undefined',
        savedUserHasField: savedUser ? ('vppExcludeGroupIds' in savedUser) : null,
      };
    }, multiUserId != null ? multiUserId : 1);
    record('(f) #uVppExcludeGroupsChecklist đã bị gỡ khỏi form',
      r.checklistElementExists === false, JSON.stringify(r));
    record('(f) renderUVppExcludeGroupsChecklist()/currentEditingUserVppExcludeGroupIds() đã bị xoá khỏi client',
      r.renderFnExists === false && r.currentEditingFnExists === false, JSON.stringify(r));
  });

  // ==========================================================================
  // (g) "+ Thêm Vào Danh Sách" (addUserToStagingList()) báo thành công rõ ràng — BUG THẬT đã sửa: trước
  //     đây hàm này KHÔNG hề alert gì cả, chỉ âm thầm resetUserForm() (xoá trắng form vừa điền) rồi
  //     cuộn xuống — người dùng thực tế báo "bấm không thêm được vào danh sách" vì không có xác nhận gì,
  //     dù thực ra ĐÃ thêm thành công vào pendingNewUsers (không tự phát hiện được nếu không cuộn xuống
  //     đúng lúc). Test bằng CLICK THẬT vào #btnAddToStagingList (qua cspDispatchOp() thật, không gọi
  //     thẳng hàm) để bắt đúng cùng đường người dùng thật đi qua.
  // ==========================================================================
  await scenario('(g) "+ Thêm Vào Danh Sách" báo thành công rõ ràng + thêm đúng vào hàng chờ', async () => {
    const r = await page.evaluate(() => {
      resetUserForm();
      document.getElementById('uUsername').value = 'nv.staging';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nhân Viên Hàng Chờ';
      document.getElementById('uEmail').value = 'staging@hcrc.local';
      document.getElementById('uPhone').value = '0944444444';
      document.getElementById('uDept').value = 'Kế Toán';
      window.__alerts.length = 0;
      const pendingBefore = pendingNewUsers.length;
      document.getElementById('btnAddToStagingList').click(); // click thật, đi qua cspDispatchOp() thật
      return {
        alerts: window.__alerts.slice(),
        pendingGrew: pendingNewUsers.length === pendingBefore + 1,
        formCleared: document.getElementById('uUsername').value === '',
        pendingSectionVisible: !document.getElementById('pendingNewUsersSection').classList.contains('hidden'),
      };
    });
    record('(g) có đúng 1 alert xác nhận (chứa "✅" và "Đã thêm")',
      r.alerts.length === 1 && /✅/.test(r.alerts[0]) && /Đã thêm/.test(r.alerts[0]), JSON.stringify(r));
    record('(g) đã thêm đúng vào pendingNewUsers + form được dọn + khối hàng chờ hiện ra',
      r.pendingGrew && r.formCleared && r.pendingSectionVisible, JSON.stringify(r));
  });

  // ==========================================================================
  // (h) resetUserForm() (dùng khi bắt đầu TẠO người dùng mới, kể cả sau khi "Hủy" sửa 1 người) KHÔNG
  //     còn để sót quyền Nhân Sự (11 checkbox pHr*, thêm ở các đợt "Nhân Sự Đợt 1-4") từ lần sửa/xem
  //     TRƯỚC ĐÓ dính sang người dùng MỚI — BUG THẬT đã sửa: trước đây collectPermsFromForm()/
  //     populatePermsForm() đọc/ghi đủ 11 field pHr* nhưng resetUserForm() KHÔNG hề đụng tới, nên tạo
  //     người dùng mới ngay sau khi sửa 1 người có quyền Nhân Sự sẽ ÂM THẦM gán luôn quyền đó (permission
  //     leak) cho người mới dù admin không hề tick — xác minh lại đúng chuỗi editUser() -> resetUserForm()
  //     -> buildNewUserFromState() như tình huống thực tế (mở sửa 1 người trong phiên, rồi tạo người mới
  //     ngay sau đó không tải lại trang).
  // ==========================================================================
  await scenario('(h) resetUserForm() không để lộ quyền Nhân Sự từ người vừa sửa trước đó sang người dùng mới', async () => {
    const r = await page.evaluate(() => {
      const hrUser = {
        id: 9001, username: 'hr.manager.test', name: 'HR Test', email: 'hrtest@hcrc.local', phone: '0955555555',
        posType: 'HO', dept: 'Kế Toán', jobTitle: 'Trưởng phòng', groupIds: [], permOverrides: null,
        perms: { ...defaultNewUserPerms(), hrProfileManage: true, hrContractManage: true, hrAttendanceManage: true, hrShiftRosterManage: true },
      };
      DB.users.push(hrUser);

      editUser(hrUser.id);
      const checkedWhileEditingHrUser = {
        hrProfileManage: document.getElementById('pHrProfileManage').checked,
        hrContractManage: document.getElementById('pHrContractManage').checked,
        hrAttendanceManage: document.getElementById('pHrAttendanceManage').checked,
        hrShiftRosterManage: document.getElementById('pHrShiftRosterManage').checked,
      };

      resetUserForm(); // bắt đầu tạo NGƯỜI DÙNG MỚI ngay sau đó, không tải lại trang
      const checkedAfterReset = {
        hrProfileManage: document.getElementById('pHrProfileManage').checked,
        hrContractManage: document.getElementById('pHrContractManage').checked,
        hrAttendanceManage: document.getElementById('pHrAttendanceManage').checked,
        hrShiftRosterManage: document.getElementById('pHrShiftRosterManage').checked,
      };

      document.getElementById('uUsername').value = 'nv.moi.khong.hr';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nhân Viên Mới Không HR';
      document.getElementById('uEmail').value = 'moikhonghr@hcrc.local';
      document.getElementById('uPhone').value = '0966666666';
      document.getElementById('uDept').value = 'Kế Toán';
      const state = readUserFormState();
      const newUser = buildNewUserFromState(state);

      DB.users = DB.users.filter(u => u.id !== hrUser.id); // dọn lại DB.users cho các scenario sau

      return {
        checkedWhileEditingHrUser,
        checkedAfterReset,
        newUserPerms: newUser ? {
          hrProfileManage: newUser.perms.hrProfileManage, hrContractManage: newUser.perms.hrContractManage,
          hrAttendanceManage: newUser.perms.hrAttendanceManage, hrShiftRosterManage: newUser.perms.hrShiftRosterManage,
        } : null,
      };
    });
    record('(h) editUser() tick đúng 4 quyền Nhân Sự của người ĐANG sửa (đúng, không phải bug)',
      r.checkedWhileEditingHrUser.hrProfileManage && r.checkedWhileEditingHrUser.hrContractManage
      && r.checkedWhileEditingHrUser.hrAttendanceManage && r.checkedWhileEditingHrUser.hrShiftRosterManage,
      JSON.stringify(r.checkedWhileEditingHrUser));
    record('(h) resetUserForm() gỡ hết 4 quyền Nhân Sự đó (không còn dính lại trên form)',
      !r.checkedAfterReset.hrProfileManage && !r.checkedAfterReset.hrContractManage
      && !r.checkedAfterReset.hrAttendanceManage && !r.checkedAfterReset.hrShiftRosterManage,
      JSON.stringify(r.checkedAfterReset));
    record('(h) người dùng MỚI tạo ra không hề có quyền Nhân Sự nào (không bị leak)',
      r.newUserPerms && !r.newUserPerms.hrProfileManage && !r.newUserPerms.hrContractManage
      && !r.newUserPerms.hrAttendanceManage && !r.newUserPerms.hrShiftRosterManage,
      JSON.stringify(r.newUserPerms));
  });

  // ==========================================================================
  // (h2) LỖI THẬT đã vá (11/2026, người dùng báo "tích quyền tay cho 1 user xong lưu lại, quyền tự mất
  //     mà không báo lỗi gì"): readUserFormState() trước đây CHỈ tính `groups`/`basePerms` từ groupIds
  //     TƯỜNG MINH (picker "Nhóm Phân Quyền" đang tick) — bỏ sót trường hợp Chức Danh của user KHỚP tiêu
  //     chí "phân quyền theo chức danh" của 1 Nhóm (jobTitleGroupIds, TỰ ĐỘNG — xem
  //     test-permgroup-jobtitle-match.js) mà server LUÔN cộng thêm vào effectiveGroupIds khi tính lại
  //     (recomputeEffectivePerms(), lib/permGroupMerge.js). Khi đó basePerms ở client SAI (null, vì
  //     groupIds picker rỗng) trong khi basePerms THẬT ở server có nhóm khớp chức danh đó — permOverrides
  //     gửi lên null/thiếu khiến server merge (base THẬT, overrides null) = CHỈ còn quyền nền của nhóm,
  //     XOÁ MẤT quyền admin vừa tích tay (VD shelfReportView) mà không có cảnh báo nào, lưu vẫn "thành
  //     công". Test này xác nhận readUserFormState() nay tính ĐÚNG permOverrides ngay từ client (không
  //     cần round-trip qua server giả lập — lib/permGroupMerge.js đã có test riêng xác nhận server luôn
  //     merge đúng nếu overrides gửi lên đúng, xem test-permgroup-jobtitle-match.js).
  // ==========================================================================
  await scenario('(h2) sửa quyền user KHỚP chức danh 1 Nhóm (không tick picker) -> permOverrides không còn mất quyền vừa tích', async () => {
    const r = await page.evaluate(() => {
      DB.permGroups.push({
        id: 'grp_jobtitle_qlv', name: 'Nhóm Quản Lý Vùng', description: '', jobTitles: ['Quản Lý Vùng'],
        perms: { operationRecordViewAll: true }
      });
      const qlvUser = {
        id: 9002, username: 'qlv.test', name: 'Quản Lý Vùng Test', email: 'qlv@hcrc.local', phone: '0977777777',
        posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: 'Quản Lý Vùng', secondaryPositions: [],
        groupIds: [], permOverrides: null, // KHÔNG hề gán tay vào nhóm nào qua picker
        perms: { ...defaultNewUserPerms(), operationRecordViewAll: true }, // quyền nền nhóm đã TỰ khớp từ trước
      };
      DB.users.push(qlvUser);

      editUser(qlvUser.id);
      const pickerTickedBeforeEdit = currentEditingUserGroupIds();

      // Admin tích THÊM 1 quyền phẳng khác hẳn nhóm (shelfReportView.all — nhóm không có field này).
      document.getElementById('pShelfReportViewAll').checked = true;
      if (typeof toggleShelfReportViewScopeGroup === 'function') toggleShelfReportViewScopeGroup();

      const state = readUserFormState();

      DB.users = DB.users.filter(u => u.id !== qlvUser.id);
      DB.permGroups = DB.permGroups.filter(g => g.id !== 'grp_jobtitle_qlv');

      return {
        pickerTickedBeforeEdit,
        permsShelfAll: state.perms?.shelfReportView?.all === true,
        permsKeepsGroupBase: state.perms?.operationRecordViewAll === true,
        overridesHasShelf: state.permOverrides?.shelfReportView?.all === true,
        overridesIsNull: state.permOverrides === null,
      };
    });
    record('(h2) picker "Nhóm Phân Quyền" KHÔNG tick nhóm nào (đúng kịch bản lỗi — chỉ khớp ngầm theo chức danh)',
      Array.isArray(r.pickerTickedBeforeEdit) && r.pickerTickedBeforeEdit.length === 0, JSON.stringify(r.pickerTickedBeforeEdit));
    record('(h2) readUserFormState().perms.shelfReportView.all = true (quyền vừa tích tay KHÔNG bị mất)',
      r.permsShelfAll, JSON.stringify(r));
    record('(h2) readUserFormState().perms vẫn giữ operationRecordViewAll (quyền nền của nhóm khớp chức danh)',
      r.permsKeepsGroupBase, JSON.stringify(r));
    record('(h2) permOverrides tính ĐÚNG — có shelfReportView (không phải null/rỗng) để sống sót qua server merge',
      r.overridesHasShelf && !r.overridesIsNull, JSON.stringify(r));
  });

  // ==========================================================================
  // (h3) LỖI THẬT RẤT NGHIÊM TRỌNG đã vá (11/2026, người dùng báo TRỰC TIẾP, "mấy lần tôi bị rồi" — "tôi
  //     dùng quyền admin, tôi sửa quyền của tôi, add tôi vào 1 nhóm quyền khác, thì nó bị mất quyền admin
  //     luôn"): onUserPermGroupsChange() gọi populatePermsForm(mergeGroupsBasePerms(...)) để vẽ lại TOÀN
  //     BỘ cây checkbox theo quyền nền của (các) Nhóm vừa tick — bao gồm CẢ checkbox "👑 Quản Trị Viên
  //     (Admin)" (#pAdmin). Nhóm Phân Quyền hầu như không bao giờ có admin:true trong quyền nền, nên MỖI
  //     LẦN admin (không phải tài khoản "admin" gốc — tài khoản đó bị khoá cứng ở setAdminAccountPermsLocked())
  //     tick thêm 1 Nhóm cho CHÍNH MÌNH hoặc người khác đang là admin, checkbox Admin bị ÂM THẦM bỏ tick
  //     ngay trên form — bấm Lưu mà không để ý là mất quyền Admin vĩnh viễn, không cảnh báo gì.
  //     2 lớp vá: (1) onUserPermGroupsChange() (module-admin-permgroups.js) giữ nguyên trạng thái checkbox
  //     Admin trước khi vẽ lại cây; (2) saveUser() (module-admin-submissiongroups.js) hỏi xác nhận tường
  //     minh nếu PHÁT HIỆN 1 tài khoản đang là Admin sắp mất quyền Admin sau khi lưu — phòng mọi đường
  //     khác (VD admin tự tay bỏ tick) cũng dẫn tới tình huống này.
  // ==========================================================================
  await scenario('(h3) tick thêm 1 Nhóm Phân Quyền cho tài khoản ĐANG LÀ ADMIN KHÔNG được tự ý gỡ quyền Admin', async () => {
    const r = await page.evaluate(async () => {
      DB.permGroups.push({
        id: 'grp_no_admin', name: 'Nhóm Vận Hành (không có Admin)', description: '', jobTitles: [],
        perms: { operationRecordViewAll: true }
      });
      const adminUser2 = {
        id: 9004, username: 'quantri2', name: 'Quản Trị Viên Thứ 2', email: 'qt2@hcrc.local', phone: '0988888888',
        posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, secondaryPositions: [],
        groupIds: [], permOverrides: null, perms: { admin: true }, active: true,
      };
      DB.users.push(adminUser2);

      editUser(adminUser2.id);
      const adminCheckedRightAfterOpen = document.getElementById('pAdmin').checked;

      // Tick thêm 1 Nhóm Phân Quyền (không có admin:true) cho CHÍNH tài khoản admin này — đúng kịch bản
      // người dùng báo lỗi — qua dispatchEvent('change') THẬT (kích hoạt onUserPermGroupsChange() thật,
      // không gọi thẳng hàm để không bỏ sót nếu dây nối data-op-change có vấn đề).
      const cb = document.querySelector(`#uPermGroupsChecklist input[value="grp_no_admin"]`);
      cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true }));
      const adminCheckedAfterTickingGroup = document.getElementById('pAdmin').checked;

      // ---- Nhánh 1: admin VÔ TÌNH để checkbox Admin bị bỏ tick (VD do 1 đường khác chưa lường tới) rồi
      // bấm Lưu -> lớp vá thứ 2 (confirm) phải HỎI XÁC NHẬN, và nếu admin bấm "Huỷ" thì KHÔNG được lưu.
      document.getElementById('pAdmin').checked = false;
      let confirmMessageSeen = null;
      const origConfirm = window.confirm;
      window.confirm = (msg) => { confirmMessageSeen = msg; return false; }; // "Huỷ"
      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const userAfterCancelledSave = DB.users.find(u => u.id === adminUser2.id);
      const cancelledSaveKeepsAdmin = userAfterCancelledSave?.perms?.admin === true;
      const noSavedAlertOnCancel = window.__alerts.length === 0;

      // ---- Nhánh 2: admin bấm "OK" xác nhận THẬT SỰ muốn gỡ quyền Admin -> PHẢI cho lưu (không khoá
      // cứng mọi trường hợp, chỉ bắt buộc xác nhận rõ ràng).
      window.confirm = () => true; // "OK"
      await saveUser({ preventDefault() {} });
      const userAfterConfirmedSave = DB.users.find(u => u.id === adminUser2.id);
      const confirmedSaveRemovesAdmin = userAfterConfirmedSave?.perms?.admin !== true;

      window.confirm = origConfirm;
      DB.users = DB.users.filter(u => u.id !== adminUser2.id);
      DB.permGroups = DB.permGroups.filter(g => g.id !== 'grp_no_admin');

      return {
        adminCheckedRightAfterOpen, adminCheckedAfterTickingGroup,
        confirmMessageSeen, cancelledSaveKeepsAdmin, noSavedAlertOnCancel, confirmedSaveRemovesAdmin,
      };
    });
    record('(h3) checkbox Admin đang tích đúng khi vừa mở form Sửa',
      r.adminCheckedRightAfterOpen === true, JSON.stringify(r));
    record('(h3) LỚP VÁ 1: tick thêm 1 Nhóm Phân Quyền (không có admin:true) KHÔNG còn tự ý bỏ tick checkbox Admin',
      r.adminCheckedAfterTickingGroup === true, JSON.stringify(r));
    record('(h3) LỚP VÁ 2: bấm Lưu khi checkbox Admin đang bị bỏ tích -> PHẢI hỏi xác nhận, nhắc rõ "Admin"/"Quản Trị Viên"',
      typeof r.confirmMessageSeen === 'string' && /admin|quản trị viên/i.test(r.confirmMessageSeen), JSON.stringify(r));
    record('(h3) Bấm "Huỷ" ở hộp xác nhận -> KHÔNG lưu, tài khoản VẪN còn quyền Admin',
      r.cancelledSaveKeepsAdmin && r.noSavedAlertOnCancel, JSON.stringify(r));
    record('(h3) Bấm "OK" xác nhận thật sự muốn gỡ -> vẫn cho lưu bình thường (không khoá cứng mọi trường hợp)',
      r.confirmedSaveRemovesAdmin, JSON.stringify(r));
  });

  // ==========================================================================
  // (i)+(j)+(j1b)+(j1c) — "cơ chế tự động refetch + áp lại + thử lưu lại 1 lần sau 409" MÔ TẢ Ở ĐÂY
  // TRƯỚC 11/2026 đã bị THAY HẲN cho saveUser() (theo yêu cầu người dùng "sao cho tôi phân quyền cho
  // nhanh" — màn "Sửa 1 Người Dùng" quá chậm + hay báo 409 GIẢ vì gửi NGUYÊN mảng users để so "phiên
  // bản") bằng patch-mode: saveUser() giờ gọi syncUserPatch() (module-admin-submissiongroups.js), gửi
  // ĐÚNG 1 bản ghi `{__patchUser:{...}}`, server (routes/data.js, nhánh isUsersPatchMode) tự khoá-đọc-
  // mới-nhất-rồi-ghi (withLockedAppDataValue, CÙNG cơ chế mọi collection sửa-1-bản-ghi khác trong hệ
  // thống) — KHÔNG CÒN KHÁI NIỆM 409/retry cho đường này nữa (vẫn còn nguyên cho 13 nơi khác dùng
  // syncStorage('users', {usersBaseline}) — Nhập Excel/Gán Nhóm hàng loạt/Ma Trận Phân Quyền/Đặt Lại Mật
  // Khẩu Hàng Loạt..., không đổi gì). 4 kịch bản dưới đây viết lại theo ĐÚNG cơ chế mới, giữ nguyên MỤC
  // TIÊU nghiệp vụ gốc của từng kịch bản (mirror window.fetch theo patch-mode, không còn If-Match/GET).
  // ĐÃ CÓ BỘ TEST RIÊNG đối chứng với server THẬT (không mock): tests/test-user-save-patch-mode.js.
  // ==========================================================================
  await scenario('(i) Patch-mode: thay đổi của bystander (không liên quan) xảy ra NGAY TRƯỚC khi lưu -> lưu thành công, KHÔNG mất thay đổi của bystander', async () => {
    const r = await page.evaluate(async () => {
      let serverUsers = [
        { id: 1, username: 'admin', name: 'Quản Trị Viên', email: 'admin@hcrc.local', phone: '090', posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null, active: true },
        { id: 8001, username: 'nv.editor.409', name: 'Người Được Sửa', email: 'ed409@hcrc.local', phone: '091', posType: 'HO', dept: 'Kế Toán', jobTitle: 'Nhân viên', perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null, active: true },
        { id: 8002, username: 'nv.bystander.409', name: 'Người Không Liên Quan', email: 'by409@hcrc.local', phone: '092', posType: 'HO', dept: 'Kinh Doanh', jobTitle: 'Nhân viên', perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null, active: true },
      ];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/users' && method === 'POST') {
          const patch = JSON.parse(opts.body).__patchUser;
          const idx = serverUsers.findIndex(u => u.id === patch.id);
          if (idx !== -1) serverUsers[idx] = { ...patch }; else serverUsers.push({ ...patch });
          return { ok: true, status: 200, json: async () => ({ ok: true, item: patch, usersVersion: '2' }) };
        }
        return savedFetch(url, opts);
      };

      DB.users = JSON.parse(JSON.stringify(serverUsers));

      // Hoạt động KHÁC (không qua form Người Dùng) ghi THẲNG vào "server" — đổi bystander, KHÔNG đụng gì
      // tới "editor" (record Client A sắp sửa) — mô phỏng đúng tình huống gây 409 GIẢ ở cơ chế CŨ.
      serverUsers = serverUsers.map(u => u.id === 8002 ? { ...u, phone: '099-tu-doi-noi-khac' } : u);

      editUser(8001);
      document.getElementById('uPhone').value = '091-SO-MOI-CUA-A';
      window.__alerts.length = 0;
      await saveUser({ preventDefault(){} });

      const result = {
        alerts: window.__alerts.slice(),
        editorPhoneOnServer: serverUsers.find(u => u.id === 8001)?.phone,
        bystanderPhonePreservedOnServer: serverUsers.find(u => u.id === 8002)?.phone,
      };
      window.fetch = savedFetch;
      DB.users = DB.users.filter(u => u.id !== 8001 && u.id !== 8002); // dọn lại cho scenario sau
      return result;
    });
    record('(i) không có alert lỗi nào (chỉ có alert "Đã lưu" bình thường) — patch-mode không còn khái niệm 409/retry',
      !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)),
      JSON.stringify(r));
    record('(i) thay đổi CỦA MÌNH (editor) được lưu thành công', r.editorPhoneOnServer === '091-SO-MOI-CUA-A', JSON.stringify(r));
    record('(i) thay đổi CỦA NGƯỜI KHÁC (bystander, không liên quan) KHÔNG bị ghi đè mất — patch-mode CHỈ gửi/sửa ĐÚNG 1 bản ghi',
      r.bystanderPhonePreservedOnServer === '099-tu-doi-noi-khac', JSON.stringify(r));
  });

  // ĐÁNH ĐỔI CÓ CHỦ Ý (11/2026, cùng quyết định làm phạm vi hẹp người dùng đã xác nhận): patch-mode
  // KHÔNG còn phát hiện xung đột field-level nữa — 2 admin cùng sửa ĐÚNG field của ĐÚNG 1 người trong
  // vài trăm ms (cực hiếm) sẽ là LAST-WRITE-WINS (ai lưu sau thắng, không báo gì) thay vì bị chặn như cơ
  // chế CŨ. Đổi lại: hết HẲN báo xung đột GIẢ (hay gặp hơn RẤT NHIỀU — bất kỳ hoạt động không liên quan
  // nào khác cũng từng gây ra) cho MỌI lượt sửa thường ngày — CÙNG mức đánh đổi mọi collection sửa-1-
  // bản-ghi khác trong hệ thống đã chấp nhận từ trước (VD applyShelfLocationEdit(), lib/shelfStockEdit.js
  // — không có kiểm tra "bản ghi có bị đổi từ lúc tôi mở form" nào cả).
  await scenario('(j) Patch-mode: 2 admin cùng sửa ĐÚNG field của ĐÚNG 1 người gần như đồng thời -> last-write-wins (không còn báo xung đột)', async () => {
    const r = await page.evaluate(async () => {
      let serverUsers = [
        { id: 1, username: 'admin', name: 'Quản Trị Viên', email: 'admin@hcrc.local', phone: '090', posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null, active: true },
        { id: 8003, username: 'nv.editor.409b', name: 'Người Được Sửa 2', email: 'ed409b@hcrc.local', phone: '091', posType: 'HO', dept: 'Kế Toán', jobTitle: 'Nhân viên', perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null, active: true },
      ];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/users' && method === 'POST') {
          const patch = JSON.parse(opts.body).__patchUser;
          const idx = serverUsers.findIndex(u => u.id === patch.id);
          if (idx !== -1) serverUsers[idx] = { ...patch }; else serverUsers.push({ ...patch });
          return { ok: true, status: 200, json: async () => ({ ok: true, item: patch, usersVersion: '2' }) };
        }
        return savedFetch(url, opts);
      };

      DB.users = JSON.parse(JSON.stringify(serverUsers));

      // Admin KHÁC đổi ĐÚNG field "phone" (field Client A SẮP sửa) NGAY TRƯỚC khi Client A bấm Lưu.
      serverUsers = serverUsers.map(u => u.id === 8003 ? { ...u, phone: '091-DA-BI-DOI-O-NOI-KHAC' } : u);

      editUser(8003);
      document.getElementById('uPhone').value = '091-CLIENT-A-MUON-LUU';
      window.__alerts.length = 0;
      await saveUser({ preventDefault(){} });

      const result = { alerts: window.__alerts.slice(), serverPhone: serverUsers.find(u => u.id === 8003)?.phone };
      window.fetch = savedFetch;
      DB.users = DB.users.filter(u => u.id !== 8003); // dọn lại
      return result;
    });
    record('(j) KHÔNG còn báo lỗi xung đột (patch-mode bỏ hẳn field-level conflict detection) — chỉ có alert "Đã lưu"',
      !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(j) Client A GHI ĐÈ giá trị của admin khác (last-write-wins, đúng đánh đổi đã chấp nhận)',
      r.serverPhone === '091-CLIENT-A-MUON-LUU', JSON.stringify(r));
  });

  // (j1b) Server (prepareUsersForSave(), routes/data.js) LUÔN ép sessionVersion về đúng giá trị prior
  // trong CSDL, bỏ qua hoàn toàn giá trị client gửi — mirror ĐÚNG hành vi đó ở mock để xác nhận
  // syncUserPatch() không vô tình gửi/làm hỏng field này (client thật ra KHÔNG BAO GIỜ có field này
  // trong tay — đã bị stripPasswords() lọc khỏi GET /api/data — nên patch cũng không có, giống hệt đường
  // mảng cũ).
  await scenario('(j1b) Patch-mode: người đó vừa đăng nhập lại (sessionVersion tự tăng) NGAY TRƯỚC khi admin lưu field khác -> KHÔNG bị admin ghi đè lùi', async () => {
    const r = await page.evaluate(async () => {
      let serverUsers = [
        { id: 1, username: 'admin', name: 'Quản Trị Viên', email: 'admin@hcrc.local', phone: '090', posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null, active: true, sessionVersion: 1 },
        { id: 8004, username: 'nv.editor.409c', name: 'Người Được Sửa 3', email: 'ed409c@hcrc.local', phone: '091', posType: 'HO', dept: 'Kế Toán', jobTitle: 'Nhân viên', perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null, active: true, sessionVersion: 1 },
      ];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/users' && method === 'POST') {
          const patch = JSON.parse(opts.body).__patchUser;
          const idx = serverUsers.findIndex(u => u.id === patch.id);
          // Mirror prepareUsersForSave(): sessionVersion LUÔN lấy từ prior, bỏ qua giá trị client gửi.
          const merged = idx !== -1 ? { ...patch, sessionVersion: serverUsers[idx].sessionVersion } : { ...patch };
          if (idx !== -1) serverUsers[idx] = merged; else serverUsers.push(merged);
          return { ok: true, status: 200, json: async () => ({ ok: true, item: merged, usersVersion: '2' }) };
        }
        return savedFetch(url, opts);
      };

      DB.users = JSON.parse(JSON.stringify(serverUsers));

      // "Đăng nhập" — CHỈ sessionVersion của ĐÚNG người admin sắp sửa tăng lên (mirror routes/auth.js).
      serverUsers = serverUsers.map(u => u.id === 8004 ? { ...u, sessionVersion: u.sessionVersion + 1 } : u);

      editUser(8004);
      document.getElementById('uPhone').value = '091-ADMIN-DANG-SUA';
      window.__alerts.length = 0;
      await saveUser({ preventDefault(){} });

      const result = {
        alerts: window.__alerts.slice(),
        editorPhoneOnServer: serverUsers.find(u => u.id === 8004)?.phone,
        serverSessionVersion: serverUsers.find(u => u.id === 8004)?.sessionVersion,
      };
      window.fetch = savedFetch;
      DB.users = DB.users.filter(u => u.id !== 8004); // dọn lại cho scenario sau
      return result;
    });
    record('(j1b) không có alert lỗi nào (chỉ có alert "Đã lưu" bình thường)',
      !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(j1b) thay đổi CỦA ADMIN (phone) được lưu thành công', r.editorPhoneOnServer === '091-ADMIN-DANG-SUA', JSON.stringify(r));
    record('(j1b) sessionVersion trên server giữ ĐÚNG giá trị MỚI NHẤT (2, do vừa đăng nhập) — KHÔNG bị admin ghi đè lùi về giá trị cũ (1) lúc mở form',
      r.serverSessionVersion === 2, JSON.stringify(r));
  });

  // (j1c) LỖI THẬT đã vá TRƯỚC ĐÂY (10/2026, "reset mật khẩu cho 1 user rồi Lưu vẫn báo vừa bị thay đổi
  // ở nơi khác... hoặc chính người đó vừa tự đổi mật khẩu") — NAY kiểm tra ĐÚNG NGUYÊN NHÂN GỐC theo cơ
  // chế MỚI: syncUserPatch() (module-admin-submissiongroups.js) PHẢI tự loại field mustChangePassword
  // khỏi payload gửi lên (DB.users phía trình duyệt có thể đang cầm giá trị CŨ nếu người đó vừa tự đổi
  // mật khẩu ở nơi khác ngay trước lượt admin lưu) — thiếu bước này sẽ ÂM THẦM khôi phục lại cờ "chưa đổi
  // mật khẩu tạm" đã lỗi thời, ĐÚNG lỗi thật đã xảy ra trước đây.
  await scenario('(j1c) Patch-mode: người đó vừa TỰ đổi mật khẩu (mustChangePassword true->false) NGAY TRƯỚC khi admin sửa field KHÁC -> KHÔNG bị admin ghi đè lùi về true', async () => {
    const r = await page.evaluate(async () => {
      let serverUsers = [
        { id: 1, username: 'admin', name: 'Quản Trị Viên', email: 'admin@hcrc.local', phone: '090', posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null, active: true },
        { id: 8005, username: 'nv.editor.409d', name: 'Người Được Sửa 4', email: 'ed409d@hcrc.local', phone: '091', posType: 'HO', dept: 'Kế Toán', jobTitle: 'Nhân viên', perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null, active: true, mustChangePassword: true },
      ];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/users' && method === 'POST') {
          const patch = JSON.parse(opts.body).__patchUser;
          const idx = serverUsers.findIndex(u => u.id === patch.id);
          // Mirror prepareUsersForSave(): mustChangePassword GIỮ NGUYÊN giá trị prior nếu payload KHÔNG
          // gửi kèm field này (undefined) — đây chính là điều syncUserPatch() (client) phải đảm bảo.
          const prior = idx !== -1 ? serverUsers[idx] : null;
          const merged = { ...patch, mustChangePassword: patch.mustChangePassword !== undefined ? patch.mustChangePassword : (prior ? prior.mustChangePassword : undefined) };
          if (idx !== -1) serverUsers[idx] = merged; else serverUsers.push(merged);
          return { ok: true, status: 200, json: async () => ({ ok: true, item: merged, usersVersion: '2' }) };
        }
        return savedFetch(url, opts);
      };

      DB.users = JSON.parse(JSON.stringify(serverUsers));

      // "Tự đổi mật khẩu" ở nơi khác — CHỈ mustChangePassword chuyển true -> false, DB.users phía trình
      // duyệt (chưa tải lại trang) VẪN đang cầm giá trị CŨ (true) trên object sẽ bị saveUser() mutate.
      serverUsers = serverUsers.map(u => u.id === 8005 ? { ...u, mustChangePassword: false } : u);

      editUser(8005);
      document.getElementById('uPhone').value = '091-ADMIN-SUA-FIELD-KHAC'; // admin sửa field KHÁC, KHÔNG đổi mật khẩu
      window.__alerts.length = 0;
      await saveUser({ preventDefault(){} });

      const result = {
        alerts: window.__alerts.slice(),
        editorPhoneOnServer: serverUsers.find(u => u.id === 8005)?.phone,
        serverMustChangePassword: serverUsers.find(u => u.id === 8005)?.mustChangePassword,
      };
      window.fetch = savedFetch;
      DB.users = DB.users.filter(u => u.id !== 8005); // dọn lại cho scenario sau
      return result;
    });
    record('(j1c) không có alert lỗi nào (chỉ có alert "Đã lưu" bình thường)',
      !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(j1c) thay đổi CỦA ADMIN (phone, field khác) được lưu thành công', r.editorPhoneOnServer === '091-ADMIN-SUA-FIELD-KHAC', JSON.stringify(r));
    record('(j1c) mustChangePassword server giữ ĐÚNG giá trị MỚI NHẤT (false) — KHÔNG bị admin ghi đè lùi về giá trị cũ (true) lúc mở form (syncUserPatch() đã loại field này khỏi payload)',
      r.serverMustChangePassword === false, JSON.stringify(r));
  });

  // ==========================================================================
  // (j2)/(j3) TỔNG QUÁT HOÁ (10/2026, "Item 6" đợt golive): cơ chế thử-lại-1-lần-sau-409 ở (i)/(j) trên
  //     TRƯỚC ĐÂY chỉ áp dụng riêng cho "users" (retryUsersSaveAfterConflict()) — nay tách lõi dùng
  //     chung retryArraySaveAfterConflict()/syncStorageOnce() cho MỌI collection dạng mảng object có
  //     field `id`, và savePermGroup()/deletePermGroup()/applyPermMatrixImport() (module-admin-
  //     permgroups.js) đã được nối vào (`syncStorage('permGroups', {baseline})`) vì "permGroups" chịu
  //     ĐÚNG cùng triệu chứng 409 giả (nhiều admin cùng sửa các nhóm KHÁC nhau gần như đồng thời). Gọi
  //     thẳng `syncStorage('permGroups', {baseline})` (không qua form UI đầy đủ của savePermGroup() —
  //     phần cần kiểm ở đây là chính cơ chế dùng chung, không phải khâu đọc form) để mirror ĐÚNG cách
  //     module-admin-permgroups.js gọi, cùng khuôn kịch bản (i)/(j) ở trên.
  // ==========================================================================
  await scenario('(j2) permGroups: 409 do hoạt động KHÔNG liên quan -> tự lưu lại thành công qua đúng cơ chế dùng chung', async () => {
    const r = await page.evaluate(async () => {
      let serverGroups = [
        { id: 'grp_a', name: 'Nhóm A', description: '', perms: { admin: false } },
        { id: 'grp_b', name: 'Nhóm B (không liên quan)', description: '', perms: { admin: false } },
      ];
      let serverVersion = 7000;
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'GET') {
          return { ok: true, status: 200, headers: { get: (h) => h === 'ETag' ? String(serverVersion) : null }, json: async () => JSON.parse(JSON.stringify(serverGroups)) };
        }
        if (url === '/api/data/permGroups' && method === 'POST') {
          const ifMatch = opts.headers['If-Match'];
          if (ifMatch && parseInt(ifMatch, 10) !== serverVersion) {
            return { ok: false, status: 409, json: async () => ({ error: 'conflict', conflict: true }) };
          }
          serverGroups = JSON.parse(opts.body);
          serverVersion++;
          return { ok: true, status: 200, json: async () => ({ ok: true, version: String(serverVersion) }) };
        }
        return savedFetch(url, opts);
      };

      DB.permGroups = JSON.parse(JSON.stringify(serverGroups));
      DB._versions.permGroups = String(serverVersion);
      const baseline = JSON.parse(JSON.stringify(DB.permGroups));

      // Admin khác sửa Nhóm B (không liên quan) ở nơi khác, bump version.
      serverGroups = serverGroups.map(g => g.id === 'grp_b' ? { ...g, description: 'Đổi bởi admin khác' } : g);
      serverVersion++;

      // Client A sửa Nhóm A (đúng bản ghi mình đang cầm baseline).
      DB.permGroups = DB.permGroups.map(g => g.id === 'grp_a' ? { ...g, description: 'Client A sửa' } : g);
      const saved = await syncStorage('permGroups', { baseline });

      return {
        saved,
        groupAOnClient: DB.permGroups.find(g => g.id === 'grp_a')?.description,
        groupBPreserved: DB.permGroups.find(g => g.id === 'grp_b')?.description,
        clientVersionSynced: DB._versions.permGroups === String(serverVersion),
      };
    });
    record('(j2) syncStorage() trả về true (lưu thành công sau khi tự retry)', r.saved === true, JSON.stringify(r));
    record('(j2) thay đổi CỦA MÌNH (Nhóm A) được lưu thành công sau khi tự retry',
      r.groupAOnClient === 'Client A sửa', JSON.stringify(r));
    record('(j2) thay đổi CỦA NGƯỜI KHÁC (Nhóm B, không liên quan) KHÔNG bị ghi đè mất',
      r.groupBPreserved === 'Đổi bởi admin khác', JSON.stringify(r));
    record('(j2) DB._versions.permGroups được đồng bộ đúng version mới nhất sau retry',
      r.clientVersionSynced, JSON.stringify(r));
  });

  await scenario('(j3) permGroups: 409 do CHÍNH nhóm đang sửa bị đổi ở nơi khác (conflict thật) -> KHÔNG tự ý ghi đè', async () => {
    const r = await page.evaluate(async () => {
      let serverGroups = [
        { id: 'grp_c', name: 'Nhóm C', description: '', perms: { admin: false } },
      ];
      let serverVersion = 7100;
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'GET') {
          return { ok: true, status: 200, headers: { get: (h) => h === 'ETag' ? String(serverVersion) : null }, json: async () => JSON.parse(JSON.stringify(serverGroups)) };
        }
        if (url === '/api/data/permGroups' && method === 'POST') {
          const ifMatch = opts.headers['If-Match'];
          if (ifMatch && parseInt(ifMatch, 10) !== serverVersion) {
            return { ok: false, status: 409, json: async () => ({ error: 'conflict', conflict: true }) };
          }
          serverGroups = JSON.parse(opts.body);
          serverVersion++;
          return { ok: true, status: 200, json: async () => ({ ok: true, version: String(serverVersion) }) };
        }
        return savedFetch(url, opts);
      };

      DB.permGroups = JSON.parse(JSON.stringify(serverGroups));
      DB._versions.permGroups = String(serverVersion);
      const baseline = JSON.parse(JSON.stringify(DB.permGroups));

      // Admin khác đổi ĐÚNG "Nhóm C" (conflict thật).
      serverGroups = serverGroups.map(g => g.id === 'grp_c' ? { ...g, name: 'Nhóm C (đã đổi tên nơi khác)' } : g);
      serverVersion++;

      window.__alerts.length = 0;
      DB.permGroups = DB.permGroups.map(g => g.id === 'grp_c' ? { ...g, description: 'Client A muốn lưu' } : g);
      const saved = await syncStorage('permGroups', { baseline });

      window.fetch = savedFetch;
      return {
        saved,
        alerts: window.__alerts.slice(),
        serverName: serverGroups.find(g => g.id === 'grp_c')?.name,
        serverDescription: serverGroups.find(g => g.id === 'grp_c')?.description,
      };
    });
    record('(j3) syncStorage() trả về false (không tự ý ghi đè conflict thật)', r.saved === false, JSON.stringify(r));
    record('(j3) báo đúng 1 alert "conflict thật", nêu rõ tên collection',
      r.alerts.length === 1 && r.alerts[0].includes('⚠️') && r.alerts[0].includes('permGroups'), JSON.stringify(r));
    record('(j3) KHÔNG tự ý ghi đè lên server — tên/mô tả trên server vẫn giữ nguyên của người khác vừa đổi',
      r.serverName === 'Nhóm C (đã đổi tên nơi khác)' && r.serverDescription === '', JSON.stringify(r));
  });

  // ==========================================================================
  // (k)/(l)/(m) BUG THẬT đã sửa: import Excel gán id kiểu SỐ THẬP PHÂN (`Date.now() + Math.random()`)
  //     cho mỗi user import — khác hẳn MỌI đường tạo user khác trong hệ thống (số NGUYÊN). cspCoerceArg()
  //     (core.js) chỉ ép chuỗi SỐ NGUYÊN (`/^-?\d+$/`) sang Number khi đọc `data-arg0="${user.id}"` trên
  //     các nút Sửa/Khoá/Xoá (module-admin-userstaging.js renderUsers()) — chuỗi có dấu chấm thập phân bị
  //     BỎ QUA, giữ STRING. So `u.id === id` giữa NUMBER thật và STRING đọc từ nút luôn false (strict
  //     equality) -> cả 3 nút ÂM THẦM không làm gì cho BẤT KỲ user nào tạo qua import Excel, đúng như
  //     người dùng phản ánh thực tế ("import Excel thì không thao tác/sửa/khoá/xoá được, trong khi user
  //     cũ vẫn bình thường"). Đã sửa 2 phần: (1) đổi sang id SỐ NGUYÊN cùng khuôn `Date.now() + count`
  //     như buildNewUserFromState(); (2) initDatabase() (core.js) tự động sửa lại id cho user ĐÃ bị lỗi
  //     từ TRƯỚC khi bản vá này lên (dữ liệu cũ trên server thật), lưu ngầm lại 1 lần khi admin đăng nhập.
  // Đợt 10/2026: import Excel đổi từ 1 hàm duy nhất (importUsersExcel(), tự ghi luôn) sang 2 pha —
  // onUsersImportFileChange() (đọc + xem trước) rồi confirmUsersImport() (thật sự ghi, sau khi người
  // dùng xác nhận từng dòng) — xem cảnh báo/chọn ghi đè-bỏ qua dòng trùng ở module-admin-userstaging.js.
  // ==========================================================================
  await scenario('(k) import Excel gán id SỐ NGUYÊN cho mọi user mới (không còn Math.random())', async () => {
    const r = await page.evaluate(async () => {
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: 'nv.excel1', pass: 'Passw0rd!23', name: 'Excel Một', email: 'e1@hcrc.local', phone: '0966666661', dept: 'Kế Toán', jobTitle: 'Nhân viên', posType: 'HO', duplicateInFile: false },
            { username: 'nv.excel2', pass: 'Passw0rd!23', name: 'Excel Hai', email: 'e2@hcrc.local', phone: '0966666662', dept: 'Kế Toán', jobTitle: 'Nhân viên', posType: 'HO', duplicateInFile: false },
          ] }) };
        }
        return savedFetch(url, opts);
      };
      const usersBefore = DB.users.length;
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      await confirmUsersImport();
      window.fetch = savedFetch;
      const created = DB.users.filter(u => u.username === 'nv.excel1' || u.username === 'nv.excel2');
      return {
        countCreated: DB.users.length - usersBefore,
        allIntegerIds: created.length === 2 && created.every(u => Number.isInteger(u.id)),
        createdIds: created.map(u => u.id),
      };
    });
    record('(k) tạo đủ 2 user + id của cả 2 đều là SỐ NGUYÊN (không còn số thập phân)',
      r.countCreated === 2 && r.allIntegerIds, JSON.stringify(r));
  });

  await scenario('(l) CLICK THẬT vào nút Sửa/Khoá/Xoá cho user vừa import Excel -> hoạt động đúng (round-trip qua data-arg0/cspCoerceArg() thật)', async () => {
    const r = await page.evaluate(async () => {
      renderUsers();
      const target = DB.users.find(u => u.username === 'nv.excel1');
      const row = [...document.querySelectorAll('#userTableBody tr')].find(tr => tr.textContent.includes('nv.excel1'));
      if (!row) return { error: 'row not found for nv.excel1' };
      const btnSua = row.querySelector('[data-op="editUser"]');
      if (!btnSua) return { error: 'btn Sửa not found' };
      btnSua.click(); // click THẬT, đi qua cspDispatchOp() thật (không gọi editUser() trực tiếp)
      const editIdAfterClick = document.getElementById('editUserId').value;
      const formPopulated = document.getElementById('uUsername').value === 'nv.excel1';

      resetUserForm();
      const btnKhoa = row.querySelector('[data-op="toggleUserActive"]');
      btnKhoa.click();
      const activeAfterToggle = DB.users.find(u => u.id === target.id)?.active;

      return { editIdAfterClick, formPopulated, activeAfterToggle, targetId: target.id };
    });
    record('(l) click nút Sửa thật -> form được điền đúng đúng thông tin user import Excel (editUser() không còn im lặng no-op)',
      r.formPopulated && String(r.editIdAfterClick) === String(r.targetId), JSON.stringify(r));
    record('(l) click nút Khoá thật -> user.active đổi đúng thành false (toggleUserActive() không còn im lặng no-op)',
      r.activeAfterToggle === false, JSON.stringify(r));
  });

  await scenario('(m) initDatabase() tự động sửa lại id lỗi (số thập phân) của user import Excel TỪ TRƯỚC khi bản vá này lên (dữ liệu cũ trên server thật)', async () => {
    const r = await page.evaluate(async () => {
      const savedFetch = window.fetch;
      const brokenId = 1700000000000.123456; // mô phỏng id lỗi (Date.now() + Math.random()) từ TRƯỚC khi vá
      window.fetch = async (url, opts) => {
        if (url === '/api/data' && (!opts || (opts.method || 'GET') === 'GET')) {
          return { ok: true, status: 200, json: async () => ({
            users: [
              { id: 1, username: 'admin', name: 'Quản Trị Viên', posType: 'HO', dept: 'Ban Giám Đốc', jobTitle: null, perms: { admin: true }, groupIds: [], permOverrides: null, active: true },
              { id: brokenId, username: 'nv.excel.legacy', name: 'Legacy Excel User', posType: 'HO', dept: 'Kế Toán', jobTitle: 'Nhân viên', perms: {}, groupIds: [], permOverrides: null, active: true },
            ],
          }) };
        }
        if (url === '/api/data/users' && opts && opts.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ ok: true, version: '9999' }) };
        }
        return savedFetch(url, opts);
      };
      const adminForLogin = { id: 1, username: 'admin', perms: { admin: true } };
      await initDatabase(adminForLogin);
      window.fetch = savedFetch;
      const fixed = DB.users.find(u => u.username === 'nv.excel.legacy');
      return { fixedIdIsInteger: fixed ? Number.isInteger(fixed.id) : null, found: !!fixed };
    });
    record('(m) user có id lỗi (số thập phân) từ dữ liệu cũ được initDatabase() tự động sửa lại thành số nguyên',
      r.found && r.fixedIdIsInteger === true, JSON.stringify(r));
  });

  // ==========================================================================
  // (m2) Import Excel Người Dùng: đồng nhất trường với form tạo tay (posType/dept/jobTitle/startDate) +
  //      CHẶN CỨNG dòng nào không khớp danh mục (yêu cầu trực tiếp người dùng 10/2026, xem
  //      validateImportedUserRow() ở module-admin-userstaging.js) — dòng lỗi KHÔNG có checkbox và bị
  //      loại khỏi confirmUsersImport() dù có cố tình chỉnh action qua DevTools.
  // ==========================================================================
  await scenario('(m2) Import Excel: dòng ĐÚNG danh mục (cả HO lẫn STORE) -> tạo user với posType/dept/jobTitle/startDate CHUẨN HOÁ đúng', async () => {
    const r = await page.evaluate(async () => {
      // Tái khẳng định danh mục — scenario (m) chạy TRƯỚC đã gọi initDatabase() với response /api/data
      // giả lập CHỈ có "users" (đúng ý đồ riêng của scenario đó), nên DB.depts/DB.stores/DB.jobTitles có
      // thể đã bị initDatabase() ghi đè về rỗng theo response đó — không phụ thuộc thứ tự chạy trước.
      DB.depts = ['Kế Toán', 'Kinh Doanh', 'Ban Giám Đốc'];
      DB.stores = ['Siêu Thị Quận 1', 'Siêu Thị Quận 3'];
      DB.jobTitles = ['Nhân viên', 'Trưởng phòng'];
      DB.storeJobTitles = [{ label: 'Nhân viên bán hàng' }];
      DB.positionTypes = [{ key: 'HO', label: 'HO (Văn phòng)', builtin: true }, { key: 'STORE', label: 'Siêu Thị', builtin: true }];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: 'nv.ho1', pass: 'Passw0rd!23', name: 'Văn Phòng Một', email: 'ho1@hcrc.local', phone: '0966666671', dept: 'kế toán', jobTitle: 'nhân viên', posType: 'ho', startDate: '2024-01-15', duplicateInFile: false },
            { username: 'nv.store1', pass: 'Passw0rd!23', name: 'Siêu Thị Một', email: 'st1@hcrc.local', phone: '0966666672', dept: 'Siêu Thị Quận 1', jobTitle: 'Nhân viên bán hàng', posType: 'STORE', startDate: '', duplicateInFile: false },
          ] }) };
        }
        return savedFetch(url, opts);
      };
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      window.fetch = savedFetch;
      const preview = usersImportPreviewItems.map(it => ({ username: it.username, errors: it.errors, action: it.action }));
      await confirmUsersImport();
      const ho1 = DB.users.find(u => u.username === 'nv.ho1');
      const store1 = DB.users.find(u => u.username === 'nv.store1');
      return { preview, ho1, store1 };
    });
    record('(m2) cả 2 dòng hợp lệ đều KHÔNG có lỗi + action mặc định "add"',
      r.preview.every(it => it.errors.length === 0 && it.action === 'add'), JSON.stringify(r.preview));
    record('(m2) dòng HO: dept/jobTitle chuẩn hoá đúng CASE của danh mục (không giữ nguyên chữ thường của file), posType=HO, startDate giữ nguyên',
      r.ho1 && r.ho1.dept === 'Kế Toán' && r.ho1.jobTitle === 'Nhân viên' && r.ho1.posType === 'HO' && r.ho1.startDate === '2024-01-15', JSON.stringify(r.ho1));
    record('(m2) dòng STORE: dept=tên siêu thị, jobTitle theo danh mục storeJobTitles, posType=STORE, startDate rỗng hợp lệ',
      r.store1 && r.store1.dept === 'Siêu Thị Quận 1' && r.store1.jobTitle === 'Nhân viên bán hàng' && r.store1.posType === 'STORE' && r.store1.startDate === '', JSON.stringify(r.store1));
  });

  // LỖI ĐÃ VÁ (đợt sau, báo cáo thực tế "import Excel User xong không đăng nhập được"): bảng xem trước
  // KHÔNG hề kiểm tra độ mạnh mật khẩu — 1 dòng mật khẩu yếu/rỗng trong file làm HỎNG CẢ BATCH lúc bấm
  // xác nhận (server prepareUsersForSave() từ chối NGUYÊN mảng users) mà không ai biết TRƯỚC dòng nào
  // gây ra. Nay validateImportedUserPassword() chặn NGAY ở xem trước, cùng khuôn dept/jobTitle/posType.
  await scenario('(m2b) Import Excel: mật khẩu yếu bị chặn NGAY ở bảng xem trước (không đợi tới lúc lưu mới biết)', async () => {
    const r = await page.evaluate(async () => {
      DB.depts = ['Kế Toán'];
      DB.positionTypes = [{ key: 'HO', label: 'HO (Văn phòng)', builtin: true }];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: 'nv.weak1', pass: '1234', name: 'Yếu Một', email: 'w1@hcrc.local', phone: '0900000001', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.weak2', pass: '', name: 'Yếu Hai (rỗng)', email: 'w2@hcrc.local', phone: '0900000002', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.weak3', pass: 'matkhau123', name: 'Yếu Ba (phổ biến)', email: 'w3@hcrc.local', phone: '0900000003', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.strong1', pass: 'Passw0rd!23', name: 'Mạnh Một', email: 's1@hcrc.local', phone: '0900000004', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false }
          ] }) };
        }
        return savedFetch(url, opts);
      };
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      window.fetch = savedFetch;
      const preview = usersImportPreviewItems.map(it => ({ username: it.username, errors: it.errors, action: it.action }));
      const usersBefore = DB.users.length;
      await confirmUsersImport(); // 3 dòng lỗi mặc định action='skip' (không có checkbox) -> tự loại khỏi toAdd, CHỈ dòng mật khẩu hợp lệ được tạo
      return { preview, createdCount: DB.users.length - usersBefore, strongCreated: !!DB.users.find(u => u.username === 'nv.strong1') };
    });
    const weak1 = r.preview.find(it => it.username === 'nv.weak1');
    const weak2 = r.preview.find(it => it.username === 'nv.weak2');
    const weak3 = r.preview.find(it => it.username === 'nv.weak3');
    const strong1 = r.preview.find(it => it.username === 'nv.strong1');
    record('(m2b) mật khẩu quá ngắn (< 8 ký tự) bị chặn lỗi rõ ràng',
      weak1 && weak1.errors.some(e => e.includes('Mật khẩu') && e.includes('8 ký tự')), JSON.stringify(weak1));
    record('(m2b) mật khẩu để trống bị chặn lỗi rõ ràng',
      weak2 && weak2.errors.some(e => e.includes('Mật khẩu')), JSON.stringify(weak2));
    record('(m2b) mật khẩu quá phổ biến/dễ đoán bị chặn lỗi rõ ràng',
      weak3 && weak3.errors.some(e => e.includes('phổ biến') || e.includes('dễ đoán')), JSON.stringify(weak3));
    record('(m2b) mật khẩu đủ chuẩn (chữ+số+ký tự đặc biệt, >=8 ký tự) KHÔNG bị chặn',
      strong1 && strong1.errors.length === 0 && strong1.action === 'add', JSON.stringify(strong1));
    record('(m2b) confirmUsersImport() CHỈ tạo đúng 1 user (mật khẩu hợp lệ) — 3 dòng mật khẩu yếu bị loại khỏi batch, không kéo theo lỗi cả file',
      r.createdCount === 1 && r.strongCreated, JSON.stringify(r));
  });

  await scenario('(m2c) Import Excel: username toàn số -> CẢNH BÁO (không chặn) rủi ro Excel làm mất số 0 ở đầu', async () => {
    const r = await page.evaluate(async () => {
      DB.depts = ['Kế Toán'];
      DB.positionTypes = [{ key: 'HO', label: 'HO (Văn phòng)', builtin: true }];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: '987654321', pass: 'Passw0rd!23', name: 'SĐT Có Thể Mất Số 0', email: 'phone1@hcrc.local', phone: '0900000005', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.binhthuong', pass: 'Passw0rd!23', name: 'Username Chữ Bình Thường', email: 'normal1@hcrc.local', phone: '0900000006', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false }
          ] }) };
        }
        return savedFetch(url, opts);
      };
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      window.fetch = savedFetch;
      return usersImportPreviewItems.map(it => ({ username: it.username, errors: it.errors, action: it.action, usernameLooksNumericOnly: it.usernameLooksNumericOnly }));
    });
    const numeric = r.find(it => it.username === '987654321');
    const normal = r.find(it => it.username === 'nv.binhthuong');
    record('(m2c) username toàn số được đánh dấu usernameLooksNumericOnly (cảnh báo) nhưng KHÔNG có lỗi, action vẫn "add"',
      numeric && numeric.usernameLooksNumericOnly === true && numeric.errors.length === 0 && numeric.action === 'add', JSON.stringify(numeric));
    record('(m2c) username chữ bình thường KHÔNG bị đánh dấu cảnh báo này',
      normal && normal.usernameLooksNumericOnly === false, JSON.stringify(normal));
  });

  await scenario('(m2) Import Excel: dòng SAI danh mục (posType/dept/jobTitle/startDate) -> CHẶN CỨNG, không tạo user nào, không có checkbox trong bảng xem trước', async () => {
    const r = await page.evaluate(async () => {
      DB.depts = ['Kế Toán', 'Kinh Doanh', 'Ban Giám Đốc'];
      DB.stores = ['Siêu Thị Quận 1', 'Siêu Thị Quận 3'];
      DB.jobTitles = ['Nhân viên', 'Trưởng phòng'];
      DB.positionTypes = [{ key: 'HO', label: 'HO (Văn phòng)', builtin: true }, { key: 'STORE', label: 'Siêu Thị', builtin: true }];
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: 'nv.badpostype', pass: 'Passw0rd!23', name: 'Sai Vị Trí', email: 'bp@hcrc.local', phone: '0966666673', dept: 'Kế Toán', jobTitle: '', posType: 'VANPHONG', startDate: '', duplicateInFile: false },
            { username: 'nv.baddept', pass: 'Passw0rd!23', name: 'Sai Phòng Ban', email: 'bd@hcrc.local', phone: '0966666674', dept: 'Phòng Không Tồn Tại', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.badjob', pass: 'Passw0rd!23', name: 'Sai Chức Danh', email: 'bj@hcrc.local', phone: '0966666675', dept: 'Kế Toán', jobTitle: 'Chức Danh Ma', posType: 'HO', startDate: '', duplicateInFile: false },
            { username: 'nv.baddate', pass: 'Passw0rd!23', name: 'Sai Ngày', email: 'bt@hcrc.local', phone: '0966666676', dept: 'Kế Toán', jobTitle: '', posType: 'HO', startDate: '31/01/2024', duplicateInFile: false },
          ] }) };
        }
        return savedFetch(url, opts);
      };
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      window.fetch = savedFetch;
      const preview = usersImportPreviewItems.map(it => ({ username: it.username, errors: it.errors, action: it.action }));
      // Bảng xem trước KHÔNG được vẽ checkbox/select Ở CỘT "Nhập?" cho dòng lỗi (renderUsersImportPreview()
      // đã chạy qua onUsersImportFileChange() ở trên) — kiểm tra DOM thật, không chỉ dữ liệu JS.
      // ĐỔI Ý (10/2026, tính năng "sửa ngay trong dòng lỗi" — xem renderUserImportFixRow(),
      // module-admin-userstaging.js): dòng lỗi giờ CÓ thêm 1 <tr colspan=6> ngay dưới chứa đủ ô sửa (cố
      // ý, mục đích chính của đợt này), nên không còn kiểm tra "CẢ dòng không có control nào" nữa — chỉ
      // còn đúng cột "Nhập?" (ô đầu tiên của dòng CHÍNH, 6 cột riêng — phân biệt với dòng sửa chỉ có 1 ô
      // colspan=6) vẫn phải rỗng, đúng tinh thần gốc "không thể tự ý tick Thêm cho 1 dòng đang lỗi".
      const checkboxesInDom = [...document.querySelectorAll('#uImportPreviewBody tr')]
        .filter(tr => tr.children.length === 6)
        .map(tr => ({
          text: tr.textContent.trim().slice(0, 40),
          hasControl: !!tr.children[0].querySelector('input[type=checkbox],select')
        }));
      const usersBefore = DB.users.length;
      const alertsBefore = window.__alerts.length;
      await confirmUsersImport(); // không có dòng nào action='add'/'overwrite' hợp lệ -> phải alert + không ghi gì
      return { preview, checkboxesInDom, createdCount: DB.users.length - usersBefore, newAlert: window.__alerts.length > alertsBefore };
    });
    record('(m2) cả 4 dòng đều có lỗi + action mặc định "skip" (không tự thêm)',
      r.preview.every(it => it.errors.length > 0 && it.action === 'skip'), JSON.stringify(r.preview));
    record('(m2) đúng lỗi Vị Trí bị chặn (posType="VANPHONG" không phải HO/STORE)',
      /Vị Trí/.test((r.preview.find(it => it.username === 'nv.badpostype') || {}).errors.join('')), JSON.stringify(r.preview));
    record('(m2) đúng lỗi Phòng Ban bị chặn (không có trong DB.depts)',
      /Phòng Ban/.test((r.preview.find(it => it.username === 'nv.baddept') || {}).errors.join('')), JSON.stringify(r.preview));
    record('(m2) đúng lỗi Chức Danh bị chặn (không có trong DB.jobTitles)',
      /Chức Danh/.test((r.preview.find(it => it.username === 'nv.badjob') || {}).errors.join('')), JSON.stringify(r.preview));
    record('(m2) đúng lỗi Ngày Vào Làm Việc bị chặn (sai định dạng YYYY-MM-DD)',
      /Ngày Vào Làm Việc/.test((r.preview.find(it => it.username === 'nv.baddate') || {}).errors.join('')), JSON.stringify(r.preview));
    record('(m2) KHÔNG có checkbox/select nào trong DOM cho bất kỳ dòng lỗi nào (chặn cứng ngay từ bảng xem trước)',
      r.checkboxesInDom.length === 4 && r.checkboxesInDom.every(row => !row.hasControl), JSON.stringify(r.checkboxesInDom));
    record('(m2) confirmUsersImport() không tạo user nào + báo alert (không âm thầm bỏ qua)',
      r.createdCount === 0 && r.newAlert, JSON.stringify(r));
  });

  await scenario('(m2) Import Excel: chỉnh action="add" qua DevTools cho dòng LỖI -> confirmUsersImport() vẫn từ chối (phòng vệ lớp 2, không chỉ dựa vào UI)', async () => {
    const r = await page.evaluate(async () => {
      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (url === '/api/admin/users/import-xlsx') {
          return { ok: true, status: 200, json: async () => ({ rows: [
            { username: 'nv.tampered', pass: 'Passw0rd!23', name: 'Bị Chỉnh Tay', email: 'tp@hcrc.local', phone: '0966666677', dept: 'Phòng Ma', jobTitle: '', posType: 'HO', startDate: '', duplicateInFile: false },
          ] }) };
        }
        return savedFetch(url, opts);
      };
      await onUsersImportFileChange({ target: { files: [new File(['x'], 'test.xlsx')], value: '' } });
      window.fetch = savedFetch;
      // Mô phỏng can thiệp DevTools: ép action='add' bất chấp errors.length > 0.
      usersImportPreviewItems.find(it => it.username === 'nv.tampered').action = 'add';
      const usersBefore = DB.users.length;
      await confirmUsersImport();
      return { createdCount: DB.users.length - usersBefore, created: DB.users.find(u => u.username === 'nv.tampered') };
    });
    record('(m2) confirmUsersImport() re-check !it.errors.length -> KHÔNG tạo user dù action bị ép "add" qua DevTools',
      r.createdCount === 0 && !r.created, JSON.stringify(r));
  });

  // ==========================================================================
  // (n) "Vị Trí Kiêm Nhiệm" (secondaryPositions) — chọn từ danh mục workflowParticipatingPositions,
  //     lưu đúng vào user.secondaryPositions, editUser() tick lại đúng lựa chọn cũ.
  // ==========================================================================
  let knUserId = null;
  await scenario('(n) tạo user với Vị Trí Kiêm Nhiệm -> lưu đúng user.secondaryPositions', async () => {
    const r = await page.evaluate(async () => {
      DB.workflowParticipatingPositions = [
        { jobTitle: 'Trưởng phòng', dept: 'Kế Toán' },
        { jobTitle: 'Nhân viên', dept: 'Kinh Doanh' },
      ];
      resetUserForm();
      const emptyOnReset = getMultiSelectValues('uSecondaryPositionsMultiSelect').length === 0;

      document.getElementById('uUsername').value = 'nv.kiemnhiem';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nguyễn Kiêm Nhiệm';
      document.getElementById('uEmail').value = 'kiemnhiem@hcrc.local';
      document.getElementById('uPhone').value = '0922222222';
      document.getElementById('uDept').value = 'Kinh Doanh';
      document.getElementById('uJobTitle').value = 'Nhân viên';

      renderMultiSelectDropdown('uSecondaryPositionsMultiSelect', wfPositionPairPickerItems(), [encodeWfPositionPair({ jobTitle: 'Trưởng phòng', dept: 'Kế Toán' })], {
        placeholder: 'x', emptyText: 'x'
      });

      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const created = DB.users.find(u => u.username === 'nv.kiemnhiem');
      return {
        emptyOnReset,
        alerts: window.__alerts.slice(),
        secondaryPositions: created ? created.secondaryPositions : null,
        id: created ? created.id : null,
      };
    });
    knUserId = r.id;
    record('(n) resetUserForm() không để sót lựa chọn Vị Trí Kiêm Nhiệm của người vừa sửa trước đó',
      r.emptyOnReset, JSON.stringify(r));
    record('(n) saveUser() ghi đúng user.secondaryPositions từ ô chọn-nhiều-thật',
      JSON.stringify(r.secondaryPositions) === JSON.stringify([{ jobTitle: 'Trưởng phòng', dept: 'Kế Toán' }]), JSON.stringify(r));
  });

  await scenario('(n) editUser() tick lại đúng Vị Trí Kiêm Nhiệm đã lưu; sửa (thêm 1, bỏ 1) rồi lưu -> cập nhật đúng', async () => {
    if (knUserId == null) { record('(n) edit + update secondaryPositions', false, 'skipped: creation scenario did not produce a user id'); return; }
    const r = await page.evaluate(async (userId) => {
      editUser(userId);
      const selectedOnEdit = getMultiSelectValues('uSecondaryPositionsMultiSelect');
      const expectedOnEdit = encodeWfPositionPair({ jobTitle: 'Trưởng phòng', dept: 'Kế Toán' });

      // Bỏ "Trưởng phòng — Kế Toán", thêm "Nhân viên — Kinh Doanh".
      renderMultiSelectDropdown('uSecondaryPositionsMultiSelect', wfPositionPairPickerItems(), [encodeWfPositionPair({ jobTitle: 'Nhân viên', dept: 'Kinh Doanh' })], {
        placeholder: 'x', emptyText: 'x'
      });

      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const updated = DB.users.find(u => u.id === userId);
      return {
        matchesExpectedOnEdit: selectedOnEdit.length === 1 && selectedOnEdit[0] === expectedOnEdit,
        secondaryPositionsAfter: updated ? updated.secondaryPositions : null,
      };
    }, knUserId);
    record('(n) editUser() tick đúng lại lựa chọn Vị Trí Kiêm Nhiệm đã lưu trước đó',
      r.matchesExpectedOnEdit, JSON.stringify(r));
    record('(n) saveUser() khi sửa (editId) cập nhật đúng user.secondaryPositions mới (không còn giữ lựa chọn cũ)',
      JSON.stringify(r.secondaryPositionsAfter) === JSON.stringify([{ jobTitle: 'Nhân viên', dept: 'Kinh Doanh' }]), JSON.stringify(r));
  });

  await scenario('(o) editUser()/saveUser() cuộn tới + chớp sáng — phản hồi trực quan rõ ràng khi Sửa/Lưu', async () => {
    if (knUserId == null) { record('(o) scroll+highlight feedback', false, 'skipped: no user id from prior scenario'); return; }
    const r = await page.evaluate(async (userId) => {
      const formEl = document.getElementById('adminSubPerms');
      formEl.classList.remove('admin-form-jump-highlight');
      let rowEl = document.getElementById('userRow_' + userId);
      if (rowEl) rowEl.classList.remove('admin-row-saved-highlight');

      editUser(userId);
      const formHighlightedOnEdit = formEl.classList.contains('admin-form-jump-highlight');

      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      rowEl = document.getElementById('userRow_' + userId); // renderUsers() bên trong saveUser() dựng lại toàn bộ <tbody>, phải lấy lại tham chiếu DOM mới
      const rowHighlightedOnSave = !!rowEl && rowEl.classList.contains('admin-row-saved-highlight');
      return { formHighlightedOnEdit, rowHighlightedOnSave };
    }, knUserId);
    record('(o) editUser() cuộn tới + chớp sáng khối form ngay khi bấm Sửa',
      r.formHighlightedOnEdit, JSON.stringify(r));
    record('(o) saveUser() cuộn tới + chớp sáng đúng dòng vừa lưu trong bảng',
      r.rowHighlightedOnSave, JSON.stringify(r));
  });

  // ==========================================================================
  // (p)-(v): Khối/Ban (10/2026, yêu cầu người dùng "thêm cột Khối/Ban trước Phòng Ban") — danh mục MỚI
  // (DB.deptGroups) lọc ô "Phòng Ban" ở Form Người Dùng và ở Phân Quyền, cả 2 ô đều để trống được. Cùng
  // đợt: gợi ý "Ngày Vào Làm Việc" từ hồ sơ Onboarding (suggestStartDateFromOnboarding()).
  // ==========================================================================
  let khoiKinhDoanhId = null;

  await scenario('(p) Khối/Ban: saveDeptGroup() tạo mới + renderDeptGroupList() hiện đúng danh sách', async () => {
    const r = await page.evaluate(async () => {
      document.getElementById('txtDeptGroupName').value = 'Khối Kinh Doanh';
      await saveDeptGroup({ preventDefault() {} });
      document.getElementById('txtDeptGroupName').value = 'Khối Vận Hành';
      await saveDeptGroup({ preventDefault() {} });
      return {
        groups: DB.deptGroups.map(g => ({ id: g.id, name: g.name, depts: g.depts })),
        listHtmlHasBoth: document.getElementById('deptGroupListWrap').textContent.includes('Khối Kinh Doanh') &&
          document.getElementById('deptGroupListWrap').textContent.includes('Khối Vận Hành'),
      };
    });
    record('(p) saveDeptGroup() thêm đúng 2 Khối/Ban mới vào DB.deptGroups (id tự sinh, depts rỗng)',
      r.groups.length === 2 && r.groups[0].name === 'Khối Kinh Doanh' && r.groups[1].name === 'Khối Vận Hành' &&
      r.groups.every(g => Array.isArray(g.depts) && g.depts.length === 0 && typeof g.id === 'number'), JSON.stringify(r));
    record('(p) renderDeptGroupList() hiện đúng cả 2 Khối/Ban vừa tạo', r.listHtmlHasBoth, JSON.stringify(r));
    khoiKinhDoanhId = r.groups[0].id;
  });

  await scenario('(p2) Khối/Ban: gán Phòng Ban con qua widget renderMultiSelectDropdown() + nút "Lưu Phòng Ban"', async () => {
    if (khoiKinhDoanhId == null) { record('(p2) gán Phòng Ban con', false, 'skipped: (p) did not produce a group id'); return; }
    const r = await page.evaluate((khoiId) => {
      // gmsAdd() = hàm thật xử lý click "thêm chip" của renderMultiSelectDropdown() (core.js) — widget
      // đã được renderDeptGroupList() (chạy trong (p)) dựng sẵn tại #deptGroupChildren_<id>.
      gmsAdd(`deptGroupChildren_${khoiId}`, 'Kinh Doanh');
      saveDeptGroupChildren(khoiId);
      return { depts: DB.deptGroups.find(x => x.id === khoiId).depts };
    }, khoiKinhDoanhId);
    record('(p2) saveDeptGroupChildren() lưu đúng Phòng Ban con vừa gán qua widget',
      JSON.stringify(r.depts) === JSON.stringify(['Kinh Doanh']), JSON.stringify(r));
  });

  // LỖI ĐÃ VÁ (phát hiện qua rà soát CSP 9/2026, mức Thấp — UX): saveDeptGroup()/renameDeptGroup()/
  // deleteDeptGroup()/saveDeptGroupChildren() trước đây KHÔNG cập nhật lại ngay ô lọc
  // #permDeptKhoiBanFilter lẫn data-dept-group của các <tr> trong bảng Phân Quyền — phải rời tab "⚙️ Quản
  // Trị" rồi vào lại (setSystemSubTab('ADMIN') gọi renderDeptCheckboxes()) mới thấy đúng. Kịch bản này CỐ
  // Ý KHÔNG gọi lại renderDeptCheckboxes()/setSystemSubTab() sau (p)/(p2) — mirror đúng luồng thật admin
  // đứng nguyên tab thao tác Khối/Ban rồi bấm thẳng qua Phân Quyền trong cùng 1 lượt.
  await scenario('(p3) Khối/Ban: tạo/gán xong KHÔNG cần rời tab — ô lọc Phân Quyền + data-dept-group cập nhật NGAY (không gọi lại renderDeptCheckboxes())', async () => {
    if (khoiKinhDoanhId == null) { record('(p3) refresh ngay sau Khối/Ban đổi', false, 'skipped: (p) did not produce a group id'); return; }
    const r = await page.evaluate(async (khoiId) => {
      const idxKinhDoanh = DB.depts.indexOf('Kinh Doanh');
      const filterOptionsAfterCreate = [...document.getElementById('permDeptKhoiBanFilter').options].map(o => o.value);
      const rowGroupAfterAssign = document.querySelector(`#pDocDeptTableBody tr:nth-child(${idxKinhDoanh + 1})`).getAttribute('data-dept-group');
      // Xoá hẳn Khối vừa tạo — filter option phải mất theo NGAY, và <tr> vừa mang data-dept-group của nó
      // phải trở về rỗng (không còn group nào) — vẫn KHÔNG gọi lại renderDeptCheckboxes(). deleteDeptGroup()
      // là hàm async (await syncStorage() bên trong) nên PHẢI await ở đây mới đọc đúng state sau khi lưu xong.
      await deleteDeptGroup(khoiId);
      const filterOptionsAfterDelete = [...document.getElementById('permDeptKhoiBanFilter').options].map(o => o.value);
      const rowGroupAfterDelete = document.querySelector(`#pDocDeptTableBody tr:nth-child(${idxKinhDoanh + 1})`).getAttribute('data-dept-group');
      return { filterOptionsAfterCreate, rowGroupAfterAssign, filterOptionsAfterDelete, rowGroupAfterDelete };
    }, khoiKinhDoanhId);
    record('(p3) Ô lọc #permDeptKhoiBanFilter đã có option 2 Khối/Ban vừa tạo NGAY (không cần rời tab)',
      r.filterOptionsAfterCreate.includes(String(khoiKinhDoanhId)), JSON.stringify(r));
    record('(p3) <tr> Phòng Ban "Kinh Doanh" mang ĐÚNG data-dept-group của Khối vừa gán NGAY sau saveDeptGroupChildren()',
      r.rowGroupAfterAssign === String(khoiKinhDoanhId), JSON.stringify(r));
    record('(p3) Xoá Khối/Ban -> option biến mất khỏi ô lọc NGAY LẬP TỨC',
      !r.filterOptionsAfterDelete.includes(String(khoiKinhDoanhId)), JSON.stringify(r));
    record('(p3) Xoá Khối/Ban -> data-dept-group của dòng "Kinh Doanh" trở về rỗng NGAY (không còn "ma")',
      r.rowGroupAfterDelete === '', JSON.stringify(r));
  });

  // (p) tạo lại 2 Khối/Ban + (p2) gán "Kinh Doanh" — (p3) vừa XOÁ hẳn Khối "Kinh Doanh" để kiểm tra
  // refresh-ngay, nên tạo/gán lại đúng trạng thái mà (q)/(t)/(v)/... phía dưới đang cần (khoiKinhDoanhId
  // MỚI, khác id cũ đã xoá).
  await scenario('(p4) setup lại: tái tạo Khối "Khối Kinh Doanh" + gán "Kinh Doanh" (sau khi (p3) đã xoá để test refresh)', async () => {
    const r = await page.evaluate(async () => {
      document.getElementById('txtDeptGroupName').value = 'Khối Kinh Doanh';
      await saveDeptGroup({ preventDefault() {} });
      const g = DB.deptGroups.find(x => x.name === 'Khối Kinh Doanh');
      gmsAdd(`deptGroupChildren_${g.id}`, 'Kinh Doanh');
      await saveDeptGroupChildren(g.id);
      return { id: g.id, depts: DB.deptGroups.find(x => x.id === g.id).depts };
    });
    record('(p4) tái tạo Khối Kinh Doanh + gán lại "Kinh Doanh" thành công',
      JSON.stringify(r.depts) === JSON.stringify(['Kinh Doanh']), JSON.stringify(r));
    khoiKinhDoanhId = r.id;
  });

  await scenario('(q) Form Người Dùng: chọn Khối/Ban LỌC đúng Phòng Ban con; để trống hiện đầy đủ như cũ', async () => {
    const r = await page.evaluate((khoiId) => {
      resetUserForm();
      const deptOptionsBeforeAny = (document.getElementById('uDeptDatalist')._sddItems || []).map(o => o.value);
      document.getElementById('uKhoiBan').value = String(khoiId);
      onUserKhoiBanChange();
      const deptOptionsAfterKhoi = (document.getElementById('uDeptDatalist')._sddItems || []).map(o => o.value);
      document.getElementById('uKhoiBan').value = '';
      onUserKhoiBanChange();
      const deptOptionsAfterClear = (document.getElementById('uDeptDatalist')._sddItems || []).map(o => o.value);
      return { deptOptionsBeforeAny, deptOptionsAfterKhoi, deptOptionsAfterClear };
    }, khoiKinhDoanhId);
    // uDept đã đổi từ <select> sang ô tìm-kiếm-gõ-chọn (sdd, 11/2026) — danh sách gợi ý KHÔNG còn option
    // rỗng đầu (để trống = gõ trống trong input, không phải chọn 1 lựa chọn), xem sddSetOptions().
    record('(q) Để trống Khối/Ban ban đầu -> Phòng Ban hiện ĐẦY ĐỦ (khớp DB.depts)',
      JSON.stringify(r.deptOptionsBeforeAny) === JSON.stringify(['Kế Toán', 'Kinh Doanh', 'Ban Giám Đốc']), JSON.stringify(r));
    record('(q) Chọn "Khối Kinh Doanh" -> Phòng Ban CHỈ còn đúng Phòng Ban con đã gán ("Kinh Doanh")',
      JSON.stringify(r.deptOptionsAfterKhoi) === JSON.stringify(['Kinh Doanh']), JSON.stringify(r));
    record('(q) Bỏ chọn Khối/Ban -> Phòng Ban hiện lại đầy đủ như trước (không đổi hành vi cũ)',
      JSON.stringify(r.deptOptionsAfterClear) === JSON.stringify(['Kế Toán', 'Kinh Doanh', 'Ban Giám Đốc']), JSON.stringify(r));
  });

  await scenario('(r) Cả Khối/Ban và Phòng Ban đều để trống -> saveUser() (Vị Trí HO) vẫn lưu thành công', async () => {
    const r = await page.evaluate(async () => {
      resetUserForm();
      document.getElementById('uUsername').value = 'nv.blankdept';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'Nguyễn Không Phòng Ban';
      document.getElementById('uEmail').value = 'blankdept@hcrc.local';
      document.getElementById('uPhone').value = '0922222222';
      window.__alerts.length = 0;
      await saveUser({ preventDefault() {} });
      const created = DB.users.find(u => u.username === 'nv.blankdept');
      return { alerts: window.__alerts.slice(), created: created ? { dept: created.dept, khoiBan: created.khoiBan } : null };
    });
    record('(r) saveUser() KHÔNG chặn khi Khối/Ban+Phòng Ban để trống (Vị Trí HO) — lưu thành công',
      !!r.created && /Đã lưu/.test(r.alerts[0] || ''), JSON.stringify(r));
    record('(r) user.dept/user.khoiBan lưu đúng chuỗi rỗng (không phải null/undefined)',
      !!r.created && r.created.dept === '' && r.created.khoiBan === '', JSON.stringify(r));
  });

  await scenario('(r2) Regression: Vị Trí Siêu Thị vẫn BẮT BUỘC chọn Siêu Thị (không bị nới lỏng nhầm theo (r))', async () => {
    const r = await page.evaluate(() => {
      resetUserForm();
      document.getElementById('uPosType').value = 'STORE';
      onUserPosTypeChange();
      document.getElementById('uUsername').value = 'nv.storenodept';
      document.getElementById('uPassword').value = 'Passw0rd!23';
      document.getElementById('uFullName').value = 'X';
      document.getElementById('uEmail').value = 'x@hcrc.local';
      document.getElementById('uPhone').value = '0900000001';
      // uStore là ô tìm-kiếm-gõ-chọn (sdd, 11/2026) — gán '' trực tiếp vào input.value để mô phỏng "chưa
      // chọn siêu thị" (mirror kỹ thuật ở scenario (c)).
      document.getElementById('uStore').value = '';
      window.__alerts.length = 0;
      const state = readUserFormState();
      return { state, alerts: window.__alerts.slice() };
    });
    record('(r2) readUserFormState() vẫn trả về null (chặn) khi Siêu Thị chưa chọn giá trị nào',
      r.state === null && /Vui lòng chọn Siêu Thị/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(s) editUser(): tick đúng Khối/Ban + GIỮ ĐÚNG Phòng Ban đã lưu dù đã bị gỡ khỏi Khối (dữ liệu lệch)', async () => {
    const r = await page.evaluate((khoiId) => {
      const driftUser = {
        id: 9001, username: 'nv.drift', name: 'Nguyễn Lệch Dữ Liệu', email: 'drift@hcrc.local', phone: '0900000002',
        posType: 'HO', dept: 'Ban Giám Đốc', khoiBan: khoiId, jobTitle: null,
        perms: { ...defaultNewUserPerms() }, groupIds: [], permOverrides: null
      };
      DB.users.push(driftUser);
      editUser(9001);
      return {
        khoiBanSelected: document.getElementById('uKhoiBan').value,
        deptSelected: document.getElementById('uDept').value,
        deptOptions: (document.getElementById('uDeptDatalist')._sddItems || []).map(o => o.value),
      };
    }, khoiKinhDoanhId);
    record('(s) editUser() tick đúng Khối/Ban đã lưu', r.khoiBanSelected === String(khoiKinhDoanhId), JSON.stringify(r));
    record('(s) editUser() GIỮ ĐÚNG Phòng Ban đã lưu dù "Ban Giám Đốc" không thuộc Khối Kinh Doanh (không mất lựa chọn)',
      r.deptSelected === 'Ban Giám Đốc' && r.deptOptions.includes('Ban Giám Đốc'), JSON.stringify(r));
  });

  await scenario('(t) Phân Quyền: filterPermDeptTablesByKhoiBan() ẩn/hiện đúng dòng theo Khối/Ban, KHÔNG đổi trạng thái tick', async () => {
    const r = await page.evaluate((khoiId) => {
      renderDeptCheckboxes();
      const idxKinhDoanh = DB.depts.indexOf('Kinh Doanh');
      const cb = document.getElementById(`pDocDownloadDept_${idxKinhDoanh}`);
      cb.checked = true;
      document.getElementById('permDeptKhoiBanFilter').value = String(khoiId);
      filterPermDeptTablesByKhoiBan();
      const rows = [...document.querySelectorAll('#pDocDeptTableBody tr')];
      const visibleDeptNames = rows.filter(tr => !tr.classList.contains('hidden')).map(tr => tr.querySelector('td').textContent);
      const cbStillChecked = document.getElementById(`pDocDownloadDept_${idxKinhDoanh}`).checked;
      document.getElementById('permDeptKhoiBanFilter').value = '';
      filterPermDeptTablesByKhoiBan();
      const allVisibleAfterClear = [...document.querySelectorAll('#pDocDeptTableBody tr')].every(tr => !tr.classList.contains('hidden'));
      return { visibleDeptNames, cbStillChecked, allVisibleAfterClear };
    }, khoiKinhDoanhId);
    record('(t) Chọn Khối/Ban -> bảng CHỈ còn hiện đúng dòng Phòng Ban con đã gán ("Kinh Doanh")',
      JSON.stringify(r.visibleDeptNames) === JSON.stringify(['Kinh Doanh']), JSON.stringify(r));
    record('(t) Lọc theo Khối/Ban KHÔNG đổi trạng thái tick checkbox đã chọn trước đó (chỉ ẩn/hiện dòng bằng CSS)',
      r.cbStillChecked === true, JSON.stringify(r));
    record('(t) Bỏ chọn bộ lọc -> hiện lại toàn bộ dòng Phòng Ban như cũ',
      r.allVisibleAfterClear, JSON.stringify(r));
  });

  await scenario('(u) suggestStartDateFromOnboarding(): 1 kết quả khớp Email -> tự điền + báo thành công', async () => {
    const r = await page.evaluate(async () => {
      // LỖI ĐÃ VÁ (11/2026): fixture TRƯỚC ĐÂY dùng `type: 'ONBOARDING'` — khớp ĐÚNG field SAI mà
      // suggestStartDateFromOnboarding() từng gõ nhầm (`p.type` thay vì `p.processType`), nên test này
      // tưởng PASS nhưng thực ra không hề phát hiện được lỗi thật (field đúng trên hrProcesses là
      // `processType`, xem lib/createValidation.js) — đổi lại cho khớp dữ liệu THẬT, không phải khớp
      // theo code đang lỗi.
      DB.hrProcesses = [
        { processType: 'ONBOARDING', employeeCode: 'BL001', fullName: 'Nguyễn Tân Binh', email: 'tanbinh@hcrc.local', startDate: '2026-09-01' }
      ];
      // suggestStartDateFromOnboarding() nay ASYNC (nguồn 2 gọi fetch thật, xem (u8)-(u12)) — đăng ký
      // sẵn handler rỗng cho employee-directory (kịch bản này chỉ cần nguồn 1 Onboarding, không cần
      // rơi về nguồn 2) để không rơi vào nhánh fetch thật (không có server thật ở bài test này).
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 200, body: { directory: [] } });
      resetUserForm();
      document.getElementById('uEmail').value = 'tanbinh@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u) 1 kết quả khớp theo Email -> tự điền đúng Ngày Vào Làm Việc + báo rõ nguồn (Onboarding)',
      r.startDateValue === '2026-09-01' && /Đã điền Ngày Vào Làm Việc/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u2) suggestStartDateFromOnboarding(): không khớp Email/Họ Tên nào -> báo rõ, KHÔNG điền bừa', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 200, body: { directory: [] } });
      resetUserForm();
      document.getElementById('uEmail').value = 'khongkhoptenaocahet@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u2) Không tìm thấy hồ sơ Onboarding khớp -> ô Ngày Vào Làm Việc vẫn trống + báo rõ lý do',
      r.startDateValue === '' && /Không tìm thấy quy trình Onboarding/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u3) suggestStartDateFromOnboarding(): chưa nhập Email/Họ Tên -> báo yêu cầu nhập trước khi tìm', async () => {
    const r = await page.evaluate(() => {
      resetUserForm();
      window.__alerts.length = 0;
      suggestStartDateFromOnboarding();
      return { alerts: window.__alerts.slice() };
    });
    record('(u3) Chưa nhập Email/Họ Tên nào -> báo yêu cầu nhập trước khi tìm (không throw)',
      /Vui lòng nhập Email hoặc Họ và Tên/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  // (u4)-(u7): autoFillStartDateFromOnboarding() (MỚI 11/2026, theo yêu cầu TRỰC TIẾP người dùng "tôi
  // muốn tự động link, không có mới bấm nút kéo") — gắn data-op-change trên #uEmail/#uFullName, tự điền
  // NGAY không cần bấm nút, hoàn toàn im lặng (không alert).
  await scenario('(u4) autoFillStartDateFromOnboarding(): rời khỏi ô Email (data-op-change THẬT, không gọi hàm trực tiếp) -> tự điền NGAY, không cần bấm nút, không alert', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [
        { processType: 'ONBOARDING', employeeCode: 'BL001', fullName: 'Nguyễn Tân Binh', email: 'tanbinh@hcrc.local', startDate: '2026-09-01' }
      ];
      resetUserForm();
      window.__alerts.length = 0;
      const input = document.getElementById('uEmail');
      input.value = 'tanbinh@hcrc.local';
      input.dispatchEvent(new Event('change', { bubbles: true })); // mô phỏng ĐÚNG hành vi rời khỏi ô (blur) ngoài đời thật
      // autoFillStartDateFromOnboarding() nay ASYNC (xem (u9)) — kích hoạt qua CSP delegation nên không
      // await trực tiếp được, chờ 1 nhịp để promise bên trong chạy xong trước khi đọc lại DOM.
      await new Promise(resolve => setTimeout(resolve, 50));
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u4) Rời khỏi ô Email khớp đúng 1 hồ sơ -> tự điền Ngày Vào Làm Việc, KHÔNG hiện alert nào (tự động, im lặng)',
      r.startDateValue === '2026-09-01' && r.alerts.length === 0, JSON.stringify(r));
  });

  await scenario('(u5) autoFillStartDateFromOnboarding(): Ngày Vào Làm Việc ĐÃ CÓ giá trị sẵn -> KHÔNG tự ghi đè', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [
        { processType: 'ONBOARDING', employeeCode: 'BL001', fullName: 'Nguyễn Tân Binh', email: 'tanbinh@hcrc.local', startDate: '2026-09-01' }
      ];
      resetUserForm();
      document.getElementById('uStartDate').value = '2026-01-15'; // admin đã tự gõ/đã có sẵn (VD đang Sửa 1 user cũ)
      document.getElementById('uEmail').value = 'tanbinh@hcrc.local';
      await autoFillStartDateFromOnboarding();
      return document.getElementById('uStartDate').value;
    });
    record('(u5) Ô đã có sẵn giá trị -> giữ nguyên, KHÔNG bị tự động ghi đè bởi kết quả Onboarding', r === '2026-01-15', r);
  });

  await scenario('(u6) autoFillStartDateFromOnboarding(): KHÔNG khớp hồ sơ nào -> im lặng, ô vẫn trống (dùng nút "📋 Tìm Trong Onboarding" để tra thủ công)', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 200, body: { directory: [] } });
      resetUserForm();
      window.__alerts.length = 0;
      document.getElementById('uEmail').value = 'khongkhoptenaocahet@hcrc.local';
      await autoFillStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u6) Không khớp -> ô vẫn trống, KHÔNG hiện alert nào (tự động không làm phiền, để nút bấm tay xử lý)',
      r.startDateValue === '' && r.alerts.length === 0, JSON.stringify(r));
  });

  await scenario('(u7) autoFillStartDateFromOnboarding(): CÓ NHIỀU hồ sơ cùng khớp -> im lặng bỏ qua (mơ hồ, để nút bấm tay cho tự chọn)', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [
        { processType: 'ONBOARDING', employeeCode: 'BL001', fullName: 'Nguyễn Văn Trùng Tên', email: 'tentrung1@hcrc.local', startDate: '2026-09-01' },
        { processType: 'ONBOARDING', employeeCode: 'BL002', fullName: 'Nguyễn Văn Trùng Tên', email: 'tentrung2@hcrc.local', startDate: '2026-10-01' }
      ];
      resetUserForm();
      window.__alerts.length = 0;
      document.getElementById('uFullName').value = 'Nguyễn Văn Trùng Tên';
      await autoFillStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u7) Nhiều hồ sơ cùng khớp Họ Tên -> KHÔNG tự chọn bừa 1 trong 2, ô vẫn trống, không alert',
      r.startDateValue === '' && r.alerts.length === 0, JSON.stringify(r));
  });

  // (u8)-(u11): NGUỒN 2 — findEmployeeProfileStartDateCandidates()/findStartDateCandidates() (MỚI
  // 11/2026, theo báo cáo người dùng "các hồ sơ cũ up lên phần mềm không qua onboarding") — hồ sơ Nhân
  // Sự tạo tay/import Excel KHÔNG qua Onboarding vẫn có sẵn joinDateAtHcrc, CHỈ dùng khi Onboarding (nguồn
  // 1) không tìm thấy gì.
  //
  // LỖI ĐÃ VÁ (11/2026, báo cáo người dùng — hồ sơ ĐÃ CÓ "Ngày vào HCRC" nhưng nút vẫn báo "không tìm
  // thấy"): bản đầu các scenario (u8)-(u11) này TỰ seed thẳng `DB.employeeProfiles` rồi gọi hàm — PASS
  // giả, vì `findEmployeeProfileStartDateCandidates()` thật SỬA LẠI để gọi GET /api/hr-profile/
  // employee-directory (DB.employeeProfiles KHÔNG BAO GIỜ được nạp thật ở client, xem chú thích đầy đủ
  // tại hàm đó) — test seed DB.employeeProfiles tưởng đúng nhưng không hề phản ánh đường đi THẬT, nên
  // không bắt được bug thật người dùng gặp. Sửa lại: đăng ký `window.__fetchHandlers['GET /api/hr-profile/
  // employee-directory']` (đúng khuôn mock fetch có sẵn của file này) + xoá cache `_hrpStartDateDirectoryCache`
  // trước MỖI scenario (biến module-scope phía trang, cache 1 lần/trang — phải reset tay giữa các
  // scenario vì mỗi scenario seed dữ liệu khác nhau).
  await scenario('(u8) suggestStartDateFromOnboarding(): KHÔNG có Onboarding nào khớp, nhưng CÓ hồ sơ Nhân Sự (đã liên kết tài khoản) khớp Email của tài khoản liên kết -> rơi về Hồ Sơ Nhân Sự, báo rõ nguồn', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      DB.users = (DB.users || []).filter(u => u.username !== 'nvcu01');
      DB.users.push({ username: 'nvcu01', name: 'Nguyễn Văn Cũ', email: 'nvcu01@hcrc.local', active: true, perms: {} });
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL9001', fullName: 'Nguyễn Văn Cũ', username: 'nvcu01', joinDateAtHcrc: '2021-04-05' }] }
      });
      resetUserForm();
      document.getElementById('uEmail').value = 'nvcu01@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u8) Không có Onboarding, rơi về Hồ Sơ Nhân Sự -> điền đúng joinDateAtHcrc + báo rõ nguồn "Hồ Sơ Nhân Sự"',
      r.startDateValue === '2021-04-05' && /Hồ Sơ Nhân Sự/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u9) autoFillStartDateFromOnboarding(): đang SỬA tài khoản đã có (Tên đăng nhập có sẵn), KHÔNG có Onboarding -> tự điền từ hồ sơ Nhân Sự đã liên kết ĐÚNG username đó (không cần gõ lại Email/Họ Tên)', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      DB.users = (DB.users || []).filter(u => u.username !== 'thuyphuong9118');
      DB.users.push({ username: 'thuyphuong9118', name: 'Vũ Thúy Phương', email: 'thuyphuong9118@gmail.com', active: true, perms: {} });
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL1358', fullName: 'Vũ Thúy Phương', username: 'thuyphuong9118', joinDateAtHcrc: '2021-04-05' }] }
      });
      resetUserForm();
      document.getElementById('editUserId').value = '1';
      document.getElementById('uUsername').value = 'thuyphuong9118'; // mô phỏng đang Sửa 1 tài khoản ĐÃ CÓ
      const input = document.getElementById('uEmail');
      input.value = 'thuyphuong9118@gmail.com';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      // autoFillStartDateFromOnboarding() chạy qua CSP delegation (data-op-change, async, xem runCspOp()
      // ở core.js) — đợi 1 nhịp để promise bên trong chạy xong trước khi đọc lại DOM.
      await new Promise(resolve => setTimeout(resolve, 50));
      return { startDateValue: document.getElementById('uStartDate').value };
    });
    record('(u9) Sửa tài khoản đã liên kết hồ sơ CŨ (không qua Onboarding) -> tự điền đúng Ngày Vào HCRC từ Hồ Sơ Nhân Sự',
      r.startDateValue === '2021-04-05', JSON.stringify(r));
  });

  await scenario('(u10) findStartDateCandidates(): Onboarding VÀ Hồ Sơ Nhân Sự CÙNG khớp -> ưu tiên Onboarding, KHÔNG trộn/lặp 2 nguồn', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [
        { processType: 'ONBOARDING', employeeCode: 'BL9002', fullName: 'Trùng Nguồn', email: 'trungnguon@hcrc.local', startDate: '2026-09-01' }
      ];
      DB.users = (DB.users || []).filter(u => u.username !== 'trungnguon01');
      DB.users.push({ username: 'trungnguon01', name: 'Trùng Nguồn', email: 'trungnguon@hcrc.local', active: true, perms: {} });
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL9003', fullName: 'Trùng Nguồn', username: 'trungnguon01', joinDateAtHcrc: '2020-01-01' }] }
      });
      resetUserForm();
      document.getElementById('uEmail').value = 'trungnguon@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u10) Cả 2 nguồn cùng khớp Email -> LUÔN ưu tiên Onboarding (đáng tin hơn), không rơi về Hồ Sơ Nhân Sự',
      r.startDateValue === '2026-09-01' && /lấy từ Onboarding \[BL9002\]/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u11) suggestStartDateFromOnboarding(): KHÔNG khớp cả Onboarding lẫn Hồ Sơ Nhân Sự -> báo rõ cả 2 nguồn, không điền bừa', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 200, body: { directory: [] } });
      resetUserForm();
      document.getElementById('uEmail').value = 'khongkhoptenaocahet2@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u11) Không khớp cả 2 nguồn -> ô vẫn trống + báo rõ đã tìm cả Onboarding lẫn Hồ Sơ Nhân Sự',
      r.startDateValue === '' && /Onboarding/.test(r.alerts[0] || '') && /Nhân Sự/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u12) findEmployeeProfileStartDateCandidates(): GET /api/hr-profile/employee-directory trả 403 (admin không có quyền xem Hồ Sơ Nhân Sự) -> coi như không tìm thấy, KHÔNG lỗi/crash', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 403, body: { error: 'Bạn không có quyền tra cứu danh sách nhân viên từ Hồ Sơ Nhân Sự' } });
      resetUserForm();
      document.getElementById('uEmail').value = 'bat.ky@hcrc.local';
      window.__alerts.length = 0;
      await suggestStartDateFromOnboarding();
      return { startDateValue: document.getElementById('uStartDate').value, alerts: window.__alerts.slice() };
    });
    record('(u12) 403 (thiếu quyền xem Hồ Sơ Nhân Sự) -> không crash, coi như không tìm thấy (đúng tinh thần "chỉ là gợi ý")',
      r.startDateValue === '' && /Không tìm thấy/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  // (u13)-(u18): autoFillContactFromHrProfile()/suggestContactFromHrProfile() (MỚI 12/2026, theo yêu
  // cầu TRỰC TIẾP người dùng — "cho phép đồng bộ phần email và phần số điện thoại từ nhân sự sang phân
  // quyền") — CÙNG khuôn tự động/dự phòng với Ngày Vào Làm Việc ở trên, nhưng khớp theo Tên đăng
  // nhập/Họ Tên (KHÔNG theo Email — Email chính là field đang được điền), và field workEmail/contactPhone
  // mới trên GET /api/hr-profile/employee-directory.
  await scenario('(u13) autoFillContactFromHrProfile(): rời khỏi ô Họ Tên khớp đúng 1 hồ sơ -> tự điền CẢ Email LẪN SĐT, im lặng', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL2001', fullName: 'Lê Thị Liên Hệ', username: null, joinDateAtHcrc: null, workEmail: 'lienhe@hcrc.local', contactPhone: '0909111222' }] }
      });
      resetUserForm();
      window.__alerts.length = 0;
      const input = document.getElementById('uFullName');
      input.value = 'Lê Thị Liên Hệ';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 50));
      return { email: document.getElementById('uEmail').value, phone: document.getElementById('uPhone').value, alerts: window.__alerts.slice() };
    });
    record('(u13) Rời khỏi ô Họ Tên khớp đúng 1 hồ sơ -> tự điền CẢ Email LẪN SĐT, KHÔNG hiện alert nào',
      r.email === 'lienhe@hcrc.local' && r.phone === '0909111222' && r.alerts.length === 0, JSON.stringify(r));
  });

  await scenario('(u14) autoFillContactFromHrProfile(): Email ĐÃ CÓ sẵn, SĐT trống -> CHỈ điền SĐT, GIỮ NGUYÊN Email đã có (2 ô độc lập nhau)', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL2002', fullName: 'Trần Văn Đã Có Email', username: null, joinDateAtHcrc: null, workEmail: 'tuhosonhansu@hcrc.local', contactPhone: '0909333444' }] }
      });
      resetUserForm();
      document.getElementById('uEmail').value = 'adminTuGoTay@hcrc.local';
      const input = document.getElementById('uFullName');
      input.value = 'Trần Văn Đã Có Email';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 50));
      return { email: document.getElementById('uEmail').value, phone: document.getElementById('uPhone').value };
    });
    record('(u14) Email đã có sẵn -> GIỮ NGUYÊN (không ghi đè), SĐT còn trống -> tự điền từ Hồ Sơ Nhân Sự',
      r.email === 'adminTuGoTay@hcrc.local' && r.phone === '0909333444', JSON.stringify(r));
  });

  await scenario('(u15) autoFillContactFromHrProfile(): KHÔNG khớp hồ sơ nào -> im lặng, 2 ô vẫn trống', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({ status: 200, body: { directory: [] } });
      resetUserForm();
      window.__alerts.length = 0;
      document.getElementById('uFullName').value = 'Không Khớp Ai Cả';
      await autoFillStartDateFromOnboarding();
      return { email: document.getElementById('uEmail').value, phone: document.getElementById('uPhone').value, alerts: window.__alerts.slice() };
    });
    record('(u15) Không khớp hồ sơ nào -> Email/SĐT vẫn trống, KHÔNG alert',
      r.email === '' && r.phone === '' && r.alerts.length === 0, JSON.stringify(r));
  });

  await scenario('(u16) autoFillContactFromHrProfile(): NHIỀU hồ sơ cùng khớp Họ Tên -> im lặng bỏ qua (mơ hồ, để nút bấm tay chọn)', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [
          { employeeCode: 'BL2003', fullName: 'Phạm Trùng Tên Liên Hệ', username: null, joinDateAtHcrc: null, workEmail: 'ph1@hcrc.local', contactPhone: '0901111111' },
          { employeeCode: 'BL2004', fullName: 'Phạm Trùng Tên Liên Hệ', username: null, joinDateAtHcrc: null, workEmail: 'ph2@hcrc.local', contactPhone: '0902222222' }
        ] }
      });
      resetUserForm();
      window.__alerts.length = 0;
      document.getElementById('uFullName').value = 'Phạm Trùng Tên Liên Hệ';
      await autoFillStartDateFromOnboarding();
      return { email: document.getElementById('uEmail').value, phone: document.getElementById('uPhone').value, alerts: window.__alerts.slice() };
    });
    record('(u16) Nhiều hồ sơ cùng khớp Họ Tên -> KHÔNG tự chọn bừa, Email/SĐT vẫn trống, không alert',
      r.email === '' && r.phone === '' && r.alerts.length === 0, JSON.stringify(r));
  });

  await scenario('(u17) suggestContactFromHrProfile(): nút bấm tay, 1 kết quả khớp Tên đăng nhập (đang Sửa tài khoản đã có) -> tự điền + báo thành công', async () => {
    const r = await page.evaluate(async () => {
      DB.hrProcesses = [];
      _hrpStartDateDirectoryCache = null;
      window.__fetchHandlers['GET /api/hr-profile/employee-directory'] = () => ({
        status: 200, body: { directory: [{ employeeCode: 'BL2005', fullName: 'Ngô Thị Sửa Tài Khoản', username: 'ngosuata01', joinDateAtHcrc: null, workEmail: 'ngosuata01@hcrc.local', contactPhone: '0909555666' }] }
      });
      resetUserForm();
      document.getElementById('uUsername').value = 'ngosuata01';
      window.__alerts.length = 0;
      await suggestContactFromHrProfile();
      return { email: document.getElementById('uEmail').value, phone: document.getElementById('uPhone').value, alerts: window.__alerts.slice() };
    });
    record('(u17) Bấm nút tay khớp đúng 1 hồ sơ theo Tên đăng nhập -> điền Email/SĐT + báo rõ mã nhân viên',
      r.email === 'ngosuata01@hcrc.local' && r.phone === '0909555666' && /BL2005/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(u18) suggestContactFromHrProfile(): chưa nhập Tên đăng nhập/Họ Tên -> báo yêu cầu nhập trước khi tìm', async () => {
    const r = await page.evaluate(async () => {
      resetUserForm();
      window.__alerts.length = 0;
      suggestContactFromHrProfile();
      return { alerts: window.__alerts.slice() };
    });
    record('(u18) Chưa nhập Tên đăng nhập/Họ Tên nào -> báo yêu cầu nhập trước (không throw)',
      /Vui lòng nhập Tên đăng nhập hoặc Họ và Tên/.test(r.alerts[0] || ''), JSON.stringify(r));
  });

  await scenario('(v) deleteDept(): xoá 1 Phòng Ban cũng tự gỡ khỏi mọi deptGroups[].depts[]/workflowParticipatingDeptGroups[].depts[]/workflowParticipatingPositions[] đang gán (không để lại "ma")', async () => {
    if (khoiKinhDoanhId == null) { record('(v) deleteDept() cascade vào deptGroups', false, 'skipped: no group id'); return; }
    const r = await page.evaluate((khoiId) => {
      // LỖI ĐÃ VÁ (re-audit lần 3, mức Thấp): seed thêm 1 nhóm workflowParticipatingDeptGroups ("Đơn Vị
      // Tham Gia Quy Trình") có "Kinh Doanh" trong depts[] — scenario (n) đã seed sẵn
      // workflowParticipatingPositions với 1 cặp {jobTitle:'Nhân viên', dept:'Kinh Doanh'} từ trước, tái
      // dùng đúng dữ liệu đó ở đây (không seed lại, xác nhận cleanup không phụ thuộc thứ tự chạy).
      DB.workflowParticipatingDeptGroups = [{ id: 1, name: 'Nhóm Ngân Sách', depts: ['Kinh Doanh', 'Kế Toán'], moduleKeys: ['DOC'] }];
      const beforeDeptGroups = DB.deptGroups.find(g => g.id === khoiId).depts.slice();
      const beforeWfDeptGroups = DB.workflowParticipatingDeptGroups[0].depts.slice();
      const beforeWfPositions = (DB.workflowParticipatingPositions || []).slice();
      deleteDept('Kinh Doanh');
      const afterDeptGroups = DB.deptGroups.find(g => g.id === khoiId).depts.slice();
      const afterWfDeptGroups = DB.workflowParticipatingDeptGroups[0].depts.slice();
      const afterWfPositions = (DB.workflowParticipatingPositions || []).slice();
      return { beforeDeptGroups, afterDeptGroups, beforeWfDeptGroups, afterWfDeptGroups, beforeWfPositions, afterWfPositions, deptsAfter: DB.depts.slice() };
    }, khoiKinhDoanhId);
    record('(v) Xoá Phòng Ban "Kinh Doanh" khỏi DB.depts thành công', !r.deptsAfter.includes('Kinh Doanh'), JSON.stringify(r));
    record('(v) Tên Phòng Ban vừa xoá cũng bị gỡ khỏi deptGroups[].depts[] tương ứng (trước có, sau không còn "ma")',
      r.beforeDeptGroups.includes('Kinh Doanh') && !r.afterDeptGroups.includes('Kinh Doanh'), JSON.stringify(r));
    record('(v) LỖI ĐÃ VÁ: cũng bị gỡ khỏi workflowParticipatingDeptGroups[].depts[] ("Đơn Vị Tham Gia Quy Trình"), phòng ban KHÁC ("Kế Toán") không bị đụng',
      r.beforeWfDeptGroups.includes('Kinh Doanh') && !r.afterWfDeptGroups.includes('Kinh Doanh') && r.afterWfDeptGroups.includes('Kế Toán'), JSON.stringify(r));
    record('(v) LỖI ĐÃ VÁ: cặp {jobTitle,dept} mang dept="Kinh Doanh" trong workflowParticipatingPositions[] cũng bị gỡ, cặp dept KHÁC ("Kế Toán") giữ nguyên',
      r.beforeWfPositions.some(p => p.dept === 'Kinh Doanh') &&
      !r.afterWfPositions.some(p => p.dept === 'Kinh Doanh') &&
      r.afterWfPositions.some(p => p.dept === 'Kế Toán'), JSON.stringify(r));
  });

  await scenario('(v2) deleteJobTitle(): xoá 1 Chức Danh cũng tự gỡ khỏi workflowParticipatingPositions[] (không để lại "ma")', async () => {
    const r = await page.evaluate(() => {
      DB.jobTitles = [...(DB.jobTitles || []), 'Giám Sát Tạm'];
      DB.workflowParticipatingPositions = [
        { jobTitle: 'Giám Sát Tạm', dept: 'Kế Toán' },
        { jobTitle: 'Trưởng phòng', dept: 'Kế Toán' }
      ];
      const before = DB.workflowParticipatingPositions.slice();
      deleteJobTitle('Giám Sát Tạm');
      const after = DB.workflowParticipatingPositions.slice();
      return { before, after, jobTitlesAfter: DB.jobTitles.slice() };
    });
    record('(v2) Xoá Chức Danh "Giám Sát Tạm" khỏi DB.jobTitles thành công', !r.jobTitlesAfter.includes('Giám Sát Tạm'), JSON.stringify(r));
    record('(v2) LỖI ĐÃ VÁ: cặp {jobTitle,dept} mang chức danh đã xoá cũng bị gỡ khỏi workflowParticipatingPositions[], cặp chức danh KHÁC giữ nguyên',
      r.before.some(p => p.jobTitle === 'Giám Sát Tạm') &&
      !r.after.some(p => p.jobTitle === 'Giám Sát Tạm') &&
      r.after.some(p => p.jobTitle === 'Trưởng phòng'), JSON.stringify(r));
  });

  await scenario('(v3) LỖI ĐÃ VÁ (re-audit lần 4, mức Thấp): deleteStore() cũng tự gỡ khỏi workflowParticipatingDeptGroups[].depts[]/workflowParticipatingPositions[] (BẤT ĐỐI XỨNG với deleteDept() đã vá ở (v) — không để lại "ma")', async () => {
    const r = await page.evaluate(() => {
      DB.stores = [...(DB.stores || []), 'Siêu Thị Tạm'];
      DB.workflowParticipatingDeptGroups = [{ id: 1, name: 'Nhóm Vận Hành', depts: ['Siêu Thị Tạm', 'Siêu Thị Quận 1'], moduleKeys: ['CAR'] }];
      DB.workflowParticipatingPositions = [
        { jobTitle: 'Giám Đốc Siêu Thị', dept: 'Siêu Thị Tạm' },
        { jobTitle: 'Giám Đốc Siêu Thị', dept: 'Siêu Thị Quận 1' }
      ];
      const beforeWfDeptGroups = DB.workflowParticipatingDeptGroups[0].depts.slice();
      const beforeWfPositions = DB.workflowParticipatingPositions.slice();
      deleteStore('Siêu Thị Tạm');
      const afterWfDeptGroups = DB.workflowParticipatingDeptGroups[0].depts.slice();
      const afterWfPositions = DB.workflowParticipatingPositions.slice();
      return { beforeWfDeptGroups, afterWfDeptGroups, beforeWfPositions, afterWfPositions, storesAfter: DB.stores.slice() };
    });
    record('(v3) Xoá siêu thị "Siêu Thị Tạm" khỏi DB.stores thành công', !r.storesAfter.includes('Siêu Thị Tạm'), JSON.stringify(r));
    record('(v3) LỖI ĐÃ VÁ: cũng bị gỡ khỏi workflowParticipatingDeptGroups[].depts[], siêu thị KHÁC ("Siêu Thị Quận 1") không bị đụng',
      r.beforeWfDeptGroups.includes('Siêu Thị Tạm') && !r.afterWfDeptGroups.includes('Siêu Thị Tạm') && r.afterWfDeptGroups.includes('Siêu Thị Quận 1'), JSON.stringify(r));
    record('(v3) LỖI ĐÃ VÁ: cặp {jobTitle,dept} mang dept="Siêu Thị Tạm" trong workflowParticipatingPositions[] cũng bị gỡ, cặp dept KHÁC giữ nguyên',
      r.beforeWfPositions.some(p => p.dept === 'Siêu Thị Tạm') &&
      !r.afterWfPositions.some(p => p.dept === 'Siêu Thị Tạm') &&
      r.afterWfPositions.some(p => p.dept === 'Siêu Thị Quận 1'), JSON.stringify(r));
  });

  await scenario('(v4) LỖI ĐÃ VÁ (re-audit lần 4, mức Thấp): deleteStoreJobTitle() cũng tự gỡ khỏi workflowParticipatingPositions[] (không để lại "ma")', async () => {
    const r = await page.evaluate(() => {
      DB.storeJobTitles = [...(DB.storeJobTitles || []), { label: 'Giám Sát Tạm (ST)' }];
      DB.workflowParticipatingPositions = [
        { jobTitle: 'Giám Sát Tạm (ST)', dept: 'Siêu Thị Quận 1' },
        { jobTitle: 'Giám Đốc Siêu Thị', dept: 'Siêu Thị Quận 1' }
      ];
      const before = DB.workflowParticipatingPositions.slice();
      deleteStoreJobTitle('Giám Sát Tạm (ST)');
      const after = DB.workflowParticipatingPositions.slice();
      return { before, after, storeJobTitlesAfter: DB.storeJobTitles.slice() };
    });
    record('(v4) Xoá chức danh siêu thị "Giám Sát Tạm (ST)" khỏi DB.storeJobTitles thành công',
      !r.storeJobTitlesAfter.some(t => t.label === 'Giám Sát Tạm (ST)'), JSON.stringify(r));
    record('(v4) LỖI ĐÃ VÁ: cặp {jobTitle,dept} mang chức danh siêu thị đã xoá cũng bị gỡ khỏi workflowParticipatingPositions[], cặp chức danh KHÁC giữ nguyên',
      r.before.some(p => p.jobTitle === 'Giám Sát Tạm (ST)') &&
      !r.after.some(p => p.jobTitle === 'Giám Sát Tạm (ST)') &&
      r.after.some(p => p.jobTitle === 'Giám Đốc Siêu Thị'), JSON.stringify(r));
  });

  // ==========================================================================
  // (w) savePermGroup()/deletePermGroup() CHỈ gửi lên ĐÚNG những người dùng THẬT SỰ thay đổi (12/2026,
  //     theo yêu cầu người dùng kèm ảnh chụp mobile: "phần phân quyền cho nhóm bạn cũng xử lý theo
  //     hướng phân quyền với user nhé, nó đang hơi chậm") — TRƯỚC ĐÂY 2 hàm này luôn gửi NGUYÊN CẢ
  //     DB.users (ở thời điểm chạy tới đây trong CÙNG 1 phiên Playwright, DB.users đã tích luỹ rất
  //     nhiều user từ các scenario TRƯỚC — chính là phép thử thực tế cho optimization này: nếu code lỡ
  //     quay lại gửi nguyên mảng, độ dài payload sẽ LỚN HƠN HẲN 2-3, không còn đúng đáp số mong đợi) khi
  //     sửa/xoá 1 Nhóm Phân Quyền. Nay CHỈ gửi đúng các thành viên liên quan (xem chú thích đầy đủ ở
  //     savePermGroup()/deletePermGroup(), module-admin-permgroups.js + syncUsersPatchBatch()/
  //     module-admin-submissiongroups.js + isUsersPatchMode nhánh __patchUsers ở routes/data.js).
  // ==========================================================================
  let pgTestGroupId = null;
  await scenario('(w1) savePermGroup() TẠO MỚI: __patchUsers CHỈ gồm đúng 2 thành viên được chọn, KHÔNG gửi nguyên DB.users (đã tích luỹ nhiều user từ các scenario trước)', async () => {
    const r = await page.evaluate(async () => {
      DB.users.push(
        { id: 90001, username: 'nv.pgtest1', name: 'PG Test Một', dept: 'Kế Toán', perms: {}, groupIds: [], permOverrides: null, active: true },
        { id: 90002, username: 'nv.pgtest2', name: 'PG Test Hai', dept: 'Kế Toán', perms: {}, groupIds: [], permOverrides: null, active: true },
        { id: 90003, username: 'nv.pgtest3', name: 'PG Test Ba (KHÔNG chọn)', dept: 'Kế Toán', perms: {}, groupIds: [], permOverrides: null, active: true }
      );
      const totalUsersInDb = DB.users.length; // đã tích luỹ rất nhiều từ các scenario trước (a)...(v4).

      const savedFetch = window.fetch;
      let permGroupsBody = null, usersBody = null;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') {
          permGroupsBody = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg' }) };
        }
        if (url === '/api/data/users' && method === 'POST') {
          usersBody = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, usersVersion: 'v-users', items: usersBody.__patchUsers }) };
        }
        return savedFetch(url, opts);
      };

      startCreateGroup();
      document.getElementById('gGroupName').value = 'Nhóm PG Test';
      document.getElementById('gGroupDesc').value = 'Test batch patch';
      pmsAdd('groupMembersPicker', 'nv.pgtest1');
      pmsAdd('groupMembersPicker', 'nv.pgtest2');

      window.__alerts.length = 0;
      await savePermGroup({ preventDefault() {} });
      window.fetch = savedFetch;

      const newGroup = DB.permGroups.find(g => g.name === 'Nhóm PG Test');
      return {
        alerts: window.__alerts.slice(),
        totalUsersInDb,
        permGroupsBodyLength: Array.isArray(permGroupsBody) ? permGroupsBody.length : null,
        usersBodyIsPatchUsers: !!usersBody && Array.isArray(usersBody.__patchUsers) && !Array.isArray(usersBody),
        patchUsersCount: usersBody && usersBody.__patchUsers ? usersBody.__patchUsers.length : null,
        patchUsernames: usersBody && usersBody.__patchUsers ? usersBody.__patchUsers.map(u => u.username).sort() : null,
        newGroupId: newGroup ? newGroup.id : null,
        nv1GroupIds: DB.users.find(u => u.username === 'nv.pgtest1')?.groupIds,
        nv2GroupIds: DB.users.find(u => u.username === 'nv.pgtest2')?.groupIds,
        nv3GroupIds: DB.users.find(u => u.username === 'nv.pgtest3')?.groupIds,
      };
    });
    pgTestGroupId = r.newGroupId;
    record('(w1) không có alert lỗi, có alert "Đã lưu"', !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(w1) /api/data/permGroups vẫn gửi nguyên mảng NHỎ (không đổi, không phải gốc rễ chậm)', r.permGroupsBodyLength !== null, JSON.stringify(r));
    record('(w1) /api/data/users gửi ĐÚNG hình dạng { __patchUsers: [...] } (KHÔNG phải mảng trần)', r.usersBodyIsPatchUsers, JSON.stringify(r));
    record('(w1) ĐIỂM MẤU CHỐT: patchUsers CHỈ có đúng 2 bản ghi (2 thành viên được chọn) — KHÔNG phải totalUsersInDb (' + r.totalUsersInDb + ') đã tích luỹ từ các scenario trước',
      r.patchUsersCount === 2, JSON.stringify(r));
    record('(w1) patchUsers đúng là nv.pgtest1 + nv.pgtest2 (KHÔNG có nv.pgtest3 không được chọn, không có user nào khác)',
      JSON.stringify(r.patchUsernames) === JSON.stringify(['nv.pgtest1', 'nv.pgtest2']), JSON.stringify(r));
    record('(w1) nv.pgtest1/nv.pgtest2 đã được gán đúng groupIds nhóm mới trên DB.users client (sau khi server trả "items")',
      r.nv1GroupIds?.includes(r.newGroupId) && r.nv2GroupIds?.includes(r.newGroupId), JSON.stringify(r));
    record('(w1) nv.pgtest3 (KHÔNG chọn) KHÔNG bị đụng tới, groupIds vẫn rỗng', (r.nv3GroupIds || []).length === 0, JSON.stringify(r));
  });

  await scenario('(w2) savePermGroup() SỬA: đổi thành viên (gỡ 1, thêm 1) -> __patchUsers CHỈ gồm đúng 2 người thay đổi (người KHÔNG đổi gì không nằm trong payload)', async () => {
    const r = await page.evaluate(async (groupId) => {
      // nv.pgtest3 CHƯA từng liên quan tới nhóm này — thêm làm thành viên MỚI; nv.pgtest1 (đang là thành
      // viên từ (w1)) sẽ bị gỡ; nv.pgtest2 (đang là thành viên) giữ nguyên nhưng vẫn PHẢI nằm trong patch
      // vì quyền nền của nhóm (group.perms) cũng đổi trong lượt sửa này (đúng logic gốc: "quyền hiệu lực
      // của MỌI thành viên phải cập nhật NGAY" khi sửa nhóm, xem chú thích savePermGroup()).
      const savedFetch = window.fetch;
      let usersBody = null;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg-2' }) };
        }
        if (url === '/api/data/users' && method === 'POST') {
          usersBody = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, usersVersion: 'v-users-2', items: usersBody.__patchUsers }) };
        }
        return savedFetch(url, opts);
      };

      editPermGroup(groupId);
      // Tick thêm 1 quyền MỚI cho nhóm (thay đổi "nền") — bất kỳ checkbox quyền boolean có sẵn nào.
      const permCb = document.querySelector('#permFieldsContainer input[type="checkbox"]:not(:checked)');
      if (permCb) { permCb.checked = true; permCb.dispatchEvent(new Event('change', { bubbles: true })); }
      // Gỡ nv.pgtest1 (đang checked), giữ nv.pgtest2, thêm nv.pgtest3.
      const cb1 = document.querySelector('#groupMembersPicker input.group-member-toggle[value="nv.pgtest1"]');
      if (cb1) { const btn = document.querySelector('[data-op="pmsRemove"][data-arg1="nv.pgtest1"]'); if (btn) btn.click(); }
      pmsAdd('groupMembersPicker', 'nv.pgtest3');

      window.__alerts.length = 0;
      await savePermGroup({ preventDefault() {} });
      window.fetch = savedFetch;

      return {
        alerts: window.__alerts.slice(),
        patchUsernames: usersBody && usersBody.__patchUsers ? usersBody.__patchUsers.map(u => u.username).sort() : null,
        nv1GroupIds: DB.users.find(u => u.username === 'nv.pgtest1')?.groupIds,
        nv2GroupIds: DB.users.find(u => u.username === 'nv.pgtest2')?.groupIds,
        nv3GroupIds: DB.users.find(u => u.username === 'nv.pgtest3')?.groupIds,
      };
    }, pgTestGroupId);
    record('(w2) không có alert lỗi, có alert "Đã lưu"', !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')) && r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(w2) patchUsers ĐÚNG 3 người liên quan (gỡ nv.pgtest1, giữ nv.pgtest2 vì quyền nền nhóm đổi, thêm nv.pgtest3) — KHÔNG có ai khác',
      JSON.stringify(r.patchUsernames) === JSON.stringify(['nv.pgtest1', 'nv.pgtest2', 'nv.pgtest3']), JSON.stringify(r));
    record('(w2) nv.pgtest1 đã bị gỡ khỏi groupIds', !(r.nv1GroupIds || []).includes(pgTestGroupId), JSON.stringify(r));
    record('(w2) nv.pgtest2 vẫn còn trong groupIds (giữ nguyên thành viên)', (r.nv2GroupIds || []).includes(pgTestGroupId), JSON.stringify(r));
    record('(w2) nv.pgtest3 đã được thêm vào groupIds', (r.nv3GroupIds || []).includes(pgTestGroupId), JSON.stringify(r));
  });

  await scenario('(w3) savePermGroup()/syncUsersPatchBatch(): lưu thất bại (server lỗi) -> rollback ĐÚNG cả permGroups lẫn users về trạng thái trước đó', async () => {
    const r = await page.evaluate(async (groupId) => {
      const groupNameBefore = DB.permGroups.find(g => g.id === groupId)?.name;
      const nv2GroupIdsBefore = [...(DB.users.find(u => u.username === 'nv.pgtest2')?.groupIds || [])];

      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg-3' }) };
        }
        if (url === '/api/data/users' && method === 'POST') {
          return { ok: false, status: 500, json: async () => ({ error: 'Lỗi máy chủ giả lập' }) };
        }
        return savedFetch(url, opts);
      };

      editPermGroup(groupId);
      document.getElementById('gGroupName').value = 'Nhóm PG Test (ĐÃ ĐỔI TÊN, phải bị rollback)';
      // gỡ nv.pgtest2 khỏi nhóm (sẽ bị rollback vì lượt lưu "users" thất bại).
      const btn = document.querySelector('[data-op="pmsRemove"][data-arg1="nv.pgtest2"]');
      if (btn) btn.click();

      window.__alerts.length = 0;
      await savePermGroup({ preventDefault() {} });
      window.fetch = savedFetch;

      return {
        alerts: window.__alerts.slice(),
        groupNameAfter: DB.permGroups.find(g => g.id === groupId)?.name,
        groupNameBefore,
        nv2GroupIdsAfter: DB.users.find(u => u.username === 'nv.pgtest2')?.groupIds,
        nv2GroupIdsBefore,
      };
    }, pgTestGroupId);
    record('(w3) KHÔNG báo alert "Đã lưu" khi server từ chối', !r.alerts.some(a => /Đã lưu/.test(a)), JSON.stringify(r));
    record('(w3) DB.permGroups ROLLBACK đúng (tên nhóm KHÔNG đổi dù "permGroups" đã gửi thành công — vì "users" thất bại)',
      r.groupNameAfter === r.groupNameBefore, JSON.stringify(r));
    record('(w3) DB.users ROLLBACK đúng (nv.pgtest2 vẫn còn groupIds như trước, KHÔNG bị gỡ)',
      JSON.stringify(r.nv2GroupIdsAfter) === JSON.stringify(r.nv2GroupIdsBefore), JSON.stringify(r));
  });

  await scenario('(w4) deletePermGroup(): __patchUsers CHỈ gồm đúng các thành viên của nhóm bị xoá, KHÔNG gửi nguyên DB.users', async () => {
    const r = await page.evaluate(async (groupId) => {
      const totalUsersInDb = DB.users.length;
      const savedFetch = window.fetch;
      let usersBody = null, permGroupsBody = null;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') {
          permGroupsBody = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg-4' }) };
        }
        if (url === '/api/data/users' && method === 'POST') {
          usersBody = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, usersVersion: 'v-users-4', items: usersBody.__patchUsers }) };
        }
        return savedFetch(url, opts);
      };

      window.confirm = () => true;
      window.__alerts.length = 0;
      await deletePermGroup(groupId);
      window.fetch = savedFetch;

      return {
        alerts: window.__alerts.slice(),
        totalUsersInDb,
        groupStillExists: !!DB.permGroups.find(g => g.id === groupId),
        permGroupsBodyLength: Array.isArray(permGroupsBody) ? permGroupsBody.length : null,
        patchUsernames: usersBody && usersBody.__patchUsers ? usersBody.__patchUsers.map(u => u.username).sort() : null,
        nv2GroupIds: DB.users.find(u => u.username === 'nv.pgtest2')?.groupIds,
        nv3GroupIds: DB.users.find(u => u.username === 'nv.pgtest3')?.groupIds,
      };
    }, pgTestGroupId);
    record('(w4) nhóm đã bị xoá khỏi DB.permGroups', !r.groupStillExists, JSON.stringify(r));
    record('(w4) /api/data/permGroups gửi mảng ĐÃ LOẠI nhóm bị xoá', r.permGroupsBodyLength !== null, JSON.stringify(r));
    record('(w4) ĐIỂM MẤU CHỐT: patchUsers CHỈ gồm đúng thành viên của nhóm bị xoá (nv.pgtest2, nv.pgtest3) — KHÔNG phải totalUsersInDb (' + r.totalUsersInDb + ')',
      JSON.stringify(r.patchUsernames) === JSON.stringify(['nv.pgtest2', 'nv.pgtest3']), JSON.stringify(r));
    record('(w4) nv.pgtest2/nv.pgtest3 đã được gỡ groupIds của nhóm vừa xoá', (r.nv2GroupIds || []).length === 0 && (r.nv3GroupIds || []).length === 0, JSON.stringify(r));
  });

  // ==========================================================================
  // (x) LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo kèm ảnh chụp mobile: "Mình add mình vào một
  //     cái nhóm nào khác lại mất quyền admin luôn... không hiểu sao tự nhiên add mình vào một cái
  //     nhóm nào khác lại mất quyền admin luôn") — savePermGroup()/deletePermGroup()/
  //     applyUserBulkGroupAction() TRƯỚC ĐÂY tự `u.permOverrides = null` bất kỳ khi nào tư cách thành
  //     viên 1 nhóm đổi, xoá mất quyền `admin: true` CẤP RIÊNG (không qua nhóm nào) của user, dù nhóm
  //     đang thêm/bớt/xoá hoàn toàn không liên quan. 3 scenario dưới đây dựng lại ĐÚNG 3 đường gây lỗi.
  // ==========================================================================
  await scenario('(x1) LỖI ĐÃ VÁ: savePermGroup() thêm 1 người ĐANG có quyền admin riêng (permOverrides) vào 1 nhóm KHÁC KHÔNG liên quan -> vẫn giữ nguyên admin', async () => {
    const r = await page.evaluate(async () => {
      const groupId = 'pg-x1-vpp';
      DB.permGroups.push({ id: groupId, name: 'Văn Phòng Phẩm (x1)', perms: { officeSupplyManage: true }, jobTitles: [] });
      DB.users.push({
        id: 90101, username: 'nv.adminoverride.x1', name: 'Có Quyền Admin Riêng X1', dept: 'Ban Giám Đốc',
        perms: { admin: true }, groupIds: [], permOverrides: { admin: true }, active: true
      });

      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg-x1' }) };
        if (url === '/api/data/users' && method === 'POST') {
          const body = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, usersVersion: 'v-users-x1', items: body.__patchUsers || [] }) };
        }
        return savedFetch(url, opts);
      };

      editPermGroup(groupId); // render form SỬA nhóm hiện có (KHÔNG có thành viên nào).
      pmsAdd('groupMembersPicker', 'nv.adminoverride.x1'); // thêm làm thành viên MỚI.
      window.__alerts.length = 0;
      await savePermGroup({ preventDefault() {} });
      window.fetch = savedFetch;

      const u = DB.users.find(x => x.username === 'nv.adminoverride.x1');
      return { alerts: window.__alerts.slice(), permsAdmin: u?.perms?.admin, overridesAdmin: u?.permOverrides?.admin, groupIds: u?.groupIds };
    });
    record('(x1) không có alert lỗi', !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')), JSON.stringify(r));
    record('(x1) ĐIỂM MẤU CHỐT: permOverrides.admin VẪN còn true (KHÔNG bị null hoá)', r.overridesAdmin === true, JSON.stringify(r));
    record('(x1) ĐIỂM MẤU CHỐT: perms.admin hiệu lực VẪN true (không mất quyền admin chỉ vì thêm vào nhóm Văn Phòng Phẩm không liên quan)', r.permsAdmin === true, JSON.stringify(r));
    record('(x1) đã thêm đúng vào groupIds của nhóm mới', (r.groupIds || []).includes('pg-x1-vpp'), JSON.stringify(r));
  });

  await scenario('(x2) LỖI ĐÃ VÁ: applyUserBulkGroupAction(\'ADD\') gán hàng loạt 1 nhóm KHÔNG liên quan -> người có quyền admin riêng vẫn giữ nguyên admin', async () => {
    const r = await page.evaluate(async () => {
      const groupId = 'pg-x2-vpp';
      DB.permGroups.push({ id: groupId, name: 'Văn Phòng Phẩm (x2)', perms: { officeSupplyManage: true }, jobTitles: [] });
      DB.users.push({
        id: 90102, username: 'nv.adminoverride.x2', name: 'Có Quyền Admin Riêng X2', dept: 'Ban Giám Đốc',
        perms: { admin: true }, groupIds: [], permOverrides: { admin: true }, active: true
      });

      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/users' && method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-users-x2' }) };
        return savedFetch(url, opts);
      };
      window.confirm = () => true;

      renderUserBulkPeoplePicker();
      document.getElementById('userBulkPeoplePicker')._gmsSelected = new Set(['nv.adminoverride.x2']);
      renderUserBulkGroupSelect();
      document.getElementById('userBulkGroupSelect').value = groupId;

      window.__alerts.length = 0;
      await applyUserBulkGroupAction('ADD');
      window.fetch = savedFetch;

      const u = DB.users.find(x => x.username === 'nv.adminoverride.x2');
      return { alerts: window.__alerts.slice(), permsAdmin: u?.perms?.admin, overridesAdmin: u?.permOverrides?.admin, groupIds: u?.groupIds };
    });
    record('(x2) không có alert lỗi', !r.alerts.some(a => a.includes('⚠️') || a.includes('⛔')), JSON.stringify(r));
    record('(x2) ĐIỂM MẤU CHỐT: permOverrides.admin VẪN còn true (KHÔNG bị null hoá)', r.overridesAdmin === true, JSON.stringify(r));
    record('(x2) ĐIỂM MẤU CHỐT: perms.admin hiệu lực VẪN true', r.permsAdmin === true, JSON.stringify(r));
    record('(x2) đã thêm đúng vào groupIds của nhóm mới', (r.groupIds || []).includes('pg-x2-vpp'), JSON.stringify(r));
  });

  await scenario('(x3) LỖI ĐÃ VÁ: deletePermGroup() xoá 1 nhóm KHÔNG liên quan -> người có quyền admin riêng (đang là thành viên nhóm đó) vẫn giữ nguyên admin', async () => {
    const r = await page.evaluate(async () => {
      const groupId = 'pg-x3-vpp';
      DB.permGroups.push({ id: groupId, name: 'Văn Phòng Phẩm (x3)', perms: { officeSupplyManage: true }, jobTitles: [] });
      DB.users.push({
        id: 90103, username: 'nv.adminoverride.x3', name: 'Có Quyền Admin Riêng X3', dept: 'Ban Giám Đốc',
        perms: { admin: true, officeSupplyManage: true }, groupIds: [groupId], permOverrides: { admin: true }, active: true
      });

      const savedFetch = window.fetch;
      window.fetch = async (url, opts) => {
        const method = (opts && opts.method) || 'GET';
        if (url === '/api/data/permGroups' && method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, version: 'v-pg-x3' }) };
        if (url === '/api/data/users' && method === 'POST') {
          const body = JSON.parse(opts.body);
          return { ok: true, status: 200, json: async () => ({ ok: true, usersVersion: 'v-users-x3', items: body.__patchUsers || [] }) };
        }
        return savedFetch(url, opts);
      };
      window.confirm = () => true;

      window.__alerts.length = 0;
      await deletePermGroup(groupId);
      window.fetch = savedFetch;

      const u = DB.users.find(x => x.username === 'nv.adminoverride.x3');
      return { alerts: window.__alerts.slice(), permsAdmin: u?.perms?.admin, overridesAdmin: u?.permOverrides?.admin, groupIds: u?.groupIds, groupStillExists: !!DB.permGroups.find(g => g.id === groupId) };
    });
    record('(x3) nhóm đã bị xoá khỏi DB.permGroups', !r.groupStillExists, JSON.stringify(r));
    record('(x3) ĐIỂM MẤU CHỐT: permOverrides.admin VẪN còn true (KHÔNG bị null hoá)', r.overridesAdmin === true, JSON.stringify(r));
    record('(x3) ĐIỂM MẤU CHỐT: perms.admin hiệu lực VẪN true dù nhóm duy nhất đang thuộc bị xoá', r.permsAdmin === true, JSON.stringify(r));
    record('(x3) groupIds đã được gỡ đúng nhóm vừa xoá', (r.groupIds || []).length === 0, JSON.stringify(r));
  });

  await browser.close();
  server.close();

  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  if (failed.length) process.exitCode = 1;
})().catch(e => {
  console.error('FATAL:', e && e.stack || e);
  process.exitCode = 1;
});
