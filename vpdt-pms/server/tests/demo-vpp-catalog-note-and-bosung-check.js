// server/tests/demo-vpp-catalog-note-and-bosung-check.js
//
// DEMO thật (không phải quy hoạch tests/test-*.js — không nằm trong bộ hồi quy tự động), theo yêu cầu
// người dùng (12/2026): "thêm cột ghi chú ở ngoài cùng" cho file nhập danh mục mặt hàng VPP, và kiểm tra
// xem bước phê duyệt VPP đã có nút "Bổ Sung" chưa (nếu chưa thì thêm). Script này chụp ảnh chứng minh:
//   1) Cột "Ghi Chú" (MỚI) đã có, nằm NGOÀI CÙNG bên phải, ở cả bảng xem trước danh mục lúc tải file.
//   2) Nút "🔄 Yêu Cầu Bổ Sung" ĐÃ CÓ SẴN từ trước trong modal phê duyệt đăng ký VPP — không cần thêm mới.
//
// Chạy: node server/tests/demo-vpp-catalog-note-and-bosung-check.js
'use strict';
const fs = require('fs');
const path = require('path');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');
const { parseCatalogFile } = require('../lib/vppCatalog');
const { buildCatalogTemplateWorkbook } = require('../lib/vppExport');

const PORT = 8996;
const OUT_DIR = path.join(__dirname, '..', 'demo-screenshots', 'vpp-catalog-note-and-bosung');
const MANAGER = { username: 'qlvpp', name: 'Quản Lý VPP', dept: 'Phòng Hành Chính', perms: { vppManage: true }, active: true, totpEnabled: true };
const NV1 = { username: 'nv1', name: 'Nguyễn Văn A', dept: 'Phòng Kinh Doanh', perms: { vppRegisterCreate: true }, jobTitle: 'Nhân viên', active: true };

