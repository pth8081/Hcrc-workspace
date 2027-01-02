// lib/attendanceBoard.js — "Bảng Công & Giải Trình": ghép bản ghi công + đơn nghỉ + phân ca thành 1 dòng/nhân viên/ngày, kèm tình
// trạng và việc cần giải trình. THUẦN LOGIC. Ngày vắng không có bản ghi nào trong CSDL: tính ra lúc xem, không ghi sẵn.
const attendance = require('./attendance');

const EXPLAIN_TYPES = {
  LATE: 'Xin đi muộn', EARLY: 'Xin về sớm', LATE_EARLY: 'Xin đi muộn, về sớm', FORGOT: 'Quên chấm công', BUSINESS: 'Công tác ngoài', SUDDEN: 'Nghỉ đột xuất', OTHER: 'Lý do khác'
};
const LEAVE_LABELS = { ANNUAL: 'Nghỉ phép năm', UNPAID: 'Nghỉ không lương', SICK: 'Nghỉ ốm', PERSONAL: 'Nghỉ việc riêng', HOURLY: 'Nghỉ theo giờ', COMP: 'Nghỉ bù', COMP_HOURLY: 'Nghỉ bù theo giờ' };
// Đơn trước v33.03 giữ tên cũ trên bảng công. Ốm, thai sản chỉ hiện tên chung: quản lý xem được bảng công mà không duyệt đơn thì không cần biết khám thai hay con ốm.
const { labelOf } = require('./leaveTypes');
const HEALTH_LABEL = 'Nghỉ ốm, chế độ';
const boardLabel = (l) => (l.typeLabel && ['SICK', 'MATERNITY'].includes(l.leaveType) ? HEALTH_LABEL : l.typeId === 'ANNUAL' || !l.typeLabel ? LEAVE_LABELS[l.leaveType] || 'Nghỉ có đơn' : labelOf(l));
// Nhóm trên báo cáo: phép năm, nghỉ bù, có lương khác, ốm và chế độ BHXH, không lương. Đơn nghỉ theo giờ cũ không trừ gì nên không thuộc nhóm nào.
const offKind = (l) => (l.leaveType === 'ANNUAL' ? 'ANNUAL' : l.leaveType.startsWith('COMP') ? 'COMP' : l.leaveType === 'HOURLY' ? null : ['SICK', 'MATERNITY'].includes(l.leaveType) || l.pay === 'BHXH' ? 'SICK' : l.leaveType === 'PERSONAL' && l.pay === 'COMPANY' ? 'PAID' : 'UNPAID');
const RECORD_LABELS = { LEAVE_PAID: 'Nghỉ phép năm', LEAVE_UNPAID: 'Nghỉ không lương', SICK_LEAVE: 'Nghỉ ốm', LEAVE_PERSONAL: 'Nghỉ việc riêng', BUSINESS_TRIP: 'Công tác', OVERTIME: 'Tăng ca' };
const RESULT_LABELS = { NEED: 'Cần giải trình', EXPIRED: 'Quá hạn giải trình', PENDING: 'Chờ duyệt', DONE: 'Đã duyệt' };
const DEFAULT_EXPLAIN_DAYS = 3;

