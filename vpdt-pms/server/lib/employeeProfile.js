// lib/employeeProfile.js — Hồ Sơ Nhân Sự (Employee Profile), Phần C của tài liệu thiết kế tổng thể
// module Nhân Sự — Đợt 1/4 (Hồ Sơ → Hợp Đồng Lao Động → Công & Phép → vá lại Phần A/B).
//
// ĐIỀU CHỈNH so với tài liệu gốc (thiết kế cho SQL Server chuẩn hoá dbo.Employees/
// dbo.EmployeeDependents/dbo.EmployeeEducation) cho khớp kiến trúc JSON-blob của app này — đã xác nhận
// với người dùng:
//   1. KHÔNG dựng bảng SQL riêng — 1 collection AppData DUY NHẤT "employeeProfiles" (mảng, mỗi phần tử
//      1 hồ sơ, dependents[]/education[] lồng bên trong), cùng khuôn hrProcesses/orgChartVersions.
//   2. TÁCH RIÊNG khỏi DB.users (không nhồi field vào đó) — DB.users được cache nguyên khối trong MỌI
//      request (requireAuth, xem lib/auth.js), nhồi thêm CCCD/BHXH/địa chỉ/người phụ thuộc vào đó sẽ làm
//      nặng đường xử lý mọi request chứ không riêng màn Hồ Sơ. employeeProfiles chỉ tải khi thật sự mở
//      màn Hồ Sơ.
//   3. [CẬP NHẬT — đợt "Chức Vụ + Lịch Sử Nhân Sự"] Vẫn KHÔNG dựng bảng PositionAssignments SQL riêng,
//      nhưng KHÁC quyết định #3 gốc ở trên: hồ sơ giờ TỰ LƯU chức vụ hiện tại (positionKey/jobTitle/dept/
//      positionLabel) + lịch sử đầy đủ các lần gán/đổi (positionHistory[]) — xem applyPositionAssignment()
//      dưới đây. Chức vụ LUÔN chọn từ 1 node POSITION trong bản Cơ Cấu Tổ Chức đang ÁP DỤNG (không gõ tự
//      do), đúng yêu cầu đã xác nhận: "chức vụ/phòng ban nên là lựa chọn từ Cơ Cấu Tổ Chức". Hồ Sơ Nhân
//      Sự trở thành nguồn CHÍNH THỨC cho chức vụ/phòng ban (không còn suy từ DB.users/hrProcesses như
//      trước) — nếu hồ sơ đã liên kết tài khoản (username), mỗi lần gán/đổi chức vụ sẽ ĐỒNG BỘ GHI ĐÈ
//      luôn dept/jobTitle của TÀI KHOẢN đó (xem routes/employeeProfile.js::set-position — đã xác nhận với
//      người dùng để Cơ Cấu Tổ Chức + phân quyền theo phòng ban ở các module khác luôn khớp đúng thực tế),
//      liên kết tài khoản (`username`) từ nay CHỈ còn ý nghĩa "liên hệ đăng nhập/tra cứu chéo module".
//   4. Riêng tư: CCCD/tài khoản ngân hàng/số BHXH/mã số thuế/người phụ thuộc là trường NHẠY CẢM — API
//      trả về khác nhau theo vai trò gọi (xem getProfileForViewer() dưới đây), KHÔNG lọc ở client.
//   5. KHOÁ THEO employeeCode, KHÔNG khoá theo username — lúc tạo quy trình ONBOARDING (giai đoạn
//      PRE_BOARDING) nhân viên mới CHƯA có tài khoản VPDT (payload.employeeUsername luôn null cho
//      ONBOARDING, xem lib/createValidation.js hrProcesses.extraValidate) nên chưa có gì để khoá theo
//      username. `username` là field LIÊN KẾT tuỳ chọn, điền sau (thủ công qua linkAccount(), hoặc admin
//      gọi khi tạo xong tài khoản ở màn Người Dùng) — KHÔNG tự động dò theo employeeCode vì employeeCode
//      là chuỗi tự gõ tự do, không đảm bảo trùng khớp bất kỳ quy ước username nào.
const { randomUUID } = require('crypto');
const { HttpError } = require('./httpErrors');
const rehire = require('./rehire');
const { isManagerOf, hasModuleAccessServer } = require('./recordViewScope');
const { localDateStr } = require('./attendance');
const move = require('./hrMovement');

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): `new Date().toISOString().slice(0,10)` trả về NGÀY
// THEO GIỜ UTC, không phải giờ local máy chủ (VN, UTC+7) — cùng lớp lỗi đã được vá bằng localDateStr() ở
// lib/attendance.js (xem chú thích đầy đủ tại đó). Trong khung 00:00-06:59 sáng giờ VN mỗi ngày, hàm này
// trả về NGÀY HÔM TRƯỚC — applyPositionAssignment() dùng làm effectiveDate mặc định khi không nhập tay
// sẽ lưu sai lùi 1 ngày trong khung giờ đó.
function todayISO() {
  return localDateStr(new Date());
}

const STATUSES = new Set(['DRAFT', 'ACTIVE', 'ON_LEAVE', 'INACTIVE']);
const GENDERS = new Set(['Nam', 'Nữ', 'Khác']);
// EMPLOYMENT_TYPES/WORK_SCHEDULES (GĐ2, 10/2026 — đối chiếu cột "Hình thức làm việc" ở file Excel "Trường
// Thông Tin Tạo Mã" người dùng gửi; WORK_SCHEDULES thêm sau theo yêu cầu người dùng "Thời gian làm việc
// cho dạng droplist giống Hình thức làm việc") — khái niệm MỚI, khác hẳn workModel OFFICE_HOURS/
// SHIFT_BASED ở lib/attendance.js (vốn suy tự động theo posType HO/STORE để tính công/ca) — đây là thuộc
// tính nhập tay, ổn định theo nhân viên, không phải theo 1 hợp đồng cụ thể nên đặt ở employeeProfiles,
// KHÔNG đặt ở laborContracts). Nguồn THẬT giờ là appData.employmentTypes/appData.workSchedules (admin tự
// sửa qua màn Biểu Mẫu, defaults.js) — 2 Set dưới đây chỉ còn là GIÁ TRỊ MẶC ĐỊNH dùng khi nơi gọi
// applyProfileEdit()/createManualProfile() không truyền catalogs qua options (VD test cũ, hoặc lỡ sót 1
// đường gọi) — xem options.employmentTypes/options.workSchedules ở applyProfileEdit() bên dưới.
const EMPLOYMENT_TYPES = new Set(['Chính thức', 'Thời vụ', 'Bán thời gian', 'Cộng tác viên']);
const WORK_SCHEDULES = new Set(['Giờ hành chính', 'Ca sáng', 'Ca chiều', 'Ca tối', 'Theo ca xoay']);
// MARITAL_STATUSES (mới, GĐ1 "đối chiếu file Excel quản lý thủ công của Nhân Sự", theo yêu cầu người
// dùng — xem VERSION.md) — khớp đúng 3 lựa chọn cột "Tình trạng hôn nhân" ở file Excel gốc.
const MARITAL_STATUSES = new Set(['Độc thân', 'Đã kết hôn', 'Đã ly hôn']);
// CURRENT_WORK_STATUS_DETAILS/NATIONAL_ID_ISSUE_PLACES (10/2026 — đối chiếu file Excel
// "Template_Quan_ly_ho_so_nhan_su", theo yêu cầu người dùng "90 trường") — 2 Set MỚI cùng khuôn
// EMPLOYMENT_TYPES/WORK_SCHEDULES ở trên (chỉ còn là GIÁ TRỊ MẶC ĐỊNH khi nơi gọi applyProfileEdit()
// không truyền catalogs thật qua options — nguồn THẬT là appData.currentWorkStatusDetails/
// appData.nationalIdIssuePlaces, admin tự sửa qua Quản Lý Danh Mục, xem defaults.js).
const CURRENT_WORK_STATUS_DETAILS = new Set(['Hưu trí', 'HĐ thứ 2', 'Không lương', 'Nghỉ ốm dài ngày', 'Nghỉ thai sản', 'Khác']);
// AUTO_ON_LEAVE_WORK_STATUS_DETAILS (11/2026, theo yêu cầu người dùng — phát hiện thật trên production:
// Báo Cáo Định Biên (lib/headcountReport.js) đếm "Thai Sản/Nghỉ Ốm" theo profile.status==='ON_LEAVE',
// nhưng HR chỉ điền currentWorkStatusDetail="Nghỉ thai sản" (field ghi chú RIÊNG, độc lập hoàn toàn với
// status) mà KHÔNG bấm chuyển status tay — báo cáo vẫn tính người đó như đang đi làm bình thường. Từ nay
// chọn 1 trong 3 giá trị detail dưới đây sẽ TỰ ĐỘNG chuyển status ACTIVE -> ON_LEAVE ngay trong
// applyProfileEdit() (case 'currentWorkStatusDetail' bên dưới) — không cần HR bấm thêm bước nào.
// profile.workStatusAutoSetLeave đánh dấu ON_LEAVE này là TỰ ĐỘNG đặt (không phải HR bấm tay) để:
//   1) Tự trả về ACTIVE khi detail đổi sang giá trị khác/bị xoá (cùng case này), hoặc khi "Đến ngày"
//      (currentWorkStatusTo) đã qua (xem autoRevertExpiredWorkStatusLeaves() + jobs/workStatusAutoRevert.js).
//   2) KHÔNG đụng tới trường hợp HR đã tự bấm ON_LEAVE tay vì lý do khác (cờ không bật -> không tự trả
//      về ACTIVE nhầm) — xem PATCH /api/hr-profile/by-code/:code/status (routes/employeeProfile.js) tự
//      xoá cờ này mỗi khi HR đổi status TAY (dù đổi chiều nào), để tay luôn thắng tự động.
const AUTO_ON_LEAVE_WORK_STATUS_DETAILS = new Set(['Nghỉ thai sản', 'Nghỉ ốm dài ngày', 'Không lương']);
const NATIONAL_ID_ISSUE_PLACES = new Set(['Bộ Công An', 'Cục cảnh sát QLHC về TTXH', 'Cục cảnh sát ĐKQL cư trú và DLQG về dân cư']);
// TRANSFER_TYPES/TRANSFER_STATUSES (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel
// "DATA_DIEUCHUYEN&THU THACH" — "Danh Sách Theo Dõi Bổ Nhiệm/Điều Động CB") — mỗi dòng transfers[] là 1
// lần HR ghi nhận bổ nhiệm/miễn nhiệm/điều động, kèm theo dõi thời gian thử thách (nếu có) riêng với thời
// gian điều chuyển. 5 loại đúng theo chú giải ở mẫu Excel gốc (cột P, dòng 1-4 + nhãn cột chính dòng 5).
const TRANSFER_TYPES = new Set(['APPOINTMENT', 'DISMISSAL', 'TRANSFER', 'TRANSFER_DISMISSAL', 'TRANSFER_APPOINTMENT']);
const TRANSFER_TYPE_LABELS = {
  APPOINTMENT: 'Bổ nhiệm', DISMISSAL: 'Miễn nhiệm', TRANSFER: 'Điều động',
  TRANSFER_DISMISSAL: 'Điều động & Miễn nhiệm', TRANSFER_APPOINTMENT: 'Điều động & Bổ nhiệm'
};
const TRANSFER_STATUSES = new Set(['IN_PROBATION', 'CONFIRMED', 'CANCELLED']);
const TRANSFER_STATUS_LABELS = { IN_PROBATION: 'Đang thử thách', CONFIRMED: 'Đã xác nhận', CANCELLED: 'Đã huỷ' };
// LEGAL_ENTITIES (10/2026 — đối chiếu cột "Pháp nhân" mẫu Excel 90 trường) — cùng khuôn GIÁ TRỊ MẶC
// ĐỊNH như CURRENT_WORK_STATUS_DETAILS/NATIONAL_ID_ISSUE_PLACES ở trên — nguồn THẬT là
// appData.legalEntities (admin tự sửa qua Quản Lý Danh Mục, xem defaults.js).
const LEGAL_ENTITIES = new Set(['Công ty TNHH HCRC']);
// Char limit rộng hơn mặc định (300) cho 2 field ghi chú dài (10/2026, mẫu Excel 90 trường).
const LONG_NOTE_MAX_LEN = 2000;
// Field "ngày" thuần (dd/mm/yyyy, không enum) nhóm mới 10/2026 — dùng CHUNG đúng khuôn validate
// nationalIdIssueDate/retirementDate đã có (xem applyProfileEdit()).
const NEW_PLAIN_DATE_FIELDS = new Set([
  'currentWorkStatusFrom', 'currentWorkStatusTo', 'joinDateAtPredecessorUnit', 'joinDateAtHcrc',
  'resignationNoticeDate', 'resignationExpectedDate', 'tenureBaseDate'
]);

// Trường nhạy cảm/cá nhân — chỉ chính chủ (username đã liên kết) / hrProfileManage / admin xem được
// MẶC ĐỊNH; quản lý trực tiếp (view-only theo hrProfileView) KHÔNG được xem dù có quyền xem hồ sơ nói
// chung, TRỪ KHI admin chủ động mở thêm qua "Quản Lý Hồ Sơ > Cấu hình trường xem của quản lý trực tiếp"
// (9/2026, theo yêu cầu người dùng — xem hrManagerVisibleFields ở getProfileForViewer() dưới đây). Đợt
// sau (cùng 9/2026, theo phản hồi người dùng — "liệt kê tất cả các trường... kể cả trường mặc định"):
// mở rộng từ 9 lên ĐỦ 15 trường (thêm 6 trường TRƯỚC ĐÂY coi là "cơ bản, luôn hiện" — ngày sinh/giới
// tính/email cá nhân/3 trường liên hệ khẩn cấp) VÀ áp dụng CƠ CHẾ NÀY CHO CẢ "Hồ Sơ Của Tôi" (chính chủ
// tự xem hồ sơ mình — xem sanitizeSelfVisibleFields()/stripSelfHiddenFields() dưới đây), KHÔNG chỉ quản
// lý trực tiếp xem hồ sơ người khác như trước. Field ĐỊNH DANH/HỆ THỐNG (employeeCode/status/positionKey/
// jobTitle/dept/positionLabel/posType/positionHistory/username) KHÔNG nằm trong danh sách này — luôn hiện
// (cần thiết để biết đang xem hồ sơ CỦA AI, không có ý nghĩa "ẩn/hiện tuỳ chọn").
// nationality/maritalStatus/nationalIdIssueDate/nationalIdIssuePlace (GĐ1, 10/2026) — thêm CUỐI mảng
// (không chen giữa) để không đổi thứ tự các field cũ, tránh phá vỡ bất kỳ chỗ nào đang dựa vào thứ tự
// (hiện chưa thấy chỗ nào dựa vào thứ tự, nhưng giữ quy ước phòng hờ). 2 field CCCD mới đứng CẠNH
// nationalId là chủ đích (cùng nhóm dữ liệu định danh) nhưng vẫn là 2 CHECKBOX RIÊNG ở màn cấu hình
// admin — mirror đúng tiền lệ bankAccountNo/bankName đã có (2 field liên quan nhưng KHÔNG gộp 1 cờ).
const SENSITIVE_FIELDS = [
  'dateOfBirth', 'gender', 'personalEmail',
  'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelationship',
  'nationalId', 'permanentAddress', 'currentAddress', 'bankAccountNo', 'bankName', 'bankAccountHolderName',
  'socialInsuranceNo', 'taxCode', 'dependents', 'education',
  'nationality', 'maritalStatus', 'nationalIdIssueDate', 'nationalIdIssuePlace',
  // disciplinaryActions (10/2026, theo yêu cầu người dùng, đối chiếu mục "Số kỷ luật" ở mẫu Excel
  // Bao_cao_thang) — PHẢI nằm trong danh sách này để mặc định ẨN khỏi quản lý trực tiếp/chính chủ (xem
  // getProfileForViewer() bên dưới: field KHÔNG nằm trong SENSITIVE_FIELDS sẽ LUÔN hiện, không ẩn được).
  'disciplinaryActions',
  // transfers (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA_DIEUCHUYEN&THU THACH") — cùng
  // lý do/mức ẩn với disciplinaryActions ở trên (hồ sơ nhân sự nội bộ, HR-only).
  'transfers',
  // emergencyContactAddress/specialLaborStatus/currentWorkStatusDetail*/hrNote (10/2026, đối chiếu file
  // Excel "Template_Quan_ly_ho_so_nhan_su" 90 trường) — cùng nhóm riêng tư/nhạy cảm với emergencyContact*
  // đã có (địa chỉ) hoặc mang tính cá nhân/y tế-gia đình (lao động đặc biệt, nghỉ thai sản/ốm dài ngày)
  // hoặc ghi chú nội bộ có thể chứa thông tin nhạy cảm (hrNote) — mặc định ẨN như disciplinaryActions.
  'emergencyContactAddress', 'specialLaborStatus',
  'currentWorkStatusDetail', 'currentWorkStatusFrom', 'currentWorkStatusTo', 'hrNote',
  // LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70): 3 field "wired" (resolveWiredReadOnlyFields() bên dưới, đọc
  // LIVE từ hrProcesses OFFBOARDING) trước đây được merge thẳng vào response GET /by-code|/by-username
  // SAU KHI đã áp lớp ẩn giới hạn cho quản lý trực tiếp (getProfileForViewer()) — nên LUÔN hiện bất kể
  // viewMode, bỏ qua đúng cơ chế managerVisibleFields đang bảo vệ các field nhạy cảm khác. Thêm vào
  // SENSITIVE_FIELDS để dùng CHUNG cơ chế ẩn/mở sẵn có (xem filterWiredFieldsForViewer() bên dưới) —
  // mặc định ẨN với quản lý trực tiếp cho tới khi admin chủ động tick mở ở "🛠️ Trường Xem Của Quản Lý
  // Trực Tiếp", giống managerManagerUsername/managerManagerName/khoiBan ngay dưới đây.
  'resignationReason', 'actualEndDate', 'lastWorkingDate',
  // managerManagerUsername/managerManagerName (quản lý CẤP 2, khác managerUsername/managerName ở cấp 1 —
  // field đó vốn không lộ thông tin gì mới cho quản lý trực tiếp vì chính là họ) + khoiBan (khối/ban) —
  // cùng lý do trên, mặc định ẩn tới khi admin mở.
  'managerManagerUsername', 'managerManagerName', 'khoiBan'
];
// Nhãn hiển thị tiếng Việt cho từng trường — dùng cho màn cấu hình admin (checkbox chọn trường nào mở
// cho quản lý trực tiếp/chính chủ) lẫn client hiển thị danh sách trường đang cấu hình. Khớp ĐÚNG
// PROFILE_FIELD_LABELS bên dưới cho 6 trường thêm mới (dùng chung 1 nhãn, không đặt tên khác nhau).
const SENSITIVE_FIELD_LABELS = {
  dateOfBirth: 'Ngày sinh', gender: 'Giới tính', personalEmail: 'Email cá nhân',
  emergencyContactName: 'Người liên hệ khẩn cấp', emergencyContactPhone: 'SĐT liên hệ khẩn cấp',
  emergencyContactRelationship: 'Quan hệ người liên hệ khẩn cấp',
  nationalId: 'CCCD/CMND', permanentAddress: 'Địa chỉ thường trú', currentAddress: 'Địa chỉ hiện tại',
  // bankAccountHolderName (10/2026, báo cáo rà soát mẫu Excel mới — "Tên tài khoản Ngân hàng") — KHÁC
  // bankName (tên NGÂN HÀNG, VD "Vietcombank"): đây là tên CHỦ THẺ (in hoa, không dấu).
  bankAccountNo: 'Số tài khoản ngân hàng', bankName: 'Tên ngân hàng', bankAccountHolderName: 'Tên chủ tài khoản ngân hàng', socialInsuranceNo: 'Số BHXH',
  taxCode: 'Mã số thuế', dependents: 'Người phụ thuộc', education: 'Học vấn',
  nationality: 'Quốc tịch', maritalStatus: 'Tình trạng hôn nhân',
  nationalIdIssueDate: 'Ngày cấp CCCD/CMND', nationalIdIssuePlace: 'Nơi cấp CCCD/CMND',
  disciplinaryActions: 'Kỷ luật',
  transfers: 'Bổ nhiệm/Điều động',
  // 10/2026, đối chiếu file Excel "Template_Quan_ly_ho_so_nhan_su" (90 trường) — xem chú thích đầy đủ tại
  // SENSITIVE_FIELDS/HR_ONLY_EDITABLE_FIELDS ở trên cho lý do phân loại nhạy cảm/ai sửa được từng field.
  emergencyContactAddress: 'Địa chỉ người liên hệ khẩn cấp',
  legalEntity: 'Đơn vị (pháp nhân)', workEmail: 'Email liên hệ công việc',
  specialLaborStatus: 'Lao động đặc biệt',
  currentWorkStatusDetail: 'Tình trạng làm việc hiện tại (chi tiết)',
  currentWorkStatusFrom: 'Từ ngày (tình trạng làm việc)', currentWorkStatusTo: 'Đến ngày (tình trạng làm việc)',
  lastInternalTransferUnit: 'Đơn vị điều chuyển nội bộ gần nhất', lastInternalTransferReason: 'Lý do điều chuyển nội bộ',
  joinDateAtPredecessorUnit: 'Ngày vào đơn vị cũ cùng Tập Đoàn', joinDateAtHcrc: 'Ngày vào HCRC',
  concurrentJobTitle: 'Kiêm nhiệm chức danh',
  resignationNoticeDate: 'Ngày nhận đơn/thông tin nghỉ', resignationExpectedDate: 'Ngày dự kiến chấm dứt HĐLĐ',
  tenureBaseDate: 'Ngày tính thâm niên',
  careerHistoryNote: 'Quá trình công tác', hrNote: 'Ghi chú',
  // 3 field "wired" đọc live từ hrProcesses OFFBOARDING (xem resolveWiredReadOnlyFields()) + 2 field
  // quản lý cấp 2 + khối/ban — thêm vào SENSITIVE_FIELDS (đợt vá rò rỉ field nhạy cảm, xem chú thích ở đó).
  resignationReason: 'Lý do nghỉ việc', actualEndDate: 'Ngày nghỉ việc thực tế', lastWorkingDate: 'Ngày làm việc cuối cùng',
  managerManagerUsername: 'Tài khoản quản lý cấp 2', managerManagerName: 'Tên quản lý cấp 2', khoiBan: 'Khối/Ban'
};
// Lọc input admin gửi lên chỉ giữ đúng các field NẰM TRONG SENSITIVE_FIELDS (chặn gửi field lạ/field
// định danh-hệ thống — không có ý nghĩa gì để "mở thêm" vì các field đó vốn đã luôn hiện sẵn).
function sanitizeManagerVisibleFields(input) {
  const set = new Set(SENSITIVE_FIELDS);
  return Array.from(new Set((Array.isArray(input) ? input : []).filter(f => set.has(f))));
}

// sanitizeSelfVisibleFields(input) — cùng khuôn sanitizeManagerVisibleFields() ở trên nhưng dùng cho cấu
// hình "Trường Xem Của Chính Mình" (9/2026, theo yêu cầu người dùng — áp dụng cho "Hồ Sơ Của Tôi", KHÁC
// hẳn managerVisibleFields ở trên vốn áp dụng cho quản lý trực tiếp xem hồ sơ NGƯỜI KHÁC). Cùng subset
// SENSITIVE_FIELDS VÀ CÙNG NGUYÊN TẮC MẶC ĐỊNH (theo phản hồi người dùng: "quyền được xem chỉ được xem
// khi tôi chọn trường ở đây" — mặc định KHÔNG trường nào hiện cho tới khi admin chủ động tick chọn, y hệt
// managerVisibleFields, KHÔNG còn "mặc định hiện hết" như thiết kế ban đầu) — caller (route) tự áp dụng
// fallback `[]` này, hàm ở đây chỉ lọc input hợp lệ.
function sanitizeSelfVisibleFields(input) {
  const set = new Set(SENSITIVE_FIELDS);
  return Array.from(new Set((Array.isArray(input) ? input : []).filter(f => set.has(f))));
}

// Lọc bỏ field nhạy cảm KHÔNG nằm trong selfVisibleFields khỏi hồ sơ trả về cho GET /api/hr-profile/me —
// mirror đúng nhánh "quản lý trực tiếp xem giới hạn" ở getProfileForViewer() dưới đây nhưng áp dụng cho
// CHÍNH CHỦ (không cần kiểm quan hệ quản lý/quyền gì thêm — /me luôn là hồ sơ của chính req.freshUser).
function stripSelfHiddenFields(profile, selfVisibleFields) {
  const visible = new Set(sanitizeSelfVisibleFields(selfVisibleFields));
  const limited = Object.assign({}, profile);
  for (const f of SENSITIVE_FIELDS) { if (!visible.has(f)) delete limited[f]; }
  if (!visible.has('dependents')) { delete limited.dependentsPending; delete limited.dependentsRejected; }
  return limited;
}

