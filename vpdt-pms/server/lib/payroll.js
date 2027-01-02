// lib/payroll.js — Module Lương (Payroll), tab "Lương" trong module Nhân Sự — điểm hội tụ dữ liệu từ
// laborContracts/attendanceRecords/employeeProfiles (giảm trừ gia cảnh) đã xây ở các đợt trước.
//
// ĐIỀU CHỈNH so với tài liệu gốc (thiết kế cho SQL Server chuẩn hoá dbo.PayrollPeriods/dbo.Payslips/
// dbo.PayslipDetails/dbo.PayrollComponents với FK/IDENTITY) cho khớp kiến trúc JSON-blob của app này:
//   1. payrollPeriods + payslips là 2 collection RIÊNG trong dbo.Records (MIGRATED_COLLECTIONS, khoá
//      optimistic theo từng bản ghi) — cùng khuôn tách reportPeriods/reportEntries: period là "sổ cái"
//      (trạng thái/duyệt/tổng số), mỗi payslip là 1 bản ghi độc lập (periodId+employeeCode) để: (a) rà
//      soát/điều chỉnh 1 payslip không phải khoá cả mảng lớn, (b) endpoint tự xem "của tôi" chỉ cần tra
//      theo periodId+employeeCode, không phải tải cả object period nặng.
//   2. KHÔNG dựng bảng PayrollComponents cấu hình được (Mục 4 tài liệu gốc đề xuất danh mục hoàn toàn
//      config-driven) — CHƯA có form lương mẫu thật để biết chính xác danh mục cần những gì (tài liệu tự
//      nêu ở Mục 13), dựng catalog admin CRUD đầy đủ lúc này là suy đoán cấu trúc dữ liệu cho danh mục
//      chưa biết. Thay vào đó: PAYROLL_COMPONENTS dưới đây là danh mục THAM KHẢO cố định (đúng 17 mã ở
//      Mục 4 tài liệu gốc) — khi có form thật chỉ cần sửa file này (thêm/đổi mã), không đụng schema.
//   3. CHỈ tự động tính các dòng có NGUỒN DỮ LIỆU THẬT trong hệ thống: BASIC_SALARY (LaborContracts),
//      OT_150/200/300 (AttendanceRecords RecordType='OVERTIME'), UNPAID_LEAVE_DEDUCT (RecordType=
//      'LEAVE_UNPAID'/'LEAVE_PERSONAL'), SOCIAL_INSURANCE/HEALTH_INSURANCE/UNEMPLOYMENT_INSURANCE/
//      PERSONAL_INCOME_TAX (theo % / biểu thuế cấu hình ở payrollRateConfig). Các dòng còn lại (phụ cấp
//      ăn trưa/điện thoại/chức vụ/ca đêm/ngày lễ, KPI_BONUS, thưởng khác, tạm ứng, phạt) là dòng NHẬP TAY
//      kế toán tự thêm lúc rà soát (Mục 3 bước [3] tài liệu gốc) — vì: (a) hệ thống CHƯA có bảng
//      KpiEvaluations điểm số thật (chỉ có kpiFlow cấu hình AI đánh giá ai, xem lib/orgChart.js) nên
//      không có công thức thật để tự tính KPI_BONUS; (b) AttendanceRecords chưa gắn cờ ca đêm vào từng
//      bản ghi (isNightShift chỉ có ở ShiftTemplates, chưa propagate xuống record — xem lib/attendance.js)
//      nên không tự tính chính xác ALLOWANCE_NIGHT_SHIFT được; (c) phụ cấp ăn trưa/điện thoại/chức vụ
//      hoàn toàn phụ thuộc chính sách công ty chưa xác nhận (Mục 13). Đây KHÔNG phải bỏ sót — là quyết
//      định phạm vi có chủ đích, tránh tự bịa công thức cho phần chưa có dữ liệu nguồn thật.
//   4. % BHXH/BHYT/BHTN, biểu thuế TNCN lũy tiến, giảm trừ bản thân/người phụ thuộc, trần lương đóng BHXH,
//      số ngày công chuẩn HO/Siêu thị — TOÀN BỘ là CẤU HÌNH admin sửa được (payrollRateConfig, xem
//      routes/payroll.js + admin UI "Cấu Hình Lương"), KHÔNG hardcode trong code tính — seed mặc định
//      theo đúng số liệu THAM KHẢO nêu ở Mục 4/5/13 tài liệu gốc (BHXH 8%/BHYT 1.5%/BHTN 1%, giảm trừ bản
//      thân 11.000.000đ/người phụ thuộc 4.400.000đ, biểu thuế 7 bậc theo Luật Thuế TNCN hiện hành — các
//      con số luật định này ổn định nhiều năm, rủi ro sai thấp hơn %BHXH/trần đóng BH vốn điều chỉnh theo
//      lương tối thiểu vùng từng thời kỳ) — riêng TRẦN ĐÓNG BHXH cố tình để mặc định RẤT LỚN (coi như
//      không giới hạn) thay vì đoán 1 con số cụ thể có thể sai, kèm cảnh báo admin PHẢI cấu hình đúng
//      trước khi chạy lương thật (xem banner ở admin UI).
//   5. Lương đóng BHXH lấy ĐÚNG BaseSalary hợp đồng đang ACTIVE (findActiveContractByEmployeeCode() —
//      lib/laborContract.js đã có sẵn) — KHÔNG hỗ trợ tách Gross/Net theo từng nhân viên ở v1 (Mục 13 —
//      "công ty có tách Gross/Net không" là câu hỏi CHƯA có câu trả lời, mặc định tính theo mô hình Gross
//      phổ biến nhất: nhân viên tự chịu BHXH/BHYT/BHTN/thuế TNCN trừ vào lương, không phải công ty đóng
//      thay) — nếu công ty áp dụng Net, HR chỉnh tay dòng thuế/BH = 0 và tự điền phụ cấp bù thuế qua dòng
//      nhập tay lúc rà soát, chờ xác nhận chính sách thật để làm tự động sau.
'use strict';

const esign = require('./esign');
const { HttpError } = require('./httpErrors');
const { findActiveContractByEmployeeCode, findContractsByEmployeeCode, salaryForPeriod } = require('./laborContract');
const attendance = require('./attendance');
const { dependentsIn } = require('./hrMovement');
const overtime = require('./overtime');
const allowance = require('./payrollAllowance');
const { resolveWorkModelForEmployeeCode, findCompletedOffboardingForProfile } = attendance;

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

// Parse ngược chuỗi "HH:MM:SS D/M/YYYY" do nowVN() sinh ra — bản sao độc lập của parseVNDateTime() ở
// lib/recordActions.js (LƯU Ý BẢO TRÌ: sửa 1 bên phải sửa cả 2 bên, cùng lý do lib/ không dùng chung
// code với nhau — xem chú thích gốc ở lib/recordActions.js). Dùng để tra history[].time của hợp đồng.
function parseVNDateTime(str) {
  if (!str || typeof str !== 'string') return null;
  const parts = str.trim().split(' ');
  if (parts.length !== 2) return null;
  const [timePart, datePart] = parts;
  const timeBits = timePart.split(':').map(Number);
  const dateBits = datePart.split('/').map(Number);
  if (dateBits.length !== 3 || dateBits.some(isNaN)) return null;
  const [h, mi, s] = timeBits;
  const [d, mo, y] = dateBits;
  const dt = new Date(y, mo - 1, d, h || 0, mi || 0, s || 0);
  return isNaN(dt.getTime()) ? null : dt;
}

const PERIOD_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'FINALIZED', 'PUBLISHED'];

// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): kỳ lương đã Chốt/Công bố TRƯỚC ĐÂY
// chỉ được kiểm ở ĐÚNG 1 đường ghi attendanceRecords — API máy chấm công vật lý (routes/attendanceClockPunch.js,
// hàm findLockedPayrollPeriodForDate() cũ trùng lặp y hệt ở đó) — 3 đường ghi/sửa attendanceRecords KHÁC
// trong chính app (duyệt đơn nghỉ ghi LEAVE_*/tạo công tay/sửa tay 1 bản ghi — xem routes/records.js +
// lib/createValidation.js) hoàn toàn KHÔNG kiểm, vẫn sửa được dữ liệu công của kỳ lương đã khoá dù payslip
// đã chốt/công bố không tự tính lại theo dữ liệu mới. Factor ra hàm DÙNG CHUNG duy nhất ở đây — mọi nơi
// ghi/sửa attendanceRecords đều phải gọi hàm này trước khi ghi.
const LOCKED_PAYROLL_STATUSES = new Set(['FINALIZED', 'PUBLISHED']);
function findLockedPayrollPeriodForDate(periods, workDate) {
  const [y, m] = String(workDate || '').split('-').map(Number);
  if (!y || !m) return null;
  return (periods || []).find(p => Number(p.periodYear) === y && Number(p.periodMonth) === m && LOCKED_PAYROLL_STATUSES.has(p.status)) || null;
}
// Biến thể cho 1 KHOẢNG ngày (VD toàn bộ khoảng fromDate–toDate của 1 đơn nghỉ phép, có thể vắt qua nhiều
// tháng) — trả về kỳ lương đã khoá ĐẦU TIÊN gặp phải (đủ để chặn — nơi gọi không cần biết ĐỦ danh sách).
function findLockedPayrollPeriodInRange(periods, fromDate, toDate, statuses = LOCKED_PAYROLL_STATUSES) {
  const from = String(fromDate || '').slice(0, 10);
  const to = String(toDate || fromDate || '').slice(0, 10);
  if (!from) return null;
  let [y, m] = from.split('-').map(Number);
  const [toY, toM] = to.split('-').map(Number);
  if (!y || !m) return null;
  // Duyệt theo THÁNG (không theo từng ngày) — đủ và rẻ hơn nhiều so với listDatesInRange() cho khoảng dài.
  for (let guard = 0; guard < 36; guard++) { // chặn vòng lặp vô hạn nếu dữ liệu lỗi — 1 đơn tối đa 90 ngày, không thể vắt quá vài tháng
    const found = (periods || []).find(p => Number(p.periodYear) === y && Number(p.periodMonth) === m && statuses.has(p.status));
    if (found) return found;
    if (y > toY || (y === toY && m >= toM)) break;
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return null;
}

// Danh mục tham khảo Mục 4 tài liệu gốc — xem điều chỉnh #2/#3 đầu file. INCOME/DEDUCTION quyết định
// dấu khi cộng vào grossIncome/totalDeduction; autoCalculated=false -> KHÔNG bao giờ do hệ thống tự sinh,
// chỉ kế toán thêm tay qua adjustPayslipDetail() lúc rà soát (payload.componentCode phải nằm trong
// catalog này — chặn gõ bừa mã lạ).
const PAYROLL_COMPONENTS = {
  BASIC_SALARY: { label: 'Lương cơ bản', type: 'INCOME', autoCalculated: true },
  ALLOWANCE_LUNCH: { label: 'Phụ cấp ăn trưa', type: 'INCOME', autoCalculated: false },
  ALLOWANCE_PHONE: { label: 'Phụ cấp điện thoại', type: 'INCOME', autoCalculated: false },
  ALLOWANCE_POSITION: { label: 'Phụ cấp chức vụ', type: 'INCOME', autoCalculated: false },
  ALLOWANCE_NIGHT_SHIFT: { label: 'Phụ cấp ca đêm', type: 'INCOME', autoCalculated: false },
  ALLOWANCE_HOLIDAY: { label: 'Phụ cấp ngày lễ', type: 'INCOME', autoCalculated: false },
  OT_150: { label: 'Làm thêm giờ 150% (ngày thường)', type: 'INCOME', autoCalculated: true },
  OT_200: { label: 'Làm thêm giờ 200% (cuối tuần)', type: 'INCOME', autoCalculated: true },
  OT_300: { label: 'Làm thêm giờ 300% (lễ/tết)', type: 'INCOME', autoCalculated: true },
  HOLIDAY_SHIFT: { label: 'Làm ca ngày lễ', type: 'INCOME', autoCalculated: true },
  KPI_BONUS: { label: 'Thưởng theo KPI', type: 'INCOME', autoCalculated: false },
  BONUS_OTHER: { label: 'Thưởng khác (đột xuất)', type: 'INCOME', autoCalculated: false },
  SOCIAL_INSURANCE: { label: 'BHXH', type: 'DEDUCTION', autoCalculated: true },
  HEALTH_INSURANCE: { label: 'BHYT', type: 'DEDUCTION', autoCalculated: true },
  UNEMPLOYMENT_INSURANCE: { label: 'BHTN', type: 'DEDUCTION', autoCalculated: true },
  PERSONAL_INCOME_TAX: { label: 'Thuế TNCN', type: 'DEDUCTION', autoCalculated: true },
  ADVANCE_DEDUCT: { label: 'Khấu trừ tạm ứng', type: 'DEDUCTION', autoCalculated: false },
  PENALTY_DEDUCT: { label: 'Khấu trừ vi phạm/phạt', type: 'DEDUCTION', autoCalculated: false },
  UNPAID_LEAVE_DEDUCT: { label: 'Trừ công thiếu, nghỉ không lương', type: 'DEDUCTION', autoCalculated: true },
  KPI_DEDUCT: { label: 'Trừ theo KPI', type: 'DEDUCTION', autoCalculated: true }, // lib/payrollKpi.js
  BONUS_13: { label: 'Thưởng tháng 13', type: 'INCOME', autoCalculated: true },
  // Phụ cấp tự lấy từ hợp đồng (lib/payrollAllowance.js)
  ALW_RESPONSIBILITY: { label: 'Phụ cấp trách nhiệm', type: 'INCOME', autoCalculated: true },
  ALW_CONCURRENT: { label: 'Phụ cấp kiêm nhiệm', type: 'INCOME', autoCalculated: true },
  ALW_HAZARD: { label: 'Phụ cấp độc hại nặng nhọc', type: 'INCOME', autoCalculated: true },
  ALW_LUNCH: { label: 'Phụ cấp ăn trưa (hợp đồng)', type: 'INCOME', autoCalculated: true },
  ALW_TRANSPORT: { label: 'Hỗ trợ đi lại', type: 'INCOME', autoCalculated: true },
  ALW_PHONE: { label: 'Hỗ trợ điện thoại (hợp đồng)', type: 'INCOME', autoCalculated: true },
  ALW_OTHER: { label: 'Phụ cấp, hỗ trợ khác', type: 'INCOME', autoCalculated: true }
};
const MONTH_13 = 13; // kỳ thưởng tháng 13 là một kỳ lương có periodMonth = 13
const MANUAL_COMPONENT_CODES = new Set(Object.keys(PAYROLL_COMPONENTS).filter(c => !PAYROLL_COMPONENTS[c].autoCalculated));

// payrollRateConfig — collection admin-config PHẲNG (1 object duy nhất, cùng khuôn attendanceHoConfig),
// KHÔNG cho user thường ghi (chặn ở routes/data.js ADMIN_ONLY_WRITE_KEYS cùng itPriceDeptWorkflows).
// Biểu thuế TNCN 7 bậc theo Luật Thuế TNCN hiện hành (ổn định nhiều năm — xem điều chỉnh #4 đầu file).
function defaultRateConfig() {
  return {
    bhxhPercent: 8, bhytPercent: 1.5, bhtnPercent: 1,
    bhxhCap: 999999999, // CHƯA có số liệu trần thật — xem điều chỉnh #4, admin PHẢI cấu hình trước khi chạy lương thật
    personalDeduction: 11000000, dependentDeduction: 4400000,
    standardWorkDaysHo: 22, standardWorkDaysStore: 26, standardHoursPerDay: 8,
    otMultiplierNormal: 1.5, otMultiplierWeekend: 2.0, otMultiplierHoliday: 3.0,
    insuranceOffDays: 14, // nghỉ không lương và hưởng BHXH từ số ngày này trong tháng thì không trích bảo hiểm; 0 = luôn trích
    probationNoInsuranceFrom: '', // v33.38: từ tháng lương này (YYYY-MM) người có hợp đồng thử việc không bị trích bảo hiểm; rỗng = luôn trích
    taxBrackets: [
      { upTo: 5000000, rate: 5 }, { upTo: 10000000, rate: 10 }, { upTo: 18000000, rate: 15 },
      { upTo: 32000000, rate: 20 }, { upTo: 52000000, rate: 25 }, { upTo: 80000000, rate: 30 },
      { upTo: null, rate: 35 }
    ],
    updatedAt: nowVN(), updatedBy: 'system'
  };
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Lương là 1 trong 3 dữ liệu nhạy cảm nhân sự (cùng Hồ Sơ
// Nhân Sự/Hợp Đồng Lao Động) admin KHÔNG còn tự động quản lý/duyệt được — xem chú thích đầy đủ ở
// lib/employeeProfile.js::canManageProfiles().
function canManagePayroll(user) {
  return !!user?.perms?.hrPayrollManage;
}
function canApprovePayroll(user) {
  return !!user?.perms?.hrPayrollApprove;
}
// Xem toàn bộ (danh sách kỳ, mọi payslip trong kỳ) — KHÔNG gồm hrPayrollView (mặc định mọi người, chỉ
// xem CỦA CHÍNH MÌNH qua route /my-payslips riêng, xem điều chỉnh IDOR ở routes/payroll.js).
function canViewAllPayroll(user) {
  return canManagePayroll(user) || canApprovePayroll(user);
}

function computeTaxFromBrackets(taxableBase, brackets) {
  if (!taxableBase || taxableBase <= 0) return 0;
  let tax = 0, prev = 0;
  for (const b of (brackets || [])) {
    const top = b.upTo == null ? Infinity : Number(b.upTo);
    if (taxableBase <= prev) break;
    const inBand = Math.min(taxableBase, top) - prev;
    tax += (inBand * Number(b.rate || 0)) / 100;
    prev = top;
    if (taxableBase <= top) break;
  }
  return Math.round(tax);
}

function periodDateRange(period) {
  const start = `${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}-01`;
  const lastDay = new Date(period.periodYear, period.periodMonth, 0).getDate();
  const end = `${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

function addDetail(details, componentCode, amount, note, isManualAdjustment) {
  const rounded = Math.round(Number(amount) || 0);
  if (rounded === 0 && isManualAdjustment) return; // dòng nhập tay = 0 không cần lưu
  if (rounded === 0 && !['BASIC_SALARY'].includes(componentCode)) return; // dòng tự tính = 0 (VD không OT) thì bỏ qua, đỡ rác payslip
  details.push({ componentCode, amount: rounded, note: note || null, isManualAdjustment: !!isManualAdjustment, createdAt: nowVN() });
}

// Phần thu nhập miễn thuế TNCN ghi trên từng dòng (phụ cấp tự động).
const taxFreeOf = (details) => (details || []).reduce((s, d) => s + (Number(d.taxFree) || 0), 0);
function sumDetails(details, type) {
  return (details || []).reduce((sum, d) => {
    const comp = PAYROLL_COMPONENTS[d.componentCode];
    if (!comp || comp.type !== type) return sum;
    return sum + (Number(d.amount) || 0);
  }, 0);
}

// Ngày hợp đồng thật sự kết thúc. "Hết hạn" có thể bấm tay trước hạn: lấy ngày sớm hơn giữa hạn hợp đồng và ngày bấm. Không rõ ngày thì null, không đoán.
function contractEndDay(c) {
  if (c.contractType === 'PROBATION' && c.hrProcessId && !(c.history || []).some(h => h.action === 'ACTIVATED')) return null; // thử việc còn Nháp, chưa từng hiệu lực
  if (c.status === 'TERMINATED') return c.terminationDate || null;
  if (c.status !== 'EXPIRED') return null;
  const at = parseVNDateTime([...(c.history || [])].reverse().find(h => h.action === 'EXPIRED')?.time), day = at ? attendance.localDateStr(at) : null, today = attendance.localDateStr(new Date());
  if (c.endDate && day) return c.endDate < day ? c.endDate : day;
  return day || (c.endDate && c.endDate < today ? c.endDate : null);
}
// Người đã nghỉ việc, không còn hợp đồng hiệu lực: hợp đồng cuối cùng nếu còn kéo tới kỳ này. → { contract, day } hoặc null.
// Có Offboarding cho lần làm việc đó thì lấy ngày nghỉ của Offboarding thay cho ngày đóng hợp đồng. Nghỉ đầu tháng sau thì kỳ tháng trước vẫn phải có phiếu.
function lastContractOf(profile, { laborContracts, hrProcesses }, period) {
  if (!profile || profile.status !== 'INACTIVE' || findActiveContractByEmployeeCode(laborContracts, profile.employeeCode)) return null;
  const { start, end } = periodDateRange(period);
  const left = findCompletedOffboardingForProfile(profile, hrProcesses)?.lastWorkingDate;
  const closed = findContractsByEmployeeCode(laborContracts, profile.employeeCode).filter(c => c.startDate && (contractEndDay(c) || (left && c.status === 'TERMINATED' && !c.terminationDate)));
  const leftContract = left && closed.filter(c => c.startDate <= left).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id).at(-1); // hợp đồng của lần làm việc kết thúc bằng Offboarding
  const list = closed.map(contract => ({ contract, day: contract === leftContract ? left : contractEndDay(contract) })).filter(x => x.day);
  const last = list.sort((a, b) => a.day.localeCompare(b.day) || a.contract.id - b.contract.id).at(-1);
  return last && last.day >= start && last.contract.startDate <= end ? last : null;
}
// Tính 1 payslip cho 1 nhân viên — TRẢ VỀ null nếu bỏ qua (không có hợp đồng ACTIVE/không xác định được
// mô hình chấm công), caller (calculatePayrollPeriod) tự quyết định có báo cho HR biết ai bị bỏ qua.
const vnDay = (d) => String(d).split('-').reverse().join('/');
function computeEmployeePayslip(employeeCode, period, appData, rateConfig) {
  // Tra Offboarding ĐÃ HOÀN TẤT của đúng nhân viên này với lastWorkingDate rơi trong kỳ TRƯỚC, dùng
  // chung cho CẢ 2 nhánh dự phòng bên dưới (hợp đồng lẫn mô hình chấm công) — xem 2 chú thích PHÁT HIỆN
  // ngay dưới đây.
  const profile = (appData.employeeProfiles || []).find(p => p.employeeCode === employeeCode);
  const offboarding = findCompletedOffboardingForProfile(profile, appData.hrProcesses);
  const { start: pStart, end: pEnd } = periodDateRange(period);
  // Nghỉ việc không qua Offboarding (chấm dứt hoặc hết hạn hợp đồng): lấy ngày kết thúc hợp đồng trong kỳ (v33.15).
  const ended = lastContractOf(profile, appData, period), contractExit = ended && ended.day <= pEnd ? ended.day : null;
  // Hợp đồng đã hẹn ngày chấm dứt trong kỳ (v33.23).
  const plan = findActiveContractByEmployeeCode(appData.laborContracts, employeeCode)?.endPlan, plannedExit = ['WAIT_END', 'ENDING'].includes(plan?.state) && plan.lastDay >= pStart && plan.lastDay < pEnd ? plan.lastDay : null;
  const offboardingLastWorkingDate = (offboarding && offboarding.lastWorkingDate >= pStart && offboarding.lastWorkingDate <= pEnd)
    ? offboarding.lastWorkingDate : contractExit || plannedExit;

  let contract = findActiveContractByEmployeeCode(appData.laborContracts, employeeCode), nextContract = null;
  // Hợp đồng kích hoạt sớm, hiệu lực sau kỳ này: kỳ này vẫn trả theo hợp đồng cũ vừa bị thay thế (v33.15).
  if (contract?.startDate && contract.startDate > pEnd) {
    nextContract = contract;
    contract = findContractsByEmployeeCode(appData.laborContracts, employeeCode).filter(c => c.id !== nextContract.id && c.startDate && c.startDate <= pEnd && (c.status === 'SUPERSEDED' || (c.status === 'TERMINATED' && c.terminationDate >= pStart))).sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id - a.id)[0] || null;
    if (!contract) return { skipped: true, reason: `Hợp đồng lao động có hiệu lực từ ${nextContract.startDate.split('-').reverse().join('/')}, sau kỳ lương này` };
  }
  // PHÁT HIỆN (đợt rà soát theo kịch bản test chuyên sâu, sau đợt audit lần 2 ở dưới): applyOffboardingTermination()
  // (lib/laborContract.js) tự đóng hợp đồng ACTIVE thành TERMINATED NGAY lúc Offboarding hoàn tất — đúng
  // trình tự thực tế "Offboarding hoàn tất ngày 15 -> kế toán bấm Tính Lương ngày 28 CÙNG THÁNG" (kịch
  // bản LUONG-07), hợp đồng đã KHÔNG CÒN ACTIVE vào lúc tính lương nữa, khiến findActiveContractByEmployeeCode()
  // trả về null và nhân viên bị đẩy thẳng vào skipped[] (lý do "không có hợp đồng hiệu lực") TRƯỚC KHI
  // kịp chạm tới nhánh dự phòng workModelInfo bên dưới — tái hiện lại ĐÚNG lỗi LUONG-07 mà nhánh đó định
  // sửa nhưng chưa đủ. Dùng lại ĐÚNG hợp đồng vừa bị đóng (mới nhất theo id — applyOffboardingTermination()
  // chỉ đóng ĐÚNG 1 hợp đồng ACTIVE tại thời điểm Offboarding hoàn tất, findContractsByEmployeeCode() lấy
  // TOÀN BỘ lịch sử bất kể trạng thái) CHỈ khi có Offboarding hoàn tất đúng người này rơi trong kỳ — hợp
  // đồng hết hiệu lực vì lý do KHÁC (hết hạn tự nhiên, chấm dứt thủ công không qua Offboarding...) vẫn bị
  // skip như cũ, đúng nguyên tắc "không tự suy diễn khi thiếu xác nhận" nêu ở đầu file.
  if (!contract && ended) contract = ended.contract;
  if (!contract && offboardingLastWorkingDate) {
    // Hợp đồng của lần làm việc vừa kết thúc: bắt đầu gần nhất trước ngày nghỉ. Hợp đồng Nháp hoặc hiệu lực sau ngày nghỉ thì không tính.
    const candidates = findContractsByEmployeeCode(appData.laborContracts, employeeCode).filter(c => c.status !== 'DRAFT' && !(c.startDate > offboardingLastWorkingDate));
    if (candidates.length) contract = candidates.reduce((a, b) => ((b.startDate || '') > (a.startDate || '') || ((b.startDate || '') === (a.startDate || '') && b.id > a.id) ? b : a));
  }
  if (!contract || !contract.baseSalary) return { skipped: true, reason: 'Không có hợp đồng lao động đang hiệu lực kèm lương cơ bản' };

  // LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): nhánh Offboarding ở trên đã tự cảnh báo kế toán khi
  // nhân viên NGHỈ giữa kỳ (dòng BASIC_SALARY nêu rõ "CHƯA trừ tương ứng"), nhưng chiều NGƯỢC LẠI — nhân
  // viên MỚI VÀO LÀM giữa kỳ — trước đây không có cảnh báo tương tự nào: BASIC_SALARY vẫn cộng đủ 1 tháng
  // lương dù người đó chỉ thực làm vài ngày cuối kỳ, kế toán dễ trả dư mà không hay biết (không có nguồn
  // dữ liệu chấm công NÀO trước ngày vào làm để hệ thống tự trừ — đúng nguyên tắc "không tự bịa công thức
  // chưa có nguồn dữ liệu xác nhận" nêu ở đầu file, nên chỉ CẢNH BÁO để kế toán tự "Điều chỉnh dòng lương",
  // không tự động trừ). Dùng NGÀY HỢP ĐỒNG SỚM NHẤT (mọi trạng thái, không riêng hợp đồng ACTIVE hiện tại)
  // làm mốc "ngày vào làm thật" — đúng khuôn đã áp dụng ở jobs/leaveBalanceYearRollover.js — để không nhầm
  // lẫn với ngày hợp đồng ACTIVE hiện tại (có thể chỉ là ngày ký lại/chuyển loại hợp đồng, không phải ngày
  // vào làm thật).
  let hireDateInPeriod = null;
  if (!offboardingLastWorkingDate) {
    const allContractsForEmployee = findContractsByEmployeeCode(appData.laborContracts, employeeCode);
    const earliestHireDate = allContractsForEmployee.reduce((min, c) => (c.startDate && (!min || c.startDate < min) ? c.startDate : min), null);
    if (earliestHireDate && earliestHireDate > pStart && earliestHireDate <= pEnd) hireDateInPeriod = earliestHireDate;
  }

  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): 2 nhánh cảnh báo BASIC_SALARY ở trên (nghỉ/vào làm
  // giữa kỳ) xử lý biến động THEO NGÀY CÔNG, nhưng còn 1 nguồn biến động khác chưa được cảnh báo: HR
  // "💰 Cập Nhật Lương Cơ Bản" trực tiếp trên hợp đồng đang ACTIVE (applyManualEdit(), lib/laborContract.js,
  // ghi history action='MANUAL_EDIT', flow thêm ở v23.56) NGAY TRONG kỳ đang tính lương — baseSalary đọc
  // ở dòng dưới LUÔN là mức SAU khi đổi, nên nếu đổi giữa kỳ (VD tăng lương từ ngày 20) thì CẢ KỲ vẫn
  // tính theo mức MỚI dù nửa đầu kỳ nhân viên còn hưởng mức CŨ — kế toán dễ trả dư/thiếu nếu không được
  // nhắc để tự "Điều chỉnh dòng lương" bù/trừ đúng phần chênh lệch theo ngày hiệu lực thật. Không có
  // field "ngày hiệu lực" tách riêng cho MANUAL_EDIT (chỉ có `time` = lúc HR bấm lưu) — dùng `time` làm
  // mốc gần đúng, đúng nguyên tắc "chỉ cảnh báo, không tự bịa công thức chia tỷ lệ" đã áp dụng cho 2
  // nhánh nghỉ/vào làm ở trên. Nhiều lần đổi trong cùng kỳ -> giữ mốc GẦN NHẤT (dễ đối chiếu với payslip
  // hiện tại, vốn phản ánh mức lương SAU LẦN ĐỔI CUỐI).
  let baseSalaryChangedDateInPeriod = null;
  for (const h of (contract.history || [])) {
    if (!h || h.action !== 'MANUAL_EDIT' || !h.detail || !h.detail.includes('Lương cơ bản:')) continue;
    const editTime = parseVNDateTime(h.time);
    if (!editTime) continue;
    const editDateStr = `${editTime.getFullYear()}-${String(editTime.getMonth() + 1).padStart(2, '0')}-${String(editTime.getDate()).padStart(2, '0')}`;
    if (editDateStr < pStart || editDateStr > pEnd) continue;
    if (!baseSalaryChangedDateInPeriod || editDateStr > baseSalaryChangedDateInPeriod) baseSalaryChangedDateInPeriod = editDateStr;
  }

  let workModelInfo = resolveWorkModelForEmployeeCode(employeeCode, appData);
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: resolveWorkModelForEmployeeCode() CHẶN HẲN hồ sơ INACTIVE
  // (đúng ý — chặn máy chấm công/tạo công tay cho người đã nghỉ, xem lib/attendance.js) — nhưng payroll
  // dùng LẠI đúng hàm đó nên nhân viên hoàn tất Offboarding NGAY TRONG kỳ lương (nghỉ giữa tháng) bị BỎ
  // SÓT HOÀN TOÀN, không có payslip nào dù đã làm việc 1 phần kỳ. Nhánh dự phòng CHỈ áp dụng riêng cho
  // payroll (không đổi hành vi dùng chung của hàm trên): nếu có quy trình Offboarding ĐÃ HOÀN TẤT của
  // đúng nhân viên này với lastWorkingDate rơi trong kỳ (đã tính sẵn ở offboardingLastWorkingDate phía
  // trên), vẫn coi là có mô hình chấm công để tính. LƯU Ý PHẠM VI: KHÔNG tự bịa công thức trừ lương tương
  // ứng những ngày sau lastWorkingDate (đúng nguyên tắc "không tự tính công thức chưa có nguồn dữ liệu
  // xác nhận" nêu ở đầu file) — kế toán rà soát payslip này và dùng "Điều chỉnh dòng lương"
  // (applyAdjustPayslipDetail) để trừ đúng phần ngày không làm việc.
  if (!workModelInfo && ended) workModelInfo = resolveWorkModelForEmployeeCode(employeeCode, { ...appData, employeeProfiles: [{ ...profile, status: 'ACTIVE' }] });
  if (!workModelInfo && offboarding && offboardingLastWorkingDate) {
    workModelInfo = {
      workModel: offboarding.employeePosType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS',
      dept: offboarding.employeeDept || null, profile, user: null
    };
  }
  if (!workModelInfo) return { skipped: true, reason: 'Không xác định được mô hình chấm công (hồ sơ chưa liên kết tài khoản)' };

  const { start, end: periodEnd } = periodDateRange(period);
  const end = offboardingLastWorkingDate && offboardingLastWorkingDate < periodEnd ? offboardingLastWorkingDate : periodEnd;
  const records = (appData.attendanceRecords || []).filter(r => r.employeeCode === employeeCode && r.workDate >= start && r.workDate <= end);
  // v34.02: kỳ tính theo Tổng Công. work là số công Nhân Sự đã xác nhận (routes/payrollWork.js).
  const work = period.payByWork ? appData.payWork?.get(employeeCode) : null;
  if (period.payByWork && !work) return { skipped: true, reason: 'Không có trong bảng công đã xác nhận của kỳ này' };
  const rawBaseSalary = salaryForPeriod(contract, periodEnd), salaryChange = (contract.salaryChanges || []).filter(c => c.effectiveDate >= start && c.effectiveDate <= periodEnd).at(-1);
  // LỖI ĐÃ VÁ (re-audit lần 9, mức Cao — "computeEmployeePayslip() bỏ qua probationSalaryRate"):
  // contract.probationSalaryRate ("Tỷ lệ hưởng lương trong thời gian thử việc", 85 hoặc 100 — xem
  // lib/laborContract.js) chỉ có ý nghĩa khi contractType='PROBATION', do HR tự cấu hình RÕ RÀNG (không
  // phải suy đoán/chia tỷ lệ theo ngày công như các cảnh báo BASIC_SALARY khác ở trên — đây là 1 công
  // thức ĐÃ CÓ NGUỒN DỮ LIỆU XÁC NHẬN THẬT, đúng nguyên tắc đầu file, nên ÁP DỤNG TRỰC TIẾP thay vì chỉ
  // cảnh báo). Trước đây hàm này hoàn toàn không đọc field này — nhân viên thử việc cấu hình 85% vẫn bị
  // tính lương CƠ BẢN đủ 100%, trả dư âm thầm cho MỌI nhân viên mới (hầu hết bắt đầu bằng hợp đồng
  // PROBATION).
  const probationRate = contract.contractType === 'PROBATION' && contract.probationSalaryRate != null
    ? Number(contract.probationSalaryRate) : null;
  const probationRateApplies = probationRate != null && Number.isFinite(probationRate) && probationRate > 0 && probationRate !== 100;
  const baseSalary = probationRateApplies ? rawBaseSalary * probationRate / 100 : rawBaseSalary;
  const standardDays = work ? work.std : workModelInfo.workModel === 'SHIFT_BASED' ? Number(rateConfig.standardWorkDaysStore) || 26
    // Nhóm làm thứ 7 có thể có công chuẩn riêng (VD 24) thay cho mức chung của khối HO.
    : Number(attendance.saturdayGroupOf(workModelInfo.dept, end, appData.attendanceHoConfig)?.standardDays) || Number(rateConfig.standardWorkDaysHo) || 22;
  const dailyRate = standardDays > 0 ? baseSalary / standardDays : 0;
  const hourlyRate = dailyRate / (Number(rateConfig.standardHoursPerDay) || 8);

  // Thứ 7 của khối HO tính theo số công của nhóm (0,5 hoặc 1); các ngày khác 1 công.
  const creditOf = (r) => ([0.5, 1].includes(r.dayCredit) ? r.dayCredit : workModelInfo.workModel === 'OFFICE_HOURS' ? attendance.saturdayCredit(workModelInfo.dept, r.workDate, appData.attendanceHoConfig) : null) ?? 1;
  // Nghỉ hưởng BHXH: công ty không trả lương ngày đó. Bản ghi trước v33.03 không có leavePay, giữ cách tính cũ (nghỉ ốm đủ lương).
  const isBhxh = (r) => r.recordType === 'SICK_LEAVE' && r.leavePay === 'BHXH', isUnpaid = (r) => ['LEAVE_UNPAID', 'LEAVE_PERSONAL'].includes(r.recordType) || (r.recordType === 'SICK_LEAVE' && r.leavePay === 'NONE');
  const sumDays = (test) => records.filter(test).reduce((sum, r) => sum + creditOf(r), 0), days2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  // Nghỉ nửa ngày, vài giờ: ngày công vẫn là đi làm, phần nghỉ trừ theo đơn đã duyệt.
  const partLeaves = (appData.leaveRequests || []).filter(l => l.employeeCode === employeeCode && l.status === 'APPROVED' && ['HALF', 'HOUR'].includes(l.unit) && ['NONE', 'BHXH'].includes(l.pay) && l.fromDate >= start && l.fromDate <= end && !records.some(r => r.workDate === l.fromDate && (isBhxh(r) || isUnpaid(r))));
  const hoursPerDay = Number(rateConfig.standardHoursPerDay) || 8, partDays = (l) => (l.unit === 'HOUR' ? (Number(l.hours) || 0) / hoursPerDay : 0.5);
  const partOf = (pay) => partLeaves.filter(l => l.pay === pay).reduce((sum, l) => sum + partDays(l), 0);
  const partWorked = partLeaves.filter(l => records.some(r => r.workDate === l.fromDate && ['WORK', 'BUSINESS_TRIP'].includes(r.recordType))).reduce((sum, l) => sum + partDays(l), 0);
  const unpaidRaw = sumDays(isUnpaid) + partOf('NONE'), bhxhRaw = sumDays(isBhxh) + partOf('BHXH'), unpaidDays = days2(work ? work.unpaid : unpaidRaw), bhxhDays = days2(work ? work.bhxh : bhxhRaw), offRaw = work ? work.short : unpaidRaw + bhxhRaw; // offRaw: số công không trả lương
  // Nghỉ không hưởng lương từ 14 ngày làm việc trong tháng (cấu hình được): người lao động không đóng bảo hiểm tháng đó.
  const offLimit = Number(rateConfig.insuranceOffDays ?? 14) || 0, skipInsurance = offLimit > 0 && offRaw >= offLimit;
  const workDays = work ? work.credit : days2(Math.max(0, sumDays(r => ['WORK', 'LEAVE_PAID', 'SICK_LEAVE', 'BUSINESS_TRIP'].includes(r.recordType) && !isBhxh(r) && !isUnpaid(r)) - partWorked));

  // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình — #8): hợp đồng ACTIVE đã qua
  // endDate (hết hạn Xác định thời hạn/Thử việc) KHÔNG có cơ chế tự chuyển EXPIRED (jobs/laborContractExpiryReminder.js
  // chỉ NHẮC qua email, không tự đổi status) — payroll vẫn tính lương ĐỦ như bình thường mà KHÔNG cảnh báo
  // gì, kế toán không biết để xử lý (gia hạn/ký mới/Offboarding). QUYẾT ĐỊNH PHẠM VI (đã trao đổi, giữ
  // đúng nguyên tắc "không tự bịa side-effect ngoài phạm vi xác nhận" nêu ở đầu file): CHỈ thêm cảnh báo
  // vào payslip, KHÔNG tự động đổi status hợp đồng (tránh side-effect ngoài phạm vi đợt vá lỗi bảo mật —
  // đổi status hợp đồng là 1 quyết định nghiệp vụ cần xác nhận riêng, không phải thuần vá lỗi). Ưu tiên
  // THẤP NHẤT trong 4 nhánh cảnh báo BASIC_SALARY (chỉ hiện khi không rơi vào 3 tình huống cụ thể hơn ở
  // trên) vì đây là cảnh báo "còn treo", không phải biến động NGAY TRONG kỳ đang tính.
  // Hợp đồng thử việc đã hết hạn trước kỳ này (quên ký chính thức) thì vẫn trích, để không thiếu bảo hiểm nhiều tháng.
  const probationFree = contract.contractType === 'PROBATION' && !(contract.endDate && contract.endDate < pStart) && !!rateConfig.probationNoInsuranceFrom && pStart.slice(0, 7) >= rateConfig.probationNoInsuranceFrom;
  const contractExpiredInPeriod = contract.status === 'ACTIVE' && contract.contractType !== 'INDEFINITE'
    && contract.endDate && contract.endDate < periodEnd;

  const probationNote = probationRateApplies
    ? ` (đã áp dụng ${probationRate}% lương thử việc theo hợp đồng — mức lương cơ bản gốc ${rawBaseSalary.toLocaleString('vi-VN')}đ)`
    : '', freeNote = probationFree ? '. Hợp đồng thử việc: không trích bảo hiểm theo Cấu Hình Lương' : '';
  const contractChangedInPeriod = !!contract.startDate && contract.startDate > start && contract.startDate <= periodEnd && findContractsByEmployeeCode(appData.laborContracts, employeeCode).some(c => c.id !== contract.id && c.status === 'SUPERSEDED' && c.startDate && c.startDate < contract.startDate && Number(c.baseSalary) !== rawBaseSalary);
  const details = [];
  addDetail(details, 'BASIC_SALARY', baseSalary,
    (work && offboardingLastWorkingDate
      ? `Theo hợp đồng lao động, làm đến ngày ${vnDay(offboardingLastWorkingDate)}. Phần chưa làm trừ ở dòng công thiếu`
      : work && hireDateInPeriod
      ? `Theo hợp đồng lao động, vào làm ngày ${vnDay(hireDateInPeriod)}. Phần chưa làm trừ ở dòng công thiếu`
      : offboardingLastWorkingDate
      ? `Theo hợp đồng lao động — nghỉ việc ngày ${offboardingLastWorkingDate} giữa kỳ, CHƯA trừ tương ứng số ngày không làm việc, kế toán cần rà soát + Điều chỉnh dòng lương`
      : hireDateInPeriod
        ? `Theo hợp đồng lao động — vào làm ngày ${hireDateInPeriod} giữa kỳ, CHƯA trừ tương ứng số ngày chưa vào làm trước đó, kế toán cần rà soát + Điều chỉnh dòng lương`
        : baseSalaryChangedDateInPeriod
          ? `Theo hợp đồng lao động — lương cơ bản được cập nhật ngày ${baseSalaryChangedDateInPeriod} giữa kỳ (mức ${baseSalary.toLocaleString('vi-VN')}đ hiện tại là mức SAU khi đổi), CHƯA chia tỷ lệ theo ngày hiệu lực thật, kế toán cần rà soát + Điều chỉnh dòng lương`
          : contractExpiredInPeriod
            ? `Theo hợp đồng lao động — CẢNH BÁO: hợp đồng đã hết hạn ngày ${contract.endDate} nhưng vẫn đang ở trạng thái "Đang hiệu lực" (hệ thống KHÔNG tự chuyển "Hết hạn"), vẫn tính đủ lương theo hợp đồng này — HR/kế toán cần rà soát: gia hạn hợp đồng, ký hợp đồng mới, hoặc khởi tạo Offboarding nếu nhân viên đã thực sự nghỉ việc`
            : nextContract
              ? `Theo hợp đồng lao động cũ — hợp đồng mới hiệu lực từ ${nextContract.startDate.split('-').reverse().join('/')}, sau kỳ lương này`
              : contractChangedInPeriod
                ? `Theo hợp đồng lao động hiệu lực từ ${contract.startDate.split('-').reverse().join('/')} giữa kỳ (trước đó là hợp đồng khác), CHƯA chia theo ngày, kế toán cần rà soát + Điều chỉnh dòng lương`
                : salaryChange && rawBaseSalary === Number(salaryChange.to)
                  ? `Theo phụ lục đổi lương hiệu lực ${salaryChange.effectiveDate.split('-').reverse().join('/')}, áp cho cả tháng (mức cũ ${Number(salaryChange.from).toLocaleString('vi-VN')}đ)`
                  : 'Theo hợp đồng lao động đang hiệu lực') + probationNote + freeNote,
    false);

  let ot150 = 0, ot200 = 0, ot300 = 0;
  const otLineText = (x) => `${x.hours.toLocaleString('vi-VN')} giờ × ${x.rate.toLocaleString('vi-VN')}${x.rate < x.base ? ` (hệ số ${x.base.toLocaleString('vi-VN')}, phần còn lại đã cộng nghỉ bù)` : ''}`;
  // Đơn làm thêm Nhân Sự đã chốt "Tính lương" cho kỳ này (routes/overtime.js), hệ số đã ghi trên đơn lúc chốt.
  const allOt = (appData.overtimeRequests || []).filter(r => r.employeeCode === employeeCode), otRequests = allOt.filter(r => !overtime.isHolidayShift(r));
  const otNotes = { 150: [], 200: [], 300: [] };
  for (const line of overtime.payLines(otRequests, hourlyRate)) {
    if (line.base >= 3) ot300 += line.amount; else if (line.base >= 2) ot200 += line.amount; else ot150 += line.amount;
    otNotes[line.base >= 3 ? 300 : line.base >= 2 ? 200 : 150].push(otLineText(line));
  }
  for (const r of records) {
    if (r.recordType !== 'OVERTIME' || !r.hoursWorked) continue;
    const multiplier = r.isHolidayWork ? Number(rateConfig.otMultiplierHoliday) || 3
      : r.isWeekendWork ? Number(rateConfig.otMultiplierWeekend) || 2
      : Number(rateConfig.otMultiplierNormal) || 1.5;
    const amount = Number(r.hoursWorked) * hourlyRate * multiplier;
    if (multiplier >= 3) ot300 += amount; else if (multiplier >= 2) ot200 += amount; else ot150 += amount;
  }
  addDetail(details, 'OT_150', ot150, otNotes[150].length ? `Đơn làm thêm: ${otNotes[150].join(', ')}` : `Làm thêm giờ hệ số ${rateConfig.otMultiplierNormal}`, false);
  addDetail(details, 'OT_200', ot200, otNotes[200].length ? `Đơn làm thêm: ${otNotes[200].join(', ')}` : `Làm thêm giờ hệ số ${rateConfig.otMultiplierWeekend}`, false);
  addDetail(details, 'OT_300', ot300, otNotes[300].length ? `Đơn làm thêm: ${otNotes[300].join(', ')}` : `Làm thêm giờ hệ số ${rateConfig.otMultiplierHoliday}`, false);

  // Ca ngày lễ ở siêu thị (v33.16): theo đơn Nhân Sự đã chốt Tính Lương, hệ số khai ở Hệ Số Làm Thêm, trả thêm ngoài lương tháng.
  const shiftLines = overtime.payLines(allOt.filter(overtime.isHolidayShift), hourlyRate);
  addDetail(details, 'HOLIDAY_SHIFT', shiftLines.reduce((sum, x) => sum + x.amount, 0), `Ca ngày lễ: ${shiftLines.map(otLineText).join(', ')}, ngoài lương tháng`, false);

  if (work && offRaw > 0) {
    const n = (x) => x.toLocaleString('vi-VN', { maximumFractionDigits: 4 }), rest = Math.round((offRaw - work.unpaid - work.bhxh) * 1e4) / 1e4, why = work.edited ? '' : [[work.unpaid, 'nghỉ không lương'], [work.bhxh, 'hưởng BHXH'], [rest, work.joined ? `trước ngày vào làm ${vnDay(work.joined)} hoặc vắng` : work.lastDay ? `sau ngày làm cuối ${vnDay(work.lastDay)} hoặc vắng` : 'khác']].filter(([x]) => x > 0).map(([x, t]) => `${n(x)} ${t}`).join(', ');
    addDetail(details, 'UNPAID_LEAVE_DEDUCT', Math.min(baseSalary, offRaw * dailyRate), `Tổng công ${n(work.credit)}/${n(work.std)}, thiếu ${n(offRaw)} công${why ? ` (${why})` : ''} × ${Math.round(dailyRate).toLocaleString('vi-VN')}đ/công${skipInsurance ? `. Từ ${offLimit.toLocaleString('vi-VN')} công không hưởng lương nên không trích bảo hiểm tháng này, kế toán kiểm tra lại` : ''}`, false);
  } else if (!work && unpaidDays + bhxhDays > 0) {
    const off = [[unpaidDays, 'ngày nghỉ không lương'], [bhxhDays, 'ngày nghỉ hưởng BHXH']].filter(([n]) => n > 0).map(([n, t]) => `${n.toLocaleString('vi-VN')} ${t}`).join(' + ');
    // Nghỉ cả tháng có thể nhiều ngày hơn công chuẩn: không trừ quá lương cơ bản.
    addDetail(details, 'UNPAID_LEAVE_DEDUCT', Math.min(baseSalary, (unpaidRaw + bhxhRaw) * dailyRate), `${off} × ${Math.round(dailyRate).toLocaleString('vi-VN')}đ/ngày${skipInsurance ? `. Từ ${offLimit.toLocaleString('vi-VN')} ngày làm việc trong tháng nên không trích bảo hiểm tháng này, kế toán kiểm tra lại` : ''}`, false);
  }

  const allowanceConfig = allowance.resolveConfig(appData[allowance.CONFIG_KEY]), allowanceOn = allowance.applies(allowanceConfig, period);
  if (allowanceOn) for (const line of allowance.linesOf(contract, allowanceConfig, { offDays: offRaw, standardDays, partial: !!(offboardingLastWorkingDate || hireDateInPeriod), byWork: !!work })) details.push({ ...line, isManualAdjustment: false, createdAt: nowVN() });

  const grossSoFar = sumDetails(details, 'INCOME');
  const insured = allowanceOn ? allowance.insuredSalary(contract, baseSalary, allowanceConfig) : { amount: baseSalary, note: '' };
  const insuranceSalary = skipInsurance || probationFree ? 0 : Math.min(insured.amount, Number(rateConfig.bhxhCap) || Infinity), insuranceNote = (percent) => `${percent}% trên ${Math.round(insuranceSalary).toLocaleString('vi-VN')}đ${insured.note ? ` (${insuranceSalary < insured.amount ? 'trần đóng' : insured.note})` : ''}`;
  const bhxh = insuranceSalary * (Number(rateConfig.bhxhPercent) || 0) / 100;
  const bhyt = insuranceSalary * (Number(rateConfig.bhytPercent) || 0) / 100;
  const bhtn = insuranceSalary * (Number(rateConfig.bhtnPercent) || 0) / 100;
  addDetail(details, 'SOCIAL_INSURANCE', bhxh, insuranceNote(rateConfig.bhxhPercent), false);
  addDetail(details, 'HEALTH_INSURANCE', bhyt, insuranceNote(rateConfig.bhytPercent), false);
  addDetail(details, 'UNEMPLOYMENT_INSURANCE', bhtn, insuranceNote(rateConfig.bhtnPercent), false);

  const dependentCount = dependentsIn(profile, pStart.slice(0, 7)); // chỉ người còn trong thời gian giảm trừ
  const unpaidLeaveAmount = sumDetails(details.filter(d => d.componentCode === 'UNPAID_LEAVE_DEDUCT'), 'DEDUCTION');
  const taxableBase = grossSoFar - taxFreeOf(details) - (bhxh + bhyt + bhtn) - unpaidLeaveAmount
    - (Number(rateConfig.personalDeduction) || 0) - dependentCount * (Number(rateConfig.dependentDeduction) || 0);
  const tax = computeTaxFromBrackets(taxableBase, rateConfig.taxBrackets);
  addDetail(details, 'PERSONAL_INCOME_TAX', tax, `Thu nhập chịu thuế ${Math.max(0, Math.round(taxableBase)).toLocaleString('vi-VN')}đ (${dependentCount} người phụ thuộc)`, false);

  const grossIncome = sumDetails(details, 'INCOME');
  const totalDeduction = sumDetails(details, 'DEDUCTION');
  return {
    skipped: false,
    employeeCode, employeeUsername: workModelInfo.user?.username || profile?.username || null,
    contractId: contract.id, dept: contract.dept || workModelInfo.dept || null, workModel: workModelInfo.workModel,
    workDays, standardDays, unpaidDays, bhxhDays, insuranceSalary: Math.round(insuranceSalary), payBasis: { base: Math.round(baseSalary), dependents: dependentCount, ...(allowanceOn ? allowance.basisOf(contract, allowanceConfig) : {}), ...(probationFree ? { insured: 0, noInsurance: 1 } : {}) }, lowInsured: allowanceOn && !skipInsurance && !probationFree && allowance.isLowInsured(contract, baseSalary, allowanceConfig),
    // Hồ sơ "Nghỉ dài hạn" mà đơn nghỉ không trừ đủ tháng: lương vẫn tính phần còn lại, kế toán phải xác nhận trước khi gửi duyệt (v33.24).
    ...(profile?.status === 'ON_LEAVE' && days2(offRaw) < standardDays ? { longLeave: { from: profile.currentWorkStatusFrom || '', to: profile.currentWorkStatusTo || '', offDays: days2(offRaw), standardDays } } : {}),
    ...(work ? { work } : {}), details, grossIncome: Math.round(grossIncome), totalDeduction: Math.round(totalDeduction),
    netPay: Math.round(grossIncome - totalDeduction)
  };
}

function defaultPayslip(period, computed) {
  return {
    code: `PL-${period.id}-${computed.employeeCode}`,
    periodId: period.id, periodMonth: period.periodMonth, periodYear: period.periodYear,
    employeeCode: computed.employeeCode, employeeUsername: computed.employeeUsername,
    dept: computed.dept, workModel: computed.workModel,
    workDays: computed.workDays, standardDays: computed.standardDays, unpaidDays: computed.unpaidDays, bhxhDays: computed.bhxhDays || 0,
    details: computed.details, grossIncome: computed.grossIncome, totalDeduction: computed.totalDeduction, netPay: computed.netPay,
    ...(computed.work ? { work: computed.work } : {}), ...(computed.longLeave ? { longLeave: computed.longLeave } : {}), ...(computed.payBasis ? { payBasis: computed.payBasis } : {}),
    viewedByEmployeeAt: null,
    createdAt: nowVN(), updatedAt: nowVN()
  };
}

function assertValidNewPeriod(payload, existingPeriods) {
  const periodMonth = Number(payload.periodMonth);
  const periodYear = Number(payload.periodYear);
  if (!Number.isInteger(periodMonth) || periodMonth < 1 || periodMonth > MONTH_13) throw new HttpError(400, 'Tháng không hợp lệ');
  if (!Number.isInteger(periodYear) || periodYear < 2020 || periodYear > 2100) throw new HttpError(400, 'Năm không hợp lệ');
  if ((existingPeriods || []).some(p => p.periodMonth === periodMonth && p.periodYear === periodYear)) {
    throw new HttpError(409, periodMonth === MONTH_13 ? `Đã có kỳ thưởng tháng 13 năm ${periodYear}` : `Đã tồn tại kỳ lương Tháng ${periodMonth}/${periodYear}`);
  }
  const periodName = String(payload.periodName || (periodMonth === MONTH_13 ? `Thưởng Tháng 13 Năm ${periodYear}` : `Lương Tháng ${String(periodMonth).padStart(2, '0')}/${periodYear}`)).trim().slice(0, 100);
  return { periodMonth, periodYear, periodName };
}

function defaultPeriod(valid, actorUsername, actorName) {
  return {
    periodName: valid.periodName, periodMonth: valid.periodMonth, periodYear: valid.periodYear,
    status: 'DRAFT', employeeCount: 0, skippedCount: 0, totalGross: 0, totalNet: 0,
    creator: actorUsername, creatorName: actorName,
    approvedBy: null, approvedByName: null, approvedAt: null,
    finalizedBy: null, finalizedAt: null, publishedAt: null,
    history: [{ action: 'CREATED', by: actorUsername, byName: actorName, time: nowVN(), detail: 'Tạo kỳ lương' }],
    createdAt: nowVN(), updatedAt: nowVN(), updatedBy: actorUsername
  };
}

function assertTransition(period, allowedFrom, actionLabel) {
  if (!allowedFrom.includes(period.status)) {
    throw new HttpError(409, `Không thể "${actionLabel}" — kỳ lương đang ở trạng thái không phù hợp`);
  }
}

function pushHistory(period, action, actorUsername, actorName, detail) {
  period.history = [...(period.history || []), { action, by: actorUsername, byName: actorName, time: nowVN(), detail: detail || null }];
  period.updatedAt = nowVN(); period.updatedBy = actorUsername;
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây KHÔNG có cách nào xoá 1 kỳ lương tạo nhầm
// (sai tháng/năm/tên) — chỉ có thể bỏ mặc nó nằm lại vĩnh viễn trong danh sách kỳ. CHỈ cho xoá khi CÒN
// DRAFT VÀ chưa từng tính lương (employeeCount===0) — kỳ đã tính (dù còn DRAFT, employeeCount>0 nghĩa
// là đã "Tính Lương Tự Động" ít nhất 1 lần) hoặc đã qua bất kỳ bước duyệt/chốt/công bố nào đều phải giữ
// lại làm lịch sử/bằng chứng, không xoá được.
function assertCanDeletePeriod(period) {
  if (period.status !== 'DRAFT' || period.employeeCount > 0) {
    throw new HttpError(409, 'Chỉ xoá được kỳ lương còn Nháp và CHƯA từng tính lương — kỳ đã có dữ liệu phải giữ lại làm lịch sử');
  }
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): trước đây netPay ÂM (VD kế toán lỡ nhập khấu trừ tạm
// ứng/phạt nhập tay lớn hơn cả lương gộp) vẫn đi xuyên suốt được cả luồng Gửi Duyệt -> Duyệt -> Chốt ->
// Công Bố mà không ai cảnh báo gì — công ty không thể "trả lương âm" cho nhân viên, đây luôn là dấu hiệu
// sai sót cần kế toán sửa lại TRƯỚC khi gửi duyệt (không tự động sửa hộ, đúng nguyên tắc "không tự bịa
// cách xử lý chưa có chính sách xác nhận" nêu ở đầu file) — chặn NGAY tại bước Gửi Duyệt (cửa duy nhất bắt
// buộc phải qua trước khi kỳ lương rời khỏi trạng thái còn sửa được tự do) thay vì để lọt sâu hơn vào quy
// trình rồi mới phát hiện lúc Công Bố, khi đã khó sửa hơn nhiều (phải Mở Lại).
// Đơn nghỉ duyệt hoặc huỷ sau lần tính lương gần nhất (lib/leaveEffects.js touchPeriods).
function assertLeaveCalculated(period, todo) {
  if (period.leaveChangedAtMs && !(period.calculatedAtMs > period.leaveChangedAtMs)) throw new HttpError(409, `Có đơn nghỉ, ngày vắng, hợp đồng hoặc cấu hình phụ cấp vừa thay đổi trong kỳ này — ${todo}`);
}
function applySubmitForApproval(period, actorUsername, actorName, payslips, confirmLongLeave) {
  assertTransition(period, ['DRAFT'], 'Gửi duyệt');
  if (!period.employeeCount) throw new HttpError(400, period.payByWork && !period.workConfirm ? 'Vui lòng rà soát và xác nhận công trước, hệ thống sẽ tính lương rồi mới gửi duyệt được' : 'Vui lòng tính lương trước khi gửi duyệt');
  if (period.overtimeChangedAtMs && !(period.calculatedAtMs > period.overtimeChangedAtMs)) throw new HttpError(409, 'Nhân Sự vừa chốt hoặc mở lại đơn làm thêm của kỳ này — vui lòng bấm Tính Lương lại trước khi gửi duyệt');
  assertLeaveCalculated(period, 'vui lòng bấm Tính Lương lại trước khi gửi duyệt');
  const negativeSlips = (payslips || []).filter(s => Number(s.netPay) < 0);
  if (negativeSlips.length) {
    const codes = negativeSlips.slice(0, 5).map(s => s.employeeCode).join(', ');
    throw new HttpError(400, `Có ${negativeSlips.length} phiếu lương bị ÂM (${codes}${negativeSlips.length > 5 ? '...' : ''}) — vui lòng vào "Điều Chỉnh" sửa lại (thường do khấu trừ/tạm ứng/phạt nhập tay lớn hơn lương gộp) trước khi gửi duyệt`);
  }
  const longLeave = (payslips || []).filter(s => s.longLeave);
  if (longLeave.length && confirmLongLeave !== true) throw new HttpError(409, `Có ${longLeave.length} người hồ sơ đang "Nghỉ dài hạn" nhưng vẫn được tính lương (${longLeave.slice(0, 5).map(s => s.employeeCode).join(', ')}${longLeave.length > 5 ? '...' : ''}). Kế toán kiểm tra và xác nhận rồi mới gửi duyệt`);
  period.status = 'PENDING_APPROVAL';
  pushHistory(period, 'SUBMITTED', actorUsername, actorName, `Gửi duyệt kỳ lương${longLeave.length ? `. Đã xác nhận lương của ${longLeave.length} người nghỉ dài hạn: ${longLeave.map(s => s.employeeCode).join(', ')}`.slice(0, 500) : ''}`);
  return period;
}
// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Thấp — #14): applyApprove() TRƯỚC ĐÂY không hề
// so `period.creator` với actorUsername — 1 tài khoản vừa có hrPayrollManage (tạo/gửi duyệt) VỪA có
// hrPayrollApprove (duyệt) tự tạo kỳ lương -> tự gửi duyệt -> tự duyệt luôn, mất hẳn ý nghĩa "phân tách
// nhiệm vụ" (segregation of duties) mà route đã cố tình tách 2 quyền hrPayrollManage/hrPayrollApprove để
// đảm bảo. CỐ Ý KHÔNG có ngoại lệ admin ở đây (khác assertNotSelfDecidingWorkflowItem() ở
// lib/workflowEngine.js, nơi admin luôn bypass) — nhất quán với chính thiết kế của module Lương ngay phía
// trên (canManagePayroll()/canApprovePayroll(): admin KHÔNG tự động có quyền quản lý/duyệt Lương, phải
// được cấp RIÊNG như tài khoản thường, vì đây là 1 trong 3 mảng dữ liệu nhạy cảm nhất đã chốt với người
// dùng — xem chú thích ngay tại canManagePayroll()). actorUser giữ lại làm tham số (không dùng để bypass)
// để dành sẵn nếu sau này module đổi ý.
function applyApprove(period, actorUsername, actorName, actorUser) {
  assertTransition(period, ['PENDING_APPROVAL'], 'Duyệt');
  if (period.creator && period.creator === actorUsername) {
    throw new HttpError(403, 'Bạn không thể tự duyệt kỳ lương do chính mình tạo — cần một người khác có quyền duyệt (hrPayrollApprove) xác nhận độc lập');
  }
  assertLeaveCalculated(period, 'vui lòng Từ Chối để kế toán bấm Tính Lương lại rồi gửi duyệt lại');
  period.status = 'APPROVED'; period.approvedBy = actorUsername; period.approvedByName = actorName; period.approvedAt = nowVN();
  esign.put(period, { username: actorUsername, name: actorName }, 'Duyệt kỳ lương', period.approvedAt);
  pushHistory(period, 'APPROVED', actorUsername, actorName, 'Duyệt kỳ lương');
  return period;
}
function applyReject(period, actorUsername, actorName, reason) {
  assertTransition(period, ['PENDING_APPROVAL'], 'Từ chối');
  // LUONG-04: bắt buộc lý do (route đã bật historyNoteRequired=true, xem routes/payroll.js) — chặn LẠI ở
  // đây cho chắc, đúng khuôn applyReopen() ngay dưới, để kế toán luôn biết ĐÍCH XÁC vì sao bị từ chối
  // thay vì 1 câu chung chung.
  if (!reason || !String(reason).trim()) throw new HttpError(400, 'Vui lòng nhập lý do từ chối kỳ lương');
  period.status = 'DRAFT';
  pushHistory(period, 'REJECTED', actorUsername, actorName, String(reason).trim().slice(0, 500));
  return period;
}
function applyFinalize(period, actorUsername, actorName) {
  assertTransition(period, ['APPROVED'], 'Chốt kỳ lương');
  period.status = 'FINALIZED'; period.finalizedBy = actorUsername; period.finalizedByName = actorName; period.finalizedAt = nowVN();
  pushHistory(period, 'FINALIZED', actorUsername, actorName, 'Chốt kỳ lương — khoá không sửa được nữa');
  return period;
}
function applyPublish(period, actorUsername, actorName) {
  assertTransition(period, ['FINALIZED'], 'Công bố');
  period.status = 'PUBLISHED'; period.publishedAt = nowVN();
  pushHistory(period, 'PUBLISHED', actorUsername, actorName, 'Công bố phiếu lương cho nhân viên');
  return period;
}
// LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): mở lại 1 kỳ ĐÃ CÔNG BỐ (VD phát hiện sai sót sau khi
// nhân viên đã xem) trước đây KHÔNG xoá cờ viewedByEmployeeAt trên các payslip — sau khi kế toán sửa lại
// số liệu + Công Bố lại, phiếu lương vẫn hiện "đã xem" dù nhân viên chưa hề xem BẢN ĐÃ SỬA, dễ khiến kế
// toán tưởng nhầm nhân viên đã biết số liệu mới. Việc xoá cờ này chạm tới NHIỀU bản ghi payslips (không
// chỉ 1 period) nên đặt ở route (routes/payroll.js, có getAllForCollection/withLockedRecordById) — hàm
// applyReopen() ở đây CHỈ xử lý ĐÚNG 1 bản ghi period (giữ nguyên khuôn "pure, 1 record" của các hàm
// applyXxx() khác trong file này).
function applyReopen(period, actorUsername, actorName, reason) {
  assertTransition(period, ['FINALIZED', 'PUBLISHED'], 'Mở lại');
  if (!reason || !String(reason).trim()) throw new HttpError(400, 'Vui lòng nhập lý do mở lại kỳ lương (bắt buộc ghi log)');
  const wasPublished = period.status === 'PUBLISHED';
  period.status = 'DRAFT'; period.approvedBy = null; period.approvedByName = null; period.approvedAt = null;
  period.finalizedBy = null; period.finalizedByName = null; period.finalizedAt = null; period.publishedAt = null;
  pushHistory(period, 'REOPENED', actorUsername, actorName, `${wasPublished ? '(Đã công bố) ' : ''}Lý do: ${String(reason).trim().slice(0, 500)}`);
  return period;
}

function assertValidDetailAdjustment(payload) {
  const componentCode = String(payload.componentCode || '').trim();
  if (!MANUAL_COMPONENT_CODES.has(componentCode)) {
    throw new HttpError(400, 'Mã thành phần lương không hợp lệ — chỉ sửa được các dòng nhập tay (phụ cấp/thưởng/tạm ứng/phạt)');
  }
  const amount = Number(payload.amount);
  if (!Number.isFinite(amount)) throw new HttpError(400, 'Số tiền không hợp lệ');
  const note = payload.note ? String(payload.note).trim().slice(0, 300) : null;
  return { componentCode, amount: Math.round(amount), note };
}

// LỖI ĐÃ VÁ (re-audit lần 10, mức Cao — "PATCH payslips/:id/details thiếu chặn tự duyệt/tự chỉnh lương"):
// applyApprove() ở trên đã so period.creator với actorUsername để chặn tự duyệt CẢ KỲ, nhưng điều chỉnh
// TỪNG DÒNG lương nhập tay (thưởng/phạt/tạm ứng/phụ cấp) ở applyAdjustPayslipDetail() KHÔNG hề có chặn
// tương ứng — payslip.employeeCode chưa từng được so với employeeCode của CHÍNH actor. Vì
// POST /periods/:id/calculate tự sinh payslip cho MỌI nhân viên ACTIVE/ON_LEAVE (không loại trừ người
// giữ hrPayrollManage, họ cũng là 1 nhân viên bình thường), 1 tài khoản có hrPayrollManage có thể tự
// thêm dòng thưởng/tự xoá dòng phạt/tạm ứng TRÊN PHIẾU LƯƠNG CỦA CHÍNH MÌNH trong lúc kỳ còn DRAFT, rồi
// gửi duyệt — người duyệt khác (hrPayrollApprove) chỉ xem tổng số, không có gì đánh dấu "dòng này do
// chính người giữ quyền quản lý tự thêm trên phiếu của họ". CỐ Ý KHÔNG có ngoại lệ admin (cùng nguyên
// tắc applyApprove() ngay trên — Lương là 1 trong 3 mảng dữ liệu nhạy cảm nhất, admin KHÔNG tự động có
// quyền quản lý/duyệt module này). actorOwnEmployeeCode do routes/payroll.js tự tra qua
// findProfileByUsername(appData.employeeProfiles, actorUsername) rồi truyền vào — tham số tuỳ chọn ở
// cuối để KHÔNG phá vỡ các lời gọi test hiện có đang gọi hàm thuần không truyền tham số này.
function assertNotSelfAdjustingPayslip(payslip, actorOwnEmployeeCode) {
  if (actorOwnEmployeeCode && payslip.employeeCode === actorOwnEmployeeCode) {
    throw new HttpError(403, 'Bạn không thể tự điều chỉnh dòng lương nhập tay trên phiếu lương của chính mình — cần một người khác có quyền quản lý Lương (hrPayrollManage) thực hiện thay');
  }
}

// Áp 1 dòng điều chỉnh tay lên payslip (mutate tại chỗ) — nếu componentCode đã có dòng tay trước đó thì
// THAY THẾ (amount=0 hoặc rỗng -> caller tự lọc bỏ dòng, xem routes/payroll.js), không cộng dồn nhiều lần
// bấm lưu cùng 1 mã (tránh kế toán bấm lưu 2 lần = cộng đôi tiền).
function applyAdjustPayslipDetail(payslip, payload, actorUsername, taxContext, actorOwnEmployeeCode) {
  assertNotSelfAdjustingPayslip(payslip, actorOwnEmployeeCode);
  const { componentCode, amount, note } = assertValidDetailAdjustment(payload);
  const details = (payslip.details || []).filter(d => !(d.componentCode === componentCode && d.isManualAdjustment));
  if (amount !== 0) details.push({ componentCode, amount, note, isManualAdjustment: true, createdAt: nowVN(), createdBy: actorUsername });
  payslip.details = details;
  recomputePersonalIncomeTax(payslip, taxContext);
  recomputePayslipTotals(payslip);
  payslip.updatedAt = nowVN();
  return payslip;
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): thuế TNCN chỉ được tính ĐÚNG 1 LẦN
// bên trong computeEmployeePayslip() (lúc "Tính Lương Tự Động") — MỌI dòng thu nhập kế toán nhập tay sau
// đó (thưởng KPI, thưởng khác, phụ cấp ăn trưa/điện thoại/chức vụ/ca đêm/ngày lễ) qua
// applyAdjustPayslipDetail()/mergeManualAdjustmentsIntoPayslip() chỉ cộng thẳng vào grossIncome/netPay
// mà KHÔNG hề tính lại thuế — toàn bộ phần thu nhập nhập tay THOÁT THUẾ hoàn toàn, im lặng, không cảnh
// báo gì (rủi ro quyết toán thuế cuối năm lệch với cơ quan thuế).
//
// Tính lại bằng ĐÚNG công thức gốc ở computeEmployeePayslip() — thu nhập chịu thuế = TỔNG dòng INCOME
// (nay gồm cả dòng nhập tay) trừ BHXH/BHYT/BHTN + trừ nghỉ không lương + giảm trừ bản thân + giảm trừ
// người phụ thuộc — rồi thay thế dòng PERSONAL_INCOME_TAX tự tính cũ. Các dòng KHẤU TRỪ nhập tay (tạm
// ứng/phạt) CỐ Ý không làm giảm thu nhập chịu thuế (đúng bản chất: đó là khoản thu hồi/kỷ luật, không
// phải khoản miễn trừ thuế) — khớp đúng công thức gốc vốn chỉ trừ BH + nghỉ không lương.
//
// taxContext = { rateConfig, dependentCount } do CALLER (routes/payroll.js) đọc sẵn và truyền vào — file
// này không tự đọc DB. THIẾU taxContext (lượt gọi cũ/không có cấu hình) -> KHÔNG tự bịa số, chỉ gắn cờ
// cảnh báo taxRecalcPending=true lên phiếu để kế toán biết thuế chưa phản ánh phần nhập tay.
function recomputePersonalIncomeTax(payslip, taxContext) {
  if (payslip.kind === 'MONTH13') return payslip; // thưởng tháng 13 ghi trước thuế, kế toán gộp thuế vào tháng trả thưởng
  const details = payslip.details || [];
  const hasManualIncome = details.some(d => d.isManualAdjustment && PAYROLL_COMPONENTS[d.componentCode]?.type === 'INCOME');
  const rateConfig = taxContext?.rateConfig;
  if (!rateConfig) {
    if (hasManualIncome) payslip.taxRecalcPending = true;
    return payslip;
  }
  const insuranceAmount = details
    .filter(d => ['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE'].includes(d.componentCode))
    .reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const unpaidLeaveAmount = details
    .filter(d => ['UNPAID_LEAVE_DEDUCT', 'KPI_DEDUCT'].includes(d.componentCode))
    .reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const dependentCount = Number(taxContext?.dependentCount) || 0;
  const grossIncome = sumDetails(details, 'INCOME');
  const taxableBase = grossIncome - taxFreeOf(details) - insuranceAmount - unpaidLeaveAmount
    - (Number(rateConfig.personalDeduction) || 0) - dependentCount * (Number(rateConfig.dependentDeduction) || 0);
  const tax = computeTaxFromBrackets(taxableBase, rateConfig.taxBrackets);
  const rest = details.filter(d => d.componentCode !== 'PERSONAL_INCOME_TAX');
  if (tax !== 0) {
    rest.push({
      componentCode: 'PERSONAL_INCOME_TAX', amount: tax,
      note: `Thu nhập chịu thuế ${Math.max(0, Math.round(taxableBase)).toLocaleString('vi-VN')}đ (${dependentCount} người phụ thuộc)${hasManualIncome ? ' — đã tính lại sau điều chỉnh tay' : ''}`,
      isManualAdjustment: false, createdAt: nowVN()
    });
  }
  payslip.details = rest;
  payslip.taxRecalcPending = false;
  return payslip;
}

function recomputePayslipTotals(payslip) {
  const details = payslip.details || [];
  payslip.grossIncome = Math.round(sumDetails(details, 'INCOME'));
  payslip.totalDeduction = Math.round(sumDetails(details, 'DEDUCTION'));
  payslip.netPay = payslip.grossIncome - payslip.totalDeduction;
  return payslip;
}

// Gộp lại các dòng ĐIỀU CHỈNH TAY (isManualAdjustment=true, xem applyAdjustPayslipDetail()) từ payslip
// CŨ vào payslip vừa tính lại tự động — PHÁT HIỆN ở đợt audit chuyên sâu lần 2: POST /periods/:id/calculate
// (routes/payroll.js) xoá HẲN mọi payslip cũ của kỳ rồi dựng lại HOÀN TOÀN MỚI từ computeEmployeePayslip()
// (chỉ có các dòng TỰ ĐỘNG isManualAdjustment=false) — kế toán cần tính lại CHỈ 1 người (VD thêm nhân
// viên mới sót/sửa lỗi chấm công) buộc phải chạy lại CẢ KỲ, xoá sạch luôn phụ cấp/thưởng/tạm ứng/phạt đã
// nhập tay cho MỌI nhân viên KHÁC trong kỳ đó — mất dữ liệu tài chính đã chốt mà không hề cảnh báo.
// taxContext (bổ sung 10/2026): xem recomputePersonalIncomeTax() — gộp lại dòng thu nhập nhập tay cũng
// phải tính lại thuế TNCN y như lúc kế toán vừa nhập dòng đó, nếu không mỗi lần "Tính Lương" lại cho cả
// kỳ sẽ khôi phục đúng lỗ hổng "thu nhập nhập tay thoát thuế".
function mergeManualAdjustmentsIntoPayslip(record, manualDetails, taxContext) {
  if (!manualDetails || !manualDetails.length) return record;
  record.details = [...record.details, ...manualDetails];
  recomputePersonalIncomeTax(record, taxContext);
  return recomputePayslipTotals(record);
}

module.exports = {
  lastContractOf, MONTH_13, nowVN, pushHistory, PERIOD_STATUSES, LOCKED_PAYROLL_STATUSES, PAYROLL_COMPONENTS, MANUAL_COMPONENT_CODES, findLockedPayrollPeriodForDate, findLockedPayrollPeriodInRange,
  defaultRateConfig, canManagePayroll, canApprovePayroll, canViewAllPayroll,
  computeTaxFromBrackets, periodDateRange, computeEmployeePayslip, defaultPayslip,
  assertValidNewPeriod, defaultPeriod, assertCanDeletePeriod,
  applySubmitForApproval, applyApprove, applyReject, applyFinalize, applyPublish, applyReopen,
  assertNotSelfAdjustingPayslip,
  assertValidDetailAdjustment, applyAdjustPayslipDetail, mergeManualAdjustmentsIntoPayslip,
  recomputePersonalIncomeTax, recomputePayslipTotals
};
