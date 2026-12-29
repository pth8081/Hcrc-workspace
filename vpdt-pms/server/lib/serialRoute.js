// lib/serialRoute.js — v33.46: các thao tác trên cùng một hồ sơ (kỳ báo cáo, hồ sơ Vận Hành) chạy lần lượt, kể cả khi ở hai tiến trình.
// Dùng khi một thao tác phải đọc bản ghi khác trước khi ghi (huỷ hồ sơ đọc công việc, công việc đọc hồ sơ): khoá từng dòng không đủ
// vì hai bên khoá hai dòng khác nhau rồi cùng đọc thấy trạng thái cũ.
// keyOf(req) trả về tên khoá, hoặc null khi không xác định được hồ sơ (handler tự báo lỗi như thường).
'use strict';
function makeSerialRoute(withAppLock, onError) {
  return (keyOf, handler) => async (req, res) => {
    try {
      const key = await keyOf(req);
      if (!key) return await handler(req, res);
      await withAppLock(key, () => handler(req, res));
    } catch (err) {
      // Handler đã trả lời xong mà bước nhả khoá mới lỗi: dữ liệu đã lưu, chỉ ghi lại.
      if (res.headersSent) console.error('⛔ serialRoute: lỗi khi nhả khoá —', err.message);
      else onError(res, req.path, err);
    }
  };
}
module.exports = { makeSerialRoute };