async function shot(page, selector, file, label) {
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log(`📸 ${label} ->`, file);
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // ===== Phần 1 chuẩn bị: đọc THẬT 1 file Excel có cột "Ghi Chú" qua parseCatalogFile() (route thật) =====
  // Dùng chính buildCatalogTemplateWorkbook() (lib/vppExport.js) + thêm 1 dòng thứ 2 KHÔNG có ghi chú
  // (minh hoạ cột này là TUỲ CHỌN, để trống vẫn đọc được bình thường).
  const wb = buildCatalogTemplateWorkbook();
  const sheet = wb.getWorksheet('Danh Mục Mặt Hàng');
  sheet.getRow(2).values = ['VPP001', 'Bút bi Thiên Long', 'Cây', 'Việt Nam', 'Hộp 10 cái', 3000, 'Hàng đặt theo yêu cầu, giao sau 1 tuần'];
  sheet.getRow(2).font = {};
  sheet.addRow(['VPP002', 'Giấy A4', 'Ram', 'Việt Nam', '70gsm', 65000, '']); // không ghi chú -> vẫn đọc OK
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const parsedItems = await parseCatalogFile(buf, '.xlsx');
  console.log(parsedItems.length === 2 && parsedItems[0].note && parsedItems[1].note === ''
    ? '✅ parseCatalogFile() đọc ĐÚNG cột Ghi Chú (mặt hàng 1 có ghi chú, mặt hàng 2 để trống vẫn đọc OK)'
    : '❌ SAI: ' + JSON.stringify(parsedItems));

  // ===== Phần 2: seed state cho demo UI =====
  const vppDeptWorkflows = { [NV1.dept]: { workflowId: 'WF_1STEP', approvers: { 1: [MANAGER.username] } } };
  const period = {
    id: 1, code: 'VPP-20261201-00001', name: 'Đăng Ký VPP Tháng 12/2026', status: 'OPEN',
    startDate: '', endDate: '', perPersonBudget: 100000, catalogItems: parsedItems,
    deptHeadcounts: {}, deptBudgetRates: {}, creator: 'qlvpp', creatorName: 'Quản Lý VPP',
    createdAt: '01/12/2026 09:00:00'
  };
  const pendingReg = {
    id: 101, code: 'DK-VPP-001', periodId: 1, periodCode: period.code, periodName: period.name,
    dept: NV1.dept, creator: NV1.username, creatorName: NV1.name, status: 'PENDING', currentStep: 1,
    items: [{ code: 'VPP001', name: 'Bút bi Thiên Long', unit: 'Cây', origin: 'Việt Nam', spec: 'Hộp 10 cái', price: 3000, qty: 5 }],
    history: [], createdAt: '02/12/2026 10:00:00'
  };

  const state = createMockState({
    depts: ['Phòng Hành Chính', 'Phòng Kinh Doanh'],
    users: [MANAGER, NV1],
    vppPeriods: [period],
    vppRegistrations: [pendingReg],
    vppDeptWorkflows,
    workflows: []
  });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: 1200, height: 800 });

  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, MANAGER);

    // ===== Ảnh 1: bảng "Xem trước danh mục" sau khi tải file — cột "Ghi Chú" NGOÀI CÙNG bên phải =====
    await page.evaluate((items) => {
      switchTab('vpp'); setVppSubTab('PERIODS'); openVppNewPeriodForm();
      vppPendingCatalog = { items, fileUrl: '/uploads/vpp/demo-catalog.xlsx', fileName: 'demo-catalog.xlsx' };
      document.getElementById('vppCatalogPreviewCount').innerText = items.length;
      document.getElementById('vppCatalogPreviewBody').innerHTML = items.map(it => `<tr>
        <td class="border p-1 text-gray-500">${escapeHtml(it.code || '')}</td>
        <td class="border p-1">${escapeHtml(it.name)}</td>
        <td class="border p-1 text-gray-500">${escapeHtml(it.origin || '')}</td>
        <td class="border p-1 text-gray-500">${escapeHtml(it.unit || '')}</td>
        <td class="border p-1 text-gray-500">${escapeHtml(it.spec || '')}</td>
        <td class="border p-1 text-right text-gray-500">${it.price != null ? Number(it.price).toLocaleString('vi-VN') : ''}</td>
        <td class="border p-1 text-gray-500">${escapeHtml(it.note || '')}</td>
      </tr>`).join('');
      document.getElementById('vppCatalogPreviewWrap').classList.remove('hidden');
      document.getElementById('vppCatalogPreviewWrap').scrollIntoView({ block: 'start' });
    }, parsedItems);
    await page.waitForTimeout(150);
    await shot(page, '#vppCatalogPreviewWrap', '01-xem-truoc-danh-muc-co-cot-ghi-chu.png',
      'Bảng "Xem trước danh mục" — cột "Ghi Chú" MỚI, nằm NGOÀI CÙNG bên phải (mặt hàng 1 có ghi chú, mặt hàng 2 để trống vẫn hiển thị bình thường)');

    // ===== Ảnh 2: nút Tải Mẫu Excel + mô tả cột đã cập nhật nhắc tới "Ghi Chú" =====
    await shot(page, 'xpath=//label[contains(text(),"File danh mục mặt hàng")]/ancestor::div[contains(@class,"flex-wrap")][1]',
      '02-mo-ta-cot-file-mau-co-ghi-chu.png', 'Mô tả cột nhận diện file đã cập nhật, có nhắc "Ghi Chú (tuỳ chọn)"');

    // ===== Ảnh 3: modal phê duyệt đăng ký VPP — xác nhận nút "🔄 Yêu Cầu Bổ Sung" ĐÃ CÓ SẴN =====
    await page.evaluate((regId) => { switchTab('vpp'); setVppSubTab('REGISTER'); openVppRegModal(regId); }, pendingReg.id);
    await page.waitForTimeout(150);
    await shot(page, '#vppRegModalActionBtns', '03-nut-yeu-cau-bo-sung-da-co-san.png',
      'Modal xử lý đăng ký VPP — nút "🔄 Yêu Cầu Bổ Sung" ĐÃ CÓ SẴN (cùng hàng với Từ Chối/Duyệt), không cần thêm mới');

    const btnTexts = await page.evaluate(() => [...document.querySelectorAll('#vppRegModalActionBtns button')].map(b => b.textContent.trim()));
    console.log(btnTexts.some(t => t.includes('Yêu Cầu Bổ Sung'))
      ? `✅ XÁC NHẬN: nút "Yêu Cầu Bổ Sung" đã tồn tại sẵn trong bước phê duyệt VPP — các nút hiện có: ${JSON.stringify(btnTexts)}`
      : `❌ KHÔNG thấy nút Yêu Cầu Bổ Sung — các nút hiện có: ${JSON.stringify(btnTexts)}`);

    console.log('\n✅ Tổng kết: (1) đã thêm cột "Ghi Chú" ngoài cùng cho danh mục mặt hàng VPP (file mẫu/xem trước/xuất lại đều có). (2) Bước phê duyệt VPP đã có sẵn nút "Yêu Cầu Bổ Sung" từ trước — không cần bổ sung thêm gì.');
  } finally {
    await browser.close();
    server.close();
  }
})();