// Mã Nhân Viên TỰ SINH (9/2026, theo yêu cầu người dùng) — tiền tố "BL" + số tăng tuần tự, 4 chữ số
// (BL0001, BL0002...; vượt quá 9999 vẫn ra số đúng, chỉ không còn đệm 0 — không giới hạn cứng). Lấy số
// LỚN NHẤT từng dùng (không phải đếm số hồ sơ còn lại) — cùng nguyên lý computeNextSeqForPrefix() ở
// lib/recordStore.js (mã phiếu các module khác), viết riêng ở đây vì employeeProfiles là AppData (mảng
// JSON thô), không phải DEDICATED_TABLES nên không tái dùng thẳng được hàm đó (khác nguồn dữ liệu đọc).
const EMPLOYEE_CODE_PREFIX = 'BL';
const EMPLOYEE_CODE_RE = /^BL(\d+)$/;
function computeNextEmployeeCodeSeq(list) {
  let maxSeq = 0;
  for (const p of list || []) {
    const m = EMPLOYEE_CODE_RE.exec(String(p?.employeeCode || ''));
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}
// Sinh 1 Mã NV CHƯA từng dùng trong `list` — nhảy qua số kế tiếp nếu số vừa tính vẫn trùng (phòng hờ dữ
// liệu cũ có mã "BL..." không theo đúng tuần tự, hoặc gọi lại nhiều lần liên tiếp trong CÙNG 1 khoá khi
// nhập hàng loạt — xem createManualProfile()/routes/create.js). PHẢI gọi hàm này NGAY TRONG
// withLockedAppDataValue('employeeProfiles', ...) của caller để "list" luôn là bản mới nhất, và PHẢI ghi
// (push) hồ sơ mới vào mảng TRƯỚC KHI khoá được nhả — đây là cách DUY NHẤT đảm bảo 2 yêu cầu tạo hồ sơ
// gần như cùng lúc không bao giờ nhận trùng mã (yêu cầu thứ 2 chỉ vào được khoá SAU khi yêu cầu thứ nhất
// đã ghi xong, nhìn thấy đúng mã vừa dùng, tự nhảy số kế tiếp).
function generateEmployeeCode(list) {
  const used = new Set((list || []).map(p => p?.employeeCode).filter(Boolean));
  let seq = computeNextEmployeeCodeSeq(list);
  let code = `${EMPLOYEE_CODE_PREFIX}${String(seq).padStart(4, '0')}`;
  while (used.has(code)) {
    seq += 1;
    code = `${EMPLOYEE_CODE_PREFIX}${String(seq).padStart(4, '0')}`;
  }
  return code;
}

// Mã bộ phận (v33.98): lấy ở Cơ Cấu Tổ Chức đang áp dụng (lib/orgChart.js deptCodesOf), phòng chưa có trên cây thì tự đặt theo cùng quy tắc.
// Tính tại chỗ, không lưu (trước đây sinh PH0001, PH0002... không mang nghĩa gì).
const deptCodeMemo = new WeakMap();
function deptCodeOf(dept, appData) {
  if (!dept) return null; const orgChart = require('./orgChart'), { keyOf } = require('./catalogSpelling'); const v = orgChart.getAppliedVersion(appData?.orgChartVersions || []), kept = appData && deptCodeMemo.get(appData); let map = kept?.v === v ? kept.map : null;
  if (!map) { const codes = orgChart.deptCodesOf(v, appData); map = new Map(); for (const field of ['departmentRef', 'nodeName']) for (const n of v?.nodes || []) { const k = codes.has(n.nodeId) && n[field] && keyOf(n[field]); if (k && !map.has(k)) map.set(k, codes.get(n.nodeId).code); } if (appData) deptCodeMemo.set(appData, { v, map }); }
  return map.get(keyOf(dept)) || orgChart.autoDeptCode(dept, appData) || null;
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp): employeeCode đa số tự sinh in hoa (generateEmployeeCode(),
// tiền tố "BL") nhưng VẪN cho phép HR gõ tay 1 mã khác (createManualProfile(), nhân viên cũ/tái tuyển —
// xem chú thích tại đó) — không có gì ép buộc chữ hoa/thường khi gõ tay. So khớp TRƯỚC ĐÂY dùng `===`
// (case-sensitive) nên "nv9001" (gõ ở Excel import/form nhập tay) không khớp được hồ sơ đã lưu "NV9001",
// báo nhầm "không có trong Hồ Sơ Nhân Sự" dù nhân viên có thật — chỉ KHÁC NHAU HOA/THƯỜNG. Chuẩn hoá so
// khớp không phân biệt hoa/thường (KHÔNG đổi giá trị employeeCode gốc đã lưu/hiển thị, chỉ đổi cách SO
// SÁNH ở đây).
function findProfile(list, employeeCode) {
  const code = String(employeeCode || '').trim().toLowerCase();
  if (!code) return null;
  return (list || []).find(p => String(p.employeeCode || '').trim().toLowerCase() === code) || null;
}
function findProfileByUsername(list, username) {
  if (!username) return null;
  return (list || []).find(p => p.username === username) || null;
}

// findAutoLinkableAccount() — TÁCH NGUYÊN VẸN (copy, KHÔNG đổi hành vi) từ logic tự động liên kết tài
// khoản VPDT lúc Nhập Excel Hồ Sơ Nhân Sự (10/2026, rowToPreviewItem() ở lib/employeeProfileImport.js)
// để DÙNG CHUNG cho cả tạo hồ sơ tay ("➕ Tạo Hồ Sơ Mới") lẫn gợi ý liên kết hồ sơ ĐÃ CÓ sẵn chưa liên
// kết (11/2026, theo yêu cầu người dùng: "mở rộng cho cả 2 trường hợp" — tạo tay + hồ sơ cũ) — chỉ 1
// nguồn logic khớp duy nhất, tránh lệch nhau giữa 3 nơi dùng. Khớp username === Mã Nhân Viên, KHÔNG phân biệt
// chữ hoa, chữ thường và dấu cách (v33.98: tài khoản "bl533" là của hồ sơ "BL533"; tên đăng nhập vốn không được trùng nhau kiểu này)
// + tài khoản đang hoạt động + chưa liên kết hồ sơ nào khác + không có hồ sơ thứ hai cùng mã. Trả về username, hoặc null — KHÔNG ném lỗi.
function findAutoLinkableAccount(employeeCode, existingUsers, existingProfiles) {
  const key = (v) => String(v || '').replace(/\s+/g, '').toLowerCase(), code = key(employeeCode), own = String(employeeCode || '').trim();
  if (!code) return null;
  const hits = (existingUsers || []).filter(u => u && u.active !== false && key(u.username) === code), match = hits.find(u => u.username === own) || (hits.length === 1 ? hits[0] : null);
  if (!match) return null;
  if ((existingProfiles || []).some(p => p && String(p.employeeCode || '').trim() !== own && (p.username === match.username || key(p.employeeCode) === code))) return null;
  return match.username;
}

// autoLinkUnlinkedProfiles() — chiều NGƯỢC LẠI findAutoLinkableAccount() ở trên: gọi SAU KHI "users" vừa
// được lưu thành công (routes/data.js POST /api/data/users — tạo tay/Nhập Excel/Onboarding đều đi qua
// CHUNG 1 điểm ghi này), quét MỌI hồ sơ CHƯA liên kết, tự liên kết ngay nếu khớp Mã NV với 1 tài khoản
// VPDT vừa lưu — không cần HR phải tự mở lại hồ sơ ra xem + bấm xác nhận như gợi ý thủ công ở
// hrpfFindAutoLinkableAccount() (module-hrprofile.js). TÁI DÙNG NGUYÊN VẸN findAutoLinkableAccount() (cùng
// 1 luật khớp: username === Mã NV, tài khoản đang hoạt động, hồ sơ/tài khoản chưa bị chiếm bởi bên khác)
// — không viết lại rule khớp lần thứ 3. Sửa TRỰC TIẾP từng profile trong mảng truyền vào (gọi trong
// withLockedAppDataValue('employeeProfiles', ...) ở nơi gọi), trả về số hồ sơ vừa được liên kết.
// v33.98: chỉ liên kết những hồ sơ khớp chắc chắn theo lib/profileLink.js (cùng luật với lượt quét hằng ngày): hồ sơ đã nghỉ việc, khác họ tên, khác chức vụ thì để Nhân Sự xem.
function autoLinkUnlinkedProfiles(profiles, users, actorUsername, hrProcesses) {
  const arr = profiles || [], sure = new Map(require('./profileLink').plan({ employeeProfiles: arr, users, hrProcesses }, actorUsername).link.map(x => [x.code, x.username]));
  let linkedCount = 0;
  for (const profile of arr) {
    const matchUsername = profile && !profile.username ? sure.get(profile.employeeCode) : null;
    if (!matchUsername) continue;
    profile.username = matchUsername;
    profile.updatedAt = nowVN();
    profile.updatedBy = actorUsername || 'system';
    linkedCount++;
  }
  return linkedCount;
}

// diffUserRenamesAndDeletions() (dot ra soat chuyen sau lan 2 truoc go-live, muc Cao - Agent "bang lien
// ket"): PHAT HIEN - employeeProfile.username lien ket TRUC TIEP tung username ADMIN, hoan toan KHONG
// co cascade nao khi tai khoan lien ket bi DOI TEN (sua truong #uUsername o form Sua Nguoi Dung,
// module-admin-userstaging.js - KHONG bi khoa readonly) hoac bi XOA VINH VIEN (deleteUser()). Ho so
// nhan su do "treo" lien ket toi 1 username khong con ton tai/da doi ten - vo hieu moi tinh nang tra
// theo username (luong/cham cong/nghi phep/resolveEmployeeUsername() o lib/recordViewScope.js...) cho
// DEN KHI HR tu phat hien + mo lai ho so lien ket tay lai. Mirror dung khuon diffNganhHangCatalogRenames()/
// diffSubmissionTypeCatalogRenames() (lib/catalogRename.js) - so sanh theo `id` on dinh de tim cap
// (username cu -> username moi), tach rieng danh sach username bi XOA HAN (id khong con trong newUsers).
function diffUserRenamesAndDeletions(oldUsers, newUsers) {
  const oldById = new Map((Array.isArray(oldUsers) ? oldUsers : []).filter(u => u && u.id != null).map(u => [u.id, u]));
  const newIds = new Set((Array.isArray(newUsers) ? newUsers : []).filter(u => u && u.id != null).map(u => u.id));
  const renamed = (Array.isArray(newUsers) ? newUsers : [])
    .filter(u => u && oldById.has(u.id) && oldById.get(u.id).username !== u.username)
    .map(u => ({ oldValue: oldById.get(u.id).username, newValue: u.username }));
  const deletedUsernames = [...oldById.values()].filter(u => !newIds.has(u.id)).map(u => u.username);
  return { renamed, deletedUsernames };
}

// cascadeUsernameChangesToProfiles(): sua TRUC TIEP tung profile trong mang truyen vao (goi trong
// withLockedAppDataValue('employeeProfiles', ...) o noi goi, cung khuon autoLinkUnlinkedProfiles() o
// tren) - doi username theo dung cap (cu -> moi) phat hien duoc, va GO LIEN KET (username = null, KHONG
// xoa ho so) cho ho so dang tro toi 1 username DA BI XOA HAN - ho so nhan su khong bao gio bi mat du tai
// khoan lien ket co bien dong gi, chi can HR lien ket lai (hoac autoLinkUnlinkedProfiles() tu lien ket
// lai neu sau do co tai khoan moi trung Ma NV). Tra ve so ho so vua duoc dong bo.
function cascadeUsernameChangesToProfiles(profiles, renamed, deletedUsernames, actorUsername) {
  const arr = profiles || [];
  let changedCount = 0;
  const renameMap = new Map(renamed.map(r => [r.oldValue, r.newValue]));
  const deletedSet = new Set(deletedUsernames || []);
  for (const profile of arr) {
    // Ai đổi chức vụ (lib/positionLevel.js xét lần tự gán theo tên này) phải theo tên đăng nhập mới.
    for (const h of profile.positionHistory || []) if (renameMap.has(h?.changedBy)) h.changedBy = renameMap.get(h.changedBy);
    if (!profile.username) continue;
    if (renameMap.has(profile.username)) {
      profile.username = renameMap.get(profile.username);
      profile.updatedAt = nowVN();
      profile.updatedBy = actorUsername || 'system';
      changedCount++;
    } else if (deletedSet.has(profile.username)) {
      profile.username = null;
      profile.updatedAt = nowVN();
      profile.updatedBy = actorUsername || 'system';
      changedCount++;
    }
  }
  return changedCount;
}

// cascadeUsernameChangesToManagerUsername() — LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): "managerUsername"
// (DB.users[].managerUsername — quản lý trực tiếp, đọc/ghi bởi isManagerOf() ở lib/recordViewScope.js,
// hasDirectReports()/assignHrSuccessor() ở lib/recordActions.js, computeManagerUsernameUpdates() ở
// lib/orgChart.js) tham chiếu TRỰC TIẾP username của 1 tài khoản KHÁC — y hệt employeeProfile.username
// ở cascadeUsernameChangesToProfiles() ngay trên, nhưng CHƯA BAO GIỜ được cascade khi tài khoản đó bị
// ĐỔI TÊN hoặc XOÁ VĨNH VIỄN. Đổi tên 1 trưởng phòng (sửa #uUsername, module-admin-userstaging.js —
// KHÔNG bị khoá readonly) để lại managerUsername "treo" ở TOÀN BỘ nhân viên cấp dưới — deptViewScopeConfig
// managerCanView (lib/recordViewScope.js), assignHrSuccessor()/hasDirectReports() đều âm thầm mất tác
// dụng cho các cấp dưới đó (isManagerOf() không còn khớp được username cũ với BẤT KỲ ai trong DB.users),
// không có cảnh báo nào, cho tới khi admin tự phát hiện và sửa tay lại từng người. Xoá vĩnh viễn 1
// trưởng phòng còn tệ hơn: managerUsername trỏ tới username KHÔNG CÒN TỒN TẠI, "mồ côi" vĩnh viễn.
//
// KHÁC cascadeUsernameChangesToProfiles() (sửa 1 collection RIÊNG, employeeProfiles, cần
// withLockedAppDataValue riêng) — managerUsername nằm NGAY TRONG CHÍNH mảng "users" đang được lưu, nên
// hàm này sửa TRỰC TIẾP lên mảng đó (gọi TRƯỚC khi ghi xuống CSDL ở routes/data.js, không cần khoá
// riêng — đã nằm trong đúng 1 lượt ghi "users" duy nhất). Xoá hẳn (null) cho trường hợp bị XOÁ vĩnh
// viễn — cùng nguyên tắc "gỡ liên kết, không suy đoán bừa" như cascadeUsernameChangesToProfiles()
// (admin/orgChart tự gán lại quản lý mới khi cần, không tự động suy ra ai là quản lý thay thế).
function cascadeUsernameChangesToManagerUsername(users, renamed, deletedUsernames) {
  const arr = Array.isArray(users) ? users : [];
  let changedCount = 0;
  const renameMap = new Map((renamed || []).map(r => [r.oldValue, r.newValue]));
  const deletedSet = new Set(deletedUsernames || []);
  for (const u of arr) {
    if (!u || !u.managerUsername) continue;
    if (renameMap.has(u.managerUsername)) {
      u.managerUsername = renameMap.get(u.managerUsername);
      changedCount++;
    } else if (deletedSet.has(u.managerUsername)) {
      u.managerUsername = null;
      changedCount++;
    }
  }
  return changedCount;
}

function defaultProfile(employeeCode) {
  return {
    employeeCode,
    username: null, // liên kết sau — xem linkAccount()
    fullName: null, // họ tên nhập tay hoặc từ Excel (v33.98), dùng khi không có tên ở tài khoản và Onboarding
    status: 'DRAFT',
    dateOfBirth: null, gender: null,
    nationalId: null, permanentAddress: null, currentAddress: null,
    personalEmail: null,
    // workEmail (10/2026, đối chiếu "Email công ty" mẫu Excel 90 cột quản lý hồ sơ nhân sự) — khác
    // personalEmail (email cá nhân, tự phục vụ) — workEmail CHỈ HR sửa (HR_ONLY_EDITABLE_FIELDS).
    workEmail: null,
    // contactPhone (10/2026, báo cáo rà soát mẫu Excel mới — "Điện thoại liên hệ", khác hẳn
    // emergencyContactPhone là SĐT người liên hệ khẩn cấp) — thu ở Onboarding (hrProcesses.phone), copy 1
    // lần vào hồ sơ ngay sau khi tạo (cùng cơ chế currentAddress/nationalId ở routes/create.js), rồi HR
    // sửa trực tiếp qua HR_ONLY_EDITABLE_FIELDS như field hành chính khác.
    contactPhone: null,
    emergencyContactName: null, emergencyContactPhone: null, emergencyContactRelationship: null,
    // emergencyContactAddress (10/2026, mẫu Excel 90 cột) — cùng nhóm liên hệ khẩn cấp, SENSITIVE_FIELDS
    // + HR_ONLY_EDITABLE_FIELDS như emergencyContactName/Phone/Relationship.
    emergencyContactAddress: null,
    bankAccountNo: null, bankName: null,
    // bankAccountHolderName (10/2026, báo cáo rà soát mẫu Excel mới — "Tên tài khoản Ngân hàng", KHÁC
    // bankName là tên ngân hàng) — tự phục vụ như bankAccountNo/bankName ở trên.
    bankAccountHolderName: null,
    socialInsuranceNo: null, taxCode: null,
    dependents: [], education: [],
    // disciplinaryActions (10/2026, theo yêu cầu người dùng, đối chiếu mục "Số kỷ luật" ở mẫu Excel
    // Bao_cao_thang) — HR-only (HR_ONLY_EDITABLE_FIELDS bên dưới, KHÔNG tự phục vụ), nằm trong
    // SENSITIVE_FIELDS nên mặc định ẨN khỏi quản lý trực tiếp/chính chủ tới khi admin chủ động mở.
    disciplinaryActions: [],
    // transfers (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA_DIEUCHUYEN&THU THACH") —
    // HR-only, cùng mức ẩn/hiện với disciplinaryActions ở trên (SENSITIVE_FIELDS).
    transfers: [],
    // secondaryPositions (11/2026, theo yêu cầu người dùng — "vị trí kiêm nhiệm nhập từ Nhân Sự, link
    // sang Quản Lý Người Dùng cho phần phê duyệt") — mảng vị trí KIÊM NHIỆM, LUÔN chọn từ node POSITION
    // thật trong Cơ Cấu Tổ Chức đang áp dụng (cùng cơ chế positionKey ở applyPositionAssignment()), KHÁC
    // HẲN chức vụ CHÍNH THỨC (chỉ 1, profile.positionKey) — cho phép NHIỀU vị trí cùng lúc, kể cả ở phòng
    // ban khác. KHÔNG tính vào headcountQuota của node (resolvePositionOccupants()/Báo Cáo Định Biên
    // không đổi) — CHỈ phục vụ Báo Cáo Kiêm Nhiệm + tự động đồng bộ sang user.secondaryPositions[] (field
    // "Vị Trí Kiêm Nhiệm" sẵn có ở Quản Lý Người Dùng, trước đây nhập tay — nay đồng bộ 1 CHIỀU từ đây
    // khi hồ sơ đã liên kết tài khoản, xem routes/employeeProfile.js PATCH /by-code). KHÔNG nằm trong
    // SENSITIVE_FIELDS (cùng nhóm "luôn hiển thị" như dept/positionLabel — không phải thông tin riêng tư
    // cá nhân, chỉ HR sửa qua HR_ONLY_EDITABLE_FIELDS bên dưới).
    secondaryPositions: [],
    // nationality/maritalStatus/nationalIdIssueDate/nationalIdIssuePlace (GĐ1, 10/2026 — đối chiếu file
    // Excel quản lý thủ công của Nhân Sự, theo yêu cầu người dùng) — tự phục vụ/HR sửa qua
    // SELF_EDITABLE_FIELDS/HR_ONLY_EDITABLE_FIELDS bên dưới, cùng khuôn field cá nhân/định danh đã có.
    nationality: null, maritalStatus: null,
    nationalIdIssueDate: null, nationalIdIssuePlace: null,
    // deskLocation/retirementDate/socialInsuranceAtThisUnit (GĐ1) — dữ liệu HÀNH CHÍNH (KHÔNG đưa vào
    // SENSITIVE_FIELDS — luôn hiển thị như dept/positionLabel, không qua cơ chế "mở trường xem" vì không
    // phải thông tin riêng tư cá nhân), CHỈ HR sửa được (HR_ONLY_EDITABLE_FIELDS).
    deskLocation: null, retirementDate: null, socialInsuranceAtThisUnit: null,
    // employmentType/workSchedule (GĐ2, 10/2026) — cùng nhóm dữ liệu hành chính như 3 field ngay trên
    // (không phải thông tin riêng tư cá nhân), xem EMPLOYMENT_TYPES/WORK_SCHEDULES ở trên.
    employmentType: null, workSchedule: null,
    // legalEntity/specialLaborStatus/currentWorkStatusDetail(+From/To) (10/2026, mẫu Excel 90 cột —
    // "Pháp nhân", "Đối tượng LĐ đặc biệt", "Trạng thái làm việc hiện tại" chi tiết) — nhóm dữ liệu hành
    // chính, CHỈ HR sửa + SENSITIVE_FIELDS (ẨN khỏi chính chủ/quản lý trực tiếp tới khi mở). currentWork-
    // StatusDetail khác hẳn profile.status (ACTIVE/DRAFT/RESIGNED hệ thống) — đây là ghi chú nghiệp vụ chi
    // tiết hơn (VD "Thai sản", "Nghỉ không lương dài hạn"...), xem CURRENT_WORK_STATUS_DETAILS ở trên.
    legalEntity: null, specialLaborStatus: null,
    currentWorkStatusDetail: null, currentWorkStatusFrom: null, currentWorkStatusTo: null,
    // lastInternalTransferUnit/Reason (10/2026, mẫu Excel 90 cột — "Đơn vị chuyển đến/đi gần nhất",
    // "Lý do chuyển") — ghi chú tự do, KHÔNG phải nguồn dữ liệu chức vụ/phòng ban chính thức (vẫn luôn
    // là positionHistory/applyPositionAssignment()), chỉ để tham khảo nhanh trên hồ sơ.
    lastInternalTransferUnit: null, lastInternalTransferReason: null,
    // joinDateAtPredecessorUnit/joinDateAtHcrc/tenureBaseDate (10/2026, mẫu Excel 90 cột — "Ngày vào đơn
    // vị tiền nhiệm", "Ngày vào HCRC", "Ngày tính thâm niên") — KHÁC createdAt (ngày tạo hồ sơ trong hệ
    // thống); dùng cho báo cáo thâm niên theo mốc thực tế do HR nhập tay, không tự tính từ createdAt.
    joinDateAtPredecessorUnit: null, joinDateAtHcrc: null, tenureBaseDate: null,
    // concurrentJobTitle (10/2026, mẫu Excel 90 cột — "Chức danh kiêm nhiệm") — ghi chú tự do, KHÔNG qua
    // applyPositionAssignment() (chỉ 1 chức vụ chính thức dùng positionKey/jobTitle/dept như trên).
    concurrentJobTitle: null,
    // resignationNoticeDate/resignationExpectedDate (10/2026, mẫu Excel 90 cột — "Ngày báo nghỉ", "Ngày
    // dự kiến nghỉ") — ghi chú tiến độ nghỉ việc trước khi hoàn tất quy trình Offboarding chính thức.
    resignationNoticeDate: null, resignationExpectedDate: null,
    // careerHistoryNote/hrNote (10/2026, mẫu Excel 90 cột — "Quá trình công tác", "Ghi chú nhân sự") —
    // ghi chú văn bản tự do, giới hạn ký tự rộng hơn mặc định (xem case riêng ở applyProfileEdit()).
    careerHistoryNote: null, hrNote: null,
    // Chức vụ hiện tại — LUÔN chọn từ 1 node POSITION của bản Cơ Cấu Tổ Chức đang áp dụng (KHÔNG gõ tự
    // do), xem applyPositionAssignment(). positionLabel là tên hiển thị đã ghép sẵn (VD "Trưởng Phòng
    // Kinh Doanh") snapshot tại thời điểm gán — không tự đổi theo nếu sau này Cơ Cấu Tổ Chức đổi tên.
    // jobGrade (GĐ1, 10/2026) — snapshot "Cấp bậc" của node vị trí (xem lib/orgChart.js), CÙNG cơ chế
    // snapshot như posType/positionLabel — KHÔNG sửa trực tiếp qua applyProfileEdit(), chỉ đổi khi
    // gán/đổi chức vụ (applyPositionAssignment() bên dưới).
    positionKey: null, jobTitle: null, dept: null, positionLabel: null, posType: null, jobGrade: null,
    positionHistory: [],
    // profileEditHistory — "Lịch Sử Thay Đổi & Chỉnh Sửa Hồ Sơ" (9/2026, theo yêu cầu người dùng) — ghi
    // lại MỌI lần tạo mới (type CREATE) + sửa (type EDIT, chỉ khi THỰC SỰ có field đổi giá trị — xem
    // applyProfileEdit()) — gộp vào "Lịch Sử Nhân Sự" cùng chức vụ/hợp đồng, xem GET .../history.
    profileEditHistory: [],
    processId: null,
    // onboardingQueueStatus (Ảnh 2, 9/2026, theo yêu cầu người dùng; cập nhật 10/2026) —
    // null/'PENDING'/'CANCELLED'/'CONFIRMED'. Hồ sơ nháp đặt chỗ lúc tạo Onboarding luôn vào "hàng đợi"
    // PENDING (gán ở routes/create.js, đúng chỗ gán processId) — hiện ở tab riêng "🕐 Hồ Sơ Onboarding"
    // (module-hrprofile.js), KHÔNG lẫn vào "Quản Lý Hồ Sơ" cho tới khi HR "Xác Nhận" (lưu hồ sơ thành
    // công lúc đang PENDING -> CONFIRMED + profile.status='ACTIVE' ngay, coi như "đã nhận việc", xem PATCH
    // /by-code/:employeeCode ở routes/employeeProfile.js) hoặc "Hủy" (-> CANCELLED, coi như "không nhận
    // việc"). CẢ 2 trạng thái CONFIRMED/CANCELLED đều GIỮ LẠI hồ sơ — KHÔNG xoá — để vẫn thấy ở tab hàng
    // đợi Onboarding phục vụ báo cáo sau này (xem GET .../onboarding-queue), đồng thời CONFIRMED cũng tự
    // lọt vào "Quản Lý Hồ Sơ" (GET /, filter chỉ loại PENDING/CANCELLED) — 2 màn vẫn tách biệt, hồ sơ chỉ
    // là 1 bản ghi DUY NHẤT hiện ở cả 2 nơi theo đúng vai trò từng màn. Xem cancelOnboardingQueueProfile()
    // dưới đây cho nhánh "Hủy".
    // KHÁC HẲN nút "Hủy Quy Trình" có sẵn ở Nghiệp Vụ Nâng Cao (lib/recordActions.js::cancelHrProcess() +
    // cleanupDraftProfileOnOnboardingClosed() ở routes/records.js) — nút đó XOÁ HẲN hồ sơ DRAFT mồ côi để
    // giải phóng Mã Nhân Viên (hành vi đã có từ trước, có test riêng — test-audit-nhansu-onboarding-
    // contract.js — cố ý GIỮ NGUYÊN không đổi), còn đây là hành động MỚI, RIÊNG, chỉ hủy đúng 1 ứng viên ở
    // hàng đợi mà KHÔNG xoá gì.
    onboardingQueueStatus: null,
    onboardingQueueCancelReason: null, onboardingQueueCancelledAt: null, onboardingQueueCancelledBy: null,
    createdAt: nowVN(), createdBy: 'system',
    updatedAt: nowVN(), updatedBy: 'system'
  };
}

// Gọi khi đặt chỗ 1 hồ sơ DRAFT rỗng lúc tạo Onboarding (routes/create.js) — bọc defaultProfile() +
// ghi luôn 1 dòng lịch sử "tạo mới" (type CREATE) ngay từ đầu, để "Lịch Sử Thay Đổi & Chỉnh Sửa Hồ Sơ"
// không có hồ sơ nào "từ trên trời rơi xuống" không rõ ai/lúc nào tạo.
function createDraftProfileForOnboarding(employeeCode, actorUsername, actorName) {
  const profile = defaultProfile(employeeCode);
  profile.createdBy = actorUsername || 'system';
  profile.updatedBy = actorUsername || 'system';
  profile.profileEditHistory = [{
    id: randomUUID(), type: 'CREATE', changedFields: [],
    by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
    createdAt: nowVN()
  }];
  return profile;
}

// Gọi ngay khi 1 quy trình ONBOARDING được tạo (giai đoạn PRE_BOARDING) — idempotent, không tạo trùng
// nếu hồ sơ đã tồn tại (VD tạo lại Onboarding cho đúng employeeCode cũ do làm sai/huỷ quy trình trước).
function ensureDraftProfile(list, employeeCode, processId, actorUsername) {
  const arr = list || [];
  const existing = findProfile(arr, employeeCode);
  if (existing) return arr;
  arr.push(Object.assign(defaultProfile(employeeCode), {
    processId, createdBy: actorUsername || 'system', updatedBy: actorUsername || 'system'
  }));
  return arr;
}

// Liên kết hồ sơ (đang khoá theo employeeCode) với 1 tài khoản VPDT thật đã được IT tạo — HR/admin gọi
// tay 1 lần (thường ngay sau khi hoàn thành task "Tạo email công ty & tài khoản VPDT"). Sau khi liên
// kết, hồ sơ mới thực sự "self-service xem được" (chính chủ đăng nhập vào xem/sửa) và mới xét được vào
// diện "quản lý trực tiếp xem giới hạn" (isManagerOf cần 1 username thật để đi ngược cây quản lý).
function linkAccount(list, employeeCode, username, actorUsername, users) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự ứng với Mã Nhân Viên này');
  if (profile.username) throw new HttpError(400, 'Hồ sơ này đã liên kết tài khoản VPDT rồi');
  const holder = findProfileByUsername(arr, username);
  if (holder && !(holder.status === 'INACTIVE' && profile.status !== 'INACTIVE' && rehire.samePerson(holder, profile))) throw new HttpError(400, 'Tài khoản VPDT này đã được liên kết với 1 hồ sơ nhân sự khác');
  if (holder) rehire.release(holder, { username: actorUsername }, users); // tái tuyển sang mã khác: dùng lại tài khoản của chính người này
  profile.username = username;
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): linkAccount() ở trên hard-chặn khi profile.username ĐÃ
// có giá trị — đúng cho lần liên kết ĐẦU TIÊN, nhưng KHÔNG có đường nào đổi lại khi 1 nhân viên nghỉ
// việc (bị khoá tài khoản VPDT cũ hoặc IT xoá luôn tài khoản cũ) rồi được tái tuyển (reactivateForRehire()
// ở trên) với 1 tài khoản VPDT MỚI hoàn toàn — hồ sơ vẫn còn trỏ về username CŨ đã chết, không đăng nhập
// xem hồ sơ được, cũng không xét được "quản lý trực tiếp" đúng theo cây tổ chức hiện tại. Hàm RIÊNG này
// (không tái dùng linkAccount()) để bắt buộc phân biệt rõ 2 tình huống nghiệp vụ khác nhau — "liên kết
// lần đầu" vs "đổi tài khoản đã liên kết" — và lưu lại lịch sử đổi (accountRelinkHistory) để tra soát.
function relinkAccount(list, employeeCode, newUsername, actorUsername, actorName) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự ứng với Mã Nhân Viên này');
  if (!profile.username) throw new HttpError(400, 'Hồ sơ này chưa liên kết tài khoản nào — dùng "Liên kết tài khoản" thay vì "Đổi tài khoản"');
  if (profile.username === newUsername) throw new HttpError(400, 'Tài khoản mới phải khác tài khoản đang liên kết hiện tại');
  if (findProfileByUsername(arr, newUsername)) throw new HttpError(400, 'Tài khoản VPDT này đã được liên kết với 1 hồ sơ nhân sự khác');
  const oldUsername = profile.username;
  profile.username = newUsername;
  profile.accountRelinkHistory = profile.accountRelinkHistory || [];
  profile.accountRelinkHistory.push({
    id: randomUUID(), oldUsername, newUsername,
    relinkedAt: nowVN(), relinkedBy: actorUsername || 'system', relinkedByName: actorName || actorUsername || 'system'
  });
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// renameEmployeeCode(list, oldCode, newCode, actorUsername) — (11/2026, theo yêu cầu người dùng: "Do
// upload sai một số hồ sơ có dấu cách và muốn sửa lại... cập nhật lại tài khoản cho nhân sự... muốn sửa
// lại mã hồ sơ để có báo cáo chính xác"). Mã Nhân Viên là ĐỊNH DANH CHÍNH của hồ sơ, được tham chiếu
// NGUYÊN CHUỖI ở rất nhiều collection khác (hợp đồng lao động, chấm công, phép, lương, ca làm/đổi ca,
// quy trình Onboarding/Offboarding...) — hàm này CHỈ đổi field employeeCode của ĐÚNG 1 hồ sơ, KHÔNG tự
// cascade gì (cùng triết lý linkAccount()/relinkAccount() ở trên không tự cascade username) — caller
// (routes/hrUsernameMapping.js) chịu trách nhiệm gọi cascadeEmployeeCodeRename() (lib/catalogRename.js)
// NGAY SAU KHI hàm này đã ghi 'employeeProfiles' thành công.
function renameEmployeeCode(list, oldCode, newCode, actorUsername) {
  const arr = list || [];
  const next = String(newCode || '').trim();
  if (!next) throw new HttpError(400, 'Mã Nhân Viên mới không được để trống');
  if (next.length > 50) throw new HttpError(400, 'Mã Nhân Viên quá dài (tối đa 50 ký tự)');
  const profile = findProfile(arr, oldCode);
  if (!profile) throw new HttpError(404, `Không tìm thấy hồ sơ ứng với Mã Nhân Viên "${oldCode}"`);
  if (profile.employeeCode === next) throw new HttpError(400, 'Mã Nhân Viên mới giống hệt mã hiện tại — chưa đổi gì');
  if (findProfile(arr, next)) throw new HttpError(400, `Mã Nhân Viên "${next}" đã có hồ sơ khác — không thể đổi trùng`);
  profile.employeeCode = next; rehire.renameCode(arr, oldCode, next);
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// Gọi khi 1 quy trình ONBOARDING/OFFBOARDING tự động COMPLETED (xem computeHrProcessProgress() ở
// lib/recordActions.js) — chuyển đúng trạng thái hồ sơ, không đụng tới các trường dữ liệu khác.
// hrProcessItem: bản ghi hrProcesses đã COMPLETED — ONBOARDING tra theo employeeCode, OFFBOARDING tra
// theo employeeUsername (đúng field nào thật sự có giá trị ở đúng loại quy trình, xem chú thích #5 trên).
// Quy trình Onboarding đã chọn "Chấm dứt sau thử việc".
const probationFailed = (item) => (item?.tasks || []).some(t => t.templateId === 15 && t.status === 'DONE' && t.decision === 'TERMINATE');
// Chuyển hồ sơ sang "Đã nghỉ" theo quyết định đó, kể cả khi hồ sơ còn Nháp (chưa bấm Kích Hoạt). null: không có gì để đổi.
function endAfterProbation(list, employeeCode, actorUsername, actorName, users) {
  const profile = findProfile(list || [], employeeCode);
  if (!profile || (profile.status === 'INACTIVE' && !profile.pendingRehire)) return null;
  rehire.activate(list, profile, null, { username: actorUsername, name: actorName }, users);
  profile.status = 'INACTIVE'; profile.workStatusAutoSetLeave = false;
  if (profile.onboardingQueueStatus === 'PENDING') profile.onboardingQueueStatus = 'CONFIRMED';
  profile.profileEditHistory = [...(profile.profileEditHistory || []), { id: randomUUID(), type: 'PROBATION_TERMINATED', changedFields: ['status'], by: actorUsername || 'system', byName: actorName || actorUsername || 'system', detail: 'Quyết định chấm dứt sau thử việc (chuyển "Đã nghỉ")', createdAt: nowVN() }];
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}
// Offboarding hoàn tất và đã tới ngày làm cuối (lib/employmentEnd.js).
function markLeft(profile) { profile.status = 'INACTIVE'; profile.workStatusAutoSetLeave = false; profile.updatedAt = nowVN(); profile.updatedBy = 'system'; }
function applyProcessCompletion(list, hrProcessItem, users) {
  const arr = list || [];
  const profile = hrProcessItem.processType === 'ONBOARDING'
    ? findProfile(arr, hrProcessItem.employeeCode)
    : findProfileByUsername(arr, hrProcessItem.employeeUsername);
  if (!profile) return arr; // hồ sơ có thể chưa tồn tại nếu quy trình tạo trước khi tính năng này ra đời
  if (hrProcessItem.processType === 'ONBOARDING' && probationFailed(hrProcessItem)) return arr; // hồ sơ đã chuyển "Đã nghỉ" lúc ra quyết định
  if (hrProcessItem.processType === 'ONBOARDING') { rehire.activate(arr, profile, hrProcessItem.startDate, null, users); rehire.redate(profile, hrProcessItem); }
  profile.status = hrProcessItem.processType === 'ONBOARDING' ? 'ACTIVE' : 'INACTIVE';
  profile.updatedAt = nowVN(); profile.updatedBy = 'system';
  return arr;
}

// Ảnh 2 (9/2026, theo yêu cầu người dùng) — "Hủy" 1 hồ sơ đang ở hàng đợi Onboarding (tab "🕐 Hồ Sơ
// Onboarding", module-hrprofile.js): coi như KHÔNG tuyển ứng viên này. Hồ sơ VẪN Ở LẠI (không xoá) với
// onboardingQueueStatus='CANCELLED' + lý do, để phục vụ báo cáo "không nhận việc" sau này — route gọi hàm
// này (routes/employeeProfile.js) chịu trách nhiệm cascade huỷ luôn quy trình hrProcesses ONBOARDING đang
// gắn (processId), tái dùng cancelHrProcess() (lib/recordActions.js) — KHÔNG đi qua
// cleanupDraftProfileOnOnboardingClosed() (routes/records.js, hành vi XOÁ hẳn hồ sơ dành riêng cho nút
// "Hủy Quy Trình" ở Nghiệp Vụ Nâng Cao, cố ý giữ nguyên, xem chú thích onboardingQueueStatus ở
// defaultProfile()).
function cancelOnboardingQueueProfile(list, employeeCode, reason, actorUsername, actorName) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự ứng với Mã Nhân Viên này');
  if (profile.onboardingQueueStatus !== 'PENDING') {
    throw new HttpError(400, 'Chỉ hủy được hồ sơ đang ở trạng thái "Chờ xác nhận" trong hàng đợi Onboarding');
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) throw new HttpError(400, 'Vui lòng nhập lý do hủy');
  const reused = profile.status === 'INACTIVE', wait = profile.pendingRehire; rehire.cancelPending(arr, profile);
  profile.onboardingQueueStatus = 'CANCELLED';
  profile.onboardingQueueCancelReason = trimmedReason.slice(0, 500);
  profile.onboardingQueueCancelledAt = nowVN();
  profile.onboardingQueueCancelledBy = actorUsername || 'system';
  profile.profileEditHistory = profile.profileEditHistory || [];
  profile.profileEditHistory.push({
    id: randomUUID(), type: 'ONBOARDING_QUEUE_CANCEL', changedFields: [],
    by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
    detail: `Hủy hồ sơ Onboarding (không tuyển) — Lý do: ${profile.onboardingQueueCancelReason}`,
    createdAt: nowVN()
  });
  // Hồ sơ cũ dùng lại để tái tuyển: về đúng như trước khi lập quy trình, vẫn là hồ sơ đã nghỉ trong Quản Lý Hồ Sơ.
  if (reused) { profile.onboardingQueueStatus = null; if (wait) profile.processId = wait.prevProcessId ?? null; }
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// isCancelledQueuePlaceholder() (12/2026, theo yêu cầu TRỰC TIẾP người dùng — "mã này chưa thực sự có ai
// dùng mà", báo cáo thật kèm ảnh chụp "🔄 Đồng Bộ Hồ Sơ Nháp" chặn nhầm BL3900 dù panel "♻️ Mã Đã Giải
// Phóng" xác nhận đang trống): 1 hồ sơ Nháp bị Huỷ qua "✖ Hủy" ở tab "🕐 Hồ Sơ Onboarding" (xem
// cancelOnboardingQueueProfile() ngay trên) KHÔNG bị xoá — chỉ còn là "mẩu ghi chú báo cáo" (DRAFT, chưa
// liên kết tài khoản, onboardingQueueStatus=CANCELLED) — KHÔNG phải 1 nhân viên thật đang/từng giữ mã.
// TÁCH RA hàm dùng chung (TRƯỚC ĐÂY khai báo trùng lặp ở 2 nơi — lib/hrProcessOnboardingCreate.js và
// routes/employeeProfile.js — và BỊ BỎ SÓT hẳn ở 1 nơi THỨ 3 cũng cần: syncDraftProfileOnOnboardingEdited()/
// routes/records.js, dẫn tới "🔄 Đồng Bộ Hồ Sơ Nháp" vẫn coi mẩu ghi chú này là "dữ liệu thật của người
// khác" và chặn nhầm — đúng lỗi vừa phát hiện). Dùng CHUNG 1 định nghĩa DUY NHẤT từ nay để tránh lệch pha
// giữa các nơi kiểm tra "mã này có thật sự đang được giữ hay không".
function isCancelledQueuePlaceholder(profile) {
  return !!profile && profile.status === 'DRAFT' && !profile.username && profile.onboardingQueueStatus === 'CANCELLED';
}

// terminateProbationProfile() — (11/2026, "✏️ Chấm Dứt Thử Việc" MỚI, theo yêu cầu TRỰC TIẾP người dùng
// xác nhận qua AskUserQuestion) — chuyển TRỰC TIẾP hồ sơ sang INACTIVE ("Đã nghỉ"), KHÁC HẲN
// assertValidManualStatusTransition() (cố ý khoá cứng ACTIVE/DRAFT -> INACTIVE tay — INACTIVE bình thường
// CHỈ đạt được qua Offboarding hoàn tất, đòi hỏi 1 tài khoản VPDT đã cấp) vì người đang thử việc CÓ THỂ
// CHƯA TỪNG có tài khoản VPDT (IT chưa kịp cấp/không cần cấp nếu bị loại ngay giữa thử việc) — không thể
// bắt đi qua Offboarding thông thường. Route gọi hàm này (routes/records.js POST /laborContracts/:id/
// terminate-probation) chịu trách nhiệm cascade đóng hợp đồng Thử Việc (terminateProbationContract(),
// lib/laborContract.js) + huỷ quy trình Onboarding liên kết nếu còn IN_PROGRESS — hàm NÀY chỉ đổi ĐÚNG
// hồ sơ, không động tới 2 collection khác (đúng nguyên tắc tách bạch, cùng khuôn
// cancelOnboardingQueueProfile() ở trên).
function terminateProbationProfile(list, employeeCode, reason, actorUsername, actorName) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự ứng với Mã Nhân Viên này');
  if (!['ACTIVE', 'ON_LEAVE'].includes(profile.status)) {
    throw new HttpError(409, 'Chỉ áp dụng cho hồ sơ đang "Đang làm việc"/"Nghỉ dài hạn" (đang trong thời gian thử việc) — hồ sơ đã nghỉ việc/chưa hoàn tất Onboarding không áp dụng được');
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) throw new HttpError(400, 'Vui lòng nhập lý do chấm dứt thử việc');
  profile.status = 'INACTIVE';
  profile.workStatusAutoSetLeave = false;
  profile.profileEditHistory = profile.profileEditHistory || [];
  profile.profileEditHistory.push({
    id: randomUUID(), type: 'PROBATION_TERMINATED', changedFields: ['status'],
    by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
    detail: `Chấm dứt thử việc (chuyển "Đã nghỉ") — Lý do: ${trimmedReason.slice(0, 500)}`,
    createdAt: nowVN()
  });
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// LỖI THẬT đã vá (báo cáo người dùng 12/2026, "hợp đồng Đã chấm dứt nhưng hồ sơ vẫn Đang làm việc, Tái
// Tuyển tra theo CCCD không tìm thấy"): khi HR chuyển TAY 1 hợp đồng ACTIVE sang TERMINATED/EXPIRED (POST
// /laborContracts/:id/status, routes/records.js — KHÁC HẲN applyProcessCompletion() ở Offboarding hoàn
// tất VÀ terminateProbationProfile() ở "Chấm Dứt Thử Việc" ngay trên, cả 2 đều CÓ cascade sang hồ sơ),
// route đó trước đây CHỈ đổi laborContracts.status, không hề đụng employeeProfiles — hồ sơ kẹt vĩnh viễn
// ở "Đang làm việc" dù hợp đồng đã đóng, và searchInactiveProfilesForRehire() (chỉ lọc status==='INACTIVE')
// không bao giờ tìm thấy để Tái Tuyển. Hàm NÀY chỉ cascade ĐÚNG hồ sơ sang "Đã nghỉ" — KHÔNG throw nếu hồ
// sơ không tồn tại/đã INACTIVE/còn DRAFT (hiệu ứng phụ tự động của việc đổi trạng thái hợp đồng, không
// được làm hỏng/chặn thao tác CHÍNH mà route gọi hàm này đang thực hiện).
function terminateProfileOnContractEnd(list, employeeCode, detail, actorUsername, actorName) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile || !['ACTIVE', 'ON_LEAVE'].includes(profile.status)) return null;
  profile.status = 'INACTIVE';
  profile.workStatusAutoSetLeave = false;
  profile.profileEditHistory = profile.profileEditHistory || [];
  profile.profileEditHistory.push({
    id: randomUUID(), type: 'CONTRACT_TERMINATED', changedFields: ['status'],
    by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
    detail, createdAt: nowVN()
  });
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// HR/admin tạo tay 1 hồ sơ MỚI cho nhân viên đã có sẵn (đã đang làm việc thật, chỉ chưa có hồ sơ trong hệ
// thống vì chưa từng qua quy trình Onboarding) — KHÁC ensureDraftProfile() (chỉ tạo DRAFT rỗng lúc bắt đầu
// Onboarding cho nhân viên MỚI). Mặc định status ACTIVE luôn (không qua DRAFT) vì đây là hồ sơ hồi tố cho
// người đang làm việc, không có quy trình Onboarding nào sẽ "hoàn tất" để tự chuyển ACTIVE giúp.
// username tuỳ chọn — HR có thể tạo hồ sơ trước rồi liên kết tài khoản VPDT sau (linkAccount()) như luồng
// Onboarding, hoặc liên kết luôn nếu đã biết đúng tài khoản; caller (route) chịu trách nhiệm xác nhận
// username thật sự là 1 tài khoản VPDT đang hoạt động TRƯỚC khi gọi hàm này (cùng cách /link-account làm).
// employeeCode: TUỲ CHỌN từ 9/2026 — để trống thì tự sinh (generateEmployeeCode(), tiền tố "BL") ngay
// TRONG hàm này (gọi trong đúng withLockedAppDataValue('employeeProfiles', ...) của caller nên vẫn khoá
// đúng, không trùng khi 2 request/2 dòng import hàng loạt chạm cùng lúc). Vẫn cho phép gõ tay 1 mã khác
// (VD nhân viên cũ đã có mã theo hệ thống HR khác từ trước, hoặc luồng Tái Tuyển muốn GIỮ NGUYÊN đúng mã
// cũ — xem reactivateForRehire() bên dưới).

// normalizeNationalIdForMatch() — (11/2026, báo cáo người dùng: "tôi đã thử cccd của 1 nhân sự nhưng
// không ra" ở "🔍 Kiểm Tra Nhân Sự Cũ" lúc tạo Onboarding) — applyProfileEdit() (case 'nationalId') CHỈ
// bắt buộc đúng 12 số KHÔNG dấu cách/gạch ngang cho dữ liệu ghi MỚI (quy tắc thêm từ 11/2026), nhưng hồ
// sơ CŨ tạo TRƯỚC thời điểm đó (tạo tay/import Excel giai đoạn trước, khi applyProfileEdit() case này
// còn `default:` chỉ trim+cắt 300 ký tự, không kiểm định dạng) có thể vẫn đang lưu kèm dấu cách/gạch
// ngang (VD dán từ file scan "001 234 567 890" hoặc "001-234-567-890"). So khớp CHẶT TUYỆT ĐỐI
// (`p.nationalId !== nid`, không qua hàm này) sẽ bỏ sót NHỮNG trường hợp CHỈ khác nhau ở dấu cách/gạch
// ngang thuần tuý — CHỈ bỏ ký tự PHÂN CÁCH (khoảng trắng/gạch ngang/chấm), TUYỆT ĐỐI KHÔNG đụng tới chữ
// số (không bỏ số 0 đầu — "001..." và "1..." LÀ 2 SỐ KHÁC NHAU, không phải cùng 1 số có đệm 0). Dùng
// CHUNG cho cả searchInactiveProfilesForRehire() (Tái Tuyển) lẫn assertNationalIdNotDuplicated() (chặn
// trùng lúc tạo/sửa) — cùng 1 khái niệm "có phải CÙNG 1 số CCCD/CMND hay không", không nên lệch nhau.
function normalizeNationalIdForMatch(s) {
  return String(s || '').replace(/[\s.\-]/g, '').trim();
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): việc chặn trùng CCCD/CMND trước đây
// chỉ nằm NỘI TUYẾN trong createManualProfile() — 2 đường GHI còn lại của hồ sơ đi vòng hoàn toàn:
// PATCH /api/hr-profile/by-code/:code (HR sửa hồ sơ đã có) và dòng import Excel chọn "Ghi đè thông tin"
// (updateProfileFromImport()). Chỉ cần tạo hồ sơ với CCCD trống rồi PATCH lại đúng CCCD của người khác
// là có ngay 2 hồ sơ (kể cả 2 hồ sơ ACTIVE) cùng 1 CCCD — đúng tình huống mà bản vá lúc TẠO định chặn.
// Tách thành hàm dùng chung, gọi ở CẢ 3 điểm ghi. exceptEmployeeCode: mã hồ sơ ĐANG được sửa (loại trừ
// chính nó khỏi phép so trùng — sửa hồ sơ mà giữ nguyên CCCD cũ không phải là trùng).
//
// LỖI ĐÃ VÁ (đợt re-audit lần 3, mức Trung Bình-Cao): actor CHỈ có canCreateProfiles() (hrProfileCreate,
// KHÔNG có canFullViewProfiles()/canEditProfiles() — route POST /api/hr-profile chỉ đòi requireProfileCreate)
// trước đây nhận NGUYÊN VĂN employeeCode + trạng thái INACTIVE của người khác qua thông báo 409 này, dù
// bị cấm xem danh sách/chi tiết hồ sơ (GET /by-code/:code đã chặn đúng qua getProfileForViewer() —
// route NÀY là kẽ hở riêng). canViewFull (bắt buộc truyền, không có mặc định — buộc mọi điểm gọi MỚI
// phải cân nhắc đúng) = true khi actor có canFullViewProfiles()/canEditProfiles() — luôn giữ nguyên
// thông báo đầy đủ. canViewFull = false CHỈ hạ chi tiết khi dup.status KHÁC 'INACTIVE' (ACTIVE) — hồ sơ
// INACTIVE trùng CCCD đã được chủ đích lộ employeeCode/tên/dept/DOB CHO ĐÚNG permission tier này qua
// GET /api/hr-profile/search-inactive (requireProfileCreateOrEdit, searchInactiveProfilesForRehire())
// — không phải lỗ hổng MỚI, giữ nguyên thông báo đầy đủ cho nhánh đó để không đổi hành vi "Kiểm Tra Nhân
// Sự Cũ"/Tái Tuyển đã có.
function assertNationalIdNotDuplicated(list, rawNationalId, exceptEmployeeCode, canViewFull) {
  const nationalId = String(rawNationalId || '').trim();
  if (!nationalId) return;
  const normalizedTarget = normalizeNationalIdForMatch(nationalId);
  const self = exceptEmployeeCode ? findProfile(list || [], exceptEmployeeCode) : null; // các mã khác của chính người này (tái tuyển sang công ty khác) thì không phải trùng
  const dups = (list || []).filter(p => normalizeNationalIdForMatch(p.nationalId) === normalizedTarget && p.employeeCode !== exceptEmployeeCode && !rehire.samePerson(p, self));
  const dup = dups.find(p => ['ACTIVE', 'ON_LEAVE'].includes(p.status)) || dups.find(p => p.status === 'INACTIVE' && !rehire.isMoved(list, p)) || dups[0];
  if (!dup) return;
  if (!canViewFull && dup.status !== 'INACTIVE') {
    throw new HttpError(409, `CCCD/CMND "${nationalId}" đã tồn tại trong hệ thống — vui lòng liên hệ bộ phận Nhân Sự có quyền xem hồ sơ để xác minh trước khi tạo mới.`);
  }
  throw Object.assign(new HttpError(409, `CCCD/CMND "${nationalId}" đã có hồ sơ [${dup.employeeCode}]${dup.status === 'INACTIVE' ? ' (ĐÃ NGHỈ VIỆC — dùng chức năng "Kiểm Tra Nhân Sự Cũ"/Tái Tuyển thay vì tạo mới)' : ''} — vui lòng kiểm tra lại, mỗi người chỉ được có 1 hồ sơ nhân sự duy nhất`), dup.status === 'INACTIVE' ? { rehireCode: dup.employeeCode } : {});
}

function createManualProfile(list, payload, actorUsername, actorName, options) {
  const arr = list || [];
  const rawEmployeeCode = String(payload?.employeeCode || '').trim();
  const employeeCode = rawEmployeeCode || generateEmployeeCode(arr);
  if (employeeCode.length > 50) throw new HttpError(400, 'Mã Nhân Viên quá dài (tối đa 50 ký tự)');
  if (findProfile(arr, employeeCode)) {
    throw new HttpError(400, `Mã Nhân Viên "${employeeCode}" đã có hồ sơ — vui lòng vào "Chi tiết" để sửa thay vì tạo mới`);
  }
  let username = payload?.username ? String(payload.username).trim() : null;
  if (username && findProfileByUsername(arr, username)) {
    throw new HttpError(400, 'Tài khoản VPDT này đã được liên kết với 1 hồ sơ nhân sự khác');
  }
  // Tự động liên kết tài khoản VPDT (11/2026, theo yêu cầu người dùng: "mở rộng cho cả 2 trường hợp" —
  // trước đây CHỈ áp dụng lúc Nhập Excel Hồ Sơ Nhân Sự, nay áp dụng CẢ tạo hồ sơ tay "➕ Tạo Hồ Sơ Mới")
  // — CHỈ khi payload không tự gõ username (không ghi đè lựa chọn người dùng), dùng chung ĐÚNG 1 logic
  // khớp với Nhập Excel (findAutoLinkableAccount()). options.users do CALLER truyền vào (appData.users) —
  // không bắt buộc (nơi gọi cũ chưa truyền vẫn chạy bình thường, chỉ đơn thuần không tự liên kết được).
  if (!username) {
    const autoMatchUsername = findAutoLinkableAccount(employeeCode, options?.users, arr);
    if (autoMatchUsername) username = autoMatchUsername;
  }
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao): "Kiểm Tra Nhân Sự Cũ" (searchInactiveProfilesForRehire(),
  // GET /api/hr-profile/search-inactive) trước đây CHỈ LÀ GỢI Ý — HR tự tra cứu CCCD/CMND trước khi tạo,
  // nhưng KHÔNG có gì chặn thật sự nếu bỏ qua bước tra cứu (vô ý, hoặc cố ý bỏ qua để tạo nhanh) — tạo
  // được 2 hồ sơ (kể cả 2 hồ sơ ACTIVE) cùng 1 CCCD/CMND, hoặc tạo hồ sơ MỚI trùng CCCD với 1 hồ sơ
  // INACTIVE đáng lẽ phải đi qua reactivateForRehire() (giữ nguyên lịch sử cũ) thay vì tạo hồ sơ mới mất
  // hết lịch sử. Chặn CỨNG ở đây (áp dụng cho CẢ 2 lối tạo — form tay lẫn Excel import hàng loạt, vì cả
  // 2 đều gọi chung hàm này) khi CCCD/CMND đã có ở BẤT KỲ hồ sơ nào khác (ACTIVE lẫn INACTIVE — hồ sơ
  // INACTIVE trùng CCCD nghĩa là phải Tái Tuyển, không phải tạo mới).
  assertNationalIdNotDuplicated(arr, payload?.nationalId, null, !!options?.canViewFull);
  const profile = defaultProfile(employeeCode);
  profile.status = 'ACTIVE';
  profile.username = username;
  profile.createdBy = actorUsername || 'system';
  profile.updatedBy = actorUsername || 'system';
  // skipHistory: true — điền dữ liệu payload ban đầu là 1 phần của "tạo mới" (ghi CREATE riêng ngay
  // dưới đây), không phải 1 lượt "sửa" cần liệt kê từng field trong profileEditHistory.
  // options (10/2026, mẫu Excel 90 trường) — forward NGUYÊN object (không chỉ 2 field employmentTypes/
  // workSchedules như trước) để applyProfileEdit() nhận đủ legalEntities/specialLaborStatuses/
  // currentWorkStatusDetails/nationalIdIssuePlaces CALLER truyền vào — thiếu bước này các catalog mới sẽ
  // bị rơi về fallback Set cứng dù CALLER đã đọc đúng danh mục thật.
  applyProfileEdit(profile, payload, [...SELF_EDITABLE_FIELDS, ...HR_ONLY_EDITABLE_FIELDS], actorUsername, actorName, {
    ...(options || {}), skipHistory: true
  });
  profile.profileEditHistory = [{
    id: randomUUID(), type: 'CREATE', changedFields: [],
    by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
    createdAt: nowVN()
  }];
  arr.push(profile);
  return profile;
}

// Ghi đè thông tin 1 hồ sơ ĐÃ CÓ từ 1 dòng import Excel trùng Mã Nhân Viên (đợt 10/2026, người dùng chọn
// "Ghi đè thông tin" thay vì "Bỏ qua" ở bước xem trước — xem confirmHrpfImport() ở module-hrprofile.js).
// Dùng lại ĐÚNG applyProfileEdit() (không viết lại logic validate riêng) — CHỈ đụng tới các field mà
// import Excel thu thập được (khớp rowToPreviewItem() ở lib/employeeProfileImport.js: dateOfBirth/
// gender/nationalId/permanentAddress/currentAddress/personalEmail/emergencyContact*/bankAccountNo/
// bankName/socialInsuranceNo/taxCode) — KHÔNG bao giờ đụng employeeCode/username/status/dependents/
// education/chức vụ hay bất kỳ field nào khác của hồ sơ đang có (payload từ Excel không chứa các field
// đó nên applyProfileEdit() tự bỏ qua, đúng cơ chế "chỉ field có mặt trong payload mới bị đổi").
function updateProfileFromImport(list, employeeCode, payload, actorUsername, actorName, options) {
  const arr = list || [];
  const profile = findProfile(arr, String(employeeCode || '').trim());
  if (!profile) throw new HttpError(404, `Không tìm thấy hồ sơ ứng với Mã Nhân Viên "${employeeCode}" để ghi đè`);
  // Chặn trùng CCCD/CMND y hệt lối tạo mới (loại trừ chính hồ sơ đang ghi đè) — xem
  // assertNationalIdNotDuplicated() ở trên. canViewFull=true: hàm này CHỈ được gọi khi actor đã có
  // canEditProfiles() thật (routes/employeeProfile.js chặn action='overwrite' nếu thiếu quyền này
  // TRƯỚC KHI gọi tới đây) — không phải kẽ hở hrProfileCreate-only.
  if (payload && 'nationalId' in payload) assertNationalIdNotDuplicated(arr, payload.nationalId, profile.employeeCode, true);
  // options (10/2026, mẫu Excel 90 trường) — CALLER (routes/employeeProfile.js) truyền đúng danh mục
  // THẬT (employmentTypes/workSchedules/legalEntities/specialLaborStatuses/currentWorkStatusDetails/
  // nationalIdIssuePlaces) để applyProfileEdit() đối chiếu enum ĐÚNG, không rơi về fallback Set cứng.
  if (payload && !payload.fullName) { const { fullName, ...rest } = payload; payload = rest; } // mẫu cũ không có cột Họ Và Tên, hoặc để trống: giữ họ tên đang có
  applyProfileEdit(profile, payload, [...SELF_EDITABLE_FIELDS, ...HR_ONLY_EDITABLE_FIELDS], actorUsername, actorName, options || {});
  return profile;
}

// ===== Tái Tuyển (9/2026, theo yêu cầu người dùng) =====
// Tìm hồ sơ ĐÃ NGHỈ VIỆC (INACTIVE) theo CCCD/CMND + Ngày sinh — đối chiếu nhân thân, KHÔNG theo
// employeeCode (nhân viên tái tuyển không nhớ/không cần biết mã cũ). Khớp field nào có nhập field đó
// (cả 2 -> phải khớp CẢ 2; chỉ 1 -> khớp đúng field đó là đủ) — vẫn có thể trả về NHIỀU kết quả (VD chỉ
// gõ ngày sinh, trùng ngày với người khác), HR tự chọn đúng người trong danh sách trả về.
function searchInactiveProfilesForRehire(list, nationalId, dateOfBirth) {
  const nid = normalizeNationalIdForMatch(nationalId);
  const dob = String(dateOfBirth || '').trim();
  if (!nid && !dob) return [];
  return (list || []).filter(p => {
    if (p.status !== 'INACTIVE' || rehire.isMoved(list, p)) return false;
    if (nid && normalizeNationalIdForMatch(p.nationalId) !== nid) return false;
    if (dob && p.dateOfBirth !== dob) return false;
    return true;
  });
}

// Kích hoạt lại hồ sơ INACTIVE cho đợt làm việc MỚI — KHÁC HẲN assertValidManualStatusTransition() (cố ý
// khoá cứng, không cho đổi tay INACTIVE) vì đây là 1 nghiệp vụ RIÊNG có chủ đích rõ ràng (không phải sửa
// nhầm trạng thái), luôn ghi lại lịch sử tái tuyển (rehireHistory[] — gộp vào khối "Lịch Sử Nhân Sự"
// cùng chức vụ/hợp đồng/chỉnh sửa hồ sơ ở client, xem module-hrprofile.js). employeeCode + TOÀN BỘ dữ
// liệu/lịch sử CŨ giữ NGUYÊN (đã xác nhận với người dùng: giữ mã cũ, không cấp mã mới) — chỉ đổi status
// + ghi thêm 1 dòng lịch sử, KHÔNG xoá/reset field nào khác. Mốc "Ngày bắt đầu làm việc lại" KHÔNG lưu
// thành field riêng trên hồ sơ (đã xác nhận: tính thâm niên theo Ngày hiệu lực hợp đồng lao động MỚI sẽ
// tạo, không phải field riêng ở đây) — chỉ lưu lại trong rehireHistory để tra soát.
function reactivateForRehire(list, employeeCode, newStartDate, actorUsername, actorName, leftOn) {
  const arr = list || [];
  const profile = findProfile(arr, employeeCode);
  if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự');
  if (profile.status !== 'INACTIVE') {
    throw new HttpError(400, 'Chỉ tái tuyển được hồ sơ đang ở trạng thái "Đã nghỉ việc"');
  }
  const startDate = String(newStartDate || '').trim();
  if (!startDate || Number.isNaN(new Date(startDate).getTime())) {
    throw new HttpError(400, 'Vui lòng nhập Ngày bắt đầu làm việc lại hợp lệ');
  }
  const left = typeof leftOn === 'function' ? leftOn(profile) : leftOn;
  if (left && startDate.slice(0, 10) < left) throw new HttpError(400, `Ngày vào làm lại không được trước ngày nghỉ việc ${left.split('-').reverse().join('/')}`);
  profile.status = 'ACTIVE'; if (profile.onboardingQueueStatus === 'CANCELLED') profile.onboardingQueueStatus = null;
  profile.rehireHistory = profile.rehireHistory || [];
  profile.rehireHistory.push({
    id: randomUUID(), newStartDate: startDate,
    rehiredAt: nowVN(), rehiredBy: actorUsername || 'system', rehiredByName: actorName || actorUsername || 'system'
  });
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername || 'system';
  return profile;
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026, "dữ liệu nhạy cảm nhân sự"): Hồ Sơ Nhân Sự/Hợp Đồng Lao
// Động/Lương là 3 mảng dữ liệu người dùng xác nhận muốn CHẶN HẲN quyền admin mặc định — admin KHÔNG còn
// tự động xem/quản lý được chỉ vì có cờ `admin`, phải được cấp RIÊNG đúng quyền cụ thể (hrProfileManage/
// hrProfileFullView/hrProfileEdit/hrContractManage/hrPayrollManage/hrPayrollApprove...) như bất kỳ tài
// khoản thường nào khác — KHÁC với mọi module còn lại trong hệ thống (admin vẫn bypass bình thường ở nơi
// khác, đây là 3 NGOẠI LỆ CÓ CHỦ ĐÍCH). Xem thêm lib/laborContract.js::canManageContracts()/
// lib/payroll.js::canManagePayroll()/canApprovePayroll() (2 module còn lại áp dụng cùng nguyên tắc).
// LỖI ĐÃ VÁ (đợt audit v25.51→v25.63): nhánh hrProfileManage/hrProfileFullView/hrProfileEdit
// KHÔNG re-check Mục 0 (hrProfileManageTab) như client đã làm (module-hrprofile.js
// hrpfCanManageTab) — cùng lớp lỗ hổng đã vá cho Công & Phép (canSeeHacManageAll). Admin tắt
// tab "Hồ Sơ Nhân Sự" cho 1 user nhưng còn giữ 1 trong 3 quyền trên thì user đó gọi thẳng
// GET /api/data vẫn đọc được TOÀN BỘ hồ sơ nhân sự công ty dù menu đã ẩn.
// hasAdminProfileAccess() (11/2026, LỖI ĐÃ VÁ — rà soát theo yêu cầu người dùng sau đợt thêm field
// transfers/báo cáo mới): ĐÚNG phần "admin/HR thật" của canViewFullProfile() ở dưới, KHÔNG gồm nhánh tự
// xem chính mình — tách riêng vì canViewFullProfile() còn dùng CHO MỤC ĐÍCH KHÁC (fileAuthz.js — ai tải
// được file đính kèm hồ sơ, ở đó self access là ĐÚNG ý — chính chủ tải được file CCCD/bằng cấp của mình),
// còn getProfileForViewer() dưới đây cần phân biệt RÕ 2 trường hợp vì tự xem chính mình phải đi qua lớp
// lọc selfVisibleFields (GET /me), không phải trả nguyên profile như admin thật.
// classifyOnboardingQueueBypassActor() (11/2026, theo yêu cầu người dùng "tuyển dụng sửa được hồ sơ
// Onboarding trước khi active, CCCD/BHXH/MST/tài khoản ngân hàng"): tách RIÊNG khỏi hasAdminProfileAccess()
// để dùng lại được CHO CẢ đường ĐỌC (GET /by-code, /by-username) lẫn đường SỬA (PATCH /by-code) mà không
// trộn lẫn với khái niệm "có quyền Hồ Sơ Nhân Sự thật" (hrProfileManage/FullView/Edit) — PATCH cần phân
// biệt hrProfileFullView (CHỈ xem, không được sửa) khỏi hrProfileEdit/hrProfileManage (sửa được), trong khi
// GET coi cả 3 quyền đó là "đã có đủ, không cần bypass". Vì vậy hàm này CHỈ xét đúng 2 điều kiện: hồ sơ còn
// đang PENDING (chưa "Xác Nhận"/active) + user có 1 trong 2 quyền Onboarding — KHÔNG tự xét "đã có quyền
// Hồ Sơ Nhân Sự thật chưa", để nguyên trách nhiệm đó cho nơi gọi (routes/employeeProfile.js).
// 2 tầng: 'PROCESS_MANAGER' (quyền MỚI hrOnboardingProcessManage, "Toàn Quyền Thao Tác Quy Trình
// Onboarding") sửa/xem được RỘNG hơn (thêm CCCD/BHXH/MST/tài khoản ngân hàng — giấy tờ onboarding cơ bản),
// 'BASE' (hrOnboardingManage cũ) giữ NGUYÊN phạm vi hẹp đã audit trước đây (re-audit lần 7) — KHÔNG mở
// rộng thêm cho actor chỉ có BASE, tránh âm thầm nới quyền cho những người chỉ được cấp hrOnboardingManage
// với kỳ vọng cũ. Ưu tiên PROCESS_MANAGER nếu user có cả 2 (quyền mạnh hơn quyết định phạm vi field).
function classifyOnboardingQueueBypassActor(user, profile) {
  if (profile?.onboardingQueueStatus !== 'PENDING') return null;
  if (user?.perms?.hrOnboardingProcessManage) return 'PROCESS_MANAGER';
  if (user?.perms?.hrOnboardingManage) return 'BASE';
  return null;
}
// resolveOnboardingQueueBypassTier() — biến thể DÀNH RIÊNG cho đường ĐỌC: chỉ trả về tier khi user THỰC SỰ
// cần đến đường bypass này (chưa có sẵn quyền Hồ Sơ Nhân Sự thật nào khác đã đủ để xem toàn bộ) — dùng để
// GET /by-code, /by-username quyết định có cần redactFieldsForOnboardingQueueActor() lại response hay
// không. KHÔNG dùng hàm này cho PATCH (xem chú thích classifyOnboardingQueueBypassActor() ở trên).
function resolveOnboardingQueueBypassTier(user, profile) {
  const hasRealFullAccess = !!(((user?.perms?.hrProfileManage || user?.perms?.hrProfileFullView || user?.perms?.hrProfileEdit)
    && hasModuleAccessServer(user, 'hrProfileManageTab')));
  if (hasRealFullAccess) return null;
  return classifyOnboardingQueueBypassActor(user, profile);
}
function hasAdminProfileAccess(user, profile) {
  return !!(((user?.perms?.hrProfileManage || user?.perms?.hrProfileFullView || user?.perms?.hrProfileEdit)
      && hasModuleAccessServer(user, 'hrProfileManageTab'))
    // Ảnh 2 (9/2026): người chỉ có hrOnboardingManage (KHÔNG có bất kỳ quyền Hồ Sơ Nhân Sự nào) vẫn cần mở
    // được ĐÚNG hồ sơ đang ở hàng đợi (PENDING) để bấm "Xác Nhận" -> sửa tiếp thông tin ứng viên — KHÔNG
    // mở rộng thêm cho hồ sơ đã tốt nghiệp khỏi hàng đợi (onboardingQueueStatus null) hay đã CANCELLED.
    // (11/2026) Nay CŨNG đúng cho hrOnboardingProcessManage — xem classifyOnboardingQueueBypassActor().
    || !!classifyOnboardingQueueBypassActor(user, profile));
}
function canViewFullProfile(user, profile) {
  return !!(hasAdminProfileAccess(user, profile) || (profile.username && user.username === profile.username));
}
function canViewLimitedProfile(user, profile, allUsers) {
  if (canViewFullProfile(user, profile)) return true;
  if (!profile.username) return false; // chưa liên kết tài khoản -> chưa xác định được "quản lý trực tiếp"
  if (!user?.perms?.hrProfileView) return false;
  return isManagerOf(user.username, profile.username, allUsers);
}
function canManageProfiles(user) {
  return !!user?.perms?.hrProfileManage;
}

// ===== Phân quyền chi tiết Tạo/Xem/Sửa (9/2026, theo yêu cầu người dùng) =====
// TRƯỚC ĐÂY chỉ có 1 quyền PHẲNG "hrProfileManage" (= xem+sửa+tạo+liên kết TK+đổi trạng thái, tất cả
// hoặc không gì cả) — không tách được VD "chỉ nhập liệu tạo hồ sơ, không xem/sửa được hồ sơ người khác".
// Thêm 3 quyền RIÊNG có thể kết hợp tự do (admin tick trong 1 box nhỏ riêng, xem systemSection.html):
//   hrProfileCreate   — CHỈ tạo hồ sơ mới (tay + Excel hàng loạt) + tra cứu "Kiểm Tra Nhân Sự Cũ"
//                       (task Tái Tuyển) để tránh tạo trùng — KHÔNG tự động xem được danh sách/chi tiết
//                       hồ sơ người khác.
//   hrProfileFullView — xem TOÀN BỘ hồ sơ (danh sách + chi tiết đầy đủ, không giới hạn như quản lý trực
//                       tiếp) nhưng KHÔNG sửa được gì.
//   hrProfileEdit     — sửa được hồ sơ đã có (kéo theo xem được, không sửa được cái mình chưa thấy) +
//                       các thao tác "quản lý" khác (đổi trạng thái tay, liên kết tài khoản, gán chức
//                       vụ, tái tuyển) — nhưng KHÔNG tự tạo hồ sơ MỚI nếu không có hrProfileCreate.
// hrProfileManage GIỮ NGUYÊN ý nghĩa cũ (= có ĐỦ CẢ 3 quyền trên, tương thích ngược 100% với tài khoản
// đã cấu hình sẵn trước đây — không cần migrate dữ liệu quyền nào).
function canCreateProfiles(user) {
  return !!(user?.perms?.hrProfileManage || user?.perms?.hrProfileCreate);
}
function canEditProfiles(user) {
  return !!(user?.perms?.hrProfileManage || user?.perms?.hrProfileEdit);
}
// Sửa được thì đương nhiên xem được (không sửa được cái mình không thấy) — hrProfileCreate KHÔNG kéo
// theo xem toàn bộ (đúng thiết kế "chỉ nhập liệu", xem chú thích ở trên) — muốn cả tạo LẪN xem thì admin
// tick CẢ 2 ô, không tự động gộp.
function canFullViewProfiles(user) {
  return !!(user?.perms?.hrProfileManage || user?.perms?.hrProfileFullView || user?.perms?.hrProfileEdit);
}

// Gán/đổi chức vụ hiện tại của 1 hồ sơ — LUÔN chọn từ 1 node POSITION có thật trong bản Cơ Cấu Tổ Chức
// ĐANG ÁP DỤNG (orgChartVersion, xem getAppliedVersion() ở lib/orgChart.js), không nhận chuỗi gõ tự do.
// Mỗi lần gọi ghi thêm 1 dòng vào positionHistory[] (kể cả lần gán ĐẦU TIÊN — chính là mốc bắt đầu của
// "lịch sử thăng chức/điều chuyển" mà người dùng yêu cầu theo dõi xuyên suốt hồ sơ). Trả về
// { jobTitle, dept, posType } (giá trị MỚI) để caller (route) biết cần đồng bộ gì sang DB.users nếu hồ sơ
// đã liên kết tài khoản — hàm này CHỈ mutate profile, KHÔNG động vào users (route lo phần đó, khác
// collection). posType ('HO'/'STORE') là TUỲ CHỌN trên node (xem lib/orgChart.js) — trả về null nếu node
// chưa gán, caller khi đó KHÔNG đồng bộ posType xuống tài khoản (giữ nguyên giá trị hiện có, không ghi
// đè bằng null — xem routes/employeeProfile.js).
// fileUrl/fileName ("Quyết định" đính kèm, TUỲ CHỌN) — bổ sung theo yêu cầu người dùng: mỗi lần gán/đổi
// chức vụ nên có văn bản quyết định gắn kèm để tra soát lịch sử sau này, cùng khuôn "Quyết định" ở
// lib/laborContract.js::addAmendment(). Mặc định null để không phá vỡ lượt gọi tự động lúc Onboarding
// hoàn tất (routes/employeeProfile.js dòng ~322 — gán vị trí lần đầu, không có ngữ cảnh "quyết định" nào
// để đính kèm) — chỉ route "gán/đổi chức vụ" thủ công (set-position) truyền tham số này.
// LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "người xử lý hồ sơ nhân sự không gán được chức danh của
// họ trong hồ sơ, đây là bug, chỉ cần quyền xử lý hồ sơ là đủ"): trước đây CHẶN CỨNG (403) việc actor tự
// gán/đổi chức vụ CHÍNH THỨC (và Vị Trí Kiêm Nhiệm) cho CHÍNH hồ sơ đã liên kết tài khoản của mình (xem
// assertNotSelfAssigningPosition(), thêm ở re-audit lần 5 để chặn 1 nhân viên tự đổi chức vụ mình lên vị
// trí cao hơn nhằm tự đủ điều kiện duyệt phê duyệt "Theo vị trí" — resolvePositionApprovers(),
// lib/positionApprovers.js). Người dùng xác nhận rõ ràng (sau khi được nêu lại đúng rủi ro ban đầu của
// chặn này) MUỐN BỎ HẲN chặn này — người xử lý hồ sơ Nhân Sự (hrProfileManage/hrProfileEdit) phải tự gán
// được chức vụ của chính mình trong hồ sơ, không cần nhờ 1 HR/Admin khác. Đã GỠ assertNotSelfAssigningPosition()
// khỏi applyPositionAssignment() (vị trí CHÍNH THỨC) VÀ case 'secondaryPositions' (Vị Trí Kiêm Nhiệm).

function applyPositionAssignment(profile, orgChartVersion, positionKey, effectiveDate, actorUsername, actorName, note, fileUrl, fileName) {
  const { findNearestDeptAncestor, buildNodeDisplayName } = require('./orgChart');
  const { assertUploadedFileUrl } = require('./createValidation'); // require trễ — tránh vòng lặp require
  assertUploadedFileUrl(fileUrl, 'Tệp quyết định');
  if (!orgChartVersion) throw new HttpError(400, 'Chưa có bản Cơ Cấu Tổ Chức nào được áp dụng — vào Cơ Cấu Tổ Chức tạo và áp dụng cây tổ chức trước khi gán chức vụ');
  const node = (orgChartVersion.nodes || []).find(n => n.positionKey === positionKey && n.nodeType === 'POSITION');
  if (!node) throw new HttpError(400, 'Không tìm thấy vị trí này trong bản Cơ Cấu Tổ Chức đang áp dụng (có thể đã bị xoá/đổi ở bản mới hơn)');
  if (profile.positionKey === positionKey) throw new HttpError(400, 'Nhân viên đã ở đúng vị trí này rồi');
  const label = buildNodeDisplayName(orgChartVersion, node);
  const jobTitle = node.jobTitle;
  const posType = (node.posType === 'HO' || node.posType === 'STORE') ? node.posType : null;
  // jobGrade (GĐ1, 10/2026) — snapshot "Cấp bậc" của node vị trí, CÙNG cơ chế snapshot như posType/
  // positionLabel ở trên (node.jobGrade rỗng nếu HR chưa gán ở Cơ Cấu Tổ Chức, xem lib/orgChart.js).
  const jobGrade = node.jobGrade || null;
  let dept = null;
  // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "phòng ban phải lấy từ cơ cấu tổ chức... đã gắn vị trí
  // này vào phòng ban rồi [bằng cách để trong đúng thư mục/node Phòng Ban trên cây], ngầm định thì mình
  // đã có gắn vào phòng ban rồi"): TRƯỚC ĐÂY bắt buộc phải có departmentRef (chọn qua dropdown riêng,
  // KHÁC hẳn việc đặt node vị trí vào đúng NHÁNH Phòng Ban trên cây) mới cho gán — khiến rất nhiều vị trí
  // ĐÃ nằm đúng nhánh Phòng Ban thật (admin xây cây bằng cách kéo-thả/đặt node cha-con, không nhất thiết
  // còn bấm thêm vào ô departmentRef) không gán được dù vị trí đó rõ ràng ĐÃ thuộc đúng phòng ban theo
  // cấu trúc cây. Nay chấp nhận departmentRef NẾU CÓ (ưu tiên, vì đây là giá trị chuẩn khớp Danh Mục),
  // ĐẾN cùng tên hiển thị (nodeName) của chính node Phòng Ban cha đó khi chưa gắn departmentRef — cây tổ
  // chức (ai là cha của vị trí này) MỚI là nguồn xác định phòng ban, không phải 1 field tuỳ chọn riêng.
  if (node.requiresDept !== false) {
    const deptNode = findNearestDeptAncestor(orgChartVersion, node);
    dept = deptNode?.departmentRef || deptNode?.nodeName || null;
    if (!dept) {
      throw new HttpError(400, `Vị trí "${label}" chưa nằm trong nhánh Phòng Ban nào trên Cơ Cấu Tổ Chức — vào Cơ Cấu Tổ Chức đặt vị trí này vào đúng Phòng Ban trước khi gán`);
    }
  }
  const nowStr = nowVN();
  const entry = {
    id: randomUUID(),
    effectiveDate: effectiveDate || todayISO(),
    oldPositionKey: profile.positionKey, oldJobTitle: profile.jobTitle, oldDept: profile.dept, oldPositionLabel: profile.positionLabel, oldPosType: profile.posType, oldJobGrade: profile.jobGrade,
    newPositionKey: positionKey, newJobTitle: jobTitle, newDept: dept, newPositionLabel: label, newPosType: posType, newJobGrade: jobGrade,
    changedBy: actorUsername, changedByName: actorName || actorUsername,
    note: note ? String(note).trim().slice(0, 500) : null,
    fileUrl: fileUrl ? String(fileUrl).trim().slice(0, 500) : null,
    fileName: fileUrl ? String(fileName || '').trim().slice(0, 200) : null,
    createdAt: nowStr
  };
  profile.positionHistory = [...(profile.positionHistory || []), entry];
  profile.positionKey = positionKey; profile.jobTitle = jobTitle; profile.dept = dept; profile.positionLabel = label; profile.posType = posType; profile.jobGrade = jobGrade;
  profile.updatedAt = nowStr; profile.updatedBy = actorUsername;
  return { jobTitle, dept, posType };
}

// countCommittedProfilesForPositionKey() — đếm số hồ sơ ĐANG "giữ chỗ" 1 vị trí (positionKey) tại THỜI
// ĐIỂM HIỆN TẠI, dùng để kiểm tra Định Biên TRƯỚC khi tự gán thêm người thứ N (xem
// autoAssignOnboardingPosition() ngay dưới) — KHÁC computePositionStats() ở lib/headcountReport.js (chỉ
// tính status ACTIVE/ON_LEAVE/offboarding cho báo cáo "Thực Tế" hiển thị): ở đây cần tính CẢ hồ sơ DRAFT
// đang chờ Onboarding (status DRAFT, onboardingQueueStatus PENDING/CONFIRMED) vì bản thân nó ĐÃ giữ 1
// positionKey — nếu bỏ qua sẽ cho phép gán vượt Định Biên khi nhiều Onboarding cùng dept+jobTitle được
// tạo liên tiếp/gần như đồng thời (hồ sơ DRAFT chưa tính "Thực Tế" nhưng đã CHIẾM 1 suất). Loại trừ 2
// trường hợp KHÔNG còn chiếm chỗ: status INACTIVE (đã nghỉ/không qua được thử việc, xem
// terminateProbationProfile()) và onboardingQueueStatus CANCELLED (ứng viên không nhận việc, xem
// cancelOnboardingQueueProfile() — hồ sơ này vẫn giữ nguyên positionKey đã gán nhưng KHÔNG còn ý nghĩa
// chiếm Định Biên nữa).
function countCommittedProfilesForPositionKey(employeeProfiles, positionKey) {
  if (!positionKey) return 0;
  return (employeeProfiles || []).filter(p =>
    p && p.positionKey === positionKey && p.status !== 'INACTIVE' && p.onboardingQueueStatus !== 'CANCELLED'
  ).length;
}

// autoAssignOnboardingPosition() (11/2026, theo yêu cầu người dùng: "Phòng Ban/Chức Danh ở Onboarding
// phải thành Chức Vụ CHÍNH THỨC ngay, bộ phận tuyển dụng muốn nhập xong là hiệu quả ngay với hồ sơ,
// không phải tự điền lại" — Phương án B, đã phân tích 2 phương án + rủi ro "nhiều vị trí cùng tên", người
// dùng xác nhận chọn B) — tự gọi applyPositionAssignment() ngay lúc tạo Onboarding, dùng ĐÚNG cặp Phòng
// Ban/Chức Danh đã chọn ở form (vốn đã BẮT BUỘC khớp 1 vị trí thật trong Cơ Cấu Tổ Chức — xem
// extraValidate() hrProcesses ở lib/createValidation.js, nên candidates luôn có ít nhất 1 node, trừ khi
// Cơ Cấu Tổ Chức đổi version giữa lúc submit form và lúc hàm này chạy — rất hiếm).
//
// Nhiều node CÙNG dept+jobTitle (VD 2 vị trí "Nhân Viên Bán Hàng" tách riêng ở 1 Siêu Thị, mỗi node 1
// Định Biên riêng — xem phân tích đã trình người dùng trước khi code): chọn node ĐẦU TIÊN (theo thứ tự
// nodeId cố định, xem findAllPositionNodesForDeptJobTitle()) còn CHỖ TRỐNG (committed < headcountQuota,
// hoặc chưa cấu hình Định Biên = coi như không giới hạn). Nếu TẤT CẢ node khớp đã đủ/vượt Định Biên:
// KHÔNG chặn tạo Onboarding (đúng yêu cầu người dùng "cảnh báo thay vì chặn cứng") — vẫn gán vào node
// đầu tiên, nhưng trả về `warning` để caller hiện cảnh báo rõ cho Nhân Sự biết cần tăng Định Biên.
//
// Trả về { assigned, warning, node } — assigned=false nếu KHÔNG tìm được node nào khớp (lỗi dữ liệu bất
// thường, không nên xảy ra do đã chặn ở extraValidate() nêu trên) — caller KHÔNG nên chặn tạo Onboarding
// vì trường hợp này, chỉ bỏ qua tự gán (giữ nguyên hành vi cũ — positionKey=null, HR tự gán tay sau).
// applyPositionAssignment() có thể throw (VD chưa áp dụng bản Cơ Cấu Tổ Chức nào) — ĐỂ NGUYÊN cho caller
// tự bắt (không catch ở đây), vì caller (lib/hrProcessOnboardingCreate.js) mới là nơi quyết định có nên
// chặn hẳn hay chỉ log rồi bỏ qua — hàm này CHỈ là lớp tính toán/chọn node + gán, không phải lớp xử lý lỗi.
function autoAssignOnboardingPosition(profile, orgChartVersion, employeeProfiles, dept, jobTitle, actorUsername, actorName) {
  const orgChart = require('./orgChart'); // require trễ — tránh vòng lặp require (cùng khuôn applyPositionAssignment())
  const candidates = orgChart.findAllPositionNodesForDeptJobTitle(orgChartVersion, { dept, jobTitle });
  // LỖI ĐÃ VÁ (12/2026, người dùng báo "ấn đồng bộ mà chức danh và tên nhân viên vẫn chưa đồng bộ sang
  // phần hồ sơ" — xác nhận hồ sơ CHỨC DANH LUÔN phải lấy từ Cơ Cấu Tổ Chức, "quy tắc không đổi", không
  // được tự ghi thẳng text thô của Onboarding vào profile.jobTitle): nhánh này (candidates rỗng — "lỗi dữ
  // liệu bất thường, không nên xảy ra" theo chú thích gốc ở trên, do Cơ Cấu Tổ Chức đổi version giữa lúc
  // submit form và lúc hàm này chạy) TRƯỚC ĐÂY trả `warning: null` — HR không hề biết hồ sơ vừa tạo
  // CHƯA được gán Chức Vụ chính thức cho tới khi tự phát hiện qua 1 màn hình trống đâu đó sau này. Nay trả
  // kèm cảnh báo rõ ràng (cùng cơ chế `positionAutoAssignWarning` đã có sẵn cho ca "Định Biên đã đủ" bên
  // dưới — alert ngay lúc tạo Onboarding, xem module-hrlifecycle.js), để Nhân Sự chủ động vào "🏷️ Gán/Đổi
  // Chức Vụ" gán tay NGAY — không ghi gì khác vào profile.dept/jobTitle, giữ đúng nguyên tắc nguồn DUY
  // NHẤT là Cơ Cấu Tổ Chức.
  if (!candidates.length) {
    return {
      assigned: false,
      warning: `KHÔNG tìm được vị trí nào khớp đúng Phòng Ban "${dept}" + Chức Danh "${jobTitle}" trong Cơ Cấu Tổ Chức hiện tại (có thể do Cơ Cấu Tổ Chức vừa đổi phiên bản đúng lúc) — hồ sơ CHƯA được gán Chức Vụ chính thức, Phòng Ban/Chức Danh sẽ hiện trống ở Hồ Sơ Nhân Sự cho tới khi được gán. Đề nghị Nhân Sự vào "🏷️ Gán/Đổi Chức Vụ" ở Hồ Sơ Nhân Sự để gán tay ngay.`,
      node: null
    };
  }
  let chosen = null, chosenCommitted = 0;
  for (const node of candidates) {
    const committed = countCommittedProfilesForPositionKey(employeeProfiles, node.positionKey);
    if (node.headcountQuota == null || committed < node.headcountQuota) { chosen = node; chosenCommitted = committed; break; }
  }
  let warning = null;
  if (!chosen) {
    chosen = candidates[0];
    chosenCommitted = countCommittedProfilesForPositionKey(employeeProfiles, chosen.positionKey);
    const label = orgChart.buildNodeDisplayName(orgChartVersion, chosen);
    warning = candidates.length > 1
      ? `Định Biên của ${candidates.length} vị trí "${jobTitle}" tại "${dept}" đều đã đủ/vượt (hiện ${chosenCommitted}/${chosen.headcountQuota}) — đã tạm gán vào "${label}", đề nghị Nhân Sự xem lại và tăng Định Biên cho đúng thực tế tuyển dụng.`
      : `Định Biên vị trí "${label}" đã đủ/vượt (hiện ${chosenCommitted}/${chosen.headcountQuota}) — đề nghị Nhân Sự xem lại và tăng Định Biên cho đúng thực tế tuyển dụng.`;
  }
  const note = warning
    ? 'Tự động gán khi tạo Onboarding (theo Phòng Ban/Chức Danh đã chọn) — CẢNH BÁO vượt Định Biên, xem chi tiết ở thông báo kèm theo.'
    : 'Tự động gán khi tạo Onboarding (theo Phòng Ban/Chức Danh đã chọn)';
  applyPositionAssignment(profile, orgChartVersion, chosen.positionKey, null, actorUsername, actorName, note, null, null);
  return { assigned: true, warning, node: chosen };
}

// Gán bù Chức Vụ chính thức cho hồ sơ Onboarding còn TRỐNG chức vụ (v32.92): hồ sơ được tạo lại khi đổi/dùng lại Mã NV, hoặc
// lúc tạo Onboarding chưa tìm được vị trí khớp. Gọi ở mọi mốc hồ sơ đổi trạng thái. Đã có chức vụ/phòng ban nào thì không đụng.
// Không bao giờ ném lỗi: thiếu vị trí khớp thì trả cảnh báo, thao tác chính vẫn xong.
// Dòng lịch sử mang BACKFILL_NOTE đánh dấu chức vụ do hệ thống gán bù (chưa ai sửa tay): đi theo quy trình khi đổi phòng ban, và
// được gỡ khi quy trình bỏ mã này, để mã dùng lại được như trước.
const BACKFILL_NOTE = 'Gán bù tự động theo quy trình Onboarding';
const BACKFILL_CLEAR_NOTE = 'Gỡ chức vụ gán bù tự động';
const lastPositionEntry = (profile) => (profile?.positionHistory || [])[(profile?.positionHistory || []).length - 1];
function isBackfilledPosition(profile) {
  const last = lastPositionEntry(profile);
  return !!profile?.positionKey && last?.newPositionKey === profile.positionKey && String(last.note || '').startsWith(BACKFILL_NOTE);
}
function clearBackfilledPosition(profile, actorUsername, actorName, why) {
  if (!isBackfilledPosition(profile)) return false;
  clearPositionAssignmentForce(profile, actorUsername, actorName, `${BACKFILL_CLEAR_NOTE}: ${why}`);
  // Hồ sơ Nháp chưa đi làm: bỏ hẳn cặp dòng gán bù + gỡ, người dùng lại mã không mang lịch sử của người trước.
  if (profile.status === 'DRAFT') profile.positionHistory = profile.positionHistory.slice(0, -2);
  return true;
}
// Sửa Quy Trình/Đồng Bộ: chức vụ gán bù đi theo phòng ban/chức danh mới của quy trình. Chỉ gỡ khi quy trình khớp vị trí KHÁC trên cây
// (so theo vị trí, không so chuỗi: tên trên cây và tên danh mục có thể lệch nhau). Sau đó gán bù nếu còn trống.
function syncPositionFromOnboarding(profile, proc, orgChartVersions, employeeProfiles, actorUsername, actorName) {
  if (isBackfilledPosition(profile) && proc?.id === profile.processId) {
    const orgChart = require('./orgChart');
    const applied = orgChart.getAppliedVersion(orgChartVersions || []);
    const matches = applied ? orgChart.findAllPositionNodesForDeptJobTitle(applied, { dept: proc.employeeDept, jobTitle: proc.employeeJobTitle }) : [];
    if (matches.length && !matches.some(n => n.positionKey === profile.positionKey)) clearBackfilledPosition(profile, actorUsername, actorName, 'quy trình đã đổi phòng ban/chức danh');
  }
  return fillMissingPositionFromOnboarding(profile, proc, orgChartVersions, employeeProfiles, actorUsername, actorName);
}
function fillMissingPositionFromOnboarding(profile, proc, orgChartVersions, employeeProfiles, actorUsername, actorName) {
  const nothing = { assigned: false, warning: null };
  if (!profile || profile.status === 'INACTIVE' || profile.positionKey || profile.dept || profile.jobTitle) return nothing;
  const last = lastPositionEntry(profile);
  if (last && !last.newPositionKey && !String(last.note || '').startsWith(BACKFILL_CLEAR_NOTE)) {
    return { assigned: false, warning: 'Chức vụ của hồ sơ này đã được Nhân Sự gỡ trước đó nên hệ thống không tự gán lại, vui lòng gán tay ở "🏷️ Gán/Đổi Chức Vụ".' };
  }
  if (!proc || proc.processType !== 'ONBOARDING' || proc.status === 'CANCELLED' || proc.id !== profile.processId) return nothing;
  if (!proc.employeeDept || !proc.employeeJobTitle) return nothing;
  try {
    const applied = require('./orgChart').getAppliedVersion(orgChartVersions || []);
    if (!applied) return { assigned: false, warning: 'Chưa có bản Cơ Cấu Tổ Chức nào được áp dụng nên hồ sơ CHƯA được gán Chức Vụ chính thức.' };
    const { assigned, warning } = autoAssignOnboardingPosition(profile, applied, employeeProfiles, proc.employeeDept, proc.employeeJobTitle, actorUsername, actorName);
    if (assigned) lastPositionEntry(profile).note = BACKFILL_NOTE + (warning ? ' — CẢNH BÁO vượt Định Biên' : '');
    return { assigned, warning };
  } catch (err) {
    return { assigned: false, warning: `Hồ sơ CHƯA được gán Chức Vụ chính thức: ${err.message}` };
  }
}

// clearPositionAssignmentForce() (11/2026, theo yêu cầu người dùng: "buộc gỡ & xóa" 1 Vị Trí trong Cơ Cấu
// Tổ Chức dù còn nhân viên đang giữ theo Hồ Sơ Nhân Sự) — NGƯỢC LẠI applyPositionAssignment() ở trên:
// gỡ hẳn chức vụ CHÍNH THỨC của 1 hồ sơ (về rỗng), ghi 1 dòng positionHistory nêu rõ lý do (xoá vị trí),
// ai làm, lúc nào — để vẫn tra soát lại được sau này (không khác gì 1 lượt đổi chức vụ bình thường, chỉ
// là "đổi sang rỗng"). KHÔNG đụng gì tới collection "users" (tài khoản VPDT liên kết, nếu có) — cùng
// ranh giới đã xác nhận với người dùng ở lib/hrProfilePositionAssign.js (Hồ Sơ Nhân Sự và tài khoản/Phân
// Quyền là 2 nguồn ĐỘC LẬP từ 11/2026, không tự đồng bộ 1 chiều nữa) — nếu occupant bị khớp qua
// users.jobTitle/dept (không phải qua positionKey của hồ sơ) thì hàm này KHÔNG giải quyết được, caller
// (lib/orgChart.js::forceDeleteNodeCascade()) PHẢI tự chặn lại và báo rõ cho admin tự xử lý ở Quản Trị
// Người Dùng — không bao giờ gọi hàm này để "cố" gỡ occupant dạng đó.
function clearPositionAssignmentForce(profile, actorUsername, actorName, reason) {
  if (!profile.positionKey) return false; // không có chức vụ chính thức nào để gỡ — vô hại, không throw
  const nowStr = nowVN();
  const entry = {
    id: randomUUID(),
    effectiveDate: todayISO(),
    oldPositionKey: profile.positionKey, oldJobTitle: profile.jobTitle, oldDept: profile.dept, oldPositionLabel: profile.positionLabel, oldPosType: profile.posType, oldJobGrade: profile.jobGrade,
    newPositionKey: null, newJobTitle: null, newDept: null, newPositionLabel: null, newPosType: null, newJobGrade: null,
    changedBy: actorUsername, changedByName: actorName || actorUsername,
    note: reason ? String(reason).trim().slice(0, 500) : null,
    fileUrl: null, fileName: null,
    createdAt: nowStr
  };
  profile.positionHistory = [...(profile.positionHistory || []), entry];
  profile.positionKey = null; profile.jobTitle = null; profile.dept = null; profile.positionLabel = null; profile.posType = null; profile.jobGrade = null;
  profile.updatedAt = nowStr; profile.updatedBy = actorUsername;
  return true;
}

// Tra tên hiển thị cho 1 hồ sơ — employeeProfiles KHÔNG lưu fullName (chỉ giữ employeeCode + dữ liệu cá
// nhân nhạy cảm + chức vụ, xem đầu file), tra theo username đã liên kết (DB.users) hoặc theo processId
// (DB.hrProcesses, snapshot lúc tạo Onboarding) — mirror ĐÚNG hrpfIdentitySnapshot() phía client
// (module-hrprofile.js), dùng cho các route/module KHÁC cần hiển thị "Tên (Mã NV)" mà không tải cả object
// profile đầy đủ (VD picker chọn nhân viên ở module Hợp Đồng Lao Động).
function resolveProfileDisplayName(profile, users, hrProcesses) {
  const u = profile.username ? (users || []).find(x => x.username === profile.username) : null, real = (n) => personName(n, profile.employeeCode, profile.username);
  if (real(u?.name)) return u.name; // tài khoản để trống họ tên, hoặc họ tên chỉ là mã, thì lấy tên ở Onboarding hoặc trên hồ sơ
  if (real(profile.leftIdentity?.name)) return profile.leftIdentity.name; // tài khoản đã chuyển sang mã khác khi tái tuyển
  const proc = (hrProcesses || []).find(p => p.id === profile.processId);
  return real(proc?.fullName) || real(profile.fullName) || u?.name || '';
}
// Họ tên thật, hoặc rỗng nếu ô họ tên chỉ chứa mã nhân viên, tên đăng nhập có chữ số (tài khoản "BL3879" có họ tên "BL3879"). Tài khoản "lan" tên "Lan" vẫn là tên thật.
function personName(name, ...codes) { const key = (v) => String(v || '').replace(/\s+/g, '').toLowerCase(), n = String(name || '').trim(); return n && !(/\d/.test(n) && codes.some(c => c && key(c) === key(n))) ? n : ''; }

// Trả về đúng bản hồ sơ theo vai trò người xem — KHÔNG bao giờ trả nguyên object gốc cho vai trò
// "quản lý trực tiếp xem giới hạn" (xem SENSITIVE_FIELDS ở trên). managerVisibleFields: mảng field
// (subset SENSITIVE_FIELDS) admin đã cấu hình MỞ THÊM cho quản lý trực tiếp (9/2026) — mặc định [] (giữ
// nguyên hành vi cũ: ẩn HẾT field nhạy cảm) nếu caller không truyền/chưa cấu hình gì.
// LỖI ĐÃ VÁ (11/2026, rà soát theo yêu cầu người dùng): TRƯỚC ĐÂY dùng canViewFullProfile() ở đây — nhánh
// "tự xem chính mình" của hàm đó khiến GET /by-code/:employeeCode và /by-username/:username (gọi thẳng,
// KHÔNG qua UI nào — UI tự xem luôn đi GET /api/hr-profile/me) trả NGUYÊN hồ sơ không lọc gì cho chính
// chủ, kể cả khi KHÔNG có bất kỳ quyền Hồ Sơ Nhân Sự nào — bỏ qua hoàn toàn lớp lọc selfVisibleFields
// ("Trường Xem Của Tôi", mặc định ẨN hết field nhạy cảm) mà GET /me đang tôn trọng đúng. Nhân viên tự gọi
// thẳng 2 route trên (DevTools/curl, biết sẵn employeeCode/username của chính mình) vẫn xem được TOÀN BỘ
// field nhạy cảm (transfers, disciplinaryActions, CCCD, ngân hàng...) dù admin chưa mở field nào — giờ
// tách riêng: chỉ admin/HR THẬT (hasAdminProfileAccess()) mới nhận nguyên profile; tự xem đi qua ĐÚNG
// cùng 1 lớp lọc selfVisibleFields như GET /me (stripSelfHiddenFields()).
function getProfileForViewer(profile, viewer, allUsers, managerVisibleFields, selfVisibleFields) {
  if (!profile) return null;
  if (hasAdminProfileAccess(viewer, profile)) return profile;
  if (profile.username && viewer?.username === profile.username) {
    return stripSelfHiddenFields(profile, selfVisibleFields);
  }
  if (canViewLimitedProfile(viewer, profile, allUsers)) {
    const visible = new Set(sanitizeManagerVisibleFields(managerVisibleFields));
    const limited = Object.assign({}, profile);
    for (const f of SENSITIVE_FIELDS) { if (!visible.has(f)) delete limited[f]; }
    for (const f of ['dependentsPending', 'dependentsRejected', 'rehire', 'pendingRehire', 'rehireLog', 'personKey', 'movedTo']) delete limited[f];
    return limited;
  }
  return null;
}

// resolveWiredReadOnlyFields() (10/2026, mẫu Excel mới — báo cáo rà soát 90 trường): 8 cột ĐÃ CÓ dữ liệu
// thật trong hệ thống nhưng nằm ở collection KHÁC employeeProfiles (users/hrProcesses) — đọc LIVE tại
// thời điểm xem, KHÔNG sao chép/lưu trùng vào employeeProfiles (cùng tinh thần currentContract ở
// routes/employeeProfile.js — "đọc sống, không duplicate-store"). Trả về object để gộp (Object.assign)
// vào response JSON của GET /by-code, /by-username — KHÔNG ghi đè field nào đã có sẵn trên profile.
// - khoiBan: snapshot ở DB.users (#253), KHÔNG có trên employeeProfiles.
// - managerUsername/managerName + managerManagerUsername/managerManagerName: 2 cấp quản lý trực tiếp
//   theo managerUsername của DB.users (Cơ Cấu Tổ Chức) — chỉ đi đúng 2 bước (khác isManagerOf() ở
//   lib/recordViewScope.js vốn đi NGƯỢC tuỳ ý tới 50 bước để TRẢ LỜI true/false cho 1 cặp cụ thể).
// - resignationReason/actualEndDate/lastWorkingDate: lấy từ bản ghi hrProcesses OFFBOARDING GẦN NHẤT
//   khớp employeeUsername (có thể có NHIỀU lần nghỉ/tái tuyển — searchInactiveProfilesForRehire()/
//   reactivateForRehire() ở trên) — sort theo createdAt, lấy mới nhất. null nếu nhân viên chưa từng có
//   quy trình Offboarding (đang làm việc bình thường).
// deptGroups: để hiện tên Khối/Ban (tài khoản lưu id), và lấy theo phòng ban khi hồ sơ chưa liên kết tài khoản.
function resolveWiredReadOnlyFields(profile, allUsers, allHrProcesses, deptGroups) {
  const result = {
    khoiBan: null,
    managerUsername: null, managerName: null,
    managerManagerUsername: null, managerManagerName: null,
    resignationReason: null, actualEndDate: null, lastWorkingDate: null
  };
  if (!profile) return result; const groupOf = (id) => (deptGroups || []).find(g => g && String(g.id) === String(id))?.name;
  result.khoiBan = (deptGroups || []).find(g => profile.dept && (g?.depts || []).includes(profile.dept))?.name || null;
  const account = profile.username ? (allUsers || []).find(u => u.username === profile.username) : null;
  if (account) {
    if (account.khoiBan) result.khoiBan = groupOf(account.khoiBan) || account.khoiBan;
    if (account.managerUsername) {
      const mgr = (allUsers || []).find(u => u.username === account.managerUsername);
      result.managerUsername = account.managerUsername;
      result.managerName = mgr?.name || null;
      if (mgr?.managerUsername) {
        const mgr2 = (allUsers || []).find(u => u.username === mgr.managerUsername);
        result.managerManagerUsername = mgr.managerUsername;
        result.managerManagerName = mgr2?.name || null;
      }
    }
  }
  if (profile.username) {
    const offboardings = (allHrProcesses || [])
      .filter(p => p.processType === 'OFFBOARDING' && p.employeeUsername === profile.username)
      .sort((a, b) => (parseVNDateTimeLocal(b.createdAt)?.getTime() || 0) - (parseVNDateTimeLocal(a.createdAt)?.getTime() || 0));
    const latest = offboardings[0];
    if (latest) {
      result.resignationReason = latest.resignationReason || null;
      result.actualEndDate = latest.actualEndDate || null;
      result.lastWorkingDate = latest.lastWorkingDate || null;
    }
  }
  return result;
}
// Danh sách con trong wiredFields cần áp lại luật ẩn managerVisibleFields — khớp đúng 6 field vừa thêm
// vào SENSITIVE_FIELDS ở trên. managerUsername/managerName KHÔNG nằm trong danh sách này: bản thân
// field đó chính là quản lý trực tiếp đang xem (hoặc rỗng), không lộ thêm thông tin gì cho vai trò này.
const WIRED_SENSITIVE_FIELDS = ['khoiBan', 'managerManagerUsername', 'managerManagerName', 'resignationReason', 'actualEndDate', 'lastWorkingDate'];
// LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70): routes/employeeProfile.js (GET /by-code, /by-username) trước đây
// merge thẳng resolveWiredReadOnlyFields() vào response SAU KHI đã gọi getProfileForViewer() áp lớp ẩn
// giới hạn cho quản lý trực tiếp — 6 field ở WIRED_SENSITIVE_FIELDS vì vậy LUÔN hiện bất kể viewMode,
// bỏ qua managerVisibleFields đang bảo vệ các field nhạy cảm khác (resignationReason/actualEndDate/
// lastWorkingDate/managerManagerUsername/managerManagerName/khoiBan — gọi thẳng API vẫn đọc được dù UI
// không hiển thị). Hàm này áp lại ĐÚNG luật ẩn đó cho nhóm field tính toán riêng (không nằm sẵn trên
// object `profile` nên getProfileForViewer() không tự lọc được) — route gọi SAU resolveWiredReadOnlyFields(),
// TRƯỚC khi merge vào response.
// selfVisibleFields (11/2026, cùng đợt vá getProfileForViewer() ở trên) — viewMode='SELF' (tự xem chính
// mình, KHÔNG có quyền admin/HR nào) giờ áp đúng luật selfVisibleFields ("Trường Xem Của Tôi"), KHÔNG còn
// dùng nhầm managerVisibleFields (2 cấu hình độc lập, admin có thể mở khác nhau cho quản lý trực tiếp và
// cho chính chủ) — tham số tuỳ chọn, bỏ qua thì coi như [] (ẩn hết, an toàn mặc định).
function filterWiredFieldsForViewer(wiredFields, viewMode, managerVisibleFields, selfVisibleFields) {
  if (viewMode === 'FULL') return wiredFields;
  const visible = new Set(viewMode === 'SELF' ? sanitizeSelfVisibleFields(selfVisibleFields) : sanitizeManagerVisibleFields(managerVisibleFields));
  const result = Object.assign({}, wiredFields);
  WIRED_SENSITIVE_FIELDS.forEach(f => { if (!visible.has(f)) result[f] = null; });
  return result;
}

// Trường tự phục vụ được sửa (chính chủ, KHÔNG có hrProfileManage) — không cho tự sửa status/processId/
// employeeCode/username qua đường này.
const SELF_EDITABLE_FIELDS = [
  'dateOfBirth', 'gender', 'permanentAddress', 'currentAddress', 'personalEmail',
  'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelationship',
  'bankAccountNo', 'bankName', 'bankAccountHolderName', 'dependents', 'education',
  'nationality', 'maritalStatus'
];
// HR (hrProfileManage/admin) sửa thêm được cả trường định danh pháp lý + trường hành chính (GĐ1).
const HR_ONLY_EDITABLE_FIELDS = [
  'fullName',
  'nationalId', 'socialInsuranceNo', 'taxCode',
  'nationalIdIssueDate', 'nationalIdIssuePlace', 'deskLocation', 'retirementDate', 'socialInsuranceAtThisUnit',
  'employmentType', 'workSchedule',
  // disciplinaryActions (10/2026) — chỉ HR mới ghi nhận kỷ luật, KHÔNG đưa vào SELF_EDITABLE_FIELDS.
  'disciplinaryActions',
  // transfers (11/2026) — chỉ HR mới ghi nhận bổ nhiệm/miễn nhiệm/điều động, KHÔNG tự phục vụ.
  'transfers',
  // secondaryPositions (11/2026) — chỉ HR mới gán vị trí kiêm nhiệm (xem chú thích đầy đủ tại
  // defaultProfile()), KHÔNG tự phục vụ.
  'secondaryPositions',
  // 17 field MỚI (10/2026, đối chiếu file Excel "Template_Quan_ly_ho_so_nhan_su" — 90 trường, theo yêu
  // cầu người dùng) — toàn bộ dữ liệu HÀNH CHÍNH/nội bộ do HR ghi nhận, cùng nhóm nationalIdIssueDate/
  // deskLocation ở trên (KHÔNG đưa vào SELF_EDITABLE_FIELDS — nhân viên không tự khai các mục này).
  'emergencyContactAddress', 'legalEntity', 'workEmail', 'specialLaborStatus',
  'currentWorkStatusDetail', 'currentWorkStatusFrom', 'currentWorkStatusTo',
  'lastInternalTransferUnit', 'lastInternalTransferReason',
  'joinDateAtPredecessorUnit', 'joinDateAtHcrc', 'concurrentJobTitle',
  'resignationNoticeDate', 'resignationExpectedDate', 'tenureBaseDate',
  'careerHistoryNote', 'hrNote',
  // contactPhone (10/2026, báo cáo rà soát mẫu Excel mới) — xem chú thích tại defaultProfile().
  'contactPhone'
];
// LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "hrOnboardingManage đọc/ghi hồ sơ INACTIVE qua đường onboarding
// queue"): PATCH /api/hr-profile/by-code/:employeeCode cho actor CHỈ có hrOnboardingManage (không có bất
// kỳ quyền Hồ Sơ Nhân Sự thật nào — hrProfileManage/hrProfileEdit/hrProfileFullView/hrContractManage)
// sửa hồ sơ đang PENDING ("Xác Nhận" ứng viên Onboarding) trước đây dùng CHUNG allowed-list đầy đủ
// [...SELF_EDITABLE_FIELDS, ...HR_ONLY_EDITABLE_FIELDS] NHƯ HR thật, và trả nguyên object `profile`
// không lọc gì trong response — actor chỉ có quyền hẹp này ghi đè/đọc được CẢ kỷ luật, bổ nhiệm/điều
// động, vị trí kiêm nhiệm, CCCD/CMND, số BHXH, mã số thuế, số tài khoản/tên chủ tài khoản ngân hàng — dữ
// liệu lẽ ra CHỈ HR thật mới được chạm tới. Chặn tường minh: giới hạn allowed-list CHO RIÊNG actor này
// (loại các field này ra), và lọc lại response bằng redactFieldsForOnboardingQueueActor() bên dưới —
// xem routes/employeeProfile.js PATCH /by-code/:employeeCode.
const ONBOARDING_QUEUE_RESTRICTED_FIELDS = [
  'disciplinaryActions', 'transfers', 'secondaryPositions',
  'nationalId', 'socialInsuranceNo', 'taxCode',
  'bankAccountNo', 'bankName', 'bankAccountHolderName',
  // Lịch sử nội bộ — không cần cho nghiệp vụ "Xác Nhận" ứng viên, có thể gián tiếp lộ lịch sử làm việc
  // trước đó của hồ sơ TÁI TUYỂN (sửa/tái tuyển trước đây).
  'profileEditHistory', 'rehireHistory', 'rehire', 'pendingRehire', 'rehireLog', 'personKey', 'movedTo'
];
const ONBOARDING_QUEUE_RESTRICTED_FIELDS_SET = new Set(ONBOARDING_QUEUE_RESTRICTED_FIELDS);
// allowed-list CHO RIÊNG actor chỉ có hrOnboardingManage (không có quyền Hồ Sơ Nhân Sự thật) — bớt đúng
// các field ở ONBOARDING_QUEUE_RESTRICTED_FIELDS khỏi danh sách đầy đủ HR thật được sửa.
const ONBOARDING_QUEUE_EDITABLE_FIELDS = [...SELF_EDITABLE_FIELDS, ...HR_ONLY_EDITABLE_FIELDS]
  .filter((f) => !ONBOARDING_QUEUE_RESTRICTED_FIELDS_SET.has(f));
// ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER (11/2026, theo yêu cầu người dùng — xem
// classifyOnboardingQueueBypassActor() ở trên): tầng PROCESS_MANAGER (hrOnboardingProcessManage) được sửa
// RỘNG hơn tầng BASE — bỏ nationalId/socialInsuranceNo/taxCode/bankAccountNo/bankName/
// bankAccountHolderName ra khỏi danh sách bị chặn (giấy tờ onboarding cơ bản: CCCD, BHXH, MST, tài khoản
// lương — cần thiết để nhập liệu ứng viên mới). VẪN GIỮ chặn disciplinaryActions/transfers/
// secondaryPositions (field quản lý VÒNG ĐỜI nhân sự, không áp dụng được cho người CHƯA active — chưa là
// nhân viên chính thức, chưa có kỷ luật/bổ nhiệm/vị trí kiêm nhiệm nào để ghi nhận) và
// profileEditHistory/rehireHistory (lịch sử nội bộ, có thể gián tiếp lộ lịch sử làm việc trước đó của hồ
// sơ TÁI TUYỂN — không cần cho nghiệp vụ nhập liệu onboarding).
const ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER = [
  'disciplinaryActions', 'transfers', 'secondaryPositions',
  'profileEditHistory', 'rehireHistory', 'rehire', 'pendingRehire', 'rehireLog', 'personKey', 'movedTo'
];
const ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER_SET = new Set(ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER);
const ONBOARDING_QUEUE_EDITABLE_FIELDS_PROCESS_MANAGER = [...SELF_EDITABLE_FIELDS, ...HR_ONLY_EDITABLE_FIELDS]
  .filter((f) => !ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER_SET.has(f));
// redactFieldsForOnboardingQueueActor(profile, tier) — tham số `tier` MỚI (11/2026, mặc định undefined ->
// coi như 'BASE' để KHÔNG đổi hành vi bất kỳ lời gọi cũ nào chưa truyền tham số này): 'PROCESS_MANAGER'
// dùng danh sách hẹp hơn ở trên (ít field bị xoá hơn), còn lại (kể cả undefined) dùng danh sách BASE cũ.
function redactFieldsForOnboardingQueueActor(profile, tier) {
  if (!profile) return profile;
  const result = Object.assign({}, profile);
  const fieldsToRedact = tier === 'PROCESS_MANAGER' ? ONBOARDING_QUEUE_RESTRICTED_FIELDS_PROCESS_MANAGER : ONBOARDING_QUEUE_RESTRICTED_FIELDS;
  for (const f of fieldsToRedact) delete result[f];
  delete result.dependentsPending; delete result.dependentsRejected;
  return result;
}

// Nhãn tiếng Việt cho MỌI field sửa được (SELF_EDITABLE_FIELDS + HR_ONLY_EDITABLE_FIELDS) — dùng để ghi
// "đã đổi trường nào" dễ đọc vào profileEditHistory[] (xem applyProfileEdit()).
const PROFILE_FIELD_LABELS = {
  fullName: 'Họ và tên',
  dateOfBirth: 'Ngày sinh', gender: 'Giới tính', permanentAddress: 'Địa chỉ thường trú',
  currentAddress: 'Địa chỉ hiện tại', personalEmail: 'Email cá nhân',
  emergencyContactName: 'Người liên hệ khẩn cấp', emergencyContactPhone: 'SĐT liên hệ khẩn cấp',
  emergencyContactRelationship: 'Quan hệ người liên hệ khẩn cấp',
  bankAccountNo: 'Số tài khoản ngân hàng', bankName: 'Tên ngân hàng', bankAccountHolderName: 'Tên chủ tài khoản ngân hàng',
  dependents: 'Người phụ thuộc', education: 'Học vấn',
  nationalId: 'CCCD/CMND', socialInsuranceNo: 'Số BHXH', taxCode: 'Mã số thuế',
  nationality: 'Quốc tịch', maritalStatus: 'Tình trạng hôn nhân',
  nationalIdIssueDate: 'Ngày cấp CCCD/CMND', nationalIdIssuePlace: 'Nơi cấp CCCD/CMND',
  deskLocation: 'Nơi ngồi làm việc', retirementDate: 'Thời điểm nghỉ hưu',
  socialInsuranceAtThisUnit: 'Đóng BHXH tại đơn vị', employmentType: 'Hình thức làm việc',
  disciplinaryActions: 'Kỷ luật', transfers: 'Bổ nhiệm/Điều động', secondaryPositions: 'Vị trí kiêm nhiệm',
  workSchedule: 'Thời gian làm việc', contactPhone: 'Điện thoại liên hệ',
  // 17 field MỚI (10/2026, mẫu Excel "Template_Quan_ly_ho_so_nhan_su" 90 trường) — khớp ĐÚNG nhãn đã
  // dùng ở SENSITIVE_FIELD_LABELS cho 6 field trùng (emergencyContactAddress/specialLaborStatus/
  // currentWorkStatusDetail*/hrNote), không đặt tên khác nhau giữa 2 nơi.
  emergencyContactAddress: 'Địa chỉ người liên hệ khẩn cấp',
  legalEntity: 'Đơn vị (pháp nhân)', workEmail: 'Email liên hệ công việc',
  specialLaborStatus: 'Lao động đặc biệt',
  currentWorkStatusDetail: 'Tình trạng làm việc hiện tại (chi tiết)',
  currentWorkStatusFrom: 'Từ ngày (tình trạng làm việc)', currentWorkStatusTo: 'Đến ngày (tình trạng làm việc)',
  lastInternalTransferUnit: 'Đơn vị điều chuyển nội bộ gần nhất', lastInternalTransferReason: 'Lý do điều chuyển nội bộ',
  joinDateAtPredecessorUnit: 'Ngày vào đơn vị cũ cùng Tập Đoàn', joinDateAtHcrc: 'Ngày vào HCRC',
  concurrentJobTitle: 'Kiêm nhiệm chức danh',
  resignationNoticeDate: 'Ngày nhận đơn/thông tin nghỉ', resignationExpectedDate: 'Ngày dự kiến chấm dứt HĐLĐ',
  tenureBaseDate: 'Ngày tính thâm niên',
  careerHistoryNote: 'Quá trình công tác', hrNote: 'Ghi chú'
};

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Thấp): 2 hàm dưới đây trước đây CHỈ kiểm
// các trường chuỗi bắt buộc — dateOfBirth của người phụ thuộc và graduationYear của học vấn đi thẳng vào
// hồ sơ KHÔNG qua bất kỳ validate nào ("ngày" là chuỗi bất kỳ, "năm tốt nghiệp" là số bất kỳ kể cả 99999
// hay năm ở tương lai xa). Dữ liệu này đi vào giảm trừ gia cảnh (số người phụ thuộc, lib/payroll.js) và
// báo cáo nhân sự nên phải sạch ngay từ điểm ghi.
const MIN_VALID_YEAR = 1900;
// "Tháng" ở đây dùng định dạng "YYYY-MM" (khớp <input type="month"> HTML chuẩn) — dùng cho 4 field mới
// deductionFromMonth/deductionToMonth/deductionCutMonth/declarationMonth bên dưới (10/2026, theo yêu cầu
// người dùng, đối chiếu mẫu Excel "DATA NGUOI PHU THUOC" — tờ khai giảm trừ gia cảnh thuế TNCN).
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
function assertValidDependentMonth(value, idx, label) {
  if (value == null || String(value).trim() === '') return;
  if (!MONTH_RE.test(String(value).trim())) {
    throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: ${label} không hợp lệ (định dạng YYYY-MM)`);
  }
}
function assertValidDependent(dep, idx) {
  if (!dep || typeof dep !== 'object') throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1} không hợp lệ`);
  if (!dep.fullName || !String(dep.fullName).trim()) throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: thiếu Họ tên`);
  if (!dep.relationship || !String(dep.relationship).trim()) throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: thiếu Quan hệ`);
  if (dep.dateOfBirth != null && String(dep.dateOfBirth).trim() !== '') {
    const dob = new Date(dep.dateOfBirth);
    if (Number.isNaN(dob.getTime())) throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: Ngày sinh không hợp lệ`);
    const year = dob.getFullYear();
    if (year < MIN_VALID_YEAR || dob.getTime() > Date.now()) {
      throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: Ngày sinh phải từ năm ${MIN_VALID_YEAR} trở đi và không ở tương lai`);
    }
  }
  // 6 field MỚI (10/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA NGUOI PHU THUOC") — đều TUỲ
  // CHỌN (hồ sơ cũ không có các field này vẫn hợp lệ), chỉ validate ĐỊNH DẠNG khi có nhập.
  assertValidDependentMonth(dep.deductionFromMonth, idx, 'Thời gian tính giảm trừ (Từ tháng)');
  assertValidDependentMonth(dep.deductionToMonth, idx, 'Thời gian tính giảm trừ (Đến tháng)');
  assertValidDependentMonth(dep.deductionCutMonth, idx, 'Tháng cắt giảm trừ');
  assertValidDependentMonth(dep.declarationMonth, idx, 'Tháng kê khai');
  if (dep.deductionAmount != null && String(dep.deductionAmount).trim() !== '') {
    const amount = Number(dep.deductionAmount);
    if (!Number.isFinite(amount) || amount < 0) throw new HttpError(400, `Người phụ thuộc dòng ${idx + 1}: Số tiền giảm trừ không hợp lệ`);
  }
}
// ===== Người phụ thuộc do nhân viên tự khai (v33.23): chờ Nhân Sự xác nhận rồi mới vào hồ sơ, bảng lương và báo cáo. =====
// profile.dependentsPending = { list, submittedAt, at, by } ; bị từ chối: profile.dependentsRejected = { reason, byName, at }.
const cleanDependents = (list, by) => { const scratch = { dependents: [], profileEditHistory: [] }; applyProfileEdit(scratch, { dependents: list }, ['dependents'], by, by, { skipHistory: true }); return scratch.dependents; };
const sameDependents = (a, b) => { const flat = (l) => JSON.stringify((l || []).map(d => [d.fullName, d.relationship, d.dateOfBirth, d.taxCode, d.nationality, d.idNumber, d.deductionFromMonth, d.deductionToMonth, d.deductionCutMonth, d.deductionAmount, d.declarationMonth].map(v => v ?? null))); return flat(a) === flat(b); };
// Trả true khi có danh sách mới cần xác nhận. Khai lại đúng như hồ sơ thì bỏ yêu cầu đang chờ.
function submitDependents(profile, list, username) {
  const cleaned = cleanDependents(list, username);
  if (sameDependents(cleaned, profile.dependents)) { profile.dependentsPending = null; return false; }
  if (profile.dependentsPending && sameDependents(cleaned, profile.dependentsPending.list)) return false;
  profile.dependentsPending = { list: cleaned, submittedAt: Date.now(), at: nowVN(), by: username }; profile.dependentsRejected = null;
  profile.updatedAt = nowVN(); profile.updatedBy = username;
  return true;
}
function reviewDependents(profile, { approve, reason, submittedAt }, actorUsername, actorName) {
  const pending = profile.dependentsPending;
  if (profile.username && profile.username === actorUsername) throw new HttpError(403, 'Không tự xác nhận người phụ thuộc của chính mình, cần người khác xác nhận');
  if (!pending) throw new HttpError(409, 'Không còn yêu cầu nào đang chờ xác nhận');
  if (Number(submittedAt) !== pending.submittedAt) throw new HttpError(409, 'Nhân viên vừa khai lại, vui lòng mở lại hồ sơ để xem bản mới');
  const why = String(reason || '').trim().slice(0, 300);
  if (!approve && !why) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  if (approve) profile.dependents = pending.list; else profile.dependentsRejected = { reason: why, byName: actorName || actorUsername, at: nowVN() };
  profile.dependentsPending = null;
  profile.profileEditHistory = [...(profile.profileEditHistory || []), { id: randomUUID(), type: 'EDIT', changedFields: approve ? ['Người phụ thuộc'] : [], by: actorUsername, byName: actorName || actorUsername, detail: approve ? `Xác nhận người phụ thuộc nhân viên tự khai (${pending.list.length} người)` : `Từ chối người phụ thuộc nhân viên tự khai: ${why}`, createdAt: nowVN() }];
  profile.updatedAt = nowVN(); profile.updatedBy = actorUsername;
  return profile;
}
// disciplinaryActions[] (10/2026, theo yêu cầu người dùng, đối chiếu mục "Số kỷ luật" ở mẫu Excel
// Bao_cao_thang) — mỗi dòng 1 lần ghi nhận kỷ luật: ngày, loại (gợi ý từ danh mục DB.disciplinaryTypes,
// chuỗi tự do — không ép khớp catalog), lý do/mô tả. HR-only (xem HR_ONLY_EDITABLE_FIELDS).
function assertValidDisciplinaryAction(item, idx) {
  if (!item || typeof item !== 'object') throw new HttpError(400, `Kỷ luật dòng ${idx + 1} không hợp lệ`);
  if (!item.date || Number.isNaN(new Date(item.date).getTime())) throw new HttpError(400, `Kỷ luật dòng ${idx + 1}: thiếu Ngày hoặc không hợp lệ`);
  if (!item.type || !String(item.type).trim()) throw new HttpError(400, `Kỷ luật dòng ${idx + 1}: thiếu Loại kỷ luật`);
}
// assertValidTransfer() (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA_DIEUCHUYEN&THU
// THACH") — mỗi dòng transfers[] là 1 lần HR ghi nhận bổ nhiệm/miễn nhiệm/điều động. Thời gian điều
// chuyển (transferFromDate bắt buộc, transferToDate tuỳ chọn) TÁCH RIÊNG khỏi thời gian thử thách
// (probationFromDate/probationToDate, cả 2 tuỳ chọn — không phải lần điều động nào cũng có thử thách,
// VD Miễn nhiệm đơn thuần). status mặc định IN_PROBATION khi có khai thời gian thử thách, CONFIRMED khi
// không khai gì thêm — client tự set, server chỉ validate thuộc đúng TRANSFER_STATUSES.
function assertValidTransfer(item, idx) {
  if (!item || typeof item !== 'object') throw new HttpError(400, `Bổ nhiệm/Điều động dòng ${idx + 1} không hợp lệ`);
  if (!item.type || !TRANSFER_TYPES.has(item.type)) throw new HttpError(400, `Bổ nhiệm/Điều động dòng ${idx + 1}: thiếu hoặc sai Loại thao tác`);
  if (!item.transferFromDate || Number.isNaN(new Date(item.transferFromDate).getTime())) {
    throw new HttpError(400, `Bổ nhiệm/Điều động dòng ${idx + 1}: thiếu Thời gian điều chuyển (Từ ngày) hoặc không hợp lệ`);
  }
  for (const f of ['transferToDate', 'probationFromDate', 'probationToDate']) {
    if (item[f] != null && String(item[f]).trim() !== '' && Number.isNaN(new Date(item[f]).getTime())) {
      throw new HttpError(400, `Bổ nhiệm/Điều động dòng ${idx + 1}: ${f} không hợp lệ`);
    }
  }
  if (item.status != null && item.status !== '' && !TRANSFER_STATUSES.has(item.status)) {
    throw new HttpError(400, `Bổ nhiệm/Điều động dòng ${idx + 1}: Trạng thái không hợp lệ`);
  }
}
function assertValidEducation(edu, idx) {
  if (!edu || typeof edu !== 'object') throw new HttpError(400, `Học vấn dòng ${idx + 1} không hợp lệ`);
  if (!edu.degree || !String(edu.degree).trim()) throw new HttpError(400, `Học vấn dòng ${idx + 1}: thiếu Bằng cấp`);
  if (!edu.school || !String(edu.school).trim()) throw new HttpError(400, `Học vấn dòng ${idx + 1}: thiếu Trường`);
  if (edu.graduationYear != null && String(edu.graduationYear).trim() !== '') {
    const year = Number(edu.graduationYear);
    // Cho phép NĂM TỐT NGHIỆP DỰ KIẾN tối đa 10 năm tới (sinh viên đang học) — xa hơn là gõ nhầm.
    const maxYear = new Date().getFullYear() + 10;
    if (!Number.isInteger(year) || year < MIN_VALID_YEAR || year > maxYear) {
      throw new HttpError(400, `Học vấn dòng ${idx + 1}: Năm tốt nghiệp không hợp lệ (chỉ nhận số nguyên từ ${MIN_VALID_YEAR} đến ${maxYear})`);
    }
  }
}

