// server/tests/test-date-format-dmy.js — Playwright THẬT, kiểm tra hiển thị ngày dạng dd/mm/yyyy
// (12/2026, theo yêu cầu người dùng — ảnh chụp "📋 Danh Sách Quy Trình" Onboarding/Offboarding hiện
// "2026-12-01" thô thay vì dd/mm/yyyy quen thuộc như các module khác). Dùng hạ tầng harness thật
// (_harness-contract.js, Chromium thật + public/index.html/js/*.js thật).
//
// Phạm vi: formatDateVN() dùng chung (core.js) + "📋 Danh Sách Quy Trình" Onboarding/Offboarding
// (module-hrlifecycle.js: bảng danh sách/"Xem" chi tiết/"Việc Của Tôi"/Xuất Excel — ĐÚNG màn người dùng
// báo lỗi kèm ảnh chụp). Spot-check 2 module khác (Hợp Đồng Lao Động, Công Việc) nằm ở file riêng
// tests/test-date-format-dmy-spotcheck.js (dùng testHarness.js, không phải _harness-contract.js — tab
// "hrContract"/"congviec" không tải được qua hạ tầng eager-preload của _harness-contract.js trong môi
// trường sandbox này, không liên quan gì tới bản vá). KHÔNG kiểm tra lại toàn bộ 18 module đã sửa (mang
// tính cơ học, cùng 1 khuôn formatDateVN() đã có sẵn từ trước ở module-baocaodinhky-nhap.js/
// lib/employeeProfileImport.js — xem chú thích tại core.js::formatDateVN()).
//
// Chạy: node server/tests/test-date-format-dmy.js
'use strict';

const { startHarness } = require('./_harness-contract');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.error(`  ❌ ${name}` + (detail !== undefined ? `\n      ${JSON.stringify(detail)}` : '')); }
}

