// routes/dsmartWholesalePrice.js — Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn" (12/2026, theo yêu cầu người
// dùng, trao đổi đầy đủ trong phiên làm việc) — tính năng ĐẦU TIÊN của hệ thống GHI TRỰC TIẾP vào CSDL
// BÊN NGOÀI (DSmart16 Trung Tâm, bảng CSPRICE) thay vì chỉ gọi API/đồng bộ đọc như các tích hợp DSmart
// khác (lib/dsmartApiClient.js, jobs/inventorySync.js...).
//
// MÔ HÌNH DỮ LIỆU — ĐÃ SỬA LẦN 5 (12/2026, lỗi thật production: PK_CSPRICE xác nhận qua SSMS CHỈ gồm
// (CUST_ID, SKU_ID), KHÔNG phải "lịch sử giá nhiều dòng phân biệt bởi FR_DATE/TO_DATE" như hiểu nhầm trước
// đây — xem chú thích đầy đủ tại lib/dsmartSqlClient.js). Mỗi cặp (CUST_ID, SKU_ID) CHỈ CÓ ĐÚNG 1 DÒNG trên
// CSPRICE tại một thời điểm. "Thêm Giá Mới" cho 1 cặp CHƯA có dòng là INSERT; cho 1 cặp ĐÃ có dòng là GHI
// ĐÈ tự động (insertWholesalePrice() dùng khuôn upsert chuẩn — thử UPDATE TRƯỚC, 0 dòng khớp thì mới
// INSERT — KHÔNG còn dựa vào bắt lỗi trùng khoá chính nữa, xem lib/dsmartSqlClient.js) — xem xử lý
// "wasOverwrite" ở route POST /apply bên dưới (tự đánh dấu DELETED MỌI entry mirror ACTIVE cũ cho đúng cặp
// này nếu có, khoá theo withAppLock để tránh race giữa các request đồng thời, tránh 2 entry ACTIVE cùng trỏ
// 1 dòng CSPRICE thật). "Sửa" chỉ áp dụng cho dòng CHƯA xoá (UPDATE đúng
// dòng đó theo khoá CUST_ID+SKU_ID — CSPRICE KHÔNG có cột ID tự tăng, xem chú thích đầy đủ tại
// lib/dsmartSqlClient.js). "Xoá" (tay hoặc tự động theo giờ đặt) là DELETE THẬT khỏi CSPRICE, không hoàn
// tác được qua hệ thống này. "Dùng Lại" (từ 1 dòng đã xoá) là INSERT dòng MỚI — nếu lúc này đã có dòng khác
// (hiếm, ai đó tạo lại ngoài hệ thống) thì cũng tự ghi đè theo đúng cơ chế trên, không báo lỗi.
//
// PHẠM VI QUẢN LÝ (người dùng xác nhận rõ): CHỈ dữ liệu TỰ NỘP qua chính tính năng này (bảng mirror nội
// bộ dbo.DsmartWholesalePriceEntries) — KHÔNG quét/hiển thị dữ liệu có sẵn trong CSPRICE từ trước.
//
// QUYỀN: itSupportPriceWriteDsmart (hoặc admin) cho MỌI thao tác đọc/ghi dữ liệu giá; RIÊNG màn Cấu Hình
// Kết Nối (chứa thông tin hạ tầng + mật khẩu) CHỈ admin — cùng mức nhạy cảm inventoryApiConfig.
const express = require('express');
const multer = require('multer');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const {
  getSanitizedConfig, saveConfig, getAutoDeleteConfig, saveAutoDeleteConfig, getAutoApplyConfig, saveAutoApplyConfig,
  getRawConfig, decryptSecret, getExternalApiConfig, savePriceOperationMode, saveExternalApiConfig
} = require('../lib/dsmartPriceConfigStore');
const { insertWholesalePrice, updateWholesalePrice, deleteWholesalePrice, testDsmartConnection, testSkuDefAccess, testDealerAccess, checkDealerAndSkuDef, inspectCspriceColumns, testStoreConnection, closeStorePool, preValidateCustIdsForExternalApi, DsmartConfigError } = require('../lib/dsmartSqlClient');
const { testExternalApiConnection } = require('../lib/dsmartPriceExternalApiClient');
const storeConnStore = require('../lib/dsmartStorePriceConnectionsStore');
const { parseWholesalePriceFile, buildWholesalePriceTemplateWorkbook } = require('../lib/dsmartWholesalePriceFileParser');
const { parseStoreConnectionFile, buildStoreConnectionTemplateWorkbook, buildStoreConnectionExportWorkbook } = require('../lib/dsmartStoreConnectionFileParser');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { insertSystemLog } = require('../lib/systemLogStore');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
// Email thông báo Áp Giá/Xoá Giá thành công + hàng đợi tự động thử lại fan-out siêu thị lỗi mạng
// (12/2026, theo yêu cầu người dùng — xem chú thích đầy đủ ở lib/dsmartPriceNotify.js/
// lib/dsmartStoreFanOutRetryStore.js). EMAIL chỉ Áp Giá Mới (ghi THẬT, không phải nhánh tạo lịch
// SCHEDULED) + Xoá — KHÔNG tính "✏️ Sửa" (người dùng xác nhận rõ phạm vi). Riêng HÀNG ĐỢI TỰ ĐỘNG THỬ
// LẠI thì CÓ tính cả "✏️ Sửa" (dùng chung action='APPLY', xem PATCH /entries/:id bên dưới) — người dùng
// nhắc lại: "cũng như là update giá mới mất mạng vậy" — nếu không, siêu thị mất mạng đúng lúc Sửa sẽ
// giữ MÃI giá CŨ không bao giờ được đồng bộ lại.
const { notifyDsmartPriceApplyBatch, notifyDsmartPriceDeleteBatch } = require('../lib/dsmartPriceNotify');
const retryQueueStore = require('../lib/dsmartStoreFanOutRetryStore');
const { isSchedulerInstance } = require('../lib/clusterInstance');
// processDsmartPriceApplyRow() (12/2026, LẦN 8 — tách khỏi processOneRow() cũ ở route /apply để tái dùng
// cho cả hàng đợi nền mới, xem chú thích đầy đủ tại lib/dsmartPriceApplyRowProcessor.js) + store hàng đợi
// mới (lib/dsmartPriceApplyQueueStore.js) — xem chú thích đầy đủ tại sql/schema.sql ngay trên CREATE TABLE
// dbo.DsmartPriceApplyQueue.
const { processDsmartPriceApplyRow } = require('../lib/dsmartPriceApplyRowProcessor');
const { scanEntries, getEntry, findPairEntries, trackWithRetry } = require('../lib/dsmartPriceEntryStore');
const applyQueueStore = require('../lib/dsmartPriceApplyQueueStore');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword);

function canManageDsmartPrice(user) {
  return !!(user?.perms?.admin || user?.perms?.itSupportPriceWriteDsmart);
}

router.use((req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'itSupport')) {
    return res.status(403).json({ error: 'Module Hỗ Trợ IT đã bị khoá cho tài khoản của bạn — liên hệ admin nếu cần dùng lại.' });
  }
  if (!canManageDsmartPrice(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền sử dụng "Cài Đặt Giá Bán Buôn" (DSmart16 Trung Tâm).' });
  }
  next();
});

function logDsmartPrice(req, actionType, targetObject, description) {
  insertSystemLog({
    username: req.freshUser.username, fullName: req.freshUser.name,
    ipAddress: req.ip, module: 'IT_SUPPORT', actionType, targetObject, description, status: 'SUCCESS'
  }).catch(err => console.error('Ghi log Cài Đặt Giá Bán Buôn lỗi:', err.message));
}

// recordDsmartPriceApplyLog() (12/2026, "📊 Báo Cáo Cài Đặt Giá" — theo yêu cầu người dùng: thống kê số
// lần cài giá, số dòng mỗi lần, ai cài, lúc nào, theo tuần/tháng/quý/6 tháng/năm/tuỳ chọn) — ghi 1 dòng
// CÓ CẤU TRÚC (không phải text mô tả) vào collection RIÊNG dsmartPriceApplyLogs mỗi khi 1 LƯỢT "Ghi" thật
// sự hoàn tất (gộp batch đúng theo applyBatchId, cùng đúng điểm gọi logDsmartPrice('INSERT_DSMART_PRICE',
// ...) hiện có — xem finalizeApplyBatch()/flushApplyBatchAccumulator() bên dưới). KHÁC HẲN logDsmartPrice()
// (log dùng CHUNG toàn hệ thống, dbo.SystemLogs, tối đa 5000 dòng tự dọn, API đọc giới hạn 1000 dòng gần
// nhất, không lọc theo ngày ở server) — bảng riêng này KHÔNG giới hạn số dòng, có cột số liệu sẵn, lọc
// theo ngày/actor thật ở SQL qua queryDedicatedRecords() (xem routes GET /apply-stats, /apply-logs).
// Fire-and-forget (không chặn response /apply) — lỗi ghi log thống kê KHÔNG được làm hỏng việc Ghi giá đã
// thành công, chỉ log cảnh báo console (cùng tinh thần logDsmartPrice() ở trên).
// storeTotalCount/storeDoneCount (12/2026, "📊 Báo Cáo Cài Đặt Giá" — SỬA lại đúng theo yêu cầu người
// dùng: "phải là số lượng st trên tổng số st cài đặt, ko phải số dòng... tôi cài cho 35 siêu thị mà done
// hết sẽ là 35/35, nếu chỉ được 30 thì sẽ là 30/35" — đếm theo SỐ SIÊU THỊ RIÊNG BIỆT đã nhắm tới trong
// CẢ lượt "Ghi" (gộp theo applyBatchId như các cột khác), KHÔNG NHÂN lên theo số dòng giá như bản đầu
// (storeAttemptCount/storeSuccessCount cũ — đếm "lượt-siêu-thị" = dòng × siêu thị, cho ra số quá lớn/khó
// hiểu, VD 856 dòng × 34 siêu thị = 29104, không phải ý người dùng muốn). storeTotalCount = số siêu thị
// RIÊNG BIỆT đã được nhắm tới (hợp theo mọi dòng trong lượt). storeDoneCount = số siêu thị trong đó ĐÃ
// NHẬN ĐỦ MỌI dòng của lượt này (không có dòng nào lỗi/bị bỏ qua cho đúng siêu thị đó) — 1 siêu thị lỗi
// dù chỉ 1 dòng trong cả lượt vẫn tính "chưa xong" cho TOÀN lượt (còn việc dở dang chờ hàng đợi tự động
// thử lại xử lý nốt, xem retryQueueStore.enqueueFailedStores() — job nền sẽ tự chạy tới khi siêu thị đó
// xong, không cần thao tác gì thêm). Đây là ảnh chụp TẠI THỜI ĐIỂM Ghi — muốn xem trạng thái MỚI NHẤT của
// các siêu thị còn dở dang, xem màn "📡 Hàng Đợi Tự Động Thử Lại" (cập nhật liên tục, không đóng băng).
// failedRows (12/2026, "📥 Xuất File Lỗi" — theo yêu cầu người dùng, xem failedRowDetails ở POST /apply)
// — lưu NGUYÊN mảng {custId, skuId, price, frDate, toDate, error} của MỌI dòng không thành công trong
// lượt "Ghi" này, đúng khuôn cột file nhập gốc (EXPECTED_HEADERS, lib/dsmartWholesalePriceFileParser.js)
// + thêm lý do lỗi — để "📊 Báo Cáo Cài Đặt Giá" xuất lại thành 1 file Excel re-upload được NGAY, không
// cần người dùng tự dò/gõ lại. Payload là NVARCHAR(MAX) JSON tự do (sql/schema.sql), không cần đổi schema
// khi thêm field mới — các lượt Ghi TỪ TRƯỚC đợt vá này không có field này (mặc định rỗng), KHÔNG xuất
// được file lỗi cho những lượt CŨ đó (dữ liệu chi tiết chưa từng được lưu lại).
async function recordDsmartPriceApplyLog(req, { successCount, totalRows, overwriteCount, scheduledCount, sourceFileName, sourceAction, interrupted, applyBatchId, storeTotalCount, storeDoneCount, failedRows }) {
  try {
    await createForCollection('dsmartPriceApplyLogs', () => ({
      id: Date.now() + Math.floor(Math.random() * 1000),
      actor: req.freshUser.username, actorName: req.freshUser.name,
      at: new Date().toISOString(),
      totalRows, successCount, failCount: Math.max(0, totalRows - successCount),
      overwriteCount: overwriteCount || 0, scheduledCount: scheduledCount || 0,
      sourceFileName: sourceFileName || null, sourceAction, applyBatchId: applyBatchId || null,
      interrupted: !!interrupted,
      storeTotalCount: storeTotalCount || 0, storeDoneCount: storeDoneCount || 0,
      failedRows: Array.isArray(failedRows) ? failedRows : []
    }), { skipExisting: true });
  } catch (err) {
    console.error('Ghi báo cáo thống kê Cài Đặt Giá Bán Buôn lỗi:', err.message);
  }
}