// LỖI ĐÃ VÁ (re-audit lần 10, mục 8/14, mức TB — "PATCH by-code thiếu chặn tự sửa disciplinaryActions/
// transfers"): PATCH /api/hr-profile/by-code/:employeeCode (route HR/admin sửa hồ sơ, routes/
// employeeProfile.js) chỉ đòi canEditProfiles() (hrProfileManage/hrProfileEdit) — KHÔNG có chặn nào nếu
// hồ sơ đang sửa lại CHÍNH LÀ hồ sơ đã liên kết tài khoản của NGƯỜI ĐANG THỰC HIỆN hành động. 2 field
// disciplinaryActions/transfers (HR_ONLY_EDITABLE_FIELDS) GHI ĐÈ TOÀN BỘ mảng mỗi lần lưu (xem case
// 'disciplinaryActions'/'transfers' bên dưới) — 1 nhân viên CÓ hrProfileEdit (để duy trì hồ sơ nhân sự
// nói chung) có thể tự XOÁ TRẮNG lịch sử kỷ luật của chính mình (gửi `disciplinaryActions: []`), hoặc tự
// CHÈN THÊM 1 dòng "Bổ nhiệm/Điều động" giả cho chính mình (VD tự "bổ nhiệm" lên 1 đơn vị/chức danh khác
// trong lịch sử — dù KHÔNG đổi positionKey/jobTitle hiện tại, dữ liệu lịch sử này vẫn dùng để tra soát/
// đối chiếu báo cáo nhân sự). Chặn CỨNG, không phân biệt actor có admin hay không (giống khuôn mọi
// assertNotSelfDecidingXxx() khác, quyết định 11/2026).
// Chức Vụ chính thức quyết định cấp bậc, người duyệt, KPI: không ai tự đổi của mình, kể cả quản trị viên (v33.27, thay quyết định bỏ chặn 11/2026). Kiêm nhiệm có hai quyền riêng (lib/positionLevel.js).
const OWN_POSITION_ERROR = 'Bạn không tự đổi Chức Vụ của chính mình được. Nhờ người khác trong Nhân Sự đổi giúp';
function assertNotOwnPosition(profile, actorUsername) {
  if (profile?.username && profile.username === actorUsername) throw new HttpError(403, OWN_POSITION_ERROR);
}
// Liên kết hồ sơ với tài khoản của chính mình: chức vụ trên hồ sơ sẽ ghi vào tài khoản, nên phải trùng chức vụ tài khoản đang có.
function assertOwnLinkKeepsPosition(profile, account, actorUsername) {
  if (!profile?.positionKey || account?.username !== actorUsername) return;
  const same = (a, b) => String(a || '').normalize('NFC').trim().toLowerCase() === String(b || '').normalize('NFC').trim().toLowerCase();
  if (!same(profile.jobTitle, account.jobTitle) || !same(profile.dept, account.dept)) throw new HttpError(403, 'Chức Vụ trên hồ sơ này khác Chức Vụ tài khoản của bạn, nên bạn không tự liên kết được. Nhờ người khác trong Nhân Sự liên kết giúp');
}
const SELF_EDIT_RESTRICTED_FIELDS = new Set(['disciplinaryActions', 'transfers']);
function assertNotSelfEditingDisciplinaryOrTransfers(profile, actorUsername, touchedFields) {
  if (!profile?.username || profile.username !== actorUsername) return;
  if ((touchedFields || []).some((f) => SELF_EDIT_RESTRICTED_FIELDS.has(f))) {
    throw new HttpError(403, 'Không được tự ghi nhận Kỷ luật/Bổ nhiệm-Điều động cho chính mình — cần HR/Admin khác thực hiện');
  }
}

