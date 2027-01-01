// lib/catalogRename.js — Đổi tên (rename) 1 giá trị trong danh mục "stores"/"jobTitles"/"storeJobTitles"
// KÈM cascade cập nhật mọi nơi đang lưu nguyên chuỗi cũ — dùng bởi POST /api/admin/renameCatalogEntry
// (routes/adminCatalog.js). Khác các route CRUD danh mục đơn giản khác (saveStore()/saveJobTitle() ở
// index.html chỉ POST /api/data/<key> ghi đè cả mảng, không cascade) — RENAME cần route riêng vì
// stores/jobTitles là mảng CHUỖI THÔ (khác contractTypes/carTypes có {key,label} ổn định — đổi label
// không cần cascade vì mọi nơi tra theo "key", không theo chuỗi hiển thị).
const { withLockedAppDataValue, getAppDataValue, setAppDataValueIfMissing } = require('./appData');
const { renameFieldValueInCollection } = require('./recordStore');
const { HttpError } = require('./httpErrors');

// Mọi collection ĐÃ XÁC NHẬN (grep lib/createValidation.js/lib/recordActions.js lúc viết route này, xem
// PR mô tả) có field mang tên PHÒNG BAN/SIÊU THỊ (giá trị lấy chung từ DB.depts hoặc DB.stores) — danh
// sách này là danh sách ĐẦY ĐỦ tại thời điểm viết, không phải danh sách khởi điểm còn phải đoán thêm.
// Có 2 collection phát hiện thêm NGOÀI danh sách khởi điểm nêu trong kế hoạch gốc (đều lưu nguyên chuỗi
// tên siêu thị, đối chiếu DB.depts + DB.stores gộp chung — xem lib/createValidation.js):
// - recruitmentJobs.hiringDept ("Đơn Vị/Siêu Thị Đăng Tuyển", Bản Tin Tuyển Dụng)
// - trainingPlans.targetDept ("Đơn Vị Nhắm Tới", Kế Hoạch Đào Tạo)
const spell = require('./catalogSpelling');
const DEPT_FIELD_COLLECTIONS = [
  { collection: 'docs', fields: ['dept'] },
  { collection: 'submissions', fields: ['dept'] },
  { collection: 'carRegs', fields: ['dept'] },
  { collection: 'officeReqs', fields: ['dept'] },
  { collection: 'contracts', fields: ['dept', 'custodianDept'] },
  { collection: 'vppRegistrations', fields: ['dept'] },
  { collection: 'itPriceApprovals', fields: ['dept'] },
  { collection: 'budgetEntries', fields: ['dept'] },
  { collection: 'uniformIssuances', fields: ['dept'] },
  { collection: 'uniformStockAdjustments', fields: ['dept'] },
  { collection: 'uniformTransfers', fields: ['sourceDept', 'targetDept'] },
  // Phiếu đăng ký, phân bổ đồng phục (v33.71): thiếu thì siêu thị mất phiếu cũ của mình, tổng quan tách hai dòng, phiếu đã nhận lại hiện nút xác nhận
  // (uniformPeriods.allocations đã đổi tên còn phiếu thì chưa). uniformRegPeriods: dept là đơn vị người tạo; phần chốt không phân bổ thêm đổi ở renameUniformRegPeriodDepts().
  { collection: 'uniformRegistrations', fields: ['dept'] },
  { collection: 'uniformRegPeriods', fields: ['dept'] },
  { collection: 'recruitmentJobs', fields: ['hiringDept'] },
  { collection: 'trainingPlans', fields: ['targetDept'] },
  // paymentRequests/laborContracts: PHÁT HIỆN THIẾU ở đợt audit chuyên sâu — cả 2 đều lưu field .dept
  // (paymentRequests: phòng ban đề nghị, khớp DEPT_FIELD_COLLECTIONS.contracts kiểu cũ; laborContracts:
  // forceOwnDept ép theo phòng ban người tạo, xem lib/createValidation.js dòng ~3052) nhưng bị bỏ sót
  // khỏi danh sách này — đổi tên 1 phòng ban KHÔNG cascade sang 2 collection này, để lại giá trị dept CŨ
  // (không còn khớp DB.depts nào) trên các hồ sơ đã tạo trước đó.
  { collection: 'paymentRequests', fields: ['dept'] },
  { collection: 'laborContracts', fields: ['dept'] },
  // meetings/hrProcesses: PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2 — cùng dạng thiếu sót như
  // paymentRequests/laborContracts ở trên (meetings.dept: phòng ban đặt phòng họp; hrProcesses.employeeDept:
  // snapshot phòng ban của nhân viên lúc tạo quy trình Onboarding/Offboarding).
  { collection: 'meetings', fields: ['dept'] },
  { collection: 'hrProcesses', fields: ['employeeDept'] },
  // operationOrders/operationStoreOpenings/operationRepairs/operationExecutionPeriods: PHÁT HIỆN THIẾU ở
  // đợt audit chuyên sâu lần 3 — cả 4 collection Vận Hành đều forceOwnDept (snapshot .dept từ người tạo,
  // xem lib/createValidation.js) nhưng bị bỏ sót khỏi danh sách này. 3 collection đầu còn dùng .dept để
  // XÉT QUYỀN XEM (canViewOperationOrder/canViewOperationStoreOpening/canViewOperationRepair ở
  // lib/recordViewScope.js so trực tiếp item.dept === user.dept) — đổi tên phòng ban mà không cascade sẽ
  // làm nhân viên phòng ban đó (không phải người tạo/không phải approver) mất quyền xem hồ sơ vận hành
  // của chính phòng mình sau khi đổi tên.
  { collection: 'operationOrders', fields: ['dept'] },
  { collection: 'operationStoreOpenings', fields: ['dept'] },
  { collection: 'operationRepairs', fields: ['dept'] },
  { collection: 'operationExecutionPeriods', fields: ['dept'] },
  // budgetLines (Ngân Sách 2.0, v23.0 — thay thế budgetEntries cho MỌI màn nhập liệu mới): PHÁT HIỆN
  // THIẾU ở đợt audit chuyên sâu 9/2026 (gộp từ cụm Vận Hành, cùng lúc cụm Hệ Thống/Admin/Cấu Hình) —
  // budgetEntries (module CŨ) đã có mặt ở trên nhưng budgetLines (module MỚI) thì KHÔNG. Collection này
  // lưu CẢ 2 field cần cascade: "dept" (Khối Phòng Ban) VÀ "location" ("Vị trí" — 'HO' hoặc TÊN 1 siêu
  // thị, xem lib/createValidation.js budgetLines.extraValidate — dept = location khi Vị trí khác 'HO').
  // Không cascade: canViewBudgetLine() (lib/recordViewScope.js) so item.dept === user.dept -> nhân viên
  // mất quyền xem dòng ngân sách cũ của chính mình sau khi đổi tên; addBudgetLineChild()/
  // updateBudgetLineUsedParent() (lib/recordActions.js) đòi khớp parent.dept/location -> không ghi Sử
  // Dụng được, hoặc bị từ chối vì location không còn khớp DB.stores. Cơ chế `fields` (mảng) ở đây VỐN ĐÃ
  // hỗ trợ nhiều field/collection (xem contracts ở trên: ['dept','custodianDept']) nên chỉ cần khai thêm
  // đúng 1 dòng, không cần sửa renameSimpleFields()/renameFieldValueInCollection().
  { collection: 'budgetLines', fields: ['dept', 'location'] },
  // checklistSubmissions/shiftRoster: PHÁT HIỆN THIẾU ở đợt rà soát chuyên sâu mới, mức Cao — cả 2 đều
  // lưu "storeCode" (chuỗi TÊN siêu thị thô, lấy từ CÙNG danh mục "stores") nhưng bị bỏ sót khỏi danh
  // sách này. canViewChecklistSubmission()/canViewShiftRoster() (lib/recordViewScope.js) xét quyền xem
  // bằng so khớp thô `item.storeCode === user.dept` — đổi tên 1 siêu thị mà không cascade 2 field này sẽ
  // làm nhân viên/Giám Đốc Siêu Thị mất quyền xem dữ liệu CŨ của chính siêu thị mình (storeCode cũ không
  // còn khớp user.dept mới), dữ liệu lặng lẽ "biến mất" khỏi màn hình mà không có lỗi/cảnh báo nào —
  // cùng lớp lỗ hổng đã vá nhiều lần ở file này (operationOrders.dept/uniformPeriods.dept/budgetLines.dept).
  { collection: 'checklistSubmissions', fields: ['storeCode'] },
  { collection: 'shiftRoster', fields: ['storeCode'] },
  // reportEntries (Báo Cáo Định Kỳ, forceOwnDept — xem lib/createValidation.js): PHÁT HIỆN THIẾU ở đợt
  // re-audit lần 3 — canViewReportEntry() (lib/recordViewScope.js) so trực tiếp `entry.dept === user.dept`
  // để cho phép xem báo cáo ĐÃ GỬI của toàn phòng ban (không riêng người tạo). Đổi tên 1 phòng ban mà
  // không cascade field này sẽ làm các báo cáo ĐÃ GỬI trước đó "biến mất" khỏi màn hình của cả phòng ban
  // (dept cũ không còn khớp user.dept mới) — cùng lớp lỗi đã vá nhiều lần ở file này (checklistSubmissions/
  // shiftRoster.storeCode, operationOrders.dept...). Chỉ chính người tạo (entry.creator) không bị ảnh
  // hưởng (canViewReportEntry() vẫn cho xem báo cáo của chính mình bất kể dept).
  { collection: 'reportEntries', fields: ['dept'] },
  // budgetPeriods.dept (PHÁT HIỆN THIẾU ở đợt re-audit lần 3, mức Cao): "kỳ ngân sách" có 2 field phòng
  // ban HOÀN TOÀN KHÁC NHAU, dễ nhầm — `deptScope` (phạm vi phòng ban PHẢI nộp, admin tự chọn khi tạo
  // kỳ, ĐÃ được cascade qua renameDeptScopeDepts() ở dưới) và `dept` (forceOwnDept — snapshot phòng ban
  // của NGƯỜI TẠO kỳ, xem lib/createValidation.js). canViewBudgetPeriod() (lib/recordViewScope.js) lại
  // xét quyền XEM bằng field THỨ HAI này: `item.dept === user.dept`. Trước đây chỉ có đúng 1 dòng
  // `renameFieldValueInCollection('budgetPeriods', renameDeptScopeDepts)` cascade deptScope — field
  // `dept` bị bỏ sót hoàn toàn. Hậu quả: đổi tên phòng ban của người đã tạo kỳ ngân sách xong, kỳ đó
  // "biến mất" khỏi màn hình của TOÀN BỘ nhân viên phòng ban đó (trừ admin/budgetManage/budgetAggregate/
  // budgetReportView xem được mọi kỳ, không bị ảnh hưởng) — cùng lớp lỗi vừa vá cho reportEntries ở trên.
  { collection: 'budgetPeriods', fields: ['dept'] },
  // itSupportTickets.dept (PHÁT HIỆN THIẾU ở re-audit lần 4, mức TB-Thấp): forceOwnDept (snapshot phòng
  // ban của người tạo ticket, xem lib/createValidation.js itSupportTickets) nhưng bị bỏ sót khỏi danh
  // sách này — canViewItSupportTicket() (lib/recordViewScope.js) xét quyền xem bằng
  // `item.dept === user.dept` (nhánh "cùng phòng ban tự động xem", deptAutoViewOn('itTicket')), cùng
  // lớp lỗi đã vá nhiều lần ở file này (reportEntries/budgetPeriods/operationOrders.dept...). Đổi tên 1
  // phòng ban mà không cascade sẽ làm các ticket CŨ của phòng ban đó "biến mất" khỏi màn hình của đồng
  // nghiệp (trừ chính người tạo/approver — canViewItSupportTicket() vẫn cho xem ticket của chính mình).
  { collection: 'itSupportTickets', fields: ['dept'] },
  // shelfLocations/shelfRecords/shelfStockThresholds (Kiểm Soát Hàng Hóa, 11/2026): PHÁT HIỆN THIẾU ở
  // đợt nghiên cứu mở rộng Audit (11/2026) — cả 3 đều forceOwnDept (record.dept luôn = user.dept = tên
  // Siêu Thị, xem lib/createValidation.js shelfLocations/shelfRecords/shelfStockThresholds) nhưng bị bỏ
  // sót khỏi danh sách này, cùng lớp lỗi đã vá nhiều lần ở file này (checklistSubmissions/shiftRoster.
  // storeCode, operationOrders.dept...). canViewShelfLocation()/canViewShelfRecord()/
  // canViewShelfStockThreshold() (lib/recordViewScope.js) xét quyền xem bằng so khớp thô
  // `item.dept === user.dept` — đổi tên 1 Siêu Thị mà không cascade 3 field này sẽ làm TOÀN BỘ dữ liệu
  // Kiểm Soát Hàng Hóa (danh mục quầy kệ/số liệu ghi nhận hằng ngày/ngưỡng tồn) của siêu thị đó "biến
  // mất" khỏi màn hình nhân viên siêu thị (tên cũ không còn khớp user.dept mới).
  { collection: 'shelfLocations', fields: ['dept'] },
  { collection: 'shelfRecords', fields: ['dept'] },
  { collection: 'shelfStockThresholds', fields: ['dept'] }
];

// *DeptWorkflows: nhiều map cấu hình duyệt theo BƯỚC/PHÒNG BAN nằm rải rác ở AppData, mỗi map khoá
// theo ĐÚNG TÊN phòng ban/siêu thị (dạng {[dept]: <cấu hình bước duyệt>}, xem lib/workflowEngine.js) —
// PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2: cascadeStoreRename() trước đây KHÔNG đổi các map này,
// nên sau khi đổi tên 1 phòng ban/siêu thị, cấu hình duyệt CŨ vẫn còn nằm dưới TÊN CŨ (không ai duyệt
// được hồ sơ nữa, vì hồ sơ mới tạo mang tên MỚI) cho tới khi admin tự tay cấu hình lại từ đầu. Cấu trúc
// BÊN TRONG mỗi map khác nhau (itPriceDeptWorkflows còn lồng thêm cấp RETAIL/WHOLESALE) nhưng TẦNG NGOÀI
// CÙNG luôn là {[dept]: <cấu hình>} nên chỉ cần đổi tên KEY, không cần biết cấu trúc bên trong.
// operationStoreOpenDeptWorkflows/operationRepairDeptWorkflows/operationStoreOpenEstimateDeptWorkflows/
// operationRepairEstimateDeptWorkflows ĐÃ XOÁ khỏi danh sách này — Vận Hành > Siêu Thị (Mở Mới/Sửa Chữa,
// cả 2 giai đoạn Dự toán lẫn hồ sơ chính) không còn bước phê duyệt nào cả, các map cấu hình đó không còn
// tồn tại trong defaults.js nữa (xem lib/workflowEngine.js MODULE_CONFIGS + WF_MODULE_CONFIG ở
// module-workflow.js) — không còn màn cấu hình nào đọc lại dữ liệu này để cần cascade đổi tên nữa.
// 'deptWorkflows' (map duyệt TÀI LIỆU theo phòng ban — xem MODULE_CONFIGS.docs.resolveWfConfig ở
// lib/workflowEngine.js, `appData.deptWorkflows?.[item.dept]`): BỊ SÓT khỏi danh sách này cho tới đợt
// audit chuyên sâu cụm "Văn Bản Trình/Hợp Đồng/Giấy Phép/Thanh Toán/Tài Liệu" — đây là map DUY NHẤT
// không mang hậu tố "<module>DeptWorkflows" nên dễ bị bỏ quên khi rà theo tên. Hậu quả y hệt 10 map
// còn lại: đổi tên 1 phòng ban xong, cấu hình duyệt Tài Liệu của phòng đó vẫn nằm dưới TÊN CŨ ->
// tài liệu mới (mang tên MỚI) rơi về cấu hình mặc định, không ai duyệt được cho tới khi admin tự cấu
// hình lại từ đầu. Hàm cascadeDeptWorkflowMaps() bên dưới vốn đã tổng quát (chỉ đổi tên KEY tầng ngoài
// cùng), nên chỉ cần khai thêm đúng 1 khoá ở đây.
const DEPT_WORKFLOW_MAP_KEYS = [
  'deptWorkflows',
  'submissionDeptWorkflows', 'contractApprovalDeptWorkflows', 'contractManageDeptWorkflows',
  'carDeptWorkflows', 'officeBuyDeptWorkflows', 'officeFixDeptWorkflows', 'vppDeptWorkflows',
  'itPriceDeptWorkflows', 'budgetDeptWorkflows', 'budgetApprovedDeptWorkflows', 'paymentDeptWorkflows',
  'meetingDeptWorkflows'
];

// Đổi tên đúng 1 KEY tầng ngoài cùng của 1 map AppData dạng {[dept]: <bất kỳ giá trị gì>} — tách riêng
// khỏi cascadeDeptWorkflowMaps() để dùng lại được cho cả map KHÔNG phải cấu hình duyệt (VD
// contractExpiryDeptContacts bên dưới, xem DEPT_KEYED_APPDATA_MAP_KEYS).
// Thay tên trong một danh sách; tên mới đã có sẵn thì không để lặp (gộp hai cách viết, scripts/fix-duplicate-names.js).
const swapIn = (list, oldValue, newValue) => (list.includes(oldValue) ? [...new Set(list.map(x => (x === oldValue ? newValue : x)))] : list);
async function renameTopLevelDeptKey(mapKey, oldValue, newValue) {
  await withLockedAppDataValue(mapKey, (map) => {
    if (!map || typeof map !== 'object' || !(oldValue in map)) return map;
    const next = { ...map };
    next[newValue] = next[oldValue];
    delete next[oldValue];
    return next;
  });
}

async function cascadeDeptWorkflowMaps(oldValue, newValue) {
  for (const mapKey of DEPT_WORKFLOW_MAP_KEYS) {
    await renameTopLevelDeptKey(mapKey, oldValue, newValue);
  }
}

