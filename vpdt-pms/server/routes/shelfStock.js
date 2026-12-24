// routes/shelfStock.js — "Kiểm Soát Hàng Hóa" (Vận Hành), bổ sung sau Phase 1 MVP (11/2026): Sửa/Ngừng
// dùng Quầy Kệ + Nhập Excel Quầy Kệ + Sửa/Ngừng dùng Ngưỡng Tồn + Đối Chiếu Tồn Kho Hệ Thống (API
// BRGMART, GET /system-inventory — xem jobs/inventorySync.js). TẠO MỚI (shelfLocations/shelfRecords/
// shelfStockThresholds) vẫn đi qua POST /api/create/:module chung (lib/createValidation.js) — file này
// CHỈ có các hành động route chung không hỗ trợ: sửa 1 bản ghi theo id (withLockedRecordForCollection,
// tự đối chiếu dept NGAY TRONG LOCK — không tin dept/code bất biến từ client) + đọc/xem-trước file Excel
// Quầy Kệ. KHÔNG dùng route generic POST /api/data/:key (ghi đè NGUYÊN mảng) cho 2 collection này vì đó
// sẽ cho phép 1 user có shelfLocationManage/admin của siêu thị A ghi đè LUÔN dữ liệu của siêu thị B nếu
// gửi nguyên mảng đã chỉnh — withLockedRecordForCollection CHỈ khoá/sửa ĐÚNG 1 bản ghi theo id, an toàn
// hơn cho dữ liệu scope-theo-siêu-thị.
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { withLockedRecordForCollection, getAllForCollection, deleteRecordForCollection } = require('../lib/recordStore');
const { buildShelfLocationTemplateWorkbook, parseShelfLocationFile, resolveShelfLocationImportPreview } = require('../lib/shelfLocationImport');
const { buildShelfThresholdTemplateWorkbook, parseShelfThresholdFile } = require('../lib/shelfThresholdImport');
const {
  canManageShelfStock, canManageShelfRecords, canManageShelfRecordEdits,
  applyShelfLocationEdit, applyShelfStockThresholdEdit, applyShelfRecordEdit,
  getShelfEffectiveUserFromReq
} = require('../lib/shelfStockEdit');
const { normalizeShelfRecordPayload } = require('../lib/shelfRecordUpsert');
const { getTodaySalesByMaHang } = require('../lib/salesQuantityToday');
const { upsertShelfRecordRow } = require('../lib/shelfRecordsStore');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { verifyFileSignature } = require('../lib/fileSignature');
const { fixUploadedFilename } = require('../lib/uploadFilename');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getSystemInventoryForMaDiem, isInventoryApiConfigured, syncSystemInventory, resolveInventoryApiCreds } = require('../jobs/inventorySync');
const { syncTodaySalesQuantity, getSalesQuantitySyncNote, isFetchedToday } = require('../jobs/salesQuantitySync');
const { getCompletedDays, getDailySalesForMaDiems } = require('../lib/salesQuantityDailyStore');
const { computePriorSold, loadDailySalesByDept, splitCodes, shiftDay, localIsoDate } = require('../lib/shelfPriorSales');
const { countedAtOf } = require('../lib/shelfRecordUpsert');
const { getSalesQuantityMapForMaDiems } = require('../lib/salesQuantitySnapshotStore');
const { fetchSalesQuantityReport, SalesQuantityApiAuthError, SalesQuantityApiIncompleteError, SalesQuantityApiFilterError, MAX_FILTER_CODES, SALES_QTY_FIELDS } = require('../lib/salesQuantityApiClient');
const { assertSafeExternalUrl } = require('../lib/ssrfGuard');
const { syncStorePriceCatalog } = require('../jobs/priceSync');
const { getSnapshotForMaDiemMerged } = require('../lib/priceSnapshotStore');
const { checkPrice, PriceCheckApiAuthError, PriceCheckApiNotFoundError } = require('../lib/priceCheckApiClient');
const { parseVNDateTime } = require('../lib/recordActions');
const { aggregateSystemInventoryRowsByMaHang } = require('../lib/shelfInventoryAggregate');
const { hasModuleAccessServer, resolveShelfReportableDepts } = require('../lib/recordViewScope');
const { getSnapshotMapForMaDiems } = require('../lib/inventorySnapshotStore');
const { insertSystemLog } = require('../lib/systemLogStore');

router.use(requireAuth, blockIfMustChangePassword);

// Dùng ĐÚNG hàm đã test ở lib/shelfStockEdit.js — giữ tên cũ (canManageShelfLocations) cho các route
// GET/POST template/import ở dưới dùng chung.
const canManageShelfLocations = canManageShelfStock;

// ===================== QUẦY KỆ: sửa (name/category/active) — code + dept BẤT BIẾN sau khi tạo =====================
router.patch('/locations/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    // BƯỚC 8 (12/2026): shelfLocations đã "tốt nghiệp" bảng riêng dbo.ShelfLocations (xem
    // lib/recordStore.js DEDICATED_TABLES.shelfLocations) — LỖI ĐÃ VÁ (audit chéo trước merge phát hiện):
    // route này SÓT LẠI, vẫn gọi withLockedAppDataValue('shelfLocations', ...) cũ, khiến bản sửa chỉ ghi
    // vào dòng AppData đã mồ côi (không còn ai đọc) — quầy kệ tạo SAU khi migrate thì PATCH báo 404 ngay
    // (không có trong mảng AppData cũ), quầy kệ tạo TRƯỚC khi migrate thì PATCH "thành công" nhưng mất
    // tích (list/dup-check/delete đều đã đọc từ bảng mới). Khoá ĐÚNG 1 dòng theo id qua
    // withLockedRecordForCollection() (CÙNG khuôn lib/kiemKeShelfLocationsStore.js::editShelfLocationRow()
    // cho collection song sinh bên Kiểm Kê) — applyShelfLocationEdit() vẫn cần NGUYÊN danh sách để tự kiểm
    // trùng Mã Quầy Kệ, tải qua getAllForCollection() (CÙNG mảng đầy đủ như withLockedAppDataValue cũ
    // từng truyền, không thu hẹp theo dept — giữ ĐÚNG hành vi cũ).
    const updated = await withLockedRecordForCollection('shelfLocations', id, async (item) => {
      const allLocations = await getAllForCollection('shelfLocations');
      return applyShelfLocationEdit(item, req.body, effectiveUser, allLocations);
    });
    res.json({ item: updated });
  } catch (err) {
    sendCatchError(res, err, 'PATCH /api/shelf-stock/locations/:id');
  }
});

// DELETE /locations/:id (11/2026, theo yêu cầu người dùng: "thêm nút xóa nữa để tôi xóa hẳn đi" — khác
// hẳn "Ngừng dùng" hiện có, vốn chỉ ẩn khỏi danh sách chọn ở Ghi Nhận chứ không xoá khỏi danh mục). Xoá
// VĨNH VIỄN, KHÔNG hoàn tác (shelfLocations là collection AppData thường, chưa "tốt nghiệp" lên
// dbo.Records nên KHÔNG đi qua Thùng Rác — xem chú thích deleteRecordForCollection(), lib/recordStore.js).
// AN TOÀN với ghi nhận CŨ: shelfRecords tham chiếu quầy kệ qua shelfLocationId (số, không đụng gì khi xoá
// dòng danh mục) và đã tự CHỤP LẠI shelfLocationCode/shelfLocationName lúc ghi nhận (xem
// lib/shelfRecordUpsert.js) — lịch sử ghi nhận cũ vẫn hiện đúng mã/tên quầy kệ CŨ, chỉ riêng việc CHỌN
// quầy kệ này cho ghi nhận MỚI sẽ không còn được nữa (đúng ý "xoá hẳn" khỏi danh mục).
router.delete('/locations/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    await deleteRecordForCollection('shelfLocations', id, (item) => {
      if (!canManageShelfStock(effectiveUser)) throw new HttpError(403, 'Bạn không có quyền quản lý Danh Mục Quầy Kệ');
      if (!effectiveUser.perms?.admin && item.dept !== effectiveUser.dept) {
        throw new HttpError(403, 'Quầy kệ không thuộc siêu thị của bạn');
      }
    }, { username: req.user.username, name: req.freshUser?.name });
    res.json({ ok: true });
  } catch (err) {
    sendCatchError(res, err, 'DELETE /api/shelf-stock/locations/:id');
  }
});

