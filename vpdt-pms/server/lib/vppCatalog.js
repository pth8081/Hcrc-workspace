// lib/vppCatalog.js — Đọc file Excel (.xlsx/.xls, qua exceljs) hoặc CSV (qua csv-parse) admin upload
// lúc tạo "kỳ đăng ký Văn phòng phẩm" thành danh mục mặt hàng có cấu trúc
// [{code, name, unit, origin, spec, price}], dùng cho cả hiển thị chọn mặt hàng (nhân viên) lẫn xuất
// file tổng hợp/tổng quát theo phòng ban (báo cáo). KHÔNG dùng gói "xlsx" (SheetJS) — có lỗ hổng bảo
// mật cao (Prototype Pollution/ReDoS) chưa có bản vá trên npm, đúng vào con đường xử lý file KHÔNG TIN
// CẬY (upload từ người dùng) nên chọn exceljs/csv-parse thay thế.
const { parse: parseCsv } = require('csv-parse/sync');
const { streamFirstSheetRows } = require('./xlsxSafeRead');
const { HttpError } = require('./httpErrors');

// Nhận diện tiêu đề cột không phân biệt hoa-thường/dấu/xuống dòng trong ô (VD "ĐƠN GIÁ\nCHƯA VAT") —
// dò TOÀN BỘ các cột ở dòng đầu để lập bản đồ tên cột -> chỉ số cột, KHÔNG phụ thuộc thứ tự/vị trí cột
// cụ thể của 1 file mẫu (mỗi phòng ban có thể tự sắp xếp cột khác nhau, thêm cột thừa cột đầu để trống...).
function normalizeHeader(s) {
  // NFD + xoá dấu tổ hợp xử lý được hầu hết nguyên âm có dấu, nhưng "đ/Đ" là ký tự độc lập không có
  // dạng phân rã NFD (không phải d + dấu) nên phải thay tay — nếu không "ĐVT"/"Đơn giá" sẽ không khớp
  // được các hint viết bằng "d" thường.
  return String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const FIELD_HINTS = {
  name: ['ten mat hang', 'ten hang', 'ten hang hoa', 'ten', 'name', 'mat hang'],
  unit: ['don vi tinh', 'don vi', 'unit', 'dvt'],
  code: ['ma hang', 'ma vat tu', 'ma vt', 'ma so', 'ma'],
  origin: ['xuat xu', 'nuoc san xuat', 'nsx'],
  spec: ['quy cach dong goi', 'quy cach'],
  // note (12/2026, theo yêu cầu người dùng "thêm cột ghi chú ở ngoài cùng") — cột TUỲ CHỌN, không ảnh
  // hưởng gì tới đơn giá/số lượng, chỉ mang thông tin tham khảo thêm cho mặt hàng (VD "hàng đặt theo yêu
  // cầu, giao sau 1 tuần"). Đặt sau cùng trong FIELD_HINTS/CATALOG_TEMPLATE_COLUMNS (lib/vppExport.js) để
  // luôn là cột ngoài cùng bên phải, đúng vị trí người dùng yêu cầu.
  note: ['ghi chu', 'note']
};
// Cột đơn giá thường kèm ghi chú xuống dòng ("ĐƠN GIÁ\nCHƯA VAT") nên dò theo kiểu CHỨA cụm "don gia"
// thay vì so khớp tuyệt đối — vẫn phải phân biệt được với cột "Giá mới ..." (giá tương lai, bỏ qua).
const PRICE_HINT = 'don gia';

// BUG THẬT (12/2026, "Biển tên cài mặt cười" 7.000đ bị mất giá sau khi sửa kỳ + thêm mặt hàng mới): 1
// số phòng ban dùng file báo giá có CẢ 2 cột "ĐƠN GIÁ\nCHƯA VAT" (giá tham khảo trước thuế) VÀ "Đơn giá"
// (giá chính thức, cột DUY NHẤT hệ thống dùng — vppCatalog không có khái niệm thuế/VAT riêng). Do cột
// "ĐƠN GIÁ\nCHƯA VAT" đứng TRƯỚC cột "Đơn giá" và CHỨA cụm "don gia", khớp CHỨA (ở dưới) chọn nhầm cột
// đó làm cột giá — mặt hàng cũ còn giá đúng ở hình do thường được điền sẵn cả 2 cột (trùng/gần giống
// nên không lộ), còn mặt hàng MỚI thêm chỉ điền cột "Đơn giá" chính thức, để trống cột "chưa VAT" ->
// đọc ra giá trống. Khớp TUYỆT ĐỐI "Đơn giá" phải LUÔN được ưu tiên hơn khớp CHỨA bất kể thứ tự cột,
// khớp CHỨA chỉ còn là phương án dự phòng cho file CHỈ CÓ 1 cột giá kiểu "ĐƠN GIÁ\nCHƯA VAT" (không có
// cột "Đơn giá" riêng nào khác) — giữ tương thích các file cũ không bị ảnh hưởng bởi lỗi này.

// Dò dòng đầu tiên có ít nhất 1 cột khớp tiêu đề "Tên mặt hàng" — coi đó là dòng header, lập bản đồ cột.
// Không tìm thấy (file không có header, hoặc đặt tên khác hẳn) -> trả về null, dùng lại kiểu cũ: cột 1 =
// tên, cột 2 = đơn vị theo VỊ TRÍ (giữ tương thích các file catalog đơn giản 2 cột không header).
function detectColumnMap(headerCells) {
  const map = {};
  let foundName = false;
  let pricePartialIdx; // khớp CHỨA "don gia" đầu tiên gặp — chỉ dùng khi KHÔNG có cột khớp tuyệt đối nào
  headerCells.forEach((raw, idx) => {
    const h = normalizeHeader(raw);
    if (!h) return;
    for (const field of Object.keys(FIELD_HINTS)) {
      if (map[field] !== undefined) continue; // cột đầu tiên khớp thắng, tránh gán đè
      if (FIELD_HINTS[field].some(hint => h === hint)) {
        map[field] = idx;
        if (field === 'name') foundName = true;
      }
    }
    if (map.price === undefined) {
      if (h === PRICE_HINT) map.price = idx; // khớp tuyệt đối "Đơn giá" -> LUÔN thắng, bất kể thứ tự cột
      else if (pricePartialIdx === undefined && h.includes(PRICE_HINT)) pricePartialIdx = idx;
    }
  });
  if (map.price === undefined && pricePartialIdx !== undefined) map.price = pricePartialIdx;
  return foundName ? map : null;
}

// Trước đây bỏ hết dấu phẩy rồi để parseFloat() hiểu MỌI dấu chấm là dấu thập phân — trong khi giá
// VNĐ theo kiểu Việt Nam thường viết dấu chấm là phân cách hàng nghìn (vd "15.000" = 15 nghìn,
// "1.234.567" = 1.234.567), khiến "15.000" đọc ra 15 và "1.234.567" đọc ra 1.234 — sai lệch tới hàng
// nghìn lần. Quy tắc: nếu có CẢ 2 ký tự (. và ,) thì dấu xuất hiện SAU CÙNG là dấu thập phân, dấu còn
// lại là phân cách hàng nghìn (kiểu số quốc tế thông thường). Nếu chỉ có 1 loại dấu, coi là phân cách
// hàng nghìn khi xuất hiện nhiều lần HOẶC nhóm sau dấu đó đúng 3 chữ số (đúng cách viết số VNĐ), còn
// lại (vd "15.5") coi là dấu thập phân.
function parsePrice(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw).replace(/[^\d.,-]/g, '').trim();
  if (!s) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const decimalSep = lastDot > lastComma ? '.' : ',';
    const thousandSep = decimalSep === '.' ? ',' : '.';
    s = s.split(thousandSep).join('');
    if (decimalSep === ',') s = s.replace(',', '.');
  } else if (lastDot !== -1 || lastComma !== -1) {
    const sep = lastDot !== -1 ? '.' : ',';
    const parts = s.split(sep);
    const isThousandsGrouping = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
    s = isThousandsGrouping ? parts.join('') : parts.join('.');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

// 1 dòng dữ liệu -> 1 mặt hàng, hoặc null nếu bỏ qua (thiếu tên/trùng tên đã gặp).
function rowToCatalogItem(cells, idx, seenNames) {
  const name = String(cells[idx.name] ?? '').trim();
  if (!name) return null; // bỏ qua dòng trống/thiếu tên (VD dòng cuối file chỉ còn mã hàng, không có tên)
  const key = normalizeHeader(name);
  if (seenNames.has(key)) return null; // bỏ trùng tên (không phân biệt hoa-thường/dấu) ngay từ khi đọc file
  seenNames.add(key);
  return {
    code: idx.code !== undefined ? String(cells[idx.code] ?? '').trim() : '',
    name,
    unit: idx.unit !== undefined ? String(cells[idx.unit] ?? '').trim() : '',
    origin: idx.origin !== undefined ? String(cells[idx.origin] ?? '').trim() : '',
    spec: idx.spec !== undefined ? String(cells[idx.spec] ?? '').trim() : '',
    price: idx.price !== undefined ? parsePrice(cells[idx.price]) : null,
    note: idx.note !== undefined ? String(cells[idx.note] ?? '').trim() : ''
  };
}

// rows: mảng các mảng ô (mỗi hàng là 1 mảng giá trị cột) — đã tách khỏi định dạng file gốc (Excel/CSV).
// Chỉ còn nhánh CSV dùng hàm này (CSV không nén nên không có nguy cơ "zip bomb"); nhánh Excel đọc theo
// dòng ở parseExcelBuffer() bên dưới với ĐÚNG các bước xử lý này.
function rowsToCatalogItems(rows) {
  if (!rows.length) throw new HttpError(400, 'File danh mục trống, không có dữ liệu');

  const colMap = detectColumnMap(rows[0]);
  const dataRows = colMap ? rows.slice(1) : rows;
  const idx = colMap || { name: 0, unit: 1 };

  const items = [];
  const seenNames = new Set();
  for (const cells of dataRows) {
    const item = rowToCatalogItem(cells, idx, seenNames);
    if (item) items.push(item);
  }
  if (!items.length) throw new HttpError(400, 'Không đọc được mặt hàng nào hợp lệ từ file (cần có cột Tên mặt hàng/Tên hàng)');
  if (items.length > 2000) throw new HttpError(400, 'File danh mục quá nhiều dòng (tối đa 2000 mặt hàng)');
  return items;
}

// Đọc theo DÒNG (lib/xlsxSafeRead.js) thay vì nạp cả sheet vào RAM bằng workbook.xlsx.load() — giới hạn
// 2000 mặt hàng nay chặn NGAY trong lúc đọc, file .xlsx nén độc hại không kịp bung hết vào bộ nhớ.
async function parseExcelBuffer(buffer) {
  let headerSeen = false;
  let idx = null;
  let sawAnyRow = false;
  let overLimit = false;
  const items = [];
  const seenNames = new Set();

  await streamFirstSheetRows(buffer, (cells) => {
    if (!headerSeen) {
      headerSeen = true;
      sawAnyRow = true;
      const colMap = detectColumnMap(cells);
      if (colMap) { idx = colMap; return true; } // dòng đầu là tiêu đề -> bỏ qua
      idx = { name: 0, unit: 1 }; // không dò được tiêu đề -> dòng đầu cũng là dữ liệu, đọc theo VỊ TRÍ cột
      const first = rowToCatalogItem(cells, idx, seenNames);
      if (first) items.push(first);
    } else {
      const item = rowToCatalogItem(cells, idx, seenNames);
      if (item) items.push(item);
    }
    if (items.length > 2000) { overLimit = true; return false; }
    return true;
  });

  if (!sawAnyRow) throw new HttpError(400, 'File danh mục trống, không có dữ liệu');
  // Vượt trần thì items chắc chắn không rỗng, nên thứ tự 2 lỗi dưới đây cho ra đúng thông báo như cũ.
  if (overLimit) throw new HttpError(400, 'File danh mục quá nhiều dòng (tối đa 2000 mặt hàng)');
  if (!items.length) throw new HttpError(400, 'Không đọc được mặt hàng nào hợp lệ từ file (cần có cột Tên mặt hàng/Tên hàng)');
  return items;
}

function parseCsvBuffer(buffer) {
  const records = parseCsv(buffer, { skip_empty_lines: true, relax_column_count: true, bom: true });
  return rowsToCatalogItems(records);
}

// ext: '.xlsx' | '.xls' | '.csv' (đã kiểm tra hợp lệ ở multer fileFilter trước khi gọi hàm này).
async function parseCatalogFile(buffer, ext) {
  if (ext === '.csv') return parseCsvBuffer(buffer);
  return parseExcelBuffer(buffer);
}

// Kiểm tra + làm sạch danh sách mặt hàng nhân viên chọn (rawItems) đối chiếu với danh mục CHÍNH THỨC
// của kỳ (catalogItems) — dùng chung cho cả tạo mới (Kết thúc chọn) lẫn sửa nháp (còn NHÁP), nên tách
// riêng khỏi lib/createValidation.js (file đó không tự đọc DB, chỉ nhận payload đã có sẵn appData.vppPeriods
// — nhưng route sửa nháp cũng cần đúng logic này, đặt ở đây để dùng lại 1 chỗ duy nhất, không chép 2 nơi).
// Chốt số liệu (đơn giá/mã hàng/ĐVT/quy cách) LUÔN lấy theo danh mục hiện tại của kỳ tại thời điểm gọi
// (snapshot vào chính hồ sơ đăng ký) — không tin số liệu client tự gửi kèm ngoài name/qty/note.
// note (12/2026, yêu cầu người dùng kèm ảnh chụp: "đảm bảo người đăng ký vpp phải ghi được vào đây khi
// đk vpp giống cột số lượng") — TỪ ĐỢT NÀY note là Ô NHẬP TỰ DO của NGƯỜI ĐĂNG KÝ (ô "Ghi Chú" ở bảng
// chọn mặt hàng, prefill sẵn ghi chú mặc định của danh mục nhưng người đăng ký sửa/xoá được), KHÔNG còn
// luôn lấy cố định từ danh mục như trước — tin TRỰC TIẾP it.note client gửi (đã là text tự do, không
// phải field định danh/giá trị tính toán nên không cần đối chiếu lại danh mục như code/unit/price/spec),
// chỉ cắt gọn + giới hạn độ dài để tránh lạm dụng (cùng khuôn các field ghi chú tự do khác, VD
// wholesaleApplyUnit ở lib/createValidation.js).
function validateRegistrationItems(rawItems, catalogItems) {
  const catalogByName = new Map((catalogItems || []).map(it => [it.name, it]));
  const items = Array.isArray(rawItems) ? rawItems : [];
  const cleaned = [];
  for (const it of items) {
    const name = String(it?.name || '').trim();
    // Vật phẩm VPP là vật lý (hộp giấy, bút...) — số lượng lẻ (VD 2.5) vô nghĩa, làm sai lệch báo cáo
    // tổng hợp theo phòng ban. Ép về số nguyên, cùng cách sanitizeUniformItems() đang làm cho Đồng Phục.
    const qty = Math.floor(Number(it?.qty));
    if (!name || !Number.isFinite(qty) || qty <= 0) continue;
    const cat = catalogByName.get(name);
    if (!cat) throw new HttpError(400, `Mặt hàng "${name}" không có trong danh mục kỳ này`);
    const note = String(it?.note ?? '').trim().slice(0, 300);
    cleaned.push({
      code: cat.code || '', name, unit: cat.unit || '', origin: cat.origin || '', spec: cat.spec || '',
      price: cat.price ?? null, qty, note
    });
  }
  if (!cleaned.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 mặt hàng với số lượng hợp lệ');
  return cleaned;
}

// Tổng tiền của 1 đăng ký — dùng chung cho kiểm tra ngân sách phòng ban lúc "Gửi phê duyệt"
// (submitVppRegistration() ở lib/recordActions.js) và báo cáo Tổng Hợp Theo Phòng Ban (index.html).
// items đã snapshot đúng đơn giá của danh mục kỳ (xem validateRegistrationItems ở trên), mặt hàng
// chưa có đơn giá (price=null) coi như 0đ, không làm hỏng tổng của các mặt hàng khác.
function calcItemsTotal(items) {
  return (items || []).reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 0), 0);
}

