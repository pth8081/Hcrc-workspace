// lib/kpiReviewExcel.js — File Excel "BẢN KẾ HOẠCH VÀ ĐÁNH GIÁ THỰC HIỆN CÔNG VIỆC" đúng mẫu công ty đang dùng: xuất phiếu, tải mẫu, đọc file. Mẫu thêm dòng Mã nhân viên ở dòng 7 (mẫu gốc để trống).
// Đọc file theo nhãn (TT, Công việc, Tiêu chuẩn...), không theo số dòng, nên phiếu ít hay nhiều công việc đều đọc được, kể cả file xuất từ phần mềm cũ.
const ExcelJS = require('exceljs');
const { HttpError } = require('./httpErrors');
const { streamFirstSheetRows, cellToText, cellRaw } = require('./xlsxSafeRead');
const { excelFormulaGuard } = require('./adminExport');
const { norm } = require('./attendanceFlow');
const { MAX_TASKS, round1, isDay, total, text } = require('./kpiReview');

const vn = (d) => String(d || '').split('-').reverse().join('/');
const pct = (n) => (n === null || n === undefined ? '' : `${String(n).replace('.', ',')}%`);
const BORDER = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } }, HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };

// review: phiếu đã qua view() (điểm người xem được thấy). blank: file mẫu để điền.
function buildWorkbook(review, person, { blank = false } = {}) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('KPI', { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  [15, 13, 9, 12, 13, 32, 12, 16, 30].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const put = (ref, value, o = {}) => {
    const first = ref.split(':')[0]; if (ref.includes(':')) ws.mergeCells(ref);
    const c = ws.getCell(first); c.value = excelFormulaGuard(value ?? ''); c.alignment = { vertical: 'middle', horizontal: o.center ? 'center' : 'left', wrapText: true }; c.font = { name: 'Times New Roman', size: o.size || 11, bold: !!o.bold, italic: !!o.italic };
    if (o.box) { const [a, b = a] = ref.split(':').map(x => ws.getCell(x)); for (let r = a.row; r <= b.row; r++) for (let k = a.col; k <= b.col; k++) ws.getCell(r, k).border = BORDER; } if (o.fill) c.fill = HEAD;
  };
  const height = (n, ...cells) => { ws.getRow(n).height = Math.min(400, Math.max(18, ...cells.map(([t, w]) => String(t || '').split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / w)), 0) * 15 + 4))); };
  put('B2:I2', 'BẢN KẾ HOẠCH VÀ ĐÁNH GIÁ THỰC HIỆN CÔNG VIỆC', { center: true, bold: true, size: 14 }); put('B3:I3', 'Sử dụng trong kỳ đánh giá chính thức hàng tháng', { center: true, italic: true }); put('B4:I4', `(${review.formName})`, { center: true, italic: true });
  put('A5', 'Họ tên cán bộ:', { bold: true }); put('B5:E5', person?.name); put('F5', 'Đơn vị:', { bold: true }); put('G5:I5', person?.dept);
  put('A6', 'Chức danh:', { bold: true }); put('B6:E6', person?.jobTitle); put('F6', 'Kỳ đánh giá:', { bold: true }); put('G6:I6', `Tháng ${review.month.slice(5)}/${review.month.slice(0, 4)}`); put('A7', 'Mã nhân viên:', { bold: true }); put('B7:E7', person?.code);
  const tasks = blank ? Array.from({ length: Math.max(5, review.tasks.length) }, (_, i) => review.tasks[i] || {}) : review.tasks, box = { box: true }, head = { box: true, bold: true, center: true, fill: true }; let n = 8;
  put(`A8:B${8 + tasks.length}`, 'Kế hoạch/nhiệm vụ công việc đầu kỳ\n(Mục tiêu/Công việc chính, gắn liền với nhiệm vụ của CBNV theo MTCV)', { ...head, fill: false });
  put('C8', 'TT', head); put('D8:E8', 'Công việc', head); put('F8', 'Kết quả đầu ra yêu cầu', head); put('G8', 'Thời hạn', head); put('H8', 'Mô tả thời hạn', head); put('I8', 'Tình trạng, kết quả thực hiện', head);
  tasks.forEach((t, i) => { n = 9 + i; put(`C${n}`, String(i + 1), { ...box, center: true }); put(`D${n}:E${n}`, t.title, box); put(`F${n}`, t.output, box); put(`G${n}`, vn(t.due), { ...box, center: true }); put(`H${n}`, t.dueNote, box); put(`I${n}`, t.result, box); height(n, [t.title, 24], [t.output, 32], [t.result, 30]); });
  if (review.plan?.status === 'OK') put(`A${n + 1}:I${n + 1}`, `Kế hoạch: ${review.plan.name} duyệt lúc ${review.plan.at}${review.plan.late ? ' (duyệt cùng lúc chấm điểm)' : ''}`, { italic: true });
  n += 2; put(`A${n}:B${n + 1}`, 'Tiêu chuẩn', head); put(`C${n}:C${n + 1}`, 'Điểm chuẩn', head); put(`D${n}:F${n}`, 'Nhân viên tự đánh giá', head); put(`G${n}:I${n}`, 'Người quản lý đánh giá', head); n++; put(`D${n}`, 'Điểm đánh giá', head); put(`E${n}:F${n}`, 'Ghi chú', head); put(`G${n}`, 'Điểm đánh giá', head); put(`H${n}:I${n}`, 'Ghi chú', head); height(n, ['x\nx', 9]);
  const early = review.stage === 'SIGN' && !review.scoredBy && review.draftScore !== null && review.draftScore !== undefined; if (early) review = { ...review, criteria: review.criteria.map((c, i) => ({ ...c, mgr: review.journal.rows[i].suggest })), overflow: review.journal.overflow, finalScore: review.draftScore, finalGrade: '' }; // chờ ký giấy: điểm theo nhật ký, như bản in
  review.criteria.forEach((c, i) => { n++; put(`A${n}:B${n}`, `${i + 1}. ${c.name}`, box); put(`C${n}`, pct(c.weight), { ...box, center: true }); put(`D${n}`, pct(c.self), { ...box, center: true }); put(`E${n}:F${n}`, c.selfNote, box); put(`G${n}`, pct(c.mgr), { ...box, center: true }); put(`H${n}:I${n}`, c.mgrNote, box); height(n, [c.name, 24], [c.selfNote, 42], [c.mgrNote, 42]); });
  const line = (label, std, a, b, why = '') => { n++; put(`A${n}:B${n}`, label, { ...box, bold: true }); put(`C${n}`, std, { ...box, bold: true, center: true }); put(`D${n}`, a, { ...box, bold: true, center: true }); put(`E${n}:F${n}`, '', box); put(`G${n}`, b, { ...box, bold: true, center: true }); put(`H${n}:I${n}`, why, box); if (why) height(n, [label, 24], [why, 42]); };
  if (review.overflow) line('Trừ thêm theo nhật ký', '', '', `-${pct(review.overflow)}`);
  for (const a of review.adjust || []) { const k = review.criteria.findIndex(c => c.id === a.criterion) + 1; line(`${a.sign || a.sheet ? 'Phê duyệt cuối trừ, cộng' : 'Nhân Sự điều chỉnh'} ${k ? `tiêu chuẩn ${k}` : 'tổng điểm'}`, '', '', `${a.percent < 0 ? '-' : '+'}${pct(Math.abs(a.percent))}`, `${a.note} (${a.name}, ${a.at})`); }
  const waitSign = review.stage === 'SIGN' || !!review.held; // chưa kết thúc: điểm mới là tạm tính
  line('Tổng điểm KPI', '100%', pct(review.selfTotal), pct(review.finalScore ?? review.mgrNet ?? review.mgrTotal), ...(waitSign ? ['Tạm tính, chờ ký giấy, KPI chưa kết thúc'] : [])); line('XẾP LOẠI', '', review.selfGrade || '', (waitSign ? `${review.draftGrade || ''} (dự kiến)` : review.finalScore !== null && review.finalScore !== undefined ? review.finalGrade : review.mgrGrade) || '');
  n += 2; put(`A${n}:I${n}`, 'Ý kiến của nhân viên về kết quả đánh giá', { bold: true }); n++; put(`A${n}:I${n}`, review.opinion, box); height(n, [review.opinion, 140]);
  const at = (action) => (review.log || []).filter(l => l.action === action).at(-1), sent = at('SUBMIT'), last = review.status === 'DONE' && !review.held ? (review.log || []).filter(l => l.action === 'APPROVE' || (l.action === 'FINAL' && (review.ended || (review.adjust || []).some(a => a.sign || a.sheet)))).at(-1) : null; // lượt chốt đã bị mở lại thì không dùng nữa
  n += 2; put(`A${n}:B${n}`, 'Họ và tên nhân viên', { bold: true }); put(`D${n}:E${n}`, 'Chữ ký', { bold: true }); put(`G${n}:I${n}`, 'Ngày / tháng / năm:', { bold: true }); n++; put(`A${n}:B${n}`, person?.name); put(`D${n}:E${n}`, sent ? 'Đã gửi trên HWS' : '________________'); put(`G${n}:I${n}`, sent ? sent.at : '_____/____/____20__');
  n += 2; put(`A${n}:I${n}`, 'PHÊ DUYỆT CỦA CẤP CÓ THẨM QUYỀN', { bold: true, center: true, fill: true }); n++; put(`A${n}`, 'Điểm:', { bold: true }); put(`C${n}:I${n}`, last ? pct(review.finalScore) : ''); n++; put(`A${n}`, 'Xếp loại:', { bold: true }); put(`C${n}:I${n}`, last ? review.finalGrade || '' : '');
  n++; const said = last ? (review.log || []).filter(l => l.action === 'APPROVE' && l.comment).map(l => `${l.name}: ${l.comment}`).join('\n') : ''; put(`A${n}`, 'Nhận xét:', { bold: true }); put(`B${n}:I${n}`, said); height(n, [said, 120]); n++; put(`D${n}:E${n}`, 'Chữ ký', { bold: true }); put(`G${n}:I${n}`, 'Ngày / tháng / năm:', { bold: true }); n++; put(`D${n}:E${n}`, last ? last.name : '________________'); put(`G${n}:I${n}`, last ? last.at : '_____/____/____20__');
  return wb;
}

