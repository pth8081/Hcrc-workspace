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
// vào giới hạn, TỐI ĐA MAX_SKIPS_PER_BATCH_ID lượt SAU mang CÙNG applyBatchId được bỏ qua (skip) không
// tính thêm. KHÔNG ảnh hưởng 24 route upload khác dùng chung middleware này — chúng không bao giờ gửi
// field này nên luôn rơi vào nhánh `!batchId` (tính như cũ, không đổi hành vi).
//
// LỖI ĐÃ VÁ (review độc lập, cùng đợt) — bản đầu CHO PHÉP 1 applyBatchId skip VÔ HẠN LẦN (không giới hạn
// số lần tái dùng, chỉ hết hạn theo TTL 10 phút): bất kỳ client nào (vô tình hay cố ý) chỉ cần LUÔN gửi
// CÙNG 1 chuỗi applyBatchId cố định là bypass HOÀN TOÀN giới hạn 30 lần/10 phút — vô hiệu hoá hẳn mục
// đích chống lạm dụng dùng chung cho mọi route upload/import, không chỉ "gộp đúng các lượt thật thuộc 1
// hành động" như ý định ban đầu. Vá: giới hạn CỨNG số lần 1 applyBatchId được skip
// (MAX_SKIPS_PER_BATCH_ID) — đủ rộng cho kịch bản THẬT (file lớn nhất server cho phép 2000 dòng / 200
// dòng/lượt = 10 lượt, +1 lượt flush khi lỗi giữa chừng = tối đa 10 lần skip thật sự cần), nhưng CHẶN
// ĐỨNG việc dùng 1 ID y hệt để né giới hạn vô thời hạn — vượt ngưỡng này, các lượt tiếp theo của CÙNG ID
// đó rơi trở lại tính bình thường (có thể bị 429 nếu thật sự đang lạm dụng).
const MAX_SKIPS_PER_BATCH_ID = 20;
const recentApplyBatchIds = new Map(); // applyBatchId -> { firstSeenAt, skipCount }
const APPLY_BATCH_ID_DEDUPE_TTL_MS = 10 * 60 * 1000; // khớp đúng windowMs bên dưới
function cleanupStaleApplyBatchIds() {
  const cutoff = Date.now() - APPLY_BATCH_ID_DEDUPE_TTL_MS;
  for (const [id, entry] of recentApplyBatchIds) {
    if (entry.firstSeenAt < cutoff) recentApplyBatchIds.delete(id);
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
    const entry = recentApplyBatchIds.get(batchId);
    if (entry) {
      if (entry.skipCount >= MAX_SKIPS_PER_BATCH_ID) return false; // vượt ngưỡng -> tính bình thường trở lại
      entry.skipCount++;
      return true; // đã tính 1 lần cho ID này, còn hạn mức skip -> bỏ qua không tính thêm
    }
    recentApplyBatchIds.set(batchId, { firstSeenAt: Date.now(), skipCount: 0 }); // lượt ĐẦU TIÊN -> vẫn tính bình thường
    return false;
  }
});

module.exports = sharedUploadRateLimiter;
