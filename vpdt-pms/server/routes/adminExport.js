// routes/adminExport.js — 2 route dùng chung cho việc thay CSV bằng Excel (.xlsx) ở khu vực Quản Trị:
// 1) POST /api/admin/export-xlsx — nhận {fileName, sheetName, columns, rows} bất kỳ, trả về file .xlsx
//    tương ứng. KHÔNG có logic nghiệp vụ gì ở đây — dữ liệu do client tự tính/tự có sẵn (Danh sách
//    Người dùng, Nhật ký hệ thống, Báo Cáo Quản Trị đều đã tải qua các API đã phân quyền đầy đủ từ
//    trước, ở đây chỉ đổi định dạng chuỗi CSV thành file Excel thật, không đọc/ghi gì thêm vào CSDL).
// 2) POST /api/admin/users/import-xlsx — đọc file .xlsx admin tải lên (thay CSV), CHỈ đọc/trả về JSON,
//    không tự ghi vào CSDL — client vẫn giữ nguyên logic gộp/lọc trùng/gọi syncStorage('users') như cũ,
//    đảm bảo không đổi hành vi validate/hash mật khẩu đã có sẵn ở POST /api/data/users.
// (3 route "org-chart/import-xlsx"/"org-chart/set-manager" bản v1 ĐÃ GỠ — Cơ Cấu Tổ Chức v2 viết lại
// hoàn toàn theo cây có versioning, xem routes/orgChart.js + lib/orgChart.js; sửa "quản lý trực tiếp"
// giờ làm gián tiếp qua việc sửa CÂY rồi "Áp dụng phiên bản", không còn picker/Excel-import chọn tay
// từng người nữa. lib/orgChartImport.js cũng đã xoá theo — không còn nơi nào dùng.)
const express = require('express');
const multer = require('multer');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { buildGenericWorkbook, buildMultiSheetWorkbook, parseUsersImportXlsx, parseGenericSingleColumnXlsx } = require('../lib/adminExport');
const { parseGenericMultiSheetMatrixXlsx } = require('../lib/permMatrixExcel');
const { buildPasswordResetTemplateWorkbook, parsePasswordResetImportBuffer, applyPasswordResets } = require('../lib/userPasswordResetImport');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { insertSystemLog } = require('../lib/systemLogStore');
const { verifyFileSignature } = require('../lib/fileSignature');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword);
// Rà soát bảo mật trước golive (9/2026, mức Trung bình) — cùng lý do reportsRateLimiter (routes/reports.js):
// dựng file Excel (export-xlsx tới 50.000 dòng)/đọc file Excel tải lên (import-xlsx) tốn tài nguyên hơn
// hẳn CRUD thường, trước đây chỉ dựa vào giới hạn CHUNG 600 req/phút toàn /api.
const adminExportRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đang xuất/nhập dữ liệu quá nhiều, vui lòng thử lại sau ít phút.' },
  skip: (req) => req.path === '/users/password-reset-apply', // có giới hạn riêng bên dưới
  keyGenerator: (req) => req.freshUser?.username || ipKeyGenerator(req.ip)
});
router.use(adminExportRateLimiter);
// Đặt lại mật khẩu gửi từng nhóm 50 người: file 2.000 dòng cần 40 lượt.
const passwordResetLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false, message: { error: 'Bạn đặt lại mật khẩu quá nhiều lượt, vui lòng thử lại sau 5 phút' }, keyGenerator: (req) => req.freshUser?.username || ipKeyGenerator(req.ip) });

const MAX_ROWS = 50000; // chặn payload export vô lý lớn (vượt xa quy mô dữ liệu thực tế của app)

function safeFileName(name) {
  const base = String(name || 'export').replace(/\.xlsx$/i, '');
  return `${base.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 80) || 'export'}.xlsx`;
}

