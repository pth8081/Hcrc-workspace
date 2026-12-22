// server/tests/test-uniform-profile-recall.js
//
// Playwright THỰC SỰ lái trình duyệt (12/2026, theo yêu cầu người dùng "triển khai thêm vào Hồ Sơ Cá
// Nhân luôn phần Thu Hồi"): màn "👕 Đồng Phục Của Tôi" sẵn có trong Hồ Sơ Cá Nhân (#pfUniformSection,
// core.js setProfileSubTab('UNIFORM')) — trước đây CHỈ có khối cấp phát (renderMyUniformIssuancesTable())
// — nay thêm khối "↩️ Đồng Phục Tôi Bị Thu Hồi" (renderMyUniformRecallsTable()), mirror đúng cách tab
// mới "👤 Đồng Phục Của Tôi" trong module Đồng Phục (test-uniform-mine-tab.js) đã làm, nhưng ở ĐÚNG vị
// trí người dùng chỉ ra ban đầu (Hồ Sơ Cá Nhân).
//
// Lưu ý: mock GET /api/data của testHarness.js trả nguyên buildDataPayload() (không mô phỏng đúng cơ
// chế lazy-split của GET /api/data/lazy/:groupKey thật) — nên bài test này KHÔNG tái hiện được đúng lỗi
// thiếu loadTabData('uniform') đã vá (chỉ xác nhận ĐÚNG qua đọc code core.js trực tiếp, không phải qua
// test tự động) — bài test tập trung xác nhận hành vi RENDER + ACK + BẢO MẬT, vốn vẫn kiểm chứng được
// đầy đủ qua mock này.
//
// Chạy: node server/tests/test-uniform-profile-recall.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8991;
const STORES = ['Siêu Thị Sài Đồng'];
const GD = { username: 'gd1', name: 'Giám Đốc Sài Đồng', dept: 'Siêu Thị Sài Đồng', perms: { uniformStoreManage: true }, active: true };
const NV1 = { username: 'nv1', name: 'Lê Thị Nhân Viên', dept: 'Siêu Thị Sài Đồng', perms: {}, active: true };
const NV2 = { username: 'nv2', name: 'Phạm Văn Khác', dept: 'Siêu Thị Sài Đồng', perms: {}, active: true };

const myRecall = {
  id: 1, dept: 'Siêu Thị Sài Đồng', source: 'EMPLOYEE', outcome: 'TON',
  itemName: 'Áo sơ mi nam', size: 'L', qty: 1, reason: 'Đổi size',
  employeeUsername: 'nv1', employeeName: 'Lê Thị Nhân Viên',
  creator: 'gd1', creatorName: 'Giám Đốc Sài Đồng', createdAt: '21/12/2026 09:00',
  ackStatus: 'PENDING_ACK', ackAt: null, ackByName: null
};
const otherRecall = { ...myRecall, id: 2, employeeUsername: 'nv2', employeeName: 'Phạm Văn Khác' };

const state = createMockState({
  depts: ['Siêu Thị Sài Đồng'],
  stores: STORES,
  users: [GD, NV1, NV2],
  uniformStockAdjustments: [myRecall, otherRecall]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    try { localStorage.clear(); } catch (e) {}
    await proceedAfterAuth(u);
  }, user);
}
async function openProfileUniformTab(page) {
  await page.evaluate(async () => {
    openProfileModal();
    await loadModuleGroup('dongphuc');
    setProfileSubTab('UNIFORM');
  });
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();

  try {
    await run.run('Hồ Sơ Cá Nhân > "Đồng Phục Của Tôi": khối "↩️ Đồng Phục Tôi Bị Thu Hồi" hiện ĐÚNG phiếu của chính mình', async () => {
      await loginAs(page, NV1);
      await openProfileUniformTab(page);
      await page.evaluate(() => renderMyUniformRecallsTable());
      const html = await page.locator('#pfUniformRecallListWrap').innerText();
      assert(html.includes('Áo sơ mi nam'), 'Phải hiện đúng phiếu thu hồi của mình');
      assert(!html.includes('Phạm Văn Khác'), 'KHÔNG được hiện tên/phiếu của đồng nghiệp khác (nv2)');
    });

    await run.run('Bảo mật: nv2 không hề NHẬN được phiếu thu hồi của nv1 qua GET /api/data', async () => {
      await loginAs(page, NV2);
      const ids = await page.evaluate(() => (DB.uniformStockAdjustments || []).map(x => x.id));
      assert(!ids.includes(1), 'Bản ghi của nv1 (id=1) KHÔNG được có trong dữ liệu của nv2');
      await openProfileUniformTab(page);
      await page.evaluate(() => renderMyUniformRecallsTable());
      const html = await page.locator('#pfUniformRecallListWrap').innerText();
      assert(html.includes('Áo sơ mi nam'), 'nv2 phải thấy đúng phiếu thu hồi CỦA CHÍNH MÌNH (otherRecall, id=2)');
      assert(!html.includes('chưa có đồng phục nào bị thu hồi'), 'Không được báo rỗng khi thật sự có phiếu của mình');
    });

    await run.run('Không có phiếu thu hồi nào -> hiện đúng thông báo rỗng (không lỗi, không rò dữ liệu người khác)', async () => {
      const EMPTY_USER = { username: 'nv3', name: 'Chưa Từng Bị Thu Hồi', dept: 'Siêu Thị Sài Đồng', perms: {}, active: true };
      state.users.push(EMPTY_USER);
      await loginAs(page, EMPTY_USER);
      await openProfileUniformTab(page);
      await page.evaluate(() => renderMyUniformRecallsTable());
      const html = await page.locator('#pfUniformRecallListWrap').innerText();
      assert(html.includes('chưa có đồng phục nào bị thu hồi'), 'Phải hiện đúng thông báo rỗng cho người chưa từng bị thu hồi');
    });

    await run.run('Tự xác nhận "✅ Xác nhận đã trả" ngay trong Hồ Sơ Cá Nhân -> badge đổi, biến mất nút', async () => {
      await loginAs(page, NV1);
      await openProfileUniformTab(page);
      await page.evaluate(() => renderMyUniformRecallsTable());
      await page.click('#pfUniformRecallListWrap button[data-op="acknowledgeUniformStockAdjustmentAction"]');
      await page.waitForTimeout(150);
      const html = await page.locator('#pfUniformRecallListWrap').innerText();
      assert(html.includes('Đã xác nhận'), 'Phải hiện "Đã xác nhận" sau khi tự ack');
      assert(!html.includes('Xác nhận đã trả'), 'Nút "Xác nhận đã trả" phải biến mất sau khi đã ack');
    });

    await run.run('Phiếu Thu Hồi xem được ngay từ Hồ Sơ Cá Nhân (link "🖨️ Phiếu")', async () => {
      const slip = await page.evaluate(() => {
        viewUniformStockAdjustmentSlip(1);
        return document.getElementById('viewModalContent').innerHTML;
      });
      assert(slip.includes('Phiếu Thu Hồi Đồng Phục Từ Nhân Viên'), 'Phải mở đúng Phiếu Thu Hồi');
      assert(slip.includes('ĐÃ XÁC NHẬN'), 'Phải đóng dấu ĐÃ XÁC NHẬN (vừa ack ở bước trên)');
      await page.evaluate(() => closeViewDocModal());
    });

    run.summary();
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => { console.error('❌ LỖI:', err); process.exit(1); });