// applyBatchAccumulators (12/2026, báo cáo thật người dùng — file ~2000 dòng "Ghi" báo lỗi "<html>... is
// not valid JSON" vì Nginx ngắt giữa chừng 1 lượt /apply xử lý quá nhiều dòng tuần tự) — client giờ TỰ
// CHIA 1 lần "Ghi" lớn thành nhiều lượt gọi /apply nhỏ (applyDsmartPriceUpload()/
// public/js/module-itsupport-dsmartprice.js), cùng mang 1 applyBatchId SINH RA 1 LẦN cho CẢ chuỗi. Map
// NỘI BỘ (TRONG BỘ NHỚ, KHÔNG phải dữ liệu nghiệp vụ — mất khi restart server KHÔNG sao, chỉ ảnh hưởng
// đúng 1 dòng log/email đang dở dang, KHÔNG ảnh hưởng dữ liệu CSPRICE đã ghi) tích luỹ kết quả nhiều lượt
// để chỉ ghi ĐÚNG 1 dòng Nhật Ký Hệ Thống + gửi ĐÚNG 1 email khi lượt CUỐI (isFinalBatch) hoàn tất — giữ
// nguyên đúng cam kết cũ "nhiều dòng 1 lượt Ghi = 1 email duy nhất" dù giờ tách thành nhiều lượt gọi HTTP.
const applyBatchAccumulators = new Map();
// APPLY_BATCH_ACCUMULATOR_TTL_MS: 30 phút KHÔNG HOẠT ĐỘNG (idle), KHÔNG PHẢI 30 phút TỔNG THỜI GIAN —
// LỖI ĐÃ VÁ (12/2026, cùng báo cáo thật ở MAX_SKIPS_PER_BATCH_ID phía trên, file 1812 dòng): bản ĐẦU dọn
// theo `acc.firstSeenAt` (thời điểm lượt ĐẦU TIÊN) — đúng ý "file lớn nhất (2000 dòng) vẫn xong trong 30
// phút" CHỈ khi ghi SQL trực tiếp (DIRECT_DB, rất nhanh). Ở chế độ "🌐 Theo API" (gọi tuần tự từng dòng ra
// API đối tác qua mạng, mỗi dòng có thể mất 1-2s bình thường, có dòng timeout hẳn 15s), 1 file ~1800+ dòng
// HOÀN TOÀN có thể chạy QUÁ 30 phút dù vẫn đang xử lý bình thường (không hề bị bỏ dở) — khiến accumulator
// bị xoá SẠCH GIỮA CHỪNG trước khi lượt isFinalBatch thật tới, lượt cuối đó tạo accumulator MỚI (rỗng) rồi
// chỉ ghi đúng phần CÒN LẠI sau khi bị xoá vào "Chi Tiết Từng Lượt Ghi" — không phản ánh đúng/đủ tổng số
// dòng của CẢ file, có thể trông như "không ghi vào báo cáo" nếu phần còn lại quá nhỏ để người dùng để ý.
// Đổi sang dọn theo `acc.lastTouchedAt` (lượt GẦN NHẤT, refresh ở MỌI lần touchApplyBatchAccumulator()) —
// 1 chuỗi lượt gọi vẫn đang ĐỀU ĐẶN tới (dù tổng thời gian bao lâu) sẽ KHÔNG BAO GIỜ bị xoá giữa chừng;
// chỉ chuỗi THẬT SỰ bị bỏ dở (client crash/đóng tab, không bao giờ gửi tiếp hay gửi flush) mới bị dọn sau
// đúng 30 phút KHÔNG có lượt nào tới — đúng mục đích chống rò rỉ bộ nhớ ban đầu, không đánh đổi tính đúng
// của báo cáo cho file lớn/chậm.
const APPLY_BATCH_ACCUMULATOR_TTL_MS = 30 * 60 * 1000;
function cleanupStaleApplyBatchAccumulators() {
  const cutoff = Date.now() - APPLY_BATCH_ACCUMULATOR_TTL_MS;
  for (const [id, acc] of applyBatchAccumulators) {
    if (acc.lastTouchedAt < cutoff) applyBatchAccumulators.delete(id);
  }
}
function touchApplyBatchAccumulator(applyBatchId) {
  cleanupStaleApplyBatchAccumulators();
  let acc = applyBatchAccumulators.get(applyBatchId);
  if (!acc) {
    // storeSeenIds/storeFailedIds: Set (KHÔNG phải số đếm) — PHẢI dùng Set để hợp (union) đúng theo SỐ
    // SIÊU THỊ RIÊNG BIỆT qua NHIỀU lượt gọi /apply con (client tự chia batch, applyBatchId) mà không đếm
    // trùng 1 siêu thị xuất hiện ở nhiều lượt con khác nhau — xem tallyStoreSets()/finalizeApplyBatch().
    acc = { firstSeenAt: Date.now(), lastTouchedAt: Date.now(), successCount: 0, totalRows: 0, overwriteCount: 0, scheduledCount: 0, appliedItems: [], failedRows: [], storeSeenIds: new Set(), storeFailedIds: new Set() };
    applyBatchAccumulators.set(applyBatchId, acc);
  } else {
    acc.lastTouchedAt = Date.now();
  }
  return acc;
}
// tallyStoreSets(results, seenIds, failedIds) (12/2026, "📊 Báo Cáo Cài Đặt Giá" — SỬA theo yêu cầu
// người dùng: đúng ra phải đếm theo SỐ SIÊU THỊ, không phải số dòng — xem chú thích đầy đủ tại
// recordDsmartPriceApplyLog()). Gom storeResults[] của MỌI dòng ĐÃ GHI THẬT (dòng lên lịch/lỗi không có
// storeResults, tự bị bỏ qua) trong 1 lượt /apply vào 2 Set TRUYỀN VÀO (ghi trực tiếp lên 2 Set này, không
// trả Set mới) — gọi lại nhiều lần (mỗi lượt gọi /apply con, khi client tự chia batch) trên CÙNG 2 Set sẽ
// tự HỢP đúng theo từng siêu thị, không đếm trùng dù 1 siêu thị xuất hiện ở nhiều lượt con khác nhau.
function tallyStoreSets(results, seenIds, failedIds) {
  for (const r of results) {
    if (!Array.isArray(r.storeResults)) continue;
    for (const sr of r.storeResults) {
      seenIds.add(sr.storeId);
      if (!sr.ok) failedIds.add(sr.storeId);
    }
  }
}
// flushApplyBatchAccumulator(): gọi khi client gửi lượt "flush" rỗng (rows:[], isFinalBatch:true) SAU 1
// lượt giữa chừng của chuỗi bị lỗi (client dừng vòng lặp, không bao giờ tới được lượt cuối mang
// isFinalBatch thật) — chốt log/email cho đúng phần ĐÃ GHI THÀNH CÔNG trước đó, tránh mất trắng audit
// log/thông báo dù dữ liệu CSPRICE của các lượt trước đã ghi đúng. KHÔNG làm gì nếu applyBatchId lạ
// (chưa từng tích luỹ gì — VD lượt đầu tiên đã lỗi ngay, chưa có gì để chốt) hoặc trùng gọi (đã bị xoá
// khỏi Map sau lần chốt trước, gọi lần 2 là no-op an toàn).
//
// applyBatchInFlightCount (review độc lập, cùng đợt — LỖI ĐÃ VÁ): bản đầu để flush CHỐT NGAY bất cứ lúc
// nào accumulator có dữ liệu — nhưng Nginx ngắt kết nối phía TRÌNH DUYỆT không hề huỷ request đang chạy
// phía SERVER (Node KHÔNG tự abort code đang xử lý chỉ vì client đã mất kết nối, trừ khi code tự kiểm tra
// req.aborted) — đúng kịch bản gốc sinh ra tính năng này: 1 lượt CUỐI (isFinalBatch thật) có dòng thật vẫn
// đang chạy DỞ DANG trên server (đang ghi CSPRICE/gọi API đối tác) trong khi CLIENT đã bỏ cuộc và gửi 1
// lượt flush thay thế — nếu flush chốt NGAY LÚC ĐÓ (đọc accumulator CHƯA có dữ liệu của lượt đang chạy
// dở), rồi lượt đang chạy dở đó sau đó MỚI xong và TỰ chốt tiếp (vì nó cũng mang isFinalBatch thật của
// chính nó) -> gửi TRÙNG 2 lần log/email, mỗi lần chỉ có 1 phần dữ liệu — ĐÚNG LOẠI LỖI mà toàn bộ tính
// năng gộp log/email này được tạo ra để fix, chỉ thu hẹp phạm vi (1 lượt 200 dòng) thay vì mất hẳn (toàn
// bộ file). Đếm số lượt THẬT (có dòng, không phải flush) ĐANG XỬ LÝ cho mỗi applyBatchId — flush CHỈ được
// chốt khi KHÔNG còn lượt nào đang chạy dở (count=0); nếu còn, flush im lặng bỏ qua (không log/email gì)
// — lượt đang chạy dở đó, khi xong, sẽ TỰ thấy accumulator ĐÃ ĐỦ (gồm cả phần trước) và tự chốt đúng 1
// lần duy nhất. Trường hợp cực hiếm "lượt đang chạy dở đó KHÔNG PHẢI lượt cuối thật" (client gửi flush
// nhầm dù vẫn còn lượt khác sắp gửi tiếp) thì KHÔNG ai chốt ngay — chấp nhận được, TTL 30 phút
// (APPLY_BATCH_ACCUMULATOR_TTL_MS) sẽ tự dọn, chỉ mất 1 dòng log/email của chuỗi đó, không mất dữ liệu
// CSPRICE (đã ghi thật ngay mỗi lượt, không phụ thuộc gì vào accumulator này).
const applyBatchInFlightCount = new Map();
async function flushApplyBatchAccumulator(req, applyBatchId, sourceFileName, sourceAction) {
  if (applyBatchInFlightCount.get(applyBatchId) > 0) return; // còn lượt THẬT đang xử lý dở -> để nó tự chốt, flush im lặng bỏ qua
  cleanupStaleApplyBatchAccumulators();
  const acc = applyBatchAccumulators.get(applyBatchId);
  if (!acc) return;
  logDsmartPrice(req, 'INSERT_DSMART_PRICE', sourceFileName || 'reuse', `Thêm giá bán buôn: ${acc.successCount}/${acc.totalRows} dòng thành công (${sourceAction})${acc.overwriteCount ? `, trong đó ${acc.overwriteCount} dòng GHI ĐÈ giá đã có` : ''}${acc.scheduledCount ? `, trong đó ${acc.scheduledCount} dòng ĐÃ LÊN LỊCH (chưa áp dụng ngay)` : ''} — DỪNG GIỮA CHỪNG do 1 lượt sau đó lỗi`);
  recordDsmartPriceApplyLog(req, {
    successCount: acc.successCount, totalRows: acc.totalRows, overwriteCount: acc.overwriteCount,
    scheduledCount: acc.scheduledCount, sourceFileName, sourceAction, interrupted: true, applyBatchId,
    storeTotalCount: acc.storeSeenIds.size, storeDoneCount: acc.storeSeenIds.size - acc.storeFailedIds.size,
    failedRows: acc.failedRows
  });
  if (acc.appliedItems.length) notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: req.freshUser.username, items: acc.appliedItems }).catch(() => {});
  applyBatchAccumulators.delete(applyBatchId);
}

// ===================== Cấu Hình Kết Nối (CHỈ admin — chứa thông tin hạ tầng + mật khẩu) =====================
router.get('/config', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xem được Cấu Hình Kết Nối' });
  try {
    res.json({ ok: true, config: await getSanitizedConfig() });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/config'); }
});

router.put('/config', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới sửa được Cấu Hình Kết Nối' });
  try {
    const { host, port, database, user, password, autoDeleteEnabled, autoDeleteHour, autoDeleteMinute } = req.body || {};
    if (!host || !database || !user) throw new HttpError(400, 'Thiếu Host/Tên CSDL/Tài khoản');
    const hour = Number(autoDeleteHour);
    const minute = Number(autoDeleteMinute);
    if (autoDeleteEnabled && (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59)) {
      throw new HttpError(400, 'Giờ/phút Tự Động Xoá không hợp lệ (giờ 0-23, phút 0-59)');
    }
    const saved = await saveConfig({
      host: String(host).trim(), port: Number(port) || 1433, database: String(database).trim(), user: String(user).trim(),
      password: password ? String(password) : null,
      autoDeleteEnabled: !!autoDeleteEnabled, autoDeleteHour: Number.isInteger(hour) ? hour : 23, autoDeleteMinute: Number.isInteger(minute) ? minute : 0
    }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE_CONFIG', 'dsmartPriceDbConfig', `Cập nhật Cấu Hình Kết Nối DSmart16 Trung Tâm (${saved.host})`);
    res.json({ ok: true, config: saved });
  } catch (err) { sendCatchError(res, err, 'PUT /api/dsmart-price/config'); }
});

// POST /config/test-connection — nút "🔌 Kiểm Tra Kết Nối" (12/2026, theo yêu cầu người dùng). Nhận
// ĐÚNG giá trị đang gõ dở trên form (CHƯA bấm Lưu) để admin kiểm tra TRƯỚC khi lưu, tránh lưu nhầm cấu
// hình sai rồi mới phát hiện lúc Thêm Giá Mới thật. Mật khẩu để trống -> dùng mật khẩu ĐÃ LƯU (cùng ngữ
// nghĩa "để trống = giữ nguyên mật khẩu cũ" như PUT /config) — nếu chưa từng lưu mật khẩu nào thì báo rõ
// lỗi, không đoán. Body rỗng hoàn toàn (không gửi gì) -> test đúng cấu hình ĐÃ LƯU hiện tại.
router.post('/config/test-connection', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được kết nối' });
  try {
    const { host, port, database, user, password } = req.body || {};
    let overrideCfg = null;
    if (host || database || user) {
      if (!host || !database || !user) throw new HttpError(400, 'Thiếu Host/Tên CSDL/Tài khoản để kiểm tra kết nối');
      let pass = password ? String(password) : null;
      if (!pass) {
        const raw = await getRawConfig();
        if (!raw?.passwordEnc) throw new HttpError(400, 'Chưa có mật khẩu đã lưu trước đó — vui lòng nhập mật khẩu để kiểm tra.');
        pass = decryptSecret(raw.passwordEnc);
      }
      overrideCfg = { host: String(host).trim(), port: Number(port) || 1433, database: String(database).trim(), user: String(user).trim(), password: pass };
    }
    const result = await testDsmartConnection(overrideCfg);
    logDsmartPrice(req, 'TEST_DSMART_PRICE_CONNECTION', 'dsmartPriceDbConfig', `Kiểm tra kết nối DSmart16 Trung Tâm thành công (${result.ms}ms)${overrideCfg ? ' — dùng giá trị đang gõ dở' : ' — dùng cấu hình đã lưu'}`);
    res.json({ ok: true, ms: result.ms });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/config/test-connection'); }
});

// POST /config/inspect-table — nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" (12/2026, LỖI THẬT PRODUCTION đã
// phát hiện qua 3 lần vá liên tiếp — xem chú thích đầy đủ ở đầu lib/dsmartSqlClient.js). Cùng khuôn
// overrideCfg như test-connection ở trên (admin xem được NGAY với giá trị đang gõ dở, không cần bấm Lưu trước) — CHỈ đọc metadata
// (INFORMATION_SCHEMA.COLUMNS + sys.identity_columns), không đụng dữ liệu thật trong CSPRICE.
router.post('/config/inspect-table', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được cấu trúc bảng' });
  try {
    const { host, port, database, user, password } = req.body || {};
    let overrideCfg = null;
    if (host || database || user) {
      if (!host || !database || !user) throw new HttpError(400, 'Thiếu Host/Tên CSDL/Tài khoản để kiểm tra cấu trúc bảng');
      let pass = password ? String(password) : null;
      if (!pass) {
        const raw = await getRawConfig();
        if (!raw?.passwordEnc) throw new HttpError(400, 'Chưa có mật khẩu đã lưu trước đó — vui lòng nhập mật khẩu để kiểm tra.');
        pass = decryptSecret(raw.passwordEnc);
      }
      overrideCfg = { host: String(host).trim(), port: Number(port) || 1433, database: String(database).trim(), user: String(user).trim(), password: pass };
    }
    const result = await inspectCspriceColumns(overrideCfg);
    logDsmartPrice(req, 'INSPECT_DSMART_CSPRICE_TABLE', 'dsmartPriceDbConfig', `Kiểm tra cấu trúc bảng CSPRICE — ${result.columns.length} cột, cột ID tự tăng: ${result.identityColumn || '(không thấy)'}`);
    res.json({ ok: true, ...result });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/config/inspect-table'); }
});

// POST /config/test-skudef-access — nút "🔍 Kiểm Tra Quyền Đọc SKU_DEF" (12/2026, LỖI THẬT PRODUCTION LẦN
// 4: người dùng gửi nguyên văn mã nguồn phần mềm áp giá CŨ (BRG_APP.sql) cho thấy CSPRICE cần tra thêm
// Đơn Vị Tính/Hệ Số Quy Đổi/Mã Thuế từ bảng dbo.SKU_DEF theo Mã Sản Phẩm — xem lookupSkuDefUnitInfo()/
// lib/dsmartSqlClient.js). Bảng SKU_DEF CÙNG CSDL DSmart16 nhưng KHÁC CSPRICE, nên cần quyền SELECT RIÊNG
// — nút này để đội IT tự xác nhận quyền đã đủ TRƯỚC khi thử ghi giá thật, cùng khuôn overrideCfg như
// test-connection/inspect-table ở trên.
router.post('/config/test-skudef-access', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được quyền đọc SKU_DEF' });
  try {
    const { host, port, database, user, password } = req.body || {};
    let overrideCfg = null;
    if (host || database || user) {
      if (!host || !database || !user) throw new HttpError(400, 'Thiếu Host/Tên CSDL/Tài khoản để kiểm tra quyền đọc SKU_DEF');
      let pass = password ? String(password) : null;
      if (!pass) {
        const raw = await getRawConfig();
        if (!raw?.passwordEnc) throw new HttpError(400, 'Chưa có mật khẩu đã lưu trước đó — vui lòng nhập mật khẩu để kiểm tra.');
        pass = decryptSecret(raw.passwordEnc);
      }
      overrideCfg = { host: String(host).trim(), port: Number(port) || 1433, database: String(database).trim(), user: String(user).trim(), password: pass };
    }
    const result = await testSkuDefAccess(overrideCfg);
    logDsmartPrice(req, 'TEST_DSMART_PRICE_SKUDEF_ACCESS', 'dsmartPriceDbConfig', `Kiểm tra quyền đọc SKU_DEF thành công (${result.ms}ms)${overrideCfg ? ' — dùng giá trị đang gõ dở' : ' — dùng cấu hình đã lưu'}`);
    res.json({ ok: true, ms: result.ms, sampleRow: result.sampleRow });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/config/test-skudef-access'); }
});

// POST /config/test-dealer-access — nút "🔍 Kiểm Tra Quyền Đọc DEALER" (12/2026, theo yêu cầu người dùng:
// "Nếu không có thì không cho nhập nữa. Bạn phải kiểm tra chứ" — insertWholesalePrice() giờ bắt buộc tra
// dbo.DEALER để CHẶN CỨNG Mã Khách B2B không hợp lệ, xem validateDealerExists()/lib/dsmartSqlClient.js).
// Cùng khuôn test-skudef-access ở trên — cần quyền SELECT RIÊNG trên DEALER (độc lập CSPRICE/SKU_DEF).
router.post('/config/test-dealer-access', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được quyền đọc DEALER' });
  try {
    const { host, port, database, user, password } = req.body || {};
    let overrideCfg = null;
    if (host || database || user) {
      if (!host || !database || !user) throw new HttpError(400, 'Thiếu Host/Tên CSDL/Tài khoản để kiểm tra quyền đọc DEALER');
      let pass = password ? String(password) : null;
      if (!pass) {
        const raw = await getRawConfig();
        if (!raw?.passwordEnc) throw new HttpError(400, 'Chưa có mật khẩu đã lưu trước đó — vui lòng nhập mật khẩu để kiểm tra.');
        pass = decryptSecret(raw.passwordEnc);
      }
      overrideCfg = { host: String(host).trim(), port: Number(port) || 1433, database: String(database).trim(), user: String(user).trim(), password: pass };
    }
    const result = await testDealerAccess(overrideCfg);
    logDsmartPrice(req, 'TEST_DSMART_PRICE_DEALER_ACCESS', 'dsmartPriceDbConfig', `Kiểm tra quyền đọc DEALER thành công (${result.ms}ms)${overrideCfg ? ' — dùng giá trị đang gõ dở' : ' — dùng cấu hình đã lưu'}`);
    res.json({ ok: true, ms: result.ms, sampleRow: result.sampleRow });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/config/test-dealer-access'); }
});

// ===================== Cấu Hình Kết Nối Siêu Thị (12/2026, FAN-OUT — theo yêu cầu người dùng "tôi muốn
// cài đặt giá đến tận máy chủ db của siêu thị... khi tôi thay đổi như xóa, sửa nó cũng truyền xuống tất
// cả các siêu thị") — CHỈ admin, cùng mức nhạy cảm Cấu Hình Kết Nối DSmart16 Trung Tâm ở trên (chứa host/
// mật khẩu hạ tầng của TỪNG siêu thị). =====================
router.get('/store-connections', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xem được Cấu Hình Kết Nối Siêu Thị' });
  try {
    res.json({ ok: true, items: await storeConnStore.listSanitized() });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/store-connections'); }
});

// GET /store-connections/options (12/2026, theo yêu cầu người dùng: ô chọn "🏬 Áp Dụng Cho Siêu Thị" ở
// "1. Thêm Giá Mới"/"↩️ Dùng Lại" CẦN danh sách siêu thị đang Enabled=1 để chọn — KHÔNG gác riêng admin
// như GET /store-connections ở trên (chỉ cần itSupportPriceWriteDsmart/admin, đã gác sẵn ở router.use()
// đầu file) vì MỌI người được áp giá đều cần chọn được siêu thị áp dụng, không chỉ admin. Trả về RẤT ÍT
// trường (chỉ id/Mã/Tên — KHÔNG có host/user/port, vốn là thông tin hạ tầng chỉ admin mới cần biết) để
// không mở rộng phạm vi lộ thông tin kết nối ngoài ý "cấu hình admin siêu thị"/"cấu hình admin HO" mà
// người dùng xác nhận chỉ CHỨA sẵn ở màn Cấu Hình (admin), không phải lộ thêm field mới cho người không
// quản trị. Siêu thị CHƯA cấu hình (không có dòng nào) hoặc đang Tắt sẽ KHÔNG xuất hiện ở đây — đúng ý
// "siêu thị nào chưa được cấu hình thì coi như không hiện trong danh sách".
router.get('/store-connections/options', async (req, res) => {
  try {
    const items = (await storeConnStore.listRaw({ onlyEnabled: true }))
      .map(s => ({ id: s.id, storeCode: s.storeCode, storeName: s.storeName }));
    res.json({ ok: true, items });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/store-connections/options'); }
});

router.post('/store-connections', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới thêm được kết nối siêu thị' });
  try {
    const { storeCode, storeName, host, port, database, user, password } = req.body || {};
    const created = await storeConnStore.createStore({
      storeCode: String(storeCode || '').trim(), storeName: String(storeName || '').trim(),
      host: String(host || '').trim(), port: Number(port) || 1433, database: String(database || '').trim(),
      user: String(user || '').trim(), password: password ? String(password) : null
    }, req.freshUser.username);
    logDsmartPrice(req, 'CREATE_DSMART_STORE_CONNECTION', created.storeCode, `Thêm kết nối siêu thị "${created.storeName}" (${created.storeCode})`);
    res.json({ ok: true, item: created });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/store-connections'); }
});

router.put('/store-connections/:id', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới sửa được kết nối siêu thị' });
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { storeCode, storeName, host, port, database, user, password, enabled } = req.body || {};
    const updated = await storeConnStore.updateStore(id, {
      storeCode: String(storeCode || '').trim(), storeName: String(storeName || '').trim(),
      host: String(host || '').trim(), port: Number(port) || 1433, database: String(database || '').trim(),
      user: String(user || '').trim(), password: password ? String(password) : null, enabled: !!enabled
    }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_STORE_CONNECTION', updated.storeCode, `Sửa kết nối siêu thị "${updated.storeName}" (${updated.storeCode})${updated.enabled ? '' : ' — ĐÃ TẮT'}`);
    res.json({ ok: true, item: updated });
  } catch (err) { sendCatchError(res, err, 'PUT /api/dsmart-price/store-connections/:id'); }
});