// contractExpiryDeptContacts: {[dept]: [{name,email}]} — người phụ trách phòng ban NHẬN EMAIL nhắc hạn
// hợp đồng (xem jobs/contractExpiryReminder.js) — CÙNG hình dạng {dept: value} như *DeptWorkflows ở trên
// (chỉ khác value là mảng liên hệ, không phải cấu hình duyệt) nên tái dùng ĐÚNG renameTopLevelDeptKey().
// PHÁT HIỆN THIẾU ở đợt audit chuyên sâu 9/2026 (cụm Hệ Thống/Admin/Cấu Hình): đổi tên 1 phòng ban KHÔNG
// cascade map này — người phụ trách phòng đó ÂM THẦM ngừng nhận email nhắc hạn hợp đồng (không có lỗi/
// cảnh báo nào hiện ra). Tách RIÊNG khỏi DEPT_WORKFLOW_MAP_KEYS (không phải map "duyệt" thật, không cần
// bị cuốn theo cascadePositionPairs() quét approversByPosition bên trong — value ở đây chỉ là
// {name,email}, không có field đó).
// storeTypes: {[storeName]: 'ST'|'CH'|'WH'} — phân loại Siêu Thị/Cửa Hàng/Kho (khối "🏬 Quản Lý Danh Mục
// Siêu Thị", xem setStoreType() ở module-admin.js) — CÙNG hình dạng {tên: value} (mảng KHOÁ này dùng
// chung cho CẢ dept lẫn store rename, xem cascadeDeptKeyedAppDataMaps() gọi từ cascadeStoreRename() bên
// dưới) nên tái dùng ĐÚNG renameTopLevelDeptKey(). PHÁT HIỆN (10/2026, theo yêu cầu người dùng): đổi tên
// 1 siêu thị KHÔNG cascade map này — phân loại ST/CH/Kho đã gán ÂM THẦM MẤT sau khi đổi tên (tên siêu thị
// MỚI không còn khớp key cũ trong storeTypes), ảnh hưởng Dashboard "🥗 Đánh Giá VSATTP" (tách Top 5/tỷ lệ
// vi phạm theo ST/CH, xem splitChecklistVsattpStoresByType() ở module-checklist.js).
// shelfReconExtraRecipients ({[storeName]: [username,...]}, Kiểm Soát Hàng Hóa > "📊 Đối Chiếu",
// 11/2026): PHÁT HIỆN THIẾU ở đợt nghiên cứu mở rộng Audit (11/2026) — cùng hình dạng {tên: value} như
// storeTypes ở trên (khoá TẦNG NGOÀI CÙNG = tên Siêu Thị) nhưng bị bỏ sót khỏi danh sách này. Khác hẳn
// cascadeUsernameChangesToShelfReconExtraRecipients() (đã có từ trước — cascade USERNAME bên TRONG mỗi
// mảng khi đổi tên/xoá tài khoản): thiếu dòng này nghĩa là đổi tên 1 Siêu Thị không dời được chính KHOÁ
// của map — danh sách người nhận email "Đối Chiếu Tồn Kho" đã cấu hình cho siêu thị đó bị "treo" dưới
// tên CŨ, siêu thị sau khi đổi tên không còn ai nhận email nhắc đối chiếu (jobs/shelfStockReconDigestAlert.js
// đọc map này đúng theo tên MỚI, tra không thấy -> coi như chưa cấu hình).
// storeExternalCodes (Mã Điểm, 12/2026): thiếu key này thì siêu thị vừa đổi tên mất Mã Điểm — không có tồn
// kho/số bán BRGMART và không cấp được phiếu Đồng Phục (lib/uniformSlip.js).
const DEPT_KEYED_APPDATA_MAP_KEYS = ['contractExpiryDeptContacts', 'storeTypes', 'shelfReconExtraRecipients', 'storeExternalCodes'];

async function cascadeDeptKeyedAppDataMaps(oldValue, newValue) {
  for (const mapKey of DEPT_KEYED_APPDATA_MAP_KEYS) {
    await renameTopLevelDeptKey(mapKey, oldValue, newValue);
  }
}

// submissionTypeDeptWorkflows: {typeKey: {dept: cfg}} — LỒNG SÂU HƠN 1 CẤP so với mọi map trong
// DEPT_WORKFLOW_MAP_KEYS (key TẦNG NGOÀI CÙNG là typeKey — loại tờ trình — KHÔNG phải dept, nên
// renameTopLevelDeptKey()/cascadeDeptWorkflowMaps() không đổi được key `dept` nằm ở TẦNG 2). PHÁT HIỆN
// mức Cao ở đợt audit chuyên sâu 9/2026 (cụm Hệ Thống/Admin/Cấu Hình): map này CÓ mặt trong
// POSITION_PAIR_CONFIG_MAP_KEYS (cascade cặp jobTitle/dept BÊN TRONG approversByPosition của mỗi cfg,
// xem cascadePositionPairs() bên dưới) nhưng KHÔNG có trong DEPT_WORKFLOW_MAP_KEYS — khoá `dept` tầng 2
// (typeMap[dept] = cfg, xem lib/workflowEngine.js getSubmissionDeptWorkflowConfig()) không được dời khi
// đổi tên phòng ban, dù chính cfg BÊN TRONG đã được cascade đúng approversByPosition. Hậu quả: sau khi
// đổi tên 1 phòng ban, cấu hình quy trình RIÊNG theo loại tờ trình (nếu có) của phòng đó vẫn nằm dưới
// TÊN CŨ -> tờ trình mới (mang tên MỚI) rơi về fallback submissionDeptWorkflows/mặc định, bỏ qua cấu
// hình riêng theo loại đã đặt tay.
const NESTED_DEPT_WORKFLOW_MAP_KEYS = ['submissionTypeDeptWorkflows'];

async function cascadeNestedDeptWorkflowMaps(oldValue, newValue) {
  for (const mapKey of NESTED_DEPT_WORKFLOW_MAP_KEYS) {
    await withLockedAppDataValue(mapKey, (outer) => {
      if (!outer || typeof outer !== 'object') return outer;
      let changed = false;
      const next = {};
      for (const [typeKey, inner] of Object.entries(outer)) {
        if (inner && typeof inner === 'object' && !Array.isArray(inner) && (oldValue in inner)) {
          const nextInner = { ...inner };
          nextInner[newValue] = nextInner[oldValue];
          delete nextInner[oldValue];
          next[typeKey] = nextInner;
          changed = true;
        } else {
          next[typeKey] = inner;
        }
      }
      return changed ? next : outer;
    });
  }
}

// workflowParticipatingDepts: MẢNG chuỗi tên phòng ban (KHÔNG phải map {dept: value} như các danh mục ở
// trên) — dùng để LỌC BỚT danh sách phòng ban hiện ở màn "🔄 Quy Trình & Phê Duyệt" (khối 17 "Nhóm
// Quyền Đặc Biệt", xem getWorkflowParticipatingDepts() ở module-admin-specialperm.js). PHÁT HIỆN THIẾU
// ở đợt audit chuyên sâu 9/2026 (cụm Hệ Thống/Admin/Cấu Hình): đổi tên 1 phòng ban không cập nhật GIÁ
// TRỊ trong mảng này — phòng ban đó biến mất khỏi màn cấu hình (mảng vẫn giữ TÊN CŨ, không còn khớp
// DB.depts/DB.stores nào) dù cấu hình duyệt bên trong (*DeptWorkflows) đã được cascade đúng tên MỚI.
async function cascadeWorkflowParticipatingDepts(oldValue, newValue) {
  await withLockedAppDataValue('workflowParticipatingDepts', (list) =>
    (Array.isArray(list) ? swapIn(list, oldValue, newValue) : list));
  // workflowParticipatingDeptGroups (10/2026, thay thế danh sách phẳng ở trên bằng NHIỀU NHÓM — xem
  // defaults.js): mỗi nhóm mang 1 mảng `depts` CÙNG khuôn (mảng chuỗi tên phòng ban) — cascade y hệt,
  // chỉ khác đi vào ĐÚNG field `depts` của TỪNG phần tử thay vì cả mảng phẳng.
  await withLockedAppDataValue('workflowParticipatingDeptGroups', (groups) =>
    (Array.isArray(groups) ? groups.map(g => (g && Array.isArray(g.depts) && g.depts.includes(oldValue))
      ? { ...g, depts: swapIn(g.depts, oldValue, newValue) }
      : g) : groups));
}

// vppParticipatingDepts ("Phòng Ban Tham Gia VPP", 11/2026 — xem defaults.js): mảng chuỗi tên phòng ban
// PHẲNG, CÙNG KHUÔN workflowParticipatingDepts ở trên (không phải nhiều-nhóm) — cascade y hệt, tránh
// lặp lại đúng lớp lỗi "đổi tên phòng ban để lại tên CŨ trong danh mục đã vá ở workflowParticipatingDepts.
async function cascadeVppParticipatingDepts(oldValue, newValue) {
  await withLockedAppDataValue('vppParticipatingDepts', (list) =>
    (Array.isArray(list) ? swapIn(list, oldValue, newValue) : list));
}

// ===== CẶP (jobTitle, dept) LỒNG BÊN TRONG cấu hình quy trình — "Theo vị trí" (POSITION mode) =====
// PHÁT HIỆN mức Cao ở đợt audit chuyên sâu 12 cụm: cascadeDeptWorkflowMaps() ở trên CHỈ đổi KEY NGOÀI
// CÙNG của các map {[dept]: <cấu hình>} — hoàn toàn KHÔNG đi vào BÊN TRONG cấu hình, nơi bước "Theo vị
// trí" lưu `approversByPosition[stepOrder] = [{jobTitle, dept}]` (xem lib/positionApprovers.js
// resolvePositionApprovers() — so khớp CHUỖI THÔ cả 2 field với u.jobTitle/u.dept). Hậu quả: đổi tên 1
// Phòng Ban/Chức Danh làm mọi bước "Theo vị trí" đang trỏ tới tên CŨ tra ra 0 approver -> bước treo, chỉ
// admin duyệt được (ảnh hưởng nhiều module: Hỗ Trợ IT (Bán Lẻ/Bán Buôn), Ngân Sách, Vận Hành HO/Siêu
// Thị, Tài Liệu, Văn Bản Trình, Xe, VPP, Hợp Đồng, Thanh Toán...). Cùng lớp lỗi ở danh mục
// `workflowParticipatingPositions` ("Vị Trí Tham Gia Quy Trình", khối 17 Quyền Đặc Biệt — mảng
// {jobTitle, dept} admin tự dựng, là NGUỒN CHỌN của chính các picker "Theo vị trí" đó, xem
// module-admin-specialperm.js): không cascade thì cặp cũ biến mất khỏi danh sách gợi ý sau khi đổi tên.
//
// Cấu trúc BÊN TRONG mỗi map KHÁC NHAU tuỳ module (dept -> cfg; dept -> {RETAIL,WHOLESALE} -> cfg;
// typeKey -> dept -> cfg; tierKey -> cfg) nên KHÔNG hardcode đường đi — quét ĐỆ QUY, đổi tên trong MỌI
// map `approversByPosition` tìm thấy ở bất kỳ độ sâu nào (tự đúng luôn cho cấu trúc mới thêm sau này).
// GHI CHÚ SỬA (đợt audit chuyên sâu 9/2026, cụm Hệ Thống/Admin/Cấu Hình, mức Thấp — vô hại về hành vi):
// trước đây khai LẶP LẠI 'deptWorkflows' ở đây kèm chú thích SAI ("deptWorkflows KHÔNG có trong
// DEPT_WORKFLOW_MAP_KEYS") — 'deptWorkflows' THỰC RA đã có mặt ở đúng phần tử ĐẦU TIÊN của
// DEPT_WORKFLOW_MAP_KEYS (xem khai báo ở trên) nên đã được `...DEPT_WORKFLOW_MAP_KEYS` mang vào đây
// rồi, dòng lặp chỉ dư thừa (JS tự loại trùng khi lặp Array, cascadePositionPairs() bên dưới chỉ chạy
// withLockedAppDataValue('deptWorkflows', ...) 2 lần liên tiếp vô hại, không sai kết quả) — xoá dòng dư.
const POSITION_PAIR_CONFIG_MAP_KEYS = [
  ...DEPT_WORKFLOW_MAP_KEYS,
  'submissionTypeDeptWorkflows',        // {typeKey: {dept: cfg}} — lồng SÂU hơn 1 cấp so với các map trên
  'itPriceTierWorkflows',               // {tierKey: cfg} — Hỗ Trợ IT > Bán Buôn (4 mức Margin/Chiết Khấu)
  'operationOrderStoreTierWorkflows',   // {tierKey: cfg} — Vận Hành > Đặt Hàng Tại Siêu Thị
  'operationOrderHOTierWorkflows'       // {tierKey: cfg} — Vận Hành > Đặt Hàng Tại HO
];

// {stepOrder: [{jobTitle, dept}]} — đổi đúng 1 field (jobTitle HOẶC dept) của mọi cặp khớp tên cũ.
// Giữ NGUYÊN reference nếu không có gì đổi (để nhánh đệ quy bên dưới biết có cần clone lên trên không).
function renamePositionPairsMap(map, field, oldValue, newValue) {
  let changed = false;
  const next = {};
  for (const [stepOrder, pairs] of Object.entries(map)) {
    if (!Array.isArray(pairs)) { next[stepOrder] = pairs; continue; }
    let pairChanged = false;
    const nextPairs = pairs.map(p => {
      if (p && typeof p === 'object' && p[field] === oldValue) { pairChanged = true; return { ...p, [field]: newValue }; }
      return p;
    });
    if (pairChanged) changed = true;
    next[stepOrder] = pairChanged ? nextPairs : pairs;
  }
  return changed ? next : map;
}

function renamePositionPairsDeep(node, field, oldValue, newValue) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map(child => {
      const renamed = renamePositionPairsDeep(child, field, oldValue, newValue);
      if (renamed !== child) changed = true;
      return renamed;
    });
    return changed ? next : node;
  }
  let changed = false;
  const next = {};
  for (const [key, val] of Object.entries(node)) {
    const renamed = (key === 'approversByPosition' && val && typeof val === 'object' && !Array.isArray(val))
      ? renamePositionPairsMap(val, field, oldValue, newValue)
      : renamePositionPairsDeep(val, field, oldValue, newValue);
    if (renamed !== val) changed = true;
    next[key] = renamed;
  }
  return changed ? next : node;
}

// users[].secondaryPositions[]/employeeProfiles[].secondaryPositions[] ("Vị Trí Kiêm Nhiệm", 11/2026 —
// xem applyProfileEdit() case 'secondaryPositions' ở lib/employeeProfile.js): mỗi phần tử
// {positionKey, jobTitle, dept, positionLabel, ...} SNAPSHOT jobTitle/dept từ 1 node Cơ Cấu Tổ Chức
// NGAY LÚC GÁN — "không tự cập nhật nếu Cơ Cấu Tổ Chức đổi sau đó" (đúng ý, vì đó là thay đổi CẤU
// TRÚC cây, không phải đổi TÊN danh mục), nhưng vẫn phải cascade khi đổi TÊN 1 giá trị danh mục
// Phòng Ban/Siêu Thị/Chức Danh — cùng triết lý snapshot với vị trí CHÍNH THỨC (user.dept/jobTitle +
// employeeProfiles.dept/jobTitle, đã cascade qua cascadeStoreRename()/cascadeEmployeeProfilesJobTitle()
// từ trước). PHÁT HIỆN (re-audit lần 5, mức Cao): hoàn toàn bị bỏ sót khỏi MỌI cascade — đổi tên 1
// Phòng Ban/Siêu Thị/Chức Danh để lại secondaryPositions[].dept/jobTitle mang tên CŨ, khiến
// resolvePositionApprovers() (lib/positionApprovers.js, so khớp CHUỖI THÔ cả 2 field với
// secondaryPositions[]) không còn nhận ra người đang kiêm nhiệm vị trí đó nữa — bước duyệt "Theo vị
// trí" treo đúng với NHỮNG NGƯỜI KIÊM NHIỆM (khác người giữ chức vụ CHÍNH THỨC, vẫn hoạt động đúng vì
// đã cascade riêng), và headcountReport() (lib/headcountReport.js) đếm sai đầu người theo node. Cascade
// KHÔNG phân biệt jobTitle thuộc danh mục HO/Siêu Thị (mỗi secondaryPosition không lưu posType riêng) —
// cùng khuôn workflowParticipatingPositions[] ngay dưới (dùng CHUNG 1 hàm cho cả 2 lượt gọi
// cascadeJobTitleRename()/cascadeStoreJobTitleRename(), xem chú thích tại 2 hàm đó).
function renameSecondaryPositionsList(list, field, oldValue, newValue) {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map(sp => {
    if (sp && typeof sp === 'object' && sp[field] === oldValue) { changed = true; return { ...sp, [field]: newValue }; }
    return sp;
  });
  return changed ? next : list;
}
async function cascadeSecondaryPositions(field, oldValue, newValue) {
  await withLockedAppDataValue('users', (list) => {
    if (!Array.isArray(list)) return list;
    let changed = false;
    const next = list.map(u => {
      const renamed = renameSecondaryPositionsList(u.secondaryPositions, field, oldValue, newValue);
      if (renamed !== u.secondaryPositions) { changed = true; return { ...u, secondaryPositions: renamed }; }
      return u;
    });
    return changed ? next : list;
  });
  await withLockedAppDataValue('employeeProfiles', (list) => {
    if (!Array.isArray(list)) return list;
    let changed = false;
    const next = list.map(p => {
      const renamed = renameSecondaryPositionsList(p.secondaryPositions, field, oldValue, newValue);
      if (renamed !== p.secondaryPositions) { changed = true; return { ...p, secondaryPositions: renamed }; }
      return p;
    });
    return changed ? next : list;
  });
}

// field: 'jobTitle' (đổi tên Chức Danh HO/Siêu Thị) hoặc 'dept' (đổi tên Phòng Ban/Siêu Thị).
async function cascadePositionPairs(field, oldValue, newValue) {
  for (const mapKey of POSITION_PAIR_CONFIG_MAP_KEYS) {
    await withLockedAppDataValue(mapKey, (map) => renamePositionPairsDeep(map, field, oldValue, newValue));
  }
  await withLockedAppDataValue('workflowParticipatingPositions', (list) => {
    if (!Array.isArray(list)) return list;
    return list.map(p => (p && typeof p === 'object' && p[field] === oldValue ? { ...p, [field]: newValue } : p));
  });
  await cascadeSecondaryPositions(field, oldValue, newValue);
}

// users[].perms.*: nhiều quyền phẳng giới hạn theo danh sách phòng ban/siêu thị, dưới 2 khuôn khác nhau
// — PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2, cascadeStoreRename() trước đây bỏ sót hẳn users.perms:
//  1) mảng chuỗi phẳng, tên quyền kết thúc bằng "Depts" (VD uploadDepts) — generic theo HẬU TỐ tên key,
//     không cần whitelist tên cụ thể.
//  2) object {all, depts:[...]} (operationOrderReceiptManageStore/officeView/carView/contractView...,
//     xem scopeAllows() ở lib/recordActions.js — meetingBook/submissionCreate/contractCreate/carCreate/
//     officeCreate đã rút gọn thành boolean đơn qua đợt "6-module" (10/2026), không còn rơi vào nhánh
//     này nữa, cùng lý do operationOrderReceiptManageHO dưới đây) — hàm này generic
//     theo CẤU TRÚC (bất kỳ field nào có .depts là mảng), không cần biết tên field cụ thể, nên đợt "Tách
//     quyền Duyệt Nhập/Hủy Đơn Hàng HO/Siêu Thị" (10/2026, operationOrderReceiptManage cũ → tách thành
//     operationOrderReceiptManageHO boolean + operationOrderReceiptManageStore {all,depts[]}) tự động vẫn
//     đúng không cần sửa gì ở đây — field HO giờ là boolean đơn (không có .depts), không rơi vào nhánh
//     này nữa, còn field Store dùng đúng tên "depts" nên vẫn được cascade-rename như trước.
function renameDeptInUserPerms(perms, oldValue, newValue) {
  if (!perms || typeof perms !== 'object') return perms;
  let changed = false;
  const next = {};
  for (const [key, val] of Object.entries(perms)) {
    if (Array.isArray(val) && key.endsWith('Depts') && val.includes(oldValue)) {
      next[key] = swapIn(val, oldValue, newValue);
      changed = true;
    } else if (val && typeof val === 'object' && !Array.isArray(val) && Array.isArray(val.depts) && val.depts.includes(oldValue)) {
      next[key] = { ...val, depts: swapIn(val.depts, oldValue, newValue) };
      changed = true;
    } else {
      next[key] = val;
    }
  }
  return changed ? next : perms;
}

async function cascadeUserPermsDepts(oldValue, newValue) {
  await withLockedAppDataValue('users', (list) => (list || []).map(u => {
    const nextPerms = renameDeptInUserPerms(u.perms, oldValue, newValue);
    return nextPerms === u.perms ? u : { ...u, perms: nextPerms };
  }));
}

function renameSimpleFields(item, fields, oldValue, newValue) {
  let changed = false;
  const next = { ...item };
  for (const f of fields) {
    if (next[f] === oldValue) { next[f] = newValue; changed = true; }
  }
  return changed ? next : item;
}

