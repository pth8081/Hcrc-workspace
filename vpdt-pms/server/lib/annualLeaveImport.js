// lib/annualLeaveImport.js — File Excel phép năm: mẫu, đọc file, so với quỹ đang có. Số trong file là số MỚI (không cộng dồn); ô trống là giữ nguyên.
const { HttpError } = require('./httpErrors');
const { streamFirstSheetRows, cellToText, cellRaw } = require('./xlsxSafeRead');
const { buildMultiSheetWorkbook } = require('./adminExport');

const MAX_ROWS = 5000, MAX_ERRORS = 300, MAX_DAYS = 60;
const MAX_HOURS = 500;
// [khoá, tên cột, số lớn nhất, có ghi năm ở tiêu đề]. Hai cột cuối có từ v33.47, file mẫu cũ không có vẫn nhận.
const FIELDS = [['totalDays', 'Phép Cả Năm', MAX_DAYS, true], ['extraDays', 'Cộng Thêm', MAX_DAYS, true], ['carryDays', 'Năm Trước Chuyển', MAX_DAYS, true], ['priorUsed', 'Đã Nghỉ Trước Phần Mềm', MAX_DAYS, true], ['compOpening', 'Giờ Nghỉ Bù Còn Tồn', MAX_HOURS, false]];
const OLD_COUNT = 3, title = ([, label, , yearly], year) => (yearly ? `${label} ${year}` : label);
// Số đang có của một quỹ. "Năm trước chuyển" chưa ai đặt (null) khác với 0: hệ thống còn tự chuyển được.
const currentOf = (b, k) => (k === 'compOpening' ? Number(b.compOpening?.hours) || 0 : b[k] ?? (k === 'carryDays' ? null : 0));
// Ghi số mới vào quỹ. expiresOn: hạn dùng của giờ nghỉ bù khai lần đầu; sửa số sau đó giữ nguyên hạn cũ.
function applyAfter(b, after, { day, expiresOn }) {
  const { compOpening, ...rest } = after, next = { ...b, ...rest };
  if (compOpening === undefined) return next;
  if (compOpening > 0) next.compOpening = { hours: compOpening, day: b.compOpening?.day || day, expiresOn: b.compOpening ? b.compOpening.expiresOn : expiresOn }; else delete next.compOpening;
  return next;
}
const norm = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toUpperCase();

function buildTemplate(year, rows) {
  const columns = [['Mã NV', 'code', 14], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ...FIELDS.map(f => [title(f, year), f[0], 24]), ['Lý Do', 'note', 36]].map(([header, key, width]) => ({ header, key, width }));
  const guide = [
    `Phép Cả Năm ${year}: phép cơ bản cộng thâm niên hệ thống tự tính. Chỉ sửa khi số này sai, hoặc điền cho người chưa có quỹ phép.`,
    `Cộng Thêm ${year}: số ngày công ty cộng thêm, ví dụ thâm niên cao. Dùng được ngay từ đầu năm.`,
    `Năm Trước Chuyển ${year}: phép năm ${year - 1} chưa nghỉ được chuyển sang, tính tại đầu năm ${year}.`,
    `Đã Nghỉ Trước Phần Mềm ${year}: số ngày phép đã nghỉ trong năm ${year} trước khi công ty dùng phần mềm. Không tính các đơn đã nộp trên phần mềm. Ví dụ phép cả năm 12, đã nghỉ 2 ngày thì để Phép Cả Năm là 12, cột này ghi 2.`,
    `Giờ Nghỉ Bù Còn Tồn: số GIỜ nghỉ bù chưa dùng từ trước khi dùng phần mềm. Một ngày thường là 8 giờ. Chỉ khai ở file của một năm.`,
    'Ô để trống là giữ nguyên số đang có. Ghi 0 là đặt về 0. Số trong file là số mới, up lại cùng file không cộng hai lần.',
    `Số ngày từ 0 đến ${MAX_DAYS}, số giờ từ 0 đến ${MAX_HOURS}, được dùng số lẻ như 0,5. Không đổi dòng tiêu đề và cột Mã NV.`
  ];
  return buildMultiSheetWorkbook([
    { sheetName: `Phep${year}`, columns, rows: rows.map(r => ({ code: r.code, name: r.name, dept: r.dept, totalDays: r.totalDays ?? '', extraDays: '', carryDays: '', priorUsed: '', compOpening: '', note: '' })) },
    { sheetName: 'HuongDan', columns: [{ header: 'Hướng dẫn', key: 'text', width: 120 }], rows: guide.map(text => ({ text })) }
  ]);
}

