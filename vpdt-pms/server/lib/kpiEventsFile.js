// lib/kpiEventsFile.js — Nhập File nhật ký sự kiện KPI (v33.09). Hàm thuần, không đụng CSDL.
// File Xuất có trang "Danh sách": mỗi dòng một sự kiện, sửa thẳng ở đó rồi nhập lại. Có Mã dòng là sự kiện đang có (sửa, hoặc ghi x ở cột Xoá) ; không có Mã dòng là thêm mới.
// File cũ của công ty chỉ có bảng tích mã theo ngày: đọc mã ở ô ngày và tỷ lệ ở cột Ghi chú, chỉ thêm mới.
const { HttpError } = require('./httpErrors');
const { streamAllSheetsRows, cellToText, cellRaw } = require('./xlsxSafeRead');
const { excelFormulaGuard } = require('./adminExport');
const { norm } = require('./attendanceFlow');
const { addMonths, round1, isDay } = require('./kpiReview');
const journal = require('./kpiEvents');

const LIST = 'Danh sách', MAX_ROWS = 2000;
const HEADERS = [['Mã NV', 12], ['Họ và tên', 26], ['Ngày', 13], ['Mã sự kiện', 11], ['Tỷ lệ (%)', 10], ['Nguyên nhân', 60], ['Xoá (ghi x)', 11], ['Người ghi', 22], ['Tình trạng', 14], ['Mã dòng (không sửa)', 20]];
const STATUS = { OK: 'Có hiệu lực', PENDING: 'Chờ duyệt', REJECT: 'Không duyệt' };
const vn = (d) => d.split('-').reverse().join('/');

function addListSheet(wb, { month, people, events }) {
  const ws = wb.addWorksheet(LIST, { views: [{ state: 'frozen', ySplit: 3 }] }), box = { style: 'thin', color: { argb: 'FFBFBFBF' } }, border = { top: box, left: box, bottom: box, right: box };
  HEADERS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; }); ws.getColumn(10).numFmt = '@'; ws.getColumn(3).numFmt = '@';
  const put = (r, c, v, o = {}) => { const x = ws.getCell(r, c); x.value = typeof v === 'number' ? v : excelFormulaGuard(v ?? ''); x.font = { name: 'Times New Roman', size: 11, bold: !!o.bold, italic: !!o.italic, color: o.gray ? { argb: 'FF7F7F7F' } : undefined }; x.alignment = { vertical: 'middle', wrapText: !!o.wrap }; if (o.box) x.border = border; if (o.head) x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5F3F1' } }; };
  put(1, 1, `NHẬT KÝ SỰ KIỆN THÁNG ${month.slice(5)}/${month.slice(0, 4)}`, { bold: true });
  put(2, 1, 'Sửa ở trang này rồi bấm Nhập File. Thêm: điền dòng mới, để trống Mã dòng. Tỷ lệ ghi số, ví dụ 2 là 2%, 100 là 100%. Sửa: đổi ngày, mã, tỷ lệ hoặc nguyên nhân. Xoá: ghi x ở cột Xoá; bỏ hẳn dòng thì sự kiện vẫn giữ nguyên.', { italic: true });
  HEADERS.forEach(([h], i) => put(3, i + 1, h, { bold: true, box: true, head: true })); let n = 3;
  for (const p of people) {
    const own = events.filter(e => e.employeeCode === p.code);
    for (const e of own.length ? own : [null]) { n++; [p.code, p.name, e ? vn(e.date) : '', e?.code, e ? e.percent : '', e?.note, '', e?.byName, e ? STATUS[journal.statusOf(e)] : '', e ? String(e.id) : ''].forEach((v, i) => put(n, i + 1, v, { box: true, wrap: i === 5, gray: i >= 7 })); }
  }
  return wb;
}

