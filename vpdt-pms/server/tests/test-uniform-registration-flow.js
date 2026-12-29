// server/tests/test-uniform-registration-flow.js
//
// Test Playwright THỰC SỰ lái trình duyệt (bấm nút, mở modal, gõ liệu — theo đúng yêu cầu "thao tác thực
// tế" ở CLAUDE.md) cho toàn bộ Quy Trình "Đăng Ký & Phân Bổ" MỚI của module Đồng Phục (12/2026):
//   Kho Trung Tâm -> Tạo Kỳ Đăng Ký -> Siêu Thị Đăng Ký (+ sửa lại) -> Đóng Kỳ -> Đối Soát (Kiểm Tra Kho
//   + Tự Động Điều Chỉnh đã kiểm chứng thuật toán) -> Xác Nhận Cấp Phát -> Siêu Thị Xác Nhận Nhận -> xác
//   nhận tồn kho siêu thị (computeUniformStockClient(), KHÔNG đổi) tự cộng đúng qua "📦 Kho Đồng Phục".
// Cộng thêm: ranh giới quyền uniformRegister (hẹp hơn uniformStoreManage) + Khối 0 (moduleAccess.uniform/
// uniformRegistration) — xem tests/test-uniform-central-registration-core.js cho phần logic thuần.
//
// Chạy: node server/tests/test-uniform-registration-flow.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8986;
const STORES = ['Siêu Thị A', 'Siêu Thị B'];