router.delete('/store-connections/:id', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xoá được kết nối siêu thị' });
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const existing = await storeConnStore.getRawById(id);
    await storeConnStore.deleteStore(id);
    // Đóng luôn pool kết nối đang cache (nếu có) theo đúng id này — audit chéo 12/2026 phát hiện xoá
    // kết nối trước đây không dọn storePoolCache, treo pool lơ lửng tới khi server restart.
    await closeStorePool(id);
    // Dọn luôn hàng đợi tự động thử lại (nếu có) cho đúng siêu thị vừa xoá — không còn kết nối nào để
    // thử lại nữa (12/2026, xem lib/dsmartStoreFanOutRetryStore.js).
    await retryQueueStore.removeByStoreId(id).catch(() => {});
    logDsmartPrice(req, 'DELETE_DSMART_STORE_CONNECTION', existing?.storeCode || String(id), `Xoá kết nối siêu thị "${existing?.storeName || ''}" (${existing?.storeCode || id})`);
    res.json({ ok: true });
  } catch (err) { sendCatchError(res, err, 'DELETE /api/dsmart-price/store-connections/:id'); }
});

// POST /store-connections/:id/test-connection — nút "🔌 Kiểm Tra Kết Nối" trên TỪNG dòng siêu thị. Nhận
// giá trị đang gõ dở (chưa Lưu) nếu client gửi kèm password mới; nếu để trống password thì test với mật
// khẩu ĐÃ LƯU của đúng kết nối đó (id).
router.post('/store-connections/:id/test-connection', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được kết nối siêu thị' });
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const existing = await storeConnStore.getRawById(id);
    if (!existing) throw new HttpError(404, 'Không tìm thấy kết nối siêu thị này');
    const { host, port, database, user, password } = req.body || {};
    let pass = password ? String(password) : null;
    if (!pass) {
      if (!existing.passwordEnc) throw new HttpError(400, 'Chưa có mật khẩu đã lưu — vui lòng nhập mật khẩu để kiểm tra.');
      pass = storeConnStore.decryptSecret(existing.passwordEnc);
    }
    const result = await testStoreConnection({
      host: host ? String(host).trim() : existing.host, port: port ? Number(port) : existing.port,
      database: database ? String(database).trim() : existing.database, user: user ? String(user).trim() : existing.user,
      password: pass
    });
    logDsmartPrice(req, 'TEST_DSMART_STORE_CONNECTION', existing.storeCode, `Kiểm tra kết nối siêu thị "${existing.storeName}" (${existing.storeCode}) thành công (${result.ms}ms)`);
    res.json({ ok: true, ms: result.ms });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/store-connections/:id/test-connection'); }
});

// GET /connections/status (12/2026, theo yêu cầu người dùng: "theo dõi việc kết nối đến các máy siêu thị
// và máy HO... để tôi mở ra tôi xem trạng thái đang kết nối hoặc không kết nối") — kiểm tra kết nối THẬT
// tới DSmart16 Trung Tâm + TỪNG siêu thị đã cấu hình (song song, không giới hạn lô như fan-out ghi dữ
// liệu — đây chỉ là 1 câu SELECT 1 nhẹ/siêu thị, không phải thao tác ghi) NGAY khi được gọi — KHÔNG lưu
// cache, luôn kiểm tra MỚI mỗi lần mở màn này, đúng ý "mở ra xem trạng thái hiện tại". CHỈ admin — cùng
// mức nhạy cảm "🏬 Kết Nối Siêu Thị"/"⚙️ Cấu Hình Kết Nối" (hiện đủ Host/Tên CSDL của từng siêu thị, dù
// không lộ mật khẩu).
router.get('/connections/status', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xem được trạng thái kết nối' });
  try {
    const hoPromise = (async () => {
      try {
        const result = await testDsmartConnection();
        return { ok: true, ms: result.ms, error: null };
      } catch (err) {
        return { ok: false, ms: null, error: err.message || 'Lỗi không xác định' };
      }
    })();

    // LỖI THẬT đã vá (12/2026, người dùng báo lỗi thật — log server cho thấy bảng
    // dbo.DsmartStorePriceConnections chưa tồn tại trên CSDL production, do chưa chạy schema.sql của đợt
    // tính năng Fan-Out): TRƯỚC ĐÂY lỗi đọc danh sách siêu thị (storeConnStore.listRaw()) làm SẬP LUÔN cả
    // phần HO — dù HO vẫn kết nối tốt, người dùng vẫn thấy TRỐNG TRƠN cả bảng (kể cả dòng HO) vì toàn bộ
    // route coi là 1 khối, lỗi 1 phần làm hỏng phần còn lại. Vá: tách riêng — lỗi đọc danh sách siêu thị
    // CHỈ làm rỗng mảng `stores` kèm `storesError` mô tả rõ, KHÔNG còn kéo theo cả HO.
    const storesPromise = (async () => {
      try {
        const stores = await storeConnStore.listRaw();
        const results = await Promise.all(stores.map(async (s) => {
          const base = { id: s.id, storeCode: s.storeCode, storeName: s.storeName, host: s.host, port: s.port, database: s.database };
          if (!s.enabled) return { ...base, disabled: true, ok: null, ms: null, error: null };
          if (!s.passwordEnc) return { ...base, disabled: false, ok: false, ms: null, error: 'Chưa có mật khẩu đã lưu' };
          try {
            const password = storeConnStore.decryptSecret(s.passwordEnc);
            const result = await testStoreConnection({ host: s.host, port: s.port, database: s.database, user: s.user, password });
            return { ...base, disabled: false, ok: true, ms: result.ms, error: null };
          } catch (err) {
            return { ...base, disabled: false, ok: false, ms: null, error: err.message || 'Lỗi không xác định' };
          }
        }));
        return { stores: results, storesError: null };
      } catch (err) {
        return { stores: [], storesError: err.message || 'Lỗi không xác định' };
      }
    })();

    const [ho, { stores, storesError }] = await Promise.all([hoPromise, storesPromise]);
    res.json({ ok: true, ho, stores, storesError, checkedAt: new Date().toISOString() });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/connections/status'); }
});

// GET /retry-queue (12/2026, theo yêu cầu người dùng — "đang ko ghi nhận khi up file apply cho nhiều ST
// mà một vài ST lỗi do mất mạng, job nền tự chạy bao lâu?"): hệ thống VẪN GHI NHẬN đúng vào
// dbo.DsmartStoreFanOutRetryQueue ngay khi 1 siêu thị lỗi lúc Áp Giá (xem enqueueFailedStores() gọi ở
// MỌI route Áp Giá/Sửa/Xoá + 2 job tự động), và jobs/dsmartRetryStoreFanOutQueue.js đã tự thử lại mỗi 10
// phút (server.js) — nhưng TRƯỚC ĐÂY không có màn hình nào cho admin TỰ XEM hàng đợi này đang có gì, nên
// dù ghi nhận đúng vẫn không có cách nào tự kiểm tra/tin tưởng được.
//
// itSupportPriceViewRetryQueue (MỚI, 12/2026, theo yêu cầu người dùng: "thêm phân quyền xem hàng đợi để
// IT có thể biết được") — quyền RIÊNG, CHỈ XEM route này, tách khỏi admin để IT tự theo dõi tiến độ đồng
// bộ xuống siêu thị mà KHÔNG cần cấp quyền admin đầy đủ. Dữ liệu route này trả về (Mã Khách B2B/Mã Sản
// Phẩm/giá đang chờ đồng bộ) không nhạy cảm hơn những gì 1 người có itSupportPriceWriteDsmart đã thấy
// được ở "2. Quản Lý"/"3. Lịch Sử Thao Tác" của CHÍNH module này — KHÁC HẲN "🏬 Kết Nối Siêu Thị"/"🔌 Giám
// Sát Kết Nối" (vẫn giữ nguyên CHỈ admin — chứa thông tin hạ tầng/mật khẩu).
router.get('/retry-queue', async (req, res) => {
  if (!req.freshUser?.perms?.admin && !req.freshUser?.perms?.itSupportPriceViewRetryQueue) {
    return res.status(403).json({ error: 'Bạn không có quyền xem hàng đợi tự động thử lại' });
  }
  try {
    const items = await retryQueueStore.listAll();
    res.json({ items });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/retry-queue'); }
});

// ===================== Nhập hàng loạt kết nối siêu thị qua file Excel (12/2026, theo yêu cầu người
// dùng: "vì nó sẽ có rất nhiều siêu thị thì cho phép tôi có tải file mẫu và upload file mẫu được
// không") — CHỈ admin, cùng mức nhạy cảm mọi route /store-connections khác (chứa mật khẩu hạ tầng).
// RỦI RO ĐÃ NÊU RÕ VỚI NGƯỜI DÙNG, NGƯỜI DÙNG CHẤP NHẬN: cột Mật Khẩu trong file là CHỮ THƯỜNG — file
// KHÔNG được lưu lại trên server (chỉ đọc buffer trong request). ===================

router.get('/store-connections/template', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới tải được file mẫu kết nối siêu thị' });
  try {
    const wb = await buildStoreConnectionTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Ket_Noi_Sieu_Thi.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/dsmart-price/store-connections/template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// GET /store-connections/export (12/2026, theo yêu cầu người dùng: "xuất file Excel bằng đúng thông tin,
// đúng file nhập ấy") — xuất TOÀN BỘ kết nối siêu thị ĐANG CÓ, ĐÚNG khuôn 7 cột file nhập. Mật Khẩu LUÔN
// BỎ TRỐNG trong file xuất (người dùng xác nhận lại sau khi tôi nêu rủi ro: "xuất file mật khẩu phải mã
// hoá nhé. Còn nếu không mã hoá thì clear dòng mật khẩu luôn" — xem chú thích đầy đủ ở
// buildStoreConnectionExportWorkbook(), lib/dsmartStoreConnectionFileParser.js) — KHÔNG cần giải mã mật
// khẩu ở đây nữa. File KHÔNG lưu lại trên server, chỉ ghi thẳng vào response.
router.get('/store-connections/export', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xuất được danh sách kết nối siêu thị' });
  try {
    const items = await storeConnStore.listRaw();
    const wb = await buildStoreConnectionExportWorkbook(items);
    logDsmartPrice(req, 'EXPORT_DSMART_STORE_CONNECTIONS', 'all', `Xuất danh sách kết nối siêu thị ra Excel (${items.length} dòng)`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Ket_Noi_Sieu_Thi_Xuat.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/dsmart-price/store-connections/export lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xuất file Excel' });
  }
});

// POST /store-connections/preview — đọc file, KHÔNG ghi gì, đánh dấu từng dòng sẽ THÊM MỚI hay SỬA (so
// khớp Mã Siêu Thị với danh sách đã có) để admin xem trước trước khi bấm Nhập thật.
router.post('/store-connections/preview', uploadRateLimiter, (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới nhập được file kết nối siêu thị' });
  priceFileUpload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/dsmart-price/store-connections/preview');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần tải lên' });
    try {
      const { rows } = await parseStoreConnectionFile(req.file.buffer);
      const existing = await storeConnStore.listSanitized();
      const existingByCode = new Map(existing.map(s => [s.storeCode, s]));
      const seenInFile = new Set();
      const withMode = rows.map(r => {
        if (r.errors.length) return { ...r, mode: null };
        const found = existingByCode.get(r.storeCode) || null;
        if (found || seenInFile.has(r.storeCode)) {
          seenInFile.add(r.storeCode);
          return { ...r, mode: 'UPDATE' };
        }
        seenInFile.add(r.storeCode);
        if (!r.password) {
          return { ...r, errors: [...r.errors, 'Thiếu Mật Khẩu (bắt buộc khi thêm Mã Siêu Thị mới)'], mode: null };
        }
        return { ...r, mode: 'CREATE' };
      });
      // Trả NGUYÊN mật khẩu lại cho client (cùng khuôn preview giá bán buôn trả nguyên dữ liệu dòng) —
      // client giữ lại đúng các dòng này để gửi thẳng cho /import khi admin bấm Nhập, không yêu cầu
      // admin tải file lên 2 lần. Chỉ cùng 1 trình duyệt của ĐÚNG admin vừa tải file lên thấy lại được
      // (response của chính request họ gửi) — không phải lộ cho người khác.
      res.json({ ok: true, fileName: req.file.originalname, rows: withMode });
    } catch (err2) { sendCatchError(res, err2, 'POST /api/dsmart-price/store-connections/preview'); }
  });
});

// POST /store-connections/import — ghi THẬT (CREATE/UPDATE từng dòng) — client gửi lại NGUYÊN VẸN các
// dòng hợp lệ đã preview (bao gồm mật khẩu, do /preview đã trả về nguyên — xem
// module-itsupport-dsmartprice.js::applyDsmartStoreConnImport()), KHÔNG tin dữ liệu client gửi lên dù
// đã qua /preview trước đó (validate lại toàn bộ server-side ở đây).
router.post('/store-connections/import', uploadRateLimiter, async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới nhập được file kết nối siêu thị' });
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) return res.status(400).json({ error: 'Không có dòng nào để nhập' });
  if (rows.length > 500) return res.status(400).json({ error: 'Quá nhiều dòng trong 1 lượt nhập (tối đa 500)' });

  // LỖI THẬT đã vá (phát hiện 12/2026, người dùng báo lỗi thật lúc nhập 34 siêu thị): toàn bộ phần thân
  // route này TRƯỚC ĐÂY KHÔNG có try/catch bao ngoài — nếu storeConnStore.listRaw() (đọc trước khi vào
  // vòng lặp) hoặc bất kỳ bước nào NGOÀI vòng lặp ném lỗi, đây là 1 promise bị reject KHÔNG ai .catch()
  // trong 1 route handler async của Express 4.x (Express 4 KHÔNG tự bắt lỗi từ async handler như Express
  // 5) — rơi thẳng vào process.on('unhandledRejection') ở lib/errorLogCapture.js, vốn CHỦ Ý thoát hẳn
  // tiến trình Node để PM2 tự khởi động lại (đúng thiết kế cho lỗi THẬT SỰ không lường trước được, nhưng
  // route này lẽ ra phải trả lỗi rõ ràng cho client thay vì làm sập cả server giữa 1 lượt nhập hàng loạt
  // nhiều dòng). Vá: bọc try/catch quanh TOÀN BỘ thân route, cùng khuôn mọi route khác trong file.
  try {
    const existingList = await storeConnStore.listRaw();
    const byCode = new Map(existingList.map(s => [s.storeCode, s]));
    const results = [];
    for (const r of rows) {
      const storeCode = String(r.storeCode || '').trim();
      const storeName = String(r.storeName || '').trim();
      const host = String(r.host || '').trim();
      const port = Number(r.port) || 1433;
      const database = String(r.database || '').trim();
      const user = String(r.user || '').trim();
      const password = r.password ? String(r.password) : null;
      if (!storeCode || !storeName || !host || !database || !user) {
        results.push({ storeCode, success: false, error: 'Dữ liệu dòng không hợp lệ (đã kiểm tra lại server-side)' });
        continue;
      }
      try {
        const found = byCode.get(storeCode);
        if (found) {
          const updated = await storeConnStore.updateStore(found.id, { storeCode, storeName, host, port, database, user, password, enabled: found.enabled }, req.freshUser.username);
          byCode.set(storeCode, { ...found, storeName, host, port, database, user });
          results.push({ storeCode, success: true, mode: 'UPDATE', item: updated });
        } else {
          if (!password) { results.push({ storeCode, success: false, error: 'Thiếu Mật Khẩu (bắt buộc khi thêm Mã Siêu Thị mới)' }); continue; }
          const created = await storeConnStore.createStore({ storeCode, storeName, host, port, database, user, password }, req.freshUser.username);
          byCode.set(storeCode, { id: created.id, storeCode, storeName, host, port, database, user, enabled: true });
          results.push({ storeCode, success: true, mode: 'CREATE', item: created });
        }
      } catch (err) {
        results.push({ storeCode, success: false, error: err.message || 'Lỗi không xác định' });
      }
    }
    const successCount = results.filter(r => r.success).length;
    const createCount = results.filter(r => r.success && r.mode === 'CREATE').length;
    const updateCount = results.filter(r => r.success && r.mode === 'UPDATE').length;
    logDsmartPrice(req, 'IMPORT_DSMART_STORE_CONNECTIONS', req.body?.sourceFileName || 'import', `Nhập hàng loạt kết nối siêu thị: ${successCount}/${rows.length} dòng thành công (${createCount} thêm mới, ${updateCount} sửa)`);
    res.json({ ok: true, results, successCount, failCount: results.length - successCount });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/store-connections/import'); }
});