const unguard = (s) => s.replace(/^'(?=[=+\-@])/, ''); // dấu nháy chống công thức do file xuất thêm vào
const plain = (v) => unguard(text(cellToText(cellRaw(v))));
function readDue(v, n) {
  const raw = cellRaw(v); let d = null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) d = new Date(raw.getTime() + 43200000).toISOString().slice(0, 10); else if (typeof raw === 'number' && raw > 36526 && raw < 73051) d = new Date(Math.round((Math.floor(raw) - 25569) * 86400000)).toISOString().slice(0, 10);
  else { const s = plain(v); if (!s) return ''; const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); d = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s; }
  if (!isDay(d)) throw new HttpError(400, `Dòng ${n}: thời hạn "${plain(v).slice(0, 30)}" không đúng dạng ngày/tháng/năm`);
  return d;
}
// "39%", 39, hoặc 0,39 (ô định dạng phần trăm của Excel) đều là 39.
// Ô định dạng phần trăm lưu 0,38 cho 38%. Số 1 chỉ là 100% khi cột Điểm chuẩn cùng dòng cũng lưu kiểu đó (frac).
function readScore(v, n, frac = false) {
  const raw = cellRaw(v), s = typeof raw === 'number' ? null : plain(v).replace(/\s/g, ''); if (raw === null || raw === undefined || s === '') return null;
  const value = s === null ? raw : Number(s.replace('%', '').replace(',', '.')); if (!Number.isFinite(value) || value < 0) throw new HttpError(400, `Dòng ${n}: điểm "${plain(v).slice(0, 20)}" không phải số`);
  return round1((s === null || !s.includes('%')) && value > 0 && (value < 1 || (value === 1 && frac)) ? value * 100 : value);
}
// → { code, name, month, tasks, criteria: [{ name, weight, self, selfNote, mgr, mgrNote, row }] }
const isFrac = (v) => typeof cellRaw(v) === 'number' && cellRaw(v) <= 1;
async function parseFile(buffer) {
  const out = { code: '', name: '', month: null, tasks: [], criteria: [] }; let zone = 'TOP';
  const starts = (v, label) => norm(plain(v)).startsWith(label);
  await streamFirstSheetRows(buffer, (row, n) => {
    const a = row[0];
    if (zone === 'TOP') {
      if (starts(a, 'họ tên cán bộ')) out.name = plain(row[1]); if (starts(a, 'mã nhân viên')) out.code = plain(row[1]);
      row.forEach((c, i) => { if (starts(c, 'kỳ đánh giá')) { const m = /(\d{1,2})\s*[/.-]\s*(\d{4})/.exec(row.slice(i + 1).map(plain).join(' ')); if (m) out.month = `${m[2]}-${m[1].padStart(2, '0')}`; } });
      if (norm(plain(row[2])) === 'tt' && starts(row[3], 'công việc')) zone = 'TASK';
    } else if (zone === 'TASK') {
      if (starts(a, 'tiêu chuẩn')) { zone = 'CRIT'; return true; }
      const t = { title: plain(row[3]), output: plain(row[5]), due: '', dueNote: plain(row[7]), result: plain(row[8]) };
      if (t.title || t.output || t.result) { t.due = readDue(row[6], n); out.tasks.push(t); if (out.tasks.length > MAX_TASKS) throw new HttpError(400, `Tối đa ${MAX_TASKS} công việc mỗi phiếu`); }
    } else if (zone === 'CRIT') {
      if (starts(a, 'tổng điểm')) { zone = 'END'; return true; }
      const m = /^(\d+)\s*[.)]\s*(.+)$/s.exec(plain(a)); if (m) out.criteria.push({ no: Number(m[1]), name: m[2].trim(), weight: readScore(row[2], n), self: readScore(row[3], n, isFrac(row[2])), selfNote: plain(row[4]).slice(0, 1000), mgr: readScore(row[6], n, isFrac(row[2])), mgrNote: plain(row[7]).slice(0, 1000), row: n });
    } else if (starts(a, 'ý kiến của nhân viên')) return false;
    return true;
  });
  if (zone === 'TOP') throw new HttpError(400, 'Không đúng mẫu "Bản kế hoạch và đánh giá thực hiện công việc". Vui lòng dùng nút Tải File Mẫu');
  if (zone !== 'END' || !out.criteria.length) throw new HttpError(400, 'File thiếu phần Tiêu chuẩn chấm điểm hoặc dòng Tổng điểm KPI');
  if (!out.month) throw new HttpError(400, 'Không đọc được Kỳ đánh giá (dạng Tháng 12/2026)');
  return out;
}
// Ghép tiêu chuẩn trong file với tiêu chuẩn của phiếu: cùng thứ tự và cùng điểm chuẩn. Khác thì báo, không đoán.
function matchCriteria(fileRows, criteria) {
  if (fileRows.length !== criteria.length) throw new HttpError(400, `File có ${fileRows.length} tiêu chuẩn, mẫu của nhân viên này có ${criteria.length}`);
  return criteria.map((c, i) => {
    const f = fileRows[i]; if (norm(f.name) !== norm(c.name)) throw new HttpError(400, `Dòng ${f.row}: tiêu chuẩn "${f.name.slice(0, 80)}" không khớp mẫu trên phần mềm ("${c.name}"). Vui lòng tải file mẫu mới`); if (f.weight !== null && f.weight !== c.weight) throw new HttpError(400, `Dòng ${f.row}: điểm chuẩn ${pct(f.weight)}, mẫu trên phần mềm là ${pct(c.weight)}`);
    for (const [k, col] of [['self', 'D'], ['mgr', 'G']]) if (f[k] !== null && f[k] > c.weight) throw new HttpError(400, `Ô ${col}${f.row}: ${pct(f[k])} vượt điểm chuẩn ${pct(c.weight)}`);
    return { id: c.id, self: f.self, selfNote: f.selfNote, mgr: f.mgr, mgrNote: f.mgrNote };
  });
}

module.exports = { buildWorkbook, parseFile, matchCriteria, pct, vn, total };
