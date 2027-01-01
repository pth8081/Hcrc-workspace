// routes/data.js — API generic thay thế localStorage: mỗi "collection" của app = 1 dòng trong AppData.
// Trước đây router này KHÔNG có xác thực gì — ai gọi cũng đọc/ghi được toàn bộ dữ liệu công ty (kể
// cả mật khẩu người dùng dạng plaintext). Giờ bắt buộc đăng nhập (requireAuth) cho MỌI route, và các
// collection nhạy cảm (users, cấu hình quy trình, nhóm phân quyền...) chỉ admin mới được GHI.
const hrPin = require('../lib/hrPin');
const express = require('express');
const router = express.Router();
const { DEFAULTS } = require('../defaults');
const { getAppDataValue, getAppDataValueWithVersion, getAllAppDataWithVersionsCached, setAppDataValue, setAppDataValueIfVersionMatches, withLockedAppDataValue } = require('../lib/appData');
const { requireAuth, blockIfMustChangePassword, hashPassword, isBcryptHash, validatePin } = require('../lib/auth');
const { encryptSecret } = require('../lib/emailCrypto');
const { validatePasswordStrength } = require('../lib/passwordPolicy');
const { HttpError } = require('../lib/httpErrors');
const hoShifts = require('../lib/hoShifts');
const { isCurrentlyAdmin, isCurrentlyAdminOrUniformManage } = require('../lib/adminAuth');
const { getAllTasksCached, cascadeUsernameChangesToTaskAssignedBy } = require('../lib/taskStore');
const { getAllWorkItemsCached, cascadeUsernameChangesToWorkItemAssignment } = require('../lib/operationWorkItemStore');
const { cleanSaturdayGroups, assertStandardDaysChange, assertSplitShifts, localDateStr } = require('../lib/attendance');
const { queryRoster, countRosterByTemplate } = require('../lib/rosterStore');
const { assertApprovalGroupsSingleApproverCaps, assertApprovalGroupsMembersCanBeApprover, assertPositionTypesSafeToSave, assertShiftTemplatesSafeToSave, assertLaborContractTypesSafeToSave, assertSimpleArrayCatalogNotBlindlyEmptied, assertShelfThresholdDigestScheduleSafeToSave, assertShelfReconDigestScheduleSafeToSave } = require('../lib/createValidation');
const { getAllForCollectionCached, getForCollectionByColumnCached, getForCollectionByDeptCached, getForCollectionByUsernameCached, MIGRATED_COLLECTIONS } = require('../lib/recordStore');
const { flatWorkflowConfigToSteps, resolveItPriceDeptWorkflowConfig, assertDeptOrTierWorkflowMapShape, assertPlainObjectArrayShape, assertPlainObjectShape, assertPlainArrayShape, assertFormTemplatesShape } = require('../lib/workflowEngine');
const { sendServerError } = require('../lib/errorResponse');
const { PENDING_KEY: ACCOUNT_MOVES_KEY, withAccounts, pairsFor, archiveMove, accountCode, taggedCode, adoptAccounts } = require('../lib/workIdentity');
const { findProfileByUsername, autoLinkUnlinkedProfiles, sanitizeManagerVisibleFields, sanitizeSelfVisibleFields, diffUserRenamesAndDeletions, cascadeUsernameChangesToProfiles, cascadeUsernameChangesToManagerUsername } = require('../lib/employeeProfile');
const {
  filterDocsForUser, filterSubmissionsForUser, filterInternalPostsForUser, sanitizeReportPeriodsForUser,
  filterReportEntriesForUser, filterContractsForUser, filterCarRegsForUser, filterOfficeReqsForUser,
  filterMeetingsForUser, filterMeetingMinutesForUser, filterTasksForUser, sanitizeTrainingTestsForUser,
  filterTrainingTestSubmissionsForUser, filterTrainingRegistrationsForUser, filterTrainingDocumentProgressForUser,
  sanitizeTrainingClassesForUser,
  filterRecruitmentReferralsForUser, filterItPriceApprovalsForUser, filterItSupportTicketsForUser,
  filterUniformPeriodsForUser, filterUniformIssuancesForUser, filterUniformStockAdjustmentsForUser, filterUniformTransfersForUser,
  filterUniformStockInsForUser, filterUniformRegPeriodsForUser, filterUniformRegistrationsForUser,
  filterBudgetEntriesForUser, filterBudgetLinesForUser, filterBudgetPeriodsForUser,
  filterOperationOrdersForUser, filterOperationStoreOpeningsForUser, filterOperationRepairsForUser,
  filterShelfLocationsForUser, filterShelfRecordsForUser, filterShelfStockThresholdsForUser,
  filterStocktakeSessionsForUser, filterStocktakeCountsForUser, filterStocktakeUserAccessForUser,
  filterStocktakeShelfConfirmationsForUser,
  filterStocktakeShelfKiemSoatConfirmationsForUser, filterStocktakeShelfGomMaConfirmationsForUser,
  filterKiemKeShelfLocationsForUser,
  filterOperationExecutionPeriodsForUser,
  filterVppRegistrationsForUser, filterLicensesForUser, filterHrFeedbackForUser, filterCareerPathConfirmationsForUser,
  filterHrProcessesForUser,
  filterItServiceRenewalsForUser, filterPaymentRequestsForUser, filterOnboardingProgressForUser,
  computeModuleApproverUsernames, sanitizeUsersPermsForViewer, sanitizePermGroupsForViewer, assertNoManagerCycle,
  filterLaborContractsForUser, filterAttendanceRecordsForUser, filterLeaveBalancesForUser,
  filterLeaveRequestsForUser, filterShiftRosterForUser, filterShiftSwapRequestsForUser,
  filterPayrollPeriodsForUser, filterPayslipsForUser,
  filterChecklistTemplatesForUser, filterChecklistSubmissionsForUser,
  hasModuleAccessServer, MODULE_ACCESS_GATED_COLLECTIONS, canAccessHrFeedbackModuleServer,
  canAccessItPriceApprovalModuleServer, moduleViewConfig, isForwardThreadParticipant
} = require('../lib/recordViewScope');
const { isParticipant } = require('../lib/eventInvite');
const shiftScope = require('../lib/shiftScope');
const { insertSystemLog } = require('../lib/systemLogStore');
const { canManagePayroll } = require('../lib/payroll');
const attendanceFlow = require('../lib/attendanceFlow');
const { cascadeMeetingRoomRename, diffMeetingRoomRenames, cascadeNganhHangCodeRename, diffNganhHangCatalogRenames, cascadeSubmissionTypeRename, diffSubmissionTypeCatalogRenames, cascadeUsernameChangesToApprovalGroups, cascadeUsernameChangesToWorkflowApprovers, cascadeUsernameChangesToRecordApproverSnapshots, cascadeUsernameChangesToRecordCreatorFields, cascadeUsernameChangesToDeptViewScopeExtraViewers, cascadeUsernameChangesToCarDriverAndOfficeReqTech, cascadeUsernameChangesToSubmissionOpinionRequestees, cascadeUsernameChangesToUniformTransferRequestedBy, cascadeUsernameChangesToForwardThreads, cascadeUsernameChangesToOperationEstimateAssignees, cascadeUsernameChangesToShelfReconExtraRecipients, cascadeUsernameChangesToAttendanceFlow, cascadeUsernameChangesToShelfThresholdExtraRecipients } = require('../lib/catalogRename');

const VALID_KEYS = new Set(Object.keys(DEFAULTS));

// Collection CỰC NHẠY CẢM đã chuyển hẳn sang bảng riêng + route riêng có strip field/lọc theo vai trò
// (routes/employeeProfile.js, routes/payroll.js, lib/attendance.js) — route debug chung /api/data/:key
// TUYỆT ĐỐI không được đọc/ghi các key này. `employeeProfiles` đã có chặn TƯỜNG MINH riêng ở dưới từ
// trước; 4 key này (laborContracts/payslips/attendanceRecords/payrollPeriods) trước đây "an toàn" chỉ
// nhờ HỆ QUẢ GIÁN TIẾP là không có mặt trong defaults.js (nên VALID_KEYS.has() luôn false, tự bị chặn ở
// dòng "Key không hợp lệ" bên dưới) — rà soát bảo mật trước golive (9/2026, mức Trung bình) chỉ ra đây
// là kiểm soát MONG MANH: nếu sau này ai đó vô tình thêm 1 stub cho 1 trong 4 key này vào defaults.js
// (VD tiện ích di trú/tính năng mới dùng lại tên) thì route debug này sẽ ÂM THẦM trả/ghi NGUYÊN VĂN
// không lọc gì — chặn TƯỜNG MINH ở đây (không phụ thuộc VALID_KEYS) để không còn phụ thuộc "tình cờ".
// shelfReconExtraRecipients (Kiểm Soát Hàng Hóa > "📊 Đối Chiếu", 11/2026): map {dept: [username,...]}
// — route generic này (cả GET debug lẫn POST) KHÔNG có khái niệm "chỉ sửa/đọc đúng key = dept của
// người gọi", nên nếu để lọt qua đây 1 request hợp lệ (dù chỉ 1 siêu thị) có thể GHI ĐÈ NGUYÊN map,
// xoá mất người nhận đã cấu hình của MỌI siêu thị khác. Phải luôn đi qua GET/PUT
// /api/shelf-stock/recon-recipients (routes/shelfStock.js, dùng withLockedAppDataValue CHỈ sửa đúng 1
// khoá = dept người gọi) — chặn TƯỜNG MINH ở đây cùng khuôn 5 key HR phía trên.
// Kiểm Kê + Kiểm Soát Hàng Hóa (LỖI ĐÃ VÁ, phát hiện ở đợt audit chuyên sâu 12/2026, nhiều agent test
// chéo): cùng bản chất lỗ hổng employeeProfiles/shelfReconExtraRecipients ở trên — route generic này
// hoàn toàn KHÔNG có gate quyền/dept cho 9 key dưới đây (không nằm trong ADMIN_ONLY_KEYS lẫn
// NON_ADMIN_GATED_KEYS), nghĩa là BẤT KỲ tài khoản đã đăng nhập nào (không cần quyền kiemKe*/shelf*
// nào) cũng ghi đè/xoá trắng được TOÀN BỘ danh mục quầy kệ, Ghi Nhận, Ngưỡng Tồn, Kỳ Kiểm Kê, số liệu
// Gom Mã/Kiểm Đếm/Kiểm Soát, và cả chính bảng allowlist stocktakeUserAccess (tự gán mình quyền quét
// quầy kệ bất kỳ = leo thang quyền) của MỌI siêu thị — đã tái hiện được bằng HTTP PoC thật. Tất cả 9
// collection này đều đã có route CRUD riêng đủ dùng + có validate/gác quyền đúng vai trò
// (/api/stocktake/*, /api/shelf-stock/*, /api/create/shelfLocations|shelfRecords|shelfStockThresholds)
// — không cần route generic này cho bất kỳ luồng hợp lệ nào (đã grep xác nhận client không gọi
// /api/data/<key> trực tiếp cho key nào trong 9 key này).
const SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE = new Set([
  'employeeProfiles', 'laborContracts', 'payslips', 'attendanceRecords', 'payrollPeriods',
  'shelfReconExtraRecipients',
  'shelfLocations', 'shelfRecords', 'shelfStockThresholds',
  'stocktakeSessions', 'stocktakeCounts', 'stocktakeUserAccess',
  'stocktakeShelfConfirmations', 'stocktakeShelfKiemSoatConfirmations', 'stocktakeShelfGomMaConfirmations',
  // kiemKeShelfLocations (Tab 5, 12/2026) — danh mục quầy kệ RIÊNG của Kiểm Kê, thêm SAU đợt vá lỗ hổng
  // ngay trên — chặn NGAY từ đầu (bài học rút ra từ chính các key phía trên), không để dành "làm sau".
  'kiemKeShelfLocations'
]);

// Các collection chỉ Quản Trị Viên mới được GHI — đều là màn hình "Quản trị" trong admin panel
// (quản lý user/quyền, cấu hình quy trình phê duyệt theo phòng ban/loại, cấu hình SMTP). systemLogs
// không còn ở đây/không còn trong VALID_KEYS — từ Bước 6a có route + bảng riêng (routes/systemLog.js,
// lib/systemLogStore.js): ghi (mọi user) qua POST /api/log, xoá (chỉ admin) qua DELETE /api/log.
const ADMIN_ONLY_KEYS = new Set([
  'users', 'permGroups', 'emailConfig', 'workflows',
  // quickApplyConfigs: danh sách cấu hình "⚡ Áp Dụng Nhanh" (mẫu quy trình gắn vào module cụ thể, xem
  // defaults.js) — cùng lý do bảo mật với "workflows"/các *DeptWorkflows bên dưới: không cho tài khoản
  // thường tự ghi trực tiếp qua POST /api/data/quickApplyConfigs rồi tự bấm "Áp Dụng" set số bước cho
  // module mình muốn (dù không tự gán được người duyệt, vẫn là thao tác quản trị quy trình).
  'quickApplyConfigs',
  'deptWorkflows', 'submissionDeptWorkflows', 'submissionTypeDeptWorkflows', 'submissionApprovalGroups',
  // submissionApprovalLevels ("Cấp Phê Duyệt Cuối Cùng", đợt "Nhóm Phê Duyệt Trình tự cấu hình" 10/2026)
  // — cùng lý do bảo mật với submissionApprovalGroups: không cho user thường tự ghi thẳng qua POST
  // /api/data/submissionApprovalLevels và tự đổi luật visible/locked để mở khoá 1 nhóm cho chính mình.
  'submissionApprovalLevels',
  'carDeptWorkflows', 'officeBuyDeptWorkflows', 'officeFixDeptWorkflows', 'vppDeptWorkflows',
  // operationStoreOpenDeptWorkflows/operationRepairDeptWorkflows ĐÃ XOÁ khỏi đây (yêu cầu người dùng —
  // 2 luồng "Siêu Thị" của module Vận Hành không có bước phê duyệt nào cả, xem chú thích ở
  // lib/workflowEngine.js MODULE_CONFIGS) — cùng lý do operationStoreOpenEstimateDeptWorkflows/
  // operationRepairEstimateDeptWorkflows đã xoá trước đó, không còn map cấu hình nào cần bảo vệ ở đây
  // nữa. VALID_KEYS (Object.keys(DEFAULTS)) cũng đã hết 2 key này (xem defaults.js) nên
  // POST /api/data/<key> tự chặn ở bước kiểm VALID_KEYS trước khi tới được đây.
  // operationOrderStoreTierWorkflows/operationOrderHOTierWorkflows: cấu hình người duyệt Đơn Hàng (Vận
  // Hành) theo MỨC GIÁ TRỊ đơn hàng, TÁCH RIÊNG "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" (đã thay hẳn
  // cho operationOrderDeptWorkflows theo phòng ban trước đây — xem lib/workflowEngine.js) — cùng lý do
  // bảo mật với itPriceTierWorkflows bên dưới: không cho user thường tự ghi thẳng qua POST
  // /api/data/<key> và tự phong mình làm approver.
  'operationOrderStoreTierWorkflows', 'operationOrderHOTierWorkflows',
  // operationOrderStoreMixedApprovalRules: "⚙️ Quy Trình Hỗn Hợp" — cấu hình người/chức danh duyệt từng
  // bước của đơn "Đặt Hàng Tại Siêu Thị" (thay hẳn cơ chế dept-auto-match cũ, xem defaults.js/
  // lib/workflowEngine.js resolveOperationOrderStoreMixedApprovers()) — cùng lý do bảo mật với
  // operationOrderStoreTierWorkflows ở trên: không cho user thường tự ghi thẳng qua POST
  // /api/data/operationOrderStoreMixedApprovalRules và tự phong mình làm approver.
  'operationOrderStoreMixedApprovalRules',
  // itPriceWholesaleStoreMixedApprovalRules: LỖI ĐÃ VÁ (phát hiện khi làm đợt "Ngành Hàng" 10/2026) —
  // cùng bản chất/cùng khuôn operationOrderStoreMixedApprovalRules ở trên (cấu hình người duyệt "🏪 QT
  // Giá Bán Buôn (Siêu Thị)") nhưng TRƯỚC ĐÂY BỊ BỎ SÓT hoàn toàn khỏi cả ADMIN_ONLY_KEYS lẫn
  // NON_ADMIN_GATED_KEYS — route generic này KHÔNG có gate quyền nào cho key này, nghĩa là BẤT KỲ tài
  // khoản đã đăng nhập nào cũng ghi đè được trực tiếp qua POST /api/data/itPriceWholesaleStoreMixedApprovalRules
  // và tự phong mình (hoặc bất kỳ ai) làm người duyệt giá Bán Buôn của bất kỳ siêu thị/mức nào. Chặn admin-only
  // ngay tại đây, không đợi sửa riêng.
  'itPriceWholesaleStoreMixedApprovalRules',
  // itPriceDeptWorkflows: cấu hình người duyệt Phê Duyệt Giá (module Hỗ Trợ IT) theo phòng ban — cùng
  // khuôn carDeptWorkflows/vppDeptWorkflows/budgetDeptWorkflows, chỉ sửa được ở màn Quy Trình & Phê
  // Duyệt (admin), nhưng trước đây BỊ BỎ SÓT khỏi danh sách này: bất kỳ tài khoản đã đăng nhập nào cũng
  // ghi trực tiếp được qua POST /api/data/itPriceDeptWorkflows và tự đặt mình làm người duyệt giá.
  'itPriceDeptWorkflows',
  // itPriceTierWorkflows: cấu hình người duyệt Phê Duyệt Giá Bán Buôn theo 1 trong 4 mức Margin/Chiết
  // Khấu cố định (mục B đợt sau, thay cho theo phòng ban) — cùng lý do bảo mật với itPriceDeptWorkflows
  // ở trên: không cho user thường tự ghi thẳng qua POST /api/data/itPriceTierWorkflows và tự phong
  // mình làm approver.
  'itPriceTierWorkflows',
  // operationOrderApiConfig: cấu hình đồng bộ Đơn Hàng (Vận Hành) ra hệ thống ngoài "dsmart16" (Base
  // URL + header xác thực tuỳ chỉnh) — chứa bí mật (headerValueEnc, mã hoá bằng lib/emailCrypto.js)
  // nên phải admin-only ghi, cùng lý do bảo mật với emailConfig (không cho user thường tự ghi thẳng
  // qua POST /api/data/operationOrderApiConfig và tự đổi Base URL/header trỏ tới máy chủ khác).
  'operationOrderApiConfig',
  // inventoryApiConfig: cấu hình đồng bộ Tồn Kho Hệ Thống (Kiểm Soát Hàng Hóa) từ API BRGMART (Base URL
  // + API Key) — chứa bí mật (apiKeyEnc, mã hoá bằng lib/emailCrypto.js), admin-only cùng lý do
  // operationOrderApiConfig ở trên.
  'inventoryApiConfig',
  // shelfThresholdDigestSchedule: chu kỳ gửi báo cáo tổng hợp Ngưỡng Tồn (Kiểm Soát Hàng Hóa) — không
  // chứa bí mật, nhưng vẫn admin-only vì đổi lịch gửi ảnh hưởng TOÀN BỘ siêu thị (không phải cấu hình
  // riêng của 1 cửa hàng trưởng) — cùng mức "cấu hình vận hành toàn hệ thống" với operationOrderApiConfig.
  'shelfThresholdDigestSchedule',
  // shelfReconDigestSchedule: cùng lý do bảo mật với shelfThresholdDigestSchedule ngay trên — lịch gửi
  // báo cáo tổng hợp "📊 Đối Chiếu" (11/2026), TÁCH RIÊNG key/lastSentPeriodKey nhưng cùng mức admin-only.
  'shelfReconDigestSchedule',
  'contractApprovalDeptWorkflows', 'contractApprovalGroups', 'contractApprovalLevels', 'contractManageDeptWorkflows',
  // contractTypeApprovalDeptWorkflows (11/2026, "làm giống Văn Bản Trình" theo yêu cầu người dùng — tách
  // quy trình Phê Duyệt HĐ/Phụ lục mới theo "Loại Pháp Lý"): cùng khuôn submissionTypeDeptWorkflows
  // ({loại: {phòng ban: cfg}}) nhưng khoá loại là CHUỖI contractTypes thô (không có key ổn định riêng như
  // submissionTypes — xem cascadeContractTypeRename() ở lib/catalogRename.js, đã cascade đổi tên khoá
  // này). Cùng lý do bảo mật với contractApprovalDeptWorkflows ở trên.
  'contractTypeApprovalDeptWorkflows',
  // extraApprovalGroups_<moduleKey>/extraApprovalLevels_<moduleKey> ("Nhóm Phê Duyệt Cuối", 10/2026 — 10
  // quy trình × 2 key, xem defaults.js/EXTRA_APPROVAL_MODULE_KEYS): cùng lý do bảo mật với
  // contractApprovalGroups/contractApprovalLevels ở trên — không cho user thường tự ghi thẳng qua POST
  // /api/data/<key> và tự phong mình làm approver ở bất kỳ quy trình nào trong 10 quy trình này.
  'extraApprovalGroups_DOC', 'extraApprovalLevels_DOC',
  'extraApprovalGroups_CAR', 'extraApprovalLevels_CAR',
  'extraApprovalGroups_OFFICE_BUY', 'extraApprovalLevels_OFFICE_BUY',
  'extraApprovalGroups_OFFICE_FIX', 'extraApprovalLevels_OFFICE_FIX',
  'extraApprovalGroups_VPP', 'extraApprovalLevels_VPP',
  'extraApprovalGroups_PAYMENT', 'extraApprovalLevels_PAYMENT',
  'extraApprovalGroups_ITPRICE_RETAIL', 'extraApprovalLevels_ITPRICE_RETAIL',
  'extraApprovalGroups_ITPRICE_WHOLESALE', 'extraApprovalLevels_ITPRICE_WHOLESALE',
  'extraApprovalGroups_OPERATION_ORDER_STORE', 'extraApprovalLevels_OPERATION_ORDER_STORE',
  'extraApprovalGroups_OPERATION_ORDER_HO', 'extraApprovalLevels_OPERATION_ORDER_HO',
  // paymentDeptWorkflows: cấu hình người duyệt theo BƯỚC quy trình phòng ban cho đề nghị thanh toán
  // (thay cho quyền phẳng paymentManage khi "Chuyển Xác Nhận Thanh Toán") — cùng lý do bảo mật với
  // contractManageDeptWorkflows ở trên: không cho user thường tự ghi thẳng qua POST
  // /api/data/paymentDeptWorkflows và tự phong mình làm approver bước duyệt thanh toán.
  'paymentDeptWorkflows',
  // budgetDeptWorkflows: cấu hình Trưởng phòng duyệt ngân sách theo phòng ban (module Ngân Sách) —
  // cùng khuôn carDeptWorkflows/vppDeptWorkflows ở trên, chỉ sửa được ở màn Quy Trình & Phê Duyệt (admin).
  'budgetDeptWorkflows',
  // budgetApprovedDeptWorkflows: cấu hình người duyệt bước Phê Duyệt CUỐI ngân sách theo phòng ban (TÁCH
  // RIÊNG khỏi budgetDeptWorkflows — bước Đề Xuất) — cùng lý do bảo mật: không cho user thường tự ghi
  // thẳng qua POST /api/data/budgetApprovedDeptWorkflows và tự phong mình làm người duyệt.
  'budgetApprovedDeptWorkflows',
  // meetingDeptWorkflows: cấu hình người duyệt lịch Đặt Phòng Họp theo phòng ban (module Đặt Phòng Họp) —
  // cùng lý do bảo mật: không cho user thường tự ghi thẳng qua POST /api/data/meetingDeptWorkflows và tự
  // phong mình làm người duyệt lịch họp.
  'meetingDeptWorkflows',
  // deptViewScopeConfig: tắt/bật "cùng phòng ban tự động xem" cho 11 module (xem defaults.js +
  // DEPT_VIEW_SCOPE_MODULES ở lib/recordViewScope.js) — không để user thường tự ghi thẳng qua POST
  // /api/data/deptViewScopeConfig và tự mở rộng/thu hẹp phạm vi xem của chính mình.
  'deptViewScopeConfig',
  // submissionTypes: chi phối tra cứu quy trình theo loại (submissionTypeDeptWorkflows) — không để
  // user thường tự đổi/xoá key đang được cấu hình quy trình riêng.
  'submissionTypes',
  // contractType/carType (CORE_FIELD_MANIFEST.CONTRACT/CAR, optionsKey) — cùng khuôn submissionTypes ở
  // trên: từ khi cho phép sửa danh sách lựa chọn của các trường mặc định này qua màn Biểu Mẫu (chỉ
  // Admin, xem CLAUDE.md/saveCoreFieldOptionsList() ở index.html), ghi trực tiếp POST /api/data/<key>
  // PHẢI khoá lại đúng độ mở của màn đó — trước đây bị bỏ sót (coi nhầm là danh sách nhãn hiển thị
  // thuần như depts/cats), cho phép bất kỳ tài khoản nào đã đăng nhập tự đổi 2 danh sách này.
  'contractTypes', 'carTypes',
  // employmentTypes/workSchedules: "Hình Thức Làm Việc"/"Thời Gian Làm Việc" (CORE_FIELD_MANIFEST.
  // HR_ONBOARDING/HR_PROFILE, optionsKey) — cùng lý do contractTypes/carTypes ở trên: từ khi cho sửa
  // danh sách lựa chọn qua màn Biểu Mẫu (chỉ Admin), ghi trực tiếp POST /api/data/<key> phải khoá lại
  // đúng độ mở của màn đó, không mở cho mọi tài khoản đã đăng nhập.
  'employmentTypes', 'workSchedules',
  // internalNewsCategories/internalShareCategories: "chuyên đề" cho Nhịp Sống HCRC/Góc Chia Sẻ (module
  // Truyền Thông Nội Bộ) — cùng lý do submissionTypes ở trên, quyết định trực tiếp giá trị postCategory
  // hợp lệ khi tạo bài (xem createValidation.js internalPosts.extraValidate).
  'internalNewsCategories', 'internalShareCategories',
  // itTicketCategories: "Danh Mục" của ô Yêu Cầu Hỗ Trợ IT (CORE_FIELD_MANIFEST.IT_TICKET, optionsKey) —
  // cùng lý do contractTypes/carTypes ở trên: từ khi cho sửa danh sách lựa chọn qua màn Biểu Mẫu (chỉ
  // Admin), ghi trực tiếp POST /api/data/itTicketCategories phải khoá lại đúng độ mở của màn đó.
  'itTicketCategories',
  // submissionPriorities/carPurposes/hrFeedbackCategories/meetingRooms/itRenewalCategories: đợt audit
  // "form-fields-6" — 5 danh mục MỚI cùng khuôn contractTypes/carTypes/itTicketCategories ở trên, mỗi
  // danh mục chỉ có màn sửa dành cho Admin (Biểu Mẫu với 3 cái optionsKey đầu, chính module Đặt Phòng
  // Họp/Gia Hạn Dịch Vụ CNTT với 2 cái sau) — ghi trực tiếp POST /api/data/<key> phải khoá lại đúng độ
  // mở đó, không mở cho mọi tài khoản đã đăng nhập.
  'submissionPriorities', 'carPurposes', 'hrFeedbackCategories', 'meetingRooms', 'itRenewalCategories',
  // carVehicleTypes/carTaxiCompanies: danh mục "Loại Xe Cụ Thể"/"Hãng Taxi" (Đăng Ký Xe > Phần Dành Cho
  // Phòng Hành Chính) — chỉ có màn quản lý dành cho Admin (tab "🗂️ Quản Lý Danh Mục"), cùng lý do
  // stores/jobTitles ở dưới — không mở cho mọi tài khoản đã đăng nhập.
  'carVehicleTypes', 'carTaxiCompanies',
  // carEvaluationIssues: danh mục "Điều gì cần thay đổi?" (Đăng Ký Xe > Đánh Giá Chuyến, chỉ hiện khi
  // đánh giá 1-4 sao) — cùng lý do carVehicleTypes/carTaxiCompanies ở trên, chỉ Admin (tab "🗂️ Quản Lý
  // Danh Mục") mới sửa được.
  'carEvaluationIssues',
  // priceZones: danh mục "Vùng Giá Áp Dụng" (Hỗ Trợ IT > Phê Duyệt Giá, sub-tab Bán Lẻ) — cùng lý do
  // trên, chỉ Admin (tab "🗂️ Quản Lý Danh Mục") mới sửa được.
  'priceZones',
  // Người phụ trách nhận thông báo hết hạn hợp đồng theo phòng ban (xem jobs/contractExpiryReminder.js)
  // — cùng khuôn quản trị như emailConfig ở trên, không phải danh sách hiển thị thuần.
  'contractExpiryDeptContacts',
  // approvalEmailConfig: bật/tắt email thông báo phê duyệt theo từng phân hệ (màn Quản Trị → "🔔 Thông
  // Báo Email Phê Duyệt") — cùng khuôn quản trị như emailConfig ở trên. Không chứa bí mật nào (chỉ
  // true/false theo module/sự kiện) nên KHÔNG cần sanitize khi đọc như emailConfig/externalApiKeys —
  // mọi người đã đăng nhập vẫn ĐỌC được nguyên vẹn (client cần tra cứu giá trị này trước khi quyết định
  // gửi email ở notifyRecipientsByEmail(), xem public/js/core.js), chỉ GHI mới bị khoá admin-only.
  'approvalEmailConfig',
  // formTemplates (cấu hình trường tuỳ biến bắt buộc/không bắt buộc cho từng module), deptAbbrs/
  // docCatAbbrs (quy ước viết tắt dùng để sinh Mã Tài Liệu), uploadFileTypeConfig (định dạng file cho
  // phép tải lên theo từng module) — cả 4 chỉ có màn sửa trong dropdown "Hệ Thống" (setSystemSubTab()
  // ở index.html chặn !admin cho toàn bộ 4 sub-tab này) nhưng trước đây bị BỎ SÓT khỏi danh sách này,
  // khiến bất kỳ tài khoản đã đăng nhập nào cũng ghi trực tiếp được qua POST /api/data/<key>.
  'formTemplates', 'deptAbbrs', 'docCatAbbrs', 'uploadFileTypeConfig', 'uploadSizeLimitConfig',
  // sensitiveKeywords: dữ liệu cấu hình CHÍNH SÁCH kiểm duyệt bình luận (Truyền Thông Nội Bộ), không
  // phải danh sách nhãn hiển thị thuần như jobTitles/trainingCategories — chỉ admin mới sửa được danh
  // sách từ khoá quét (xem defaults.js + lib/recordActions.js scanCommentForSensitiveContent()).
  'sensitiveKeywords',
  // vppExcludedJobTitles/workflowParticipatingDepts (khối 17 "Nhóm Quyền Đặc Biệt"): cấu hình quản trị,
  // chỉ sửa được ở màn Phân Quyền (admin) — xem defaults.js.
  // workflowParticipatingPositions ("Vị Trí Tham Gia Quy Trình", cùng khối 17 — xem defaults.js): danh
  // mục cặp (jobTitle,dept) độc lập dùng cho bước duyệt "Theo vị trí" — cùng độ mở với 2 key ngay trên.
  // workflowParticipatingDeptGroups: bản THAY THẾ nhiều-nhóm của workflowParticipatingDepts (10/2026) —
  // cùng độ mở, chỉ sửa được ở màn Phân Quyền (admin).
  'vppExcludedJobTitles', 'workflowParticipatingDepts', 'workflowParticipatingPositions',
  'workflowParticipatingDeptGroups',
  // vppParticipatingDepts ("Phòng Ban Tham Gia VPP", 11/2026 — xem defaults.js): cùng độ mở với
  // vppExcludedJobTitles ngay trên, chỉ sửa được ở màn Phân Quyền (admin).
  'vppParticipatingDepts',
  // workflowParticipatingDeptGroupsMigrated: cờ nội bộ 1-lần cho migrateWorkflowParticipatingDeptGroups()
  // (seedDefaults.js) — không có màn hình nào cần client ghi tay, cùng khuôn diskSpaceMonitorState ở dưới.
  'workflowParticipatingDeptGroupsMigrated',
  // pwaShortcutModules: cấu hình "Phím Tắt PWA", chỉ admin sửa được ở màn Hệ Thống → Quản Trị — xem
  // defaults.js + routes/pwaManifest.js.
  'pwaShortcutModules',
  // itPriceMasterLists: Mẫu Giá (khuôn cột đại diện định dạng bảng giá bên mua hàng gửi tại 1 thời
  // điểm, KHÔNG còn dữ liệu giá thật) — chỉ Admin quản lý, không mở cho itManage như
  // canManageItSupport() vẫn dùng ở nơi khác của module Hỗ Trợ IT — xem defaults.js.
  'itPriceMasterLists',
  // uniformCatalog: Danh Mục Đồng Phục (tên + size khả dụng, Phase 2 có thêm SKU per (tên,size) — xem
  // backfillUniformSkuCodes() ở lib/recordActions.js) — quyết định trực tiếp những gì được phép phân
  // bổ/cấp phát ở module Đồng Phục (xem sanitizeUniformItems() ở lib/createValidation.js). Vẫn nằm
  // trong ADMIN_ONLY_KEYS (chặn user thường) nhưng gate GHI thực tế RỘNG HƠN các key khác ở đây — mở
  // thêm cho uniformManage (Hành Chính), xem isCurrentlyAdminOrUniformManage() bên dưới.
  'uniformCatalog',
  // stores/jobTitles: cùng lỗ hổng đã vá trước đây cho contractTypes/carTypes ở trên — trước đây BỊ BỎ
  // SÓT khỏi ADMIN_ONLY_KEYS dù màn quản lý 2 danh mục này (renderStoreList()/renderJobTitleList(), tab
  // "🗂️ Quản Lý Danh Mục") chỉ hiện cho admin, khiến bất kỳ tài khoản đã đăng nhập nào cũng ghi trực
  // tiếp được qua POST /api/data/stores|jobTitles. Đổi tên (rename, có cascade) đi qua route riêng
  // POST /api/admin/renameCatalogEntry (routes/adminCatalog.js), cũng gate isCurrentlyAdmin() y hệt.
  // storeJobTitles: danh mục MỚI (mục 4a, Chức Danh Siêu Thị) — cùng lý do, panel CRUD chỉ hiện cho admin.
  'stores', 'jobTitles', 'storeJobTitles',
  // storeTypes (10/2026): map phân loại Siêu Thị/Cửa Hàng cho từng tên trong 'stores' — panel gán ngay
  // trong màn Quản Lý Danh Mục Siêu Thị (chỉ admin), cùng lý do khoá ghi như 'stores' ở trên.
  'storeTypes',
  // storeExternalCodes (bổ sung sau Phase 1 MVP Kiểm Soát Hàng Hóa, 11/2026): map "Mã Điểm" API Tồn Kho
  // BRGMART cho từng tên trong 'stores' — cùng khuôn/lý do khoá ghi như 'storeTypes' ở trên (gán tay ở
  // màn Quản Lý Danh Mục Siêu Thị, chỉ admin). routes/shelfStock.js (GET /system-inventory) đọc map này
  // qua getAppDataValue() (đọc trực tiếp, KHÔNG qua route này) để tự tra maDiem theo dept người gọi.
  'storeExternalCodes',
  // hoLocationCodes (v32.94): { <địa điểm HO>: <mã chấm công> } — gán ở cùng màn Danh Mục Siêu Thị.
  'hoLocationCodes',
  // nganhHangCatalog (10/2026, đợt "Ngành Hàng"): danh mục nguồn cho ô "🏷️ Ngành Hàng Áp Dụng" (form đề
  // xuất Bán Buôn) + cột "🏷️ Ngành Hàng Phụ Trách" (màn cấu hình người duyệt) — panel CRUD/Excel chỉ hiện
  // cho admin (Hệ Thống > ⚙️ Quản Trị > 🗂️ Quản Lý Danh Mục), cùng lý do khoá ghi như 'stores' ở trên.
  'nganhHangCatalog',
  // depts/cats/licenseTypes/trainingCategories/contractTypeAbbrs: NỐT 5 danh mục còn lại của tab
  // "🗂️ Quản Lý Danh Mục" (chỉ hiện cho admin — cùng panel với stores/jobTitles/storeJobTitles vừa
  // khoá ở trên) nhưng vẫn BỊ BỎ SÓT khỏi danh sách này, nên bất kỳ tài khoản đã đăng nhập nào cũng
  // ghi đè/xoá trắng được qua POST /api/data/<key>. Không phải "danh sách nhãn hiển thị thuần" như
  // tưởng: depts là XƯƠNG SỐNG phạm vi phòng ban của TOÀN BỘ app (dropdown chọn phòng ban, kiểm tra
  // scopeAllows, cấu hình quy trình theo phòng ban, sinh mã tài liệu qua deptAbbrs) — xoá trắng depts
  // là làm hỏng mọi module cùng lúc; cats chi phối sinh Mã Tài Liệu (docCatAbbrs) + phân loại tài
  // liệu; contractTypeAbbrs chi phối sinh Mã Hợp Đồng (generateContractCode()); trainingCategories/
  // licenseTypes là danh mục nguồn của module Đào Tạo/Giấy Phép.
  //
  // LƯU Ý licenseTypes: uploadLicense() ở public/index.html trước đây TỰ HỌC loại giấy phép mới gõ
  // bằng chính đường này (append vào DB.licenseTypes + syncStorage('licenseTypes') = ghi đè NGUYÊN
  // mảng), tức là 1 người dùng thường vẫn cần ghi được key này. Tính năng đó KHÔNG mất: bước lưu
  // chuyển hẳn về server, ở đúng luồng tạo giấy phép và CHỈ THÊM 1 giá trị đã làm sạch vào cuối danh
  // mục (learnLicenseType(), routes/create.js) — không dựng lại được khả năng ghi đè/xoá trắng cả
  // danh mục. Admin vẫn thêm/bớt/dọn danh mục ở màn Quản Lý Danh Mục qua đúng route này như trước.
  'depts', 'cats', 'licenseTypes', 'trainingCategories', 'contractTypeAbbrs',
  // jobGrades/resignationReasons/disciplinaryTypes (10/2026) — 3 danh mục MỞ mới (Cấp Bậc/Lý Do Nghỉ
  // Việc/Loại Kỷ Luật, xem defaults.js), cùng lý do khoá ghi như depts/jobTitles ở trên: panel CRUD chỉ
  // hiện cho admin (tab "🗂️ Quản Lý Danh Mục").
  'jobGrades', 'resignationReasons', 'disciplinaryTypes',
  // jobTitleGradeDefaults (10/2026, "Chức Danh ↔ Cấp Bậc" gợi ý mặc định) — cùng lý do khoá ghi như
  // jobGrades ngay trên: panel CRUD chỉ hiện cho admin (tab "🗂️ Quản Lý Danh Mục").
  'jobTitleGradeDefaults',
  // legalEntities/specialLaborStatuses/currentWorkStatusDetails/nationalIdIssuePlaces (10/2026, mẫu
  // Excel 90 trường "Template_Quan_ly_ho_so_nhan_su") — 4 danh mục MỞ mới, cùng lý do khoá ghi như
  // jobGrades/resignationReasons/disciplinaryTypes ngay trên: panel CRUD chỉ hiện cho admin.
  'legalEntities', 'specialLaborStatuses', 'currentWorkStatusDetails', 'nationalIdIssuePlaces',
  // educationDegrees (10/2026, báo cáo rà soát mẫu Excel mới) — cùng lý do khoá ghi như 7 danh mục trên.
  'educationDegrees',
  // relationshipTypes/nationalities/contractAmendmentTypes/contractTerminationReasons (11/2026, rà soát
  // "trường có nút select nhưng đang để nhập tay") — cùng lý do khoá ghi như các danh mục trên: panel
  // CRUD chỉ hiện cho admin (tab "🗂️ Quản Lý Danh Mục").
  'relationshipTypes', 'nationalities', 'contractAmendmentTypes', 'contractTerminationReasons',
  // maritalStatuses (11/2026, "đưa luôn Tình trạng hôn nhân vào danh mục") — cùng lý do khoá ghi như
  // các danh mục ngay trên.
  'maritalStatuses',
  // laborContractTypes (11/2026, "Loại HĐLĐ" tự cấu hình, dùng chung hrProcesses.plannedContractType +
  // laborContracts.contractType — xem defaults.js) — cùng lý do khoá ghi như các danh mục ngay trên:
  // panel CRUD chỉ hiện cho admin (tab "🗂️ Quản Lý Danh Mục"). assertLaborContractTypesSafeToSave()
  // (lib/createValidation.js) chặn thêm việc xoá mã hệ thống/loại đang dùng dù admin ghi trực tiếp qua
  // route generic.
  'laborContractTypes',
  // deptGroups (10/2026, "Khối/Ban") — nhóm cha của Phòng Ban, cùng lý do khoá ghi như depts/stores ở
  // trên: panel CRUD chỉ hiện cho admin (tab "🗂️ Quản Lý Danh Mục").
  'deptGroups',
  // positionTypes ("Vị Trí Làm Việc", 10/2026 — danh mục MỞ thay cho 2 giá trị cứng HO/STORE, xem
  // defaults.js) — cùng lý do stores/jobTitles ở trên, panel CRUD chỉ hiện cho admin (Quản Lý Danh Mục).
  'positionTypes',
  // externalApiKeys: API key cấp cho ứng dụng ngoài xác thực tài khoản HCRC (xem lib/externalAuth.js) —
  // quản lý qua routes/externalAuthAdmin.js (tạo/thu hồi có audit, sinh key/hash server-side), route
  // này chỉ còn là đường lùi ghi thô admin-only (khớp tiền lệ itPriceMasterLists/emailConfig). READ qua
  // GET /api/data bị ẩn HOÀN TOÀN với non-admin (không riêng lọc field bí mật) — xem
  // sanitizeExternalApiKeys() bên dưới.
  // attendanceClockApiKeys: cùng khuôn externalApiKeys ngay trên — key RIÊNG cho máy chấm công vật lý
  // (Công & Phép, xem lib/attendance.js), quản lý qua routes/attendanceClockAdmin.js. Ẩn hoàn toàn với
  // non-admin qua GET /api/data — xem sanitizeAttendanceClockApiKeys() bên dưới.
  'externalApiKeys', 'attendanceClockApiKeys',
  // payrollRateConfig: % BHXH/BHYT/BHTN, biểu thuế TNCN, trần đóng BHXH, ngày công chuẩn (Nhân Sự >
  // Lương, xem lib/payroll.js) — sửa qua route RIÊNG PUT /api/payroll/rate-config (cho phép cả
  // hrPayrollManage, không chỉ admin), route này chỉ còn là đường lùi ghi thô admin-only, chặn user
  // thường tự đổi % bảo hiểm/thuế để lương tính sai.
  'payrollRateConfig',
  // diskSpaceMonitorState: PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2 — state nội bộ do
  // jobs/diskSpaceMonitor.js tự quản lý (thời điểm cảnh báo hết dung lượng đĩa gần nhất), không có màn
  // hình nào cần client ghi tay — trước đây bất kỳ ai đã đăng nhập cũng ghi được để ỉm/spam cảnh báo.
  'diskSpaceMonitorState',
  // deptCodeMap: PHÁT HIỆN THIẾU ở đợt re-audit lần 3 (cùng lớp lỗi với itPriceWholesaleStoreMixedApprovalRules
  // đã vá) — object {<tên bộ phận>: <mã bộ phận>} do SERVER TỰ quản lý (ensureDeptCode(), routes/employeeProfile.js,
  // ghi qua withLockedAppDataValue() khi xuất Excel Hồ Sơ Nhân Sự), KHÔNG có màn hình nào cho client ghi
  // tay qua đây — trước đây bất kỳ tài khoản đã đăng nhập nào cũng ghi đè được qua
  // POST /api/data/deptCodeMap, làm sai lệch cột "Mã bộ phận" ở file Excel xuất chính thức + logic tự
  // sinh mã mới (generateDeptCode() dedup theo Object.values(deptCodeMap)).
  'deptCodeMap'
]);

