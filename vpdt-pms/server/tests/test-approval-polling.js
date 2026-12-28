// server/tests/test-approval-polling.js
//
// Regression test cho tính năng "Hộp Thư Phê Duyệt tự làm mới, không cần F5" (poll ngắn thay vì WebSocket
// — server chạy PM2 cluster mode, xem chú thích đầy đủ ở routes/approvals.js):
//
//   PHẦN A — lib/approvalAggregator.js::computeMyPendingApprovalKeys(user, appData), HÀM THUẦN không tự
//   đọc DB, gọi TRỰC TIẾP (không mock gì) với fixture dựng tay, phủ ĐỦ 17 nguồn hồ sơ mà hàm này tổng
//   hợp (khớp 1:1 public/js/core-approvalhub.js::getMyPendingApprovals(), xem cross-reference ở đầu
//   lib/approvalAggregator.js): 7 module theo BƯỚC quy trình phòng ban (docs, submissions, carRegs,
//   officeReqs x2 subType, vppRegistrations, itPriceApprovals, contracts x2 luồng,
//   operationOrders) + module theo QUYỀN PHẲNG (meetings, internalPosts SHARE + bình luận bị gắn cờ,
//   licenses, paymentRequests, itPrice "Từ chối khẩn cấp", operationOrders AWAITING_RECEIPT).
//   operationStoreOpenings/operationRepairs "Dự toán" ĐÃ XOÁ KHỎI ĐÂY — Vận Hành > Siêu Thị không còn
//   bước phê duyệt nào cả, kể cả Dự toán (chủ ứng dụng xác nhận).
//
//   PHẦN B — GET /api/approvals/pending-signature (routes/approvals.js), gọi thẳng router express THẬT
//   trong tiến trình Node (cùng khuôn test-approval-email-config-admin-gate.js/test-audit-round2-
//   cluster1.js — không cần SQL Server thật, chỉ giả lập tầng lưu trữ lib/appData.js + lib/recordStore.js
//   + middleware lib/auth.js): xác thực bắt buộc (401 không phiên), và đặc biệt — DANH SÁCH KHOÁ đổi
//   đúng khi hồ sơ chờ duyệt đổi, kể cả khi ĐẾM giữ nguyên (1 hồ sơ được xử lý xong đúng lúc 1 hồ sơ khác
//   mới phát sinh cùng nhịp poll).
//
// Chạy: node server/tests/test-approval-polling.js
'use strict';

const http = require('http');
const path = require('path');
const { createRunner, assert, assertEqual } = require('./testHarness');

// ==========================================================================
// PHẦN A — computeMyPendingApprovalKeys() thuần, không cần stub gì (hàm không tự đọc DB).
// ==========================================================================
const { computeMyPendingApprovalKeys } = require('../lib/approvalAggregator');

