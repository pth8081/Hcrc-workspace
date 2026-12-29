// lib/dsmartScheduleRule.js — v33.45: lịch áp giá nào được ghi xuống DSmart. DSmart chỉ giữ 1 giá cho mỗi cặp khách + mã hàng nên giá ghi sau đè giá trước.
// Quy tắc: giá có ngày bắt đầu muộn hơn được giữ; cùng ngày bắt đầu thì lấy giá lập sau. Lịch đã quá ngày kết thúc không ghi nữa.
'use strict';
const madeAt = e => Date.parse(e.updatedAt || e.createdAt || '') || 0; // giá vừa được Sửa tính là lập sau
const samePair = (a, b) => String(a.custId) === String(b.custId) && String(a.skuId) === String(b.skuId);
// b thắng a?
function beats(b, a) {
  if (b.frDate !== a.frDate) return b.frDate > a.frDate;
  return madeAt(b) !== madeAt(a) ? madeAt(b) > madeAt(a) : Number(b.id) > Number(a.id);
}
const day = s => String(s || '').split('-').reverse().join('/');
// entries: mọi dòng của cùng cặp ; isDue(e): lịch đó cũng đã tới giờ áp → null | { reason, note }
function skipReason(entry, entries, today, isDue) {
  if (entry.toDate < today) return { reason: 'EXPIRED', note: `Lịch đã quá ngày kết thúc ${day(entry.toDate)} nên không ghi giá xuống DSmart${entry.lastAutoApplyError ? '. Lần áp trước báo lỗi giữa chừng, nên kiểm tra lại giá của mã này ở DSmart' : ''}` };
  const winner = (entries || []).filter(x => x.id !== entry.id && samePair(x, entry) && x.toDate >= today && beats(x, entry)
    && (x.status === 'ACTIVE' || (x.status === 'SCHEDULED' && isDue(x)))).sort((a, b) => (beats(a, b) ? -1 : 1))[0];
  if (!winner) return null;
  return { reason: 'SUPERSEDED', note: `Đã có giá mới hơn (${Number(winner.price).toLocaleString('vi-VN')}, từ ${day(winner.frDate)} đến ${day(winner.toDate)}) nên giữ giá đó, không ghi lịch này` };
}
module.exports = { skipReason, beats };