// ===== Nhật ký hệ thống SERVER-SIDE cho thao tác quản trị nhạy cảm (đợt audit chuyên sâu cụm "Hệ
// Thống/Admin/Cấu Hình", mức Cao) =====
// LỖI ĐÃ VÁ: routes/data.js TRƯỚC ĐÂY không ghi BẤT KỲ dòng nhật ký nào — toàn bộ "Nhật ký hệ thống"
// của các thao tác quản trị (đổi quyền/đổi nhóm của 1 người, xoá nhóm phê duyệt, đổi cấu hình SMTP/API
// dsmart16, đổi quy trình duyệt...) đều do CHÍNH client tự nguyện gọi POST /api/log sau khi lưu. Hệ
// quả: (1) mọi thao tác gọi thẳng API (bỏ qua giao diện) không để lại dấu vết nào; (2) ngược lại client
// vẫn ghi được log "SUCCESS" cho 1 thao tác mà server ĐÃ TỪ CHỐI. Nay ghi log NGAY tại điểm ghi CSDL
// thật, SAU KHI chắc chắn lưu thành công — độc lập hoàn toàn với việc client có tự ghi hay không (2
// dòng log cho cùng 1 thao tác qua giao diện là CHẤP NHẬN ĐƯỢC và có chủ đích: dòng của client mô tả
// nghiệp vụ chi tiết hơn, dòng của server là bằng chứng không thể bỏ qua/giả mạo).
const ADMIN_SENSITIVE_KEYS = new Set([
  // Người dùng & phân quyền
  'users', 'permGroups',
  // Nhóm/Cấp phê duyệt (Văn Bản Trình + Hợp Đồng)
  'submissionApprovalGroups', 'submissionApprovalLevels', 'contractApprovalGroups', 'contractApprovalLevels',
  // Cấu hình quy trình duyệt (mẫu bước + gán người duyệt theo phòng ban/loại/mức)
  'workflows', 'quickApplyConfigs', 'deptWorkflows', 'submissionDeptWorkflows', 'submissionTypeDeptWorkflows',
  'carDeptWorkflows', 'officeBuyDeptWorkflows', 'officeFixDeptWorkflows', 'vppDeptWorkflows',
  'contractApprovalDeptWorkflows', 'contractTypeApprovalDeptWorkflows', 'contractManageDeptWorkflows', 'paymentDeptWorkflows', 'budgetDeptWorkflows',
  'budgetApprovedDeptWorkflows', 'meetingDeptWorkflows', 'deptViewScopeConfig',
  'itPriceDeptWorkflows', 'itPriceTierWorkflows',
  'operationOrderStoreTierWorkflows', 'operationOrderHOTierWorkflows', 'operationOrderStoreMixedApprovalRules',
  // itPriceWholesaleStoreMixedApprovalRules: LỖI ĐÃ VÁ (re-audit lần 5, mức TB) — cùng khuôn/cùng mức
  // nhạy cảm với operationOrderStoreMixedApprovalRules ngay trên (cấu hình người duyệt giá Bán Buôn) —
  // TRƯỚC ĐÂY bị bỏ sót khỏi ADMIN_SENSITIVE_KEYS dù đã nằm trong ADMIN_ONLY_KEYS: đổi người duyệt giá ở
  // đây không để lại dòng nhật ký hệ thống nào nếu gọi thẳng API (bỏ qua giao diện).
  'itPriceWholesaleStoreMixedApprovalRules',
  // Tích hợp/bí mật + nhóm quyền đặc biệt
  'emailConfig', 'approvalEmailConfig', 'operationOrderApiConfig', 'inventoryApiConfig', 'shelfThresholdDigestSchedule', 'shelfReconDigestSchedule', 'externalApiKeys', 'attendanceClockApiKeys',
  'vppExcludedJobTitles', 'workflowParticipatingDepts', 'workflowParticipatingPositions', 'workflowParticipatingDeptGroups',
  'vppParticipatingDepts',
  // Cấu hình ảnh hưởng toàn hệ thống (tệp tải lên/lương/chính sách kiểm duyệt)
  'uploadFileTypeConfig', 'uploadSizeLimitConfig', 'payrollRateConfig', 'sensitiveKeywords'
]);

// Fire-and-forget: lỗi ghi log KHÔNG được phép làm hỏng thao tác chính đã lưu thành công (cùng khuôn
// logHrProfileAction() ở routes/employeeProfile.js).
function logAdminSensitiveDataWrite(req, key) {
  if (!ADMIN_SENSITIVE_KEYS.has(key)) return;
  const size = Array.isArray(req.body) ? `${req.body.length} mục` : 'cấu hình';
  insertSystemLog({
    username: req.freshUser?.username || req.user?.username,
    fullName: req.freshUser?.name || req.user?.username,
    ipAddress: req.ip,
    module: 'CONFIG',
    actionType: 'ADMIN_DATA_WRITE',
    targetObject: key,
    description: `Ghi đè collection quản trị "${key}" (${size}) qua POST /api/data/${key}`,
    status: 'SUCCESS'
  }).catch(e => console.error(`Lỗi ghi nhật ký hệ thống (POST /api/data/${key}):`, e.message));
}

// Các collection KHÔNG phải admin-only nhưng cũng KHÔNG mở cho mọi tài khoản đã đăng nhập — mỗi key ở
// đây kèm 1 hàm kiểm tra quyền RIÊNG, hẹp đúng bằng độ mở của màn hình quản lý nó ở giao diện.
//
// meetingAttendeeTemplates ("Mẫu Danh Sách Tham Dự" dùng chung cho module Biên Bản Họp — xem
// saveMeetingAttendeeTemplate()/deleteMeetingAttendeeTemplate()/modal Quản Lý Mẫu ở public/index.html):
// trước đây key này KHÔNG nằm trong ADMIN_ONLY_KEYS và cũng không có gate nào khác, nên BẤT KỲ tài
// khoản đã đăng nhập nào (kể cả người không hề dùng module Biên Bản Họp) cũng ghi đè/xoá sạch được
// TOÀN BỘ mẫu dùng chung của cả công ty qua 1 lượt POST /api/data/meetingAttendeeTemplates tự soạn.
// KHÔNG đưa vào ADMIN_ONLY_KEYS được: đây là dữ liệu dùng chung do CHÍNH những người lập/sửa biên bản
// tự soạn và chia sẻ cho nhau (tính năng cố ý mở cho người dùng thường), khoá lại chỉ-admin sẽ phá
// đúng tính năng đó. Gate đúng bằng quyền của module: minutesCreate (lập biên bản, xem
// canCreateMinutes()) hoặc minutesEdit (sửa biên bản, xem canEditMinutes() ở lib/recordActions.js).
// orgChartVersions (Nhân Sự > Cơ Cấu Tổ Chức v2 — cây có versioning, xem lib/orgChart.js): đường ghi
// CHÍNH THỨC là routes/orgChart.js (tự khoá dòng thật qua withLockedAppDataValue + validate node/cascade
// trước khi ghi) — gate ở đây CHỈ để phòng thủ nếu ai đó cố POST thẳng qua /api/data/orgChartVersions
// (client KHÔNG bao giờ gọi syncStorage('orgChartVersions') trực tiếp, luôn qua routes/orgChart.js).
// Đọc (GET /api/data) KHÔNG lọc riêng key này (giống hệt tiền lệ kpiEvaluatorConfig bản cũ — mở cho mọi
// tài khoản đã đăng nhập, không có gì bí mật hơn depts/jobTitles hiện cũng đã mở sẵn); độ mở XEM thật sự
// (ẩn/hiện UI + 403 khi gọi trực tiếp) nằm ở routes/orgChart.js requireView()/canAccessOrgChartModule()
// (core.js) — orgChartManage/nhanSuManage/kpiFlowConfigManage/admin.
const NON_ADMIN_GATED_KEYS = new Map([
  ['meetingAttendeeTemplates', {
    allow: (perms) => !!(perms?.admin || perms?.minutesCreate || perms?.minutesEdit),
    error: 'Chỉ người có quyền Lập/Sửa Biên Bản Họp mới được sửa mẫu danh sách tham dự dùng chung'
  }],
  // KHÔNG còn admin bypass (11/2026, mở rộng "Nhân Sự" — xem canManageHrFeedback() ở lib/recordActions.js)
  // — phải khớp đúng routes/orgChart.js::canManageTree().
  ['orgChartVersions', {
    allow: (perms) => !!(perms?.orgChartManage),
    error: 'Chỉ người có quyền Quản Lý Cơ Cấu Tổ Chức mới được sửa — vui lòng dùng đúng màn "Cơ Cấu Tổ Chức"'
  }],
  // orgChartDiagramNodes (11/2026, cây Phòng Ban/Siêu Thị RIÊNG cho tab "🖼️ Cây Sơ Đồ Tổ Chức" — xem
  // lib/orgChartDiagramTree.js) — KHÁC HẲN orgChartVersions (tách biệt hoàn toàn theo yêu cầu người
  // dùng) nhưng cùng rủi ro/đường ghi chính thức (routes/orgChart.js), gate ở đây cùng khuôn phòng thủ.
  ['orgChartDiagramNodes', {
    allow: (perms) => !!(perms?.orgChartManage),
    error: 'Chỉ người có quyền Quản Lý Cơ Cấu Tổ Chức mới được sửa — vui lòng dùng đúng màn "Cơ Cấu Tổ Chức"'
  }],
  // hrTaskTemplates: danh mục checklist chuẩn Onboarding/Offboarding (Nhân Sự) — sửa được ở màn quản trị
  // riêng (module-hrlifecycle.js), lưu nguyên khối (không qua CRUD record thường) cùng khuôn
  // meetingAttendeeTemplates/kpiEvaluatorConfig ở trên — KHÔNG dùng ADMIN_ONLY_KEYS vì
  // hrTaskTemplateManage (không phải chỉ admin) cũng được sửa danh mục này.
  // KHÔNG còn admin bypass (11/2026, mở rộng "Nhân Sự" — xem canManageHrFeedback() ở lib/recordActions.js).
  ['hrTaskTemplates', {
    allow: (perms) => !!(perms?.hrTaskTemplateManage),
    error: 'Chỉ người có quyền Quản Lý Checklist Mẫu (Nhân Sự) mới được sửa danh mục này'
  }],
  // shiftTemplates/publicHolidays/attendanceHoConfig: 3 danh mục cấu hình của Công & Phép (Phần E, xem
  // lib/attendance.js) — chỉ Nhân Sự (hrAttendanceManage) sửa ở "Công & Phép > Cấu Hình". Từ v33.32 quản lý siêu thị
  // (hrShiftRosterManage) không còn sửa được shiftTemplates, chỉ chọn ca đã giao cho siêu thị mình.
  ['shiftTemplates', {
    allow: (perms) => !!(perms?.admin || perms?.hrAttendanceManage),
    error: 'Chỉ Nhân Sự (quyền Quản Lý Chấm Công) mới được tạo, sửa mẫu ca. Siêu thị chỉ chọn ca đã được giao để phân lịch'
  }],
  ['publicHolidays', {
    allow: (perms) => !!(perms?.admin || perms?.hrAttendanceManage),
    error: 'Chỉ người có quyền Quản Lý Chấm Công (Nhân Sự) mới được sửa danh mục ngày lễ'
  }],
  ['attendanceHoConfig', {
    allow: (perms) => !!(perms?.admin || perms?.hrAttendanceManage),
    error: 'Chỉ người có quyền Quản Lý Chấm Công (Nhân Sự) mới được sửa cấu hình giờ hành chính'
  }],
  // hrProfileManagerVisibleFields/hrProfileSelfVisibleFields: LỖI ĐÃ VÁ (11/2026, rà soát bảo mật
  // chuyên sâu lần 2, mức Cao) — 2 key cấu hình "field nhạy cảm nào được quản lý trực tiếp/chính chủ
  // xem" (xem SENSITIVE_FIELDS/sanitizeManagerVisibleFields()/sanitizeSelfVisibleFields() ở
  // lib/employeeProfile.js) trước đây hoàn toàn KHÔNG có trong ADMIN_ONLY_KEYS lẫn NON_ADMIN_GATED_KEYS
  // — route generic này không gate quyền gì cho 2 key đó, nghĩa là BẤT KỲ tài khoản đã đăng nhập đều tự
  // thêm field nhạy cảm (CCCD/tài khoản ngân hàng/lương...) vào danh sách "được xem" rồi tự mở khoá xem
  // hồ sơ người khác qua GET /api/hr-profile — trong khi route CHÍNH THỨC (PUT /manager-field-config,
  // PUT /self-field-config ở routes/employeeProfile.js) đã gác đúng bằng requireProfileManage
  // (canManageProfiles() = chỉ hrProfileManage, KHÔNG admin bypass — khớp đúng tiền lệ "mở rộng Nhân
  // Sự" các quyền khác trong module này). Gate ở đây khớp Y NGUYÊN canManageProfiles() để không mở rộng
  // quyền ngoài ý định; sanitize giá trị ghi bằng ĐÚNG 2 hàm sanitizeManagerVisibleFields()/
  // sanitizeSelfVisibleFields() đã có sẵn (xem nhánh "if (key === ...)" ngay dưới router.post) để không
  // ai lợi dụng route generic này ghi field KHÔNG thuộc SENSITIVE_FIELDS hoặc dữ liệu không phải mảng.
  ['hrProfileManagerVisibleFields', {
    allow: (perms) => !!(perms?.hrProfileManage),
    error: 'Chỉ người có quyền Quản Lý Hồ Sơ Nhân Sự mới được sửa cấu hình field quản lý trực tiếp được xem'
  }],
  ['hrProfileSelfVisibleFields', {
    allow: (perms) => !!(perms?.hrProfileManage),
    error: 'Chỉ người có quyền Quản Lý Hồ Sơ Nhân Sự mới được sửa cấu hình field chính chủ được xem'
  }]
]);

// itPriceMasterLists giờ chỉ còn là khuôn CỘT (columns[], không còn dữ liệu giá thật — xem
// lib/priceFileParser.js parsePriceTemplateColumns()), nhẹ và không nhạy cảm nên KHÔNG cần strip khi
// trả về qua GET /api/data nữa (khác thiết kế cũ khi còn mang hàng nghìn dòng items[] thật).

router.use(requireAuth, blockIfMustChangePassword);

// Không bao giờ trả field mật khẩu (dù đã hash) ra ngoài — kể cả cho user đã đăng nhập, kể cả admin.
// Trình duyệt không cần giá trị này để làm bất cứ việc gì (đăng nhập/đổi mật khẩu đều qua API riêng).
// Cũng bỏ luôn failedLoginAttempts/lockedUntil (lib/loginAttempts.js) — GET /api/data trả nguyên mảng
// "users" cho MỌI người đã đăng nhập (không riêng admin), nên 2 field này trước đây vô tình để lộ cho
// bất kỳ nhân viên nào biết đồng nghiệp nào đang bị khoá tài khoản/bị dò mật khẩu — front-end không hề
// đọc dùng 2 field này ở đâu cả nên bỏ hẳn, không ảnh hưởng tính năng. mustChangePassword GIỮ LẠI vì
// màn quản lý người dùng (admin) có hiện badge "Chưa đổi mật khẩu tạm" dựa trên đúng field này.
// webauthnCredentials/webauthnUserId cùng lý do — cũng lộ cho MỌI người đã đăng nhập (dù publicKey/
// counter tự thân không phải bí mật, đây vẫn là nhiều dữ liệu hơn mức cần cho 1 trang danh sách người
// dùng), trong khi front-end không đọc dùng ở đâu ngoài 2 route riêng (GET/DELETE
// /api/auth/webauthn/credentials[/:username]) đã tự tra DB, không phụ thuộc field này trong DB.users.
// totpSecretEnc/totpBackupCodeHashes (lib/totp.js) cùng khuôn — bí mật TOTP (dù đã mã hoá) và hash mã
// khôi phục không có lý do gì để lộ cho MỌI người đã đăng nhập; totpEnabled (boolean, cần hiện badge
// "Chưa thiết lập 2FA" ở màn quản lý người dùng) vẫn GIỮ LẠI vì không destructure field này ra.
// sessionVersion (đếm phiên đăng nhập hợp lệ, lib/auth.js requireAuth so payload.sv — routes/auth.js
// tăng ở login/logout/đổi mật khẩu-PIN/gỡ TOTP-WebAuthn, xem prepareUsersForSave() bên dưới) cùng khuôn
// — front-end không đọc/hiển thị field này ở bất kỳ đâu, và để lộ nguyên giá trị còn khiến bản chụp
// DB.users trên trình duyệt lệch khỏi CSDL bất cứ khi nào có người đăng nhập lại (kể cả không phải
// admin nào can thiệp) — xem chú thích đầy đủ tại điểm ép record.sessionVersion trong prepareUsersForSave().
// activeSessions (11/2026, hỗ trợ N phiên đồng thời — xem lib/auth.js/routes/auth.js
// grantSessionAfterLogin()) cùng khuôn sessionVersion — danh sách jti/thời điểm nội bộ, front-end không
// đọc/hiển thị gì từ đây, bỏ hẳn tránh lệch bản chụp trình duyệt mỗi khi có người đăng nhập/đăng xuất ở
// thiết bị khác.
function stripPasswords(users) {
  if (!Array.isArray(users)) return users;
  return users.map(({ pass, password, pinHash, failedLoginAttempts, lockedUntil, webauthnCredentials, webauthnUserId, totpSecretEnc, totpBackupCodeHashes, sessionVersion, activeSessions, dashboardShortcuts, ...rest }) => rest);
}

// Không bao giờ trả mật khẩu SMTP đã mã hoá (smtpPassEnc, xem lib/emailCrypto.js) ra ngoài — kể cả
// cho admin. GET /api/data trả nguyên "emailConfig" cho MỌI người đã đăng nhập (không riêng admin,
// khớp đúng lý do đã strip mật khẩu user ở stripPasswords() trên), và ngay cả route admin-only đọc
// riêng key này cũng không cần giá trị đã mã hoá cho bất kỳ mục đích hiển thị nào (admin chỉ cần biết
// "đã cấu hình tài khoản hay chưa" — hasSmtpAuth, không cần thấy lại giá trị cũ để sửa, cùng quy ước
// "write-only" như mật khẩu đăng nhập: để trống ô khi Sửa = giữ nguyên).
function sanitizeEmailConfig(emailConfig) {
  if (!emailConfig || typeof emailConfig !== 'object') return emailConfig;
  const { smtpPassEnc, graphClientSecretEnc, ewsPassEnc, ...rest } = emailConfig;
  return {
    ...rest,
    hasSmtpAuth: !!(emailConfig.smtpAuthEnabled && emailConfig.smtpUser && smtpPassEnc),
    // Cùng khuôn hasSmtpAuth ở trên — Client Secret (Microsoft Graph API) cũng write-only, chỉ trả
    // có/không đã cấu hình, không bao giờ trả lại giá trị đã mã hoá ra ngoài.
    hasGraphAuth: !!(emailConfig.graphTenantId && emailConfig.graphClientId && graphClientSecretEnc),
    // Mật khẩu mailbox (Exchange EWS, 10/2026) cũng write-only theo cùng quy ước trên.
    hasEwsAuth: !!(emailConfig.ewsUrl && emailConfig.ewsMailboxUser && ewsPassEnc)
  };
}

// externalApiKeys: ẨN HOÀN TOÀN với người không phải admin (mảng rỗng, không riêng lọc field bí mật
// như emailConfig/users ở trên) — nhân viên thường không có lý do gì cần biết danh sách key tích hợp
// ngoài tồn tại. Với admin, vẫn không bao giờ trả keyHash (bcrypt) ra ngoài — màn quản lý (xem
// routes/externalAuthAdmin.js) chỉ cần keyPrefix để nhận diện, không cần giá trị hash cho bất kỳ mục
// đích hiển thị nào.
function sanitizeAttendanceClockApiKeys(list, isAdmin) {
  if (!isAdmin || !Array.isArray(list)) return [];
  return list.map(({ keyHash, ...rest }) => rest);
}

function sanitizeExternalApiKeys(list, isAdmin) {
  if (!isAdmin || !Array.isArray(list)) return [];
  return list.map(({ keyHash, ...rest }) => rest);
}

// operationOrderApiConfig.headerValueEnc (giá trị header xác thực gửi tới dsmart16, VD API key/Bearer
// token) — KHÔNG bao giờ trả ra ngoài, kể cả cho admin, cùng khuôn sanitizeEmailConfig() ở trên (chỉ
// cần biết "đã cấu hình hay chưa" qua hasHeaderValue, ô trên form luôn hiện trống khi Sửa).
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm — phát hiện độc lập ở cả cụm Vận Hành lẫn cụm Hệ Thống, mức
// Thấp/Trung bình): bí mật (headerValueEnc) vốn đã an toàn, NHƯNG phần còn lại
// (baseUrl/headerName/syncIntervalMinutes/lastSyncMessage...) trước đây phát cho MỌI tài khoản đã đăng
// nhập qua GET /api/data — lộ thông tin hạ tầng nội bộ (địa chỉ hệ thống dsmart16, tên header xác thực,
// thông điệp lỗi đồng bộ) cho người không có việc gì tới đó. Cả màn đọc/ghi cấu hình này đều là màn
// admin (sub-tab "Cấu Hình API", module-hethong-tabs.js) và ghi đã gác ADMIN_ONLY_KEYS — nay ẩn hẳn với
// người không phải admin, cùng khuôn sanitizeExternalApiKeys()/sanitizeAttendanceClockApiKeys() ở trên
// (trả rỗng thay vì lọc từng field). Client đọc `DB.operationOrderApiConfig = data.operationOrderApiConfig || {}`
// nên object rỗng là giá trị hợp lệ, không nơi nào khác đọc key này.
function sanitizeOperationOrderApiConfig(config, isAdmin) {
  if (!isAdmin) return {};
  if (!config || typeof config !== 'object') return config;
  const { headerValueEnc, ...rest } = config;
  return { ...rest, hasHeaderValue: !!headerValueEnc };
}