function buildFixtureAppData() {
  return {
    // ----- Map cấu hình quy trình theo phòng ban (dbo.AppData, KHÔNG migrate sang dbo.Records) -----
    workflows: [],
    deptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    carDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    officeBuyDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    officeFixDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    vppDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    itPriceDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    itPriceTierWorkflows: {},
    budgetDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    contractApprovalDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    contractManageDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026): paymentRequests PENDING giờ đi qua pushDeptWorkflowKeys()
    // (paymentDeptWorkflows) như 7 module dept-workflow còn lại, thay vì cờ phẳng paymentManage — thêm
    // cấu hình cùng khuôn để test khớp đúng hành vi MỚI.
    paymentDeptWorkflows: { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },
    operationOrderStoreTierWorkflows: {},
    operationOrderHOTierWorkflows: { LT100M: { workflowId: 'WF_1STEP', approvers: { 1: ['duyet1'] } } },

    // budgetLines (MỚI, 11/2026, "Việc B" — computeMyPendingBudgetSignature(), routes/approvals.js): KHÔNG
    // đi qua computeMyPendingApprovalKeys()/'keys' (quyết định v23.0 giữ nguyên, Ngân Sách không ở Hộp Thư
    // Phê Duyệt) — chỉ cần 1 dòng PROPOSED (501) + 1 dòng KHÔNG PROPOSED (502, phải bị loại khỏi chữ ký)
    // để Phần B bên dưới kiểm tra đúng filter + gate quyền budgetManage/admin.
    budgetLines: [
      { id: 501, dept: 'Kế Toán', stage: 'PROPOSED', status: 'SUBMITTED' },
      { id: 502, dept: 'Kế Toán', stage: 'APPROVED', status: 'SUBMITTED' }
    ],

    // itSupportTickets (MỚI, 11/2026, phản hồi người dùng — "đội Hỗ Trợ IT phải tự ấn refresh mới thấy
    // ticket mới"): cùng tinh thần budgetLines ở trên — KHÔNG đi qua computeMyPendingApprovalKeys()/'keys'
    // (ticket helpdesk mở cho toàn công ty tạo, không có "approver riêng cho hồ sơ X" — xem
    // computeMyPendingItTicketSignature(), routes/approvals.js), chỉ cần 1 ticket CÒN MỞ (601, TODO) + 1
    // ticket ĐÃ ĐÓNG (602, DONE, phải bị loại khỏi chữ ký) để Phần B kiểm tra đúng filter + gate quyền
    // itManage/admin.
    itSupportTickets: [
      { id: 601, dept: 'Kế Toán', status: 'TODO' },
      { id: 602, dept: 'Kế Toán', status: 'DONE', assignee: 'duyet1' }
    ],

    // ----- Collection hồ sơ (đã migrate sang dbo.Records — ở đây chỉ là mảng JS thuần, hàm test không
    // quan tâm nguồn lưu trữ thật) — mỗi module: 1 bản ghi duyet1 ĐƯỢC duyệt + 1 bản ghi PHẢI bị loại
    // (khác phòng ban/đã xử lý xong/thiếu quyền) để phép thử thật sự kiểm tra được bộ lọc, không chỉ
    // "trả về gì đó không rỗng".
    docs: [
      { id: 1, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] },
      { id: 2, dept: 'Nhân Sự', status: 'PENDING', currentStep: 1, history: [] }, // sai phòng ban -> loại
      { id: 3, dept: 'Kế Toán', status: 'APPROVED', currentStep: 1, history: [] } // đã xử lý -> loại
    ],
    submissions: [
      { id: 11, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [],
        effectiveSteps: [{ order: 1, name: 'Sếp duyệt' }], effectiveApprovers: { 1: ['duyet1'] } },
      { id: 12, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [],
        effectiveSteps: [{ order: 1, name: 'Sếp duyệt' }], effectiveApprovers: { 1: ['someone.else'] } } // không có tên -> loại
    ],
    carRegs: [
      { id: 21, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] }
    ],
    officeReqs: [
      { id: 31, dept: 'Kế Toán', subType: 'MUA_BAN', status: 'PENDING', currentStep: 1, history: [] },
      { id: 32, dept: 'Kế Toán', subType: 'SUA_CHUA', status: 'PENDING', currentStep: 1, history: [] }
    ],
    vppRegistrations: [
      { id: 41, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] }
    ],
    itPriceApprovals: [
      { id: 51, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [], priceType: 'RETAIL' },
      // "Từ chối khẩn cấp" (mục riêng, KHÔNG qua bước duyệt phòng ban) — status APPROVED (đã duyệt giá
      // xong bước cuối) NHƯNG có emergencyRejectStatus PENDING -> phải xuất hiện ở nhánh riêng dù không
      // đi qua pushDeptWorkflowKeys() (status không phải 'PENDING' nên bị pushDeptWorkflowKeys() loại,
      // ĐÚNG như getMyPendingApprovals() client).
      { id: 52, dept: 'Kế Toán', status: 'APPROVED', currentStep: 1, history: [], priceType: 'RETAIL',
        emergencyRejectStatus: 'PENDING' }
    ],
    // LỖI ĐÃ VÁ (re-audit lần 8, mức Thấp-TB — "approvalAggregator vẫn giữ budgetEntries đã bị gỡ khỏi
    // Approval Hub client"): GIỮ LẠI fixture này (có 1 bản PENDING) đúng để chứng minh phần ÂM — dù còn
    // dữ liệu lịch sử PENDING, computeMyPendingApprovalKeys() KHÔNG còn tạo khoá 'budget:*' nào cho nó
    // nữa (xem assertion 'budget:61' bị lật lại thành PHẢI KHÔNG có, ngay dưới trong bài test).
    budgetEntries: [
      { id: 61, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] }
    ],
    contracts: [
      { id: 71, dept: 'Kế Toán', isAddendum: false,
        approvalStatus: 'PENDING', currentStep: 1, history: [],
        effectiveSteps: [{ order: 1, name: 'Sếp duyệt' }], effectiveApprovers: { 1: ['duyet1'] },
        signedFileStatus: 'PENDING', signedFileCurrentStep: 1, signedFileHistory: [] },
      // Phụ lục (isAddendum:true) -> loại khỏi CẢ 2 luồng hợp đồng, kể cả khi đủ điều kiện approver khác.
      { id: 72, dept: 'Kế Toán', isAddendum: true,
        approvalStatus: 'PENDING', currentStep: 1, history: [],
        effectiveSteps: [{ order: 1, name: 'Sếp duyệt' }], effectiveApprovers: { 1: ['duyet1'] },
        signedFileStatus: 'PENDING', signedFileCurrentStep: 1, signedFileHistory: [] }
    ],
    meetings: [
      { id: 81, dept: 'Kế Toán', status: 'PENDING' }
    ],
    internalPosts: [
      { id: 91, dept: 'Kế Toán', type: 'SHARE', status: 'PENDING', comments: [] },
      { id: 92, dept: 'Kế Toán', type: 'SHARE', status: 'APPROVED', comments: [
        { id: 9201, flagged: true, content: 'nội dung nghi vấn' }
      ] }
    ],
    licenses: [
      { id: 101, dept: 'Kế Toán', status: 'PENDING' }
    ],
    paymentRequests: [
      // currentStep/history: bắt buộc từ khi PENDING chuyển qua pushDeptWorkflowKeys() (đọc
      // rec[currentStepField]/rec[historyField] như 7 module dept-workflow còn lại) — hồ sơ thật luôn
      // có 2 field này (submitPaymentRequest(), lib/recordActions.js), fixture cũ thiếu vì trước đây
      // PENDING chỉ dùng cờ phẳng, không cần đọc bước hiện tại.
      { id: 111, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] },
      { id: 112, dept: 'Kế Toán', status: 'NEED_INFO', currentStep: 1, history: [] }
    ],
    operationOrders: [
      { id: 121, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [],
        orderLocationType: 'HO', amount: 5000000, paymentTotalAmount: 0 },
      // AWAITING_RECEIPT — mục ĐẶC BIỆT, không đi qua pushDeptWorkflowKeys() (status khác PENDING) —
      // quyền dùng isApproverForOperationOrderReceipt() (lib/recordActions.js): quyền RIÊNG
      // operationOrderReceiptManage {all, depts[]}, scopeKey = 'HO' (orderLocationType==='HO') hoặc tên
      // siêu thị cụ thể (orderLocationType==='STORE', xem lib/recordActions.js). duyet1 chỉ được cấp
      // scope 'HO' ở fixture DUYET1 phía trên -> đơn HO này lọt, đơn STORE dưới không.
      { id: 122, dept: 'Kế Toán', status: 'AWAITING_RECEIPT', currentStep: 1, history: [],
        orderLocationType: 'HO', amount: 5000000, paymentTotalAmount: 0 },
      // orderLocationType STORE, dept = tên 1 siêu thị KHÔNG nằm trong operationOrderReceiptManage.depts
      // của duyet1 (chỉ có 'HO') -> PHẢI bị loại, dù cùng phòng ban 'Kế Toán' với đơn 122 (phòng ban
      // KHÔNG còn liên quan tới quyền này nữa — chỉ scopeKey mới quyết định).
      { id: 123, dept: 'Siêu Thị ABC', status: 'AWAITING_RECEIPT', currentStep: 1, history: [],
        orderLocationType: 'STORE', storeCode: 'Siêu Thị ABC', amount: 500000000, paymentTotalAmount: 0 }
    ]
  };
}

const DUYET1 = {
  username: 'duyet1', name: 'Người Duyệt Một', dept: 'Kế Toán',
  perms: {
    admin: false, meetingApprove: true, internalPostApprove: true, licenseApprove: true,
    paymentManage: true, itPriceEmergencyRejectApproveRetail: true, budgetManage: true, itManage: true,
    // operationOrderReceiptManage: quyền RIÊNG (đợt "Duyệt Nhập/Hủy Đơn Hàng tập trung"), KHÔNG còn mirror
    // quần thể duyệt/từ chối dept-workflow của đơn hàng nữa — xem isApproverForOperationOrderReceipt()
    // (lib/recordActions.js). Chỉ cấp scope 'HO' (KHÔNG all:true) để bài test dưới còn phân biệt được
    // đúng/sai theo scopeKey (HO sentinel vs tên siêu thị cụ thể) thay vì luôn qua bất kể fixture nào.
    operationOrderReceiptManage: { all: false, depts: ['HO'] }
  }
};
const OUTSIDER = {
  username: 'khong.duyet', name: 'Người Ngoài Cuộc', dept: 'Nhân Sự',
  perms: { admin: false, meetingApprove: false, internalPostApprove: false, licenseApprove: false, paymentManage: false, itPriceEmergencyRejectApproveRetail: false, itPriceEmergencyRejectApproveWholesale: false }
};

