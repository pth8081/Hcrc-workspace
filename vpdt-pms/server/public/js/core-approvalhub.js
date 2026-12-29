// ==========================================
// ✅ PHÊ DUYỆT — HỘP THƯ DUYỆT TỔNG HỢP — tách khỏi core.js (Hạ tầng: tách JS client, đợt 6). Xem
// canAccessApprovalHub() (còn ở core.js) + HTML #approvalHubSection. Thuần cơ học, không đổi 1 dòng
// logic — mọi hàm ở đây (getMyPendingApprovals/renderApprovalHub/...) chỉ được GỌI bên trong thân hàm
// khác (nút bấm, refreshApprovalSurfaces() ở nơi khác gọi tới) nên không phát sinh phụ thuộc thứ tự
// nạp file dù nằm sau core.js. updateInternalShareBadge() (đếm Góc Chia Sẻ) gộp theo cùng vì luôn được
// gọi chung 1 nhịp với updateApprovalHubBadge() ngay bên trên nó (làm mới mọi badge nav 1 lượt).
// ==========================================

// ==========================================
// ✅ PHÊ DUYỆT — HỘP THƯ DUYỆT TỔNG HỢP (xem canAccessApprovalHub() + HTML #approvalHubSection).
// Điều kiện lọc từng hồ sơ ("đúng người này được duyệt NGAY BÂY GIỜ") COPY Y HỆT điều kiện canApprove
// đang dùng ở render function gốc của module đó (không tạo logic duyệt mới ở đây) — nút Duyệt/Từ chối
// bên dưới cũng gọi THẲNG lại đúng hàm xử lý gốc (approveDoc/openProcessSubmissionModal/...), nên
// không có rủi ro lệch hành vi hay side-effect (email, chuyển bước, tự tạo Công việc...) giữa duyệt ở
// Hub và duyệt tại module gốc — Hub thuần là 1 lớp UI tổng hợp, không đụng gì tới lib/workflowEngine.js.
// ==========================================

// Mảng steps thống nhất từ 1 wfConfig — Văn bản trình đã tự resolve sẵn .steps (xem
// resolveSubmissionWorkflow()), còn Tài liệu/Xe/Văn phòng/VPP chỉ có .workflowId nên phải tra thêm
// DB.workflows (mirror đúng cách buildDocRowHTML()/buildContractRowHTML() đang làm).
function resolveWfStepsForHub(wfConfig) {
  if (!wfConfig) return [];
  if (wfConfig.steps) return wfConfig.steps;
  const wf = DB.workflows.find(w => w.id === wfConfig.workflowId);
  return wf ? wf.steps : [];
}
function buildStepLabelForHub(wfConfig, currentStep) {
  const steps = resolveWfStepsForHub(wfConfig);
  const name = steps[currentStep - 1]?.name;
  // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — mọi hồ sơ trong Hub đều đang PENDING ở
  // đúng bước currentStep (chờ chính user này xử lý) nên status luôn coi là 'PENDING' ở đây — xem chú
  // thích tại getWorkflowStepProgress()/workflowStepProgressText() (core.js).
  const ratio = workflowStepProgressText({ steps }, currentStep, 'PENDING');
  return name ? `Bước ${ratio} — đang chờ: ${name}` : `Bước ${currentStep}`;
}

// Gộp toàn bộ hồ sơ PENDING mà ĐÚNG `user` được duyệt NGAY BÂY GIỜ, từ 9 module có luồng duyệt (5
// module theo BƯỚC quy trình phòng ban dùng canApproveStep + 4 module theo 1 QUYỀN PHẲNG không có
// khái niệm bước). Không có DB collection riêng — thuần đọc lại DB.* đã tải sẵn, cùng nguồn dữ liệu
// countDeptWorkflowPending()/buildDashboardCards() đang dùng cho các thẻ Dashboard.
// Badge trạng thái dùng chung cho cột "Trạng Thái" ở Approval Hub — cùng khuôn
// `<span class="px-2 py-0.5 bg-X-100 text-X-800 rounded font-bold text-xs">` đã dùng ở 10+ module khác
// (vd itPriceStatusBadge()). Đa số hồ sơ trong Approval Hub đang ở đúng 1 trạng thái "đang chờ duyệt",
// nhưng vài module đã có sẵn cờ trạng thái con hữu ích hơn (đang chờ bổ sung thông tin) nên tận dụng
// luôn thay vì hiện chung 1 nhãn vô nghĩa.
function approvalHubPendingBadge() {
  return `<span class="badge-info">⏳ Đang Chờ Duyệt</span>`;
}
function approvalHubNeedInfoBadge() {
  return `<span class="badge-warning">🟠 Chờ Bổ Sung</span>`;
}

// cfg.typeLabel (dùng ở addDeptWorkflowItems()/scan() bên dưới): chuỗi tĩnh (đa số module) HOẶC hàm
// (rec) => chuỗi — PHÁT HIỆN theo yêu cầu người dùng: 1 "type" ở Hub có thể gộp chung NHIỀU luồng phê
// duyệt khác nhau thật sự (VD itPriceApprovals gộp Bán Buôn/Bán Lẻ theo priceType, operationOrders gộp
// Đặt Hàng Tại HO/Siêu Thị theo orderLocationType) — nhãn tĩnh khiến người duyệt không phân biệt được
// đang xử lý đúng luồng nào ngay tại danh sách, phải mở từng dòng ra mới biết. Cho phép cfg.typeLabel là
// hàm nhận `rec` để tự chọn đúng nhãn theo dữ liệu bản ghi, không đổi hành vi các lời gọi đang dùng chuỗi
// tĩnh. Đặt ở module scope (không lồng trong getMyPendingApprovals()) để findPendingApprovalsForUsername()
// dùng chung được.
function resolveTypeLabel(typeLabel, rec) {
  return typeof typeLabel === 'function' ? typeLabel(rec) : typeLabel;
}

// Tra tên người gửi/trình để hiện ở Hub (11/2026, yêu cầu người dùng — "hiện thêm thông tin người gửi/
// trình để có thông tin rõ ràng hơn"). Tên field người tạo KHÔNG đồng nhất giữa các module (xem
// creatorField/creatorNameField ở lib/createValidation.js — creator/creatorName, uploader/uploaderName,
// author/authorName, createdBy/createdByName, requestedBy/requestedByName...) nên cần đúng 2 tham số
// usernameField/nameField cho TỪNG lời gọi, không đoán 1 tên field chung cho mọi loại. Ưu tiên đọc
// nameField đã lưu sẵn trên bản ghi (khỏi tốn 1 lượt tra DB.users); module nào KHÔNG lưu tên riêng (VD
// Hợp đồng — creatorNameField: null, xem chú thích tại createValidation.js) thì tra DB.users theo
// username, fallback về chính username nếu tài khoản đã bị xoá.
function resolveApprovalHubSubmitter(rec, usernameField, nameField) {
  if (!rec) return '';
  if (nameField && rec[nameField]) return rec[nameField];
  const username = usernameField ? rec[usernameField] : '';
  if (!username) return '';
  const u = (DB.users || []).find(x => x.username === username);
  return (u && u.name) || username;
}

