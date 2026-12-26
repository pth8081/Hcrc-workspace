// Thêm ngày công còn thiếu cho các đơn nghỉ ĐÃ DUYỆT trước v33.01 (bản cũ không lưu được bản ghi công của ngày nghỉ, nên nghỉ không lương có thể chưa bị trừ lương).
// Chỉ thêm ngày chưa có bản ghi công nào; không đụng ngày đã có chấm công, không đụng kỳ lương đã chốt. Chạy lại nhiều lần được.
//
// Chạy (từ thư mục server/):
//   node scripts/backfill-leave-attendance.js            -> chỉ xem, KHÔNG ghi gì
//   node scripts/backfill-leave-attendance.js --apply    -> ghi thật
'use strict';
const { getAllForCollection } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const { withLeaveLock, fillMissingDays } = require('../lib/leaveEffects');
const attendance = require('../lib/attendance');

const vn = (d) => d.split('-').reverse().join('/');
async function main() {
  const apply = process.argv.includes('--apply'), publicHolidays = (await getAppDataValue('publicHolidays')) || [], periods = await getAllForCollection('payrollPeriods');
  const isLocked = (d) => !!findLockedPayrollPeriodForDate(periods, d), profiles = (await getAppDataValue('employeeProfiles')) || [], total = { added: 0, locked: 0, busy: 0 };
  const leaves = (await getAllForCollection('leaveRequests')).filter(l => l.status === 'APPROVED' && !l.effects && !attendance.isHourlyLeave(l.leaveType));
  for (const { id } of leaves) {
    const out = await withLeaveLock(id, async () => {
      const leave = (await getAllForCollection('leaveRequests')).find(l => l.id === id);
      return leave?.status === 'APPROVED' ? { leave, ...(await fillMissingDays(leave, { apply, publicHolidays, isLocked })) } : null;
    });
    if (!out || !(out.added.length + out.locked.length + out.busy.length)) continue;
    for (const k of Object.keys(total)) total[k] += out[k].length;
    const name = profiles.find(p => p.employeeCode === out.leave.employeeCode)?.fullName || '';
    console.log(`${out.leave.employeeCode} ${name} | ${out.leave.leaveType} | ${[['thiếu', out.added], ['kỳ lương đã chốt', out.locked], ['đã có chấm công', out.busy]].filter(([, d]) => d.length).map(([t, d]) => `${t}: ${d.map(vn).join(', ')}`).join(' | ')}`);
  }
  console.log(`\nĐã xét ${leaves.length} đơn đã duyệt. Ngày công còn thiếu: ${total.added}${apply ? ' (ĐÃ THÊM)' : ' (chưa ghi, thêm --apply để ghi)'}. Bỏ qua: ${total.locked} ngày thuộc kỳ lương đã chốt, ${total.busy} ngày đã có bản ghi chấm công.`);
}
main().then(() => process.exit(0)).catch(err => { console.error('⛔', err.message); process.exit(1); });
