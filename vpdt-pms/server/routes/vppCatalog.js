// routes/vppCatalog.js — Upload + đọc file danh mục Văn phòng phẩm (Excel .xlsx/.xls hoặc CSV) admin
// gửi kèm lúc tạo kỳ đăng ký. Tách route riêng (không dùng chung routes/upload.js) vì cần ĐỌC NỘI DUNG
// file ngay (không chỉ lưu ra đĩa) để trả về danh mục mặt hàng có cấu trúc cho form tạo kỳ xem trước.
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { parseCatalogFile, calcItemsTotal, resolveVppDeptBudget, computeEligibleUnregisteredUsers, fillMissingPrices } = require('../lib/vppCatalog');
// scopeAllows() (12/2026, "đăng ký hộ phòng ban khác") — TÁI DÙNG đúng hàm gác quyền
// {all,depts[]}/own-dept đã dùng cho CREATE_MODULE_CONFIGS.vppRegistrations (lib/createValidation.js),
// không tự viết lại logic y hệt ở đây — xem GET /dept-budget-status bên dưới.
const { scopeAllows } = require('../lib/createValidation');
const { getAppDataValue } = require('../lib/appData');
const { buildSummaryWorkbook, buildByDeptWorkbook, buildCatalogTemplateWorkbook, buildCatalogWorkbook } = require('../lib/vppExport');
const { getAllForCollection } = require('../lib/recordStore');
const { verifyFileSignature } = require('../lib/fileSignature');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { recordUploadedFile } = require('../lib/uploadedFiles');
const { fixUploadedFilename } = require('../lib/uploadFilename');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword);


const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const MAX_MB = parseInt(process.env.UPLOAD_MAX_MB || '20', 10);
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXT = new Set(['.xlsx', '.xls', '.csv']);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '';
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return cb(new HttpError(400, `Chỉ chấp nhận file Excel (.xlsx/.xls) hoặc CSV, không hỗ trợ: ${ext || '(không rõ)'}`));
    }
    cb(null, true);
  }
});

// POST /api/vpp/parse-catalog — chỉ người có quyền vppManage (hoặc admin) mới gọi được, vì đây LÀ hành
// động "tạo kỳ đăng ký" (khớp đúng yêu cầu nghiệp vụ: chỉ người được phân quyền mới tạo kỳ đăng ký).
router.post('/parse-catalog', uploadRateLimiter, (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được tạo kỳ đăng ký' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      }
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/vpp/parse-catalog');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp danh mục cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);

    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: check.reason });
      }
      const items = await parseCatalogFile(buffer, ext);
      const fileUrl = `/uploads/${req.file.filename}`;
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao — "giả mạo quyền sở hữu file"): route này
      // (khác routes/upload.js chung) trước đây KHÔNG ghi nhận chủ sở hữu vào dbo.UploadedFiles dù file
      // vẫn được LƯU THẬT trên đĩa và fileUrl trả về được client gắn vào vppPeriods.catalogFileUrl khi
      // tạo kỳ đăng ký — assertPayloadFileUrlsOwnedByUser() (routes/create.js) coi file "không có trong
      // bảng" là "không rõ chủ, cho qua", nên bất kỳ ai biết fileUrl danh mục VPP của người khác đều gắn
      // được vào kỳ đăng ký của chính mình mà không bị chặn. Ghi nhận ngay tại đây, cùng khuôn
      // routes/upload.js.
      try {
        await recordUploadedFile(fileUrl, req.freshUser.username);
      } catch (e) {
        console.error('⛔ Không ghi được UploadedFiles cho', fileUrl, ':', e.message);
      }
      res.json({
        items,
        fileUrl,
        fileName: req.file.originalname,
        fileType: req.file.mimetype,
        size: req.file.size
      });
    } catch (parseErr) {
      fs.unlink(req.file.path, () => {}); // đọc lỗi -> xoá luôn file rác vừa lưu, không giữ lại bản không dùng được
      sendCatchError(res, parseErr, 'POST /api/vpp/parse-catalog');
    }
  });
});