// → { items: [{ row, employeeCode, totalDays?, extraDays?, carryDays?, note }], errors: [{ row, message }] }
async function parseFile(buffer, year, codes) {
  const byCode = new Map(codes.map(c => [norm(c), c])), items = [], errors = [], seen = new Map();
  const fail = (row, message) => { if (errors.length < MAX_ERRORS) errors.push({ row, message }); };
  let header = false, count = 0, tooMany = false, fields = FIELDS;
  await streamFirstSheetRows(buffer, (row, n) => {
    const text = (i) => cellToText(cellRaw(row[i])).trim();
    if (!header) {
      if (norm(text(0)) !== 'MÃ NV') throw new HttpError(400, 'Dòng 1 phải bắt đầu bằng cột "Mã NV". Vui lòng dùng đúng file mẫu (Tải Mẫu)');
      if (['', 'LÝ DO'].includes(norm(text(3 + OLD_COUNT)))) fields = FIELDS.slice(0, OLD_COUNT); // file mẫu trước v33.47
      fields.forEach((f, i) => {
        const [, label, , yearly] = f, m = new RegExp(`^${norm(label)}${yearly ? ' (\\d{4})' : ''}$`).exec(norm(text(3 + i)));
        if (!m) throw new HttpError(400, `Cột ${'DEFGH'[i]} phải là "${title(f, year)}". Vui lòng dùng đúng file mẫu (Tải Mẫu)`);
        if (!yearly) return;
        if (Number(m[1]) !== year) throw new HttpError(400, `File này là phép năm ${m[1]}, bạn đang chọn năm ${year}. Vui lòng chọn đúng năm`);
      });
      header = true; return true;
    }
    const code = text(0), values = fields.map((_, i) => text(3 + i));
    if (!code && !values.some(Boolean)) return true;
    if (++count > MAX_ROWS) { tooMany = true; return false; }
    if (!code) { fail(n, 'Thiếu Mã NV'); return true; }
    const real = byCode.get(norm(code));
    if (!real) { fail(n, `Không có nhân viên đang làm mang Mã NV "${code.slice(0, 40)}"`); return true; }
    if (seen.has(real)) { fail(n, `Mã NV "${real}" trùng với dòng ${seen.get(real)}`); return true; }
    seen.set(real, n);
    const item = { row: n, employeeCode: real, note: text(3 + fields.length).slice(0, 200) }; let bad = false;
    fields.forEach(([key, label, max], i) => {
      const cell = cellRaw(row[3 + i]);
      if (cell && typeof cell === 'object' && (cell.error || cell.formula || cell.sharedFormula)) { fail(n, `${label}: ô công thức bị lỗi, vui lòng gõ số trực tiếp`); bad = true; return; }
      if (!values[i]) return;
      const v = Number(values[i].replace(',', '.'));
      if (!Number.isFinite(v) || v < 0 || v > max || Math.abs(v * 10000 - Math.round(v * 10000)) > 1e-6) { fail(n, `${label} "${values[i].slice(0, 20)}" không hợp lệ, phải là số từ 0 đến ${max}, tối đa bốn số lẻ`); bad = true; return; }
      item[key] = v;
    });
    if (!bad && FIELDS.some(([k]) => item[k] !== undefined)) items.push(item);
    return true;
  }, { raw: true });
  if (!header) throw new HttpError(400, 'File trống, không có dữ liệu');
  if (tooMany) throw new HttpError(400, `File quá nhiều dòng (tối đa ${MAX_ROWS})`);
  return { items, errors };
}

// So một dòng với quỹ đang có. Trả { before, after } (chỉ các số thay đổi) hoặc null nếu không đổi gì. autoTotal: phép cả năm tự tính khi chưa có quỹ.
function planItem(item, balance, autoTotal, otherYears = []) {
  const before = {}, after = {}, elsewhere = item.compOpening > 0 ? otherYears.find(b => b.compOpening?.hours > 0) : null;
  if (elsewhere) throw new HttpError(400, `Giờ nghỉ bù còn tồn đã khai ở file phép năm ${elsewhere.year} (${String(elsewhere.compOpening.hours).replace('.', ',')} giờ), vui lòng sửa ở năm đó`);
  if (!balance && item.totalDays === undefined && autoTotal === null) throw new HttpError(400, 'Chưa có quỹ phép và chưa có hợp đồng lao động để tự tính, vui lòng điền Phép Cả Năm');
  for (const [k] of FIELDS) {
    const old = balance ? currentOf(balance, k) : null, next = item[k] ?? (!balance && k === 'totalDays' ? autoTotal : undefined);
    if (next === undefined || (old !== null && Math.abs(old - next) < 0.001)) continue;
    before[k] = old; after[k] = next;
  }
  return Object.keys(after).length ? { before, after } : null;
}

module.exports = { FIELDS, currentOf, applyAfter, buildTemplate, parseFile, planItem };
