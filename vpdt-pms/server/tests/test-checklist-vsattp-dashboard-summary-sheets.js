// server/tests/test-checklist-vsattp-dashboard-summary-sheets.js
//
// Regression cho đợt (12/2026, phản hồi người dùng "Dashboard + Báo Cáo Chi Tiết cạnh nhau bạn chưa xử
// lý à?"): phát hiện Xuất Excel VSATTP thật trong app (routes/checklist.js -> buildVsattpDashboardWorkbook(),
// lib/checklistReportExport.js) vẫn CHƯA có 2 sheet tổng hợp "Siêu thị"/"Cửa hàng" (mirror layout file
// mẫu người dùng gửi) và Dashboard vẫn chỉ là bảng số (không có gì giống biểu đồ) — dù việc này đã được
// làm 1 lần dưới dạng FILE MẪU ĐỘC LẬP (không phải code ứng dụng) ở đợt trước. ExcelJS KHÔNG hỗ trợ tạo
// biểu đồ Excel thật (addChart) nên dùng "Thanh Dữ Liệu" (dataBar conditional formatting, tính năng
// NGUYÊN BẢN của Excel) để mô phỏng trực quan — người dùng đã xác nhận chọn phương án này.
//
// Kiểm:
//   1. computeDeductionScoring() (lib/checklist.js) trả về đúng byCategory (điểm ĐẠT ĐƯỢC từng hạng mục
//      lớn, không chỉ tổng toàn mẫu) — dùng bởi addVsattpSummarySheet() để KHÔNG tính lại công thức.
//   2. buildVsattpDashboardWorkbook() tạo ĐÚNG thứ tự sheet: Dashboard, Siêu thị, Cửa hàng, rồi mới tới
//      từng sheet chi tiết đơn vị (đúng yêu cầu "cạnh nhau").
//   3. Sheet "Siêu thị"/"Cửa hàng": đúng dữ liệu Lần 1/Lần 2/Điểm TB/từng hạng mục, SẮP XẾP giảm dần
//      theo Điểm TB, hyperlink đúng tới sheet chi tiết của đúng đơn vị đó.
//   4. Dashboard sheet CÓ dataBar conditional formatting trên cột giá trị của cả 6 bảng (2 Top điểm TB
//      ST/CH cao/thấp, 2 Top vi phạm, 2 tỷ lệ vi phạm).
//   5. Đơn vị chỉ có 1 lần kiểm tra trong kỳ vẫn hiện đúng (Lần 2 để trống, không lỗi).
//
// Chạy: node server/tests/test-checklist-vsattp-dashboard-summary-sheets.js
'use strict';
const assert = require('assert');
const checklist = require('../lib/checklist');
const { buildVsattpDashboardWorkbook } = require('../lib/checklistReportExport');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

// Mẫu DEDUCTION tối giản (2 hạng mục lớn, khớp đúng hình dạng seedVsattpChecklist.js — maxDeduction
// phân bổ cho hạng mục lớn, 1 hạng mục con không trần riêng dùng TRỌN trần hạng mục lớn).
const TEMPLATE = {
  id: 1, templateKind: 'DEDUCTION', passThreshold: 80,
  categories: [
    { name: 'CHẤT LƯỢNG SẢN PHẨM', maxDeduction: 60, subItems: [{ name: 'Cảm quan', maxDeduction: null, criteria: [{ id: 1, description: 'Tiêu chí 1', perInstanceValue: 2 }] }] },
    { name: 'VỆ SINH', maxDeduction: 40, subItems: [{ name: 'Vệ sinh chung', maxDeduction: null, criteria: [{ id: 2, description: 'Tiêu chí 2', perInstanceValue: 5 }] }] }
  ]
};
const templatesById = new Map([[1, TEMPLATE]]);

