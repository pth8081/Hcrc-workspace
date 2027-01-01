// routes/storeCatalogImport.js — Tải mẫu Excel danh sách siêu thị + upload/đọc file đã điền, dùng cho
// panel "🏬 Quản Lý Danh Mục Siêu Thị" (import hàng loạt thay vì thêm từng dòng). Cùng khuôn
// routes/trainingRoster.js (đọc nội dung file ngay để trả về xem trước trước khi client bấm xác nhận
// thêm — client tự merge vào DB.stores rồi gọi syncStorage('stores') có sẵn, KHÔNG cần route "confirm
// add" riêng vì stores là mảng phẳng).
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { isCurrentlyAdmin } = require('../lib/adminAuth');
const { buildStoreTemplateWorkbook, parseStoreFile } = require('../lib/storeCatalogImport');
const { getAppDataValue } = require('../lib/appData');
const { verifyFileSignature } = require('../lib/fileSignature');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { fixUploadedFilename } = require('../lib/uploadFilename');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword);

// PHÁT HIỆN THIẾU ở đợt audit chuyên sâu: panel "🏬 Quản Lý Danh Mục Siêu Thị" chỉ hiện cho admin ở
// giao diện (cùng khuôn stores/jobTitles đã khoá ở ADMIN_ONLY_KEYS, xem routes/data.js), nhưng 2 route
// ở file này (tải mẫu Excel + đọc file đã điền để xem trước) lại KHÔNG gate gì thêm ngoài requireAuth —
// bất kỳ tài khoản đã đăng nhập nào cũng gọi thẳng được, dù không tự ghi được DB.stores (route xem
// trước không ghi gì, nhưng vẫn không nên mở cho non-admin vì đây là bước đầu của luồng quản trị danh
// mục, khớp gate isCurrentlyAdmin() đã dùng cho POST /api/admin/renameCatalogEntry cùng khu vực).
router.use(async (req, res, next) => {
  try {
    const allowed = await isCurrentlyAdmin(req.user.username);
    if (!allowed) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới được thao tác với Danh Mục Siêu Thị' });
    next();
  } catch (err) {
    next(err);
  }
});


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

// GET /api/stores/import-template — file mẫu Excel để admin điền tên siêu thị.
router.get('/import-template', async (req, res) => {
  try {
    const wb = await buildStoreTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Danh_Sach_Sieu_Thi.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/stores/import-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// POST /api/stores/parse-import — đọc file đã điền, đối chiếu NGAY với Danh Mục Siêu Thị hiện có để trả
// về xem trước (tên nào mới/tên nào đã trùng) — client tự merge phần "mới" vào DB.stores + áp "Loại" (nếu
// file có cột đó, xem cột "type" mỗi item) vào DB.storeTypes + áp "Mã Điểm" (11/2026, nếu file có cột đó,
// xem cột "externalCode" mỗi item) vào DB.storeExternalCodes rồi gọi
// syncStorage('stores'/'storeTypes'/'storeExternalCodes') như luồng Thêm thủ công đã có sẵn
// (saveStore()/setStoreType()/setStoreExternalCode()), không ghi gì ở route này.
router.post('/parse-import', uploadRateLimiter, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      }
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/stores/parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp danh sách siêu thị cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);

    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const parsedItems = await parseStoreFile(buffer, ext);
      const existingStores = (await getAppDataValue('stores')) || [];
      const { pick } = require('../lib/catalogSpelling'), seen = new Set(existingStores), items = []; // tên chỉ khác chữ hoa, chữ thường thì là siêu thị đã có
      for (const it of parsedItems) { const name = pick(it.name, [...seen]); items.push({ name, type: it.type, externalCode: it.externalCode, isNew: !seen.has(name) }); seen.add(name); }
      res.json({ items, fileName: req.file.originalname });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/stores/parse-import');
    } finally {
      fs.unlink(req.file.path, () => {}); // chỉ dùng để đọc 1 lần, không cần giữ lại file gốc
    }
  });
});

module.exports = router;
