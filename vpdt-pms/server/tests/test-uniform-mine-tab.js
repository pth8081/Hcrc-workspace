// server/tests/test-uniform-mine-tab.js
//
// Playwright THỰC SỰ lái trình duyệt (12/2026, theo phản hồi người dùng "cho vào cái tab mà xác nhận và
// thu hồi ở trong cái phần đồng phục luôn của nhân viên đi cho nó dễ"):
//   1. Nhân viên THƯỜNG (perms:{}, KHÔNG uniformManage/uniformStoreManage/uniformApprove/uniformRegister)
//      giờ VÀO ĐƯỢC module Đồng Phục (trước đây bị chặn hẳn ở cổng vào — canAccessUniformModule()) để
//      thấy đúng 1 tab "👤 Đồng Phục Của Tôi", mọi tab quản trị khác vẫn ẩn/bị chặn như cũ.
//   2. Tab "Của Tôi" hiện ĐÚNG phiếu cấp phát + phiếu thu hồi CỦA CHÍNH nhân viên đó (không của ai khác),
//      có nút tự xác nhận "✅ Xác nhận đã nhận"/"✅ Xác nhận đã trả" + link "🖨️ Phiếu" xem/in ngay.
//   3. Xác nhận xong, badge + bảng tự cập nhật, modal Phiếu mở đúng nội dung (Phiếu Thu Hồi Đồng Phục Từ
//      Nhân Viên — tính năng MỚI, mirror khuôn Phiếu Cấp Phát đã có).
//
// Chạy: node server/tests/test-uniform-mine-tab.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8990;
const STORES = ['Siêu Thị Sài Đồng'];
const GD = { username: 'gd1', name: 'Giám Đốc Sài Đồng', dept: 'Siêu Thị Sài Đồng', perms: { uniformStoreManage: true }, active: true };
// NV1: KHÔNG có bất kỳ quyền uniform* nào — đúng kịch bản "nhân viên thường" cần tự xác nhận.
const NV1 = { username: 'nv1', name: 'Lê Thị Nhân Viên', dept: 'Siêu Thị Sài Đồng', perms: {}, active: true };
const NV2 = { username: 'nv2', name: 'Phạm Văn Khác', dept: 'Siêu Thị Sài Đồng', perms: {}, active: true };

const myIssuance = {
  id: 1, code: 'CPDP-00001', dept: 'Siêu Thị Sài Đồng',
  employeeUsername: 'nv1', employeeName: 'Lê Thị Nhân Viên',
  items: [{ name: 'Áo đồng phục nữ', size: 'M', qty: 2 }],
  creator: 'gd1', creatorName: 'Giám Đốc Sài Đồng', createdAt: '20/12/2026 10:00',
  ackStatus: 'PENDING_ACK', ackAt: null, ackByName: null
};
const otherIssuance = { ...myIssuance, id: 2, employeeUsername: 'nv2', employeeName: 'Phạm Văn Khác', code: 'CPDP-00002' };
const myRecall = {
  id: 1, dept: 'Siêu Thị Sài Đồng', source: 'EMPLOYEE', outcome: 'TON',
  itemName: 'Áo sơ mi nam', size: 'L', qty: 1, reason: 'Đổi size',
  employeeUsername: 'nv1', employeeName: 'Lê Thị Nhân Viên',
  creator: 'gd1', creatorName: 'Giám Đốc Sài Đồng', createdAt: '21/12/2026 09:00',
  ackStatus: 'PENDING_ACK', ackAt: null, ackByName: null
};