async function runPartA(run) {
  await run.run('computeMyPendingApprovalKeys(): 7 module dept-workflow đều được tổng hợp ĐÚNG cho duyet1', async () => {
    const appData = buildFixtureAppData();
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);

    assert(keys.includes('doc:1'), 'phải gồm doc:1 (đúng phòng ban, đúng approver, PENDING)');
    assert(!keys.includes('doc:2'), 'PHẢI loại doc:2 (khác phòng ban)');
    assert(!keys.includes('doc:3'), 'PHẢI loại doc:3 (đã APPROVED)');
    assert(keys.includes('submission:11'), 'phải gồm submission:11 (effectiveApprovers khớp duyet1)');
    assert(!keys.includes('submission:12'), 'PHẢI loại submission:12 (effectiveApprovers không có duyet1)');
    assert(keys.includes('car:21'), 'phải gồm car:21');
    assert(keys.includes('officeBuy:31'), 'phải gồm officeBuy:31 (subType MUA_BAN)');
    assert(keys.includes('officeFix:32'), 'phải gồm officeFix:32 (subType SUA_CHUA)');
    assert(keys.includes('vpp:41'), 'phải gồm vpp:41');
    assert(keys.includes('itPrice:51'), 'phải gồm itPrice:51');
    // LỖI ĐÃ VÁ (re-audit lần 8, mức Thấp-TB — "approvalAggregator vẫn giữ budgetEntries đã bị gỡ khỏi
    // Approval Hub client"): mục "📊 Ngân Sách" (budgetEntries) đã bị BỎ khỏi getMyPendingApprovals()
    // (core-approvalhub.js, dòng ~145, từ v23.0 "Ngân Sách 2.0") nhưng pushDeptWorkflowKeys('budgetEntries',
    // ...) vẫn còn ở computeMyPendingApprovalKeys() — endpoint polling báo "có hồ sơ cần duyệt" (khoá
    // 'budget:61') cho 1 module KHÔNG CÒN màn xử lý nào đọc lại, 1 thông báo hoàn toàn vô dụng (bấm vào
    // Hub không thấy gì để xử lý). Đã gỡ lời gọi đó — budget:61 KHÔNG còn xuất hiện dù vẫn PENDING.
    assert(!keys.includes('budget:61'), 'KHÔNG được còn khoá budget:* — module đã bị gỡ khỏi Approval Hub client, mirror server phải khớp');
    assert(keys.includes('contract:71'), 'phải gồm contract:71 (luồng Phê Duyệt)');
    assert(keys.includes('contractSigned:71'), 'phải gồm contractSigned:71 (luồng Tài liệu ký, field riêng)');
    assert(!keys.includes('contract:72') && !keys.includes('contractSigned:72'), 'PHẢI loại phụ lục (isAddendum:true) khỏi CẢ 2 luồng hợp đồng');
    assert(keys.includes('operationOrder:121'), 'phải gồm operationOrder:121 (mức HO/LT100M, duyet1 có tên)');
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026): payment:111 (PENDING) giờ đi qua paymentDeptWorkflows
    // (dept-workflow, mirror pushDeptWorkflowKeys() như 7 module ở trên) — trước đây chỉ dựa vào cờ phẳng
    // paymentManage, khiến approver theo bước KHÔNG có cờ đó không bao giờ nhận được khoá này.
    assert(keys.includes('payment:111'), 'phải gồm payment:111 (PENDING, đúng phòng ban + đúng approver theo paymentDeptWorkflows)');
  });

  // LỖI ĐÃ VÁ (re-audit lần 6, mức TB — "approvalAggregator pushDeptWorkflowKeys thiếu check tự duyệt"):
  // pushDeptWorkflowKeys() (dùng cho 7+ module dept-workflow: docs/submissions/carRegs/officeReqs/
  // vppRegistrations/itPriceApprovals/contracts/operationOrders/paymentRequests) trước
  // đây CHỈ gọi canApproveStep() — thiếu nửa điều kiện enforcement thật
  // (assertNotSelfDecidingWorkflowItem(), applyWorkflowAction() luôn gọi CẢ 2) — khiến chính người
  // tạo/trình hồ sơ (nếu tình cờ cũng nằm trong danh sách approver bước hiện tại) vẫn nhận khoá "có hồ
  // sơ cần duyệt", bấm Duyệt thật sẽ bị 403 (thông báo giả).
  await run.run('computeMyPendingApprovalKeys(): người TỰ TẢI LÊN tài liệu (uploader) KHÔNG được tính là approver dù đúng phòng ban + đúng bước duyệt — tránh thông báo giả dẫn tới bấm Duyệt bị 403', async () => {
    const appData = buildFixtureAppData();
    // id 4: duyet1 vừa là approver bước 1 (deptWorkflows['Kế Toán']) vừa là uploader (creatorField
    // thật của docs, xem CREATE_MODULE_CONFIGS.docs.creatorField ở lib/createValidation.js).
    appData.docs.push({ id: 4, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [], uploader: 'duyet1' });
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);
    assert(!keys.includes('doc:4'), 'PHẢI loại doc:4 — duyet1 là người tải lên, không được tự duyệt dù đúng bước');
    assert(keys.includes('doc:1'), 'đối chứng: doc:1 (uploader khác, không có field uploader trong fixture gốc) vẫn nhận bình thường');
  });

  await run.run('computeMyPendingApprovalKeys(): 6 module/nhánh QUYỀN PHẲNG (không theo bước) đều đúng', async () => {
    const appData = buildFixtureAppData();
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);

    assert(keys.includes('meeting:81'), 'phải gồm meeting:81 (meetingApprove=true)');
    assert(keys.includes('internalShare:91'), 'phải gồm internalShare:91 (SHARE + PENDING, internalPostApprove=true)');
    assert(keys.includes('flaggedComment:92:9201'), 'phải gồm flaggedComment:92:9201 (bình luận bị gắn cờ, DÙ bài viết đã APPROVED)');
    assert(keys.includes('license:101'), 'phải gồm license:101 (licenseApprove=true)');
    // payment:111 (PENDING) đã chuyển sang test "7 module dept-workflow" ở trên (paymentDeptWorkflows).
    // Chỉ payment:112 (NEED_INFO) còn giữ nguyên cờ phẳng paymentManage ở đây.
    assert(keys.includes('payment:112'), 'phải gồm payment:112 (NEED_INFO, vẫn dùng cờ phẳng paymentManage)');
    assert(keys.includes('itPriceEmergencyReject:52'), 'phải gồm itPriceEmergencyReject:52 (mục riêng, KHÔNG lệ thuộc status chính APPROVED)');
    assert(keys.includes('operationOrderReceipt:122'), 'phải gồm operationOrderReceipt:122 (đơn HO, duyet1 có scope HO trong operationOrderReceiptManage)');
    assert(!keys.includes('operationOrderReceipt:123'), 'PHẢI loại operationOrderReceipt:123 (đơn STORE, duyet1 không có scope siêu thị đó)');
  });

  await run.run('computeMyPendingApprovalKeys(): outsider (không có quyền/không đúng phòng ban nào) trả về RỖNG', async () => {
    const appData = buildFixtureAppData();
    const keys = computeMyPendingApprovalKeys(OUTSIDER, appData);
    assertEqual(keys.length, 0, 'người không nằm trong bất kỳ luồng duyệt nào phải nhận mảng rỗng: ' + JSON.stringify(keys));
  });

  // 11/2026 (quyết định của người dùng): canApproveStep() đã bỏ bypass admin — Approval Hub giờ chỉ
  // báo cho admin đúng những hồ sơ admin THẬT SỰ có tên trong approvers[bước], không còn "admin thấy
  // mọi hồ sơ mọi phòng ban" nữa (tránh gợi ý sai: admin bấm Duyệt sẽ bị 403 nếu không có tên thật).
  await run.run('computeMyPendingApprovalKeys(): admin KHÔNG CÒN được tính là approver hợp lệ cho hồ sơ không có tên mình (đã bỏ admin-bypass ở canApproveStep())', async () => {
    const appData = buildFixtureAppData();
    const admin = { username: 'admin1', name: 'Admin', dept: 'Ban Giám Đốc', perms: { admin: true } };
    const keys = computeMyPendingApprovalKeys(admin, appData);
    assert(!keys.includes('doc:2'), 'admin KHÔNG có tên trong approvers[bước] của doc:2 -> không còn được gợi ý nữa');
  });

  await run.run('computeMyPendingApprovalKeys(): kết quả LUÔN đã sắp xếp + không trùng lặp', async () => {
    const appData = buildFixtureAppData();
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);
    const sorted = [...keys].sort();
    assertEqual(JSON.stringify(keys), JSON.stringify(sorted), 'mảng trả về phải đã sắp xếp sẵn (client so sánh signature theo thứ tự cố định)');
    assertEqual(keys.length, new Set(keys).size, 'không được có khoá trùng lặp');
  });

  await run.run('computeMyPendingApprovalKeys(user=null hoặc appData rỗng) không throw, trả về mảng rỗng', async () => {
    assertEqual(computeMyPendingApprovalKeys(null, buildFixtureAppData()).length, 0, 'user null -> rỗng');
    assertEqual(computeMyPendingApprovalKeys(DUYET1, {}).length, 0, 'appData rỗng (mọi collection undefined) không được throw');
  });

  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026) — kiểm cả 2 chiều của bug cũ:
  //   (a) approver được liệt kê ĐÚNG theo paymentDeptWorkflows nhưng KHÔNG có cờ phẳng paymentManage ->
  //       trước đây KHÔNG BAO GIỜ nhận khoá "payment:<id>" (không có thông báo hồ sơ mới cần duyệt).
  //   (b) người có cờ phẳng paymentManage nhưng KHÔNG được liệt kê ở đúng bước duyệt của phòng ban đó ->
  //       trước đây VẪN nhận khoá cho MỌI đề nghị company-wide (thông báo giả — bấm vào sẽ bị 403).
  await run.run('computeMyPendingApprovalKeys(): approver theo bước (KHÔNG có paymentManage) PHẢI nhận khoá payment:<id> cho hồ sơ PENDING đúng phòng ban', async () => {
    const appData = buildFixtureAppData();
    const stepOnlyApprover = { username: 'ketoan.buoc', name: 'Kế Toán Chỉ Theo Bước', dept: 'Kế Toán', perms: {} };
    appData.paymentDeptWorkflows = { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['ketoan.buoc'] } } };
    const keys = computeMyPendingApprovalKeys(stepOnlyApprover, appData);
    assert(keys.includes('payment:111'), 'approver chỉ được liệt kê theo bước (không có paymentManage) vẫn phải nhận khoá payment:111');
    assert(!keys.includes('payment:112'), 'PHẢI KHÔNG nhận payment:112 (NEED_INFO chỉ dành cho cờ phẳng paymentManage, người này không có)');
  });

  await run.run('computeMyPendingApprovalKeys(): có paymentManage nhưng KHÔNG đúng phòng ban/không được liệt kê ở bước duyệt -> KHÔNG nhận khoá payment:<id> PENDING (tránh thông báo giả)', async () => {
    const appData = buildFixtureAppData();
    appData.paymentDeptWorkflows = { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['ai.do.khac'] } } };
    const flatOnlyManager = { username: 'ketoan.co.quyen', name: 'Có Quyền Nhưng Không Đúng Bước', dept: 'Nhân Sự', perms: { paymentManage: true } };
    const keys = computeMyPendingApprovalKeys(flatOnlyManager, appData);
    assert(!keys.includes('payment:111'), 'PHẢI KHÔNG nhận payment:111 — có paymentManage nhưng khác phòng ban VÀ không được liệt kê ở bước duyệt (tránh thông báo giả dẫn tới bấm vào bị 403)');
    assert(keys.includes('payment:112'), 'vẫn nhận payment:112 (NEED_INFO) vì có cờ phẳng paymentManage, không đổi hành vi cũ cho nhánh này');
  });

  // LỖI ĐÃ VÁ (re-audit lần 6, mức Cao — "approvalAggregator canApproveMeeting lỗi thời"): mirror CŨ
  // canApproveMeeting(user) (đã XOÁ) chỉ kiểm quyền PHẲNG (admin/meetingApprove) cho CẢ hồ sơ, bỏ sót
  // CẢ 2 nhánh của canDecideMeeting() THẬT (lib/recordActions.js, hàm gác route "approve" thật ở
  // routes/meetingActions.js) — (a) tự loại trừ chính người tạo lịch họp; (b) cấu hình RIÊNG theo phòng
  // ban (meetingDeptWorkflows). 3 scenario dưới đây khớp đúng cặp scenario payment:<id>/paymentDeptWorkflows
  // ngay trên — cùng lớp lỗi, module khác.
  await run.run('computeMyPendingApprovalKeys(): tự mình đặt lịch họp (creator) KHÔNG được tính là approver dù có meetingApprove — tránh thông báo giả dẫn tới bấm Duyệt bị 403', async () => {
    const appData = buildFixtureAppData();
    appData.meetings.push({ id: 82, dept: 'Kế Toán', status: 'PENDING', creator: 'duyet1' });
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);
    assert(!keys.includes('meeting:82'), 'PHẢI KHÔNG nhận meeting:82 — duyet1 chính là người tạo lịch họp này');
    assert(keys.includes('meeting:81'), 'meeting:81 (không phải do duyet1 tạo) vẫn phải nhận như cũ');
  });

  // 11/2026: nhánh meetingDeptWorkflows ĐÃ BỊ GỠ hoàn toàn khỏi canDecideMeeting() (theo yêu cầu người
  // dùng "bỏ luôn quy trình phòng họp cho đỡ nhầm") — scenario dưới đây đảo ngược lại kỳ vọng gốc: dữ
  // liệu meetingDeptWorkflows cũ (nếu có) không còn tác dụng gì, approver chỉ được gán riêng theo phòng
  // ban (không giữ meetingApprove) KHÔNG còn nhận được khoá nữa.
  await run.run('computeMyPendingApprovalKeys(): 11/2026 — approver CHỈ được gán theo meetingDeptWorkflows CŨ (KHÔNG có meetingApprove) KHÔNG còn nhận khoá meeting:<id> nữa (đã bỏ hẳn nhánh này)', async () => {
    const appData = buildFixtureAppData();
    appData.meetingDeptWorkflows = { 'Kế Toán': { workflowId: 'WF_1STEP', approvers: { 1: ['phonghop.buoc'] } } };
    const stepOnlyApprover = { username: 'phonghop.buoc', name: 'Duyệt Phòng Họp Chỉ Theo Bước', dept: 'Kế Toán', perms: {} };
    const keys = computeMyPendingApprovalKeys(stepOnlyApprover, appData);
    assert(!keys.includes('meeting:81'), 'KHÔNG còn nhận khoá meeting:81 — dữ liệu meetingDeptWorkflows cũ không còn tác dụng, chỉ meetingApprove mới tính');
  });

  await run.run('computeMyPendingApprovalKeys(): meetingApprove nhưng KHÔNG phải người tạo lịch họp -> vẫn nhận bình thường (đối chứng, không chặn nhầm)', async () => {
    const appData = buildFixtureAppData();
    appData.meetings.push({ id: 83, dept: 'Kế Toán', status: 'PENDING', creator: 'nguoi.khac' });
    const keys = computeMyPendingApprovalKeys(DUYET1, appData);
    assert(keys.includes('meeting:83'), 'duyet1 KHÔNG phải người tạo lịch họp 83 -> vẫn phải nhận khoá bình thường');
  });

  // LỖI ĐÃ VÁ (re-audit lần 7, mức Thấp — "approvalAggregator 3 luồng mới (uniform/shiftSwap) thiếu
  // loại trừ tự-liên-quan"): 3 khối uniformPeriod/uniformTransfer/shiftSwapRequest trước đây CHỈ kiểm
  // quyền PHẲNG, không loại trừ chính người tạo/yêu cầu/nhận ca — cùng lớp lỗi với meeting:<id> ở trên
  // nhưng ở 3 module khác. Nay gọi thẳng assertNotSelfDecidingUniformTransfer()/assertShiftSwapApprover()
  // (hàm enforcement thật). (Khối uniformPeriod — tab "Kỳ Cấp Phát" cũ — đã GỠ HẲN khỏi
  // computeMyPendingApprovalKeys() cùng lib/approvalAggregator.js, 12/2026, nên scenario self-exclude
  // riêng cho uniformPeriod đã bỏ theo, chỉ còn giữ scenario uniformTransfer ngay dưới.)
  const UNIFORM_APPROVER = {
    username: 'dongphuc.duyet', name: 'Duyệt Đồng Phục', dept: 'Hành Chính',
    perms: { uniformApprove: true }
  };
  await run.run('computeMyPendingApprovalKeys(): tự tạo yêu cầu điều chuyển kho đồng phục (requestedBy) KHÔNG được tính dù có uniformApprove — tránh thông báo giả dẫn tới bấm Duyệt bị 403', async () => {
    const appData = buildFixtureAppData();
    appData.uniformTransfers = [
      { id: 211, status: 'PENDING_APPROVAL', requestedBy: 'dongphuc.duyet' },
      { id: 212, status: 'PENDING_APPROVAL', requestedBy: 'nguoi.khac' }
    ];
    const keys = computeMyPendingApprovalKeys(UNIFORM_APPROVER, appData);
    assert(!keys.includes('uniformTransfer:211'), 'PHẢI KHÔNG nhận uniformTransfer:211 — dongphuc.duyet chính là người yêu cầu điều chuyển này');
    assert(keys.includes('uniformTransfer:212'), 'đối chứng: uniformTransfer:212 (người yêu cầu khác) vẫn phải nhận bình thường');
  });

  const SIEUTHI_APPROVER = {
    username: 'quanly.sieuthi', name: 'Quản Lý Siêu Thị ABC', dept: 'Siêu Thị ABC', posType: 'STORE', jobTitle: 'Giám đốc siêu thị', active: true,
    perms: {}
  };
  // Người duyệt đổi ca lấy theo Quy Trình Duyệt: siêu thị mặc định là Giám đốc siêu thị cùng siêu thị với người xin đổi (v33.28 bỏ quyền hrShiftSwapApprove).
  const swapUsers = (creatorDept = 'Siêu Thị ABC') => [SIEUTHI_APPROVER, { username: 'nguoi.khac', dept: creatorDept, posType: 'STORE', active: true, perms: {} }, { username: 'quanly.cu', dept: 'Siêu Thị ABC', posType: 'STORE', active: true, perms: { hrShiftSwapApprove: true } }];
  await run.run('computeMyPendingApprovalKeys(): tự tạo yêu cầu đổi ca (creator) KHÔNG được tính dù là Giám đốc siêu thị — tránh thông báo giả dẫn tới bấm Duyệt bị 403', async () => {
    const appData = buildFixtureAppData();
    appData.users = swapUsers(); appData.shiftRoster = [{ id: 301, storeCode: 'Siêu Thị ABC' }];
    appData.employeeProfiles = [{ employeeCode: 'EMP-TARGET', username: 'nhanvien.target' }];
    appData.shiftSwapRequests = [
      { id: 221, status: 'PENDING', requesterRosterId: 301, creator: 'quanly.sieuthi', targetEmployeeCode: 'EMP-TARGET' }
    ];
    const keys = computeMyPendingApprovalKeys(SIEUTHI_APPROVER, appData);
    assert(!keys.includes('shiftSwapRequest:221'), 'PHẢI KHÔNG nhận shiftSwapRequest:221 — quanly.sieuthi chính là người tạo yêu cầu đổi ca này');
  });

  await run.run('computeMyPendingApprovalKeys(): chính mình là người NHẬN ca (targetEmployeeCode) của yêu cầu đổi ca KHÔNG được tính dù là Giám đốc siêu thị — tránh thông báo giả dẫn tới bấm Duyệt bị 403', async () => {
    const appData = buildFixtureAppData();
    appData.users = swapUsers(); appData.shiftRoster = [{ id: 301, storeCode: 'Siêu Thị ABC' }];
    appData.employeeProfiles = [{ employeeCode: 'EMP-MANAGER', username: 'quanly.sieuthi' }];
    appData.shiftSwapRequests = [
      { id: 222, status: 'PENDING', requesterRosterId: 301, creator: 'nguoi.khac', targetEmployeeCode: 'EMP-MANAGER' }
    ];
    const keys = computeMyPendingApprovalKeys(SIEUTHI_APPROVER, appData);
    assert(!keys.includes('shiftSwapRequest:222'), 'PHẢI KHÔNG nhận shiftSwapRequest:222 — quanly.sieuthi chính là người NHẬN ca của yêu cầu này');
  });

  await run.run('computeMyPendingApprovalKeys(): Giám đốc siêu thị đúng siêu thị, KHÔNG phải creator/target -> vẫn nhận bình thường (đối chứng, không chặn nhầm)', async () => {
    const appData = buildFixtureAppData();
    appData.users = swapUsers(); appData.shiftRoster = [{ id: 301, storeCode: 'Siêu Thị ABC' }];
    appData.employeeProfiles = [{ employeeCode: 'EMP-TARGET', username: 'nhanvien.target' }];
    appData.shiftSwapRequests = [
      { id: 223, status: 'PENDING', requesterRosterId: 301, creator: 'nguoi.khac', targetEmployeeCode: 'EMP-TARGET' }
    ];
    const keys = computeMyPendingApprovalKeys(SIEUTHI_APPROVER, appData);
    assert(keys.includes('shiftSwapRequest:223'), 'quanly.sieuthi không phải creator/target -> vẫn phải nhận khoá bình thường');
    assert(!computeMyPendingApprovalKeys(appData.users[2], appData).includes('shiftSwapRequest:223'), 'chỉ còn quyền cũ hrShiftSwapApprove, không có tên trong quy trình -> không nhận');
  });

  await run.run('computeMyPendingApprovalKeys(): Giám đốc siêu thị KHÁC siêu thị (roster.storeCode khác dept) -> KHÔNG nhận, dù không phải creator/target (đối chứng regression, không liên quan tự-liên-quan)', async () => {
    const appData = buildFixtureAppData();
    appData.users = swapUsers('Siêu Thị XYZ'); appData.shiftRoster = [{ id: 301, storeCode: 'Siêu Thị XYZ' }];
    appData.employeeProfiles = [{ employeeCode: 'EMP-TARGET', username: 'nhanvien.target' }];
    appData.shiftSwapRequests = [
      { id: 224, status: 'PENDING', requesterRosterId: 301, creator: 'nguoi.khac', targetEmployeeCode: 'EMP-TARGET' }
    ];
    const keys = computeMyPendingApprovalKeys(SIEUTHI_APPROVER, appData);
    assert(!keys.includes('shiftSwapRequest:224'), 'PHẢI KHÔNG nhận shiftSwapRequest:224 — roster thuộc siêu thị khác, quanly.sieuthi không có quyền trên siêu thị đó');
  });

  // LỖI ĐÃ VÁ (re-audit lần 10, mức Thấp — "Approval Hub thiếu loại trừ tự-liên-quan cho Đào Tạo-huỷ"):
  // khối trainingCancel trước đây CHỈ kiểm quyền PHẲNG (admin/trainingManage), không loại trừ chính
  // người gửi yêu cầu huỷ (r.creator) — mirror đúng assertNotSelfInTrainingAction() (lib/recordActions.js,
  // server ÁP DỤNG THẬT ở approveCancelTrainingRegistration()/rejectCancelTrainingRegistration() — chặn
  // CỨNG, không có ngoại lệ admin).
  const TRAINING_MANAGER = {
    username: 'daotao.quanly', name: 'Quản Lý Đào Tạo', dept: 'Nhân Sự',
    perms: { trainingManage: true }
  };
  await run.run('computeMyPendingApprovalKeys(): tự gửi yêu cầu huỷ đăng ký lớp học (creator) KHÔNG được tính dù có trainingManage — tránh thông báo giả dẫn tới bấm Duyệt Huỷ bị 403', async () => {
    const appData = buildFixtureAppData();
    appData.trainingRegistrations = [
      { id: 231, creator: 'daotao.quanly', creatorName: 'Quản Lý Đào Tạo', pendingCancellation: { requestedAt: '2026-01-01' } },
      { id: 232, creator: 'nguoi.khac', creatorName: 'Người Khác', pendingCancellation: { requestedAt: '2026-01-01' } }
    ];
    const keys = computeMyPendingApprovalKeys(TRAINING_MANAGER, appData);
    assert(!keys.includes('trainingCancel:231'), 'PHẢI KHÔNG nhận trainingCancel:231 — daotao.quanly chính là người gửi yêu cầu huỷ này');
    assert(keys.includes('trainingCancel:232'), 'đối chứng: trainingCancel:232 (người gửi khác) vẫn phải nhận bình thường');
  });

  await run.run('computeMyPendingApprovalKeys(): tự gửi yêu cầu huỷ đăng ký lớp học (creator) KHÔNG được tính dù LÀ ADMIN — khớp đúng assertNotSelfInTrainingAction() không có ngoại lệ admin', async () => {
    const appData = buildFixtureAppData();
    appData.trainingRegistrations = [
      { id: 233, creator: 'admin1', creatorName: 'Admin', pendingCancellation: { requestedAt: '2026-01-01' } }
    ];
    const adminUser = { username: 'admin1', name: 'Admin', dept: 'Nhân Sự', perms: { admin: true } };
    const keys = computeMyPendingApprovalKeys(adminUser, appData);
    assert(!keys.includes('trainingCancel:233'), 'PHẢI KHÔNG nhận trainingCancel:233 — admin1 chính là người gửi yêu cầu huỷ này, không có ngoại lệ admin');
  });

  await run.run('computeMyPendingApprovalKeys(): trainingManage, KHÔNG phải creator -> vẫn nhận bình thường (đối chứng, không chặn nhầm)', async () => {
    const appData = buildFixtureAppData();
    appData.trainingRegistrations = [
      { id: 234, creator: 'nguoi.khac', creatorName: 'Người Khác', pendingCancellation: { requestedAt: '2026-01-01' } }
    ];
    const keys = computeMyPendingApprovalKeys(TRAINING_MANAGER, appData);
    assert(keys.includes('trainingCancel:234'), 'daotao.quanly không phải creator -> vẫn phải nhận khoá bình thường');
  });
}