// uniformPeriods: KHÔNG có field .dept ở cấp bản ghi chính — nằm SÂU trong allocations[].dept (mỗi kỳ
// cấp phát có nhiều dòng phân bổ, mỗi dòng gắn 1 siêu thị, xem lib/createValidation.js sanitizeUniformItems()).
function renameUniformPeriodAllocations(item, oldValue, newValue) {
  if (!Array.isArray(item.allocations) || !item.allocations.some(a => a?.dept === oldValue)) return item;
  return { ...item, allocations: item.allocations.map(a => (a?.dept === oldValue ? { ...a, dept: newValue } : a)) };
}

// uniformRegPeriods: tên siêu thị nằm trong phần chốt không phân bổ thêm và lịch sử sửa kỳ (v33.71).
function renameUniformRegPeriodDepts(item, oldValue, newValue) {
  const lines = item.noMore?.lines, history = item.editHistory, inLines = Array.isArray(lines) && lines.some(x => x?.dept === oldValue), inHistory = Array.isArray(history) && history.some(h => h?.depts?.includes(oldValue));
  if (!inLines && !inHistory) return item;
  return { ...item, ...(inLines && { noMore: { ...item.noMore, lines: lines.map(x => (x?.dept === oldValue ? { ...x, dept: newValue } : x)) } }), ...(inHistory && { editHistory: history.map(h => (h?.depts?.includes(oldValue) ? { ...h, depts: swapIn(h.depts, oldValue, newValue) } : h)) }) };
}

// employeeProfiles: collection AppData (KHÔNG phải dbo.Records, khác mọi collection ở DEPT_FIELD_COLLECTIONS
// — cùng lý do users ở trên phải tự withLockedAppDataValue riêng thay vì renameFieldValueInCollection())
// — PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2: cascade rename bỏ sót hẳn Hồ Sơ Nhân Sự, để lại
// profile.dept/.jobTitle mang TÊN CŨ dù tài khoản liên kết (DB.users) đã được cascade đúng ở trên — 2
// nguồn dữ liệu lệch nhau (module Hồ Sơ Nhân Sự đọc thẳng profile.dept/.jobTitle, KHÔNG đọc lại qua
// user liên kết, xem lib/employeeProfile.js).
async function cascadeEmployeeProfilesDept(oldValue, newValue) {
  await withLockedAppDataValue('employeeProfiles', (list) => (list || []).map(p =>
    (p.dept === oldValue ? { ...p, dept: newValue } : p)
  ));
}

async function cascadeEmployeeProfilesJobTitle(oldValue, newValue, isStore) {
  await withLockedAppDataValue('employeeProfiles', (list) => (list || []).map(p => {
    const matchesScope = isStore ? p.posType === 'STORE' : p.posType !== 'STORE';
    return (p.jobTitle === oldValue && matchesScope) ? { ...p, jobTitle: newValue } : p;
  }));
}

// hrProcesses.employeeJobTitle (re-audit lần 8, mức Thấp — "hrProcesses.employeeJobTitle không cascade
// khi đổi tên Chức Danh"): snapshot HIỂN THỊ "Chức Danh" của nhân viên tại thời điểm tạo quy trình
// Onboarding/Offboarding (lib/createValidation.js CREATE_MODULE_CONFIGS.hrProcesses.extraValidate) — chỉ
// dùng để hiện trong hàng đợi Onboarding/lịch sử (lib/recordActions.js, mô tả task), KHÔNG dùng cho bất
// kỳ kiểm tra quyền nào (khác employeeProfiles.jobTitle). Đổi tên 1 chức danh để lại hồ sơ hrProcesses cũ
// hiện tên CHỨC DANH ĐÃ KHÔNG CÒN TỒN TẠI trong danh mục, gây hiểu lầm khi tra lại lịch sử.
//
// KHÔNG phân biệt theo employeePosType (HO/STORE) như cascadeEmployeeProfilesJobTitle() ở trên — nhánh
// OFFBOARDING cố ý gán employeePosType = null (snapshot NGAY LÚC TẠO, không còn khái niệm "vị trí hiện
// tại" rõ ràng như Onboarding, xem createValidation.js) nên không có cơ sở đáng tin để lọc theo nguồn
// danh mục HO/Siêu Thị. Cùng khuôn cascadePositionPairs('jobTitle', ...)/cascadeMixedApprovalRuleJobTitle()
// đã gọi GIỐNG NHAU từ CẢ cascadeJobTitleRename() VÀ cascadeStoreJobTitleRename() — field hiển thị thuần,
// không phân biệt nguồn, chấp nhận rủi ro trùng tên hiếm giữa 2 danh mục (đã là hành vi đã có từ trước).
async function cascadeHrProcessEmployeeJobTitleRename(oldValue, newValue) {
  await renameFieldValueInCollection('hrProcesses', (item) =>
    (item.employeeJobTitle === oldValue ? { ...item, employeeJobTitle: newValue } : item));
}

// vppPeriods.deptHeadcounts/deptBudgetRates: CẢ 2 ĐỀU là map {dept: number} KHOÁ THEO TÊN PHÒNG BAN
// (đặt 1 lần lúc tạo kỳ, xem CREATE_MODULE_CONFIGS.vppPeriods ở lib/createValidation.js) — KHÁC
// uniformPeriods.allocations[]/reportPeriods.deptScope ngay trên/dưới (mảng phần tử có FIELD .dept),
// tên phòng ban ở đây là chính KHOÁ của object nên phải dời khoá (đổi key, giữ nguyên value) thay vì
// đổi field bên trong phần tử. PHÁT HIỆN (re-audit lần 5, mức Cao): hoàn toàn bị bỏ sót khỏi mọi
// cascade — resolveVppDeptBudget() (lib/vppCatalog.js) tra `period.deptBudgetRates[dept]`/
// `period.deptHeadcounts[dept]` theo ĐÚNG tên phòng ban hiện tại của người đăng ký; đổi tên 1 phòng ban
// mà không dời khoá sẽ làm quỹ/đầu người CHỐT của phòng đó "biến mất" (tra ra undefined, falls back về
// `perPersonBudget` mặc định hoặc 0 đầu người) ngay sau khi đổi tên, dù kỳ VPP không hề bị admin sửa gì
// — ngân sách phòng ban bị tính SAI (quá rộng nếu fallback mặc định cao hơn mức riêng, hoặc 0 đầu người
// khiến mọi đăng ký của phòng đó bị chặn hẳn ở bước "Gửi phê duyệt").
function renameVppPeriodDeptKeyedMaps(item, oldValue, newValue) {
  let changed = false;
  const next = { ...item };
  if (item.deptHeadcounts && typeof item.deptHeadcounts === 'object' && oldValue in item.deptHeadcounts) {
    const map = { ...item.deptHeadcounts };
    map[newValue] = map[oldValue];
    delete map[oldValue];
    next.deptHeadcounts = map;
    changed = true;
  }
  if (item.deptBudgetRates && typeof item.deptBudgetRates === 'object' && oldValue in item.deptBudgetRates) {
    const map = { ...item.deptBudgetRates };
    map[newValue] = map[oldValue];
    delete map[oldValue];
    next.deptBudgetRates = map;
    changed = true;
  }
  return changed ? next : item;
}

// reportPeriods.deptScope/budgetPeriods.deptScope: {all, depts:[<tên phòng ban thô>]} đặt 1 lần lúc tạo
// kỳ (xem lib/createValidation.js dòng ~1434/2451) — PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 3: đổi
// tên 1 phòng ban KHÔNG cascade field này, nên 1 kỳ báo cáo/ngân sách đang mở đã giới hạn theo phòng ban
// cụ thể (không phải "all") sẽ âm thầm chặn (403) nhân viên phòng đó nộp/xem dữ liệu ngay sau khi đổi
// tên, dù kỳ không hề bị admin sửa gì.
function renameDeptScopeDepts(item, oldValue, newValue) {
  if (!item.deptScope || !Array.isArray(item.deptScope.depts) || !item.deptScope.depts.includes(oldValue)) return item;
  return { ...item, deptScope: { ...item.deptScope, depts: swapIn(item.deptScope.depts, oldValue, newValue) } };
}

// operationOrderStoreMixedApprovalRules[].stores[] VÀ itPriceWholesaleStoreMixedApprovalRules[].stores[]:
// "🏬 Quy Trình Đặt Hàng Siêu Thị"/"🏪 QT Giá Bán Buôn (Siêu Thị)" (module-workflow.js, xem
// lib/workflowEngine.js resolveOperationOrderStoreMixedApprovalRuleUsernames()) — mỗi dòng NGOẠI LỆ
// (rule.stores không rỗng) khai rõ danh sách siêu thị/phòng ban phụ trách, so khớp CHUỖI THÔ với
// item.dept của đơn/đề xuất — PHÁT HIỆN NGHIÊM TRỌNG ở đợt audit chuyên sâu 12 cụm: trước đây cascade
// rename bỏ sót hẳn field này, nên đổi tên 1 siêu thị/phòng ban làm người phụ trách theo dòng ngoại lệ đó
// MẤT quyền duyệt đúng siêu thị/phòng ban vừa đổi tên (rule.stores vẫn giữ TÊN CŨ, không còn khớp
// item.dept mang TÊN MỚI). Từ 10/2026 dùng CHUNG 1 hàm cho CẢ 2 collection (trước đó
// itPriceWholesaleStoreMixedApprovalRules hoàn toàn KHÔNG được cascade dù cùng khuôn dữ liệu — phát
// hiện khi thêm cascade cho field jobTitleDept mới ở dưới, vá luôn cho nhất quán).
const MIXED_APPROVAL_RULE_KEYS = ['operationOrderStoreMixedApprovalRules', 'itPriceWholesaleStoreMixedApprovalRules'];
function renameMixedApprovalRuleStores(rule, oldValue, newValue) {
  if (!Array.isArray(rule.stores) || !rule.stores.includes(oldValue)) return rule;
  return { ...rule, stores: swapIn(rule.stores, oldValue, newValue) };
}
async function cascadeMixedApprovalRuleStores(oldValue, newValue) {
  for (const key of MIXED_APPROVAL_RULE_KEYS) {
    await withLockedAppDataValue(key, (list) => (list || []).map(r => renameMixedApprovalRuleStores(r, oldValue, newValue)));
  }
}

// ...jobTitle: dòng mode 'JOBTITLE' — jobTitle có thể đến từ NHIỀU danh mục (HO/Siêu Thị/"Vị Trí Tham
// Gia Quy Trình", xem mixedApprovalJobTitlePairs() ở module-workflow.js: "🔀 lọc hỗn hợp chức danh
// HO/Siêu Thị"), so khớp phẳng bằng CHUỖI, không phân biệt nguồn — PHÁT HIỆN NGHIÊM TRỌNG ở đợt audit
// chuyên sâu 12 cụm: trước đây cascadeJobTitleRename()/cascadeStoreJobTitleRename() bỏ sót hẳn field này,
// nên đổi tên 1 chức danh (HO hoặc Siêu Thị) làm rule.jobTitle tra ra TÊN CŨ -> 0 approver -> mọi
// đơn/đề xuất PENDING/mới tạo ở bước đó không ai (ngoài Admin) duyệt được. Dùng CHUNG 1 hàm cho mọi
// danh mục chức danh (resolver không phân biệt nguồn) VÀ cho CẢ 2 collection.
function renameMixedApprovalRuleJobTitle(rule, oldValue, newValue) {
  if (rule.mode !== 'JOBTITLE' || rule.jobTitle !== oldValue) return rule;
  return { ...rule, jobTitle: newValue };
}
async function cascadeMixedApprovalRuleJobTitle(oldValue, newValue) {
  for (const key of MIXED_APPROVAL_RULE_KEYS) {
    await withLockedAppDataValue(key, (list) => (list || []).map(r => renameMixedApprovalRuleJobTitle(r, oldValue, newValue)));
  }
}

// ...jobTitleDept (field MỚI 10/2026 — xem defaults.js::operationOrderStoreMixedApprovalRules +
// resolveOperationOrderStoreMixedApprovalRuleUsernames() ở lib/workflowEngine.js): dòng mode 'JOBTITLE'
// gán cố định 1 phòng ban HO cụ thể (lấy từ "Vị Trí Tham Gia Quy Trình") lưu TÊN PHÒNG BAN thô — đổi tên
// phòng ban mà không cascade field này sẽ làm dòng đó tra ra TÊN CŨ, 0 approver, y hệt lớp lỗi
// jobTitle/stores ở trên.
function renameMixedApprovalRuleJobTitleDept(rule, oldValue, newValue) {
  if (rule.mode !== 'JOBTITLE' || rule.jobTitleDept !== oldValue) return rule;
  return { ...rule, jobTitleDept: newValue };
}
async function cascadeMixedApprovalRuleJobTitleDept(oldValue, newValue) {
  for (const key of MIXED_APPROVAL_RULE_KEYS) {
    await withLockedAppDataValue(key, (list) => (list || []).map(r => renameMixedApprovalRuleJobTitleDept(r, oldValue, newValue)));
  }
}

// meetingRooms (Danh Mục Phòng Họp, module Phòng Họp): LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành
// Chính") — khác stores/depts (mảng chuỗi phẳng), meetingRooms là mảng OBJECT {id, name, short}, và
// đổi tên đi qua route generic POST /api/data/meetingRooms (routes/data.js, admin-only) chứ KHÔNG qua
// POST /api/admin/renameCatalogEntry — nên KHÔNG dùng chung CATALOG_HANDLERS bên dưới. meetings.room
// lưu nguyên TÊN phòng (không tham chiếu theo id) và so trùng bằng so chuỗi tuyệt đối (cả lưới lịch lẫn
// findMeetingConflict() chống trùng lịch, xem module-phonghop.js) — đổi tên phòng mà không cascade làm
// lịch CŨ "biến mất" khỏi lưới (không khớp cột dựng từ DB.meetingRooms mới) VÀ làm 2 cuộc họp có thể bị
// duyệt trùng phòng cùng giờ vì tên khác nhau không còn bị coi là cùng 1 phòng. Cascade CẢ lịch tương
// lai lẫn quá khứ (giữ tính nhất quán lịch sử — cùng đánh đổi stores/depts ở trên), gọi từ routes/data.js
// SAU KHI ghi thành công key 'meetingRooms' (route đó tự so sánh mảng cũ/mới theo id để tìm ra (các) cặp
// tên đã đổi rồi gọi hàm này cho từng cặp).
async function cascadeMeetingRoomRename(oldValue, newValue) {
  await renameFieldValueInCollection('meetings', (item) => require('./eventInvite').renameRoom(item, oldValue, newValue));
}

// So sánh mảng meetingRooms CŨ/MỚI theo `id` để tìm ra (các) cặp (tên cũ -> tên mới) — TÁCH RIÊNG thành
// hàm THUẦN (không side-effect) để test được độc lập, không cần boot cả routes/data.js. oldRooms/newRooms:
// mảng {id, name, short} (giữ nguyên NGAY CẢ KHI không hợp lệ — phần tử null/thiếu id đều bị bỏ qua an
// toàn, không throw). Chỉ những dòng CÙNG id nhưng KHÁC name mới được coi là "đổi tên" (dòng MỚI THÊM —
// id không có trong oldRooms — hoặc dòng bị XOÁ hẳn không nằm trong phạm vi hàm này).
function diffMeetingRoomRenames(oldRooms, newRooms) {
  const oldById = new Map((Array.isArray(oldRooms) ? oldRooms : []).filter(r => r && r.id != null).map(r => [r.id, r]));
  return (Array.isArray(newRooms) ? newRooms : [])
    .filter(r => r && oldById.has(r.id) && oldById.get(r.id).name !== r.name)
    .map(r => ({ oldValue: oldById.get(r.id).name, newValue: r.name }));
}

// nganhHangCatalog (🏷️ Danh Mục Ngành Hàng, "Quy Trình Nâng Cao"): mảng OBJECT {id, code, name, dept} —
// CÙNG DẠNG meetingRooms ở trên (object có `id` ổn định, đổi qua route generic POST /api/data/nganhHangCatalog
// chứ không qua /api/admin/renameCatalogEntry, nên KHÔNG đi qua CATALOG_HANDLERS/renameCatalogEntry()).
// LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — "chọn Ngành Hàng Phụ Trách cho 1 người thì người đó tự biến
// mất khỏi quy trình"): 2 nơi dùng đều lưu nguyên MÃ (code) thô, so khớp CHUỖI THÔ, không tham chiếu theo
// id: itPriceWholesaleStoreMixedApprovalRules[].nganhHang[] (dòng cấu hình approver, "🏪 QT Giá Bán Buôn
// Siêu Thị") VÀ itPriceApprovals[].nganhHang[] (đề xuất ĐÃ TẠO, "Ngành Hàng Áp Dụng" người đề xuất chọn
// lúc tạo đơn). editNganhHangCatalogItem() cho phép ĐỔI `code` tự do qua prompt() — trước đây KHÔNG
// cascade gì, nên chỉ cần gõ sai/đổi mã 1 lần là MỌI dòng cấu hình VÀ mọi đề xuất đã tạo trước đó (dù
// đang PENDING) đồng loạt "mồ côi": 2 bên không còn khớp mã nào với nhau nữa (rule giữ mã CŨ, không ai
// chủ động đổi theo), approver bước đó lập tức tra ra 0 người khớp — người dùng thấy đúng như "tự biến
// mất khỏi quy trình" dù AND-matching nganhHang/stores (xem resolveItPriceWholesaleMixedApprovalRuleUsernames()
// ở lib/workflowEngine.js) hoàn toàn đúng thiết kế. Cascade CẢ 2 nơi khi đổi `code` (không đổi `name`/
// `dept` — 2 field đó chỉ để HIỂN THỊ, không có logic nào so khớp theo chúng).
function renameNganhHangCodeInRule(rule, oldCode, newCode) {
  if (!Array.isArray(rule.nganhHang) || !rule.nganhHang.includes(oldCode)) return rule;
  return { ...rule, nganhHang: rule.nganhHang.map(c => (c === oldCode ? newCode : c)) };
}
async function cascadeNganhHangCodeRename(oldCode, newCode) {
  await withLockedAppDataValue('itPriceWholesaleStoreMixedApprovalRules', (list) =>
    (list || []).map(r => renameNganhHangCodeInRule(r, oldCode, newCode)));
  await renameFieldValueInCollection('itPriceApprovals', (item) => {
    if (!Array.isArray(item.nganhHang) || !item.nganhHang.includes(oldCode)) return item;
    return { ...item, nganhHang: item.nganhHang.map(c => (c === oldCode ? newCode : c)) };
  });
}

// So sánh mảng nganhHangCatalog CŨ/MỚI theo `id` để tìm ra (các) cặp (mã cũ -> mã mới) — cùng khuôn
// diffMeetingRoomRenames() ở trên, tách THUẦN (không side-effect) để test độc lập.
function diffNganhHangCatalogRenames(oldList, newList) {
  const oldById = new Map((Array.isArray(oldList) ? oldList : []).filter(n => n && n.id != null).map(n => [n.id, n]));
  return (Array.isArray(newList) ? newList : [])
    .filter(n => n && oldById.has(n.id) && oldById.get(n.id).code !== n.code)
    .map(n => ({ oldValue: oldById.get(n.id).code, newValue: n.code }));
}

