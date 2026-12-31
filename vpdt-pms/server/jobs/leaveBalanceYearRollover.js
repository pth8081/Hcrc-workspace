// jobs/leaveBalanceYearRollover.js — Job định kỳ đảm bảo MỌI nhân viên ACTIVE đều có LeaveBalance (quỹ
// Phép Năm) cho NĂM HIỆN TẠI.
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): leaveBalances trước đây CHỈ được tạo đúng 1 LẦN DUY
// NHẤT, tự động, lúc Onboarding hoàn tất (xem syncLeaveBalanceOnOnboardingCompletion(), routes/
// records.js) — không có cron/công cụ nào tự tạo lại cho năm N+1, N+2... Hệ quả: MỌI nhân viên còn đang
// làm việc qua 1 mốc năm dương lịch đều bị chặn xin nghỉ Phép Năm (remaining mặc định 0, xem
// assertValidLeaveRequest()/leaveRequests.extraValidate ở lib/createValidation.js) kể từ ngày 1/1 hàng
// năm, cho tới khi HR thủ công tạo lại TỪNG NGƯỜI MỘT qua form nhập tay (không tính sẵn thâm niên) — 1
// việc thủ công lặp lại toàn công ty mỗi năm, không có gì nhắc.
//
// Chạy 1 lần lúc khởi động + lặp lại mỗi 24h — CÙNG khuôn các job nhắc hạn khác (server.js), đủ dày để:
//   (1) luôn có sẵn quỹ phép đúng năm hiện tại ngay từ 1/1, dù server tính giờ/timezone hơi lệch;
//   (2) tự vá cho nhân viên mới chuyển ACTIVE sau khi job đã chạy trong ngày (VD vừa hoàn tất Onboarding
//       ở giữa năm mà vì lý do nào đó syncLeaveBalanceOnOnboardingCompletion() không chạy được).
// Idempotent hoàn toàn — attendance.ensureLeaveBalanceForYear() không tạo trùng nếu năm đó nhân viên đã
// có sẵn quỹ phép (dù job tự nó tạo trước đó, hay HR đã tự tạo tay).
//
// Nguồn "ngày vào làm" dùng để tính thâm niên (attendance.computeAnnualLeaveDays()): hợp đồng lao động
// CŨ NHẤT (startDate nhỏ nhất trong toàn bộ laborContracts) của employeeCode đó — đại diện ngày vào làm
// THẬT SỰ, khác startDate của hợp đồng ACTIVE hiện tại (có thể là ngày gia hạn/ký lại hợp đồng sau này,
// không phải ngày vào làm gốc). Nhân viên ACTIVE nhưng chưa có hợp đồng lao động nào (hồ sơ tạo tay,
// chưa qua Onboarding/chưa nhập hợp đồng) bị BỎ QUA — chưa đủ dữ liệu để tính thâm niên, sẽ tự vá ở lượt
// chạy sau khi đã có hợp đồng.
const { getAllForCollection, createForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const attendance = require('../lib/attendance');
const rehire = require('../lib/rehire');
const annualLeave = require('../lib/annualLeave');
const { insertSystemLog } = require('../lib/systemLogStore');

function earliestContractStartDate(contracts) {
  const dates = (contracts || []).map(c => c.startDate).filter(Boolean).sort(); // ISO yyyy-mm-dd sort đúng bằng so sánh chuỗi
  return dates[0] || null;
}

// Phép năm trước còn lại chuyển sang quỹ năm nay, mỗi người một lần (carryDays đã có số, kể cả 0, thì thôi: Nhân Sự đã up hoặc đã chuyển).
async function carryLastYear(balances, year, policy) {
  if (year < annualLeave.FIRST_AUTO_CARRY_YEAR || !policy.carryOver) return;
  const last = new Map(balances.filter(b => b.year === year - 1).map(b => [b.employeeCode, b]));
  const todo = balances.filter(b => b.year === year && b.carryDays === undefined && last.has(b.employeeCode));
  if (!todo.length) return;
  const [leaves, publicHolidays] = await Promise.all([getAllForCollection('leaveRequests'), getAppDataValue('publicHolidays')]);
  for (const b of todo) {
    const days = annualLeave.carryFrom(last.get(b.employeeCode), leaves, { policy, publicHolidays });
    if (days !== null) await withLockedRecordForCollection('leaveBalances', b.id, (cur) => (cur.carryDays === undefined ? { ...cur, carryDays: days, updatedAt: attendance.nowVN() } : cur));
  }
}

async function ensureLeaveBalancesForCurrentYear() {
  try {
    const [profiles, contracts, balances] = await Promise.all([
      getAllForCollection('employeeProfiles'),
      getAllForCollection('laborContracts'),
      getAllForCollection('leaveBalances')
    ]);
    const activeProfiles = (profiles || []).filter(p => p?.status === 'ACTIVE' && p.employeeCode);
    if (!activeProfiles.length) return;

    const contractsByEmployee = new Map();
    for (const c of (contracts || [])) {
      if (!c?.employeeCode) continue;
      if (!contractsByEmployee.has(c.employeeCode)) contractsByEmployee.set(c.employeeCode, []);
      contractsByEmployee.get(c.employeeCode).push(c);
    }

    const policy = annualLeave.resolvePolicy(await getAppDataValue(annualLeave.CONFIG_KEY));
    const now = new Date(), year = now.getFullYear();
    // Tháng 12 tạo sẵn quỹ năm sau, để nhân viên nộp được đơn nghỉ đầu năm và Nhân Sự up trước phép cộng thêm.
    const years = now.getMonth() === 11 ? [year, year + 1] : [year];
    let balanceList = balances || [];
    let createdCount = 0;
    for (const profile of activeProfiles) {
      const { start: startDate, senior } = rehire.leaveBasis(profile, earliestContractStartDate(contractsByEmployee.get(profile.employeeCode)));
      if (!startDate) continue;
      for (const y of years) {
        const { list, created } = attendance.ensureLeaveBalanceForYear(balanceList, profile.employeeCode, startDate, y, policy, senior);
        balanceList = list;
        if (created) {
          // Lỗi ở một người (VD Nhân Sự vừa tạo tay đúng lúc này) không làm dừng những người còn lại.
          try { await createForCollection('leaveBalances', () => created); createdCount++; } catch (err) { console.error(`⛔ [Phép Năm] Không tạo được quỹ ${y} cho ${profile.employeeCode}:`, err.message); }
        }
      }
    }
    await carryLastYear(balanceList, year, policy);

    if (createdCount > 0) {
      console.log(`✅ [Phép Năm ${years.join(', ')}] Đã tự động tạo ${createdCount} quỹ phép năm cho nhân viên đang hoạt động chưa có.`);
      await insertSystemLog({
        username: 'system_scheduler', fullName: 'Hệ Thống (Tự Động)', ipAddress: 'SERVER (Scheduled Job)',
        module: 'HR_ATTENDANCE', actionType: 'LEAVE_BALANCE_ROLLOVER',
        targetObject: `Phép Năm ${years.join(', ')}`,
        description: `Tự động tạo ${createdCount} quỹ Phép Năm ${years.join(', ')} cho nhân viên đang hoạt động chưa có.`,
        status: 'SUCCESS'
      }).catch(() => {});
    }
  } catch (err) {
    console.error('⛔ [Phép Năm] Lỗi khi tự động tạo quỹ phép năm hiện tại:', err.message);
  }
}

module.exports = { ensureLeaveBalancesForCurrentYear };