// ===================== NGƯỠNG TỒN: sửa (minQuantity/recipientEmails/active) =====================
// scope/scopeValue BẤT BIẾN sau khi tạo (giống code quầy kệ) — đổi phạm vi áp dụng coi như tạo ngưỡng
// mới, tránh phải tính lại dup-check theo scope mới giữa lúc sửa.
router.patch('/thresholds/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const allUsers = (await getAppDataValue('users')) || [];
    const updated = await withLockedRecordForCollection('shelfStockThresholds', id, (item) => applyShelfStockThresholdEdit(item, req.body, effectiveUser, allUsers));
    res.json({ item: updated });
  } catch (err) {
    sendCatchError(res, err, 'PATCH /api/shelf-stock/thresholds/:id');
  }
});

// ===================== GHI NHẬN TRÊN KỆ: scan-để-cập-nhật THEO LÔ (11/2026, THIẾT KẾ LẠI theo yêu cầu
// người dùng) =====================
// Khác hẳn POST /api/create/shelfRecords (generic, LUÔN CHÈN bản ghi mới — vẫn GIỮ NGUYÊN, dùng cho hàng
// đợi đồng bộ offline dựa trên clientRecordId dedupe, xem chú thích đầu lib/shelfRecordUpsert.js): route
// này CHỈ dùng cho lượt Ghi Nhận THẬT SỰ ONLINE — cùng Quầy Kệ + Mã Hàng/Mã Vạch + Hạn Sử Dụng NGUYÊN VĂN
// với 1 dòng ĐANG theo dõi (quantity>0) thì GHI ĐÈ số lượng dòng đó (không cộng dồn); khác Hạn Sử Dụng =
// lô mới, tạo dòng mới. upsertShelfRecordRow() (lib/shelfRecordsStore.js, BƯỚC 8 12/2026 — tách khỏi
// AppData sang dbo.ShelfRecords) khoá theo (dept, shelfLocationId) qua withAppLock() rồi đọc + quyết
// định CHÈN hay SỬA trong CÙNG 1 giao dịch — không còn khoá nguyên cả collection như trước, vẫn không có
// khoảng hở giữa lúc kiểm tra trùng và lúc ghi (race 2 lượt scan gần như đồng thời vẫn chỉ 1 lượt thắng
// ghi đè, lượt kia tự xếp SAU nó).
router.post('/records/upsert', async (req, res) => {
  // Khối 0 (hasModuleAccessServer 'vanHanh') — POST /api/create/shelfRecords (route generic) ĐÃ gác chặn
  // này (xem MODULE_ACCESS_GATED_COLLECTIONS.vanHanh, lib/recordViewScope.js); route MỚI này trước đây
  // THIẾU, cho phép 1 user đã bị tắt moduleAccess.vanHanh nhưng còn giữ cờ shelfRecordCreate vẫn tạo/sửa
  // được qua đường vòng — vá cùng mức với pipeline tạo chung.
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập module Vận Hành' });
  }
  if (!canManageShelfRecords(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền ghi nhận trên kệ' });
  }
  try {
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const shelfLocations = await getAllForCollection('shelfLocations');
    const normalized = normalizeShelfRecordPayload(req.body, effectiveUser, { shelfLocations });
    const clientRecordId = req.body?.clientRecordId ? String(req.body.clientRecordId).trim().slice(0, 100) : '';
    const { item: resultItem, wasUpdate } = await upsertShelfRecordRow(normalized, effectiveUser.dept, req.freshUser, clientRecordId, await getTodaySalesByMaHang(effectiveUser.dept), req.body?.offline || null);
    res.json({ item: resultItem, wasUpdate });
  } catch (err) {
    sendCatchError(res, err, 'POST /api/shelf-stock/records/upsert');
  }
});

// ===================== GHI NHẬN TRÊN KỆ: sửa (quantity/expiryDate/note) — dùng CHUNG cho cả "✏️ Sửa" lẫn
// nút "✅ Bán Hết"/"💾 Cập Nhật" (SET THẲNG quantity, xem applyShelfRecordEdit()) =====
router.patch('/records/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập module Vận Hành' });
  }
  try {
    // Luôn đọc trước toàn bộ danh sách — applyShelfRecordEdit() cần để chặn trùng "cùng lô" khi đổi
    // expiryDate HOẶC khi "hồi sinh" 1 dòng đã về 0 lên lại dương (xem chú thích đầy đủ tại
    // lib/shelfStockEdit.js) — không thể suy ra trước ở đây dòng đang sửa có đang ở quantity 0 hay không
    // mà không khoá/đọc nó, nên đơn giản nhất và AN TOÀN nhất là luôn đọc (chi phí nhỏ, collection này
    // không lớn — đổi lại tránh bỏ sót dup-check ở đúng trường hợp hay gặp).
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const allRecords = await getAllForCollection('shelfRecords');
    const target = allRecords.find(r => r.id === id);
    const sales = target && req.body?.quantity !== undefined ? await getTodaySalesByMaHang(target.dept) : null;
    const updated = await withLockedRecordForCollection('shelfRecords', id, (item) => applyShelfRecordEdit(item, req.body, effectiveUser, allRecords, sales));
    res.json({ item: updated });
  } catch (err) {
    sendCatchError(res, err, 'PATCH /api/shelf-stock/records/:id');
  }
});

// ===================== GHI NHẬN TRÊN KỆ: xóa =====================
// shelfRecords đã "tốt nghiệp" bảng riêng dbo.ShelfRecords (BƯỚC 8, 12/2026 — xem lib/recordStore.js
// DEDICATED_TABLES.shelfRecords) — xoá ở đây tự đi qua Thùng Rác (moveDedicatedRecordToTrash, khôi phục
// được, KHÁC hành vi CŨ "xoá vĩnh viễn" hồi còn ở AppData — cải thiện, không phải lỗi) — vẫn tự ghi Nhật
// Ký Hệ Thống qua logRecordDelete() bên trong.
// canManageShelfRecordEdits() (admin/shelfLocationManage/shelfRecordCreate, 11/2026 ĐỔI QUYẾT ĐỊNH theo
// yêu cầu người dùng — xem chú thích đầy đủ tại định nghĩa hàm, lib/shelfStockEdit.js) — người chỉ có
// shelfRecordCreate giờ CŨNG xoá được, vẫn luôn giới hạn ĐÚNG siêu thị của họ (kiểm tra dept ngay dưới).
router.delete('/records/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập module Vận Hành' });
  }
  try {
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    await deleteRecordForCollection('shelfRecords', id, (item) => {
      if (!canManageShelfRecordEdits(effectiveUser)) throw new HttpError(403, 'Bạn không có quyền sửa/xóa Ghi Nhận Trên Kệ (cần quyền quản lý Quầy Kệ)');
      if (!effectiveUser.perms?.admin && item.dept !== effectiveUser.dept) {
        throw new HttpError(403, 'Ghi nhận này không thuộc siêu thị của bạn');
      }
    }, { username: req.freshUser.username, name: req.freshUser.name });
    res.json({ success: true });
  } catch (err) {
    sendCatchError(res, err, 'DELETE /api/shelf-stock/records/:id');
  }
});

