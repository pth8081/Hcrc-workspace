// server/tests/test-uniform-collapsible-sections.js
//
// Playwright THỰC SỰ lái trình duyệt (12/2026, theo phản hồi người dùng "các mục mà dài trong module
// đồng phục đề có nút thu gọn lại giúp tôi nhé, ví dụ như ảnh tôi gửi là một TH" — ảnh gửi là khối
// "📋 Danh Mục Đồng Phục"):
//   Xác nhận hàm dùng chung toggleCollapsibleCard() (core.js) hoạt động đúng cho từng khối DÀI đã thêm
//   nút "▾ Thu Gọn" mới ở uniformSection.html — bấm 1 lần ẩn đúng nội dung + đổi chữ nút thành
//   "▸ Mở Rộng", bấm lại hiện lại đúng nội dung + đổi chữ nút về "▾ Thu Gọn". KHÔNG thu gọn phần cố định
//   (tiêu đề/nút hành động) — chỉ ẩn/hiện đúng phần nội dung DÀI (danh sách/bảng/lịch sử).
//
// Chạy: node server/tests/test-uniform-collapsible-sections.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8989;
const STORES = ['Siêu Thị A'];

// HC: uniformManage — vào được REGISTRATION (Danh Mục + Kỳ Đăng Ký), KHÔNG vào STORE/canRegister
// (uniformManage tự có canApprove=true nên vẫn canSeeStore — loại moduleAccess.uniformStore để tránh
// mơ hồ, giữ đúng tinh thần test-uniform-catalog-shared-registration.js đã làm trước đó).
const HC = { username: 'hc1', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true, moduleAccess: { uniform: true, uniformPeriods: true, uniformStore: false, uniformRegistration: true } }, active: true };
// GD: uniformStoreManage, dept = "Siêu Thị A" — vào được STORE (Lịch Sử Cấp Phát NV/Đang Giữ/Lịch Sử
// Hỏng-Hủy-Thu Hồi/Lịch Sử Điều Chuyển) VÀ REGISTRATION (Đăng ký của siêu thị tôi).
const GD = { username: 'gd1', name: 'Giám Đốc A', dept: 'Siêu Thị A', perms: { uniformStoreManage: true }, active: true };

const state = createMockState({
  depts: ['Hành Chính', 'Siêu Thị A'],
  stores: STORES,
  users: [HC, GD],
  uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }],
  uniformRegPeriods: [{ id: 1, name: 'Kỳ 12/2026', regStatus: 'OPEN', catalogItems: [{ name: 'Áo Polo', size: 'L' }], createdAt: new Date().toISOString(), createdBy: 'hc1' }]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    try { localStorage.clear(); } catch (e) {}
    await proceedAfterAuth(u);
  }, user);
}
async function openSubTab(page, tab) {
  await page.evaluate(async (t) => { await switchTab('uniform'); setUniformSubTab(t); }, tab);
}

