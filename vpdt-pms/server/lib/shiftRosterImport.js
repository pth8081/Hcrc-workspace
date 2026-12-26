// lib/shiftRosterImport.js — Lịch phân ca siêu thị bằng Excel: tải mẫu, xuất lịch, đọc file, so với lịch đang có. Không ghi CSDL (routes/shiftRosterImport.js ghi).
// Mẫu: mỗi dòng một nhân viên, mỗi cột một ngày, ô ghi Mã Ca. OFF = nghỉ (bỏ ca đang có). Để trống = giữ nguyên.
const ExcelJS = require('exceljs');
const { HttpError } = require('./httpErrors');
const { streamFirstSheetRows, cellToText, cellRaw } = require('./xlsxSafeRead');
const { localDateStr, isHourlyLeave } = require('./attendance');
const { findLockedPayrollPeriodForDate } = require('./payroll');

const OFF = 'OFF';
const MAX_DAYS = 366;
const MAX_ROWS = 2000;
const MAX_ERRORS = 200;
const DATE_COL_START = 3; // cột A: Mã NV, B: Họ Tên
const norm = (s) => String(s ?? '').normalize('NFC').trim().toUpperCase();

function isDay(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v) && localDateStr(new Date(`${v}T00:00:00`)) === v; }
function listDays(from, to) {
  const out = [];
  for (const d = new Date(`${from}T00:00:00`); localDateStr(d) <= to; d.setDate(d.getDate() + 1)) out.push(localDateStr(d));
  return out;
}
function assertRange(from, to, maxDays = MAX_DAYS) {
  if (!isDay(String(from || '')) || !isDay(String(to || ''))) throw new HttpError(400, 'Vui lòng chọn Từ Ngày và Đến Ngày');
  if (to < from) throw new HttpError(400, 'Đến Ngày phải sau hoặc bằng Từ Ngày');
  // Đếm trước khi dựng danh sách: gõ nhầm năm 9999 mà dựng hết là treo cả tiến trình.
  if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > maxDays) throw new HttpError(400, `Mỗi lần tối đa ${maxDays} ngày`);
  return listDays(from, to);
}
const vnDay = (d) => d.split('-').reverse().join('/');
const isFullDayLeave = (l) => l.status === 'APPROVED' && !isHourlyLeave(l.leaveType);
function mondayOf(day) { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return localDateStr(d); }
const activeShifts = (templates) => (templates || []).filter(t => t && t.isActive !== false && norm(t.shiftCode));