// v33.43 — mặt hàng đăng ký lúc danh mục chưa có đơn giá: lấy giá hiện có trong danh mục của kỳ. Giá đã chốt thì giữ nguyên.
function fillMissingPrices(items, catalogItems) {
  const priceByName = new Map((catalogItems || []).map(c => [c.name, c.price]));
  return (items || []).map(it => (it.price === null || it.price === undefined) && priceByName.get(it.name) != null ? { ...it, price: priceByName.get(it.name) } : it);
}
// v33.44 — danh mục up lên phải đủ đơn giá mới lưu được (giá 0 khai rõ thì hợp lệ). → câu báo lỗi, hoặc null.
function missingPriceError(items) {
  const bad = (items || []).filter(it => it.price === null || it.price === undefined || !(it.price >= 0)).map(it => it.name);
  if (!bad.length) return null;
  return `${bad.length} mặt hàng chưa có đơn giá: ${bad.slice(0, 10).join(', ')}${bad.length > 10 ? ` và ${bad.length - 10} mặt hàng khác` : ''}. Vui lòng điền đủ cột Đơn Giá trong file rồi tải lên lại`;
}
// Kỳ có ngày bắt đầu chưa tới (theo giờ máy chủ).
function vppPeriodNotStarted(period) {
  return /^\d{4}-\d{2}-\d{2}$/.test(period?.startDate || '') && require('./attendance').localDateStr(new Date()) < period.startDate;
}

