// routes/uniformStockInImport.js — Nhập Kho Trung Tâm (Đồng Phục) bằng file. Mount tại /api/uniform-stock-in.
//   GET  /template -> file mẫu .xlsx liệt kê sẵn mặt hàng — size
//   POST /parse    -> {items, errors, skipped, totalRows}, chỉ đọc file, không ghi CSDL
//   POST /apply    -> {items}, ghi tất cả hoặc không ghi dòng nào
const express = require('express');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAllAppData, getAppDataValue } = require('../lib/appData');
const { getAllForCollection, insertRecordsBatch, withAppLock } = require('../lib/recordStore');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { canManageUniform } = require('../lib/uniformCentralRegistration');
const { sendCatchError } = require('../lib/errorResponse');
const { CreateError } = require('../lib/createValidation');
const { buildTemplateWorkbook, parseStockInFile, buildStockInRecords } = require('../lib/uniformStockInImport');
const { receiveUpload } = require('./objectCatalogImport');

const router = express.Router();

router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!canManageUniform(req.freshUser) || !hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Bạn không có quyền nhập kho trung tâm đồng phục' });
  }
  next();
});

router.get('/template', async (req, res) => {
  try {
    const wb = buildTemplateWorkbook(await getAppDataValue('uniformCatalog'));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Nhap_Kho_Dong_Phuc.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) { sendCatchError(res, err, 'GET /api/uniform-stock-in/template'); }
});

router.post('/parse', uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/uniform-stock-in/parse';
  const file = await receiveUpload(req, res, label);
  if (!file) return;
  // CSV gõ tay "1,000" bị tách thành 1 và 000 nên chỉ nhận file Excel.
  if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx) — vui lòng dùng nút Tải Mẫu' });
  try {
    const result = await parseStockInFile(file.buffer, file.ext, await getAppDataValue('uniformCatalog'));
    res.json({ fileName: file.originalname, ...result });
  } catch (err) { sendCatchError(res, err, label); }
});

router.post('/apply', async (req, res) => {
  try {
    const importId = String(req.body?.importId || '');
    if (!/^[\w-]{8,64}$/.test(importId)) throw new CreateError(400, 'Thiếu mã lượt nhập — vui lòng chọn lại file');
    const records = buildStockInRecords(req.body.items, importId, req.freshUser, await getAllAppData());
    // importId chống cộng kho 2 lần khi bấm lại sau lỗi mạng mà lượt trước thật ra đã ghi xong.
    const result = await withAppLock(`uniform_stock_in_import:${importId}`, async () => {
      const done = (await getAllForCollection('uniformStockIns')).filter(s => s.importId === importId);
      return done.length ? done : insertRecordsBatch('uniformStockIns', records);
    });
    res.json({ ok: true, items: result });
  } catch (err) {
    if (err instanceof CreateError) return res.status(err.status).json({ error: err.message });
    sendCatchError(res, err, 'POST /api/uniform-stock-in/apply');
  }
});

module.exports = router;