// ==========================================================================
// PHẦN B — GET /api/approvals/pending-signature: router express THẬT, chỉ giả lập lib/appData.js +
// lib/recordStore.js (tầng lưu trữ) + lib/auth.js (middleware xác thực) — không cần SQL Server thật.
// ==========================================================================
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

let CURRENT_USERNAME = null; // null = chưa đăng nhập, mirror requireAuth thật trả 401
const USERS = [DUYET1, OUTSIDER];

// state: đúng những gì routes/approvals.js thực sự đọc — phần map cấu hình (dbo.AppData) qua
// getAllAppDataWithVersionsCached(), phần collection hồ sơ (dbo.Records) qua getAllForCollectionCached().
let APP_DATA_STATE;
function resetAppDataState() {
  APP_DATA_STATE = buildFixtureAppData();
}
resetAppDataState();

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key in APP_DATA_STATE ? APP_DATA_STATE[key] : null),
  getAppDataValueWithVersion: async (key) => ({ value: APP_DATA_STATE[key] ?? null, version: 'v-test' }),
  // getAllAppDataWithVersionsCached(): chỉ CÁC MAP CẤU HÌNH còn nằm trong dbo.AppData thật sự cần cho
  // route này (collection hồ sơ KHÔNG nằm ở đây — đã migrate sang dbo.Records, xem stub recordStore
  // bên dưới) — thiếu field nào so với thật cũng không sao vì computeMyPendingApprovalKeys() tự "|| {}"/
  // "|| []" an toàn ở mọi nhánh đọc appData.
  getAllAppDataWithVersionsCached: async () => ({ data: { ...APP_DATA_STATE }, versions: {} }),
  setAppDataValue: async (key, value) => { APP_DATA_STATE[key] = value; },
  setAppDataValueIfVersionMatches: async (key, value) => { APP_DATA_STATE[key] = value; return { conflict: false, version: 'v-test-2' }; },
  withLockedAppDataValue: async (key, fn) => { APP_DATA_STATE[key] = await fn(APP_DATA_STATE[key]); return APP_DATA_STATE[key]; }
});

