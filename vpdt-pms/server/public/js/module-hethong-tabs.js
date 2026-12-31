// ==========================================
// 7b. MÀN HÌNH HỆ THỐNG (gộp Quản trị + Biểu mẫu + Quy trình & Phê duyệt đồng cấp, chỉ admin)
// ==========================================
// Đặt lại vị trí dính (top) của #adminSubTabBar NGAY DƯỚI mép dưới thực tế của #systemSubTabBar —
// không gán cứng 1 giá trị (khác #systemSubTabBar dùng class Tailwind top-14/top-0 vì đó là thanh NGOÀI
// CÙNG, mép trên luôn cố định) vì chiều cao #systemSubTabBar thay đổi theo bề rộng màn hình (6 nút tự
// xuống dòng khác nhau trên điện thoại/tablet/desktop). getBoundingClientRect().bottom của 1 phần tử
// ĐANG DÍNH (position:sticky) luôn bằng đúng offset `top` CSS của nó cộng chiều cao đã render — dùng
// trực tiếp giá trị này làm `top` cho thanh dưới, không cần tự tính lại top-14/md:top-0 hay đo
// #mobileTopBar. Gọi lại khi vào tab "Quản Trị" (setSystemSubTab) và khi resize/xoay màn hình (chiều cao
// #systemSubTabBar có thể đổi số dòng xuống).
function positionAdminSubTabBar() {
  const outer = document.getElementById('systemSubTabBar');
  const inner = document.getElementById('adminSubTabBar');
  if (!outer || !inner || outer.classList.contains('hidden') || inner.classList.contains('hidden')) return;
  inner.style.top = outer.getBoundingClientRect().bottom + 'px';
}
window.addEventListener('resize', () => {
  const section = document.getElementById('systemSection'); // module này được tải nền: trang có thể chưa có khung Hệ Thống
  if (activeSystemSubTab === 'ADMIN' && section && !section.classList.contains('hidden')) positionAdminSubTabBar();
});

function setSystemSubTab(subTab) {
  if (!currentUser?.perms?.admin) return;
  activeSystemSubTab = subTab;

  // Cuộn về đầu trang mỗi khi đổi tab con — không làm vậy thì vị trí cuộn CŨ (vd đang cuộn giữa/cuối cây
  // phân quyền rất dài của tab "Quản Trị") bị giữ nguyên khi chuyển sang tab NGẮN HƠN nhiều (Biểu Mẫu/Quy
  // Trình & Phê Duyệt) — trang mới không đủ dài để giữ đúng vị trí đó, trình duyệt tự kẹp cuộn xuống gần
  // cuối trang mới, tạo cảm giác "bay xuống cuối" dù không có gì chủ động cuộn xuống cả.
  window.scrollTo({ top: 0, behavior: 'auto' });

  document.getElementById('formSection').classList.toggle('hidden', subTab !== 'FORM');
  document.getElementById('adminSection').classList.toggle('hidden', subTab !== 'ADMIN');
  document.getElementById('workflowSection').classList.toggle('hidden', subTab !== 'WORKFLOW');
  document.getElementById('advWorkflowSection').classList.toggle('hidden', subTab !== 'ADVWORKFLOW');
  document.getElementById('businessConfigSection').classList.toggle('hidden', subTab !== 'BIZCONFIG');
  document.getElementById('uploadTypeSection').classList.toggle('hidden', subTab !== 'UPLOAD');
  document.getElementById('logSection').classList.toggle('hidden', subTab !== 'LOG');
  document.getElementById('trashSection').classList.toggle('hidden', subTab !== 'TRASH');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-purple-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnSystemSubAdmin').className = subTab === 'ADMIN' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubForm').className = subTab === 'FORM' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubWorkflow').className = subTab === 'WORKFLOW' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubAdvWorkflow').className = subTab === 'ADVWORKFLOW' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubBizConfig').className = subTab === 'BIZCONFIG' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubUpload').className = subTab === 'UPLOAD' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubLog').className = subTab === 'LOG' ? activeCls : inactiveCls;
  document.getElementById('btnSystemSubTrash').className = subTab === 'TRASH' ? activeCls : inactiveCls;

  if (subTab === 'ADMIN') {
    renderDeptGroupList(); renderDeptList(); renderCatList(); renderContractTypeAbbrList(); renderJobTitleList(); renderStoreJobTitleList(); renderTrainingCategoryList(); renderSensitiveKeywordList(); renderDeptCheckboxes(); renderModuleAccessCheckboxes(); renderUsers(); loadEmailConfigToForm(); renderApprovalEmailConfigForm(); renderPermGroupsList(); renderPwaShortcutCheckboxes(); renderStoreList(); renderLicenseTypeList(); renderCarVehicleTypeList(); renderCarTaxiCompanyList(); renderCarEvaluationIssueList(); renderPriceZoneList(); renderItRenewalCategoryList(); renderMeetingRoomCatalogList(); renderNganhHangCatalogList(); renderPositionTypeList(); renderJobGradeList(); renderJobTitleGradeDefaultList(); renderResignationReasonList(); renderDisciplinaryTypeList(); renderLegalEntityList(); renderSpecialLaborStatusList(); renderCurrentWorkStatusDetailList(); renderNationalIdIssuePlaceList(); renderEducationDegreeList();
    // LỖI ĐÃ VÁ (11/2026, phát hiện lúc thêm maritalStatuses): 4 danh mục relationshipTypes/nationalities/
    // contractAmendmentTypes/contractTerminationReasons (v26.2) từng bị BỎ SÓT khỏi dòng gọi render ngay
    // trên — <ul> của chúng chỉ trống rỗng y hệt chưa có dữ liệu cho tới khi người dùng tự thêm/xoá 1
    // dòng (mới trigger renderGenericSimpleCatalogList() qua saveGenericSimpleCatalogEntry()/
    // deleteGenericSimpleCatalogEntry()) — bổ sung đủ 4 hàm đó + maritalStatuses (MỚI) vào đây.
    renderRelationshipTypeList(); renderNationalityList(); renderContractAmendmentTypeList(); renderContractTerminationReasonList(); renderMaritalStatusList();
    // laborContractTypes (11/2026, "Loại HĐLĐ" tự cấu hình) — thêm vào đúng dòng gọi render này ngay từ
    // đầu, tránh lặp lại lỗi "bỏ sót khỏi dòng gọi render" đã vá ở trên cho 4+1 danh mục trước đó.
    renderLaborContractTypeList();
    // employmentTypes/workSchedules (11/2026, LỖI ĐÃ VÁ) — thêm vào đúng dòng gọi render này ngay từ đầu,
    // tránh lặp lại lỗi "bỏ sót khỏi dòng gọi render" đã vá ở trên cho 4+1 danh mục trước đó.
    renderEmploymentTypeList(); renderWorkScheduleList();
    // 11/2026 LÀM GỌN: checklistExecuteScope (thay checklistReportViewScope/checklistStoreSelfExecuteScope
    // cũ) giờ đọc DB.stores (eager, không còn lazy) thay vì DB.checklistTemplates — bỏ hẳn khối
    // loadDataGroup('checklist') từng cần ở đây (xem renderChecklistExecuteScopeCheckboxes() ở module-admin.js).
    // initSimpleCatalogExcelToolsAll() (core.js) — bơm 3 nút Tải Mẫu/Nhập/Xuất Excel vào TỪNG khối
    // #simpleCatalogExcelTools_<key> đặt sẵn trong 10 khối danh mục dạng mảng chuỗi phẳng (10/2026, đợt
    // chuẩn hoá Excel toàn hệ thống) — gọi LẶP LẠI mỗi lần vào tab ADMIN vẫn an toàn (chỉ gán lại đúng
    // innerHTML tĩnh, không có state gì mất khi vẽ lại).
    initSimpleCatalogExcelToolsAll();
    // initObjectCatalogExcelToolsAll() (core.js, 10/2026) — cùng vai trò cho danh mục dạng OBJECT (nhiều
    // field) qua OBJECT_CATALOG_EXCEL_CONFIG, bơm vào #objectCatalogExcelTools_<key>. Ở tab này có
    // #objectCatalogExcelTools_deptGroups/storeJobTitles/positionTypes/carVehicleTypes/meetingRoomCatalog.
    // Các danh mục object ở module khác (Đồng Phục, Công & Phép) tự gọi lại hàm này trong luồng render
    // tab của chính module đó.
    initObjectCatalogExcelToolsAll();
    setAdminSubTab(activeAdminSubTab);
    positionAdminSubTabBar();
  }
  if (subTab === 'FORM') { switchFormTab(activeFormTab); }
  if (subTab === 'WORKFLOW') {
    renderWorkflowTab();
    // Chỉ tự sinh mã khi ô Mã Quy Trình đang trống (lần đầu vào tab trong phiên này) — nếu đang có sẵn
    // giá trị (đang Sửa 1 mẫu cũ, hoặc vừa tạo mã nháp cho mẫu mới) thì giữ nguyên, không ghi đè mỗi lần
    // chuyển qua lại giữa các tab con của Hệ Thống.
    if (!document.getElementById('wfCode').value) document.getElementById('wfCode').value = generateWfCode();
  }
  // ADVWORKFLOW: "🔀 Nghiệp Vụ Nâng Cao" (từ v23.65) — xem setAdvWorkflowSubTab() ngay dưới.
  if (subTab === 'ADVWORKFLOW') { setAdvWorkflowSubTab(activeAdvWorkflowSubTab); }
  // BIZCONFIG: "⚙️ Cấu Hình Nghiệp Vụ" (10/2026, theo yêu cầu người dùng) — "📐 Mẫu Giá" (dời từ Hỗ Trợ
  // IT sang, xem setBizConfigPriceTab()/module-itsupport-price.js) + "✅ Cấu Hình Checklist" (MỚI,
  // 11/2026, dời CONFIG từ module Checklist sang + đổi tên, xem renderChecklistConfigAdmin()/
  // module-admin-checklistconfig.js). DB.checklistTemplates thuộc nhóm tải lười 'checklist' (TAB_DATA_GROUPS,
  // Lớp 3a, CHỈ nạp khi switchTab('checklist') từng chạy) — tab "⚙️ Hệ Thống" không nằm trong
  // TAB_DATA_GROUPS nên phải tự gọi loadDataGroup('checklist') ở đây trước khi vẽ danh sách mẫu, nếu
  // không admin vào Cấu Hình Checklist TRƯỚC KHI từng mở tab Checklist thật sẽ thấy danh sách rỗng dù hệ
  // thống có mẫu.
  if (subTab === 'BIZCONFIG') {
    setBizConfigPriceTab(activeBizConfigPriceTab);
    loadDataGroup('checklist').then(() => renderChecklistConfigAdmin());
  }
  if (subTab === 'UPLOAD') { renderUploadTypeConfig(); }
  if (subTab === 'LOG') { setLogSubTab(activeLogSubTab); }
  if (subTab === 'TRASH') { loadTrashItems(); }
}

// 2 sub-tab con của màn "Log" — ACTIVITY (nhật ký hoạt động/nghiệp vụ, dữ liệu DB.systemLogs vốn có từ
// trước) / ERROR (nhật ký LỖI HỆ THỐNG, MỚI — bảng dbo.ErrorLogs riêng, xem lib/errorLogStore.js +
// server.js phần bọc console.error/uncaughtException/unhandledRejection + Express error middleware).
// Yêu cầu người dùng (10/2026): "lấy tất cả các log lỗi của hệ thống đưa lên đây để tôi có thể điều tra
// được ngay cả khi không dùng đến pm2 log" — trước đây lỗi kỹ thuật CHỈ xem được qua `pm2 logs`.
function setLogSubTab(subTab) {
  activeLogSubTab = subTab;
  document.getElementById('logSubActivitySection').classList.toggle('hidden', subTab !== 'ACTIVITY');
  document.getElementById('logSubErrorSection').classList.toggle('hidden', subTab !== 'ERROR');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-stone-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnLogSubActivity').className = subTab === 'ACTIVITY' ? activeCls : inactiveCls;
  document.getElementById('btnLogSubError').className = subTab === 'ERROR' ? activeCls : inactiveCls;

  if (subTab === 'ACTIVITY') loadSystemLogs();
  if (subTab === 'ERROR') loadErrorLogs();
}

// Tab con của các màn quản trị dài (v32.74) — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
const ADMIN_PANE_BY_TAB = { PERMS: 'adminPerms', EMAIL: 'adminEmail', CATALOG: 'adminCatalog', SHELFDIGEST: 'adminShelfDigest', APPREMAIL: 'adminApprovalEmail' };
PANE_GROUPS.adminPerms = {
  barId: 'adminPermsPaneBar', rootId: 'adminSubPerms', tab: () => activeAdminSubTab, noRemember: ['FORM', 'RESETPW'],
  // FORM chỉ có mặt khi form Thêm/Sửa đang mở (#userPermFormWrap không "hidden").
  panes: { PERMS: [['USERS', '👤 Người Dùng'], ['GROUPS', '🗂️ Nhóm Phân Quyền'], ['MATRIX', '🧮 Ma Trận & Gán Hàng Loạt'], ['RESETPW', '🔑 Đặt Lại Mật Khẩu Hàng Loạt'], ['FORM', '✏️ Đang Thêm / Sửa']] },
  onShow: { RESETPW: () => renderUserPasswordReset() }
};
PANE_GROUPS.adminEmail = {
  barId: 'adminEmailPaneBar', rootId: 'adminSubEmail', tab: () => activeAdminSubTab,
  panes: { EMAIL: [['SERVER', '📮 Máy Chủ Gửi'], ['EXPIRY', '⏰ Nhắc Hết Hạn & Quá Hạn'], ['CONTACTS', '👥 Người Phụ Trách']] }
};
PANE_GROUPS.adminCatalog = {
  barId: 'adminCatalogPaneBar', rootId: 'adminSubCatalog', tab: () => activeAdminSubTab,
  panes: { CATALOG: [['ORG', '🏢 Tổ Chức'], ['HR', '👤 Nhân Sự'], ['ROOM', '🚗 Xe & Phòng Họp'], ['GOODS', '🏷️ Hàng Hóa & Giá'], ['OTHER', '📄 Giấy Tờ & Khác']] }
};
PANE_GROUPS.adminShelfDigest = {
  barId: 'adminShelfDigestPaneBar', rootId: 'adminSubShelfDigest', tab: () => activeAdminSubTab,
  panes: { SHELFDIGEST: [['THRESHOLD', '🔔 Ngưỡng Tồn'], ['RECON', '📊 Đối Chiếu'], ['RECIPIENTS', '👥 Người Nhận']] }
};
PANE_GROUPS.adminApprovalEmail = {
  barId: 'adminApprovalEmailPaneBar', rootId: 'adminSubApprovalEmail', tab: () => activeAdminSubTab,
  panes: { APPREMAIL: [['GENERAL', '🔔 Bật/Tắt Chung'], ['EVENTS', '🧩 Sự Kiện Riêng']] }
};
PANE_GROUPS.advGroups = {
  barId: 'advGroupsPaneBar', rootId: 'advWorkflowSubGroups', tab: () => activeAdvWorkflowSubTab,
  panes: { GROUPS: [['SUBMISSION', '🖋️ Văn Bản Trình'], ['CONTRACT', '📄 Hợp Đồng']] }
};

