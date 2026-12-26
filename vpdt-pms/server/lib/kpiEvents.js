// lib/kpiEvents.js — Nhật Ký Sự Kiện Phát Sinh (v33.05): mỗi dòng là một mã sự kiện trừ hoặc cộng KPI của một người trong một ngày, theo "Bảng tích mã sự kiện" công ty đang dùng. Hàm thuần.
// Kỳ nhật ký tháng N: từ ngày 25 tháng N-1 đến ngày 24 tháng N. Mã thuộc nhóm nào (group 1..5 = A..E) thì trừ hoặc cộng vào tiêu chuẩn gắn nhóm đó trên phiếu KPI (criteria[].group, chọn ở Cấu Hình).
const ExcelJS = require('exceljs');
const { HttpError } = require('./httpErrors');
const { excelFormulaGuard } = require('./adminExport');
const { round1, isDay, addMonths, text } = require('./kpiReview');

const { GROUPS, DEFAULT_CODES } = require('./kpiCodes');
const byCode = new Map(DEFAULT_CODES.map(c => [c.code, c]));
// Mỗi sự kiện chép sẵn nhóm, trừ hay cộng và nội dung mã lúc ghi (meta): đổi bảng mã sau này không làm đổi điểm đã ghi. Sự kiện trước v33.09 không có meta thì theo bảng đặt sẵn.
const metaOf = (ev) => ev.meta || byCode.get(ev.code) || { sign: -1, group: 0, name: ev.code };

const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const rangeOf = (month) => ({ from: `${addMonths(month, -1)}-25`, to: `${month}-24` });
function daysOf(month) { const { from, to } = rangeOf(month), out = []; for (let d = from; d <= to; d = nextDay(d)) out.push(d); return out; }
const monthOf = (day) => (Number(day.slice(8)) >= 25 ? addMonths(day.slice(0, 7), 1) : day.slice(0, 7));

// groups: các nhóm mã mà mẫu phiếu của người đó có; nhóm khác không ghi được (vd nhân viên không có tiêu chuẩn đào tạo thì không ghi mã nhóm E).
// codes: bảng mã của kỳ đó.
function cleanEvent(input, today, groups, codes = DEFAULT_CODES) {
  const date = String(input?.date || ''), c = codes.find(x => x.code.toLowerCase() === String(input?.code || '').toLowerCase()), percent = Number(input?.percent), note = text(input?.note, 1000);
  if (!isDay(date)) throw new HttpError(400, 'Ngày sự kiện không hợp lệ'); if (date > today) throw new HttpError(400, 'Không ghi sự kiện cho ngày chưa tới');
  if (!c) throw new HttpError(400, 'Vui lòng chọn mã sự kiện'); if (!groups.includes(c.group)) throw new HttpError(400, `Mã ${c.code} không áp dụng: phiếu KPI của người này không có tiêu chuẩn thuộc nhóm ${'ABCDE'[c.group - 1]}`);
  if (input?.percent === '' || !Number.isFinite(percent) || percent < c.min || percent > c.max) throw new HttpError(400, `Mã ${c.code}: tỷ lệ ${c.sign < 0 ? 'trừ' : 'cộng'} phải từ ${c.min}% đến ${c.max}%`);
  if (!note) throw new HttpError(400, 'Vui lòng ghi rõ nguyên nhân');
  return { date, code: c.code, percent: round1(percent), note, meta: { group: c.group, sign: c.sign, name: c.name } };
}
// Mã trừ có hiệu lực ngay. Mã cộng (khen thưởng) phải được phê duyệt mới cộng điểm: approval { status: PENDING | OK | REJECT, by, name, at, comment }.
const statusOf = (ev) => (metaOf(ev).sign < 0 ? 'OK' : ev.approval?.status || 'PENDING');
const needsApproval = (ev) => metaOf(ev).sign > 0;
// Bản gửi về trình duyệt, kèm nội dung mã.
const view = ({ meta, ...ev }) => { const c = metaOf({ ...ev, meta }); return { ...ev, sign: c.sign, group: c.group, name: c.name, status: statusOf({ ...ev, meta }) }; };
// Bản cho chính nhân viên: chỉ kết quả, không kèm trao đổi giữa người ghi và người duyệt.
const ownView = (ev) => { const { infoRequests, approval, ...rest } = view(ev); return rest; };
// Mã khen thưởng ghi trước khi có bước phê duyệt (v33.05), phiếu đã chấm: điểm đã chốt, coi như đã duyệt.
const settled = (ev) => (needsApproval(ev) && !ev.approval ? { ...ev, approval: { status: 'OK' } } : ev);
const label = (ev) => `${ev.code}${metaOf(ev).sign < 0 ? '-' : '+'}${String(ev.percent).replace('.', ',')}%`;