// GET /api/vpp/catalog-template — file mẫu rỗng (1 dòng ví dụ) đúng cột parse-catalog nhận diện được,
// để bộ phận hành chính tải về điền rồi gửi lại admin tạo kỳ đăng ký — cùng quyền với /parse-catalog
// (đây cũng là 1 bước của luồng "tạo kỳ đăng ký").
router.get('/catalog-template', (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được tải file mẫu' });
  }
  try {
    const wb = buildCatalogTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="VPP_Mau_Danh_Muc_Mat_Hang.xlsx"');
    wb.xlsx.write(res).then(() => res.end());
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/catalog-template', 500);
  }
});

// GET /api/vpp/dept-budget-status/:periodId?dept=... — trạng thái quỹ ngân sách của 1 phòng ban cho 1 kỳ
// đăng ký, để hiển thị realtime "Ngân sách phòng còn lại" ngay trên form chọn mặt hàng (xem
// refreshVppDeptBudgetStatus() ở module-vpp.js) TRƯỚC khi gửi phê duyệt — không lộ danh sách đăng ký
// (từng người vẫn giữ riêng tư, xem canViewVppRegistration() ở lib/recordViewScope.js), chỉ trả về số
// tổng đã cộng dồn. Cho phép MỌI người đã đăng nhập gọi (không cần vppManage) vì đây là quỹ chung của
// chính phòng ban họ, cần thấy để tự cân đối lúc đăng ký — khác 2 route /export/* bên dưới (chỉ dành
// cho người quản lý VPP xem TOÀN BỘ các phòng).
//
// `?dept=` TUỲ CHỌN (12/2026, "đăng ký hộ phòng ban khác") — mặc định (không truyền, hoặc truyền đúng
// ĐÚNG phòng của chính mình) vẫn LUÔN cho qua, giữ nguyên hành vi gốc "tránh dò xem quỹ phòng khác". Chỉ
// khi truyền dept KHÁC phòng mình mới cần quyền `vppRegisterOtherDept` ({all:true} hoặc dept nằm trong
// {depts:[...]}) — ĐÚNG khuôn gác quyền ở lib/createValidation.js::scopeAllows()/vppRegistrations, để
// client xem được ngân sách phòng ĐANG CHỌN đăng ký hộ TRƯỚC khi gửi, không chỉ xem được phòng mình.
router.get('/dept-budget-status/:periodId', async (req, res) => {
  const periodId = Number(req.params.periodId);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'periodId không hợp lệ' });
  try {
    const period = await loadPeriodOr404(periodId);
    const requestedDept = typeof req.query.dept === 'string' ? req.query.dept.trim() : '';
    const dept = requestedDept || req.freshUser.dept;
    if (!scopeAllows(req.freshUser, req.freshUser.perms?.vppRegisterOtherDept || {}, dept)) {
      return res.status(403).json({ error: 'Bạn không có quyền xem ngân sách của phòng ban này' });
    }
    const { rate, headcount, totalBudget } = resolveVppDeptBudget(period, dept);
    let used = 0;
    if (totalBudget > 0) {
      const regs = await getAllForCollection('vppRegistrations');
      used = regs
        .filter(r => r.periodId === periodId && r.dept === dept && (r.status === 'PENDING' || r.status === 'APPROVED'))
        .reduce((sum, r) => sum + calcItemsTotal(fillMissingPrices(r.items, period.catalogItems)), 0);
    }
    res.json({ dept, rate, headcount, totalBudget, used, remaining: Math.max(0, totalBudget - used) });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/dept-budget-status', 500);
  }
});

