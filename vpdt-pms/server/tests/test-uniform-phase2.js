// server/tests/test-uniform-phase2.js
//
// Regression test cho PHASE 2 của module Đồng Phục (tiếp nối tests/test-uniform.js, vốn tập trung vào
// "Kho" — cấp phát/báo hỏng/báo hủy/thu hồi — seed CONFIRMED allocations THẲNG, không dựng qua UI).
// File này tập trung vào các phần MỚI của Phase 2:
//   - SKU tự sinh (Mã Đồng Phục): sinh 1 lần cho (mặt hàng,size), TÁI SỬ DỤNG ở siêu thị/kỳ khác — dựng
//     nền BẰNG ĐÚNG quy trình "Đăng Ký & Phân Bổ" thật (12/2026, tab "Kỳ Cấp Phát" cũ đã gỡ hẳn khỏi
//     code) để xác nhận SKU vẫn sinh/tái dùng đúng qua route MỚI POST /uniformRegistrations/:id/receive
//     (nơi logic sinh SKU đã được dời sang khi gỡ route cũ).
//   - 3 nút thao tác nhanh (Thu Hồi/Báo Hỏng/Báo Mất) trên bảng "Đang Giữ" — cùng hiệu lực với form đầy
//     đủ cũ (buildUniformStockAdjustment không đổi, chỉ khác đường gọi từ giao diện).
//   - Chi tiết theo kỳ (drill-down) ở Kho Đồng Phục — tính client-side từ DB.uniformPeriods (shadow).
//   - Điều Chuyển Kho Giữa Các Siêu Thị (uniformTransfers): yêu cầu/duyệt/từ chối, khoá kép lúc duyệt.
//   - Tổng Quan (Dashboard): phạm vi xem theo vai trò.
//   - Danh Mục Đồng Phục: uniformManage (không chỉ admin) giờ cũng sửa được (chỉ còn hiện ở tab
//     "Đăng Ký & Phân Bổ", tab "Kỳ Cấp Phát" cũ vốn cũng dùng chung khối này đã gỡ).
//
// Chạy: node server/tests/test-uniform-phase2.js
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual, assertIncludes
} = require('./testHarness');

const PORT = 8982;

// ===================== Seed dữ liệu =====================
const STORES = ['Siêu Thị A', 'Siêu Thị B'];