function getMyPendingApprovals(user) {
  if (!user) return [];
  const items = [];

  // fields: tên field trạng thái/bước hiện tại/lịch sử — mặc định 'status'/'currentStep'/'history'.
  // Hợp đồng cần khai riêng vì 1 bản ghi contracts mang 2 quy trình độc lập (Phê Duyệt gốc dùng tên mặc
  // định, Tài liệu ký dùng signedFileStatus/signedFileCurrentStep/signedFileHistory — khớp
  // lib/workflowEngine.js MODULE_CONFIGS.contracts/contractsSignedFile).
  // extraFilterFor (TUỲ CHỌN, mặc định không lọc gì thêm — 100% hành vi cũ cho MỌI lời gọi hiện có không
  // truyền tham số này): (rec) => filterFn|null, áp thêm lên resolveEffectiveStepApprovers() theo TỪNG
  // hồ sơ. Chỗ dùng duy nhất hiện tại: operationOrders (xem lời gọi bên dưới) — đơn "Đặt Hàng Tại Siêu
  // Thị" cần lọc thêm "chỉ approver CÙNG siêu thị với đơn" (operationOrderStoreApproverFilterFor(), core.js).
  function addDeptWorkflowItems(records, wfConfigFor, cfg, fields, extraFilterFor) {
    const f = { status: 'status', currentStep: 'currentStep', history: 'history', ...(fields || {}) };
    (records || []).forEach(rec => {
      if (rec[f.status] !== 'PENDING') return;
      const wfConfig = wfConfigFor(rec) || {};
      const step = rec[f.currentStep];
      const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, step, extraFilterFor ? extraFilterFor(rec) : null);
      if (!canApproveStep(user, currentStepApprovers, rec[f.history], step)) return;
      items.push({
        type: cfg.type, typeLabel: resolveTypeLabel(cfg.typeLabel, rec),
        code: cfg.codeOf(rec), title: cfg.titleOf(rec), dept: rec.dept,
        submitter: cfg.submitterOf ? cfg.submitterOf(rec) : '',
        stepLabel: buildStepLabelForHub(wfConfig, step),
        createdAt: rec.createdAt,
        statusBadge: cfg.statusBadgeOf ? cfg.statusBadgeOf(rec) : approvalHubPendingBadge(),
        actions: cfg.actionsOf(rec)
      });
    });
  }

  addDeptWorkflowItems(DB.docs, doc => resolveDocWorkflowConfigForItemClient(doc), {
    type: 'doc', typeLabel: '📂 Tài liệu',
    codeOf: r => r.displayCode || r.code, titleOf: r => r.title,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'uploader', 'uploaderName'),
    actionsOf: r => [
      { label: '✅ Duyệt', fn: 'runDocAction', args: [r.id, 'approve'], primary: true },
      { label: '❌ Từ chối', fn: 'runDocAction', args: [r.id, 'reject'] }
    ]
  });

  addDeptWorkflowItems(DB.submissions, sub => resolveSubmissionWorkflow(sub), {
    type: 'submission', typeLabel: '📜 Văn bản trình',
    codeOf: r => r.code, titleOf: r => r.title,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openProcessSubmissionModal', args: [r.id], primary: true }]
  });

  addDeptWorkflowItems(DB.carRegs, c => resolveCarWorkflowConfigForItemClient(c), {
    type: 'car', typeLabel: '🚗 Đăng ký xe',
    codeOf: r => r.code, titleOf: r => r.destination,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openCarProcessModal', args: [r.id], primary: true }]
  });

  [
    { subType: 'MUA_BAN', type: 'officeBuy', typeLabel: '🛒 Mua Bán' },
    { subType: 'SUA_CHUA', type: 'officeFix', typeLabel: '🔧 Sửa Chữa' }
  ].forEach(({ subType, type, typeLabel }) => {
    const subTypeReqs = (DB.officeReqs || []).filter(o => o.subType === subType);
    addDeptWorkflowItems(subTypeReqs, o => resolveOfficeWorkflowConfigForItemClient(o), {
      type, typeLabel, codeOf: r => r.code, titleOf: r => r.title,
      submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
      actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openOfficeProcessModal', args: [r.id], primary: true }]
    });
  });

  addDeptWorkflowItems(DB.vppRegistrations, r => resolveVppWorkflowConfigForItemClient(r), {
    type: 'vpp', typeLabel: '🖇️ Văn phòng phẩm',
    codeOf: r => r.code, titleOf: r => r.periodName || r.code,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openVppRegModal', args: [r.id], primary: true }]
  });

  addDeptWorkflowItems(DB.itPriceApprovals, p => resolveItPriceWorkflowConfigForItemClient(p), {
    type: 'itPrice', typeLabel: p => p.priceType === 'WHOLESALE' ? '🏷️ Hỗ Trợ IT - Duyệt giá Bán Buôn' : '🏷️ Hỗ Trợ IT - Duyệt giá Bán Lẻ',
    codeOf: r => r.code, titleOf: r => r.productName,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    statusBadgeOf: r => itPriceHasUnresolvedInfoRequest(r) ? approvalHubNeedInfoBadge() : approvalHubPendingBadge(),
    // Duyệt giá LUÔN cần mở bảng chi tiết (bảng giá/file đính kèm) trước khi quyết định — không thể duyệt
    // "mù" ngay tại danh sách như Tài liệu/Hợp đồng. Mở thẳng modal chi tiết (đã có sẵn nút Duyệt/Từ chối/
    // Yêu Cầu Bổ Sung thật trong renderItPriceModalControls()) — cùng khuôn với Văn bản trình/Xe/Mua Bán-
    // Sửa Chữa/VPP/Ngân Sách. TRƯỚC ĐÂY trỏ tới hàm 'runItPriceAction' không hề tồn tại trong code, khiến
    // nút Duyệt/Từ chối ở màn Phê Duyệt tổng hợp bấm không có phản ứng gì.
    // args truyền context='APPROVAL' — người vào từ Hub là người CẦN DUYỆT, phải thấy đủ nút Duyệt/Từ
    // chối/Yêu Cầu Bổ Sung/Từ Chối Khẩn (renderItPriceModalControls() gác theo currentItPriceModalContext).
    actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openItPriceModal', args: [r.id, 'APPROVAL'], primary: true }]
  });

  // Ngân Sách (budgetEntries) — mục "📊 Ngân Sách" ở Approval Hub đã BỎ (v23.0, thiết kế lại module Ngân
  // Sách theo tài liệu "Ngân sách 2.0" — không còn workflowEngine.js/dept-workflow nào cho Ngân Sách nữa,
  // chỉ còn 1 cấp gác permission phẳng budgetCreate/budgetManage). budgetEntries GIỮ NGUYÊN ở server
  // (dữ liệu lịch sử, không xoá) nhưng không còn màn xử lý nào ở đây/UI đọc lại nữa — bản PENDING cũ (nếu
  // có, hiếm) không còn hiện ở Approval Hub. Dòng "Đề Xuất"/"Phê Duyệt" MỚI (budgetLines) đã có sẵn nút
  // Duyệt/Từ chối ngay trong 2 tab tương ứng của module Ngân Sách, không cần thêm vào Approval Hub.

  // Hợp đồng — GIỜ ĐÃ có bước quy trình riêng (xem lib/workflowEngine.js), dùng addDeptWorkflowItems()
  // như 5 module phía trên thay vì quyền phẳng contractApprove trước đây. 2 quy trình TÁCH RIÊNG trên
  // cùng bản ghi: "Phê Duyệt" gốc (approvalStatus/currentStep/history, resolveContractApprovalWorkflow)
  // và "Quản Lý HĐ"/Tài liệu ký (signedFileStatus/signedFileCurrentStep/signedFileHistory,
  // resolveContractManageWorkflow) — không dùng chung field, gọi 2 lần với fields khác nhau.
  addDeptWorkflowItems(
    (DB.contracts || []).filter(c => !c.isAddendum),
    c => resolveContractApprovalWorkflow(c),
    {
      type: 'contract', typeLabel: '📄 Hợp đồng', codeOf: r => r.code, titleOf: r => r.title,
      submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', null),
      actionsOf: r => [
        { label: '✅ Duyệt', fn: 'approveContractAction', args: [r.id], primary: true },
        { label: '❌ Từ chối', fn: 'rejectContractAction', args: [r.id] }
      ]
    },
    { status: 'approvalStatus' }
  );

  addDeptWorkflowItems(
    (DB.contracts || []).filter(c => !c.isAddendum),
    c => resolveContractManageWorkflow(c),
    {
      type: 'contractSigned', typeLabel: '📝 Tài liệu ký HĐ', codeOf: r => r.code, titleOf: r => r.title,
      submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', null),
      actionsOf: r => [
        { label: '✅ Duyệt', fn: 'approveContractSignedFileAction', args: [r.id], primary: true },
        { label: '❌ Từ chối', fn: 'rejectContractSignedFileAction', args: [r.id] }
      ]
    },
    { status: 'signedFileStatus', currentStep: 'signedFileCurrentStep', history: 'signedFileHistory' }
  );

  // LỖI ĐÃ VÁ (re-audit lần 7, mức Thấp — "Approval Hub client mirror thiếu loại trừ creator cho Phòng
  // Họp"): trước đây gate CẢ KHỐI bằng canApproveMeeting(user) (quyền phẳng đơn thuần, không biết lịch
  // cụ thể nào) — 1 người có meetingApprove/admin thấy TẤT CẢ lịch PENDING, kể cả lịch do CHÍNH MÌNH
  // đặt (server canDecideMeeting() đã chặn tự duyệt từ re-audit lần 4). Lọc TỪNG lịch bằng đúng
  // canDecideMeetingClient(user, m) (đã thêm loại trừ creator ở core.js) thay cho gate 1 lần.
  (DB.meetings || []).filter(m => m.status === 'PENDING' && canDecideMeetingClient(user, m)).forEach(m => {
    items.push({
      type: 'meeting', typeLabel: '📅 Phòng họp', code: m.code, title: m.title, dept: m.dept,
      submitter: resolveApprovalHubSubmitter(m, 'creator', 'creatorName'),
      stepLabel: '', createdAt: m.createdAt,
      statusBadge: approvalHubPendingBadge(),
      actions: [{ label: '✅ Duyệt', fn: 'approveMeeting', args: [m.id], primary: true }]
    });
  });

  if (canApproveInternalPost(user)) {
    (DB.internalPosts || []).filter(p => p.type === 'SHARE' && p.status === 'PENDING').forEach(p => {
      items.push({
        type: 'internalShare', typeLabel: '💬 Góc chia sẻ', code: p.code, title: p.title, dept: p.dept,
        submitter: resolveApprovalHubSubmitter(p, 'author', 'authorName'),
        stepLabel: '', createdAt: p.createdAt,
        statusBadge: approvalHubPendingBadge(),
        actions: [
          { label: '✅ Duyệt', fn: 'approveInternalPostAction', args: [p.id], primary: true },
          { label: '❌ Từ chối', fn: 'rejectInternalPostAction', args: [p.id] }
        ]
      });
    });

    // Bình luận bị hệ thống tự đánh dấu nghi vấn (xem addInternalPostComment() ở
    // lib/recordActions.js scanCommentForSensitiveContent()) — KHÔNG chặn đăng, chỉ báo ở đây để người
    // kiểm duyệt xử lý ngay. CUC_DOAN/PHAN_DONG nổi bật hơn (🚨 đỏ) — theo đúng yêu cầu "chỉ cần thông
    // báo khi duyệt comment để người duyệt xử lý ngay", không gửi email riêng cho mức này.
    (DB.internalPosts || []).forEach(p => {
      (p.comments || []).filter(c => c.flagged).forEach(c => {
        const isSevere = (c.flagCategories || []).some(cat => SENSITIVE_CATEGORY_SEVERE.has(cat));
        const catLabels = (c.flagCategories || []).map(cat => SENSITIVE_CATEGORY_LABELS[cat] || cat).join(', ');
        items.push({
          type: 'flaggedComment', typeLabel: `${isSevere ? '🚨' : '⚠️'} Bình luận nhạy cảm (${catLabels})`,
          code: '', title: `"${c.content}" — trong bài "${p.title}" (${c.name})`, dept: p.dept,
          stepLabel: '', createdAt: c.time,
          statusBadge: approvalHubPendingBadge(),
          actions: [
            { label: '🗑️ Xoá bình luận', fn: 'deleteFlaggedCommentAction', args: [p.id, c.id], primary: true },
            { label: '✅ Bỏ qua (không vấn đề)', fn: 'dismissCommentFlagAction', args: [p.id, c.id] }
          ]
        });
      });
    });
  }

  // Giấy Phép — quyền phẳng licenseApprove/admin, KHÔNG đi qua quy trình phòng ban (khớp
  // canApproveLicense() ở lib/recordActions.js) — cùng khuôn Góc chia sẻ (internalPosts) ở trên.
  if (user.perms?.admin || user.perms?.licenseApprove) {
    (DB.licenses || []).filter(l => l.status === 'PENDING' && l.creator !== user.username).forEach(l => { // không ai tự duyệt giấy phép mình tải lên, kể cả admin
      items.push({
        type: 'license', typeLabel: '📜 Giấy phép', code: l.displayCode || l.code, title: l.licenseType, dept: l.dept,
        submitter: resolveApprovalHubSubmitter(l, 'creator', 'creatorName'),
        stepLabel: infoHubStep('licenses', l), createdAt: l.createdAt,
        statusBadge: approvalHubPendingBadge(),
        actions: [
          { label: '✅ Duyệt', fn: 'runLicenseAction', args: [l.id, 'approve'], primary: true },
          ...infoHubAction('licenses', l),
          { label: '❌ Từ chối', fn: 'runLicenseAction', args: [l.id, 'reject'] }
        ]
      });
    });
  }

  // Thanh Toán — PENDING GIỜ đi qua quy trình duyệt theo bước/phòng ban (paymentDeptWorkflows), khớp
  // đúng addDeptWorkflowItems() như 5 module ở trên (không còn quyền phẳng canManagePaymentRequestsClient()
  // cho hành động Duyệt nữa) — NEED_INFO vẫn GIỮ NGUYÊN quyền phẳng cũ (chưa đổi, xem
  // lib/recordActions.js requestPaymentInfo(), quyết định đã chốt với người dùng: chỉ APPROVE đi qua
  // engine mới, NEED_INFO vẫn ngoài engine như trước).
  addDeptWorkflowItems(
    (DB.paymentRequests || []).filter(pr => pr.status === 'PENDING'),
    pr => resolvePaymentApprovalWorkflow(pr),
    {
      type: 'payment', typeLabel: '💰 Thanh toán', codeOf: r => r.sourceCode || String(r.id), titleOf: r => r.title,
      submitterOf: r => resolveApprovalHubSubmitter(r, 'createdBy', 'createdByName'),
      actionsOf: r => [{ label: '✅ Xác nhận', fn: 'approvePaymentRequestAction', args: [r.id], primary: true },
        { label: '📝 Yêu cầu bổ sung', fn: 'requestPaymentInfoAction', args: [r.id] },
        { label: '❌ Từ chối', fn: 'rejectPaymentRequestAction', args: [r.id] }]
    }
  );
  {
    // v33.40: người lập cũng thấy đề nghị của mình khi bị yêu cầu bổ sung hoặc từ chối.
    const canManagePayments = canManagePaymentRequestsClient(user);
    (DB.paymentRequests || []).filter(pr => (pr.status === 'NEED_INFO' && canManagePayments)
      || (['NEED_INFO', 'REJECTED'].includes(pr.status) && pr.createdBy === user.username)).forEach(pr => {
      items.push({
        type: 'payment', typeLabel: '💰 Thanh toán', code: pr.sourceCode || String(pr.id), title: pr.title,
        submitter: resolveApprovalHubSubmitter(pr, 'createdBy', 'createdByName'),
        dept: pr.dept, stepLabel: pr.status === 'REJECTED' ? '❌ Bị từ chối' : '', createdAt: pr.createdAt,
        statusBadge: approvalHubNeedInfoBadge(),
        actions: [{ label: '✏️ Sửa & Gửi Lại', fn: 'openReturnedPaymentRequest', args: [pr.id], primary: true }]
      });
    });
  }

  // "Từ chối khẩn cấp" (Phê Duyệt Giá) — quyền phẳng itPriceEmergencyRejectApproveWholesale/Retail
  // (10/2026 tách theo priceType), không phải bước duyệt theo phòng ban nên không đi qua
  // addDeptWorkflowItems() ở trên, xem requestItPriceEmergencyReject() ở lib/recordActions.js. Kiểm tra
  // TỪNG hồ sơ theo đúng priceType của hồ sơ đó, không còn 1 cờ chung cho cả 2 loại như trước.
  {
    (DB.itPriceApprovals || []).filter(p => p.emergencyRejectStatus === 'PENDING' && canApproveItPriceEmergencyRejectClient(user, p.priceType)).forEach(p => {
      items.push({
        type: 'itPriceEmergencyReject',
        typeLabel: `🚨 Hỗ Trợ IT - Từ chối khẩn (${p.priceType === 'WHOLESALE' ? 'Bán Buôn' : 'Bán Lẻ'})`,
        code: p.code, title: p.productName, dept: p.dept, stepLabel: '',
        submitter: resolveApprovalHubSubmitter(p, 'emergencyRejectRequestedBy', 'emergencyRejectRequestedByName'),
        createdAt: p.emergencyRejectRequestedAt,
        statusBadge: approvalHubPendingBadge(),
        actions: [
          { label: '✅ Duyệt huỷ', fn: 'approveItPriceEmergencyRejectAction', args: [p.id], primary: true },
          { label: '❌ Từ chối yêu cầu', fn: 'denyItPriceEmergencyRejectAction', args: [p.id] }
        ]
      });
    });
  }

  // Vận Hành — TRƯỚC ĐÂY hoàn toàn KHÔNG có mặt ở Approval Hub (chỉ ở tab "Đã xử lý"). Chỉ còn 1 luồng ở
  // đây: hồ sơ chính Đơn hàng (operationOrders, VẪN giữ nguyên quy trình duyệt cũ). Hồ sơ chính
  // operationStoreOpenings/operationRepairs KHÔNG có ở đây (Mục H, 60c473b — bỏ hẳn phê duyệt, status
  // không bao giờ vào PENDING). Giai đoạn "Dự toán" (2 quy trình operationStoreOpeningEstimate/
  // operationRepairEstimate, dual-workflow song song trên field estimateStatus/estimateCurrentStep/
  // estimateHistory) CŨNG ĐÃ BỊ XOÁ HẲN — chủ ứng dụng xác nhận Vận Hành > Siêu Thị KHÔNG có bước phê
  // duyệt nào cả, kể cả Dự toán, để trưởng phòng tự lập/lưu không cần ai duyệt (xem lib/workflowEngine.js
  // MODULE_CONFIGS đã xoá 2 module ảo này).
  // Đơn hàng (operationOrders) đã ĐỔI HẲN từ quy trình theo phòng ban sang theo MỨC GIÁ TRỊ, TÁCH RIÊNG
  // Siêu Thị/HO — resolveOperationOrderWorkflowConfigForItemClient() (core.js) tự tra đúng nhánh theo
  // item.orderLocationType, cùng khuôn resolveSubmissionWorkflow(sub) ngay trên (resolver theo TỪNG hồ
  // sơ, không phải map phẳng theo dept nữa).
  addDeptWorkflowItems(DB.operationOrders, o => resolveOperationOrderWorkflowConfigForItemClient(o), {
    type: 'operationOrder', typeLabel: o => o.orderLocationType === 'HO' ? '📦 Vận Hành - Đặt Hàng Tại HO' : '📦 Vận Hành - Đặt Hàng Tại Siêu Thị',
    codeOf: r => r.code, titleOf: r => r.title,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    actionsOf: r => [{ label: '✍️ Xử lý / Duyệt', fn: 'openOperationProcessModal', args: ['operationOrders', r.id], primary: true }]
  }, undefined, o => operationOrderStoreApproverFilterFor(o));
  // Đơn hàng đang "Chờ Nhập Hàng" (AWAITING_RECEIPT) — KHÔNG còn hiện ở Hub nữa (11/2026, người dùng
  // nhắc lại: "chỉ còn phê duyệt [là xong], không còn Nhập/Hủy Nhập Hàng" — xác nhận lại quyết định đã
  // có từ trước ở lib/workflowEngine.js, commit "tạm vô hiệu hoá luồng Nhập Hàng/Hủy Nhập, dừng hẳn ở
  // Đã phê duyệt": applyWorkflowAction() KHÔNG còn tự chuyển operationOrders từ APPROVED sang
  // AWAITING_RECEIPT, và sub-tab "🧾 Duyệt Nhập/Hủy Đơn Hàng" cũng đã ép ẩn khỏi module-vanhanh.js bất
  // kể quyền). Khối TỪNG thêm mục 'operationOrderReceipt' riêng ở đây (lọc status==='AWAITING_RECEIPT',
  // dùng canManageOperationOrderReceiptClient()) nay là CODE CHẾT đối với mọi hồ sơ MỚI — chỉ còn khớp
  // đúng các hồ sơ CŨ vẫn còn kẹt ở AWAITING_RECEIPT từ trước đợt tạm tắt, khiến Hub vẫn hiện nhầm 2 nút
  // Nhập Hàng/Hủy Nhập cho các hồ sơ đó dù nghiệp vụ đã dừng hẳn. Xoá hẳn khối này khỏi Hub (KHÔNG xoá
  // hàm/route receive-goods/cancel-receipt bên dưới, cùng tinh thần "tạm tắt, không xoá hẳn" của commit
  // gốc) — hồ sơ operationOrders vẫn hiện ở "Hồ Sơ Đã Xử Lý > Đã Duyệt" bình thường (xem matchStatuses ở
  // getMyProcessedApprovals() bên dưới, không đụng tới).

  // LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Cao): 5 luồng phê duyệt sau đây
  // (Đồng Phục/Nghỉ Phép/Đổi Ca/Huỷ Đăng Ký Đào Tạo/Gia Hạn-Huỷ Công Việc) hoàn toàn chưa có mặt ở Hub
  // dù đều là quyền phê duyệt THẬT (canApproveUniformClient()/canApproveHacLeave()/canApproveHacSwap()/
  // trainingManage/assignedBy) — người duyệt không thấy số đếm/hồ sơ tổng hợp, phải tự nhớ vào từng
  // module riêng kiểm tra, dễ bỏ sót hồ sơ treo nhiều ngày. COPY Y HỆT điều kiện hiện nút Duyệt ở render
  // function gốc của từng module (đúng nguyên tắc đầu file này), KHÔNG tạo logic duyệt mới. 4 module này
  // (dongphuc/conghop/internalcomms-daotao/congviec) đều thuộc cụm nạp LƯỜI — guard `typeof` + tự nạp nền
  // rồi refreshApprovalSurfaces(), mirror ĐÚNG khuôn "vanhanh"/canManageOperationOrderReceiptClient() ở
  // trên (không throw ReferenceError nếu cụm chưa từng mở trong phiên).
  if (typeof canApproveUniformClient === 'function') {
    if (canApproveUniformClient(user)) {
      // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "Approval Hub client thiếu loại trừ tự-liên-quan cho
      // Uniform/Shift-Swap"): mirror đúng assertNotSelfDecidingUniformTransfer() (lib/recordActions.js,
      // đã ÁP DỤNG THẬT ở server) — người có canApproveUniformClient() tự tạo điều chuyển của chính
      // mình vẫn thấy mục "cần duyệt" ở Hub dù bấm Duyệt sẽ luôn 403, làm badge đếm sai + hiện nút chắc
      // chắn lỗi. (Mục "Đồng Phục - Kỳ Cấp Phát" đã GỠ, 12/2026 — tab "Kỳ Cấp Phát" cũ không còn tạo kỳ
      // nào ở trạng thái PENDING_APPROVAL nữa.)
      (DB.uniformTransfers || []).filter(t => t.status === 'PENDING_APPROVAL' && t.requestedBy !== user.username).forEach(t => {
        items.push({
          type: 'uniformTransfer', typeLabel: '👔 Đồng Phục - Điều Chuyển Kho', code: String(t.id), title: `${t.sourceDept} → ${t.targetDept}: ${t.itemName}`, dept: t.sourceDept,
          submitter: resolveApprovalHubSubmitter(t, 'requestedBy', 'requestedByName'),
          stepLabel: infoHubStep('uniformTransfers', t), createdAt: t.requestedAt,
          statusBadge: approvalHubPendingBadge(),
          actions: [
            { label: '✅ Duyệt', fn: 'approveUniformTransferAction', args: [t.id], primary: true },
            ...infoHubAction('uniformTransfers', t),
            { label: '❌ Từ chối', fn: 'rejectUniformTransferAction', args: [t.id] }
          ]
        });
      });
    }
  } else if (typeof loadModuleGroup === 'function') {
    loadModuleGroup('dongphuc').then(() => {
      if (typeof refreshApprovalSurfaces === 'function') refreshApprovalSurfaces();
    }).catch(err => console.error('getMyPendingApprovals: không tải được cụm "dongphuc"', err));
  }

  if (typeof canApproveHacLeave === 'function') {
    const myCode = DB.myEmployeeCode;
    if (canOpenHacApprove(user)) {
      // myAction do máy chủ tính theo Quy Trình Duyệt. Đơn chỉ duyệt thay được (đang chờ quản lý) không đưa vào đây.
      (DB.leaveRequests || []).filter(r => r.status === 'PENDING' && r.myAction === 'TURN' && r.employeeCode !== myCode).forEach(r => {
        items.push({
          type: 'leaveRequest', typeLabel: '🏖️ Nghỉ Phép', code: r.employeeCode, title: `${r.employeeCode}${r.employeeName ? ` ${r.employeeName}` : ''}: ${hacLeaveName(r)} (${r.fromDate} → ${r.toDate})`, dept: r.dept,
          submitter: resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
          stepLabel: hacInfoOpen(r) ? 'Chờ nhân viên bổ sung' : '', createdAt: r.createdAt,
          statusBadge: approvalHubPendingBadge(),
          actions: [
            { label: '✅ Duyệt', fn: 'approveHacLeaveRequest', args: [r.id], primary: true },
            ...(hacInfoOpen(r) ? [] : [{ label: '📝 Yêu cầu bổ sung', fn: 'askHacInfo', args: ['LEAVE', r.id] }]),
            { label: '❌ Từ chối', fn: 'rejectHacLeaveRequest', args: [r.id] }
          ]
        });
      });
    }
    if (canApproveHacSwap(user)) {
      // LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "Approval Hub client thiếu loại trừ tự-liên-quan cho
      // Uniform/Shift-Swap"): mirror đúng assertShiftSwapApprover() (lib/attendance.js, server ÁP DỤNG
      // THẬT) — người xin đổi ca (s.creator) hoặc chính người NHẬN ca (s.targetEmployeeCode, so theo
      // DB.myEmployeeCode — cùng khuôn leaveRequest ngay trên) không được tự duyệt đơn liên quan tới
      // mình, và quản lý theo Quy Trình Duyệt (KHÔNG phải hrAttendanceManage) CHỈ duyệt đúng siêu thị mình
      // quản lý (s.dept — forceOwnDept gán sẵn đúng dept của người xin đổi lúc tạo, chính là
      // roster.storeCode). Trước đây chỉ gate phẳng canApproveHacSwap(), khiến badge/Hub đếm dư các
      // đơn chắc chắn bị 403 khi bấm Duyệt thật.
      (DB.shiftSwapRequests || []).filter(s => {
        if (s.status !== 'PENDING') return false;
        if (s.creator === user.username) return false;
        if (s.targetEmployeeCode === DB.myEmployeeCode) return false;
        if (typeof s.canDecide === 'boolean') return s.canDecide; // máy chủ đã xét đúng người duyệt
        return !!user.perms?.hrAttendanceManage || s.dept === user.dept;
      }).forEach(s => {
        items.push({
          type: 'shiftSwapRequest', typeLabel: '🔄 Đổi Ca', code: s.requesterEmployeeCode, title: `${s.requesterEmployeeCode} ↔ ${s.targetEmployeeCode}`, dept: s.dept,
          submitter: resolveApprovalHubSubmitter(s, 'creator', 'creatorName'),
          stepLabel: hacInfoOpen(s) ? 'Chờ nhân viên bổ sung' : '', createdAt: s.createdAt,
          statusBadge: approvalHubPendingBadge(),
          actions: [
            { label: '✅ Duyệt', fn: 'approveHacSwapRequest', args: [s.id], primary: true },
            ...(hacInfoOpen(s) ? [] : [{ label: '📝 Yêu cầu bổ sung', fn: 'askHacInfo', args: ['SWAP', s.id] }]),
            { label: '❌ Từ chối', fn: 'rejectHacSwapRequest', args: [s.id] }
          ]
        });
      });
    }
  } else if (typeof loadModuleGroup === 'function') {
    loadModuleGroup('conghop').then(() => {
      if (typeof refreshApprovalSurfaces === 'function') refreshApprovalSurfaces();
    }).catch(err => console.error('getMyPendingApprovals: không tải được cụm "conghop"', err));
  }

  if (typeof approveCancelTrainingRegAction === 'function') {
    if (user.perms?.trainingManage) { // đúng quyền máy chủ đòi, admin không có quyền này thì không duyệt được
      // LỖI ĐÃ VÁ (re-audit lần 10, mức Thấp — "Approval Hub thiếu loại trừ tự-liên-quan cho Đào Tạo-
      // huỷ"): mirror đúng assertNotSelfInTrainingAction() (lib/recordActions.js, server ÁP DỤNG THẬT —
      // chặn CỨNG, không có ngoại lệ admin) — người gửi yêu cầu huỷ (r.creator) không được tự duyệt/từ
      // chối yêu cầu do chính mình gửi, dù có trainingManage/admin. Cùng lớp lỗi đã vá cho Uniform/
      // Shift-Swap (re-audit lần 9).
      (DB.trainingRegistrations || []).filter(r => r.pendingCancellation && r.creator !== user.username).forEach(r => {
        const cls = (DB.trainingClasses || []).find(c => c.id === r.classId);
        items.push({
          type: 'trainingCancel', typeLabel: '🎓 Đào Tạo - Huỷ Đăng Ký', code: String(r.id), title: `${r.creatorName}: ${cls?.title || '(lớp đã xoá)'}`, dept: r.dept,
          stepLabel: infoHubStep('trainingRegistrations', r), createdAt: r.pendingCancellation.requestedAt,
          statusBadge: approvalHubPendingBadge(),
          actions: [
            { label: '✅ Duyệt Huỷ', fn: 'approveCancelTrainingRegAction', args: [r.id], primary: true },
            ...infoHubAction('trainingRegistrations', r),
            { label: '❌ Từ chối', fn: 'rejectCancelTrainingRegAction', args: [r.id] }
          ]
        });
      });
    }
  } else if (typeof loadModuleGroup === 'function') {
    loadModuleGroup('internalcomms-daotao').then(() => {
      if (typeof refreshApprovalSurfaces === 'function') refreshApprovalSurfaces();
    }).catch(err => console.error('getMyPendingApprovals: không tải được cụm "internalcomms-daotao"', err));
  }

  if (typeof openExtensionApproveModal === 'function') {
    (DB.tasks || []).filter(t => (t.pendingExtension || t.pendingCancellation) && t.assignedBy === user.username && (t.pendingExtension || t.pendingCancellation).requestedBy !== user.username).forEach(t => {
      items.push({
        type: 'taskPending', typeLabel: t.pendingExtension ? '✅ Công Việc - Gia Hạn' : '✅ Công Việc - Huỷ',
        code: t.sourceCode || String(t.id), title: t.title, dept: t.dept,
        submitter: (t.pendingExtension || t.pendingCancellation)?.requestedByName || '',
        stepLabel: infoHubStep('tasks', t), createdAt: (t.pendingExtension || t.pendingCancellation)?.requestedAt,
        statusBadge: approvalHubPendingBadge(),
        actions: [{ label: '✍️ Xử lý / Duyệt', fn: t.pendingExtension ? 'openExtensionApproveModal' : 'openCancelApproveModal', args: [t.id], primary: true }]
      });
    });
  } else if (typeof loadModuleGroup === 'function') {
    loadModuleGroup('congviec').then(() => {
      if (typeof refreshApprovalSurfaces === 'function') refreshApprovalSurfaces();
    }).catch(err => console.error('getMyPendingApprovals: không tải được cụm "congviec"', err));
  }

  return items;
}

