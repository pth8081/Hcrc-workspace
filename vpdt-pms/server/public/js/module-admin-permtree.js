// ==========================================
// CÂY PHÂN QUYỀN (mục "Sửa Người Dùng"/"Sửa Nhóm Phân Quyền") — mỗi khối quyền là 1 <details> gấp
// gọn được, có badge tóm tắt "đã cấp X/Y" ngay trên tiêu đề để không cần mở ra mới biết sơ bộ.
// ==========================================

// Mở/đóng TẤT CẢ khối quyền cùng lúc (nút "Mở rộng tất cả"/"Thu gọn tất cả" phía trên form).
//
// BUG ĐÃ VÁ (mục C): 2 nút gọi qua data-op="setAllPermTreeNodes" data-arg0="true"/"false" — nhưng
// cspCoerceArg() (chỉ coerce chuỗi TOÀN SỐ sang Number) giữ nguyên "true"/"false" ở dạng STRING khi
// truyền vào đây. `d.open = open` gán 1 STRING KHÔNG RỖNG vào thuộc tính boolean IDL
// HTMLDetailsElement.open luôn bị ép kiểu Boolean(str), mà Boolean("false") === true (chuỗi không rỗng
// luôn truthy) — nghĩa là CẢ 2 nút đều MỞ RỘNG hết, "Thu gọn tất cả" không hề thu gọn được gì. So sánh
// tường minh thay vì tin kiểu dữ liệu của `open` — chấp cả boolean thật (true, phòng khi có chỗ gọi JS
// trực tiếp không qua data-op) lẫn chuỗi 'true' (đường đi hiện tại qua cspCoerceArg).
function setAllPermTreeNodes(open) {
  const shouldOpen = (open === true || open === 'true');
  // Không dùng combinator "trực tiếp" (>) vì các khối 1-14 giờ lồng trong 1 div lưới 3 cột (xem HTML
  // #permFieldsContainer) — chỉ khối 0 còn là con trực tiếp.
  document.querySelectorAll('#permFieldsContainer details.perm-tree-node').forEach(d => { d.open = shouldOpen; });
}

// Đếm số "mục quyền" đã cấp / tổng số mục quyền trong 1 khối — dùng CHUNG cho mọi khối, không cần
// biết ý nghĩa từng quyền cụ thể. 1 "mục" = 1 checkbox độc lập, HOẶC 1 cặp {checkbox ALL + danh sách
// phòng ban con} tính GỘP là 1 mục (granted nếu ALL được tick HOẶC có ít nhất 1 phòng ban con được
// tick — khớp đúng cách scopeFromForm() diễn giải), HOẶC 1 <select> (granted nếu khác giá trị mặc
// định là option đầu tiên, vd pApproverAuthLevel option đầu là "NONE").
function computePermTreeNodeCount(bodyEl) {
  let granted = 0, total = 0;
  // checkbox từng phòng ban chỉ tính gộp vào ALL, không đếm riêng lẻ — 2 khuôn: (a) nằm trong 1
  // container id="...DeptContainer" (đa số khối, lưới checkbox cũ HOẶC widget tìm-kiếm-gõ-chọn), HOẶC
  // (b) mang data-scope-group="<prefix>" (bảng "1 dòng = 1 phòng ban" mới — xem renderDeptCheckboxes()
  // ở module-admin.js, không còn 1 container DOM riêng bọc đúng 1 cột vì checkbox của các cột khác nhau
  // giờ nằm CHUNG 1 hàng <tr>, không thể lồng theo cột như div cũ).
  const checkboxes = [...bodyEl.querySelectorAll('input[type="checkbox"]')]
    .filter(cb => !cb.closest('[id$="DeptContainer"]') && !cb.hasAttribute('data-scope-group'));

  checkboxes.forEach(cb => {
    total++;
    if (cb.id.endsWith('All')) {
      const groupPrefix = cb.id.slice(0, -3);
      const deptContainer = document.getElementById(groupPrefix + 'DeptContainer');
      // deptContainer có thể là lưới checkbox THẬT (đa số) HOẶC widget renderMultiSelectDropdown() (VD
      // pOperationOrderReceiptDeptContainer/pChecklistExecuteScopeDeptContainer, chọn siêu thị — xem
      // module-admin.js) — widget này không có checkbox nào trong DOM, trạng thái đã chọn nằm ở
      // deptContainer._gmsSelected (Set, gán bởi renderMultiSelectDropdown() ở core.js). Khi KHÔNG có
      // container (khuôn bảng mới), tra theo data-scope-group="<groupPrefix>" thay thế.
      const anyDeptChecked = deptContainer
        ? (deptContainer.querySelector('input[type="checkbox"]:checked') !== null || (deptContainer._gmsSelected && deptContainer._gmsSelected.size > 0))
        : bodyEl.querySelector(`[data-scope-group="${groupPrefix}"]:checked`) !== null;
      if (cb.checked || anyDeptChecked) granted++;
    } else if (cb.checked) {
      granted++;
    }
  });

  [...bodyEl.querySelectorAll('select')].forEach(sel => {
    total++;
    if (sel.value && sel.value !== sel.options[0]?.value) granted++;
  });

  return { granted, total };
}

// Tính lại toàn bộ badge trên các khối quyền — gọi sau populatePermsForm() (đổ dữ liệu đã lưu lên
// form) và mỗi khi có thay đổi checkbox/select bên trong (event delegation, xem listener bên dưới).
function refreshPermTreeBadges() {
  document.querySelectorAll('#permFieldsContainer details.perm-tree-node').forEach(node => {
    const badge = node.querySelector('summary [id^="permTreeBadge_"]');
    const body = node.querySelector(':scope > div');
    if (!badge || !body) return;
    const { granted, total } = computePermTreeNodeCount(body);
    badge.textContent = `${granted}/${total}`;
    badge.className = granted > 0
      ? 'text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700'
      : 'text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500';
  });
}

// Lọc cây quyền theo từ khoá (tên quyền) — Giai đoạn B, cây quyền có tới 14 khối nên cần tìm nhanh
// thay vì kéo cuộn dò từng khối. Ẩn khối KHÔNG có chữ nào khớp, tự mở khối CÓ khớp; xoá ô tìm kiếm sẽ
// hiện lại toàn bộ (không tự thu gọn lại, dùng nút "Thu gọn tất cả" nếu cần).
function filterPermTree() {
  const q = (document.getElementById('permTreeSearch')?.value || '').trim().toLowerCase();
  document.querySelectorAll('#permFieldsContainer details.perm-tree-node').forEach(node => {
    if (!q) { node.classList.remove('hidden'); return; }
    const match = node.innerText.toLowerCase().includes(q);
    node.classList.toggle('hidden', !match);
    if (match) node.open = true;
  });
}

// Đánh dấu khối quyền chứa ô vừa bị đổi là "chưa lưu" (viền cam, xem CSS .perm-tree-dirty) — chỉ 1
// listener duy nhất, không cần gắn riêng từng checkbox/select kể cả các ô render động sau này.
function markPermTreeDirty(ev) {
  ev.target.closest('details.perm-tree-node')?.classList.add('perm-tree-dirty');
}
// Xoá hết dấu "chưa lưu" — gọi khi form được đổ lại dữ liệu gốc (chọn user khác để sửa, mở form Thêm
// Mới, hoặc vừa lưu xong) để không còn hiểu nhầm là còn thay đổi dang dở từ trước.
function clearPermTreeDirtyMarks() {
  document.querySelectorAll('#permFieldsContainer details.perm-tree-node.perm-tree-dirty')
    .forEach(node => node.classList.remove('perm-tree-dirty'));
}

