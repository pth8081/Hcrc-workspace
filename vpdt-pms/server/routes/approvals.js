// routes/approvals.js — GET /api/approvals/pending-signature: endpoint polling NHẸ cho tính năng "Hộp
// Thư Phê Duyệt tự làm mới, không cần F5" (xem public/js/core.js startApprovalPolling()). Người dùng
// yêu cầu nguyên văn: "tôi ko phải làm gì nó cũng sẽ hiên ra trạng thái luôn" khi người khác vừa gửi 1
// hồ sơ cần MÌNH duyệt trong lúc đang đứng nguyên 1 màn hình không thao tác gì.
//
// KHÔNG dùng WebSocket/SSE — server chạy PM2 cluster mode (ecosystem.config.js exec_mode:'cluster',
// instances:'max'), stateless theo từng request (JWT, không session affinity, không cấu hình sticky
// session ở Nginx — xem HUONG_DAN_DEPLOY_UBUNTU.md mục 16) NÊN CỐ Ý: 1 kết nối WS/SSE giữ trong bộ nhớ
// của ĐÚNG 1 tiến trình worker sẽ lặng lẽ bỏ sót mọi client mà request tiếp theo rơi vào tiến trình
// khác. Polling ngắn (20s, xem APPROVAL_POLL_INTERVAL_MS ở core.js) hoạt động giống hệt nhau bất kể
// tiến trình nào trả lời — không cần hạ tầng mới (không redis/socket.io/ws), khớp đúng tiền lệ polling
// DUY NHẤT đã có trong hệ thống (startSessionKeepAlive(), core.js).
//
// Endpoint này CỐ TÌNH nhẹ hơn GET /api/data rất nhiều (~20 collection, lọc quyền XEM cho từng field) —
// chỉ trả về DANH SÁCH KHOÁ các hồ sơ đang chờ ĐÚNG người gọi duyệt NGAY (lib/approvalAggregator.js
// computeMyPendingApprovalKeys(), mirror server của public/js/core-approvalhub.js::getMyPendingApprovals()
// — xem cross-reference bắt buộc ở đầu 2 file đó), để client so sánh khoá cũ/mới và chỉ khi THẬT SỰ đổi
// (không phải chỉ đổi ĐẾM — 1 hồ sơ xử lý xong + 1 hồ sơ mới phát sinh cùng nhịp poll có thể giữ nguyên
// đếm nhưng đổi hẳn nội dung) mới trả giá tải lại GET /api/data đầy đủ.
const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAllAppDataWithVersionsCached } = require('../lib/appData');
const { getAllForCollectionCached } = require('../lib/recordStore');
const { queryRoster } = require('../lib/rosterStore');
const { computeMyPendingApprovalKeys } = require('../lib/approvalAggregator');
const { canManageItSupport } = require('../lib/recordActions');
const { sendServerError } = require('../lib/errorResponse');

router.use(requireAuth, blockIfMustChangePassword);