// ===================== ĐỐI CHIẾU KỆ & TỒN KHO: đọc tồn kho hệ thống ĐÚNG siêu thị người gọi =====================
// Server TỰ tra maDiem theo req.freshUser.dept (qua DB.storeExternalCodes, admin cấu hình tay ở màn
// "🏬 Quản Lý Danh Mục Siêu Thị") — route này KHÔNG BAO GIỜ nhận maDiem/mã siêu thị từ query/body
// client, chặn store-spoofing cùng nguyên tắc mọi route Kiểm Soát Hàng Hóa khác. Dữ liệu đọc từ snapshot
// lưu ở dbo.AppData (jobs/inventorySync.js, tự đồng bộ nền mỗi 20 phút, v28.84 CHUYỂN TỪ CACHE RAM SANG
// CSDL để mọi tiến trình PM2 cluster đọc chung 1 nguồn).
// 11/2026 (theo yêu cầu người dùng: "vào Đối Chiếu phải tự có dữ liệu mới, không chờ job nền, không phải
// bấm Đồng Bộ Ngay"): route này TỰ kích hoạt syncSystemInventory({force:false}) — hàm đó tự quyết định có
// thật sự gọi API đối tác hay không (so sánh lastSyncAt với syncIntervalMinutes admin đã cấu hình, y hệt
// tick nền vẫn làm), nên KHÔNG làm tăng tổng số lần gọi đối tác so với trước.
// 12/2026 (theo phản hồi người dùng: "sao lâu thế, đồng bộ có lịch mà" — route BAN ĐẦU `await` lời gọi
// này, khiến request của người dùng bị TREO CHỜ nguyên lượt gọi API đối tác thật (có thể vài giây tới cả
// phút, nhiều trang) mỗi khi đúng lúc vừa tới chu kỳ, dù dữ liệu CŨ trong CSDL vẫn đọc được ngay lập tức):
// đổi sang FIRE-AND-FORGET (không `await`, chỉ `.catch()` log lỗi) — route LUÔN đọc + trả về snapshot
// ĐANG CÓ trong CSDL ngay, không chờ kết quả đồng bộ. syncSystemInventory() vẫn tự chạy nền y hệt cũ (vẫn
// giữ cơ chế "giành chỗ" chống nhiều request cùng lúc đều tự gọi đối tác — xem chú thích ở hàm đó), chỉ
// khác là KHÔNG còn chặn response của người đang chờ xem màn hình — lần mở Đối Chiếu/Tồn Kho kế tiếp mới
// thấy dữ liệu vừa đồng bộ xong, đúng bản chất "xem dữ liệu đã có sẵn trong CSDL", không phải "chờ đồng bộ
// xong rồi mới xem được".
router.get('/system-inventory', async (req, res) => {
  try {
    if (!(await isInventoryApiConfigured())) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API Tồn Kho đối tác (liên hệ quản trị hệ thống)' });
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    syncSystemInventory({ force: false }).catch((err) => {
      console.error('⛔ GET /api/shelf-stock/system-inventory: lỗi kích hoạt đồng bộ ngầm —', err.message);
    });
    const storeExternalCodes = await getAppDataValue('storeExternalCodes') || {};
    const maDiem = storeExternalCodes[effectiveUser.dept];
    if (!maDiem) {
      return res.status(404).json({ error: `Siêu thị "${effectiveUser.dept || ''}" chưa cấu hình Mã Điểm API Tồn Kho — liên hệ quản trị hệ thống để cấu hình ở Danh Mục Siêu Thị` });
    }
    const cached = await getSystemInventoryForMaDiem(maDiem);
    if (!cached) {
      return res.status(404).json({ error: 'Chưa có dữ liệu tồn kho hệ thống cho siêu thị này (có thể hệ thống vừa khởi động, hoặc Mã Điểm không khớp dữ liệu từ đối tác) — vui lòng thử lại sau vài phút' });
    }
    let rows = cached.rows;
    // CỘNG GỘP theo maHang NGAY TỪ ĐÂY, áp dụng cho MỌI nơi gọi route này (11/2026, báo cáo người dùng
    // kèm ảnh chụp thật ở "💲 Kiểm Tra Giá" + "📷 Ghi Nhận" — gõ 6 số cuối "912607" bị báo "khớp 3 mặt
    // hàng" dù cả 3 dòng trả về HOÀN TOÀN GIỐNG NHAU, chỉ vì dữ liệu thô từ API đối tác có thể trả NHIỀU
    // dòng cho CÙNG 1 mã hàng, xem lib/shelfInventoryAggregate.js). Trước đây việc gộp này CHỈ áp dụng cho
    // nhánh scope=recon (màn "📊 Đối Chiếu") — 2 nơi gọi còn lại (picker "🔎 Chọn Từ Tồn Kho Hệ Thống" +
    // gõ 6 số cuối ở Ghi Nhận/Kiểm Tra Giá, và màn Hạn Sử Dụng) nhận nguyên rows thô nên dính đúng lỗi
    // trùng dòng này. Gộp ở ĐÚNG 1 điểm trước khi rẽ theo scope để nhất quán cho mọi nơi gọi — vẫn là
    // "nguyên mảng đầy đủ" (đủ mọi mã hàng, không lọc bớt), chỉ không còn giữ nhiều dòng rời rạc của cùng
    // 1 mã hàng nữa (đúng bản chất "tồn kho hệ thống của mã hàng này" là tổng các dòng con — client vốn
    // đã tự làm việc này cho Hạn Sử Dụng qua findSystemInventoryQtyForProduct(), module-vanhanh.js).
    rows = aggregateSystemInventoryRowsByMaHang(rows);
    let totalSystemSkuCount, scannedTodayCount, scannedEverCount;
    // scope=recon (11/2026, theo yêu cầu người dùng: "chỉ đối chiếu cho những mã đã scan lên kệ, còn
    // không thì bỏ qua... siêu thị ấn cùng một lúc có thể gây treo ứng dụng") — CHỈ màn "📊 Đối Chiếu" gửi
    // query này. Tồn kho hệ thống có thể lên tới hàng chục nghìn mã/siêu thị trong khi 1 siêu thị thường
    // chỉ ghi nhận vài chục/vài trăm mã mỗi ngày -> trả nguyên mảng (như trước đây) vừa tải/render cực
    // nặng phía client vừa vô nghĩa (các mã chưa scan luôn hiện "Khớp 0-0", không giúp gì cho đối chiếu
    // thật). 2 nơi gọi còn lại (picker "🔎 Chọn Từ Tồn Kho Hệ Thống" ở Ghi Nhận, và màn Hạn Sử Dụng) vẫn
    // PHẢI nhận nguyên mảng đầy đủ — không truyền scope nên không bị lọc.
    if (req.query.scope === 'recon') {
      totalSystemSkuCount = rows.length; // rows đã gộp theo maHang ở trên -> đúng số MÃ HÀNG duy nhất
      const allShelfRecords = await getAllForCollection('shelfRecords');
      const now = new Date();
      const scannedMaHangToday = new Set();
      // scannedMaHangEver (11/2026, theo yêu cầu người dùng: "thêm cột trên kệ quá khứ... nếu chỉ hôm
      // nay sẽ không hiện kệ đã scan trước") — MỞ RỘNG tập mã hàng được trả về từ "chỉ scan hôm nay"
      // sang "đã TỪNG scan ở siêu thị này" (bất kỳ ngày nào), để các mã chỉ scan ở quá khứ (chưa scan
      // lại hôm nay) vẫn hiện thành 1 dòng cho người quản lý theo dõi/báo cáo — vẫn bị chặn ở đúng tập
      // mã THẬT SỰ đã ghi nhận (không phải nguyên tồn kho hệ thống hàng chục nghìn mã), nên không lặp
      // lại rủi ro hiệu năng mà bản vá trước đó (dòng scope=recon gốc) đã né.
      const scannedMaHangEver = new Set();
      for (const r of allShelfRecords) {
        if (!r || r.dept !== effectiveUser.dept || !r.maHang) continue;
        scannedMaHangEver.add(String(r.maHang));
        const scannedAt = parseVNDateTime(r.lastScannedAt || r.createdAt);
        if (!scannedAt) continue;
        if (scannedAt.getFullYear() === now.getFullYear() && scannedAt.getMonth() === now.getMonth() && scannedAt.getDate() === now.getDate()) {
          scannedMaHangToday.add(String(r.maHang));
        }
      }
      scannedTodayCount = scannedMaHangToday.size;
      scannedEverCount = scannedMaHangEver.size;
      // rows ĐÃ được gộp theo maHang ngay từ đầu route (xem chú thích ở trên) — chỉ cần lọc theo tập mã
      // đã scan, không cần gộp lại lần 2 nữa.
      rows = rows.filter(r => r.maHang && scannedMaHangEver.has(String(r.maHang)));
    }
    // maDiem trả kèm (11/2026, theo yêu cầu người dùng: "đối chiếu sai tôi không biết được") — để client
    // hiện rõ ĐANG đối chiếu với Mã Điểm nào ngay trên màn Đối Chiếu, người dùng tự so lại với cột "Mã
    // Điểm" ở Danh Mục Siêu Thị nếu nghi ngờ cấu hình sai — maDiem ở đây LUÔN server tự tra theo
    // req.freshUser.dept (dòng 194 ở trên), không phải giá trị client gửi lên, nên hiện ra an toàn.
    res.json({ rows, capNhatLuc: cached.capNhatLuc, fetchedAt: cached.fetchedAt, maDiem, totalSystemSkuCount, scannedTodayCount, scannedEverCount });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/system-inventory');
  }
});

