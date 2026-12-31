// lib/adminExport.js — Sinh file Excel (.xlsx) DÙNG CHUNG cho các màn xuất dữ liệu ở khu vực Quản Trị
// (Người dùng, Nhật ký hệ thống, Báo Cáo Quản Trị) — trước đây mỗi màn tự dựng chuỗi CSV bằng tay ở
// client, thiếu BOM UTF-8 ở 2/3 chỗ nên tiếng Việt có dấu bị vỡ font khi mở bằng Excel, lại không có
// định dạng (không in đậm dòng tiêu đề, không set độ rộng cột...). Dùng lại đúng thư viện đã có sẵn
// trong app (exceljs, xem lib/vppExport.js) thay vì tự viết CSV — sinh file .xlsx thật nên không còn
// khái niệm mã hoá ký tự phải lo nữa.
const ExcelJS = require('exceljs'); // chỉ còn dùng để SINH file .xlsx xuất ra; đọc file upload đi qua lib/xlsxSafeRead.js
const { streamFirstSheetRows } = require('./xlsxSafeRead');
const { HttpError } = require('./httpErrors');
const { markDuplicateItems, normalizeDedupKey } = require('./importDedup');

function styleHeaderRow(row) {
  row.font = { bold: true };
  row.eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    cell.border = { bottom: { style: 'thin' } };
  });
}

// columns: [{header, key, width}], rows: [{key: value, ...}, ...] — khớp đúng API "sheet.columns" +
// "sheet.addRow(obj)" của exceljs, dùng lại được cho MỌI màn xuất Excel đơn giản (1 sheet, không cần
// công thức/style phức tạp) mà không phải viết riêng từng hàm dựng workbook như VPP (vốn có 2 sheet
// và cách tính tổng hợp riêng, không dùng chung được).
// PHÁT HIỆN ở đợt audit chuyên sâu: dữ liệu xuất Excel ở nhiều màn Quản Trị (danh sách người dùng, log
// hệ thống...) chứa các trường do NGƯỜI DÙNG THƯỜNG tự nhập (tên, mô tả, ghi chú...) — nếu ai đó đặt tên
// bắt đầu bằng =/+/-/@ (VD tên "=HYPERLINK(\"http://evil\",\"click\")" hoặc "=cmd|'/c calc'!A1"), Excel
// sẽ hiểu đây là CÔNG THỨC ngay khi admin mở file .xlsx xuất ra, không phải chuỗi văn bản thường — kinh
// điển "CSV/Excel Formula Injection" (OWASP), có thể dẫn tới thực thi lệnh hệ thống qua DDE trên các bản
// Excel cũ chưa vá. Chặn bằng cách thêm dấu nháy đơn (') ngay trước mọi ô bắt đầu bằng 1 trong 4 ký tự
// trên trước khi ghi vào sheet — Excel/LibreOffice/Google Sheets đều hiểu đây là ép kiểu văn bản, không
// còn thực thi như công thức. Chỉ áp dụng cho giá trị KIỂU CHUỖI (không đụng số/ngày/boolean — số âm
// thật sự, VD -50000, vẫn hiển thị đúng vì kiểu number không đi qua nhánh này).
const FORMULA_INJECTION_PREFIX_RE = /^[=+\-@]/;
function excelFormulaGuard(value) {
  if (typeof value !== 'string') return value;
  return FORMULA_INJECTION_PREFIX_RE.test(value) ? `'${value}` : value;
}
function sanitizeRowForFormulaInjection(row) {
  const safe = {};
  Object.keys(row || {}).forEach(k => { safe[k] = excelFormulaGuard(row[k]); });
  return safe;
}