// Đúng những collection đã chuyển sang dbo.Records (lib/recordStore.js MIGRATED_COLLECTIONS) mà
// computeMyPendingApprovalKeys() thực sự cần đọc — PHẢI khớp 1:1 với các nguồn DB.* mà
// getMyPendingApprovals() (client) đọc, xem cross-reference ở lib/approvalAggregator.js. Các map CẤU
// HÌNH quy trình (deptWorkflows, carDeptWorkflows, budgetDeptWorkflows...) KHÔNG nằm trong danh sách
// này — vẫn còn nguyên trong dbo.AppData, đã có sẵn trong cachedAppData.data bên dưới.
// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Cao): 6 collection sau thêm vào —
// khớp đúng 5 khối mới ở computeMyPendingApprovalKeys() (uniformPeriods/uniformTransfers/leaveRequests/
// shiftSwapRequests/trainingRegistrations) + shiftRoster (tra storeCode để kiểm quyền hrShiftSwapApprove
// đúng siêu thị). ('tasks' KHÔNG cần thêm — vẫn còn ở dbo.AppData, đã có sẵn trong cachedAppData.data;
// employeeProfiles/users cũng vậy.)
// LỖI ĐÃ VÁ (re-audit lần 8, mức Thấp-TB — "approvalAggregator vẫn giữ budgetEntries đã bị gỡ khỏi
// Approval Hub client"): bỏ 'budgetEntries' khỏi danh sách này — computeMyPendingApprovalKeys()
// (lib/approvalAggregator.js) không còn đọc appData.budgetEntries nữa (mục "📊 Ngân Sách" đã bị gỡ khỏi
// Approval Hub từ v23.0), nên tiếp tục tải collection này ở đây chỉ là 1 lượt đọc DB thừa mỗi lần poll,
// không phục vụ gì. budgetEntries vẫn là MIGRATED_COLLECTIONS thật ở lib/recordStore.js (dữ liệu lịch
// sử, không xoá) — chỉ riêng endpoint polling này không còn cần nó.
const RECORD_COLLECTIONS_NEEDED = [
  'docs', 'submissions', 'carRegs', 'officeReqs', 'vppRegistrations', 'itPriceApprovals',
  'contracts', 'meetings', 'internalPosts', 'licenses', 'paymentRequests',
  'operationOrders', 'operationStoreOpenings', 'operationRepairs',
  'uniformTransfers', 'leaveRequests', 'shiftSwapRequests', 'trainingRegistrations'
];

// budgetSignature (MỚI, 11/2026, phản hồi người dùng "Ngân Sách không tự hiện dòng mới cần duyệt"): Ngân
// Sách CỐ Ý không nằm trong computeMyPendingApprovalKeys()/'keys' ở trên (quyết định v23.0 — Ngân Sách đã
// bị gỡ khỏi Hộp Thư Phê Duyệt, duyệt NGAY tại module Ngân Sách, không qua Hub) — nhưng module đó lại
// KHÔNG có polling riêng, nên 1 dòng "Đề Xuất" mới chờ ai đó có quyền budgetManage duyệt sẽ không tự hiện
// ra cho người duyệt cho tới khi có việc KHÁC (không liên quan Ngân Sách) khiến 'keys' đổi, hoặc F5. Tính
// riêng 1 "chữ ký" NHẸ (chỉ id các dòng đang PROPOSED, KHÔNG gộp vào 'keys'/badge Hub — giữ nguyên quyết
// định v23.0) để client (runApprovalPollTick(), core.js) phát hiện thay đổi và tự vẽ lại ĐÚNG tab "✅ Duyệt"
// của Ngân Sách NẾU đang đứng đúng màn đó — cùng khuôn vá cho 9 module khác ở đợt này (xem core.js).
// canManageBudget() (lib/recordActions.js) là quyền PHẲNG (không theo phòng ban) nên không cần lọc dept.
function computeMyPendingBudgetSignature(user, budgetLines) {
  if (!(user.perms?.admin || user.perms?.budgetManage)) return '';
  return (budgetLines || [])
    .filter((l) => l.stage === 'PROPOSED')
    .map((l) => l.id)
    .sort((a, b) => a - b)
    .join(',');
}