// GET /system-inventory/report-all (11/2026, theo yêu cầu người dùng kèm ảnh chụp: tab "📑 Báo Cáo" khi
// xem "Tất cả siêu thị" (tổng hợp nhiều siêu thị — quyền shelfReportView{all,depts[]}/admin/
// shelfAnyStoreAccess) cột "Tồn Kho Hệ Thống" hiện "—" cho MỌI dòng KHÔNG thuộc ĐÚNG siêu thị của
// effectiveUser — route /system-inventory ở trên CHỈ tra được đúng 1 siêu thị. Route RIÊNG này trả về
// Tồn Kho Hệ Thống cho TỪNG siêu thị mà người gọi ĐƯỢC PHÉP XEM — phạm vi siêu thị tự suy ra từ quyền
// SERVER-SIDE (ĐÚNG hệt canViewShelfScopedItem(), lib/recordViewScope.js — admin/shelfAnyStoreAccess ->
// mọi siêu thị, shelfReportView.all -> mọi siêu thị, shelfReportView.depts[] -> đúng danh sách được gán,
// còn lại -> đúng siêu thị mình), KHÔNG tin bất kỳ danh sách siêu thị nào client có thể gửi lên (tránh lộ
// Tồn Kho Hệ Thống của siêu thị ngoài phạm vi được xem). getSnapshotMapForMaDiems() (lib/
// inventorySnapshotStore.js) gộp TOÀN BỘ Mã Điểm cần vào ĐÚNG 1 câu SQL WHERE IN, không phải N lượt gọi
// riêng từng siêu thị (giữ đúng tinh thần hiệu năng đã áp dụng cho scope=recon ở route trên).
router.get('/system-inventory/report-all', async (req, res) => {
  try {
    if (!(await isInventoryApiConfigured())) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API Tồn Kho đối tác (liên hệ quản trị hệ thống)' });
    }
    const user = req.freshUser;
    const stores = (await getAppDataValue('stores')) || [];
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    const allowedDepts = resolveShelfReportableDepts(user, stores);
    // 12/2026: fire-and-forget — cùng lý do + khuôn tại GET /system-inventory ở trên (không chặn response
    // chờ đồng bộ xong, LUÔN đọc snapshot đang có trong CSDL ngay).
    syncSystemInventory({ force: false }).catch((err) => {
      console.error('⛔ GET /api/shelf-stock/system-inventory/report-all: lỗi kích hoạt đồng bộ ngầm —', err.message);
    });
    // 1 siêu thị có thể có NHIỀU Mã Điểm cách nhau dấu phẩy (sáp nhập 2 chi nhánh cũ — xem
    // getSystemInventoryForMaDiem() ở jobs/inventorySync.js) — gộp hết vào 1 Set rồi tra ĐÚNG 1 lượt.
    const deptCodes = new Map(); // dept -> [maDiem,...]
    const allCodes = new Set();
    for (const dept of allowedDepts) {
      const raw = storeExternalCodes[dept];
      if (!raw) continue;
      const codes = [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))];
      if (!codes.length) continue;
      deptCodes.set(dept, codes);
      codes.forEach(c => allCodes.add(c));
    }
    const snapshotMap = allCodes.size ? await getSnapshotMapForMaDiems([...allCodes]) : {};
    const byDept = {};
    for (const [dept, codes] of deptCodes) {
      const entries = codes.map(c => snapshotMap[c]).filter(Boolean);
      if (!entries.length) continue;
      byDept[dept] = entries.length === 1 ? entries[0].rows : entries.flatMap(e => e.rows || []);
    }
    res.json({ byDept });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/system-inventory/report-all');
  }
});

// ===================== "SỐ LƯỢNG BÁN" (API BRGMART, tài liệu 12/2026) — 3 route =====================
// Dùng chung thứ tự ưu tiên/Base URL/API Key với Tồn Kho (resolveInventoryApiCreds()) — KHÔNG có màn
// cấu hình riêng. 2 route /sales-quantity + /sales-quantity/report-all đọc SNAPSHOT HÔM NAY đã đồng bộ
// sẵn (jobs/salesQuantitySync.js, mirror ĐÚNG /system-inventory + /system-inventory/report-all ở trên)
// — phục vụ "📷 Ghi Nhận"/"📅 Hạn Sử Dụng"/"🔔 Ngưỡng Tồn". Route thứ 3 (/report-range) KHÁC HẲN: gọi
// THẲNG (live) sang đối tác theo khoảng ngày client chọn — KHÔNG lưu CSDL, vì đối tác tự giữ lịch sử đầy
// đủ (không cần ta tự tích luỹ bảng ngày càng lớn) — phục vụ "📑 Báo Cáo".
router.get('/sales-quantity', async (req, res) => {
  try {
    if (!(await isInventoryApiConfigured())) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API đối tác (liên hệ quản trị hệ thống)' });
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    syncTodaySalesQuantity({ force: false }).catch((err) => {
      console.error('⛔ GET /api/shelf-stock/sales-quantity: lỗi kích hoạt đồng bộ ngầm —', err.message);
    });
    const storeExternalCodes = await getAppDataValue('storeExternalCodes') || {};
    const maDiemRaw = storeExternalCodes[effectiveUser.dept];
    if (!maDiemRaw) {
      return res.status(404).json({ error: `Siêu thị "${effectiveUser.dept || ''}" chưa cấu hình Mã Điểm API — liên hệ quản trị hệ thống để cấu hình ở Danh Mục Siêu Thị` });
    }
    // NHIỀU Mã Điểm cách nhau dấu phẩy (sáp nhập 2 chi nhánh) — mirror getSystemInventoryForMaDiem().
    const codes = [...new Set(String(maDiemRaw).split(',').map(s => s.trim()).filter(Boolean))];
    const map = codes.length ? await getSalesQuantityMapForMaDiems(codes) : {};
    // Số của hôm qua còn sót lại KHÔNG được hiện thành "Bán Hôm Nay".
    const entries = codes.map(c => map[c]).filter(e => e && isFetchedToday(e.fetchedAt));
    const note = await getSalesQuantitySyncNote({ hasData: entries.length > 0 });
    if (!entries.length) {
      return res.status(404).json({ error: `Chưa có dữ liệu số bán hôm nay cho siêu thị này (Mã Điểm ${maDiemRaw}). ${note}`.trim() });
    }
    const byMaHang = {};
    let ngay = null, fetchedAt = null;
    for (const e of entries) {
      for (const [maHang, qty] of Object.entries(e.byMaHang || {})) byMaHang[maHang] = (byMaHang[maHang] || 0) + qty;
      if (e.ngay && (!ngay || e.ngay > ngay)) ngay = e.ngay;
      if (e.fetchedAt && (!fetchedAt || e.fetchedAt > fetchedAt)) fetchedAt = e.fetchedAt;
    }
    res.json({ byMaHang, ngay, fetchedAt, maDiem: maDiemRaw, note });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/sales-quantity');
  }
});

router.get('/sales-quantity/report-all', async (req, res) => {
  try {
    if (!(await isInventoryApiConfigured())) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API đối tác (liên hệ quản trị hệ thống)' });
    }
    const user = req.freshUser;
    const stores = (await getAppDataValue('stores')) || [];
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    const allowedDepts = resolveShelfReportableDepts(user, stores);
    syncTodaySalesQuantity({ force: false }).catch((err) => {
      console.error('⛔ GET /api/shelf-stock/sales-quantity/report-all: lỗi kích hoạt đồng bộ ngầm —', err.message);
    });
    const deptCodes = new Map();
    const allCodes = new Set();
    for (const dept of allowedDepts) {
      const raw = storeExternalCodes[dept];
      if (!raw) continue;
      const codes = [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))];
      if (!codes.length) continue;
      deptCodes.set(dept, codes);
      codes.forEach(c => allCodes.add(c));
    }
    const snapshotMap = allCodes.size ? await getSalesQuantityMapForMaDiems([...allCodes]) : {};
    const byDept = {};
    const noData = [];
    let fetchedAt = null;
    for (const [dept, codes] of deptCodes) {
      const entries = codes.map(c => snapshotMap[c]).filter(e => e && isFetchedToday(e.fetchedAt));
      if (!entries.length) { noData.push(dept); continue; }
      if (entries.length < codes.length) noData.push(`${dept} (mới có ${entries.length}/${codes.length} Mã Điểm)`);
      const byMaHang = {};
      for (const e of entries) {
        for (const [maHang, qty] of Object.entries(e.byMaHang || {})) byMaHang[maHang] = (byMaHang[maHang] || 0) + qty;
        if (!fetchedAt || e.fetchedAt > fetchedAt) fetchedAt = e.fetchedAt;
      }
      byDept[dept] = byMaHang;
    }
    res.json({ byDept, fetchedAt, noData, noCode: [...allowedDepts].filter(d => !deptCodes.has(d)), note: await getSalesQuantitySyncNote({ hasData: Object.keys(byDept).length > 0 }) });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/sales-quantity/report-all');
  }
});