// POST /api/admin/export-xlsx — nhận DẠNG CŨ {fileName, sheetName, columns, rows} (1 sheet, tuyệt đại đa
// số màn "Xuất Excel" trong hệ thống) HOẶC DẠNG MỚI {fileName, sheets: [{sheetName, columns, rows}, ...]}
// (nhiều sheet, hiện chỉ Ma Trận Phân Quyền dùng — mỗi khối quyền 1 sheet, xem
// downloadPermMatrixUsers()/downloadPermMatrixGroups() ở module-admin-permgroups.js). Không đổi hành vi
// dạng cũ — chỉ thêm nhánh mới, mọi màn xuất Excel khác (VPP/Ngân Sách/Đào Tạo/Vận Hành...) không bị ảnh
// hưởng gì.
router.post('/export-xlsx', async (req, res) => {
  try {
    const { fileName, sheetName, columns, rows, sheets } = req.body || {};
    let wb;
    if (Array.isArray(sheets)) {
      if (!sheets.length) return res.status(400).json({ error: 'Thiếu danh sách sheet (sheets)' });
      let totalRows = 0;
      for (const s of sheets) {
        if (!Array.isArray(s?.columns) || !s.columns.length) return res.status(400).json({ error: `Sheet "${s?.sheetName || ''}" thiếu danh sách cột (columns)` });
        if (!Array.isArray(s?.rows)) return res.status(400).json({ error: `Sheet "${s?.sheetName || ''}" thiếu dữ liệu (rows)` });
        totalRows += s.rows.length;
      }
      if (totalRows > MAX_ROWS) return res.status(400).json({ error: `Quá nhiều dòng dữ liệu (tối đa ${MAX_ROWS})` });
      wb = buildMultiSheetWorkbook(sheets);
    } else {
      if (!Array.isArray(columns) || !columns.length) return res.status(400).json({ error: 'Thiếu danh sách cột (columns)' });
      if (!Array.isArray(rows)) return res.status(400).json({ error: 'Thiếu dữ liệu (rows)' });
      if (rows.length > MAX_ROWS) return res.status(400).json({ error: `Quá nhiều dòng dữ liệu (tối đa ${MAX_ROWS})` });
      wb = buildGenericWorkbook(sheetName, columns, rows);
    }

    const outName = safeFileName(fileName);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('POST /api/admin/export-xlsx lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file Excel' });
  }
});

const MAX_MB = parseInt(process.env.UPLOAD_MAX_MB || '20', 10);
const upload = multer({
  storage: multer.memoryStorage(), // chỉ đọc nội dung rồi trả JSON, không cần giữ lại file trên đĩa
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.xlsx$/i.test(file.originalname)) return cb(new HttpError(400, 'Chỉ chấp nhận file Excel (.xlsx)'));
    cb(null, true);
  }
});

// POST /api/admin/users/import-xlsx — chỉ Quản Trị Viên (khớp đúng việc ghi collection "users" ở
// POST /api/data/users cũng chỉ admin mới được phép — xem ADMIN_ONLY_KEYS ở routes/data.js).
router.post('/users/import-xlsx', (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được import danh sách người dùng' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/admin/users/import-xlsx');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần import' });

    try {
      const check = await verifyFileSignature(req.file.buffer, '.xlsx');
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const rows = await parseUsersImportXlsx(req.file.buffer);
      res.json({ rows });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/admin/users/import-xlsx');
    }
  });
});

// Đặt lại mật khẩu hàng loạt (lib/userPasswordResetImport.js), chỉ Quản Trị Viên:
//   GET  /users/password-reset-template      -> file mẫu
//   POST /users/password-reset-parse-import  -> đọc file, trả về xem trước, không ghi gì
//   POST /users/password-reset-apply         -> đặt lại thật (v33.81), mật khẩu tự tạo chỉ trả về một lần, không lưu và không ghi vào nhật ký
router.get('/users/password-reset-template', async (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được đặt lại mật khẩu hàng loạt' });
  }
  try {
    const wb = buildPasswordResetTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Dat_Lai_Mat_Khau.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/admin/users/password-reset-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

router.post('/users/password-reset-parse-import', (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được đặt lại mật khẩu hàng loạt' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/admin/users/password-reset-parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần import' });

    try {
      const check = await verifyFileSignature(req.file.buffer, '.xlsx');
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const [users, profiles, hrProcesses] = await Promise.all([getAppDataValue('users'), getAppDataValue('employeeProfiles'), getAllForCollection('hrProcesses')]);
      res.setHeader('Cache-Control', 'no-store'); res.json({ items: await parsePasswordResetImportBuffer(req.file.buffer, { users: users || [], profiles, hrProcesses, me: req.freshUser }) });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/admin/users/password-reset-parse-import');
    }
  });
});

