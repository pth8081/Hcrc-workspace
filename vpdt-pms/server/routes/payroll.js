// routes/payroll.js — Module Lương (Nhân Sự > Lương). Route RIÊNG (không qua GET /api/data chung) vì
// payslips là dữ liệu nhạy cảm nhất hệ thống (Mục 11 tài liệu gốc) — mọi lượt đọc payslip của người khác
// PHẢI qua đúng 1 trong 2 cửa có kiểm tra rõ ràng ở đây: (a) hrPayrollManage/hrPayrollApprove xem TOÀN
// BỘ payslip trong 1 kỳ (GET /periods/:id/payslips), (b) chính nhân viên xem CỦA MÌNH qua /my-payslips*
// — employeeCode LUÔN suy ra từ req.freshUser.username (qua employeeProfiles liên kết), KHÔNG BAO GIỜ
// nhận employeeCode/periodId đối tượng từ query/param để tự ý tra người khác (nguyên tắc IDOR-safe nêu
// rõ ở Mục 10 tài liệu gốc). KHÔNG có endpoint PDF server-side — xuất PDF làm ở CLIENT bằng jsPDF+
// html2canvas (đúng pattern đã dùng cho các phiếu/báo cáo khác trong hệ thống, xem module-luong.js).
const { requireHrPin } = require('../lib/hrPin');
const express = require('express');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAllAppData, getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, insertRecord, deleteRecordById, deleteRecordForCollection, replaceRecordsInCollection, withLockedRecordForCollection, withLockedRecordById, withAppLock } = require('../lib/recordStore');
const { queryAttendance } = require('../lib/attendanceStore');
const { findProfileByUsername } = require('../lib/employeeProfile');
const { dependentsIn } = require('../lib/hrMovement');
const { notifyUsers } = require('../lib/notifications');
const rehire = require('../lib/rehire');
const { queryOvertime } = require('../lib/overtimeStore');
const payroll = require('../lib/payroll');
const payrollKpi = require('../lib/payrollKpi');
const kpiRoutes = require('./payrollKpi');
const { isDoubled } = require('../lib/payrollAllowance');
const contractRoutes = require('./payrollContract');
const workRoutes = require('./payrollWork');
const { ratesOf, rateChanges, describeRates, taxStale } = require('../lib/payrollContractCheck');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { insertSystemLog } = require('../lib/systemLogStore');

// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): router này TRƯỚC ĐÂY chỉ gác
// requireAuth/blockIfMustChangePassword, KHÔNG kiểm moduleAccess.hrPayroll (Khối 0) — tắt module "Lương"
// cho 1 tài khoản ở màn Phân Quyền KHÔNG cản được họ gọi thẳng API nếu còn quyền dữ liệu chi tiết
// (hrPayrollManage/hrPayrollApprove...), khác hẳn Hồ Sơ Nhân Sự đã gác đúng ở vòng 1 (xem
// requireHrProfileModuleAccess() ở routes/employeeProfile.js). hasModuleAccessServer() đã sẵn có đúng
// entry 'hrPayroll' (MODULE_ACCESS_PARENTS, lib/recordViewScope.js) — chỉ thiếu chỗ gọi.
function requireHrPayrollModuleAccess(req, res, next) {
  if (!hasModuleAccessServer(req.freshUser, 'hrPayroll')) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
  }
  next();
}
router.use(requireAuth, blockIfMustChangePassword, requireHrPayrollModuleAccess);
router.post('/periods/:id/approve', requireApprovalGrant());

