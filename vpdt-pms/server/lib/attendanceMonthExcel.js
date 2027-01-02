// lib/attendanceMonthExcel.js — Báo Cáo > Công Trong Tháng > "Excel Chi Tiết" (v33.94): trang 1 bảng công cả tháng theo ký hiệu, trang 2 mỗi người mỗi ngày một dòng
// kèm lý do, giờ nghỉ, giải thích, người duyệt. Mọi kết luận lấy từ bảng công (lib/attendanceBoard.js), ở đây chỉ trình bày lại.
const ExcelJS = require('exceljs');
const { sanitizeRowForFormulaInjection } = require('./adminExport');
const attendance = require('./attendance');
const board = require('./attendanceBoard');
const { labelOf } = require('./leaveTypes');
const { leaveDays: chargedDays } = require('./overtime');

const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], dowOf = (day) => new Date(`${day}T00:00:00`).getDay();
const STATUS = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối' };
const OFF_CODES = { ANNUAL: 'P', COMP: 'B', PAID: 'R', SICK: 'Ô', UNPAID: 'KL' };
const LEGEND = [['X', 'Đủ công'], ['M', 'Đi muộn'], ['S', 'Về sớm'], ['M/S', 'Đi muộn và về sớm'], ['T', 'Thiếu giờ chấm'], ['V', 'Vắng, chưa có đơn hay giải trình'], ['P', 'Phép năm'], ['B', 'Nghỉ bù'], ['R', 'Nghỉ việc riêng có lương'], ['Ô', 'Nghỉ ốm, chế độ'], ['KL', 'Không lương'], ['X+P', 'Đi làm một phần, nghỉ một phần (P, B, R, Ô, KL)'], ['CT', 'Công tác'], ['TC', 'Tăng ca'], ['L', 'Nghỉ lễ'], ['-', 'Ngày nghỉ, không có ca'], ['?', 'Chưa có dữ liệu chấm công'], ['', 'Để trống: ngày chưa tới, chưa vào làm hoặc đã nghỉ việc']];
const vn = (d) => String(d || '').split('-').reverse().join('/'), dm = (d) => vn(d).slice(0, 5), uniq = (list) => [...new Set(list.filter(Boolean))], round = (n, p = 1e4) => Math.round(n * p) / p;
const hhmm = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function codeOf(row, kinds) {
  const off = kinds.map(k => OFF_CODES[k]).filter(Boolean);
  if (row.gone) return '';
  if (row.blank) return { 'Nghỉ lễ': 'L', 'Ngày nghỉ': '-', 'Không có ca': '-', 'Chưa tới': '', 'Chưa vào làm': '' }[row.statusText] ?? '?';
  if (row.status === 'LEAVE') return off.join('+') || 'KL';
  if (row.status === 'TRIP') return row.recordType === 'OVERTIME' ? 'TC' : 'CT';
  const f = (x) => row.flags.includes(x), base = f('ABSENT') ? 'V' : f('MISSING') ? 'T' : f('LATE') && f('EARLY') ? 'M/S' : f('LATE') ? 'M' : f('EARLY') ? 'S' : row.in || row.out ? 'X' : '?';
  return off.length && base !== '?' ? `${['V', 'T', 'M', 'S', 'M/S'].includes(base) ? base : 'X'}+${off.join('+')}` : base;
}
// Màu theo việc còn phải làm: đỏ là vắng chưa xong, vàng là còn vướng, xanh là có nghỉ hoặc đã giải trình xong.
function toneOf(row, code) {
  if (code === '-' || code === 'L') return 'off';
  if (row.flags.length) return row.result === 'DONE' ? 'leave' : row.flags.includes('ABSENT') && row.result !== 'PENDING' ? 'bad' : 'warn';
  return code === 'CT' || code === 'TC' ? 'trip' : code === 'X' || code === '?' || !code ? '' : 'leave';
}
// row: một dòng bảng công. leaves: đơn chờ duyệt, đã duyệt phủ ngày này. sees(l): được xem chi tiết đơn ốm, thai sản. seesNote: được đọc nội dung giải trình (có thể nói về sức khoẻ). left: ngày làm cuối.
function dayView(row, { leaves = [], std = 8, overtime = 0, sees = () => true, seesNote = true, left = '', publicHolidays = [] }) {
  if (left && row.workDate > left && row.blank) row = { ...row, gone: true, credit: 0, statusText: 'Đã nghỉ việc' };
  const e = row.explain && STATUS[row.explain.status] ? row.explain : null, plan = e?.plan && e.plan.status !== 'CANCELLED' ? e.plan : null, hidden = (l) => ['SICK', 'MATERNITY'].includes(l.leaveType) && !sees(l), hourly = (l) => attendance.isHourlyLeave(l);
  // Ngày không phải làm, hoặc đi làm vào ngày nghỉ, nằm giữa một đơn nghỉ dài: đơn không tính ngày này. Có giờ chấm mà không có ca (siêu thị chưa xếp lịch) thì hỏi chính đơn đó có trừ ngày này không.
  const restDay = row.blank ? ['Ngày nghỉ', 'Nghỉ lễ', 'Không có ca', 'Đã nghỉ việc'].includes(row.statusText) : !row.shift && !!(row.in || row.out) && !Object.values(row.off || {}).some(n => n > 0);
  const mine = leaves.filter(l => hourly(l) || !restDay || (!row.blank && chargedDays(l, publicHolidays).some(([d]) => d === row.workDate))), done = mine.filter(l => l.status === 'APPROVED'), kinds = Object.entries(row.off || {}).filter(([, n]) => n > 0).map(([k]) => k);
  // Giờ nghỉ chỉ tính đơn đã duyệt của ngày bảng công đã tính (khớp số cộng trên màn hình): nghỉ theo giờ lấy đúng số giờ của đơn, nghỉ cả ngày theo số công của ngày.
  const byHour = !row.blank && done.length > 0 && done.every(hourly), days = byHour ? done.reduce((s, l) => s + (Number(l.daysCount) || 0), 0) : Object.values(row.off || {}).reduce((s, n) => s + n, 0), hours = byHour ? done.reduce((s, l) => s + (Number(l.hours) || (Number(l.daysCount) || 0) * std), 0) : days * std;
  const compHours = byHour ? done.filter(l => l.leaveType.startsWith('COMP')).reduce((s, l) => s + (Number(l.hours) || (Number(l.daysCount) || 0) * std), 0) : (row.off?.COMP || 0) * std;
  const reasons = uniq([...mine.map(l => (hidden(l) ? 'Nghỉ theo chế độ' : labelOf(l))), e && !plan && (board.EXPLAIN_TYPES[e.type] || ''), plan && `Đăng ký ${attendance.planText(plan)}`]), code = codeOf(row, kinds);
  return {
    code, tone: toneOf(row, code), day: row.workDate, name: row.name, dept: row.dept, employeeCode: row.employeeCode, shift: row.shift && Number.isInteger(row.startMin) && Number.isInteger(row.endMin) ? `${row.shift} ${hhmm(row.startMin)} – ${hhmm(row.endMin)}` : row.shift || '', in: row.in, out: row.out, late: row.lateMin || null, early: row.earlyMin || null,
    credit: round(row.credit || 0) || null, hours: row.in || row.out ? Number(row.hours) || null : null, statusText: row.statusText, reason: reasons.join('; '), from: mine.map(l => (hourly(l) ? l.startTime : dm(l.fromDate))).join('; '), to: mine.map(l => (hourly(l) ? l.endTime : dm(l.toDate || l.fromDate))).join('; '), leaveHours: round(hours) || null, leaveDays: round(days) || null, compHours,
    note: uniq([...mine.map(l => (hidden(l) ? '' : l.reason)), ...(seesNote ? [e?.reason, plan?.reason, row.absence?.reason] : [])]).join('; '), source: uniq([...mine.map(l => (l.source === 'EXPLAIN' ? 'Giải trình công' : 'Đơn đăng ký')), e && (plan ? 'Đăng ký trước' : 'Giải trình công')]).join('; '),
    state: uniq([...mine.map(l => STATUS[l.status]), e && STATUS[e.status]]).join('; ') || (['NEED', 'EXPIRED'].includes(row.result) ? board.RESULT_LABELS[row.result] : ''),
    by: uniq([...mine, e].filter(Boolean).flatMap(x => [...(x.approval?.log || []).map(s => s.name), x.approverName, x.decidedByName])).join(', '), overtime: round(overtime, 100) || null
  };
}