// GET /sales-quantity/history[?own=1] — số bán các ngày ĐÃ QUA, đọc từ CSDL. own=1: siêu thị đang thao tác; không có: mọi siêu
// thị người gọi được xem báo cáo. Client tự cộng thêm phần hôm nay. Mỗi siêu thị:
//   prior: { [id dòng]: { q: đã bán từ lúc đếm tới hết hôm qua, at: lúc đếm mà q được tính theo } }
//   s6/s29: { maHang: số bán } của 6/29 ngày trước hôm nay (chỉ mã có ghi nhận trên kệ)
// have6/have29: số ngày đã lấy được trong mỗi khoảng. Chưa chạy schema.sql/chưa lấy được ngày nào: { ready: false }.
router.get('/sales-quantity/history', async (req, res) => {
  try {
    const depts = req.query.own
      ? [(await getShelfEffectiveUserFromReq(req)).dept]
      : [...resolveShelfReportableDepts(req.freshUser, (await getAppDataValue('stores')) || [])];
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    const deptCodes = new Map(depts.map(d => [d, splitCodes(storeExternalCodes[d])]).filter(([d, c]) => d && c.length));
    const allRecords = deptCodes.size ? (await getAllForCollection('shelfRecords')).filter(r => deptCodes.has(r.dept)) : [];
    const history = deptCodes.size ? await loadDailySalesByDept(deptCodes, allRecords) : null;
    if (!history) return res.json({ ready: false, byDept: {} });
    const today = localIsoDate(new Date());
    const recent = (n) => [...history.doneDays].filter(d => d >= shiftDay(today, -n));
    const days6 = recent(6), days29 = recent(29);
    const recordsByDept = new Map();
    for (const r of allRecords) {
      if (!recordsByDept.has(r.dept)) recordsByDept.set(r.dept, []);
      recordsByDept.get(r.dept).push(r);
    }
    const byDept = {};
    for (const [dept, days] of history.byDept) {
      const records = recordsByDept.get(dept) || [];
      const codes = [...new Set(records.map(r => r.maHang).filter(Boolean).map(String))];
      const sumOf = (list) => {
        const out = {};
        for (const code of codes) {
          const sum = list.reduce((n, d) => n + (Number(days.get(d)[code]) || 0), 0);
          if (sum) out[code] = Math.round(sum * 1000) / 1000;
        }
        return out;
      };
      const byId = new Map(records.map(r => [r.id, r]));
      const prior = {};
      computePriorSold(records, days).forEach((q, id) => { if (q > 0) prior[id] = { q, at: countedAtOf(byId.get(id)) }; });
      byDept[dept] = { prior, s6: sumOf(days6), s29: sumOf(days29) };
    }
    res.json({ ready: true, have6: days6.length, have29: days29.length, byDept });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/sales-quantity/history');
  }
});

// GET /sales-quantity/report-range?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD — "📑 Báo Cáo" chọn khoảng
// ngày tuỳ ý. Gọi THẲNG (live) sang đối tác mỗi lần xem (KHÔNG cache CSDL — xem chú thích đầu khối) —
// server tự CỘNG DỒN theo (dept, maHang) trước khi trả về client, KHÔNG trả nguyên hàng chục nghìn dòng
// thô/ngày (tài liệu đối tác cảnh báo rõ khối lượng dữ liệu "mục 3"). Phạm vi siêu thị tự suy ra từ
// quyền SERVER-SIDE (resolveShelfReportableDepts(), giống /system-inventory/report-all) — KHÔNG tin
// danh sách siêu thị/Mã Điểm client gửi lên.
const SALES_QTY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Mã Điểm sai thường trực thì mỗi lượt xem đều gặp — chỉ ghi Nhật Ký Lỗi 1 lần/ngày (mỗi tiến trình).
const badStoreCodeLogged = new Map();
function logBadStoreCodeOncePerDay(key, message) {
  const today = new Date().toDateString();
  if (badStoreCodeLogged.get(key) === today) return;
  badStoreCodeLogged.set(key, today);
  console.error('⛔ /sales-quantity/report-range: kiểm tra lại Mã Điểm ở Danh Mục Siêu Thị —', message);
}
const SALES_QTY_MAX_RANGE_DAYS = 31; // giới hạn của đối tác từ bản 1.1 (22/12/2026)
router.get('/sales-quantity/report-range', async (req, res) => {
  try {
    const creds = await resolveInventoryApiCreds();
    if (!creds) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API đối tác (liên hệ quản trị hệ thống)' });
    }
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    if (!dateFrom || !SALES_QTY_DATE_RE.test(dateFrom)) return res.status(400).json({ error: 'Thiếu/sai định dạng dateFrom (YYYY-MM-DD)' });
    if (!dateTo || !SALES_QTY_DATE_RE.test(dateTo)) return res.status(400).json({ error: 'Thiếu/sai định dạng dateTo (YYYY-MM-DD)' });
    const fromMs = new Date(`${dateFrom}T00:00:00Z`).getTime();
    const toMs = new Date(`${dateTo}T00:00:00Z`).getTime();
    const isRealDate = (ms, s) => Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s; // chặn 30/02
    if (!isRealDate(fromMs, dateFrom) || !isRealDate(toMs, dateTo)) return res.status(400).json({ error: 'Ngày không hợp lệ' });
    if (toMs < fromMs) return res.status(400).json({ error: 'Đến Ngày phải sau hoặc bằng Từ Ngày' });
    const dayCount = Math.round((toMs - fromMs) / 86400000) + 1;
    if (dayCount > SALES_QTY_MAX_RANGE_DAYS) return res.status(400).json({ error: `Khoảng ngày tối đa ${SALES_QTY_MAX_RANGE_DAYS} ngày — vui lòng chọn khoảng hẹp hơn` });

    const user = req.freshUser;
    const stores = (await getAppDataValue('stores')) || [];
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    // dept (không bắt buộc): chỉ xem 1 siêu thị — CHỈ thu hẹp trong phạm vi được phép, không mở rộng.
    const onlyDept = String(req.query.dept || '').trim();
    const allowedDepts = [...resolveShelfReportableDepts(user, stores)].filter(d => !onlyDept || d === onlyDept);
    const maDiemToDept = new Map(); // maDiem -> dept (đảo ngược để gộp kết quả trả về theo dept)
    for (const dept of allowedDepts) {
      const raw = storeExternalCodes[dept];
      if (!raw) continue;
      String(raw).split(',').map(s => s.trim()).filter(Boolean).forEach(code => maDiemToDept.set(code, dept));
    }
    if (!maDiemToDept.size) return res.json({ byDept: {}, dayCount });

    if (creds.source === 'ui') await assertSafeExternalUrl(creds.baseUrl, { allowPrivateRanges: true });
    // Chỉ GIỮ dòng thuộc Mã Điểm người gọi được phép xem (chặn lộ dữ liệu siêu thị ngoài phạm vi) rồi
    // CỘNG DỒN theo (dept, maHang) — client chỉ nhận tổng, không nhận hàng chục nghìn dòng thô/ngày.
    // Lấy TỪNG NGÀY một (đối tác khuyến nghị): dữ liệu đồng bộ thêm giữa lúc đang lật trang không làm sót dòng.
    // Nhờ đối tác lọc sẵn theo Mã Điểm (API bản 1.2) để khỏi tải số bán của mọi siêu thị. Có Mã Điểm khai sai thì
    // đối tác từ chối cả lượt -> lấy như cũ (mọi siêu thị) để các siêu thị còn lại vẫn có số.
    const codes = [...maDiemToDept.keys()];
    let maDiem = codes.length <= MAX_FILTER_CODES ? codes.join(',') : undefined;
    const byDept = {};
    const addSold = (dept, maHang, qty) => { const m = (byDept[dept] ||= {}); m[maHang] = (m[maHang] || 0) + (Number(qty) || 0); };
    // Ngày đã qua có sẵn trong CSDL thì lấy luôn, chỉ hỏi đối tác ngày còn thiếu và hôm nay.
    let stored = null, storedDays = null;
    try {
      const today = localIsoDate(new Date());
      storedDays = await getCompletedDays(dateFrom, dateTo);
      if (storedDays) storedDays.delete(today);
      if (storedDays && storedDays.size) stored = await getDailySalesForMaDiems(codes, dateFrom, dateTo);
    } catch (err) {
      console.error('⛔ /sales-quantity/report-range: không đọc được số bán đã lưu, lấy trực tiếp từ BRGMART —', err.message);
    }
    for (let ms = fromMs; ms <= toMs; ms += 86400000) {
      if (res.destroyed) return; // người xem đã đóng trang — thôi gọi tiếp sang đối tác
      const day = new Date(ms).toISOString().slice(0, 10);
      if (stored && storedDays.has(day)) {
        for (const code of codes) for (const [maHang, qty] of Object.entries((stored[code] && stored[code].get(day)) || {})) addSold(maDiemToDept.get(code), maHang, qty);
        continue;
      }
      let rows;
      try {
        const fetchDay = () => fetchSalesQuantityReport({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, dateFrom: day, dateTo: day, maDiem, pageSize: 1000, fields: SALES_QTY_FIELDS });
        try {
          ({ rows } = await fetchDay());
        } catch (err) {
          if (!(err instanceof SalesQuantityApiFilterError)) throw err;
          // Lấy lại không lọc: vẫn lỗi thì nguyên nhân không phải Mã Điểm, để lỗi thật đi tiếp.
          maDiem = undefined;
          ({ rows } = await fetchDay());
          logBadStoreCodeOncePerDay(codes.join(','), err.message);
          if (codes.length === 1) return res.status(400).json({ error: `BRGMART không nhận Mã Điểm ${codes[0]} của siêu thị này. Báo quản trị kiểm tra lại ở Danh Mục Siêu Thị.` });
        }
      } catch (err) {
        if (err instanceof SalesQuantityApiAuthError) return res.status(502).json({ error: `Không gọi được API Số Lượng Bán: ${err.message}` });
        if (err instanceof SalesQuantityApiIncompleteError) {
          console.error(`⛔ /sales-quantity/report-range, ngày ${day}:`, err.message);
          return res.status(502).json({ error: `BRGMART trả về thiếu số bán ngày ${day.split('-').reverse().join('-')}. Vui lòng thử lại sau ít phút.` });
        }
        throw err;
      }
      for (const row of rows) {
        const dept = maDiemToDept.get(row && row.maDiem ? String(row.maDiem) : '');
        if (!dept) continue;
        const maHang = row && row.maHang ? String(row.maHang) : '';
        if (!maHang) continue;
        addSold(dept, maHang, row.soLuongBan);
      }
    }
    res.json({ byDept, dayCount, dateFrom, dateTo });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/sales-quantity/report-range');
  }
});