// Áp dụng payload sửa lên profile TẠI CHỖ (mutate) — chỉ nhận field nằm trong allowedFields, validate
// từng loại field cụ thể. Không cho sửa employeeCode/username/status/processId/createdAt/createdBy qua
// đường này (username chỉ đổi qua linkAccount(), status chỉ đổi qua applyProcessCompletion()/
// assertValidManualStatusTransition()).
// actorName + options.skipHistory (9/2026, theo yêu cầu người dùng — "Lịch Sử Thay Đổi & Chỉnh Sửa Hồ
// Sơ") — ghi 1 dòng vào profile.profileEditHistory[] (type EDIT) liệt kê ĐÚNG field nào THỰC SỰ đổi giá
// trị (so sánh trước/sau, KHÔNG ghi nếu payload gửi field nhưng giá trị y hệt cũ — tránh spam lịch sử
// mỗi lần bấm Lưu dù không đổi gì). options.skipHistory=true dành cho createManualProfile() gọi hàm này
// để ĐIỀN dữ liệu ban đầu lúc mới tạo — đó là 1 phần của sự kiện "tạo mới" (đã tự ghi riêng, xem
// createManualProfile()), không phải 1 lượt "sửa" cần liệt kê field.
function applyProfileEdit(profile, payload, allowedFields, actorUsername, actorName, options) {
  const body = payload || {};
  const skipHistory = !!(options && options.skipHistory);
  const touchedFields = allowedFields.filter(f => f in body);
  assertNotSelfEditingDisciplinaryOrTransfers(profile, actorUsername, touchedFields);
  const before = {};
  if (!skipHistory) {
    for (const f of touchedFields) before[f] = profile[f];
  }
  for (const field of allowedFields) {
    if (!(field in body)) continue;
    const val = body[field];
    switch (field) {
      case 'dateOfBirth':
        if (val != null && isNaN(new Date(val).getTime())) throw new HttpError(400, 'Ngày sinh không hợp lệ');
        profile.dateOfBirth = val || null;
        break;
      case 'gender':
        if (val != null && !GENDERS.has(val)) throw new HttpError(400, 'Giới tính không hợp lệ');
        profile.gender = val || null;
        break;
      // nationalId (11/2026, theo yêu cầu người dùng) — CHỈ nhận ĐÚNG 12 số (CCCD mới), thừa/thiếu số
      // hoặc có ký tự không phải số đều chặn cứng + báo nhập lại, không còn rơi về `default:` (trim +
      // slice 300, không kiểm tra định dạng gì). Rỗng vẫn hợp lệ (chưa thu thập được CCCD, bổ sung sau).
      // Đây là điểm ghi DUY NHẤT của nationalId (createManualProfile()/updateProfileFromImport()/form
      // Onboarding ở routes/create.js đều gọi applyProfileEdit() này, không tự gán tay ở nơi khác) nên
      // áp dụng chặn NHẤT QUÁN cho mọi lối tạo/sửa hồ sơ (tạo tay, PATCH sửa hồ sơ, import Excel,
      // Onboarding).
      case 'nationalId': {
        const trimmedNationalId = val == null ? '' : String(val).trim();
        if (trimmedNationalId && !/^\d{12}$/.test(trimmedNationalId)) {
          throw new HttpError(400, 'Số CCCD/CMND phải gồm đúng 12 số — vui lòng kiểm tra và nhập lại');
        }
        profile.nationalId = trimmedNationalId || null;
        break;
      }
      // maritalStatus (11/2026, đưa vào danh mục admin tự sửa — cùng khuôn nationalIdIssuePlace/
      // legalEntity ngay dưới: dùng options.maritalStatuses nếu caller truyền danh mục thật, chỉ
      // fallback về MARITAL_STATUSES cố định khi không có).
      case 'maritalStatus': {
        const allowedMaritalStatuses = (options && Array.isArray(options.maritalStatuses) && options.maritalStatuses.length)
          ? new Set(options.maritalStatuses) : MARITAL_STATUSES;
        if (val != null && val !== '' && !allowedMaritalStatuses.has(val)) throw new HttpError(400, 'Tình trạng hôn nhân không hợp lệ');
        profile.maritalStatus = val || null;
        break;
      }
      case 'nationalIdIssueDate': case 'retirementDate':
        if (val != null && val !== '' && isNaN(new Date(val).getTime())) throw new HttpError(400, `${PROFILE_FIELD_LABELS[field]} không hợp lệ`);
        profile[field] = val || null;
        break;
      case 'socialInsuranceAtThisUnit':
        profile.socialInsuranceAtThisUnit = val == null || val === '' ? null : !!val;
        break;
      case 'employmentType': {
        // options.employmentTypes (nếu caller truyền — xem routes/create.js/routes/employeeProfile.js)
        // là danh mục THẬT appData.employmentTypes (admin tự sửa qua màn Biểu Mẫu); không truyền thì rơi
        // về EMPLOYMENT_TYPES mặc định ở trên (VD test cũ).
        const allowedEmploymentTypes = (options && Array.isArray(options.employmentTypes) && options.employmentTypes.length)
          ? new Set(options.employmentTypes) : EMPLOYMENT_TYPES;
        if (val != null && val !== '' && !allowedEmploymentTypes.has(val)) throw new HttpError(400, 'Hình thức làm việc không hợp lệ');
        profile.employmentType = val || null;
        break;
      }
      case 'workSchedule': {
        const allowedWorkSchedules = (options && Array.isArray(options.workSchedules) && options.workSchedules.length)
          ? new Set(options.workSchedules) : WORK_SCHEDULES;
        if (val != null && val !== '' && !allowedWorkSchedules.has(val)) throw new HttpError(400, 'Thời gian làm việc không hợp lệ');
        profile.workSchedule = val || null;
        break;
      }
      // nationalIdIssuePlace (10/2026 — CHUYỂN từ free-text (default: case) sang enum đối chiếu danh mục,
      // đúng khuôn employmentType/workSchedule ở trên — đối chiếu file Excel 90 trường có cột droplist
      // "Nơi cấp CCCD"). options.nationalIdIssuePlaces là danh mục THẬT appData.nationalIdIssuePlaces.
      case 'nationalIdIssuePlace': {
        const allowedIssuePlaces = (options && Array.isArray(options.nationalIdIssuePlaces) && options.nationalIdIssuePlaces.length)
          ? new Set(options.nationalIdIssuePlaces) : NATIONAL_ID_ISSUE_PLACES;
        if (val != null && val !== '' && !allowedIssuePlaces.has(val)) throw new HttpError(400, 'Nơi cấp CCCD/CMND không hợp lệ');
        profile.nationalIdIssuePlace = val || null;
        break;
      }
      // legalEntity/specialLaborStatus/currentWorkStatusDetail (10/2026, mẫu Excel 90 trường — droplist)
      // — cùng khuôn employmentType/workSchedule, dùng options.<key> nếu caller truyền danh mục thật.
      case 'legalEntity': {
        const allowedLegalEntities = (options && Array.isArray(options.legalEntities) && options.legalEntities.length)
          ? new Set(options.legalEntities) : LEGAL_ENTITIES;
        if (val != null && val !== '' && !allowedLegalEntities.has(val)) throw new HttpError(400, 'Đơn vị (pháp nhân) không hợp lệ');
        profile.legalEntity = val || null;
        break;
      }
      case 'specialLaborStatus': {
        const allowedSpecialLaborStatuses = (options && Array.isArray(options.specialLaborStatuses) && options.specialLaborStatuses.length)
          ? new Set(options.specialLaborStatuses) : null;
        if (allowedSpecialLaborStatuses && val != null && val !== '' && !allowedSpecialLaborStatuses.has(val)) {
          throw new HttpError(400, 'Đối tượng lao động đặc biệt không hợp lệ');
        }
        profile.specialLaborStatus = val ? String(val).trim().slice(0, 100) : null;
        break;
      }
      case 'currentWorkStatusDetail': {
        const allowedWorkStatusDetails = (options && Array.isArray(options.currentWorkStatusDetails) && options.currentWorkStatusDetails.length)
          ? new Set(options.currentWorkStatusDetails) : CURRENT_WORK_STATUS_DETAILS;
        if (val != null && val !== '' && !allowedWorkStatusDetails.has(val)) throw new HttpError(400, 'Tình trạng làm việc hiện tại không hợp lệ');
        const nextWorkStatusDetail = val || null;
        // Tự đồng bộ status <-> currentWorkStatusDetail (xem AUTO_ON_LEAVE_WORK_STATUS_DETAILS ở trên).
        const shouldAutoLeave = !!(nextWorkStatusDetail && AUTO_ON_LEAVE_WORK_STATUS_DETAILS.has(nextWorkStatusDetail));
        if (shouldAutoLeave && profile.status === 'ACTIVE') {
          profile.status = 'ON_LEAVE';
          profile.workStatusAutoSetLeave = true;
        } else if (!shouldAutoLeave && profile.workStatusAutoSetLeave && profile.status === 'ON_LEAVE') {
          profile.status = 'ACTIVE';
          profile.workStatusAutoSetLeave = false;
        }
        profile.currentWorkStatusDetail = nextWorkStatusDetail;
        break;
      }
      // 7 field "ngày" thuần mới (xem NEW_PLAIN_DATE_FIELDS) — dùng CHUNG 1 case, cùng khuôn validate
      // nationalIdIssueDate/retirementDate ở trên (chấp nhận rỗng, chỉ chặn chuỗi không parse được ngày).
      case 'currentWorkStatusFrom': case 'currentWorkStatusTo':
      case 'joinDateAtPredecessorUnit': case 'joinDateAtHcrc':
      case 'resignationNoticeDate': case 'resignationExpectedDate': case 'tenureBaseDate':
        if (val != null && val !== '' && isNaN(new Date(val).getTime())) throw new HttpError(400, `${PROFILE_FIELD_LABELS[field]} không hợp lệ`);
        profile[field] = val || null;
        break;
      // careerHistoryNote/hrNote (10/2026, mẫu Excel 90 trường — ghi chú văn bản tự do dài hơn mặc định
      // 300 ký tự của nhánh `default:` bên dưới) — LONG_NOTE_MAX_LEN = 2000.
      case 'careerHistoryNote': case 'hrNote':
        profile[field] = val == null ? null : String(val).trim().slice(0, LONG_NOTE_MAX_LEN);
        break;
      // emergencyContactAddress/workEmail/lastInternalTransferUnit/lastInternalTransferReason/
      // concurrentJobTitle (10/2026, mẫu Excel 90 trường) — ghi chú/địa chỉ/email tự do, rơi về
      // `default:` (trim + slice 300 ký tự) là ĐỦ, không cần case riêng.
      case 'dependents': {
        if (!Array.isArray(val)) throw new HttpError(400, 'Danh sách người phụ thuộc không hợp lệ');
        const cleaned = val.slice(0, 20).map((d, i) => {
          assertValidDependent(d, i);
          return {
            id: d.id || randomUUID(),
            fullName: String(d.fullName).trim().slice(0, 200),
            relationship: String(d.relationship).trim().slice(0, 50),
            dateOfBirth: d.dateOfBirth || null,
            taxCode: d.taxCode ? String(d.taxCode).trim().slice(0, 20) : null,
            // 6 field MỚI (10/2026, đối chiếu mẫu Excel "DATA NGUOI PHU THUOC" — tờ khai giảm trừ gia
            // cảnh thuế TNCN): Quốc tịch, Số CMND/Hộ chiếu người phụ thuộc, Thời gian tính giảm trừ (Từ
            // tháng/Đến tháng), Tháng cắt giảm trừ, Số tiền giảm trừ, Tháng kê khai.
            nationality: d.nationality ? String(d.nationality).trim().slice(0, 50) : null,
            idNumber: d.idNumber ? String(d.idNumber).trim().slice(0, 20) : null,
            deductionFromMonth: d.deductionFromMonth || null,
            deductionToMonth: d.deductionToMonth || null,
            deductionCutMonth: d.deductionCutMonth || null,
            deductionAmount: d.deductionAmount != null && String(d.deductionAmount).trim() !== '' ? Number(d.deductionAmount) : null,
            declarationMonth: d.declarationMonth || null
          };
        });
        profile.dependents = cleaned;
        break;
      }
      case 'education': {
        if (!Array.isArray(val)) throw new HttpError(400, 'Danh sách học vấn không hợp lệ');
        const cleaned = val.slice(0, 20).map((e, i) => {
          assertValidEducation(e, i);
          return {
            id: e.id || randomUUID(),
            degree: String(e.degree).trim().slice(0, 100),
            major: e.major ? String(e.major).trim().slice(0, 200) : null,
            school: String(e.school).trim().slice(0, 200),
            graduationYear: e.graduationYear ? Number(e.graduationYear) : null
          };
        });
        profile.education = cleaned;
        break;
      }
      case 'disciplinaryActions': {
        if (!Array.isArray(val)) throw new HttpError(400, 'Danh sách kỷ luật không hợp lệ');
        const cleaned = val.slice(0, 50).map((item, i) => {
          assertValidDisciplinaryAction(item, i);
          return {
            id: item.id || randomUUID(),
            date: item.date,
            type: String(item.type).trim().slice(0, 100),
            note: item.note ? String(item.note).trim().slice(0, 1000) : null,
            decidedBy: actorUsername, decidedByName: actorName || actorUsername,
            createdAt: item.createdAt || new Date().toISOString()
          };
        });
        profile.disciplinaryActions = cleaned;
        break;
      }
      case 'transfers': {
        if (!Array.isArray(val)) throw new HttpError(400, 'Danh sách Bổ nhiệm/Điều động không hợp lệ');
        const cleaned = val.slice(0, 50).map((item, i) => {
          assertValidTransfer(item, i);
          return {
            id: item.id || randomUUID(),
            type: item.type,
            oldUnit: item.oldUnit ? String(item.oldUnit).trim().slice(0, 200) : null,
            newUnit: item.newUnit ? String(item.newUnit).trim().slice(0, 200) : null,
            transferFromDate: item.transferFromDate,
            transferToDate: item.transferToDate || null,
            probationFromDate: item.probationFromDate || null,
            probationToDate: item.probationToDate || null,
            status: item.status && TRANSFER_STATUSES.has(item.status) ? item.status : (item.probationFromDate ? 'IN_PROBATION' : 'CONFIRMED'),
            note: item.note ? String(item.note).trim().slice(0, 1000) : null,
            decidedBy: actorUsername, decidedByName: actorName || actorUsername,
            createdAt: item.createdAt || new Date().toISOString()
          };
        });
        profile.transfers = cleaned;
        break;
      }
      // secondaryPositions (11/2026, theo yêu cầu người dùng) — mỗi phần tử LUÔN resolve từ 1 node
      // POSITION thật trong bản Cơ Cấu Tổ Chức ĐANG ÁP DỤNG (options.orgChartAppliedVersion — CALLER bắt
      // buộc phải truyền, cùng cách applyPositionAssignment() đòi orgChartVersion), snapshot lại jobTitle/
      // dept/positionLabel NGAY LÚC LƯU (không tự cập nhật lại nếu Cơ Cấu Tổ Chức đổi sau đó — cùng triết
      // lý snapshot với vị trí CHÍNH THỨC, tránh dữ liệu "trôi" nếu node bị đổi tên/xoá ở bản mới hơn).
      // Chặn trùng với vị trí CHÍNH THỨC hiện tại (kiêm nhiệm đúng vị trí mình đang giữ là vô nghĩa) và
      // trùng lặp NỘI BỘ trong chính danh sách đang gửi lên.
      case 'secondaryPositions': {
        // (11/2026) Đã GỠ chặn "tự gán chức vụ cho chính mình" ở đây — xem chú thích đầy đủ ngay trên
        // applyPositionAssignment() (phần vị trí CHÍNH THỨC) lý do gỡ.
        if (!Array.isArray(val)) throw new HttpError(400, 'Danh sách Vị trí kiêm nhiệm không hợp lệ');
        const orgChartVersion = options && options.orgChartAppliedVersion;
        const { findNearestDeptAncestor, buildNodeDisplayName } = require('./orgChart'); // require trễ — tránh vòng lặp require (cùng khuôn applyPositionAssignment())
        // LỖI ĐÃ VÁ (báo cáo người dùng 11/2026, ngay sau khi THROW phía dưới được thêm vào: "tôi đã bỏ
        // 1 dòng kiêm nhiệm ra nhưng lúc sau vẫn thấy có lại"): throw "chưa gắn đúng Phòng Ban chuẩn" áp
        // dụng cho MỌI phần tử trong mảng gửi lên, kể cả dòng ĐÃ LƯU TỪ TRƯỚC mà actor không hề đụng tới
        // (route này luôn nhận nguyên mảng TRẠNG THÁI ĐÍCH, không phải diff) — nếu 1 trong các dòng CŨ đã
        // lỡ lưu dept=null (đúng lỗi gốc đang vá), MỌI lần lưu sau (kể cả chỉ để BỎ 1 dòng KHÁC) đều bị
        // chặn vì dòng cũ đó vẫn còn trong mảng, actor không có cách nào gỡ dòng khác ra được nữa — dòng
        // tưởng đã bỏ thực ra chưa bao giờ lưu thành công, rồi lại "hiện lại" ở lần xem sau. Chỉ áp dụng
        // throw cho dòng MỚI THÊM (positionKey chưa có trong profile.secondaryPositions trước đó) — dòng
        // ĐÃ CÓ TỪ TRƯỚC (dù đang lỗi) vẫn được giữ nguyên/lưu lại bình thường như hành vi TRƯỚC v29.63,
        // không bị chặn chỉ vì "đứng chung mảng" với 1 thao tác khác — actor vẫn BỎ được dòng lỗi đó bất
        // cứ lúc nào (đơn giản là không đưa positionKey đó vào mảng gửi lên nữa).
        const existingPositionKeys = new Set((profile.secondaryPositions || []).map(sp => sp && sp.positionKey).filter(Boolean));
        const seenKeys = new Set();
        const cleaned = val.slice(0, 20).map((item, i) => {
          const positionKey = item && String(item.positionKey || '').trim();
          if (!positionKey) throw new HttpError(400, `Vị trí kiêm nhiệm dòng ${i + 1}: thiếu vị trí`);
          if (!orgChartVersion) throw new HttpError(400, 'Chưa có bản Cơ Cấu Tổ Chức nào được áp dụng — vào Cơ Cấu Tổ Chức tạo và áp dụng cây tổ chức trước khi gán vị trí kiêm nhiệm');
          const node = (orgChartVersion.nodes || []).find(n => n.positionKey === positionKey && n.nodeType === 'POSITION');
          if (!node) throw new HttpError(400, `Vị trí kiêm nhiệm dòng ${i + 1}: không tìm thấy vị trí này trong bản Cơ Cấu Tổ Chức đang áp dụng (có thể đã bị xoá/đổi ở bản mới hơn)`);
          if (positionKey === profile.positionKey) throw new HttpError(400, `Vị trí kiêm nhiệm dòng ${i + 1}: trùng với chức vụ CHÍNH THỨC hiện tại — không cần thêm kiêm nhiệm`);
          if (seenKeys.has(positionKey)) throw new HttpError(400, `Vị trí kiêm nhiệm dòng ${i + 1}: trùng với 1 dòng kiêm nhiệm khác đã chọn`);
          seenKeys.add(positionKey);
          // LỖI ĐÃ VÁ (báo cáo người dùng 11/2026: gán kiêm nhiệm xong vẫn báo "không nằm trong luồng
          // phê duyệt" dù đã khớp chức danh — kiểm lại thấy dept của dòng kiêm nhiệm bị null): KHÁC hẳn
          // applyPositionAssignment() (vị trí CHÍNH THỨC) ngay phía trên — hàm đó THROW lỗi rõ ràng nếu
          // node.requiresDept!==false mà không tìm được node cha DEPARTMENT có departmentRef, buộc
          // người gán phải vào Cơ Cấu Tổ Chức sửa trước. Nhánh kiêm nhiệm này TRƯỚC ĐÂY chỉ lặng lẽ gán
          // dept=null trong đúng tình huống đó — lưu được bình thường, KHÔNG báo gì, nhưng dòng kiêm
          // nhiệm vừa lưu sẽ KHÔNG BAO GIỜ khớp được bất kỳ bước duyệt "Theo vị trí" nào có yêu cầu đúng
          // Phòng Ban (matchesPositionPair()/clientMatchesPositionPair() so sp.dept===pair.dept, null
          // không khớp với chuỗi phòng ban thật) — người gán tưởng đã xong, không hề biết vị trí vừa
          // chọn thiếu Phòng Ban chuẩn trong Cơ Cấu Tổ Chức. Nay THROW cùng lỗi như vị trí chính thức,
          // chặn lưu ngay để người gán biết phải vào Cơ Cấu Tổ Chức gắn Phòng Ban cho node đó trước.
          let dept = null;
          // LỖI ĐÃ VÁ (11/2026, cùng lý do vị trí CHÍNH THỨC ở applyPositionAssignment() phía trên —
          // "phòng ban phải lấy từ cơ cấu tổ chức"): nhận departmentRef NẾU CÓ, đến nodeName của node
          // Phòng Ban cha khi chưa gắn departmentRef, trước khi coi là "chưa có phòng ban" thật sự.
          if (node.requiresDept !== false) {
            const deptNode = findNearestDeptAncestor(orgChartVersion, node);
            dept = deptNode?.departmentRef || deptNode?.nodeName || null;
            if (!dept) {
              // Dòng MỚI thêm -> chặn ngay. Dòng ĐÃ CÓ TỪ TRƯỚC -> KHÔNG chặn (xem chú thích
              // existingPositionKeys phía trên), giữ nguyên hành vi cũ: lặng lẽ gán dept=null, actor vẫn
              // lưu/bỏ dòng khác bình thường.
              if (!existingPositionKeys.has(positionKey)) {
                throw new HttpError(400, `Vị trí kiêm nhiệm dòng ${i + 1} ("${buildNodeDisplayName(orgChartVersion, node)}"): chưa nằm trong nhánh Phòng Ban nào trên Cơ Cấu Tổ Chức — vào Cơ Cấu Tổ Chức đặt vị trí này vào đúng Phòng Ban trước khi gán kiêm nhiệm`);
              }
            }
          }
          return {
            id: item.id || randomUUID(),
            positionKey, jobTitle: node.jobTitle, dept, positionLabel: buildNodeDisplayName(orgChartVersion, node),
            note: item.note ? String(item.note).trim().slice(0, 500) : null,
            decidedBy: actorUsername, decidedByName: actorName || actorUsername,
            createdAt: item.createdAt || nowVN()
          };
        });
        profile.secondaryPositions = cleaned;
        break;
      }
      default:
        profile[field] = val == null ? null : String(val).trim().slice(0, 300);
    }
  }
  if (!skipHistory && touchedFields.length) {
    const changed = touchedFields.filter(f => JSON.stringify(before[f]) !== JSON.stringify(profile[f]));
    if (changed.includes('dependents') && profile.username && profile.username === actorUsername && !sameDependents(before.dependents, profile.dependents)) { profile.dependents = before.dependents; throw new HttpError(403, 'Không tự sửa người phụ thuộc của chính mình ở đây. Hãy khai ở Hồ Sơ Của Tôi để người khác xác nhận'); }
    if (changed.length) {
      profile.profileEditHistory = profile.profileEditHistory || [];
      profile.profileEditHistory.push({
        id: randomUUID(), type: 'EDIT',
        changedFields: changed.map(f => PROFILE_FIELD_LABELS[f] || f),
        by: actorUsername || 'system', byName: actorName || actorUsername || 'system',
        createdAt: nowVN()
      });
    }
  }
  profile.updatedAt = nowVN();
  profile.updatedBy = actorUsername;
}