const monthOf = (period) => `${period.periodYear}-${String(Math.min(12, period.periodMonth)).padStart(2, '0')}`; // tháng 13 tính theo tháng 12
function requireManage(req, res, next) {
  if (!payroll.canManagePayroll(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền quản lý Lương' });
  next();
}
function requireViewAll(req, res, next) {
  if (!payroll.canViewAllPayroll(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền xem dữ liệu Lương' });
  next();
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026, dữ liệu lương là nhạy cảm nhất hệ thống): ghi log mọi thao
// tác THAY ĐỔI (không log các GET xem) để đối chiếu khi cần — song song với việc bỏ quyền admin mặc định
// khỏi hrPayrollManage/hrPayrollApprove (xem lib/payroll.js).
function logPayrollAction(req, actionType, targetObject, description) {
  insertSystemLog({
    username: req.freshUser.username, fullName: req.freshUser.name || req.freshUser.username, ipAddress: req.ip,
    module: 'PAYROLL', actionType, targetObject, description, status: 'SUCCESS'
  }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (Lương):', e.message));
}

async function buildComputationAppData(req, period) {
  const { start, end } = payroll.periodDateRange(period);
  const [plainAppData, laborContracts, attendanceRecords, hrProcesses, overtimeRequests, leaveRequests] = await Promise.all([
    getAllAppData(), getAllForCollection('laborContracts'), queryAttendance({ from: start, to: end }), getAllForCollection('hrProcesses'),
    queryOvertime({ payMonth: `${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}`, statuses: ['SETTLED'], settlement: 'PAY', allowMissing: true }), getAllForCollection('leaveRequests')
  ]);
  const rateConfig = Object.assign(payroll.defaultRateConfig(), plainAppData.payrollRateConfig || {});
  const appData = Object.assign({}, plainAppData, { laborContracts, attendanceRecords, hrProcesses, overtimeRequests, leaveRequests, users: req.allUsers });
  return { appData, rateConfig };
}

// ===== Cấu hình % BHXH/BHYT/BHTN, biểu thuế, trần đóng BH, ngày công chuẩn — xem điều chỉnh #4
// lib/payroll.js. Route RIÊNG (không qua /api/data) để cho phép hrPayrollManage sửa (KHÔNG chỉ admin —
// kế toán trưởng có thể không phải admin hệ thống) trong khi vẫn chặn user thường qua /api/data (xem
// ADMIN_ONLY_WRITE_KEYS ở routes/data.js). =====
router.get('/rate-config', requireViewAll, async (req, res) => {
  try {
    const data = await getAllAppData();
    res.json({ config: Object.assign(payroll.defaultRateConfig(), data.payrollRateConfig || {}) });
  } catch (err) { sendCatchError(res, err, 'GET /api/payroll/rate-config'); }
});
router.put('/rate-config', requireManage, async (req, res) => {
  try {
    const body = req.body || {}, saved = Object.assign(payroll.defaultRateConfig(), (await getAppDataValue('payrollRateConfig')) || {}), keep = (k) => (body[k] === undefined ? Number(saved[k]) : body[k] === '' || body[k] === null ? NaN : Number(body[k])); // màn cũ chưa có ô thì giữ số đang lưu
    const next = Object.assign(payroll.defaultRateConfig(), {
      insuranceOffDays: keep('insuranceOffDays'),
      probationNoInsuranceFrom: String((body.probationNoInsuranceFrom === undefined ? saved.probationNoInsuranceFrom : body.probationNoInsuranceFrom) || ''),
      bhxhPercent: Number(body.bhxhPercent), bhytPercent: Number(body.bhytPercent), bhtnPercent: Number(body.bhtnPercent),
      bhxhCap: Number(body.bhxhCap), personalDeduction: Number(body.personalDeduction), dependentDeduction: Number(body.dependentDeduction),
      standardWorkDaysHo: Number(body.standardWorkDaysHo), standardWorkDaysStore: Number(body.standardWorkDaysStore),
      standardHoursPerDay: Number(body.standardHoursPerDay),
      otMultiplierNormal: Number(body.otMultiplierNormal), otMultiplierWeekend: Number(body.otMultiplierWeekend), otMultiplierHoliday: Number(body.otMultiplierHoliday),
      taxBrackets: Array.isArray(body.taxBrackets) && body.taxBrackets.length ? body.taxBrackets.map(b => ({
        upTo: b.upTo === null || b.upTo === '' ? null : Number(b.upTo), rate: Number(b.rate)
      })) : payroll.defaultRateConfig().taxBrackets,
      updatedAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }), updatedBy: req.freshUser.username
    });
    for (const [k, v] of Object.entries(next)) {
      if (['taxBrackets', 'updatedAt', 'updatedBy', 'probationNoInsuranceFrom'].includes(k)) continue;
      if (!Number.isFinite(v) || v < 0) return res.status(400).json({ error: `Giá trị "${k}" không hợp lệ` });
    }
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): vòng kiểm ở trên chỉ chặn
    // số âm/không phải số — CHO QUA số 0 cho các hằng số dùng làm MẪU SỐ khi tính lương
    // (standardWorkDaysHo/Store, standardHoursPerDay: dailyRate = baseSalary / standardDays, hourlyRate =
    // dailyRate / standardHoursPerDay — xem computeEmployeePayslip()). Đặt 0 làm mọi phiếu lương của kỳ
    // ra Infinity/NaN (lương làm thêm giờ, trừ nghỉ không lương...) mà không có cảnh báo nào. Cũng không
    // có TRẦN cho % BHXH/BHYT/BHTN — gõ nhầm 800 thay vì 8 thì trừ gấp 100 lần lương bảo hiểm.
    const POSITIVE_ONLY_KEYS = {
      standardWorkDaysHo: 'Ngày công chuẩn (Khối Văn Phòng)',
      standardWorkDaysStore: 'Ngày công chuẩn (Siêu Thị)',
      standardHoursPerDay: 'Số giờ công chuẩn/ngày'
    };
    for (const [k, label] of Object.entries(POSITIVE_ONLY_KEYS)) {
      if (!(next[k] > 0)) return res.status(400).json({ error: `"${label}" phải lớn hơn 0 (giá trị này được dùng làm mẫu số khi tính lương ngày/giờ)` });
    }
    if ((next.standardWorkDaysStore < 20 || next.standardWorkDaysStore > 30) && next.standardWorkDaysStore !== Number(saved.standardWorkDaysStore)) return res.status(400).json({ error: 'Ngày công chuẩn Siêu Thị là số công của tháng 30 ngày, phải từ 20 đến 30' });
    if (next.probationNoInsuranceFrom && !/^20\d\d-(0[1-9]|1[0-2])$/.test(next.probationNoInsuranceFrom)) return res.status(400).json({ error: 'Vui lòng chọn tháng lương bắt đầu không trích bảo hiểm người thử việc' });
    if (next.insuranceOffDays > 31) return res.status(400).json({ error: 'Số ngày nghỉ để không trích bảo hiểm phải từ 0 đến 31 (0 = luôn trích)' });
    const PERCENT_KEYS = { bhxhPercent: 'BHXH', bhytPercent: 'BHYT', bhtnPercent: 'BHTN' };
    for (const [k, label] of Object.entries(PERCENT_KEYS)) {
      if (next[k] > 100) return res.status(400).json({ error: `Tỷ lệ ${label} phải nằm trong khoảng 0-100%` });
    }
    for (const b of next.taxBrackets) {
      if (!Number.isFinite(b.rate) || b.rate < 0 || b.rate > 100) return res.status(400).json({ error: 'Bậc thuế TNCN không hợp lệ' });
      if (b.upTo !== null && (!Number.isFinite(b.upTo) || b.upTo <= 0)) return res.status(400).json({ error: 'Ngưỡng bậc thuế TNCN không hợp lệ' });
    }
    await withLockedAppDataValue('payrollRateConfig', () => next);
    logPayrollAction(req, 'RATE_CONFIG_UPDATE', 'payrollRateConfig', `Cập nhật cấu hình tính lương. Không trích bảo hiểm: ${next.insuranceOffDays ? `nghỉ từ ${next.insuranceOffDays} ngày` : 'không áp dụng'}. Người thử việc: ${next.probationNoInsuranceFrom ? `không trích từ lương tháng ${next.probationNoInsuranceFrom.split('-').reverse().join('/')}` : 'có trích'}`);
    res.json({ ok: true, config: next });
  } catch (err) { sendCatchError(res, err, 'PUT /api/payroll/rate-config'); }
});

// ===== Tính lương tự động cho toàn bộ nhân viên ACTIVE trong kỳ — GHI ĐÈ mọi payslip cũ của kỳ này
// (chỉ cho phép khi kỳ đang DRAFT — xem payroll.assertTransition), CẢNH BÁO client trước khi gọi nếu đã
// có điều chỉnh tay (client tự kiểm tra period.employeeCount > 0 trước khi hỏi lại người dùng). =====
// Xoá kỳ lương tạo nhầm (sai tháng/năm/tên) — CHỈ khi còn DRAFT và chưa từng tính lương (assertCanDeletePeriod()
// ở lib/payroll.js). Kỳ đã tính/qua bất kỳ bước duyệt nào phải giữ lại làm lịch sử, không xoá được.
router.post('/periods/:id/delete', requireManage, async (req, res) => {
  const periodId = Number(req.params.id);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const periods = await getAllForCollection('payrollPeriods');
    const period = periods.find(p => p.id === periodId);
    if (!period) return res.status(404).json({ error: 'Không tìm thấy kỳ lương' });
    await deleteRecordForCollection('payrollPeriods', periodId, (item) => payroll.assertCanDeletePeriod(item), { username: req.freshUser.username, name: req.freshUser.name });
    logPayrollAction(req, 'PERIOD_DELETE', period.periodName, `Xoá kỳ lương [${period.periodName}] (còn Nháp, chưa từng tính lương)`);
    res.json({ ok: true });
  } catch (err) { sendCatchError(res, err, `POST /api/payroll/periods/${req.params.id}/delete`); }
});

// Hồ sơ được tính trong kỳ lương tháng: đang làm, đang nghỉ dài ngày, và người nghỉ việc ngay trong kỳ.
function profilesOf(appData, period) {
  const { start: periodStart, end: periodEnd } = payroll.periodDateRange(period);
  const activeProfiles = (appData.employeeProfiles || []).filter(p => p.status === 'ACTIVE' || p.status === 'ON_LEAVE');
  const offboardedMidPeriodProfiles = (appData.employeeProfiles || []).filter(p => p.status === 'INACTIVE' &&
    ((appData.hrProcesses || []).some(h => h.processType === 'OFFBOARDING' && h.status === 'COMPLETED' &&
      h.employeeUsername === p.username && h.lastWorkingDate >= periodStart && h.lastWorkingDate <= periodEnd)
      || !!payroll.lastContractOf(p, appData, period)));
  return [...activeProfiles, ...offboardedMidPeriodProfiles];
}
// Kỳ thưởng tháng 13 (lib/payrollKpi.js): cũng giữ dòng Điều Chỉnh nhập tay và chạy trong cùng khoá như Tính Lương.
async function saveMonth13(req, period) {
  const { payslips, skipped } = await kpiRoutes.calculateMonth13(period), old = (await getAllForCollection('payslips')).filter(p => p.periodId === period.id), base = Date.now();
  const manual = new Map(old.map(p => [p.employeeCode, (p.details || []).filter(d => d.isManualAdjustment)]));
  const kept = new Set(payslips.map(x => x.employeeCode)), money = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`, lost = [];
  for (const [code, lines] of manual) if (lines.length && !kept.has(code)) { const note = `Đã bỏ dòng Điều Chỉnh nhập tay: ${lines.map(d => `${payroll.PAYROLL_COMPONENTS[d.componentCode]?.label || d.componentCode} ${money(d.amount)}`).join(', ')}`, at = skipped.findIndex(x => x.employeeCode === code), s = at < 0 ? { employeeCode: code, reason: note } : skipped.splice(at, 1)[0]; if (at >= 0) s.reason = `${note}. ${s.reason}`; skipped.unshift(s); lost.push(`${code}: ${note}`); } // đưa lên đầu để không bị khuất
  payslips.forEach((record, i) => { record.id = base + i; payroll.mergeManualAdjustmentsIntoPayslip(record, manual.get(record.employeeCode)); });
  await replaceRecordsInCollection('payslips', old.map(p => p.id), payslips);
  const updated = await withLockedRecordForCollection('payrollPeriods', period.id, (p) => {
    if (p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ lương không còn ở trạng thái Nháp — có thể vừa được người khác thao tác');
    const at = payroll.nowVN(), sum = (f) => payslips.reduce((t, x) => t + x[f], 0);
    return { ...p, calculatedAtMs: base, employeeCount: payslips.length, skippedCount: skipped.length, totalGross: sum('grossIncome'), totalNet: sum('netPay'), updatedAt: at, updatedBy: req.freshUser.username,
      history: [...(p.history || []), { action: 'CALCULATED', by: req.freshUser.username, byName: req.freshUser.name, time: at, detail: `Tính thưởng tháng 13: ${payslips.length} nhân viên${skipped.length ? `, ${skipped.length} người không có thưởng` : ''}${lost.length ? `. ${lost.join('; ')}` : ''}` }] };
  });
  return { updated, skipped, computedCount: payslips.length };
}
kpiRoutes.mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, log: logPayrollAction });
contractRoutes.mount(router, { requireViewAll, profilesOf });
require('./payrollAllowance').mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, log: logPayrollAction });

// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): route này TRƯỚC ĐÂY đọc
// period.status/existingPayslips NGOÀI mọi khoá — 2 lượt bấm "Tính Lương Tự Động" gần như đồng thời
// (double-click, hoặc 2 kế toán cùng bấm) đều đọc existingPayslips=[cũ] TRƯỚC KHI lượt kia kịp ghi xong,
// nên cả 2 đều gọi replaceRecordsInCollection() với cùng danh sách id cần xoá — lượt sau KHÔNG xoá được
// payslip lượt trước vừa ghi (đã đổi id khác), kết quả NHÂN ĐÔI toàn bộ phiếu lương của kỳ. Bọc TOÀN BỘ
// route trong withAppLock() (cùng khuôn checklistTemplates/:id/activate ở routes/checklist.js) để 2 lượt
// gọi đồng thời tự xếp hàng tuần tự — đọc lại period.status/existingPayslips ĐÚNG BÊN TRONG khoá này.
// record.id = Date.now() + idSeq: khoá đã đủ chặn 2 lượt TÍNH chạy chồng nhau nên không còn rủi ro trùng
// id giữa 2 lượt gọi lệch nhau vài mili-giây (mỗi lượt luôn thấy Date.now() mới nhất của chính nó, không
// còn interleave với lượt khác) — giữ nguyên công thức cũ.
async function calculatePeriod(req, periodId, ready = null) {
    const { updated, allowanceDoubled, lowInsured, skipped, computedCount, kpiOn, kpiMissing, longLeave } = await withAppLock(`payroll_calculate:${periodId}`, async () => {
      const periods = await getAllForCollection('payrollPeriods');
      const period = periods.find(p => p.id === periodId);
      if (!period) throw new HttpError(404, 'Không tìm thấy kỳ lương');
      if (period.status !== 'DRAFT') throw new HttpError(409, 'Chỉ tính lương được khi kỳ đang ở trạng thái Nháp');

      if (payrollKpi.isMonth13(period)) return saveMonth13(req, period);

      const calculatedAtMs = Date.now(); // lấy TRƯỚC khi đọc dữ liệu: đơn làm thêm chốt trong lúc đang tính thì vẫn phải tính lại
      const { appData, rateConfig } = await buildComputationAppData(req, period);
      // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: chỉ lọc status==='ACTIVE' bỏ sót HOÀN TOÀN nhân viên vừa
      // hoàn tất Offboarding NGAY TRONG kỳ lương (nghỉ giữa tháng, status đã chuyển INACTIVE trước khi HR
      // bấm "Tính Lương") — không có payslip nào cho những ngày đã làm việc trước khi nghỉ. Bổ sung nhánh
      // INACTIVE có Offboarding COMPLETED với lastWorkingDate rơi trong kỳ (computeEmployeePayslip() tự xử
      // lý nhánh này, xem lib/payroll.js) — LƯU Ý: hệ thống KHÔNG tự bịa công thức trừ lương tương ứng
      // những ngày sau lastWorkingDate, payslip sinh ra sẽ có ghi chú để kế toán tự rà soát/điều chỉnh.
      const kpiOn = payrollKpi.applies(payrollKpi.resolveConfig(appData[payrollKpi.CONFIG_KEY]), period), kpiCtx = kpiOn ? await kpiRoutes.monthlyContext(appData, period, req.allUsers) : null; let kpiMissing = 0;
      // LỖI ĐÃ VÁ (re-audit lần 6, mức Trung Bình — "Tính Lương Tự Động bỏ sót nhân viên ON_LEAVE"):
      // trước đây chỉ lọc status==='ACTIVE' — nhân viên ON_LEAVE ("Nghỉ dài hạn", xem
      // assertValidManualStatusTransition()/lib/employeeProfile.js — vẫn LÀ nhân sự công ty THẬT, chỉ
      // tạm không đi làm, cùng nhóm "activeLike" với ACTIVE ở summarizeHeadcount()) không rơi vào
      // activeProfiles LẪN offboardedMidPeriodProfiles bên dưới — biến mất HOÀN TOÀN khỏi cả kết quả
      // tính lương VÀ skippedList, không ai biết kỳ này "quên" tính cho họ. resolveWorkModelForEmployeeCode()
      // (lib/attendance.js) đã CỐ Ý không chặn ON_LEAVE (chỉ chặn INACTIVE, xem chú thích ở đó) nên đưa
      // họ vào đây an toàn — computeEmployeePayslip() tính dựa trên attendanceRecords thật trong kỳ
      // (LEAVE_UNPAID/LEAVE_PAID... nếu có) đúng như mọi nhân viên ACTIVE khác; nếu hồ sơ chưa liên kết
      // tài khoản (hiếm, vì ON_LEAVE luôn từng là ACTIVE có tài khoản trước đó) sẽ tự rơi vào skippedList
      // với lý do rõ ràng ("Không xác định được mô hình chấm công") — không còn im lặng biến mất.
      const confirmed = period.payByWork ? ready || await workRoutes.confirmedWork(req, period, appData, rateConfig, profilesOf(appData, period)) : null; if (confirmed) appData.payWork = confirmed.map; // v34.02: công Nhân Sự đã xác nhận
      const skippedList = [];
      const computedList = [];
      let turn = 0;
      for (const profile of profilesOf(appData, period)) {
        if (++turn % 50 === 0) await new Promise(f => setImmediate(f)); // nhường yêu cầu khác
        const result = payroll.computeEmployeePayslip(profile.employeeCode, period, appData, rateConfig);
        if (result.skipped) { skippedList.push({ employeeCode: profile.employeeCode, reason: result.reason }); continue; }
        if (kpiCtx) { payrollKpi.applyMonthly(result, kpiCtx.infoOf(result.employeeCode, result.employeeUsername, result.details), { rateConfig, dependentCount: dependentsIn(profile, monthOf(period)) }); if (result.kpi.missing && !result.kpi.off) kpiMissing++; }
        computedList.push(result);
      }

      // Đơn làm thêm đã chốt cho kỳ này mà người đó không có phiếu lương: phải báo, không để mất tiền trong im lặng.
      const paidCodes = new Set(computedList.map(x => x.employeeCode)), unpaidOt = new Map();
      for (const r of appData.overtimeRequests) if (!paidCodes.has(r.employeeCode)) unpaidOt.set(r.employeeCode, (unpaidOt.get(r.employeeCode) || 0) + (Number(r.result?.weighted) || 0));
      for (const [employeeCode, hours] of unpaidOt) skippedList.push({ employeeCode, reason: `Còn ${String(Math.round(hours * 100) / 100).replace('.', ',')} giờ làm thêm quy đổi đã chốt cho kỳ này nhưng không có phiếu lương, vui lòng xử lý riêng` });

      const existingPayslips = (await getAllForCollection('payslips')).filter(p => p.periodId === periodId);
      // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: tính lại CẢ KỲ (VD chỉ để sửa/thêm 1 người) trước đây xoá
      // trắng LUÔN mọi dòng "Điều chỉnh dòng lương" (phụ cấp/thưởng/tạm ứng/phạt nhập tay, isManualAdjustment)
      // đã chốt cho MỌI nhân viên KHÁC trong kỳ — giữ lại bằng cách gom trước rồi gộp lại vào payslip mới
      // (xem mergeManualAdjustmentsIntoPayslip() ở lib/payroll.js).
      const manualAdjustmentsByEmployee = new Map();
      for (const old of existingPayslips) {
        const manualLines = (old.details || []).filter(d => d.isManualAdjustment);
        if (manualLines.length) manualAdjustmentsByEmployee.set(old.employeeCode, manualLines);
      }
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): trước đây xoá từng
      // payslip cũ rồi insert từng phiếu mới bằng N lệnh RIÊNG LẺ, KHÔNG atomic — lỗi ở giữa chừng làm
      // MẤT TRẮNG phần dữ liệu lương chưa kịp ghi lại (payslips xoá KHÔNG qua Thùng Rác). Nay gom cả
      // "xoá cũ + ghi mới" vào ĐÚNG 1 giao dịch SQL, rollback toàn bộ nếu lỗi — xem
      // lib/recordStore.js::replaceRecordsInCollection().
      let idSeq = 0;
      const newPayslips = computedList.map((computed) => {
        const record = payroll.defaultPayslip(period, computed);
        if (computed.kpi) record.kpi = computed.kpi;
        payroll.mergeManualAdjustmentsIntoPayslip(record, manualAdjustmentsByEmployee.get(computed.employeeCode), {
          rateConfig,
          dependentCount: dependentsIn((appData.employeeProfiles || []).find(p => p.employeeCode === computed.employeeCode), monthOf(period))
        });
        record.id = Date.now() + (idSeq++);
        return record;
      });
      const allowanceDoubled = newPayslips.filter(p => isDoubled(p.details)).map(p => p.employeeCode);
      await replaceRecordsInCollection('payslips', existingPayslips.map(p => p.id), newPayslips);

      const totalGross = computedList.reduce((s, c) => s + c.grossIncome, 0);
      const totalNet = computedList.reduce((s, c) => s + c.netPay, 0);
      const updatedPeriod = await withLockedRecordForCollection('payrollPeriods', periodId, (p) => {
        if (p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ lương không còn ở trạng thái Nháp — có thể vừa được người khác thao tác');
        const newRates = p.employeeCount ? rateChanges(p, rateConfig) : []; // tính lại bằng cấu hình khác lần trước: ghi vào lịch sử để người duyệt thấy
        if (confirmed) p.calcWorkSign = confirmed.sign; p.calculatedAtMs = calculatedAtMs; p.calcRates = ratesOf(rateConfig); p.employeeCount = computedList.length; p.skippedCount = skippedList.length; p.longLeaveCount = computedList.filter(x => x.longLeave).length;
        p.totalGross = Math.round(totalGross); p.totalNet = Math.round(totalNet);
        p.history = [...(p.history || []), {
          action: 'CALCULATED', by: req.freshUser.username, byName: req.freshUser.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
          detail: `Tính lương tự động: ${computedList.length} nhân viên${skippedList.length ? `, bỏ qua ${skippedList.length} người (xem chi tiết)` : ''}${kpiOn ? `. Đã trừ theo KPI${kpiMissing ? `, ${kpiMissing} người chưa có KPI nên chưa trừ` : ''}` : ''}${newRates.length ? `. Cấu Hình Lương khác lần tính trước: ${describeRates(newRates)}` : ''}`
        }];
        p.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); p.updatedBy = req.freshUser.username;
        return p;
      });
      return { updated: updatedPeriod, allowanceDoubled, lowInsured: computedList.filter(x => x.lowInsured).map(x => x.employeeCode), skipped: skippedList, computedCount: computedList.length, kpiOn, kpiMissing, longLeave: computedList.filter(x => x.longLeave).map(x => ({ employeeCode: x.employeeCode, ...x.longLeave })) };
    });
    logPayrollAction(req, 'CALCULATE', String(periodId), `Tính lương tự động kỳ #${periodId}: ${computedCount} nhân viên${skipped.length ? `, bỏ qua ${skipped.length} người` : ''}`);
    return { ok: true, item: updated, allowanceDoubled: allowanceDoubled || [], lowInsured: lowInsured || [], skipped, kpiOn: !!kpiOn, kpiMissing: kpiMissing || 0, longLeave: longLeave || [] };
}
router.post('/periods/:id/calculate', requireManage, async (req, res) => {
  const periodId = Number(req.params.id);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try { res.json(await calculatePeriod(req, periodId)); } catch (err) { sendCatchError(res, err, `payroll/periods/${req.params.id}/calculate`); }
});
workRoutes.mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, calculate: calculatePeriod, log: logPayrollAction });

