// lib/attendanceBoard.js — "Bảng Công & Giải Trình": ghép bản ghi công + đơn nghỉ + phân ca thành 1 dòng/nhân viên/ngày, kèm tình
// trạng và việc cần giải trình. THUẦN LOGIC. Ngày vắng không có bản ghi nào trong CSDL: tính ra lúc xem, không ghi sẵn.
const attendance = require('./attendance');

const EXPLAIN_TYPES = {
  LATE: 'Xin đi muộn', EARLY: 'Xin về sớm', FORGOT: 'Quên chấm công', BUSINESS: 'Công tác ngoài', SUDDEN: 'Nghỉ đột xuất', OTHER: 'Lý do khác'
};
const LEAVE_LABELS = { ANNUAL: 'Nghỉ phép năm', UNPAID: 'Nghỉ không lương', SICK: 'Nghỉ ốm', PERSONAL: 'Nghỉ việc riêng', HOURLY: 'Nghỉ theo giờ' };
const RECORD_LABELS = { LEAVE_PAID: 'Nghỉ phép năm', LEAVE_UNPAID: 'Nghỉ không lương', SICK_LEAVE: 'Nghỉ ốm', LEAVE_PERSONAL: 'Nghỉ việc riêng', BUSINESS_TRIP: 'Công tác', OVERTIME: 'Tăng ca' };
const RESULT_LABELS = { NEED: 'Cần giải trình', EXPIRED: 'Quá hạn giải trình', PENDING: 'Chờ duyệt', DONE: 'Đã duyệt' };
const DEFAULT_EXPLAIN_DAYS = 3;

function explainDays(hoConfig) {
  const n = Number(hoConfig?.explainDays);
  return Number.isInteger(n) && n >= 0 && n <= 60 ? n : DEFAULT_EXPLAIN_DAYS;
}
// Đơn vị để xét máy chấm công có gửi dữ liệu không: từng siêu thị; khối văn phòng tính chung.
const unitOf = (workModel, dept) => (workModel === 'OFFICE_HOURS' ? 'HO' : dept || '');
function daysBetween(a, b) { return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000); }
function vnDay(day) { return day.split('-').reverse().join('/'); }

// 1 dòng của bảng công. rec có thể null (không có bản ghi). Trả null nếu ngày đó không có gì để hiện.
// ctx: { today, nowMinutes, hoConfig, dataDays (Set ngày đã lấy trọn dữ liệu máy chấm công) }
function buildBoardRow({ emp, workDate, rec, shift, leaves, ctx }) {
  const approvedLeave = leaves.find(l => l.status === 'APPROVED' && l.leaveType !== 'HOURLY');
  const pendingLeave = leaves.find(l => l.status === 'PENDING');
  const hourly = leaves.filter(l => l.status === 'APPROVED' && l.leaveType === 'HOURLY');
  const row = {
    employeeCode: emp.code, name: emp.name, dept: emp.dept, workDate, id: rec?.id || null, recordType: rec?.recordType || null,
    shift: shift ? shift.label : '', in: '', out: '', hours: rec?.hoursWorked ?? null, place: rec?.clockPlace || rec?.clockStore || '',
    flags: [], status: 'OK', statusText: '', explain: rec?.explain || null, autoText: '', result: '', note: rec?.note || ''
  };
  const leaveText = approvedLeave ? `Tự động: đơn ${(LEAVE_LABELS[approvedLeave.leaveType] || 'nghỉ').toLowerCase()} ${approvedLeave.fromDate === approvedLeave.toDate ? '' : `${vnDay(approvedLeave.fromDate)} – `}${vnDay(approvedLeave.toDate)}, đã duyệt` : '';
  const inMin = rec?.checkInTime ? attendance.minutesOfDay(rec.checkInTime) : null;
  const outMin = rec?.checkOutTime && rec.checkOutTime !== rec.checkInTime ? attendance.minutesOfDay(rec.checkOutTime) : null;
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  if (inMin !== null) row.in = hhmm(inMin);
  if (outMin !== null) row.out = hhmm(outMin);
  // Chỉ có 1 lần chấm mà gần giờ tan ca hơn: đó là lần về, thiếu lần đến.
  const single = (inMin === null) !== (outMin === null);
  const singleIsOut = single && (inMin === null || (shift && inMin > (shift.startMin + shift.endMin) / 2));
  if (singleIsOut && inMin !== null) { row.out = row.in; row.in = ''; }

  if (rec && !['WORK', 'ABSENT'].includes(rec.recordType)) {
    row.status = rec.recordType === 'BUSINESS_TRIP' || rec.recordType === 'OVERTIME' ? 'TRIP' : 'LEAVE';
    row.statusText = RECORD_LABELS[rec.recordType] || rec.recordType;
    if (approvedLeave) row.autoText = leaveText;
  } else if (rec?.recordType === 'ABSENT' || (inMin === null && outMin === null)) { // Nhân Sự chọn Vắng mặt thì vắng, kể cả còn giờ
    const expected = shift && emp.active && workDate < ctx.today && ctx.dataDays.has(workDate) && !ctx.silentUnits[workDate]?.includes(unitOf(emp.workModel, emp.dept)) && !(emp.startDate && workDate < emp.startDate);
    if (approvedLeave) { row.status = 'LEAVE'; row.statusText = LEAVE_LABELS[approvedLeave.leaveType] || 'Nghỉ có đơn'; row.autoText = leaveText; }
    else if (rec?.explain || rec?.recordType === 'ABSENT' || expected) { row.status = 'BAD'; row.flags.push('ABSENT'); row.statusText = 'Vắng, chưa có đơn'; }
    else if (!rec) return null;
    else row.statusText = 'Chưa có giờ chấm công';
  } else {
    const endMin = shift?.endMin;
    // Hôm nay chưa tan ca thì chưa kết luận về sớm/thiếu giờ về.
    const finished = workDate < ctx.today || (endMin !== undefined && ctx.nowMinutes > endMin);
    const covered = (a, b) => hourly.some(l => attendance.timeStrToMinutes(l.startTime) <= a && attendance.timeStrToMinutes(l.endTime) >= b);
    const texts = [];
    if (single && finished) { row.flags.push('MISSING'); texts.push(singleIsOut ? 'Thiếu giờ đến' : 'Thiếu giờ về'); }
    if (shift && inMin !== null && !singleIsOut && inMin > shift.startMin + shift.grace) {
      if (covered(shift.startMin, inMin)) row.autoText = 'Tự động: đơn nghỉ theo giờ đã duyệt';
      else { row.flags.push('LATE'); texts.push(`Đi muộn ${inMin - shift.startMin} phút`); }
    }
    if (shift && outMin !== null && finished && outMin < shift.endMin) {
      if (covered(outMin, shift.endMin)) row.autoText = 'Tự động: đơn nghỉ theo giờ đã duyệt';
      else { row.flags.push('EARLY'); texts.push(`Về sớm ${shift.endMin - outMin} phút`); }
    }
    row.status = row.flags.length ? 'BAD' : 'OK';
    row.statusText = texts.join(', ') || (!shift ? (emp.workModel === 'OFFICE_HOURS' ? 'Đi làm ngày nghỉ' : 'Chưa phân ca') : !finished ? 'Đang trong ca' : 'Đủ công');
  }

  const st = row.explain?.status;
  if (row.flags.length) {
    if (attendance.explainCovers(row.explain, row.flags)) row.result = 'DONE';
    else if (st === 'PENDING') row.result = 'PENDING';
    else if (pendingLeave && row.flags.includes('ABSENT')) { row.result = 'PENDING'; row.autoText = 'Đơn nghỉ phép đang chờ duyệt'; }
    else row.result = daysBetween(workDate, ctx.today) <= explainDays(ctx.hoConfig) ? 'NEED' : 'EXPIRED';
  } else if (st === 'APPROVED') row.result = 'DONE';
  return row;
}