// Mức/người + tổng ngân sách áp dụng cho 1 phòng ban của 1 kỳ đăng ký — TỪ v22.5: mỗi phòng ban có thể
// có 1 mức/người RIÊNG (period.deptBudgetRates: {dept: rate}), khác nhau giữa các phòng (VD phòng A
// 100.000đ/người, phòng B 150.000đ/người) thay vì 1 mức chung áp cho toàn kỳ như trước. Phòng nào KHÔNG
// có mức riêng (admin để trống dòng đó lúc tạo kỳ) thì rơi về `period.perPersonBudget` (mức mặc định
// nhập ở đầu form) — vừa để tương thích ngược với các kỳ đăng ký cũ (tạo TRƯỚC khi có deptBudgetRates,
// chỉ có perPersonBudget phẳng), vừa cho phép admin chỉ cần sửa riêng vài phòng "đặc biệt", còn lại
// dùng chung 1 mức mặc định mà không phải gõ tay từng dòng.
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): "rate=0/null = không giới hạn" (cố ý, xem comment
// perPersonBudget ở createValidation.js) chỉ đúng khi phòng ban đó THẬT SỰ không cấu hình mức/người
// nào — trước đây totalBudget = rate * headcount CŨNG bị tính ra 0 khi rate > 0 (admin CÓ cấu hình
// mức/người, kỳ vọng chặn thật) nhưng headcount = 0/thiếu (quên nhập số nhân sự phòng đó, hoặc phòng
// không có trong deptHeadcounts — bị lọc khỏi payload khi n<=0, xem CREATE_MODULE_CONFIGS.vppRegistrationPeriods),
// khiến submitVppRegistration() (lib/recordActions.js, `if (totalBudget > 0)`) HIỂU NHẦM thành "không
// giới hạn" và bỏ qua hẳn việc chặn ngân sách — phòng ban đó đăng ký bao nhiêu cũng được duyệt, ngược
// hẳn ý định của admin đã cấu hình mức/người cho phòng này. Trả thêm `rateConfiguredButNoHeadcount` để
// caller phân biệt 2 trường hợp: rate=0 thật (cố ý không giới hạn) khác với rate>0 nhưng headcount lỗi
// dữ liệu (phải CHẶN, không được coi là không giới hạn).
function resolveVppDeptBudget(period, dept) {
  const rateOverride = period?.deptBudgetRates?.[dept];
  const rate = (typeof rateOverride === 'number' && rateOverride > 0) ? rateOverride : (Number(period?.perPersonBudget) || 0);
  const headcount = Number(period?.deptHeadcounts?.[dept]) || 0;
  return { rate, headcount, totalBudget: rate * headcount, rateConfiguredButNoHeadcount: rate > 0 && headcount <= 0 };
}

// computeEligibleUnregisteredUsers() (12/2026, theo yêu cầu người dùng — "Mở Lại Kỳ" đã đóng CHỈ có ý
// nghĩa khi còn người đủ điều kiện đăng ký nhưng CHƯA đăng ký, VD "có sót người đăng ký") — mirror ĐÚNG
// 2 điều kiện "được đăng ký" ở CREATE_MODULE_CONFIGS.vppRegistrations.extraValidate (lib/createValidation.js):
// (1) admin/vppRegisterCreate, (2) jobTitle KHÔNG thuộc "Nhóm Không Cấp VPP" (vppExcludedJobTitles) — rồi
// loại tiếp những người ĐÃ có đăng ký (khác REJECTED/CANCELLED) CHO ĐÚNG PHÒNG CỦA CHÍNH HỌ ở ĐÚNG kỳ này.
// Dùng CHUNG cho cả route reopen (chặn thật) lẫn client (hiện/ẩn nút "🔓 Mở Lại Kỳ" + số người còn thiếu).
//
// LỖI ĐÃ VÁ (phát hiện qua agent review độc lập, đợt "vppRegisterOtherDept" 12/2026): khoá trước đây CHỈ
// gom theo `r.creator` (không kèm `r.dept`) — đúng khi dept LUÔN ép = user.dept (trước khi có tính năng
// "đăng ký hộ phòng ban khác"), nhưng SAI từ khi 1 người có thể tạo hồ sơ CHỈ cho phòng KHÁC (chưa từng
// đăng ký cho phòng của CHÍNH MÌNH) — hàm cũ vẫn coi họ "đã đăng ký" (dựa vào hồ sơ hộ phòng khác), loại
// oan khỏi danh sách "còn thiếu", có thể khiến reopenVppPeriod() SAI khi chặn "Mở Lại Kỳ" (tưởng mọi
// người đã đăng ký đủ) dù người đó vẫn chưa dùng suất của chính họ. Khoá lại theo CẶP (creator, dept) —
// chỉ tính "đã đăng ký" khi có hồ sơ ĐÚNG phòng của chính người đó.
function computeEligibleUnregisteredUsers(users, registrations, periodId, excludedJobTitles) {
  const registeredKeys = new Set((registrations || [])
    .filter(r => r.periodId === periodId && !['REJECTED', 'CANCELLED'].includes(r.status))
    .map(r => `${r.creator}|${r.dept}`));
  const excluded = new Set(excludedJobTitles || []);
  return (users || []).filter(u =>
    u.active !== false &&
    !!(u.perms?.admin || u.perms?.vppRegisterCreate) &&
    !(u.jobTitle && excluded.has(u.jobTitle)) &&
    !registeredKeys.has(`${u.username}|${u.dept}`));
}

module.exports = { parseCatalogFile, validateRegistrationItems, calcItemsTotal, resolveVppDeptBudget, computeEligibleUnregisteredUsers, fillMissingPrices, vppPeriodNotStarted, missingPriceError };