// itSupportSignature (MỚI, 11/2026, phản hồi người dùng — "đội Hỗ Trợ IT phải nhìn vào màn Yêu Cầu Hỗ
// Trợ IT để hỗ trợ, cứ phải tự ấn refresh mới thấy ticket/yêu cầu mới"): itSupportTickets CỐ Ý không nằm
// trong computeMyPendingApprovalKeys()/'keys' ở trên — đây không phải quy trình phê duyệt nhiều bước có 1
// người duyệt cụ thể (như itPriceApprovals), mà là 1 hàng đợi ticket MỞ CHO TOÀN BỘ NHÂN VIÊN tạo, chỉ
// người có canManageItSupport() mới xử lý — không có khái niệm "approver của riêng hồ sơ X" để đưa vào
// pushDeptWorkflowKeys(). Tính riêng 1 "chữ ký" NHẸ (id+status+người đang nhận+trạng thái xin phê duyệt
// của MỌI ticket CHƯA đóng — TODO/DOING, bỏ qua DONE/CANCELLED vì không cần theo dõi tiếp) để client
// (runApprovalPollTick(), core.js) phát hiện có ticket mới/đổi trạng thái (kể cả do 1 nhân viên IT KHÁC
// vừa nhận xử lý) và tự vẽ lại ĐÚNG màn "🎫 Yêu Cầu Hỗ Trợ IT" NẾU đang đứng đúng đó — cùng khuôn
// computeMyPendingBudgetSignature() ở trên. Màn "💲 Phê Duyệt Giá" (itSubPrice) KHÔNG cần cơ chế riêng vì
// itPriceApprovals đã có trong 'keys' (pushDeptWorkflowKeys ở trên) — chỉ cần thêm dòng vẽ lại ở core.js.
function computeMyPendingItTicketSignature(user, itSupportTickets) {
  if (!canManageItSupport(user)) return '';
  return (itSupportTickets || [])
    .filter((t) => t.status === 'TODO' || t.status === 'DOING')
    .sort((a, b) => a.id - b.id)
    .map((t) => `${t.id}:${t.status}:${t.assignee || ''}:${t.approvalStatus || ''}`)
    .join(',');
}

// GET /api/approvals/pending-signature -> { count, keys }. "keys" là dữ liệu client THỰC SỰ cần để so
// sánh (xem chú thích đầu file) — "count" chỉ kèm thêm cho tiện gỡ lỗi/log, không dùng để quyết định gì.
router.get('/pending-signature', async (req, res) => {
  try {
    // Tái sử dụng ĐÚNG 2 lớp cache ngắn hạn (3s, chung APPDATA_CACHE_TTL_MS) mà GET /api/data đang dùng
    // (lib/appData.js + lib/recordStore.js) — không thêm tầng cache mới, cùng mức chặn tải DB dù polling
    // dồn dập từ nhiều người dùng cùng lúc. Đọc SONG SONG (Promise.all), cùng lý do GET /api/data.
    const [cachedAppData, budgetLines, itSupportTickets, ...collectionResults] = await Promise.all([
      getAllAppDataWithVersionsCached(),
      getAllForCollectionCached('budgetLines'),
      getAllForCollectionCached('itSupportTickets'),
      ...RECORD_COLLECTIONS_NEEDED.map(collection => getAllForCollectionCached(collection))
    ]);
    // Shallow-clone giống hệt GET /api/data (routes/data.js) — cachedAppData.data DÙNG CHUNG giữa nhiều
    // request đồng thời trong TTL, tuyệt đối không gán đè trực tiếp lên nó.
    const appData = { ...cachedAppData.data };
    RECORD_COLLECTIONS_NEEDED.forEach((collection, i) => { appData[collection] = collectionResults[i]; });

    // Chỉ các ca đang có yêu cầu đổi chờ duyệt: bảng phân ca rất lớn, xem lib/rosterStore.js.
    appData.shiftRoster = await queryRoster({ ids: (appData.shiftSwapRequests || []).filter(s => s.status === 'PENDING').map(s => s.requesterRosterId) });

    appData.employeeProfiles = require('../lib/workIdentity').withAccounts(appData.employeeProfiles, appData.users);
    const keys = computeMyPendingApprovalKeys(req.freshUser, appData);
    const budgetSignature = computeMyPendingBudgetSignature(req.freshUser, budgetLines);
    const itSupportSignature = computeMyPendingItTicketSignature(req.freshUser, itSupportTickets);
    const { perms, dept, groupIds, permOverrides } = req.freshUser;
    const permSignature = crypto.createHash('sha256').update(JSON.stringify([perms, dept, groupIds, permOverrides])).digest('hex').slice(0, 16);
    res.json({ count: keys.length, keys, budgetSignature, itSupportSignature, permSignature });
  } catch (err) {
    sendServerError(res, 500, err, 'GET /api/approvals/pending-signature', 'Không thể tải danh sách hồ sơ chờ bạn duyệt');
  }
});

module.exports = router;
