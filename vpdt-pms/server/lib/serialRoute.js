// lib/serialRoute.js — v33.46: các thao tác trên cùng một hồ sơ (kỳ báo cáo, hồ sơ Vận Hành) chạy lần lượt, kể cả khi ở hai tiến trình.
// Dùng khi một thao tác phải đọc bản ghi khác trước khi ghi (huỷ hồ sơ đọc công việc, công việc đọc hồ sơ): khoá từng dòng không đủ
// vì hai bên khoá hai dòng khác nhau rồi cùng đọc thấy trạng thái cũ.
// keyOf(req) trả về tên khoá, hoặc null khi không xác định được hồ sơ (handler tự báo lỗi như thường).
//
// Người chờ xếp hàng TRONG BỘ NHỚ trước khi xin khoá ở CSDL: withAppLock giữ một kết nối suốt lúc chờ, còn người đang chạy cần thêm
// hai kết nối nữa. Nếu ai chờ cũng giữ kết nối thì khoảng 20 người bấm cùng lúc là hết pool, cả tiến trình đứng tới khi hết giờ.
'use strict';
const { HttpError } = require('./httpErrors');
const WAIT_MS = 20000;     // chờ trong hàng quá lâu thì báo bận
const DB_LOCK_MS = 10000;  // ngắn hơn hạn chờ một câu SQL (15 giây) để CSDL kịp trả lời "đang bận" thay vì lỗi hết giờ
const MAX_RUNNING = 4;     // số hồ sơ được xử lý cùng lúc ở một tiến trình (mỗi hồ sơ tối đa 3 kết nối, pool mặc định 20)
const BUSY = 'Hệ thống đang bận xử lý một yêu cầu khác trên hồ sơ này, vui lòng thử lại.';

function makeSerialRoute(withAppLock, onError, { waitMs = WAIT_MS, maxRunning = MAX_RUNNING } = {}) {
  const queue = [], busyKeys = new Set(); // queue: [{ key, start }], ai đến trước chạy trước trong cùng một khoá
  let running = 0;
  const pump = () => {
    for (let i = 0; i < queue.length && running < maxRunning;) {
      if (busyKeys.has(queue[i].key)) { i++; continue; }
      const [job] = queue.splice(i, 1);
      running++; busyKeys.add(job.key); job.start();
    }
  };
  const enter = (key) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { const i = queue.indexOf(job); if (i >= 0) { queue.splice(i, 1); reject(new HttpError(409, BUSY)); } }, waitMs);
    const job = { key, start: () => { clearTimeout(timer); resolve(); } };
    queue.push(job); pump();
  });
  const leave = (key) => { running--; busyKeys.delete(key); pump(); };
  return (keyOf, handler) => async (req, res) => {
    try {
      const key = await keyOf(req);
      if (!key) return await handler(req, res);
      await enter(key);
      try { await withAppLock(key, () => handler(req, res), { timeoutMs: DB_LOCK_MS }); } finally { leave(key); }
    } catch (err) {
      // Handler đã trả lời xong mà bước nhả khoá mới lỗi: dữ liệu đã lưu, chỉ ghi lại.
      if (res.headersSent) console.error('⛔ serialRoute: lỗi khi nhả khoá —', err.message);
      else onError(res, req.path, err);
    }
  };
}
module.exports = { makeSerialRoute };