// Event delegation (1 listener duy nhất, không cần gắn riêng cho từng checkbox kể cả các checkbox
// phòng ban render động sau này) — cập nhật badge ngay khi admin tick/bỏ tick bất kỳ ô nào trong cây.
//
// BUG THẬT đã vá (rà soát khi thêm test cho widget siêu thị mới, 10/2026): #permFieldsContainer sống
// TRONG fragment systemSection.html (lazy-load qua loadTabSectionHtml()), KHÔNG phải div rỗng đặt sẵn
// trong index.html — nhưng module-admin-permtree.js (cụm "admin-permtree") và fragment HTML lại được
// tải SONG SONG qua Promise.all() ở switchTab() (xem loadTabModuleGroups()/loadTabSectionHtml() ở
// core.js), không đảm bảo thứ tự. Nếu file JS này chạy TRƯỚC khi fragment kịp bơm vào DOM,
// document.getElementById('permFieldsContainer') trả về null, 2 dòng addEventListener() cũ ÂM THẦM
// không gắn được gì cho suốt phiên — khiến toàn bộ tính năng badge "đã cấp X/Y" tự cập nhật + viền cam
// "chưa lưu" im lặng KHÔNG hoạt động (không phải lỗi riêng của widget siêu thị mới, xảy ra với MỌI
// checkbox/select trong cây quyền). Sửa tận gốc: delegate thẳng trên `document` (luôn có sẵn ngay từ
// đầu, không phụ thuộc thứ tự tải fragment) thay vì gắn vào chính phần tử #permFieldsContainer — cùng
// tinh thần bindCspDelegation() dùng chung trong toàn hệ thống.
document.addEventListener('change', (ev) => {
  if (!ev.target.closest('#permFieldsContainer')) return;
  refreshPermTreeBadges();
  markPermTreeDirty(ev);
});

// Ô nhập mã PIN chỉ hiện khi đang chọn mức xác thực PIN — tránh admin tưởng nhầm phải nhập PIN cho
// mọi user (mặc định NONE không cần gì thêm, khớp đúng hành vi PASSWORD/OTP_EMAIL đã có từ trước).
function onApproverAuthLevelChange() {
  const level = document.getElementById('pApproverAuthLevel').value;
  document.getElementById('uPinWrap').classList.toggle('hidden', level !== 'PIN');
}

