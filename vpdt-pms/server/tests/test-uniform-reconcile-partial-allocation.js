// server/tests/test-uniform-reconcile-partial-allocation.js
//
// Test Playwright THỰC SỰ lái trình duyệt cho tính năng MỚI (12/2026, theo yêu cầu người dùng): ở màn
// "⚖️ Đối Soát Kho & Điều Chỉnh", Hành Chính được CHỌN xác nhận cấp phát cho TỪNG siêu thị hoặc TẤT CẢ
// siêu thị cùng lúc — siêu thị bị thiếu hàng/chưa chọn có thể để lại xác nhận ở đợt sau (vẫn giữ nguyên
// SUBMITTED, kỳ đăng ký tự hiện lại ở dropdown đối soát cho đợt tiếp theo). Xem
// tests/test-uniform-registration-flow.js cho luồng "xác nhận TẤT CẢ cùng lúc" (hành vi mặc định/cũ,
// không hề đổi — mặc định mọi siêu thị đều ĐƯỢC CHỌN sẵn khi mở màn đối soát).
//
// Chạy: node server/tests/test-uniform-reconcile-partial-allocation.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8987;
const STORES = ['Siêu Thị A', 'Siêu Thị B', 'Siêu Thị C'];

const HC = { username: 'hc1', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };
const GD_B = { username: 'gd_b', name: 'GĐ Siêu Thị B', dept: 'Siêu Thị B', perms: { uniformStoreManage: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC, GD_B],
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

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  require('./testHarness').withAutoPane(page);
  const run = createRunner();
  let periodId;

  try {
    // ===== Chuẩn bị: kho đủ cho CẢ 3 siêu thị (10 mỗi siêu thị = 30), kỳ đăng ký, 3 siêu thị đăng ký =====
    await run.run('Chuẩn bị: HC nhập kho 30, tạo kỳ, 3 siêu thị A/B/C đều đăng ký 10', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click('[data-op="openUniformStockInForm"]');
      await page.selectOption('#uniformStockInName', 'Áo Polo');
      await page.selectOption('#uniformStockInSize', 'L');
      await page.fill('#uniformStockInQty', '30');
      await page.click('[data-op="submitUniformStockIn"]');

      await page.click('[data-op="openUniformRegPeriodForm"]');
      await page.fill('#uniformRegPeriodName', 'Kỳ Phân Bổ Từng Phần');
      await page.check('#uniformRegPeriodCatalogPicker input[data-arg0="Áo Polo|||L"]');
      await page.click('[data-op="submitUniformRegPeriod"]');
      periodId = await page.evaluate(() => DB.uniformRegPeriods.find(p => p.name === 'Kỳ Phân Bổ Từng Phần').id);
      assert(periodId, 'Phải tạo được kỳ đăng ký');

      for (const dept of STORES) {
        const user = dept === 'Siêu Thị B' ? GD_B : { username: `gd_${dept}`, name: `GĐ ${dept}`, dept, perms: { uniformStoreManage: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };
        if (dept !== 'Siêu Thị B') state.users.push(user);
        await loginAs(page, user);
        await openRegistrationTab(page);
        await page.selectOption('#uniformRegisterPeriodSelect', String(periodId));
        await page.fill('#uniformRegisterFormBody input[data-arg0="Áo Polo|||L"]', '10');
        await page.click('[data-op="submitUniformRegistration"]');
      }
      const regs = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid), periodId);
      assertEqual(regs.length, 3, 'Phải có đủ 3 đăng ký (A/B/C)');

      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click(`[data-op="closeUniformRegPeriodAction"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
    });

    // ===== 1) Mở Đối Soát: mặc định TẤT CẢ siêu thị đều được chọn sẵn (giữ nguyên hành vi cũ) =====
    await run.run('Đối Soát: mặc định mở ra đã tick sẵn CẢ 3 siêu thị, nút ghi "Tất Cả Siêu Thị"', async () => {
      await page.selectOption('#uniformReconcilePeriodSelect', String(periodId));
      const checkedCount = await page.evaluate(() => document.querySelectorAll('#uniformReconcileBody input[type="checkbox"]:checked').length);
      assertEqual(checkedCount, 3, 'Mặc định phải tick sẵn cả 3 siêu thị');
      const btnText = await page.locator('[data-op="confirmUniformReconcileAllocation"]').innerText();
      assert(btnText.includes('Tất Cả Siêu Thị'), `Nút phải ghi rõ "Tất Cả Siêu Thị" khi chọn hết, thấy: ${btnText}`);
    });

    // ===== 2) Bỏ tick Siêu Thị C -> nút đổi nhãn đúng N/M, Deselect/Select All hoạt động =====
    await run.run('Đối Soát: bỏ tick Siêu Thị C -> nút đổi nhãn "2/3 siêu thị đã chọn"', async () => {
      await page.uncheck('th label:has-text("Siêu Thị C") input[type="checkbox"]');
      const btnText = await page.locator('[data-op="confirmUniformReconcileAllocation"]').innerText();
      assert(btnText.includes('2/3'), `Nút phải ghi "2/3 siêu thị đã chọn", thấy: ${btnText}`);
    });

    await run.run('Đối Soát: "⬜ Bỏ Chọn Tất Cả" -> không còn siêu thị nào tick, nút Xác Nhận bị disabled', async () => {
      await page.click('[data-op="deselectAllUniformReconcileDepts"]');
      const checkedCount = await page.evaluate(() => document.querySelectorAll('#uniformReconcileBody input[type="checkbox"]:checked').length);
      assertEqual(checkedCount, 0, 'Bỏ Chọn Tất Cả phải bỏ tick hết');
      const disabled = await page.evaluate(() => document.querySelector('[data-op="confirmUniformReconcileAllocation"]').disabled);
      assert(disabled, 'Không chọn siêu thị nào thì nút Xác Nhận Cấp Phát phải bị disabled');
    });

    await run.run('Đối Soát: "☑️ Chọn Tất Cả" -> tick lại đủ 3, rồi bỏ riêng Siêu Thị C để xác nhận từng phần', async () => {
      await page.click('[data-op="selectAllUniformReconcileDepts"]');
      const checkedCount = await page.evaluate(() => document.querySelectorAll('#uniformReconcileBody input[type="checkbox"]:checked').length);
      assertEqual(checkedCount, 3, 'Chọn Tất Cả phải tick lại đủ 3');
      await page.uncheck('th label:has-text("Siêu Thị C") input[type="checkbox"]');
    });

    // ===== 3) Xác nhận cấp phát CHỈ cho A và B, để lại C =====
    await run.run('Xác Nhận Cấp Phát (A, B) — C vẫn giữ nguyên SUBMITTED để đợt sau', async () => {
      await page.click(`[data-op="confirmUniformReconcileAllocation"][data-arg0="${periodId}"]`);
      const modalText = await page.locator('#genericConfirmModal').innerText();
      assert(modalText.includes('2/3'), `Hộp thoại xác nhận phải nhắc rõ "2/3 siêu thị", thấy: ${modalText}`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const regs = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid), periodId);
      const a = regs.find(r => r.dept === 'Siêu Thị A');
      const b = regs.find(r => r.dept === 'Siêu Thị B');
      const c = regs.find(r => r.dept === 'Siêu Thị C');
      assertEqual(a.status, 'ALLOCATED', 'Siêu Thị A phải chuyển ALLOCATED');
      assertEqual(b.status, 'ALLOCATED', 'Siêu Thị B phải chuyển ALLOCATED');
      assertEqual(c.status, 'SUBMITTED', 'Siêu Thị C KHÔNG được chọn -> phải GIỮ NGUYÊN SUBMITTED');
    });

    // ===== 4) Kỳ vẫn tự hiện lại ở dropdown đối soát (vì C còn SUBMITTED) cho đợt sau =====
    await run.run('Kỳ vẫn tự hiện lại ở dropdown Đối Soát (còn Siêu Thị C SUBMITTED) cho đợt sau', async () => {
      const options = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformReconcilePeriodSelect option')).map(o => o.value));
      assert(options.includes(String(periodId)), 'Kỳ phải vẫn còn trong danh sách lựa chọn đối soát vì Siêu Thị C còn SUBMITTED');
      await page.selectOption('#uniformReconcilePeriodSelect', String(periodId));
      const depts = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformReconcileBody th label')).map(l => l.innerText.trim()));
      assertEqual(depts.length, 1, 'Đợt đối soát sau chỉ còn đúng 1 siêu thị (C) để xác nhận');
      assert(depts[0].includes('Siêu Thị C'), `Phải chỉ còn Siêu Thị C, thấy: ${depts.join(',')}`);
    });

    // ===== 5) Đợt sau: xác nhận nốt cho Siêu Thị C =====
    await run.run('Đợt sau: Xác Nhận Cấp Phát cho Siêu Thị C -> ALLOCATED, kỳ vẫn xem lại được và báo đã phân bổ đủ', async () => {
      assert(await page.isDisabled('[data-op="confirmUniformReconcileAllocation"]'), 'Siêu thị chưa chọn ở lượt trước không tự được chọn (v33.67)');
      await page.click('[data-op="selectAllUniformReconcileDepts"]');
      const btnText = await page.locator('[data-op="confirmUniformReconcileAllocation"]').innerText();
      assert(btnText.includes('Tất Cả Siêu Thị'), 'Chỉ còn 1 siêu thị -> mặc định chọn hết -> nút phải ghi "Tất Cả Siêu Thị"');
      await page.click(`[data-op="confirmUniformReconcileAllocation"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const c = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị C'), periodId);
      assertEqual(c.status, 'ALLOCATED', 'Siêu Thị C cuối cùng cũng phải chuyển ALLOCATED ở đợt sau');
      const options = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformReconcilePeriodSelect option')).map(o => o.value));
      assert(options.includes(String(periodId)), 'Kỳ đã phân bổ hết vẫn chọn được để xem tình hình (v33.66)');
      assert((await page.innerText('#uniformReconcileBody')).includes('Đã phân bổ đủ (3)'));
    });

    // ===== 6) Siêu Thị C vẫn xác nhận nhận hàng bình thường sau khi được cấp phát ở đợt 2 =====
    await run.run('Siêu Thị C (đợt sau) vẫn xác nhận nhận hàng + vào Kho Đồng Phục bình thường', async () => {
      const cUser = state.users.find(u => u.dept === 'Siêu Thị C');
      await loginAs(page, cUser);
      await openRegistrationTab(page);
      const regId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị C').id, periodId);
      await page.click(`[data-op="receiveUniformRegistrationAction"][data-arg0="${regId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const stock = await page.evaluate(() => {
        const s = computeUniformStockClient('Siêu Thị C');
        const row = s.get('Áo Polo|||L');
        return row ? row.stock : null;
      });
      assertEqual(stock, 10, 'Siêu Thị C xác nhận nhận ở đợt sau vẫn phải vào đúng Kho Đồng Phục (10)');
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-uniform-reconcile-partial-allocation.js:', err);
  process.exitCode = 1;
});