// HR-only: đổi status thủ công (ON_LEAVE <-> ACTIVE). KHÔNG cho set DRAFT/INACTIVE tay — 2 trạng thái
// đó chỉ do computeHrProcessProgress() (Onboarding/Offboarding hoàn tất) đặt, tránh HR lỡ tay đóng nhầm
// hồ sơ 1 người đang thực sự làm việc.
function assertValidManualStatusTransition(currentStatus, nextStatus) {
  if (!STATUSES.has(nextStatus)) throw new HttpError(400, 'Trạng thái không hợp lệ');
  if (!['ACTIVE', 'ON_LEAVE'].includes(nextStatus)) {
    throw new HttpError(400, 'Chỉ chuyển tay được giữa "Đang làm việc" và "Nghỉ dài hạn" — DRAFT/Đã nghỉ việc do hệ thống tự đặt theo quy trình Onboarding/Offboarding');
  }
  if (currentStatus === 'DRAFT') throw new HttpError(400, 'Hồ sơ còn ở giai đoạn chuẩn bị (chưa hoàn tất Onboarding), chưa đổi trạng thái tay được');
  if (currentStatus === 'INACTIVE') throw new HttpError(400, 'Hồ sơ đã nghỉ việc — không đổi trạng thái tay được');
}

// autoRevertExpiredWorkStatusLeaves(list) — job hằng ngày (xem jobs/workStatusAutoRevert.js): hồ sơ nào
// đang ON_LEAVE do TỰ ĐỘNG đặt (profile.workStatusAutoSetLeave===true, xem AUTO_ON_LEAVE_WORK_STATUS_DETAILS
// ở applyProfileEdit() case 'currentWorkStatusDetail') MÀ "Đến ngày" (currentWorkStatusTo) đã qua, thì tự
// trả status về ACTIVE + xoá cờ — KHÔNG đụng tới currentWorkStatusDetail/From/To (giữ nguyên để HR còn
// thấy lịch sử, tự xoá tay khi nào thấy cần). KHÔNG đụng tới hồ sơ ON_LEAVE do HR tự bấm tay (cờ không
// bật). Trả về mảng employeeCode đã bị đổi (để job ghi log/thống kê, không bắt buộc dùng).
function autoRevertExpiredWorkStatusLeaves(list) {
  const today = todayISO();
  const reverted = [];
  for (const p of list || []) {
    if (!p || p.status !== 'ON_LEAVE' || !p.workStatusAutoSetLeave) continue;
    if (!p.currentWorkStatusTo || p.currentWorkStatusTo >= today) continue;
    p.status = 'ACTIVE';
    p.workStatusAutoSetLeave = false;
    p.updatedAt = nowVN();
    p.updatedBy = 'system';
    reverted.push(p.employeeCode);
  }
  return reverted;
}