// Điều chỉnh 1 dòng thành phần lương NHẬP TAY của 1 payslip (thưởng/phạt/tạm ứng/phụ cấp phát sinh) —
// CHỈ trong lúc kỳ đang DRAFT (rà soát trước khi gửi duyệt, xem Mục 3 bước [3] tài liệu gốc).
router.patch('/payslips/:id/details', requireManage, async (req, res) => {
  const payslipId = Number(req.params.id);
  if (!Number.isFinite(payslipId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const periods = await getAllForCollection('payrollPeriods');
    // taxContext — cấu hình thuế/giảm trừ + số người phụ thuộc của ĐÚNG nhân viên này, để tính LẠI thuế
    // TNCN ngay sau khi điều chỉnh làm đổi thu nhập chịu thuế (xem recomputePersonalIncomeTax() ở
    // lib/payroll.js — trước đây thu nhập nhập tay thoát thuế hoàn toàn).
    const appData = await getAllAppData();
    const rateConfig = Object.assign(payroll.defaultRateConfig(), appData.payrollRateConfig || {});
    // LỖI ĐÃ VÁ (re-audit lần 10, mức Cao): tra employeeCode của CHÍNH actor (nếu có hồ sơ liên kết) để
    // applyAdjustPayslipDetail() chặn tự điều chỉnh dòng lương trên phiếu của chính mình — xem
    // assertNotSelfAdjustingPayslip() (lib/payroll.js).
    const actorOwnEmployeeCode = findProfileByUsername(appData.employeeProfiles, req.freshUser.username)?.employeeCode || null;
    const result = await withLockedRecordById('payslips', payslipId, (payslip) => {
      const period = periods.find(p => p.id === payslip.periodId);
      if (!period || period.status !== 'DRAFT') throw new HttpError(409, 'Chỉ điều chỉnh được khi kỳ lương đang ở trạng thái Nháp');
      // Thuế tính lại bằng đúng bộ số của lần Tính Lương cuối, không trộn với cấu hình đổi sau đó (v33.39).
      const dependentCount = dependentsIn((appData.employeeProfiles || []).find(p => p.employeeCode === payslip.employeeCode), monthOf(period));
      if (!period.calcRates && taxStale(payslip, rateConfig, dependentCount)) throw new HttpError(409, 'Cấu Hình Lương hoặc số người phụ thuộc đã đổi sau lần Tính Lương cuối — vui lòng bấm Tính Lương lại trước khi điều chỉnh');
      return payroll.applyAdjustPayslipDetail(payslip, req.body || {}, req.freshUser.username, { rateConfig: { ...rateConfig, ...period.calcRates }, dependentCount: payslip.payBasis?.dependents ?? dependentCount }, actorOwnEmployeeCode);
    });
    logPayrollAction(req, 'ADJUST_PAYSLIP', String(payslipId), 'Điều chỉnh dòng lương nhập tay của phiếu lương');
    res.json({ ok: true, item: result });
  } catch (err) { sendCatchError(res, err, `payroll/payslips/${req.params.id}/details`); }
});

router.get('/periods/:id/payslips', requireViewAll, async (req, res) => {
  const periodId = Number(req.params.id);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const all = await getAllForCollection('payslips');
    res.json({ payslips: all.filter(p => p.periodId === periodId) });
  } catch (err) { sendCatchError(res, err, `payroll/periods/${req.params.id}/payslips`); }
});