// ===================== Tự Động Xoá Khi Hết Hạn (itSupportPriceWriteDsmart — KHÔNG cần admin, khác hẳn
// Cấu Hình Kết Nối ở trên: đây là bật/tắt nghiệp vụ hàng ngày, không đụng gì tới host/mật khẩu) ======
router.get('/auto-delete-config', async (req, res) => {
  try {
    res.json({ ok: true, config: await getAutoDeleteConfig() });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/auto-delete-config'); }
});

router.patch('/auto-delete-config', async (req, res) => {
  try {
    const { autoDeleteEnabled, autoDeleteHour, autoDeleteMinute } = req.body || {};
    const hour = Number(autoDeleteHour);
    const minute = Number(autoDeleteMinute);
    if (autoDeleteEnabled && (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59)) {
      throw new HttpError(400, 'Giờ/phút Tự Động Xoá không hợp lệ (giờ 0-23, phút 0-59)');
    }
    const saved = await saveAutoDeleteConfig({
      autoDeleteEnabled: !!autoDeleteEnabled, autoDeleteHour: Number.isInteger(hour) ? hour : 23, autoDeleteMinute: Number.isInteger(minute) ? minute : 0
    }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE_AUTODELETE', 'dsmartPriceDbConfig',
      `${saved.autoDeleteEnabled ? 'Bật' : 'Tắt'} Tự Động Xoá Khi Hết Hạn${saved.autoDeleteEnabled ? ` lúc ${String(saved.autoDeleteHour).padStart(2, '0')}:${String(saved.autoDeleteMinute).padStart(2, '0')}` : ''}`);
    res.json({ ok: true, config: saved });
  } catch (err) { sendCatchError(res, err, 'PATCH /api/dsmart-price/auto-delete-config'); }
});

// ===================== Lên Lịch Áp Giá — giờ áp dụng (12/2026, theo yêu cầu người dùng "cho cái ô điều
// chỉnh, tự điều chỉnh bắt đầu từ giờ nào, giống xóa để cho chủ động") — KHÔNG có công tắc bật/tắt (job
// "Lên Lịch Áp Giá" LUÔN chạy, khác Tự Động Xoá ở trên), chỉ chỉnh được GIỜ áp dụng. =====================
router.get('/auto-apply-config', async (req, res) => {
  try {
    res.json({ ok: true, config: await getAutoApplyConfig() });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/auto-apply-config'); }
});

router.patch('/auto-apply-config', async (req, res) => {
  try {
    const { autoApplyHour, autoApplyMinute } = req.body || {};
    const hour = Number(autoApplyHour);
    const minute = Number(autoApplyMinute);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      throw new HttpError(400, 'Giờ/phút Lên Lịch Áp Giá không hợp lệ (giờ 0-23, phút 0-59)');
    }
    const saved = await saveAutoApplyConfig({ autoApplyHour: hour, autoApplyMinute: minute }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE_AUTOAPPLY', 'dsmartPriceDbConfig',
      `Đổi giờ Lên Lịch Áp Giá (theo Ngày Bắt Đầu) thành ${String(saved.autoApplyHour).padStart(2, '0')}:${String(saved.autoApplyMinute).padStart(2, '0')}`);
    res.json({ ok: true, config: saved });
  } catch (err) { sendCatchError(res, err, 'PATCH /api/dsmart-price/auto-apply-config'); }
});

// ===================== "🖥️ Theo Phần Mềm" / "🌐 Theo API" (12/2026, theo yêu cầu người dùng: "thêm có
// hai cái nút để mình có thể là kích hoạt sử dụng cài đặt giá theo phần mềm và kích hoạt sử dụng giá theo
// API. Chỉ chọn được một trong hai... tự cái kia sẽ vô hiệu") — CHỈ admin (cùng mức nhạy cảm Cấu Hình Kết
// Nối ở trên: đổi chế độ này quyết định MỌI thao tác Thêm/Sửa/Xoá giá sau đó ghi vào đâu — SQL Server trực
// tiếp hay API đối tác). GET /config (ở trên) đã trả kèm priceOperationMode/externalApiBaseUrl/
// hasExternalApiKey trong cùng 1 response (getSanitizedConfig()), KHÔNG cần route GET riêng. =====================
router.patch('/price-mode', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới đổi được Chế Độ Áp Dụng Giá' });
  try {
    const { priceOperationMode } = req.body || {};
    if (priceOperationMode !== 'DIRECT_DB' && priceOperationMode !== 'EXTERNAL_API') {
      throw new HttpError(400, 'Chế độ không hợp lệ (chỉ nhận "DIRECT_DB" hoặc "EXTERNAL_API")');
    }
    if (priceOperationMode === 'EXTERNAL_API') {
      const apiCfg = await getExternalApiConfig();
      if (!apiCfg.externalApiBaseUrl) {
        throw new HttpError(400, 'Chưa nhập Base URL của API đối tác — nhập trước khi bật "🌐 Giá Theo API".');
      }
    }
    const mode = await savePriceOperationMode({ priceOperationMode }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE_MODE', 'dsmartPriceDbConfig',
      `Đổi Chế Độ Áp Dụng Giá thành ${mode === 'EXTERNAL_API' ? '"🌐 Theo API" (đối tác tự lo đồng bộ xuống siêu thị)' : '"🖥️ Theo Phần Mềm" (hệ thống tự nối trực tiếp CSDL + fan-out siêu thị)'}`);
    res.json({ ok: true, priceOperationMode: mode });
  } catch (err) { sendCatchError(res, err, 'PATCH /api/dsmart-price/price-mode'); }
});

router.put('/external-api-config', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới sửa được Cấu Hình API Đối Tác' });
  try {
    const { externalApiBaseUrl, externalApiKey } = req.body || {};
    const saved = await saveExternalApiConfig({
      externalApiBaseUrl: externalApiBaseUrl ? String(externalApiBaseUrl).trim() : '',
      externalApiKey: externalApiKey ? String(externalApiKey) : null
    }, req.freshUser.username);
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE_EXTERNAL_API', 'dsmartPriceDbConfig', `Cập nhật Cấu Hình API Đối Tác (${saved.externalApiBaseUrl || '(chưa có Base URL)'})`);
    res.json({ ok: true, config: saved });
  } catch (err) { sendCatchError(res, err, 'PUT /api/dsmart-price/external-api-config'); }
});

// POST /external-api-config/test-connection — nút "🔌 Kiểm Tra Kết Nối API" — cùng tinh thần
// /config/test-connection ở trên: nhận giá trị đang gõ dở (chưa bấm Lưu) để admin kiểm tra trước; body
// rỗng -> test đúng cấu hình ĐÃ LƯU.
router.post('/external-api-config/test-connection', async (req, res) => {
  if (!req.freshUser?.perms?.admin) return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới kiểm tra được kết nối API' });
  try {
    const { externalApiBaseUrl, externalApiKey } = req.body || {};
    let cfg;
    if (externalApiBaseUrl) {
      let apiKey = externalApiKey ? String(externalApiKey) : null;
      if (!apiKey) {
        const saved = await getExternalApiConfig();
        apiKey = saved.externalApiKey;
      }
      cfg = { externalApiBaseUrl: String(externalApiBaseUrl).trim(), externalApiKey: apiKey };
    } else {
      cfg = await getExternalApiConfig();
    }
    const result = await testExternalApiConnection(cfg);
    logDsmartPrice(req, 'TEST_DSMART_PRICE_EXTERNAL_API', 'dsmartPriceDbConfig', `Kiểm tra kết nối API đối tác thành công (${result.ms}ms)`);
    res.json({ ok: true, ms: result.ms });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/external-api-config/test-connection'); }
});

// ===================== File mẫu =====================
router.get('/template', async (req, res) => {
  try {
    const wb = await buildWholesalePriceTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Gia_Ban_Buon_DSmart.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/dsmart-price/template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// ===================== Đọc danh sách (chỉ dữ liệu tự nộp qua tính năng này) =====================
router.get('/entries', async (req, res) => {
  try {
    // Không gửi history (chiếm gần hết dung lượng, màn này không dùng). Máy khách tự sắp xếp theo createdAt.
    const items = [];
    await scanEntries({}, ({ history, ...e }) => items.push(e));
    res.json({ ok: true, items });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/entries'); }
});

// Lịch Sử Thao Tác — GỘP (flatten) mảng history của TỪNG bản ghi thành 1 danh sách phẳng, mới nhất trước.
router.get('/history', async (req, res) => {
  try {
    const rows = [];
    await scanEntries({}, (e) => {
      // duyệt từ mới tới cũ: hai thao tác cùng mili giây vẫn giữ đúng thứ tự sau khi sắp xếp
      for (const { storeResults, ...h } of [...(e.history || [])].reverse()) rows.push({ ...h, entryId: e.id, custId: e.custId, skuId: e.skuId });
    });
    rows.sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ ok: true, items: rows });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/history'); }
});

// ===== 📊 Báo Cáo Cài Đặt Giá (12/2026, theo yêu cầu người dùng) — GET /apply-stats (dashboard tổng hợp
// theo kỳ: thẻ số + chi tiết theo ngày/theo người) + GET /apply-logs (danh sách thô từng lượt Ghi, phục
// vụ bảng chi tiết + Xuất Excel "chọn N dòng hoặc Tất Cả"). Đọc TOÀN BỘ collection dsmartPriceApplyLogs
// (khối lượng THẤP — đúng 1 dòng/1 lượt "Ghi" hoàn tất, không phải dữ liệu nóng như CSPRICE) rồi lọc/
// gộp bằng JS, mirror đúng khuôn GET /history ở trên (đã chấp nhận đọc hết rồi lọc ở Node cho collection
// nhỏ) — KHÔNG dùng queryDedicatedRecords() SQL-side ở đây dù có thể, vì khối lượng quá nhỏ để cần tối ưu
// và tránh rủi ro lệch múi giờ khi so sánh biên ngày ở tầng SQL (xem chú thích getFilteredApplyLogs()).
//
// from/to: chuỗi ISO 8601 UTC (client tự tính từ mốc NGÀY ĐỊA PHƯƠNG đã chọn trên UI — VD 00:00:00 ngày
// bắt đầu / 23:59:59.999 ngày kết thúc theo giờ trình duyệt — rồi gọi .toISOString() — đảm bảo đúng ranh
// giới ngày theo múi giờ người dùng, KHÔNG để server tự đoán). So sánh trực tiếp dạng chuỗi với `at`
// (cũng luôn là new Date().toISOString(), xem recordDsmartPriceApplyLog() ở trên) — so sánh lexicographic
// trên chuỗi ISO 8601 UTC cho kết quả đúng thứ tự thời gian, không cần parse Date.
async function getFilteredApplyLogs({ from, to, actor } = {}) {
  const all = await getAllForCollection('dsmartPriceApplyLogs');
  return all.filter(item => {
    if (from && item.at < from) return false;
    if (to && item.at > to) return false;
    if (actor && item.actor !== actor) return false;
    return true;
  }).sort((a, b) => new Date(b.at) - new Date(a.at));
}

router.get('/apply-stats', async (req, res) => {
  try {
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;
    const items = await getFilteredApplyLogs({ from, to });
    const summary = {
      totalBatches: items.length,
      totalRows: items.reduce((s, i) => s + (i.totalRows || 0), 0),
      totalSuccess: items.reduce((s, i) => s + (i.successCount || 0), 0),
      totalFail: items.reduce((s, i) => s + (i.failCount || 0), 0),
      distinctActors: new Set(items.map(i => i.actor)).size,
      // totalStoreTotal/totalStoreDone (12/2026, xem chú thích đầy đủ tại recordDsmartPriceApplyLog() —
      // routes/dsmartWholesalePrice.js) — CỘNG DỒN số liệu "X/Y siêu thị" của TỪNG lượt Ghi riêng lẻ trong
      // kỳ (KHÔNG phải hợp lại thành 1 tập siêu thị duy nhất xuyên suốt kỳ — 1 siêu thị xuất hiện ở 2 lượt
      // Ghi khác nhau được tính 2 lần, giống đúng cách totalRows/totalSuccess cộng dồn theo lượt hiện có),
      // giúp admin thấy tổng quan có bao nhiêu lượt-siêu-thị chưa xong trong kỳ đang xem — items cũ (ghi
      // TRƯỚC đợt vá này) không có field này, mặc định 0, không gây NaN.
      totalStoreTotal: items.reduce((s, i) => s + (i.storeTotalCount || 0), 0),
      totalStoreDone: items.reduce((s, i) => s + (i.storeDoneCount || 0), 0)
    };
    // byDay: gộp theo NGÀY ĐỊA PHƯƠNG máy chủ (todayDateOnlyIso() dùng getFullYear/getMonth/getDate —
    // KHÔNG dùng toISOString().slice(0,10), xem chú thích tại định nghĩa hàm này — máy chủ production
    // chạy giờ VN nên cho đúng ngày lịch VN, cùng khuôn localDateStr()/lib/attendance.js).
    const byDayMap = new Map();
    for (const it of items) {
      const day = todayDateOnlyIso(new Date(it.at));
      const bucket = byDayMap.get(day) || { date: day, batches: 0, totalRows: 0, successRows: 0 };
      bucket.batches++; bucket.totalRows += it.totalRows || 0; bucket.successRows += it.successCount || 0;
      byDayMap.set(day, bucket);
    }
    const byDay = Array.from(byDayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const byActorMap = new Map();
    for (const it of items) {
      const bucket = byActorMap.get(it.actor) || { actor: it.actor, actorName: it.actorName, batches: 0, totalRows: 0, successRows: 0 };
      bucket.batches++; bucket.totalRows += it.totalRows || 0; bucket.successRows += it.successCount || 0;
      byActorMap.set(it.actor, bucket);
    }
    const byActor = Array.from(byActorMap.values()).sort((a, b) => b.batches - a.batches);
    res.json({ ok: true, summary, byDay, byActor });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/apply-stats'); }
});

router.get('/apply-logs', async (req, res) => {
  try {
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;
    const actor = req.query.actor ? String(req.query.actor) : null;
    const items = await getFilteredApplyLogs({ from, to, actor });
    res.json({ ok: true, items });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/apply-logs'); }
});

// overlapsExisting(): dòng MỚI (frDate/toDate) có trùng khoảng ngày với 1 dòng ACTIVE đã có (CÙNG
// custId+skuId) không — chỉ để CẢNH BÁO MỀM ở bước xem trước, KHÔNG chặn cứng (người dùng tự quyết định,
// CSPRICE vẫn chấp nhận nhiều dòng trùng — DSmart tự chọn dòng nào áp dụng theo logic riêng của nó).
// overlapsExisting() (Lần 5, 12/2026 — SỬA theo đúng khoá chính thật CSPRICE xác nhận qua SSMS): KHÔNG còn
// so khoảng ngày (FR_DATE/TO_DATE KHÔNG phải 1 phần khoá — xem chú thích đầy đủ ở lib/dsmartSqlClient.js)
// — CHỈ cần trùng (CUST_ID, SKU_ID) với 1 entry ACTIVE trong mirror là SẼ bị GHI ĐÈ khi Thêm, bất kể ngày
// hiệu lực có chồng nhau hay không (CSPRICE chỉ cho phép 1 dòng/cặp khách+SP tại một thời điểm).
function overlapsExisting(existingActive, custId, skuId) {
  return existingActive.some(e => e.custId === custId && e.skuId === skuId && e.status === 'ACTIVE');
}

// annotateNewCustIds()/custIdNeverSeen — ĐÃ GỠ (12/2026, theo yêu cầu người dùng, xem chú thích đầy đủ
// tại lib/dsmartSqlClient.js, chỗ hàm custIdExistsInCsprice() từng được định nghĩa): cảnh báo mềm "Mã
// Khách B2B CHƯA TỪNG xuất hiện" không hề ảnh hưởng tới việc ghi INSERT hay UPDATE — insertWholesalePrice()
// đã tự UPSERT đúng theo khoá chính thật (CUST_ID, SKU_ID) mà không cần tra trước. Bỏ hẳn để không còn
// phụ thuộc quyền SELECT trên CSPRICE.

// ===================== 1. Thêm Giá Mới: xem trước (đọc file, KHÔNG ghi gì) =====================
const MAX_MB = parseInt(process.env.UPLOAD_MAX_MB || '20', 10);
const priceFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.xlsx$/i.test(file.originalname)) return cb(new HttpError(400, 'Chỉ chấp nhận file Excel (.xlsx)'));
    cb(null, true);
  }
});

// Giá đang hiệu lực của đúng các cặp khách và hàng có trong file. File lớn thì quét một lượt theo lô, chỉ giữ cặp cần.
async function loadActiveForPreview(rows, status = 'ACTIVE') {
  const pairs = new Map(rows.filter(r => r.custId && r.skuId && !(r.errors || []).length).map(r => [`${r.custId}|${r.skuId}`, r]));
  const out = [];
  if (pairs.size > 300) {
    await scanEntries({ Status: status }, e => { if (pairs.has(`${e.custId}|${e.skuId}`)) out.push(e); });
    return out;
  }
  const list = [...pairs.values()];
  for (let i = 0; i < list.length; i += 5) {
    (await Promise.all(list.slice(i, i + 5).map(r => findPairEntries(String(r.custId), String(r.skuId), status)))).forEach(x => out.push(...x));
  }
  return out;
}

router.post('/preview', uploadRateLimiter, (req, res) => {
  priceFileUpload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/dsmart-price/preview');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần tải lên' });
    try {
      const { rows } = await parseWholesalePriceFile(req.file.buffer);
      const existingActive = await loadActiveForPreview(rows);
      const existingScheduled = await loadActiveForPreview(rows, 'SCHEDULED');
      // Tra DEALER + SKU_DEF NGAY ở bước xem trước (12/2026, theo yêu cầu người dùng: "nên kt mã ncc và mã
      // hàng trong review thay vì khi ấn ghi") — cả 2 trước nay CHỈ được tra ở bước ghi thật
      // insertWholesalePrice() (Mã Khách B2B qua validateDealerExists(), Mã Sản Phẩm qua
      // lookupSkuDefUnitInfo() bên trong upsertPriceOnPool()), preview thuần đọc file nên không bắt được
      // lỗi cho tới khi bấm ghi. Chỉ tra các mã PHÂN BIỆT của những dòng CHƯA lỗi gì khác (đỡ tốn SELECT
      // cho dòng chắc chắn không ghi được vì lý do khác rồi).
      //
      // checkDealerAndSkuDef() (lib/dsmartSqlClient.js) tự rẽ nhánh ĐÚNG theo đường ghi giá đang dùng
      // (PriceOperationMode) — route này KHÔNG tự quyết định gọi SQL hay API (theo yêu cầu người dùng:
      // "bạn sử dụng phương thức nào thì kiểm tra qua phương thức đó giúp mình nhé, có thể sau này vì an
      // toàn mình sẽ chặn kết nối sql trực tiếp" — chế độ "🌐 Theo API" tra qua API đối tác, KHÔNG mở kết
      // nối SQL trực tiếp tới DSmart16 nữa dù chỉ để tra DEALER/SKU_DEF).
      const custIdsToCheck = [...new Set(rows.filter(r => r.errors.length === 0).map(r => r.custId))];
      const skuIdsToCheck = [...new Set(rows.filter(r => r.errors.length === 0).map(r => r.skuId))];
      let validDealerCustIds = null;
      let skuDefErrorsBySkuId = null;
      if (custIdsToCheck.length || skuIdsToCheck.length) {
        ({ validCustIds: validDealerCustIds, skuDefErrors: skuDefErrorsBySkuId } = await checkDealerAndSkuDef(custIdsToCheck, skuIdsToCheck));
      }
      const withOverlap = rows.map(r => {
        const errors = r.errors.slice();
        if (r.errors.length === 0 && validDealerCustIds && !validDealerCustIds.has(r.custId)) {
          errors.push(`Mã Khách B2B "${r.custId}" không có trong danh mục DEALER trên DSmart (hoặc đang bị khoá) — kiểm tra lại đúng mã`);
        }
        if (r.errors.length === 0 && skuDefErrorsBySkuId && skuDefErrorsBySkuId.get(r.skuId)) {
          errors.push(skuDefErrorsBySkuId.get(r.skuId));
        }
        const waiting = errors.length ? [] : existingScheduled.filter(e => e.custId === r.custId && e.skuId === r.skuId);
        return { ...r, errors, hasOverlap: errors.length === 0 && overlapsExisting(existingActive, r.custId, r.skuId), scheduledDates: waiting.map(e => ({ frDate: e.frDate, toDate: e.toDate, price: e.price })) };
      });
      res.json({ ok: true, fileName: req.file.originalname, rows: withOverlap });
    } catch (err2) { sendCatchError(res, err2, 'POST /api/dsmart-price/preview'); }
  });
});