router.post('/users/password-reset-apply', passwordResetLimiter, async (req, res) => {
  if (!req.freshUser.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được đặt lại mật khẩu hàng loạt' });
  try {
    const results = await applyPasswordResets(req.body?.items, req.freshUser, (fn) => withLockedAppDataValue('users', fn)), done = results.filter(r => r.ok).map(r => r.username);
    if (done.length) insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'SYSTEM', actionType: 'BULK_RESET_PASSWORD', targetObject: `${done.length} tài khoản`, description: `Đặt lại mật khẩu theo file cho ${done.length} tài khoản: ${done.join(', ')}`, status: 'SUCCESS' }).catch(e => console.error('Lỗi ghi nhật ký (đặt lại mật khẩu hàng loạt):', e.message));
    res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, results });
  } catch (err) { sendCatchError(res, err, 'POST /api/admin/users/password-reset-apply'); }
});

// POST /api/admin/catalog/import-xlsx — "registry chung" Nhập Excel cho MỌI danh mục đơn giản dạng mảng
// chuỗi phẳng ở tab "🗂️ Quản Lý Danh Mục" (Phòng Ban, Vùng Giá Áp Dụng, Loại Giấy Phép, Hãng Taxi, Lý Do
// Đánh Giá Chuyến Xe, Loại Dịch Vụ Gia Hạn CNTT, Phân Loại Tài Liệu, Loại Hợp Đồng, Chức Danh, Loại Đào
// Tạo — xem SIMPLE_CATALOG_EXCEL_CONFIG ở module-admin.js) — 10/2026, đợt chuẩn hoá theo yêu cầu người
// dùng. CHỈ đọc/trả về JSON (mảng chuỗi), KHÔNG tự ghi gì vào CSDL — client tự lọc trùng với DB.<key>
// hiện có rồi mới thật sự ghi qua syncStorage(key) (đã ADMIN_ONLY ở POST /api/data/<key>, xem
// ADMIN_ONLY_KEYS ở routes/data.js — mọi key trong SIMPLE_CATALOG_EXCEL_CONFIG đều đã có trong danh sách
// đó), cùng khuôn 2 pha "đọc trước - ghi sau" như POST /api/admin/users/import-xlsx ở trên.
router.post('/catalog/import-xlsx', (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được import danh mục' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/admin/catalog/import-xlsx');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần import' });

    try {
      const check = await verifyFileSignature(req.file.buffer, '.xlsx');
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const values = await parseGenericSingleColumnXlsx(req.file.buffer);
      res.json({ values });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/admin/catalog/import-xlsx');
    }
  });
});

// POST /api/admin/perm-matrix/import-xlsx — Ma Trận Phân Quyền (10/2026): đọc file Excel admin tải lên
// (Người Dùng hoặc Nhóm Phân Quyền, xem module-admin-permgroups.js) CHỈ đọc/trả về JSON theo header
// động, KHÔNG tự ghi gì vào CSDL — client tự đối chiếu với DB.users/DB.permGroups đã có sẵn, dựng bảng
// xem trước, rồi mới thật sự ghi qua syncStorage('users'/'permGroups') sau khi admin bấm xác nhận,
// cùng 2 pha "đọc trước - ghi sau" như POST /api/admin/users/import-xlsx ở trên. Chỉ Quản Trị Viên —
// đọc/ghi hàng loạt QUYỀN của người khác là thao tác nhạy cảm nhất trong toàn hệ thống, không mở cho
// bất kỳ quyền admin-grant nào khác (kể cả reportViewAll/nghiepVuViewAll).
//
// parseGenericMultiSheetMatrixXlsx() (thay parseGenericMatrixXlsx() sheet-đơn cũ, 10/2026) đọc HẾT mọi
// sheet trong file (mỗi khối quyền giờ 1 sheet riêng khi xuất, xem lib/permMatrixExcel.js) rồi tự GỘP lại
// thành đúng 1 object phẳng/người-nhóm — file cũ (1 sheet duy nhất) vẫn đọc đúng, không cần phân biệt.
router.post('/perm-matrix/import-xlsx', (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được import Ma Trận Phân Quyền' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/admin/perm-matrix/import-xlsx');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần import' });

    try {
      const check = await verifyFileSignature(req.file.buffer, '.xlsx');
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const rows = await parseGenericMultiSheetMatrixXlsx(req.file.buffer);
      res.json({ rows });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/admin/perm-matrix/import-xlsx');
    }
  });
});

module.exports = router;
