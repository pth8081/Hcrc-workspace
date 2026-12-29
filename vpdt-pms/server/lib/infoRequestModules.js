// lib/infoRequestModules.js — Yêu Cầu Bổ Sung (lib/infoRequest.js) cho các luồng duyệt không đi qua workflowEngine (v33.06):
// Giấy Phép, Ngân Sách, Điều Chuyển Đồng Phục, xin gia hạn/huỷ Công Việc, xin duyệt Hỗ Trợ IT, xin huỷ đăng ký lớp Đào Tạo.
// holder: nơi giữ infoRequests (đơn, hoặc yêu cầu đang chờ nằm trong đơn) ; assertAsk: đúng điều kiện của nút Từ Chối ; owner: người phải trả lời.
const { HttpError } = require('./httpErrors');
const info = require('./infoRequest');
const actions = require('./recordActions');
const self = (r) => r;
const pendingOf = (t) => (t.pendingExtension ? 'pendingExtension' : t.pendingCancellation ? 'pendingCancellation' : null);
const MODULES = {
  licenses: { holder: self, open: (r) => r.status === 'PENDING', assertAsk: (u, r) => actions.assertCanDecideLicense(u, r), owner: (r) => r.creator, title: (r) => `Giấy phép ${r.displayCode || r.code || ''} (${r.licenseType || ''})`, tab: 'license' },
  budgetLines: { needsAppData: true, holder: self, open: (r) => r.status === 'SUBMITTED' && ['PROPOSED', 'APPROVED'].includes(r.stage), assertAsk: (u, r, appData) => actions.assertCanDecideBudgetLine(u, r, appData), owner: (r) => r.createdBy, title: (r) => `${r.stage === 'PROPOSED' ? 'Đề xuất' : 'Phê duyệt'} ngân sách: ${r.content || ''}`, tab: 'budget' },
  uniformTransfers: { holder: self, open: (r) => r.status === 'PENDING_APPROVAL', assertAsk: (u, r) => actions.assertCanDecideUniformTransfer(u, r), owner: (r) => r.requestedBy, title: (r) => `Điều chuyển đồng phục ${r.sourceDept} → ${r.targetDept}: ${r.itemName}`, tab: 'uniform' },
  tasks: { holder: (r) => r[pendingOf(r)], open: (r) => !!pendingOf(r) && !['DONE', 'CANCELLED'].includes(r.status), assertAsk: (u, r) => actions.assertCanDecidePendingTask(pendingOf(r) === 'pendingExtension' ? 'extension' : 'cancellation', u, r), owner: (r) => r[pendingOf(r)].requestedBy, title: (r) => `Xin ${pendingOf(r) === 'pendingExtension' ? 'gia hạn' : 'huỷ'} công việc: ${r.title}`, tab: 'task' },
  trainingRegistrations: { holder: (r) => r.pendingCancellation, open: (r) => !!r.pendingCancellation, assertAsk: (u, r) => actions.assertCanDecideCancelTraining(u, r), owner: (r) => r.creator, title: (r) => `Xin huỷ lớp ${r.className || r.classCode || ''}`, tab: 'internal' },
  itSupportTickets: { holder: self, open: (r) => r.approvalStatus === 'PENDING' && ['TODO', 'DOING'].includes(r.status), assertAsk: (u, r) => actions.assertCanDecideItTicketEscalation(u, r), owner: (r) => r.escalatedBy, title: (r) => `Yêu cầu hỗ trợ IT ${r.code || ''}`, tab: 'itSupport' }
};
const CLOSED = 'Yêu cầu này không còn chờ duyệt, vui lòng Làm Mới';
// Ghi vào holder tại chỗ, trả về chính bản ghi (các route records.js đều sửa tại chỗ).
function ask(module, user, item, comment, appData, at) {
  const m = MODULES[module]; if (!m.open(item)) throw new HttpError(409, CLOSED); m.assertAsk(user, item, appData);
  const h = m.holder(item); h.infoRequests = info.ask(h, user, comment, at).infoRequests; return item;
}
function answer(module, user, item, text, at) {
  const m = MODULES[module]; if (!m.open(item)) throw new HttpError(409, CLOSED); if (m.owner(item) !== user.username) throw new HttpError(403, 'Chỉ người gửi yêu cầu này mới bổ sung được');
  const h = m.holder(item); h.infoRequests = info.answer(h, text, at).infoRequests; return item;
}
module.exports = { MODULES, ask, answer };
