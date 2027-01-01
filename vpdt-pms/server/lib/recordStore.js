// lib/recordStore.js — Kho lưu trữ DÙNG CHUNG cho các collection "hồ sơ nghiệp vụ" dùng chung 2 engine
// generic lib/createValidation.js (tạo mới) + lib/workflowEngine.js (duyệt theo bước).
//
// LỊCH SỬ (Bước 6-7g, không còn áp dụng — giữ lại để hiểu các comment cũ rải rác trong file): ban đầu
// (Bước 6c-6j) các collection ở đây dùng CHUNG 1 bảng `dbo.Records` (cột Collection phân biệt từng
// loại). Từ Bước 7, mỗi collection dần "tốt nghiệp" sang 1 bảng SQL riêng có cột lọc thật
// (DEDICATED_TABLES bên dưới). Tới Bước 7g, TOÀN BỘ collection từng ở `dbo.Records` đã tốt nghiệp hết —
// bảng `dbo.Records` cùng mọi code path đọc/ghi thẳng nó đã bị gỡ bỏ hoàn toàn (không còn tầng "bảng
// dùng chung" nào nữa, chỉ còn 2 tầng: bảng riêng (DEDICATED_TABLES) hoặc AppData JSON — collection MỚI
// từ nay bắt buộc có bảng riêng ngay từ đầu, không còn đường tắt "cứ để tạm ở bảng chung").
//
// getAllForCollection/createForCollection/withLockedRecordForCollection là điểm gọi DUY NHẤT mà
// routes/create.js, routes/workflow.js, routes/data.js cần biết tới — tự động dùng bảng riêng nếu
// collection đã có trong DEDICATED_TABLES, ngược lại rơi về đường AppData cũ (withLockedAppDataValue) —
// code gọi không cần biết/quan tâm collection đó đã có bảng riêng hay chưa.
const fs = require('fs');
const path = require('path');
const { getPool, sql } = require('../db');
const { getAppDataValue, withLockedAppDataValue } = require('./appData');
const { HttpError } = require('./httpErrors');
const { insertSystemLog } = require('./systemLogStore');

// Collection quản lý bởi recordStore.js (KHÔNG còn ở AppData JSON blob) — thêm dần theo đúng lộ trình
// đã thống nhất, mỗi bước 1 collection (Bước 6c: submissions, Bước 6d: docs, Bước 6e: carRegs, Bước 6f:
// officeReqs, Bước 6g:
// contracts, Bước 6h: meetings, Bước 6i: meetingMinutes, Bước 6j: internalPosts — bước CUỐI của lộ
// trình Bước 6). Khác 4 collection Bước 6c-6f (dùng chung 2 engine
// createValidation.js/workflowEngine.js qua routes/create.js + routes/workflow.js),
// contracts/meetings/meetingMinutes/internalPosts SỬA qua route riêng đơn giản (routes/records.js
// POST /contracts/:id/edit, POST /minutes/:id/edit, POST /internalPosts/:id/<action>,
// routes/meetingActions.js POST /:id/approve|cancel) — vẫn dùng được đúng dispatch
// withLockedRecordForCollection() ở đây vì các hàm sửa chỉ cần 1 bản ghi (không cần cả collection).
// meetingMinutes còn có thêm route XOÁ (POST /minutes/:id/delete) — collection ĐẦU TIÊN trong nhóm này
// cần xoá 1 dòng, xem deleteRecordForCollection() bên dưới. internalPosts trước Bước 6j chỉ có route
// TẠO qua createValidation.js — 5 hành động tương tác (đánh dấu đã đọc/thích/bình luận/đăng ký đào tạo)
// vẫn ghi thẳng qua đường /api/data/internalPosts chung, không xác thực gì — đã xây route riêng cho cả
// 5 hành động này trong routes/records.js TRƯỚC KHI migrate storage ở bước này (xem
// lib/recordActions.js phần "TRUYỀN THÔNG NỘI BỘ").
// trainingCourses (Đợt 4): catalog "Chương Trình" — id+name+category+description, TÁI SỬ DỤNG được cho
// nhiều trainingClasses/trainingDocuments (courseId, tuỳ chọn) — cùng khuôn budgetTemplates ở trên
// (catalog nhỏ, quản lý qua create/delete chung, không cần bảng riêng).
// trainingPlans (Đợt 5): "Kế Hoạch Đào Tạo" theo tháng — cùng khuôn trainingCourses ở trên (catalog nhỏ,
// quản lý qua create/edit/delete chung), số thực tế (actual) hoàn toàn KHÔNG lưu ở đây — tính SỐNG từ
// trainingClasses/trainingRegistrations tại thời điểm xem (xem index.html renderTrainingPlanDashboard()).
// onboardingPaths/onboardingProgress (Đợt 6, Đào Tạo Tân Binh): onboardingPaths là catalog tái sử dụng
// (cùng khuôn trainingCourses), onboardingProgress là 1 dòng/1 nhân viên được phân công — hạn Giai đoạn
// 1/2/3 tính SỐNG từ onboardingProgress.startDate (đã snapshot lúc phân công) tại thời điểm xem, KHÔNG
// lưu deadline, cùng tinh thần trainingPlans ở trên.
// uniformTransfers (Phase 2, Đồng Phục — "Điều Chuyển Kho Giữa Các Siêu Thị"): cùng khuôn
// uniformIssuances/uniformStockAdjustments (bản ghi build bởi hành động riêng ở lib/recordActions.js,
// không qua engine tạo mới chung lib/createValidation.js — xem buildUniformTransfer()), đăng ký ở đây
// để dùng chung getAllForCollection()/insertRecord()/withLockedRecordForCollection() thay vì tự viết
// đường lưu riêng.
// hrFeedback (Nhân Sự — "HCRC Đồng Hành"): câu hỏi RIÊNG TƯ của từng nhân viên gửi lên bộ phận Nhân
// Sự (mô hình 1 hỏi – 1 đáp), tạo qua engine chung lib/createValidation.js (mở cho mọi nhân viên,
// không cần quyền riêng — cùng khuôn itSupportTickets), trả lời/đánh dấu đã đọc qua 2 route riêng ở
// routes/records.js (respondToHrFeedback()/markHrFeedbackRead() ở lib/recordActions.js).
// trainingDocumentProgress (video 0.5x-1.5x/xem hết PDF mới tính hoàn thành): 1 dòng/1 (tài liệu, người
// dùng) theo dõi giây đã xem xa nhất (video)/trang đã xem (PDF) — xem lib/recordActions.js
// computeTrainingDocumentProgressUpdate() + routes/records.js POST trainingDocuments/:id/track-progress.
// Cùng khuôn trainingTestSubmissions (không có createValidation.js riêng — route tự quản lý upsert theo
// khoá tự nhiên docId+username thay vì qua validateAndPrepareCreate(), vì đây không phải "tạo 1 hồ sơ độc
// lập theo lựa chọn người dùng" mà là 1 dòng trạng thái server tự cập nhật liên tục).
// hrProcesses (Nhân Sự > Onboarding / Offboarding v2 — checklist theo giai đoạn, xem
// lib/createValidation.js) — cố ý đặt tiền tố "hr" (KHÔNG dùng bare "process*") để không đụng tên với
// onboardingPaths/onboardingProgress ("Đào Tạo Tân Binh", hoàn toàn khác nghiệp vụ, đã có sẵn trong danh
// sách này từ trước). Thay hẳn cho hrOnboardingRequests/hrOffboardingRequests (bản v1, đã gỡ).
// payrollPeriods/payslips (Nhân Sự > Lương, xem lib/payroll.js đầu file cho toàn bộ điều chỉnh so với
// tài liệu gốc): tách RIÊNG 2 collection (period = sổ cái trạng thái/duyệt, payslip = 1 bản ghi/nhân
// viên/kỳ) — cùng khuôn reportPeriods/reportEntries. notifications: thông báo trong app GENERIC (xem
// lib/notifications.js) — hệ thống tự sinh liên tục (không qua createValidation.js), cùng khuôn
// attendanceRecords (tăng trưởng theo thời gian, cần khoá optimistic theo bản ghi khi đánh dấu đã đọc).
// budgetLines (v23.0, "Ngân Sách 2.0" — xem chú thích đầy đủ ở sql/schema.sql ngay trên CREATE TABLE
// dbo.BudgetLines): thay thế hoàn toàn màn nhập liệu của budgetTemplates/budgetPeriods/budgetEntries ở
// trên (3 collection đó GIỮ NGUYÊN, không xoá, chỉ không còn ai ghi vào nữa) — 1 bảng duy nhất, phân
// biệt PROPOSED/APPROVED/USED bằng cột Stage, không còn khái niệm "Kỳ" (BudgetYear/BudgetMonth nằm
// ngay trên từng dòng).
const MIGRATED_COLLECTIONS = new Set(['submissions', 'docs', 'carRegs', 'officeReqs', 'contracts', 'meetings', 'meetingMinutes', 'internalPosts', 'paymentRequests', 'vppPeriods', 'vppRegistrations', 'reportPeriods', 'reportEntries', 'trainingDocuments', 'trainingClasses', 'trainingRegistrations', 'careerPaths', 'careerPathConfirmations', 'trainingTests', 'trainingTestSubmissions', 'trainingCourses', 'trainingPlans', 'onboardingPaths', 'onboardingProgress', 'recruitmentJobs', 'recruitmentReferrals', 'itPriceApprovals', 'itSupportTickets', 'uniformPeriods', 'uniformIssuances', 'uniformStockAdjustments', 'uniformTransfers', 'uniformStockIns', 'uniformRegPeriods', 'uniformRegistrations', 'budgetTemplates', 'budgetPeriods', 'budgetEntries', 'budgetLines', 'licenses', 'itServiceRenewals', 'hrFeedback', 'operationOrders', 'operationStoreOpenings', 'operationRepairs', 'operationExecutionPeriods', 'trainingDocumentProgress', 'hrProcesses', 'laborContracts',
  'attendanceRecords', 'shiftRoster', 'shiftSwapRequests', 'leaveBalances', 'leaveRequests', 'payrollPeriods', 'payslips', 'notifications',
  // Checklist Đánh Giá Siêu Thị (module TOP-LEVEL mới, xem lib/checklist.js) — checklistTemplates cùng
  // khuôn trainingTests (câu hỏi+lựa chọn nhúng thẳng trong bản ghi); checklistSubmissions cùng khuôn
  // trainingTestSubmissions (route tự quản lý, không qua createValidation.js).
  'checklistTemplates', 'checklistSubmissions',
  // Mua Hàng > BAS (v23.30, xem lib/vendorRebate.js + sql/schema.sql) — vendors/rebateTerms quản lý qua
  // route riêng đơn giản (routes/purchasing.js), KHÔNG qua engine chung createValidation.js (VendorCode/
  // TermCode validate trùng thủ công, không phải mã tự sinh); rebateCalculations là snapshot server tự
  // ghi mỗi lượt tính (route riêng, không có form nhập tay).
  'vendors', 'rebateTerms', 'rebateCalculations']);

function toRecord(row) {
  return JSON.parse(row.Payload);
}

// Lỗi trùng khoá SQL Server (unique index UX_Records_Collection_Code) — request thứ 2 trong 1 race
// hiếm gặp (2 người tạo cùng mã CÙNG LÚC) nhận đúng thông báo nghiệp vụ thay vì lỗi SQL thô.
function isUniqueConstraintViolation(err) {
  return err && (err.number === 2601 || err.number === 2627);
}

