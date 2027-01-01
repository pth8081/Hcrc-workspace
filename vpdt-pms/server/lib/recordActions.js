// lib/recordActions.js — Bước 2b (phương án C bảo mật): server tự xác minh quyền SỬA/XÓA/GIAO hồ sơ
// đã tồn tại (Hợp đồng, Biên bản họp, Công việc) — trước đây các thao tác này chỉ được chặn bằng hàm
// JS thuần ở client (canEditMeetingMinutesRecord()/canDeleteTaskRecord()/so sánh c.creator...), sau đó
// ghi thẳng TOÀN BỘ mảng dữ liệu lên qua POST /api/data/:key — 1 request tự soạn bỏ qua UI vẫn sửa/xóa
// được hồ sơ của người khác vì server chưa từng xác minh lại gì ở mức từng bản ghi.
//
// Khác lib/createValidation.js (đều là {all,depts} cho 6 module), 3 module ở đây có hình dạng quyền
// khác nhau nên không gộp vào 1 engine chung được: Hợp đồng chỉ theo "người tạo hoặc admin"; Biên bản
// họp thêm cờ minutesEdit (toàn công ty, không theo phòng ban) cho SỬA — riêng XÓA là quyền tối cao,
// chỉ Admin; Công việc theo NGƯỜI (assignedBy/assignee), hoàn toàn không có khái niệm phòng ban.
const { isOnlineClass, parseActualHours } = require('./trainingHours');
const { randomUUID } = require('crypto');
const docPublish = require('./docPublish');
const { HttpError } = require('./httpErrors');
const esign = require('./esign');
const { applyPaymentLimit, limitInstallmentsForStart } = require('./paymentRules');
const { scopeAllows, OFFICE_SUBTYPE_TO_PERM_FLAG, normalizeReportEntryPayload, buildEffectiveContractApprovalWorkflowServer, sanitizeUniformItems, sanitizeBudgetLines, getBudgetTemplateCustomFields, sanitizeBudgetCustomFields, resolveTrainingInstructorUsername, normalizeInviteList, INVITE_LIST_MAX, normalizeTrainingCourseFields, normalizeTrainingTestFields, assertTrainingTestGradingStructureUnchanged, normalizeTrainingPlanFields, normalizeOnboardingPathFields, normalizeCareerPathFields, normalizeRecruitmentJobFields, isValidYoutubeUrl, extractYoutubeVideoIdForThumbnail, buildEffectiveSubmissionWorkflowServer, resolveApprovalLevelRule, normalizeSubmissionCoreFields, validateRequiredCustomData, assertUploadedFileUrl, assertUploadedFileUrlList, canManageOperationRecord, HR_ONBOARDING_STAGES, HR_OFFBOARDING_STAGES, normalizeBudgetLineCoreFields, canCreateInternalPostType, prepareExtraApprovalSelectionForCreate, normalizeInternalPostContent, normalizeInternalPostMedia, isInternalPostImageAttachmentUrl, normalizeMeetingMinutesContent, resolveOperationPersonInChargeUsername, validateItPriceCoreFields, validateAndPrepareCreate, CREATE_MODULE_CONFIGS } = require('./createValidation');
const { validateRegistrationItems: validateVppRegItems, calcItemsTotal: calcVppItemsTotal, resolveVppDeptBudget, computeEligibleUnregisteredUsers: computeVppEligibleUnregisteredUsers, fillMissingPrices, vppPeriodNotStarted, missingPriceError } = require('./vppCatalog');
const { pastStartError } = require('./bookingTime');
const { sanitizePriceFileItems, sanitizeColumnLabels } = require('./priceFileParser');
const { resolveStepApproverUsernames } = require('./positionApprovers');
const { materializeReportPeriodPdf, writeMergedPdfFile } = require('./reportPdfMerge');
// recordCodeGen — dùng lại ĐÚNG hàm sinh mã ở SERVER (lib/recordCodeGen.js, xem chú thích đầu file đó)
// để SINH LẠI code/displayCode khi editDocDraft()/editContract() cho đổi cat/dept/type của hồ sơ GỐC
// (khớp phân loại/phòng ban MỚI, không để mã cũ lạc khỏi hồ sơ) — xem chú thích ở 2 hàm đó.
const recordCodeGen = require('./recordCodeGen');
const { adjustmentItems, computeSlipHoldings } = require('./uniformSlip');

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

// Thông báo (fire-and-forget — hàm gọi nó là SYNC, không await được) cho mọi admin ĐANG hoạt động khi 1
// hành động bị CHẶN vì quy trình duyệt thiếu người duyệt hợp lệ (10/2026, theo yêu cầu người dùng) —
// dùng ở submitPaymentRequest()/editPaymentRequest() (dept đổi giữa chừng). Mirror đúng tinh thần
// blockCreateForMissingApprover() ở routes/create.js (route tạo mới qua CREATE_MODULE_CONFIGS, chạy
// trong context async nên await được trực tiếp) — 2 module paymentRequests không tạo qua route đó (đi
// qua POST /api/paymentRequests/:id/submit riêng, lib/recordActions.js các hàm SYNC) nên không await
// được ở đây, chấp nhận "cố gắng gửi, lỗi thì chỉ log" thay vì đảm bảo gửi trước khi trả response.
function notifyAdminsNoApprover(appData, label, user, message) {
  const adminUsernames = (appData?.users || []).filter(u => u?.perms?.admin && u.active !== false).map(u => u.username);
  if (!adminUsernames.length) return;
  const { notifyUsers } = require('./notifications'); // require trễ — cùng lý do require trễ workflowEngine ở trên
  notifyUsers(adminUsernames, 'NO_APPROVER', `⚠️ Thiếu người duyệt: ${label}`,
    `${user?.name || user?.username || 'Người dùng'} vừa bị chặn vì thiếu cấu hình người duyệt hợp lệ. ${message}`,
    null).catch(err => console.error('notifyUsers (NO_APPROVER) lỗi:', err.message));
}

// ===================== HỢP ĐỒNG (sửa) =====================
// Khớp đúng danh sách field mà updateContractReq() ở index.html cho sửa — KHÔNG gồm code/creator/id
// (không đổi được), KHÔNG gồm customData (form sửa hợp đồng không thu thập lại).
const CONTRACT_EDITABLE_FIELDS = ['dept', 'custodianDept', 'type', 'title', 'partner', 'amount', 'startDate', 'endDate', 'content', 'paymentType'];

// hasAddenda: caller (routes/records.js) tự tra collection để biết hợp đồng gốc này đã có phụ lục
// nào kế thừa dept của nó hay chưa — file này không tự đọc DB (giữ đúng nguyên tắc cũ, xem đầu file).
// appData: caller tự đọc sẵn (workflows/contractApprovalDeptWorkflows/contractApprovalGroups) để dựng
// lại effectiveSteps/effectiveApprovers khi đổi dept — xem giải thích ở khối kiểm tra deptChanged bên dưới.
// existingCollection (tuỳ chọn, caller tự đọc sẵn getAllForCollection('contracts')) — CHỈ dùng để sinh
// lại code khi dept/type của hợp đồng GỐC thực sự đổi giá trị (xem khối regenerateCode bên dưới).
function editContract(payload, user, contract, hasAddenda, rootDept, appData, rootCustodianDept, existingCollection) {
  // Khớp đúng luật cũ ở client (openEditContract/updateContractReq): CHỈ người tạo mới sửa được.
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "hồ sơ NHÁP/BỊ TỪ CHỐI chỉ đúng người tạo sửa
  // được, admin cũng không → kẹt khi người tạo nghỉ việc"): trước đây admin KHÔNG có ngoại lệ nào — hợp
  // đồng NHÁP/BỊ TỪ CHỐI của 1 người đã nghỉ việc/bị khoá tài khoản kẹt vĩnh viễn, không ai sửa lại được
  // để gửi tiếp. Mở lối thoát CHỈ cho ADMIN (không mở rộng cho người khác), CHỈ áp dụng đúng 2 trạng
  // thái NHÁP/BỊ TỪ CHỐI (không phải PENDING — hồ sơ đang dở dang thật trong quy trình duyệt, ngoài
  // phạm vi lỗi này, vẫn giữ nguyên luật cũ "chỉ người tạo") — cùng khuôn lối thoát đã mở cho
  // CANCEL_FILE_PROPOSAL (lib/workflowEngine.js).
  // NEEDS_SUPPLEMENT (mục 2 kế hoạch 10/2026 — tách khỏi DRAFT để phân biệt "bị trả về bổ sung" với
  // "nháp mới chưa từng gửi") — cùng lối thoát admin như DRAFT/REJECTED.
  const isAdminEscapeStatus = contract.approvalStatus === 'DRAFT' || contract.approvalStatus === 'REJECTED' || contract.approvalStatus === 'NEEDS_SUPPLEMENT';
  if (contract.creator !== user.username && !(user.perms?.admin && isAdminEscapeStatus)) {
    throw new HttpError(403, 'Bạn chỉ có thể sửa hồ sơ hợp đồng do chính mình tạo!');
  }
  // Trước đây editContract() chỉ xét người tạo, không xét approvalStatus — hợp đồng đã qua đủ các
  // bước duyệt (thậm chí đã bắt đầu thanh toán) vẫn sửa được amount/dept/ngày hiệu lực tự do, khiến
  // giá trị/điều khoản thực tế lệch khỏi những gì đã được duyệt mà không ai hay.
  if (contract.approvalStatus === 'APPROVED') {
    throw new HttpError(409, 'Hợp đồng đã được phê duyệt xong, không thể sửa nữa');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');

  // Cùng 3 lớp kiểm tra mà nhánh TẠO (createValidation.js contracts.extraValidate) đã có nhưng nhánh
  // SỬA trước đây bỏ trống hoàn toàn (rà soát 8/2026):
  //  - Khuôn URL tệp: xem assertUploadedFileUrl() ở lib/createValidation.js (stored XSS + giả mạo
  //    fileUrl để phá lớp phân quyền theo hồ sơ của lib/fileAuthz.js).
  //  - Trường bắt buộc của Biểu Mẫu: form Sửa gửi lại nguyên customData, gửi {} là XOÁ SẠCH dữ liệu
  //    bắt buộc đã khai lúc tạo mà không ai kiểm lại. Dùng modKey 'CONTRACT_APPROVAL' (KHÔNG phải
  //    CONTRACT_MANAGE) vì hồ sơ "Nhập Hợp Đồng Đã Ký" luôn APPROVED ngay lúc tạo nên đã bị chặn sửa
  //    bởi khối kiểm tra approvalStatus === 'APPROVED' ở trên — chỉ hồ sơ đi luồng Phê Duyệt tới được đây.
  assertUploadedFileUrl(payload.fileUrl, 'Tệp hợp đồng');
  assertUploadedFileUrl(payload.signedFileUrl, 'Tài liệu ký');
  if (payload.customData !== undefined) {
    validateRequiredCustomData(payload.customData, appData?.formTemplates, 'CONTRACT_APPROVAL');
  }

  // Phụ lục kế thừa dept của hợp đồng gốc lúc tạo (xem createValidation.js contracts.extraValidate) —
  // đổi dept của hợp đồng gốc sau khi đã có phụ lục sẽ phá vỡ ràng buộc "phụ lục cùng phòng ban với
  // gốc", ảnh hưởng tới mọi chỗ lọc quyền theo phòng ban của phụ lục đó.
  // Lưu ý: về mặt runtime, nhánh này hiện luôn KHÔNG bao giờ tới lượt chạy — phụ lục chỉ được tạo khi
  // root.approvalStatus === 'APPROVED' (createValidation.js), và contracts không có đường quay lại
  // DRAFT/REJECTED sau khi đã APPROVED (không có REQUEST_CHANGES) — nên hasAddenda === true kéo theo
  // contract.approvalStatus luôn là 'APPROVED', bị chặn sớm hơn bởi khối kiểm tra APPROVED ở trên. Giữ
  // lại như lớp phòng vệ dự phòng (không phải lỗi) — nếu sau này contracts có thêm đường đưa hợp đồng
  // APPROVED quay lại sửa được (VD REQUEST_CHANGES), nhánh này mới thực sự phát huy tác dụng.
  if (!contract.isAddendum && hasAddenda && payload.dept !== undefined && payload.dept !== contract.dept) {
    throw new HttpError(409, 'Hợp đồng gốc đã có phụ lục — không thể đổi phòng ban');
  }
  // Cùng lý do — phụ lục kế thừa 'type' của hợp đồng gốc lúc tạo (payload.type = root.type,
  // createValidation.js contracts.extraValidate) và mã phụ lục (<mã gốc>-PLHD<n>) bám theo mã gốc; đổi
  // 'type' của gốc SAU KHI đã có phụ lục sẽ sinh lại mã gốc mới (xem regenerateContractCode bên dưới)
  // trong khi phụ lục vẫn mang type/tiền tố mã CŨ — 2 hồ sơ cùng 1 "gia đình" hợp đồng lệch hẳn phân
  // loại/mã hiển thị với nhau. Chặn ngay tại đây, cùng khuôn với chặn đổi dept ở trên.
  if (!contract.isAddendum && hasAddenda && payload.type !== undefined && payload.type !== contract.type) {
    throw new HttpError(409, 'Hợp đồng gốc đã có phụ lục — không thể đổi loại pháp lý');
  }
  // Ngược lại, SỬA ngay chính phụ lục (không phải hợp đồng gốc) mà đổi dept lệch khỏi gốc cũng phá vỡ
  // đúng ràng buộc đó — trước đây chỉ chặn chiều sửa hợp đồng gốc, còn sửa thẳng phụ lục thì không ai
  // kiểm tra lại gì cả (createValidation.js chỉ áp dụng lúc TẠO, không áp dụng lúc SỬA phụ lục).
  if (contract.isAddendum && rootDept !== undefined && payload.dept !== undefined && payload.dept !== rootDept) {
    throw new HttpError(409, 'Phòng ban của phụ lục phải khớp với hợp đồng gốc');
  }
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/Hợp Đồng/...", mức Cao): 'dept' nằm trong
  // CONTRACT_EDITABLE_FIELDS và được gán THẲNG vào hồ sơ (rồi dựng lại effectiveSteps/effectiveApprovers
  // theo phòng ban MỚI) mà KHÔNG hề kiểm phạm vi tạo hồ sơ của người sửa — khác hẳn 4 hàm sửa-nháp
  // tương đương (editDocDraft/editSubmissionDraft/editCarRegDraft/editOfficeReqDraft đều gọi
  // assertDeptScopeAllowed()). Hệ quả: người tạo tự chuyển hợp đồng của mình sang 1 phòng ban KHÔNG
  // thuộc scope contractCreate của họ (việc mà nhánh TẠO đã chặn kỹ ở validateAndPrepareCreate) và kéo
  // theo cả quy trình duyệt sang phòng ban đó — né người duyệt lẽ ra phải xem xét hồ sơ này. Kèm đối
  // chiếu danh mục phòng ban/siêu thị thật, cùng khuôn custodianDept ngay bên dưới.
  if (payload.dept !== undefined && payload.dept !== contract.dept) {
    // Làm gọn phân quyền Hợp Đồng (10/2026, "6-module"): contractCreate giờ là quyền PHẲNG (boolean) —
    // không còn {all,depts} để đọc. Quyền sửa đã được gác ở check creator/admin phía trên (ownership-
    // based, không cần contractCreate), nên ở đây chỉ còn cần re-check ĐÚNG phòng ban mới là CHÍNH
    // phòng ban của người sửa (forceOwnDept, khớp đúng luật lúc TẠO) — truyền scope rỗng {} để
    // assertDeptScopeAllowed()/scopeAllows() dùng nhánh "cùng phòng là được" có sẵn.
    assertDeptScopeAllowed(user, {}, payload.dept);
    const validDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
    if (validDepts.size && !validDepts.has(payload.dept)) {
      throw new HttpError(400, `Phòng ban không hợp lệ: ${payload.dept}`);
    }
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "'type' không đối chiếu danh mục" + "đổi dept/
  // type lúc SỬA không sinh lại code"): mã hợp đồng GỐC (HCRC-<viết tắt dept>-<viết tắt Loại Pháp Lý>-
  // <số 3 chữ số>, generateContractCode()/lib/recordCodeGen.js) được sinh 1 LẦN lúc TẠO theo ĐÚNG dept+
  // type lúc đó. CONTRACT_EDITABLE_FIELDS cho phép đổi cả 2 field này (dept chỉ khi CHƯA có phụ lục, xem
  // khối hasAddenda ở trên) mà trước đây (a) 'type' không hề đối chiếu danh mục thật (appData.contractTypes)
  // như 'dept' vừa làm ở trên, (b) không hồ sơ nào sinh lại mã, để lại hợp đồng mang mã không còn khớp
  // dept/loại pháp lý thật của chính nó. CHỈ áp dụng cho hợp đồng GỐC (!isAddendum) — phụ lục không đổi
  // dept được (đã chặn ở trên) và mã phụ lục (<mã gốc>-PLHD<n>) không phụ thuộc trực tiếp vào type.
  let regenerateContractCode = false;
  if (!contract.isAddendum) {
    if (payload.type !== undefined && payload.type !== contract.type) {
      const validContractTypes = new Set(appData?.contractTypes || []);
      if (validContractTypes.size && !validContractTypes.has(payload.type)) {
        throw new HttpError(400, `Loại pháp lý hợp đồng không hợp lệ: ${payload.type}`);
      }
      regenerateContractCode = true;
    }
    if (payload.dept !== undefined && payload.dept !== contract.dept) regenerateContractCode = true;
  }

  // custodianDept — cùng ràng buộc "1 đơn vị custodian xuyên suốt gốc + phụ lục" như dept ở trên (xem
  // giải thích ở createValidation.js contracts.extraValidate). Gửi chuỗi rỗng nghĩa là "bỏ chọn -> quay
  // lại mặc định đơn vị đang quản lý theo dõi", khớp đúng quy ước resolve lúc TẠO.
  if (payload.custodianDept !== undefined) {
    const newDept = payload.dept !== undefined ? payload.dept : contract.dept;
    payload.custodianDept = (payload.custodianDept && String(payload.custodianDept).trim()) || newDept;
    // Cùng validate khớp danh mục phòng ban/siêu thị thật như nhánh TẠO MỚI (createValidation.js) —
    // trước đây SỬA không kiểm tra lại, chỉ là rủi ro nhập liệu chứ không leo thang quyền, nhưng đáng
    // chặn cho sạch dữ liệu. CHỈ validate khi khác newDept — trường hợp mặc định (giữ nguyên newDept)
    // tin theo ĐÚNG mức đã tin payload.dept/contract.dept (không qua danh mục) — audit Đợt 5, Giai
    // đoạn 4.
    if (payload.custodianDept !== newDept) {
      const validCustodianDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
      if (!validCustodianDepts.has(payload.custodianDept)) {
        throw new HttpError(400, `Đơn vị tiếp nhận theo dõi & thanh toán không hợp lệ: ${payload.custodianDept}`);
      }
    }
  }
  if (!contract.isAddendum && hasAddenda && payload.custodianDept !== undefined && payload.custodianDept !== contract.custodianDept) {
    throw new HttpError(409, 'Hợp đồng gốc đã có phụ lục — không thể đổi đơn vị tiếp nhận theo dõi & thanh toán');
  }
  if (contract.isAddendum && rootCustodianDept !== undefined && payload.custodianDept !== undefined && payload.custodianDept !== rootCustodianDept) {
    throw new HttpError(409, 'Đơn vị tiếp nhận theo dõi & thanh toán của phụ lục phải khớp với hợp đồng gốc');
  }

  if (payload.startDate !== undefined || payload.endDate !== undefined) {
    const newStart = payload.startDate !== undefined ? payload.startDate : contract.startDate;
    const newEnd = payload.endDate !== undefined ? payload.endDate : contract.endDate;
    if (newStart && newEnd && newStart > newEnd) {
      throw new HttpError(400, 'Ngày hiệu lực phải trước ngày hết hạn');
    }
  }
  if (payload.amount !== undefined && !(Number(payload.amount) > 0)) {
    throw new HttpError(400, 'Giá trị hợp đồng phải lớn hơn 0');
  }
  // Đổi giá trị hợp đồng mà không đổi lại các đợt thanh toán đã khai (paymentInstallments) sẽ để lại
  // tổng đợt LỆCH với giá trị mới — y hệt lỗ hổng ở createValidation.js contracts.extraValidate (xem
  // ghi chú "Tổng các đợt thanh toán... phải khớp") nhưng chỉ được chặn lúc TẠO, chưa từng được kiểm
  // tra lại lúc SỬA. Cho phép gửi kèm paymentInstallments mới (client updateContractReq() gửi cùng
  // form) và validate lại đúng luật cũ; nếu KHÔNG gửi installments mới nhưng amount đổi khác số cũ và
  // đợt cũ đã khai (không phải mặc định "1 đợt = toàn bộ"), chặn để bắt buộc khai lại cho khớp.
  // Áp dụng cho CẢ hợp đồng gốc lẫn phụ lục — phụ lục cũng khai/sửa được đợt thanh toán của chính nó
  // trước khi được duyệt (xem createValidation.js — cùng luật lúc tạo).
  {
    const newAmount = payload.amount !== undefined ? Number(payload.amount) : contract.amount;
    let newInstallments = payload.paymentInstallments;
    if (newInstallments !== undefined) {
      newInstallments = (Array.isArray(newInstallments) ? newInstallments : []).map(it => ({
        description: (it?.description || '').trim(), amount: Number(it?.amount) || 0, dueDate: it?.dueDate || ''
      }));
      if (newInstallments.length) {
        if (newInstallments.some(it => !(it.amount > 0))) {
          throw new HttpError(400, 'Mỗi đợt thanh toán phải có số tiền lớn hơn 0');
        }
        const sum = newInstallments.reduce((s, it) => s + it.amount, 0);
        if (Math.abs(sum - newAmount) > 1) {
          throw new HttpError(400, `Tổng các đợt thanh toán (${sum.toLocaleString('vi-VN')}) phải khớp với giá trị hợp đồng (${newAmount.toLocaleString('vi-VN')})`);
        }
      }
      payload.paymentInstallments = newInstallments;
    } else if (payload.amount !== undefined && newAmount !== contract.amount && (contract.paymentInstallments || []).length) {
      throw new HttpError(409, 'Giá trị hợp đồng thay đổi — vui lòng khai lại các đợt thanh toán cho khớp');
    }
  }

  // Loại Thanh Toán — cùng luật normalize như lúc TẠO (createValidation.js): giá trị lạ/thiếu luôn rơi
  // về 'ONE_TIME', không tin nguyên văn client gửi.
  if (payload.paymentType !== undefined) {
    payload.paymentType = payload.paymentType === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
  }

  const endDateChanged = typeof payload.endDate === 'string' && contract.endDate !== payload.endDate;
  // Hợp đồng GỐC (chưa có phụ lục — đã chặn đổi dept khi CÓ phụ lục ở trên) được phép đổi dept, nhưng
  // effectiveSteps/effectiveApprovers (người/bước duyệt thật) đã được snapshot 1 LẦN lúc tạo theo dept
  // CŨ và resolveContractApprovalWorkflow() (workflowEngine.js) luôn ưu tiên dùng lại snapshot này nếu
  // đã có — không có gì dựng lại theo dept MỚI, khiến hồ sơ mang dept mới nhưng vẫn được duyệt bởi
  // người của phòng ban cũ. Dựng lại đúng như lúc TẠO (buildEffectiveContractApprovalWorkflowServer),
  // giữ nguyên các lớp phê duyệt tuỳ chọn/người đã chọn trước đó (selectedApprovalLayers/
  // selectedLayerMembers) và Cấp Phê Duyệt Cuối Cùng (approvalLevel) — chỉ đổi phần quy trình phòng ban.
  const deptChanged = !contract.isAddendum && payload.dept !== undefined && payload.dept !== contract.dept;
  for (const field of CONTRACT_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) contract[field] = payload[field];
  }
  if (regenerateContractCode) {
    contract.code = recordCodeGen.generateContractCode(existingCollection, appData, contract.dept, contract.type);
  }
  if (deptChanged && appData) {
    const effectiveWf = buildEffectiveContractApprovalWorkflowServer(
      contract.type, contract.dept, contract.selectedApprovalLayers, contract.selectedLayerMembers, appData, contract.approvalLevel
    );
    contract.effectiveSteps = effectiveWf.steps;
    contract.effectiveApprovers = effectiveWf.approvers;
  }
  if (payload.paymentInstallments !== undefined) {
    contract.paymentInstallments = payload.paymentInstallments;
  }
  if (payload.fileName !== undefined) {
    contract.fileName = payload.fileName;
    contract.fileType = payload.fileType;
    contract.fileUrl = payload.fileUrl;
  }
  // Trường bổ sung (Biểu Mẫu) — form Sửa (openEditContract()/updateContractReq() ở index.html) gộp sẵn
  // customData mới với customData cũ trước khi gửi lên (giữ giá trị trường kiểu Tải tệp không được chọn
  // lại), nên ở đây chỉ cần ghi đè thẳng khi payload có mặt field này.
  if (payload.customData !== undefined) {
    contract.customData = payload.customData;
  }
  contract.lastEditedBy = user.username;
  contract.lastEditedAt = nowVN();
  // Đổi ngày hết hạn thì tính lại từ đầu các mốc đã nhắc, tránh bỏ sót/lặp mốc mới (khớp logic cũ).
  if (endDateChanged) contract.notifiedThresholds = [];
  // Hồ sơ đã bị TỪ CHỐI (REJECTED) hoặc trả về sửa (DRAFT, do REQUEST_CHANGES ở 1 bước duyệt) trước
  // đây SỬA XONG vẫn treo nguyên ở trạng thái đó — không có đường nào khác đưa hồ sơ về hàng chờ, nội
  // dung tuy đã sửa đúng theo góp ý nhưng chẳng ai duyệt tiếp/duyệt lại được nữa (kẹt vĩnh viễn). Sửa
  // xong thì coi như nộp lại từ đầu quy trình duyệt (currentStep=1), khớp đúng hành vi resubmit-from-
  // scratch mà REQUEST_CHANGES đã dùng cho các module khác (xem lib/workflowEngine.js).
  //
  // Áp dụng CẢ khi đang PENDING (đã qua 1 số bước duyệt, còn dở dang): trước đây nhánh này chỉ xét
  // REJECTED/DRAFT, nghĩa là 1 hồ sơ đang chờ duyệt bước 2+ vẫn sửa được amount/đối tác/phòng ban/ngày
  // tháng tự do mà KHÔNG vô hiệu hoá các lượt "APPROVED" đã cấp ở bước trước — người duyệt bước sau
  // hoàn tất chuỗi duyệt dựa trên nội dung đã đổi mà người duyệt bước trước chưa từng thấy. Reset về
  // currentStep=1 + invalidate lịch sử APPROVED y hệt REJECTED/DRAFT buộc quy trình duyệt lại từ đầu
  // với đúng nội dung mới; cũng tránh hồ sơ bị kẹt nếu đổi dept làm effectiveSteps mới có số bước khác
  // (currentStep cũ có thể trỏ ra ngoài effectiveApprovers mới).
  if (contract.approvalStatus === 'REJECTED' || contract.approvalStatus === 'DRAFT' || contract.approvalStatus === 'PENDING' || contract.approvalStatus === 'NEEDS_SUPPLEMENT') {
    // Mọi lượt "APPROVED" đã ghi ở vòng nộp TRƯỚC (VD bước 1 có 2 đồng duyệt, 1 người đã duyệt trước
    // khi người kia từ chối) không còn giá trị cho vòng MỚI vì nội dung đã sửa — đánh dấu invalidated
    // giống hệt cách REQUEST_CHANGES đã làm cho vpp/submissions (xem workflowEngine.js) để
    // getStepApprovedUsernames()/canApproveStep() không tính nhầm là "đã duyệt bước này rồi" (kẹt hồ
    // sơ vĩnh viễn) hoặc coi phê duyệt CŨ (chưa từng thấy nội dung đã sửa) vẫn còn hiệu lực cho bước 1
    // của vòng MỚI (bỏ qua bước duyệt).
    (contract.history || []).forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
    contract.approvalStatus = 'PENDING';
    contract.currentStep = 1;
  }
  return contract;
}

// ===== Hợp đồng ĐÃ DUYỆT (APPROVED) — đổi Hình Thức Thanh Toán qua phê duyệt lại (yêu cầu mới) =====
// editContract() ở trên chặn cứng MỌI sửa đổi khi approvalStatus === 'APPROVED' (kể cả admin) — 3 hàm
// dưới đây mở 1 lối đi RIÊNG, hẹp: CHỈ đổi paymentType/paymentInstallments, phải qua phê duyệt lại bởi
// ĐÚNG nhóm người duyệt "Tài liệu ký" (contractManageDeptWorkflows[dept] — module ảo contractsSignedFile
// ở lib/workflowEngine.js, KHÁC hẳn nhóm duyệt hợp đồng gốc contractApprovalDeptWorkflows), theo xác
// nhận của người dùng — không đụng tới CONTRACT_EDITABLE_FIELDS/editContract() nào khác.
//
// isApproverForContractManageWorkflow: admin hoặc có tên trong approvers của BẤT KỲ bước nào của quy
// trình — TÁI SỬ DỤNG MODULE_CONFIGS.contractsSignedFile.resolveWfConfig() (workflowEngine.js), không
// viết lại logic duyệt-theo-phòng-ban từ đầu. (Trước đây chú thích này mô tả là "mirror
// isApproverForOperationOrderReceipt()" — không còn đúng từ đợt "Duyệt Nhập/Hủy Đơn Hàng tập trung":
// hàm đó giờ dùng quyền phẳng operationOrderReceiptManage riêng, KHÔNG còn đọc lại approvers của quy
// trình duyệt/từ chối đơn hàng như hàm này.)
function isApproverForContractManageWorkflow(user, contract, appData) {
  // 11/2026: đã bỏ `if (user.perms?.admin) return true;` — quyết định của người dùng, admin không còn
  // bypass riêng, phải THẬT SỰ có tên trong approvers của quy trình "Tài liệu ký" mới quyết định được.
  const { MODULE_CONFIGS } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  const { approvers } = MODULE_CONFIGS.contractsSignedFile.resolveWfConfig(contract, appData) || {};
  return Object.values(approvers || {}).some(list => Array.isArray(list) ? list.includes(user.username) : list === user.username);
}

// Người tạo hợp đồng yêu cầu đổi Hình Thức Thanh Toán — CHỈ khi đã APPROVED (chưa APPROVED thì sửa
// thẳng qua editContract() như cũ) VÀ CHƯA từng có paymentRequests nào tham chiếu hợp đồng này (đổi
// hình thức sau khi đã có đề nghị thanh toán sẽ làm lệch số liệu đã đề nghị/đã duyệt thanh toán trước
// đó). allPaymentRequests: caller (routes/records.js) tự đọc sẵn collection paymentRequests truyền vào
// (file này không tự đọc DB, giữ đúng nguyên tắc ở đầu file).
function requestContractPaymentTypeChange(user, contract, payload, appData, allPaymentRequests) {
  if (contract.creator !== user.username) {
    throw new HttpError(403, 'Bạn chỉ có thể yêu cầu đổi hình thức thanh toán cho hồ sơ hợp đồng do chính mình tạo!');
  }
  if (contract.approvalStatus !== 'APPROVED') {
    throw new HttpError(409, 'Hợp đồng chưa được phê duyệt xong, vui lòng sửa trực tiếp thay vì yêu cầu đổi hình thức thanh toán');
  }
  if (contract.pendingPaymentTypeChange) {
    throw new HttpError(409, 'Hợp đồng đang có 1 yêu cầu đổi hình thức thanh toán khác chờ duyệt');
  }
  const hasPaymentRequest = (allPaymentRequests || []).some(pr => pr.sourceModule === 'CONTRACT' && pr.sourceId === contract.id);
  if (hasPaymentRequest) {
    throw new HttpError(409, 'Hợp đồng đã có đề nghị thanh toán, không thể đổi hình thức thanh toán nữa');
  }

  // Cùng luật normalize/validate như editContract() ~144-146/120-139 ở trên — không tin nguyên văn
  // client gửi, tổng các đợt vẫn phải khớp giá trị hợp đồng HIỆN TẠI (amount không đổi ở luồng này).
  const newPaymentType = payload?.newPaymentType === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
  const rawInstallments = Array.isArray(payload?.newPaymentInstallments) ? payload.newPaymentInstallments : [];
  const newPaymentInstallments = rawInstallments.map(it => ({
    description: (it?.description || '').trim(), amount: Number(it?.amount) || 0, dueDate: it?.dueDate || ''
  }));
  if (newPaymentInstallments.length) {
    if (newPaymentInstallments.some(it => !(it.amount > 0))) {
      throw new HttpError(400, 'Mỗi đợt thanh toán phải có số tiền lớn hơn 0');
    }
    const sum = newPaymentInstallments.reduce((s, it) => s + it.amount, 0);
    if (Math.abs(sum - contract.amount) > 1) {
      throw new HttpError(400, `Tổng các đợt thanh toán (${sum.toLocaleString('vi-VN')}) phải khớp với giá trị hợp đồng (${contract.amount.toLocaleString('vi-VN')})`);
    }
  }

  const reason = String(payload?.reason || '').trim().slice(0, 500);
  contract.pendingPaymentTypeChange = {
    newPaymentType, newPaymentInstallments,
    requestedBy: user.username, requestedByName: user.name,
    requestedAt: nowVN(), reason
  };
  return contract;
}

function approveContractPaymentTypeChange(user, contract, appData) {
  if (!contract.pendingPaymentTypeChange) {
    throw new HttpError(409, 'Hợp đồng này không có yêu cầu đổi hình thức thanh toán nào đang chờ duyệt');
  }
  if (!isApproverForContractManageWorkflow(user, contract, appData)) {
    throw new HttpError(403, 'Bạn không có quyền duyệt đổi hình thức thanh toán cho hợp đồng này');
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): kênh phụ này (KHÁC hẳn
  // approvalStatus/signedFileStatus, đi qua thẳng 2 hàm này chứ KHÔNG qua applyWorkflowAction()) trước
  // đây HOÀN TOÀN không kiểm tra tự xử lý — người tạo hợp đồng (bắt buộc là requestContractPaymentTypeChange()
  // ở trên, chỉ đúng contract.creator gọi được) nếu cũng là approver DUY NHẤT của phòng ban mình
  // (contractManageDeptWorkflows) tự duyệt được luôn yêu cầu do chính mình gửi. Dùng lại ĐÚNG hàm chặn
  // tự xử lý dùng chung ở nơi khác trong hệ thống (workflowEngine.js), moduleKey 'contracts' vì
  // contract.creator (field bị chặn) là field của bản ghi contracts gốc.
  const { assertNotSelfDecidingWorkflowItem } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  assertNotSelfDecidingWorkflowItem('contracts', contract, user);
  const req = contract.pendingPaymentTypeChange;
  contract.paymentTypeChangeHistory = Array.isArray(contract.paymentTypeChangeHistory) ? contract.paymentTypeChangeHistory : [];
  contract.paymentTypeChangeHistory.push({
    requestedBy: req.requestedBy, requestedByName: req.requestedByName, requestedAt: req.requestedAt, reason: req.reason,
    fromPaymentType: contract.paymentType, fromPaymentInstallments: contract.paymentInstallments || [],
    toPaymentType: req.newPaymentType, toPaymentInstallments: req.newPaymentInstallments,
    approvedBy: user.username, approvedByName: user.name, approvedAt: nowVN()
  });
  esign.put(contract, user, 'Duyệt đổi hình thức thanh toán', contract.paymentTypeChangeHistory.at(-1).approvedAt);
  contract.paymentType = req.newPaymentType;
  contract.paymentInstallments = req.newPaymentInstallments;
  contract.pendingPaymentTypeChange = null;
  return contract;
}

function rejectContractPaymentTypeChange(user, contract, payload, appData) {
  if (!contract.pendingPaymentTypeChange) {
    throw new HttpError(409, 'Hợp đồng này không có yêu cầu đổi hình thức thanh toán nào đang chờ duyệt');
  }
  if (!isApproverForContractManageWorkflow(user, contract, appData)) {
    throw new HttpError(403, 'Bạn không có quyền từ chối yêu cầu đổi hình thức thanh toán cho hợp đồng này');
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026) — xem chú thích ĐÚNG khối này ở approveContractPaymentTypeChange() trên.
  const { assertNotSelfDecidingWorkflowItem } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  assertNotSelfDecidingWorkflowItem('contracts', contract, user);
  const reason = String(payload?.reason || '').trim().slice(0, 500);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  const req = contract.pendingPaymentTypeChange;
  contract.paymentTypeChangeHistory = Array.isArray(contract.paymentTypeChangeHistory) ? contract.paymentTypeChangeHistory : [];
  contract.paymentTypeChangeHistory.push({
    requestedBy: req.requestedBy, requestedByName: req.requestedByName, requestedAt: req.requestedAt, reason: req.reason,
    fromPaymentType: contract.paymentType, fromPaymentInstallments: contract.paymentInstallments || [],
    toPaymentType: req.newPaymentType, toPaymentInstallments: req.newPaymentInstallments,
    rejectedBy: user.username, rejectedByName: user.name, rejectedAt: nowVN(), rejectReason: reason
  });
  contract.pendingPaymentTypeChange = null;
  return contract;
}

// ===================== "BỔ SUNG" cho Tài Liệu / Đăng Ký Xe / Mua Bán-Sửa Chữa-Đầu Tư / Văn Bản Trình =====================
// Khi người duyệt bước hiện tại bấm "Bổ Sung" (REQUEST_CHANGES — xem lib/workflowEngine.js
// MODULE_CONFIGS), hồ sơ bị đưa về NHÁP (status/currentStep reset về 0). 4 cặp hàm dưới đây (theo
// đúng khuôn updateVppRegistrationDraft()/submitVppRegistration() và updateBudgetEntryDraft()/
// submitBudgetEntry() đã có) cho phép CHÍNH NGƯỜI TẠO/TẢI LÊN (không mở rộng cho admin — khớp
// editContract() ở trên, chỉ đúng người tạo mới sửa) sửa lại TOÀN BỘ nội dung đã trình (kể cả tệp đính
// kèm, nếu module có) trong lúc còn NHÁP, rồi "Gửi Lại" để vào lại hàng chờ duyệt TỪ BƯỚC 1. Viết
// riêng (không dùng chung 1 engine) vì 4 module này (khác VPP/Ngân Sách) vốn KHÔNG có khái niệm NHÁP
// trước khi có "Bổ Sung" — tạo xong là vào PENDING ngay (xem lib/createValidation.js).
function resetForResubmit(item, cfg) {
  const statusField = cfg?.statusField || 'status';
  const currentStepField = cfg?.currentStepField || 'currentStep';
  const historyField = cfg?.historyField || 'history';
  // Mọi lượt "APPROVED" đã ghi ở vòng nộp TRƯỚC không còn giá trị cho vòng MỚI (nội dung đã sửa) —
  // đánh dấu invalidated giống hệt REQUEST_CHANGES (lib/workflowEngine.js)/editContract() ở trên, để
  // getStepApprovedUsernames()/canApproveStep() không tính nhầm "đã duyệt bước này rồi" (kẹt hồ sơ
  // vĩnh viễn) hay coi phê duyệt CŨ vẫn còn hiệu lực cho vòng MỚI.
  (item[historyField] || []).forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
  item[statusField] = 'PENDING';
  item[currentStepField] = 1;
  if (!item[historyField]) item[historyField] = [];
}

// Đổi phòng ban lúc sửa NHÁP-bổ-sung PHẢI vẫn nằm trong đúng phạm vi được tạo hồ sơ của người này
// (getScope() ở CREATE_MODULE_CONFIGS lúc TẠO) — không thì 1 request tự soạn có thể lợi dụng vòng "bổ
// sung" để đổi hồ sơ sang phòng ban mình không có quyền tạo/tải lên, việc mà server đã chặn kỹ lúc TẠO
// (validateAndPrepareCreate) nhưng 4 hàm sửa-nháp mới này lại KHÔNG tự nhiên có cùng lớp kiểm tra đó.
function assertDeptScopeAllowed(user, scope, newDept) {
  if (!scopeAllows(user, scope, newDept)) {
    throw new HttpError(403, `Bạn không có quyền chuyển hồ sơ sang phòng ban "${newDept}"`);
  }
}

// ----- Tài Liệu (docs) -----
const DOC_DRAFT_EDITABLE_FIELDS = ['dept', 'cat', 'title', 'ver', 'summary', 'customData'];

// appData (tuỳ chọn, caller tự đọc sẵn — xem routes/records.js POST /docs/:id/update): CHỈ dùng để đối
// chiếu lại trường bắt buộc của Biểu Mẫu như lúc TẠO. Xem ghi chú chung ở editContract().
// existingCollection (tuỳ chọn, caller tự đọc sẵn getAllForCollection('docs')) — CHỈ dùng để sinh lại
// code/displayCode khi cat/dept của tài liệu GỐC thực sự đổi giá trị (xem khối regenerateCode bên dưới).
function editDocDraft(payload, user, item, appData, existingCollection) {
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "hồ sơ NHÁP chỉ đúng người tạo sửa được, admin
  // cũng không → kẹt khi người tạo nghỉ việc"): mở lối thoát CHỈ cho ADMIN (không mở rộng cho người
  // khác) sửa tài liệu NHÁP dù không phải người tải lên — theo đúng khuôn lối thoát đã mở cho
  // CANCEL_FILE_PROPOSAL (lib/workflowEngine.js, "!user?.perms?.admin && ... -> 403"). Dòng kiểm tra
  // status === 'DRAFT' ngay bên dưới đã tự giới hạn phạm vi hàm này đúng "NHÁP" (tài liệu BỊ TỪ CHỐI ở
  // module này không có đường "Sửa & Gửi Lại" riêng, khác submissions/contracts).
  if (item.uploader !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Chỉ người tải lên (hoặc admin) mới được sửa tài liệu này');
  }
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Tài liệu này không ở trạng thái cần bổ sung, không thể sửa');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  if (payload.customData !== undefined) {
    validateRequiredCustomData(payload.customData, appData?.formTemplates, 'DOC');
  }
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): lúc TẠO 1 phiên bản "Cập nhật" (rootDocId != null),
  // createValidation.js (docs.extraValidate) ép cứng cat=root.cat và CHẶN dept khác root.dept — đảm bảo
  // mọi phiên bản trong 1 "gia đình" tài liệu luôn cùng phòng ban/phân loại với bản gốc (code/displayCode
  // tính 1 lần từ đúng cat+dept đó). Nhưng khi 1 phiên bản bị trả về DRAFT ("Yêu Cầu Bổ Sung") rồi người
  // tải lên sửa lại qua editDocDraft(), hàm này KHÔNG hề biết tới khái niệm rootDocId — cho sửa tự do cả
  // dept lẫn cat, phá vỡ tính nhất quán "gia đình" mà giao diện/lọc theo phòng ban dựa vào, và (nghiêm
  // trọng hơn) vì docs KHÔNG snapshot quy trình duyệt (luôn tra động theo item.dept hiện tại mỗi lần
  // duyệt — xem MODULE_CONFIGS.docs.resolveWfConfig ở lib/workflowEngine.js), đổi dept ngay trong lúc
  // "Sửa & Gửi Lại" sẽ khiến hồ sơ gửi lại đi qua HẲN quy trình duyệt của phòng ban khác — né được chính
  // người vừa yêu cầu bổ sung. Với phiên bản (rootDocId != null): chặn hẳn đổi dept/cat, ép giữ nguyên
  // theo tài liệu gốc giống hệt lúc tạo. Tài liệu GỐC (rootDocId == null) không bị ảnh hưởng — vẫn giữ
  // nguyên hành vi cũ (assertDeptScopeAllowed bên dưới).
  if (item.rootDocId != null) {
    if (payload.dept !== undefined && payload.dept !== item.dept) {
      throw new HttpError(409, 'Phiên bản của 1 tài liệu đã có không được đổi Phòng Ban khác với tài liệu gốc');
    }
    if (payload.cat !== undefined && payload.cat !== item.cat) {
      throw new HttpError(409, 'Phiên bản của 1 tài liệu đã có không được đổi Phân Loại khác với tài liệu gốc');
    }
  } else if (payload.dept !== undefined && payload.dept !== item.dept) {
    // uploadAll (10/2026, "6-module"): bỏ {all,depts} cũ (uploadDepts), chỉ còn 1 cờ phẳng — scope rỗng
    // khiến assertDeptScopeAllowed() CHỈ cho qua khi payload.dept === user.dept (hoặc admin), cùng khuôn
    // editOfficeReqDraft()/editCarRegDraft() đã áp dụng ở 2 module trước.
    assertDeptScopeAllowed(user, {}, payload.dept);
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "cat không đối chiếu danh mục" + "đổi cat/dept
  // lúc SỬA không sinh lại code/displayCode"): code/displayCode của tài liệu GỐC (rootDocId == null —
  // phiên bản đã bị chặn đổi cat/dept ở nhánh if phía trên) được sinh 1 LẦN lúc TẠO theo ĐÚNG cat+dept
  // lúc đó (generateDocCode(), lib/recordCodeGen.js — mã theo khuôn <viết tắt Phân loại>-<viết tắt Phòng
  // ban>-<số 3 chữ số>). Trước đây editDocDraft() cho đổi tự do cả 2 field này (DOC_DRAFT_EDITABLE_FIELDS)
  // mà không sinh lại mã, để lại tài liệu mang mã không còn khớp phân loại/phòng ban thật của chính nó —
  // mọi nơi tra cứu/hiển thị theo code đọc sai phân loại. Đối chiếu cat với danh mục thật TRƯỚC (cùng
  // khuôn createValidation.js docs.extraValidate — trước đây nhánh SỬA hoàn toàn không kiểm), rồi mới
  // sinh lại mã nếu 1 trong 2 field thực sự đổi giá trị (so LUÔN với item hiện tại, không phải giá trị
  // đã gán — regenerateCode được chốt TRƯỚC vòng lặp gán field bên dưới).
  let regenerateCode = false;
  if (item.rootDocId == null) {
    if (payload.cat !== undefined && payload.cat !== item.cat) {
      const validCats = new Set(appData?.cats || []);
      if (validCats.size && !validCats.has(payload.cat)) {
        throw new HttpError(400, `Phân loại tài liệu không hợp lệ: ${payload.cat}`);
      }
      regenerateCode = true;
    }
    if (payload.dept !== undefined && payload.dept !== item.dept) regenerateCode = true;
  }
  for (const f of DOC_DRAFT_EDITABLE_FIELDS) {
    if (payload[f] !== undefined) item[f] = payload[f];
  }
  if (regenerateCode) {
    const newCode = recordCodeGen.generateDocCode(existingCollection, appData, item.cat, item.dept);
    item.code = newCode;
    item.displayCode = newCode;
  }
  if (!String(item.title || '').trim()) throw new HttpError(400, 'Thiếu tiêu đề tài liệu');
  // Cho phép thay thế hẳn tệp đính kèm (khác itPriceApprovals — CHỈ module đó bị khoá append-only theo
  // đúng yêu cầu nghiệp vụ, xem requestPriceInfoFromIt()/submitPriceSupplementFile() bên dưới).
  if (payload.fileUrl !== undefined) {
    if (!payload.fileUrl || !payload.fileName) throw new HttpError(400, 'Thiếu tệp tài liệu');
    assertUploadedFileUrl(payload.fileUrl, 'Tệp tài liệu');
    item.fileName = payload.fileName;
    item.fileType = payload.fileType;
    item.fileUrl = payload.fileUrl;
  }
  item.lastEditedBy = user.username;
  item.lastEditedAt = nowVN();
  return item;
}

function submitDocDraft(user, item) {
  // Cùng lối thoát admin như editDocDraft() ngay phía trên — sửa được NHÁP mà không gửi lại được thì
  // vẫn kẹt y hệt, không giải quyết đúng vấn đề "người tạo nghỉ việc".
  if (item.uploader !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Chỉ người tải lên (hoặc admin) mới được gửi lại tài liệu này');
  }
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Tài liệu này không ở trạng thái cần bổ sung (có thể đã gửi lại rồi)');
  item.history = item.history || [];
  item.history.push({ step: 0, stepName: 'Gửi lại sau bổ sung', approver: user.name, username: user.username, action: 'RESUBMITTED', comment: '', time: nowVN() });
  resetForResubmit(item, {});
  return item;
}

// "Phát Hành" tài liệu (10/2026, "6-module", đã xác nhận) — field published, riêng từng bản ghi
// version (KHÔNG lan sang version khác của cùng họ tài liệu). docPublish là quyền ĐỘC LẬP hẳn với
// uploadAll (ai TẢI LÊN không nhất thiết được PHÁT HÀNH, và ngược lại — VD admin/thư ký công bố văn
// bản công ty sau khi phòng ban khác tải lên & đã duyệt xong). Publish yêu cầu status APPROVED (tài
// liệu phải qua đúng quy trình duyệt trước khi công khai); Unpublish không yêu cầu gì thêm ngoài đang
// published=true (ẩn lại bất kỳ lúc nào, kể cả về sau tài liệu có bị thay thế bởi phiên bản mới).
// scope (v33.25): null là toàn công ty, có thì chỉ người trong phạm vi (đã kiểm bằng docPublish.cleanScope). setDocAudience: đổi phạm vi của bản đang phát hành.
const audienceText = (scope, nameOf) => `Phát hành cho: ${docPublish.describe(scope, nameOf).join(', ')}`.slice(0, 500);
function setAudience(item, scope) { delete item.lastPublishScope; if (scope) item.publishScope = scope; else delete item.publishScope; }
function setDocAudience(user, item, scope = null, nameOf) {
  if (!user.perms?.admin && !user.perms?.docPublish) throw new HttpError(403, 'Bạn không có quyền phát hành tài liệu');
  if (!item.published) throw new HttpError(409, 'Tài liệu này chưa được phát hành');
  setAudience(item, scope); item.history = item.history || [];
  item.history.push({ step: 0, stepName: 'Đổi người được xem', approver: user.name, username: user.username, action: 'PUBLISHED', comment: audienceText(scope, nameOf), time: nowVN() });
  return item;
}
function publishDoc(user, item, scope = null, nameOf) {
  if (!user.perms?.admin && !user.perms?.docPublish) {
    throw new HttpError(403, 'Bạn không có quyền phát hành tài liệu');
  }
  if (item.status !== 'APPROVED') {
    throw new HttpError(409, 'Chỉ phát hành được tài liệu đã duyệt xong (APPROVED)');
  }
  if (item.published) throw new HttpError(409, 'Tài liệu này đã được phát hành rồi');
  item.published = true;
  item.publishedBy = user.username;
  item.publishedAt = nowVN();
  setAudience(item, scope);
  item.history = item.history || [];
  item.history.push({ step: 0, stepName: 'Phát hành', approver: user.name, username: user.username, action: 'PUBLISHED', comment: audienceText(scope, nameOf), time: nowVN() });
  return item;
}

// v33.44 — phát hành phiên bản mới thì các phiên bản cũ của cùng tài liệu tự ngừng phát hành, để nhân viên chỉ thấy bản đang hiệu lực.
const docFamily = (doc, docs) => { const root = doc.rootDocId ?? doc.id; return (docs || []).filter(d => d.id !== doc.id && (d.id === root || d.rootDocId === root)); };
const olderPublished = (doc, docs) => docFamily(doc, docs).filter(d => d.published && (d.versionNumber || 1) < (doc.versionNumber || 1));
const newerPublished = (doc, docs) => docFamily(doc, docs).find(d => d.published && (d.versionNumber || 1) > (doc.versionNumber || 1));
function assertNoNewerPublished(doc, docs) {
  const newer = newerPublished(doc, docs);
  if (newer) throw new HttpError(409, `Phiên bản mới hơn (${newer.ver || `V${newer.versionNumber}`}) đang phát hành. Muốn dùng lại bản cũ thì hủy phát hành bản mới trước`);
}
function supersedeDoc(user, item, newDoc) {
  if (!item.published) return item;
  item.published = false;
  if (item.publishScope) item.lastPublishScope = item.publishScope; else delete item.lastPublishScope;
  delete item.publishScope;
  item.history = item.history || [];
  item.history.push({ step: 0, stepName: 'Tự ngừng phát hành', approver: user.name, username: user.username, action: 'UNPUBLISHED', comment: `Đã phát hành phiên bản mới ${newDoc.ver || `V${newDoc.versionNumber}`}`, time: nowVN() });
  return item;
}

function unpublishDoc(user, item) {
  if (!user.perms?.admin && !user.perms?.docPublish) {
    throw new HttpError(403, 'Bạn không có quyền hủy phát hành tài liệu');
  }
  if (!item.published) throw new HttpError(409, 'Tài liệu này chưa được phát hành');
  item.published = false;
  // Giữ lại để lần phát hành sau chọn sẵn đúng người cũ (docPublish.previousScope).
  if (item.publishScope) item.lastPublishScope = item.publishScope; else delete item.lastPublishScope;
  delete item.publishScope;
  item.history = item.history || [];
  item.history.push({ step: 0, stepName: 'Hủy phát hành', approver: user.name, username: user.username, action: 'UNPUBLISHED', comment: '', time: nowVN() });
  return item;
}

// ----- Đăng Ký Xe (carRegs) -----
// passengerCount — LỖI THẬT phát hiện ở đợt rà soát chéo 11/2026 (cả agent audit logic lẫn demo Playwright
// độc lập đều không chạm tới trường hợp này, agent audit đọc code phát hiện ra): field "Số Lượng Người Đi"
// (bắt buộc lúc TẠO, xem CREATE_MODULE_CONFIGS.carRegs.extraValidate() ở lib/createValidation.js) trước
// đây KHÔNG nằm trong danh sách sửa được ở luồng "Bổ Sung" (REQUEST_CHANGES -> DRAFT -> sửa lại -> gửi
// lại, xem editCarRegDraft()/submitCarRegDraft() bên dưới) — người trình nhập sai số lúc tạo không có
// cách nào sửa lại qua UI/API hiện có. Thêm vào đây cho nhất quán với mọi field bắt buộc khác.
const CAR_REG_DRAFT_EDITABLE_FIELDS = ['dept', 'type', 'passengers', 'passengerCount', 'directUser', 'directUserPhone', 'purpose', 'km', 'reason', 'customData'];

// appData (tuỳ chọn) — xem ghi chú ở editDocDraft().
function editCarRegDraft(payload, user, item, appData) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo phiếu mới được sửa phiếu đăng ký xe này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Phiếu đăng ký xe này không ở trạng thái cần bổ sung, không thể sửa');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  if (payload.customData !== undefined) {
    validateRequiredCustomData(payload.customData, appData?.formTemplates, 'CAR');
  }
  // fileUrl KHÔNG nằm trong CAR_REG_DRAFT_EDITABLE_FIELDS (form "Bổ Sung" của phiếu xe không đính kèm
  // tệp) nên giá trị gửi lên hiện bị bỏ qua — vẫn TỪ CHỐI hẳn payload chứa fileUrl sai khuôn thay vì
  // im lặng bỏ qua: nếu sau này field này được đưa vào danh sách sửa được, lớp chặn đã sẵn ở đây
  // (không phải nhớ thêm 1 lần nữa). Xem assertUploadedFileUrl().
  assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm phiếu đăng ký xe');
  if (payload.dept !== undefined && payload.dept !== item.dept) {
    // Làm gọn phân quyền Đăng Ký Xe (10/2026, "6-module"): carCreate giờ là quyền PHẲNG (boolean) —
    // không còn {all,depts} để đọc. Truyền scope rỗng {} để assertDeptScopeAllowed()/scopeAllows() dùng
    // đúng nhánh "cùng phòng là được" có sẵn (forceOwnDept, khớp đúng luật lúc TẠO).
    assertDeptScopeAllowed(user, {}, payload.dept);
  }
  for (const f of CAR_REG_DRAFT_EDITABLE_FIELDS) {
    if (payload[f] !== undefined) item[f] = payload[f];
  }
  if (payload.km !== undefined && Number(item.km) < 0) throw new HttpError(400, 'Số KM dự kiến không được là số âm');
  if (payload.participants !== undefined) item.participants = require('./eventInvite').cleanParticipants(payload.participants, appData?.users, item.creator, item.participants);
  if (payload.passengerCount !== undefined) {
    const pc = Number(item.passengerCount);
    if (!Number.isInteger(pc) || pc < 1) throw new HttpError(400, 'Vui lòng nhập Số Lượng Người Đi (số nguyên ≥ 1)');
    item.passengerCount = pc;
  }
  if (payload.startTime !== undefined || payload.endTime !== undefined) {
    const pastError = payload.startTime !== undefined && payload.startTime !== item.startTime && pastStartError(payload.startTime, 'Giờ xuất phát');
    if (pastError) throw new HttpError(400, pastError);
    if (payload.startTime !== undefined) item.startTime = payload.startTime;
    if (payload.endTime !== undefined) item.endTime = payload.endTime;
    const newStart = new Date(item.startTime).getTime();
    const newEnd = new Date(item.endTime).getTime();
    if (!Number.isFinite(newStart) || !Number.isFinite(newEnd)) throw new HttpError(400, 'Thời gian bắt đầu/kết thúc không hợp lệ');
    if (newStart >= newEnd) throw new HttpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  }
  if (payload.routePoints !== undefined) {
    const points = (Array.isArray(payload.routePoints) ? payload.routePoints : []).map(p => String(p || '').trim()).filter(Boolean);
    if (points.length < 2) throw new HttpError(400, 'Vui lòng nhập ít nhất Điểm xuất phát và 1 điểm đến');
    item.routePoints = points;
    item.destination = points.join(' → ');
  }
  return item;
}

function submitCarRegDraft(user, item) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo phiếu mới được gửi lại phiếu đăng ký xe này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Phiếu đăng ký xe này không ở trạng thái cần bổ sung (có thể đã gửi lại rồi)');
  const pastError = pastStartError(item.startTime, 'Giờ xuất phát');
  if (pastError) throw new HttpError(400, `${pastError} (bấm Sửa) rồi gửi lại`);
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'RESUBMITTED', comment: '', time: nowVN() });
  resetForResubmit(item, {});
  return item;
}

// ----- Mua Bán / Sửa Chữa / Đầu Tư (officeReqs) -----
// subType KHÔNG cho đổi lúc sửa (khác các field còn lại) — đổi subType đổi luôn cả bộ quy trình duyệt
// tra cứu (OFFICE_SUBTYPE_TO_DBKEY ở lib/workflowEngine.js) lẫn quyền tạo (officeBuy/officeFix/
// officeInvest), rủi ro hơn nhiều so với lợi ích, và nghiệp vụ "bổ sung" chỉ cần sửa lại NỘI DUNG đã
// trình, không phải đổi loại đề xuất.
const OFFICE_REQ_DRAFT_EDITABLE_FIELDS = ['dept', 'title', 'qty', 'supplier', 'usageTime', 'reason', 'customData'];

// appData (tuỳ chọn) — xem ghi chú ở editDocDraft(). modKey là ĐÚNG subType của hồ sơ (MUA_BAN/
// SUA_CHUA/DAU_TU, khớp lúc TẠO) — subType không đổi được khi sửa (xem danh sách field ở trên).
function editOfficeReqDraft(payload, user, item, appData) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo mới được sửa đề xuất văn phòng này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đề xuất này không ở trạng thái cần bổ sung, không thể sửa');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  if (payload.customData !== undefined) {
    validateRequiredCustomData(payload.customData, appData?.formTemplates, item.subType);
  }
  // Cùng lý do "chặn sẵn dù field chưa sửa được" như editCarRegDraft() — riêng signedFileUrl còn có
  // đường ghi THẬT qua uploadOfficeSignedFile() bên dưới (đã kiểm khuôn ở đó).
  assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm đề xuất');
  assertUploadedFileUrl(payload.signedFileUrl, 'Tài liệu ký');
  // LỖI ĐÃ VÁ (re-audit lần 6, mức Trung Bình — "editOfficeReqDraft SUA_CHUA đổi dept không đối chiếu
  // lại techAssignedTo"): phải chụp lại TRƯỚC khi vòng gán OFFICE_REQ_DRAFT_EDITABLE_FIELDS bên dưới ghi
  // đè item.dept — dùng để quyết định có cần CHẠY LẠI khối validate Kỹ Thuật Xác Nhận ngay dưới hay
  // không (xem chú thích đầy đủ tại đó).
  const deptChanged = payload.dept !== undefined && payload.dept !== item.dept;
  if (deptChanged) {
    // Làm gọn phân quyền Văn Phòng (10/2026, "6-module"): officeCreate giờ là quyền PHẲNG (boolean) —
    // không còn {all,depts} để đọc. Truyền scope rỗng {} để assertDeptScopeAllowed()/scopeAllows() dùng
    // đúng nhánh "cùng phòng là được" có sẵn (forceOwnDept, khớp đúng luật lúc TẠO).
    assertDeptScopeAllowed(user, {}, payload.dept);
  }
  for (const f of OFFICE_REQ_DRAFT_EDITABLE_FIELDS) {
    if (payload[f] !== undefined) item[f] = payload[f];
  }
  // Kỹ Thuật Xác Nhận (11/2026) — mirror đúng khuôn validate lúc TẠO (createValidation.js
  // CREATE_MODULE_CONFIGS.officeReqs.extraValidate), chỉ chạy lại khi người dùng thật sự đổi 1 trong 2
  // field này lúc Sửa & Gửi Lại (không ép phải validate lại field KHÔNG đổi).
  //
  // LỖI ĐÃ VÁ (re-audit lần 6, mức Trung Bình — "đổi dept không đối chiếu lại techAssignedTo"): điều
  // kiện gốc chỉ xét payload.techType/techAssignedTo — nếu người dùng CHỈ đổi payload.dept (không đụng
  // gì tới 2 field kỹ thuật) thì khối này bị SKIP hoàn toàn, dù item.dept (đã bị vòng gán ở trên ghi đè
  // thành phòng ban MỚI) nay dùng để tra officeFixDeptWorkflows[item.dept] ở dòng check step1Approvers
  // dưới. Hậu quả: techAssignedTo đã được xác nhận "độc lập, không phải Trưởng Phòng duyệt bước 1" CHO
  // ĐÚNG phòng ban CŨ lúc tạo/lần sửa trước, nhưng không hề được đối chiếu lại khi hồ sơ chuyển sang
  // phòng ban MỚI — nếu người đó tình cờ là Trưởng Phòng duyệt bước 1 của phòng ban MỚI, bất biến "đánh
  // giá kỹ thuật cần độc lập" bị vi phạm âm thầm. Thêm `deptChanged` vào điều kiện — dept đổi dù
  // techType/techAssignedTo giữ nguyên vẫn bắt buộc chạy lại toàn bộ khối kiểm tra này.
  if (item.subType === 'SUA_CHUA' && (payload.techType !== undefined || payload.techAssignedTo !== undefined || deptChanged)) {
    const techType = payload.techType !== undefined ? payload.techType : item.techType;
    if (techType !== 'IT' && techType !== 'MECHANICAL') {
      throw new HttpError(400, 'Vui lòng chọn Loại Kỹ Thuật Xác Nhận (IT hoặc Máy Móc/Thiết Bị)');
    }
    const permKey = techType === 'IT' ? 'officeFixTechIT' : 'officeFixTechMechanical';
    const assignedUsername = String(payload.techAssignedTo !== undefined ? payload.techAssignedTo : item.techAssignedTo || '').trim();
    if (!assignedUsername) throw new HttpError(400, 'Vui lòng chọn Người Xác Nhận Kỹ Thuật');
    const assignedUser = (appData?.users || []).find(u => u && u.username === assignedUsername && u.active !== false);
    if (!assignedUser || !assignedUser.perms?.[permKey]) {
      throw new HttpError(400, 'Người Xác Nhận Kỹ Thuật không hợp lệ (chưa được cấp đúng quyền, hoặc tài khoản đã khoá)');
    }
    if (assignedUser.username === user.username) {
      throw new HttpError(400, 'Không thể tự chọn chính mình làm Người Xác Nhận Kỹ Thuật');
    }
    // LỖI ĐÃ VÁ (đợt audit v25.51→v25.63, mức Trung bình) — mirror đúng khuôn createValidation.js.
    const step1Approvers = resolveStepApproverUsernames(
      appData?.officeFixDeptWorkflows?.[item.dept], 1, appData?.users);
    if (step1Approvers.includes(assignedUser.username)) {
      throw new HttpError(400, 'Người Xác Nhận Kỹ Thuật không được là Trưởng Phòng duyệt bước 1 của phòng ban này (đánh giá kỹ thuật cần độc lập)');
    }
    item.techType = techType;
    item.techAssignedTo = assignedUser.username;
    item.techAssignedToName = assignedUser.name;
  }
  // Khớp đúng luật tính lại amount từ items ở createValidation.js CREATE_MODULE_CONFIGS.officeReqs
  // (không tin amount client tự tính) — chỉ áp dụng nhánh "Mua Sắm" (có items), nhánh Sửa Chữa/Đầu Tư
  // nhập tay 1 ô số vẫn phải chặn âm.
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình-Cao): cùng lỗ hổng vừa vá ở lúc TẠO
  // (createValidation.js CREATE_MODULE_CONFIGS.officeReqs) — sửa & gửi lại (REQUEST_CHANGES) trước đây
  // cho phép xoá hết items rồi gửi thẳng payload.amount (nhánh else) hoặc gửi items:[] rỗng, tin nguyên
  // số tiền client tự khai cho 1 phiếu "Mua Sắm" (subType MUA_BAN) vốn LUÔN phải tính từ items.
  if (payload.items !== undefined) {
    const validItems = (Array.isArray(payload.items) ? payload.items : []).map(it => {
      const qty = Number(it?.qty) || 0;
      const unitPrice = Number(it?.unitPrice) || 0;
      if (qty < 0 || unitPrice < 0) throw new HttpError(400, `Hạng mục "${it?.name || ''}": Số lượng/Đơn giá không được là số âm`);
      return { ...it, qty, unitPrice, amount: qty * unitPrice };
    });
    if (item.subType === 'MUA_BAN' && !validItems.length) {
      throw new HttpError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ');
    }
    item.items = validItems;
    item.amount = validItems.reduce((sum, it) => sum + it.amount, 0);
  } else if (payload.amount !== undefined) {
    if (item.subType === 'MUA_BAN') {
      throw new HttpError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ');
    }
    item.amount = Number(payload.amount) || 0;
  }
  if (item.amount < 0) throw new HttpError(400, 'Dự toán/Tổng chi phí không được là số âm');
  return item;
}

function submitOfficeReqDraft(user, item) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo mới được gửi lại đề xuất văn phòng này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đề xuất này không ở trạng thái cần bổ sung (có thể đã gửi lại rồi)');
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'RESUBMITTED', comment: '', time: nowVN() });
  resetForResubmit(item, {});
  return item;
}

// "Hủy đề xuất" — LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): trước đây officeReqs KHÔNG có cách nào
// rút lại 1 đề xuất đã "Gửi" (PENDING) ngoài admin xoá cứng — kể cả khi CHƯA AI DUYỆT GÌ (currentStep
// vẫn ở bước 1), người tạo lỡ gửi nhầm/muốn huỷ vẫn phải chờ người duyệt Từ Chối hộ. Mirror ĐÚNG
// canCancelCarReg()/cancelCarReg() ở trên (nhánh "PENDING bước 1"), CHỈ áp dụng khi CHƯA qua bước duyệt
// nào — đề xuất đã APPROVED/đang thanh toán vẫn phải xử lý qua các luồng riêng đã có (không mở rộng
// sang huỷ sau duyệt như carRegs vì officeReqs không có khái niệm "chuyến đang chạy" cần huỷ giữa
// chừng).
function canCancelOfficeReq(user, item) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  return !!(item && item.creator === user.username);
}

function cancelOfficeReq(user, item, payload) {
  if (!canCancelOfficeReq(user, item)) {
    throw new HttpError(403, 'Bạn không có quyền hủy đề xuất văn phòng này');
  }
  const cancellableAtStep1 = item.status === 'PENDING' && (item.currentStep || 1) <= 1;
  if (!cancellableAtStep1) {
    throw new HttpError(409, 'Chỉ hủy được đề xuất chưa ai duyệt (bước 1) — có thể đã được duyệt/từ chối/xử lý ở nơi khác');
  }
  const reason = String(payload?.reason || '').trim();
  item.status = 'CANCELLED';
  item.cancelledAt = nowVN();
  item.cancelledBy = user.username;
  item.cancelledByName = user.name;
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'CANCELLED', comment: reason, time: nowVN() });
  return item;
}

// ----- Vận Hành (operationOrders / operationStoreOpenings / operationRepairs) -----
// 3 luồng ĐỘC LẬP, mỗi luồng 1 collection riêng — không dùng chung khuôn subType như officeReqs. Cùng
// mẫu editOfficeReqDraft()/submitOfficeReqDraft() ở trên: chỉ người tạo sửa được lúc còn NHÁP, "Gửi"
// đẩy về PENDING bước 1.
function editOperationOrderDraft(user, item, payload) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo mới được sửa đơn hàng này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đơn hàng này không ở trạng thái cần bổ sung, không thể sửa');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  if (payload.title !== undefined) item.title = String(payload.title || '').trim();
  if (payload.supplier !== undefined) item.supplier = String(payload.supplier || '').trim();
  if (payload.note !== undefined) item.note = String(payload.note || '').trim();
  assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm đơn hàng');
  if (payload.fileUrl !== undefined) item.fileUrl = payload.fileUrl;
  if (payload.items !== undefined) {
    const validItems = (Array.isArray(payload.items) ? payload.items : []).map((it) => {
      const name = String(it?.name || '').trim();
      const qty = Number(it?.qty) || 0;
      const unitPrice = Number(it?.unitPrice) || 0;
      if (qty < 0 || unitPrice < 0) throw new HttpError(400, `Hạng mục "${name}": Số lượng/Đơn giá không được là số âm`);
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Thấp): hàm này dựng LẠI object hạng mục từ đầu
      // nhưng CHỈ liệt kê 6 field cũ — 3 field đọc từ phiếu đặt hàng NCC (productCode/barcode/
      // qtyReceived, đợt "Đọc PDF Đơn Hàng tự động điền form", xem operationOrders.extraValidate ở
      // lib/createValidation.js) bị RƠI MẤT sau mỗi lần "Yêu Cầu Bổ Sung" -> sửa lại -> gửi lại, dù
      // form client vẫn gửi đủ (bảng hạng mục render lại từ item.items). Xử lý y hệt nhánh TẠO MỚI:
      // chuỗi trim, qtyReceived giữ null nếu chưa nhập ("chưa nhận" khác "nhận 0 cái").
      const qtyReceivedRaw = it?.qtyReceived;
      const hasQtyReceived = qtyReceivedRaw !== undefined && qtyReceivedRaw !== null && qtyReceivedRaw !== '';
      const qtyReceived = hasQtyReceived ? Math.max(0, Number(qtyReceivedRaw) || 0) : null;
      return {
        name, unit: String(it?.unit || '').trim(), qty, unitPrice, amount: qty * unitPrice, note: String(it?.note || '').trim(),
        productCode: String(it?.productCode || '').trim(), barcode: String(it?.barcode || '').trim(), qtyReceived
      };
    }).filter((it) => it.name && it.qty > 0);
    if (!validItems.length) throw new HttpError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ (Tên hàng + Số lượng > 0)');
    item.items = validItems;
    item.amount = validItems.reduce((sum, it) => sum + it.amount, 0);
  }
  return item;
}
function submitOperationOrderDraft(user, item) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo mới được gửi lại đơn hàng này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đơn hàng này không ở trạng thái cần bổ sung (có thể đã gửi lại rồi)');
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'RESUBMITTED', comment: '', time: nowVN() });
  resetForResubmit(item, {});
  return item;
}

// ----- Vận Hành > Đơn Hàng > "Nhập Hàng"/"Hủy Nhập" (đợt "Báo Cáo + Nhập Hàng") -----
// Sau khi duyệt xong (applyWorkflowAction() ở lib/workflowEngine.js tự chuyển APPROVED -> AWAITING_RECEIPT
// ngay lúc đó), người phụ trách xác nhận hàng đã về kho (RECEIVED, "kết thúc" đơn) hoặc hàng không về
// thực tế (RECEIPT_CANCELLED) — 2 TRẠNG THÁI KẾT THÚC riêng, không lẫn với REJECTED (đó là bị từ chối
// ngay ở bước duyệt phòng ban, trước khi có hàng gì để nói tới việc nhập hay không).
//
// Quyền thao tác: MIRROR đúng quần thể được phép Duyệt/Từ chối đơn hàng này (canApproveStep() ở
// ĐỢT "Duyệt Nhập/Hủy Đơn Hàng tập trung": TRƯỚC ĐÂY quần thể được phép y hệt quần thể duyệt/từ chối đơn
// hàng (approver của dept-workflow) — giờ TÁCH RIÊNG thành 1 quyền scope MỚI, độc lập với quy trình duyệt
// nội bộ (canApproveStep ở buildOperationRowHTML/lib/workflowEngine.js — cặp "✅ Phê Duyệt"/"❌ Từ chối"
// GIỮ NGUYÊN không đổi gì). appData không còn cần dùng (không còn tra dept-workflow) — giữ tham số thứ 3
// cho tương thích chữ ký cũ nhưng bỏ qua.
//
// ĐỢT "Tách quyền Duyệt Nhập/Hủy Đơn Hàng HO/Siêu Thị" (10/2026, theo yêu cầu người dùng): quyền phẳng
// operationOrderReceiptManage {all, depts[]} (mixed 'HO' sentinel + tên siêu thị thật trong CÙNG 1 danh
// sách) đã TÁCH thành 2 quyền độc lập, mỗi quyền 1 admin checkbox riêng biệt (systemSection.html):
//   - operationOrderReceiptManageHO: boolean đơn giản (HO là 1 thực thể duy nhất, không cần scope con).
//   - operationOrderReceiptManageStore: {all, depts[]} y hệt khuôn cũ nhưng KHÔNG còn lẫn 'HO' trong
//     depts[] — chỉ còn tên siêu thị thật (giữ tên field "depts" để renameDeptInUserPerms()/
//     lib/catalogRename.js tiếp tục tự đổi tên khi siêu thị bị đổi tên, không cần sửa gì thêm ở đó).
// TƯƠNG THÍCH NGƯỢC: user chưa được admin re-save qua UI mới vẫn còn field operationOrderReceiptManage
// cũ — đọc field mới TRƯỚC (kiểm bằng !== undefined, phân biệt "admin tick lại thành false" với "chưa hề
// tồn tại"), chỉ rơi về field cũ khi field mới THẬT SỰ chưa tồn tại, để không lặng lẽ tước quyền của ai.
function isApproverForOperationOrderReceipt(user, item) {
  // PHÁT HIỆN (đợt rà soát theo kịch bản test chuyên sâu, DH-09): scopeAllows() dùng chung (contractCreate/
  // officeCreate...) có nhánh "user.dept === dept -> luôn cho qua" — ĐÚNG cho các quyền theo-phòng-ban
  // thông thường, nhưng SAI ở đây: quyền này cố tình thiết kế "độc lập hoàn toàn" với phòng ban thật của
  // người dùng (đọc chú thích khối trên) — 1 nhân viên BẤT KỲ của đúng siêu thị đó (user.dept === scopeKey,
  // dù KHÔNG hề được cấp operationOrderReceiptManage) vẫn lọt qua nhánh dept-fallback của scopeAllows(),
  // được xác nhận/huỷ nhập hàng dù không có quyền nào cả — không dùng scopeAllows() chung ở đây nữa, chỉ
  // xét đúng cấu trúc {all, depts[]} của quyền RIÊNG này.
  if (user?.perms?.admin) return true;
  const perms = user?.perms || {};
  const legacy = perms.operationOrderReceiptManage;
  if (item.orderLocationType === 'HO') {
    if (perms.operationOrderReceiptManageHO !== undefined) return !!perms.operationOrderReceiptManageHO;
    return !!(legacy?.all || (Array.isArray(legacy?.depts) && legacy.depts.includes('HO')));
  }
  const scope = perms.operationOrderReceiptManageStore !== undefined ? perms.operationOrderReceiptManageStore : legacy;
  if (scope?.all) return true;
  return !!(Array.isArray(scope?.depts) && scope.depts.includes(item.dept));
}
// LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "Thiếu chặn tự duyệt ở receiveOperationOrderGoods/
// cancelOperationOrderReceipt"): isApproverForOperationOrderReceipt()/receiveOperationOrderGoods()/
// cancelOperationOrderReceipt() ở trên/dưới trước đây KHÔNG loại trừ item.creator === user.username —
// khác MỌI hành động xác nhận/hoàn tất SAU DUYỆT khác trong file này (claimPriceApply(), assertNotSelf-
// Decidingxxx()...) đều có lớp chặn tự xử lý hồ sơ của chính mình. Người TẠO đơn hàng, nếu đồng thời có
// quyền operationOrderReceiptManageHO/Store (hoàn toàn có thể xảy ra — 2 quyền độc lập, không loại trừ
// nhau), tự xác nhận/hủy nhập hàng do chính mình đặt mà không ai kiểm chứng độc lập hàng THẬT có về hay
// không. KHÔNG mở ngoại lệ admin (theo đúng chính sách "không tự duyệt ở TẤT CẢ module, không ngoại
// lệ" người dùng đã xác nhận trước đây) — cùng khuôn assertNotSelfHandlingItPriceApply() ở trên.
// operationOrderAllowSelfApproveStore/HO (11/2026, theo yêu cầu TRỰC TIẾP của người dùng, sau khi đã
// cảnh báo rõ rủi ro + người dùng xác nhận CHỈ mở cho đúng Đặt Hàng ST/HO — KHÔNG mở cho các module
// "rủi ro cao" khác): admin gán quyền này cho đúng người/chức danh cần "vừa tạo vừa xác nhận nhập hàng"
// (VD siêu thị chỉ có 1 quản lý) — KHÔNG tự cấp quyền xác nhận, isApproverForOperationOrderReceipt()
// vẫn phải qua trước đó (gọi TRƯỚC hàm này ở receiveOperationOrderGoods()/cancelOperationOrderReceipt()
// bên dưới). TÁCH RIÊNG theo item.orderLocationType (ĐỔI QUYẾT ĐỊNH 11/2026: ban đầu gộp chung 1 quyền,
// người dùng yêu cầu tách tiếp theo đúng tinh thần đã tách Giá Buôn/Lẻ).
function assertNotSelfHandlingOperationOrderReceipt(user, item) {
  const bypassPerm = (item.orderLocationType === 'STORE') ? 'operationOrderAllowSelfApproveStore' : 'operationOrderAllowSelfApproveHO';
  if (user?.perms?.[bypassPerm]) return;
  if (item.creator && item.creator === user.username) {
    throw new HttpError(403, 'Bạn không thể tự xác nhận/hủy nhập hàng cho đơn hàng do chính mình tạo');
  }
}
// payload (tham số MỚI, tuỳ chọn — LỖI ĐÃ VÁ đợt audit chuyên sâu mới, mức Trung bình): "Thực Nhận"
// (qtyReceived) trước đây CHỈ sửa được qua editOperationOrderDraft() lúc đơn còn DRAFT ("Yêu Cầu Bổ
// Sung", TRƯỚC khi hàng thật về) — route "Nhập Hàng" (chính xác lúc hàng về kho thật) trước đây không
// nhận payload nào, chỉ đổi status/receivedAt, khiến số Thực Nhận không bao giờ phản ánh đúng số lượng
// hàng về thực tế nếu khác số đặt (giao thiếu/thừa). Nay cho phép payload.items (mảng song song đúng
// thứ tự/độ dài item.items hiện có, chỉ gửi field cần đổi) cập nhật lại qtyReceived NGAY tại bước này.
function receiveOperationOrderGoods(user, item, payload, appData) {
  if (item.status !== 'AWAITING_RECEIPT') {
    throw new HttpError(409, 'Đơn hàng không ở trạng thái chờ nhập hàng, không thể xác nhận nhập hàng (có thể đã xử lý ở nơi khác)');
  }
  if (!isApproverForOperationOrderReceipt(user, item, appData)) {
    throw new HttpError(403, 'Bạn không có quyền xác nhận nhập hàng cho đơn hàng này');
  }
  assertNotSelfHandlingOperationOrderReceipt(user, item);
  if (Array.isArray(payload?.items) && Array.isArray(item.items) && payload.items.length === item.items.length) {
    item.items = item.items.map((it, idx) => {
      const raw = payload.items[idx]?.qtyReceived;
      if (raw === undefined) return it;
      const hasQty = raw !== null && raw !== '';
      const qtyReceived = hasQty ? Math.max(0, Number(raw) || 0) : null;
      return { ...it, qtyReceived };
    });
  }
  item.status = 'RECEIVED';
  item.receivedAt = new Date().toISOString();
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'RECEIVED', comment: '', time: nowVN() });
  return item;
}
function cancelOperationOrderReceipt(user, item, payload, appData) {
  if (item.status !== 'AWAITING_RECEIPT') {
    throw new HttpError(409, 'Đơn hàng không ở trạng thái chờ nhập hàng, không thể hủy nhập (có thể đã xử lý ở nơi khác)');
  }
  if (!isApproverForOperationOrderReceipt(user, item, appData)) {
    throw new HttpError(403, 'Bạn không có quyền hủy nhập cho đơn hàng này');
  }
  assertNotSelfHandlingOperationOrderReceipt(user, item);
  const reason = String(payload?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do hủy nhập');
  item.status = 'RECEIPT_CANCELLED';
  item.receiptCancelledAt = new Date().toISOString();
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'RECEIPT_CANCELLED', comment: reason, time: nowVN() });
  return item;
}

// editOperationStoreOpeningDraft()/submitOperationStoreOpeningDraft()/editOperationRepairDraft()/
// submitOperationRepairDraft() (cơ chế "Sửa & Gửi Lại Bổ Sung" cho operationStoreOpenings/
// operationRepairs) đã bị XOÁ — từ Mục H (60c473b) 2 collection này không còn qua phê duyệt, status
// đi thẳng APPROVED ngay lúc tạo và KHÔNG BAO GIỜ vào lại DRAFT nữa; bản ghi CŨ (trước Mục H) còn kẹt
// ở DRAFT được migrateStuckOperationApprovalStatuses() (seedDefaults.js) tự chuyển sang APPROVED mỗi
// lúc khởi động — nên 4 hàm trên hết đường gọi tới, đã xoá cùng route ở routes/records.js và
// BOSUNG_MODULE_META/openBosungEditModal()/confirmBosungResubmit() ở public/js/core.js.

// ----- Vận Hành > "Siêu Thị" > Giai đoạn "Danh mục đầu tư" (trước đây gọi "Dự toán") -----
// Bảng hạng mục + chi phí cho hồ sơ Mở Mới/Sửa Chữa — trước đây là workflow duyệt riêng song song với
// duyệt hồ sơ chính; từ Mục H (bỏ phê duyệt module Vận Hành > Siêu Thị) người lập tự lưu là XONG NGAY,
// không còn ai khác cần bấm Duyệt — estimateStatus đi thẳng DRAFT -> APPROVED (KHÔNG qua PENDING nữa).
// GIỮ NGUYÊN field kỹ thuật estimateStatus/estimateCurrentStep/estimateHistory để mọi nơi đọc lại
// (badge/gate createOperationWorkItem() đòi estimateStatus==='APPROVED') tự hoạt động đúng không cần
// sửa thêm — module ảo operationStoreOpeningEstimate/operationRepairEstimate ĐÃ XOÁ hẳn khỏi
// MODULE_CONFIGS (lib/workflowEngine.js), không còn giàn giáo phê duyệt nào cho 2 field này nữa, chỉ
// còn đúng vai trò field trạng thái đơn thuần. Dùng CHUNG 1 hàm cho cả 2 collection (chỉ khác thông
// điệp lỗi/quyền kiểm ở route gọi).
//
// Cấu trúc estimateItems[] (đổi từ {name,unit,qty,unitPrice,amount,note} sang {content,description,
// amount,note} — bỏ ĐVT/Số lượng/Đơn giá, "Chi phí" nhập trực tiếp thay vì tự tính qty×unitPrice, đúng
// yêu cầu đơn giản hoá "Danh mục đầu tư"). Vẫn tự chuẩn hoá lại amount (ép kiểu/chặn âm) — không tin số
// client gửi, cùng lý do operationOrders.extraValidate.
// Mục "Danh mục đầu tư có thể sửa để cập nhật": estimateStatus APPROVED KHÔNG còn là ngõ cụt như trước
// — cho phép lưu lại (thêm/sửa/xoá hạng mục) cả khi đã APPROVED, không chỉ lần đầu (DRAFT). REJECTED vẫn
// PHẢI qua resetOperationEstimateToDraft() trước (giữ nguyên hành vi cũ cho dữ liệu tồn từ trước Mục H).
// Mỗi hạng mục được gán 1 `id` ỔN ĐỊNH (giữ nguyên qua các lần sửa nếu client gửi lại đúng id cũ, sinh
// mới nếu là dòng mới thêm/không có id) — CHỦ ĐÍCH KHÔNG dùng để tự tạo/xoá công việc Thực hiện tương
// ứng (quyết định thiết kế: Danh mục đầu tư và cây Công việc là 2 khái niệm ĐỘC LẬP, xem chú thích đầy
// đủ ở routes/records.js ngay trước 2 route estimate/submit) — id ở đây chỉ để có 1 khoá ổn định cho
// tương lai (đối chiếu import/export, tránh phải so khớp theo nội dung chuỗi dễ trùng/dễ lệch).
// sourceType: 'OPERATION_STORE_OPENING' | 'OPERATION_REPAIR' — route gọi tự truyền đúng theo collection
// đang xử lý (operationStoreOpenings/operationRepairs), dùng để canManageOperationRecord() đối chiếu
// đúng quyền operationStoreOpenCreate/operationRepairCreate — xem chú thích đầy đủ ở hàm đó
// (lib/createValidation.js). Quyền RIÊNG operationEstimateCreate trước đây đã RÚT GỌN, gộp vào luật
// "toàn quyền quản lý hồ sơ" chung (Mục "Overhaul quyền Vận Hành > Siêu Thị").
//
// Mục "Danh mục đầu tư 2 cấp" (yêu cầu người dùng: "tạo được nhiều danh mục con trong 1 danh mục lớn,
// tiền tổng cộng tại danh mục lớn") — thêm field `parentId` (optional) trên mỗi hạng mục, trỏ tới `id`
// hạng mục KHÁC trong CÙNG estimateItems[]: parentId rỗng/null = "danh mục lớn" (gốc); parentId = id
// 1 danh mục lớn khác = "danh mục con" của danh mục đó. CHỈ 2 CẤP (đã xác nhận người dùng) — 1 danh mục
// con KHÔNG được làm cha của danh mục khác, chặn ở validate bên dưới (409/400 rõ ràng, không âm thầm sửa).
// Roll-up: danh mục lớn có >=1 con thì amount CỦA CHÍNH NÓ luôn bị GHI ĐÈ = tổng amount các con (bỏ qua
// giá trị amount client gửi cho chính nó — nhất quán, tránh lệch giữa số hiển thị và số lưu); danh mục
// lớn KHÔNG có con nào thì amount vẫn nhập tay trực tiếp như trước (không đổi hành vi cũ). Tổng
// estimateTotalAmount = tổng CHỈ các danh mục lớn (gốc, parentId rỗng) — KHÔNG cộng thêm con lần 2 (con
// đã nằm trong roll-up của cha rồi, cộng thêm sẽ tính đúp).
// Mục "Người Phụ Trách danh mục lớn" — thêm field `assignedToUsernames`/`assignedToNames` (mảng, Đợt mới)
// trên MỖI danh mục LỚN (parentId rỗng) — danh mục con KHÔNG có field này (thừa hưởng phạm vi theo cha).
// Người có tên trong mảng này nhưng KHÔNG có "toàn quyền quản lý hồ sơ" (canManageOperationRecord()) vẫn
// gọi được hàm này, nhưng CHỈ trong đúng phạm vi: sửa Nội dung/Mô tả/Ghi chú/Chi phí (nếu chưa có con) của
// ĐÚNG (các) danh mục lớn họ phụ trách + toàn quyền thêm/sửa/xoá danh mục CON của nó — KHÔNG được xoá
// chính danh mục lớn đó, KHÔNG được tự thêm danh mục lớn mới, KHÔNG được tự đổi assignedToUsernames (chỉ
// người toàn quyền hồ sơ mới gán/đổi được — đã xác nhận người dùng, xem AskUserQuestion trong phiên làm
// việc thêm tính năng này). Cài đặt: composed lại kết quả cuối = (các danh mục lớn NGOÀI phạm vi + toàn
// bộ con của chúng, GIỮ NGUYÊN 100% không đụng) + (kết quả xử lý payload — CHỈ chấp nhận dòng nằm trong
// phạm vi, ném 403 rõ ràng nếu payload cố đụng dòng ngoài phạm vi — không âm thầm bỏ qua, cùng triết lý
// "không tin dữ liệu client" xuyên suốt file này).
// Sanitize attachments[] của 1 danh mục LỚN — KHÔNG tin dữ liệu client gửi lên (cùng triết lý toàn file
// này): chỉ nhận object có fileUrl dạng chuỗi bắt đầu "/uploads/" (chặn URL ngoài/tự chế), cắt bớt độ
// dài các field text, giới hạn tối đa 10 tệp/danh mục (chống phình dữ liệu). uploadedAt/uploadedByName
// giữ NGUYÊN giá trị cũ nếu tệp đã tồn tại từ lần lưu trước (đối chiếu qua fileUrl, vốn random theo lượt
// /api/upload nên không trùng giữa các lần) — tránh bị "làm mới" thời gian mỗi lần lưu KHÔNG liên quan
// (VD chỉ sửa Ghi Chú) khiến lịch sử tải lên sai lệch.
function sanitizeOperationEstimateAttachments(raw, existingAttachments, user) {
  if (!Array.isArray(raw)) return [];
  const existingByUrl = new Map((Array.isArray(existingAttachments) ? existingAttachments : []).map((a) => [a.fileUrl, a]));
  return raw
    .filter((a) => a && typeof a.fileUrl === 'string' && a.fileUrl.startsWith('/uploads/'))
    .slice(0, 10)
    .map((a) => {
      const prev = existingByUrl.get(a.fileUrl);
      return {
        fileUrl: a.fileUrl,
        fileName: String(prev?.fileName || a.fileName || '').trim().slice(0, 255) || 'Tệp đính kèm',
        fileType: String(prev?.fileType || a.fileType || '').trim().slice(0, 100),
        uploadedByName: prev?.uploadedByName || String(user?.name || '').trim().slice(0, 200),
        uploadedAt: prev?.uploadedAt || nowVN()
      };
    });
}

function submitOperationEstimate(user, item, payload, sourceType, users, outInfo) {
  assertOperationRecordNotCancelled(item);
  const isFullManager = canManageOperationRecord(user, item, sourceType);
  const existingItems = item.estimateItems || [];
  let ownerTopIds = null; // null = toàn quyền (không giới hạn); Set = CHỈ được đụng đúng các id này (+ con của chúng)
  if (!isFullManager) {
    const owned = existingItems.filter(it => it.parentId == null && Array.isArray(it.assignedToUsernames) && it.assignedToUsernames.includes(user.username));
    if (!owned.length) {
      throw new HttpError(403, 'Bạn không có quyền lập danh mục đầu tư cho hồ sơ này');
    }
    ownerTopIds = new Set(owned.map(it => it.id));
  }
  if (item.estimateStatus !== 'DRAFT' && item.estimateStatus !== 'APPROVED') {
    throw new HttpError(409, 'Danh mục đầu tư của hồ sơ này không ở trạng thái cần lập/bổ sung (có thể đang chờ lập lại sau khi bị từ chối)');
  }
  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  const existingIds = new Set(existingItems.map(it => it.id).filter(Boolean));
  // Bản chụp TRƯỚC khi genId() bắt đầu thêm id mới vào existingIds — dùng để biết 1 id có phải THẬT SỰ
  // đã tồn tại trước lần lưu này hay không (existingIds bị genId() mutate dần thêm id mới trong lúc xử
  // lý, không còn phản ánh đúng trạng thái "trước khi lưu" nữa) — xem khối tính touchedItemIds ở cuối hàm.
  const existingIdsSnapshot = new Set(existingIds);
  // LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "submitOperationEstimate() cho phép hijack hạng mục ngoài
  // phạm vi"): existingById cần có SỚM (trước khi quyết định có cho tái dùng 1 rawId hay không) để đối
  // chiếu phạm vi hạng mục đó TRƯỚC KHI sửa — xem khối kiểm tra ở vòng map prelim ngay dưới.
  const existingById = new Map(existingItems.map((it) => [it.id, it]));
  let nextId = Date.now();
  const genId = () => { while (existingIds.has(nextId)) nextId += 1; existingIds.add(nextId); return nextId++; };
  // idMap: id CLIENT gửi lên (có thể là id thật giữ nguyên, hoặc id tạm client tự gán cho dòng mới thêm
  // trong lần sửa này — xem addOperationEstimateItemRow() ở module-vanhanh.js) -> id THẬT sau khi server
  // xử lý xong — dùng để đối chiếu lại parentId ở bước 2 (parentId client gửi luôn là id-theo-client của
  // dòng cha, kể cả khi dòng cha đó CŨNG là dòng mới thêm trong CÙNG lần lưu này).
  const idMap = new Map();
  const prelim = rawItems.map((it) => {
    const content = String(it?.content ?? it?.name ?? '').trim();
    if (!content) return null;
    // Audit nghiệp vụ (đợt 4): trước đây Math.max(0, ...) ÂM THẦM gán số âm về 0 — không báo gì cho người
    // dùng biết dữ liệu đã bị sửa lại (khác hẳn operationOrders.items — throw 400 rõ ràng ngay, xem
    // extraValidate operationOrders ở lib/createValidation.js). Chặn tường minh thay vì tự sửa hộ.
    const rawAmount = Number(it?.amount);
    if (Number.isFinite(rawAmount) && rawAmount < 0) {
      throw new HttpError(400, `Chi phí hạng mục "${content}" không được là số âm`);
    }
    const amount = Number.isFinite(rawAmount) ? rawAmount : 0;
    const rawId = Number(it?.id);
    let canReuseRawId = Number.isFinite(rawId) && existingIds.has(rawId);
    // LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "submitOperationEstimate() cho phép hijack hạng mục ngoài
    // phạm vi"): trước đây BẤT KỲ rawId nào tồn tại sẵn trong hồ sơ (existingIds, KHÔNG lọc theo phạm
    // vi) đều được giữ nguyên — người chỉ phụ trách 1 "danh mục lớn" (ownerTopIds != null) có thể gửi
    // kèm 1 id hạng mục THUỘC PHẠM VI NGƯỜI KHÁC (biết được qua GET /api/data không redact khi cùng
    // phòng ban/có quyền xem khác) kèm parentId trong phạm vi mình -> vượt chốt 403 ở khối kiểm
    // ownerTopIds bên dưới (khối đó chỉ kiểm parentId MỚI, không kiểm rawId có thuộc phạm vi hay
    // không) -> tạo ra 2 bản ghi trùng id (bản gốc của chủ thật + bản "chiếm" nội dung/tiền tự đặt của
    // kẻ tấn công), phá vỡ bất biến id duy nhất + thao túng estimateTotalAmount. Chặn tường minh: khi
    // ownerTopIds != null, CHỈ cho tái dùng rawId nếu hạng mục đó (TRƯỚC KHI sửa) đã thuộc phạm vi của
    // chính người gọi — nếu không, 403 ngay (không âm thầm cấp id mới, vì vẫn sẽ bị khối kiểm dưới chặn
    // nhưng nên báo lỗi rõ ràng ngay tại đây, đúng id client cố tình gửi).
    if (canReuseRawId && ownerTopIds) {
      const existingOwned = existingById.get(rawId);
      const inScope = !!existingOwned && (existingOwned.parentId == null
        ? ownerTopIds.has(existingOwned.id)
        : ownerTopIds.has(existingOwned.parentId));
      if (!inScope) {
        throw new HttpError(403, `Bạn không có quyền sửa hạng mục "${content}" (ngoài phạm vi danh mục lớn bạn đang phụ trách)`);
      }
    }
    const id = canReuseRawId ? rawId : genId();
    if (Number.isFinite(rawId)) idMap.set(rawId, id);
    return { id, content, description: String(it?.description || '').trim(), amount, note: String(it?.note || '').trim(), rawParentId: it?.parentId, rawAssignedTo: it?.assignedTo, rawAttachments: it?.attachments };
  }).filter(Boolean);

  // Bước 2: đối chiếu parentId qua idMap. Cha KHÔNG còn tồn tại trong lần lưu này (bị xoá nội dung/xoá
  // dòng ngay trong lần sửa hiện tại) -> coi con cũng "mất theo cha" (bỏ hẳn khỏi kết quả, KHÔNG âm thầm
  // thăng thành danh mục lớn — dễ gây lệch ngân sách không ai để ý) — mirror đúng quy ước cascade xoá cha
  // kéo theo con đã có sẵn ở deleteOperationWorkItem() (cây Công việc, cùng file) cho nhất quán.
  let resolved = prelim.map((it) => {
    let parentId = null;
    let orphaned = false;
    if (it.rawParentId !== undefined && it.rawParentId !== null && it.rawParentId !== '') {
      const rawParentNum = Number(it.rawParentId);
      if (Number.isFinite(rawParentNum) && idMap.has(rawParentNum)) parentId = idMap.get(rawParentNum);
      else orphaned = true;
    }
    return { id: it.id, content: it.content, description: it.description, amount: it.amount, note: it.note, parentId, orphaned, rawAssignedTo: it.rawAssignedTo, rawAttachments: it.rawAttachments };
  });
  resolved = resolved.filter((it) => !it.orphaned).map(({ orphaned, ...rest }) => rest);

  // Phạm vi phụ trách (ownerTopIds != null): mỗi dòng payload chỉ được là (a) ĐÚNG 1 trong các danh mục
  // lớn họ phụ trách (id có sẵn trong ownerTopIds — KHÔNG được thêm danh mục lớn MỚI, id mới sinh không
  // bao giờ nằm trong ownerTopIds), hoặc (b) danh mục con có parentId trỏ vào 1 trong các danh mục lớn đó
  // (thêm/sửa/xoá tự do). Bất kỳ dòng nào khác (đụng danh mục lớn/con của người khác, hoặc tự thêm danh
  // mục lớn mới) -> 403 rõ ràng ngay, không âm thầm bỏ qua.
  if (ownerTopIds) {
    for (const it of resolved) {
      const isOwnedTop = it.parentId == null && ownerTopIds.has(it.id);
      const isOwnedChild = it.parentId != null && ownerTopIds.has(it.parentId);
      if (!isOwnedTop && !isOwnedChild) {
        throw new HttpError(403, `Bạn không có quyền sửa hạng mục "${it.content}" (ngoài phạm vi danh mục lớn bạn đang phụ trách)`);
      }
    }
    // AUDIT (kịch bản test VHMS-09): "KHÔNG được xoá chính danh mục lớn đó" trước đây chỉ chặn ở nút Xoá
    // trên giao diện (canDeleteThisRow ở module-vanhanh.js) — server không hề bắt buộc mọi id trong
    // ownerTopIds phải còn mặt trong resolved. Xoá TRẮNG ô "Nội Dung" của chính danh mục lớn mình phụ
    // trách (ô này KHÔNG bị khoá sửa, chỉ nút Xoá mới bị ẩn) khiến dòng đó có content rỗng -> bị prelim
    // ở trên loại bỏ hoàn toàn khỏi payload (coi như không gửi lên) -> không có id trong idMap -> mọi
    // danh mục CON của nó (vẫn có nội dung, vẫn được gửi) bị coi "mồ côi" (orphaned) và bị cascade xoá
    // theo ở nhánh xử lý phía trên — tức xoá được cả danh mục lớn lẫn toàn bộ con của nó bằng đường vòng,
    // dù không có quyền bấm nút Xoá nào. Chặn tường minh: mọi id trong ownerTopIds BẮT BUỘC phải còn xuất
    // hiện (là 1 dòng danh mục lớn) trong resolved sau khi xử lý — thiếu id nào => 403 rõ ràng thay vì
    // âm thầm để nó biến mất (cùng triết lý "không tin dữ liệu client, chặn tường minh" của cả file này).
    for (const topId of ownerTopIds) {
      const stillThere = resolved.some((it) => it.parentId == null && it.id === topId);
      if (!stillThere) {
        throw new HttpError(403, 'Bạn không được xoá danh mục lớn bạn đang phụ trách (kể cả bằng cách xoá trắng Nội Dung) — chỉ toàn quyền hồ sơ mới xoá được danh mục lớn');
      }
    }
  }

  // Chặn lồng quá 1 cấp: 1 danh mục con (đã có parentId) không được làm cha của hạng mục khác — LỖI rõ
  // ràng (400), khác nhánh mồ côi ở trên (đây là client cố tình gửi cấu trúc sai, không phải hệ quả bình
  // thường của sửa/xoá) — chỉ hỗ trợ đúng 2 cấp (danh mục lớn + danh mục con), đã xác nhận người dùng.
  const byId = new Map(resolved.map((it) => [it.id, it]));
  for (const it of resolved) {
    if (it.parentId == null) continue;
    if (it.parentId === it.id) throw new HttpError(400, `Hạng mục "${it.content}" không thể là danh mục con của chính nó`);
    const parent = byId.get(it.parentId);
    if (parent && parent.parentId != null) {
      throw new HttpError(400, `"${parent.content}" đã là danh mục con — chỉ hỗ trợ tối đa 2 cấp (danh mục lớn + danh mục con), không lồng thêm được nữa`);
    }
  }

  // assignedToUsernames/assignedToNames — CHỈ danh mục LỚN (parentId rỗng) mới có. Người toàn quyền hồ sơ
  // gán/đổi được qua payload (resolveOperationAssignedTo() đối chiếu users thật, throw 400 nếu username lạ
  // — cùng khuôn "Người Phụ Trách Công Việc"). Người chỉ phụ trách 1 phần (ownerTopIds != null) KHÔNG được
  // tự đổi field này — LUÔN ghi đè lại bằng giá trị hiện có trên hồ sơ, bỏ qua hoàn toàn giá trị payload
  // gửi lên (không tin client, và đây là field họ không có quyền sửa theo đúng phương án đã xác nhận).
  // (existingById đã khai báo sớm hơn ở đầu hàm — xem bản vá re-audit lần 7, mức Cao.)
  resolved.forEach((it) => {
    if (it.parentId != null) return;
    if (ownerTopIds) {
      const existing = existingById.get(it.id);
      it.assignedToUsernames = existing ? (existing.assignedToUsernames || []) : [];
      it.assignedToNames = existing ? (existing.assignedToNames || []) : [];
      // Tệp đính kèm "danh mục lớn" — SỬA LẠI theo yêu cầu người dùng ("người phụ trách công việc không
      // tự upload tài liệu, CHỈ XEM thôi, người phụ trách hồ sơ mới làm được"): người chỉ phụ trách 1
      // phần (ownerTopIds != null) KHÔNG được tự thêm/xoá attachments nữa — cùng khuôn
      // assignedToUsernames/Names ở trên, LUÔN ghi đè lại bằng giá trị hiện có, bỏ qua hoàn toàn giá trị
      // payload gửi lên (không tin client). Họ vẫn XEM/TẢI được tệp bình thường qua fileAuthz.js (quyền
      // đó không đổi) — chỉ mất quyền tự thêm/xoá.
      it.attachments = existing ? (existing.attachments || []) : [];
    } else {
      const { usernames, names } = resolveOperationAssignedTo(it.rawAssignedTo, users);
      it.assignedToUsernames = usernames;
      it.assignedToNames = names;
      // CHỈ toàn quyền hồ sơ ("người phụ trách hồ sơ") mới thêm/xoá được tệp đính kèm — xem sanitizer
      // ở trên hàm này.
      it.attachments = sanitizeOperationEstimateAttachments(it.rawAttachments, existingById.get(it.id)?.attachments, user);
    }
  });
  resolved.forEach((it) => { delete it.rawAssignedTo; delete it.rawAttachments; });

  // Roll-up: danh mục lớn (parentId rỗng) có >=1 con -> amount tự tính = tổng amount các con, GHI ĐÈ giá
  // trị client gửi cho chính nó (không cho nhập tay khi đã có con — xem renderOperationEstimateItemsTable()
  // ở module-vanhanh.js, input Chi Phí bị disable/ẩn cho đúng trường hợp này).
  resolved.forEach((it) => {
    if (it.parentId != null) return;
    const children = resolved.filter((c) => c.parentId === it.id);
    if (children.length) it.amount = children.reduce((sum, c) => sum + c.amount, 0);
  });

  // touchedItemIds — hạng mục nào THỰC SỰ được THÊM MỚI hoặc SỬA trong CHÍNH LẦN lưu này (không phải mọi
  // hạng mục đang có mặt trong resolved — rất nhiều trong đó chỉ là người dùng lưu lại mà không đổi gì).
  // DÙNG bởi autoCreateOperationWorkItemsAfterEstimateSave()/buildAutoWorkItemsFromEstimate() ở
  // routes/records.js để thu hẹp đúng phạm vi tự tạo Công Việc — phát hiện qua rà soát chéo nhiều agent
  // (11/2026): bản đầu tiên quét TOÀN BỘ danh mục lớn đã gán người trong hồ sơ (dù không liên quan lần
  // lưu này) mỗi khi lưu BẤT KỲ phần nào của hồ sơ, tái tạo đúng rủi ro "công việc ma cho hồ sơ cũ" mà
  // quyết định thiết kế gốc từng cảnh báo (assignedToUsernames có từ TRƯỚC tính năng này, hồ sơ cũ rất có
  // thể đã có sẵn nhiều hạng mục gán người nhưng chưa từng tạo Công Việc). Đã xác nhận lại với người dùng
  // qua AskUserQuestion: CHỈ tạo cho đúng hạng mục vừa sửa/thêm, không quét toàn bộ hồ sơ.
  // Tính SAU roll-up (không phải ngay sau resolve) vì amount của danh mục lớn có con bị ghi đè = tổng con
  // ngay trên — so sánh TRƯỚC roll-up sẽ luôn lệch với amount đã roll-up lưu từ lần trước (client gửi lên
  // giá trị cũ/0 cho ô bị khoá), khiến MỌI danh mục lớn có con bị coi "đã sửa" dù không ai đụng tới.
  const touchedItemIds = new Set();
  for (const it of resolved) {
    const prev = existingById.get(it.id);
    if (!prev || !existingIdsSnapshot.has(it.id)) { touchedItemIds.add(it.id); continue; } // hạng mục mới thêm
    const assignedChanged = it.parentId == null && (
      JSON.stringify([...(prev.assignedToUsernames || [])].sort())
      !== JSON.stringify([...(it.assignedToUsernames || [])].sort())
    );
    const changed = prev.content !== it.content
      || (prev.description || '') !== (it.description || '')
      || Number(prev.amount) !== Number(it.amount)
      || (prev.note || '') !== (it.note || '')
      || (prev.parentId ?? null) !== (it.parentId ?? null)
      || assignedChanged;
    if (changed) touchedItemIds.add(it.id);
  }
  // Con vừa sửa/thêm -> coi CHA (danh mục lớn chứa nó) cũng "đã chạm", vì con mới cần đúng 1 Công Việc
  // Gốc để gắn vào (dù gốc đó mới tạo ở đây hay đã có từ trước) — KHÔNG lan ngược lên danh mục lớn khác
  // không liên quan trong cùng hồ sơ.
  for (const it of resolved) {
    if (it.parentId != null && touchedItemIds.has(it.id)) touchedItemIds.add(it.parentId);
  }
  if (outInfo) outInfo.touchedItemIds = touchedItemIds;

  // Phạm vi phụ trách: hợp nhất lại — giữ NGUYÊN 100% các danh mục lớn NGOÀI phạm vi (+ con của chúng) từ
  // dữ liệu đã lưu trước đó (client không hề gửi lại các dòng này — xem renderOperationEstimateItemsTable()
  // ở module-vanhanh.js, chỉ tải đúng phạm vi của họ vào bộ nhớ), rồi nối với phần vừa xử lý trong phạm vi.
  const validItems = ownerTopIds
    ? [...existingItems.filter((it) => (it.parentId == null ? !ownerTopIds.has(it.id) : !ownerTopIds.has(it.parentId))), ...resolved]
    : resolved;
  if (!validItems.length) throw new HttpError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ (có Nội dung)');

  item.estimateItems = validItems;
  // Tổng CHỈ cộng danh mục LỚN (parentId rỗng) — con đã nằm trong roll-up của cha ở trên, cộng thêm sẽ
  // tính đúp (yêu cầu người dùng: "tiền sẽ tổng cộng tại danh mục lớn để tính tổng tiền danh mục đầu tư").
  item.estimateTotalAmount = validItems.filter((it) => it.parentId == null).reduce((sum, it) => sum + it.amount, 0);
  item.estimateHistory = item.estimateHistory || [];
  // Mục H: không còn khái niệm "gửi duyệt" — lưu là APPROVED luôn, không có bước chờ ai duyệt.
  item.estimateHistory.push({ step: 0, approver: user.name, username: user.username, action: 'SAVED', comment: '', time: nowVN() });
  item.estimateStatus = 'APPROVED';
  item.estimateCurrentStep = 0;
  return item;
}

// Lập lại dự toán sau khi bị Từ chối (REJECTED) — trước đây REJECTED là ngõ cụt, không có đường quay
// lại DRAFT để sửa/gửi lại (khác REQUEST_CHANGES ở nơi khác trong hệ thống, vốn CÓ đường quay lại) —
// audit Đợt 5, Giai đoạn 4, đã xác nhận với người dùng đây đúng là hành vi mong muốn. Cùng quyền với
// submitOperationEstimate() (người lập dự toán, không phải người duyệt). Giữ nguyên estimateItems cũ
// làm điểm bắt đầu chỉnh sửa (submitOperationEstimate() sau đó GHI ĐÈ toàn bộ items theo payload mới
// nên giữ hay xoá không ảnh hưởng kết quả cuối, chỉ tiện cho người dùng không phải nhập lại từ đầu).
function resetOperationEstimateToDraft(user, item, sourceType) {
  assertOperationRecordNotCancelled(item);
  if (!canManageOperationRecord(user, item, sourceType)) {
    throw new HttpError(403, 'Bạn không có quyền lập dự toán cho hồ sơ này');
  }
  if (item.estimateStatus !== 'REJECTED') {
    throw new HttpError(409, 'Chỉ lập lại được dự toán đang ở trạng thái "Đã từ chối"');
  }
  item.estimateHistory = item.estimateHistory || [];
  item.estimateHistory.push({ step: 0, approver: user.name, username: user.username, action: 'RESET_TO_DRAFT', comment: '', time: nowVN() });
  item.estimateStatus = 'DRAFT';
  item.estimateCurrentStep = 0;
  return item;
}

// ----- Vận Hành > "Siêu Thị" > Giai đoạn Thực hiện + Nghiệm thu (cây công việc đa cấp) -----
// KHÔNG dùng chung module Công Việc công ty (dbo.Tasks) — xem giải thích đầy đủ ở sql/schema.sql +
// lib/operationWorkItemStore.js. sourceType chỉ nhận 2 giá trị dưới đây, sourceId = id của hồ sơ
// operationStoreOpenings/operationRepairs tương ứng.
const OPERATION_WORK_ITEM_SOURCE_TYPES = new Set(['OPERATION_STORE_OPENING', 'OPERATION_REPAIR']);
const OPERATION_WORK_ITEM_STATUSES = ['CHUA_BAT_DAU', 'DANG_THUC_HIEN', 'DANG_NGHIEM_THU', 'DA_NGHIEM_THU'];

// Quyền "quản lý toàn diện" 1 hồ sơ Vận Hành > Siêu Thị (tạo/sửa/xoá đầu mục công việc lớn/con, Danh
// mục đầu tư, Kỳ Thực Hiện, Xác Nhận Đưa Vào Sử Dụng...) — MỘT gate DUY NHẤT dùng khắp file này, thay
// cho 3 hàm tách rời trước đây (assertCanManageOperationExecution/assertCanManageOperationAcceptance/
// assertCanManageOperationWorkItem, nay đã RÚT GỌN cùng 4 quyền operationEstimateCreate/
// operationExecutionManage/operationAcceptanceManage/operationUseConfirm — không còn admin gán riêng
// được nữa) — xem chú thích ĐẦY ĐỦ luật mới tại canManageOperationRecord() (lib/createValidation.js).
// Mục 4 (RÚT GỌN personInCharge khỏi vai trò cấp quyền): "Người Phụ Trách" hồ sơ KHÔNG còn tự động có
// quyền sửa công việc chỉ vì được gán personInCharge nữa — đúng yêu cầu người dùng "còn những người
// khác chỉ có quyền thực hiện thao tác" (field personInCharge VẪN giữ nguyên trên dữ liệu, chỉ để
// hiển thị/thông tin — xem chú thích ở createValidation.js resolveOperationPersonInChargeUsername()).
// v33.42 — hồ sơ Vận Hành đã huỷ thì khoá mọi thao tác bên trong (danh mục, công việc, tiến độ, nghiệm thu).
function assertOperationRecordNotCancelled(sourceRecord) {
  if (sourceRecord?.status === 'CANCELLED') throw new HttpError(409, 'Hồ sơ đã hủy, không thể thao tác nữa');
}

function assertCanManageOperationRecord(user, sourceRecord, sourceType, message) {
  if (!canManageOperationRecord(user, sourceRecord, sourceType)) {
    throw new HttpError(403, message || 'Bạn không có quyền quản lý hồ sơ này');
  }
}

// Nhiều "assignedTo" (Mục E) — mảng string[]|null (trước đây chỉ 1 string|null). 2 helper NHỎ dùng
// CHUNG khắp nơi đọc field này (server VÀ client, nhưng KHÔNG import chung được giữa 2 phía — bản
// client copy Y HỆT ở public/index.html, gần isManagerOf()). workItemAssignees() chuẩn hoá cả dữ liệu
// CŨ (string đơn, trước Mục E) lẫn MỚI (mảng) về 1 dạng mảng duy nhất — tương thích ngược, không cần
// migrate dữ liệu đã lưu. Export cho lib/recordViewScope.js dùng lại (hasOwnWorkItemInSource()).
function workItemAssignees(w) {
  const a = w?.assignedTo;
  return Array.isArray(a) ? a.filter(Boolean) : (a ? [a] : []);
}
function isWorkItemAssignee(w, username) {
  return !!username && workItemAssignees(w).includes(username);
}

// "Người Phụ Trách" công việc (assignedTo[]/assignedToName[], Mục E) — trả {usernames, names} mảng
// SONG SONG cùng thứ tự, lọc trùng, MỖI username PHẢI là tài khoản active thật (khác
// normalizeInviteList ở lib/createValidation.js vốn không bắt buộc hợp lệ vì chỉ dùng để mời — ở đây
// gán trực tiếp quyền thao tác/xem việc nên bắt buộc đúng tài khoản có thật, cùng lý do
// resolveOperationPersonInChargeUsername()).
function resolveOperationAssignedTo(rawList, users) {
  const list = Array.isArray(rawList) ? rawList : (rawList ? [rawList] : []);
  const usernames = [], names = [];
  const seen = new Set();
  for (const raw of list) {
    const username = String(raw || '').trim();
    if (!username || seen.has(username)) continue;
    const found = (users || []).find(u => u.username === username && u.active !== false);
    if (!found) throw new HttpError(400, `Không tìm thấy tài khoản người phụ trách này (hoặc đã bị khoá): ${username}`);
    seen.add(username);
    usernames.push(found.username);
    names.push(found.name);
  }
  return { usernames, names };
}

// Người nghiệm thu CHỈ ĐỊNH (acceptorUsername) — đối chiếu đúng danh sách tài khoản đang hoạt động
// (users), cùng chuẩn resolveOperationPersonInChargeUsername() ở lib/createValidation.js. Trả về null
// nếu không gửi (không bắt buộc, giữ nguyên hành vi cũ); throw 400 nếu gửi nhưng không khớp tài khoản
// active nào — trước đây chỗ này chỉ String() thẳng payload mà không đối chiếu users thật.
function resolveOperationAcceptorUsername(rawUsername, users) {
  const username = String(rawUsername || '').trim();
  if (!username) return null;
  const found = (users || []).find(u => u.username === username && u.active !== false);
  if (!found) throw new HttpError(400, 'Không tìm thấy tài khoản người nghiệm thu này (hoặc đã bị khoá)');
  return found;
}

// Nghiệm thu ngay / sau N ngày (Mục D) — payload.acceptanceMode 'IMMEDIATE' (mặc định) | 'DELAYED'.
// 'DELAYED' bắt buộc acceptanceDelayDays nguyên dương; 'IMMEDIATE' LUÔN bỏ qua giá trị client gửi (ép
// về null) — không tin dữ liệu rác gửi kèm khi người dùng đã chọn "ngay". CHỈ tính ngày dự kiến để
// NHẮC (client tự tính computeOperationWorkItemExpectedAcceptanceDate(), không cron job, không tự
// chuyển trạng thái — xem completedAt bên dưới, chỉ server tự set lúc chuyển DANG_NGHIEM_THU).
// Ai đã từng làm việc này (kể cả khi đã giao lại cho người khác): ghi vào item.doers trước mỗi lần đổi người hoặc đổi trạng
// thái của việc đã bắt đầu. Việc tạo trước v33.42 chưa có doers thì người đang phụ trách lúc giao lại được ghi vào.
function rememberWorkItemDoers(item) {
  item.doers = [...new Set([...(item.doers || []), ...workItemAssignees(item)])];
}
function isWorkItemDoer(item, username) {
  return !!username && (isWorkItemAssignee(item, username) || (item.doers || []).includes(username));
}

function assertAcceptorNotAssignee(acceptorUsername, assignedTo) {
  if (acceptorUsername && assignedTo.includes(acceptorUsername)) {
    throw new HttpError(400, 'Người Nghiệm Thu phải khác Người Thực Hiện (để trống thì người quản lý hồ sơ nghiệm thu)');
  }
}

function resolveOperationAcceptanceConfig(payload) {
  if (payload?.acceptanceMode === 'DELAYED') {
    const days = Number(payload?.acceptanceDelayDays);
    if (!Number.isFinite(days) || !Number.isInteger(days) || days <= 0) {
      throw new HttpError(400, 'Vui lòng nhập số ngày nghiệm thu hợp lệ (số nguyên dương)');
    }
    return { acceptanceMode: 'DELAYED', acceptanceDelayDays: days };
  }
  return { acceptanceMode: 'IMMEDIATE', acceptanceDelayDays: null };
}

// Parse chuỗi "YYYY-MM-DD" (giá trị <input type="date"> gửi lên) thành Date ở NỬA ĐÊM GIỜ ĐỊA PHƯƠNG —
// KHÔNG dùng thẳng new Date("YYYY-MM-DD") (parse theo UTC, có thể lệch 1 ngày tuỳ múi giờ server). Bản
// sao server-side của parseISODateOnly() ở public/js/module-vanhanh.js (LƯU Ý BẢO TRÌ, 2 bản độc lập).
function parseISODateOnly(str) {
  if (!str || typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

// Ngày bắt đầu + Tần suất cập nhật tiến độ (item con yêu cầu "tạo thêm ngày bắt đầu, có thể đặt tần suất
// yêu cầu cập nhật tiến độ") — CHỈ áp dụng công việc LÁ (không có việc con, mirror đúng bất biến "chỉ
// việc lá cập nhật tiến độ" đã có sẵn ở updateOperationWorkItemProgress()/acceptOperationWorkItem() phía
// trên) — đầu mục tổ chức (có con) tự cascade trạng thái theo con, không có khái niệm "tiến độ" riêng để
// nhắc. hasChildren do CALLER tự tính (route đối chiếu parentWorkItemId của toàn bộ work item cùng
// nguồn, xem routes/records.js — cùng cách tính hasChildren dùng ở buildOperationWorkItemRows() client)
// — createOperationWorkItem() LUÔN gọi với false (item vừa tạo chưa thể có con); editOperationWorkItem()
// gọi với hasChildren THẬT của item đang sửa.
// CỐ Ý: khi hasChildren=true, throw 400 nếu payload có gửi giá trị (đề phòng client cố tình vượt qua UI
// đã ẩn field) — còn khi KHÔNG gửi gì (payload rỗng, đúng hành vi UI ẩn field) thì trả về {null, null},
// khiến editOperationWorkItem() TỰ ĐỘNG dọn sạch 2 field này nếu item vừa có thêm con (không còn là lá
// nữa) — không cần thêm nhánh dọn dẹp riêng ở nơi khác.
// deadline (thêm sau, đợt sửa lỗi "ngày bắt đầu sau hạn"): giá trị "Hạn Hoàn Thành" ĐÃ resolve của CHÍNH
// item đang tạo/sửa (CALLER tự truyền — createOperationWorkItem() dùng payload?.deadline, editOperationWorkItem()
// dùng item.deadline vừa gán ngay TRƯỚC lời gọi hàm này) — chỉ so sánh khi CẢ 2 field đều có giá trị hợp
// lệ, không chặn gì nếu 1 trong 2 rỗng (mirror đúng nguyên tắc "deadline hiện không bắt buộc" đã có sẵn).
function resolveOperationWorkItemScheduleFields(payload, hasChildren, deadline) {
  const rawStartDate = payload?.startDate;
  const rawFreq = payload?.progressUpdateFrequencyDays;
  const hasStartDate = rawStartDate != null && rawStartDate !== '';
  const hasFreq = rawFreq != null && rawFreq !== '';
  if ((hasStartDate || hasFreq) && hasChildren) {
    throw new HttpError(400, 'Công việc có việc con (đầu mục tổ chức) không thể đặt Ngày bắt đầu/Tần suất cập nhật tiến độ — chỉ áp dụng cho công việc lá.');
  }
  let startDate = null;
  if (hasStartDate) {
    const parsedStart = parseISODateOnly(rawStartDate);
    if (!parsedStart) throw new HttpError(400, 'Ngày bắt đầu không hợp lệ');
    const parsedDeadline = parseISODateOnly(deadline);
    if (parsedDeadline && parsedStart.getTime() > parsedDeadline.getTime()) {
      throw new HttpError(400, 'Ngày bắt đầu không được sau Hạn hoàn thành');
    }
    startDate = String(rawStartDate);
  }
  let progressUpdateFrequencyDays = null;
  if (hasFreq) {
    const n = Number(rawFreq);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
      throw new HttpError(400, 'Tần suất cập nhật tiến độ phải là số nguyên dương (số ngày)');
    }
    progressUpdateFrequencyDays = n;
  }
  return { startDate, progressUpdateFrequencyDays };
}

// VHST-5: "🔗 Liên kết" công việc (dependsOnWorkItemIds) — mirror ĐÚNG khuôn
// resolveOperationWorkItemScheduleFields() ngay trên (CHỈ áp dụng công việc LÁ, hasChildren=true mà
// payload có gửi mảng thì từ chối 400; hasChildren=true mà KHÔNG gửi gì thì trả về [] — tự "dọn sạch" ở
// lần sửa/liên kết KẾ TIẾP sau khi item vừa có thêm con, CÙNG cơ chế lazy-cleanup đã dùng cho
// startDate/progressUpdateFrequencyDays, KHÔNG cascade chủ động ngay lúc thêm con — xem chú thích đầy đủ
// ở createOperationWorkItem() child-add route, routes/records.js).
// itemsForSource = TOÀN BỘ work item khác cùng sourceType/sourceId (route tự lọc sẵn, giống
// siblingsAndDescendants) — dùng để: (1) đối chiếu từng id liên kết PHẢI tồn tại trong CHÍNH hồ sơ này
// (id không tìm thấy = coi như liên kết chéo hồ sơ / id giả, cùng cách từ chối "invalid item id" các nơi
// khác trong module này — KHÔNG cần chặn riêng "khác hồ sơ" vì itemsForSource vốn đã lọc đúng 1 hồ sơ);
// (2) mỗi công việc liên kết ĐẾN cũng phải là công việc LÁ (không có con) — cùng bất biến "chỉ liên kết
// giữa các công việc lá thật sự", đầu mục tổ chức tự cascade trạng thái theo con, không phải 1 "việc" độc
// lập có thể "kết thúc" theo nghĩa nghiệm thu tay; (3) dò vòng lặp phụ thuộc (assertNoOperationWorkItemDependencyCycle()).
// selfId = id của item ĐANG sửa (null khi TẠO MỚI — item vừa tạo chưa thể xuất hiện trong dependsOnWorkItemIds
// của ai, và cũng không thể tự liên kết chính nó vì id chưa tồn tại lúc payload được soạn) — dùng để chặn
// tự liên kết chính mình (thông báo RIÊNG, rõ ràng hơn dựa vào assertNoOperationWorkItemDependencyCycle()
// vốn cũng bắt được trường hợp này nhưng thông báo chung chung "tạo vòng lặp").
function resolveOperationWorkItemDependencyIds(payload, hasChildren, itemsForSource, selfId) {
  const raw = payload?.dependsOnWorkItemIds;
  const hasRaw = Array.isArray(raw) && raw.length > 0;
  if (hasRaw && hasChildren) {
    throw new HttpError(400, 'Công việc có việc con (đầu mục tổ chức) không thể liên kết phụ thuộc công việc khác — chỉ áp dụng cho công việc lá.');
  }
  if (!hasRaw) return [];
  const items = itemsForSource || [];
  const ids = [];
  const seen = new Set();
  for (const v of raw) {
    const id = Number(v);
    if (!Number.isFinite(id)) throw new HttpError(400, 'Danh sách công việc liên kết không hợp lệ');
    if (seen.has(id)) continue;
    seen.add(id);
    if (selfId != null && id === selfId) {
      throw new HttpError(400, 'Công việc không thể liên kết phụ thuộc vào chính nó');
    }
    const target = items.find(w => w.id === id);
    if (!target) throw new HttpError(400, 'Không tìm thấy công việc liên kết trong hồ sơ này');
    if (items.some(w => w.parentWorkItemId === id)) {
      throw new HttpError(400, `Công việc liên kết "${target.title}" đang có việc con — chỉ liên kết được tới công việc lá`);
    }
    ids.push(id);
  }
  if (selfId != null) assertNoOperationWorkItemDependencyCycle(items, selfId, ids);
  return ids;
}

// Dò vòng lặp phụ thuộc khi lưu dependsOnWorkItemIds — mirror ĐÚNG thuật toán assertNoManagerCycle()
// (lib/recordViewScope.js, dùng cho quan hệ quản lý trực tiếp cơ cấu tổ chức): duyệt theo cạnh từ node
// đang xét, nếu đi lại tới đúng node ban đầu thì có vòng lặp. KHÁC managerUsername (mỗi người CHỈ 1 quản
// lý trực tiếp -> duyệt bằng vòng lặp "cur = cur.manager" đơn giản): 1 work item có thể liên kết NHIỀU
// công việc cùng lúc (dependsOnWorkItemIds là mảng) nên phải duyệt DFS qua ngăn xếp (stack), không phải
// 1 chuỗi đơn.
// itemId = id item đang sửa (đã CHẮC CHẮN != null, xem điều kiện gọi ở resolveOperationWorkItemDependencyIds()
// ngay trên — TẠO MỚI luôn selfId=null nên không gọi vào đây, đúng vì item mới không thể nằm trong bất kỳ
// chuỗi phụ thuộc cũ nào). dependsOnWorkItemIds = mảng id ĐANG ĐỀ XUẤT lưu cho itemId (item.id CHƯA được
// cập nhật trong itemsForSource lúc gọi hàm này nên phải override thủ công qua edgesOf()).
function assertNoOperationWorkItemDependencyCycle(itemsForSource, itemId, dependsOnWorkItemIds) {
  const byId = new Map((itemsForSource || []).map(w => [w.id, w]));
  const edgesOf = (id) => id === itemId ? dependsOnWorkItemIds : (byId.get(id)?.dependsOnWorkItemIds || []);
  const visited = new Set();
  const stack = [...dependsOnWorkItemIds];
  let steps = 0;
  while (stack.length && steps < 2000) {
    const cur = stack.pop();
    steps++;
    if (cur === itemId) {
      throw new HttpError(400, 'Liên kết công việc tạo thành vòng lặp phụ thuộc — vui lòng kiểm tra lại');
    }
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const next of edgesOf(cur)) stack.push(next);
  }
}

// Cảnh báo THỤ ĐỘNG "cần cập nhật tiến độ" — tính-lúc-đọc, KHÔNG cron job/không job nhắc chủ động (đúng
// quyết định thiết kế đã chốt, mirror cách làm "Dự Kiến Nghiệm Thu" ở computeOperationWorkItemExpectedAcceptanceDate()
// ngay dưới — CHỈ để hiển thị badge, không tự động đổi trạng thái/gửi email). Tái sử dụng ĐÚNG cơ chế
// item.history đã có sẵn từ "📜 Lịch Sử" (action bắt đầu 'STATUS_' do updateOperationWorkItemProgress()
// ghi mỗi lần bấm "🔄 Cập Nhật Tiến Độ"/"✅ Hoàn Thành") làm nguồn "lần cập nhật tiến độ gần nhất" — KHÔNG
// dựng bảng/field lưu vết mới. Trả về SỐ NGÀY đã trễ (>= progressUpdateFrequencyDays) nếu đang quá hạn,
// null nếu không (chưa cấu hình startDate/progressUpdateFrequencyDays, chưa tới ngày bắt đầu, đã nghiệm
// thu xong DA_NGHIEM_THU, có việc con, hoặc còn trong hạn). Bản sao server-side của
// computeOperationWorkItemProgressUpdateOverdueDays() ở public/js/module-vanhanh.js (LƯU Ý BẢO TRÌ, 2
// bản độc lập, phải sửa đồng thời).
function computeOperationWorkItemProgressUpdateOverdueDays(item, hasChildren) {
  if (hasChildren) return null;
  if (!item || item.status === 'DA_NGHIEM_THU') return null;
  const freq = Number(item.progressUpdateFrequencyDays);
  if (!Number.isFinite(freq) || freq <= 0) return null;
  const start = parseISODateOnly(item.startDate);
  if (!start) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (start.getTime() > today.getTime()) return null; // chưa tới ngày bắt đầu
  // Lần cập nhật tiến độ gần nhất trong history (action STATUS_*) — chưa có lần nào thì lấy startDate
  // làm mốc gốc (đúng yêu cầu "chưa từng cập nhật thì cũng tính hạn từ ngày bắt đầu").
  let lastUpdate = null;
  for (const h of (item.history || [])) {
    if (!h || typeof h.action !== 'string' || !h.action.startsWith('STATUS_') || !h.time) continue;
    const t = parseVNDateTime(h.time);
    if (t && (!lastUpdate || t.getTime() > lastUpdate.getTime())) lastUpdate = t;
  }
  const baseline = lastUpdate ? new Date(lastUpdate.getFullYear(), lastUpdate.getMonth(), lastUpdate.getDate()) : start;
  const elapsedDays = Math.floor((today.getTime() - baseline.getTime()) / 86400000);
  return elapsedDays >= freq ? elapsedDays : null;
}

// VHST-6: trạng thái "quá hạn hoàn thành" (khác HẲN computeOperationWorkItemProgressUpdateOverdueDays()
// ngay trên — đó là quá hạn CẬP NHẬT TIẾN ĐỘ theo tần suất, còn đây là quá hạn HOÀN THÀNH theo field
// deadline đã có sẵn trên MỌI công việc, cả gốc/con/lá/có-con, xem createOperationWorkItem()/
// editOperationWorkItem() — 2 khái niệm ĐỘC LẬP, 1 công việc có thể dính CẢ HAI cảnh báo cùng lúc, không
// gộp chung). Yêu cầu người dùng: báo cáo phải TÁCH RIÊNG "quá hạn nhưng chưa bắt đầu" khỏi "quá hạn
// nhưng chưa kết thúc" (trước đây gộp chung 1 trạng thái LATE ở renderOperationStoreReport() — xem
// public/js/module-vanhanh.js). Hàm dùng CHUNG cho báo cáo (thống kê số lượng theo 4 trạng thái) LẪN 2
// màn danh sách sống (Quản Lý Công Việc/Quản Lý Nghiệm Thu, badge từng dòng) — ĐÚNG 1 nguồn sự thật, xem
// bản sao client-side computeOperationWorkItemDeadlineStatus() ở module-vanhanh.js (LƯU Ý BẢO TRÌ, 2 bản
// độc lập, phải sửa đồng thời).
// Trả về 1 trong 4: 'HOAN_THANH' (đã DA_NGHIEM_THU — KHÔNG bao giờ tính quá hạn dù deadline đã qua, đúng
// yêu cầu "hoàn thành thì không còn cảnh báo"), 'QUA_HAN_CHUA_BAT_DAU' (deadline đã qua, status vẫn
// CHUA_BAT_DAU), 'QUA_HAN_CHUA_XONG' (deadline đã qua, status DANG_THUC_HIEN hoặc DANG_NGHIEM_THU — đã
// bắt đầu/đã nộp nghiệm thu nhưng CHƯA nghiệm thu xong), 'DUNG_TIEN_DO' (còn lại: chưa tới hạn, hoặc
// KHÔNG đặt deadline — không đặt hạn thì không có gì để so sánh, không bao giờ gắn cờ quá hạn).
function computeOperationWorkItemDeadlineStatus(item) {
  if (!item) return 'DUNG_TIEN_DO';
  if (item.status === 'DA_NGHIEM_THU') return 'HOAN_THANH';
  const deadline = parseISODateOnly(item.deadline);
  if (!deadline) return 'DUNG_TIEN_DO';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (deadline.getTime() >= today.getTime()) return 'DUNG_TIEN_DO'; // hạn hôm nay hoặc còn ở tương lai -> chưa tính quá hạn
  return item.status === 'CHUA_BAT_DAU' ? 'QUA_HAN_CHUA_BAT_DAU' : 'QUA_HAN_CHUA_XONG';
}

// sourceRecord = hồ sơ operationStoreOpenings/operationRepairs đã đọc sẵn (route tự tra trước khi gọi)
// — dự toán PHẢI đã duyệt xong mới cho tạo cây Thực hiện, khớp đúng yêu cầu nghiệp vụ "sau khi giai
// đoạn lập dự toán hoàn thành thì giai đoạn thực hiện mới mở khoá".
// periodsForSource = TOÀN BỘ operationExecutionPeriods đúng sourceType/sourceId này (route tự lọc sẵn
// trước khi gọi, giống siblingsAndDescendants) — dùng để validate periodId công việc GỐC.
// users = TOÀN BỘ tài khoản hệ thống (route tự truyền sẵn, req.allUsers) — dùng để resolve assignedTo[].
// sourceType = 'OPERATION_STORE_OPENING' | 'OPERATION_REPAIR' (route đã biết sẵn từ payload đã validate)
// — dùng cho assertCanManageOperationRecord() VÀ gán thẳng lên work item mới (thay cho đọc lại
// sourceRecord.__workItemSourceType — field tạm ĐÃ BỎ, tránh gắn field nội bộ lên sourceRecord).
function createOperationWorkItem(user, payload, sourceRecord, siblingsAndDescendants, periodsForSource, users, sourceType, formTemplates) {
  assertCanManageOperationRecord(user, sourceRecord, sourceType, 'Bạn không có quyền tạo công việc Thực hiện cho hồ sơ này');
  assertOperationRecordNotCancelled(sourceRecord);
  if (sourceRecord.estimateStatus !== 'APPROVED') {
    throw new HttpError(409, 'Dự toán của hồ sơ này chưa được phê duyệt xong, chưa thể tạo công việc Thực hiện');
  }
  if (sourceRecord.useConfirmStatus === 'CONFIRMED') {
    throw new HttpError(409, 'Hồ sơ đã được xác nhận đưa vào sử dụng, không thể tạo thêm công việc mới');
  }
  const title = String(payload?.title || '').trim();
  if (!title) throw new HttpError(400, 'Vui lòng nhập tên công việc');
  let parentWorkItemId = null;
  let periodId = null, periodName = null;
  if (payload?.parentWorkItemId != null && payload.parentWorkItemId !== '') {
    parentWorkItemId = Number(payload.parentWorkItemId);
    const parent = (siblingsAndDescendants || []).find(w => w.id === parentWorkItemId);
    if (!parent) throw new HttpError(400, 'Không tìm thấy công việc cha trong hồ sơ này');
    if (parent.status === 'DA_NGHIEM_THU') {
      throw new HttpError(409, 'Công việc cha đã nghiệm thu xong, không thể thêm việc con mới');
    }
    // Việc CON luôn kế thừa ĐÚNG kỳ của cha — KHÔNG tin periodId payload gửi lên (đúng nguyên tắc
    // "không tin dữ liệu client" áp dụng toàn bộ file này), cả cây con luôn cùng 1 kỳ với gốc.
    periodId = parent.periodId; periodName = parent.periodName;
  } else {
    // Công việc GỐC: Kỳ Thực Hiện giờ đây KHÔNG BẮT BUỘC — không gửi (rỗng/null) thì tạo với
    // periodId/periodName = null. NẾU có gửi thì vẫn giữ nguyên luật cũ: phải khớp ĐÚNG 1 Kỳ Thực Hiện
    // của hồ sơ này VÀ kỳ đó đã "Bắt Đầu" (DANG_THUC_HIEN) — kỳ "Chưa bắt đầu" (CHUA_BAT_DAU) không
    // được dùng để tạo công việc.
    if (payload?.periodId != null && payload.periodId !== '') {
      const pid = Number(payload.periodId);
      if (!Number.isFinite(pid)) throw new HttpError(400, 'Kỳ Thực Hiện không hợp lệ');
      const period = (periodsForSource || []).find(p => p.id === pid);
      if (!period) throw new HttpError(404, 'Không tìm thấy Kỳ Thực Hiện này trong hồ sơ');
      if (period.status !== 'DANG_THUC_HIEN') {
        throw new HttpError(409, 'Kỳ Thực Hiện này chưa bắt đầu, chưa thể tạo công việc gốc');
      }
      periodId = period.id; periodName = period.name;
    }
  }
  const { usernames: assignedTo, names: assignedToName } = resolveOperationAssignedTo(payload?.assignedTo, users);
  const { acceptanceMode, acceptanceDelayDays } = resolveOperationAcceptanceConfig(payload);
  const acceptorUser = resolveOperationAcceptorUsername(payload?.acceptorUsername, users);
  assertAcceptorNotAssignee(acceptorUser?.username, assignedTo);
  // Ngày bắt đầu + Tần suất cập nhật tiến độ — CHỈ việc LÁ, luôn gọi hasChildren=false vì công việc VỪA
  // tạo chưa thể có con nào (xem resolveOperationWorkItemScheduleFields() ở trên).
  const { startDate, progressUpdateFrequencyDays } = resolveOperationWorkItemScheduleFields(payload, false, payload?.deadline || '');
  // VHST-5: "🔗 Liên kết" — CHỈ việc LÁ (cùng lý do hasChildren=false luôn đúng lúc TẠO MỚI ở trên).
  // selfId=null (item chưa có id) — xem chú thích đầy đủ ở resolveOperationWorkItemDependencyIds().
  const dependsOnWorkItemIds = resolveOperationWorkItemDependencyIds(payload, false, siblingsAndDescendants, null);
  validateRequiredCustomData(payload?.customData, formTemplates, 'OPERATION_WORK_ITEM');
  return {
    id: Date.now(),
    parentWorkItemId,
    periodId, periodName,
    title,
    description: String(payload?.description || '').trim(),
    startDate, progressUpdateFrequencyDays,
    dependsOnWorkItemIds,
    // Mảng NHIỀU người phụ trách (Mục E, trước đây 1 string|null) — assignedToName lưu-cứng-lúc-ghi
    // (snapshot tên hiển thị, không derive lúc render), cùng thứ tự với assignedTo.
    assignedTo, assignedToName,
    // Người nghiệm thu CHỈ ĐỊNH riêng cho việc này (khác acceptedBy — chỉ ghi SAU khi đã nghiệm thu
    // xong). Để trống = chỉ "toàn quyền" (operationAcceptanceManage/admin) nghiệm thu được, giữ đúng
    // hành vi cũ cho việc không chỉ định — xem acceptOperationWorkItem(). Vẫn single-select, không nằm
    // trong phạm vi Mục E. Đối chiếu users thật qua resolveOperationAcceptorUsername() (thay vì
    // String() thẳng payload như trước) — throw 400 nếu gửi username không khớp tài khoản active nào.
    acceptorUsername: acceptorUser ? acceptorUser.username : null,
    acceptorName: acceptorUser ? acceptorUser.name : null,
    deadline: payload?.deadline || '',
    acceptanceMode, acceptanceDelayDays, completedAt: null,
    status: 'CHUA_BAT_DAU',
    acceptedBy: null, acceptedByName: null, acceptanceNote: null,
    history: [{ action: 'CREATED', by: user.username, byName: user.name, time: nowVN() }],
    createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
    sourceType, sourceCode: sourceRecord.code,
    customData: payload?.customData && typeof payload.customData === 'object' ? payload.customData : {},
    // C2 (11/2026, yêu cầu QA "thêm Giá trị hợp đồng + tệp đính kèm, để người phụ trách điền") —
    // contractValue CÓ THỂ gửi sẵn lúc tạo (form nhập tay/import Excel đều tuỳ chọn, mặc định 0 nếu
    // không gửi/không hợp lệ — KHÔNG throw lỗi ở bước tạo vì field này chủ yếu điền SAU qua
    // updateOperationWorkItemContract(), không phải điều kiện bắt buộc lúc tạo). contractAttachments
    // CHƯA hỗ trợ gửi lúc tạo (tải file cần làm SAU khi có id, qua đúng action riêng) — luôn rỗng lúc
    // tạo, không đọc từ payload ở đây.
    contractValue: (() => { const n = Number(payload?.contractValue); return Number.isFinite(n) && n >= 0 ? n : 0; })(),
    contractAttachments: [],
    // contractors[] — nhiều nhà thầu (11/2026, xem updateOperationWorkItemContract()) — luôn rỗng lúc
    // tạo, điền SAU qua modal "💰" giống contractValue/contractAttachments ở trên.
    contractors: []
  };
}

// buildAutoWorkItemsFromEstimate() — TỰ ĐỘNG TẠO Công Việc (Thực hiện) từ Danh Mục Đầu Tư (MỚI, 11/2026,
// theo yêu cầu người dùng: "người được gán trong danh mục đầu tư sẽ tự động tạo ở mục việc gốc và việc
// con trong thực hiện (nếu trong danh mục đầu tư có công việc gốc và công việc con)... mặc định gán
// người đó là nghiệm thu luôn"). Đây là ĐẢO NGƯỢC có chủ đích quyết định thiết kế trước (xem chú thích
// đầy đủ ngay trước 2 route estimate/submit ở routes/records.js) — đã xác nhận với người dùng (qua
// AskUserQuestion) cách xử lý đúng 2 rủi ro quyết định cũ từng nêu:
//   (1) "công việc ma" cho hồ sơ CŨ: hàm này chỉ được gọi SAU MỖI LẦN LƯU/SỬA Danh mục đầu tư thành công
//       (route gọi ngay sau submitOperationEstimate()) — hồ sơ cũ không ai đụng tới thì KHÔNG BAO GIỜ tự
//       nhiên sinh việc; chỉ áp dụng "từ nay trở đi" đúng nghĩa đen (gắn liền với hành động lưu thật).
//   (2) khác biệt mức độ chi tiết: CHỈ tạo tự động ĐÚNG 1 lần cho mỗi hạng mục (idempotent qua
//       estimateItemId) — sau khi tạo, Công Việc đó ĐỘC LẬP hoàn toàn với Danh Mục Đầu Tư (sửa/xoá hạng
//       mục sau đó KHÔNG đụng gì tới Công Việc đã tạo, admin tự tay chỉnh ở Thực Hiện nếu cần — đã xác
//       nhận người dùng). Admin vẫn tự thêm/xoá Công Việc tay như trước cho các trường hợp không map 1-1.
//
// validItems = item.estimateItems VỪA ĐƯỢC submitOperationEstimate() ghi xong (đã resolve đầy đủ
// assignedToUsernames/assignedToNames, parentId 2 cấp). existingWorkItems = TOÀN BỘ work item ĐÃ CÓ của
// ĐÚNG hồ sơ này (route tự tải qua getWorkItemsBySource(sourceType, sourceId) TRƯỚC khi gọi hàm này) —
// dùng để biết hạng mục nào ĐÃ có Công Việc liên kết (estimateItemId), tránh tạo trùng khi lưu lại nhiều
// lần. Trả về MẢNG THUẦN (chưa insert DB) — route tự insertWorkItem() từng phần tử theo đúng thứ tự (Công
// Việc Gốc PHẢI insert trước Công Việc Con tương ứng vì con cần parentWorkItemId = id thật của gốc).
//
// CHỈ danh mục LỚN (parentId rỗng) có assignedToUsernames[] mới sinh Công Việc Gốc — danh mục lớn KHÔNG
// gán ai thì bỏ qua (không có người phụ trách thì không biết giao việc/nghiệm thu cho ai, admin tự thêm
// tay nếu cần). Danh mục CON (nếu có) của 1 danh mục lớn ĐÃ sinh Công Việc Gốc (dù gốc đó vừa tạo lúc này
// hay đã tồn tại từ lần lưu trước) sẽ sinh Công Việc Con tương ứng, KẾ THỪA cùng người phụ trách/nghiệm
// thu như gốc (danh mục con không có assignedToUsernames riêng — xem chú thích submitOperationEstimate()).
// Danh mục lớn có assignedToUsernames nhưng record ĐÃ sinh Công Việc Gốc từ trước (estimateItemId trùng)
// thì bỏ qua gốc, nhưng VẪN xét con mới thêm của nó (con mới chưa có estimateItemId tương ứng) — cho phép
// "thêm 1 danh mục con mới vào 1 danh mục lớn đã có Công Việc Gốc từ trước" vẫn tự sinh đúng Công Việc Con
// mới, không cần gốc cũng phải mới tạo trong CÙNG lần lưu này.
// touchedItemIds (BẮT BUỘC, Set id các hạng mục THỰC SỰ vừa thêm/sửa trong CHÍNH LẦN lưu này — xem khối
// tính ở cuối submitOperationEstimate()): CHỈ sinh Công Việc Gốc MỚI cho 1 danh mục lớn CHƯA từng liên kết
// (!linkedEstimateItemIds.has(top.id)) nếu nó NẰM trong touchedItemIds — danh mục lớn khác trong CÙNG hồ
// sơ đã có assignedToUsernames từ trước (hồ sơ cũ, trước tính năng này) nhưng KHÔNG được đụng tới trong
// lần lưu này thì BỎ QUA, không tự nhiên sinh Công Việc "ma" (phát hiện qua rà soát chéo nhiều agent,
// 11/2026 — xem chú thích đầy đủ ở submitOperationEstimate()). Danh mục lớn ĐÃ liên kết từ trước thì
// KHÔNG bị ràng buộc này (hành vi giữ nguyên như cũ — vẫn cho thêm Công Việc Con mới dù lần lưu này không
// đụng tới chính danh mục lớn, vì gốc đã tồn tại từ 1 lần lưu TRƯỚC đó đã qua đúng cổng kiểm này rồi).
// CỐ Ý bỏ qua hoàn toàn nếu sourceRecord.useConfirmStatus === 'CONFIRMED' (route tự kiểm trước khi gọi) —
// hồ sơ đã chốt đưa vào sử dụng thì không còn giai đoạn Thực hiện nào để tạo thêm việc mới nữa
// (createOperationWorkItem() cũng chặn y hệt lúc tạo tay, xem chú thích ở đó).
function buildAutoWorkItemsFromEstimate(user, sourceRecord, sourceType, validItems, existingWorkItems, touchedItemIds) {
  const linkedEstimateItemIds = new Set((existingWorkItems || []).map(w => w.estimateItemId).filter(Boolean));
  const touched = touchedItemIds || new Set();
  const toCreate = [];
  let nextId = Date.now();
  const genId = () => nextId++;
  const topItems = (validItems || []).filter(it => it.parentId == null && Array.isArray(it.assignedToUsernames) && it.assignedToUsernames.length);
  for (const top of topItems) {
    const alreadyLinked = linkedEstimateItemIds.has(top.id);
    if (!alreadyLinked && !touched.has(top.id)) continue; // chưa liên kết & không phải hạng mục vừa sửa/thêm lần này -> bỏ qua
    let rootWorkItem = null;
    if (!alreadyLinked) {
      rootWorkItem = {
        id: genId(), parentWorkItemId: null, periodId: null, periodName: null,
        title: top.content, description: top.description || '',
        startDate: null, progressUpdateFrequencyDays: null, dependsOnWorkItemIds: [],
        assignedTo: [...top.assignedToUsernames], assignedToName: [...(top.assignedToNames || [])],
        acceptorUsername: null, acceptorName: null, // v33.42: người làm không tự nghiệm thu, người quản lý hồ sơ nghiệm thu
        deadline: '', acceptanceMode: 'IMMEDIATE', acceptanceDelayDays: null, completedAt: null,
        status: 'CHUA_BAT_DAU', acceptedBy: null, acceptedByName: null, acceptanceNote: null,
        history: [{ action: 'AUTO_CREATED_FROM_ESTIMATE', by: user.username, byName: user.name, time: nowVN() }],
        createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
        sourceType, sourceCode: sourceRecord.code, customData: {},
        contractValue: 0, contractAttachments: [], contractors: [],
        estimateItemId: top.id
      };
      toCreate.push(rootWorkItem);
    } else {
      // Gốc đã có từ trước — tra lại trong existingWorkItems (không phải toCreate) để con mới có đúng
      // parentWorkItemId thật đã tồn tại trong CSDL.
      rootWorkItem = (existingWorkItems || []).find(w => w.estimateItemId === top.id) || null;
    }
    if (!rootWorkItem) continue; // không thể xảy ra (linkedEstimateItemIds suy ra đúng từ existingWorkItems) — phòng thủ
    const children = (validItems || []).filter(c => c.parentId === top.id);
    for (const child of children) {
      if (linkedEstimateItemIds.has(child.id)) continue;
      toCreate.push({
        id: genId(), parentWorkItemId: rootWorkItem.id, periodId: rootWorkItem.periodId, periodName: rootWorkItem.periodName,
        title: child.content, description: child.description || '',
        startDate: null, progressUpdateFrequencyDays: null, dependsOnWorkItemIds: [],
        assignedTo: [...top.assignedToUsernames], assignedToName: [...(top.assignedToNames || [])],
        acceptorUsername: null, acceptorName: null, // v33.42: người làm không tự nghiệm thu, người quản lý hồ sơ nghiệm thu
        deadline: '', acceptanceMode: 'IMMEDIATE', acceptanceDelayDays: null, completedAt: null,
        status: 'CHUA_BAT_DAU', acceptedBy: null, acceptedByName: null, acceptanceNote: null,
        history: [{ action: 'AUTO_CREATED_FROM_ESTIMATE', by: user.username, byName: user.name, time: nowVN() }],
        createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
        sourceType, sourceCode: sourceRecord.code, customData: {},
        contractValue: 0, contractAttachments: [], contractors: [],
        estimateItemId: child.id
      });
    }
  }
  return toCreate;
}

// children = TOÀN BỘ work item khác thuộc cùng hồ sơ (đã lọc parentWorkItemId === item.id ở route).
// Chỉ công việc LÁ (không có con) mới cho cập nhật trực tiếp — công việc có con phải hoàn thành hết
// con mới tự cập nhật (xem syncParentWorkItemStatus), đúng yêu cầu nghiệp vụ.
// note (tuỳ chọn) — Correction 3 (đợt sửa theo phản hồi người dùng): modal "Cập Nhật Tiến Độ" của công
// việc Vận Hành giờ mirror UI/UX modal #taskProgressModal của module Công Việc công ty (progressNote) —
// ghi lại ngay trong history entry, KHÔNG có field riêng trên item (chỉ để lưu vết, không ảnh hưởng logic).
// sourceRecord (route tự tra theo item.sourceType/sourceId trước khi gọi) — CHỈ dùng cho override "toàn
// quyền quản lý hồ sơ" (canManageOperationRecord(), nay thay cho admin/operationExecutionManage cũ) —
// KHÔNG đổi cơ chế assignedTo[] chính (isOwner) theo đúng yêu cầu "GIỮ NGUYÊN người thực hiện/nghiệm
// thu chỉ thao tác đúng việc được giao", chỉ đổi flag nào thoả override.
// itemsForSource (VHST-5, route tự truyền — TOÀN BỘ work item cùng sourceType/sourceId, giống
// siblingsAndDescendants) — dùng để tra trạng thái từng công việc trong dependsOnWorkItemIds[] lúc cổng
// chặn "🔗 Liên kết" (xem khối kiểm tra ngay dưới allowedNext).
function updateOperationWorkItemProgress(user, item, children, newStatus, note, sourceRecord, itemsForSource) {
  // Toàn quyền quản lý hồ sơ (admin/operationRecordManageAll/creator+operationStoreOpenCreate|
  // operationRepairCreate) xử lý được mọi việc; ngoài ra CHỈ đúng người phụ trách (item.assignedTo[],
  // Mục E — nay có thể NHIỀU người) mới cập nhật được việc của chính mình — trước đây field này chỉ
  // mang tính hiển thị, không chặn quyền.
  const isOwner = isWorkItemAssignee(item, user.username);
  if (!canManageOperationRecord(user, sourceRecord, item.sourceType) && !isOwner) {
    throw new HttpError(403, 'Bạn không có quyền cập nhật công việc này');
  }
  assertOperationRecordNotCancelled(sourceRecord);
  if (children.length) {
    throw new HttpError(409, 'Công việc này có việc con — chỉ cập nhật được ở các việc con, việc cha tự cập nhật theo');
  }
  if (item.status === 'DA_NGHIEM_THU') {
    throw new HttpError(409, 'Công việc đã nghiệm thu xong, không thể sửa lại');
  }
  // Mirror ĐÚNG TASK_STATUS_TRANSITIONS (module Công Việc, xem updateTaskStatusAction()): DANG_THUC_HIEN
  // được PHÉP tự lặp lại chính nó — "cập nhật tiến độ" (chỉ ghi thêm 1 dòng history + ghi chú, KHÔNG đổi
  // status) không còn bắt ép phải chọn luôn DANG_NGHIEM_THU mới lưu được, đúng yêu cầu "cập nhật liên
  // tục cho đến khi hoàn thành thì mới đổi trạng thái" giống module Công Việc. CHUA_BAT_DAU KHÔNG tự lặp
  // (giống TODO của Task — chưa bắt đầu thì chưa có gì để ghi tiến độ).
  const allowedNext = {
    CHUA_BAT_DAU: ['DANG_THUC_HIEN'],
    DANG_THUC_HIEN: ['DANG_THUC_HIEN', 'DANG_NGHIEM_THU']
  };
  if (!(allowedNext[item.status] || []).includes(newStatus)) {
    throw new HttpError(409, `Không thể chuyển trạng thái từ "${item.status}" sang "${newStatus}"`);
  }
  // VHST-5: "🔗 Liên kết" — công việc có dependsOnWorkItemIds[] (công việc CẦN liên kết đến, tức "công
  // việc liên kết" trong yêu cầu người dùng: "khi công việc liên kết đến các công việc khác kết thúc thì
  // các công việc khác mới có thể bắt đầu") CHƯA thể chuyển CHUA_BAT_DAU -> DANG_THUC_HIEN nếu còn BẤT KỲ
  // công việc nào trong danh sách liên kết chưa DA_NGHIEM_THU. CHỈ chặn đúng bước "bắt đầu" (CHUA_BAT_DAU
  // -> DANG_THUC_HIEN) — lần lặp lại DANG_THUC_HIEN (cập nhật ghi chú tiến độ)/chuyển DANG_NGHIEM_THU
  // KHÔNG cần soi lại (đã qua được "bắt đầu" 1 lần rồi thì không cần chặn lần nữa dù liên kết đổi sau đó —
  // không nằm trong yêu cầu, giữ scope tối thiểu đúng câu "chưa kết thúc thì không thể bắt đầu"). Id liên
  // kết KHÔNG còn tồn tại (đã bị xoá — lẽ ra đã được dọn ở deleteOperationWorkItem() route, xem
  // cleanupOperationWorkItemDependenciesOnDelete() routes/records.js, còn sót lại là trường hợp hiếm) tự
  // bỏ qua (không chặn) thay vì coi là "chưa xong" — an toàn hơn là khoá cứng vĩnh viễn vì 1 tham chiếu
  // đã chết.
  if (newStatus === 'DANG_THUC_HIEN' && item.status === 'CHUA_BAT_DAU' && Array.isArray(item.dependsOnWorkItemIds) && item.dependsOnWorkItemIds.length) {
    const byId = new Map((itemsForSource || []).map(w => [w.id, w]));
    const blocking = item.dependsOnWorkItemIds.map(id => byId.get(id)).filter(dep => dep && dep.status !== 'DA_NGHIEM_THU');
    if (blocking.length) {
      const names = blocking.map(d => d.title).join(', ');
      throw new HttpError(400, `Chưa thể bắt đầu công việc này — đang chờ hoàn thành nghiệm thu công việc liên kết: ${names}`);
    }
  }
  item.status = newStatus;
  // Mục D: mốc để tính "Dự Kiến Nghiệm Thu" (completedAt, IMMEDIATE thì đúng ngày này; DELAYED thì +
  // acceptanceDelayDays, tính ở CLIENT — xem computeOperationWorkItemExpectedAcceptanceDate() ở
  // public/index.html) — CHỈ để nhắc, không tự động chuyển trạng thái/không cron job.
  if (newStatus === 'DANG_NGHIEM_THU') item.completedAt = nowVN();
  rememberWorkItemDoers(item);
  item.history = item.history || [];
  const noteText = String(note || '').trim();
  item.history.push({ action: `STATUS_${newStatus}`, by: user.username, byName: user.name, time: nowVN(), ...(noteText ? { note: noteText } : {}) });
  return item;
}

// action: 'ACCEPT' (Nghiệm thu — đổi trạng thái) | 'REQUEST_INFO' (Bổ sung — chỉ ghi lý do, KHÔNG đổi
// trạng thái, đúng yêu cầu "ấn bổ sung thì công việc vẫn ở trạng thái đang nghiệm thu").
// sourceRecord (route tự tra theo item.sourceType/sourceId trước khi gọi) — CHỈ dùng cho override "toàn
// quyền quản lý hồ sơ" (canManageOperationRecord(), nay thay cho admin/operationAcceptanceManage cũ) —
// KHÔNG đổi cơ chế acceptorUsername chính (isOwner), chỉ đổi flag nào thoả override.
function acceptOperationWorkItem(user, item, children, { action, reason }, sourceRecord) {
  // Toàn quyền quản lý hồ sơ nghiệm thu được mọi việc; ngoài ra CHỈ đúng người được CHỈ ĐỊNH nghiệm thu
  // (item.acceptorUsername) mới nghiệm thu/bổ sung được việc đó. Việc chưa chỉ định người nghiệm thu
  // (acceptorUsername null) chỉ toàn quyền mới xử lý được.
  const isOwner = !!(user.username && item.acceptorUsername && user.username === item.acceptorUsername);
  if (!canManageOperationRecord(user, sourceRecord, item.sourceType) && !isOwner) {
    throw new HttpError(403, 'Bạn không có quyền nghiệm thu công việc này');
  }
  assertOperationRecordNotCancelled(sourceRecord);
  // Việc có con (không phải lá) không được nghiệm thu trực tiếp bằng tay — chỉ tự động cập nhật khi
  // TẤT CẢ con đã DA_NGHIEM_THU (xem computeParentWorkItemStatus/syncOperationWorkItemAncestors), mirror
  // đúng chặn của updateOperationWorkItemProgress() ở trên cho cùng bất biến "chỉ việc lá cập nhật tay".
  if (children && children.length) {
    throw new HttpError(409, 'Công việc này có việc con — chỉ cập nhật được ở các việc con, việc cha tự cập nhật theo');
  }
  if (item.status !== 'DANG_NGHIEM_THU') {
    throw new HttpError(409, 'Chỉ nghiệm thu/bổ sung được công việc đang ở trạng thái "Đang nghiệm thu"');
  }
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do');
  // Đợt sửa theo phản hồi người dùng (đã xác nhận "logic đang là thế" là ĐÚNG, không đổi): acceptanceMode
  // IMMEDIATE/DELAYED (Mục D) CHỈ đổi mốc "Dự Kiến Nghiệm Thu" hiển thị + badge "Quá hạn" mang tính NHẮC
  // (xem computeOperationWorkItemExpectedAcceptanceDate() + chú thích ở resolveOperationAcceptanceConfig()
  // phía trên) — CỐ Ý KHÔNG khoá nút Nghiệm Thu chờ hết N ngày mới cho bấm (không cron job, không tự
  // động), người nghiệm thu vẫn chủ động bấm được ngay khi việc chuyển DANG_NGHIEM_THU bất kể mode nào.
  item.history = item.history || [];
  if (action === 'ACCEPT') {
    // v33.42: người làm không tự nghiệm thu việc của mình, kể cả khi được chỉ định hoặc là người quản lý hồ sơ.
    if (isWorkItemDoer(item, user.username)) {
      throw new HttpError(403, 'Bạn là người thực hiện công việc này nên không tự nghiệm thu được. Người quản lý hồ sơ bấm "✏️ Sửa" công việc để chọn Người Nghiệm Thu khác');
    }
    item.status = 'DA_NGHIEM_THU';
    item.acceptedBy = user.username;
    item.acceptedByName = user.name;
    item.acceptanceNote = reason;
    item.history.push({ action: 'ACCEPTED', by: user.username, byName: user.name, time: nowVN(), note: reason });
  } else if (action === 'REQUEST_INFO') {
    item.history.push({ action: 'REQUEST_INFO', by: user.username, byName: user.name, time: nowVN(), note: reason });
  } else {
    throw new HttpError(400, `Hành động không hợp lệ: ${action}`);
  }
  return item;
}

// Tính lại trạng thái 1 công việc CHA dựa trên các con TRỰC TIẾP (children đã đọc sẵn) — không tự đệ
// quy lên tiếp ở đây, route gọi lặp lại hàm này cho từng cấp cha lên tới gốc (xem routes/records.js).
// 3 mốc cascade (đợt sửa theo phản hồi người dùng — "cv con hoàn thành sẽ tự động hoàn thành cv cha,
// cv con nghiệm thu xong hết sẽ hoàn thành nghiệm thu cv cha"):
//   - TẤT CẢ con đã DA_NGHIEM_THU (nghiệm thu xong)      -> cha DA_NGHIEM_THU luôn (bỏ qua bước nghiệm
//     thu RIÊNG cho cha — coi như đã nghiệm thu xong ở cấp lá, không cần ai bấm Nghiệm Thu cho cha).
//   - TẤT CẢ con đã "hoàn thành" (DANG_NGHIEM_THU hoặc DA_NGHIEM_THU, tức đã nộp nghiệm thu trở lên,
//     nhưng CHƯA đủ tất cả DA_NGHIEM_THU ở trên) -> cha tự chuyển DANG_NGHIEM_THU ("hoàn thành" cha) —
//     TRƯỚC ĐÂY bước trung gian này bị bỏ qua (cha nhảy thẳng DANG_THUC_HIEN -> DA_NGHIEM_THU), khiến cha
//     không bao giờ hiển thị "Đang nghiệm thu" dù mọi việc con đã hoàn thành xong phần thi công.
//   - Có ít nhất 1 con đã bắt đầu (khác CHUA_BAT_DAU) nhưng chưa đủ điều kiện 2 mốc trên -> DANG_THUC_HIEN.
//   - Còn lại (không con nào bắt đầu, hoặc không có con) -> CHUA_BAT_DAU.
function computeParentWorkItemStatus(children) {
  if (!children.length) return 'CHUA_BAT_DAU';
  if (children.every(c => c.status === 'DA_NGHIEM_THU')) return 'DA_NGHIEM_THU';
  if (children.every(c => c.status === 'DA_NGHIEM_THU' || c.status === 'DANG_NGHIEM_THU')) return 'DANG_NGHIEM_THU';
  if (children.some(c => c.status !== 'CHUA_BAT_DAU')) return 'DANG_THUC_HIEN';
  return 'CHUA_BAT_DAU';
}

// Ngày dự kiến nghiệm thu 1 công việc — bản sao server-side của computeOperationWorkItemExpectedAcceptanceDate()
// ở public/index.html (LƯU Ý BẢO TRÌ, 2 bản độc lập, phải sửa đồng thời). null nếu chưa completedAt.
// = completedAt nếu IMMEDIATE; = completedAt + acceptanceDelayDays ngày nếu DELAYED.
function computeOperationWorkItemExpectedAcceptanceDate(item) {
  if (!item?.completedAt) return null;
  const base = parseVNDateTime(item.completedAt);
  if (!base) return null;
  if (item.acceptanceMode === 'DELAYED' && Number(item.acceptanceDelayDays) > 0) {
    base.setDate(base.getDate() + Number(item.acceptanceDelayDays));
  }
  return base;
}

// Bắt Đầu Kỳ Thực Hiện — CHUA_BAT_DAU -> DANG_THUC_HIEN. Chỉ sau khi bắt đầu, kỳ mới được chọn để tạo
// công việc GỐC (xem createOperationWorkItem() bên dưới) — đúng yêu cầu "kỳ chưa bắt đầu thì chưa lấy
// để tạo công việc được". Không có trạng thái đóng/kết thúc (không nằm trong yêu cầu, giữ scope tối thiểu).
// sourceRecord (route tự tra theo period.sourceType/sourceId trước khi gọi) — dùng cho
// assertCanManageOperationRecord(), period.sourceType tự làm sourceType (đã lưu sẵn lúc tạo Kỳ).
function startOperationExecutionPeriod(user, period, sourceRecord) {
  assertCanManageOperationRecord(user, sourceRecord, period.sourceType, 'Bạn không có quyền bắt đầu Kỳ Thực Hiện của hồ sơ này');
  assertOperationRecordNotCancelled(sourceRecord);
  if (period.status !== 'CHUA_BAT_DAU') {
    throw new HttpError(409, 'Kỳ Thực Hiện này đã được bắt đầu trước đó');
  }
  period.status = 'DANG_THUC_HIEN';
  period.startedBy = user.username;
  period.startedByName = user.name;
  period.startedAt = nowVN();
  return period;
}

// sourceRecord (route tự tra theo item.sourceType/sourceId trước khi gọi) — dùng cho
// assertCanManageOperationRecord(), item.sourceType tự làm sourceType.
// descendants (route tự lọc all.filter(w => descendantIds.includes(w.id)) trước khi gọi).
// C3 (11/2026, yêu cầu QA "có chức năng xóa đối với Tên công việc có trạng thái Chưa bắt đầu") — SIẾT
// LẠI điều kiện: TRƯỚC ĐÂY hàm này cho xoá ở MỌI trạng thái trừ DA_NGHIEM_THU (rộng hơn ý QA); nay CHỈ
// cho xoá khi chính item VÀ toàn bộ công việc con trong nhánh đều đang "Chưa bắt đầu" (CHUA_BAT_DAU) —
// khớp đúng yêu cầu, đồng thời vẫn giữ nguyên bất biến cũ "không xoá công việc đã nghiệm thu" (nghiêm
// ngặt hơn, vì DANG_THUC_HIEN/DANG_NGHIEM_THU/DA_NGHIEM_THU giờ đều bị chặn, không riêng DA_NGHIEM_THU).
// AN TOÀN ĐỔI: route POST /operationWorkItems/:id/delete (routes/records.js) hiện CHƯA có bất kỳ nút
// bấm/luồng nào gọi tới (xác nhận lại bằng grep trước khi sửa) — siết điều kiện ở đây không ảnh hưởng
// bất kỳ hành vi đang chạy thật nào, chỉ ảnh hưởng tính năng MỚI đang thêm (nút "🗑️ Xoá" ở client).
function deleteOperationWorkItem(user, item, descendantIds, sourceRecord, descendants) {
  assertCanManageOperationRecord(user, sourceRecord, item.sourceType, 'Bạn không có quyền xoá công việc này');
  assertOperationRecordNotCancelled(sourceRecord);
  if (item.status !== 'CHUA_BAT_DAU') {
    throw new HttpError(409, 'Công việc đã bắt đầu/đã nghiệm thu, chỉ xoá được công việc còn ở trạng thái "Chưa bắt đầu"');
  }
  const blockedDescendant = (descendants || []).find(d => d.status !== 'CHUA_BAT_DAU');
  if (blockedDescendant) {
    throw new HttpError(409, 'Có công việc con trong nhánh đã bắt đầu/đã nghiệm thu, không thể xoá cả nhánh');
  }
  return [item.id, ...descendantIds];
}

// Sửa thông tin công việc — CHỈ "toàn quyền quản lý hồ sơ" (canManageOperationRecord()) mới sửa được
// (Mục 4 — RÚT GỌN: "Người Phụ Trách" personInCharge của hồ sơ gốc KHÔNG còn tự động có quyền sửa nữa,
// đúng yêu cầu người dùng "còn những người khác chỉ có quyền thực hiện thao tác" — field personInCharge
// vẫn giữ nguyên trên dữ liệu, chỉ còn ý nghĩa hiển thị/thông tin). KHÔNG mở cho người phụ trách/người
// nghiệm thu chỉ định CỦA CHÍNH CÔNG VIỆC (khác updateOperationWorkItemProgress/acceptOperationWorkItem,
// 2 khái niệm khác nhau). KHÔNG cho sửa periodId/parentWorkItemId/status/completedAt (completedAt chỉ
// server tự set lúc chuyển DANG_NGHIEM_THU, xem updateOperationWorkItemProgress()) — giữ toàn vẹn cây +
// kỳ đã lập lúc tạo, muốn đổi thì xoá tạo lại như hiện tại.
// sourceRecord = hồ sơ gốc đã đọc sẵn (route tự tra qua item.sourceType/sourceId trước khi gọi).
// users = TOÀN BỘ tài khoản hệ thống — dùng để resolve assignedTo[] (Mục E).
// hasChildren = route tự tính (đối chiếu parentWorkItemId của toàn bộ work item cùng nguồn với item.id)
// — dùng cho resolveOperationWorkItemScheduleFields() (Ngày bắt đầu/Tần suất cập nhật tiến độ, CHỈ việc
// LÁ, xem chú thích đầy đủ ở đó).
function editOperationWorkItem(user, item, payload, users, sourceRecord, hasChildren) {
  assertCanManageOperationRecord(user, sourceRecord, item.sourceType, 'Bạn không có quyền sửa công việc này');
  assertOperationRecordNotCancelled(sourceRecord);
  if (item.status === 'DA_NGHIEM_THU') {
    throw new HttpError(409, 'Công việc đã nghiệm thu xong, không thể sửa lại');
  }
  const title = String(payload?.title || '').trim();
  if (!title) throw new HttpError(400, 'Vui lòng nhập tên công việc');
  item.title = title;
  item.description = String(payload?.description || '').trim();
  const { usernames: assignedTo, names: assignedToName } = resolveOperationAssignedTo(payload?.assignedTo, users);
  if (item.status !== 'CHUA_BAT_DAU') rememberWorkItemDoers(item);
  item.assignedTo = assignedTo; item.assignedToName = assignedToName;
  // Đối chiếu users thật qua resolveOperationAcceptorUsername() (thay vì String() thẳng payload như
  // trước) — throw 400 nếu gửi username không khớp tài khoản active nào.
  let acceptorUser = resolveOperationAcceptorUsername(payload?.acceptorUsername, users);
  // Việc cũ tự gán người làm làm người nghiệm thu: form gửi lại y nguyên thì bỏ chỉ định, không chặn việc sửa tên hay hạn.
  if (acceptorUser && acceptorUser.username === item.acceptorUsername && isWorkItemDoer(item, acceptorUser.username)) acceptorUser = null;
  assertAcceptorNotAssignee(acceptorUser?.username, [...assignedTo, ...(item.doers || [])]);
  item.acceptorUsername = acceptorUser ? acceptorUser.username : null;
  item.acceptorName = acceptorUser ? acceptorUser.name : null;
  item.deadline = payload?.deadline || '';
  const { acceptanceMode, acceptanceDelayDays } = resolveOperationAcceptanceConfig(payload);
  item.acceptanceMode = acceptanceMode; item.acceptanceDelayDays = acceptanceDelayDays;
  const { startDate, progressUpdateFrequencyDays } = resolveOperationWorkItemScheduleFields(payload, hasChildren, item.deadline);
  item.startDate = startDate; item.progressUpdateFrequencyDays = progressUpdateFrequencyDays;
  item.history = item.history || [];
  item.history.push({ action: 'EDITED', by: user.username, byName: user.name, time: nowVN() });
  return item;
}

// C2 (11/2026, yêu cầu QA "Giá trị hợp đồng + tệp đính kèm, để người phụ trách điền") — route sub-
// endpoint RIÊNG (mirror /progress, /accept, /dependencies — mỗi route chỉ đổi đúng phần dữ liệu của
// thao tác đó), KHÔNG gộp vào editOperationWorkItem() (đó CHỈ mở cho "toàn quyền quản lý hồ sơ", còn
// giá trị hợp đồng là thông tin THỰC TẾ phát sinh trong lúc làm — đúng người phụ trách (assignedTo[])
// mới biết rõ nhất, mirror quyền updateOperationWorkItemProgress() ở trên). CỐ Ý KHÔNG chặn theo
// status/DA_NGHIEM_THU như editOperationWorkItem() — giá trị hợp đồng thật thường chỉ xác định ĐƯỢC
// sau khi công việc đã hoàn thành/nghiệm thu xong (quyết toán cuối), chặn sửa sau khi nghiệm thu sẽ
// khiến field này không bao giờ điền đúng được cho phần lớn trường hợp thực tế.
// ĐỔI THIẾT KẾ (11/2026, phản hồi người dùng kèm ảnh demo — "khi người ta nhập giá trị thực tế hợp đồng
// ấy thì người ta phải thuê nhiều nhà thầu... có thể tạo ra nhiều nhà cung cấp để tôi nhập các giá trị
// khác nhau được không?"): 1 công việc có thể do NHIỀU nhà thầu cùng thực hiện, mỗi nhà thầu 1 giá trị
// hợp đồng + bộ tệp đính kèm RIÊNG — thay vì chỉ 1 ô "Giá Trị Hợp Đồng" + 1 danh sách tệp DÙNG CHUNG như
// trước. item.contractors[] = [{name, value, attachments[]}] là nguồn dữ liệu THẬT từ nay; item.contractValue
// (TỔNG mọi nhà thầu) + item.contractAttachments (GỘP tệp mọi nhà thầu) VẪN được tính lại và ghi đè mỗi
// lần lưu — giữ NGUYÊN để mọi nơi đang đọc 2 field cũ (cột "Giá Trị Đầu Tư" ở buildOperationWorkItemRow(),
// xuất Excel, assertPayloadFileUrlsOwnedByUser() ở routes/records.js) tiếp tục đúng mà KHÔNG cần sửa gì
// thêm — xem chú thích đầy đủ tại investmentValueCell (module-vanhanh.js).
function updateOperationWorkItemContract(user, item, payload, sourceRecord) {
  const isOwner = isWorkItemAssignee(item, user.username);
  if (!canManageOperationRecord(user, sourceRecord, item.sourceType) && !isOwner) {
    throw new HttpError(403, 'Bạn không có quyền điền giá trị hợp đồng cho công việc này');
  }
  assertOperationRecordNotCancelled(sourceRecord);
  if (sourceRecord?.useConfirmStatus === 'CONFIRMED') {
    throw new HttpError(409, 'Hồ sơ đã đóng và đưa vào sử dụng, không thể sửa giá trị hợp đồng nữa');
  }
  // Quyết toán thường có sau nghiệm thu nên vẫn cho sửa, nhưng phải ghi lý do và lưu số cũ, số mới.
  const oldValue = Number(item.contractValue) || 0;
  const describe = list => (list || []).map(c => `${c.name || 'Nhà thầu'}: ${(Number(c.value) || 0).toLocaleString('vi-VN')}, ${(c.attachments || []).length} tệp`).join('; ');
  const oldDetail = describe(item.contractors);
  const reason = String(payload?.reason || '').trim().slice(0, 500);
  const existingContractors = Array.isArray(item.contractors) ? item.contractors : [];
  let contractors;
  if (Array.isArray(payload?.contractors)) {
    // Dồn tệp CŨ của MỌI nhà thầu vào 1 "nguồn tra cứu" chung (theo fileUrl) trước khi sanitize từng nhà
    // thầu — để sanitizeOperationEstimateAttachments() vẫn giữ đúng uploadedByName/uploadedAt gốc dù
    // người dùng đổi thứ tự/tên nhà thầu giữa các lần lưu (khớp đúng nhau theo fileUrl, không theo index).
    const allExistingAttachments = existingContractors.flatMap((c) => (Array.isArray(c.attachments) ? c.attachments : []));
    contractors = payload.contractors.slice(0, 20).map((c, idx) => {
      const value = Number(c?.value);
      if (!Number.isFinite(value) || value < 0) {
        throw new HttpError(400, `Giá trị hợp đồng không hợp lệ ở nhà thầu thứ ${idx + 1} (phải là số không âm)`);
      }
      return {
        name: String(c?.name || '').trim().slice(0, 200) || `Nhà thầu ${idx + 1}`,
        value,
        attachments: sanitizeOperationEstimateAttachments(c?.attachments, allExistingAttachments, user)
      };
    });
  } else {
    // Khuôn CŨ (tương thích ngược — client cache JS cũ chưa tải lại, hoặc gọi API trực tiếp kiểu cũ):
    // coi như 1 nhà thầu duy nhất không tên, y hệt hành vi trước khi có tính năng nhiều nhà thầu.
    const contractValue = Number(payload?.contractValue);
    if (!Number.isFinite(contractValue) || contractValue < 0) {
      throw new HttpError(400, 'Giá trị hợp đồng không hợp lệ (phải là số không âm)');
    }
    const hasAttachments = Array.isArray(payload?.contractAttachments) && payload.contractAttachments.length > 0;
    contractors = (contractValue > 0 || hasAttachments)
      ? [{ name: '', value: contractValue, attachments: sanitizeOperationEstimateAttachments(payload?.contractAttachments, item.contractAttachments, user) }]
      : [];
  }
  item.contractors = contractors;
  item.contractValue = contractors.reduce((sum, c) => sum + c.value, 0);
  item.contractAttachments = contractors.flatMap((c) => c.attachments);
  if (item.status === 'DA_NGHIEM_THU' && !reason) {
    throw new HttpError(400, 'Công việc đã nghiệm thu — vui lòng nhập lý do sửa giá trị hợp đồng');
  }
  const money = v => `${v.toLocaleString('vi-VN')} VNĐ`;
  const newDetail = describe(contractors);
  const note = [oldValue !== item.contractValue ? `${money(oldValue)} → ${money(item.contractValue)}` : (oldDetail && oldDetail !== newDetail ? `${oldDetail} → ${newDetail}` : ''), reason ? `Lý do: ${reason}` : ''].filter(Boolean).join('. ');
  item.history = item.history || [];
  item.history.push({ action: 'CONTRACT_UPDATED', by: user.username, byName: user.name, time: nowVN(), ...(note ? { note } : {}) });
  return item;
}

// "🔁 Giao Lại" (MỚI, 11/2026, theo yêu cầu người dùng về tự động tạo Công Việc từ Danh Mục Đầu Tư —
// "người được gán việc ở danh mục đầu tư và thực hiện có thể gán cho người khác thực hiện, nhân viên đó
// sẽ là người chịu trách nhiệm cập nhật tiến độ") — route sub-endpoint RIÊNG (POST
// /operationWorkItems/:id/reassign), KHÔNG gộp vào editOperationWorkItem() (đó CHỈ mở cho "toàn quyền
// quản lý hồ sơ" và cho sửa CẢ title/deadline/acceptor/...; ở đây CHỦ ĐÍCH chỉ đổi ĐÚNG 1 field
// assignedTo[]/assignedToName[], mirror cách tách route hẹp phạm vi như updateOperationWorkItemContract()
// ở trên). Quyền: người phụ trách ĐANG được gán (isWorkItemAssignee — tự giao việc của mình cho người
// khác) HOẶC toàn quyền quản lý hồ sơ (xác nhận người dùng qua AskUserQuestion trong phiên thêm tính
// năng này — "cả người phụ trách đang được gán VÀ toàn quyền quản lý hồ sơ").
// CỐ Ý KHÔNG đổi acceptorUsername/acceptorName — người phụ trách gốc (hoặc người đã gán lúc tạo) vẫn giữ
// vai trò Nghiệm Thu sau khi giao việc cho nhân viên khác thực hiện, đúng yêu cầu "nhân viên là người
// chịu trách nhiệm CẬP NHẬT TIẾN ĐỘ", không phải người nghiệm thu.
// Hạn chế đã biết (nêu rõ, không âm thầm xử lý): sau khi người phụ trách giao việc cho A, NẾU A không
// nằm trong assignedTo[] cũ (bị thay thế hoàn toàn, không cộng dồn) thì A có thể tiếp tục tự giao lại cho
// người khác (vẫn là assignee hiện tại) — còn người phụ trách GỐC (đã bị thay ra khỏi assignedTo[]) muốn
// đổi lại phải nhờ toàn quyền quản lý hồ sơ, không tự làm được nữa.
function reassignOperationWorkItem(user, item, payload, users, sourceRecord) {
  const isOwner = isWorkItemAssignee(item, user.username);
  if (!canManageOperationRecord(user, sourceRecord, item.sourceType) && !isOwner) {
    throw new HttpError(403, 'Bạn không có quyền giao lại công việc này');
  }
  assertOperationRecordNotCancelled(sourceRecord);
  if (item.status === 'DA_NGHIEM_THU') {
    throw new HttpError(409, 'Công việc đã nghiệm thu xong, không thể giao lại');
  }
  const { usernames: assignedTo, names: assignedToName } = resolveOperationAssignedTo(payload?.assignedTo, users);
  if (!assignedTo.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 người thực hiện');
  if (item.status !== 'CHUA_BAT_DAU') rememberWorkItemDoers(item);
  item.assignedTo = assignedTo; item.assignedToName = assignedToName;
  // Giao cho đúng người đang được chỉ định nghiệm thu (hoặc việc cũ tự gán người làm làm người nghiệm thu): bỏ chỉ định,
  // người quản lý hồ sơ nghiệm thu.
  const acceptorCleared = !!item.acceptorUsername && isWorkItemDoer(item, item.acceptorUsername);
  if (acceptorCleared) { item.acceptorUsername = null; item.acceptorName = null; }
  item.history = item.history || [];
  item.history.push({ action: 'REASSIGNED', by: user.username, byName: user.name, time: nowVN(), note: `Giao cho: ${assignedToName.join(', ')}${acceptorCleared ? '. Bỏ chỉ định người nghiệm thu vì trùng người thực hiện' : ''}` });
  return item;
}

// VHST-5: "🔗 Liên kết" công việc — route sub-endpoint RIÊNG (POST /operationWorkItems/:id/dependencies,
// KHÔNG gộp vào editOperationWorkItem() ở trên) để modal "🔗 Liên kết" chỉ cần gửi đúng 1 field
// dependsOnWorkItemIds, không phải resend toàn bộ title/mô tả/người phụ trách/... như editOperationWorkItem()
// yêu cầu (mirror CÁCH TÁCH route riêng đã dùng cho /progress, /accept — mỗi route chỉ đổi ĐÚNG phần dữ
// liệu của thao tác đó). Quyền: mirror editOperationWorkItem() — CHỈ "toàn quyền quản lý hồ sơ"
// (assertCanManageOperationRecord()) — liên kết phụ thuộc là cấu hình CẤU TRÚC công việc (giống Sửa),
// KHÔNG mở cho assignedTo/isOwner (khác updateOperationWorkItemProgress/acceptOperationWorkItem — 2 thao
// tác đó là "làm việc", còn liên kết là "thiết lập luật chơi" cho công việc).
// itemsForSource/hasChildren — route tự tính, CÙNG khuôn tham số editOperationWorkItem() ở trên.
function setOperationWorkItemDependencies(user, item, payload, itemsForSource, hasChildren, sourceRecord) {
  assertCanManageOperationRecord(user, sourceRecord, item.sourceType, 'Bạn không có quyền liên kết công việc này');
  assertOperationRecordNotCancelled(sourceRecord);
  if (item.status === 'DA_NGHIEM_THU') {
    throw new HttpError(409, 'Công việc đã nghiệm thu xong, không thể sửa liên kết');
  }
  item.dependsOnWorkItemIds = resolveOperationWorkItemDependencyIds(payload, hasChildren, itemsForSource, item.id);
  item.history = item.history || [];
  item.history.push({ action: 'DEPENDENCIES_EDITED', by: user.username, byName: user.name, time: nowVN() });
  return item;
}

// Xác Nhận Đưa Vào Sử Dụng — mốc CẤP HỒ SƠ, tách khỏi "Đã nghiệm thu" từng công việc/cây công việc.
// Quyền RIÊNG (operationUseConfirm) trước đây ĐÃ RÚT GỌN, gộp vào luật "toàn quyền quản lý hồ sơ"
// chung (canManageOperationRecord()) — chỉ mở khi TOÀN BỘ cây công việc của hồ sơ đã "Đã nghiệm thu",
// là hành động chốt dự án 1 lần, không thể huỷ/lặp lại. sourceType: route tự truyền theo collection
// đang xử lý (operationStoreOpenings/operationRepairs).
function confirmOperationUse(user, sourceRecord, allWorkItemsForSource, sourceType) {
  if (!canManageOperationRecord(user, sourceRecord, sourceType)) {
    throw new HttpError(403, 'Bạn không có quyền xác nhận đưa vào sử dụng cho hồ sơ này');
  }
  assertOperationRecordNotCancelled(sourceRecord);
  if (sourceRecord.useConfirmStatus === 'CONFIRMED') {
    throw new HttpError(409, 'Hồ sơ này đã được xác nhận đưa vào sử dụng trước đó');
  }
  const items = allWorkItemsForSource || [];
  const rootItems = items.filter(w => w.parentWorkItemId == null);
  if (!rootItems.length) {
    throw new HttpError(409, 'Hồ sơ chưa có công việc nào được tạo, chưa thể xác nhận đưa vào sử dụng');
  }
  if (items.some(w => w.status !== 'DA_NGHIEM_THU')) {
    throw new HttpError(409, 'Vẫn còn công việc chưa nghiệm thu xong, chưa thể xác nhận đưa vào sử dụng');
  }
  sourceRecord.useConfirmStatus = 'CONFIRMED';
  sourceRecord.useConfirmBy = user.username;
  sourceRecord.useConfirmByName = user.name;
  sourceRecord.useConfirmAt = nowVN();
  return sourceRecord;
}

// Trạng thái hiển thị "vòng đời dự án nhỏ" (yêu cầu người dùng, đợt "Danh Mục Đầu Tư + bỏ Tạo Kỳ") —
// HÀM THUẦN, KHÔNG lưu thành field riêng trên bản ghi: tính lại NGAY tại chỗ mỗi lần cần hiển thị/kiểm
// tra, từ đúng các field kỹ thuật đã có sẵn (status/estimateStatus/estimateItems/useConfirmStatus +
// danh sách work items của hồ sơ) — tránh phải thêm 1 field mới rồi lo đồng bộ lại ở MỌI điểm ghi
// (submitOperationEstimate/createOperationWorkItem/acceptOperationWorkItem/confirmOperationUse đều nằm
// ở nhiều nơi khác nhau, dễ sót 1 chỗ khiến field hiển thị lệch khỏi dữ liệu thật). PHẢI giữ giống hệt
// bản mirror phía client operationRecordStageStatus() ở public/index.html (2 cài đặt độc lập, sửa 1 bên
// phải sửa cả 2 — cùng quy ước đã ghi ở đầu lib/workflowEngine.js).
// items = TOÀN BỘ operationWorkItems đúng sourceType/sourceId của record này (cha lẫn con).
const OPERATION_STAGE_LABELS = {
  LAP: 'Hồ sơ đã lập',
  DANH_MUC_DAU_TU: 'Đã lập danh mục đầu tư',
  DANH_SACH_CONG_VIEC: 'Đã lập danh sách công việc',
  NGHIEM_THU: 'Đã nghiệm thu',
  DONG_HO_SO: 'Đóng hồ sơ và đưa vào sử dụng',
  // CANCELLED — PHẢI giữ giống hệt bản mirror client (module-vanhanh.js) — xem chú thích đầy đủ ở đó.
  CANCELLED: 'Đã hủy'
};
function computeOperationRecordStageStatus(record, items) {
  if (record?.status === 'CANCELLED') return 'CANCELLED';
  if (record?.useConfirmStatus === 'CONFIRMED') return 'DONG_HO_SO';
  const list = items || [];
  if (list.length > 0 && list.every(w => w.status === 'DA_NGHIEM_THU')) return 'NGHIEM_THU';
  if (list.length > 0) return 'DANH_SACH_CONG_VIEC';
  if (record?.estimateStatus === 'APPROVED' && (record?.estimateItems || []).length > 0) return 'DANH_MUC_DAU_TU';
  return 'LAP';
}

// A2 (11/2026, yêu cầu QA "có chức năng xóa/hủy Đề xuất" — operationRepairs.Sửa Chữa KHÔNG cho xoá vật
// lý, xem rejectOperationDelete() ở routes/records.js, quyết định nghiệp vụ đã chốt trước đó) — "Hủy" =
// đổi status sang CANCELLED, GIỮ NGUYÊN toàn bộ dữ liệu để truy vết, không xoá gì. Chỉ cho hủy khi CHƯA
// có công việc nào đang thực hiện/đã nghiệm thu (tránh mất dấu vết hồ sơ đang triển khai dở) — hồ sơ
// chưa có công việc nào, HOẶC toàn bộ công việc còn "Chưa bắt đầu", đều cho hủy tự do.
function cancelOperationRecord(user, sourceRecord, sourceType, allWorkItemsForSource) {
  if (!canManageOperationRecord(user, sourceRecord, sourceType)) {
    throw new HttpError(403, 'Bạn không có quyền hủy hồ sơ này');
  }
  if (sourceRecord.status === 'CANCELLED') {
    throw new HttpError(409, 'Hồ sơ này đã được hủy trước đó');
  }
  if (sourceRecord.useConfirmStatus === 'CONFIRMED') {
    throw new HttpError(409, 'Hồ sơ đã đóng/đưa vào sử dụng, không thể hủy');
  }
  const items = allWorkItemsForSource || [];
  if (items.some(w => w.status !== 'CHUA_BAT_DAU')) {
    throw new HttpError(409, 'Hồ sơ đang có công việc thực hiện/đã nghiệm thu dở dang — không thể hủy');
  }
  sourceRecord.status = 'CANCELLED';
  sourceRecord.cancelledBy = user.username;
  sourceRecord.cancelledByName = user.name;
  sourceRecord.cancelledAt = nowVN();
  return sourceRecord;
}

// A3 (11/2026, yêu cầu QA "có chức năng sửa Đề xuất") — sửa Tiêu đề/Ngân sách/Mô tả/tệp đính kèm của
// operationRepairs SAU khi đã tạo (trước đây hoàn toàn không có route nào làm việc này). CHẶN sửa Tiêu
// đề/Ngân sách nếu hồ sơ ĐÃ CÓ công việc (operationWorkItems) liên kết — bất kể trạng thái công việc gì
// (người dùng xác nhận: "đã bắt đầu triển khai" = đã có việc, không chỉ việc đang chạy) — vẫn luôn cho
// sửa Mô tả + tệp đính kèm ở MỌI giai đoạn. Validate CẢ ở đây (server) dù client đã tự khoá input tương
// ứng — không tin dữ liệu client gửi lên.
function updateOperationRepairDetails(user, item, payload, allWorkItemsForSource) {
  if (!canManageOperationRecord(user, item, 'OPERATION_REPAIR')) {
    throw new HttpError(403, 'Bạn không có quyền sửa hồ sơ này');
  }
  if (item.status === 'CANCELLED') {
    throw new HttpError(409, 'Hồ sơ đã hủy, không thể sửa');
  }
  const hasWorkItems = (allWorkItemsForSource || []).length > 0;
  const newTitle = String(payload?.title || '').trim();
  const newBudget = Number(payload?.approvedBudget);
  if (hasWorkItems) {
    if (newTitle && newTitle !== item.title) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Nội Dung Sửa Chữa nữa');
    }
    if (payload?.approvedBudget !== undefined && payload?.approvedBudget !== null && payload?.approvedBudget !== '' && newBudget !== item.approvedBudget) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Ngân Sách Phê Duyệt nữa');
    }
  } else {
    if (!newTitle) throw new HttpError(400, 'Vui lòng nhập nội dung sửa chữa');
    if (!Number.isFinite(newBudget) || newBudget < 0) throw new HttpError(400, 'Ngân sách phê duyệt không hợp lệ (phải là số không âm)');
    item.title = newTitle;
    item.approvedBudget = newBudget;
  }
  item.description = String(payload?.description || '').trim();
  item.attachments = sanitizeOperationEstimateAttachments(payload?.attachments, item.attachments, user);
  if (item.attachments.length) {
    item.fileUrl = item.attachments[0].fileUrl;
    item.fileName = item.attachments[0].fileName;
    item.fileType = item.attachments[0].fileType;
  }
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'UPDATED', comment: '', time: nowVN() });
  return item;
}

// A2/A3 operationStoreOpenings ("Mở Mới" Siêu Thị) — phản hồi người dùng (11/2026, kèm ảnh chụp màn
// "Đề xuất mở mới siêu thị: N02 Beriver... — Bạn chỉ có quyền xem thông tin hồ sơ này"): A2/A3 trước đây
// CHỈ làm cho operationRepairs ("Sửa Chữa"), operationStoreOpenings hoàn toàn thiếu 2 action này dù cùng
// 1 modal chi tiết dùng chung (openOperationProcessModal(), module-vanhanh.js) — người dùng xem mục
// "Sửa Chữa" có nút Sửa/Hủy nhưng "Mở Mới" thì không, yêu cầu bổ sung cho đối xứng. cancelOperationRecord()
// đã SẴN generic theo sourceType (không cần hàm hủy riêng) — chỉ còn thiếu route /operationStoreOpenings/
// :id/cancel (xem routes/records.js) + hàm sửa riêng dưới đây (field đề xuất mở mới KHÁC hẳn sửa chữa:
// storeName/address/area/approvedBudget/personInCharge/note/expectedOpenDate, không có title/description).
// Khoá sửa storeName/approvedBudget/address/area/expectedOpenDate khi ĐÃ có công việc triển khai (cùng
// tinh thần updateOperationRepairDetails() ở trên — các field "định danh/ngân sách gốc" không đổi được
// nữa sau khi đã bắt đầu triển khai thật) — note/personInCharge LUÔN sửa được ở MỌI giai đoạn (ghi chú
// nội bộ + đổi người phụ trách không ảnh hưởng gì tới các công việc/ngân sách đã lập).
function updateOperationStoreOpeningDetails(user, item, payload, allWorkItemsForSource, users) {
  if (!canManageOperationRecord(user, item, 'OPERATION_STORE_OPENING')) {
    throw new HttpError(403, 'Bạn không có quyền sửa hồ sơ này');
  }
  if (item.status === 'CANCELLED') {
    throw new HttpError(409, 'Hồ sơ đã hủy, không thể sửa');
  }
  const hasWorkItems = (allWorkItemsForSource || []).length > 0;
  if (hasWorkItems) {
    const newStoreName = String(payload?.storeName || '').trim();
    const newAddress = String(payload?.address || '').trim();
    const newArea = Math.max(0, Number(payload?.area) || 0);
    const newBudget = Number(payload?.approvedBudget);
    if (newStoreName && newStoreName !== item.storeName) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Tên Siêu Thị Dự Kiến nữa');
    }
    if (newAddress && newAddress !== item.address) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Địa Điểm Dự Kiến nữa');
    }
    if (payload?.area !== undefined && payload?.area !== null && payload?.area !== '' && newArea !== item.area) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Diện Tích Dự Kiến nữa');
    }
    if (payload?.approvedBudget !== undefined && payload?.approvedBudget !== null && payload?.approvedBudget !== '' && newBudget !== item.approvedBudget) {
      throw new HttpError(409, 'Hồ sơ đã có công việc triển khai — không thể sửa Ngân Sách Phê Duyệt nữa');
    }
  } else {
    const newStoreName = String(payload?.storeName || '').trim();
    if (!newStoreName) throw new HttpError(400, 'Vui lòng nhập tên siêu thị dự kiến');
    const newAddress = String(payload?.address || '').trim();
    if (!newAddress) throw new HttpError(400, 'Vui lòng nhập địa điểm dự kiến');
    const newBudget = Number(payload?.approvedBudget);
    if (!Number.isFinite(newBudget) || newBudget < 0) throw new HttpError(400, 'Ngân sách phê duyệt không hợp lệ (phải là số không âm)');
    item.storeName = newStoreName;
    item.address = newAddress;
    item.area = Math.max(0, Number(payload?.area) || 0);
    item.approvedBudget = newBudget;
    if (payload?.expectedOpenDate) {
      const d = new Date(payload.expectedOpenDate);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Ngày dự kiến khai trương không hợp lệ');
      item.expectedOpenDate = d.toISOString();
    } else {
      item.expectedOpenDate = '';
    }
  }
  const personInChargeUser = resolveOperationPersonInChargeUsername(payload?.personInCharge, users);
  item.personInCharge = personInChargeUser ? personInChargeUser.username : null;
  item.personInChargeName = personInChargeUser ? personInChargeUser.name : null;
  item.note = String(payload?.note || '').trim();
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'UPDATED', comment: '', time: nowVN() });
  return item;
}

// ----- Văn Bản Trình (submissions) -----
// Khác 3 module trên: có thể đổi type/dept/"Cấp Phê Duyệt Cuối Cùng"/lớp phê duyệt bổ sung khi sửa —
// PHẢI dựng lại effectiveSteps/effectiveApprovers giống hệt lúc TẠO (buildEffectiveSubmissionWorkflowServer),
// không tin nguyên effectiveSteps/effectiveApprovers cũ nếu các lựa chọn này đổi.
const SUBMISSION_DRAFT_EDITABLE_FIELDS = ['dept', 'type', 'title', 'priority', 'content', 'customData'];

function editSubmissionDraft(payload, user, item, appData, existingCollection) {
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "hồ sơ NHÁP chỉ đúng người tạo sửa được, admin
  // cũng không → kẹt khi người tạo nghỉ việc"): mở lối thoát CHỈ cho ADMIN (không mở rộng cho người
  // khác), cùng khuôn CANCEL_FILE_PROPOSAL (lib/workflowEngine.js).
  if (item.creator !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Chỉ người trình (hoặc admin) mới được sửa tờ trình này');
  }
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Tờ trình này không ở trạng thái cần bổ sung, không thể sửa');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  if (payload.customData !== undefined) {
    validateRequiredCustomData(payload.customData, appData?.formTemplates, 'SUBMISSION');
  }
  // Tệp tờ trình + từng tài liệu bổ sung — xem ghi chú chung ở editContract()/assertUploadedFileUrl().
  assertUploadedFileUrl(payload.fileUrl, 'Tệp tờ trình');
  assertUploadedFileUrlList(payload.extraFiles, 'Tài liệu bổ sung theo tờ trình');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): mã văn bản trình (HCRC-<mã phòng>-VBT-<số>, sinh
  // 1 lần lúc TẠO theo đúng dept lúc đó — xem createValidation.js) trước đây KHÔNG được sinh lại khi đổi
  // Phòng Ban lúc "Bổ Sung" — khác 2 hàm chị em editDocDraft()/editContract() đã vá đúng lỗi này. Hồ sơ
  // chuyển hẳn sang phòng ban khác (quy trình duyệt/quyền xem đã dựng lại đúng theo dept mới) nhưng mã
  // vẫn giữ nguyên phòng ban cũ — sai lệch vĩnh viễn giữa mã hiển thị và phòng ban thực tế.
  const regenerateCode = payload.dept !== undefined && payload.dept !== item.dept;
  if (regenerateCode) {
    // Làm gọn phân quyền Văn Bản Trình (10/2026, "6-module"): submissionCreate giờ là quyền PHẲNG
    // (boolean) — không còn {all,depts} để đọc. Quyền sửa đã được gác ở check creator/admin phía trên
    // (ownership-based, không cần submissionCreate), nên ở đây chỉ còn cần re-check ĐÚNG phòng ban mới
    // là CHÍNH phòng ban của người sửa (forceOwnDept, khớp đúng luật lúc TẠO) — truyền scope rỗng {}
    // để assertDeptScopeAllowed()/scopeAllows() dùng nhánh "cùng phòng là được" có sẵn.
    assertDeptScopeAllowed(user, {}, payload.dept);
  }
  for (const f of SUBMISSION_DRAFT_EDITABLE_FIELDS) {
    if (payload[f] !== undefined) item[f] = payload[f];
  }
  if (regenerateCode) {
    // submissions chỉ có field `code` (không có `displayCode` riêng như docs) — xem generateCode() ở
    // createValidation.js lúc TẠO.
    item.code = recordCodeGen.generateHcrcCode(existingCollection, appData, item.dept, 'VBT');
  }
  // type/priority/title/content — áp ĐÚNG luật của nhánh TẠO (xem normalizeSubmissionCoreFields() ở
  // lib/createValidation.js): trước đây nhánh SỬA nhận nguyên giá trị client gửi, nên toàn bộ lỗ hổng
  // "gửi type lệch label -> rơi về KHAC -> ít bước duyệt hơn" vẫn khai thác được qua vòng "Bổ Sung".
  normalizeSubmissionCoreFields(item, appData || {}, {
    validateType: payload.type !== undefined,
    validatePriority: payload.priority !== undefined
  });
  if (!String(item.title || '').trim()) throw new HttpError(400, 'Thiếu tiêu đề tờ trình');
  // Tệp chính: cho phép thay thế hẳn (khác itPriceApprovals). Tài liệu bổ sung (extraFiles[]) cho phép
  // gửi lại NGUYÊN danh sách mới (thêm/bớt tự do) — đây là tờ trình đang NHÁP để sửa lại, không phải
  // append-only như itPriceApprovals.
  if (payload.fileUrl !== undefined) {
    item.fileName = payload.fileName || '';
    item.fileType = payload.fileType || '';
    item.fileUrl = payload.fileUrl || '';
  }
  if (payload.extraFiles !== undefined) {
    item.extraFiles = Array.isArray(payload.extraFiles) ? payload.extraFiles : [];
  }
  let approvalLevel = payload.approvalLevel !== undefined ? payload.approvalLevel : item.approvalLevel;
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/…", mức Trung bình — tờ trình NHÁP bị kẹt):
  // "Cấp Phê Duyệt Cuối Cùng" là dữ liệu admin tự cấu hình (appData.submissionApprovalLevels) và XOÁ
  // ĐƯỢC. Khi 1 cấp bị xoá/đổi id, mọi tờ trình NHÁP còn giữ approvalLevel cũ sẽ ném cứng 400 "Cấp phê
  // duyệt cuối cùng không hợp lệ" tại buildEffectiveSubmissionWorkflowServer() bên dưới — mà form "Bổ
  // Sung" dùng chung KHÔNG có ô chọn lại approvalLevel, nên người trình không có cách nào tự sửa: hồ sơ
  // kẹt NHÁP vĩnh viễn. Tự rơi về 1 cấp MẶC ĐỊNH hợp lệ (isSystemDefault) thay vì throw, và báo lại cho
  // caller qua item.approvalLevelFallbackFrom để client thông báo rõ đã đổi cấp nào.
  const levels = appData?.submissionApprovalLevels || [];
  item.approvalLevelFallbackFrom = null;
  if (levels.length && !levels.some(l => l.id === approvalLevel)) {
    const fallback = levels.find(l => l.isSystemDefault) || levels[0];
    if (fallback) {
      item.approvalLevelFallbackFrom = approvalLevel || '';
      approvalLevel = fallback.id;
    }
  }
  let selectedLayerKeys = payload.selectedApprovalLayers !== undefined ? payload.selectedApprovalLayers : item.selectedApprovalLayers;
  // Cấp vừa fallback có luật visible/locked KHÁC cấp cũ — giữ nguyên danh sách nhóm cũ sẽ lại throw
  // ("Nhóm phê duyệt không thuộc phạm vi cấp ..."/"Thiếu nhóm phê duyệt bắt buộc"), tức là vẫn kẹt.
  // Ép lại đúng luật cấp mới: giữ các nhóm cũ CÒN hợp lệ + bổ sung đủ nhóm bắt buộc.
  if (item.approvalLevelFallbackFrom !== null) {
    const rule = resolveApprovalLevelRule(levels, approvalLevel, appData?.submissionApprovalGroups || []);
    if (rule) {
      const kept = (Array.isArray(selectedLayerKeys) ? selectedLayerKeys : []).filter(k => rule.visible.includes(k));
      selectedLayerKeys = [...new Set([...kept, ...rule.locked])];
    }
  }
  const selectedLayerMembers = payload.selectedLayerMembers !== undefined ? payload.selectedLayerMembers : item.selectedLayerMembers;
  // buildEffectiveSubmissionWorkflowServer() tự xác minh approvalLevel khớp 1 id trong
  // appData.submissionApprovalLevels (ném HttpError 400 nếu không hợp lệ — xem resolveApprovalLevelRule()
  // ở lib/createValidation.js) — TRƯỚC ĐÂY có 1 lớp kiểm tra riêng bằng hằng số SUBMISSION_APPROVAL_LEVELS
  // hardcode ở đây, nay bỏ vì hằng số đó không còn tồn tại (đợt "Nhóm Phê Duyệt Trình tự cấu hình" 10/2026,
  // danh sách cấp giờ nằm trong AppData) — không cần lớp kiểm tra thừa, hàm dưới đây đã đủ chặt.
  const effectiveWf = buildEffectiveSubmissionWorkflowServer(item.type, item.dept, selectedLayerKeys, selectedLayerMembers, appData || {}, approvalLevel);
  item.approvalLevel = approvalLevel;
  item.selectedApprovalLayers = effectiveWf.layerKeys;
  item.selectedLayerMembers = selectedLayerMembers || {};
  item.effectiveSteps = effectiveWf.steps;
  item.effectiveApprovers = effectiveWf.approvers;
  item.opinionRequestees = effectiveWf.opinionRequestees;
  // Ý kiến đã góp cho nội dung CŨ (trước khi bổ sung/sửa lại) không còn phản ánh đúng nội dung MỚI —
  // cùng tinh thần "vô hiệu hoá dữ liệu vòng cũ" mà lịch sử phê duyệt đã áp dụng (invalidated), nhưng
  // trước đây opinionResponses bị bỏ sót khỏi cơ chế đó, hiển thị lẫn như ý kiến hợp lệ cho vòng mới.
  item.opinionResponses = [];
  return item;
}

function submitSubmissionDraft(user, item) {
  // Cùng lối thoát admin như editSubmissionDraft() ngay phía trên.
  if (item.creator !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Chỉ người trình (hoặc admin) mới được gửi lại tờ trình này');
  }
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Tờ trình này không ở trạng thái cần bổ sung (có thể đã gửi lại rồi)');
  item.history = item.history || [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'RESUBMITTED', comment: 'Đã sửa lại và trình lại sau khi được yêu cầu bổ sung', time: nowVN() });
  resetForResubmit(item, {});
  // LỖI ĐÃ VÁ (re-audit lần 10, mục 13/14, mức Thấp — "opinionResponses không được invalidate nhất
  // quán ở submitSubmissionDraft/RESOLVE_FILE_PROPOSAL"): editSubmissionDraft() (ngay phía trên) đã
  // dọn opinionResponses khi NỘI DUNG tờ trình đổi (sửa lại sau REQUEST_CHANGES), nhưng route gửi lại
  // KHÔNG sửa gì thêm (bấm "Gửi Lại" thẳng, đi qua đây — chỉ gọi resetForResubmit() dùng CHUNG với
  // docs/contracts, các module đó không có khái niệm opinionResponses) lại bỏ sót — ý kiến góp cho tờ
  // trình ở vòng duyệt CŨ vẫn hiển thị lẫn như hợp lệ cho vòng duyệt MỚI. Cùng tinh thần "vô hiệu hoá dữ
  // liệu vòng cũ" như APPROVED history (resetForResubmit() đã làm) — dọn luôn ở đây, KHÔNG sửa
  // resetForResubmit() dùng chung (docs/contracts không có field này).
  item.opinionResponses = [];
  return item;
}

// Duyệt/từ chối hợp đồng GỐC hoặc phụ lục — GIỜ đi qua quy trình Phê Duyệt HĐ theo bước (xem
// lib/workflowEngine.js MODULE_CONFIGS.contracts + routes/workflow.js POST /api/workflow/contracts/:id/
// approve|reject), KHÔNG còn là 1 cờ quyền phẳng contractApprove nữa — bỏ hẳn canApproveContract()/
// approveContract()/rejectContract() ở đây (trước là flat-permission, không có khái niệm bước/phòng ban).

// Upload "Tài liệu ký" (bản cứng đã ký) + bấm nút "Thanh toán" — theo phạm vi quyền contractCreate CỦA
// ĐÚNG ĐƠN VỊ TIẾP NHẬN THEO DÕI & THANH TOÁN (custodianDept, khớp getScope() ở
// CREATE_MODULE_CONFIGS.contracts) — KHÔNG còn theo contract.dept (phòng ban tạo/quản lý hồ sơ) như
// trước, vì custodianDept mới là đơn vị được giao "upload hợp đồng, phụ lục hợp đồng ký bên ta quản lý
// và theo dõi hợp đồng & giấy phép" theo đúng yêu cầu nghiệp vụ. "|| contract.dept" là lớp phòng vệ cho
// hồ sơ ĐÃ TỒN TẠI TRƯỚC khi triển khai tính năng này (custodianDept chưa từng có, chắc chắn undefined
// trong dữ liệu cũ) — createValidation.js chỉ resolve custodianDept = dept cho hồ sơ TẠO/SỬA MỚI từ nay
// trở đi, không có gì tự điền lại cho hồ sơ cũ đang nằm sẵn trong DB; không có fallback này, hồ sơ cũ sẽ
// đột ngột không ai thao tác được nữa (scopeAllows(..., undefined) luôn trả false trừ khi admin/scope.all).
//
// LÀM GỌN (10/2026, "6-module", đã xác nhận — RÀ SOÁT KỸ vì ảnh hưởng trực tiếp đến quyền thanh toán):
// contractCreate giờ là quyền PHẲNG (boolean) — scopeAllows(user, user.perms?.contractCreate, dept) CŨ
// đọc {all,depts} để xác định phạm vi; {all:true} cho phép quản lý thanh toán hợp đồng CỦA BẤT KỲ đơn vị
// custodian nào (không chỉ đúng phòng ban mình). Từ nay contractCreate CHỈ còn ý nghĩa "có quyền tạo hồ
// sơ hợp đồng" (luôn tự khoá đúng phòng ban CHÍNH MÌNH, forceOwnDept) — KHÔNG còn khái niệm "phạm vi"
// riêng để truyền cho scopeAllows(). Giữ ĐÚNG tinh thần cũ "quản lý thanh toán theo phạm vi quyền
// contractCreate CỦA ĐÚNG ĐƠN VỊ CUSTODIAN": giờ là "có quyền contractCreate (đang giữ cờ này) VÀ đơn vị
// custodian của hồ sơ CHÍNH LÀ phòng ban của người gọi" — scopeAllows(user, {}, dept) dùng đúng nhánh
// "cùng phòng là được" có sẵn để kiểm phần dept, cộng thêm check contractCreate tường minh (nếu bỏ qua
// check này, BẤT KỲ ai cùng phòng ban với custodianDept — kể cả không hề có quyền tạo hồ sơ hợp đồng nào
// — cũng quản lý được thanh toán, NỚI RỘNG quyền so với trước). custodianDept vẫn được giao tự do cho
// BẤT KỲ đơn vị nào (xem module-hopdong.js/core.js — không gác theo contractCreate), nên người ở đơn vị
// ĐƯỢC GIAO (không nhất thiết là đơn vị tạo hồ sơ) vẫn quản lý được thanh toán miễn họ CŨNG giữ
// contractCreate và cùng phòng ban với custodianDept — đúng kịch bản "giao kế toán phòng khác theo dõi".
function canManageContractPayment(user, contract) {
  return !!(user.perms?.admin || (user.perms?.contractCreate && scopeAllows(user, {}, contract.custodianDept || contract.dept)));
}

// v15.8 — trước đây contract.paymentStatus/item.paymentStatus chuyển sang CHO_THANH_TOAN NGAY lúc tạo
// NHÁP đề nghị thanh toán (startContractPayment()/startOfficePayment() bên dưới), tức là TRƯỚC KHI qua
// duyệt phòng ban — sai với nghiệp vụ mong muốn ("Chờ thanh toán" chỉ nên đúng nghĩa SAU khi đề nghị đã
// được duyệt xong, xem routes/workflow.js). Giờ paymentStatus CHỈ đổi khi quy trình duyệt phòng ban của
// đề nghị thanh toán HOÀN TẤT (transition COMPLETED) — trong lúc đề nghị còn DRAFT/PENDING/NEED_INFO,
// nguồn vẫn hiện CHUA_THANH_TOAN. Vì vậy các gate "đã có 1 chu kỳ đang chạy, không cho mở thêm" KHÔNG còn
// dựa được vào paymentStatus nữa (nó chưa đổi ở giai đoạn này) — thay bằng kiểm tra trực tiếp: nguồn này
// có đề nghị thanh toán nào CHƯA "PAID" hay không (DRAFT/PENDING/NEED_INFO/APPROVED đều tính là đang
// chạy dở). Dùng chung cho cả gate "Chuyển Sang Thanh Toán" lẫn gate "khoá Tài liệu ký khi đang thanh
// toán" (2 hàm ngay bên dưới).
function hasActivePaymentRequestForSource(allPaymentRequests, sourceModule, sourceId) {
  return (allPaymentRequests || []).some(pr => pr.sourceModule === sourceModule && pr.sourceId === sourceId && pr.status !== 'PAID');
}

function uploadContractSignedFile(payload, user, contract, allPaymentRequests, appData) {
  // Phụ lục CŨNG có "Tài liệu ký" + luồng thanh toán riêng của chính nó (độc lập với hợp đồng gốc) —
  // trước đây chặn cứng contract.isAddendum, khiến phụ lục đã duyệt xong không có cách nào hoàn tất hồ
  // sơ lưu trữ "Phụ lục hợp đồng đã ký".
  if (!canManageContractPayment(user, contract)) throw new HttpError(403, 'Bạn không có quyền tải lên tài liệu ký cho hợp đồng này');
  if (contract.approvalStatus !== 'APPROVED') throw new HttpError(409, 'Hợp đồng chưa được phê duyệt');
  if (contract.signedFileStatus === 'APPROVED') throw new HttpError(409, 'Tài liệu ký đã được phê duyệt, không thể tải lên lại');
  // Khoá cứng khi đã bắt đầu/hoàn tất thanh toán — SAO Y uploadOfficeSignedFile() bên dưới (cùng điều
  // kiện, cùng kiểu lỗi). Trước đây Hợp Đồng KHÔNG có lớp này: tuy signedFileStatus === 'APPROVED' đã
  // chặn được đa số trường hợp, hồ sơ có Tài liệu ký đang PENDING/REJECTED vẫn "Chuyển Sang Thanh Toán"
  // được ở dữ liệu cũ (trước khi có bước duyệt tài liệu ký) — khi đó tệp căn cứ thanh toán vẫn bị thay
  // sau khi tiền đã đi, đúng lỗ hổng mà officeReqs đã vá. "|| hasActivePaymentRequestForSource(...)" —
  // v15.8: paymentStatus giờ chỉ đổi SAU khi duyệt xong nên cần thêm điều kiện này để vẫn khoá được
  // trong lúc đề nghị đang DRAFT/PENDING/NEED_INFO (paymentStatus lúc đó vẫn còn CHUA_THANH_TOAN).
  if (contract.signedFileUrl && (contract.paymentStatus !== 'CHUA_THANH_TOAN' || hasActivePaymentRequestForSource(allPaymentRequests, 'CONTRACT', contract.id))) {
    throw new HttpError(409, 'Đã chuyển sang thanh toán — không thể thay đổi Tài liệu ký nữa');
  }
  const { fileName, fileType, fileUrl, customData } = payload || {};
  if (!fileName || !fileUrl) throw new HttpError(400, 'Thiếu tệp tài liệu ký');
  assertUploadedFileUrl(fileUrl, 'Tài liệu ký');
  // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng, rà soát "quy trình phê duyệt thiếu/khoá người duyệt"):
  // quy trình "Tài liệu ký" (module ảo contractsSignedFile, KHÁC quy trình Phê Duyệt gốc approvalStatus
  // đã được chặn từ trước ở routes/create.js) TRƯỚC ĐÂY không hề kiểm tra có người duyệt hợp lệ hay
  // không trước khi đưa về PENDING — hồ sơ vẫn tải lên "thành công" rồi treo lặng lẽ nếu phòng ban chưa
  // cấu hình contractManageDeptWorkflows, hoặc người được cấu hình đã bị khoá tài khoản/nghỉ việc/xoá.
  // Chặn NGAY TẠI ĐÂY (trước khi ghi PENDING), cùng khuôn/cùng hàm findMissingApproverStep() đã dùng cho
  // paymentRequests (submitPaymentRequest()/editPaymentRequest() ở trên) — không viết lại rule khớp mới.
  if (appData) {
    const { findMissingApproverStep } = require('./workflowEngine'); // require trễ — tránh vòng lặp
    const missing = findMissingApproverStep('contractsSignedFile', contract, appData);
    if (missing) {
      const message = `Phòng ban "${contract.dept}" — Bước ${missing.order} (${missing.name}) của quy trình duyệt Tài liệu ký chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại) — tải lên lúc này sẽ không ai duyệt được. Vui lòng liên hệ Quản Trị Viên cấu hình tại Hệ Thống > Quy Trình Duyệt trước khi tải lên.`;
      notifyAdminsNoApprover(appData, 'Tài liệu ký Hợp Đồng', user, message);
      throw new HttpError(409, message);
    }
  }
  contract.signedFileName = fileName;
  contract.signedFileType = fileType;
  contract.signedFileUrl = fileUrl;
  contract.signedCustomData = customData || {};
  contract.signedUploadedBy = user.username;
  contract.signedUploadedAt = nowVN();
  // Mỗi lần tải lên (mới hoặc tải lại sau khi bị từ chối) đều phải qua lại quy trình "Quản Lý HĐ" theo
  // phòng ban (module key ảo "contractsSignedFile", xem lib/workflowEngine.js) — KHÔNG snapshot lúc tải
  // lên (khác quy trình Phê Duyệt gốc), luôn tra cấu hình admin mới nhất mỗi lần duyệt, giống Xe/Mua
  // Bán/VPP. signedFileCurrentStep/signedFileHistory là cặp field currentStep/history RIÊNG của quy
  // trình này (contract.currentStep/history vẫn thuộc về quy trình Phê Duyệt gốc, không đụng tới).
  contract.signedFileStatus = 'PENDING';
  contract.signedFileCurrentStep = 1;
  contract.signedFileHistory = [];
  return contract;
}

// Sinh sẵn danh sách các đợt xác nhận thanh toán cho 1 đề nghị thanh toán — nếu nguồn có sẵn các đợt
// đã khai (paymentInstallments, chỉ Hợp đồng mới nhập ở form Phê duyệt) thì dùng nguyên, không thì mặc
// định 1 đợt duy nhất = toàn bộ giá trị (Mua Bán/Sửa Chữa/Đầu Tư không có form nhập nhiều đợt riêng).
function buildPaymentInstallments(sourceInstallments, totalAmount, fallbackDesc) {
  const list = Array.isArray(sourceInstallments) ? sourceInstallments : [];
  const base = list.length ? list : [{ description: fallbackDesc, amount: totalAmount, dueDate: '' }];
  // confirmFileUrl/confirmFileName/confirmFileType — tệp "đề nghị thanh toán đã phê duyệt" đính kèm lúc
  // xác nhận TỪNG ĐỢT (confirmPaymentInstallment() bên dưới, CHỈ áp dụng cho đề nghị KHÔNG phải "Thanh
  // toán 1 lần" — xem sourcePaymentType) — khởi tạo null, chỉ được gán lúc xác nhận đợt đó.
  // files — "Hồ Sơ Đề Nghị Thanh Toán" RIÊNG theo TỪNG đợt (multi-file, BỔ SUNG thêm cạnh requestFiles
  // dùng CHUNG cho cả đề nghị, xem normalizePaymentRequestFiles()) — TUỲ CHỌN, không thay thế requestFiles
  // (requestFiles chung mới là điều kiện BẮT BUỘC >=1 tệp để "Chuyển Xác Nhận Thanh Toán", xem
  // submitPaymentRequest()) — đính kèm/sửa qua editPaymentRequest() ở "🗂️ Quản Lý Thanh Toán".
  return base.map(it => ({ description: it.description || fallbackDesc, amount: it.amount || 0, dueDate: it.dueDate || '', files: normalizePaymentRequestFiles(it.files), confirmed: false, confirmedAt: null, confirmedBy: null, confirmFileUrl: null, confirmFileName: null, confirmFileType: null }));
}

// Kế toán có thể SỬA LẠI các đợt thanh toán đề xuất (lấy tham khảo từ Hợp đồng/Mua Bán/Sửa Chữa/Đầu
// Tư) NGAY LÚC tạo đề nghị thanh toán có nguồn, thay vì phải tạo xong rồi mới sửa qua editPaymentRequest()
// — trả về null nếu không override gì (giữ nguyên hành vi mặc định cũ của startContractPayment()/
// startOfficePayment()), khớp đúng luật "mỗi đợt phải dương" như paymentRequests.extraValidate ở
// createValidation.js (tạo thủ công) để 2 đường tạo đề nghị thanh toán không lệch luật nhau.
function normalizePaymentInstallmentsOverride(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  // Đề nghị thanh toán giờ LUÔN được tạo ở trạng thái NHÁP (xem startContractPayment()/startOfficePayment()
  // bên dưới) nên số tiền từng đợt CHƯA bắt buộc ngay lúc tạo — chỉ bắt buộc > 0 đúng lúc "Chuyển Xác Nhận
  // Thanh Toán" (xem submitPaymentRequest()), cùng khuôn nhánh NHÁP của editPaymentRequest().
  return raw.map(it => {
    const rawAmount = it?.amount;
    const n = (rawAmount === '' || rawAmount === null || rawAmount === undefined) ? NaN : Number(rawAmount);
    return {
      description: (it?.description || '').trim(), amount: Number.isFinite(n) ? n : null, dueDate: it?.dueDate || '',
      files: normalizePaymentRequestFiles(it?.files),
      confirmed: false, confirmedAt: null, confirmedBy: null, confirmFileUrl: null, confirmFileName: null, confirmFileType: null
    };
  });
}

// "Hồ Sơ Đề Nghị Thanh Toán" — multi-file đính kèm NGAY LÚC TẠO/LẬP đợt thanh toán (mọi nguồn: Hợp đồng/
// Mua Bán/Sửa Chữa/thủ công/kế toán tự tạo có nguồn), bắt buộc >=1 tệp trước khi "Chuyển Xác Nhận Thanh
// Toán" (submitPaymentRequest() bên dưới) — ĐẢO NGƯỢC lại so với thiết kế cũ (trước đây bắt buộc tệp ở
// bước xác nhận CUỐI, xem confirmPaymentInstallment()/confirmPaymentRequestLumpSum(), giờ 2 hàm đó KHÔNG
// còn đòi hỏi tệp gì nữa — quyết định nghiệp vụ mới, người dùng yêu cầu).
function normalizePaymentRequestFiles(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, 20) : [];
  assertUploadedFileUrlList(list, 'Hồ sơ đề nghị thanh toán');
  return list
    .filter(f => f && typeof f === 'object' && f.fileUrl && f.fileName)
    .map(f => ({ fileUrl: String(f.fileUrl), fileName: String(f.fileName).slice(0, 200), fileType: f.fileType ? String(f.fileType).slice(0, 100) : null }));
}

// Chuyển hợp đồng sang "Chờ thanh toán" + trả về BẢN NHÁP đề nghị thanh toán (CHƯA lưu — route gọi
// createForCollection('paymentRequests', ...) ngay sau khi mutatorFn này chạy xong, cùng khuôn với
// assignMinutesTasks()/insertMinutesTasks() ở routes/records.js).
// overrides (tuỳ chọn, {installments, title, skipManageGate, createAsPending}) — dùng khi kế toán tự
// khởi tạo đề nghị thanh toán CÓ NGUỒN Hợp đồng từ module Thanh Toán (xem POST
// /api/records/paymentRequests/from-source ở routes/records.js), cho phép sửa lại đợt thanh toán/tên
// đề nghị tham khảo từ hợp đồng trước khi gửi. skipManageGate=true bỏ qua canManageContractPayment() bên
// dưới — route from-source đã tự gác bằng paymentManage RIÊNG (kế toán tạo đề nghị có nguồn không nhất
// thiết thuộc đơn vị custodian của hợp đồng, khác hẳn nút "🧾 Lập Thanh Toán" ngay trong module Hợp Đồng
// vẫn PHẢI đúng đơn vị custodian). Các điều kiện còn lại (đã có Tài liệu ký đã duyệt, chưa thanh toán/đã
// thanh toán xong với hợp đồng Định kỳ) áp dụng như nhau cho CẢ 2 đường.
//
// createAsPending=true — CHỈ route from-source dùng (giữ NGUYÊN hành vi cũ 100%: tạo THẲNG PENDING, mỗi
// đợt bắt buộc có số tiền > 0 ngay từ khi tạo, qua normalizePaymentInstallmentsOverride() bên dưới).
// Ngược lại (route "🧾 Lập Thanh Toán" trong module Hợp Đồng gọi hàm này KHÔNG kèm overrides) tạo đề
// nghị ở trạng thái DRAFT (số tiền từng đợt CHƯA bắt buộc — chỉ bắt buộc khi bấm "Chuyển Xác Nhận Thanh
// Toán", xem submitPaymentRequest() bên dưới), rồi điều hướng người dùng sang sub-tab "🗂️ Quản Lý Thanh
// Toán" để tự lập/sửa các đợt thanh toán trước khi gửi duyệt.
// "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Cao): đề nghị
// thanh toán TỰ SINH từ Hợp đồng/Mua Bán/Sửa Chữa (startContractPayment()/startOfficePayment() bên dưới)
// tạo thẳng qua createForCollection() (routes/records.js createPaymentRequestsFromDraft()), KHÔNG đi qua
// CREATE_MODULE_CONFIGS.paymentRequests.extraValidate() (lib/createValidation.js — chỉ chạy cho nhánh tạo
// THỦ CÔNG qua POST /api/create/paymentRequests) nên trước đây KHÔNG BAO GIỜ có extraApprovalLevel/
// extraApprovalLayers dù admin đã cấu hình "Nhóm Phê Duyệt Cuối" cho PAYMENT — tính năng coi như "chết"
// với đúng use-case chính (executive cấp cao, thường không nằm trong bất kỳ paymentDeptWorkflows[dept]
// nào). `overrides` giờ CÓ THỂ mang thêm approvalLevel/selectedExtraApprovalLayerKeys/
// selectedExtraApprovalLayerMembers (client gửi từ "➕ Tạo Mới" > module Thanh Toán, chọn Loại Đề Nghị có
// nguồn — xem module-thanhtoan.js submitManualPaymentRequest(), route /paymentRequests/from-source) — xử
// lý CHUNG cho cả 2 nguồn (Hợp đồng/officeReqs) ở đây, tránh trùng lặp logic.
//
// 2 nút TẮT ("🧾 Lập Thanh Toán"/"💰 Chuyển Sang Thanh Toán" ngay tại Hợp đồng/officeReqs, không đi qua
// form nào) KHÔNG có cách nào thu thập lựa chọn — nếu tính năng đang BẬT cho PAYMENT, chặn hẳn 2 nút này
// (thay vì âm thầm bỏ qua như trước) và hướng người dùng sang "➕ Tạo Mới" (đã có đủ UI chọn lựa) thay vì
// cho tạo NHÁP thiếu lựa chọn rồi không có chỗ nào để bổ sung lại.
function applyExtraApprovalSelectionForPaymentStart(base, overrides, appData) {
  if (!appData) return;
  const groups = appData.extraApprovalGroups_PAYMENT || [];
  const levels = appData.extraApprovalLevels_PAYMENT || [];
  if (!groups.length || !levels.length) return;
  if (!overrides?.approvalLevel) {
    throw new HttpError(409, 'Quy trình Thanh Toán đang bật "Nhóm Phê Duyệt Cuối" — vui lòng dùng "➕ Tạo Mới" trong module Thanh Toán (chọn đúng Loại Đề Nghị) để chọn Cấp/Nhóm phê duyệt cuối cùng trước khi chuyển sang thanh toán, thay vì bấm nút này.');
  }
  const extraApproval = prepareExtraApprovalSelectionForCreate('PAYMENT', overrides, appData);
  if (extraApproval) {
    base.extraApprovalLevel = extraApproval.extraApprovalLevel;
    base.extraApprovalLayers = extraApproval.extraApprovalLayers;
  }
}

function startContractPayment(user, contract, overrides, allPaymentRequests, appData) {
  // Phụ lục có thể phát sinh thanh toán riêng (VD bổ sung khối lượng/giá trị) — chuyển sang thanh toán
  // độc lập với hợp đồng gốc, sourceId/sourceCode dưới đây luôn theo ĐÚNG bản ghi (gốc hay phụ lục)
  // đang gọi hàm này, nên "Xác nhận đề nghị thanh toán" hiện đúng 2 dòng tách biệt khi cả 2 cùng có đợt
  // thanh toán đang chờ.
  if (!overrides?.skipManageGate && !canManageContractPayment(user, contract)) throw new HttpError(403, 'Bạn không có quyền chuyển hợp đồng này sang thanh toán');
  if (!contract.signedFileUrl) throw new HttpError(409, 'Cần tải lên Tài liệu ký trước khi chuyển sang thanh toán');
  if (contract.signedFileStatus !== 'APPROVED') throw new HttpError(409, 'Tài liệu ký cần được phê duyệt trước khi chuyển sang thanh toán');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): requestContractPaymentTypeChange() ở trên chỉ chặn GỬI
  // yêu cầu đổi hình thức thanh toán MỚI khi đã có đề nghị thanh toán, nhưng KHÔNG có chiều ngược lại —
  // "Lập Thanh Toán" vẫn tạo được đề nghị thanh toán mới trong lúc đang có 1 yêu cầu đổi hình thức thanh
  // toán TREO CHỜ DUYỆT. Nếu yêu cầu đó sau đó được duyệt (approveContractPaymentTypeChange() ghi đè
  // contract.paymentType/paymentInstallments), đề nghị thanh toán vừa tạo vẫn giữ nguyên hình thức CŨ —
  // hợp đồng và đề nghị thanh toán đang chạy dở lệch hẳn hình thức thanh toán với nhau.
  if (contract.pendingPaymentTypeChange) {
    throw new HttpError(409, 'Hợp đồng đang có 1 yêu cầu đổi hình thức thanh toán chờ duyệt — vui lòng xử lý xong yêu cầu đó trước khi lập thanh toán');
  }
  // "Thanh toán định kỳ" — sau khi 1 chu kỳ đã HOÀN TẤT (DA_THANH_TOAN), cho phép bắt đầu chu kỳ MỚI
  // (contract.paymentType === 'PERIODIC', xem confirmPaymentInstallment()/routes/records.js ghi ngược
  // paymentStatus về CHUA_THANH_TOAN thay vì DA_THANH_TOAN như "Thanh toán 1 lần"). VẪN chặn cứng khi
  // đang có đề nghị thanh toán nào chưa PAID (1 chu kỳ đang dở dang) cho CẢ 2 loại — không cho mở đồng
  // thời 2 chu kỳ. v15.8: KHÔNG còn dựa vào paymentStatus === 'CHO_THANH_TOAN' để phát hiện "đang dở
  // dang" nữa (paymentStatus giờ chỉ đổi SAU khi duyệt xong, xem hasActivePaymentRequestForSource() ở
  // trên) — kiểm tra thẳng có đề nghị nào tham chiếu tới hợp đồng này mà chưa PAID hay không.
  const hasActiveRequest = hasActivePaymentRequestForSource(allPaymentRequests, 'CONTRACT', contract.id);
  const canStart = !hasActiveRequest && (contract.paymentStatus === 'CHUA_THANH_TOAN'
    || (contract.paymentType === 'PERIODIC' && contract.paymentStatus === 'DA_THANH_TOAN'));
  if (!canStart) {
    throw new HttpError(409, hasActiveRequest
      ? 'Hợp đồng đang có đề nghị thanh toán chưa hoàn tất — vui lòng xử lý xong (hoặc xoá) đề nghị đó trước khi chuyển sang thanh toán mới'
      : 'Hợp đồng không ở trạng thái chưa thanh toán');
  }
  // paymentStatus KHÔNG còn đổi ngay ở đây nữa — sẽ được ghi CHO_THANH_TOAN khi đề nghị thanh toán vừa
  // tạo ra ở đây duyệt xong (routes/workflow.js, transition COMPLETED của module paymentRequests).
  const overrideInstallments = normalizePaymentInstallmentsOverride(overrides?.installments);
  const planned = overrideInstallments || buildPaymentInstallments(contract.paymentInstallments, contract.amount, 'Thanh toán toàn bộ giá trị hợp đồng');
  const installments = limitInstallmentsForStart('CONTRACT', contract, allPaymentRequests, planned, !!overrideInstallments); // v33.40
  const usesPlan = !overrideInstallments && installments === planned;
  const base = {
    sourceModule: 'CONTRACT', sourceId: contract.id, sourceCode: contract.code,
    // Đề nghị thanh toán mang dept của ĐƠN VỊ CUSTODIAN (đơn vị đang thao tác chuyển sang thanh toán,
    // đã xác thực qua canManageContractPayment() ở trên) — không phải contract.dept gốc, để kế toán
    // thấy đúng đơn vị chịu trách nhiệm theo dõi khoản thanh toán này. Fallback "|| contract.dept" cho
    // hồ sơ cũ trước khi có custodianDept (xem giải thích ở canManageContractPayment()).
    dept: contract.custodianDept || contract.dept,
    title: (overrides?.title && String(overrides.title).trim()) || contract.title,
    // sourcePaymentType — CHỤP LẠI đúng lúc tạo (contract.paymentType || null) chế độ xác nhận thanh toán
    // của đề nghị này: 'ONE_TIME' -> xác nhận TOÀN BỘ 1 lần (lump-sum, xem confirmPaymentRequestLumpSum()),
    // 'PERIODIC'/null (hợp đồng cũ chưa từng có paymentType) -> mỗi đợt tự đi hết quy trình riêng (splitPaymentDraftsByInstallment()).
    // CHỤP LẠI (không tra contract.paymentType lại mỗi lần) để nếu hợp đồng đổi paymentType SAU KHI đề
    // nghị đã tạo thì đề nghị ĐANG CHỜ XỬ LÝ không bị đổi luật xác nhận giữa chừng.
    sourcePaymentType: contract.paymentType || null,
    customData: overrides?.customData || null,
    createdBy: user.username, createdByName: user.name, createdAt: nowVN()
  };
  applyExtraApprovalSelectionForPaymentStart(base, overrides, appData);
  // "Thanh toán 1 lần" (ONE_TIME) — GIỮ NGUYÊN 100% hành vi cũ: 1 bản ghi duy nhất, 1 bộ "Hồ Sơ Đề Nghị
  // Thanh Toán" chung, xác nhận lump-sum 1 lần cho toàn bộ các đợt (xem confirmPaymentRequestLumpSum()).
  if (base.sourcePaymentType === 'ONE_TIME') {
    return {
      ...base,
      // amount đi theo TỔNG các đợt thực tế gửi lên khi có override (khớp luật tạo thủ công) — không
      // còn khoá cứng contract.amount, vì override cho phép kế toán khai lại khác giá trị tham khảo gốc.
      // Vẫn CHO PHÉP lệch (không chặn) nhưng phải cảnh báo rõ cho người duyệt — xem amountMismatchesSource
      // bên dưới, giữ nguyên referenceAmount (giá trị hợp đồng gốc) để client tự so sánh/hiển thị.
      amount: usesPlan ? contract.amount : installments.reduce((s, it) => s + (it.amount || 0), 0),
      referenceAmount: contract.amount,
      amountMismatchesSource: !usesPlan
        ? Math.abs(installments.reduce((s, it) => s + (it.amount || 0), 0) - contract.amount) > 1
        : false,
      installments,
      // "Hồ Sơ Đề Nghị Thanh Toán" (multi-file) — đính kèm khi còn NHÁP (editPaymentRequest()), bắt buộc
      // >=1 tệp lúc "Chuyển Xác Nhận Thanh Toán" (submitPaymentRequest()) — xem normalizePaymentRequestFiles().
      requestFiles: normalizePaymentRequestFiles(overrides?.requestFiles),
      cycleGroupId: null, cycleIndex: null, cycleTotal: null,
      // LUÔN tạo NHÁP (currentStep/history chỉ khởi tạo THẬT lúc submitPaymentRequest(), DRAFT -> PENDING).
      status: 'DRAFT', currentStep: 0, history: []
    };
  }
  // Thanh toán định kỳ/hợp đồng cũ chưa có paymentType — MỖI ĐỢT tự đi hết quy trình riêng (đính kèm hồ
  // sơ riêng, gửi duyệt riêng, xác nhận riêng) — xem splitPaymentDraftsByInstallment() bên dưới.
  return splitPaymentDraftsByInstallment(base, installments);
}

// "Mỗi đợt tự đi hết quy trình riêng" (quyết định nghiệp vụ MỚI, xác nhận với người dùng qua
// AskUserQuestion) — tách MỖI đợt thanh toán thành 1 bản ghi paymentRequests TOP-LEVEL riêng biệt, thay
// vì lồng trạng thái riêng cho từng đợt bên trong 1 bản ghi (phương án đó đòi hỏi sửa lib/workflowEngine.js
// — hạ tầng dùng CHUNG cho rất nhiều module khác, quá rủi ro). Mỗi bản ghi tách ra đi qua NGUYÊN VẸN,
// KHÔNG sửa gì, luồng DRAFT (đính kèm "Hồ Sơ Đề Nghị Thanh Toán" riêng) -> submitPaymentRequest() (gửi
// duyệt riêng) -> duyệt theo phòng (workflowEngine, cùng dept nên cấu hình duyệt giống hệt nhau giữa các
// đợt) -> confirmPaymentInstallment() (xác nhận riêng) — 100% tái dùng code đã có, không sửa gì thêm.
// cycleGroupId (chung 1 UUID cho cả lô)/cycleIndex (1-based)/cycleTotal (N) — dùng để hiển thị "Đợt X/Y"
// gộp nhóm ở client, và để isCycleGroupFullyResolved() bên dưới biết khi nào CẢ lô đã xong (chỉ lúc đó
// mới được ghi ngược paymentStatus về bản ghi nguồn — xem routes/records.js).
function splitPaymentDraftsByInstallment(base, installments) {
  const cycleGroupId = randomUUID();
  const cycleTotal = installments.length;
  return installments.map((inst, i) => ({
    ...base,
    amount: inst.amount || 0,
    // referenceAmount/amountMismatchesSource (so tổng các đợt với giá trị nguồn) không còn ý nghĩa khi
    // MỖI đợt là 1 bản ghi riêng biệt (không có "tổng các đợt" để so nữa) — bỏ, không phải thiếu sót.
    referenceAmount: null,
    amountMismatchesSource: false,
    installments: [inst],
    // Mỗi đợt tự đính kèm "Hồ Sơ Đề Nghị Thanh Toán" RIÊNG (yêu cầu nghiệp vụ chính của thay đổi này) —
    // luôn khởi tạo rỗng, KHÔNG kế thừa overrides?.requestFiles (nếu có, đó là bộ tệp CHUNG cho cả lô cũ,
    // không còn khớp mô hình mới).
    requestFiles: [],
    cycleGroupId, cycleIndex: i + 1, cycleTotal,
    status: 'DRAFT', currentStep: 0, history: []
  }));
}

// Cả lô ("chu kỳ") thanh toán đã HOÀN TẤT (mọi bản ghi cùng cycleGroupId đều PAID) hay chưa — dùng để gác
// việc ghi ngược paymentStatus về bản ghi nguồn (Hợp đồng/officeReqs) khi 1 đợt trong lô vừa PAID/bị xoá
// (xem routes/records.js) — KHÔNG được ghi ngược ngay khi mới 1 đợt xong trong khi các đợt anh em (sibling)
// khác của CÙNG lô vẫn còn dang dở, nếu không nguồn sẽ bị đánh dấu "đã xong"/"mở lại chu kỳ mới" sớm.
// pr không có cycleGroupId (ONE_TIME, hoặc thủ công không qua nguồn) -> luôn coi là đã hoàn tất (hành vi
// cũ, mỗi bản ghi tự đứng riêng, không có khái niệm lô).
function isCycleGroupFullyResolved(pr, allPaymentRequests) {
  if (!pr?.cycleGroupId) return true;
  const list = Array.isArray(allPaymentRequests) ? allPaymentRequests : [];
  return !list.some(other => other.id !== pr.id && other.cycleGroupId === pr.cycleGroupId && other.status !== 'PAID');
}

// Upload "Tài liệu ký" + bấm nút "Thanh toán" cho officeReqs (Mua Bán/Sửa Chữa, module "Tổng Hợp") —
// cùng khuôn với uploadContractSignedFile()/startContractPayment() ở trên, chỉ khác phạm vi quyền:
// officeCreate + đúng cờ theo subType (officeBuy/officeFix).
//
// LÀM GỌN (10/2026, "6-module", đã xác nhận — RÀ SOÁT KỸ vì ảnh hưởng trực tiếp đến quyền thanh toán):
// officeCreate giờ là quyền PHẲNG (boolean) — scopeAllows(user, user.perms?.officeCreate, dept) CŨ đọc
// {all,depts} để xác định phạm vi; {all:true} cho phép quản lý thanh toán đề xuất văn phòng của BẤT KỲ
// phòng ban nào. Từ nay officeCreate CHỈ còn ý nghĩa "có quyền tạo đề xuất văn phòng" (luôn tự khoá
// đúng phòng ban CHÍNH MÌNH, forceOwnDept) — KHÔNG còn khái niệm "phạm vi" riêng để truyền cho
// scopeAllows(). officeReqs KHÔNG có khái niệm custodianDept (khác Hợp Đồng — không ai "giao" đề xuất
// văn phòng cho đơn vị khác theo dõi), nên công thức đơn giản hơn: giữ officeCreate (đang giữ cờ này)
// VÀ item.dept CHÍNH LÀ phòng ban của người gọi — scopeAllows(user, {}, dept) dùng đúng nhánh "cùng
// phòng là được" có sẵn để kiểm phần dept, cộng thêm check officeCreate tường minh (nếu bỏ qua check
// này, BẤT KỲ ai cùng phòng ban với đề xuất — kể cả không hề có quyền tạo đề xuất văn phòng nào — cũng
// quản lý được thanh toán, NỚI RỘNG quyền so với trước).
function canManageOfficePayment(user, item) {
  const flag = OFFICE_SUBTYPE_TO_PERM_FLAG[item.subType];
  return !!(user.perms?.admin || (user.perms?.officeCreate && scopeAllows(user, {}, item.dept) && (!flag || user.perms?.[flag])));
}

function uploadOfficeSignedFile(payload, user, item, allPaymentRequests) {
  if (!canManageOfficePayment(user, item)) throw new HttpError(403, 'Bạn không có quyền tải lên tài liệu ký cho đề xuất này');
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Đề xuất chưa được phê duyệt xong');
  // Khác Hợp đồng (có quy trình duyệt riêng cho Tài liệu ký, khoá lại khi signedFileStatus==='APPROVED'),
  // officeReqs không có bước duyệt phụ cho tài liệu ký — tệp gắn vào là dùng làm căn cứ thanh toán ngay.
  // Vẫn cho tải lại/sửa TRƯỚC KHI bắt đầu chuyển sang thanh toán (paymentStatus vẫn CHUA_THANH_TOAN, vd
  // lỡ chọn nhầm tệp), nhưng khoá cứng ngay khi đã "Chuyển Sang Thanh Toán" hoặc đã thanh toán xong —
  // trước đây không có điều kiện này, tệp căn cứ thanh toán bị thay được ngay cả sau khi tiền đã giải
  // ngân xong (paymentStatus === 'DA_THANH_TOAN'). "|| hasActivePaymentRequestForSource(...)" — v15.8:
  // paymentStatus giờ chỉ đổi SAU khi duyệt xong nên cần thêm điều kiện này để vẫn khoá được trong lúc
  // đề nghị đang DRAFT/PENDING/NEED_INFO (paymentStatus lúc đó vẫn còn CHUA_THANH_TOAN).
  if (item.signedFileUrl && (item.paymentStatus !== 'CHUA_THANH_TOAN' || hasActivePaymentRequestForSource(allPaymentRequests, item.subType, item.id))) {
    throw new HttpError(409, 'Đã chuyển sang thanh toán — không thể thay đổi Tài liệu ký nữa');
  }
  const { fileName, fileType, fileUrl } = payload || {};
  if (!fileName || !fileUrl) throw new HttpError(400, 'Thiếu tệp tài liệu ký');
  assertUploadedFileUrl(fileUrl, 'Tài liệu ký');
  item.signedFileName = fileName;
  item.signedFileType = fileType;
  item.signedFileUrl = fileUrl;
  item.signedUploadedBy = user.username;
  item.signedUploadedAt = nowVN();
  return item;
}

// overrides — cùng ý nghĩa như startContractPayment() ở trên (skipManageGate bỏ qua canManageOfficePayment()).
function startOfficePayment(user, item, overrides, allPaymentRequests, appData) {
  if (!overrides?.skipManageGate && !canManageOfficePayment(user, item)) throw new HttpError(403, 'Bạn không có quyền chuyển đề xuất này sang thanh toán');
  if (!item.signedFileUrl) throw new HttpError(409, 'Cần tải lên Tài liệu ký trước khi chuyển sang thanh toán');
  // v15.8: paymentStatus giờ chỉ đổi SAU khi duyệt xong (không còn ngay lúc tạo NHÁP ở dưới) — thêm điều
  // kiện "chưa có đề nghị thanh toán nào đang dở dang" để vẫn chặn mở đồng thời 2 chu kỳ như cũ.
  const hasActiveRequest = hasActivePaymentRequestForSource(allPaymentRequests, item.subType, item.id);
  if (item.paymentStatus !== 'CHUA_THANH_TOAN' || hasActiveRequest) {
    throw new HttpError(409, hasActiveRequest
      ? 'Đề xuất đang có đề nghị thanh toán chưa hoàn tất — vui lòng xử lý xong (hoặc xoá) đề nghị đó trước khi chuyển sang thanh toán mới'
      : 'Đề xuất không ở trạng thái chưa thanh toán');
  }
  // paymentStatus KHÔNG còn đổi ngay ở đây nữa — sẽ được ghi CHO_THANH_TOAN khi đề nghị thanh toán vừa
  // tạo ra ở đây duyệt xong (routes/workflow.js, transition COMPLETED của module paymentRequests).
  const overrideInstallments = normalizePaymentInstallmentsOverride(overrides?.installments);
  const planned = overrideInstallments || buildPaymentInstallments(null, item.amount, 'Thanh toán toàn bộ giá trị đề xuất');
  const installments = limitInstallmentsForStart(item.subType, item, allPaymentRequests, planned, !!overrideInstallments); // v33.40
  const base = {
    sourceModule: item.subType, sourceId: item.id, sourceCode: item.code,
    dept: item.dept,
    title: (overrides?.title && String(overrides.title).trim()) || item.title,
    // officeReqs KHÔNG có khái niệm paymentType (Mua Bán/Sửa Chữa/Đầu Tư không có "1 lần"/"định kỳ") ->
    // sourcePaymentType luôn null -> LUÔN tách mỗi đợt thành 1 quy trình riêng như "Thanh toán định kỳ"
    // (xem splitPaymentDraftsByInstallment() ở trên) — officeReqs chưa từng có khái niệm ONE_TIME.
    sourcePaymentType: null,
    customData: overrides?.customData || null,
    createdBy: user.username, createdByName: user.name, createdAt: nowVN()
  };
  applyExtraApprovalSelectionForPaymentStart(base, overrides, appData);
  return splitPaymentDraftsByInstallment(base, installments);
}

// ===================== THANH TOÁN (module "Tổng Hợp" > "Thanh toán") =====================
// Vòng đời: PENDING (sửa được) -> [NEED_INFO (sửa được)] -> APPROVED (xác nhận từng đợt) -> PAID
// (khoá cứng, không sửa/xoá/huỷ được — đúng yêu cầu nghiệp vụ). PAID ghi ngược paymentStatus =
// DA_THANH_TOAN về đúng bản ghi nguồn (Hợp đồng/officeReqs) nếu có sourceModule/sourceId — xem
// routes/records.js (2 lần khoá bản ghi tuần tự: paymentRequests rồi tới bản ghi nguồn).
// 'amount' KHÔNG nằm trong danh sách này: editPaymentRequest() LUÔN tính lại pr.amount = Σ số tiền các
// đợt ngay sau vòng gán bên dưới, nên giá trị "amount" client gửi lên chắc chắn bị ghi đè — liệt kê nó ở
// đây chỉ gây hiểu nhầm là "sửa được số tiền tổng độc lập với các đợt". Bỏ đi là dọn dẹp, KHÔNG đổi hành
// vi (kết quả pr.amount trước/sau y hệt).
const PAYMENT_EDITABLE_FIELDS = ['title', 'dept', 'installments'];

function canManagePaymentRequests(user) {
  return !!(user.perms?.admin || user.perms?.paymentManage);
}

// canConfirmPaymentRequest() (10/2026, theo yêu cầu người dùng): quyền MỚI paymentConfirm, TÁCH RIÊNG
// khỏi paymentManage — CHỈ dùng cho 2 hành động "Xác nhận thanh toán" bên dưới (confirmPaymentInstallment/
// confirmPaymentRequestLumpSum), KHÔNG đụng tới canManagePaymentRequests() (vẫn gác Tạo/Sửa/Duyệt/Yêu
// cầu bổ sung/Xoá/vào module như cũ). Người có paymentManage TỰ ĐỘNG có luôn quyền xác nhận (không cần
// tick thêm paymentConfirm) — paymentConfirm chỉ để cấp RIÊNG quyền xác nhận cho người KHÔNG có
// paymentManage. Mirror public/js/core.js canConfirmPaymentRequestClient(), sửa 1 bên phải sửa cả 2 bên.
function canConfirmPaymentRequest(user) {
  return !!(user.perms?.admin || user.perms?.paymentManage || user.perms?.paymentConfirm);
}

// Người tạo (createdBy) SỬA được chính đề nghị của mình lúc còn NHÁP — cùng lý do người custodian bấm
// "🧾 Lập Thanh Toán" ở module Hợp Đồng (canManageContractPayment(), theo contractCreate scope, KHÔNG
// nhất thiết có paymentManage) vẫn cần tự lập/sửa các đợt thanh toán ở sub-tab "🗂️ Quản Lý Thanh Toán"
// TRƯỚC KHI gửi cho kế toán/phòng ban duyệt — kế toán (paymentManage) vẫn sửa được MỌI đề nghị như cũ.
function canEditPaymentRequest(user, pr) {
  return canManagePaymentRequests(user) || pr.createdBy === user.username;
}

// appData (tuỳ chọn, caller tự đọc sẵn — xem routes/records.js POST /paymentRequests/:id/edit): CHỈ dùng
// để đối chiếu 'dept' MỚI với danh mục phòng ban/siêu thị thật, cùng khuôn custodianDept ở editContract().
// v33.40 — nội dung người duyệt đã đọc: đổi bất cứ phần nào trong này thì phải duyệt lại từ bước 1.
function paymentContentParts(pr) {
  const files = list => (Array.isArray(list) ? list : []).map(f => f?.fileUrl).filter(Boolean);
  const its = Array.isArray(pr.installments) ? pr.installments : [];
  return {
    'tiêu đề': String(pr.title || '').trim(),
    'phòng ban': pr.dept || '',
    'các đợt thanh toán': JSON.stringify(its.map(it => [String(it.description || '').trim(), Number(it.amount) || 0, it.dueDate || ''])),
    'hồ sơ đính kèm': JSON.stringify([files(pr.requestFiles), its.map(it => files(it.files))])
  };
}
const paymentAmountOf = pr => (pr.installments || []).reduce((s, it) => s + (Number(it?.amount) || 0), 0);

// ctx (v33.40): { source, allPaymentRequests } để đối chiếu số tiền với giá trị đã duyệt, xem lib/paymentRules.js.
function editPaymentRequest(payload, user, pr, appData, ctx) {
  const isDraft = pr.status === 'DRAFT';
  const isReturned = pr.status === 'NEED_INFO' || pr.status === 'REJECTED';
  const before = paymentContentParts(pr);
  const amountBefore = paymentAmountOf(pr);
  // v33.40: người lập được tự bổ sung và gửi lại khi bị trả về hoặc từ chối, không cần quyền quản lý.
  if (!(isDraft || isReturned ? canEditPaymentRequest(user, pr) : canManagePaymentRequests(user))) {
    throw new HttpError(403, 'Bạn không có quyền sửa đề nghị thanh toán');
  }
  if (!['PENDING', 'NEED_INFO', 'REJECTED', 'DRAFT'].includes(pr.status)) throw new HttpError(409, 'Đề nghị thanh toán không còn ở trạng thái được sửa');
  // Khớp đúng luật lúc TẠO (xem createValidation.js CREATE_MODULE_CONFIGS.paymentRequests) — "Cần ít
  // nhất 1 đợt thanh toán" chỉ được kiểm tra lúc tạo, chưa từng được kiểm tra lại lúc sửa: xoá hết các
  // đợt trong form Sửa rồi lưu để lại 1 đề nghị thanh toán installments=[] amount=0, không đợt nào để
  // xác nhận (confirmPaymentInstallment() không có gì lặp qua) -> đề nghị thanh toán kẹt vĩnh viễn ở
  // APPROVED, không bao giờ tự chuyển PAID được.
  // Số tiền từng đợt CHỈ bắt buộc > 0 khi KHÔNG còn là NHÁP (PENDING/NEED_INFO) — đúng quyết định nghiệp
  // vụ đã chốt: "Nhập và ấn lưu thì không cần nhập số tiền, nhưng khi chuyển xác nhận thanh toán cần nhập
  // số tiền mới gửi được" — lúc còn DRAFT được LƯU với số tiền để trống (null), chỉ bắt buộc đủ số tiền
  // tại đúng thời điểm bấm "Chuyển Xác Nhận Thanh Toán" (xem submitPaymentRequest() bên dưới).
  if (payload.installments !== undefined) {
    const installments = Array.isArray(payload.installments) ? payload.installments : [];
    if (!installments.length) throw new HttpError(400, 'Cần ít nhất 1 đợt thanh toán');
    if (!isDraft && installments.some(it => !(Number(it?.amount) > 0))) {
      throw new HttpError(400, 'Mỗi đợt thanh toán phải có số tiền lớn hơn 0');
    }
    // Đề nghị đã bị TÁCH theo lô (pr.cycleGroupId, xem splitPaymentDraftsByInstallment()) — mỗi bản ghi
    // ĐÚNG 1 đợt, tự đi hết quy trình riêng. Không cho sửa thành nhiều/không đợt, phá vỡ bất biến "1 bản
    // ghi = 1 đợt" mà isCycleGroupFullyResolved() và toàn bộ luồng xác nhận riêng dựa vào.
    if (pr.cycleGroupId && installments.length !== 1) {
      throw new HttpError(400, 'Đề nghị thanh toán theo đợt (đã tách riêng) chỉ có đúng 1 đợt thanh toán, không thể thêm/bớt đợt ở đây');
    }
  }
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/.../Thanh Toán", mức Cao): 'dept' quyết định
  // TOÀN BỘ quy trình duyệt của đề nghị (paymentDeptWorkflows — tra ĐỘNG mỗi lượt duyệt, KHÔNG snapshot,
  // xem MODULE_CONFIGS.paymentRequests ở lib/workflowEngine.js) nhưng trước đây (a) không hề được đối
  // chiếu với danh mục phòng ban thật (cả lúc TẠO lẫn lúc SỬA), (b) đổi được GIỮA CHỪNG quy trình duyệt
  // mà KHÔNG invalidate lịch sử/reset bước — chỉ nhánh payload.installments mới làm việc đó. Hệ quả: hồ
  // sơ đã qua bước 1-2 của phòng ban A bị chuyển sang phòng ban B rồi được duyệt tiếp từ ĐÚNG bước đang
  // dở dang, tức là hoàn tất chuỗi duyệt của B mà người duyệt bước đầu của B chưa từng thấy hồ sơ.
  const deptChanged = payload.dept !== undefined && payload.dept !== pr.dept;
  if (deptChanged) {
    const validDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
    if (validDepts.size && !validDepts.has(payload.dept)) {
      throw new HttpError(400, `Phòng ban không hợp lệ: ${payload.dept}`);
    }
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): submitPaymentRequest() đã chặn gửi đi khi
    // bước 1 không resolve ra người duyệt nào (xem khối kiểm tra ở hàm đó), nhưng đổi 'dept' NGAY LÚC
    // ĐANG PENDING/NEED_INFO (đề nghị đã gửi đi từ trước, xem chú thích ở trên) lại không được kiểm tra
    // lại — đổi sang 1 phòng ban CHƯA cấu hình quy trình duyệt sẽ đẩy đề nghị (đã tự reset currentStep=1
    // ở khối bên dưới) vào ngõ cụt PENDING vĩnh viễn y hệt lỗ hổng submitPaymentRequest() từng có.
    if (!isDraft && appData) {
      // LỖI ĐÃ VÁ (10/2026, theo yêu cầu người dùng "chặn gửi nếu chưa có người duyệt, loại trừ cả tài
      // khoản disable/nghỉ việc"): TRƯỚC ĐÂY dùng resolveWorkflowStepApprovers() — chỉ kiểm ĐÚNG bước 1
      // và KHÔNG lọc tài khoản đã bị khoá/nghỉ việc (chỉ mode "Theo vị trí" tự lọc, mode "PEOPLE" chọn
      // tay thì không) — 1 phòng ban cấu hình đúng 1 người duyệt bước 1 nhưng người đó đã bị khoá tài
      // khoản vẫn "qua được" chặn này, rồi treo thật khi tới lúc duyệt. findMissingApproverStep()
      // (lib/workflowEngine.js) kiểm TOÀN BỘ các bước của quy trình (không chỉ bước 1) + lọc active.
      const { findMissingApproverStep } = require('./workflowEngine'); // require trễ — tránh vòng lặp
      const missing = findMissingApproverStep('paymentRequests', { ...pr, dept: payload.dept }, appData);
      if (missing) {
        const message = `Phòng ban "${payload.dept}" — Bước ${missing.order} (${missing.name}) của quy trình duyệt Đề Nghị Thanh Toán chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại) — đổi sang phòng ban này sẽ không ai duyệt được. Vui lòng liên hệ Quản Trị Viên cấu hình tại Hệ Thống > Quy Trình Duyệt trước khi đổi.`;
        notifyAdminsNoApprover(appData, 'Đề Nghị Thanh Toán', user, message);
        throw new HttpError(409, message);
      }
    }
  }
  const oldInstallments = Array.isArray(pr.installments) ? pr.installments : [];
  for (const field of PAYMENT_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) pr[field] = payload[field];
  }
  // requestFiles ("Hồ Sơ Đề Nghị Thanh Toán") cần chuẩn hoá/kiểm tra URL riêng (assertUploadedFileUrlList)
  // nên KHÔNG gán thẳng qua vòng lặp PAYMENT_EDITABLE_FIELDS ở trên như title/dept/installments.
  if (payload.requestFiles !== undefined) {
    pr.requestFiles = normalizePaymentRequestFiles(payload.requestFiles);
  }
  // Khớp đúng ràng buộc lúc TẠO (createValidation.js paymentRequests.extraValidate) — sửa xoá trắng
  // tiêu đề trước đây không bị chặn, để lại hồ sơ khó nhận diện trong danh sách chờ duyệt.
  if (payload.title !== undefined) {
    pr.title = String(pr.title || '').trim();
    if (!pr.title) throw new HttpError(400, 'Vui lòng nhập tiêu đề đề nghị thanh toán');
  }
  if (Array.isArray(pr.installments)) {
    // v33.40: form gửi kèm tệp từng đợt. Bản giao diện cũ còn mở không gửi (files undefined): giữ tệp của đợt cùng mô tả.
    pr.installments = pr.installments.map((it, i) => {
      if (it && it.files === undefined) {
        const same = o => String(o?.description || '').trim() === String(it.description || '').trim();
        it = { ...it, files: (same(oldInstallments[i]) ? oldInstallments[i] : oldInstallments.find(same))?.files };
      }
      // DRAFT: số tiền để trống/không hợp lệ -> lưu null (rõ ràng "chưa nhập", KHÁC 0 đồng thật) — ép về
      // 0 như trước sẽ không phân biệt được "chưa nhập" với "khai 0 đồng", làm sai lệch tổng hiển thị.
      let amount;
      if (isDraft) {
        const raw = it?.amount;
        const n = (raw === '' || raw === null || raw === undefined) ? NaN : Number(raw);
        amount = Number.isFinite(n) ? n : null;
      } else {
        amount = Number(it?.amount) || 0;
      }
      // files — "Hồ Sơ Đề Nghị Thanh Toán" riêng theo TỪNG đợt (xem buildPaymentInstallments()) — phải
      // chuẩn hoá/kiểm tra URL lại ở ĐÂY (không chỉ tin nguyên payload gửi lên) như mọi field tệp khác.
      return { description: (it?.description || '').trim(), amount, dueDate: it?.dueDate || '', files: normalizePaymentRequestFiles(it?.files), confirmed: false, confirmedAt: null, confirmedBy: null, confirmFileUrl: null, confirmFileName: null, confirmFileType: null };
    });
    pr.amount = pr.installments.reduce((sum, it) => sum + (it.amount || 0), 0);
    // Đề nghị có nguồn (từ Hợp đồng/Mua Bán/Sửa Chữa) mang sẵn referenceAmount — sửa lại đợt ở đây cũng
    // phải tính lại cờ cảnh báo lệch giá trị nguồn, không chỉ lúc tạo (startContractPayment()/
    // startOfficePayment() ở trên) — nếu không, sửa xong tổng lệch xa hơn mà cờ cũ (đúng lúc tạo) vẫn
    // hiện "khớp", đánh lừa người duyệt.
    if (pr.referenceAmount != null) {
      pr.amountMismatchesSource = Math.abs(pr.amount - pr.referenceAmount) > 1;
    }
  }
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: sửa installments/amount khi ĐANG GIỮA CHỪNG quy trình duyệt
  // (PENDING đã có 1+ bước duyệt xong, hoặc NEED_INFO còn giữ lại lịch sử duyệt dở dang từ trước — xem
  // requestPaymentInfo() ở trên, nhánh PENDING giữ nguyên currentStep/history) trước đây KHÔNG đánh dấu
  // invalidated các lượt "APPROVED" cũ/reset currentStep — người duyệt bước SAU vẫn duyệt tiếp trên số
  // liệu MỚI dựa vào các bước TRƯỚC đã duyệt trên số liệu CŨ, khiến đề nghị được duyệt xong với nội dung
  // chưa từng được đúng người duyệt bước đầu xác nhận. Khớp đúng khuôn REQUEST_CHANGES/RESOLVE_FILE_PROPOSAL/
  // requestPaymentInfo() (nhánh APPROVED) — chỉ cần khi THẬT SỰ có sửa đợt thanh toán (payload.installments),
  // không đụng khi chỉ sửa title/dept (không ảnh hưởng số tiền đang chờ duyệt).
  // deptChanged (xem chú thích ở trên) kéo theo ĐỔI HẲN bộ người duyệt -> phải reset y hệt nhánh
  // installments, không chỉ khi số tiền đổi.
  const after = paymentContentParts(pr);
  const changed = Object.keys(after).filter(k => after[k] !== before[k]);
  if (!isDraft && (payload.installments !== undefined || deptChanged || changed.length || pr.status === 'REJECTED')) {
    (pr.history || []).forEach(h => { if (h.action === 'APPROVED' || h.action === 'REJECTED') h.invalidated = true; });
    pr.currentStep = 1;
  }
  if (!isDraft && changed.length) {
    pr.editHistory = [...(pr.editHistory || []), {
      by: user.username, byName: user.name, at: nowVN(), changed,
      amountBefore, amountAfter: paymentAmountOf(pr)
    }].slice(-50);
  }
  applyPaymentLimit(pr, ctx, { enforce: !isDraft, reason: payload.overLimitReason });
  // NHÁP lưu lại vẫn giữ nguyên NHÁP (nút "💾 Lưu" — chưa gửi duyệt); PENDING/NEED_INFO sửa xong luôn
  // quay lại PENDING như hành vi cũ (NEED_INFO -> "Sửa & Gửi Lại" tự động gửi lại hàng chờ duyệt).
  if (!isDraft) pr.status = 'PENDING';
  return pr;
}

// Gửi đề nghị thanh toán còn NHÁP đi duyệt (DRAFT -> PENDING) — ĐÚNG thời điểm DUY NHẤT số tiền từng đợt
// bị bắt buộc phải > 0 (quyết định nghiệp vụ đã chốt, xem editPaymentRequest() ở trên). Từ đây khởi tạo
// currentStep/history để đề nghị đi vào ĐÚNG quy trình duyệt theo bước/phòng ban (paymentDeptWorkflows,
// xem lib/workflowEngine.js MODULE_CONFIGS.paymentRequests) — không snapshot trước, luôn tra cấu hình
// admin MỚI NHẤT mỗi lần duyệt (cùng khuôn contractsSignedFile/Xe/Mua Bán/VPP).
// appData (tuỳ chọn, caller tự đọc sẵn — xem routes/records.js POST /paymentRequests/:id/submit): dùng
// để tra TRƯỚC quy trình duyệt của phòng ban (paymentDeptWorkflows) và CHẶN gửi khi bước 1 không resolve
// ra người duyệt nào — xem khối kiểm tra ở cuối hàm.
function submitPaymentRequest(user, pr, appData, ctx) {
  if (!canEditPaymentRequest(user, pr)) throw new HttpError(403, 'Bạn không có quyền gửi duyệt đề nghị thanh toán này');
  if (pr.status !== 'DRAFT') throw new HttpError(409, 'Đề nghị thanh toán không ở trạng thái nháp, không thể chuyển xác nhận thanh toán');
  if (!String(pr.title || '').trim()) throw new HttpError(400, 'Vui lòng nhập tiêu đề đề nghị thanh toán');
  const installments = Array.isArray(pr.installments) ? pr.installments : [];
  if (!installments.length) throw new HttpError(400, 'Cần ít nhất 1 đợt thanh toán trước khi chuyển xác nhận thanh toán');
  const missingOrdinals = installments
    .map((it, idx) => (Number(it?.amount) > 0 ? null : idx + 1))
    .filter(n => n !== null);
  if (missingOrdinals.length) {
    throw new HttpError(400, `Vui lòng nhập số tiền lớn hơn 0 cho đợt thanh toán số: ${missingOrdinals.join(', ')} trước khi chuyển xác nhận thanh toán`);
  }
  // "Hồ Sơ Đề Nghị Thanh Toán" (multi-file, đính kèm qua editPaymentRequest() lúc còn NHÁP) — 10/2026,
  // theo đúng yêu cầu người dùng "giữ logic cũ": KHÔNG còn bắt buộc đính kèm ở bước gửi duyệt này nữa
  // (requestFiles vẫn TUỲ CHỌN, người lập có thể đính kèm tham khảo nếu muốn) — tệp CHỨNG TỪ đã chi bắt
  // buộc trở lại đúng ở bước xác nhận CUỐI (xem confirmPaymentInstallment()/confirmPaymentRequestLumpSum()
  // bên dưới, mỗi đợt/lần xác nhận phải kèm 1 tệp chứng từ riêng). Đã từng bị đảo ngược ở 1 đợt trước (xem
  // lịch sử git commit "Đảo ngược logic đính kèm Hồ Sơ Đề Nghị Thanh Toán") — người dùng xác nhận lại đó
  // KHÔNG phải ý muốn, phục hồi đúng thiết kế gốc.
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "…/Thanh Toán", mức Trung bình — "gửi vào ngõ cụt"):
  // appData.paymentDeptWorkflows mặc định RỖNG ({} ở defaults.js) và module này khai disallowReject:true
  // (không Từ chối được qua engine), xoá thì chỉ admin — nên 1 đề nghị gửi đi khi phòng ban CHƯA được
  // admin cấu hình quy trình duyệt sẽ kẹt PENDING VĨNH VIỄN, không ai duyệt/từ chối/rút lại được. Client
  // chỉ cảnh báo MỀM ở màn Xem Trước, không chặn lúc gửi. Chặn ngay tại đây (điểm gác THẬT) với thông
  // điệp nói rõ phải làm gì, thay vì để hồ sơ rơi vào ngõ cụt.
  if (appData) {
    // Nâng cấp (10/2026): kiểm TOÀN BỘ các bước của quy trình (không chỉ bước 1) + lọc active — xem chú
    // thích đầy đủ ở khối tương tự tại editPaymentRequest() (deptChanged) phía trên.
    const { findMissingApproverStep } = require('./workflowEngine'); // require trễ — tránh vòng lặp
    const missing = findMissingApproverStep('paymentRequests', pr, appData);
    if (missing) {
      const message = `Phòng ban "${pr.dept}" — Bước ${missing.order} (${missing.name}) của quy trình duyệt Đề Nghị Thanh Toán chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại) — đề nghị gửi đi sẽ không ai duyệt được. Vui lòng liên hệ Quản Trị Viên cấu hình tại Hệ Thống > Quy Trình Duyệt trước khi gửi.`;
      notifyAdminsNoApprover(appData, 'Đề Nghị Thanh Toán', user, message);
      throw new HttpError(409, message);
    }
  }
  applyPaymentLimit(pr, ctx, { enforce: true, reason: ctx?.overLimitReason });
  pr.status = 'PENDING';
  pr.currentStep = 1;
  pr.history = [];
  pr.submittedBy = user.username;
  pr.submittedByName = user.name;
  pr.submittedAt = nowVN();
  return pr;
}

// v15.9 — mở rộng thêm cho phép "Yêu Cầu Bổ Sung" cả khi đã APPROVED (duyệt xong toàn bộ quy trình theo
// phòng ban, đang chờ kế toán xác nhận chi) — trước đây CHỈ gọi được lúc còn PENDING (giữa chừng quy
// trình duyệt). Mục đích nghiệp vụ: kế toán phát hiện thiếu giấy tờ đủ điều kiện chi NGAY LÚC chuẩn bị
// xác nhận thanh toán (sau khi đã duyệt xong), cần trả lại để bổ sung thay vì phải Xoá + tạo lại từ đầu.
// v33.40 — người duyệt của ĐÚNG bước hiện tại (không cần quyền quản lý Thanh Toán) cũng trả lại được.
function isCurrentPaymentApprover(user, pr, appData) {
  if (!appData || pr.status !== 'PENDING') return false;
  if (pr.createdBy === user.username && (pr.sourceModule || 'MANUAL') !== 'MANUAL') return false;
  const { canApproveStep, resolveWorkflowStepApprovers } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  const step = pr.currentStep || 1;
  return canApproveStep(user, resolveWorkflowStepApprovers('paymentRequests', pr, appData, step), pr.history, step);
}

function requestPaymentInfo(payload, user, pr, appData) {
  if (!canManagePaymentRequests(user) && !isCurrentPaymentApprover(user, pr, appData)) throw new HttpError(403, 'Bạn không có quyền yêu cầu bổ sung');
  if (!['PENDING', 'APPROVED'].includes(pr.status)) {
    throw new HttpError(409, 'Đề nghị thanh toán không ở trạng thái chờ duyệt hoặc đã duyệt xong');
  }
  // Cùng lý do assertCanDeletePaymentRequest() chặn xoá khi đã có đợt xác nhận chi — sửa lại đề nghị sau
  // "Yêu cầu bổ sung" sẽ RESET confirmed:false cho MỌI đợt (editPaymentRequest()), xoá mất dấu vết đã chi
  // thật nếu cho phép bổ sung khi đã thanh toán một phần -> nguy cơ thanh toán trùng/mất dữ liệu chi.
  if ((pr.installments || []).some(it => it.confirmed === true)) {
    throw new HttpError(409, 'Đề nghị thanh toán đã có đợt được xác nhận chi — không thể yêu cầu bổ sung (sẽ làm mất dấu vết đã chi)');
  }
  const comment = (payload?.comment || '').trim();
  if (!comment) throw new HttpError(400, 'Vui lòng nhập nội dung cần bổ sung');
  // Đề nghị ĐÃ duyệt xong toàn bộ (APPROVED) -> quay lại NEED_INFO rồi sửa/gửi lại nghĩa là phải duyệt
  // LẠI TỪ ĐẦU theo phòng ban — khớp đúng khuôn REQUEST_CHANGES/RESOLVE_FILE_PROPOSAL (đánh dấu
  // invalidated toàn bộ lượt duyệt cũ + reset currentStep về 1, xem lib/workflowEngine.js) — nếu không,
  // canApproveStep() sẽ luôn chặn đúng những người ĐÃ duyệt xong ở vòng trước (lịch sử cũ vẫn còn), không
  // ai duyệt lại được nữa, kẹt vĩnh viễn ở NEED_INFO/PENDING. Khi còn PENDING (chưa duyệt xong hẳn, có
  // thể đang dở dang giữa bước) — GIỮ NGUYÊN hành vi cũ, không đụng currentStep/history, để các lượt
  // duyệt từng phần đã có vẫn được tính tiếp sau khi bổ sung xong.
  if (pr.status === 'APPROVED') {
    (pr.history || []).forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
    pr.currentStep = 1;
  }
  pr.history = pr.history || [];
  pr.history.push({ step: pr.currentStep || 1, approver: user.name, username: user.username, action: 'REQUEST_INFO', comment, time: nowVN() });
  pr.status = 'NEED_INFO';
  pr.infoRequestComment = comment;
  return pr;
}

// approvePaymentRequest() (quyền phẳng canManagePaymentRequests(), KHÔNG phân biệt bước/phòng ban) ĐÃ BỊ
// XOÁ — "Chuyển Xác Nhận Thanh Toán" (PENDING -> APPROVED) giờ đi qua quy trình duyệt THEO BƯỚC/PHÒNG
// BAN dùng chung engine (POST /api/workflow/paymentRequests/:id/approve, xem lib/workflowEngine.js
// MODULE_CONFIGS.paymentRequests + applyWorkflowAction()) — khớp đúng yêu cầu nghiệp vụ "chuyển xác nhận
// thanh toán cần có phê duyệt theo phòng". Route phẳng cũ POST /api/records/paymentRequests/:id/approve
// đã bị gỡ (xem routes/records.js) — không còn nơi nào khác gọi hàm cũ này.

// Trạng thái cảnh báo hạn thanh toán của 1 ĐỢT trong đề nghị thanh toán — thuần, không ghi gì, chỉ dùng
// để hiển thị badge + đếm cảnh báo ("cảnh báo thời hạn thanh toán theo đợt" người dùng yêu cầu). Cùng
// khuôn computeOperationWorkItemDeadlineStatus() ở trên (tính lại NGAY LÚC ĐỌC, không lưu field riêng
// trên installment) — mirror y hệt ở module-thanhtoan.js (LƯU Ý BẢO TRÌ: sửa 1 bên phải sửa cả 2 bên).
// v20.8 — thêm 'QUA_HAN_DA_THANH_TOAN' (đã xác nhận chi NHƯNG confirmedAt trễ hơn dueDate, tức "thanh
// toán trễ hạn") — TÁCH RIÊNG khỏi 'DA_THANH_TOAN' (đã chi đúng hạn/không có hạn) theo yêu cầu "quá hạn
// đã thanh toán (dựa theo ngày thanh toán)". confirmedAt lưu dạng "HH:MM:SS D/M/YYYY" (nowVN()) — parse
// lại bằng parseVNDateTime() (không phải parseISODateOnly() như dueDate).
function computePaymentInstallmentDeadlineStatus(installment) {
  if (!installment) return 'KHONG_CO_HAN';
  const due = parseISODateOnly(installment.dueDate);
  if (installment.confirmed) {
    if (due) {
      const confirmedAt = parseVNDateTime(installment.confirmedAt);
      if (confirmedAt) {
        const confirmedDateOnly = new Date(confirmedAt.getFullYear(), confirmedAt.getMonth(), confirmedAt.getDate());
        if (confirmedDateOnly.getTime() > due.getTime()) return 'QUA_HAN_DA_THANH_TOAN';
      }
    }
    return 'DA_THANH_TOAN';
  }
  if (!due) return 'KHONG_CO_HAN';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return 'QUA_HAN';
  if (diffDays <= 3) return 'SAP_DEN_HAN'; // còn tối đa 3 ngày (kể cả hôm nay) — cảnh báo sớm
  return 'DUNG_HAN';
}

// Trạng thái TỔNG HỢP ("tổng đợt") của CẢ đề nghị thanh toán — thuần, tính lại NGAY LÚC ĐỌC từ trạng thái
// từng đợt (computePaymentInstallmentDeadlineStatus() ở trên), dùng cho badge tổng + gộp vào cảnh báo
// tổng hợp ở "🗂️ Quản Lý Thanh Toán"/"✅ Xác Nhận Đề Nghị Thanh Toán" (yêu cầu nghiệp vụ #1 + #5: theo dõi
// "tổng đợt" quá hạn/đang thanh toán/đã thanh toán). Mirror y hệt ở module-thanhtoan.js (LƯU Ý BẢO TRÌ:
// sửa 1 bên phải sửa cả 2 bên).
//   'DA_THANH_TOAN' — pr.status === 'PAID' (đã xong toàn bộ, kể cả lump-sum ONE_TIME).
//   'QUA_HAN' — còn ít nhất 1 đợt CHƯA xác nhận đã quá hạn.
//   'DANG_THANH_TOAN' — còn đợt chưa xác nhận nhưng chưa đợt nào quá hạn (đang chờ xử lý bình thường).
function computePaymentRequestOverallStatus(pr) {
  if (!pr) return 'DANG_THANH_TOAN';
  if (pr.status === 'PAID') return 'DA_THANH_TOAN';
  const installments = Array.isArray(pr.installments) ? pr.installments : [];
  const hasOverdue = installments.some(it => computePaymentInstallmentDeadlineStatus(it) === 'QUA_HAN');
  return hasOverdue ? 'QUA_HAN' : 'DANG_THANH_TOAN';
}

// Đếm số đợt quá hạn/sắp đến hạn/đã thanh toán TRỄ HẠN của 1 đề nghị — dùng cho cảnh báo "N đợt ..." theo
// TỪNG đợt lẫn TỔNG đợt (yêu cầu nghiệp vụ #5, v20.8 thêm latePaidCount). Đợt đã confirmed ĐÚNG hạn không
// tính vào đâu cả (computePaymentInstallmentDeadlineStatus trả DA_THANH_TOAN cho đợt đó).
function countPaymentInstallmentWarnings(pr) {
  const installments = Array.isArray(pr?.installments) ? pr.installments : [];
  let overdueCount = 0, nearDueCount = 0, latePaidCount = 0;
  installments.forEach(it => {
    const s = computePaymentInstallmentDeadlineStatus(it);
    if (s === 'QUA_HAN') overdueCount++;
    else if (s === 'SAP_DEN_HAN') nearDueCount++;
    else if (s === 'QUA_HAN_DA_THANH_TOAN') latePaidCount++;
  });
  return { overdueCount, nearDueCount, latePaidCount };
}

// Xác nhận đã thanh toán 1 đợt — đủ hết các đợt (không còn đợt nào chưa confirmed) thì tự chuyển PAID
// ("thanh toán thành công", khớp yêu cầu). Trả về cờ justCompleted để route biết có cần ghi ngược
// paymentStatus về bản ghi nguồn hay không.
// CHỈ áp dụng cho đề nghị KHÔNG phải "Thanh toán 1 lần" (pr.sourcePaymentType !== 'ONE_TIME' — Thanh toán
// định kỳ/thủ công/nguồn không có khái niệm paymentType) — đề nghị ONE_TIME phải xác nhận TOÀN BỘ 1 lần
// qua confirmPaymentRequestLumpSum() bên dưới, KHÔNG được xác nhận nhỏ giọt từng đợt (yêu cầu nghiệp vụ
// #7 "không được phép ấn xác nhận trên tổng đợt" — vế ngược lại, "1 lần" KHÔNG được xác nhận theo đợt).
// 10/2026, theo đúng yêu cầu người dùng "giữ logic cũ": BẮT BUỘC TRỞ LẠI kèm 1 tệp chứng từ đã chi ngay
// tại bước xác nhận này (payload.fileUrl/fileName/fileType) — "Hồ Sơ Đề Nghị Thanh Toán" chung
// (pr.requestFiles) giờ chỉ còn TUỲ CHỌN lúc gửi duyệt (xem submitPaymentRequest()). Lưu lại trên ĐÚNG
// đợt vừa xác nhận (confirmFileUrl/confirmFileName/confirmFileType) — field này đã có sẵn trong data
// model (buildPaymentInstallments()/normalizePaymentInstallmentsOverride()) nhưng bị bỏ trống từ đợt đảo
// ngược trước, nay dùng lại đúng mục đích ban đầu.
// v33.40 — người lập đề nghị không tự xác nhận đã chi (mọi loại đề nghị, kể cả Quản Trị Viên).
function assertNotSelfConfirmingPayment(user, pr) {
  if (pr.createdBy && pr.createdBy === user.username) {
    throw new HttpError(403, 'Bạn là người lập đề nghị này nên không tự xác nhận đã chi được — cần người khác có quyền "Xác nhận thanh toán" xác nhận');
  }
}

function confirmPaymentInstallment(payload, user, pr) {
  if (!canConfirmPaymentRequest(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận thanh toán');
  assertNotSelfConfirmingPayment(user, pr);
  if (pr.status !== 'APPROVED') throw new HttpError(409, 'Đề nghị thanh toán chưa được duyệt hoặc đã hoàn tất');
  if (pr.sourcePaymentType === 'ONE_TIME') {
    throw new HttpError(409, 'Đề nghị thanh toán "1 lần" — vui lòng xác nhận toàn bộ đề nghị (không xác nhận theo từng đợt)');
  }
  const idx = Number(payload?.index);
  if (!Array.isArray(pr.installments) || !pr.installments[idx]) throw new HttpError(400, 'Đợt thanh toán không hợp lệ');
  if (pr.installments[idx].confirmed) throw new HttpError(409, 'Đợt thanh toán này đã được xác nhận trước đó');
  const { fileUrl, fileName, fileType } = payload || {};
  if (!fileUrl || !fileName) throw new HttpError(400, 'Vui lòng đính kèm tệp chứng từ đã thanh toán (VD uỷ nhiệm chi, phiếu chi) trước khi xác nhận đợt này');
  assertUploadedFileUrl(fileUrl, 'Tệp chứng từ thanh toán');
  pr.installments[idx].confirmed = true;
  pr.installments[idx].confirmedBy = user.username;
  pr.installments[idx].confirmedAt = nowVN();
  pr.installments[idx].confirmFileUrl = fileUrl;
  pr.installments[idx].confirmFileName = fileName;
  pr.installments[idx].confirmFileType = fileType || '';

  const justCompleted = pr.installments.every(it => it.confirmed);
  if (justCompleted) {
    pr.status = 'PAID';
    pr.paidAt = nowVN();
  }
  return { item: pr, justCompleted };
}

// Xác nhận thanh toán TOÀN BỘ 1 LẦN (lump-sum) — CHỈ dành cho đề nghị "Thanh toán 1 lần" nguồn Hợp đồng
// (pr.sourcePaymentType === 'ONE_TIME', xem startContractPayment()) — kèm 1 tệp "đề nghị thanh toán đã
// phê duyệt" DUY NHẤT cho cả đề nghị (khác confirmPaymentInstallment() ở trên, mỗi đợt 1 tệp riêng).
// Đánh dấu confirmed=true/confirmFileUrl/confirmFileName TRÊN TỪNG ĐỢT luôn (để badge từng đợt vẫn nhất
// quán "đã thanh toán" dù người dùng chỉ thao tác 1 lần duy nhất, khớp yêu cầu nghiệp vụ #3 "theo dõi các
// trạng thái thanh toán vẫn là theo đợt"), rồi chuyển thẳng PAID — trả về justCompleted=true LUÔN (route
// dùng cờ này để biết có cần ghi ngược paymentStatus về bản ghi nguồn hay không, cùng khuôn
// confirmPaymentInstallment()).
function confirmPaymentRequestLumpSum(payload, user, pr) {
  if (!canConfirmPaymentRequest(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận thanh toán');
  assertNotSelfConfirmingPayment(user, pr);
  if (pr.status !== 'APPROVED') throw new HttpError(409, 'Đề nghị thanh toán chưa được duyệt hoặc đã hoàn tất');
  if (pr.sourcePaymentType !== 'ONE_TIME') {
    throw new HttpError(409, 'Chỉ đề nghị thanh toán "1 lần" mới được xác nhận toàn bộ 1 lần — đề nghị này phải xác nhận theo từng đợt');
  }
  // 10/2026, theo đúng yêu cầu người dùng "giữ logic cũ": bắt buộc kèm 1 tệp chứng từ đã chi DUY NHẤT
  // cho cả đề nghị (khác confirmPaymentInstallment() ở trên, mỗi đợt 1 tệp riêng) — ghi cùng 1 tệp này
  // vào confirmFileUrl/confirmFileName/confirmFileType của TỪNG đợt để badge từng đợt nhất quán.
  const { fileUrl, fileName, fileType } = payload || {};
  if (!fileUrl || !fileName) throw new HttpError(400, 'Vui lòng đính kèm tệp chứng từ đã thanh toán (VD uỷ nhiệm chi, phiếu chi) trước khi xác nhận');
  assertUploadedFileUrl(fileUrl, 'Tệp chứng từ thanh toán');
  const now = nowVN();
  pr.installments = (Array.isArray(pr.installments) ? pr.installments : []).map(it => ({
    ...it, confirmed: true, confirmedBy: user.username, confirmedAt: now,
    confirmFileUrl: fileUrl, confirmFileName: fileName, confirmFileType: fileType || ''
  }));
  pr.status = 'PAID';
  pr.paidAt = now;
  return { item: pr, justCompleted: true };
}

// Xoá đề nghị thanh toán giờ là "quyền tối cao" — chỉ Admin, không còn qua paymentManage (kế toán vẫn
// sửa/duyệt/yêu cầu bổ sung được như cũ, chỉ riêng XOÁ bị khoá lại theo đúng yêu cầu nghiệp vụ).
function assertCanDeletePaymentRequest(user, pr) {
  if (!user.perms?.admin) throw new HttpError(403, 'Chỉ Quản Trị Viên mới có quyền xoá đề nghị thanh toán');
  if (pr.status === 'PAID') throw new HttpError(409, 'Đề nghị thanh toán đã hoàn tất — không thể xoá');
  // status === 'PAID' CHỈ xuất hiện khi ĐỦ HẾT các đợt đã được xác nhận (xem confirmPaymentInstallment()
  // ở trên) — đề nghị mới thanh toán MỘT PHẦN vẫn ở APPROVED, và trước đây xoá được bình thường. Hậu quả
  // là THANH TOÁN 2 LẦN có thật: xoá xong, route delete trả bản ghi nguồn (Hợp đồng/officeReqs) về
  // paymentStatus 'CHUA_THANH_TOAN' (xem routes/records.js), người dùng bấm lại "Chuyển Sang Thanh Toán"
  // thì startContractPayment()/startOfficePayment() dựng đề nghị MỚI tính lại từ ĐẦU theo amount/
  // paymentInstallments của nguồn — không hề nhớ (các) đợt đã được kế toán xác nhận chi trước đó.
  if ((pr.installments || []).some(it => it.confirmed === true)) {
    throw new HttpError(409, 'Đề nghị thanh toán đã có đợt được xác nhận chi — không thể xoá (xoá rồi tạo lại sẽ tính lại từ đầu, dẫn tới thanh toán trùng)');
  }
}

// ===================== BIÊN BẢN HỌP (sửa/xóa) =====================
// minutesEdit là cờ toàn công ty (không phải {all,depts}) — khớp đúng canEditMeetingMinutesRecord()
// ở index.html. Xóa KHÔNG dùng cờ riêng nữa — xem canDeleteMinutes() bên dưới.
function canEditMinutes(user, minutes) {
  return !!(user.perms?.admin || user.perms?.minutesEdit || minutes.creator === user.username);
}
// Xoá biên bản họp giờ là "quyền tối cao" — chỉ Admin (bỏ minutesDelete + tự xoá bản của chính mình,
// khớp đúng yêu cầu khoá xoá cho người dùng thường). Sửa (canEditMinutes) không đổi.
function canDeleteMinutes(user) {
  return !!user.perms?.admin;
}

// contentFormat (11/2026) — khung soạn "Nội Dung Trao Đổi / Kết Luận" đổi sang contenteditable có định
// dạng (đậm/nghiêng/gạch chân/danh sách), xem normalizeMeetingMinutesContent() ở lib/createValidation.js.
const MINUTES_EDITABLE_FIELDS = ['linkedMeetingId', 'title', 'time', 'location', 'chair', 'secretary', 'attendees', 'content', 'contentFormat', 'directives', 'customData'];
// Field được phép nhận TỪ CLIENT lúc TẠO MỚI (createMinutes() cuối file này) = đúng các field người lập
// biên bản nhập ở form (submitMeetingMinutes(), public/js/module-bienbanhop.js) + `code`/`createdAt`.
// MỌI field khác (nhất là tasksAssigned/directives[].taskCreated — 2 cờ KHOÁ vòng đời biên bản) do
// server tự gán, xem chú thích tại createMinutes().
const MINUTES_CREATE_ALLOWED_FIELDS = ['code', 'createdAt', ...MINUTES_EDITABLE_FIELDS];

function editMinutes(payload, user, minutes) {
  if (!canEditMinutes(user, minutes)) {
    throw new HttpError(403, 'Bạn không có quyền sửa biên bản họp này');
  }
  // Biên bản đã "Giao việc" (assignMinutesTasks(), xem dưới) bị khoá sửa với TẤT CẢ mọi người, kể cả
  // người tạo/minutesEdit — chỉ admin được sửa tiếp trong trường hợp khẩn cấp (đúng yêu cầu nghiệp vụ).
  if (minutes.tasksAssigned && !user.perms?.admin) {
    throw new HttpError(403, 'Biên bản này đã giao việc nên bị khoá, không thể sửa (chỉ Admin được sửa trong trường hợp khẩn cấp)');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');

  // Ảnh chụp danh sách chỉ đạo TRƯỚC khi ghi đè (vòng lặp MINUTES_EDITABLE_FIELDS bên dưới thay cả mảng)
  // — dùng để TỰ TÍNH LẠI cờ taskCreated ở cuối hàm, xem chú thích ở đó.
  const originalDirectives = Array.isArray(minutes.directives) ? minutes.directives : [];

  // Dòng chỉ đạo đã "Giao việc" (taskCreated=true) đã sinh ra 1 Công Việc THẬT (buildTasksFromDirectives()
  // ở trên) — hệ thống KHÔNG có cơ chế đồng bộ lại Công Việc khi biên bản đổi sau đó, nên PHẢI giữ
  // nguyên nội dung/người thực hiện của dòng đó (kể cả Admin), tránh Công Việc bị lệch khỏi biên bản.
  // Chỉ đạo ĐÃ có id ổn định từ trước -> tra theo ĐÚNG id đó (vị trí có thể đổi nếu dòng khác bị xoá/
  // chèn). Chỉ đạo cũ CHƯA có id (biên bản tạo trước khi có tính năng này) -> tra theo ĐÚNG vị trí cũ,
  // khớp quy ước Task.sourceDirectiveId đã sinh ra ở buildTasksFromDirectives() phía trên — KHÔNG được
  // so khớp bằng 1 khoá "id nếu có, else vị trí" tính LẠI trên cả 2 phía (bug cũ): phía mới thường đã tự
  // bù id ổn định ngay khi mở Sửa (xem openEditMeetingMinutes() ở index.html) dù phía cũ chưa từng có,
  // khiến khoá 2 bên lệch nhau ngay cả khi không ai đổi gì, và bị từ chối lưu như thể đang xoá dòng đó.
  const directiveIdMigrations = [];
  if (payload.directives !== undefined) {
    const newDirectives = Array.isArray(payload.directives) ? payload.directives : [];
    const newById = new Map(newDirectives.filter(d => d.id != null).map(d => [d.id, d]));
    (minutes.directives || []).forEach((old, idx) => {
      if (!old.taskCreated) return;
      const next = old.id != null ? newById.get(old.id) : newDirectives[idx];
      if (!next) throw new HttpError(409, 'Không thể xoá dòng chỉ đạo đã giao việc');
      if (next.content !== old.content || next.assignedToAttendeeId !== old.assignedToAttendeeId) {
        throw new HttpError(409, 'Không thể sửa nội dung/người thực hiện của dòng chỉ đạo đã giao việc');
      }
      // buildTasksFromDirectives() (đã dùng để tạo Task từ CHÍNH dòng chỉ đạo này) cũng lấy cả deadline
      // lẫn collaboratorAttendeeIds để gán vào Task — guard cũ chỉ chặn content/assignedToAttendeeId
      // (2/4 field thực sự ảnh hưởng tới Task đã tạo), để lọt sửa hạn/người phối hợp khiến Biên bản họp
      // và Công Việc thật lệch nhau vĩnh viễn (không có cơ chế đồng bộ lại, đúng như comment phía trên).
      if (next.deadline !== old.deadline) {
        throw new HttpError(409, 'Không thể sửa hạn hoàn thành của dòng chỉ đạo đã giao việc');
      }
      const oldCollab = JSON.stringify([...(old.collaboratorAttendeeIds || [])].sort());
      const nextCollab = JSON.stringify([...(next.collaboratorAttendeeIds || [])].sort());
      if (oldCollab !== nextCollab) {
        throw new HttpError(409, 'Không thể sửa người phối hợp của dòng chỉ đạo đã giao việc');
      }
      // Chỉ đạo lần đầu được bù id ổn định (old.id null -> next.id có giá trị) trong khi ĐÃ có Công Việc
      // tham chiếu theo VỊ TRÍ cũ -> phải viết lại Task.sourceDirectiveId sang id mới (xem
      // migrateDirectiveTaskLinks() ở lib/taskStore.js, route gọi ngay sau khi lưu biên bản thành công).
      // Không migrate thì "Xem chi tiết" (index.html, tra theo d.id nếu có, else vị trí) đổi sang tra
      // theo id ngay từ lần sửa này trong khi Task vẫn giữ vị trí cũ -> mất liên kết vĩnh viễn.
      if (old.id == null && next.id != null) {
        directiveIdMigrations.push({ oldSourceDirectiveId: idx, newSourceDirectiveId: next.id });
      }
    });
  }

  for (const field of MINUTES_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) minutes[field] = payload[field];
  }
  normalizeMeetingMinutesContent(minutes);
  // taskCreated là cờ do SERVER sinh ra ở bước "Giao việc" (assignMinutesTasks()) — KHÔNG nhận từ
  // payload (cùng lớp lỗi đã vá ở createMinutes(): client tự đặt taskCreated=true cho 1 dòng chỉ đạo
  // CHƯA từng sinh Công Việc nào sẽ khoá vĩnh viễn dòng đó — không giao việc được nữa vì
  // buildTasksFromDirectives() bỏ qua dòng đã taskCreated, mà cũng không sửa/xoá được vì chính guard
  // phía trên chặn). Tính LẠI từ bản ghi cũ (client vẫn gửi kèm cờ này, chỉ là không còn được tin).
  if (payload.directives !== undefined) {
    const oldDirectivesById = new Map(originalDirectives.filter(d => d && d.id != null).map(d => [d.id, d]));
    minutes.directives = (Array.isArray(minutes.directives) ? minutes.directives : []).map((d, idx) => {
      const row = (d && typeof d === 'object') ? d : {};
      const old = (row.id != null) ? oldDirectivesById.get(row.id) : originalDirectives[idx];
      return { ...row, taskCreated: !!(old && old.taskCreated) };
    });
  }
  minutes.lastEditedBy = user.username;
  minutes.lastEditedAt = nowVN();
  // "directiveIdMigrations" chỉ để route đọc và đồng bộ Task ngay sau khi lưu — KHÔNG thuộc bản ghi
  // biên bản, route phải tách field này ra trước khi coi phần còn lại là bản ghi cần lưu.
  return { ...minutes, directiveIdMigrations };
}

function assertCanDeleteMinutes(user, minutes) {
  if (!canDeleteMinutes(user, minutes)) {
    throw new HttpError(403, 'Bạn không có quyền xóa biên bản họp này');
  }
  // Biên bản đã "Giao việc" đã sinh Task thật (sourceType='MEETING_MINUTES', sourceCode=mã biên bản
  // này) — xoá biên bản không cascade các Task đó, để lại mồ côi vĩnh viễn (không còn "Xem chi tiết"
  // trỏ về nguồn); nghiêm trọng hơn, vì createMinutes() chỉ kiểm tra trùng mã trong collection HIỆN CÓ,
  // xoá xong cho phép tạo lại 1 biên bản KHÁC dùng đúng mã cũ — Task mồ côi có thể bị hiển thị/liên kết
  // nhầm sang biên bản mới không liên quan (so khớp theo sourceCode === m.code + sourceDirectiveId).
  if (minutes.tasksAssigned) {
    throw new HttpError(409, 'Biên bản này đã giao việc (đã sinh Công Việc thật) — không thể xoá');
  }
}

// ===================== BIÊN BẢN HỌP (tạo mới — Bước 4) =====================
// minutesCreate là cờ toàn công ty — khớp đúng canCreateMeetingMinutes() ở index.html.
function canCreateMinutes(user) {
  return !!(user.perms?.admin || user.perms?.minutesCreate);
}

function createMinutes(payload, user, existingCollection, formTemplates) {
  if (!canCreateMinutes(user)) {
    throw new HttpError(403, 'Bạn không có quyền lập biên bản họp');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu biên bản họp');
  // Trường bổ sung (Biểu Mẫu > Biên Bản Họp) — createMinutes() KHÔNG đi qua CREATE_MODULE_CONFIGS/
  // validateAndPrepareCreate() chung (route riêng, xem POST /api/records/minutes ở routes/records.js)
  // nên phải tự gọi validateRequiredCustomData() ở đây thay vì thừa hưởng như submissions/docs.
  validateRequiredCustomData(payload.customData, formTemplates, 'MEETING_MINUTES');
  if (payload.code) {
    const dup = (existingCollection || []).some(m => m.code === payload.code);
    if (dup) throw new HttpError(409, `Mã "${payload.code}" đã tồn tại`);
  }

  // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Trung bình): hàm này trước đây trải NGUYÊN payload client
  // (`{ ...payload }`) rồi chỉ ghi đè creator/creatorName — người có quyền minutesCreate tự soạn 1
  // request kèm `tasksAssigned: true` là tạo ra ngay 1 biên bản KHÔNG AI sửa/xoá được nữa (kể cả Admin:
  // editMinutes() chặn sửa khi tasksAssigned, assertCanDeleteMinutes() chặn xoá HẲN với mọi người), và
  // `directives[].taskCreated: true` khiến chính những dòng chỉ đạo đó vĩnh viễn không "Giao việc" được
  // (buildTasksFromDirectives() bỏ qua dòng đã taskCreated) trong khi editMinutes() lại khoá cứng không
  // cho sửa/xoá chúng. Whitelist đúng các field thuộc về NGƯỜI LẬP biên bản + gán cứng server-side mọi
  // field TRẠNG THÁI/vòng đời — cùng khuôn createTask() ngay dưới (status/sourceType/history...).
  const record = {};
  for (const field of MINUTES_CREATE_ALLOWED_FIELDS) {
    if (payload[field] !== undefined) record[field] = payload[field];
  }
  normalizeMeetingMinutesContent(record);
  record.id = Date.now();
  record.creator = user.username;
  record.creatorName = user.name;
  // Biên bản mới LUÔN ở trạng thái "chưa giao việc" — chỉ assignMinutesTasks() (nút "Giao việc" thủ
  // công, sau khi đã tạo Task thật) mới được bật 2 cờ này.
  record.tasksAssigned = false;
  record.directives = (Array.isArray(record.directives) ? record.directives : [])
    .map(d => ({ ...(d && typeof d === 'object' ? d : {}), taskCreated: false }));
  record.attendees = Array.isArray(record.attendees) ? record.attendees : [];
  return record;
}

// Sao y resolveDirectiveAttendee() ở index.html — dò 1 người trong "Thành phần tham dự" của CHÍNH bản
// ghi biên bản đã lưu theo attendeeId.
// Người tham dự khai "Tài khoản = Có" (hasAccount === 'YES') PHẢI trỏ tới 1 tài khoản hệ thống ĐANG
// HOẠT ĐỘNG có thật — trước đây a.username được tin hoàn toàn (chỉ là 1 ô text người lập biên bản tự
// gõ/tự sửa, xem resolveAttendeeAccountInput() ở index.html), nên "Giao việc" từ biên bản có thể sinh
// ra Công Việc gán cho:
//   - 1 username KHÔNG TỒN TẠI / đã bị khoá -> không ai đăng nhập được để Nhận Việc/Cập Nhật Tiến Độ,
//     việc mồ côi vĩnh viễn (chỉ admin đóng/xoá được);
//   - hoặc username của 1 nhân viên CÓ THẬT nhưng không hề dự họp — người chỉ có quyền minutesCreate tự
//     giao được việc thật cho bất kỳ ai trong công ty mà không cần quyền quản lý Công Việc nào.
// Trả null = bỏ qua người này (buildTasksFromDirectives() không tạo việc cho chỉ đạo đó). Người tham dự
// KHÔNG có tài khoản (hasAccount !== 'YES', khách mời/đối tác ngoài) vẫn giữ nguyên hành vi cũ:
// username = null, việc được tạo dưới dạng externalAssignee — KHÔNG bị ràng buộc này đụng tới.
function resolveDirectiveAttendeeServer(attendeesList, attendeeId, usersList) {
  if (!attendeeId) return null;
  const a = (attendeesList || []).find(x => String(x.id) === String(attendeeId));
  if (!a || !(a.name || '').trim()) return null;
  if (a.hasAccount === 'YES') {
    const account = findActiveUser(usersList, a.username);
    if (!account) return null;
    return { name: a.name.trim(), email: (a.email || '').trim(), username: account.username };
  }
  return { name: a.name.trim(), email: (a.email || '').trim(), username: null };
}

// Chuyển các dòng "chỉ đạo" đã gán người thực hiện thành Công việc mới — SERVER TỰ SUY LẠI từ chính
// bản ghi biên bản vừa lưu (minutes.attendees/minutes.directives), không tin danh sách việc do client
// tự gửi kèm. Gọi từ assignMinutesTasks() (nút "Giao việc" thủ công, xem dưới) — KHÔNG còn gọi tự
// động ngay khi lập/sửa biên bản như trước nữa (đúng yêu cầu nghiệp vụ: Giao việc là 1 bước riêng,
// người dùng chủ động bấm, sau đó biên bản mới bị khoá).
//
// LƯU Ý quyền hạn: bước này KHÔNG đòi canManageTasks (taskEdit) — quyền tạo việc ở đây tới từ việc
// user đã được phép tạo/sửa CHÍNH biên bản này (đã xác minh ở assignMinutesTasks() trước khi gọi hàm
// này). Tạo việc THỦ CÔNG qua modal Giao Việc (1 dòng chỉ đạo chưa gán người) là luồng khác, vẫn đòi
// canManageTasks — xem createTask() bên dưới.
//
// sourceDirectiveId: gắn lại ĐÚNG dòng chỉ đạo đã sinh ra Công việc này (d.id, hoặc chỉ số mảng cho
// biên bản cũ chưa có id) — để phía Xem chi tiết biên bản tra được đúng 1-1 trạng thái/lịch sử Công
// việc ứng với từng dòng chỉ đạo khi biên bản có nhiều hơn 1 chỉ đạo.
function buildTasksFromDirectives(minutes, user, usersList) {
  const created = [];
  (minutes.directives || []).forEach((d, i) => {
    if (!d.assignedToAttendeeId || d.taskCreated) return;
    // usersList = danh sách user THẬT (route truyền xuống) — dùng để xác minh username của người tham dự
    // trước khi biến họ thành người nhận việc, xem resolveDirectiveAttendeeServer() ở trên.
    const resolved = resolveDirectiveAttendeeServer(minutes.attendees, d.assignedToAttendeeId, usersList);
    if (!resolved) return;

    const collaboratorsResolved = (Array.isArray(d.collaboratorAttendeeIds) ? d.collaboratorAttendeeIds : [])
      .map(id => resolveDirectiveAttendeeServer(minutes.attendees, id, usersList))
      .filter(Boolean);

    // Công việc giao từ Biên bản họp được TÍNH TIẾN ĐỘ NGAY (status DOING, startedAt = lúc giao việc)
    // — không qua bước "Nhận Việc" như công việc giao trực tiếp (MANUAL). Chỉ đạo đã do người có thẩm
    // quyền (chủ trì/thư ký) ghi lại trong biên bản chính thức, coi như đã được giao xong ngay lúc lập.
    const startedAt = nowVN();
    const item = {
      id: Date.now() + i,
      title: `Chỉ đạo từ biên bản họp: ${minutes.title}`,
      description: d.content,
      deadline: d.deadline || '',
      assignedTo: resolved.username || '', assignedToName: resolved.name,
      externalAssignee: resolved.username ? null : { name: resolved.name, email: resolved.email },
      collaborators: collaboratorsResolved.filter(r => r.username).map(r => r.username),
      externalCollaborators: collaboratorsResolved.filter(r => !r.username).map(r => ({ name: r.name, email: r.email })),
      assignedBy: user.username, assignedByName: user.name,
      sourceType: 'MEETING_MINUTES', sourceCode: minutes.code, sourceDirectiveId: d.id != null ? d.id : i,
      status: 'DOING', startedAt,
      extensionCount: 0, lateCount: 0, pendingExtension: null, pendingCancellation: null,
      createdAt: nowVN(),
      history: [
        { action: 'CREATED', by: user.username, byName: user.name, time: nowVN() },
        { action: 'ACCEPTED', by: user.username, byName: user.name, time: startedAt, note: 'Tự động tính tiến độ ngay khi giao việc từ biên bản họp' }
      ]
    };
    d.taskCreated = true;
    // notify: thông tin CHỈ để trả về cho client gửi email — không thuộc bản ghi Công việc được lưu.
    created.push({
      item,
      notify: {
        assigneeEmail: resolved.email || '',
        collaboratorEmails: collaboratorsResolved.filter(r => r.email).map(r => ({ name: r.name, email: r.email }))
      }
    });
  });
  return created;
}

// "Giao việc" thủ công cho TOÀN BỘ chỉ đạo đã gán người trong 1 biên bản (nút ở danh sách biên bản
// họp) — thay cho cơ chế tự động cũ. Sau khi giao việc, biên bản chuyển sang tasksAssigned=true, bị
// editMinutes() ở trên khoá sửa (trừ admin khẩn cấp). Dùng lại đúng quyền sửa biên bản (canEditMinutes)
// làm điều kiện, không đòi canManageTasks — khớp lý do đã nêu ở buildTasksFromDirectives().
function assignMinutesTasks(user, minutes, usersList) {
  if (!canEditMinutes(user, minutes)) {
    throw new HttpError(403, 'Bạn không có quyền giao việc cho biên bản họp này');
  }
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây tasksAssigned=true chặn CỨNG lần gọi thứ 2,
  // kể cả khi vẫn còn dòng chỉ đạo đã gán người thực hiện nhưng CHƯA sinh được việc (tài khoản khai
  // trong Thành phần tham dự lúc "Giao việc" lần đầu không hợp lệ/đã khoá — xem resolveDirectiveAttendeeServer()
  // ở trên) — Admin sửa lại đúng tài khoản trong Thành phần tham dự xong (editMinutes() vẫn cho phép
  // Admin sửa khi khẩn cấp) thì KHÔNG CÒN CÁCH NÀO giao lại việc cho riêng (các) dòng còn thiếu đó nữa,
  // dòng chỉ đạo coi như bị bỏ rơi vĩnh viễn dù biên bản trên giấy tờ đã "Giao việc". Nay chỉ chặn khi
  // KHÔNG còn dòng chỉ đạo nào đang treo (đã gán người nhưng chưa taskCreated) — buildTasksFromDirectives()
  // tự bỏ qua các dòng đã taskCreated=true nên không tạo trùng việc cũ.
  const hasPendingDirective = (minutes.directives || []).some(d => d.assignedToAttendeeId && !d.taskCreated);
  if (minutes.tasksAssigned && !hasPendingDirective) {
    throw new HttpError(409, 'Biên bản này đã được giao việc rồi');
  }
  const created = buildTasksFromDirectives(minutes, user, usersList);
  if (created.length === 0) {
    // Phân biệt "chưa gán ai" với "đã gán nhưng tài khoản khai trong Thành phần tham dự không có
    // thật/đã bị khoá" — nếu không, người lập biên bản chỉ thấy 1 thông báo sai ("chưa gán người thực
    // hiện") trong khi họ đã gán, và không có manh mối nào để sửa cho đúng.
    const invalidNames = [...new Set((minutes.directives || [])
      .filter(d => d.assignedToAttendeeId && !d.taskCreated)
      .map(d => (minutes.attendees || []).find(a => String(a.id) === String(d.assignedToAttendeeId)))
      .filter(a => a && a.hasAccount === 'YES' && !findActiveUser(usersList, a.username))
      .map(a => `${(a.name || '').trim()} (${a.username || 'chưa chọn tài khoản'})`))];
    if (invalidNames.length) {
      throw new HttpError(400, `Không thể giao việc: người thực hiện ${invalidNames.join(', ')} không phải tài khoản hệ thống đang hoạt động. Vui lòng chọn lại tài khoản trong Thành phần tham dự.`);
    }
    throw new HttpError(400, 'Không có chỉ đạo nào đã gán người thực hiện để giao việc');
  }
  // Lần "Giao việc" ĐẦU TIÊN mới ghi nhận mốc tasksAssignedBy/At — lần giao lại (retry) cho dòng còn
  // thiếu ở trên giữ NGUYÊN mốc ban đầu, không ghi đè lịch sử ai đã khoá biên bản lúc nào.
  if (!minutes.tasksAssigned) {
    minutes.tasksAssigned = true;
    minutes.tasksAssignedBy = user.username;
    minutes.tasksAssignedByName = user.name;
    minutes.tasksAssignedAt = nowVN();
  }
  return created;
}

// ===================== CÔNG VIỆC (tự động tạo khi Tờ trình được phê duyệt hoàn tất — Bước 6b) =====
// Khớp đúng logic trước đây nằm ở client (processSubmission() trong index.html): khi bước phê duyệt
// CUỐI CÙNG của 1 tờ trình có kèm ý kiến chỉ đạo (comment), tự tạo 1 Công việc theo dõi — CHƯA gán
// người nhận (người duyệt cuối/admin sẽ gán sau trong module Công việc). Trước đây client tự dựng
// object này rồi ghi thẳng qua POST /api/data/tasks (route generic, không xác minh gì) — cùng dạng lỗ
// hổng đã vá ở các module khác (client tự soạn assignedBy/id...). Chuyển vào server, gọi ngay sau khi
// applyWorkflowAction() xác nhận transition.type === 'COMPLETED' (xem routes/workflow.js).
function buildTaskFromSubmissionComment(sub, user, comment) {
  return {
    id: Date.now(),
    title: `Thực hiện theo chỉ đạo: ${sub.title}`,
    description: comment,
    deadline: '',
    assignedTo: '', assignedToName: '',
    assignedBy: user.username, assignedByName: user.name,
    sourceType: 'SUBMISSION', sourceCode: sub.code,
    status: 'TODO',
    extensionCount: 0, lateCount: 0, pendingExtension: null, pendingCancellation: null,
    createdAt: nowVN(),
    history: [{ action: 'CREATED', by: user.username, byName: user.name, time: nowVN() }]
  };
}

// LỖI ĐÃ VÁ (re-audit lần 4, mức TB): xoá Văn Bản Trình không đóng lại Công Việc tự sinh từ chỉ đạo ở
// bước duyệt CUỐI CÙNG (buildTaskFromSubmissionComment() ngay trên, sourceType='SUBMISSION',
// sourceCode=mã tờ trình) — Công Việc còn TODO/DOING vẫn "sống" vĩnh viễn dù tờ trình nguồn đã bị xoá,
// "Xem chi tiết" (index.html) trỏ về 1 mã tờ trình không còn tồn tại. Cùng khuôn
// closeItTicketOnHrProcessClosed() (dưới) — tự huỷ (idempotent, bỏ qua nếu đã DONE/CANCELLED), KHÔNG
// chặn hẳn việc xoá tờ trình như assertCanDeleteMinutes() (biên bản họp có thể còn nhiều người cùng xử
// lý tiếp Công Việc đã giao, nhưng tờ trình chỉ sinh ĐÚNG 1 Công Việc CHƯA GÁN người nhận — dọn tự động
// an toàn hơn là chặn xoá tờ trình vì vẫn còn 1 việc chưa ai nhận).
function closeTaskOnSubmissionDeleted(task, submission) {
  if (!task || task.status === 'DONE' || task.status === 'CANCELLED') return task;
  task.pendingExtension = null;
  task.pendingCancellation = null;
  task.status = 'CANCELLED';
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({
    action: 'CANCELLED', by: 'system', byName: 'Hệ Thống (Tự Động)', time: nowVN(),
    note: `Tự huỷ — Văn Bản Trình nguồn [${submission.code || submission.id}] đã bị xoá`
  });
  return task;
}

// ===================== TRUYỀN THÔNG NỘI BỘ (tương tác — Bước 6j) =====================
// Xem/tương tác (đánh dấu đã đọc, thích, bình luận, đăng ký đào tạo) mở cho MỌI người dùng đã đăng
// nhập — khớp đúng canCreateInternalPost() ở index.html (chỉ ĐĂNG bài mới cần quyền riêng theo type,
// tương tác với bài đã đăng thì ai cũng được, không cần kiểm tra quyền gì thêm ở đây ngoài đã đăng
// nhập, đã có sẵn ở requireAuth gắn trên toàn bộ router). Trước đây 5 hành động này ghi thẳng TOÀN BỘ
// mảng internalPosts qua POST /api/data/internalPosts (route generic, không xác minh gì) — 1 request tự
// soạn bỏ qua UI vẫn có thể giả mạo bình luận/lượt thích/đăng ký của người khác vì server chưa từng
// xác minh lại danh tính. Server giờ luôn dùng danh tính TỪ PHIÊN ĐĂNG NHẬP (user.username/name),
// không tin bất kỳ giá trị nào client tự gửi.
function markInternalPostRead(user, post) {
  if (!Array.isArray(post.readBy)) post.readBy = [];
  if (!post.readBy.includes(user.username)) post.readBy.push(user.username);
  return post;
}

function toggleInternalPostLike(user, post) {
  if (!Array.isArray(post.likes)) post.likes = [];
  const idx = post.likes.indexOf(user.username);
  if (idx === -1) post.likes.push(user.username);
  else post.likes.splice(idx, 1);
  return post;
}

// Reaction cho TỪNG bình luận (khác likes cấp bài viết ở trên) — dùng để xếp hạng "3-5 bình luận nổi
// bật" (mới nhất + nhiều reaction nhất) ở renderInternalNewsCard()/renderInternalPosts() phía client;
// server chỉ lưu likes[], KHÔNG tự xếp hạng (thuần hiển thị, tính lại mỗi lần render, không cache).
function toggleInternalPostCommentLike(user, post, commentId) {
  const comment = (post.comments || []).find(c => c.id === commentId);
  if (!comment) throw new HttpError(404, 'Không tìm thấy bình luận');
  if (!Array.isArray(comment.likes)) comment.likes = [];
  const idx = comment.likes.indexOf(user.username);
  if (idx === -1) comment.likes.push(user.username);
  else comment.likes.splice(idx, 1);
  return post;
}

// Chuẩn hoá để so khớp từ khoá nhạy cảm — bỏ dấu tiếng Việt (kể cả "đ/Đ", không có dạng phân rã NFD)
// + viết thường + gộp khoảng trắng, cùng khuôn normalizeHeader() ở lib/vppCatalog.js.
// Trước đây chỉ GOM khoảng trắng liên tiếp thành 1 dấu cách (`\s+` -> ' ') rồi trim — vẫn giữ NGUYÊN
// khoảng trắng/dấu câu XEN GIỮA từng ký tự, nên chỉ cần gõ "t ệ   n ạ n"/"t.ệ-n.ạ.n" là qua được
// .includes() dù mắt người đọc vẫn hiểu y hệt từ khoá cấm — vô hiệu hoá gần như mọi từ khoá trong
// DB.sensitiveKeywords chỉ bằng cách chèn thêm khoảng trắng/dấu câu. Đổi sang XOÁ HẲN mọi ký tự không
// phải chữ/số (thay vì chỉ gom lại) — áp dụng ĐỒNG NHẤT cho CẢ content lẫn keyword (scanCommentForSensitiveContent
// gọi normalizeForScan() cho cả 2 vế .includes()), nên cụm từ khoá NHIỀU TỪ (VD "quấy rối tình dục") vẫn
// khớp bình thường (dấu cách trong keyword cũng bị xoá y hệt) — không phá cụm từ khoá hợp lệ, chỉ đóng
// đường né bằng ký tự chèn giữa.
// PHÁT HIỆN ở đợt audit chuyên sâu lần 2: normalizeForScan() trước đây chỉ STRIP (xoá hẳn, không thay
// thế) mọi ký tự KHÔNG PHẢI a-z0-9 — một ký tự Cyrillic/Greek nhìn Y HỆT chữ Latin (VD Cyrillic "а"
// U+0430 thay cho Latin "a") bị XOÁ MẤT thay vì được hiểu là "a", nên chèn 1 ký tự như vậy vào giữa 1 từ
// khoá nhạy cảm (VD "b<Cyrillic а>d") khiến chuỗi chuẩn hoá thành "bd" — không còn khớp từ khoá "bad"
// nữa, NÉ được bộ lọc dù mắt người đọc vẫn thấy y hệt nội dung gốc. Chuyển các ký tự dễ nhầm (bộ chữ hoa
// Cyrillic/Greek trùng hình chữ Latin viết hoa gần như tuyệt đối trên mọi font, + vài chữ thường phổ
// biến nhất trong tấn công homoglyph thực tế) về đúng chữ Latin TRƯỚC KHI strip. KHÔNG bao phủ 100% bộ
// Unicode confusables (danh sách chính thức rất lớn, nhiều ký tự chỉ giống ở 1 số font) — đây là phòng
// thủ theo chiều sâu cho các trường hợp phổ biến nhất, không phải giải pháp tuyệt đối.
const HOMOGLYPH_TO_LATIN = {
  // Cyrillic viết hoa — giống hệt Latin viết hoa trên hầu hết font.
  'А': 'a', 'В': 'b', 'Е': 'e', 'К': 'k', 'М': 'm', 'Н': 'h', 'О': 'o', 'Р': 'p', 'С': 'c', 'Т': 't', 'Х': 'x',
  // Cyrillic viết thường hay dùng nhất để né lọc từ khoá.
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's',
  // Greek viết hoa — giống hệt Latin viết hoa trên hầu hết font.
  'Α': 'a', 'Β': 'b', 'Ε': 'e', 'Ζ': 'z', 'Η': 'h', 'Ι': 'i', 'Κ': 'k', 'Μ': 'm', 'Ν': 'n', 'Ο': 'o', 'Ρ': 'p', 'Τ': 't', 'Υ': 'y', 'Χ': 'x',
  // Greek viết thường phổ biến nhất trong tấn công homoglyph thực tế (omicron thay "o").
  'ο': 'o'
};
function replaceHomoglyphs(s) {
  return String(s || '').replace(/[Ͱ-ϿЀ-ӿ]/g, ch => HOMOGLYPH_TO_LATIN[ch] || ch);
}
function normalizeForScan(s) {
  return replaceHomoglyphs(String(s || '')).replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Quét (KHÔNG chặn đăng) nội dung bình luận theo danh sách từ khoá admin tự cấu hình
// (DB.sensitiveKeywords, xem defaults.js) — chỉ gắn cờ để người có quyền internalPostApprove xem xét
// sau, quyết định cuối (bỏ qua/xoá) vẫn do người kiểm duyệt, không tự động xoá gì ở đây. Trả về mảng
// rỗng nếu không khớp từ nào.
function scanCommentForSensitiveContent(content, sensitiveKeywords) {
  const normalized = normalizeForScan(content);
  if (!normalized) return [];
  const hits = [];
  for (const kw of sensitiveKeywords || []) {
    const term = normalizeForScan(kw.term);
    if (term && normalized.includes(term)) hits.push({ term: kw.term, category: kw.category });
  }
  return hits;
}

// sensitiveKeywords (mảng {term, category}, xem defaults.js) do routes/records.js đọc sẵn từ AppData
// và truyền vào — hàm ở đây không tự đọc DB (khớp nguyên tắc appData chỉ do caller đọc, xem
// lib/createValidation.js). Không truyền (undefined) thì bỏ qua bước quét, không gắn cờ gì (an toàn
// khi có nơi gọi cũ chưa kịp cập nhật).
function addInternalPostComment(payload, user, post, sensitiveKeywords) {
  // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #9 cụm Truyền Thông Nội Bộ/Đào Tạo): trước
  // đây không có trần độ dài — cắt ở 5000 ký tự, cùng khuôn hrFeedback.question/response đã cắt trong
  // cùng cụm (xem createValidation.js hrFeedback.extraValidate/recordActions.js respondHrFeedback()).
  const content = (payload?.content || '').trim().slice(0, 5000);
  if (!content) throw new HttpError(400, 'Vui lòng nhập nội dung bình luận');
  if (!Array.isArray(post.comments)) post.comments = [];
  const comment = { id: Date.now(), username: user.username, name: user.name, content, time: nowVN() };
  const hits = scanCommentForSensitiveContent(content, sensitiveKeywords);
  if (hits.length) {
    comment.flagged = true;
    comment.flagCategories = [...new Set(hits.map(h => h.category))];
    comment.flagTerms = [...new Set(hits.map(h => h.term))];
    // Trước đây bình luận khớp từ khoá nhạy cảm vẫn hiển thị NGAY, chỉ gắn cờ để hậu kiểm. Đổi hành vi
    // theo yêu cầu: đưa thẳng vào "Chờ Kiểm Duyệt" — ẩn công khai (sanitizeInternalPostCommentsForUser ở
    // lib/recordViewScope.js lọc theo cờ này) cho tới khi người kiểm duyệt xử lý (dismiss = duyệt hiện,
    // delete = xoá hẳn) qua dismissInternalCommentFlag()/deleteInternalPostComment() bên dưới.
    comment.pendingModeration = true;
  }
  post.comments.push(comment);
  return post;
}

// Bỏ cờ cảnh báo (người kiểm duyệt xem xét thấy không có vấn đề gì) — không xoá bình luận, chỉ gỡ
// đánh dấu để hiện công khai trở lại (thoát khỏi hàng chờ kiểm duyệt).
function dismissInternalCommentFlag(user, post, commentId) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền kiểm duyệt bình luận');
  const comment = (post.comments || []).find(c => c.id === commentId);
  if (!comment) throw new HttpError(404, 'Không tìm thấy bình luận');
  comment.flagged = false;
  comment.flagCategories = [];
  comment.flagTerms = [];
  comment.pendingModeration = false;
  comment.flagDismissedBy = user.username;
  comment.flagDismissedAt = nowVN();
  return post;
}

// Xoá hẳn 1 bình luận (người kiểm duyệt xử lý bình luận vi phạm) — cho phép xoá bất kỳ bình luận nào,
// không chỉ bình luận đang bị đánh dấu (khớp quyền hạn chung canApproveInternalPost, tương tự admin
// xoá được mọi bình luận chứ không riêng bình luận do hệ thống tự phát hiện).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây CHỈ người kiểm duyệt (canApproveInternalPost)
// xoá được bình luận — tác giả gõ nhầm/muốn rút lại chính bình luận của mình không có cách nào tự xử
// lý, phải nhờ người kiểm duyệt xoá hộ. Nay cho phép tác giả tự xoá bình luận CỦA CHÍNH MÌNH, TRỪ khi
// đang pendingModeration (đã bị hệ thống gắn cờ, chờ xử lý) — tự xoá lúc đó coi như "phi tang" trước
// khi người kiểm duyệt kịp xem, nên vẫn phải chờ dismiss-flag/delete-comment của người kiểm duyệt.
function deleteInternalPostComment(user, post, commentId) {
  const comment = (post.comments || []).find(c => c.id === commentId);
  if (!comment) throw new HttpError(404, 'Không tìm thấy bình luận');
  const isModerator = canApproveInternalPost(user);
  const isAuthor = comment.username === user.username;
  if (!isModerator && !isAuthor) {
    throw new HttpError(403, 'Bạn không có quyền xoá bình luận này');
  }
  if (!isModerator && comment.pendingModeration) {
    throw new HttpError(409, 'Bình luận đang chờ kiểm duyệt — chỉ người kiểm duyệt mới xử lý được lúc này');
  }
  const idx = post.comments.findIndex(c => c.id === commentId);
  post.comments.splice(idx, 1);
  return post;
}

// Tác giả tự SỬA nội dung bình luận của chính mình — cùng ràng buộc pendingModeration như xoá ở trên.
// Nội dung mới vẫn được quét lại từ khoá nhạy cảm (khớp addInternalPostComment()) — sửa bình luận sạch
// thành nội dung vi phạm cũng phải bị đưa vào hàng chờ kiểm duyệt như bình luận mới, không có "đường
// tắt" né kiểm duyệt bằng cách sửa sau khi đăng.
function editInternalPostComment(payload, user, post, commentId, sensitiveKeywords) {
  const comment = (post.comments || []).find(c => c.id === commentId);
  if (!comment) throw new HttpError(404, 'Không tìm thấy bình luận');
  if (comment.username !== user.username) {
    throw new HttpError(403, 'Bạn chỉ có thể sửa bình luận của chính mình');
  }
  if (comment.pendingModeration) {
    throw new HttpError(409, 'Bình luận đang chờ kiểm duyệt — chưa thể tự sửa lúc này');
  }
  // LỖI ĐÃ VÁ (phát hiện #9, cùng khuôn với addInternalPostComment() ở trên) — cắt ở 5000 ký tự.
  const content = (payload?.content || '').trim().slice(0, 5000);
  if (!content) throw new HttpError(400, 'Vui lòng nhập nội dung bình luận');
  comment.content = content;
  comment.editedAt = nowVN();
  const hits = scanCommentForSensitiveContent(content, sensitiveKeywords);
  if (hits.length) {
    comment.flagged = true;
    comment.flagCategories = [...new Set(hits.map(h => h.category))];
    comment.flagTerms = [...new Set(hits.map(h => h.term))];
    comment.pendingModeration = true;
  }
  return post;
}

// Khớp đúng registerForTraining() ở index.html: đã đăng ký rồi thì client tự bỏ qua từ trước khi gọi
// tới đây (không coi là lỗi) — server vẫn tự kiểm tra lại phòng khi dữ liệu client cũ/lệch (idempotent,
// không throw), chỉ chặn thật khi ĐÃ ĐỦ số lượng.
function registerInternalPostTraining(user, post) {
  if (post.type !== 'TRAINING' || !post.training) throw new HttpError(400, 'Bài đăng không phải khóa đào tạo');
  if (!Array.isArray(post.training.registeredUsers)) post.training.registeredUsers = [];
  if (post.training.registeredUsers.includes(user.username)) return post;
  // Trước đây KHÔNG kiểm tra hạn đăng ký — chỉ giao diện ẩn nút khi đã qua hạn, request tự soạn vẫn
  // đăng ký được sau khi hạn đăng ký đã qua. registerDeadline là input type="date" (YYYY-MM-DD) — so
  // sánh chuỗi ISO ngày (cùng khuôn period.endDate ở VPP/Báo Cáo), không dùng nowVN() (định dạng
  // dd/mm/yyyy tiếng Việt, so sánh chuỗi sai thứ tự).
  // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "registerInternalPostTraining deadline so sánh UTC"):
  // `new Date().toISOString().slice(0,10)` trả về NGÀY THEO GIỜ UTC — trong khung 00:00-06:59 sáng giờ
  // VN, so sánh sai khiến vẫn đăng ký được dù đã thật sự quá registerDeadline (giờ local). Mirror ĐÚNG
  // bulkRegisterTrainingClass()/trainingRegistrations.extraValidate (lib/createValidation.js).
  const todayStr = require('./attendance').localDateStr(new Date());
  if (post.training.registerDeadline && todayStr > post.training.registerDeadline) {
    throw new HttpError(409, 'Đã hết hạn đăng ký khóa đào tạo này');
  }
  if (post.training.capacity > 0 && post.training.registeredUsers.length >= post.training.capacity) {
    throw new HttpError(409, 'Khóa đào tạo đã đủ số lượng đăng ký!');
  }
  post.training.registeredUsers.push(user.username);
  return post;
}

function unregisterInternalPostTraining(user, post) {
  if (post.type !== 'TRAINING' || !post.training) throw new HttpError(400, 'Bài đăng không phải khóa đào tạo');
  post.training.registeredUsers = (post.training.registeredUsers || []).filter(u => u !== user.username);
  return post;
}

// Duyệt/từ chối bài "Góc chia sẻ" (status PENDING gán sẵn khi tạo — xem lib/createValidation.js) —
// cờ toàn công ty internalPostApprove, khớp đúng hình dạng meetingApprove (routes/meetingActions.js),
// không theo phòng ban. Từ chối bắt buộc nhập lý do (khớp pattern Văn Phòng/Tài liệu).
function canApproveInternalPost(user) {
  return !!(user.perms?.admin || user.perms?.internalPostApprove);
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình — "tự duyệt bài đăng do chính mình tạo"): mirror
// ĐÚNG tinh thần assertNotSelfDecidingLicense() ở trên, áp cho MỌI quyết định (duyệt/từ chối/yêu cầu
// bổ sung).
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module",
// không có ngoại lệ): bỏ hẳn nhánh admin-bypass đã có trước đây, khớp khuôn assertNotSelfDecidingBudgetLine().
function assertNotSelfDecidingInternalPost(user, post) {
  if (post && post.author === user?.username) {
    throw new HttpError(403, 'Bạn không thể tự duyệt/từ chối bài đăng do chính mình tạo');
  }
}

function approveInternalPost(user, post) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền phê duyệt bài đăng này');
  assertNotSelfDecidingInternalPost(user, post);
  if (post.status !== 'PENDING') throw new HttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  post.status = 'APPROVED';
  post.approvedBy = user.username;
  post.approvedByName = user.name;
  post.approvedAt = nowVN();
  return esign.put(post, user, 'Duyệt bài đăng', post.approvedAt);
}

function rejectInternalPost(payload, user, post) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền từ chối bài đăng này');
  assertNotSelfDecidingInternalPost(user, post);
  if (post.status !== 'PENDING') throw new HttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  const reason = (payload?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  post.status = 'REJECTED';
  post.rejectedBy = user.username;
  post.rejectedByName = user.name;
  post.rejectedAt = nowVN();
  post.rejectReason = reason;
  return post;
}

// "Yêu cầu bổ sung" cho Góc Chia Sẻ — CÙNG khuôn requestPaymentInfo() (module Thanh Toán) ở trên: chỉ
// chuyển PENDING -> NEED_INFO kèm lý do, người đăng phải quay lại sửa qua editInternalPost() (đưa về
// PENDING) mới duyệt lại được — không cho duyệt thẳng từ NEED_INFO (xem approveInternalPost ở trên vẫn
// chỉ nhận status PENDING, không cần sửa gì thêm).
function requestInternalPostInfo(payload, user, post) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền yêu cầu bổ sung');
  assertNotSelfDecidingInternalPost(user, post);
  if (post.type !== 'SHARE') throw new HttpError(400, 'Chỉ áp dụng cho bài đăng Góc Chia Sẻ');
  if (post.status !== 'PENDING') throw new HttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  const comment = (payload?.comment || '').trim();
  if (!comment) throw new HttpError(400, 'Vui lòng nhập nội dung cần bổ sung');
  post.status = 'NEED_INFO';
  post.infoRequestComment = comment;
  return post;
}

// Ẩn/Hiện bài viết đã đăng (Nháp/Chờ duyệt/Ẩn KHÔNG dùng hành động này — chỉ APPROVED<->HIDDEN, đúng
// "Admin chủ động ẩn khỏi trang chủ/chuyên mục" ở mô hình trạng thái đề xuất, KHÁC PENDING/REJECTED
// vốn là kết quả của bước duyệt nội dung).
function hideInternalPost(user, post) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền ẩn bài đăng này');
  if (post.status !== 'APPROVED') throw new HttpError(409, 'Chỉ ẩn được bài đã đăng');
  post.status = 'HIDDEN';
  post.hiddenBy = user.username;
  post.hiddenAt = nowVN();
  return post;
}

function unhideInternalPost(user, post) {
  if (!canApproveInternalPost(user)) throw new HttpError(403, 'Bạn không có quyền hiện lại bài đăng này');
  if (post.status !== 'HIDDEN') throw new HttpError(409, 'Bài đăng không ở trạng thái đã ẩn');
  post.status = 'APPROVED';
  post.hiddenBy = null;
  post.hiddenAt = null;
  return post;
}

// Gỡ Ghim (BỔ SUNG 9/2026, rà soát chuyên sâu vòng 2, phát hiện #11 cụm Truyền Thông Nội Bộ/Đào Tạo):
// pinned/pinExpiresAt/pinnedBy (xem createValidation.js internalPosts.extraValidate) trước đây CHỈ đặt
// được lúc TẠO — không có đường gỡ ghim NGOÀI việc chờ hết hạn (pinExpiresAt) hoặc Ẩn hẳn cả bài (mất
// luôn cả khả năng hiển thị thường, không chỉ mất vị trí ghim). Cùng quyền với người tạo bài ghim từ đầu
// (internalPostApprove/admin) — kiểm tra lại ĐÚNG quyền đó, không phải quyền tác giả bài viết.
function unpinInternalPost(user, post) {
  if (!user.perms?.admin && !user.perms?.internalPostApprove) {
    throw new HttpError(403, 'Bạn không có quyền gỡ ghim bài đăng');
  }
  if (!post.pinned) throw new HttpError(409, 'Bài đăng này hiện không được ghim');
  post.pinned = false;
  post.pinExpiresAt = null;
  return post;
}

// Sửa bài Nháp/bài bị "Yêu cầu bổ sung" (NEED_INFO) — tác giả, admin, hoặc internalNewsManage (quyền
// MỚI, chỉ áp dụng bài type NEWS, xem chú thích ở editInternalPost() ngay dưới) sửa được, chỉ 2 trạng
// thái này sửa được (bài đã APPROVED/PENDING/REJECTED/HIDDEN đã qua giai đoạn soạn thảo). Gửi lại y hệt
// luật gán status lúc TẠO (xem createValidation.js internalPosts.extraValidate) — giữ isDraft để tác
// giả có thể lưu nháp nhiều lần trước khi thật sự gửi.
// images/coverImage/videos/contentFormat (9/2026 — nhiều ảnh + ảnh đại diện riêng + video + nội dung định
// dạng Bold/Danh sách) — chuẩn hoá lại NGAY SAU vòng gộp field bên dưới bằng ĐÚNG 2 hàm đường TẠO dùng
// (normalizeInternalPostContent()/normalizeInternalPostMedia(), lib/createValidation.js).
const INTERNAL_POST_EDITABLE_FIELDS = ['title', 'content', 'contentFormat', 'attachment', 'images', 'coverImage', 'videos', 'postCategory', 'publishAt', 'training', 'customData'];
// internalNewsManage (quyền MỚI, 11/2026, theo yêu cầu người dùng "thêm quyền sửa xóa bài đăng Nhịp Sống
// HCRC cho người quản lý") — cho sửa bài type NEWS của NGƯỜI KHÁC, cùng giới hạn trạng thái với tác giả
// (DRAFT/NEED_INFO/APPROVED, xem ngay dưới). CHỈ áp dụng type NEWS — SHARE/
// TRAINING không đụng tới (2 loại đó có cơ chế quyền riêng, xem canCreateInternalPostType()).
function editInternalPost(payload, user, post, appData) {
  const canManageNews = post.type === 'NEWS' && !!user.perms?.internalNewsManage;
  if (post.author !== user.username && !user.perms?.admin && !canManageNews) throw new HttpError(403, 'Bạn không có quyền sửa bài đăng này');
  // LỖI ĐÃ VÁ (11/2026, yêu cầu người dùng: "đã phân quyền sửa, xóa bài viết trong Nhịp Sống HCRC/Góc
  // Chia Sẻ nhưng vẫn không thấy nút Sửa, chỉ có Xóa"): trước đây CHỈ cho sửa khi còn DRAFT/NEED_INFO —
  // bài đã ĐĂNG CÔNG KHAI (APPROVED) bị khoá CỨNG cả client lẫn server cho MỌI người kể cả admin, không
  // phải lỗi thiếu quyền. Theo xác nhận của người dùng: mở thêm cho APPROVED, sửa xong GIỮ NGUYÊN trạng
  // thái (không quay lại hàng chờ duyệt) — xem nhánh `wasApproved` ở cuối hàm, KHÔNG chạy qua khối
  // chuyển trạng thái Nháp/Gửi lại bên dưới (vốn chỉ áp dụng cho đường DRAFT/NEED_INFO cũ).
  const wasApproved = post.status === 'APPROVED';
  if (post.status !== 'DRAFT' && post.status !== 'NEED_INFO' && !wasApproved) throw new HttpError(409, 'Bài đăng không còn ở trạng thái được sửa');
  // "attachment" nằm trong INTERNAL_POST_EDITABLE_FIELDS nên đi thẳng từ payload client vào bản ghi —
  // phải kiểm tra ĐÚNG luật URL như lúc TẠO (createValidation.js internalPosts.extraValidate), nếu
  // không thì lỗ hổng stored XSS qua scheme "javascript:" chỉ bị chặn ở đường tạo mới, còn đường SỬA
  // (bài Nháp/bài bị Yêu cầu bổ sung, chính tác giả tự sửa) vẫn mở nguyên.
  if (payload && payload.attachment !== undefined) {
    assertUploadedFileUrl(payload.attachment?.fileUrl, 'Tệp đính kèm');
    // LỖI ĐÃ VÁ (11/2026, "Việc E"): cùng nguyên tắc với video SHARE ở dưới — chặn gán MỚI 1 tài liệu
    // không phải ảnh cho NEWS/SHARE (ô "Tệp Đính Kèm" đã bỏ khỏi form), nhưng vẫn cho GIỮ NGUYÊN đính
    // kèm tài liệu cũ nếu bài đã có từ trước đợt siết này (so URL không đổi = không chặn).
    const isNewAttachment = payload.attachment && payload.attachment.fileUrl !== post.attachment?.fileUrl;
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao): trước đây so `payload.attachment.fileType`
    // (chuỗi client tự khai, không được xác minh) — nay đối chiếu ĐUÔI FILE THẬT trong fileUrl (đã qua
    // verifyFileSignature() lúc upload, không thể giả mạo) qua isInternalPostImageAttachmentUrl(), xem
    // chú thích đầy đủ ở định nghĩa hàm (lib/createValidation.js).
    if ((post.type === 'NEWS' || post.type === 'SHARE') && isNewAttachment && payload.attachment && !isInternalPostImageAttachmentUrl(payload.attachment.fileUrl)) {
      throw new HttpError(400, 'Nhịp Sống HCRC/Góc Chia Sẻ chỉ cho phép đính kèm ảnh, không cho tải tệp tài liệu lên.');
    }
  }
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 3: client LUÔN tự dựng lại nguyên object "training" mới (không
  // đọc lại registeredUsers cũ) mỗi lần gửi sửa, nên sửa 1 bài ĐÀO TẠO đã có người đăng ký (đăng ký được
  // trong lúc còn DRAFT, trước khi tác giả sửa lại ngày/địa điểm/sĩ số) sẽ ÂM THẦM XOÁ SẠCH danh sách đã
  // đăng ký. Giữ nguyên registeredUsers cũ nếu payload không tự gửi kèm danh sách này.
  if (payload && payload.training && typeof payload.training === 'object' && !Array.isArray(payload.training.registeredUsers)) {
    payload.training = {
      ...payload.training,
      registeredUsers: Array.isArray(post.training?.registeredUsers) ? post.training.registeredUsers : []
    };
  }
  // Góc Chia Sẻ (SHARE, 10/2026): CHỈ cho nhúng link YouTube, KHÔNG cho tải file video lên MỚI (xem chú
  // thích đầy đủ ở createValidation.js internalPosts.extraValidate) — nhưng bài SHARE cũ lỡ đã có video
  // TẢI LÊN từ TRƯỚC đợt siết này vẫn phải sửa được các trường khác (title/nội dung...) mà KHÔNG bị chặn
  // oan chỉ vì còn giữ nguyên video cũ đó. Ghi lại danh sách fileUrl video-tải-lên ĐANG CÓ TRƯỚC khi vòng
  // lặp dưới đây ghi đè `post.videos` — dùng để phân biệt "giữ/xoá video cũ" (luôn cho phép) với "thêm
  // video-tải-lên MỚI" (chặn) ngay sau normalizeInternalPostMedia(post) bên dưới.
  const prevUploadVideoUrls = new Set((Array.isArray(post.videos) ? post.videos : [])
    .filter(v => v && v.type !== 'youtube' && v.fileUrl)
    .map(v => v.fileUrl));
  for (const field of INTERNAL_POST_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) post[field] = payload[field];
  }
  // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #9): title/content đi thẳng từ payload ở
  // vòng lặp trên KHÔNG được validate gì — cùng luật bắt buộc + trần độ dài với lúc TẠO (xem
  // createValidation.js internalPosts.extraValidate), tránh đường SỬA xoá trắng/nhồi quá dài mà đường
  // TẠO đã chặn.
  post.title = String(post.title || '').trim().slice(0, 300);
  if (!post.title) throw new HttpError(400, 'Vui lòng nhập tiêu đề bài viết');
  // content: bài contentFormat 'html' sanitize allowlist lại Ở SERVER (không tin client) — bài văn bản
  // thuần giữ nguyên luật cũ (trim + trần 20.000 ký tự). Xem normalizeInternalPostContent().
  normalizeInternalPostContent(post);
  normalizeInternalPostMedia(post);
  if (post.type === 'SHARE' && post.videos.some(v => v.type !== 'youtube' && !prevUploadVideoUrls.has(v.fileUrl))) {
    throw new HttpError(400, 'Góc Chia Sẻ chỉ cho phép nhúng link YouTube, không cho tải file video lên.');
  }
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 3: sửa bài NEWS/SHARE trước đây không đối chiếu lại postCategory
  // theo danh mục hiện có hay validate lại customData bắt buộc — khác đường TẠO (createValidation.js
  // internalPosts.extraValidate làm cả 2 việc này), khiến 1 request sửa thẳng có thể đặt postCategory
  // thành chuỗi không nằm trong danh mục hoặc bỏ trống trường bắt buộc.
  if (post.type === 'NEWS' || post.type === 'SHARE') {
    // modKey tách riêng theo type (10/2026, xem CORE_FIELD_MANIFEST.INTERNAL_POST_NEWS/INTERNAL_POST_SHARE
    // ở core.js) — PHẢI khớp đúng modKey client dùng để thu thập/lưu "Trường Bổ Sung"
    // (collectDynamicFieldsData() ở module-internalcomms-nhipsong.js), nếu không sẽ đọc nhầm danh sách
    // trường bắt buộc của loại bài KHÁC (hoặc key rỗng sau khi migrate, bỏ sót validate).
    validateRequiredCustomData(post.customData, appData?.formTemplates, post.type === 'SHARE' ? 'INTERNAL_POST_SHARE' : 'INTERNAL_POST_NEWS');
    const catList = post.type === 'NEWS' ? (appData?.internalNewsCategories || []) : (appData?.internalShareCategories || []);
    const catKey = (post.postCategory || '').trim();
    if (!catKey || !catList.some(c => c.key === catKey)) {
      throw new HttpError(400, 'Vui lòng chọn chuyên đề hợp lệ cho bài viết');
    }
    post.postCategory = catKey;
  }
  if (post.type === 'NEWS' && post.publishAt) {
    const ts = new Date(post.publishAt).getTime();
    if (!Number.isFinite(ts)) throw new HttpError(400, 'Thời gian đăng bài không hợp lệ');
    post.publishAt = new Date(ts).toISOString();
  } else if (post.type !== 'NEWS') {
    post.publishAt = null;
  }
  if (wasApproved) {
    // Sửa bài ĐÃ ĐĂNG CÔNG KHAI — giữ nguyên post.status = 'APPROVED' (chưa bị khối editable-fields phía
    // trên đụng tới, 'status' không nằm trong INTERNAL_POST_EDITABLE_FIELDS), không chạy qua luồng
    // Nháp/Gửi lại bên dưới (luồng đó chỉ có ý nghĩa khi đang đi TỪ DRAFT/NEED_INFO sang PENDING/APPROVED).
  } else if (payload.draft === true) {
    post.status = 'DRAFT';
  } else {
    // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #13): gọi lại ĐÚNG luật quyền theo type
    // (canCreateInternalPostType(), lib/createValidation.js — cùng hàm nhánh TẠO dùng) TRƯỚC khi tự động
    // APPROVED — nếu người sửa hiện KHÔNG còn đủ quyền loại bài này (VD quyền trainingManage đã bị thu
    // hồi sau khi lưu Nháp), chặn publish, giữ nguyên NEED_INFO (không tự rơi về DRAFT — tác giả không
    // chủ động chọn Lưu Nháp) để họ biết cần liên hệ người có quyền xử lý tiếp thay vì mất dấu bài viết.
    // canManageNews (internalNewsManage, quyền MỚI) được đi tiếp dù KHÔNG có internalNewsCreate — người
    // "quản lý" bài NEWS của người khác không nhất thiết phải tự có quyền "đăng" riêng mới gửi lại được
    // bài đang sửa hộ, khác hẳn canCreateInternalPostType() (gác đường TẠO MỚI, CỐ Ý không đổi).
    if (!canCreateInternalPostType(user, post.type) && !canManageNews) {
      throw new HttpError(403, 'Bạn không còn đủ quyền đăng bài ở phân hệ này — không thể gửi lại. Vui lòng liên hệ người quản trị.');
    }
    post.status = (post.type === 'SHARE' && !user.perms?.admin && !user.perms?.internalPostApprove)
      ? 'PENDING' : 'APPROVED';
    post.infoRequestComment = null;
  }
  return post;
}

// ===================== CÔNG VIỆC (sửa/giao/xóa) =====================
// canManageTasks (sửa) là cờ toàn công ty (admin||taskEdit) — quyền sửa BẤT KỲ công việc nào.
// Gán người nhận thì hẹp hơn: chỉ admin hoặc CHÍNH người đã giao việc đó (assignedBy) — khớp đúng
// 2 nhánh trong confirmCreateTask() ở index.html (không dùng chung 1 điều kiện).
function canManageTasks(user) {
  return !!(user.perms?.admin || user.perms?.taskEdit);
}
function canDeleteTaskPerm(user) {
  return !!(user.perms?.admin || user.perms?.taskDelete);
}
function canAssignSpecificTask(user, task) {
  return !!(user.perms?.admin || task.assignedBy === user.username);
}

// Việc tự giao cho mình (v33.45): không có ai khác để duyệt nên gia hạn có hiệu lực ngay, vẫn ghi lịch sử và đếm số lần.
const isSelfTask = (task) => !!task.assignedBy && task.assignedBy === task.assignedTo;
const RETURN_TASK_DAYS = 7;
const taskDoneMs = (task) => { if (task.doneAtMs) return task.doneAtMs; const h = [...(task.history || [])].reverse().find(x => x.action === 'STATUS_DONE'); return h ? (parseVNDateTime(h.time)?.getTime() || 0) : 0; };
// Người giao trả lại việc đã báo hoàn thành (v33.45), trong 7 ngày: việc quay về Đang thực hiện kèm lý do.
function returnTask(payload, user, task) {
  if (task.assignedBy !== user.username && !user.perms?.admin) throw new HttpError(403, 'Chỉ người giao việc mới trả lại được công việc này');
  if (task.assignedTo === user.username) throw new HttpError(403, 'Bạn là người thực hiện nên không tự trả lại được việc này');
  if (task.status !== 'DONE') throw new HttpError(409, 'Chỉ trả lại được công việc đã báo Hoàn thành');
  const doneMs = taskDoneMs(task);
  if (!doneMs || Date.now() - doneMs > RETURN_TASK_DAYS * 86400000) throw new HttpError(409, `Đã quá ${RETURN_TASK_DAYS} ngày kể từ lúc hoàn thành, không trả lại được nữa. Vui lòng giao việc mới.`);
  const reason = String(payload?.reason || '').trim().slice(0, 1000);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do trả lại');
  task.status = 'DOING'; task.doneAtMs = null; task.returnCount = (task.returnCount || 0) + 1;
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'RETURNED', by: user.username, byName: user.name, time: nowVN(), note: reason });
  return task;
}
// Đổi người giao việc (v33.45): khi người giao đã nghỉ hoặc chuyển bộ phận thì người mới duyệt gia hạn, huỷ.
function changeTaskAssigner(payload, user, task, usersList) {
  if (!canManageTasks(user)) throw new HttpError(403, 'Bạn không có quyền đổi người giao việc');
  if (task.status === 'DONE' || task.status === 'CANCELLED') throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ, không đổi người giao được');
  const waiting = task.pendingExtension || task.pendingCancellation;
  if (task.assignedTo === user.username || waiting?.requestedBy === user.username) throw new HttpError(403, 'Bạn đang thực hiện hoặc đang chờ duyệt ở việc này nên không tự đổi người giao được. Vui lòng nhờ người quản lý công việc khác.');
  const next = findActiveUser(usersList, payload?.assignedBy);
  if (!next) throw new HttpError(400, 'Vui lòng chọn người giao mới từ danh sách (tài khoản đang hoạt động)');
  if (next.username === task.assignedBy) throw new HttpError(400, 'Người này đang là người giao việc rồi');
  if (next.username === task.assignedTo) throw new HttpError(400, 'Người giao mới không được trùng người nhận việc');
  if (waiting?.requestedBy === next.username) throw new HttpError(400, 'Người này đang gửi yêu cầu chờ duyệt ở việc này nên không làm người giao được');
  const oldName = task.assignedByName || task.assignedBy || 'chưa rõ';
  task.assignedBy = next.username; task.assignedByName = next.name;
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'ASSIGNER_CHANGED', by: user.username, byName: user.name, time: nowVN(), note: `Đổi người giao việc từ ${oldName} sang ${next.name}` });
  return task;
}

function resolveAssigneeName(usersList, username) {
  const u = (usersList || []).find(x => x.username === username);
  return u ? u.name : username;
}

// Tra 1 username về ĐÚNG tài khoản đang HOẠT ĐỘNG — khuôn giống hệt bước tra lái xe khi duyệt phiếu xe
// (lib/workflowEngine.js: `users.find(u => u.username === ... && u.active !== false)`), dùng chung cho
// mọi chỗ gán "người thực hiện" của Công Việc.
//
// Trước đây các đường gán người nhận việc chỉ kiểm tra "assignedTo là chuỗi khác rỗng": 1 request tự
// soạn (hoặc 1 dòng chỉ đạo trong biên bản họp khai username bịa) tạo ra Công Việc gán cho tài khoản
// KHÔNG TỒN TẠI / ĐÃ BỊ KHOÁ — không ai đăng nhập được để Nhận Việc/Cập Nhật Tiến Độ, việc treo vĩnh
// viễn (chỉ admin mới đóng/xoá được), đồng thời làm sai lệch mọi thống kê theo người thực hiện.
function findActiveUser(usersList, username) {
  const name = typeof username === 'string' ? username.trim() : '';
  if (!name) return null;
  return (usersList || []).find(u => u.username === name && u.active !== false) || null;
}

function assertActiveAssignee(usersList, username) {
  const found = findActiveUser(usersList, username);
  if (!found) {
    throw new HttpError(400, `Không tìm thấy tài khoản người nhận việc "${username}" (hoặc tài khoản đã bị khoá)`);
  }
  return found;
}

// Công việc tới từ Biên bản họp/Văn bản trình bỏ qua bước "Nhận Việc" — tính tiến độ ngay lúc
// giao/gán, khớp yêu cầu nghiệp vụ (chỉ đạo chính thức coi như đã được giao xong, không cần người
// nhận xác nhận lại). Việc giao trực tiếp (MANUAL) không đi qua assignTask() (đã có assignedTo ngay
// lúc tạo, xem createTask()) nên không bị ảnh hưởng — vẫn giữ TODO + Nhận Việc như cũ.
function shouldSkipAcceptStep(task) {
  return task.sourceType === 'MEETING_MINUTES' || task.sourceType === 'SUBMISSION';
}

// Gán "người nhận" cho 1 Công việc CHƯA có người nhận (tự động sinh từ ý kiến chỉ đạo cuối cùng của
// Văn bản trình — xem buildTaskFromSubmissionComment()). payload.assignedTo có thể là 1 username hoặc
// mảng nhiều username — Văn bản trình chỉ đạo có thể giao cho NHIỀU người thực hiện cùng lúc, mỗi
// người 1 bản ghi Công việc riêng để theo dõi tiến độ độc lập (không dùng chung 1 "assignedTo" mảng vì
// toàn bộ hệ thống — lọc/thống kê/Nhận việc/Cập nhật tiến độ — đều giả định assignedTo là 1 người).
// Người ĐẦU TIÊN trong danh sách được gán thẳng vào bản ghi hiện có (task tham số); những người còn
// lại trả về dưới dạng "extraTasks" (bản sao cùng nội dung, KHÁC id) để route (routes/records.js) tự
// insertTask() sau khi khoá bản ghi gốc đã nhả — cùng khuôn "mutator trả draft phụ, route mới ghi" đã
// dùng cho paymentRequests (xem startContractPayment()).
function assignTask(payload, user, task, usersList) {
  if (!canAssignSpecificTask(user, task)) {
    throw new HttpError(403, 'Bạn không có quyền gán người nhận cho công việc này');
  }
  // Trước đây không kiểm tra công việc còn "chưa có người nhận" hay không — gọi thẳng API vẫn âm thầm
  // đổi người nhận của 1 việc đã có người đang làm dở (lịch sử/subtask cũ vẫn giữ nguyên của người cũ).
  if (task.assignedTo) {
    throw new HttpError(409, 'Công việc này đã có người nhận, không thể gán lại qua thao tác này');
  }
  // Khác editTask/requestExtension/cancelOrRequestCancelTask (đã chặn khi DONE/CANCELLED), assignTask()
  // trước đây không xét task.status — việc đã bị Huỷ (chưa có người nhận, vd chỉ đạo tự sinh) vẫn "Gán
  // người nhận" được sau đó, tự chuyển DOING, coi như chưa từng bị huỷ (phá vỡ giả định CANCELLED là
  // trạng thái kết thúc mà báo cáo/thống kê Công Việc đang dựa vào).
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không thể gán người nhận');
  }
  const rawAssignees = Array.isArray(payload?.assignedTo) ? payload.assignedTo : [payload?.assignedTo];
  const assignees = [...new Set(rawAssignees.filter(u => typeof u === 'string' && u.trim()))];
  if (assignees.length === 0) {
    throw new HttpError(400, 'Thiếu người nhận việc');
  }
  // Mọi người nhận PHẢI là tài khoản hệ thống đang hoạt động — xem findActiveUser() ở trên. Kiểm TRƯỚC
  // khi mutate bất cứ thứ gì (kể cả người đầu tiên) để 1 username sai trong danh sách nhiều người không
  // để lại trạng thái gán dở dang trên bản ghi gốc.
  assignees.forEach(u => assertActiveAssignee(usersList, u));
  const deadline = payload.deadline || '';
  // Người phối hợp cũng PHẢI là tài khoản hệ thống đang hoạt động — cùng lý do assignees ở trên và
  // buildTasksFromDirectives() (sinh việc từ biên bản họp, xác minh rất kỹ qua resolveDirectiveAttendeeServer()).
  // Trước đây collaborators được gán thẳng không qua kiểm tra nào — 1 username bịa/đã khoá lặng lẽ
  // "mất" khỏi công việc, không bao giờ xác nhận tham gia được.
  const rawCollaborators = Array.isArray(payload.collaborators) ? payload.collaborators : [];
  rawCollaborators.forEach(u => assertActiveAssignee(usersList, u));
  const collaborators = [...new Set(rawCollaborators)];
  const skipAccept = shouldSkipAcceptStep(task);
  const startedAt = skipAccept ? nowVN() : null;

  const [firstAssignee, ...restAssignees] = assignees;
  task.assignedTo = firstAssignee;
  task.assignedToName = resolveAssigneeName(usersList, firstAssignee);
  task.deadline = deadline;
  task.collaborators = collaborators;
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'ASSIGNED', by: user.username, byName: user.name, time: nowVN() });
  if (skipAccept) {
    task.status = 'DOING';
    task.startedAt = startedAt;
    task.history.push({ action: 'ACCEPTED', by: user.username, byName: user.name, time: startedAt, note: 'Tự động tính tiến độ ngay khi gán người nhận' });
  }

  const extraTasks = restAssignees.map((username, i) => {
    const cloneStartedAt = skipAccept ? nowVN() : null;
    const cloneHistory = [
      { action: 'CREATED', by: user.username, byName: user.name, time: nowVN() },
      { action: 'ASSIGNED', by: user.username, byName: user.name, time: nowVN() }
    ];
    if (skipAccept) cloneHistory.push({ action: 'ACCEPTED', by: user.username, byName: user.name, time: cloneStartedAt, note: 'Tự động tính tiến độ ngay khi gán người nhận' });
    return {
      id: Date.now() + i + 1,
      title: task.title,
      description: task.description,
      deadline,
      assignedTo: username, assignedToName: resolveAssigneeName(usersList, username),
      externalAssignee: null,
      collaborators, externalCollaborators: [],
      assignedBy: user.username, assignedByName: user.name,
      sourceType: task.sourceType, sourceCode: task.sourceCode, sourceDirectiveId: task.sourceDirectiveId,
      status: skipAccept ? 'DOING' : 'TODO', startedAt: cloneStartedAt,
      extensionCount: 0, lateCount: 0, pendingExtension: null, pendingCancellation: null,
      createdAt: nowVN(),
      history: cloneHistory
    };
  });

  return { item: task, extraTasks };
}

function editTask(payload, user, task, usersList) {
  if (!canManageTasks(user)) {
    throw new HttpError(403, 'Bạn không có quyền sửa công việc');
  }
  // Công việc đã Hoàn thành/Đã huỷ là trạng thái kết thúc — sửa lại tiêu đề/người nhận sau đó sẽ làm
  // lệch số liệu báo cáo của kỳ đã đóng mà không có dấu hiệu gì bất thường. Trước đây route submit
  // thật không tự kiểm tra lại (chỉ ẩn nút "Sửa" ở UI theo isOpenTask cho các nút KHÁC, riêng nút Sửa
  // không hề lọc theo trạng thái này).
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không thể sửa lại');
  }
  if (!payload || typeof payload !== 'object' || !payload.title) {
    throw new HttpError(400, 'Thiếu tiêu đề công việc');
  }
  if (!payload.assignedTo) throw new HttpError(400, 'Thiếu người nhận việc');
  // Người nhận việc mới PHẢI là tài khoản hệ thống đang hoạt động (xem findActiveUser()) — trước đây chỉ
  // cần là chuỗi khác rỗng, sửa việc sang 1 username bịa/đã khoá là cách âm thầm "vứt" 1 công việc đang
  // dở khỏi tầm với của mọi người mà vẫn hiện Đang thực hiện trong báo cáo.
  assertActiveAssignee(usersList, payload.assignedTo);

  // Hạn hoàn thành mới không được SỚM HƠN hạn của bất kỳ công việc nhỏ (subtask) nào đang có — cùng ràng
  // buộc addSubtask() đang kiểm ("hạn công việc nhỏ không vượt quá hạn việc chính"), nhưng trước đây CHỈ
  // kiểm tại thời điểm TẠO subtask: rút ngắn deadline việc chính sau đó không có gì chặn, để lại các
  // subtask có hạn muộn hơn cả việc chính (mâu thuẫn ngay trong 1 bản ghi, không đường nào sửa lại cho
  // hợp lệ vì chính người nhận việc cũng không sửa được deadline).
  const newDeadline = payload.deadline || '';
  if (newDeadline && newDeadline !== task.deadline) {
    const violating = (task.subtasks || []).filter(s => s.dueDate && s.dueDate > newDeadline);
    if (violating.length) {
      const detail = violating.map(s => `"${s.title}" (hạn ${s.dueDate})`).join(', ');
      throw new HttpError(400, `Không thể đặt hạn hoàn thành ${newDeadline}: công việc nhỏ ${detail} có hạn muộn hơn. Vui lòng sửa/xoá công việc nhỏ trước.`);
    }
  }

  // LỖI ĐÃ VÁ (rà soát chuyên sâu Điều Hành, 9/2026): assignTask() đã chặn hẳn việc gán lại người nhận
  // cho 1 công việc ĐÃ có người nhận (409, xem chú thích ở đó) — nhưng editTask() (nút "✏️ Sửa", cho
  // đổi Người Nhận tự do kể cả khi đang DOING) không hề có kiểm tra tương tự: đổi người nhận 1 việc
  // đang "Đang thực hiện" khiến người MỚI thấy việc NGAY LẬP TỨC ở trạng thái DOING dù chưa từng bấm
  // "Nhận việc" (task.startedAt vẫn là thời điểm người CŨ nhận), lịch sử vẫn còn dòng ACCEPTED của
  // người cũ, và canManageSubtasks() (so task.assignedTo === username hiện tại) lập tức trao toàn
  // quyền thêm/tick/xoá các subtask do người CŨ tạo cho người MỚI hoàn toàn không liên quan. Đổi người
  // nhận lúc đang DOING nay bắt buộc reset về TODO (yêu cầu người mới tự "Nhận việc" lại từ đầu) và
  // xoá subtask cũ (đã gắn tiến độ/ngữ cảnh của người cũ, không còn ý nghĩa với người mới) — ghi rõ vào
  // lịch sử để không mất dấu vết.
  const reassignedToSomeoneElse = !!(task.assignedTo && task.assignedTo !== payload.assignedTo);
  const reassignedWhileDoing = reassignedToSomeoneElse && task.status === 'DOING';
  task.title = payload.title;
  task.description = payload.description || '';
  task.deadline = newDeadline;
  const previousAssignedTo = task.assignedTo;
  task.assignedTo = payload.assignedTo;
  task.assignedToName = resolveAssigneeName(usersList, payload.assignedTo);
  // Cùng kiểm tra như assignTask() — collaborators cũng phải là tài khoản hệ thống đang hoạt động.
  const editCollaborators = Array.isArray(payload.collaborators) ? payload.collaborators : [];
  editCollaborators.forEach(u => assertActiveAssignee(usersList, u));
  task.collaborators = [...new Set(editCollaborators)];
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'EDITED', by: user.username, byName: user.name, time: nowVN() });
  if (reassignedWhileDoing) {
    const droppedSubtaskCount = (task.subtasks || []).length;
    task.status = 'TODO';
    task.startedAt = null;
    task.subtasks = [];
    // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): bản vá REASSIGNED_RESET ở trên (v23.57) reset
    // status/subtasks nhưng bỏ sót pendingExtension/pendingCancellation — nếu người nhận CŨ đã gửi 1
    // yêu cầu xin gia hạn/xin huỷ đang chờ người giao việc duyệt (task vẫn DOING lúc đó, 2 field này
    // không đổi status), rồi bị đổi sang người nhận MỚI, object treo đó vẫn còn nguyên (ghi requestedBy
    // = người CŨ không còn liên quan tới việc này nữa). Người MỚI "Nhận việc" lại, làm xong, bấm "Hoàn
    // thành" sẽ bị updateTaskStatusAction() chặn 409 vì "còn yêu cầu chờ duyệt" — không có gợi ý nào
    // trên giao diện giải thích vì sao bị chặn. Dọn sạch cả 2 field, giống cách cancelOrRequestCancelTask()
    // đã làm khi huỷ trực tiếp.
    const droppedPendingNote = [];
    if (task.pendingExtension) droppedPendingNote.push('yêu cầu xin gia hạn');
    if (task.pendingCancellation) droppedPendingNote.push('yêu cầu xin huỷ');
    task.pendingExtension = null;
    task.pendingCancellation = null;
    task.history.push({
      action: 'REASSIGNED_RESET', by: user.username, byName: user.name, time: nowVN(),
      note: `Đổi người nhận từ ${previousAssignedTo} sang ${payload.assignedTo} lúc đang Đang thực hiện — tự đưa về Chưa nhận việc, xoá ${droppedSubtaskCount} công việc nhỏ cũ (thuộc về người nhận trước)`
        + (droppedPendingNote.length ? `, tự huỷ ${droppedPendingNote.join(' và ')} còn treo của người nhận trước` : '')
    });
  } else if (reassignedToSomeoneElse) {
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Trung bình): bản vá ngay phía trên CHỈ phủ nhánh DOING
    // — nhưng requestExtension()/cancelOrRequestCancelTask() (lib/recordActions.js) chỉ chặn khi việc đã
    // DONE/CANCELLED, nghĩa là người nhận việc gửi được "Xin gia hạn"/"Xin huỷ" NGAY KHI việc còn TODO
    // (chưa bấm Nhận việc). Đổi người nhận lúc đó để lại y nguyên object treo của người CŨ: người MỚI
    // không thể bấm "Hoàn thành" (updateTaskStatusAction() chặn 409 "còn yêu cầu chờ duyệt") và cũng
    // không gửi được yêu cầu của chính mình (requestExtension() chặn 409 "đang có 1 yêu cầu chờ duyệt")
    // — hệt bế tắc đã vá cho nhánh DOING. Dọn sạch cho MỌI trạng thái khi đổi người nhận.
    const droppedPendingNote = [];
    if (task.pendingExtension) droppedPendingNote.push('yêu cầu xin gia hạn');
    if (task.pendingCancellation) droppedPendingNote.push('yêu cầu xin huỷ');
    if (droppedPendingNote.length) {
      task.pendingExtension = null;
      task.pendingCancellation = null;
      task.history.push({
        action: 'REASSIGNED_RESET', by: user.username, byName: user.name, time: nowVN(),
        note: `Đổi người nhận từ ${previousAssignedTo} sang ${payload.assignedTo} — tự huỷ ${droppedPendingNote.join(' và ')} còn treo của người nhận trước`
      });
    }
  }
  return task;
}

function assertCanDeleteTask(user) {
  if (!canDeleteTaskPerm(user)) {
    throw new HttpError(403, 'Bạn không có quyền xóa công việc');
  }
}

// Giao việc THỦ CÔNG qua modal (khác việc tự động sinh từ chỉ đạo biên bản — xem
// buildTasksFromDirectives() ở trên, không đòi canManageTasks vì quyền hạn ở đó tới từ việc được phép
// tạo/sửa biên bản, không phải quyền quản lý việc chung).
function createTask(payload, user, usersList, formTemplates) {
  if (!canManageTasks(user)) {
    throw new HttpError(403, 'Bạn không có quyền tạo công việc mới');
  }
  if (!payload || typeof payload !== 'object' || !payload.title) {
    throw new HttpError(400, 'Thiếu tiêu đề công việc');
  }
  if (!payload.assignedTo) throw new HttpError(400, 'Thiếu người nhận việc');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): assignTask()/editTask() đều assertActiveAssignee()
  // cho assignedTo + từng collaborator, nhưng createTask() (tạo việc THỦ CÔNG lần đầu) lại thiếu — có
  // thể tạo việc giao cho tài khoản không tồn tại/đã khoá ngay từ đầu, không hiện tên (assignedToName
  // rỗng) và không ai thực sự nhận được việc.
  assertActiveAssignee(usersList, payload.assignedTo);
  const collaboratorList = Array.isArray(payload.collaborators) ? payload.collaborators : [];
  collaboratorList.forEach((u) => assertActiveAssignee(usersList, u));

  const record = { ...payload, id: Date.now() };
  delete record.eSigns; // chữ ký chỉ sinh ra khi có người duyệt
  record.assignedToName = resolveAssigneeName(usersList, payload.assignedTo);
  record.assignedBy = user.username;
  record.assignedByName = user.name;
  // Các field TRẠNG THÁI/NGUỒN GỐC phải do SERVER gán cứng SAU khi trải payload — cùng khuôn đã vá cho
  // carRegs/officeReqs ở lib/createValidation.js (payload.status/currentStep/history). Trước đây hàm này
  // chỉ trải nguyên payload rồi ghi đè vài field danh tính, nên 1 request tự soạn của người có taskEdit
  // có thể:
  //   - status:'DONE' ngay lúc tạo -> việc "hoàn thành" mà chưa từng qua Nhận Việc/Cập Nhật Tiến Độ,
  //     không có dòng lịch sử nào tương ứng (số liệu hoàn thành khống);
  //   - sourceType/sourceCode trỏ tới 1 Biên Bản Họp/Văn Bản Trình CÓ THẬT mà việc này không hề sinh ra
  //     từ đó -> việc giả mạo hiện lẫn vào phần "Công việc theo chỉ đạo" của hồ sơ nguồn, đồng thời
  //     shouldSkipAcceptStep() coi đây là việc từ chỉ đạo chính thức và bỏ luôn bước Nhận Việc;
  //   - extensionCount/pendingExtension/pendingCancellation tự đặt sẵn (đếm gia hạn khống, hoặc treo sẵn
  //     1 yêu cầu chờ duyệt chưa ai gửi).
  // Giao việc THỦ CÔNG luôn là nguồn MANUAL, luôn bắt đầu ở TODO (chờ người nhận bấm Nhận Việc).
  record.status = 'TODO';
  record.sourceType = 'MANUAL';
  record.sourceCode = '';
  record.extensionCount = 0; record.lateCount = 0;
  for (const k of ['collaboratorAccepts', 'subtasks', 'startedAt', 'doneAtMs', 'lateDoneFor', 'onTimeFor', 'returnCount']) delete record[k]; // máy chủ tự ghi trong quá trình xử lý
  record.pendingExtension = null;
  record.pendingCancellation = null;
  record.history = [{ action: 'CREATED', by: user.username, byName: user.name, time: nowVN() }];
  validateRequiredCustomData(payload.customData, formTemplates, 'TASK');
  return record;
}

// ===================== CÔNG VIỆC (Bước 3 — nhận việc/phối hợp/trạng thái/gia hạn/huỷ) =====================
// 10 hàm client cũ (acceptTask/acceptTaskOnBehalf/confirmCollaboratorParticipation[OnBehalf]/
// updateTaskStatus/confirmRequestExtension/approveExtension/rejectExtension/confirmCancelTask/
// approveCancellation/rejectCancellation) chỉ được chặn bằng hàm JS thuần ở client, y hệt dạng lỗ hổng
// đã vá ở phần sửa/giao/xóa phía trên. Gộp lại còn 5 hàm + 1 engine dùng chung (không phải 10 hàm rời):
//   - acceptTask(): gộp acceptTask + acceptTaskOnBehalf (khác gate + nội dung ghi chú)
//   - confirmCollaboratorParticipation(): gộp bản thân + OnBehalf
//   - updateTaskStatusAction(), requestExtension(), cancelOrRequestCancelTask(): không có cặp để gộp,
//     giữ riêng
//   - resolvePendingTaskAction(): 1 engine dùng chung cho approve/reject của CẢ gia hạn lẫn huỷ việc —
//     2 luồng đó giống hệt nhau ở bước duyệt/từ chối (khác nhau ở request), xem PENDING_TASK_CONFIGS.
//
// LƯU Ý: 1 số gate trước đây chỉ nằm ở hàm MỞ MODAL (openExtensionRequestModal/openCancelTaskModal),
// còn hàm submit thật (confirmRequestExtension/confirmCancelTask) lại KHÔNG tự kiểm tra lại — cùng dạng
// lỗ hổng hệt các bản vá trước (gate chỉ ở client, hàm ghi dữ liệu không xác minh lại). Ở đây xác minh
// LUÔN đúng gate đã ghi trong comment/hành vi modal gốc — không phải đổi nghiệp vụ, mà vá đúng cùng
// dạng lỗ hổng cho nhất quán với các module khác.

function acceptTask(payload, user, task) {
  const onBehalf = !!payload?.onBehalf;
  if (onBehalf) {
    if (!task.externalAssignee) {
      throw new HttpError(400, 'Công việc này có người thực hiện là tài khoản hệ thống, họ cần tự bấm Nhận việc');
    }
    if (!(user.perms?.admin || task.assignedBy === user.username)) {
      throw new HttpError(403, 'Chỉ người giao việc mới có thể xác nhận thay!');
    }
  } else if (task.assignedTo !== user.username) {
    throw new HttpError(403, 'Chỉ người được giao việc mới có thể Nhận việc!');
  }
  if (task.status !== 'TODO') throw new HttpError(409, 'Công việc này đã được nhận/xử lý rồi');

  task.status = 'DOING';
  task.startedAt = nowVN();
  const note = onBehalf ? `Xác nhận thay cho ${task.externalAssignee.name} (ngoài hệ thống)` : 'Đã nhận việc và bắt đầu thực hiện';
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'ACCEPTED', by: user.username, byName: user.name, time: task.startedAt, note });
  return task;
}

function confirmCollaboratorParticipation(payload, user, task) {
  // Client chỉ hiện nút "Xác Nhận Tham Gia" khi isOpenTask (status khác DONE/CANCELLED) — cùng dạng
  // lỗ hổng "gate chỉ ở client" đã vá cho acceptTask()/requestExtension()/cancelOrRequestCancelTask(),
  // nhưng trước đây bị bỏ sót cho hàm này: gọi thẳng API sau khi việc đã đóng vẫn ghi thêm xác nhận
  // tham gia + dòng lịch sử vào 1 việc đã kết thúc, gây nhiễu khi tra cứu lịch sử.
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không thể xác nhận tham gia');
  }
  const externalName = payload?.externalName;
  task.collaboratorAccepts = Array.isArray(task.collaboratorAccepts) ? task.collaboratorAccepts : [];
  task.history = Array.isArray(task.history) ? task.history : [];

  if (externalName) {
    if (!(user.perms?.admin || task.assignedBy === user.username)) {
      throw new HttpError(403, 'Chỉ người giao việc mới có thể xác nhận thay!');
    }
    if (task.collaboratorAccepts.some(c => !c.username && c.name === externalName)) {
      throw new HttpError(409, 'Người này đã được xác nhận tham gia rồi');
    }
    task.collaboratorAccepts.push({ username: null, name: externalName, acceptedAt: nowVN() });
    task.history.push({ action: 'COLLABORATOR_CONFIRMED', by: user.username, byName: user.name, time: nowVN(), note: `Xác nhận tham gia thay cho ${externalName} (ngoài hệ thống)` });
  } else {
    if (!(task.collaborators || []).includes(user.username)) {
      throw new HttpError(403, 'Bạn không phải người phối hợp của công việc này!');
    }
    if (task.collaboratorAccepts.some(c => c.username === user.username)) {
      throw new HttpError(409, 'Bạn đã xác nhận tham gia công việc này rồi');
    }
    task.collaboratorAccepts.push({ username: user.username, name: user.name, acceptedAt: nowVN() });
    task.history.push({ action: 'COLLABORATOR_CONFIRMED', by: user.username, byName: user.name, time: nowVN(), note: 'Xác nhận tham gia phối hợp' });
  }
  return task;
}

// ===================== CÔNG VIỆC NHỎ (subtask) — người nhận việc tự chia nhỏ việc mình đang làm =====
// Tạo/đánh dấu hoàn thành/xoá công việc nhỏ ngay trong "Cập Nhật Tiến Độ" — mỗi subtask có hạn hoàn
// thành riêng (dueDate) nhưng KHÔNG được vượt quá hạn hoàn thành của việc gốc (task.deadline), đúng yêu
// cầu "tổng các công việc không lớn hơn thời hạn được giao việc ban đầu". Chỉ CHÍNH người nhận việc
// (hoặc admin) mới được thao tác — không phải người giao việc/phối hợp.
function canManageSubtasks(user, task) {
  return !!(user.perms?.admin || task.assignedTo === user.username);
}

function addSubtask(payload, user, task) {
  if (!canManageSubtasks(user, task)) {
    throw new HttpError(403, 'Chỉ người nhận việc mới có thể tạo công việc nhỏ');
  }
  if (task.status !== 'DOING') {
    throw new HttpError(409, 'Chỉ tạo được công việc nhỏ khi việc chính đang thực hiện');
  }
  const title = (payload?.title || '').trim();
  const dueDate = (payload?.dueDate || '').trim();
  if (!title) throw new HttpError(400, 'Thiếu tên công việc nhỏ');
  if (!dueDate) throw new HttpError(400, 'Thiếu hạn hoàn thành công việc nhỏ');
  if (task.deadline && dueDate > task.deadline) {
    throw new HttpError(400, `Hạn công việc nhỏ không được vượt quá hạn hoàn thành của việc chính (${task.deadline})`);
  }

  task.subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  task.subtasks.push({ id: Date.now(), title, dueDate, done: false, createdAt: nowVN() });
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'SUBTASK_ADDED', by: user.username, byName: user.name, time: nowVN(), note: `Tạo công việc nhỏ "${title}" (hạn ${dueDate})` });
  return task;
}

function toggleSubtask(payload, user, task) {
  if (!canManageSubtasks(user, task)) {
    throw new HttpError(403, 'Chỉ người nhận việc mới có thể cập nhật công việc nhỏ');
  }
  // Khớp guard của addSubtask() — thiếu ở đây trước đây khiến việc đã Hoàn thành/Huỷ vẫn bật/tắt được
  // công việc nhỏ, âm thầm đổi trạng thái hoàn thành của 1 việc đã đóng.
  if (task.status !== 'DOING') {
    throw new HttpError(409, 'Chỉ cập nhật được công việc nhỏ khi việc chính đang thực hiện');
  }
  const subtaskId = Number(payload?.subtaskId);
  const sub = (task.subtasks || []).find(s => s.id === subtaskId);
  if (!sub) throw new HttpError(404, 'Không tìm thấy công việc nhỏ');
  sub.done = !sub.done;
  sub.doneAt = sub.done ? nowVN() : null;
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'SUBTASK_TOGGLED', by: user.username, byName: user.name, time: nowVN(), note: `${sub.done ? 'Hoàn thành' : 'Mở lại'} công việc nhỏ "${sub.title}"` });
  return task;
}

// Sửa 1 công việc nhỏ đã tạo (subtask, 10/2026 — trước đây chỉ thêm/tick xong/xoá, gõ sai tên hoặc hạn
// phải xoá tạo lại, mất luôn trạng thái đã tick xong) — cùng ràng buộc dueDate không vượt quá hạn việc
// chính như addSubtask().
function editSubtask(payload, user, task) {
  if (!canManageSubtasks(user, task)) {
    throw new HttpError(403, 'Chỉ người nhận việc mới có thể sửa công việc nhỏ');
  }
  if (task.status !== 'DOING') {
    throw new HttpError(409, 'Chỉ sửa được công việc nhỏ khi việc chính đang thực hiện');
  }
  const subtaskId = Number(payload?.subtaskId);
  const sub = (task.subtasks || []).find(s => s.id === subtaskId);
  if (!sub) throw new HttpError(404, 'Không tìm thấy công việc nhỏ');
  const title = (payload?.title || '').trim();
  const dueDate = (payload?.dueDate || '').trim();
  if (!title) throw new HttpError(400, 'Thiếu tên công việc nhỏ');
  if (!dueDate) throw new HttpError(400, 'Thiếu hạn hoàn thành công việc nhỏ');
  if (task.deadline && dueDate > task.deadline) {
    throw new HttpError(400, `Hạn công việc nhỏ không được vượt quá hạn hoàn thành của việc chính (${task.deadline})`);
  }
  const oldTitle = sub.title;
  sub.title = title;
  sub.dueDate = dueDate;
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'SUBTASK_EDITED', by: user.username, byName: user.name, time: nowVN(), note: `Sửa công việc nhỏ "${oldTitle}" → "${title}" (hạn ${dueDate})` });
  return task;
}

function deleteSubtask(payload, user, task) {
  if (!canManageSubtasks(user, task)) {
    throw new HttpError(403, 'Chỉ người nhận việc mới có thể xoá công việc nhỏ');
  }
  if (task.status !== 'DOING') {
    throw new HttpError(409, 'Chỉ xoá được công việc nhỏ khi việc chính đang thực hiện');
  }
  const subtaskId = Number(payload?.subtaskId);
  const idx = (task.subtasks || []).findIndex(s => s.id === subtaskId);
  if (idx === -1) throw new HttpError(404, 'Không tìm thấy công việc nhỏ');
  const [removed] = task.subtasks.splice(idx, 1);
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'SUBTASK_DELETED', by: user.username, byName: user.name, time: nowVN(), note: `Xoá công việc nhỏ "${removed.title}"` });
  return task;
}

// Chuyển trạng thái hợp lệ qua "Cập Nhật Tiến Độ" — khớp ĐÚNG các lựa chọn mà openTaskProgressModal()
// đưa ra ở client (TODO chỉ được sang DOING; DOING được ở lại DOING (chỉ ghi thêm tiến độ) hoặc sang
// DONE). Trước đây không whitelist gì cả và không kiểm tra task.status hiện tại — gọi thẳng API có
// thể "hồi sinh" 1 việc đã CANCELLED quay lại DOING/TODO, hoặc nhảy thẳng TODO->DONE bỏ qua bước Nhận
// Việc, hoặc gửi 1 chuỗi status tuỳ ý phá vỡ các chỗ đếm/thống kê theo status.
const TASK_STATUS_TRANSITIONS = { TODO: ['DOING'], DOING: ['DOING', 'DONE'] };

function updateTaskStatusAction(payload, user, task) {
  if (task.assignedTo !== user.username && task.assignedBy !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Bạn không có quyền cập nhật công việc này!');
  }
  const newStatus = payload?.newStatus;
  if (!newStatus) throw new HttpError(400, 'Thiếu trạng thái mới');
  const allowedNext = TASK_STATUS_TRANSITIONS[task.status];
  if (!allowedNext || !allowedNext.includes(newStatus)) {
    throw new HttpError(409, `Không thể chuyển công việc từ trạng thái hiện tại sang "${newStatus}"`);
  }
  if (newStatus === 'DONE' && task.pendingExtension) {
    throw new HttpError(409, 'Công việc đang có 1 yêu cầu gia hạn chờ duyệt. Vui lòng Đồng ý hoặc Từ chối yêu cầu đó trước khi đóng công việc.');
  }
  if (newStatus === 'DONE' && task.pendingCancellation) {
    throw new HttpError(409, 'Công việc đang có 1 yêu cầu huỷ chờ duyệt. Vui lòng Đồng ý hoặc Từ chối yêu cầu đó trước khi đóng công việc.');
  }
  // Trước đây chỉ chặn DONE khi có yêu cầu gia hạn/huỷ đang chờ — không kiểm tra công việc nhỏ (subtask)
  // còn dở dang, nên có thể đánh dấu "Hoàn thành" dù còn subtask chưa xong, không có dấu hiệu cảnh báo.
  if (newStatus === 'DONE' && (task.subtasks || []).some(s => !s.done)) {
    throw new HttpError(409, 'Công việc còn công việc nhỏ (subtask) chưa hoàn thành. Vui lòng hoàn thành hết trước khi đóng công việc.');
  }
  // Chuyển TODO -> DOING qua đường này (người giao việc/admin bấm hộ) trước đây không ghi startedAt
  // như acceptTask() (đường "Nhận Việc" chính thức) vẫn làm — modal Chi tiết vẫn hiển thị "Chưa nhận
  // việc" dù việc đã "Đang thực hiện", dữ liệu tiến độ không nhất quán.
  if (task.status === 'TODO' && newStatus === 'DOING' && !task.startedAt) {
    task.startedAt = nowVN();
  }
  task.status = newStatus;
  let lateNote = '';
  if (newStatus === 'DONE') {
    task.doneAtMs = Date.now();
    const deadline = String(task.deadline || '').slice(0, 10);
    // Mỗi hạn chỉ đếm trễ một lần, kể cả khi việc bị trả lại rồi hoàn thành lại.
    if (/^\d{4}-\d{2}-\d{2}$/.test(deadline) && require('./attendance').localDateStr(new Date()) > deadline) {
      lateNote = `Hoàn thành trễ hạn ${deadline.split('-').reverse().join('/')}`;
      if (task.onTimeFor === deadline) lateNote = ''; // đã báo xong đúng hạn, làm lại do người giao trả lại thì không tính trễ
      else if (task.lateDoneFor !== deadline) { task.lateCount = (task.lateCount || 0) + 1; task.lateDoneFor = deadline; }
    } else if (deadline) task.onTimeFor = deadline;
  }
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: `STATUS_${newStatus}`, by: user.username, byName: user.name, time: nowVN(), note: [payload?.note || '', lateNote].filter(Boolean).join('. ') });
  return task;
}

function requestExtension(payload, user, task) {
  if (!(task.assignedTo === user.username || user.perms?.admin)) {
    throw new HttpError(403, 'Chỉ người nhận việc mới có thể xin gia hạn!');
  }
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không thể xin gia hạn');
  }
  if (task.pendingCancellation) {
    throw new HttpError(409, 'Công việc đang có 1 yêu cầu huỷ chờ duyệt — không thể xin gia hạn lúc này');
  }
  // Đã có 1 yêu cầu gia hạn ĐANG CHỜ DUYỆT thì không gửi thêm được yêu cầu mới — đối xứng với nhánh
  // "người xin huỷ" ở cancelOrRequestCancelTask() (đã chặn khi có pendingExtension). Trước đây thiếu:
  // lượt xin gia hạn thứ 2 ÂM THẦM ghi đè nguyên object pendingExtension cũ, xoá mất hạn/lý do mà người
  // giao việc đang xem để quyết định (đường dây lịch sử vẫn ghi 2 dòng EXTENSION_REQUESTED nhưng lượt
  // duyệt sau đó chỉ áp dụng hạn của yêu cầu MỚI NHẤT) — người nhận việc có thể "đổi hạn xin" ngay
  // trước khi người giao việc bấm Đồng ý, khiến họ duyệt phải 1 hạn khác với hạn mình đã đọc.
  if (task.pendingExtension && !isSelfTask(task)) {
    throw new HttpError(409, 'Công việc đang có 1 yêu cầu gia hạn chờ duyệt — vui lòng đợi người giao việc Đồng ý/Từ chối trước khi xin gia hạn tiếp');
  }
  const newDeadline = payload?.newDeadline;
  const reason = payload?.reason;
  if (!newDeadline) throw new HttpError(400, 'Vui lòng chọn hạn hoàn thành mới!');
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do xin gia hạn!');
  // "Gia hạn" nghĩa là hạn MỚI phải trễ hơn hạn hiện tại — không có gì chặn trước đây, người nhận việc
  // có thể "xin gia hạn" tới 1 ngày SỚM hơn. Cùng ràng buộc subtask editTask() đang giữ (hạn việc chính
  // không được sớm hơn hạn bất kỳ subtask nào) cũng áp dụng ở đây vì applyApprove() ghi thẳng deadline.
  if (task.deadline && newDeadline <= task.deadline) {
    throw new HttpError(400, `Hạn hoàn thành mới phải trễ hơn hạn hiện tại (${task.deadline})`);
  }
  const violatingSubtasks = (task.subtasks || []).filter(s => s.dueDate && s.dueDate > newDeadline);
  if (violatingSubtasks.length) {
    const detail = violatingSubtasks.map(s => `"${s.title}" (hạn ${s.dueDate})`).join(', ');
    throw new HttpError(400, `Không thể xin gia hạn tới ${newDeadline}: công việc nhỏ ${detail} có hạn muộn hơn.`);
  }

  if (isSelfTask(task)) {
    const note = PENDING_TASK_CONFIGS.extension.applyApprove(task, { newDeadline, reason });
    task.pendingExtension = null;
    task.history = Array.isArray(task.history) ? task.history : [];
    task.history.push({ action: 'EXTENSION_SELF', by: user.username, byName: user.name, time: nowVN(), note: note.replace('Đồng ý gia hạn', 'Tự gia hạn việc của mình') });
    return task;
  }
  task.pendingExtension = { newDeadline, reason, requestedBy: user.username, requestedByName: user.name, requestedAt: nowVN() };
  task.history = Array.isArray(task.history) ? task.history : [];
  task.history.push({ action: 'EXTENSION_REQUESTED', by: user.username, byName: user.name, time: nowVN(), note: `Xin gia hạn tới ${newDeadline}. Lý do: ${reason}` });
  return task;
}

// Khớp đúng confirmCancelTask() ở client: người giao việc/admin huỷ có hiệu lực NGAY; người nhận việc/
// phối hợp gửi YÊU CẦU chờ duyệt.
function cancelOrRequestCancelTask(payload, user, task) {
  const reason = payload?.reason;
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do huỷ!');

  const isAssignerOrAdmin = !!(task.assignedBy === user.username || user.perms?.admin);
  const isRequester = task.assignedTo === user.username || (task.collaborators || []).includes(user.username);
  if (!isAssignerOrAdmin && !isRequester) {
    throw new HttpError(403, 'Bạn không có quyền huỷ công việc này!');
  }
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không thể huỷ lại');
  }

  task.history = Array.isArray(task.history) ? task.history : [];
  if (isAssignerOrAdmin) {
    // Huỷ có hiệu lực NGAY — dọn sạch mọi yêu cầu gia hạn/huỷ đang chờ (nếu có) vì công việc đã đóng,
    // không còn gì để duyệt/từ chối nữa. Trước đây không xoá, khiến nút "Duyệt gia hạn"/"Duyệt huỷ" vẫn
    // hiện cho người giao việc trên 1 công việc đã CANCELLED — duyệt được thì đổi deadline/tăng
    // extensionCount trên công việc đã kết thúc, phá vỡ giả định "CANCELLED là trạng thái kết thúc".
    task.pendingExtension = null;
    task.pendingCancellation = null;
    task.status = 'CANCELLED';
    task.history.push({ action: 'CANCELLED', by: user.username, byName: user.name, time: nowVN(), note: reason });
  } else {
    if (task.pendingExtension) {
      throw new HttpError(409, 'Công việc đang có 1 yêu cầu gia hạn chờ duyệt — không thể xin huỷ lúc này');
    }
    if (task.pendingCancellation) throw new HttpError(409, `Đã có yêu cầu huỷ của ${task.pendingCancellation.requestedByName || 'người khác'} đang chờ duyệt, vui lòng đợi xử lý xong`);
    task.pendingCancellation = { reason, requestedBy: user.username, requestedByName: user.name, requestedAt: nowVN() };
    task.history.push({ action: 'CANCEL_REQUESTED', by: user.username, byName: user.name, time: nowVN(), note: reason });
  }
  return task;
}

// Vòng đời "xin - duyệt/từ chối" của Gia hạn và Huỷ việc giống hệt nhau ở bước DUYỆT/TỪ CHỐI (chỉ
// khác ở bước XIN — xem requestExtension()/cancelOrRequestCancelTask() riêng ở trên) — dùng 1 engine
// chung thay vì lặp lại 4 lần (approveExtension/rejectExtension/approveCancellation/rejectCancellation).
const PENDING_TASK_CONFIGS = {
  extension: {
    field: 'pendingExtension',
    resolveErrorMsg: 'Chỉ người giao việc mới có thể duyệt yêu cầu gia hạn!',
    approvedAction: 'EXTENSION_APPROVED',
    rejectedAction: 'EXTENSION_REJECTED',
    applyApprove: (task, p) => {
      const oldDeadline = task.deadline;
      task.deadline = p.newDeadline;
      task.extensionCount = (task.extensionCount || 0) + 1;
      task.lateCount = (task.lateCount || 0) + 1;
      return `Đồng ý gia hạn từ ${oldDeadline || 'chưa đặt'} sang ${p.newDeadline}. Lý do: ${p.reason}`;
    },
    rejectedNote: (p) => `Từ chối yêu cầu gia hạn tới ${p.newDeadline}`
  },
  cancellation: {
    field: 'pendingCancellation',
    resolveErrorMsg: 'Chỉ người giao việc mới có thể duyệt yêu cầu huỷ!',
    approvedAction: 'CANCELLED', // khớp đúng tên action khi huỷ trực tiếp (cancelOrRequestCancelTask)
    rejectedAction: 'CANCEL_REJECTED',
    applyApprove: (task, p) => {
      task.status = 'CANCELLED';
      // Đồng ý huỷ = công việc đóng lại — dọn nốt yêu cầu gia hạn đang chờ (nếu có, xem giải thích ở
      // cancelOrRequestCancelTask()) để không còn "Duyệt gia hạn" nào treo trên công việc đã CANCELLED.
      task.pendingExtension = null;
      return `Đồng ý huỷ theo yêu cầu của ${p.requestedByName}. Lý do: ${p.reason}`;
    },
    rejectedNote: (p) => `Từ chối yêu cầu huỷ. Lý do xin huỷ: ${p.reason}`
  }
};

function assertCanDecidePendingTask(kind, user, task) {
  const config = PENDING_TASK_CONFIGS[kind];
  const pending = task[config.field];
  if (!pending) throw new HttpError(404, 'Không tìm thấy yêu cầu đang chờ duyệt');
  // 11/2026: đã bỏ `|| user.perms?.admin` — chỉ ĐÚNG người giao việc (assignedBy) mới được quyết định
  // (admin không có trong "quy trình" này thì không được phê duyệt).
  if (task.assignedBy !== user.username) {
    throw new HttpError(403, config.resolveErrorMsg);
  }
  // Chặn tự duyệt/tự từ chối yêu cầu do CHÍNH MÌNH gửi (rà soát chuyên sâu 9/2026, phát hiện #4 — việc TỰ
  // GIAO cho bản thân khá phổ biến với người có taskEdit, khi đó assignedBy === assignedTo === chính họ,
  // nên điều kiện assignedBy===user ở trên vẫn vô tình cho họ tự duyệt luôn yêu cầu gia hạn/huỷ do chính
  // mình xin — task.assignedTo lúc này chính là người ĐÃ GỬI yêu cầu pending đang xét, xem
  // requestExtension()/cancelOrRequestCancelTask() ở trên).
  // ĐỔI QUYẾT ĐỊNH (re-audit lần 5, mức Trung Bình — "Admin vẫn tự duyệt ở Công Việc"): lúc vá lần đầu
  // (9/2026) vẫn cho admin vượt qua nhánh chặn này ("admin vẫn luôn vượt qua được") — NHƯNG đây chính là
  // module BỊ BỎ SÓT khi quyết định "Chặn admin tự duyệt ở TẤT CẢ module, không có ngoại lệ" (11/2026)
  // được áp dụng cho MỌI assertNotSelfDecidingXxx() khác trong file này (bỏ hẳn nhánh admin-bypass).
  // requestExtension()/cancelOrRequestCancelTask() CHO PHÉP admin tự gửi yêu cầu gia hạn/huỷ cho BẤT KỲ
  // task nào (nhánh `|| user.perms?.admin`) — 1 tài khoản admin có thể tự gửi yêu cầu RỒI tự duyệt luôn
  // yêu cầu đó bằng ĐÚNG tài khoản đó, không ai kiểm soát độc lập. Bỏ hẳn admin-bypass ở đây, khớp đúng
  // khuôn các assertNotSelfDecidingXxx() khác.
  // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "resolvePendingTaskAction tự duyệt gia hạn Công Việc do chính
  // mình gửi (admin bypass qua requestExtension)"): điều kiện CHỈ so `task.assignedTo === user.username`
  // — đúng cho trường hợp "tự giao cho bản thân" (assignedBy===assignedTo) nêu ở chú thích trên, NHƯNG
  // requestExtension() còn có nhánh RIÊNG cho phép admin tự gửi yêu cầu gia hạn cho BẤT KỲ task người
  // khác (`task.assignedTo === user.username || user.perms?.admin`) — khi đó `pending.requestedBy` là
  // CHÍNH admin, nhưng `task.assignedTo` vẫn là người nhận việc gốc (KHÁC admin), nên điều kiện cũ
  // không bắt được: admin tự gửi yêu cầu RỒI tự duyệt luôn yêu cầu CHÍNH MÌNH đã gửi, dời hạn/tăng
  // extensionCount mà không qua bất kỳ xét duyệt độc lập của người giao việc (assignedBy) nào. So thêm
  // với `pending.requestedBy` (người THỰC SỰ gửi yêu cầu đang xét) — bắt đúng cả 2 trường hợp.
  // v33.45: chỉ chặn khi CHÍNH họ gửi yêu cầu. Việc tự giao mà người phối hợp xin huỷ thì người giao vẫn duyệt được.
  if ((pending.requestedBy || task.assignedTo) === user.username) {
    throw new HttpError(403, 'Bạn không thể tự duyệt/từ chối yêu cầu do chính mình gửi (việc tự giao cho bản thân)');
  }
  // Công việc có thể đã bị huỷ trực tiếp (isAssignerOrAdmin, xem cancelOrRequestCancelTask()) SAU khi
  // yêu cầu này được gửi nhưng TRƯỚC khi được duyệt/từ chối — trước đây không kiểm tra, cho phép duyệt
  // gia hạn (đổi deadline/tăng extensionCount) trên 1 công việc đã CANCELLED. Nhánh này thực ra hiếm khi
  // chạy tới vì cancelOrRequestCancelTask() giờ đã tự dọn pendingExtension/pendingCancellation khi huỷ
  // trực tiếp — vẫn giữ lại như lớp phòng vệ thứ 2 phòng trường hợp task.status bị đổi qua đường khác.
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'Công việc đã Hoàn thành/Đã huỷ — không còn yêu cầu nào để xử lý');
  }

}
function resolvePendingTaskAction(kind, verb, user, task, payload) {
  assertCanDecidePendingTask(kind, user, task);
  const config = PENDING_TASK_CONFIGS[kind], pending = task[config.field], rejectReason = verb === 'approve' ? null : requireRejectReason(payload);
  task.history = Array.isArray(task.history) ? task.history : [];
  for (const x of pending.infoRequests || []) task.history.push({ action: 'INFO_REQUESTED', by: x.by, byName: x.name, time: x.at, note: `Yêu cầu bổ sung: ${x.comment}${x.answer ? `. Trả lời: ${x.answer}` : ''}` });
  if (verb === 'approve') {
    const note = config.applyApprove(task, pending);
    task[config.field] = null;
    task.history.push({ action: config.approvedAction, by: user.username, byName: user.name, time: nowVN(), note });
    esign.put(task, user, kind === 'extension' ? 'Duyệt gia hạn công việc' : 'Duyệt huỷ công việc', task.history.at(-1).time);
  } else {
    const note = `${config.rejectedNote(pending)}. Lý do từ chối: ${rejectReason}`;
    task[config.field] = null;
    task.history.push({ action: config.rejectedAction, by: user.username, byName: user.name, time: nowVN(), note });
  }
  return task;
}

// ===================== VĂN PHÒNG PHẨM (đóng kỳ đăng ký) =====================
// "Kỳ đăng ký" tự coi là đóng khi đã qua endDate (kiểm tra ngay lúc nộp đăng ký, xem
// lib/createValidation.js CREATE_MODULE_CONFIGS.vppRegistrations) — hàm này chỉ xử lý nhánh NGƯỜI
// QUẢN LÝ tự bấm kết thúc kỳ SỚM (trước endDate, hoặc kỳ không đặt endDate).
function closeVppPeriod(user, period) {
  if (!user.perms?.admin && !user.perms?.vppManage) {
    throw new HttpError(403, 'Chỉ người có quyền quản lý Văn phòng phẩm mới được kết thúc kỳ đăng ký');
  }
  if (period.status === 'CLOSED') throw new HttpError(409, 'Kỳ đăng ký này đã kết thúc từ trước');
  period.status = 'CLOSED';
  period.closedAt = nowVN();
  period.closedBy = user.username;
  return period;
}

// isVppPeriodCurrentlyOpen() — mirror ĐÚNG điều kiện "còn mở" dùng để CHẶN THẬT lúc đăng ký
// (CREATE_MODULE_CONFIGS.vppRegistrations.extraValidate, lib/createValidation.js: `period.status !==
// 'OPEN' || pastEndDate`) — 1 kỳ status='OPEN' NHƯNG đã qua endDate vẫn coi là ĐÃ ĐÓNG (tự đóng theo
// ngày, không cần admin bấm "Kết Thúc Kỳ"). Dùng để quyết định "Sửa Kỳ" (chỉ cho phép khi ĐANG mở) và
// "Mở Lại Kỳ" (chỉ cho phép khi ĐÃ đóng, dù đóng tay hay đóng do qua hạn) — khớp vppPeriodIsOpen() phía
// client (module-vpp.js).
function isVppPeriodCurrentlyOpen(period) {
  if (period.status !== 'OPEN') return false;
  if (!period.endDate) return true;
  return require('./attendance').localDateStr(new Date()) <= period.endDate;
}

// updateVppPeriod() (12/2026, theo yêu cầu người dùng kèm ảnh chụp màn "Kỳ Đăng Ký" — "nếu đang mở thì
// cho phép sửa lại kỳ... bổ sung thông tin") — CHỈ sửa được khi kỳ ĐANG MỞ (isVppPeriodCurrentlyOpen).
// Mirror ĐÚNG phần làm sạch dữ liệu của CREATE_MODULE_CONFIGS.vppPeriods.extraValidate (lib/
// createValidation.js) cho các field có thể sửa — name/startDate/endDate/perPersonBudget/deptHeadcounts/
// deptBudgetRates LUÔN ghi đè theo payload mới; catalogItems CHỈ thay khi payload thật sự gửi kèm (admin
// tải file MỚI để THAY THẾ danh mục) — không gửi (payload.catalogItems rỗng/thiếu) thì GIỮ NGUYÊN danh
// mục hiện có của kỳ, tránh bắt buộc phải tải lại đúng 1 file y hệt mỗi lần chỉ muốn sửa tên/ngày/ngân
// sách. customData (trường bổ sung của Biểu Mẫu) chỉ thay khi payload có gửi. CỐ Ý KHÔNG đụng tới code/creator/creatorName/status/closedAt/closedBy — cùng phạm vi
// "chỉ sửa field nghiệp vụ, không đụng field hệ thống" như updateVppRegistrationDraft() ở trên.
function updateVppPeriod(user, period, body, formTemplates) {
  if (!user.perms?.admin && !user.perms?.vppManage) {
    throw new HttpError(403, 'Chỉ người có quyền quản lý Văn phòng phẩm mới được sửa kỳ đăng ký');
  }
  if (!isVppPeriodCurrentlyOpen(period)) {
    throw new HttpError(409, 'Kỳ đăng ký này đã kết thúc — không thể sửa, chỉ có thể "Mở Lại Kỳ" để đăng ký bổ sung');
  }
  const name = String(body?.name || '').trim();
  if (!name) throw new HttpError(400, 'Thiếu tên kỳ đăng ký');
  const startDate = body?.startDate ? String(body.startDate) : '';
  const endDate = body?.endDate ? String(body.endDate) : '';
  if (startDate && endDate && endDate < startDate) throw new HttpError(400, 'Ngày kết thúc phải sau ngày bắt đầu');

  // Chỉ thay các trường được gửi lên, giữ nguyên phần còn lại (kể cả trường đã đổi tên/bị bỏ khỏi Biểu Mẫu) để sửa ngày
  // hay ngân sách không làm mất dữ liệu cũ.
  if (body?.customData && typeof body.customData === 'object' && !Array.isArray(body.customData)) {
    const fields = formTemplates?.VPP || [];
    const changed = { ...body.customData };
    validateRequiredCustomData(changed, { VPP: fields.filter(f => f.label in changed) }, 'VPP');
    const merged = { ...(period.customData || {}), ...changed };
    const missing = fields.find(f => f.required && (merged[f.label] === undefined || merged[f.label] === null || merged[f.label] === '' || merged[f.label].length === 0));
    if (missing) throw new HttpError(400, `Vui lòng nhập đầy đủ trường bắt buộc: "${missing.label}"`);
    period.customData = merged;
  }
  const itemsRaw = Array.isArray(body?.catalogItems) ? body.catalogItems : null;
  if (itemsRaw) {
    const cleaned = itemsRaw
      .map(it => ({
        code: String(it?.code || '').trim(), name: String(it?.name || '').trim(),
        unit: String(it?.unit || '').trim(), origin: String(it?.origin || '').trim(), spec: String(it?.spec || '').trim(),
        price: (it?.price === null || it?.price === undefined || it?.price === '') ? null
          : (Number.isFinite(Number(it.price)) ? Number(it.price) : null),
        note: String(it?.note || '').trim()
      }))
      .filter(it => it.name);
    if (!cleaned.length) throw new HttpError(400, 'Danh mục mặt hàng trống — vui lòng tải lên file danh mục hợp lệ');
    const priceError = missingPriceError(cleaned);
    if (priceError) throw new HttpError(400, priceError);
    period.catalogItems = cleaned;
    period.catalogFileUrl = body.catalogFileUrl || null;
    period.catalogFileName = body.catalogFileName || null;
  }

  const perPersonBudgetRaw = body?.perPersonBudget;
  period.perPersonBudget = (perPersonBudgetRaw === null || perPersonBudgetRaw === undefined || perPersonBudgetRaw === '')
    ? null : Math.max(0, Number(perPersonBudgetRaw) || 0);
  const headcountsRaw = (body?.deptHeadcounts && typeof body.deptHeadcounts === 'object') ? body.deptHeadcounts : {};
  const cleanedHeadcounts = {};
  Object.keys(headcountsRaw).forEach(dept => {
    const n = Math.max(0, Math.round(Number(headcountsRaw[dept]) || 0));
    if (dept && n > 0) cleanedHeadcounts[dept] = n;
  });
  period.deptHeadcounts = cleanedHeadcounts;
  const ratesRaw = (body?.deptBudgetRates && typeof body.deptBudgetRates === 'object') ? body.deptBudgetRates : {};
  const cleanedRates = {};
  Object.keys(ratesRaw).forEach(dept => {
    const n = Math.max(0, Number(ratesRaw[dept]) || 0);
    if (dept && n > 0) cleanedRates[dept] = n;
  });
  period.deptBudgetRates = cleanedRates;
  period.name = name;
  period.startDate = startDate;
  period.endDate = endDate;
  if (!period.editHistory) period.editHistory = [];
  period.editHistory.push({ action: 'EDIT', by: user.username, byName: user.name, at: nowVN() });
  return period;
}

// reopenVppPeriod() (12/2026, theo yêu cầu người dùng: "đóng rồi thì cho phép mở lại kỳ... để ví dụ có
// sót người đăng ký... CHỈ mở lại nếu có người chưa đăng ký, không thì không cho sửa lại kỳ") — CHỈ mở
// lại được khi kỳ ĐÃ ĐÓNG (dù đóng tay hay tự đóng do qua hạn), VÀ còn ÍT NHẤT 1 người đủ điều kiện đăng
// ký (admin/vppRegisterCreate, không thuộc "Nhóm Không Cấp VPP") nhưng CHƯA có đăng ký ở kỳ này — chặn
// THẬT (không chỉ ẩn nút ở UI) để không ai lỡ mở lại 1 kỳ mà mọi người đã đăng ký đủ. `users`/
// `registrations`/`excludedJobTitles` do nơi gọi (routes/records.js) tải sẵn — hàm này giữ đúng nguyên
// tắc "không tự đọc DB/collection khác" như phần còn lại của file (xem đầu file).
function reopenVppPeriod(user, period, newEndDate, users, registrations, excludedJobTitles) {
  if (!user.perms?.admin && !user.perms?.vppManage) {
    throw new HttpError(403, 'Chỉ người có quyền quản lý Văn phòng phẩm mới được mở lại kỳ đăng ký');
  }
  if (isVppPeriodCurrentlyOpen(period)) throw new HttpError(409, 'Kỳ đăng ký này đang mở, không cần mở lại');
  const eligible = computeVppEligibleUnregisteredUsers(users, registrations, period.id, excludedJobTitles);
  if (!eligible.length) {
    throw new HttpError(409, 'Mọi nhân sự đủ điều kiện đã đăng ký ở kỳ này — không cần mở lại kỳ');
  }
  const endDate = newEndDate ? String(newEndDate) : '';
  if (endDate) {
    const todayStr = require('./attendance').localDateStr(new Date());
    if (endDate < todayStr) throw new HttpError(400, 'Ngày kết thúc mới phải từ hôm nay trở đi');
  }
  period.status = 'OPEN';
  period.endDate = endDate;
  period.closedAt = null;
  period.closedBy = null;
  if (!period.editHistory) period.editHistory = [];
  period.editHistory.push({ action: 'REOPEN', by: user.username, byName: user.name, at: nowVN() });
  return period;
}

// ===================== VĂN PHÒNG PHẨM (nộp/sửa đăng ký NHÁP) =====================
// "Kết thúc chọn" ở giao diện tạo hồ sơ NHÁP qua route /api/create/vppRegistrations (xem
// lib/createValidation.js) — 2 hàm dưới xử lý phần còn lại của vòng đời: sửa nội dung khi còn NHÁP,
// và "Gửi" để chính thức vào quy trình duyệt (NHÁP -> CHỜ DUYỆT, bắt đầu từ bước 1).
// period: CALLER (routes/records.js) tự đọc trước rồi truyền vào, cùng khuôn với
// updateVppRegistrationDraft() bên dưới — trước đây hàm này KHÔNG kiểm tra kỳ còn mở hay không (khác
// updateVppRegistrationDraft đã có), nên NHÁP tạo lúc kỳ còn mở vẫn "Gửi" được sau khi kỳ đã đóng.
// siblingRegs (TỪ v22.5): mảng các đăng ký KHÁC cùng kỳ + cùng phòng ban, ĐANG "giữ chỗ" ngân sách
// (status PENDING hoặc APPROVED — REJECTED/DRAFT không tính, xem CALLER routes/records.js) — CALLER tự
// đọc lại NGAY TRONG khoá vpp_dept_budget:<periodId>:<dept> (withAppLock) trước khi gọi hàm này, để
// không đọc thấy số liệu cũ nếu có request khác đang xử lý song song cùng phòng/cùng kỳ.
// LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Trung bình): 2 điều kiện "ai được đăng ký Văn Phòng Phẩm"
// (có quyền vppRegisterCreate + chức danh KHÔNG nằm trong "Nhóm Không Cấp VPP") trước đây CHỈ được kiểm
// ở đúng lúc TẠO NHÁP (CREATE_MODULE_CONFIGS.vppRegistrations.extraValidate, lib/createValidation.js) —
// nháp tạo hợp lệ hôm trước vẫn "Gửi"/"Sửa" được bình thường sau khi admin đã RÚT quyền đăng ký hoặc đã
// thêm chức danh của người đó vào Nhóm Không Cấp VPP (2 thao tác quản trị có hiệu lực ngay ở mọi nơi
// khác). Kiểm lại ở CẢ 2 mốc còn lại bằng đúng 1 hàm dùng chung dưới đây.
// excludedJobTitles: CALLER (routes/records.js) đọc appData.vppExcludedJobTitles rồi truyền vào — hàm
// thuần, không tự đọc DB (cùng khuôn `period`/`siblingRegs`).
function assertCanStillRegisterVpp(user, excludedJobTitles) {
  if (!user?.perms?.admin && !user?.perms?.vppRegisterCreate) {
    throw new HttpError(403, 'Bạn không có quyền đăng ký Văn Phòng Phẩm — liên hệ người được uỷ quyền đăng ký của phòng mình');
  }
  const excluded = Array.isArray(excludedJobTitles) ? excludedJobTitles : [];
  if (user.jobTitle && excluded.includes(user.jobTitle)) {
    throw new HttpError(403, 'Bạn không thuộc diện được đăng ký Văn phòng phẩm');
  }
}

function submitVppRegistration(user, item, period, siblingRegs, excludedJobTitles) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo đăng ký mới được gửi hồ sơ này');
  assertCanStillRegisterVpp(user, excludedJobTitles);
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đăng ký này không còn ở trạng thái nháp (có thể đã gửi hoặc đã bị xử lý)');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký');
  // LỖI ĐÃ VÁ (re-audit lần 7, mức Thấp — "vppRegistrations hạn đăng ký so sánh UTC"): xem chú thích
  // đầy đủ tại CREATE_MODULE_CONFIGS.vppRegistrations.extraValidate (lib/createValidation.js) — dùng
  // đúng localDateStr(new Date()) thay cho new Date().toISOString().slice(0, 10).
  const todayStr = require('./attendance').localDateStr(new Date());
  const pastEndDate = !!(period.endDate && todayStr > period.endDate);
  if (period.status !== 'OPEN' || pastEndDate) {
    throw new HttpError(409, 'Kỳ đăng ký này đã kết thúc, không thể gửi đăng ký nữa');
  }
  if (vppPeriodNotStarted(period)) throw new HttpError(409, `Kỳ đăng ký này bắt đầu từ ${period.startDate.split('-').reverse().join('/')}, chưa gửi được`);
  if (!Array.isArray(item.items) || !item.items.length) {
    throw new HttpError(400, 'Chưa chọn mặt hàng nào — vui lòng chọn ít nhất 1 mặt hàng trước khi gửi');
  }
  // TỪ v22.5: KHÔNG còn chặn theo mức trần TỪNG NGƯỜI — chặn theo TỔNG NGÂN SÁCH CỦA CẢ PHÒNG BAN
  // (resolveVppDeptBudget() = mức/người của phòng đó × số nhân sự phòng đó, xem lib/vppCatalog.js).
  // "Đã dùng" = tổng các đăng ký KHÁC cùng phòng+cùng kỳ đang PENDING hoặc APPROVED (siblingRegs, CALLER
  // đã lọc sẵn) — DRAFT của người khác chưa gửi thì chưa giữ chỗ gì, REJECTED coi như đã nhả chỗ lại.
  // Không giới hạn riêng số tiền của 1 người — 1 người có thể đăng ký nhiều, miễn quỹ phòng còn đủ.
  const { totalBudget, rateConfiguredButNoHeadcount } = resolveVppDeptBudget(period, item.dept);
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): rate>0 (admin ĐÃ cấu hình mức/người cho phòng này)
  // nhưng headcount=0/thiếu khiến totalBudget tính ra 0 — trước đây rơi thẳng vào nhánh "totalBudget=0
  // -> không giới hạn" bên dưới, để phòng ban này đăng ký không giới hạn dù rõ ràng admin muốn chặn.
  // Chặn hẳn (409, không phải lỗi 400 dữ liệu người dùng) và nêu rõ nguyên nhân để người quản lý VPP
  // vào sửa lại số nhân sự phòng ban của kỳ này — không tự "đoán" cho qua theo hướng nào.
  if (rateConfiguredButNoHeadcount) {
    throw new HttpError(409, `Kỳ đăng ký chưa cấu hình số nhân sự cho phòng "${item.dept}" (đã có mức/người nhưng chưa có số nhân sự) — vui lòng liên hệ người quản lý Văn phòng phẩm cập nhật lại số nhân sự phòng ban trước khi gửi đăng ký.`);
  }
  item.items = fillMissingPrices(item.items, period.catalogItems);
  if (totalBudget > 0) {
    // Hàng chưa có đơn giá trước đây tính 0đ nên lọt qua mức ngân sách. Giá 0 khai rõ trong danh mục thì vẫn hợp lệ.
    const noPrice = item.items.filter(it => it.price === null || it.price === undefined).map(it => it.name);
    if (noPrice.length) {
      throw new HttpError(409, `Chưa có đơn giá của: ${noPrice.slice(0, 5).join(', ')}${noPrice.length > 5 ? ` và ${noPrice.length - 5} mặt hàng khác` : ''}. Phòng "${item.dept}" có mức ngân sách nên chưa gửi được — nhờ người quản lý Văn phòng phẩm bổ sung đơn giá vào danh mục của kỳ, hoặc bỏ các mặt hàng này`);
    }
    const used = (siblingRegs || []).reduce((sum, r) => sum + calcVppItemsTotal(fillMissingPrices(r.items, period.catalogItems)), 0);
    const total = calcVppItemsTotal(item.items);
    if (used + total > totalBudget) {
      const remaining = Math.max(0, totalBudget - used);
      throw new HttpError(400,
        `Ngân sách phòng "${item.dept}" không đủ — đã giữ chỗ ${used.toLocaleString('vi-VN')} đ / tổng ${totalBudget.toLocaleString('vi-VN')} đ ` +
        `(cộng các đăng ký đang chờ duyệt + đã duyệt khác của phòng), còn lại ${remaining.toLocaleString('vi-VN')} đ. ` +
        `Đăng ký này (${total.toLocaleString('vi-VN')} đ) sẽ vượt quá — vui lòng giảm bớt số lượng, hoặc chờ có đăng ký khác bị từ chối/kỳ đăng ký sau.`);
    }
  }
  if (!item.history) item.history = [];
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'SUBMITTED', comment: '', time: nowVN() });
  item.status = 'PENDING';
  item.currentStep = 1;
  return item;
}

// "Hủy đăng ký" — LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): cùng lỗ hổng nghiệp vụ như officeReqs ở
// trên — sau khi "Gửi" (PENDING), người tạo không có cách nào rút lại đăng ký lỡ gửi nhầm/muốn huỷ dù
// CHƯA AI DUYỆT GÌ. Mirror ĐÚNG cancelOfficeReq()/cancelCarReg() (nhánh "PENDING bước 1"). Hủy ở đây tự
// "nhả chỗ" ngân sách phòng ban — submitVppRegistration() ở trên chỉ tính tổng các đăng ký khác đang
// PENDING/APPROVED (siblingRegs, CALLER routes/records.js tự lọc lại mỗi lần Gửi), CANCELLED không nằm
// trong 2 trạng thái đó nên tự động không còn bị tính vào "đã giữ chỗ" của phòng nữa — không cần sửa gì
// thêm ở resolveVppDeptBudget()/submitVppRegistration().
function canCancelVppRegistration(user, item) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  return !!(item && item.creator === user.username);
}

function cancelVppRegistration(user, item, payload) {
  if (!canCancelVppRegistration(user, item)) {
    throw new HttpError(403, 'Bạn không có quyền hủy đăng ký Văn phòng phẩm này');
  }
  const cancellableAtStep1 = item.status === 'PENDING' && (item.currentStep || 1) <= 1;
  if (!cancellableAtStep1) {
    throw new HttpError(409, 'Chỉ hủy được đăng ký chưa ai duyệt (bước 1) — có thể đã được duyệt/từ chối/xử lý ở nơi khác');
  }
  const reason = String(payload?.reason || '').trim();
  item.status = 'CANCELLED';
  item.cancelledAt = nowVN();
  item.cancelledBy = user.username;
  item.cancelledByName = user.name;
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'CANCELLED', comment: reason, time: nowVN() });
  return item;
}

// period: bản ghi kỳ đăng ký tương ứng item.periodId — CALLER (routes/records.js) tự đọc trước rồi
// truyền vào (hàm này không tự đọc DB, giữ đúng nguyên tắc chung — xem đầu file lib/createValidation.js).
function updateVppRegistrationDraft(user, item, payload, period, excludedJobTitles, appData) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo đăng ký mới được sửa hồ sơ này');
  // Cùng 2 điều kiện với lúc TẠO/GỬI — xem assertCanStillRegisterVpp() ở trên (LỖI ĐÃ VÁ 10/2026).
  assertCanStillRegisterVpp(user, excludedJobTitles);
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Đăng ký này không còn ở trạng thái nháp, không thể sửa');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký');
  // LỖI ĐÃ VÁ (re-audit lần 7, mức Thấp — "vppRegistrations hạn đăng ký so sánh UTC"): xem chú thích
  // đầy đủ tại CREATE_MODULE_CONFIGS.vppRegistrations.extraValidate (lib/createValidation.js) — dùng
  // đúng localDateStr(new Date()) thay cho new Date().toISOString().slice(0, 10).
  const todayStr = require('./attendance').localDateStr(new Date());
  const pastEndDate = !!(period.endDate && todayStr > period.endDate);
  if (period.status !== 'OPEN' || pastEndDate) {
    throw new HttpError(409, 'Kỳ đăng ký này đã kết thúc, không thể sửa đăng ký nữa');
  }
  item.items = validateVppRegItems(payload.items, period.catalogItems);
  // "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung
  // bình): sửa NHÁP trước đây chỉ đụng item.items — đổi lựa chọn Cấp/Nhóm phê duyệt cuối ở nháp đã có
  // (VD bật tính năng sau khi nháp đã tạo, hoặc đổi ý muốn thêm/bớt lớp duyệt) bị ÂM THẦM BỎ QUA. Xử lý
  // giống hệt lúc TẠO — chỉ ghi đè khi payload thật sự gửi approvalLevel (client gửi field này khi mount
  // hiện lựa chọn, xem readSelectedExtraApprovalLayers() ở public/js/core.js); không đụng gì nếu module
  // chưa cấu hình đủ (prepareExtraApprovalSelectionForCreate trả null, giữ nguyên field cũ 100%).
  if (payload.approvalLevel !== undefined && appData) {
    const extraApproval = prepareExtraApprovalSelectionForCreate('VPP', payload, appData);
    if (extraApproval) {
      item.extraApprovalLevel = extraApproval.extraApprovalLevel;
      item.extraApprovalLayers = extraApproval.extraApprovalLayers;
    }
  }
  return item;
}

// ===================== BÁO CÁO ĐỊNH KỲ (kỳ báo cáo: đóng sớm/tổng hợp/phát hành) =====================
// Vòng đời: OPEN (nhận nhập liệu, tới khi qua endTime HOẶC admin/reportAggregate đóng sớm) -> CLOSED
// -> Tổng hợp (Merge, dựng compilation.slides từ các reportEntries SUBMITTED đã chọn+sắp thứ tự) ->
// Chỉnh sửa (compilation.status='MERGED', sửa tự do từng slide) -> Phát hành (compilation.status=
// 'PUBLISHED', khoá sửa — có thể "Hủy phát hành" quay lại 'MERGED' để sửa tiếp). Quyền tổng hợp
// (`reportAggregate`) là quyền CHUNG — bất kỳ ai có quyền này đều tổng hợp được MỌI kỳ, không phân
// biệt ai tạo kỳ đó (đã chốt với người yêu cầu, khác mô hình "người duyệt được chỉ định theo từng
// bước" ở nơi khác trong hệ thống).
function isReportPeriodClosed(period) {
  if (period.status === 'CLOSED') return true;
  return !!(period.endTime && Date.now() > new Date(period.endTime).getTime());
}

function canManageReportPeriods(user) {
  return !!(user.perms?.admin || user.perms?.reportManage);
}

function canAggregateReports(user) {
  return !!(user.perms?.admin || user.perms?.reportAggregate);
}

// Người quản lý kỳ tự đóng SỚM (trước endTime) — giống closeVppPeriod(). Đóng rồi thì reportEntries
// không tạo/sửa được nữa (xem CREATE_MODULE_CONFIGS.reportEntries + updateReportEntryDraft dưới đây),
// dù endTime chưa tới.
function closeReportPeriod(user, period) {
  if (!canManageReportPeriods(user)) {
    throw new HttpError(403, 'Chỉ người có quyền quản lý Báo Cáo Định Kỳ mới được đóng kỳ báo cáo');
  }
  if (period.status === 'CLOSED') throw new HttpError(409, 'Kỳ báo cáo này đã đóng từ trước');
  period.status = 'CLOSED';
  period.closedAt = nowVN();
  period.closedBy = user.username;
  return period;
}

// "Gửi": NHÁP -> SUBMITTED (chốt hẳn — đã bỏ luồng "yêu cầu bổ sung", nhân viên không sửa lại được
// nữa sau khi gửi). period: bản ghi kỳ tương ứng item.periodId — CALLER (routes/records.js) đọc trước
// rồi truyền vào, cùng nguyên tắc với updateVppRegistrationDraft().
// Báo cáo bị trả lại để bổ sung (v33.45) vẫn sửa, gửi được dù kỳ đã đóng, miễn là bản tổng hợp chưa phát hành.
const entryCompilation = (item, period) => (item.entryType === 'PDF' ? period?.pdfCompilation : period?.compilation);
function assertEntryEditable(item, period, message) {
  if (!item.returned) { if (isReportPeriodClosed(period)) throw new HttpError(409, message); return; }
  if (entryCompilation(item, period)?.status === 'PUBLISHED') throw new HttpError(409, 'Bản tổng hợp của kỳ này đã phát hành, không sửa hoặc gửi lại báo cáo được nữa');
}
function returnReportEntry(user, item, period, payload) {
  if (!canAggregateReports(user)) throw new HttpError(403, 'Chỉ người tổng hợp mới yêu cầu bổ sung báo cáo được');
  if (item.status !== 'SUBMITTED') throw new HttpError(409, 'Chỉ yêu cầu bổ sung được báo cáo đã gửi');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ báo cáo');
  if (entryCompilation(item, period)?.status === 'PUBLISHED') throw new HttpError(409, 'Bản tổng hợp đã phát hành. Vui lòng "Hủy phát hành" trước khi yêu cầu bổ sung.');
  const reason = String(payload?.reason || '').trim().slice(0, 1000);
  if (!reason) throw new HttpError(400, 'Vui lòng ghi rõ cần bổ sung gì');
  item.status = 'DRAFT';
  item.returned = { by: user.username, name: user.name, at: nowVN(), reason };
  item.returnHistory = [...(Array.isArray(item.returnHistory) ? item.returnHistory : []), item.returned].slice(-20);
  return item;
}
// Bản tổng hợp dựng trước khi báo cáo nguồn bị trả lại hoặc gửi lại thì phải tổng hợp lại, tránh phát hành nội dung cũ.
function assertCompilationFresh(ids, entries, compiledMs) {
  const used = new Set((ids || []).filter(x => x != null));
  const old = (entries || []).filter(e => used.has(e.id) && (e.status !== 'SUBMITTED' || (e.resubmittedMs || 0) > (compiledMs || 0)));
  if (old.length) throw new HttpError(409, `Báo cáo ${old.map(e => `"${e.title}" (${e.dept})`).join(', ')} đã được yêu cầu bổ sung sau khi tổng hợp. Vui lòng tổng hợp lại rồi mới phát hành.`);
}
// Gia hạn hoặc mở lại kỳ (v33.45).
function extendReportPeriod(user, period, payload) {
  if (!canManageReportPeriods(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Báo Cáo Định Kỳ mới gia hạn được kỳ báo cáo');
  if ([period.compilation, period.pdfCompilation].some(c => c?.status === 'PUBLISHED')) throw new HttpError(409, 'Kỳ này đã phát hành bản tổng hợp. Vui lòng "Hủy phát hành" trước khi gia hạn.');
  const next = new Date(payload?.endTime || '').getTime();
  if (!Number.isFinite(next)) throw new HttpError(400, 'Vui lòng chọn hạn chót mới');
  if (next <= Date.now()) throw new HttpError(400, 'Hạn chót mới phải ở trong tương lai');
  const wasClosed = isReportPeriodClosed(period), oldEnd = period.endTime;
  if (!wasClosed && next <= new Date(oldEnd).getTime()) throw new HttpError(400, 'Hạn chót mới phải muộn hơn hạn hiện tại');
  period.endTime = new Date(next).toISOString();
  period.status = 'OPEN'; period.closedAt = null; period.closedBy = null;
  period.notifiedDeadlineThresholds = [];
  period.extensions = [...(Array.isArray(period.extensions) ? period.extensions : []), { by: user.username, byName: user.name, at: nowVN(), from: oldEnd, to: period.endTime, reopened: wasClosed }].slice(-20);
  return period;
}

function submitReportEntry(user, item, period) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo báo cáo mới được gửi báo cáo này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Báo cáo này không còn ở trạng thái nháp (có thể đã gửi rồi)');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ báo cáo');
  assertEntryEditable(item, period, 'Kỳ báo cáo này đã kết thúc, không thể gửi báo cáo nữa');
  if (!item.title || !String(item.title).trim()) {
    throw new HttpError(400, 'Báo cáo còn thiếu tiêu đề — vui lòng bổ sung trước khi gửi');
  }
  item.status = 'SUBMITTED';
  item.submittedAt = nowVN();
  if (item.returnHistory?.length) item.resubmittedMs = Date.now();
  item.returned = null;
  return item;
}

// Sửa nội dung khi báo cáo còn NHÁP — period truyền vào giống submitReportEntry(). Dùng chung
// normalizeReportEntryPayload() với lúc tạo mới (xem lib/createValidation.js CREATE_MODULE_CONFIGS.
// reportEntries) để 2 luồng tạo/sửa luôn validate/chuẩn hoá dữ liệu giống hệt nhau — CreateError ném ra
// từ đó chính là HttpError đổi tên (xem lib/httpErrors.js), nên bắt lỗi phía route vẫn hoạt động đúng.
function updateReportEntryDraft(user, item, payload, period) {
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người tạo báo cáo mới được sửa báo cáo này');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Báo cáo này không còn ở trạng thái nháp, không thể sửa');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ báo cáo');
  assertEntryEditable(item, period, 'Kỳ báo cáo này đã kết thúc, không thể sửa báo cáo nữa');
  const title = String(payload?.title || '').trim();
  if (!title) throw new HttpError(400, 'Thiếu tiêu đề báo cáo');
  const draft = { ...payload, title };
  normalizeReportEntryPayload(draft);
  item.title = draft.title;
  item.fileUrl = draft.fileUrl;
  item.fileName = draft.fileName;
  item.fileType = draft.fileType;
  item.parsedSlides = draft.parsedSlides;
  item.entryType = draft.entryType; // báo cáo dạng cũ nộp lại bằng PDF thì thành báo cáo PDF
  return item;
}

// Tổng hợp (Merge): dựng compilation.slides từ các reportEntries SUBMITTED thuộc ĐÚNG kỳ này mà người
// tổng hợp đã chọn + sắp thứ tự (orderedEntryIds) — snapshot nội dung NGAY LÚC merge (đổi báo cáo gốc
// sau đó, nếu có, không ảnh hưởng slide đã snapshot — nhưng thực tế báo cáo gốc cũng không sửa được
// nữa vì đã SUBMITTED). Cho phép merge lại nhiều lần (chọn lại danh sách/thứ tự khác) khi
// compilation chưa PUBLISHED — muốn sửa sau khi đã phát hành phải "Hủy phát hành" trước.
// entries: TOÀN BỘ reportEntries hiện có — CALLER tự đọc rồi truyền vào (không tự đọc DB, giữ đúng
// nguyên tắc chung của file này).
function mergeReportPeriod(user, period, orderedEntryIds, entries) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!isReportPeriodClosed(period)) {
    throw new HttpError(409, 'Kỳ báo cáo chưa kết thúc — chưa thể tổng hợp');
  }
  if (period.compilation?.status === 'PUBLISHED') {
    throw new HttpError(409, 'Bản tổng hợp đã phát hành — vui lòng "Hủy phát hành" trước khi tổng hợp lại');
  }
  const ids = Array.isArray(orderedEntryIds) ? [...new Set(orderedEntryIds)] : [];
  if (!ids.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 báo cáo để tổng hợp');
  // entryType==='PDF' KHÔNG có parsedSlides (bị loại ở đây, tổng hợp riêng qua mergeReportPeriodPdf() ở
  // dưới, dựng ra period.pdfCompilation TÁCH HẲN khỏi period.compilation) — nếu lọt qua đây sẽ sinh ra 1
  // slide DEPT không có nội dung nào theo sau (parsedSlides=[]), vô nghĩa.
  const periodEntries = (entries || []).filter(e => e.periodId === period.id && e.status === 'SUBMITTED' && e.entryType !== 'PDF');
  // Mỗi báo cáo (1 người/1 kỳ) giờ dựng ra NHIỀU slide theo đúng khuôn mẫu PowerPoint công ty cung cấp
  // (Phòng ban -> Bảng Công Việc Tuần Này -> Bảng Kế Hoạch Tiếp Theo -> Số Liệu -> tối đa 2 slide Khác)
  // thay vì 1 người = 1 slide như trước — slide nào không có nội dung thì bỏ qua, không sinh trang trống.
  // Trang bìa "BÁO CÁO TUẦN" chỉ sinh 1 lần duy nhất cho cả bản tổng hợp.
  //
  // Gom TRƯỚC theo phòng ban (không sinh slide xen kẽ theo đúng thứ tự orderedEntryIds như trước) — mỗi
  // phòng chỉ ra ĐÚNG 1 slide chia (kind DEPT, tên phòng thuần, không kèm tên người) đứng trước TOÀN BỘ
  // nội dung của mọi báo cáo thuộc phòng đó, kể cả khi người tổng hợp chọn/sắp các báo cáo cùng phòng ở
  // các vị trí không liền nhau — để khi họp nhiều phòng, người điều hành chuyển sang phòng nào là gặp
  // đúng 1 slide chia rồi tới hết nội dung phòng đó, không bị lặp lại slide chia giữa chừng. Thứ tự các
  // phòng = thứ tự phòng xuất hiện LẦN ĐẦU trong danh sách đã chọn (người tổng hợp vẫn kiểm soát được
  // phòng nào lên trước qua cách sắp thứ tự); thứ tự người trong cùng 1 phòng giữ nguyên như đã chọn.
  const deptOrder = [];
  const entriesByDept = new Map();
  ids.forEach((id) => {
    const entry = periodEntries.find(e => e.id === id);
    if (!entry) throw new HttpError(400, `Báo cáo #${id} không hợp lệ (không thuộc kỳ này hoặc chưa được gửi)`);
    if (!entriesByDept.has(entry.dept)) { entriesByDept.set(entry.dept, []); deptOrder.push(entry.dept); }
    entriesByDept.get(entry.dept).push(entry);
  });

  const slides = [{ kind: 'COVER', title: `BÁO CÁO TUẦN — ${period.name}` }];
  deptOrder.forEach((dept) => {
    slides.push({ kind: 'DEPT', title: dept });
    entriesByDept.get(dept).forEach((entry) => {
      const common = { sourceEntryId: entry.id, sourceCreatorName: entry.creatorName, sourceDept: entry.dept };
      // Mỗi báo cáo (.pptx đã được TRÌNH DUYỆT người nộp tự đọc thành parsedSlides lúc nộp — xem
      // normalizeReportEntryPayload() ở lib/createValidation.js) sinh ra ĐÚNG 1 slide kind PPTX_SLIDE
      // cho MỖI slide gốc trong file .pptx đó, giữ nguyên thứ tự — không còn gộp theo Công Việc/Kế
      // Hoạch/Số Liệu/Khác như trước (mô hình nhập tay đã bỏ).
      (entry.parsedSlides || []).forEach((ps) => {
        slides.push({
          kind: 'PPTX_SLIDE',
          title: ps.title || '',
          bodyLines: Array.isArray(ps.bodyLines) ? ps.bodyLines : [],
          images: Array.isArray(ps.images) ? ps.images : [],
          ...common
        });
      });
    });
  });
  slides.forEach((s, idx) => { s.order = idx + 1; });
  period.compilation = {
    slides,
    status: 'MERGED', compiledMs: Date.now(),
    compiledBy: user.username, compiledByName: user.name, compiledAt: nowVN(),
    updatedBy: null, updatedByName: null, updatedAt: null,
    publishedBy: null, publishedByName: null, publishedAt: null
  };
  return period;
}

// ===== Tổng hợp/phát hành bằng GHÉP FILE PDF THẬT (entryType==='PDF') — TÁCH RIÊNG hoàn toàn khỏi
// compilation ở trên (dựng từ parsedSlides .pptx), y hệt tinh thần taskCompilation: 2 bên không đè lên
// nhau. Khác compilation, pdfCompilation ghép NGUYÊN VẸN từng trang PDF gốc (không "làm phẳng" qua
// html2canvas như downloadPrPdf() ở client) — giữ đúng định dạng/font/vector gốc. =====
//
// Bước 1 — mergeReportPeriodPdf(): ĐỒNG BỘ, không đụng ổ đĩa — chỉ ghi lại "kế hoạch trang" (thứ tự
// cuối cùng người tổng hợp đã chọn/sắp/xoá) dạng JSON thuần vào period.pdfCompilation.pages. Gọi lại hàm
// này nhiều lần (đổi entries chọn, kéo-thả sắp lại trang, xoá bớt trang) CHÍNH LÀ cách "sửa" duy nhất —
// không có route "update" riêng như updateReportCompilation(), vì bước này không có I/O tốn kém nào cần
// tránh gọi lại. Việc ép buộc sourcePageIndex khớp số trang THẬT của file chỉ xảy ra ở bước 2 (publish)
// bên dưới, vì ở đây server chưa có lý do gì phải mở file — chỉ client (qua pdf.js) mới biết số trang
// lúc này.
//
// entries: TOÀN BỘ reportEntries hiện có — CALLER tự đọc rồi truyền vào, giữ đúng nguyên tắc chung.
function mergeReportPeriodPdf(user, period, orderedEntryIds, pages, entries) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!isReportPeriodClosed(period)) {
    throw new HttpError(409, 'Kỳ báo cáo chưa kết thúc — chưa thể tổng hợp');
  }
  if (period.pdfCompilation?.status === 'PUBLISHED') {
    throw new HttpError(409, 'Bản tổng hợp PDF đã phát hành — vui lòng "Hủy phát hành" trước khi tổng hợp lại');
  }
  const ids = Array.isArray(orderedEntryIds) ? [...new Set(orderedEntryIds)] : [];
  if (!ids.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 báo cáo PDF để tổng hợp');
  const periodEntries = (entries || []).filter(e => e.periodId === period.id && e.status === 'SUBMITTED' && e.entryType === 'PDF');
  const entriesById = new Map(periodEntries.map(e => [e.id, e]));

  // Thứ tự phòng ban: ĐÚNG thuật toán gom-theo-phòng đã dùng ở mergeReportPeriod() bên trên (thứ tự
  // phòng = lần đầu xuất hiện trong danh sách entry đã chọn).
  const deptOrder = [];
  const seenDept = new Set();
  ids.forEach((id) => {
    const entry = entriesById.get(id);
    if (!entry) throw new HttpError(400, `Báo cáo PDF #${id} không hợp lệ (không thuộc kỳ này/chưa gửi/không phải dạng PDF)`);
    if (!seenDept.has(entry.dept)) { seenDept.add(entry.dept); deptOrder.push(entry.dept); }
  });

  const list = Array.isArray(pages) ? pages : [];
  if (!list.length) throw new HttpError(400, 'Bản tổng hợp PDF cần có ít nhất 1 trang');
  // Điểm bảo mật bắt buộc: client chỉ gửi lên {sourceEntryId, sourcePageIndex} — sourceDept/
  // sourceCreatorName/sourceFileUrl/sourceFileName LUÔN dựng lại từ entry đã xác thực ở trên, TUYỆT ĐỐI
  // không tin trực tiếp field nào từ client cho các giá trị này (nếu không, 1 phiên tổng hợp bị lộ có
  // thể trỏ sourceFileUrl sang bất kỳ tệp nào server đọc được khi publish).
  // replacement (11/2026, theo yêu cầu người dùng — "thay trang bằng bản mới"): 1 trang trong bản ghép
  // vẫn GẮN VỚI đúng 1 entry/pageIndex gốc (giữ nguyên dấu vết kiểm tra quyền/thuộc kỳ ở trên) nhưng khi
  // ghép byte thật (publishReportPeriodPdf -> materializeReportPeriodPdf, lib/reportPdfMerge.js) sẽ LẤY
  // NỘI DUNG từ replacement.fileUrl (PDF 1 trang người dùng tải lên riêng) thay vì trang gốc của entry —
  // dùng cho trường hợp 1 trang bị sai/lỗi, phòng ban xuất lại đúng trang đó thành PDF rồi thay vào, không
  // phải nộp lại cả báo cáo. assertUploadedFileUrl() chỉ kiểm ĐÚNG KHUÔN "/uploads/..." — quyền sở hữu
  // thật (chặn giả mạo fileUrl của người khác) đã kiểm RIÊNG ở routes/records.js TRƯỚC khi gọi vào đây
  // (assertPayloadFileUrlsOwnedByUser(), cùng khuôn mọi action route khác nhận fileUrl từ client).
  const cleanedPages = list.map((p, idx) => {
    const entry = entriesById.get(p?.sourceEntryId);
    if (!entry) throw new HttpError(400, `Trang thứ ${idx + 1} tham chiếu tới báo cáo không hợp lệ`);
    if (p?.sourceFileUrl && p.sourceFileUrl !== entry.fileUrl) throw new HttpError(409, `Báo cáo "${entry.title}" vừa gửi lại tệp mới. Vui lòng bấm Làm Mới, chọn lại báo cáo này rồi tổng hợp.`);
    const pageIndex = Number(p?.sourcePageIndex);
    if (!Number.isInteger(pageIndex) || pageIndex < 0) {
      throw new HttpError(400, `Trang thứ ${idx + 1} có số trang nguồn không hợp lệ`);
    }
    let replacement = null;
    if (p?.replacement && typeof p.replacement === 'object') {
      assertUploadedFileUrl(p.replacement.fileUrl, `Tệp thay thế trang thứ ${idx + 1}`);
      if (p.replacement.fileUrl) {
        replacement = {
          fileUrl: p.replacement.fileUrl,
          fileName: String(p.replacement.fileName || '').trim().slice(0, 255)
        };
      }
    }
    return {
      order: idx + 1,
      sourceEntryId: entry.id,
      sourceDept: entry.dept,
      sourceCreatorName: entry.creatorName,
      sourceFileUrl: entry.fileUrl,
      sourceFileName: entry.fileName,
      sourcePageIndex: pageIndex,
      replacement
    };
  });

  period.pdfCompilation = {
    status: 'MERGED', compiledMs: Date.now(),
    deptOrder,
    pages: cleanedPages,
    compiledBy: user.username, compiledByName: user.name, compiledAt: nowVN(),
    publishedBy: null, publishedByName: null, publishedAt: null,
    publishedFileUrl: null, publishedFileName: null
  };
  return period;
}

// Bước 2 — publishReportPeriodPdf(): ASYNC — chạy đọc/ghép/đóng dấu file PDF THẬT (lib/reportPdfMerge.js)
// NGAY TRONG transaction khoá của withLockedRecordForCollection('reportPeriods', id, ...): collection
// này nằm trong MIGRATED_COLLECTIONS (lib/recordStore.js) nên caller thực chất chạy qua
// withLockedRecordById() — hàm đó `await mutatorFn(item)` trong 1 transaction SQL thật (UPDLOCK,
// HOLDLOCK), nên mutator async ở đây AN TOÀN: bản thân khoá dòng đã chặn hoàn toàn race giữa 2 lượt
// merge/publish chồng nhau trên CÙNG 1 kỳ báo cáo, không cần cơ chế khoá lạc quan (kiểu so sánh
// compiledAt) nào thêm. entries: CALLER đọc trước khi vào khoá (đúng nguyên tắc chung — 1 độ trễ nhỏ
// giữa lúc đọc entries và lúc khoá reportPeriods là chấp nhận được, đối xứng với cách mergeReportPeriod()
// ở trên cũng đọc entries trước khi vào khoá).
async function publishReportPeriodPdf(user, period, entries) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!period.pdfCompilation || period.pdfCompilation.status !== 'MERGED') {
    throw new HttpError(409, 'Chưa có bản tổng hợp PDF ở trạng thái sẵn sàng phát hành');
  }
  assertCompilationFresh((period.pdfCompilation.pages || []).map(p => p.sourceEntryId), entries, period.pdfCompilation.compiledMs);
  const { bytes } = await materializeReportPeriodPdf(period.pdfCompilation.pages, entries);
  const { fileUrl, fileName } = writeMergedPdfFile(bytes, period.name);
  period.pdfCompilation.status = 'PUBLISHED';
  period.pdfCompilation.publishedBy = user.username;
  period.pdfCompilation.publishedByName = user.name;
  period.pdfCompilation.publishedAt = nowVN();
  period.pdfCompilation.publishedFileUrl = fileUrl;
  period.pdfCompilation.publishedFileName = fileName;
  return period;
}

function unpublishReportPeriodPdf(user, period) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!period.pdfCompilation || period.pdfCompilation.status !== 'PUBLISHED') {
    throw new HttpError(409, 'Bản tổng hợp PDF này chưa phát hành');
  }
  period.pdfCompilation.status = 'MERGED';
  period.pdfCompilation.publishedBy = null;
  period.pdfCompilation.publishedByName = null;
  period.pdfCompilation.publishedAt = null;
  // File vật lý cũ CỐ Ý để lại mồ côi trên đĩa — đúng quy ước hiện có toàn hệ thống (không có action nào
  // proactively unlink file khi bản ghi chỉ ĐỔI TRẠNG THÁI, chỉ dọn thật khi kỳ báo cáo bị đưa vào Thùng
  // Rác rồi xoá vĩnh viễn — xem unlinkUnreferencedUploads()/collectRecordFileUrls() ở lib/recordStore.js,
  // quét theo regex chuỗi bất kỳ khớp "/uploads/..." nên đã tự phủ luôn publishedFileUrl, không cần sửa).
  period.pdfCompilation.publishedFileUrl = null;
  period.pdfCompilation.publishedFileName = null;
  return period;
}

// Parse ngược chuỗi "HH:MM:SS D/M/YYYY" do new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) sinh ra (nowVN(), dùng
// cho mọi task.history[].time) — bản sao server-side của parseVNDateTime() ở public/index.html (LƯU Ý
// BẢO TRÌ, 2 bản độc lập, phải sửa đồng thời) vì lib/ không dùng chung code với client.
function parseVNDateTime(str) {
  if (!str || typeof str !== 'string') return null;
  const parts = str.trim().split(' ');
  if (parts.length !== 2) return null;
  const [timePart, datePart] = parts;
  const timeBits = timePart.split(':').map(Number);
  const dateBits = datePart.split('/').map(Number);
  if (dateBits.length !== 3 || dateBits.some(isNaN)) return null;
  const [h, mi, s] = timeBits;
  const [d, mo, y] = dateBits;
  const dt = new Date(y, mo - 1, d, h || 0, mi || 0, s || 0);
  return isNaN(dt.getTime()) ? null : dt;
}

const TASK_STATUS_LABELS = { TODO: 'Chưa bắt đầu', DOING: 'Đang thực hiện', DONE: 'Đã hoàn thành', CANCELLED: 'Đã hủy' };

// Tổng Hợp Theo Công Việc — dựng period.taskCompilation.slides từ DB.tasks, TÁCH RIÊNG hoàn toàn khỏi
// period.compilation (bản tổng hợp CHÍNH THỨC dựng từ báo cáo người dùng nộp, mergeReportPeriod() ở
// trên) — mục đích là để 2 bên KHÔNG đè lên nhau, dùng làm căn cứ ĐỐI CHIẾU: so công việc thật ghi
// nhận trong hệ thống với nội dung nhân viên tự báo cáo. Vì vậy taskCompilation KHÔNG có publish/
// slideshow/xuất PDF riêng như compilation — chỉ là bản xem lại (chỉ xem), sinh lại từ đầu mỗi lần
// bấm nút (ghi đè bản taskCompilation cũ, không ảnh hưởng gì tới compilation "chính thức" đang có).
//
// Phạm vi thời gian tính vào kỳ = (mốc hạn chót của kỳ ĐÃ ĐÓNG gần nhất kết thúc TRƯỚC kỳ này, nếu có]
// -> hạn chót kỳ này; kỳ đầu tiên (không có kỳ nào đóng trước đó) thì không giới hạn mốc bắt đầu. Việc
// ĐÃ XONG chỉ tính nếu hoàn thành (history STATUS_DONE gần nhất) rơi vào khoảng này; việc CÒN MỞ
// (TODO/DOING) chỉ tính nếu hạn chót không vượt quá hạn chót kỳ này (việc hạn xa hơn thuộc kỳ sau).
// tasks/users/allPeriods: CALLER tự đọc rồi truyền vào (không tự đọc DB), giữ đúng nguyên tắc chung.
//
// filters (optional, từ bộ lọc UI ở #prSubAggregate): { status?, fromDate?, toDate? }.
// - status: 'TODO'|'DOING'|'DONE' lọc đúng bằng raw.status; 'OVERDUE' là nhóm PHÁI SINH (không phải
//   1 giá trị status thật) nên phải lọc SAU khi đã tính cờ quá hạn của từng việc (xem isOverdue() bên
//   dưới), không lọc theo raw.status như 3 giá trị kia. Để trống/không truyền = không lọc trạng thái
//   (giữ đúng hành vi cũ, chỉ luôn loại CANCELLED).
// - fromDate/toDate ('YYYY-MM-DD', từ <input type=date>): GHI ĐÈ startBoundary/endBoundary tự suy ra
//   ở trên (không phải lọc AND thêm) — vẫn giữ nguyên 2 kiểu ngưỡng khác nhau cho việc ĐÃ XONG (theo
//   thời điểm hoàn thành) và việc CÒN MỞ (theo hạn chót), chỉ khác là mốc do người dùng tự chọn thay vì
//   tự suy ra từ chuỗi kỳ báo cáo. Có ghi đè thì bỏ cảnh báo "khoảng trống ranh giới" (chỉ có ý nghĩa
//   khi mốc tự suy ra từ chuỗi kỳ đóng, không còn ý nghĩa khi người dùng tự chọn khoảng tuỳ ý). Không
//   truyền gì (mặc định) = hành vi y hệt trước đây, không đổi với các nơi gọi cũ.
function mergeReportPeriodByTasks(user, period, tasks, users, allPeriods, filters) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!isReportPeriodClosed(period)) {
    throw new HttpError(409, 'Kỳ báo cáo chưa kết thúc — chưa thể tổng hợp');
  }
  const autoEndBoundary = new Date(period.endTime);
  if (isNaN(autoEndBoundary.getTime())) throw new HttpError(400, 'Kỳ báo cáo thiếu hạn chót hợp lệ');

  let startBoundary = null;
  // immediatePrior: kỳ gần nhất kết thúc TRƯỚC kỳ này, KHÔNG lọc theo status (khác startBoundary ở
  // trên chỉ xét kỳ CLOSED) — dùng để phát hiện khoảng trống ranh giới khi kỳ liền trước còn dang dở
  // (chưa đóng) nhưng có 1 kỳ CLOSED xa hơn được dùng làm mốc thay thế, dễ bỏ sót/trùng việc quanh mốc.
  let immediatePrior = null;
  (allPeriods || []).forEach((p) => {
    if (p.id === period.id || !p.endTime) return;
    const t = new Date(p.extensions?.[0]?.from || p.endTime); // kỳ được gia hạn vẫn lấy mốc ban đầu, không làm lệch kỳ sau
    if (isNaN(t.getTime()) || t >= autoEndBoundary) return;
    if (!immediatePrior || t > immediatePrior.time) immediatePrior = { period: p, time: t };
    if (p.status !== 'CLOSED') return;
    if (!startBoundary || t > startBoundary) startBoundary = t;
  });

  // Ghi đè mốc tự suy ra ở trên nếu người dùng có chọn fromDate/toDate — toDate lấy hết ngày (23:59:59)
  // để không loại việc xảy ra/hết hạn ngay trong ngày đó, fromDate lấy đầu ngày (00:00:00) cùng lý do.
  const hasBoundaryOverride = !!(filters && (filters.fromDate || filters.toDate));
  let endBoundary = autoEndBoundary;
  if (filters && filters.toDate) {
    const d = new Date(`${filters.toDate}T23:59:59.999`);
    if (!isNaN(d.getTime())) endBoundary = d;
  }
  if (filters && filters.fromDate) {
    const d = new Date(`${filters.fromDate}T00:00:00.000`);
    if (!isNaN(d.getTime())) startBoundary = d;
  }

  const boundaryGapWarning = (!hasBoundaryOverride && immediatePrior && (!startBoundary || immediatePrior.time.getTime() !== startBoundary.getTime()))
    ? `Kỳ báo cáo liền trước ("${immediatePrior.period.name || immediatePrior.period.id}") chưa ở trạng thái Đã đóng — phạm vi tổng hợp có thể bỏ sót hoặc trùng công việc quanh ranh giới 2 kỳ.`
    : null;

  const usersByUsername = new Map((users || []).map(u => [u.username, u]));
  const inScope = (dept) => !!(period.deptScope?.all || (period.deptScope?.depts || []).includes(dept));
  // v33.45: so theo NGÀY. Việc có hạn đúng ngày chốt kỳ vẫn còn trong hạn, từ ngày hôm sau mới là quá hạn.
  const endDay = require('./attendance').localDateStr(endBoundary);
  const isOverdue = (t) => t.status !== 'DONE' && !!t._deadlineDay && t._deadlineDay < endDay;
  const GROUP_ORDER = { 'Quá hạn': 0, 'Đang thực hiện': 1, 'Chưa bắt đầu': 2, 'Đã hoàn thành': 3 };
  // Khớp đúng 3 mốc TASK_STATUS đang dùng ở statsText bên dưới (Đã hoàn thành/Đang thực hiện/Chưa bắt
  // đầu) — trước đây nhóm mọi việc chưa Quá hạn và chưa DONE chung 1 nhãn "Đang thực hiện", khiến việc
  // còn TODO (chưa ai Nhận Việc, chưa thực sự bắt đầu) hiện lẫn vào đúng nhóm với việc đang DOING trong
  // bảng danh sách chi tiết — lệch với số liệu counts.TODO/counts.DOING ở khối thống kê ngay phía trên.
  const groupOf = (t) => isOverdue(t) ? 'Quá hạn' : (t.status === 'DONE' ? 'Đã hoàn thành' : (t.status === 'DOING' ? 'Đang thực hiện' : 'Chưa bắt đầu'));

  // Gom công việc theo phòng ban của NGƯỜI ĐƯỢC GIAO (assignedTo) — không xác định được phòng ban
  // (tài khoản assignedTo không còn tồn tại) thì bỏ qua, không tính vào tổng hợp.
  const deptOrder = [];
  const byDept = new Map(); // dept -> Map(username -> { name, tasks: [] })
  (tasks || []).forEach((raw) => {
    if (raw.status === 'CANCELLED') return;
    // Lọc trạng thái thường (không áp dụng cho 'OVERDUE' — nhóm phái sinh, lọc riêng bên dưới sau khi
    // đã tính cờ quá hạn thật của từng việc, vì 1 việc TODO/DOING quá hạn vẫn có raw.status !== 'OVERDUE').
    if (filters?.status && filters.status !== 'OVERDUE' && raw.status !== filters.status) return;
    const assignee = usersByUsername.get(raw.assignedTo);
    const dept = assignee?.dept;
    if (!dept || !inScope(dept)) return;

    const t = { ...raw };
    t._deadlineDay = /^\d{4}-\d{2}-\d{2}/.test(t.deadline || '') ? t.deadline.slice(0, 10) : '';
    if (filters?.status === 'OVERDUE' && !isOverdue(t)) return;
    if (t.status === 'DONE') {
      const doneEntry = [...(t.history || [])].reverse().find(h => h.action === 'STATUS_DONE');
      const doneAt = doneEntry ? parseVNDateTime(doneEntry.time) : null;
      if (!doneAt || doneAt > endBoundary || (startBoundary && doneAt < startBoundary)) return;
    } else if (t._deadlineDay > endDay) {
      return; // hạn chót thuộc kỳ sau, chưa cần báo cáo ở kỳ này
    }

    if (!byDept.has(dept)) { byDept.set(dept, new Map()); deptOrder.push(dept); }
    const deptMap = byDept.get(dept);
    if (!deptMap.has(t.assignedTo)) deptMap.set(t.assignedTo, { name: assignee.name || t.assignedToName || t.assignedTo, tasks: [] });
    deptMap.get(t.assignedTo).tasks.push(t);
  });

  if (!deptOrder.length) {
    throw new HttpError(400, 'Không có công việc nào phù hợp phạm vi/khoảng thời gian của kỳ này để tổng hợp');
  }

  const slides = [{ kind: 'COVER', title: `TỔNG HỢP CÔNG VIỆC — ${period.name}` }];
  deptOrder.forEach((dept) => {
    slides.push({ kind: 'DEPT', title: dept });
    const deptMap = byDept.get(dept);
    const allDeptTasks = [...deptMap.values()].flatMap(v => v.tasks);
    const counts = { DONE: 0, DOING: 0, TODO: 0 };
    let overdueCount = 0;
    allDeptTasks.forEach((t) => {
      counts[t.status] = (counts[t.status] || 0) + 1;
      if (isOverdue(t)) overdueCount++;
    });
    const statsText = [
      `Tổng số công việc: ${allDeptTasks.length}`,
      `— Đã hoàn thành: ${counts.DONE}`,
      `— Đang thực hiện: ${counts.DOING}`,
      `— Chưa bắt đầu: ${counts.TODO}`,
      `— Quá hạn: ${overdueCount}`
    ].join('\n');
    slides.push({ kind: 'TASK_STATS', title: 'THỐNG KÊ CÔNG VIỆC', text: statsText, sourceDept: dept });

    [...deptMap.entries()].forEach(([, info]) => {
      const items = info.tasks
        .map(t => ({
          _group: groupOf(t),
          group: groupOf(t),
          content: t.title || '',
          progress: TASK_STATUS_LABELS[t.status] || t.status,
          deadline: t.deadline || '',
          support: (t.collaborators || []).length ? `Phối hợp: ${t.collaborators.length} người` : ''
        }))
        .sort((a, b) => (GROUP_ORDER[a._group] ?? 9) - (GROUP_ORDER[b._group] ?? 9))
        .map(({ _group, ...rest }) => rest);
      slides.push({ kind: 'TASKS', title: 'DANH SÁCH CÔNG VIỆC', items, sourceCreatorName: info.name, sourceDept: dept });
    });
  });
  slides.forEach((s, idx) => { s.order = idx + 1; });

  period.taskCompilation = {
    slides,
    compiledBy: user.username, compiledByName: user.name, compiledAt: nowVN()
  };
  return { period, warning: boundaryGapWarning };
}

// Gom + dọn danh sách dòng bảng Công Việc/Kế Hoạch — dùng chung cho cả TASKS (progressField='progress')
// và PLAN (progressField='plan'), khớp normalizeReportEntryPayload() ở lib/createValidation.js.
function cleanReportTableItems(arr, progressField) {
  return (Array.isArray(arr) ? arr : [])
    .map(it => ({
      group: String(it?.group || '').trim(),
      content: String(it?.content || '').trim(),
      [progressField]: String(it?.[progressField] || '').trim(),
      deadline: String(it?.deadline || '').trim(),
      support: String(it?.support || '').trim()
    }))
    .filter(it => it.content || it[progressField] || it.deadline || it.support);
}

// Chỉnh sửa slide sau khi đã tổng hợp (thêm/xoá dòng bảng, sửa nội dung/sắp lại thứ tự) — chỉ khi
// compilation.status = 'MERGED' (chưa phát hành). Mỗi loại slide (kind) có bộ field riêng khớp đúng
// mergeReportPeriod() ở trên — không cho đổi kind của 1 slide đã có (chỉ sửa nội dung/xoá/sắp thứ tự).
function updateReportCompilation(user, period, slides) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!period.compilation || period.compilation.status !== 'MERGED') {
    throw new HttpError(409, 'Kỳ báo cáo chưa có bản tổng hợp ở trạng thái đang sửa');
  }
  const list = Array.isArray(slides) ? slides : [];
  if (!list.length) throw new HttpError(400, 'Bản tổng hợp cần có ít nhất 1 slide');
  const validKinds = ['COVER', 'DEPT', 'TASKS', 'PLAN', 'NUMBERS', 'OTHER', 'FILE', 'TASK_STATS', 'PPTX_SLIDE'];
  const IMAGE_KINDS = ['embedded', 'table', 'chart'];
  const cleaned = list.map((s, idx) => {
    const kind = validKinds.includes(s?.kind) ? s.kind : 'OTHER';
    const title = String(s?.title || '').trim();
    // PPTX_SLIDE: slide gốc trong .pptx có thể KHÔNG có tiêu đề (không phải mọi slide PowerPoint đều có
    // khung tiêu đề) — chỉ các kind khác mới bắt buộc phải có tiêu đề.
    if (!title && kind !== 'PPTX_SLIDE') throw new HttpError(400, `Slide thứ ${idx + 1} thiếu tiêu đề`);
    const base = {
      order: idx + 1, kind, title,
      sourceEntryId: s?.sourceEntryId ?? null, sourceCreatorName: s?.sourceCreatorName || '', sourceDept: s?.sourceDept || ''
    };
    if (kind === 'TASKS') return { ...base, items: cleanReportTableItems(s.items, 'progress') };
    if (kind === 'PLAN') return { ...base, items: cleanReportTableItems(s.items, 'plan') };
    if (kind === 'TASK_STATS') return { ...base, text: String(s?.text || '').trim() };
    if (kind === 'NUMBERS' || kind === 'OTHER') {
      return {
        ...base, text: String(s?.text || '').trim(),
        fileUrl: s?.fileUrl || null,
        fileName: s?.fileUrl ? String(s?.fileName || '') : null,
        fileType: s?.fileUrl ? String(s?.fileType || '') : null
      };
    }
    if (kind === 'FILE') {
      return {
        ...base,
        fileUrl: s?.fileUrl || null,
        fileName: s?.fileUrl ? String(s?.fileName || '') : null,
        fileType: s?.fileUrl ? String(s?.fileType || '') : null
      };
    }
    if (kind === 'PPTX_SLIDE') {
      const bodyLines = (Array.isArray(s?.bodyLines) ? s.bodyLines : []).map(l => String(l || '').trim()).filter(Boolean);
      const images = (Array.isArray(s?.images) ? s.images : [])
        .filter(im => im && typeof im.dataUrl === 'string' && im.dataUrl.startsWith('data:image/'))
        .map(im => ({ dataUrl: im.dataUrl, kind: IMAGE_KINDS.includes(im.kind) ? im.kind : 'embedded' }));
      return { ...base, bodyLines, images };
    }
    return base; // COVER / DEPT — chỉ có title
  });
  period.compilation.slides = cleaned;
  period.compilation.updatedBy = user.username;
  period.compilation.updatedByName = user.name;
  period.compilation.updatedAt = nowVN();
  return period;
}

function publishReportPeriod(user, period, entries) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!period.compilation || period.compilation.status !== 'MERGED') {
    throw new HttpError(409, 'Chưa có bản tổng hợp ở trạng thái sẵn sàng phát hành');
  }
  assertCompilationFresh((period.compilation.slides || []).map(s => s.sourceEntryId), entries, period.compilation.compiledMs);
  period.compilation.status = 'PUBLISHED';
  period.compilation.publishedBy = user.username;
  period.compilation.publishedByName = user.name;
  period.compilation.publishedAt = nowVN();
  return period;
}

// Hủy phát hành — quay lại 'MERGED' để sửa tiếp, không xoá slide đã có.
function unpublishReportPeriod(user, period) {
  if (!canAggregateReports(user)) {
    throw new HttpError(403, 'Bạn không có quyền tổng hợp Báo Cáo Định Kỳ');
  }
  if (!period.compilation || period.compilation.status !== 'PUBLISHED') {
    throw new HttpError(409, 'Bản tổng hợp này chưa phát hành');
  }
  period.compilation.status = 'MERGED';
  period.compilation.publishedBy = null;
  period.compilation.publishedByName = null;
  period.compilation.publishedAt = null;
  return period;
}

// ===== ĐÀO TẠO (module con "Truyền Thông Nội Bộ" > Đào tạo) =====
// Đợt 3: tách cờ internalTrainingCreate cũ (đăng bài/tạo lớp/tài liệu/lộ trình) thành 2 quyền:
// - trainingManage: TOÀN QUYỀN — tạo mới lớp/tài liệu/bài test/lộ trình, quản lý roster/kết quả của
//   BẤT KỲ lớp nào (không còn giới hạn theo người TẠO lớp như cờ cũ), quản lý lộ trình thăng tiến.
// - trainingInstruct: KHÔNG tạo lớp mới được, nhưng quản lý được roster/kết quả của ĐÚNG (các) lớp mà
//   họ được gán làm giảng viên (cls.instructorUsername === username, xem canManageTrainingClass() ngay
//   dưới) — không đụng được lớp của giảng viên khác, không quản lý lộ trình/ngân hàng câu hỏi.
// 11/2026: đã bỏ `user.perms?.admin ||` — admin phải có đúng trainingManage mới quản lý được Đào Tạo.
function canManageTraining(user) {
  return !!(user.perms?.trainingManage);
}

// Quyền quản lý MỘT lớp học cụ thể (roster/kết quả/sửa nội dung/chuyển trạng thái buổi học) — dùng
// chung cho mọi hành động theo-từng-lớp bên dưới VÀ ở routes/trainingRoster.js (mã QR). Thay thế hẳn
// kiểu kiểm tra "cls.creator === user.username" cũ (Đợt 3 trở về trước): trainingManage giờ quản lý
// được MỌI lớp bất kể ai tạo, còn trainingInstruct chỉ quản lý đúng lớp mình được gán làm giảng viên —
// lớp cũ CHƯA có instructorUsername (dữ liệu nhập tay từ trước tính năng này, xem
// createValidation.js) thì KHÔNG ai thuộc diện trainingInstruct quản lý được, chỉ trainingManage/admin
// (giảm nhẹ có chủ đích, tránh đoán nhầm giảng viên cho dữ liệu cũ).
// 11/2026: đã bỏ `user?.perms?.admin ||` — admin phải có đúng trainingManage/trainingInstruct(giảng
// viên của lớp) mới quản lý được.
function canManageTrainingClass(user, cls) {
  if (user?.perms?.trainingManage) return true;
  return !!(user?.perms?.trainingInstruct && cls?.instructorUsername && cls.instructorUsername === user.username);
}

// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình — "Tự chấm/tự xác nhận/tự cấp chứng chỉ đào tạo cho chính
// mình"): 7 hành động Đào Tạo dưới đây (setTrainingRegistrationResult()/gradeTrainingTestEssayAnswers()/
// confirmOnboardingStage()/evaluateOnboardingStage3()/reevaluateOnboardingStage3()/
// issueOnboardingCertificate()/confirmCareerPathForEmployee()) chỉ gác bằng canManageTraining()/
// canManageTrainingClass()/canEvaluateOnboardingStage3() (trainingManage/trainingInstruct/
// onboardingEvaluate/admin) — KHÔNG hề kiểm actor có PHẢI LÀ chính người đang được chấm/xác nhận/cấp
// chứng chỉ hay không. 1 tài khoản vừa có quyền quản lý đào tạo (VD giảng viên nội bộ kiêm quản lý đào
// tạo = trainingManage, hoặc quản lý trực tiếp = onboardingEvaluate) nhưng ĐANG đồng thời là học
// viên/nhân viên mới ở CHÍNH lớp/lộ trình/hồ sơ đó có thể tự chấm Đạt bài test/kết quả lớp của mình, tự
// xác nhận Giai đoạn 1/2 Tân Binh hoặc Cấp bậc Thăng Tiến của mình, tự đánh giá Giai đoạn 3 của mình, rồi
// tự cấp luôn Chứng Chỉ Hoàn Thành — không ai khác xác nhận lại. canEvaluateOnboardingStage3() càng dễ
// lọt vì so dept TRỰC TIẾP (traineeUser.dept === user.dept) — dept của CHÍNH MÌNH luôn trùng với dept của
// mình, nên điều kiện "cùng phòng ban" KHÔNG loại trừ được trường hợp tự đánh giá.
// Cùng tinh thần "không ai tự duyệt được thứ do chính mình tạo" (các assertNotSelfDecidingXxx() khác
// trong file này) — chặn CỨNG, không phân biệt admin (khớp quyết định 11/2026 "Chặn admin tự duyệt ở
// TẤT CẢ module, không có ngoại lệ").
function assertNotSelfInTrainingAction(user, targetUsername, actionLabel) {
  if (targetUsername && targetUsername === user?.username) {
    throw new HttpError(403, `Bạn không thể tự ${actionLabel} cho chính mình — cần người quản lý đào tạo khác thực hiện`);
  }
}

// Đợt 9 — học viên tự gửi KHÔNG còn huỷ có hiệu lực ngay nữa: chỉ tạo 1 yêu cầu đang chờ
// (pendingCancellation), phải được trainingManage duyệt mới thật sự chuyển sang CANCELLED (xem
// approveCancelTrainingRegistration() ngay dưới) — tránh học viên tự ý bỏ lớp giữa chừng phá vỡ sĩ
// số/kế hoạch đã chốt mà không ai hay biết. 11/2026 (quyết định của người dùng): đã bỏ nhánh admin tự
// huỷ hộ ai đó + có hiệu lực NGAY — admin giờ đi qua ĐÚNG cùng luồng như bất kỳ user khác (chỉ huỷ được
// đăng ký của CHÍNH MÌNH, và cũng chỉ tạo pendingCancellation chờ trainingManage duyệt, không còn
// "cấp thẩm quyền cao nhất" tự động bỏ qua bước duyệt).
function cancelTrainingRegistration(payload, user, reg) {
  if (reg.creator !== user.username) {
    throw new HttpError(403, 'Bạn chỉ có thể huỷ đăng ký của chính mình');
  }
  if (reg.result !== 'REGISTERED') {
    throw new HttpError(409, 'Đăng ký này không còn ở trạng thái có thể huỷ');
  }
  if (reg.pendingCancellation) {
    throw new HttpError(409, 'Bạn đã gửi yêu cầu huỷ đăng ký này từ trước, đang chờ duyệt');
  }
  reg.pendingCancellation = {
    reason: payload?.reason ? String(payload.reason).trim() : '',
    requestedBy: user.username, requestedByName: user.name, requestedAt: nowVN()
  };
  delete reg.cancelRejected;
  return reg;
}

// Duyệt/từ chối yêu cầu huỷ ở trên — CỐ Ý chỉ trainingManage/admin (KHÔNG mở cho trainingInstruct dù
// giảng viên đó quản lý được lớp, vì đây là quyết định ảnh hưởng tới kế hoạch đào tạo chung của Nhân Sự,
// không phải nghiệp vụ giảng dạy đơn thuần của giảng viên).
// 11/2026: đã bỏ `!user.perms?.admin &&` — admin phải có đúng trainingManage mới duyệt được.
function approveCancelTrainingRegistration(payload, user, reg) {
  if (!user.perms?.trainingManage) {
    throw new HttpError(403, 'Bạn không có quyền duyệt yêu cầu huỷ đăng ký lớp học');
  }
  if (!reg.pendingCancellation) throw new HttpError(404, 'Không tìm thấy yêu cầu huỷ đang chờ duyệt');
  // LỖI ĐÃ VÁ (re-audit lần 7, mức TB — "approveCancelTrainingRegistration/rejectCancelTrainingRegistration
  // thiếu chặn tự duyệt"): khác 7 hành động Đào Tạo khác cùng bản chất (setTrainingRegistrationResult/
  // gradeTrainingTestEssayAnswers/confirmOnboardingStage/evaluateOnboardingStage3/
  // reevaluateOnboardingStage3/issueOnboardingCertificate/confirmCareerPathForEmployee — đều đã có
  // assertNotSelfInTrainingAction()), hàm này chỉ kiểm quyền trainingManage/admin, KHÔNG so reg.creator
  // với user.username. Nhân viên có trainingManage (không phải admin) tự đăng ký 1 lớp học, gọi /cancel
  // (tạo pendingCancellation vì không phải admin), rồi tự gọi /approve-cancel bằng chính quyền
  // trainingManage của mình -> tự huỷ đăng ký ngay lập tức, vô hiệu hoàn toàn mục đích pendingCancellation
  // (giữ sĩ số/kế hoạch lớp, ảnh hưởng điều kiện "Đạt" của Lộ Trình Thăng Tiến/Tân Binh). Chặn CỨNG,
  // không phân biệt admin (khớp quyết định 11/2026 "Chặn admin tự duyệt ở TẤT CẢ module, không có ngoại
  // lệ" — cùng khuôn assertNotSelfInTrainingAction() đã áp dụng cho 7 hành động kia).
  assertNotSelfInTrainingAction(user, reg.creator, 'duyệt yêu cầu huỷ đăng ký');
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Cao — cụm Đào Tạo): trước đây hàm này KHÔNG kiểm lại
  // reg.result (khác hẳn cancelTrainingRegistration() ngay trên đã có check 409 tương tự), nên 1 yêu cầu
  // huỷ gửi lúc còn REGISTERED mà tới khi duyệt học viên ĐÃ thi xong (PASSED/FAILED, có thể do tự động
  // chấm ngay sau đó) vẫn bị đè thẳng thành CANCELLED — xoá trắng kết quả ĐẠT đã thi thật, kéo theo mất
  // điều kiện "Đạt" của Lộ Trình Thăng Tiến/Tân Binh (đều đếm theo trainingRegistrations PASSED), KHÔNG
  // có đường quay lại (không có action nào đưa CANCELLED về lại PASSED). Chặn hẳn ở đây: có kết quả rồi
  // thì không duyệt huỷ nữa, người duyệt dùng "Từ chối" (rejectCancelTrainingRegistration()) để gỡ yêu
  // cầu treo. Các luồng ghi kết quả (setTrainingRegistrationResult()/applyAutoGradedTestResult()) cũng
  // đã tự dọn pendingCancellation nên trường hợp này chỉ còn xảy ra với dữ liệu cũ.
  if (reg.result !== 'REGISTERED') {
    throw new HttpError(409, 'Học viên đã có kết quả học tập (Đạt/Không đạt) cho lớp này nên không thể duyệt huỷ đăng ký nữa — duyệt huỷ sẽ xoá mất kết quả đã thi. Vui lòng bấm "Từ chối" để gỡ yêu cầu huỷ đang treo.');
  }
  reg.result = 'CANCELLED';
  reg.resultBy = user.username;
  reg.resultByName = user.name;
  reg.resultAt = nowVN();
  reg.pendingCancellation = null;
  return esign.put(reg, user, 'Duyệt huỷ đăng ký lớp', reg.resultAt);
}
// Người quản lý đào tạo đưa học viên đăng ký nhầm ra khỏi lớp (v33.75). Người đã hoàn thành thì không loại; kết quả cũ (nếu trượt) giữ lại trong removed.
// block: không cho tự đăng ký lại lớp này; quản lý vẫn thêm lại được bằng Thêm Học Viên.
function removeTrainingRegistration(payload, user, reg) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền loại học viên khỏi lớp');
  assertNotSelfInTrainingAction(user, reg.creator, 'loại khỏi lớp');
  if (reg.result === 'CANCELLED') throw new HttpError(409, 'Học viên này không còn trong lớp, vui lòng tải lại');
  if (reg.result === 'PASSED') throw new HttpError(409, 'Học viên đã hoàn thành lớp này nên không loại được');
  const reason = String(payload?.reason || '').trim().slice(0, 500);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do');
  const at = nowVN();
  reg.removed = { reason, block: payload?.block === true, by: user.username, byName: user.name, at, prevResult: reg.result, prevScore: reg.score ?? null, prevAttempt: reg.resultAttempt ?? null };
  Object.assign(reg, { result: 'CANCELLED', resultBy: user.username, resultByName: user.name, resultAt: at, pendingCancellation: null });
  return reg;
}
// Lần đăng ký gần nhất của người này ở lớp bị loại kèm "không đăng ký lại".
function isBlockedFromTrainingClass(regs, classId, username) {
  const last = (regs || []).filter(r => r.classId === classId && r.creator === username).reduce((a, b) => (!a || b.id > a.id ? b : a), null);
  return last?.result === 'CANCELLED' && last.removed?.block === true;
}
// Người đã thi trượt, bị loại rồi vào lại thì giữ kết quả trượt (vẫn làm lại bài test được), không để kẹt ở "Đang học".
function keptFailedResult(regs, cls, username) {
  if (cls.testId == null) return {};
  const last = (regs || []).filter(r => r.classId === cls.id && r.creator === username).reduce((a, b) => (!a || b.id > a.id ? b : a), null), was = last?.result === 'CANCELLED' && last.removed;
  return was && was.prevResult === 'FAILED' ? { result: 'FAILED', score: was.prevScore ?? null, ...(was.prevAttempt ? { resultAttempt: was.prevAttempt } : {}), resultBy: was.by, resultByName: was.byName, resultAt: was.at } : {};
}
// 11/2026: đã bỏ `!user.perms?.admin &&` — admin phải có đúng trainingManage mới từ chối được.
function assertCanDecideCancelTraining(user, reg) { if (!user.perms?.trainingManage) throw new HttpError(403, 'Bạn không có quyền xử lý yêu cầu huỷ đăng ký lớp học'); assertNotSelfInTrainingAction(user, reg.creator, 'xử lý yêu cầu huỷ đăng ký'); }
function rejectCancelTrainingRegistration(payload, user, reg) {
  if (!user.perms?.trainingManage) {
    throw new HttpError(403, 'Bạn không có quyền từ chối yêu cầu huỷ đăng ký lớp học');
  }
  if (!reg.pendingCancellation) throw new HttpError(404, 'Không tìm thấy yêu cầu huỷ đang chờ duyệt');
  // LỖI ĐÃ VÁ (re-audit lần 7, mức TB) — cùng lý do với approveCancelTrainingRegistration() ở trên:
  // chặn tự quyết định (duyệt HOẶC từ chối) yêu cầu huỷ do chính mình gửi, không có ngoại lệ admin.
  assertNotSelfInTrainingAction(user, reg.creator, 'từ chối yêu cầu huỷ đăng ký');
  reg.cancelRejected = { reason: requireRejectReason(payload), by: user.username, byName: user.name, at: nowVN() };
  reg.pendingCancellation = null;
  return reg;
}

// Đợt 9 — bắt buộc "học xong mới thi" cho lớp ONLINE: cls.documentIds (giáo trình bắt buộc, chọn lúc
// tạo/sửa lớp) học viên phải tự đánh dấu đã xem TỪNG tài liệu qua đây trước khi route submit-test cho
// làm bài (xem gác ở routes/records.js) — KHÔNG áp dụng lớp OFFLINE (giáo trình OFFLINE chỉ là tài liệu
// tham khảo, gác OFFLINE là sessionState phải ENDED, xem endOfflineTrainingClass()).
function markTrainingDocumentViewed(payload, user, reg, cls) {
  if (reg.creator !== user.username) {
    throw new HttpError(403, 'Bạn chỉ có thể đánh dấu đã xem cho đăng ký của chính mình');
  }
  if (reg.result === 'CANCELLED') throw new HttpError(409, 'Đăng ký này đã bị huỷ');
  const documentId = Number(payload?.documentId);
  if (!Number.isFinite(documentId)) throw new HttpError(400, 'Thiếu documentId');
  const requiredIds = Array.isArray(cls?.documentIds) ? cls.documentIds : [];
  if (!requiredIds.includes(documentId)) {
    throw new HttpError(400, 'Tài liệu này không thuộc giáo trình bắt buộc của lớp học');
  }
  reg.viewedDocumentIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
  if (!reg.viewedDocumentIds.includes(documentId)) reg.viewedDocumentIds.push(documentId);
  return reg;
}

// ===================== "Bắt Buộc Hoàn Thành" có LOGIC THẬT (video/PDF) — trainingDocumentProgress =====================
// Trước đây trainingDocuments.mandatory CHỈ là cờ hiển thị (badge ⚠️), không hề có logic theo dõi/chặn gì
// (xem chú thích ở createValidation.js) — markTrainingDocumentViewed() ở trên vẫn là 1 CÚ CLICK đơn
// thuần, không xác nhận người dùng THẬT SỰ đã xem hết nội dung. Phần này thêm tín hiệu THẬT cho đúng 2
// loại nội dung có thể theo dõi khách quan được — video (giây đã xem xa nhất) và PDF (trang đã cuộn qua)
// — IMAGE/tài liệu không phải PDF (docx/xlsx) vẫn dùng nguyên cú click thủ công ở trên (không có tín hiệu
// khách quan nào tốt hơn để đòi hỏi, xem quyết định nghiệp vụ ở module-internalcomms-daotao.js).
const TRAINING_VIDEO_COMPLETION_RATIO = 0.95; // ~95% thời lượng — chừa biên nhỏ, không đòi hỏi xem chính xác từng khung hình cuối.

function isTrainingVideoProgressComplete(furthestSeconds, durationSeconds) {
  const duration = Number(durationSeconds) || 0;
  const furthest = Number(furthestSeconds) || 0;
  return duration > 0 && furthest >= duration * TRAINING_VIDEO_COMPLETION_RATIO;
}

// Đổi từ "bắt buộc đủ MỌI trang 1..pageCount" sang ngưỡng ~95% SỐ TRANG đã xem (theo yêu cầu người
// dùng 10/2026, cùng tinh thần TRAINING_VIDEO_COMPLETION_RATIO) — khớp với việc client chuyển sang xem
// theo kiểu LẬT TỪNG TRANG thay vì cuộn liên tục: đếm số trang KHÁC NHAU đã lật qua (Set, không tính
// trùng 1 trang xem lại nhiều lần) so với ngưỡng LÀM TRÒN LÊN (Math.ceil) của pageCount — người dùng
// yêu cầu rõ ràng làm tròn LÊN, nghĩa là tài liệu càng ít trang thì ngưỡng càng khắt khe (gần như vẫn
// đòi đủ mọi trang với tài liệu ngắn, VD 5 trang -> ceil(4.75)=5), chỉ thật sự nới ra khi tài liệu đủ dài
// (VD 21 trang -> ceil(19.95)=20, bỏ sót 1 trang vẫn qua).
const TRAINING_PDF_COMPLETION_RATIO = 0.95;
function isTrainingPdfProgressComplete(viewedPages, pageCount) {
  const count = Number(pageCount) || 0;
  if (count <= 0) return false;
  const viewed = new Set((viewedPages || []).map(Number));
  const required = Math.ceil(count * TRAINING_PDF_COMPLETION_RATIO);
  return viewed.size >= required;
}

// Hợp nhất 1 lượt báo cáo tiến độ (payload từ client — poll video mỗi vài giây/mỗi trang PDF cuộn qua đủ
// lâu) vào bản ghi trainingDocumentProgress hiện có (existing — null nếu đây là lượt đầu tiên cho đúng
// cặp docId+username). Hàm THUẦN (không đọc/ghi CSDL) để test được không cần DB — dùng ở CẢ route thật
// (routes/records.js POST trainingDocuments/:id/track-progress) LẪN unit test.
//
// Chống thụt lùi có chủ ý: furthestSeconds/viewedPages CHỈ được phép tăng dần (Math.max/hợp mảng), không
// bao giờ giảm — 1 lượt báo cáo trễ/không theo thứ tự (mạng chậm, tab nền) không được xoá mất tiến độ đã
// ghi nhận trước đó. completedAt giữ nguyên mốc THỜI ĐIỂM ĐẦU TIÊN đạt hoàn thành (không cập nhật lại mỗi
// lần poll sau khi đã hoàn thành).
//
// Trả về { fields, completedNow }: `fields` là các field cần gán vào bản ghi (spread vào bản ghi hiện
// có/bản ghi mới); `completedNow` CHỈ true đúng ở lượt báo cáo làm bản ghi chuyển từ "chưa hoàn thành"
// sang "hoàn thành" — routes/records.js dùng cờ này để biết có cần tự động gọi markTrainingDocumentViewed()
// cho các đăng ký (trainingRegistrations) đang coi tài liệu này là giáo trình bắt buộc hay không.
function computeTrainingDocumentProgressUpdate(existing, payload) {
  const wasCompleted = !!existing?.completedAt;
  const kind = payload?.kind === 'PDF' ? 'PDF' : 'VIDEO';
  const fields = { kind };

  if (kind === 'VIDEO') {
    const prevFurthest = Number(existing?.furthestSeconds) || 0;
    const incomingFurthest = Number(payload?.furthestSeconds);
    fields.furthestSeconds = Math.max(prevFurthest, Number.isFinite(incomingFurthest) && incomingFurthest > 0 ? incomingFurthest : 0);
    const incomingDuration = Number(payload?.durationSeconds);
    fields.durationSeconds = Number.isFinite(incomingDuration) && incomingDuration > 0 ? incomingDuration : (Number(existing?.durationSeconds) || 0);
    fields.viewedPages = Array.isArray(existing?.viewedPages) ? existing.viewedPages : [];
    fields.pageCount = Number(existing?.pageCount) || 0;
  } else {
    const prevPages = Array.isArray(existing?.viewedPages) ? existing.viewedPages : [];
    const incomingPages = Array.isArray(payload?.viewedPages)
      ? payload.viewedPages.map(Number).filter(n => Number.isInteger(n) && n >= 1) : [];
    fields.viewedPages = [...new Set([...prevPages, ...incomingPages])].sort((a, b) => a - b);
    const incomingPageCount = Number(payload?.pageCount);
    fields.pageCount = Number.isFinite(incomingPageCount) && incomingPageCount > 0 ? incomingPageCount : (Number(existing?.pageCount) || 0);
    fields.furthestSeconds = Number(existing?.furthestSeconds) || 0;
    fields.durationSeconds = Number(existing?.durationSeconds) || 0;
  }

  const nowCompleted = kind === 'VIDEO'
    ? isTrainingVideoProgressComplete(fields.furthestSeconds, fields.durationSeconds)
    : isTrainingPdfProgressComplete(fields.viewedPages, fields.pageCount);
  // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #7): completedAt KHÔNG BAO GIỜ bị xoá về
  // null 1 khi đã từng hoàn thành (wasCompleted) — cùng tinh thần "chống thụt lùi" của furthestSeconds/
  // viewedPages ở trên. Cần thiết từ khi durationSeconds/pageCount có thể được server ÉP LẠI về giá trị
  // THẬT (xem routes/records.js track-progress) khác với giá trị ĐÃ dùng lúc chấm hoàn thành trước đó —
  // không có bảo vệ này, 1 tài liệu cũ (trước khi có pageCount/durationSeconds THẬT, nay = null) sẽ bị
  // "un-complete" oan ngay lượt báo tiến độ TIẾP THEO của người đã hoàn thành thật từ trước.
  fields.completedAt = (nowCompleted || wasCompleted) ? (existing?.completedAt || new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : null;
  return { fields, completedNow: nowCompleted && !wasCompleted };
}

// Ghi nhận kết quả (Đạt/Không đạt + điểm nếu có) cho 1 đăng ký — Đợt 3: gác bằng canManageTrainingClass()
// (cls đọc kèm theo reg.classId, xem routes/records.js) thay vì so trực tiếp reg.classCreator, để
// trainingManage quản lý được MỌI lớp và giảng viên gán riêng (trainingInstruct) quản lý được đúng lớp
// của mình dù không phải người đã tạo lớp đó.
function setTrainingRegistrationResult(payload, user, reg, cls) {
  if (!canManageTrainingClass(user, cls)) {
    throw new HttpError(403, 'Bạn không có quyền ghi nhận kết quả cho lớp học này');
  }
  assertNotSelfInTrainingAction(user, reg.creator, 'ghi nhận kết quả học tập');
  if (reg.result === 'CANCELLED') {
    throw new HttpError(409, 'Đăng ký này đã bị huỷ, không thể ghi nhận kết quả');
  }
  // Đợt 8 — lớp ĐÃ gán bài test bắt buộc kết quả phải đến từ tự làm bài + tự động chấm
  // (applyAutoGradedTestResult(), qua route submit-test) — chặn hẳn đường tắt chấm tay ở đây để "Đạt"
  // của Lộ Trình Thăng Tiến/Lộ Trình Tân Binh (đều đếm theo lớp có testId, xem
  // confirmCareerPathForEmployee()/confirmOnboardingStage()) luôn thật sự qua thi, không bị chấm khống.
  // Lớp KHÔNG gán bài test thì vẫn chấm tay như cũ (không thuộc diện "bắt buộc thi").
  if (cls.testId != null) {
    throw new HttpError(409, 'Lớp học này đã gán bài test — kết quả chỉ được ghi nhận tự động khi học viên tự làm bài test, không thể chấm tay. Gỡ bài test khỏi lớp nếu thực sự cần chấm tay.');
  }
  const result = payload?.result;
  if (result !== 'PASSED' && result !== 'FAILED') {
    throw new HttpError(400, 'Kết quả không hợp lệ (chỉ nhận Đạt/Không đạt)');
  }
  const score = payload?.score;
  reg.score = (score === '' || score == null) ? null : Number(score);
  reg.result = result;
  reg.resultNote = (payload?.resultNote || '').trim();
  reg.resultBy = user.username;
  reg.resultByName = user.name;
  reg.resultAt = nowVN();
  // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #3 cụm Truyền Thông Nội Bộ/Đào Tạo): đánh
  // dấu rõ kết quả này đến từ CHẤM TAY (chỉ có thể xảy ra khi cls.testId đang null, xem chặn ở trên) —
  // dùng ở editTrainingClass() để chặn gán bài test MỚI cho lớp đã có đăng ký chấm tay kiểu này, tránh
  // hợp thức hoá kết quả "Đạt" chưa từng thi thật.
  reg.gradedManually = true;
  // Đã có kết quả -> yêu cầu huỷ còn treo (nếu có) KHÔNG còn ý nghĩa nữa: tự dọn ngay tại đây thay vì để
  // nó nằm lại trong hàng chờ duyệt của Nhân Sự (duyệt nhầm sẽ xoá trắng kết quả vừa ghi — xem
  // approveCancelTrainingRegistration()).
  reg.pendingCancellation = null;
  return reg;
}

// trainingManage (bất kỳ lớp nào) hoặc giảng viên được gán riêng cho ĐÚNG lớp này (trainingInstruct) hoặc
// Admin thêm HÀNG LOẠT học viên vào 1 lớp học cùng lúc (chọn từng người ở dropdown, hoặc theo danh sách
// đọc từ file Excel — cả 2 cách đều gửi lên đúng 1 mảng usernames, khác biệt cách nhập chỉ ở phía
// client). CỐ Ý không bị inviteList chặn (xem createValidation.js trainingRegistrations) — đây là 1
// quyền ghi đè trực tiếp của HR/giảng viên, khác hẳn luồng tự đăng ký. Trả về bản NHÁP các đăng ký hợp
// lệ (route routes/records.js tự gán id + insertRecord từng dòng trong lúc đang giữ khoá theo classId)
// + danh sách bị bỏ qua kèm lý do, để người quản lý lớp biết chính xác ai chưa được thêm mà không phải
// đoán.
function bulkRegisterTrainingClass(payload, user, cls, existingRegs, users) {
  if (!canManageTrainingClass(user, cls)) {
    throw new HttpError(403, 'Bạn không có quyền thêm học viên vào lớp học này');
  }
  if (cls.status !== 'OPEN') throw new HttpError(409, 'Lớp học này đã đóng đăng ký');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): mirror ĐÚNG 2 điều kiện chặn mà nhánh tự đăng ký
  // đã có (trainingRegistrations.extraValidate, lib/createValidation.js) — trước đây bulk-register CHỈ
  // kiểm status OPEN + sĩ số, bỏ sót "lớp đã kết thúc" và "đã hết hạn đăng ký", khiến HR/giảng viên có
  // thể thêm hàng loạt học viên vào 1 lớp OFFLINE đã Kết Thúc rồi cho vào làm bài NGAY LẬP TỨC, né đúng
  // nguyên tắc "học xong mới thi".
  const classEnded = cls.mode === 'OFFLINE'
    ? cls.sessionState === 'ENDED'
    : !!(cls.endTime && new Date() > new Date(cls.endTime));
  if (classEnded) throw new HttpError(409, 'Lớp học này đã kết thúc, không thể thêm học viên');
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): `new Date().toISOString().slice(0,10)` trả về NGÀY
  // THEO GIỜ UTC — trong khung 00:00-06:59 sáng giờ VN, so sánh sai khiến vẫn thêm được học viên dù đã
  // thật sự quá `registerDeadline` (giờ local). Dùng localDateStr() (lib/attendance.js) như đã áp dụng
  // cho mọi field "ngày local" khác trong hệ thống. Require LAZY (không phải top-level) vì
  // lib/recordViewScope.js đã require('./recordActions') ở top-level của NÓ — 1 require top-level
  // ngược lại ở đây (recordActions -> attendance -> recordViewScope -> recordActions) tạo vòng lặp
  // khiến recordViewScope.js nhận module.exports RỖNG của recordActions.js (canManageTraining và các
  // hàm khác trở thành undefined) — mirror đúng khuôn lazy-require đã dùng cho ./laborContract ngay
  // trên và cho ./attendance/./laborContract ở lib/createValidation.js.
  const todayStr = require('./attendance').localDateStr(new Date());
  if (cls.registerDeadline && todayStr > cls.registerDeadline) {
    throw new HttpError(409, 'Đã hết hạn đăng ký lớp học này');
  }

  const requested = Array.isArray(payload?.usernames) ? payload.usernames : [];
  const seen = new Set(); // chặn trùng NGAY TRONG 1 lượt gửi (client gửi trùng username 2 lần)
  const added = [];
  const skipped = [];
  let activeCount = (existingRegs || []).filter(r => r.classId === cls.id && r.result !== 'CANCELLED').length;

  for (const raw of requested) {
    const username = String(raw || '').trim();
    if (!username || seen.has(username)) continue;
    seen.add(username);

    const targetUser = (users || []).find(u => u.username === username);
    if (!targetUser || targetUser.active === false) {
      skipped.push({ username, reason: 'NOT_FOUND' });
      continue;
    }
    const alreadyRegistered = (existingRegs || []).some(r => r.classId === cls.id && r.creator === username && r.result !== 'CANCELLED');
    if (alreadyRegistered) {
      skipped.push({ username, name: targetUser.name, reason: 'ALREADY_REGISTERED' });
      continue;
    }
    if (cls.capacity > 0 && activeCount >= cls.capacity) {
      skipped.push({ username, name: targetUser.name, reason: 'CAPACITY_FULL' });
      continue;
    }
    // Quản lý đào tạo đã loại và không cho đăng ký lại thì giảng viên không thêm lại được.
    if (!canManageTraining(user) && isBlockedFromTrainingClass(existingRegs, cls.id, username)) {
      skipped.push({ username, name: targetUser.name, reason: 'REMOVED' });
      continue;
    }
    activeCount++;
    added.push({
      classId: cls.id, className: cls.title, classCode: cls.code, category: cls.category, classCreator: cls.creator,
      result: 'REGISTERED', score: null, resultNote: '', resultBy: null, resultByName: null, resultAt: null,
      creator: targetUser.username, creatorName: targetUser.name, dept: targetUser.dept, ...keptFailedResult(existingRegs, cls, username)
    });
  }
  return { added, skipped };
}
// Danh sách được đăng ký sau khi thêm học viên (v33.75): restrict = khoá lớp theo danh sách. Lớp đã có danh sách thì người vừa thêm luôn vào danh sách.
// Trả null khi không phải đổi gì.
function inviteListAfterRoster(cls, existingRegs, added, restrict) {
  const cur = Array.isArray(cls.inviteList) ? cls.inviteList : [];
  if (!cur.length && !restrict) return null;
  const inClass = (existingRegs || []).filter(r => r.classId === cls.id && r.result !== 'CANCELLED').map(r => r.creator);
  const next = [...new Set([...cur, ...(restrict ? inClass : []), ...added.map(r => r.creator)])];
  if (restrict && !next.length) throw new HttpError(400, 'Lớp chưa có học viên nào nên chưa giới hạn theo danh sách được');
  if (next.length > INVITE_LIST_MAX) throw new HttpError(400, `Danh sách được đăng ký tối đa ${INVITE_LIST_MAX} người`);
  return next.length === cur.length ? null : next;
}

// Tự động "Phân Công" Lộ Trình Tân Binh ngay khi 1 học viên được ghi danh vào 1 trainingClasses (12/2026,
// theo yêu cầu người dùng "danh sách học viên ở Lớp Tân Binh Tổ Chức phải tự động chuyển sang Lộ Trình
// Tân Binh để có thể đánh giá") — gọi SAU KHI 1 trainingRegistrations đã ghi THÀNH CÔNG xuống DB (CẢ 2
// nhánh: tự đăng ký — POST /api/create/trainingRegistrations, routes/create.js — VÀ HR thêm hàng loạt —
// POST /trainingClasses/:id/bulk-register, ngay trên). CHỈ áp dụng cho lớp ĐÃ được gán làm "Lớp Học Tham
// Chiếu GĐ1" của 1+ onboardingPaths (path.linkedClassId === cls.id) — lớp KHÔNG được gán thì không có lộ
// trình nào để tự chuyển vào, Nhân Sự vẫn tự "Phân Công" tay ở Khối 2 như trước (hành vi cũ giữ nguyên
// 100% cho mọi lớp/lộ trình không tham chiếu nhau).
//
// TÁI SỬ DỤNG NGUYÊN VẸN validateAndPrepareCreate('onboardingProgress', ...) — ĐÚNG 1 luật nghiệp vụ
// "Phân Công" thủ công đang dùng (dup check 1 nhân viên/1 lộ trình, bắt buộc có Ngày Vào Làm Việc,
// snapshot startDate, khởi tạo stage1/2/3 null...) — không viết lại tay 1 bản sao luật riêng ở đây
// (tránh lệch nhau theo thời gian nếu sau này luật thủ công đổi mà quên sửa chỗ này). Actor dùng ĐÚNG
// người đã tạo lớp học (cls.creator — luôn có trainingManage/admin vì đó là điều kiện tạo lớp, xem
// canManageTrainingLocal() ở client/canManageTrainingClass() ở server) thay vì bịa ra 1 "user hệ thống"
// giả — giữ đúng vết người chịu trách nhiệm thật trong audit trail (creator/creatorName của bản ghi
// Phân Công mới).
//
// BEST-EFFORT TUYỆT ĐỐI — caller LUÔN await hàm này nhưng KHÔNG BAO GIỜ được để lỗi ở đây lan ra ngoài:
// việc CHÍNH (đăng ký/thêm học viên vào lớp) đã ghi xong DB trước khi gọi tới đây rồi, không được phép
// để bước tự động PHỤ này làm hỏng phản hồi thành công của việc chính. Lý do bỏ qua phổ biến nhất: nhân
// viên thiếu Ngày Vào Làm Việc, hoặc đã được phân công lộ trình này từ trước (dup — VD học lại/được thêm
// lần 2 vào 1 lớp Tân Binh khác cũng trỏ cùng lộ trình) — cả 2 đều AN TOÀN để bỏ qua âm thầm, không cần
// báo ai, Nhân Sự vẫn thấy đủ ở Khối 2 "Phân Công" nếu cần tra lại thủ công.
async function autoAssignOnboardingProgressForClassRegistration(cls, employeeUsername, appData) {
  if (!cls || !employeeUsername) return;
  const paths = (appData?.onboardingPaths || []).filter(p => p && p.linkedClassId === cls.id);
  if (!paths.length) return;
  const classCreator = (appData?.users || []).find(u => u.username === cls.creator);
  if (!classCreator) return;
  const { createForCollectionSerialized } = require('./recordStore'); // require trễ — tránh vòng lặp (cùng khuôn các require trễ khác trong file)
  for (const path of paths) {
    try {
      const payload = { employeeUsername, pathId: path.id };
      const lockKey = CREATE_MODULE_CONFIGS.onboardingProgress.getLockKey(payload, classCreator);
      await createForCollectionSerialized('onboardingProgress', lockKey, (existing) =>
        validateAndPrepareCreate('onboardingProgress', payload, classCreator, existing, appData, [])
      );
    } catch (err) {
      // Nuốt lỗi có chủ đích — xem chú thích đầy đủ ở trên.
    }
  }
}

// Sửa nội dung/lịch 1 lớp học đã tạo (Đợt 3 — trước đây trainingClasses hoàn toàn không có tính năng
// sửa, chỉ tạo/xoá) — gác bằng canManageTrainingClass() giống roster/kết quả ở trên: trainingManage sửa
// được MỌI lớp, trainingInstruct chỉ sửa được đúng lớp mình được gán làm giảng viên. Whitelist field
// (cùng khuôn editInternalPost() ở trên) — KHÔNG cho đổi "mode" (ONLINE/OFFLINE) qua sửa vì mode quyết
// định luôn cách tính sessionState (sống vs chuyển tay, xem createValidation.js) và "status"/"sessionState"
// (2 field này chỉ đổi qua đúng action riêng của chúng, không phải qua /edit chung).
const TRAINING_CLASS_EDITABLE_FIELDS = [
  'title', 'category', 'description', 'startTime', 'endTime', 'location',
  'registerDeadline', 'capacity', 'passScore', 'testId', 'testSecondsPerQuestion', 'documentIds', 'courseId',
  'participantGroup'
];
function editTrainingClass(payload, user, cls, tests, users, courses, existingRegs) {
  if (!canManageTrainingClass(user, cls)) {
    throw new HttpError(403, 'Bạn không có quyền sửa lớp học này');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');

  // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #3 cụm Truyền Thông Nội Bộ/Đào Tạo): chặn
  // GÁN MỚI testId (từ null -> có giá trị) cho 1 lớp đã có đăng ký được chấm TAY (reg.gradedManually,
  // chỉ có thể tồn tại khi cls.testId ĐANG null — xem setTrainingRegistrationResult()) — nếu không chặn,
  // sửa lớp để gán test SAU khi đã chấm tay "Đạt" sẽ hợp thức hoá kết quả chưa từng thi thật (client vẫn
  // hiển thị "Đạt" như thi thật, không có đường phân biệt). Chỉ áp dụng khi thật sự ĐỔI từ null sang có
  // giá trị — sửa từ 1 testId sang testId khác không thuộc diện này (lớp đã có test thì
  // setTrainingRegistrationResult() luôn chặn chấm tay suốt thời gian đó).
  if (payload.testId !== undefined && cls.testId == null) {
    const newTestId = payload.testId === '' || payload.testId == null ? null : Number(payload.testId);
    if (newTestId != null) {
      const manuallyGraded = (existingRegs || []).filter(r => r.classId === cls.id && r.gradedManually === true);
      if (manuallyGraded.length) {
        throw new HttpError(409, `Lớp học này đã có ${manuallyGraded.length} đăng ký được chấm tay (chưa từng làm bài test) — không thể gán bài test mới vì sẽ hợp thức hoá kết quả chưa thi thật. Cần xử lý lại các kết quả chấm tay đó trước (huỷ đăng ký hoặc giữ nguyên không gán test).`);
      }
    }
  }

  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): mirror ĐÚNG gate testId ở trên cho courseId —
  // trước đây courseId đổi tự do dù lớp đã có học viên PASSED, trong khi confirmCareerPathForEmployee()/
  // confirmOnboardingStage() (bên dưới) đọc SỐNG cls.courseId tại thời điểm XÁC NHẬN (không phải snapshot
  // lúc PASSED) để tính "đã đạt chương trình bắt buộc" — đổi courseId SAU KHI đã có học viên Đạt thật có
  // thể hợp thức hoá sai 1 mốc Thăng Tiến/Tân Binh không đúng thực chất (giảng viên trainingInstruct hẹp
  // quyền hơn gián tiếp chi phối quyết định của trainingManage).
  if (payload.courseId !== undefined) {
    const newCourseId = payload.courseId === '' || payload.courseId == null ? null : Number(payload.courseId);
    if (newCourseId !== (cls.courseId ?? null)) {
      const passedRegs = (existingRegs || []).filter(r => r.classId === cls.id && r.result === 'PASSED');
      if (passedRegs.length) {
        throw new HttpError(409, `Lớp học này đã có ${passedRegs.length} học viên Đạt — không thể đổi Chương Trình vì sẽ làm sai lệch điều kiện xác nhận Lộ Trình Thăng Tiến/Tân Binh đang tham chiếu chương trình cũ.`);
      }
    }
  }

  for (const field of TRAINING_CLASS_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) cls[field] = payload[field];
  }
  if (!cls.category || !String(cls.category).trim()) throw new HttpError(400, 'Thiếu loại đào tạo');
  if (!cls.title || !String(cls.title).trim()) throw new HttpError(400, 'Thiếu tên lớp học');
  if (!cls.startTime) throw new HttpError(400, 'Thiếu thời gian bắt đầu lớp học');
  if (cls.endTime && cls.startTime && cls.endTime < cls.startTime) {
    throw new HttpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  }
  cls.category = String(cls.category).trim();
  cls.title = String(cls.title).trim();
  cls.capacity = Number(cls.capacity) > 0 ? Math.floor(Number(cls.capacity)) : 0;
  cls.documentIds = Array.isArray(cls.documentIds) ? cls.documentIds.map(Number).filter(Number.isFinite) : [];
  const testId = cls.testId === '' || cls.testId == null ? null : Number(cls.testId);
  if (testId != null && (!Number.isFinite(testId) || !(tests || []).some(t => t.id === testId))) {
    throw new HttpError(400, 'Bài test được chọn không hợp lệ');
  }
  cls.testId = testId;
  // Điểm Đạt (%) — cùng luật bắt buộc với lúc TẠO lớp (xem createValidation.js trainingClasses.
  // extraValidate): lớp có gán bài test thì bắt buộc Điểm Đạt hợp lệ (1-100), không có test thì null.
  if (cls.testId != null) {
    const passScore = Number(cls.passScore);
    if (!Number.isFinite(passScore) || passScore <= 0 || passScore > 100) {
      throw new HttpError(400, 'Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)');
    }
    cls.passScore = passScore;
  } else {
    cls.passScore = null;
  }
  const secPerQ = Number(cls.testSecondsPerQuestion);
  cls.testSecondsPerQuestion = Number.isFinite(secPerQ) && secPerQ >= 10 ? Math.floor(secPerQ) : 120;
  // Chương Trình (courseId, Đợt 4, tuỳ chọn) — cùng luật validate với lúc TẠO lớp (xem
  // createValidation.js trainingClasses.extraValidate).
  const courseId = cls.courseId === '' || cls.courseId == null ? null : Number(cls.courseId);
  if (courseId != null && (!Number.isFinite(courseId) || !(courses || []).some(c => c.id === courseId))) {
    throw new HttpError(400, 'Chương trình được chọn không hợp lệ');
  }
  cls.courseId = courseId;
  if (payload.actualHours !== undefined && isOnlineClass(cls)) cls.actualHours = parseActualHours(payload.actualHours);

  // Giảng viên + Danh Sách Được Mời — cùng luật resolve/chuẩn hoá với lúc TẠO lớp (xem
  // createValidation.js), chỉ áp dụng khi client thật sự gửi field tương ứng (không ép về rỗng nếu
  // form sửa không hiện field đó, vd modal sửa gọn không có ô Danh Sách Được Mời).
  if (payload.instructorUsername !== undefined || payload.instructor !== undefined) {
    const instructorUser = resolveTrainingInstructorUsername(payload.instructorUsername, users);
    cls.instructorUsername = instructorUser ? instructorUser.username : null;
    cls.instructor = instructorUser ? instructorUser.name : (payload.instructor ? String(payload.instructor).trim() : '');
  }
  if (payload.inviteList !== undefined) {
    // inviteListBase: danh sách lúc mở form. Người khác vừa đổi (vd khoá lớp ở Thêm Học Viên) thì không ghi đè, tránh lớp bị mở lại (v33.75).
    const key = (l) => [...normalizeInviteList(l)].sort().join('\n');
    if (payload.inviteListBase !== undefined && key(payload.inviteListBase) !== key(cls.inviteList)) throw new HttpError(409, 'Danh sách mời của lớp vừa được người khác thay đổi. Vui lòng bấm Làm Mới rồi sửa lại.');
    cls.inviteList = normalizeInviteList(payload.inviteList);
  }
  return cls;
}

// Sửa 1 Chương Trình đào tạo (trainingCourses) — 10/2026, thêm nút "✏️ Sửa" (trước đây chỉ Xoá, gõ sai
// tên/loại đào tạo phải xoá tạo lại từ đầu, MẤT liên kết với mọi trainingClasses/trainingDocuments/
// trainingPlans đã gắn courseId đó — khác hẳn Đồng Phục/Ngày Lễ..., đây là 1 catalog CÓ tham chiếu thật
// từ nhiều collection khác nên xoá-tạo-lại luôn đổi cả id, phá liên kết). Tái dùng ĐÚNG 1 luật chuẩn hoá/
// kiểm tra dùng chung với lúc TẠO (normalizeTrainingCourseFields(), lib/createValidation.js).
const TRAINING_COURSE_EDITABLE_FIELDS = ['name', 'category', 'description', 'thumbnailUrl', 'thumbnailFileName', 'customData'];
function editTrainingCourse(payload, user, course, appData) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw new HttpError(403, 'Bạn không có quyền sửa chương trình đào tạo');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  for (const field of TRAINING_COURSE_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) course[field] = payload[field];
  }
  normalizeTrainingCourseFields(course, appData);
  return course;
}

// Sửa 1 Tài Liệu đào tạo (trainingDocuments) — 10/2026, thêm nút "✏️ Sửa" cho phần METADATA (tên/loại
// đào tạo/Bắt Buộc Hoàn Thành/Chương Trình gắn kèm + link+thời lượng nếu là VIDEO) — CỐ Ý KHÔNG cho đổi
// docType/fileUrl TRỰC TIẾP ở nhóm field thường (đổi hẳn loại tài liệu là thay đổi lớn hơn nhiều so với
// sửa lỗi gõ sai tên, giữ nguyên đường "xoá tạo lại" cho trường hợp đó).
// 🔄 "Thay Thế Tệp" (12/2026, theo phản ánh TRỰC TIẾP người dùng — Tuyển Dụng/Đào Tạo TTNB "muốn sửa 1
// tài liệu, up tài liệu khác lên, sao không có nút xóa tài liệu cũ"): mở 1 NGOẠI LỆ CÓ KIỂM SOÁT cho
// đúng fileUrl/fileName/fileType/thumbnail (KHÔNG cho đổi docType — vẫn phải Xoá-Tạo-Lại nếu muốn đổi
// hẳn loại tài liệu), qua cờ TƯỜNG MINH `payload.replaceFile === true` (client chỉ gửi cờ này SAU khi
// người dùng xác nhận cảnh báo ở confirmReplaceTrainingDocumentFile(), module-internalcomms-daotao.js).
// Vì nội dung tệp đổi hoàn toàn, mọi trainingDocumentProgress đang trỏ theo docId này bị XOÁ SẠCH (qua
// Thùng Rác, có thể khôi phục) ngay trong hàm này — không giữ lại tiến độ "đã xem"/"đã hoàn thành" của
// tệp CŨ gán nhầm sang tệp MỚI.
const TRAINING_DOCUMENT_EDITABLE_FIELDS = ['title', 'category', 'description', 'mandatory', 'courseId', 'videoUrl', 'durationSeconds'];
async function editTrainingDocument(payload, user, doc, appData) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw new HttpError(403, 'Bạn không có quyền sửa tài liệu đào tạo');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  for (const field of TRAINING_DOCUMENT_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) doc[field] = payload[field];
  }
  if (!doc.category || !String(doc.category).trim()) throw new HttpError(400, 'Thiếu loại đào tạo');
  if (!doc.title || !String(doc.title).trim()) throw new HttpError(400, 'Thiếu tên tài liệu');
  doc.category = String(doc.category).trim();
  doc.title = String(doc.title).trim();
  doc.description = doc.description ? String(doc.description).trim() : '';
  doc.mandatory = doc.mandatory === true || doc.mandatory === 'true';
  if (doc.docType === 'VIDEO') {
    const videoUrl = String(doc.videoUrl || '').trim();
    if (!videoUrl) throw new HttpError(400, 'Vui lòng nhập link video Youtube');
    if (!isValidYoutubeUrl(videoUrl)) {
      throw new HttpError(400, 'Link video phải là link Youtube hợp lệ (bắt đầu bằng https:// và thuộc youtube.com hoặc youtu.be)');
    }
    doc.videoUrl = videoUrl;
    const durationSeconds = Number(doc.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new HttpError(400, 'Vui lòng nhập thời lượng video (giây) hợp lệ');
    }
    doc.durationSeconds = Math.floor(durationSeconds);
    // Thumbnail VIDEO tính lại theo videoId MỚI nếu admin sửa sang 1 link Youtube khác — cùng cách tự
    // sinh (không tin client) với lúc tạo, xem normalizeTrainingCourseFields... à trainingDocuments ở
    // createValidation.js (extractYoutubeVideoIdForThumbnail()).
    const videoId = extractYoutubeVideoIdForThumbnail(videoUrl);
    doc.thumbnailUrl = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : '';
    doc.thumbnailFileName = '';
  }
  const courseId = (doc.courseId === '' || doc.courseId == null) ? null : Number(doc.courseId);
  if (courseId != null) {
    const courses = appData?.trainingCourses || [];
    if (!Number.isFinite(courseId) || !courses.some(c => c.id === courseId)) throw new HttpError(400, 'Chương trình được chọn không hợp lệ');
  }
  doc.courseId = courseId;

  if (payload.replaceFile === true) {
    if (doc.docType === 'VIDEO') throw new HttpError(400, 'Tài liệu dạng Video không dùng "Thay Thế Tệp" — sửa trực tiếp link Youtube ở trên.');
    if (!payload.fileUrl || !payload.fileName) throw new HttpError(400, 'Thiếu tệp thay thế');
    assertUploadedFileUrl(payload.fileUrl, 'Tệp thay thế');
    doc.fileUrl = payload.fileUrl;
    doc.fileName = String(payload.fileName).trim().slice(0, 200);
    doc.fileType = payload.fileType ? String(payload.fileType).slice(0, 100) : '';
    // Thumbnail CŨ thuộc về NỘI DUNG CŨ — xoá trước, chỉ gán lại nếu client gửi kèm thumbnail mới
    // (DOCUMENT, best-effort — xem submitTrainingDocument()). IMAGE không sinh thumbnail riêng (dùng
    // thẳng fileUrl gốc làm thumbnail), giữ đúng hành vi lúc Tạo Mới.
    doc.thumbnailUrl = '';
    doc.thumbnailFileName = '';
    if (payload.thumbnailUrl) {
      assertUploadedFileUrl(payload.thumbnailUrl, 'Ảnh minh hoạ tài liệu');
      doc.thumbnailUrl = payload.thumbnailUrl;
      doc.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).slice(0, 200) : '';
    }
    // pageCount CŨ thuộc tệp CŨ — reset về null; route (routes/records.js, có quyền đọc hệ thống tệp để
    // mở file PDF thật) tự tính lại SỐ TRANG THẬT cho tệp mới ngay sau khi hàm này trả về, mirror ĐÚNG
    // khuôn lúc Tạo Mới ở routes/create.js.
    doc.pageCount = null;

    const { queryDedicatedRecords, deleteRecordForCollection } = require('./recordStore');
    const { items: progressRows } = await queryDedicatedRecords('trainingDocumentProgress', { where: { DocId: doc.id } });
    for (const row of progressRows) {
      await deleteRecordForCollection('trainingDocumentProgress', row.id, null, { username: user.username, name: user.name });
    }
  }
  return doc;
}

// Sửa 1 Bài Test (trainingTests) — 10/2026, thêm nút "✏️ Sửa" (trước đây chỉ Xoá, sửa 1 câu hỏi/đáp án
// sai phải xoá tạo lại TOÀN BỘ bài test từ đầu, mất luôn liên kết trainingClasses.testId đang trỏ vào
// bài test đó). Tái dùng ĐÚNG 1 luật chuẩn hoá/kiểm tra dùng chung với lúc TẠO
// (normalizeTrainingTestFields(), lib/createValidation.js) — ghi đè NGUYÊN title/category/passScore/
// questions/customData vào bản ghi cũ (KHÔNG whitelist từng field như các editXxx() khác trong file này,
// vì cả khối câu hỏi luôn được gửi lại TOÀN BỘ từ Test Builder ở client, không có khái niệm "sửa từng
// field riêng lẻ" cho 1 bài test — payload thiếu field nào thì normalizeTrainingTestFields() tự báo lỗi
// rõ ràng, không âm thầm giữ giá trị cũ).
//
// hasSubmissions (bool, CALLER — routes/records.js — tự đọc trainingTestSubmissions trước khi gọi vào
// đây) — 10/2026: trước đây route CHẶN CỨNG 409 mọi lần sửa nếu đã có ≥1 bài nộp, kể cả chỉ sửa lỗi
// chính tả. Theo yêu cầu người dùng ("vẫn cho sửa dù đã có bài nộp, miễn là không đổi cấu trúc chấm
// điểm"): khi true, chụp lại NGUYÊN VẸN bộ câu hỏi CŨ trước khi ghi đè, rồi sau khi
// normalizeTrainingTestFields() chuẩn hoá xong bộ câu hỏi MỚI, so sánh 2 bộ qua
// assertTrainingTestGradingStructureUnchanged() (lib/createValidation.js) — ném 409 nếu thay đổi làm
// sai lệch điểm đã chấm (đổi số câu/type/points/số đáp án/đáp án đúng), cho qua nếu chỉ đổi chữ/ảnh.
function editTrainingTest(payload, user, test, appData, hasSubmissions) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw new HttpError(403, 'Bạn không có quyền sửa bài test');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  const oldQuestions = hasSubmissions && Array.isArray(test.questions)
    ? JSON.parse(JSON.stringify(test.questions)) : null;
  test.title = payload.title;
  test.category = payload.category;
  test.passScore = payload.passScore;
  test.timeLimitMinutes = payload.timeLimitMinutes;
  test.questions = payload.questions;
  test.customData = payload.customData;
  normalizeTrainingTestFields(test, appData);
  if (hasSubmissions) assertTrainingTestGradingStructureUnchanged(oldQuestions, test.questions);
  return test;
}

// Sửa 1 dòng Kế Hoạch Đào Tạo đã lập (trainingPlans, Đợt 5) — cùng khuôn editTrainingClass() ở trên
// (whitelist field rồi chạy lại ĐÚNG 1 luật chuẩn hoá/kiểm tra dùng chung với lúc TẠO, xem
// normalizeTrainingPlanFields() ở lib/createValidation.js) nhưng gác quyền đơn giản hơn — không có khái
// niệm "giảng viên phụ trách đúng lớp mình" ở đây, trainingManage quản lý được MỌI kế hoạch (đúng tinh
// thần "kế hoạch đào tạo là cấu hình toàn công ty" đã nêu ở createValidation.js).
// 6 field cuối (instructor...instructorRating) — "Ghi Nhận Thực Tế" điền tay sau khi tổ chức đào tạo
// (10/2026, theo yêu cầu BP Đào Tạo), xem normalizeTrainingPlanFields() ở lib/createValidation.js.
const TRAINING_PLAN_EDITABLE_FIELDS = ['month', 'category', 'courseId', 'targetDept', 'audience', 'plannedClasses', 'plannedTrainees', 'plannedHours', 'instructor', 'jobTitle', 'actualTrainingDateFrom', 'actualTrainingDateTo', 'actualDuration', 'actualParticipants', 'instructorRating'];
function editTrainingPlan(payload, user, plan, appData) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền sửa kế hoạch đào tạo');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  for (const field of TRAINING_PLAN_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) plan[field] = payload[field];
  }
  normalizeTrainingPlanFields(plan, appData);
  return plan;
}

// Vòng đời trạng thái buổi học của lớp OFFLINE (Đợt 3) — ONLINE không có 2 action này (tính sống theo
// giờ, xem createValidation.js/index.html), route /trainingClasses/:id/start-session chặn thẳng nếu
// mode khác OFFLINE trước khi gọi tới đây, nhưng vẫn kiểm tra lại ở đây cho chắc (đúng nguyên tắc
// "không tin, kiểm tra lại" của mọi mutator ghi đè state trong file này).
function startOfflineTrainingClass(user, cls) {
  if (!canManageTrainingClass(user, cls)) throw new HttpError(403, 'Bạn không có quyền bắt đầu lớp học này');
  if (cls.mode !== 'OFFLINE') throw new HttpError(409, 'Chỉ lớp học Offline mới cần bắt đầu buổi học thủ công');
  if (cls.sessionState !== 'SCHEDULED') throw new HttpError(409, 'Lớp học này không ở trạng thái chờ bắt đầu');
  cls.sessionState = 'ONGOING';
  return cls;
}
// "Đóng/Mở lại đăng ký" 1 lớp học (cls.status: OPEN <-> CLOSED) — BỔ SUNG 9/2026 sau đợt audit chuyên
// sâu (mức Trung bình, cụm Đào Tạo): trước đây status được gán cứng 'OPEN' lúc tạo lớp
// (lib/createValidation.js) và KHÔNG có action nào đổi được nữa, nên 2 nhánh chặn "Lớp học này đã đóng
// đăng ký" (trainingRegistrations.extraValidate ở createValidation.js + bulkRegisterTrainingClass() bên
// trên) là code chết — người quản lý muốn dừng nhận đăng ký sớm chỉ còn cách sửa hạn đăng ký/sĩ số.
// KHÁC hẳn sessionState (SCHEDULED/ONGOING/ENDED — vòng đời BUỔI HỌC của lớp OFFLINE): 2 khái niệm trực
// giao, đóng đăng ký không đụng gì tới buổi học và ngược lại. Gác quyền bằng canManageTrainingClass()
// giống mọi hành động theo-từng-lớp khác (trainingManage mọi lớp, trainingInstruct đúng lớp mình dạy).
function closeTrainingClassRegistration(user, cls) {
  if (!canManageTrainingClass(user, cls)) throw new HttpError(403, 'Bạn không có quyền đóng đăng ký lớp học này');
  if (cls.status === 'CLOSED') throw new HttpError(409, 'Lớp học này đã đóng đăng ký từ trước rồi');
  cls.status = 'CLOSED';
  cls.registrationClosedBy = user.username;
  cls.registrationClosedByName = user.name;
  cls.registrationClosedAt = nowVN();
  return cls;
}
function reopenTrainingClassRegistration(user, cls) {
  if (!canManageTrainingClass(user, cls)) throw new HttpError(403, 'Bạn không có quyền mở lại đăng ký lớp học này');
  if (cls.status !== 'CLOSED') throw new HttpError(409, 'Lớp học này đang mở đăng ký, không cần mở lại');
  cls.status = 'OPEN';
  cls.registrationClosedBy = null;
  cls.registrationClosedByName = null;
  cls.registrationClosedAt = null;
  return cls;
}
function endOfflineTrainingClass(user, cls) {
  if (!canManageTrainingClass(user, cls)) throw new HttpError(403, 'Bạn không có quyền kết thúc lớp học này');
  if (cls.mode !== 'OFFLINE') throw new HttpError(409, 'Chỉ lớp học Offline mới cần kết thúc buổi học thủ công');
  if (cls.sessionState !== 'ONGOING') throw new HttpError(409, 'Lớp học này chưa ở trạng thái đang diễn ra');
  cls.sessionState = 'ENDED';
  return cls;
}

// Ngưỡng đạt/không đạt lấy từ ĐIỂM ĐẠT của LỚP HỌC (cls.passScore, lập lúc tạo lớp) — KHÔNG đọc lại
// trainingTests.passScore (bài test cũng có field passScore nhưng CHỈ để autofill gợi ý ở client lúc
// chọn test, xem createValidation.js). Giữ fallback 60 cho dữ liệu lớp cũ trước khi có ràng buộc bắt
// buộc nhập Điểm Đạt khi gán test. Dùng chung cho cả chấm tự động 100% (gradeTrainingTestSubmission())
// lẫn lúc chốt điểm sau khi chấm tay xong phần nghị luận (gradeTrainingTestEssayAnswers()).
function resolveTrainingTestPassThreshold(classPassScore) {
  return Number.isFinite(Number(classPassScore)) && Number(classPassScore) > 0 ? Number(classPassScore) : 60;
}

// Chấm điểm bài test tự động — chốt lại HOÀN TOÀN ở server theo đúng đáp án đúng đã lưu của test
// (test.questions[].correctOptionIds, xem lib/createValidation.js), KHÔNG tin điểm/kết quả đúng-sai
// client tự tính gửi kèm, chỉ nhận rawAnswers (câu nào chọn đáp án nào). Đúng 1 câu hỏi = tập hợp đáp án
// chọn khớp CHÍNH XÁC tập hợp đáp án đúng (không thừa, không thiếu) — áp dụng cho CẢ loại 1 đáp án, nhiều
// đáp án LẪN kéo thả hình (IMAGE_DRAG_DROP, Đợt 10 — options là ảnh thay vì text nhưng vẫn so theo id hệt
// nhau, không cần nhánh riêng), chấm dứt khoát đúng/sai từng câu, không chấm điểm từng phần.
//
// ESSAY (nghị luận, Đợt 10) — KHÔNG có correctOptionIds để máy so, chỉ lưu lại essayText người làm bài tự
// viết, essayPointsAwarded để null (CHỜ chấm tay, xem gradeTrainingTestEssayAnswers()). Hễ bài test có
// ÍT NHẤT 1 câu ESSAY thì "score/percentage/passed" TRẢ VỀ Ở ĐÂY CHỈ LÀ TẠM (điểm phần tự động chấm
// được, CHƯA cộng phần nghị luận) — gradingStatus 'PENDING_ESSAY_GRADING' báo cho route submit-test biết
// KHÔNG được gọi applyAutoGradedTestResult() ngay (Đạt/Không Đạt phải chờ chấm nghị luận xong mới chốt).
// Bài test KHÔNG có câu ESSAY nào thì hành vi giữ NGUYÊN 100% như trước Đợt 10 (gradingStatus 'COMPLETE',
// percentage/passed chốt ngay) — không có gì thay đổi cho mọi bài test đã tồn tại trước tính năng này.
function gradeTrainingTestSubmission(rawAnswers, test, classPassScore) {
  const answersByQ = new Map();
  (Array.isArray(rawAnswers) ? rawAnswers : []).forEach(a => {
    const qId = Number(a?.questionId);
    if (Number.isFinite(qId)) answersByQ.set(qId, a);
  });

  let score = 0; // CHỈ điểm của các câu máy chấm được (mọi câu trừ ESSAY)
  let totalPoints = 0;
  let hasEssay = false;
  const answers = test.questions.map(q => {
    totalPoints += q.points;
    const raw = answersByQ.get(q.id);
    if (q.type === 'ESSAY') {
      hasEssay = true;
      const essayText = String(raw?.essayText || '').trim();
      return { questionId: q.id, essayText, essayPointsAwarded: null };
    }
    const selected = [...new Set(Array.isArray(raw?.selectedOptionIds) ? raw.selectedOptionIds.map(Number) : [])];
    const correctSet = new Set(q.correctOptionIds);
    const isCorrect = selected.length === correctSet.size && selected.every(id => correctSet.has(id));
    if (isCorrect) score += q.points;
    return { questionId: q.id, selectedOptionIds: selected, isCorrect };
  });

  if (hasEssay) {
    return { answers, score, totalPoints, percentage: null, passed: null, gradingStatus: 'PENDING_ESSAY_GRADING' };
  }
  const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 100) : 0;
  const passed = percentage >= resolveTrainingTestPassThreshold(classPassScore);
  return { answers, score, totalPoints, percentage, passed, gradingStatus: 'COMPLETE' };
}

// ===== GIỚI HẠN THỜI GIAN LÀM BÀI TEST (cls.testSecondsPerQuestion) =====
// Trước đây giới hạn này CHỈ tồn tại ở client: đồng hồ đếm ngược từng câu trong ttTakeRenderQuestion()
// (public/index.html) tự chuyển câu khi hết giờ. Server không hề ghi mốc bắt đầu nên ai gọi thẳng
// POST /api/records/trainingClasses/:id/submit-test (curl/DevTools) là bỏ qua sạch đồng hồ, ngồi tra
// đáp án bao lâu tuỳ ý rồi mới nộp.
//
// startTrainingTestAttempt(): ghi mốc bắt đầu Ở SERVER, gọi từ route .../start-test khi học viên MỞ đề
// (client gọi ngay trong openTakeTestModal()). CHỈ ghi LẦN ĐẦU — mở lại lần 2 không được làm mới mốc,
// nếu không thì chính người muốn gian lận chỉ cần gọi lại start-test ngay trước khi nộp là xoá sạch dấu
// vết. testStartedAt lưu dạng ISO (parse được chính xác để trừ ra số giây), kèm testStartedAtVN chỉ để
// hiển thị cho đồng bộ với các mốc thời gian khác của module (nowVN()).
// ===== Làm lại bài test (v33.88): không đạt thì làm lại đến khi đạt, không phải xem lại tài liệu; kết quả ghi theo lần gần nhất =====
// Mỗi học viên một lớp vẫn một bản ghi bài nộp (chỉ mục duy nhất ở CSDL); các lần trước nằm trong attempts[] của bản ghi đó.
const attemptNo = (sub) => (sub ? sub.attempt || (sub.attempts || []).length + 1 : 0);
// '' khi được làm lại, ngược lại là lý do.
function trainingRetakeBlock(sub, reg) {
  if (sub.gradingStatus === 'PENDING_ESSAY_GRADING') return 'Bài bạn đã nộp đang chờ chấm phần nghị luận. Có kết quả không đạt thì mới làm lại được';
  if (reg.result === 'FAILED' || (reg.result === 'REGISTERED' && sub.passed === false)) return '';
  return reg.result === 'PASSED' ? 'Bạn đã làm bài test của lớp học này và đã đạt nên không cần làm lại' : 'Bạn đã làm bài test của lớp học này rồi';
}
// Mốc bắt đầu trên đăng ký không phải của lần sắp nộp: lần này chưa ghi được mốc. Đăng ký cũ chưa ghi mốc thuộc lần nào thì coi là của lần trước.
const staleStart = (sub, reg) => !!sub && reg.testStartedAttempt !== attemptNo(sub) + 1;
// Đăng ký chưa mang kết quả của bài nộp gần nhất (lỗi giữa lúc ghi bài và ghi đăng ký). Đăng ký cũ đã có kết quả thì là của lần 1. Đã đạt hoặc giảng viên ghi tay thì không động vào.
const resultBehind = (reg, sub) => !!sub && !reg.gradedManually && ['REGISTERED', 'FAILED'].includes(reg.result) && (reg.result === 'REGISTERED' ? 0 : reg.resultAttempt ?? 1) < attemptNo(sub);
// Ghi kết quả của bài nộp gần nhất lên đăng ký; bài còn chờ chấm nghị luận thì đăng ký ở trạng thái chưa có kết quả.
function applySubmissionResult(reg, sub, opts) {
  if (!resultBehind(reg, sub)) throw new HttpError(409, 'Đăng ký này đã có kết quả từ trước, không thể ghi đè bằng kết quả bài test');
  if (reg.result !== 'REGISTERED') reopenForRetake(reg);
  const flag = sub.elapsedSeconds === undefined ? reg.timeFlag || null : trainingTimeFlag(sub.elapsedSeconds === null ? null : { overTimeLimit: sub.overTimeLimit, elapsedSeconds: sub.elapsedSeconds, limitSeconds: sub.timeLimitSeconds });
  if (flag) reg.timeFlag = flag; else if (reg.timeFlag) reg.timeFlag = null;
  if (sub.gradingStatus === 'PENDING_ESSAY_GRADING') return reg;
  applyAutoGradedTestResult(reg, sub, opts); reg.resultAttempt = attemptNo(sub); return reg;
}
// Bài gửi cho chính người làm: không kèm câu nào đúng, câu nào sai, vì còn làm lại được.
const ownSubmissionView = (s) => ({ ...s, answers: (s.answers || []).map(({ isCorrect, ...a }) => a), ...(s.attempts ? { attempts: s.attempts.map(({ answers, ...a }) => a) } : {}) });
const KEEP_ANSWERS = 10; // giữ câu trả lời của 10 lần trước gần nhất, cũ hơn chỉ giữ điểm và giờ làm
function nextTrainingAttempt(old, next, reg) {
  const { id, attempts, answers, testId, testTitle, score, totalPoints, percentage, passed, passScoreAtSubmit, startedAt, elapsedSeconds, overTimeLimit, submittedAt, essayGradedBy, essayGradedByName, essayGradedAt } = old;
  const was = { no: attemptNo(old), testId, testTitle, score, totalPoints, percentage, passed, passScoreAtSubmit, startedAt, elapsedSeconds, overTimeLimit, submittedAt, essayGradedBy, essayGradedByName, essayGradedAt, timeFlag: reg.timeFlag || null, result: reg.result, answers }, list = [...(attempts || []), was];
  return { ...next, id, attempt: attemptNo(old) + 1, attempts: list.map((a, i) => { if (i >= list.length - KEEP_ANSWERS) return a; const { answers: drop, ...rest } = a; return rest; }) };
}
// Mở lại đăng ký để ghi kết quả của lần làm mới. Bài có nghị luận thì đăng ký ở trạng thái chưa có kết quả tới khi chấm xong.
function reopenForRetake(reg) {
  if (!['FAILED', 'REGISTERED'].includes(reg.result)) throw new HttpError(409, 'Đăng ký này không còn làm lại bài test được, vui lòng tải lại trang');
  Object.assign(reg, { result: 'REGISTERED', score: null, resultNote: '', resultBy: null, resultByName: null, resultAt: null, timeFlag: null }); return reg;
}

function startTrainingTestAttempt(user, reg, sub) {
  // Route đã tìm reg theo classId + creator, kiểm lại ngay tại mutator theo đúng nguyên tắc "không tin,
  // kiểm tra lại" của mọi hàm ghi state ở file này.
  if (reg.creator !== user.username) throw new HttpError(403, 'Bạn chỉ có thể bắt đầu bài test của chính mình');
  if (reg.result === 'CANCELLED') throw new HttpError(409, 'Đăng ký lớp học này đã bị huỷ');
  if (!reg.testStartedAt || (staleStart(sub, reg) && !trainingRetakeBlock(sub, reg))) {
    reg.testStartedAttempt = attemptNo(sub) + 1;
    reg.testStartedAt = new Date().toISOString();
    reg.testStartedAtVN = nowVN();
  }
  return reg;
}

// Đối chiếu thời gian làm bài lúc NỘP. Ngân sách = testSecondsPerQuestion × số câu hỏi của bài test
// (client cấp đúng ngần đó: mỗi câu 1 lượt đếm ngược riêng), cộng biên 15s cho độ trễ mạng/khởi tạo.
// Trả về null khi không đủ dữ liệu để kết luận (bản ghi cũ chưa có testStartedAt, hoặc lớp/bài test
// thiếu tham số) — KHÔNG suy đoán bừa.
//
// CỐ Ý KHÔNG CHẶN nộp bài khi quá giờ, chỉ gắn cờ + ghi log (xem route submit-test). Lý do: luồng hợp
// lệ hiện tại CHO PHÉP học viên thoát giữa chừng rồi vào làm lại TỪ ĐẦU (ttTakeExit() ở
// public/index.html nói rõ điều này), trong khi mốc bắt đầu chỉ ghi 1 lần duy nhất — chặn cứng sẽ khoá
// vĩnh viễn đúng những học viên làm thật (mở đề xem trước, thoát ra, hôm sau vào làm) mà họ không có
// cách nào tự gỡ. Muốn chặn cứng thì phải thiết kế lại vòng đời "lượt làm bài" (cho phép/không cho phép
// mở lại đề, ai được reset) — việc đó cần chốt nghiệp vụ, không nên tự quyết trong 1 bản vá bảo mật.
const TRAINING_TEST_GRACE_SECONDS = 15;
function evaluateTrainingTestTiming(reg, cls, test) {
  if (!reg?.testStartedAt) return null;
  const startedMs = new Date(reg.testStartedAt).getTime();
  if (!Number.isFinite(startedMs)) return null;
  const questionCount = Array.isArray(test?.questions) ? test.questions.length : 0;
  const secPerQ = Number(cls?.testSecondsPerQuestion);
  const perQuestion = Number.isFinite(secPerQ) && secPerQ >= 10 ? Math.floor(secPerQ) : 120;
  if (!questionCount) return null;
  // Bài có đặt tổng thời gian thì lấy mức chặt hơn, như đồng hồ trên màn hình.
  const total = Number(test?.timeLimitMinutes) > 0 ? Number(test.timeLimitMinutes) * 60 : Infinity, limitSeconds = Math.min(perQuestion * questionCount, total);
  const elapsedSeconds = Math.max(0, Math.round((Date.now() - startedMs) / 1000));
  return {
    startedAt: reg.testStartedAt,
    elapsedSeconds,
    limitSeconds,
    graceSeconds: TRAINING_TEST_GRACE_SECONDS,
    overTimeLimit: elapsedSeconds > limitSeconds + TRAINING_TEST_GRACE_SECONDS
  };
}

// Ghi kết quả chấm tự động vào bản ghi Đăng Ký tương ứng — cùng khuôn setTrainingRegistrationResult()
// (resultBy/resultByName/resultAt) nhưng resultBy=null + resultByName cố định để phân biệt rõ đây là
// chấm tự động, không phải người tạo lớp tự tay ghi nhận. Chỉ ghi khi đăng ký còn ở trạng thái
// REGISTERED — chặn ghi đè 1 kết quả đã có sẵn (vd đã được người tạo lớp ghi tay trước đó, hoặc đã nộp
// bài test này rồi — dù route gọi hàm này đã tự kiểm tra 1 lượt nộp/lớp ở lớp khoá riêng, kiểm tra lại
// lần nữa ngay tại đây cho chắc, đúng nguyên tắc "không tin, kiểm tra lại" của mọi mutator ghi đè state).
// opts.gradedByEssay ({username,name}, tuỳ chọn) — Đợt 10: khi hàm này được gọi từ
// gradeTrainingTestEssayAnswers() (sau khi hoàn tất chấm tay phần nghị luận, cộng dồn với điểm phần tự
// động chấm lúc nộp bài), ghi rõ TÊN NGƯỜI đã chấm phần nghị luận vào resultBy/resultByName + đổi câu
// resultNote cho đúng thực tế thay vì nói "tự động chấm" cho 1 kết quả có phần con người tham gia. Không
// truyền opts (luồng chấm tự động 100% cũ, KHÔNG có câu ESSAY nào) thì hành vi giữ NGUYÊN 100% như trước.
// Dấu "Quá giờ" ghi lên đăng ký để người quản lý lớp quyết định. OVER: quá giờ ; NO_START: máy chủ không có giờ bắt đầu nên không biết làm trong bao lâu.
const trainingTimeFlag = (timing) => (!timing ? { kind: 'NO_START' } : timing.overTimeLimit ? { kind: 'OVER', elapsedSeconds: timing.elapsedSeconds, limitSeconds: timing.limitSeconds } : null);
function reviewTrainingTime(payload, user, reg, cls) {
  if (!canManageTrainingClass(user, cls)) throw new HttpError(403, 'Bạn không có quyền quyết định kết quả của lớp học này');
  assertNotSelfInTrainingAction(user, reg.creator, 'quyết định bài thi quá giờ');
  if (!reg.timeFlag || reg.timeFlag.review) throw new HttpError(409, 'Bài thi này không còn chờ quyết định');
  if (reg.result !== 'PASSED') throw new HttpError(409, 'Chỉ quyết định khi kết quả đang là Hoàn thành');
  const accept = payload?.accept === true, reason = String(payload?.reason || '').trim().slice(0, 300);
  if (!accept && !reason) throw new HttpError(400, 'Vui lòng nhập lý do không công nhận');
  reg.timeFlag = { ...reg.timeFlag, review: { accept, reason, by: user.username, byName: user.name, at: nowVN() } };
  if (!accept) { reg.result = 'FAILED'; reg.resultNote = `Không công nhận bài thi ${reg.timeFlag.kind === 'OVER' ? 'quá giờ' : 'không rõ giờ bắt đầu'}: ${reason}`; reg.resultBy = user.username; reg.resultByName = user.name; reg.resultAt = nowVN(); }
  return reg;
}
function applyAutoGradedTestResult(reg, graded, opts) {
  if (reg.result !== 'REGISTERED') {
    throw new HttpError(409, 'Đăng ký này đã có kết quả từ trước, không thể ghi đè bằng kết quả bài test');
  }
  reg.result = graded.passed ? 'PASSED' : 'FAILED';
  reg.score = graded.percentage;
  const grader = opts?.gradedByEssay;
  reg.resultNote = grader
    ? `Tự động chấm phần trắc nghiệm + chấm tay phần nghị luận (${graded.score}/${graded.totalPoints} điểm)`
    : `Tự động chấm từ bài test (${graded.score}/${graded.totalPoints} điểm)`;
  reg.resultBy = grader ? grader.username : null;
  reg.resultByName = grader ? `${grader.name} (đã chấm phần nghị luận)` : 'Hệ thống (tự động chấm bài test)';
  reg.resultAt = nowVN();
  // Kết quả đến từ bài test thật (tự động chấm, kể cả phần nghị luận chấm tay bổ sung) — KHÔNG phải
  // chấm tay thay thế hoàn toàn như setTrainingRegistrationResult(), xem giải thích field này ở đó.
  reg.gradedManually = false;
  // Cùng lý do với setTrainingRegistrationResult(): đã chấm xong thì yêu cầu xin huỷ còn treo không còn ý
  // nghĩa — dọn luôn để Nhân Sự không duyệt nhầm và xoá trắng kết quả vừa chấm (xem
  // approveCancelTrainingRegistration()).
  reg.pendingCancellation = null;
  return reg;
}

// ===== CHẤM TAY PHẦN NGHỊ LUẬN (ESSAY, Đợt 10) =====
// Bài test có ≥1 câu ESSAY thì gradeTrainingTestSubmission() (lúc nộp bài) KHÔNG chốt được Đạt/Không Đạt
// ngay (gradingStatus 'PENDING_ESSAY_GRADING', xem hàm đó) — hàm này là ĐIỂM DUY NHẤT hoàn tất phần còn
// lại: chấm điểm TỪNG câu nghị luận (0 <= điểm <= q.points), cộng dồn với điểm phần trắc nghiệm ĐÃ chấm
// tự động lúc nộp (sub.score, giữ nguyên không đổi), chốt lại percentage/passed rồi trả về CHÍNH sub đã
// cập nhật (route gọi tiếp applyAutoGradedTestResult() lên registration tương ứng, y hệt luồng chấm tự
// động 100%, KHÔNG viết lại quy tắc đạt/rớt lần 2 ở đây).
//
// KHÁC HẲN setTrainingRegistrationResult() — hàm đó CHẶN CỨNG mọi ghi đè tay khi cls.testId != null (Đợt
// 8, đọc chú thích ở đó) vì đó là "chấm tay tuỳ ý thay cho cả bài test". Hàm NÀY không phải vậy: nó chỉ
// "hoàn tất đúng phần máy không chấm được" của 1 bài làm ĐÃ qua chấm tự động phần trắc nghiệm — không mở
// lại được đường tắt nào khác, không cho sửa điểm 1 bài ĐÃ ở gradingStatus 'COMPLETE'.
//
// Gác quyền bằng canManageTrainingClass() (không phải canManageTraining hẹp hơn) — CÙNG mức quyền với
// mọi hành động chấm/quản lý theo-từng-lớp khác trong file này (setTrainingRegistrationResult(),
// bulkRegisterTrainingClass()...): trainingManage/admin chấm được MỌI lớp, giảng viên được gán riêng
// (trainingInstruct) chấm được ĐÚNG lớp mình phụ trách — canManageTraining(user) LUÔN kéo theo
// canManageTrainingClass(user, cls) đúng (tập quyền RỘNG HƠN, không phải hẹp hơn hay khác quyền).
function gradeTrainingTestEssayAnswers(user, sub, test, cls, rawEssayGrades) {
  if (!canManageTrainingClass(user, cls)) {
    throw new HttpError(403, 'Bạn không có quyền chấm bài nghị luận của lớp học này');
  }
  assertNotSelfInTrainingAction(user, sub.username, 'chấm bài nghị luận');
  if (sub.gradingStatus !== 'PENDING_ESSAY_GRADING') {
    throw new HttpError(409, 'Bài làm này không ở trạng thái chờ chấm nghị luận');
  }
  const essayQuestions = (test?.questions || []).filter(q => q.type === 'ESSAY');
  if (!essayQuestions.length) {
    throw new HttpError(409, 'Bài test này không có câu hỏi nghị luận nào cần chấm');
  }
  const gradesByQ = new Map();
  (Array.isArray(rawEssayGrades) ? rawEssayGrades : []).forEach(g => {
    const qId = Number(g?.questionId);
    if (Number.isFinite(qId)) gradesByQ.set(qId, g?.pointsAwarded);
  });
  // Bắt buộc chấm ĐỦ mọi câu nghị luận trong CÙNG 1 lượt (không cho chấm dở dang rồi chốt điểm giữa
  // chừng) — kiểm tra đủ TRƯỚC khi ghi bất kỳ điểm nào, tránh cộng dồn nửa vời nếu 1 câu sau đó lỗi.
  const essayScoreByQ = new Map();
  for (const q of essayQuestions) {
    const awarded = Number(gradesByQ.get(q.id));
    if (!Number.isFinite(awarded) || awarded < 0 || awarded > q.points) {
      throw new HttpError(400, `Điểm chấm cho câu nghị luận "${q.text}" không hợp lệ (0-${q.points})`);
    }
    essayScoreByQ.set(q.id, awarded);
  }
  const essayScore = [...essayScoreByQ.values()].reduce((s, v) => s + v, 0);

  sub.answers = (sub.answers || []).map(a => essayScoreByQ.has(a.questionId)
    ? { ...a, essayPointsAwarded: essayScoreByQ.get(a.questionId) }
    : a);
  sub.score = (Number(sub.score) || 0) + essayScore;
  sub.percentage = sub.totalPoints > 0 ? Math.round((sub.score / sub.totalPoints) * 100) : 0;
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): dùng cls.passScore SỐNG (tại thời điểm CHẤM, có thể
  // vài ngày sau khi nộp bài) thay vì snapshot tại thời điểm NỘP BÀI — cùng bản chất lỗi với "chấm tự
  // luận tra sai đề" đã vá ở v23.57 (đọc field từ bản ghi CHA/CONTAINER hiện tại thay vì snapshot đã lưu
  // trong chính bản ghi con). Nếu quản lý đào tạo sửa Điểm Đạt của lớp trong lúc bài đang chờ chấm nghị
  // luận, kết quả Đạt/Không Đạt cuối cùng sẽ tính theo ngưỡng MỚI chứ không phải ngưỡng học viên biết
  // lúc làm bài. Ưu tiên `sub.passScoreAtSubmit` (snapshot ghi lúc nộp bài, xem submit-test route ở
  // routes/records.js) — fallback về cls?.passScore cho các bài đã nộp TRƯỚC khi có field snapshot này.
  const passScoreRef = sub.passScoreAtSubmit != null ? sub.passScoreAtSubmit : cls?.passScore;
  sub.passed = sub.percentage >= resolveTrainingTestPassThreshold(passScoreRef);
  sub.gradingStatus = 'COMPLETE';
  sub.essayGradedBy = user.username;
  sub.essayGradedByName = user.name;
  sub.essayGradedAt = nowVN();
  return sub;
}

// Sửa 1 Lộ Trình Thăng Tiến đã tạo (careerPaths, 10/2026 — trước đây màn này CHỈ có Xoá, gõ sai tên/
// cấp bậc/chương trình bắt buộc phải xoá tạo lại từ đầu, mất luôn xác nhận tiến độ nhân viên đã có ở
// careerPathConfirmations vì xoá-tạo-lại luôn đổi id mới) — cùng khuôn editOnboardingPath() (whitelist
// field rồi chạy lại ĐÚNG 1 luật chuẩn hoá dùng chung với lúc TẠO, xem normalizeCareerPathFields() ở
// lib/createValidation.js). Cùng quyền canManageTraining() như lúc tạo.
const CAREER_PATH_EDITABLE_FIELDS = ['name', 'stages'];
function editCareerPath(payload, user, path, appData, existingConfirmations) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền sửa lộ trình thăng tiến');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');

  // LỖI ĐÃ VÁ (re-audit lần 6, mức Trung bình — "editCareerPath không kiểm careerPathConfirmations"):
  // trước đây `stages` (điều kiện/thứ tự cấp bậc) sửa TỰ DO dù đã có nhân viên được xác nhận hoàn thành
  // 1 cấp bậc cụ thể (careerPathConfirmations, xem confirmCareerPathForEmployee() ở dưới) — xác nhận cũ
  // là "đã đạt yêu cầu requiredCourseIds CŨ của cấp đó" nhưng không snapshot lại requiredCourseIds, nên
  // đổi tiêu chuẩn cấp đã xác nhận (hoặc xoá hẳn cấp đó/đổi chỗ) khiến xác nhận cũ hiển thị "đã đạt" dù
  // KHÔNG còn khớp tiêu chuẩn MỚI — mốc tiến độ sai lệch này còn làm điều kiện tiên quyết (gác tuần tự)
  // cho việc xác nhận cấp TIẾP THEO dù nhân viên chưa thật sự đạt chuẩn mới.
  // Chặn: nếu `stages` được sửa VÀ lộ trình này đã có >=1 careerPathConfirmations, mọi cấp bậc từ 0 đến
  // cấp CAO NHẤT đã có người được xác nhận (maxConfirmedIndex) phải giữ NGUYÊN requiredCourseIds (so
  // sánh không phân biệt thứ tự phần tử) và không được xoá/dời chỗ — chỉ cho SỬA TÊN các cấp đó hoặc
  // THÊM cấp mới ở phía sau (mirror editTrainingClass() chặn đổi courseId khi đã có học viên Đạt).
  if (payload.stages !== undefined) {
    const confirmationsForPath = (existingConfirmations || []).filter(c => c.pathId === path.id);
    if (confirmationsForPath.length) {
      const maxConfirmedIndex = Math.max(...confirmationsForPath.map(c => Number(c.stageIndex) || 0));
      const oldStages = Array.isArray(path.stages) ? path.stages : [];
      const newStages = Array.isArray(payload.stages) ? payload.stages : [];
      if (newStages.length < maxConfirmedIndex + 1) {
        throw new HttpError(409, `Không thể xoá/dời chỗ Cấp ${maxConfirmedIndex + 1} vì đã có nhân viên được xác nhận hoàn thành cấp này. Chỉ có thể thêm cấp mới ở phía sau.`);
      }
      const courseIdsOf = s => Array.isArray(s?.requiredCourseIds)
        ? [...new Set(s.requiredCourseIds.map(Number))].filter(Number.isFinite).sort((a, b) => a - b) : [];
      for (let i = 0; i <= maxConfirmedIndex; i++) {
        const oldIds = JSON.stringify(courseIdsOf(oldStages[i]));
        const newIds = JSON.stringify(courseIdsOf(newStages[i]));
        if (oldIds !== newIds) {
          throw new HttpError(409, `Cấp ${i + 1} đã có nhân viên được xác nhận hoàn thành — không thể đổi chương trình bắt buộc của cấp này (chỉ có thể thêm cấp mới ở phía sau).`);
        }
      }
    }
  }

  for (const field of CAREER_PATH_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) path[field] = payload[field];
  }
  normalizeCareerPathFields(path, appData);
  return path;
}

// Xác nhận 1 nhân viên đã hoàn thành 1 CẤP BẬC của lộ trình thăng tiến (Đợt 7 — path.stages, thứ tự
// mảng = thứ tự cấp bậc) — CHỈ cho xác nhận khi:
//   1) cấp bậc TRƯỚC ĐÓ (stageIndex - 1) đã được xác nhận cho ĐÚNG người này ở ĐÚNG lộ trình này (gác
//      TUẦN TỰ — cấp 0 không có điều kiện tiên quyết);
//   2) cấp bậc này CHƯA từng được xác nhận cho người này (uniqueness pathId+username+stageIndex, đã đổi
//      từ pathId+username hồi trước khi có khái niệm nhiều cấp);
//   3) nhân viên đã có kết quả PASSED ở 1 lớp bất kỳ thuộc TỪNG chương trình bắt buộc của cấp này
//      (stage.requiredCourseIds — đổi từ requiredClassIds phẳng trỏ thẳng 1 lớp cụ thể, xem
//      lib/createValidation.js).
// Trả về bản NHÁP bản ghi xác nhận (chưa lưu) — routes/records.js insert vào collection
// careerPathConfirmations riêng (cùng khuôn startContractPayment() ở trên: mutator vừa xác thực vừa
// "sinh" ra 1 bản ghi mới ở collection khác, không mutate path). KHÔNG đụng tới user.jobTitle ở đây hay
// bất kỳ đâu trong luồng này — đổi chức danh vẫn 100% thủ công qua Quản Lý Người Dùng theo đúng yêu cầu
// đã chốt.
function confirmCareerPathForEmployee(payload, user, path, allRegistrations, existingConfirmations, users, trainingClasses) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận lộ trình thăng tiến');
  const targetUsername = (payload?.username || '').trim();
  if (!targetUsername) throw new HttpError(400, 'Thiếu người cần xác nhận');
  const targetUser = (users || []).find(u => u.username === targetUsername);
  if (!targetUser) throw new HttpError(404, 'Không tìm thấy nhân viên này');
  assertNotSelfInTrainingAction(user, targetUsername, 'xác nhận cấp bậc lộ trình thăng tiến');

  const stages = Array.isArray(path.stages) ? path.stages : [];
  const stageIndex = Number(payload?.stageIndex);
  if (!Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= stages.length) {
    throw new HttpError(400, 'Cấp bậc cần xác nhận không hợp lệ');
  }
  const stage = stages[stageIndex];

  const myConfirmations = (existingConfirmations || []).filter(c => c.pathId === path.id && c.username === targetUsername);
  if (myConfirmations.some(c => c.stageIndex === stageIndex)) {
    throw new HttpError(409, `Nhân viên này đã được xác nhận hoàn thành Cấp ${stageIndex + 1} của lộ trình này rồi`);
  }
  if (stageIndex > 0 && !myConfirmations.some(c => c.stageIndex === stageIndex - 1)) {
    throw new HttpError(409, `Nhân viên chưa được xác nhận hoàn thành Cấp ${stageIndex} trước đó`);
  }

  const classes = trainingClasses || [];
  const requiredCourseIds = Array.isArray(stage.requiredCourseIds) ? stage.requiredCourseIds : [];
  // Đợt 8 — chỉ tính "Đạt" khi lớp đó CÓ gán bài test (c.testId != null): kết hợp với chỗ chặn chấm tay
  // ở setTrainingRegistrationResult() (chỉ chặn khi lớp có test), 1 lớp KHÔNG có test vẫn có thể bị chấm
  // tay "Đạt" mà chưa từng thi — filter này đảm bảo lớp như vậy không tính vào điều kiện xác nhận cấp
  // bậc, bắt buộc phải thi thật mới đủ điều kiện.
  const missing = requiredCourseIds.filter(courseId => !(allRegistrations || []).some(r =>
    r.creator === targetUsername && r.result === 'PASSED' &&
    classes.some(c => c.id === r.classId && c.courseId === courseId && c.testId != null)));
  if (missing.length) {
    throw new HttpError(409, `Nhân viên chưa đạt yêu cầu ở ${missing.length} chương trình bắt buộc của Cấp ${stageIndex + 1} — chưa thể xác nhận`);
  }

  return {
    pathId: path.id, pathName: path.name, stageIndex, stageName: stage.name,
    username: targetUsername, name: targetUser.name, dept: targetUser.dept,
    confirmedBy: user.username, confirmedByName: user.name, confirmedAt: nowVN()
  };
}

// "Thu hồi xác nhận" 1 mốc Lộ Trình Thăng Tiến đã xác nhận (BỔ SUNG 9/2026, vá đợt audit chuyên sâu —
// mức Thấp): confirmCareerPathForEmployee() ở trên chỉ có đường ĐI (tạo 1 bản ghi careerPathConfirmations
// mới) và chặn cứng xác nhận lại cùng cấp bậc, nên 1 lần bấm nhầm người/nhầm cấp là vĩnh viễn — không
// sửa, không xoá, còn chặn luôn việc xác nhận lại cho ĐÚNG người sau này.
// Quyền: cùng mức với người xác nhận (trainingManage/admin — canManageTraining), vì đây là thao tác sửa
// sai của CHÍNH nghiệp vụ đó, không phải quyết định của phòng ban nào khác.
// Gác TUẦN TỰ ngược: không thu hồi được cấp N khi cấp N+1 của cùng người/cùng lộ trình vẫn còn xác nhận
// (nếu không sẽ để lại chuỗi cấp bậc thủng ở giữa, trong khi confirmCareerPathForEmployee() luôn giả
// định cấp trước đó đã xác nhận). Hàm này chỉ XÁC THỰC — route gọi deleteRecordForCollection() để bản
// ghi đi vào Thùng Rác (khôi phục được, có dấu vết người xoá), xem routes/records.js.
function assertCanRevokeCareerPathConfirmation(user, confirmation, allConfirmations) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền thu hồi xác nhận lộ trình thăng tiến');
  if (!confirmation) throw new HttpError(404, 'Không tìm thấy mốc xác nhận này');
  const nextStage = (allConfirmations || []).find(c =>
    c.pathId === confirmation.pathId && c.username === confirmation.username &&
    Number(c.stageIndex) === Number(confirmation.stageIndex) + 1);
  if (nextStage) {
    throw new HttpError(409, `Không thể thu hồi Cấp ${Number(confirmation.stageIndex) + 1} vì nhân viên này đã được xác nhận Cấp ${Number(confirmation.stageIndex) + 2} của cùng lộ trình. Vui lòng thu hồi cấp cao hơn trước.`);
  }
  return true;
}

// ===== ĐÀO TẠO TÂN BINH (Đợt 6, module con "Đào Tạo") =====
// onboardingPaths ("Lộ Trình") quản lý (tạo/sửa/xoá) CHỈ trainingManage — dùng lại đúng canManageTraining()
// ở trên. onboardingProgress ("Phân Công") có 3 nhóm hành động riêng biệt hoàn toàn khác gác quyền nhau:
// - confirmOnboardingStage(): Nhân Sự (trainingManage/admin) xác nhận Giai đoạn 1/2 sau khi nhân viên
//   tự đạt đủ chương trình bắt buộc qua lớp học (Đợt 8).
// - evaluateOnboardingStage3(): quản lý CÙNG PHÒNG BAN/SIÊU THỊ với người được phân công (onboardingEvaluate
//   + so trực tiếp dept, KHÔNG có bảng ánh xạ nào khác — mirror ĐÚNG idiom uniformStoreManage/item.dept ở
//   canViewUniformIssuance()/canViewUniformStockAdjustment(), lib/recordViewScope.js).
// - issueOnboardingCertificate(): trainingManage/admin, CHỈ khi cả 3 giai đoạn đã ĐẠT.

// Sửa 1 Lộ Trình đã tạo (onboardingPaths, Đợt 6) — cùng khuôn editTrainingPlan() ở trên (whitelist field
// rồi chạy lại ĐÚNG 1 luật chuẩn hoá dùng chung với lúc TẠO, xem normalizeOnboardingPathFields() ở
// lib/createValidation.js).
// LỖI ĐÃ VÁ (10/2026): Giai đoạn 1/2 trước đây whitelist stage{1,2}RequiredCourseIds (tham chiếu
// trainingCourses) — đã đổi hẳn sang stage1Criteria/stage2Criteria (nội dung nhập tay, cùng khuôn
// stage3Criteria) để tránh danh mục Chương Trình bị "Nhập Kế Hoạch Đào Tạo từ Excel" tự đẩy thêm quá
// nhiều lựa chọn không liên quan vào ô chọn của Lộ Trình Tân Binh.
// Đợt sau (10/2026): thêm stage1DocIds/stage2DocIds (trainingDocuments, tham khảo) + linkedClassId
// (trainingClasses, chỉ hiện gợi ý kết quả GĐ1) — xem chú thích đầy đủ ở normalizeOnboardingPathFields().
const ONBOARDING_PATH_EDITABLE_FIELDS = ['name', 'stage1Criteria', 'stage2Criteria', 'stage3Criteria', 'stage1DocIds', 'stage2DocIds', 'linkedClassId'];
function editOnboardingPath(payload, user, path, appData) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền sửa lộ trình đào tạo tân binh');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  for (const field of ONBOARDING_PATH_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) path[field] = payload[field];
  }
  normalizeOnboardingPathFields(path, appData);
  return path;
}

// Xác nhận 1 nhân viên đã hoàn thành Giai đoạn 1 hoặc 2 của lộ trình tân binh (Đợt 8 — cùng khuôn
// confirmCareerPathForEmployee() ở trên: NHÂN SỰ (trainingManage/admin) bấm Xác Nhận). Gác tuần tự: Giai
// đoạn 2 chỉ xác nhận được sau khi Giai đoạn 1 đã CONFIRMED.
// LỖI ĐÃ VÁ (10/2026): trước đây còn bắt buộc tất cả chương trình bắt buộc của giai đoạn đó đã PASSED ở
// 1 lớp CÓ gán bài test (tham chiếu stage{1,2}RequiredCourseIds) — đã bỏ hẳn, Giai đoạn 1/2 giờ là NỘI
// DUNG NHẬP TAY (stage1Criteria/stage2Criteria), Nhân Sự tự theo dõi thực tế rồi xác nhận, không còn
// gắn với bất kỳ Chương Trình/Lớp Học nào nữa (cùng khuôn Giai đoạn 3 vốn đã luôn thuần nhập tay).
// LỖI ĐÃ VÁ (12/2026, theo yêu cầu người dùng "lộ trình tân binh phải được gắn kết quả sau khi học, và
// phải có đánh giá hoàn thành hoặc không hoàn thành"): trước đây Giai đoạn 1/2 CHỈ có đúng 1 chiều "Xác
// Nhận" (CONFIRMED), không có khái niệm "Không hoàn thành" — Nhân Sự chỉ bấm khi chắc chắn, không có
// cách nào ghi nhận 1 lượt Giai đoạn 1 KHÔNG đạt dù đã gán "Lớp Học Tham Chiếu" (linkedClassId) và lớp
// đó đã có kết quả thi thật. Giờ CHỈ với path.linkedClassId CÓ gán (path KHÔNG gán giữ NGUYÊN hành vi cũ
// 100% — Xác Nhận 1 chiều như trước, không đổi gì): Giai đoạn 1 đổi thành đánh giá Hoàn Thành/Không Hoàn
// Thành (payload.evaluation = 'PASSED'/'FAILED') — người bấm VẪN LÀ Nhân Sự (trainingManage/admin, theo
// đúng xác nhận của người dùng, KHÔNG đổi sang quyền onboardingEvaluate/giám đốc siêu thị như Giai đoạn
// 3). Cho phép đánh giá LẠI khi đang 'FAILED' (không phải ngõ cụt vĩnh viễn — mirror đúng tinh thần
// reevaluateOnboardingStage3() ở dưới: 1 lượt chấm sai/nhân viên cải thiện sau đó vẫn sửa lại được),
// nhưng KHÔNG cho đánh giá lại khi đã 'CONFIRMED' (Hoàn Thành) — cùng nguyên tắc "không hạ kết quả đã
// đạt" như Giai đoạn 3. 'FAILED' tiếp tục chặn Giai đoạn 2 y hệt null (điều kiện unlock Giai đoạn 2 vẫn
// chỉ check === 'CONFIRMED', không đổi).
function confirmOnboardingStage(payload, user, progress, path) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận giai đoạn đào tạo tân binh');
  assertNotSelfInTrainingAction(user, progress.employeeUsername, 'xác nhận giai đoạn đào tạo tân binh');
  const stage = Number(payload?.stage);
  if (stage !== 1 && stage !== 2) throw new HttpError(400, 'Giai đoạn không hợp lệ (chỉ nhận 1 hoặc 2)');
  if (!path) throw new HttpError(404, 'Không tìm thấy lộ trình đào tạo tân binh của hồ sơ này (có thể đã bị xoá)');
  if (stage === 1 && path.linkedClassId != null) {
    if (progress.stage1Result === 'CONFIRMED') {
      throw new HttpError(409, 'Giai đoạn 1 đã được đánh giá Hoàn Thành từ trước rồi');
    }
    const evaluation = payload?.evaluation === 'PASSED' || payload?.evaluation === 'FAILED' ? payload.evaluation : null;
    if (!evaluation) throw new HttpError(400, 'Kết quả đánh giá không hợp lệ (chỉ nhận Hoàn Thành/Không Hoàn Thành)');
    progress.stage1Result = evaluation === 'PASSED' ? 'CONFIRMED' : 'FAILED';
    progress.stage1ConfirmedBy = user.username;
    progress.stage1ConfirmedByName = user.name;
    progress.stage1ConfirmedAt = nowVN();
    return progress;
  }
  const resultField = `stage${stage}Result`;
  if (progress[resultField] === 'CONFIRMED') {
    throw new HttpError(409, `Giai đoạn ${stage} đã được xác nhận hoàn thành từ trước rồi`);
  }
  if (stage === 2 && progress.stage1Result !== 'CONFIRMED') {
    throw new HttpError(409, 'Cần xác nhận hoàn thành Giai đoạn 1 trước khi xác nhận Giai đoạn 2');
  }
  progress[resultField] = 'CONFIRMED';
  progress[`stage${stage}ConfirmedBy`] = user.username;
  progress[`stage${stage}ConfirmedByName`] = user.name;
  progress[`stage${stage}ConfirmedAt`] = nowVN();
  return progress;
}

// Quyền đánh giá Giai đoạn 3 — mirror ĐÚNG idiom uniformStoreManage/item.dept (lib/recordViewScope.js
// canViewUniformIssuance()/canViewUniformStockAdjustment()): so trực tiếp dept của NGƯỜI ĐƯỢC PHÂN CÔNG
// (đọc SỐNG từ hồ sơ user hiện tại qua users[], KHÔNG snapshot — khác startDate ở trên chủ đích snapshot;
// ở đây dùng dept THẬT hiện tại để 1 nhân viên chuyển phòng ban/siêu thị giữa chừng thì quản lý MỚI của
// họ đánh giá được, không kẹt vào quản lý CŨ) với dept của người đánh giá — không có bảng ánh xạ nào khác.
// 11/2026: đã bỏ `if (user?.perms?.admin) return true;` — admin phải có đúng onboardingEvaluate VÀ
// cùng phòng ban với học viên mới đánh giá được.
function canEvaluateOnboardingStage3(user, traineeUser) {
  return !!(user?.perms?.onboardingEvaluate && traineeUser && traineeUser.dept === user.dept);
}

function evaluateOnboardingStage3(payload, user, progress, users) {
  const traineeUser = (users || []).find(u => u.username === progress.employeeUsername);
  if (!canEvaluateOnboardingStage3(user, traineeUser)) {
    throw new HttpError(403, 'Bạn không có quyền đánh giá Giai đoạn 3 cho nhân viên này (khác phòng ban/siêu thị hoặc không có quyền)');
  }
  assertNotSelfInTrainingAction(user, progress.employeeUsername, 'đánh giá Giai đoạn 3 đào tạo tân binh');
  if (progress.stage1Result !== 'CONFIRMED' || progress.stage2Result !== 'CONFIRMED') {
    throw new HttpError(409, 'Nhân viên cần được xác nhận hoàn thành cả Giai đoạn 1 và Giai đoạn 2 trước khi đánh giá Giai đoạn 3');
  }
  if (progress.stage3Evaluation != null) {
    throw new HttpError(409, 'Giai đoạn 3 của nhân viên này đã được đánh giá rồi');
  }
  const evaluation = payload?.evaluation === 'PASSED' || payload?.evaluation === 'FAILED' ? payload.evaluation : null;
  if (!evaluation) throw new HttpError(400, 'Kết quả đánh giá không hợp lệ (chỉ nhận Đạt/Không đạt)');
  progress.stage3Evaluation = evaluation;
  progress.stage3EvaluatedBy = user.username;
  progress.stage3EvaluatedByName = user.name;
  progress.stage3EvaluatedAt = nowVN();
  progress.stage3Note = (payload?.note || '').trim().slice(0, 3000);
  return progress;
}

// ĐÁNH GIÁ LẠI Giai đoạn 3 sau khi đã "Không đạt" (BỔ SUNG 9/2026, vá đợt audit chuyên sâu — mức Trung
// bình): trước đây evaluateOnboardingStage3() ở trên chặn cứng mọi lần đánh giá thứ 2
// (stage3Evaluation != null), nên 1 hồ sơ bị chấm FAILED (dù do bấm nhầm hay do nhân viên thật sự chưa
// đạt và sau đó đã cải thiện) là NGÕ CỤT vĩnh viễn: không cấp được chứng chỉ (issueOnboardingCertificate()
// đòi stage3Evaluation === 'PASSED'), cũng không có action nào đưa về lại null để đánh giá lại.
// Khuôn y hệt hàm trên, chỉ nới ĐÚNG điều kiện trạng thái đầu vào (bắt buộc đang là 'FAILED') và ghi
// thêm dấu vết lần đánh giá trước vào stage3EvaluationHistory để không mất lịch sử. CỐ Ý không cho đánh
// giá lại 1 hồ sơ đang 'PASSED' (đó là đường "hạ kết quả đã đạt" — quyết định nghiệp vụ khác hẳn, chưa
// được yêu cầu) và bắt buộc nhập lý do đánh giá lại.
function reevaluateOnboardingStage3(payload, user, progress, users) {
  const traineeUser = (users || []).find(u => u.username === progress.employeeUsername);
  if (!canEvaluateOnboardingStage3(user, traineeUser)) {
    throw new HttpError(403, 'Bạn không có quyền đánh giá Giai đoạn 3 cho nhân viên này (khác phòng ban/siêu thị hoặc không có quyền)');
  }
  assertNotSelfInTrainingAction(user, progress.employeeUsername, 'đánh giá lại Giai đoạn 3 đào tạo tân binh');
  if (progress.stage3Evaluation !== 'FAILED') {
    throw new HttpError(409, progress.stage3Evaluation === 'PASSED'
      ? 'Giai đoạn 3 của nhân viên này đã ĐẠT — không có gì để đánh giá lại'
      : 'Giai đoạn 3 của nhân viên này chưa từng được đánh giá — hãy dùng chức năng đánh giá thông thường');
  }
  if (progress.certificateIssued) throw new HttpError(409, 'Hồ sơ này đã được cấp chứng chỉ hoàn thành, không đánh giá lại được');
  const evaluation = payload?.evaluation === 'PASSED' || payload?.evaluation === 'FAILED' ? payload.evaluation : null;
  if (!evaluation) throw new HttpError(400, 'Kết quả đánh giá không hợp lệ (chỉ nhận Đạt/Không đạt)');
  const note = (payload?.note || '').trim().slice(0, 3000);
  if (!note) throw new HttpError(400, 'Vui lòng nhập lý do/nhận xét cho lần đánh giá lại');
  progress.stage3EvaluationHistory = Array.isArray(progress.stage3EvaluationHistory) ? progress.stage3EvaluationHistory : [];
  progress.stage3EvaluationHistory.push({
    evaluation: progress.stage3Evaluation,
    evaluatedBy: progress.stage3EvaluatedBy || null,
    evaluatedByName: progress.stage3EvaluatedByName || null,
    evaluatedAt: progress.stage3EvaluatedAt || null,
    note: progress.stage3Note || '',
    replacedBy: user.username, replacedByName: user.name, replacedAt: nowVN()
  });
  progress.stage3Evaluation = evaluation;
  progress.stage3EvaluatedBy = user.username;
  progress.stage3EvaluatedByName = user.name;
  progress.stage3EvaluatedAt = nowVN();
  progress.stage3Note = note;
  return progress;
}

// Cấp Chứng Chỉ Hoàn Thành — trainingManage/admin, CHỈ khi cả 3 giai đoạn đã ĐẠT. Chỉ đánh dấu
// certificateIssued/issuedAt/issuedBy ở đây — PDF được dựng lại HOÀN TOÀN ở client từ chính dữ liệu
// progress này (tên nhân viên/tên lộ trình/ngày cấp — xem downloadOnboardingCertificatePdf() ở
// index.html, kỹ thuật html2canvas+jsPDF giống exportBudgetSummaryPdf()), KHÔNG lưu file PDF nào ở
// server — "tính toán lại thay vì lưu trữ" đúng tinh thần chung của hệ thống (giống mọi số liệu SỐNG
// khác trong module Đào Tạo).
function issueOnboardingCertificate(user, progress) {
  if (!canManageTraining(user)) throw new HttpError(403, 'Bạn không có quyền cấp chứng chỉ hoàn thành đào tạo tân binh');
  assertNotSelfInTrainingAction(user, progress.employeeUsername, 'cấp chứng chỉ hoàn thành đào tạo tân binh');
  if (progress.stage1Result !== 'CONFIRMED' || progress.stage2Result !== 'CONFIRMED' || progress.stage3Evaluation !== 'PASSED') {
    throw new HttpError(409, 'Nhân viên chưa hoàn thành cả 3 giai đoạn — chưa thể cấp chứng chỉ hoàn thành');
  }
  if (progress.certificateIssued) throw new HttpError(409, 'Chứng chỉ hoàn thành đã được cấp trước đó rồi');
  progress.certificateIssued = true;
  progress.certificateIssuedAt = nowVN();
  progress.certificateIssuedBy = user.username;
  return progress;
}

// ===== TUYỂN DỤNG (thay thế mục "Khen Thưởng" cũ trong Truyền Thông Nội Bộ) =====
// Dùng chung 1 cờ quyền internalRecruitmentCreate cho cả việc đăng/đóng tin tuyển dụng lẫn xem/xử lý hồ
// sơ ứng viên — coi như "hộp thư chung" của cả đội tuyển dụng, KHÔNG giới hạn theo "ai đăng tin nấy xử
// lý" (khác setTrainingRegistrationResult chỉ cho đúng người tạo lớp) vì thực tế nhiều tin do nhiều
// người trong bộ phận nhân sự đăng nhưng ai trong đội cũng cần xử lý được ứng viên của nhau.
function canManageRecruitment(user) {
  return !!(user.perms?.admin || user.perms?.internalRecruitmentCreate);
}

// Sửa nội dung 1 tin tuyển dụng đã đăng (recruitmentJobs, 10/2026 — trước đây tin đã đăng KHÔNG sửa
// được, gõ sai phải xoá đăng lại, mất hết lượt giới thiệu ứng viên đã có ở recruitmentReferrals vì
// xoá-tạo-lại đổi id mới) — chạy lại ĐÚNG 1 luật chuẩn hoá dùng chung với lúc TẠO (xem
// normalizeRecruitmentJobFields(), lib/createValidation.js), CỐ Ý không đụng status/filledBy/
// filledByName/filledAt (đổi qua closeRecruitmentJob()/confirmRecruitmentJobFilled() riêng).
// income (Thu Nhập, 9/2026) sửa được như mọi field nội dung khác; pinned/pinnedBy/pinnedAt CỐ Ý KHÔNG có
// ở đây — chỉ đổi qua pinRecruitmentJob()/unpinRecruitmentJob() bên dưới.
const RECRUITMENT_JOB_EDITABLE_FIELDS = ['title', 'description', 'requirements', 'location', 'contactInfo', 'slots', 'deadline', 'month', 'hiringDept', 'bannerUrl', 'bannerFileName', 'income', 'workTime', 'customData'];
function editRecruitmentJob(payload, user, job, appData) {
  if (!canManageRecruitment(user)) throw new HttpError(403, 'Bạn không có quyền sửa tin tuyển dụng');
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'Thiếu dữ liệu cập nhật');
  for (const field of RECRUITMENT_JOB_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) job[field] = payload[field];
  }
  normalizeRecruitmentJobFields(job, appData);
  return job;
}

// "🔥 Đẩy ưu tiên" tin tuyển dụng (9/2026) — mirror ĐÚNG khuôn ghim bài internalPosts (pinned/pinnedBy +
// unpinInternalPost() ở trên), khác ở chỗ KHÔNG có hạn ghim (tin ưu tiên tới khi nhân sự tự bỏ). Quyền:
// TÁI DÙNG canManageRecruitment() (admin||internalRecruitmentCreate) — KHÔNG có permission key mới.
// pinnedAt (ISO, giờ server) dùng để sắp các tin ưu tiên: đẩy MỚI NHẤT đứng đầu (renderRecruitmentJobs()).
// Chỉ đẩy được tin đang tuyển (OPEN) — tin đã đóng/đã tuyển đủ không còn nhận giới thiệu nên không có lý
// do nổi lên đầu; client cũng chỉ coi tin là "ưu tiên" khi còn OPEN (pin cũ còn sót trên tin đã đóng không
// làm tin đó nổi lên đầu, nhân sự vẫn bấm "Bỏ đẩy ưu tiên" để dọn được).
function pinRecruitmentJob(user, job) {
  if (!canManageRecruitment(user)) throw new HttpError(403, 'Bạn không có quyền đẩy ưu tiên tin tuyển dụng');
  if (job.status !== 'OPEN') throw new HttpError(409, 'Chỉ đẩy ưu tiên được tin đang tuyển');
  if (job.pinned) throw new HttpError(409, 'Tin tuyển dụng này đã được đẩy ưu tiên');
  job.pinned = true;
  job.pinnedBy = user.username;
  job.pinnedAt = new Date().toISOString();
  return job;
}

function unpinRecruitmentJob(user, job) {
  if (!canManageRecruitment(user)) throw new HttpError(403, 'Bạn không có quyền bỏ đẩy ưu tiên tin tuyển dụng');
  if (!job.pinned) throw new HttpError(409, 'Tin tuyển dụng này hiện không được đẩy ưu tiên');
  job.pinned = false;
  job.pinnedBy = null;
  job.pinnedAt = null;
  return job;
}

// Đợt 2: cho đóng tin từ CẢ OPEN lẫn FILLED (trước đây chỉ từ OPEN) — HR cần đóng hẳn 1 tin sau khi đã
// xác nhận tuyển đủ (confirmRecruitmentJobFilled() bên dưới), không còn cách nào khác để chuyển FILLED
// -> CLOSED nếu vẫn chặn như cũ. Không cho đóng lại tin ĐÃ đóng (giữ nguyên hành vi cũ).
// Phạm vi quyền: canManageRecruitment (cả đội tuyển dụng) — KHÔNG còn giới hạn "chỉ người đăng tin",
// khớp confirmRecruitmentJobFilled()/setRecruitmentReferralStatus() ngay dưới và đúng tinh thần "hộp
// thư chung của đội tuyển dụng" đã nêu ở canManageRecruitment(): trước đây HR khác vẫn xác nhận được
// "đã tuyển đủ" cho tin của đồng nghiệp nhưng lại không đóng nổi chính tin đó — mâu thuẫn vô lý.
function closeRecruitmentJob(payload, user, job) {
  if (!canManageRecruitment(user)) {
    throw new HttpError(403, 'Bạn không có quyền đóng tin tuyển dụng');
  }
  if (job.status === 'CLOSED') throw new HttpError(409, 'Tin tuyển dụng này đã đóng từ trước');
  job.status = 'CLOSED';
  return job;
}

// "Đã Tuyển Đủ" (Đợt 2) — xác nhận THỦ CÔNG bởi bất kỳ ai trong đội tuyển dụng (canManageRecruitment,
// KHÔNG giới hạn theo người đăng tin — cùng tinh thần setRecruitmentReferralStatus() bên dưới), CỐ Ý
// không chặn/yêu cầu số referral HIRED phải đạt slots trước khi cho xác nhận: HR có thể đã tuyển được
// người qua kênh khác ngoài hệ thống giới thiệu nội bộ này (đăng tuyển ngoài, headhunter...) mà hệ
// thống không thấy được, nên không thể tự động hoá điều kiện này — số liệu HIRED/slots chỉ dùng để GỢI
// Ý ở client (xem renderRecruitmentJobs() ở public/index.html), không phải điều kiện chặn ở đây.
function confirmRecruitmentJobFilled(payload, user, job) {
  if (!canManageRecruitment(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận tin tuyển dụng đã tuyển đủ');
  if (job.status !== 'OPEN') throw new HttpError(409, 'Chỉ có thể xác nhận đã tuyển đủ với tin đang tuyển (OPEN)');
  job.status = 'FILLED';
  job.filledBy = user.username;
  job.filledByName = user.name;
  job.filledAt = nowVN();
  return job;
}

// v33.52: cùng bộ trạng thái với ứng viên tự ứng tuyển (lib/recruit.js); bốn mã cũ giữ nguyên nên hồ sơ cũ không phải chuyển đổi.
const RECRUITMENT_REFERRAL_STATUSES = new Set(Object.keys(require('./recruit').STATUS));

// Chặn người TỰ giới thiệu ứng viên (referral.referrerUsername) rồi TỰ quyết định luôn trạng thái hồ sơ
// đó (rà soát chuyên sâu 9/2026, phát hiện #3 — giới thiệu ứng viên mở cho mọi người, không cần quyền
// riêng, nên 1 người có internalRecruitmentCreate hoàn toàn có thể tự giới thiệu rồi tự xử lý luôn ứng
// viên của chính mình) — cùng khuôn assertNotSelfDecidingLicense()/assertNotSelfDecidingUniformPeriod().
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module",
// không có ngoại lệ): bỏ hẳn nhánh admin-bypass đã có trước đây, khớp khuôn assertNotSelfDecidingBudgetLine().
function assertNotSelfDecidingRecruitmentReferral(user, referral) {
  if (referral && referral.referrerUsername === user?.username) {
    throw new HttpError(403, 'Bạn không thể tự cập nhật trạng thái ứng viên do chính mình giới thiệu');
  }
}

function setRecruitmentReferralStatus(payload, user, referral) {
  if (!canManageRecruitment(user)) throw new HttpError(403, 'Bạn không có quyền cập nhật trạng thái ứng viên');
  assertNotSelfDecidingRecruitmentReferral(user, referral);
  if (referral.stop) throw new HttpError(409, 'Ứng viên đã yêu cầu dừng sử dụng hồ sơ này, vui lòng bấm Làm Mới');
  const status = payload?.status;
  if (!RECRUITMENT_REFERRAL_STATUSES.has(status)) throw new HttpError(400, 'Trạng thái không hợp lệ');
  referral.status = status;
  referral.statusNote = (payload?.statusNote || '').trim();
  referral.statusBy = user.username;
  referral.statusByName = user.name;
  referral.statusAt = nowVN();
  return referral;
}

// ===================== HỖ TRỢ IT =====================
// Cờ quyền xử lý ticket helpdesk (module con "🎫 Hỗ Trợ Yêu Cầu"). Việc DUYỆT giá (Phê Duyệt Giá) không
// dùng cờ này — đi qua quy trình theo phòng ban ở lib/workflowEngine.js (itPriceDeptWorkflows), giống
// hệt docs/carRegs/officeReqs.
function canManageItSupport(user) {
  return !!(user?.perms?.admin || user?.perms?.itManage);
}

// Cờ quyền "Hỗ trợ giá Bán Buôn/Bán Lẻ" (itPriceSupport, 10/2026 tách khỏi itManage) — áp giá sau khi
// duyệt xong + xác nhận hoàn thành + yêu cầu bổ sung ở sub-module Phê Duyệt Giá. Vẫn để GIỮ NGUYÊN gộp
// chung cho cả Bán Buôn lẫn Bán Lẻ (không tách theo priceType như itPriceProposeCreate/
// itPriceEmergencyRejectApprove) theo đúng yêu cầu người dùng lúc chia nhỏ khối quyền Hỗ Trợ IT.
function canSupportItPrice(user) {
  return !!(user?.perms?.admin || user?.perms?.itPriceSupport);
}

// "Phê Duyệt Giá" — sau khi duyệt xong (status=APPROVED qua workflowEngine), người Hỗ Trợ IT áp giá vào
// hệ thống bán hàng NGOÀI app này rồi xác nhận hoàn thành NGAY TẠI ĐÂY — không phải 1 bước duyệt thêm
// (không đi qua applyWorkflowAction), chỉ đánh dấu đã thực hiện xong.
function hasUnresolvedPriceInfoRequest(item) {
  return (item.infoRequests || []).some(r => !r.response);
}

// "File đã phê duyệt" — DÙNG CHUNG cho cả server (lib/fileAuthz.js giới hạn tải, routes/priceFile.js
// route đánh dấu cột) lẫn nguồn sự thật để client mirror lại (resolveApprovedFileUrlClient() ở
// index.html) — CHỈ 1 nơi viết logic này, không sáng tác lại. MIRROR ĐÚNG fallback đã có sẵn ở client
// (public/index.html, renderItPriceModal() khu vực liệt kê file, dòng tính `approvedFileId`): item.
// approvedFileId được lib/workflowEngine.js chốt ngay lúc duyệt xong bước cuối (mục "Nền tảng đã có")
// — hồ sơ APPROVED nào tạo SAU KHI tính năng đó ra đời luôn có field này. Hồ sơ CŨ đã APPROVED TRƯỚC
// khi có approvedFileId thì không có field này — fallback hợp lý: nếu chưa từng có yêu cầu bổ sung từ
// đội Hỗ Trợ IT (byRole:'it', tức files[] không bị đội IT làm phình thêm SAU KHI duyệt xong) thì coi
// file CUỐI CÙNG lúc đó là file đã duyệt. Hồ sơ CHƯA APPROVED (PENDING/REJECTED/DRAFT) luôn trả null —
// không có file nào "đã duyệt" để tải qua route giới hạn.
function resolveApprovedFileId(item) {
  if (item.approvedFileId) return item.approvedFileId;
  const files = item.files || [];
  if (item.status === 'APPROVED' && !(item.infoRequests || []).some(r => r.byRole === 'it')) {
    return files.length ? files[files.length - 1].id : null;
  }
  return null;
}

function resolveApprovedFileUrl(item) {
  const approvedFileId = resolveApprovedFileId(item);
  if (approvedFileId == null) return null;
  const files = item.files || [];
  const f = files.find(x => x.id === approvedFileId);
  return f ? f.fileUrl : null;
}

// "Tôi đang xử lý" — 1 người trong đội Hỗ Trợ IT nhận việc áp giá cho ĐÚNG đề xuất này, khoá lại để
// CHỈ chính người đó (hoặc admin) mới xác nhận hoàn thành được sau này — tránh 2 người cùng đội tưởng
// nhầm người kia đã áp giá xong (hoặc ngược lại, cùng áp giá trùng lặp) khi có nhiều đề xuất đang chờ
// cùng lúc. Cùng khuôn claimItTicket() ở dưới, nhưng ticket không khoá chặt lại được (ai có itManage
// cũng cập nhật trạng thái được, không riêng người nhận) — ở đây bắt buộc khoá chặt vì hành động sau đó
// (Xác nhận áp giá) ghi nhận là ĐÃ THỰC SỰ áp giá thật vào hệ thống bán hàng ngoài app, không phải chỉ
// cập nhật trạng thái nội bộ.
// Đang có 1 yêu cầu "Từ chối khẩn cấp" chờ xử lý (xem requestItPriceEmergencyReject() bên dưới) — khoá
// mọi thao tác "chốt" IT thực hiện thật (nhận xử lý/xác nhận áp giá) tới khi người có quyền
// itPriceEmergencyRejectApprove quyết định, tránh IT áp giá thật trong lúc đang chờ xét huỷ hồ sơ.
function hasPendingItPriceEmergencyReject(item) {
  return item.emergencyRejectStatus === 'PENDING';
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): bước "IT áp giá" nằm NGOÀI
// applyWorkflowAction() (xem chú thích entry itPriceApprovals ở lib/workflowEngine.js) nên KHÔNG tự động
// được assertNotSelfDecidingWorkflowItem() bảo vệ như bước duyệt theo phòng ban/tier — quyết định giá đã
// được người KHÁC duyệt độc lập, nhưng lượt "tự xác nhận đã áp giá đúng vào hệ thống ngoài app" thì
// không có ai kiểm tra chéo nếu người tạo đề xuất (itPriceProposeCreateWholesale/Retail) cũng có quyền
// itPriceSupport. Chặn
// tường minh ở CẢ 3 hàm dưới đây (nhận xử lý/xác nhận áp giá/yêu cầu bổ sung). ĐỔI QUYẾT ĐỊNH (11/2026,
// theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module", không có ngoại lệ): bỏ
// hẳn nhánh admin-bypass đã có trước đây (trước đây nhất quán với assertNotSelfDecidingWorkflowItem() —
// nay NGƯỢC LẠI, nhất quán với khuôn CHUẨN MỚI chặn CẢ admin).
// itPriceAllowSelfApproveWholesale/Retail (11/2026, theo yêu cầu TRỰC TIẾP của người dùng, sau khi đã
// cảnh báo rõ rủi ro + người dùng xác nhận CHỈ mở cho đúng Phê Duyệt Giá Buôn/Lẻ — KHÔNG mở cho các
// module "rủi ro cao" khác): admin gán quyền này cho đúng người/chức danh cần "vừa đề xuất vừa áp giá"
// (VD chỉ có 1 chuyên viên phụ trách giá) — KHÔNG tự cấp quyền áp giá, canSupportItPrice()/itPriceSupport
// vẫn phải qua trước đó (gọi TRƯỚC hàm này ở claimPriceApply()/applyPriceApproval()/requestPriceInfoFromIt()
// dưới). TÁCH RIÊNG theo item.priceType (ĐỔI QUYẾT ĐỊNH 11/2026: ban đầu gộp chung 1 quyền, người dùng
// yêu cầu tách lại vì Bán Buôn/Bán Lẻ do 2 bộ phận khác nhau thực hiện).
function assertNotSelfHandlingItPriceApply(user, item) {
  const bypassPerm = (item.priceType === 'WHOLESALE') ? 'itPriceAllowSelfApproveWholesale' : 'itPriceAllowSelfApproveRetail';
  if (user?.perms?.[bypassPerm]) return;
  if (item.creator && item.creator === user.username) {
    throw new HttpError(403, 'Bạn không thể tự xử lý bước áp giá cho đề xuất do chính mình tạo');
  }
}
function claimPriceApply(user, item) {
  if (!canSupportItPrice(user)) throw new HttpError(403, 'Bạn không có quyền nhận xử lý áp giá');
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Đề xuất này chưa được phê duyệt xong');
  if (item.applied) throw new HttpError(409, 'Đề xuất này đã được áp giá rồi');
  assertNotSelfHandlingItPriceApply(user, item);
  if (hasPendingItPriceEmergencyReject(item)) throw new HttpError(409, 'Đang có yêu cầu từ chối khẩn cấp chờ xử lý, chưa thể nhận xử lý áp giá');
  if (item.applyClaimedBy) {
    throw new HttpError(409, `Đề xuất này đã có người nhận xử lý (${item.applyClaimedByName || item.applyClaimedBy})`);
  }
  item.applyClaimedBy = user.username;
  item.applyClaimedByName = user.name;
  item.applyClaimedAt = nowVN();
  return item;
}

// Huỷ nhận xử lý — trả đề xuất về hàng đợi chung cho người khác trong đội nhận lại, dùng khi người đã
// nhận không xử lý tiếp được nữa (nghỉ phép, bận việc khác...). Chỉ chính người đã nhận hoặc admin gọi
// được — người khác trong đội không tự ý huỷ giúp người đã nhận.
function releasePriceApplyClaim(user, item) {
  if (!canSupportItPrice(user)) throw new HttpError(403, 'Bạn không có quyền huỷ nhận xử lý áp giá');
  if (!item.applyClaimedBy) throw new HttpError(409, 'Đề xuất này chưa có ai nhận xử lý');
  if (item.applyClaimedBy !== user.username && !user.perms?.admin) {
    throw new HttpError(403, 'Chỉ người đã nhận xử lý (hoặc Quản Trị Viên) mới huỷ được');
  }
  item.applyClaimedBy = null;
  item.applyClaimedByName = null;
  item.applyClaimedAt = null;
  return item;
}

function applyPriceApproval(user, item) {
  if (!canSupportItPrice(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận áp giá');
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Đề xuất này chưa được phê duyệt xong');
  if (item.applied) throw new HttpError(409, 'Đề xuất này đã được áp giá rồi');
  assertNotSelfHandlingItPriceApply(user, item);
  // Bắt buộc phải bấm "Tôi đang xử lý" trước — chặn cả trường hợp chưa ai nhận (tránh xác nhận "tắt")
  // lẫn trường hợp người KHÁC đã nhận (chỉ đúng người đó mới xác nhận hoàn thành được, theo đúng yêu
  // cầu nghiệp vụ: không cho người khác xác nhận hộ việc mình không trực tiếp xử lý). Quản Trị Viên
  // (admin) luôn được bỏ qua cả 2 điều kiện này — cùng quy ước "admin override mọi bước" đã áp dụng
  // xuyên suốt engine duyệt theo phòng ban (xem canApproveStep() ở lib/workflowEngine.js).
  if (!user.perms?.admin) {
    if (!item.applyClaimedBy) {
      throw new HttpError(409, 'Vui lòng bấm "Tôi đang xử lý" trước khi xác nhận đã hoàn thành');
    }
    if (item.applyClaimedBy !== user.username) {
      throw new HttpError(403, `Chỉ ${item.applyClaimedByName || item.applyClaimedBy} (người đã nhận xử lý) mới xác nhận được`);
    }
  }
  if (hasUnresolvedPriceInfoRequest(item)) {
    throw new HttpError(409, 'Đề xuất đang có yêu cầu bổ sung chưa được người đề xuất phản hồi (tải tệp bổ sung), chưa thể xác nhận áp giá');
  }
  if (hasPendingItPriceEmergencyReject(item)) {
    throw new HttpError(409, 'Đang có yêu cầu từ chối khẩn cấp chờ xử lý, chưa thể xác nhận áp giá');
  }
  item.applied = true;
  item.appliedBy = user.username;
  item.appliedByName = user.name;
  item.appliedAt = nowVN();
  return item;
}

// Yêu Cầu Bổ Sung — nhánh của đội Hỗ Trợ IT (SAU khi đã APPROVED, TRƯỚC khi áp giá xong). Dùng CHUNG
// 1 mảng item.infoRequests với nhánh REQUEST_INFO của người duyệt phòng ban trong lúc còn PENDING (xem
// lib/workflowEngine.js) — cùng 1 chỗ kiểm tra "còn yêu cầu bổ sung chưa xử lý" ở cả 2 nhánh.
function requestPriceInfoFromIt(user, item, payload) {
  if (!canSupportItPrice(user)) throw new HttpError(403, 'Bạn không có quyền yêu cầu bổ sung ở đây');
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Đề xuất này chưa được phê duyệt xong');
  if (item.applied) throw new HttpError(409, 'Đề xuất này đã được áp giá rồi, không thể yêu cầu bổ sung thêm');
  assertNotSelfHandlingItPriceApply(user, item);
  if (hasUnresolvedPriceInfoRequest(item)) throw new HttpError(409, 'Đã có 1 yêu cầu bổ sung đang chờ xử lý');
  if (hasPendingItPriceEmergencyReject(item)) throw new HttpError(409, 'Đang có yêu cầu từ chối khẩn cấp chờ xử lý, chưa thể yêu cầu bổ sung');
  const reason = (payload?.reason || '').trim().slice(0, 1000);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập nội dung cần bổ sung');
  item.infoRequests = item.infoRequests || [];
  item.infoRequests.push({
    id: Date.now(), step: null,
    requestedBy: user.username, requestedByName: user.name,
    reason, requestedAt: nowVN(), response: null, respondedAt: null,
    byRole: 'it', // phân biệt với 'approver' (yêu cầu bổ sung từ người duyệt phòng ban, xem workflowEngine.js)
    // reminderSent (mới, rà soát chuyên sâu đợt 4, 9/2026): dùng cho jobs/itApprovalDeadlineReminder.js —
    // xem chú thích escalatedAt ở escalateItTicket().
    reminderSent: false
  });
  return item;
}

// "Từ chối khẩn cấp" — người ĐÃ duyệt bước cuối cùng (item.currentStep khi status đã APPROVED, engine
// không tăng currentStep nữa sau bước cuối, xem applyWorkflowAction() ở lib/workflowEngine.js) đổi ý SAU
// khi đã duyệt, TRƯỚC khi IT thực sự áp giá vào hệ thống bán hàng ngoài app — không tự huỷ trực tiếp
// được nữa (đã duyệt xong, không còn đứng ở vai "người duyệt bước hiện tại" để REJECT bình thường qua
// lib/workflowEngine.js) mà gửi 1 yêu cầu cho người có quyền itPriceEmergencyRejectApprove xét duyệt —
// nếu được đồng ý, hồ sơ chuyển REJECTED giống hệt bị từ chối ở bước duyệt bình thường (đẩy thêm 1 dòng
// history action REJECTED, hiển thị lại đúng chỗ "Đã từ chối bởi" trong renderItPriceModal()).
// 11/2026: đã bỏ `if (user.perms?.admin) return true;` — quyết định của người dùng, admin không còn
// bypass riêng. Admin chỉ gửi được yêu cầu từ chối khẩn cấp nếu THẬT SỰ là người đã ký bước cuối.
function isFinalStepApproverOfItPrice(user, item) {
  if (!user) return false;
  return (item.history || []).some(h =>
    h.step === item.currentStep && h.action === 'APPROVED' && !h.invalidated && h.username === user.username
  );
}

// priceType (RETAIL/WHOLESALE) — tách riêng thành 2 quyền itPriceEmergencyRejectApproveWholesale/
// Retail (10/2026), ai chỉ phụ trách 1 loại thì chỉ xét duyệt được đúng loại đó. (11/2026: đã bỏ
// `if (user.perms?.admin) return true;` — admin cũng phải có đúng quyền itPriceEmergencyRejectApprove*
// mới xét duyệt được, không còn bypass chung.)
function canApproveItPriceEmergencyReject(user, priceType) {
  if (!user) return false;
  return !!(priceType === 'WHOLESALE' ? user.perms?.itPriceEmergencyRejectApproveWholesale : user.perms?.itPriceEmergencyRejectApproveRetail);
}

function requestItPriceEmergencyReject(user, item, payload) {
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Chỉ gửi được yêu cầu từ chối khẩn cấp khi đề xuất đã được phê duyệt xong');
  if (item.applied) throw new HttpError(409, 'Đề xuất này đã được áp giá xong, không thể từ chối khẩn cấp nữa');
  // KHOÁ CỨNG khi IT đang xử lý ("Tôi đang xử lý" đã bấm, applyClaimedBy có giá trị) — ĐẶT TRƯỚC MỌI
  // nhánh khác (độc lập, không nằm sau isFinalStepApproverOfItPrice() bên dưới — kể cả từ 11/2026 hàm đó
  // đã bỏ hẳn bypass admin, chặn này vẫn nên đứng độc lập làm rõ ý đồ) — áp dụng cho TẤT CẢ mọi người, KỂ CẢ
  // ADMIN, không có ngoại lệ nào (yêu cầu nghiệp vụ mục 5 kế hoạch: tránh huỷ hồ sơ giữa lúc IT đang
  // thao tác áp giá thật vào hệ thống bán hàng ngoài app).
  if (item.applyClaimedBy) {
    throw new HttpError(409, 'Không thể từ chối khẩn cấp khi IT đang xử lý áp giá — vui lòng chờ IT huỷ nhận việc hoặc hoàn tất trước.');
  }
  // Cùng lý do applyPriceApproval()/requestPriceInfoFromIt() chặn khi còn yêu cầu bổ sung chưa phản hồi:
  // hồ sơ đang chờ người đề xuất tải tệp bảng giá bổ sung (nội dung giá CHƯA chốt), quyết ngay "từ chối
  // khẩn cấp" lúc này là quyết trên dữ liệu sắp bị thay thế. Phải để người đề xuất phản hồi xong (hoặc
  // đội IT tự đóng yêu cầu bổ sung) rồi mới gửi được yêu cầu từ chối khẩn cấp.
  if (hasUnresolvedPriceInfoRequest(item)) {
    throw new HttpError(409, 'Đề xuất đang có yêu cầu bổ sung chưa được người đề xuất phản hồi (tải tệp bổ sung), chưa thể gửi yêu cầu từ chối khẩn cấp');
  }
  if (!isFinalStepApproverOfItPrice(user, item)) {
    throw new HttpError(403, 'Chỉ người đã duyệt bước cuối cùng mới gửi được yêu cầu từ chối khẩn cấp');
  }
  if (item.emergencyRejectStatus === 'PENDING') throw new HttpError(409, 'Đã có 1 yêu cầu từ chối khẩn cấp đang chờ xử lý');
  const reason = (payload?.reason || '').trim().slice(0, 1000);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối khẩn cấp');
  item.emergencyRejectStatus = 'PENDING';
  item.emergencyRejectReason = reason;
  item.emergencyRejectRequestedBy = user.username;
  item.emergencyRejectRequestedByName = user.name;
  item.emergencyRejectRequestedAt = nowVN();
  item.emergencyRejectDecidedBy = null;
  item.emergencyRejectDecidedByName = null;
  item.emergencyRejectDecidedAt = null;
  item.emergencyRejectDecisionComment = null;
  // reminderSent (mới, rà soát chuyên sâu đợt 4, 9/2026) — xem chú thích escalatedAt ở escalateItTicket().
  item.emergencyRejectReminderSent = false;
  item.history = item.history || [];
  item.history.push({
    step: item.currentStep, approver: user.name, username: user.username,
    action: 'EMERGENCY_REJECT_REQUEST', comment: reason, time: item.emergencyRejectRequestedAt
  });
  return item;
}

// Chặn tự phê duyệt/tự từ chối yêu cầu "từ chối khẩn cấp" do CHÍNH MÌNH gửi (LỖI ĐÃ VÁ, rà soát bảo
// mật chuyên sâu lần 2, mức Trung bình) — requestItPriceEmergencyReject() yêu cầu
// isFinalStepApproverOfItPrice() (người duyệt bước cuối) còn approve/deny yêu cầu
// canApproveItPriceEmergencyReject (itPriceEmergencyRejectApproveWholesale/Retail, KHÔNG còn admin
// bypass từ 11/2026) — 1 người duyệt bước cuối ĐƯỢC GÁN THÊM quyền phê duyệt từ chối khẩn cấp (không
// loại trừ nhau) tự gửi rồi
// tự phê duyệt/từ chối ngay yêu cầu của chính mình, không ai kiểm soát độc lập — cùng khuôn
// assertNotSelfDecidingUniformPeriod()/assertNotSelfDecidingUniformTransfer().
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module",
// không có ngoại lệ): bỏ hẳn nhánh admin-bypass đã có trước đây, khớp khuôn assertNotSelfDecidingBudgetLine().
// itPriceAllowSelfApproveWholesale/Retail — cùng quyền gỡ chặn dùng chung cho cả 3 lớp tự xử lý giá (xem
// chú thích đầy đủ ở assertNotSelfHandlingItPriceApply() ngay phía trên, kể cả lý do TÁCH theo
// item.priceType): người gửi yêu cầu từ chối khẩn cấp VẪN có thể tự phê duyệt/từ chối yêu cầu đó nếu
// được admin gán quyền này (và vẫn phải có itPriceEmergencyRejectApproveWholesale/Retail hợp lệ mới gọi
// được tới đây).
function assertNotSelfDecidingItPriceEmergencyReject(user, item) {
  const bypassPerm = (item?.priceType === 'WHOLESALE') ? 'itPriceAllowSelfApproveWholesale' : 'itPriceAllowSelfApproveRetail';
  if (user?.perms?.[bypassPerm]) return;
  if (item && item.emergencyRejectRequestedBy === user?.username) {
    throw new HttpError(403, 'Bạn không thể tự phê duyệt/từ chối yêu cầu từ chối khẩn cấp do chính mình gửi');
  }
}

function approveItPriceEmergencyReject(user, item) {
  if (!canApproveItPriceEmergencyReject(user, item.priceType)) throw new HttpError(403, 'Bạn không có quyền phê duyệt từ chối khẩn cấp');
  assertNotSelfDecidingItPriceEmergencyReject(user, item);
  if (item.emergencyRejectStatus !== 'PENDING') throw new HttpError(409, 'Không có yêu cầu từ chối khẩn cấp nào đang chờ xử lý');
  item.emergencyRejectStatus = 'APPROVED';
  item.emergencyRejectDecidedBy = user.username;
  item.emergencyRejectDecidedByName = user.name;
  item.emergencyRejectDecidedAt = nowVN();
  item.status = 'REJECTED';
  item.history = item.history || [];
  item.history.push({
    step: item.currentStep, approver: user.name, username: user.username, action: 'REJECTED',
    comment: `Từ chối khẩn cấp (theo yêu cầu của ${item.emergencyRejectRequestedByName}): ${item.emergencyRejectReason}`,
    time: item.emergencyRejectDecidedAt
  });
  return esign.put(item, user, 'Duyệt từ chối khẩn cấp', item.emergencyRejectDecidedAt);
}

function denyItPriceEmergencyReject(user, item, payload) {
  if (!canApproveItPriceEmergencyReject(user, item.priceType)) throw new HttpError(403, 'Bạn không có quyền phê duyệt từ chối khẩn cấp');
  assertNotSelfDecidingItPriceEmergencyReject(user, item);
  if (item.emergencyRejectStatus !== 'PENDING') throw new HttpError(409, 'Không có yêu cầu từ chối khẩn cấp nào đang chờ xử lý');
  const comment = (payload?.comment || '').trim().slice(0, 1000);
  if (!comment) throw new HttpError(400, 'Vui lòng nhập lý do từ chối yêu cầu này');
  item.emergencyRejectStatus = 'DENIED';
  item.emergencyRejectDecidedBy = user.username;
  item.emergencyRejectDecidedByName = user.name;
  item.emergencyRejectDecidedAt = nowVN();
  item.emergencyRejectDecisionComment = comment;
  item.history = item.history || [];
  item.history.push({
    step: item.currentStep, approver: user.name, username: user.username,
    action: 'EMERGENCY_REJECT_DENIED', comment, time: item.emergencyRejectDecidedAt
  });
  return item;
}

// Người đề xuất phản hồi yêu cầu bổ sung (từ CẢ 2 nguồn 'approver'/'it') bằng cách SỬA LẠI TOÀN BỘ
// thông tin đề xuất (11/2026, theo yêu cầu người dùng: "cho phép người tạo phê duyệt có thể bổ sung
// được tất cả thông tin, từ thông tin chọn người phê duyệt, thông tin up file các thứ... cho phép sửa
// lại chỗ phê duyệt giá bán lẻ này và giá bán buôn" — TRƯỚC ĐÂY chỉ cho phép thêm 1 tệp bảng giá mới,
// mọi field khác (mức áp dụng/vùng giá/siêu thị-ngành hàng/ngày áp dụng/Mẫu Giá/lý do/Trường Bổ Sung/
// "Nhóm Phê Duyệt Cuối") đều KHOÁ CỨNG, không sửa lại được dù người duyệt/IT yêu cầu bổ sung đúng những
// thông tin đó). Client (module-itsupport-price.js) giờ gửi lên NGUYÊN payload giống hệt lúc TẠO (xem
// submitItPriceApproval()/submitMhItPriceApproval()), CHỈ THIẾU field không đổi được (priceType — xem
// validateItPriceCoreFields(), lib/createValidation.js) — hàm NÀY dùng CHUNG đúng 1 bộ luật validate
// với nhánh TẠO (LƯU Ý BẢO TRÌ: sửa 1 bên PHẢI sửa cả 2, xem chú thích đầy đủ ở hàm đó).
//
// Tệp bảng giá: payload.file TUỲ CHỌN (requireFile:false, khác nhánh TẠO) — có gửi kèm thì tệp MỚI
// được THÊM VÀO cuối item.files, KHÔNG thay thế/xoá các tệp trước đó (yêu cầu nghiệp vụ: giữ đủ mọi
// phiên bản làm bằng chứng tham chiếu, người duyệt/IT xem lại thấy toàn bộ lịch sử tệp + bảng so sánh
// sai lệch giữa tệp mới nhất và tệp liền trước, dựng ở client từ item.files); không gửi kèm thì giữ
// nguyên tệp cũ (người đề xuất chỉ cần sửa field khác, không cần đổi lại số liệu giá).
function submitPriceSupplementFile(user, item, payload, appData) {
  // appData mặc định {} — route thật (routes/records.js) LUÔN truyền đủ qua getAllAppData(), nhưng 1 số
  // test/call site cũ chỉ cần kiểm logic trạng thái/bảo mật không liên quan tới "Nhóm Phê Duyệt Cuối"/
  // danh mục đối chiếu (nganhHang/priceZones/...) vẫn gọi hàm không kèm appData — tránh crash undefined.
  appData = appData || {};
  if (item.creator !== user.username) throw new HttpError(403, 'Chỉ người đề xuất mới được tải lên tệp bổ sung');
  // Hồ sơ đã bị TỪ CHỐI (kể cả qua "từ chối khẩn cấp" sau khi đã duyệt xong — xem
  // approveItPriceEmergencyReject() ở trên) thì đã đóng vòng đời: yêu cầu bổ sung còn treo lại từ trước
  // KHÔNG còn là việc phải làm nữa. Thiếu kiểm tra này, người đề xuất vẫn đẩy thêm được tệp mới + dòng
  // history SUBMIT_SUPPLEMENT vào 1 hồ sơ đã từ chối (làm nhiễu bằng chứng, và "gỡ" mất dấu hiệu còn
  // yêu cầu bổ sung chưa xử lý). Cùng tinh thần các gate trạng thái ở applyPriceApproval()/
  // requestPriceInfoFromIt().
  if (item.status === 'REJECTED') {
    throw new HttpError(409, 'Đề xuất này đã bị từ chối, không thể tải lên tệp bổ sung nữa');
  }
  const openReq = (item.infoRequests || []).find(r => !r.response);
  if (!openReq) throw new HttpError(409, 'Đề xuất này hiện không có yêu cầu bổ sung nào đang chờ xử lý');

  // priceType KHOÁ CỨNG theo hồ sơ hiện có — KHÔNG cho đổi Bán Lẻ<->Bán Buôn giữa chừng (2 quy trình
  // phê duyệt hoàn toàn khác nhau, đổi priceType giữa chừng là tạo đề xuất khác, không phải "bổ sung
  // thông tin"). Không tin payload.priceType client gửi kèm (nếu có).
  const priceType = item.priceType;
  const fields = validateItPriceCoreFields(payload, appData, priceType, { requireFile: false, fileLabel: 'Tệp bảng giá bổ sung' });
  item.priceTier = fields.priceTier;
  item.wholesaleApplyUnit = fields.wholesaleApplyUnit;
  item.priceZone = fields.priceZone;
  item.extraFiles = fields.extraFiles;
  item.masterListId = fields.masterListId;
  item.masterListName = fields.masterListName;
  item.reason = fields.reason;
  item.storeScope = fields.storeScope;
  item.nganhHang = fields.nganhHang;
  item.effectiveDate = fields.effectiveDate;
  item.expiryMode = fields.expiryMode;
  item.expiryDate = fields.expiryDate;

  // "Trường Bổ Sung" (customData) — cùng modKey IT_PRICE_RETAIL/IT_PRICE_WHOLESALE dùng lúc tạo (xem
  // defaults.js/renderDynamicInputsForModule() ở client). Client gộp sẵn giá trị cũ cho trường kiểu Tải
  // Tệp/Tải Nhiều Tệp không chọn lại (prefillDynamicFieldsData()/collectDynamicFieldsData() không tự
  // gộp — xem onItPriceSupplementSubmit() ở module-itsupport-price.js), validateRequiredCustomData() ở
  // đây chỉ còn việc lọc field lạ + chặn thiếu field bắt buộc, giống hệt nhánh TẠO.
  validateRequiredCustomData(payload.customData, appData?.formTemplates, priceType === 'WHOLESALE' ? 'IT_PRICE_WHOLESALE' : 'IT_PRICE_RETAIL');
  item.customData = payload.customData || {};

  // "Nhóm Phê Duyệt Cuối" — CHÍNH LÀ "thông tin chọn người phê duyệt" người dùng yêu cầu cho sửa lại.
  // Module chưa cấu hình đủ groups+levels (tính năng chưa bật) -> trả null, GIỮ NGUYÊN lựa chọn cũ
  // (không xoá item.extraApprovalLevel/Layers hiện có nếu client không gửi gì — dù thực tế lúc đó
  // cũng không có gì để client gửi, vì mount rỗng).
  const extraApprovalModuleKey = priceType === 'WHOLESALE' ? 'ITPRICE_WHOLESALE' : 'ITPRICE_RETAIL';
  const extraApproval = prepareExtraApprovalSelectionForCreate(extraApprovalModuleKey, payload, appData);
  if (extraApproval) {
    item.extraApprovalLevel = extraApproval.extraApprovalLevel;
    item.extraApprovalLayers = extraApproval.extraApprovalLayers;
  }

  // Tệp bảng giá mới — TUỲ CHỌN (xem chú thích đầu hàm). fields.file chỉ có khi payload.file hợp lệ
  // (đã qua assertUploadedFileUrl()/sanitizePriceFileItems()/sanitizeColumnLabels() ở
  // validateItPriceCoreFields()).
  let responseNote = 'Đã sửa lại thông tin đề xuất theo yêu cầu bổ sung';
  if (fields.file) {
    const newFile = {
      id: Date.now(), ...fields.file,
      uploadedBy: user.username, uploadedByName: user.name, uploadedAt: nowVN()
    };
    item.files = item.files || [];
    item.files.push(newFile);
    responseNote = `Đã sửa lại thông tin đề xuất + tải lên tệp bổ sung: ${newFile.fileName}`;
  }

  openReq.response = responseNote;
  openReq.respondedAt = nowVN();
  item.history = item.history || [];
  item.history.push({
    step: item.currentStep, approver: user.name, username: user.username,
    action: 'SUBMIT_SUPPLEMENT', comment: openReq.response, time: openReq.respondedAt
  });
  // LỖI ĐÃ VÁ (rà soát chuyên sâu Hỗ Trợ IT, 9/2026): yêu cầu bổ sung giữa chừng (byRole:'approver', xem
  // nhánh REQUEST_INFO ở lib/workflowEngine.js) chỉ đính kèm thêm tệp mà KHÔNG đối chiếu lại với các bước
  // ĐÃ DUYỆT TRƯỚC bước hiện tại — nếu tệp bổ sung thực sự thay đổi số liệu giá, các approver bước TRƯỚC
  // vẫn coi như đã duyệt xong dựa trên tệp CŨ, không ai xét lại dựa trên tệp bảng giá MỚI. Cùng cách
  // REQUEST_CHANGES đã xử lý (đánh dấu invalidated=true), khác ở chỗ itPriceApprovals KHÔNG dùng
  // supportsRequestChanges (đưa về NHÁP) mà giữ nguyên PENDING + reset về Bước 1 để duyệt lại ngay — đúng
  // khuôn RESOLVE_FILE_PROPOSAL nhánh "Đồng ý" của Văn Bản Trình (submissions) đã áp dụng cho đúng tình
  // huống người trình tự xác nhận nội dung thay thế, không cần qua NHÁP.
  //
  // LỖI ĐÃ VÁ #2 (phản hồi người dùng, 11/2026, kèm ảnh chụp production — ticket ITPG-BL-023): nhánh
  // byRole:'it' (yêu cầu bổ sung từ đội Hỗ Trợ IT, SAU khi đã APPROVED, xem requestPriceInfoFromIt() ở
  // trên) TRƯỚC ĐÂY cố tình KHÔNG áp cùng cơ chế invalidate/reset này — comment cũ coi đây "chỉ là chỉnh
  // sửa/hoàn thiện tệp trước khi áp giá, không phải duyệt lại". Nhưng thực tế tệp bổ sung này hoàn toàn
  // có thể thay đổi số liệu giá (đúng tệp .xlsx, có thể sai khác hoàn toàn so với tệp đã duyệt — xem bảng
  // "So Sánh Thay Đổi" ở UI tự dựng cho đúng tình huống này), và sau khi item.infoRequests đánh dấu đã
  // phản hồi (openReq.response), applyPriceApproval() hết chặn (hasUnresolvedPriceInfoRequest() trả
  // false) — đội Hỗ Trợ IT áp giá NGAY bằng tệp MỚI này vào hệ thống bán hàng mà KHÔNG CÓ AI (kể cả
  // người đã duyệt giá ban đầu) xét lại số liệu mới. Nay xử lý ĐỐI XỨNG với nhánh 'approver': tệp bổ
  // sung đáp ứng yêu cầu của Hỗ Trợ IT cũng đưa hồ sơ về lại PENDING + Bước 1, Hỗ Trợ IT phải CHỜ hồ sơ
  // được duyệt lại từ đầu mới áp giá tiếp được (applyPriceApproval() tự chặn vì status không còn
  // APPROVED) — đồng thời dọn applyClaimedBy/approvedFileId (không còn ý nghĩa khi hồ sơ quay lại PENDING,
  // tránh hiện nhầm "File Đã Được Phê Duyệt"/khoá nhận xử lý cho vòng duyệt MỚI).
  const isApproverRestart = openReq.byRole === 'approver' && item.status === 'PENDING';
  const isItRestart = openReq.byRole === 'it' && item.status === 'APPROVED';
  if (isApproverRestart || isItRestart) {
    const hadPriorApproved = item.history.some(h => h.action === 'APPROVED' && !h.invalidated);
    if (hadPriorApproved) {
      item.history.forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
      item.currentStep = 1;
      if (isItRestart) {
        item.status = 'PENDING';
        item.approvedFileId = null;
        item.applyClaimedBy = null;
        item.applyClaimedByName = null;
        item.applyClaimedAt = null;
      }
      item.history.push({
        step: 1, approver: user.name, username: user.username, action: 'SUPPLEMENT_RESTART',
        comment: isItRestart
          ? 'Tệp bảng giá bổ sung theo yêu cầu của Hỗ Trợ IT có thể làm thay đổi nội dung — đề xuất chuyển lại về Chờ Phê Duyệt, quy trình duyệt lại từ Bước 1 trước khi Hỗ Trợ IT được áp giá tiếp.'
          : 'Tệp bảng giá bổ sung có thể làm thay đổi nội dung — các bước đã duyệt trước đó không còn hiệu lực, quy trình duyệt lại từ Bước 1.',
        time: nowVN()
      });
    }
  }
  return item;
}

// "Hỗ Trợ Yêu Cầu" — ticket helpdesk IT nội bộ, ai cũng tạo được (xem itSupportTickets ở
// lib/createValidation.js), chỉ người có itManage/admin mới xử lý được. State machine đơn giản:
// TODO -> DOING (khi có người nhận, xem claimItTicket()) -> DONE, hoặc CANCELLED bất kỳ lúc nào trước
// khi DONE (xem IT_TICKET_UPDATE_TARGET_STATUSES ở updateItTicketStatus() bên dưới).

function claimItTicket(user, ticket) {
  if (!canManageItSupport(user)) throw new HttpError(403, 'Bạn không có quyền nhận xử lý yêu cầu hỗ trợ IT');
  if (ticket.status !== 'TODO') throw new HttpError(409, 'Yêu cầu này đã có người nhận xử lý hoặc đã đóng');
  // Lần sửa lỗi 2 (phản hồi người dùng — "trước khi nhận việc không có cách nào gửi phê duyệt trước"):
  // nếu đã có 1 yêu cầu phê duyệt được gửi TRƯỚC KHI nhận việc (xem escalateItTicket() bên dưới, giờ cho
  // gửi cả lúc còn TODO) mà đang PENDING/REJECTED, chặn nhận việc cho tới khi được duyệt/gửi lại thành
  // công — đúng nghiệp vụ "xin phê duyệt trước khi bắt đầu xử lý", mirror ĐÚNG chặn đã có ở
  // updateItTicketStatus() cho bước cập nhật tiến độ.
  if (ticket.approvalStatus === 'PENDING' || ticket.approvalStatus === 'REJECTED') {
    throw new HttpError(409, 'Đang chờ hoặc chưa được phê duyệt — gửi lại yêu cầu phê duyệt hoặc chờ phê duyệt xong trước khi nhận việc');
  }
  ticket.assignee = user.username;
  ticket.assigneeName = user.name;
  ticket.status = 'DOING';
  return ticket;
}

// Chỉ 2 trạng thái ĐÍCH hợp lệ qua route cập nhật tiến độ này — KHÔNG dùng nguyên IT_TICKET_STATUSES
// (4 giá trị) như trước: 'TODO'/'DOING' KHÔNG phải đích hợp lệ ở đây (TODO->DOING đã có claimItTicket()
// riêng; DOING->DOING vô nghĩa). Rà soát bảo mật trước golive (9/2026, mức Thấp) phát hiện: trước đây
// gọi trực tiếp API với status:'TODO' (giao diện chưa từng cho chọn, chỉ 1 request tự soạn mới làm
// được) đưa được 1 ticket đang DOING NGƯỢC về TODO mà KHÔNG xoá ticket.assignee/assigneeName — hồ sơ
// coi như "chưa ai nhận" (đúng điều kiện claimItTicket() yêu cầu) trong khi vẫn còn nguyên tên người cũ,
// khiến 1 người KHÁC nhận tiếp được, để lại 2 người cùng tưởng mình đang phụ trách 1 ticket.
const IT_TICKET_UPDATE_TARGET_STATUSES = new Set(['DONE', 'CANCELLED']);

function updateItTicketStatus(user, ticket, payload) {
  if (!canManageItSupport(user)) throw new HttpError(403, 'Bạn không có quyền cập nhật yêu cầu hỗ trợ IT');
  const status = payload?.status;
  if (!IT_TICKET_UPDATE_TARGET_STATUSES.has(status)) throw new HttpError(400, 'Trạng thái không hợp lệ');
  if (ticket.status === 'DONE' || ticket.status === 'CANCELLED') {
    throw new HttpError(409, 'Yêu cầu này đã kết thúc, không thể cập nhật thêm');
  }
  // Đang chờ phê duyệt HOẶC vừa bị từ chối -> chưa cho đóng yêu cầu qua đây (đúng yêu cầu nghiệp vụ:
  // "sau khi nhận phê duyệt thì IT mới tiếp tục xử lý") — vẫn có thể huỷ hẳn yêu cầu qua cancelItTicket()
  // riêng (không đi qua route này), hoặc gửi lại yêu cầu phê duyệt qua escalateItTicket().
  if (ticket.approvalStatus === 'PENDING' || ticket.approvalStatus === 'REJECTED') {
    throw new HttpError(409, 'Đang chờ hoặc chưa được phê duyệt — gửi lại yêu cầu phê duyệt hoặc hủy yêu cầu này trước khi cập nhật tiến độ');
  }
  ticket.status = status;
  if (payload?.resolutionNote != null) ticket.resolutionNote = String(payload.resolutionNote).trim().slice(0, 2000);
  return ticket;
}

// Cho phép chính người tạo bình luận thêm vào ticket của mình (vd bổ sung thông tin) chứ không chỉ
// riêng đội IT — giống cơ chế bình luận Góc chia sẻ, nhưng phạm vi hẹp: chỉ tác giả + đội IT + người
// được chỉ định phê duyệt (đúng ticket đó, xem escalateItTicket() bên dưới).
function addItTicketComment(user, ticket, payload) {
  const content = (payload?.content || '').trim().slice(0, 2000);
  if (!content) throw new HttpError(400, 'Vui lòng nhập nội dung bình luận');
  if (!canManageItSupport(user) && ticket.creator !== user.username && ticket.approvalApprover !== user.username) {
    throw new HttpError(403, 'Bạn không có quyền bình luận ở yêu cầu này');
  }
  ticket.comments = ticket.comments || [];
  ticket.comments.push({ id: Date.now(), username: user.username, name: user.name, content, time: nowVN() });
  return ticket;
}

// Leo thang phê duyệt (tuỳ chọn) — đội Hỗ Trợ IT có thể chủ động xin ý kiến/phê duyệt của 1 người có
// trách nhiệm CỤ THỂ (không nhất thiết thuộc đội IT, vd trưởng phòng liên quan) TRƯỚC KHI tiếp tục xử lý
// — người được hỏi chỉ xem/duyệt được ĐÚNG ticket đó (canViewItSupportTicket ở lib/recordViewScope.js),
// không mở cả danh sách. approvalStatus tách biệt hoàn toàn khỏi status (TODO/DOING/DONE/CANCELLED):
// PENDING/REJECTED chặn updateItTicketStatus()/claimItTicket() ở trên cho tới khi được duyệt.
// Lần sửa lỗi 2 (phản hồi người dùng — "trước khi tôi nhận việc tôi không có thông tin để chuyển cho
// người phê duyệt thực hiện phê duyệt trước khi tôi làm tiếp"): TRƯỚC ĐÂY chỉ gửi được yêu cầu phê duyệt
// SAU KHI đã claim (status DOING) — đúng như người dùng phản ánh, sai với nghiệp vụ thật ("xin phê duyệt
// TRƯỚC khi bắt đầu xử lý", không phải sau). Nới điều kiện: cho gửi phê duyệt NGAY khi ticket còn TODO
// (chưa ai nhận) hoặc đã DOING (đã nhận, giữ nguyên hành vi cũ) — chỉ chặn khi ticket đã kết thúc
// (DONE/CANCELLED, không còn ý nghĩa xin phê duyệt tiếp tục xử lý gì nữa).
function escalateItTicket(user, ticket, payload, usersList) {
  if (!canManageItSupport(user)) throw new HttpError(403, 'Bạn không có quyền gửi yêu cầu phê duyệt ở đây');
  if (ticket.status !== 'TODO' && ticket.status !== 'DOING') throw new HttpError(409, 'Yêu cầu này đã kết thúc, không thể gửi yêu cầu phê duyệt');
  if (ticket.approvalStatus === 'PENDING') throw new HttpError(409, 'Đã có 1 yêu cầu phê duyệt đang chờ xử lý');
  const reason = (payload?.reason || '').trim().slice(0, 1000);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do cần phê duyệt');
  const approverUsername = payload?.approverUsername;
  const approver = (usersList || []).find(u => u.username === approverUsername && u.active !== false);
  if (!approver) throw new HttpError(400, 'Không tìm thấy người được chọn phê duyệt (hoặc tài khoản đã bị khoá)');
  if (approver.username === user.username) throw new HttpError(400, 'Không thể tự chọn chính mình làm người phê duyệt');
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): chỉ chặn approver === NGƯỜI ĐANG GỬI yêu cầu
  // (đúng người xử lý ticket), KHÔNG chặn approver === ticket.creator (người TẠO ticket, thường KHÁC
  // người xử lý) — vô hiệu hoá đúng mục đích "xin ý kiến người có trách nhiệm CỤ THỂ trước khi tiếp tục
  // xử lý": nếu chọn nhầm/cố ý chọn đúng người tạo, người tạo tự duyệt/từ chối yêu cầu của chính mình
  // (approveItTicketEscalation()/denyItTicketEscalation() bên dưới chỉ kiểm approvalApprover===user, không
  // loại trừ creator).
  if (approver.username === ticket.creator) throw new HttpError(400, 'Không thể chọn người tạo yêu cầu này làm người phê duyệt');
  ticket.approvalStatus = 'PENDING';
  ticket.approvalApprover = approver.username;
  ticket.approvalApproverName = approver.name;
  ticket.approvalReason = reason;
  ticket.approvalComment = '';
  // escalatedBy/escalatedByName (re-audit lần 5, mức Trung Bình — "leo thang ticket IT"): trước đây
  // KHÔNG lưu lại AI đã gửi yêu cầu leo thang này — approveItTicketEscalation()/denyItTicketEscalation()
  // bên dưới chỉ kiểm approvalApprover===user HOẶC user.perms?.admin, không có cách nào loại trừ ĐÚNG
  // người vừa gửi yêu cầu. 1 tài khoản admin (canManageItSupport() luôn đúng cho admin) có thể tự gửi
  // yêu cầu leo thang tới 1 người khác (approver X) RỒI LẬP TỨC tự duyệt/từ chối chính yêu cầu đó bằng
  // nhánh admin-bypass — vô hiệu hoá hoàn toàn mục đích "xin ý kiến người có trách nhiệm CỤ THỂ trước
  // khi tiếp tục xử lý" (xem chú thích đầu hàm này). Lưu lại để assertNotSelfDecidingXxx() ngay dưới
  // chặn đúng trường hợp này.
  ticket.escalatedBy = user.username;
  ticket.escalatedByName = user.name;
  // escalatedAt (mới, rà soát chuyên sâu đợt 4, 9/2026): mốc thời gian gửi yêu cầu — dùng cho
  // jobs/itApprovalDeadlineReminder.js tính "đã treo bao lâu" để chủ động nhắc người phê duyệt, thay vì
  // chỉ hiện badge chờ trên giao diện như trước (không job nào nhắc chủ động).
  ticket.escalatedAt = nowVN();
  ticket.approvalReminderSent = false;
  delete ticket.infoRequests; // câu hỏi bổ sung thuộc lần gửi trước
  ticket.comments = ticket.comments || [];
  ticket.comments.push({ id: Date.now(), username: user.username, name: user.name, content: `🔔 Đã gửi yêu cầu phê duyệt tới ${approver.name}: ${reason}`, time: nowVN() });
  return ticket;
}

// Quản Trị Viên luôn duyệt/từ chối thay được — cùng quy ước "admin override mọi bước duyệt" áp dụng
// xuyên suốt hệ thống (canApproveStep() ở lib/workflowEngine.js: `if (user.perms?.admin) return true;`,
// applyPriceApproval()/releasePriceApplyClaim() ở trên). Không có lối thoát này, 1 ticket leo thang cho
// người sau đó nghỉ việc/bị khoá tài khoản sẽ kẹt vĩnh viễn ở approvalStatus='PENDING' (updateItTicketStatus()
// chặn mọi chuyển trạng thái khi còn PENDING) mà không ai gỡ được.
// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình — "leo thang ticket IT"): nhánh admin-bypass TRƯỚC ĐÂY ở
// approve/denyItTicketEscalation() cố ý cho "gỡ kẹt hộ" (admin KHÁC người đã gửi yêu cầu can thiệp khi
// approver gốc không xử lý được) — nhưng KHÔNG loại trừ chính người VỪA GỬI yêu cầu leo thang
// (escalateItTicket()) tự duyệt/từ chối lại yêu cầu của chính mình bằng admin-bypass đó. Thêm
// assertNotSelfDecidingXxx() ngay dưới — cùng khuôn các chặn tự duyệt khác trong file này.
// 11/2026: chính nhánh admin-bypass đó đã bị BỎ HOÀN TOÀN (quyết định của người dùng, không có ngoại
// lệ cho cờ admin nữa) — admin chỉ duyệt/từ chối được nếu THẬT SỰ là ticket.approvalApprover; "gỡ kẹt
// hộ" khi approver gốc không xử lý được thì sửa approvalApprover của ticket (hoặc leo thang lại cho
// người khác) thay vì dùng cờ admin.
// Đổi người duyệt khi đang chờ (v33.45): người được chọn nghỉ, vắng hoặc chọn nhầm. Lý do xin duyệt giữ nguyên.
function changeItTicketApprover(user, ticket, payload, usersList) {
  if (!canManageItSupport(user)) throw new HttpError(403, 'Bạn không có quyền đổi người duyệt ở đây');
  if (ticket.approvalStatus !== 'PENDING' || !['TODO', 'DOING'].includes(ticket.status)) throw new HttpError(409, 'Yêu cầu này không còn chờ phê duyệt');
  if (ticket.approvalApprover === user.username) throw new HttpError(403, 'Bạn đang là người duyệt nên không tự chuyển cho người khác được. Vui lòng Duyệt, Từ Chối hoặc Yêu Cầu Bổ Sung.');
  const approver = findActiveUser(usersList, payload?.approverUsername);
  if (!approver) throw new HttpError(400, 'Không tìm thấy người được chọn phê duyệt (hoặc tài khoản đã bị khoá)');
  if (approver.username === ticket.approvalApprover) throw new HttpError(400, 'Người này đang là người duyệt rồi');
  if ([user.username, ticket.creator, ticket.escalatedBy].includes(approver.username)) throw new HttpError(400, 'Người duyệt không được là người gửi xin duyệt hoặc người tạo yêu cầu');
  const oldName = ticket.approvalApproverName || ticket.approvalApprover;
  ticket.approvalApprover = approver.username; ticket.approvalApproverName = approver.name;
  ticket.escalatedAt = nowVN(); ticket.approvalReminderSent = false; delete ticket.infoRequests;
  ticket.comments = ticket.comments || [];
  ticket.comments.push({ id: Date.now(), username: user.username, name: user.name, content: `🔁 Đổi người duyệt từ ${oldName} sang ${approver.name}`, time: nowVN() });
  return ticket;
}
function assertCanDecideItTicketEscalation(user, ticket) {
  if (ticket.approvalApprover !== user.username) throw new HttpError(403, 'Bạn không phải người được yêu cầu phê duyệt ở đây');
  assertNotSelfDecidingItTicketEscalation(user, ticket);
}

function assertNotSelfDecidingItTicketEscalation(user, ticket) {
  if (ticket.escalatedBy === user.username) {
    throw new HttpError(403, 'Bạn không thể tự duyệt/từ chối yêu cầu phê duyệt do chính mình gửi');
  }
}
function approveItTicketEscalation(user, ticket) {
  if (ticket.approvalApprover !== user.username) throw new HttpError(403, 'Bạn không phải người được yêu cầu phê duyệt ở đây');
  assertNotSelfDecidingItTicketEscalation(user, ticket);
  if (ticket.approvalStatus !== 'PENDING') throw new HttpError(409, 'Yêu cầu phê duyệt này không còn ở trạng thái chờ xử lý');
  ticket.approvalStatus = 'APPROVED';
  ticket.approvalComment = '';
  ticket.comments = ticket.comments || [];
  ticket.comments.push({ id: Date.now(), username: user.username, name: user.name, content: '✅ Đã duyệt yêu cầu phê duyệt', time: nowVN() });
  return esign.put(ticket, user, 'Duyệt yêu cầu hỗ trợ IT', ticket.comments.at(-1).time);
}

function denyItTicketEscalation(user, ticket, payload) {
  if (ticket.approvalApprover !== user.username) throw new HttpError(403, 'Bạn không phải người được yêu cầu phê duyệt ở đây');
  assertNotSelfDecidingItTicketEscalation(user, ticket);
  if (ticket.approvalStatus !== 'PENDING') throw new HttpError(409, 'Yêu cầu phê duyệt này không còn ở trạng thái chờ xử lý');
  const comment = (payload?.comment || '').trim().slice(0, 1000);
  if (!comment) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  ticket.approvalStatus = 'REJECTED';
  ticket.approvalComment = comment;
  ticket.comments = ticket.comments || [];
  ticket.comments.push({ id: Date.now(), username: user.username, name: user.name, content: `❌ Đã từ chối yêu cầu phê duyệt: ${comment}`, time: nowVN() });
  return ticket;
}

function cancelItTicket(user, ticket) {
  if (!canManageItSupport(user) && ticket.creator !== user.username) {
    throw new HttpError(403, 'Bạn không có quyền hủy yêu cầu này');
  }
  if (ticket.status === 'DONE' || ticket.status === 'CANCELLED') {
    throw new HttpError(409, 'Yêu cầu này đã kết thúc, không thể hủy');
  }
  ticket.status = 'CANCELLED';
  return ticket;
}

// ===================== NHÂN SỰ ("HCRC Đồng Hành" — hỏi & đáp) =====================
// MỞ RỘNG "admin KHÔNG bypass" ra TOÀN BỘ nhóm menu Nhân Sự (11/2026, theo yêu cầu người dùng — trước
// đó Hồ Sơ Nhân Sự/Hợp Đồng Lao Động/Lương đã là 3 NGOẠI LỆ CÓ CHỦ ĐÍCH, xem lib/employeeProfile.js:709-715
// /lib/laborContract.js::canManageContracts()/lib/payroll.js::canManagePayroll()). Nay thêm ĐỦ các cờ còn
// lại của nhóm Nhân Sự vào cùng danh sách ngoại lệ: nhanSuManage, orgChartManage, kpiFlowConfigManage,
// hrOnboardingManage, hrOffboardingManage, hrTaskTemplateManage, hrProcessManage, hrViewAll — admin KHÔNG
// còn tự động có quyền chỉ vì có cờ `admin`, phải được cấp RIÊNG từng quyền như tài khoản thường. Mọi hàm
// liên quan (đọc/ghi/điều hướng menu) phải sửa ĐỒNG BỘ, không để sót nav-gate bypass trong khi hàm ghi/đọc
// bên dưới đã chặn — tránh trạng thái "nút vẫn hiện nhưng bấm vào bị từ chối" (xem routes/orgChart.js,
// public/js/core.js, public/js/module-hrlifecycle.js, public/js/module-orgchart.js — cùng đợt sửa này).
//
// nhanSuManage là quyền PHẲNG DUY NHẤT của module Nhân Sự — vừa là quyền VÀO module, vừa là quyền TRẢ
// LỜI mọi câu hỏi HCRC Đồng Hành (chưa tách theo tab con vì module hiện chỉ có đúng 1 tab "Quản Lý &
// Phản Hồi Ý Kiến"). Cùng hình dạng canManageItSupport() ở trên — KHÁC Đồng Phục/Ngân Sách (3 quyền
// phẳng tạo/duyệt/tổng hợp tách biệt).
function canManageHrFeedback(user) {
  return !!(user?.perms?.nhanSuManage);
}

// Nhân Sự trả lời 1 câu hỏi — mô hình 1 hỏi – 1 đáp, kết thúc: PENDING -> ANSWERED, KHÔNG trao đổi qua
// lại nhiều lượt (trả lời rồi thì không sửa/trả lời lại qua route này nữa). employeeUnread bật lên ở
// ĐÂY là nơi DUY NHẤT — khái niệm cờ "chưa đọc" BỀN VỮNG đầu tiên của hệ thống (mọi badge khác đều
// chiếu trực tiếp từ trạng thái hiện tại của bản ghi, không có bit đã-đọc/chưa-đọc lưu riêng), cần
// thiết vì người dùng đã chốt KHÔNG gửi email khi Nhân Sự phản hồi — chỉ còn badge/inbox trong app
// báo cho nhân viên biết câu hỏi của họ đã có trả lời.
function respondToHrFeedback(user, item, payload) {
  if (!canManageHrFeedback(user)) throw new HttpError(403, 'Bạn không có quyền phản hồi ý kiến ở đây');
  // LỖI ĐÃ VÁ (re-audit lần 6, mức Trung bình — "respondToHrFeedback thiếu chặn tự trả lời"): nhanSuManage
  // là quyền PHẲNG DUY NHẤT của module (vừa là quyền VÀO module, vừa là quyền TRẢ LỜI mọi câu hỏi — xem
  // canManageHrFeedback() ở trên), nên 1 tài khoản có nhanSuManage hoàn toàn có thể TỰ GỬI câu hỏi (ai
  // cũng gửi được, "MỞ CHO TOÀN BỘ NHÂN VIÊN") rồi TỰ TRẢ LỜI/đóng câu hỏi của chính mình bằng chính tài
  // khoản đó — vi phạm chính sách "chặn tự duyệt/tự xử lý TẤT CẢ module" (quyết định 11/2026, đã áp dụng
  // đồng loạt cho các hàm assertNotSelfDecidingXxx() khác trong file này). Không có ngoại lệ admin, đúng
  // khuôn assertNotSelfDecidingItTicketEscalation() ở trên.
  if (item.creator === user.username) {
    throw new HttpError(403, 'Bạn không thể tự trả lời câu hỏi do chính mình gửi');
  }
  if (item.status === 'ANSWERED') throw new HttpError(409, 'Câu hỏi này đã được phản hồi');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): thêm withdrawHrFeedback() (WITHDRAWN, xem dưới) mà
  // guard cũ chỉ chặn đúng ANSWERED — Nhân Sự vẫn trả lời được 1 câu hỏi người gửi ĐÃ TỰ RÚT LẠI, tạo
  // phản hồi cho 1 yêu cầu không còn tồn tại theo ý người hỏi.
  if (item.status === 'WITHDRAWN') throw new HttpError(409, 'Câu hỏi này đã bị người gửi rút lại');
  const response = (payload?.response || '').trim();
  if (!response) throw new HttpError(400, 'Vui lòng nhập nội dung phản hồi');
  item.response = response.slice(0, 5000);
  item.respondedBy = user.username;
  item.respondedByName = user.name;
  item.respondedAt = nowVN();
  item.status = 'ANSWERED';
  item.employeeUnread = true;
  return item;
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây câu hỏi gửi nhầm/muốn rút lại khi CÒN ĐANG
// PENDING (Nhân Sự chưa trả lời) không có cách nào tự rút — chỉ Admin xoá được (deleteAdminOnly, xoá
// HẲN không giữ dấu vết), trong khi người hỏi chỉ muốn rút lại câu hỏi của CHÍNH MÌNH, không cần Admin
// can thiệp. Mirror khuôn "Hủy khi PENDING" đã dùng cho officeReqs/carRegs/vppRegistrations/licenses —
// chuyển WITHDRAWN (giữ lịch sử), KHÔNG xoá bản ghi.
function canWithdrawHrFeedback(user, item) {
  return !!(item && item.creator === user.username);
}

function withdrawHrFeedback(user, item) {
  if (!canWithdrawHrFeedback(user, item)) {
    throw new HttpError(403, 'Bạn chỉ có thể rút lại câu hỏi của chính mình');
  }
  if (item.status !== 'PENDING') {
    throw new HttpError(409, 'Chỉ rút lại được câu hỏi đang chờ phản hồi — có thể Nhân Sự đã trả lời');
  }
  item.status = 'WITHDRAWN';
  item.withdrawnAt = nowVN();
  return item;
}

// Nhân viên mở xem phản hồi -> tắt cờ chưa đọc (badge về 0). Cho phép CẢ Nhân Sự gọi (mở xem trong màn
// Quản Lý & Phản Hồi cũng coi là đã xử lý xong) — không có tác dụng phụ nào ngoài việc tắt 1 cờ hiển
// thị, nên không cần chặt chẽ hơn. Không đổi status/response, không ghi nhật ký gì thêm.
function markHrFeedbackRead(user, item) {
  if (item.creator !== user.username && !canManageHrFeedback(user)) {
    throw new HttpError(403, 'Bạn không có quyền xem câu hỏi này');
  }
  item.employeeUnread = false;
  return item;
}

// ===================== NHÂN SỰ > Onboarding / Offboarding (v2 — checklist theo giai đoạn) =====================
// Xem chú thích thiết kế đầy đủ ở lib/createValidation.js (hrProcesses.extraValidate) — đây là các hành
// động vận hành SAU khi 1 quy trình đã được tạo (tasks[] đã sinh sẵn từ DB.hrTaskTemplates).
//
// "Department" của từng task (HR/IT/ADMIN/FINANCE/MANAGER) là nhãn TRÁCH NHIỆM cố định, KHÔNG phải
// phòng ban thật — canActOnHrTask() dưới đây là điểm tra cứu DUY NHẤT "ai được thao tác task này":
// - Task đã GIAO RIÊNG (assignedToUsername khác null) -> CHỈ đúng người đó (hoặc hrProcessManage/admin).
// - HR/ADMIN (chưa giao riêng) -> hrOnboardingManage (nếu ONBOARDING) / hrOffboardingManage (nếu
//   OFFBOARDING) — ADMIN dùng chung quyền với HR vì hệ thống này không có 1 quyền "hành chính" tổng quát
//   riêng biệt để tách 2 nhãn này.
// - IT (chưa giao riêng) -> itManage (Hỗ Trợ IT quản lý mọi tài khoản/thiết bị, đúng đối tượng chịu
//   trách nhiệm nhãn IT trong checklist).
// - FINANCE (chưa giao riêng) -> paymentManage (đúng quyền đã dùng cho toàn bộ luồng Thanh Toán).
// - MANAGER (chưa giao riêng) -> đúng username đã chọn làm "Quản lý trực tiếp" (directManagerUsername)
//   lúc tạo quy trình — nếu không chọn ai, chỉ hrOnboardingManage/hrOffboardingManage/hrProcessManage/
//   admin thao tác được (không để task MANAGER kẹt vĩnh viễn không ai làm được).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): hrViewAll TRƯỚC ĐÂY bypass CẢ 2 hàm dưới
// đây (canActOnHrTask()/canManageHrProcess()) y hệt admin, dù nhãn UI ("👁️ Xem Toàn Bộ Quy Trình
// Onboarding/Offboarding") chỉ nói "xem" — 1 tài khoản chỉ được cấp quyền XEM (VD để theo dõi tiến độ)
// vẫn hoàn thành/bỏ qua được MỌI task của MỌI quy trình, kể cả task quyết định thử việc -> chấm dứt/ký
// chính thức hợp đồng của người khác. Tách quyền GHI ra hrProcessManage RIÊNG (mới, đúng chức năng cũ của
// hrViewAll) — hrViewAll giờ CHỈ còn tác dụng ở lib/recordViewScope.js (quyết định "thấy quy trình nào
// trong danh sách"), không còn tự động cho thao tác gì. Tài khoản đang có hrViewAll giữ nguyên khả năng
// XEM (đúng nhãn cũ) nhưng KHÔNG còn tự động ghi được nữa — admin cấp thêm hrProcessManage riêng nếu thật
// sự cần 1 tài khoản cụ thể vẫn thao tác được thay Nhân Sự (cố ý KHÔNG tự migrate cấp hrProcessManage cho
// user đang có hrViewAll — an toàn hơn theo đúng nhãn "chỉ xem" hiện tại).
function canActOnHrTask(user, item, task) {
  if (!user || !task) return false;
  // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "hrProcesses OFFBOARDING: tự tạo + tự xử lý quy trình nghỉ
  // việc của chính mình"): item.employeeUsername (CHỈ có ở OFFBOARDING, luôn null ở ONBOARDING — xem
  // lib/createValidation.js) là chính người đang bị xử lý nghỉ việc. Chặn TUYỆT ĐỐI, kể cả
  // hrProcessManage/admin (đúng quyết định 11/2026 "chặn tự duyệt ở TẤT CẢ module, không ngoại lệ") —
  // không ai được tự hoàn thành/bỏ qua task trong chính quy trình nghỉ việc của mình.
  if (item?.processType === 'OFFBOARDING' && item.employeeUsername && item.employeeUsername === user.username) return false;
  // hrProcessManage KHÔNG còn admin bypass (11/2026, cùng đợt mở rộng "Nhân Sự" — xem chú thích
  // canManageHrFeedback() ở trên).
  // ĐỔI (11/2026, theo yêu cầu người dùng "tách Onboarding/Offboarding thành 2 nhóm quyền riêng vì
  // người dùng khác nhau là bộ phận Tuyển Dụng và bộ phận Nhân Sự"): hrProcessManage (gộp CẢ 2 loại,
  // bypass BẤT KỲ task nào bất kể assignedToUsername/department) đã XOÁ HẲN khỏi hệ thống — thay bằng
  // hrOnboardingProcessManage/hrOffboardingProcessManage TÁCH RIÊNG theo đúng item.processType. Ai đang
  // có hrProcessManage được migrateLegacyPerms() (core.js) tự động quy đổi sang có CẢ 2 quyền mới.
  if (item?.processType === 'ONBOARDING' ? user.perms?.hrOnboardingProcessManage : user.perms?.hrOffboardingProcessManage) return true;
  if (task.assignedToUsername) return task.assignedToUsername === user.username;
  switch (task.department) {
    case 'HR':
    case 'ADMIN':
      return !!(item.processType === 'ONBOARDING' ? user.perms?.hrOnboardingManage : user.perms?.hrOffboardingManage);
    case 'IT': return !!user.perms?.itManage;
    case 'FINANCE': return !!user.perms?.paymentManage;
    case 'MANAGER': return !!(item.directManagerUsername && item.directManagerUsername === user.username);
    default: return false;
  }
}

// Quyền cấp QUY TRÌNH (không phải từng task riêng): tạo, huỷ, giao lại task, đính kèm file, tạo ticket
// IT cho task — người tạo quy trình, hoặc hrOnboardingManage/hrOffboardingManage đúng processType, hoặc
// hrProcessManage/admin (xem chú thích LỖI ĐÃ VÁ ở canActOnHrTask() ngay trên — hrViewAll KHÔNG còn bypass
// hàm này nữa).
function canCreateHrProcess(user, processType) {
  if (!user) return false;
  // KHÔNG còn admin bypass (11/2026, cùng đợt mở rộng "Nhân Sự" — xem canManageHrFeedback() ở trên).
  return !!(processType === 'ONBOARDING' ? user.perms?.hrOnboardingManage : user.perms?.hrOffboardingManage);
}
function canManageHrProcess(user, item) {
  if (!user || !item) return false;
  // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "hrProcesses OFFBOARDING: tự tạo + tự xử lý quy trình nghỉ
  // việc của chính mình"): chặn TUYỆT ĐỐI tự quản lý (huỷ quy trình/chỉ định người kế nhiệm/giao lại
  // task) quy trình Offboarding của CHÍNH MÌNH, kể cả hrProcessManage/admin hoặc chính là creator —
  // cùng khuôn chặn tuyệt đối ở canActOnHrTask() ngay trên. (Tạo mới đã chặn từ gốc ở
  // lib/createValidation.js nên item.creator === item.employeeUsername không xảy ra ở dữ liệu mới, chỉ
  // kiểm employeeUsername để chặn cả dữ liệu cũ/mọi đường gọi khác.)
  if (item.processType === 'OFFBOARDING' && item.employeeUsername && item.employeeUsername === user.username) return false;
  // ĐỔI (11/2026): hrProcessManage (gộp cả 2 loại) đã XOÁ HẲN — thay bằng hrOnboardingProcessManage/
  // hrOffboardingProcessManage TÁCH RIÊNG theo processType (xem chú thích đầy đủ ở canActOnHrTask()).
  if (item.processType === 'ONBOARDING' ? user.perms?.hrOnboardingProcessManage : user.perms?.hrOffboardingProcessManage) return true;
  if (item.creator === user.username) return true;
  return !!(item.processType === 'ONBOARDING' ? user.perms?.hrOnboardingManage : user.perms?.hrOffboardingManage);
}

// Tính lại stage hiện tại + tự động COMPLETED quy trình khi mọi task BẮT BUỘC (isRequired) ở TẤT CẢ
// giai đoạn đã DONE/SKIPPED — gọi lại SAU MỌI thao tác đổi trạng thái task (complete/skip/ticket hoàn
// tất), KHÔNG có action "chuyển giai đoạn" thủ công riêng (xem chú thích lib/createValidation.js).
// Đợt 4 (vá Phần B) — `users` TUỲ CHỌN: 1 nhánh phụ cố ý không đọc DB.users
// (applyItTicketCompletionToHrProcessTask(), xem chú thích ngay tại đó) nên gate người kế nhiệm dưới
// đây chỉ áp dụng khi có `users` — đa số trường hợp thật đi qua complete-task/skip-task chính (luôn có
// users) nên không đáng lo bỏ sót.
function computeHrProcessProgress(item, users) {
  const stages = item.processType === 'ONBOARDING' ? HR_ONBOARDING_STAGES : HR_OFFBOARDING_STAGES;
  let currentStage = stages[stages.length - 1];
  let allRequiredDone = true;
  for (const s of stages) {
    const stageTasks = (item.tasks || []).filter(t => t.stage === s);
    const stageDone = stageTasks.filter(t => t.isRequired).every(t => t.status === 'DONE' || t.status === 'SKIPPED');
    if (!stageDone) { currentStage = s; allRequiredDone = false; break; }
  }
  item.stage = currentStage;
  // Mục A.6 tài liệu thiết kế: chặn Offboarding tự động Hoàn Tất nếu nhân viên đang là Quản Lý Trực
  // Tiếp (managerUsername) của ai đó còn active mà CHƯA chỉ định người kế nhiệm — tránh để cả 1 đội
  // "mồ côi" quản lý (xem assignHrSuccessor() ngay dưới). Kiểm tra SỐNG theo managerUsername hiện tại
  // (không dựa vào cờ isManagerialPosition HR tự khai lúc tạo — cờ đó chỉ để hiển thị/tham khảo, phòng
  // trường hợp HR quên tick).
  item.pendingSuccessor = false;
  if (allRequiredDone && item.processType === 'OFFBOARDING' && users && !item.successorUsername) {
    const hasDirectReports = users.some(u => u.active !== false && u.username !== item.employeeUsername && u.managerUsername === item.employeeUsername);
    if (hasDirectReports) {
      item.pendingSuccessor = true;
      allRequiredDone = false;
    }
  }
  if (allRequiredDone && item.status === 'IN_PROGRESS') {
    item.status = 'COMPLETED';
    item.actualEndDate = nowVN();
    item.history.push({
      action: 'COMPLETED', detail: 'Toàn bộ việc bắt buộc trong checklist đã hoàn tất — quy trình tự động chuyển Hoàn tất',
      actionBy: 'system', actionByName: 'Hệ Thống (Tự Động)', actionAt: nowVN()
    });
  }
  return { done: (item.tasks || []).filter(t => t.status === 'DONE' || t.status === 'SKIPPED').length, total: (item.tasks || []).length };
}

function findHrTask(item, taskId) {
  const task = (item.tasks || []).find(t => t.taskId === Number(taskId));
  if (!task) throw new HttpError(404, 'Không tìm thấy việc cần làm này trong quy trình');
  return task;
}

function completeHrTask(user, item, body, users) {
  const task = findHrTask(item, body?.taskId);
  if (task.status === 'DONE') throw new HttpError(409, 'Việc này đã được đánh dấu hoàn thành rồi');
  if (task.status === 'SKIPPED') throw new HttpError(409, 'Việc này đã bị bỏ qua, không thể đánh dấu hoàn thành');
  if (!canActOnHrTask(user, item, task)) throw new HttpError(403, 'Bạn không có quyền hoàn thành việc này');
  // item.requireTaskAssignment (11/2026, theo yêu cầu người dùng "yêu cầu phải gán người mới chạy tiếp")
  // — CHỈ bật cho quy trình MỚI tạo qua form có khối "Gán Phụ Trách Cho Từng Việc Bắt Buộc"
  // (module-hrlifecycle.js, xem hrProcesses.extraValidate ở lib/createValidation.js) — quy trình tạo
  // TRƯỚC khi có tính năng này không có cờ, KHÔNG bị hồi tố/chặn giữa chừng. Chỉ chặn việc BẮT BUỘC
  // (isRequired) — việc không bắt buộc vẫn hoàn thành được dù chưa gán riêng, đúng khuôn trách nhiệm
  // theo phòng ban mặc định như trước (canActOnHrTask() ngay trên).
  if (item.requireTaskAssignment && task.isRequired && !task.assignedToUsername) {
    throw new HttpError(400, 'Việc bắt buộc này chưa được gán người phụ trách cụ thể — vui lòng gán Phụ Trách trước khi đánh dấu Hoàn thành.');
  }
  // templateId=15 ("Ra quyết định: ký chính thức/gia hạn/chấm dứt", PROBATION_REVIEW) — bắt buộc kèm
  // quyết định hợp lệ NGAY LÚC hoàn thành, vì đây chính là hành động kích hoạt lib/laborContract.js xử
  // lý Hợp Đồng Lao Động kế tiếp (xem routes/records.js::syncLaborContractOnHrTaskEvent()) — validate ở
  // ĐÂY (cùng khoá, trước khi DONE) để không lỡ đánh dấu xong việc với 1 quyết định rác/thiếu.
  if (task.templateId === 15) {
    const { POST_PROBATION_DECISIONS } = require('./laborContract');
    if (!POST_PROBATION_DECISIONS.has(body?.decision)) {
      throw new HttpError(400, 'Vui lòng chọn quyết định hợp lệ: "Ký hợp đồng chính thức" hoặc "Chấm dứt sau thử việc"');
    }
    task.decision = body.decision;
  }
  task.status = 'DONE';
  task.completedBy = user.username; task.completedByName = user.name; task.completedAt = nowVN();
  if (body?.note) task.note = String(body.note).trim().slice(0, 500);
  item.history.push({ action: 'TASK_COMPLETED', detail: `Hoàn thành: ${task.taskName}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  computeHrProcessProgress(item, users);
  return item;
}

function skipHrTask(user, item, body, users) {
  const task = findHrTask(item, body?.taskId);
  if (task.status === 'DONE' || task.status === 'SKIPPED') throw new HttpError(409, 'Việc này đã được xử lý rồi, không thể bỏ qua');
  // Việc BẮT BUỘC chỉ người quản lý quy trình (không phải người phụ trách cá nhân) mới được chủ động
  // bỏ qua — tránh 1 cá nhân tự ý bỏ qua bước bắt buộc của chính mình mà không ai xác nhận.
  if (task.isRequired && !canManageHrProcess(user, item)) {
    throw new HttpError(403, 'Chỉ người quản lý quy trình (Nhân Sự phụ trách) mới được bỏ qua việc bắt buộc');
  }
  if (!canActOnHrTask(user, item, task)) throw new HttpError(403, 'Bạn không có quyền bỏ qua việc này');
  const reason = String(body?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do bỏ qua');
  task.status = 'SKIPPED';
  task.note = reason.slice(0, 500);
  task.completedBy = user.username; task.completedByName = user.name; task.completedAt = nowVN();
  item.history.push({ action: 'TASK_SKIPPED', detail: `Bỏ qua: ${task.taskName} — Lý do: ${task.note}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  computeHrProcessProgress(item, users);
  return item;
}

function reassignHrTask(user, item, body, usersList) {
  if (!canManageHrProcess(user, item)) throw new HttpError(403, 'Bạn không có quyền giao việc trong quy trình này');
  const task = findHrTask(item, body?.taskId);
  const username = String(body?.assignedToUsername || '').trim();
  if (!username) {
    task.assignedToUsername = null; task.assignedToName = null;
  } else {
    const person = (usersList || []).find(u => u.username === username && u.active !== false);
    if (!person) throw new HttpError(400, 'Không tìm thấy người này (hoặc tài khoản đã bị khoá)');
    task.assignedToUsername = person.username; task.assignedToName = person.name || person.username;
  }
  item.history.push({
    action: 'TASK_REASSIGNED',
    detail: `Giao việc "${task.taskName}" cho ${task.assignedToName || '(bỏ giao — theo nhãn ' + task.department + ')'}`,
    actionBy: user.username, actionByName: user.name, actionAt: nowVN()
  });
  return item;
}

function cancelHrProcess(user, item, body) {
  if (!canManageHrProcess(user, item)) throw new HttpError(403, 'Bạn không có quyền huỷ quy trình này');
  if (item.status !== 'IN_PROGRESS') throw new HttpError(409, 'Quy trình không còn ở trạng thái đang thực hiện');
  const reason = String(body?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do huỷ');
  item.status = 'CANCELLED';
  item.cancelReason = reason.slice(0, 500);
  item.history.push({ action: 'CANCELLED', detail: `Huỷ quy trình — Lý do: ${item.cancelReason}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  return item;
}

// ===== "✏️ Sửa Quy Trình" (11/2026, theo yêu cầu người dùng — "hủy như này nó bị rác hồ sơ... có cho
// phép sửa để nó chạy tiếp đến lúc hoàn thành thì thôi"): trước đây 1 quy trình Onboarding/Offboarding
// gõ sai thông tin (VD sai Mã Nhân Viên) chỉ có đúng 1 lối ra là "Hủy" (cancelHrProcess() ở trên) —
// giữ lại bản ghi "Đã huỷ" MÃI MÃI (gây rối màn theo dõi tiến độ) và MẤT HẾT checklist/tiến độ đã làm,
// phải tạo lại từ đầu. editHrProcess() sửa lại ĐÚNG các field ĐỊNH DANH hay gõ sai mà KHÔNG đụng tới
// checklist/lịch sử tasks[] đã có — quy trình tiếp tục chạy đúng chỗ đang dừng. CHỈ áp dụng cho quy
// trình ĐANG "Đang thực hiện" (IN_PROGRESS) — quy trình đã Hoàn tất/Đã huỷ không còn sửa được nữa (dùng
// "Hủy" cho trường hợp đó nếu còn IN_PROGRESS nhưng thật sự không cần nữa).
//
// CỐ Ý KHÔNG đưa Tài Khoản nhân viên (employeeUsername, Offboarding)/Người Kế Nhiệm vào đây — Tài Khoản
// đang nghỉ việc SAI thì bản chất là quy trình SAI hoàn toàn (phải Hủy + tạo lại đúng người, không phải
// lỗi gõ nhầm 1 field), còn Người Kế Nhiệm đã có action RIÊNG (assignHrSuccessor() ở trên) với cascade
// đổi managerUsername cấp dưới đi kèm (syncManagerUsernameOnSuccessorAssigned(), routes/records.js) —
// trộn 2 luồng vào chung 1 action dễ bỏ sót cascade đó.
//
// employeeCode (ONBOARDING) đổi được — route gọi hàm này (routes/records.js) chịu trách nhiệm đồng bộ
// lại hồ sơ employeeProfiles DRAFT đặt chỗ SAU KHI hàm này trả về thành công (xem
// syncDraftProfileOnOnboardingEdited()) — hàm NÀY chỉ validate + ghi vào CHÍNH hrProcesses, không động
// tới collection khác (đúng nguyên tắc tách bạch đã áp dụng cho mọi action khác trong file này).
function editHrProcess(user, item, body, appData) {
  if (!canManageHrProcess(user, item)) throw new HttpError(403, 'Bạn không có quyền sửa quy trình này');
  if (item.status !== 'IN_PROGRESS') throw new HttpError(409, 'Quy trình không còn ở trạng thái đang thực hiện');
  appData = appData || {};
  const changedFields = [], oldDate = item.processType === 'ONBOARDING' ? item.startDate : item.lastWorkingDate;

  if (item.processType === 'ONBOARDING') {
    if ('fullName' in body) {
      const fullName = String(body.fullName || '').trim().slice(0, 200);
      if (!fullName) throw new HttpError(400, 'Vui lòng nhập Họ và Tên');
      if (fullName !== item.fullName) { item.fullName = fullName; changedFields.push('fullName'); }
    }
    if ('employeePosType' in body || 'employeeDept' in body || 'employeeJobTitle' in body) {
      const employeePosType = String(body.employeePosType || item.employeePosType || '').trim();
      if (!['HO', 'STORE'].includes(employeePosType)) throw new HttpError(400, 'Vui lòng chọn Vị Trí (HO/Siêu Thị) hợp lệ');
      let employeeDept = String(body.employeeDept ?? item.employeeDept ?? '').trim();
      if (!employeeDept) throw new HttpError(400, employeePosType === 'STORE' ? 'Vui lòng chọn Siêu Thị' : 'Vui lòng chọn Phòng Ban');
      let employeeJobTitle = String(body.employeeJobTitle ?? item.employeeJobTitle ?? '').trim();
      if (!employeeJobTitle) throw new HttpError(400, 'Vui lòng chọn Chức Danh');
      const isChangingPosition = employeePosType !== item.employeePosType || employeeDept !== item.employeeDept || employeeJobTitle !== item.employeeJobTitle;
      // ĐỒNG BỘ createValidation.js (tạo mới ONBOARDING) — xác nhận khớp 1 Vị Trí có thật trong Cơ Cấu
      // Tổ Chức bản APPLIED, KHÔNG còn chỉ đối chiếu DANH MỤC (11/2026, theo yêu cầu người dùng). CHỈ chặn
      // khi THỰC SỰ đổi posType/dept/jobTitle (isChangingPosition) — client luôn gửi kèm cả 3 field này ở
      // MỌI lần Sửa (dù chỉ sửa SĐT/Ngày Vào Làm), validate vô điều kiện sẽ khoá cứng việc sửa BẤT KỲ field
      // khác của các hồ sơ CŨ có dept/jobTitle không còn khớp Cơ Cấu Tổ Chức hiện tại (VD đã đổi tên/xoá
      // vị trí đó sau khi hồ sơ được tạo) — chỉ bắt khớp lại khi người dùng CHỦ ĐỘNG đổi sang dept/jobTitle
      // khác giá trị đang lưu.
      if (isChangingPosition) {
        // require trễ (không để ở đầu file) — orgChart.js require ngược lib/recordViewScope.js, mà
        // recordViewScope.js lại require thẳng file NÀY (recordActions.js) ở đầu file nó: để ở đầu file
        // NÀY sẽ tạo vòng lặp 2 tầng khiến HR_ONBOARDING_STAGES/HR_OFFBOARDING_STAGES (destructure từ
        // createValidation.js ở trên) lẫn các hàm recordViewScope.js destructure từ chính file này đều
        // thành undefined (phát hiện thật khi chạy test, xem lỗi "Cannot read properties of undefined
        // (reading 'length')" ở computeHrProcessProgress()).
        const orgChart = require('./orgChart');
        const appliedOrgChartVersion = orgChart.getAppliedVersion(appData.orgChartVersions || []);
        const matchedPositionNode = appliedOrgChartVersion
          ? orgChart.findPositionNodeForUser(appliedOrgChartVersion, { dept: employeeDept, jobTitle: employeeJobTitle })
          : null;
        if (!matchedPositionNode) {
          const hint = appliedOrgChartVersion ? orgChart.diagnosePositionMismatch(appliedOrgChartVersion, { dept: employeeDept, jobTitle: employeeJobTitle }) : null;
          throw new HttpError(400, hint ? hint.message : `Không tìm thấy Vị Trí "${employeeJobTitle}" tại "${employeeDept}" trong Cơ Cấu Tổ Chức — vui lòng liên hệ bộ phận C&B (Nhân Sự) để bổ sung vị trí này trước khi sửa hồ sơ.`);
        }
        ({ employeeDept, employeeJobTitle } = orgChart.spellAsNode(appliedOrgChartVersion, matchedPositionNode, { employeeDept, employeeJobTitle }));
      }
      if (employeePosType !== item.employeePosType) { item.employeePosType = employeePosType; changedFields.push('employeePosType'); }
      if (employeeDept !== item.employeeDept) { item.employeeDept = employeeDept; changedFields.push('employeeDept'); }
      if (employeeJobTitle !== item.employeeJobTitle) { item.employeeJobTitle = employeeJobTitle; changedFields.push('employeeJobTitle'); }
    }
    if ('email' in body) {
      const email = String(body.email || '').trim().slice(0, 200);
      if (!email && item.employeePosType === 'STORE') throw new HttpError(400, 'Nhân viên Siêu Thị bắt buộc phải nhập Email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email không đúng định dạng');
      if (email !== item.email) { item.email = email; changedFields.push('email'); }
    }
    if ('phone' in body) {
      const phone = String(body.phone || '').trim().slice(0, 30);
      if (!phone) throw new HttpError(400, 'Vui lòng nhập Số Điện Thoại');
      if (phone !== item.phone) { item.phone = phone; changedFields.push('phone'); }
    }
    if ('startDate' in body) {
      const startDate = String(body.startDate || '').trim();
      if (!require('./hrProcessDates').isDay(startDate)) throw new HttpError(400, 'Vui lòng nhập Ngày Vào Làm Việc hợp lệ');
      if (startDate !== item.startDate) { item.startDate = startDate; changedFields.push('startDate'); }
    }
    if ('employeeCode' in body) {
      const newCode = String(body.employeeCode || '').trim().slice(0, 50);
      if (!newCode) throw new HttpError(400, 'Vui lòng nhập Mã Nhân Viên');
      if (newCode !== item.employeeCode) {
        if (item.rehire) throw new HttpError(400, 'Đây là quy trình tái tuyển nên không đổi Mã Nhân Viên được. Cần mã khác thì huỷ quy trình và lập lại');
        const profiles = appData.employeeProfiles || [];
        const conflictProfile = profiles.find(p => p.employeeCode === newCode && p.processId !== item.id
          && p.status !== 'DRAFT' && p.status !== 'INACTIVE');
        if (conflictProfile) throw new HttpError(409, `Mã Nhân Viên "${newCode}" đang gắn với 1 hồ sơ đang hoạt động khác — không dùng được`);
        const conflictProcess = (appData.hrProcesses || []).find(p => p.id !== item.id && p.processType === 'ONBOARDING'
          && p.status === 'IN_PROGRESS' && p.employeeCode === newCode);
        if (conflictProcess) throw new HttpError(409, `Mã Nhân Viên "${newCode}" đang được dùng ở 1 quy trình Onboarding khác đang thực hiện (#${conflictProcess.id})`);
        item.employeeCode = newCode;
        changedFields.push('employeeCode');
      }
    }
  } else {
    // OFFBOARDING — Tài Khoản/Người Kế Nhiệm KHÔNG sửa được ở đây, xem chú thích đầu hàm.
    if ('lastWorkingDate' in body) {
      const lastWorkingDate = String(body.lastWorkingDate || '').trim();
      if (!require('./hrProcessDates').isDay(lastWorkingDate)) throw new HttpError(400, 'Vui lòng nhập Ngày nghỉ việc hợp lệ');
      if (lastWorkingDate !== item.lastWorkingDate) {
        item.lastWorkingDate = lastWorkingDate; item.targetEndDate = lastWorkingDate; changedFields.push('lastWorkingDate');
      }
    }
    if ('reason' in body) {
      const reason = String(body.reason || '').trim().slice(0, 1000);
      if (reason !== (item.reason || '')) { item.reason = reason; changedFields.push('reason'); }
    }
    if ('resignationReason' in body) {
      const resignationReason = body.resignationReason ? String(body.resignationReason).trim().slice(0, 200) : null;
      if (resignationReason !== (item.resignationReason || null)) { item.resignationReason = resignationReason; changedFields.push('resignationReason'); }
    }
    if ('note' in body) {
      const note = String(body.note || '').trim().slice(0, 1000);
      if (note !== (item.note || '')) { item.note = note; changedFields.push('note'); }
    }
  }

  // v33.49: hạn các việc chưa làm và ngày dự kiến đi theo ngày mới. Việc đã xong hoặc bỏ qua giữ nguyên.
  const hrDates = require('./hrProcessDates'), dates = hrDates.reschedule(item, appData.hrTaskTemplates, oldDate); if (dates) changedFields.push('dueDates');
  if (!changedFields.length) throw new HttpError(400, 'Không có thay đổi nào để lưu');
  item.history = item.history || [];
  item.history.push({ action: 'EDITED', detail: `Sửa thông tin quy trình — field đổi: ${changedFields.join(', ')}${dates ? `. ${dates.moved ? `Tính lại hạn ${dates.moved} việc chưa làm` : 'Tính lại ngày'}${dates.reopened ? `, bỏ báo quá hạn ${dates.reopened} việc` : ''}, dự kiến ${item.processType === 'ONBOARDING' ? 'hết thử việc' : 'nghỉ việc'} ${hrDates.vn(dates.newTarget)}` : ''}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  return item;
}

// Đợt 4 (vá Phần B, mục A.6 tài liệu thiết kế) — chỉ định người kế nhiệm cho 1 quy trình Offboarding
// đang giữ vị trí quản lý (còn người báo cáo trực tiếp, xem computeHrProcessProgress() ở trên). Field
// successorUsername/successorName đã được scaffold sẵn từ createValidation.js (Đợt 2) nhưng chưa từng
// có action nào ghi vào — đây là action đó. KHÔNG tự đổi dept/jobTitle của người kế nhiệm (đó là quyết
// định đề bạt riêng của HR, làm ở màn Sửa Người Dùng + Đồng Bộ Quản Lý Trực Tiếp ở Cơ Cấu Tổ Chức nếu
// cần) — action này CHỈ chuyển ngay managerUsername của các báo cáo trực tiếp hiện tại sang người kế
// nhiệm (xem syncManagerUsernameOnSuccessorAssigned() ở routes/records.js, gọi NGAY SAU action này,
// cùng khuôn 2-bước-khoá-riêng của lib/orgChart.js applyVersionInPlace()/computeManagerUsernameUpdates()).
function assignHrSuccessor(user, item, body, usersList) {
  if (!canManageHrProcess(user, item)) throw new HttpError(403, 'Bạn không có quyền chỉ định người kế nhiệm cho quy trình này');
  if (item.processType !== 'OFFBOARDING') throw new HttpError(400, 'Chỉ áp dụng cho quy trình Offboarding');
  if (item.status !== 'IN_PROGRESS') throw new HttpError(409, 'Quy trình không còn ở trạng thái đang thực hiện');
  const successorUsername = String(body?.successorUsername || '').trim();
  if (!successorUsername) throw new HttpError(400, 'Vui lòng chọn người kế nhiệm');
  if (successorUsername === item.employeeUsername) throw new HttpError(400, 'Người kế nhiệm không thể là chính nhân viên đang nghỉ việc');
  const successor = (usersList || []).find(u => u.username === successorUsername && u.active !== false);
  if (!successor) throw new HttpError(400, 'Không tìm thấy tài khoản người kế nhiệm này (hoặc đã bị khoá)');
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): gán lại người kế nhiệm LẦN 2 (sửa
  // lựa chọn sai) trước đây chỉ ghi đè item.successorUsername — syncManagerUsernameOnSuccessorAssigned()
  // (routes/records.js) chỉ chuyển giao cấp dưới đang có managerUsername === employeeUsername, nhưng SAU
  // LẦN GÁN ĐẦU, cấp dưới đã có managerUsername = NGƯỜI KẾ NHIỆM ĐẦU TIÊN rồi (không còn === employeeUsername
  // nữa) nên lần gán thứ 2 không cascade được — cấp dưới vẫn báo cáo về người kế nhiệm SAI. Lưu lại MỌI
  // successorUsername đã từng gán (kể cả bị thay) để lần gán sau vẫn nhận diện được cấp dưới đang trỏ về
  // BẤT KỲ successor cũ nào, không chỉ employeeUsername gốc.
  const priorSuccessor = item.successorUsername;
  if (priorSuccessor && priorSuccessor !== successor.username) {
    item.priorSuccessorUsernames = [...new Set([...(item.priorSuccessorUsernames || []), priorSuccessor])];
  }
  item.successorUsername = successor.username;
  item.successorName = successor.name || successor.username;
  item.history.push({
    action: 'SUCCESSOR_ASSIGNED',
    detail: `Chỉ định người kế nhiệm: ${item.successorName} (thay ${item.fullName || item.employeeUsername})`,
    actionBy: user.username, actionByName: user.name, actionAt: nowVN()
  });
  computeHrProcessProgress(item, usersList);
  return item;
}

function addHrProcessAttachment(user, item, body) {
  const involved = canManageHrProcess(user, item) || (item.tasks || []).some(t => t.assignedToUsername === user.username) || (item.tasks || []).some(t => canActOnHrTask(user, item, t));
  if (!involved) throw new HttpError(403, 'Bạn không có quyền đính kèm tài liệu vào quy trình này');
  const fileUrl = String(body?.fileUrl || '').trim();
  const fileName = String(body?.fileName || '').trim();
  if (!fileUrl || !fileName) throw new HttpError(400, 'Thiếu thông tin tệp đính kèm');
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: trước đây fileUrl chỉ trim+cắt độ dài, KHÔNG xác nhận khuôn
  // "/uploads/..." như mọi field file khác (xem assertUploadedFileUrl()) — cho phép nhét scheme
  // "javascript:" (stored XSS khi client render lại đường dẫn tệp đính kèm ở module-hrlifecycle.js).
  assertUploadedFileUrl(fileUrl, 'Tệp đính kèm quy trình');
  item.attachments = item.attachments || [];
  item.attachments.push({
    fileUrl: fileUrl.slice(0, 500), fileName: fileName.slice(0, 255), fileType: String(body?.fileType || '').slice(0, 100),
    uploadedBy: user.username, uploadedByName: user.name, uploadedAt: nowVN()
  });
  item.history.push({ action: 'ATTACHMENT_ADDED', detail: `Đính kèm tài liệu: ${fileName}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  return item;
}

// Tạo ticket "Hỗ Trợ Yêu Cầu" (Hỗ Trợ IT) TỪ 1 task nhãn IT cụ thể — giữ nguyên tinh thần "cầu nối
// THUẦN TUÝ" của bản v1 (KHÔNG bao giờ tự tạo/khoá DB.users), chỉ khác 1 task IT có thể (không bắt
// buộc) sinh 1 ticket để đội IT nhận việc + theo dõi + báo cáo kết quả có cấu trúc, thay vì "1 yêu cầu =
// 1 ticket" cứng nhắc như trước. sourceId trỏ ĐÚNG process (để withLockedRecordForCollection khoá được),
// taskId cần khoá lại RIÊNG được lưu thêm ở sourceTaskId trên chính ticket — xem
// applyItTicketCompletionToHrProcessTask() bên dưới.
// appData/existingTickets (11/2026, theo yêu cầu người dùng — "mấy ticket này ấn gửi từ onboarding và
// offboarding sang thì cũng cần có mã yêu cầu nhé", kèm ảnh thật 3 ticket cột "Mã Yêu Cầu" trống) — route
// này tạo ticket đi TẮT qua createForCollection() thẳng (routes/records.js POST .../create-it-ticket),
// KHÔNG qua validateAndPrepareCreate()/generateItTicketCode() phía client (module-tailieu.js) như đường
// tạo ticket thường, nên trước đây KHÔNG CÓ code (cột "Mã Yêu Cầu" luôn trống). Tự sinh code NGAY TẠI
// ĐÂY, tái dùng ĐÚNG recordCodeGen.generateHcrcCode() (lib/recordCodeGen.js — CÙNG thuật toán
// HCRC-<viết tắt Phòng Ban>-<viết tắt module>-<số 3 chữ số> mà client generateItTicketCode() tính, đã
// dùng cho 2 module khác qua đường validateAndPrepareCreate()), KHÔNG tự nghĩ ra công thức mới. Trùng mã
// do race (2 request gần như đồng thời) vẫn được insertDedicatedRecord() (lib/recordStore.js) tự phát
// hiện UNIQUE INDEX vi phạm + tự tính lại số thứ tự mới từ dữ liệu TƯƠI rồi ghi lại, không cần khoá thêm
// ở đây (CÙNG cơ chế race-safety toàn hệ thống đã dùng cho mọi module có `hasCode: true` khác).
function createItTicketForHrTask(user, item, body, ticketId, appData, existingTickets) {
  const task = findHrTask(item, body?.taskId);
  if (task.department !== 'IT') throw new HttpError(400, 'Chỉ việc thuộc nhãn Hỗ Trợ IT mới tạo được ticket');
  if (task.linkedTicketId != null) throw new HttpError(409, 'Việc này đã có ticket Hỗ Trợ IT liên kết rồi');
  if (!canActOnHrTask(user, item, task)) throw new HttpError(403, 'Bạn không có quyền tạo ticket cho việc này');
  const employeeLabel = item.processType === 'ONBOARDING'
    ? `${item.fullName} (${item.employeeCode})` : `${item.fullName} (${item.employeeUsername})`;
  const lines = [
    `Quy trình: ${item.processType === 'ONBOARDING' ? 'Onboarding' : 'Offboarding'} — ${employeeLabel}`,
    `Phòng ban/Siêu thị: ${item.employeeDept || ''}`,
    item.employeeJobTitle ? `Chức danh: ${item.employeeJobTitle}` : null,
    item.email ? `Email: ${item.email}` : null,
    task.note ? `Ghi chú: ${task.note}` : null
  ].filter(Boolean);
  task.linkedTicketId = ticketId;
  item.history.push({ action: 'IT_TICKET_CREATED', detail: `Tạo ticket Hỗ Trợ IT cho việc: ${task.taskName}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  return {
    code: recordCodeGen.generateHcrcCode(existingTickets || [], appData, user.dept, 'ITHT'),
    title: `[${item.processType === 'ONBOARDING' ? 'Onboarding' : 'Offboarding'}] ${task.taskName} — ${employeeLabel}`,
    description: `${task.taskName}\n${lines.join('\n')}`,
    category: 'ACCOUNT',
    status: 'TODO', assignee: null, assigneeName: null, resolutionNote: '', comments: [],
    approvalStatus: null, approvalApprover: null, approvalApproverName: null, approvalReason: '', approvalComment: '',
    dept: user.dept, creator: user.username, creatorName: user.name,
    // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "sắp xếp ticket mới nhất lên đầu" ở tab Hỗ Trợ Yêu
    // Cầu IT): route này tạo ticket đi TẮT qua createForCollection() thẳng (routes/records.js POST
    // /hrProcesses/:id/create-it-ticket), KHÔNG qua validateAndPrepareCreate() (lib/createValidation.js
    // — nơi DUY NHẤT tự gán createdAt cho ~45 module khác), nên ticket tự sinh từ 1 việc Onboarding/
    // Offboarding nhãn IT trước đây KHÔNG CÓ createdAt — sortByCreatedAtDesc() (core.js, renderItTickets())
    // coi thiếu createdAt là "cũ nhất" (toTime=0) nên các ticket này luôn rơi xuống cuối danh sách dù
    // thời điểm tạo thật mới hơn nhiều ticket khác. Gán createdAt NGAY TẠI ĐÂY, cùng định dạng/nguồn
    // (server, không tin client) như validateAndPrepareCreate() đang dùng cho mọi module khác.
    createdAt: nowVN(),
    sourceType: 'HR_PROCESS_TASK', sourceId: item.id, sourceTaskId: task.taskId
  };
}

// sourceType (itSupportTickets) -> collection hồ sơ Nhân Sự liên kết cần cập nhật ngược khi ticket
// chuyển DONE — dùng ở routes/records.js (POST /itSupportTickets/:id/update-status).
const HR_LIFECYCLE_TICKET_SOURCE_COLLECTION = {
  HR_PROCESS_TASK: 'hrProcesses'
};

// PHÁT HIỆN mức Trung Bình (re-audit lần 3): huỷ/xoá quy trình Onboarding/Offboarding (cancelHrProcess()
// ở trên, hoặc xoá hẳn qua route /hrProcesses/:id/delete) KHÔNG hề đóng lại ticket Hỗ Trợ IT đã tự sinh
// từ 1 task nhãn IT của CHÍNH quy trình đó (createItTicketForHrTask() ở trên, sourceType==='HR_PROCESS_TASK')
// — ticket còn TODO/DOING vẫn "sống" vĩnh viễn trong hàng chờ IT dù hồ sơ nhân sự liên quan đã không còn
// áp dụng (ứng viên rút đơn, nhân viên nghỉ việc xử lý xong qua đường khác...), IT dễ xử lý nhầm đối
// tượng hoặc tồn đọng vô nghĩa. Gọi qua cleanupItTicketsOnHrProcessClosed() ở routes/records.js (tra MỌI
// ticket theo sourceId=hrProcessItem.id) cho CẢ Onboarding lẫn Offboarding. Hàm THUẦN, không kiểm quyền
// riêng (actor đã được xác nhận có quyền huỷ/xoá CHÍNH quy trình Nhân Sự ở route gọi tới) — idempotent,
// bỏ qua ticket đã DONE/CANCELLED từ trước (không ghi đè lịch sử xử lý thật đã có).
function closeItTicketOnHrProcessClosed(ticket, hrProcessItem) {
  if (!ticket || ticket.status === 'DONE' || ticket.status === 'CANCELLED') return ticket;
  ticket.status = 'CANCELLED';
  ticket.comments = ticket.comments || [];
  ticket.comments.push({
    id: Date.now(), username: 'system', name: 'Hệ Thống (Tự Động)',
    content: `🔒 Tự huỷ ticket — quy trình Nhân Sự #${hrProcessItem.id} (${hrProcessItem.fullName || ''}) liên kết đã bị huỷ/xoá`,
    time: nowVN()
  });
  return ticket;
}

// PHÁT HIỆN mức Trung Bình (re-audit lần 5, #140): completeHrTask()/skipHrTask() ở dưới đánh dấu 1 task
// DONE/SKIPPED TRỰC TIẾP (không qua chính ticket IT đã tự sinh từ task đó — createItTicketForHrTask())
// nhưng KHÔNG đụng gì tới ticket đó — ticket còn TODO/DOING vẫn "sống" vĩnh viễn trong hàng chờ IT dù
// việc đã xong/bị bỏ qua qua đường khác (kể cả khi việc đó khiến TOÀN BỘ quy trình auto-chuyển
// COMPLETED — computeHrProcessProgress() ở dưới — vì auto-COMPLETED chỉ là hệ quả của từng task lần
// lượt được đánh DONE/SKIPPED). Mirror closeItTicketOnHrProcessClosed() ở trên nhưng đổi nội dung
// thông báo đúng ngữ cảnh "1 TASK vừa được xử lý trực tiếp", không phải cả quy trình bị huỷ/xoá. Hàm
// THUẦN, idempotent (bỏ qua ticket đã DONE/CANCELLED từ trước, không ghi đè lịch sử xử lý thật đã có).
function closeItTicketOnHrTaskSettled(ticket, task) {
  if (!ticket || ticket.status === 'DONE' || ticket.status === 'CANCELLED') return ticket;
  ticket.status = 'CANCELLED';
  ticket.comments = ticket.comments || [];
  ticket.comments.push({
    id: Date.now(), username: 'system', name: 'Hệ Thống (Tự Động)',
    content: `🔒 Tự huỷ ticket — việc "${task?.taskName || ''}" đã được đánh dấu ${task?.status === 'SKIPPED' ? 'bỏ qua' : 'hoàn thành'} trực tiếp (không qua ticket này)`,
    time: nowVN()
  });
  return ticket;
}

// Ghi lại kết quả IT báo cáo vào ĐÚNG task đã sinh ra ticket này, khi ticket vừa chuyển DONE (gọi từ
// routes/records.js NGAY SAU updateItTicketStatus() thành công) — hàm THUẦN, route tự khoá đúng
// collection theo HR_LIFECYCLE_TICKET_SOURCE_COLLECTION[ticket.sourceType] rồi truyền item (cả quy
// trình) vào đây, tự tìm đúng task qua ticket.sourceTaskId. Tự bỏ qua (idempotent) nếu không còn tìm
// thấy task hoặc task đã DONE — ticket chỉ chuyển DONE đúng 1 lần nên nhánh này chỉ là lưới an toàn.
function applyItTicketCompletionToHrProcessTask(user, item, ticket, users) {
  const task = (item.tasks || []).find(t => t.taskId === ticket.sourceTaskId);
  if (!task || task.status === 'DONE' || task.status === 'SKIPPED') return item;
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): task nhãn IT có thể đã bị "giao riêng"
  // (task.assignedToUsername khác null, xem reassign-task + chú thích canActOnHrTask() ở trên — "Task đã
  // GIAO RIÊNG -> CHỈ đúng người đó") cho 1 nhân sự IT cụ thể, nhưng trước đây BẤT KỲ ai có itManage đóng
  // được ticket (canManageItSupport() ở updateItTicketStatus()) đều tự động hoàn tất luôn task đó, bỏ qua
  // hoàn toàn ràng buộc "giao riêng". Chỉ tự động hoàn tất khi người đóng ticket ĐỦ quyền hành động trên
  // ĐÚNG task này (canActOnHrTask) — nếu không, bỏ qua (KHÔNG throw, ticket đã đóng thành công rồi, xem
  // chú thích "lỗi ở bước ghi ngược" ngay trên function này), để người được giao riêng tự hoàn tất task.
  if (!canActOnHrTask(user, item, task)) {
    console.warn(`applyItTicketCompletionToHrProcessTask: ${user.username} đóng ticket ${ticket.id} nhưng không đủ quyền hoàn tất task ${task.taskId} (đã giao riêng cho ${task.assignedToUsername || '(chưa giao riêng)'}) — bỏ qua tự động hoàn tất`);
    return item;
  }
  task.status = 'DONE';
  task.completedBy = user.username; task.completedByName = user.name; task.completedAt = nowVN();
  if (ticket.resolutionNote) task.note = String(ticket.resolutionNote).trim().slice(0, 500);
  item.history.push({ action: 'IT_TICKET_COMPLETED', detail: `Hỗ Trợ IT xác nhận hoàn thành: ${task.taskName}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  computeHrProcessProgress(item, users);
  return item;
}

// LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Huỷ ticket IT không gỡ linkedTicketId trên task HR"): HUỶ ticket
// (cancelItTicket(), KHÁC hẳn chuyển DONE ở applyItTicketCompletionToHrProcessTask() ngay trên) trước
// đây không hề ghi ngược gì về task đã sinh ra nó — task.linkedTicketId vẫn trỏ ĐÚNG ticket vừa bị
// CANCELLED. Hậu quả: createItTicketForHrTask() chặn cứng `task.linkedTicketId != null` -> 409 "Việc
// này đã có ticket Hỗ Trợ IT liên kết rồi" — HR/người được giao task KHÔNG BAO GIỜ tạo lại được ticket
// mới cho đúng task đó nữa, dù việc IT thực tế CHƯA TỪNG được làm (ticket bị huỷ, không phải hoàn
// tất) — task kẹt vĩnh viễn ở trạng thái "đã có ticket" trong khi ticket đó đã chết. Gọi NGAY SAU
// cancelItTicket() thành công (routes/records.js, cùng khuôn applyItTicketCompletionToHrProcessTask()
// ngay trên) để gỡ linkedTicketId về null, cho phép tạo ticket mới nếu cần. Hàm THUẦN, idempotent —
// bỏ qua nếu không còn tìm thấy task hoặc task không còn trỏ đúng ticket này (VD đã được tạo lại ticket
// khác sau đó, dù về lý thuyết không xảy ra vì mỗi task chỉ 1 ticket "sống" tại 1 thời điểm).
function clearLinkedTicketOnHrProcessTask(user, item, ticket) {
  const task = (item.tasks || []).find(t => t.taskId === ticket.sourceTaskId);
  if (!task || task.linkedTicketId !== ticket.id) return item;
  task.linkedTicketId = null;
  item.history.push({ action: 'IT_TICKET_CANCELLED', detail: `Ticket Hỗ Trợ IT liên kết đã bị hủy, có thể tạo ticket mới: ${task.taskName}`, actionBy: user.username, actionByName: user.name, actionAt: nowVN() });
  return item;
}

// PHÁT HIỆN mức Trung Bình (re-audit lần 5, #142 "Thùng Rác khôi phục không đồng bộ lại liên kết chéo
// module"): khôi phục 1 quy trình Nhân Sự (hrProcesses) từ Thùng Rác không đồng bộ lại liên kết chéo
// với itSupportTickets. Chiều "huỷ ticket -> gỡ linkedTicketId trên task" đã vá ở v27.1
// (clearLinkedTicketOnHrProcessTask() ngay trên) nhưng chiều NGƯỢC "huỷ/xoá QUY TRÌNH -> huỷ ticket
// con" (closeItTicketOnHrProcessClosed()/cleanupItTicketsOnHrProcessClosed(), routes/records.js, re-
// audit lần 3) CỐ Ý KHÔNG đồng thời gỡ linkedTicketId trên task — lúc đó quy trình chuyển CANCELLED
// hoặc bị XOÁ HẲN, không ai còn tác động lên task để cần tạo ticket mới nên gỡ linkedTicketId lúc đó là
// vô nghĩa. NHƯNG nếu quy trình sau đó được KHÔI PHỤC từ Thùng Rác (chỉ áp dụng nhánh XOÁ HẲN — nhánh
// CANCELLED không đi qua Thùng Rác), nó quay lại ĐÚNG trạng thái trước khi xoá (thường vẫn IN_PROGRESS)
// nhưng task vẫn giữ linkedTicketId trỏ tới ticket ĐÃ CANCELLED — createItTicketForHrTask() chặn cứng
// `task.linkedTicketId != null`, task kẹt vĩnh viễn không tạo lại được ticket mới dù ticket cũ đã chết
// từ lâu. Gọi NGAY SAU khi khôi phục thành công (routes/trash.js) — gỡ linkedTicketId của MỌI task mà
// ticket liên kết KHÔNG CÒN TỒN TẠI hoặc đã CANCELLED (giữ nguyên nếu ticket vẫn TODO/DOING/DONE — chỉ
// những task đó mới thật sự "kẹt"). Hàm THUẦN, idempotent.
function resyncHrProcessLinkedTicketsOnRestore(item, ticketList) {
  const ticketById = new Map((ticketList || []).map(t => [t.id, t]));
  let changed = false;
  for (const task of (item.tasks || [])) {
    if (task.linkedTicketId == null) continue;
    const ticket = ticketById.get(task.linkedTicketId);
    if (!ticket || ticket.status === 'CANCELLED') {
      task.linkedTicketId = null;
      changed = true;
    }
  }
  if (changed) {
    item.history = item.history || [];
    item.history.push({
      action: 'IT_TICKET_LINKS_RESYNCED',
      detail: 'Khôi phục từ Thùng Rác: gỡ liên kết ticket Hỗ Trợ IT đã huỷ/không còn tồn tại trên các việc cần làm',
      actionBy: 'system', actionByName: 'Hệ Thống (Tự Động)', actionAt: nowVN()
    });
  }
  return item;
}

// ===================== ĐỒNG PHỤC (module con của Hành Chính) =====================
// Hành Chính (uniformManage) tạo "Kỳ Cấp Phát" (uniformPeriods, đi qua engine chung ở
// lib/createValidation.js) phân bổ đồng phục xuống 1 hoặc nhiều siêu thị. Mỗi siêu thị có 1 Giám Đốc
// (uniformStoreManage, phạm vi = ĐÚNG phòng ban của họ, user.dept = tên siêu thị) tự xác nhận đã nhận
// phần phân bổ của mình (confirmUniformAllocation) rồi cấp phát cho nhân viên (buildUniformIssuance) —
// hành động cấp phát của giám đốc CHÍNH LÀ xác nhận, không cần nhân viên thao tác gì thêm. "Kho đồng
// phục" KHÔNG lưu thành bảng tồn kho riêng (tránh 2 nguồn ghi lệch nhau) mà LUÔN tính lại từ 2 nguồn:
// tổng đã CONFIRMED trong uniformPeriods.allocations trừ tổng đã ghi trong uniformIssuances — dùng
// chung 1 hàm computeUniformStock() cho cả bước kiểm tra tồn kho lúc cấp phát lẫn màn hình xem kho.
function canManageUniform(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformManage);
}
function canManageUniformStore(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformStoreManage);
}

// allPeriods: toàn bộ uniformPeriods (đọc từ collection uniformPeriods). allIssuances/allAdjustments:
// toàn bộ uniformIssuances/uniformStockAdjustments CỦA ĐÚNG siêu thị (caller tự lọc theo dept trước khi
// gọi, tránh đọc thừa). allAdjustments có thể bỏ trống (backward-compat) — hong/huy/recalled mặc định 0.
// Trả về Map key `${name}|||${size}` -> { name, size, allocated, issued, recalled, hong, huy, stock }.
// "issued" giữ nguyên Ý NGHĨA CŨ (tổng đã cấp CỘNG DỒN mọi thời điểm, không trừ thu hồi — khớp số liệu
// báo cáo "tổng SL đã cấp" ở renderUniformReportExtra()). "recalled" = đã thu hồi lại từ nhân viên
// (uniformStockAdjustments.source === 'EMPLOYEE', bất kể kết quả sau thu hồi là gì) — dùng để TRỪ RA
// khỏi "issued" khi tính "stock" (hàng thu hồi coi như không còn nằm ở nhân viên nữa). "hong"/"huy" =
// đã báo hỏng/hủy/mất CỘNG DỒN cả 2 nguồn: trực tiếp từ tồn kho (source='STOCK') lẫn phát hiện lúc thu
// hồi từ nhân viên (source='EMPLOYEE', outcome='HONG'/'HUY'/'MAT') — các trường hợp này đều làm mất số
// lượng thật, không phân biệt trong công thức tồn kho. mat CHỈ phát sinh từ source='EMPLOYEE' (đồ đã
// cấp cho nhân viên bị thất lạc — không có khái niệm "mất" cho hàng còn nằm trong kho chưa cấp, xem
// validOutcomes ở buildUniformStockAdjustment() bên dưới). "transferOut"/"transferIn" (Phase 2) = tổng
// SL đã ĐIỀU CHUYỂN đi/nhận về qua uniformTransfers ĐÃ APPROVED (xem buildUniformTransfer()/
// approveUniformTransfer() bên dưới) — tham số cuối `allApprovedTransfers` TUỲ CHỌN (backward-compat,
// bỏ trống -> coi như 0, không ảnh hưởng caller nào chưa truyền). Công thức:
// stock = allocated - (issued - recalled) - hong - huy - mat - transferOut + transferIn.
function computeUniformStock(allPeriods, storeDept, allIssuances, allAdjustments, allApprovedTransfers) {
  const stock = new Map();
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const bump = (name, size, field, qty) => {
    const key = keyOf(name, size);
    if (!stock.has(key)) stock.set(key, { name, size: size || '', allocated: 0, issued: 0, recalled: 0, hong: 0, huy: 0, mat: 0, transferOut: 0, transferIn: 0 });
    stock.get(key)[field] += qty;
  };
  for (const period of allPeriods || []) {
    for (const alloc of period.allocations || []) {
      if (alloc.dept !== storeDept || alloc.status !== 'CONFIRMED') continue;
      for (const it of alloc.items || []) bump(it.name, it.size, 'allocated', it.qty);
    }
  }
  for (const issuance of allIssuances || []) {
    if (issuance.dept !== storeDept) continue;
    for (const it of issuance.items || []) bump(it.name, it.size, 'issued', it.qty);
  }
  for (const t of allApprovedTransfers || []) {
    // Mô hình "hàng đang vận chuyển" (quyết định người dùng thực tế, thay thế mô hình cũ chuyển ngay lúc
    // duyệt): APPROVED = Hành Chính đã duyệt, hàng đã XUẤT khỏi kho nguồn (transferOut tính ngay) nhưng
    // CHƯA vào kho đích — kho đích chỉ tăng (transferIn) khi Giám Đốc Siêu Thị đích tự bấm "Xác nhận đã
    // nhận hàng" (receiveUniformTransfer() bên dưới), status chuyển RECEIVED. Tránh đếm 2 lần ở cả 2 kho
    // trong lúc hàng "trên đường đi", đúng thực tế vận hành (có thể thất lạc/sai lệch khi vận chuyển).
    if (t.status !== 'APPROVED' && t.status !== 'RECEIVED') continue; // caller nên tự lọc trước, kiểm tra lại đây cho chắc
    if (t.sourceDept === storeDept) bump(t.itemName, t.size, 'transferOut', t.qty);
    if (t.targetDept === storeDept && t.status === 'RECEIVED') bump(t.itemName, t.size, 'transferIn', t.qty);
  }
  for (const adj of allAdjustments || []) {
    if (adj.dept !== storeDept) continue;
    const lossField = { HONG: 'hong', HUY: 'huy', MAT: 'mat' }[adj.outcome];
    for (const it of adjustmentItems(adj)) {
      if (adj.source === 'EMPLOYEE') bump(it.name, it.size, 'recalled', it.qty);
      if (lossField) bump(it.name, it.size, lossField, it.qty);
    }
  }
  for (const row of stock.values()) row.stock = row.allocated - (row.issued - row.recalled) - row.hong - row.huy - row.mat - row.transferOut + row.transferIn;
  return stock;
}

// Tách "tồn kho" (computeUniformStock() ở trên) thành 2 nhóm: "mới" (newStock, chưa từng cấp cho ai)
// và "đã sử dụng" (usedStock, đã từng cấp rồi được thu hồi TỐT về kho — outcome TON) — CHỈ phục vụ
// hiển thị (Kho/Tổng Quan) + quyết định thứ tự ưu tiên khi cấp phát (quyết định người dùng thực tế: ưu
// tiên xài hàng "đã sử dụng" trước để không mở lố hàng mới khi còn đồ cũ tốt — vì đồng phục không có mã
// từng cái riêng để theo dõi vật lý, "ưu tiên" ở đây nghĩa là hàm này LUÔN trừ usedStock trước khi trừ
// newStock lúc có 1 lượt cấp phát, chứ không có thao tác chọn tay). newStock + usedStock LUÔN bằng đúng
// row.stock của computeUniformStock() (cùng công thức, chỉ tách nguồn) — KHÔNG thể suy ra bằng cách
// cộng dồn tổng như computeUniformStock(), vì phần "ai lấy từ pool nào" phụ thuộc trình tự trước-sau
// thực tế, nên phải gộp mọi sự kiện liên quan (alloc CONFIRMED/issuance/adjustment/transfer APPROVED)
// của ĐÚNG siêu thị, sắp theo mốc thời gian (confirmedAt/createdAt/approvedAt, parse bằng
// parseVNDateTime() — nowVN() không sort được bằng so sánh chuỗi), rồi phát lại tuần tự:
//   - Alloc CONFIRMED, Transfer APPROVED (đến)   -> cộng newStock (hàng mới nhận, chưa ai đụng tới)
//   - Transfer APPROVED (đi)                     -> trừ newStock (giả định điều chuyển luôn là hàng
//                                                    mới, không điều chuyển hàng đã cấp-thu hồi)
//   - Issuance                                   -> trừ usedStock TRƯỚC, hết mới trừ newStock
//   - Adjustment EMPLOYEE/TON (thu hồi tốt)      -> cộng usedStock
//   - Adjustment EMPLOYEE/HONG|HUY|MAT           -> không phát sự kiện (hàng thu hồi hỏng/mất, không
//                                                    hoàn lại pool nào — khớp computeUniformStock(),
//                                                    net 0 trên tổng "stock")
//   - Adjustment STOCK (báo Hỏng/Hủy trực tiếp)  -> trừ newStock TRƯỚC (giả định phát hiện lỗi ở hàng
//                                                    mới nhận dễ hơn), tràn thì trừ tiếp usedStock
function computeUniformStockBreakdown(allPeriods, storeDept, allIssuances, allAdjustments, allApprovedTransfers) {
  const pools = new Map();
  const events = [];
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const getPool = (name, size) => {
    const key = keyOf(name, size);
    if (!pools.has(key)) pools.set(key, { name, size: size || '', newStock: 0, usedStock: 0 });
    return pools.get(key);
  };
  const timeOf = (str) => { const d = parseVNDateTime(str); return d ? d.getTime() : 0; };

  for (const period of allPeriods || []) {
    for (const alloc of period.allocations || []) {
      if (alloc.dept !== storeDept || alloc.status !== 'CONFIRMED') continue;
      // Dùng alloc.id (Date.now() lúc TẠO kỳ, đơn vị mili-giây) thay vì parse alloc.confirmedAt
      // (nowVN(), chỉ CHÍNH XÁC TỚI GIÂY) — 2 sự kiện trong cùng 1 giây (rất dễ xảy ra khi cấp phát/
      // thu hồi liên tiếp nhanh) sẽ không phân biệt được trước-sau nếu chỉ dựa vào chuỗi nowVN(), làm
      // sai lệch thứ tự "ai lấy từ pool nào". alloc.id luôn được tạo TRƯỚC bất kỳ issuance/adjustment
      // nào tham chiếu tới nó (không thể cấp/thu hồi trước khi phân bổ được xác nhận), nên dùng làm mốc
      // vẫn đúng thứ tự tương đối dù không phản ánh chính xác THỜI ĐIỂM xác nhận.
      const t = alloc.id;
      for (const it of alloc.items || []) events.push({ t, type: 'ALLOC', name: it.name, size: it.size, qty: it.qty });
    }
  }
  for (const issuance of allIssuances || []) {
    if (issuance.dept !== storeDept) continue;
    const t = issuance.id; // id = Date.now() (mili-giây) — xem giải thích ở nhánh ALLOC bên trên
    for (const it of issuance.items || []) events.push({ t, type: 'ISSUE', name: it.name, size: it.size, qty: it.qty });
  }
  for (const adj of allAdjustments || []) {
    if (adj.dept !== storeDept) continue;
    const t = adj.id; // id = Date.now() (mili-giây) — xem giải thích ở nhánh ALLOC bên trên
    if (adj.source === 'EMPLOYEE' && adj.outcome === 'TON') {
      for (const it of adjustmentItems(adj)) events.push({ t, type: 'RETURN_GOOD', name: it.name, size: it.size, qty: it.qty });
    } else if (adj.source === 'STOCK') {
      for (const it of adjustmentItems(adj)) events.push({ t, type: 'STOCK_LOSS', name: it.name, size: it.size, qty: it.qty });
    }
  }
  for (const tr of allApprovedTransfers || []) {
    // Cùng mô hình "hàng đang vận chuyển" ở computeUniformStock() — TRANSFER_OUT phát ngay lúc duyệt
    // (approvedAt), TRANSFER_IN chỉ phát khi đích đã xác nhận nhận (receivedAt), KHÔNG còn dùng chung
    // approvedAt cho cả 2 phía như trước.
    if (tr.status !== 'APPROVED' && tr.status !== 'RECEIVED') continue;
    if (tr.sourceDept === storeDept) events.push({ t: timeOf(tr.approvedAt), type: 'TRANSFER_OUT', name: tr.itemName, size: tr.size, qty: tr.qty });
    if (tr.targetDept === storeDept && tr.status === 'RECEIVED') events.push({ t: timeOf(tr.receivedAt), type: 'TRANSFER_IN', name: tr.itemName, size: tr.size, qty: tr.qty });
  }

  events.sort((a, b) => a.t - b.t);
  for (const ev of events) {
    const pool = getPool(ev.name, ev.size);
    if (ev.type === 'ALLOC' || ev.type === 'TRANSFER_IN') {
      pool.newStock += ev.qty;
    } else if (ev.type === 'TRANSFER_OUT') {
      pool.newStock -= ev.qty;
    } else if (ev.type === 'RETURN_GOOD') {
      pool.usedStock += ev.qty;
    } else if (ev.type === 'ISSUE') {
      const fromUsed = Math.min(ev.qty, pool.usedStock);
      pool.usedStock -= fromUsed;
      pool.newStock -= (ev.qty - fromUsed);
    } else if (ev.type === 'STOCK_LOSS') {
      const fromNew = Math.min(ev.qty, pool.newStock);
      pool.newStock -= fromNew;
      pool.usedStock -= (ev.qty - fromNew);
    }
  }
  return pools;
}

// Số lượng 1 nhân viên ĐANG THỰC SỰ GIỮ (đã cấp trừ đi phần đã thu hồi lại của riêng người đó) — dùng để
// chặn thu hồi vượt quá số đang giữ. allIssuancesOfStore/allAdjustmentsOfStore: đã lọc theo dept (giống
// tham số computeUniformStock() ở trên). Trả về Map `${name}|||${size}` -> qty đang giữ.
function computeEmployeeUniformHolding(employeeUsername, allIssuancesOfStore, allAdjustmentsOfStore) {
  const held = new Map();
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const bump = (name, size, delta) => {
    const key = keyOf(name, size);
    held.set(key, (held.get(key) || 0) + delta);
  };
  for (const issuance of allIssuancesOfStore || []) {
    if (issuance.employeeUsername !== employeeUsername) continue;
    for (const it of issuance.items || []) bump(it.name, it.size, it.qty);
  }
  for (const adj of allAdjustmentsOfStore || []) {
    if (adj.source !== 'EMPLOYEE' || adj.employeeUsername !== employeeUsername) continue;
    for (const it of adjustmentItems(adj)) bump(it.name, it.size, -it.qty);
  }
  return held;
}

// Số lượng ĐANG THỰC SỰ GIỮ của MỌI nhân viên tại 1 siêu thị, gộp theo (nhân viên, tên, size) — dùng
// để dựng bảng "Đồng Phục Nhân Viên Đang Giữ" phía client (nguồn cho 3 nút Thu Hồi/Báo Hỏng/Báo Mất
// theo từng dòng, xem public/index.html). Cùng công thức với computeEmployeeUniformHolding() ở trên,
// chỉ khác là quét TẤT CẢ nhân viên cùng lúc thay vì lọc theo 1 người.
function computeAllEmployeeUniformHoldings(allIssuancesOfStore, allAdjustmentsOfStore) {
  const held = new Map();
  const keyOf = (empUsername, name, size) => `${empUsername}|||${name}|||${size || ''}`;
  const bump = (empUsername, empName, name, size, delta) => {
    const key = keyOf(empUsername, name, size);
    if (!held.has(key)) held.set(key, { employeeUsername: empUsername, employeeName: empName, name, size: size || '', held: 0 });
    held.get(key).held += delta;
  };
  for (const issuance of allIssuancesOfStore || []) {
    for (const it of issuance.items || []) bump(issuance.employeeUsername, issuance.employeeName, it.name, it.size, it.qty);
  }
  for (const adj of allAdjustmentsOfStore || []) {
    if (adj.source !== 'EMPLOYEE') continue;
    for (const it of adjustmentItems(adj)) bump(adj.employeeUsername, adj.employeeName, it.name, it.size, -it.qty);
  }
  return Array.from(held.values()).filter(r => r.held > 0);
}

// canApproveUniform — quyền duyệt chung của Đồng Phục (DÙNG CHUNG cho Điều Chuyển Kho, xem
// canApproveUniformTransfer() bên dưới). Trước đây còn gác thêm "Duyệt Kỳ Cấp Phát" (tab "Kỳ Cấp Phát"
// cũ) — đã GỠ (12/2026, theo yêu cầu người dùng xoá hẳn tab đó) cùng với approveUniformPeriod()/
// rejectUniformPeriod()/assertNotSelfDecidingUniformPeriod()/editUniformPeriod()/confirmUniformAllocation()
// (OLD, khác hẳn uniformReg.prepareConfirmAllocation() — lib/uniformCentralRegistration.js, vẫn còn và
// không liên quan). uniformManage GỘP thêm năng lực này từ trước, giữ nguyên không đổi.
// 11/2026: đã bỏ `user?.perms?.admin ||` — admin phải có đúng uniformApprove/uniformManage mới duyệt được.
function canApproveUniform(user) {
  return !!(user?.perms?.uniformApprove || user?.perms?.uniformManage);
}

// ===== SKU đồng phục (Phase 2) — sinh 1 LẦN DUY NHẤT cho mỗi (tên, size), TÁI SỬ DỤNG mãi mãi sau đó,
// bất kể siêu thị/kỳ nào xác nhận trước. Bỏ dấu tiếng Việt cùng tinh thần generateHcrcCode()
// (public/index.html) nhưng KHÔNG dùng ngày tạo làm tiền tố (SKU không gắn với 1 lần xác nhận cụ thể) —
// số thứ tự đếm theo TỔNG số SKU đã sinh trong toàn bộ danh mục tới thời điểm này (giống nguyên lý đếm
// bản ghi hiện có +1 của computeNextHcrcSeq(), không cần bảng đếm riêng). Định dạng:
// {VIẾT-TẮT-KHÔNG-DẤU}-{SIZE}-{số thứ tự 4 số}, vd "Áo sơ mi" + size L -> "AOSOMI-L-0007".
function stripVietnameseDiacritics(str) {
  return String(str || '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function abbreviateUniformItemName(name) {
  const clean = stripVietnameseDiacritics(name).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return (clean || 'SP').slice(0, 15);
}
function computeNextUniformSkuSeq(catalog) {
  let count = 0;
  for (const entry of catalog || []) count += Object.keys(entry.codesBySize || {}).length;
  return count + 1;
}
function generateUniformSkuCode(name, size, catalog) {
  const abbr = abbreviateUniformItemName(name);
  const seq = computeNextUniformSkuSeq(catalog);
  return `${abbr}-${String(size || '').trim().toUpperCase() || 'X'}-${String(seq).padStart(4, '0')}`;
}
// Đảm bảo MỌI (name, size) trong `items` đã có SKU trong `catalog` — sinh mới nếu còn thiếu, TÁI SỬ
// DỤNG nếu đã có (dù được sinh lúc xác nhận ở siêu thị khác/kỳ khác trước đó). Mutate THẲNG `catalog`
// (mảng đọc dưới khoá withLockedAppDataValue('uniformCatalog', ...) ở routes/records.js) — không tự đọc
// /ghi gì, caller chịu trách nhiệm khoá+lưu. Mặt hàng không còn trong danh mục (đã bị xoá sau khi phân
// bổ) thì bỏ qua, không chặn việc xác nhận chỉ vì thiếu SKU.
function backfillUniformSkuCodes(items, catalog) {
  let changed = false;
  for (const it of items || []) {
    const entry = (catalog || []).find(c => c.name === it.name);
    if (!entry) continue;
    if (!entry.codesBySize) entry.codesBySize = {};
    const size = it.size || '';
    if (entry.codesBySize[size]) continue;
    entry.codesBySize[size] = generateUniformSkuCode(it.name, size, catalog);
    changed = true;
  }
  return changed;
}

// Xây (KHÔNG ghi) 1 bản ghi uniformIssuances mới — caller (routes/records.js) đọc trước toàn bộ
// uniformPeriods + uniformIssuances CỦA ĐÚNG SIÊU THỊ NÀY, bọc quanh bằng withAppLock('uniform_store:'
// + user.dept, ...) để 2 lượt cấp phát gần như đồng thời cùng 1 siêu thị không cùng vượt tồn kho (đọc
// xong-tính-ghi phải nguyên tử theo TỪNG siêu thị, không cần khoá toàn app vì các siêu thị độc lập nhau).
// allAdjustmentsOfStore: BẮT BUỘC truyền (cùng khuôn buildUniformStockAdjustment() bên dưới) — trước
// đây chỗ này truyền cứng `null` cho computeUniformStock(), nghĩa là tồn kho lúc cấp phát BỎ QUA toàn
// bộ hàng đã báo hỏng/hủy/mất và phần đã thu hồi từ nhân viên: giám đốc siêu thị vẫn cấp được món đã
// không còn trong kho, số liệu server lệch hẳn với màn hình Kho ở client (public/index.html đã trừ
// adjustments từ đầu). Tính đúng = cùng 1 công thức với mọi nơi khác đọc tồn kho.
function buildUniformIssuance(user, payload, allPeriods, allIssuancesOfStore, allAdjustmentsOfStore, usersList, allApprovedTransfers, formTemplates) {
  if (!canManageUniformStore(user)) throw new HttpError(403, 'Bạn không có quyền cấp phát đồng phục');
  const employeeUsername = String(payload?.employeeUsername || '').trim();
  const employee = (usersList || []).find(u => u.username === employeeUsername && u.active !== false);
  if (!employee) throw new HttpError(400, 'Không tìm thấy nhân viên này (hoặc tài khoản đã bị khoá)');
  if (employee.dept !== user.dept) throw new HttpError(400, 'Chỉ cấp phát được cho nhân viên thuộc siêu thị của bạn');

  // Gộp dòng trùng món + size trước khi so tồn: so từng dòng riêng thì 4 + 2 vẫn lọt khi kho chỉ còn 5.
  const items = [];
  for (const it of sanitizeUniformItems(payload?.items)) {
    const same = items.find(x => x.name === it.name && x.size === it.size);
    if (same) same.qty += it.qty; else items.push(it);
  }
  const stock = computeUniformStock(allPeriods, user.dept, allIssuancesOfStore, allAdjustmentsOfStore, allApprovedTransfers);
  for (const it of items) {
    const row = stock.get(`${it.name}|||${it.size || ''}`);
    const available = row ? row.stock : 0;
    if (it.qty > available) {
      throw new HttpError(409, `Không đủ tồn kho "${it.name}"${it.size ? ` (size ${it.size})` : ''}: còn ${available}, cần cấp ${it.qty}`);
    }
  }

  validateRequiredCustomData(payload?.customData, formTemplates, 'UNIFORM_ISSUE');

  return {
    id: Date.now(), code: '', // mã do route gán (lib/uniformSlip.js), không nhận từ client
    dept: user.dept, deptName: user.dept,
    creator: user.username, creatorName: user.name,
    employeeUsername: employee.username, employeeName: employee.name,
    items,
    note: (payload?.note || '').trim().slice(0, 500),
    customData: payload?.customData && typeof payload.customData === 'object' ? payload.customData : {},
    createdAt: nowVN(),
    // ackStatus (mới): cấp phát xong KHÔNG còn coi là hoàn tất ngay — nhân viên phải tự bấm "Xác nhận đã
    // nhận" (acknowledgeUniformIssuance() bên dưới). CHỈ là xác nhận đã nhận, KHÔNG chặn/ảnh hưởng tính
    // tồn kho hay số đang giữ (computeUniformStock()/computeAllEmployeeUniformHoldings() không đổi, vẫn
    // tính ngay lúc cấp phát như trước) — đây thuần là 1 bước xác nhận nghiệp vụ bổ sung.
    ackStatus: 'PENDING_ACK', ackAt: null, ackByName: null
  };
}

// Nhân viên tự xác nhận ĐÃ NHẬN đúng phiếu cấp phát của MÌNH — xác thực lại quyền ở server (không tin
// client, mirror style acceptTask() ~2545): chỉ đúng employeeUsername mới gọi được (403 nếu không phải
// mình), chặn nếu đã ACKNOWLEDGED rồi (409). Không đổi gì khác của phiếu (items/tồn kho không phụ thuộc
// bước này).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây CHỈ đúng employeeUsername mới xác nhận được —
// nhân viên đã nghỉ việc/tài khoản bị khoá (active:false) TRƯỚC KHI kịp bấm "Xác nhận đã nhận" thì
// phiếu treo vĩnh viễn ở PENDING_ACK, không ai xử lý được nữa (kể cả admin quản lý kho). Nay cho phép
// canManageUniformStore(user) xác nhận HỘ, NHƯNG chỉ khi nhân viên đó đã inactive (usersList do CALLER
// truyền vào để tra — active vẫn còn thì bắt buộc đúng tự nhân viên bấm, giữ nguyên hành vi cũ).
function acknowledgeUniformIssuance(user, item, usersList) {
  const isOwner = item && item.employeeUsername === user.username;
  const isStoreManager = canManageUniformStore(user);
  if (!isOwner && !isStoreManager) {
    throw new HttpError(403, 'Bạn chỉ xác nhận được phiếu cấp phát của chính mình');
  }
  if (!isOwner && isStoreManager) {
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Thấp): nhánh "xác nhận hộ" này KHÔNG hề đối chiếu siêu
    // thị — quản lý kho của siêu thị A xác nhận hộ được phiếu cấp phát của siêu thị B (chỉ cần biết id
    // phiếu), khác hẳn 2 hàm chị em cùng module vốn luôn khoá theo user.dept
    // (confirmUniformAllocation(): `alloc.dept !== user.dept`; buildUniformIssuance():
    // `employee.dept !== user.dept`). Admin vẫn đi xuyên siêu thị được — đây là lối thoát cuối cùng cho
    // phiếu treo khi cả nhân viên LẪN quản lý kho của siêu thị đó đều không còn tài khoản hoạt động.
    if (!user.perms?.admin && item.dept !== user.dept) {
      throw new HttpError(403, 'Bạn chỉ xác nhận hộ được phiếu cấp phát của siêu thị mình');
    }
    const employee = (usersList || []).find(u => u.username === item.employeeUsername);
    if (employee && employee.active !== false) {
      throw new HttpError(403, 'Nhân viên nhận phiếu này vẫn đang hoạt động — chỉ chính nhân viên mới tự xác nhận được');
    }
  }
  if (item.ackStatus === 'ACKNOWLEDGED') {
    throw new HttpError(409, 'Phiếu này đã được xác nhận trước đó');
  }
  item.ackStatus = 'ACKNOWLEDGED';
  item.ackAt = nowVN();
  item.ackByName = isOwner ? user.name : `${user.name} (xác nhận hộ, nhân viên đã nghỉ việc)`;
  return item;
}

// Xây (KHÔNG ghi) 1 bản ghi uniformStockAdjustments mới — báo Hỏng/Hủy trực tiếp từ tồn kho (source=
// 'STOCK', outcome chỉ 'HONG' hoặc 'HUY') hoặc thu hồi lại từ 1 nhân viên (source='EMPLOYEE', outcome
// 'TON' = về lại tồn kho, hoặc 'HONG'/'HUY' = phát hiện hỏng/hủy lúc thu hồi). Chỉ Giám Đốc Siêu Thị
// (canManageUniformStore) thực hiện, PHẠM VI CHÍNH SIÊU THỊ MÌNH — cùng khoá 'uniform_store:'+user.dept
// với buildUniformIssuance() để 2 thao tác gần như đồng thời không cùng vượt tồn/vượt số đang giữ.
// Lý do (reason) BẮT BUỘC theo yêu cầu nghiệp vụ (không cho để trống).
// formTemplates (tham số MỚI, tuỳ chọn — LỖI ĐÃ VÁ đợt audit chuyên sâu mới, mức Trung bình): "Trường Bổ
// Sung" cấu hình được cho UNIFORM_ADJUST_STOCK/UNIFORM_ADJUST_EMPLOYEE ở màn admin 📋 Biểu Mẫu nhưng
// trước đây hàm này không đọc/validate/lưu payload.customData — dead config, mirror ĐÚNG khuôn
// buildUniformIssuance()/buildUniformTransfer() ở trên.
function buildUniformStockAdjustment(user, payload, allPeriods, allIssuancesOfStore, allAdjustmentsOfStore, usersList, allApprovedTransfers, formTemplates) {
  if (!canManageUniformStore(user)) throw new HttpError(403, 'Bạn không có quyền thao tác này');

  const source = String(payload?.source || '').trim().toUpperCase();
  if (source !== 'STOCK' && source !== 'EMPLOYEE') throw new HttpError(400, 'Nguồn thao tác không hợp lệ');

  const outcome = String(payload?.outcome || '').trim().toUpperCase();
  // MAT (làm mất) CHỈ áp dụng cho source EMPLOYEE — đồ đã cấp cho nhân viên bị thất lạc; hàng còn nằm
  // trong kho (source STOCK) chưa từng ra khỏi kho thì không có khái niệm "làm mất", chỉ Hỏng/Hủy.
  const validOutcomes = source === 'EMPLOYEE' ? ['TON', 'HONG', 'HUY', 'MAT'] : ['HONG', 'HUY'];
  if (!validOutcomes.includes(outcome)) throw new HttpError(400, 'Kết quả thao tác không hợp lệ');

  // Thu hồi theo phiếu gửi items[] (nhiều món); hàng trong kho gửi 1 món ở itemName/size/qty.
  const rawItems = Array.isArray(payload?.items) ? payload.items : [{ name: payload?.itemName, size: payload?.size, qty: payload?.qty }];
  const merged = new Map();
  for (const it of rawItems.slice(0, 200)) {
    const name = String(it?.name || '').trim().slice(0, 200);
    const size = String(it?.size || '').trim().slice(0, 30);
    const qty = Math.floor(Number(it?.qty));
    if (!name) throw new HttpError(400, 'Thiếu tên mặt hàng');
    if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Số lượng phải lớn hơn 0');
    const key = `${name}|||${size}`;
    if (merged.has(key)) merged.get(key).qty += qty; else merged.set(key, { name, size, qty });
  }
  const items = [...merged.values()];
  if (!items.length) throw new HttpError(400, 'Vui lòng nhập số lượng cho ít nhất 1 mặt hàng');

  const reason = String(payload?.reason || '').trim().slice(0, 500);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do');

  const modKey = source === 'EMPLOYEE' ? 'UNIFORM_ADJUST_EMPLOYEE' : 'UNIFORM_ADJUST_STOCK';
  validateRequiredCustomData(payload?.customData, formTemplates, modKey);
  const customData = payload?.customData && typeof payload.customData === 'object' ? payload.customData : {};

  const record = {
    id: Date.now(),
    dept: user.dept, deptName: user.dept,
    creator: user.username, creatorName: user.name,
    source, outcome, items,
    // itemName/size/qty: giữ cho nhật ký và nơi hiển thị gọn; số liệu luôn tính theo items.
    itemName: items.length === 1 ? items[0].name : items.map(it => `${it.name}${it.size ? ` (${it.size})` : ''} x${it.qty}`).join(', ').slice(0, 500),
    size: items.length === 1 ? items[0].size : '',
    qty: items.reduce((sum, it) => sum + it.qty, 0),
    reason,
    customData,
    createdAt: nowVN()
  };

  if (source === 'STOCK') {
    const stock = computeUniformStock(allPeriods, user.dept, allIssuancesOfStore, allAdjustmentsOfStore, allApprovedTransfers);
    for (const it of items) {
      const available = stock.get(`${it.name}|||${it.size}`)?.stock || 0;
      if (it.qty > available) {
        throw new HttpError(409, `Không đủ tồn kho "${it.name}"${it.size ? ` (size ${it.size})` : ''}: còn ${available}, cần báo ${it.qty}`);
      }
    }
    return record;
  }

  // source === 'EMPLOYEE'
  // Theo PHIẾU CẤP PHÁT (issuanceId): siêu thị đã cấp luôn thu hồi được, kể cả nhân viên đã nghỉ (tài khoản
  // khoá) hoặc đã chuyển siêu thị khác — phiếu gốc chính là căn cứ, không cần tài khoản còn hiệu lực.
  const holdingText = (it, held, where) => `${where} ${held} "${it.name}"${it.size ? ` (size ${it.size})` : ''}, không thể thu hồi ${it.qty}`;
  if (payload?.issuanceId !== undefined && payload.issuanceId !== null) {
    const issuance = (allIssuancesOfStore || []).find(x => x.id === Number(payload.issuanceId) && x.dept === user.dept);
    if (!issuance) throw new HttpError(404, 'Không tìm thấy phiếu cấp phát này ở siêu thị của bạn');
    const slip = computeSlipHoldings(allIssuancesOfStore, allAdjustmentsOfStore, issuance.employeeUsername).find(s => s.issuance.id === issuance.id);
    for (const it of items) {
      const held = slip.items.find(r => r.name === it.name && r.size === it.size)?.held || 0;
      if (it.qty > held) throw new HttpError(409, holdingText(it, held, `Phiếu ${issuance.code || `#${issuance.id}`} chỉ còn giữ`));
    }
    record.issuanceId = issuance.id;
    record.issuanceCode = issuance.code || '';
    record.employeeUsername = issuance.employeeUsername;
    record.employeeName = (usersList || []).find(u => u.username === issuance.employeeUsername)?.name || issuance.employeeName;
  } else {
    // Trình duyệt còn mở bản cũ (chưa biết chọn phiếu): giữ nguyên cách kiểm tra cũ theo tổng số đang giữ.
    const employeeUsername = String(payload?.employeeUsername || '').trim();
    const employee = (usersList || []).find(u => u.username === employeeUsername && u.active !== false);
    if (!employee) throw new HttpError(400, 'Không tìm thấy nhân viên này (hoặc tài khoản đã bị khoá)');
    if (employee.dept !== user.dept) throw new HttpError(400, 'Chỉ thu hồi được của nhân viên thuộc siêu thị của bạn');
    const holding = computeEmployeeUniformHolding(employeeUsername, allIssuancesOfStore, allAdjustmentsOfStore);
    for (const it of items) {
      const held = holding.get(`${it.name}|||${it.size}`) || 0;
      if (it.qty > held) throw new HttpError(409, holdingText(it, held, 'Nhân viên chỉ đang giữ'));
    }
    record.employeeUsername = employee.username;
    record.employeeName = employee.name;
  }
  // ackStatus (12/2026, theo yêu cầu "Phiếu Thu Hồi Đồng Phục Từ Nhân Viên") — mirror ĐÚNG khuôn
  // uniformIssuances.ackStatus ở buildUniformIssuance()/acknowledgeUniformIssuance() ngay trên: thao tác
  // thu hồi CHƯA coi là hoàn tất ngay, nhân viên bị thu hồi phải tự bấm "Xác nhận đã trả" (hoặc Giám Đốc
  // Siêu Thị xác nhận hộ nếu nhân viên đã nghỉ việc, xem acknowledgeUniformStockAdjustment() bên dưới).
  // CHỈ áp dụng cho source='EMPLOYEE' (thu hồi từ 1 người cụ thể) — source='STOCK' (báo Hỏng/Hủy thẳng
  // từ kho, không liên quan nhân viên nào) KHÔNG có field này, giữ nguyên không đổi.
  record.ackStatus = 'PENDING_ACK'; record.ackAt = null; record.ackByName = null;
  // Giám đốc tự xác nhận ngay lúc tạo (v33.68): nhân viên nghỉ việc thường không vào xác nhận nữa. Thu hồi đồ còn tốt thì dùng được cho mọi nhân viên;
  // báo hỏng, hủy, mất có thể dính tới bồi thường nên chỉ khi tài khoản nhân viên đã khoá.
  if (payload?.selfConfirm === true) {
    const target = (usersList || []).find(u => u.username === record.employeeUsername);
    if (outcome !== 'TON' && target && target.active !== false) throw new HttpError(403, 'Báo hỏng, hủy, mất của nhân viên đang làm việc thì nhân viên phải tự xác nhận');
    Object.assign(record, { ackStatus: 'ACKNOWLEDGED', ackAt: record.createdAt, ackByName: `${user.name} (giám đốc tự xác nhận)`, selfConfirmed: true });
  }
  return record;
}

// Nhân viên tự xác nhận ĐÃ TRẢ đúng mặt hàng bị thu hồi của MÌNH — mirror CHÍNH XÁC
// acknowledgeUniformIssuance() ngay trên (cùng quy tắc: tự xác nhận, hoặc Giám Đốc Siêu Thị xác nhận hộ
// khi nhân viên đã nghỉ việc/khoá tài khoản). CHỈ áp dụng bản ghi source='EMPLOYEE' — bản ghi
// source='STOCK' không có employeeUsername/ackStatus nên luôn bị chặn ở đây.
function acknowledgeUniformStockAdjustment(user, item, usersList) {
  if (!item || item.source !== 'EMPLOYEE') {
    throw new HttpError(400, 'Chỉ áp dụng cho thao tác thu hồi từ nhân viên');
  }
  const isOwner = item.employeeUsername === user.username;
  const isStoreManager = canManageUniformStore(user);
  let working = false;
  if (!isOwner && !isStoreManager) {
    throw new HttpError(403, 'Bạn chỉ xác nhận được phiếu thu hồi của chính mình');
  }
  if (!isOwner && isStoreManager) {
    if (!user.perms?.admin && item.dept !== user.dept) {
      throw new HttpError(403, 'Bạn chỉ xác nhận hộ được phiếu thu hồi của siêu thị mình');
    }
    // v33.73: thu hồi đồ còn tốt (TON) thì giám đốc xác nhận thay được cả khi nhân viên còn làm, cùng quy tắc lúc tạo phiếu.
    // Hỏng, hủy, mất có thể dính tới bồi thường nên vẫn chờ nhân viên, trừ khi tài khoản đã khoá.
    const employee = (usersList || []).find(u => u.username === item.employeeUsername);
    working = !!employee && employee.active !== false;
    if (working && item.outcome !== 'TON') {
      throw new HttpError(403, 'Nhân viên vẫn đang hoạt động: báo hỏng, hủy, mất thì chỉ chính nhân viên mới xác nhận được');
    }
  }
  if (item.ackStatus === 'ACKNOWLEDGED') {
    throw new HttpError(409, 'Phiếu này đã được xác nhận trước đó');
  }
  item.ackStatus = 'ACKNOWLEDGED';
  item.ackAt = nowVN();
  item.ackByName = isOwner ? user.name : `${user.name} (${working ? 'giám đốc tự xác nhận' : 'xác nhận hộ, nhân viên đã nghỉ việc'})`;
  if (!isOwner) item.selfConfirmed = true;
  return item;
}

// ===== Điều Chuyển Kho Giữa Các Siêu Thị (uniformTransfers, Phase 2 + mô hình "hàng đang vận chuyển") =====
// Giám Đốc Siêu Thị NGUỒN (canManageUniformStore) tự yêu cầu điều chuyển 1 mặt hàng+size sang 1 siêu
// thị KHÁC — DÙNG CHUNG quyền duyệt uniformApprove với kỳ cấp phát (canApproveUniform() ở trên, đã xác
// nhận với người dùng — KHÔNG tạo quyền riêng). Vòng đời 3 bước (quyết định người dùng thực tế, thay
// thế mô hình cũ 2 bước "duyệt xong là xong"):
//   PENDING_APPROVAL -> APPROVED (Hành Chính/uniformApprove duyệt — kho NGUỒN giảm NGAY, hàng coi như đã
//                        xuất kho "đang vận chuyển"; kho ĐÍCH CHƯA tăng) -> RECEIVED (Giám Đốc Siêu Thị
//                        ĐÍCH tự bấm "Xác nhận đã nhận hàng" — receiveUniformTransfer() bên dưới — kho
//                        ĐÍCH mới tăng đúng lúc này)
//   PENDING_APPROVAL -> REJECTED (TERMINAL, không đổi — HC từ chối trước khi hàng xuất kho)
// APPROVED và RECEIVED đều là TERMINAL theo hướng riêng của chúng (không có "từ chối nhận hàng" — nếu
// hàng thất lạc/sai lệch khi vận chuyển, xử lý thủ công qua báo Hỏng/Mất ở kho đích sau khi đã nhận,
// giữ state machine đơn giản, đúng phạm vi yêu cầu). Kiểm tra lại status server-side ở MỌI hành động,
// không chỉ chặn ở giao diện. routes/records.js chịu trách nhiệm khoá ĐỒNG THỜI 2 khoá
// 'uniform_store:<sourceDept>' + 'uniform_store:<targetDept>' (thứ tự CỐ ĐỊNH, xem withAppLock() ở
// lib/recordStore.js) lúc DUYỆT (cả 2 siêu thị cùng liên quan tới việc kiểm tra tồn kho nguồn); lúc XÁC
// NHẬN NHẬN chỉ cần khoá riêng 'uniform_store:<targetDept>' (chỉ kho đích thay đổi ở bước này).
function canApproveUniformTransfer(user) {
  return canApproveUniform(user);
}

// Chặn tự duyệt/tự từ chối/tự hủy yêu cầu điều chuyển do CHÍNH MÌNH tạo (LỖI ĐÃ VÁ, rà soát bảo mật
// chuyên sâu lần 2, mức Trung bình) — buildUniformTransfer() yêu cầu canManageUniformStore
// (uniformStoreManage) còn approve/reject/cancel yêu cầu canApproveUniformTransfer (uniformApprove HOẶC
// uniformManage) — 2 QUYỀN KHÁC NHAU nhưng không loại trừ nhau, 1 tài khoản được gán cả 2 (VD vừa quản
// lý kho siêu thị vừa quản lý chung đồng phục) tự tạo rồi tự duyệt/từ chối/hủy ngay yêu cầu của chính
// mình, không ai kiểm soát độc lập — cùng khuôn assertNotSelfDecidingUniformPeriod() ngay phía trên.
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module",
// không có ngoại lệ): bỏ hẳn nhánh admin-bypass đã có trước đây, khớp khuôn assertNotSelfDecidingBudgetLine().
function assertNotSelfDecidingUniformTransfer(user, transfer) {
  if (transfer && transfer.requestedBy === user?.username) {
    throw new HttpError(403, 'Bạn không thể tự duyệt/từ chối/hủy yêu cầu điều chuyển kho do chính mình tạo');
  }
}

// Giám Đốc Siêu Thị ĐÍCH (canManageUniformStore, đúng user.dept === transfer.targetDept) — KHÔNG dùng
// chung quyền duyệt (canApproveUniformTransfer) vì đây là hành động của bên NHẬN hàng, khác hẳn bên
// DUYỆT yêu cầu (thường là Hành Chính, không thuộc bất kỳ siêu thị nào).
function canConfirmUniformTransferReceipt(user, transfer) {
  return !!(canManageUniformStore(user) && transfer && user.dept === transfer.targetDept);
}

// allPeriods/allIssuancesOfSourceStore/allAdjustmentsOfSourceStore/allApprovedTransfers: CỦA ĐÚNG siêu
// thị NGUỒN (= user.dept, caller tự lọc trước khi gọi, giống mọi hàm build...() khác của module này).
// allStores: Danh Mục Siêu Thị THẬT (DB.stores/appData.stores, caller truyền vào) — LỖI ĐÃ VÁ (rà soát
// chuyên sâu 2, cụm "Hành Chính", mức Trung bình): targetDept TRƯỚC ĐÂY chỉ được gác ở CLIENT
// (module-dongphuc.js), server không hề đối chiếu lại với Danh Mục Siêu Thị — 1 request tự soạn gửi bất
// kỳ chuỗi nào làm targetDept vẫn tạo được yêu cầu điều chuyển (Giám Đốc Siêu Thị ĐÍCH không có thật
// không bao giờ xác nhận nhận hàng được, hàng "kẹt" ở trạng thái APPROVED vĩnh viễn sau khi Hành Chính
// duyệt). Đối chiếu THẬT ở đây, đúng khuôn meetings.room/carRegs.assignedVehicleType/assignedTaxiCompany
// (xem lib/createValidation.js).
function buildUniformTransfer(user, payload, allPeriods, allIssuancesOfSourceStore, allAdjustmentsOfSourceStore, allApprovedTransfers, formTemplates, allStores) {
  if (!canManageUniformStore(user)) throw new HttpError(403, 'Bạn không có quyền yêu cầu điều chuyển kho');
  const sourceDept = user.dept; // luôn = siêu thị của người yêu cầu, không cho tự chọn siêu thị khác làm nguồn
  const targetDept = String(payload?.targetDept || '').trim();
  if (!targetDept) throw new HttpError(400, 'Vui lòng chọn siêu thị nhận điều chuyển');
  if (targetDept === sourceDept) throw new HttpError(400, 'Siêu thị nhận phải khác siêu thị nguồn');
  if (!(Array.isArray(allStores) ? allStores : []).includes(targetDept)) {
    throw new HttpError(400, `Siêu thị "${targetDept}" không có trong Danh Mục Siêu Thị — vui lòng chọn lại`);
  }

  const itemName = String(payload?.itemName || '').trim().slice(0, 200);
  const size = String(payload?.size || '').trim().slice(0, 30);
  const qty = Math.floor(Number(payload?.qty));
  if (!itemName) throw new HttpError(400, 'Thiếu tên mặt hàng');
  if (!Number.isFinite(qty) || qty <= 0) throw new HttpError(400, 'Số lượng phải lớn hơn 0');
  const reason = String(payload?.reason || '').trim().slice(0, 500);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do điều chuyển');

  const stock = computeUniformStock(allPeriods, sourceDept, allIssuancesOfSourceStore, allAdjustmentsOfSourceStore, allApprovedTransfers);
  const row = stock.get(`${itemName}|||${size}`);
  const available = row ? row.stock : 0;
  if (qty > available) {
    throw new HttpError(409, `Không đủ tồn kho "${itemName}"${size ? ` (size ${size})` : ''} tại siêu thị nguồn: còn ${available}, cần chuyển ${qty}`);
  }

  validateRequiredCustomData(payload?.customData, formTemplates, 'UNIFORM_TRANSFER');

  return {
    id: Date.now(),
    sourceDept, targetDept, itemName, size, qty, reason,
    status: 'PENDING_APPROVAL',
    requestedBy: user.username, requestedByName: user.name, requestedAt: nowVN(),
    approvedBy: null, approvedByName: null, approvedAt: null, rejectReason: '',
    // Bước xác nhận nhận hàng (mô hình "hàng đang vận chuyển") — xem receiveUniformTransfer() bên dưới.
    receivedBy: null, receivedByName: null, receivedAt: null,
    customData: payload?.customData && typeof payload.customData === 'object' ? payload.customData : {}
  };
}

// Kiểm tra LẠI tồn kho nguồn tại thời điểm DUYỆT (không chỉ tin số liệu lúc yêu cầu — có thể đã có cấp
// phát/báo hỏng/điều chuyển khác xen giữa) — caller (routes/records.js) truyền vào stock CỦA SIÊU THỊ
// NGUỒN đã tính sẵn dưới khoá kép, KHÔNG loại trừ transfer đang xét (nó chưa APPROVED nên chưa được
// tính vào allApprovedTransfers tại thời điểm gọi).
function approveUniformTransfer(user, transfer, sourceStock) {
  if (!canApproveUniformTransfer(user)) throw new HttpError(403, 'Bạn không có quyền duyệt điều chuyển kho');
  assertNotSelfDecidingUniformTransfer(user, transfer);
  if (transfer.status !== 'PENDING_APPROVAL') throw new HttpError(409, 'Yêu cầu điều chuyển này đã được xử lý trước đó');
  const row = sourceStock ? sourceStock.get(`${transfer.itemName}|||${transfer.size}`) : null;
  const available = row ? row.stock : 0;
  if (transfer.qty > available) {
    throw new HttpError(409, `Siêu thị nguồn không còn đủ tồn kho "${transfer.itemName}"${transfer.size ? ` (size ${transfer.size})` : ''}: còn ${available}, cần chuyển ${transfer.qty}`);
  }
  transfer.status = 'APPROVED';
  transfer.approvedBy = user.username;
  transfer.approvedByName = user.name;
  transfer.approvedAt = nowVN();
  return esign.put(transfer, user, 'Duyệt điều chuyển', transfer.approvedAt);
}

function assertCanDecideUniformTransfer(user, transfer) { if (!canApproveUniformTransfer(user)) throw new HttpError(403, 'Bạn không có quyền duyệt điều chuyển kho'); assertNotSelfDecidingUniformTransfer(user, transfer); }
function rejectUniformTransfer(user, transfer, payload) {
  if (!canApproveUniformTransfer(user)) throw new HttpError(403, 'Bạn không có quyền duyệt điều chuyển kho');
  assertNotSelfDecidingUniformTransfer(user, transfer);
  if (transfer.status !== 'PENDING_APPROVAL') throw new HttpError(409, 'Yêu cầu điều chuyển này đã được xử lý trước đó');
  const rejectReason = requireRejectReason(payload);
  transfer.status = 'REJECTED';
  transfer.approvedBy = user.username;
  transfer.approvedByName = user.name;
  transfer.approvedAt = nowVN();
  transfer.rejectReason = rejectReason;
  return transfer;
}

// Giám Đốc Siêu Thị ĐÍCH xác nhận ĐÃ NHẬN hàng — chỉ gọi được khi transfer đang ở APPROVED (đã duyệt,
// đang "vận chuyển"), kho ĐÍCH mới thật sự tăng NGAY tại thời điểm gọi hàm này (xem computeUniformStock()/
// computeUniformStockBreakdown() ở trên — chỉ tính transferIn khi status === 'RECEIVED'). KHÔNG cho gọi
// lại lần 2 (409, TERMINAL cùng khuôn mọi state cuối khác trong module này).
function receiveUniformTransfer(user, transfer) {
  if (!canConfirmUniformTransferReceipt(user, transfer)) {
    throw new HttpError(403, 'Bạn không có quyền xác nhận nhận hàng điều chuyển này (chỉ Giám Đốc Siêu Thị ĐÍCH mới xác nhận được)');
  }
  if (transfer.status === 'PENDING_APPROVAL') {
    throw new HttpError(409, 'Yêu cầu điều chuyển này chưa được duyệt, chưa thể xác nhận nhận hàng');
  }
  if (transfer.status === 'REJECTED') {
    throw new HttpError(409, 'Yêu cầu điều chuyển này đã bị từ chối, không có hàng để xác nhận nhận');
  }
  if (transfer.status !== 'APPROVED') {
    throw new HttpError(409, 'Yêu cầu điều chuyển này đã được xác nhận nhận hàng trước đó');
  }
  transfer.status = 'RECEIVED';
  transfer.receivedBy = user.username;
  transfer.receivedByName = user.name;
  transfer.receivedAt = nowVN();
  return transfer;
}

// "Hủy điều chuyển" — LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): trước đây transfer đã APPROVED (hàng
// đã "xuất kho" nguồn — transferOut tính ngay, xem computeUniformStock() ở trên) nhưng CHƯA được siêu
// thị đích xác nhận nhận (RECEIVED) là NGÕ CỤT — không có cách nào huỷ nếu phát hiện điều chuyển sai/
// hàng không đi được nữa, tồn kho nguồn bị "giam" vĩnh viễn (trừ transferOut nhưng không bao giờ cộng
// lại) cho tới khi 1 Giám Đốc Siêu Thị đích nào đó lỡ tay xác nhận nhận (dù thực tế chưa hề nhận hàng).
// Nay cho phép Hủy khi ĐANG ở APPROVED (trước RECEIVED), CÙNG quyền với approveUniformTransfer()/
// rejectUniformTransfer() (canApproveUniformTransfer — Hành Chính/admin, bên duyệt/quản lý điều chuyển,
// không phải bên siêu thị đích) — chuyển sang status CANCELLED (TERMINAL riêng, giữ nguyên lịch sử,
// KHÔNG xoá bản ghi). computeUniformStock() CHỈ cộng transferOut cho status 'APPROVED'/'RECEIVED' —
// CANCELLED tự động rơi ra khỏi phép tính, tồn kho nguồn tự "nhả lại" ngay, không cần sửa gì thêm ở đó.
function canCancelUniformTransfer(user) {
  return canApproveUniformTransfer(user);
}

function cancelUniformTransfer(user, transfer, payload) {
  if (!canCancelUniformTransfer(user)) {
    throw new HttpError(403, 'Bạn không có quyền hủy điều chuyển kho này');
  }
  assertNotSelfDecidingUniformTransfer(user, transfer);
  if (transfer.status !== 'APPROVED') {
    throw new HttpError(409, 'Chỉ hủy được điều chuyển đã duyệt nhưng CHƯA được xác nhận nhận hàng (có thể đã bị từ chối/hủy/xác nhận nhận ở nơi khác)');
  }
  transfer.status = 'CANCELLED';
  transfer.cancelledBy = user.username;
  transfer.cancelledByName = user.name;
  transfer.cancelledAt = nowVN();
  transfer.cancelReason = String(payload?.reason || '').trim().slice(0, 500);
  return transfer;
}

// ===================== NGÂN SÁCH (kỳ: đóng sớm/mở lại — bản ngân sách phòng ban: nháp/gửi/duyệt) =====
// Vòng đời kỳ: OPEN (nhận lập ngân sách, tới khi qua endTime HOẶC budgetManage/admin đóng sớm) -> CLOSED
// -> có thể MỞ LẠI (budgetManage/admin, bắt buộc nhập hạn chót mới) -> OPEN trở lại.
// Vòng đời 1 bản ngân sách (budgetEntries, khoá theo PHÒNG BAN — không phải người tạo, vì đây là ngân
// sách của ĐƠN VỊ, nhiều người cùng phòng có quyền budgetCreate cùng lập/sửa được): DRAFT (đang soạn,
// sửa tự do) -> Gửi -> PENDING (Trưởng phòng duyệt theo appData.budgetDeptWorkflows[dept], qua
// lib/workflowEngine.js — xem MODULE_CONFIGS.budgetEntries, supportsRequestChanges:true) -> APPROVED
// (mới tính vào Tổng Hợp) | REJECTED, hoặc "Yêu cầu bổ sung" (REQUEST_CHANGES, hành động CHUNG với VPP)
// đưa PENDING quay lại DRAFT để phòng ban sửa lại rồi gửi lại từ đầu.
function canManageBudget(user) {
  return !!(user.perms?.admin || user.perms?.budgetManage);
}

function canAggregateBudget(user) {
  return !!(user.perms?.admin || user.perms?.budgetAggregate);
}

function isBudgetPeriodClosed(period) {
  if (period.status === 'CLOSED') return true;
  return !!(period.endTime && Date.now() > new Date(period.endTime).getTime());
}

// Đóng SỚM (trước endTime) — giống closeReportPeriod()/closeVppPeriod(). Đóng rồi thì budgetEntries
// không tạo/sửa/gửi được nữa dù đang NHÁP.
function closeBudgetPeriod(user, period) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được đóng kỳ ngân sách');
  if (period.status === 'CLOSED') throw new HttpError(409, 'Kỳ ngân sách này đã đóng từ trước');
  period.status = 'CLOSED';
  if (!period.closeHistory) period.closeHistory = [];
  period.closeHistory.push({ action: 'CLOSE', by: user.username, byName: user.name, at: nowVN() });
  return period;
}

// Mở lại kỳ đã đóng (thủ công hoặc do hết hạn) — BẮT BUỘC nhập hạn chót MỚI ngay lúc mở lại, tránh
// trạng thái "đang mở" nhưng hạn cũ đã qua từ trước (vô nghĩa) — xem lib/createValidation.js.
function reopenBudgetPeriod(user, period, newEndTime) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được mở lại kỳ ngân sách');
  if (!isBudgetPeriodClosed(period)) throw new HttpError(409, 'Kỳ ngân sách này đang mở, không cần mở lại');
  if (!newEndTime) throw new HttpError(400, 'Vui lòng nhập hạn chót mới khi mở lại kỳ');
  if (new Date(newEndTime).getTime() <= Date.now()) throw new HttpError(400, 'Hạn chót mới phải ở trong tương lai');
  period.status = 'OPEN';
  period.endTime = newEndTime;
  if (!period.closeHistory) period.closeHistory = [];
  period.closeHistory.push({ action: 'REOPEN', by: user.username, byName: user.name, at: nowVN() });
  return period;
}

// Sửa 1 bản ngân sách còn NHÁP (kể cả vừa bị trả về từ "Yêu cầu bổ sung") — khoá theo PHÒNG BAN, khác
// hẳn updateReportEntryDraft()/updateVppRegistrationDraft() (khoá creator) vì đây là "ngân sách của đơn
// vị", không phải hồ sơ cá nhân.
//
// isDeptInBudgetPeriodScope(): sao y luật kiểm tra phạm vi phòng ban của kỳ ở lib/createValidation.js
// (budgetEntries.extraValidate). deptScope là dữ liệu của KỲ, ĐỘC LẬP với bản nháp và trước đây chỉ
// được kiểm tra ĐÚNG 1 LẦN lúc TẠO — mọi thay đổi phạm vi sau đó (sửa lại kỳ ở tầng quản trị/CSDL,
// phòng ban bị đổi tên/gỡ khỏi danh sách áp dụng) KHÔNG chạm tới các bản nháp đã tạo, nên bản nháp cũ
// vẫn sửa và GỬI tiếp vào quy trình duyệt được dù phòng ban đã ngoài phạm vi. Kiểm tra LẠI ở cả 2 mốc
// sửa/gửi — cùng khuôn "kiểm tra lại điều kiện của kỳ ở thời điểm thao tác" mà isBudgetPeriodClosed()
// đã làm sẵn cho hạn chót/trạng thái kỳ.
function isDeptInBudgetPeriodScope(period, dept) {
  const scope = period?.deptScope || {};
  return !!scope.all || (Array.isArray(scope.depts) && scope.depts.includes(dept));
}

function updateBudgetEntryDraft(user, item, payload, period, templates) {
  if (!user.perms?.admin && !user.perms?.budgetCreate) throw new HttpError(403, 'Bạn không có quyền lập ngân sách');
  if (item.dept !== user.dept) throw new HttpError(403, 'Bạn chỉ sửa được ngân sách của phòng ban mình');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Ngân sách này không còn ở trạng thái nháp, không thể sửa');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ ngân sách');
  if (!isDeptInBudgetPeriodScope(period, item.dept)) {
    throw new HttpError(403, 'Phòng ban của bạn không thuộc phạm vi kỳ ngân sách này');
  }
  if (isBudgetPeriodClosed(period)) throw new HttpError(409, 'Kỳ ngân sách này đã kết thúc, không thể sửa nữa');
  const customFields = getBudgetTemplateCustomFields(period.templateId, templates);
  item.lines = sanitizeBudgetLines(payload?.lines, customFields);
  return item;
}

// "Gửi": NHÁP -> PENDING, khởi động (lại) luồng duyệt Trưởng phòng từ bước 1 — kể cả khi gửi lại sau
// "Yêu cầu bổ sung" (item.history đã có sẵn dòng REQUEST_CHANGES từ lib/workflowEngine.js, giữ nguyên
// làm dấu vết, không xoá).
//
// entryKind === 'ACTUAL' ("Ngân Sách Thực Hiện") KHÔNG qua PENDING nữa — theo yêu cầu người dùng: chỉ
// bản PLAN ("Ngân Sách Phê Duyệt") mới cần Trưởng phòng duyệt, ACTUAL là nhân viên tự ghi nhận, quản lý
// chỉ cần XEM/KIỂM SOÁT (sửa TRỰC TIẾP bất kể trạng thái qua updateApprovedActualBudgetEntry() ở dưới,
// KHÔNG phải "duyệt"), Ngân Sách ở đây chỉ là công cụ quản lý nội bộ cho đơn vị. Cùng tinh thần Mục H
// (bỏ phê duyệt module Vận Hành > Siêu Thị, xem submitOperationEstimate() ở trên: DRAFT -> APPROVED
// thẳng, không còn khái niệm "gửi duyệt", chỉ ghi 1 dòng lịch sử cho có dấu vết) — khác ở chỗ Mục H bỏ
// hẳn bước "Gửi" ngay từ lúc tạo, còn ở đây "Gửi" (submitBudgetEntry) vẫn là hành động rời NHÁP, chỉ
// đích đến cuối cùng đổi từ PENDING sang thẳng APPROVED cho riêng ACTUAL. state machine DRAFT/PENDING/
// APPROVED/REJECTED giữ nguyên (không đổi field kỹ thuật) nên mọi nơi đọc status (renderBudgetSummaryResult()
// lọc 'APPROVED', badge, v.v.) tự hoạt động đúng không cần sửa thêm.
function submitBudgetEntry(user, item, period) {
  if (!user.perms?.admin && !user.perms?.budgetCreate) throw new HttpError(403, 'Bạn không có quyền lập ngân sách');
  if (item.dept !== user.dept) throw new HttpError(403, 'Bạn chỉ gửi được ngân sách của phòng ban mình');
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Ngân sách này không còn ở trạng thái nháp (có thể đã gửi rồi)');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ ngân sách');
  if (!isDeptInBudgetPeriodScope(period, item.dept)) {
    throw new HttpError(403, 'Phòng ban của bạn không thuộc phạm vi kỳ ngân sách này');
  }
  if (isBudgetPeriodClosed(period)) throw new HttpError(409, 'Kỳ ngân sách này đã kết thúc, không thể gửi nữa');
  if (!item.lines || !item.lines.length) throw new HttpError(400, 'Vui lòng nhập ít nhất 1 dòng ngân sách trước khi gửi');
  if (!item.history) item.history = [];
  if (item.entryKind === 'ACTUAL') {
    item.history.push({ step: 0, approver: user.name, username: user.username, action: 'SUBMITTED_NO_APPROVAL', comment: 'Ngân sách thực hiện — ghi nhận trực tiếp, không qua phê duyệt', time: nowVN() });
    item.status = 'APPROVED';
    item.currentStep = 0;
    return item;
  }
  item.history.push({ step: 0, approver: user.name, username: user.username, action: 'SUBMITTED', comment: '', time: nowVN() });
  item.status = 'PENDING';
  item.currentStep = 1;
  return item;
}

// budgetManage/admin sửa TRỰC TIẾP 1 bản Ngân Sách Thực Hiện (entryKind==='ACTUAL') BẤT KỂ trạng thái
// (DRAFT/APPROVED/REJECTED) — khác hẳn updateBudgetEntryDraft() (chỉ người phòng ban sửa được bản NHÁP
// của CHÍNH phòng mình, chặn cứng khi status !== 'DRAFT'). Vì ACTUAL không còn qua bước duyệt Trưởng
// phòng (submitBudgetEntry() ở trên) nên không còn ai "duyệt" để bắt lỗi số liệu nữa — người quản lý
// Ngân Sách cần sửa lại được trực tiếp nếu phát hiện đơn vị nhập sai, kể cả sau khi đã APPROVED (đúng ý
// người dùng "xem và kiểm soát" — xem submitBudgetEntry() ở trên). KHÔNG áp dụng cho PLAN (vẫn phải qua
// đúng luồng NHÁP -> Gửi -> Trưởng phòng duyệt như trước, không đổi gì).
function updateApprovedActualBudgetEntry(user, item, payload, period, templates) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được sửa trực tiếp bản ngân sách thực hiện');
  if (item.entryKind !== 'ACTUAL') throw new HttpError(409, 'Thao tác này chỉ áp dụng cho Ngân Sách Thực Hiện');
  if (!period) throw new HttpError(404, 'Không tìm thấy kỳ ngân sách');
  // Thiếu SÓT so với 2 hàm anh em ở trên (updateBudgetEntryDraft/submitBudgetEntry đều chặn khi kỳ đã
  // đóng) — cho phép người quản lý Ngân Sách sửa số liệu Ngân Sách Thực Hiện VÔ THỜI HẠN, kể cả sau khi
  // kỳ đã đóng sổ và báo cáo tổng hợp đã phát hành, làm sai lệch số liệu đã chốt.
  if (isBudgetPeriodClosed(period)) throw new HttpError(409, 'Kỳ ngân sách này đã kết thúc, không thể sửa nữa');
  const customFields = getBudgetTemplateCustomFields(period.templateId, templates);
  item.lines = sanitizeBudgetLines(payload?.lines, customFields);
  if (!item.history) item.history = [];
  item.history.push({
    step: 0, approver: user.name, username: user.username, action: 'MANAGER_EDIT',
    comment: String(payload?.comment || '').trim().slice(0, 500), time: nowVN()
  });
  return item;
}

// Sửa tên/cột bổ sung của 1 mẫu ngân sách đã tạo.
function updateBudgetTemplate(user, item, payload) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được sửa mẫu ngân sách');
  const name = String(payload?.name || '').trim();
  if (!name) throw new HttpError(400, 'Thiếu tên mẫu ngân sách');
  item.name = name.slice(0, 150);
  item.fields = sanitizeBudgetCustomFields(payload?.fields);
  return item;
}

// ===================== NGÂN SÁCH 2.0 (budgetLines — v23.0, thay budgetEntries/budgetPeriods/
// budgetTemplates cho MỌI màn nhập liệu mới, xem chú thích đầy đủ ở sql/schema.sql) =====
// 3 giai đoạn ĐỘC LẬP (item.stage): 'PROPOSED' (Đề Xuất), 'APPROVED' (Phê Duyệt — duyệt xong tự sinh
// đúng 1 dòng 'USED' cha, xem buildBudgetLineUsedRow()), 'USED' (dòng cha hệ thống tự sinh, parentId
// NULL — hoặc dòng con parentId trỏ về dòng cha, ghi nhận từng lần sử dụng thực tế). budgetCreate lập
// Đề Xuất (đúng Khối Phòng Ban mình HOẶC bất kỳ, xem lib/createValidation.js budgetLines.extraValidate
// — Khối Phòng Ban là lựa chọn nghiệp vụ tự do, không phải điều kiện phân quyền), budgetManage/admin
// toàn quyền (bao gồm cả Phê Duyệt + Sử Dụng). KHÔNG ai tự duyệt/tự từ chối được thứ do chính mình tạo
// (assertNotSelfDecidingBudgetLine bên dưới) — đúng nguyên tắc mục 7 tài liệu gốc.

function canCreateBudgetLine(user) {
  return !!(user.perms?.admin || user.perms?.budgetManage || user.perms?.budgetCreate);
}

function assertNotSelfDecidingBudgetLine(user, item) {
  if (item.createdBy && item.createdBy === user.username) {
    throw new HttpError(403, 'Bạn không thể tự duyệt/từ chối đề xuất hoặc phê duyệt do chính mình tạo');
  }
  // v33.40: chuyển hoặc sửa hộ không làm mất quy tắc "người khác duyệt".
  if (item.proposedBy && item.proposedBy === user.username) {
    throw new HttpError(403, 'Dòng này chuyển từ đề xuất do chính bạn lập — cần người khác duyệt');
  }
  if ((item.editHistory || []).some(e => e.by === user.username)) {
    throw new HttpError(403, 'Bạn đã sửa dòng ngân sách này nên không tự duyệt được — cần người khác duyệt');
  }
}

// v33.40 — dòng Phê Duyệt chuyển từ trước bản này chưa lưu người đề xuất: route tra lại đề xuất gốc rồi truyền vào.
function fillBudgetProposer(item, proposal) {
  if (item.proposedBy || !proposal || !item.promotedFromProposalId || proposal.id !== item.promotedFromProposalId) return item;
  item.proposedBy = proposal.createdBy || null;
  item.proposedByName = proposal.createdByName || null;
  return item;
}

const BUDGET_EDIT_LABELS = {
  location: 'Vị trí', dept: 'Phòng ban', content: 'Nội dung', description: 'Diễn giải', quantity: 'Số lượng',
  unitPrice: 'Đơn giá', vatPercent: 'VAT %', totalAmount: 'Thành tiền', budgetType: 'Loại ngân sách',
  itemCategory: 'Nhóm hàng', budgetYear: 'Năm', budgetMonth: 'Tháng', note: 'Ghi chú'
};

// Ai được QUYẾT ĐỊNH (Duyệt/Từ chối) 1 dòng Đề Xuất (PROPOSED) — rà soát chuyên sâu 9/2026, phát hiện
// #5: trước đây BẤT KỲ ai có budgetCreate đều "duyệt chéo" được Đề Xuất của BẤT KỲ phòng ban nào (chỉ
// chặn tự duyệt đúng dòng mình tạo), không theo cấu hình phòng ban như itPriceApprovals/carRegs/
// officeReqs/... — đổi sang cấu hình theo phòng ban (budgetDeptWorkflows, TÁI SỬ DỤNG đúng cấu trúc dữ
// liệu đã có sẵn từ Ngân Sách 1.0/budgetEntries cũ, xem MODULE_CONFIGS.budgetEntries ở
// lib/workflowEngine.js và màn admin "Hệ Thống → Quy Trình & Phê Duyệt → Ngân Sách", module-workflow.js).
// budgetManage/admin vẫn LUÔN quyết định được mọi dòng bất kể cấu hình (nhất quán với việc họ đã toàn
// quyền cả bước Phê Duyệt cuối — approveBudgetLine() bên dưới — xiết riêng bước Đề Xuất sẽ không nhất
// quán). Người CHỈ có budgetCreate (không budgetManage) giờ phải là approver BƯỚC 1 của ĐÚNG phòng ban
// item.dept mới quyết định được — budgetLines không có currentStep nhiều bước như
// lib/workflowEngine.js's applyWorkflowAction() (chỉ 1 cấp quyết định duy nhất), nên nếu admin lỡ cấu
// hình quy trình nhiều bước cho Ngân Sách thì CHỈ bước 1 có tác dụng thật ở đây. Phòng ban CHƯA được
// admin cấu hình gì = approvers rỗng = chỉ budgetManage quyết định được (KHÔNG âm thầm rơi về "ai cũng
// duyệt chéo được" như hành vi cũ) — admin cần vào cấu hình Ngân Sách theo phòng ban trước khi người
// chỉ có budgetCreate có thể xử lý Đề Xuất của phòng ban đó. (11/2026: đã bỏ `user.perms?.admin ||` —
// quyết định của người dùng, cờ admin KHÔNG còn là "quyền duyệt chung" nữa; budgetManage là quyền quản
// lý nghiệp vụ Ngân Sách ĐẶT TÊN riêng, không phải cờ admin chung, nên vẫn giữ nguyên.)
function canDecideBudgetLineProposal(user, item, appData) {
  if (user.perms?.budgetManage) return true;
  if (!user.perms?.budgetCreate) return false;
  const { flatWorkflowConfigToSteps } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  const { approvers } = flatWorkflowConfigToSteps(appData?.budgetDeptWorkflows?.[item.dept], appData || {});
  return (approvers[1] || []).includes(user.username);
}

// Từ Chối phải có lý do (v33.06).
function requireRejectReason(payload) {
  const reason = String(payload?.reason || '').trim().slice(0, 500); if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối'); return reason;
}
function assertCanDecideBudgetLine(user, item, appData) {
  if (!(item.stage === 'PROPOSED' ? canDecideBudgetLineProposal : canDecideBudgetLineFinal)(user, item, appData)) throw new HttpError(403, 'Bạn không có quyền xử lý dòng ngân sách của phòng ban này');
  assertNotSelfDecidingBudgetLine(user, item);
}
function approveBudgetLineProposal(user, item, appData) {
  if (!canDecideBudgetLineProposal(user, item, appData)) throw new HttpError(403, 'Bạn không có quyền xử lý đề xuất ngân sách của phòng ban này');
  if (item.stage !== 'PROPOSED') throw new HttpError(409, 'Dòng này không phải Đề Xuất');
  if (item.status !== 'SUBMITTED') throw new HttpError(409, 'Đề xuất này đã được xử lý rồi');
  assertNotSelfDecidingBudgetLine(user, item);
  item.status = 'APPROVED';
  item.decidedBy = user.username;
  item.decidedByName = user.name;
  item.decidedAt = nowVN();
  return esign.put(item, user, 'Duyệt đề xuất ngân sách', item.decidedAt);
}
function rejectBudgetLineProposal(user, item, payload, appData) {
  if (!canDecideBudgetLineProposal(user, item, appData)) throw new HttpError(403, 'Bạn không có quyền xử lý đề xuất ngân sách của phòng ban này');
  if (item.stage !== 'PROPOSED') throw new HttpError(409, 'Dòng này không phải Đề Xuất');
  if (item.status !== 'SUBMITTED') throw new HttpError(409, 'Đề xuất này đã được xử lý rồi');
  assertNotSelfDecidingBudgetLine(user, item);
  const rejectReason = requireRejectReason(payload);
  item.status = 'REJECTED';
  item.decidedBy = user.username;
  item.decidedByName = user.name;
  item.decidedAt = nowVN();
  item.rejectReason = rejectReason.slice(0, 300);
  return item;
}

// Ai được QUYẾT ĐỊNH dòng Phê Duyệt (APPROVED-stage, "dòng nhập trực tiếp") — rà soát chuyên sâu
// 10/2026, theo yêu cầu người dùng "Ngân Sách: những module nào chưa có route phê duyệt cuối cùng bổ
// sung ngay": trước đây BẤT KỲ ai có budgetManage đều quyết định được dòng APPROVED của BẤT KỲ phòng
// ban nào (chỉ chặn tự duyệt đúng dòng mình tạo) — ĐỔI sang cấu hình theo phòng ban
// (budgetApprovedDeptWorkflows, TÁCH RIÊNG khỏi budgetDeptWorkflows của bước Đề Xuất vì 2 bước có thể
// cần người duyệt khác nhau — VD Đề Xuất do Trưởng phòng duyệt, Phê Duyệt cuối do Ban Giám Đốc/Tài
// Chính duyệt), CÙNG KHUÔN canDecideBudgetLineProposal() ở trên. budgetManage vẫn LUÔN quyết định được
// mọi dòng bất kể cấu hình (quyền quản lý nghiệp vụ Ngân Sách đặt tên riêng, không phải cờ admin chung
// — 11/2026: đã bỏ `user.perms?.admin ||`, cờ admin không còn là "quyền duyệt chung" nữa, xem
// canApproveStep() ở lib/workflowEngine.js). Người CHỈ có budgetCreate (không budgetManage) phải là
// approver BƯỚC 1 của ĐÚNG phòng ban item.dept trong budgetApprovedDeptWorkflows mới quyết định được —
// phòng ban CHƯA cấu hình = approvers rỗng = chỉ budgetManage xử lý được.
function canDecideBudgetLineFinal(user, item, appData) {
  if (user.perms?.budgetManage) return true;
  if (!user.perms?.budgetCreate) return false;
  const { flatWorkflowConfigToSteps } = require('./workflowEngine'); // require trễ — tránh vòng lặp
  const { approvers } = flatWorkflowConfigToSteps(appData?.budgetApprovedDeptWorkflows?.[item.dept], appData || {});
  return (approvers[1] || []).includes(user.username);
}

// Phê Duyệt (APPROVED-stage dòng nhập trực tiếp). Route (routes/records.js) tự gọi TIẾP
// buildBudgetLineUsedRow() + createForCollection() ngay sau khi hàm này trả về thành công — tách riêng
// vì hàm này chỉ mutate ĐÚNG 1 bản ghi đã khoá, không tự tạo bản ghi mới được (xem
// withLockedRecordForCollection() ở lib/recordStore.js).
function approveBudgetLine(user, item, appData) {
  if (!canDecideBudgetLineFinal(user, item, appData)) throw new HttpError(403, 'Bạn không có quyền duyệt dòng phê duyệt ngân sách của phòng ban này');
  if (item.stage !== 'APPROVED') throw new HttpError(409, 'Dòng này không phải Phê Duyệt');
  if (item.status !== 'SUBMITTED') throw new HttpError(409, 'Dòng phê duyệt này đã được xử lý rồi');
  assertNotSelfDecidingBudgetLine(user, item);
  item.status = 'APPROVED';
  item.decidedBy = user.username;
  item.decidedByName = user.name;
  item.decidedAt = nowVN();
  return esign.put(item, user, 'Phê duyệt ngân sách', item.decidedAt);
}
function rejectBudgetLine(user, item, payload, appData) {
  if (!canDecideBudgetLineFinal(user, item, appData)) throw new HttpError(403, 'Bạn không có quyền từ chối dòng phê duyệt ngân sách của phòng ban này');
  if (item.stage !== 'APPROVED') throw new HttpError(409, 'Dòng này không phải Phê Duyệt');
  if (item.status !== 'SUBMITTED') throw new HttpError(409, 'Dòng phê duyệt này đã được xử lý rồi');
  assertNotSelfDecidingBudgetLine(user, item);
  const rejectReason = requireRejectReason(payload);
  item.status = 'REJECTED';
  item.decidedBy = user.username;
  item.decidedByName = user.name;
  item.decidedAt = nowVN();
  item.rejectReason = rejectReason.slice(0, 300);
  return item;
}

// Sửa Đề Xuất/Phê Duyệt khi còn SUBMITTED (chưa quyết định) HOẶC đã REJECTED (sửa lại & gửi lại) — người
// tạo (đúng creator) hoặc budgetManage/admin đều sửa được Đề Xuất; riêng dòng stage='APPROVED' chỉ
// budgetManage/admin (đúng người được tạo dòng đó ngay từ đầu, xem lib/createValidation.js
// budgetLines.extraValidate).
// LỖI ĐÃ VÁ (rà soát chuyên sâu Tổng Hợp, 9/2026): trước đây hàm này CHỈ cho sửa khi status==='SUBMITTED'
// — 1 dòng bị Từ Chối (REJECTED) là NGÕ CỤT VĨNH VIỄN (không sửa/xoá được nữa), trái với sơ đồ tài liệu
// Nghiệp Vụ tự vẽ "Bị từ chối -> Sửa & gửi lại" (module-nghiepvu.js, entry budget). So sánh với officeReqs
// (module CÙNG nhóm "Tổng Hợp") vốn đã có đúng cơ chế "Bị từ chối/Yêu cầu bổ sung -> về Nháp sửa & gửi
// lại" (editOfficeReqDraft()/submitOfficeReqDraft() ở trên) — đây là thiếu sót áp dụng lại cơ chế đã có,
// không phải thiết kế cố ý. Ngân Sách 2.0 không dùng workflowEngine nhiều bước (chỉ 1 cấp quyết định
// phẳng, xem chú thích đầu khối NGÂN SÁCH 2.0) nên gộp thẳng "sửa" + "gửi lại" làm 1 bước duy nhất
// (không cần 2 hành động DRAFT->PENDING riêng như officeReqs).
function updateBudgetLineDraft(user, item, payload, appData) {
  const isOwner = item.createdBy && item.createdBy === user.username;
  const allowed = canManageBudget(user) || (item.stage === 'PROPOSED' && isOwner);
  if (!allowed) throw new HttpError(403, 'Bạn không có quyền sửa dòng ngân sách này');
  if (item.status !== 'SUBMITTED' && item.status !== 'REJECTED') {
    throw new HttpError(409, 'Dòng này đã được xử lý, không sửa được nữa');
  }
  const wasRejected = item.status === 'REJECTED';

  const location = String(payload?.location || '').trim();
  if (location !== 'HO' && !(appData?.stores || []).includes(location)) throw new HttpError(400, 'Vị trí không hợp lệ');
  // dept phụ thuộc Vị trí — cùng cơ chế Zero-Trust ở createValidation.js budgetLines.extraValidate (xem
  // chú thích đầy đủ ở đó): HO -> dept do người dùng chọn từ Danh Mục Phòng; Siêu Thị -> dept tự = location.
  let dept;
  if (location === 'HO') {
    dept = String(payload?.dept || '').trim();
    if (!dept || !(appData?.depts || []).includes(dept)) throw new HttpError(400, 'Khối Phòng Ban không hợp lệ');
  } else {
    dept = location;
  }

  const draft = { ...payload };
  normalizeBudgetLineCoreFields(draft);
  const before = Object.fromEntries(Object.keys(BUDGET_EDIT_LABELS).map(k => [k, item[k]]));
  item.dept = dept;
  item.location = location;
  item.content = draft.content; item.description = draft.description;
  item.quantity = draft.quantity; item.unitPrice = draft.unitPrice; item.vatPercent = draft.vatPercent;
  item.totalAmount = draft.totalAmount; item.budgetType = draft.budgetType; item.itemCategory = draft.itemCategory;
  item.budgetYear = draft.budgetYear; item.budgetMonth = draft.budgetMonth; item.note = draft.note;
  const changes = Object.keys(BUDGET_EDIT_LABELS)
    .filter(k => String(before[k] ?? '') !== String(item[k] ?? ''))
    .map(k => ({ field: BUDGET_EDIT_LABELS[k], from: before[k] ?? '', to: item[k] ?? '' }));
  if (changes.length) {
    item.editHistory = [...(item.editHistory || []), { by: user.username, byName: user.name, at: nowVN(), changes }];
  }
  if (wasRejected) {
    // Sửa xong thì coi như GỬI LẠI ngay — quay về SUBMITTED, xoá sạch dấu vết quyết định Từ Chối cũ để
    // không hiển thị nhầm lý do/thời điểm từ chối của VÒNG TRƯỚC lên nội dung đã sửa của vòng MỚI.
    item.status = 'SUBMITTED';
    item.decidedBy = null; item.decidedByName = null; item.decidedAt = null; item.rejectReason = '';
    delete item.infoRequests; // câu hỏi bổ sung của vòng trước
  }
  return item;
}
// checkFn cho deleteRecordForCollection() khi xoá Đề Xuất/Phê Duyệt còn SUBMITTED hoặc REJECTED (không
// muốn sửa lại nữa, xoá hẳn) — cùng điều kiện quyền với updateBudgetLineDraft() ở trên.
function assertCanDeleteBudgetLineDraft(user, item) {
  const isOwner = item.createdBy && item.createdBy === user.username;
  const allowed = canManageBudget(user) || (item.stage === 'PROPOSED' && isOwner);
  if (!allowed) throw new HttpError(403, 'Bạn không có quyền xoá dòng ngân sách này');
  if (item.status !== 'SUBMITTED' && item.status !== 'REJECTED') {
    throw new HttpError(409, 'Dòng này đã được xử lý, không xoá được nữa');
  }
}

// Dựng dòng Sử Dụng CHA — gọi NGAY SAU khi approveBudgetLine() đã khoá+lưu dòng Phê Duyệt thành công
// (route tự createForCollection() bản ghi trả về từ đây). Sao chép NGUYÊN VẸN mọi field nghiệp vụ —
// Nội dung/Mô tả/Danh Mục KHOÁ CỨNG từ đây trở đi (Zero-Trust, mục 1 tài liệu gốc) — chỉ Vị trí/Khối
// Phòng Ban/Ghi chú còn sửa được sau ở dòng cha (xem updateBudgetLineUsedParent() bên dưới).
function buildBudgetLineUsedRow(user, sourceApprovedLine) {
  return {
    stage: 'USED', dept: sourceApprovedLine.dept, location: sourceApprovedLine.location, status: 'APPROVED',
    parentId: null, sourceLineId: sourceApprovedLine.id,
    content: sourceApprovedLine.content, description: sourceApprovedLine.description,
    quantity: sourceApprovedLine.quantity, unitPrice: sourceApprovedLine.unitPrice,
    vatPercent: sourceApprovedLine.vatPercent, totalAmount: sourceApprovedLine.totalAmount,
    budgetType: sourceApprovedLine.budgetType, itemCategory: sourceApprovedLine.itemCategory,
    usageStatus: 'NOT_USED', reallocationReason: '', note: '',
    budgetYear: sourceApprovedLine.budgetYear, budgetMonth: sourceApprovedLine.budgetMonth, purchaseMonth: null,
    createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
    decidedBy: null, decidedByName: null, decidedAt: null
  };
}

// "Chuyển sang Phê Duyệt" (11/2026, theo yêu cầu người dùng — thiếu liên kết giữa Đề Xuất đã duyệt và
// Phê Duyệt, trước đây phải gõ tay lại TOÀN BỘ field vào "+ Thêm Phê Duyệt"): tạo 1 dòng MỚI stage=
// APPROVED từ 1 dòng Đề Xuất (stage=PROPOSED) ĐÃ được duyệt (status='APPROVED'), sao chép NGUYÊN VẸN dữ
// liệu nghiệp vụ — KHÔNG bỏ qua bước duyệt cuối ở Phê Duyệt (dòng mới vẫn ở status='SUBMITTED', phải qua
// canDecideBudgetLineFinal() như mọi dòng Phê Duyệt khác mới tự sinh được dòng Sử Dụng, xem approveBudgetLine()
// ở trên) — chỉ bỏ công đoạn gõ tay. CHỈ budgetManage/admin được bấm (khớp đúng quyền đang mở form "+Thêm
// Phê Duyệt" trực tiếp hiện có, xem canOpenBudgetLineFormClient() ở module-ngansach.js) — KHÔNG mở cho
// budgetCreate vì đây về bản chất là "tạo 1 dòng Phê Duyệt mới", cùng mức quyền route tạo trực tiếp đòi hỏi
// (lib/createValidation.js budgetLines.extraValidate: stage==='APPROVED' && !canManage -> 403).
// Route (routes/records.js) tự gọi TIẾP buildPromotedBudgetLineApprovedRow() + createForCollection() rồi
// ghi `promotedToApprovedId` lên dòng gốc ở LƯỢT KHOÁ THỨ 2 — tách 3 bước vì withLockedRecordForCollection()
// chỉ mutate ĐÚNG 1 bản ghi đã khoá/lần, cùng tinh thần approveBudgetLine() ở trên (chấp nhận rủi ro cực
// hiếm server crash giữa các bước, không có transaction xuyên nhiều lần ghi).
function promoteBudgetLineProposalToApproved(user, item) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được chuyển Đề Xuất sang Phê Duyệt');
  if (item.stage !== 'PROPOSED') throw new HttpError(409, 'Dòng này không phải Đề Xuất');
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Chỉ chuyển được đề xuất ĐÃ DUYỆT');
  if (item.promotedToApprovedId) throw new HttpError(409, 'Đề xuất này đã được chuyển sang Phê Duyệt rồi');
  return item;
}
function buildPromotedBudgetLineApprovedRow(user, sourceProposedLine) {
  return {
    stage: 'APPROVED', dept: sourceProposedLine.dept, location: sourceProposedLine.location, status: 'SUBMITTED',
    parentId: null, sourceLineId: null, promotedFromProposalId: sourceProposedLine.id,
    proposedBy: sourceProposedLine.createdBy || null, proposedByName: sourceProposedLine.createdByName || null,
    editHistory: sourceProposedLine.editHistory || [], // ai đã sửa đề xuất cũng không tự duyệt cuối
    content: sourceProposedLine.content, description: sourceProposedLine.description,
    quantity: sourceProposedLine.quantity, unitPrice: sourceProposedLine.unitPrice,
    vatPercent: sourceProposedLine.vatPercent, totalAmount: sourceProposedLine.totalAmount,
    budgetType: sourceProposedLine.budgetType, itemCategory: sourceProposedLine.itemCategory,
    usageStatus: null, reallocationReason: '', note: '', purchaseMonth: null,
    budgetYear: sourceProposedLine.budgetYear, budgetMonth: sourceProposedLine.budgetMonth,
    createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
    decidedBy: null, decidedByName: null, decidedAt: null
  };
}

// Sửa dòng cha Sử Dụng — CHỈ Vị trí/Khối Phòng Ban/Ghi chú (Nội dung/Mô tả/Số tiền/Loại/Danh Mục khoá
// cứng theo dòng Phê Duyệt gốc — mục 3.3 tài liệu gốc), bất kể client cố gửi giá trị khác cho các field
// khoá (server chỉ đọc payload.location/dept/note, hoàn toàn bỏ qua mọi field khác trong payload).
function updateBudgetLineUsedParent(user, item, payload, appData, hasChildren) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được sửa dòng Sử Dụng');
  if (item.stage !== 'USED' || item.parentId != null) throw new HttpError(409, 'Không tìm thấy dòng Sử Dụng cha hợp lệ');
  const location = String(payload?.location || '').trim();
  if (location !== 'HO' && !(appData?.stores || []).includes(location)) throw new HttpError(400, 'Vị trí không hợp lệ');
  // dept phụ thuộc Vị trí — xem chú thích đầy đủ ở createValidation.js budgetLines.extraValidate.
  let dept;
  if (location === 'HO') {
    dept = String(payload?.dept || '').trim();
    if (!dept || !(appData?.depts || []).includes(dept)) throw new HttpError(400, 'Khối Phòng Ban không hợp lệ');
  } else {
    dept = location;
  }
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): dòng con Sử Dụng snapshot `dept` từ dòng cha NGAY LÚC
  // TẠO (addBudgetLineChild()), không tự cập nhật lại khi dòng cha đổi Vị trí/Khối Phòng Ban sau đó —
  // trong khi quyền sửa/xoá từng dòng con (updateBudgetLineChild()/assertCanDeleteBudgetLineChild()) lại
  // tra theo `parent.dept` HIỆN TẠI, và bộ lọc hiển thị (canViewBudgetLine()) tra theo `item.dept` riêng
  // của dòng con (snapshot cũ). Đổi Vị trí/Khối Phòng Ban dòng cha ĐÃ có dòng con sẽ khiến người phòng
  // CŨ mất quyền xem/sửa đúng dữ liệu mình tạo, người phòng MỚI lại có quyền với dữ liệu không phải của
  // mình. Chặn hẳn thay vì cascade-update xuống dòng con — giữ đúng triết lý "khoá cứng nội dung dòng
  // con lúc tạo" đã áp dụng cho content/description/itemCategory ở addBudgetLineChild().
  if (hasChildren && (item.dept !== dept || item.location !== location)) {
    throw new HttpError(409, 'Dòng này đã có mục con Sử Dụng — không đổi được Vị trí/Khối Phòng Ban nữa (tạo 1 dòng Sử Dụng khác nếu cần chuyển sang Vị trí/Khối Phòng Ban khác)');
  }
  item.dept = dept;
  item.location = location;
  item.note = String(payload?.note || '').trim().slice(0, 500);
  return item;
}

// Thêm 1 mục con Sử Dụng — dựng bản ghi MỚI (route tự createForCollection()), KHÔNG mutate dòng cha ở
// đây (usageStatus dòng cha tính lại RIÊNG bằng recomputeBudgetLineUsageStatus() sau khi route đọc lại
// đủ danh sách mục con mới nhất, xem routes/records.js) — tránh 2 khái niệm "tạo mới" + "tính lại số
// tổng phụ thuộc dữ liệu vừa tạo" trộn lẫn trong cùng 1 hàm.
function addBudgetLineChild(user, parent, payload) {
  if (!canCreateBudgetLine(user)) throw new HttpError(403, 'Bạn không có quyền ghi nhận sử dụng ngân sách');
  if (parent.stage !== 'USED' || parent.parentId != null) throw new HttpError(409, 'Không tìm thấy dòng Sử Dụng cha hợp lệ');
  if (!canManageBudget(user) && parent.dept !== user.dept) {
    throw new HttpError(403, 'Bạn chỉ ghi nhận sử dụng được cho Khối Phòng Ban của mình');
  }
  // Nội dung/Mô tả/Danh Mục khoá cứng theo dòng cha NGAY TỪ ĐẦU (gán trước khi validate) — client gửi gì
  // cũng không ảnh hưởng, và tự động qua được điều kiện "bắt buộc có nội dung" của normalizeBudgetLineCoreFields().
  const childPayload = {
    ...payload,
    content: parent.content, description: parent.description, itemCategory: parent.itemCategory,
    budgetYear: parent.budgetYear, budgetMonth: parent.budgetMonth
  };
  normalizeBudgetLineCoreFields(childPayload);

  const purchaseMonth = Number(payload?.purchaseMonth);
  if (!Number.isFinite(purchaseMonth) || purchaseMonth < 1 || purchaseMonth > 12) {
    throw new HttpError(400, 'Vui lòng nhập Tháng mua thực tế hợp lệ (1-12)');
  }
  const reallocationChanged = childPayload.budgetType !== parent.budgetType;
  const reallocationReason = String(payload?.reallocationReason || '').trim().slice(0, 300);
  if (reallocationChanged && !reallocationReason) {
    throw new HttpError(400, 'Loại ngân sách khác dòng cha — vui lòng nhập Lý do tái phân bổ');
  }

  return {
    stage: 'USED', dept: parent.dept, location: parent.location, status: 'APPROVED',
    parentId: parent.id, sourceLineId: null,
    content: childPayload.content, description: childPayload.description,
    quantity: childPayload.quantity, unitPrice: childPayload.unitPrice, vatPercent: childPayload.vatPercent,
    totalAmount: childPayload.totalAmount, budgetType: childPayload.budgetType, itemCategory: childPayload.itemCategory,
    usageStatus: null, reallocationReason: reallocationChanged ? reallocationReason : '',
    note: childPayload.note, budgetYear: parent.budgetYear, budgetMonth: parent.budgetMonth, purchaseMonth,
    createdBy: user.username, createdByName: user.name, createdAt: nowVN(),
    decidedBy: null, decidedByName: null, decidedAt: null
  };
}

// Sửa 1 mục con Sử Dụng đã có (Số lượng/Đơn giá/VAT/Loại/Tháng mua thực tế/Lý do tái phân bổ/Ghi chú) —
// Nội dung/Mô tả/Danh Mục vẫn khoá cứng (ghi đè lại bằng giá trị SẴN CÓ của chính dòng con, không đổi).
function updateBudgetLineChild(user, item, parent, payload) {
  if (!canManageBudget(user) && !(user.perms?.budgetCreate && parent.dept === user.dept)) {
    throw new HttpError(403, 'Bạn không có quyền sửa mục sử dụng này');
  }
  if (item.stage !== 'USED' || item.parentId == null) throw new HttpError(409, 'Không tìm thấy mục sử dụng hợp lệ');
  const childPayload = { ...payload, content: item.content, description: item.description, itemCategory: item.itemCategory,
    budgetYear: item.budgetYear, budgetMonth: item.budgetMonth };
  normalizeBudgetLineCoreFields(childPayload);

  const purchaseMonth = Number(payload?.purchaseMonth);
  if (!Number.isFinite(purchaseMonth) || purchaseMonth < 1 || purchaseMonth > 12) {
    throw new HttpError(400, 'Vui lòng nhập Tháng mua thực tế hợp lệ (1-12)');
  }
  const reallocationChanged = childPayload.budgetType !== parent.budgetType;
  const reallocationReason = String(payload?.reallocationReason || '').trim().slice(0, 300);
  if (reallocationChanged && !reallocationReason) {
    throw new HttpError(400, 'Loại ngân sách khác dòng cha — vui lòng nhập Lý do tái phân bổ');
  }
  item.quantity = childPayload.quantity; item.unitPrice = childPayload.unitPrice; item.vatPercent = childPayload.vatPercent;
  item.totalAmount = childPayload.totalAmount; item.budgetType = childPayload.budgetType;
  item.purchaseMonth = purchaseMonth;
  item.reallocationReason = reallocationChanged ? reallocationReason : '';
  item.note = childPayload.note;
  return item;
}

// Tính lại usageStatus của dòng cha — gọi SAU MỖI lần thêm/sửa/xoá mục con (route tự đọc lại đủ danh
// sách mục con mới nhất truyền vào đây, xem mục 1.5 tài liệu gốc "số liệu luôn đúng theo thời gian
// thực"). Trả về BẢN SAO đã cập nhật usageStatus của item cha (caller tự lưu qua withLockedRecordForCollection()).
// LỖI ĐÃ VÁ (rà soát chuyên sâu Tổng Hợp, 9/2026): trước đây usedTotal VƯỢT parent.totalAmount vẫn bị
// gộp chung vào 'USED' (badge xanh "✅ Đã dùng hết") y hệt trường hợp dùng ĐÚNG 100% — không có tín hiệu
// nào phân biệt "đã dùng hết đúng ngân sách" với "đã chi VƯỢT ngân sách đã duyệt", người ghi nhận chỉ
// cần quyền budgetCreate (không cần budgetManage) đã ghi được bao nhiêu tuỳ ý mà không ai cảnh báo, chỉ
// lộ ra ở tab Báo Cáo (cột "Chênh Lệch", cần quyền xem báo cáo riêng). Thêm trạng thái OVER_BUDGET riêng
// để badge hiển thị TRỰC TIẾP ngay trên tab Sử Dụng (nơi phần lớn người dùng thao tác hàng ngày).
function recomputeBudgetLineUsageStatus(parent, children) {
  const usedTotal = (children || []).reduce((sum, c) => sum + (Number(c.totalAmount) || 0), 0);
  parent.usageStatus = usedTotal <= 0 ? 'NOT_USED'
    : (usedTotal > parent.totalAmount ? 'OVER_BUDGET' : (usedTotal >= parent.totalAmount ? 'USED' : 'PARTIALLY_USED'));
  return parent;
}

// checkFn cho deleteRecordForCollection() khi xoá dòng CHA Sử Dụng — route tự kiểm tra "chưa có mục con
// nào" TRƯỚC KHI gọi xoá (cần đọc cả collection, checkFn ở đây chỉ gác thêm quyền + đúng loại dòng).
function assertCanDeleteBudgetLineUsedParent(user, item) {
  if (!canManageBudget(user)) throw new HttpError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được xoá dòng Sử Dụng');
  if (item.stage !== 'USED' || item.parentId != null) throw new HttpError(409, 'Không tìm thấy dòng Sử Dụng cha hợp lệ');
}
function assertCanDeleteBudgetLineChild(user, item, parent) {
  if (!canManageBudget(user) && !(user.perms?.budgetCreate && parent && parent.dept === user.dept)) {
    throw new HttpError(403, 'Bạn không có quyền xoá mục sử dụng này');
  }
  if (item.stage !== 'USED' || item.parentId == null) throw new HttpError(409, 'Không tìm thấy mục sử dụng hợp lệ');
}
// Xoá dòng cha Sử Dụng xong -> "mở khoá" lại dòng Phê Duyệt gốc (quay về SUBMITTED, xoá decidedBy/
// decidedAt) để duyệt lại được — dùng cho trường hợp lỡ duyệt nhầm (mục 3.3 tài liệu gốc).
function reopenBudgetLineAfterUsedParentDeleted(sourceApprovedLine) {
  sourceApprovedLine.status = 'SUBMITTED';
  sourceApprovedLine.decidedBy = null;
  sourceApprovedLine.decidedByName = null;
  sourceApprovedLine.decidedAt = null;
  return sourceApprovedLine;
}

// ===================== ĐĂNG KÝ XE (Lái Xe tự xác nhận) =====
// Lái xe được phân công (carReg.assignedDriverUsername, gán lúc duyệt — xem applyWorkflowAction() ở
// lib/workflowEngine.js) tự vào sub-tab "Lái Xe" xác nhận đúng chuyến của mình, giống khuôn tự-xác-nhận
// đã dùng cho confirmUniformAllocation() ở trên — chỉ đúng người được gán mới xác nhận được.
function canConfirmCarDriverAssignment(user, carReg) {
  return !!(carReg?.assignedDriverUsername && user?.username === carReg.assignedDriverUsername);
}

function confirmCarDriverAssignment(user, carReg) {
  if (!canConfirmCarDriverAssignment(user, carReg)) {
    throw new HttpError(403, 'Bạn không phải là lái xe được phân công cho phiếu đăng ký này');
  }
  if (carReg.status !== 'APPROVED') {
    throw new HttpError(409, 'Chỉ xác nhận được khi phiếu đăng ký đã được phê duyệt xong toàn bộ');
  }
  if (carReg.driverConfirmed) {
    throw new HttpError(409, 'Phiếu đăng ký này đã được xác nhận trước đó');
  }
  carReg.driverConfirmed = true;
  carReg.driverConfirmedAt = nowVN();
  // Mục 2 (yêu cầu nghiệp vụ 9/2026): trạng thái phải PHẢN ÁNH đúng đã có lái xe nhận chuyến hay chưa
  // — trước đây driverConfirmed chỉ là cờ ngầm, status vẫn hiện y hệt "Đã Duyệt" nên không phân biệt
  // được qua danh sách/badge. IN_PROGRESS là trạng thái TRUNG GIAN mới, nằm giữa APPROVED và
  // AWAITING_EVALUATION (xem endCarTrip() ngay dưới — điều kiện đầu vào đã đổi theo).
  carReg.status = 'IN_PROGRESS';
  return carReg;
}

// "Xác Nhận Đăng Ký" THEO NHÓM (yêu cầu nghiệp vụ 11/2026 — người dùng: "lái xe thì sẽ xác nhận trên
// group phiếu đúng không?") — khi 1 phiếu thuộc 1 nhóm "Ghép Xe Chung" (tripGroupId, xem combineCarTrips()
// ở trên), lái xe chỉ cần xác nhận 1 LẦN DUY NHẤT (trên phiếu bất kỳ của nhóm) thay vì phải mở lại từng
// phiếu để xác nhận riêng lẻ — vì về bản chất đây là CÙNG 1 chuyến đi thật (1 xe, 1 tài xế, cùng khung
// giờ), xác nhận riêng từng phiếu chỉ gây thao tác thừa. Hàm này nhận itemsById ĐÃ ĐƯỢC KHOÁ (toàn bộ
// phiếu cùng tripGroupId + cùng assignedDriverUsername với phiếu chính, do caller routes/records.js tự
// đọc+khoá) — phiếu CHÍNH (primaryId) PHẢI xác nhận được bình thường (throw nếu không, giữ nguyên hành
// vi cũ của confirmCarDriverAssignment()); các phiếu ĐỒNG HÀNH khác trong nhóm được xác nhận HỘ theo
// kiểu "cố gắng tốt nhất" (bỏ qua êm, KHÔNG throw) nếu chúng không đủ điều kiện (đã xác nhận trước đó,
// hoặc không còn ở APPROVED, hoặc (phòng hờ dữ liệu lệch) lỡ khác tài xế) — 1 phiếu đồng hành có vấn đề
// không được phép chặn xác nhận của CẢ NHÓM.
function confirmCarDriverAssignmentGroup(user, primaryId, itemsById) {
  const primary = itemsById.get(primaryId);
  if (!primary) throw new HttpError(404, 'Không tìm thấy hồ sơ');
  confirmCarDriverAssignment(user, primary); // throw bình thường nếu phiếu chính không xác nhận được.
  const confirmedIds = [primary.id];
  for (const item of itemsById.values()) {
    if (item.id === primary.id) continue;
    if (item.status !== 'APPROVED' || item.driverConfirmed) continue; // đã xong/không còn đủ điều kiện — bỏ qua êm.
    if (!canConfirmCarDriverAssignment(user, item)) continue; // phòng hờ dữ liệu lệch tài xế trong nhóm.
    confirmCarDriverAssignment(user, item);
    confirmedIds.push(item.id);
  }
  return { itemsById, confirmedIds };
}

// ===================== ĐĂNG KÝ XE > "Kết Thúc Chuyến" (lái xe) + "Đánh Giá" (người đăng ký) =====
// 2 bước MỚI sau khi lái xe đã "Xác Nhận Đăng Ký" (confirmCarDriverAssignment ở trên) — trước đây
// APPROVED là trạng thái CUỐI với xe (chỉ Hủy Chuyến/Đổi Tài Xế-Xe), nay thêm luồng "hoàn thành thật":
// (1) Lái xe kết thúc chuyến (endCarTrip) -> nhập số KM đã đi, chuyển AWAITING_EVALUATION; (2) người
// đăng ký phiếu (creator, KHÔNG cho admin/carDispatch làm hộ — khác canCancelCarReg() ở dưới, đây là
// yêu cầu nghiệp vụ riêng: chỉ đúng người đăng ký mới xác nhận "đúng chuyến mình đăng ký") Đánh Giá
// (evaluateCarTrip) -> bắt buộc, cho phép chỉnh lại KM lái xe nhập, chuyển COMPLETED. driverReportedKm
// giữ NGUYÊN giá trị lái xe nhập ban đầu (audit trail, không bị ghi đè) trong khi actualKm là giá trị
// "hiện hành" (= driverReportedKm lúc mới kết thúc chuyến, có thể bị người đánh giá sửa lại).
// LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Cao — "phiếu Taxi không bao giờ tới được COMPLETED"):
// phiếu được phân công đi TAXI (Loại xe cụ thể có cờ isTaxi, xem danh mục carVehicleTypes) theo THIẾT
// KẾ không có tài xế hệ thống nào (applyWorkflowAction()/reassignCarDispatch() còn XOÁ hẳn tài xế khi
// chuyển sang Taxi) — nhưng cả 3 mốc sau duyệt (Xác Nhận Đăng Ký/Kết Thúc Chuyến/Đánh Giá) trước đây
// đều bắt buộc khớp assignedDriverUsername hoặc đòi status IN_PROGRESS (chỉ đạt được qua bước Xác Nhận
// của tài xế), nên APPROVED là NGÕ CỤT: không ai kết thúc/đánh giá được, phiếu Taxi mãi không hoàn
// thành và không bao giờ có actualKm để báo cáo. Nay với phiếu Taxi: người đăng ký (creator) HOẶC
// Người Điều Hành Xe (carDispatch)/admin tự thực hiện "Kết Thúc Chuyến" + "Đánh Giá" — bỏ qua yêu cầu
// khớp tài xế/driverConfirmed, giữ NGUYÊN mọi ràng buộc cũ cho phiếu xe đội nhà (có tài xế).
// carVehicleTypes: CALLER (routes/records.js) đọc danh mục rồi truyền vào — hàm thuần, không tự đọc DB
// (cùng khuôn reassignCarDispatch()). Thiếu tham số này (chỗ gọi cũ/test cũ) thì coi như không phải
// Taxi -> hành vi y hệt trước khi vá.
function isTaxiCarReg(carReg, carVehicleTypes) {
  if (!carReg?.assignedVehicleType) return false;
  const matched = (carVehicleTypes || []).find(t => t.name === carReg.assignedVehicleType);
  return !!matched?.isTaxi;
}

function canManageTaxiCarTrip(user, carReg) {
  if (!user || !carReg) return false;
  return !!(carReg.creator === user.username || user.perms?.admin || user.perms?.carDispatch);
}

function canEndCarTrip(user, carReg, carVehicleTypes) {
  if (carReg?.assignedDriverUsername && user?.username === carReg.assignedDriverUsername) return true;
  if (isTaxiCarReg(carReg, carVehicleTypes)) return canManageTaxiCarTrip(user, carReg);
  return false;
}

function endCarTrip(user, carReg, payload, carVehicleTypes) {
  const isTaxi = isTaxiCarReg(carReg, carVehicleTypes);
  if (!canEndCarTrip(user, carReg, carVehicleTypes)) {
    throw new HttpError(403, isTaxi
      ? 'Chỉ người đăng ký phiếu hoặc Người Điều Hành Xe mới kết thúc được chuyến Taxi này'
      : 'Bạn không phải là lái xe được phân công cho phiếu đăng ký này');
  }
  // Phiếu Taxi không có bước "Xác Nhận Đăng Ký" nên đứng ở APPROVED — vẫn chấp nhận IN_PROGRESS cho hồ
  // sơ cũ đã lỡ chuyển trạng thái trước khi có bản vá này (không để sót phiếu nào không xử lý tiếp được).
  if (isTaxi) {
    if (carReg.status !== 'APPROVED' && carReg.status !== 'IN_PROGRESS') {
      throw new HttpError(409, 'Chỉ kết thúc chuyến được khi phiếu đã được phê duyệt xong toàn bộ');
    }
  } else {
    if (carReg.status !== 'IN_PROGRESS') {
      throw new HttpError(409, 'Chỉ kết thúc chuyến được khi đã xác nhận nhận chuyến (đang thực hiện)');
    }
    if (!carReg.driverConfirmed) {
      throw new HttpError(409, 'Bạn cần xác nhận nhận chuyến trước khi kết thúc chuyến');
    }
  }
  if (carReg.tripEndedAt) {
    throw new HttpError(409, 'Chuyến này đã được kết thúc trước đó');
  }
  const km = Number(payload?.km);
  if (!Number.isFinite(km) || km < 0) {
    throw new HttpError(400, 'Số km đã đi không hợp lệ');
  }
  carReg.driverReportedKm = km;
  carReg.actualKm = km;
  carReg.tripEndedAt = nowVN();
  carReg.status = 'AWAITING_EVALUATION';
  return carReg;
}

// Phiếu Taxi (xem isTaxiCarReg() ở trên): ngoài creator, cho phép Người Điều Hành Xe (carDispatch)/
// admin đánh giá hộ — không có tài xế hệ thống nào chịu trách nhiệm chuyến này, và nếu người đăng ký
// nghỉ việc/khoá tài khoản thì phiếu Taxi sẽ treo mãi ở AWAITING_EVALUATION như lỗi vừa vá ở trên.
//
// allUsers: DANH SÁCH TOÀN BỘ user (caller truyền vào, xem routes/records.js getFreshUser() -> req.allUsers)
// — LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Cao): phiếu ĐỘI NHÀ (không phải Taxi) TRƯỚC
// ĐÂY chỉ `creator` đánh giá được, kể cả admin/carDispatch không được — người đăng ký nghỉ việc/bị khoá
// tài khoản SAU KHI phiếu đã chuyển AWAITING_EVALUATION làm phiếu kẹt VĨNH VIỄN ở trạng thái này, không
// ai đóng chuyến được. Mở thêm lối thoát: admin/carDispatch cũng đánh giá được phiếu ĐỘI NHÀ khi
// `creator.active === false` (đã nghỉ việc/khoá tài khoản) — chọn phương án mở rộng NGƯỜI ĐƯỢC PHÉP đánh
// giá (thay vì bỏ qua bước đánh giá) để giữ được đầy đủ dữ liệu đánh giá nếu Hành Chính vẫn muốn nhập.
function canEvaluateCarTrip(user, carReg, carVehicleTypes, allUsers) {
  if (!carReg || !user) return false;
  if (user.username === carReg.creator) return true;
  if (isTaxiCarReg(carReg, carVehicleTypes)) return canManageTaxiCarTrip(user, carReg);
  if (user.perms?.admin || user.perms?.carDispatch) {
    const creator = (allUsers || []).find(u => u.username === carReg.creator);
    if (creator && creator.active === false) return true;
  }
  return false;
}

// Đánh giá chuyến bằng SAO (yêu cầu người dùng 9/2026): 1-5 sao (Không hài lòng...Rất tốt). 1-4 sao hiện
// thêm câu hỏi "Điều gì cần thay đổi?" (chọn nhiều từ danh mục carEvaluationIssues, admin tự sửa — xem
// defaults.js/lib/catalogRename.js). 1-2 sao BẮT BUỘC chọn ít nhất 1 lý do mới đánh giá được; 3-4 sao
// KHÔNG bắt buộc; 5 sao LUÔN xoá sạch issues (kể cả nếu client cố tình gửi kèm — không tin dữ liệu client
// gửi lên, tự suy lại theo đúng rating vừa nhận, cùng triết lý validate độc lập server luôn áp dụng trong
// hệ thống này).
function validateCarEvaluationRating(payload, carEvaluationIssues) {
  const rating = Number(payload?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpError(400, 'Vui lòng chọn mức đánh giá từ 1 đến 5 sao');
  }
  const validIssues = new Set(Array.isArray(carEvaluationIssues) ? carEvaluationIssues : []);
  const rawIssues = Array.isArray(payload?.issues) ? payload.issues : [];
  let issues = rawIssues
    .map((x) => String(x || '').trim())
    .filter((x) => x && validIssues.has(x));
  issues = [...new Set(issues)];
  if (rating === 5) {
    issues = [];
  } else if (rating <= 2 && issues.length === 0) {
    throw new HttpError(400, 'Đánh giá 1-2 sao bắt buộc chọn ít nhất 1 lý do "Điều gì cần thay đổi?"');
  }
  return { rating, issues };
}

function evaluateCarTrip(user, carReg, payload, carVehicleTypes, allUsers, carEvaluationIssues) {
  if (!canEvaluateCarTrip(user, carReg, carVehicleTypes, allUsers)) {
    throw new HttpError(403, 'Chỉ người đăng ký phiếu này mới được đánh giá chuyến đi (trừ khi người đó đã nghỉ việc/khoá tài khoản — khi đó admin/Người Điều Hành Xe đánh giá hộ được)');
  }
  if (carReg.status !== 'AWAITING_EVALUATION') {
    throw new HttpError(409, 'Chỉ đánh giá được khi lái xe đã kết thúc chuyến, đang chờ đánh giá');
  }
  const { rating, issues } = validateCarEvaluationRating(payload, carEvaluationIssues);
  if (payload && payload.km !== undefined && payload.km !== null && payload.km !== '') {
    const km = Number(payload.km);
    if (!Number.isFinite(km) || km < 0) {
      throw new HttpError(400, 'Số km đã đi không hợp lệ');
    }
    carReg.actualKm = km;
  }
  const comment = String(payload?.comment || '').trim();
  if (comment) carReg.evaluationComment = comment.slice(0, 2000);
  carReg.evaluationRating = rating;
  carReg.evaluationIssues = issues;
  carReg.evaluatedAt = nowVN();
  carReg.evaluatedBy = user.username;
  carReg.evaluatedByName = user.name;
  carReg.status = 'COMPLETED';
  return carReg;
}

// ===================== ĐĂNG KÝ XE > "Hủy chuyến" / "Đổi tài xế-xe" SAU KHI ĐÃ DUYỆT (Fix 4, đợt rà
// soát nghiệp vụ) =====================
// TRƯỚC ĐÂY 1 phiếu đã APPROVED là NGÕ CỤT — không có cách nào huỷ chuyến hay đổi lại tài xế/xe đã
// phân công ngoài admin xoá cứng hẳn bản ghi (mất hết lịch sử). Người dùng đã xác nhận "Thêm nút Hủy/
// Đổi sau duyệt" — mirror ĐÚNG cơ chế Huỷ của Phòng Họp (canCancelMeeting() ở public/js/core.js +
// routes/meetingActions.js action "cancel"): mọi user LUÔN huỷ được chuyến do CHÍNH MÌNH đăng ký
// (creator === self, không cần quyền gì thêm) — carDispatch ("Người Điều Hành Xe", đúng quyền đang
// dùng cho phân công xe/lái xe lúc duyệt, xem applyWorkflowAction() ở lib/workflowEngine.js)/admin huỷ
// được BẤT KỲ chuyến nào của ai (đổi vai "Người quản lý phòng họp" -> "Người Điều Hành Xe", cùng tinh
// thần "ai quản lý tài nguyên chung thì huỷ được hộ người khác").
// SỬA (theo yêu cầu người dùng 9/2026): TRƯỚC ĐÂY carDispatch (Người Điều Hành Xe) cũng huỷ được —
// gây hiểu nhầm khi nút "Hủy" hiện chung khung với Từ Chối/Bổ Sung/Duyệt lúc phiếu còn PENDING bước 1.
// Nay CHỈ admin/chính người đăng ký (creator) mới huỷ được — Người Điều Hành Xe/người duyệt muốn chặn 1
// phiếu đang chờ duyệt thì dùng nút "❌ Từ Chối" sẵn có (đạt hiệu quả tương đương, không cần "Hủy" riêng).
function canCancelCarReg(user, carReg) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  return !!(carReg && carReg.creator === user.username);
}

// action mới, áp dụng cho phiếu ĐÃ APPROVED/IN_PROGRESS (đã duyệt xong, kể cả lái xe đã xác nhận nhận
// chuyến nhưng CHƯA thực sự kết thúc chuyến — xem confirmCarDriverAssignment()/endCarTrip() ở trên)
// HOẶC đang PENDING ở đúng bước 1 (chưa ai duyệt gì cả — người đăng ký có quyền rút lại phiếu của
// chính mình trước khi bất kỳ ai xử lý). Phiếu đang PENDING nhưng đã qua ít nhất 1 bước duyệt
// (currentStep > 1) thì KHÔNG cho tự hủy ở đây nữa — tránh phá quy trình đang dở; người duyệt bước
// hiện tại có thể Từ Chối thay. Phiếu đã AWAITING_EVALUATION/COMPLETED (chuyến đã thực sự kết thúc)
// cũng KHÔNG cho hủy nữa — không thể "hủy" 1 chuyến đã đi xong. CANCELLED là trạng thái KẾT THÚC cho
// carRegs — findCarPlateConflict() ở lib/workflowEngine.js đã SẴN loại trừ 'CANCELLED' khỏi kiểm tra
// trùng biển số nên chuyến bị huỷ tự động "nhả" lại biển số/khung giờ cho phiếu khác mà không cần sửa
// gì thêm ở đó.
function cancelCarReg(user, item, payload) {
  if (!canCancelCarReg(user, item)) {
    throw new HttpError(403, 'Bạn không có quyền hủy chuyến đăng ký xe này');
  }
  const cancellableAtStep1 = item.status === 'PENDING' && (item.currentStep || 1) <= 1;
  const cancellablePostApproval = item.status === 'APPROVED' || item.status === 'IN_PROGRESS';
  if (!cancellablePostApproval && !cancellableAtStep1) {
    throw new HttpError(409, 'Chỉ hủy được chuyến chưa ai duyệt (bước 1), đã phê duyệt xong, hoặc đang chờ thực hiện (có thể đã hủy/kết thúc chuyến/xử lý ở nơi khác)');
  }
  const reason = String(payload?.reason || '').trim();
  item.status = 'CANCELLED';
  item.cancelledAt = nowVN();
  item.cancelledBy = user.username;
  item.cancelledByName = user.name;
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'CANCELLED', comment: reason, time: nowVN() });
  return item;
}

// "Đổi tài xế-xe" — CHỈ Người Điều Hành Xe (carDispatch)/admin, áp dụng cho phiếu ĐÃ APPROVED hoặc
// IN_PROGRESS (đã duyệt xong, kể cả sau khi lái xe đã xác nhận nhận chuyến nhưng chưa thực sự kết
// thúc chuyến — mục 2 thêm trạng thái IN_PROGRESS ở giữa, dispatcher vẫn cần đổi được tài xế/xe lúc
// này, VD tài xế cũ đột xuất không đi được) — applyWorkflowAction() (lib/workflowEngine.js) chỉ cho
// gán/đổi tài xế-xe TRONG LÚC còn PENDING (mỗi lần Duyệt/Từ chối ở 1 bước), khoá cứng ngay dòng đầu
// (`item[statusField] !== 'PENDING'` -> throw 409) nên KHÔNG thể tái dùng thẳng hàm đó cho phiếu đã
// xong toàn bộ quy trình — đây là hàm RIÊNG, cùng logic gán/kiểm tra trùng biển số/reset xác nhận lái
// xe cũ (mirror ĐÚNG đoạn extraFields ở applyWorkflowAction(), không viết lại cách kiểm tra), chỉ khác
// điều kiện trạng thái đầu vào.
function reassignCarDispatch(user, item, payload, existingCarRegs, users, carVehicleTypes, carTaxiCompanies) {
  if (!(user?.perms?.admin || user?.perms?.carDispatch)) {
    throw new HttpError(403, 'Bạn không có quyền phân công lại xe/lái xe (cần quyền Người Điều Hành Xe)');
  }
  if (item.status !== 'APPROVED' && item.status !== 'IN_PROGRESS') {
    throw new HttpError(409, 'Chỉ đổi tài xế/xe được cho chuyến đã phê duyệt xong (có thể đã hủy/xử lý ở nơi khác)');
  }
  const { findCarPlateConflict, findCarDriverConflict, assertValidCarAssignmentCatalogs } = require('./workflowEngine'); // require trễ
  // (bên trong hàm) — tránh vòng lặp require ở mức module (workflowEngine.js không require lại
  // recordActions.js nên an toàn).
  // Đối chiếu danh mục "Loại Xe Cụ Thể"/"Hãng Taxi" — CÙNG hàm applyWorkflowAction() đang dùng cho
  // nhánh DUYỆT (xem assertValidCarAssignmentCatalogs() ở lib/workflowEngine.js, LỖI ĐÃ VÁ 10/2026).
  assertValidCarAssignmentCatalogs(payload, carVehicleTypes, carTaxiCompanies, HttpError);
  const newPlate = String(payload?.assignedPlate || '').trim();
  if (newPlate && newPlate !== item.assignedPlate) {
    const conflict = findCarPlateConflict(existingCarRegs, item.id, newPlate, item.startTime, item.endTime);
    if (conflict) {
      // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Lỗi 409 trùng biển số/tài xế lộ mã phiếu xe phòng ban
      // khác") — xem chú thích đầy đủ tại findCarPlateConflict() ở lib/workflowEngine.js (cùng lỗi,
      // cùng lý do, mirror findMeetingConflict() đã vá ở lib/createValidation.js).
      throw new HttpError(409, `Biển số "${newPlate}" đã được gán cho 1 chuyến khác trùng khung giờ này`);
    }
  }
  const assignedVehicleType = String(payload?.assignedVehicleType || '').trim();
  const assignedTaxiCompany = String(payload?.assignedTaxiCompany || '').trim();
  const assignedDriverUsername = String(payload?.assignedDriverUsername || '').trim();
  const extraSnapshot = {};
  // Lái xe PHẢI là 1 tài khoản hệ thống có thật (mirror applyWorkflowAction()) — server tự tra display
  // name, không tin bất kỳ text nào client gửi kèm.
  if (assignedDriverUsername && assignedDriverUsername !== item.assignedDriverUsername) {
    const driverUser = (users || []).find(u => u.username === assignedDriverUsername && u.active !== false);
    if (!driverUser) throw new HttpError(400, 'Không tìm thấy tài khoản lái xe này (hoặc đã bị khoá)');
    const driverConflict = findCarDriverConflict(existingCarRegs, item.id, driverUser.username, item.startTime, item.endTime);
    if (driverConflict) {
      // LỖI ĐÃ VÁ (re-audit lần 5, mức TB) — cùng lý do bỏ conflict.code ở findCarPlateConflict() ngay trên.
      throw new HttpError(409, `Tài xế "${driverUser.name}" đã được phân công cho 1 chuyến khác trùng khung giờ này`);
    }
    item.assignedDriverUsername = driverUser.username;
    item.assignedDriver = driverUser.name;
    extraSnapshot.assignedDriverUsername = driverUser.username;
    extraSnapshot.assignedDriver = driverUser.name;
    // Đổi sang lái xe khác -> hủy xác nhận cũ (nếu phiếu đã được lái xe cũ xác nhận) — trách nhiệm
    // chuyến đi đã chuyển sang người khác, không thể giữ "đã xác nhận" hộ người cũ (mirror
    // applyWorkflowAction()).
    // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): trước đây chỉ reset driverConfirmed mà KHÔNG đưa
    // status về lại APPROVED khi đổi tài xế lúc đang IN_PROGRESS — phiếu bị KẸT VĨNH VIỄN vì
    // confirmCarDriverAssignment() (tài xế MỚI xác nhận) yêu cầu status==='APPROVED', còn endCarTrip()
    // (tài xế CŨ kết thúc chuyến) yêu cầu driverConfirmed===true — cả 2 điều kiện không thể cùng đúng
    // sau khi reset, không ai xử lý tiếp được ngoài Hủy Chuyến hẳn. Nay đưa status về APPROVED để tài
    // xế mới xác nhận lại từ đầu, đúng đúng ý nghĩa "chuyến đang chờ tài xế xác nhận".
    if (item.driverConfirmed) {
      item.driverConfirmed = false;
      item.driverConfirmedAt = null;
    }
    if (item.status === 'IN_PROGRESS') {
      item.status = 'APPROVED';
    }
  }
  // Đổi "Loại xe cụ thể" sang Taxi/không-Taxi -> dọn field "đối lập" (BKS cố định vs Hãng Taxi) để không
  // để sót dữ liệu cũ (mirror ĐÚNG logic ở applyWorkflowAction(), lib/workflowEngine.js). Mục 3 (yêu cầu
  // nghiệp vụ 9/2026): chuyển sang Taxi thì xe không còn thuộc đội xe công ty nữa — XOÁ LUÔN tài xế đã
  // gán (trước đây chỉ dọn biển số, để sót tài xế cũ treo lại dù xe giờ là taxi ngoài).
  if (assignedVehicleType && assignedVehicleType !== item.assignedVehicleType) {
    const matchedType = (carVehicleTypes || []).find(t => t.name === assignedVehicleType);
    if (matchedType?.isTaxi) {
      item.assignedPlate = '';
      if (item.assignedDriverUsername || item.assignedDriver) {
        item.assignedDriverUsername = '';
        item.assignedDriver = '';
        extraSnapshot.assignedDriverUsername = '';
        extraSnapshot.assignedDriver = '';
        if (item.driverConfirmed) {
          item.driverConfirmed = false;
          item.driverConfirmedAt = null;
        }
      }
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Cao): nhánh CHUYỂN SANG TAXI này xoá tài xế + reset
      // driverConfirmed nhưng KHÔNG đưa status về APPROVED khi phiếu đang IN_PROGRESS — đúng lỗi "phiếu
      // kẹt vĩnh viễn" đã vá cho nhánh ĐỔI TÀI XẾ ngay phía trên nhưng bỏ sót ở đây (endCarTrip() đòi
      // driverConfirmed===true, confirmCarDriverAssignment() đòi status==='APPROVED' — sau khi reset
      // không điều kiện nào còn đúng). Với Taxi thì phiếu đứng ở APPROVED chờ creator/carDispatch tự
      // "Kết Thúc Chuyến" (xem canEndCarTrip()/isTaxiCarReg() ở trên).
      if (item.status === 'IN_PROGRESS') {
        item.status = 'APPROVED';
      }
    } else {
      item.assignedTaxiCompany = '';
    }
  }
  if (newPlate) { item.assignedPlate = newPlate; extraSnapshot.assignedPlate = newPlate; }
  if (assignedVehicleType) { item.assignedVehicleType = assignedVehicleType; extraSnapshot.assignedVehicleType = assignedVehicleType; }
  if (assignedTaxiCompany) { item.assignedTaxiCompany = assignedTaxiCompany; extraSnapshot.assignedTaxiCompany = assignedTaxiCompany; }
  if (!Object.keys(extraSnapshot).length) throw new HttpError(400, 'Vui lòng nhập ít nhất 1 thay đổi (xe/biển số/lái xe)');
  item.history = item.history || [];
  item.history.push({ step: item.currentStep || 0, approver: user.name, username: user.username, action: 'REASSIGNED', comment: String(payload?.comment || '').trim(), time: nowVN(), ...extraSnapshot });
  return item;
}

// "Ghép Xe Chung" (yêu cầu nghiệp vụ 11/2026 — người dùng phát hiện qua lỗi thật production "Biển số đã
// được gán cho 1 chuyến khác trùng khung giờ": "nếu đã xe đk trước rồi mình sẽ cần kt số người đi ... khi
// người điều hành thấy ít có thể có nút ghép xe chung"). Người Điều Hành Xe CHỦ Ý gán CÙNG 1 xe/tài xế
// cho NHIỀU phiếu carRegs KHÁC NHAU (vd nhiều chuyến cùng lộ trình/khung giờ nhưng mỗi phiếu đăng ký ít
// người, dồn chung 1 xe tiết kiệm) — khác HẲN findCarPlateConflict()/findCarDriverConflict() (lib/
// workflowEngine.js) vốn CHẶN CỨNG đúng tình huống trùng này vì mặc định đó là trùng NHẦM, không phải
// chủ ý. Thiết kế thành 1 HÀNH ĐỘNG ĐỘC LẬP, hoàn toàn tách khỏi applyWorkflowAction()/
// reassignCarDispatch() ở trên (KHÔNG sửa logic/điều kiện của 2 hàm đó) — chỉ làm phần GÁN xe/tài xế,
// không đổi bước duyệt (status PENDING vẫn giữ PENDING, APPROVED/IN_PROGRESS giữ nguyên trừ việc đưa
// IN_PROGRESS->APPROVED khi đổi tài xế, mirror đúng reassignCarDispatch()) — người dùng vẫn Duyệt/Từ chối
// bình thường qua nút sẵn có sau khi đã ghép.
//
// MÔ HÌNH NHÓM (tripGroupId, thay cho combinedWithCarRegId 1-1 ban đầu — đổi theo yêu cầu người dùng
// 11/2026 "vẫn cho in 2 phiếu với 2 phòng đăng ký 1 xe trong 1 group ghép" + "báo cáo thể hiện những
// phòng nào đi cùng chuyến xe đó" + "lái xe xác nhận trên group phiếu" — cả 3 đều cần khái niệm NHÓM
// thật (N phiếu dùng chung 1 xe), không chỉ liên kết từng cặp): mọi phiếu trong cùng 1 nhóm mang CÙNG
// 1 `tripGroupId` = chuỗi id NHỎ NHẤT trong nhóm (tự tính lại mỗi lần ghép, KHÔNG cần sinh uuid riêng —
// id là BIGINT identity tăng dần nên luôn ổn định/duy nhất). Ghép 1 phiếu MỚI vào 1 nhóm đã có coi như
// HỢP NHẤT (union) nhóm cũ của phiếu A với nhóm cũ của phiếu B (nếu có) thành 1 nhóm lớn hơn, rồi gán
// LẠI tripGroupId mới (= id nhỏ nhất của nhóm hợp nhất) cho MỌI thành viên — vá đúng lỗ hổng "rác liên
// kết 1 chiều" mà đợt audit chéo 11/2026 phát hiện ở bản combinedWithCarRegId cũ (ghép lại A với C sau
// khi A đã ghép với B thì B bị "bỏ lại" với link cũ trỏ sai) — ở mô hình nhóm, MỌI thành viên nhóm luôn
// được ghi LẠI trong CÙNG 1 lệnh gọi (caller phải khoá+truyền đủ `itemsById` của TOÀN BỘ nhóm hợp nhất,
// xem routes/records.js), không còn thành viên nào "mồ côi".
//
// idA/idB: 2 phiếu người dùng THẬT SỰ chọn ở picker (quyết định quyền/trạng thái/payload gán xe) —
// itemsById: Map<id, record> của TOÀN BỘ nhóm hợp nhất ĐÃ ĐƯỢC KHOÁ (gồm A, B, và mọi thành viên nhóm cũ
// của A/B nếu có), do caller (routes/records.js) tự đọc existingCarRegs + tính toán rồi khoá qua
// withLockedDedicatedRecordsByIds('carRegs', [...idsHợpNhất], ...) TRƯỚC khi gọi hàm này — hàm này CHỈ
// sửa các object bên trong itemsById, KHÔNG tự đọc/khoá DB, KHÔNG tự lưu.
// Gọi findCarPlateConflict()/findCarDriverConflict() với DANH SÁCH ĐÃ LOẠI BỎ TOÀN BỘ thành viên nhóm
// (không chỉ idA/idB) để vẫn chặn đè nhầm lên 1 phiếu THỨ 3 không liên quan — chỉ bỏ qua đúng xung đột
// GIỮA các phiếu CÙNG nhóm đang ghép.
function combineCarTrips(user, idA, idB, itemsById, payload, existingCarRegs, users, carVehicleTypes, carTaxiCompanies) {
  if (!(user?.perms?.admin || user?.perms?.carDispatch)) {
    throw new HttpError(403, 'Bạn không có quyền ghép xe chung (cần quyền Người Điều Hành Xe)');
  }
  if (idA === idB) throw new HttpError(400, 'Không thể ghép 1 phiếu với chính nó');
  const itemA = itemsById.get(idA);
  const itemB = itemsById.get(idB);
  if (!itemA || !itemB) throw new HttpError(404, 'Không tìm thấy 1 trong 2 hồ sơ');
  const groupItems = [...itemsById.values()];
  const groupIds = new Set(itemsById.keys());
  const activeStatuses = ['PENDING', 'APPROVED', 'IN_PROGRESS'];
  for (const it of groupItems) {
    if (!activeStatuses.includes(it.status)) {
      throw new HttpError(409, `Phiếu "${it.code || it.id}" không ở trạng thái đang xử lý (có thể đã hủy/kết thúc chuyến) — không thể ghép xe chung`);
    }
  }
  const { findCarPlateConflict, findCarDriverConflict, assertValidCarAssignmentCatalogs } = require('./workflowEngine'); // require trễ, cùng lý do ở reassignCarDispatch() ngay trên.
  assertValidCarAssignmentCatalogs(payload, carVehicleTypes, carTaxiCompanies, HttpError);
  const assignedVehicleType = String(payload?.assignedVehicleType || '').trim();
  if (!assignedVehicleType) throw new HttpError(400, 'Vui lòng chọn Loại Xe Cụ Thể');
  const newPlate = String(payload?.assignedPlate || '').trim();
  const assignedTaxiCompany = String(payload?.assignedTaxiCompany || '').trim();
  const assignedDriverUsername = String(payload?.assignedDriverUsername || '').trim();
  const matchedType = (carVehicleTypes || []).find(t => t.name === assignedVehicleType);
  const isTaxi = !!matchedType?.isTaxi;
  if (!isTaxi && !newPlate) throw new HttpError(400, 'Vui lòng nhập Biển Số Xe');
  // Loại khỏi danh sách đối chiếu trùng TOÀN BỘ thành viên nhóm đang ghép — chỉ còn kiểm tra với các
  // phiếu KHÁC nhóm.
  const otherExisting = (existingCarRegs || []).filter(c => !groupIds.has(c.id));
  let driverUser = null;
  if (!isTaxi && newPlate) {
    const conflict = groupItems.find(it => findCarPlateConflict(otherExisting, it.id, newPlate, it.startTime, it.endTime));
    if (conflict) throw new HttpError(409, `Biển số "${newPlate}" đã được gán cho 1 chuyến khác trùng khung giờ này`);
  }
  if (!isTaxi && assignedDriverUsername) {
    driverUser = (users || []).find(u => u.username === assignedDriverUsername && u.active !== false);
    if (!driverUser) throw new HttpError(400, 'Không tìm thấy tài khoản lái xe này (hoặc đã bị khoá)');
    const driverConflict = groupItems.find(it => findCarDriverConflict(otherExisting, it.id, driverUser.username, it.startTime, it.endTime));
    if (driverConflict) throw new HttpError(409, `Tài xế "${driverUser.name}" đã được phân công cho 1 chuyến khác trùng khung giờ này`);
  }
  const comment = String(payload?.comment || '').trim();
  // Nhóm mới = id NHỎ NHẤT trong toàn bộ nhóm hợp nhất — ổn định (id chỉ tăng, không đổi lại nếu sau
  // này ghép thêm thành viên có id lớn hơn), không cần sinh uuid riêng.
  const newTripGroupId = String(Math.min(...groupIds));
  const memberCodes = groupItems.map(it => it.code);
  groupItems.forEach(item => {
    item.assignedVehicleType = assignedVehicleType;
    if (isTaxi) {
      item.assignedPlate = '';
      item.assignedTaxiCompany = assignedTaxiCompany;
      item.assignedDriverUsername = '';
      item.assignedDriver = '';
    } else {
      item.assignedPlate = newPlate;
      item.assignedTaxiCompany = '';
      if (driverUser) {
        item.assignedDriverUsername = driverUser.username;
        item.assignedDriver = driverUser.name;
      }
    }
    if (item.driverConfirmed) { item.driverConfirmed = false; item.driverConfirmedAt = null; }
    if (item.status === 'IN_PROGRESS') item.status = 'APPROVED';
    item.tripGroupId = newTripGroupId;
    item.history = item.history || [];
    item.history.push({
      step: item.currentStep || 0, approver: user.name, username: user.username, action: 'COMBINED',
      comment, time: nowVN(), tripGroupId: newTripGroupId,
      combinedWithCodes: memberCodes.filter(c => c !== item.code),
      assignedPlate: item.assignedPlate, assignedDriverUsername: item.assignedDriverUsername,
      assignedDriver: item.assignedDriver, assignedVehicleType: item.assignedVehicleType, assignedTaxiCompany: item.assignedTaxiCompany
    });
  });
  return itemsById;
}

// "Đổi Lộ Trình" (yêu cầu nghiệp vụ 10/2026): CHÍNH người đăng ký (creator) hoặc admin chủ động đổi Lộ
// Trình (điểm xuất phát/điểm đến/thêm điểm) + Ngày Kết Thúc của 1 phiếu, áp dụng được CẢ TRƯỚC lẫn SAU
// khi đã phê duyệt (PENDING/APPROVED/IN_PROGRESS) — khác REQUEST_CHANGES (lib/workflowEngine.js): đó là
// người DUYỆT bước hiện tại trigger, chỉ hoạt động lúc còn PENDING, đưa hồ sơ về NHÁP chờ người tạo sửa
// rồi tự gửi lại (2 bước). Ở đây là 1 HÀNH ĐỘNG ĐƠN của người tạo/admin — sửa xong là vào lại hàng chờ
// duyệt từ bước 1 NGAY, không qua bước NHÁP trung gian. applyWorkflowAction() khoá cứng "chỉ chạy khi
// status==='PENDING'" nên không tái dùng được cho phiếu đã APPROVED/IN_PROGRESS — viết hàm riêng, mirror
// điều kiện quyền của canCancelCarReg() + cách reset về bước 1 của resetForResubmit() (đã dùng cho luồng
// "Bổ Sung" carRegs ở trên) thay vì viết lại logic invalidate từ đầu.
// Ngày/Giờ XUẤT PHÁT (startTime): CÓ cho sửa, nhưng CHỈ khi chuyến CHƯA THỰC HIỆN — status PENDING
// (chưa ai duyệt xong) hoặc APPROVED (đã duyệt nhưng tài xế CHƯA xác nhận nhận chuyến). Khi đã
// IN_PROGRESS (tài xế đã "Xác Nhận Đăng Ký" — xem confirmCarDriverAssignment() ở trên), chuyến coi như
// đã bắt đầu, KHÔNG cho đổi giờ xuất phát nữa (chỉ còn Lộ Trình + Ngày Kết Thúc) — cần đổi cả ngày xuất
// phát lúc đó thì dùng Hủy Chuyến rồi đăng ký lại. Nút "Đổi Lộ Trình" ở client (module-dangkyxe.js) đã tự
// ẩn ô Ngày Xuất Phát lúc IN_PROGRESS, nhưng server LUÔN tự chặn lại ở đây (không tin riêng lớp UI).
function canChangeCarRegRoute(user, carReg) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  return !!(carReg && carReg.creator === user.username);
}

function changeCarRegRoute(user, item, payload) {
  if (!canChangeCarRegRoute(user, item)) {
    throw new HttpError(403, 'Bạn không có quyền đổi lộ trình phiếu đăng ký xe này');
  }
  if (!['PENDING', 'APPROVED', 'IN_PROGRESS'].includes(item.status)) {
    throw new HttpError(409, 'Chỉ đổi lộ trình được khi phiếu đang chờ duyệt hoặc đã phê duyệt xong (có thể đã hủy/kết thúc chuyến/xử lý ở nơi khác)');
  }
  const points = (Array.isArray(payload?.routePoints) ? payload.routePoints : []).map(p => String(p || '').trim()).filter(Boolean);
  if (points.length < 2) throw new HttpError(400, 'Vui lòng nhập ít nhất Điểm xuất phát và 1 điểm đến');
  const newEndTime = String(payload?.endTime || '').trim();
  if (!newEndTime) throw new HttpError(400, 'Vui lòng nhập Ngày Kết Thúc mới');
  const rawNewStartTime = payload?.startTime !== undefined ? String(payload.startTime || '').trim() : '';
  let newStartTime = item.startTime;
  if (rawNewStartTime && rawNewStartTime !== item.startTime) {
    if (item.status === 'IN_PROGRESS') {
      throw new HttpError(400, 'Chuyến đã bắt đầu (tài xế đã xác nhận nhận chuyến) — không thể đổi Ngày/Giờ Xuất Phát nữa');
    }
    const pastError = pastStartError(rawNewStartTime, 'Giờ xuất phát');
    if (pastError) throw new HttpError(400, pastError);
    newStartTime = rawNewStartTime;
  }
  const startMs = new Date(newStartTime).getTime();
  const endMs = new Date(newEndTime).getTime();
  if (!Number.isFinite(startMs)) throw new HttpError(400, 'Ngày/Giờ Xuất Phát không hợp lệ');
  if (!Number.isFinite(endMs)) throw new HttpError(400, 'Ngày Kết Thúc không hợp lệ');
  if (startMs >= endMs) throw new HttpError(400, 'Ngày Kết Thúc phải sau Ngày/Giờ Xuất Phát');
  const newDestination = points.join(' → ');
  const oldDestination = item.destination;
  const oldStartTime = item.startTime;
  const oldEndTime = item.endTime;
  // Phần phân công xe/lái xe (nếu đã có, tức phiếu đã qua duyệt) không còn ý nghĩa với lộ trình MỚI —
  // xoá để Phòng Hành Chính phân công lại từ đầu ở vòng duyệt sau, TRƯỚC khi resetForResubmit() đổi lại
  // status (cần biết trạng thái GỐC để quyết định có xoá hay không).
  const hadAssignment = item.status === 'APPROVED' || item.status === 'IN_PROGRESS';
  item.routePoints = points;
  item.destination = newDestination;
  item.startTime = newStartTime;
  item.endTime = newEndTime;
  const comment = String(payload?.comment || '').trim();
  item.history = item.history || [];
  item.history.push({
    step: item.currentStep || 0, approver: user.name, username: user.username, action: 'ROUTE_CHANGED', comment, time: nowVN(),
    fromDestination: oldDestination, toDestination: newDestination,
    fromStartTime: oldStartTime, toStartTime: newStartTime, fromEndTime: oldEndTime, toEndTime: newEndTime
  });
  resetForResubmit(item, {});
  if (hadAssignment) {
    item.assignedPlate = '';
    item.assignedVehicleType = '';
    item.assignedTaxiCompany = '';
    item.assignedDriverUsername = '';
    item.assignedDriver = '';
    item.driverConfirmed = false;
    item.driverConfirmedAt = null;
  }
  item.routeChangedAt = nowVN();
  item.routeChangedBy = user.username;
  item.routeChangedByName = user.name;
  return item;
}

// ===================== GIẤY PHÉP (module con của Hành Chính) =====================
// Duyệt bằng 2 quyền PHẲNG (licenseCreate/licenseApprove), KHÔNG đi qua lib/workflowEngine.js — cùng
// khuôn approveInternalPost()/rejectInternalPost() ở trên (Góc Chia Sẻ). lifecycleStatus (RENEWING/
// REVOKED) là trạng thái RIÊNG, độc lập với status (PENDING/APPROVED/REJECTED) — 1 giấy phép đã
// APPROVED vẫn có thể được đánh dấu "Đang gia hạn" hoặc "Đã thu hồi" mà không đụng tới lịch sử duyệt.
function canApproveLicense(user) {
  return !!(user?.perms?.admin || user?.perms?.licenseApprove);
}

// LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "…/Giấy Phép", mức Trung bình): module này KHÔNG đi qua
// lib/workflowEngine.js nên cũng không có assertNotSelfDecidingWorkflowItem() — 1 người được cấp CẢ
// licenseCreate lẫn licenseApprove (rất phổ biến: cùng 1 bộ phận Hành Chính tải lên + duyệt) tự duyệt
// được chính giấy phép mình vừa tải lên, vô hiệu hoá hoàn toàn bước duyệt của module. Áp cho MỌI quyết
// định trên hồ sơ (duyệt/từ chối/gia hạn/thu hồi/khôi phục), không chỉ APPROVE.
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ module",
// không có ngoại lệ): bỏ hẳn nhánh admin-bypass đã có trước đây, khớp khuôn assertNotSelfDecidingBudgetLine().
function assertNotSelfDecidingLicense(user, item) {
  if (item && item.creator === user?.username) {
    throw new HttpError(403, 'Bạn không thể tự xử lý (duyệt/từ chối/gia hạn/thu hồi) giấy phép do chính mình tải lên');
  }
}

function approveLicense(user, item) {
  if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền phê duyệt giấy phép');
  assertNotSelfDecidingLicense(user, item);
  if (item.status !== 'PENDING') throw new HttpError(409, 'Giấy phép không ở trạng thái chờ duyệt');
  item.status = 'APPROVED';
  item.history = item.history || [];
  item.history.push({ action: 'APPROVED', by: user.username, byName: user.name, time: nowVN() });
  return esign.put(item, user, 'Phê duyệt giấy phép', item.history.at(-1).time);
}

// Quyền quyết định, dùng chung cho Từ Chối và Yêu Cầu Bổ Sung (lib/infoRequestModules.js).
function assertCanDecideLicense(user, item) { if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền phê duyệt giấy phép'); assertNotSelfDecidingLicense(user, item); }
function rejectLicense(user, item, payload) {
  if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền từ chối giấy phép');
  assertNotSelfDecidingLicense(user, item);
  if (item.status !== 'PENDING') throw new HttpError(409, 'Giấy phép không ở trạng thái chờ duyệt');
  const reason = (payload?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  item.status = 'REJECTED';
  item.rejectReason = reason;
  item.history = item.history || [];
  item.history.push({ action: 'REJECTED', by: user.username, byName: user.name, time: nowVN(), comment: reason });
  return item;
}

// "Đang gia hạn" — cờ tay bật/tắt (payload.renewing: true/false), CHỈ áp dụng cho giấy phép đã
// APPROVED (đúng ý nghĩa nghiệp vụ: đã gửi hồ sơ xin gia hạn cho 1 giấy phép đang có hiệu lực, không
// phải hồ sơ còn đang chờ duyệt lần đầu/đã bị từ chối) và CHƯA bị thu hồi.
function setLicenseRenewing(user, item, payload) {
  if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền cập nhật trạng thái gia hạn');
  assertNotSelfDecidingLicense(user, item);
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Chỉ đánh dấu "Đang gia hạn" cho giấy phép đã được phê duyệt');
  if (item.lifecycleStatus === 'REVOKED') throw new HttpError(409, 'Giấy phép đã bị thu hồi, không thể đánh dấu gia hạn');
  const renewing = !!payload?.renewing;
  item.lifecycleStatus = renewing ? 'RENEWING' : null;
  item.history = item.history || [];
  item.history.push({
    action: renewing ? 'MARK_RENEWING' : 'UNMARK_RENEWING', by: user.username, byName: user.name, time: nowVN()
  });
  return item;
}

// Cùng điều kiện nghiệp vụ với setLicenseRenewing() ở trên: chỉ THU HỒI được giấy phép đã APPROVED —
// hồ sơ còn đang chờ duyệt/đã bị từ chối thì chưa từng có hiệu lực nên không có gì để thu hồi (trước
// đây chỉ chặn theo lifecycleStatus, nên đánh dấu "đã thu hồi" được cả hồ sơ PENDING/REJECTED, tạo
// trạng thái vô nghĩa và làm sai thống kê giấy phép).
function revokeLicense(user, item, payload) {
  if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền thu hồi giấy phép');
  assertNotSelfDecidingLicense(user, item);
  if (item.status !== 'APPROVED') throw new HttpError(409, 'Chỉ thu hồi được giấy phép đã được phê duyệt');
  if (item.lifecycleStatus === 'REVOKED') throw new HttpError(409, 'Giấy phép này đã bị thu hồi trước đó');
  const reason = (payload?.reason || '').trim();
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do thu hồi');
  item.lifecycleStatus = 'REVOKED';
  item.revokedBy = user.username;
  item.revokedByName = user.name;
  item.revokedAt = nowVN();
  item.revokeReason = reason;
  item.history = item.history || [];
  item.history.push({ action: 'REVOKED', by: user.username, byName: user.name, time: nowVN(), comment: reason });
  return item;
}

// Huỷ đánh dấu thu hồi (sửa lỗi thao tác nhầm) — trả lifecycleStatus về null, KHÔNG khôi phục lại
// "Đang gia hạn" trước đó (nếu có) để tránh trạng thái mập mờ, người dùng tự đánh dấu lại nếu cần.
function unrevokeLicense(user, item) {
  if (!canApproveLicense(user)) throw new HttpError(403, 'Bạn không có quyền khôi phục giấy phép đã thu hồi');
  assertNotSelfDecidingLicense(user, item);
  if (item.lifecycleStatus !== 'REVOKED') throw new HttpError(409, 'Giấy phép này chưa bị thu hồi');
  item.lifecycleStatus = null;
  item.history = item.history || [];
  item.history.push({ action: 'UNREVOKED', by: user.username, byName: user.name, time: nowVN() });
  return item;
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): giống hệt lỗ hổng nghiệp vụ đã vá cho officeReqs/
// carRegs/vppRegistrations/uniformTransfers (xem cancelVppRegistration() ở trên) — người tải lên giấy
// phép lỡ gửi nhầm (sai tệp/thông tin) trong khi CÒN ĐANG PENDING (chưa ai duyệt) không có cách nào rút
// lại, phải chờ người duyệt Từ Chối hộ dù họ chưa hề xem xét gì. Mirror ĐÚNG khuôn "PENDING + creator/
// admin" đã dùng cho các module trên — KHÔNG áp dụng khi đã APPROVED/REJECTED (đã có kết quả xử lý).
function canCancelLicense(user, item) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  return !!(item && item.creator === user.username);
}

function cancelLicense(user, item, payload) {
  if (!canCancelLicense(user, item)) {
    throw new HttpError(403, 'Bạn không có quyền hủy giấy phép này');
  }
  if (item.status !== 'PENDING') {
    throw new HttpError(409, 'Chỉ hủy được giấy phép đang chờ duyệt — có thể đã được duyệt/từ chối/xử lý ở nơi khác');
  }
  const reason = String(payload?.reason || '').trim();
  item.status = 'CANCELLED';
  item.cancelledAt = nowVN();
  item.cancelledBy = user.username;
  item.cancelledByName = user.name;
  item.history = item.history || [];
  item.history.push({ action: 'CANCELLED', by: user.username, byName: user.name, time: nowVN(), comment: reason });
  return item;
}

// ===================== GIA HẠN DỊCH VỤ CNTT (module con của Hỗ Trợ IT — itServiceRenewalManage, 10/2026
// tách khỏi itManage thành quyền riêng) =====================
// Công cụ NỘI BỘ đội IT tự theo dõi ngày hết hạn dịch vụ/hợp đồng CNTT (phần mềm, đường truyền, tên
// miền, SSL...) — KHÔNG có bước duyệt (khác Giấy Phép ở trên), chỉ 3 hành động: Sửa (sửa mọi trường,
// không đổi lịch sử nhắc hạn trừ khi NGÀY HẾT HẠN thực sự đổi), Gia Hạn (nút riêng — LUÔN đổi ngày hết
// hạn + reset lại chu kỳ nhắc email từ đầu, ghi rõ 1 dòng lịch sử "đã gia hạn"), Xoá (qua deleteAdminOnly
// dùng chung ở routes/records.js, không cần hàm riêng ở đây).
function canManageItServiceRenewal(user) {
  return !!(user?.perms?.admin || user?.perms?.itServiceRenewalManage);
}

function editItServiceRenewal(user, item, payload) {
  if (!canManageItServiceRenewal(user)) throw new HttpError(403, 'Bạn không có quyền sửa mục gia hạn dịch vụ CNTT');
  const name = String(payload?.name || '').trim();
  const category = String(payload?.category || '').trim();
  if (!name) throw new HttpError(400, 'Vui lòng nhập Tên dịch vụ');
  if (!category) throw new HttpError(400, 'Vui lòng nhập Loại dịch vụ');
  const expiryDate = payload?.expiryDate;
  if (!expiryDate) throw new HttpError(400, 'Vui lòng nhập Ngày hết hạn');
  const startDate = payload?.startDate || null;
  if (startDate && new Date(expiryDate).getTime() < new Date(startDate).getTime()) {
    throw new HttpError(400, 'Ngày hết hạn phải sau Ngày bắt đầu');
  }
  const cost = (payload?.cost === '' || payload?.cost === null || payload?.cost === undefined) ? null : Number(payload.cost);
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) throw new HttpError(400, 'Chi phí gia hạn không hợp lệ');

  // Sửa tay đổi ngày hết hạn (khác nút "Gia Hạn" riêng bên dưới, nhưng người dùng vẫn có thể chỉnh
  // thẳng ở đây) -> reset lại notifiedThresholds, nếu không hệ thống sẽ KHÔNG gửi lại nhắc hạn cho mốc
  // ngày mới vì tưởng đã nhắc rồi (thresholds cũ tính theo ngày hết hạn CŨ).
  if (String(item.expiryDate || '') !== String(expiryDate)) item.notifiedThresholds = [];

  item.name = name.slice(0, 200);
  item.category = category.slice(0, 200);
  item.vendor = String(payload?.vendor || '').trim().slice(0, 200);
  item.responsible = String(payload?.responsible || '').trim().slice(0, 200);
  item.note = String(payload?.note || '').trim().slice(0, 1000);
  item.startDate = startDate;
  item.expiryDate = expiryDate;
  item.cost = cost;
  // Cho phép gỡ hẳn tệp đính kèm (payload.fileUrl gửi rỗng tường minh) — trước đây chỉ cập nhật khi
  // fileUrl truthy nên không có đường nào xoá tệp đã đính kèm nhầm, chỉ đè được bằng tệp khác.
  if (payload?.fileUrl !== undefined) {
    item.fileUrl = payload.fileUrl ? String(payload.fileUrl).trim().slice(0, 300) : '';
    item.fileName = payload.fileUrl ? String(payload.fileName || '').trim().slice(0, 200) : '';
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao): trước đây field này KHÔNG được xác minh gì
    // cả (không cả assertUploadedFileUrl() đã áp dụng cho mọi field file khác trong hệ thống) — mở lại
    // nguy cơ scheme javascript:/URL ngoài hệ thống. Xác minh quyền sở hữu (chặn gắn tệp của người
    // khác) thực hiện ở routes/records.js ngay sau lời gọi hàm này.
    assertUploadedFileUrl(item.fileUrl, 'Tệp đính kèm');
  }
  item.history = item.history || [];
  item.history.push({ action: 'EDITED', by: user.username, byName: user.name, time: nowVN() });
  return item;
}

// "Gia Hạn" — hành động chính của module: chốt ngày hết hạn MỚI (bắt buộc phải sau ngày hết hạn hiện
// tại — gia hạn nghĩa là kéo dài thêm, không phải sửa lùi), tuỳ chọn cập nhật chi phí lần gia hạn này,
// LUÔN reset notifiedThresholds để chu kỳ nhắc email tính lại từ đầu theo mốc hạn mới, ghi rõ 1 dòng
// lịch sử kèm ngày cũ/mới để tra cứu lại được đã gia hạn bao nhiêu lần.
function renewItServiceRenewal(user, item, payload) {
  if (!canManageItServiceRenewal(user)) throw new HttpError(403, 'Bạn không có quyền gia hạn mục này');
  const newExpiryDate = payload?.newExpiryDate;
  if (!newExpiryDate) throw new HttpError(400, 'Vui lòng nhập Ngày hết hạn mới');
  if (new Date(newExpiryDate).getTime() <= new Date(item.expiryDate).getTime()) {
    throw new HttpError(400, 'Ngày hết hạn mới phải sau ngày hết hạn hiện tại');
  }
  const cost = (payload?.cost === '' || payload?.cost === null || payload?.cost === undefined) ? item.cost ?? null : Number(payload.cost);
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) throw new HttpError(400, 'Chi phí gia hạn không hợp lệ');

  const oldExpiryDate = item.expiryDate;
  item.expiryDate = newExpiryDate;
  item.cost = cost;
  item.notifiedThresholds = [];
  item.history = item.history || [];
  item.history.push({
    action: 'RENEWED', by: user.username, byName: user.name, time: nowVN(),
    comment: `Gia hạn từ ${oldExpiryDate} sang ${newExpiryDate}`
  });
  return item;
}

// ===================== ĐẶT PHÒNG HỌP (meetings) — route "approve" =====================
// canDecideMeeting() (10/2026, theo yêu cầu người dùng bổ sung route phê duyệt cuối): logic nghiệp vụ
// còn lại của module này (approve/cancel/sửa) vẫn nằm nguyên trong routes/meetingActions.js (bespoke
// route riêng, không đi qua recordActions/workflowEngine — xem chú thích đầu file đó), hàm NÀY được tách
// ra đây CHỈ để tái dùng đúng pattern cấu hình quy trình theo phòng ban (flatWorkflowConfigToSteps) +
// testable thuần không cần Express/DB, cùng khuôn canDecideBudgetLineFinal() ở trên.
//
// LỖI THIẾT KẾ ĐÃ VÁ (11/2026, theo yêu cầu người dùng "đặt phòng họp không theo quy trình, bỏ luôn quy
// trình phòng họp cho đỡ nhầm" — người dùng rà soát và phát hiện màn "Quy Trình & Phê Duyệt → 🏢 QT Đặt
// Phòng Họp" cho admin chọn mẫu "2 bước"/"3 bước" y hệt 10+ module thật, NHƯNG hàm này chỉ TỪNG đọc đúng
// Bước 1 (approvers[1]), không bao giờ đọc Bước 2 trở đi — dễ khiến admin tưởng đã cấu hình duyệt nhiều
// cấp mà thực tế không có tác dụng gì, CHƯA KỂ còn chồng chéo với quyền phẳng meetingApprove (người có
// quyền này luôn duyệt được MỌI phòng ban bất kể cấu hình riêng, khiến màn cấu hình theo phòng ban dễ bị
// hiểu nhầm là "vô dụng" khi tình cờ đã có người giữ quyền phẳng). DỨT ĐIỂM bỏ hẳn nhánh meetingDeptWorkflows
// — CHỈ còn ĐÚNG 1 cách quyết định: quyền phẳng meetingApprove, áp dụng chung toàn công ty, không phân
// biệt phòng ban. Màn "QT Đặt Phòng Họp" đã gỡ khỏi WF_MODULE_CONFIG (module-workflow.js) + nút tab
// (systemSection.html) — dữ liệu meetingDeptWorkflows cũ (nếu có) giữ nguyên trong AppData nhưng không
// còn được đọc ở bất kỳ đâu nữa (không cần xoá/migrate, chỉ đơn thuần không dùng tới).
function canDecideMeeting(user, item) {
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): trước đây admin/meetingApprove đều `return true` NGAY, không so
  // sánh gì với item.creator — admin tự đặt phòng họp (module tự phục vụ "Đặt Phòng Họp") rồi tự duyệt
  // lịch của chính mình. Khác action 'cancel' ngay cạnh (routes/meetingActions.js) vốn ĐÃ có nhánh kiểm
  // creator cho người KHÔNG có quyền — 'approve' trước đây hoàn toàn không kiểm creator cho AI, kể cả
  // admin. Cùng lớp lỗi vừa vá ở canApproveLeaveRequest()/assertShiftSwapApprover() — hàm gác quyền
  // riêng của module, không nằm trong "họ" assertNotSelfDeciding*/assertNotSelfHandling* bị quét theo
  // tên ở đợt v26.50.
  if (item.creator && user.username === item.creator) return false;
  // 11/2026: admin phải có đúng quyền phẳng meetingApprove mới quyết định được, không còn bypass chung
  // (giữ nguyên quyết định đã chốt trước đó — chỉ bỏ thêm nhánh meetingDeptWorkflows).
  return !!user.perms?.meetingApprove;
}

// hasAnyValidMeetingApprover() (11/2026, theo yêu cầu người dùng, rà soát "quy trình phê duyệt thiếu/
// khoá người duyệt"; ĐƠN GIẢN HOÁ LẠI cùng đợt bỏ meetingDeptWorkflows ở canDecideMeeting() trên đây —
// nay chỉ còn hỏi đúng 1 câu: "CÓ AI đang hoạt động giữ quyền phẳng meetingApprove không" — dùng NGAY
// TRƯỚC khi đăng ký (createValidation.js meetings.extraValidate) để chặn tạo mới khi câu trả lời là
// KHÔNG. Tham số `dept` không còn cần thiết (giữ lại trong chữ ký hàm để không phải sửa nơi gọi) vì
// meetingApprove áp dụng chung toàn công ty, không phân biệt phòng ban.
//
// CỐ Ý KHÔNG tính admin vào đây (khác canDecideMeeting() ở trên, nơi admin LUÔN được coi là "quyết được"
// — đặc quyền can thiệp xử lý TỪNG hồ sơ cụ thể khi cần gỡ kẹt). Lý do: admin luôn tồn tại vĩnh viễn
// trong hệ thống (tài khoản "admin" không thể khoá/xoá, xem prepareUsersForSave() ở routes/data.js) —
// nếu tính "admin có đặc quyền duyệt" là "đã có người duyệt hợp lệ", hàm này sẽ LUÔN trả về true, chặn
// không bao giờ kích hoạt được, vô hiệu hoá hoàn toàn mục đích của người dùng ("phải có ÍT NHẤT 1 người
// ĐƯỢC GÁN quyền phê duyệt phòng họp" — tức được cấp CÔNG KHAI quyền này, không tính đặc quyền ngầm của
// admin). Admin vẫn luôn xử lý được TỪNG hồ sơ cụ thể nếu lỡ có hồ sơ cũ bị kẹt (canDecideMeeting()), chỉ
// riêng CỔNG CHẶN TẠO MỚI này đòi hỏi phải có người được cấp quyền THẬT.
function hasAnyValidMeetingApprover(dept, appData) {
  const users = appData?.users || [];
  return users.some(u => u && u.active !== false && u.perms?.meetingApprove);
}

// hasAnyValidLicenseApprover() — cùng lý do hasAnyValidMeetingApprover() ở trên (CỐ Ý KHÔNG tính đặc
// quyền admin, chỉ tính người ĐƯỢC CẤP licenseApprove thật — nếu không hàm luôn trả về true vì admin
// luôn tồn tại, vô hiệu hoá mục đích chặn), áp dụng cho Giấy Phép (canApproveLicense() bên dưới — quyền
// PHẲNG licenseApprove toàn công ty, KHÔNG có cấu hình theo phòng ban nào khác cần tra thêm, đơn giản
// hơn meetings).
function hasAnyValidLicenseApprover(appData) {
  return (appData?.users || []).some(u => u && u.active !== false && u.perms?.licenseApprove);
}

module.exports = {
  olderPublished, newerPublished, assertNoNewerPublished, supersedeDoc,
  assertCanDecideLicense, assertCanDecideBudgetLine, fillBudgetProposer, assertCanDecideUniformTransfer, assertCanDecidePendingTask, assertCanDecideCancelTraining,
  notifyAdminsNoApprover,
  hasAnyValidMeetingApprover, hasAnyValidLicenseApprover,
  canDecideMeeting,
  editContract,
  editDocDraft, submitDocDraft, setDocAudience, publishDoc, unpublishDoc,
  editCarRegDraft, submitCarRegDraft,
  editOfficeReqDraft, submitOfficeReqDraft, canCancelOfficeReq, cancelOfficeReq,
  editSubmissionDraft, submitSubmissionDraft,
  canManageContractPayment, uploadContractSignedFile, startContractPayment,
  canManageOfficePayment, uploadOfficeSignedFile, startOfficePayment,
  canManagePaymentRequests, canConfirmPaymentRequest, canEditPaymentRequest, editPaymentRequest, submitPaymentRequest, requestPaymentInfo,
  confirmPaymentInstallment, confirmPaymentRequestLumpSum, assertCanDeletePaymentRequest, computePaymentInstallmentDeadlineStatus,
  computePaymentRequestOverallStatus, countPaymentInstallmentWarnings, isCycleGroupFullyResolved,
  canEditMinutes, canDeleteMinutes, editMinutes, assertCanDeleteMinutes,
  canCreateMinutes, createMinutes, buildTasksFromDirectives, assignMinutesTasks, buildTaskFromSubmissionComment,
  closeTaskOnSubmissionDeleted,
  markInternalPostRead, toggleInternalPostLike, toggleInternalPostCommentLike, addInternalPostComment,
  scanCommentForSensitiveContent, dismissInternalCommentFlag, deleteInternalPostComment, editInternalPostComment,
  registerInternalPostTraining, unregisterInternalPostTraining,
  canApproveInternalPost, approveInternalPost, rejectInternalPost,
  requestInternalPostInfo, hideInternalPost, unhideInternalPost, unpinInternalPost, editInternalPost,
  canManageTasks, canDeleteTaskPerm, canAssignSpecificTask, assignTask, editTask, assertCanDeleteTask,
  createTask,
  acceptTask, confirmCollaboratorParticipation, updateTaskStatusAction, requestExtension,
  cancelOrRequestCancelTask, resolvePendingTaskAction, returnTask, changeTaskAssigner, isSelfTask,
  addSubtask, toggleSubtask, deleteSubtask, editSubtask,
  closeVppPeriod, isVppPeriodCurrentlyOpen, updateVppPeriod, reopenVppPeriod, submitVppRegistration, updateVppRegistrationDraft, canCancelVppRegistration, cancelVppRegistration,
  closeReportPeriod, extendReportPeriod, submitReportEntry, updateReportEntryDraft, returnReportEntry,
  mergeReportPeriod, mergeReportPeriodByTasks, updateReportCompilation, publishReportPeriod, unpublishReportPeriod,
  mergeReportPeriodPdf, publishReportPeriodPdf, unpublishReportPeriodPdf,
  canManageTraining, canManageTrainingClass, cancelTrainingRegistration, approveCancelTrainingRegistration,
  rejectCancelTrainingRegistration, removeTrainingRegistration, isBlockedFromTrainingClass, keptFailedResult, inviteListAfterRoster, markTrainingDocumentViewed, setTrainingRegistrationResult, confirmCareerPathForEmployee,
  assertCanRevokeCareerPathConfirmation, editCareerPath,
  isTrainingVideoProgressComplete, isTrainingPdfProgressComplete, computeTrainingDocumentProgressUpdate,
  bulkRegisterTrainingClass, autoAssignOnboardingProgressForClassRegistration, editTrainingClass, startOfflineTrainingClass, endOfflineTrainingClass, editTrainingPlan,
  editTrainingCourse, editTrainingDocument, editTrainingTest,
  closeTrainingClassRegistration, reopenTrainingClassRegistration,
  gradeTrainingTestSubmission, trainingTimeFlag, reviewTrainingTime, applyAutoGradedTestResult, gradeTrainingTestEssayAnswers,
  startTrainingTestAttempt, evaluateTrainingTestTiming, attemptNo, trainingRetakeBlock, staleStart, nextTrainingAttempt, resultBehind, applySubmissionResult, ownSubmissionView,
  editOnboardingPath, confirmOnboardingStage, canEvaluateOnboardingStage3, evaluateOnboardingStage3,
  reevaluateOnboardingStage3, issueOnboardingCertificate,
  canManageRecruitment, closeRecruitmentJob, editRecruitmentJob, confirmRecruitmentJobFilled, pinRecruitmentJob, unpinRecruitmentJob, setRecruitmentReferralStatus,
  canManageItSupport, canSupportItPrice, applyPriceApproval, claimPriceApply, releasePriceApplyClaim, requestPriceInfoFromIt, submitPriceSupplementFile,
  canApproveItPriceEmergencyReject, requestItPriceEmergencyReject, approveItPriceEmergencyReject, denyItPriceEmergencyReject,
  resolveApprovedFileId, resolveApprovedFileUrl,
  claimItTicket, updateItTicketStatus, addItTicketComment, cancelItTicket,
  escalateItTicket, changeItTicketApprover, assertCanDecideItTicketEscalation, approveItTicketEscalation, denyItTicketEscalation,
  canManageHrFeedback, respondToHrFeedback, markHrFeedbackRead, canWithdrawHrFeedback, withdrawHrFeedback,
  canActOnHrTask, canCreateHrProcess, canManageHrProcess, computeHrProcessProgress,
  completeHrTask, skipHrTask, reassignHrTask, cancelHrProcess, editHrProcess, addHrProcessAttachment, assignHrSuccessor,
  createItTicketForHrTask, HR_LIFECYCLE_TICKET_SOURCE_COLLECTION, applyItTicketCompletionToHrProcessTask,
  clearLinkedTicketOnHrProcessTask,
  closeItTicketOnHrProcessClosed,
  closeItTicketOnHrTaskSettled,
  resyncHrProcessLinkedTicketsOnRestore,
  canManageUniform, canManageUniformStore, computeUniformStock, computeUniformStockBreakdown, computeEmployeeUniformHolding,
  computeAllEmployeeUniformHoldings,
  canApproveUniform,
  stripVietnameseDiacritics, abbreviateUniformItemName, computeNextUniformSkuSeq, generateUniformSkuCode, backfillUniformSkuCodes,
  requestContractPaymentTypeChange, approveContractPaymentTypeChange, rejectContractPaymentTypeChange,
  buildUniformIssuance, acknowledgeUniformIssuance, buildUniformStockAdjustment, acknowledgeUniformStockAdjustment,
  canApproveUniformTransfer, buildUniformTransfer, approveUniformTransfer, rejectUniformTransfer, assertNotSelfDecidingUniformTransfer,
  canConfirmUniformTransferReceipt, receiveUniformTransfer,
  canCancelUniformTransfer, cancelUniformTransfer,
  canManageBudget, canAggregateBudget, isBudgetPeriodClosed,
  closeBudgetPeriod, reopenBudgetPeriod, updateBudgetEntryDraft, submitBudgetEntry, updateApprovedActualBudgetEntry, updateBudgetTemplate,
  canCreateBudgetLine, canDecideBudgetLineProposal, approveBudgetLineProposal, rejectBudgetLineProposal,
  canDecideBudgetLineFinal, approveBudgetLine, rejectBudgetLine,
  updateBudgetLineDraft, assertCanDeleteBudgetLineDraft,
  buildBudgetLineUsedRow, promoteBudgetLineProposalToApproved, buildPromotedBudgetLineApprovedRow,
  updateBudgetLineUsedParent, addBudgetLineChild, updateBudgetLineChild,
  recomputeBudgetLineUsageStatus, assertCanDeleteBudgetLineUsedParent, assertCanDeleteBudgetLineChild,
  reopenBudgetLineAfterUsedParentDeleted,
  canConfirmCarDriverAssignment, confirmCarDriverAssignment, confirmCarDriverAssignmentGroup,
  canEndCarTrip, endCarTrip, canEvaluateCarTrip, evaluateCarTrip, isTaxiCarReg,
  canCancelCarReg, cancelCarReg, reassignCarDispatch, combineCarTrips, canChangeCarRegRoute, changeCarRegRoute,
  canApproveLicense, approveLicense, rejectLicense, setLicenseRenewing, revokeLicense, unrevokeLicense,
  canCancelLicense, cancelLicense,
  canManageItServiceRenewal, editItServiceRenewal, renewItServiceRenewal,
  // Vận Hành — operationOrders GIỮ NGUYÊN quy trình duyệt cũ (routes/records.js gọi tới update/submit
  // "Bổ sung"). editOperationStoreOpeningDraft/submitOperationStoreOpeningDraft/editOperationRepairDraft/
  // submitOperationRepairDraft (operationStoreOpenings/operationRepairs) đã bị XOÁ cùng đợt bỏ hẳn phê
  // duyệt Vận Hành > Siêu Thị (Mục H, 60c473b) — status 2 collection này không bao giờ vào lại DRAFT
  // nữa (migrateStuckOperationApprovalStatuses() ở seedDefaults.js quét sạch bản ghi cũ mỗi lúc khởi
  // động) nên cơ chế "Sửa & Gửi Lại Bổ Sung" không còn đường gọi tới, xoá cùng route ở routes/records.js.
  editOperationOrderDraft, submitOperationOrderDraft,
  // isApproverForOperationOrderReceipt: trước đây KHÔNG export (chỉ receiveOperationOrderGoods()/
  // cancelOperationOrderReceipt() ở NGAY TRÊN dùng nội bộ) — giờ export thêm cho
  // lib/approvalAggregator.js dùng lại NGUYÊN hàm này (thay vì chép lại lần thứ 2 cùng 1 logic quyền)
  // khi tính mục "operationOrderReceipt" của computeMyPendingApprovalKeys(), mirror ĐÚNG quần thể được
  // phép bấm "Nhập Hàng"/"Hủy Nhập" thật — xem chú thích đầy đủ tại định nghĩa hàm này ở trên.
  isApproverForOperationOrderReceipt,
  receiveOperationOrderGoods, cancelOperationOrderReceipt,
  // parseVNDateTime — export thêm cho seedDefaults.js dùng ở migrateApprovedOperationOrdersToAwaitingReceipt()
  // (đọc lại thời điểm APPROVED cuối cùng từ history[] cho hồ sơ operationOrders cũ) — tránh chép lại
  // nguyên hàm này lần thứ 3 (đã có 1 bản độc lập ở public/js/core.js cho client, xem chú thích tại hàm).
  parseVNDateTime,
  submitOperationEstimate, resetOperationEstimateToDraft,
  createOperationWorkItem, updateOperationWorkItemProgress, acceptOperationWorkItem,
  computeParentWorkItemStatus, deleteOperationWorkItem, editOperationWorkItem,
  startOperationExecutionPeriod, confirmOperationUse,
  computeOperationRecordStageStatus, OPERATION_STAGE_LABELS, cancelOperationRecord, updateOperationRepairDetails,
  updateOperationStoreOpeningDetails,
  // Mục E — export cho lib/recordViewScope.js (hasOwnWorkItemInSource()) + test.
  workItemAssignees, isWorkItemAssignee, resolveOperationAssignedTo,
  resolveOperationAcceptanceConfig,
  // Overhaul quyền Vận Hành > Siêu Thị: gate DUY NHẤT dùng chung mọi nơi trong file này — export lại
  // canManageOperationRecord (re-export nguyên hàm từ lib/createValidation.js, tiện cho test/route gọi
  // qua đúng 1 module thay vì phải biết nó định nghĩa ở đâu) + bản throw HttpError sẵn.
  canManageOperationRecord, assertCanManageOperationRecord,
  computeOperationWorkItemExpectedAcceptanceDate,
  // Ngày bắt đầu + Tần suất cập nhật tiến độ (VHST-4) — export cho test.
  resolveOperationWorkItemScheduleFields, computeOperationWorkItemProgressUpdateOverdueDays,
  computeOperationWorkItemDeadlineStatus,
  // "🔗 Liên kết" công việc (VHST-5) — export cho test + routes/records.js.
  resolveOperationWorkItemDependencyIds, assertNoOperationWorkItemDependencyCycle, setOperationWorkItemDependencies,
  // C2 (11/2026) — "Giá trị hợp đồng" + tệp đính kèm hợp đồng (operationWorkItems).
  updateOperationWorkItemContract,
  // Tự động tạo Công Việc từ Danh Mục Đầu Tư + "🔁 Giao Lại" (MỚI, 11/2026).
  buildAutoWorkItemsFromEstimate, reassignOperationWorkItem
};
