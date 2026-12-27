// lib/leaveEffects.js — Việc phải làm sau khi đơn nghỉ được duyệt (huỷ ca, ghi ngày công) hoặc bị huỷ sau khi đã duyệt (hoàn phép, trả lại ngày công và ca).
// Trạng thái đơn và cờ `effects: true` ghi cùng một lần; làm xong mới xoá cờ. Lỗi giữa chừng thì jobs/leaveEffectsRetry.js làm nốt. Mọi bước chạy lại được mà không trừ hay hoàn hai lần.
const { getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('./recordStore');
const { getAppDataValue } = require('./appData');
const { queryAttendance } = require('./attendanceStore');
const { queryRoster } = require('./rosterStore');
const attendance = require('./attendance');
const { LOCKED_PAYROLL_STATUSES } = require('./payroll');

// Cùng khoá với đồng bộ máy chấm công, bổ sung công tay và giải trình: không ghi đè kết quả của nhau.
const dayLocks = (leave) => attendance.listDatesInRange(leave.fromDate, leave.toDate).map(d => `attendanceRecords:${leave.employeeCode}:${d}`);
// Duyệt, từ chối, huỷ và làm nốt cùng một đơn thì lần lượt, không chen nhau.
const withLeaveLock = (id, fn) => withAppLock(`leave_decide:${id}`, fn);

// Quỹ phép nhớ đơn nào đã trừ (+id) hoặc đã hoàn (-id).
const seen = (balance, key) => (balance.ledger || []).includes(key), note = (balance, key) => ({ ...balance, ledger: [...(balance.ledger || []), key].slice(-400) });
const deduct = (balance, leave) => (seen(balance, `+${leave.id}`) ? balance : note(attendance.deductLeaveBalance(balance, leave.daysCount), `+${leave.id}`));
// tracked: lúc duyệt/huỷ đơn đã có sổ này, không thấy +id nghĩa là chưa từng trừ. Đơn duyệt trước đó không có dấu, hoàn theo trạng thái như cũ.
const refund = (balance, leave) => (seen(balance, `-${leave.id}`) || (leave.tracked && !seen(balance, `+${leave.id}`)) ? balance : note(attendance.refundLeaveBalance(balance, leave.daysCount), `-${leave.id}`));
// Trừ rồi mà không duyệt được: trả lại như chưa trừ, để lần duyệt sau trừ bình thường.
const undoDeduct = (balance, leave) => (seen(balance, `+${leave.id}`) ? { ...attendance.refundLeaveBalance(balance, leave.daysCount), ledger: balance.ledger.filter(k => k !== `+${leave.id}`) } : balance);
async function changeBalance(leave, fn) {
  if (leave.leaveType !== 'ANNUAL') return;
  const year = Number(leave.fromDate.slice(0, 4)), balance = (await getAllForCollection('leaveBalances')).find(b => b.employeeCode === leave.employeeCode && b.year === year);
  if (balance) await withLockedRecordForCollection('leaveBalances', balance.id, (cur) => fn(cur, leave));
}
async function writeRoster(before, after) {
  for (const r of after) {
    const old = before.find(x => x.id === r.id);
    if (old && old.status !== r.status) await withLockedRecordForCollection('shiftRoster', r.id, () => r);
  }
}

async function finishApproved(leave) {
  if (attendance.isHourlyLeave(leave)) return leave; // nghỉ theo giờ vẫn đi làm phần còn lại của ca
  if (leave.workModel === 'SHIFT_BASED') {
    const kept = new Set(leave.keptDays || []), roster = (await queryRoster({ employeeCodes: [leave.employeeCode] })).filter(r => !kept.has(r.workDate));
    const hit = roster.filter(r => r.employeeCode === leave.employeeCode && r.status !== 'CANCELLED' && r.workDate >= leave.fromDate && r.workDate <= leave.toDate).map(r => r.id);
    if (hit.length) {
      leave = await withLockedRecordForCollection('leaveRequests', leave.id, (cur) => ({ ...cur, affectedRosterIds: [...new Set([...(cur.affectedRosterIds || []), ...hit])] }));
      await writeRoster(roster, attendance.cancelRosterForApprovedLeave(roster, leave.employeeCode, leave.fromDate, leave.toDate, leave.code));
    }
  }
  const publicHolidays = (await getAppDataValue('publicHolidays')) || [];
  await withAppLock(dayLocks(leave), async () => {
    const existing = await queryAttendance({ from: leave.fromDate, to: leave.toDate, employeeCodes: [leave.employeeCode] });
    for (const { record, isNew } of attendance.buildLeaveAttendanceRecords(leave, existing, publicHolidays)) {
      if (isNew) await createForCollection('attendanceRecords', () => record, { skipExisting: true });
      else await withLockedRecordForCollection('attendanceRecords', record.id, () => record);
    }
  });
  return leave;
}
async function finishCancelled(leave) {
  await changeBalance(leave, refund);
  await withAppLock(dayLocks(leave), async () => {
    const existing = await queryAttendance({ from: leave.fromDate, to: leave.toDate, employeeCodes: [leave.employeeCode] });
    for (const record of attendance.buildLeaveCancelAttendanceReverts(leave, existing)) await withLockedRecordForCollection('attendanceRecords', record.id, () => record);
  });
  const roster = await queryRoster({ employeeCodes: [leave.employeeCode] });
  await writeRoster(roster, attendance.restoreRosterForCancelledLeave(roster, leave));
  return leave;
}
// Đơn còn chờ duyệt mà bị từ chối hoặc huỷ: bình thường chưa trừ phép, nhưng lượt duyệt trước có thể lỗi sau khi đã trừ. Có trừ thì trả lại.
const closePending = (leave) => (leave.leaveType === 'ANNUAL' ? { ...leave, tracked: true, effects: 'BALANCE' } : leave);
// Đơn đã duyệt mà thiếu bản ghi công (lỗi trước v33.01: bản ghi mới không có id nên không lưu được). Chỉ thêm ngày CHƯA có gì, không đụng ngày đã có chấm công. → { added, locked, busy, blank }
async function fillMissingDays(leave, { apply, publicHolidays, isLocked }) {
  return withAppLock(dayLocks(leave), async () => {
    const existing = await queryAttendance({ from: leave.fromDate, to: leave.toDate, employeeCodes: [leave.employeeCode] }), out = { added: [], locked: [], busy: [], blank: [] };
    for (const { record, isNew } of attendance.buildLeaveAttendanceRecords(leave, existing, publicHolidays)) {
      const old = isNew ? null : existing.find(r => r.workDate === record.workDate), to = old ? (old.checkInTime || old.checkOutTime ? out.busy : out.blank) : isLocked(record.workDate) ? out.locked : out.added;
      if (to === out.added && apply) await createForCollection('attendanceRecords', () => record, { skipExisting: true });
      to.push(record.workDate);
    }
    return out;
  });
}
// Kỳ lương chưa khoá có thể đã tính trước khi đơn này đổi: đánh dấu để phải Tính Lương lại trước khi gửi duyệt, duyệt (lib/payroll.js assertLeaveCalculated).
async function touchPeriods(leave) {
  if (attendance.leaveAffectsPay(leave)) await touchDays(attendance.listDatesInRange(leave.fromDate, leave.toDate || leave.fromDate));
}
async function touchDays(days) {
  const months = new Set(days.map(d => d.slice(0, 7)));
  for (const p of await getAllForCollection('payrollPeriods')) {
    if (LOCKED_PAYROLL_STATUSES.has(p.status) || !months.has(`${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`)) continue;
    await withLockedRecordForCollection('payrollPeriods', p.id, (cur) => (LOCKED_PAYROLL_STATUSES.has(cur.status) ? cur : { ...cur, leaveChangedAtMs: Date.now() }));
  }
}
// Gọi trong withLeaveLock. Trả đơn sau khi làm xong.
async function finish(leave) {
  if (!leave.effects) return leave;
  if (leave.effects === 'BALANCE') await changeBalance(leave, refund);
  else if (leave.status === 'APPROVED') await finishApproved(leave); else if (leave.status === 'CANCELLED') await finishCancelled(leave);
  if (leave.effects !== 'BALANCE') await touchPeriods(leave);
  return withLockedRecordForCollection('leaveRequests', leave.id, (cur) => { const { effects, ...rest } = cur; return rest; });
}

module.exports = { withLeaveLock, changeBalance, deduct, refund, undoDeduct, closePending, fillMissingDays, finish, touchDays };