// GET /api/vpp/eligible-counts (12/2026, LỖI ĐÃ VÁ — phát hiện qua agent review độc lập trước khi merge
// tính năng "Mở Lại Kỳ") — trả về {periodId: số người đủ điều kiện nhưng CHƯA đăng ký} cho MỌI kỳ, để
// client quyết định có hiện tuỳ chọn "🔓 Mở Lại Kỳ" hay không (vppComputeEligibleUnregisteredUsers() ở
// module-vpp.js). LÝ DO BẮT BUỘC PHẢI CÓ ROUTE RIÊNG (không tính thẳng ở client từ DB.users như bản đầu
// tiên): GET /api/data sanitizeUsersPermsForViewer() (lib/recordViewScope.js) XOÁ field `perms` của MỌI
// user KHÁC bản thân người xem, với bất kỳ ai KHÔNG có `perms.admin` — một người quản lý VPP CHỈ có
// `vppManage` (không có `admin`, đúng đối tượng người dùng yêu cầu tính năng này nhắm tới) sẽ có
// DB.users[].perms === undefined cho gần như toàn bộ nhân sự khác, khiến canRegisterVpp() luôn trả về
// false và đếm sai thành 0 — "Mở Lại Kỳ" không bao giờ hiện ra được cho đúng người cần dùng nó, chỉ admin
// mới thấy. Route này tính lại bằng danh sách `users` THẬT (chưa qua sanitize) ở phía server, chỉ trả về
// CON SỐ (không trả tên/chi tiết từng người) nên không lộ thêm thông tin nhạy cảm nào ngoài những gì
// admin/vppManage vốn đã được quyền thấy qua các route xuất báo cáo khác ở file này.
router.get('/eligible-counts', async (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được xem số liệu này' });
  }
  try {
    const [periods, users, registrations, excludedJobTitles] = await Promise.all([
      getAllForCollection('vppPeriods'),
      getAppDataValue('users'),
      getAllForCollection('vppRegistrations'),
      getAppDataValue('vppExcludedJobTitles')
    ]);
    const counts = {};
    for (const p of periods) {
      counts[p.id] = computeEligibleUnregisteredUsers(users, registrations, p.id, excludedJobTitles).length;
    }
    res.json({ counts });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/eligible-counts', 500);
  }
});

// Ký tự an toàn cho tên file tải xuống — loại bỏ mọi thứ ngoài chữ/số/gạch ngang/gạch dưới, tránh chèn
// ký tự lạ vào header Content-Disposition (điều khiển bởi mã kỳ do admin đặt, không hoàn toàn tin cậy).
function safeFileFragment(s) {
  return String(s || '').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'ky-dang-ky';
}

async function loadPeriodOr404(periodId) {
  const periods = await getAllForCollection('vppPeriods');
  const period = periods.find(p => p.id === periodId);
  if (!period) { const e = new Error('Không tìm thấy kỳ đăng ký'); e.status = 404; throw e; }
  return period;
}

// GET /api/vpp/export/summary/:periodId — file chi tiết từng dòng đăng ký đã duyệt trong kỳ.
router.get('/export/summary/:periodId', async (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được xuất báo cáo' });
  }
  const periodId = Number(req.params.periodId);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'periodId không hợp lệ' });
  try {
    const period = await loadPeriodOr404(periodId);
    const registrations = await getAllForCollection('vppRegistrations');
    const wb = await buildSummaryWorkbook(period, registrations);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="VPP_TongHop_${safeFileFragment(period.code)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/export', 500);
  }
});

// GET /api/vpp/export/by-dept/:periodId — ma trận mặt hàng x phòng ban, chỉ tính đăng ký đã duyệt.
router.get('/export/by-dept/:periodId', async (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được xuất báo cáo' });
  }
  const periodId = Number(req.params.periodId);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'periodId không hợp lệ' });
  try {
    const period = await loadPeriodOr404(periodId);
    const registrations = await getAllForCollection('vppRegistrations');
    const wb = await buildByDeptWorkbook(period, registrations);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="VPP_TongQuatTheoPhongBan_${safeFileFragment(period.code)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/export', 500);
  }
});

// GET /api/vpp/export/catalog/:periodId — xuất lại NGUYÊN danh mục mặt hàng đã chốt của 1 kỳ đăng ký ra
// Excel (đúng cột file mẫu ở trên, import lại được ngay) — để hành chính lấy lại làm cơ sở cho kỳ sau.
router.get('/export/catalog/:periodId', async (req, res) => {
  if (!req.freshUser.perms?.admin && !req.freshUser.perms?.vppManage) {
    return res.status(403).json({ error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được xuất danh mục' });
  }
  const periodId = Number(req.params.periodId);
  if (!Number.isFinite(periodId)) return res.status(400).json({ error: 'periodId không hợp lệ' });
  try {
    const period = await loadPeriodOr404(periodId);
    const wb = buildCatalogWorkbook(period);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="VPP_DanhMuc_${safeFileFragment(period.code)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    sendCatchError(res, err, 'GET /api/vpp/export', 500);
  }
});

module.exports = router;
