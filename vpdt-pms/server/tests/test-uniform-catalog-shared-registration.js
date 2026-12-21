// server/tests/test-uniform-catalog-shared-registration.js
//
// Playwright THỰC SỰ lái trình duyệt (12/2026, theo phản hồi người dùng "tạo kỳ đăng ký rồi đâu cần kỳ
// cấp phát nữa", rồi tiếp "cho phép thêm mặt hàng mới hoặc có file upload, cho phép ghi chú như vpp"):
//   1. "📋 Danh Mục Đồng Phục" (trước đây CHỈ nằm trong subtab PERIODS) giờ DÙNG CHUNG — hiện ĐẦY ĐỦ
//      (thêm/sửa/xoá được) khi đang ở subtab REGISTRATION, KHÔNG cần mở subtab PERIODS nữa.
//   2. Thêm 1 mặt hàng MỚI (kèm Ghi Chú) ngay từ subtab REGISTRATION -> khung "Chọn Mặt Hàng" của form
//      "Tạo Kỳ Đăng Ký" PHẢI tự cập nhật NGAY, không cần đóng/mở lại form.
//   3. Ghi Chú hiển thị đúng ở cả danh sách Danh Mục lẫn khung "Chọn Mặt Hàng" (icon 📝 + tooltip).
//   4. Tắt moduleAccess.uniformPeriods (mô phỏng Khối 0 "ẩn Kỳ Cấp Phát cũ") -> nút subtab PERIODS biến
//      mất, nhưng khối "Danh Mục Đồng Phục" trong REGISTRATION vẫn đầy đủ chức năng (KHÔNG bị ăn theo) —
//      xác nhận đúng thiết kế "gác theo subTab, không gác theo canSeePeriods/moduleAccess.uniformPeriods".
//
// Chạy: node server/tests/test-uniform-catalog-shared-registration.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8988;
const STORES = ['Siêu Thị A'];