// employees: [{ code, name, dept, workModel, active, startDate }]. dataDays: các ngày đã lấy trọn dữ liệu máy chấm công
// (jobs/attendanceClockSync.js); ngày khác không kết luận ai vắng. silentUnits: { ngày: [đơn vị không có lượt chấm nào] } — nhiều khả năng máy
// ở đó mất mạng, cũng không kết luận.
function buildBoard({ employees, records, leaves, shiftRoster, shiftTemplates, hoConfig, publicHolidays, from, to, today, nowMinutes, dataDays, silentUnits }) {
  const byKey = new Map(records.map(r => [`${r.employeeCode}|${r.workDate}`, r]));
  const rosterByKey = new Map((shiftRoster || []).filter(r => r.status !== 'CANCELLED').map(r => [`${r.employeeCode}|${r.workDate}`, r]));
  const leavesByCode = new Map();
  for (const l of leaves || []) {
    if (!['APPROVED', 'PENDING'].includes(l.status)) continue;
    if (!leavesByCode.has(l.employeeCode)) leavesByCode.set(l.employeeCode, []);
    leavesByCode.get(l.employeeCode).push(l);
  }
  const dates = attendance.listDatesInRange(from, to);
  const ctx = { today, nowMinutes, hoConfig, dataDays: new Set(dataDays || []), silentUnits: silentUnits || {} };
  const rows = [];
  for (const emp of employees) {
    const own = leavesByCode.get(emp.code) || [];
    for (const workDate of dates) {
      const key = `${emp.code}|${workDate}`;
      const shift = attendance.resolveDayShift(emp.workModel, workDate, rosterByKey.get(key), { attendanceHoConfig: hoConfig, shiftTemplates, publicHolidays });
      const rec = byKey.get(key) || null;
      if (!rec && !shift) continue;
      const row = buildBoardRow({ emp, workDate, rec, shift, leaves: own.filter(l => l.fromDate <= workDate && l.toDate >= workDate), ctx });
      if (row) rows.push(row);
    }
  }
  return rows;
}

function summarizeBoard(rows) {
  const count = (fn) => rows.filter(fn).length;
  return {
    ok: count(r => r.status === 'OK' && (r.in || r.out)), leave: count(r => r.status === 'LEAVE' || r.status === 'TRIP'),
    lateEarly: count(r => r.flags.includes('LATE') || r.flags.includes('EARLY')), absent: count(r => r.flags.includes('ABSENT')),
    need: count(r => r.result === 'NEED'), pending: count(r => r.explain?.status === 'PENDING')
  };
}

module.exports = { EXPLAIN_TYPES, RESULT_LABELS, DEFAULT_EXPLAIN_DAYS, explainDays, daysBetween, unitOf, buildBoard, buildBoardRow, summarizeBoard };
