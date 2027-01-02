// lib/kpiReport.js — Báo Cáo KPI một tháng (v33.09): từng nhân viên, theo đơn vị, lý do trừ cộng. Hàm thuần; dữ liệu và phạm vi được xem do routes/kpiReview.js đưa vào.
const { buildMultiSheetWorkbook } = require('./adminExport');
const { round1, isLast, lastOf } = require('./kpiReview');
const journal = require('./kpiEvents');
const { BLOCKS } = require('./kpiPeriod');

const mean = (l) => { const x = l.filter(v => v !== null && v !== undefined); return x.length ? round1(x.reduce((a, b) => a + b, 0) / x.length) : null; };
const signed = (n) => `${n < 0 ? '−' : '+'}${String(Math.abs(n)).replace('.', ',')}%`;

// Một dòng của báo cáo. v: phiếu đã qua kpi.view() hoặc null ; mgrNet: điểm quản lý sau phần trừ vượt ; events: nhật ký đã có hiệu lực của kỳ.
// Điểm chỉ hiện khi bước đó đã xong: tự đánh giá khi đã gửi, quản lý khi đã chấm, Nhân Sự khi Nhân Sự đã xác nhận, điểm cuối chỉ khi KPI đã kết thúc.
// hold: phiếu riêng xong nhưng bảng tổng hợp còn chờ bản ký (tên đơn vị). slip: trạng thái của chính phiếu ; draft, draftGrade: điểm tạm tính, để lập bảng tổng hợp.
function rowOf({ person, unit, review, v, mgrNet, stage, stageText, events, criteria, month, hold, draftGrade }) {
  const passed = ['DONE', 'SIGN'].includes(review?.status), done = review?.status === 'DONE' && !hold, adjust = passed ? review.adjust || [] : [], last = passed ? lastOf(review) : 0, nameAt = (i) => (criteria[i] ? `${i + 1}. ${criteria[i].name}` : 'Trừ vào tổng điểm');
  const reasons = [
    ...events.filter(e => journal.statusOf(e) === 'OK').map(e => { const x = journal.view(e); return { kind: 'EVENT', date: e.date, code: e.code, percent: round1(x.sign * e.percent), note: e.note, by: e.byName, ...(e.store ? { store: e.store } : {}), criterion: nameAt(criteria.findIndex(c => c.group === x.group)) }; }),
    ...adjust.map(a => ({ kind: isLast(a) ? 'LAST' : 'HR', date: '', at: a.at, code: isLast(a) ? 'Phê duyệt cuối' : 'Nhân Sự', percent: a.percent, note: a.note, by: a.name, criterion: nameAt(criteria.findIndex(c => c.id === a.criterion)) }))
  ];
  const sum = (sign) => round1(reasons.filter(r => Math.sign(r.percent) === sign).reduce((s, r) => s + r.percent, 0));
  return { code: person.code, name: person.name, jobTitle: unit.jobTitle || '', dept: unit.dept || '', block: unit.block, blockName: BLOCKS[unit.block], month, stage, stageText, self: review && review.status !== 'DRAFT' ? v.selfTotal : null, mgr: review?.scoredBy ? mgrNet : null, hr: passed ? round1(review.finalScore - last) : null, adjust: round1(adjust.filter(a => !isLast(a)).reduce((s, a) => s + a.percent, 0)), last, slip: review?.status || '', waitSign: stage === 'SIGN', draft: passed ? review.finalScore : null, draftGrade: passed ? review.grade || draftGrade || null : null, final: done ? review.finalScore : null, grade: done ? review.grade || null : null, minus: sum(-1), plus: sum(1), reasons };
}