// Bấm nút thu gọn, xác nhận body ẩn + chữ nút đổi, bấm lại xác nhận hiện lại + chữ nút đổi về.
async function assertToggleWorks(page, bodyId, btnId, label) {
  const bodySel = `#${bodyId}`, btnSel = `#${btnId}`;
  assert(await page.locator(bodySel).isVisible(), `[${label}] Nội dung phải HIỆN mặc định trước khi bấm`);
  assertEqual((await page.locator(btnSel).innerText()).trim(), '▾ Thu Gọn', `[${label}] Nút phải hiện "▾ Thu Gọn" lúc đầu`);
  await page.click(btnSel);
  assert(!(await page.locator(bodySel).isVisible()), `[${label}] Nội dung phải ẨN sau khi bấm Thu Gọn`);
  assertEqual((await page.locator(btnSel).innerText()).trim(), '▸ Mở Rộng', `[${label}] Nút phải đổi thành "▸ Mở Rộng" sau khi ẩn`);
  await page.click(btnSel);
  assert(await page.locator(bodySel).isVisible(), `[${label}] Nội dung phải HIỆN LẠI sau khi bấm Mở Rộng`);
  assertEqual((await page.locator(btnSel).innerText()).trim(), '▾ Thu Gọn', `[${label}] Nút phải đổi lại "▾ Thu Gọn" sau khi hiện lại`);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();

  try {
    await run.run('REGISTRATION (HC): "📋 Danh Mục Đồng Phục" thu gọn/mở lại đúng', async () => {
      await loginAs(page, HC);
      await openSubTab(page, 'REGISTRATION');
      assert(!(await page.locator('#uniformCatalogCardBody').isVisible()), 'Danh Mục thu gọn sẵn (v32.61)');
      await page.click('#btnUniformCatalogCollapse');
      await assertToggleWorks(page, 'uniformCatalogCardBody', 'btnUniformCatalogCollapse', 'Danh Mục Đồng Phục');
    });

    await run.run('REGISTRATION (HC): "🗓️ Kỳ Đăng Ký Đồng Phục" (danh sách kỳ) thu gọn/mở lại đúng', async () => {
      await assertToggleWorks(page, 'uniformRegPeriodsListWrap', 'btnUniformRegPeriodsListCollapse', 'Kỳ Đăng Ký Đồng Phục');
    });

    await run.run('PERIODS (HC): khối Danh Mục dùng chung VẪN thu gọn/mở lại đúng (không tạo 2 trạng thái lệch nhau)', async () => {
      await openSubTab(page, 'PERIODS');
      assert(await page.locator('#uniformCatalogSharedWrap').isVisible(), 'Khối Danh Mục phải hiện ở PERIODS');
      await assertToggleWorks(page, 'uniformCatalogCardBody', 'btnUniformCatalogCollapse', 'Danh Mục Đồng Phục (từ PERIODS)');
    });

    await run.run('STORE (GD): "📋 Lịch Sử Cấp Phát Cho Nhân Viên" thu gọn/mở lại đúng', async () => {
      await loginAs(page, GD);
      await openSubTab(page, 'STORE');
      await assertToggleWorks(page, 'uniformIssuanceHistoryCardBody', 'btnUniformIssuanceHistoryCollapse', 'Lịch Sử Cấp Phát Cho Nhân Viên');
    });

    await run.run('STORE (GD): "🧍 Đồng Phục Nhân Viên Đang Giữ" thu gọn/mở lại đúng', async () => {
      await assertToggleWorks(page, 'uniformHoldingsCardBody', 'btnUniformHoldingsCollapse', 'Đồng Phục Nhân Viên Đang Giữ');
    });

    await run.run('STORE (GD): "📋 Lịch Sử Hỏng / Hủy / Thu Hồi" thu gọn/mở lại đúng', async () => {
      await assertToggleWorks(page, 'uniformAdjustmentsCardBody', 'btnUniformAdjustmentsCollapse', 'Lịch Sử Hỏng / Hủy / Thu Hồi');
    });

    await run.run('STORE (GD): "📋 Lịch Sử Điều Chuyển" thu gọn/mở lại đúng (không ảnh hưởng 3 khối "Chờ Duyệt/Đang Vận Chuyển/Chờ Xác Nhận" bên trên)', async () => {
      await assertToggleWorks(page, 'uniformTransfersHistoryCardBody', 'btnUniformTransfersHistoryCollapse', 'Lịch Sử Điều Chuyển');
      // Các khối hành động (không thu gọn) vẫn phải hiện bình thường — tránh bản vá lỡ ẩn luôn chúng.
      assert(await page.locator('#uniformTransferRequestForm').count() > 0, 'Form Gửi Yêu Cầu Điều Chuyển vẫn phải còn trong DOM (không bị gộp nhầm vào khối thu gọn)');
    });

    await run.run('REGISTRATION (GD): "Đăng ký của siêu thị tôi (mọi kỳ)" thu gọn/mở lại đúng', async () => {
      await openSubTab(page, 'REGISTRATION');
      assert(await page.locator('#uniformRegisterWrap').isVisible(), 'Khối Đăng Ký Đồng Phục phải hiện cho uniformStoreManage');
      await assertToggleWorks(page, 'uniformMyRegistrationsCardBody', 'btnUniformMyRegistrationsCollapse', 'Đăng ký của siêu thị tôi (mọi kỳ)');
    });

    run.summary();
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error('❌ LỖI:', err); process.exit(1); });