function explainDays(hoConfig) {
  const n = Number(hoConfig?.explainDays);
  return hoConfig?.explainDays != null && Number.isInteger(n) && n >= 0 && n <= 60 ? Math.min(n, 31) : DEFAULT_EXPLAIN_DAYS;
}
// Tháng nào giải trình tháng đó (v33.26): hạn là ngày cuối tháng của ngày công, cộng explainDays ngày đầu tháng sau.
// Không vượt quá cuối tháng sau (khai 31 mà tháng sau có 28 ngày). Ít nhất tới hết hôm sau ngày công: ngày cuối tháng phải qua ngày mới biết thiếu công.
function explainUntil(workDate, hoConfig) {
  const [y, m, d] = workDate.split('-').map(Number), limit = attendance.localDateStr(new Date(y, m, Math.min(explainDays(hoConfig), new Date(y, m + 1, 0).getDate()))), next = attendance.localDateStr(new Date(y, m - 1, d + 1));
  return limit > next ? limit : next;
}
const canExplain = (workDate, today, hoConfig) => today <= explainUntil(workDate, hoConfig);
// Đơn nghỉ không làm lùi ngày (v33.91): ngày đã qua thì giải trình ở bảng công, trong hạn giải trình; được duyệt là hợp lệ. → câu báo lỗi, rỗng nếu được.
function backdateError(fromDate, today, fromExplain, hoConfig) {
  if (fromDate >= today) return '';
  if (!fromExplain) return 'Ngày nghỉ đã qua nên không làm đơn được. Vui lòng chọn lý do nghỉ ở Bảng Công & Giải Trình, giải trình được duyệt là hợp lệ';
  return canExplain(fromDate, today, hoConfig) ? '' : `Đã quá hạn giải trình ngày ${vnDay(fromDate)} (hết ngày ${vnDay(explainUntil(fromDate, hoConfig))}). Vui lòng liên hệ Nhân Sự`;
}
// Phần còn phải giải trình: đơn nghỉ theo giờ đang chờ lo một phần thì chỉ còn phần kia.
const flagsNow = (row) => row.openFlags || row.flags;
// Ngày đã qua mà bảng công không kết luận được (chưa có dữ liệu máy chấm, siêu thị chưa xếp ca): không đòi giải trình, nhưng nhân viên tự khai nghỉ được vì không làm đơn lùi ngày nữa.
const OFF_OPEN = ['Chưa có dữ liệu chấm công', 'Không có ca', 'Chưa có giờ chấm công'];
const noPunch = (row) => !row.in && !row.out;
// Đã đăng ký trước đi muộn, về sớm rồi nghỉ luôn: vẫn khai nghỉ được, lúc gửi thì đăng ký đang chờ tự đóng.
const planOnly = (row) => !!row.explain?.plan && noPunch(row) && (row.flags.includes('ABSENT') ? row.explain.status === 'PENDING' : !row.flags.length && row.statusText.startsWith('Đăng ký'));
const offOpen = (row, today, hoConfig) => row.workDate < today && canExplain(row.workDate, today, hoConfig) && !row.absence && (planOnly(row) || (!row.flags.length && noPunch(row) && !row.explain && OFF_OPEN.includes(row.statusText)));
const minutesOf = (t) => attendance.timeStrToMinutes(t);
// Khoảng nghỉ có chạm vào khoảng đang thiếu không (ca đêm: giờ có thể thuộc sáng hôm sau).
function touches(from, to, slot) { const at = (a, b) => { const x = minutesOf(a), y = minutesOf(b); return [x, y <= x ? y + 1440 : y]; }, [a, b] = at(from, to), [c, d] = at(...slot); return [-1440, 0, 1440].some(k => a + k < d && c < b + k); }
// Một ngày có được chọn loại nghỉ trong giải trình không (v33.91). → câu báo lỗi, rỗng nếu được. body: { unit, half, startTime, endTime } để so với phần đang thiếu của ngày đó.
// Có giải trình đang chờ hoặc đã duyệt, hoặc đăng ký trước đã duyệt lo đủ thì không, để một ngày không vừa tính công vừa trừ phép.
function leaveDayError(row, today, hoConfig, body = {}) {
  const day = `Ngày ${vnDay(row.workDate)}`, unit = body.unit || 'DAY', now = flagsNow(row);
  if (row.workDate >= today) return `${day} chưa qua, vui lòng dùng nút Đăng Ký Nghỉ`;
  if (row.blank && ['Ngày nghỉ', 'Nghỉ lễ'].includes(row.statusText)) return '';
  if (offOpen(row, today, hoConfig)) return '';
  if (row.explain?.status === 'PENDING') return `${day} đang có giải trình chờ duyệt`;
  if (row.absence) return `${day} Nhân Sự đã quyết định`;
  if (row.result !== 'NEED') return row.result === 'EXPIRED' ? `${day} đã quá hạn giải trình` : `${day} không còn cần giải trình, vui lòng Làm Mới`;
  if (now.includes('ABSENT')) return '';
  if (unit === 'DAY') return row.leaveSlots?.full ? '' : `${day} có giờ chấm công nên không nghỉ cả ngày được, vui lòng chọn khoảng giờ nghỉ`;
  const hit = unit === 'HALF' ? now.includes(body.half === 'AM' ? 'LATE' : 'EARLY') : ['LATE', 'EARLY'].some(f => now.includes(f) && row.leaveSlots?.[f] && minutesOf(body.startTime) !== null && minutesOf(body.endTime) !== null && touches(body.startTime, body.endTime, row.leaveSlots[f]));
  return hit ? '' : `${day}: khoảng nghỉ không trùng với phần đi muộn, về sớm`;
}
// Duyệt phần nghỉ cả ngày từ giải trình: lúc khai chưa có dữ liệu mà nay máy chấm đã báo có đi làm thì không duyệt, để không mất ngày công.
function workedDayError(row) { return row.id && !row.flags.includes('ABSENT') && !noPunch(row) && !row.leaveSlots?.full && row.status !== 'LEAVE' ? `Ngày ${vnDay(row.workDate)} nay đã có giờ chấm công (${row.in || '—'} – ${row.out || '—'}). Vui lòng Từ Chối để nhân viên giải trình lại` : ''; }
// Ngày công sớm nhất còn giải trình được.
function explainFrom(today, hoConfig) { const [y, m] = today.split('-').map(Number), prev = attendance.localDateStr(new Date(y, m - 2, 1)); return canExplain(attendance.localDateStr(new Date(y, m - 1, 0)), today, hoConfig) ? prev : `${today.slice(0, 7)}-01`; }
// Đơn vị để xét máy chấm công có gửi dữ liệu không: từng siêu thị; khối văn phòng tính chung.
const unitOf = (workModel, dept) => (workModel === 'OFFICE_HOURS' ? 'HO' : dept || '');
function daysBetween(a, b) { return Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000); }
function vnDay(day) { return day.split('-').reverse().join('/'); }