const state = createMockState({
  depts: ['Siêu Thị Sài Đồng'],
  stores: STORES,
  users: [GD, NV1, NV2],
  uniformIssuances: [myIssuance, otherIssuance],
  uniformStockAdjustments: [myRecall]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    try { localStorage.clear(); } catch (e) {}
    await proceedAfterAuth(u);
  }, user);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();

  try {
    await run.run('Nhân viên THƯỜNG (không quyền uniform*) VÀO ĐƯỢC module, mặc định rơi về tab "Của Tôi", mọi tab quản trị khác ẩn', async () => {
      await loginAs(page, NV1);
      const result = await page.evaluate(async () => {
        const canAccess = canAccessUniformModule(currentUser);
        await switchTab('uniform');
        return {
          canAccess,
          activeTab: activeUniformSubTab,
          mineVisible: !document.getElementById('uniformSubMine').classList.contains('hidden'),
          storeBtnHidden: document.getElementById('btnUniformSubStore').classList.contains('hidden'),
          registrationBtnHidden: document.getElementById('btnUniformSubRegistration').classList.contains('hidden'),
          mineBtnVisible: !document.getElementById('btnUniformSubMine').classList.contains('hidden'),
          uniformTabIconVisible: !document.getElementById('btnUniformTab').classList.contains('hidden')
        };
      });
      assert(result.canAccess, 'canAccessUniformModule() phải cho nhân viên thường vào module');
      assert(result.uniformTabIconVisible, 'Icon nav "👕 Đồng phục" phải hiện cho nhân viên thường');
      assertEqual(result.activeTab, 'MINE', 'Mặc định phải rơi về tab "Của Tôi" (duy nhất họ thấy được)');
      assert(result.mineVisible, 'Khối uniformSubMine phải hiện');
      assert(result.storeBtnHidden, 'Nút tab Xác Nhận/Cấp Phát phải ẨN với nhân viên thường');
      assert(result.registrationBtnHidden, 'Nút tab Đăng Ký & Phân Bổ phải ẨN với nhân viên thường');
      assert(result.mineBtnVisible, 'Nút tab "Của Tôi" phải LUÔN hiện');
    });

    // LỖI ĐÃ VÁ (agent review độc lập phát hiện trước khi merge): bản vá "mặc định rơi về Của Tôi" đợt
    // đầu dùng sai cách (so khớp chuỗi 'STOCK' thay vì sentinel riêng) khiến nút "📊 Kho Đồng Phục" trở
    // thành NÚT CHẾT với nhân viên thường — bấm vào lúc nào cũng tự nhảy ngược về 'MINE'. Test này tái
    // hiện ĐÚNG kịch bản đó: sau khi đã ở 'MINE' (scenario trên), bấm TƯỜNG MINH vào nút Kho Đồng Phục.
    await run.run('LỖI ĐÃ VÁ: nhân viên thường bấm tường minh "📊 Kho Đồng Phục" phải MỞ ĐƯỢC (không còn là nút chết tự nhảy về "Của Tôi")', async () => {
      const activeTab = await page.evaluate(async () => {
        await switchTab('uniform'); // mô phỏng lại đúng y hệt: đã từng ở MINE, giờ chuyển tab đi/về
        document.getElementById('btnUniformSubStock').click();
        return activeUniformSubTab;
      });
      assertEqual(activeTab, 'STOCK', 'Bấm nút "📊 Kho Đồng Phục" phải mở ĐÚNG tab Kho, không tự nhảy về "Của Tôi"');
    });

    await run.run('Tab "Của Tôi": chỉ hiện ĐÚNG phiếu cấp phát/thu hồi CỦA CHÍNH nhân viên đang đăng nhập', async () => {
      await page.evaluate(() => setUniformSubTab('MINE')); // quay lại MINE trước khi kiểm tra bảng bên dưới
      const html = await page.evaluate(() => ({
        issued: document.getElementById('uniformMineIssuedTableBody').innerText,
        recalled: document.getElementById('uniformMineRecalledTableBody').innerText
      }));
      assert(html.issued.includes('CPDP-00001') || html.issued.includes('Áo đồng phục nữ'), 'Phải thấy phiếu cấp phát CỦA MÌNH');
      assert(!html.issued.includes('CPDP-00002'), 'KHÔNG được thấy phiếu cấp phát của đồng nghiệp khác (nv2)');
      assert(html.recalled.includes('Áo sơ mi nam'), 'Phải thấy phiếu thu hồi của mình');
    });

    await run.run('Tự xác nhận "✅ Xác nhận đã nhận" ngay trong tab "Của Tôi" -> badge đổi, phiếu xem được', async () => {
      page.on('dialog', d => d.accept());
      await page.click('#uniformMineIssuedTableBody button[data-op="acknowledgeUniformIssuanceAction"]');
      await page.waitForTimeout(150);
      const badgeText = await page.locator('#uniformMineIssuedTableBody').innerText();
      assert(badgeText.includes('Đã xác nhận'), 'Badge phải đổi thành "Đã xác nhận" sau khi tự ack');
      assert(!badgeText.includes('Xác nhận đã nhận'), 'Nút "Xác nhận đã nhận" phải biến mất sau khi đã ack');
    });

    await run.run('Tự xác nhận "✅ Xác nhận đã trả" (Phiếu Thu Hồi) ngay trong tab "Của Tôi" -> badge đổi', async () => {
      await page.click('#uniformPaneBar >> text=Bị Thu Hồi');
      await page.click('#uniformMineRecalledTableBody button[data-op="acknowledgeUniformStockAdjustmentAction"]');
      await page.waitForTimeout(150);
      const badgeText = await page.locator('#uniformMineRecalledTableBody').innerText();
      assert(badgeText.includes('Đã xác nhận'), 'Badge phiếu thu hồi phải đổi thành "Đã xác nhận" sau khi tự ack');
      assert(!badgeText.includes('Xác nhận đã trả'), 'Nút "Xác nhận đã trả" phải biến mất sau khi đã ack');
    });

    await run.run('Phiếu Thu Hồi Đồng Phục Từ Nhân Viên: xem đúng nội dung + chữ ký "Nhân Viên Trả Lại" đã đóng dấu ĐÃ XÁC NHẬN', async () => {
      const slip = await page.evaluate(() => {
        viewUniformStockAdjustmentSlip(1);
        return {
          title: document.getElementById('viewModalTitle').innerText,
          content: document.getElementById('viewModalContent').innerHTML
        };
      });
      assert(slip.title.includes('Lê Thị Nhân Viên'), 'Tiêu đề modal phải đúng tên nhân viên');
      assert(slip.content.includes('Phiếu Thu Hồi Đồng Phục Từ Nhân Viên'), 'Phải đúng tiêu đề phiếu mới');
      assert(slip.content.includes('Nhân Viên Trả Lại'), 'Phải có cột chữ ký "Nhân Viên Trả Lại"');
      assert(slip.content.includes('ĐÃ XÁC NHẬN'), 'Phải đóng dấu ĐÃ XÁC NHẬN sau khi vừa ack ở bước trên');
      await page.evaluate(() => closeViewDocModal());
    });

    await run.run('Hỏng / Hủy / Mất nằm ở mục riêng, không lẫn vào mục Bị Thu Hồi; xác nhận được', async () => {
      await page.evaluate(() => {
        DB.uniformStockAdjustments.push({ id: 77, code: 'HCRC_004_NV1_22122026_CP1_HH1', dept: 'Siêu Thị Sài Đồng', source: 'EMPLOYEE', outcome: 'MAT', employeeUsername: 'nv1', employeeName: 'Lê Thị Nhân Viên', items: [{ name: 'Mũ', size: '', qty: 1 }, { name: 'Tạp dề', size: 'L', qty: 2 }], itemName: 'x', size: '', qty: 3, reason: 'Làm rơi', createdAt: '09:00:00 22/12/2026', ackStatus: 'PENDING_ACK' });
        renderUniformMineTab();
      });
      const damaged = await page.innerText('#uniformMineDamagedTableBody');
      assert(damaged.includes('Mũ × 1') && damaged.includes('Tạp dề (L) × 2') && damaged.includes('Mất') && damaged.includes('_HH1'), damaged);
      assert(damaged.includes('Xác nhận') && !damaged.includes('Xác nhận đã trả'), 'đồ mất thì không ghi "đã trả"');
      assert(!(await page.innerText('#uniformMineRecalledTableBody')).includes('Mũ'), 'không lẫn vào mục thu hồi');
      await page.evaluate(() => { DB.uniformStockAdjustments = DB.uniformStockAdjustments.filter(x => x.id !== 77); renderUniformMineTab(); });
    });

    await run.run('Bảo mật: nhân viên KHÁC (nv2) không hề NHẬN được phiếu thu hồi của nv1 qua GET /api/data (lọc từ gốc server, không chỉ chặn ở client)', async () => {
      await loginAs(page, NV2);
      const recallIds = await page.evaluate(() => (DB.uniformStockAdjustments || []).map(x => x.id));
      assert(!recallIds.includes(1), 'Bản ghi thu hồi của nv1 (id=1) KHÔNG được xuất hiện trong dữ liệu của nv2 — canViewUniformStockAdjustment() phải lọc từ server, không chỉ chặn hiển thị phiếu ở client');
    });

    await run.run('canAccessUniformStockAdjustmentSlip(): từ chối tường minh nếu lỡ có dữ liệu trong tay (phòng vệ sâu, không chỉ dựa vào lọc DB)', async () => {
      const canView = await page.evaluate(() => {
        const fakeAdj = { source: 'EMPLOYEE', employeeUsername: 'nv1', dept: 'Siêu Thị Sài Đồng' };
        return canAccessUniformStockAdjustmentSlip(currentUser, fakeAdj);
      });
      assert(!canView, 'canAccessUniformStockAdjustmentSlip() phải tự từ chối nv2 xem phiếu của nv1, không chỉ trông chờ lọc ở GET /api/data');
    });

    run.summary();
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error('❌ LỖI:', err); process.exit(1); });
