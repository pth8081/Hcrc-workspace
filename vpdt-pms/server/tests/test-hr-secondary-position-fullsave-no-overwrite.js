// server/tests/test-hr-secondary-position-fullsave-no-overwrite.js
//
// Regression (Playwright, pass/fail thật — không phải demo chụp ảnh) cho LỖI THẬT người dùng báo cáo
// (12/2026): "khi mà tôi gắn quyền kiêm nhiệm ấy, lưu quyền thì ok xong rồi. Nếu mà không ấn lưu cấu
// hình thì nó đã apply, nhưng mà nếu mà ấn thêm quyền lưu cấu hình nó lại mất quyền kiêm nhiệm... Ví dụ
// là IT mình vô tình họ không biết, họ đã ấn lưu rồi nhưng mà họ lại ấn cái phần lưu phân quyền nữa thì
// nó bị mất luôn phần kiêm nhiệm."
//
// Gốc rễ: với 1 tài khoản ĐÃ liên kết Hồ Sơ Nhân Sự, ô "Vị Trí Kiêm Nhiệm" CHÍNH
// (#uSecondaryPositionsMultiSelect) bị khoá (locked, chỉ hiển thị) — admin có quyền riêng
// "hrSecondaryPositionManage" sửa qua khối "🔀 Kiêm Nhiệm Phê Duyệt Quy Trình — Gán Nhanh"
// (#uSecondaryPositionManageBlock, lưu THẲNG xuống server qua POST /api/hr-profile/secondary-positions).
// TRƯỚC BẢN VÁ: route Gán Nhanh lưu đúng xuống server, nhưng KHÔNG đồng bộ lại _gmsSelected nội bộ của
// ô CHÍNH (vẫn giữ giá trị CŨ từ lúc mở form) — nếu admin bấm thêm nút "Lưu Người Dùng & Phân Quyền"
// (saveUser(), module-admin-submissiongroups.js) mà KHÔNG tải lại trang, giá trị CŨ đó bị gửi đè lên
// server (route patch-mode __patchUser ghi đè NGUYÊN BẢN GHI, không merge field-theo-field — xem
// routes/data.js isUsersPatchMode), xoá mất đúng kiêm nhiệm vừa lưu qua Gán Nhanh.
//
// SAU BẢN VÁ: saveSecondaryPositionQuickEdit() (module-admin-userstaging.js) gọi lại
// renderSecondaryPositionsWidget() với giá trị MỚI ngay sau khi lưu thành công, đồng bộ lại _gmsSelected
// của ô chính + DB.users trong bộ nhớ — nên "Lưu Người Dùng & Phân Quyền" ngay sau đó KHÔNG còn xoá mất
// gì nữa.
//
// Dùng testHarness.js (Chromium thật mở public/index.html thật + toàn bộ public/js/*.js thật, mock
// GET/POST /api/hr-profile/secondary-position*/linked-usernames + POST /api/data/users __patchUser
// mirror ĐÚNG routes/employeeProfile.js + routes/data.js thật — xem demo-hr-secondary-position-manage.js
// làm mẫu cho phần dựng môi trường).
//
// Chạy: node server/tests/test-hr-secondary-position-fullsave-no-overwrite.js
'use strict';
const { startStaticServer, createMockState, launchPage } = require('./testHarness');

const PORT = 8997;

const ADMIN2 = {
  id: 1, username: 'admin2', name: 'Admin Cấu Hình Quy Trình (không thuộc HR)', dept: 'Phòng IT', posType: 'HO',
  perms: { admin: true, hrSecondaryPositionManage: true }, totpEnabled: true, active: true
};
// ĐÃ liên kết Hồ Sơ Nhân Sự (employeeProfiles bên dưới) nên ô kiêm nhiệm CHÍNH bị khoá ở màn Sửa Người
// Dùng — chưa có kiêm nhiệm nào (secondaryPositions rỗng) trước khi test Gán Nhanh.
const TEST_ACCOUNT = {
  id: 2, username: 'ketoan1', name: 'Nguyễn Thị Kế Toán', dept: 'Phòng Kế Toán', jobTitle: 'Nhân Viên Kế Toán',
  posType: 'HO', perms: {}, secondaryPositions: [], active: true, email: 'ketoan1@test.vn', phone: '0900000001'
};