// ===== Báo Cáo Nhân Sự (9/2026, theo yêu cầu người dùng) =====
// employeeProfiles/laborContracts bị chặn hẳn khỏi GET /api/reports chung (dữ liệu CỰC NHẠY CẢM — xem
// CLAUDE.md + routes/data.js) nên KHÔNG đi theo khuôn báo cáo module thường — route thống kê RIÊNG (GET
// /api/hr-profile/reports), tính THUẦN ở đây (test được không cần HTTP) để route chỉ còn việc gọi hàm +
// gác quyền (CẦN CẢ hrProfileManage LẪN hrContractManage/admin — CÙNG mức chặt như GET .../history, vì
// vẫn lộ số liệu lương qua đường tăng lương/hợp đồng).
//
// nowVN()/createdAt/updatedAt là chuỗi "HH:mm:ss d/M/yyyy" (KHÔNG sort/so sánh khoảng ngày được bằng
// chuỗi trực tiếp) — 2 helper dưới đây tách phần ngày thật (YYYY-MM-DD) để lọc theo from/to, bản sao
// tối giản của parseVNDateTime() (lib/recordActions.js/public/js/core.js) — KHÔNG require thẳng
// lib/recordActions.js (file rất lớn, không cần vòng phụ thuộc mới chỉ vì 1 hàm parse ngày).
function parseVNDateTimeLocal(str) {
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
function isInDateRange(dateStr, from, to) {
  if (!dateStr) return false;
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}
function isSalaryAmendmentType(amendmentType) {
  return String(amendmentType || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes('luong');
}

// computeTenureYears() (GĐ1, 10/2026 — đối chiếu cột "Thâm niên" ở file Excel quản lý thủ công của
// Nhân Sự, theo yêu cầu người dùng) — TÍNH KHI HIỂN THỊ, KHÔNG lưu thành field riêng trên hồ sơ (đã xác
// nhận từ trước — xem chú thích ở reactivateForRehire(): "tính thâm niên theo Ngày hiệu lực hợp đồng lao
// động MỚI sẽ tạo, không phải field riêng"). Bản pure, tự chứa (KHÔNG require lib/attendance.js — hàm
// tương tự ở đó (computeAnnualLeaveDays()) gắn liền logic tính ngày phép, không tách riêng được thành
// tiện ích dùng chung mà không đụng tới code phép năm đang hoạt động ổn định — viết bản riêng ở đây để
// tuyệt đối không ảnh hưởng module Công & Phép). startDate: chuỗi "YYYY-MM-DD" (thường là ngày hiệu lực
// hợp đồng ĐẦU TIÊN của nhân viên, do caller tự chọn đúng bản ghi truyền vào). referenceDate: mặc định
// hôm nay (localDateStr(new Date())) nếu không truyền.
function computeTenureYears(startDate, referenceDate) {
  if (!startDate) return null;
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return null;
  const ref = referenceDate ? new Date(referenceDate) : new Date(todayISO());
  if (Number.isNaN(ref.getTime()) || ref < start) return null;
  const years = (ref.getTime() - start.getTime()) / (365.25 * 86400000);
  return Math.round(years * 10) / 10;
}

// Gộp employeeProfiles + laborContracts thành các chỉ số thống kê cơ bản người dùng yêu cầu: nhân sự
// vào làm/nghỉ việc, tăng lương, thay đổi HĐLĐ khác, hợp đồng mới/gia hạn/sắp hết hạn, thăng chức/đổi
// chức danh — lọc theo khoảng thời gian [from, to] (chuỗi "YYYY-MM-DD", bỏ trống 1 hoặc cả 2 = không
// giới hạn đầu đó) áp dụng cho MỌI mục (trừ "sắp hết hạn" — luôn tính từ HÔM NAY, không phụ thuộc
// from/to, vì đây là cảnh báo thời điểm hiện tại chứ không phải thống kê quá khứ). contractStatus (tuỳ
// chọn): lọc riêng phần liệt kê hợp đồng theo đúng 1 trạng thái.
// v33.22: ngày vào, ngày nghỉ lấy theo lib/hrMovement.js (không theo ngày nhập, ngày sửa hồ sơ); hợp đồng tính theo ngày bắt đầu, bỏ bản nháp.
function computeHrReportSummary(profiles, contracts, filters, hrProcesses) {
  const from = filters?.from || '';
  const to = filters?.to || '';
  const contractStatus = filters?.contractStatus || '';
  const profileList = profiles || [];
  const contractList = contracts || [];
  const today = todayISO();
  const people = move.movements(profileList, contractList, hrProcesses), byCode = new Map(people.map(x => [x.profile.employeeCode, x]));
  const newest = (x, y) => y.date.localeCompare(x.date) || x.employeeCode.localeCompare(y.employeeCode);

  const joiners = people.flatMap(({ profile, stays }) => stays.filter(s => isInDateRange(s.join, from, to)).map(s => ({ employeeCode: profile.employeeCode, date: s.join, again: s.again }))).sort(newest);
  const leavers = people.flatMap(({ profile, stays }) => stays.filter(s => isInDateRange(s.leave, from, to)).map(s => ({ employeeCode: profile.employeeCode, date: s.leave }))).sort(newest);
  const missingDates = move.missingOf(people);

  // Hợp đồng của người chưa đi làm (hồ sơ nháp, đã huỷ nhận việc) hoặc không còn hồ sơ thì không tính.
  const signed = contractList.filter(c => c.status !== 'DRAFT' && byCode.has(c.employeeCode)), own = new Map();
  for (const c of signed) own.set(c.employeeCode, [...(own.get(c.employeeCode) || []), c]);
  const inPeriod = signed.filter(c => isInDateRange(move.dayOf(c.startDate), from, to));
  const newContracts = inPeriod.map(c => ({ employeeCode: c.employeeCode, code: c.code, contractType: c.contractType, date: move.dayOf(c.startDate) })).sort(newest);
  const renewedContracts = inPeriod.filter(c => move.isRenewal(c, own.get(c.employeeCode), byCode.get(c.employeeCode).stays))
    .map(c => ({ employeeCode: c.employeeCode, code: c.code, renewalIndex: c.renewalIndex, date: move.dayOf(c.startDate) })).sort(newest);

  const { expiringSoon, overdueContracts } = contractsNeedingAction(profileList, contractList);

  const salaryIncreases = [], salaryOthers = [];
  const otherAmendments = [];
  for (const c of contractList) {
    for (const a of (c.amendments || [])) {
      if (a.cancelled) continue; // phụ lục đổi lương đã huỷ trước khi áp dụng
      if (!isInDateRange(a.effectiveDate, from, to)) continue;
      const entry = { employeeCode: c.employeeCode, code: c.code, amendmentType: a.amendmentType, oldValue: a.oldValue, newValue: a.newValue, date: a.effectiveDate };
      if (!isSalaryAmendmentType(a.amendmentType)) { otherAmendments.push(entry); continue; }
      if (a.effectiveDate > today) { salaryOthers.push({ ...entry, note: 'Chưa tới ngày áp dụng' }); continue; }
      const way = move.salaryDirection(a);
      if (way === 'UP') salaryIncreases.push(entry); else salaryOthers.push({ ...entry, note: way === 'DOWN' ? 'Giảm' : 'Không rõ tăng hay giảm' });
    }
  }

  const positionChanges = [];
  for (const p of profileList) {
    for (const h of (p.positionHistory || [])) {
      if (!isInDateRange(h.effectiveDate, from, to)) continue;
      positionChanges.push({
        employeeCode: p.employeeCode, date: h.effectiveDate,
        isNewAppointment: !h.oldPositionKey,
        oldPositionLabel: h.oldPositionLabel, newPositionLabel: h.newPositionLabel
      });
    }
  }

  const contractsByStatus = contractStatus ? contractList.filter(c => c.status === contractStatus) : contractList;

  return {
    joiners, leavers, missingDates, newContracts, renewedContracts, expiringSoon, overdueContracts, salaryIncreases, salaryOthers, otherAmendments, positionChanges,
    contractsByStatus: contractsByStatus.map(c => ({ employeeCode: c.employeeCode, code: c.code, status: c.status, contractType: c.contractType, startDate: c.startDate, endDate: c.endDate })),
    counts: {
      joiners: joiners.length, leavers: leavers.length, newContracts: newContracts.length,
      renewedContracts: renewedContracts.length, expiringSoon: expiringSoon.length, overdueContracts: overdueContracts.length,
      rejoiners: joiners.filter(j => j.again).length, missingDates: missingDates.length, salaryOthers: salaryOthers.length,
      salaryIncreases: salaryIncreases.length, otherAmendments: otherAmendments.length,
      positionChanges: positionChanges.length, contractsByStatus: contractsByStatus.length
    }
  };
}

// Hợp đồng đang hiệu lực cần xử lý, tính từ hôm nay: sắp hết hạn trong 30 ngày, và đã quá hạn mà chưa gia hạn hay chấm dứt. Bỏ người đã nghỉ việc.
function contractsNeedingAction(profiles, contracts) {
  const today = todayISO(), limit = localDateStr(new Date(Date.now() + 30 * 86400000)), left = new Set((profiles || []).filter(p => p.status === 'INACTIVE').map(p => p.employeeCode));
  const live = (contracts || []).filter(c => c.status === 'ACTIVE' && c.endDate && !left.has(c.employeeCode)).map(c => ({ employeeCode: c.employeeCode, code: c.code, endDate: c.endDate })).sort((a, b) => a.endDate.localeCompare(b.endDate));
  return { expiringSoon: live.filter(c => c.endDate >= today && c.endDate <= limit), overdueContracts: live.filter(c => c.endDate < today) };
}

// Số tuyển mới (người vào làm trong tháng, gồm người vào lại) và số hợp đồng ký tiếp, theo từng đơn vị. month: "YYYY-MM", trống là tất cả.
function sumBlocks(rows, fields) {
  return Object.fromEntries(Object.keys(move.BLOCKS).map(b => [b, Object.fromEntries(fields.map(f => [f, rows.filter(r => r.classification === b).reduce((s, r) => s + r[f], 0)]))]));
}
function computeMonthlyHrReport(profiles, contracts, options) {
  const month = options?.month || '', from = month ? `${month}-01` : '', to = month ? `${month}-31` : '';
  const people = move.movements(profiles, contracts, options?.hrProcesses), byDept = new Map(), fields = ['newHires', 'rejoins', 'renewals'], own = new Map();
  const bump = (dept, field) => {
    const key = dept || move.UNKNOWN_DEPT;
    if (!byDept.has(key)) byDept.set(key, { dept: key, classification: move.classify(key, options?.storeTypes, options?.stores), newHires: 0, rejoins: 0, renewals: 0 });
    byDept.get(key)[field]++;
  };
  for (const c of contracts || []) if (c.status !== 'DRAFT') own.set(c.employeeCode, [...(own.get(c.employeeCode) || []), c]);
  for (const { profile, stays } of people) {
    for (const s of stays) if (isInDateRange(s.join, from, to)) { bump(profile.dept, 'newHires'); if (s.again) bump(profile.dept, 'rejoins'); }
    const list = own.get(profile.employeeCode) || [];
    for (const c of list) if (isInDateRange(move.dayOf(c.startDate), from, to) && move.isRenewal(c, list, stays)) bump(c.dept || profile.dept, 'renewals');
  }
  const rows = Array.from(byDept.values()).sort((a, b) => a.dept.localeCompare(b.dept, 'vi'));
  return { month, rows, totals: Object.fromEntries(fields.map(f => [f, rows.reduce((s, r) => s + r[f], 0)])), byClassification: sumBlocks(rows, fields), missingDates: move.missingOf(people) };
}

// Biến động theo tuần: đầu tuần, tăng, giảm, cuối tuần, luỹ kế từ đầu năm; theo đơn vị hiện tại của từng người.
// Người thiếu ngày vào hoặc ngày nghỉ không tính vào số nào, trả riêng ở missingDates.
function computeWeeklyHeadcountFlow(profiles, contracts, options) {
  const weekStart = options?.weekStart || '', weekEnd = options?.weekEnd || '';
  const yearStart = options?.yearStart || (weekStart ? `${weekStart.slice(0, 4)}-01-01` : '');
  const people = move.movements(profiles, contracts, options?.hrProcesses), byDept = new Map();
  for (const { profile, stays } of people) for (const s of stays) if (!s.missing) { const k = profile.dept || move.UNKNOWN_DEPT; byDept.set(k, [...(byDept.get(k) || []), s]); }
  const dayBefore = weekStart ? new Date(new Date(weekStart).getTime() - 86400000).toISOString().slice(0, 10) : '';
  const headcount = (list, day) => (day ? list.filter(s => s.join <= day && (!s.leave || s.leave > day)).length : 0), count = (list, key, a, b) => list.filter(s => isInDateRange(s[key], a, b)).length;
  const rows = [...byDept].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([dept, list]) => ({
    dept, classification: move.classify(dept, options?.storeTypes, options?.stores),
    startOfWeek: headcount(list, dayBefore), increased: count(list, 'join', weekStart, weekEnd), decreased: count(list, 'leave', weekStart, weekEnd), endOfWeek: headcount(list, weekEnd),
    cumulativeIncreased: count(list, 'join', yearStart, weekEnd), cumulativeDecreased: count(list, 'leave', yearStart, weekEnd)
  })).filter(r => r.startOfWeek || r.endOfWeek || r.cumulativeIncreased || r.cumulativeDecreased || r.increased || r.decreased);
  const fields = ['startOfWeek', 'increased', 'decreased', 'endOfWeek', 'cumulativeIncreased', 'cumulativeDecreased'];
  return { weekStart, weekEnd, yearStart, rows, totals: Object.fromEntries(fields.map(f => [f, rows.reduce((s, r) => s + r[f], 0)])), byClassification: sumBlocks(rows, fields), missingDates: move.missingOf(people) };
}

// computeSalaryAdjustmentHistory() (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel
// "DATA_DIEUCHINH_LUONG") — liệt kê TOÀN BỘ lần điều chỉnh lương (amendments[] loại lương, xem
// isSalaryAmendmentType()) của mọi hợp đồng, kèm phòng ban tra từ hồ sơ. LƯU Ý: hệ thống ghi mỗi lần
// điều chỉnh dạng "1 loại thay đổi + giá trị cũ/mới" (KHÔNG tách riêng từng khoản lương CB/thưởng/phụ
// cấp như mẫu Excel gốc 26 cột) — hàm này xuất ĐÚNG dữ liệu đang có, không bịa thêm cột không có dữ liệu
// thật (đã thống nhất với người dùng khi phân tích gap).
function computeSalaryAdjustmentHistory(profiles, contracts, filters) {
  const from = filters?.from || '';
  const to = filters?.to || '';
  const deptByCode = new Map((profiles || []).map(p => [p.employeeCode, p.dept || '']));
  const rows = [];
  for (const c of (contracts || [])) {
    for (const a of (c.amendments || [])) {
      if (a.cancelled) continue; // phụ lục đổi lương đã huỷ trước khi áp dụng
      if (!isSalaryAmendmentType(a.amendmentType)) continue;
      if (!isInDateRange(a.effectiveDate, from, to)) continue;
      rows.push({
        employeeCode: c.employeeCode, dept: deptByCode.get(c.employeeCode) || '',
        contractCode: c.code, amendmentType: a.amendmentType,
        oldValue: a.oldValue, newValue: a.newValue,
        applyDate: a.applyDate || '', effectiveDate: a.effectiveDate, note: a.note || ''
      });
    }
  }
  rows.sort((x, y) => (y.effectiveDate || '').localeCompare(x.effectiveDate || ''));
  return { rows, total: rows.length };
}

// computeTransfersReport() (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel
// "DATA_DIEUCHUYEN&THU THACH") — liệt kê TOÀN BỘ lần Bổ nhiệm/Miễn nhiệm/Điều động đã ghi nhận
// (profile.transfers[], xem assertValidTransfer()) trên toàn công ty, lọc theo khoảng ngày điều chuyển
// và (tuỳ chọn) đúng 1 loại thao tác.
function computeTransfersReport(profiles, filters) {
  const from = filters?.from || '';
  const to = filters?.to || '';
  const type = filters?.type || '';
  const rows = [];
  for (const p of (profiles || [])) {
    for (const t of (p.transfers || [])) {
      if (type && t.type !== type) continue;
      if (!isInDateRange(t.transferFromDate, from, to)) continue;
      rows.push({
        employeeCode: p.employeeCode, dept: p.dept || '',
        type: t.type, typeLabel: TRANSFER_TYPE_LABELS[t.type] || t.type,
        oldUnit: t.oldUnit || '', newUnit: t.newUnit || '',
        transferFromDate: t.transferFromDate, transferToDate: t.transferToDate || '',
        probationFromDate: t.probationFromDate || '', probationToDate: t.probationToDate || '',
        status: t.status, statusLabel: TRANSFER_STATUS_LABELS[t.status] || t.status, note: t.note || ''
      });
    }
  }
  rows.sort((x, y) => (y.transferFromDate || '').localeCompare(x.transferFromDate || ''));
  return { rows, total: rows.length };
}

// computeDependentsReport() (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA NGUOI PHU
// THUOC") — làm phẳng profile.dependents[] của TOÀN BỘ nhân viên thành 1 dòng/người phụ thuộc, kèm Mã
// NV/Phòng Ban/MST người nộp thuế (chính nhân viên) để khớp đúng khuôn mẫu Excel gốc.
function computeDependentsReport(profiles) {
  const rows = [];
  for (const p of (profiles || [])) {
    if (p.status === 'INACTIVE') continue; // người đã nghỉ việc
    for (const d of (p.dependents || [])) {
      rows.push({
        employeeCode: p.employeeCode, dept: p.dept || '', taxpayerTaxCode: p.taxCode || '',
        fullName: d.fullName, dateOfBirth: d.dateOfBirth || '', taxCode: d.taxCode || '',
        nationality: d.nationality || '', idNumber: d.idNumber || '', relationship: d.relationship,
        deductionFromMonth: d.deductionFromMonth || '', deductionToMonth: d.deductionToMonth || '',
        deductionCutMonth: d.deductionCutMonth || '', deductionAmount: d.deductionAmount,
        declarationMonth: d.declarationMonth || '',
        source: (p.profileEditHistory || []).some(h => h.by && h.by === p.username && (h.changedFields || []).includes(PROFILE_FIELD_LABELS.dependents)) ? 'Nhân viên từng tự khai' : ''
      });
    }
  }
  return { rows, total: rows.length };
}

// computeSecondaryPositionsReport() (11/2026, theo yêu cầu người dùng — "kiêm nhiệm chỉ có báo cáo kiêm
// nhiệm thôi, không tính vào headcount") — snapshot TRẠNG THÁI HIỆN TẠI (không có khoảng ngày để lọc,
// cùng khuôn computeDependentsReport() ở trên — kiêm nhiệm không phải sự kiện theo mốc thời gian). Bỏ
// qua hồ sơ INACTIVE (đã nghỉ việc — kiêm nhiệm không còn ý nghĩa).
function computeSecondaryPositionsReport(profiles) {
  const rows = [];
  for (const p of (profiles || [])) {
    if (p.status === 'INACTIVE') continue;
    for (const sp of (p.secondaryPositions || [])) {
      rows.push({
        employeeCode: p.employeeCode, dept: p.dept || '', jobTitle: p.jobTitle || '',
        secondaryPositionLabel: sp.positionLabel || '', secondaryJobTitle: sp.jobTitle || '', secondaryDept: sp.dept || '',
        note: sp.note || '', decidedByName: sp.decidedByName || '', createdAt: sp.createdAt || ''
      });
    }
  }
  return { rows, total: rows.length };
}

// computeHrDashboardSummary() (11/2026, theo yêu cầu người dùng — "1 phần dạng dashboard... lấy những
// thông tin brief") — số liệu tổng quan CHỈ thuộc phạm vi module Nhân Sự (không lặp lại Báo Cáo Định
// Biên vốn đã có màn riêng ở Cơ Cấu Tổ Chức, xem lib/headcountReport.js — dashboard này chỉ dẫn link
// sang đó ở client, không tính lại). ACTIVE_LIKE = ACTIVE hoặc ON_LEAVE (đang thật sự là nhân sự công ty).
function computeHrDashboardSummary(profiles, contracts, hrProcesses, storeTypes, stores) {
  const profileList = profiles || [];
  const activeLike = profileList.filter(p => p.status === 'ACTIVE' || p.status === 'ON_LEAVE');
  const byClassification = { HO: 0, STCH: 0, WH: 0, NONE: 0 };
  for (const p of activeLike) byClassification[move.classify(p.dept, storeTypes, stores)]++;

  // Onboarding đang chạy: đã đi làm thì là thử việc (cùng nguồn với Báo Cáo Định Biên), chưa đi làm mới là chuẩn bị gia nhập.
  const working = new Set(activeLike.map(p => p.employeeCode)), running = (hrProcesses || []).filter(h => h.status === 'IN_PROGRESS'), onboarding = running.filter(h => h.processType === 'ONBOARDING');
  const onProbation = new Set(onboarding.filter(h => working.has(h.employeeCode)).map(h => h.employeeCode)).size;
  const { expiringSoon, overdueContracts } = contractsNeedingAction(profileList, contracts);
  return {
    totalActive: activeLike.length,
    onLeave: activeLike.filter(p => p.status === 'ON_LEAVE').length,
    byClassification,
    onboardingInProgress: onboarding.filter(h => !working.has(h.employeeCode)).length, onProbation, offboardingInProgress: running.filter(h => h.processType === 'OFFBOARDING').length,
    expiringSoonCount: expiringSoon.length, overdueContractCount: overdueContracts.length,
    transfersInProbation: activeLike.reduce((n, p) => n + (p.transfers || []).filter(t => t.status === 'IN_PROBATION').length, 0)
  };
}

module.exports = {
  personName,
  assertNotOwnPosition, assertOwnLinkKeepsPosition, OWN_POSITION_ERROR,
  STATUSES, GENDERS, EMPLOYMENT_TYPES, WORK_SCHEDULES, MARITAL_STATUSES, SENSITIVE_FIELDS, SENSITIVE_FIELD_LABELS, SELF_EDITABLE_FIELDS, HR_ONLY_EDITABLE_FIELDS, PROFILE_FIELD_LABELS,
  ONBOARDING_QUEUE_EDITABLE_FIELDS, ONBOARDING_QUEUE_EDITABLE_FIELDS_PROCESS_MANAGER, redactFieldsForOnboardingQueueActor,
  classifyOnboardingQueueBypassActor, resolveOnboardingQueueBypassTier,
  TRANSFER_TYPES, TRANSFER_TYPE_LABELS, TRANSFER_STATUSES, TRANSFER_STATUS_LABELS,
  computeMonthlyHrReport, computeWeeklyHeadcountFlow, computeSalaryAdjustmentHistory, computeTransfersReport, computeDependentsReport, computeSecondaryPositionsReport, computeHrDashboardSummary,
  CURRENT_WORK_STATUS_DETAILS, NATIONAL_ID_ISSUE_PLACES, LEGAL_ENTITIES,
  sanitizeManagerVisibleFields, sanitizeSelfVisibleFields, stripSelfHiddenFields,
  generateEmployeeCode, deptCodeOf, searchInactiveProfilesForRehire, reactivateForRehire,
  findProfile, findProfileByUsername, findAutoLinkableAccount, autoLinkUnlinkedProfiles, defaultProfile, createDraftProfileForOnboarding, ensureDraftProfile, linkAccount, relinkAccount, renameEmployeeCode, createManualProfile, updateProfileFromImport, applyProcessCompletion,
  diffUserRenamesAndDeletions, cascadeUsernameChangesToProfiles, cascadeUsernameChangesToManagerUsername,
  cancelOnboardingQueueProfile, markLeft, probationFailed, endAfterProbation, submitDependents, reviewDependents, terminateProbationProfile, terminateProfileOnContractEnd, isCancelledQueuePlaceholder,
  assertNationalIdNotDuplicated, normalizeNationalIdForMatch,
  canViewFullProfile, hasAdminProfileAccess, canViewLimitedProfile, canManageProfiles, getProfileForViewer, resolveWiredReadOnlyFields, filterWiredFieldsForViewer,
  canCreateProfiles, canEditProfiles, canFullViewProfiles,
  applyProfileEdit, applyPositionAssignment, clearPositionAssignmentForce, assertValidManualStatusTransition, resolveProfileDisplayName,
  countCommittedProfilesForPositionKey, autoAssignOnboardingPosition, fillMissingPositionFromOnboarding, syncPositionFromOnboarding, clearBackfilledPosition,
  computeHrReportSummary, computeTenureYears,
  AUTO_ON_LEAVE_WORK_STATUS_DETAILS, autoRevertExpiredWorkStatusLeaves
};
