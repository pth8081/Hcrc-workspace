// lib/kpiSignedFile.js — Bản chụp, bản quét đã ký trên giấy của phiếu KPI và bảng tổng hợp KPI (v33.96). File mang tên kky-...: lib/fileAuthz.js không mở qua /uploads,
// chỉ tải được qua route của module KPI sau khi kiểm quyền xem phiếu. File không còn nơi nào nhắc tới thì job dọn file mồ côi tự xoá (lib/recordStore.js isFileUrlStillReferenced).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), multer = require('multer');
const { HttpError } = require('./httpErrors');
const { verifyFileSignature } = require('./fileSignature');
const { fixUploadedFilename } = require('./uploadFilename');

const DIR = path.join(__dirname, '..', 'uploads'), NAME = /^\/uploads\/(kky-[a-z0-9-]+\.(?:pdf|jpe?g|png))$/, EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png']), MAX_MB = 15;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 }, fileFilter: (q, f, cb) => (EXT.has(path.extname(f.originalname).toLowerCase()) ? cb(null, true) : cb(new HttpError(400, 'Chỉ nhận file PDF hoặc ảnh JPG, PNG'))) }).single('file');
// Đọc form có hoặc không có file. → { info: { fileUrl, fileName } hoặc {}, save } ; kiểm quyền xong mới gọi save() để ghi ra đĩa.
async function receive(req, res) {
  await new Promise((ok, fail) => upload(req, res, (err) => (!err ? ok() : fail(err instanceof multer.MulterError ? new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? `File vượt quá ${MAX_MB}MB` : 'File tải lên không hợp lệ') : err)))); if (!req.file) return { info: {}, save: async () => {} };
  const fileName = fixUploadedFilename(req.file.originalname), ext = path.extname(fileName).toLowerCase(), check = await verifyFileSignature(req.file.buffer, ext); if (!check.ok) throw new HttpError(400, check.reason);
  const name = `kky-${Date.now()}-${crypto.randomBytes(16).toString('hex')}${ext}`; return { info: { fileUrl: `/uploads/${name}`, fileName }, save: async () => { await fs.promises.mkdir(DIR, { recursive: true }); await fs.promises.writeFile(path.join(DIR, name), req.file.buffer); } };
}
function send(res, signed) {
  const m = NAME.exec(signed?.fileUrl || ''); if (!m) throw new HttpError(404, 'Chưa có bản đã ký'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(signed.fileName || m[1])}`); res.sendFile(path.join(DIR, m[1]), (err) => { if (err && !res.headersSent) res.status(404).json({ error: 'Không còn file này trên máy chủ' }); });
}
// Danh sách gửi kèm file trong form: chuỗi JSON của một mảng.
function jsonOf(v) { if (v === undefined || v === '') return []; let x; try { x = JSON.parse(String(v)); } catch (err) { x = null; } if (!Array.isArray(x)) throw new HttpError(400, 'Dữ liệu trừ, cộng không hợp lệ'); return x; }
module.exports = { receive, send, jsonOf };
