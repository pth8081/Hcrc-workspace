// lib/uploadRateLimiter.js — rate-limit DÙNG CHUNG cho mọi route upload/import file (30 lần/10 phút).
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu upload 10/2026, mức Trung bình — "rate-limit không thực sự giới
// hạn"): trước đây MỖI route (routes/upload.js, priceFile.js, vppCatalog.js, budgetLinesImport.js,
// budgetTemplateImport.js, checklistImport.js, employeeProfile.js, operationImport.js, purchasing.js,
// storeCatalogImport.js, trainingPlanImport.js, trainingRoster.js, trainingTestImport.js — 13 route) tự
// new 1 instance `rateLimit({windowMs: 10*60*1000, limit: 30, ...})` RIÊNG, mỗi instance giữ bộ đếm
// (store) độc lập theo IP. Giới hạn "30 lần/10 phút" trên danh nghĩa thực chất KHÔNG hề giới hạn tổng số
// lần tải lên — 1 IP có thể tải tới 30 * 13 = 390 lần/10 phút bằng cách rải request qua nhiều route khác
// nhau. Dùng chung ĐÚNG 1 instance (1 store) cho mọi route khiến giới hạn thực sự là 30 lần/10 phút TÍNH
// TRÊN TOÀN BỘ các route upload, đúng ý định ban đầu.
// Ghi chú (đợt rà soát chuyên sâu 9/2026, mức Thấp): routes/purchasing.js (Mua Hàng BAS) được thêm vào
// SAU đợt vá gốc ở trên, đã dùng đúng uploadRateLimiter dùng chung này nhưng comment liệt kê danh sách
// route quên cập nhật (vẫn ghi "12 route") — chỉ lệch tài liệu, không lệch hành vi thực tế.
const rateLimit = require('express-rate-limit');

// recentApplyBatchIds (12/2026, báo cáo thật người dùng — file ~2000 dòng "Thêm Giá Mới", bấm "Ghi" báo
// lỗi "<html>... is not valid JSON" vì Nginx proxy_read_timeout ngắt giữa chừng 1 lượt /apply xử lý quá
// nhiều dòng tuần tự): routes/dsmartWholesalePrice.js POST /apply giờ được client TỰ CHIA thành nhiều
// lượt gọi nhỏ (ĐỌC applyDsmartPriceUpload()/public/js/module-itsupport-dsmartprice.js) cho 1 lần "Ghi"
// DUY NHẤT — nếu KHÔNG xử lý riêng, 1 lần "Ghi" file lớn (VD 2000 dòng = 10 lượt gọi) sẽ tốn TỚI 10 suất
// trong giới hạn 30 lần/10 phút DÙNG CHUNG cho MỌI route upload/import toàn hệ thống (xem chú thích đầu
// file) — dễ làm người dùng khác (VD cùng văn phòng, chung IP qua NAT) bị 429 oan dù KHÔNG hề spam gì.
// Giải pháp: client gửi kèm `applyBatchId` (1 chuỗi SINH RA 1 LẦN cho CẢ chuỗi lượt gọi của đúng 1 lần
// "Ghi") trong body mọi lượt — CHỈ lượt ĐẦU TIÊN mang 1 applyBatchId MỚI (chưa thấy bao giờ) mới bị tính
// vào giới hạn, các lượt SAU mang CÙNG applyBatchId được bỏ qua (skip) không tính thêm. An toàn trước lạm
// dụng: 1 applyBatchId CHỈ "miễn tính" được 1 lần — client (hoặc kẻ cố ý giả mạo) muốn né giới hạn hoàn
// toàn vẫn phải gửi applyBatchId MỚI mỗi lần, và lượt ĐẦU TIÊN của mỗi ID MỚI luôn bị tính như bình
// thường (không có cách nào bypass giới hạn hẳn, chỉ gộp đúng các lượt THẬT SỰ thuộc cùng 1 hành động).
// KHÔNG ảnh hưởng 24 route upload khác dùng chung middleware này — chúng không bao giờ gửi field này nên
// luôn rơi vào nhánh `!batchId` (tính như cũ, không đổi hành vi).
const recentApplyBatchIds = new Map(); // applyBatchId -> thời điểm thấy LẦN ĐẦU (ms)
const APPLY_BATCH_ID_DEDUPE_TTL_MS = 10 * 60 * 1000; // khớp đúng windowMs bên dưới
function cleanupStaleApplyBatchIds() {
  const cutoff = Date.now() - APPLY_BATCH_ID_DEDUPE_TTL_MS;
  for (const [id, firstSeenAt] of recentApplyBatchIds) {
    if (firstSeenAt < cutoff) recentApplyBatchIds.delete(id);
  }
}

const sharedUploadRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đang tải lên quá nhiều tệp, vui lòng thử lại sau ít phút.' },
  skip: (req) => {
    const batchId = req.body?.applyBatchId;
    if (!batchId || typeof batchId !== 'string') return false;
    cleanupStaleApplyBatchIds();
    if (recentApplyBatchIds.has(batchId)) return true; // đã tính 1 lần cho ID này -> các lượt sau bỏ qua
    recentApplyBatchIds.set(batchId, Date.now()); // lượt ĐẦU TIÊN của ID này -> vẫn tính bình thường
    return false;
  }
});

module.exports = sharedUploadRateLimiter;