// submissionTypes ("Loại Tờ Trình", CORE_FIELD_MANIFEST.SUBMISSION subType, optionsKey:'submissionTypes',
// optionsIsKeyLabel:true — xem saveCoreFieldOptionsList() ở core.js) — mảng {key, label}[], `key` ỔN
// ĐỊNH (dùng để tra submissionTypeDeptWorkflows[key], không cascade khi đổi label — mirror hẳn
// contractTypes/carTypes). PHÁT HIỆN mức Cao (đợt rà soát chuyên sâu lần 2 trước go-live, Agent "bảng
// liên kết"): KHÁC contractTypes/carTypes, các bản ghi `submissions` LỊCH SỬ lưu field `type` = NGUYÊN
// CHUỖI LABEL (không phải key, xem lib/createValidation.js dòng ~262 `submissionTypes.find(t => t.label
// === type)` + core.js dòng ~11743) — đổi label 1 loại tờ trình (admin gõ lại chuỗi trong ô "Tuỳ chọn"
// màn Biểu Mẫu) để lại MỌI văn bản trình đã tạo trước đó với field `type` mang tên CŨ, không còn khớp
// bất kỳ entry nào trong danh mục hiện tại — vỡ cả hiển thị (hiện "Loại: <trống>"/không nhận ra) lẫn tra
// cứu cấu hình quy trình theo loại (getSubmissionDeptWorkflowConfig() rơi về fallback mặc định, bỏ qua
// cấu hình riêng đã đặt cho loại đó dù key workflow vẫn còn nguyên nhờ saveCoreFieldOptionsList() đã sửa
// giữ đúng key cũ khi phát hiện đổi label cùng vị trí). Cùng khuôn diffNganhHangCatalogRenames() ở trên,
// chỉ khác so theo `key` (ổn định) + field cần so là `label` (không phải `code`).
function diffSubmissionTypeCatalogRenames(oldList, newList) {
  const oldByKey = new Map((Array.isArray(oldList) ? oldList : []).filter(t => t && t.key != null).map(t => [t.key, t]));
  return (Array.isArray(newList) ? newList : [])
    .filter(t => t && oldByKey.has(t.key) && oldByKey.get(t.key).label !== t.label)
    .map(t => ({ oldValue: oldByKey.get(t.key).label, newValue: t.label }));
}
async function cascadeSubmissionTypeRename(oldLabel, newLabel) {
  await renameFieldValueInCollection('submissions', (item) =>
    (item.type === oldLabel ? { ...item, type: newLabel } : item));
}

// Quy Trình Duyệt Công & Phép (lib/attendanceFlow.js) và Cấu Hình Đánh Giá KPI (lib/kpiFlow.js) lưu phòng/siêu thị, chức danh, tài khoản theo tên, cùng một dạng cấu hình.
// side (HO|STORE): chức danh vừa đổi tên thuộc danh mục của khối nào.
async function renameFlowConfigs(field, oldValue, newValue, side) {
  // Không nằm trong defaults.js (để không ghi được qua /api/data), nên có thể chưa có dòng.
  const { CONFIG_KEY, DEFAULT_CONFIG, norm, renameInConfig } = require('./attendanceFlow');
  for (const key of [CONFIG_KEY, require('./kpiFlow').CONFIG_KEY]) {
    if (!(await getAppDataValue(key))) {
      // Chưa ai lưu cấu hình: chỉ cần ghi lại khi đổi đúng chức danh mặc định (Giám đốc siêu thị, Cửa hàng trưởng), nếu không siêu thị mất người duyệt.
      if (field !== 'jobTitle' || !DEFAULT_CONFIG.storeLevels.some(l => l.titles.some(t => norm(t) === norm(oldValue)))) continue;
      await setAppDataValueIfMissing(key, DEFAULT_CONFIG);
    }
    await withLockedAppDataValue(key, (cfg) => renameInConfig(cfg, field, oldValue, newValue, side));
  }
  const care = require('./kpiStoreCare'); if (field !== 'jobTitle' && await getAppDataValue(care.CONFIG_KEY)) { await withLockedAppDataValue(care.CONFIG_KEY, (cur) => care.rename(cur, field, oldValue, newValue)); if (field === 'dept' && newValue) await require('./kpiReviewStore').renameStores(oldValue, newValue); } // siêu thị phụ trách (v33.96)
  const summary = require('./kpiSummary'); if (await getAppDataValue(summary.CONFIG_KEY)) await withLockedAppDataValue(summary.CONFIG_KEY, (cur) => summary.rename(cur, field, oldValue, newValue)); // bảng tổng hợp KPI (v33.97)
  const period = require('./kpiPeriod'); if ((await getAppDataValue(period.CONFIG_KEY))?.length) await withLockedAppDataValue(period.CONFIG_KEY, (list) => period.renameIn(list, field, oldValue, newValue, side)); else return; // mỗi kỳ KPI giữ bản riêng
  if (field === 'dept' && newValue) await require('./kpiSummaryStore').renameDept(oldValue, newValue);
  if (field !== 'username') await require('./kpiReviewStore').renameUnits(field, oldValue, newValue); // chưa có kỳ nào thì chưa phiếu nào ghi đơn vị lúc gửi
}
// Mẫu ca theo siêu thị, cấu hình và bản nháp phân ca tự động (v33.32).
async function renameInShiftScope(field, oldValue, newValue) {
  const scope = require('./shiftScope');
  if (field === 'dept' && ((await getAppDataValue('shiftTemplates')) || []).some(t => t?.stores?.includes(oldValue))) await withLockedAppDataValue('shiftTemplates', (list) => scope.renameStoreInTemplates(list, oldValue, newValue));
  if (field === 'username') return;
  for (const key of [scope.CONFIG_KEY, scope.DRAFT_KEY]) if (await getAppDataValue(key)) await withLockedAppDataValue(key, (map) => (field === 'dept' ? scope.renameKey(map, oldValue, newValue) : scope.renameTitle(map, oldValue, newValue)));
}
async function renameInAttendanceFlow(field, oldValue, newValue, side) {
  await renameInShiftScope(field, oldValue, newValue);
  await renameFlowConfigs(field, oldValue, newValue, side);
  await renameFieldValueInCollection('docs', (doc) => require('./docPublish').renameInScope(doc, field, oldValue, newValue)); // người được xem của tài liệu phát hành có giới hạn (v33.25)
}
// Mẫu tiêu chuẩn KPI gắn theo chức danh (lib/kpiReview.js).
async function renameTitleInKpiForms(oldValue, newValue) {
  const { CONFIG_KEY, DEFAULT_CONFIG } = require('./kpiReview'), { norm } = require('./attendanceFlow');
  if (!(await getAppDataValue(CONFIG_KEY))?.forms) { // chưa lưu lần nào: chỉ ghi khi đổi đúng chức danh có trong mẫu đặt sẵn
    if (!DEFAULT_CONFIG.forms.some(f => f.titles.some(t => norm(t) === norm(oldValue)))) return;
    await setAppDataValueIfMissing(CONFIG_KEY, DEFAULT_CONFIG);
  }
  await withLockedAppDataValue(CONFIG_KEY, (cfg) => ({ ...cfg, forms: cfg.forms.map(f => ({ ...f, titles: [...new Set((f.titles || []).map(t => (norm(t) === norm(oldValue) ? newValue : t)))] })) }));
}
// Phần lương KPI khai riêng theo chức danh hoặc mã nhân viên (lib/payrollKpi.js).
async function renameInPayrollKpi(kind, oldValue, newValue) {
  const { CONFIG_KEY, renameRule } = require('./payrollKpi'); if (await getAppDataValue(CONFIG_KEY)) await withLockedAppDataValue(CONFIG_KEY, (cfg) => renameRule(cfg, kind, oldValue, newValue));
}
async function cascadeUsernameChangesToAttendanceFlow(renamed, deletedUsernames) {
  for (const { oldValue, newValue } of renamed || []) await renameInAttendanceFlow('username', oldValue, newValue);
  for (const name of deletedUsernames || []) await renameInAttendanceFlow('username', name, null);
}
async function cascadeStoreRename(oldValue, newValue) {
  await renameInAttendanceFlow('dept', oldValue, newValue);
  // user.dept dùng CHUNG 1 field cho cả tên phòng ban (HO) lẫn tên siêu thị (phân biệt bằng posType) —
  // so trực tiếp giá trị, không cần lọc posType (1 dept/store name không thể vừa là tên phòng ban vừa
  // là tên siêu thị cùng lúc trong thực tế vận hành).
  await withLockedAppDataValue('users', (list) => (list || []).map(u => (u.dept === oldValue ? { ...u, dept: newValue } : u)));
  await cascadeEmployeeProfilesDept(oldValue, newValue);
  await cascadeUserPermsDepts(oldValue, newValue);
  await cascadeDeptWorkflowMaps(oldValue, newValue);
  await cascadeNestedDeptWorkflowMaps(oldValue, newValue);
  await cascadeDeptKeyedAppDataMaps(oldValue, newValue);
  await cascadeWorkflowParticipatingDepts(oldValue, newValue);
  await cascadeVppParticipatingDepts(oldValue, newValue);
  await cascadePositionPairs('dept', oldValue, newValue);
  for (const { collection, fields } of DEPT_FIELD_COLLECTIONS) {
    await renameFieldValueInCollection(collection, (item) => renameSimpleFields(item, fields, oldValue, newValue));
  }
  await renameFieldValueInCollection('uniformPeriods', (item) => renameUniformPeriodAllocations(item, oldValue, newValue));
  await renameFieldValueInCollection('uniformRegPeriods', (item) => renameUniformRegPeriodDepts(item, oldValue, newValue));
  await renameFieldValueInCollection('reportPeriods', (item) => renameDeptScopeDepts(item, oldValue, newValue));
  await renameFieldValueInCollection('budgetPeriods', (item) => renameDeptScopeDepts(item, oldValue, newValue));
  await renameFieldValueInCollection('vppPeriods', (item) => renameVppPeriodDeptKeyedMaps(item, oldValue, newValue));
  await cascadeMixedApprovalRuleStores(oldValue, newValue);
  await cascadeMixedApprovalRuleJobTitleDept(oldValue, newValue);
  await withLockedAppDataValue('orgChartVersions', (list) => {
    const { renameDepartmentRefInAllVersions } = require('./orgChart'); // require trễ — tránh vòng lặp require
    return renameDepartmentRefInAllVersions(list, oldValue, newValue);
  });
  // Kiểm Kê làm sau cùng và không ném lỗi (v33.72): đang có người quét nên có thể phải chờ khoá, không được làm dở dang các phần trên.
  return { warnings: await require('./stocktakeRename').renameStoreInStocktake(oldValue, newValue) };
}

// jobTitleGradeDefaults ({jobTitle,jobGrade}[], UNIQUE theo jobTitle — "Chức Danh ↔ Cấp Bậc", gợi ý
// mặc định khi Thêm/Sửa Vị Trí ở Cơ Cấu Tổ Chức, xem module-admin.js/module-orgchart.js): LỖI ĐÃ VÁ
// (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults không cascade"). `jobTitle` ở đây có
// thể trỏ tới MỘT trong 2 nguồn — jobTitles (HO/Khối VP) hoặc storeJobTitles (Siêu Thị, xem
// jtgdJobTitleOptions() — lưu giá trị THUẦN, không kèm hậu tố nguồn) — nên gọi từ CẢ
// cascadeJobTitleRename() VÀ cascadeStoreJobTitleRename() ngay dưới, không riêng 1 bên. Đổi tên chức
// danh mà không cascade để lại 1 dòng "mồ côi": gợi ý tự điền Cấp Bậc
// (applyJobTitleGradeDefaultSuggestion(), module-orgchart.js) im lặng mất tác dụng cho tên MỚI, trong
// khi dòng cấu hình cũ vẫn hiện trên màn Quản Lý Danh Mục như đã cấu hình (gây hiểu lầm admin tưởng đã
// gán cấp bậc mặc định cho chức danh không còn tồn tại). Nếu tên MỚI đã trùng 1 dòng khác (2 chức danh
// gộp về cùng 1 tên) — GIỮ dòng đã có sẵn, bỏ dòng cũ (orphan) thay vì tạo trùng key (khớp đúng ràng
// buộc UNIQUE theo jobTitle mà saveJobTitleGradeDefault() đã áp phía client).
async function cascadeJobTitleGradeDefaultRename(oldValue, newValue) {
  await withLockedAppDataValue('jobTitleGradeDefaults', (list) => {
    const arr = Array.isArray(list) ? list : [];
    if (!arr.some(r => r && r.jobTitle === oldValue)) return arr;
    if (arr.some(r => r && r.jobTitle === newValue)) {
      return arr.filter(r => !(r && r.jobTitle === oldValue));
    }
    return arr.map(r => (r && r.jobTitle === oldValue ? { ...r, jobTitle: newValue } : r));
  });
}

// permGroups[].jobTitles[] ("Phân quyền theo chức danh", 11/2026, theo yêu cầu TRỰC TIẾP của người
// dùng) — mảng chuỗi chức danh THÔ admin tự chọn ở Nhóm Phân Quyền (module-admin-permgroups.js), KHÔNG
// phân biệt nguồn HO/Siêu Thị/Vị Trí Làm Việc tự thêm nào (xem userMatchesPermGroupJobTitles(),
// lib/permGroupMerge.js) — cùng lý do cascadeMixedApprovalRuleJobTitle()/cascadePositionPairs() ở trên,
// gọi CHUNG 1 hàm từ CẢ 3 nguồn đổi tên chức danh (jobTitles/storeJobTitles/Vị Trí Làm Việc tự thêm).
// Đổi tên mà không cascade: tiêu chí của nhóm vẫn ghi TÊN CŨ -> không còn ai khớp được chức danh đó nữa
// (mọi người đã đổi sang tên mới "rơi" khỏi nhóm), dù màn Quản Lý Danh Mục chỉ đơn giản đổi tên hiển thị.
async function cascadePermGroupJobTitleRename(oldValue, newValue, side) {
  await renameInAttendanceFlow('jobTitle', oldValue, newValue, side);
  await renameTitleInKpiForms(oldValue, newValue);
  await renameInPayrollKpi('TITLE', oldValue, newValue);
  await withLockedAppDataValue('permGroups', (list) => (Array.isArray(list) ? list : []).map(g => {
    if (!g || !Array.isArray(g.jobTitles) || !g.jobTitles.includes(oldValue)) return g;
    return { ...g, jobTitles: [...new Set(swapIn(g.jobTitles, oldValue, newValue))] };
  }));
}

// jobTitles (Khối Văn Phòng/HO): cascade users[].jobTitle CHỈ cho user KHÔNG phải posType STORE
// (posType STORE dùng danh mục storeJobTitles riêng, xem cascadeStoreJobTitleRename() bên dưới) +
// vppExcludedJobTitles[] (mảng chuỗi phẳng, so khớp chuỗi thô, xem isUserVppExcluded() ở index.html).
// KHÔNG còn cascade vppExcludeGroups[].jobTitles[] (DẠNG CŨ) — key đó vẫn còn trong AppData nhưng
// không còn được đọc/ghi ở đâu trong code mới, xem migrateVppExcludedJobTitles() ở seedDefaults.js.
async function cascadeJobTitleRename(oldValue, newValue) {
  await withLockedAppDataValue('users', (list) => (list || []).map(u =>
    (u.jobTitle === oldValue && u.posType !== 'STORE') ? { ...u, jobTitle: newValue } : u
  ));
  await withLockedAppDataValue('vppExcludedJobTitles', (list) => swapIn(list || [], oldValue, newValue));
  await cascadeEmployeeProfilesJobTitle(oldValue, newValue, false);
  await cascadeHrProcessEmployeeJobTitleRename(oldValue, newValue);
  await cascadeMixedApprovalRuleJobTitle(oldValue, newValue);
  await cascadePositionPairs('jobTitle', oldValue, newValue);
  await cascadeJobTitleGradeDefaultRename(oldValue, newValue);
  await cascadePermGroupJobTitleRename(oldValue, newValue, 'HO');
  await withLockedAppDataValue('orgChartVersions', (list) => {
    const { renameJobTitleInAllVersions } = require('./orgChart');
    return renameJobTitleInAllVersions(list, oldValue, newValue, false);
  });
}

// storeJobTitles (Siêu Thị, mục 4a): cascade users[].jobTitle CHỈ cho posType === 'STORE'.
async function cascadeStoreJobTitleRename(oldValue, newValue) {
  await withLockedAppDataValue('users', (list) => (list || []).map(u =>
    (u.jobTitle === oldValue && u.posType === 'STORE') ? { ...u, jobTitle: newValue } : u
  ));
  await cascadeEmployeeProfilesJobTitle(oldValue, newValue, true);
  await cascadeHrProcessEmployeeJobTitleRename(oldValue, newValue);
  await cascadeMixedApprovalRuleJobTitle(oldValue, newValue);
  await cascadeJobTitleGradeDefaultRename(oldValue, newValue);
  // Cặp "Theo vị trí" lưu jobTitle THUẦN (không phân biệt nguồn HO/Siêu Thị, cùng lý do
  // cascadeMixedApprovalRuleJobTitle() ở trên) — dùng chung 1 hàm cho cả 2 danh mục chức danh.
  await cascadePositionPairs('jobTitle', oldValue, newValue);
  await cascadePermGroupJobTitleRename(oldValue, newValue, 'STORE');
  await withLockedAppDataValue('orgChartVersions', (list) => {
    const { renameJobTitleInAllVersions } = require('./orgChart');
    return renameJobTitleInAllVersions(list, oldValue, newValue, true);
  });
}

// Chức Danh của 1 Vị Trí Làm Việc TỰ THÊM (khác HO/Siêu Thị builtin, xem defaults.js positionTypes) —
// cascade users[].jobTitle CHỈ cho đúng posType === posTypeKey (so CHÍNH XÁC, không suy luận "khác
// STORE" như cascadeJobTitleRename() vì HO không còn là nhánh else duy nhất nữa). PHẠM VI GIAI ĐOẠN 1
// (đã xác nhận với người dùng): CHỈ cascade users[].jobTitle + cặp "Vị Trí Kiêm Nhiệm"/"Vị Trí Tham Gia
// Quy Trình" (cascadePositionPairs, vốn đã posType-agnostic) — KHÔNG cascade employeeProfiles/quy trình
// duyệt hỗn hợp Vận Hành/Cơ Cấu Tổ Chức (những tính năng đó hiện CHỈ nhận biết HO/STORE, ngoài phạm vi
// Giai Đoạn 1, xem VERSION.md đợt merge này).
async function cascadeCustomPosTypeJobTitleRename(posTypeKey, oldValue, newValue) {
  await withLockedAppDataValue('users', (list) => (list || []).map(u =>
    (u.jobTitle === oldValue && u.posType === posTypeKey) ? { ...u, jobTitle: newValue } : u
  ));
  await cascadePositionPairs('jobTitle', oldValue, newValue);
  await cascadePermGroupJobTitleRename(oldValue, newValue, 'HO');
}

// deptAbbrs/docCatAbbrs: 2 map {tên -> viết tắt} khoá theo ĐÚNG tên phòng ban/loại tài liệu (xem
// getDeptAbbr()/getDocCatAbbr() ở core.js) — đổi tên mà không dời KEY của map này sẽ làm viết tắt "rơi
// mất" (vẫn còn dữ liệu dưới tên CŨ, tra theo tên MỚI ra rỗng, generateDocCode()/generateMaDoc() tự lùi
// về suy luận mặc định thay vì giữ đúng viết tắt admin đã đặt tay).
async function renameAbbrMapKey(appDataKey, oldValue, newValue) {
  await withLockedAppDataValue(appDataKey, (map) => {
    if (!map || typeof map !== 'object' || !(oldValue in map)) return map;
    const next = { ...map };
    next[newValue] = next[oldValue];
    delete next[oldValue];
    return next;
  });
}