const plain = (v) => cellToText(cellRaw(v)).replace(/^'(?=[=+\-@])/, '').trim();
function readDate(v) {
  const raw = cellRaw(v);
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return new Date(raw.getTime() + 43200000).toISOString().slice(0, 10);
  if (typeof raw === 'number' && raw > 36526 && raw < 73051) return new Date(Math.round((Math.floor(raw) - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = plain(v), m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s), d = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s; return isDay(d) ? d : '';
}
// "2%", 2, "2,5"; ô định dạng phần trăm đã thành chữ "2%" từ lúc đọc file. Số 0,5 ở ô thường là 0,5%. Không đọc được thì null.
function readPercent(v) { const raw = cellRaw(v),  isNum = typeof raw === 'number', s = isNum ? '' : plain(v).replace(/[\s−-]/g, ''), n = isNum ? raw : s ? Number(s.replace('%', '').replace(',', '.')) : NaN; return Number.isFinite(n) && n > 0 ? round1(n) : null; }

// → { kind: 'LIST' | 'GRID', month, rows: [{ line, code, name, date, event, percent, note, remove, id }] }
async function parseFile(buffer) {
  const sheets = new Map(); let count = 0;
  await streamAllSheetsRows(buffer, (name, cells, n) => { if (++count > MAX_ROWS * 2) throw new HttpError(400, `File quá dài, tối đa ${MAX_ROWS} dòng`); if (!sheets.has(name)) sheets.set(name, []); sheets.get(name).push([n, cells]); }, { raw: true, percentText: true });
  for (const rows of sheets.values()) { const at = rows.findIndex(([, c]) => norm(plain(c[0])) === 'mã nv' && c.some(x => norm(plain(x)) === 'mã sự kiện')); if (at >= 0) return { kind: 'LIST', rows: readList(rows, at) }; }
  for (const rows of sheets.values()) { const at = rows.findIndex(([, c]) => norm(plain(c[1])) === 'họ và tên'); if (at >= 0) return readGrid(rows, at); }
  throw new HttpError(400, 'Không đúng file nhật ký sự kiện. Hãy bấm Xuất File, sửa ở trang "Danh sách" rồi nhập lại');
}
function readList(rows, at) {
  const head = rows[at][1].map(x => norm(plain(x))), col = (t) => head.findIndex(h => h.startsWith(t)), c = { code: 0, name: col('họ và tên'), date: col('ngày'), event: col('mã sự kiện'), percent: col('tỷ lệ'), note: col('nguyên nhân'), remove: col('xoá'), id: col('mã dòng') };
  for (const [k, t] of [['date', 'Ngày'], ['event', 'Mã sự kiện'], ['percent', 'Tỷ lệ (%)'], ['note', 'Nguyên nhân']]) if (c[k] < 0) throw new HttpError(400, `File thiếu cột "${t}"`);
  const out = [];
  for (const [line, r] of rows.slice(at + 1)) {
    const get = (k) => (c[k] < 0 ? '' : plain(r[c[k]])), id = get('id'), date = readDate(r[c.date]), event = get('event'), note = get('note'), remove = get('remove');
    if (!id && !plain(r[c.date]) && !event && !get('percent') && !note) continue; // dòng chờ điền
    out.push({ line, code: get('code'), name: get('name'), date, event: event.slice(0, 20), percent: readPercent(r[c.percent]), note: note.slice(0, 1000), remove: /^(x|v|có|xoá|xóa|1)$/i.test(remove), id });
    if (out.length > MAX_ROWS) throw new HttpError(400, `File quá dài, tối đa ${MAX_ROWS} dòng`);
  }
  return out;
}
function readGrid(rows, at) {
  const top = rows[at][1].map(plain), found = top.map(t => /tháng\s*(\d{1,2})\s*[/.-]\s*(\d{4})/i.exec(t)).filter(Boolean).at(-1); if (!found || !rows[at + 1]) throw new HttpError(400, 'File không ghi rõ tháng của nhật ký');
  const month = `${found[2]}-${found[1].padStart(2, '0')}`, days = rows[at + 1][1].map(plain), noteCol = top.findIndex(t => norm(t) === 'ghi chú'), out = [];
  const list = rows.slice(at + 2), first = (k) => norm(plain(list[k]?.[1][0]));
  for (const [k, [line, r]] of list.entries()) {
    const name = plain(r[1]); // Hết danh sách người, bên dưới là bảng mã (dòng A rồi tới a1) và quy định. Cột đầu có thể ghi Mã NV hoặc chữ đánh mục phòng nên không dừng ở những dòng đó.
    if (/^(mã$|người tích mã)/.test(first(k)) || (/^[a-e]$/.test(first(k)) && new RegExp(`^${first(k)}\\d{1,3}$`).test(first(k + 1)))) break; if (!name) continue;
    const notes = new Map(); // mã → các lần ghi, theo thứ tự
    for (const part of (noteCol < 0 ? '' : plain(r[noteCol])).split(/[\n;]+/)) { const m = /^\s*([a-z]+\d{1,3})(?!\d)\s*[-+−:]?\s*(\d+(?:[.,]\d+)?)\s*%?\s*(?:\([^)]*\))?\s*[:-]?\s*(.*)$/i.exec(part); if (m) { const k = m[1].toLowerCase(); if (!notes.has(k)) notes.set(k, []); notes.get(k).push({ percent: Number(m[2].replace(',', '.')), note: m[3].trim() }); } }
    days.forEach((d, i) => {
      if (i < 2 || i === noteCol || !/^\d{1,2}$/.test(d)) return; const date = `${Number(d) >= 25 ? addMonths(month, -1) : month}-${d.padStart(2, '0')}`;
      for (const event of plain(r[i]).split(/[\s,;+]+/).filter(Boolean)) { const n = notes.get(event.toLowerCase())?.shift(); out.push({ line, code: '', name, date, event: event.slice(0, 20), percent: n?.percent ?? null, note: n?.note || `Theo file nhật ký tháng ${found[1].padStart(2, '0')}/${found[2]}`, remove: false, id: '' }); }
    });
    if (out.length > MAX_ROWS) throw new HttpError(400, `File quá dài, tối đa ${MAX_ROWS} sự kiện`);
  }
  return { kind: 'GRID', month, rows: out };
}

// Dòng do trình duyệt gửi lại lúc bấm Nhập: chỉ lấy đúng các trường, sai kiểu thì thành rỗng rồi bị chặn ở bước kiểm.
const cleanRows = (rows) => { if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) throw new HttpError(400, 'Không có dòng nào để nhập'); const s = (v, n) => String(v ?? '').slice(0, n); return rows.map(r => ({ line: Number(r?.line) || 0, code: s(r?.code, 50), name: s(r?.name, 200), date: s(r?.date, 10), event: s(r?.event, 20), percent: typeof r?.percent === 'number' ? r.percent : null, note: s(r?.note, 1000), remove: r?.remove === true, id: s(r?.id, 20) })); };

// So file với nhật ký đang có. → [{ line, action: ADD | EDIT | DELETE | SAME | ERROR, person, next, old, error }]
// ctx: { month, today, find(row) → người thuộc quyền, groupsOf(person), codesOf(person) → bảng mã của kỳ, canChange(event) → lý do không cho sửa, locked(code), events }
function plan(rows, ctx) {
  const byId = new Map(ctx.events.map(e => [String(e.id), e])), used = new Set(rows.filter(r => r.id).map(r => r.id)), seen = new Set();
  const key = (code, e) => [code, e.date, e.code, e.percent].join('|'), spare = new Map(); for (const e of ctx.events) if (!used.has(String(e.id))) { const k = key(e.employeeCode, e); if (!spare.has(k)) spare.set(k, []); spare.get(k).push(e); }
  // Dòng mới giống hẳn một sự kiện đang có thì không ghi thêm. Trang Danh sách có ghi nguyên nhân nên phải trùng cả nguyên nhân; file bảng tích mã cũ thường không ghi đủ nên chỉ so ngày, mã, tỷ lệ.
  const takeSame = (k, note) => { const l = spare.get(k) || [], clean = (t) => t.replace(/\r/g, '').trim(), i = l.findIndex(e => ctx.loose || clean(e.note) === clean(note)); return i < 0 ? false : !!l.splice(i, 1); };
  const { from, to } = journal.rangeOf(ctx.month);
  return rows.map(r => {
    const out = { line: r.line, action: 'ERROR', person: null, old: null, next: null, error: '' };
    try {
      let old = null;
      if (r.id) { if (seen.has(r.id)) throw new HttpError(400, 'Mã dòng bị lặp trong file. Dòng chép thêm thì xoá trống ô Mã dòng'); seen.add(r.id); old = out.old = byId.get(r.id); if (!old) throw new HttpError(409, 'Sự kiện này không còn trong nhật ký tháng này, hoặc không thuộc quyền của bạn'); }
      const person = out.person = ctx.find(old ? { code: old.employeeCode } : r); if (old && r.code && norm(r.code) !== norm(person.code)) throw new HttpError(400, 'Không đổi được sự kiện sang người khác. Hãy xoá dòng này và thêm dòng mới cho người đó');
      const sameNote = (e) => e.note.replace(/\r/g, '') === r.note.replace(/\r/g, '').trim();
      if (old && !r.remove && old.date === r.date && old.code.toLowerCase() === r.event.toLowerCase() && old.percent === r.percent && sameNote(old)) return { ...out, action: 'SAME' };
      if (r.remove && !old) return { ...out, action: 'SAME' };
      if (old) { const why = ctx.canChange(old); if (why) throw new HttpError(403, why); }
      if (!r.remove) {
        if (!r.date) throw new HttpError(400, 'Ngày không đúng dạng ngày/tháng/năm'); if (r.date < from || r.date > to) throw new HttpError(400, `Ngày ${vn(r.date)} không thuộc kỳ tháng ${ctx.month.slice(5)}/${ctx.month.slice(0, 4)} (${vn(from)} đến ${vn(to)})`); if (r.percent === null) throw new HttpError(400, 'Chưa ghi tỷ lệ, hoặc tỷ lệ không phải số');
        out.next = journal.cleanEvent({ date: r.date, code: r.event, percent: r.percent, note: r.note }, ctx.today, ctx.groupsOf(person), ctx.codesOf?.(person));
        if (!old) { const k = key(person.code, out.next); if (takeSame(k, out.next.note)) return { ...out, action: 'SAME' }; }
      }
      const shut = ctx.locked(person.code); if (shut) throw new HttpError(409, typeof shut === 'string' ? shut : 'Quản lý đã chấm phiếu KPI tháng này, nhật ký đã khoá');
      return { ...out, action: r.remove ? 'DELETE' : old ? 'EDIT' : 'ADD' };
    } catch (err) { if (!(err instanceof HttpError)) throw err; return { ...out, action: 'ERROR', error: err.message }; }
  });
}
module.exports = { addListSheet, parseFile, cleanRows, plan, LIST };