// inventoryApiConfig.apiKeyEnc (API Key BRGMART, mã hoá bằng lib/emailCrypto.js) — cùng khuôn write-only
// như operationOrderApiConfig.headerValueEnc ngay trên (chỉ trả hasApiKey, không bao giờ trả giá trị
// thật kể cả cho admin).
function sanitizeInventoryApiConfig(config, isAdmin) {
  if (!isAdmin) return {};
  if (!config || typeof config !== 'object') return config;
  const { apiKeyEnc, ...rest } = config;
  return { ...rest, hasApiKey: !!apiKeyEnc };
}

// isCurrentlyAdmin()/isCurrentlyAdminOrUniformManage(): chuyển sang lib/adminAuth.js (dùng chung với
// routes/adminCatalog.js, routes/storeCatalogImport.js) — xem chú thích đầy đủ ở đó. Re-fetch fresh từ
// DB (không tin JWT cache), khớp đúng cách routes/workflow.js, routes/create.js, routes/records.js đã làm.

// mergePermsServer()/mergeGroupsBasePermsServer() ĐÃ DỜI sang lib/permGroupMerge.js (11/2026, theo yêu
// cầu người dùng: "phân quyền theo chức danh") — để lib/hrProfilePositionAssign.js (điểm ghi "users"
// DUY NHẤT bỏ qua prepareUsersForSave() bên dưới, xem chú thích ở đó) cũng gọi được ĐÚNG 1 bộ hàm, không
// chép lại logic. Cùng file đó có thêm computeAutoMatchedGroupIds()/recomputeEffectivePerms() (khớp
// permGroup.jobTitles[] — chức năng MỚI) và sanitizePermGroupJobTitles(). Hành vi mergePermsServer()/
// mergeGroupsBasePermsServer() giữ NGUYÊN VẸN, chỉ đổi chỗ ở — PHẢI vẫn giữ giống hệt mergePerms()/
// mergeGroupsBasePerms() ở public/js/core.js nếu sửa 1 bên.
const {
  mergePermsServer, mergeGroupsBasePermsServer, computeAutoMatchedGroupIds, recomputeEffectivePerms, permOverridesForFirstAutoGroup, permOverridesAfterLeavingGroups,
  sanitizePermGroupJobTitles
} = require('../lib/permGroupMerge');

// Bắt buộc còn ít nhất 1 tài khoản perms.admin=true sau khi ghi — trước đây không có ràng buộc này ở
// bất kỳ đâu: xoá tài khoản "admin" mặc định khỏi mảng, hoặc chính 1 admin tự bỏ tick quyền admin của
// mình rồi lưu, đều được server chấp nhận vô điều kiện (chỉ cần người GỌI đang là admin tại thời điểm
// gọi) — khoá cứng toàn bộ màn Quản Trị cho TẤT CẢ mọi người vĩnh viễn, không có đường lùi qua giao
// diện hay khởi động lại server (seedDefaults() chỉ seed lại "users" nếu key CHƯA TỪNG tồn tại).
// "Còn admin" phải là còn admin ĐĂNG NHẬP ĐƯỢC — active===false bị requireAuth()/POST /api/auth/login
// chặn cứng (xem lib/auth.js), nên 1 bản ghi perms.admin=true nhưng active=false không giúp ích gì:
// vẫn không ai vào lại được màn Quản Trị. Trước đây chỉ xét perms.admin, cho phép 1 request tự soạn
// (bỏ qua nút "Khoá" ở UI, vốn chỉ chặn tự khoá chính mình ở CLIENT) đặt active:false cho chính admin
// duy nhất còn lại mà vẫn qua được kiểm tra này.
// "Vị Trí Kiêm Nhiệm" (u.secondaryPositions[]) — mảng {jobTitle,dept} BỔ SUNG cho 1 user, CHỈ dùng ở
// lib/positionApprovers.js để tính là approver "Theo vị trí" (xem chú thích ở đó) — KHÔNG phải chức
// danh/phòng ban chính thức (vẫn đúng 1 cặp u.jobTitle/u.dept như trước, không đổi). Sanitize hình dạng
// ở điểm ghi DUY NHẤT (giống các field admin-editable khác) — không bắt buộc phải khớp đúng 1 cặp có
// trong DB.workflowParticipatingPositions (danh mục có thể đổi sau lúc gán, giữ nguyên lựa chọn cũ
// tương tự approversByPosition[] khi 1 cặp bị xoá khỏi danh mục).
// dept RỖNG hợp lệ (BUG THẬT đã sửa, cùng đợt "chức danh không cần ghép phòng ban" — xem
// lib/positionApprovers.js::matchesPositionPair()) — chỉ jobTitle mới bắt buộc, dept optional (chức
// danh kiêm nhiệm kiểu "Tổng Giám Đốc" không gắn với 1 phòng ban cụ thể nào).
function sanitizeSecondaryPositions(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(p => p && typeof p.jobTitle === 'string' && typeof p.dept === 'string' && p.jobTitle.trim())
    .slice(0, 20)
    .map(p => ({ jobTitle: p.jobTitle.trim().slice(0, 200), dept: p.dept.trim().slice(0, 200) }));
}

// user.nghiepVuExtraKeys/reportExtraKeys (10/2026) — mở thêm TỪNG mục Nghiệp Vụ/tab Báo Cáo cụ thể
// ngoài phạm vi quyền module hiện có (xem module-nghiepvu.js/module-baocaoquantri.js) — chỉ dùng để
// HIỆN/ẨN mục trên nav phía client, không tự cấp thêm quyền xem dữ liệu thật nào (dữ liệu Báo Cáo vẫn
// luôn qua đúng filter*ForUser()/canView*() thật ở routes/reports.js, không đổi) — sanitize NHẸ hình
// dạng (mảng string) giống sanitizeSecondaryPositions(), không cần đối chiếu whitelist đúng key thật vì
// key lạ chỉ đơn giản không khớp mục nào, không mở ra rủi ro gì.
function sanitizeExtraKeys(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter(k => typeof k === 'string' && k.trim()).map(k => k.trim().slice(0, 60)))].slice(0, 50);
}

function assertAtLeastOneAdmin(users) {
  if (!(users || []).some(u => u.perms?.admin && u.active !== false)) {
    throw new HttpError(400, 'Không thể lưu: thao tác này sẽ khiến hệ thống không còn tài khoản nào có quyền Quản Trị Viên (Admin) đang hoạt động.');
  }
}

// Trước khi ghi collection "users": KHÔNG bao giờ lưu lại mật khẩu dạng plaintext.
// - Nếu admin để trống ô mật khẩu khi sửa user (form không còn hiển thị mật khẩu cũ) -> giữ
//   nguyên hash đang lưu của đúng user đó (khớp theo id), KHÔNG xoá/ghi đè thành rỗng.
// - Nếu admin nhập mật khẩu mới (chuỗi thường, tạo user mới hoặc reset mật khẩu cho user cũ) -> xác
//   minh đủ mạnh (cùng chuẩn với tự đổi mật khẩu ở PATCH /api/auth/me, xem lib/passwordPolicy.js —
//   trước đây đường này KHÔNG kiểm tra gì cả, admin có thể đặt mật khẩu 1 ký tự cho user khác), hash
//   lại bằng bcrypt, và đánh dấu mustChangePassword=true — mật khẩu admin gõ tạm chỉ có giá trị cho
//   LẦN ĐĂNG NHẬP ĐẦU, buộc chính user đó phải tự đổi lại ngay (xem lib/auth.js blockIfMustChangePassword),
//   giảm nguy cơ mật khẩu tạm/yếu tồn tại lâu dài không ai để ý.
// Cơ Cấu Tổ Chức: user.managerUsername — validate chống vòng lặp (assertNoManagerCycle()) giờ ở
// lib/recordViewScope.js (chuyển sang đó để dùng chung được với route hẹp
// POST /api/admin/org-chart/set-manager, xem routes/adminExport.js — trước đây chỉ định nghĩa cục bộ ở
// đây nên route hẹp không tái dùng được, phải tự viết lại logic).

async function prepareUsersForSave(incomingUsers, currentUsername) {
  // Chặn NGAY tại server việc tự khoá chính tài khoản đang gọi request — trước đây chỉ chặn ở JS
  // trình duyệt (toggleUserActive()), 1 request tự soạn gọi thẳng POST /api/data/users vẫn đặt được
  // active:false cho chính mình, kết hợp với assertAtLeastOneAdmin() (giờ đã xét active) có thể khoá
  // vĩnh viễn toàn bộ quyền Quản Trị nếu đây là admin duy nhất còn lại.
  if (currentUsername) {
    const self = (incomingUsers || []).find(u => u.username === currentUsername);
    if (self && self.active === false) {
      throw new HttpError(400, 'Không thể tự khoá (vô hiệu hoá) chính tài khoản đang đăng nhập.');
    }
  }
  const existing = (await getAppDataValue('users')) || [];
  const existingById = new Map(existing.map(u => [u.id, u]));
  // Quyền hiệu lực (perms) của user CÓ groupId PHẢI luôn tính từ quyền nhóm + permOverrides tại thời
  // điểm ghi — trước đây server tin nguyên field "perms" client gửi lên, cho phép 1 request tự soạn
  // gửi thẳng "perms" khác với quyền hiệu lực mà Nhóm/permOverrides của user đó lẽ ra phải ra (giao
  // diện luôn tự tính đúng nên hành vi sai này chỉ lộ ra khi gọi thẳng API).
  const permGroups = (await getAppDataValue('permGroups')) || [];
  // Validate "dept" khi THAY ĐỔI/GÁN MỚI (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu lần 2, Đợt 5, mức Thấp) —
  // validateImportedUserRow() (module-admin-userstaging.js) đã đối chiếu dept với DB.depts/DB.stores
  // TRƯỚC khi gọi syncStorage('users') cho luồng Nhập Excel, nhưng đó là validate CLIENT-SIDE — điểm ghi
  // THẬT (prepareUsersForSave(), DÙNG CHUNG cho mọi lượt lưu "users": form Sửa tay, Nhập Excel, Đặt Lại
  // Mật Khẩu Hàng Loạt) trước đây KHÔNG tự kiểm lại, nên 1 request tự soạn gọi thẳng POST /api/data/users
  // (hoặc 1 lỗi tương lai ở validateImportedUserRow()) vẫn ghi được dept KHÔNG tồn tại trong danh mục,
  // làm user đó "mồ côi" khỏi mọi tính năng lọc/duyệt theo phòng ban. CHỈ chặn khi dept THAY ĐỔI so với
  // giá trị đang lưu (prior.dept) — KHÔNG chặn giữ nguyên dept cũ (dù dept cũ đó đã lỡ không hợp lệ từ
  // trước, VD phòng ban đã bị xoá hẳn khỏi danh mục) để không "khoá" việc sửa các field KHÁC của user đó;
  // dept RỖNG ("để trống nếu không chọn", xem placeholder #uDept) vẫn luôn hợp lệ, không bắt buộc.
  const validDeptValues = new Set([...(await getAppDataValue('depts') || []), ...(await getAppDataValue('stores') || [])]);

  const sp = await require('../lib/catalogSpelling').loadSpelling(); // tên phòng ban, chức danh theo đúng chữ trong danh mục (v33.98)
  const prepared = await Promise.all(incomingUsers.map(async (raw) => {
    const prior = existingById.get(raw.id), u = require('../lib/catalogSpelling').fixUser(raw, prior, sp);
    if (u.dept && u.dept !== prior?.dept && !validDeptValues.has(u.dept)) {
      throw new HttpError(400, `Phòng Ban/Siêu Thị "${u.dept}" (tài khoản "${u.username}") không có trong danh mục — vui lòng chọn đúng tên đã có hoặc thêm mới vào danh mục Phòng Ban/Siêu Thị trước.`);
    }
    // mustChangePassword/failedLoginAttempts/lockedUntil do SERVER tự quản lý (client không hề gõ ra
    // ở form) — nếu client đang cầm bản DB.users CŨ (vd vừa lưu tạo user xong, chưa tải lại trang) thì
    // object "u" gửi lên sẽ THIẾU các field này. Luôn khôi phục lại từ "prior" khi client không tự
    // gửi kèm, tránh bị xoá mất mustChangePassword=true oan uổng chỉ vì admin sửa tiếp 1 field khác
    // (VD sửa email) ngay sau khi tạo, trong cùng phiên chưa kịp đồng bộ lại.
    const preserved = prior ? {
      ...(u.mustChangePassword === undefined && { mustChangePassword: prior.mustChangePassword }),
      ...(u.failedLoginAttempts === undefined && { failedLoginAttempts: prior.failedLoginAttempts }),
      ...(u.lockedUntil === undefined && { lockedUntil: prior.lockedUntil }),
      // pinHash CHỈ được server tự ghi (từ u.pin plaintext bên dưới) — nếu client không gửi u.pin (để
      // trống ô = giữ nguyên PIN cũ), giữ lại pinHash cũ, KHÔNG để mất chỉ vì admin sửa field khác.
      ...(u.pin === undefined && { pinHash: prior.pinHash }),
      // webauthnCredentials/webauthnUserId/totpSecretEnc/totpBackupCodeHashes cùng lý do như pinHash ở
      // trên — 4 field này bị stripPasswords() lọc khỏi MỌI response GET /api/data nên client KHÔNG BAO
      // GIỜ có trong tay để gửi lại "u" (object client soạn) — nếu không khôi phục ở đây, BẤT KỲ lượt lưu
      // "users" nào (VD admin sửa email 1 người khác) sẽ ÂM THẦM xoá vân tay/2FA đã đăng ký của TẤT CẢ
      // user trong mảng, buộc thiết lập lại từ đầu dù không ai có ý định đó.
      ...(u.webauthnCredentials === undefined && { webauthnCredentials: prior.webauthnCredentials }),
      ...(u.webauthnUserId === undefined && { webauthnUserId: prior.webauthnUserId }),
      ...(u.moduleAccessOptIn === undefined && prior.moduleAccessOptIn && { moduleAccessOptIn: true }), // v33.27, xem lib/permGroupMerge.js
      ...(u.totpSecretEnc === undefined && { totpSecretEnc: prior.totpSecretEnc }),
      ...(u.totpBackupCodeHashes === undefined && { totpBackupCodeHashes: prior.totpBackupCodeHashes })
    } : {};

    let record = { ...u, ...preserved };
    delete record.pin; // KHÔNG BAO GIỜ lưu PIN dạng plaintext — chỉ lưu pinHash bên dưới.
    // BUG THẬT đã sửa (báo cáo thực tế: chỉ 1 admin/1 màn hình đang sửa mà vẫn nhận cảnh báo "bản ghi vừa
    // bị thay đổi ở nơi khác"): sessionVersion đã bị stripPasswords() lọc khỏi GET /api/data (xem chú
    // thích ở đó) nhưng ĐIỂM GHI này trước đây vẫn tin "u.sessionVersion" (giá trị client gửi lên) — nếu
    // client đang cầm bản DB.users CŨ (rất dễ xảy ra, vd Excel import xong chưa tải lại trang) sẽ ÂM
    // THẦM GHI ĐÈ sessionVersion thật về bản CŨ. sessionVersion chỉ được phép tăng qua các luồng ĐÍCH
    // DANH của lib/auth.js/routes/auth.js (login/logout/đổi mật khẩu-PIN/gỡ TOTP-WebAuthn...), KHÔNG BAO
    // GIỜ qua lượt lưu NGUYÊN MẢNG "users" này (giống hệt pinHash/webauthnCredentials/totpSecretEnc ở
    // trên) — ép về đúng giá trị đang có trong CSDL, bỏ qua hoàn toàn "u.sessionVersion". Đây cũng chính
    // là nguyên nhân gây cảnh báo xung đột GIẢ ở retryUsersSaveAfterConflict() (public/js/core.js): bất
    // kỳ ai đăng nhập lại trong lúc admin đang mở form sửa user cũng làm sessionVersion thật tăng lên,
    // trong khi bản chụp trình duyệt của admin luôn cầm giá trị CŨ — nay field này không còn xuất hiện ở
    // cả 2 phía (GET lẫn payload gửi lên) nên không còn gây lệch bản ghi giả nữa.
    record.sessionVersion = prior ? prior.sessionVersion : undefined;
    // activeSessions (11/2026, hỗ trợ N phiên đồng thời) — CÙNG LÝ DO/KHUÔN sessionVersion ngay trên:
    // field này CHỈ được phép sửa qua các luồng ĐÍCH DANH của lib/auth.js/routes/auth.js (đăng nhập/đăng
    // xuất/đổi mật khẩu-PIN/gỡ TOTP-WebAuthn...), KHÔNG BAO GIỜ qua lượt lưu NGUYÊN MẢNG "users" này — ép
    // về đúng giá trị đang có trong CSDL, bỏ qua hoàn toàn "u.activeSessions" (trường hợp này còn không
    // cần lo client gửi lên vì đã bị stripPasswords() lọc khỏi GET /api/data, chỉ phòng hờ 1 request tự
    // soạn cố tình gửi kèm).
    record.activeSessions = prior ? prior.activeSessions : undefined;
    record.dashboardShortcuts = prior ? prior.dashboardShortcuts : undefined; // lối tắt trang chủ (v33.76) chỉ chính người đó sửa qua PATCH /me, quản trị lưu danh sách không đè
    // maxConcurrentSessions (11/2026, theo yêu cầu người dùng "cho phép có cái box cho phép user được
    // login bao nhiêu phiên trên bao nhiêu máy tại một thời điểm") — KHÁC activeSessions/sessionVersion ở
    // trên, field này DO ADMIN TỰ GÁN qua form Sửa Người Dùng nên được phép ghi từ "u" bình thường, chỉ
    // validate lại ở đây (client đã validate sơ bộ, xem readUserFormState() — không tin tuyệt đối 1
    // request tự soạn). Để trống/không hợp lệ -> bỏ hẳn field (undefined) để
    // getMaxConcurrentSessions() (lib/auth.js) tự áp dụng mặc định hệ thống (1).
    if (u.maxConcurrentSessions !== undefined && u.maxConcurrentSessions !== null && u.maxConcurrentSessions !== '') {
      const n = parseInt(u.maxConcurrentSessions, 10);
      if (!Number.isFinite(n) || n < 1 || n > 20) {
        throw new HttpError(400, `Số Phiên Đăng Nhập Đồng Thời Tối Đa (tài khoản "${u.username}") phải là số nguyên từ 1 đến 20.`);
      }
      record.maxConcurrentSessions = n;
    } else {
      record.maxConcurrentSessions = undefined;
    }
    record.secondaryPositions = sanitizeSecondaryPositions(u.secondaryPositions);
    record.nghiepVuExtraKeys = sanitizeExtraKeys(u.nghiepVuExtraKeys);
    record.reportExtraKeys = sanitizeExtraKeys(u.reportExtraKeys);

    // Tài khoản "admin" mặc định (xem defaults.js) LUÔN có toàn quyền và KHÔNG bị sửa quyền bởi bất kỳ
    // ai — kể cả từ form phân quyền hay gán vào nhóm phân quyền — đảm bảo hệ thống luôn còn đúng 1 tài
    // khoản toàn quyền không thể bị khoá/gỡ quyền nhầm, tránh tình huống không còn ai đủ quyền tự sửa
    // lại. Ép ở ĐÂY (điểm ghi CSDL duy nhất cho collection "users") thay vì chỉ ở client để không phụ
    // thuộc việc giao diện có khoá đúng hay không.
    //
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Cao): điều kiện trước đây so
    // theo record.username — tức username MỚI do client gửi lên — nên chỉ cần ĐỔI TÊN tài khoản admin
    // gốc ngay trong CÙNG 1 request (username: "admin" -> "quantri" kèm perms: {}) là nhánh ép quyền bị
    // bỏ qua hoàn toàn và perms rỗng được ghi thẳng. Mặt trái đối xứng cũng có thật: sau khi tài khoản
    // gốc đã đổi tên, BẤT KỲ ai tự đổi username của mình thành "admin" đều được TỰ ĐỘNG phong toàn
    // quyền. Nay xét theo bản ghi CŨ trong CSDL (prior.username, bất biến trong lượt ghi này) và KHOÁ
    // luôn cả việc đổi tên tài khoản gốc — giữ đúng bất biến "luôn tồn tại 1 tài khoản tên 'admin' có
    // toàn quyền". Bản ghi MỚI (không có prior) đặt tên "admin" vẫn được ép toàn quyền như trước (chỉ
    // xảy ra khi CSDL chưa hề có tài khoản nào tên "admin" — kiểm tra trùng username ở dưới đã chặn
    // trường hợp tạo thêm 1 "admin" thứ hai).
    const isProtectedAdminRecord = prior ? prior.username === 'admin' : record.username === 'admin';
    if (isProtectedAdminRecord) {
      record.username = 'admin';
      record.perms = { admin: true };
      record.groupIds = [];
      record.jobTitleGroupIds = [];
      record.permOverrides = null;
    } else {
      // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): điều kiện CŨ `if (groupsPerms.length)` bỏ qua tái tính nếu
      // TOÀN BỘ groupIds đều "treo" (nhóm đã bị xoá khỏi permGroups nhưng user chưa được gỡ khỏi nhóm đó
      // — VD admin xoá nhóm trong lúc user vẫn đang thuộc nhóm) — groupsPerms rỗng khiến nhánh if không
      // chạy, record.perms RƠI THẲNG về nguyên "u.perms" client gửi lên (hành vi chỉ dành ĐÚNG cho user
      // KHÔNG groupId, xem nhánh else thiếu ở trên) — vi phạm bất biến "quyền hiệu lực của user CÓ
      // groupId PHẢI LUÔN tính từ server, không bao giờ tin client" đã nêu ở chú thích đầu hàm này. 1
      // request tự soạn groupIds:[<id không tồn tại>] kèm perms:{admin:true} sẽ được ghi thẳng.
      // recomputeEffectivePerms() (lib/permGroupMerge.js, 11/2026 — "phân quyền theo chức danh") HỢP
      // (union) thêm groupIds khớp permGroup.jobTitles[] (TỰ ĐỘNG, không ghi ngược vào record.groupIds —
      // field đó giữ nguyên nghĩa "gán tay tường minh") vào groupIds tường minh TRƯỚC khi tính quyền nền
      // — nên vẫn LUÔN server tự tính dù base rỗng khi không còn nhóm hợp lệ/khớp chức danh nào
      // (mergeGroupsBasePermsServer([]) = {}), permOverrides vẫn áp đúng như cũ.
      record.permOverrides = permOverridesAfterLeavingGroups(record, prior, permGroups);
      record.permOverrides = permOverridesForFirstAutoGroup(record, prior, permGroups);
      const result = recomputeEffectivePerms(record, permGroups);
      record.groupIds = result.groupIds;
      record.jobTitleGroupIds = result.jobTitleGroupIds;
      record.perms = result.perms;
      record.moduleAccessClosed = result.moduleAccessClosed; // máy chủ tự tính, không nhận từ trình duyệt
    }

    if (u.pin) {
      const pinError = validatePin(u.pin);
      if (pinError) throw new HttpError(400, `Mã PIN của tài khoản "${u.username}": ${pinError}`);
      record.pinHash = await hashPassword(u.pin);
      // Admin đặt/đổi PIN cho user khác -> vô hiệu hóa mọi phiên JWT đang mở của user đó (xem
      // lib/auth.js signToken/requireAuth) — không phải chính người đang gọi request này nên không
      // cần cấp lại cookie ở đây, requireAuth sẽ tự chặn ở lượt request kế tiếp của họ.
      record.sessionVersion = (prior?.sessionVersion || 0) + 1;
    }

    if (!u.pass) {
      return { ...record, pass: prior ? prior.pass : undefined };
    }
    if (isBcryptHash(u.pass)) return record; // đã hash sẵn (không phải trường hợp bình thường, nhưng an toàn)

    const passwordError = validatePasswordStrength(u.pass);
    if (passwordError) {
      throw new HttpError(400, `Mật khẩu của tài khoản "${u.username}": ${passwordError}`);
    }
    // Admin đặt mật khẩu tạm cho user khác -> cùng lý do vô hiệu hóa phiên như đổi PIN ở trên.
    return {
      ...record,
      pass: await hashPassword(u.pass),
      mustChangePassword: true,
      sessionVersion: (prior?.sessionVersion || 0) + 1
    };
  }));

  // USER-BULK-04 (11/2026, người dùng báo tài khoản import hàng loạt không đăng nhập được VÀ không có
  // nhãn "Chưa đổi mật khẩu tạm"): nếu "u.pass" rỗng/undefined cho 1 tài khoản HOÀN TOÀN MỚI (không có
  // "prior" — không phải sửa tài khoản đã có), nhánh "!u.pass" ở trên giữ "pass: prior ? prior.pass :
  // undefined" => prior không tồn tại => pass = undefined. Tài khoản được tạo "thành công" (không báo
  // lỗi gì) nhưng KHÔNG CÓ MẬT KHẨU NÀO CẢ — verifyPassword() (lib/auth.js) trả về false ngay khi thiếu
  // hash, nên không ai đăng nhập được VĨNH VIỄN, và vì nhánh set mustChangePassword=true chỉ chạy khi
  // "u.pass" CÓ giá trị nên nhãn cảnh báo cũng không hiện — tài khoản "ma" âm thầm, admin không biết cho
  // tới khi nhân viên báo không đăng nhập được. Chặn CỨNG ngay tại đây (danh sách rõ ràng từng username,
  // không chỉ 1 dòng lỗi chung) thay vì âm thầm tạo tài khoản hỏng — admin sửa lại cột Mật Khẩu rồi nhập
  // lại, không phát hiện ra sau khi đã golive.
  const missingPasswordUsernames = prepared
    .filter(u => !u.pass && !existingById.get(u.id))
    .map(u => u.username || '(thiếu tên đăng nhập)');
  if (missingPasswordUsernames.length) {
    throw new HttpError(400, `${missingPasswordUsernames.length} tài khoản MỚI thiếu Mật Khẩu (sẽ tạo thành tài khoản không ai đăng nhập được): ${missingPasswordUsernames.slice(0, 20).join(', ')}${missingPasswordUsernames.length > 20 ? '...' : ''} — vui lòng điền đủ mật khẩu cho các tài khoản này rồi lưu/nhập lại.`);
  }

  // USER-BULK-02: "users" là 1 mảng ghi TOÀN BỘ (whole-blob, xem routes/data.js POST /api/data/:key),
  // khớp theo "id" chứ chưa từng kiểm tra "username" trùng nhau — 2 tài khoản khác id nhưng cùng
  // username khiến routes/auth.js (mọi chỗ users.find(u => u.username === username)) LUÔN chỉ thấy tài
  // khoản đứng TRƯỚC trong mảng, tài khoản còn lại thành "ma" (không ai đăng nhập/đặt lại mật khẩu/khoá
  // được), và trật tự mảng có thể đổi qua các lần lưu khác nhau -> hành vi không dự đoán được.
  // So trùng KHÔNG phân biệt hoa/thường (10/2026, xác nhận người dùng: "cho phép user chữ hoa và chữ
  // thường như nhau") — usernameEquals()/tương đương .toLowerCase() (lib/auth.js): "User1" và "user1"
  // giờ bị coi là CÙNG 1 tên đăng nhập, không cho phép tồn tại song song 2 tài khoản chỉ khác hoa/thường
  // (khớp đúng cách routes/auth.js đăng nhập không phân biệt hoa/thường nữa).
  const seenUsernames = new Map();
  for (const u of prepared) {
    if (!u.username) continue;
    const key = u.username.trim().toLowerCase();
    if (seenUsernames.has(key)) {
      throw new HttpError(400, `Tên đăng nhập "${u.username}" đã bị trùng với "${seenUsernames.get(key)}" (không phân biệt hoa/thường) — mỗi tài khoản phải có tên đăng nhập duy nhất.`);
    }
    seenUsernames.set(key, u.username);
  }

  // USER-BULK-03 (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Thấp): "id" do CLIENT tự sinh
  // (buildNewUserFromState() ở module-admin-submissiongroups.js: Date.now() + số người đang chờ trong
  // danh sách) — 2 admin ngồi 2 máy tạo người dùng trong cùng mili-giây, hoặc 1 request tự soạn, đều có
  // thể tạo ra 2 bản ghi TRÙNG id. Mọi thao tác khớp theo id (prepareUsersForSave() ở trên giữ lại
  // mật khẩu/PIN/vân tay theo existingById, deleteUser()/toggleUserActive() ở client) khi đó sẽ chạm
  // NHẦM tài khoản kia — âm thầm hợp nhất/xoá nhầm 2 tài khoản khác nhau. Chặn cùng khuôn kiểm tra
  // trùng username ngay trên (chỉ từ chối lượt ghi, không tự đổi id của ai — client chỉ cần bấm lưu
  // lại là có id mới theo Date.now()).
  const seenIds = new Map();
  for (const u of prepared) {
    if (u.id === undefined || u.id === null) continue;
    if (seenIds.has(u.id)) {
      throw new HttpError(400, `Mã tài khoản (id) "${u.id}" đã bị trùng giữa nhiều tài khoản — vui lòng tải lại trang rồi lưu lại (mỗi tài khoản phải có id duy nhất).`);
    }
    seenIds.set(u.id, true);
  }

  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): managerUsername (quản lý trực tiếp) tham chiếu TRỰC TIẾP
  // username của 1 tài khoản KHÁC NGAY TRONG mảng "users" này — chưa từng được cascade khi tài khoản đó
  // bị đổi tên/xoá (xem chú thích đầy đủ tại cascadeUsernameChangesToManagerUsername(),
  // lib/employeeProfile.js). PHẢI chạy TRƯỚC assertNoManagerCycle() ngay dưới: nếu không, đổi tên 1
  // quản lý trong CÙNG lượt lưu sẽ bị assertNoManagerCycle() từ chối NHẦM ("quản lý trực tiếp không tồn
  // tại") vì managerUsername của cấp dưới vẫn còn trỏ tới TÊN CŨ lúc hàm đó kiểm tra — "existing" (bản
  // ghi CŨ, đã đọc ở đầu hàm này) + "prepared" (bản ghi MỚI, đã chuẩn hoá username ở trên) là đúng cặp
  // cũ/mới cần so để tính renamed/deletedUsernames, không cần đọc lại DB.
  const { renamed: managerRenamed, deletedUsernames: managerDeleted } = diffUserRenamesAndDeletions(existing, prepared);
  cascadeUsernameChangesToManagerUsername(prepared, managerRenamed, managerDeleted);

  assertAtLeastOneAdmin(prepared);
  assertNoManagerCycle(prepared);
  return prepared;
}

// Khi Nhóm Phân Quyền (permGroups) được lưu/xoá: quyền hiệu lực của MỌI thành viên phải cập nhật NGAY,
// KHÔNG chỉ dựa vào việc client (savePermGroup()/deletePermGroup() ở index.html) có tự gọi thêm 1 lượt
// POST /api/data/users riêng hay không — trước đây permGroups/users là 2 lượt HTTP hoàn toàn tách rời
// do CLIENT tự phát, không có giao dịch chung: gọi thẳng POST /api/data/permGroups (bỏ qua UI, hoặc
// lượt ghi "users" đi kèm bị lỗi/409) để lại quyền CŨ tồn tại vô thời hạn ở các thành viên dù màn Nhóm
// đã hiển thị đúng quyền mới. Nay server tự tính lại NGAY trong CÙNG request ghi permGroups — khoá đúng
// dòng "users" (withLockedAppDataValue) để tránh mất đồng thời 1 admin khác đang sửa user khác.
// "Phân quyền theo chức danh" (11/2026, theo yêu cầu TRỰC TIẾP của người dùng): từ đợt này, 1 user có
// thể thuộc hiệu lực 1 nhóm theo 2 CÁCH ĐỘC LẬP — gán tay tường minh (u.groupIds, không đổi) HOẶC khớp
// permGroup.jobTitles[] (MỚI, xem lib/permGroupMerge.js) — nên hàm này giờ phải chạy cho MỌI user (kể cả
// user KHÔNG có groupIds tường minh nào), không chỉ user đã có existingGroupIds như trước — nếu không,
// sửa tiêu chí chức danh của 1 nhóm (VD thêm "Giám Đốc Siêu Thị") sẽ KHÔNG BAO GIỜ tự áp dụng cho những
// người giữ đúng chức danh đó nhưng chưa từng được gán nhóm nào trước đây.
async function syncUsersWithPermGroupsChange(newGroups) {
  const groupPermsById = new Map((newGroups || []).map(g => [g.id, g.perms]));
  await withLockedAppDataValue('users', (currentUsers) => {
    const updated = (currentUsers || []).map(u => {
      if (u.username === 'admin') return { ...u, perms: { admin: true }, groupIds: [], jobTitleGroupIds: [] };
      // Tương thích ngược: user cũ chỉ có "groupId" (số ít) trước khi hỗ trợ multi-select nhóm quyền.
      const existingGroupIds = u.groupIds || (u.groupId ? [u.groupId] : []);
      const survivingGroupIds = existingGroupIds.filter(id => groupPermsById.has(id));
      const autoGroupIds = computeAutoMatchedGroupIds(u, newGroups);
      if (existingGroupIds.length && !survivingGroupIds.length && !autoGroupIds.length) {
        // TẤT CẢ nhóm đang gán tay đều đã bị xoá khỏi mảng mới lưu, VÀ không khớp chức danh nhóm nào
        // còn lại -> gỡ liên kết, giữ nguyên quyền hiện tại làm quyền riêng (khớp đúng hành vi
        // deletePermGroup() ở module-admin-permgroups.js).
        return { ...u, groupIds: [], jobTitleGroupIds: [], permOverrides: u.permOverrides || {}, moduleAccessClosed: u.moduleAccessOptIn ? true : undefined };
      }
      // recomputeEffectivePerms() (lib/permGroupMerge.js) tự HỢP thêm autoGroupIds + tự xử lý đúng
      // trường hợp "trước đây khớp chức danh nhóm nào đó (u.jobTitleGroupIds), giờ không còn khớp nhóm
      // nào nữa" (phải reset perms về {} + permOverrides, không giữ quyền "thừa kế" từ nhóm cũ).
      const permOverrides = permOverridesForFirstAutoGroup(u, u, newGroups);
      const result = recomputeEffectivePerms({ ...u, permOverrides, groupIds: survivingGroupIds }, newGroups);
      return { ...u, permOverrides, groupIds: result.groupIds, jobTitleGroupIds: result.jobTitleGroupIds, perms: result.perms, moduleAccessClosed: result.moduleAccessClosed };
    });
    assertAtLeastOneAdmin(updated);
    return updated;
  });
}