const HC = { username: 'hc1', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };
const GD_A = { username: 'gd_a', name: 'GĐ Siêu Thị A', dept: 'Siêu Thị A', perms: { uniformStoreManage: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };
const REG_B = { username: 'reg_b', name: 'Nhân Viên Đăng Ký B', dept: 'Siêu Thị B', perms: { uniformRegister: true, moduleAccess: { uniform: true, uniformRegistration: true } }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC, GD_A, REG_B],
  uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    // LỖI TEST (không phải lỗi app thật) — xoá cache "Lớp 1" (loadDbSnapshotFromCache()/
    // saveDbSnapshotToCache(), core.js) trước mỗi lượt đăng nhập giả lập. Cơ chế đó tối ưu cho ĐÚNG 1
    // người dùng thật re-login trên CÙNG 1 thiết bị thật (snapshot theo username, 7 ngày) — hoàn toàn hợp
    // lý trong thực tế vì KHÔNG có kịch bản nhiều người khác nhau share 1 tab trình duyệt không reload.
    // File test này mô phỏng NHIỀU người dùng khác nhau luân phiên đăng nhập trên CÙNG 1 page/localStorage
    // (không page.goto() lại mỗi lần, khác thực tế) — nếu không xoá, lượt đăng nhập LẦN 2 trở đi của user
    // (VD GD_A đăng nhập lại ở kịch bản "Siêu Thị A xác nhận đã nhận") sẽ bị early-return bằng snapshot
    // CŨ (Object.assign(DB, cachedDb) ghi đè DB.uniformRegistrations về đúng thời điểm snapshot lần đăng
    // nhập ĐẦU của user đó, trước khi cô ấy từng đăng ký) — gây lỗi giả hoàn toàn không liên quan tới
    // logic thật đang kiểm tra. Cùng khuôn localStorage.clear() đã dùng ở
    // test-login-cache-first-render.js/test-partner-api-config-f5-reload-persistence.js cho đúng lớp
    // vấn đề này.
    try { localStorage.clear(); } catch (e) {}
    await proceedAfterAuth(u);
  }, user);
}
async function openRegistrationTab(page) {
  // switchTab() là async (tải lazy-group dữ liệu) — PHẢI await trước khi gọi setUniformSubTab(), nếu
  // không sẽ có khoảng hở đua giữa 2 lệnh (setUniformSubTab chạy trước khi switchTab() kịp hiện
  // #uniformSection), gây lỗi giả ("not visible") không liên quan gì tới logic thật đang kiểm tra.
  await page.evaluate(async () => { await switchTab('uniform'); setUniformSubTab('REGISTRATION'); });
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  require('./testHarness').withAutoPane(page);
  const run = createRunner();
  let periodId;

  try {
    // ===== 1) Hành Chính nhập kho trung tâm (2 lần cộng dồn = 12 Áo Polo - L) =====
    await run.run('Kho Trung Tâm: HC nhập kho 2 lần, cộng dồn đúng + hiện trong bảng tồn', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click('[data-op="openUniformStockInForm"]');
      await page.selectOption('#uniformStockInName', 'Áo Polo');
      await page.selectOption('#uniformStockInSize', 'L');
      await page.fill('#uniformStockInQty', '7');
      await page.click('[data-op="submitUniformStockIn"]');
      await page.click('[data-op="openUniformStockInForm"]');
      await page.selectOption('#uniformStockInName', 'Áo Polo');
      await page.selectOption('#uniformStockInSize', 'L');
      await page.fill('#uniformStockInQty', '5');
      await page.click('[data-op="submitUniformStockIn"]');
      const rowText = await page.locator('#uniformCentralStockTableBody tr').first().innerText();
      assert(rowText.includes('Áo Polo') && rowText.includes('12'), `Tồn kho trung tâm phải cộng dồn thành 12, thấy: ${rowText}`);
    });

    // ===== 2) Hành Chính tạo kỳ đăng ký, chọn catalog "Áo Polo - L" =====
    await run.run('Kỳ Đăng Ký: HC tạo kỳ mới với danh mục đã chọn', async () => {
      await page.click('[data-op="openUniformRegPeriodForm"]');
      await page.fill('#uniformRegPeriodName', 'Kỳ Đăng Ký Test');
      await page.check('#uniformRegPeriodCatalogPicker input[data-arg0="Áo Polo|||L"]');
      await page.click('[data-op="submitUniformRegPeriod"]');
      periodId = await page.evaluate(() => DB.uniformRegPeriods.find(p => p.name === 'Kỳ Đăng Ký Test').id);
      assert(periodId, 'Phải tạo được kỳ đăng ký');
      const bodyText = await page.locator('#uniformRegPeriodsListWrap').innerText();
      assert(bodyText.includes('Đang mở'), 'Kỳ mới tạo phải hiện trạng thái Đang mở');
    });

    // ===== 3) Siêu Thị A (GD_A, có uniformStoreManage) đăng ký 10 =====
    await run.run('Siêu Thị A đăng ký 10 Áo Polo - L', async () => {
      await loginAs(page, GD_A);
      await openRegistrationTab(page);
      await page.selectOption('#uniformRegisterPeriodSelect', String(periodId));
      await page.fill('#uniformRegisterFormBody input[data-arg0="Áo Polo|||L"]', '10');
      await page.click('[data-op="submitUniformRegistration"]');
      const row = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị A'), periodId);
      assert(row && row.status === 'SUBMITTED', 'Đăng ký Siêu Thị A phải ở trạng thái SUBMITTED');
      assertEqual(row.items[0].qty, 10, 'Số lượng đăng ký gốc phải đúng 10');
    });

    // ===== 4) Siêu Thị B (REG_B, CHỈ có uniformRegister — kiểm tra quyền hẹp hoạt động đúng) đăng ký 4,
    // sau đó TỰ SỬA LẠI đăng ký (kiểm tra đường "update") =====
    await run.run('Siêu Thị B (chỉ uniformRegister) đăng ký 3 rồi tự sửa lại thành 4', async () => {
      await loginAs(page, REG_B);
      await openRegistrationTab(page);
      await page.selectOption('#uniformRegisterPeriodSelect', String(periodId));
      await page.fill('#uniformRegisterFormBody input[data-arg0="Áo Polo|||L"]', '3');
      await page.click('[data-op="submitUniformRegistration"]');
      // Sửa lại ngay trên cùng form (vẫn đang hiện vì registration còn SUBMITTED).
      await page.fill('#uniformRegisterFormBody input[data-arg0="Áo Polo|||L"]', '4');
      await page.click('[data-op="submitUniformRegistration"]');
      const row = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị B'), periodId);
      assertEqual(row.items[0].qty, 4, 'Phải sửa được đăng ký (update), không tạo bản ghi thứ 2');
      const allForPeriod = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid && r.dept === 'Siêu Thị B').length, periodId);
      assertEqual(allForPeriod, 1, 'Sửa đăng ký không được tạo thêm bản ghi mới');
    });

    await run.run('Ranh giới quyền: Siêu Thị B (chỉ uniformRegister) KHÔNG xác nhận nhận hàng được (403 server thật)', async () => {
      const regId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị B').id, periodId);
      const errMsg = await page.evaluate(async (id) => {
        try { await callRecordAction('uniformRegistrations', id, 'receive', {}); return null; }
        catch (err) { return err.message; }
      }, regId);
      assert(errMsg, 'Phải bị chặn — chưa ALLOCATED (chặn 409) và/hoặc thiếu quyền uniformStoreManage (chặn 403), dù theo hướng nào cũng không được thành công');
    });

    // ===== 4b) LỖI NGHIÊM TRỌNG đã vá (phát hiện qua review độc lập 12/2026, "phantom allocation") =====
    // Trước đây route /uniformRegistrations/:id/receive GHI allocation CONFIRMED vào shadow uniformPeriods
    // TRƯỚC KHI kiểm tra dept/trạng thái của registration — 1 request bị từ chối (403/409) VẪN để lại tác
    // dụng phụ: tồn kho hiển thị của siêu thị bị cộng khống dù chưa ai duyệt cấp phát. 2 kịch bản dưới đây
    // dùng ĐÚNG người có `uniformStoreManage` (qua được lớp chắn quyền ĐẦU TIÊN — khác hẳn kịch bản REG_B
    // ở trên, REG_B bị chặn ngay từ lớp chắn quyền nên KHÔNG hề chạm tới đường dẫn lỗi này) để thử đúng 2
    // nhánh lỗi SAU lớp chắn quyền: sai dept (GD_A gọi lên đăng ký của Siêu Thị B) và sai trạng thái (gọi
    // lên đăng ký của CHÍNH MÌNH khi còn SUBMITTED, chưa được Hành Chính cấp phát).
    await run.run('Phantom allocation: GD_A gọi /receive lên đăng ký CỦA SIÊU THỊ B (còn SUBMITTED) -> 403, KHÔNG được ghi gì vào shadow period', async () => {
      await loginAs(page, GD_A);
      const regBId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị B').id, periodId);
      const errMsg = await page.evaluate(async (id) => {
        try { await callRecordAction('uniformRegistrations', id, 'receive', {}); return null; }
        catch (err) { return err.message; }
      }, regBId);
      assert(errMsg, 'Phải bị chặn 403 vì khác dept (GD_A thuộc Siêu Thị A, đăng ký thuộc Siêu Thị B)');
      // Kiểm tra TRỰC TIẾP state phía "server" (mock, cùng tiến trình Node) — KHÔNG kiểm tra qua
      // DB.uniformPeriods (bộ nhớ hiển thị phía client): response lỗi (403/409) KHÔNG trả kèm
      // `shadowPeriod` nên client không bao giờ đồng bộ được shadow period mới tạo, dù route/mock ĐÃ ghi
      // nó vào state phía server rồi — kiểm qua DB.uniformPeriods sẽ LUÔN pass giả tạo (test vô dụng) dù
      // server có bị ghi "phantom allocation" hay không. Đây chính là cách lỗi thật đã lọt qua 1 lượt kiểm
      // tra trước đó trong phiên vá lỗi này.
      const shadowExists = state.uniformPeriods.some(p => p.source === 'REGISTRATION' && p.regPeriodId === periodId);
      assert(!shadowExists, 'KHÔNG được tạo shadow period nào — request bị từ chối phải KHÔNG để lại tác dụng phụ nào (lỗi "phantom allocation" đã vá)');
    });
    await run.run('Phantom allocation: GD_A gọi /receive lên đăng ký CỦA CHÍNH MÌNH khi còn SUBMITTED (chưa cấp phát) -> 409, KHÔNG được ghi gì vào shadow period', async () => {
      const regAId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị A').id, periodId);
      const statusBefore = await page.evaluate((id) => DB.uniformRegistrations.find(r => r.id === id).status, regAId);
      assertEqual(statusBefore, 'SUBMITTED', 'Tiền đề: đăng ký của Siêu Thị A tại thời điểm này phải còn SUBMITTED (chưa đóng kỳ/chưa cấp phát)');
      const errMsg = await page.evaluate(async (id) => {
        try { await callRecordAction('uniformRegistrations', id, 'receive', {}); return null; }
        catch (err) { return err.message; }
      }, regAId);
      assert(errMsg, 'Phải bị chặn 409 vì chưa ALLOCATED (Hành Chính chưa xác nhận cấp phát)');
      const shadowExists = state.uniformPeriods.some(p => p.source === 'REGISTRATION' && p.regPeriodId === periodId);
      assert(!shadowExists, 'KHÔNG được tạo shadow period nào — request bị từ chối phải KHÔNG để lại tác dụng phụ nào (lỗi "phantom allocation" đã vá)');
    });

    // ===== 5) Hành Chính đóng kỳ sớm =====
    await run.run('HC đóng kỳ đăng ký sớm', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click(`[data-op="closeUniformRegPeriodAction"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
      const closed = await page.evaluate((pid) => DB.uniformRegPeriods.find(p => p.id === pid).regStatus, periodId);
      assertEqual(closed, 'CLOSED', 'Kỳ phải chuyển sang CLOSED');
    });

    // ===== 6) Đối Soát: tổng đăng ký (10+4=14) > tồn kho trung tâm (12) — Kiểm Tra Kho phải báo thiếu,
    // Tự Động Điều Chỉnh phải ra ĐÚNG kết quả đã kiểm chứng thuật toán (A=8, B=4) =====
    await run.run('Đối Soát: Kiểm Tra Kho báo đúng thiếu hàng (14 > 12)', async () => {
      await page.selectOption('#uniformReconcilePeriodSelect', String(periodId));
      await page.click('[data-op="checkUniformReconcileWarehouse"]');
      const resultText = await page.locator('#uniformReconcileCheckResult').innerText();
      assert(resultText.includes('thiếu hàng') || resultText.includes('⚠️'), `Phải báo thiếu hàng, thấy: ${resultText}`);
    });
    await run.run('Đối Soát: Tự Động Điều Chỉnh ra đúng kết quả thuật toán đã kiểm chứng (A=8, B=4)', async () => {
      await page.click('[data-op="autoUniformReconcileAdjust"]');
      const qtyA = await page.inputValue('input[data-arg0="Siêu Thị A"][data-arg1="Áo Polo|||L"]');
      const qtyB = await page.inputValue('input[data-arg0="Siêu Thị B"][data-arg1="Áo Polo|||L"]');
      assertEqual(qtyA, '8', 'Siêu Thị A đăng ký nhiều hơn (10) phải được ưu tiên phần dư -> 8');
      assertEqual(qtyB, '4', 'Siêu Thị B phải được ĐẢM BẢO đủ đúng số đã đăng ký (4), không bị cắt về 0');
      const resultText = await page.locator('#uniformReconcileCheckResult').innerText();
      assert(resultText.includes('đủ tồn kho') || resultText.includes('✅'), `Sau điều chỉnh phải đủ tồn kho, thấy: ${resultText}`);
    });
    await run.run('Đối Soát: sửa tay KHÔNG cho tăng vượt số đăng ký gốc (nhập 999 cho B tự kẹp về 4)', async () => {
      await page.fill('input[data-arg0="Siêu Thị B"][data-arg1="Áo Polo|||L"]', '999');
      const qtyB = await page.inputValue('input[data-arg0="Siêu Thị B"][data-arg1="Áo Polo|||L"]');
      assertEqual(qtyB, '4', 'HTML max attribute + updateUniformReconcileQty() phải kẹp về đúng số gốc (4)');
    });

    // ===== 7) Xác Nhận Cấp Phát =====
    await run.run('HC Xác Nhận Cấp Phát — registrations chuyển ALLOCATED', async () => {
      await page.click(`[data-op="confirmUniformReconcileAllocation"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const regs = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid), periodId);
      assert(regs.every(r => r.status === 'ALLOCATED'), 'Mọi đăng ký của kỳ phải chuyển ALLOCATED');
      const a = regs.find(r => r.dept === 'Siêu Thị A');
      assertEqual(a.adjustedItems[0].qty, 8, 'Số cấp phát cuối cùng của A phải đúng 8 (đã lưu qua save-adjustments)');
      const shown = await page.$$eval('#uniformCentralStockTableBody tr:first-child td', c => c.slice(2).map(x => x.textContent));
      const row = await page.evaluate(() => { const r = [...computeUniformCentralStockClient().values()][0]; return [r.stockedIn, r.lost, r.allocated, r.returned, r.available].map(String); });
      assertEqual(shown.join(), row.join(), 'Bảng Kho Trung Tâm phải cập nhật ngay sau khi cấp phát'); assert(row[2] !== '0', 'Đã cam kết cấp phải khác 0');
    });

    // ===== 8) Siêu Thị A xác nhận đã nhận — PHẢI tự cộng vào "📦 Kho Đồng Phục" (computeUniformStockClient
    // KHÔNG đổi) — đây là điểm nối DUY NHẤT với hệ thống cũ, quan trọng nhất cần xác nhận đúng =====
    await run.run('Siêu Thị A xác nhận đã nhận -> tự cộng vào Kho Đồng Phục (computeUniformStockClient không đổi)', async () => {
      await loginAs(page, GD_A);
      await openRegistrationTab(page);
      const regId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị A').id, periodId);
      await page.click(`[data-op="receiveUniformRegistrationAction"][data-arg0="${regId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const stock = await page.evaluate(() => {
        const s = computeUniformStockClient('Siêu Thị A');
        const row = s.get('Áo Polo|||L');
        return row ? row.stock : null;
      });
      assertEqual(stock, 8, 'Tồn kho Siêu Thị A (tính bằng hàm KHÔNG đổi) phải = 8, đúng số đã cấp phát qua Quy Trình Đăng Ký mới');
      const shadowExists = await page.evaluate(() => DB.uniformPeriods.some(p => p.source === 'REGISTRATION'));
      assert(shadowExists, 'Phải tự tạo 1 bản ghi uniformPeriods "ẩn danh" (source:REGISTRATION) để vật chất hoá vào tồn kho');
    });

    await run.run('Nút "Xác Nhận Đã Nhận" ẩn khi hàng đã vào kho, hiện lại nếu đã RECEIVED mà kho chưa ghi', async () => {
      const btn = page.locator('#uniformReceiveListWrap [data-op="receiveUniformRegistrationAction"]');
      assertEqual(await btn.count(), 0, 'Hàng đã vào kho thì không còn nút');
      await page.evaluate(() => { window.__savedPeriods = DB.uniformPeriods; DB.uniformPeriods = []; renderUniformReceiveQueue(); });
      assertEqual(await btn.count(), 1, 'RECEIVED nhưng chưa vào kho thì phải còn nút để ghi nốt');
      await page.evaluate(() => { DB.uniformPeriods = window.__savedPeriods; renderUniformReceiveQueue(); });
    });

    // ===== 9) Khối 0: tắt moduleAccess.uniform -> chặn hẳn API tạo mới, kể cả HC =====
    await run.run('Khối 0: tắt moduleAccess.uniform -> POST uniformStockIns/create bị chặn 403', async () => {
      await loginAs(page, HC);
      const prev = HC.perms.moduleAccess.uniform;
      HC.perms.moduleAccess.uniform = false;
      const errMsg = await page.evaluate(async () => {
        try { await callCreateAction('uniformStockIns', { name: 'Áo Polo', size: 'L', qty: 1 }); return null; }
        catch (err) { return err.message; }
      });
      HC.perms.moduleAccess.uniform = prev;
      assert(errMsg, 'Phải bị chặn khi moduleAccess.uniform=false');
    });

    // ===== 10) Module access riêng subtab: tắt uniformRegistration (giữ uniform=true) -> ẩn hẳn subtab =====
    await run.run('Module access: tắt moduleAccess.uniformRegistration -> nút subtab REGISTRATION tự ẩn', async () => {
      await loginAs(page, HC);
      // LỖI TEST đã vá (không phải lỗi app thật): mutate HC.perms.moduleAccess ở PHÍA NODE sau khi đã
      // loginAs() không có tác dụng gì ở đây — page.evaluate(fn, user) SERIALIZE (clone) tham số `user`
      // qua CDP, `currentUser` bên trong trang là 1 BẢN SAO độc lập, không phải tham chiếu sống tới object
      // HC phía Node. Kiểm tra này là THUẦN CLIENT (hasModuleAccess() đọc thẳng `currentUser`, không gọi
      // API nào) nên phải sửa TRỰC TIẾP currentUser TRONG trang mới phản ánh đúng. Khác với các kịch bản
      // Khối 0 khác trong file này (VD "POST uniformStockIns/create bị chặn") — những kịch bản đó có vòng
      // round-trip qua server (freshUser tra lại từ state.users, CÙNG tham chiếu object HC được seed vào
      // createMockState() lúc đầu) nên mutate phía Node vẫn có tác dụng đúng, không cần sửa theo cách này.
      const hidden = await page.evaluate(async () => {
        currentUser.perms.moduleAccess.uniformRegistration = false;
        await switchTab('uniform');
        setUniformSubTab('STORE'); // chỉ cần gọi lại hàm để nó tính lại nav — tab "Kỳ Cấp Phát" cũ đã gỡ
        const result = document.getElementById('btnUniformSubRegistration').classList.contains('hidden');
        currentUser.perms.moduleAccess.uniformRegistration = true;
        return result;
      });
      assert(hidden, 'Nút "📝 Đăng Ký & Phân Bổ" phải tự ẩn khi tắt checkbox module riêng, dù vẫn còn uniformManage');
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-uniform-registration-flow.js:', err);
  process.exitCode = 1;
});
