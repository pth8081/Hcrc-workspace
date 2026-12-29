// lib/paymentLimitContext.js — v33.40: chạy một thao tác thanh toán kèm dữ liệu đối chiếu giá trị đã duyệt.
// Giữ CÙNG khoá payment_source:<...> với lúc lập đề nghị, để hai đợt gửi cùng lúc không cùng lọt qua giới hạn.
// LUÔN khoá nguồn trước rồi mới khoá dòng (run gọi withLockedRecord bên trong). run trả kết quả ra ngoài, nơi gọi
// tự res.json SAU khi khoá nhả: trả lời bên trong mà lỗi CSDL lúc nhả khoá thì sẽ trả lời hai lần, sập tiến trình.
'use strict';

const { getAllForCollection, withAppLock } = require('./recordStore');

async function withPaymentLimitContext(itemId, run) {
  const all = await getAllForCollection('paymentRequests');
  const pr = all.find(p => p.id === itemId);
  if (!pr || !pr.sourceModule || pr.sourceModule === 'MANUAL' || pr.sourceId == null) return run(null);
  const isContract = pr.sourceModule === 'CONTRACT';
  return withAppLock(`payment_source:${isContract ? 'CONTRACT' : 'OFFICE'}:${pr.sourceId}`, async () => {
    const [allPaymentRequests, sources] = await Promise.all([
      getAllForCollection('paymentRequests'), getAllForCollection(isContract ? 'contracts' : 'officeReqs')]);
    return run({ source: sources.find(s => s.id === pr.sourceId) || null, allPaymentRequests });
  });
}

module.exports = { withPaymentLimitContext };