// Yêu cầu 2 (khoá tài khoản): tìm mọi hồ sơ ĐANG CHỜ mà `username` được CHỈ ĐỊNH TÊN ở bước duyệt hiện
// tại — dùng để cảnh báo admin TRƯỚC khi khoá 1 tài khoản đang là người duyệt, tránh hồ sơ kẹt lại mà
// không ai hay biết. CỐ TÌNH KHÔNG dùng canApproveStep() (hàm đó tự động cho phép perms.admin duyệt MỌI
// hồ sơ — dùng ở đây sẽ báo sai "mọi hồ sơ đang chờ" mỗi khi khoá 1 admin, trong khi ý nghĩa cần kiểm
// tra là "có tên TRỰC TIẾP trong danh sách approver của bước" không liên quan gì tới cờ admin). Chỉ quét
// đúng các module có bước phê duyệt theo TÊN cụ thể (Văn Bản Trình, Hợp Đồng x2 luồng, Tài Liệu, Đăng Ký
// Xe, Văn Phòng Tổng Hợp x3 subType, VPP, Ngân Sách, Hỗ Trợ IT-Duyệt Giá) — KHÔNG tính các quyền PHẲNG
// THUẦN (Giấy Phép/Góc Chia Sẻ...) vì khoá tài khoản đã tự động chặn các quyền đó ngay lập tức rồi (chỉ
// chặn được ĐĂNG NHẬP, không "gỡ" họ khỏi 1 bước quy trình đã chỉ định tên sẵn — đó mới là vấn đề cần
// cảnh báo ở đây).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình — Agent "bảng liên kết"): Thanh
// Toán/Vận Hành-Đơn Hàng trước đây bị liệt vào nhóm "quyền phẳng" ở chú thích trên và CỐ Ý bỏ qua — ĐÚNG
// lúc hàm này được viết (khi cả 2 module này chỉ có đúng 1 quyền phẳng toàn công ty), nhưng cả 2 module
// đó SAU ĐÓ đều được bổ sung thêm lớp "người duyệt CHỈ ĐỊNH TÊN theo phòng ban" (paymentDeptWorkflows/
// operationOrderHOTierWorkflows+operationOrderStoreTierWorkflows, xem
// resolvePaymentApprovalWorkflow()/resolveOperationOrderWorkflowConfigForItemClient() ở core.js) — ĐÚNG
// lớp rủi ro hàm này tồn tại để cảnh báo (1 username bị khoá/xoá có thể đang là người duyệt CHỈ ĐỊNH TÊN
// riêng cho 1 phòng ban, không phải ai có quyền phẳng cũng thay được), nhưng chưa bao giờ được thêm vào
// đây khi 2 module này chuyển đổi. Thêm cả 2 — giữ đúng tinh thần CHỈ xét named-approver (không dùng flat
// bypass canApproveMeeting()/canManagePaymentRequestsClient() ở đây). Phòng Họp TỪNG ở nhóm named-approver
// này (meetingDeptWorkflows) nhưng đã BỊ GỠ 11/2026 (theo yêu cầu người dùng) — quay lại đúng nhóm "quyền
// phẳng thuần" ban đầu, không cần cảnh báo gì ở hàm này nữa.
function findPendingApprovalsForUsername(username) {
  if (!username) return [];
  const results = [];

  // records: mảng bản ghi gốc; wfConfigFor(rec) -> {steps, approvers} (đã resolve đúng quy trình hiệu
  // lực của bản ghi đó); cfg: {typeLabel, codeOf, titleOf}; fields: {status, currentStep} (mặc định
  // 'status'/'currentStep', Hợp đồng Tài liệu ký khai riêng — cùng khuôn addDeptWorkflowItems() ở
  // getMyPendingApprovals()).
  function scan(records, wfConfigFor, cfg, fields) {
    const f = { status: 'status', currentStep: 'currentStep', ...(fields || {}) };
    (records || []).forEach(rec => {
      if (rec[f.status] !== 'PENDING') return;
      const wfConfig = wfConfigFor(rec) || {};
      const step = rec[f.currentStep];
      const currentStepApprovers = normalizeApproversList(resolveEffectiveStepApprovers(wfConfig, step));
      if (!currentStepApprovers.includes(username)) return;
      results.push({
        typeLabel: resolveTypeLabel(cfg.typeLabel, rec), code: cfg.codeOf(rec), title: cfg.titleOf(rec),
        stepLabel: buildStepLabelForHub(wfConfig, step)
      });
    });
  }

  scan(DB.docs, doc => resolveDocWorkflowConfigForItemClient(doc), {
    typeLabel: '📂 Tài liệu', codeOf: r => r.displayCode || r.code, titleOf: r => r.title
  });

  scan(DB.submissions, sub => resolveSubmissionWorkflow(sub), {
    typeLabel: '📜 Văn bản trình', codeOf: r => r.code, titleOf: r => r.title
  });

  scan(DB.carRegs, c => resolveCarWorkflowConfigForItemClient(c), {
    typeLabel: '🚗 Đăng ký xe', codeOf: r => r.code, titleOf: r => r.destination
  });

  [
    { subType: 'MUA_BAN', typeLabel: '🛒 Văn Phòng Tổng Hợp - Mua Bán' },
    { subType: 'SUA_CHUA', typeLabel: '🔧 Văn Phòng Tổng Hợp - Sửa Chữa' }
  ].forEach(({ subType, typeLabel }) => {
    const subTypeReqs = (DB.officeReqs || []).filter(o => o.subType === subType);
    scan(subTypeReqs, o => resolveOfficeWorkflowConfigForItemClient(o), { typeLabel, codeOf: r => r.code, titleOf: r => r.title });
  });

  scan(DB.vppRegistrations, r => resolveVppWorkflowConfigForItemClient(r), {
    typeLabel: '🖇️ Văn phòng phẩm', codeOf: r => r.code, titleOf: r => r.periodName || r.code
  });

  scan(DB.itPriceApprovals, p => resolveItPriceWorkflowConfigForItemClient(p), {
    typeLabel: p => p.priceType === 'WHOLESALE' ? '🏷️ Hỗ Trợ IT - Duyệt giá Bán Buôn' : '🏷️ Hỗ Trợ IT - Duyệt giá Bán Lẻ',
    codeOf: r => r.code, titleOf: r => r.productName
  });

  scan(DB.budgetEntries, b => DB.budgetDeptWorkflows[b.dept], {
    typeLabel: '📊 Ngân Sách', codeOf: r => r.code, titleOf: r => r.periodName || r.code
  });

  // budgetLines (Ngân Sách 2.0 — module ĐANG hoạt động, khác budgetEntries cũ ở trên) — PHÁT HIỆN THIẾU
  // ở đợt re-audit lần 3, mức Cao: 1 username bị khoá/xoá có thể đang là approver CHỈ ĐỊNH TÊN duy nhất
  // của 1 trong 2 bước (budgetDeptWorkflows cho stage PROPOSED/budgetApprovedDeptWorkflows cho stage
  // APPROVED, xem canDecideBudgetLineProposal()/canDecideBudgetLineFinal() ở lib/recordActions.js) mà
  // KHÔNG hề được cảnh báo gì — dòng ngân sách đó treo vĩnh viễn ở SUBMITTED sau khi khoá/xoá. KHÔNG
  // dùng chung scan() ở trên được: trạng thái chờ là status==='SUBMITTED' (không phải 'PENDING'), và 2
  // stage dùng 2 map cấu hình RIÊNG theo CHÍNH field "stage" (không có currentStep nhiều bước — luôn
  // hardcode bước 1, cùng khuôn block meetings ngay dưới). budgetLines không có field "code" riêng
  // (xem normalizeBudgetLineCoreFields(), lib/createValidation.js) — dùng content làm tiêu đề, id làm mã.
  (DB.budgetLines || []).forEach(line => {
    if (line.status !== 'SUBMITTED') return;
    const isProposed = line.stage === 'PROPOSED';
    const wfConfig = isProposed ? DB.budgetDeptWorkflows?.[line.dept] : DB.budgetApprovedDeptWorkflows?.[line.dept];
    const approvers = normalizeApproversList(resolveEffectiveStepApprovers(wfConfig, 1));
    if (!approvers.includes(username)) return;
    results.push({
      typeLabel: isProposed ? '📊 Ngân Sách - Đề Xuất' : '📊 Ngân Sách - Phê Duyệt',
      code: String(line.id), title: line.content || String(line.id),
      stepLabel: buildStepLabelForHub(wfConfig, 1)
    });
  });

  scan(
    (DB.contracts || []).filter(c => !c.isAddendum),
    c => resolveContractApprovalWorkflow(c),
    { typeLabel: '📄 Hợp đồng (Phê Duyệt)', codeOf: r => r.code, titleOf: r => r.title },
    { status: 'approvalStatus' }
  );

  scan(
    (DB.contracts || []).filter(c => !c.isAddendum),
    c => resolveContractManageWorkflow(c),
    { typeLabel: '📝 Hợp đồng (Tài liệu ký)', codeOf: r => r.code, titleOf: r => r.title },
    { status: 'signedFileStatus', currentStep: 'signedFileCurrentStep' }
  );

  // 2 module bổ sung (LỖI ĐÃ VÁ ở trên — Thanh Toán/Vận Hành-Đơn Hàng đều có lớp người duyệt CHỈ ĐỊNH
  // TÊN theo phòng ban, không còn thuần quyền phẳng). Phòng Họp ĐÃ BỊ GỠ khỏi đây (11/2026, theo yêu cầu
  // người dùng "bỏ luôn quy trình phòng họp cho đỡ nhầm") — từ nay CHỈ còn quyền phẳng meetingApprove
  // (canApproveMeeting()), không còn named-approver theo phòng ban nào để cảnh báo ở hàm này nữa, đúng
  // quay lại nhóm "quyền phẳng thuần" đã loại trừ ở đầu hàm.
  scan(DB.paymentRequests, pr => resolvePaymentApprovalWorkflow(pr), {
    typeLabel: '💰 Thanh toán', codeOf: r => r.sourceCode || String(r.id), titleOf: r => r.title
  });

  scan(DB.operationOrders, o => resolveOperationOrderWorkflowConfigForItemClient(o), {
    typeLabel: '📦 Vận Hành - Đơn hàng', codeOf: r => r.code, titleOf: r => r.title
  });

  return results;
}