// Không có roster: mẫu trống. Có roster (mọi dòng chưa huỷ của các nhân viên này trong khoảng ngày): xuất lịch đang có, để sửa
// hoặc đổi ngày rồi up lại. Tuần (thứ 2 - chủ nhật) nào nhân viên đã có ca thì ngày không có ca ghi OFF, nên up sang kỳ khác ra đúng lịch
// cũ; tuần chưa phân thì để trống. leaves: đơn nghỉ; ngày nghỉ đã duyệt và ca đã ngừng dùng để trống, tô cam để người dùng tự điền.
// Dòng ngày: ô C1 là ngày thật, các ô sau là công thức =$C$1+n, nên chỉ cần gõ lại C1.
function buildRosterWorkbook({ store, days, employees, templates, roster, leaves }) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Lịch Phân Ca', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  const shifts = activeShifts(templates);
  const codeById = new Map(shifts.map(t => [t.id, t.shiftCode]));
  // Ca ở siêu thị khác để trống: file của siêu thị này không đụng tới.
  const have = new Map((roster || []).map(r => [`${r.employeeCode}|${r.workDate}`, r.storeCode === store ? codeById.get(r.shiftTemplateId) || null : null]));
  const mine = (roster || []).filter(r => r.storeCode === store);
  const retired = new Set(mine.filter(r => !codeById.has(r.shiftTemplateId)).map(r => `${r.employeeCode}|${r.workDate}`));
  const scheduledWeeks = new Set(mine.map(r => `${r.employeeCode}|${mondayOf(r.workDate)}`));
  const leavesByCode = new Map(employees.map(e => [e.code, []]));
  for (const l of leaves || []) if (isFullDayLeave(l) && l.fromDate <= days.at(-1) && l.toDate >= days[0]) leavesByCode.get(l.employeeCode)?.push(l);
  const onLeave = (code, d) => leavesByCode.get(code).some(l => l.fromDate <= d && l.toDate >= d);
  const cellOf = (code, d) => (have.has(`${code}|${d}`) ? have.get(`${code}|${d}`) : !onLeave(code, d) && scheduledWeeks.has(`${code}|${mondayOf(d)}`) ? OFF : null);
  const asDate = (d) => new Date(`${d}T00:00:00Z`);
  sheet.addRow(['Mã NV', 'Họ Tên', ...days.map((d, i) => (i ? { formula: `$C$1+${i}`, result: asDate(d) } : asDate(d)))]);
  employees.forEach(e => {
    const row = sheet.addRow([e.code, e.name, ...days.map(d => cellOf(e.code, d))]);
    if (roster) days.forEach((d, i) => { if (retired.has(`${e.code}|${d}`) || (!have.has(`${e.code}|${d}`) && onLeave(e.code, d))) row.getCell(DATE_COL_START + i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFED7AA' } }; });
  });
  sheet.getColumn(1).width = 12; sheet.getColumn(2).width = 26;
  const head = sheet.getRow(1);
  head.font = { bold: true }; head.alignment = { horizontal: 'center', vertical: 'middle' }; head.height = 22;
  days.forEach((d, i) => {
    const cell = head.getCell(DATE_COL_START + i);
    sheet.getColumn(DATE_COL_START + i).width = 11.5;
    sheet.getColumn(DATE_COL_START + i).alignment = { horizontal: 'center' };
    cell.numFmt = 'dd/mm/yyyy';
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i ? 'FFCCFBF1' : 'FF5EEAD4' } };
  });
  head.getCell(DATE_COL_START).note = 'Gõ lại ngày ở ô này, các ngày sau tự đổi theo.';
  // Tô vàng thứ 7, chủ nhật bằng định dạng có điều kiện để đổi ngày thì màu đổi theo.
  sheet.addConditionalFormatting({ ref: `C1:${sheet.getColumn(DATE_COL_START + days.length - 1).letter}1`, rules: [{ type: 'expression', priority: 1, formulae: ['WEEKDAY(C1,2)>5'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFDE68A' } } } }] });
  const codes = wb.addWorksheet('Mã Ca');
  codes.addRow(['Mã Ca', 'Tên Ca', 'Giờ Làm']);
  shifts.forEach(t => codes.addRow([t.shiftCode, t.shiftName, `${t.startTime} - ${t.endTime}${t.startTime2 ? `, ${t.startTime2} - ${t.endTime2}` : ''}`]));
  codes.addRow([OFF, 'Nghỉ, bỏ ca đang có', '']);
  codes.getColumn(1).width = 14; codes.getColumn(2).width = 30; codes.getColumn(3).width = 26; codes.getRow(1).font = { bold: true };
  if (employees.length && days.length) {
    sheet.dataValidations.add(`C2:${sheet.getColumn(DATE_COL_START + days.length - 1).letter}${Math.max(employees.length + 1, 200)}`, {
      type: 'list', allowBlank: true, formulae: [`'Mã Ca'!$A$2:$A$${shifts.length + 2}`], showErrorMessage: true, errorTitle: 'Mã ca không đúng', error: 'Chọn mã ca trong danh sách, hoặc OFF nếu nghỉ'
    });
  }
  const guide = wb.addWorksheet('Hướng Dẫn');
  guide.getColumn(1).width = 110;
  [`Lịch phân ca: ${store}, từ ${vnDay(days[0])} đến ${vnDay(days.at(-1))}`,
    'Mỗi dòng là một nhân viên, mỗi cột là một ngày. Ô ghi Mã Ca (xem sheet "Mã Ca").',
    'Ô để trống: giữ nguyên lịch đang có trên phần mềm. Muốn cho nghỉ hoặc bỏ ca đã phân thì ghi OFF.',
    'Dùng lại lịch cho tuần hoặc tháng khác: gõ lại ngày đầu tiên ở ô C1, các ngày sau tự đổi theo, rồi up lại file. Nên chọn ngày cùng thứ (thứ 2 sang thứ 2).',
    'File xuất ra: ô màu cam để trống là ngày nghỉ phép đã duyệt hoặc ca đã ngừng dùng. Dùng lại cho kỳ khác thì tự điền ca vào các ô này.',
    'Muốn thêm cột ngày ở cuối thì gõ ngày vào dòng 1 (không kéo ô bên cạnh sang). Có thể xoá bớt cột ngày (giữ lại cột C) hoặc xoá dòng nhân viên không cần đổi.',
    'File này chỉ để phân ca. Nghỉ phép: nhân viên nộp đơn trên phần mềm.'].forEach(t => guide.addRow([t]));
  guide.getRow(1).font = { bold: true };
  return wb;
}

// Ngày ở dòng tiêu đề: ô ngày của Excel, hoặc chữ có dạng dd/mm/yyyy (kể cả "T2 01/12/2026").
function parseHeaderDay(cell) {
  const raw = cellRaw(cell);
  if (raw?.error || raw?.formula || raw?.sharedFormula) throw new HttpError(400, 'Dòng ngày trong file bị lỗi công thức (thường do xoá cột C). Vui lòng gõ lại ngày dạng dd/mm/yyyy ở dòng 1, lưu file rồi up lại');
  if (typeof raw === 'number' && raw > 36526 && raw < 73051) return new Date(Math.round((Math.floor(raw) - 25569) * 86400000)).toISOString().slice(0, 10);
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : new Date(raw.getTime() + 43200000).toISOString().slice(0, 10);
  const text = cellToText(raw).trim();
  const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const day = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
  return isDay(day) ? day : null;
}

// → { cells: [{ row, employeeCode, workDate, shiftTemplateId|null }], errors: [{ row, message }], blanks: ['mã|ngày'], days }
async function parseRosterFile(buffer, { employees, templates }) {
  const errors = [], cells = [], blanks = [];
  const fail = (row, message) => { if (errors.length < MAX_ERRORS) errors.push({ row, message }); };
  const byCode = new Map(employees.map(e => [norm(e.code), e]));
  const shiftByCode = new Map();
  for (const t of activeShifts(templates)) { const k = norm(t.shiftCode); shiftByCode.set(k, shiftByCode.has(k) ? 'DUP' : t.id); }
  const seen = new Map();
  let days = null, count = 0, tooMany = false;
  await streamFirstSheetRows(buffer, (row, rowNumber) => {
    if (!days) {
      if (norm(cellToText(cellRaw(row[0]))) !== 'MÃ NV') throw new HttpError(400, 'Dòng 1 phải bắt đầu bằng cột "Mã NV". Vui lòng dùng đúng file mẫu (Tải Mẫu)');
      days = [];
      const used = new Set();
      for (let i = DATE_COL_START - 1; i < row.length; i++) {
        const day = parseHeaderDay(row[i]), text = cellToText(cellRaw(row[i])).trim();
        if (!text) continue;
        if (!day) { fail(rowNumber, `Tiêu đề cột "${text.slice(0, 40)}" không phải ngày (dd/mm/yyyy), cột này bị bỏ qua`); continue; }
        if (used.has(day)) throw new HttpError(400, `Ngày ${vnDay(day)} có ở hai cột, vui lòng xoá bớt một cột`);
        // Ô công thức =$C$1+n mang kết quả cũ (chương trình bảng tính chưa tính lại): ghi theo là đè nhầm lịch kỳ cũ.
        const plus = /^=?\$?C\$?1\s*\+\s*(\d+)$/i.exec(String(row[i]?.formula || ''));
        if (plus && days[0]?.i === DATE_COL_START - 1 && Date.parse(day) - Date.parse(days[0].day) !== Number(plus[1]) * 86400000) {
          throw new HttpError(400, `Dòng ngày chưa đổi theo ô C1 (cột ${vnDay(day)}). Vui lòng mở file bằng Excel, bấm F9 rồi lưu lại, hoặc gõ tay từng ngày`);
        }
        used.add(day); days.push({ i, day });
      }
      if (!days.length) throw new HttpError(400, 'Không tìm thấy cột ngày nào ở dòng 1');
      if (days.length > MAX_DAYS) throw new HttpError(400, `Mỗi file tối đa ${MAX_DAYS} ngày`);
      return true;
    }
    const code = cellToText(cellRaw(row[0])).trim();
    const filled = days.some(({ i }) => cellToText(cellRaw(row[i])).trim());
    if (!code && !filled) return true;
    if (++count > MAX_ROWS) { tooMany = true; return false; }
    if (!code) { fail(rowNumber, 'Thiếu Mã NV'); return true; }
    const emp = byCode.get(norm(code));
    if (!emp) { if (filled) fail(rowNumber, `Mã NV "${code.slice(0, 40)}" không phải nhân viên đang làm ở siêu thị này`); return true; }
    if (seen.has(emp.code)) { fail(rowNumber, `Mã NV "${emp.code}" trùng với dòng ${seen.get(emp.code)}`); return true; }
    seen.set(emp.code, rowNumber);
    for (const { i, day } of days) {
      const raw = cellRaw(row[i]);
      if (raw?.error || raw?.formula || raw?.sharedFormula) { // thư viện đọc ô công thức lỗi thành công thức không có kết quả
        fail(rowNumber, `Ngày ${vnDay(day)}: ô công thức bị lỗi hoặc không có kết quả, vui lòng gõ mã ca trực tiếp`); continue; }
      const text = norm(cellToText(cellRaw(row[i])));
      if (!text) { blanks.push(`${emp.code}|${day}`); continue; }
      if (text === OFF) { cells.push({ row: rowNumber, employeeCode: emp.code, workDate: day, shiftTemplateId: null }); continue; }
      const id = shiftByCode.get(text);
      if (id === 'DUP') fail(rowNumber, `Mã ca "${text}" có ở hai mẫu ca, báo Nhân Sự sửa lại Mẫu Ca`);
      else if (id === undefined) fail(rowNumber, `Ngày ${vnDay(day)}: mã ca "${text.slice(0, 30)}" không có trong Mẫu Ca`);
      else cells.push({ row: rowNumber, employeeCode: emp.code, workDate: day, shiftTemplateId: id });
    }
    return true;
  }, { raw: true });
  if (!days) throw new HttpError(400, 'File trống, không có dữ liệu');
  if (tooMany) throw new HttpError(400, `File quá nhiều dòng (tối đa ${MAX_ROWS})`);
  return { cells, errors, blanks, days: days.map(d => d.day).sort() };
}

// So các ô cần đặt với lịch đang có. Dùng cho cả xem trước lẫn lúc ghi (trong khoá), nên người khác vừa sửa thì kết quả vẫn đúng.
// roster: mọi dòng chưa huỷ của các nhân viên này trong khoảng ngày; leaves: đơn nghỉ; swappedAway: 'mã|ngày' đã nhường ca cho người khác.
function planRoster(cells, { store, roster, leaves, payrollPeriods, swappedAway }) {
  const current = new Map(roster.filter(r => r.status !== 'CANCELLED').map(r => [`${r.employeeCode}|${r.workDate}`, r]));
  const leavesByCode = new Map();
  for (const l of leaves || []) if (isFullDayLeave(l)) leavesByCode.set(l.employeeCode, [...(leavesByCode.get(l.employeeCode) || []), l]);
  const locked = new Map();
  const lockedPeriod = (day) => { const m = day.slice(0, 7); if (!locked.has(m)) locked.set(m, findLockedPayrollPeriodForDate(payrollPeriods, day)); return locked.get(m); };
  const out = { changes: [], skipped: [], same: 0 };
  for (const c of cells) {
    const key = `${c.employeeCode}|${c.workDate}`, cur = current.get(key);
    if ((cur?.shiftTemplateId ?? null) === c.shiftTemplateId) { out.same++; continue; }
    const skip = (reason) => out.skipped.push({ ...c, reason });
    if (lockedPeriod(c.workDate)) { skip('kỳ lương tháng này đã chốt'); continue; }
    if (cur && cur.storeCode !== store) { skip(`đang có ca ở ${cur.storeCode}`); continue; }
    if (cur?.status === 'SWAPPED' || swappedAway?.has(key)) { skip('ngày này đã duyệt đổi ca, muốn sửa thì huỷ ca và phân tay'); continue; }
    if (c.shiftTemplateId && (leavesByCode.get(c.employeeCode) || []).some(l => l.fromDate <= c.workDate && l.toDate >= c.workDate)) { skip('đã có đơn nghỉ được duyệt'); continue; }
    out.changes.push({ employeeCode: c.employeeCode, workDate: c.workDate, shiftTemplateId: c.shiftTemplateId, before: cur?.shiftTemplateId ?? null, rosterId: cur?.id ?? null });
  }
  return out;
}

module.exports = { OFF, MAX_DAYS, isDay, listDays, assertRange, buildRosterWorkbook, parseRosterFile, planRoster };