// ===== Toàn vẹn tham chiếu giữa "Nhóm Phê Duyệt" và "Cấp Phê Duyệt Cuối Cùng" (Văn Bản Trình + Hợp
// Đồng) — đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình" =====
// LỖI ĐÃ VÁ (mức Cao): xoá 1 Nhóm Phê Duyệt KHÔNG hề dọn id của nhóm đó khỏi visibleGroupIds/
// lockedGroupIds của các Cấp — nếu nhóm vừa xoá đang bị đặt BẮT BUỘC (locked) ở 1 Cấp thì mọi hồ sơ
// chọn Cấp đó bị từ chối VĨNH VIỄN ở server ("Thiếu nhóm phê duyệt bắt buộc...", xem
// buildEffectiveSubmissionWorkflowServer() ở lib/createValidation.js) mà giao diện KHÔNG có cách nào
// tick lại (form chỉ render checkbox cho nhóm còn tồn tại) — khoá cứng việc tạo hồ sơ ở cấp đó, trong
// khi hộp thoại xác nhận lúc xoá lại khẳng định SAI rằng "cấp đó sẽ tự bỏ qua nhóm này".
// LỖI ĐÃ VÁ (mức Trung bình): ràng buộc lockedGroupIds ⊆ visibleGroupIds trước đây CHỈ có ở client
// (saveApprovalLevelGroups()) — 1 request tự soạn POST thẳng /api/data/submissionApprovalLevels đặt
// được 1 nhóm bắt buộc NGOÀI phạm vi hiển thị, gây ra đúng tình trạng bế tắc như trên.
const APPROVAL_GROUPS_TO_LEVELS_KEY = {
  submissionApprovalGroups: 'submissionApprovalLevels',
  contractApprovalGroups: 'contractApprovalLevels'
};
const APPROVAL_LEVELS_TO_GROUPS_KEY = {
  submissionApprovalLevels: 'submissionApprovalGroups',
  contractApprovalLevels: 'contractApprovalGroups'
};

// visibleGroupIds === null/không phải mảng = "TẤT CẢ nhóm hiện có" (xem resolveApprovalLevelRule() ở
// lib/createValidation.js) — giữ nguyên null, KHÔNG quy đổi thành danh sách cụ thể (sẽ chặn mất các
// nhóm thêm mới sau này).
function sanitizeApprovalLevelsAgainstGroups(levels, groups) {
  if (!Array.isArray(levels)) return levels;
  const existingIds = new Set((groups || []).map(g => g && g.id).filter(Boolean));
  return levels.map(lv => {
    if (!lv || typeof lv !== 'object') return lv;
    const next = { ...lv };
    if (Array.isArray(next.visibleGroupIds)) next.visibleGroupIds = next.visibleGroupIds.filter(id => existingIds.has(id));
    if (Array.isArray(next.lockedGroupIds)) next.lockedGroupIds = next.lockedGroupIds.filter(id => existingIds.has(id));
    return next;
  });
}

function assertApprovalLevelsLockedWithinVisible(levels) {
  if (!Array.isArray(levels)) return;
  levels.forEach(lv => {
    if (!lv || typeof lv !== 'object') return;
    if (!Array.isArray(lv.visibleGroupIds)) return; // null = tất cả nhóm -> locked luôn là tập con
    const locked = Array.isArray(lv.lockedGroupIds) ? lv.lockedGroupIds : [];
    const missing = locked.filter(id => !lv.visibleGroupIds.includes(id));
    if (missing.length) {
      throw new HttpError(400, `Cấp phê duyệt "${lv.label || lv.id}": nhóm bắt buộc (${missing.join(', ')}) phải nằm trong danh sách nhóm được chọn/hiển thị của chính cấp đó.`);
    }
  });
}

async function prepareApprovalLevelsForSave(key, value) {
  const groups = (await getAppDataValue(APPROVAL_LEVELS_TO_GROUPS_KEY[key])) || [];
  const sanitized = sanitizeApprovalLevelsAgainstGroups(value, groups);
  assertApprovalLevelsLockedWithinVisible(sanitized);
  return sanitized;
}

// Gọi NGAY SAU khi ghi thành công 1 trong 2 collection nhóm phê duyệt — tự dọn mọi id nhóm không còn
// tồn tại khỏi các Cấp, cùng tinh thần syncUsersWithPermGroupsChange() (không phụ thuộc việc client có
// tự gửi thêm 1 lượt POST levels hay không).
async function syncApprovalLevelsWithGroupsChange(groupsKey, newGroups) {
  const levelsKey = APPROVAL_GROUPS_TO_LEVELS_KEY[groupsKey];
  if (!levelsKey) return;
  const { value: currentLevels } = await getAppDataValueWithVersion(levelsKey);
  if (currentLevels === null) {
    // Cấp phê duyệt chưa từng được ghi -> vẫn đang dùng nguyên DEFAULTS; chỉ ghi ra AppData khi việc
    // dọn thực sự làm thay đổi dữ liệu mặc định (tránh tạo row thừa không cần thiết).
    const sanitizedDefaults = sanitizeApprovalLevelsAgainstGroups(DEFAULTS[levelsKey], newGroups);
    if (JSON.stringify(sanitizedDefaults) !== JSON.stringify(DEFAULTS[levelsKey])) {
      await setAppDataValue(levelsKey, sanitizedDefaults);
    }
    return;
  }
  await withLockedAppDataValue(levelsKey, (levels) => sanitizeApprovalLevelsAgainstGroups(levels, newGroups));
}

// "Nhóm Phê Duyệt Cuối" (10/2026, xem defaults.js) — 10 quy trình × 2 key (groups/levels) PHẲNG, cùng
// khuôn contractApprovalGroups/contractApprovalLevels — tái dùng NGUYÊN VẸN toàn bộ cơ chế toàn vẹn
// tham chiếu ở trên bằng cách đăng ký thêm 10 cặp vào chính 2 map dùng chung đó, không viết lại logic gì
// mới. EXTRA_APPROVAL_MODULE_KEYS khớp đúng danh sách moduleKey ở WF_MODULE_CONFIG (module-workflow.js)
// TRỪ SUBMISSION/CONTRACT_APPROVAL/CONTRACT_MANAGE.
const EXTRA_APPROVAL_MODULE_KEYS = [
  'DOC', 'CAR', 'OFFICE_BUY', 'OFFICE_FIX', 'VPP', 'PAYMENT',
  'ITPRICE_RETAIL', 'ITPRICE_WHOLESALE', 'OPERATION_ORDER_STORE', 'OPERATION_ORDER_HO'
];
const EXTRA_APPROVAL_GROUPS_KEYS = new Set();
EXTRA_APPROVAL_MODULE_KEYS.forEach(mk => {
  const groupsKey = `extraApprovalGroups_${mk}`;
  const levelsKey = `extraApprovalLevels_${mk}`;
  APPROVAL_GROUPS_TO_LEVELS_KEY[groupsKey] = levelsKey;
  APPROVAL_LEVELS_TO_GROUPS_KEY[levelsKey] = groupsKey;
  EXTRA_APPROVAL_GROUPS_KEYS.add(groupsKey);
  // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "ADMIN_SENSITIVE_KEYS thiếu log nhiều key cấu hình"): 10 quy
  // trình × 2 key "Nhóm Phê Duyệt Cuối" này cùng khuôn/cùng mức nhạy cảm với
  // submissionApprovalGroups/submissionApprovalLevels/contractApprovalGroups/contractApprovalLevels đã
  // có log ở ADMIN_SENSITIVE_KEYS (đầu file) — nhưng vì EXTRA_APPROVAL_MODULE_KEYS chỉ sinh ra ở ĐÂY nên
  // trước đây KHÔNG được đăng ký vào đó, khiến đổi/xoá nhóm phê duyệt của bất kỳ 1 trong 10 quy trình này
  // qua gọi thẳng API (bỏ qua giao diện) không để lại dòng nhật ký hệ thống nào. Đăng ký bổ sung ngay khi
  // sinh key, không lặp lại danh sách 10 moduleKey ở nơi khác.
  ADMIN_SENSITIVE_KEYS.add(groupsKey);
  ADMIN_SENSITIVE_KEYS.add(levelsKey);
});

// Mật khẩu SMTP là write-only ở giao diện (ô luôn hiện trống, xem index.html) — client gửi lên field
// tạm "smtpPassPlain" (chỉ có giá trị khi admin thực sự gõ mật khẩu mới), KHÔNG BAO GIỜ gửi lại
// "smtpPassEnc" (đã bị lọc khỏi mọi response đọc, xem sanitizeEmailConfig() ở trên) nên không có gì để
// vô tình đè mất. Để trống "smtpPassPlain" = giữ nguyên "smtpPassEnc" đang lưu, khớp đúng quy ước
// "để trống ô mật khẩu khi sửa = giữ nguyên hash cũ" ở prepareUsersForSave(). Client Secret của phương
// thức gửi Microsoft Graph API (10/2026, "Exchange Online — access mailbox trực tiếp") theo ĐÚNG khuôn
// write-only y hệt ("graphClientSecretPlain" -> "graphClientSecretEnc"), xử lý CHUNG trong cùng 1 hàm
// vì cùng thuộc 1 bản ghi DB.emailConfig, không tách route/hàm riêng.
async function prepareEmailConfigForSave(payload) {
  const {
    smtpPassPlain, smtpPassEnc: _ignoredFromClient,
    graphClientSecretPlain, graphClientSecretEnc: _ignoredGraphFromClient,
    // Mật khẩu mailbox của phương thức gửi Exchange (EWS, 10/2026, "xác thực trực tiếp bằng mailbox
    // qua HTTPS") theo ĐÚNG khuôn write-only y hệt 2 secret trên.
    ewsPassPlain, ewsPassEnc: _ignoredEwsFromClient,
    ...rest
  } = payload || {};
  const prior = await getAppDataValue('emailConfig');
  let smtpPassEnc = prior?.smtpPassEnc;
  if (smtpPassPlain) {
    try {
      smtpPassEnc = encryptSecret(smtpPassPlain);
    } catch (err) {
      throw new HttpError(400, `Không thể lưu mật khẩu SMTP: ${err.message}`);
    }
  }
  let graphClientSecretEnc = prior?.graphClientSecretEnc;
  if (graphClientSecretPlain) {
    try {
      graphClientSecretEnc = encryptSecret(graphClientSecretPlain);
    } catch (err) {
      throw new HttpError(400, `Không thể lưu Client Secret (Microsoft Graph API): ${err.message}`);
    }
  }
  let ewsPassEnc = prior?.ewsPassEnc;
  if (ewsPassPlain) {
    try {
      ewsPassEnc = encryptSecret(ewsPassPlain);
    } catch (err) {
      throw new HttpError(400, `Không thể lưu mật khẩu mailbox (Exchange EWS): ${err.message}`);
    }
  }
  return { ...rest, smtpPassEnc, graphClientSecretEnc, ewsPassEnc };
}

// headerValueEnc là write-only ở giao diện (ô luôn hiện trống, xem index.html) — cùng quy ước
// "headerValuePlain" tạm thời như prepareEmailConfigForSave() ở trên: có giá trị mới thì mã hoá lại,
// để trống thì giữ nguyên headerValueEnc đã lưu (KHÔNG xoá mất cấu hình cũ chỉ vì admin sửa Base
// URL/enabled mà không gõ lại header).
async function prepareOperationOrderApiConfigForSave(payload) {
  const { headerValuePlain, headerValueEnc: _ignoredFromClient, ...rest } = payload || {};
  if (headerValuePlain) {
    try {
      return { ...rest, headerValueEnc: encryptSecret(headerValuePlain) };
    } catch (err) {
      throw new HttpError(400, `Không thể lưu giá trị header xác thực: ${err.message}`);
    }
  }
  const prior = await getAppDataValue('operationOrderApiConfig');
  return { ...rest, headerValueEnc: prior?.headerValueEnc };
}

// apiKeyPlain: cùng quy ước write-only như headerValuePlain ở trên — có giá trị mới thì mã hoá lại, để
// trống thì giữ nguyên apiKeyEnc đã lưu (không xoá mất cấu hình cũ chỉ vì admin sửa Base URL/enabled mà
// không gõ lại API Key).
async function prepareInventoryApiConfigForSave(payload) {
  const { apiKeyPlain, apiKeyEnc: _ignoredFromClient, ...rest } = payload || {};
  if (apiKeyPlain) {
    try {
      return { ...rest, apiKeyEnc: encryptSecret(apiKeyPlain) };
    } catch (err) {
      throw new HttpError(400, `Không thể lưu API Key: ${err.message}`);
    }
  }
  const prior = await getAppDataValue('inventoryApiConfig');
  return { ...rest, apiKeyEnc: prior?.apiKeyEnc };
}

// Bước 8d — checklistSubmissions: canViewChecklistSubmission() (lib/recordViewScope.js) có 3 nhánh —
// (1) admin/checklistReportView/checklistAtvstpReportView xem HẾT, (2) chính người nộp xem bài của
// mình, (3) người posType STORE xem bài CHƯA NHÁP của ĐÚNG siêu thị mình (storeCode === dept) — khác
// paymentRequests/trainingDocumentProgress ở chỗ có 2 điều kiện OR (không phải 1 điều kiện phẳng duy
// nhất), nên queryDedicatedRecords() (chỉ AND các where, không hỗ trợ OR) không đủ để gộp thành 1 lượt.
// Tải 2 lượt riêng (theo SubmittedByUsername, theo StoreCode khi posType STORE) rồi gộp + khử trùng theo
// id ở Node — mỗi lượt vẫn tự lọc/cache đúng ở SQL (không tải nguyên bảng company-wide).
async function loadChecklistSubmissionsScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình) — cùng lý do loadItPriceApprovalsScoped()
  // ở trên: deptViewScopeConfig['checklist'] (extraViewers/managerCanView — xem extraViewScopeAllows() ở
  // canViewChecklistSubmission()) chưa từng được đọc ở lớp SQL pre-filter này.
  const cfg = moduleViewConfig(data, 'checklist', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  const canSeeAll = !!(user?.perms?.admin || user?.perms?.checklistReportView || user?.perms?.checklistAtvstpReportView || isExtraViewer || cfg.managerCanView);
  if (canSeeAll) return getAllForCollectionCached('checklistSubmissions');

  const own = await getForCollectionByColumnCached('checklistSubmissions', 'SubmittedByUsername', user?.username);
  if (user?.posType !== 'STORE') return own;

  const storeAll = await getForCollectionByColumnCached('checklistSubmissions', 'StoreCode', user?.dept);
  const storeVisible = storeAll.filter(s => s.status !== 'DRAFT');
  const byId = new Map();
  for (const r of own) byId.set(r.id, r);
  for (const r of storeVisible) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8e — operationOrders: canViewOperationOrder() (lib/recordViewScope.js) cũng có nhánh OR thứ 2,
// nhưng KHÁC checklistSubmissions ở chỗ nhánh đó không map được sang 1 cột cụ thể — "đang là người duyệt"
// phụ thuộc CẤU HÌNH QUY TRÌNH theo MỨC GIÁ TRỊ đơn hàng (tier, resolveOperationOrderWorkflow() ở
// lib/workflowEngine.js), không phải theo phòng ban của hồ sơ — 1 người duyệt tier có thể cần thấy đơn
// hàng CỦA MỌI PHÒNG BAN rơi vào đúng tier đó, nên không thể thu hẹp bằng where.Dept cho riêng họ. Thay
// vì tính đúng-sai cho TỪNG hồ sơ (cần tải hết mới tính được, mất hết lợi ích), chỉ cần biết TRƯỚC khi
// tải: "user này CÓ đang là người duyệt ở BẤT KỲ tier nào không?" — nếu có (số ít, thường là quản lý cấp
// cao), tải company-wide như admin (an toàn, filterOperationOrdersForUser() vẫn lọc lại đúng sau đó);
// nếu không (đa số người dùng thường — chỉ xem đơn hàng phòng ban mình), tải qua where.Dept ở SQL.
function isApproverForAnyOperationOrderTier(user, data) {
  if (!user?.username) return false;
  // HO: giữ nguyên như cũ — thuần theo tierConfig.approvers (đơn HO KHÔNG áp dụng "Quy Trình Hỗn Hợp").
  for (const tierConfig of Object.values(data.operationOrderHOTierWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(tierConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user.username) : list === user.username);
    if (isApproverHere) return true;
  }
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Cao): từ đợt "Quy Trình Hỗn Hợp"
  // (resolveOperationOrderWorkflow() ở lib/workflowEngine.js), approver đơn STORE KHÔNG còn lấy từ
  // operationOrderStoreTierWorkflows[...].approvers nữa (field đó giờ chỉ còn tham khảo, không được đọc) —
  // 100% từ operationOrderStoreMixedApprovalRules. Bộ lọc tải trước này trước đây vẫn chỉ quét tier config
  // cũ nên approver dòng NGOẠI LỆ (rule.stores[]) hoặc dòng JOBTITLE mặc định qua secondaryPositions[].dept
  // không bao giờ được coi là "đang là approver" -> không thấy đơn cần duyệt ở Hộp Thư Duyệt. Đây CHỈ là
  // quyết định TRƯỚC KHI TẢI "có nên tải company-wide không" (an toàn khi over-inclusive — vẫn lọc lại đúng
  // sau đó ở filterOperationOrdersForUser()), nên không cần resolve đúng theo TỪNG siêu thị cụ thể như
  // resolveOperationOrderStoreMixedApprovalRuleUsernames() (lib/workflowEngine.js:286) — chỉ cần biết user
  // CÓ THỂ là approver ở BẤT KỲ siêu thị nào theo rule hay không: mode PERSON khớp đúng username, mode
  // JOBTITLE khớp đúng chức danh (đủ điều kiện ở siêu thị của chính họ hoặc ở danh sách "Siêu Thị Phụ
  // Trách" ngoại lệ — cả 2 trường hợp đều chỉ cần jobTitle khớp, không cần biết đúng siêu thị nào).
  for (const rule of data.operationOrderStoreMixedApprovalRules || []) {
    if (!rule) continue;
    if (rule.mode === 'PERSON' && rule.username === user.username) return true;
    if (rule.mode === 'JOBTITLE' && user.jobTitle && user.jobTitle === rule.jobTitle) return true;
  }
  return false;
}

// Bước 8f — carRegs: canViewCarReg() (lib/recordViewScope.js) có TỚI 4 nhánh — (1) admin/carReportView/
// carDispatch (carDispatch thêm ở re-audit lần 5, mức TB — "Người Điều Hành Xe" huỷ/đổi được BẤT KỲ
// chuyến nào nên cũng phải XEM được company-wide, mirror meetingApprove/meetingCancel ở canViewMeeting()
// — xem chú thích đầy đủ ở canViewCarReg()), (2) chính
// LÁI XE được gán (assignedDriverUsername, KHÔNG nhất thiết cùng phòng ban — xe dùng chung công ty), (3)
// scopeAllows(dept, deptViewScopeConfig['car']): phòng ban mình (mode DEPT) + extraViewers/managerCanView
// (10/2026, "Việc D" mở rộng — ĐÃ BỎ quyền phẳng carView.all/.depts cũ), (4) đang là người duyệt theo
// carDeptWorkflows (dept-keyed, khác operationOrders là tier-keyed). Khác operationOrders ở chỗ nhánh
// (3)+(4) đều quy về 1 TẬP PHÒNG BAN cụ thể (không phải "toàn bộ mơ hồ") nên tính được TRƯỚC khi tải: gộp
// {phòng ban mình} ∪ {phòng ban mà mình là approver theo carDeptWorkflows} rồi tải riêng từng phòng ban
// trong tập đó (mỗi phòng ban vẫn tự cache riêng qua getForCollectionByDeptCached, nhiều người cùng phòng
// ban vẫn dùng chung 1 lượt đọc) + 1 lượt riêng theo AssignedDriverUsername cho nhánh (2), rồi gộp + khử
// trùng theo id. extraViewers/managerCanView (số ít) vẫn tải company-wide như admin.
// paymentRequests: canViewPaymentRequest() (lib/recordViewScope.js) giờ có thêm nhánh "đang là người
// duyệt theo paymentDeptWorkflows" (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu 10/2026 — trước đây module này là
// DUY NHẤT trong cả cụm dept-workflow KHÔNG có nhánh này, khiến approver khác phòng ban với đề nghị
// không bao giờ tải được hồ sơ cần duyệt) — mirror ĐÚNG khuôn computeCarRegsApproverDepts()/
// loadCarRegsScoped() ở trên: gộp {phòng ban mình} ∪ {phòng ban mình đang là approver theo
// paymentDeptWorkflows} rồi tải riêng từng phòng ban trong tập đó, admin/paymentManage vẫn tải
// company-wide như cũ.
// "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, cùng tinh thần
// isApproverForAnyOperationOrderTier()/isApproverForAnyItPriceWholesaleTier() ở trên): approver CHỈ
// xuất hiện trong extraApprovalGroups_<moduleKey> (lớp phê duyệt thêm, VD Tổng Giám Đốc — thường KHÔNG
// nằm trong bất kỳ *DeptWorkflows[dept] nào) trước đây KHÔNG BAO GIỜ có hồ sơ tải về máy họ (dù
// canView*()/resolveWfConfig() phía dưới đã tính đúng extraApprovalLayers) vì tập "phòng ban cần tải"
// ở các hàm computeXxxApproverDepts() bên dưới chỉ quét *DeptWorkflows HIỆN TẠI, không biết gì về lớp
// duyệt thêm này. Cùng tinh thần "an toàn khi tải THỪA" như 2 hàm approver-theo-tier ở trên: nếu
// username xuất hiện trong BẤT KỲ nhóm nào của BẤT KỲ moduleKey nào truyền vào (1-2 moduleKey ứng với
// 1 collection), tải company-wide luôn cho collection đó thay vì cố tính "đúng phòng ban nào" (approver
// lớp thêm không gắn với 1 phòng ban cụ thể) — canView*() vẫn lọc lại ĐÚNG sau đó, an toàn.
function isExtraApprovalLayerApprover(user, data, moduleKeys) {
  if (!user?.username) return false;
  return moduleKeys.some(mk => {
    const groups = data[`extraApprovalGroups_${mk}`];
    return Array.isArray(groups) && groups.some(g => Array.isArray(g?.members) && g.members.includes(user.username));
  });
}

// Biến thể của isExtraApprovalLayerApprover() ở trên cho "Nhóm Phê Duyệt Trình/HĐ"
// (submissionApprovalGroups/contractApprovalGroups) — LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức
// Cao): 2 collection này KHÔNG dùng khuôn extraApprovalGroups_<moduleKey> (chỉ có ĐÚNG 1 mảng nhóm dùng
// chung, không tách theo moduleKey — xem module-admin-submissiongroups.js), nên KHÔNG khớp hàm trên. Gate
// "Khối 0" (vòng lặp MODULE_ACCESS_GATED_COLLECTIONS bên dưới) trước đây zero cứng data.submissions/
// data.contracts khi tắt moduleAccess.submission/contract, KHÔNG loại trừ người CHỈ là thành viên nhóm
// phê duyệt cuối này (TGD/PTGD, thường không dùng module Văn Bản Trình/Hợp Đồng thường xuyên) — hồ sơ ở
// đúng lớp phê duyệt cuối của họ biến mất khỏi GET /api/data dù canViewSubmission()/canViewContract() đã
// tính đúng nhánh approver này, có thể kẹt vĩnh viễn nếu họ là approver DUY NHẤT (cùng lớp lỗi với N1 ở
// public/js/core.js — canAccessSubmissionModule()/canAccessContractModule() vừa được vá).
function isApprovalGroupMemberForModule(user, data, groupsKey) {
  if (!user?.username) return false;
  const groups = data?.[groupsKey];
  return Array.isArray(groups) && groups.some(g => Array.isArray(g?.members) && g.members.includes(user.username));
}

function computePaymentRequestsApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.paymentDeptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
async function loadPaymentRequestsScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình) — cùng lý do loadItPriceApprovalsScoped()
  // ở trên: deptViewScopeConfig['payment'] (extraViewers/managerCanView — xem canViewPaymentRequest())
  // chưa từng được đọc ở lớp SQL pre-filter này.
  const cfg = moduleViewConfig(data, 'payment', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || user?.perms?.paymentManage || user?.perms?.paymentConfirm || isExtraApprovalLayerApprover(user, data, ['PAYMENT']) || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('paymentRequests');
  }
  const depts = new Set();
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  computePaymentRequestsApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('paymentRequests', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  return [...byId.values()];
}

function computeCarRegsApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.carDeptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
// LÀM GỌN (10/2026, "Việc D" mở rộng sang Đăng Ký Xe): bỏ hẳn quyền phẳng cũ `carView` — cùng khuôn
// loadSubmissionsScoped() ở dưới, chỉ còn company-wide nếu admin/extraViewers/managerCanView, còn lại
// đúng PHÒNG BAN CHÍNH MÌNH (nếu mode=DEPT) ∪ approverDepts, cộng thêm lượt riêng AssignedDriverUsername.
// LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "POST /carRegs/:id/reassign thiếu check canViewCarReg"): lớp SQL
// pre-filter này QUYẾT ĐỊNH TRƯỚC những gì được tải về, rồi canViewCarReg()/filterCarRegsForUser() mới
// lọc lại — carDispatch/carReportView (vừa thêm vào canViewCarReg() ở lib/recordViewScope.js, xem chú
// thích đầy đủ ở đó) PHẢI được tải company-wide ở ĐÂY nữa, nếu không bản vá canViewCarReg() vô dụng
// trên thực tế: carDispatch/carReportView vẫn chỉ nhận đúng tập {phòng ban mình} ∪ approverDepts từ SQL,
// không bao giờ có cơ hội thấy phiếu phòng ban khác dù canViewCarReg() giờ đã cho phép — và "Người Điều
// Hành Xe" (carDispatch) không thể tự mở modal "Đổi tài xế-xe"/"Hủy chuyến" cho phiếu phòng ban khác
// (phiếu đó chưa từng xuất hiện trong DB.carRegs phía client) dù route ghi vẫn cho phép hành động đó.
async function loadCarRegsScoped(user, data) {
  const cfg = moduleViewConfig(data, 'car', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || user?.perms?.carDispatch || user?.perms?.carReportView ||
    isExtraApprovalLayerApprover(user, data, ['CAR']) || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('carRegs');
  }
  const depts = new Set();
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  computeCarRegsApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('carRegs', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  const ownDriverItems = await getForCollectionByColumnCached('carRegs', 'AssignedDriverUsername', user?.username);
  for (const r of ownDriverItems) byId.set(r.id, r);
  // Chuyến có tên mình trong Người Tham Gia dù khác phòng (v33.31): chỉ đọc các phiếu có khai người tham gia, bản đệm dùng chung cho mọi người.
  for (const r of await getForCollectionByColumnCached('carRegs', 'HasParticipants', 1)) if (isParticipant(user, r)) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8g — officeReqs: canViewOfficeReq() (lib/recordViewScope.js) cùng khuôn carRegs (4 nhánh: admin,
// chính người TẠO — Creator (từ 10/2026, "6-module": officeCreate giờ forceOwnDept nên item.dept luôn
// khớp phòng ban thật của Creator — lượt tải riêng theo Creator bên dưới vẫn giữ để an toàn/nhất quán
// khuôn chung với carRegs, không còn ý nghĩa "vá khoảng trống tạo hộ phòng ban khác" như trước nữa, xem
// lib/createValidation.js officeReqs); scopeAllows(dept, deptViewScopeConfig['office']) — ĐÃ BỎ quyền
// phẳng officeView.all/.depts cũ (10/2026, "Việc D" mở rộng); đang là người duyệt theo *DeptWorkflows) —
// chỉ khác carRegs ở chỗ CÓ 2 bộ cấu hình duyệt riêng theo subType
// (officeBuyDeptWorkflows cho MUA_BAN, officeFixDeptWorkflows cho SUA_CHUA, xem
// MODULE_CONFIGS.officeReqs.resolveWfConfig() ở lib/workflowEngine.js) — quét CẢ 2 map khi tính tập
// phòng ban approver (có thể "thừa" nếu user chỉ duyệt 1 trong 2 loại ở 1 phòng ban, nhưng
// filterOfficeReqsForUser() vẫn lọc lại ĐÚNG theo subType thật của từng hồ sơ sau đó, an toàn).
function computeOfficeReqsApproverDepts(user, data) {
  const depts = [];
  for (const mapKey of ['officeBuyDeptWorkflows', 'officeFixDeptWorkflows']) {
    for (const [dept, wfConfig] of Object.entries(data[mapKey] || {})) {
      const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
      const isApproverHere = Object.values(approvers || {}).some(list =>
        Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
      if (isApproverHere) depts.push(dept);
    }
  }
  return depts;
}
// LÀM GỌN (10/2026, "Việc D" mở rộng sang Văn Phòng Mua/Sửa): bỏ hẳn quyền phẳng cũ `officeView` — cùng
// khuôn loadCarRegsScoped() ở trên.
async function loadOfficeReqsScoped(user, data) {
  const cfg = moduleViewConfig(data, 'office', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || isExtraApprovalLayerApprover(user, data, ['OFFICE_BUY', 'OFFICE_FIX']) || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('officeReqs');
  }
  const depts = new Set();
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  computeOfficeReqsApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('officeReqs', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  // Creator: giữ 1 lượt tải riêng theo Creator để an toàn/nhất quán khuôn chung với carRegs (từ 10/2026,
  // "6-module", officeCreate đã forceOwnDept nên item.dept giờ luôn khớp phòng ban thật của Creator —
  // khác trước đây khi officeCreate còn scope {all,depts} cho phép tạo hộ phòng ban khác).
  const ownCreatedItems = await getForCollectionByColumnCached('officeReqs', 'Creator', user?.username);
  for (const r of ownCreatedItems) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8h — itPriceApprovals: canViewItPriceApproval() (lib/recordViewScope.js) KHÁC hẳn carRegs/
// officeReqs — KHÔNG có nhánh "phòng ban mình" nào cả (người thường không tự động thấy đề xuất giá của
// phòng ban mình) — chỉ: (1) admin/itPriceSupport xem HẾT (tách khỏi itManage 10/2026), (2) chính người
// TẠO (Creator), (3) itPriceEmergencyRejectApproveWholesale/Retail xem hồ sơ đang/đã tự mình xét "Từ
// chối khẩn cấp" (điều kiện theo DỮ LIỆU emergencyRejectStatus/emergencyRejectDecidedBy, KHÔNG theo
// phòng ban — coi như "canSeeAll" cho số ít người có 1 trong 2 quyền này, để filterItPriceApprovalsForUser()
// lọc lại đúng phạm vi hẹp thật sau đó), (4) đang là người duyệt — NHƯNG cấu hình duyệt tách 2 nhánh
// theo priceType: RETAIL tra theo PHÒNG BAN (itPriceDeptWorkflows), WHOLESALE tra theo 1 trong 4 MỨC cố
// định (itPriceTierWorkflows, không theo phòng ban — giống operationOrders, coi như "canSeeAll" nếu
// approver ở bất kỳ mức nào).
function isApproverForAnyItPriceWholesaleTier(user, data) {
  if (!user?.username) return false;
  for (const tierConfig of Object.values(data.itPriceTierWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(tierConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user.username) : list === user.username);
    if (isApproverHere) return true;
  }
  return false;
}
function computeItPriceApprovalsApproverDepts(user, data) {
  const depts = [];
  for (const dept of Object.keys(data.itPriceDeptWorkflows || {})) {
    const retailCfg = resolveItPriceDeptWorkflowConfig(data.itPriceDeptWorkflows, dept, 'RETAIL');
    const { approvers } = flatWorkflowConfigToSteps(retailCfg, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
async function loadItPriceApprovalsScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình): deptViewScopeConfig['itPriceApproval']
  // (4-state model, cfg.extraViewers/managerCanView/mode — xem canViewItPriceApproval()) đã thêm từ
  // v24.74 nhưng KHÔNG hề được đọc ở đây — admin bật mode DEPT/extraViewers/managerCanView cho module
  // này ở "🔒 Phạm Vi Xem Theo Phòng Ban" trước đây KHÔNG có tác dụng gì (hồ sơ chưa từng được tải về từ
  // SQL để lớp lọc thứ 2 — canViewItPriceApproval()/filterItPriceApprovalsForUser() — có cơ hội áp dụng).
  const cfg = moduleViewConfig(data, 'itPriceApproval', 'CREATOR_ONLY');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  const canSeeAll = !!(user?.perms?.admin || user?.perms?.itPriceSupport
    || user?.perms?.itPriceEmergencyRejectApproveWholesale || user?.perms?.itPriceEmergencyRejectApproveRetail
    || isApproverForAnyItPriceWholesaleTier(user, data)
    || isExtraApprovalLayerApprover(user, data, ['ITPRICE_RETAIL', 'ITPRICE_WHOLESALE'])
    || isExtraViewer || cfg.managerCanView);
  if (canSeeAll) return getAllForCollectionCached('itPriceApprovals');

  const depts = new Set(computeItPriceApprovalsApproverDepts(user, data));
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('itPriceApprovals', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  const ownCreatedItems = await getForCollectionByColumnCached('itPriceApprovals', 'Creator', user?.username);
  for (const r of ownCreatedItems) byId.set(r.id, r);
  // Chuyển Tiếp Xin Ý Kiến (11/2026, "nhân rộng mô hình submissions/contracts sang itPriceApprovals" —
  // theo yêu cầu người dùng) — người được chuyển tiếp (forwardedTo) thường KHÔNG rơi vào bất kỳ nhánh
  // nào ở trên (không phải phòng ban/approver/Creator của hồ sơ), nên hồ sơ sẽ KHÔNG BAO GIỜ được tải về
  // từ SQL cho họ nếu dừng ở đây — filterItPriceApprovalsForUser() (lớp lọc thứ 2, đã tính đúng
  // isForwardThreadParticipant()) không có cơ hội áp dụng vì hồ sơ chưa từng tới tay nó. Mirror ĐÚNG
  // nhánh "pendingItems" của loadSubmissionsScoped() ngay dưới: tải THÊM mọi hồ sơ CÒN PENDING company-
  // wide cho MỌI người (forwardThreads chỉ tạo được khi hồ sơ còn PENDING, xem routes/workflow.js
  // POST /forward) — lớp lọc thứ 2 vẫn chốt đúng phạm vi xem thật sự, nhánh này chỉ nới COARSE LOAD.
  const pendingItems = await getForCollectionByColumnCached('itPriceApprovals', 'Status', 'PENDING');
  for (const r of pendingItems) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8i — vppRegistrations: canViewVppRegistration() (lib/recordViewScope.js) đơn giản hơn itPriceApprovals
// — chỉ 3 nhánh: (1) canManageVpp (admin/vppManage) xem HẾT, (2) chính người TẠO (Creator), (3) đang là
// người duyệt theo vppDeptWorkflows (dept-keyed, 1 cấu hình duy nhất — không tách RETAIL/WHOLESALE như
// itPriceApprovals). KHÔNG có nhánh "phòng ban mình" (giống itPriceApprovals, khác carRegs/officeReqs).
function computeVppRegistrationsApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.vppDeptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
async function loadVppRegistrationsScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình) — cùng lý do loadItPriceApprovalsScoped()
  // ngay trên: deptViewScopeConfig['vpp'] chưa từng được đọc ở lớp SQL pre-filter này.
  const cfg = moduleViewConfig(data, 'vpp', 'CREATOR_ONLY');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || user?.perms?.vppManage || isExtraApprovalLayerApprover(user, data, ['VPP']) || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('vppRegistrations');
  }
  const depts = new Set(computeVppRegistrationsApproverDepts(user, data));
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('vppRegistrations', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  const ownCreatedItems = await getForCollectionByColumnCached('vppRegistrations', 'Creator', user?.username);
  for (const r of ownCreatedItems) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8j — budgetEntries: canViewBudgetEntry() (lib/recordViewScope.js) đơn giản nhất trong nhóm này —
// 3 nhánh: (1) admin/budgetManage/budgetAggregate xem HẾT, (2) phòng ban mình, (3) đang là người duyệt
// theo budgetDeptWorkflows (dept-keyed, 1 cấu hình duy nhất). KHÔNG có nhánh "chính người tạo" (khác
// carRegs/officeReqs) — không cần lượt tải riêng theo cột nào khác ngoài Dept.
function computeBudgetEntriesApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.budgetDeptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
async function loadBudgetEntriesScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.90, 10/2026, mức Cao — cùng lớp gap vừa vá ở loadBudgetLinesScoped()
  // ngay dưới, nhưng ở collection chị em budgetEntries): thiếu đúng 2 phần canViewBudgetEntry() (lib/
  // recordViewScope.js) đã có từ trước — (1) quyền `budgetReportView` (chỉ xem báo cáo toàn công ty,
  // không quản lý) KHÔNG được coi là "xem hết" ở lớp SQL pre-filter này, dù hàm canView* chị em đã coi là
  // vậy; (2) deptViewScopeConfig['budget'] (extraViewers/managerCanView, "Ma Trận Phạm Vi Xem Theo Phòng
  // Ban") chưa từng được đọc ở đây — admin cấp "xem thêm phòng ban khác" qua Ma Trận cho 1 user cụ thể
  // nhưng SQL vẫn chỉ tải đúng Dept của họ, canViewBudgetEntry() lọc lại sau đó sẽ luôn rỗng vì dữ liệu
  // phòng ban được cấp thêm chưa từng được tải về (fail-closed ngược — quyền đã cấp nhưng vô hiệu). Mirror
  // đúng khuôn loadBudgetLinesScoped() (dùng chung 1 khoá cấu hình 'budget', khác collection).
  const cfg = moduleViewConfig(data, 'budget', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || user?.perms?.budgetManage || user?.perms?.budgetAggregate || user?.perms?.budgetReportView || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('budgetEntries');
  }
  const depts = new Set();
  if (user?.dept) depts.add(user.dept);
  computeBudgetEntriesApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('budgetEntries', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  return [...byId.values()];
}

// budgetLines (Ngân Sách 2.0, v23.0) — canViewBudgetLine() (lib/recordViewScope.js) đơn giản hơn hẳn
// loadBudgetEntriesScoped() ở trên (KHÔNG có approver theo phòng ban — chỉ 1 cấp gác permission phẳng,
// xem lib/recordActions.js): admin/budgetManage/budgetAggregate/budgetReportView tải company-wide, còn
// lại tải đúng 1 lượt theo Dept (= "Khối Phòng Ban") của chính mình.
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình, cùng nhánh với canViewBudgetLine()):
// (1) budgetReportView trước đây KHÔNG có mặt ở đây dù canViewBudgetLine() coi là "xem hết" — 1 tài
// khoản chỉ có budgetReportView (không kèm budgetManage/budgetAggregate) từng chỉ tải được đúng dòng
// theo Dept của chính họ, không khớp quyền "xem báo cáo toàn công ty" đã cấp. (2) budgetLines KHÔNG có
// cột CreatedBy riêng ở SQL (chỉ nằm trong Payload JSON, xem sql/schema.sql) nên không tải riêng theo
// "createdBy" được như officeReqs/itPriceApprovals/vppRegistrations (getForCollectionByColumnCached) —
// người có budgetCreate (không cần budgetManage) tạo được dòng cho Khối Phòng Ban KHÁC phòng ban mình
// (thiết kế MỚI, xem CREATE_MODULE_CONFIGS.budgetLines ở lib/createValidation.js) sẽ mất quyền xem lại
// chính dòng mình vừa tạo nếu chỉ tải hẹp theo dept — tải company-wide an toàn cho họ (canViewBudgetLine()
// vẫn lọc lại đúng phạm vi thật sau đó), còn lại (không budgetCreate/budgetManage/budgetAggregate/
// budgetReportView/admin) vẫn tải hẹp theo dept như cũ.
function loadBudgetLinesScoped(user, data) {
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình) — cùng lý do loadItPriceApprovalsScoped()
  // ở trên: deptViewScopeConfig['budget'] (canViewBudgetLine() đã đọc từ v24.74) chưa từng được đọc ở
  // lớp SQL pre-filter này.
  const cfg = moduleViewConfig(data, 'budget', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || user?.perms?.budgetManage || user?.perms?.budgetAggregate || user?.perms?.budgetReportView || user?.perms?.budgetCreate || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('budgetLines');
  }
  if (!user?.dept) return [];
  return getForCollectionByDeptCached('budgetLines', user.dept);
}

// Bước 8k — docs: canViewDoc() (lib/recordViewScope.js) LÀM GỌN v24.75 (bỏ hẳn 4 quyền phẳng cũ
// viewDraftAll/viewDraftDepts/viewApprovedAll/viewApprovedDepts + nhánh isManagerOf unconditional, theo
// yêu cầu người dùng "bỏ hết các phân quyền lằng nhằng... chỉ giữ lại đúng quyền Tải tài liệu") — còn
// đúng 4 nhánh: (1) admin xem HẾT, (2) chính người TẢI LÊN (uploader), (3) đang là người duyệt theo
// deptWorkflows[dept] (BẤT KỲ bước nào, LUÔN thấy để duyệt — khớp đúng resolveWfConfig(), không phân
// biệt trạng thái hồ sơ), (4) deptViewScopeConfig['doc'] (mode DEPT/CREATOR_ONLY + extraViewers +
// managerCanView — mirror ĐÚNG 16 module kia, xem moduleViewConfig()/extraViewScopeAllows()). Tải
// company-wide như admin nếu user nằm trong extraViewers HOẶC managerCanView đang BẬT (quản lý có thể có
// cấp dưới ở BẤT KỲ phòng ban nào, không rút gọn được về 1 tập phòng ban cụ thể để tải hẹp) — còn lại chỉ
// tải theo PHÒNG BAN CHÍNH MÌNH (nếu mode=DEPT) ∪ approverDepts + 1 lượt riêng theo Uploader.
// filterDocsForUser()/canViewDoc() vẫn lọc lại ĐÚNG phạm vi thật sau đó (lớp chắn thứ 2), nên tải hơi
// thừa ở đây (managerCanView/extraViewers) là an toàn, không lộ dữ liệu.
function computeDocsApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.deptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  return depts;
}
async function loadDocsScoped(user, data) {
  const cfg = moduleViewConfig(data, 'doc', 'CREATOR_ONLY');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || isExtraViewer || cfg.managerCanView || isExtraApprovalLayerApprover(user, data, ['DOC'])) {
    return getAllForCollectionCached('docs');
  }
  const depts = new Set();
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  computeDocsApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('docs', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  const ownUploads = await getForCollectionByColumnCached('docs', 'Uploader', user?.username);
  for (const r of ownUploads) byId.set(r.id, r);
  // Hub "📣 Tài Liệu Phát Hành" (11/2026, theo yêu cầu người dùng: "có thể xem được các tài liệu phát
  // hành của công ty hoặc phòng ban khác, hiện tại chỉ gửi link xem được nhưng bất tiện vì người dùng có
  // thể mất link, cho mục này thêm vào module tài liệu") — người có docViewPublished (permission ĐÃ CÓ
  // SẴN từ đợt "6-module" 10/2026, canViewDoc() lib/recordViewScope.js đã luôn cho phép xem MỌI tài
  // liệu đã published bất kể phòng ban, nhưng trước đây KHÔNG CÓ cách nào tìm ra các bản ghi đó qua đồng
  // bộ dữ liệu thường — chỉ xem được đúng bản ghi được GỬI LINK trực tiếp, không duyệt được cả danh
  // sách) — nay tải thêm TOÀN BỘ docs published công ty (tái dùng cache getAllForCollectionCached() đã
  // ấm sẵn cho nhánh admin/extraViewer ở trên, rẻ hơn hẳn 1 cột lọc SQL riêng), rồi chỉ GIỮ LẠI bản
  // published — filterDocsForUser() (lớp chắn thứ 2 ngay sau khi hàm này return) vẫn tự lọc lại đúng
  // phạm vi thật (canViewDoc() nhánh docViewPublished), nên tải hơi thừa ở đây là AN TOÀN, không lộ gì
  // thêm ngoài phạm vi quyền đã cấp.
  // v33.25: bản phát hành có giới hạn thì ai trong phạm vi cũng cần, không phụ thuộc quyền trên.
  { const { canSeePublished } = require('../lib/docPublish'), allDocs = await getAllForCollectionCached('docs'); for (const r of allDocs) { if (canSeePublished(user, r)) byId.set(r.id, r); } }
  return [...byId.values()];
}

// Bước 8l — submissions: canViewSubmission() (lib/recordViewScope.js) 5 nhánh — (1) admin xem HẾT, (2)
// chính người TẠO (creator), (3) scopeAllows(dept, 'submission', deptViewScopeConfig) — phòng ban mình
// (mode DEPT) HOẶC extraViewers/managerCanView (LÀM GỌN "Việc D" 11/2026, theo yêu cầu người dùng "bỏ hết
// phân quyền Xem lằng nhằng" — đã bỏ hẳn quyền phẳng cũ submissionView, xem chú thích đầy đủ ở
// loadSubmissionsScoped() dưới), (4) đang được mời "Xin ý kiến" (opinionRequestees, mảng username admin
// gán TAY từng hồ sơ), (5) đang là người duyệt theo effectiveApprovers ĐÃ ĐÓNG BĂNG lúc tạo
// (resolveSubmissionApproversServer() ưu tiên đọc snapshot này trước, chỉ tra lại
// submissionTypeDeptWorkflows/submissionDeptWorkflows HIỆN TẠI cho hồ sơ CŨ chưa có snapshot).
//
// Nhánh (4)/(5) KHÔNG có cột SQL nào tra theo username (opinionRequestees là mảng tự do admin gán tay
// từng hồ sơ, không giống Dept/Creator; effectiveApprovers là ẢNH CHỤP lúc tạo nên có thể LỆCH khỏi
// computeSubmissionsApproverDepts() bên dưới — hàm đó chỉ quét được cấu hình HIỆN TẠI, nếu admin đổi
// người duyệt SAU khi hồ sơ đã tạo thì approver gốc theo snapshot cũ rơi ngoài tập phòng ban vừa tính) —
// không lập bảng phụ riêng chỉ để tra 2 trường hợp này. Bù đắp bằng cách LUÔN tải thêm mọi hồ sơ ĐANG
// PENDING company-wide (tập luôn NHỎ — chỉ hồ sơ đang xử lý dở, không tích luỹ theo thời gian như
// APPROVED/REJECTED) — đúng lúc "Xin ý kiến"/approver gốc còn ý nghĩa THẬT SỰ (đang chờ xử lý). Hồ sơ ĐÃ
// xong (APPROVED/REJECTED) mà rơi vào 2 trường hợp hiếm này sẽ không hiện qua đường tải nhanh nữa — đánh
// đổi CHỦ Ý, chỉ mất xem lại LỊCH SỬ (không phải bị chặn duyệt/thao tác thật nào đang hoạt động, khác
// hẳn lỗ hổng "chặn nhầm approver đang active" mà canViewSubmission() từng phải vá — xem chú thích ở
// lib/recordViewScope.js ngay trên hàm đó).
function computeSubmissionsApproverDepts(user, data) {
  const depts = [];
  for (const [dept, wfConfig] of Object.entries(data.submissionDeptWorkflows || {})) {
    const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
    const isApproverHere = Object.values(approvers || {}).some(list =>
      Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
    if (isApproverHere) depts.push(dept);
  }
  for (const typeMap of Object.values(data.submissionTypeDeptWorkflows || {})) {
    for (const [dept, wfConfig] of Object.entries(typeMap || {})) {
      const { approvers } = flatWorkflowConfigToSteps(wfConfig, data);
      const isApproverHere = Object.values(approvers || {}).some(list =>
        Array.isArray(list) ? list.includes(user?.username) : list === user?.username);
      if (isApproverHere) depts.push(dept);
    }
  }
  return depts;
}
// LỖI ĐÃ VÁ (11/2026, "Việc D"): trước đây hàm này CHỈ đọc quyền phẳng CŨ submissionView.{all,depts} —
// hoàn toàn chưa biết tới deptViewScopeConfig['submission'] (mode/extraViewers/managerCanView, khác
// loadDocsScoped() đã có sẵn) — người được admin cấu hình extraViewers cho Tờ Trình sẽ KHÔNG được tải
// hồ sơ ngoài phòng ban mình vào `data.submissions` ở đây, nên filterSubmissionsForUser() (lớp chắn thứ
// 2, canViewSubmission()) dù có tính đúng cũng không "cứu" được vì hồ sơ chưa từng được tải — thấy ÍT
// hơn đúng quyền thật (không phải lỗ hổng lộ dữ liệu, chỉ là thiếu). Đổi sang đọc moduleViewConfig() y
// hệt loadDocsScoped(): company-wide nếu admin/extraViewers/managerCanView, còn lại chỉ PHÒNG BAN CHÍNH
// MÌNH (nếu mode=DEPT) ∪ approverDepts, cộng thêm luôn 2 lượt riêng Creator + PENDING company-wide như cũ.
async function loadSubmissionsScoped(user, data) {
  const cfg = moduleViewConfig(data, 'submission', 'DEPT');
  const isExtraViewer = !!(user?.username && cfg.extraViewers.includes(user.username));
  if (user?.perms?.admin || isExtraViewer || cfg.managerCanView) {
    return getAllForCollectionCached('submissions');
  }
  const depts = new Set();
  if (cfg.mode === 'DEPT' && user?.dept) depts.add(user.dept);
  computeSubmissionsApproverDepts(user, data).forEach(d => depts.add(d));

  const byId = new Map();
  await Promise.all([...depts].map(async (dept) => {
    const items = await getForCollectionByDeptCached('submissions', dept);
    for (const r of items) byId.set(r.id, r);
  }));
  const ownCreated = await getForCollectionByColumnCached('submissions', 'Creator', user?.username);
  for (const r of ownCreated) byId.set(r.id, r);
  const pendingItems = await getForCollectionByColumnCached('submissions', 'Status', 'PENDING');
  for (const r of pendingItems) byId.set(r.id, r);
  return [...byId.values()];
}

// Bước 8m — attendanceRecords: từ v32.94 client chỉ nhận bản ghi công của CHÍNH MÌNH. Bảng công của cấp dưới/toàn công ty xem qua
// /api/attendance-board (lọc quyền + phân trang ở máy chủ): có dữ liệu máy chấm công thì bảng này quá lớn để tải về trình duyệt.
async function loadAttendanceRecordsScoped(user, data) {
  const profile = user?.username && (data.employeeProfiles || []).find(p => p.username === user.username && p.employeeCode);
  return profile ? getForCollectionByColumnCached('attendanceRecords', 'EmployeeCode', profile.employeeCode) : [];
}

// Phân ca: chỉ lịch của chính mình (từ 45 ngày trước) và các ca có yêu cầu đổi. Lịch của siêu thị xem qua /api/shift-roster.
async function loadShiftRosterScoped(user, data) {
  const profile = user?.username && (data.employeeProfiles || []).find(p => p.username === user.username && p.employeeCode);
  const since = new Date(); since.setDate(since.getDate() - 45);
  const swaps = await getAllForCollectionCached('shiftSwapRequests');
  const [own, swapped] = await Promise.all([
    profile ? queryRoster({ from: localDateStr(since), employeeCodes: [profile.employeeCode] }) : [], queryRoster({ ids: (swaps || []).map(s => s.requesterRosterId) })
  ]);
  return [...new Map([...own, ...swapped].map(r => [r.id, r])).values()];
}

// Mã HO trùng mã siêu thị thì không biết nhân viên chấm công ở đâu: chặn ngay lúc lưu.
function cleanHoLocationCodes(value, storeExternalCodes) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Dữ liệu Địa Điểm HO không hợp lệ');
  const used = new Map();
  Object.entries(storeExternalCodes || {}).forEach(([store, raw]) => String(raw || '').split(',').map(s => s.trim()).filter(Boolean).forEach(c => used.set(c.toUpperCase(), store)));
  const out = {};
  for (const [rawName, rawCode] of Object.entries(value)) {
    const name = String(rawName).trim().slice(0, 100), code = String(rawCode ?? '').trim().slice(0, 50);
    if (!name || !code) throw new HttpError(400, 'Mỗi địa điểm HO phải có tên và mã');
    if (used.has(code.toUpperCase())) throw new HttpError(400, `Mã "${code}" đã dùng cho "${used.get(code.toUpperCase())}"`);
    used.set(code.toUpperCase(), name);
    out[name] = code;
  }
  return out;
}

// GET /api/data  → trả về TOÀN BỘ dữ liệu app dưới dạng { depts, cats, users, docs, ..., _versions }
// _versions[key] = UpdatedAt (ISO string) tại thời điểm đọc — client lưu lại, gửi kèm header
// If-Match khi ghi (syncStorage()) để server phát hiện xung đột ghi đồng thời (xem POST /:key bên
// dưới + lib/appData.js setAppDataValueIfVersionMatches()).
router.get('/', async (req, res) => {
  // Đo tốc độ (task #133, điều tra "màn hình load có vẻ lâu sau đăng nhập") — TẠM THỜI, chỉ log khi
  // TỔNG thời gian xử lý vượt 300ms (tránh spam log ở các lượt cache-hit vốn đã rất nhanh), giúp xác
  // định đúng phần nào chiếm nhiều thời gian nhất: đọc cache AppData, 15 truy vấn con song song
  // (Promise.all), hay bước lọc quyền tuần tự sau đó.
  const __t0 = Date.now();
  try {
    // Đọc phần "thô" (giống hệt nhau cho MỌI người dùng, khác nhau chỉ ở bước lọc quyền xem bên dưới)
    // qua các hàm CÓ CACHE ngắn hạn vài giây (lib/appData.js/taskStore.js/recordStore.js) — phát hiện
    // qua load test 500 người dùng đồng thời (tháng 8/2026): GET /api/data là API nặng nhất (đọc bảng
    // AppData + tới 14 truy vấn con song song mỗi request), tải cao khiến độ trễ tăng vọt (trung vị
    // 7s, p95 27s ở 500 người dùng) dù CSDL không phải điểm nghẽn (CPU tiến trình Node mới là điểm
    // nghẽn — dựng lại + parse JSON hàng trăm KB, lọc quyền cho từng người, MỖI request). Cache chung
    // vài giây giúp nhiều người dùng gọi gần như cùng lúc dùng chung 1 lượt đọc CSDL thay vì mỗi người
    // 1 lượt riêng — dữ liệu có thể trễ tối đa vài giây so với thời điểm ghi mới nhất (cùng mức chấp
    // nhận được như cache "users" đã áp dụng trước đó ở lib/auth.js requireAuth, xem giải thích ở đó).
    // getAllAppDataWithVersionsCached() trả object DÙNG CHUNG giữa các request — PHẢI shallow-clone
    // trước khi gán đè property lên `data` (nếu không, request khác đang đọc cùng cache sẽ thấy sai).
    const cachedAppData = await getAllAppDataWithVersionsCached();
    const __t1 = Date.now();
    const data = { ...cachedAppData.data };
    const versions = cachedAppData.versions;
    if (data.users) {
      data.moduleApproverUsernames = computeModuleApproverUsernames(data.users);
      // Có là người duyệt công phép của ai không (tab Duyệt Đơn). Bản thân cấu hình đọc qua /api/attendance-flow.
      const flowUser = data.users.find(u => u.username === req.freshUser?.username);
      data.myAttendanceApprover = !!flowUser && attendanceFlow.isApprover(flowUser, attendanceFlow.context(data[attendanceFlow.CONFIG_KEY], data.users));
      delete data[attendanceFlow.CONFIG_KEY]; delete data[require('../lib/kpiFlow').CONFIG_KEY];
      const kpiReviewKey = require('../lib/kpiReview').CONFIG_KEY; data.kpiReviewOpen = data[kpiReviewKey]?.open === true; delete data[kpiReviewKey]; delete data[require('../lib/kpiPeriod').CONFIG_KEY]; delete data[require('../lib/kpiStoreCare').CONFIG_KEY]; delete data[require('../lib/kpiSummary').CONFIG_KEY]; delete data[require('../lib/profileLink').STATE_KEY]; // chỉ báo đã mở cho nhân viên chưa, cấu hình đọc qua /api/kpi-review
      data.users = sanitizeUsersPermsForViewer(stripPasswords(data.users), req.freshUser?.username, !!req.freshUser?.perms?.admin);
    }
    // permGroups: ma trận quyền đầy đủ của từng Nhóm Phân Quyền — chỉ admin cần (xem
    // sanitizePermGroupsForViewer() ở lib/recordViewScope.js), ẩn hẳn với người khác.
    if (data.permGroups) data.permGroups = sanitizePermGroupsForViewer(data.permGroups, !!req.freshUser?.perms?.admin);
    if (data.emailConfig) data.emailConfig = sanitizeEmailConfig(data.emailConfig);
    if (data.operationOrderApiConfig) data.operationOrderApiConfig = sanitizeOperationOrderApiConfig(data.operationOrderApiConfig, !!req.freshUser?.perms?.admin);
    if (data.inventoryApiConfig) data.inventoryApiConfig = sanitizeInventoryApiConfig(data.inventoryApiConfig, !!req.freshUser?.perms?.admin);
    if (data.externalApiKeys) data.externalApiKeys = sanitizeExternalApiKeys(data.externalApiKeys, !!req.freshUser?.perms?.admin);
    if (data.attendanceClockApiKeys) data.attendanceClockApiKeys = sanitizeAttendanceClockApiKeys(data.attendanceClockApiKeys, !!req.freshUser?.perms?.admin);
    // shelfReconExtraRecipients: KHÔNG lộ map đầy đủ (người nhận email Đối Chiếu của MỌI siêu thị) qua
    // payload chung — mỗi siêu thị chỉ cần/được xem ĐÚNG danh sách của mình, qua
    // GET /api/shelf-stock/recon-recipients (routes/shelfStock.js, dept-scoped) thay vì ở đây.
    if (data.shelfReconExtraRecipients) data.shelfReconExtraRecipients = {};
    // Kết nối CSDL máy chấm công: chỉ xem qua /api/attendance-board/source.
    delete data.attendanceSourceConfig;
    delete data.attendanceSyncState;
    delete data.holidayShiftState;
    delete data.attendanceSelfEditAlerts; // chỉ Nhân Sự xem qua /api/attendance-board/self-edits
    delete data.hrPins; delete data.hrPinConfig; // mã PIN cá nhân (lib/hrPin.js), chỉ máy chủ dùng
    delete data.attendanceExplainReminder;
    delete data.attendancePunchArchiveState;
    delete data.attendanceFileIds;
    delete data.rosterFileIds;
    delete data.employmentEndState; // mốc tự khoá tài khoản người nghỉ việc, chỉ máy chủ dùng
    delete data[shiftScope.CONFIG_KEY]; delete data[shiftScope.DRAFT_KEY]; // phân ca tự động: chỉ đọc qua /api/shift-roster/auto
    delete data[require('../lib/rehire').CODES_KEY]; // chữ đầu mã nhân viên của từng công ty: chỉ đọc qua /api/hr-profile/company-codes
    delete data[ACCOUNT_MOVES_KEY]; // việc chuyển mã tạm còn dở, chỉ máy chủ dùng
    delete data[require('../lib/flowApproverGap').STATE_KEY]; // sổ các lần đã báo thiếu người duyệt, chỉ máy chủ dùng
    delete data.taskDeadlineReminder; // sổ nhắc hạn công việc (jobs/taskDeadlineReminder.js)
    delete data.checklistDeadlineRemindConfig; delete data.checklistDeadlineReminder; // nhắc hạn khắc phục: cấu hình đọc qua /api/checklist/deadline-reminder
    delete data.checklistDraftRemindConfig; delete data.checklistDraftReminder; // nhắc bài VSATTP để nháp: cấu hình đọc qua /api/checklist/draft-reminder
    delete data[require('../lib/payrollAllowance').CONFIG_KEY]; // phụ cấp trong lương: chỉ đọc qua /api/payroll/allowance-config
    if (data.attendanceHoConfig) data.attendanceHoConfig = hoShifts.publicView(data.attendanceHoConfig); // gán ca, trường hợp nuôi con nhỏ: chỉ đọc qua /api/ho-shifts
    delete data[require('../lib/payrollKpi').CONFIG_KEY]; // mức trừ lương theo KPI: chỉ đọc qua /api/payroll/kpi-config
    // tasks (Bước 6b) và mọi collection trong MIGRATED_COLLECTIONS (Bước 6c trở đi — hiện tại:
    // submissions) không còn trong dbo.AppData — nguồn riêng từ bảng của chúng. Không có
    // _versions.<key> tương ứng cho các key này (không còn khái niệm "version" AppData) — an toàn vì
    // client không còn ghi các collection này qua đường chung nữa (tasks đi qua routes/records.js, các
    // collection trong MIGRATED_COLLECTIONS đi qua routes/create.js + routes/workflow.js). systemLogs
    // KHÔNG còn trả kèm ở đây nữa (trước đây lộ cho MỌI người đăng nhập dù chỉ admin xem được trên
    // giao diện) — đọc riêng qua GET /api/log (routes/systemLog.js, chỉ admin) khi mở tab Nhật ký.
    // Đọc SONG SONG (Promise.all) thay vì tuần tự từng collection một — trước đây vòng lặp for..await
    // khiến GET /api/data phải đợi ĐỦ 13 lượt round-trip DB (mỗi collection trong MIGRATED_COLLECTIONS)
    // nối tiếp nhau, cộng dồn độ trễ mạng/DB của từng lượt (đây là nguyên nhân chính khiến lần tải dữ
    // liệu đầu tiên sau khi đăng nhập mất nhiều giây) — các collection này độc lập nhau, pool kết nối
    // (db.js, mặc định 20) thừa sức phục vụ song song, không có lý do gì phải chờ tuần tự.
    // Bước 8b — paymentRequests tách riêng khỏi vòng lặp tải chung ở dưới: loadPaymentRequestsScoped()
    // (định nghĩa cùng khuôn computeCarRegsApproverDepts()/loadCarRegsScoped() ở trên) tải qua SQL
    // where.Dept cho {phòng ban mình} ∪ {phòng ban đang là approver theo paymentDeptWorkflows} — LỖI ĐÃ
    // VÁ (đợt rà soát chuyên sâu 10/2026): trước đây chỉ tải đúng 1 phòng ban CHÍNH MÌNH, bỏ sót hẳn
    // trường hợp approver khác phòng ban với đề nghị (canViewPaymentRequest() lúc đó cũng chưa có nhánh
    // approver nên "khớp" nhau về mặt bug — nay cả 2 đã đồng bộ sửa cùng lúc). admin/paymentManage (số
    // ít) vẫn tải company-wide như cũ. filterPaymentRequestsForUser() bên dưới VẪN được áp lại y hệt
    // trước — SQL chỉ thu hẹp, không thay cho lớp chốt quyền xem thật.
    // Bước 8c — trainingDocumentProgress cùng lý do: filterTrainingDocumentProgressForUser() chỉ có
    // đúng 2 nhánh phẳng — canManageTraining (admin/trainingManage) xem HẾT, còn lại CHỈ đúng tiến độ của
    // CHÍNH MÌNH (p.username === user.username, không có OR nào khác) — tải qua where.Username ngay ở
    // SQL cho phần lớn người dùng (không có trainingManage) thay vì luôn tải TOÀN BỘ company-wide.
    // Bước 8e — operationOrders: xem chú thích đầy đủ ở isApproverForAnyOperationOrderTier() phía trên —
    // tải company-wide cho admin HOẶC người đang là approver ở BẤT KỲ tier nào (số ít), còn lại tải qua
    // where.Dept ở SQL.
    // Bước 8k/8l/8m — docs/submissions/attendanceRecords tách riêng khỏi vòng lặp tải chung, cùng lý do
    // các collection ở trên: xem chú thích đầy đủ ở loadDocsScoped()/loadSubmissionsScoped()/
    // loadAttendanceRecordsScoped() phía trên.
    // Mua Hàng > BAS (v23.30) — vendors/rebateTerms/rebateCalculations loại khỏi vòng phát TOÀN BỘ cho
    // MỌI người dùng đã đăng nhập (khác checklistTemplates/danh mục chung — dữ liệu ở đây là điều khoản
    // chiết khấu/số tiền thật với NCC, đúng tinh thần "dữ liệu nhạy cảm" đã áp dụng cho payslips/
    // employeeProfiles). Phục vụ riêng qua routes/purchasing.js, gác đúng canManageVendors/
    // canManageTerms/canViewReport (lib/vendorRebate.js) thay vì để lọt company-wide qua đường này.
    // LAZY_DATA_GROUP_COLLECTION_KEYS (Lớp 3a, task #188, định nghĩa cùng LAZY_DATA_GROUPS phía dưới
    // trong file — tham chiếu được ở đây vì hàm này chỉ THỰC THI lúc có request, lúc đó cả module đã nạp
    // xong): 33 collection giờ tải LƯỜI qua GET /api/data/lazy/:groupKey (xem TAB_DATA_GROUPS ở
    // public/js/core.js), không còn đi qua vòng tải chung ở đây nữa.
    const migratedList = [...MIGRATED_COLLECTIONS].filter(c => !LAZY_DATA_GROUP_COLLECTION_KEYS.has(c) && c !== 'paymentRequests' && c !== 'trainingDocumentProgress' && c !== 'operationOrders' && c !== 'carRegs' && c !== 'officeReqs' && c !== 'itPriceApprovals' && c !== 'vppRegistrations' && c !== 'budgetEntries' && c !== 'docs' && c !== 'submissions' && c !== 'vendors' && c !== 'rebateTerms' && c !== 'rebateCalculations' && c !== 'notifications');
    const canManageTrainingFlat = !!(req.freshUser?.perms?.admin || req.freshUser?.perms?.trainingManage);
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Trung bình) — cùng lý do loadItPriceApprovalsScoped()
    // ở trên: deptViewScopeConfig['operationOrder'] (extraViewers/managerCanView) chưa từng được đọc ở
    // đây — getForCollectionByDeptCached() phía dưới chỉ tải đúng phòng ban user, không bù được nhánh đó.
    const operationOrderScopeCfg = moduleViewConfig(data, 'operationOrder', 'DEPT');
    const isOperationOrderExtraViewer = !!(req.freshUser?.username && operationOrderScopeCfg.extraViewers.includes(req.freshUser.username));
    const canSeeAllOperationOrders = !!req.freshUser?.perms?.admin || isApproverForAnyOperationOrderTier(req.freshUser, data)
      || isExtraApprovalLayerApprover(req.freshUser, data, ['OPERATION_ORDER_STORE', 'OPERATION_ORDER_HO'])
      || isOperationOrderExtraViewer || operationOrderScopeCfg.managerCanView;
    const [tasksResult, workItemsResult, paymentRequestsResult, trainingDocumentProgressResult, operationOrdersResult, carRegsResult, officeReqsResult, itPriceApprovalsResult, vppRegistrationsResult, budgetEntriesResult, docsResult, submissionsResult, ...collectionResults] = await Promise.all([
      getAllTasksCached(),
      getAllWorkItemsCached(),
      loadPaymentRequestsScoped(req.freshUser, data),
      canManageTrainingFlat
        ? getAllForCollectionCached('trainingDocumentProgress')
        : getForCollectionByUsernameCached('trainingDocumentProgress', req.freshUser?.username),
      canSeeAllOperationOrders
        ? getAllForCollectionCached('operationOrders')
        : getForCollectionByDeptCached('operationOrders', req.freshUser?.dept),
      loadCarRegsScoped(req.freshUser, data),
      loadOfficeReqsScoped(req.freshUser, data),
      loadItPriceApprovalsScoped(req.freshUser, data),
      loadVppRegistrationsScoped(req.freshUser, data),
      loadBudgetEntriesScoped(req.freshUser, data),
      loadDocsScoped(req.freshUser, data),
      loadSubmissionsScoped(req.freshUser, data),
      ...migratedList.map(collection => getAllForCollectionCached(collection))
    ]);
    const __t2 = Date.now();
    data.tasks = tasksResult;
    // operationWorkItems: cây công việc Thực hiện/Nghiệm thu của Vận Hành — nguồn riêng
    // dbo.OperationWorkItems (lib/operationWorkItemStore.js), cùng khuôn tasks ở trên (không nằm trong
    // dbo.AppData, không có _versions.operationWorkItems tương ứng).
    data.operationWorkItems = workItemsResult;
    data.paymentRequests = paymentRequestsResult;
    data.trainingDocumentProgress = trainingDocumentProgressResult;
    data.operationOrders = operationOrdersResult;
    data.carRegs = carRegsResult;
    data.officeReqs = officeReqsResult;
    data.itPriceApprovals = itPriceApprovalsResult;
    data.vppRegistrations = vppRegistrationsResult;
    data.budgetEntries = budgetEntriesResult;
    data.docs = docsResult;
    data.submissions = submissionsResult;
    // checklistSubmissions/budgetLines/attendanceRecords: chuyển sang GET /api/data/lazy/:groupKey (Lớp
    // 3a, task #188) — KHÔNG còn tải ở đây nữa, xem LAZY_DATA_GROUPS phía dưới trong file.
    migratedList.forEach((collection, i) => { data[collection] = collectionResults[i]; });

    // Lọc lại quyền XEM phía server cho các collection trước đây chỉ ẩn ở giao diện (xem
    // lib/recordViewScope.js) — ai gọi thẳng GET /api/data cũng không còn đọc được hồ sơ ngoài phạm vi
    // phòng ban/quyền xem của mình nữa.
    if (data.docs) data.docs = filterDocsForUser(data.docs, req.freshUser, data);
    if (data.submissions) data.submissions = filterSubmissionsForUser(data.submissions, req.freshUser, data);
    if (data.internalPosts) data.internalPosts = filterInternalPostsForUser(data.internalPosts, req.freshUser);
    if (data.reportPeriods) data.reportPeriods = sanitizeReportPeriodsForUser(data.reportPeriods, req.freshUser);
    // trainingTests/trainingTestSubmissions/trainingRegistrations/trainingClasses/careerPathConfirmations/
    // recruitmentReferrals/hrFeedback/onboardingProgress: chuyển sang GET /api/data/lazy/internalHub
    // (+/lazy/hrFeedback riêng) — Lớp 3a, task #188. Lọc quyền xem HỆT như trước (chỉ đổi thời điểm),
    // xem LAZY_DATA_GROUPS phía dưới trong file.
    // trainingDocumentProgress (video/PDF phải xem hết mới tính hoàn thành): giây/trang đã xem của TỪNG
    // người — dữ liệu theo dõi riêng tư, GIỮ NGUYÊN ở đây (đã tải SQL-scoped riêng ở trên, không thuộc
    // Lớp 3a).
    if (data.trainingDocumentProgress) data.trainingDocumentProgress = filterTrainingDocumentProgressForUser(data.trainingDocumentProgress, req.freshUser);
    // reportEntries: cùng dạng lỗ hổng như docs/submissions ở trên — GET /api/data trước đây trả nguyên
    // báo cáo (kể cả bản NHÁP đang soạn dở) của MỌI người ở MỌI phòng ban cho bất kỳ ai đã đăng nhập,
    // trong khi renderPrEntryTable() (index.html) chỉ ẩn ở giao diện theo đúng logic canViewReportEntry().
    if (data.reportEntries) data.reportEntries = filterReportEntriesForUser(data.reportEntries, req.freshUser, data);
    // contracts/carRegs/officeReqs/meetings/meetingMinutes: cùng dạng lỗ hổng như docs/submissions —
    // trước đây 5 collection này hoàn toàn KHÔNG được lọc lại ở server (chỉ ẩn ở renderContracts()/
    // renderCarRegs()/renderOfficeReqs()/renderMeetings()/canViewMeetingMinutesRecord() phía giao
    // diện), để lộ toàn bộ hợp đồng, phiếu xe, đề xuất văn phòng, lịch họp và đặc biệt Biên Bản Họp
    // (nội dung "Ý kiến chỉ đạo" nội bộ) của MỌI phòng ban cho bất kỳ ai gọi thẳng GET /api/data. Dùng
    // "data" (đã đọc đủ mọi *DeptWorkflows ở trên) làm appData cho 3 hàm cần tra cứu quy trình duyệt.
    if (data.contracts) data.contracts = filterContractsForUser(data.contracts, req.freshUser, data);
    if (data.carRegs) data.carRegs = filterCarRegsForUser(data.carRegs, req.freshUser, data);
    if (data.officeReqs) data.officeReqs = filterOfficeReqsForUser(data.officeReqs, req.freshUser, data);
    if (data.meetings) data.meetings = filterMeetingsForUser(data.meetings, req.freshUser, data);
    if (data.meetingMinutes) data.meetingMinutes = filterMeetingMinutesForUser(data.meetingMinutes, req.freshUser);
    // itPriceApprovals: cùng dạng lỗ hổng như 9 collection ở trên — theo đúng khuôn carRegs/officeReqs
    // (dept-workflow) — xem lib/recordViewScope.js canViewItPriceApproval(). itSupportTickets chuyển
    // sang GET /api/data/lazy/itSupport (Lớp 3a, task #188).
    if (data.itPriceApprovals) data.itPriceApprovals = filterItPriceApprovalsForUser(data.itPriceApprovals, req.freshUser, data);
    // uniformPeriods/uniformIssuances/uniformStockAdjustments/uniformTransfers: chuyển sang GET
    // /api/data/lazy/uniform (Lớp 3a, task #188).
    // budgetEntries: cùng dạng lỗ hổng như itPriceApprovals ở trên — hồ sơ ngân sách của ĐƠN VỊ (kể cả
    // bản NHÁP đang soạn dở) chỉ nên lộ cho đúng phòng ban mình + người có budgetManage/budgetAggregate/
    // admin — xem lib/recordViewScope.js canViewBudgetEntry(). budgetLines chuyển sang GET
    // /api/data/lazy/budget (Lớp 3a, task #188).
    if (data.budgetEntries) data.budgetEntries = filterBudgetEntriesForUser(data.budgetEntries, req.freshUser, data);
    // Vận Hành (operationOrders/operationStoreOpenings/operationRepairs) — cùng khuôn budgetEntries ở
    // trên, xem lib/recordViewScope.js canViewOperationOrder()/canViewOperationStoreOpening()/
    // canViewOperationRepair().
    if (data.operationOrders) data.operationOrders = filterOperationOrdersForUser(data.operationOrders, req.freshUser, data);
    if (data.operationStoreOpenings) data.operationStoreOpenings = filterOperationStoreOpeningsForUser(data.operationStoreOpenings, req.freshUser, data);
    if (data.operationRepairs) data.operationRepairs = filterOperationRepairsForUser(data.operationRepairs, req.freshUser, data);
    // shelfLocations/shelfRecords (Kiểm Soát Hàng Hóa, Phase 1 MVP 11/2026) — cùng khuôn 3 collection
    // Vận Hành ở trên: mặc định mỗi siêu thị chỉ xem đúng dept mình, shelfReportView {all,depts[]}
    // (12/2026) xem theo danh sách siêu thị được gán (nhiều Quản lý vùng độc lập).
    // LỖI NGHIÊM TRỌNG ĐÃ VÁ (12/2026, người dùng báo trực tiếp — "vài siêu thị báo đã ghi nhận lên
    // kệ nhưng admin không thấy" + lỗi "Mã quầy kệ đã tồn tại" dù danh sách hiện rỗng): shelfLocations/
    // shelfRecords đã "tốt nghiệp" bảng riêng dbo.ShelfLocations/ShelfRecords (BƯỚC 8, DEDICATED_TABLES ở
    // lib/recordStore.js) nhưng CHƯA được thêm vào migratedList/MIGRATED_COLLECTIONS ở trên — nên trước
    // đây `data.shelfLocations`/`shelfRecords` ở đây vẫn là NGUYÊN giá trị cũ lấy từ `cachedAppData`
    // (đóng băng ĐÚNG lúc "tốt nghiệp" bảng, KHÔNG BAO GIỜ cập nhật nữa) thay vì đọc bảng thật — mọi Ghi
    // Nhận/Quầy Kệ tạo/sửa SAU thời điểm đó không bao giờ hiện trên màn hình ở BẤT KỲ phiên tải trang
    // nào (dù vẫn ghi đúng vào CSDL thật qua createForCollection/withLockedRecordForCollection — nên
    // dup-check lúc Tạo Mới vẫn phát hiện đúng trùng mã dù danh sách hiển thị trống, đúng y hệt triệu
    // chứng người dùng báo). Đọc lại ĐÚNG bảng thật ở đây (cùng cơ chế getAllForCollectionCached() dùng
    // cho migratedList phía trên), ghi đè hẳn snapshot cũ TRƯỚC khi lọc quyền xem.
    // shelfStockThresholds CỐ Ý KHÔNG nằm trong đợt vá này (khác 2 key ngay trên) — collection này CHƯA
    // từng "tốt nghiệp" bảng riêng (KHÔNG có trong DEDICATED_TABLES/sql/schema.sql, vẫn là 1 key AppData
    // thường qua withLockedAppDataValue, xem routes/shelfStock.js) nên `data.shelfStockThresholds` ở
    // dưới (từ cachedAppData) vốn LUÔN mới nhất sẵn (lib/appData.js tự kiểm SELECT MAX(UpdatedAt) mỗi lần
    // gọi) — KHÔNG có lỗi đóng băng nào ở đây. LỖI ĐÃ VÁ (phát hiện qua agent review độc lập, trước khi
    // merge): bản vá lần đầu lỡ gộp CẢ shelfStockThresholds vào getAllForCollectionCached() như 2 key
    // trên — vì key này KHÔNG có trong DEDICATED_TABLES, hàm đó rơi về đọc AppData qua
    // collectionCache 3 giây (lib/recordStore.js) mà writes KHÔNG hề invalidate (chỉ appData.js tự biết
    // invalidate cache CỦA RIÊNG NÓ) — vô tình TẠO MỚI 1 cửa sổ trễ ~3 giây trước đó không hề có. Giữ
    // nguyên đọc thẳng data.shelfStockThresholds (đã luôn mới), chỉ lọc quyền xem như cũ.
    const [freshShelfLocations, freshShelfRecords] = await Promise.all([
      getAllForCollectionCached('shelfLocations'),
      getAllForCollectionCached('shelfRecords')
    ]);
    data.shelfLocations = filterShelfLocationsForUser(freshShelfLocations, req.freshUser);
    data.shelfRecords = filterShelfRecordsForUser(freshShelfRecords, req.freshUser);
    data.shelfStockThresholds = filterShelfStockThresholdsForUser(data.shelfStockThresholds, req.freshUser);
    // stocktakeSessions (📋 Kiểm Kê Tab 1, Phase 1 MVP 11/2026) — PHÁT HIỆN lúc code Tab 1: collection
    // KHÔNG nằm trong danh sách chặn hẳn ở trên (chỉ employeeProfiles/.../payrollPeriods), nên nếu không
    // lọc ở đây sẽ lộ kỳ kiểm kê của MỌI siêu thị cho MỌI tài khoản qua GET /api/data chung — xem
    // filterStocktakeSessionsForUser() ở lib/recordViewScope.js.
    // LỖI NGHIÊM TRỌNG ĐÃ VÁ (12/2026, cùng đợt rà soát phát hiện bug shelfLocations/shelfRecords/
    // shelfStockThresholds ở trên): 7 collection Kiểm Kê dưới đây CŨNG đã "tốt nghiệp" bảng riêng
    // (DEDICATED_TABLES, BƯỚC 8) nhưng CŨNG chưa vào migratedList/MIGRATED_COLLECTIONS — cùng rủi ro đọc
    // snapshot CŨ đóng băng từ cachedAppData thay vì bảng thật. Tác động thực tế NHẸ HƠN shelfLocations
    // (module Kiểm Kê dùng route /api/stocktake/* riêng cho hầu hết thao tác, không phụ thuộc DB.* bulk
    // này làm nguồn chính — trừ fallback của 📊 Báo Cáo dùng chung và lần nạp đầu DB.kiemKeShelfLocations)
    // nhưng vẫn là cùng 1 lỗ hổng — vá dứt điểm luôn, không để dành gây lỗi ẩn về sau.
    const [
      freshStocktakeSessions, freshStocktakeCounts, freshStocktakeUserAccess,
      freshStocktakeShelfConfirmations, freshStocktakeShelfKiemSoatConfirmations,
      freshStocktakeShelfGomMaConfirmations, freshKiemKeShelfLocations
    ] = await Promise.all([
      getAllForCollectionCached('stocktakeSessions'),
      getAllForCollectionCached('stocktakeCounts'),
      getAllForCollectionCached('stocktakeUserAccess'),
      getAllForCollectionCached('stocktakeShelfConfirmations'),
      getAllForCollectionCached('stocktakeShelfKiemSoatConfirmations'),
      getAllForCollectionCached('stocktakeShelfGomMaConfirmations'),
      getAllForCollectionCached('kiemKeShelfLocations')
    ]);
    data.stocktakeSessions = filterStocktakeSessionsForUser(freshStocktakeSessions, req.freshUser);
    // stocktakeCounts/stocktakeUserAccess (Tab 2/3/4 + Tab 8, 12/2026) — CÙNG lý do stocktakeSessions
    // ngay trên: chặn lộ chéo siêu thị / lộ cấu hình quyền người khác qua GET /api/data chung.
    data.stocktakeCounts = filterStocktakeCountsForUser(freshStocktakeCounts, req.freshUser);
    data.stocktakeUserAccess = filterStocktakeUserAccessForUser(freshStocktakeUserAccess, req.freshUser);
    data.stocktakeShelfConfirmations = filterStocktakeShelfConfirmationsForUser(freshStocktakeShelfConfirmations, req.freshUser);
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12/2026): 2 collection song sinh của stocktakeShelfConfirmations
    // ngay trên (Tab 6 Xác Nhận Kiểm Soát/Gom Mã, thêm SAU) bị bỏ sót khỏi lọc này — lộ chéo siêu thị
    // qua GET /api/data chung cho mọi tài khoản đã đăng nhập.
    data.stocktakeShelfKiemSoatConfirmations = filterStocktakeShelfKiemSoatConfirmationsForUser(freshStocktakeShelfKiemSoatConfirmations, req.freshUser);
    data.stocktakeShelfGomMaConfirmations = filterStocktakeShelfGomMaConfirmationsForUser(freshStocktakeShelfGomMaConfirmations, req.freshUser);
    // kiemKeShelfLocations (Tab 5, 12/2026) — danh mục quầy kệ RIÊNG của Kiểm Kê (tách khỏi shelfLocations
    // dùng chung với Kiểm Soát Hàng Hóa) — cùng lý do lọc chéo siêu thị như các collection Kiểm Kê khác ở
    // trên, truyền thêm `data` để filter đọc được data.stocktakeUserAccess (allowlist đa siêu thị).
    data.kiemKeShelfLocations = filterKiemKeShelfLocationsForUser(freshKiemKeShelfLocations, req.freshUser, data);
    // operationExecutionPeriods/operationWorkItems: LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao) — dời
    // xuống SAU vòng lặp Khối 0 (PQ-01, bên dưới), xem chú thích đầy đủ tại đó. TRƯỚC ĐÂY 2 khối này
    // chạy Ở ĐÂY (trước Khối 0), tính visibleStoreOpeningIds/visibleRepairIds từ data.operationStoreOpenings/
    // data.operationRepairs CHƯA bị zero — tắt moduleAccess.vanHanh cho 1 tài khoản vẫn còn nguyên
    // operationWorkItems/operationExecutionPeriods (tên/mô tả/người phụ trách công việc nội bộ) dù 2
    // collection cha đã bị Khối 0 zero đúng ngay sau đó.
    // vppRegistrations: cùng dạng lỗ hổng như itPriceApprovals/budgetEntries ở trên — collection DUY
    // NHẤT trong nhóm dept-workflow trước đây KHÔNG được lọc lại ở server (chỉ ẩn ở
    // renderVppRegistrations()), để lộ đăng ký/chi tiêu văn phòng phẩm (kể cả bản NHÁP) của MỌI phòng
    // ban cho bất kỳ ai gọi thẳng GET /api/data. Xem lib/recordViewScope.js canViewVppRegistration().
    if (data.vppRegistrations) data.vppRegistrations = filterVppRegistrationsForUser(data.vppRegistrations, req.freshUser, data);
    // licenses (Hành Chính — Giấy Phép): quyền phẳng riêng module (licenseCreate/licenseApprove/
    // licenseView), KHÔNG theo phòng ban — xem lib/recordViewScope.js canViewLicense().
    if (data.licenses) data.licenses = filterLicensesForUser(data.licenses, req.freshUser);
    // itServiceRenewals chuyển sang GET /api/data/lazy/itSupport (Lớp 3a, task #188).
    // paymentRequests (Tổng Hợp — Thanh Toán): collection TÀI CHÍNH duy nhất còn lại chưa lọc lại ở
    // server — xem lib/recordViewScope.js canViewPaymentRequest().
    if (data.paymentRequests) data.paymentRequests = filterPaymentRequestsForUser(data.paymentRequests, req.freshUser, data);
    // hrFeedback chuyển sang GET /api/data/lazy/hrFeedback (Lớp 3a, task #188).
    // hrProcesses (Nhân Sự > Onboarding/Offboarding v2 — checklist theo giai đoạn): nhiều bên liên quan
    // cùng theo dõi (HR, IT, Tài chính, Quản lý trực tiếp, người được giao việc riêng) — xem
    // lib/recordViewScope.js canViewHrProcess(). GIỮ NGUYÊN ở đây (KHÔNG chuyển sang lazy — đọc chéo lúc
    // finishLogin() để quyết định hiện/ẩn nút điều hướng Nhân Sự Onboarding/Offboarding, xem
    // canAccessHrLifecycleModule() ở core.js).
    if (data.hrProcesses) data.hrProcesses = filterHrProcessesForUser(data.hrProcesses, req.freshUser);
    // careerPathConfirmations/laborContracts/attendanceRecords/leaveBalances/leaveRequests/shiftRoster/
    // shiftSwapRequests/payrollPeriods/payslips: chuyển sang GET /api/data/lazy/internalHub|laborContract|
    // attendance|payroll tương ứng (Lớp 3a, task #188). Lọc quyền xem HỆT như trước.
    // checklistTemplates/checklistSubmissions (Checklist Đánh Giá Siêu Thị): chuyển sang GET
    // /api/data/lazy/checklist (Lớp 3a, task #188). Lọc quyền xem HỆT như trước.
    // notifications: KHÔNG còn trả qua GET /api/data (Lớp 3a, task #187) — client không hề đọc
    // DB.notifications (chuông header luôn dùng GET /api/notifications riêng, xem routes/notifications.js),
    // field này hoàn toàn thừa từ khi migrate sang MIGRATED_COLLECTIONS, chỉ tốn 1 round-trip SQL mỗi lần
    // gọi. Vẫn nằm trong MIGRATED_COLLECTIONS (lib/recordStore.js) và vẫn bị loại khỏi migratedList ở trên
    // (không đi qua vòng lặp chung) — chỉ là không còn nhánh fetch/gán/lọc riêng nào ở đây nữa.
    // employeeProfiles: PHÁT HIỆN khi làm Công & Phép (Đợt 3/4) — collection này CHƯA TỪNG được lọc/ẩn ở
    // đây, lộ NGUYÊN VẸN hồ sơ nhân sự đầy đủ (có thể gồm CCCD/người phụ thuộc/học vấn, xem
    // lib/employeeProfile.js) của MỌI nhân viên cho bất kỳ ai gọi thẳng GET /api/data — dù màn "Hồ Sơ
    // Nhân Sự" vẫn hoạt động đúng (luôn gọi route riêng /api/hr-profile/* có strip field theo vai trò,
    // không hề đọc DB.employeeProfiles ở client). Việc CẦN duy nhất từ client cho module Công & Phép mới
    // là employeeCode của CHÍNH người xem (phân biệt "Của Tôi" khỏi dữ liệu người khác xem được qua vai
    // trò quản lý) — trả đúng 1 field nhỏ đó (myEmployeeCode) thay vì cả mảng, rồi bỏ hẳn field gốc khỏi
    // response chung (cùng tinh thần systemLogs đã bỏ khỏi đây trước đó).
    if (data.employeeProfiles) {
      const myProfile = findProfileByUsername(withAccounts(data.employeeProfiles, data.users), req.freshUser?.username);
      data.myEmployeeCode = myProfile ? myProfile.employeeCode : null;
      delete data.employeeProfiles;
    }
    // LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): orgChartVersions (AppData key thô, lib/orgChart.js) là
    // KHOÁ DUY NHẤT lưu toàn bộ cây Cơ Cấu Tổ Chức + Luồng Đánh Giá KPI Theo Vị Trí (node/version
    // lifecycle, quan hệ đánh giá KPI giữa các vị trí) — `const data = { ...cachedAppData.data }` ở đầu
    // handler này spread TẤT CẢ key AppData, nên key này CHƯA TỪNG bị lọc/xoá ở đây lộ NGUYÊN VẸN cho
    // BẤT KỲ ai đã đăng nhập gọi GET /api/data, bất kể orgChartManage/nhanSuManage/kpiFlowConfigManage/
    // moduleAccess.orgChart (routes/orgChart.js — nguồn DUY NHẤT client thực sự đọc dữ liệu này qua
    // GET /api/org-chart/versions* — đã gác đúng cả 2 lớp từ trước, xem requireOrgChartModuleAccess()).
    // Client KHÔNG hề đọc `DB.orgChartVersions` (module-orgchart.js luôn gọi route riêng), nên xoá hẳn
    // field này khỏi response chung — cùng khuôn employeeProfiles/systemLogs ở trên, không cần giữ lại
    // field dẫn xuất nào (khác employeeProfiles còn giữ `myEmployeeCode`).
    delete data.orgChartVersions;
    // orgChartDiagramNodes: cùng lý do (client luôn gọi GET /api/org-chart/diagram-nodes riêng, không
    // đọc DB.orgChartDiagramNodes) — xem chú thích orgChartVersions ngay trên.
    delete data.orgChartDiagramNodes;
    // tasks: cùng dạng lỗ hổng như 9 collection ở trên — trước đây hoàn toàn KHÔNG được lọc lại ở
    // server (chỉ ẩn ở renderTasks() qua canViewTaskRecord()), để lộ toàn bộ Công Việc công ty (kể cả
    // nội dung "Ý kiến chỉ đạo" nhạy cảm) cho bất kỳ ai gọi thẳng GET /api/data.
    if (data.tasks) data.tasks = filterTasksForUser(data.tasks, req.freshUser, data);
    // onboardingProgress (Đào Tạo — Hội Nhập Nhân Viên Mới): trước đây hoàn toàn KHÔNG được lọc lại ở
    // server (chỉ ẩn ở giao diện), để lộ nội dung "stage3Note" (nhận xét đánh giá thử việc, mang tính
    // chất như đánh giá hiệu suất) của MỌI nhân viên cho bất kỳ ai gọi thẳng GET /api/data — xem
    // lib/recordViewScope.js canViewOnboardingProgress().
    if (data.onboardingProgress) data.onboardingProgress = filterOnboardingProgressForUser(data.onboardingProgress, req.freshUser, data);

    // PQ-01: "Khối 0" (moduleAccess) chỉ có gate ở CLIENT (public/js/core.js hasModuleAccess()) — với 6
    // module "mở sẵn cho mọi nhân viên" không có quyền chi tiết nào chặn XEM (doc/submission/task/
    // internal/contract/itSupport, xem MODULE_ACCESS_GATED_COLLECTIONS ở lib/recordViewScope.js), admin
    // tắt moduleAccess cho 1 user cụ thể vẫn không chặn được GET /api/data gọi thẳng — bổ sung mirror
    // gate ở đây, CHỈ cho đúng 6 module này (phần còn lại đã có quyền chi tiết riêng chặn rồi).
    // 9/2026: danh sách collection của module "internal" đã được mở rộng đủ 16 collection của CẢ 5 sub-tab
    // (Nhịp Sống HCRC/Đào Tạo/Tuyển Dụng/Góc Chia Sẻ/HCRC Đồng Hành) — xem chú thích tại
    // MODULE_ACCESS_GATED_COLLECTIONS. Vòng lặp bên dưới không đổi.
    for (const [moduleKey, collections] of Object.entries(MODULE_ACCESS_GATED_COLLECTIONS)) {
      if (hasModuleAccessServer(req.freshUser, moduleKey)) continue;
      for (const col of collections) {
        // hrFeedback: PHÁT HIỆN mức Cao (đợt audit chuyên sâu 9/2026, gộp từ cụm Vận Hành) — collection
        // này dùng CHUNG module 'internal' (gửi câu hỏi) VÀ module 'hr' (nhanSuManage xem/phản hồi qua
        // màn "🤝 Quản Lý & Phản Hồi Ý Kiến"). Zero cứng theo ĐÚNG 1 điều kiện 'internal' như mọi
        // collection khác trong vòng lặp này sẽ làm chết hẳn màn Nhân Sự khi tắt module Truyền Thông Nội
        // Bộ cho 1 tài khoản dù họ có đủ moduleAccess.hr + nhanSuManage — dùng gate OR riêng (xem
        // canAccessHrFeedbackModuleServer()) thay vì zero vô điều kiện.
        if (col === 'hrFeedback' && canAccessHrFeedbackModuleServer(req.freshUser)) continue;
        // docs — LỖI ĐÃ VÁ (rà soát chuyên sâu 4-agent song song, 9/2026): zero cứng data.docs khi tắt
        // moduleAccess.doc không loại trừ người CHỈ là approver "Nhóm Phê Duyệt Cuối" (DOC) —
        // loadDocsScoped() (trên) đã tính đúng isExtraApprovalLayerApprover() để NẠP dữ liệu cho họ, vòng
        // lặp này lại XOÁ SẠCH ngay sau đó nếu admin tắt module Tài Liệu cho đúng tài khoản "duyệt cấp
        // cao" đó (hợp lý về nghiệp vụ — họ không dùng module Tài Liệu thường xuyên) — hồ sơ có thể kẹt
        // vĩnh viễn ở bước họ phụ trách nếu họ là approver DUY NHẤT của lớp đó. Mirror ĐÚNG khuôn
        // hrFeedback ở trên: nới gate bằng OR thay vì zero vô điều kiện.
        if (col === 'docs' && isExtraApprovalLayerApprover(req.freshUser, data, ['DOC'])) continue;
        // carRegs/officeReqs/vppRegistrations/paymentRequests/operationOrders — LỖI ĐÃ VÁ (re-audit lần
        // 10, mức Cao — "Khối-0 zero-out loop xoá luôn dữ liệu Nhóm Phê Duyệt Cuối cho 5 module"): CÙNG
        // lỗi/CÙNG cách vá như nhánh 'docs' ngay trên — loadCarRegsScoped()/loadOfficeReqsScoped()/
        // loadVppRegistrationsScoped()/loadPaymentRequestsScoped()/canSeeAllOperationOrders() (trên) đã
        // tính đúng isExtraApprovalLayerApprover() để NẠP hồ sơ cho người CHỈ là approver "Nhóm Phê
        // Duyệt Cuối" của module đó, nhưng vòng lặp này lại XOÁ SẠCH ngay sau đó nếu admin tắt
        // moduleAccess tương ứng (hợp lý nghiệp vụ — họ không dùng module đó hàng ngày, chỉ được thêm
        // vào nhóm phê duyệt cuối) — nếu họ là approver DUY NHẤT của lớp đó, hồ sơ kẹt PENDING vĩnh viễn
        // không ai thấy để xử lý. Nới gate bằng OR thay vì zero vô điều kiện, đúng khuôn nhánh 'docs'.
        if (col === 'carRegs' && isExtraApprovalLayerApprover(req.freshUser, data, ['CAR'])) continue;
        if (col === 'officeReqs' && isExtraApprovalLayerApprover(req.freshUser, data, ['OFFICE_BUY', 'OFFICE_FIX'])) continue;
        if (col === 'vppRegistrations' && isExtraApprovalLayerApprover(req.freshUser, data, ['VPP'])) continue;
        if (col === 'paymentRequests' && isExtraApprovalLayerApprover(req.freshUser, data, ['PAYMENT'])) continue;
        if (col === 'operationOrders' && isExtraApprovalLayerApprover(req.freshUser, data, ['OPERATION_ORDER_STORE', 'OPERATION_ORDER_HO'])) continue;
        // submissions/contracts — xem chú thích đầy đủ ở isApprovalGroupMemberForModule() phía trên.
        if (col === 'submissions' && isApprovalGroupMemberForModule(req.freshUser, data, 'submissionApprovalGroups')) continue;
        if (col === 'contracts' && isApprovalGroupMemberForModule(req.freshUser, data, 'contractApprovalGroups')) continue;
        // submissions — LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình): "Xin ý kiến"
        // (opinionRequestees) là tính năng gán tay 1 người CỤ THỂ cho ĐÚNG 1 tờ trình, thường nhắm tới
        // đúng nhóm người KHÔNG dùng module Văn Bản Trình thường xuyên (nên admin mới tắt moduleAccess.
        // submission cho họ) — canViewSubmission() đã tính đúng nhánh này nhưng vòng lặp Khối 0 lại zero
        // CẢ MẢNG trước khi họ kịp thấy. Lọc THEO TỪNG PHẦN TỬ (chỉ giữ đúng tờ trình họ được xin ý kiến),
        // KHÔNG cấp quyền xem TOÀN BỘ submissions như nhánh isApprovalGroupMemberForModule ở trên.
        if (col === 'submissions') {
          if (Array.isArray(data.submissions)) {
            data.submissions = data.submissions.filter(s => (s.opinionRequestees || []).includes(req.freshUser.username));
          }
          continue;
        }
        // itPriceApprovals — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Cao): mảng này gộp CẢ
        // 2 priceType (RETAIL/WHOLESALE) nhưng module 'itSupport' giờ không còn là cổng DUY NHẤT (RETAIL
        // đi qua 'muaHang', WHOLESALE đi qua 'vanHanh', xem canAccessItPriceApprovalModuleServer() ở
        // lib/recordViewScope.js) — zero CẢ MẢNG khi chỉ tắt 'itSupport' xoá nhầm cả phần hồ sơ mà user
        // vẫn đủ quyền xem qua 'muaHang'/'vanHanh'. Lọc THEO TỪNG PHẦN TỬ thay vì zero vô điều kiện.
        // Chuyển Tiếp Xin Ý Kiến (11/2026) — thêm OR isForwardThreadParticipant(): đúng mục đích tính
        // năng là nhờ Ý KIẾN CHUYÊN VIÊN NGOÀI luồng duyệt thường (thường KHÔNG có moduleAccess.itSupport/
        // muaHang/vanHanh nào) — thiếu nhánh này thì vòng lặp Khối 0 xoá sạch NGAY hồ sơ vừa được chuyển
        // tiếp cho họ trước khi filterItPriceApprovalsForUser() (đã tính đúng isForwardThreadParticipant())
        // kịp áp dụng, tính năng coi như không hoạt động cho đúng nhóm người nó được xây ra để phục vụ.
        if (col === 'itPriceApprovals') {
          if (Array.isArray(data.itPriceApprovals)) {
            data.itPriceApprovals = data.itPriceApprovals.filter(p =>
              canAccessItPriceApprovalModuleServer(req.freshUser, p.priceType, data, p) || isForwardThreadParticipant(req.freshUser, p));
          }
          continue;
        }
        if (data[col]) data[col] = [];
      }
    }
    // operationExecutionPeriods: mirror phạm vi xem của hồ sơ nguồn (đã lọc + Khối 0 zero xong ở trên) —
    // xem lib/recordViewScope.js canViewOperationExecutionPeriod(). Đã tự động zero khi vanHanh tắt (có
    // mặt trong MODULE_ACCESS_GATED_COLLECTIONS.vanHanh) — dòng dưới chỉ còn lọc phạm vi theo dept/quyền
    // chi tiết cho trường hợp module VẪN bật.
    if (data.operationExecutionPeriods) data.operationExecutionPeriods = filterOperationExecutionPeriodsForUser(data.operationExecutionPeriods, req.freshUser, data);
    // operationWorkItems: cây công việc Thực hiện/Nghiệm thu — không phải collection dept-workflow độc
    // lập, mà LỒNG theo hồ sơ Mở mới/Sửa chữa (sourceType/sourceId) — lọc theo đúng phạm vi xem của hồ
    // sơ nguồn (đã lọc + Khối 0 zero xong ở trên), tránh lộ tên/mô tả/người phụ trách công việc nội bộ
    // siêu thị khác phòng ban (hoặc của tài khoản đã bị khoá module Vận Hành) cho bất kỳ ai gọi thẳng
    // GET /api/data.
    if (data.operationWorkItems) {
      const visibleStoreOpeningIds = new Set((data.operationStoreOpenings || []).map(o => o.id));
      const visibleRepairIds = new Set((data.operationRepairs || []).map(o => o.id));
      data.operationWorkItems = data.operationWorkItems.filter(w => {
        if (w.sourceType === 'OPERATION_STORE_OPENING') return visibleStoreOpeningIds.has(w.sourceId);
        if (w.sourceType === 'OPERATION_REPAIR') return visibleRepairIds.has(w.sourceId);
        return false;
      });
    }

    data._versions = versions;
    const __tNow = Date.now();
    const __tTotal = __tNow - __t0;
    if (__tTotal > 300) {
      console.log(`⏱️ GET /api/data (${req.freshUser?.username || '?'}): đọc cache AppData=${__t1 - __t0}ms, ` +
        `15 truy vấn con song song=${__t2 - __t1}ms, lọc quyền + dựng JSON=${__tNow - __t2}ms, TỔNG=${__tTotal}ms`);
    }
    res.json(data);
  } catch (err) {
    sendServerError(res, 500, err, 'GET /api/data', 'Không thể tải dữ liệu từ SQL Server');
  }
});

// LAZY_DATA_GROUPS (Lớp 3a, task #188 — tiếp theo Lớp 1/Lớp 2 ở task #133): các collection đã xác
// nhận AN TOÀN để tải LƯỜI theo tab (không đọc bởi buildDashboardCards()/getMyPendingApprovals()/
// updateApprovalHubBadge() — 3 hàm chạy VÔ ĐIỀU KIỆN ngay sau đăng nhập, xem core-dashboard.js/
// core-approvalhub.js — cũng không bị đọc ở bất kỳ chỗ nào khác chạy vô điều kiện lúc đăng nhập hay
// chéo module ngoài đúng tab của nó, rà soát riêng bằng Explore agent trước khi đưa vào đây).
//
// CỐ Ý KHÔNG đưa vào đây dù cùng dạng MIGRATED_COLLECTIONS (giữ nguyên trong GET /api/data chính):
// operationOrders/operationStoreOpenings/operationRepairs/operationExecutionPeriods/operationWorkItems
// (canAccessOperationModule()/canAccessOperationSubTab() đọc operationWorkItems NGAY trong finishLogin()
// để quyết định hiện/ẩn nút điều hướng Vận Hành — TRƯỚC KHI mở bất kỳ tab nào; getMyProcessedApprovals()
// ở core-approvalhub.js cũng đọc operationStoreOpenings/operationRepairs), hrProcesses
// (canAccessHrLifecycleModule() cùng lý do đọc lúc finishLogin(); module-hrprofile.js đọc chéo lúc mở
// Hồ Sơ Nhân Sự, không phải tab Nhân Sự Onboarding riêng), budgetEntries (getMyProcessedApprovals() +
// findPendingApprovalsForUsername() dùng ở màn khoá tài khoản admin), meetingMinutes + reportPeriods
// (có nhánh đọc chéo module chưa chắc đã nạp trước, giữ nguyên cho an toàn ở đợt đầu này).
//
// Mỗi entry: `loader` (mặc định getAllForCollectionCached(key), có thể thay bằng scoped loader sẵn có
// để giữ nguyên lợi ích SQL-scope của Lớp 2) + `filter` (hàm lọc quyền xem hiện có ở lib/recordViewScope.js
// — HỆT những gì GET /api/data chính đang gọi, KHÔNG đổi hành vi lọc nào, chỉ đổi THỜI ĐIỂM tải; bỏ
// trống nếu collection đó vốn CỐ Ý công khai toàn công ty như hiện tại) + `needsAppData` (true nếu hàm
// lọc cần appData làm tham số thứ 3 — dùng "groupAppData" = appData gốc + các collection RAW vừa tải
// trong CÙNG nhóm, để các hàm lọc cần tra cứu chéo trong nhóm — VD checklistTemplates cần
// appData.checklistSubmissions, shiftSwapRequests cần appData.shiftRoster — vẫn thấy đúng dữ liệu).
const LAZY_DATA_GROUPS = {
  internalHub: {
    collections: [
      { key: 'trainingDocuments' },
      { key: 'trainingClasses', filter: sanitizeTrainingClassesForUser },
      { key: 'trainingRegistrations', filter: filterTrainingRegistrationsForUser, needsAppData: true },
      { key: 'trainingTests', filter: sanitizeTrainingTestsForUser },
      { key: 'trainingTestSubmissions', filter: filterTrainingTestSubmissionsForUser, needsAppData: true },
      { key: 'trainingCourses' },
      { key: 'trainingPlans' },
      { key: 'careerPaths' },
      { key: 'careerPathConfirmations', filter: filterCareerPathConfirmationsForUser },
      { key: 'recruitmentJobs' },
      { key: 'recruitmentReferrals', filter: filterRecruitmentReferralsForUser },
      { key: 'onboardingPaths' },
      { key: 'onboardingProgress', filter: filterOnboardingProgressForUser, needsAppData: true }
    ]
  },
  hrFeedback: {
    // hrFeedback dùng CHUNG module 'internal' (gửi câu hỏi) VÀ module 'hr' (nhanSuManage xem/phản hồi) —
    // xem canAccessHrFeedbackModuleServer() — nên tách riêng nhóm nhỏ này, gán cho CẢ 2 tab ở client
    // (TAB_DATA_GROUPS), tránh phải tải nguyên nhóm internalHub (13 collection Đào Tạo/Tuyển Dụng) chỉ để
    // lấy đúng hrFeedback khi mở tab Nhân Sự > Quản Lý & Phản Hồi Ý Kiến.
    collections: [{ key: 'hrFeedback', filter: filterHrFeedbackForUser }]
  },
  uniform: {
    collections: [
      { key: 'uniformPeriods', filter: filterUniformPeriodsForUser },
      { key: 'uniformIssuances', filter: filterUniformIssuancesForUser },
      { key: 'uniformStockAdjustments', filter: filterUniformStockAdjustmentsForUser },
      { key: 'uniformTransfers', filter: filterUniformTransfersForUser },
      // Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js).
      { key: 'uniformStockIns', filter: filterUniformStockInsForUser },
      { key: 'uniformRegPeriods', filter: filterUniformRegPeriodsForUser },
      { key: 'uniformRegistrations', filter: filterUniformRegistrationsForUser }
    ]
  },
  budget: {
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Nghiêm trọng): trước đây comment ở đây coi
    // budgetPeriods/budgetTemplates là "cùng 1 loại danh mục chung, không nhạy cảm theo phòng ban" — SAI
    // với budgetPeriods (có deptScope/endTime/status theo TỪNG phòng ban, y hệt budgetEntries/budgetLines),
    // chỉ budgetTemplates mới thật sự là catalog dùng chung. filterBudgetPeriodsForUser() (đã có sẵn, dùng
    // đúng ở routes/reports.js) bị bỏ sót ở đây khiến MỌI tài khoản đã đăng nhập đọc được TOÀN BỘ kỳ ngân
    // sách của mọi phòng ban/siêu thị qua route lười này (nguồn dữ liệu DUY NHẤT cho budgetPeriods từ khi
    // chuyển sang lazy-load). budgetTemplates giữ nguyên không lọc (đúng là catalog chung).
    collections: [
      { key: 'budgetTemplates' },
      { key: 'budgetPeriods', filter: filterBudgetPeriodsForUser },
      { key: 'budgetLines', loader: (user, appData) => loadBudgetLinesScoped(user, appData), filter: filterBudgetLinesForUser, needsAppData: true }
    ]
  },
  itSupport: {
    collections: [
      { key: 'itServiceRenewals', filter: filterItServiceRenewalsForUser },
      { key: 'itSupportTickets', filter: filterItSupportTicketsForUser, needsAppData: true }
    ]
  },
  laborContract: {
    collections: [{ key: 'laborContracts', filter: filterLaborContractsForUser }]
  },
  attendance: {
    collections: [
      { key: 'attendanceRecords', loader: (user, appData) => loadAttendanceRecordsScoped(user, appData), filter: filterAttendanceRecordsForUser, needsAppData: true },
      { key: 'shiftRoster', loader: (user, appData) => loadShiftRosterScoped(user, appData), filter: filterShiftRosterForUser, needsAppData: true },
      { key: 'shiftSwapRequests', filter: filterShiftSwapRequestsForUser, needsAppData: true },
      { key: 'leaveBalances', filter: filterLeaveBalancesForUser, needsAppData: true },
      { key: 'leaveRequests', filter: filterLeaveRequestsForUser, needsAppData: true }
    ]
  },
  payroll: {
    collections: [
      { key: 'payrollPeriods', filter: filterPayrollPeriodsForUser },
      { key: 'payslips', filter: filterPayslipsForUser }
    ]
  },
  checklist: {
    collections: [
      { key: 'checklistTemplates', filter: filterChecklistTemplatesForUser, needsAppData: true },
      { key: 'checklistSubmissions', loader: (user, appData) => loadChecklistSubmissionsScoped(user, appData), filter: filterChecklistSubmissionsForUser, needsAppData: true }
    ]
  }
};
// Tập hợp phẳng mọi collection thuộc LAZY_DATA_GROUPS — nguồn DUY NHẤT dùng để loại các collection này
// khỏi vòng tải chung của GET /api/data (xem migratedList ở router.get('/') phía trên — tham chiếu được
// dù LAZY_DATA_GROUPS khai ở DƯỚI trong file, vì handler đó chỉ THỰC THI lúc có request, lúc đó cả file
// đã nạp xong), tránh phải liệt kê tay 2 nơi dễ lệch nhau khi thêm/bớt nhóm sau này.
const LAZY_DATA_GROUP_COLLECTION_KEYS = new Set(
  Object.values(LAZY_DATA_GROUPS).flatMap(g => g.collections.map(c => c.key))
);

// GET /api/data/lazy/:groupKey → trả về ĐÚNG các collection của 1 nhóm LAZY_DATA_GROUPS ở trên, lọc
// quyền xem HỆT như GET /api/data chính (tái dùng nguyên hàm filter*ForUser() + vòng lặp zero-out
// MODULE_ACCESS_GATED_COLLECTIONS bên dưới) — chỉ khác THỜI ĐIỂM gọi (do client quyết định, xem
// loadTabData()/TAB_DATA_GROUPS ở public/js/core.js, gọi đúng 1 lần khi tab tương ứng mở lần đầu trong
// phiên thay vì luôn tải mọi thứ ngay sau đăng nhập).
router.get('/lazy/:groupKey', async (req, res) => {
  const { groupKey } = req.params;
  const group = LAZY_DATA_GROUPS[groupKey];
  if (!group) return res.status(400).json({ error: `Nhóm dữ liệu lười không hợp lệ: ${groupKey}` });

  try {
    if (groupKey === 'laborContract' && !(await hrPin.isOpen(req))) return res.json({ laborContracts: [] }); // chưa nhập mã PIN cá nhân (v33.78)
    const { data: cachedData } = await getAllAppDataWithVersionsCached();
    const baseAppData = groupKey === 'attendance' ? { ...cachedData, employeeProfiles: withAccounts(cachedData.employeeProfiles, cachedData.users) } : cachedData;
    const rawResults = await Promise.all(group.collections.map(entry =>
      (entry.loader ? entry.loader(req.freshUser, baseAppData) : getAllForCollectionCached(entry.key))
    ));
    const groupAppData = { ...baseAppData };
    group.collections.forEach((entry, i) => { groupAppData[entry.key] = rawResults[i]; });

    const result = {};
    group.collections.forEach((entry, i) => {
      const raw = rawResults[i];
      result[entry.key] = entry.filter
        ? (entry.needsAppData ? entry.filter(raw, req.freshUser, groupAppData) : entry.filter(raw, req.freshUser))
        : raw;
    });

    // Mirror ĐÚNG vòng lặp zero-out PQ-01 ở GET /api/data chính (moduleAccess tắt module 'internal'/
    // 'hrAttendance'/'itSupport'... vẫn phải chặn được collection tương ứng dù gọi qua route lười này) —
    // chỉ tác động collection thật sự có mặt trong `result` (guard `if (result[col])`), an toàn gọi cho
    // MỌI nhóm mà không cần biết trước nhóm này có thuộc phạm vi gate nào không.
    for (const [moduleKey, collections] of Object.entries(MODULE_ACCESS_GATED_COLLECTIONS)) {
      if (hasModuleAccessServer(req.freshUser, moduleKey)) continue;
      for (const col of collections) {
        if (col === 'hrFeedback' && canAccessHrFeedbackModuleServer(req.freshUser)) continue;
        // docs — xem chú thích đầy đủ ở vòng lặp tương ứng trong GET /api/data chính phía trên.
        if (col === 'docs' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['DOC'])) continue;
        // carRegs/officeReqs/vppRegistrations/paymentRequests/operationOrders — xem chú thích đầy đủ ở
        // vòng lặp tương ứng trong GET /api/data chính phía trên (re-audit lần 10, mức Cao).
        if (col === 'carRegs' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['CAR'])) continue;
        if (col === 'officeReqs' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['OFFICE_BUY', 'OFFICE_FIX'])) continue;
        if (col === 'vppRegistrations' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['VPP'])) continue;
        if (col === 'paymentRequests' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['PAYMENT'])) continue;
        if (col === 'operationOrders' && isExtraApprovalLayerApprover(req.freshUser, groupAppData, ['OPERATION_ORDER_STORE', 'OPERATION_ORDER_HO'])) continue;
        // submissions/contracts — xem chú thích đầy đủ ở vòng lặp tương ứng trong GET /api/data chính
        // phía trên (hiện KHÔNG thuộc bất kỳ LAZY_DATA_GROUPS nào, giữ nhánh này để an toàn nếu sau này
        // đổi sang lazy-load, tránh lặp lại đúng lỗi đã vá).
        if (col === 'submissions' && isApprovalGroupMemberForModule(req.freshUser, groupAppData, 'submissionApprovalGroups')) continue;
        if (col === 'contracts' && isApprovalGroupMemberForModule(req.freshUser, groupAppData, 'contractApprovalGroups')) continue;
        // submissions (opinionRequestees) — xem chú thích đầy đủ ở vòng lặp tương ứng trong GET /api/data
        // chính phía trên.
        if (col === 'submissions') {
          if (Array.isArray(result.submissions)) {
            result.submissions = result.submissions.filter(s => (s.opinionRequestees || []).includes(req.freshUser.username));
          }
          continue;
        }
        // itPriceApprovals — xem chú thích đầy đủ ở vòng lặp tương ứng trong GET /api/data chính phía trên
        // (gồm cả nhánh Chuyển Tiếp Xin Ý Kiến, OR isForwardThreadParticipant()).
        if (col === 'itPriceApprovals') {
          if (Array.isArray(result.itPriceApprovals)) {
            result.itPriceApprovals = result.itPriceApprovals.filter(p =>
              canAccessItPriceApprovalModuleServer(req.freshUser, p.priceType, groupAppData, p) || isForwardThreadParticipant(req.freshUser, p));
          }
          continue;
        }
        if (result[col]) result[col] = [];
      }
    }

    res.json(result);
  } catch (err) {
    sendServerError(res, 500, err, `GET /api/data/lazy/${groupKey}`, 'Không thể tải dữ liệu từ SQL Server');
  }
});