// ===================== 1b. Thêm Giá Mới: ghi thật (INSERT từng dòng vào CSPRICE) =====================
// Dùng CHUNG cho cả luồng "upload file" (rows đã qua /preview) lẫn luồng "↩️ Dùng Lại" (client tự dựng
// ĐÚNG 1 dòng từ dữ liệu cũ, không qua /preview) — cả 2 đều validate lại server-side ở đây, KHÔNG tin dữ
// liệu client gửi lên dù đã qua /preview trước đó (preview chỉ là gợi ý hiển thị, không phải bước khoá).
function todayDateOnlyIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// schedule=true (12/2026, theo yêu cầu người dùng: "giá sẽ theo ngày bắt đầu trong file excel và lịch tự
// động bắt ngày bắt đầu và áp giá từ 0 giờ, nếu người tạo chọn đặt lịch, còn không đặt lịch thì sẽ là áp
// giá luôn") — CHỈ hoãn ghi khi Ngày Bắt Đầu (frDate) THẬT SỰ ở TƯƠNG LAI (> hôm nay); dòng frDate=hôm
// nay/quá khứ áp NGAY dù có tick "Đặt Lịch" (không có gì để chờ — tick nhầm cũng không delay sai ý).
// Dòng hoãn lưu status='SCHEDULED' (dsmartKey=null, CHƯA ghi gì vào CSPRICE) — job
// jobs/dsmartAutoApplyScheduledPrices.js chạy định kỳ, tới đúng frDate thì tự gọi insertWholesalePrice()
// (kèm FAN-OUT xuống mọi siêu thị, xem lib/dsmartSqlClient.js) và chuyển ACTIVE.
//
// APPLY_ROW_CONCURRENCY (12/2026, báo cáo thật người dùng — sau khi vá timeout Nginx [mục "6aj"], chạy
// KHÔNG còn lỗi nhưng QUÁ CHẬM: 200+ dòng mất 25 phút): nguyên nhân — ở chế độ "🌐 Theo API", đối tác tự
// fan-out nội bộ tới ĐỦ 34 siêu thị TRƯỚC KHI trả lời 1 lượt ghi giá, nên MỖI DÒNG vốn đã chậm; vòng lặp
// dưới đây trước đây xử lý TUẦN TỰ (chờ xong dòng này mới gọi dòng kế), dù các dòng hoàn toàn ĐỘC LẬP
// nhau (khoá theo `dsmartWholesalePrice:${custId}:${skuId}` — khác cặp thì không hề tranh chấp khoá, và
// dupCountByKey ở trên đã CHẶN CỨNG 2 dòng cùng cặp trong 1 lượt /apply). Chạy ĐỒNG THỜI tối đa N dòng
// giảm thời gian theo đúng N lần mà KHÔNG tăng tổng số lượt gọi đối tác (vẫn đúng số lượt, chỉ đổi cách
// sắp xếp thời gian gọi).
//
// TĂNG 5 -> 20 RỒI REVERT LẠI 5 (12/2026, cùng ngày): thử tăng lên 20 theo báo cáo "DIRECT_DB, 800+
// dòng × 34 siêu thị mất 40 phút" — nhưng ngay sau khi deploy, người dùng báo cáo THẬT 2 sự cố mới xảy ra
// khi áp dụng cho ÍT siêu thị (1 siêu thị): (1) 129/141 dòng lỗi "Timeout: Request failed to complete in
// 15000ms"/"operation timed out for an unknown reason" — xác nhận qua file "Xuất File Lỗi" thật; (2) file
// lớn hơn (906 dòng) TÁI DIỄN ĐÚNG lỗi Nginx timeout "<html>... is not valid JSON" đã vá ở mục "6aj"
// (dừng ở lượt 10/61, chỉ ghi được 14/906 dòng). NGUYÊN NHÂN: khi áp dụng cho 34 siêu thị, 20 dòng đồng
// thời tự "rải" ra 34 pool khác nhau (mỗi siêu thị 1 pool riêng, xem getStorePool()) nên không dồn tải —
// nhưng khi áp dụng cho ÍT siêu thị (hay gặp thật: admin chọn áp dụng riêng 1 siêu thị), CẢ 20 dòng dồn
// kết nối vào ĐÚNG 1 pool đó (pool.max dù đã tăng 3->8 vẫn không đủ), phần xếp hàng chờ pool + thời gian
// SQL Server đó phản hồi cộng dồn vượt quá 15s (requestTimeout) cho nhiều dòng, và vượt luôn
// proxy_read_timeout Nginx cho cả 1 lượt /apply khi file lớn. REVERT hẳn về 5 (mức đã chứng minh an toàn
// qua thời gian dài chạy thật) — ưu tiên ĐỘ TIN CẬY hơn tốc độ cho tới khi có phương án tăng tốc an toàn
// hơn (VD: chỉ tăng concurrency khi lượt áp dụng nhắm TỚI NHIỀU siêu thị cùng lúc, giữ nguyên mức thấp khi
// nhắm ít/1 siêu thị — CHƯA làm ở đợt revert này, cần thiết kế + test kỹ riêng trước khi thử lại).
const APPLY_ROW_CONCURRENCY = 5;

// SAME_CUST_ID_CONCURRENCY_WINDOW (12/2026, báo cáo thật người dùng — file 34 dòng CÙNG 1 Mã Khách B2B,
// 23/34 dòng lỗi "Timeout: Request failed to complete in 15000ms"): nguyên nhân KHÁC HẲN sự cố "6am" (đè
// pool/siêu thị) — PK_CSPRICE=(CUST_ID, SKU_ID) khiến nhiều dòng CÙNG 1 Mã Khách B2B nằm liền trang dữ
// liệu trên DSmart16; khi APPLY_ROW_CONCURRENCY=5 dòng xử lý ĐỒNG THỜI đều rơi vào ĐÚNG 1 khách hàng (hay
// gặp thật — 1 file "Thêm Giá Mới" thường là giá của 1 khách), 5 lệnh ghi tự TRANH CHẤP KHOÁ/TRANG với
// CHÍNH NHAU trên DSmart16 (khác sự cố "6am" vốn do NHIỀU khách rải đều, chỉ đụng khi áp dụng ÍT siêu thị).
// callHoOperation() cooldown (mục "6ao") chỉ giúp các dòng SAU trong cooldown bỏ qua NHANH, KHÔNG giúp
// dòng nào ghi THÀNH CÔNG — gốc vấn đề vẫn còn.
//
// CÁCH VÁ (phạm vi hẹp, KHÔNG đổi APPLY_ROW_CONCURRENCY/pool.max nào — rút kinh nghiệm 2 sự cố thật "6am"/
// "6ap" ở khu vực này, chỉ đổi CÁCH CHỌN dòng để chạy đồng thời): runApplyQueueDrainLoop() rút 1 "cửa sổ"
// ứng viên LỚN HƠN APPLY_ROW_CONCURRENCY (SAME_CUST_ID_CONCURRENCY_WINDOW lần), rồi chỉ chọn tối đa
// APPLY_ROW_CONCURRENCY dòng KHÔNG TRÙNG Mã Khách B2B nào trong CÙNG 1 lượt đồng thời — dòng cùng khách
// hàng với 1 dòng đã chọn bị BỎ QUA Ở LƯỢT NÀY (không xử lý, không xoá khỏi hàng đợi), tự động được xét
// lại ở lượt rút KẾ TIẾP (sau khi dòng cùng khách đang xử lý đã xong, hàng đợi đã vơi đi 1 dòng). Khác
// khách hàng vẫn chạy ĐỒNG THỜI như cũ (giữ nguyên lợi ích tốc độ cho trường hợp phổ biến — file nhiều
// khách hàng khác nhau, hoặc nhiều job/nhiều IT cùng upload lúc đó). File CHỈ 1 khách hàng duy nhất (như
// sự cố vừa báo) sẽ tự động chuyển sang xử lý TUẦN TỰ hoàn toàn (đúng 1 dòng/lượt) — chậm hơn chạy song
// song nhưng KHÔNG còn tự tranh chấp khoá, loại bỏ hẳn nguồn gốc timeout này.
const SAME_CUST_ID_CONCURRENCY_WINDOW = 8;
// File xếp hết khách này mới đến khách kia: cả cửa sổ trên có thể chỉ gồm 1 khách và phải chạy từng dòng. Khi chưa đủ khách
// khác nhau thì nhìn xa hơn trong hàng đợi (2000 = số dòng tối đa của 1 lượt ghi).
const SAME_CUST_ID_WIDE_WINDOW = 2000;
function pickDistinctCustRows(candidates) {
  const seenCustIds = new Set();
  const items = [];
  for (const c of candidates) {
    const custId = String(c.r?.custId || '').trim();
    if (custId) {
      if (seenCustIds.has(custId)) continue; // để dành cho lượt rút kế tiếp, tránh đồng thời với dòng cùng khách ở lượt NÀY
      seenCustIds.add(custId);
    }
    items.push(c);
    if (items.length >= APPLY_ROW_CONCURRENCY) break;
  }
  return items;
}