// f: { block: '' | HO | STORE, depts: [], codes: [], grade: '' | 'A' | 'NONE' (chưa kết thúc) | 'SIGN' (chờ bản ký) } ; trống là lấy tất cả.
function filterRows(rows, f) {
  const depts = new Set(f.depts || []), codes = new Set(f.codes || []);
  return rows.filter(r => (!f.block || r.block === f.block) && (!depts.size || depts.has(r.dept)) && (!codes.size || codes.has(r.code)) && (!f.grade || (f.grade === 'SIGN' ? r.waitSign : f.grade === 'NONE' ? r.final === null : r.grade === f.grade)));
}
function totalsOf(rows) {
  const grades = {}; rows.forEach(r => { if (r.grade) grades[r.grade] = (grades[r.grade] || 0) + 1; });
  return { people: rows.length, done: rows.filter(r => r.final !== null).length, sign: rows.filter(r => r.waitSign).length, self: mean(rows.map(r => r.self)), mgr: mean(rows.map(r => r.mgr)), final: mean(rows.map(r => r.final)), grades, minusPeople: rows.filter(r => r.minus < 0).length, minusCount: rows.reduce((s, r) => s + r.reasons.filter(x => x.percent < 0).length, 0) };
}
// Theo đơn vị: mỗi khối một dòng cộng rồi tới từng phòng hoặc siêu thị.
function unitsOf(rows) {
  const out = [];
  for (const block of Object.keys(BLOCKS)) {
    const own = rows.filter(r => r.block === block), by = new Map(); if (!own.length) continue; own.forEach(r => { by.set(r.dept, [...(by.get(r.dept) || []), r]); });
    out.push({ total: true, block, blockName: BLOCKS[block], dept: block === 'HO' ? 'Tất cả HO' : 'Tất cả siêu thị', ...totalsOf(own) });
    for (const [dept, list] of [...by].sort((a, b) => a[0].localeCompare(b[0], 'vi'))) out.push({ block, blockName: BLOCKS[block], dept: dept || '(chưa có đơn vị)', ...totalsOf(list) });
  }
  return out;
}
const reasonsOf = (rows) => rows.flatMap(r => r.reasons.map(x => ({ ...x, employeeCode: r.code, name: r.name, dept: r.dept, block: r.block, blockName: r.blockName }))).sort((a, b) => Number(a.kind !== 'EVENT') - Number(b.kind !== 'EVENT') || b.date.localeCompare(a.date));

function buildWorkbook(rows, grades) {
  const cols = (l) => l.map(([header, key, width = 14]) => ({ header, key, width })), vn = (d) => d.split('-').reverse().join('/'), line = (x) => `${x.code} ${signed(x.percent)}: ${x.note}`, gradeCols = grades.map(g => [`Loại ${g}`, `g_${g}`, 9]);
  return buildMultiSheetWorkbook([
    { sheetName: 'Từng Nhân Viên', columns: cols([['Mã NV', 'code'], ['Họ Tên', 'name', 26], ['Chức Danh', 'jobTitle', 22], ['Phòng / Siêu Thị', 'dept', 30], ['Khối', 'blockName', 16], ['Tự Đánh Giá (%)', 'self', 15], ['Quản Lý (%)', 'mgr'], ['Nhân Sự (%)', 'hr'], ['Phê Duyệt Cuối Trừ, Cộng (%)', 'last', 26], ['KPI Cuối (%)', 'final'], ['Xếp Loại', 'grade', 10], ['Tổng Trừ (%)', 'minus'], ['Tổng Cộng Thêm (%)', 'plus', 18], ['Lý Do Trừ, Cộng', 'why', 70], ['Trạng Thái', 'stageText', 24]]), rows: rows.map(r => ({ ...r, why: r.reasons.map(line).join('\n') })) },
    { sheetName: 'Theo Đơn Vị', columns: cols([['Đơn Vị', 'dept', 32], ['Khối', 'blockName', 16], ['Số Người', 'people'], ['Đã Kết Thúc', 'done'], ['Chờ Bản Ký', 'sign'], ['Tự Đánh Giá (%)', 'self', 15], ['Quản Lý (%)', 'mgr'], ['KPI Cuối (%)', 'final'], ...gradeCols, ['Số Lượt Trừ', 'minusCount']]), rows: unitsOf(rows).map(u => ({ ...u, ...Object.fromEntries(grades.map(g => [`g_${g}`, u.grades[g] || 0])) })) },
    { sheetName: 'Lý Do Trừ, Cộng', columns: cols([['Ngày', 'day', 20], ['Mã NV', 'employeeCode'], ['Họ Tên', 'name', 26], ['Phòng / Siêu Thị', 'dept', 30], ['Khối', 'blockName', 16], ['Mã', 'code'], ['Trừ / Cộng (%)', 'percent'], ['Nguyên Nhân', 'note', 60], ['Tính Vào Tiêu Chuẩn', 'criterion', 40], ['Người Ghi', 'by', 24]]), rows: reasonsOf(rows).map(x => ({ ...x, day: x.date ? vn(x.date) : x.at })) }
  ]);
}

module.exports = { rowOf, filterRows, totalsOf, unitsOf, reasonsOf, buildWorkbook };