// Gộp hồ sơ ĐÃ XỬ LÝ (status khác PENDING) mà ĐÚNG `user` từng duyệt/từ chối — dùng khi bộ lọc "Trạng
// thái" ở màn Phê Duyệt chọn khác "Đang chờ duyệt", để người duyệt xem lại/theo dõi những gì mình đã xử
// lý mà KHÔNG cần vào từng module riêng. Cùng nguyên tắc thuần đọc DB.* như getMyPendingApprovals() ở
// trên — không tạo/sửa dữ liệu gì, không có nút Duyệt/Từ chối (đã xử lý xong rồi), chỉ có 1 nút "🔍 Xem"
// đưa thẳng sang đúng module gốc (xem gotoApprovalHubOrigin()) — hồ sơ gốc vẫn luôn nằm nguyên ở module
// gốc, hàm này không đụng gì tới đó.
function getMyProcessedApprovals(user, status, sinceMs) {
  if (!user || (status !== 'APPROVED' && status !== 'REJECTED')) return [];
  const items = [];
  const statusBadge = status === 'APPROVED'
    ? `<span class="badge-success">✅ Đã Duyệt</span>`
    : `<span class="badge-danger">❌ Đã Từ Chối</span>`;

  // sinceMs = 0/falsy -> "Tất cả thời gian" (không lọc). parseVNDateTime() không parse được (thiếu mốc
  // thời gian ở vài module cũ, xem internalShare REJECTED bên dưới) -> vẫn giữ lại, an toàn hơn ẩn nhầm.
  function inWindow(dateStr) {
    if (!sinceMs) return true;
    const d = parseVNDateTime(dateStr);
    return !d || d.getTime() >= sinceMs;
  }

  // records: mảng bản ghi gốc; cfg: {type, typeLabel, codeOf, titleOf}; fields: {status, history, matchStatuses}
  // (mặc định 'status'/'history', Hợp đồng Tài liệu ký khai riêng — khớp addDeptWorkflowItems() ở
  // getMyPendingApprovals()). Chỉ nhận hồ sơ hiện ĐANG ở đúng status đang lọc VÀ có ít nhất 1 dòng lịch
  // sử do CHÍNH user này thực hiện đúng hành động đó — lấy mốc thời gian ở lần gần nhất user duyệt/từ
  // chối để sắp xếp + lọc khoảng thời gian. matchStatuses (tuỳ chọn, mặc định [status]) — operationOrders
  // (đợt "Báo Cáo + Nhập Hàng") CẦN override: duyệt xong bước cuối KHÔNG còn dừng ở status==='APPROVED'
  // nữa (applyWorkflowAction() ở lib/workflowEngine.js tự chuyển tiếp sang AWAITING_RECEIPT/RECEIVED/
  // RECEIPT_CANCELLED) — nếu vẫn so đúng === 'APPROVED' như mọi module khác, mục "Hồ Sơ Đã Xử Lý > Đã
  // Duyệt" ở Approval Hub sẽ KHÔNG BAO GIỜ còn thấy đơn hàng nào dù người dùng thực sự đã duyệt (rec.status
  // đã đổi tiếp ngay sau đó) — xem lời gọi addProcessedItems(DB.operationOrders, ...) bên dưới.
  function addProcessedItems(records, cfg, fields) {
    const f = { status: 'status', history: 'history', matchStatuses: null, ...(fields || {}) };
    const statusesToMatch = f.matchStatuses || [status];
    (records || []).forEach(rec => {
      if (!statusesToMatch.includes(rec[f.status])) return;
      const mine = (rec[f.history] || []).filter(h => h.username === user.username && h.action === status);
      if (!mine.length) return;
      const lastMine = mine[mine.length - 1];
      if (!inWindow(lastMine.time)) return;
      items.push({
        type: cfg.type, typeLabel: resolveTypeLabel(cfg.typeLabel, rec),
        code: cfg.codeOf(rec), title: cfg.titleOf(rec), dept: rec.dept,
        submitter: cfg.submitterOf ? cfg.submitterOf(rec) : '',
        stepLabel: status === 'APPROVED' ? '✅ Bạn đã duyệt' : '❌ Bạn đã từ chối',
        createdAt: lastMine.time,
        statusBadge,
        // rec.orderLocationType (STORE/HO) — CHỈ có ý nghĩa cho cfg.type==='operationOrders' (đơn hàng
        // Vận Hành gộp chung 1 "kind" nhưng 2 sub-tab STORE/HO riêng, xem gotoApprovalHubOrigin() bên
        // dưới); undefined ở mọi cfg.type khác, tham số dư bị bỏ qua vô hại.
        actions: [{ label: '🔍 Xem', fn: 'gotoApprovalHubOrigin', args: [cfg.type, rec.orderLocationType], primary: true }]
      });
    });
  }

  addProcessedItems(DB.docs, { type: 'doc', typeLabel: '📂 Tài liệu', codeOf: r => r.displayCode || r.code, titleOf: r => r.title, submitterOf: r => resolveApprovalHubSubmitter(r, 'uploader', 'uploaderName') });
  addProcessedItems(DB.submissions, { type: 'submission', typeLabel: '📜 Văn bản trình', codeOf: r => r.code, titleOf: r => r.title, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName') });
  // LỖI THẬT đã vá (12/2026, người dùng báo "đã duyệt ở Đăng Ký Xe sao không hiện ở Hub Phê Duyệt"):
  // CÙNG DẠNG lỗi đã vá cho operationOrders ở trên (xem chú thích đầy đủ tại định nghĩa addProcessedItems()) —
  // sau khi duyệt, 1 chuyến xe KHÔNG dừng ở status==='APPROVED' mà module-dangkyxe.js tự chuyển tiếp qua
  // IN_PROGRESS (lái xe xác nhận chuyến)/AWAITING_EVALUATION (chờ đánh giá)/COMPLETED (hoàn thành), và có
  // thể CANCELLED (hủy chuyến SAU KHI đã duyệt, khác hẳn hủy lúc còn PENDING) — thiếu matchStatuses khiến
  // mục "Hồ Sơ Đã Xử Lý > Đã Duyệt" KHÔNG BAO GIỜ còn thấy các chuyến đã qua bước duyệt (chỉ còn thấy đúng
  // khoảnh khắc ngắn ngủi status vẫn còn APPROVED, trước khi lái xe xác nhận). REJECTED không cần override
  // (hồ sơ bị từ chối luôn dừng hẳn ở đó).
  addProcessedItems(DB.carRegs, { type: 'car', typeLabel: '🚗 Đăng ký xe', codeOf: r => r.code, titleOf: r => r.destination, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName') },
    { matchStatuses: status === 'APPROVED' ? ['APPROVED', 'IN_PROGRESS', 'AWAITING_EVALUATION', 'COMPLETED', 'CANCELLED'] : null });

  [
    { subType: 'MUA_BAN', type: 'officeBuy', typeLabel: '🛒 Mua Bán' },
    { subType: 'SUA_CHUA', type: 'officeFix', typeLabel: '🔧 Sửa Chữa' }
  ].forEach(({ subType, type, typeLabel }) => {
    addProcessedItems((DB.officeReqs || []).filter(o => o.subType === subType), { type, typeLabel, codeOf: r => r.code, titleOf: r => r.title, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName') });
  });

  addProcessedItems(DB.vppRegistrations, { type: 'vpp', typeLabel: '🖇️ Văn phòng phẩm', codeOf: r => r.code, titleOf: r => r.periodName || r.code, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName') });
  addProcessedItems(DB.itPriceApprovals, {
    type: 'itPrice', typeLabel: r => r.priceType === 'WHOLESALE' ? '🏷️ Hỗ Trợ IT - Duyệt giá Bán Buôn' : '🏷️ Hỗ Trợ IT - Duyệt giá Bán Lẻ',
    codeOf: r => r.code, titleOf: r => r.productName,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName')
  });
  addProcessedItems(DB.budgetEntries, { type: 'budget', typeLabel: '📊 Ngân Sách', codeOf: r => r.code, titleOf: r => r.periodName || r.code });
  addProcessedItems(DB.operationOrders, {
    type: 'operationOrders', typeLabel: r => r.orderLocationType === 'HO' ? '📦 Vận Hành - Đặt Hàng Tại HO' : '📦 Vận Hành - Đặt Hàng Tại Siêu Thị', codeOf: r => r.code, titleOf: r => r.title,
    submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', 'creatorName'),
    // Xem chú thích matchStatuses ở định nghĩa addProcessedItems() phía trên — REJECTED không cần override
    // (hồ sơ bị từ chối luôn dừng hẳn ở đó, không có giai đoạn tiếp theo nào khác).
    matchStatuses: status === 'APPROVED' ? ['APPROVED', 'AWAITING_RECEIPT', 'RECEIVED', 'RECEIPT_CANCELLED'] : null
  });
  addProcessedItems(DB.operationStoreOpenings, { type: 'operationStoreOpenings', typeLabel: '🏬 QLDA - Mở Mới Siêu Thị', codeOf: r => r.code, titleOf: r => r.storeName });
  addProcessedItems(DB.operationRepairs, { type: 'operationRepairs', typeLabel: '🔧 QLDA - Sửa Chữa Siêu Thị', codeOf: r => r.code, titleOf: r => r.storeName });

  addProcessedItems(
    (DB.contracts || []).filter(c => !c.isAddendum),
    { type: 'contract', typeLabel: '📄 Hợp đồng', codeOf: r => r.code, titleOf: r => r.title, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', null) },
    { status: 'approvalStatus' }
  );
  addProcessedItems(
    (DB.contracts || []).filter(c => !c.isAddendum),
    { type: 'contractSigned', typeLabel: '📝 Tài liệu ký HĐ', codeOf: r => r.code, titleOf: r => r.title, submitterOf: r => resolveApprovalHubSubmitter(r, 'creator', null) },
    { status: 'signedFileStatus', history: 'signedFileHistory' }
  );

  // 3 module quyền phẳng (không có lịch sử theo bước, chỉ 1 lần duyệt/từ chối) — dùng thẳng
  // approvedBy/rejectedBy + mốc thời gian riêng của từng bản ghi, cùng điều kiện quyền với nhánh PENDING
  // ở getMyPendingApprovals(). Phòng họp KHÔNG có khái niệm "từ chối" (chỉ Duyệt/Huỷ) nên bỏ qua khi
  // status === 'REJECTED'. Thanh toán tương tự — không có hành động từ chối.
  // LỖI THẬT đã vá (12/2026, rà soát sau đợt vá carRegs — người dùng hỏi "còn module nào khác bị mất
  // không"): CÙNG DẠNG lỗi — routes/meetingActions.js cho phép huỷ 1 lịch TỪ CẢ PENDING LẪN APPROVED
  // ("huỷ hợp lệ từ PENDING/APPROVED", xem chú thích tại đó), nhưng chỉ lọc `m.status === 'APPROVED'`
  // nghĩa đen ở đây — lịch đã duyệt rồi bị người tạo (hoặc meetingCancel) huỷ sau đó sẽ "biến mất" khỏi
  // mục "Đã duyệt" dù người này ĐÃ THẬT SỰ duyệt nó. `approvedBy`/`approvedAt` KHÔNG bị xoá khi huỷ (xem
  // routes/meetingActions.js — chỉ nhánh 'approve' mới ghi 2 field này) nên vẫn lọc đúng người/đúng mốc
  // thời gian như cũ, chỉ cần nới thêm điều kiện status.
  if (status === 'APPROVED' && canApproveMeeting(user)) {
    (DB.meetings || []).filter(m => (m.status === 'APPROVED' || m.status === 'CANCELLED') && m.approvedBy === user.username && inWindow(m.approvedAt)).forEach(m => {
      items.push({
        type: 'meeting', typeLabel: '📅 Phòng họp', code: m.code, title: m.title, dept: m.dept,
        submitter: resolveApprovalHubSubmitter(m, 'creator', 'creatorName'),
        stepLabel: '✅ Bạn đã duyệt', createdAt: m.approvedAt,
        statusBadge,
        actions: [{ label: '🔍 Xem', fn: 'gotoApprovalHubOrigin', args: ['meeting'], primary: true }]
      });
    });
  }

  if (canApproveInternalPost(user)) {
    const actorField = status === 'APPROVED' ? 'approvedBy' : 'rejectedBy';
    const dateField = status === 'APPROVED' ? 'approvedAt' : 'rejectedAt';
    // LỖI THẬT đã vá (12/2026, rà soát tiếp sau carRegs/meetings — cùng dạng): hideInternalPost()
    // (lib/recordActions.js) cho phép ẩn 1 bài "💬 Góc chia sẻ" ĐÃ DUYỆT (status 'APPROVED' -> 'HIDDEN'),
    // KHÔNG xoá approvedBy/approvedAt. Lọc đúng nghĩa đen `p.status === status` khiến bài biến mất khỏi
    // "Đã duyệt" của người đã duyệt ngay khi bị ẩn. unhideInternalPost() trả lại đúng 'APPROVED' nên chỉ
    // cần coi HIDDEN là 1 biến thể của APPROVED ở đây — REJECTED không có trạng thái HIDDEN tương ứng
    // (hideInternalPost() chỉ nhận post đang APPROVED) nên không cần đụng tới nhánh đó.
    (DB.internalPosts || []).filter(p => p.type === 'SHARE' && (p.status === status || (status === 'APPROVED' && p.status === 'HIDDEN')) && p[actorField] === user.username && inWindow(p[dateField])).forEach(p => {
      items.push({
        type: 'internalShare', typeLabel: '💬 Góc chia sẻ', code: p.code, title: p.title, dept: p.dept,
        submitter: resolveApprovalHubSubmitter(p, 'author', 'authorName'),
        stepLabel: status === 'APPROVED' ? '✅ Bạn đã duyệt' : '❌ Bạn đã từ chối', createdAt: p[dateField],
        statusBadge,
        actions: [{ label: '🔍 Xem', fn: 'gotoApprovalHubOrigin', args: ['internalShare'], primary: true }]
      });
    });
  }

  // Giấy Phép — quyền phẳng, không có approvedBy/rejectedBy riêng như Góc chia sẻ mà ghi trực tiếp vào
  // history (khớp lib/recordActions.js approveLicense()/rejectLicense(), field "by"/"action" thay vì
  // "username"/status như addProcessedItems() ở trên).
  if (user.perms?.admin || user.perms?.licenseApprove) {
    (DB.licenses || []).filter(l => l.status === status).forEach(l => {
      const mine = (l.history || []).filter(h => h.by === user.username && h.action === status);
      if (!mine.length) return;
      const lastMine = mine[mine.length - 1];
      if (!inWindow(lastMine.time)) return;
      items.push({
        type: 'license', typeLabel: '📜 Giấy phép', code: l.displayCode || l.code, title: l.licenseType, dept: l.dept,
        submitter: resolveApprovalHubSubmitter(l, 'creator', 'creatorName'),
        stepLabel: status === 'APPROVED' ? '✅ Bạn đã duyệt' : '❌ Bạn đã từ chối', createdAt: lastMine.time,
        statusBadge,
        actions: [{ label: '🔍 Xem', fn: 'gotoApprovalHubOrigin', args: ['license'], primary: true }]
      });
    });
  }

  if (status === 'APPROVED' && canManagePaymentRequestsClient(user)) {
    (DB.paymentRequests || []).filter(pr => (pr.status === 'APPROVED' || pr.status === 'PAID') && pr.approvedBy === user.username && inWindow(pr.approvedAt)).forEach(pr => {
      items.push({
        type: 'payment', typeLabel: '💰 Thanh toán', code: pr.sourceCode || String(pr.id), title: pr.title, dept: pr.dept,
        submitter: resolveApprovalHubSubmitter(pr, 'createdBy', 'createdByName'),
        stepLabel: '✅ Bạn đã duyệt', createdAt: pr.approvedAt,
        statusBadge,
        actions: [{ label: '🔍 Xem', fn: 'gotoApprovalHubOrigin', args: ['payment'], primary: true }]
      });
    });
  }

  items.sort((a, b) => (parseVNDateTime(b.createdAt)?.getTime() || 0) - (parseVNDateTime(a.createdAt)?.getTime() || 0));
  return items;
}

// Điều hướng từ 1 dòng ĐÃ XỬ LÝ trong màn Phê Duyệt sang đúng module gốc — tự set (nếu module đó có sẵn
// ô lọc trạng thái riêng) đúng bộ lọc khớp trạng thái đang xem ở Hub, để thấy ngay đúng hồ sơ mà không
// cần tự lọc lại thủ công. CHỈ điều hướng UI, không đọc/ghi gì thêm — hồ sơ luôn nằm nguyên ở module gốc
// (đúng nguyên tắc Hub thuần lớp UI tổng hợp, xem đầu khối PHÊ DUYỆT).
// Ha tang: nap module theo cum, dot 7 - switchTab() gio la HAM BAT DONG BO (co the phai nap 1 cum
// module-*.js chua tung mo trong phien) - PHAI cho no nap XONG (await) TRUOC KHI goi setXSubTab()/
// setStatus() ngay sau, neu khong cac ham do (dinh nghia trong CHINH cum vua await) co the chay truoc
// khi cum kip nap xong, gay ReferenceError hoac chay tren DOM chua san sang.
async function gotoApprovalHubOrigin(type, orderLocationType) {
  const status = document.getElementById('approvalHubFilterStatus').value || 'APPROVED';
  const setStatus = (selectId, onChangeFn) => {
    const el = document.getElementById(selectId);
    if (el) { el.value = status; onChangeFn(); }
  };
  try {
    switch (type) {
      case 'doc': await switchTab('doc'); setStatus('filterStatus', onFilterChange); break;
      case 'submission': await switchTab('submission'); setStatus('filterStatusSub', onSubFilterChange); break;
      case 'car': await switchTab('car'); setStatus('filterStatusCar', onCarFilterChange); break;
      case 'officeBuy': await switchTab('office'); setOfficeSubTab('MUA_BAN'); setStatus('filterStatusOffice', onOfficeFilterChange); break;
      case 'officeFix': await switchTab('office'); setOfficeSubTab('SUA_CHUA'); setStatus('filterStatusOffice', onOfficeFilterChange); break;
      case 'vpp': await switchTab('vpp'); setVppSubTab('REGISTER'); break;
      case 'itPrice': await switchTab('itSupport'); setItSupportSubTab('PRICE'); setStatus('filterStatusItPrice', onItPriceFilterChange); break;
      case 'budget': await switchTab('budget'); break;
      // LỖI ĐÃ VÁ (mục 2 kế hoạch 10/2026): trước đây Tab Phê Duyệt chỉ hiện PENDING nên "🔍 Xem" ở đây
      // trỏ về 1 tab KHÔNG hiện hồ sơ REJECTED — link chết. Nay Tab Phê Duyệt đã hiện được REJECTED
      // (xem renderContracts() ở module-hopdong.js) nhưng vẫn cần tự set đúng bộ lọc "Bị Từ Chối" để hồ
      // sơ hiện NGAY, không bắt người dùng tự bấm thêm thẻ Dashboard.
      case 'contract':
        await switchTab('contract'); setContractSubTab('APPROVAL');
        if (status === 'REJECTED') setStatus('filterContractType', onContractFilterChange);
        break;
      case 'contractSigned':
        await switchTab('contract'); setContractSubTab('MANAGE');
        if (status === 'REJECTED') setStatus('filterSignedStatusContract', onContractFilterChange);
        break;
      case 'meeting': await switchTab('meeting'); setStatus('filterStatusMeeting', onMeetingFilterChange); break;
      case 'internalShare': await switchTab('internal'); setInternalSubTab('SHARE'); break;
      case 'payment': await switchTab('office'); setOfficeSubTab('PAYMENT'); break;
      case 'license': await switchTab('license'); setStatus('filterLicenseStatus', onLicenseFilterChange); break;
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 4-agent song song, 9/2026): thiếu hẳn 3 case này khiến "🔍 Xem" cho
      // BẤT KỲ hồ sơ Vận Hành nào (Đơn Hàng/Mở Mới Siêu Thị/Sửa Chữa Siêu Thị) đã Duyệt/Từ Chối ở Đã Xử Lý
      // đều rơi vào default (chỉ mở lại Approval Hub) — link chết, 100% tái hiện với mọi người dùng.
      // operationOrders gộp CHUNG 1 "kind" cho cả STORE/HO (khớp addProcessedItems(DB.operationOrders,...)
      // ở trên) nên cần thêm tham số orderLocationType (đã truyền qua args[1], xem addProcessedItems())
      // để mở đúng sub-tab STORE/HO thay vì luôn mặc định 1 bên.
      case 'operationOrders':
        await switchTab('vanHanh'); setVanHanhSubTab('ORDERS');
        setOperationOrderSubTab(orderLocationType === 'HO' ? 'HO' : 'STORE');
        setStatus('filterStatusOperationOrder', onOperationOrderFilterChange);
        break;
      case 'operationStoreOpenings':
        await switchTab('vanHanh'); setVanHanhSubTab('STORE'); setOperationStoreSubTab('OPEN');
        setStatus('filterStatusOperationStoreOpen', onOperationStoreOpenFilterChange);
        break;
      case 'operationRepairs':
        await switchTab('vanHanh'); setVanHanhSubTab('STORE'); setOperationStoreSubTab('REPAIR');
        setStatus('filterStatusOperationRepair', onOperationRepairFilterChange);
        break;
      default: await switchTab('approvalHub');
    }
  } catch (err) {
    console.error('gotoApprovalHubOrigin: không tải được mô-đun đích', type, err);
    alert('⛔ Không tải được nội dung mô-đun. Vui lòng kiểm tra kết nối mạng và thử lại.');
  }
}

// Nhãn nút nav hiện thẳng số hồ sơ chờ (không cần mở hộp thư mới thấy — đúng mục đích "phê duyệt
// nhanh") — gọi lại ở finishLogin() và mỗi lần switchTab() để số luôn khớp thực tế.
function updateApprovalHubBadge() {
  const label = document.getElementById('approvalHubNavLabel');
  updateInternalShareBadge();
  // updateHrFeedbackBadge() (module-hcrcdonghanh.js, cụm "hcrcdonghanh") gọi Ở MỌI switchTab()/lần đăng
  // nhập, không riêng gì tab Nhân Sự — Hạ tầng: nạp module theo cụm, đợt 7. Cụm này có thể CHƯA nạp
  // (chưa vào tab "Nhân Sự" trong phiên) — không ép cả switchTab() phải chờ đồng bộ cho 1 số đếm phụ:
  // nếu đã sẵn sàng thì cập nhật ngay (giữ nguyên hành vi cũ, không tốn gì thêm); nếu chưa, âm thầm nạp
  // nền rồi tự cập nhật lại đúng số ngay khi xong (badge có thể trễ vài trăm mili-giây ở LẦN ĐẦU trong
  // phiên, không bao giờ bị bỏ sót vĩnh viễn).
  if (typeof updateHrFeedbackBadge === 'function') {
    updateHrFeedbackBadge();
  } else {
    loadModuleGroup('hcrcdonghanh').then(() => {
      if (typeof updateHrFeedbackBadge === 'function') updateHrFeedbackBadge();
    }).catch(err => console.error('updateApprovalHubBadge: không tải được cụm hcrcdonghanh', err));
  }
  if (!label) return;
  if (!currentUser || !canAccessApprovalHub(currentUser)) { label.innerText = 'Phê Duyệt'; return; }
  const count = getMyPendingApprovals(currentUser).length;
  label.innerText = count > 0 ? `Phê Duyệt (${count})` : 'Phê Duyệt';
}

// Hiện thẳng số bài "Góc chia sẻ" đang chờ duyệt + bình luận bị gắn cờ NGAY TRÊN nhãn nút Góc Chia Sẻ
// (cả mục dropdown "Truyền thông" lẫn sub-tab bên trong module) — người có quyền internalPostApprove
// trước đây chỉ thấy số này khi mở riêng "✅ Phê Duyệt", dễ bỏ sót nếu ghé thẳng Truyền Thông Nội Bộ mà
// không biết hộp thư gộp đó tồn tại. Gọi cùng updateApprovalHubBadge() nên luôn khớp số liệu mới nhất.
function updateInternalShareBadge() {
  const dropdownLabel = document.getElementById('internalShareDropdownLabel');
  const subTabLabel = document.getElementById('internalShareSubTabLabel');
  if (!dropdownLabel && !subTabLabel) return;
  let count = 0;
  if (currentUser && canApproveInternalPost(currentUser)) {
    (DB.internalPosts || []).forEach(p => {
      if (p.type === 'SHARE' && p.status === 'PENDING') count++;
      count += (p.comments || []).filter(c => c.flagged).length;
    });
  }
  const text = count > 0 ? `💬 Góc Chia Sẻ (${count})` : '💬 Góc Chia Sẻ';
  if (dropdownLabel) dropdownLabel.innerText = text;
  if (subTabLabel) subTabLabel.innerText = text;
}

// Gọi ở CUỐI mọi hàm duyệt/từ chối/xác nhận (dù được bấm từ đâu — ngay tại module gốc hay từ chính
// màn "Phê Duyệt") để cả số đếm trên nav lẫn bảng Hộp Thư Phê Duyệt (nếu đang mở) luôn khớp dữ liệu
// mới nhất ngay lập tức — trước đây mỗi hàm chỉ tự render lại đúng module gốc của nó (vd renderDocs()),
// không đụng gì tới #approvalHubSection, nên hồ sơ vừa duyệt xong vẫn hiện y nguyên trong danh sách chờ
// nếu người dùng đang đứng ở màn Phê Duyệt, gây nhầm lẫn "duyệt rồi mà sao vẫn còn đó".
function refreshApprovalSurfaces() {
  updateApprovalHubBadge();
  if (!document.getElementById('approvalHubSection').classList.contains('hidden')) renderApprovalHub();
}

// LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — danh sách PENDING ở Tab Phê Duyệt KHÔNG sắp theo thời gian
// mới nhất, mà sắp CŨ nhất trước — xem chú thích cũ ngay dưới renderApprovalHub()): người dùng xác nhận
// muốn ĐỔI mặc định sang mới nhất lên đầu, VÀ thêm nút tự đổi chiều. 'desc' = mới nhất trước (mặc định
// mới), 'asc' = cũ nhất trước (hành vi PENDING cũ). State ở module-scope (không phải DOM) vì phải giữ
// nguyên qua nhiều lần renderApprovalHub() (đổi bộ lọc không được làm mất lựa chọn chiều sắp xếp).
// Thấp (đã vá, audit v25.51→v25.63): đọc lại lựa chọn chiều sắp xếp đã lưu (localStorage, per-browser,
// giống khuôn 'vpdt_sidebar_collapsed' ở core.js) để KHÔNG bị reset về 'desc' mỗi khi F5/đăng nhập lại.
const APPROVAL_HUB_SORT_DIR_KEY = 'vpdt_approval_hub_sort_dir';
let approvalHubSortDir = (localStorage.getItem(APPROVAL_HUB_SORT_DIR_KEY) === 'asc') ? 'asc' : 'desc';

function toggleApprovalHubSortDir() {
  approvalHubSortDir = approvalHubSortDir === 'desc' ? 'asc' : 'desc';
  localStorage.setItem(APPROVAL_HUB_SORT_DIR_KEY, approvalHubSortDir);
  renderApprovalHub();
}

function renderApprovalHub() {
  const statusFilter = document.getElementById('approvalHubFilterStatus').value || 'PENDING';
  document.getElementById('approvalHubRangeWrap').classList.toggle('hidden', statusFilter === 'PENDING');
  document.getElementById('approvalHubDateColLabel').innerText = statusFilter === 'PENDING' ? 'Ngày Tạo' : 'Ngày Xử Lý';

  let items;
  if (statusFilter === 'PENDING') {
    items = getMyPendingApprovals(currentUser);
  } else {
    const rangeDays = Number(document.getElementById('approvalHubFilterRange').value || 90);
    const sinceMs = rangeDays > 0 ? Date.now() - rangeDays * 24 * 60 * 60 * 1000 : 0;
    items = getMyProcessedApprovals(currentUser, statusFilter, sinceMs);
  }

  // Đổ danh sách Loại vào bộ lọc — chỉ liệt kê loại THỰC SỰ đang có hồ sơ (theo đúng trạng thái đang
  // xem), không hiện loại rỗng.
  const typeSelect = document.getElementById('approvalHubFilterType');
  const typesPresent = [...new Map(items.map(it => [it.type, it.typeLabel])).entries()];
  const prevTypeValue = typeSelect.value;
  typeSelect.innerHTML = '<option value="">-- Tất cả loại --</option>' +
    typesPresent.map(([type, label]) => `<option value="${escapeHtml(type)}">${escapeHtml(label)}</option>`).join('');
  typeSelect.value = typesPresent.some(([type]) => type === prevTypeValue) ? prevTypeValue : '';

  const typeFilter = typeSelect.value;
  const keyword = (document.getElementById('approvalHubSearch').value || '').trim().toLowerCase();

  let filtered = items;
  if (typeFilter) filtered = filtered.filter(it => it.type === typeFilter);
  if (keyword) {
    filtered = filtered.filter(it =>
      (it.code || '').toLowerCase().includes(keyword) || (it.title || '').toLowerCase().includes(keyword)
    );
  }
  // Sắp theo approvalHubSortDir (mặc định 'desc' = mới nhất lên đầu, đổi được qua nút toggle ở UI — xem
  // toggleApprovalHubSortDir() và chú thích approvalHubSortDir ở trên). Áp dụng CHUNG cho cả PENDING lẫn
  // Đã xử lý — trước đây PENDING bị ép cứng "cũ nhất trước" theo yêu cầu nghiệp vụ cũ (ưu tiên xử lý hồ
  // sơ tồn lâu), nhưng người dùng xác nhận (10/2026) muốn đổi mặc định sang mới nhất trước, kèm nút tự
  // đổi chiều khi cần quay lại cách sắp cũ. Dùng parseVNDateTime() trước khi so sánh vì createdAt là
  // chuỗi "HH:MM:SS D/M/YYYY" của vi-VN — new Date(chuỗi_này) luôn ra Invalid Date/NaN.
  filtered.sort((a, b) => {
    const da = parseVNDateTime(a.createdAt) || new Date(a.createdAt);
    const db = parseVNDateTime(b.createdAt) || new Date(b.createdAt);
    const diff = da.getTime() - db.getTime();
    return approvalHubSortDir === 'asc' ? diff : -diff;
  });

  const sortBtn = document.getElementById('approvalHubSortDirBtn');
  if (sortBtn) {
    sortBtn.innerText = approvalHubSortDir === 'desc' ? '⬇️ Mới nhất trước' : '⬆️ Cũ nhất trước';
  }

  document.getElementById('approvalHubEmptyNote').classList.toggle('hidden', items.length > 0);
  document.getElementById('approvalHubEmptyNote').innerText = statusFilter === 'PENDING'
    ? '🎉 Hiện không có hồ sơ nào chờ bạn duyệt.'
    : 'Không có hồ sơ nào khớp bộ lọc hiện tại.';
  document.getElementById('approvalHubListWrap').classList.toggle('hidden', filtered.length === 0);

  document.getElementById('approvalHubTableBody').innerHTML = filtered.map(it => `
    <tr class="hover:bg-gray-50 transition border-b">
      <td class="p-2 whitespace-nowrap">${escapeHtml(it.typeLabel)}</td>
      <td class="p-2 font-mono font-bold text-blue-700">${escapeHtml(it.code || '')}${it.submitter ? `<div class="font-sans font-normal text-[11px] text-gray-500 normal-case whitespace-normal">Gửi: ${escapeHtml(it.submitter)}</div>` : ''}</td>
      <td class="p-2 font-semibold text-gray-800">${escapeHtml(it.title || '')}</td>
      <td class="p-2 text-gray-600">${escapeHtml(it.dept || '')}</td>
      <td class="p-2 text-xs text-gray-600">${escapeHtml(it.stepLabel || '')}</td>
      <td class="p-2 whitespace-nowrap">${it.statusBadge || ''}</td>
      <td class="p-2 text-xs text-gray-500 whitespace-nowrap">${escapeHtml(it.createdAt || '')}</td>
      <td class="p-2 text-center space-x-1 whitespace-nowrap">
        ${it.actions.map(a => `<button data-op="${escapeHtml(a.fn)}"${(a.args || []).map((v, i) => ` data-arg${i}="${escapeHtml(String(v))}"`).join('')} class="px-2 py-1 rounded text-xs font-bold ${a.label.startsWith('🔍') ? 'bg-sky-600 text-white hover:bg-sky-700' : (a.primary ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-red-600 text-white hover:bg-red-700')}">${a.label}</button>`).join(' ')}
      </td>
    </tr>
  `).join('');

  updateApprovalHubBadge();
  // "Việc D" (11/2026) — mỗi lần bảng vẽ lại (cả nhịp poll ngầm 3s LẪN bấm nút "🔄 Làm Mới" tay) đều cập
  // nhật mốc "Cập nhật lúc..." — xem refreshApprovalHubManually() ngay dưới.
  updateApprovalHubLastUpdatedLabel();
}

// "Việc D" (MỚI, 11/2026, phản hồi người dùng "auto refresh... có phê duyệt nhưng chưa thấy để xử lý
// tiếp"): nút "🔄 Làm Mới" TAY ở đầu màn Hộp Thư Phê Duyệt (index.html, #approvalHubRefreshBtn) — bấm là
// tải lại NGAY, bỏ qua HẲN 2 lớp "chữ ký không đổi thì khỏi tải lại" của runApprovalPollTick() (core.js,
// lastSeenApprovalSignature/lastAppliedApprovalSignature) vì đây là ý định CHỦ ĐỘNG của người dùng, không
// phải nhịp ngầm — họ bấm nghĩa là họ MUỐN thấy đúng trạng thái mới nhất ngay lúc này, không cần chờ chữ
// ký đổi.
// LỖI ĐÃ VÁ TRƯỚC KHI KỊP ĐƯA VÀO PRODUCTION (tự rà soát lại trước khi báo hoàn tất, test thật phát hiện):
// ban đầu gọi initDatabase(currentUser) KHÔNG kèm {silent:true} với ý định "để lỗi tự lộ ra ngoài cho
// catch bên dưới xử lý" — nhưng initDatabase() ở chế độ KHÔNG silent lại TỰ alert() lỗi của CHÍNH NÓ rồi
// NUỐT LUÔN (không throw lại, xem catch cuối initDatabase() — chỉ throw lại khi silent:true), khiến khối
// catch bên dưới KHÔNG BAO GIỜ nhận được lỗi để tự alert thông báo rõ hơn ("⛔ Không thể làm mới: ...") —
// y hệt lớp lỗi "silent giả" đã từng vá ở runApprovalPollTick() (task #133). Phải dùng {silent:true} để
// initDatabase() NÉM LẠI lỗi, cho khối catch ở đây thật sự chạy.
async function refreshApprovalHubManually() {
  const btn = document.getElementById('approvalHubRefreshBtn');
  if (btn) { btn.disabled = true; btn.innerText = '⏳ Đang làm mới...'; }
  try {
    await initDatabase(currentUser, { silent: true });
    renderApprovalHub();
  } catch (e) {
    alert('⛔ Không thể làm mới: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = '🔄 Làm Mới'; }
  }
}

function updateApprovalHubLastUpdatedLabel() {
  const el = document.getElementById('approvalHubLastUpdated');
  if (!el) return;
  // LỖI ĐÃ VÁ TRƯỚC KHI KỊP ĐƯA VÀO PRODUCTION (tự rà soát lại trước khi báo hoàn tất): hàm này được gọi
  // ở CUỐI MỌI lượt renderApprovalHub() (kể cả đổi bộ lọc/đổi chiều sắp xếp — KHÔNG hề tải lại DB.* từ
  // server) — nếu dùng thẳng `new Date()` ở đây thì "Cập nhật lúc..." sẽ tự nhảy theo mỗi lần người dùng
  // chỉ đổi bộ lọc, nói dối là dữ liệu vừa mới tải lại trong khi KHÔNG hề có request nào gửi đi. Đọc
  // `lastDbLoadAt` (core.js, chỉ set đúng 1 chỗ — cuối initDatabase() khi tải THẬT thành công) để mốc này
  // luôn phản ánh ĐÚNG lần tải dữ liệu gần nhất, dù renderApprovalHub() được gọi lại bao nhiêu lần không
  // kèm tải mới (vẽ lại label = y nguyên giá trị cũ, không đổi).
  el.innerText = lastDbLoadAt ? `Cập nhật lúc ${lastDbLoadAt.toLocaleTimeString('vi-VN')}` : '';
}

// ===== Yêu Cầu Bổ Sung cho Giấy Phép, Ngân Sách, Điều Chuyển Đồng Phục, Công Việc, huỷ lớp Đào Tạo (v33.06) =====
// Máy chủ: lib/infoRequestModules.js, POST /api/records/<module>/<id>/request-info | supplement. Công & Phép có bản riêng ở module-conghop.js.
const INFO_REQUEST_UI = {
  licenses: { holder: r => (r.status === 'PENDING' ? r : null), owner: r => r.creator, redraw: () => renderLicenses() },
  budgetLines: { holder: r => (r.status === 'SUBMITTED' ? r : null), owner: r => r.createdBy, redraw: r => renderBudgetLineList(r.stage) },
  uniformTransfers: { holder: r => (r.status === 'PENDING_APPROVAL' ? r : null), owner: r => r.requestedBy, redraw: () => { renderUniformTransferApprovalQueue(); renderUniformTransfersTable(); } },
  tasks: { holder: r => r.pendingExtension || r.pendingCancellation || null, owner: r => (r.pendingExtension || r.pendingCancellation)?.requestedBy, redraw: () => renderTasks() },
  itSupportTickets: { holder: r => (r.approvalStatus === 'PENDING' && ['TODO', 'DOING'].includes(r.status) ? r : null), owner: r => r.escalatedBy, redraw: () => { renderItTickets(); renderItTicketModal(); } },
  trainingRegistrations: { holder: r => r.pendingCancellation || null, owner: r => r.creator, redraw: () => { renderTrainingResultsModalBody(); renderTrainingCancelRequestsQueue(); renderTrainingMyRegs(); } }
};
// Bỏ qua dòng hỏng (đơn cũ có thể bị chèn sẵn khi nộp).
const infoRequestList = (rec) => (Array.isArray(rec?.infoRequests) ? rec.infoRequests.filter(x => x?.name && x.comment) : []);
function infoRequestOpen(module, r) { const last = infoRequestList(INFO_REQUEST_UI[module].holder(r)).at(-1); return !!last && !last.answeredAt; }
function infoRequestHTML(module, r) {
  const list = infoRequestList(INFO_REQUEST_UI[module].holder(r));
  const signs = eSignLines(r).map(t => `<div class="text-[11px] text-emerald-700 mt-1 text-left whitespace-normal">${t}</div>`).join('');
  return signs + (list.length ? `<div class="text-[11px] text-gray-600 mt-1 text-left whitespace-normal">${list.map(x => `📝 ${escapeHtml(x.name)} yêu cầu bổ sung: <b>${escapeHtml(x.comment)}</b><br>${x.answeredAt ? `↪️ Đã bổ sung: ${escapeHtml(x.answer)}` : '⏳ Chờ bổ sung'}`).join('<br>')}</div>` : '');
}
const infoRequestBtn = (op, module, id, label) => `<button type="button" data-op="${op}" data-arg0="${module}" data-arg1="${id}" class="bg-amber-500 text-white px-2 py-1 rounded text-xs font-bold hover:bg-amber-600 whitespace-nowrap">${label}</button>`;
// Nút cho người duyệt (nơi gọi đã kiểm quyền duyệt) và nút trả lời cho người gửi yêu cầu.
const infoAskBtn = (module, r) => (INFO_REQUEST_UI[module].holder(r) && !infoRequestOpen(module, r) ? infoRequestBtn('askInfoRequest', module, r.id, '📝 Yêu Cầu Bổ Sung') : '');
const infoAnswerBtn = (module, r) => (infoRequestOpen(module, r) && INFO_REQUEST_UI[module].owner(r) === currentUser.username ? infoRequestBtn('answerInfoRequest', module, r.id, '📝 Bổ Sung') : '');
async function sendInfoRequest(module, id, action, body, done) {
  let item;
  try { item = (await callRecordAction(module, Number(id), action, body)).item; } catch (err) { return alert(`⛔ ${err.message}`); }
  const list = DB[module] || [], i = list.findIndex(x => x.id === Number(id)); if (i !== -1) list[i] = item;
  showApprovalToast(done);
  try { INFO_REQUEST_UI[module].redraw(item); } catch (err) { /* bấm từ hộp Phê Duyệt chung: màn của module chưa mở nên không có gì để vẽ lại */ }
  refreshApprovalSurfaces();
}
async function askInfoRequest(module, id) { const comment = (prompt('Cần người gửi bổ sung gì?') || '').trim(); if (comment) await sendInfoRequest(module, id, 'request-info', { comment }, '📝 Đã gửi yêu cầu bổ sung.'); }
async function answerInfoRequest(module, id) { const answer = (prompt('Nội dung bổ sung:') || '').trim(); if (answer) await sendInfoRequest(module, id, 'supplement', { answer }, '✅ Đã gửi bổ sung cho người duyệt.'); }
const infoHubAction = (module, r) => (infoRequestOpen(module, r) ? [] : [{ label: '📝 Yêu cầu bổ sung', fn: 'askInfoRequest', args: [module, r.id] }]), infoHubStep = (module, r) => (infoRequestOpen(module, r) ? 'Chờ người gửi bổ sung' : '');