// 4 sub-tab của "🔀 Nghiệp Vụ Nâng Cao" (mục Hệ Thống, từ v23.65) — MIXED (🏬 Quy Trình Đặt Hàng Siêu Thị,
// đổi tên từ "Quy Trình Hỗn Hợp" ở v23.66, id/key nội bộ "mixed"/"MIXED" giữ nguyên) + QUICKAPPLY
// (Áp Dụng Nhanh) trước đây là 2 tab CẤP CAO NHẤT riêng; GROUPS (Nhóm Phê Duyệt Trình/HĐ) + SPECIALPERM
// (Nhóm Quyền Đặc Biệt) trước đây là khối 11/14/17 GIẤU trong form Sửa Người Dùng ở Phân Quyền dù là cấu
// hình CHUNG toàn hệ thống, không gắn user nào — gom lại 1 chỗ dễ tìm theo yêu cầu người dùng (9/2026).
function setAdvWorkflowSubTab(subTab) {
  activeAdvWorkflowSubTab = subTab;
  document.getElementById('mixedApprovalSection').classList.toggle('hidden', subTab !== 'MIXED');
  document.getElementById('itPriceMixedApprovalSection').classList.toggle('hidden', subTab !== 'ITPRICE_MIXED');
  document.getElementById('quickApplySection').classList.toggle('hidden', subTab !== 'QUICKAPPLY');
  document.getElementById('advWorkflowSubGroups').classList.toggle('hidden', subTab !== 'GROUPS');
  document.getElementById('advWorkflowSubSpecialPerm').classList.toggle('hidden', subTab !== 'SPECIALPERM');
  document.getElementById('advWorkflowSubExtraApproval').classList.toggle('hidden', subTab !== 'EXTRAAPPROVAL');
  document.getElementById('advWorkflowSubDeptViewScope').classList.toggle('hidden', subTab !== 'DEPTVIEWSCOPE');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-indigo-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnAdvWorkflowSubMixed').className = subTab === 'MIXED' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubItPriceMixed').className = subTab === 'ITPRICE_MIXED' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubQuickApply').className = subTab === 'QUICKAPPLY' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubGroups').className = subTab === 'GROUPS' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubSpecialPerm').className = subTab === 'SPECIALPERM' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubExtraApproval').className = subTab === 'EXTRAAPPROVAL' ? activeCls : inactiveCls;
  document.getElementById('btnAdvWorkflowSubDeptViewScope').className = subTab === 'DEPTVIEWSCOPE' ? activeCls : inactiveCls;

  // MIXED: "🏬 Quy Trình Đặt Hàng Siêu Thị" — cấu hình người duyệt theo bước cho đơn "Đặt Hàng Tại Siêu Thị" (xem
  // module-workflow.js renderMixedApprovalSection()), thay hẳn cơ chế tự khớp dept cũ.
  if (subTab === 'MIXED') { renderMixedApprovalSection(); }
  // ITPRICE_MIXED: "🏪 QT Giá Bán Buôn (Siêu Thị)" — CÙNG KHUÔN MIXED ở trên nhưng cho đề xuất Phê Duyệt
  // Giá Bán Buôn (xem module-workflow.js renderItPriceWholesaleMixedApprovalSection()/lib/workflowEngine.js
  // resolveItPriceWholesaleStoreMixedApprovers()).
  if (subTab === 'ITPRICE_MIXED') { renderItPriceWholesaleMixedApprovalSection(); }
  // QUICKAPPLY: tiện ích set NHANH số bước (xem module-workflow.js renderQuickApplySection()) — nhiều
  // cấu hình độc lập (mẫu quy trình + danh sách module) thay vì 1 mẫu áp cho toàn bộ.
  if (subTab === 'QUICKAPPLY') { renderQuickApplySection(); }
  // GROUPS: renderSubmissionApprovalGroups()/renderContractApprovalGroups() (module-admin-submissiongroups.js)
  // vẽ CẢ bảng Nhóm lẫn bảng Cấp của đúng module đó (Văn Bản Trình + Hợp Đồng, dùng chung 1 engine).
  if (subTab === 'GROUPS') { renderSubmissionApprovalGroups(); renderContractApprovalGroups(); }
  // SPECIALPERM: 3 widget module-admin-specialperm.js — cấu hình CHUNG toàn hệ thống, không gắn user nào.
  if (subTab === 'SPECIALPERM') { renderWorkflowParticipatingDeptGroupsWidget(); renderVppExcludedJobTitlesWidget(); renderVppParticipatingDeptsWidget(); renderWorkflowParticipatingPositionsWidget(); }
  // EXTRAAPPROVAL: renderExtraApprovalAdminSection() (module-admin-submissiongroups.js) — dropdown chọn
  // 1 trong 10 quy trình rồi vẽ bảng Nhóm/Cấp của ĐÚNG quy trình đó (mỗi quy trình 1 bộ dữ liệu riêng).
  if (subTab === 'EXTRAAPPROVAL') { renderExtraApprovalAdminSection(); }
  // DEPTVIEWSCOPE (10/2026): renderDeptViewScopeAdminSection() (module-admin-deptviewscope.js) — bảng
  // tắt/bật "cùng phòng ban tự động xem" cho 11 module, xem DEPT_VIEW_SCOPE_MODULE_LABELS ở đó.
  if (subTab === 'DEPTVIEWSCOPE') { renderDeptViewScopeAdminSection(); }
  renderPaneBar('advGroups');
}

// 3 module con của "⚙️ Quản Trị" (mục Hệ Thống): Cấu Hình Email / Quản Lý Danh Mục / Phân Quyền
// (chứa cây quyền + danh sách người dùng + nhóm phân quyền + nhóm phê duyệt trình).
function setAdminSubTab(subTab) {
  activeAdminSubTab = subTab;
  document.getElementById('adminSubEmail').classList.toggle('hidden', subTab !== 'EMAIL');
  document.getElementById('adminSubApprovalEmail').classList.toggle('hidden', subTab !== 'APPREMAIL');
  document.getElementById('adminSubCatalog').classList.toggle('hidden', subTab !== 'CATALOG');
  document.getElementById('adminSubPerms').classList.toggle('hidden', subTab !== 'PERMS');
  document.getElementById('adminSubExtAuth').classList.toggle('hidden', subTab !== 'EXTAUTH');
  document.getElementById('adminSubPartnerApi').classList.toggle('hidden', subTab !== 'PARTNERAPI');
  document.getElementById('adminSubTlsCert').classList.toggle('hidden', subTab !== 'TLSCERT');
  document.getElementById('adminSubTrustedCa').classList.toggle('hidden', subTab !== 'TRUSTEDCA');
  document.getElementById('adminSubShelfDigest').classList.toggle('hidden', subTab !== 'SHELFDIGEST');
  document.getElementById('adminSubAuditWorkflow').classList.toggle('hidden', subTab !== 'AUDITWORKFLOW');
  document.getElementById('adminSubAuditUser').classList.toggle('hidden', subTab !== 'AUDITUSER');
  document.getElementById('adminSubAuditSystem').classList.toggle('hidden', subTab !== 'AUDITSYSTEM');
  document.getElementById('adminSubUsernameMap').classList.toggle('hidden', subTab !== 'USERNAMEMAP');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-amber-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnAdminSubEmail').className = subTab === 'EMAIL' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubApprovalEmail').className = subTab === 'APPREMAIL' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubCatalog').className = subTab === 'CATALOG' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubPerms').className = subTab === 'PERMS' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubExtAuth').className = subTab === 'EXTAUTH' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubPartnerApi').className = subTab === 'PARTNERAPI' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubTlsCert').className = subTab === 'TLSCERT' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubTrustedCa').className = subTab === 'TRUSTEDCA' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubShelfDigest').className = subTab === 'SHELFDIGEST' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubAuditWorkflow').className = subTab === 'AUDITWORKFLOW' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubAuditUser').className = subTab === 'AUDITUSER' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubAuditSystem').className = subTab === 'AUDITSYSTEM' ? activeCls : inactiveCls;
  document.getElementById('btnAdminSubUsernameMap').className = subTab === 'USERNAMEMAP' ? activeCls : inactiveCls;
  if (subTab === 'EXTAUTH') renderExternalApiKeysTable();
  if (subTab === 'APPREMAIL') renderApprovalEmailConfigForm();
  if (subTab === 'PARTNERAPI') setPartnerApiSubTab(activePartnerApiSubTab);
  if (subTab === 'TLSCERT') loadTlsCertStatus();
  if (subTab === 'TRUSTEDCA') loadTrustedCaList();
  if (subTab === 'SHELFDIGEST') { loadShelfThresholdDigestScheduleToForm(); loadShelfReconDigestScheduleToForm(); loadShelfReconRecipientsOverview(); }
  // "🔍 Audit Quy Trình" (11/2026, dời từ tab WORKFLOW về đây "cho đồng bộ" với 2 audit mới) — CHỈ đọc
  // cache tóm tắt (rẻ), không tự quét lại mỗi lần vào tab, xem renderWorkflowAuditPanel() (module-workflow.js).
  if (subTab === 'AUDITWORKFLOW') renderWorkflowAuditPanel();
  if (subTab === 'AUDITUSER') renderUserAuditPanel();
  if (subTab === 'AUDITSYSTEM') renderSystemAuditPanel();
  if (subTab === 'USERNAMEMAP') loadUsernameMappingReport();
  if (ADMIN_PANE_BY_TAB[subTab]) renderPaneBar(ADMIN_PANE_BY_TAB[subTab]);
}

// "🔌 Cấu Hình API Đối Tác" (11/2026, gộp 2 panel "Đơn Hàng"/"Tồn Kho" vào 1 tab cấp 1 có tab con riêng —
// xem chú thích đầy đủ tại nút #btnAdminSubPartnerApi, systemSection.html). 2 tab con ĐỘC LẬP hoàn toàn
// về dữ liệu/route/job (ORDER = dsmart16/operationOrderApiConfig, INVENTORY = BRGMART/inventoryApiConfig)
// — hàm này CHỈ đổi hiển thị, không đụng gì tới loadOperationOrderApiConfigToForm()/
// loadInventoryApiConfigToForm()/save*/sync*Now() đã có sẵn (giữ nguyên y hệt).
function setPartnerApiSubTab(subTab) {
  activePartnerApiSubTab = subTab;
  document.getElementById('adminSubOpApi').classList.toggle('hidden', subTab !== 'ORDER');
  document.getElementById('adminSubInvApi').classList.toggle('hidden', subTab !== 'INVENTORY');

  const activeCls = 'px-3 py-1 rounded-full text-[11px] font-semibold bg-teal-700 text-white';
  const inactiveCls = 'px-3 py-1 rounded-full text-[11px] font-semibold bg-gray-200 text-gray-700';
  document.getElementById('btnPartnerApiOrder').className = subTab === 'ORDER' ? activeCls : inactiveCls;
  document.getElementById('btnPartnerApiInventory').className = subTab === 'INVENTORY'
    ? 'px-3 py-1 rounded-full text-[11px] font-semibold bg-lime-700 text-white' : inactiveCls;
  if (subTab === 'ORDER') loadOperationOrderApiConfigToForm();
  if (subTab === 'INVENTORY') loadInventoryApiConfigToForm();
}

// ---------- Lịch Gửi Báo Cáo Ngưỡng Tồn (Kiểm Soát Hàng Hóa, thiết kế lại 11/2026) ----------
// DB.shelfThresholdDigestSchedule đã có sẵn từ GET /api/data (không có field nhạy cảm nào cần lọc, khác
// operationOrderApiConfig) — admin chỉ sửa 4 field hiển thị (frequency/hour/dayOfWeek/dayOfMonth),
// "lastSentPeriodKey" là bookkeeping nội bộ của job, LUÔN giữ nguyên nguyên vẹn khi lưu (spread từ
// DB hiện có, không đọc từ form) để không vô tình xoá dấu vết "đã gửi kỳ này chưa" làm job gửi trùng.
function showShelfDigestFrequencyFields() {
  const freq = document.getElementById('stDigestFrequency').value;
  document.getElementById('stDigestDayOfWeekWrap').classList.toggle('hidden', freq !== 'WEEKLY');
  document.getElementById('stDigestDayOfMonthWrap').classList.toggle('hidden', freq !== 'MONTHLY');
}

function loadShelfThresholdDigestScheduleToForm() {
  const cfg = DB.shelfThresholdDigestSchedule || {};
  document.getElementById('stDigestFrequency').value = cfg.frequency || 'WEEKLY';
  document.getElementById('stDigestDayOfWeek').value = (cfg.dayOfWeek ?? 1);
  document.getElementById('stDigestDayOfMonth').value = cfg.dayOfMonth || 1;
  document.getElementById('stDigestHour').value = (cfg.hour ?? 20);
  showShelfDigestFrequencyFields();

  const statusEl = document.getElementById('stDigestLastSentStatus');
  statusEl.textContent = cfg.lastSentPeriodKey
    ? `✅ Lần gửi gần nhất thuộc kỳ: ${cfg.lastSentPeriodKey}`
    : '⚠️ Chưa từng gửi báo cáo tổng hợp Ngưỡng Tồn lần nào.';
}

