// lib/payrollWork.js — v34.02: từ bảng công ra số công tính lương của từng người trong kỳ. Hàm thuần. Dữ liệu: routes/payrollWork.js. Tính tiền: lib/payroll.js computeEmployeePayslip().
// Công chuẩn: văn phòng = số ngày làm việc thật của tháng, kể cả ngày lễ và thứ 7 làm việc theo nhóm. Siêu thị = số khai ở Cấu Hình Lương, tháng ngắn thì không quá (số ngày của tháng − 4 ngày nghỉ tuần).
// Công thiếu = công chuẩn − Tổng Công (lib/attendanceBoard.js creditOf). Lương theo công = lương tháng − công thiếu × (lương tháng ÷ công chuẩn).
'use strict';
const crypto = require('crypto');
const attendance = require('./attendance');
const { HttpError } = require('./httpErrors');

const round = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 1e4) / 1e4;
const inSpan = (e, day) => !(e.startDate && day < e.startDate) && !(e.spans && !e.spans.some(([a, b]) => day >= a && day <= b));
// Công chuẩn của một phần tháng (days) với khối và phòng ban cho trước.
function standardOf(e, days, hoConfig, rateConfig) {
  if (e.workModel !== 'OFFICE_HOURS') return Math.min(Number(rateConfig.standardWorkDaysStore) || 26, days.length - 4);
  return round(days.reduce((s, d) => s + (attendance.isWeekendDate(d) ? attendance.saturdayCredit(e.dept, d, hoConfig) || 0 : 1), 0));
}
// rows: mọi dòng bảng công của một người trong tháng (buildBoard everyDay). edit: số công Nhân Sự nhập tay { credit | full, reason, byName, at }.
function summarize(e, rows, { days, hoConfig, rateConfig, publicHolidays, edit = null }) {
  // Đã chuyển khối hoặc phòng ban: tính theo nơi làm lúc ghi công. Lẫn hai nơi có công chuẩn khác nhau thì Nhân Sự phải nhập công.
  const std0 = standardOf(e, days, hoConfig, rateConfig), places = new Map(); for (const r of rows) if (r.recModel) { const x = { workModel: r.recModel, dept: r.recDept || e.dept }; places.set(`${x.workModel}|${x.workModel === 'OFFICE_HOURS' ? x.dept : ''}`, x); }
  const others = [...places.values()].filter(x => x.workModel !== e.workModel || standardOf(x, days, hoConfig, rateConfig) !== std0), here = [...places.values()].some(x => !others.includes(x)), stds = [...new Set(others.map(x => standardOf(x, days, hoConfig, rateConfig)))];
  const moved = others.length > 0 && (here || stds.length > 1 || new Set(others.map(x => x.workModel)).size > 1), home = others.length && !moved ? { ...e, ...others[0] } : e, std = others.length && !moved ? stds[0] : std0, t = { worked: 0, leave: 0, holiday: 0, unpaid: 0, bhxh: 0 }, absent = [], pending = [], noData = [], missing = [];
  for (const r of rows) {
    const c = r.credit || 0, off = r.off || {};
    if (attendance.isHolidayDate(r.workDate, publicHolidays) && !(r.status === 'LEAVE')) t.holiday += c;
    else { const paid = r.status === 'LEAVE' ? c : Math.min(c, (off.ANNUAL || 0) + (off.COMP || 0) + (off.PAID || 0)); t.leave += paid; t.worked += c - paid; }
    t.unpaid += off.UNPAID || 0; if (off.SICK && !(r.status === 'LEAVE' && c > 0)) t.bhxh += off.SICK;
    if (!inSpan(e, r.workDate)) continue;
    if (r.result === 'PENDING' || r.waiting) pending.push(r.workDate);
    else if (r.flags.includes('ABSENT') && !r.absence && r.result !== 'DONE') absent.push(r.workDate);
    else if (r.flags.includes('MISSING') && ['NEED', 'EXPIRED'].includes(r.result)) missing.push(r.workDate);
    if (r.blank && r.shift && r.statusText.startsWith('Chưa có')) noData.push(r.workDate);
  }
  for (const k of Object.keys(t)) t[k] = round(t[k]);
  const auto = round(Math.max(0, t.worked + t.leave + t.holiday)), credit = edit ? (edit.full ? std : Math.min(std, round(edit.credit))) : auto, short = round(Math.max(0, std - credit));
  const joined = e.startDate > days[0] && e.startDate <= days.at(-1) ? e.startDate : '', lastDay = (e.spans || []).map(s => s[1]).filter(d => d >= days[0] && d < days.at(-1)).sort().at(-1) || '';
  // Phần công chuẩn nằm ngoài thời gian làm việc (trước ngày vào, sau ngày nghỉ, đợt nghỉ dài ngày). Siêu thị ước theo số ngày.
  const away = days.filter(d => !inSpan(e, d) || (e.onLeave?.from && d >= e.onLeave.from && !(e.onLeave.to && d > e.onLeave.to))), outside = home.workModel === 'OFFICE_HOURS' ? standardOf(home, away, hoConfig, rateConfig) : Math.ceil(std * away.length / days.length);
  // Thiếu công ngoài các lý do đã biết: Nhân Sự phải xem lại (VD siêu thị chưa xếp ca, quên chấm).
  const unclear = edit || (e.onLeave && !e.onLeave.from) ? 0 : round(Math.max(0, short - t.unpaid - t.bhxh - outside));
  return { code: e.code, name: e.name, dept: e.dept, block: home.workModel === 'OFFICE_HOURS' ? 'HO' : 'STORE', std, auto, credit, short, over: edit ? 0 : round(Math.max(0, auto - std)), ...t, joined, lastDay, onLeave: !!e.onLeave, unclear, moved, absent, pending, noData, missing, edit, stuck: !edit && (moved || absent.length + pending.length + noData.length > 0) };
}
// Phần ghi lên phiếu lương.
const forSlip = (r) => ({ std: r.std, credit: r.credit, short: r.short, worked: r.worked, leave: r.leave, holiday: r.holiday, unpaid: r.edit ? 0 : r.unpaid, bhxh: r.edit ? 0 : r.bhxh, ...(r.joined ? { joined: r.joined } : {}), ...(r.lastDay ? { lastDay: r.lastDay } : {}), ...(r.edit ? { edited: r.edit.reason } : {}) });
const keyOf = (r) => [r.code, r.std, r.credit, r.edit ? 0 : r.unpaid, r.edit ? 0 : r.bhxh];
// Dấu của bảng công lúc xác nhận: số công của bất kỳ ai đổi sau đó thì phải xác nhận lại.
const signOf = (rows) => crypto.createHash('sha256').update(JSON.stringify(rows.map(keyOf).sort((a, b) => a[0].localeCompare(b[0])))).digest('hex').slice(0, 24);
// Những người có công khác lúc tính lương (slips: phiếu lương của kỳ).
function changedSince(rows, slips) {
  const have = new Map(slips.filter(s => s.work).map(s => [s.employeeCode, s.work]));
  return rows.filter(r => { const w = have.get(r.code); const k = keyOf(r); return w && (w.std !== k[1] || w.credit !== k[2] || w.unpaid !== k[3] || w.bhxh !== k[4]); }).map(r => r.code);
}
function assertReady(period, rows, today) {
  const end = `${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}-${String(new Date(period.periodYear, period.periodMonth, 0).getDate()).padStart(2, '0')}`;
  if (today < end) throw new HttpError(409, `Tháng ${period.periodMonth}/${period.periodYear} chưa kết thúc, từ ngày ${end.split('-').reverse().join('/')} mới xác nhận công được`);
  const list = rows.filter(r => r.stuck);
  if (list.length) throw new HttpError(409, `Còn ${list.length} người có việc chưa xử lý (${list.slice(0, 5).map(r => r.code).join(', ')}${list.length > 5 ? '...' : ''}): ngày vắng, đơn hoặc giải trình chờ duyệt, ngày chưa có dữ liệu chấm công, hoặc chuyển khối giữa tháng`);
  if (!rows.length) throw new HttpError(409, 'Không có nhân viên nào thuộc kỳ lương này');
}
function cleanEdit(body) {
  const mode = String(body?.mode || ''), codes = [...new Set((Array.isArray(body?.codes) ? body.codes : []).map(String))], reason = String(body?.reason || '').trim().slice(0, 300), credit = Number(body?.credit);
  if (!['FULL', 'SET', 'CLEAR'].includes(mode)) throw new HttpError(400, 'Cách sửa công không hợp lệ');
  if (!codes.length) throw new HttpError(400, 'Vui lòng chọn nhân viên');
  if (mode !== 'CLEAR' && !reason) throw new HttpError(400, 'Vui lòng ghi lý do sửa công');
  if (mode === 'SET' && !(body.credit !== '' && body.credit !== null && Number.isFinite(credit) && credit >= 0 && credit <= 31)) throw new HttpError(400, 'Số công phải từ 0 đến công chuẩn');
  return { mode, codes, reason, credit: round(credit) };
}
module.exports = { standardOf, summarize, forSlip, signOf, changedSince, assertReady, cleanEdit };