// Đọc toàn bộ khối quyền (0-9) từ form — dùng chung cho cả Lưu Người Dùng lẫn Lưu Nhóm Phân Quyền,
// vì 2 luồng này tái sử dụng ĐÚNG 1 bộ checkbox vật lý trên form (xem toggleUserPermFormMode()).
function collectPermsFromForm() {
  return {
    admin: document.getElementById('pAdmin').checked,
    moduleAccess: readModuleAccessFromForm(),
    canBeApprover: document.getElementById('pCanBeApprover').checked,
    approverAuthLevel: document.getElementById('pApproverAuthLevel').value,
    canViewReports: document.getElementById('pCanViewReports').checked,
    internalNewsCreate: document.getElementById('pInternalNewsCreate').checked,
    internalRecruitmentCreate: document.getElementById('pInternalRecruitmentCreate').checked,
    internalNewsManage: document.getElementById('pInternalNewsManage').checked,
    trainingManage: document.getElementById('pTrainingManage').checked,
    trainingInstruct: document.getElementById('pTrainingInstruct').checked,
    onboardingEvaluate: document.getElementById('pOnboardingEvaluate').checked,
    internalPostApprove: document.getElementById('pInternalPostApprove').checked,
    meetingApprove: document.getElementById('pMeetingApprove').checked,
    meetingCancel: document.getElementById('pMeetingCancel').checked,
    meetingReportView: document.getElementById('pMeetingReportView').checked,
    officeBuy: document.getElementById('pOfficeBuy').checked,
    officeFix: document.getElementById('pOfficeFix').checked,
    officeFixTechIT: document.getElementById('pOfficeFixTechIT').checked,
    officeFixTechMechanical: document.getElementById('pOfficeFixTechMechanical').checked,
    // uploadAll (10/2026, "6-module"): bỏ uploadDepts (mảng), chỉ còn 1 cờ phẳng boolean.
    uploadAll: document.getElementById('pUploadAll').checked,
    docDownload: scopeFromForm('pDocDownloadAll', 'pDocDownloadDept'),
    // "Phát Hành" tài liệu (10/2026, "6-module", mới) — 3 quyền phẳng, không theo phòng ban.
    docPublish: document.getElementById('pDocPublish').checked,
    docViewPublished: document.getElementById('pDocViewPublished').checked,
    docDownloadPublished: document.getElementById('pDocDownloadPublished').checked,
    // docAllowSelfApprove (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — xem chú thích đầy đủ ở
    // MODULE_CONFIGS.docs.allowSelfDeciding, lib/workflowEngine.js): gỡ CHẶN "người tạo/trình không được
    // tự duyệt/tự xử lý hồ sơ do chính mình tạo" cho ĐÚNG người được admin gán quyền này — cùng khuôn
    // itPriceAllowSelfApproveWholesale/Retail + operationOrderAllowSelfApproveHO/Store đã có, mở rộng cho
    // cụm 6 module còn lại dùng chung lib/workflowEngine.js. KHÔNG tự động cấp quyền duyệt — người này
    // vẫn phải là approver hợp lệ theo cấu hình Nhóm Phê Duyệt hiện có mới tự xử lý được.
    docAllowSelfApprove: document.getElementById('pDocAllowSelfApprove').checked,

    // submissionView/contractView (cột "Xem") ĐÃ BỎ (11/2026, "Việc D") — xem chú thích tại khối
    // 📜 3/📄 4 trong systemSection.html.
    // Làm gọn phân quyền Văn Bản Trình (10/2026, "6-module", đã xác nhận): bỏ submissionCreate
    // {all,depts}, chỉ còn 1 công tắc phẳng pSubCreate — tự khoá đúng phòng ban người trình
    // (forceOwnDept, xem lib/createValidation.js), cùng khuôn meetingBook.
    submissionCreate: document.getElementById('pSubCreate').checked,
    submissionDownload: scopeFromForm('pSubDownloadAll', 'pSubDownloadDept'),
    // submissionAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docAllowSelfApprove ngay trên +
    // MODULE_CONFIGS.submissions.allowSelfDeciding (lib/workflowEngine.js).
    submissionAllowSelfApprove: document.getElementById('pSubAllowSelfApprove').checked,
    // Làm gọn phân quyền Hợp Đồng (10/2026, "6-module", đã xác nhận): bỏ contractCreate {all,depts},
    // chỉ còn 1 công tắc phẳng pContractCreate — tự khoá đúng phòng ban người tạo hồ sơ (forceOwnDept,
    // xem lib/createValidation.js). RÀ SOÁT KỸ: ảnh hưởng canManageContractPayment() (lib/recordActions.js).
    contractCreate: document.getElementById('pContractCreate').checked,
    contractDownload: scopeFromForm('pContractDownloadAll', 'pContractDownloadDept'),
    // contractImportSigned — quyền RIÊNG cho "Nhập Hợp Đồng/Phụ Lục Đã Ký" (tạo hồ sơ APPROVED ngay,
    // bỏ qua quy trình Phê Duyệt). Tách khỏi contractCreate, xem contracts.extraValidate ở lib/createValidation.js.
    contractImportSigned: document.getElementById('pContractImportSigned').checked,
    // contractAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docAllowSelfApprove phía trên +
    // MODULE_CONFIGS.contracts.allowSelfDeciding/contractsSignedFile.allowSelfDeciding (lib/workflowEngine.js).
    // Dùng CHUNG 1 cờ cho cả hồ sơ hợp đồng gốc (tab Phê Duyệt) lẫn Tài liệu ký (tab Quản Lý HĐ).
    contractAllowSelfApprove: document.getElementById('pContractAllowSelfApprove').checked,
    paymentManage: document.getElementById('pPaymentManage').checked,
    paymentConfirm: document.getElementById('pPaymentConfirm').checked,
    vppManage: document.getElementById('pVppManage').checked,
    vppReportView: document.getElementById('pVppReportView').checked,
    vppRegisterCreate: document.getElementById('pVppRegisterCreate').checked,
    // vppAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docAllowSelfApprove phía trên +
    // MODULE_CONFIGS.vppRegistrations.allowSelfDeciding (lib/workflowEngine.js).
    vppAllowSelfApprove: document.getElementById('pVppAllowSelfApprove').checked,
    // vppRegisterOtherDept {all, depts[]} (12/2026) — xem chú thích đầy đủ ở
    // renderVppRegisterOtherDeptScopeCheckboxes() (module-admin.js)/systemSection.html.
    vppRegisterOtherDept: scopeFromMultiSelectDropdown('pVppRegisterOtherDeptAll', 'pVppRegisterOtherDeptDeptContainer'),
    reportManage: document.getElementById('pReportManage').checked,
    reportAggregate: document.getElementById('pReportAggregate').checked,
    reportEntryCreate: document.getElementById('pReportEntryCreate').checked,
    // Làm gọn phân quyền Phòng Họp (10/2026, đã xác nhận): bỏ meetingView/meetingBookScope {all,depts},
    // chỉ còn 1 công tắc phẳng meetingBook (tự khoá đúng phòng ban, xem lib/createValidation.js).
    meetingBook: document.getElementById('pMeetingBook').checked,
    // carView (cột "Xem") ĐÃ BỎ (10/2026, "Việc D" mở rộng) — xem chú thích đầy đủ tại khối
    // 🚗 6. Đăng Ký Xe trong systemSection.html.
    // carCreate (10/2026, "6-module", đã xác nhận): bỏ {all,depts}, chỉ còn 1 cờ phẳng boolean.
    carCreate: document.getElementById('pCarCreate').checked,
    carDownload: scopeFromForm('pCarDownloadAll', 'pCarDownloadDept'),
    carDispatch: document.getElementById('pCarDispatch').checked,
    carReportView: document.getElementById('pCarReportView').checked,
    // carAllowSelfApprove (11/2026, chính module gây lỗi "không thể tự xử lý hồ sơ do chính mình tạo"
    // ban đầu) — xem chú thích đầy đủ ở docAllowSelfApprove phía trên +
    // MODULE_CONFIGS.carRegs.allowSelfDeciding (lib/workflowEngine.js).
    carAllowSelfApprove: document.getElementById('pCarAllowSelfApprove').checked,
    // officeView (cột "Xem") ĐÃ BỎ (10/2026, "Việc D" mở rộng) — xem chú thích đầy đủ tại khối
    // 🏢 7. Văn Phòng trong systemSection.html.
    // officeCreate (10/2026, "6-module", đã xác nhận): bỏ {all,depts}, chỉ còn 1 cờ phẳng boolean.
    officeCreate: document.getElementById('pOfficeCreate').checked,
    officeDownload: scopeFromForm('pOfficeDownloadAll', 'pOfficeDownloadDept'),
    // officeAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docAllowSelfApprove phía trên +
    // MODULE_CONFIGS.officeReqs.allowSelfDeciding (lib/workflowEngine.js). Áp dụng chung cho cả 2 phân
    // hệ Mua Bán/Sửa Chữa.
    officeAllowSelfApprove: document.getElementById('pOfficeAllowSelfApprove').checked,
    minutesCreate: document.getElementById('pMinutesCreate').checked,
    minutesView: document.getElementById('pMinutesView').checked,
    minutesEdit: document.getElementById('pMinutesEdit').checked,
    minutesDownload: document.getElementById('pMinutesDownload').checked,
    taskView: document.getElementById('pTaskView').checked,
    taskEdit: document.getElementById('pTaskEdit').checked,
    taskDelete: document.getElementById('pTaskDelete').checked,
    taskDownload: document.getElementById('pTaskDownload').checked,
    // Hỗ Trợ IT (10/2026, chia nhỏ) — itPriceProposeCreate/itPriceEmergencyRejectApprove cũ đã tách
    // Bán Buôn/Bán Lẻ riêng; itManage giữ nguyên tên nhưng THU HẸP nghĩa (chỉ còn ticket Hỗ Trợ Yêu
    // Cầu) — itPriceSupport/itServiceRenewalManage là 2 quyền mới tách ra khỏi phạm vi cũ của itManage.
    // Di trú dữ liệu cũ xem migrateItSupportPermsSplit() ở seedDefaults.js.
    itPriceProposeCreateWholesale: document.getElementById('pItPriceProposeCreateWholesale').checked,
    itPriceProposeCreateRetail: document.getElementById('pItPriceProposeCreateRetail').checked,
    itManage: document.getElementById('pItManage').checked,
    itPriceSupport: document.getElementById('pItPriceSupport').checked,
    itServiceRenewalManage: document.getElementById('pItServiceRenewalManage').checked,
    itSupportPriceWriteDsmart: document.getElementById('pItSupportPriceWriteDsmart').checked,
    itSupportPriceViewRetryQueue: document.getElementById('pItSupportPriceViewRetryQueue').checked,
    itPriceEmergencyRejectApproveWholesale: document.getElementById('pItPriceEmergencyRejectApproveWholesale').checked,
    itPriceEmergencyRejectApproveRetail: document.getElementById('pItPriceEmergencyRejectApproveRetail').checked,
    // itPriceAllowSelfApproveWholesale/Retail (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — xem chú
    // thích đầy đủ ở MODULE_CONFIGS.itPriceApprovals.allowSelfDeciding, lib/workflowEngine.js): gỡ CHẶN
    // "người đề xuất giá không được tự duyệt/tự áp giá/tự xử lý từ chối khẩn cấp"
    // (assertNotSelfDecidingWorkflowItem()/assertNotSelfHandlingItPriceApply()/assertNotSelfDecidingItPrice
    // EmergencyReject()) cho ĐÚNG người được admin gán quyền này — TÁCH RIÊNG theo Bán Buôn/Bán Lẻ (ĐỔI
    // QUYẾT ĐỊNH: ban đầu gộp 1 quyền, người dùng yêu cầu tách lại vì 2 bộ phận khác nhau thực hiện),
    // khớp đúng khuôn itPriceProposeCreateWholesale/Retail + itPriceEmergencyRejectApproveWholesale/Retail
    // đã tách sẵn. KHÔNG tự động cấp quyền duyệt/xử lý giá — người này vẫn phải có đủ quyền duyệt/
    // itPriceSupport hiện có mới dùng được.
    itPriceAllowSelfApproveWholesale: document.getElementById('pItPriceAllowSelfApproveWholesale').checked,
    itPriceAllowSelfApproveRetail: document.getElementById('pItPriceAllowSelfApproveRetail').checked,
    uniformManage: document.getElementById('pUniformManage').checked,
    uniformApprove: document.getElementById('pUniformApprove').checked,
    uniformStoreManage: document.getElementById('pUniformStoreManage').checked,
    uniformRegister: document.getElementById('pUniformRegister').checked,
    budgetManage: document.getElementById('pBudgetManage').checked,
    budgetCreate: document.getElementById('pBudgetCreate').checked,
    budgetAggregate: document.getElementById('pBudgetAggregate').checked,
    budgetReportView: document.getElementById('pBudgetReportView').checked,
    licenseCreate: document.getElementById('pLicenseCreate').checked,
    licenseApprove: document.getElementById('pLicenseApprove').checked,
    licenseView: document.getElementById('pLicenseView').checked,
    nhanSuManage: document.getElementById('pNhanSuManage').checked,
    orgChartManage: document.getElementById('pOrgChartManage').checked,
    kpiFlowConfigManage: document.getElementById('pKpiFlowConfigManage').checked,
    kpiManage: document.getElementById('pKpiManage').checked,
    kpiReportView: document.getElementById('pKpiReportView').checked,
    orgChartDeleteArchived: document.getElementById('pOrgChartDeleteArchived').checked,
    orgChartForceUnassignDelete: document.getElementById('pOrgChartForceUnassignDelete').checked,
    hrOnboardingManage: document.getElementById('pHrOnboardingManage').checked,
    hrOffboardingManage: document.getElementById('pHrOffboardingManage').checked,
    hrTaskTemplateManage: document.getElementById('pHrTaskTemplateManage').checked,
    hrOnboardingProcessManage: document.getElementById('pHrOnboardingProcessManage').checked,
    hrOffboardingProcessManage: document.getElementById('pHrOffboardingProcessManage').checked,
    hrViewAll: document.getElementById('pHrViewAll').checked,
    hrProfileView: document.getElementById('pHrProfileView').checked,
    hrProfileManage: document.getElementById('pHrProfileManage').checked,
    hrProfileCreate: document.getElementById('pHrProfileCreate').checked,
    hrProfileFullView: document.getElementById('pHrProfileFullView').checked,
    hrProfileEdit: document.getElementById('pHrProfileEdit').checked,
    hrSecondaryPositionManage: document.getElementById('pHrSecondaryPositionManage').checked,
    hrSecondarySelfAssign: document.getElementById('pHrSecondarySelfAssign').checked,
    hrSecondarySelfAssignAbove: document.getElementById('pHrSecondarySelfAssignAbove').checked,
    hrProfileContractFullEdit: document.getElementById('pHrProfileContractFullEdit').checked,
    hrContractManage: document.getElementById('pHrContractManage').checked,
    hrReportView: document.getElementById('pHrReportView').checked,
    hrAttendanceManage: document.getElementById('pHrAttendanceManage').checked,
    hrLeaveApprove: document.getElementById('pHrLeaveApprove').checked,
    hrShiftRosterManage: document.getElementById('pHrShiftRosterManage').checked,
    hrShiftRosterImport: document.getElementById('pHrShiftRosterImport').checked,
    hrAttendanceReport: document.getElementById('pHrAttendanceReport').checked,
    hrAttendanceSelfEdit: document.getElementById('pHrAttendanceSelfEdit').checked,
    hrShiftSwapApprove: document.getElementById('pHrShiftSwapApprove').checked,
    hrPayrollManage: document.getElementById('pHrPayrollManage').checked,
    hrPayrollApprove: document.getElementById('pHrPayrollApprove').checked,
    operationOrderCreate: document.getElementById('pOperationOrderCreate').checked,
    operationStoreOpenCreate: document.getElementById('pOperationStoreOpenCreate').checked,
    operationRepairCreate: document.getElementById('pOperationRepairCreate').checked,
    shelfRecordCreate: document.getElementById('pShelfRecordCreate').checked,
    shelfLocationManage: document.getElementById('pShelfLocationManage').checked,
    // shelfReportView {all, depts[]} (12/2026) — thay cho shelfReportViewAll boolean cũ, cho phép nhiều
    // Quản lý vùng độc lập mỗi người 1 danh sách siêu thị riêng, xem chú thích đầy đủ ở
    // renderShelfReportViewScopeCheckboxes() (module-admin.js).
    shelfReportView: scopeFromMultiSelectDropdown('pShelfReportViewAll', 'pShelfReportViewDeptContainer'),
    shelfAnyStoreAccess: document.getElementById('pShelfAnyStoreAccess').checked,
    // Overhaul quyền Vận Hành > Siêu Thị: 4 quyền tách riêng cũ (operationEstimateCreate/
    // operationExecutionManage/operationAcceptanceManage/operationUseConfirm) đã RÚT GỌN, không còn là
    // checkbox admin gán riêng được nữa — gộp vào luật "toàn quyền quản lý hồ sơ" của 2 quyền
    // operationStoreOpenCreate/operationRepairCreate (đúng hồ sơ mình tạo) + quyền MỚI
    // operationRecordManageAll (mọi hồ sơ, không phân biệt người tạo) — xem lib/createValidation.js
    // canManageOperationRecord().
    operationRecordManageAll: document.getElementById('pOperationRecordManageAll').checked,
    // operationRecordViewAll — quyền RIÊNG, chỉ xem/tải (không sửa) MỌI hồ sơ, xem chú thích đầy đủ ở
    // core.js hasAnyOperationRecordManagePermClient()/lib/recordViewScope.js.
    operationRecordViewAll: document.getElementById('pOperationRecordViewAll').checked,
    // operationOrderReportView/operationStoreReportView (10/2026) — quyền CHỈ XEM riêng cho 2 tab
    // "📊 Báo Cáo", xem chú thích đầy đủ ở defaultNewUserPerms() (core.js).
    operationOrderReportView: document.getElementById('pOperationOrderReportView').checked,
    operationStoreReportView: document.getElementById('pOperationStoreReportView').checked,
    // operationOrderReceiptManageHO/operationOrderReceiptManageStore — quyền RIÊNG cho "🧾 Duyệt Nhập/Hủy
    // Đơn Hàng" (tách khỏi quần thể duyệt/từ chối đơn hàng nội bộ), TÁCH thành 2 quyền độc lập từ đợt
    // "Tách quyền Duyệt Nhập/Hủy Đơn Hàng HO/Siêu Thị" (10/2026) — HO là 1 checkbox đơn (không còn field
    // operationOrderReceiptManage gộp chung cũ); luôn ghi CẢ 2 field mới nên user được admin re-save qua
    // UI này sẽ tự "dọn sạch" khỏi field cũ (server vẫn đọc field cũ cho user CHƯA re-save, xem
    // lib/recordActions.js isApproverForOperationOrderReceipt()).
    operationOrderReceiptManageHO: document.getElementById('pOperationOrderReceiptHO').checked,
    // Đổi sang widget tìm-kiếm-gõ-chọn (renderMultiSelectDropdown()) từ đợt 10/2026 — danh sách siêu thị
    // thật dài/tên dài khiến lưới checkbox 2-3 cột bị ngắn tên, không nhìn thấy hết (phản hồi người dùng).
    // scopeFromMultiSelectDropdown() (core.js) đọc lại từ getMultiSelectValues() thay vì query checkbox.
    operationOrderReceiptManageStore: scopeFromMultiSelectDropdown('pOperationOrderReceiptAll', 'pOperationOrderReceiptDeptContainer'),
    // operationOrderAllowSelfApproveHO/Store (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — xem chú
    // thích đầy đủ ở MODULE_CONFIGS.operationOrders.allowSelfDeciding, lib/workflowEngine.js): gỡ CHẶN
    // "người tạo đơn hàng không được tự duyệt/tự xác nhận nhập hàng/hủy nhập"
    // (assertNotSelfDecidingWorkflowItem()/assertNotSelfHandlingOperationOrderReceipt()) cho ĐÚNG người
    // được admin gán quyền này — TÁCH RIÊNG theo Đặt Hàng ST/HO (ĐỔI QUYẾT ĐỊNH: ban đầu gộp 1 quyền,
    // người dùng yêu cầu tách tiếp theo đúng tinh thần đã tách Giá Buôn/Lẻ), CẢ bước duyệt theo mức giá
    // trị LẪN bước Xác Nhận Nhập Hàng/Hủy Nhập. KHÔNG tự động cấp quyền duyệt — người này vẫn phải là
    // approver hợp lệ theo cấu hình mức giá trị/quyền operationOrderReceiptManageHO/Store hiện có.
    operationOrderAllowSelfApproveHO: document.getElementById('pOperationOrderAllowSelfApproveHO').checked,
    operationOrderAllowSelfApproveStore: document.getElementById('pOperationOrderAllowSelfApproveStore').checked,
    // Checklist Đánh Giá Siêu Thị (xem lib/checklist.js) — 11/2026 LÀM GỌN: cấu hình/quản lý mẫu đã dời
    // hẳn vào Hệ Thống > Cấu Hình Nghiệp Vụ (CHỈ admin, không còn checkbox ở đây). Còn đúng 4 quyền
    // PHẲNG: checklistExecute (+ checklistExecuteScope, nguồn siêu thị DB.stores, CÙNG widget
    // tìm-kiếm-gõ-chọn như operationOrderReceiptManageStore ở trên — chỉ áp dụng cho người KHÔNG có siêu
    // thị gắn sẵn, xem renderChecklistExecuteScopeCheckboxes() ở module-admin.js), checklistReportView,
    // checklistAtvstpExecute, checklistAtvstpReportView — 2 quyền ATVSTP KHÔNG có scope (ai được chọn
    // thực hiện/xem báo cáo TẤT CẢ siêu thị).
    checklistExecute: document.getElementById('pChecklistExecute').checked,
    checklistExecuteScope: scopeFromMultiSelectDropdown('pChecklistExecuteScopeAll', 'pChecklistExecuteScopeDeptContainer'),
    checklistReportView: document.getElementById('pChecklistReportView').checked,
    checklistAtvstpExecute: document.getElementById('pChecklistAtvstpExecute').checked,
    checklistAtvstpReportView: document.getElementById('pChecklistAtvstpReportView').checked,
    // Kiểm Kê (11/2026, 8 quyền PHẲNG đúng 8 tab — xem lib/stocktakeEngine.js + systemSection.html khối
    // "27. Kiểm Kê"). Admin luôn bypass (kiểm tra ở lib/stocktakeEngine.js), 8 quyền này KHÔNG mặc định
    // bật cho ai.
    kiemKePeriodManage: document.getElementById('pKiemKePeriodManage').checked,
    // kiemKePeriodCloseManage {all, depts[]} + kiemKePeriodReopenManage (boolean phẳng, MỚI 12/2026, TÁCH
    // RIÊNG khỏi Đóng Kỳ theo yêu cầu người dùng "mở kỳ phải có quyền cao hơn") — xem chú thích đầy đủ ở
    // renderKiemKePeriodCloseScopeCheckboxes() (module-admin.js)/systemSection.html.
    kiemKePeriodCloseManage: scopeFromMultiSelectDropdown('pKiemKePeriodCloseAll', 'pKiemKePeriodCloseDeptContainer'),
    kiemKePeriodReopenManage: document.getElementById('pKiemKePeriodReopenManage').checked,
    kiemKeGomMaDo: document.getElementById('pKiemKeGomMaDo').checked,
    kiemKeKiemDemDo: document.getElementById('pKiemKeKiemDemDo').checked,
    kiemKeKiemSoatDo: document.getElementById('pKiemKeKiemSoatDo').checked,
    kiemKeShelfConfigManage: document.getElementById('pKiemKeShelfConfigManage').checked,
    // kiemKeShelfLockManage {all, depts[]} (12/2026, nâng cấp từ boolean) — xem chú thích đầy đủ ở
    // renderKiemKeShelfLockScopeCheckboxes() (module-admin.js)/systemSection.html.
    kiemKeShelfLockManage: scopeFromMultiSelectDropdown('pKiemKeShelfLockManageAll', 'pKiemKeShelfLockManageDeptContainer'),
    // kiemKeConfirmDo {all, depts[]} (12/2026) — xem chú thích đầy đủ ở renderKiemKeConfirmDoScopeCheckboxes()
    // (module-admin.js)/systemSection.html.
    kiemKeConfirmDo: scopeFromMultiSelectDropdown('pKiemKeConfirmDoAll', 'pKiemKeConfirmDoDeptContainer'),
    kiemKeReportView: document.getElementById('pKiemKeReportView').checked,
    kiemKeUserAccessManage: document.getElementById('pKiemKeUserAccessManage').checked,
    kiemKeInventoryView: document.getElementById('pKiemKeInventoryView').checked,
    // Nghiệp Vụ/Báo Cáo (10/2026): mặc định mỗi mục chỉ hiện theo quyền module THẬT tương ứng (xem
    // NV_KEY_ACCESS_FN ở module-nghiepvu.js, isReportNavNodeVisible() ở module-baocaoquantri.js) — 2
    // quyền này mở RỘNG THÊM (xem toàn bộ, bỏ qua giới hạn đó), không thay thế quyền module thật.
    nghiepVuViewAll: document.getElementById('pNghiepVuViewAll').checked,
    reportViewAll: document.getElementById('pReportViewAll').checked,
    // Mua Hàng > BAS (v23.30, xem lib/vendorRebate.js) — phân quyền PHẲNG, KHÔNG có scope theo phòng
    // ban/siêu thị (khác checklistAuditScope ở trên).
    rebateTermManage: document.getElementById('pRebateTermManage').checked,
    rebateTermActivate: document.getElementById('pRebateTermActivate').checked,
    rebateReconcile: document.getElementById('pRebateReconcile').checked,
    rebateApprove: document.getElementById('pRebateApprove').checked,
    rebateViewReport: document.getElementById('pRebateViewReport').checked
  };
}