// Giờ nghỉ giữa giờ nằm trong khoảng đã chấm (v34.01), để giờ công không tính phần này. Ca liền: đúng số phút nghỉ đã khai, coi như nằm giữa ca. Ca gãy: khoảng giữa hai buổi,
// chỉ trừ khi giờ đã lưu còn là giờ thô (Nhân Sự nhập tay); đồng bộ máy chấm công đã trừ sẵn.
function restMinutes(shift, hoConfig, workModel, parts, hours) {
  const from = parts[0].in, to = parts.at(-1).out;
  if (!shift || from === null || to === null) return 0;
  const cut = (a, b) => Math.max(0, Math.min(to, b) - Math.max(from, a));
  if (shift.segments.length === 2) {
    if (Math.abs(hours * 60 - (to - from)) > 1.5) return 0;
    return parts.length === 2 ? (parts[0].out !== null && parts[1].in !== null ? Math.max(0, parts[1].in - parts[0].out) : 0) : cut(shift.segments[0].endMin, shift.segments[1].startMin);
  }
  const base = shift.full || shift, len = base.endMin - base.startMin, mid = (base.startMin + base.endMin) / 2;
  const rest = workModel === 'OFFICE_HOURS' ? (len > 300 ? Number(shift.breakMinutes ?? hoConfig?.breakMinutes ?? 60) || 0 : 0) : Number(shift.restMinutes) || 0, half = Math.min(rest, len / 2) / 2;
  return cut(mid - half, mid + half);
}
// Số công của một ngày (v34.01) = đi làm + nghỉ có lương + ngày lễ, tối đa một ngày công. Nghỉ không lương, nghỉ hưởng BHXH, vắng, tăng ca ngày nghỉ: không tính.
const PAID = (l) => (l.pay ? l.pay === 'COMPANY' : !['UNPAID', 'PERSONAL'].includes(l.leaveType));
function creditOf({ skipHoliday, emp, workDate, rec, shift, leaves, row, hoConfig, publicHolidays }) {
  const ho = (rec?.workModel || emp.workModel) === 'OFFICE_HOURS', full = ho ? ([0.5, 1].includes(rec?.dayCredit) ? rec.dayCredit : shift?.credit ?? 1) : 1; // người đã chuyển khối: ngày cũ tính theo khối lúc đó
  const done = leaves.filter(l => l.status === 'APPROVED'), hourly = done.filter(attendance.isHourlyLeave), sum = (list) => list.reduce((s, l) => s + (Number(l.daysCount) || 0), 0), cut = (n) => Math.round(Math.min(full, Math.max(0, n)) * 1e4) / 1e4;
  const paidPart = cut(sum(hourly.filter(PAID))), lessUnpaid = cut(full - sum(hourly.filter(l => !PAID(l))));
  if (attendance.isHolidayDate(workDate, publicHolidays) && (ho || row.status === 'NONE' || row.recordType === 'OVERTIME' || (row.status === 'OK' && !shift && !row.in && !row.out))) {
    const off = emp.onLeave; if (skipHoliday || (off?.from && workDate >= off.from && !(off.to && workDate > off.to)) || (emp.startDate && workDate < emp.startDate) || (emp.spans && !emp.spans.some(([a, b]) => workDate >= a && workDate <= b))) return 0;
    return ho && attendance.isWeekendDate(workDate) ? rec?.dayCredit ?? attendance.saturdayCredit(emp.dept, workDate, hoConfig) ?? 0 : 1;
  }
  if (row.status === 'NONE') return paidPart;
  if (row.status === 'TRIP') return row.recordType === 'OVERTIME' ? 0 : lessUnpaid;
  if (row.status === 'LEAVE') {
    if (rec && !['WORK', 'ABSENT'].includes(rec.recordType)) return rec.recordType === 'LEAVE_PAID' || (rec.recordType === 'SICK_LEAVE' && (!rec.leavePay || rec.leavePay === 'COMPANY')) ? full : 0;
    const day = done.find(l => !attendance.isHourlyLeave(l));
    return day ? (PAID(day) ? full : 0) : paidPart;
  }
  if (row.flags.includes('ABSENT')) return rec?.absence?.action === 'KEEP' ? full : paidPart; // KEEP: Nhân Sự đã quyết định không trừ. Nghỉ nửa ngày có lương, nửa còn lại vắng: còn nửa công
  if (!row.in && !row.out) return paidPart;
  return ho && !shift && !rec?.dayCredit ? 0 : lessUnpaid; // HO đi làm ngày nghỉ: tính ở đơn làm thêm. Thứ 7 đã ghi số công thì giữ, dù nhóm làm thứ 7 đã bỏ
}
// Đang nghỉ dài ngày mà hồ sơ không ghi từ ngày nào, hoặc nghỉ việc mà chưa rõ ngày: ngày lễ chỉ có công khi trong 7 ngày trước hoặc sau có ngày được tính công.
function dropStrayHolidays(rows, publicHolidays) {
  const isHoliday = (r) => attendance.isHolidayDate(r.workDate, publicHolidays), paid = rows.filter(r => r.credit > 0 && !isHoliday(r));
  for (const r of rows) if (r.credit > 0 && !r.in && !r.out && isHoliday(r) && !paid.some(x => Math.abs(daysBetween(x.workDate, r.workDate)) <= 7)) r.credit = 0;
}