// Nhật ký của một kỳ tác động lên phiếu thế nào. → { rows: theo tiêu chuẩn [{ minus, plus, suggest }], overflow }
// Mã khen thưởng chưa duyệt hoặc bị từ chối không tính.
// suggest: điểm quản lý theo nhật ký = điểm chuẩn - trừ + cộng, trong khoảng 0..điểm chuẩn. Phần trừ vượt điểm chuẩn (vd c3 trừ 50% ở tiêu chuẩn 10%) là overflow, trừ thẳng vào tổng điểm.
function effectOn(criteria, events) {
  const rows = criteria.map(() => ({ minus: 0, plus: 0 })); let outside = 0;
  for (const ev of events) { const c = metaOf(ev); if (!c.group || statusOf(ev) !== 'OK') continue; const r = rows[criteria.findIndex(x => x.group === c.group)]; if (r) r[c.sign < 0 ? 'minus' : 'plus'] += ev.percent; else if (c.sign < 0) outside += ev.percent; }
  let overflow = outside; const out = rows.map((r, i) => { const w = criteria[i].weight, raw = w - r.minus + r.plus; if (raw < 0) overflow -= raw; return { minus: round1(r.minus), plus: round1(r.plus), suggest: round1(Math.min(w, Math.max(0, raw))) }; });
  return { rows: out, overflow: round1(overflow) };
}

// File "NHẬT KÝ SỰ KIỆN PHÁT SINH (Bảng tích mã sự kiện)" đúng bố cục đang dùng.
function buildWorkbook({ month, people, events, manager, today, codes = DEFAULT_CODES }) {
  const wb = new ExcelJS.Workbook(), days = daysOf(month), last = days.length + 3, ws = wb.addWorksheet('KPI', { views: [{ state: 'frozen', xSplit: 2, ySplit: 8 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const box = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }, vn = (d) => d.split('-').reverse().join('/');
  ws.getColumn(1).width = 4; ws.getColumn(2).width = 26; days.forEach((d, i) => { ws.getColumn(i + 3).width = 6; }); ws.getColumn(last).width = 34;
  const put = (r, c1, c2, v, o = {}) => { if (c2 > c1) ws.mergeCells(r, c1, o.r2 || r, c2); else if (o.r2) ws.mergeCells(r, c1, o.r2, c1); const c = ws.getCell(r, c1); c.value = excelFormulaGuard(v ?? ''); c.font = { name: 'Times New Roman', size: o.size || 10, bold: !!o.bold }; c.alignment = { wrapText: true, vertical: 'middle', horizontal: o.center ? 'center' : 'left' }; if (o.box) for (let x = r; x <= (o.r2 || r); x++) for (let y = c1; y <= c2; y++) ws.getCell(x, y).border = box; };
  put(2, 1, last, 'NHẬT KÝ SỰ KIỆN PHÁT SINH', { bold: true, center: true, size: 14 }); put(3, 1, last, '(Bảng tích mã sự kiện)', { center: true }); put(4, 1, last, `PHÒNG/ĐƠN VỊ: ${[...new Set(people.map(p => p.dept).filter(Boolean))].slice(0, 5).join(', ')}`, { bold: true });
  put(5, 2, 2, 'Quản lý trực tiếp', { bold: true }); put(5, 3, 10, manager); put(6, 2, last, 'Muốn sửa rồi nhập lại vào phần mềm thì sửa ở trang "Danh sách" của file này.', { size: 9 }); put(5, last - 5, last - 1, 'Ngày phát hành:', { bold: true }); put(5, last, last, vn(today));
  const cut = days.findIndex(d => d.startsWith(month)), h = { bold: true, center: true, box: true }; put(7, 1, 1, 'TT', { ...h, r2: 8 }); put(7, 2, 2, 'HỌ VÀ TÊN', { ...h, r2: 8 }); put(7, 3, cut + 2, `Tháng ${days[0].slice(5, 7)}/${days[0].slice(0, 4)}`, h); put(7, cut + 3, last - 1, `Tháng ${month.slice(5)}/${month.slice(0, 4)}`, h); put(7, last, last, 'Ghi chú', { ...h, r2: 8 });
  days.forEach((d, i) => put(8, i + 3, i + 3, String(Number(d.slice(8))), h)); let n = 8;
  people.forEach((p, k) => {
    const own = events.filter(x => x.employeeCode === p.code); n++; put(n, 1, 1, String(k + 1), { box: true, center: true }); put(n, 2, 2, p.name, { box: true });
    days.forEach((d, i) => put(n, i + 3, i + 3, own.filter(x => x.date === d).map(x => x.code).join('\n'), { box: true, center: true })); const notes = own.map(x => `${label(x)}${{ PENDING: ' (chờ duyệt)', REJECT: ' (không duyệt)' }[statusOf(x)] || ''}: ${x.note}`).join('\n'); put(n, last, last, notes, { box: true }); ws.getRow(n).height = Math.max(18, Math.min(400, own.reduce((s, x) => s + Math.ceil((label(x).length + x.note.length + 2) / 36), 0) * 14));
  });
  n += 2; put(n, 1, 1, 'Mã', h); put(n, 2, last - 1, 'Sự kiện', h); put(n, last, last, 'Trừ / cộng KPI', h);
  GROUPS.forEach((g, i) => { n++; put(n, 1, 1, 'ABCDE'[i], { ...h }); put(n, 2, last, g, { bold: true, box: true }); codes.filter(c => c.group === i + 1).forEach(c => { n++; put(n, 1, 1, c.code, { box: true, center: true, size: 9 }); put(n, 2, last - 1, c.name, { box: true }); put(n, last, last, `${c.sign < 0 ? 'Trừ' : 'Cộng'} ${c.min}% - ${c.max}%`, { box: true, center: true }); ws.getRow(n).height = c.name.length > 190 ? 30 : 18; }); });
  return wb;
}

module.exports = { statusOf, needsApproval, GROUPS, metaOf, rangeOf, daysOf, monthOf, cleanEvent, view, ownView, settled, label, effectOn, buildWorkbook };