router.post('/apply', uploadRateLimiter, async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const sourceFileName = req.body?.sourceFileName || null;
  const sourceAction = req.body?.sourceAction === 'REUSE' ? 'REUSE' : 'UPLOAD';
  const schedule = !!req.body?.schedule;
  // targetStoreIds (12/2026, theo yêu cầu người dùng: "cho phép tôi chọn hoặc là tất cả siêu thị, hoặc cho
  // tôi chọn từng siêu thị... lấy luôn từ cái phần cấu hình admin ấy"): null/thiếu = ÁP DỤNG TẤT CẢ siêu
  // thị đang Enabled=1 (mặc định, GIỮ NGUYÊN hành vi cũ) — xem fanOutToStores()/lib/dsmartSqlClient.js.
  // Mảng id = ĐÓNG BĂNG đúng danh sách đã chọn, lưu lại trên MỖI entry (ACTIVE lẫn SCHEDULED) để "Sửa"/
  // "Xoá"/job tự động áp dụng đã lên lịch SAU NÀY nhắm đúng những siêu thị đã từng nhận dòng này, không bị
  // lệch nếu sau đó có thêm siêu thị mới Enabled. KHÔNG validate khớp đúng ID có tồn tại/Enabled ở đây —
  // fanOutToStores() tự giao với danh sách đang Enabled=1 tại THỜI ĐIỂM ghi, id lạ/đã Tắt chỉ đơn giản
  // không nhận được gì (an toàn, không ném lỗi).
  const rawTargetStoreIds = req.body?.targetStoreIds;
  const targetStoreIds = Array.isArray(rawTargetStoreIds) ? rawTargetStoreIds.map(Number).filter(Number.isFinite) : null;
  // applyBatchId/isFinalBatch (12/2026, báo cáo thật người dùng — file ~2000 dòng "Ghi" báo lỗi "<html>...
  // is not valid JSON" vì Nginx ngắt giữa chừng 1 lượt /apply xử lý quá nhiều dòng tuần tự): client
  // (applyDsmartPriceUpload()/public/js/module-itsupport-dsmartprice.js) giờ TỰ CHIA 1 lần "Ghi" lớn
  // thành NHIỀU lượt gọi /apply nhỏ, cùng mang 1 applyBatchId SINH RA 1 LẦN cho CẢ chuỗi — để gộp lại ĐÚNG
  // 1 dòng Nhật Ký Hệ Thống + 1 email thông báo (thay vì 1 dòng log/1 email cho MỖI lượt nhỏ, xem khối
  // flushApplyBatchAccumulator() bên dưới) đúng tinh thần CŨ (route này TỪ TRƯỚC đã đảm bảo "nhiều dòng 1
  // lượt gọi GỘP đúng 1 email", xem test tương ứng ở tests/test-dsmart-wholesale-price.js). KHÔNG BẮT
  // BUỘC — lời gọi KHÔNG kèm applyBatchId (REUSE 1 dòng, hay bất kỳ client nào khác) coi `isFinalBatch`
  // LUÔN true, giữ NGUYÊN hành vi cũ (log/email ngay lập tức mỗi lượt, không đổi gì).
  const applyBatchId = typeof req.body?.applyBatchId === 'string' && req.body.applyBatchId ? req.body.applyBatchId : null;
  const isFinalBatch = !applyBatchId || req.body?.isFinalBatch === true;
  if (!rows.length) {
    // Lượt "flush" rỗng (chỉ có thể đi kèm applyBatchId + isFinalBatch=true) — KHÔNG ghi gì, CHỈ chốt
    // log/email cho phần đã tích luỹ TRƯỚC ĐÓ của chuỗi này. Dùng khi 1 lượt GIỮA CHỪNG của chuỗi lỗi
    // (client dừng vòng lặp, không bao giờ gửi tới lượt cuối mang isFinalBatch thật) — nếu không có bước
    // này, phần ĐÃ GHI THÀNH CÔNG trước lượt lỗi sẽ MẤT TRẮNG log/email dù dữ liệu CSPRICE vẫn đúng.
    if (applyBatchId && isFinalBatch) {
      // Khoá CÙNG key với khối gộp/chốt log-email ở nhánh có dòng thật bên dưới (xem chú thích đầy đủ tại
      // withAppLock(`dsmartApplyBatch:...`) ở đó) — tránh đúng race: 1 lượt CUỐI có dòng thật chạy CHẬM
      // (đang giữa chừng ghi CSPRICE) trùng lúc với 1 lượt flush rỗng của CÙNG applyBatchId -> cả 2 cùng
      // đọc/đóng accumulator mà không biết tới nhau -> gửi TRÙNG log/email, mỗi cái chỉ có 1 phần dữ liệu.
      // LỖI ĐÃ VÁ (review độc lập, cùng đợt — MỨC NGHIÊM TRỌNG): withAppLock() THẬT SỰ CÓ THỂ throw (hết
      // hạn chờ khoá sp_getapplock sau 15s, hoặc lỗi SQL Server transient) — TRƯỚC KHI vá, lời gọi này
      // KHÔNG nằm trong try/catch nào -> Promise bị reject lọt thẳng thành unhandledRejection (Express 4
      // KHÔNG tự bắt async handler reject, xem server.js) -> lib/errorLogCapture.js tự exit(1) tiến trình
      // -> CRASH TOÀN BỘ SERVER (mọi người dùng, mọi module), không chỉ fail đúng 1 request này. Bọc
      // try/catch, trả lỗi an toàn qua sendCatchError() như MỌI route khác trong file này.
      try {
        await withAppLock(`dsmartApplyBatch:${applyBatchId}`, () => flushApplyBatchAccumulator(req, applyBatchId, sourceFileName, sourceAction));
        return res.json({ ok: true, results: [], successCount: 0, failCount: 0, scheduledCount: 0 });
      } catch (err) {
        return sendCatchError(res, err, 'POST /api/dsmart-price/apply (flush applyBatchId)');
      }
    }
    return res.status(400).json({ error: 'Không có dòng nào để ghi' });
  }
  if (rows.length > 2000) return res.status(400).json({ error: 'Quá nhiều dòng trong 1 lượt ghi (tối đa 2000)' });

  // Đánh dấu "đang xử lý" NGAY TỪ ĐÂY (trước khi ghi dòng nào) cho tới hết phần accumulate/chốt log-email
  // phía dưới — xem applyBatchInFlightCount ở flushApplyBatchAccumulator() (đầu file) để biết LÝ DO: 1
  // lượt flush (rows rỗng) tới GIỮA LÚC lượt này còn đang chạy dở KHÔNG được chốt log/email ngay, phải đợi
  // lượt này thật sự xong. finally đảm bảo luôn giảm đếm dù throw lỗi ở đâu trong khối try bên dưới.
  if (applyBatchId) applyBatchInFlightCount.set(applyBatchId, (applyBatchInFlightCount.get(applyBatchId) || 0) + 1);
  try {

  // Trùng Mã Khách B2B + Mã sản phẩm TRONG CÙNG 1 LƯỢT GHI (12/2026, theo yêu cầu người dùng — xem chú
  // thích đầy đủ tại parseWholesalePriceFile()/lib/dsmartWholesalePriceFileParser.js) — CHẶN CỨNG lại ở
  // ĐÂY, KHÔNG tin "preview đã lọc hết rồi" (preview chỉ là gợi ý hiển thị, client vẫn có thể tự dựng
  // mảng rows gửi thẳng lên /apply mà không qua /preview). Đếm theo ĐÚNG dữ liệu đã trim (khớp cách
  // CUST_ID/SKU_ID được dùng để ghi CSPRICE bên dưới).
  const dupCountByKey = new Map();
  for (const r of rows) {
    const key = `${String(r.custId || '').trim()}|${String(r.skuId || '').trim()}`;
    dupCountByKey.set(key, (dupCountByKey.get(key) || 0) + 1);
  }

  // preValidateCustIdsForExternalApi() (xem chú thích đầy đủ tại lib/dsmartSqlClient.js) — LỖI THẬT
  // PRODUCTION TÁI DIỄN: "Unexpected token '<'... is not valid JSON" ở chế độ "🌐 Theo API" vì
  // insertWholesalePrice() TRƯỚC ĐÂY gọi RIÊNG 1 lượt kiểm tra Mã Khách B2B CHO TỪNG DÒNG — gộp 1 lượt
  // DUY NHẤT cho CẢ lượt gọi /apply này. TỪ 12/2026 (nghiên cứu hiệu năng sau sự cố mục "6am"/"6an") CŨNG
  // gộp cho cả DIRECT_DB — giảm tải dư thừa lên ĐÚNG 1 pool HO dùng chung cho mọi dòng, nhất là kịch bản
  // thật hay gặp (nhiều dòng CÙNG 1 Mã Khách B2B, khác Mã Sản Phẩm).
  const preValidatedCustIds = await preValidateCustIdsForExternalApi(rows.map(r => r.custId));

  const today = todayDateOnlyIso();
  // results[] GIỮ ĐÚNG THỨ TỰ rows (ghi theo index, không push() — cần thiết vì các dòng trong 1 "lượt
  // đồng thời" dưới đây hoàn tất KHÔNG theo đúng thứ tự bắt đầu).
  const results = new Array(rows.length);
  let configErrorHit = false;

  // processOneRow() (12/2026, LẦN 8) — LÕI xử lý đã tách ra lib/dsmartPriceApplyRowProcessor.js
  // (processDsmartPriceApplyRow()) để TÁI DÙNG nguyên vẹn cho cả đường hàng đợi nền mới
  // (runApplyQueueDrainLoop() bên dưới) — xem chú thích đầy đủ tại module đó. Wrapper này CHỈ còn việc gán
  // kết quả vào đúng index + đọc cờ `isConfigError` do hàm lõi trả về để set configErrorHit (closure
  // configErrorHit KHÔNG tách ra được cùng hàm lõi — mỗi caller của processDsmartPriceApplyRow() tự quyết
  // định có dừng sớm hay không theo NGỮ CẢNH của chính mình).
  const processOneRow = async (r, i) => {
    // isConfigError (cờ nội bộ của processDsmartPriceApplyRow(), KHÔNG thuộc hình dạng result cũ) — tách
    // riêng ra khỏi phần gán vào results[i] để response JSON trả về client giữ NGUYÊN VẸN hình dạng cũ.
    const { isConfigError, ...result } = await processDsmartPriceApplyRow({
      r, schedule, targetStoreIds, today, dupCountByKey, preValidatedCustIds,
      actorUsername: req.freshUser.username, sourceFileName, sourceAction
    });
    results[i] = result;
    if (isConfigError) configErrorHit = true;
  };

  for (let start = 0; start < rows.length; start += APPLY_ROW_CONCURRENCY) {
    if (configErrorHit) {
      for (let i = start; i < rows.length; i++) {
        results[i] = {
          custId: rows[i].custId, skuId: rows[i].skuId, price: rows[i].price, frDate: rows[i].frDate, toDate: rows[i].toDate,
          success: false, error: 'Bỏ qua do lỗi kết nối DSmart ở dòng trước'
        };
      }
      break;
    }
    const chunkEnd = Math.min(start + APPLY_ROW_CONCURRENCY, rows.length);
    await Promise.all(Array.from({ length: chunkEnd - start }, (_, j) => processOneRow(rows[start + j], start + j)));
  }
  const successCount = results.filter(r => r.success).length;
  const overwriteCount = results.filter(r => r.success && r.overwritten).length;
  const scheduledCount = results.filter(r => r.success && r.scheduled).length;

  // failedRowDetails (12/2026, theo yêu cầu người dùng — "📥 Xuất File Lỗi": "lỗi dòng nào, lỗi mã hàng
  // nào... đẩy ra 1 file để người dùng up lại ĐÚNG siêu thị/mã hàng lỗi thôi") — MỌI dòng KHÔNG thành công
  // (validate sai, trùng cặp trong file, lỗi khi ghi, hoặc bị "Bỏ qua" do lỗi kết nối ở dòng trước — xem
  // processOneRow()/configErrorHit ở trên) đều giữ đủ custId/skuId/price/frDate/toDate ĐÚNG khuôn file
  // nhập gốc (EXPECTED_HEADERS, lib/dsmartWholesalePriceFileParser.js) để export thành file re-upload
  // được NGAY — xem recordDsmartPriceApplyLog()/renderDsmartPriceReportLogs()
  // (module-itsupport-dsmartprice-report.js).
  const failedRowDetails = results.filter(r => !r.success).map(r => ({
    custId: r.custId, skuId: r.skuId, price: r.price, frDate: r.frDate, toDate: r.toDate, error: r.error
  }));

  // Hàng đợi tự động thử lại fan-out (12/2026) — LUÔN enqueue NGAY cho MỖI lượt (không gộp/trì hoãn theo
  // applyBatchId — khác hẳn log/email bên dưới): mục đích là phát hiện SỚM siêu thị nào fan-out lỗi để tự
  // thử lại, trì hoãn tới cuối chuỗi sẽ làm chậm việc phát hiện/thử lại không cần thiết.
  const appliedItems = results.filter(r => r.success && !r.scheduled);
  if (appliedItems.length) {
    for (const it of appliedItems) {
      retryQueueStore.enqueueFailedStores({
        storeResults: it.storeResults, action: 'APPLY', entryId: it.entryId, custId: it.custId, skuId: it.skuId,
        payload: { custId: it.custId, skuId: it.skuId, price: it.price, frDate: it.frDate, toDate: it.toDate }
      }).catch(() => {});
    }
  }

  // Nhật Ký Hệ Thống + Email thông báo Áp Giá thành công (12/2026, SỬA — xem chú thích đầy đủ tại
  // applyBatchId/isFinalBatch phía trên): GỘP qua applyBatchAccumulators khi có applyBatchId, CHỈ ghi
  // log + gửi email ĐÚNG 1 LẦN khi isFinalBatch — giữ NGUYÊN "1 lần Ghi = 1 dòng log + 1 email" dù client
  // đã tự chia thành nhiều lượt gọi /apply nhỏ. KHÔNG có applyBatchId (REUSE/caller khác) -> isFinalBatch
  // luôn true -> log/email ngay lập tức, Y HỆT hành vi cũ, không đổi gì.
  //
  // LỖI ĐÃ VÁ (review độc lập, cùng đợt) — ĐỌC/GHI applyBatchAccumulators ở đây TRƯỚC KHI vá KHÔNG được
  // khoá gì — 1 lượt CUỐI (isFinalBatch thật) có dòng thật chạy CHẬM (còn đang ở vòng lặp ghi CSPRICE phía
  // trên, nhường CPU qua lại event loop mỗi lần `await withAppLock(...)`) có thể trùng lúc với 1 lượt
  // flush rỗng của CÙNG applyBatchId (client gửi khi 1 lượt giữa chừng khác lỗi) — cả 2 cùng đọc rồi xoá
  // Map mà không biết tới nhau, gửi TRÙNG log/email (mỗi cái chỉ có 1 phần dữ liệu). Khoá theo
  // `dsmartApplyBatch:${applyBatchId}` (CÙNG key với nhánh flush phía trên) bọc TRỌN đoạn
  // accumulate+kiểm tra isFinalBatch+log/email+xoá Map — 2 lượt cùng applyBatchId giờ PHẢI xếp hàng qua
  // đúng đoạn này, không còn chen được vào giữa nhau.
  // storeSeenIds/storeFailedIds (lượt HTTP HIỆN TẠI, chưa gộp accumulator) — dùng ngay cho trường hợp
  // KHÔNG có applyBatchId (REUSE/caller khác, chỉ 1 lượt gọi duy nhất); có applyBatchId thì hợp (union)
  // tiếp vào acc.storeSeenIds/acc.storeFailedIds bên dưới trước khi tính logStoreTotalCount/logStoreDoneCount.
  const storeSeenIds = new Set(), storeFailedIds = new Set();
  tallyStoreSets(results, storeSeenIds, storeFailedIds);
  const finalizeApplyBatch = async () => {
    let logSuccessCount = successCount, logTotalRows = rows.length, logOverwriteCount = overwriteCount,
      logScheduledCount = scheduledCount, notifyItems = appliedItems, logFailedRows = failedRowDetails,
      logStoreTotalCount = storeSeenIds.size, logStoreDoneCount = storeSeenIds.size - storeFailedIds.size;
    if (applyBatchId) {
      const acc = touchApplyBatchAccumulator(applyBatchId);
      acc.successCount += successCount; acc.totalRows += rows.length; acc.overwriteCount += overwriteCount;
      acc.scheduledCount += scheduledCount; acc.appliedItems.push(...appliedItems);
      acc.failedRows.push(...failedRowDetails);
      for (const id of storeSeenIds) acc.storeSeenIds.add(id);
      for (const id of storeFailedIds) acc.storeFailedIds.add(id);
      logSuccessCount = acc.successCount; logTotalRows = acc.totalRows; logOverwriteCount = acc.overwriteCount;
      logScheduledCount = acc.scheduledCount; notifyItems = acc.appliedItems; logFailedRows = acc.failedRows;
      logStoreTotalCount = acc.storeSeenIds.size; logStoreDoneCount = acc.storeSeenIds.size - acc.storeFailedIds.size;
    }
    if (isFinalBatch) {
      logDsmartPrice(req, 'INSERT_DSMART_PRICE', sourceFileName || 'reuse', `Thêm giá bán buôn: ${logSuccessCount}/${logTotalRows} dòng thành công (${sourceAction})${logOverwriteCount ? `, trong đó ${logOverwriteCount} dòng GHI ĐÈ giá đã có` : ''}${logScheduledCount ? `, trong đó ${logScheduledCount} dòng ĐÃ LÊN LỊCH (chưa áp dụng ngay)` : ''}${logStoreTotalCount ? ` — ${logStoreDoneCount}/${logStoreTotalCount} siêu thị đã ghi nhận đủ` : ''}`);
      recordDsmartPriceApplyLog(req, {
        successCount: logSuccessCount, totalRows: logTotalRows, overwriteCount: logOverwriteCount,
        scheduledCount: logScheduledCount, sourceFileName, sourceAction, interrupted: false, applyBatchId,
        storeTotalCount: logStoreTotalCount, storeDoneCount: logStoreDoneCount, failedRows: logFailedRows
      });
      // KHÔNG await notify (không chặn response trả về người dùng bằng thời gian gửi SMTP thật) — lỗi
      // gửi mail tự log cảnh báo bên trong, không ảnh hưởng gì tới việc Áp Giá đã ghi CSPRICE thành công.
      if (notifyItems.length) notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: req.freshUser.username, items: notifyItems }).catch(() => {});
      if (applyBatchId) applyBatchAccumulators.delete(applyBatchId);
    }
  };
  if (applyBatchId) await withAppLock(`dsmartApplyBatch:${applyBatchId}`, finalizeApplyBatch);
  else await finalizeApplyBatch();

  res.json({ ok: true, results, successCount, failCount: results.length - successCount, scheduledCount });
  } catch (err) {
    // LỖI ĐÃ VÁ (review độc lập, cùng đợt — MỨC NGHIÊM TRỌNG): toàn bộ khối try này (gồm cả
    // withAppLock(`dsmartApplyBatch:...`, finalizeApplyBatch) có thể throw — TRƯỚC KHI vá, khối try chỉ có
    // `finally` (giảm đếm), KHÔNG có `catch` nào -> lỗi lọt thành unhandledRejection -> CRASH TOÀN BỘ
    // SERVER (xem chú thích đầy đủ tại nhánh flush phía trên, cùng nguyên nhân/hậu quả y hệt). Bọc
    // sendCatchError() đúng khuôn mọi route khác trong file — finally bên dưới VẪN chạy để giảm đếm dù
    // nhánh catch này có chạy hay không (thứ tự catch rồi finally là ngữ nghĩa chuẩn try/catch/finally).
    sendCatchError(res, err, 'POST /api/dsmart-price/apply');
  } finally {
    // Giảm đếm "đang xử lý" SAU KHI accumulate/chốt đã chạy xong (dù thành công hay lỗi) — 1 lượt flush
    // kiểm tra đếm này SAU thời điểm giảm sẽ thấy ĐÚNG đóng góp của lượt này đã có trong accumulator.
    // LỖI ĐÃ VÁ (review độc lập, cùng đợt — rò rỉ bộ nhớ nhẹ): TRƯỚC KHI vá chỉ `.set(id, 0)` chứ KHÔNG
    // BAO GIỜ `.delete(id)` — mỗi applyBatchId (sinh MỚI cho MỖI lần "Ghi") để lại đúng 1 entry tồn VĨNH
    // VIỄN trong Map tới khi restart server. Xoá hẳn key khi đếm về 0 (khớp đúng khuôn 2 Map TTL khác
    // trong cùng file/lib/uploadRateLimiter.js — chỉ khác là Map này tự dọn NGAY khi về 0, không cần đợi
    // TTL, vì "đang xử lý xong" là tín hiệu dọn chính xác hơn hẳn 1 mốc thời gian cố định).
    if (applyBatchId) {
      const next = (applyBatchInFlightCount.get(applyBatchId) || 0) - 1;
      if (next > 0) applyBatchInFlightCount.set(applyBatchId, next);
      else applyBatchInFlightCount.delete(applyBatchId);
    }
  }
});

// ===================== 1b. "Thêm Giá Mới" qua HÀNG ĐỢI NỀN (12/2026, LẦN 8) =====================
// Sự cố THẬT production (xem chú thích đầy đủ tại sql/schema.sql ngay trên CREATE TABLE
// dbo.DsmartPriceApplyJobs): POST /apply ở trên xử lý TOÀN BỘ các dòng NGAY TRONG 1 request/response HTTP
// — bị giới hạn cứng bởi thời gian chờ Nginx, bất kể đã tối ưu SQL thế nào (đã thử MERGE, vẫn lỗi; revert
// vẫn còn lỗi một phần). Người dùng yêu cầu rõ: ghi vào hàng đợi, 1 job NỀN tự chạy dần tới khi hết, không
// còn phụ thuộc 1 request HTTP sống sót tới khi xong — ĐÚNG nguyên lý "📡 Hàng Đợi Tự Động Thử Lại"
// (dbo.DsmartStoreFanOutRetryQueue) đã chứng minh hiệu quả, áp dụng cho CHÍNH bước ghi đầu tiên.
//
// PHẠM VI: CHỈ "Thêm Giá Mới" qua file tải lên (applyDsmartPriceUpload(), public/js/
// module-itsupport-dsmartprice.js) — route POST /apply ở trên GIỮ NGUYÊN 100%, vẫn dùng cho "↩️ Dùng Lại"
// 1 dòng (saveDsmartPriceReuse()) vì đó là thao tác 1 dòng, tức thì, không có rủi ro timeout. "Sửa"/"Xoá"
// cũng giữ nguyên tức thì (1 dòng/lượt). "Đặt Lịch Áp Giá" (schedule=true, frDate tương lai) GIỮ NGUYÊN cơ
// chế job nền RIÊNG đã có từ trước (jobs/dsmartAutoApplyScheduledPrices.js, 10 phút/lần — chỉ tạo 1 dòng
// mirror SCHEDULED, KHÔNG đụng DSmart nên vốn đã không có rủi ro timeout) — route này vẫn TẠO ĐÚNG dòng
// SCHEDULED đó qua processDsmartPriceApplyRow() khi schedule=true+frDate tương lai, chỉ khác là làm vậy
// NGAY TRONG vòng lặp rút hàng đợi thay vì đồng bộ (dòng SCHEDULED tạo nhanh, không đáng phải qua hàng đợi
// riêng, nhưng vẫn đi qua ĐÚNG 1 đường xử lý duy nhất — không viết thêm 1 nhánh code khác cho trường hợp
// này).
//
// drainLoopRunning/runApplyQueueDrainLoop() — vòng lặp DUY NHẤT rút hàng đợi TRÊN TOÀN HỆ THỐNG (không
// phải 1 vòng lặp riêng/job), rút từ dsmartPriceApplyQueueStore.listAnyQueueItems() — gộp CHUNG mọi job
// đang RUNNING, xử lý tối đa APPLY_ROW_CONCURRENCY dòng ĐỒNG THỜI tại 1 thời điểm BẤT KỂ có bao nhiêu job
// cùng chạy (tránh đúng rủi ro đã gây sự cố production trước đây — nếu mỗi job tự có vòng lặp 5-đồng-thời
// riêng, nhiều lượt "Ghi" liên tiếp sẽ cộng dồn vượt mức an toàn đã chứng minh qua thực tế). Gọi lại chính
// nó (fire-and-forget) mỗi khi có job mới tạo — nếu đã có 1 bản đang chạy (`drainLoopRunning`), bản gọi
// sau chỉ return ngay (hàng đợi mới sẽ được bản ĐANG CHẠY tự thấy ở vòng lặp kế tiếp, không cần 2 bản chạy
// song song).
let drainLoopRunning = false;
const SLOW_DB_PAUSE = { ms: 60000 };

// todayDateOnlyIso() dùng lại hàm đã có ở đầu file (xem phía trên APPLY_ROW_CONCURRENCY).

// buildFinalizeDescription(): dựng ĐÚNG văn bản mô tả Nhật Ký Hệ Thống/email như finalizeApplyBatch() của
// POST /apply (đồng bộ) — tách ra dùng CHUNG cho cả 2 đường, tránh lệch câu chữ giữa 2 nơi theo thời gian.
function buildFinalizeDescription({ successCount, totalRows, overwriteCount, scheduledCount, sourceAction, storeTotalCount, storeDoneCount }) {
  return `Thêm giá bán buôn: ${successCount}/${totalRows} dòng thành công (${sourceAction})${overwriteCount ? `, trong đó ${overwriteCount} dòng GHI ĐÈ giá đã có` : ''}${scheduledCount ? `, trong đó ${scheduledCount} dòng ĐÃ LÊN LỊCH (chưa áp dụng ngay)` : ''}${storeTotalCount ? ` — ${storeDoneCount}/${storeTotalCount} siêu thị đã ghi nhận đủ` : ''}`;
}