// GET /api/data/:key  → trả về 1 collection cụ thể (ít dùng, tiện cho debug — NHƯNG cũng là điểm
// client dùng để "tải lại users mới nhất" khi retry sau 409, xem retryUsersSaveAfterConflict() ở
// core.js) — trả kèm version qua header ETag (đọc bằng getAppDataValueWithVersion() thay vì
// getAppDataValue() cũ, cùng cột UpdatedAt sẵn có, không cần đổi gì ở CSDL) để nơi gọi biết chính xác
// đang cầm bản ứng với version nào mà gửi lại đúng If-Match cho lượt lưu tiếp theo.
router.get('/:key', async (req, res) => {
  const { key } = req.params;
  // Chặn TƯỜNG MINH trước cả VALID_KEYS — xem SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE ở đầu file.
  if (SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE.has(key)) {
    return res.status(403).json({ error: 'Vui lòng dùng route riêng (đã lọc theo quyền xem) cho dữ liệu này' });
  }
  if (!VALID_KEYS.has(key)) return res.status(400).json({ error: `Key không hợp lệ: ${key}` });

  try {
    const { value, version } = await getAppDataValueWithVersion(key);
    if (version) res.set('ETag', version);
    if (value === null) return res.json(DEFAULTS[key]);
    if (key === hoShifts.CONFIG_KEY) return res.json(hoShifts.publicView(value)); // như GET /api/data: không lộ người nuôi con nhỏ, mang thai
    if (key === 'users') return res.json(sanitizeUsersPermsForViewer(stripPasswords(value), req.freshUser?.username, !!req.freshUser?.perms?.admin));
    if (key === 'permGroups') return res.json(sanitizePermGroupsForViewer(value, !!req.freshUser?.perms?.admin));
    if (key === 'emailConfig') return res.json(sanitizeEmailConfig(value));
    if (key === 'operationOrderApiConfig') return res.json(sanitizeOperationOrderApiConfig(value, !!req.freshUser?.perms?.admin));
    if (key === 'inventoryApiConfig') return res.json(sanitizeInventoryApiConfig(value, !!req.freshUser?.perms?.admin));
    if (key === 'externalApiKeys') return res.json(sanitizeExternalApiKeys(value, !!req.freshUser?.perms?.admin));
    if (key === 'attendanceClockApiKeys') return res.json(sanitizeAttendanceClockApiKeys(value, !!req.freshUser?.perms?.admin));
    res.json(value);
  } catch (err) {
    sendServerError(res, 500, err, `GET /api/data/${key}`, 'Không thể tải dữ liệu từ SQL Server');
  }
});

