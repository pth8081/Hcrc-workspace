// lib/trainingHours.js — v33.77: Giờ Học Thực Tế của lớp Online (actualHours, đơn vị giờ). Lớp Online mở nhiều ngày nên giờ mở và
// đóng lớp không phải giờ học; báo cáo lấy số này. Lớp Offline vẫn tính theo giờ bắt đầu, kết thúc nên không lưu.
const { HttpError } = require('./httpErrors');
const MAX_HOURS = 500;
const isOnlineClass = (cls) => cls.mode !== 'OFFLINE';
// Nhận "1,5" và "1.5"; làm tròn 2 chữ số.
function parseActualHours(raw) {
  const text = String(raw ?? '').trim().replace(',', '.'), n = /^\d{1,4}(\.\d+)?$/.test(text) ? Math.round(Number(text) * 100) / 100 : NaN;
  if (!(n > 0 && n <= MAX_HOURS)) throw new HttpError(400, `Lớp Online cần nhập Giờ Học Thực Tế, là số lớn hơn 0 và không quá ${MAX_HOURS}. Ví dụ 1,5 là 1 giờ 30 phút`);
  return n;
}
// Khai một lần cho nhiều lớp: kiểm hết rồi mới ghi.
function readHoursBatch(body, user, classes) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw new HttpError(403, 'Bạn không có quyền khai giờ học của lớp');
  const items = body?.items, byId = new Map(classes.map(c => [c.id, c])), out = new Map();
  if (!Array.isArray(items) || !items.length || items.length > 1000) throw new HttpError(400, 'Chưa có lớp nào để lưu, hoặc quá 1000 lớp một lần');
  for (const it of items) {
    const cls = byId.get(Number(it?.id));
    if (!cls) throw new HttpError(404, 'Có lớp không còn tồn tại. Vui lòng tải lại trang');
    if (!isOnlineClass(cls)) throw new HttpError(400, `Lớp ${cls.title} là lớp Offline, giờ học tính theo giờ bắt đầu và kết thúc`);
    try { out.set(cls.id, parseActualHours(it.actualHours)); } catch (err) { throw new HttpError(400, `${cls.title}: ${err.message}`); }
  }
  return out;
}
module.exports = { isOnlineClass, parseActualHours, readHoursBatch };