// ===================== KIỂM TRA GIÁ: tra giá 1 mã hàng ĐÚNG siêu thị người gọi, KHÔNG LƯU GÌ =====================
// Theo yêu cầu người dùng (11/2026): tab "💲 Kiểm Tra Giá" để siêu thị quét/gõ 1 mã hàng ra giá NGAY —
// khác hẳn /system-inventory ở trên (đọc snapshot đã đồng bộ sẵn), route này gọi TRỰC TIẾP API đối tác
// mỗi lần người dùng quét (lib/priceCheckApiClient.js, API "Giá bán theo mã hàng", CÙNG đối tác/CÙNG
// X-API-Key với API Tồn Kho — resolveInventoryApiCreds() dùng lại nguyên, không cần cấu hình riêng) — vì
// bản chất nghiệp vụ là tra cứu tức thời theo từng lượt quét, không phải đồng bộ hàng loạt. Kết quả
// KHÔNG được lưu vào bất kỳ đâu (không AppData, không DB, không log có giá) — chỉ trả thẳng về client rồi
// thôi, đúng yêu cầu "chỉ hiện giá và ấn quét lại hoặc hủy, ko có lưu bất kỳ giá nào".
// Server TỰ tra maDiem theo req.freshUser.dept (CÙNG cơ chế chống store-spoofing với /system-inventory ở
// trên) — route này KHÔNG BAO GIỜ nhận maDiem từ query/body client.
// Quyền: dùng chung canManageShelfRecords() (= admin || shelfRecordCreate) — giống hệt quyền "Ghi Nhận",
// vì đây cũng là thao tác tra cứu hằng ngày của nhân viên quét hàng trên kệ, không phải hành động quản lý
// (không cần quyền riêng/checkbox phân quyền mới).
// maHang/maVach (bản 1.1 tài liệu đối tác, 11/2026) — nhận ĐÚNG 1 TRONG 2 từ client (client tự quyết định
// gửi cái nào theo định dạng mã quét/gõ được — xem resolveShelfPriceCheckLookupCode()/module-vanhanh.js),
// ưu tiên maHang nếu cả 2 cùng có mặt (đúng quy tắc API đối tác công bố).
router.post('/price-check', async (req, res) => {
  try {
    if (!canManageShelfRecords(req.freshUser)) {
      throw new HttpError(403, 'Bạn không có quyền kiểm tra giá trên Kiểm Soát Hàng Hóa');
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const maHang = String(req.body?.maHang || '').trim();
    const maVach = String(req.body?.maVach || '').trim();
    if (!maHang && !maVach) throw new HttpError(400, 'Vui lòng nhập/quét Mã Hàng hoặc Mã Vạch cần kiểm tra giá');

    const creds = await resolveInventoryApiCreds();
    if (!creds) {
      return res.status(503).json({ error: 'Hệ thống chưa cấu hình kết nối API đối tác (liên hệ quản trị hệ thống)' });
    }
    const storeExternalCodes = await getAppDataValue('storeExternalCodes') || {};
    const maDiem = storeExternalCodes[effectiveUser.dept];
    if (!maDiem) {
      return res.status(404).json({ error: `Siêu thị "${effectiveUser.dept || ''}" chưa cấu hình Mã Điểm API — liên hệ quản trị hệ thống để cấu hình ở Danh Mục Siêu Thị` });
    }

    // Siêu thị gộp có nhiều Mã Điểm ("217,305") nhưng API chỉ nhận 1 mã/lần: hỏi mọi mã cùng lúc. Lấy mã có giá
    // KHUYẾN MẠI trước, không mã nào có thì lấy giá thường của mã đầu tiên có giá.
    const codes = [...new Set(String(maDiem).split(',').map(s => s.trim()).filter(Boolean))];
    const ask = (code, opts) => checkPrice({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, maHang: maHang || undefined, maVach: maHang ? undefined : (maVach || undefined), maDiem: code, ...opts });
    if (codes.length <= 1) return res.json({ ...(await ask(codes[0])), maDiem });

    // Mỗi mã chỉ thử 1 lần, tối đa 5 giây: màn hình bỏ chờ sau 8 giây.
    const answers = await Promise.allSettled(codes.map(code => ask(code, { maxAttempts: 1, timeoutMs: 5000 })));
    const found = answers.filter(a => a.status === 'fulfilled').map(a => a.value);
    let result = found.find(p => p.coKhuyenMai) || found.find(p => p.giaThuong != null) || found[0];
    const failed = answers.findIndex(a => a.status === 'rejected' && !(a.reason instanceof PriceCheckApiNotFoundError));
    if (!result) result = await ask(codes[Math.max(failed, 0)]); // chưa có giá nào: thử lại đủ lượt, vẫn lỗi thì báo lỗi
    else if (failed >= 0 && !result.coKhuyenMai) {
      console.error(`⛔ POST /api/shelf-stock/price-check: Mã Điểm ${codes[failed]} chưa trả lời — ${answers[failed].reason.message}`);
      result = { ...result, chuaHoiDu: true }; // mã lỗi có thể đang có khuyến mại
    }
    res.json({ ...result, maDiem });
  } catch (err) {
    if (err instanceof PriceCheckApiNotFoundError) {
      return res.status(404).json({ error: err.message || 'Không tìm thấy giá cho mã hàng này tại siêu thị của bạn' });
    }
    if (err instanceof PriceCheckApiAuthError) {
      return res.status(502).json({ error: 'Hệ thống không xác thực được với API đối tác (liên hệ quản trị hệ thống kiểm tra lại API Key)' });
    }
    sendCatchError(res, err, 'POST /api/shelf-stock/price-check');
  }
});

// ===================== BẢNG GIÁ OFFLINE: đọc snapshot đã đồng bộ ngầm + tự kích hoạt đồng bộ =====================
// Theo yêu cầu người dùng (12/2026): "tự đồng bộ giá của siêu thị xuống trình duyệt người dùng khi vào
// tab Kiểm Soát/Kiểm Tra Giá, tra nhanh hơn, offline cả bảng giá, không cần hỏi gì cả". Đối tác KHÔNG có
// API bulk giá thật (chỉ tra từng mã, xem lib/priceCheckApiClient.js) — jobs/priceSync.js tự "dựng bulk
// giả" bằng cách lặp qua từng mã hàng CỦA ĐÚNG SIÊU THỊ này (tốn nhiều lượt gọi đối tác, có thể vài phút
// với siêu thị nhiều mã) nên route này KHÔNG BAO GIỜ await syncStorePriceCatalog() — trả NGAY snapshot
// đang có trong CSDL (có thể null nếu lần đầu) rồi mới kích hoạt đồng bộ ở NỀN (fire-and-forget, tự nuốt
// lỗi — lỗi đã log đủ bên trong jobs/priceSync.js). Quyền/chống store-spoofing CÙNG khuôn /price-check
// ngay trên — không cần quyền riêng.
router.get('/price-catalog', async (req, res) => {
  try {
    if (!canManageShelfRecords(req.freshUser)) {
      throw new HttpError(403, 'Bạn không có quyền xem bảng giá trên Kiểm Soát Hàng Hóa');
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const storeExternalCodes = await getAppDataValue('storeExternalCodes') || {};
    const maDiem = storeExternalCodes[effectiveUser.dept];
    if (!maDiem) {
      // Chưa cấu hình Mã Điểm — trả rỗng thay vì lỗi cứng, client tự hiểu "chưa có bảng giá offline cho
      // siêu thị này" và vẫn tra giá online bình thường như trước đây (không có gì để đồng bộ ngầm).
      return res.json({ rows: [], capNhatLuc: null, fetchedAt: null, maDiem: null });
    }
    const cached = await getSnapshotForMaDiemMerged(maDiem);
    // Fire-and-forget — KHÔNG await, không chặn response. syncStorePriceCatalog() tự quyết định có thật
    // sự cần chạy không (force:false, so lastFetchedAt với chu kỳ 1 ngày) + tự khoá chống trùng lặp.
    syncStorePriceCatalog(maDiem, { force: false }).catch((err) => {
      console.error('⛔ GET /api/shelf-stock/price-catalog: lỗi kích hoạt đồng bộ ngầm bảng giá —', err.message);
    });
    res.json({
      rows: cached?.rows || [],
      capNhatLuc: cached?.capNhatLuc || null,
      fetchedAt: cached?.fetchedAt || null,
      maDiem
    });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/price-catalog');
  }
});

// ===================== ĐỐI CHIẾU: người nhận email báo cáo lệch (dept-scoped) =====================
// shelfReconExtraRecipients (11/2026, theo yêu cầu người dùng "đối chiếu cũng sẽ đặt lịch gửi email") —
// map {dept: [username,...]} lưu qua AppData, nhưng CHỈ ĐƯỢC sửa ĐÚNG 1 khoá = dept của người gọi (dùng
// withLockedAppDataValue đọc/ghi nguyên map trong 1 transaction khoá hàng — KHÔNG đi qua route generic
// POST /api/data/:key vì route đó ghi đè NGUYÊN map, có thể xoá mất cấu hình của MỌI siêu thị khác nếu 1
// siêu thị lưu không đồng thời biết hết các siêu thị khác — xem SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE
// ở routes/data.js). Cùng mức quyền canManageShelfStock() (shelfLocationManage/admin) như Quầy Kệ/Ngưỡng
// Tồn — quyết định người nhận email là thao tác quản lý, không mở cho mọi nhân viên có shelfRecordCreate.
router.get('/recon-recipients', async (req, res) => {
  try {
    if (!canManageShelfStock(req.freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền quản lý người nhận email Đối Chiếu (cần quyền quản lý Quầy Kệ)' });
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    const map = await getAppDataValue('shelfReconExtraRecipients') || {};
    res.json({ extraRecipientUsernames: Array.isArray(map[effectiveUser.dept]) ? map[effectiveUser.dept] : [] });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/recon-recipients');
  }
});
router.put('/recon-recipients', async (req, res) => {
  try {
    if (!canManageShelfStock(req.freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền quản lý người nhận email Đối Chiếu (cần quyền quản lý Quầy Kệ)' });
    }
    const effectiveUser = await getShelfEffectiveUserFromReq(req);
    // Chỉ chấp nhận username của user ACTIVE đang thuộc ĐÚNG siêu thị người gọi (server tự tra qua
    // dbo.AppData key "users", KHÔNG tin dept client gửi kèm) — cùng khuôn Tầng 4 "tự thêm thêm" đã áp
    // dụng ở shelfStockThresholds (lib/createValidation.js).
    const rawUsernames = Array.isArray(req.body.extraRecipientUsernames) ? req.body.extraRecipientUsernames : [];
    const wantedUsernames = [...new Set(rawUsernames.map(u => String(u || '').trim()).filter(Boolean))];
    const allUsers = (await getAppDataValue('users')) || [];
    const invalidUsername = wantedUsernames.find(un => {
      const u = allUsers.find(x => x.username === un);
      return !u || u.active === false || u.dept !== effectiveUser.dept;
    });
    if (invalidUsername) {
      return res.status(400).json({ error: `Người nhận "${invalidUsername}" không hợp lệ (phải là nhân viên đang hoạt động của đúng siêu thị bạn)` });
    }
    const updated = await withLockedAppDataValue('shelfReconExtraRecipients', (current) => {
      const next = { ...(current || {}) };
      next[effectiveUser.dept] = wantedUsernames;
      return next;
    });
    res.json({ extraRecipientUsernames: updated[effectiveUser.dept] || [] });
  } catch (err) {
    sendCatchError(res, err, 'PUT /api/shelf-stock/recon-recipients');
  }
});

// ===================== ADMIN: màn "👥 Người Nhận Tự Thêm" — xem + gỡ TOÀN HỆ THỐNG (11/2026, người dùng
// phát hiện khi xem demo Đối Chiếu: "mỗi siêu thị tự thêm này thì sau này admin control của gì, muốn gỡ
// họ ra của gì nhỉ?") =====================
// GET /recon-recipients-overview — gộp CẢ 2 nguồn "tự thêm thêm" (Tầng 4 người nhận email Kiểm Soát
// Hàng Hóa): shelfReconExtraRecipients (Đối Chiếu, map {dept:[username]}) + shelfStockThresholds[].
// extraRecipientUsernames (Ngưỡng Tồn, mảng phẳng TỪNG dòng ngưỡng) — CHỈ admin xem được (khác 2 route
// recon-recipients ở trên vốn dept-scoped cho Cửa hàng trưởng tự xem/sửa ĐÚNG siêu thị mình). Mỗi dòng
// trả kèm `status` tính SỐNG (live, không lưu trong DB) từ trạng thái users HIỆN TẠI — KHÔNG dùng
// cascade tự động cho 2 trường hợp "khoá" (chưa chắc vĩnh viễn, có thể mở lại) và "chuyển siêu thị"
// (nghiệp vụ bình thường) vì 2 trường hợp đó KHÁC "đổi tên/xoá" (đã có cascade tự động riêng, xem
// cascadeUsernameChangesToShelfReconExtraRecipients() ở lib/catalogRename.js) — ở đây chỉ PHÁT HIỆN +
// để admin TỰ QUYẾT ĐỊNH có gỡ hay không.
router.get('/recon-recipients-overview', async (req, res) => {
  try {
    if (!req.freshUser.perms?.admin) {
      return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xem được màn này' });
    }
    const [reconMap, thresholds, allUsers] = await Promise.all([
      getAppDataValue('shelfReconExtraRecipients'),
      getAllForCollection('shelfStockThresholds'),
      getAppDataValue('users')
    ]);
    const usersByUsername = new Map((allUsers || []).map(u => [u.username, u]));
    const computeStatus = (username, dept) => {
      const u = usersByUsername.get(username);
      if (!u) return { status: 'MISSING', currentDept: null };
      if (u.active === false) return { status: 'INACTIVE', currentDept: u.dept || null };
      if (u.dept !== dept) return { status: 'TRANSFERRED', currentDept: u.dept || null };
      return { status: 'OK', currentDept: u.dept || null };
    };
    const rows = [];
    for (const [dept, usernames] of Object.entries(reconMap || {})) {
      for (const username of (Array.isArray(usernames) ? usernames : [])) {
        const u = usersByUsername.get(username);
        const { status, currentDept } = computeStatus(username, dept);
        rows.push({ source: 'RECON', sourceLabel: '📊 Đối Chiếu', dept, username, name: u?.name || username, status, currentDept, thresholdId: null });
      }
    }
    for (const item of (thresholds || [])) {
      const usernames = Array.isArray(item.extraRecipientUsernames) ? item.extraRecipientUsernames : [];
      if (!usernames.length) continue;
      const label = `🔔 Ngưỡng Tồn — ${item.maHang || item.maVach || item.category || `#${item.id}`}`;
      for (const username of usernames) {
        const u = usersByUsername.get(username);
        const { status, currentDept } = computeStatus(username, item.dept);
        rows.push({ source: 'THRESHOLD', sourceLabel: label, dept: item.dept, username, name: u?.name || username, status, currentDept, thresholdId: item.id });
      }
    }
    res.json({ rows });
  } catch (err) {
    sendCatchError(res, err, 'GET /api/shelf-stock/recon-recipients-overview');
  }
});
// DELETE /recon-recipients-overview — gỡ ĐÚNG 1 người khỏi ĐÚNG 1 nguồn, admin-only. CỐ Ý KHÔNG tái
// dùng PUT /recon-recipients (dept-scoped) hay PATCH /thresholds/:id (applyShelfStockThresholdEdit) ở
// trên cho hành động này — cả 2 route đó re-validate TOÀN BỘ danh sách còn lại (chặn nếu CÒN username
// khác đã khoá/sai siêu thị), nên nếu 1 dòng có SẴN từ 2 người lệch tình trạng, gỡ người A có thể bị
// chặn NHẦM chỉ vì người B còn lại trong mảng đang khoá/sai siêu thị — đúng ngược lại mục đích màn này
// (dọn dẹp dữ liệu CŨ không hợp lệ). Gỡ bớt 1 phần tử khỏi mảng KHÔNG BAO GIỜ khiến dữ liệu kém hợp lệ
// hơn nên không cần re-validate gì thêm.
router.delete('/recon-recipients-overview', async (req, res) => {
  try {
    if (!req.freshUser.perms?.admin) {
      return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới gỡ được ở màn này' });
    }
    const { source, dept, username, thresholdId } = req.body || {};
    const un = String(username || '').trim();
    if (!un) throw new HttpError(400, 'Thiếu username cần gỡ');
    if (source === 'RECON') {
      const d = String(dept || '').trim();
      if (!d) throw new HttpError(400, 'Thiếu siêu thị cần gỡ');
      await withLockedAppDataValue('shelfReconExtraRecipients', (map) => {
        const current = map && typeof map === 'object' ? map : {};
        if (!Array.isArray(current[d]) || !current[d].includes(un)) return current;
        return { ...current, [d]: current[d].filter(x => x !== un) };
      });
    } else if (source === 'THRESHOLD') {
      const id = Number(thresholdId);
      if (!Number.isFinite(id)) throw new HttpError(400, 'thresholdId không hợp lệ');
      await withLockedRecordForCollection('shelfStockThresholds', id, (item) => {
        if (!Array.isArray(item.extraRecipientUsernames) || !item.extraRecipientUsernames.includes(un)) return item;
        return { ...item, extraRecipientUsernames: item.extraRecipientUsernames.filter(x => x !== un) };
      });
    } else {
      throw new HttpError(400, 'source không hợp lệ (phải là RECON hoặc THRESHOLD)');
    }
    insertSystemLog({
      username: req.freshUser?.username, fullName: req.freshUser?.name || req.freshUser?.username, ipAddress: req.ip,
      module: 'SHELF_RECON', actionType: 'REMOVE_SHELF_DIGEST_RECIPIENT', targetObject: `${source}:${dept || thresholdId}`,
      description: `Gỡ người nhận email "${un}" khỏi ${source === 'RECON' ? `Đối Chiếu (siêu thị "${dept}")` : `Ngưỡng Tồn (dòng #${thresholdId})`}`,
      status: 'SUCCESS'
    }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (gỡ người nhận email Kiểm Soát Hàng Hóa):', e.message));
    res.json({ ok: true });
  } catch (err) {
    sendCatchError(res, err, 'DELETE /api/shelf-stock/recon-recipients-overview');
  }
});

// canPickAnyStoreUser() — ĐÚNG khuôn điều kiện client renderVanHanhShelfStoreHeader() dùng để hiện
// picker "🔑 Được Chọn Siêu Thị Bất Kỳ" (module-vanhanh.js) — người có quyền này mới được thấy/dùng cột
// "Siêu Thị" ở mẫu Nhập Excel Quầy Kệ (nhập nhiều siêu thị 1 lần, 12/2026).
function canPickAnyStoreUser(user) {
  return !!(user?.perms?.admin || user?.perms?.shelfAnyStoreAccess);
}

// ===================== QUẦY KỆ: tải mẫu Excel + đọc file đã điền để XEM TRƯỚC =====================
router.get('/locations/import-template', async (req, res) => {
  if (!canManageShelfLocations(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền quản lý Danh Mục Quầy Kệ' });
  }
  try {
    const includeStoreColumn = canPickAnyStoreUser(req.freshUser);
    let storeNames = [];
    if (includeStoreColumn) {
      const { getAppDataValueCached } = require('../lib/appData');
      storeNames = ((await getAppDataValueCached('stores')) || []).slice().sort((a, b) => String(a).localeCompare(String(b), 'vi'));
    }
    const wb = await buildShelfLocationTemplateWorkbook({ includeStoreColumn, storeNames });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Danh_Sach_Quay_Ke.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/shelf-stock/locations/import-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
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

// POST /api/shelf-stock/locations/parse-import — CHỈ đọc + trả xem trước (isNew đối chiếu ĐÚNG phạm vi
// siêu thị của người gọi — req.freshUser.dept, KHÔNG đối chiếu toàn hệ thống). Client tự lọc ra các dòng
// "mới" rồi gọi callCreateAction('shelfLocations', ...) cho TỪNG dòng (tái dùng dup-check/forceOwnDept
// đã có), không ghi gì ở route này.
router.post('/locations/parse-import', uploadRateLimiter, (req, res) => {
  if (!canManageShelfLocations(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền quản lý Danh Mục Quầy Kệ' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      }
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/shelf-stock/locations/parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp danh sách quầy kệ cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);

    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const effectiveUser = await getShelfEffectiveUserFromReq(req);
      // includeStoreColumn — CHỈ đọc cột "Siêu Thị" khi người gọi có quyền chọn siêu thị bất kỳ (xem
      // canPickAnyStoreUser() ở trên); người khác thì dù file có cột này cũng bỏ qua hẳn, mỗi dòng luôn
      // thuộc ĐÚNG effectiveUser.dept như hành vi cũ (KHÔNG đổi gì cho đa số người dùng).
      const includeStoreColumn = canPickAnyStoreUser(req.freshUser);
      const parsedItems = await parseShelfLocationFile(buffer, ext, includeStoreColumn);
      const existingLocations = await getAllForCollection('shelfLocations');
      let allStores = [];
      if (includeStoreColumn) {
        const { getAppDataValueCached } = require('../lib/appData');
        allStores = (await getAppDataValueCached('stores')) || [];
      }
      const items = resolveShelfLocationImportPreview(parsedItems, {
        includeStoreColumn, effectiveDept: effectiveUser.dept, allStores, existingLocations
      });
      res.json({ items, fileName: req.file.originalname, canPickAnyStore: includeStoreColumn });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/shelf-stock/locations/parse-import');
    } finally {
      fs.unlink(req.file.path, () => {});
    }
  });
});

// ===================== NGƯỠNG TỒN: tải mẫu Excel + đọc file đã điền để XEM TRƯỚC =====================
// SIÊU THỊ TỰ UPLOAD ngưỡng CỦA CHÍNH MÌNH (xác nhận với người dùng, KHÔNG phải màn quản trị) — cùng
// khuôn Quầy Kệ ở trên, chỉ khác forceOwnDept áp dụng đúng phạm vi "ngưỡng tồn của siêu thị người gọi".
router.get('/thresholds/import-template', async (req, res) => {
  if (!canManageShelfLocations(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền quản lý Ngưỡng Tồn Kiểm Soát Hàng Hóa' });
  }
  try {
    const wb = await buildShelfThresholdTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Nguong_Ton.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/shelf-stock/thresholds/import-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// POST /api/shelf-stock/thresholds/parse-import — CHỈ đọc + trả xem trước (isNew đối chiếu ĐÚNG phạm
// vi siêu thị của người gọi — req.freshUser.dept, so khớp CẢ 3 trường maHang/maVach/category giống hệt
// dup-check ở lib/createValidation.js). Client tự lọc ra các dòng "mới" rồi gọi
// callCreateAction('shelfStockThresholds', ...) cho TỪNG dòng, không ghi gì ở route này.
router.post('/thresholds/parse-import', uploadRateLimiter, (req, res) => {
  if (!canManageShelfLocations(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền quản lý Ngưỡng Tồn Kiểm Soát Hàng Hóa' });
  }
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      }
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/shelf-stock/thresholds/parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp danh sách ngưỡng tồn cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);

    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) return res.status(400).json({ error: check.reason });

      const effectiveUser = await getShelfEffectiveUserFromReq(req);
      const parsedItems = await parseShelfThresholdFile(buffer, ext);
      const allThresholds = await getAllForCollection('shelfStockThresholds');
      const existingOwnDept = (allThresholds || []).filter(t => t.dept === effectiveUser.dept && t.active !== false);
      const existingKeys = new Set(existingOwnDept.map(t =>
        `${String(t.maHang || '').trim()}|${String(t.maVach || '').trim().toLowerCase()}|${String(t.category || '').trim().toLowerCase()}`
      ));
      const items = parsedItems.map(it => {
        const key = `${it.maHang}|${it.maVach.toLowerCase()}|${it.category.toLowerCase()}`;
        return { ...it, isNew: !existingKeys.has(key) };
      });
      res.json({ items, fileName: req.file.originalname });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/shelf-stock/thresholds/parse-import');
    } finally {
      fs.unlink(req.file.path, () => {});
    }
  });
});

module.exports = router;