// applyDropdownValidation(sheet, colKey, options) — Excel Data Validation dạng danh sách thả xuống
// (10/2026, yêu cầu người dùng: "các trường chọn từ danh mục thì cho dropdown trong Excel, tránh gõ sai
// chính tả"). Dùng CHUNG cho mọi nơi sinh Excel mẫu/nhập/xuất có cột lấy giá trị từ 1 danh mục cố định —
// cùng tinh thần "formula chuỗi literal nối dấu phẩy" đã có sẵn ở lib/storeCatalogImport.js, CHỈ khác:
// Excel giới hạn formula kiểu "a,b,c" ở ĐÚNG 255 ký tự — danh mục dài (VD vài chục Phòng Ban/Siêu Thị)
// sẽ vượt giới hạn này và ÂM THẦM MẤT dropdown nếu cứ nối chuỗi thẳng. Tự chuyển sang tham chiếu 1 CỘT
// ẨN ngay trong CHÍNH sheet đó (ghi danh sách theo cột, ẩn cột đi) khi vượt ngưỡng, Excel vẫn hiểu
// dropdown đúng như thường dù số lượng lựa chọn lớn tới đâu.
// allowBlank: true LUÔN — để trống vẫn hợp lệ (nhiều cột là tuỳ chọn), validation chỉ gợi ý đúng chính
// tả, KHÔNG thay thế bước validate nghiệp vụ thật ở server/client khi Nhập (xem các route liên quan).
// `helperColIdx` (tuỳ chọn): chỉ số cột TUYỆT ĐỐI (1-based) dùng làm cột ẩn khi danh sách dài >255 ký tự
// — truyền khác nhau cho mỗi cột dropdown trong CÙNG 1 sheet (không tự đoán bằng biến module-level, vì
// hàm này có thể bị gọi rất nhiều lần suốt vòng đời server — dùng biến toàn cục sẽ tăng dần vô hạn).
function applyDropdownValidation(sheet, colKey, options, { startRow = 2, endRow = 500, helperColIdx } = {}) {
  const opts = (options || []).map(o => String(o ?? '').trim()).filter(Boolean);
  if (!opts.length) return;
  const col = sheet.getColumn(colKey);
  if (!col || !col.letter) return;
  const joined = opts.join(',');
  let formula;
  if (joined.length <= 255) {
    formula = `"${joined}"`;
  } else {
    const helperCol = sheet.getColumn(helperColIdx || (sheet.columnCount + 50));
    // sheet.getCell(row, col) — KHÔNG phải (col, row). Đảo ngược 2 tham số này (lỗi thật phát hiện qua
    // test round-trip 10/2026) khiến dữ liệu danh sách bị ghi NGANG vào dòng số `helperCol.number` thay
    // vì ghi DỌC xuống đúng 1 cột ẩn — tạo ra 1 dòng "rác" lẫn vào vùng dữ liệu thật của sheet.
    opts.forEach((opt, i) => { sheet.getCell(i + 1, helperCol.number).value = opt; });
    helperCol.hidden = true;
    formula = `$${helperCol.letter}$1:$${helperCol.letter}$${opts.length}`;
  }
  for (let r = startRow; r <= endRow; r++) {
    sheet.getCell(`${col.letter}${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: [formula] };
  }
}

// c.numFmt (tuỳ chọn, 10/2026) — ĐỊNH DẠNG CỘT dạng Văn Bản ('@') cho các cột dễ mất số 0 đứng đầu khi
// Excel tự hiểu nhầm thành số (VD Tài Khoản/Mật Khẩu ở downloadUserTemplate() — xem chú thích ở đó).
// c.dropdownOptions (tuỳ chọn, 10/2026) — mảng chuỗi -> tự thêm Data Validation dropdown cho cột đó (xem
// applyDropdownValidation() ngay trên). Không set thì cột giữ hành vi như trước, không đổi gì.
function buildGenericWorkbook(sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  // LỖI THẬT đã vá (10/2026, người dùng báo "Xuất Excel Danh Sách Chức Danh (Khối VP/HO)" báo "Không thể
  // tạo file Excel"): sheetName truyền vào đây trước giờ chỉ String()+cắt 31 ký tự, KHÔNG lọc 7 ký tự
  // Excel cấm trong tên sheet (\ / ? * [ ] :) như buildMultiSheetWorkbook() bên dưới đã làm — nhãn
  // "Chức Danh (Khối VP/HO)" (SIMPLE_CATALOG_EXCEL_CONFIG.jobTitles, module-admin.js) có dấu "/" khiến
  // wb.addWorksheet() ném lỗi ngay, route chỉ log console rồi trả về thông báo chung chung. Dùng lại
  // ĐÚNG sanitizeSheetNameBase() đã có sẵn (định nghĩa ngay dưới, hoisted) thay vì chỉ String()+cắt.
  const sheet = wb.addWorksheet(finalizeSheetName(sanitizeSheetNameBase(sheetName).slice(0, 31))); // Excel giới hạn tên sheet 31 ký tự
  sheet.columns = columns.map(c => ({ header: String(c.header ?? ''), key: String(c.key ?? ''), width: Number(c.width) || 18, style: c.numFmt ? { numFmt: String(c.numFmt) } : undefined }));
  styleHeaderRow(sheet.getRow(1));
  rows.forEach(r => sheet.addRow(sanitizeRowForFormulaInjection(r)));
  columns.forEach((c, idx) => { if (c.dropdownOptions && c.dropdownOptions.length) applyDropdownValidation(sheet, c.key, c.dropdownOptions, { helperColIdx: columns.length + 50 + idx }); });
  return wb;
}

// Excel cấm 7 ký tự này trong tên sheet: \ / ? * [ ] : — VD tên khối quyền thật "Văn Phòng (Mua/Sửa)"
// (PERM_KEY_VN_LABELS, module-admin-permgroups.js) có dấu "/" sẽ khiến addWorksheet() ném lỗi nếu không
// thay thế trước.
const SHEET_NAME_FORBIDDEN_CHARS_RE = /[\\/?*[\]:]/g;
function sanitizeSheetNameBase(name) {
  return String(name || 'Sheet1').replace(SHEET_NAME_FORBIDDEN_CHARS_RE, '-').trim() || 'Sheet1';
}

// finalizeSheetName(name) — LỖI THẬT đã vá (12/2026, người dùng báo tab "📦 Tồn Kho" (Kiểm Kê) xuất Excel
// nhiều sheet — mỗi siêu thị 1 sheet, TÊN SHEET = tên siêu thị thật, KHÔNG phải nhãn cố định như Ma Trận
// Phân Quyền — báo "Không thể tạo file Excel"): sanitizeSheetNameBase() ở trên chỉ lọc 7 ký tự cấm
// (\ / ? * [ ] :), nhưng exceljs CÒN chặn thêm 2 luật khác mà hàm đó bỏ sót (xem worksheet.js của
// exceljs, hàm `set name`): (1) tên sheet KHÔNG được bắt đầu/kết thúc bằng dấu nháy đơn ('), (2) tên
// "History" (không phân biệt hoa/thường) bị Excel giữ riêng, không được dùng. Tên siêu thị do admin tự
// đặt hoàn toàn có thể dính 1 trong 2 luật này (VD "Cửa hàng 'Thảo Điền'") — addWorksheet() ném lỗi NGAY
// (đồng bộ, trong try của routes/adminExport.js), route chỉ log console rồi trả thông báo chung chung,
// không có cách nào người dùng tự đoán ra nguyên nhân thật. Gộp cả 2 luật còn thiếu vào ĐÚNG 1 hàm dùng
// chung cho cả buildGenericWorkbook() lẫn buildMultiSheetWorkbook(), gọi SAU KHI đã cắt 31 ký tự (tránh
// trường hợp cắt ngắn vô tình để lại dấu nháy đơn ngay tại ranh giới cắt).
function finalizeSheetName(name) {
  let s = String(name || '').replace(/^'+/, '').replace(/'+$/, '').trim();
  if (!s) s = 'Sheet1';
  if (s.toLowerCase() === 'history') s = `${s}_`;
  return s.slice(0, 31);
}

// buildMultiSheetWorkbook(sheets) — bản nhiều sheet của buildGenericWorkbook() ở trên (10/2026, Ma Trận
// Phân Quyền: mỗi khối quyền 1 sheet thay vì 1 sheet phẳng ~130 cột — xem module-admin-permgroups.js).
// sheets: [{sheetName, columns, rows}, ...], mỗi phần tử ĐÚNG khuôn tham số của buildGenericWorkbook().
// Excel giới hạn tên sheet 31 ký tự, cấm 7 ký tự ở trên, VÀ không cho trùng tên trong cùng workbook —
// thay ký tự cấm, cắt ngắn, rồi tự thêm hậu tố số nếu vẫn trùng (hiếm khi xảy ra vì tên khối quyền thật
// đủ khác biệt, nhưng vẫn phòng hờ). So trùng KHÔNG PHÂN BIỆT hoa/thường (`usedNamesLower`) — đúng luật
// thật của exceljs (`ws.name.toLowerCase() === name.toLowerCase()`), trước đây so trùng CÓ phân biệt hoa
// thường nên 2 tên chỉ khác hoa/thường vẫn lọt qua rồi ném lỗi "Worksheet name already exists" ở
// addWorksheet() (cùng họ lỗi với bug dấu nháy đơn ở trên, vá chung 1 đợt).
function buildMultiSheetWorkbook(sheets) {
  const wb = new ExcelJS.Workbook();
  const usedNamesLower = new Set();
  sheets.forEach(({ sheetName, columns, rows }) => {
    const base0 = sanitizeSheetNameBase(sheetName);
    let name = finalizeSheetName(base0.slice(0, 31));
    let suffix = 2;
    while (usedNamesLower.has(name.toLowerCase())) {
      const base = base0.slice(0, 31 - String(suffix).length - 1);
      name = finalizeSheetName(`${base}_${suffix++}`);
    }
    usedNamesLower.add(name.toLowerCase());
    const sheet = wb.addWorksheet(name);
    sheet.columns = columns.map(c => ({ header: String(c.header ?? ''), key: String(c.key ?? ''), width: Number(c.width) || 18 }));
    styleHeaderRow(sheet.getRow(1));
    rows.forEach(r => sheet.addRow(sanitizeRowForFormulaInjection(r)));
  });
  return wb;
}

// Bảng lớn (hàng chục nghìn dòng): ghi thẳng ra res từng phần, không giữ cả file trong bộ nhớ và không làm người khác phải chờ.
async function streamSheetToResponse(res, { fileName, sheetName, columns, rows, view = (r) => r }) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false }), sheet = wb.addWorksheet(finalizeSheetName(sanitizeSheetNameBase(sheetName).slice(0, 31)));
  try {
    sheet.columns = columns.map(c => ({ header: String(c.header ?? ''), key: String(c.key ?? ''), width: Number(c.width) || 18 }));
    styleHeaderRow(sheet.getRow(1)); sheet.getRow(1).commit();
    for (let i = 0; i < rows.length; i++) {
      sheet.addRow(sanitizeRowForFormulaInjection(view(rows[i]))).commit();
      if (i % 250 === 249) { await new Promise(r => setImmediate(r)); if (res.destroyed) return; } // người tải đã đóng thì dừng
    }
    sheet.commit(); await wb.commit();
  } catch (err) { if (!res.headersSent) throw err; console.error('⛔ Xuất Excel dở dang:', err.message); res.destroy(); } // đã gửi một phần: ngắt để trình duyệt báo tải lỗi
}

// ===== Import Người dùng (.xlsx) =====
// Cột cố định theo ĐÚNG thứ tự file mẫu do chính hệ thống sinh ra (xem downloadUserTemplate() ở
// index.html) — khác lib/vppCatalog.js (phải dò tiêu đề linh hoạt vì file do từng phòng ban tự làm),
// file này luôn xuất phát từ file mẫu của hệ thống nên dò theo TÊN CỘT cố định (không phân biệt hoa
// thường) là đủ, không cần bộ dò linh hoạt như danh mục VPP.
// postype/startdate thêm vào CUỐI mảng (10/2026, đồng nhất với form Sửa Người Dùng — trước đây import
// hàng loạt thiếu hẳn "Vị Trí"/"Ngày Vào Làm Việc" dù form tạo tay có đủ cả) — ĐẶT Ở CUỐI để không đổi vị
// trí cột 1-6 cũ, giữ đúng hành vi "usePositional" (dò theo vị trí khi mất dòng tiêu đề) cho file cũ.
// khoiban (10/2026, v24.16 — Khối/Ban) — CŨNG thêm ở CUỐI cùng lý do trên (không xáo trộn vị trí cột cũ).
// permgroups (9/2026, rà soát chuyên sâu 4-agent song song) — CŨNG thêm ở CUỐI: trước đây import Excel
// hàng loạt KHÔNG có cách nào gán Nhóm Phân Quyền (chỉ tạo tay từng người mới gán được, xem
// readUserFormState() ở module-admin-submissiongroups.js), khiến MỌI user tạo qua import luôn rơi về
// defaultNewUserPerms() (an toàn — không quyền gì — nhưng khác hẳn tạo tay, admin phải tự vào sửa lại
// từng người sau khi import). Cột ghi TÊN nhóm (1 hoặc nhiều, phân tách bằng dấu phẩy ";"), tự dò lại id
// khớp DB.permGroups ở validateImportedUserRow() (module-admin-userstaging.js), cùng khuôn "khoiban".
const USER_IMPORT_COLUMNS = ['username', 'pass', 'name', 'email', 'phone', 'dept', 'jobtitle', 'postype', 'startdate', 'khoiban', 'permgroups'];

// Trần số dòng người dùng đọc trong 1 lần import — cùng tinh thần giới hạn 500/1000/2000 dòng của 6
// luồng import Excel còn lại, và nay chặn NGAY TRONG LÚC đọc (xem streamFirstSheetRows) chứ không phải
// sau khi đã nạp cả sheet vào RAM.
const MAX_USER_IMPORT_ROWS = 2000;

// Đọc theo DÒNG (lib/xlsxSafeRead.js) thay vì nạp cả sheet vào RAM bằng workbook.xlsx.load().
//
// LỖ HỔNG ĐƯỢC VÁ: đây là luồng import Excel THỨ 7, nhưng lại là luồng DUY NHẤT còn gọi thẳng
// wb.xlsx.load(buffer) — bỏ qua toàn bộ lớp chống "zip bomb" mà lib/xlsxSafeRead.js đã dựng cho 6 luồng
// kia (priceFileParser/trainingRoster/budgetTemplateImport/trainingPlanImport/storeCatalogImport/
// vppCatalog). Một file .xlsx vài trăm KB (lọt giới hạn 20MB của multer, lại là file .xlsx THẬT nên qua
// luôn lib/fileSignature.js) bung ra hàng GB XML là đủ làm hết RAM và PM2 restart worker.
//
// Logic dò cột/vị trí/bỏ dòng thiếu username giữ Y NGUYÊN, chỉ đổi chỉ số cột từ 1-based (quy ước
// row.getCell của exceljs) sang 0-based (mảng `cells` mà streamFirstSheetRows trả về).
async function parseUsersImportXlsx(buffer) {
  const colIndex = {}; // tên cột (thường hoá) -> chỉ số trong mảng cells (0-based)
  let headerSeen = false;
  let usePositional = false;
  let overLimit = false;
  const rows = [];

  const get = (cells, name) => {
    const idx = colIndex[name];
    if (idx === undefined) return '';
    const v = cells[idx];
    return v == null ? '' : String(v).trim();
  };

  // getDate(): cột "startdate" (Ngày Vào Làm Việc, KHÔNG bắt buộc — để trống hợp lệ, khớp uStartDate ở
  // form Sửa Người Dùng). CHỈ chuẩn hoá 2 dạng chắc chắn hợp lệ (ô kiểu ngày thật của Excel, hoặc chuỗi
  // "YYYY-MM-DD"/"YYYY-M-D") về đúng "YYYY-MM-DD" — mọi dạng khác (gõ sai, VD "15/01/2024" hoặc chữ) GIỮ
  // NGUYÊN VĂN thay vì tự đoán/âm thầm bỏ trống, để module-admin-userstaging.js (client) phát hiện đúng
  // giá trị gốc và CHẶN dòng đó lại (yêu cầu người dùng sửa đúng định dạng) thay vì lặng lẽ nhập thiếu.
  const getDate = (cells) => {
    const idx = colIndex['startdate'];
    if (idx === undefined) return '';
    const raw = cells[idx];
    if (raw == null || raw === '') return '';
    if (raw instanceof Date && !isNaN(raw)) return raw.toISOString().slice(0, 10);
    const s = String(raw).trim();
    if (!s) return '';
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return s; // không nhận diện được -> trả nguyên văn để client báo lỗi rõ ràng, không tự đoán/bỏ qua
  };

  const take = (cells) => {
    const username = get(cells, 'username');
    if (!username) return; // dòng trống hoặc thiếu username -> bỏ qua, không tạo user rỗng
    rows.push({
      username,
      pass: get(cells, 'pass'),
      name: get(cells, 'name'),
      email: get(cells, 'email'),
      phone: get(cells, 'phone'),
      dept: get(cells, 'dept'),
      jobTitle: get(cells, 'jobtitle') || null,
      // posType/startDate trả NGUYÊN VĂN (chưa validate/chuẩn hoá case) — module-admin-userstaging.js tự
      // đối chiếu với DB.depts/DB.stores/DB.jobTitles/DB.storeJobTitles (chỉ có ở client) rồi mới chuẩn
      // hoá + chặn dòng sai, khớp triết lý "server chỉ đổi định dạng, không có logic nghiệp vụ" đã áp
      // dụng cho Ma Trận Phân Quyền.
      posType: get(cells, 'postype'),
      startDate: getDate(cells),
      // khoiBan (10/2026, v24.16) — TÊN Khối/Ban (không phải id), client tự dò lại id khớp DB.deptGroups
      // (chỉ client mới có sẵn danh mục này) — xem validateImportedUserRow() ở module-admin-userstaging.js.
      khoiBan: get(cells, 'khoiban'),
      // permGroups (9/2026) — chuỗi TÊN nhóm phân quyền thô (phân tách ";"), TUỲ CHỌN — client tự dò lại
      // id khớp DB.permGroups (chỉ client mới có sẵn danh mục này), xem validateImportedUserRow().
      permGroups: get(cells, 'permgroups')
    });
  };

  // options.raw:true — GIỮ NGUYÊN kiểu gốc của từng ô (VD ô định dạng ngày thật trả về đối tượng Date
  // thay vì bị stringify thành chuỗi kiểu "Tue Oct 22 2024...") để getDate() ở trên nhận diện đúng ô
  // "Ngày Vào Làm Việc" định dạng ngày thật — get()/take() vẫn tự String(v).trim() cho mọi cột còn lại
  // nên hành vi các cột cũ (username/pass/name/email/phone/dept/jobtitle) không đổi gì.
  await streamFirstSheetRows(buffer, (cells) => {
    if (!headerSeen) {
      headerSeen = true;
      cells.forEach((cell, i) => {
        const h = String(cell ?? '').trim().toLowerCase();
        if (USER_IMPORT_COLUMNS.includes(h)) colIndex[h] = i;
      });
      // Không nhận diện được tiêu đề nào khớp -> rơi về vị trí cột mặc định của file mẫu (username,
      // pass, name, email, phone, dept, jobTitle, postype, startdate theo đúng thứ tự 1-9), phòng trường
      // hợp người dùng lỡ xoá dòng tiêu đề khi chỉnh sửa file — khi đó dòng 1 cũng là DỮ LIỆU THẬT, phải
      // đọc luôn.
      usePositional = Object.keys(colIndex).length === 0;
      if (usePositional) {
        USER_IMPORT_COLUMNS.forEach((name, i) => { colIndex[name] = i; });
        take(cells);
      }
    } else {
      take(cells);
    }
    if (rows.length > MAX_USER_IMPORT_ROWS) { overLimit = true; return false; }
    return true;
  }, { raw: true });

  if (overLimit) throw new HttpError(400, `File quá nhiều dòng (tối đa ${MAX_USER_IMPORT_ROWS} người dùng/lần)`);
  // Chỉ đánh dấu trùng NGAY TRONG file đang đọc (2 dòng cùng username) — so trùng với tài khoản đã có
  // sẵn trong hệ thống do CLIENT tự làm (đã có sẵn DB.users, không cần round-trip thêm — xem
  // importUsersExcel() ở module-admin-userstaging.js), CHỈ cảnh báo, không tự loại bỏ dòng nào ở đây.
  return markDuplicateItems(rows, r => normalizeDedupKey(r.username), []);
}

const MAX_SIMPLE_CATALOG_IMPORT_ROWS = 2000;
// parseGenericSingleColumnXlsx() — "registry chung" cho Tải Mẫu/Nhập Excel của MỌI danh mục ĐƠN GIẢN
// dạng mảng chuỗi phẳng (Phòng Ban, Vùng Giá Áp Dụng, Loại Giấy Phép, Hãng Taxi...) — 10/2026, đợt chuẩn
// hoá theo yêu cầu người dùng ("audit toàn bộ danh mục admin, đảm bảo Tải Mẫu/Import/Export khớp đúng
// schema"). CHỈ đọc CỘT ĐẦU TIÊN (bỏ qua dòng tiêu đề đầu tiên nếu có) — khớp đúng khuôn Tải Mẫu 1 cột do
// buildGenericWorkbook() sinh ra ở downloadSimpleCatalogTemplate() (module-admin.js). Không có business
// logic gì ở đây (không biết đây là danh mục nào) — client tự lọc trùng với DB.<key> hiện có, tự
// syncStorage(), giữ đúng triết lý "route generic không đọc/ghi CSDL" như buildGenericWorkbook().
async function parseGenericSingleColumnXlsx(buffer) {
  const values = [];
  let rowIdx = 0;
  let overLimit = false;
  await streamFirstSheetRows(buffer, (cells) => {
    rowIdx += 1;
    const raw = cells[0];
    const v = raw == null ? '' : String(raw).trim();
    // Dòng 1 THƯỜNG là tiêu đề — bỏ qua CHỈ KHI nó không giống 1 giá trị danh mục thật (không lẫn số),
    // mirror cách parseUsersImportXlsx() dò tiêu đề nhưng đơn giản hơn nhiều (chỉ 1 cột, không cần khớp
    // tên cột theo tiếng Anh) — nếu dòng 1 trống thì chắc chắn là hàng canh cột, luôn bỏ qua.
    if (rowIdx === 1 && (!v || /^(tên|ten|name)/i.test(v))) return true;
    if (v) values.push(v);
    if (values.length > MAX_SIMPLE_CATALOG_IMPORT_ROWS) { overLimit = true; return false; }
    return true;
  }, { raw: true });
  if (overLimit) throw new HttpError(400, `File quá nhiều dòng (tối đa ${MAX_SIMPLE_CATALOG_IMPORT_ROWS} dòng/lần)`);
  return values;
}

// excelFormulaGuard/sanitizeRowForFormulaInjection export thêm ở đợt audit chuyên sâu lần 2 — trước đây
// CHỈ buildGenericWorkbook() (dùng nội bộ file này) áp dụng được luật chống Excel Formula Injection ở
// trên; các hàm dựng workbook RIÊNG của module khác (lib/employeeProfileImport.js, lib/vppExport.js) tự
// gọi sheet.addRow() trực tiếp, không đi qua buildGenericWorkbook() nên KHÔNG được bảo vệ — export ra để
// những nơi đó gọi lại đúng 1 luật chung thay vì viết trùng.
module.exports = { buildGenericWorkbook, buildMultiSheetWorkbook, streamSheetToResponse, parseUsersImportXlsx, USER_IMPORT_COLUMNS, excelFormulaGuard, sanitizeRowForFormulaInjection, parseGenericSingleColumnXlsx, applyDropdownValidation };