// finalizeApplyJob(): chốt 1 job ĐÃ RÚT HẾT hàng đợi (hoặc rút hết NGAY TỪ ĐẦU vì mọi dòng đều bị loại ở
// bước kiểm tra sơ bộ, xem POST /apply-jobs) — ghi Nhật Ký Hệ Thống + báo cáo thống kê (dsmartPriceApplyLogs,
// GIỮ NGUYÊN 100% recordDsmartPriceApplyLog() cũ, không đổi gì) + email, ĐÚNG 1 LẦN DUY NHẤT/job (không
// cần cơ chế applyBatchId/isFinalBatch/accumulator như đường đồng bộ cũ — 1 job ở đây tự nhiên chỉ có ĐÚNG
// 1 lượt hoàn tất, không bị chia nhỏ thành nhiều request HTTP nữa).
async function finalizeApplyJob(jobId, acc) {
  const job = await applyQueueStore.getJob(jobId);
  if (!job) return; // phòng thủ — không nên xảy ra (job bị xoá thủ công?), tránh ném lỗi làm hỏng vòng lặp
  const failedRows = [...(acc?.failedRows || []), ...job.failedRows];
  const storeTotalCount = acc?.storeSeenIds?.size || 0;
  const storeDoneCount = storeTotalCount - (acc?.storeFailedIds?.size || 0);
  // storeFailures (12/2026) — bản TÓM TẮT gộp theo TỪNG siêu thị lỗi (storeCode/storeName/count/error MỚI
  // NHẤT), mirror ĐÚNG logic `byStore` của dsmartPriceAggregateStoreSummary()
  // (public/js/module-itsupport-dsmartprice.js) nhưng tính server-side — xem chú thích tại
  // touchJobAcc()/runApplyQueueDrainLoop() bên dưới cho nơi acc.storeFailureDetails được gom.
  const storeFailures = [...(acc?.storeFailureDetails?.entries() || [])].map(([storeCode, v]) => ({ storeCode, storeName: v.storeName, count: v.count, error: v.error }));
  await applyQueueStore.finishJob(jobId, { failedRows, storeTotalCount, storeDoneCount, storeFailures });
  const shimReq = { freshUser: { username: job.actor, name: job.actorName }, ip: null };
  logDsmartPrice(shimReq, 'INSERT_DSMART_PRICE', job.sourceFileName || 'upload', buildFinalizeDescription({
    successCount: job.successCount, totalRows: job.totalRows, overwriteCount: job.overwriteCount,
    scheduledCount: job.scheduledCount, sourceAction: job.sourceAction, storeTotalCount, storeDoneCount
  }));
  recordDsmartPriceApplyLog(shimReq, {
    successCount: job.successCount, totalRows: job.totalRows, overwriteCount: job.overwriteCount,
    scheduledCount: job.scheduledCount, sourceFileName: job.sourceFileName, sourceAction: job.sourceAction,
    interrupted: false, applyBatchId: null, storeTotalCount, storeDoneCount, failedRows
  });
  const notifyItems = acc?.appliedItems || [];
  if (notifyItems.length) notifyDsmartPriceApplyBatch({ mode: 'MANUAL', actor: job.actor, items: notifyItems }).catch(() => {});
}

async function runApplyQueueDrainLoop() {
  // isSchedulerInstance (xem lib/clusterInstance.js — LỖI THẬT phát hiện lúc review độc lập): PM2 cluster
  // nhiều tiến trình, route POST /apply-jobs có thể được BẤT KỲ tiến trình nào xử lý — CHỈ cho ĐÚNG 1 tiến
  // trình (worker #0) thực sự rút hàng đợi, tránh nhiều tiến trình cùng chạy vòng lặp riêng khiến tổng số
  // dòng xử lý đồng thời trên TOÀN HỆ THỐNG vượt xa APPLY_ROW_CONCURRENCY đã chứng minh an toàn. Các tiến
  // trình khác gọi hàm này vẫn an toàn (chỉ no-op ngay) — server.js tự đánh thức ĐÚNG tiến trình này định
  // kỳ (setInterval 5 giây) nên hàng đợi vẫn được rút sớm dù request ban đầu rơi vào tiến trình khác.
  if (!isSchedulerInstance) return;
  if (drainLoopRunning) return;
  drainLoopRunning = true;
  try {
    // Gộp accumulator theo job CHỈ sống trong 1 LẦN GỌI hàm này (không persist) — nếu server restart giữa
    // chừng, phần email/Nhật Ký của job đang dở sẽ chỉ phản ánh đúng những dòng xử lý ở LẦN CHẠY CUỐI
    // trước khi job đó hoàn tất (DoneRows/SuccessCount/... trên chính job đã CỘNG DỒN ĐÚNG qua mọi lần
    // chạy vì ghi thẳng xuống SQL ở advanceQueueItem() — chỉ có "accumulator phục vụ 1 email/log duy
    // nhất" là bị giới hạn phạm vi trong 1 lần gọi — chấp nhận được, cùng tinh thần TTL
    // APPLY_BATCH_ACCUMULATOR_TTL_MS đã chấp nhận ở đường đồng bộ cũ, trường hợp cực hiếm).
    const jobAccumulators = new Map();
    function touchJobAcc(jobId) {
      let acc = jobAccumulators.get(jobId);
      if (!acc) { acc = { appliedItems: [], failedRows: [], storeSeenIds: new Set(), storeFailedIds: new Set(), storeFailureDetails: new Map() }; jobAccumulators.set(jobId, acc); }
      return acc;
    }
    // configErrorJobIds (12/2026, vá qua review độc lập — phát hiện khi làm LẦN ĐẦU, đặt BÊN TRONG for(;;)
    // bên dưới nên bị RESET MỖI LƯỢT RÚT, chỉ bỏ qua được các dòng CÒN LẠI của 1 job CÙNG 1 đợt rút (tối đa
    // APPLY_ROW_CONCURRENCY dòng) — lượt rút KẾ TIẾP lại thử lại TOÀN BỘ dòng còn lại y hệt, mỗi dòng "mở
    // đầu" 1 chunk mới vẫn phải trả giá ĐỦ connectionTimeout=15000ms trước khi bị phát hiện lại là lỗi kết
    // nối — 1 job vài trăm/nghìn dòng với lỗi kết nối DSmart kéo dài có thể khiến VÒNG LẶP DUY NHẤT (dùng
    // CHUNG cho MỌI job) tự hâm lại kết nối đã biết hỏng hàng trăm lần liên tục, tốn hàng chục phút VÔ ÍCH
    // VÀ chặn luôn các job KHÁC (không liên quan, kết nối vẫn tốt) phải xếp hàng chờ vì listAnyQueueItems()
    // rút chung 1 hàng đợi theo thứ tự tạo — khác hẳn ý định gốc của POST /apply đồng bộ ("dừng sớm... tránh
    // spam lỗi kết nối hàng chục/trăm lần"). Đặt NGOÀI for(;;) — sống suốt cả lượt chạy runApplyQueueDrainLoop()
    // này (chỉ reset khi vòng lặp đi vào trạng thái nghỉ rồi được gọi lại từ đầu bởi 1 lượt "Ghi"/lúc khởi
    // động SAU — đủ để tự phục hồi nếu admin đã sửa xong cấu hình kết nối).
    const configErrorJobIds = new Set();
    let pauseBeforeNextBatch = false;

    for (;;) {
      // candidates/items (xem chú thích đầy đủ tại SAME_CUST_ID_CONCURRENCY_WINDOW phía trên) — rút 1 cửa
      // sổ ứng viên LỚN hơn, rồi lọc xuống tối đa APPLY_ROW_CONCURRENCY dòng, KHÔNG quá 1 dòng/Mã Khách B2B
      // trong CÙNG 1 lượt đồng thời (tránh tự tranh chấp khoá/trang trên DSmart16 khi 1 file "Thêm Giá
      // Mới" có nhiều dòng CÙNG 1 khách hàng). Mã Khách B2B rỗng/không hợp lệ (sẽ tự bị chặn ở bước kiểm
      // tra dữ liệu trong processDsmartPriceApplyRow()) KHÔNG bị gom nhóm — luôn cho qua đồng thời bình
      // thường, không có rủi ro tranh chấp khoá thật nào để tránh.
      const candidates = await applyQueueStore.listAnyQueueItems(APPLY_ROW_CONCURRENCY * SAME_CUST_ID_CONCURRENCY_WINDOW);
      if (!candidates.length) break;
      if (pauseBeforeNextBatch) {
        // CSDL chậm tới mức hết lượt thử lại: nghỉ một lát rồi mới đẩy tiếp giá vào DSmart, tránh cả file hỏng theo.
        pauseBeforeNextBatch = false;
        await new Promise(r => setTimeout(r, SLOW_DB_PAUSE.ms));
      }
      let items = pickDistinctCustRows(candidates);
      if (items.length < APPLY_ROW_CONCURRENCY && candidates.length >= APPLY_ROW_CONCURRENCY * SAME_CUST_ID_CONCURRENCY_WINDOW) {
        // Chỉ để chạy nhanh hơn: đọc rộng lỗi thì dùng các dòng đã có, không làm dừng cả lượt.
        try {
          const wider = pickDistinctCustRows(await applyQueueStore.listAnyQueueItems(SAME_CUST_ID_WIDE_WINDOW));
          if (wider.length > items.length) items = wider;
        } catch (err) { console.error('⚠️ dsmart apply-jobs: không đọc rộng được hàng đợi —', err.message); }
      }

      // Cache job + preValidatedCustIds THEO LƯỢT (không phải theo dòng) — gộp 1 lượt kiểm tra Mã Khách
      // B2B/lượt rút hàng đợi (không phải 1 lượt/dòng) cho những job XUẤT HIỆN trong đợt rút NÀY, mirror
      // tinh thần preValidateCustIdsForExternalApi() ở POST /apply nhưng không thể gộp CẢ job (job có thể
      // trải dài qua NHIỀU lượt rút nếu hàng đợi chung lớn) — vẫn giảm đáng kể so với 1 lượt/dòng.
      const jobCache = new Map();
      const distinctJobIds = [...new Set(items.map(it => it.jobId))];
      await Promise.all(distinctJobIds.map(async (jobId) => {
        const job = await applyQueueStore.getJob(jobId);
        if (!job) return;
        const itemsForJob = items.filter(it => it.jobId === jobId);
        const preValidatedCustIds = configErrorJobIds.has(jobId) ? null : await preValidateCustIdsForExternalApi(itemsForJob.map(it => it.r.custId));
        jobCache.set(jobId, { job, preValidatedCustIds, today: todayDateOnlyIso() });
      }));

      // allSettled: 1 dòng lỗi vẫn phải chờ các dòng kia xong rồi mới dừng, nếu không vòng sau chạy chồng lên, quá 5 dòng.
      const settled = await Promise.allSettled(items.map(async (item) => {
        const cached = jobCache.get(item.jobId);
        if (!cached) { await applyQueueStore.removeQueueItem(item.id); return; } // job đã bị xoá thủ công — dọn hàng đợi mồ côi
        const { job, preValidatedCustIds, today } = cached;
        // Lỗi kết nối/cấu hình DSmart (giống hệt POST /apply đồng bộ): nếu job NÀY đã gặp lỗi cấu hình ở
        // BẤT KỲ đợt rút nào TRƯỚC ĐÓ (cùng lượt chạy runApplyQueueDrainLoop() này — xem configErrorJobIds ở
        // trên), bỏ qua NGAY, KHÔNG thử processDsmartPriceApplyRow() nữa (tránh trả giá connectionTimeout
        // lặp lại vô ích) — đánh dấu lỗi rõ ràng, đúng văn bản route /apply đồng bộ cũ dùng cho các dòng bị
        // bỏ qua vì lỗi kết nối ở dòng trước.
        if (configErrorJobIds.has(job.id)) {
          const { custId, skuId, price, frDate, toDate } = item.r;
          const acc = touchJobAcc(job.id);
          acc.failedRows.push({ custId, skuId, price, frDate, toDate, error: 'Bỏ qua do lỗi kết nối DSmart ở dòng trước' });
          // advanceQueueItem() (vá qua review độc lập — xem chú thích đầy đủ tại lib/dsmartPriceApplyQueueStore.js):
          // cộng dồn tiến độ + xoá dòng hàng đợi PHẢI atomic (1 transaction), không phải 2 lệnh SQL rời.
          await applyQueueStore.advanceQueueItem(item.id, job.id, { doneRowsDelta: 1, failCountDelta: 1 });
          return;
        }
        const { isConfigError, trackingFailed, ...result } = await processDsmartPriceApplyRow({
          r: item.r, schedule: job.schedule, targetStoreIds: job.targetStoreIds, today,
          dupCountByKey: new Map(), preValidatedCustIds, actorUsername: job.actor,
          sourceFileName: job.sourceFileName, sourceAction: job.sourceAction
        });
        if (isConfigError) configErrorJobIds.add(job.id);
        if (trackingFailed) pauseBeforeNextBatch = true;
        const acc = touchJobAcc(job.id);
        const deltas = { doneRowsDelta: 1 };
        if (result.success) {
          deltas.successCountDelta = 1;
          if (result.overwritten) deltas.overwriteCountDelta = 1;
          if (result.scheduled) deltas.scheduledCountDelta = 1;
          if (!result.scheduled) {
            acc.appliedItems.push({ custId: result.custId, skuId: result.skuId, price: result.price, frDate: result.frDate, toDate: result.toDate, storeResults: result.storeResults, storeFanOutError: result.storeFanOutError });
            if (Array.isArray(result.storeResults)) {
              for (const sr of result.storeResults) {
                acc.storeSeenIds.add(sr.storeId);
                if (!sr.ok) {
                  acc.storeFailedIds.add(sr.storeId);
                  if (!acc.storeFailureDetails.has(sr.storeCode)) acc.storeFailureDetails.set(sr.storeCode, { storeName: sr.storeName, count: 0, error: sr.error });
                  const detail = acc.storeFailureDetails.get(sr.storeCode);
                  detail.count++; detail.error = sr.error; // error GIỮ LẦN LỖI GẦN NHẤT (mirror client cũ)
                }
              }
            }
            retryQueueStore.enqueueFailedStores({
              storeResults: result.storeResults, action: 'APPLY', entryId: result.entryId, custId: result.custId, skuId: result.skuId,
              payload: { custId: result.custId, skuId: result.skuId, price: result.price, frDate: result.frDate, toDate: result.toDate }
            }).catch(() => {});
            // recordStoreProgress() (12/2026, theo yêu cầu người dùng muốn theo dõi tiến độ TỪNG siêu thị
            // SỐNG trong lúc job đang chạy — xem chú thích đầy đủ tại định nghĩa hàm,
            // lib/dsmartPriceApplyQueueStore.js) — fire-and-forget NHƯ enqueueFailedStores() ở trên, lỗi ở
            // đây KHÔNG được làm hỏng/chậm việc áp giá thật, chỉ ảnh hưởng bảng tiến độ hiển thị. Bọc thêm
            // try/catch (không chỉ .catch()) — .catch() chỉ bắt được PROMISE bị reject, không bắt được lỗi
            // NÉM NGAY TẠI LỜI GỌI (VD hàm vô tình không tồn tại) xảy ra TRƯỚC khi kịp trả về promise để
            // gắn .catch(), tránh làm rớt cả lượt Promise.all() xử lý dòng này nếu lỡ xảy ra.
            try { applyQueueStore.recordStoreProgress(job.id, result.storeResults).catch(() => {}); } catch (_) { /* không để lỗi ghi tiến độ hiển thị ảnh hưởng luồng áp giá thật */ }
          }
        } else {
          deltas.failCountDelta = 1;
          acc.failedRows.push({ custId: result.custId, skuId: result.skuId, price: result.price, frDate: result.frDate, toDate: result.toDate, error: result.error });
        }
        // advanceQueueItem() (vá qua review độc lập) — xem chú thích đầy đủ tại nhánh fast-skip phía trên/
        // lib/dsmartPriceApplyQueueStore.js: atomic, tránh cộng dồn tiến độ 2 lần nếu xoá hàng đợi lỗi giữa chừng.
        await applyQueueStore.advanceQueueItem(item.id, job.id, deltas);
      }));
      const crashed = settled.filter(s => s.status === 'rejected');
      crashed.slice(1).forEach(s => console.error('⛔ dsmart apply-jobs: 1 dòng lỗi ngoài dự kiến, sẽ xử lý lại —', s.reason?.message));
      if (crashed.length) throw crashed[0].reason;

      for (const jobId of distinctJobIds) {
        const remaining = await applyQueueStore.countQueueItemsForJob(jobId);
        if (remaining === 0) {
          const acc = jobAccumulators.get(jobId);
          await finalizeApplyJob(jobId, acc).catch(err => console.error(`⛔ finalizeApplyJob(${jobId}) lỗi:`, err.message));
          jobAccumulators.delete(jobId);
        }
      }
    }
    // finalizeOrphanRunningJobs() (vá qua review độc lập — MỨC TRUNG BÌNH, xem chú thích đầy đủ tại hàm đó)
    // — gọi lại ở ĐÂY (cuối mỗi lượt chạy vòng lặp, không chỉ lúc server khởi động) để TỰ PHỤC HỒI nếu
    // finalizeApplyJob() ở trên từng lỗi do SQL thoáng qua (không crash tiến trình, chỉ log console) —
    // server.js đánh thức lại runApplyQueueDrainLoop() mỗi 5 giây nên job mồ côi kiểu này sẽ được thử chốt
    // lại sớm, không cần đợi tới lần restart kế tiếp.
    await finalizeOrphanRunningJobs();
  } finally {
    drainLoopRunning = false;
  }
}

// finalizeOrphanRunningJobs() (12/2026, vá qua review độc lập — MỨC TRUNG BÌNH): LỖI THẬT phát hiện lúc
// review — nếu finalizeApplyJob() lỗi do SQL thoáng qua (không phải crash tiến trình, ví dụ 1 lượt gọi SQL
// timeout/mất kết nối ngắn) ngay sau khi hàng đợi của 1 job đã rút hết, job đó giữ Status='RUNNING' MÃI MÃI
// — cơ chế tự phục hồi job mồ côi (`listRunningJobsWithNoQueueItems()`) TRƯỚC ĐÂY chỉ gọi 1 LẦN lúc server
// khởi động (`resumeApplyQueueOnStartup()`), không có gì gọi lại định kỳ — job sẽ kẹt ở "RUNNING"/"100%"
// trên giao diện (client poll vô thời hạn tới khi status='DONE') cho tới lần restart/deploy kế tiếp. Tách
// ra hàm riêng, gọi lại ở CẢ 2 nơi: lúc khởi động (`resumeApplyQueueOnStartup()`) VÀ cuối MỖI lượt
// `runApplyQueueDrainLoop()` (được server.js đánh thức mỗi 5 giây) — tự thử chốt lại sớm, không cần đợi
// restart.
async function finalizeOrphanRunningJobs() {
  try {
    const orphanJobs = await applyQueueStore.listRunningJobsWithNoQueueItems();
    for (const job of orphanJobs) {
      await finalizeApplyJob(job.id, null).catch(err => console.error(`⛔ finalizeOrphanRunningJobs: finalize job mồ côi ${job.id} lỗi:`, err.message));
    }
  } catch (err) {
    console.error('⛔ finalizeOrphanRunningJobs: không đọc được job RUNNING mồ côi —', err.message);
  }
}

