// lib/kpiEvents.js — Nhật Ký Sự Kiện Phát Sinh (v33.05): mỗi dòng là một mã sự kiện trừ hoặc cộng KPI của một người trong một ngày, theo "Bảng tích mã sự kiện" công ty đang dùng. Hàm thuần.
// Kỳ nhật ký tháng N: từ ngày 25 tháng N-1 đến ngày 24 tháng N. Mã thuộc nhóm nào (group 1..5 = A..E) thì trừ hoặc cộng vào tiêu chuẩn gắn nhóm đó trên phiếu KPI (criteria[].group, chọn ở Cấu Hình).
const ExcelJS = require('exceljs');
const { HttpError } = require('./httpErrors');
const { excelFormulaGuard } = require('./adminExport');
const { round1, isDay, addMonths, text } = require('./kpiReview');

const GROUPS = ['Khối lượng, tiến độ thực hiện công việc', 'Chất lượng, kết quả thực hiện công việc', 'Kỷ luật làm việc/Tinh thần phối hợp, hợp tác', 'Lập kế hoạch và tổ chức công việc', 'Đào tạo, phát triển nhân viên'];
const e = (code, group, min, max, name) => ({ code, group, sign: code[0] === 'm' ? 1 : -1, min, max, name });
const CODES = [
  e('a1', 1, 1, 40, 'Một lần chậm thời gian hoàn thành công việc được giao'),
  e('b1', 2, 1, 30, 'Một lần không hoàn thành đúng yêu cầu chất lượng công việc (đã được quy định rõ, cụ thể về tiêu chuẩn) được giao'),
  e('c1', 3, 1, 10, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng Văn hóa doanh nghiệp ở mức độ không nghiêm trọng (tham chiếu Nội quy lao động)'),
  e('c2', 3, 10, 50, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng VHDN ở mức độ nghiêm trọng hoặc tái phạm việc vi phạm kỷ luật không nghiêm trọng'),
  e('c3', 3, 50, 100, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng VHDN ở mức độ đặc biệt nghiêm trọng hoặc tái phạm vi phạm kỷ luật nghiêm trọng'),
  e('d1', 4, 1, 10, 'Không có kế hoạch thực hiện công việc cho bản thân và cho đơn vị gây ảnh hưởng liên đới đến cá nhân và/hoặc bộ phận khác'),
  e('d2', 4, 1, 10, 'Chậm không tham gia ý kiến hoặc không cung cấp thông tin đối với Kế hoạch, công việc của bộ phận khác theo đúng chức năng, nhiệm vụ và theo quy định phải tham gia ý kiến hoặc cung cấp thông tin'),
  e('d3', 4, 1, 10, 'Một lần có phản hồi của CBNV thuộc quyền về việc phân công công việc chồng chéo hoặc bố trí công việc không phù hợp và được chứng minh là đúng'),
  e('e1', 5, 1, 10, 'Một ngày chậm trong việc lập kế hoạch đào tạo định kỳ của bộ phận hoặc không tổng hợp nhu cầu đào tạo của bộ phận theo quy định hoặc hướng dẫn'),
  e('e2', 5, 1, 10, 'Một lần có phản hồi của CBNV thuộc quyền về việc không được quản lý đào tạo, hướng dẫn công việc theo đúng trách nhiệm hoặc việc đào tạo, hướng dẫn không đạt hiệu quả do lỗi chủ quan của quản lý và được chứng minh là đúng'),
  // Mã "Khác": file cũ có Khac2-1% và phiếu KPI cùng người bị trừ 1% ở tiêu chuẩn 2, nên số đi kèm là số thứ tự tiêu chuẩn.
  ...GROUPS.map((g, i) => e(`Khac${i + 1}`, i + 1, 1, [40, 30, 10, 10, 10][i], `Lý do khác thuộc tiêu chuẩn: ${g}`)),
  e('m1', 1, 1, 40, 'Khen thưởng do Hoàn thành vượt thời gian, tiến độ công việc được giao từ 5 ngày trở lên, đối với công việc mang tính phức tạp'),
  e('m2', 2, 1, 30, 'Khen thưởng do Hoàn thành vượt mong đợi, kỳ vọng về chất lượng công việc mang tính phức tạp, thể hiện rõ sự sáng tạo, chuyên nghiệp, trách nhiệm, có sáng kiến được áp dụng vào thực tế công việc'),
  e('m3', 3, 1, 100, 'Khen thưởng khi Thể hiện là tấm gương trong việc thực hiện đúng văn hóa doanh nghiệp, tuân thủ kỷ luật nội bộ, thường xuyên nhắc nhở đồng nghiệp tuân thủ kỷ luật, thành tích được ghi nhận từ các cấp lãnh đạo'),
  e('m4', 4, 1, 10, 'Khen thưởng khi Thể hiện sự nghiêm túc, chuyên nghiệp và thể hiện năng lực xuất sắc trong việc lập kế hoạch, tổ chức thực hiện công việc theo kế hoạch, phân công, giao việc cho nhân viên, kết quả góp phần gia tăng hiệu quả công việc, được các quản lý đồng cấp và cấp trên thừa nhận'),
  e('m5', 5, 1, 10, 'Khen thưởng khi Thể hiện được là hình mẫu người quản lý tích cực, hiệu quả trong hoạt động đào tạo nội bộ, huấn luyện nhân viên và đạt được thành quả rõ rệt, giúp nhân viên tiến bộ, đóng góp nguồn kế cận được các quản lý đồng cấp và cấp trên thừa nhận')
];
const byCode = new Map(CODES.map(c => [c.code, c]));

const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const rangeOf = (month) => ({ from: `${addMonths(month, -1)}-25`, to: `${month}-24` });
function daysOf(month) { const { from, to } = rangeOf(month), out = []; for (let d = from; d <= to; d = nextDay(d)) out.push(d); return out; }
const monthOf = (day) => (Number(day.slice(8)) >= 25 ? addMonths(day.slice(0, 7), 1) : day.slice(0, 7));

// groups: các nhóm mã mà mẫu phiếu của người đó có; nhóm khác không ghi được (vd nhân viên không có tiêu chuẩn đào tạo thì không ghi mã nhóm E).
function cleanEvent(input, today, groups) {
  const date = String(input?.date || ''), c = byCode.get(String(input?.code || '')), percent = Number(input?.percent), note = text(input?.note, 1000);
  if (!isDay(date)) throw new HttpError(400, 'Ngày sự kiện không hợp lệ'); if (date > today) throw new HttpError(400, 'Không ghi sự kiện cho ngày chưa tới');
  if (!c) throw new HttpError(400, 'Vui lòng chọn mã sự kiện'); if (!groups.includes(c.group)) throw new HttpError(400, `Mã ${c.code} không áp dụng: phiếu KPI của người này không có tiêu chuẩn thuộc nhóm ${'ABCDE'[c.group - 1]}`);
  if (input?.percent === '' || !Number.isFinite(percent) || percent < c.min || percent > c.max) throw new HttpError(400, `Mã ${c.code}: tỷ lệ ${c.sign < 0 ? 'trừ' : 'cộng'} phải từ ${c.min}% đến ${c.max}%`);
  if (!note) throw new HttpError(400, 'Vui lòng ghi rõ nguyên nhân');
  return { date, code: c.code, percent: round1(percent), note };
}
// Mã trừ có hiệu lực ngay. Mã khen thưởng (m1..m5) phải được phê duyệt mới cộng điểm: approval { status: PENDING | OK | REJECT, by, name, at, comment }.
const statusOf = (ev) => ((byCode.get(ev.code)?.sign ?? -1) < 0 ? 'OK' : ev.approval?.status || 'PENDING');
const needsApproval = (code) => byCode.get(code)?.sign > 0;
// Bản gửi về trình duyệt, kèm nội dung mã.
const view = (ev) => { const c = byCode.get(ev.code) || { sign: -1, group: 0, name: ev.code }; return { ...ev, sign: c.sign, group: c.group, name: c.name, status: statusOf(ev) }; };
// Bản cho chính nhân viên: chỉ kết quả, không kèm trao đổi giữa người ghi và người duyệt.
const ownView = (ev) => { const { infoRequests, approval, ...rest } = view(ev); return rest; };
// Mã khen thưởng ghi trước khi có bước phê duyệt (v33.05), phiếu đã chấm: điểm đã chốt, coi như đã duyệt.
const settled = (ev) => (needsApproval(ev.code) && !ev.approval ? { ...ev, approval: { status: 'OK' } } : ev);
const label = (ev) => `${ev.code}${(byCode.get(ev.code)?.sign ?? -1) < 0 ? '-' : '+'}${String(ev.percent).replace('.', ',')}%`;

// Nhật ký của một kỳ tác động lên phiếu thế nào. → { rows: theo tiêu chuẩn [{ minus, plus, suggest }], overflow }
// Mã khen thưởng chưa duyệt hoặc bị từ chối không tính.
// suggest: điểm quản lý theo nhật ký = điểm chuẩn - trừ + cộng, trong khoảng 0..điểm chuẩn. Phần trừ vượt điểm chuẩn (vd c3 trừ 50% ở tiêu chuẩn 10%) là overflow, trừ thẳng vào tổng điểm.
function effectOn(criteria, events) {
  const rows = criteria.map(() => ({ minus: 0, plus: 0 })); let outside = 0;
  for (const ev of events) { const c = byCode.get(ev.code); if (!c || statusOf(ev) !== 'OK') continue; const r = rows[criteria.findIndex(x => x.group === c.group)]; if (r) r[c.sign < 0 ? 'minus' : 'plus'] += ev.percent; else if (c.sign < 0) outside += ev.percent; }
  let overflow = outside; const out = rows.map((r, i) => { const w = criteria[i].weight, raw = w - r.minus + r.plus; if (raw < 0) overflow -= raw; return { minus: round1(r.minus), plus: round1(r.plus), suggest: round1(Math.min(w, Math.max(0, raw))) }; });
  return { rows: out, overflow: round1(overflow) };
}

// File "NHẬT KÝ SỰ KIỆN PHÁT SINH (Bảng tích mã sự kiện)" đúng bố cục đang dùng.
function buildWorkbook({ month, people, events, manager, today }) {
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
  GROUPS.forEach((g, i) => { n++; put(n, 1, 1, 'ABCDE'[i], { ...h }); put(n, 2, last, g, { bold: true, box: true }); CODES.filter(c => c.group === i + 1).forEach(c => { n++; put(n, 1, 1, c.code, { box: true, center: true, size: 9 }); put(n, 2, last - 1, c.name, { box: true }); put(n, last, last, `${c.sign < 0 ? 'Trừ' : 'Cộng'} ${c.min}% - ${c.max}%`, { box: true, center: true }); ws.getRow(n).height = c.name.length > 190 ? 30 : 18; }); });
  return wb;
}

module.exports = { statusOf, needsApproval, GROUPS, CODES, byCode, rangeOf, daysOf, monthOf, cleanEvent, view, ownView, settled, label, effectOn, buildWorkbook };