// Đổ 1 object perms lên toàn bộ khối checkbox (0-9) trên form — dùng chung cho cả Sửa Người Dùng
// lẫn Sửa Nhóm Phân Quyền.
// targetDept (MỚI — vá lỗ hổng thật phát hiện qua audit chéo trước merge, 12/2026): trước đây dữ liệu CŨ
// boolean `true` của kiemKeShelfLockManage/kiemKeConfirmDo luôn hiện lên FORM như {all:true} ("Tất Cả
// Siêu Thị" được tick sẵn) — NHƯNG hành vi thật của server khi gặp `true` (canManageStocktakeShelfLockForDept/
// canConfirmStocktakeForDept ở lib/stocktakeEngine.js) lại là "CHỈ đúng siêu thị của người đó", không phải
// "mọi siêu thị". collectPermsFromForm() LUÔN ghi lại TOÀN BỘ object mỗi lần Lưu (kể cả khi admin chỉ sửa
// 1 trường không liên quan) — nghĩa là MỞ form 1 người/nhóm đang có `true` cũ rồi bấm Lưu bất kỳ lúc nào
// sẽ ÂM THẦM nâng quyền người đó lên "mọi siêu thị" dù không ai cố ý. Truyền `targetDept` (dept THẬT của
// user đang sửa, nếu biết) để hiện ĐÚNG checkbox siêu thị đó (không phải "Tất Cả") — giữ nguyên hành vi cũ
// khi Lưu lại mà không đụng gì tới 2 khối này. Không biết được targetDept (sửa Nhóm Phân Quyền — 1 nhóm
// không có đúng 1 dept cố định) thì để trống cả 2 (không tick gì) — Lưu lại trong trường hợp này sẽ ghi
// {all:false, depts:[]} (THU HẸP về không quyền) thay vì MỞ RỘNG ra mọi siêu thị — ưu tiên "lỗi về phía an
// toàn" (mất quyền còn phát hiện/báo lại được, còn lộ quyền ra ngoài phạm vi thì khó phát hiện hơn).
function populatePermsForm(permsInput, targetDept) {
  const perms = migrateLegacyPerms(permsInput).perms || defaultNewUserPerms();

  // Render trước 2 khối checkbox tạo động (module con lồng trong mục 0, checkbox phòng ban) rồi mới
  // đổ giá trị đã lưu lên — nếu render sau sẽ ghi đè lại checkedByDefault, mất giá trị vừa gán.
  renderDeptCheckboxes();
  renderModuleAccessCheckboxes();

  document.getElementById('pAdmin').checked = !!perms.admin;
  document.getElementById('pCanBeApprover').checked = !!perms.canBeApprover;
  document.getElementById('pApproverAuthLevel').value = perms.approverAuthLevel || 'NONE';
  document.getElementById('uPin').value = '';
  onApproverAuthLevelChange();
  document.getElementById('pCanViewReports').checked = !!perms.canViewReports;
  document.getElementById('pInternalNewsCreate').checked = !!perms.internalNewsCreate;
  document.getElementById('pInternalRecruitmentCreate').checked = !!perms.internalRecruitmentCreate;
  document.getElementById('pInternalNewsManage').checked = !!perms.internalNewsManage;
  document.getElementById('pTrainingManage').checked = !!perms.trainingManage;
  document.getElementById('pTrainingInstruct').checked = !!perms.trainingInstruct;
  document.getElementById('pOnboardingEvaluate').checked = !!perms.onboardingEvaluate;
  document.getElementById('pInternalPostApprove').checked = !!perms.internalPostApprove;
  document.getElementById('pMeetingApprove').checked = !!perms.meetingApprove;
  document.getElementById('pMeetingCancel').checked = !!perms.meetingCancel;
  document.getElementById('pMeetingReportView').checked = !!perms.meetingReportView;
  document.getElementById('pOfficeBuy').checked = !!perms.officeBuy;
  document.getElementById('pOfficeFix').checked = !!perms.officeFix;
  document.getElementById('pOfficeFixTechIT').checked = !!perms.officeFixTechIT;
  document.getElementById('pOfficeFixTechMechanical').checked = !!perms.officeFixTechMechanical;
  document.getElementById('pMinutesCreate').checked = !!perms.minutesCreate;
  document.getElementById('pMinutesView').checked = !!perms.minutesView;
  document.getElementById('pMinutesEdit').checked = !!perms.minutesEdit;
  document.getElementById('pMinutesDownload').checked = !!perms.minutesDownload;
  document.getElementById('pTaskView').checked = !!perms.taskView;
  document.getElementById('pTaskEdit').checked = !!perms.taskEdit;
  document.getElementById('pTaskDelete').checked = !!perms.taskDelete;
  document.getElementById('pTaskDownload').checked = !!perms.taskDownload;
  document.getElementById('pItPriceProposeCreateWholesale').checked = !!perms.itPriceProposeCreateWholesale;
  document.getElementById('pItPriceProposeCreateRetail').checked = !!perms.itPriceProposeCreateRetail;
  document.getElementById('pItManage').checked = !!perms.itManage;
  document.getElementById('pItPriceSupport').checked = !!perms.itPriceSupport;
  document.getElementById('pItServiceRenewalManage').checked = !!perms.itServiceRenewalManage;
  document.getElementById('pItSupportPriceWriteDsmart').checked = !!perms.itSupportPriceWriteDsmart;
  document.getElementById('pItSupportPriceViewRetryQueue').checked = !!perms.itSupportPriceViewRetryQueue;
  document.getElementById('pItPriceEmergencyRejectApproveWholesale').checked = !!perms.itPriceEmergencyRejectApproveWholesale;
  document.getElementById('pItPriceEmergencyRejectApproveRetail').checked = !!perms.itPriceEmergencyRejectApproveRetail;
  document.getElementById('pItPriceAllowSelfApproveWholesale').checked = !!perms.itPriceAllowSelfApproveWholesale;
  document.getElementById('pItPriceAllowSelfApproveRetail').checked = !!perms.itPriceAllowSelfApproveRetail;
  document.getElementById('pUniformManage').checked = !!perms.uniformManage;
  document.getElementById('pUniformApprove').checked = !!perms.uniformApprove;
  document.getElementById('pUniformStoreManage').checked = !!perms.uniformStoreManage;
  document.getElementById('pUniformRegister').checked = !!perms.uniformRegister;
  document.getElementById('pBudgetManage').checked = !!perms.budgetManage;
  document.getElementById('pBudgetCreate').checked = !!perms.budgetCreate;
  document.getElementById('pBudgetAggregate').checked = !!perms.budgetAggregate;
  document.getElementById('pBudgetReportView').checked = !!perms.budgetReportView;
  document.getElementById('pLicenseCreate').checked = !!perms.licenseCreate;
  document.getElementById('pLicenseApprove').checked = !!perms.licenseApprove;
  document.getElementById('pLicenseView').checked = !!perms.licenseView;
  document.getElementById('pNhanSuManage').checked = !!perms.nhanSuManage;
  document.getElementById('pOrgChartManage').checked = !!perms.orgChartManage;
  document.getElementById('pKpiFlowConfigManage').checked = !!perms.kpiFlowConfigManage;
  document.getElementById('pKpiManage').checked = !!perms.kpiManage;
  document.getElementById('pKpiReportView').checked = !!perms.kpiReportView;
  document.getElementById('pOrgChartDeleteArchived').checked = !!perms.orgChartDeleteArchived;
  document.getElementById('pOrgChartForceUnassignDelete').checked = !!perms.orgChartForceUnassignDelete;
  document.getElementById('pHrOnboardingManage').checked = !!perms.hrOnboardingManage;
  document.getElementById('pHrOffboardingManage').checked = !!perms.hrOffboardingManage;
  document.getElementById('pHrTaskTemplateManage').checked = !!perms.hrTaskTemplateManage;
  document.getElementById('pHrOnboardingProcessManage').checked = !!perms.hrOnboardingProcessManage;
  document.getElementById('pHrOffboardingProcessManage').checked = !!perms.hrOffboardingProcessManage;
  document.getElementById('pHrViewAll').checked = !!perms.hrViewAll;
  document.getElementById('pHrProfileView').checked = !!perms.hrProfileView;
  document.getElementById('pHrProfileManage').checked = !!perms.hrProfileManage;
  document.getElementById('pHrProfileCreate').checked = !!perms.hrProfileCreate;
  document.getElementById('pHrProfileFullView').checked = !!perms.hrProfileFullView;
  document.getElementById('pHrProfileEdit').checked = !!perms.hrProfileEdit;
  document.getElementById('pHrSecondaryPositionManage').checked = !!perms.hrSecondaryPositionManage;
  document.getElementById('pHrSecondarySelfAssign').checked = !!perms.hrSecondarySelfAssign;
  document.getElementById('pHrSecondarySelfAssignAbove').checked = !!perms.hrSecondarySelfAssignAbove;
  document.getElementById('pHrProfileContractFullEdit').checked = !!perms.hrProfileContractFullEdit;
  document.getElementById('pHrContractManage').checked = !!perms.hrContractManage;
  document.getElementById('pHrReportView').checked = !!perms.hrReportView;
  document.getElementById('pHrAttendanceManage').checked = !!perms.hrAttendanceManage;
  document.getElementById('pHrLeaveApprove').checked = !!perms.hrLeaveApprove;
  document.getElementById('pHrShiftRosterManage').checked = !!perms.hrShiftRosterManage;
  document.getElementById('pHrShiftRosterImport').checked = !!perms.hrShiftRosterImport;
  document.getElementById('pHrAttendanceReport').checked = !!perms.hrAttendanceReport;
  document.getElementById('pHrAttendanceSelfEdit').checked = !!perms.hrAttendanceSelfEdit;
  document.getElementById('pHrShiftSwapApprove').checked = !!perms.hrShiftSwapApprove;
  document.getElementById('pHrPayrollManage').checked = !!perms.hrPayrollManage;
  document.getElementById('pHrPayrollApprove').checked = !!perms.hrPayrollApprove;
  document.getElementById('pOperationOrderCreate').checked = !!perms.operationOrderCreate;
  document.getElementById('pOperationStoreOpenCreate').checked = !!perms.operationStoreOpenCreate;
  document.getElementById('pOperationRepairCreate').checked = !!perms.operationRepairCreate;
  document.getElementById('pShelfRecordCreate').checked = !!perms.shelfRecordCreate;
  document.getElementById('pShelfLocationManage').checked = !!perms.shelfLocationManage;
  document.getElementById('pShelfReportViewAll').checked = !!perms.shelfReportView?.all;
  setShelfReportViewScopeCheckboxes(perms.shelfReportView?.depts);
  document.getElementById('pShelfAnyStoreAccess').checked = !!perms.shelfAnyStoreAccess;
  document.getElementById('pOperationRecordManageAll').checked = !!perms.operationRecordManageAll;
  document.getElementById('pOperationRecordViewAll').checked = !!perms.operationRecordViewAll;
  document.getElementById('pOperationOrderReportView').checked = !!perms.operationOrderReportView;
  document.getElementById('pOperationStoreReportView').checked = !!perms.operationStoreReportView;
  // operationOrderReceiptManageHO/Store, checklistExecute/checklistAtvstpExecute/checklistAtvstpReportView:
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao) — fallback suy diễn từ field cũ (operationOrderReceiptManage/
  // checklistStoreSelfExecute/checklistAuditScope/checklistReportViewScope) đã dời VÀO migrateLegacyPerms()
  // (core.js, ghi thật vào "perms" + đặt changed=true) thay vì chỉ tính INLINE ngay tại đây như trước —
  // "perms" ở đây LUÔN đã qua migrateLegacyPerms() (xem dòng đầu hàm này) nên giờ chỉ cần đọc trực tiếp,
  // không tự suy diễn lại nữa (tránh lệch 2 nơi tính + tránh diffPerms() đóng băng override sai, xem
  // chú thích đầy đủ tại migrateLegacyPerms()).
  document.getElementById('pOperationOrderReceiptHO').checked = !!perms.operationOrderReceiptManageHO;
  document.getElementById('pOperationOrderReceiptAll').checked = !!perms.operationOrderReceiptManageStore?.all;
  setOperationOrderReceiptScopeCheckboxes(perms.operationOrderReceiptManageStore?.depts);
  document.getElementById('pOperationOrderAllowSelfApproveHO').checked = !!perms.operationOrderAllowSelfApproveHO;
  document.getElementById('pOperationOrderAllowSelfApproveStore').checked = !!perms.operationOrderAllowSelfApproveStore;
  document.getElementById('pChecklistExecute').checked = !!perms.checklistExecute;
  document.getElementById('pChecklistExecuteScopeAll').checked = !!perms.checklistExecuteScope?.all;
  setChecklistExecuteScopeCheckboxes(perms.checklistExecuteScope?.depts);
  document.getElementById('pChecklistReportView').checked = !!perms.checklistReportView;
  document.getElementById('pChecklistAtvstpExecute').checked = !!perms.checklistAtvstpExecute;
  document.getElementById('pChecklistAtvstpReportView').checked = !!perms.checklistAtvstpReportView;
  document.getElementById('pKiemKePeriodManage').checked = !!perms.kiemKePeriodManage;
  // kiemKePeriodCloseManage {all, depts[]} + kiemKePeriodReopenManage (MỚI, 12/2026, TÁCH RIÊNG) — cả 2
  // quyền hoàn toàn MỚI, không có dữ liệu cũ nào cần tương thích ngược (mặc định rỗng/false = chưa cấp).
  const kiemKePeriodCloseScope = perms.kiemKePeriodCloseManage || {};
  document.getElementById('pKiemKePeriodCloseAll').checked = !!kiemKePeriodCloseScope.all;
  setKiemKePeriodCloseScopeCheckboxes(kiemKePeriodCloseScope.depts);
  document.getElementById('pKiemKePeriodReopenManage').checked = !!perms.kiemKePeriodReopenManage;
  document.getElementById('pKiemKeGomMaDo').checked = !!perms.kiemKeGomMaDo;
  document.getElementById('pKiemKeKiemDemDo').checked = !!perms.kiemKeKiemDemDo;
  document.getElementById('pKiemKeKiemSoatDo').checked = !!perms.kiemKeKiemSoatDo;
  document.getElementById('pKiemKeShelfConfigManage').checked = !!perms.kiemKeShelfConfigManage;
  // kiemKeShelfLockManage {all, depts[]} (12/2026, nâng cấp từ boolean) — tương thích ngược CÙNG khuôn
  // kiemKeConfirmDo ngay dưới. Dữ liệu CŨ boolean `true` nghĩa là "chỉ đúng siêu thị của người đó" (xem
  // canManageStocktakeShelfLockForDept() ở lib/stocktakeEngine.js: `v === true` -> `dept === user?.dept`)
  // — KHÔNG phải "mọi siêu thị", nên hiện ĐÚNG checkbox siêu thị đó (targetDept) nếu biết, KHÔNG tick
  // "Tất Cả" (xem chú thích đầy đủ ở khai báo hàm populatePermsForm()).
  const kiemKeShelfLockScope = perms.kiemKeShelfLockManage === true
    ? { all: false, depts: targetDept ? [targetDept] : [] }
    : (perms.kiemKeShelfLockManage || {});
  document.getElementById('pKiemKeShelfLockManageAll').checked = !!kiemKeShelfLockScope.all;
  setKiemKeShelfLockScopeCheckboxes(kiemKeShelfLockScope.depts);
  // kiemKeConfirmDo {all, depts[]} (12/2026) — tương thích ngược CÙNG lý do ở trên: dữ liệu CŨ boolean
  // `true` = "chỉ đúng siêu thị của người đó" (canConfirmStocktakeForDept(): `v === true` -> own dept),
  // hiện đúng checkbox siêu thị đó (targetDept) nếu biết, KHÔNG tick "Tất Cả".
  const kiemKeConfirmDoScope = perms.kiemKeConfirmDo === true
    ? { all: false, depts: targetDept ? [targetDept] : [] }
    : (perms.kiemKeConfirmDo || {});
  document.getElementById('pKiemKeConfirmDoAll').checked = !!kiemKeConfirmDoScope.all;
  setKiemKeConfirmDoScopeCheckboxes(kiemKeConfirmDoScope.depts);
  document.getElementById('pKiemKeReportView').checked = !!perms.kiemKeReportView;
  document.getElementById('pKiemKeUserAccessManage').checked = !!perms.kiemKeUserAccessManage;
  document.getElementById('pKiemKeInventoryView').checked = !!perms.kiemKeInventoryView;
  document.getElementById('pNghiepVuViewAll').checked = !!perms.nghiepVuViewAll;
  document.getElementById('pReportViewAll').checked = !!perms.reportViewAll;
  document.getElementById('pRebateTermManage').checked = !!perms.rebateTermManage;
  document.getElementById('pRebateTermActivate').checked = !!perms.rebateTermActivate;
  document.getElementById('pRebateReconcile').checked = !!perms.rebateReconcile;
  document.getElementById('pRebateApprove').checked = !!perms.rebateApprove;
  document.getElementById('pRebateViewReport').checked = !!perms.rebateViewReport;

  // uploadAll (10/2026, "6-module"): bỏ {all,depts} (uploadDepts), chỉ còn 1 cờ phẳng boolean.
  document.getElementById('pUploadAll').checked = !!perms.uploadAll;
  document.getElementById('pDocDownloadAll').checked = !!perms.docDownload?.all;
  // "Phát Hành" tài liệu (10/2026, "6-module", mới) — 3 quyền phẳng, không theo phòng ban.
  document.getElementById('pDocPublish').checked = !!perms.docPublish;
  document.getElementById('pDocViewPublished').checked = !!perms.docViewPublished;
  document.getElementById('pDocDownloadPublished').checked = !!perms.docDownloadPublished;
  // docAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở collectPermsFromForm() phía trên.
  document.getElementById('pDocAllowSelfApprove').checked = !!perms.docAllowSelfApprove;

  document.getElementById('pSubCreate').checked = !!perms.submissionCreate;
  document.getElementById('pSubDownloadAll').checked = !!perms.submissionDownload?.all;
  document.getElementById('pSubAllowSelfApprove').checked = !!perms.submissionAllowSelfApprove;
  document.getElementById('pContractCreate').checked = !!perms.contractCreate;
  document.getElementById('pContractDownloadAll').checked = !!perms.contractDownload?.all;
  document.getElementById('pContractImportSigned').checked = !!perms.contractImportSigned;
  document.getElementById('pContractAllowSelfApprove').checked = !!perms.contractAllowSelfApprove;
  document.getElementById('pPaymentManage').checked = !!perms.paymentManage;
  document.getElementById('pPaymentConfirm').checked = !!perms.paymentConfirm;
  document.getElementById('pVppManage').checked = !!perms.vppManage;
  document.getElementById('pVppReportView').checked = !!perms.vppReportView;
  document.getElementById('pVppRegisterCreate').checked = !!perms.vppRegisterCreate;
  document.getElementById('pVppAllowSelfApprove').checked = !!perms.vppAllowSelfApprove;
  // vppRegisterOtherDept {all, depts[]} (12/2026) — quyền hoàn toàn MỚI, không có dữ liệu cũ boolean nào
  // cần tương thích ngược (mặc định rỗng = chưa cấp, chỉ đăng ký được đúng phòng của chính mình).
  const vppRegisterOtherDeptScope = perms.vppRegisterOtherDept || {};
  document.getElementById('pVppRegisterOtherDeptAll').checked = !!vppRegisterOtherDeptScope.all;
  setVppRegisterOtherDeptScopeCheckboxes(vppRegisterOtherDeptScope.depts);
  document.getElementById('pReportManage').checked = !!perms.reportManage;
  document.getElementById('pReportAggregate').checked = !!perms.reportAggregate;
  document.getElementById('pReportEntryCreate').checked = !!perms.reportEntryCreate;
  document.getElementById('pMeetingBook').checked = !!perms.meetingBook;
  // carCreate (10/2026, "6-module"): bỏ {all,depts}, chỉ còn 1 cờ phẳng boolean.
  document.getElementById('pCarCreate').checked = !!perms.carCreate;
  document.getElementById('pCarDownloadAll').checked = !!perms.carDownload?.all;
  document.getElementById('pCarDispatch').checked = !!perms.carDispatch;
  document.getElementById('pCarReportView').checked = !!perms.carReportView;
  document.getElementById('pCarAllowSelfApprove').checked = !!perms.carAllowSelfApprove;
  // officeCreate (10/2026, "6-module"): bỏ {all,depts}, chỉ còn 1 cờ phẳng boolean.
  document.getElementById('pOfficeCreate').checked = !!perms.officeCreate;
  document.getElementById('pOfficeDownloadAll').checked = !!perms.officeDownload?.all;
  document.getElementById('pOfficeAllowSelfApprove').checked = !!perms.officeAllowSelfApprove;

  populateModuleAccessForm(perms.moduleAccess);

  const setGroupCheckboxes = (deptList, prefix) => {
    if (Array.isArray(deptList)) {
      deptList.forEach(d => {
        const idx = DB.depts.indexOf(d);
        if (idx !== -1) {
          const cb = document.getElementById(`${prefix}_${idx}`);
          if (cb) cb.checked = true;
        }
      });
    }
  };

  setGroupCheckboxes(perms.docDownload?.depts, 'pDocDownloadDept');
  setGroupCheckboxes(perms.submissionDownload?.depts, 'pSubDownloadDept');
  setGroupCheckboxes(perms.contractDownload?.depts, 'pContractDownloadDept');
  setGroupCheckboxes(perms.carDownload?.depts, 'pCarDownloadDept');
  setGroupCheckboxes(perms.officeDownload?.depts, 'pOfficeDownloadDept');
  ['pDocDownloadAll',
   'pSubDownloadAll',
   'pContractDownloadAll',
   'pCarDownloadAll',
   'pOfficeDownloadAll'
  ].forEach(allId => {
    const deptPrefix = allId.replace(/All$/, 'Dept');
    toggleScopeGroup(allId, deptPrefix);
  });
  toggleOperationOrderReceiptScopeGroup();
  toggleChecklistExecuteScopeGroup();
  toggleKiemKePeriodCloseScopeGroup();
  toggleKiemKeShelfLockScopeGroup();
  toggleKiemKeConfirmDoScopeGroup();
  toggleVppRegisterOtherDeptScopeGroup();

  refreshPermTreeBadges();
  clearPermTreeDirtyMarks();
}

