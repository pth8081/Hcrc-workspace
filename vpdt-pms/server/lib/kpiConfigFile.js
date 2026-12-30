// lib/kpiConfigFile.js — Nhập, xuất file cấu hình KPI: bảng mã nhật ký sự kiện và tiêu chuẩn đánh giá của từng mẫu phiếu (v33.09). Chỉ đọc file, không ghi CSDL.
// Đọc được cả hai loại: file Xuất từ phần mềm, và file công ty đang dùng ("Nhật ký sự kiện phát sinh", "Bản kế hoạch và đánh giá thực hiện công việc").
const ExcelJS = require('exceljs');
const { HttpError } = require('./httpErrors');
const { streamAllSheetsRows, cellToText, cellRaw } = require('./xlsxSafeRead');
const { excelFormulaGuard } = require('./adminExport');
const { norm } = require('./attendanceFlow');
const { round1 } = require('./kpiReview');
const { GROUPS, CODE_RE, cleanCodes } = require('./kpiCodes');

const plain = (v) => cellToText(cellRaw(v)).replace(/^'(?=[=+\-@])/, '').trim(), MAX_ROWS = 3000;
function sheetOf(name, note, head, rows) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] }), box = { style: 'thin', color: { argb: 'FFBFBFBF' } }, font = (o) => ({ name: 'Times New Roman', size: 11, ...o });
  ws.getCell('A1').value = name.toUpperCase(); ws.getCell('A1').font = font({ bold: true, size: 13 }); ws.getCell('A2').value = note; ws.getCell('A2').font = font({ italic: true });
  [head.map(h => h[0]), ...rows].forEach((r, i) => r.forEach((v, k) => { const c = ws.getCell(i + 3, k + 1); c.value = typeof v === 'number' ? v : excelFormulaGuard(v ?? ''); c.font = font({ bold: !i }); c.border = { top: box, left: box, bottom: box, right: box }; c.alignment = { vertical: 'middle', wrapText: true }; if (!i) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4F1' } }; }));
  head.forEach((h, i) => { ws.getColumn(i + 1).width = h[1]; }); return wb;
}
const codesWorkbook = (codes) => sheetOf('Bảng mã nhật ký', 'Sửa, thêm dòng rồi Nhập File. Nhóm A đến E là nhóm tiêu chuẩn. Tỷ lệ ghi số, ví dụ 40 là 40%. Mã bỏ khỏi file vẫn được giữ; muốn bỏ hẳn thì xoá trên màn hình.', [['Mã', 10], ['Nhóm', 8], ['Nội dung sự kiện', 90], ['Trừ / Cộng', 12], ['Từ (%)', 9], ['Đến (%)', 9]], codes.map(c => [c.code, 'ABCDE'[c.group - 1], c.name, c.sign < 0 ? 'Trừ' : 'Cộng', c.min, c.max]));
const criteriaWorkbook = (form) => sheetOf('Tiêu chuẩn đánh giá', `Mẫu: ${form.name}. Tổng điểm chuẩn phải đủ 100. Nhóm mã A đến E: mã nhật ký nhóm đó trừ, cộng vào tiêu chuẩn này; để trống nếu không gắn.`, [['TT', 6], ['Tiêu chuẩn', 70], ['Điểm chuẩn (%)', 16], ['Nhóm mã nhật ký', 18]], form.criteria.map((c, i) => [i + 1, c.name, c.weight, c.group ? 'ABCDE'[c.group - 1] : '']));

async function readSheets(buffer, max = MAX_ROWS) { const sheets = new Map(); let n = 0; await streamAllSheetsRows(buffer, (name, cells, line) => { if (++n > max) throw new HttpError(400, `File quá dài, tối đa ${max} dòng`); if (!sheets.has(name)) sheets.set(name, []); sheets.get(name).push([line, [...cells]]); }, { raw: true, percentText: true }); return [...sheets.values()]; }
// 40, "40%"; ô định dạng phần trăm đã thành chữ "40%" từ lúc đọc file.
function percentOf(v) { const raw = cellRaw(v); if (typeof raw === 'number') return round1(raw); const s = plain(v).replace(/\s/g, ''); return s && Number.isFinite(Number(s.replace('%', '').replace(',', '.'))) ? round1(Number(s.replace('%', '').replace(',', '.'))) : null; }
const groupOf = (t) => { const i = 'ABCDE'.indexOf(String(t).trim().toUpperCase()); return i >= 0 && String(t).trim().length === 1 ? i + 1 : null; };
const wrapLine = (line, fn) => { try { return fn(); } catch (err) { if (err instanceof HttpError) throw new HttpError(err.status || err.statusCode || 400, `Dòng ${line}: ${err.message}`); throw err; } };

async function parseCodes(buffer) {
  const sheets = await readSheets(buffer);
  for (const rows of sheets) {
    const at = rows.findIndex(([, c]) => norm(plain(c[0])) === 'mã' && c.some(x => norm(plain(x)) === 'nhóm')); if (at < 0) continue;
    const head = rows[at][1].map(x => norm(plain(x))), col = (t) => head.findIndex(h => h.startsWith(t)), k = { group: col('nhóm'), name: col('nội dung'), sign: col('trừ'), min: col('từ'), max: col('đến') }; for (const [x, t] of [['name', 'Nội dung sự kiện'], ['sign', 'Trừ / Cộng'], ['min', 'Từ (%)'], ['max', 'Đến (%)']]) if (k[x] < 0) throw new HttpError(400, `File thiếu cột "${t}"`);
    const out = rows.slice(at + 1).filter(([, r]) => r.some(x => plain(x))).map(([line, r]) => { const sign = norm(plain(r[k.sign])); return { line, code: plain(r[0]), group: groupOf(plain(r[k.group])), name: plain(r[k.name]), sign: sign.startsWith('trừ') ? -1 : sign.startsWith('cộng') ? 1 : 0, min: percentOf(r[k.min]), max: percentOf(r[k.max]) }; });
    out.forEach(x => wrapLine(x.line, () => cleanCodes([x]))); return cleanCodes(out);
  }
  // File công ty: dòng nhóm A..E, bên dưới là các mã trừ ở nửa trái và mã khen thưởng ở nửa phải; tỷ lệ dạng "1% - 40%".
  const found = new Map(), range = /^(trừ|cộng)?\s*(\d+(?:[.,]\d+)?)\s*%?\s*[-–—]\s*(\d+(?:[.,]\d+)?)\s*%$/i, num = (t) => Number(t.replace(',', '.'));
  for (const rows of sheets) {
    let group = null;
    for (const [, cells] of rows) {
      const t = cells.map(plain); if (groupOf(t[0]) && t.slice(1).some(x => x.length > 5)) { group = groupOf(t[0]); continue; } if (!group) continue; const at = t.map((x, i) => (CODE_RE.test(x) ? i : -1)).filter(i => i >= 0);
      at.forEach((i, n) => { const part = t.slice(i + 1, at[n + 1] ?? t.length), m = part.map(x => range.exec(x)).find(Boolean), name = part.find(x => x.length > 5 && !range.test(x)); if (!m || !name || found.has(t[i].toLowerCase())) return; found.set(t[i].toLowerCase(), { code: t[i], group, name, sign: m[1] ? (norm(m[1]) === 'cộng' ? 1 : -1) : /^m\d/i.test(t[i]) ? 1 : -1, min: num(m[2]), max: num(m[3]) }); });
    }
  }
  if (!found.size) throw new HttpError(400, 'Không thấy bảng mã trong file. Hãy bấm Xuất File, sửa rồi nhập lại; hoặc dùng file "Nhật ký sự kiện phát sinh" có bảng mã của công ty');
  return cleanCodes([...found.values()]);
}
async function parseCriteria(buffer) {
  for (const rows of await readSheets(buffer)) {
    const at = rows.findIndex(([, c]) => c.some(x => norm(plain(x)) === 'tiêu chuẩn') && c.some(x => norm(plain(x)).startsWith('điểm chuẩn'))); if (at < 0) continue;
    const head = rows[at][1].map(x => norm(plain(x))), name = head.indexOf('tiêu chuẩn'), weight = head.findIndex(h => h.startsWith('điểm chuẩn')), group = head.findIndex(h => h.startsWith('nhóm mã')), out = [];
    for (const [line, r] of rows.slice(at + 1)) {
      const raw = plain(r[name]); if (norm(raw).startsWith('tổng điểm')) break; const n = raw.replace(/^\d+\s*[.)]\s*/, '').trim(), w = percentOf(r[weight]); if (!n || norm(n) === 'tiêu chuẩn' || (w === null && !plain(r[weight]) && !out.length)) continue;
      if (w === null || w < 0 || w > 100) throw new HttpError(400, `Dòng ${line}: điểm chuẩn của "${n.slice(0, 60)}" không phải số từ 0 đến 100`); const g = group < 0 ? undefined : plain(r[group]); if (g && !groupOf(g)) throw new HttpError(400, `Dòng ${line}: nhóm mã phải từ A đến E hoặc để trống`); out.push({ name: n.slice(0, 300), weight: w, ...(g === undefined ? {} : { group: groupOf(g) }) });
      if (out.length > 20) throw new HttpError(400, 'Tối đa 20 tiêu chuẩn mỗi mẫu');
    }
    if (!out.length) continue; const sum = round1(out.reduce((s, c) => s + c.weight, 0)); if (sum !== 100) throw new HttpError(400, `Tổng điểm chuẩn trong file là ${String(sum).replace('.', ',')}%, phải đủ 100%`); return out;
  }
  throw new HttpError(400, 'Không thấy bảng tiêu chuẩn trong file. Hãy bấm Xuất File, sửa rồi nhập lại; hoặc dùng phiếu "Bản kế hoạch và đánh giá thực hiện công việc" của công ty');
}
module.exports = { sheetOf, readSheets, plain, codesWorkbook, criteriaWorkbook, parseCodes, parseCriteria, GROUPS };