// depts (Phòng Ban, khối Văn Phòng/HO): dùng CHUNG hạ tầng cascade với stores — user.dept/mọi collection
// ở DEPT_FIELD_COLLECTIONS đều lưu chung 1 field cho CẢ tên phòng ban lẫn tên siêu thị (phân biệt bằng
// posType, xem chú thích cascadeStoreRename() ở trên) nên tái dùng NGUYÊN cascadeStoreRename(), chỉ thêm
// bước dời key deptAbbrs (Siêu Thị không có "viết tắt" riêng nên cascadeStoreRename() không cần bước này).
async function cascadeDeptRename(oldValue, newValue) {
  const result = await cascadeStoreRename(oldValue, newValue);
  await renameAbbrMapKey('deptAbbrs', oldValue, newValue);
  // deptCodeMap: LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults không
  // cascade"). Object {<tên bộ phận> -> <mã bộ phận>} do ensureDeptCode() tự quản lý (lib/employeeProfile.js,
  // routes/employeeProfile.js) — CÙNG KHUÔN deptAbbrs ngay trên (map khoá theo ĐÚNG tên phòng ban), nên
  // tái dùng NGUYÊN renameAbbrMapKey(). Trước đây đổi tên phòng ban để mã bộ phận "rơi mất" dưới key CŨ:
  // cột "Mã bộ phận" ở Excel Hồ Sơ Nhân Sự xuất ra RỖNG cho mọi nhân viên thuộc phòng ban vừa đổi tên
  // (buildExportWorkbook() tra deptCodeMap[idn.dept] theo tên MỚI, không khớp key cũ), và generateDeptCode()
  // tự sinh THÊM 1 mã mới cho tên mới lần truy vấn kế tiếp (ensureDeptCode() không thấy key MỚI nên coi
  // như phòng ban chưa từng có mã) — vừa mất mã cũ vừa phát sinh mã trùng nghĩa cho cùng 1 phòng ban.
  await renameAbbrMapKey('deptCodeMap', oldValue, newValue);
  // deptGroups[].depts[] (10/2026, "Khối/Ban") — tên Phòng Ban con lưu THEO CHUỖI bên trong từng nhóm,
  // phải cascade cùng lúc để không giữ tên đã lỗi thời (khác user.khoiBan vốn lưu theo `id` bất biến,
  // không cần cascade khi ĐỔI TÊN Khối/Ban — chỉ cascade khi đổi tên PHÒNG BAN như ở đây).
  await withLockedAppDataValue('deptGroups', (list) => (list || []).map(g => (
    (g.depts || []).includes(oldValue) ? { ...g, depts: swapIn(g.depts, oldValue, newValue) } : g
  )));
  // Nhóm làm thứ 7 (Công & Phép) lưu phòng ban theo tên.
  await withLockedAppDataValue('attendanceHoConfig', (saved) => { const cfg = require('./hoShifts').renameDept(saved, oldValue, newValue); return !cfg?.saturdayGroups ? cfg : { ...cfg, saturdayGroups: cfg.saturdayGroups.map(g => ((g.depts || []).includes(oldValue) ? { ...g, depts: swapIn(g.depts, oldValue, newValue) } : g)) }; });
  return result;
}

// cats (Phân Loại Tài Liệu): PHẠM VI HẸP hơn nhiều so với depts/stores — chỉ 1 collection (docs.cat,
// xem lib/createValidation.js MODULE_CONFIGS.docs) + 1 map viết tắt (docCatAbbrs) tham chiếu tới giá trị
// này, không lan ra users/*DeptWorkflows/orgChart như phòng ban/siêu thị.
async function cascadeCatRename(oldValue, newValue) {
  await renameFieldValueInCollection('docs', (item) => renameSimpleFields(item, ['cat'], oldValue, newValue));
  await renameAbbrMapKey('docCatAbbrs', oldValue, newValue);
}

// PHÁT HIỆN ở đợt rà soát chuyên sâu vòng 2 (cụm "Văn Bản Trình/Hợp Đồng/Giấy Phép/Thanh Toán/Tài
// Liệu"): "Loại Pháp Lý HĐ" (DB.contractTypes) trước đây KHÔNG có handler cascade nào — CATALOG_HANDLERS
// chưa từng khai key 'contractTypes' (chỉ khai contractTypeAbbrs riêng, xem updateContractTypeAbbr() ở
// public/js/module-admin.js, và danh sách contractTypes tự thêm/bớt qua "Biểu Mẫu" — saveCoreFieldOptionsList()
// ở core.js — ghi đè THẲNG cả mảng, không cascade gì). Đổi tên 1 Loại Pháp Lý qua đường ghi đè đó để lại
// contractTypeAbbrs mang KEY CŨ (viết tắt "mồ côi", không còn áp dụng cho tên mới -> generateContractCode()
// tự suy viết tắt khác) + mọi contracts.type của hợp đồng ĐÃ TẠO vẫn giữ tên CŨ (không còn khớp danh mục
// mới -> lọc/thống kê theo loại pháp lý bỏ sót các hồ sơ này). Cùng khuôn cascadeCatRename() ngay ở
// trên: đổi contracts.type của MỌI hợp đồng (gồm cả phụ lục — addendum kế thừa type của gốc lúc tạo,
// contracts.extraValidate — nên cùng field, cascade chung không cần phân biệt isAddendum) + dời key
// contractTypeAbbrs. Route rename có cascade thật (POST /api/admin/renameCatalogEntry) — xem thêm
// VALID_CATALOG_KEYS (routes/adminCatalog.js) + renameContractType()/renderContractTypeAbbrList()
// (public/js/module-admin.js, nút "✏️ Sửa" mới, mirror renameCat()) để UI thật sự gọi qua đường này thay
// vì ghi đè thẳng qua Biểu Mẫu khi đây là RENAME (thêm/bớt hẳn 1 lựa chọn mới vẫn qua Biểu Mẫu như cũ).
async function cascadeContractTypeRename(oldValue, newValue) {
  await renameFieldValueInCollection('contracts', (item) => renameSimpleFields(item, ['type'], oldValue, newValue));
  await renameAbbrMapKey('contractTypeAbbrs', oldValue, newValue);
  // contractTypeApprovalDeptWorkflows (11/2026, "làm giống Văn Bản Trình" theo yêu cầu người dùng — tách
  // quy trình Phê Duyệt HĐ/Phụ lục mới theo "Loại Pháp Lý"): {loại: {phòng ban: cfg}} — khoá CẤP 1 chính
  // là chuỗi contractTypes thô (khác submissionTypeDeptWorkflows dùng key ổn định riêng, không cần
  // cascade) — renameAbbrMapKey() đủ tổng quát để dời nguyên object {phòng ban: cfg} từ khoá cũ sang khoá
  // mới, không cần hàm riêng.
  await renameAbbrMapKey('contractTypeApprovalDeptWorkflows', oldValue, newValue);
}

// employmentTypes/workSchedules ("Hình Thức Làm Việc"/"Thời Gian Làm Việc" — Onboarding/Hồ Sơ Nhân Sự):
// LỖI ĐÃ VÁ (người dùng báo "nhập xong rồi lại bị mất" sau khi sửa danh mục) — 2 danh mục này trước đây
// CHỈ sửa được qua màn Biểu Mẫu (ô nhập tay danh sách lựa chọn, saveCoreFieldOptionsList() ở core.js) —
// màn đó GHI ĐÈ THẲNG cả mảng mỗi lần lưu (không có khái niệm "đổi tên 1 phần tử", kể cả gõ lại y hệt
// trừ 1 ký tự cũng coi là xoá cũ + thêm mới), và employeeProfiles.employmentType/workSchedule lưu
// NGUYÊN CHUỖI hiển thị (không phải key ổn định) — sửa/gõ lại danh sách ở Biểu Mẫu làm "mồ côi" NGAY mọi
// hồ sơ đang giữ giá trị cũ (dropdown hiện trống, lưu lại hồ sơ đó sau này sẽ xoá hẳn giá trị). Cùng
// khuôn cascadeContractTypeRename() ở trên: thêm hẳn 1 cặp "✏️ Sửa" có cascade thật ở màn Quản Lý Danh
// Mục (POST /api/admin/renameCatalogEntry) để đổi tên AN TOÀN — Onboarding/Hồ Sơ Nhân Sự đã đọc thẳng
// DB.employmentTypes/DB.workSchedules nên tự nhận danh sách mới, không cần sửa gì ở 2 màn đó. Cascade cả
// employeeProfiles (hồ sơ đã lưu) LẪN hrProcesses (hồ sơ Onboarding — ghi nhận employmentType/workSchedule
// ngay lúc tạo, xem lib/hrProcessOnboardingCreate.js, vẫn giữ nguyên chuỗi sau khi Onboarding hoàn tất).
async function cascadeEmploymentTypeRename(oldValue, newValue) {
  await renameFieldValueInCollection('employeeProfiles', (item) => renameSimpleFields(item, ['employmentType'], oldValue, newValue));
  await renameFieldValueInCollection('hrProcesses', (item) => renameSimpleFields(item, ['employmentType'], oldValue, newValue));
}
async function cascadeWorkScheduleRename(oldValue, newValue) {
  await renameFieldValueInCollection('employeeProfiles', (item) => renameSimpleFields(item, ['workSchedule'], oldValue, newValue));
  await renameFieldValueInCollection('hrProcesses', (item) => renameSimpleFields(item, ['workSchedule'], oldValue, newValue));
}

// Factory cho các danh mục CHUỖI PHẲNG đơn giản KHÔNG cần cascade — giá trị hiển thị (KHÔNG phải khoá
// định danh/FK bắt buộc khớp) có thể được tham chiếu bởi 1-2 collection khác (VD carRegs.assignedTaxiCompany,
// itPriceApprovals.priceZone) nhưng hồ sơ ĐÃ TẠO trước đó chỉ đơn giản giữ nguyên chuỗi cũ làm nhãn hiển
// thị (KHÔNG "gãy" tham chiếu gì — không có logic nào so khớp ngược lại danh mục để xác thực), cùng
// đánh đổi đã áp dụng từ trước cho "cats" cho tới đợt này (docs.cat CŨ cũng không tự cascade cho tới khi
// thêm hẳn cascadeCatRename() ở trên — nay cats đã lên hẳn cascade đầy đủ, còn 4 danh mục dưới đây vẫn
// giữ đánh đổi "không cascade" vì phạm vi tham chiếu hẹp/không có ý nghĩa bảo mật-phân quyền như dept).
function simpleArrayCatalogHandler(dbKey, label) {
  return {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue(dbKey, (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong ${label}`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong ${label}`);
        return arr.map((v) => (v === oldValue ? newValue : v));
      });
    },
    cascade: async () => {} // không cascade — xem chú thích simpleArrayCatalogHandler() ở trên
  };
}

const CATALOG_HANDLERS = {
  stores: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('stores', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Mục Siêu Thị`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Mục Siêu Thị`); spell.assertRenameFree(arr, oldValue, newValue);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeStoreRename
  },
  depts: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('depts', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Mục Phòng Ban`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Mục Phòng Ban`); spell.assertRenameFree(arr, oldValue, newValue);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeDeptRename
  },
  cats: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('cats', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Phân Loại Tài Liệu`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Phân Loại Tài Liệu`);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeCatRename
  },
  licenseTypes: simpleArrayCatalogHandler('licenseTypes', 'Các Loại Giấy Phép'),
  carTaxiCompanies: simpleArrayCatalogHandler('carTaxiCompanies', 'Danh Mục Hãng Taxi'),
  carEvaluationIssues: simpleArrayCatalogHandler('carEvaluationIssues', 'Danh Mục Lý Do Đánh Giá Chuyến Xe'),
  priceZones: simpleArrayCatalogHandler('priceZones', 'Danh Mục Vùng Giá Áp Dụng'),
  trainingCategories: simpleArrayCatalogHandler('trainingCategories', 'Danh Mục Loại Đào Tạo'),
  // itRenewalCategories ("Loại Dịch Vụ" — Hỗ Trợ IT > Gia Hạn Dịch Vụ CNTT, module-itsupport-renewal.js):
  // cùng khuôn licenseTypes/carTaxiCompanies/priceZones/trainingCategories ở trên (mảng chuỗi phẳng,
  // itServiceRenewals.category chỉ dùng làm NHÃN hiển thị/lọc, không có logic quyền/bảo mật nào so khớp
  // ngược lại danh mục) — 10/2026, thêm nút "✏️ Sửa" (trước đây chỉ Xoá, gõ sai tên phải xoá tạo lại,
  // MẤT liên kết với các bản ghi Gia Hạn CNTT đã gán loại dịch vụ đó).
  itRenewalCategories: simpleArrayCatalogHandler('itRenewalCategories', 'Danh Mục Loại Dịch Vụ Gia Hạn CNTT'),
  // 7 danh mục GỢI Ý (gõ tự do qua sdd widget, không ép khớp đúng 1 giá trị) ở Hồ Sơ Nhân Sự/Quản Lý
  // Danh Mục — TRƯỚC ĐÂY cố ý KHÔNG có "✏️ Sửa" (xem chú thích cũ GENERIC_SIMPLE_CATALOGS ở
  // module-admin.js: "không cần Sửa vì chỉ dùng làm gợi ý"), nhưng người dùng rà soát lại màn Quản Lý
  // Danh Mục thấy bất nhất với các danh mục khác đều có Sửa — bổ sung cùng khuôn simpleArrayCatalogHandler
  // (không cascade, đúng tinh thần gợi ý tự do ban đầu).
  jobGrades: simpleArrayCatalogHandler('jobGrades', 'Danh Mục Cấp Bậc'),
  resignationReasons: simpleArrayCatalogHandler('resignationReasons', 'Danh Mục Lý Do Nghỉ Việc'),
  disciplinaryTypes: simpleArrayCatalogHandler('disciplinaryTypes', 'Danh Mục Loại Kỷ Luật'),
  legalEntities: {
    ...simpleArrayCatalogHandler('legalEntities', 'Danh Mục Đơn Vị (Pháp Nhân)'),
    // Chữ đầu mã nhân viên khai theo tên công ty (lib/rehire.js) đi theo tên mới.
    cascade: async (oldValue, newValue) => {
      const { CODES_KEY } = require('./rehire');
      try {
        if ((await getAppDataValue(CODES_KEY))?.[oldValue]) await withLockedAppDataValue(CODES_KEY, (cur) => { const { [oldValue]: code, ...rest } = cur || {}; return code ? { ...rest, [newValue]: code } : rest; });
      } catch (err) { console.error('⛔ Đổi tên công ty: chưa chuyển được chữ đầu mã nhân viên —', err.message); return { warnings: ['Chữ đầu mã nhân viên của công ty này chưa chuyển sang tên mới. Vui lòng khai lại ở Mã Theo Công Ty.'] }; }
    }
  },
  specialLaborStatuses: simpleArrayCatalogHandler('specialLaborStatuses', 'Danh Mục Đối Tượng Lao Động Đặc Biệt'),
  currentWorkStatusDetails: simpleArrayCatalogHandler('currentWorkStatusDetails', 'Danh Mục Tình Trạng Làm Việc Hiện Tại'),
  nationalIdIssuePlaces: simpleArrayCatalogHandler('nationalIdIssuePlaces', 'Danh Mục Nơi Cấp CCCD/CMND'),
  // educationDegrees (10/2026, báo cáo rà soát mẫu Excel mới) — cùng khuôn 7 danh mục GỢI Ý ngay trên.
  educationDegrees: simpleArrayCatalogHandler('educationDegrees', 'Danh Mục Bằng Cấp'),
  // relationshipTypes/nationalities/contractAmendmentTypes/contractTerminationReasons (11/2026, rà soát
  // "trường có nút select nhưng đang để nhập tay") — cùng khuôn simpleArrayCatalogHandler, không cascade.
  relationshipTypes: simpleArrayCatalogHandler('relationshipTypes', 'Danh Mục Quan Hệ'),
  nationalities: simpleArrayCatalogHandler('nationalities', 'Danh Mục Quốc Tịch'),
  contractAmendmentTypes: simpleArrayCatalogHandler('contractAmendmentTypes', 'Danh Mục Loại Thay Đổi Hợp Đồng'),
  contractTerminationReasons: simpleArrayCatalogHandler('contractTerminationReasons', 'Danh Mục Lý Do Chấm Dứt Hợp Đồng'),
  // maritalStatuses (11/2026, "đưa luôn Tình trạng hôn nhân vào danh mục") — cùng khuôn ngay trên.
  maritalStatuses: simpleArrayCatalogHandler('maritalStatuses', 'Danh Mục Tình Trạng Hôn Nhân'),
  jobTitles: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('jobTitles', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Sách Chức Danh`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Sách Chức Danh`); spell.assertRenameFree(arr, oldValue, newValue);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeJobTitleRename
  },
  storeJobTitles: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('storeJobTitles', (list) => {
        const arr = Array.isArray(list) ? list : [];
        const idx = arr.findIndex(t => t?.label === oldValue);
        if (idx === -1) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Sách Chức Danh (Siêu Thị)`);
        if (arr.some((t, i) => i !== idx && t?.label === newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Sách Chức Danh (Siêu Thị)`); spell.assertRenameFree(arr, oldValue, newValue);
        return arr.map((t, i) => (i === idx ? { ...t, label: newValue } : t));
      });
    },
    cascade: cascadeStoreJobTitleRename
  },
  // contractTypes: mảng chuỗi phẳng — cùng khuôn cats/depts (dùng renameInCatalog kiểm trùng/tồn tại
  // trực tiếp, không qua simpleArrayCatalogHandler() vì CẦN cascade, khác 4 danh mục dùng factory đó).
  contractTypes: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('contractTypes', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Loại Pháp Lý HĐ`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Loại Pháp Lý HĐ`);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeContractTypeRename
  },
  // employmentTypes/workSchedules: mảng chuỗi phẳng — cùng khuôn contractTypes ở trên (CẦN cascade, khác
  // simpleArrayCatalogHandler() vì employeeProfiles/hrProcesses lưu nguyên chuỗi hiển thị).
  employmentTypes: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('employmentTypes', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Mục Hình Thức Làm Việc`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Mục Hình Thức Làm Việc`);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeEmploymentTypeRename
  },
  workSchedules: {
    async renameInCatalog(oldValue, newValue) {
      return withLockedAppDataValue('workSchedules', (list) => {
        const arr = Array.isArray(list) ? list : [];
        if (!arr.includes(oldValue)) throw new HttpError(404, `Không tìm thấy "${oldValue}" trong Danh Mục Thời Gian Làm Việc`);
        if (arr.includes(newValue)) throw new HttpError(400, `"${newValue}" đã có trong Danh Mục Thời Gian Làm Việc`);
        return swapIn(arr, oldValue, newValue);
      });
    },
    cascade: cascadeWorkScheduleRename
  }
};

// oldValue/newValue: chuỗi đã trim, khác rỗng, khác nhau (validate ở route trước khi gọi tới đây).
// onWarning(câu): phần dữ liệu chưa đổi được, cần quản trị xử lý thêm.
async function renameCatalogEntry(catalogKey, oldValue, newValue, onWarning = () => {}) {
  const handler = CATALOG_HANDLERS[catalogKey];
  if (!handler) throw new HttpError(400, `Danh mục không hợp lệ: ${catalogKey}`);
  const updatedCatalog = await handler.renameInCatalog(oldValue, newValue);
  ((await handler.cascade(oldValue, newValue))?.warnings || []).forEach(w => onWarning(w));
  return updatedCatalog;
}

