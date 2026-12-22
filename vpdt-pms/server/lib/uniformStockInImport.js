// lib/uniformStockInImport.js — Tải Mẫu / đọc file / ghi hàng loạt "Nhập Kho Trung Tâm" (Đồng Phục).
// Mỗi dòng file = 1 dòng uniformStockIns, CỘNG DỒN vào tồn kho như bấm "+ Nhập Kho" từng dòng một.
const ExcelJS = require('exceljs');
const { parseRowsWithSpec } = require('./objectCatalogImport');
const { CreateError, validateAndPrepareCreate } = require('./createValidation');

const MAX_ROWS = 2000;
const MAX_QTY = 1000000;
const COLUMNS = [
  { header: 'Tên Mặt Hàng', key: 'name', type: 'text', maxLength: 200, requiredHeader: true, width: 36 },
  { header: 'Size', key: 'size', type: 'text', maxLength: 30, requiredHeader: true, width: 14 },
  { header: 'Số Lượng Nhập', key: 'qty', type: 'text', requiredHeader: true, flagUnreadable: true, width: 18 },
  { header: 'Ghi Chú', key: 'note', type: 'text', maxLength: 500, width: 40 }
];
const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

// File mẫu liệt kê sẵn mọi mặt hàng — size đang có, người dùng chỉ điền cột Số Lượng Nhập.
function buildTemplateWorkbook(catalog) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Nhập Kho');
  sheet.columns = COLUMNS.map(({ header, key, width }) => ({ header, key, width }));
  for (const c of catalog || []) for (const size of c.sizes || []) sheet.addRow({ name: c.name, size });
  const guide = wb.addWorksheet('Hướng Dẫn');
  guide.columns = [{ header: 'Hướng dẫn', key: 't', width: 100 }];
  [
    'Điền số lượng vào cột "Số Lượng Nhập". Dòng để trống hoặc ghi 0 sẽ được bỏ qua.',
    'Số lượng là số nguyên, không gõ dấu phân cách (ghi 1000, không ghi 1.000).',
    'Tên Mặt Hàng và Size phải có sẵn trong Danh Mục Đồng Phục.',
    'Số lượng được CỘNG THÊM vào kho. Nhập lại cùng một file sẽ cộng thêm lần nữa.',
    `Tối đa ${MAX_ROWS} dòng mỗi lần nhập.`
  ].forEach(t => guide.addRow({ t }));
  for (const ws of [sheet, guide]) ws.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  return wb;
}

// Chỉ đọc + kiểm tra, KHÔNG ghi CSDL. skipped = số dòng không điền số lượng.
async function parseStockInFile(buffer, ext, catalog) {
  const parsed = await parseRowsWithSpec({ columns: COLUMNS, includeRowNumber: true, maxRows: MAX_ROWS }, buffer, ext);
  // Khớp đúng tuyệt đối trước; khớp bỏ qua hoa/thường, khoảng trắng chỉ dùng khi ra đúng 1 mặt hàng.
  const findEntry = (name) => {
    const exact = (catalog || []).find(c => c.name === String(name ?? '').trim());
    if (exact) return exact;
    const near = (catalog || []).filter(c => norm(c.name) === norm(name));
    return near.length === 1 ? near[0] : null;
  };
  const errors = [...parsed.errors];
  const items = [];
  const seen = new Map();
  let skipped = 0;
  for (const { _row: row, name, size, qty, note } of parsed.items) {
    const text = String(qty ?? '').trim();
    if (/^0*$/.test(text)) { skipped++; continue; }
    const fail = (message) => errors.push({ row, message });
    if (!/^\d+$/.test(text) || Number(text) > MAX_QTY) {
      fail(`Số lượng "${text}" không hợp lệ — phải là số nguyên từ 1 đến ${MAX_QTY}, không gõ dấu phân cách (ghi 1000, không ghi 1.000)`);
      continue;
    }
    const entry = findEntry(name);
    if (!entry) { fail(`Mặt hàng "${name || '(trống)'}" không có trong Danh Mục Đồng Phục`); continue; }
    const realSize = (entry.sizes || []).find(s => norm(s) === norm(size));
    if (!realSize) { fail(`Size "${size || '(trống)'}" không hợp lệ cho "${entry.name}"`); continue; }
    const key = `${entry.name}|||${realSize}`;
    if (seen.has(key)) { fail(`Trùng "${entry.name} — ${realSize}" với dòng ${seen.get(key)}, hãy gộp thành 1 dòng`); continue; }
    seen.set(key, row);
    items.push({ name: entry.name, size: realSize, qty: Number(text), note: note || '' });
  }
  errors.sort((a, b) => a.row - b.row);
  return { items, errors, skipped, totalRows: parsed.totalRows };
}

// Kiểm tra lại toàn bộ dòng bằng đúng luật của "+ Nhập Kho"; 1 dòng sai là từ chối cả lô.
function buildStockInRecords(rawItems, importId, user, appData) {
  if (!Array.isArray(rawItems) || !rawItems.length) throw new CreateError(400, 'Không có dòng nào để nhập kho');
  if (rawItems.length > MAX_ROWS) throw new CreateError(400, `Tối đa ${MAX_ROWS} dòng mỗi lần nhập`);
  const base = Date.now();
  return rawItems.map((it, i) => {
    if (!Number.isInteger(it?.qty) || it.qty < 1 || it.qty > MAX_QTY) throw new CreateError(400, `Số lượng ở dòng ${i + 1} không hợp lệ`);
    const record = validateAndPrepareCreate('uniformStockIns', { name: it.name, size: it.size, qty: it.qty, note: String(it.note || '') }, user, [], appData);
    return { ...record, id: base + i, importId };
  });
}

module.exports = { MAX_ROWS, buildTemplateWorkbook, parseStockInFile, buildStockInRecords };