const COLOR = { head: 'FF1E3A5F', total: 'FF0F766E', rest: 'FF64748B', sum: 'FFE8EEF5', off: 'FFE2E8F0', bad: 'FFFDE2E2', warn: 'FFFFF4CC', leave: 'FFD9F2E6', trip: 'FFDCEBFB' };
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } }), edge = { style: 'thin', color: { argb: 'FFCBD5E1' } }, border = { top: edge, left: edge, right: edge, bottom: edge };
const FONT = { name: 'Arial', size: 10 }, WHITE = { ...FONT, bold: true, color: { argb: 'FFFFFFFF' } }, mid = { vertical: 'middle', horizontal: 'center', wrapText: true }, side = { vertical: 'middle', horizontal: 'left', wrapText: true };
const TOTALS = [['Tổng Công', 'credit'], ['Ngày Đi Làm', 'worked'], ['Giờ Công', 'hours'], ['Đi Muộn (lần)', 'late'], ['Về Sớm (lần)', 'early'], ['Thiếu Giờ Chấm', 'missing'], ['Vắng Chưa Có Đơn', 'absent'], ['Phép Năm (ngày)', 'annual'], ['Nghỉ Bù (giờ)', 'compHours'], ['Việc Riêng Có Lương (ngày)', 'paid'], ['Ốm, Chế Độ (ngày)', 'sick'], ['Không Lương (ngày)', 'unpaid'], ['Công Tác (ngày)', 'trip'], ['Giờ Làm Thêm', 'overtime']];
const DETAIL = [['Mã NV', 'employeeCode', 10], ['Họ Tên', 'name', 24], ['Phòng Ban / Siêu Thị', 'dept', 24], ['Ngày', 'day', 12, 1], ['Thứ', 'dow', 6, 1], ['Ca Làm', 'shift', 26], ['Giờ Đến', 'in', 9, 1], ['Giờ Về', 'out', 9, 1], ['Đi Muộn (phút)', 'late', 9, 1], ['Về Sớm (phút)', 'early', 9, 1], ['Công', 'credit', 7, 1], ['Giờ Công', 'hours', 8, 1], ['Giờ Làm Thêm', 'overtime', 9, 1], ['Tình Trạng', 'statusText', 24], ['Lý Do', 'reason', 22], ['Nghỉ Từ', 'from', 10, 1], ['Nghỉ Đến', 'to', 10, 1], ['Số Giờ Nghỉ', 'leaveHours', 9, 1], ['Tính Ra Ngày', 'leaveDays', 9, 1], ['Giải Thích Chi Tiết', 'note', 32], ['Nguồn', 'source', 17], ['Trạng Thái Duyệt', 'state', 16], ['Người Duyệt', 'by', 28]];