// ----- Gộp hai cách viết của cùng một tên (v33.98, scripts/fix-duplicate-names.js) -----
const KEYED_MAPS = [...DEPT_WORKFLOW_MAP_KEYS, ...DEPT_KEYED_APPDATA_MAP_KEYS, 'deptAbbrs', 'deptCodeMap', 'rosterAutoConfig', 'rosterAutoDrafts'];
// Cấu hình khai riêng cho cả hai cách viết: giữ bản của tên đúng, bỏ bản kia. → tên các cấu hình đã bỏ.
async function dropShadowed(from, to) {
  const out = [], cut = (m) => { const { [from]: gone, ...rest } = m; return rest; }, both = (m) => !!m && typeof m === 'object' && from in m && to in m;
  for (const k of KEYED_MAPS) if (both(await getAppDataValue(k))) { await withLockedAppDataValue(k, (m) => (both(m) ? cut(m) : m)); out.push(k); }
  for (const k of NESTED_DEPT_WORKFLOW_MAP_KEYS) if (Object.values((await getAppDataValue(k)) || {}).some(both)) { await withLockedAppDataValue(k, (o) => Object.fromEntries(Object.entries(o || {}).map(([t, m]) => [t, both(m) ? cut(m) : m]))); out.push(k); }
  // Quy trình duyệt, KPI, ca: mỗi đơn vị chỉ nằm trong một dòng. Cả hai cách viết đều có dòng riêng thì giữ dòng của tên đúng, rút tên kia khỏi dòng của nó.
  for (const [k, label, fix] of sharedRules(from, to)) { const cur = await getAppDataValue(k); if (!cur || fix(cur) === cur) continue; await withLockedAppDataValue(k, fix); out.push(label); }
  // Kỳ văn phòng phẩm: số người của hai cách viết là của cùng một đơn vị nên cộng lại.
  await renameFieldValueInCollection('vppPeriods', (x) => { const h = both(x.deptHeadcounts), b = both(x.deptBudgetRates); return !h && !b ? x : { ...x, ...(h ? { deptHeadcounts: { ...cut(x.deptHeadcounts), [to]: (Number(x.deptHeadcounts[to]) || 0) + (Number(x.deptHeadcounts[from]) || 0) } } : {}), ...(b ? { deptBudgetRates: cut(x.deptBudgetRates) } : {}) }; });
  return out;
}
// → [[khoá AppData, tên hiện cho người chạy, hàm sửa]]; hàm sửa trả lại đúng đối tượng cũ nếu không có gì phải bỏ.
function sharedRules(from, to) {
  const list = (v) => (Array.isArray(v) ? v : []), yieldRows = (rows, clash = () => true) => { const mine = list(rows).filter(r => r?.depts?.includes(to)), hit = (r) => r?.depts?.includes(from) && !r.depts.includes(to) && mine.some(m => clash(m, r)); return list(rows).some(hit) ? rows.flatMap(r => { if (!hit(r)) return [r]; const depts = r.depts.filter(d => d !== from); return depts.length ? [{ ...r, depts }] : []; }) : rows; }; // dòng vốn không ghi phòng (cả khối, theo người) giữ nguyên
  const each = (...keys) => (c) => { let next = c; for (const k of keys) { const rows = yieldRows(c?.[k]); if (rows !== c?.[k]) next = { ...next, [k]: rows }; } return next; }, flow = each('deptRules', 'longRules'), during = (a, b) => (a.from || '') <= (b.to || '9999') && (b.from || '') <= (a.to || '9999');
  const care = (c) => { const ev = c?.evaluators, both = ev && from in ev && to in ev, dup = (p) => list(p?.stores).some(s => s.store === from && p.stores.some(t => t.store === to && during(s, t))), people = list(c?.people).some(dup); if (!both && !people) return c; const { [from]: gone, ...kept } = ev || {}; return { ...c, ...(both ? { evaluators: kept } : {}), ...(people ? { people: c.people.map(p => (dup(p) ? { ...p, stores: p.stores.filter(s => s.store !== from || !p.stores.some(t => t.store === to && during(s, t))) } : p)) } : {}) }; };
  const periods = (l) => { const next = list(l).map(p => { const f = p?.flow && flow(p.flow); return f && f !== p.flow ? { ...p, flow: f } : p; }); return next.some((p, i) => p !== l[i]) ? next : l; };
  return [[require('./attendanceFlow').CONFIG_KEY, 'Quy Trình Duyệt Công & Phép', flow], [require('./kpiFlow').CONFIG_KEY, 'người đánh giá KPI', flow], [require('./kpiPeriod').CONFIG_KEY, 'người đánh giá KPI của từng kỳ', periods], [require('./kpiSummary').CONFIG_KEY, 'người xác nhận bảng tổng hợp KPI', each('rules')], [require('./kpiStoreCare').CONFIG_KEY, 'siêu thị phụ trách, người đánh giá thay', care], [require('./hoShifts').CONFIG_KEY, 'gán ca văn phòng', (c) => { const rows = yieldRows(c?.assignments, during); return rows === c?.assignments ? c : { ...c, assignments: rows }; }]];
}
const dropName = (list, from, to) => { const has = spell.names(list).includes(to); return (list || []).flatMap(x => (spell.labelOf(x) !== from ? [x] : has ? [] : [typeof x === 'string' ? to : { ...x, ...(x.label !== undefined ? { label: to } : { name: to }) }])); };
// kind: 'dept' phòng ban, siêu thị, địa điểm | 'title' chức danh. → { warnings, dropped }
async function mergeName(kind, from, to) {
  const dept = kind === 'dept', keys = dept ? ['depts', 'stores'] : ['jobTitles', 'storeJobTitles'], dropped = dept ? await dropShadowed(from, to) : []; let warnings = [];
  if (dept) warnings = (await cascadeDeptRename(from, to))?.warnings || []; else { await cascadeJobTitleRename(from, to); await cascadeStoreJobTitleRename(from, to); }
  const types = (await getAppDataValue('positionTypes')) || [], field = dept ? 'locations' : 'jobTitles'; if (!dept) for (const t of types) if (!t.builtin && (t.jobTitles || []).includes(from)) await cascadeCustomPosTypeJobTitleRename(t.key, from, to);
  if (types.some(t => (t?.[field] || []).includes(from))) await withLockedAppDataValue('positionTypes', (l) => l.map(t => ((t?.[field] || []).includes(from) ? { ...t, [field]: dropName(t[field], from, to) } : t)));
  for (const k of keys) if (spell.names(await getAppDataValue(k)).includes(from)) await withLockedAppDataValue(k, (l) => dropName(l, from, to)); // danh mục sửa sau cùng: lỗi giữa chừng thì chạy lại vẫn thấy tên cũ
  return { warnings, dropped };
}

// submissionApprovalGroups/contractApprovalGroups/10 extraApprovalGroups_<module> ("Nhóm Phê Duyệt
// Trình/HĐ/Cuối Cùng" — xem defaults.js): mỗi nhóm lưu members[] = USERNAME THÔ (so khớp trực tiếp ở
// lib/recordViewScope.js: g.members.includes(user.username)), KHÔNG lưu theo id/key bất biến — PHÁT
// HIỆN NGHIÊM TRỌNG ở đợt re-audit lần 3: đổi tên/xoá vĩnh viễn 1 tài khoản (routes/data.js, lưu
// "users") trước đây KHÔNG cascade sang members[] của BẤT KỲ nhóm nào trong 12 danh sách này — 1 Tổng
// Giám Đốc đổi username (hoặc bị xoá vĩnh viễn) đang là thành viên DUY NHẤT của 1 nhóm blocking (VD
// "TGD", singleApprover:true) làm nhóm đó mất hẳn người duyệt hợp lệ (username cũ còn lại trong members
// là "ma"), mọi hồ sơ tới bước đó treo vĩnh viễn tới khi admin tự sửa lại members tay. Đổi tên: thay
// username cũ bằng mới TRONG members[] (giữ đúng vị trí/thứ tự nhóm). Xoá vĩnh viễn: gỡ username đó
// khỏi members[] (KHÔNG xoá cả nhóm — các thành viên khác của nhóm vẫn giữ nguyên).
const APPROVAL_GROUP_MEMBER_MAP_KEYS = [
  'submissionApprovalGroups', 'contractApprovalGroups',
  'extraApprovalGroups_DOC', 'extraApprovalGroups_CAR', 'extraApprovalGroups_OFFICE_BUY',
  'extraApprovalGroups_OFFICE_FIX', 'extraApprovalGroups_VPP', 'extraApprovalGroups_PAYMENT',
  'extraApprovalGroups_ITPRICE_RETAIL', 'extraApprovalGroups_ITPRICE_WHOLESALE',
  'extraApprovalGroups_OPERATION_ORDER_STORE', 'extraApprovalGroups_OPERATION_ORDER_HO'
];

function renameMemberInGroups(groups, oldUsername, newUsername) {
  if (!Array.isArray(groups)) return groups;
  let changed = false;
  const next = groups.map(g => {
    if (!g || !Array.isArray(g.members) || !g.members.includes(oldUsername)) return g;
    changed = true;
    return { ...g, members: g.members.map(m => (m === oldUsername ? newUsername : m)) };
  });
  return changed ? next : groups;
}

function removeMemberFromGroups(groups, deletedUsername) {
  if (!Array.isArray(groups)) return groups;
  let changed = false;
  const next = groups.map(g => {
    if (!g || !Array.isArray(g.members) || !g.members.includes(deletedUsername)) return g;
    changed = true;
    return { ...g, members: g.members.filter(m => m !== deletedUsername) };
  });
  return changed ? next : groups;
}