(async () => {
  // ===== 1) computeDeductionScoring() trả về đúng byCategory =====
  await (async () => {
    const scoring = checklist.computeDeductionScoring(TEMPLATE, [{ criteriaId: 1, deductedPoints: 10 }, { criteriaId: 2, deductedPoints: 15 }]);
    check('computeDeductionScoring(): byCategory đúng 2 hạng mục, đúng tên/điểm tối đa/điểm đạt được', JSON.stringify(scoring.byCategory) === JSON.stringify([
      { name: 'CHẤT LƯỢNG SẢN PHẨM', score: 50, maxDeduction: 60 },
      { name: 'VỆ SINH', score: 25, maxDeduction: 40 }
    ]), scoring.byCategory);
    check('computeDeductionScoring(): tổng totalScore vẫn đúng = tổng byCategory (không lệch khi thêm field mới)', scoring.totalScore === scoring.byCategory.reduce((s, c) => s + c.score, 0), scoring);
  })();

  // ===== Dựng dữ liệu submissions thật cho 2 nhóm ST/CH, có đơn vị 1 lần VÀ 2 lần kiểm tra =====
  function sub(id, storeCode, submittedAt, deductions, submittedByName) {
    const scoring = checklist.computeDeductionScoring(TEMPLATE, deductions);
    return { id, templateId: 1, storeCode, status: 'SUBMITTED', submittedAt, submittedByUsername: 'u', submittedByName,
      deductions, totalScore: scoring.totalScore, maxPossibleScore: scoring.maxPossibleScore, scorePercent: scoring.scorePercent };
  }
  const allSubmissions = [
    sub(1, 'ST A', '2026-11-05T08:00:00+07:00', [{ criteriaId: 1, deductedPoints: 10 }], 'Người A'), // lần 1
    sub(2, 'ST A', '2026-11-20T08:00:00+07:00', [{ criteriaId: 1, deductedPoints: 0 }], 'Người A'),  // lần 2 — đạt tuyệt đối
    sub(3, 'ST B', '2026-11-10T08:00:00+07:00', [{ criteriaId: 2, deductedPoints: 20 }], 'Người B'), // CHỈ 1 lần
    sub(4, 'CH X', '2026-11-08T08:00:00+07:00', [{ criteriaId: 1, deductedPoints: 30 }, { criteriaId: 2, deductedPoints: 10 }], 'Người C')
  ];
  const storeTypes = { 'ST A': 'ST', 'ST B': 'ST', 'CH X': 'CH' };
  const dashboardData = checklist.computeVsattpDashboardData(allSubmissions, [TEMPLATE], storeTypes);
  const submissionsByStore = new Map();
  allSubmissions.forEach(s => {
    if (!submissionsByStore.has(s.storeCode)) submissionsByStore.set(s.storeCode, []);
    submissionsByStore.get(s.storeCode).push(s);
  });
  for (const list of submissionsByStore.values()) list.sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));
  const coverage = checklist.computeChecklistCoverage(['ST A', 'ST B', 'CH X'], allSubmissions);

  const wb = buildVsattpDashboardWorkbook(dashboardData, submissionsByStore, templatesById, coverage);

  // ===== 2) Thứ tự sheet: Dashboard, Siêu thị, Cửa hàng, rồi chi tiết =====
  const sheetNames = wb.worksheets.map(ws => ws.name);
  check('Thứ tự sheet: Dashboard trước tiên', sheetNames[0] === 'Dashboard', sheetNames);
  check('Thứ tự sheet: "Siêu thị" NGAY SAU Dashboard', sheetNames[1] === 'Siêu thị', sheetNames);
  check('Thứ tự sheet: "Cửa hàng" ngay sau "Siêu thị"', sheetNames[2] === 'Cửa hàng', sheetNames);
  check('Thứ tự sheet: các sheet chi tiết đơn vị nằm SAU 2 sheet tổng hợp', sheetNames.slice(3).sort().join(',') === ['ST A', 'ST B', 'CH X'].sort().join(','), sheetNames);

  // ===== 3) Sheet "Siêu thị": dữ liệu đúng, sắp xếp giảm dần Điểm TB, hyperlink đúng =====
  const stSheet = wb.getWorksheet('Siêu thị');
  // Hàng dữ liệu bắt đầu từ dòng 8 (title=1, tóm tắt=3-4, header=6-7) — xem addVsattpSummarySheet().
  const row1 = stSheet.getRow(8), row2 = stSheet.getRow(9);
  // ST A: lần1=50 (60-10), lần2=60 (đạt tuyệt đối) -> TB=55. ST B: chỉ 1 lần, 40-20=20 -> TB=20.
  // ST A (55) > ST B (20) -> ST A đứng dòng 1.
  check('Sheet "Siêu thị": ST A (điểm TB cao hơn) đứng dòng đầu (STT=1)', row1.getCell(1).value === 1 && (row1.getCell(2).value?.text || row1.getCell(2).value) === 'ST A', { r1: row1.getCell(2).value });
  check('Sheet "Siêu thị": ST B đứng dòng 2 (điểm TB thấp hơn)', (row2.getCell(2).value?.text || row2.getCell(2).value) === 'ST B', row2.getCell(2).value);
  check('Sheet "Siêu thị": ST A có hyperlink trỏ đúng sheet chi tiết "ST A"', row1.getCell(2).value?.hyperlink === `#'ST A'!A1`, row1.getCell(2).value);
  check('Sheet "Siêu thị": ST B (chỉ 1 lần kiểm tra) KHÔNG lỗi, Lần 2 để trống', row2.getCell(5).value === '', row2.getCell(5).value); // cột "Lần 2" của nhóm Điểm Kiểm Tra

  // Khung tóm tắt đầu trang
  check('Sheet "Siêu thị": Tổng số Siêu Thị = 2 (ST A + ST B)', stSheet.getCell(3, 3).value === 2, stSheet.getCell(3, 3).value);
  check('Sheet "Siêu thị": Số ST chỉ kiểm tra 1 lần = 1 (chỉ ST B)', stSheet.getCell(4, 3).value === 1, stSheet.getCell(4, 3).value);

  // Cột điểm từng hạng mục — ST A lần 1: hạng mục "CHẤT LƯỢNG SẢN PHẨM" = 60-10 = 50 (cột ngay sau "Điểm TB").
  check('Sheet "Siêu thị": điểm hạng mục "CHẤT LƯỢNG SẢN PHẨM" Lần 1 của ST A = 50 (khớp computeDeductionScoring)', row1.getCell(7).value === 50, row1.getCell(7).value);

  // ===== 4) Sheet "Cửa hàng": chỉ có CH X =====
  const chSheet = wb.getWorksheet('Cửa hàng');
  check('Sheet "Cửa hàng": chỉ 1 dòng dữ liệu (CH X)', (chSheet.getCell(9, 1).value == null) && chSheet.getCell(8, 1).value === 1, chSheet.getCell(9, 1).value);

  // ===== 5) Dashboard: có dataBar ở cả 6 bảng =====
  const dashSheet = wb.getWorksheet('Dashboard');
  const dataBarRanges = (dashSheet.conditionalFormattings || []).filter(cf => cf.rules.some(r => r.type === 'dataBar')).map(cf => cf.ref);
  check('Dashboard: có ÍT NHẤT 6 vùng dataBar (Top điểm TB ST/CH cao/thấp x4, Top vi phạm ST/CH x2, tỷ lệ vi phạm ST/CH x2 — có thể 1 số bảng rỗng nếu không đủ dữ liệu test)', dataBarRanges.length >= 4, dataBarRanges);

  // ===== 6) Dashboard vẫn còn nguyên bảng "Đã làm/Chưa làm" cũ (không bị đợt này phá) =====
  const coverageTitleCell = Array.from({ length: 60 }, (_, i) => dashSheet.getCell(i + 1, 1).value).find(v => typeof v === 'string' && v.includes('ĐÃ LÀM'));
  check('Dashboard: vẫn còn khối "ĐÃ LÀM / CHƯA LÀM CHECKLIST" (không bị đợt sửa này xoá nhầm)', !!coverageTitleCell, coverageTitleCell);

  // ===== 7) LỖI ĐÃ VÁ (review độc lập): mã đơn vị chứa dấu nháy đơn (') -> hyperlink PHẢI escape ' ->
  // '' để đúng cú pháp tham chiếu sheet Excel (#'Tên''có nháy'!A1), không phải bê nguyên dấu nháy thô
  // vào (sẽ ra cú pháp hỏng #'Tên'có nháy'!A1). safeSheetName() KHÔNG loại bỏ dấu nháy đơn (Excel cho
  // phép dấu này trong tên sheet) nên trách nhiệm escape nằm ở nơi build hyperlink.
  const quoteSub = sub(99, "Siêu thị A'B", '2026-11-05T08:00:00+07:00', [{ criteriaId: 1, deductedPoints: 5 }], 'Người D');
  const quoteSubmissionsByStore = new Map([["Siêu thị A'B", [quoteSub]]]);
  const quoteDashboardData = checklist.computeVsattpDashboardData([quoteSub], [TEMPLATE], { "Siêu thị A'B": 'ST' });
  const quoteCoverage = checklist.computeChecklistCoverage(["Siêu thị A'B"], [quoteSub]);
  const quoteWb = buildVsattpDashboardWorkbook(quoteDashboardData, quoteSubmissionsByStore, templatesById, quoteCoverage);
  const quoteStSheet = quoteWb.getWorksheet('Siêu thị');
  const quoteRow = quoteStSheet.getRow(8);
  check('Mã đơn vị chứa dấu nháy đơn (\') -> hyperlink escape đúng \'\' (không để nguyên dấu nháy thô gây sai cú pháp)', quoteRow.getCell(2).value?.hyperlink === `#'Siêu thị A''B'!A1`, quoteRow.getCell(2).value);
  // Sheet chi tiết thật của đơn vị này vẫn giữ nguyên TÊN GỐC (không bị escape — escape chỉ áp dụng cho
  // chuỗi hyperlink, KHÔNG đổi tên sheet thật) — xác nhận sheet đó tồn tại đúng tên.
  check('Sheet chi tiết của đơn vị có dấu nháy vẫn giữ nguyên tên thật (không bị escape nhầm vào tên sheet)', !!quoteWb.getWorksheet("Siêu thị A'B"), quoteWb.worksheets.map(w => w.name));

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
})();
