// Thêm ngày công còn thiếu cho các đơn nghỉ ĐÃ DUYỆT trước v33.01 (bản cũ không lưu được bản ghi công của ngày nghỉ, nên nghỉ không lương có thể chưa bị trừ lương).
// Chỉ thêm ngày chưa có bản ghi công nào; không đụng ngày đã có bản ghi công, không đụng kỳ lương đã gửi duyệt, đã duyệt hoặc đã chốt. Chạy lại nhiều lần được.
//
// Trước khi ghi thật: kế toán xem danh sách, ngày nào đã trừ tay bằng Điều Chỉnh thì bỏ khoản trừ tay đó. Ghi xong phải bấm Tính Lương lại cho các kỳ được liệt kê.
// Chạy (từ thư mục server/):
//   node scripts/backfill-leave-attendance.js            -> chỉ xem, KHÔNG ghi gì
//   node scripts/backfill-leave-attendance.js --apply    -> ghi thật
'use strict';
const { getAllForCollection } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const { withLeaveLock, fillMissingDays } = require('../lib/leaveEffects');
const attendance = require('../lib/attendance');

const LABELS = { ANNUAL: 'Phép năm', UNPAID: 'Không lương', PERSONAL: 'Việc riêng', SICK: 'Nghỉ ốm', COMP: 'Nghỉ bù' };
const vn = (d) => d.split('-').reverse().join('/');
async function main() {
  const apply = process.argv.includes('--apply'), publicHolidays = (await getAppDataValue('publicHolidays')) || [], periods = await getAllForCollection('payrollPeriods'), profiles = (await getAppDataValue('employeeProfiles')) || [];
  const periodOf = (d) => periods.filter(p => Number(p.periodYear) === Number(d.slice(0, 4)) && Number(p.periodMonth) === Number(d.slice(5, 7))), isLocked = (d) => periodOf(d).some(p => p.status !== 'DRAFT'); // kỳ Nháp vẫn tính lại lương được
  const total = { added: 0, locked: 0, busy: 0, blank: 0 }, redo = new Set(), failed = [], opts = { publicHolidays, isLocked };
  const leaves = (await getAllForCollection('leaveRequests')).filter(l => l.status === 'APPROVED' && !l.effects && !attendance.isHourlyLeave(l.leaveType));
  for (const leave of leaves) {
    try {
      let out = await fillMissingDays(leave, { ...opts, apply: false });
      if (apply && out.added.length) out = await withLeaveLock(leave.id, async () => { // đọc lại: đơn có thể vừa bị huỷ
        const now = (await getAllForCollection('leaveRequests')).find(l => l.id === leave.id);
        return now?.status === 'APPROVED' ? fillMissingDays(now, { ...opts, apply: true }) : null;
      });
      if (!out || !Object.keys(total).some(k => out[k].length)) continue;
      for (const k of Object.keys(total)) total[k] += out[k].length;
      out.added.forEach(d => periodOf(d).forEach(p => redo.add(p.periodName)));
      const name = profiles.find(p => p.employeeCode === leave.employeeCode)?.fullName || '';
      console.log(`${leave.employeeCode} ${name} | ${LABELS[leave.leaveType] || leave.leaveType} | ${[['thiếu', out.added], ['kỳ lương đã gửi duyệt hoặc đã chốt', out.locked], ['đã có chấm công', out.busy], ['có bản ghi trống, cần xem tay', out.blank]].filter(([, d]) => d.length).map(([t, d]) => `${t}: ${d.map(vn).join(', ')}`).join(' | ')}`);
    } catch (err) { failed.push(`${leave.employeeCode} (đơn ${leave.id}): ${err.message}`); }
  }
  console.log(`\nĐã xét ${leaves.length} đơn đã duyệt. Ngày công còn thiếu: ${total.added}${apply ? ' (ĐÃ THÊM)' : ' (chưa ghi, thêm --apply để ghi)'}.`);
  console.log(`Không đụng: ${total.locked} ngày thuộc kỳ lương đã gửi duyệt hoặc đã chốt, ${total.busy} ngày đã có chấm công, ${total.blank} ngày có bản ghi trống.`);
  if (redo.size) console.log(`Kỳ lương ${apply ? 'PHẢI bấm Tính Lương lại' : 'sẽ phải tính lại sau khi ghi'}: ${[...redo].join(', ')}.`);
  if (failed.length) console.log(`⛔ ${failed.length} đơn bị lỗi, chưa xử lý:\n${failed.join('\n')}`);
  return failed.length ? 1 : 0;
}
if (require.main === module) main().then(c => process.exit(c)).catch(err => { console.error('⛔', err.message); process.exit(1); });
module.exports = { main };