// people: [{ code, name, dept, totals, days: [dayView] }], đủ các ngày trong tháng. Ghi thẳng ra res từng phần như streamSheetToResponse().
async function streamMonth(res, { month, scope, people }) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="BangCongChiTiet_${month}.xlsx"`);
  const title = `${month.slice(5)}/${month.slice(0, 4)}`, last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(), page = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  const put = (cell, value, o = {}) => { cell.value = value; cell.font = o.font || FONT; cell.alignment = o.align || side; if (o.fill) cell.fill = fill(o.fill); if (o.border !== false) cell.border = border; };
  const top = (s, text, note) => { put(s.getCell(1, 1), text, { font: { ...FONT, size: 14, bold: true }, border: false, align: { vertical: 'middle' } }); put(s.getCell(2, 1), sanitizeRowForFormulaInjection({ v: note }).v, { border: false, align: { vertical: 'middle' } }); };
  const rest = async (i) => { if (i % 200 === 199) await new Promise(r => setImmediate(r)); return !res.destroyed; }; // người tải đã đóng thì dừng
  try {
    const a = wb.addWorksheet('Bảng Công Tháng', { views: [{ state: 'frozen', xSplit: 3, ySplit: 5 }], pageSetup: page }), t0 = 4 + last;
    [10, 24, 24, ...Array(last).fill(5.5), ...TOTALS.map(() => 9.5)].forEach((width, i) => { a.getColumn(i + 1).width = width; });
    top(a, `BẢNG CÔNG THÁNG ${title}`, `${scope}. ${people.length} nhân viên. Tổng Công gồm đi làm, nghỉ có lương và ngày lễ. Ý nghĩa ký hiệu ở cuối trang.`);
    ['Mã NV', 'Họ Tên', 'Phòng Ban / Siêu Thị'].forEach((h, i) => { put(a.getCell(4, i + 1), h, { font: WHITE, fill: COLOR.head, align: mid }); put(a.getCell(5, i + 1), '', { fill: COLOR.head }); });
    for (let d = 1; d <= last; d++) { const w = dowOf(`${month}-${String(d).padStart(2, '0')}`), f = w === 0 || w === 6 ? COLOR.rest : COLOR.head; put(a.getCell(4, 3 + d), d, { font: WHITE, fill: f, align: mid }); put(a.getCell(5, 3 + d), DOW[w], { font: WHITE, fill: f, align: mid }); }
    TOTALS.forEach(([h], i) => { put(a.getCell(4, t0 + i), h, { font: WHITE, fill: COLOR.total, align: mid }); put(a.getCell(5, t0 + i), '', { fill: COLOR.total }); });
    a.getRow(4).height = 54; for (let r = 1; r <= 5; r++) a.getRow(r).commit();
    for (let k = 0; k < people.length; k++) {
      const p = people[k], row = a.getRow(6 + k), safe = sanitizeRowForFormulaInjection({ code: p.code, name: p.name, dept: p.dept });
      [safe.code, safe.name, safe.dept].forEach((v, i) => put(row.getCell(i + 1), v));
      p.days.forEach((d, i) => put(row.getCell(4 + i), d.code, { fill: COLOR[d.tone], align: mid }));
      TOTALS.forEach(([, key], i) => put(row.getCell(t0 + i), Number(p.totals[key]) || 0, { font: { ...FONT, bold: true }, fill: COLOR.sum, align: mid }));
      row.commit(); if (!await rest(k)) return;
    }
    const at = 7 + people.length; put(a.getCell(at, 1), 'Ký hiệu', { font: { ...FONT, bold: true }, border: false }); a.getRow(at).commit();
    [...LEGEND, ['', 'Ô vàng: còn phải giải trình hoặc chờ duyệt', 'warn'], ['', 'Ô đỏ: vắng, chưa giải quyết', 'bad'], ['', 'Ô xanh: có nghỉ, hoặc đã giải trình xong', 'leave']].forEach(([c, text, tone], i) => { const row = a.getRow(at + 1 + i); put(row.getCell(1), c, { font: { ...FONT, bold: true }, align: mid, fill: COLOR[tone] }); put(row.getCell(2), text, { border: false, align: { vertical: 'middle' } }); row.commit(); });
    a.commit();

    const b = wb.addWorksheet('Chi Tiết Từng Ngày', { views: [{ state: 'frozen', xSplit: 4, ySplit: 4 }], pageSetup: { ...page, printTitlesRow: '4:4' } }), total = people.reduce((s, p) => s + p.days.length, 0);
    DETAIL.forEach(([, , width], i) => { b.getColumn(i + 1).width = width; });
    top(b, `CHI TIẾT CÔNG THÁNG ${title}`, `${scope}. Mỗi dòng một nhân viên, một ngày. Số giờ nghỉ chỉ tính đơn đã duyệt. Công gồm đi làm, nghỉ có lương và ngày lễ. Giờ công đã trừ giờ nghỉ giữa giờ.`);
    DETAIL.forEach(([h], i) => put(b.getCell(4, i + 1), h, { font: WHITE, fill: COLOR.head, align: mid })); b.getRow(4).height = 34;
    b.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + total, column: DETAIL.length } }; for (let r = 1; r <= 4; r++) b.getRow(r).commit();
    let n = 0;
    for (const p of people) for (const d of p.days) {
      const row = b.getRow(5 + n), v = sanitizeRowForFormulaInjection({ ...d, dow: DOW[dowOf(d.day)] });
      DETAIL.forEach(([, key, , center], i) => put(row.getCell(i + 1), key === 'day' ? new Date(`${d.day}T00:00:00Z`) : v[key] ?? null, { fill: COLOR[d.tone], align: center ? mid : side })); row.getCell(4).numFmt = 'dd/mm/yyyy';
      row.commit(); if (!await rest(n++)) return;
    }
    b.commit(); await wb.commit();
  } catch (err) { if (!res.headersSent) throw err; console.error('⛔ Xuất Excel dở dang:', err.message); res.destroy(); }
}
module.exports = { dayView, codeOf, streamMonth, LEGEND, TOTALS, DETAIL };