// moduleAccess.uniformStore=false NGAY TỪ ĐẦU (không liên quan gì tới việc test, chỉ để kịch bản
// "tắt uniformPeriods" ở cuối rơi ĐÚNG về subtab REGISTRATION — HC có uniformManage nên canApprove=true,
// tự đủ điều kiện vào CẢ STORE lẫn REGISTRATION, cần loại STORE ra để không mơ hồ thứ tự fallback).
const HC = { username: 'hc1', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true, moduleAccess: { uniform: true, uniformPeriods: true, uniformStore: false, uniformRegistration: true } }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC],
  uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    try { localStorage.clear(); } catch (e) {}
    await proceedAfterAuth(u);
  }, user);
}
async function openRegistrationTab(page) {
  await page.evaluate(async () => { await switchTab('uniform'); setUniformSubTab('REGISTRATION'); });
}
async function openPeriodsTab(page) {
  await page.evaluate(async () => { await switchTab('uniform'); setUniformSubTab('PERIODS'); });
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();

  try {
    await run.run('REGISTRATION: khối "Danh Mục Đồng Phục" hiện đầy đủ (list + nút Thêm Mặt Hàng) dù KHÔNG mở subtab PERIODS', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      assert(await page.locator('#uniformCatalogSharedWrap').isVisible(), 'Khối Danh Mục Đồng Phục phải hiện ở REGISTRATION');
      assert(await page.locator('#btnUniformCatalogNew').isVisible(), 'Nút "+ Thêm Mặt Hàng" phải hiện cho uniformManage');
      const listText = await page.locator('#uniformCatalogListWrap').innerText();
      assert(listText.includes('Áo Polo'), 'Danh sách phải hiện mặt hàng có sẵn (Áo Polo)');
    });

    await run.run('REGISTRATION: thêm mặt hàng MỚI (kèm Ghi Chú) -> khung "Chọn Mặt Hàng" tự cập nhật NGAY, không cần mở lại form', async () => {
      await page.click('[data-op="openUniformRegPeriodForm"]'); // mở form Tạo Kỳ Đăng Ký TRƯỚC — picker đang hiện trên màn
      const beforeCount = await page.locator('#uniformRegPeriodCatalogPicker label').count();

      await page.click('[data-op="openUniformCatalogForm"]');
      await page.fill('#uniformCatalogName', 'Áo Sơ Mi Mới');
      await page.fill('#uniformCatalogSizes', 'M, L');
      await page.fill('#uniformCatalogNote', 'Hàng mới về, ưu tiên size L trở lên');
      await page.click('[data-op="saveUniformCatalogItem"]');

      const afterCount = await page.locator('#uniformRegPeriodCatalogPicker label').count();
      assertEqual(afterCount, beforeCount + 2, 'Picker phải tự thêm NGAY 2 dòng mới (M + L) không cần reload/mở lại form');
      const pickerText = await page.locator('#uniformRegPeriodCatalogPicker').innerText();
      assert(pickerText.includes('Áo Sơ Mi Mới'), 'Picker phải hiện tên mặt hàng mới thêm');
      assert(pickerText.includes('📝'), 'Picker phải hiện icon ghi chú cho mặt hàng có Ghi Chú');

      // Chọn NGAY mặt hàng vừa thêm cho kỳ đăng ký đang tạo — xác nhận có thể dùng được luôn, không cần
      // đóng/mở lại form hay chuyển tab.
      await page.check('#uniformRegPeriodCatalogPicker input[data-arg0="Áo Sơ Mi Mới|||L"]');
      await page.fill('#uniformRegPeriodName', 'Kỳ Có Mặt Hàng Mới');
      await page.click('[data-op="submitUniformRegPeriod"]');
      const period = await page.evaluate(() => DB.uniformRegPeriods.find(p => p.name === 'Kỳ Có Mặt Hàng Mới'));
      assert(period, 'Phải tạo được kỳ đăng ký');
      assert((period.catalogItems || []).some(it => it.name === 'Áo Sơ Mi Mới' && it.size === 'L'), 'Kỳ phải chứa đúng mặt hàng mới vừa thêm');
    });

    await run.run('Danh Mục: Ghi Chú hiển thị đúng ở danh sách + sửa lại Ghi Chú cập nhật đúng', async () => {
      const listText = await page.locator('#uniformCatalogListWrap').innerText();
      assert(listText.includes('Hàng mới về, ưu tiên size L trở lên'), 'Danh sách phải hiện Ghi Chú vừa nhập');
      // Sửa lại ghi chú.
      const itemId = await page.evaluate(() => DB.uniformCatalog.find(c => c.name === 'Áo Sơ Mi Mới').id);
      await page.click(`[data-op="editUniformCatalogItem"][data-arg0="${itemId}"]`);
      const noteVal = await page.inputValue('#uniformCatalogNote');
      assertEqual(noteVal, 'Hàng mới về, ưu tiên size L trở lên', 'Form sửa phải tự điền đúng Ghi Chú cũ');
      await page.fill('#uniformCatalogNote', 'Đã nhập thêm hàng, đủ mọi size');
      await page.click('[data-op="saveUniformCatalogItem"]');
      const updatedNote = await page.evaluate(() => DB.uniformCatalog.find(c => c.name === 'Áo Sơ Mi Mới').note);
      assertEqual(updatedNote, 'Đã nhập thêm hàng, đủ mọi size', 'Ghi Chú phải được cập nhật đúng sau khi Sửa');
    });

    await run.run('Tắt moduleAccess.uniformPeriods (mô phỏng "ẩn Kỳ Cấp Phát cũ") -> nút PERIODS biến mất, Danh Mục ở REGISTRATION vẫn đầy đủ chức năng', async () => {
      await page.evaluate(() => { currentUser.perms.moduleAccess.uniformPeriods = false; });
      await openPeriodsTab(page); // vẫn gọi được hàm — kiểm tra UI tự fallback đúng, không throw
      const periodsBtnHidden = await page.locator('#btnUniformSubPeriods').evaluate(el => el.classList.contains('hidden'));
      assert(periodsBtnHidden, 'Nút subtab "📦 Kỳ Cấp Phát" phải tự ẩn khi tắt moduleAccess.uniformPeriods');
      // setUniformSubTab('PERIODS') tự fallback sang subtab khác còn quyền (REGISTRATION) — xác nhận
      // KHÔNG rơi vào màn trắng, và Danh Mục vẫn dùng được bình thường ở đó.
      const activeTab = await page.evaluate(() => activeUniformSubTab);
      assertEqual(activeTab, 'REGISTRATION', 'Mất quyền PERIODS phải tự fallback sang REGISTRATION (còn quyền)');
      assert(await page.locator('#uniformCatalogSharedWrap').isVisible(), 'Danh Mục Đồng Phục vẫn phải hiện đầy đủ dù đã tắt moduleAccess.uniformPeriods');
      assert(await page.locator('#btnUniformCatalogNew').isVisible(), 'Nút "+ Thêm Mặt Hàng" vẫn phải dùng được — không bị ăn theo việc ẩn Kỳ Cấp Phát cũ');
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-uniform-catalog-shared-registration.js:', err);
  process.exitCode = 1;
});
