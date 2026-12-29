// lib/bookingTime.js — v33.44: không đặt phòng họp, đặt xe cho giờ đã qua. Cho trễ 15 phút (cuộc họp đột xuất, xe đi ngay).
'use strict';
const GRACE_MINUTES = 15;
// → câu báo lỗi, hoặc null nếu giờ bắt đầu còn hợp lệ.
function pastStartError(startTime, what, now = Date.now()) {
  const start = new Date(startTime).getTime();
  if (!Number.isFinite(start) || start >= now - GRACE_MINUTES * 60 * 1000) return null;
  return `${what} đã qua quá ${GRACE_MINUTES} phút, vui lòng chọn lại thời gian`;
}
module.exports = { pastStartError, GRACE_MINUTES };