async function saveShelfThresholdDigestSchedule(e) {
  e.preventDefault();
  const prevConfig = { ...(DB.shelfThresholdDigestSchedule || {}) };
  DB.shelfThresholdDigestSchedule = {
    ...(DB.shelfThresholdDigestSchedule || {}),
    frequency: document.getElementById('stDigestFrequency').value,
    hour: parseInt(document.getElementById('stDigestHour').value, 10) || 0,
    dayOfWeek: parseInt(document.getElementById('stDigestDayOfWeek').value, 10) || 0,
    dayOfMonth: Math.min(28, Math.max(1, parseInt(document.getElementById('stDigestDayOfMonth').value, 10) || 1))
  };
  const saved = await syncStorage('shelfThresholdDigestSchedule', { baseline: prevConfig });
  if (!saved) { DB.shelfThresholdDigestSchedule = prevConfig; return; }
  logSystemAction('CONFIG', 'UPDATE_SHELF_THRESHOLD_DIGEST_SCHEDULE', 'Cập nhật lịch gửi báo cáo tổng hợp Ngưỡng Tồn.', 'SUCCESS', 'SHELF_THRESHOLD_DIGEST_SCHEDULE');
  alert('✅ Đã lưu Lịch Gửi thành công!');
}

// ---------- Lịch Gửi Báo Cáo Đối Chiếu (Kiểm Soát Hàng Hóa, 11/2026) ----------
// DB.shelfReconDigestSchedule — CÙNG khuôn DB.shelfThresholdDigestSchedule ở trên (field/hành vi giống
// y hệt, chỉ khác id DOM srDigest*/key AppData riêng) — xem chú thích đầy đủ ở loadShelfThresholdDigestScheduleToForm().
function showShelfReconDigestFrequencyFields() {
  const freq = document.getElementById('srDigestFrequency').value;
  document.getElementById('srDigestDayOfWeekWrap').classList.toggle('hidden', freq !== 'WEEKLY');
  document.getElementById('srDigestDayOfMonthWrap').classList.toggle('hidden', freq !== 'MONTHLY');
}

function loadShelfReconDigestScheduleToForm() {
  const cfg = DB.shelfReconDigestSchedule || {};
  document.getElementById('srDigestFrequency').value = cfg.frequency || 'WEEKLY';
  document.getElementById('srDigestDayOfWeek').value = (cfg.dayOfWeek ?? 1);
  document.getElementById('srDigestDayOfMonth').value = cfg.dayOfMonth || 1;
  document.getElementById('srDigestHour').value = (cfg.hour ?? 20);
  showShelfReconDigestFrequencyFields();

  const statusEl = document.getElementById('srDigestLastSentStatus');
  statusEl.textContent = cfg.lastSentPeriodKey
    ? `✅ Lần gửi gần nhất thuộc kỳ: ${cfg.lastSentPeriodKey}`
    : '⚠️ Chưa từng gửi báo cáo Đối Chiếu lần nào.';
}

async function saveShelfReconDigestSchedule(e) {
  e.preventDefault();
  const prevConfig = { ...(DB.shelfReconDigestSchedule || {}) };
  DB.shelfReconDigestSchedule = {
    ...(DB.shelfReconDigestSchedule || {}),
    frequency: document.getElementById('srDigestFrequency').value,
    hour: parseInt(document.getElementById('srDigestHour').value, 10) || 0,
    dayOfWeek: parseInt(document.getElementById('srDigestDayOfWeek').value, 10) || 0,
    dayOfMonth: Math.min(28, Math.max(1, parseInt(document.getElementById('srDigestDayOfMonth').value, 10) || 1))
  };
  const saved = await syncStorage('shelfReconDigestSchedule', { baseline: prevConfig });
  if (!saved) { DB.shelfReconDigestSchedule = prevConfig; return; }
  logSystemAction('CONFIG', 'UPDATE_SHELF_RECON_DIGEST_SCHEDULE', 'Cập nhật lịch gửi báo cáo Đối Chiếu.', 'SUCCESS', 'SHELF_RECON_DIGEST_SCHEDULE');
  alert('✅ Đã lưu Lịch Gửi thành công!');
}