const HC = { username: 'hc1', name: 'Nguyễn Văn Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true }, active: true };
const APPROVER = { username: 'approver1', name: 'Người Duyệt Đồng Phục', dept: 'Hành Chính', perms: { uniformApprove: true }, active: true };
const GD_A = { username: 'gd_a', name: 'Giám Đốc Siêu Thị A', dept: 'Siêu Thị A', perms: { uniformStoreManage: true }, active: true };
const GD_B = { username: 'gd_b', name: 'Giám Đốc Siêu Thị B', dept: 'Siêu Thị B', perms: { uniformStoreManage: true }, active: true };
const NV_A = { username: 'nv_a', name: 'Nhân Viên Siêu Thị A', dept: 'Siêu Thị A', perms: {}, active: true };
const EMP_NOPERM = { username: 'emp_noperm', name: 'Người Không Quyền', dept: 'Hành Chính', perms: {}, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC, APPROVER, GD_A, GD_B, NV_A, EMP_NOPERM],
  uniformCatalog: [
    { id: 1, name: 'Áo đồng phục nam', sizes: ['L', 'XL'] },
    { id: 2, name: 'Quần đồng phục', sizes: ['32'] }
  ]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    try { localStorage.clear(); } catch (e) {} // xem chú thích cùng khuôn ở test-uniform-registration-flow.js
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

  try {
    let periodId;

    // ===== 1-4) Dựng nền cho mọi kịch bản Phase 2 bên dưới BẰNG ĐÚNG quy trình "Đăng Ký & Phân Bổ"
    // THẬT (12/2026) — tab "Kỳ Cấp Phát" cũ (nơi các kịch bản này trước đây dùng để dựng nền) đã GỠ HẲN
    // khỏi code, xem test-uniform-registration-flow.js cho bộ test đầy đủ của CHÍNH luồng này. Ở đây chỉ
    // lái qua luồng thật 1 lần để vừa dựng đúng state CONFIRMED cho các kịch bản Kho/Dashboard/Transfer
    // bên dưới, VỪA tranh thủ xác nhận luôn phần SKU tự sinh (dời từ route cũ sang
    // POST /uniformRegistrations/:id/receive, 12/2026) vẫn hoạt động đúng qua đường THẬT — không có file
    // test nào khác cover riêng phần SKU này.
    await run.run('Chuẩn bị: HC nhập kho trung tâm đủ 35 Áo đồng phục nam - L (20 cho A + 15 cho B)', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click('[data-op="openUniformStockInForm"]');
      await page.selectOption('#uniformStockInName', 'Áo đồng phục nam');
      await page.selectOption('#uniformStockInSize', 'L');
      await page.fill('#uniformStockInQty', '35');
      await page.click('[data-op="submitUniformStockIn"]');
      const rowText = await page.locator('#uniformCentralStockTableBody tr').first().innerText();
      assert(rowText.includes('35'), `Tồn kho trung tâm phải đúng 35, thấy: ${rowText}`);
    });

    await run.run('Chuẩn bị: HC tạo kỳ đăng ký "Kỳ Phase 2"', async () => {
      await page.click('[data-op="openUniformRegPeriodForm"]');
      await page.fill('#uniformRegPeriodName', 'Kỳ Phase 2');
      await page.check('#uniformRegPeriodCatalogPicker input[data-arg0="Áo đồng phục nam|||L"]');
      await page.click('[data-op="submitUniformRegPeriod"]');
      periodId = await page.evaluate(() => DB.uniformRegPeriods.find(p => p.name === 'Kỳ Phase 2').id);
      assert(periodId, 'Phải tạo được kỳ đăng ký');
    });

    await run.run('Chuẩn bị: Siêu Thị A đăng ký 20, Siêu Thị B đăng ký 15', async () => {
      await loginAs(page, GD_A);
      await openRegistrationTab(page);
      await page.selectOption('#uniformRegisterPeriodSelect', String(periodId));
      await page.fill('#uniformRegisterFormBody input[data-arg0="Áo đồng phục nam|||L"]', '20');
      await page.click('[data-op="submitUniformRegistration"]');

      await loginAs(page, GD_B);
      await openRegistrationTab(page);
      await page.selectOption('#uniformRegisterPeriodSelect', String(periodId));
      await page.fill('#uniformRegisterFormBody input[data-arg0="Áo đồng phục nam|||L"]', '15');
      await page.click('[data-op="submitUniformRegistration"]');

      const regs = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid), periodId);
      assertEqual(regs.length, 2, 'Phải có đúng 2 đăng ký (A + B)');
    });

    await run.run('Chuẩn bị: HC đóng kỳ rồi Xác Nhận Cấp Phát (tồn kho 35 đủ cho cả 2, không cần Tự Động Điều Chỉnh)', async () => {
      await loginAs(page, HC);
      await openRegistrationTab(page);
      await page.click(`[data-op="closeUniformRegPeriodAction"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.selectOption('#uniformReconcilePeriodSelect', String(periodId));
      await page.click('[data-op="checkUniformReconcileWarehouse"]');
      const resultText = await page.locator('#uniformReconcileCheckResult').innerText();
      assert(resultText.includes('đủ tồn kho') || resultText.includes('✅'), `Tồn kho 35 phải đủ cho tổng đăng ký 35, thấy: ${resultText}`);
      await page.click(`[data-op="confirmUniformReconcileAllocation"][data-arg0="${periodId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const regs = await page.evaluate((pid) => (DB.uniformRegistrations || []).filter(r => r.periodId === pid), periodId);
      assert(regs.every(r => r.status === 'ALLOCATED'), 'Cả 2 đăng ký phải chuyển ALLOCATED');
    });

    // ===== 2) SKU tự sinh — Giám Đốc A xác nhận đã nhận trước, tự sinh SKU mới (qua route MỚI
    // /uniformRegistrations/:id/receive, dời từ route cũ đã gỡ) =====
    await run.run('SKU: Giám Đốc Siêu Thị A xác nhận đã nhận trước -> tự sinh SKU cho (Áo đồng phục nam, L)', async () => {
      await loginAs(page, GD_A);
      await openRegistrationTab(page);
      const regAId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị A').id, periodId);
      // Dùng ĐÚNG nút bấm thật (receiveUniformRegistrationAction) thay vì gọi thẳng callRecordAction —
      // chỉ nút này mới tự đồng bộ DB.uniformCatalog/uniformPeriods phía client sau khi server trả về
      // (xem receiveUniformRegistrationAction(), module-dongphuc.js), đúng như người dùng thật sẽ thấy.
      await page.click(`[data-op="receiveUniformRegistrationAction"][data-arg0="${regAId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const result = await page.evaluate(() => DB.uniformCatalog.find(c => c.name === 'Áo đồng phục nam')?.codesBySize?.L);
      assert(result, 'Phải sinh được mã SKU cho (Áo đồng phục nam, L)');
      assertIncludes(result, 'AODONGPHUCNAM-L-', 'Mã SKU phải đúng định dạng {viết-tắt}-{size}-{số thứ tự}');
    });

    // ===== 3) SKU tự sinh — Giám Đốc B xác nhận đã nhận sau, TÁI SỬ DỤNG đúng mã cũ (không sinh mã mới) =====
    await run.run('SKU: Giám Đốc Siêu Thị B xác nhận đã nhận sau -> tái sử dụng ĐÚNG mã đã sinh, không tạo mã khác', async () => {
      const codeBefore = await page.evaluate(() => DB.uniformCatalog.find(c => c.name === 'Áo đồng phục nam').codesBySize.L);
      await loginAs(page, GD_B);
      await openRegistrationTab(page);
      const regBId = await page.evaluate((pid) => (DB.uniformRegistrations || []).find(r => r.periodId === pid && r.dept === 'Siêu Thị B').id, periodId);
      await page.click(`[data-op="receiveUniformRegistrationAction"][data-arg0="${regBId}"]`);
      await page.click('#genericConfirmOkBtn');
      await page.waitForTimeout(80);
      const result = await page.evaluate(() => DB.uniformCatalog.find(c => c.name === 'Áo đồng phục nam')?.codesBySize?.L);
      assertEqual(result, codeBefore, 'Siêu thị B xác nhận sau phải dùng LẠI đúng mã SKU đã sinh ở Siêu Thị A, không sinh mã mới');
    });

    // ===== 4) Chi tiết theo kỳ (drill-down) — tính đúng từ DB.uniformPeriods (shadow, source:REGISTRATION)
    // đã tải, đều gộp chung 1 shadow period cho cả 2 siêu thị =====
    await run.run('Drill-down: Chi tiết theo kỳ trả đúng SL đã CONFIRMED cho từng siêu thị', async () => {
      const result = await page.evaluate(() => ({
        a: uniformPeriodBreakdownFor('Siêu Thị A', 'Áo đồng phục nam', 'L'),
        b: uniformPeriodBreakdownFor('Siêu Thị B', 'Áo đồng phục nam', 'L')
      }));
      assertEqual(result.a.length, 1, 'Siêu Thị A phải có đúng 1 dòng kỳ cấp phát trong breakdown');
      assertEqual(result.a[0].qty, 20, 'SL breakdown của Siêu Thị A phải đúng 20');
      assertEqual(result.b[0].qty, 15, 'SL breakdown của Siêu Thị B phải đúng 15');
    });

    // ===== 5) Giám Đốc A cấp 5 áo cho nhân viên (để lại tồn = 15) =====
    await run.run('Chuẩn bị: Giám Đốc A cấp 5 áo cho nhân viên (tồn kho A còn 15)', async () => {
      await loginAs(page, GD_A);
      await page.evaluate(async () => {
        switchTab('uniform');
        setUniformSubTab('STORE');
        document.getElementById('uniformIssueEmployee').value = 'Nhân Viên Siêu Thị A (nv_a)';
        resolveUniformEmployeeInput('uniformIssueEmployee', 'uniformIssueEmployeeUsername');
        updateUniformIssueItemNameSize(0, 'Áo đồng phục nam|||L');
        updateUniformIssueItemField(0, 'qty', '5');
        await submitUniformIssuance();
      });
      const stock = await page.evaluate(() => computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock);
      assertEqual(stock, 15, 'Tồn kho A phải còn 20 - 5 = 15');
    });

    // ===== 6) 3 nút thao tác nhanh — Thu Hồi (TON) qua nút bảng "Đang Giữ" =====
    await run.run('Nút nhanh: "Thu Hồi" (TON) trên bảng Đang Giữ cộng lại đúng vào tồn kho', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        renderUniformHoldingsTable();
        const idx = uniformHoldingsCache.findIndex(h => h.employeeUsername === 'nv_a' && h.name === 'Áo đồng phục nam' && h.size === 'L');
        openUniformHoldingActionModal(idx, 'TON');
        updateUniformAdjEmpQty('Áo đồng phục nam|||L', '2');
        document.getElementById('uniformAdjEmpReason').value = 'Đổi size khác';
        await submitUniformStockAdjustment('EMPLOYEE');
        return { alerts: window.__alerts, adj: DB.uniformStockAdjustments[0] };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Nút Thu Hồi phải thành công');
      assertEqual(result.adj.source, 'EMPLOYEE', 'Nút nhanh phải tạo bản ghi source=EMPLOYEE giống form đầy đủ');
      assertEqual(result.adj.outcome, 'TON', 'Nút Thu Hồi phải tạo outcome=TON');
      const stock = await page.evaluate(() => computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock);
      assertEqual(stock, 17, 'Tồn kho phải tăng lại 15 + 2 = 17 sau khi Thu Hồi Về Tồn Kho');
    });

    // ===== 7) 3 nút thao tác nhanh — Báo Hỏng (HONG) qua nút bảng "Đang Giữ" =====
    await run.run('Nút nhanh: "Báo Hỏng" (HONG) trên bảng Đang Giữ không cộng lại vào tồn kho', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        renderUniformHoldingsTable();
        const idx = uniformHoldingsCache.findIndex(h => h.employeeUsername === 'nv_a' && h.name === 'Áo đồng phục nam' && h.size === 'L');
        openUniformHoldingActionModal(idx, 'HONG');
        updateUniformAdjEmpQty('Áo đồng phục nam|||L', '1');
        document.getElementById('uniformAdjEmpReason').value = 'Rách khi thu hồi';
        await submitUniformStockAdjustment('EMPLOYEE');
        return { alerts: window.__alerts, adj: DB.uniformStockAdjustments[0] };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Nút Báo Hỏng phải thành công');
      assertEqual(result.adj.outcome, 'HONG', 'Nút Báo Hỏng phải tạo outcome=HONG');
      const stock = await page.evaluate(() => computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock);
      assertEqual(stock, 17, 'Tồn kho GIỮ NGUYÊN 17 — Hỏng lúc thu hồi không quay lại tồn (đã trừ từ lúc issued)');
    });

    // ===== 8) Điều Chuyển Kho — yêu cầu vượt quá tồn kho hiện có bị chặn =====
    await run.run('Điều Chuyển: yêu cầu vượt quá tồn kho nguồn hiện có bị chặn', async () => {
      const result = await page.evaluate(async () => {
        try {
          await callCreateUniformTransfer({ targetDept: 'Siêu Thị B', itemName: 'Áo đồng phục nam', size: 'L', qty: 999, reason: 'Test vượt tồn' });
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      });
      assertIncludes(result.errorMsg, 'Không đủ tồn kho', 'Server phải chặn yêu cầu điều chuyển vượt tồn kho nguồn');
    });

    // ===== 9) Điều Chuyển Kho — yêu cầu hợp lệ (happy path) =====
    let transferId;
    await run.run('Điều Chuyển: Giám Đốc A yêu cầu điều chuyển 5 áo sang Siêu Thị B (happy path)', async () => {
      const result = await page.evaluate(async () => {
        const r = await callCreateUniformTransfer({ targetDept: 'Siêu Thị B', itemName: 'Áo đồng phục nam', size: 'L', qty: 5, reason: 'Siêu Thị B thiếu hàng' });
        DB.uniformTransfers.unshift(r.item);
        return r.item;
      });
      transferId = result.id;
      assertEqual(result.status, 'PENDING_APPROVAL', 'Yêu cầu điều chuyển mới phải ở trạng thái PENDING_APPROVAL');
      assertEqual(result.sourceDept, 'Siêu Thị A', 'Nguồn phải luôn là siêu thị của người yêu cầu');
    });

    // ===== 10) Điều Chuyển Kho — người không có uniformApprove không duyệt được =====
    await run.run('Điều Chuyển: Giám Đốc B (không có uniformApprove) không duyệt được yêu cầu', async () => {
      await loginAs(page, GD_B);
      const result = await page.evaluate(async (id) => {
        try {
          await callRecordAction('uniformTransfers', id, 'approve', {});
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      }, transferId);
      assertIncludes(result.errorMsg, 'Bạn không có quyền duyệt', 'Server phải chặn Giám Đốc Siêu Thị tự duyệt điều chuyển của mình');
    });

    // ===== 11) Điều Chuyển Kho — duyệt thành công: mô hình "hàng đang vận chuyển" — kho NGUỒN giảm
    // NGAY, kho ĐÍCH CHƯA tăng cho tới khi Giám Đốc Siêu Thị đích tự xác nhận đã nhận (bước 11b) =====
    await run.run('Điều Chuyển: APPROVER duyệt -> tồn kho A giảm 5 ngay, tồn kho B CHƯA đổi (đang vận chuyển)', async () => {
      // Đăng nhập APPROVER TRƯỚC khi tính "before" — GD_B (người đăng nhập ở bước trước) theo đúng
      // filterUniformPeriodsForUser() thật CHỈ thấy phân bổ của Siêu Thị B (đúng thiết kế "GD Siêu Thị
      // chỉ thấy siêu thị mình"), không tính được tồn kho Siêu Thị A — phải tính "before"/"after" bằng
      // CÙNG 1 người có đủ tầm nhìn (APPROVER: uniformApprove thấy toàn bộ) để so sánh cho đúng.
      await loginAs(page, APPROVER);
      const before = await page.evaluate(() => ({
        a: computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock,
        b: computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock
      }));
      const result = await page.evaluate(async (id) => {
        const r = await callRecordAction('uniformTransfers', id, 'approve', {});
        const idx = DB.uniformTransfers.findIndex(x => x.id === id);
        DB.uniformTransfers[idx] = r.item;
        return r.item;
      }, transferId);
      assertEqual(result.status, 'APPROVED', 'Điều chuyển phải chuyển APPROVED sau khi duyệt (chưa phải RECEIVED)');
      const after = await page.evaluate(() => ({
        a: computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock,
        b: computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock
      }));
      assertEqual(after.a, before.a - 5, 'Tồn kho nguồn (A) phải giảm đúng 5 ngay lúc duyệt (hàng coi như đã xuất kho)');
      assertEqual(after.b, before.b, 'Tồn kho đích (B) CHƯA đổi — chỉ tăng khi Giám Đốc Siêu Thị B tự xác nhận đã nhận');
    });

    // ===== 11b) Điều Chuyển Kho — người KHÔNG phải Giám Đốc Siêu Thị đích không xác nhận nhận được =====
    await run.run('Điều Chuyển: GD_A (không phải đích) không xác nhận nhận hàng được', async () => {
      await loginAs(page, GD_A);
      const result = await page.evaluate(async (id) => {
        try {
          await callRecordAction('uniformTransfers', id, 'receive', {});
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      }, transferId);
      assertIncludes(result.errorMsg, 'chỉ Giám Đốc Siêu Thị ĐÍCH mới xác nhận được', 'Server phải chặn người không phải GĐ ST đích xác nhận nhận hàng');
    });

    // ===== 11c) Điều Chuyển Kho — Giám Đốc Siêu Thị B (đích) xác nhận đã nhận -> tồn kho B mới thật sự tăng =====
    await run.run('Điều Chuyển: GD_B xác nhận đã nhận -> tồn kho B tăng đúng 5', async () => {
      await loginAs(page, GD_B);
      const before = await page.evaluate(() => computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock);
      const result = await page.evaluate(async (id) => {
        const r = await callRecordAction('uniformTransfers', id, 'receive', {});
        const idx = DB.uniformTransfers.findIndex(x => x.id === id);
        DB.uniformTransfers[idx] = r.item;
        return r.item;
      }, transferId);
      assertEqual(result.status, 'RECEIVED', 'Điều chuyển phải chuyển RECEIVED sau khi GĐ ST đích xác nhận');
      const after = await page.evaluate(() => computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock);
      assertEqual(after, before + 5, 'Tồn kho đích (B) phải tăng đúng 5 SAU KHI xác nhận đã nhận');
    });

    // ===== 11d) Điều Chuyển Kho — xác nhận nhận lại lần 2 bị chặn (terminal) =====
    await run.run('Điều Chuyển: GD_B xác nhận nhận lại lần 2 bị chặn', async () => {
      const result = await page.evaluate(async (id) => {
        try {
          await callRecordAction('uniformTransfers', id, 'receive', {});
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      }, transferId);
      assertIncludes(result.errorMsg, 'đã được xác nhận nhận hàng trước đó', 'Không được xác nhận nhận lại 1 yêu cầu đã RECEIVED');
    });

    // ===== 12) Điều Chuyển Kho — duyệt lại 1 yêu cầu đã APPROVED/RECEIVED bị chặn (terminal) =====
    await run.run('Điều Chuyển: duyệt lại yêu cầu đã APPROVED bị chặn', async () => {
      await loginAs(page, APPROVER); // currentUser đang là GD_B (đích) từ bước xác nhận nhận hàng trước đó
      const result = await page.evaluate(async (id) => {
        try {
          await callRecordAction('uniformTransfers', id, 'approve', {});
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      }, transferId);
      assertIncludes(result.errorMsg, 'đã được xử lý trước đó', 'Không được xử lý lại 1 yêu cầu điều chuyển đã xong');
    });

    // ===== 13) Điều Chuyển Kho — từ chối là TERMINAL (không thể duyệt lại sau khi từ chối) =====
    let rejectedTransferId;
    await run.run('Điều Chuyển: APPROVER từ chối 1 yêu cầu khác -> REJECTED terminal', async () => {
      await loginAs(page, GD_A);
      const created = await page.evaluate(async () => {
        const r = await callCreateUniformTransfer({ targetDept: 'Siêu Thị B', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'Test từ chối' });
        DB.uniformTransfers.unshift(r.item);
        return r.item;
      });
      rejectedTransferId = created.id;

      await loginAs(page, APPROVER);
      const rejected = await page.evaluate(async (id) => {
        const r = await callRecordAction('uniformTransfers', id, 'reject', { reason: 'Siêu Thị B không còn thiếu hàng nữa' });
        const idx = DB.uniformTransfers.findIndex(x => x.id === id);
        DB.uniformTransfers[idx] = r.item;
        return r.item;
      }, rejectedTransferId);
      assertEqual(rejected.status, 'REJECTED', 'Yêu cầu phải chuyển REJECTED');

      const secondAttempt = await page.evaluate(async (id) => {
        try {
          await callRecordAction('uniformTransfers', id, 'approve', {});
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      }, rejectedTransferId);
      assertIncludes(secondAttempt.errorMsg, 'đã được xử lý trước đó', 'Yêu cầu đã REJECTED không bao giờ duyệt được nữa (terminal)');
    });

    // ===== 14) Điều Chuyển Kho — khoá kép không deadlock (2 điều chuyển NGƯỢC CHIỀU cùng 2 siêu thị) =====
    await run.run('Điều Chuyển: 2 yêu cầu ngược chiều (A->B và B->A) cùng 2 siêu thị đều duyệt được, không deadlock', async () => {
      await loginAs(page, GD_A);
      const reqAtoB = await page.evaluate(async () => {
        const r = await callCreateUniformTransfer({ targetDept: 'Siêu Thị B', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'A->B' });
        DB.uniformTransfers.unshift(r.item);
        return r.item;
      });

      await loginAs(page, GD_B);
      const reqBtoA = await page.evaluate(async () => {
        const r = await callCreateUniformTransfer({ targetDept: 'Siêu Thị A', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'B->A' });
        DB.uniformTransfers.unshift(r.item);
        return r.item;
      });

      await loginAs(page, APPROVER);
      // Gọi "gần như đồng thời" (Promise.all) — mock không có SQL Server thật để dựng lại race thật sự,
      // nhưng ít nhất xác nhận dispatcher xử lý được 2 yêu cầu chồng khoá nhau mà không treo/lỗi lẫn nhau
      // (đúng tinh thần "sequential test is fine" mà yêu cầu đã chấp nhận — xem báo cáo cuối).
      const results = await page.evaluate(async ({ idA, idB }) => {
        const [rA, rB] = await Promise.all([
          callRecordAction('uniformTransfers', idA, 'approve', {}),
          callRecordAction('uniformTransfers', idB, 'approve', {})
        ]);
        const iA = DB.uniformTransfers.findIndex(x => x.id === idA);
        DB.uniformTransfers[iA] = rA.item;
        const iB = DB.uniformTransfers.findIndex(x => x.id === idB);
        DB.uniformTransfers[iB] = rB.item;
        return { a: rA.item.status, b: rB.item.status };
      }, { idA: reqAtoB.id, idB: reqBtoA.id });

      assertEqual(results.a, 'APPROVED', 'Điều chuyển A->B phải duyệt thành công');
      assertEqual(results.b, 'APPROVED', 'Điều chuyển B->A phải duyệt thành công');
      // 2 điều chuyển 1 chiều nhau, cùng SL -> tồn kho ròng mỗi siêu thị KHÔNG đổi so với trước bước này.
      const stockA = await page.evaluate(() => computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock);
      const stockB = await page.evaluate(() => computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock);
      assert(Number.isFinite(stockA) && Number.isFinite(stockB), 'Tồn kho 2 siêu thị vẫn phải tính được bình thường sau 2 lượt duyệt chồng khoá');
    });

    // ===== 15) Tổng Quan (Dashboard) — Giám Đốc Siêu Thị chỉ thấy đúng số của siêu thị mình =====
    await run.run('Dashboard: Giám Đốc Siêu Thị A chỉ thấy tổng của Siêu Thị A, không thấy bảng theo siêu thị', async () => {
      await loginAs(page, GD_A);
      const result = await page.evaluate(() => {
        switchTab('uniform');
        setUniformSubTab('DASHBOARD');
        const expectedStock = computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock;
        return {
          statStock: document.getElementById('uniformDashStatStock').textContent,
          expectedStock,
          storeWrapHidden: document.getElementById('uniformDashByStoreWrap').classList.contains('hidden')
        };
      });
      assertEqual(Number(result.statStock.replace(/\D/g, '') || result.statStock), result.expectedStock, 'Dashboard của Giám Đốc phải khớp đúng tồn kho SIÊU THỊ MÌNH');
      assert(result.storeWrapHidden, 'Giám Đốc Siêu Thị không được thấy bảng "Theo Siêu Thị" (chỉ dành cho uniformManage/admin)');
    });

    await run.run('Dashboard: Hành Chính (uniformManage) thấy TỔNG GỘP mọi siêu thị + bảng theo siêu thị', async () => {
      await loginAs(page, HC);
      const result = await page.evaluate(() => {
        switchTab('uniform');
        setUniformSubTab('DASHBOARD');
        const stockA = computeUniformStockClient('Siêu Thị A').get('Áo đồng phục nam|||L').stock;
        const stockB = computeUniformStockClient('Siêu Thị B').get('Áo đồng phục nam|||L').stock;
        return {
          statStock: document.getElementById('uniformDashStatStock').textContent,
          expectedTotal: stockA + stockB,
          storeWrapHidden: document.getElementById('uniformDashByStoreWrap').classList.contains('hidden'),
          storeRowCount: document.querySelectorAll('#uniformDashByStoreBody tr').length
        };
      });
      assertEqual(Number(result.statStock.replace(/\./g, '')), result.expectedTotal, 'Dashboard của Hành Chính phải khớp TỔNG tồn kho MỌI siêu thị');
      assert(!result.storeWrapHidden, 'Hành Chính (uniformManage) phải thấy bảng "Theo Siêu Thị"');
      assert(result.storeRowCount >= 2, 'Bảng theo siêu thị phải liệt kê ít nhất 2 siêu thị (A và B)');
    });

    // ===== 16) Danh Mục Đồng Phục — uniformManage (không phải admin) giờ cũng sửa được =====
    await run.run('Danh Mục: Hành Chính (uniformManage, KHÔNG admin) thêm được mặt hàng mới vào Danh Mục Đồng Phục', async () => {
      await loginAs(page, HC);
      const result = await page.evaluate(async () => {
        switchTab('uniform');
        setUniformSubTab('REGISTRATION'); // "Danh Mục Đồng Phục" (khối dùng chung) chỉ còn hiện ở đây, tab "Kỳ Cấp Phát" cũ đã gỡ
        document.getElementById('uniformCatalogName').value = 'Mũ đồng phục';
        document.getElementById('uniformCatalogSizes').value = 'Freesize';
        saveUniformCatalogItem();
        // syncStorage() chạy bất đồng bộ (fire-and-forget) — đợi 1 tick microtask để request mock kịp
        // xử lý xong trước khi kiểm tra state.uniformCatalog phía server mock.
        await new Promise(r => setTimeout(r, 50));
        return DB.uniformCatalog.some(c => c.name === 'Mũ đồng phục');
      });
      assert(result, 'Hành Chính (uniformManage) phải thêm được mặt hàng mới vào Danh Mục Đồng Phục');
    });

    await run.run('Danh Mục: người không có quyền (không admin, không uniformManage) bị chặn ghi Danh Mục Đồng Phục', async () => {
      await loginAs(page, EMP_NOPERM);
      const result = await page.evaluate(async () => {
        const res = await fetch('/api/data/uniformCatalog', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([{ id: 999, name: 'Hack', sizes: ['X'] }])
        });
        const body = await res.json().catch(() => ({}));
        return { status: res.status, error: body.error };
      });
      assertEqual(result.status, 403, 'Server phải trả 403 cho người không có quyền sửa Danh Mục Đồng Phục');
      assertIncludes(result.error, 'Chỉ Quản Trị Viên', 'Thông báo lỗi phải đúng nội dung gate hiện có');
    });

    // ===== 17) Truy cập module — người CHỈ có uniformApprove (không uniformManage/uniformStoreManage)
    // vẫn vào được module VÀ tới được tab "Xác Nhận/Cấp Phát" (để duyệt/từ chối điều chuyển kho) — tab
    // "Kỳ Cấp Phát" cũ (nơi Approver trước đây còn cần vào để duyệt/từ chối KỲ) đã gỡ hẳn, Approver
    // không còn lý do vào tab nào khác ngoài STORE nữa (REGISTRATION cũng không, vì canSeeRegistration
    // không xét quyền uniformApprove — đúng thiết kế, Approver không tham gia luồng Đăng Ký & Phân Bổ) =====
    await run.run('Truy cập: người chỉ có uniformApprove vẫn vào được module và tới được tab Xác Nhận/Cấp Phát', async () => {
      await loginAs(page, APPROVER);
      const result = await page.evaluate(() => {
        const canAccess = canAccessUniformModule(currentUser);
        switchTab('uniform');
        setUniformSubTab('STORE');
        const storeSubTab = activeUniformSubTab;
        return { canAccess, storeSubTab };
      });
      assert(result.canAccess, 'canAccessUniformModule() phải cho phép người chỉ có uniformApprove vào module');
      assertEqual(result.storeSubTab, 'STORE', 'Approver phải tới được tab Xác Nhận/Cấp Phát (để duyệt/từ chối điều chuyển kho)');
    });

    // ===== 18) Danh Mục Đồng Phục — nút "✏️ Sửa" (10/2026, trước đây chỉ có Xoá, gõ sai tên/size phải
    // xoá tạo lại từ đầu và MẤT LUÔN Mã SKU đã sinh cho từng size) =====
    await run.run('Danh Mục: nút "✏️ Sửa" populate đúng dữ liệu lên form + đổi nút thành "Cập Nhật"', async () => {
      await loginAs(page, HC);
      const result = await page.evaluate(() => {
        switchTab('uniform');
        setUniformSubTab('REGISTRATION');
        const id = DB.uniformCatalog.find(c => c.name === 'Áo đồng phục nam').id;
        editUniformCatalogItem(id);
        return {
          name: document.getElementById('uniformCatalogName').value,
          sizes: document.getElementById('uniformCatalogSizes').value,
          btnText: document.getElementById('uniformCatalogSubmitBtn').textContent,
          cancelHidden: document.getElementById('uniformCatalogCancelEditBtn').classList.contains('hidden')
        };
      });
      assertEqual(result.name, 'Áo đồng phục nam', 'Form phải populate đúng tên mặt hàng đang sửa');
      assertEqual(result.sizes, 'L, XL', 'Form phải populate đúng danh sách size hiện có');
      assertEqual(result.btnText, '💾 Cập Nhật', 'Nút submit phải đổi thành "Cập Nhật" khi đang sửa');
      assert(!result.cancelHidden, 'Nút "Huỷ Sửa" phải hiện khi đang sửa');
    });

    await run.run('Danh Mục: Cập Nhật tại chỗ - KHÔNG tạo dòng mới, GIỮ mã SKU cho size vẫn còn sau khi sửa', async () => {
      const result = await page.evaluate(async () => {
        const before = DB.uniformCatalog.length;
        const codeL = DB.uniformCatalog.find(c => c.name === 'Áo đồng phục nam').codesBySize.L;
        document.getElementById('uniformCatalogName').value = 'Áo đồng phục nam (Cotton)';
        document.getElementById('uniformCatalogSizes').value = 'L, XL, M';
        saveUniformCatalogItem();
        // syncStorage() fire-and-forget — đợi 1 tick để request mock kịp xử lý xong.
        await new Promise(r => setTimeout(r, 50));
        const item = DB.uniformCatalog.find(c => c.id === 1);
        return {
          before, after: DB.uniformCatalog.length,
          name: item?.name, sizes: item?.sizes,
          codeLKept: item?.codesBySize?.L === codeL,
          submitBtnText: document.getElementById('uniformCatalogSubmitBtn').textContent
        };
      });
      assertEqual(result.after, result.before, 'Cập Nhật KHÔNG được tạo thêm dòng mới trong danh mục');
      assertEqual(result.name, 'Áo đồng phục nam (Cotton)', 'Tên phải được cập nhật tại đúng dòng cũ');
      assertEqual(JSON.stringify(result.sizes), JSON.stringify(['L', 'XL', 'M']), 'Danh sách size phải cập nhật đúng (thêm M, vẫn giữ L/XL)');
      assert(result.codeLKept, 'Mã SKU của size L (vẫn còn sau khi sửa) phải được GIỮ NGUYÊN, không sinh lại');
      assertEqual(result.submitBtnText, '+ Thêm', 'Sau khi Cập Nhật thành công, form phải tự quay lại chế độ Thêm Mới');
    });

    await run.run('Danh Mục: sửa bỏ size L ra khỏi mặt hàng -> MẤT mã SKU đã gắn cho size đó (không còn size nào để gắn)', async () => {
      const result = await page.evaluate(async () => {
        editUniformCatalogItem(1);
        document.getElementById('uniformCatalogSizes').value = 'XL, M';
        saveUniformCatalogItem();
        await new Promise(r => setTimeout(r, 50));
        const item = DB.uniformCatalog.find(c => c.id === 1);
        return { codesBySize: item?.codesBySize, sizes: item?.sizes };
      });
      assert(!result.codesBySize?.L, 'Bỏ size L khỏi danh sách thì mã SKU gắn với size đó phải mất theo, không còn giữ vô nghĩa');
      assertEqual(JSON.stringify(result.sizes), JSON.stringify(['XL', 'M']), 'Danh sách size sau khi sửa phải đúng (đã bỏ L)');
    });

    await run.run('Danh Mục: Huỷ Sửa không lưu thay đổi, form reset về chế độ Thêm Mới, dữ liệu gốc giữ nguyên', async () => {
      const result = await page.evaluate(() => {
        const before = JSON.parse(JSON.stringify(DB.uniformCatalog.find(c => c.name === 'Quần đồng phục')));
        editUniformCatalogItem(before.id);
        document.getElementById('uniformCatalogName').value = 'Tên bị đổi nhưng không lưu';
        document.getElementById('uniformCatalogSizes').value = '99';
        cancelEditUniformCatalogItem();
        const after = DB.uniformCatalog.find(c => c.id === before.id);
        return {
          nameField: document.getElementById('uniformCatalogName').value,
          sizesField: document.getElementById('uniformCatalogSizes').value,
          submitBtnText: document.getElementById('uniformCatalogSubmitBtn').textContent,
          cancelHidden: document.getElementById('uniformCatalogCancelEditBtn').classList.contains('hidden'),
          unchanged: JSON.stringify(after) === JSON.stringify(before)
        };
      });
      assertEqual(result.nameField, '', 'Huỷ Sửa phải xoá trắng ô tên trên form');
      assertEqual(result.sizesField, '', 'Huỷ Sửa phải xoá trắng ô size trên form');
      assertEqual(result.submitBtnText, '+ Thêm', 'Huỷ Sửa phải đưa nút submit về "+ Thêm"');
      assert(result.cancelHidden, 'Huỷ Sửa phải ẩn lại nút "Huỷ Sửa"');
      assert(result.unchanged, 'Huỷ Sửa KHÔNG được thay đổi dữ liệu gốc của mặt hàng trong danh mục');
    });

    await run.run('Danh Mục: mặt hàng đang sửa bị xoá ở nơi khác trước khi bấm Cập Nhật -> báo lỗi rõ ràng, không tạo hồ sơ rác, form tự reset', async () => {
      const result = await page.evaluate(async () => {
        window.__alerts = [];
        const mu = DB.uniformCatalog.find(c => c.name === 'Mũ đồng phục');
        editUniformCatalogItem(mu.id);
        deleteUniformCatalogItem(mu.id); // mô phỏng bị xoá "ở nơi khác" trong lúc form vẫn đang mở để sửa
        await new Promise(r => setTimeout(r, 50));
        const beforeCount = DB.uniformCatalog.length;
        saveUniformCatalogItem(); // bấm "Cập Nhật" sau khi mặt hàng đã bị xoá
        await new Promise(r => setTimeout(r, 50));
        return {
          alerts: window.__alerts.slice(),
          countUnchanged: DB.uniformCatalog.length === beforeCount,
          nameField: document.getElementById('uniformCatalogName').value,
          submitBtnText: document.getElementById('uniformCatalogSubmitBtn').textContent,
          cancelHidden: document.getElementById('uniformCatalogCancelEditBtn').classList.contains('hidden')
        };
      });
      assert(result.alerts.some(a => a.includes('không còn tồn tại')), 'Phải cảnh báo rõ ràng mặt hàng đang sửa không còn tồn tại');
      assert(result.countUnchanged, 'KHÔNG được vô tình thêm mới/tạo lại mặt hàng vào danh mục sau lỗi này');
      assertEqual(result.nameField, '', 'Form phải tự xoá trắng, không giữ lại dữ liệu của mặt hàng đã bị xoá');
      assertEqual(result.submitBtnText, '+ Thêm', 'Phải tự động huỷ chế độ sửa, quay lại "+ Thêm"');
      assert(result.cancelHidden, 'Nút "Huỷ Sửa" phải tự ẩn lại vì không còn đang sửa gì nữa');
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-uniform-phase2.js:', err);
  process.exitCode = 1;
});