// POST /api/data/:key  → ghi đè toàn bộ 1 collection (tương đương syncStorage(key) trước đây).
// Header If-Match (tuỳ chọn, so version đọc gần nhất) -> nếu có, chỉ ghi khi chưa ai đổi key này kể
// từ lúc client đọc; ai đó đã ghi trước thì trả 409 thay vì âm thầm ghi đè mất thay đổi của họ. Nếu
// KHÔNG gửi If-Match thì ghi vô điều kiện như trước (đường lùi an toàn cho các nơi chưa cập nhật
// theo dõi version — không phá hành vi hiện có).
router.post('/:key', async (req, res) => {
  const { key } = req.params;
  // Chặn TƯỜNG MINH trước cả VALID_KEYS — xem SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE ở đầu
  // file. PHÁT HIỆN NGHIÊM TRỌNG ban đầu ở đợt audit chuyên sâu lần 2 (employeeProfiles): route generic
  // này hoàn toàn KHÔNG có gate quyền cho các key này (không nằm trong ADMIN_ONLY_KEYS lẫn
  // NON_ADMIN_GATED_KEYS) — bất kỳ ai đã đăng nhập gọi thẳng route này đều ghi đè/xoá trắng được TOÀN
  // BỘ dữ liệu thật (CCCD/tài khoản ngân hàng/BHXH/người phụ thuộc, lương, chấm công, hợp đồng lao
  // động...) — chặn hẳn, bắt buộc đi qua route riêng đã validate cấu trúc + quyền theo vai trò.
  if (SENSITIVE_KEYS_BLOCKED_FROM_GENERIC_DATA_ROUTE.has(key)) {
    return res.status(403).json({ error: 'Vui lòng dùng route riêng (có kiểm tra quyền theo vai trò) để ghi dữ liệu này' });
  }
  if (!VALID_KEYS.has(key)) return res.status(400).json({ error: `Key không hợp lệ: ${key}` });

  let value = req.body;
  if (value === undefined) return res.status(400).json({ error: 'Thiếu dữ liệu (body) cần lưu' });

  try {
    if (ADMIN_ONLY_KEYS.has(key)) {
      // uniformCatalog: gate RỘNG HƠN các key admin-only còn lại (xem isCurrentlyAdminOrUniformManage()).
      const allowed = key === 'uniformCatalog'
        ? await isCurrentlyAdminOrUniformManage(req.user.username)
        : await isCurrentlyAdmin(req.user.username);
      if (!allowed) {
        return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' });
      }
    } else if (NON_ADMIN_GATED_KEYS.has(key)) {
      // Gate HẸP RIÊNG theo từng key (xem NON_ADMIN_GATED_KEYS ở đầu file) — không phải admin-only,
      // nhưng cũng không mở cho mọi tài khoản đã đăng nhập như các key danh mục hiển thị thuần.
      // req.freshUser = bản ghi user vừa đọc lại từ CSDL ở requireAuth (không tin quyền cache trong
      // JWT), cùng nguồn dữ liệu với isCurrentlyAdmin() ở nhánh trên.
      const gate = NON_ADMIN_GATED_KEYS.get(key);
      if (!gate.allow(req.freshUser?.perms)) {
        return res.status(403).json({ error: gate.error });
      }
    }

    // Validate CẤU TRÚC cho các map cấu hình quy trình theo phòng ban/mức (LỖI ĐÃ VÁ, đợt rà soát chuyên
    // sâu lần 2 — Agent-4, xem chú thích đầy đủ tại assertDeptOrTierWorkflowMapShape() ở lib/workflowEngine.js)
    // — chạy NGAY SAU gate quyền ở trên, TRƯỚC khi đọc/ghi gì khác, để từ chối sớm (400) nếu cấu trúc hỏng.
    assertDeptOrTierWorkflowMapShape(key, value);
    // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): 'workflows'/operationOrderStoreMixedApprovalRules/
    // itPriceWholesaleStoreMixedApprovalRules là MẢNG (khác khuôn object của 2 hàm trên) — xem chú
    // thích đầy đủ tại assertPlainObjectArrayShape()/PLAIN_OBJECT_ARRAY_KEYS ở lib/workflowEngine.js.
    assertPlainObjectArrayShape(key, value);

    // attendanceHoConfig (re-audit lần 5, mức Trung Bình) — xem chú thích đầy đủ tại
    // assertPlainObjectShape()/PLAIN_OBJECT_KEYS ở lib/workflowEngine.js.
    assertPlainObjectShape(key, value);
    // vppExcludedJobTitles (re-audit lần 5, mức Trung Bình — "thiếu validate -> crash giữa lượt rename"):
    // mảng CHUỖI PHẲNG (khác khuôn mảng-object ở assertPlainObjectArrayShape() trên) — xem chú thích đầy
    // đủ tại assertPlainArrayShape()/PLAIN_ARRAY_KEYS ở lib/workflowEngine.js.
    assertPlainArrayShape(key, value);
    // formTemplates (re-audit lần 6, mức Cao — "formTemplates thiếu validate cấu trúc"): khuôn "map 2
    // tầng" {modKey: [{label,type,required,...}, ...]} riêng, khác hẳn 4 khuôn trên — xem chú thích đầy
    // đủ tại assertFormTemplatesShape() ở lib/workflowEngine.js.
    assertFormTemplatesShape(key, value);
    // Chặn ghi đè 1 danh mục mảng chuỗi phẳng (Cấp Bậc/Hình Thức Làm Việc/...) đang có dữ liệu xuống còn
    // RỖNG HOÀN TOÀN (11/2026, nguyên nhân thật gây mất dữ liệu employmentTypes/workSchedules qua đường
    // ghi mù của màn Biểu Mẫu cũ — xem chú thích đầy đủ tại assertSimpleArrayCatalogNotBlindlyEmptied() ở
    // lib/createValidation.js). Chỉ đọc lại oldValue khi payload mới ĐÚNG LÀ mảng rỗng (trường hợp hiếm,
    // không thêm round-trip CSDL cho mọi lượt lưu bình thường khác).
    if (Array.isArray(value) && value.length === 0) {
      assertSimpleArrayCatalogNotBlindlyEmptied(key, value, await getAppDataValue(key));
    }

    // meetingRooms: LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính") — đổi tên 1 phòng họp ở đây
    // (editMeetingRoomCatalogItem(), module-phonghop.js) trước đây KHÔNG cascade sang meetings.room (lưu
    // nguyên TÊN phòng, so trùng bằng so chuỗi) — xem chú thích đầy đủ tại cascadeMeetingRoomRename()
    // (lib/catalogRename.js). Đối chiếu mảng CŨ/MỚI theo id NGAY TRƯỚC khi ghi (route generic này chỉ
    // nhận nguyên mảng thay thế, không có khái niệm "sửa 1 dòng") để tìm ra (các) cặp tên đã đổi, cascade
    // SAU KHI ghi 'meetingRooms' thành công bên dưới (renamedMeetingRoomPairs được dùng ở đó).
    let renamedMeetingRoomPairs = [];
    if (key === 'meetingRooms' && Array.isArray(value)) {
      const oldRooms = (await getAppDataValue('meetingRooms')) || [];
      renamedMeetingRoomPairs = diffMeetingRoomRenames(oldRooms, value);
    }
    // nganhHangCatalog ("🏷️ Danh Mục Ngành Hàng" — xem cascadeNganhHangCodeRename()/
    // diffNganhHangCatalogRenames() ở lib/catalogRename.js cho LÝ DO ĐẦY ĐỦ): CÙNG KHUÔN meetingRooms ở
    // trên — đối chiếu mảng CŨ/MỚI theo id TRƯỚC khi ghi để tìm cặp (mã cũ -> mã mới) do
    // editNganhHangCatalogItem() đổi field `code`, cascade SAU KHI ghi 'nganhHangCatalog' thành công.
    let renamedNganhHangPairs = [];
    if (key === 'nganhHangCatalog' && Array.isArray(value)) {
      const oldNganhHang = (await getAppDataValue('nganhHangCatalog')) || [];
      renamedNganhHangPairs = diffNganhHangCatalogRenames(oldNganhHang, value);
    }
    // submissionTypes ("Loại Tờ Trình" — xem cascadeSubmissionTypeRename()/diffSubmissionTypeCatalogRenames()
    // ở lib/catalogRename.js cho LÝ DO ĐẦY ĐỦ): CÙNG KHUÔN nganhHangCatalog ở trên — đối chiếu mảng
    // CŨ/MỚI theo `key` ổn định (saveCoreFieldOptionsList() ở core.js đã sửa để giữ nguyên key cũ khi
    // phát hiện đổi label cùng vị trí) để tìm cặp (label cũ -> label mới), cascade SAU KHI ghi
    // 'submissionTypes' đã chắc chắn thành công.
    let renamedSubmissionTypePairs = [];
    if (key === 'submissionTypes' && Array.isArray(value)) {
      const oldSubmissionTypes = (await getAppDataValue('submissionTypes')) || [];
      renamedSubmissionTypePairs = diffSubmissionTypeCatalogRenames(oldSubmissionTypes, value);
    }
    // positionTypes: LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "positionTypes ghi qua /api/data né check
    // 'đang dùng'") — xem chú thích đầy đủ tại assertPositionTypesSafeToSave() ở lib/createValidation.js.
    // Đọc "positionTypes"/"users" NGAY TRƯỚC khi ghi đè, cùng khuôn oldSubmissionTypes ngay trên.
    if (['depts', 'stores', 'jobTitles', 'storeJobTitles'].includes(key)) value = require('../lib/catalogSpelling').cleanCatalog(key, value, await getAppDataValue(key), key === 'jobTitles' ? await getAppDataValue('storeJobTitles') : key === 'storeJobTitles' ? await getAppDataValue('jobTitles') : []);
    if (key === 'positionTypes' && Array.isArray(value)) {
      const [oldPositionTypes, allUsersForPositionTypes] = await Promise.all([
        getAppDataValue('positionTypes'), getAppDataValue('users')
      ]);
      assertPositionTypesSafeToSave(value, oldPositionTypes, allUsersForPositionTypes);
    }
    // shiftTemplates: LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "shiftTemplates không kiểm tham chiếu từ
    // shiftRoster") — xem chú thích đầy đủ tại assertShiftTemplatesSafeToSave() ở lib/createValidation.js.
    // shiftRoster là collection đã migrate (dbo.Records, KHÔNG phải AppData) nên đọc qua
    // lib/rosterStore.js, khác positionTypes/users ở trên.
    if (key === 'hoLocationCodes') value = cleanHoLocationCodes(value, await getAppDataValue('storeExternalCodes'));
    if (key === 'storeExternalCodes') { // chiều ngược lại: khai Mã Điểm siêu thị trùng mã HO đã có
      const hoCodes = await getAppDataValue('hoLocationCodes');
      if (hoCodes && Object.keys(hoCodes).length) cleanHoLocationCodes(hoCodes, value);
    }
    if (key === 'attendanceHoConfig' && value && !Array.isArray(value) && typeof value === 'object' && 'saturdayGroups' in value) value = { ...value, saturdayGroups: cleanSaturdayGroups(value.saturdayGroups) };
    if (key === 'attendanceHoConfig' && value && typeof value === 'object' && !Array.isArray(value)) value = hoShifts.keepManaged(value, await getAppDataValue('attendanceHoConfig'));
    if (key === 'attendanceHoConfig') assertStandardDaysChange((await getAppDataValue('attendanceHoConfig'))?.saturdayGroups, value?.saturdayGroups, canManagePayroll(req.freshUser));
    if (key === 'shiftTemplates' && Array.isArray(value)) {
      assertSplitShifts(value);
      const oldShiftTemplates = await getAppDataValue('shiftTemplates');
      value = shiftScope.cleanShiftScopes(value, oldShiftTemplates, await getAppDataValue('stores'));
      const keptIds = new Set(value.map(t => t?.id));
      const removedIds = (oldShiftTemplates || []).map(t => t?.id).filter(id => id != null && !keptIds.has(id));
      assertShiftTemplatesSafeToSave(value, oldShiftTemplates, await countRosterByTemplate(removedIds));
    }
    // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình — xem defaults.js): chặn xoá mã hệ
    // thống/loại đang dùng qua route generic — xem chú thích đầy đủ tại
    // assertLaborContractTypesSafeToSave() ở lib/createValidation.js. hrProcesses là AppData (đọc qua
    // getAppDataValue), laborContracts là collection đã migrate (dbo.Records, đọc qua
    // getAllForCollectionCached cùng khuôn shiftRoster ở trên).
    if (key === 'laborContractTypes' && Array.isArray(value)) {
      const [oldLaborContractTypes, allHrProcesses, allLaborContracts] = await Promise.all([
        getAppDataValue('laborContractTypes'), getAppDataValue('hrProcesses'), getAllForCollectionCached('laborContracts')
      ]);
      assertLaborContractTypesSafeToSave(value, oldLaborContractTypes, allHrProcesses, allLaborContracts);
    }
    // employeeProfile.username desync (đợt rà soát chuyên sâu lần 2 trước go-live, mức Cao — Agent
    // "bảng liên kết" — xem diffUserRenamesAndDeletions()/cascadeUsernameChangesToProfiles() ở
    // lib/employeeProfile.js cho LÝ DO ĐẦY ĐỦ): đọc "users" CŨ (TRƯỚC khi prepareUsersForSave() chuẩn
    // hoá) để đối chiếu theo `id` ổn định, tìm cặp (username cũ -> username mới) do admin đổi tên tài
    // khoản + danh sách username bị XOÁ VĨNH VIỄN — cascade SAU KHI ghi 'users' đã chắc chắn thành
    // công (cùng nguyên tắc meetingRooms/nganhHangCatalog/submissionTypes ở trên).
    let oldUsersForProfileCascade = [];
    // usersPatchAlreadyWritten (11/2026, "màn Sửa 1 Người Dùng lưu chậm + hay báo xung đột GIẢ") — theo
    // yêu cầu người dùng: màn "Lưu Người Dùng & Phân Quyền" khi sửa/tạo ĐÚNG 1 người KHÔNG còn cần gửi
    // nguyên cả danh sách toàn công ty + so sánh "phiên bản" của CẢ danh sách đó nữa (gốc rễ cả 2 vấn đề
    // — xem saveUserOne()/module-admin-submissiongroups.js). Phát hiện qua hình dạng body: patch-mode
    // gửi { __patchUser: {...} } (OBJECT, không phải mảng) — mọi đường gửi MẢNG cũ (saveUser() nhập
    // Excel/bulk group/Ma Trận Phân Quyền/Đặt Lại Mật Khẩu Hàng Loạt...) hoàn toàn KHÔNG đổi gì, vẫn đi
    // đúng nhánh "Array.isArray(value)" như trước — patch-mode CHỈ áp dụng khi FE chủ động gửi đúng hình
    // dạng mới, không có nguy cơ nhầm lẫn 2 luồng. Khoá đúng 1 dòng "users" (withLockedAppDataValue, CÙNG
    // cơ chế khoá-đọc-mới-nhất-rồi-ghi đã dùng cho shelfLocations/shelfRecords.../mọi collection AppData
    // sửa-1-bản-ghi khác trong hệ thống — KHÔNG phải kiến trúc mới) để tự gộp đúng 1 bản ghi vừa sửa/tạo
    // vào BẢN MỚI NHẤT rồi chạy NGUYÊN VẸN prepareUsersForSave() (không viết lại logic nghiệp vụ) — 2
    // request sửa 2 người KHÁC NHAU không bao giờ còn báo xung đột nhau nữa (lock chỉ chặn 2 request
    // cùng sửa "users" THẬT SỰ chồng chéo mili-giây, không dựa vào "phiên bản" của cả mảng như cũ), và
    // payload gửi lên/validate chỉ còn đúng 1 bản ghi thay vì toàn bộ nhân viên công ty.
    //
    // __patchUsers (12/2026, "màn Nhóm Phân Quyền lưu chậm" — người dùng yêu cầu xử lý Nhóm Phân Quyền
    // THEO HƯỚNG đã làm cho 1 Người Dùng ở trên): savePermGroup()/deletePermGroup()
    // (module-admin-permgroups.js) trước đây vẫn gửi NGUYÊN CẢ DB.users (toàn công ty) mỗi khi sửa/xoá 1
    // Nhóm Phân Quyền, dù thực tế chỉ CÁC THÀNH VIÊN LIÊN QUAN tới đúng nhóm đó (thêm/gỡ thủ công + khớp/
    // hết khớp tiêu chí chức danh) có thay đổi gì — JSON.parse(JSON.stringify(DB.users)) + gửi mảng lớn đó
    // lên mạng là gốc rễ "chậm", CÙNG TRIỆU CHỨNG đã vá cho saveUser() ở trên, chỉ khác: 1 nhóm có thể ảnh
    // hưởng NHIỀU người cùng lúc (không phải đúng 1 người) nên cần mảng, không phải 1 object. Hình dạng
    // { __patchUsers: [...] } (mảng trong 1 OBJECT, không phải mảng trần) để không lẫn với nhánh
    // "Array.isArray(value)" cũ (Nhập Excel/Đặt Lại Mật Khẩu Hàng Loạt... hoàn toàn không đổi gì, vẫn gửi
    // mảng trần như trước). Cùng cơ chế khoá-đọc-mới-nhất-rồi-ghi + prepareUsersForSave() CHẠY NGUYÊN VẸN
    // trên TOÀN BỘ danh sách đã gộp (không viết lại logic nghiệp vụ gán quyền/validate) — chỉ payload
    // gửi lên từ trình duyệt mới thu hẹp còn đúng các bản ghi thật sự thay đổi.
    let usersPatchAlreadyWritten = false;
    let patchedUserId = null;
    let patchedUserIds = null;
    const isUsersPatchMode = key === 'users' && value && typeof value === 'object' && !Array.isArray(value) && (value.__patchUser || value.__patchUsers);
    if (isUsersPatchMode) {
      const isBatch = !!value.__patchUsers;
      const patchUsersArr = isBatch ? value.__patchUsers : [value.__patchUser];
      if (!Array.isArray(patchUsersArr) || !patchUsersArr.length || patchUsersArr.some(u => !u || typeof u !== 'object' || u.id === undefined || u.id === null)) {
        throw new HttpError(400, 'Dữ liệu người dùng cần lưu (patch) không hợp lệ.');
      }
      if (isBatch) patchedUserIds = patchUsersArr.map(u => u.id); else patchedUserId = patchUsersArr[0].id;
      value = await withLockedAppDataValue('users', async (freshUsers) => {
        const arr = Array.isArray(freshUsers) ? freshUsers : [];
        oldUsersForProfileCascade = arr;
        const byId = new Map(patchUsersArr.map(u => [u.id, u]));
        const merged = arr.map(u => (byId.has(u.id) ? byId.get(u.id) : u));
        const existingIds = new Set(arr.map(u => u.id));
        const toAppend = patchUsersArr.filter(u => !existingIds.has(u.id));
        return prepareUsersForSave([...merged, ...toAppend], req.user.username);
      });
      usersPatchAlreadyWritten = true;
    } else if (key === 'users' && Array.isArray(value)) {
      oldUsersForProfileCascade = (await getAppDataValue('users')) || [];
      value = await prepareUsersForSave(value, req.user.username);
    }
    // Nhật ký "mất quyền Admin" (11/2026, RẤT NGHIÊM TRỌNG — người dùng báo "sửa quyền của tôi, add vào
    // 1 nhóm quyền khác, bị mất quyền admin luôn, mấy lần rồi"): gốc rễ đã vá ở client
    // (onUserPermGroupsChange()/module-admin-permgroups.js + xác nhận tường minh ở saveUser()/
    // module-admin-submissiongroups.js) — đây là LƯỚI AN TOÀN cuối cùng, ghi lại dấu vết BẤT KỲ tài
    // khoản nào (trừ "admin" gốc, đã khoá cứng tuyệt đối ở prepareUsersForSave()) chuyển từ
    // perms.admin=true sang false sau 1 lượt lưu "users", dù qua đường nào (form Sửa, Nhập Excel, request
    // tự soạn...) — để admin còn lại tra lại được NGAY ở "🔍 Audit Người Dùng"/Nhật Ký Hệ Thống thay vì
    // chỉ phát hiện khi đã quá muộn (tự khoá mất quyền của chính mình).
    if (key === 'users' && Array.isArray(value)) {
      const oldAdminById = new Map(oldUsersForProfileCascade.map(u => [u.id, !!u.perms?.admin]));
      value.forEach(u => {
        if (u.username === 'admin') return;
        const wasAdmin = oldAdminById.get(u.id);
        if (wasAdmin && !u.perms?.admin) {
          insertSystemLog({
            username: req.freshUser?.username || req.user?.username,
            fullName: req.freshUser?.name || req.user?.username,
            ipAddress: req.ip,
            module: 'CONFIG',
            actionType: 'ADMIN_PERMS_REMOVED',
            targetObject: u.username,
            description: `Tài khoản "${u.username}" (${u.name || ''}) bị GỠ quyền Quản Trị Viên (Admin) — người thao tác: "${req.user.username}"`,
            status: 'WARNING'
          }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (gỡ quyền Admin):', e.message));
        }
      });
    }
    // permGroups.jobTitles[] (11/2026, "phân quyền theo chức danh") — sanitize NHẸ hình dạng (mảng
    // chuỗi, cùng mức sanitizeSecondaryPositions()/sanitizeExtraKeys() ở trên) tại điểm ghi DUY NHẤT,
    // không cần đối chiếu whitelist đúng chức danh thật đang có trong danh mục (chức danh lạ/đã đổi tên
    // chỉ đơn giản không khớp ai, không mở ra rủi ro gì).
    if (key === 'permGroups' && Array.isArray(value)) {
      value = value.map(g => (g && typeof g === 'object') ? { ...g, jobTitles: sanitizePermGroupJobTitles(g.jobTitles) } : g);
    }
    if (key === 'emailConfig') value = await prepareEmailConfigForSave(value);
    if (key === 'operationOrderApiConfig') value = await prepareOperationOrderApiConfigForSave(value);
    if (key === 'inventoryApiConfig') value = await prepareInventoryApiConfigForSave(value);
    if (key === 'shelfThresholdDigestSchedule') assertShelfThresholdDigestScheduleSafeToSave(value);
    if (key === 'shelfReconDigestSchedule') assertShelfReconDigestScheduleSafeToSave(value);
    // Lọc lại đúng subset SENSITIVE_FIELDS hợp lệ — xem chú thích đầy đủ tại entry NON_ADMIN_GATED_KEYS
    // tương ứng ở trên (LỖI ĐÃ VÁ, rà soát bảo mật chuyên sâu lần 2, mức Cao).
    if (key === 'hrProfileManagerVisibleFields') value = sanitizeManagerVisibleFields(value);
    if (key === 'hrProfileSelfVisibleFields') value = sanitizeSelfVisibleFields(value);
    // submissionApprovalGroups (mục 11)/contractApprovalGroups (mục 14) — nhóm nào admin bật cờ
    // "Chỉ 1 người" (singleApprover) chỉ được gán tối đa 1 thành viên (xem
    // lib/createValidation.js::assertApprovalGroupsSingleApproverCaps() — đợt "Nhóm Phê Duyệt Trình tự
    // cấu hình" 10/2026, TRƯỚC ĐÂY hardcode cố định riêng cho "TGD"); client cũng tự chặn ở UI
    // (module-admin-submissiongroups.js) nhưng đây mới là chốt chặn thật, phòng request tự soạn bỏ qua UI.
    if (key === 'submissionApprovalGroups') assertApprovalGroupsSingleApproverCaps(value, 'mục 11 — Nhóm Phê Duyệt Trình');
    if (key === 'contractApprovalGroups') assertApprovalGroupsSingleApproverCaps(value, 'mục 14 — Nhóm Phê Duyệt HĐ');
    // Nhóm Phê Duyệt Cuối (10 key extraApprovalGroups_<moduleKey>) — cùng lý do trên, generic theo Set
    // đã đăng ký ở EXTRA_APPROVAL_GROUPS_KEYS thay vì liệt kê tay 10 dòng if.
    if (EXTRA_APPROVAL_GROUPS_KEYS.has(key)) assertApprovalGroupsSingleApproverCaps(value, `Nhóm Phê Duyệt Cuối — ${key.replace('extraApprovalGroups_', '')}`);
    // "Việc C" (11/2026) — chốt chặn canBeApprover cho THÀNH VIÊN MỚI của cả 3 họ key nhóm phê duyệt
    // trên (xem chú thích đầy đủ ở assertApprovalGroupsMembersCanBeApprover(), lib/createValidation.js).
    // oldValue đọc lại NGAY TRƯỚC khi ghi đè để grandfather đúng thành viên đã có — cùng khuôn oldRooms
    // (meetingRooms rename cascade) đã dùng ở trên.
    if (key === 'submissionApprovalGroups' || key === 'contractApprovalGroups' || EXTRA_APPROVAL_GROUPS_KEYS.has(key)) {
      const [oldGroupsValue, allUsers] = await Promise.all([getAppDataValue(key), getAppDataValue('users')]);
      const groupsLabel = key === 'submissionApprovalGroups' ? 'mục 11 — Nhóm Phê Duyệt Trình'
        : key === 'contractApprovalGroups' ? 'mục 14 — Nhóm Phê Duyệt HĐ'
        : `Nhóm Phê Duyệt Cuối — ${key.replace('extraApprovalGroups_', '')}`;
      assertApprovalGroupsMembersCanBeApprover(value, oldGroupsValue, allUsers, groupsLabel);
    }
    // Cấp Phê Duyệt Cuối Cùng: tự loại id nhóm KHÔNG còn tồn tại + bắt buộc lockedGroupIds ⊆
    // visibleGroupIds ngay tại server (xem sanitizeApprovalLevelsAgainstGroups()/
    // assertApprovalLevelsLockedWithinVisible() ở trên) — APPROVAL_LEVELS_TO_GROUPS_KEY đã có sẵn 10
    // entry của "Nhóm Phê Duyệt Cuối" (đăng ký ở trên) nên nhánh này tự áp dụng, không cần thêm gì.
    if (APPROVAL_LEVELS_TO_GROUPS_KEY[key]) value = await prepareApprovalLevelsForSave(key, value);

    const ifMatch = req.get('If-Match');
    let savedVersion = null;
    if (usersPatchAlreadyWritten) {
      // Đã ghi THẬT bên trong withLockedAppDataValue() ở trên rồi — KHÔNG ghi lại lần 2 (patch-mode
      // không gửi If-Match, vì cơ chế khoá-đọc-mới-nhất-rồi-ghi đã tự đảm bảo an toàn, không cần client
      // tự so phiên bản của cả mảng "users" nữa).
    } else if (ifMatch) {
      const { conflict, version } = await setAppDataValueIfVersionMatches(key, value, ifMatch);
      if (conflict) {
        return res.status(409).json({
          error: `Dữ liệu "${key}" vừa bị người khác thay đổi — vui lòng tải lại trang rồi thử lại.`,
          conflict: true
        });
      }
      savedVersion = version;
    } else {
      await setAppDataValue(key, value);
    }

    // permGroups: quyền hiệu lực của user gắn nhóm phụ thuộc trực tiếp vào permGroups nên phải đồng bộ
    // lại "users" ngay khi có nhóm đổi — nhưng chỉ chạy SAU KHI đã chắc chắn ghi permGroups THÀNH CÔNG
    // (không còn chạy TRƯỚC khi biết If-Match có qua hay không như cũ). Trước đây chạy trước: permGroups
    // bị 409 từ chối (ai đó vừa sửa permGroups nơi khác) thì "users" vẫn đã bị đồng bộ theo đúng dữ liệu
    // permGroups CHƯA BAO GIỜ thực sự được lưu — tác dụng phụ xảy ra dù thao tác chính thất bại.
    let usersVersion;
    if (key === 'permGroups') {
      await syncUsersWithPermGroupsChange(value);
      // syncUsersWithPermGroupsChange() tự ghi vào "users" (bump UpdatedAt) như tác dụng phụ của việc
      // lưu permGroups — client đang cầm DB._versions.users từ TRƯỚC request này sẽ thành SAI ngay khi
      // response này về tới nơi, khiến lượt lưu "users" kế tiếp trong CÙNG phiên luôn bị 409 giả (không
      // ai khác thực sự đổi "users", chính lượt lưu permGroups này gây ra). Trả kèm version MỚI của
      // "users" để client tự cập nhật lại DB._versions.users (xem syncStorageOnce() ở index.html),
      // không phải đợi tới lượt sau bị 409 rồi mới biết.
      usersVersion = (await getAppDataValueWithVersion('users')).version;
    } else if (usersPatchAlreadyWritten) {
      // CÙNG LÝ DO ngay trên — patch-mode cũng tự bump UpdatedAt của "users" (withLockedAppDataValue()
      // ở trên) mà KHÔNG đi qua If-Match, nên trả kèm version MỚI để client tự đồng bộ DB._versions.users
      // — tránh 1 lượt lưu "users" kiểu CŨ (Nhập Excel/Gán Nhóm hàng loạt...) ngay sau đó trong CÙNG
      // phiên bị 409 giả vì vẫn đang cầm version từ trước lượt patch này.
      usersVersion = (await getAppDataValueWithVersion('users')).version;
    }

    // Nhóm Phê Duyệt vừa đổi (đặc biệt là XOÁ 1 nhóm) -> dọn ngay mọi tham chiếu treo ở "Cấp Phê Duyệt
    // Cuối Cùng", cùng lý do/khuôn syncUsersWithPermGroupsChange() ngay trên. syncedVersions: version
    // MỚI của collection bị sửa như TÁC DỤNG PHỤ, trả về để client cập nhật DB._versions và không bị
    // 409 giả ở lượt lưu kế tiếp (cùng cơ chế usersVersion của permGroups).
    let syncedVersions;
    if (APPROVAL_GROUPS_TO_LEVELS_KEY[key]) {
      const levelsKey = APPROVAL_GROUPS_TO_LEVELS_KEY[key];
      await syncApprovalLevelsWithGroupsChange(key, value);
      syncedVersions = { [levelsKey]: (await getAppDataValueWithVersion(levelsKey)).version };
    }

    // Mở rộng tự động liên kết tài khoản VPDT (11/2026, theo yêu cầu người dùng — chiều "tạo/nhập user
    // MỚI, hồ sơ nhân sự đã có sẵn" tự liên kết NGAY, không cần HR tự mở hồ sơ ra xem + bấm xác nhận như
    // trước). CHẠY SAU KHI ghi "users" đã chắc chắn thành công (cùng nguyên tắc các cascade khác ở đây) —
    // quét MỌI hồ sơ CHƯA liên kết, tự liên kết nếu khớp Mã NV với 1 tài khoản VỪA lưu (xem
    // autoLinkUnlinkedProfiles() ở lib/employeeProfile.js — tái dùng NGUYÊN VẸN luật khớp
    // findAutoLinkableAccount() đã có, không viết lại rule). Không trả version/conflict gì thêm cho
    // client — employeeProfiles không nằm trong GET /api/data chung (dữ liệu CỰC NHẠY CẢM, xem
    // ADMIN_SENSITIVE_KEYS/khối chặn ở đầu file) nên client không giữ bản cache nào để lệch version.
    if (key === 'users') {
      const { renamed, deletedUsernames } = diffUserRenamesAndDeletions(oldUsersForProfileCascade, value);
      const hrProcessesForNames = await getAllForCollectionCached('hrProcesses'); // họ tên của hồ sơ chưa có tài khoản nằm ở Onboarding
      const adopt = []; // dữ liệu công, phép, KPI nhập trước khi tài khoản có hồ sơ (lib/workIdentity.js)
      await withLockedAppDataValue('employeeProfiles', (profiles) => {
        const arr = profiles || [], before = new Set(arr.filter(p => p.username).map(p => p.employeeCode));
        // Dời/gỡ liên kết CŨ trước (nếu có) rồi mới tự liên kết MỚI — tránh trường hợp hiếm nhưng có
        // thể xảy ra: username VỪA bị xoá đồng thời là Mã NV của 1 user KHÁC vừa được tạo trong CÙNG
        // lượt lưu này (autoLinkUnlinkedProfiles() cần thấy đúng field username đã gỡ, không phải giá
        // trị cũ còn sót, để không coi nhầm hồ sơ đó là "đã liên kết" rồi bỏ qua).
        cascadeUsernameChangesToProfiles(arr, renamed, deletedUsernames, req.user.username);
        autoLinkUnlinkedProfiles(arr, value, req.user.username, hrProcessesForNames);
        for (const p of arr) if (p.username && !before.has(p.employeeCode)) adopt.push(...pairsFor(p.username, p.employeeCode));
        const own = new Map(withAccounts([...arr], value).filter(p => p.username).map(p => [p.username, p.employeeCode]));
        for (const { oldValue, newValue } of renamed) if (own.has(newValue)) for (const from of new Set([accountCode(oldValue), taggedCode(oldValue)])) if (from !== own.get(newValue)) adopt.push({ from, to: own.get(newValue) });
        for (const name of deletedUsernames) adopt.push(archiveMove(name));
        return arr;
      });
      await adoptAccounts(adopt, req.freshUser);
      // members[] của 12 "Nhóm Phê Duyệt" (submissionApprovalGroups/contractApprovalGroups/10
      // extraApprovalGroups_<module>) — LỖI ĐÃ VÁ, đợt re-audit lần 3, mức Nghiêm Trọng — xem chú thích
      // đầy đủ tại cascadeUsernameChangesToApprovalGroups() (lib/catalogRename.js).
      await cascadeUsernameChangesToApprovalGroups(renamed, deletedUsernames);
      // approvers[stepOrder] (PEOPLE mode, 17 map *DeptWorkflows/*TierWorkflows) + rule.username (PERSON
      // mode, 2 map MixedApprovalRules) — LỖI ĐÃ VÁ, re-audit lần 7, mức Cao — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToWorkflowApprovers() (lib/catalogRename.js).
      await cascadeUsernameChangesToWorkflowApprovers(renamed, deletedUsernames);
      // effectiveApprovers (submissions/contracts) + extraApprovalLayers[].approvers (7 module khác) —
      // snapshot ĐÃ ĐÔNG CỨNG trên TỪNG BẢN GHI cụ thể, khác 2 cascade map cấu hình ngay trên — LỖI ĐÃ
      // VÁ, re-audit lần 8, mức Cao — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToRecordApproverSnapshots() (lib/catalogRename.js).
      await cascadeUsernameChangesToRecordApproverSnapshots(renamed, deletedUsernames);
      // creator/uploader/author/createdBy/... (ai TẠO hồ sơ — field quyết định quyền XEM ở rất nhiều
      // canView*() CREATOR_ONLY, lib/recordViewScope.js) + Công Việc.assignedBy (tầng lưu trữ riêng,
      // dbo.Tasks) — LỖI ĐÃ VÁ, re-audit lần 9, mức Cao — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToRecordCreatorFields() (lib/catalogRename.js) và
      // cascadeUsernameChangesToTaskAssignedBy() (lib/taskStore.js).
      await cascadeUsernameChangesToRecordCreatorFields(renamed, deletedUsernames);
      await cascadeUsernameChangesToTaskAssignedBy(renamed, deletedUsernames);
      // deptViewScopeConfig[moduleKey].extraViewers (whitelist username DÙNG CHUNG TOÀN CÔNG TY, "3. Chọn
      // người xem") — LỖI ĐÃ VÁ, re-audit lần 9, mức TB — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToDeptViewScopeExtraViewers() (lib/catalogRename.js).
      await cascadeUsernameChangesToDeptViewScopeExtraViewers(renamed, deletedUsernames);
      // carRegs.assignedDriverUsername (tài xế được phân công) + officeReqs.techAssignedTo (kỹ thuật
      // viên độc lập xác nhận) — LỖI ĐÃ VÁ, re-audit lần 9, mức TB — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToCarDriverAndOfficeReqTech() (lib/catalogRename.js).
      await cascadeUsernameChangesToCarDriverAndOfficeReqTech(renamed, deletedUsernames);
      // submissions[].opinionRequestees (mảng username được mời "Xin Ý Kiến", lớp KHÔNG chặn quy
      // trình) — LỖI ĐÃ VÁ, re-audit lần 9, mức Thấp — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToSubmissionOpinionRequestees() (lib/catalogRename.js).
      await cascadeUsernameChangesToSubmissionOpinionRequestees(renamed, deletedUsernames);
      // uniformTransfers.requestedBy (ai xin điều chuyển kho Đồng Phục — điều kiện duy nhất chặn tự
      // duyệt ở assertNotSelfDecidingUniformTransfer()) — LỖI ĐÃ VÁ, re-audit lần 10, mức Cao — xem chú
      // thích đầy đủ tại cascadeUsernameChangesToUniformTransferRequestedBy() (lib/catalogRename.js).
      await cascadeUsernameChangesToUniformTransferRequestedBy(renamed, deletedUsernames);
      // operationWorkItems.assignedTo[]/acceptorUsername (bảng riêng dbo.OperationWorkItems, không qua
      // renameFieldValueInCollection() như các collection JSON-blob thường) — LỖI ĐÃ VÁ, re-audit lần
      // 10, mức Cao — xem chú thích đầy đủ tại cascadeUsernameChangesToWorkItemAssignment()
      // (lib/operationWorkItemStore.js).
      await cascadeUsernameChangesToWorkItemAssignment(renamed, deletedUsernames);
      // forwardThreads[].forwardedBy/forwardedTo (submissions+contracts, "Chuyển Tiếp Xin Ý Kiến") —
      // LỖI ĐÃ VÁ, re-audit lần 10, mức Cao — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToForwardThreads() (lib/catalogRename.js).
      await cascadeUsernameChangesToForwardThreads(renamed, deletedUsernames);
      // operationStoreOpenings/operationRepairs estimateItems[].assignedToUsernames ("Người Phụ Trách
      // danh mục lớn") — LỖI ĐÃ VÁ, re-audit lần 10, mức TB — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToOperationEstimateAssignees() (lib/catalogRename.js).
      await cascadeUsernameChangesToOperationEstimateAssignees(renamed, deletedUsernames);
      // shelfReconExtraRecipients (map {dept: [username,...]}) + shelfStockThresholds[].extraRecipientUsernames
      // (Tầng 4 "tự thêm thêm" người nhận email Kiểm Soát Hàng Hóa) — LỖI ĐÃ VÁ, 11/2026, người dùng
      // phát hiện khi xem demo "📊 Báo Cáo Đối Chiếu" — xem chú thích đầy đủ tại
      // cascadeUsernameChangesToShelfReconExtraRecipients() (lib/catalogRename.js).
      await cascadeUsernameChangesToShelfReconExtraRecipients(renamed, deletedUsernames);
      await cascadeUsernameChangesToShelfThresholdExtraRecipients(renamed, deletedUsernames);
      await cascadeUsernameChangesToAttendanceFlow(renamed, deletedUsernames);
      await hrPin.cascadeUsernameChangesToHrPins(renamed, deletedUsernames);
    }

    // meetingRooms — cascade cho từng cặp (tên cũ -> tên mới) phát hiện được ở trên, CHỈ SAU KHI ghi
    // 'meetingRooms' đã chắc chắn thành công (khớp nguyên tắc permGroups/APPROVAL_GROUPS_TO_LEVELS_KEY
    // ngay trên — không cascade dữ liệu khác dựa trên 1 thao tác ghi CHƯA xác nhận lưu được).
    for (const { oldValue, newValue } of renamedMeetingRoomPairs) {
      await cascadeMeetingRoomRename(oldValue, newValue);
    }
    // nganhHangCatalog — cascade cho từng cặp (mã cũ -> mã mới) phát hiện được ở trên, CHỈ SAU KHI ghi
    // 'nganhHangCatalog' đã chắc chắn thành công (cùng nguyên tắc meetingRooms ngay trên).
    for (const { oldValue, newValue } of renamedNganhHangPairs) {
      await cascadeNganhHangCodeRename(oldValue, newValue);
    }
    // submissionTypes — cascade cho từng cặp (label cũ -> label mới) phát hiện được ở trên, CHỈ SAU KHI
    // ghi 'submissionTypes' đã chắc chắn thành công (cùng nguyên tắc meetingRooms/nganhHangCatalog ở trên).
    for (const { oldValue, newValue } of renamedSubmissionTypePairs) {
      await cascadeSubmissionTypeRename(oldValue, newValue);
    }

    // Nhật ký hệ thống SERVER-SIDE cho các key QUẢN TRỊ NHẠY CẢM — xem ADMIN_SENSITIVE_KEYS ở đầu file.
    logAdminSensitiveDataWrite(req, key);

    // patch-mode (xem isUsersPatchMode ở trên) trả kèm ĐÚNG (các) bản ghi vừa lưu (đã qua
    // prepareUsersForSave(), KHÔNG phải nguyên văn client gửi lên — có thể đã hash mật khẩu/PIN mới, giữ
    // lại field server quản lý...) để client tự thay đúng (các) phần tử trong DB.users, không cần cả
    // mảng trả về. `item` (1 bản ghi) giữ nguyên cho __patchUser (saveUser()); `items` (mảng) MỚI cho
    // __patchUsers (savePermGroup()/deletePermGroup(), xem chú thích __patchUsers ở trên).
    const patchedItem = usersPatchAlreadyWritten && patchedUserId != null
      ? stripPasswords([(value || []).find(u => u.id === patchedUserId)])[0]
      : undefined;
    const patchedItems = usersPatchAlreadyWritten && patchedUserIds
      ? stripPasswords((value || []).filter(u => patchedUserIds.includes(u.id)))
      : undefined;
    if (ifMatch) {
      res.set('ETag', savedVersion);
      return res.json({ ok: true, version: savedVersion, usersVersion, syncedVersions, item: patchedItem, items: patchedItems });
    }
    res.json({ ok: true, usersVersion, syncedVersions, item: patchedItem, items: patchedItems });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    sendServerError(res, 500, err, `POST /api/data/${key}`, 'Không thể lưu dữ liệu vào SQL Server');
  }
});

module.exports = router;
// Gắn thêm mergeGroupsBasePermsServer làm property của router (router vốn là 1 function, gắn thêm
// property không ảnh hưởng gì cách server.js/các file khác require+mount router như cũ) — CHỈ để
// tests/test-merge-groups-perms.js gọi thẳng, kiểm PQ-02 (union quyền nhiều nhóm) mà không phải chép
// lại logic hàm này ra 1 bản riêng (dễ lệch dần với bản thật theo thời gian).
module.exports.mergeGroupsBasePermsServer = mergeGroupsBasePermsServer;
// Cùng lý do mergeGroupsBasePermsServer ở trên — CHỈ để tests/test-operation-order-mixed-approver-preload.js
// gọi thẳng, kiểm phát hiện #2 (đợt audit chuyên sâu 12 cụm, mức Cao: bộ lọc tải trước "user này có đang
// là approver ở BẤT KỲ tier nào không" trước đây bỏ sót operationOrderStoreMixedApprovalRules hoàn toàn).
module.exports.isApproverForAnyOperationOrderTier = isApproverForAnyOperationOrderTier;
// Cùng lý do 2 export ngay trên — CHỈ để routes/hrUsernameMapping.js ("🆔 Mã NV ↔ Tài Khoản", 11/2026)
// tạo tài khoản MỚI hàng loạt đi qua ĐÚNG 1 đường validate/hash mật khẩu/tính quyền từ Nhóm Phân Quyền
// (prepareUsersForSave() dùng CHUNG cho mọi lượt lưu "users": form Sửa tay, Nhập Excel, Đặt Lại Mật Khẩu
// Hàng Loạt...), không viết lại logic nghiệp vụ đó ở route khác.
module.exports.prepareUsersForSave = prepareUsersForSave;