// ---------- "👥 Người Nhận Tự Thêm" — admin xem/gỡ TOÀN HỆ THỐNG (11/2026) ----------
// Gộp CẢ 2 nguồn "tự thêm thêm" người nhận email Kiểm Soát Hàng Hóa (Đối Chiếu + Ngưỡng Tồn) — xem chú
// thích đầy đủ tại GET /recon-recipients-overview (routes/shelfStock.js). shelfReconOverviewRows giữ
// NGUYÊN mảng gốc server trả về (chưa lọc) — renderShelfReconRecipientsOverview() tự lọc lại theo bộ
// lọc hiện tại mỗi lần gọi, KHÔNG gọi lại API (đổi bộ lọc không cần round-trip mạng).
let shelfReconOverviewRows = [];
async function loadShelfReconRecipientsOverview() {
  const tbody = document.getElementById('reconOverviewTableBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" class="p-3 text-center text-gray-400 italic">Đang tải...</td></tr>';
  try {
    const res = await fetch('/api/shelf-stock/recon-recipients-overview');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    shelfReconOverviewRows = Array.isArray(body.rows) ? body.rows : [];
    const deptSelect = document.getElementById('reconOverviewDeptFilter');
    if (deptSelect) {
      const current = deptSelect.value;
      const depts = [...new Set(shelfReconOverviewRows.map(r => r.dept))].sort((a, b) => a.localeCompare(b, 'vi'));
      deptSelect.innerHTML = '<option value="">Tất cả siêu thị</option>' + depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      deptSelect.value = depts.includes(current) ? current : '';
    }
    renderShelfReconRecipientsOverview();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="p-3 text-center text-red-600 font-bold">⛔ Không tải được: ${escapeHtml(err.message)}</td></tr>`;
  }
}

const RECON_OVERVIEW_STATUS_BADGE = {
  OK: '<span class="badge-success">✓ Hợp Lệ</span>',
  INACTIVE: '<span class="badge-danger">⚠️ Tài Khoản Đã Khoá/Nghỉ Việc</span>',
  TRANSFERRED: '<span class="badge-warning">🔁 Đã Chuyển Siêu Thị Khác</span>',
  MISSING: '<span class="badge-neutral">❌ Tài Khoản Không Tồn Tại</span>'
};
function renderShelfReconRecipientsOverview() {
  const tbody = document.getElementById('reconOverviewTableBody');
  const statsEl = document.getElementById('reconOverviewStats');
  if (!tbody || !statsEl) return;

  const deptFilter = document.getElementById('reconOverviewDeptFilter')?.value || '';
  const sourceFilter = document.getElementById('reconOverviewSourceFilter')?.value || '';
  const search = (document.getElementById('reconOverviewSearch')?.value || '').trim().toLowerCase();
  const onlyAttention = !!document.getElementById('reconOverviewOnlyAttention')?.checked;

  const needsAttentionCount = shelfReconOverviewRows.filter(r => r.status !== 'OK').length;
  const deptsConfigured = new Set(shelfReconOverviewRows.map(r => r.dept)).size;
  const deptsTotal = (DB.depts || []).length;
  statsEl.innerHTML = `
    <div class="stat-card"><div class="stat-card-icon">👥</div><div class="stat-card-num">${shelfReconOverviewRows.length}</div><div class="stat-card-label">Tổng người đã tự thêm</div></div>
    <div class="stat-card"><div class="stat-card-icon">🏬</div><div class="stat-card-num">${deptsConfigured}/${deptsTotal}</div><div class="stat-card-label">Siêu thị có cấu hình</div></div>
    <div class="stat-card"><div class="stat-card-icon warning">⚠️</div><div class="stat-card-num warning">${needsAttentionCount}</div><div class="stat-card-label">Cần chú ý (khoá/chuyển/mất tài khoản)</div></div>
  `;

  const filtered = shelfReconOverviewRows.filter(r => {
    if (deptFilter && r.dept !== deptFilter) return false;
    if (sourceFilter && r.source !== sourceFilter) return false;
    if (onlyAttention && r.status === 'OK') return false;
    if (search && !(`${r.name} ${r.username}`.toLowerCase().includes(search))) return false;
    return true;
  });

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="p-3 text-center text-gray-400 italic">Không có ai khớp bộ lọc hiện tại.</td></tr>';
    return;
  }
  tbody.innerHTML = filtered.map(r => `
    <tr class="border-b ${r.status !== 'OK' ? 'bg-red-50' : ''}">
      <td class="p-2 font-semibold">${escapeHtml(r.dept)}</td>
      <td class="p-2">${escapeHtml(r.name)} <span class="text-gray-400">(${escapeHtml(r.username)})</span></td>
      <td class="p-2"><span class="badge-info">${escapeHtml(r.sourceLabel)}</span></td>
      <td class="p-2">${RECON_OVERVIEW_STATUS_BADGE[r.status] || escapeHtml(r.status)}${r.currentDept && r.status === 'TRANSFERRED' ? ` <span class="text-gray-500">(nay: ${escapeHtml(r.currentDept)})</span>` : ''}</td>
      <td class="p-2 text-right"><button type="button" class="btn-destructive-outline" data-op="removeShelfReconOverviewRecipient" data-arg0="${cspArgLiteral(r.source)}" data-arg1="${cspArgLiteral(r.dept)}" data-arg2="${cspArgLiteral(r.username)}" data-arg3="${r.thresholdId != null ? r.thresholdId : "''"}">🗑️ Gỡ</button></td>
    </tr>
  `).join('');
}

async function removeShelfReconOverviewRecipient(source, dept, username, thresholdId) {
  if (!confirm(`Gỡ "${username}" khỏi danh sách nhận email này?`)) return;
  try {
    const res = await fetch('/api/shelf-stock/recon-recipients-overview', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, dept, username, thresholdId: thresholdId || null })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    loadShelfReconRecipientsOverview();
  } catch (err) {
    alert(`⛔ Lỗi gỡ người nhận: ${err.message}`);
  }
}

// ---------- Cấu Hình API — đồng bộ Đơn Hàng (Vận Hành) ra dsmart16 (jobs/operationOrderApiSync.js) ----------
// DB.operationOrderApiConfig đã có sẵn từ GET /api/data (server tự strip headerValueEnc, xem
// sanitizeOperationOrderApiConfig() ở routes/data.js) — cùng khuôn write-only như Cấu Hình Email
// (loadEmailConfigToForm()/saveEmailConfig() ở core.js).
function loadOperationOrderApiConfigToForm() {
  const cfg = DB.operationOrderApiConfig || {};
  document.getElementById('opApiEnabled').value = cfg.enabled === true ? 'true' : 'false';
  document.getElementById('opApiBaseUrl').value = cfg.baseUrl || '';
  document.getElementById('opApiSyncIntervalMinutes').value = cfg.syncIntervalMinutes || 60;
  document.getElementById('opApiHeaderName').value = cfg.headerName || '';
  document.getElementById('opApiHeaderValuePlain').value = '';
  document.getElementById('opApiMatchingKey').value = cfg.matchingKey || 'poNumber';

  const statusEl = document.getElementById('opApiHeaderStatus');
  statusEl.textContent = cfg.hasHeaderValue
    ? '✅ Đã cấu hình giá trị header xác thực (ẩn vì lý do bảo mật — để trống ô khi Sửa = giữ nguyên).'
    : '⚠️ Chưa cấu hình giá trị header xác thực.';

  const lastSyncEl = document.getElementById('opApiLastSyncStatus');
  if (!cfg.lastSyncAt) {
    lastSyncEl.textContent = 'Chưa từng chạy đồng bộ lần nào.';
  } else {
    const statusLabel = cfg.lastSyncStatus === 'SUCCESS' ? '✅' : cfg.lastSyncStatus === 'PARTIAL' ? '⚠️' : '⛔';
    lastSyncEl.textContent = `${statusLabel} Lần đồng bộ gần nhất: ${new Date(cfg.lastSyncAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} — ${cfg.lastSyncMessage || ''}`;
  }
}

// LỖI ĐÃ VÁ (đợt rà soát "rà soát tất cả các cấu hình trong admin...đảm bảo lưu được vào hệ thống"):
// trước đây KHÔNG await syncStorage()/không rollback + luôn alert "Đã lưu thành công" NGAY cả khi lưu
// thất bại (409/mất mạng) — F5 sau đó mới lộ ra cấu hình chưa hề lưu.
async function saveOperationOrderApiConfig(e) {
  e.preventDefault();
  const prevConfig = { ...(DB.operationOrderApiConfig || {}) };
  const matchingKey = document.getElementById('opApiMatchingKey').value.trim() || 'poNumber';
  const headerValuePlain = document.getElementById('opApiHeaderValuePlain').value;
  DB.operationOrderApiConfig = {
    ...(DB.operationOrderApiConfig || {}),
    enabled: document.getElementById('opApiEnabled').value === 'true',
    baseUrl: document.getElementById('opApiBaseUrl').value.trim(),
    syncIntervalMinutes: parseInt(document.getElementById('opApiSyncIntervalMinutes').value, 10) || 60,
    headerName: document.getElementById('opApiHeaderName').value.trim(),
    // "headerValuePlain" là field TẠM, chỉ để server đọc 1 lần rồi mã hoá lại thành "headerValueEnc" —
    // không phải bản ghi lưu thật (xem prepareOperationOrderApiConfigForSave() ở routes/data.js). Để
    // trống ô này = giữ nguyên giá trị đã lưu, khớp đúng quy ước "write-only" như mật khẩu SMTP.
    headerValuePlain,
    matchingKey
  };
  const saved = await syncStorage('operationOrderApiConfig', { baseline: prevConfig });
  if (!saved) { DB.operationOrderApiConfig = prevConfig; return; }
  // LỖI ĐÃ VÁ (11/2026, cùng lớp lỗi với saveInventoryApiConfig() ở trên — xem chú thích đầy đủ tại đó):
  // DB.operationOrderApiConfig sau khi lưu đang giữ "headerValuePlain" thô (không phải "hasHeaderValue"
  // server tính riêng) — tự vá lại rồi render lại form ngay, không cần F5 mới thấy đúng trạng thái.
  delete DB.operationOrderApiConfig.headerValuePlain;
  DB.operationOrderApiConfig.hasHeaderValue = !!headerValuePlain || !!prevConfig.hasHeaderValue;
  loadOperationOrderApiConfigToForm();

  // Round-trip verification (11/2026, cùng lớp lỗi với saveInventoryApiConfig() ở trên — xem chú thích
  // đầy đủ tại đó): syncStorage() trả `true` chỉ chứng minh HTTP 200, không tự nó chứng minh dữ liệu đã
  // THỰC SỰ nằm trong CSDL. Đọc lại thật từ server trước khi báo thành công.
  const justSaved = { enabled: DB.operationOrderApiConfig.enabled, baseUrl: DB.operationOrderApiConfig.baseUrl, hasHeaderValue: DB.operationOrderApiConfig.hasHeaderValue };
  let verified = false;
  try {
    const res = await fetch('/api/data/operationOrderApiConfig');
    if (res.ok) {
      const fresh = await res.json().catch(() => null);
      verified = !!fresh && fresh.enabled === justSaved.enabled && fresh.baseUrl === justSaved.baseUrl && fresh.hasHeaderValue === justSaved.hasHeaderValue;
    }
  } catch (err) {
    console.error('Không đọc lại được operationOrderApiConfig để xác nhận:', err);
  }
  if (!verified) {
    alert('⛔ CẢNH BÁO: Server báo đã lưu Cấu Hình API Đơn Hàng nhưng đọc lại KHÔNG khớp giá trị vừa nhập — dữ liệu có thể KHÔNG được lưu thật trên máy chủ. Vui lòng tải lại trang và kiểm tra lại, báo ngay cho IT/Claude nếu lặp lại (kèm ảnh chụp F12 > Network > request "operationOrderApiConfig" nếu có thể).');
    return;
  }
  logSystemAction('CONFIG', 'UPDATE_OPERATION_ORDER_API_CONFIG', 'Cập nhật cấu hình đồng bộ Đơn Hàng ra dsmart16.', 'SUCCESS', 'OPERATION_ORDER_API_CONFIG');
  alert('✅ Đã lưu Cấu Hình API Đơn Hàng thành công! (đã xác nhận lại từ máy chủ)');
}

async function syncOperationOrdersNow() {
  const btn = document.getElementById('opApiSyncNowBtn');
  const statusEl = document.getElementById('opApiLastSyncStatus');
  btn.disabled = true;
  statusEl.textContent = '⏳ Đang đồng bộ...';
  try {
    const res = await fetch('/api/operation/sync-dsmart16', { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) {
      statusEl.textContent = `✅ ${body.message || 'Đã đồng bộ xong.'}`;
    } else {
      statusEl.textContent = `⛔ ${body.error || body.message || 'Đồng bộ thất bại'}`;
    }
  } catch (err) {
    statusEl.textContent = '⛔ Không thể kết nối tới máy chủ để đồng bộ: ' + err.message;
  } finally {
    btn.disabled = false;
  }
}

// ---------- Cấu Hình API Tồn Kho — Đối Chiếu Kệ & Tồn Kho (BRGMART, jobs/inventorySync.js) ----------
// DB.inventoryApiConfig đã có sẵn từ GET /api/data (server tự strip apiKeyEnc, xem
// sanitizeInventoryApiConfig() ở routes/data.js) — cùng khuôn write-only như Cấu Hình API (dsmart16) ở
// trên. 11/2026, theo yêu cầu người dùng: trước đây tính năng này CHỈ cấu hình được qua .env.
function loadInventoryApiConfigToForm() {
  const cfg = DB.inventoryApiConfig || {};
  document.getElementById('invApiEnabled').value = cfg.enabled === true ? 'true' : 'false';
  document.getElementById('invApiBaseUrl').value = cfg.baseUrl || '';
  document.getElementById('invApiSyncIntervalMinutes').value = cfg.syncIntervalMinutes || 20;
  document.getElementById('invApiKeyPlain').value = '';

  const keyStatusEl = document.getElementById('invApiKeyStatus');
  keyStatusEl.textContent = cfg.hasApiKey
    ? '✅ Đã cấu hình API Key (ẩn vì lý do bảo mật — để trống ô khi Sửa = giữ nguyên).'
    : '⚠️ Chưa cấu hình API Key.';

  const lastSyncEl = document.getElementById('invApiLastSyncStatus');
  if (!cfg.lastSyncAt) {
    lastSyncEl.textContent = 'Chưa từng chạy đồng bộ lần nào (qua cấu hình này).';
  } else {
    const statusLabel = cfg.lastSyncStatus === 'SUCCESS' ? '✅' : '⛔';
    lastSyncEl.textContent = `${statusLabel} Lần đồng bộ gần nhất: ${new Date(cfg.lastSyncAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} — ${cfg.lastSyncMessage || ''}`;
  }
}

async function saveInventoryApiConfig(e) {
  e.preventDefault();
  const prevConfig = { ...(DB.inventoryApiConfig || {}) };
  const apiKeyPlain = document.getElementById('invApiKeyPlain').value;
  DB.inventoryApiConfig = {
    ...(DB.inventoryApiConfig || {}),
    enabled: document.getElementById('invApiEnabled').value === 'true',
    baseUrl: document.getElementById('invApiBaseUrl').value.trim(),
    syncIntervalMinutes: parseInt(document.getElementById('invApiSyncIntervalMinutes').value, 10) || 20,
    // "apiKeyPlain" là field TẠM, chỉ để server đọc 1 lần rồi mã hoá lại thành "apiKeyEnc" — không phải
    // bản ghi lưu thật (xem prepareInventoryApiConfigForSave() ở routes/data.js). Để trống ô này = giữ
    // nguyên giá trị đã lưu.
    apiKeyPlain
  };
  const saved = await syncStorage('inventoryApiConfig', { baseline: prevConfig });
  if (!saved) { DB.inventoryApiConfig = prevConfig; return; }
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "lưu rồi nhưng vẫn hiện Chưa cấu hình API Key, làm admin hiểu
  // sai"): syncStorageOnce() (core.js) sau khi lưu thành công GÁN LẠI DB[key] = payload VỪA GỬI LÊN (né
  // race với nhịp poll — xem chú thích đầy đủ tại đó) — payload đó có "apiKeyPlain" (chuỗi thô) chứ
  // KHÔNG có "hasApiKey" (field server CHỈ tính khi ĐỌC qua sanitizeInventoryApiConfig(), không nằm
  // trong payload gửi lên) — nếu không tự vá lại ở đây, badge trạng thái vẫn đọc cfg.hasApiKey ===
  // undefined -> luôn hiện SAI "Chưa cấu hình API Key" ngay sau khi lưu ĐÚNG, dù server đã lưu thành
  // công thật. Tự tính lại đúng "hasApiKey" (đã gõ key mới HOẶC đã có key từ trước giữ nguyên) + xoá
  // "apiKeyPlain" thô khỏi bộ nhớ trình duyệt (không cần giữ lại sau khi đã lưu xong), rồi render lại
  // form ngay — không cần F5 trang mới thấy đúng trạng thái.
  delete DB.inventoryApiConfig.apiKeyPlain;
  DB.inventoryApiConfig.hasApiKey = !!apiKeyPlain || !!prevConfig.hasApiKey;
  loadInventoryApiConfigToForm();

  // LỖI ĐÃ VÁ (11/2026, người dùng báo kèm ảnh chụp "up code mới xong lại mất hết cấu hình" — nhiều lần
  // quay lại thấy "Tắt (rơi về .env nếu có)" + Base URL/API Key trống dù đã cấu hình trước đó): syncStorage()
  // trả `true` chỉ chứng minh server trả HTTP 200, KHÔNG tự nó chứng minh dữ liệu đã THỰC SỰ nằm trong
  // CSDL (nghi vấn "lưu thành công giả" — cùng lớp lỗi đã vá cho storeExternalCodes, xem
  // setStoreExternalCode() ở module-admin.js). Đọc lại THẬT từ server (GET /api/data/inventoryApiConfig,
  // bỏ qua mọi cache DB phía trình duyệt) ngay sau khi lưu để xác nhận enabled/baseUrl/hasApiKey đã đúng
  // khớp những gì vừa gửi lên — nếu KHÔNG khớp, báo lỗi RÕ RÀNG ngay lúc này thay vì để admin phát hiện
  // ra sau cả tuần khi đồng bộ im lặng không chạy/F5 mất cấu hình.
  const justSaved = { enabled: DB.inventoryApiConfig.enabled, baseUrl: DB.inventoryApiConfig.baseUrl, hasApiKey: DB.inventoryApiConfig.hasApiKey };
  let verified = false;
  try {
    const res = await fetch('/api/data/inventoryApiConfig');
    if (res.ok) {
      const fresh = await res.json().catch(() => null);
      verified = !!fresh && fresh.enabled === justSaved.enabled && fresh.baseUrl === justSaved.baseUrl && fresh.hasApiKey === justSaved.hasApiKey;
    }
  } catch (err) {
    console.error('Không đọc lại được inventoryApiConfig để xác nhận:', err);
  }
  if (!verified) {
    alert('⛔ CẢNH BÁO: Server báo đã lưu Cấu Hình API Tồn Kho nhưng đọc lại KHÔNG khớp giá trị vừa nhập — dữ liệu có thể KHÔNG được lưu thật trên máy chủ. Vui lòng tải lại trang và kiểm tra lại, báo ngay cho IT/Claude nếu lặp lại (kèm ảnh chụp F12 > Network > request "inventoryApiConfig" nếu có thể).');
    return;
  }
  logSystemAction('CONFIG', 'UPDATE_INVENTORY_API_CONFIG', 'Cập nhật cấu hình đồng bộ Tồn Kho Hệ Thống (BRGMART).', 'SUCCESS', 'INVENTORY_API_CONFIG');
  alert('✅ Đã lưu Cấu Hình API Tồn Kho thành công! (đã xác nhận lại từ máy chủ)');
}

async function syncInventoryNow() {
  const btn = document.getElementById('invApiSyncNowBtn');
  const statusEl = document.getElementById('invApiLastSyncStatus');
  btn.disabled = true;
  statusEl.textContent = '⏳ Đang đồng bộ...';
  try {
    const res = await fetch('/api/inventory/sync-now', { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) {
      statusEl.textContent = `✅ Đồng bộ thành công — ${body.rowCount ?? '—'} dòng, ${body.storeCount ?? '—'} siêu thị.`;
    } else if (res.ok && body.skipped) {
      statusEl.textContent = `⚠️ ${body.message || 'Chưa cấu hình, đồng bộ bị bỏ qua.'}`;
    } else {
      statusEl.textContent = `⛔ ${body.error || 'Đồng bộ thất bại'}`;
    }
  } catch (err) {
    statusEl.textContent = '⛔ Không thể kết nối tới máy chủ để đồng bộ: ' + err.message;
  } finally {
    btn.disabled = false;
  }
}

// ---------- API Xác Thực Ngoài (routes/externalAuthAdmin.js + routes/externalAuthVerify.js) ----------
// DB.externalApiKeys đã có sẵn từ GET /api/data (server tự strip keyHash + ẩn hoàn toàn với non-admin,
// xem sanitizeExternalApiKeys() ở routes/data.js) — chỉ 2 thao tác tạo/thu hồi mới cần gọi route riêng
// (server phải tự sinh key/hash, client không tự tạo được).
function renderExternalApiKeysTable() {
  const tbody = document.getElementById('extApiKeysTableBody');
  if (!tbody) return;
  const list = [...(DB.externalApiKeys || [])].sort((a, b) => (b.id || 0) - (a.id || 0));
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-3 text-center text-gray-400 italic">Chưa có API key nào</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(k => `
    <tr class="border-b hover:bg-gray-50">
      <td class="py-1.5 px-2 font-semibold">${escapeHtml(k.name)}</td>
      <td class="py-1.5 px-2 font-mono text-gray-500">${escapeHtml(k.keyPrefix)}…</td>
      <td class="py-1.5 px-2">${Array.isArray(k.allowedIps) && k.allowedIps.length
        ? `<span class="font-mono">${k.allowedIps.map(escapeHtml).join(', ')}</span>`
        : `<span class="text-gray-400 italic">Mọi IP</span>`}</td>
      <td class="py-1.5 px-2">${k.active === false
        ? `<span class="text-red-600 font-bold">Đã thu hồi</span>`
        : `<span class="text-green-700 font-bold">Đang hoạt động</span>`}</td>
      <td class="py-1.5 px-2">${escapeHtml(k.createdByName || k.createdBy || '')}</td>
      <td class="py-1.5 px-2">${k.createdAt ? new Date(k.createdAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : ''}</td>
      <td class="py-1.5 px-2">${k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '<span class="text-gray-400 italic">Chưa dùng</span>'}</td>
      <td class="py-1.5 px-2 space-x-1">${k.active === false ? `
        <button type="button" data-op="deleteExternalApiKeyAction" data-arg0="${k.id}" class="bg-gray-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-700">🗑️ Xóa</button>
      ` : `
        <button type="button" data-op="editExternalApiKeyAllowedIpsAction" data-arg0="${k.id}" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">Sửa IP</button>
        <button type="button" data-op="regenerateExternalApiKeyAction" data-arg0="${k.id}" class="bg-amber-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-amber-700">🔄 Tạo lại key</button>
        <button type="button" data-op="revokeExternalApiKeyAction" data-arg0="${k.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">Thu hồi</button>
      `}</td>
    </tr>
  `).join('');
}

// openExtApiKeyForm()/closeExtApiKeyForm(): CHỈ lo phần hiện/ẩn khung tạo API key (pattern "thu gọn
// form nhập", 10/2026) — không đụng logic tạo/thu hồi/tạo lại key. Form luôn ở trạng thái "tạo mới"
// (không có luồng Sửa populate lại field nào), nên không cần reset gì thêm khi mở/đóng.
function openExtApiKeyForm() {
  document.getElementById('extApiKeyFormWrap')?.classList.remove('hidden');
}
function closeExtApiKeyForm() {
  document.getElementById('extApiKeyFormWrap')?.classList.add('hidden');
}

async function createExternalApiKeyAction(e) {
  e.preventDefault();
  const nameInput = document.getElementById('extApiKeyName');
  const name = nameInput.value.trim();
  if (!name) return;
  const allowedIps = document.getElementById('extApiKeyAllowedIps').value;
  try {
    const res = await fetch('/api/admin/external-api-keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, allowedIps })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    const { apiKey, ...record } = body;
    DB.externalApiKeys = [...(DB.externalApiKeys || []), record];
    nameInput.value = '';
    document.getElementById('extApiKeyAllowedIps').value = '';
    renderExternalApiKeysTable();
    document.getElementById('extApiKeyRevealValue').textContent = apiKey;
    document.getElementById('extApiKeyRevealBox').classList.remove('hidden');
    // Thu gọn lại khung tạo key sau khi tạo xong (pattern "thu gọn form nhập", 10/2026) — hộp hiện key
    // #extApiKeyRevealBox nằm NGOÀI #extApiKeyFormWrap (không bị ẩn theo) nên vẫn hiện đầy đủ bên dưới.
    closeExtApiKeyForm();
    // KHÔNG gọi logSystemAction() ở đây — server (routes/externalAuthAdmin.js) đã tự ghi Nhật ký hệ
    // thống trực tiếp (đảm bảo có log dù client mất mạng ngay sau response), gọi thêm ở đây sẽ trùng lặp.
  } catch (err) {
    alert(`⛔ Lỗi tạo API key: ${err.message}`);
  }
}

async function editExternalApiKeyAllowedIpsAction(id) {
  const current = (DB.externalApiKeys || []).find(k => k.id === id);
  if (!current) return;
  const raw = prompt(
    'Danh sách IP/dải CIDR được phép dùng key này (mỗi dòng hoặc phân tách bằng dấu phẩy, để trống = cho phép MỌI IP):',
    (current.allowedIps || []).join('\n')
  );
  if (raw === null) return; // bấm Hủy
  try {
    const res = await fetch(`/api/admin/external-api-keys/${id}/allowed-ips`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowedIps: raw })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    DB.externalApiKeys = (DB.externalApiKeys || []).map(k => k.id === id ? { ...k, allowedIps: body.allowedIps } : k);
    renderExternalApiKeysTable();
  } catch (err) {
    alert(`⛔ Lỗi cập nhật IP cho phép: ${err.message}`);
  }
}

// CSP: nút "Tôi đã lưu lại, đóng hộp này" trước đây gọi thẳng document.getElementById(...) trong
// onclick — không phải lệnh gọi hàm đơn nên converter data-op không nhận diện được, tách ra hàm riêng.
function closeExtApiKeyRevealBox() {
  document.getElementById('extApiKeyRevealBox').classList.add('hidden');
}

async function copyExternalApiKeyReveal() {
  const value = document.getElementById('extApiKeyRevealValue').textContent;
  try {
    await navigator.clipboard.writeText(value);
    alert('✅ Đã sao chép API key vào bộ nhớ tạm.');
  } catch (err) {
    alert('⛔ Không tự sao chép được — vui lòng bôi đen và sao chép thủ công.');
  }
}

async function revokeExternalApiKeyAction(id) {
  // CSP: đổi chữ ký từ (id, name) sang chỉ nhận id — tự tra tên từ DB.externalApiKeys thay vì nhận qua
  // tham số, vì tên key là chuỗi tự do (có thể chứa dấu nháy đơn/kép) không escape an toàn được cho
  // data-arg khi truyền nguyên văn qua thuộc tính HTML (khác các data-argN khác trong hệ thống chỉ chứa
  // id/key dạng enum/số).
  const target = (DB.externalApiKeys || []).find(k => k.id === id);
  const name = target ? target.name : '';
  if (!confirm(`Thu hồi API key "${name}"? Ứng dụng đang dùng key này sẽ KHÔNG thể gọi xác thực được nữa (không thể hoàn tác, phải tạo key mới nếu cần dùng lại).`)) return;
  try {
    const res = await fetch(`/api/admin/external-api-keys/${id}/revoke`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    DB.externalApiKeys = (DB.externalApiKeys || []).map(k => k.id === id ? { ...k, active: false } : k);
    renderExternalApiKeysTable();
    // Cùng lý do ở createExternalApiKeyAction() — server đã tự ghi log, không gọi logSystemAction() ở đây.
  } catch (err) {
    alert(`⛔ Lỗi thu hồi API key: ${err.message}`);
  }
}

// BUG THẬT đã sửa (rà soát theo yêu cầu người dùng "cho phép hành động Xóa, copy key, Tạo lại key bên
// cạnh Thu hồi và sửa IP"): trước đây chỉ có Sửa IP/Thu hồi — không có cách nào xoay vòng (rotate) bí
// mật của 1 key đang dùng mà KHÔNG mất lịch sử/phải cấu hình lại IP cho phép từ đầu (chỉ có thể Thu hồi
// rồi Tạo Key mới, mất hẳn cấu hình IP + phải cập nhật id/tên bên ứng dụng ngoài). "Tạo lại key" giữ
// nguyên id/tên/allowedIps, chỉ thay giá trị bí mật — mở lại hộp hiện key (dùng CHUNG #extApiKeyRevealBox/
// copyExternalApiKeyReveal() với lúc Tạo Key, nên đã có sẵn nút "📋 Sao chép" — đúng ý "copy key").
async function regenerateExternalApiKeyAction(id) {
  const target = (DB.externalApiKeys || []).find(k => k.id === id);
  const name = target ? target.name : '';
  if (!confirm(`Tạo lại key cho "${name}"? Key HIỆN TẠI sẽ ngừng hoạt động NGAY LẬP TỨC — ứng dụng ngoài đang dùng key cũ phải được cập nhật sang key mới thì mới gọi được tiếp (không thể hoàn tác, tên/IP cho phép vẫn giữ nguyên).`)) return;
  try {
    const res = await fetch(`/api/admin/external-api-keys/${id}/regenerate`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    const { apiKey, ...record } = body;
    DB.externalApiKeys = (DB.externalApiKeys || []).map(k => k.id === id ? record : k);
    renderExternalApiKeysTable();
    document.getElementById('extApiKeyRevealValue').textContent = apiKey;
    document.getElementById('extApiKeyRevealBox').classList.remove('hidden');
    // Cùng lý do ở createExternalApiKeyAction() — server đã tự ghi log, không gọi logSystemAction() ở đây.
  } catch (err) {
    alert(`⛔ Lỗi tạo lại API key: ${err.message}`);
  }
}

// "Xóa" CHỈ áp dụng cho key ĐÃ thu hồi (server tự chặn 409 nếu còn active — xem
// routes/externalAuthAdmin.js) — dọn dẹp bảng khỏi các entry "Đã thu hồi" cũ tồn đọng lâu ngày, buộc đi
// qua bước Thu hồi (đã có xác nhận + dừng hoạt động ngay) trước, tránh bấm nhầm xoá luôn key đang dùng.
async function deleteExternalApiKeyAction(id) {
  const target = (DB.externalApiKeys || []).find(k => k.id === id);
  const name = target ? target.name : '';
  if (!confirm(`Xoá vĩnh viễn API key đã thu hồi "${name}" khỏi danh sách? Chỉ xoá bản ghi hiển thị (nhật ký hệ thống vẫn còn) — không thể hoàn tác.`)) return;
  try {
    const res = await fetch(`/api/admin/external-api-keys/${id}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    DB.externalApiKeys = (DB.externalApiKeys || []).filter(k => k.id !== id);
    renderExternalApiKeysTable();
  } catch (err) {
    alert(`⛔ Lỗi xoá API key: ${err.message}`);
  }
}

// ---------- Chứng Chỉ TLS/HTTPS (routes/adminTlsCert.js) ----------
// KHÔNG đi qua DB.* (dữ liệu GET /api/data chung) — private key TLS không được lưu trong AppData/SQL,
// chỉ nằm ở 3 file cố định server/certs/ (xem lib/tlsCertManager.js) — màn này tự gọi route riêng để
// đọc trạng thái/metadata (KHÔNG BAO GIỜ có nội dung private key trong bất kỳ response nào).
async function loadTlsCertStatus() {
  const box = document.getElementById('tlsCertCurrentStatusBox');
  if (!box) return;
  box.innerHTML = '<span class="text-gray-400 italic">Đang tải trạng thái...</span>';
  try {
    const res = await fetch('/api/admin/tls-cert/status');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    renderTlsCertStatus(body);
  } catch (err) {
    box.innerHTML = `<span class="text-red-600 font-bold">⛔ Không tải được trạng thái: ${escapeHtml(err.message)}</span>`;
  }
}

function renderTlsCertStatus(status) {
  const box = document.getElementById('tlsCertCurrentStatusBox');
  if (!box) return;
  const parts = [];
  if (!status.hasCertOnDisk) {
    parts.push('<p class="text-gray-500 italic">Chưa tải chứng chỉ TLS nào lên hệ thống — server đang chạy thuần HTTP.</p>');
  } else {
    const meta = status.certMetadata || {};
    if (meta.error) {
      parts.push(`<p class="text-red-600 font-bold">⛔ ${escapeHtml(meta.error)}</p>`);
    } else {
      parts.push(`<p><b>Subject:</b> ${escapeHtml(meta.subject || '?')}</p>`);
      parts.push(`<p><b>Issuer:</b> ${escapeHtml(meta.issuer || '?')}</p>`);
      parts.push(`<p><b>Hiệu lực:</b> ${meta.validFrom ? new Date(meta.validFrom).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '?'} → ${meta.validTo ? new Date(meta.validTo).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '?'}</p>`);
      parts.push(`<p><b>CA Chain:</b> ${meta.hasCaChain ? 'Có' : '<span class="text-gray-400 italic">Không</span>'}</p>`);
    }
  }
  if (status.httpsListener && status.httpsListener.active) {
    parts.push(`<p class="text-green-700 font-bold mt-1">✅ HTTPS ĐANG CHẠY THẬT tại cổng ${status.httpsListener.port} (từ lúc khởi động gần nhất: ${status.httpsListener.startedAt ? new Date(status.httpsListener.startedAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '?'}).</p>`);
  } else if (status.hasCertOnDisk) {
    parts.push(`<p class="text-amber-700 font-bold mt-1">⚠️ Đã có chứng chỉ trên đĩa nhưng HTTPS CHƯA chạy — ${status.httpsPortConfigured ? `cần restart (pm2 restart) để áp dụng` : `cần đặt HTTPS_PORT trong .env rồi restart`}.</p>`);
  } else {
    parts.push(`<p class="text-gray-500 italic mt-1">HTTPS_PORT hiện ${status.httpsPortConfigured ? `đã đặt = ${status.httpsPortConfigured}` : 'chưa được đặt trong .env'}.</p>`);
  }
  box.innerHTML = parts.join('');
}

async function uploadTlsCertAction(e) {
  e.preventDefault();
  const keyFile = document.getElementById('tlsCertPrivateKeyFile').files[0];
  const certFile = document.getElementById('tlsCertCertificateFile').files[0];
  const caFile = document.getElementById('tlsCertCaChainFile').files[0];
  const resultBox = document.getElementById('tlsCertUploadResultBox');
  if (!keyFile || !certFile) {
    alert('Vui lòng chọn đủ Private Key và Certificate');
    return;
  }
  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-gray-50';
  resultBox.classList.remove('hidden');
  resultBox.textContent = 'Đang kiểm tra & tải chứng chỉ...';
  try {
    const formData = new FormData();
    formData.append('privateKey', keyFile);
    formData.append('certificate', certFile);
    if (caFile) formData.append('caChain', caFile);
    const res = await fetch('/api/admin/tls-cert', { method: 'POST', body: formData });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-green-50 text-green-800 border-green-300';
    resultBox.textContent = `✅ ${body.message}`;
    e.target.reset();
    renderTlsCertStatus({ hasCertOnDisk: true, certMetadata: body.certMetadata, httpsListener: body.httpsListener, httpsPortConfigured: null });
    loadTlsCertStatus(); // nạp lại đầy đủ (kèm httpsPortConfigured) từ server, tránh hiển thị thiếu.
  } catch (err) {
    resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-red-50 text-red-700 border-red-300';
    resultBox.textContent = `⛔ ${err.message}`;
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function deleteTlsCertAction() {
  if (!confirm('Xoá chứng chỉ TLS đang lưu trên server? Thao tác này KHÔNG xoá ngay — HTTPS (nếu đang chạy) vẫn tiếp tục chạy với chứng chỉ cũ cho tới khi restart (pm2 restart), lúc đó server sẽ quay lại chạy thuần HTTP.')) return;
  try {
    const res = await fetch('/api/admin/tls-cert', { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    alert(`✅ ${body.message}`);
    loadTlsCertStatus();
  } catch (err) {
    alert(`⛔ Lỗi xoá chứng chỉ TLS: ${err.message}`);
  }
}

// ---------- Chứng Chỉ Tin Cậy (CA Ngoài) — routes/adminTrustedCa.js ----------
// Dùng khi server GỌI RA hệ thống khác qua HTTPS mà hệ thống đó dùng chứng chỉ do CA nội bộ công ty
// cấp — KHÁC HẲN tab Chứng Chỉ TLS/HTTPS ở trên (server tự phục vụ HTTPS, hướng VÀO).
async function loadTrustedCaList() {
  const statusBox = document.getElementById('trustedCaEnvStatusBox');
  const tbody = document.getElementById('trustedCaTableBody');
  if (statusBox) statusBox.innerHTML = '<span class="text-gray-400 italic">Đang tải...</span>';
  try {
    const res = await fetch('/api/admin/trusted-ca');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    renderTrustedCaEnvStatus(body.envConfig);
    renderTrustedCaTable(body.certificates || []);
  } catch (err) {
    if (statusBox) statusBox.innerHTML = `<span class="text-red-600 font-bold">⛔ Không tải được: ${escapeHtml(err.message)}</span>`;
  }
}

function renderTrustedCaEnvStatus(envConfig) {
  const box = document.getElementById('trustedCaEnvStatusBox');
  if (!box || !envConfig) return;
  if (envConfig.isConfiguredCorrectly) {
    box.innerHTML = `<p class="text-green-700 font-bold">✅ Tiến trình này ĐÃ cấu hình đúng NODE_EXTRA_CA_CERTS → ${escapeHtml(envConfig.bundlePath)}.</p>`;
  } else {
    box.innerHTML = `
      <p class="text-amber-700 font-bold">⚠️ Tiến trình này CHƯA thấy biến môi trường NODE_EXTRA_CA_CERTS trỏ đúng tới ${escapeHtml(envConfig.bundlePath)} (hiện tại: ${envConfig.nodeExtraCaCertsCurrent ? escapeHtml(envConfig.nodeExtraCaCertsCurrent) : '(chưa đặt)'}).</p>
      <p class="text-gray-500 italic mt-1">Cần làm 1 LẦN: thêm dòng <code class="bg-gray-100 px-1 rounded border">NODE_EXTRA_CA_CERTS</code> vào khối <code class="bg-gray-100 px-1 rounded border">env</code> của <code class="bg-gray-100 px-1 rounded border">ecosystem.config.js</code> (đã có sẵn comment hướng dẫn trong file) rồi <code class="bg-gray-100 px-1 rounded border">pm2 restart</code> — xem Hướng Dẫn Triển Khai.</p>`;
  }
}

function renderTrustedCaTable(list) {
  const tbody = document.getElementById('trustedCaTableBody');
  if (!tbody) return;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-3 text-center text-gray-400 italic">Chưa có chứng chỉ CA tin cậy nào được thêm</td></tr>`;
    return;
  }
  tbody.innerHTML = [...list].sort((a, b) => (b.id || 0) - (a.id || 0)).map(c => `
    <tr class="border-b hover:bg-gray-50">
      <td class="py-1.5 px-2 font-semibold">${escapeHtml(c.name)}</td>
      <td class="py-1.5 px-2 font-mono text-gray-500">${escapeHtml(c.subject)}</td>
      <td class="py-1.5 px-2 font-mono text-gray-500">${escapeHtml(c.issuer)}</td>
      <td class="py-1.5 px-2">${c.validTo ? new Date(c.validTo).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}</td>
      <td class="py-1.5 px-2">${escapeHtml(c.addedByName || c.addedBy || '')}</td>
      <td class="py-1.5 px-2">${c.addedAt ? new Date(c.addedAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : ''}</td>
      <td class="py-1.5 px-2"><button type="button" data-op="deleteTrustedCaAction" data-arg0="${c.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-red-700">🗑️ Xoá</button></td>
    </tr>
  `).join('');
}

async function uploadTrustedCaAction(e) {
  e.preventDefault();
  const fileInput = document.getElementById('trustedCaFile');
  const file = fileInput.files[0];
  const name = document.getElementById('trustedCaName').value.trim();
  const resultBox = document.getElementById('trustedCaUploadResultBox');
  if (!file) { alert('Vui lòng chọn file chứng chỉ CA'); return; }
  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-gray-50';
  resultBox.classList.remove('hidden');
  resultBox.textContent = 'Đang kiểm tra & thêm chứng chỉ CA...';
  try {
    const formData = new FormData();
    formData.append('caCertFile', file);
    if (name) formData.append('name', name);
    const res = await fetch('/api/admin/trusted-ca', { method: 'POST', body: formData });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-green-50 text-green-800 border-green-300';
    resultBox.textContent = `✅ ${body.message}`;
    e.target.reset();
    loadTrustedCaList();
  } catch (err) {
    resultBox.className = 'text-[11px] font-semibold rounded px-2 py-1.5 border bg-red-50 text-red-700 border-red-300';
    resultBox.textContent = `⛔ ${err.message}`;
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function deleteTrustedCaAction(id) {
  if (!confirm('Xoá chứng chỉ CA tin cậy này? Cần restart (pm2 restart) để áp dụng cho TẤT CẢ tiến trình.')) return;
  try {
    const res = await fetch(`/api/admin/trusted-ca/${id}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
    loadTrustedCaList();
  } catch (err) {
    alert(`⛔ Lỗi xoá chứng chỉ CA: ${err.message}`);
  }
}

// Badge màu/nhãn dùng chung cho CẢ "🔍 Audit Người Dùng" lẫn "🔍 Audit Hệ Thống" — 3 mức (khác "🔍 Audit
// Quy Trình" ở module-workflow.js chỉ có 2 mức CRITICAL/WARNING) vì 2 audit mới thêm mức INFO (rà soát
// chủ động, không phải lỗ hổng — VD danh sách tài khoản admin/quyền duyệt dư thừa).
const AUDIT_SEVERITY_STYLE = {
  CRITICAL: { border: 'border-rose-600', bg: 'bg-rose-50', badgeBg: 'bg-rose-600', label: 'NGHIÊM TRỌNG' },
  WARNING: { border: 'border-amber-500', bg: 'bg-amber-50', badgeBg: 'bg-amber-500', label: 'CẢNH BÁO' },
  INFO: { border: 'border-sky-400', bg: 'bg-sky-50', badgeBg: 'bg-sky-500', label: 'THÔNG TIN' }
};
function sortFindingsBySeverity(findings) {
  const order = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  return [...findings].sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
}

// ===== "🔍 Audit Người Dùng" (11/2026) ===== Gọi route RIÊNG /api/admin/user-audit* (routes/userAudit.js)
// — CÙNG khuôn "🔍 Audit Quy Trình" (module-workflow.js) nhưng findings có field username/name thay vì
// scopeLabel/stepName. Gọi khi vào sub-tab AUDITUSER (setAdminSubTab()) — CHỈ đọc cache tóm tắt + cấu
// hình (rẻ); quét THẬT chỉ xảy ra khi admin bấm "🔄 Quét Ngay" (runUserAuditScan()).
async function renderUserAuditPanel() {
  const panelEl = document.getElementById('adminSubAuditUser');
  const lastScanEl = document.getElementById('userAuditLastScan');
  const toggleEl = document.getElementById('userAuditAutoScanToggle');
  const dormantEl = document.getElementById('userAuditDormantDays');
  if (!panelEl) return;
  try {
    const [summaryRes, cfgRes] = await Promise.all([
      fetch('/api/admin/user-audit/summary'),
      fetch('/api/admin/user-audit/config')
    ]);
    if (summaryRes.status === 403) { panelEl.classList.add('hidden'); return; }
    if (summaryRes.ok) {
      const summary = await summaryRes.json();
      renderUserAuditSummary(summary);
      if (lastScanEl) {
        lastScanEl.innerText = summary.at
          ? `Lần quét gần nhất: ${new Date(summary.at).toLocaleString('vi-VN')} (tự động hằng ngày)`
          : 'Chưa quét lần nào — bấm "🔄 Quét Ngay" để bắt đầu.';
      }
    }
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      if (toggleEl) toggleEl.checked = cfg.autoScanEmailEnabled !== false;
      if (dormantEl) dormantEl.value = cfg.dormantDaysThreshold || 90;
    }
  } catch (err) {
    console.error('renderUserAuditPanel() lỗi:', err);
  }
}

function renderUserAuditSummary(summary) {
  const row = document.getElementById('userAuditSummaryRow');
  if (!row) return;
  row.classList.toggle('hidden', !summary.at);
  const totalEl = document.getElementById('userAuditTotalCount');
  const critEl = document.getElementById('userAuditCriticalCount');
  const warnEl = document.getElementById('userAuditWarningCount');
  if (totalEl) totalEl.innerText = summary.total || 0;
  if (critEl) critEl.innerText = summary.critical || 0;
  if (warnEl) warnEl.innerText = summary.warning || 0;
}

function renderUserAuditFindingsList(findings) {
  const listEl = document.getElementById('userAuditFindingsList');
  if (!listEl) return;
  if (!findings.length) {
    listEl.innerHTML = '<p class="text-xs text-emerald-700 font-semibold">✅ Không phát hiện nào.</p>';
    return;
  }
  listEl.innerHTML = sortFindingsBySeverity(findings).map(f => {
    const style = AUDIT_SEVERITY_STYLE[f.severity] || AUDIT_SEVERITY_STYLE.INFO;
    return `
    <div class="border-l-4 ${style.border} ${style.bg} rounded p-2">
      <div class="flex items-start justify-between gap-2">
        <div class="text-xs font-bold">${escapeHtml(f.username)} ${f.name && f.name !== f.username ? `<span class="font-normal text-gray-500">(${escapeHtml(f.name)})</span>` : ''}</div>
        <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded shrink-0 ${style.badgeBg} text-white">${style.label}</span>
      </div>
      <div class="text-[11px] text-gray-600 mt-0.5">${escapeHtml(f.reason)}</div>
    </div>`;
  }).join('');
}

async function runUserAuditScan() {
  const btn = document.querySelector('[data-op="runUserAuditScan"]');
  const lastScanEl = document.getElementById('userAuditLastScan');
  if (btn) { btn.disabled = true; btn.innerText = '⏳ Đang quét...'; }
  try {
    const res = await fetch('/api/admin/user-audit');
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Lỗi máy chủ (${res.status})`);
    }
    const { at, findings } = await res.json();
    renderUserAuditSummary({
      at, total: findings.length,
      critical: findings.filter(f => f.severity === 'CRITICAL').length,
      warning: findings.filter(f => f.severity === 'WARNING').length
    });
    if (lastScanEl) lastScanEl.innerText = `Lần quét gần nhất: ${new Date(at).toLocaleString('vi-VN')} (vừa quét tay)`;
    renderUserAuditFindingsList(findings);
  } catch (err) {
    alert(`⛔ Quét Audit Người Dùng thất bại: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = '🔄 Quét Ngay'; }
  }
}

// toggleUserAuditAutoScan()/saveUserAuditDormantDays() — cùng đọc lại cấu hình hiện có TRƯỚC khi ghi đè
// (giữ nguyên field không có ô nhập ở UI này — ccEmails) để không vô tình xoá mất.
async function toggleUserAuditAutoScan() {
  const toggleEl = document.getElementById('userAuditAutoScanToggle');
  if (!toggleEl) return;
  const desired = toggleEl.checked;
  try {
    const cfgRes = await fetch('/api/admin/user-audit/config');
    const currentCfg = cfgRes.ok ? await cfgRes.json() : { ccEmails: [], dormantDaysThreshold: 90 };
    const res = await fetch('/api/admin/user-audit/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoScanEmailEnabled: desired, ccEmails: currentCfg.ccEmails || [], dormantDaysThreshold: currentCfg.dormantDaysThreshold || 90 })
    });
    if (!res.ok) throw new Error('Lưu cấu hình thất bại');
  } catch (err) {
    alert(`⛔ ${err.message}`);
    toggleEl.checked = !desired;
  }
}
async function saveUserAuditDormantDays() {
  const dormantEl = document.getElementById('userAuditDormantDays');
  if (!dormantEl) return;
  const desired = Number(dormantEl.value);
  try {
    const cfgRes = await fetch('/api/admin/user-audit/config');
    const currentCfg = cfgRes.ok ? await cfgRes.json() : { autoScanEmailEnabled: true, ccEmails: [] };
    const res = await fetch('/api/admin/user-audit/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoScanEmailEnabled: currentCfg.autoScanEmailEnabled !== false, ccEmails: currentCfg.ccEmails || [], dormantDaysThreshold: desired })
    });
    if (!res.ok) throw new Error('Lưu cấu hình thất bại');
  } catch (err) {
    alert(`⛔ ${err.message}`);
  }
}

// ===== "🔍 Audit Hệ Thống" (11/2026) ===== Gọi route RIÊNG /api/admin/system-audit* (routes/systemAudit.js)
// — CÙNG khuôn Audit Người Dùng ở trên, findings có field scopeLabel/reason (không có username — không
// phải phát hiện gắn với 1 tài khoản cụ thể).
async function renderSystemAuditPanel() {
  const panelEl = document.getElementById('adminSubAuditSystem');
  const lastScanEl = document.getElementById('systemAuditLastScan');
  const toggleEl = document.getElementById('systemAuditAutoScanToggle');
  if (!panelEl) return;
  try {
    const [summaryRes, cfgRes] = await Promise.all([
      fetch('/api/admin/system-audit/summary'),
      fetch('/api/admin/system-audit/config')
    ]);
    if (summaryRes.status === 403) { panelEl.classList.add('hidden'); return; }
    if (summaryRes.ok) {
      const summary = await summaryRes.json();
      renderSystemAuditSummary(summary);
      if (lastScanEl) {
        lastScanEl.innerText = summary.at
          ? `Lần quét gần nhất: ${new Date(summary.at).toLocaleString('vi-VN')} (tự động hằng ngày)`
          : 'Chưa quét lần nào — bấm "🔄 Quét Ngay" để bắt đầu.';
      }
    }
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      if (toggleEl) toggleEl.checked = cfg.autoScanEmailEnabled !== false;
    }
  } catch (err) {
    console.error('renderSystemAuditPanel() lỗi:', err);
  }
}

function renderSystemAuditSummary(summary) {
  const row = document.getElementById('systemAuditSummaryRow');
  if (!row) return;
  row.classList.toggle('hidden', !summary.at);
  const totalEl = document.getElementById('systemAuditTotalCount');
  const critEl = document.getElementById('systemAuditCriticalCount');
  const warnEl = document.getElementById('systemAuditWarningCount');
  if (totalEl) totalEl.innerText = summary.total || 0;
  if (critEl) critEl.innerText = summary.critical || 0;
  if (warnEl) warnEl.innerText = summary.warning || 0;
}

function renderSystemAuditFindingsList(findings) {
  const listEl = document.getElementById('systemAuditFindingsList');
  if (!listEl) return;
  if (!findings.length) {
    listEl.innerHTML = '<p class="text-xs text-emerald-700 font-semibold">✅ Không phát hiện nào.</p>';
    return;
  }
  listEl.innerHTML = sortFindingsBySeverity(findings).map(f => {
    const style = AUDIT_SEVERITY_STYLE[f.severity] || AUDIT_SEVERITY_STYLE.INFO;
    return `
    <div class="border-l-4 ${style.border} ${style.bg} rounded p-2">
      <div class="flex items-start justify-between gap-2">
        <div class="text-xs font-bold">${escapeHtml(f.scopeLabel)}</div>
        <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded shrink-0 ${style.badgeBg} text-white">${style.label}</span>
      </div>
      <div class="text-[11px] text-gray-600 mt-0.5">${escapeHtml(f.reason)}</div>
    </div>`;
  }).join('');
}

async function runSystemAuditScan() {
  const btn = document.querySelector('[data-op="runSystemAuditScan"]');
  const lastScanEl = document.getElementById('systemAuditLastScan');
  if (btn) { btn.disabled = true; btn.innerText = '⏳ Đang quét...'; }
  try {
    const res = await fetch('/api/admin/system-audit');
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Lỗi máy chủ (${res.status})`);
    }
    const { at, findings } = await res.json();
    renderSystemAuditSummary({
      at, total: findings.length,
      critical: findings.filter(f => f.severity === 'CRITICAL').length,
      warning: findings.filter(f => f.severity === 'WARNING').length
    });
    if (lastScanEl) lastScanEl.innerText = `Lần quét gần nhất: ${new Date(at).toLocaleString('vi-VN')} (vừa quét tay)`;
    renderSystemAuditFindingsList(findings);
  } catch (err) {
    alert(`⛔ Quét Audit Hệ Thống thất bại: ${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = '🔄 Quét Ngay'; }
  }
}

async function toggleSystemAuditAutoScan() {
  const toggleEl = document.getElementById('systemAuditAutoScanToggle');
  if (!toggleEl) return;
  const desired = toggleEl.checked;
  try {
    const cfgRes = await fetch('/api/admin/system-audit/config');
    const currentCfg = cfgRes.ok ? await cfgRes.json() : { ccEmails: [] };
    const res = await fetch('/api/admin/system-audit/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoScanEmailEnabled: desired, ccEmails: currentCfg.ccEmails || [] })
    });
    if (!res.ok) throw new Error('Lưu cấu hình thất bại');
  } catch (err) {
    alert(`⛔ ${err.message}`);
    toggleEl.checked = !desired;
  }
}

// ===== "🆔 Mã NV ↔ Tài Khoản" (11/2026, theo yêu cầu người dùng — quy tắc hệ thống: Tên Đăng Nhập LUÔN
// được tạo trùng Mã Nhân Viên). Gọi route riêng /api/admin/username-mapping* (routes/hrUsernameMapping.js)
// — admin-only, CÙNG khuôn 3 Audit ngay trên (ẩn panel nếu 403, không chỉ chặn ở client). Xem chú thích
// đầy đủ về 3 nhóm MATCHED/MISMATCH/MISSING ở lib/hrUsernameMapping.js.
let _umapReport = { rows: [], stats: {} };
let _umapSelected = new Set(); // Mã NV đang chọn — CHỈ áp dụng cho dòng "❌ Chưa có tài khoản" (MISSING)

async function loadUsernameMappingReport() {
  const panelEl = document.getElementById('adminSubUsernameMap');
  if (!panelEl) return;
  _umapSelected = new Set();
  try {
    const res = await fetch('/api/admin/username-mapping');
    if (res.status === 403) { panelEl.classList.add('hidden'); return; }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Lỗi máy chủ (${res.status})`);
    _umapReport = await res.json();
    renderUsernameMappingStats(_umapReport.stats);
    renderUsernameMappingWhitespaceBlock(_umapReport.whitespaceIssues);
    renderUsernameMappingTable();
  } catch (err) {
    alert(`⛔ Tải "Mã NV ↔ Tài Khoản" thất bại: ${err.message}`);
  }
}

function renderUsernameMappingStats(stats) {
  const row = document.getElementById('umapStatsRow');
  if (!row) return;
  row.classList.toggle('hidden', !stats || !stats.total);
  document.getElementById('umapStatTotal').innerText = stats?.total || 0;
  document.getElementById('umapStatMatched').innerText = stats?.matched || 0;
  document.getElementById('umapStatMismatch').innerText = stats?.mismatch || 0;
  document.getElementById('umapStatMissing').innerText = stats?.missing || 0;
}

const UMAP_STATUS_BADGE = {
  MATCHED: '<span class="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px] font-bold">✅ Khớp</span>',
  MISMATCH: '<span class="px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-bold">⚠️ Lệch mã</span>',
  MISSING: '<span class="px-1.5 py-0.5 bg-red-100 text-red-800 rounded text-[10px] font-bold">❌ Chưa có TK</span>'
};

// umapWhitespaceChip() — hiển thị giá trị TRỰC QUAN (thay khoảng trắng bằng dấu "·" dễ thấy, khoảng
// trắng vô hình thường khiến Admin không hiểu tại sao 1 dòng bị "Lệch mã") kèm nhãn cảnh báo ngắn, dùng
// chung cho cả bảng chính (cột Mã NV/Tài Khoản Hiện Tại) lẫn umapWhitespaceBlock bên dưới.
function umapWhitespaceChip(value) {
  const visible = escapeHtml(String(value).replace(/\s/g, '·'));
  return `<span class="bg-rose-100 text-rose-800 px-1 rounded" title="Dính khoảng trắng dư thừa (hiển thị tạm thời bằng dấu ·) — dữ liệu cũ, hệ thống không tự sửa">${visible} <span class="text-[9px] font-bold">🧹</span></span>`;
}

// renderUsernameMappingWhitespaceBlock() (11/2026) — quét READ-ONLY, xem chú thích đầy đủ ở
// lib/hrUsernameMapping.js::findWhitespaceIssues(). Ẩn hẳn khối này nếu không có phát hiện nào (dữ liệu
// sạch — trường hợp phổ biến từ nay về sau khi bản vá Nhập Excel đã chặn phát sinh mới).
function renderUsernameMappingWhitespaceBlock(issues) {
  const block = document.getElementById('umapWhitespaceBlock');
  if (!block) return;
  const employeeCodes = issues?.employeeCodes || [];
  const usernames = issues?.usernames || [];
  const total = employeeCodes.length + usernames.length;
  block.classList.toggle('hidden', total === 0);
  if (total === 0) return;
  document.getElementById('umapWhitespaceEmployeeCodes').innerHTML = employeeCodes.length
    ? `<p class="font-semibold mb-1">📇 ${employeeCodes.length} Mã Nhân Viên (Hồ Sơ Nhân Sự):</p><ul class="space-y-0.5">${
        employeeCodes.map(e => `<li>${umapWhitespaceChip(e.employeeCode)} — ${escapeHtml(e.name)} <span class="text-gray-500">(${escapeHtml(e.status || '')})</span> <button type="button" data-op="umapOpenFixEmployeeCodeModal" data-arg0="${escapeHtml(e.employeeCode)}" class="text-indigo-700 font-bold hover:underline">✏️ Sửa Mã NV</button></li>`).join('')
      }</ul>` : '';
  document.getElementById('umapWhitespaceUsernames').innerHTML = usernames.length
    ? `<p class="font-semibold mb-1 mt-2">🆔 ${usernames.length} Tên Đăng Nhập (VPDT):</p><ul class="space-y-0.5">${
        usernames.map(u => `<li>${umapWhitespaceChip(u.username)} — ${escapeHtml(u.name)}${u.active === false ? ' <span class="text-gray-500">(đã khoá)</span>' : ''}</li>`).join('')
      }</ul>` : '';
}

// "✏️ Sửa Mã NV" (MỚI, theo yêu cầu người dùng: "Do upload sai một số hồ sơ có dấu cách và muốn sửa
// lại... sửa lại mã hồ sơ để có báo cáo chính xác") — ĐỔI THẲNG employeeCode của Hồ Sơ Nhân Sự (KHÁC
// "✏️ Sửa Mapping" ở bảng chính — đó đổi username tài khoản, KHÔNG đụng employeeCode). Mã Nhân Viên là
// định danh tham chiếu ở rất nhiều collection khác (hợp đồng lao động, chấm công, phép, lương, ca làm/
// đổi ca, quy trình Onboarding/Offboarding...) nên route thật (POST .../rename-employee-code) tự cascade
// đầy đủ (xem cascadeEmployeeCodeRename(), lib/catalogRename.js) — KHÔNG viết lại logic cascade ở đây.
function umapOpenFixEmployeeCodeModal(employeeCode) {
  const suggestion = employeeCode.replace(/\s+/g, '');
  const bodyHTML = `
    <div class="space-y-3 text-left text-xs">
      <div>
        <label class="block font-semibold text-gray-600 mb-1">Mã Nhân Viên hiện tại (dính khoảng trắng)</label>
        <div class="border rounded p-2 bg-gray-100 font-mono">${umapWhitespaceChip(employeeCode)}</div>
      </div>
      <div>
        <label class="block font-semibold text-gray-600 mb-1">Mã Nhân Viên mới</label>
        <input id="umapFixEmployeeCodeInput" value="${escapeHtml(suggestion)}" autocomplete="off" class="w-full border p-1.5 rounded font-mono">
        <p class="text-[11px] text-gray-500 mt-1">Gợi ý sẵn đã cắt hết khoảng trắng — sửa lại nếu cần giá trị khác.</p>
      </div>
      <p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">⚠️ Đổi Mã Nhân Viên sẽ tự động cập nhật mọi nơi đang tham chiếu mã cũ (hợp đồng lao động, chấm công, phép, lương, ca làm/đổi ca, quy trình Onboarding/Offboarding liên quan). Không thể hoàn tác tự động sau khi xác nhận.</p>
    </div>`;
  showConfirmModal({
    title: `✏️ Sửa Mã Nhân Viên — ${employeeCode}`,
    bodyHTML,
    confirmLabel: '✅ Xác Nhận Đổi Mã Nhân Viên',
    onConfirm: () => umapSubmitFixEmployeeCode(employeeCode)
  });
}

async function umapSubmitFixEmployeeCode(oldCode) {
  const newCode = document.getElementById('umapFixEmployeeCodeInput')?.value.trim();
  if (!newCode) return alert('Vui lòng nhập Mã Nhân Viên mới.');
  if (newCode === oldCode) return alert('Mã Nhân Viên mới giống hệt mã hiện tại — chưa đổi gì.');
  try {
    const res = await fetch('/api/admin/username-mapping/rename-employee-code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeCode: oldCode, newEmployeeCode: newCode })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (${res.status})`);
    alert(`✅ Đã đổi Mã Nhân Viên "${oldCode}" → "${body.employeeCode}".`);
    await loadUsernameMappingReport();
  } catch (err) {
    alert(`⛔ ${err.message}`);
  }
}

function renderUsernameMappingTable() {
  const wrap = document.getElementById('umapTableWrap');
  if (!wrap) return;
  const filter = document.getElementById('umapFilter')?.value || 'ISSUES';
  const rows = (_umapReport.rows || []).filter(r => filter === 'ALL' || r.status !== 'MATCHED');
  if (!rows.length) {
    wrap.innerHTML = '<p class="text-xs text-emerald-700 font-semibold p-2">✅ Không có hồ sơ nào cần xử lý.</p>';
    umapUpdateSelFooter();
    return;
  }
  wrap.innerHTML = `
    <table class="w-full text-xs border-collapse">
      <thead><tr class="bg-gray-50 border-b text-left text-[10px] uppercase text-gray-500">
        <th class="p-2 w-8"></th><th class="p-2">Mã NV</th><th class="p-2">Họ Tên</th><th class="p-2">Phòng Ban / Chức Danh</th>
        <th class="p-2">Mapping</th><th class="p-2">Tài Khoản Hiện Tại</th><th class="p-2">Thao Tác</th>
      </tr></thead>
      <tbody>
        ${rows.map(r => `
        <tr class="border-b ${r.status === 'MATCHED' ? 'opacity-60' : ''}">
          <td class="p-2">${r.status === 'MISSING' ? `<input type="checkbox" data-op-change="umapToggleSelect" data-arg0="${escapeHtml(r.employeeCode)}" data-arg-el="1" ${_umapSelected.has(r.employeeCode) ? 'checked' : ''}>` : ''}</td>
          <td class="p-2 font-mono">${r.employeeCodeHasWhitespace ? umapWhitespaceChip(r.employeeCode) : escapeHtml(r.employeeCode)}</td>
          <td class="p-2 font-semibold">${escapeHtml(r.name)}</td>
          <td class="p-2 text-gray-600">${escapeHtml([r.dept, r.jobTitle].filter(Boolean).join(' — ') || '—')}${r.positionMissing ? '<div class="text-[10px] text-amber-700">⚠️ Chưa gán chức vụ chính thức ở Hồ Sơ Nhân Sự</div>' : ''}</td>
          <td class="p-2">${UMAP_STATUS_BADGE[r.status] || ''}</td>
          <td class="p-2 font-mono">${r.currentUsernameHasWhitespace ? umapWhitespaceChip(r.currentUsername) : escapeHtml(r.currentUsername || '—')}</td>
          <td class="p-2 space-x-2 whitespace-nowrap">${r.status === 'MISMATCH' ? `<button type="button" data-op="umapGoToProfile" data-arg0="${escapeHtml(r.employeeCode)}" class="text-teal-700 font-bold hover:underline">Xem Hồ Sơ →</button><button type="button" data-op="umapOpenFixMappingModal" data-arg0="${escapeHtml(r.employeeCode)}" class="text-indigo-700 font-bold hover:underline">✏️ Sửa Mapping</button>` : ''}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
  umapUpdateSelFooter();
}

function umapToggleSelect(code, checkboxEl) {
  if (checkboxEl.checked) _umapSelected.add(code); else _umapSelected.delete(code);
  umapUpdateSelFooter();
}

function umapUpdateSelFooter() {
  const countEl = document.getElementById('umapSelCount');
  const btn = document.getElementById('umapBulkCreateBtn');
  if (countEl) countEl.innerText = _umapSelected.size;
  if (btn) btn.disabled = _umapSelected.size === 0;
}

// "Xem Hồ Sơ" (hồ sơ ⚠️ Lệch mã) — điều hướng sang Hồ Sơ Nhân Sự > Quản Lý Hồ Sơ để Admin tự sửa TAY
// (CỐ Ý KHÔNG có thao tác hàng loạt cho nhóm này — "sửa cho khớp" ở đây là ĐỔI TÊN ĐĂNG NHẬP của 1 tài
// khoản đang hoạt động thật, xem chú thích đầy đủ ở lib/hrUsernameMapping.js). await switchTab('hrProfile')
// tự nạp xong cụm module-hrprofile.js trước khi gọi 2 hàm thật của cụm đó — cùng idiom
// openHrProfileFromProcess() (module-hrlifecycle.js).
async function umapGoToProfile(employeeCode) {
  await switchTab('hrProfile');
  setHrProfileView('MANAGE');
  await openHrpfDetailModal(employeeCode, true);
}

// "✏️ Sửa Mapping" (MỚI, theo yêu cầu người dùng: "sửa mapping giữa mã nhân viên và tên đăng nhập ngay
// trong tab mã nv -- tài khoản. Chỉ mapping ko sửa mã nhân viên bên nhân sự") — CHỈ cho nhóm ⚠️ Lệch mã.
// Đổi ĐÚNG field "username" của tài khoản VPDT đã liên kết, dùng lại NGUYÊN VẸN syncUserPatch()
// (module-admin-submissiongroups.js, group "admin-permgroups" — "hethong-tabs" đã khai deps tới nhóm
// này ở MODULE_LOAD_GROUPS/core.js nên gọi thẳng an toàn, không cần ensureFnReady()) — route thật
// (POST /api/data/users, isUsersPatchMode) tự chạy ĐÚNG pipeline đổi tên đăng nhập có sẵn của hệ thống
// (kiểm tra trùng tên, cascade sang mọi collection tham chiếu username: người quản lý, người duyệt,
// người được giao việc, hồ sơ nhân sự liên kết...) — KHÔNG viết lại logic đổi tên đăng nhập ở đây.
// Mã Nhân Viên (employeeProfiles.employeeCode) hoàn toàn KHÔNG bị đụng tới — route users không ghi gì
// vào employeeProfiles ngoài cascade username tự động (chỉ đồng bộ lại employeeProfiles.username, đúng
// liên kết, không đổi employeeCode).
function umapOpenFixMappingModal(employeeCode) {
  const row = (_umapReport.rows || []).find(r => r.employeeCode === employeeCode);
  if (!row || row.status !== 'MISMATCH') return;
  const user = (DB.users || []).find(u => u.username === row.currentUsername);
  if (!user) { alert(`⛔ Không tìm thấy tài khoản "${row.currentUsername}" trong danh sách Người Dùng đã tải — tải lại trang rồi thử lại.`); return; }
  if (user.username === 'admin') { alert('⛔ Không thể đổi tên đăng nhập của tài khoản "admin" gốc.'); return; }
  const bodyHTML = `
    <div class="space-y-3 text-left text-xs">
      <div>
        <label class="block font-semibold text-gray-600 mb-1">Mã Nhân Viên (Hồ Sơ Nhân Sự — KHÔNG đổi)</label>
        <div class="border rounded p-2 bg-gray-100 font-mono">${escapeHtml(row.employeeCode)}</div>
      </div>
      <div>
        <label class="block font-semibold text-gray-600 mb-1">Tên Đăng Nhập hiện tại</label>
        <div class="border rounded p-2 bg-gray-100 font-mono">${escapeHtml(row.currentUsername)}</div>
      </div>
      <div>
        <label class="block font-semibold text-gray-600 mb-1">Tên Đăng Nhập mới</label>
        <input id="umapFixUsernameInput" value="${escapeHtml(row.employeeCode)}" autocomplete="off" class="w-full border p-1.5 rounded font-mono">
        <p class="text-[11px] text-gray-500 mt-1">Gợi ý sẵn đúng bằng Mã Nhân Viên (quy tắc hệ thống) — sửa lại nếu cần giá trị khác.</p>
      </div>
      <p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">⚠️ Đổi Tên Đăng Nhập sẽ ảnh hưởng LẦN ĐĂNG NHẬP TIẾP THEO của người dùng này (tên cũ không còn dùng được) và tự động cập nhật mọi nơi đang tham chiếu tên đăng nhập này (người quản lý, người duyệt, người được giao việc...) — dùng ĐÚNG cơ chế đổi tên đăng nhập có sẵn của hệ thống. <b>Mã Nhân Viên ở Hồ Sơ Nhân Sự GIỮ NGUYÊN, không bị đổi.</b></p>
    </div>`;
  showConfirmModal({
    title: `✏️ Sửa Mapping — ${employeeCode}`,
    bodyHTML,
    confirmLabel: '✅ Xác Nhận Đổi Tên Đăng Nhập',
    onConfirm: () => umapSubmitFixMapping(user)
  });
}

async function umapSubmitFixMapping(user) {
  const newUsername = document.getElementById('umapFixUsernameInput')?.value.trim();
  if (!newUsername) return alert('Vui lòng nhập Tên Đăng Nhập mới.');
  if (newUsername === user.username) return alert('Tên đăng nhập chưa thay đổi gì.');
  const patchUser = { ...user, username: newUsername };
  const result = await syncUserPatch(patchUser);
  if (!result) return; // syncUserPatch() đã tự alert lỗi (trùng tên đăng nhập, mất kết nối...)
  if (result.item) {
    const idx = DB.users.findIndex(u => u.id === user.id);
    if (idx !== -1) DB.users[idx] = result.item;
  }
  if (result.usersVersion) DB._versions.users = result.usersVersion;
  alert(`✅ Đã đổi Tên Đăng Nhập "${user.username}" → "${newUsername}".`);
  await loadUsernameMappingReport();
}

// "🆕 Tạo Tài Khoản Cho Mục Đã Chọn" — showConfirmModal() dựng form ĐỘNG (cùng khuôn hrpEditProcess(),
// module-hrlifecycle.js): Nhóm Phân Quyền áp dụng CHUNG + 1 khối Phòng Ban/Chức Danh/SĐT/Email RIÊNG cho
// từng người (gợi ý sẵn từ Hồ Sơ Nhân Sự, sửa thoải mái — 4 ô này CHỈ áp dụng cho tài khoản mới, KHÔNG
// ghi ngược Hồ Sơ Nhân Sự, theo đúng yêu cầu người dùng đã xác nhận).
function umapOpenBulkCreateModal() {
  const codes = [..._umapSelected];
  if (!codes.length) return;
  const rows = codes.map(code => (_umapReport.rows || []).find(r => r.employeeCode === code)).filter(Boolean);
  const bodyHTML = umapBuildBulkCreateFormHTML(rows);
  showConfirmModal({
    title: `🆕 Tạo Tài Khoản Cho ${rows.length} Hồ Sơ`,
    bodyHTML,
    confirmLabel: `✅ Xác Nhận Tạo ${rows.length} Tài Khoản`,
    onConfirm: () => umapSubmitBulkCreate(rows)
  });
  rows.forEach((r, idx) => {
    sddSetOptions(`umapDeptDatalist_${idx}`, r.posType === 'STORE' ? (DB.stores || []) : (DB.depts || []));
    sddSetOptions(`umapJobTitleDatalist_${idx}`, r.posType === 'STORE' ? (DB.storeJobTitles || []).map(t => t.label) : (DB.jobTitles || []));
  });
  // Nhóm Phân Quyền (MỚI 11/2026, theo yêu cầu người dùng — "phân quyền cần theo kiểu dropdown +
  // searchable + multi choice để add nhiều group một lúc") — đổi từ <select> đơn sang widget
  // renderMultiSelectDropdown() dùng chung (đã dùng cho Phòng Ban con/Vị Trí Kiêm Nhiệm...), đọc lại qua
  // getMultiSelectValues() ở umapSubmitBulkCreate() bên dưới. Để trống mặc định = không gán quyền nào,
  // đúng hành vi cũ của option đầu "— Không gán quyền nào —".
  renderMultiSelectDropdown('umapGroupMultiSelect', (DB.permGroups || []).map(g => ({ value: String(g.id), label: g.name })), [],
    { placeholder: 'Tìm Nhóm Phân Quyền để thêm...', emptyText: 'Chưa chọn nhóm nào.' });
}

function umapBuildBulkCreateFormHTML(rows) {
  const cardsHTML = rows.map((r, idx) => `
    <div class="border rounded p-2 bg-gray-50 mb-2">
      <div class="text-xs mb-1.5"><span class="font-mono text-gray-500">${escapeHtml(r.employeeCode)}</span> <b>${escapeHtml(r.name)}</b></div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[10px] font-semibold text-gray-500 mb-0.5 uppercase">Phòng Ban</label>
          <input id="umapDept_${idx}" data-sdd-list="umapDeptDatalist_${idx}" autocomplete="off" value="${escapeHtml(r.dept || '')}" class="w-full border p-1.5 rounded text-xs">
          <div id="umapDeptDatalist_${idx}" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        </div>
        <div>
          <label class="block text-[10px] font-semibold text-gray-500 mb-0.5 uppercase">Chức Danh</label>
          <input id="umapJobTitle_${idx}" data-sdd-list="umapJobTitleDatalist_${idx}" autocomplete="off" value="${escapeHtml(r.jobTitle || '')}" class="w-full border p-1.5 rounded text-xs">
          <div id="umapJobTitleDatalist_${idx}" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        </div>
        <div>
          <label class="block text-[10px] font-semibold text-gray-500 mb-0.5 uppercase">SĐT</label>
          <input id="umapPhone_${idx}" value="${escapeHtml(r.contactPhone || '')}" class="w-full border p-1.5 rounded text-xs">
        </div>
        <div>
          <label class="block text-[10px] font-semibold text-gray-500 mb-0.5 uppercase">Email</label>
          <input id="umapEmail_${idx}" type="email" value="${escapeHtml(r.workEmail || r.personalEmail || '')}" class="w-full border p-1.5 rounded text-xs">
        </div>
      </div>
    </div>`).join('');
  return `
    <div class="space-y-3 text-left">
      <div>
        <label class="block text-xs font-semibold text-gray-600 mb-1">Tên Đăng Nhập</label>
        <p class="text-[11px] text-gray-500">Tự động lấy đúng bằng Mã Nhân Viên của từng hồ sơ — không gõ tay.</p>
      </div>
      <div>
        <label class="block text-xs font-semibold text-gray-600 mb-1">Mật Khẩu Mặc Định Cho Cả ${rows.length} Tài Khoản</label>
        <div class="border rounded p-2 bg-gray-50 font-mono text-xs">Brg@123456</div>
        <p class="text-[11px] text-gray-500 mt-1">Bắt buộc đổi mật khẩu ngay lần đăng nhập đầu tiên.</p>
      </div>
      <div>
        <label class="block text-xs font-semibold text-gray-600 mb-1">Nhóm Phân Quyền Áp Dụng Cho Tài Khoản Mới</label>
        <div id="umapGroupMultiSelect"></div>
        <p class="text-[11px] text-gray-500 mt-1">Gõ để tìm, chọn được NHIỀU nhóm cùng lúc. Để trống = không gán quyền nào (Admin tự cấu hình sau).</p>
      </div>
      <div>
        <label class="block text-xs font-semibold text-gray-600 mb-1">Thông Tin Tài Khoản — Từng Người (gợi ý sẵn từ Hồ Sơ Nhân Sự, sửa thoải mái)</label>
        ${cardsHTML}
        <p class="text-[11px] text-gray-500">4 ô trên CHỈ áp dụng cho tài khoản đăng nhập mới tạo — không ghi đè/đổi gì trên Hồ Sơ Nhân Sự.</p>
      </div>
    </div>`;
}

async function umapSubmitBulkCreate(rows) {
  const selections = rows.map((r, idx) => ({
    employeeCode: r.employeeCode,
    dept: document.getElementById(`umapDept_${idx}`)?.value.trim() || '',
    jobTitle: document.getElementById(`umapJobTitle_${idx}`)?.value.trim() || '',
    phone: document.getElementById(`umapPhone_${idx}`)?.value.trim() || '',
    email: document.getElementById(`umapEmail_${idx}`)?.value.trim() || ''
  }));
  const groupIds = getMultiSelectValues('umapGroupMultiSelect');
  try {
    const res = await fetch('/api/admin/username-mapping/bulk-create-accounts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selections, groupIds })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (${res.status})`);
    const created = body.created || [];
    const skipped = body.skipped || [];
    let msg = '';
    if (created.length) msg += `✅ Đã tạo thành công ${created.length} tài khoản: ${created.map(c => c.employeeCode).join(', ')}.\n`;
    const noModule = created.filter(c => c.noModule).length;
    if (noModule) msg += `⚠️ ${noModule} tài khoản chưa có nhóm phân quyền nên chưa vào được module nào. Gán nhóm hoặc tick Quyền Truy Cập Module cho họ.\n`;
    if (skipped.length) msg += `⛔ Bỏ qua ${skipped.length} hồ sơ:\n${skipped.map(s => `- ${s.employeeCode} (${s.name}): ${s.reason}`).join('\n')}`;
    alert(msg || 'Không có gì thay đổi.');
    await loadUsernameMappingReport();
  } catch (err) {
    alert(`⛔ ${err.message}`);
  }
}

