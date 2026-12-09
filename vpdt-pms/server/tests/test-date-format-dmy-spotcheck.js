// tests/test-date-format-dmy-spotcheck.js — Playwright THẬT, spot-check module-hopdonglaodong.js (Hợp
// Đồng Lao Động) + module-congviec.js (gia hạn công việc) cho bản vá hiển thị ngày dd/mm/yyyy (12/2026,
// cùng đợt với test-date-format-dmy.js — xem chú thích đầy đủ ở file đó). Dùng testHarness.js (hạ tầng
// PROVEN cho đúng module này, xem tests/test-hrcontract-filter-panel.js làm mẫu) thay vì
// _harness-contract.js — tab "hrContract" không tải được qua hạ tầng eager-preload của
// _harness-contract.js trong môi trường sandbox này (lỗi hạ tầng trước nay, không liên quan gì tới bản
// vá định dạng ngày).
// Chạy: node server/tests/test-date-format-dmy-spotcheck.js
'use strict';
const assert = require('assert');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');

const PORT = 8996;

(async () => {
  const HR = { username: 'hr1', name: 'HR Hợp Đồng', dept: 'Nhân Sự', perms: { hrContractManage: true }, active: true, totpEnabled: true };
  const CONTRACTS = [
    { id: 201, code: 'HD-2026-0099', employeeCode: 'NV9999', contractType: 'INDEFINITE', status: 'ACTIVE', startDate: '2026-03-15', endDate: '2027-03-14' },
    // HD-2026-0100 (TERMINATED, 12/2026): phát hiện từ review độc lập — c.terminationDate (set bằng
    // todayISO() ở lib/laborContract.js) bị bỏ sót trong đợt rà soát đầu, hiện thẳng ISO thô ở modal
    // chi tiết "Lý do chấm dứt". Đã vá cùng khuôn formatDateVN() — kịch bản dưới xác nhận đúng.
    { id: 202, code: 'HD-2026-0100', employeeCode: 'NV9998', contractType: 'INDEFINITE', status: 'TERMINATED', startDate: '2025-01-01', endDate: '', terminationReason: 'Xin nghỉ việc', terminationDate: '2026-06-20' }
  ];
  const LABOR_CONTRACT_TYPES = [{ id: 'INDEFINITE', label: 'Không xác định thời hạn', order: 1 }];
  const state = createMockState({ users: [HR], laborContracts: CONTRACTS, laborContractTypes: LABOR_CONTRACT_TYPES });

  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const jsErrors = [];
  page.on('pageerror', (err) => jsErrors.push('[pageerror] ' + (err && err.stack || String(err))));

  let passed = 0, failed = 0;
  function check(name, cond, detail) {
    if (cond) { passed++; console.log('PASS: ' + name); }
    else { failed++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
  }

  try {
    await page.evaluate(async (u) => { window.__resetCapture && window.__resetCapture(); await proceedAfterAuth(u); }, HR);
    await page.evaluate(async () => { await switchTab('hrContract'); });
    await page.waitForTimeout(300);

    const rowText = await page.$$eval('#hrcTableBody tr', (trs) => trs.map((tr) => Array.from(tr.children).map((td) => td.textContent.trim())));
    check('Bảng "Hợp Đồng Lao Động" (module-hopdonglaodong.js): Ngày hiệu lực/hết hạn hiện dd/mm/yyyy (KHÔNG còn "2026-03-15" thô)',
      rowText.length === 2 && rowText.some((r) => r.some((c) => c.includes('15/03/2026'))) && rowText.some((r) => r.some((c) => c.includes('14/03/2027'))), rowText);

    // Mở modal chi tiết TRỰC TIẾP qua openHrContractDetailModal() (async) — KHÔNG dùng page.click() ở
    // đây: click xuyên qua lớp overlay của modal TRƯỚC đó (chưa đóng) khiến Playwright chờ actionability
    // treo (xác nhận bằng debug riêng — gọi thẳng hàm, có await đầy đủ, không hề treo). Đây là vấn đề của
    // CÁCH TEST, không phải lỗi app — mirror đúng cách tests/demo-labor-contract.js đã gọi.
    await page.evaluate((id) => openHrContractDetailModal(id), 201); // hợp đồng ACTIVE (id=201)
    // CHỈ xét 2 dòng tóm tắt "Ngày hiệu lực:"/"Ngày hết hạn:" (read-only) — KHÔNG xét toàn bộ modal, vì
    // ACTIVE còn có khối "✏️ Sửa Thông Tin Hợp Đồng" với <input type="date" value="..."> ĐÚNG RA phải
    // giữ ISO thô (ô chọn ngày của trình duyệt bắt buộc chuẩn yyyy-mm-dd, KHÔNG phải lỗi).
    const summaryLines = await page.evaluate(() => Array.from(document.querySelectorAll('#hrcDetailBody > div > div')).map((d) => d.textContent.trim()).filter((t) => t.startsWith('Ngày hiệu lực') || t.startsWith('Ngày hết hạn')));
    check('Modal chi tiết hợp đồng (ACTIVE): 2 dòng tóm tắt "Ngày hiệu lực:"/"Ngày hết hạn:" đúng dd/mm/yyyy (ô "Sửa Thông Tin" bên dưới vẫn giữ ISO cho input[type=date], không tính vào đây)',
      summaryLines.some((t) => t.includes('15/03/2026')) && summaryLines.some((t) => t.includes('14/03/2027')), summaryLines);

    // Mở modal chi tiết hợp đồng TERMINATED (id=202) -> "Lý do chấm dứt: ... (dd/mm/yyyy)" (phát hiện từ
    // review độc lập — c.terminationDate từng bị bỏ sót, xem fixture HD-2026-0100 ở trên).
    await page.evaluate((id) => openHrContractDetailModal(id), 202);
    const terminationBodyHasFormatted = await page.evaluate(() => document.getElementById('hrcDetailBody').innerHTML.includes('20/06/2026'));
    const terminationBodyHasRawIso = await page.evaluate(() => document.getElementById('hrcDetailBody').innerHTML.includes('2026-06-20'));
    check('Modal chi tiết hợp đồng TERMINATED: "Lý do chấm dứt" hiện đúng terminationDate dd/mm/yyyy (KHÔNG còn ISO thô — lỗ hổng phát hiện từ review độc lập)',
      terminationBodyHasFormatted && !terminationBodyHasRawIso, { terminationBodyHasFormatted, terminationBodyHasRawIso });

    // ===== module-congviec.js — newDeadline (gia hạn công việc), 2 chỗ phát hiện từ review độc lập =====
    await page.evaluate(() => {
      DB.tasks = [{
        id: 301, title: 'Kiểm kê kho tháng 12', creator: 'hr1', assignedBy: 'hr1', assignedTo: ['nv1'],
        deadline: '2026-11-01', status: 'DOING', subtasks: [],
        pendingExtension: { requestedBy: 'nv1', requestedByName: 'Nhân Viên Kho', requestedAt: '08:00:00 25/11/2026', newDeadline: '2026-12-25', reason: 'Dịch bệnh ảnh hưởng tiến độ' }
      }];
    });
    await page.evaluate(async () => { await switchTab('congviec'); });
    await page.waitForTimeout(200);

    await page.evaluate((id) => openExtensionApproveModal(id), 301);
    const extApproveHasFormatted = await page.evaluate(() => document.getElementById('extApproveInfo').innerHTML.includes('25/12/2026'));
    const extApproveHasRawIso = await page.evaluate(() => document.getElementById('extApproveInfo').innerHTML.includes('2026-12-25'));
    check('Modal "Duyệt yêu cầu gia hạn": newDeadline hiện đúng dd/mm/yyyy (KHÔNG còn ISO thô — lỗ hổng phát hiện từ review độc lập)',
      extApproveHasFormatted && !extApproveHasRawIso, { extApproveHasFormatted, extApproveHasRawIso });
    await page.evaluate(() => closeExtensionApproveModal());

    await page.evaluate((id) => openTaskDetailModal(id), 301);
    await page.waitForTimeout(100);
    const taskDetailHasFormatted = await page.evaluate(() => document.body.innerHTML.includes('25/12/2026'));
    const taskDetailHasRawIso = await page.evaluate(() => document.body.innerHTML.includes('2026-12-25'));
    check('Modal chi tiết công việc: badge "Đang chờ duyệt gia hạn tới ..." hiện đúng dd/mm/yyyy (KHÔNG còn ISO thô — lỗ hổng phát hiện từ review độc lập)',
      taskDetailHasFormatted && !taskDetailHasRawIso, { taskDetailHasFormatted, taskDetailHasRawIso });

    check('KHÔNG có lỗi JS thật (pageerror) nào xảy ra', jsErrors.length === 0, jsErrors);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
})().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exitCode = 1; });