// 1 dòng của bảng công. rec có thể null (không có bản ghi). Trả null nếu ngày đó không có gì để hiện.
// ctx: { today, nowMinutes, hoConfig, dataDays (Set ngày đã lấy trọn dữ liệu máy chấm công) }
// was: ca theo khối lúc ghi công, khác shift khi nhân viên đã chuyển khối; chỉ dùng để tính giờ công.
function buildBoardRow({ emp, workDate, rec, shift, was = shift, leaves, ctx }) {
  const emptied = !!rec?.emptied && rec.recordType === 'ABSENT'; // lượt chấm đã xếp sang ca hôm trước: vẫn hiện để Nhân Sự sửa được, không tự coi là vắng
  const approvedLeave = leaves.find(l => l.status === 'APPROVED' && !attendance.isHourlyLeave(l));
  const pendingLeave = leaves.find(l => l.status === 'PENDING');
  const hourly = leaves.filter(l => l.status === 'APPROVED' && attendance.isHourlyLeave(l));
  const row = {
    employeeCode: emp.code, name: emp.name, dept: emp.dept, workDate, id: rec?.id || null, recordType: rec?.recordType || null,
    shift: shift ? shift.label : '', startMin: shift?.startMin ?? null, endMin: shift?.endMin ?? null, in: '', out: '', inAt: '', outAt: '', slots: [], hours: rec?.hoursWorked ?? null, place: rec?.clockPlace || rec?.clockStore || '',
    flags: [], status: 'OK', statusText: '', explain: rec?.explain || null, autoText: '', over: [], result: '', note: rec?.note || '', absence: rec?.absence ? { ...rec.absence, clock: attendance.absenceHasClock(rec) } : null
  };
  // Đăng ký trước đi muộn, về sớm đã duyệt (lib/attendance.js buildPlan).
  const planned = attendance.approvedPlans(row.explain, shift), planMin = (t) => (t ? attendance.explainMinutes(t, shift) : null), planIn = planMin(planned.in), planOut = planMin(planned.out);
  // Phần nghỉ chọn trong giải trình (source EXPLAIN): nhân viên không làm đơn nên ghi là giải trình.
  const leaveText = approvedLeave ? `${approvedLeave.source === 'EXPLAIN' ? 'Giải trình' : 'Tự động: đơn'} ${boardLabel(approvedLeave).toLowerCase()} ${approvedLeave.fromDate === approvedLeave.toDate ? '' : `${vnDay(approvedLeave.fromDate)} – `}${vnDay(approvedLeave.toDate)}, đã duyệt` : '';
  // Các khoảng nghỉ theo giờ nối nhau: từ mấy giờ thật sự phải có mặt, tới mấy giờ được về. Nghỉ hết buổi sáng thì tính sang đầu giờ chiều.
  const night = shift && shift.endMin >= 1440, leaveMin = (t) => { const m = attendance.timeStrToMinutes(t); return night && m < shift.startMin ? m + 1440 : m === 1439 ? 1440 : m; }; // ca tan 00:00: đơn chỉ nhập được tới 23:59
  const blocks = shift && hourly.length ? attendance.workBlocks(shift, ctx.hoConfig, emp.workModel) : [];
  // Nghỉ nửa ngày: lấy đúng buổi theo ca hiện tại, vì ca có thể đã đổi sau lúc nộp đơn. Đơn cũ không ghi buổi thì suy từ giờ.
  const off = hourly.map(l => { const a = leaveMin(l.startTime), z = leaveMin(l.endTime), b = z <= a ? z + 1440 : z; if (l.unit !== 'HALF' || blocks.length !== 2) return [a, b]; const pm = l.half ? l.half === 'PM' : a + b > shift.startMin + shift.endMin; return pm ? [Math.min(blocks[1][0], shift.endMin), shift.endMin] : [shift.startMin, Math.max(blocks[0][1], shift.startMin)]; });
  const gap = blocks.length === 2 && shift.punches !== 4 ? [blocks[0][1], blocks[1][0]] : null;
  const dueIn = (m) => { let t = m; for (let i = 0; i <= off.length; i++) { for (const [a, b] of off) if (a <= t && b > t) t = b; if (gap && t > m && t >= gap[0] && t < gap[1]) t = gap[1]; } return t; };
  const dueOut = (m) => { let t = m; for (let i = 0; i <= off.length; i++) { for (const [a, b] of off) if (b >= t && a < t) t = a; if (gap && t < m && t > gap[0] && t <= gap[1]) t = gap[0]; } return t; };
  // Gợi ý khoảng nghỉ thay cho phần đi muộn, về sớm: nấc 30 phút, ít nhất 1 giờ làm việc (lib/attendance.js partDayLeave).
  const allBlocks = shift ? attendance.workBlocks(shift, ctx.hoConfig, emp.workModel) : [], workMin = (a, b) => allBlocks.reduce((s, [x, y]) => s + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  const suggest = (key, from, to) => { if (row.leaveSlots?.[key]) return; if (key === 'LATE') { const end = to; to = from; do to += 30; while ((to < end || workMin(from, to) < 60) && to < shift.endMin); } else { const start = from; from = to; do from -= 30; while ((from > start || workMin(from, to) < 60) && from > shift.startMin); } (row.leaveSlots ||= {})[key] = [attendance.clockOf(from), attendance.clockOf(to)]; if (workMin(from, to) >= workMin(shift.startMin, shift.endMin)) row.leaveSlots.full = key; }; // full: gần như không làm, nghỉ theo giờ không được thì tính cả ngày
  const hourText = `${hourly.length && hourly.every(l => l.source === 'EXPLAIN') ? 'Giải trình' : 'Tự động: đơn'} nghỉ theo giờ đã duyệt${hourly[0]?.typeLabel ? ` (${[...new Set(hourly.map(boardLabel))].join(', ')})` : ''}`;
  const parts = attendance.dayParts(rec || { workDate }, shift), split = parts.length === 2;
  const empty = parts.every(p => p.in === null && p.out === null);
  const clock = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
  const show = (m) => (m === null ? '—' : clock(m) + (m >= 1440 ? ' (hôm sau)' : m < 0 ? ' (hôm trước)' : ''));
  const local = (m) => { if (m === null) return ''; const d = new Date(new Date(`${workDate}T00:00:00`).getTime() + m * 60000); return `${attendance.localDateStr(d)}T${clock(m)}`; };
  if (!empty) {
    row.in = parts.some(p => p.in !== null) ? parts.map(p => show(p.in)).join(', ') : '';
    row.out = parts.some(p => p.out !== null) ? parts.map(p => show(p.out)).join(', ') : '';
    // Giờ đến đầu ngày/giờ về cuối ngày cho form Nhân Sự sửa công.
    row.inAt = local(parts[0].in ?? (split ? parts[0].out ?? parts[1].in : null));
    row.outAt = local(parts.at(-1).out ?? (split ? parts[1].in ?? parts[0].out : null));
    if (split) [row.inAt, row.outAt] = [rec.checkInTime, rec.checkOutTime].map(t => (t ? local(attendance.relMinutes(workDate, t)) : '')); // đúng giờ đang lưu, để chỉ sửa ghi chú thì không bị tính là đổi giờ
    if (row.inAt === row.outAt) row.outAt = '';
  }
  if (row.hours) row.hours = Math.round(Math.max(0, row.hours - restMinutes(was, ctx.hoConfig, rec?.workModel || emp.workModel, parts, row.hours) / 60) * 100) / 100;
  // Ô nhập của form giải trình Quên chấm công: điền sẵn giờ đã có. Ca gãy chấm 4 lần thì 2 cặp ô.
  row.slots = (empty && shift?.punches === 4 ? shift.segments.map(() => ({ in: null, out: null })) : parts).map(p => ({ in: p.in === null ? '' : clock(p.in), out: p.out === null ? '' : clock(p.out) }));
  // Số phút đã trôi qua tính từ 00:00 của ngày công: ca đêm chưa tan thì chưa kết luận.
  const elapsed = daysBetween(workDate, ctx.today) * 1440 + ctx.nowMinutes;

  if (rec && !['WORK', 'ABSENT'].includes(rec.recordType)) {
    row.status = rec.recordType === 'BUSINESS_TRIP' || rec.recordType === 'OVERTIME' ? 'TRIP' : 'LEAVE';
    row.statusText = rec.leaveLabel ? (rec.recordType === 'SICK_LEAVE' ? HEALTH_LABEL : rec.leaveLabel) : rec.compLeave && rec.recordType === 'LEAVE_PAID' ? 'Nghỉ bù' : RECORD_LABELS[rec.recordType] || rec.recordType;
    if (approvedLeave) row.autoText = leaveText;
  } else if (rec?.recordType === 'ABSENT' || empty) { // Nhân Sự chọn Vắng mặt thì vắng, kể cả còn giờ
    const expected = shift && emp.active && workDate < ctx.today && elapsed > shift.endMin && ctx.dataDays.has(workDate) && !ctx.silentUnits[workDate]?.includes(unitOf(emp.workModel, emp.dept)) && !(emp.startDate && workDate < emp.startDate) && !(emp.spans && !emp.spans.some(([a, b]) => workDate >= a && workDate <= b));
    if (approvedLeave) { row.status = 'LEAVE'; row.statusText = boardLabel(approvedLeave); row.autoText = leaveText; }
    else if (shift && off.length && !rec?.manualType && (shift.punches === 4 ? shift.segments.every(x => dueIn(x.startMin) >= x.endMin) : dueIn(shift.startMin) >= shift.endMin)) { row.status = 'LEAVE'; row.statusText = [...new Set(hourly.map(boardLabel))].join(', '); row.autoText = hourText; } // hai đơn nửa ngày gộp thành cả ngày
    else if ((emptied || (rec?.planned && !rec.manualType)) && !expected && row.explain?.plan) row.statusText = `Đăng ký ${attendance.planText(row.explain.plan)}`;
    else if (rec?.planned && !rec.manualType && !expected) row.statusText = 'Chưa có giờ chấm công';
    else if (emptied && !expected) row.statusText = 'Giờ chấm đã tính cho ca hôm trước';
    else if (rec?.explain || rec?.recordType === 'ABSENT' || expected) { row.status = 'BAD'; row.flags.push('ABSENT'); row.statusText = 'Vắng, chưa có đơn'; }
    else if (!rec) return null;
    else row.statusText = 'Chưa có giờ chấm công';
  } else {
    const add = (flag, text) => { if (!row.flags.includes(flag)) row.flags.push(flag); texts.push(text); };
    const texts = [];
    let open = false;
    parts.forEach((p, i) => {
      const at = split ? ` buổi ${i + 1}` : '';
      // Chưa tan ca (chưa tan buổi) thì chưa kết luận về sớm/thiếu giờ về.
      const finished = p.endMin === undefined ? workDate < ctx.today : elapsed > p.endMin;
      if (!finished) open = true;
      if (p.in === null && p.out === null) {
        if (!finished) return;
        if (off.length && dueIn(p.startMin) >= p.endMin) row.autoText = hourText;
        else add('MISSING', `Không chấm${at}`);
        return;
      }
      if (finished) { if (p.in === null) row.missIn = true; if (p.out === null) row.missOut = true; }
      if ((p.in === null || p.out === null) && finished) add('MISSING', `${p.in === null ? 'Thiếu giờ đến' : 'Thiếu giờ về'}${at}`);
      if (!shift) return;
      if (p.in !== null && p.in > p.startMin + shift.grace) {
        const due = dueIn(p.startMin);
        if (due > p.startMin) row.autoText = hourText;
        if (p.in > due + shift.grace) { add('LATE', `Đi muộn${at} ${p.in - due} phút`); row.lateMin = (row.lateMin || 0) + p.in - due; suggest('LATE', due, p.in); if (i || planIn === null || p.in > planIn + shift.grace) row.over.push('LATE'); }
      }
      if (p.in !== null && p.out !== null && finished && p.out < p.endMin) {
        const due = dueOut(p.endMin);
        if (due < p.endMin) row.autoText = hourText;
        if (p.out < due) { add('EARLY', `Về sớm${at} ${due - p.out} phút`); row.earlyMin = (row.earlyMin || 0) + due - p.out; suggest('EARLY', p.out, due); if (i < parts.length - 1 || planOut === null || p.out < planOut) row.over.push('EARLY'); }
      }
    });
    // Hai khoảng gợi ý chạm nhau (làm rất ít giữa ca): tính cả ngày, không để hai đơn trùng giờ.
    if (row.leaveSlots?.LATE && row.leaveSlots.EARLY && !row.leaveSlots.full && touches(...row.leaveSlots.LATE, row.leaveSlots.EARLY)) row.leaveSlots = { LATE: [attendance.clockOf(shift.startMin), attendance.clockOf(shift.endMin)], full: 'LATE' };
    row.status = row.flags.length ? 'BAD' : 'OK';
    row.statusText = texts.join(', ') || (!shift ? (emp.workModel === 'OFFICE_HOURS' ? 'Đi làm ngày nghỉ' : 'Chưa phân ca') : open ? 'Đang trong ca' : 'Đủ công');
  }

  // Số ngày nghỉ theo từng nhóm, cho báo cáo công tháng: nghỉ cả ngày tính 1, nghỉ nửa ngày hoặc vài giờ tính theo đơn.
  row.off = {};
  if (row.status === 'LEAVE' && !off.length) {
    const t = rec && !['WORK', 'ABSENT'].includes(rec.recordType) ? rec : null, l = approvedLeave;
    row.off[t ? (t.recordType === 'LEAVE_PAID' ? (t.compLeave ? 'COMP' : t.leaveLabel ? 'PAID' : 'ANNUAL') : t.recordType === 'SICK_LEAVE' ? 'SICK' : 'UNPAID') : offKind(l)] = rec?.dayCredit === 0.5 || (!rec && shift?.credit === 0.5) ? 0.5 : 1;
  } else for (const l of hourly) { const k = offKind(l); if (k) row.off[k] = Math.round(((row.off[k] || 0) + (Number(l.daysCount) || 0)) * 100) / 100; }

  const st = row.explain?.status;
  if (planned.used.length) { const extra = row.over.filter(f => (f === 'LATE' ? planned.in : planned.out)).map(f => (f === 'LATE' ? 'đến muộn hơn' : 'về sớm hơn')); row.autoText = [row.autoText, `Tự động: đã duyệt đăng ký ${attendance.planText(planned)}${extra.length ? `. Thực tế ${extra.join(', ')} giờ đã đăng ký` : ''}`].filter(Boolean).join('. '); }
  if (row.flags.length) {
    if (attendance.explainCovers(row.explain, row.flags, row.over)) row.result = 'DONE';
    else if (st === 'PENDING') row.result = 'PENDING';
    else if (leaves.some(l => l.status === 'PENDING' && !attendance.isHourlyLeave(l)) || (pendingLeave && row.flags.includes('ABSENT'))) { row.result = 'PENDING'; row.autoText = (pendingLeave.source === 'EXPLAIN' ? 'Giải trình đang chờ duyệt' : 'Đơn nghỉ phép đang chờ duyệt'); }
    else row.result = !row.absence && canExplain(workDate, ctx.today, ctx.hoConfig) ? 'NEED' : 'EXPIRED'; // Nhân Sự đã quyết định ngày vắng thì không đòi giải trình nữa
    // Đơn nghỉ theo giờ đang chờ duyệt: thử coi như đã duyệt, hết vấn đề thì không đòi giải trình nữa; còn một phần thì chỉ đòi phần đó (openFlags).
    const waits = ctx.probe ? [] : leaves.filter(l => l.status === 'PENDING' && attendance.isHourlyLeave(l));
    if (waits.length && row.result === 'NEED') {
      const sim = buildBoardRow({ emp, workDate, rec, shift, leaves: leaves.map(l => (waits.includes(l) ? { ...l, status: 'APPROVED' } : l)), ctx: { ...ctx, probe: true } });
      if (!sim || !sim.flags.length || sim.result === 'DONE') { row.result = 'PENDING'; row.autoText = waits.every(l => l.source === 'EXPLAIN') ? 'Giải trình đang chờ duyệt' : 'Đơn nghỉ theo giờ đang chờ duyệt'; } else { row.openFlags = sim.flags; row.leaveSlots = sim.leaveSlots; }
    }
  } else if (st === 'APPROVED') row.result = 'DONE';
  else if (st === 'PENDING' && (row.autoText || row.explain.plan)) row.result = 'PENDING';
  // Phần tự điền (đơn nghỉ, đăng ký trước) vẫn sửa bằng tay được trong hạn giải trình.
  row.editable = !!row.autoText && st !== 'PENDING' && ['DONE', ''].includes(row.result) && !(st === 'APPROVED' && !row.explain.plan) && workDate <= ctx.today && canExplain(workDate, ctx.today, ctx.hoConfig);
  return row;
}

// Ngày chưa có gì để tính: chưa tới, ngày nghỉ, chưa phân ca, chưa có dữ liệu. Không thuộc nhóm nào khi đếm.
function blankRow(emp, workDate, shift, ctx, publicHolidays) {
  const working = !(emp.startDate && workDate < emp.startDate);
  const statusText = !working ? 'Chưa vào làm' : workDate > ctx.today ? 'Chưa tới' : shift ? (workDate === ctx.today ? 'Chưa có giờ chấm công' : 'Chưa có dữ liệu chấm công') : attendance.isHolidayDate(workDate, publicHolidays) ? 'Nghỉ lễ' : emp.workModel === 'OFFICE_HOURS' ? 'Ngày nghỉ' : 'Không có ca';
  return { employeeCode: emp.code, name: emp.name, dept: emp.dept, workDate, id: null, blank: true, shift: working && shift ? shift.label : '', in: '', out: '', slots: [], flags: [], status: 'NONE', statusText, explain: null, autoText: '', over: [], result: '', off: {}, editable: false };
}

// Ngày lễ nằm giữa một đợt nghỉ không lương, nghỉ hưởng BHXH: không tính công ngày lễ.
const unpaidHoliday = (own, day) => own.some(l => l.status === 'APPROVED' && !attendance.isHourlyLeave(l) && !PAID(l) && l.fromDate < day && (l.toDate || l.fromDate) > day);
// employees: [{ code, name, dept, workModel, active, startDate, spans, onLeave }]. spans (người đã nghỉ việc): các lần làm việc [ngày vào, ngày làm cuối], ngoài các khoảng đó không kết luận vắng. dataDays: các ngày đã lấy trọn dữ liệu máy chấm công
// (jobs/attendanceClockSync.js); ngày khác không kết luận ai vắng. silentUnits: { ngày: [đơn vị không có lượt chấm nào] } — nhiều khả năng máy
// ở đó mất mạng, cũng không kết luận. everyDay: ngày không có gì để ghép vẫn trả một dòng (blank) để lịch tháng hiện đủ ngày.
function buildBoard({ employees, records, leaves, shiftRoster, shiftTemplates, hoConfig, publicHolidays, from, to, today, nowMinutes, dataDays, silentUnits, everyDay = false }) {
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
    const own = leavesByCode.get(emp.code) || [], first = rows.length;
    for (const workDate of dates) {
      const key = `${emp.code}|${workDate}`;
      const shiftAs = (model) => attendance.resolveDayShift(model, workDate, rosterByKey.get(key), { attendanceHoConfig: hoConfig, shiftTemplates, publicHolidays }, emp.dept, emp.code), shift = shiftAs(emp.workModel);
      const saved = byKey.get(key) || null, rec = saved?.planned && saved.emptied && saved.recordType === 'ABSENT' && !saved.explain ? null : saved; // đăng ký đi muộn đã huỷ: coi như chưa có gì
      const was = rec?.workModel && rec.workModel !== emp.workModel ? shiftAs(rec.workModel) : shift, leaves = own.filter(l => attendance.leaveCovers(l, workDate)), add = (row) => { if (workDate <= today) row.credit = creditOf({ skipHoliday: unpaidHoliday(own, workDate), emp, workDate, rec, shift: was, leaves, row, hoConfig, publicHolidays }); if (rec?.workModel) { row.recModels = [...new Set([rec.workModel, rec.workModelWas].filter(Boolean))]; if (rec.dayCreditDept) row.recDept = rec.dayCreditDept; } if (own.some(l => l.status === 'PENDING' && l.fromDate <= workDate && (l.toDate || l.fromDate) >= workDate)) row.waiting = true; rows.push(row); }; // recModels, recDept, waiting: dùng khi tính lương (lib/payrollWork.js)
      if (!rec && !shift) { if (everyDay) add(blankRow(emp, workDate, null, ctx, publicHolidays)); continue; }
      const row = buildBoardRow({ emp, workDate, rec, shift, was, leaves, ctx });
      if (row) add(row); else if (everyDay) add(blankRow(emp, workDate, shift, ctx, publicHolidays));
    }
    if ((emp.onLeave && !emp.onLeave.from) || (emp.gone && !emp.spans)) dropStrayHolidays(rows.slice(first), publicHolidays);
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

// Lúc điền giải trình ngày này mới có tình trạng A (đi muộn), nay thêm tình trạng B (thiếu giờ về): phải xem lại rồi mới gửi. Quên chấm công, Công tác ngoài phủ cả ngày thì không cần.
const draftStale = (draft, flags) => Array.isArray(draft?.flags) && !['FORGOT', 'BUSINESS'].includes(draft.type) && flags.some(f => !draft.flags.includes(f));
// Lúc điền ngày này cần giải trình, nay hết (ví dụ đơn nghỉ đã duyệt): phần đã điền bỏ đi.
const draftObsolete = (draft, flags) => !!draft?.flags?.length && !flags.length;
module.exports = { flagsNow, offOpen, planOnly, leaveDayError, workedDayError, backdateError, draftStale, draftObsolete, EXPLAIN_TYPES, RESULT_LABELS, DEFAULT_EXPLAIN_DAYS, explainDays, explainUntil, canExplain, explainFrom, daysBetween, unitOf, buildBoard, buildBoardRow, summarizeBoard };