// renamed: [{oldValue, newValue}] (xem diffUserRenamesAndDeletions(), lib/employeeProfile.js).
// deletedUsernames: [username,...].
async function cascadeUsernameChangesToApprovalGroups(renamed, deletedUsernames) {
  for (const mapKey of APPROVAL_GROUP_MEMBER_MAP_KEYS) {
    await withLockedAppDataValue(mapKey, (groups) => {
      let current = groups;
      for (const { oldValue, newValue } of renamed || []) {
        current = renameMemberInGroups(current, oldValue, newValue);
      }
      for (const deletedUsername of deletedUsernames || []) {
        current = removeMemberFromGroups(current, deletedUsername);
      }
      return current;
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "Đổi tên/xoá username không cascade sang approvers PEOPLE/PERSON
// mode"): cascadeUsernameChangesToApprovalGroups() ở trên CHỈ phủ members[] của 12 "Nhóm Phê Duyệt" —
// hoàn toàn KHÔNG phủ 2 cơ chế chọn-người-duyệt-trực-tiếp khác, cùng bản chất dễ vỡ (tham chiếu username
// THÔ, không qua id bất biến) nhưng CHƯA TỪNG được cascade:
//   1) approvers[stepOrder] = [username,...] — "chọn tay" (PEOPLE mode, KHÔNG phải approverMode:'POSITION'
//      — xem resolveStepApproverUsernames(), lib/positionApprovers.js; chốt chặn thật canApproveStep(),
//      lib/workflowEngine.js) — nằm lồng BÊN TRONG mọi cfg của POSITION_PAIR_CONFIG_MAP_KEYS (17 map
//      *DeptWorkflows/*TierWorkflows), CÙNG VỊ TRÍ với approversByPosition (đã cascade đúng ở
//      cascadePositionPairs()/renamePositionPairsDeep() — chỉ nhánh approvers[] bị bỏ sót).
//   2) rule.username (mode 'PERSON') của operationOrderStoreMixedApprovalRules/
//      itPriceWholesaleStoreMixedApprovalRules (MIXED_APPROVAL_RULE_KEYS) — resolveOperationOrderStore-
//      MixedApprovalRuleUsernames() (lib/workflowEngine.js) đọc isActiveUsername(rule.username) so CHUỖI
//      THÔ với username hiện tại.
// Hậu quả giống nhau cả 2: đổi tên 1 tài khoản -> username CŨ còn lại trong approvers[]/rule.username
// không còn khớp AI (isActiveUsername()/canApproveStep() đều so theo username HIỆN TẠI) -> bước duyệt
// "chọn tay" đó mất hẳn approver hợp lệ, hồ sơ PENDING treo tới khi admin tự sửa lại tay — ẢNH HƯỞNG RỘNG:
// mọi module dùng PEOPLE/PERSON mode (Tài Liệu, Văn Bản Trình, Hợp Đồng, Đăng Ký Xe, Văn Phòng, VPP,
// Ngân Sách, Thanh Toán, Phòng Họp, Hỗ Trợ IT Bán Lẻ/Bán Buôn, Đặt Hàng Siêu Thị/HO). Xoá vĩnh viễn: với
// approvers[] (so khớp chuỗi thô, không tự lọc theo trạng thái tài khoản) phải GỠ username đó khỏi mảng —
// không gỡ thì username cũ "ma" vẫn nằm trong mảng, và NẾU username đó về sau bị cấp LẠI cho 1 tài khoản
// khác hoàn toàn (tái sử dụng), người mới sẽ tự động trở thành approver hợp lệ ngoài ý admin (lỗ hổng
// toàn vẹn phân quyền, không chỉ mất chức năng) — cùng rủi ro "tái sử dụng username" mà
// cascadeUsernameChangesToApprovalGroups() ở trên không gặp phải (đã đổi/gỡ members[] tương tự). Với
// rule.username (PERSON mode, isActiveUsername() đã tự lọc theo "còn tồn tại trong users[] + active !==
// false") — xoá vĩnh viễn tự nhiên làm isActiveUsername() trả về false (0 approver), KHÔNG cần gỡ tường
// minh để AN TOÀN, nhưng vẫn chủ động đặt về null cho SẠCH DỮ LIỆU (tránh admin nhìn thấy 1 username đã
// không còn tồn tại nằm "treo" trong cấu hình).
function renameApproversUsernamesMap(map, oldUsername, newUsername, deletedUsername) {
  let changed = false;
  const next = {};
  for (const [stepOrder, usernames] of Object.entries(map)) {
    if (!Array.isArray(usernames)) { next[stepOrder] = usernames; continue; }
    let arr = usernames;
    let arrChanged = false;
    if (oldUsername != null && arr.includes(oldUsername)) {
      arr = arr.map(u => (u === oldUsername ? newUsername : u));
      arrChanged = true;
    }
    if (deletedUsername != null && arr.includes(deletedUsername)) {
      arr = arr.filter(u => u !== deletedUsername);
      arrChanged = true;
    }
    if (arrChanged) changed = true;
    next[stepOrder] = arrChanged ? arr : usernames;
  }
  return changed ? next : map;
}

// Quét ĐỆ QUY, đổi/gỡ username trong MỌI map `approvers` tìm thấy ở bất kỳ độ sâu nào — mirror ĐÚNG
// renamePositionPairsDeep() (xem chú thích tại đó), chỉ khác tên field mục tiêu ('approvers' thay
// 'approversByPosition') và hình dạng value (mảng username phẳng thay mảng {jobTitle,dept}).
function renameApproversUsernamesDeep(node, oldUsername, newUsername, deletedUsername) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map(child => {
      const renamed = renameApproversUsernamesDeep(child, oldUsername, newUsername, deletedUsername);
      if (renamed !== child) changed = true;
      return renamed;
    });
    return changed ? next : node;
  }
  let changed = false;
  const next = {};
  for (const [key, val] of Object.entries(node)) {
    const renamed = (key === 'approvers' && val && typeof val === 'object' && !Array.isArray(val))
      ? renameApproversUsernamesMap(val, oldUsername, newUsername, deletedUsername)
      : renameApproversUsernamesDeep(val, oldUsername, newUsername, deletedUsername);
    if (renamed !== val) changed = true;
    next[key] = renamed;
  }
  return changed ? next : node;
}

function renameMixedApprovalRuleUsername(rule, oldUsername, newUsername, deletedUsername) {
  if (!rule || rule.mode !== 'PERSON') return rule;
  if (oldUsername != null && rule.username === oldUsername) return { ...rule, username: newUsername };
  if (deletedUsername != null && rule.username === deletedUsername) return { ...rule, username: null };
  return rule;
}

// renamed: [{oldValue, newValue}]. deletedUsernames: [username,...]. Gọi CẠNH
// cascadeUsernameChangesToApprovalGroups() ở routes/data.js (cùng điểm gọi, cùng dữ liệu renamed/
// deletedUsernames đã tính sẵn).
async function cascadeUsernameChangesToWorkflowApprovers(renamed, deletedUsernames) {
  for (const mapKey of POSITION_PAIR_CONFIG_MAP_KEYS) {
    await withLockedAppDataValue(mapKey, (map) => {
      let current = map;
      for (const { oldValue, newValue } of renamed || []) {
        current = renameApproversUsernamesDeep(current, oldValue, newValue, null);
      }
      for (const deletedUsername of deletedUsernames || []) {
        current = renameApproversUsernamesDeep(current, null, null, deletedUsername);
      }
      return current;
    });
  }
  for (const key of MIXED_APPROVAL_RULE_KEYS) {
    await withLockedAppDataValue(key, (list) => {
      if (!Array.isArray(list)) return list;
      let current = list;
      for (const { oldValue, newValue } of renamed || []) {
        current = current.map(r => renameMixedApprovalRuleUsername(r, oldValue, newValue, null));
      }
      for (const deletedUsername of deletedUsernames || []) {
        current = current.map(r => renameMixedApprovalRuleUsername(r, null, null, deletedUsername));
      }
      return current;
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "Cascade rename username không chạm snapshot approver đông cứng
// (effectiveApprovers/extraApprovalLayers)"): cascadeUsernameChangesToWorkflowApprovers() ở trên CHỈ
// cascade approvers[]/rule.username trong các MAP CẤU HÌNH (*DeptWorkflows/*TierWorkflows/
// MixedApprovalRules) — là nơi quyết định người duyệt cho hồ sơ SẼ TẠO SAU NÀY. Nhưng `submissions`/
// `contracts` (quy trình "Phê Duyệt") SNAPSHOT `effectiveApprovers` (cùng hình dạng `{stepOrder:
// [username,...]}` — xem buildEffectiveSubmissionWorkflowServer()/buildEffectiveContractApprovalWorkflow
// Server(), lib/createValidation.js) NGAY LÚC TẠO, đông cứng vào TỪNG BẢN GHI, không bao giờ tính lại —
// và 7 module khác (docs/carRegs/officeReqs/vppRegistrations/paymentRequests/itPriceApprovals/
// operationOrders, qua prepareExtraApprovalSelectionForCreate()) cũng snapshot tương tự vào
// `extraApprovalLayers[].approvers` (mảng `{layerKey, label, approvers: [username,...]}`). Đổi tên/xoá
// username không cascade tới các snapshot này khiến chính người được chỉ định duyệt (chỉ đổi tên đăng
// nhập, vẫn là cùng 1 người) không còn tự duyệt được hồ sơ ĐANG PENDING của luồng mình phụ trách — bước
// duyệt treo tới khi admin tự sửa tay, hoặc (xoá vĩnh viễn) không ai duyệt được nữa ngoài admin.
const RECORD_EFFECTIVE_APPROVERS_COLLECTIONS = ['submissions', 'contracts'];
const RECORD_EXTRA_APPROVAL_LAYERS_COLLECTIONS = ['docs', 'carRegs', 'officeReqs', 'vppRegistrations', 'paymentRequests', 'itPriceApprovals', 'operationOrders'];

// Đổi/gỡ username trong 1 mảng username PHẲNG — cùng logic renameApproversUsernamesMap() ở trên
// (field `approvers` của config map) nhưng áp cho `layer.approvers` (mảng phẳng, không lồng theo
// stepOrder).
function renameApproversUsernamesArray(arr, oldUsername, newUsername, deletedUsername) {
  if (!Array.isArray(arr)) return arr;
  let next = arr;
  if (oldUsername != null && next.includes(oldUsername)) {
    next = next.map(u => (u === oldUsername ? newUsername : u));
  }
  if (deletedUsername != null && next.includes(deletedUsername)) {
    next = next.filter(u => u !== deletedUsername);
  }
  return next;
}

function renameExtraApprovalLayersApprovers(layers, oldUsername, newUsername, deletedUsername) {
  if (!Array.isArray(layers)) return layers;
  let changed = false;
  const next = layers.map(layer => {
    if (!layer || !Array.isArray(layer.approvers)) return layer;
    const renamedApprovers = renameApproversUsernamesArray(layer.approvers, oldUsername, newUsername, deletedUsername);
    if (renamedApprovers === layer.approvers) return layer;
    changed = true;
    return { ...layer, approvers: renamedApprovers };
  });
  return changed ? next : layers;
}

async function cascadeUsernameChangesToRecordApproverSnapshots(renamed, deletedUsernames) {
  // Không có gì để cascade (lưu 'users' vì lý do khác — tạo mới, đổi password/PIN, sửa field khác...)
  // -> bỏ qua NGAY, không quét qua 9 collection (renameFieldValueInCollection() đọc TOÀN BỘ bảng, tốn
  // kém nếu gọi vô ích mỗi lần lưu users dù không có username nào đổi/xoá).
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  for (const collection of RECORD_EFFECTIVE_APPROVERS_COLLECTIONS) {
    await renameFieldValueInCollection(collection, (item) => {
      if (!item.effectiveApprovers || typeof item.effectiveApprovers !== 'object') return item;
      let approvers = item.effectiveApprovers;
      for (const { oldValue, newValue } of renamed || []) {
        approvers = renameApproversUsernamesMap(approvers, oldValue, newValue, null);
      }
      for (const deletedUsername of deletedUsernames || []) {
        approvers = renameApproversUsernamesMap(approvers, null, null, deletedUsername);
      }
      return approvers === item.effectiveApprovers ? item : { ...item, effectiveApprovers: approvers };
    });
  }
  for (const collection of RECORD_EXTRA_APPROVAL_LAYERS_COLLECTIONS) {
    await renameFieldValueInCollection(collection, (item) => {
      if (!Array.isArray(item.extraApprovalLayers)) return item;
      let layers = item.extraApprovalLayers;
      for (const { oldValue, newValue } of renamed || []) {
        layers = renameExtraApprovalLayersApprovers(layers, oldValue, newValue, null);
      }
      for (const deletedUsername of deletedUsernames || []) {
        layers = renameExtraApprovalLayersApprovers(layers, null, null, deletedUsername);
      }
      return layers === item.extraApprovalLayers ? item : { ...item, extraApprovalLayers: layers };
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 9, mức Cao — "Cascade username rename/xoá không phủ creator/uploader/
// assignedBy"): 3 cascade username ở trên (cascadeUsernameChangesToApprovalGroups/WorkflowApprovers/
// RecordApproverSnapshots) chỉ phủ field QUYẾT ĐỊNH NGƯỜI DUYỆT — hoàn toàn không chạm field "ai TẠO/
// TẢI LÊN hồ sơ" (creator/uploader/author/createdBy/uploaderUsername/referrerUsername tuỳ module — xem
// `creatorField` đã khai sẵn ở từng entry CREATE_MODULE_CONFIGS, lib/createValidation.js), là field
// QUYẾT ĐỊNH QUYỀN XEM ở rất nhiều hàm canView*() (lib/recordViewScope.js — canViewDoc()/
// canViewItSupportTicket()/canViewItPriceApproval()/canViewVppRegistration()/... so khớp
// `item.<creatorField> === user.username`). Hậu quả 2 chiều: (1) đổi username -> MẤT quyền xem hồ sơ
// CHÍNH MÌNH đã tạo (ảnh hưởng rộng nhất ở các module mặc định CREATOR_ONLY — Tài Liệu/Hỗ Trợ IT/Phê
// Duyệt Giá/VPP/Văn Bản Trình...); (2) xoá vĩnh viễn rồi CẤP LẠI đúng username đó cho 1 nhân viên khác
// -> nhân viên MỚI "thừa kế" nhầm quyền xem hồ sơ CREATOR_ONLY của người CŨ (so khớp chuỗi creator
// trùng). Dùng LẠI chính metadata `creatorField`/`dbKey` đã có sẵn (require trễ — createValidation.js
// KHÔNG require catalogRename.js nên không có vòng lặp) — KHÔNG hard-code lại danh sách field/collection
// tay, tự động khớp mọi module hiện có VÀ module mới thêm sau này miễn có khai `creatorField`. Đổi tên
// -> giữ đúng người (an toàn); xoá vĩnh viễn -> null hoá (gỡ "người tạo", không suy đoán ai thay thế),
// cùng khuôn cascadeUsernameChangesToProfiles() (lib/employeeProfile.js) đã làm cho employeeProfiles.
// username. "tasks" (Công Việc) KHÔNG nằm trong CREATE_MODULE_CONFIGS (tầng lưu trữ riêng, dbo.Tasks) —
// xử lý riêng ở cascadeUsernameChangesToTaskAssignedBy() (lib/taskStore.js), gọi cùng chỗ ở routes/data.js.
async function cascadeUsernameChangesToRecordCreatorFields(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  const { CREATE_MODULE_CONFIGS } = require('./createValidation');
  const fieldByCollection = new Map();
  for (const config of Object.values(CREATE_MODULE_CONFIGS)) {
    if (config?.dbKey && config.creatorField && !fieldByCollection.has(config.dbKey)) {
      fieldByCollection.set(config.dbKey, config.creatorField);
    }
  }
  for (const [collection, field] of fieldByCollection) {
    await renameFieldValueInCollection(collection, (item) => {
      const current = item[field];
      if (current == null) return item;
      let next = current;
      for (const { oldValue, newValue } of renamed || []) {
        if (current === oldValue) { next = newValue; break; }
      }
      if (next === current) {
        for (const deletedUsername of deletedUsernames || []) {
          if (current === deletedUsername) { next = null; break; }
        }
      }
      return next === current ? item : { ...item, [field]: next };
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "deptViewScopeConfig.extraViewers không cascade username"):
// `deptViewScopeConfig[moduleKey].extraViewers` (whitelist username DÙNG CHUNG TOÀN CÔNG TY, "3. Chọn
// người xem" — xem extraViewScopeAllows(), lib/recordViewScope.js) so khớp RAW username
// (`cfg.extraViewers.includes(user.username)`) cho 16+ module (DEPT_VIEW_SCOPE_MODULES, cùng file) —
// hoàn toàn chưa từng được cascade khi đổi tên/xoá tài khoản, cùng lớp lỗi với members[] của Nhóm Phê
// Duyệt (cascadeUsernameChangesToApprovalGroups() ở trên) nhưng bị sót vì extraViewers nằm trong 1 map
// CẤU HÌNH ADMIN (deptViewScopeConfig), không phải hồ sơ nghiệp vụ. Hậu quả 2 chiều: (1) đổi tên đăng
// nhập -> mất quyền "xem xuyên phòng ban" đã được admin cấp (user vẫn là chính người đó, chỉ đổi tên
// đăng nhập); (2) xoá vĩnh viễn rồi cấp LẠI đúng username đó cho 1 nhân viên khác -> nhân viên MỚI
// "thừa kế" nhầm quyền xem xuyên phòng ban của người CŨ. Dùng lại renameApproversUsernamesArray() đã có
// sẵn ở trên (cùng khuôn: đổi tên giữ nguyên vị trí trong mảng, xoá vĩnh viễn thì gỡ hẳn khỏi mảng —
// mảng whitelist KHÔNG có khái niệm "để trống/null" như field 1-giá-trị). deptViewScopeConfig LUÔN tồn
// tại sẵn trong AppData (seed mặc định ở defaults.js, seedDefaults.js tự tạo nếu CSDL hoàn toàn mới)
// nên gọi withLockedAppDataValue() thẳng, không cần guard "key chưa tồn tại" như vài cascade khác.
async function cascadeUsernameChangesToDeptViewScopeExtraViewers(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  await withLockedAppDataValue('deptViewScopeConfig', (map) => {
    if (!map || typeof map !== 'object') return map;
    let changed = false;
    const next = {};
    for (const [moduleKey, raw] of Object.entries(map)) {
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.extraViewers)) { next[moduleKey] = raw; continue; }
      let extraViewers = raw.extraViewers;
      for (const { oldValue, newValue } of renamed || []) {
        extraViewers = renameApproversUsernamesArray(extraViewers, oldValue, newValue, null);
      }
      for (const deletedUsername of deletedUsernames || []) {
        extraViewers = renameApproversUsernamesArray(extraViewers, null, null, deletedUsername);
      }
      if (extraViewers === raw.extraViewers) { next[moduleKey] = raw; continue; }
      changed = true;
      next[moduleKey] = { ...raw, extraViewers };
    }
    return changed ? next : map;
  });
}

// LỖI ĐÃ VÁ (re-audit lần 9, mức TB — "Cascade rename thiếu carRegs.assignedDriverUsername +
// officeReqs.techAssignedTo(Name)"): 2 field username "chỉ định 1 người cụ thể" sau — `carRegs.
// assignedDriverUsername` (tài xế được phân công, gán lúc duyệt — xem canConfirmCarDriverAssignment()/
// canEndCarTrip(), lib/recordActions.js:8275,8330-8334) và `officeReqs.techAssignedTo` (người kỹ thuật
// độc lập xác nhận, chốt NGAY LÚC TẠO/SỬA hồ sơ SUA_CHUA — xem lib/workflowEngine.js:462,
// `approvers[2] = [item.techAssignedTo]`) — chưa từng được cascade khi đổi tên/xoá username, dù CÙNG
// bản chất "so khớp username thô" như creator/approver đã vá ở các cascade khác trong file này. Hậu
// quả: (1) đổi tên đăng nhập -> tài xế/kỹ thuật viên đó tự MẤT quyền xác nhận hồ sơ của chính mình
// (canConfirmCarDriverAssignment()/canEndCarTrip() so `user.username === carReg.assignedDriverUsername`;
// bước duyệt "Kỹ Thuật Xác Nhận" mất hẳn approver hợp lệ, chỉ admin còn duyệt được); (2) xoá vĩnh viễn
// rồi cấp LẠI đúng username cho người khác -> người MỚI thừa kế nhầm quyền xác nhận hồ sơ CŨ. CHỈ
// cascade field USERNAME (assignedDriverUsername/techAssignedTo) — KHÔNG đụng field tên hiển thị song
// hành (`carRegs.assignedDriver`/`officeReqs.techAssignedToName`, chỉ lưu TÊN người, không phải
// username, không cần đồng bộ theo đổi username) — cùng nguyên tắc `creatorField` (không đụng
// `creatorNameField`) ở cascadeUsernameChangesToRecordCreatorFields() phía trên. Xoá vĩnh viễn -> null
// hoá (gỡ "người được phân công", không suy đoán ai thay thế), cùng khuôn mọi cascade field 1-giá-trị
// khác trong file này.
// LỖI ĐÃ VÁ (re-audit lần 10, mức Cao — "Cascade username rename không phủ itPriceApprovals.
// emergencyRejectRequestedBy + itSupportTickets.escalatedBy/approvalApprover"): 5 field "chỉ định 1
// người cụ thể" sau của 2 module Hỗ Trợ IT/Phê Duyệt Giá cũng chưa từng được cascade, dù cùng bản chất
// so khớp username thô như carRegs/officeReqs ngay trên — ghi `item.<field> = user.username` ad-hoc
// ngoài creatorField/approver-map nên bị sót qua các cascade khác:
// - `itPriceApprovals.emergencyRejectRequestedBy` — so khớp ở assertNotSelfDecidingItPriceEmergencyReject()
//   (lib/recordActions.js, dòng ~6358) để chặn CHÍNH người gửi yêu cầu "Từ Chối Khẩn Cấp" tự quyết định
//   yêu cầu của mình. Đổi tên đăng nhập người gửi -> field cũ KHÔNG khớp username mới -> chặn tự quyết
//   định mất tác dụng (người đó tự duyệt/từ chối được yêu cầu khẩn cấp của chính mình nếu có quyền
//   itPriceEmergencyRejectApprove).
// - `itSupportTickets.escalatedBy` — so khớp ở approveItTicketEscalation()/denyItTicketEscalation()
//   (lib/recordActions.js, dòng ~6593) — tồn tại ĐÚNG để chặn admin escalate ticket cho người khác rồi
//   tự dùng quyền admin bypass tự duyệt luôn escalation đó. Cùng hậu quả khi đổi tên.
// - `itSupportTickets.approvalApprover` — field quyết định AI được approve/deny escalation (dòng
//   ~6598,6609) — đổi tên đăng nhập approver -> field cũ không khớp -> approver hợp lệ MẤT quyền
//   quyết định escalation đang chờ, không ai khác (ngoài admin) xử lý được.
// - `itPriceApprovals.applyClaimedBy`/`appliedBy` — "ai đã nhận xử lý"/"ai đã áp giá" (dòng
//   ~6202-6252) — mức thấp hơn (lock xử lý, không phải self-approval), nhưng cùng bản chất field
//   username ad-hoc nên vá cùng đợt cho nhất quán.
// Hậu quả 2 chiều giống mọi cascade field 1-giá-trị khác trong file: (1) đổi tên -> mất quyền/chặn dựa
// trên field đó; (2) xoá vĩnh viễn rồi cấp lại username cho người khác -> người MỚI thừa kế nhầm quyền/
// trở thành "chặn tự quyết định" sai đối tượng. Không có field tên hiển thị song hành nào cần giữ
// nguyên riêng cho 5 field này (không như assignedDriver/techAssignedToName) — các field *Name tương
// ứng (emergencyRejectRequestedByName/escalatedByName/approvalApproverName/applyClaimedByName/
// appliedByName) chỉ là TÊN hiển thị, không phải username, không nằm trong mảng dưới nên không bị đụng.
const SINGLE_USERNAME_ASSIGNMENT_FIELDS = [
  { collection: 'carRegs', field: 'assignedDriverUsername' },
  { collection: 'officeReqs', field: 'techAssignedTo' },
  { collection: 'itPriceApprovals', field: 'emergencyRejectRequestedBy' },
  { collection: 'itPriceApprovals', field: 'applyClaimedBy' },
  { collection: 'itPriceApprovals', field: 'appliedBy' },
  { collection: 'itSupportTickets', field: 'escalatedBy' },
  { collection: 'itSupportTickets', field: 'approvalApprover' },
  // LỖI ĐÃ VÁ (re-audit lần 10, mục 9/14, mức TB — "trainingClasses.instructorUsername không cascade
  // username rename/xoá"): username THÔ gán giảng viên (resolveTrainingInstructorUsername(),
  // lib/createValidation.js/lib/recordActions.js) là điều kiện DUY NHẤT cấp quyền quản lý lớp học qua
  // trainingInstruct (canManageTrainingClass(), lib/recordActions.js — so trực tiếp
  // cls.instructorUsername === user.username) — chưa từng được cascade khi đổi tên/xoá username, cùng
  // lớp lỗi với carRegs.assignedDriverUsername/officeReqs.techAssignedTo đã vá.
  { collection: 'trainingClasses', field: 'instructorUsername' },
  // LỖI ĐÃ VÁ (re-audit lần 10, mục 10/14, mức TB/Thấp — "careerPathConfirmations.username/.confirmedBy
  // không cascade username"): `username` (nhân viên ĐƯỢC xác nhận hoàn thành cấp bậc) là điều kiện DUY
  // NHẤT cấp quyền tự xem mốc xác nhận của chính mình (canViewCareerPathConfirmation(),
  // lib/recordViewScope.js — so trực tiếp `item.username === user.username`) VÀ điều kiện duy nhất xác
  // định "đã xác nhận cấp này cho người này chưa" (confirmCareerPathForEmployee()/
  // assertCanRevokeCareerPathConfirmation(), lib/recordActions.js — so `c.username === targetUsername`)
  // — chưa từng được cascade. Đổi tên đăng nhập -> MẤT NGAY quyền tự xem lịch sử thăng tiến của chính
  // mình; xoá vĩnh viễn rồi cấp lại username cho nhân viên MỚI -> nhân viên đó THỪA KẾ mốc xác nhận của
  // người CŨ + bị chặn SAI khi "Xác nhận" lại từ đầu (hệ thống coi nhầm là "đã xác nhận rồi"). `confirmedBy`
  // (người HR/quản lý đã xác nhận) chỉ phục vụ hiển thị/kiểm toán (KHÔNG gate quyền gì), cascade cho
  // nhất quán dữ liệu lịch sử.
  { collection: 'careerPathConfirmations', field: 'username' },
  { collection: 'careerPathConfirmations', field: 'confirmedBy' }
];
async function cascadeUsernameChangesToCarDriverAndOfficeReqTech(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  // Người tham gia lịch họp, lịch xe (v33.31): làm trước khi đổi lái xe để không bị hiểu là đổi lái xe rồi gửi email cho cả chuyến.
  const { renameUser } = require('./eventInvite'), pairs = [...(renamed || []).map(r => [r.oldValue, r.newValue]), ...(deletedUsernames || []).map(u => [u, null])];
  for (const collection of ['meetings', 'carRegs']) await renameFieldValueInCollection(collection, (item) => pairs.reduce((it, [a, b]) => renameUser(it, a, b), item));
  for (const { collection, field } of SINGLE_USERNAME_ASSIGNMENT_FIELDS) {
    await renameFieldValueInCollection(collection, (item) => {
      const current = item[field];
      if (current == null) return item;
      let next = current;
      for (const { oldValue, newValue } of renamed || []) {
        if (current === oldValue) { next = newValue; break; }
      }
      if (next === current) {
        for (const deletedUsername of deletedUsernames || []) {
          if (current === deletedUsername) { next = null; break; }
        }
      }
      return next === current ? item : { ...item, [field]: next };
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 9, mức Thấp — "submissions[].opinionRequestees không cascade username"):
// `submissions[].opinionRequestees` (mảng username admin gán tay, mời "Xin Ý Kiến" — lớp KHÔNG chặn
// quy trình, blocking:false, xem canViewSubmissionWithoutForward()/canViewSubmission(),
// lib/recordViewScope.js — so khớp RAW `sub.opinionRequestees.includes(user.username)`) hoàn toàn chưa
// được cascade khi đổi tên/xoá username, cùng lớp lỗi với effectiveApprovers/extraApprovalLayers (đã vá
// ở cascadeUsernameChangesToRecordApproverSnapshots() trên) nhưng bị sót vì opinionRequestees KHÔNG
// nằm trong RECORD_EFFECTIVE_APPROVERS_COLLECTIONS/RECORD_EXTRA_APPROVAL_LAYERS_COLLECTIONS (không
// phải field "quyết định ai duyệt", chỉ là kênh xem tham khảo song song, nhưng vẫn so khớp username thô
// giống y hệt). Hậu quả 2 chiều: (1) đổi tên đăng nhập -> mất quyền xem/cho ý kiến hồ sơ ĐANG PENDING đã
// được mời (vẫn là cùng 1 người, chỉ đổi username); (2) xoá vĩnh viễn rồi cấp LẠI đúng username cho 1
// nhân viên khác -> nhân viên MỚI thừa kế nhầm quyền xem hồ sơ đó. Dùng lại renameApproversUsernamesArray()
// đã có sẵn (cùng khuôn mảng whitelist phẳng như deptViewScopeConfig.extraViewers ở trên).
async function cascadeUsernameChangesToSubmissionOpinionRequestees(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  await renameFieldValueInCollection('submissions', (item) => {
    if (!Array.isArray(item.opinionRequestees)) return item;
    let requestees = item.opinionRequestees;
    for (const { oldValue, newValue } of renamed || []) {
      requestees = renameApproversUsernamesArray(requestees, oldValue, newValue, null);
    }
    for (const deletedUsername of deletedUsernames || []) {
      requestees = renameApproversUsernamesArray(requestees, null, null, deletedUsername);
    }
    return requestees === item.opinionRequestees ? item : { ...item, opinionRequestees: requestees };
  });
}

// LỖI ĐÃ VÁ (re-audit lần 10, mức Cao — "uniformTransfers.requestedBy không cascade username rename/
// xoá"): uniformTransfers (điều chuyển kho Đồng Phục giữa 2 siêu thị) được tạo qua route RIÊNG
// (POST /api/records/uniformTransfers/create, routes/records.js -> buildUniformTransfer(),
// lib/recordActions.js) — KHÔNG nằm trong CREATE_MODULE_CONFIGS nên
// cascadeUsernameChangesToRecordCreatorFields() ở trên (suy diễn field từ creatorField khai trong
// CREATE_MODULE_CONFIGS) không phủ tới field `requestedBy` (ai xin điều chuyển). Hậu quả: field này là
// đúng điều kiện duy nhất assertNotSelfDecidingUniformTransfer() (lib/recordActions.js) dùng để chặn
// tự duyệt yêu cầu của chính mình (`transfer.requestedBy === user?.username`) — đổi tên đăng nhập
// người yêu cầu khiến field cũ KHÔNG khớp username mới nữa, chặn tự duyệt mất tác dụng (người đó giờ tự
// duyệt được yêu cầu của chính mình nếu có quyền uniformApprove/uniformManage); xoá vĩnh viễn rồi cấp
// lại username cho nhân viên khác -> nhân viên MỚI bị hiểu nhầm là "chính người xin chuyển" (dù chỉ ảnh
// hưởng theo hướng CHẶN thêm, không mở quyền). Đổi tên giữ nguyên; xoá vĩnh viễn null hoá (gỡ "người xin
// điều chuyển", không suy đoán ai thay thế) — cùng khuôn 1-giá-trị như
// cascadeUsernameChangesToCarDriverAndOfficeReqTech() ở trên.
async function cascadeUsernameChangesToUniformTransferRequestedBy(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  await renameFieldValueInCollection('uniformTransfers', (item) => {
    const current = item.requestedBy;
    if (current == null) return item;
    let next = current;
    for (const { oldValue, newValue } of renamed || []) {
      if (current === oldValue) { next = newValue; break; }
    }
    if (next === current) {
      for (const deletedUsername of deletedUsernames || []) {
        if (current === deletedUsername) { next = null; break; }
      }
    }
    return next === current ? item : { ...item, requestedBy: next };
  });
}

// LỖI ĐÃ VÁ (re-audit lần 10, mức Cao — "forwardThreads[].forwardedBy/forwardedTo không cascade
// username (submissions+contracts)"): mỗi node "Chuyển Tiếp Xin Ý Kiến" (tạo qua POST /api/workflow/
// :module/:id/forward|/forward-reply, routes/workflow.js) lưu username THÔ vào forwardedBy/forwardedTo,
// dùng NGUYÊN làm điều kiện duy nhất cấp quyền XEM cả hồ sơ (isForwardThreadParticipant()/
// sanitizeForwardThreadsForUser(), lib/recordViewScope.js) + quyền TẢI FILE đính kèm
// (lib/fileAuthz.js, allowedByForward) + quyền trả lời/xin gia hạn tiếp (routes/workflow.js, so trực
// tiếp freshUser.username với forwardedTo/forwardedBy) — chưa từng được cascade khi đổi tên/xoá
// username, cùng lớp lỗi với opinionRequestees/extraViewers/effectiveApprovers nhưng bị sót vì
// forwardThreads không nằm trong RECORD_EFFECTIVE_APPROVERS_COLLECTIONS/
// RECORD_EXTRA_APPROVAL_LAYERS_COLLECTIONS (không phải field "ai duyệt", mà là field "ai được chuyển
// tiếp xin ý kiến"). Hậu quả: (1) đổi tên đăng nhập người ĐÃ được chuyển tiếp trên hồ sơ PENDING -> MẤT
// NGAY quyền xem/tải file/trả lời (dù vẫn là chính người đó); (2) xoá vĩnh viễn rồi cấp lại username cho
// nhân viên MỚI -> nhân viên đó THỪA KẾ quyền xem hồ sơ/tải file của luồng chuyển tiếp CŨ (bỏ qua hẳn
// rule xem theo dept/creator/approver thông thường) — nghiêm trọng hơn field 1-giá-trị khác vì liên
// quan trực tiếp quyền XEM dữ liệu nhạy cảm. Đổi tên -> giữ nguyên NODE, chỉ đổi 2 field username (id
// node là UUID độc lập — crypto.randomUUID(), routes/workflow.js — parentNodeId tham chiếu THEO id này,
// KHÔNG theo username, nên null hoá forwardedBy/forwardedTo khi xoá vĩnh viễn KHÔNG làm đứt gãy chuỗi
// tham chiếu cha-con, không cần gỡ hẳn node). Xoá vĩnh viễn -> null hoá CẢ 2 field độc lập (gỡ "người
// chuyển tiếp"/"người được chuyển tiếp", không suy đoán ai thay thế) — node vẫn còn để KHÔNG phá vỡ
// parentNodeId của các node con kế tiếp trong cùng luồng.
async function cascadeUsernameChangesToForwardThreads(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  for (const collection of RECORD_EFFECTIVE_APPROVERS_COLLECTIONS) {
    await renameFieldValueInCollection(collection, (item) => {
      if (!Array.isArray(item.forwardThreads) || !item.forwardThreads.length) return item;
      let changed = false;
      const nextThreads = item.forwardThreads.map((node) => {
        if (!node) return node;
        let nextForwardedBy = node.forwardedBy;
        let nextForwardedTo = node.forwardedTo;
        for (const { oldValue, newValue } of renamed || []) {
          if (nextForwardedBy === oldValue) nextForwardedBy = newValue;
          if (nextForwardedTo === oldValue) nextForwardedTo = newValue;
        }
        for (const deletedUsername of deletedUsernames || []) {
          if (nextForwardedBy === deletedUsername) nextForwardedBy = null;
          if (nextForwardedTo === deletedUsername) nextForwardedTo = null;
        }
        if (nextForwardedBy === node.forwardedBy && nextForwardedTo === node.forwardedTo) return node;
        changed = true;
        return { ...node, forwardedBy: nextForwardedBy, forwardedTo: nextForwardedTo };
      });
      return changed ? { ...item, forwardThreads: nextThreads } : item;
    });
  }
}

// LỖI ĐÃ VÁ (re-audit lần 10, mục 11/14, mức TB — "operationStoreOpenings/operationRepairs
// estimateItems[].assignedToUsernames không cascade"): mỗi "danh mục lớn" (estimateItems[], parentId
// rỗng) của hồ sơ Mở Mới/Sửa Chữa (Vận Hành > Siêu Thị) có thể gán 1 mảng `assignedToUsernames`
// ("Người Phụ Trách danh mục lớn") — mảng này là điều kiện DUY NHẤT cấp quyền XEM cả hồ sơ cho người
// KHÔNG có quyền quản lý/cùng phòng ban nào khác (hasOwnEstimateCategoryInSource(),
// lib/recordViewScope.js) VÀ quyền TẢI FILE đính kèm của đúng danh mục đó (lib/fileAuthz.js) — chưa
// từng được cascade khi đổi tên/xoá username, cùng lớp lỗi với forwardThreads/opinionRequestees. Hậu
// quả: (1) đổi tên đăng nhập người phụ trách -> MẤT NGAY quyền xem hồ sơ/tải file của đúng danh mục
// mình phụ trách; (2) xoá vĩnh viễn rồi cấp lại username cho nhân viên MỚI -> nhân viên đó THỪA KẾ
// quyền xem/tải file của người CŨ. `assignedToNames` (mảng TÊN hiển thị song hành, CÙNG chỉ số với
// assignedToUsernames) giữ nguyên khi đổi tên đăng nhập (tên thật của người đó không đổi) — chỉ bị gỡ
// (splice cùng chỉ số) khi username bị xoá vĩnh viễn, vì khi đó không còn phần tử nào trong
// assignedToUsernames để tên đó song hành (khác field 1-giá-trị khác: đây là 2 MẢNG song song, không
// có khái niệm "null hoá 1 chỗ" — phải gỡ hẳn khỏi cả 2 mảng ở cùng vị trí).
const OPERATION_ESTIMATE_ASSIGNEE_COLLECTIONS = ['operationStoreOpenings', 'operationRepairs'];
async function cascadeUsernameChangesToOperationEstimateAssignees(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  for (const collection of OPERATION_ESTIMATE_ASSIGNEE_COLLECTIONS) {
    await renameFieldValueInCollection(collection, (item) => {
      if (!Array.isArray(item.estimateItems) || !item.estimateItems.length) return item;
      let changed = false;
      const nextEstimateItems = item.estimateItems.map((it) => {
        if (!it || !Array.isArray(it.assignedToUsernames) || !it.assignedToUsernames.length) return it;
        let itemChanged = false;
        const nextUsernames = [];
        const nextNames = [];
        it.assignedToUsernames.forEach((username, idx) => {
          let next = username;
          for (const { oldValue, newValue } of renamed || []) {
            if (username === oldValue) { next = newValue; break; }
          }
          if (next === username && (deletedUsernames || []).includes(username)) {
            itemChanged = true;
            return; // xoá vĩnh viễn -> gỡ hẳn khỏi cả 2 mảng song song (không có chỗ "null hoá")
          }
          if (next !== username) itemChanged = true;
          nextUsernames.push(next);
          nextNames.push((it.assignedToNames || [])[idx] ?? null);
        });
        if (!itemChanged) return it;
        changed = true;
        return { ...it, assignedToUsernames: nextUsernames, assignedToNames: nextNames };
      });
      return changed ? { ...item, estimateItems: nextEstimateItems } : item;
    });
  }
}

// LỖI ĐÃ VÁ (11/2026, người dùng phát hiện khi xem demo tính năng "📊 Báo Cáo Đối Chiếu" — "việc mỗi
// siêu thị tự thêm này thì sau này admin control của gì, muốn gỡ họ ra của gì nhỉ?"): 2 danh sách "tự
// thêm thêm" (Tầng 4 người nhận email Kiểm Soát Hàng Hóa) sau đây CHƯA TỪNG được cascade khi đổi tên/
// xoá tài khoản, cùng lớp lỗi với deptViewScopeConfig.extraViewers đã vá ở
// cascadeUsernameChangesToDeptViewScopeExtraViewers() ngay trên — đổi tên đăng nhập -> người đó mất
// luôn khỏi danh sách (email gửi tới username CŨ không còn tồn tại); xoá vĩnh viễn rồi cấp lại đúng
// username cho nhân viên MỚI -> nhân viên đó thừa kế nhầm việc nhận email của siêu thị đó:
// - shelfReconExtraRecipients (map {dept: [username,...]}, AppData key riêng — routes/shelfStock.js
//   GET/PUT /recon-recipients, jobs/shelfStockReconDigestAlert.js).
// - shelfStockThresholds[].extraRecipientUsernames (mảng phẳng trên TỪNG dòng ngưỡng tồn, collection
//   record thường qua renameFieldValueInCollection() — KHÔNG có mảng tên hiển thị song hành cần giữ
//   riêng, tên hiển thị tra client-side qua DB.users lúc render, xem module-vanhanh.js).
// Đây CHỈ là 1 trong 2 lớp bảo vệ theo phương án đã xác nhận với người dùng — lớp còn lại là màn admin
// "👥 Người Nhận Tự Thêm" (routes/shelfStock.js GET /recon-recipients-overview) cho chủ động gỡ SỚM cả
// trường hợp tài khoản bị KHOÁ (không xoá) hoặc CHUYỂN SANG SIÊU THỊ KHÁC — 2 trường hợp không phải
// "đổi tên/xoá" nên nằm NGOÀI phạm vi cascade tự động ở đây, được PHÁT HIỆN SỐNG (live, đọc trạng thái
// DB.users hiện tại) ở route overview đó thay vì cố cascade tự động (tài khoản khoá có thể mở lại,
// chuyển siêu thị là nghiệp vụ bình thường — không phải tín hiệu "xoá vĩnh viễn" nên không tự gỡ ngầm).
async function cascadeUsernameChangesToShelfReconExtraRecipients(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  await withLockedAppDataValue('shelfReconExtraRecipients', (map) => {
    if (!map || typeof map !== 'object') return map;
    let changed = false;
    const next = {};
    for (const [dept, raw] of Object.entries(map)) {
      if (!Array.isArray(raw)) { next[dept] = raw; continue; }
      let usernames = raw;
      for (const { oldValue, newValue } of renamed || []) {
        usernames = renameApproversUsernamesArray(usernames, oldValue, newValue, null);
      }
      for (const deletedUsername of deletedUsernames || []) {
        usernames = renameApproversUsernamesArray(usernames, null, null, deletedUsername);
      }
      if (usernames === raw) { next[dept] = raw; continue; }
      changed = true;
      next[dept] = usernames;
    }
    return changed ? next : map;
  });
}
async function cascadeUsernameChangesToShelfThresholdExtraRecipients(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return;
  await renameFieldValueInCollection('shelfStockThresholds', (item) => {
    if (!Array.isArray(item.extraRecipientUsernames) || !item.extraRecipientUsernames.length) return item;
    let usernames = item.extraRecipientUsernames;
    for (const { oldValue, newValue } of renamed || []) {
      usernames = renameApproversUsernamesArray(usernames, oldValue, newValue, null);
    }
    for (const deletedUsername of deletedUsernames || []) {
      usernames = renameApproversUsernamesArray(usernames, null, null, deletedUsername);
    }
    if (usernames === item.extraRecipientUsernames) return item;
    return { ...item, extraRecipientUsernames: usernames };
  });
}

// EMPLOYEE_CODE_FIELD_COLLECTIONS (11/2026, theo yêu cầu người dùng — "upload sai một số hồ sơ có dấu
// cách... sửa lại mã hồ sơ để có báo cáo chính xác"): mọi collection lưu NGUYÊN CHUỖI Mã Nhân Viên làm
// khoá TRA CỨU THẬT (không phải cosmetic) — xác nhận qua rà soát sâu toàn repo, dùng cho
// cascadeEmployeeCodeRename() ngay dưới. KHÔNG gồm employeeProfiles (đó là NGUỒN, route tự đổi riêng qua
// renameEmployeeCode(), lib/employeeProfile.js, TRƯỚC khi gọi cascade này) — cũng KHÔNG đụng vào các
// chuỗi mã đã SINH SẴN kiểu "HDLD-<employeeCode>-N"/"PL-<periodId>-<employeeCode>" (laborContracts.code/
// payslips.code) — đó là định danh LỊCH SỬ đã phát sinh, giữ nguyên dù employeeCode gốc đổi sau đó, cùng
// triết lý không retrofit username cũ vào text log đã ghi.
const EMPLOYEE_CODE_FIELD_COLLECTIONS = [
  { collection: 'laborContracts', fields: ['employeeCode'] },
  { collection: 'attendanceRecords', fields: ['employeeCode'] },
  { collection: 'leaveBalances', fields: ['employeeCode'] },
  { collection: 'leaveRequests', fields: ['employeeCode'] },
  { collection: 'shiftRoster', fields: ['employeeCode'] },
  { collection: 'shiftSwapRequests', fields: ['requesterEmployeeCode', 'targetEmployeeCode'] },
  { collection: 'payslips', fields: ['employeeCode'] },
  // hrProcesses.employeeCode: TRƯỚC ĐÂY chỉ có cascade RIÊNG, hẹp hơn (CHỈ hồ sơ employeeProfiles còn
  // DRAFT lúc "✏️ Sửa Quy Trình" Onboarding đổi Mã NV, xem syncDraftProfileOnOnboardingEdited(),
  // routes/records.js) — ở ĐÂY cascade ĐẦY ĐỦ mọi trạng thái quy trình (kể cả đã CONFIRMED/COMPLETED từ
  // lâu), vì renameEmployeeCode() áp dụng cho hồ sơ đã THẬT SỰ đi làm, quy trình Onboarding gốc gần như
  // chắc chắn đã COMPLETED từ trước.
  { collection: 'hrProcesses', fields: ['employeeCode'] }
];

// cascadeEmployeeCodeRename(oldCode, newCode) — gọi NGAY SAU KHI renameEmployeeCode() (lib/employeeProfile.js)
// đã ghi employeeProfiles THÀNH CÔNG (xem routes/hrUsernameMapping.js POST /rename-employee-code) — lan
// toả Mã Nhân Viên mới sang MỌI collection đang lưu nguyên chuỗi mã cũ làm khoá tra cứu, dùng ĐÚNG
// renameFieldValueInCollection() có sẵn (tự lo cả cột mirror SQL của collection đã migrate, xem
// lib/recordStore.js — không cần tự đồng bộ cột mirror thủ công ở đây).
async function cascadeEmployeeCodeRename(oldCode, newCode) {
  const { renameCode } = require('./employmentEnd'); // mã ghi trên lịch nghỉ việc
  for (const { collection, fields } of EMPLOYEE_CODE_FIELD_COLLECTIONS) {
    // Bản ghi công, lịch phân ca quá nhiều để đọc hết: chỉ đọc dòng của mã cũ.
    const opts = ['attendanceRecords', 'shiftRoster'].includes(collection) ? { where: { col: 'EmployeeCode', value: oldCode } } : undefined;
    await renameFieldValueInCollection(collection, (item) => { const next = renameSimpleFields(item, fields, oldCode, newCode); return ['hrProcesses', 'laborContracts'].includes(collection) ? renameCode(next, oldCode, newCode) : next; }, opts);
  }
  await require('./overtimeStore').renameOvertimeEmployee(oldCode, newCode); // đơn làm thêm ở bảng riêng
  await require('./explainDraftStore').renameDraftEmployee(oldCode, newCode); // giải trình công đã điền, chưa gửi
  await require('./kpiReviewStore').renameReviewEmployee(oldCode, newCode); await require('./kpiSummaryStore').renameEmployee(oldCode, newCode); // phiếu và bảng tổng hợp KPI ở bảng riêng
  await renameInPayrollKpi('PERSON', oldCode, newCode);
  await require('./hoShifts').renameEmployee(oldCode, newCode); // gán ca, trường hợp được đi muộn về sớm
}

// cascadeStoreRename/cascadeCustomPosTypeJobTitleRename export riêng (ngoài renameCatalogEntry()) cho
// routes/positionTypes.js tái dùng khi đổi tên 1 "địa điểm"/"chức danh" bên trong 1 Vị Trí Làm Việc TỰ
// THÊM (không phải HO/STORE builtin) — giá trị đó KHÔNG nằm trong danh mục "stores"/"jobTitles" nên
// không đi qua CATALOG_HANDLERS/renameCatalogEntry() ở trên được (route riêng tự cập nhật mảng lồng
// trong positionTypes[].locations/jobTitles, chỉ cần chạy PHẦN CASCADE ở đây).
module.exports = {
  mergeName, sharedRules, DEPT_FIELD_COLLECTIONS, KEYED_MAPS,
  renameUniformPeriodAllocations, renameUniformRegPeriodDepts,
  renameCatalogEntry, cascadeMeetingRoomRename, diffMeetingRoomRenames, cascadeStoreRename, cascadeCustomPosTypeJobTitleRename,
  cascadeNganhHangCodeRename, diffNganhHangCatalogRenames,
  cascadeSubmissionTypeRename, diffSubmissionTypeCatalogRenames,
  cascadeUsernameChangesToApprovalGroups, cascadeUsernameChangesToWorkflowApprovers, cascadeUsernameChangesToRecordApproverSnapshots,
  cascadeUsernameChangesToRecordCreatorFields, cascadeUsernameChangesToDeptViewScopeExtraViewers,
  cascadeUsernameChangesToCarDriverAndOfficeReqTech, cascadeUsernameChangesToSubmissionOpinionRequestees,
  cascadeUsernameChangesToUniformTransferRequestedBy, cascadeUsernameChangesToForwardThreads,
  cascadeUsernameChangesToOperationEstimateAssignees,
  cascadeUsernameChangesToShelfReconExtraRecipients, cascadeUsernameChangesToShelfThresholdExtraRecipients, cascadeUsernameChangesToAttendanceFlow,
  cascadeEmployeeCodeRename
};