// Được gọi trực tiếp ở vài nơi ngoài getAllForCollection() (seedDefaults.js...) — collection truyền vào
// LUÔN phải có DEDICATED_TABLES entry (Bước 7g: không còn bảng dbo.Records dùng chung nào để rơi về
// nữa) — ném lỗi rõ ràng thay vì âm thầm sai nếu ai đó lỡ gọi với 1 collection chưa có bảng riêng.
async function getAllRecords(collection) {
  if (!DEDICATED_TABLES[collection]) {
    throw new Error(`getAllRecords(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  return getAllDedicatedRecords(collection);
}

// dbo.Records có 2 ràng buộc UNIQUE khác nhau (xem sql/schema.sql): PK_Records (Collection, Id) và
// UX_Records_Collection_Code (Collection, Code, khi Code khác NULL). record.id ở khắp lib/recordActions.js/
// createValidation.js/routes/records.js đều là `Date.now()` (đôi khi `+ i` cho tạo hàng loạt) — CHỈ đúng
// khi 2 request tạo record CÙNG collection không rơi đúng cùng mili-giây. Dưới tải cao (nhiều người bấm
// gần như cùng lúc, hoặc vòng lặp tạo hàng loạt) 2 record hoàn toàn khác nhau (Code khác nhau, thậm chí
// không có Code) vẫn có thể trùng Id — trước đây isUniqueConstraintViolation() gộp chung CẢ 2 loại đụng
// độ, báo nhầm "Mã ... đã tồn tại" cho lỗi thực ra chỉ là trùng Id (không phải lỗi của người dùng, họ
// không đổi được gì để tránh). Phân biệt bằng tên ràng buộc trong err.message (chuẩn SQL Server luôn kèm
// theo, VD "Violation of PRIMARY KEY constraint 'PK_Records'"): đụng PK_Records -> tự sinh Id khác rồi
// thử lại ngay (không cần người dùng biết); đụng UX_Records_Collection_Code -> đúng là lỗi nghiệp vụ, giữ
// nguyên thông báo cũ.
// Tách "prefix" + số thứ tự Ở CUỐI CÙNG của 1 mã (VD "HCRC-HCM-VBT-003" -> prefix "HCRC-HCM-VBT-", số
// "003") — khớp ĐÚNG chữ số cuối chuỗi (\d+$), không phải chữ số đầu tiên gặp được, vì prefix bản thân
// có thể chứa chữ số (VD mã phòng ban). Bản ghi không có chữ số nào ở cuối code (không khớp regex, hiếm
// — VD "WF" không đúng, dù thực ra WF luôn có số) -> null, xem retry ở insertRecord() bên dưới.
const CODE_SEQ_SUFFIX_RE = /^(.*?)(\d+)$/;

// Số thứ tự TIẾP THEO chưa từng dùng cho ĐÚNG prefix này trong `records` — lấy số LỚN NHẤT từng xuất
// hiện (không phải đếm số lượng còn lại), CÙNG NGUYÊN LÝ computeNextDocSeq()/computeNextHcrcSeq() ở
// public/js/module-tailieu.js (client, không import chung được — 2 cài đặt độc lập, sửa 1 bên phải sửa
// cả 2 bên nếu đổi thuật toán) — bản SERVER dùng khi tự sinh lại mã MỚI sau khi đụng trùng Code thật ở
// tầng CSDL (xem insertRecord() bên dưới).
function computeNextSeqForPrefix(records, prefix) {
  let maxSeq = 0;
  for (const r of records || []) {
    const code = String(r?.code || '');
    if (!code.startsWith(prefix)) continue;
    const n = parseInt(code.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return maxSeq + 1;
}

// insertRecord() dùng chung cho MỌI collection có unique-code-index (không chỉ các collection gọi qua
// createForCollection() — buildUniformIssuance()/buildUniformTransfer()... ở lib/recordActions.js cũng
// gọi thẳng hàm này) — retry ở đây là fix TẦNG CHUNG, áp dụng tự nhiên cho mọi nơi.
const INSERT_RECORD_MAX_ATTEMPTS = 5;
// insertRecord() được gọi trực tiếp (không qua createForCollection()) ở nhiều nơi — lib/notifications.js
// notifyUsers(), lib/recordActions.js buildUniformIssuance()/buildUniformTransfer()... — collection
// truyền vào LUÔN phải có DEDICATED_TABLES entry (Bước 7g: không còn dbo.Records dùng chung để rơi về
// nữa) — ném lỗi rõ ràng thay vì âm thầm ghi sai nếu ai đó lỡ gọi với 1 collection chưa có bảng riêng.
async function insertRecord(collection, record) {
  if (!DEDICATED_TABLES[collection]) {
    throw new Error(`insertRecord(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  return insertDedicatedRecord(collection, record);
}

// ===== BƯỚC 7 — Bảng riêng cho các collection tăng trưởng nhanh (xem sql/schema.sql, khối "BƯỚC 7") =====
//
// DEDICATED_TABLES: collection đã "tốt nghiệp" khỏi dbo.Records sang bảng riêng có cột SQL thật cho
// field lọc/join đã CÓ BẰNG CHỨNG cần dùng (lib/recordViewScope.js + module-baocaoquantri.js) — KHÔNG
// dùng chung dbo.Records (Collection column) nữa, mỗi collection ở đây là 1 bảng thật riêng. `hasCode`
// = bảng có cột Code + UNIQUE INDEX lọc hay không — collection nào KHÔNG có mã tự sinh cho người dùng
// gõ/thấy (VD notifications/attendanceRecords/paymentRequests, có khoá tự nhiên riêng — Id/khoá ngoài
// đủ định danh) thì để false, KHÔNG liệt kê cứng số lượng ở đây nữa vì danh sách hay đổi theo thời gian
// (đợt 9/2026: rà soát lại toàn bộ, phát hiện + vá 2 collection lẽ ra phải hasCode:true nhưng bị bỏ sót
// từ đầu — itSupportTickets/itPriceApprovals, xem chú thích ngay tại 2 entry đó). `columns` liệt kê
// CHÍNH XÁC cột trích xuất thêm (ngoài Id/CreatedAt/Code/Payload) — mỗi lần ghi (insert HOẶC sửa) đều
// tính lại toàn bộ từ Payload mới nhất, giữ luôn đồng bộ 2 bên.
const DEDICATED_TABLES = {
  notifications: {
    table: 'Notifications', hasCode: false,
    columns: {
      Username: { sqlType: () => sql.NVarChar(100), extract: r => r.username || null },
      IsRead:   { sqlType: () => sql.Bit,            extract: r => !!r.isRead }
    }
  },
  docs: {
    table: 'Docs', hasCode: true,
    columns: {
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Status:    { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null },
      Uploader:  { sqlType: () => sql.NVarChar(100), extract: r => r.uploader || null },
      RootDocId: { sqlType: () => sql.BigInt,        extract: r => (r.rootDocId != null ? r.rootDocId : null) }
    }
  },
  submissions: {
    table: 'Submissions', hasCode: true,
    columns: {
      Dept:    { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator: { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:  { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  attendanceRecords: {
    table: 'AttendanceRecords', hasCode: false,
    columns: {
      EmployeeCode: { sqlType: () => sql.NVarChar(50), extract: r => r.employeeCode || null },
      WorkDate:     { sqlType: () => sql.Date,         extract: r => r.workDate || null },
      RecordType:   { sqlType: () => sql.NVarChar(20), extract: r => r.recordType || null }
    }
  },
  operationOrders: {
    table: 'OperationOrders', hasCode: true,
    columns: {
      Dept:    { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator: { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:  { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  operationStoreOpenings: {
    table: 'OperationStoreOpenings', hasCode: true,
    columns: {
      Dept:           { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:        { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      EstimateStatus: { sqlType: () => sql.NVarChar(20),  extract: r => r.estimateStatus || null }
    }
  },
  operationRepairs: {
    table: 'OperationRepairs', hasCode: true,
    columns: {
      Dept:           { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:        { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      EstimateStatus: { sqlType: () => sql.NVarChar(20),  extract: r => r.estimateStatus || null }
    }
  },
  paymentRequests: {
    table: 'PaymentRequests', hasCode: false,
    columns: {
      Dept:         { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      CreatedBy:    { sqlType: () => sql.NVarChar(100), extract: r => r.createdBy || null },
      SourceModule: { sqlType: () => sql.NVarChar(20),  extract: r => r.sourceModule || null },
      SourceId:     { sqlType: () => sql.BigInt,        extract: r => (r.sourceId != null ? r.sourceId : null) },
      Status:       { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  // stocktakeCounts/stocktakeShelfConfirmations/stocktakeShelfGomMaConfirmations/
  // stocktakeShelfKiemSoatConfirmations (BƯỚC 8, 12/2026 — tách khỏi AppData, xem chú thích đầy đủ ở
  // sql/schema.sql ngay trên CREATE TABLE dbo.StocktakeCounts) — stocktakeCounts có MaHang (khoá tổng hợp
  // 3 phần, ghi qua lib/stocktakeCountsStore.js::upsertScanCountRow(), KHÔNG qua createForCollection()
  // thường vì đây là "tìm-hoặc-tạo rồi CỘNG DỒN", không phải tạo mới độc lập); 3 bảng Xác Nhận chỉ khoá 2
  // phần (SessionId, ShelfLocationId), không có MaHang.
  stocktakeCounts: {
    table: 'StocktakeCounts', hasCode: false,
    columns: {
      SessionId:       { sqlType: () => sql.BigInt,        extract: r => (r.sessionId != null ? r.sessionId : null) },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) },
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      MaHang:          { sqlType: () => sql.NVarChar(100), extract: r => r.maHang || null }
    }
  },
  stocktakeShelfConfirmations: {
    table: 'StocktakeShelfConfirmations', hasCode: false,
    columns: {
      SessionId:       { sqlType: () => sql.BigInt,        extract: r => (r.sessionId != null ? r.sessionId : null) },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) },
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null }
    }
  },
  stocktakeShelfGomMaConfirmations: {
    table: 'StocktakeGomMaConfirmations', hasCode: false,
    columns: {
      SessionId:       { sqlType: () => sql.BigInt,        extract: r => (r.sessionId != null ? r.sessionId : null) },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) },
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null }
    }
  },
  stocktakeShelfKiemSoatConfirmations: {
    table: 'StocktakeKiemSoatConfirmations', hasCode: false,
    columns: {
      SessionId:       { sqlType: () => sql.BigInt,        extract: r => (r.sessionId != null ? r.sessionId : null) },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) },
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null }
    }
  },
  // shelfRecords (Kiểm Soát Hàng Hóa > "Ghi Nhận Trên Kệ", BƯỚC 8, 12/2026 — tách khỏi AppData). KHÁC
  // stocktakeCounts (khoá tổng hợp 1 khoá CHÍNH XÁC): "CÙNG LÔ" ở đây khớp maHang HOẶC maVach (OR, không
  // AND được cả 2) + CÒN quantity>0 (xem lib/shelfRecordUpsert.js::findMatchingActiveShelfRecord(), hàm
  // THUẦN giữ nguyên) — không diễn đạt được bằng UNIQUE INDEX/WHERE đơn giản như stocktakeCounts, nên
  // KHÔNG có unique index ở đây (xem sql/schema.sql ngay trên CREATE TABLE dbo.ShelfRecords). Route
  // POST /api/shelf-stock/records/upsert (lib/shelfRecordsStore.js::upsertShelfRecordRow()) tự
  // queryDedicatedRecords() lọc Dept+ShelfLocationId trước (thu hẹp về đúng 1 quầy kệ, không tải cả
  // bảng) rồi mới chạy findMatchingActiveShelfRecord() trong JS trên tập đã thu hẹp đó, bọc
  // withAppLock(`shelf_record_upsert:${dept}:${shelfLocationId}`) — khoá THEO QUẦY KỆ (không khoá được
  // chính xác hơn vì điều kiện khớp phức tạp hơn 1 khoá đơn), vẫn hẹp hơn HẲN khoá nguyên cả AppData cũ.
  // CRUD còn lại (tạo qua POST /api/create/shelfRecords, sửa PATCH /records/:id, xoá DELETE /records/:id)
  // đi qua ĐÚNG các hàm generic recordStore.js (createForCollection/withLockedRecordForCollection/
  // deleteRecordForCollection) — tự động chuyển sang bảng riêng này, KHÔNG cần sửa gì ở routes/shelfStock.js
  // cho 3 route đó. LƯU Ý: xoá giờ tự đi qua Thùng Rác (moveDedicatedRecordToTrash, khôi phục được) —
  // KHÁC hành vi CŨ "xoá vĩnh viễn" của AppData thuần (cải thiện, không phải lỗi).
  shelfRecords: {
    table: 'ShelfRecords', hasCode: false,
    columns: {
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) },
      MaHang:          { sqlType: () => sql.NVarChar(20),  extract: r => r.maHang || null },
      MaVach:          { sqlType: () => sql.NVarChar(20),  extract: r => r.maVach || null }
    }
  },
  // stocktakeSessions/stocktakeUserAccess/kiemKeShelfLocations/shelfLocations (BƯỚC 8, 12/2026 — tiếp
  // tục tách khỏi AppData, xem chú thích đầy đủ ở sql/schema.sql ngay trên CREATE TABLE
  // dbo.StocktakeSessions). KHÁC stocktakeCounts/shelfRecords (ghi RẤT nhiều, mỗi lượt quét/ghi nhận) —
  // 4 collection này đều là dữ liệu CẤU HÌNH/QUẢN LÝ, ghi RẤT hiếm (tạo/kích hoạt/đóng/mở lại Kỳ, gán/gỡ
  // allowlist, tạo/sửa/khoá quầy kệ — vài lần/ngày, không phải đường quét nóng của hàng trăm người cùng
  // lúc), nên dùng khoá tương đối THÔ (1 khoá chung/collection hoặc theo dept, xem
  // lib/stocktakeSessionsStore.js/lib/stocktakeUserAccessStore.js/lib/kiemKeShelfLocationsStore.js) là
  // ĐỦ — mục tiêu chính là TÁCH HẲN khỏi khoá AppData blob dùng CHUNG với các collection NÓNG khác, không
  // phải tối ưu độ song song riêng của 4 collection cấu hình này.
  stocktakeSessions: {
    table: 'StocktakeSessions', hasCode: false,
    columns: {
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      LoaiKy:    { sqlType: () => sql.NVarChar(20),  extract: r => r.loaiKy || null },
      TrangThai: { sqlType: () => sql.NVarChar(20),  extract: r => r.trangThai || null },
      BatchId:   { sqlType: () => sql.NVarChar(80),  extract: r => r.batchId || null }
    }
  },
  stocktakeUserAccess: {
    table: 'StocktakeUserAccess', hasCode: false,
    columns: {
      Username:        { sqlType: () => sql.NVarChar(100), extract: r => r.username || null },
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      ShelfLocationId: { sqlType: () => sql.BigInt,        extract: r => (r.shelfLocationId != null ? r.shelfLocationId : null) }
    }
  },
  kiemKeShelfLocations: {
    table: 'KiemKeShelfLocations', hasCode: false,
    columns: {
      Dept: { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Code: { sqlType: () => sql.NVarChar(100), extract: r => r.code || null }
    }
  },
  shelfLocations: {
    table: 'ShelfLocations', hasCode: false,
    columns: {
      Dept: { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Code: { sqlType: () => sql.NVarChar(100), extract: r => r.code || null }
    }
  },
  // dsmartWholesalePriceEntries (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn", 12/2026) — xem chú thích đầy đủ ở
  // sql/schema.sql ngay trên CREATE TABLE dbo.DsmartWholesalePriceEntries + routes/dsmartWholesalePrice.js.
  // Mirror nội bộ cho từng dòng giá ĐÃ GHI qua tính năng này vào CSDL BÊN NGOÀI (DSmart16 Trung Tâm, bảng
  // CSPRICE) — status ACTIVE/DELETED theo dõi đúng trạng thái dòng đó TRÊN DSMART (không phải chỉ ẩn/hiện
  // phía app), lịch sử thao tác nằm ngay trong Payload (mảng history), không cần bảng audit riêng.
  dsmartWholesalePriceEntries: {
    table: 'DsmartWholesalePriceEntries', hasCode: false,
    columns: {
      CustId: { sqlType: () => sql.NVarChar(50), extract: r => r.custId || null },
      SkuId:  { sqlType: () => sql.NVarChar(50), extract: r => r.skuId || null },
      Status: { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  // dsmartPriceApplyLogs (12/2026, báo cáo "📊 Báo Cáo Cài Đặt Giá" — xem chú thích đầy đủ ở
  // sql/schema.sql ngay trên CREATE TABLE dbo.DsmartPriceApplyLogs + recordDsmartPriceApplyLog()/
  // routes/dsmartWholesalePrice.js) — Actor làm cột lọc để queryDedicatedRecords() có thể lọc theo người
  // thao tác + khoảng ngày (CreatedAt, cột mặc định mọi DEDICATED_TABLES) ngay ở SQL, không cần tải hết.
  dsmartPriceApplyLogs: {
    table: 'DsmartPriceApplyLogs', hasCode: false,
    columns: {
      Actor: { sqlType: () => sql.NVarChar(100), extract: r => r.actor || null }
    }
  },
  checklistSubmissions: {
    table: 'ChecklistSubmissions', hasCode: false,
    columns: {
      TemplateId:          { sqlType: () => sql.BigInt,        extract: r => (r.templateId != null ? r.templateId : null) },
      StoreCode:           { sqlType: () => sql.NVarChar(50),  extract: r => r.storeCode || null },
      SubmittedByUsername: { sqlType: () => sql.NVarChar(100), extract: r => r.submittedByUsername || null },
      Status:              { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  trainingTestSubmissions: {
    table: 'TrainingTestSubmissions', hasCode: false,
    columns: {
      TestId:   { sqlType: () => sql.BigInt,        extract: r => (r.testId != null ? r.testId : null) },
      ClassId:  { sqlType: () => sql.BigInt,        extract: r => (r.classId != null ? r.classId : null) },
      Username: { sqlType: () => sql.NVarChar(100), extract: r => r.username || null }
    }
  },
  trainingDocumentProgress: {
    table: 'TrainingDocumentProgress', hasCode: false,
    columns: {
      DocId:    { sqlType: () => sql.BigInt,        extract: r => (r.docId != null ? r.docId : null) },
      Username: { sqlType: () => sql.NVarChar(100), extract: r => r.username || null }
    }
  },

  // ===== Bước 7f — Nhóm B (tăng trưởng vừa) + Nhóm C (danh mục/cấu hình) — xem sql/schema.sql khối
  // "BƯỚC 7f" cho lý giải từng bảng. =====
  contracts: {
    table: 'Contracts', hasCode: true,
    columns: {
      Dept:           { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      CustodianDept:  { sqlType: () => sql.NVarChar(100), extract: r => r.custodianDept || null },
      Creator:        { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:         { sqlType: () => sql.NVarChar(20),  extract: r => r.approvalStatus || null },
      PaymentStatus:  { sqlType: () => sql.NVarChar(20),  extract: r => r.paymentStatus || null },
      RootContractId: { sqlType: () => sql.BigInt,        extract: r => (r.rootContractId != null ? r.rootContractId : null) }
    }
  },
  carRegs: {
    table: 'CarRegs', hasCode: true,
    columns: {
      Dept:                    { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:                 { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:                  { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null },
      AssignedDriverUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.assignedDriverUsername || null }
    }
  },
  officeReqs: {
    table: 'OfficeReqs', hasCode: true,
    columns: {
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      SubType:  { sqlType: () => sql.NVarChar(20),  extract: r => r.subType || null },
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  meetings: {
    table: 'Meetings', hasCode: true,
    columns: {
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Room:     { sqlType: () => sql.NVarChar(100), extract: r => r.room || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  meetingMinutes: {
    table: 'MeetingMinutes', hasCode: true,
    columns: {
      Author:          { sqlType: () => sql.NVarChar(100), extract: r => r.author || null },
      LinkedMeetingId: { sqlType: () => sql.BigInt,        extract: r => (r.linkedMeetingId != null ? r.linkedMeetingId : null) }
    }
  },
  internalPosts: {
    table: 'InternalPosts', hasCode: false,
    columns: {
      Author: { sqlType: () => sql.NVarChar(100), extract: r => r.author || null },
      Type:   { sqlType: () => sql.NVarChar(20),  extract: r => r.type || null },
      Status: { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  itSupportTickets: {
    // hasCode (đợt 9/2026): trước đây false — bảng không có cột Code riêng dù client vẫn tự sinh +
    // hiển thị mã ("Mã tự sinh"), khiến 2 request tạo ticket gần như đồng thời có thể ra CÙNG 1 mã mà
    // không hề bị CSDL chặn (chỉ có lớp mềm validateAndPrepareCreate() đọc dữ liệu lúc đó, không phải
    // trọng tài thật khi có race thật). Đã thêm cột Code + UNIQUE INDEX lọc ở sql/schema.sql — bật cờ
    // này để insertDedicatedRecord()/withLockedDedicatedRecordById() tự động ghi + kiểm tra trùng đúng
    // y hệt 14 module khác đang có Code.
    table: 'ItSupportTickets', hasCode: true,
    columns: {
      Dept:              { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:           { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:            { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null },
      ApprovalApprover:  { sqlType: () => sql.NVarChar(100), extract: r => r.approvalApprover || null }
    }
  },
  itPriceApprovals: {
    // hasCode (đợt 9/2026): cùng lý do itSupportTickets ở trên — thêm cột Code + UNIQUE INDEX lọc để
    // chặn race thật khi 2 người gửi đề xuất giá gần như đồng thời (xem sql/schema.sql).
    table: 'ItPriceApprovals', hasCode: true,
    columns: {
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:   { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      PriceType: { sqlType: () => sql.NVarChar(20),  extract: r => r.priceType || null },
      Status:    { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  uniformIssuances: {
    table: 'UniformIssuances', hasCode: true,
    columns: {
      Dept:              { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      EmployeeUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.employeeUsername || null }
    }
  },
  uniformStockAdjustments: {
    table: 'UniformStockAdjustments', hasCode: false,
    columns: {
      Dept:              { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      EmployeeUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.employeeUsername || null }
    }
  },
  uniformTransfers: {
    table: 'UniformTransfers', hasCode: false,
    columns: {
      SourceDept:  { sqlType: () => sql.NVarChar(100), extract: r => r.sourceDept || null },
      TargetDept:  { sqlType: () => sql.NVarChar(100), extract: r => r.targetDept || null },
      Status:      { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  // Đồng Phục — Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js).
  uniformStockIns: {
    table: 'UniformStockIns', hasCode: false,
    columns: {}
  },
  uniformRegPeriods: {
    table: 'UniformRegPeriods', hasCode: false,
    columns: {
      Creator:   { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      RegStatus: { sqlType: () => sql.NVarChar(20),  extract: r => r.regStatus || null }
    }
  },
  uniformRegistrations: {
    table: 'UniformRegistrations', hasCode: false,
    columns: {
      PeriodId: { sqlType: () => sql.BigInt,        extract: r => (r.periodId != null ? r.periodId : null) },
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  budgetEntries: {
    table: 'BudgetEntries', hasCode: false,
    columns: {
      Dept:       { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      EntryKind:  { sqlType: () => sql.NVarChar(10),  extract: r => r.entryKind || null },
      PeriodId:   { sqlType: () => sql.BigInt,        extract: r => (r.periodId != null ? r.periodId : null) },
      Status:     { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  // budgetLines (v23.0, "Ngân Sách 2.0") — Dept ở đây là "Khối Phòng Ban" (đổi tên hiển thị, giá trị
  // vẫn lấy từ Danh Mục Phòng như mọi collection khác dùng Dept). "Vị trí" (HO/tên Siêu Thị) + toàn bộ
  // field nghiệp vụ khác (content/description/quantity/unitPrice/vatPercent/totalAmount/budgetType/
  // itemCategory/usageStatus/reallocationReason/note/purchaseMonth...) chỉ nằm trong Payload — không
  // cần lọc SQL riêng theo Vị trí nên không tách cột (đúng nguyên tắc "chỉ thêm cột cho field cần lọc/
  // sắp xếp thật", xem các collection khác trong danh sách này).
  budgetLines: {
    table: 'BudgetLines', hasCode: false,
    columns: {
      Stage:        { sqlType: () => sql.NVarChar(10),  extract: r => r.stage || null },
      Dept:         { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Status:       { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null },
      ParentId:     { sqlType: () => sql.BigInt,        extract: r => (r.parentId != null ? r.parentId : null) },
      SourceLineId: { sqlType: () => sql.BigInt,        extract: r => (r.sourceLineId != null ? r.sourceLineId : null) },
      BudgetYear:   { sqlType: () => sql.SmallInt,      extract: r => (r.budgetYear != null ? r.budgetYear : null) },
      BudgetMonth:  { sqlType: () => sql.TinyInt,       extract: r => (r.budgetMonth != null ? r.budgetMonth : null) }
    }
  },
  // Mua Hàng > BAS (v23.30) — xem chú thích đầy đủ ngay trên CREATE TABLE tương ứng ở sql/schema.sql.
  vendors: {
    table: 'Vendors', hasCode: false,
    columns: {
      VendorCode: { sqlType: () => sql.NVarChar(30), extract: r => r.vendorCode || null },
      Status:     { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  rebateTerms: {
    table: 'RebateTerms', hasCode: false,
    columns: {
      VendorId: { sqlType: () => sql.BigInt,       extract: r => (r.vendorId != null ? r.vendorId : null) },
      Status:   { sqlType: () => sql.NVarChar(20), extract: r => r.status || null },
      TermType: { sqlType: () => sql.NVarChar(30), extract: r => r.termType || null }
    }
  },
  rebateCalculations: {
    table: 'RebateCalculations', hasCode: false,
    columns: {
      TermId:   { sqlType: () => sql.BigInt, extract: r => (r.termId != null ? r.termId : null) },
      VendorId: { sqlType: () => sql.BigInt, extract: r => (r.vendorId != null ? r.vendorId : null) }
    }
  },
  recruitmentReferrals: {
    table: 'RecruitmentReferrals', hasCode: false,
    columns: {
      Dept:              { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      ReferrerUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.referrerUsername || null },
      JobId:             { sqlType: () => sql.BigInt,        extract: r => (r.jobId != null ? r.jobId : null) },
      Status:            { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  licenses: {
    table: 'Licenses', hasCode: true,
    columns: {
      Dept:             { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:          { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      RootLicenseId:    { sqlType: () => sql.BigInt,        extract: r => (r.rootLicenseId != null ? r.rootLicenseId : null) },
      Status:           { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null },
      LifecycleStatus:  { sqlType: () => sql.NVarChar(20),  extract: r => r.lifecycleStatus || null },
      ExpiryDate:       { sqlType: () => sql.Date,          extract: r => r.expiryDate || null }
    }
  },
  itServiceRenewals: {
    table: 'ItServiceRenewals', hasCode: false,
    columns: {
      Dept:        { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:     { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      ExpiryDate:  { sqlType: () => sql.Date,          extract: r => r.expiryDate || null }
    }
  },
  leaveRequests: {
    table: 'LeaveRequests', hasCode: false,
    columns: {
      EmployeeCode:  { sqlType: () => sql.NVarChar(50), extract: r => r.employeeCode || null },
      FromDate:      { sqlType: () => sql.Date,         extract: r => r.fromDate || null },
      ToDate:        { sqlType: () => sql.Date,         extract: r => r.toDate || null },
      Status:        { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  shiftSwapRequests: {
    table: 'ShiftSwapRequests', hasCode: false,
    columns: {
      RequesterEmployeeCode:  { sqlType: () => sql.NVarChar(50),  extract: r => r.requesterEmployeeCode || null },
      TargetEmployeeCode:     { sqlType: () => sql.NVarChar(50),  extract: r => r.targetEmployeeCode || null },
      RequesterRosterId:      { sqlType: () => sql.BigInt,        extract: r => (r.requesterRosterId != null ? r.requesterRosterId : null) },
      Status:                 { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  operationExecutionPeriods: {
    table: 'OperationExecutionPeriods', hasCode: false,
    columns: {
      SourceType:  { sqlType: () => sql.NVarChar(30), extract: r => r.sourceType || null },
      SourceId:    { sqlType: () => sql.BigInt,       extract: r => (r.sourceId != null ? r.sourceId : null) },
      Status:      { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  vppRegistrations: {
    table: 'VppRegistrations', hasCode: false,
    columns: {
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:   { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      PeriodId:  { sqlType: () => sql.BigInt,        extract: r => (r.periodId != null ? r.periodId : null) },
      Status:    { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  trainingRegistrations: {
    table: 'TrainingRegistrations', hasCode: false,
    columns: {
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      ClassId:  { sqlType: () => sql.BigInt,        extract: r => (r.classId != null ? r.classId : null) },
      Result:   { sqlType: () => sql.NVarChar(20),  extract: r => r.result || null }
    }
  },
  reportPeriods: {
    table: 'ReportPeriods', hasCode: false,
    columns: {
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  reportEntries: {
    table: 'ReportEntries', hasCode: false,
    columns: {
      PeriodId:  { sqlType: () => sql.BigInt,        extract: r => (r.periodId != null ? r.periodId : null) },
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:   { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:    { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  trainingDocuments: {
    table: 'TrainingDocuments', hasCode: false,
    columns: {
      CourseId: { sqlType: () => sql.BigInt, extract: r => (r.courseId != null ? r.courseId : null) }
    }
  },
  trainingClasses: {
    table: 'TrainingClasses', hasCode: false,
    columns: {
      CourseId:            { sqlType: () => sql.BigInt,        extract: r => (r.courseId != null ? r.courseId : null) },
      TestId:              { sqlType: () => sql.BigInt,        extract: r => (r.testId != null ? r.testId : null) },
      InstructorUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.instructorUsername || null },
      Status:              { sqlType: () => sql.NVarChar(10),  extract: r => r.status || null },
      SessionState:        { sqlType: () => sql.NVarChar(10),  extract: r => r.sessionState || null }
    }
  },
  trainingCourses: {
    table: 'TrainingCourses', hasCode: false,
    columns: {}
  },
  trainingPlans: {
    table: 'TrainingPlans', hasCode: false,
    columns: {
      CourseId:    { sqlType: () => sql.BigInt,        extract: r => (r.courseId != null ? r.courseId : null) },
      Month:       { sqlType: () => sql.NVarChar(7),   extract: r => r.month || null },
      TargetDept:  { sqlType: () => sql.NVarChar(100), extract: r => r.targetDept || null }
    }
  },
  careerPaths: {
    table: 'CareerPaths', hasCode: false,
    columns: {}
  },
  careerPathConfirmations: {
    table: 'CareerPathConfirmations', hasCode: false,
    columns: {
      PathId:    { sqlType: () => sql.BigInt,        extract: r => (r.pathId != null ? r.pathId : null) },
      Username:  { sqlType: () => sql.NVarChar(100), extract: r => r.username || null },
      Dept:      { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null }
    }
  },
  onboardingPaths: {
    table: 'OnboardingPaths', hasCode: false,
    columns: {}
  },
  onboardingProgress: {
    table: 'OnboardingProgress', hasCode: false,
    columns: {
      EmployeeUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.employeeUsername || null },
      PathId:            { sqlType: () => sql.BigInt,        extract: r => (r.pathId != null ? r.pathId : null) },
      StartDate:         { sqlType: () => sql.Date,          extract: r => r.startDate || null }
    }
  },
  recruitmentJobs: {
    table: 'RecruitmentJobs', hasCode: false,
    columns: {
      HiringDept: { sqlType: () => sql.NVarChar(100), extract: r => r.hiringDept || null },
      Status:     { sqlType: () => sql.NVarChar(10),  extract: r => r.status || null }
    }
  },
  uniformPeriods: {
    table: 'UniformPeriods', hasCode: false,
    columns: {
      Dept:            { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:         { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      ApprovalStatus:  { sqlType: () => sql.NVarChar(20),  extract: r => r.approvalStatus || null }
    }
  },
  budgetTemplates: {
    table: 'BudgetTemplates', hasCode: false,
    columns: {}
  },
  budgetPeriods: {
    table: 'BudgetPeriods', hasCode: false,
    columns: {
      Dept:        { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      TemplateId:  { sqlType: () => sql.BigInt,        extract: r => (r.templateId != null ? r.templateId : null) },
      Status:      { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  checklistTemplates: {
    table: 'ChecklistTemplates', hasCode: false,
    columns: {
      TemplateCode:  { sqlType: () => sql.NVarChar(50), extract: r => r.templateCode || null },
      TemplateType:  { sqlType: () => sql.NVarChar(20), extract: r => r.templateType || null },
      Status:        { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  trainingTests: {
    table: 'TrainingTests', hasCode: false,
    columns: {}
  },
  hrFeedback: {
    table: 'HrFeedback', hasCode: false,
    columns: {
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  hrProcesses: {
    table: 'HrProcesses', hasCode: false,
    columns: {
      Dept:                    { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      ProcessType:             { sqlType: () => sql.NVarChar(20),  extract: r => r.processType || null },
      EmployeeCode:            { sqlType: () => sql.NVarChar(50),  extract: r => r.employeeCode || null },
      EmployeeUsername:        { sqlType: () => sql.NVarChar(100), extract: r => r.employeeUsername || null },
      DirectManagerUsername:   { sqlType: () => sql.NVarChar(100), extract: r => r.directManagerUsername || null },
      Status:                  { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  laborContracts: {
    table: 'LaborContracts', hasCode: true,
    columns: {
      EmployeeCode:      { sqlType: () => sql.NVarChar(50),  extract: r => r.employeeCode || null },
      EmployeeUsername:  { sqlType: () => sql.NVarChar(100), extract: r => r.employeeUsername || null },
      HrProcessId:       { sqlType: () => sql.BigInt,        extract: r => (r.hrProcessId != null ? r.hrProcessId : null) },
      Status:            { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  shiftRoster: {
    table: 'ShiftRoster', hasCode: false,
    columns: {
      EmployeeCode:  { sqlType: () => sql.NVarChar(50),  extract: r => r.employeeCode || null },
      WorkDate:      { sqlType: () => sql.Date,          extract: r => r.workDate || null },
      StoreCode:     { sqlType: () => sql.NVarChar(100), extract: r => r.storeCode || null },
      Status:        { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  },
  leaveBalances: {
    table: 'LeaveBalances', hasCode: false,
    columns: {
      EmployeeCode:  { sqlType: () => sql.NVarChar(50), extract: r => r.employeeCode || null },
      Year:          { sqlType: () => sql.Int,          extract: r => (r.year != null ? r.year : null) }
    }
  },
  payrollPeriods: {
    table: 'PayrollPeriods', hasCode: false,
    columns: {
      PeriodMonth:  { sqlType: () => sql.Int,         extract: r => (r.periodMonth != null ? r.periodMonth : null) },
      PeriodYear:   { sqlType: () => sql.Int,         extract: r => (r.periodYear != null ? r.periodYear : null) },
      Status:       { sqlType: () => sql.NVarChar(20), extract: r => r.status || null }
    }
  },
  payslips: {
    table: 'Payslips', hasCode: true,
    columns: {
      PeriodId:      { sqlType: () => sql.BigInt,       extract: r => (r.periodId != null ? r.periodId : null) },
      EmployeeCode:  { sqlType: () => sql.NVarChar(50), extract: r => r.employeeCode || null }
    }
  },
  vppPeriods: {
    table: 'VppPeriods', hasCode: false,
    columns: {
      Dept:     { sqlType: () => sql.NVarChar(100), extract: r => r.dept || null },
      Creator:  { sqlType: () => sql.NVarChar(100), extract: r => r.creator || null },
      Status:   { sqlType: () => sql.NVarChar(20),  extract: r => r.status || null }
    }
  }
};

function dedicatedTableName(collection) {
  return 'dbo.' + DEDICATED_TABLES[collection].table;
}

// Build "SET Col1=@c_Col1, Col2=@c_Col2..." + gán input tương ứng — dùng chung cho insert/update để
// KHÔNG BAO GIỜ quên đồng bộ 1 cột nào đó (rủi ro thật nếu viết tay từng nơi: sửa Payload mà quên cập
// nhật cột trích xuất tương ứng, cột đó sẽ "đứng hình" mãi mãi giá trị lúc insert ban đầu).
function bindExtractedColumns(req, cfg, record) {
  const assignments = [];
  for (const [col, def] of Object.entries(cfg.columns)) {
    const paramName = 'c_' + col;
    req.input(paramName, def.sqlType(), def.extract(record));
    assignments.push({ col, param: paramName });
  }
  return assignments;
}

async function getAllDedicatedRecords(collection) {
  const pool = await getPool();
  const result = await pool.request()
    .query(`SELECT Payload FROM ${dedicatedTableName(collection)} ORDER BY CreatedAt DESC, Id DESC`);
  return result.recordset.map(toRecord);
}

// Bước 7d — đọc CÓ LỌC theo cột thật (WHERE ở SQL) + phân trang thật (OFFSET/FETCH), thay vì luôn tải
// nguyên collection về Node như getAllDedicatedRecords(). CHỦ Ý CHỈ nhận filter theo ĐÚNG tên cột đã
// khai báo trong DEDICATED_TABLES[collection].columns (bỏ qua field lạ, không cho where tuỳ ý theo
// chuỗi client gửi lên — tránh SQL injection qua tên cột động) — nơi gọi (route) tự map field cho phép
// theo TỪNG collection, không truyền thẳng req.query nguyên văn vào đây.
//
// KHÔNG thay thế logic lọc quyền xem (lib/recordViewScope.js filter*ForUser()) — hàm đó vẫn chạy y
// nguyên SAU khi đọc, trên tập đã được SQL thu hẹp trước thay vì trên nguyên cả collection. Vì vậy hàm
// này AN TOÀN dùng ngay (không đổi hành vi phân quyền hiện có), chỉ đổi hiệu năng: bớt số dòng phải tải
// + JSON.parse ở Node khi caller đã biết trước sẽ chỉ cần 1 khoảng dept/thời gian cụ thể (VD Báo Cáo).
// v33.41 — bảng lớn: where nhận thêm Id (khoá chính); unordered bỏ ORDER BY (SQL khỏi sắp xếp cả khối Payload);
// afterId + limit đọc từng lô theo khoá chính.
async function queryDedicatedRecords(collection, { where = {}, dateFrom, dateTo, page, pageSize, unordered, afterId, limit } = {}) {
  const cfg = DEDICATED_TABLES[collection];
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  const req = pool.request();
  const conditions = [];
  for (const [col, value] of Object.entries(where)) {
    if (value == null) continue;
    const def = col === 'Id' ? { sqlType: () => sql.BigInt } : cfg.columns[col];
    if (!def) continue; // KHÔNG khai báo trong schema -> bỏ qua âm thầm, không đoán mò/không lỗi 500
    const paramName = 'w_' + col;
    req.input(paramName, def.sqlType(), value);
    conditions.push(`${col} = @${paramName}`);
  }
  if (dateFrom) {
    req.input('dateFrom', sql.DateTime2(3), new Date(dateFrom));
    conditions.push('CreatedAt >= @dateFrom');
  }
  if (dateTo) {
    req.input('dateTo', sql.DateTime2(3), new Date(dateTo));
    conditions.push('CreatedAt <= @dateTo');
  }
  if (limit != null) {
    req.input('afterId', sql.BigInt, afterId || 0);
    req.input('limit', sql.Int, limit);
    conditions.push('Id > @afterId');
    const batch = await req.query(`SELECT TOP (@limit) Id, Payload FROM ${table} WHERE ${conditions.join(' AND ')} ORDER BY Id`);
    return { items: batch.recordset.map(toRecord), total: batch.recordset.length, lastId: Number(batch.recordset.at(-1)?.Id) };
  }
  const whereSql = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';

  if (page == null || pageSize == null) {
    const result = await req.query(`SELECT Payload FROM ${table}${whereSql}${unordered ? '' : ' ORDER BY CreatedAt DESC, Id DESC'}`);
    return { items: result.recordset.map(toRecord), total: result.recordset.length };
  }

  // Phân trang thật: đếm tổng số khớp điều kiện (để client biết còn bao nhiêu trang) + lấy đúng 1 trang
  // bằng OFFSET/FETCH — CÙNG 1 request (dùng lại param đã bind ở trên cho cả 2 câu) để không phải bind
  // lại where 2 lần.
  req.input('offset', sql.Int, Math.max(0, (page - 1) * pageSize));
  req.input('pageSize', sql.Int, pageSize);
  const result = await req.query(`
    SELECT COUNT(*) AS Total FROM ${table}${whereSql};
    SELECT Payload FROM ${table}${whereSql} ORDER BY CreatedAt DESC, Id DESC OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY;
  `);
  const total = result.recordsets[0][0].Total;
  const items = result.recordsets[1].map(toRecord);
  return { items, total };
}

async function insertDedicatedRecord(collection, record) {
  const cfg = DEDICATED_TABLES[collection];
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  for (let attempt = 1; attempt <= INSERT_RECORD_MAX_ATTEMPTS; attempt++) {
    const req = pool.request();
    req.input('id', sql.BigInt, record.id);
    req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(record));
    const colNames = ['Id', 'Payload'];
    const colParams = ['@id', '@payload'];
    if (cfg.hasCode) {
      req.input('code', sql.NVarChar(100), record.code || null);
      colNames.push('Code'); colParams.push('@code');
    }
    for (const { col, param } of bindExtractedColumns(req, cfg, record)) {
      colNames.push(col); colParams.push('@' + param);
    }
    try {
      await req.query(`INSERT INTO ${table} (${colNames.join(', ')}) VALUES (${colParams.join(', ')});`);
      invalidateCollectionCache(collection);
      return record;
    } catch (err) {
      if (!isUniqueConstraintViolation(err)) throw err;
      const isIdCollision = String(err.message || '').includes(`PK_${cfg.table}`);
      if (isIdCollision) {
        if (attempt === INSERT_RECORD_MAX_ATTEMPTS) {
          throw new HttpError(409, 'Hệ thống đang bận, vui lòng thử tạo lại.');
        }
        record.id = Date.now() + Math.floor(Math.random() * 1000);
        continue;
      }
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Thấp): 2 collection dưới đây không có Code (cfg.hasCode
      // false) nhưng CÓ UNIQUE INDEX thật ở tầng DB chặn trùng theo cặp nghiệp vụ (attendanceRecords: 1
      // nhân viên/1 ngày; leaveBalances: 1 nhân viên/1 năm) — trước đây rơi thẳng vào `if (!cfg.hasCode)
      // throw err` bên dưới, ném NGUYÊN lỗi SQL Server thô ra ngoài (VD HR double-click "Bổ sung công
      // tay"/"Tạo phép năm" cho cùng nhân viên+ngày/năm) thay vì thông báo nghiệp vụ rõ ràng. Dữ liệu vẫn
      // toàn vẹn nhờ UNIQUE INDEX (đây thuần là vấn đề trải nghiệm/độ rõ ràng của lỗi, không phải lỗ hổng).
      if (collection === 'attendanceRecords' && String(err.message || '').includes('UX_AttendanceRecords_Employee_Date')) {
        throw new HttpError(409, `Đã có bản ghi công cho nhân viên "${record.employeeCode}" ngày ${record.workDate} — vui lòng sửa bản ghi hiện có thay vì tạo mới.`);
      }
      if (collection === 'leaveBalances' && String(err.message || '').includes('UX_LeaveBalances_Employee_Year')) {
        throw new HttpError(409, `Đã có bảng phép năm ${record.year} cho nhân viên "${record.employeeCode}" — vui lòng sửa bản ghi hiện có thay vì tạo mới.`);
      }
      // Trùng Code (chỉ những bảng có cfg.hasCode=true mới có cột này, xem DEDICATED_TABLES ở trên) —
      // cùng logic tự sinh mã mới rồi thử lại như insertRecord().
      if (!cfg.hasCode) throw err;
      const m = CODE_SEQ_SUFFIX_RE.exec(String(record.code || ''));
      if (!m) throw new HttpError(409, `Mã "${record.code}" đã tồn tại`);
      if (attempt === INSERT_RECORD_MAX_ATTEMPTS) {
        throw new HttpError(409, `Mã "${record.code}" đã tồn tại — đã thử tự động sinh mã mới nhưng vẫn trùng, vui lòng thử lại.`);
      }
      const [, prefix, digitsStr] = m;
      const existing = await getAllDedicatedRecords(collection);
      const nextSeq = computeNextSeqForPrefix(existing, prefix);
      record.code = prefix + String(nextSeq).padStart(digitsStr.length, '0');
    }
  }
}

// opts.childrenByColumn (tuỳ chọn): tên cột đã tách (VD 'ParentId') để đọc kèm TOÀN BỘ bản ghi con có
// cột đó = id, NGAY TRONG CÙNG giao dịch/phiên SQL đang giữ UPDLOCK+HOLDLOCK dòng cha — tránh race
// "đọc danh sách con TRƯỚC khi khoá cha rồi mới ghi" (2 request sửa/thêm/xoá con cùng lúc, request nào
// khoá cha sau vẫn dùng snapshot con đã cũ chụp từ trước khi khoá). Đọc qua request MỚI nhưng CÙNG tx
// (cùng phiên SQL với dòng đang bị khoá) nên không tự chặn chính mình như khi dùng getPool() mới (sẽ
// treo vô thời hạn chờ đúng khoá mà transaction này đang giữ). mutatorFn nhận thêm tham số 2 là mảng
// con (đã parse) khi có opts.childrenByColumn, giữ nguyên chữ ký cũ (chỉ nhận item) cho mọi caller khác.
async function withLockedDedicatedRecordById(collection, id, mutatorFn, opts) {
  const cfg = DEDICATED_TABLES[collection];
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('id', sql.BigInt, id)
      .query(`SELECT Payload FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy hồ sơ');
    }
    const item = toRecord(readResult.recordset[0]);

    let children;
    if (opts && opts.childrenByColumn) {
      const childReq = new sql.Request(tx);
      const childResult = await childReq
        .input('parentId', sql.BigInt, id)
        .query(`SELECT Payload FROM ${table} WHERE ${opts.childrenByColumn} = @parentId`);
      children = childResult.recordset.map(toRecord);
    }

    const updated = children !== undefined ? await mutatorFn(item, children) : await mutatorFn(item);

    const writeReq = new sql.Request(tx);
    writeReq.input('id', sql.BigInt, id);
    writeReq.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(updated));
    const setClauses = ['Payload = @payload'];
    if (cfg.hasCode) {
      writeReq.input('code', sql.NVarChar(100), updated.code || null);
      setClauses.push('Code = @code');
    }
    for (const { col, param } of bindExtractedColumns(writeReq, cfg, updated)) {
      setClauses.push(`${col} = @${param}`);
    }
    await writeReq.query(`UPDATE ${table} SET ${setClauses.join(', ')} WHERE Id = @id`);

    await tx.commit();
    invalidateCollectionCache(collection);
    return updated;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// withLockedDedicatedRecordsByIds() — mirror withLockedDedicatedRecordById() ngay trên nhưng khoá+ghi
// NHIỀU dòng của CÙNG 1 collection trong CÙNG 1 transaction (yêu cầu nghiệp vụ 11/2026 "Ghép Xe Chung" —
// gán cùng 1 biển số/tài xế cho 2 phiếu carRegs khác nhau, phải ghi CẢ 2 dòng NHẤT QUÁN, không qua 2 lượt
// withLockedDedicatedRecordById() riêng rẽ dễ half-commit nếu dòng sau lỗi giữa chừng). ids khoá theo thứ
// tự TĂNG DẦN (cùng quy ước sắp xếp khoá ở withAppLock()) để 2 yêu cầu đụng cùng 2 dòng theo thứ tự ngược
// nhau luôn giành khoá theo ĐÚNG 1 thứ tự cố định, không deadlock chờ chéo nhau.
// mutatorFn(itemsById: Map<id, record>) -> Map<id, record đã sửa> (hoặc throw HttpError để huỷ cả giao
// dịch) — PHẢI trả đủ bản ghi cho MỌI id truyền vào, không bỏ sót id nào khỏi kết quả.
async function withLockedDedicatedRecordsByIds(collection, ids, mutatorFn) {
  const cfg = DEDICATED_TABLES[collection];
  if (!cfg) throw new Error(`withLockedDedicatedRecordsByIds(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js)`);
  const table = dedicatedTableName(collection);
  const sortedIds = [...new Set(ids)].sort((a, b) => a - b);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const itemsById = new Map();
    for (const id of sortedIds) {
      const readReq = new sql.Request(tx);
      const readResult = await readReq
        .input('id', sql.BigInt, id)
        .query(`SELECT Payload FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
      if (readResult.recordset.length === 0) {
        throw new HttpError(404, 'Không tìm thấy hồ sơ');
      }
      itemsById.set(id, toRecord(readResult.recordset[0]));
    }
    const updatedById = await mutatorFn(itemsById);
    for (const id of sortedIds) {
      const updated = updatedById.get(id);
      if (!updated) throw new Error(`withLockedDedicatedRecordsByIds(): mutatorFn thiếu bản ghi id=${id}`);
      const writeReq = new sql.Request(tx);
      writeReq.input('id', sql.BigInt, id);
      writeReq.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(updated));
      const setClauses = ['Payload = @payload'];
      if (cfg.hasCode) {
        writeReq.input('code', sql.NVarChar(100), updated.code || null);
        setClauses.push('Code = @code');
      }
      for (const { col, param } of bindExtractedColumns(writeReq, cfg, updated)) {
        setClauses.push(`${col} = @${param}`);
      }
      await writeReq.query(`UPDATE ${table} SET ${setClauses.join(', ')} WHERE Id = @id`);
    }
    await tx.commit();
    invalidateCollectionCache(collection);
    return updatedById;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// Nhật ký hệ thống SERVER-SIDE cho MỌI lượt xoá đi qua deleteRecordForCollection() — PHÁT HIỆN mức Thấp
// (đợt rà soát chuyên sâu lần 2 trước go-live, Đợt 5): ~30 collection dùng chung điểm xoá này (xem
// deleteRecordForCollection()/moveDedicatedRecordToTrash() bên dưới) trước đây KHÔNG có log chung nào —
// chỉ vài route tự thêm 1 dòng insertSystemLog() RIÊNG cho lý do nghiệp vụ cụ thể (VD cảnh báo
// operationOrders đã đồng bộ dsmart16, xem routes/records.js), còn lại HOÀN TOÀN không có dấu vết "ai
// xoá, lúc nào, hồ sơ nào" trong Nhật Ký Hệ Thống (mục 📊 Hệ Thống > Nhật Ký). Thêm 1 dòng log CHUNG,
// generic, tại ĐÚNG 1 điểm (mirror khuôn logAdminSensitiveDataWrite() ở routes/data.js: module 'CONFIG'
// generic, actionType/targetObject/description nêu rõ tên thật) — tự áp dụng cho MỌI collection qua đây,
// không cần sửa từng route riêng lẻ. FIRE-AND-FORGET (không await, chỉ .catch log lỗi ra console) — một
// lượt ghi Nhật Ký Hệ Thống thất bại (VD SQL Server tạm mất kết nối) KHÔNG được làm hỏng/rollback lượt
// xoá THẬT vừa commit thành công, đúng tinh thần "không làm treo nút thao tác" đã thống nhất.
// ipAddress: actor hiện tại (31 điểm gọi deleteRecordForCollection() ở routes/records.js, routes/checklist.js,
// routes/payroll.js, routes/trash.js) chỉ mang {username, name} — KHÔNG có req.ip. Chấp nhận log THIẾU
// IP ở log này (khác distinct với logAdminSensitiveDataWrite() có req) để KHÔNG phải sửa 31 điểm gọi
// (phạm vi rộng, rủi ro không cần thiết cho 1 phát hiện mức Thấp) — actor.ipAddress (nếu caller nào SAU
// NÀY truyền thêm) vẫn được ưu tiên dùng nếu có.
function logRecordDelete(collection, id, item, actor, trashed) {
  insertSystemLog({
    username: actor?.username || 'unknown',
    fullName: actor?.name || null,
    ipAddress: actor?.ipAddress || '',
    module: 'RECORD',
    actionType: 'DELETE',
    targetObject: item?.code || String(id),
    description: trashed
      ? `Đã xoá "${collection}" #${id}${item?.code ? ` (mã: ${item.code})` : ''} — đã chuyển vào Thùng Rác, có thể khôi phục lại.`
      : `Đã XOÁ VĨNH VIỄN "${collection}" #${id}${item?.code ? ` (mã: ${item.code})` : ''} — KHÔNG qua Thùng Rác, không thể khôi phục.`,
    status: 'SUCCESS'
  }).catch(e => console.error(`Lỗi ghi nhật ký hệ thống (xoá "${collection}" #${id}):`, e.message));
}

// Cùng khuôn moveRecordToTrash() (bên dưới) — vẫn dùng CHUNG dbo.TrashBin (cột Collection ở đó đã đủ
// phân biệt bảng nguồn để restoreTrashItem() biết đường phục hồi đúng chỗ, xem sửa đổi restoreTrashItem()).
async function moveDedicatedRecordToTrash(collection, id, actor, checkFn) {
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('id', sql.BigInt, id)
      .query(`SELECT Payload, ${DEDICATED_TABLES[collection].hasCode ? 'Code' : 'NULL AS Code'} FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy hồ sơ');
    }
    const row = readResult.recordset[0];
    const item = toRecord(row);

    if (checkFn) await checkFn(item);

    const trashReq = new sql.Request(tx);
    await trashReq
      .input('collection', sql.NVarChar(50), collection)
      .input('originalId', sql.BigInt, id)
      .input('code', sql.NVarChar(100), row.Code || null)
      .input('payload', sql.NVarChar(sql.MAX), row.Payload)
      .input('deletedBy', sql.NVarChar(100), actor?.username || 'unknown')
      .input('deletedByName', sql.NVarChar(200), actor?.name || null)
      .query(`
        INSERT INTO dbo.TrashBin (Collection, OriginalId, Code, Payload, DeletedBy, DeletedByName)
        VALUES (@collection, @originalId, @code, @payload, @deletedBy, @deletedByName);
      `);

    const delReq = new sql.Request(tx);
    await delReq.input('id', sql.BigInt, id).query(`DELETE FROM ${table} WHERE Id = @id`);

    await tx.commit();
    invalidateCollectionCache(collection);
    invalidateTrashCache();
    logRecordDelete(collection, id, item, actor, true);
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// routes/records.js, routes/payroll.js, seedDefaults.js, jobs/*.js đều gọi thẳng hàm này (không qua
// withLockedRecordForCollection()) cho nhiều collection khác nhau — collection truyền vào LUÔN phải có
// DEDICATED_TABLES entry (Bước 7g: không còn dbo.Records dùng chung để rơi về nữa).
async function withLockedRecordById(collection, id, mutatorFn) {
  if (!DEDICATED_TABLES[collection]) {
    throw new Error(`withLockedRecordById(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  return withLockedDedicatedRecordById(collection, id, mutatorFn);
}

// checkFn(item) (tuỳ chọn) -> throw HttpError (vd 403) để huỷ, không xoá gì — chạy SAU khi đã khoá đọc
// được đúng bản ghi (UPDLOCK/HOLDLOCK), TRƯỚC khi xoá, khớp đúng thời điểm mutatorFn chạy ở
// withLockedRecordById() bên trên.
// Xoá THẲNG 1 dòng ở bảng riêng Bước 7 (KHÔNG qua Thùng Rác) — dùng cho collection có luồng nghiệp vụ
// tự xoá-rồi-tạo-lại KHÔNG cần khôi phục (VD payslips: routes/payroll.js xoá phiếu lương cũ trước khi
// tính lại toàn bộ kỳ lương). Khác moveDedicatedRecordToTrash() (soft-delete, có thể khôi phục) — hàm
// này mất vĩnh viễn ngay, đúng khuôn deleteRecordById() gốc cho dbo.Records trước đây.
async function deleteDedicatedRecordById(collection, id, checkFn) {
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('id', sql.BigInt, id)
      .query(`SELECT Payload FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id`);
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy hồ sơ');
    }
    const item = toRecord(readResult.recordset[0]);

    if (checkFn) await checkFn(item);

    const delReq = new sql.Request(tx);
    await delReq.input('id', sql.BigInt, id).query(`DELETE FROM ${table} WHERE Id = @id`);

    await tx.commit();
    invalidateCollectionCache(collection);
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

async function deleteRecordById(collection, id, checkFn) {
  if (!DEDICATED_TABLES[collection]) {
    throw new Error(`deleteRecordById(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  return deleteDedicatedRecordById(collection, id, checkFn);
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): "Tính Lương Tự Động"
// (POST /api/payroll/periods/:id/calculate) xoá TOÀN BỘ payslip cũ của kỳ rồi insert lại từng phiếu mới
// bằng N lệnh RIÊNG LẺ — 1 lỗi bất kỳ ở giữa (mất kết nối, trùng Id, hết bộ nhớ...) để lại kỳ lương mất
// trắng phần chưa kịp insert, KHÔNG có đường quay lui, trong khi dữ liệu vừa xoá đi thẳng (payslips xoá
// KHÔNG qua Thùng Rác, xem deleteDedicatedRecordById()). Hàm này gom "xoá cũ + ghi mới" vào ĐÚNG 1
// giao dịch SQL (cùng khuôn moveDedicatedRecordToTrash()/restoreTrashItem()): commit hết hoặc rollback
// hết, không bao giờ có trạng thái nửa vời. KHÔNG có retry sinh Id/Code mới như insertDedicatedRecord()
// — caller phải tự bảo đảm Id/Code duy nhất trước khi gọi (kỳ lương: Id sinh tuần tự, Code =
// "PL-<periodId>-<employeeCode>" vốn đã duy nhất theo thiết kế).
async function replaceRecordsInCollection(collection, idsToDelete, newRecords) {
  const cfg = DEDICATED_TABLES[collection];
  if (!cfg) throw new Error(`replaceRecordsInCollection(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js).`);
  const table = dedicatedTableName(collection);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    for (const id of idsToDelete || []) {
      const delReq = new sql.Request(tx);
      await delReq.input('id', sql.BigInt, id).query(`DELETE FROM ${table} WHERE Id = @id`);
    }
    for (const record of newRecords || []) {
      const req = new sql.Request(tx);
      req.input('id', sql.BigInt, record.id);
      req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(record));
      const colNames = ['Id', 'Payload'];
      const colParams = ['@id', '@payload'];
      if (cfg.hasCode) {
        req.input('code', sql.NVarChar(100), record.code || null);
        colNames.push('Code'); colParams.push('@code');
      }
      for (const { col, param } of bindExtractedColumns(req, cfg, record)) {
        colNames.push(col); colParams.push('@' + param);
      }
      await req.query(`INSERT INTO ${table} (${colNames.join(', ')}) VALUES (${colParams.join(', ')});`);
    }
    await tx.commit();
    invalidateCollectionCache(collection);
    return (newRecords || []).length;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// ===== Thùng Rác (Trash Bin) — xem sql/schema.sql dbo.TrashBin + routes/trash.js. =====
//
// Trước đây "Xóa" ở mọi module (qua deleteRecordForCollection() bên dưới) là XÓA THẬT ngay lập tức
// (DELETE FROM dbo.Records) — không có đường lấy lại nếu bấm nhầm, và (như đã phát hiện qua báo cáo
// người dùng) code sinh mã tự động (generateHcrcCode() ở index.html) trước đây tính theo SỐ LƯỢNG bản
// ghi còn lại thay vì SỐ LỚN NHẤT đã dùng — xóa 1 bản ghi giữa dãy làm bản ghi mới tạo sau đó lại sinh
// đúng mã vừa xóa, đụng độ với chính bản ghi đã "biến mất" (đã fix riêng phần sinh mã ở phiên bản
// trước — xem generateHcrcCode()/computeNextContractSeq()/computeNextAddendumSeq()). Thùng Rác giải
// quyết yêu cầu rộng hơn: MỌI lượt xóa admin đều phải có đường khôi phục, và chỉ mất hẳn khi admin chủ
// động "Xóa vĩnh viễn" từ trong Thùng Rác.
//
// moveRecordToTrash() thay hẳn deleteRecordById() làm bước "xóa" thật sự cho MỌI collection đã ở
// dbo.Records (deleteRecordForCollection() bên dưới gọi hàm này thay vì deleteRecordById() — 1 điểm
// sửa duy nhất, tự động áp dụng cho TOÀN BỘ ~30 collection + mọi route delete hiện có, KỂ CẢ các luồng
// cascade xóa "cả họ" (docs/contracts — xem routes/records.js) vì cascade ở đó chỉ là gọi
// deleteRecordForCollection() NHIỀU LẦN, mỗi bản ghi liên quan tự vào Thùng Rác riêng, khôi phục lại
// được TỪNG bản ghi độc lập.
async function moveRecordToTrash(collection, id, actor, checkFn) {
  if (!DEDICATED_TABLES[collection]) {
    throw new Error(`moveRecordToTrash(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  return moveDedicatedRecordToTrash(collection, id, actor, checkFn);
}

// Cache ngắn hạn cho TOÀN BỘ Thùng Rác — cùng khuôn/cùng TTL với getAllForCollectionCached() bên dưới.
// CẦN vì lib/fileAuthz.js tra Thùng Rác ở MỌI request /uploads không khớp bản ghi sống nào, mà đó lại
// là trường hợp THƯỜNG GẶP NHẤT (ảnh đại diện, logo — mỗi lần mở màn hình có thể vài chục lượt): không
// cache thì mỗi ảnh avatar là 1 lượt quét cả bảng TrashBin. Bị xoá ngay khi có thay đổi ở Thùng Rác
// (chuyển vào/khôi phục/xoá vĩnh viễn) nên độ trễ tối đa chỉ là TTL vài giây, và lệch theo hướng vô
// hại: file vừa bị xoá còn "dễ đọc" thêm vài giây (đúng như trước khi xoá), không phải ngược lại.
const trashCache = { value: null, expiresAt: 0 };

function invalidateTrashCache() {
  trashCache.value = null;
  trashCache.expiresAt = 0;
}

async function getAllTrashItemsCached() {
  if (trashCache.value && trashCache.expiresAt > Date.now()) return trashCache.value;
  const value = await getTrashItems(null);
  trashCache.value = value;
  trashCache.expiresAt = Date.now() + RECORDS_CACHE_TTL_MS;
  return value;
}

// Tra CHỈ tên collection của 1 mục Thùng Rác theo trashId — dùng khi cần biết collection TRƯỚC khi cho
// phục hồi/xoá vĩnh viễn (xem assertTrashCollectionAllowed() ở routes/trash.js, PHÁT HIỆN NGHIÊM TRỌNG
// đợt audit chuyên sâu 12 cụm: trước đây restore/xoá vĩnh viễn không hề kiểm collection, cho phép admin
// KHÔNG có quyền chuyên biệt (hrContractManage...) vẫn phục hồi/xoá được — và response restore còn trả
// nguyên payload). Không dùng getTrashItems()/getAllTrashItemsCached() (tốn hơn nhiều, JSON.parse cả
// Payload) vì ở đây chỉ cần đúng 1 cột.
async function getTrashItemCollection(trashId) {
  const pool = await getPool();
  const result = await pool.request()
    .input('trashId', sql.BigInt, trashId)
    .query('SELECT Collection FROM dbo.TrashBin WHERE Id = @trashId');
  return result.recordset.length ? result.recordset[0].Collection : null;
}

async function getTrashItems(collection) {
  const pool = await getPool();
  const req = pool.request();
  let query = 'SELECT Id, Collection, OriginalId, Code, DeletedBy, DeletedByName, DeletedAt, Payload FROM dbo.TrashBin';
  if (collection) {
    req.input('collection', sql.NVarChar(50), collection);
    query += ' WHERE Collection = @collection';
  }
  query += ' ORDER BY DeletedAt DESC, Id DESC';
  const result = await req.query(query);
  return result.recordset.map(r => ({
    trashId: Number(r.Id),
    collection: r.Collection,
    originalId: Number(r.OriginalId),
    code: r.Code,
    deletedBy: r.DeletedBy,
    deletedByName: r.DeletedByName,
    deletedAt: r.DeletedAt,
    item: JSON.parse(r.Payload)
  }));
}

// Khôi phục lại ĐÚNG Id gốc (không sinh Id mới) để mọi tham chiếu chéo (rootDocId, rootContractId,
// taskId gắn với hồ sơ này...) vẫn còn nguyên vẹn. Chặn khôi phục (409, không tự động đổi mã bên nào)
// nếu Code đã bị 1 bản ghi ĐANG HOẠT ĐỘNG khác trong cùng collection dùng lại kể từ lúc bị xóa — theo
// đúng lựa chọn đã thống nhất, ưu tiên an toàn dữ liệu hơn tiện lợi (không tự thêm hậu tố đổi khác mã
// gốc, tránh gây nhầm lẫn khi đối chiếu hồ sơ cũ).
async function restoreTrashItem(trashId) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('trashId', sql.BigInt, trashId)
      .query('SELECT * FROM dbo.TrashBin WITH (UPDLOCK, HOLDLOCK) WHERE Id = @trashId');
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy mục này trong thùng rác');
    }
    const row = readResult.recordset[0];
    // Bảng đích để kiểm tra trùng Code/Id + INSERT khôi phục — LUÔN là bảng riêng của collection (Bước
    // 7g: dbo.Records dùng chung đã bị gỡ bỏ, mọi collection từng vào được Thùng Rác đều đã có bảng
    // riêng) — dbo.TrashBin vẫn dùng CHUNG cho mọi collection (cột Collection ở đó đủ phân biệt).
    const dedicatedCfg = DEDICATED_TABLES[row.Collection];
    if (!dedicatedCfg) {
      throw new Error(`restoreTrashItem(): collection "${row.Collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
    }
    const targetTable = dedicatedTableName(row.Collection);

    if (row.Code) {
      const codeCheckReq = new sql.Request(tx);
      codeCheckReq.input('code', sql.NVarChar(100), row.Code);
      const codeCheck = await codeCheckReq
        .query(`SELECT TOP 1 Id FROM ${targetTable} WHERE Code = @code`);
      if (codeCheck.recordset.length > 0) {
        throw new HttpError(409, `Mã "${row.Code}" đã được dùng lại cho 1 hồ sơ khác kể từ lúc bị xóa — vui lòng đổi mã hồ sơ mới đó trước khi khôi phục.`);
      }
    }
    const idCheckReq = new sql.Request(tx);
    idCheckReq.input('id', sql.BigInt, row.OriginalId);
    const idCheck = await idCheckReq
      .query(`SELECT TOP 1 Id FROM ${targetTable} WHERE Id = @id`);
    if (idCheck.recordset.length > 0) {
      throw new HttpError(409, 'Đã có hồ sơ khác chiếm đúng vị trí (Id) này — không thể khôi phục.');
    }

    const insReq = new sql.Request(tx);
    insReq.input('id', sql.BigInt, row.OriginalId);
    insReq.input('payload', sql.NVarChar(sql.MAX), row.Payload);
    const colNames = ['Id', 'Payload'];
    const colParams = ['@id', '@payload'];
    if (dedicatedCfg.hasCode) {
      insReq.input('code', sql.NVarChar(100), row.Code || null);
      colNames.push('Code'); colParams.push('@code');
    }
    const restoredItem = JSON.parse(row.Payload);
    for (const { col, param } of bindExtractedColumns(insReq, dedicatedCfg, restoredItem)) {
      colNames.push(col); colParams.push('@' + param);
    }
    await insReq.query(`INSERT INTO ${targetTable} (${colNames.join(', ')}) VALUES (${colParams.join(', ')});`);

    const delReq = new sql.Request(tx);
    await delReq.input('trashId', sql.BigInt, trashId).query('DELETE FROM dbo.TrashBin WHERE Id = @trashId');

    await tx.commit();
    invalidateCollectionCache(row.Collection);
    invalidateTrashCache();
    return { collection: row.Collection, item: JSON.parse(row.Payload) };
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// Nhóm "họ" (family) của 1 hồ sơ đã trong Thùng Rác — CHỈ docs (rootDocId) và contracts
// (isAddendum/rootContractId) có khái niệm này (xoá 1 phiên bản/phụ lục sẽ cascade xoá cả họ vào
// Thùng Rác cùng lúc, xem routes/records.js docs/:id/delete và contracts/:id/delete). id gốc của họ:
// bản thân item nếu nó chính là gốc (rootDocId == null / !isAddendum), ngược lại là rootDocId/
// rootContractId nó trỏ tới.
function familyRootId(collection, item) {
  if (collection === 'docs') return item.rootDocId == null ? item.id : item.rootDocId;
  if (collection === 'contracts') return item.isAddendum ? item.rootContractId : item.id;
  // licenses (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu lần 2 trước go-live, mức Cao — Agent "bảng liên kết"):
  // licenses có versioning CÙNG cơ chế docs (bản gốc rootLicenseId=null, phiên bản con trỏ về id bản
  // gốc qua rootLicenseId — xem lib/createValidation.js licenses.extraValidate) nhưng bị BỎ SÓT ở đây,
  // khiến restoreTrashItemWithFamily() luôn trả rootId=null cho licenses -> CHỈ khôi phục đúng 1 phiên
  // bản đang xin khôi phục, bỏ sót mọi phiên bản khác cùng "họ" còn kẹt trong Thùng Rác (đối xứng với
  // routes/records.js, nơi XOÁ 1 giấy phép ĐÃ cascade cả họ vào Thùng Rác cùng lúc — xem familyRootId
  // dùng CHUNG ở đó, routes/records.js dòng ~4923).
  if (collection === 'licenses') return item.rootLicenseId == null ? item.id : item.rootLicenseId;
  return null;
}

// Khôi phục 1 hồ sơ TỪ Thùng Rác, rồi CỐ GẮNG khôi phục luôn mọi thành viên còn lại cùng "họ" (các
// phiên bản/phụ lục khác của cùng tài liệu/hợp đồng) đang còn trong Thùng Rác — đối xứng với việc XOÁ
// đã cascade cả họ vào Thùng Rác cùng lúc (routes/records.js). Trước đây restoreTrashItem() chỉ khôi
// phục ĐÚNG 1 mục — khôi phục 1 phiên bản giữa chừng để lại các phiên bản khác kẹt trong Thùng Rác,
// tài liệu/hợp đồng hiện ra với lịch sử phiên bản bị đứt quãng cho tới khi admin tự phát hiện và khôi
// phục nốt (Thùng Rác không có khái niệm "họ" để nhóm lại khi hiển thị).
//
// Hồ sơ được YÊU CẦU khôi phục (trashId) PHẢI thành công — lỗi ở mục này (404/409 mã trùng/vị trí
// trùng) vẫn ném ra như restoreTrashItem() cũ, giữ nguyên hành vi cho mọi caller hiện có. Các thành
// viên còn lại trong họ là BEST-EFFORT: 1 thành viên có thể đã bị khôi phục riêng trước đó, hoặc đã bị
// xoá vĩnh viễn, hoặc dính đúng lỗi mã trùng/vị trí trùng — không được để 1 thành viên lỗi làm hỏng cả
// lượt (mục chính đã khôi phục xong không nên bị rollback vì 1 thành viên phụ không khôi phục được).
async function restoreTrashItemWithFamily(trashId) {
  const primary = await restoreTrashItem(trashId);
  const rootId = familyRootId(primary.collection, primary.item);
  if (rootId == null) return { ...primary, restoredFamilyMembers: [], familyRestoreErrors: [] };

  const siblings = (await getTrashItems(primary.collection))
    .filter(t => t.trashId !== trashId && familyRootId(primary.collection, t.item) === rootId);

  const restoredFamilyMembers = [];
  const familyRestoreErrors = [];
  for (const sibling of siblings) {
    try {
      const restored = await restoreTrashItem(sibling.trashId);
      restoredFamilyMembers.push(restored.item);
    } catch (err) {
      familyRestoreErrors.push({ originalId: sibling.originalId, code: sibling.code, reason: err.message });
    }
  }
  return { ...primary, restoredFamilyMembers, familyRestoreErrors };
}

// ===== Dọn FILE VẬT LÝ khi xoá vĩnh viễn =====
//
// Thư mục lưu file người dùng tải lên — cùng đường dẫn routes/upload.js dùng (UPLOAD_DIR ở đó) và
// server.js phục vụ tĩnh qua /uploads.
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

// Sao y parseUploadsFileUrl() ở lib/fileAuthz.js (chỉ nhận "/uploads/<tên-file>" với tên file là MỘT
// thành phần, không "/", "\" hay ".."). Chép lại 4 dòng ở đây thay vì require chéo vì lib/fileAuthz.js
// đã require chính file này -> require vòng, mà đây lại đúng là chỗ CHỐNG path traversal cho lệnh
// fs.unlink bên dưới nên không thể bỏ.
function parseUploadsFileName(fileUrl) {
  const m = /^\/uploads\/([^/\\]+)$/.exec(String(fileUrl || ''));
  if (!m) return null;
  if (m[1] === '.' || m[1] === '..') return null;
  return m[1];
}

// Gom MỌI đường dẫn "/uploads/..." xuất hiện ở bất kỳ đâu trong payload 1 bản ghi — fileUrl/
// signedFileUrl/cvFileUrl ở cấp cao nhất, extraFiles[]/files[]/attachment/compilation.slides[], và cả
// trường bổ sung kiểu Tải tệp/Tải nhiều tệp trong customData/signedCustomData (xem
// collectDynamicFieldsData() ở public/index.html). Duyệt sâu chung thay vì liệt kê từng khuôn: Thùng
// Rác chứa bản ghi của MỌI collection nên không có 1 khuôn cố định nào để dựa vào.
function collectRecordFileUrls(value, out = new Set(), depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return out;
  if (Array.isArray(value)) {
    value.forEach(v => collectRecordFileUrls(v, out, depth + 1));
    return out;
  }
  for (const v of Object.values(value)) {
    if (typeof v === 'string' && parseUploadsFileName(v)) out.add(v);
    else collectRecordFileUrls(v, out, depth + 1);
  }
  return out;
}

// CÒN AI DÙNG file này nữa không? Quét mọi nơi dữ liệu có thể tham chiếu tới nó: TỪNG bảng riêng trong
// DEDICATED_TABLES (hồ sơ đang sống của mọi collection — Bước 7g: KHÔNG còn dbo.Records dùng chung để
// quét gộp 1 lượt như trước, phải quét riêng từng bảng), dbo.TrashBin (hồ sơ khác cũng đang nằm trong
// thùng rác) và dbo.AppData (các collection chưa có bảng riêng + cấu hình/ảnh đại diện/logo). Dùng LIKE
// trên nguyên chuỗi JSON thay vì tự hiểu khuôn của từng collection — tên file do routes/upload.js sinh
// ra là "<timestamp>-<16 hex>.<ext>", đủ duy nhất để so khớp chuỗi không bị dương tính giả có ý nghĩa;
// và nếu có nhầm thì nhầm về phía AN TOÀN (giữ lại file, không xoá).
//
// PHÁT HIỆN + VÁ Ở ĐÂY (Bước 7g): hàm này TRƯỚC ĐÓ chỉ quét dbo.Records — kể từ khi TỪNG collection lần
// lượt "tốt nghiệp" sang bảng riêng (Bước 7), dbo.Records rỗng dần rồi rỗng HẲN cho mọi collection, nên
// hàm luôn trả `false` (không còn ai tham chiếu) cho file thuộc về 1 bản ghi ĐANG SỐNG ở bảng riêng —
// unlinkUnreferencedUploads() (bên dưới) tin theo kết quả này và XOÁ NHẦM file vẫn đang được dùng bởi 1
// hồ sơ khác chưa vào Thùng Rác. Chạy song song 1 lượt LIKE trên từng bảng riêng thay thế cho lượt quét
// dbo.Records duy nhất trước đây.
async function isFileUrlStillReferenced(pool, fileUrl) {
  const pattern = `%${fileUrl}%`;
  const dedicatedTableNames = [...new Set(Object.values(DEDICATED_TABLES).map(cfg => cfg.table))];
  // Bản ghi công và phân ca quá nhiều để quét nội dung: tra theo danh sách bản ghi có tệp.
  const attendanceFiles = await require('./attendanceStore').getAttendanceWithFiles();
  const rosterFiles = await require('./rosterStore').getRosterWithFiles();
  if ([...attendanceFiles, ...rosterFiles].some(r => JSON.stringify(r).includes(fileUrl))) return true;
  const queries = [
    ...dedicatedTableNames.filter(t => t !== 'AttendanceRecords' && t !== 'ShiftRoster').map(t => `SELECT TOP 1 1 AS c FROM dbo.${t} WHERE Payload LIKE @pat`),
    'SELECT TOP 1 1 AS c FROM dbo.TrashBin WHERE Payload LIKE @pat',
    'SELECT TOP 1 1 AS c FROM dbo.AppData WHERE DataValue LIKE @pat',
    // dbo.OperationWorkItems (lib/operationWorkItemStore.js) — bảng RIÊNG, KHÔNG nằm trong
    // DEDICATED_TABLES (schema cột khác hẳn: Id/CreatedAt/Status/ParentWorkItemId/SourceType/SourceId/
    // Payload, không theo khuôn {table, hasCode, columns} ở trên) nhưng Payload cũng là JSON blob đầy đủ
    // CÙNG kiểu — LỖI ĐÃ VÁ (agent kiểm toán độc lập C2, 11/2026): từ khi có contractAttachments[] (C2),
    // đây là field file ĐẦU TIÊN trên bảng này — thiếu dòng quét này khiến sweepOrphanedUploads()/
    // unlinkUnreferencedUploads() coi MỌI tệp đính kèm hợp đồng là "mồ côi" và xoá vật lý sau 48h dù
    // công việc vẫn còn sống, gây 404 âm thầm cho người dùng.
    'SELECT TOP 1 1 AS c FROM dbo.OperationWorkItems WHERE Payload LIKE @pat',
    // CV ứng viên và ảnh đầu trang form tuyển dụng (v33.52); bảng có thể chưa tạo nếu chưa chạy schema.sql.
    // Bản đã ký trên giấy của phiếu KPI (v33.96).
    "IF OBJECT_ID('dbo.KpiReviews', 'U') IS NOT NULL SELECT TOP 1 1 AS c FROM dbo.KpiReviews WHERE Payload LIKE @pat",
    "IF OBJECT_ID('dbo.KpiSummaries', 'U') IS NOT NULL SELECT TOP 1 1 AS c FROM dbo.KpiSummaries WHERE Payload LIKE @pat",
    "IF OBJECT_ID('dbo.RecruitItems', 'U') IS NOT NULL SELECT TOP 1 1 AS c FROM dbo.RecruitItems WHERE Kind IN (N'application', N'form') AND Payload LIKE @pat"
  ];
  const results = await Promise.all(queries.map(q => pool.request().input('pat', sql.NVarChar(sql.MAX), pattern).query(q)));
  return results.some(r => (r.recordset || []).length > 0);
}

// Xoá thật các file trên đĩa mà KHÔNG còn bản ghi nào (sống hay trong thùng rác) tham chiếu tới. Mọi
// lỗi đều chỉ ghi log: file đã bị xoá tay/đã mất/không đủ quyền không được phép làm hỏng thao tác "Xoá
// vĩnh viễn" vốn đã hoàn tất ở CSDL.
async function unlinkUnreferencedUploads(fileUrls) {
  if (!fileUrls || fileUrls.size === 0) return { removed: [], kept: [] };
  const removed = [];
  const kept = [];
  let pool;
  try {
    pool = await getPool();
  } catch (err) {
    console.error('⛔ Không kiểm tra được tham chiếu file khi xoá vĩnh viễn, giữ nguyên file:', err.message);
    return { removed, kept: [...fileUrls] };
  }
  for (const fileUrl of fileUrls) {
    const fileName = parseUploadsFileName(fileUrl);
    if (!fileName) continue;
    try {
      if (await isFileUrlStillReferenced(pool, fileUrl)) { kept.push(fileUrl); continue; }
      await fs.promises.unlink(path.join(UPLOAD_DIR, fileName));
      removed.push(fileUrl);
    } catch (err) {
      // ENOENT = file đã không còn trên đĩa -> coi như đã dọn xong, không phải lỗi.
      if (err && err.code === 'ENOENT') { removed.push(fileUrl); continue; }
      console.error(`⛔ Không xoá được file "${fileUrl}" khi xoá vĩnh viễn:`, err.message);
      kept.push(fileUrl);
    }
  }
  return { removed, kept };
}

// Quét TOÀN BỘ thư mục uploads/ tìm file "mồ côi" (chống đầy ổ đĩa, xem chú thích jobs/diskSpaceMonitor.js
// — job đó CHỈ cảnh báo, không tự xoá; hàm này là phần "tự xoá AN TOÀN" bổ sung sau, xem
// jobs/orphanedUploadsCleanup.js). Khác unlinkUnreferencedUploads() (chỉ nhận DANH SÁCH fileUrl có sẵn
// từ 1 bản ghi vừa xoá vĩnh viễn), hàm này tự liệt kê MỌI file vật lý trong uploads/ rồi lọc theo 2 điều
// kiện: (1) đã tồn tại LÂU HƠN graceHours (mtime, không phải ngày tạo — đủ để loại trừ file vừa tải lên
// còn đang dở dang giữa lúc bấm "Tải lên" và lúc bấm "Lưu" hồ sơ, có thể kéo dài vài phút tới vài giờ nếu
// người dùng soạn form lâu) VÀ (2) KHÔNG còn bản ghi nào (đang sống hay trong Thùng Rác) hay AppData nào
// tham chiếu tới (isFileUrlStillReferenced() — cùng hàm dùng khi xoá vĩnh viễn, quét LIKE trên mọi bảng
// nên không bỏ sót collection nào). File không khớp 2 điều kiện trên (mới hơn graceHours HOẶC còn được
// tham chiếu) đều được GIỮ NGUYÊN — an toàn hơn là xoá nhầm.
async function sweepOrphanedUploads({ graceHours = 48 } = {}) {
  const result = { removed: [], kept: 0, errored: [] };
  let entries;
  try {
    entries = await fs.promises.readdir(UPLOAD_DIR);
  } catch (err) {
    if (err && err.code === 'ENOENT') return result;
    console.error('⛔ [Dọn file mồ côi] Không đọc được thư mục uploads/:', err.message);
    return result;
  }
  let pool;
  try {
    pool = await getPool();
  } catch (err) {
    console.error('⛔ [Dọn file mồ côi] Không kết nối được CSDL để kiểm tra tham chiếu, bỏ qua đợt này:', err.message);
    return result;
  }
  const cutoffMs = Date.now() - graceHours * 60 * 60 * 1000;
  for (const fileName of entries) {
    const fileUrl = `/uploads/${fileName}`;
    const fullPath = path.join(UPLOAD_DIR, fileName);
    try {
      const stat = await fs.promises.stat(fullPath);
      if (!stat.isFile() || stat.mtimeMs > cutoffMs) { result.kept++; continue; }
      if (await isFileUrlStillReferenced(pool, fileUrl)) { result.kept++; continue; }
      await fs.promises.unlink(fullPath);
      result.removed.push(fileUrl);
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      console.error(`⛔ [Dọn file mồ côi] Lỗi khi xử lý "${fileUrl}":`, err.message);
      result.errored.push(fileUrl);
    }
  }
  return result;
}

// Xóa vĩnh viễn — xoá dòng ở dbo.TrashBin (dữ liệu đã không còn ở dbo.Records từ lúc chuyển vào thùng
// rác) VÀ dọn luôn file vật lý trong uploads/, không thể hoàn tác. Route gọi hàm này (routes/trash.js)
// bắt buộc xác thực lại (withApprovalAuth/consumeApprovalGrant) trước khi tới đây, khớp mức độ nghiêm
// trọng của 1 hành động không có đường lùi.
//
// TRƯỚC ĐÂY chỉ xoá dòng CSDL: file đính kèm của hồ sơ "đã xoá vĩnh viễn" vẫn nằm nguyên trên đĩa mãi
// mãi, và vì không còn bản ghi nào tra ngược ra nó nữa nên authorizeFileAccess() coi như file lạ ->
// FAIL-OPEN: ai còn giữ URL cũ (lịch sử duyệt web, chat, log proxy) vẫn tải lại được nguyên vẹn nội
// dung "đã bị xoá vĩnh viễn". Lấy luôn Payload qua OUTPUT DELETED (cùng 1 câu lệnh, không có khe hở
// giữa đọc và xoá) để biết chính xác file nào thuộc bản ghi vừa mất.
// Trả về {collection, originalId, code} của mục vừa xoá vĩnh viễn — PHÁT HIỆN mức Cao (đợt audit chuyên
// sâu 9/2026, cụm Hệ Thống/Admin/Cấu Hình): trước đây hàm này không trả gì (chỉ dọn file), khiến
// routes/trash.js DELETE /:id không có dữ liệu để ghi Nhật Ký Hệ Thống (mô tả log chỉ còn cách ghi
// "id=<trashId>" trơ trụi, không rõ collection/mã hồ sơ nào vừa bị xoá VĨNH VIỄN — hành động không có
// đường lùi lại là hành động ÍT truy vết nhất). Thêm OUTPUT DELETED.Collection/OriginalId/Code (đã có
// sẵn ở schema, cùng cột getTrashItemCollection() dùng) — KHÔNG đổi hành vi dọn file bên dưới.
async function permanentlyDeleteTrashItem(trashId) {
  const pool = await getPool();
  const result = await pool.request()
    .input('trashId', sql.BigInt, trashId)
    .query('DELETE FROM dbo.TrashBin OUTPUT DELETED.Id, DELETED.Collection, DELETED.OriginalId, DELETED.Code, DELETED.Payload WHERE Id = @trashId');
  if (result.recordset.length === 0) {
    throw new HttpError(404, 'Không tìm thấy mục này trong thùng rác');
  }
  invalidateTrashCache();

  const row = result.recordset[0];
  const summary = { collection: row.Collection, originalId: row.OriginalId, code: row.Code || null };

  let payload = null;
  try {
    payload = JSON.parse(row.Payload);
  } catch (err) {
    console.error('⛔ Payload thùng rác hỏng, bỏ qua bước dọn file:', err.message);
    return summary;
  }
  // Chỉ xoá file KHÔNG còn ai tham chiếu tới (xem isFileUrlStillReferenced) — bản ghi khác cùng trỏ tới
  // đúng file đó (dây chuyền phiên bản, hồ sơ chép lại...) vẫn phải đọc được file của mình.
  await unlinkUnreferencedUploads(collectRecordFileUrls(payload));
  return { ...summary, title: payload?.title || payload?.name || null };
}

// ===== Dispatch: 1 điểm gọi cho routes/create.js, routes/workflow.js, routes/data.js — không cần biết
// collection đã migrate hay chưa. =====

async function getAllForCollection(collection) {
  if (DEDICATED_TABLES[collection]) return getAllDedicatedRecords(collection);
  return (await getAppDataValue(collection)) || [];
}

// Sửa hàng loạt bản ghi trong 1 collection theo mutateFn(item) -> item KHÔNG đổi (trả lại ĐÚNG cùng
// reference "item" nếu không cần sửa gì) hoặc 1 object MỚI (đã sửa) — dùng cho cascade đổi tên 1 giá trị
// danh mục (VD Danh Mục Siêu Thị/Chức Danh, xem lib/catalogRename.js) lan toả ra MỌI bản ghi đang lưu
// nguyên chuỗi cũ, không giới hạn ở 1 bản ghi theo Id như withLockedRecordForCollection(). Khoá NGUYÊN
// CẢ collection trong suốt giao dịch (UPDLOCK/HOLDLOCK theo Collection, không theo từng Id) — chấp nhận
// được vì đây là thao tác ADMIN, không thường xuyên, không cần tối ưu tương tranh cao như các route
// nghiệp vụ hàng ngày khác.
// opts.where { col, value }: chỉ đọc + khoá các dòng khớp cột này (bảng quá lớn để đọc hết).
// opts.also: các collection khác cùng đổi trong MỘT giao dịch (bảng riêng, cùng mutateFn). opts.onlyCol: mutateFn chỉ đổi đúng một cột trích xuất này.
// opts.lock: tên khoá (hoặc mảng) mà luồng ghi thường ngày của collection đó đang dùng, để hai bên không ghi đè nhau (v33.72).
// opts.batch (kèm where, dbo.* lớn đang được ghi liên tục, ví dụ StocktakeCounts): mỗi lô một giao dịch ngắn, chỉ khoá các dòng trong lô. Lỗi giữa chừng thì
// các lô trước đã đổi, chạy lại sẽ đổi nốt. Chỉ cập nhật Payload và đúng cột where.col.
// Ghi nhiều dòng trong một câu lệnh: next = [{ id, to }], chỉ Payload và cột colName đổi. Tối đa 600 tham số cho 200 dòng (SQL Server cho phép 2.100).
async function writeRenamed(tx, table, col, colName, next) {
  for (let at = 0; at < next.length; at += 200) {
    const part = next.slice(at, at + 200), write = new sql.Request(tx);
    part.forEach(({ id, to }, i) => { write.input(`i${i}`, sql.BigInt, id); write.input(`p${i}`, sql.NVarChar(sql.MAX), JSON.stringify(to)); write.input(`c${i}`, col.sqlType(), col.extract(to)); });
    await write.query(`UPDATE t SET t.Payload = v.Payload, t.${colName} = v.NewValue FROM ${table} AS t INNER JOIN (VALUES ${part.map((_, i) => `(@i${i}, @p${i}, @c${i})`).join(', ')}) AS v(Id, Payload, NewValue) ON t.Id = v.Id`);
  }
}
async function renameInBatches(collection, mutateFn, { where, batch }) {
  const cfg = DEDICATED_TABLES[collection], table = dedicatedTableName(collection), col = cfg.columns[where.col], pool = await getPool();
  let changed = 0, names = [where.value];
  // where.match: tên có thể lệch khoảng trắng, dạng Unicode mà mắt không thấy, nên lấy đúng các cách viết đang có trong bảng.
  if (where.match) names = (await pool.request().query(`SELECT DISTINCT ${where.col} AS V FROM ${table}`)).recordset.map(r => r.V).filter(v => v && where.match(v));
  for (const name of names) { let last = 0; for (;;) {
    const tx = new sql.Transaction(pool); await tx.begin();
    try {
      const read = new sql.Request(tx); read.input('whereValue', col.sqlType(), name); read.input('last', sql.BigInt, last); read.input('take', sql.Int, batch);
      const rows = (await read.query(`SELECT TOP (@take) Id, Payload, NULL AS Code FROM ${table} WITH (UPDLOCK, ROWLOCK) WHERE ${where.col} = @whereValue AND Id > @last ORDER BY Id`)).recordset;
      const next = rows.map(r => { const item = toRecord(r), to = mutateFn(item); return to === item ? null : { id: r.Id, to }; }).filter(Boolean);
      await writeRenamed(tx, table, col, where.col, next);
      await tx.commit(); changed += next.length;
      if (rows.length < batch) break; last = rows[rows.length - 1].Id; // đi theo Id nên không đọc lại dòng cũ, kể cả khi tên mới chỉ khác chữ hoa, thường
    } catch (err) { await tx.rollback().catch(() => {}); if (changed) invalidateCollectionCache(collection); throw err; }
  } }
  if (changed) invalidateCollectionCache(collection);
  return changed;
}
async function renameDedicatedInTx(tx, collection, mutateFn, opts) {
  const cfg = DEDICATED_TABLES[collection];
  const table = dedicatedTableName(collection);
  const readReq = new sql.Request(tx);
  if (opts.where) readReq.input('whereValue', sql.NVarChar(100), opts.where.value);
  const readResult = await readReq.query(`SELECT Id, Payload, ${cfg.hasCode ? 'Code' : 'NULL AS Code'} FROM ${table} WITH (UPDLOCK, HOLDLOCK)${opts.where ? ` WHERE ${opts.where.col} = @whereValue` : ''}`);
  if (opts.onlyCol) { // chỉ cột này đổi: ghi gộp để giữ khoá ngắn nhất
    const next = readResult.recordset.map(r => { const item = toRecord(r), to = mutateFn(item); return to === item ? null : { id: r.Id, to }; }).filter(Boolean);
    await writeRenamed(tx, table, cfg.columns[opts.onlyCol], opts.onlyCol, next); return next.length;
  }
  let changedCount = 0;
  for (const row of readResult.recordset) {
    const item = toRecord(row);
    const updated = mutateFn(item);
    if (updated === item) continue;
    changedCount++;
    const writeReq = new sql.Request(tx);
    writeReq.input('id', sql.BigInt, row.Id);
    writeReq.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(updated));
    const setClauses = ['Payload = @payload'];
    if (cfg.hasCode) {
      writeReq.input('code', sql.NVarChar(100), updated.code || row.Code || null);
      setClauses.push('Code = @code');
    }
    for (const { col, param } of bindExtractedColumns(writeReq, cfg, updated)) {
      setClauses.push(`${col} = @${param}`);
    }
    await writeReq.query(`UPDATE ${table} SET ${setClauses.join(', ')} WHERE Id = @id`);
  }
  return changedCount;
}
async function renameFieldValueInCollection(collection, mutateFn, opts = {}) {
  if (opts.lock) return withAppLock(opts.lock, () => renameFieldValueInCollection(collection, mutateFn, { ...opts, lock: undefined }), { timeoutMs: 10000 }); // dưới requestTimeout của db.js để ra đúng lỗi 409
  if (opts.batch && opts.where && DEDICATED_TABLES[collection]) return renameInBatches(collection, mutateFn, opts);
  if (DEDICATED_TABLES[collection]) {
    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const all = [collection, ...(opts.also || [])], counts = [];
      for (const name of all) counts.push(await renameDedicatedInTx(tx, name, mutateFn, opts));
      await tx.commit();
      all.forEach((name, i) => { if (counts[i]) invalidateCollectionCache(name); });
      return counts.reduce((a, b) => a + b, 0);
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }
  // Collection còn ở AppData (chưa có bảng riêng, VD "users") — dùng withLockedAppDataValue sẵn có, ghi
  // lại cả mảng (đơn giản hơn — các collection dạng này thường nhỏ, không cần chỉ ghi phần đổi).
  let changedCount = 0;
  await withLockedAppDataValue(collection, (list) => {
    return (Array.isArray(list) ? list : []).map(item => {
      const updated = mutateFn(item);
      if (updated !== item) changedCount++;
      return updated;
    });
  });
  return changedCount;
}

// Cache ngắn hạn TRONG BỘ NHỚ theo TỪNG collection, chỉ dùng cho GET /api/data (routes/data.js) — cùng
// khuôn getAppDataValueCached()/getAllTasksCached(): nhiều người dùng khác nhau gọi gần như cùng lúc
// đều cần y hệt danh sách RAW của 1 collection trước khi lọc theo quyền xem riêng (lib/recordViewScope.js,
// chạy SAU bước này) — an toàn dùng chung. CHỈ dùng ở routes/data.js, KHÔNG dùng cho các route ghi/kiểm
// tra trùng lặp (routes/create.js, routes/workflow.js, routes/meetingActions.js...) — nơi đó cần đọc
// mới nhất tuyệt đối để chặn đúng race (trùng mã, trùng khung giờ...).
const RECORDS_CACHE_TTL_MS = parseInt(process.env.APPDATA_CACHE_TTL_MS || '3000', 10);
const collectionCache = new Map(); // collection -> { value, expiresAt }
// collectionByColumnCache (Bước 8b/8c) — cache RIÊNG theo (collection, cột lọc, giá trị), dùng cho các
// collection mà GET /api/data (routes/data.js) không còn tải TOÀN BỘ company-wide cho MỌI người dùng nữa
// (chỉ những collection có quyền xem PHẲNG dạng "admin/<quyền quản lý> xem HẾT, còn lại CHỈ đúng 1 giá
// trị cột nào đó của chính mình — Dept cho paymentRequests, Username cho trainingDocumentProgress..." —
// KHÔNG dùng được cho collection cần duyệt cây quản lý/tra cứu chéo/nhiều điều kiện OR phức tạp). Cùng
// TTL với collectionCache — với cột có ít giá trị phân biệt (VD Dept, không phải Username) vẫn giữ đúng
// lợi ích nhiều người CÙNG giá trị đó gọi gần như cùng lúc chỉ tốn 1 lượt đọc SQL.
const collectionByColumnCache = new Map(); // "collection::col::value" -> { value, expiresAt }

function invalidateCollectionCache(collection) {
  collectionCache.delete(collection);
  // Xoá luôn MỌI entry theo-cột-lọc của collection này (bất kể lọc theo Dept hay Username hay cột nào
  // khác sau này) — 1 điểm invalidate duy nhất, không cần sửa lại từng nơi đang gọi
  // invalidateCollectionCache() rải rác trong file (insert/update/xoá/khoá bản ghi...).
  for (const key of collectionByColumnCache.keys()) {
    if (key.startsWith(collection + '::')) collectionByColumnCache.delete(key);
  }
}

async function getAllForCollectionCached(collection) {
  const hit = collectionCache.get(collection);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await getAllForCollection(collection);
  collectionCache.set(collection, { value, expiresAt: Date.now() + RECORDS_CACHE_TTL_MS });
  return value;
}

// getForCollectionByColumnCached() — CHỈ dùng cho collection có DEDICATED_TABLES (Bước 7) + cột lọc thật
// (queryDedicatedRecords() lọc where.<column> ngay ở SQL, không tải nguyên bảng về Node như
// getAllForCollectionCached() rồi mới lọc). Gọi hàm này KHÔNG thay cho filter*ForUser() thật ở
// lib/recordViewScope.js — nơi gọi vẫn PHẢI áp lại đúng hàm đó sau khi nhận kết quả (SQL chỉ thu hẹp,
// không phải chốt quyền xem — cùng nguyên tắc xuyên suốt Bước 7/8, xem routes/reports.js/notifications.js).
// Phiếu có khai Người Tham Gia (v33.31), 2000 phiếu mới nhất. Danh sách nằm trong JSON, không có cột riêng nên dò chuỗi;
// dùng CHARINDEX vì dấu [ trong LIKE là ký tự đại diện.
async function queryRecordsWithParticipants(collection) {
  const pool = await getPool();
  const result = await pool.request().query(`SELECT TOP (2000) Payload FROM ${dedicatedTableName(collection)} WHERE CHARINDEX(N'"participants":["', Payload) > 0 ORDER BY CreatedAt DESC, Id DESC`);
  return result.recordset.map(toRecord);
}

// Lịch họp, lịch xe chưa tới giờ (jobs/eventInviteMail.js đọc mỗi phút): lọc ở SQL, không kéo cả lịch đã qua về. startTime là giờ Việt Nam dạng YYYY-MM-DDTHH:mm.
// Không dùng JSON_VALUE vì cần SQL Server 2016 trở lên, dự án chưa chỗ nào đòi mức đó.
async function getUpcomingEvents(collection, now) {
  const pool = await getPool(), req = pool.request();
  req.input('from', sql.NVarChar(16), new Date(now + 7 * 3600000).toISOString().slice(0, 16));
  const result = await req.query(`SELECT Payload FROM ${dedicatedTableName(collection)} WHERE CHARINDEX(N'"startTime":"', Payload) > 0 AND SUBSTRING(Payload, CHARINDEX(N'"startTime":"', Payload) + 13, 16) COLLATE Latin1_General_BIN2 >= @from`);
  return result.recordset.map(toRecord);
}

async function getForCollectionByColumnCached(collection, column, value) {
  const key = `${collection}::${column}::${value}`;
  const hit = collectionByColumnCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const items = column === 'HasParticipants' ? await queryRecordsWithParticipants(collection) : (await queryDedicatedRecords(collection, { where: { [column]: value } })).items;
  collectionByColumnCache.set(key, { value: items, expiresAt: Date.now() + RECORDS_CACHE_TTL_MS });
  return items;
}
function getForCollectionByDeptCached(collection, dept) {
  return getForCollectionByColumnCached(collection, 'Dept', dept);
}
function getForCollectionByUsernameCached(collection, username) {
  return getForCollectionByColumnCached(collection, 'Username', username);
}

// builderFn(existingList) -> bản ghi mới (hoặc throw để huỷ, không tạo gì). Với collection ĐÃ migrate,
// đọc danh sách hiện có TRƯỚC KHI khoá gì (không còn khái niệm khoá cả collection) — khoảng hở giữa đọc
// và ghi được UNIQUE INDEX (Collection, Code) ở tầng CSDL đóng lại cho trường hợp trùng mã do race
// thật (2 request tạo cùng mã cùng lúc), không chỉ dựa vào kiểm tra ở tầng ứng dụng.
// Ghi nhiều bản ghi trong 1 giao dịch: đủ hết hoặc không dòng nào. CHỈ cho bảng không có Code/cột trích xuất.
async function insertRecordsBatch(collection, records) {
  const cfg = DEDICATED_TABLES[collection];
  if (!cfg || cfg.hasCode || Object.keys(cfg.columns || {}).length) throw new Error(`insertRecordsBatch(): không hỗ trợ "${collection}"`);
  const pool = await getPool();
  for (let attempt = 1; ; attempt++) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (let i = 0; i < records.length; i += 500) {
        const req = new sql.Request(tx);
        const values = records.slice(i, i + 500).map((r, j) => {
          req.input(`id${j}`, sql.BigInt, r.id);
          req.input(`p${j}`, sql.NVarChar(sql.MAX), JSON.stringify(r));
          return `(@id${j}, @p${j})`;
        });
        await req.query(`INSERT INTO ${dedicatedTableName(collection)} (Id, Payload) VALUES ${values.join(', ')};`);
      }
      await tx.commit();
      invalidateCollectionCache(collection);
      return records;
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (!isUniqueConstraintViolation(err)) throw err;
      if (attempt === INSERT_RECORD_MAX_ATTEMPTS) throw new HttpError(409, 'Hệ thống đang bận, vui lòng thử lại.');
      const base = Date.now() + records.length * attempt * 2 + Math.floor(Math.random() * 5000);
      records.forEach((r, i) => { r.id = base + i; });
    }
  }
}
// skipExisting: builderFn không dùng danh sách hiện có thì không đọc cả bảng (DsmartWholesalePriceEntries thật: 34.000 dòng,
// 147MB, đọc lại cho MỖI dòng giá làm up giá chậm và quá hạn 15 giây).
async function createForCollection(collection, builderFn, { skipExisting = false } = {}) {
  if (DEDICATED_TABLES[collection]) {
    const existing = skipExisting ? [] : await getAllDedicatedRecords(collection);
    const record = await builderFn(existing);
    return insertDedicatedRecord(collection, record);
  }
  let record;
  // `await` builderFn(arr) — builderFn giờ có thể là async (routes/create.js dùng để chờ
  // assertPayloadFileUrlsOwnedByUser() — lib/uploadedFiles.js, vá lỗ hổng giả mạo quyền sở hữu file,
  // rà soát bảo mật 9/2026). withLockedAppDataValue() đã tự await mutatorFn (lambda này) nên KHÔNG cần
  // đổi gì ở đó — chỉ cần lambda ở đây là async để builderFn's Promise được chờ đúng TRƯỚC khi
  // arr.unshift(record) (trước đây gán thẳng Promise vào record nếu builderFn là async sẽ sai, không ai
  // gặp phải vì builderFn từ trước tới nay luôn đồng bộ).
  await withLockedAppDataValue(collection, async (list) => {
    const arr = Array.isArray(list) ? list : [];
    record = await builderFn(arr);
    arr.unshift(record);
    return arr;
  });
  return record;
}

// Giống createForCollection() nhưng dùng sp_getapplock để khoá NGHIÊM TÚC theo 1 khoá nghiệp vụ (vd
// "phòng họp X") trong SUỐT lúc đọc-kiểm tra-ghi — dành cho trường hợp điều kiện trùng lặp KHÔNG diễn
// đạt được bằng UNIQUE INDEX đơn giản như trùng "Code" (vd trùng khung giờ/phòng họp — kiểm tra
// khoảng thời gian chồng lấn, không phải so bằng đúng 1 giá trị cột). Hầu hết collection khác không
// cần hàm này — UNIQUE INDEX (Collection, Code) ở createForCollection() thường đã đủ chặn race thật.
// @LockOwner='Transaction' -> khoá tự nhả khi commit/rollback, không cần tự gọi sp_releaseapplock.
// where (tuỳ chọn): { <cột trong DEDICATED_TABLES>: giá trị } — chỉ đọc các dòng cần để kiểm tra trùng, dùng cho bảng rất lớn.
async function createForCollectionSerialized(collection, lockKey, builderFn, { where } = {}) {
  const cfg = DEDICATED_TABLES[collection];
  if (!cfg) {
    throw new Error(`createForCollectionSerialized(): collection "${collection}" chưa có DEDICATED_TABLES entry (lib/recordStore.js) — dbo.Records dùng chung đã bị gỡ bỏ từ Bước 7g.`);
  }
  const pool = await getPool();
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): trước đây bất kỳ lỗi unique-constraint nào ở
  // bước INSERT cũng bị quy thẳng thành "Mã ... đã tồn tại" — không phân biệt PK_${cfg.table} (đụng Id,
  // Date.now() không có jitter — 2 request tạo ở 2 lockKey KHÁC NHAU (VD 2 phòng họp khác nhau) hoàn
  // toàn không bị khoá lẫn nhau, vẫn có thể trúng cùng 1 mili-giây khi tải cao) với đụng độ Code thật.
  // Với các collection hasCode:false, thông báo còn vô nghĩa hơn ("Mã "undefined" đã tồn tại") dù dữ
  // liệu chưa hề trùng. Mirror ĐÚNG logic phân biệt + retry của insertDedicatedRecord(): đụng Id thì tự
  // sinh Id mới rồi thử lại (yên lặng, tới INSERT_RECORD_MAX_ATTEMPTS lần), chỉ báo lỗi nghiệp vụ khi
  // đúng là đụng độ cột Code.
  for (let attempt = 1; attempt <= INSERT_RECORD_MAX_ATTEMPTS; attempt++) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    let record;
    try {
      const lockReq = new sql.Request(tx);
      lockReq.input('Resource', sql.NVarChar(255), lockKey);
      lockReq.input('LockMode', sql.VarChar(32), 'Exclusive');
      lockReq.input('LockOwner', sql.VarChar(32), 'Transaction');
      lockReq.input('LockTimeout', sql.Int, 15000);
      const lockResult = await lockReq.execute('sp_getapplock');
      if (lockResult.returnValue < 0) {
        throw new HttpError(409, 'Hệ thống đang bận xử lý một yêu cầu trùng — vui lòng thử lại.');
      }

      // Bảng riêng Bước 7 (VD "meetings", khoá theo phòng họp — xem routes/create.js) — cùng cơ chế khoá
      // nghiêm túc, chỉ khác nơi đọc/ghi (bảng riêng, không còn dbo.Records dùng chung từ Bước 7g).
      const table = dedicatedTableName(collection);
      const readReq = new sql.Request(tx);
      const cols = Object.keys(where || {});
      cols.forEach(c => readReq.input(`w_${c}`, cfg.columns[c].sqlType(), where[c]));
      const readResult = await readReq.query(`SELECT Payload FROM ${table}${cols.length ? ` WHERE ${cols.map(c => `${c} = @w_${c}`).join(' AND ')}` : ''} ORDER BY CreatedAt DESC, Id DESC`);
      const existing = readResult.recordset.map(toRecord);

      record = await builderFn(existing);

      const writeReq = new sql.Request(tx);
      writeReq.input('id', sql.BigInt, record.id);
      writeReq.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(record));
      const colNames = ['Id', 'Payload'];
      const colParams = ['@id', '@payload'];
      if (cfg.hasCode) {
        writeReq.input('code', sql.NVarChar(100), record.code || null);
        colNames.push('Code'); colParams.push('@code');
      }
      for (const { col, param } of bindExtractedColumns(writeReq, cfg, record)) {
        colNames.push(col); colParams.push('@' + param);
      }
      await writeReq.query(`INSERT INTO ${table} (${colNames.join(', ')}) VALUES (${colParams.join(', ')});`);

      await tx.commit();
      invalidateCollectionCache(collection);
      return record;
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (!isUniqueConstraintViolation(err)) throw err;
      const isIdCollision = String(err.message || '').includes(`PK_${cfg.table}`);
      if (isIdCollision && attempt < INSERT_RECORD_MAX_ATTEMPTS) continue;
      if (isIdCollision) throw new HttpError(409, 'Hệ thống đang bận, vui lòng thử tạo lại.');
      throw new HttpError(409, `Mã "${record?.code}" đã tồn tại`);
    }
  }
}

// Khoá NGHIÊM TÚC theo 1 khoá nghiệp vụ bất kỳ (sp_getapplock, cùng cơ chế createForCollectionSerialized
// ở trên) bọc quanh TOÀN BỘ chuỗi đọc-kiểm tra-ghi của fn(), không giới hạn ở 1 lượt TẠO mới — dùng cho
// trường hợp bước DUYỆT (không phải tạo mới) có kiểm tra trùng lặp giữa NHIỀU bản ghi khác nhau (vd
// trùng biển số xe được GÁN ở bước duyệt carRegs, xem routes/workflow.js). withLockedRecordForCollection
// chỉ khoá ĐÚNG 1 dòng đang sửa (UPDLOCK theo Id) — 2 yêu cầu duyệt 2 hồ sơ KHÁC NHAU cùng gán 1 biển số
// trùng khung giờ vẫn đọc được "ảnh chụp" collection của nhau TRƯỚC khi cả hai commit, cả hai đều thấy
// "chưa ai gán trùng" rồi cùng gán trùng — phải khoá theo GIÁ TRỊ BIỂN SỐ (không phải theo Id bản ghi)
// trong suốt lúc fn() chạy để chặn đúng race này.
// lockKeyOrKeys: 1 khoá (chuỗi, hành vi CŨ giữ nguyên) HOẶC 1 MẢNG nhiều khoá (Phase 2 — vd duyệt điều
// chuyển kho đồng phục đụng tới ĐỒNG THỜI 2 siêu thị nguồn+đích, xem approveUniformTransfer() ở
// routes/records.js). Nhiều khoá được sắp XẾP THEO BẢNG CHỮ CÁI (khử trùng lặp) rồi giành applock LẦN
// LƯỢT theo đúng thứ tự đó, TRONG CÙNG 1 giao dịch (chỉ nhả hết khi commit/rollback) — đảm bảo 2 yêu cầu
// đụng CÙNG 2 khoá nhưng theo THỨ TỰ NGƯỢC NHAU (vd điều chuyển A->B và B->A cùng lúc) luôn giành khoá
// theo ĐÚNG 1 THỨ TỰ CỐ ĐỊNH như nhau -> không bao giờ deadlock chờ chéo nhau.
async function withAppLock(lockKeyOrKeys, fn, { timeoutMs = 15000 } = {}) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const keys = Array.isArray(lockKeyOrKeys) ? [...new Set(lockKeyOrKeys)].sort() : [lockKeyOrKeys];
    for (const key of keys) {
      const lockReq = new sql.Request(tx);
      lockReq.input('Resource', sql.NVarChar(255), key);
      lockReq.input('LockMode', sql.VarChar(32), 'Exclusive');
      lockReq.input('LockOwner', sql.VarChar(32), 'Transaction');
      lockReq.input('LockTimeout', sql.Int, timeoutMs);
      const lockResult = await lockReq.execute('sp_getapplock');
      if (lockResult.returnValue < 0) {
        throw new HttpError(409, 'Hệ thống đang bận xử lý một yêu cầu trùng — vui lòng thử lại.');
      }
    }
    const result = await fn();
    await tx.commit();
    return result;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// mutatorFn(item) -> bản ghi đã sửa (hoặc throw HttpError, ví dụ 404/403/409, để huỷ giao dịch).
async function withLockedRecordForCollection(collection, id, mutatorFn, opts) {
  if (DEDICATED_TABLES[collection]) return withLockedDedicatedRecordById(collection, id, mutatorFn, opts);
  if (MIGRATED_COLLECTIONS.has(collection)) return withLockedRecordById(collection, id, mutatorFn);
  let result;
  await withLockedAppDataValue(collection, (list) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = arr.findIndex(it => it.id === id);
    if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    result = mutatorFn(arr[idx]);
    arr[idx] = result;
    return arr;
  });
  return result;
}

// checkFn(item) (tuỳ chọn) -> throw HttpError (vd 403) để huỷ, không xoá gì. actor ({username,name}, tuỳ
// chọn) -> người thực hiện xóa, ghi lại ở Thùng Rác (dbo.TrashBin) để hiển thị "ai xóa/lúc nào" — CHỈ
// áp dụng cho collection đã ở dbo.Records (moveRecordToTrash() thay deleteRecordById() làm bước xóa
// thật); các collection còn ở AppData (users, permGroups, danh mục cấu hình...) KHÔNG nằm trong phạm
// vi Thùng Rác (đã thống nhất phạm vi), vẫn xóa thẳng như cũ.
async function deleteRecordForCollection(collection, id, checkFn, actor) {
  if (DEDICATED_TABLES[collection]) return moveDedicatedRecordToTrash(collection, id, actor, checkFn);
  if (MIGRATED_COLLECTIONS.has(collection)) return moveRecordToTrash(collection, id, actor, checkFn);
  let deletedItem;
  await withLockedAppDataValue(collection, (list) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = arr.findIndex(it => it.id === id);
    if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    if (checkFn) checkFn(arr[idx]);
    deletedItem = arr[idx];
    arr.splice(idx, 1);
    return arr;
  });
  // Nhánh AppData (collection chưa "tốt nghiệp" lên bảng riêng) KHÔNG đi qua Thùng Rác — xoá VĨNH VIỄN
  // ngay (xem chú thích logRecordDelete() ở trên), khác nhánh moveDedicatedRecordToTrash() ở trên.
  logRecordDelete(collection, id, deletedItem, actor, false);
}

// migrateLegacyAppDataCollection(collection, labelVi) — helper DÙNG CHUNG cho mọi lần "tốt nghiệp" 1
// collection AppData sang bảng riêng (BƯỚC 8+, 12/2026) — đọc key AppData cũ, insert từng dòng vào bảng
// DEDICATED_TABLES tương ứng, idempotent (bảng đích ĐÃ có dữ liệu thì bỏ qua ngay), KHÔNG xoá key
// AppData cũ sau khi di trú xong (giữ lại làm bản sao lưu — dữ liệu nghiệp vụ người dùng nhập tay,
// không phải cache có thể đồng bộ lại nếu mất). Gọi 1 LẦN lúc server khởi động (seedDefaults.js). Rút
// ra từ 2 phiên bản gần như y hệt từng viết tay cho stocktakeCounts/shelfRecords (BƯỚC 8 đợt đầu) — các
// collection migrate SAU dùng chung hàm này, tránh lặp lại đúng khối code này thêm lần nữa mỗi collection.
// isLegacyMigrationDone()/markLegacyMigrationDone() — LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo
// "đã xoá hết Kỳ Kiểm Kê mà mỗi lần lên code mới lại xuất hiện lại"): MỌI hàm `migrateLegacy*` trong hệ
// thống (không riêng gì Kiểm Kê — xem toàn bộ danh sách gọi ở seedDefaults.js) trước đây tự coi "bảng đích
// hiện ĐANG RỖNG" (SELECT COUNT(*) = 0) là dấu hiệu CHƯA di trú — nhưng bảng rỗng cũng xảy ra khi người
// dùng đã chủ động XOÁ HẾT dữ liệu thật, trong khi dữ liệu gốc AppData chưa từng bị xoá (giữ "phòng hờ")
// — mỗi lần server khởi động lại (deploy code mới = pm2 restart) hàm di trú chạy lại, thấy bảng rỗng,
// tưởng CHƯA di trú, đọc lại y nguyên dữ liệu CŨ rồi chèn lại — "sống lại" đúng các dòng người dùng vừa
// xoá. 2 hàm dùng chung này (bảng đánh dấu RIÊNG dbo.AppDataMigrations, ghi 1 lần duy nhất khi đã xử lý
// xong, KHÔNG phụ thuộc số dòng hiện tại của bảng đích) là nguồn sự thật DUY NHẤT cho "đã di trú xong
// chưa" — mọi hàm `migrateLegacy*` (lib/recordStore.js, lib/stocktakeConfirmationsStore.js,
// lib/stocktakeCountsStore.js, lib/shelfRecordsStore.js, lib/inventorySnapshotStore.js, lib/taskStore.js,
// lib/systemLogStore.js) đều PHẢI gọi 2 hàm này bọc quanh logic di trú hiện có của mình — không bao giờ
// chạy lại sau lần đầu tiên, bất kể sau đó người dùng xoá bao nhiêu dòng.
async function isLegacyMigrationDone(collection) {
  const pool = await getPool();
  const result = await pool.request().input('collection', sql.NVarChar(200), collection)
    .query('SELECT 1 FROM dbo.AppDataMigrations WHERE CollectionName = @collection;');
  return result.recordset.length > 0;
}
async function markLegacyMigrationDone(collection) {
  const pool = await getPool();
  await pool.request().input('collection', sql.NVarChar(200), collection)
    .query('INSERT INTO dbo.AppDataMigrations (CollectionName) VALUES (@collection);');
}

async function migrateLegacyAppDataCollection(collection, labelVi) {
  const cfg = DEDICATED_TABLES[collection];
  const table = dedicatedTableName(collection);
  const pool = await getPool();

  if (await isLegacyMigrationDone(collection)) return; // đã đánh dấu xử lý xong trước đây -> KHÔNG BAO GIỜ chạy lại

  const countResult = await pool.request().query(`SELECT COUNT(*) AS c FROM ${table}`);
  if (countResult.recordset[0].c === 0) {
    let legacy;
    try {
      legacy = await getAppDataValue(collection);
    } catch (err) {
      legacy = null; // Key chưa từng được seedDefaults() tạo -> không có gì để di trú.
    }
    if (Array.isArray(legacy) && legacy.length) {
      let migrated = 0, failed = 0;
      for (const record of legacy) {
        try {
          const req = pool.request();
          req.input('id', sql.BigInt, record.id);
          req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(record));
          const colNames = ['Id', 'Payload'];
          const colParams = ['@id', '@payload'];
          for (const { col, param } of bindExtractedColumns(req, cfg, record)) {
            colNames.push(col); colParams.push('@' + param);
          }
          await req.query(`INSERT INTO ${table} (${colNames.join(', ')}) VALUES (${colParams.join(', ')});`);
          migrated++;
        } catch (err) {
          failed++;
          console.error(`   ⛔ Lỗi di trú ${collection} Id=${record.id}: ${err.message}`);
        }
      }
      console.log(`   ↳ Đã di chuyển ${migrated}/${legacy.length} dòng ${labelVi || collection} sang bảng ${table} riêng${failed ? ` — ⚠️ ${failed} dòng LỖI, xem log ở trên` : ''}. Dữ liệu gốc trong AppData VẪN GIỮ NGUYÊN (không xoá) để phòng hờ.`);
    }
  }

  // Đánh dấu ĐÃ XỬ LÝ xong (dù di trú thật, bỏ qua vì bảng đích đã có dữ liệu sẵn, hay không có gì để di
  // trú) — ghi 1 lần duy nhất, từ nay về sau hàm này luôn bỏ qua ngay từ bước kiểm tra ở trên.
  await markLegacyMigrationDone(collection);
}

module.exports = {
  MIGRATED_COLLECTIONS,
  CODE_SEQ_SUFFIX_RE, computeNextSeqForPrefix, isUniqueConstraintViolation,
  getAllRecords, insertRecord, insertRecordsBatch, withLockedRecordById, deleteRecordById, replaceRecordsInCollection,
  getAllForCollection, getAllForCollectionCached, getUpcomingEvents, getForCollectionByColumnCached, getForCollectionByDeptCached, getForCollectionByUsernameCached, invalidateCollectionCache, createForCollection, createForCollectionSerialized, withAppLock, withLockedRecordForCollection, deleteRecordForCollection,
  renameFieldValueInCollection,
  moveRecordToTrash, getTrashItems, getTrashItemCollection, getAllTrashItemsCached, restoreTrashItem, restoreTrashItemWithFamily, familyRootId, permanentlyDeleteTrashItem,
  collectRecordFileUrls, unlinkUnreferencedUploads, sweepOrphanedUploads,
  DEDICATED_TABLES, dedicatedTableName, bindExtractedColumns, getAllDedicatedRecords, queryDedicatedRecords,
  withLockedDedicatedRecordsByIds,
  migrateLegacyAppDataCollection, isLegacyMigrationDone, markLegacyMigrationDone
};