function buildOrgVersion() {
  return {
    id: 1, status: 'APPLIED',
    nodes: [
      { nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty', departmentRef: null, jobTitle: null, requiresDept: null, positionKey: null }
    ]
  };
}

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + ': ' + name + (pass ? '' : '\n      ' + (detail || '')));
}

async function main() {
  const state = createMockState({
    depts: ['Phòng IT', 'Phòng Kế Toán', 'Phòng Mua Hàng'],
    stores: [],
    users: [ADMIN2, { ...TEST_ACCOUNT }],
    orgChartVersions: [buildOrgVersion()],
    employeeProfiles: [{ employeeCode: 'NV900', username: 'ketoan1', secondaryPositions: [] }],
    workflowParticipatingPositions: [{ jobTitle: 'Thẩm định ultrafresh', dept: 'Phòng Mua Hàng Thực Phẩm Tươi Sống' }],
    permGroups: []
  });

  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: 1280, height: 1100 });

  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, ADMIN2);
    await page.evaluate(() => { switchTab('system'); setSystemSubTab('ADMIN'); setAdminSubTab('PERMS'); });
    await page.waitForTimeout(150);
    await page.evaluate((id) => { editUser(id); }, TEST_ACCOUNT.id);
    // renderSecondaryPositionsWidget() render lần đầu (locked=false), rồi ensureHrLinkedUsernamesLoaded()
    // trả về xong mới render lại (locked=true) — chờ đủ cho .then() chạy.
    await page.waitForTimeout(300);

    const mainBoxLocked = await page.evaluate(() => document.getElementById('uSecondaryPositionsMultiSelect')?.classList.contains('pointer-events-none'));
    record('Tài khoản đã liên kết Hồ Sơ Nhân Sự: ô kiêm nhiệm CHÍNH bị khoá (locked)', mainBoxLocked === true);

    // ===== Bước 1: Gán Nhanh (quyền riêng hrSecondaryPositionManage) — chọn "Thẩm định ultrafresh" =====
    const picker = await page.$('#uSecondaryPositionManagePicker [data-pms-search]');
    await picker.click(); await picker.type('Thẩm định ultrafresh'); await page.waitForTimeout(150);
    await page.click('#uSecondaryPositionManagePicker [data-op="gmsAdd"]');
    await page.waitForTimeout(100);
    await page.click('#uSecondaryPositionManageSaveBtn');
    await page.waitForTimeout(250);

    const alertsAfterQuickEdit = await page.evaluate(() => window.__alerts);
    record('Gán Nhanh: lưu thành công (có thông báo "Đã lưu")', alertsAfterQuickEdit.some(a => a.includes('Đã lưu')), JSON.stringify(alertsAfterQuickEdit));

    const userAfterQuickEdit = state.users.find(u => u.username === 'ketoan1');
    record('Gán Nhanh: server ĐÃ lưu đúng kiêm nhiệm "Thẩm định ultrafresh"',
      userAfterQuickEdit?.secondaryPositions?.length === 1 && userAfterQuickEdit.secondaryPositions[0].jobTitle === 'Thẩm định ultrafresh',
      JSON.stringify(userAfterQuickEdit?.secondaryPositions));

    // ===== Bước 2 (TRỌNG TÂM BẢN VÁ): bấm thêm "Lưu Người Dùng & Phân Quyền" NGAY SAU ĐÓ, KHÔNG tải lại
    // trang — TRƯỚC bản vá, bước này sẽ gửi đè secondaryPositions CŨ (rỗng) lên server, xoá mất vừa gán. =====
    await page.evaluate(() => { window.__alerts = []; });
    await page.click('#btnSavePermForm');
    await page.waitForTimeout(300);

    const alertsAfterFullSave = await page.evaluate(() => window.__alerts);
    const confirmDialogs = alertsAfterFullSave.filter(a => a.includes('đổi từ') || a.includes('MẤT quyền Admin'));
    record('Lưu Người Dùng & Phân Quyền: không bị chặn bởi hộp thoại xác nhận bất ngờ nào (username/admin không đổi)', confirmDialogs.length === 0, JSON.stringify(alertsAfterFullSave));

    const userAfterFullSave = state.users.find(u => u.username === 'ketoan1');
    record('✅ TRỌNG TÂM: sau khi bấm thêm "Lưu Người Dùng & Phân Quyền", kiêm nhiệm "Thẩm định ultrafresh" KHÔNG bị mất (bug thật đã vá)',
      userAfterFullSave?.secondaryPositions?.length === 1 && userAfterFullSave.secondaryPositions[0].jobTitle === 'Thẩm định ultrafresh',
      'user.secondaryPositions sau khi Lưu Người Dùng: ' + JSON.stringify(userAfterFullSave?.secondaryPositions));

    const profileAfter = state.employeeProfiles.find(p => p.username === 'ketoan1');
    record('Hồ Sơ Nhân Sự (employeeProfiles) vẫn KHÔNG bị update ngược (đúng thiết kế Gán Nhanh từ trước)', (profileAfter?.secondaryPositions || []).length === 0, JSON.stringify(profileAfter?.secondaryPositions));

    // ===== Bước 3 (kiểm tra không phá luồng cũ): tài khoản CHƯA liên kết Hồ Sơ Nhân Sự — ô kiêm nhiệm
    // CHÍNH không bị khoá, sửa trực tiếp ở form Sửa Người Dùng rồi Lưu vẫn phải hoạt động bình thường.
    // LƯU Ý: #uEmail/#uPhone là field HTML5 `required` (systemSection.html) — PHẢI điền đủ ở fixture này,
    // nếu không trình duyệt tự chặn submit (validation HTML5 gốc, không phải lỗi app) khiến bấm "Lưu"
    // không có tác dụng gì, dễ nhầm tưởng là lỗi thật. =====
    const NO_PROFILE_ACCOUNT = {
      id: 3, username: 'nv_khong_ho_so', name: 'Chưa Liên Kết Hồ Sơ', dept: 'Phòng IT', jobTitle: 'Nhân Viên',
      posType: 'HO', perms: {}, secondaryPositions: [], active: true, email: 'nvkhongho@test.vn', phone: '0900000002'
    };
    state.users.push(NO_PROFILE_ACCOUNT);
    // Thêm trực tiếp vào state.users (phía mock/server) CHƯA đủ — DB.users (bộ nhớ trình duyệt, đã tải
    // 1 lần lúc đăng nhập) cũng phải có bản ghi này thì editUser(3) mới tìm thấy được (khớp đúng hành vi
    // thật: user mới này phải tồn tại ở DB.users tại thời điểm admin mở form sửa).
    await page.evaluate((u) => { DB.users.push(u); }, NO_PROFILE_ACCOUNT);
    await page.evaluate((id) => { editUser(id); }, NO_PROFILE_ACCOUNT.id);
    await page.waitForTimeout(400);
    const unlockedBoxLocked = await page.evaluate(() => document.getElementById('uSecondaryPositionsMultiSelect')?.classList.contains('pointer-events-none'));
    record('Tài khoản CHƯA liên kết Hồ Sơ Nhân Sự: ô kiêm nhiệm CHÍNH KHÔNG bị khoá (vẫn gõ tay được như trước)', unlockedBoxLocked === false);

    const mainPicker = await page.$('#uSecondaryPositionsMultiSelect [data-pms-search]');
    await mainPicker.click(); await mainPicker.type('Thẩm định ultrafresh'); await page.waitForTimeout(250);
    await page.click('#uSecondaryPositionsMultiSelect [data-op="gmsAdd"]');
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.__alerts = []; });
    await page.click('#btnSavePermForm');
    await page.waitForTimeout(300);
    const unlockedUserAfter = state.users.find(u => u.username === 'nv_khong_ho_so');
    record('Tài khoản CHƯA liên kết Hồ Sơ Nhân Sự: sửa trực tiếp ở ô CHÍNH rồi Lưu vẫn hoạt động bình thường (không bị fix này chặn nhầm)',
      unlockedUserAfter?.secondaryPositions?.length === 1 && unlockedUserAfter.secondaryPositions[0].jobTitle === 'Thẩm định ultrafresh',
      JSON.stringify(unlockedUserAfter?.secondaryPositions));
  } finally {
    await browser.close();
    server.close();
  }

  console.log('');
  const total = results.length;
  const passed = results.filter(r => r.pass).length;
  console.log(`${passed}/${total} scenarios passed.`);
  if (passed !== total) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