stubModule('lib/recordStore', {
  // budgetEntries vẫn thật sự là MIGRATED_COLLECTIONS ở production (dữ liệu lịch sử, chưa xoá khỏi
  // dbo.Records) — bỏ khỏi Set này CHỈ vì routes/approvals.js (RECORD_COLLECTIONS_NEEDED) không còn cần
  // đọc nó nữa sau bản vá này, không liên quan gì tới việc nó đã migrate hay chưa ở tầng lưu trữ thật.
  MIGRATED_COLLECTIONS: new Set([
    'docs', 'submissions', 'carRegs', 'officeReqs', 'vppRegistrations', 'itPriceApprovals',
    'contracts', 'meetings', 'internalPosts', 'licenses', 'paymentRequests',
    'operationOrders', 'operationStoreOpenings', 'operationRepairs'
  ]),
  getAllForCollectionCached: async (collection) => APP_DATA_STATE[collection] || []
});

stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    if (!CURRENT_USERNAME) return res.status(401).json({ error: 'Chưa đăng nhập' });
    const fresh = USERS.find(u => u.username === CURRENT_USERNAME);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, admin: !!fresh.perms?.admin };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async (p) => `hashed:${p}`,
  isBcryptHash: (v) => String(v || '').startsWith('hashed:'),
  validatePin: () => null
});

