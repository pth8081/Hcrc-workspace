// server/tests/test-uniform.js
//
// Regression test cho module Đồng Phục (key 'uniform', con của Hành Chính) — phần "Kho" dùng chung:
//   - Cấp phát cho nhân viên (uniformIssuances), Báo Hỏng/Hủy từ kho + Thu hồi từ nhân viên
//     (uniformStockAdjustments), Đang Giữ (holdings) — tất cả trừ/cộng thẳng vào "Kho" TÍNH ĐỘNG
//     (computeUniformStock()/computeUniformStockClient(), lib/recordActions.js), không lưu bảng tồn
//     kho riêng. Công thức này đọc duy nhất `uniformPeriods[].allocations[].status === 'CONFIRMED'`
//     (không quan tâm approvalStatus của period, không quan tâm period được tạo bằng cơ chế nào).
//   - 2 nguồn tạo CONFIRMED allocations: (1) tab "Kỳ Cấp Phát" cũ — ĐÃ GỠ HẲN khỏi code (12/2026, theo
//     yêu cầu người dùng), (2) quy trình "Đăng Ký & Phân Bổ" mới (lib/uniformCentralRegistration.js,
//     xem test-uniform-registration-flow.js/test-uniform-central-registration-core.js cho đúng luồng
//     UI thật). File này KHÔNG còn dựng allocations qua UI tạo kỳ nữa — seed THẲNG 1 period đã
//     CONFIRMED sẵn (đúng hình dạng mà quy trình (2) tạo ra), để tập trung test đúng phần "Kho" dùng
//     chung, không phụ thuộc/trùng lặp với luồng tạo period của test khác.
//   - Kho: xem-only cho người không có uniformManage/uniformStoreManage (vẫn vào được module để tự
//     xem/xác nhận "Đồng Phục Của Tôi", chỉ không thấy phần quản trị).
//
// Chạy: node server/tests/test-uniform.js
const path = require('path');
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual, assertIncludes
} = require('./testHarness');

const PORT = 8981;

// ===================== Seed dữ liệu =====================
const STORES = ['Siêu Thị Hội An', 'Siêu Thị Đà Nẵng'];