async function main() {
  const h = await startHarness();
  const { page, loginAs } = h;
  try {
    // hrContractManage (12/2026): canAccessHrContractModule() ở core.js đòi hỏi ĐÚNG quyền này, KHÔNG
    // bypass qua perms.admin (cùng tinh thần chặn admin thường khỏi dữ liệu Lương/Hợp Đồng nhạy cảm đã
    // thấy ở canReadEmployeeDirectory()) — cần thêm riêng để spot-check module Hợp Đồng Lao Động.
    const ADMIN = { username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true, hrContractManage: true }, active: true };
    await page.evaluate((u) => {
      const idx = DB.users.findIndex((x) => x.username === u.username);
      if (idx >= 0) DB.users[idx] = u; else DB.users.push(u);
    }, ADMIN);
    await loginAs('admin');

    // ===== 1. formatDateVN() (core.js) — unit behavior trực tiếp trong browser thật =====
    const unitResults = await page.evaluate(() => ({
      isoDate: formatDateVN('2026-12-01'),
      isoDateSingleDigitSafe: formatDateVN('2026-01-05'),
      empty: formatDateVN(''),
      nullish: formatDateVN(null),
      undef: formatDateVN(undefined),
      alreadyDmy: formatDateVN('01/12/2026'),
      freeText: formatDateVN('Vô thời hạn'),
      datetimeVN: formatDateVN('13:20:32 20/11/2026'),
      typeofFn: typeof formatDateVN
    }));
    check('formatDateVN(): hàm tồn tại global (core.js luôn tải)', unitResults.typeofFn === 'function');
    check('formatDateVN("2026-12-01") -> "01/12/2026"', unitResults.isoDate === '01/12/2026', unitResults.isoDate);
    check('formatDateVN("2026-01-05") -> "05/01/2026" (không lẫn lộn ngày/tháng)', unitResults.isoDateSingleDigitSafe === '05/01/2026', unitResults.isoDateSingleDigitSafe);
    check('formatDateVN("") -> "" (rỗng)', unitResults.empty === '');
    check('formatDateVN(null) -> "" (không lỗi)', unitResults.nullish === '');
    check('formatDateVN(undefined) -> "" (không lỗi)', unitResults.undef === '');
    check('formatDateVN("01/12/2026") -> giữ nguyên (đã đúng định dạng, không parse mù)', unitResults.alreadyDmy === '01/12/2026');
    check('formatDateVN("Vô thời hạn") -> giữ nguyên (chuỗi tự do, không phải ISO)', unitResults.freeText === 'Vô thời hạn');
    check('formatDateVN(chuỗi datetime "hh:mm:ss dd/mm/yyyy") -> giữ nguyên (KHÔNG khớp mẫu ISO date thuần)', unitResults.datetimeVN === '13:20:32 20/11/2026');

    // ===== 2. "📋 Danh Sách Quy Trình" (module-hrlifecycle.js) — đúng kịch bản người dùng báo lỗi =====
    await page.evaluate(() => {
      DB.hrProcesses = [
        {
          id: 101, processType: 'OFFBOARDING', employeeUsername: 'bl3604', fullName: 'Vũ Quý Dương',
          employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên Bán hàng', employeePosType: 'STORE',
          stage: 'NOTICE', targetEndDate: '2026-12-01', status: 'IN_PROGRESS',
          tasks: [
            { taskId: 't1', taskName: 'Bàn giao tài sản', stage: 'HANDOVER', department: 'ADMIN', status: 'PENDING', dueDate: '2026-11-20', isRequired: true },
            { taskId: 't2', taskName: 'Phỏng vấn thôi việc', stage: 'EXIT_INTERVIEW', department: 'HR', status: 'PENDING', dueDate: '2026-11-25', assignedToUsername: 'admin', isRequired: false }
          ]
        }
      ];
    });
    await page.evaluate(() => switchTab('hrLifecycle'));
    await page.evaluate(() => setHrLifecycleView('LIST'));
    await page.waitForSelector('#hrpListContainer', { timeout: 5000 });
    await page.waitForTimeout(150);

    const listCellText = await page.evaluate(() => {
      const rows = document.querySelectorAll('#hrpListContainer tbody tr');
      return rows.length ? rows[0].children[6].textContent.trim() : null; // cột "Dự Kiến Hết Thử Việc / Nghỉ Việc"
    });
    check('Bảng "Danh Sách Quy Trình": cột "Dự Kiến Hết Thử Việc" hiện "01/12/2026" (KHÔNG còn "2026-12-01" thô)', listCellText === '01/12/2026', listCellText);

    // Mở "Xem" chi tiết -> bảng công việc (task) cột "Ngày Dự Kiến"/dueDate phải cũng đúng định dạng.
    await page.evaluate(() => openHrProcessDetail(101));
    await page.waitForTimeout(100);
    const taskDueDates = await page.evaluate(() => Array.from(document.querySelectorAll('#hrpDetailModal table tbody tr')).map(tr => tr.children[3]?.textContent.trim()));
    check('Modal "Xem" chi tiết: cột dueDate của TỪNG công việc đều đúng dd/mm/yyyy', taskDueDates.includes('20/11/2026') && taskDueDates.includes('25/11/2026'), taskDueDates);
    await page.evaluate(() => closeHrProcessDetail());

    // "✅ Việc Của Tôi" (task giao cho admin — t2 ở trên) -> "Hạn: dd/mm/yyyy". Khoá view ĐÚNG là
    // 'MYTASKS' (không gạch dưới) — xem setHrLifecycleView() ở module-hrlifecycle.js.
    await page.evaluate(() => setHrLifecycleView('MYTASKS'));
    await page.waitForTimeout(150);
    const myTaskHanText = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll('#hrpMyTasksContainer *')).find(e => e.children.length === 0 && e.textContent && e.textContent.trim().startsWith('Hạn: '));
      return el ? el.textContent.trim() : null;
    });
    check('"✅ Việc Của Tôi": "Hạn: dd/mm/yyyy" đúng định dạng', myTaskHanText === 'Hạn: 25/11/2026', myTaskHanText);

    // "📊 Xuất Excel" -> cột startDate/targetEndDate/actualEndDate trong data xuất phải đã quy đổi dd/mm/yyyy
    // (không phải việc kiểm tra file .xlsx thật, chỉ xác nhận ĐÚNG dữ liệu truyền vào downloadXlsxFromServer()).
    await page.evaluate(() => setHrLifecycleView('LIST'));
    await page.waitForTimeout(100);
    const exportCaptured = await page.evaluate(() => {
      const originalFn = window.downloadXlsxFromServer;
      let captured = null;
      window.downloadXlsxFromServer = (fileName, sheetName, columns, rows) => { captured = { rows }; };
      exportHrProcessExcel();
      window.downloadXlsxFromServer = originalFn;
      return captured;
    });
    check('"📊 Xuất Excel": cột targetEndDate trong file xuất đúng dd/mm/yyyy', exportCaptured?.rows?.[0]?.targetEndDate === '01/12/2026', exportCaptured);

    check('KHÔNG có lỗi JS thật (pageerror) nào xảy ra suốt kịch bản', h.jsExceptions.length === 0, h.jsExceptions);
  } finally {
    await h.stop();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exitCode = 1; });