const express = require('express');
const approvalsRoutes = require('../routes/approvals');

let PORT = 0;
function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/approvals', approvalsRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function api(method, urlPath, asUsername) {
  CURRENT_USERNAME = asUsername === undefined ? CURRENT_USERNAME : asUsername;
  const res = await fetch(`http://127.0.0.1:${PORT}${urlPath}`, { method });
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  return { status: res.status, body };
}

async function runPartB(run) {
  const server = await startApp();
  try {
    await run.run('GET /api/approvals/pending-signature KHÔNG có phiên đăng nhập -> 401', async () => {
      const res = await api('GET', '/api/approvals/pending-signature', null);
      assertEqual(res.status, 401, 'phải từ chối khi chưa đăng nhập');
    });

    await run.run('GET /api/approvals/pending-signature với phiên hợp lệ -> 200, trả { count, keys } khớp fixture', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assertEqual(res.status, 200, 'phải trả 200 cho phiên hợp lệ');
      assert(Array.isArray(res.body.keys), 'body.keys phải là mảng');
      assertEqual(res.body.count, res.body.keys.length, 'count phải khớp đúng độ dài keys');
      assert(res.body.keys.includes('doc:1'), 'keys phải gồm doc:1, khớp computeMyPendingApprovalKeys() gọi trực tiếp ở Phần A');
    });

    await run.run('outsider gọi cùng endpoint -> 200 nhưng keys RỖNG (khác hẳn duyet1, chứng minh lọc theo ĐÚNG người gọi, không lộ chéo)', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'khong.duyet');
      assertEqual(res.status, 200);
      assertEqual(res.body.keys.length, 0, JSON.stringify(res.body));
    });

    // ==========================================================================
    // "Việc B" (MỚI, 11/2026) — budgetSignature: KHÔNG gộp vào 'keys'/'count' (Ngân Sách vẫn ngoài Hộp Thư
    // Phê Duyệt, quyết định v23.0 giữ nguyên), nhưng PHẢI có mặt trong body để client (core.js
    // runApprovalPollTick()) phát hiện thay đổi dòng Đề Xuất và tự vẽ lại đúng tab "✅ Duyệt" Ngân Sách.
    // ==========================================================================
    await run.run('budgetSignature: duyet1 (có budgetManage) nhận chữ ký KHÔNG RỖNG, chỉ gồm dòng PROPOSED (501), KHÔNG gồm dòng APPROVED (502)', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assertEqual(res.status, 200);
      assert(typeof res.body.budgetSignature === 'string', 'body.budgetSignature phải là chuỗi');
      assert(res.body.budgetSignature.includes('501'), 'chữ ký phải gồm id dòng PROPOSED (501): ' + res.body.budgetSignature);
      assert(!res.body.budgetSignature.includes('502'), 'chữ ký KHÔNG được gồm id dòng APPROVED (502, không phải PROPOSED): ' + res.body.budgetSignature);
      assert(!res.body.keys.some(k => k.startsWith('budget')), 'budgetSignature KHÔNG được gộp vào keys/count của Hộp Thư Phê Duyệt (quyết định v23.0)');
    });

    await run.run('budgetSignature: outsider (KHÔNG budgetManage/admin) nhận chữ ký RỖNG dù CÓ dòng PROPOSED tồn tại', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'khong.duyet');
      assertEqual(res.status, 200);
      assertEqual(res.body.budgetSignature, '', 'outsider không có quyền budgetManage/admin -> budgetSignature phải rỗng');
    });

    await run.run('budgetSignature: thêm 1 dòng PROPOSED mới -> chữ ký đổi (trigger đúng khuôn add-rồi-resolve ở keys)', async () => {
      resetAppDataState();
      const r0 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      APP_DATA_STATE.budgetLines.push({ id: 503, dept: 'Kế Toán', stage: 'PROPOSED', status: 'SUBMITTED' });
      const r1 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assert(r1.body.budgetSignature !== r0.body.budgetSignature, 'thêm 1 dòng Đề Xuất mới phải đổi budgetSignature');
      assert(r1.body.budgetSignature.includes('503'), 'chữ ký mới phải gồm id dòng vừa thêm (503): ' + r1.body.budgetSignature);
    });

    // ==========================================================================
    // itSupportSignature (MỚI, 11/2026, phản hồi người dùng — "đội Hỗ Trợ IT phải nhìn vào màn Phê Duyệt
    // Giá/Yêu Cầu Hỗ Trợ IT để hỗ trợ, cứ phải tự ấn refresh mới thấy ticket/yêu cầu mới"): cùng khuôn
    // budgetSignature ở trên — KHÔNG gộp vào 'keys'/'count' (itSupportTickets không phải quy trình phê
    // duyệt có 1 approver riêng cho từng hồ sơ), nhưng PHẢI có mặt trong body để client (core.js
    // runApprovalPollTick()) phát hiện ticket mới/đổi trạng thái và tự vẽ lại màn "🎫 Yêu Cầu Hỗ Trợ IT".
    // ==========================================================================
    await run.run('itSupportSignature: duyet1 (có itManage) nhận chữ ký KHÔNG RỖNG, chỉ gồm ticket CÒN MỞ (601, TODO), KHÔNG gồm ticket ĐÃ ĐÓNG (602, DONE)', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assertEqual(res.status, 200);
      assert(typeof res.body.itSupportSignature === 'string', 'body.itSupportSignature phải là chuỗi');
      assert(res.body.itSupportSignature.includes('601'), 'chữ ký phải gồm id ticket còn mở (601): ' + res.body.itSupportSignature);
      assert(!res.body.itSupportSignature.includes('602'), 'chữ ký KHÔNG được gồm id ticket đã đóng (602, DONE): ' + res.body.itSupportSignature);
      assert(!res.body.keys.some(k => k.startsWith('itTicket')), 'itSupportSignature KHÔNG được gộp vào keys/count của Hộp Thư Phê Duyệt (ticket helpdesk không đi qua đó)');
    });

    await run.run('itSupportSignature: outsider (KHÔNG itManage/admin) nhận chữ ký RỖNG dù CÓ ticket đang mở', async () => {
      resetAppDataState();
      const res = await api('GET', '/api/approvals/pending-signature', 'khong.duyet');
      assertEqual(res.status, 200);
      assertEqual(res.body.itSupportSignature, '', 'outsider không có quyền itManage/admin -> itSupportSignature phải rỗng');
    });

    await run.run('permSignature (v33.13): Quản Trị đổi quyền của mình thì chữ ký đổi, không đổi thì giữ nguyên', async () => {
      const get = async () => (await api('GET', '/api/approvals/pending-signature', OUTSIDER.username)).body.permSignature, saved = OUTSIDER.perms;
      const a = await get(); assert(/^[0-9a-f]{16}$/.test(a), a); assertEqual(await get(), a);
      try { OUTSIDER.perms = { ...saved, moduleAccess: { hrPayroll: false } }; assert((await get()) !== a, 'đổi quyền phải đổi chữ ký'); } finally { OUTSIDER.perms = saved; }
      assertEqual(await get(), a);
    });

    await run.run('itSupportSignature: thêm 1 ticket TODO mới -> chữ ký đổi (nhân viên khác vừa gửi yêu cầu)', async () => {
      resetAppDataState();
      const r0 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      APP_DATA_STATE.itSupportTickets.push({ id: 603, dept: 'Nhân Sự', status: 'TODO' });
      const r1 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assert(r1.body.itSupportSignature !== r0.body.itSupportSignature, 'thêm 1 ticket mới phải đổi itSupportSignature');
      assert(r1.body.itSupportSignature.includes('603'), 'chữ ký mới phải gồm id ticket vừa thêm (603): ' + r1.body.itSupportSignature);
    });

    await run.run('itSupportSignature: 1 nhân viên IT KHÁC nhận xử lý ticket 601 (TODO -> DOING) -> chữ ký đổi dù vẫn CÙNG 1 ticket, không có ticket mới nào', async () => {
      resetAppDataState();
      const r0 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      const t = APP_DATA_STATE.itSupportTickets.find(x => x.id === 601);
      t.status = 'DOING'; t.assignee = 'it.staff.khac';
      const r1 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      assert(r1.body.itSupportSignature !== r0.body.itSupportSignature, 'người KHÁC nhận xử lý ticket phải đổi itSupportSignature (để màn Yêu Cầu Hỗ Trợ IT của mọi nhân viên IT tự cập nhật "đã có người nhận")');
    });

    // ==========================================================================
    // Kịch bản cốt lõi: ĐẾM giữ nguyên nhưng NỘI DUNG đổi hẳn (1 hồ sơ được xử lý xong ĐÚNG LÚC 1 hồ sơ
    // khác mới phát sinh) — client (core.js runApprovalPollTick()) PHẢI phát hiện ra đây LÀ 1 thay đổi
    // thật (so KHOÁ, không so ĐẾM). Test này gọi lại đúng route thật ở 3 mốc và so sánh chữ ký (keys nối
    // chuỗi, cùng cách core.js làm) để khẳng định: (1) thêm 1 hồ sơ mới -> tăng đếm + đổi chữ ký; (2) xử
    // lý xong hồ sơ CŨ trong khi hồ sơ MỚI vẫn còn đó -> đếm quay VỀ ĐÚNG SỐ BAN ĐẦU nhưng chữ ký VẪN
    // KHÁC chữ ký ban đầu (vì là 2 hồ sơ khác nhau).
    // ==========================================================================
    await run.run('add-rồi-resolve: đếm quay về số ban đầu nhưng chữ ký (signature) đổi ở CẢ 2 mốc', async () => {
      resetAppDataState();
      const r0 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      const sig0 = r0.body.keys.join('|');
      const count0 = r0.body.count;

      // Mốc 1: thêm 1 doc PENDING mới mà duyet1 duyệt được -> đếm TĂNG, chữ ký đổi.
      APP_DATA_STATE.docs.push({ id: 999, dept: 'Kế Toán', status: 'PENDING', currentStep: 1, history: [] });
      const r1 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      const sig1 = r1.body.keys.join('|');
      assertEqual(r1.body.count, count0 + 1, 'đếm phải tăng đúng 1 sau khi thêm 1 hồ sơ mới');
      assert(sig1 !== sig0, 'chữ ký phải đổi ngay khi có hồ sơ mới');
      assert(r1.body.keys.includes('doc:999'), 'khoá của hồ sơ mới phải xuất hiện: ' + JSON.stringify(r1.body.keys));

      // Mốc 2: hồ sơ CŨ (doc:1) được xử lý xong (APPROVED) trong khi doc:999 (mới) vẫn PENDING -> đếm
      // quay VỀ ĐÚNG count0 (1 hồ sơ rời khỏi danh sách, 1 hồ sơ khác đã có mặt từ mốc 1) NHƯNG đây
      // KHÔNG PHẢI "không có gì đổi" — chữ ký PHẢI khác chữ ký gốc sig0 (nội dung là doc:999, không phải
      // doc:1 nữa), đây chính là trường hợp mà so ĐẾM đơn thuần sẽ bỏ sót.
      APP_DATA_STATE.docs.find(d => d.id === 1).status = 'APPROVED';
      const r2 = await api('GET', '/api/approvals/pending-signature', 'duyet1');
      const sig2 = r2.body.keys.join('|');
      assertEqual(r2.body.count, count0, 'đếm phải quay về ĐÚNG số ban đầu (count0) sau khi 1 hồ sơ cũ xử lý xong, 1 hồ sơ mới đã có mặt');
      assert(sig2 !== sig0, 'chữ ký PHẢI khác chữ ký GỐC dù đếm bằng nhau — nội dung thực sự khác (doc:1 rời đi, doc:999 vẫn còn)');
      assert(!r2.body.keys.includes('doc:1'), 'doc:1 đã APPROVED, không còn trong danh sách');
      assert(r2.body.keys.includes('doc:999'), 'doc:999 vẫn PENDING, vẫn phải còn trong danh sách');
    });

  } finally {
    server.close();
  }
}

async function main() {
  const run = createRunner();
  await runPartA(run);
  await runPartB(run);
  run.summary();
}

main().catch(e => {
  console.error('FATAL:', e && e.stack || e);
  process.exitCode = 1;
});
