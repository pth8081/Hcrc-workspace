// server/tests/test-collapse-vpp-uniform-forms.js
//
// Regression test cho đợt "thu gọn form nhập" (10/2026, pattern chuẩn mhVendorFormWrap/openMhVendorForm
// — module-muahang.js: form wrap ẩn mặc định trong HTML tĩnh, 1 nút riêng "+ ..." bên ngoài mở form, 1
// nút "✕ Thu Gọn" bên trong form ở hàng nút hành động cuối). Tập trung vào module Đồng Phục (module-
// dongphuc.js) — còn lại 2 form LOẠI B (#uniformCatalogAdminForm/#uniformTransferRequestForm) để xác
// nhận quyền gác đúng NÚT (không còn gác form tự ẩn/hiện theo quyền như trước). (#uniformCreatePeriodBlock
// — form phức tạp nhất, ban đầu là trọng tâm của đợt này — đã GỠ HẲN khỏi code cùng toàn bộ tab "Kỳ Cấp
// Phát", 12/2026, theo yêu cầu người dùng xoá hẳn tab đó.)
//
// Dùng chung hạ tầng tests/testHarness.js (như test-uniform.js/test-uniform-phase2.js) — mock backend
// chạy thẳng lib/recordActions.js + lib/createValidation.js thật, chỉ tầng lưu trữ là giả lập.
//
// Chạy: node server/tests/test-collapse-vpp-uniform-forms.js
'use strict';
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8997;

const STORES = ['Siêu Thị Hội An', 'Siêu Thị Đà Nẵng'];

const HC = { username: 'hc1', name: 'Nguyễn Văn Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true }, active: true };
// APPROVER: chỉ uniformApprove (KHÔNG uniformManage) — KHÔNG được thấy/mở form Danh Mục Đồng Phục
// (canEdit chỉ xét admin/uniformManage, xem renderUniformCatalogList()) — đúng kịch bản quyền cần
// kiểm chứng ở đợt thu gọn form này.
const APPROVER = { username: 'approver1', name: 'Người Duyệt Đồng Phục', dept: 'Hành Chính', perms: { uniformApprove: true }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC, APPROVER],
  uniformCatalog: [{ id: 1, name: 'Áo đồng phục nam', sizes: ['S', 'M', 'L', 'XL'] }]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    await proceedAfterAuth(u);
  }, user);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  require('./testHarness').withAutoPane(page);
  const run = createRunner();

  try {
    // ===================== #uniformCatalogAdminForm ("Danh Mục Đồng Phục", LOẠI B theo canEdit) =====================
    await run.run(
      'uniformCatalogAdminForm: ẨN mặc định cho HC (canEdit=true) — nút "+ Thêm Mặt Hàng" HIỆN; APPROVER (canEdit=false) KHÔNG thấy nút, form luôn ẨN',
      async () => {
        await loginAs(page, HC);
        const hcState = await page.evaluate(() => {
          switchTab('uniform');
          setUniformSubTab('REGISTRATION');
          return {
            formHidden: document.getElementById('uniformCatalogAdminForm').classList.contains('hidden'),
            btnHidden: document.getElementById('btnUniformCatalogNew').classList.contains('hidden')
          };
        });
        assert(hcState.formHidden, 'uniformCatalogAdminForm phải ẨN mặc định ngay cả khi HC (canEdit) vừa mở tab, chưa bấm "+"');
        assert(!hcState.btnHidden, 'Nút "+ Thêm Mặt Hàng" phải HIỆN cho HC (canEdit=true)');

        await page.click('#btnUniformCatalogNew');
        const afterOpen = await page.evaluate(() => document.getElementById('uniformCatalogAdminForm').classList.contains('hidden'));
        assert(!afterOpen, 'Bấm "+ Thêm Mặt Hàng" phải MỞ form');

        await loginAs(page, APPROVER);
        const approverState = await page.evaluate(() => {
          switchTab('uniform');
          // APPROVER không vào được REGISTRATION -> tự fallback sang STORE, cả khối Danh Mục bị ẩn từ thẻ
          // cha (uniformCatalogSharedWrap) — đo HIỂN THỊ THẬT (offsetParent), không đọc class riêng lẻ.
          setUniformSubTab('REGISTRATION');
          return {
            subTab: activeUniformSubTab,
            formHidden: document.getElementById('uniformCatalogAdminForm').offsetParent === null,
            btnHidden: document.getElementById('btnUniformCatalogNew').offsetParent === null
          };
        });
        assertEqual(approverState.subTab, 'STORE', 'APPROVER không có quyền vào REGISTRATION, phải fallback về STORE');
        assert(approverState.btnHidden, 'APPROVER (canEdit=false) KHÔNG được thấy nút "+ Thêm Mặt Hàng"');
        assert(approverState.formHidden, 'APPROVER (canEdit=false) KHÔNG được thấy form Danh Mục Đồng Phục, kể cả khi nó đang mở dở ở phiên HC trước đó');
      }
    );

    // ===================== #uniformTransferRequestForm ("Điều Chuyển Kho...", LOẠI B theo canManageUniformStore) =====================
    await run.run(
      'uniformTransferRequestForm: APPROVER/HC (không có uniformStoreManage) KHÔNG thấy nút "+ Gửi Yêu Cầu Điều Chuyển", form luôn ẨN',
      async () => {
        await loginAs(page, HC);
        const result = await page.evaluate(() => {
          switchTab('uniform');
          setUniformSubTab('STORE');
          return {
            btnHidden: document.getElementById('btnUniformTransferNew').classList.contains('hidden'),
            formHidden: document.getElementById('uniformTransferRequestForm').classList.contains('hidden')
          };
        });
        assert(result.btnHidden, 'HC (chỉ uniformManage, không uniformStoreManage) KHÔNG được thấy nút "+ Gửi Yêu Cầu Điều Chuyển"');
        assert(result.formHidden, 'Form Điều Chuyển phải ẨN cho người không có quyền uniformStoreManage');
      }
    );
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
