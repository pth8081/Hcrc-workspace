// lib/clusterInstance.js — isSchedulerInstance: TRUE cho ĐÚNG 1 tiến trình (worker #0) khi PM2 chạy ở
// cluster mode (gán NODE_APP_INSTANCE=0,1,2...), tránh mọi job/cron/vòng lặp nền tự lặp lại N lần (N = số
// tiến trình) — xem chú thích gốc tại server.js (các job dsmartAutoApplyScheduledPrices/
// dsmartRetryStoreFanOutQueue/migration lúc khởi động...). KHÔNG đặt NODE_APP_INSTANCE khi chạy 1 tiến
// trình (fork mode, mặc định) nên isSchedulerInstance vẫn đúng là true trong trường hợp đó.
//
// Tách thành module riêng (12/2026, LẦN 8 — hàng đợi "Thêm Giá Mới" hàng loạt,
// routes/dsmartWholesalePrice.js::runApplyQueueDrainLoop()) — LỖI THẬT phát hiện lúc review: route
// POST /apply-jobs có thể được BẤT KỲ worker nào trong cluster xử lý (PM2 cân bằng tải request across
// workers), nên nếu vòng lặp rút hàng đợi (`drainLoopRunning`, biến TRONG BỘ NHỚ của ĐÚNG 1 tiến trình)
// được khởi động từ CHÍNH worker vừa nhận request đó (không phải LUÔN LUÔN đúng 1 worker cố định), NHIỀU
// worker có thể mỗi worker tự chạy 1 bản vòng lặp riêng — tổng số dòng xử lý ĐỒNG THỜI trên TOÀN HỆ THỐNG
// (DSmart16) sẽ vượt xa APPLY_ROW_CONCURRENCY đã chứng minh an toàn (VD 4 worker × 5 = 20 — ĐÚNG mức đã
// từng gây sự cố production thật, xem mục "6am"/"6ap" Huong-dan-nghiep-vu.md). Vá: vòng lặp CHỈ thực sự
// chạy trên ĐÚNG isSchedulerInstance (worker #0) — các worker khác gọi runApplyQueueDrainLoop() chỉ no-op
// ngay (vẫn gọi được, an toàn, không cần biết mình có phải worker #0 hay không) — việc rút hàng đợi THẬT
// SỰ do server.js tự đánh thức ĐỊNH KỲ (setInterval ngắn, xem đó) trên ĐÚNG worker #0, không phụ thuộc
// worker nào nhận request POST /apply-jobs ban đầu.
const isSchedulerInstance = !process.env.NODE_APP_INSTANCE || process.env.NODE_APP_INSTANCE === '0';

module.exports = { isSchedulerInstance };