const HC = { username: 'hc1', name: 'Nguyễn Văn Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true }, active: true };
const GD_HOIAN = { username: 'gd_hoian', name: 'Trần Thị Hội An', dept: 'Siêu Thị Hội An', perms: { uniformStoreManage: true }, active: true };
const NV_HOIAN = { username: 'nv_hoian', name: 'Lê Văn Nhân Viên', dept: 'Siêu Thị Hội An', perms: {}, active: true };
const GD_DANANG = { username: 'gd_danang', name: 'Phạm Thị Đà Nẵng', dept: 'Siêu Thị Đà Nẵng', perms: { uniformStoreManage: true }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: STORES,
  users: [HC, GD_HOIAN, NV_HOIAN, GD_DANANG],
  // Danh Mục Đồng Phục (xem sanitizeUniformItems() ở lib/createValidation.js) — vẫn dùng chung cho cả
  // "Đăng Ký & Phân Bổ" lẫn Kho, dù tab "Kỳ Cấp Phát" cũ đã gỡ.
  uniformCatalog: [{ id: 1, name: 'Áo đồng phục nam', sizes: ['S', 'M', 'L', 'XL'] }],
  // Seed THẲNG 1 "shadow period" đã CONFIRMED sẵn cho Siêu Thị Hội An — đúng hình dạng mà
  // POST /uniformRegistrations/:id/receive tạo ra thật (source: 'REGISTRATION', approvalStatus luôn
  // 'APPROVED'), cấp sẵn 20 áo size L (dùng cho các kịch bản cấp phát/báo hỏng/hủy/thu hồi) + 10 áo
  // size M (dùng riêng cho kịch bản tách Kho Mới/Cũ ở cuối file) — để mọi kịch bản "Kho" bên dưới có
  // ngay tồn kho ban đầu mà không cần dựng lại UI tạo period (đã có file test riêng cho việc đó).
  uniformPeriods: [{
    id: 9001, name: '[Seed test] Đợt hè 2026', source: 'REGISTRATION', approvalStatus: 'APPROVED',
    allocations: [{
      id: 90011, dept: 'Siêu Thị Hội An', status: 'CONFIRMED', confirmedByName: GD_HOIAN.name,
      items: [
        { name: 'Áo đồng phục nam', size: 'L', qty: 20 },
        { name: 'Áo đồng phục nam', size: 'M', qty: 10 }
      ]
    }]
  }]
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
  const run = createRunner();

  try {
    // ===== 1) Kho: nhân viên KHÔNG có quyền quản lý VẪN vào được module Đồng Phục (12/2026, theo yêu
    // cầu người dùng "cho vào cái tab xác nhận/thu hồi ở trong phần đồng phục luôn của nhân viên cho
    // dễ") — canAccessUniformModule() (public/js/core.js) KHÔNG còn đòi 1 trong 4 quyền
    // uniformManage/uniformStoreManage/uniformApprove/uniformRegister nữa, chỉ còn gác theo đúng
    // checkbox Mục 0 "Đồng Phục" (hasModuleAccess, mặc định true) — để họ tự xem/tự xác nhận "👤 Đồng
    // Phục Của Tôi" mà không cần nhờ Giám Đốc Siêu Thị xác nhận hộ. uniformPeriods vẫn lọc rỗng [] cho
    // người không có quyền quản lý, KHÔNG có khoảng hở quyền thao tác nào mới, chỉ riêng CỔNG VÀO
    // module được nới.
    await run.run('Kho: nhân viên KHÔNG có quyền quản lý vẫn vào được module (để tự xem "Của Tôi"), nhưng uniformPeriods vẫn lọc rỗng', async () => {
      await loginAs(page, NV_HOIAN);
      const result = await page.evaluate(() => {
        const canAccess = canAccessUniformModule(currentUser);
        const periodCount = DB.uniformPeriods.length;
        return { canAccess, periodCount };
      });
      assert(result.canAccess, 'canAccessUniformModule() phải CHO VÀO mọi nhân viên (chỉ gác theo moduleAccess, không còn đòi quyền quản trị nào)');
      assertEqual(result.periodCount, 0, 'GET /api/data thật vẫn phải lọc sạch uniformPeriods cho người không có quyền quản lý');
    });

    // ===== 2) Giám Đốc Siêu Thị cấp đồng phục cho nhân viên (happy path, trừ tồn kho) =====
    await run.run('Giám Đốc Siêu Thị cấp đồng phục cho nhân viên — trừ đúng vào Kho tính động', async () => {
      await loginAs(page, GD_HOIAN);
      const result = await page.evaluate(async () => {
        switchTab('uniform');
        setUniformSubTab('STORE');
        document.getElementById('uniformIssueEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformIssueEmployee', 'uniformIssueEmployeeUsername');
        document.getElementById('uniformIssueCode').value = 'CP001';
        updateUniformIssueItemNameSize(0, 'Áo đồng phục nam|||L');
        updateUniformIssueItemField(0, 'qty', '5');
        await submitUniformIssuance();
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return {
          alerts: window.__alerts,
          issuanceCount: DB.uniformIssuances.filter(x => x.dept === 'Siêu Thị Hội An').length,
          allocated: row.allocated, issued: row.issued, stockLeft: row.stock
        };
      });
      assertIncludes(result.alerts, 'Đã cấp đồng phục cho nhân viên', 'Phải có thông báo cấp phát thành công');
      assertEqual(result.issuanceCount, 1, 'Phải có đúng 1 phiếu cấp phát cho Hội An');
      assertEqual(result.allocated, 20, 'Tồn kho phân bổ (allocated) phải giữ đúng 20');
      assertEqual(result.issued, 5, 'Số đã cấp (issued) phải đúng 5');
      assertEqual(result.stockLeft, 15, 'Tồn kho còn lại phải là 20 - 5 = 15');
    });

    // ===== 3) Cấp vượt quá tồn kho phải bị chặn =====
    await run.run('Cấp đồng phục vượt quá tồn kho hiện có bị chặn (409)', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        resetUniformIssueForm();
        document.getElementById('uniformIssueEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformIssueEmployee', 'uniformIssueEmployeeUsername');
        updateUniformIssueItemNameSize(0, 'Áo đồng phục nam|||L');
        updateUniformIssueItemField(0, 'qty', '999');
        await submitUniformIssuance();
        return {
          alerts: window.__alerts,
          issuanceCount: DB.uniformIssuances.filter(x => x.dept === 'Siêu Thị Hội An').length
        };
      });
      assertIncludes(result.alerts, 'Không đủ tồn kho', 'Phải báo lỗi không đủ tồn kho');
      assertEqual(result.issuanceCount, 1, 'Không được tạo thêm phiếu cấp phát nào khi vượt tồn kho');
    });

    // ===== 4) Báo Hỏng từ kho (happy path) — allocated=20, issued=5, stock=15 trước khi báo hỏng =====
    await run.run('Giám Đốc Siêu Thị báo Hỏng từ kho — trừ đúng vào tồn, không đụng issued', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        document.getElementById('uniformAdjStockItemSize').value = 'Áo đồng phục nam|||L';
        document.getElementById('uniformAdjStockQty').value = '2';
        document.querySelector('input[name="uniformAdjStockOutcome"][value="HONG"]').checked = true;
        document.getElementById('uniformAdjStockReason').value = 'Ố vàng, rách chỉ';
        await submitUniformStockAdjustment('STOCK');
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { alerts: window.__alerts, adjCount: DB.uniformStockAdjustments.length, hong: row.hong, huy: row.huy, issued: row.issued, stockLeft: row.stock };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải có thông báo ghi nhận thành công');
      assertEqual(result.adjCount, 1, 'Phải có đúng 1 bản ghi điều chỉnh');
      assertEqual(result.hong, 2, 'Số lượng Hỏng phải đúng 2');
      assertEqual(result.issued, 5, 'issued (tổng đã cấp cộng dồn) không được đổi khi báo hỏng từ kho');
      assertEqual(result.stockLeft, 13, 'Tồn kho phải giảm còn 20 - 5 - 2 = 13');
    });

    // ===== 5) Báo Hủy từ kho (happy path) =====
    await run.run('Giám Đốc Siêu Thị báo Hủy không sử dụng từ kho — trừ đúng vào tồn', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        document.getElementById('uniformAdjStockItemSize').value = 'Áo đồng phục nam|||L';
        document.getElementById('uniformAdjStockQty').value = '1';
        document.querySelector('input[name="uniformAdjStockOutcome"][value="HUY"]').checked = true;
        document.getElementById('uniformAdjStockReason').value = 'Lỗi sản xuất, không dùng được';
        await submitUniformStockAdjustment('STOCK');
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { alerts: window.__alerts, huy: row.huy, stockLeft: row.stock };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải có thông báo ghi nhận thành công');
      assertEqual(result.huy, 1, 'Số lượng Hủy phải đúng 1');
      assertEqual(result.stockLeft, 12, 'Tồn kho phải giảm còn 13 - 1 = 12');
    });

    // ===== 6) Validation: thiếu lý do bị server chặn (mandatory) =====
    await run.run('Validation: báo Hỏng/Hủy thiếu lý do bị server chặn', async () => {
      const before = await page.evaluate(() => DB.uniformStockAdjustments.length);
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        try {
          await callCreateUniformStockAdjustment({ source: 'STOCK', outcome: 'HONG', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: '' });
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      });
      assertIncludes(result.errorMsg, 'Vui lòng nhập lý do', 'Server phải báo lỗi thiếu lý do (bắt buộc)');
      const after = await page.evaluate(() => DB.uniformStockAdjustments.length);
      assertEqual(after, before, 'Không được tạo bản ghi nào khi thiếu lý do');
    });

    // ===== 7) Validation: báo Hỏng vượt quá tồn kho hiện có bị chặn =====
    await run.run('Validation: báo Hỏng vượt quá tồn kho hiện có bị chặn (409)', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        document.getElementById('uniformAdjStockItemSize').value = 'Áo đồng phục nam|||L';
        document.getElementById('uniformAdjStockQty').value = '999';
        document.querySelector('input[name="uniformAdjStockOutcome"][value="HONG"]').checked = true;
        document.getElementById('uniformAdjStockReason').value = 'Test vượt tồn';
        await submitUniformStockAdjustment('STOCK');
        return { alerts: window.__alerts };
      });
      assertIncludes(result.alerts, 'Không đủ tồn kho', 'Phải báo lỗi không đủ tồn kho khi báo hỏng vượt quá số hiện có');
    });

    // ===== 8) Thu hồi từ nhân viên, outcome = Về Tồn Kho (happy path) =====
    await run.run('Thu hồi từ nhân viên — outcome Về Tồn Kho — cộng lại vào tồn, giữ nguyên issued', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        resetUniformAdjustForms();
        document.getElementById('uniformAdjEmpEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformAdjEmpEmployee', 'uniformAdjEmpEmployeeUsername');
        renderUniformAdjEmpItemOptions();
        document.getElementById('uniformAdjEmpItemSize').value = 'Áo đồng phục nam|||L';
        onUniformAdjEmpItemSizeChange();
        document.getElementById('uniformAdjEmpQty').value = '2';
        document.querySelector('input[name="uniformAdjEmpOutcome"][value="TON"]').checked = true;
        document.getElementById('uniformAdjEmpReason').value = 'Nhân viên đổi size';
        await submitUniformStockAdjustment('EMPLOYEE');
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { alerts: window.__alerts, issued: row.issued, recalled: row.recalled, stockLeft: row.stock };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải có thông báo ghi nhận thành công');
      assertEqual(result.issued, 5, 'issued (tổng đã cấp cộng dồn) không được đổi khi thu hồi');
      assertEqual(result.recalled, 2, 'recalled phải đúng 2');
      assertEqual(result.stockLeft, 14, 'Tồn kho phải tăng lại: 12 - (5-2) - 2(hỏng) - 1(hủy) = 14');
    });

    // ===== 9) Thu hồi từ nhân viên, outcome = Hỏng — KHÔNG cộng lại vào tồn =====
    await run.run('Thu hồi từ nhân viên — outcome Hỏng — không cộng lại vào tồn, cộng vào Hỏng', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        document.getElementById('uniformAdjEmpEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformAdjEmpEmployee', 'uniformAdjEmpEmployeeUsername');
        renderUniformAdjEmpItemOptions();
        document.getElementById('uniformAdjEmpItemSize').value = 'Áo đồng phục nam|||L';
        onUniformAdjEmpItemSizeChange();
        document.getElementById('uniformAdjEmpQty').value = '1';
        document.querySelector('input[name="uniformAdjEmpOutcome"][value="HONG"]').checked = true;
        document.getElementById('uniformAdjEmpReason').value = 'Phát hiện rách khi thu hồi';
        await submitUniformStockAdjustment('EMPLOYEE');
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { alerts: window.__alerts, hong: row.hong, recalled: row.recalled, stockLeft: row.stock };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải có thông báo ghi nhận thành công');
      assertEqual(result.hong, 3, 'Hỏng phải cộng dồn thành 2 (từ kho) + 1 (thu hồi) = 3');
      assertEqual(result.recalled, 3, 'recalled phải cộng dồn thành 2 + 1 = 3');
      assertEqual(result.stockLeft, 14, 'Tồn kho GIỮ NGUYÊN 14 vì hàng thu hồi hỏng không quay lại tồn: 20-(5-3)-3-1=14');
    });

    // ===== 10) Validation: thu hồi vượt quá số nhân viên đang giữ bị chặn =====
    await run.run('Validation: thu hồi vượt quá số nhân viên đang giữ bị chặn (409)', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        document.getElementById('uniformAdjEmpEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformAdjEmpEmployee', 'uniformAdjEmpEmployeeUsername');
        renderUniformAdjEmpItemOptions();
        document.getElementById('uniformAdjEmpItemSize').value = 'Áo đồng phục nam|||L';
        onUniformAdjEmpItemSizeChange();
        document.getElementById('uniformAdjEmpQty').value = '999';
        document.querySelector('input[name="uniformAdjEmpOutcome"][value="TON"]').checked = true;
        document.getElementById('uniformAdjEmpReason').value = 'Test vượt số đang giữ';
        await submitUniformStockAdjustment('EMPLOYEE');
        return { alerts: window.__alerts };
      });
      assertIncludes(result.alerts, 'chỉ đang giữ', 'Phải báo lỗi nhân viên chỉ đang giữ số lượng ít hơn yêu cầu thu hồi');
    });

    // ===== 11) Cross-store: không thu hồi được của nhân viên siêu thị khác =====
    await run.run('Permission: không thu hồi được của nhân viên thuộc siêu thị khác', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        try {
          await callCreateUniformStockAdjustment({ source: 'EMPLOYEE', outcome: 'TON', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'test khác siêu thị', employeeUsername: 'gd_danang' });
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      });
      assertIncludes(result.errorMsg, 'Chỉ thu hồi được của nhân viên thuộc siêu thị của bạn', 'Server phải chặn thu hồi của nhân viên khác siêu thị');
    });

    // ===== 12) Permission: nhân viên thường không có uniformStoreManage bị chặn =====
    await run.run('Permission: nhân viên không có uniformStoreManage bị chặn khi báo Hỏng/Hủy/Thu hồi', async () => {
      await loginAs(page, NV_HOIAN);
      const result = await page.evaluate(async () => {
        try {
          await callCreateUniformStockAdjustment({ source: 'STOCK', outcome: 'HONG', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'test' });
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      });
      assertIncludes(result.errorMsg, 'Bạn không có quyền thao tác này', 'Server phải chặn người không có quyền uniformStoreManage');
    });

    // ===== 13) Permission: Hành Chính (chỉ uniformManage, KHÔNG uniformStoreManage) cũng bị chặn =====
    await run.run('Permission: Hành Chính (chỉ uniformManage) không tự ý báo Hỏng/Hủy/Thu hồi kho siêu thị được', async () => {
      await loginAs(page, HC);
      const result = await page.evaluate(async () => {
        try {
          await callCreateUniformStockAdjustment({ source: 'STOCK', outcome: 'HONG', itemName: 'Áo đồng phục nam', size: 'L', qty: 1, reason: 'test' });
          return { errorMsg: null };
        } catch (err) {
          return { errorMsg: err.message };
        }
      });
      assertIncludes(result.errorMsg, 'Bạn không có quyền thao tác này', 'Chỉ Giám Đốc Siêu Thị (uniformStoreManage) mới thao tác được, kể cả Hành Chính (uniformManage) cũng không được');
    });

    // ===== 14) Kho: Giám Đốc Siêu Thị thấy đúng số Hỏng/Hủy/Tồn cuối cùng sau toàn bộ thao tác =====
    await run.run('Kho: Giám Đốc Siêu Thị thấy đúng số Hỏng/Hủy/Tồn sau toàn bộ thao tác', async () => {
      await loginAs(page, GD_HOIAN);
      const result = await page.evaluate(() => {
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { hong: row.hong, huy: row.huy, recalled: row.recalled, issued: row.issued, allocated: row.allocated, stock: row.stock };
      });
      assertEqual(result.allocated, 20, 'allocated phải giữ nguyên 20');
      assertEqual(result.issued, 5, 'issued phải giữ nguyên 5 (tổng cộng dồn đã cấp)');
      assertEqual(result.recalled, 3, 'recalled phải đúng 3');
      assertEqual(result.hong, 3, 'hong phải đúng 3');
      assertEqual(result.huy, 1, 'huy phải đúng 1');
      assertEqual(result.stock, 14, 'stock cuối cùng phải đúng 14');
    });

    // ===== 15) Đồng Phục Nhân Viên Đang Giữ — nút Báo Mất trên bảng thao tác nhanh =====
    await run.run('Đang Giữ: nút Báo Mất trừ đúng vào Mất, không cộng lại tồn kho', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        renderUniformHoldingsTable();
        const idx = uniformHoldingsCache.findIndex(h => h.employeeUsername === 'nv_hoian' && h.name === 'Áo đồng phục nam' && h.size === 'L');
        openUniformHoldingActionModal(idx, 'MAT');
        document.getElementById('uniformHoldingActionQty').value = '1';
        document.getElementById('uniformHoldingActionReason').value = 'Nhân viên báo mất áo';
        await window.__confirmPending();
        const stock = computeUniformStockClient('Siêu Thị Hội An');
        const row = stock.get('Áo đồng phục nam|||L');
        return { alerts: window.__alerts, foundIdx: idx, heldBefore: uniformHoldingsCache[idx]?.held, mat: row.mat, recalled: row.recalled, stockLeft: row.stock };
      });
      assert(result.foundIdx !== -1, 'Phải tìm thấy dòng holding của nv_hoian trong bảng Đang Giữ');
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải có thông báo ghi nhận thành công');
      assertEqual(result.mat, 1, 'Mất phải đúng 1');
      assertEqual(result.recalled, 4, 'recalled phải cộng dồn thêm 1 (thao tác Mất cũng tính là thu hồi khỏi nhân viên): 3 + 1 = 4');
      // Món đã Mất KHÔNG quay lại tồn khả dụng — nhưng cũng không bị trừ THÊM lần nữa: nó đã bị loại khỏi
      // tồn kho ngay từ lúc issued (giống hệt cách outcome Hỏng ở kịch bản #9 cũng giữ nguyên tồn kho).
      assertEqual(result.stockLeft, 14, 'Tồn kho GIỮ NGUYÊN 14 — món đã Mất đã bị loại khỏi tồn từ lúc cấp phát, không trừ thêm lần nữa');
    });

    // ===== 16) Tách Kho Mới/Cũ — kiểm tra newStock/usedStock đúng chính sách ưu tiên xài "đã sử dụng"
    // trước (computeUniformStockBreakdownClient(), xem computeUniformStockBreakdown() ở
    // lib/recordActions.js) — dùng riêng pool size M (10 áo, seed sẵn, chưa đụng tới ở các kịch bản
    // trên) để không lẫn với pool size L đã qua nhiều thao tác =====
    await run.run('Tách Kho Mới/Cũ: pool mới seed, toàn bộ 10 áo size M phải là "Mới"', async () => {
      const result = await page.evaluate(() => {
        const breakdown = computeUniformStockBreakdownClient('Siêu Thị Hội An');
        const pool = breakdown.get('Áo đồng phục nam|||M');
        const stock = computeUniformStockClient('Siêu Thị Hội An').get('Áo đồng phục nam|||M');
        return { newStock: pool.newStock, usedStock: pool.usedStock, totalStock: stock.stock };
      });
      assertEqual(result.newStock, 10, 'newStock phải bằng đúng 10 (chưa cấp cho ai)');
      assertEqual(result.usedStock, 0, 'usedStock phải bằng 0 (chưa có hàng thu hồi)');
      assertEqual(result.totalStock, 10, 'newStock + usedStock phải khớp đúng tổng tồn kho (computeUniformStockClient)');
    });

    await run.run('Tách Kho Mới/Cũ: cấp 4 cái đầu tiên phải trừ vào newStock (chưa có hàng cũ)', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        resetUniformIssueForm();
        document.getElementById('uniformIssueEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformIssueEmployee', 'uniformIssueEmployeeUsername');
        updateUniformIssueItemNameSize(0, 'Áo đồng phục nam|||M');
        updateUniformIssueItemField(0, 'qty', '4');
        await submitUniformIssuance();
        const breakdown = computeUniformStockBreakdownClient('Siêu Thị Hội An');
        const pool = breakdown.get('Áo đồng phục nam|||M');
        return { alerts: window.__alerts, newStock: pool.newStock, usedStock: pool.usedStock };
      });
      assertIncludes(result.alerts, 'Đã cấp đồng phục cho nhân viên', 'Phải cấp phát thành công');
      assertEqual(result.newStock, 6, 'newStock phải giảm còn 6 (10 - 4)');
      assertEqual(result.usedStock, 0, 'usedStock vẫn phải bằng 0');
    });

    await run.run('Tách Kho Mới/Cũ: thu hồi TỐT 3 cái phải cộng vào usedStock, không đụng newStock', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        resetUniformAdjustForms();
        document.getElementById('uniformAdjEmpEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformAdjEmpEmployee', 'uniformAdjEmpEmployeeUsername');
        renderUniformAdjEmpItemOptions();
        document.getElementById('uniformAdjEmpItemSize').value = 'Áo đồng phục nam|||M';
        onUniformAdjEmpItemSizeChange();
        document.getElementById('uniformAdjEmpQty').value = '3';
        document.querySelector('input[name="uniformAdjEmpOutcome"][value="TON"]').checked = true;
        document.getElementById('uniformAdjEmpReason').value = 'test tách kho mới cũ';
        await submitUniformStockAdjustment('EMPLOYEE');
        const breakdown = computeUniformStockBreakdownClient('Siêu Thị Hội An');
        const pool = breakdown.get('Áo đồng phục nam|||M');
        return { alerts: window.__alerts, newStock: pool.newStock, usedStock: pool.usedStock };
      });
      assertIncludes(result.alerts, 'Đã ghi nhận thao tác', 'Phải ghi nhận thu hồi thành công');
      assertEqual(result.newStock, 6, 'newStock phải giữ nguyên 6 (thu hồi không tạo hàng mới)');
      assertEqual(result.usedStock, 3, 'usedStock phải tăng lên 3 (hàng đã qua sử dụng, còn tốt)');
    });

    await run.run('Tách Kho Mới/Cũ: cấp 5 cái tiếp theo phải ƯU TIÊN xài hết usedStock (3) trước khi đụng newStock', async () => {
      const result = await page.evaluate(async () => {
        window.__resetCapture();
        resetUniformIssueForm();
        document.getElementById('uniformIssueEmployee').value = 'Lê Văn Nhân Viên (nv_hoian)';
        resolveUniformEmployeeInput('uniformIssueEmployee', 'uniformIssueEmployeeUsername');
        updateUniformIssueItemNameSize(0, 'Áo đồng phục nam|||M');
        updateUniformIssueItemField(0, 'qty', '5');
        await submitUniformIssuance();
        const breakdown = computeUniformStockBreakdownClient('Siêu Thị Hội An');
        const pool = breakdown.get('Áo đồng phục nam|||M');
        const stock = computeUniformStockClient('Siêu Thị Hội An').get('Áo đồng phục nam|||M');
        return { alerts: window.__alerts, newStock: pool.newStock, usedStock: pool.usedStock, totalStock: stock.stock };
      });
      assertIncludes(result.alerts, 'Đã cấp đồng phục cho nhân viên', 'Phải cấp phát thành công');
      // 5 cần cấp: 3 lấy từ usedStock (còn 0), 2 còn lại lấy từ newStock (6 -> 4)
      assertEqual(result.usedStock, 0, 'usedStock phải về 0 (đã dùng hết 3 hàng cũ trước)');
      assertEqual(result.newStock, 4, 'newStock phải còn 4 (6 - 2, phần vượt quá usedStock)');
      assertEqual(result.totalStock, 4, 'Tổng tồn kho phải khớp newStock + usedStock = 4');
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-uniform.js:', err);
  process.exitCode = 1;
});