function periodTransitionRoute(path, guard, applyFn, historyNoteRequired, actionType) {
  router.post(path, guard, async (req, res) => {
    const periodId = Number(req.params.id);
    if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
    if (historyNoteRequired && (!req.body?.reason || !String(req.body.reason).trim())) {
      return res.status(400).json({ error: 'Vui lòng nhập lý do' });
    }
    try {
      // req.freshUser (5º tham số, LỖI ĐÃ VÁ #14) — thêm để applyApprove() biết actor có phải admin
      // không (bypass tự duyệt) mà không đổi chữ ký các applyFn khác đang chỉ dùng 4 tham số đầu.
      const updated = await withLockedRecordForCollection('payrollPeriods', periodId, (period) =>
        applyFn(period, req.freshUser.username, req.freshUser.name, req.body?.reason, req.freshUser, req.body)
      );
      logPayrollAction(req, actionType, String(periodId), `${actionType} kỳ lương #${periodId}${req.body?.reason ? ` — Lý do: ${req.body.reason}` : ''}`);
      res.json({ ok: true, item: updated });
    } catch (err) { sendCatchError(res, err, `payroll${path.replace(':id', req.params.id)}`); }
  });
}
periodTransitionRoute('/periods/:id/submit', [requireManage, contractRoutes.calculateLock, workRoutes.workGate('DRAFT', 'vui lòng vào Rà Soát Công, xác nhận lại để tính lương theo số mới', { buildComputationAppData, profilesOf }), kpiRoutes.freshGate('DRAFT', 'vui lòng bấm Tính Lương lại trước khi gửi duyệt'), contractRoutes.contractGate('DRAFT', 'vui lòng bấm Tính Lương lại trước khi gửi duyệt', profilesOf)], async (p, u, n, reason, actor, body) => {
  const payslips = (await getAllForCollection('payslips')).filter(s => s.periodId === p.id);
  payroll.applySubmitForApproval(p, u, n, payslips, body?.confirmLongLeave);
  const kept = body?.contractKept; delete p.contractKept;
  if (kept) { p.contractKept = { ...kept, by: u, byName: n, at: p.updatedAt }; Object.assign(p.history.at(-1), { detail: `${p.history.at(-1).detail}. Giữ số đã tính dù ${[kept.rates.length ? `Cấu Hình Lương đã đổi (${kept.rates.join(', ')})` : '', kept.codes.length ? `số của ${kept.codes.length} người đã đổi (${kept.codes.slice(0, 10).join(', ')}${kept.codes.length > 10 ? '...' : ''})` : ''].filter(Boolean).join(' và ')}. Lý do: ${kept.reason}`.slice(0, 700) }); }
  return p;
}, false, 'SUBMIT');
periodTransitionRoute('/periods/:id/approve', [(req, res, next) => {
  if (!payroll.canApprovePayroll(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền duyệt kỳ lương' });
  next();
}, workRoutes.workGate('PENDING_APPROVAL', 'vui lòng Từ Chối để Nhân Sự xác nhận công lại', { buildComputationAppData, profilesOf }), kpiRoutes.freshGate('PENDING_APPROVAL', 'vui lòng Từ Chối để kế toán bấm Tính Lương lại rồi gửi duyệt lại'), contractRoutes.contractGate('PENDING_APPROVAL', 'vui lòng Từ Chối để kế toán bấm Tính Lương lại rồi gửi duyệt lại', profilesOf)], (p, u, n, reason, actorUser) => payroll.applyApprove(p, u, n, actorUser), false, 'APPROVE');
// PHÁT HIỆN (đợt rà soát theo kịch bản test chuyên sâu, LUONG-04): route này TRƯỚC ĐÂY thiếu tham số
// `historyNoteRequired=true` (khác /reopen ngay dưới) — periodTransitionRoute() chỉ bắt buộc `reason`
// khi cờ này bật, nên Từ Chối một kỳ lương KHÔNG cần nhập lý do gì cả, dù applyReject() (lib/payroll.js)
// tự thay bằng 1 câu chung chung "Từ chối — trả về rà soát lại" khi thiếu — kế toán không biết ĐÍCH XÁC
// vì sao bị từ chối để sửa đúng chỗ.
periodTransitionRoute('/periods/:id/reject', (req, res, next) => {
  if (!payroll.canApprovePayroll(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền duyệt kỳ lương' });
  next();
}, (p, u, n, reason) => payroll.applyReject(p, u, n, reason), true, 'REJECT');
periodTransitionRoute('/periods/:id/finalize', requireViewAll, (p, u, n) => payroll.applyFinalize(p, u, n), false, 'FINALIZE');
// LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): mở lại kỳ ĐÃ CÔNG BỐ phải xoá cờ "đã xem" trên từng
// payslip — xem chú thích đầy đủ tại applyReopen() (lib/payroll.js) — để nhân viên thấy lại đúng trạng
// thái "chưa xem" khi kế toán Công Bố lại số liệu đã sửa.
periodTransitionRoute('/periods/:id/reopen', requireManage, async (p, u, n, reason) => {
  const wasPublished = p.status === 'PUBLISHED';
  const updated = payroll.applyReopen(p, u, n, reason);
  if (wasPublished) {
    const payslips = (await getAllForCollection('payslips')).filter(s => s.periodId === p.id && s.viewedByEmployeeAt);
    for (const slip of payslips) {
      await withLockedRecordById('payslips', slip.id, (item) => { item.viewedByEmployeeAt = null; return item; });
    }
  }
  return updated;
}, true, 'REOPEN');

// Công bố — RIÊNG (không dùng periodTransitionRoute) vì cần tạo Notifications cho từng nhân viên có
// payslip trong kỳ SAU KHI period đã publish thành công (Mục 8 tài liệu gốc).
router.post('/periods/:id/publish', requireViewAll, async (req, res) => {
  const periodId = Number(req.params.id);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const updated = await withLockedRecordForCollection('payrollPeriods', periodId, (period) =>
      payroll.applyPublish(period, req.freshUser.username, req.freshUser.name)
    );
    const payslips = (await getAllForCollection('payslips')).filter(p => p.periodId === periodId);
    const profiles = (await getAppDataValue('employeeProfiles')) || [], byCode = new Map(profiles.map(p => [p.employeeCode, p]));
    const usernames = [...new Set(payslips.map(p => p.employeeUsername || byCode.get(byCode.get(p.employeeCode)?.movedTo)?.username).filter(Boolean))];
    await notifyUsers(usernames, 'PAYSLIP_PUBLISHED', 'Có phiếu lương mới',
      `${payrollKpi.isMonth13(updated) ? '' : 'Phiếu lương '}${updated.periodName} đã được công bố — bấm để xem chi tiết.`, `/payroll/my-payslips/${periodId}`);
    logPayrollAction(req, 'PUBLISH', String(periodId), `Công bố kỳ lương #${periodId} — thông báo ${usernames.length} nhân viên`);
    res.json({ ok: true, item: updated, notified: usernames.length });
  } catch (err) { sendCatchError(res, err, `payroll/periods/${req.params.id}/publish`); }
});

// ===== Tự xem — IDOR-safe: employeeCode LUÔN suy ra từ req.freshUser.username qua employeeProfiles,
// KHÔNG BAO GIỜ nhận từ query/param client gửi. =====
// Mọi mã của người này: tái tuyển sang công ty khác thì phiếu lương ở mã cũ vẫn tự xem được.
async function resolveOwnEmployeeCodes(username) {
  const appData = await getAllAppData();
  const profile = findProfileByUsername(appData.employeeProfiles, username);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự liên kết với tài khoản của bạn');
  return new Set([profile.employeeCode, ...rehire.allOf(appData.employeeProfiles, profile).filter(p => !p.username).map(p => p.employeeCode)]);
}

router.get('/my-payslips', requireHrPin, async (req, res) => {
  try {
    // Khối 0: payslips không qua GET /api/data chung (dữ liệu lương nhạy cảm) nên phải tự chặn ở đây —
    // đợt test chuyên sâu 9/2026 (PQ, mục Phân Quyền) phát hiện trước đây route này bỏ qua Khối 0 hoàn
    // toàn, tắt moduleAccess.hrPayroll cho 1 user vẫn không cản được họ gọi thẳng route xem phiếu lương.
    if (!hasModuleAccessServer(req.freshUser, 'hrPayroll')) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    const codes = await resolveOwnEmployeeCodes(req.freshUser.username);
    const [payslips, periods] = await Promise.all([getAllForCollection('payslips'), getAllForCollection('payrollPeriods')]);
    const publishedPeriodIds = new Set(periods.filter(p => p.status === 'PUBLISHED').map(p => p.id));
    const mine = payslips
      .filter(p => codes.has(p.employeeCode) && publishedPeriodIds.has(p.periodId))
      .map(p => ({ id: p.id, periodId: p.periodId, periodMonth: p.periodMonth, periodYear: p.periodYear, netPay: p.netPay, viewedByEmployeeAt: p.viewedByEmployeeAt, ...(codes.size > 1 ? { employeeCode: p.employeeCode } : {}) }))
      .sort((a, b) => (b.periodYear - a.periodYear) || (b.periodMonth - a.periodMonth));
    res.json({ payslips: mine });
  } catch (err) { sendCatchError(res, err, 'GET /api/payroll/my-payslips'); }
});

router.get('/my-payslips/:periodId', requireHrPin, async (req, res) => {
  const periodId = Number(req.params.periodId);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrPayroll')) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    const codes = await resolveOwnEmployeeCodes(req.freshUser.username);
    const [payslips, periods] = await Promise.all([getAllForCollection('payslips'), getAllForCollection('payrollPeriods')]);
    const period = periods.find(p => p.id === periodId);
    const own = payslips.filter(p => p.periodId === periodId && codes.has(p.employeeCode)), payslip = own.find(p => p.employeeCode === String(req.query?.code || '')) || own.at(-1); // chuyển công ty giữa tháng thì một kỳ có hai phiếu
    if (!period || period.status !== 'PUBLISHED' || !payslip) return res.status(404).json({ error: 'Không tìm thấy phiếu lương' });
    if (!payslip.viewedByEmployeeAt) {
      await withLockedRecordById('payslips', payslip.id, (item) => {
        if (!item.viewedByEmployeeAt) item.viewedByEmployeeAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        return item;
      });
      payslip.viewedByEmployeeAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    }
    res.json({ payslip, period: { periodName: period.periodName, periodMonth: period.periodMonth, periodYear: period.periodYear, publishedAt: period.publishedAt } });
  } catch (err) { sendCatchError(res, err, `GET /api/payroll/my-payslips/${req.params.periodId}`); }
});

module.exports = router;