router.post('/apply-jobs', uploadRateLimiter, async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const sourceFileName = req.body?.sourceFileName || null;
    const sourceAction = req.body?.sourceAction === 'REUSE' ? 'REUSE' : 'UPLOAD';
    const schedule = !!req.body?.schedule;
    const rawTargetStoreIds = req.body?.targetStoreIds;
    const targetStoreIds = Array.isArray(rawTargetStoreIds) ? rawTargetStoreIds.map(Number).filter(Number.isFinite) : null;
    if (!rows.length) return res.status(400).json({ error: 'Không có dòng nào để ghi' });
    if (rows.length > 2000) return res.status(400).json({ error: 'Quá nhiều dòng trong 1 lượt ghi (tối đa 2000)' });

    // Kiểm tra sơ bộ ĐỒNG BỘ (nhanh, không đụng DSmart) NGAY TRONG request này — giống hệt dupCountByKey
    // ở POST /apply — dòng trùng cặp trong CHÍNH lượt này bị loại NGAY, KHÔNG vào hàng đợi (tránh job
    // "treo" mãi chờ xử lý 1 dòng chắc chắn sẽ lỗi).
    const dupCountByKey = new Map();
    for (const r of rows) {
      const key = `${String(r.custId || '').trim()}|${String(r.skuId || '').trim()}`;
      dupCountByKey.set(key, (dupCountByKey.get(key) || 0) + 1);
    }
    const queueRows = [];
    const preFailedRows = [];
    for (const r of rows) {
      const custId = String(r.custId || '').trim(), skuId = String(r.skuId || '').trim();
      if (dupCountByKey.get(`${custId}|${skuId}`) > 1) {
        preFailedRows.push({ custId, skuId, price: r.price, frDate: r.frDate, toDate: r.toDate, error: 'Trùng Mã Khách B2B + Mã sản phẩm với 1 dòng khác trong cùng lượt ghi — sửa lại file/dữ liệu và thử lại' });
      } else {
        queueRows.push({ custId, skuId, price: r.price, frDate: r.frDate, toDate: r.toDate });
      }
    }

    // preFailedRows (12/2026, vá qua review độc lập — xem chú thích đầy đủ tại
    // lib/dsmartPriceApplyQueueStore.js::createJob()): ghi THẲNG vào job NGAY TRONG CÙNG giao dịch tạo job
    // (không còn 1 lệnh setFailedRowsWhileRunning() riêng gọi SAU — loại bỏ hẳn khoảng hở có thể bị 1
    // drain loop khác rút/finalize job này TRƯỚC KHI preFailedRows kịp ghi xong).
    const jobId = await applyQueueStore.createJob({
      actorUsername: req.freshUser.username, actorName: req.freshUser.name,
      sourceFileName, sourceAction, targetStoreIds, schedule, rows: queueRows, preFailedRows
    });

    // Nếu KHÔNG còn dòng nào trong hàng đợi (mọi dòng đều bị loại ở bước kiểm tra sơ bộ) -> chốt NGAY tại
    // đây (đồng bộ, rất nhanh — không đụng DSmart) thay vì chờ vòng lặp nền không bao giờ thấy job này
    // (hàng đợi rỗng ngay từ đầu, không có gì để rút). `job.failedRows` ĐÃ có preFailedRows (ghi lúc tạo job
    // ở trên) nên không cần truyền lại acc.failedRows — finalizeApplyJob() tự đọc lại từ job.
    if (!queueRows.length) {
      await finalizeApplyJob(jobId, null);
    }

    runApplyQueueDrainLoop().catch(err => console.error('⛔ dsmart apply-jobs drain loop lỗi:', err.message));
    res.json({ ok: true, jobId, totalRows: rows.length });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/apply-jobs'); }
});

router.get('/apply-jobs/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const job = await applyQueueStore.getJob(id);
    if (!job) return res.status(404).json({ error: 'Không tìm thấy lượt Ghi này (có thể quá cũ, đã được dọn)' });
    // storeProgress (12/2026, theo yêu cầu người dùng muốn theo dõi tiến độ TỪNG siêu thị SỐNG trong lúc
    // job đang chạy, không chỉ xem tổng hợp lúc job đã DONE) — LUÔN trả về (cả RUNNING lẫn DONE, khác các
    // field storeTotalCount/storeDoneCount/storeFailures bên dưới vốn CHỈ có nghĩa lúc job đã chốt xong).
    const storeProgress = await applyQueueStore.listStoreProgress(id);
    res.json({
      ok: true, status: job.status, totalRows: job.totalRows, doneRows: job.doneRows,
      successCount: job.successCount, failCount: job.failCount, overwriteCount: job.overwriteCount,
      scheduledCount: job.scheduledCount, createdAt: job.createdAt, startedAt: job.startedAt, finishedAt: job.finishedAt,
      failedRows: job.status === 'DONE' ? job.failedRows : undefined,
      storeTotalCount: job.status === 'DONE' ? job.storeTotalCount : undefined,
      storeDoneCount: job.status === 'DONE' ? job.storeDoneCount : undefined,
      storeFailures: job.status === 'DONE' ? job.storeFailures : undefined,
      storeProgress
    });
  } catch (err) { sendCatchError(res, err, 'GET /api/dsmart-price/apply-jobs/:id'); }
});

// ===================== 2. Sửa (UPDATE đúng 1 dòng CHƯA xoá) =====================
router.patch('/entries/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const price = Number(req.body?.price);
    const frDate = String(req.body?.frDate || '');
    const toDate = String(req.body?.toDate || '');
    if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Giá không hợp lệ');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(frDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || frDate > toDate) {
      throw new HttpError(400, 'Ngày bắt đầu/kết thúc không hợp lệ');
    }
    // LỖI THẬT đã vá (audit chéo trước deploy, 12/2026): route này TRƯỚC ĐÂY chỉ khoá theo record-id nội
    // bộ (withLockedRecordForCollection), KHÔNG khoá theo cặp (CUST_ID, SKU_ID) như POST /apply và job
    // "Lên Lịch Áp Giá" đang dùng — nên có thể đụng độ (race) với 1 request /apply/job khác CÙNG lúc ghi
    // đè đúng cặp CUST_ID/SKU_ID này (hiếm nhưng cùng loại lỗi vừa vá ở jobs/dsmartAutoDeleteExpiredPrices.js).
    // Vá: đọc trước CUST_ID/SKU_ID (không đổi qua Sửa) để giành ĐÚNG khoá chung, rồi mới khoá record-id.
    const peek = await getEntry(id);
    if (!peek) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    let storeResults, storeFanOutError;
    const updated = await withAppLock(`dsmartWholesalePrice:${peek.custId}:${peek.skuId}`, async () => {
      // Gọi DSmart đúng một lần, rồi chỉ phần lưu mới thử lại khi CSDL bận (khoá theo cặp giữ suốt lượt).
      const cur = await getEntry(id);
      if (!cur) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      if (cur.status !== 'ACTIVE') throw new HttpError(409, 'Dòng này đã bị xoá khỏi DSmart — không thể sửa, dùng "↩️ Dùng Lại" để tạo dòng mới.');
      // Lần 5: khoá chính thật CHỈ gồm CUST_ID+SKU_ID (KHÔNG đổi khi FR_DATE/TO_DATE đổi như giả định Lần 2
      // sai trước đây) — lưu lại khoá trả về chỉ để nhất quán, không còn bắt buộc như trước (xem chú thích
      // đầy đủ tại updateWholesalePrice()/lib/dsmartSqlClient.js).
      // targetStoreIds (12/2026): LUÔN tái dùng đúng danh sách siêu thị đã ĐÓNG BĂNG lúc "Thêm Giá Mới"
      // (null = đã chọn "Tất Cả" lúc đó, vẫn linh động theo Enabled hiện tại) — KHÔNG có UI chọn lại ở
      // bước Sửa, tránh "Sửa" vô tình fan-out sang 1 siêu thị CHƯA từng nhận dòng này lúc Thêm (báo lỗi
      // rõ ràng, xem updatePriceOnPool()/lib/dsmartSqlClient.js).
      const { storeResults: sr, storeFanOutError: sfe, ...newDsmartKey } = await updateWholesalePrice({ dsmartKey: cur.dsmartKey, price, frDate, toDate }, cur.targetStoreIds);
      storeResults = sr; storeFanOutError = sfe;
      const now = new Date().toISOString();
      return trackWithRetry(`lưu lần sửa giá ${cur.custId}/${cur.skuId}`, () => withLockedRecordForCollection('dsmartWholesalePriceEntries', id, item => ({
        ...item, price, frDate, toDate, dsmartKey: newDsmartKey, updatedBy: req.freshUser.username, updatedAt: now,
        history: [...(item.history || []), { action: 'UPDATE', actor: req.freshUser.username, at: now, oldPrice: item.price, oldFrDate: item.frDate, oldToDate: item.toDate, newPrice: price, newFrDate: frDate, newToDate: toDate, storeResults }]
      })));
    });
    logDsmartPrice(req, 'UPDATE_DSMART_PRICE', String(id), `Sửa giá bán buôn DSmart (${updated.custId}/${updated.skuId})`);

    // Hàng đợi tự động thử lại (12/2026, người dùng nhắc lại: "cũng như là update giá mới mất mạng vậy")
    // — "✏️ Sửa" KHÔNG gửi email thông báo (phạm vi đã chốt chỉ Áp Giá Mới + Xoá), nhưng VẪN cần tự động
    // thử lại khi 1 siêu thị lỗi mạng lúc Sửa, nếu không siêu thị đó sẽ giữ MÃI giá CŨ không bao giờ được
    // đồng bộ lại. Dùng chung action='APPLY' (Sửa thực chất là upsert đúng dòng CSPRICE, giống Áp Giá) —
    // nhờ đó nếu cùng 1 cặp bị Sửa nhiều lần liên tiếp trong lúc siêu thị còn mất mạng, UNIQUE INDEX
    // (StoreId, CustId, SkuId, Action) tự ĐÈ lên dòng hàng đợi cũ bằng giá MỚI NHẤT, không tồn đọng giá cũ.
    retryQueueStore.enqueueFailedStores({
      storeResults, action: 'APPLY', entryId: updated.id, custId: updated.custId, skuId: updated.skuId,
      payload: { custId: updated.custId, skuId: updated.skuId, price: updated.price, frDate: updated.frDate, toDate: updated.toDate }
    }).catch(() => {});

    res.json({ ok: true, item: updated, storeResults, storeFanOutError });
  } catch (err) { sendCatchError(res, err, 'PATCH /api/dsmart-price/entries/:id'); }
});

// POST /entries/:id/cancel-schedule — hủy 1 dòng ĐANG CHỜ áp dụng (status SCHEDULED, 12/2026, theo yêu
// cầu người dùng về tính năng "Lên Lịch Áp Giá") — CHƯA từng ghi gì vào CSPRICE nên không cần hoàn tác gì
// ở DSmart, chỉ đổi trạng thái nội bộ. Dòng ĐÃ áp dụng (ACTIVE) hoặc đã hủy/xoá trước đó không hủy lại
// được qua endpoint này.
router.post('/entries/:id/cancel-schedule', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    // LỖI THẬT đã vá (audit chéo lần 2, 12/2026 — cùng loại race vừa vá ở jobs/dsmartAutoApplyScheduledPrices.js):
    // route này TRƯỚC ĐÂY chỉ khoá theo record-id nội bộ, KHÔNG giành khoá chung theo cặp (CUST_ID, SKU_ID)
    // như job "Lên Lịch Áp Giá" đang dùng — nếu hủy lịch ĐÚNG LÚC job đang chờ giành khoá để ghi giá dòng
    // này vào DSmart, job vẫn có thể ghi giá THẬT vào CSPRICE dù lịch đã bị hủy (job đã vá đọc lại trạng
    // thái NGAY TRONG khoá trước khi ghi, nhưng vẫn cần route này giành ĐÚNG khoá đó để job phải CHỜ, không
    // xen vào giữa job đang xử lý). Vá: đọc trước CUST_ID/SKU_ID để giành ĐÚNG khoá chung, rồi mới khoá
    // record-id — cùng khuôn PATCH /entries/:id và POST /entries/:id/delete ở trên.
    const peek = await getEntry(id);
    if (!peek) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    const updated = await withAppLock(`dsmartWholesalePrice:${peek.custId}:${peek.skuId}`, () => withLockedRecordForCollection('dsmartWholesalePriceEntries', id, async (item) => {
      if (item.status !== 'SCHEDULED') throw new HttpError(409, 'Dòng này không còn ở trạng thái "Đã Lên Lịch" (có thể đã được áp dụng hoặc đã hủy trước đó).');
      const now = new Date().toISOString();
      return {
        ...item, status: 'CANCELLED', cancelledBy: req.freshUser.username, cancelledAt: now,
        history: [...(item.history || []), { action: 'CANCEL_SCHEDULE', actor: req.freshUser.username, at: now }]
      };
    }));
    logDsmartPrice(req, 'CANCEL_DSMART_PRICE_SCHEDULE', String(id), `Hủy lịch áp giá bán buôn DSmart (${updated.custId}/${updated.skuId})`);
    res.json({ ok: true, item: updated });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/entries/:id/cancel-schedule'); }
});

// ===================== 3. Xoá (tay) — DELETE thật khỏi CSPRICE =====================
router.post('/entries/:id/delete', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    // Khoá theo cặp (CUST_ID, SKU_ID) TRƯỚC khi khoá record-id — cùng lý do đã vá ở PATCH /entries/:id và
    // jobs/dsmartAutoDeleteExpiredPrices.js ngay trên (tránh race với /apply/job Lên Lịch cùng chạm đúng
    // cặp này).
    const peek = await getEntry(id);
    if (!peek) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    let storeResults, storeFanOutError;
    const updated = await withAppLock(`dsmartWholesalePrice:${peek.custId}:${peek.skuId}`, async () => {
      const cur = await getEntry(id);
      if (!cur) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      if (cur.status !== 'ACTIVE') throw new HttpError(409, 'Dòng này đã được xoá trước đó rồi.');
      // targetStoreIds: tái dùng đúng danh sách đã chọn lúc Thêm (xem chú thích ở PATCH /entries/:id ở trên).
      const delResult = await deleteWholesalePrice({ dsmartKey: cur.dsmartKey }, cur.targetStoreIds);
      storeResults = delResult.storeResults; storeFanOutError = delResult.storeFanOutError;
      const now = new Date().toISOString();
      return trackWithRetry(`lưu lần xoá giá ${cur.custId}/${cur.skuId}`, () => withLockedRecordForCollection('dsmartWholesalePriceEntries', id, item => ({
        ...item, status: 'DELETED', deletedBy: req.freshUser.username, deletedAt: now,
        history: [...(item.history || []), { action: 'DELETE', mode: 'MANUAL', actor: req.freshUser.username, at: now, storeResults }]
      })));
    });
    logDsmartPrice(req, 'DELETE_DSMART_PRICE', String(id), `Xoá giá bán buôn DSmart (${updated.custId}/${updated.skuId})`);

    // Email thông báo Xoá thành công + hàng đợi tự động thử lại (12/2026) — KHÔNG await (không chặn
    // response bằng thời gian gửi SMTP thật).
    retryQueueStore.enqueueFailedStores({
      storeResults, action: 'DELETE', entryId: updated.id, custId: updated.custId, skuId: updated.skuId,
      payload: { dsmartKey: updated.dsmartKey }
    }).catch(() => {});
    notifyDsmartPriceDeleteBatch({ mode: 'MANUAL', actor: req.freshUser.username, items: [{ custId: updated.custId, skuId: updated.skuId, storeResults, storeFanOutError }] }).catch(() => {});

    res.json({ ok: true, item: updated, storeResults, storeFanOutError });
  } catch (err) { sendCatchError(res, err, 'POST /api/dsmart-price/entries/:id/delete'); }
});

// resumeApplyQueueOnStartup() (12/2026 — gọi 1 LẦN lúc server khởi động, xem server.js) — phục hồi sau
// restart/crash giữa chừng (PM2 reload/deploy code mới...): (1) nếu còn dòng trong hàng đợi từ TRƯỚC khi
// restart, khởi động lại runApplyQueueDrainLoop() NGAY (hàng đợi bền vững trong SQL, không mất việc, chỉ
// tạm dừng xử lý tới khi server chạy lại); (2) job nào đã rút HẾT hàng đợi nhưng tiến trình chết NGAY GIỮA
// lúc rút xong dòng cuối và lúc gọi finishJob() (hiếm) thì tự chốt nốt (không có accumulator email/log chi
// tiết của lượt rút cuối cùng trước khi chết — chấp nhận được, mất đúng phần "gộp 1 email" của đúng lượt
// rút đó, KHÔNG mất dữ liệu CSPRICE đã ghi, cùng tinh thần chấp nhận được đã áp dụng cho accumulator TTL ở
// đường đồng bộ cũ).
async function resumeApplyQueueOnStartup() {
  try {
    const pendingJobIds = await applyQueueStore.listJobIdsWithPendingItems();
    if (pendingJobIds.length) {
      console.log(`ℹ️ dsmart apply-jobs: tiếp tục ${pendingJobIds.length} job còn dòng dở dang từ trước khi khởi động lại.`);
      runApplyQueueDrainLoop().catch(err => console.error('⛔ dsmart apply-jobs drain loop (resume) lỗi:', err.message));
    }
  } catch (err) {
    console.error('⛔ resumeApplyQueueOnStartup: không đọc được hàng đợi dở dang —', err.message);
  }
  await finalizeOrphanRunningJobs();
}

module.exports = router;
module.exports.runApplyQueueDrainLoop = runApplyQueueDrainLoop;
module.exports.resumeApplyQueueOnStartup = resumeApplyQueueOnStartup;
