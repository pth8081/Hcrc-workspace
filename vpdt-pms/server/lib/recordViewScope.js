// lib/recordViewScope.js — Lọc lại phía SERVER quyền XEM cho các collection mà trước đây CHỈ được lọc
// ở trình duyệt (client tải nguyên mảng qua GET /api/data rồi mới tự ẩn theo quyền, xem renderDocs()/
// renderSubmissionReqs() trong public/index.html) — bất kỳ ai gọi thẳng GET /api/data (devtools/HTTP
// client) đều đọc được nguyên văn hồ sơ ngoài phạm vi phòng ban/quyền xem của mình. Hàm ở đây PHẢI
// khớp Y HỆT logic canView tương ứng ở client — nếu 2 bên đổi khác nhau, người dùng sẽ thấy giao diện
// ẩn nhưng API vẫn lộ (hoặc ngược lại, giao diện hiện nhưng API lại chặn nhầm).
//
// Phủ đủ mọi collection có "xView" scope theo phòng ban: docs, submissions, contracts, carRegs,
// officeReqs, meetings, meetingMinutes (internalPosts/reportPeriods/reportEntries dùng khuôn quyền
// khác, xem các hàm riêng bên dưới).
const { MODULE_CONFIGS, resolveContractApprovalWorkflow, resolveContractManageWorkflow } = require('./workflowEngine');
const { canApproveInternalPost, canManageTraining, canManageTrainingClass, canManageRecruitment, canEvaluateOnboardingStage3, workItemAssignees, isWorkItemAssignee } = require('./recordActions');
const { HttpError } = require('./httpErrors');
const { isParticipant } = require('./eventInvite');
const { canManageChecklistTemplates, canViewChecklistReports, canViewChecklistReportForTemplate, canExecuteChecklistGeneral, canExecuteChecklistAtvstp } = require('./checklist');
const { canManageVendors, canManageTerms, canActivateTerm, canViewReport: canViewRebateReport } = require('./vendorRebate');

// Khớp canManageVpp() ở public/index.html.
function canManageVpp(user) {
  return !!(user?.perms?.admin || user?.perms?.vppManage);
}

// isManagerOf(): "managerUsername" có phải là quản lý (TRỰC TIẾP hoặc GIÁN TIẾP, đi ngược cây Cơ Cấu
// Tổ Chức — xem public/index.html readUserFormState()/user.managerUsername) của "targetUsername" hay
// không — dùng làm điều kiện XEM (không phải thao tác) cho trưởng phòng ở cả Task lẫn Vận Hành. Giới
// hạn 50 bước đi ngược để phòng vệ nếu lỡ có vòng lặp lọt qua validate lúc lưu user (xem routes/data.js
// prepareUsersForSave()).
function isManagerOf(managerUsername, targetUsername, allUsers) {
  if (!managerUsername || !targetUsername) return false;
  let cur = (allUsers || []).find(u => u.username === targetUsername);
  for (let i = 0; i < 50 && cur?.managerUsername; i++) {
    if (cur.managerUsername === managerUsername) return true;
    cur = (allUsers || []).find(u => u.username === cur.managerUsername);
  }
  return false;
}

// computeSubordinateUsernames(): TOÀN BỘ cấp dưới TRỰC TIẾP + GIÁN TIẾP của `username` (đi XUÔI cây Cơ
// Cấu Tổ Chức, ngược hướng isManagerOf() ở trên vốn đi NGƯỢC từ 1 người cụ thể lên tra "ai đó có phải
// quản lý của tôi không") — dùng cho Bước 8 (GET /api/data, routes/data.js loadAttendanceRecordsScoped())
// để tính trước 1 LẦN DUY NHẤT tập username cần tải AttendanceRecords, thay vì gọi isManagerOf() lặp lại
// cho TỪNG bản ghi chấm công (mỗi lần isManagerOf() tự đi ngược tối đa 50 bước — với hàng nghìn bản ghi
// công ty lớn sẽ nhân lên rất tốn). Dựng map con->cha 1 lần rồi BFS xuôi từ `username` — O(số nhân viên),
// không phụ thuộc số bản ghi chấm công (collection tăng trưởng theo thời gian, số nhân viên thì không).
// assertNoManagerCycle() (routes/data.js prepareUsersForSave()) đã chặn vòng lặp lúc GHI users nên BFS ở
// đây không cần tự giới hạn bước — vẫn giữ 1 `visited` Set để không lặp vô hạn nếu lỡ có dữ liệu cũ kẹt
// vòng lặp trước khi validate được thêm.
function computeSubordinateUsernames(username, allUsers) {
  const result = new Set();
  if (!username) return result;
  const childrenByManager = new Map();
  for (const u of allUsers || []) {
    if (!u.managerUsername) continue;
    if (!childrenByManager.has(u.managerUsername)) childrenByManager.set(u.managerUsername, []);
    childrenByManager.get(u.managerUsername).push(u.username);
  }
  const queue = [username];
  while (queue.length) {
    const cur = queue.shift();
    for (const child of childrenByManager.get(cur) || []) {
      if (result.has(child)) continue;
      result.add(child);
      queue.push(child);
    }
  }
  return result;
}

// Cơ Cấu Tổ Chức: user.managerUsername (field phẳng, lưu như "Chức danh"/jobTitle — không có bảng/
// collection riêng) — CHƯA từng có khái niệm quản lý/cấp trên trong hệ thống trước đây nên KHÔNG có gì
// chặn vòng lặp sẵn; phải tự viết validate ở ĐÂY, dùng chung cho MỌI đường ghi "users" (đường ghi toàn
// mảng POST /api/data/users ở routes/data.js LẪN route hẹp chỉ đổi managerUsername ở
// routes/adminExport.js — trước đây hàm này định nghĩa cục bộ trong routes/data.js nên route hẹp không
// tái dùng được). Không tin riêng validate phía client (picker Cơ Cấu Tổ Chức tự ẩn cấp dưới, nhưng vẫn
// có thể lách qua gọi thẳng API). Giới hạn 50 bước đi ngược chỉ để phòng vệ vòng lặp cực dài, không phải
// giới hạn nghiệp vụ.
function assertNoManagerCycle(users) {
  const byUsername = new Map(users.map(u => [u.username, u]));
  for (const u of users) {
    if (!u.managerUsername) continue;
    if (u.managerUsername === u.username) {
      throw new HttpError(400, `"${u.name || u.username}" không thể chọn chính mình làm quản lý trực tiếp`);
    }
    if (!byUsername.has(u.managerUsername)) {
      throw new HttpError(400, `Quản lý trực tiếp của "${u.name || u.username}" không tồn tại trong danh sách người dùng`);
    }
    let cur = byUsername.get(u.managerUsername);
    let steps = 0;
    while (cur && steps < 50) {
      if (cur.username === u.username) {
        throw new HttpError(400, `Cơ cấu tổ chức tạo vòng lặp quản lý liên quan tới "${u.name || u.username}" — vui lòng kiểm tra lại`);
      }
      cur = cur.managerUsername ? byUsername.get(cur.managerUsername) : null;
      steps++;
    }
  }
}

// 16 module dùng chung 1 KHUNG cấu hình "4 trạng thái" (10/2026, theo yêu cầu người dùng "cần 4 trạng
// thái mới đủ để chọn tắt mở xem được hoặc không"): nguồn khai báo DUY NHẤT cho deptViewScopeConfig (xem
// chú thích đầy đủ ở defaults.js), màn admin "🔒 Phạm Vi Xem Theo Phòng Ban"
// (module-admin-deptviewscope.js) tự render đúng theo danh sách này. Mỗi module cấu hình ĐỘC LẬP qua 1
// object { mode, extraViewers, managerCanView } (xem moduleViewConfig() ngay dưới):
//   1. mode: 'CREATOR_ONLY' (chỉ người tạo xem) HOẶC 'DEPT' (cùng phòng ban tự động xem) — 2 lựa chọn
//      LOẠI TRỪ NHAU của "lớp nền".
//   2. extraViewers: string[] username — "Chọn người xem", danh sách DÙNG CHUNG TOÀN CÔNG TY (không
//      theo phòng ban), CỘNG THÊM vào lớp nền ở trên (không loại trừ nhau) — ai trong danh sách này xem
//      được MỌI bản ghi của module đó, bất kể phòng ban/mode.
//   3. managerCanView: boolean — "Người quản lý toàn quyền xem", tái dùng ĐÚNG isManagerOf() (quản lý
//      TRỰC TIẾP + GIÁN TIẾP theo Cơ Cấu Tổ Chức) của NGƯỜI TẠO hồ sơ — để khi mode=CREATOR_ONLY (nhân
//      viên tự tạo không thấy lẫn nhau), trưởng phòng vẫn xem được hồ sơ cấp dưới.
// `defaultMode` (tham số thứ 3 của moduleViewConfig()/deptAutoViewOn()) quyết định hành vi khi admin
// CHƯA từng cấu hình module đó (key vắng mặt trong deptViewScopeConfig) — PHẢI khớp ĐÚNG hành vi gốc của
// từng module để triển khai tính năng này không âm thầm đổi quyền xem cho bất kỳ hệ thống đang chạy nào:
//   - 11 module gốc (budget..report): defaultMode ngầm định 'DEPT' (giữ đúng hành vi "cùng phòng tự động
//     xem" đã có từ trước khi có màn cấu hình này).
//   - task/itTicket/itPriceApproval/doc/vpp (5 module mới, 10/2026): defaultMode 'CREATOR_ONLY' — các
//     module này TRƯỚC ĐÂY không có khái niệm "cùng phòng tự động xem" (Công Việc/IT ticket xét theo
//     người liên quan; Phê Duyệt Giá/VPP/Tài Liệu chỉ người tạo+approver đúng bước — Tài Liệu đã bỏ hẳn
//     4 quyền phẳng viewDraftAll/viewDraftDepts/viewApprovedAll/viewApprovedDepts cũ ở v24.75, làm gọn về
//     đúng mô hình này) — bật mode 'DEPT' là tính năng MỚI, phải admin TỰ chọn mới có, không mặc định bật.
//   - checklist (module mới): defaultMode 'DEPT' — ĐÃ có sẵn nhánh "cùng siêu thị (phòng ban) tự động
//     xem" cho bài nộp không phải nháp (xem canViewChecklistSubmission()) từ trước khi có màn cấu hình
//     này, giữ nguyên đúng hành vi cũ.
const DEPT_VIEW_SCOPE_MODULES = [
  { key: 'budget', label: 'Ngân Sách', defaultMode: 'DEPT' },
  { key: 'payment', label: 'Thanh Toán', defaultMode: 'DEPT' },
  { key: 'office', label: 'Mua Sắm / Sửa Chữa Văn Phòng', defaultMode: 'DEPT' },
  { key: 'car', label: 'Đăng Ký Xe', defaultMode: 'DEPT' },
  { key: 'contract', label: 'Hợp Đồng', defaultMode: 'DEPT' },
  { key: 'submission', label: 'Tờ Trình', defaultMode: 'DEPT' },
  { key: 'meeting', label: 'Đặt Phòng Họp', defaultMode: 'DEPT' },
  { key: 'operationOrder', label: 'Vận Hành — Đặt Hàng ST/HO', defaultMode: 'DEPT' },
  { key: 'operationStoreOpening', label: 'Vận Hành — Mở Mới Siêu Thị', defaultMode: 'DEPT' },
  { key: 'operationRepair', label: 'Vận Hành — Sửa Chữa Siêu Thị', defaultMode: 'DEPT' },
  { key: 'report', label: 'Báo Cáo Định Kỳ', defaultMode: 'DEPT' },
  { key: 'task', label: 'Công Việc', defaultMode: 'CREATOR_ONLY' },
  { key: 'itTicket', label: 'Hỗ Trợ IT (Phiếu)', defaultMode: 'CREATOR_ONLY' },
  { key: 'itPriceApproval', label: 'Phê Duyệt Giá (Bán Lẻ/Bán Buôn)', defaultMode: 'CREATOR_ONLY' },
  { key: 'doc', label: 'Tài Liệu', defaultMode: 'CREATOR_ONLY' },
  { key: 'checklist', label: 'Checklist Đánh Giá Siêu Thị', defaultMode: 'DEPT' },
  { key: 'vpp', label: 'Văn Phòng Phẩm', defaultMode: 'CREATOR_ONLY' }
];

// moduleViewConfig(): chuẩn hoá deptViewScopeConfig[moduleKey] về đúng 1 object 3 trường, tương thích
// NGƯỢC với 2 dạng CŨ: (1) key vắng mặt -> `defaultMode` (xem chú thích DEPT_VIEW_SCOPE_MODULES ở trên),
// (2) boolean thuần (v24.73, trước khi có 4 trạng thái) -> false tương đương CREATOR_ONLY, true/khác
// tương đương DEPT, extraViewers/managerCanView rỗng. Dữ liệu cũ KHÔNG cần migrate thủ công — đọc tới
// đâu chuẩn hoá tới đó.
function moduleViewConfig(appData, moduleKey, defaultMode) {
  if (!moduleKey) return { mode: 'DEPT', extraViewers: [], managerCanView: false };
  const raw = appData?.deptViewScopeConfig?.[moduleKey];
  if (raw == null) return { mode: defaultMode || 'DEPT', extraViewers: [], managerCanView: false };
  if (typeof raw === 'boolean') return { mode: raw === false ? 'CREATOR_ONLY' : 'DEPT', extraViewers: [], managerCanView: false };
  return {
    mode: raw.mode === 'CREATOR_ONLY' ? 'CREATOR_ONLY' : 'DEPT',
    extraViewers: Array.isArray(raw.extraViewers) ? raw.extraViewers : [],
    managerCanView: !!raw.managerCanView
  };
}

// deptAutoViewOn(): true <=> mode hiệu lực là 'DEPT' (cùng phòng ban tự động xem) — giữ nguyên TÊN HÀM +
// 2 tham số đầu (mọi lời gọi cũ không truyền `defaultMode` vẫn đúng hành vi cũ, coi như 'DEPT') để không
// phải sửa lại hàng chục điểm gọi đã có từ v24.73. `moduleKey` rỗng (canDownloadRecordFile() KHÔNG
// truyền — xem chú thích ở đó) cũng coi như BẬT, cố ý KHÔNG đụng tới cơ chế tải file (phạm vi khác, chưa
// đưa vào đợt này).
function deptAutoViewOn(appData, moduleKey, defaultMode) {
  if (!moduleKey) return true;
  return moduleViewConfig(appData, moduleKey, defaultMode).mode !== 'CREATOR_ONLY';
}

// extraViewScopeAllows(): 2 lớp CỘNG THÊM của mô hình 4 trạng thái — "3. Chọn người xem" (whitelist DÙNG
// CHUNG TOÀN CÔNG TY, xác nhận qua AskUserQuestion 10/2026: 1 danh sách DUY NHẤT mỗi module, ai trong đó
// xem được MỌI bản ghi bất kể phòng ban) và "4. Người quản lý toàn quyền xem" (tái dùng ĐÚNG isManagerOf()
// — quản lý trực tiếp+gián tiếp theo Cơ Cấu Tổ Chức CỦA NGƯỜI TẠO hồ sơ). Cả 2 lớp này KHÔNG phụ thuộc
// mode 1/2 — vẫn có hiệu lực dù mode đang CREATOR_ONLY hay DEPT. `creatorUsername` là field "chính chủ"
// thật của TỪNG module (creator/uploader/createdBy/assignedBy — xem creatorField tương ứng ở
// lib/createValidation.js, hoặc assignedBy cho Công Việc theo xác nhận người dùng "người tạo = người
// giao việc").
function extraViewScopeAllows(user, appData, moduleKey, creatorUsername) {
  if (!user?.username || !moduleKey) return false;
  const cfg = moduleViewConfig(appData, moduleKey);
  if (cfg.extraViewers.includes(user.username)) return true;
  return !!(cfg.managerCanView && creatorUsername && isManagerOf(user.username, creatorUsername, appData?.users));
}

// scopeAllows(): thêm tham số CUỐI `creatorUsername` (TUỲ CHỌN — lời gọi cũ không truyền chỉ mất đúng 2
// lớp cộng thêm ở extraViewScopeAllows(), không ảnh hưởng gì khác) để nhánh "cùng phòng là thấy" tôn
// trọng deptViewScopeConfig ĐẦY ĐỦ cả 4 trạng thái. canDownloadRecordFile() CỐ Ý không truyền 2 tham số
// moduleKey/appData (xem chú thích ở đó) — tải file giữ nguyên hành vi cũ, chưa thuộc phạm vi đợt cấu
// hình này.
function scopeAllows(user, scope, dept, moduleKey, appData, creatorUsername) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (scope?.all) return true;
  if (dept && user.dept === dept && deptAutoViewOn(appData, moduleKey)) return true;
  if (dept && Array.isArray(scope?.depts) && scope.depts.includes(dept)) return true;
  return extraViewScopeAllows(user, appData, moduleKey, creatorUsername);
}

// LÀM GỌN (v24.75, theo yêu cầu người dùng "bỏ hết các phân quyền lằng nhằng... chỉ giữ lại đúng quyền
// Tải tài liệu"): bỏ HẲN 4 quyền phẳng cũ viewDraftAll/viewDraftDepts/viewApprovedAll/viewApprovedDepts
// (Ma Trận Phân Quyền — per-user/nhóm) VÀ bỏ nhánh isManagerOf(uploader) UNCONDITIONAL — Tài Liệu giờ chỉ
// còn đúng 4 lớp, khớp đúng mô hình 16 module kia (deptViewScopeConfig 4 trạng thái, "Phạm Vi Xem Theo
// Phòng Ban"): (1) admin, (2) chính người TẢI LÊN (uploader), (3) đang là người duyệt của quy trình hồ
// sơ này (BẤT KỲ bước nào, PEOPLE lẫn POSITION mode qua resolveWfConfig() — LUÔN thấy để duyệt, không
// phụ thuộc cấu hình nào khác), (4) deptViewScopeConfig['doc'] (mode DEPT/CREATOR_ONLY + extraViewers +
// managerCanView — managerCanView THAY THẾ hẳn nhánh isManagerOf() cũ, giờ là TUỲ CHỌN admin bật/tắt
// thay vì cố định). Quyền "Tải tài liệu" (docDownload, Ma Trận Phân Quyền) giữ NGUYÊN KHÔNG ĐỔI — đó là
// quyền TÁCH RIÊNG cho endpoint tải file (canDownloadRecordFile()), không liên quan gì tới hàm này (hàm
// này quyết định hồ sơ có XUẤT HIỆN trong danh sách/GET /api/data hay không).
function canViewDoc(user, doc, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  // "Phát Hành" (10/2026, "6-module"): tài liệu published=true hiện công khai cho MỌI người có
  // docViewPublished, hoàn toàn ĐỘC LẬP với 4 lớp bên dưới (uploader/approver/dept/extraViewer) — không
  // thay thế, chỉ THÊM 1 lối xem phụ. Riêng từng bản ghi version (doc.published), không lan sang
  // version khác của cùng họ tài liệu.
  // v33.25: phát hành có giới hạn thì chỉ người trong phạm vi (lib/docPublish.js).
  if (require('./docPublish').canSeePublished(user, doc)) return true;
  if (doc.uploader === user.username) return true;
  if (isApproverForApproversMap(MODULE_CONFIGS.docs.resolveWfConfig(doc, appData).approvers, user.username)) return true;
  if (doc.dept && doc.dept === user.dept && deptAutoViewOn(appData, 'doc', 'CREATOR_ONLY')) return true;
  return extraViewScopeAllows(user, appData, 'doc', doc.uploader);
}

function isApproverForApproversMap(approversMap, username) {
  if (!approversMap) return false;
  return Object.values(approversMap).some(list =>
    Array.isArray(list) ? list.includes(username) : list === username);
}

// Khớp khối lọc trong renderSubmissionReqs() (public/index.html): scopeAllows(dept, deptViewScopeConfig)
// HOẶC chính người tạo HOẶC đang là approver ở đúng quy trình hiệu lực của hồ sơ đó (dù ngoài phạm vi
// Xem) HOẶC đang được mời "Xin ý kiến" (opinionRequestees — lớp KHÔNG chặn duyệt, blocking:false, nên
// KHÔNG nằm trong effectiveApprovers/approvers ở trên) — trước đây thiếu nhánh này khiến người được
// admin chỉ định xin ý kiến nhưng ngoài phạm vi Xem/không phải approver không thấy được tờ trình ở bất
// kỳ đâu (kể cả gọi thẳng GET /api/data), không có cách nào mở modal nhập ý kiến dù được chính admin
// chỉ định.
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, cùng lớp lỗi với canViewDoc() ở trên): nhánh "đang là
// người duyệt" trước đây tự tra `submissionDeptWorkflows`/`submissionTypeDeptWorkflows` (field TĨNH,
// qua hàm resolveSubmissionApproversServer() đã gỡ) chỉ cho hồ sơ CHƯA có snapshot `effectiveApprovers`
// (hồ sơ mới luôn có snapshot nên trước đây vô tình "an toàn" — chỉ hồ sơ CŨ trước khi có cơ chế snapshot
// mới bị ảnh hưởng) — đổi sang gọi MODULE_CONFIGS.submissions.resolveWfConfig() = resolveSubmissionWorkflow()
// (đã tự ưu tiên đọc snapshot NẾU CÓ, chỉ mới tra cứu động qua resolveStepApproverUsernames() — có xử lý
// đúng POSITION mode — khi CHƯA có snapshot), khớp đúng khuôn 5 module chị em, đồng thời đổi sang ĐỒNG BỘ.
//
// LÀM GỌN (11/2026, "Việc D" theo yêu cầu người dùng "bỏ hết phân quyền Xem lằng nhằng"): bỏ hẳn quyền
// phẳng cũ `submissionView` — nhánh `scopeAllows()` dưới đây giờ truyền `null` (không còn `{all,depts}`
// nào để đọc), chỉ còn 2 nhánh thật của nó còn hiệu lực: "cùng phòng ban tự động xem" (deptAutoViewOn,
// mode mặc định DEPT) + deptViewScopeConfig['submission'] (extraViewers/managerCanView, qua
// extraViewScopeAllows() — xem moduleViewConfig()/loadSubmissionsScoped() ở routes/data.js đã vá kèm).
// Chuyển Tiếp Xin Ý Kiến (forwardThreads[], routes/workflow.js POST /forward|/forward-reply) — người
// chuyển tiếp (forwardedBy) hoặc người được chuyển tiếp (forwardedTo) ở BẤT KỲ cạnh nào trong hồ sơ
// được xem hồ sơ đó, để tải được dữ liệu phục vụ tab "📨 Được Nhờ Cho Ý Kiến" + nhánh dọc trên phiếu
// chi tiết. Chỉ cấp quyền XEM HỒ SƠ (để forwardThreads[] tải về được) — việc chỉ hiện ĐÚNG cạnh của
// mình (không xem chéo cấp khác) là trách nhiệm của client khi render nhánh, dựa thẳng vào 2 field
// forwardedBy/forwardedTo của từng cạnh (dữ liệu đã có sẵn trong item, không cần thêm cờ nào khác).
function isForwardThreadParticipant(user, item) {
  if (!user || !Array.isArray(item?.forwardThreads)) return false;
  return item.forwardThreads.some(n => n.forwardedBy === user.username || n.forwardedTo === user.username);
}

// Tách riêng phần "quyền xem KHÔNG qua forward" để sanitizeForwardThreadsForUser() (bên dưới) biết
// khi nào CHỈ được xem nhờ đang là participant của 1 cạnh forward (cần ẩn bớt các cạnh khác) — xem
// chú thích đầy đủ tại sanitizeForwardThreadsForUser().
function canViewSubmissionWithoutForward(user, sub, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (sub.creator === user.username) return true;
  if (scopeAllows(user, null, sub.dept, 'submission', appData, sub.creator)) return true;
  if ((sub.opinionRequestees || []).includes(user.username)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.submissions.resolveWfConfig(sub, appData).approvers, user.username);
}
function canViewSubmission(user, sub, appData) {
  return canViewSubmissionWithoutForward(user, sub, appData) || isForwardThreadParticipant(user, sub);
}

function filterDocsForUser(docs, user, appData) {
  const { forClient } = require('./docPublish');
  return (docs || []).filter(d => canViewDoc(user, d, appData)).map(d => forClient(user, d));
}

function filterSubmissionsForUser(submissions, user, appData) {
  return (submissions || [])
    .filter(s => canViewSubmission(user, s, appData))
    .map(s => sanitizeForwardThreadsForUser(s, user, canViewSubmissionWithoutForward(user, s, appData)));
}

// Khớp khối lọc trong render bài Truyền Thông Nội Bộ (public/index.html, ~dòng 19311-19317) — bài
// DRAFT/PENDING/REJECTED/NEED_INFO/HIDDEN chỉ hiện cho chính tác giả hoặc người có quyền duyệt. Riêng
// APPROVED còn thêm 1 điều kiện: nếu có publishAt (lịch đăng, chỉ NEWS) và CHƯA tới giờ, bài vẫn ở
// trạng thái hiển thị "Chờ đăng" — tính LIVE theo Date.now() (không cron, giống pinExpiresAt) — cũng chỉ
// tác giả/người duyệt xem được cho tới khi tới giờ.
function canViewInternalPost(user, post) {
  if (!user) return false;
  // internalNewsManage (quyền MỚI, 11/2026) — cho xem bài NEWS của người khác dù CHƯA APPROVED (DRAFT/
  // NEED_INFO...), cần thiết để quyền "sửa bài NEWS của người khác" (editInternalPost(),
  // lib/recordActions.js) thực sự dùng được — CHỈ áp dụng type NEWS, không mở rộng cho SHARE/TRAINING.
  const isAuthorOrApprover = post.author === user.username || !!(user.perms?.admin || user.perms?.internalPostApprove ||
    (post.type === 'NEWS' && user.perms?.internalNewsManage));
  if (post.status !== 'APPROVED') return isAuthorOrApprover;
  if (post.publishAt && new Date(post.publishAt).getTime() > Date.now()) return isAuthorOrApprover;
  return true;
}

// Ẩn dữ liệu cờ cảnh báo bình luận nhạy cảm (flagged/flagCategories/flagTerms — xem
// addInternalPostComment() ở lib/recordActions.js) khỏi người dùng KHÔNG có quyền kiểm duyệt — trước
// đây stripPasswords()/sanitizeEmailConfig() (routes/data.js) đã theo đúng nguyên tắc "ẩn ở SERVER,
// không chỉ ẩn ở giao diện" cho dữ liệu nhạy cảm; nhãn cảnh báo + lý do vi phạm cũng cần ẩn tương tự —
// nếu chỉ ẩn ở client, ai gọi thẳng GET /api/data vẫn đọc được lý do bị đánh dấu của bất kỳ bình luận
// nào (kể cả bình luận không phải của mình). Bình luận pendingModeration (Chờ Kiểm Duyệt) còn bị LOẠI
// HẲN khỏi mảng trả về cho người không có quyền duyệt — không chỉ ẩn cờ như trước, vì bản thân nội dung
// bình luận vi phạm cũng không được công khai cho tới khi người kiểm duyệt xử lý.
function sanitizeInternalPostCommentsForUser(post, user) {
  if (!Array.isArray(post.comments) || !post.comments.length) return post;
  if (canApproveInternalPost(user)) return post;
  return {
    ...post,
    comments: post.comments
      .filter(c => !c.pendingModeration || c.username === user.username)
      .map(({ flagged, flagCategories, flagTerms, flagDismissedBy, flagDismissedAt, ...rest }) => rest)
  };
}

function filterInternalPostsForUser(posts, user) {
  return (posts || [])
    .filter(p => canViewInternalPost(user, p))
    .map(p => sanitizeInternalPostCommentsForUser(p, user));
}

// Báo Cáo Định Kỳ: nội dung slide đã tổng hợp (compilation.slides) chỉ nên lộ cho reportManage/
// reportAggregate/admin CHỪNG NÀO CHƯA "phát hành" (PUBLISHED) — khớp comment tại public/index.html
// dòng ~17527 ("ĐÃ PHÁT HÀNH thì ai còn quyền vào module đều xem được"). Không xoá cả period (còn cần
// hiện cho nhân viên nộp báo cáo), chỉ ẩn phần compilation khi chưa đủ quyền.
function canSeeReportCompilation(user, period) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.reportManage || user.perms?.reportAggregate) return true;
  return period?.compilation?.status === 'PUBLISHED';
}

// pdfCompilation (ghép file PDF THẬT) — MÔ PHỎNG ĐÚNG canSeeReportCompilation() ở trên (khác hẳn
// taskCompilation bên dưới): 1 bản tổng hợp PDF đã phát hành là báo cáo CHÍNH THỨC công khai toàn công
// ty, cùng bản chất với compilation.slides đã phát hành — không phải bản xem nội bộ để đối chiếu.
function canSeeReportPdfCompilation(user, period) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.reportManage || user.perms?.reportAggregate) return true;
  return period?.pdfCompilation?.status === 'PUBLISHED';
}

// taskCompilation ("Đối Chiếu Theo Công Việc") KHÔNG có khái niệm "phát hành" như compilation ở trên —
// đây là bản xem nội bộ để đối chiếu (lộ chi tiết trạng thái công việc của cả phòng ban), nên luôn ẩn
// khỏi người không có quyền quản lý/tổng hợp, không có ngoại lệ nào để hiện ra (khác compilation, vốn
// hiện công khai sau khi phát hành).
function sanitizeReportPeriodsForUser(periods, user) {
  const canManage = !!(user?.perms?.admin || user?.perms?.reportManage || user?.perms?.reportAggregate);
  return (periods || []).map(p => {
    const compilation = canSeeReportCompilation(user, p) ? p.compilation : null;
    const pdfCompilation = canSeeReportPdfCompilation(user, p) ? p.pdfCompilation : null;
    const taskCompilation = canManage ? p.taskCompilation : null;
    if (compilation === p.compilation && pdfCompilation === p.pdfCompilation && taskCompilation === p.taskCompilation) return p;
    return { ...p, compilation, pdfCompilation, taskCompilation };
  });
}

// Bài test đào tạo (trainingTests): correctOptionIds của từng câu hỏi là ĐÁP ÁN ĐÚNG — trước đây GET
// /api/data trả nguyên mảng câu hỏi kèm đáp án đúng cho MỌI người đã đăng nhập (chỉ ẩn ở giao diện làm
// bài, xem index.html), bất kỳ ai mở devtools/gọi thẳng API đều đọc được đáp án đúng của bài test mình
// sắp làm — hỏng hoàn toàn tính xác thực của việc chấm điểm tự động (lib/recordActions.js
// gradeTrainingTestSubmission()). Chỉ người quản lý đào tạo (canManageTraining — tạo/sửa bài test) mới
// cần thấy đáp án đúng; học viên chỉ cần text câu hỏi/đáp án để làm bài.
function sanitizeTrainingTestsForUser(tests, user) {
  // 11/2026: canManageTraining() đã bỏ bypass admin cho QUYẾT ĐỊNH/chấm điểm/phê duyệt — nhưng ĐÂY là
  // quyền XEM chung (admin/trainingManage xem hết như ghi chú trên), giữ riêng `user?.perms?.admin`
  // (cùng lý do đã áp dụng cho các hàm view-scope Đào Tạo khác trong file này).
  if (user?.perms?.admin || canManageTraining(user)) return tests;
  return (tests || []).map(t => ({
    ...t,
    questions: (t.questions || []).map(({ correctOptionIds, ...rest }) => rest)
  }));
}

// Bài làm đã nộp (trainingTestSubmissions): mỗi bản ghi chứa CÂU TRẢ LỜI THẬT + điểm số/đạt-không đạt
// của TỪNG học viên cho TỪNG bài test — trước đây GET /api/data trả nguyên mảng này cho MỌI người đã
// đăng nhập (khác sanitizeTrainingTestsForUser() ở trên chỉ ẩn đáp án ĐÚNG của đề — ở đây là lộ chính
// bài làm/kết quả của người khác), để lộ toàn bộ đáp án đã chọn + điểm/đạt-rớt của mọi đồng nghiệp cho
// bất kỳ ai gọi thẳng API. Chỉ chính người làm bài, giảng viên được gán cho đúng lớp đó
// (canManageTrainingClass), hoặc trainingManage/admin mới xem được.
function filterTrainingTestSubmissionsForUser(submissions, user, appData) {
  // 11/2026: xem ghi chú ở sanitizeTrainingTestsForUser() phía trên — vẫn giữ `user?.perms?.admin`
  // riêng cho quyền XEM dù canManageTraining() đã bỏ bypass admin cho hành vi quyết định.
  // Các lần làm trước (v33.88): chỉ gửi điểm và giờ, câu trả lời để ở máy chủ cho nhẹ. Bài của chính mình không kèm câu đúng, câu sai.
  const light = (s) => (s.username === user.username ? require('./recordActions').ownSubmissionView(s) : s.attempts?.length ? { ...s, attempts: s.attempts.map(({ answers, ...a }) => a) } : s);
  if (user?.perms?.admin || canManageTraining(user)) return (submissions || []).map(light);
  const classes = appData?.trainingClasses || [];
  return (submissions || []).filter(s => s.username === user.username
    || canManageTrainingClass(user, classes.find(c => c.id === s.classId))).map(light);
}

// Đăng ký lớp học (trainingRegistrations): trainingClasses (danh mục lớp) cố ý công khai toàn công ty
// để ai cũng tự đăng ký được, nhưng BẢN GHI ĐĂNG KÝ (kết quả Đạt/Không đạt, điểm, ghi chú kết quả) là
// dữ liệu cá nhân của TỪNG học viên — trước đây GET /api/data trả nguyên mảng cho MỌI người đã đăng
// nhập. Chỉ chính người đăng ký (creator), giảng viên được gán cho đúng lớp đó
// (canManageTrainingClass), hoặc trainingManage/admin mới xem được.
function filterTrainingRegistrationsForUser(registrations, user, appData) {
  // 11/2026: cùng ghi chú ở sanitizeTrainingTestsForUser() phía trên.
  if (user?.perms?.admin || canManageTraining(user)) return registrations || [];
  const classes = appData?.trainingClasses || [];
  return (registrations || []).filter(r => r.creator === user.username
    || canManageTrainingClass(user, classes.find(c => c.id === r.classId)));
}

// trainingClasses.inviteList ("Danh Sách Được Mời" — danh sách username được phép tự đăng ký 1 lớp giới
// hạn): trước đợt audit chuyên sâu 9/2026 (mức Thấp) field này trả NGUYÊN VẸN qua GET /api/data cho MỌI
// tài khoản đã đăng nhập — không phải dữ liệu nhạy cảm nghiêm trọng (chỉ là username), nhưng vẫn lộ
// "ai được mời dự lớp nào" (VD lớp đào tạo cán bộ nguồn/quy hoạch) cho toàn công ty mà không có lý do
// nghiệp vụ nào. Client chỉ cần đúng 2 thông tin từ field này khi KHÔNG phải người quản lý lớp:
// (1) lớp có giới hạn theo danh sách mời hay không (inviteList.length), (2) CHÍNH MÌNH có trong danh
// sách hay không (includes(username)) — xem renderTrainingClasses() ở module-internalcomms-daotao.js.
// Nên thay vì lọc bỏ hẳn field (sẽ làm mọi lớp giới hạn trông như lớp mở tự do ở giao diện), rút gọn về
// đúng 2 thông tin đó: người được mời thấy [chính mình], người ngoài thấy 1 phần tử ẩn danh. Danh sách
// THẬT vẫn trả đủ cho trainingManage/admin và giảng viên phụ trách chính lớp đó (họ cần nó để sửa lớp).
// (11/2026: canManageTraining() đã bỏ bypass admin cho các hành vi QUYẾT ĐỊNH/chấm điểm/phê duyệt —
// nhưng ĐỌC danh sách mời để quản trị hệ thống là quyền XEM chung, khác hẳn thẩm quyền "duyệt thay ai",
// nên vẫn giữ `user?.perms?.admin` riêng ở ĐÚNG hàm xem này, không phục hồi lại bypass ở canManageTraining).
const HIDDEN_INVITE_PLACEHOLDER = '__HIDDEN__';
function sanitizeTrainingClassesForUser(classes, user) {
  if (user?.perms?.admin || canManageTraining(user)) return classes || [];
  return (classes || []).map(c => {
    const inviteList = Array.isArray(c.inviteList) ? c.inviteList : [];
    if (!inviteList.length || canManageTrainingClass(user, c)) return c;
    return { ...c, inviteList: inviteList.includes(user?.username) ? [user.username] : [HIDDEN_INVITE_PLACEHOLDER] };
  });
}

// Ảnh minh hoạ câu hỏi (trainingTests.questions[].imageUrl, mục "Ngân Hàng Câu Hỏi hỗ trợ ảnh") — dùng ở
// lib/fileAuthz.js (cả mode 'view' lẫn 'download') để chặn đúng lỗ hổng đã vá cho các module khác (đọc
// chú thích đầu file đó): file KHÔNG được để bất kỳ ai đã đăng nhập cũng xem được chỉ vì biết/đoán đúng
// URL /uploads/<tên-file>. "Quyền xem hợp lệ" 1 bài test ở ĐÂY hẹp hơn sanitizeTrainingTestsForUser() ở
// trên (hàm đó KHÔNG lọc bớt danh sách bài test — trainingTests hiển thị công khai toàn công ty ở màn
// Ngân Hàng Câu Hỏi/lúc tạo lớp, chỉ ẩn ĐÁP ÁN ĐÚNG với người không quản lý): ảnh câu hỏi chỉ THẬT SỰ cần
// xem được bởi (1) trainingManage/admin (tạo/sửa/xem toàn bộ ngân hàng câu hỏi), (2) giảng viên được gán
// cho 1 lớp có dùng ĐÚNG bài test này (canManageTrainingClass), hoặc (3) học viên đang có 1 đăng ký còn
// hiệu lực (khác CANCELLED) vào 1 lớp như vậy — tức là người ĐANG/SẼ làm đúng bài test chứa câu hỏi đó.
// Bài test CHƯA được gán cho lớp nào (mới tạo trong Ngân Hàng Câu Hỏi, chưa ai dùng) thì KHÔNG ai ngoài
// trainingManage/admin cần xem ảnh của nó — an toàn hơn là mở cho "công khai toàn công ty" như
// trainingTests nói chung, vì ảnh câu hỏi không có lý do gì hiển thị ra ngoài luồng làm bài/quản lý.
function canViewTrainingTestQuestionImage(user, test, appData) {
  // 11/2026: cùng ghi chú ở sanitizeTrainingTestsForUser() — quyền XEM giữ riêng admin.
  if (user?.perms?.admin || canManageTraining(user)) return true;
  const classes = (appData?.trainingClasses || []).filter(c => c.testId === test?.id);
  if (!classes.length) return false;
  if (classes.some(c => canManageTrainingClass(user, c))) return true;
  const classIds = new Set(classes.map(c => c.id));
  const registrations = appData?.trainingRegistrations || [];
  return registrations.some(r => r.creator === user.username && r.result !== 'CANCELLED' && classIds.has(r.classId));
}

// Tiến độ xem tài liệu/video đào tạo (trainingDocumentProgress, mục "video/PDF phải xem hết mới tính
// hoàn thành") — mỗi dòng là dữ liệu THEO DÕI RIÊNG TƯ của 1 người (giây đã xem xa nhất/trang đã xem) cho
// 1 tài liệu, cùng tinh thần filterTrainingRegistrationsForUser() ở trên: KHÔNG có lý do gì người khác
// (không phải chính chủ/người quản lý đào tạo) cần đọc được tiến độ xem tài liệu của đồng nghiệp.
function filterTrainingDocumentProgressForUser(list, user) {
  // 11/2026: canManageTraining() đã bỏ bypass admin cho hành vi QUYẾT ĐỊNH/chấm điểm/phê duyệt — nhưng
  // ĐỌC tiến độ xem tài liệu để quản trị hệ thống là quyền XEM chung, khác hẳn thẩm quyền "duyệt thay
  // ai" (cùng lý do đã áp dụng ở sanitizeTrainingClassesForUser() phía trên), nên vẫn giữ
  // `user?.perms?.admin` riêng ở ĐÚNG hàm xem này.
  if (user?.perms?.admin || canManageTraining(user)) return list || [];
  return (list || []).filter(p => p.username === user.username);
}

// Danh sách username đang giữ 1 cờ quyền phê duyệt CỤ THỂ (không phải toàn bộ perms) — client cần cái
// này để tự dựng danh sách người nhận email khi tạo hồ sơ (VD getMeetingApproverUsernames() ở
// public/index.html, dùng cho Đặt Phòng Họp/Góc Chia Sẻ/Phê Duyệt Giá IT/Giấy Phép). Tính SẴN ở đây từ
// dữ liệu perms ĐẦY ĐỦ (trước khi bị ẩn bớt ở sanitizeUsersPermsForViewer() ngay dưới) rồi đính vào
// data.moduleApproverUsernames (routes/data.js) — an toàn để lộ cho MỌI người (chỉ là danh sách
// username đang giữ 1 cờ đã biết trước tên, không phải toàn bộ ma trận quyền), thay thế hẳn việc client
// tự quét DB.users[].perms của người khác (đường duy nhất trước đây khiến "users" không thể ẩn bớt
// perms cho non-admin — xem sanitizeUsersPermsForViewer()).
// ĐỢT "Xem Quy Trình" cho 3 module chỉ có 1 người duyệt qua cờ phẳng (không có dept-workflow nhiều
// bước): Đặt Phòng Họp (đã có sẵn meetingApprove), Đồng Phục (uniformApprove + uniformManage — cùng
// canApproveUniformClient() client), Công & Phép nghỉ phép/đổi ca (người trong Quy Trình Duyệt +
// hrAttendanceManage — cùng canApproveHacLeave()/canApproveHacSwap() client, xem module-conghop.js).
// LỖI ĐÃ VÁ (báo cáo người dùng 10/2026, "Phê Duyệt Giá Bán Lẻ đã cấu hình Theo Vị Trí nhưng khi xem vẫn
// báo không ai phê duyệt"): 'canBeApprover' (cờ "Người duyệt" — điều kiện BẮT BUỘC thứ 2 của "Theo vị
// trí"/POSITION mode, xem lib/positionApprovers.js::resolvePositionApprovers()) TRƯỚC ĐÂY không có mặt
// trong danh sách này — resolvePositionApproverUsernamesClient() (client, core.js) đọc thẳng
// u.perms?.canBeApprover của TỪNG người khác, nhưng sanitizeUsersPermsForViewer() ở trên đã xoá hẳn
// field perms của MỌI người khác (chỉ giữ của chính người gọi) với viewer KHÔNG PHẢI admin — khiến
// "Xem Trước Quy Trình"/màn cấu hình xem trước TỪ GÓC NHÌN người dùng thường LUÔN thấy "chưa có người
// duyệt" cho MỌI bước "Theo vị trí" của MỌI module (itPriceApprovals RETAIL, docs, carRegs, officeReqs,
// vppRegistrations, budgetEntries, contractManageWorkflow, paymentRequests, operationOrders/HO...), dù
// cấu hình + dữ liệu hoàn toàn đúng (admin xem vẫn đúng vì isAdmin bỏ qua sanitize). Server (nơi GÁC
// THẬT quyền duyệt) không bị ảnh hưởng — vẫn luôn đọc appData.users ĐẦY ĐỦ, không qua sanitize này — nên
// đây CHỈ là lỗi hiển thị preview, không phải lỗ hổng, nhưng gây hiểu lầm nghiêm trọng cho người dùng
// thường. Thêm vào đây để computeModuleApproverUsernames() tính sẵn 1 danh sách username AN TOÀN (chỉ
// username, không phải toàn bộ perms) — client đọc qua DB.moduleApproverUsernames.canBeApprover thay vì
// u.perms?.canBeApprover trực tiếp (xem resolvePositionApproverUsernamesClient(), core.js).
// officeFixTechIT/officeFixTechMechanical (11/2026, "Người Xác Nhận Kỹ Thuật" ở Vận Hành > Sửa Chữa VP)
// — LỖI ĐÃ VÁ cùng loại với canBeApprover ở trên (báo cáo người dùng: "đã gán quyền IT/Kỹ Thuật nhưng
// đăng nhập không tìm ra người nào, bất kỳ cấp nào cũng vậy" — không phải lỗi phạm vi HO/Siêu Thị, mà vì
// onOfficeTechTypeChange() (module-office.js) từng lọc trực tiếp u.perms?.[permKey] của NGƯỜI KHÁC, luôn
// undefined với viewer không phải admin do sanitizeUsersPermsForViewer() ở trên).
// trainingManage (đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình — thêm email "Cần phê
// duyệt" cho yêu cầu huỷ đăng ký lớp học) — cần có mặt ở đây để resolveTrainingCancelApproverUsernames()
// (module-internalcomms-daotao.js) đọc được danh sách người duyệt mà không phải tự quét u.perms của
// NGƯỜI KHÁC (bị ẩn với viewer không phải admin, cùng lý do các cờ còn lại ở trên).
const APPROVER_FLAG_KEYS = ['meetingApprove', 'internalPostApprove', 'itPriceEmergencyRejectApproveWholesale', 'itPriceEmergencyRejectApproveRetail', 'licenseApprove', 'uniformApprove', 'uniformManage', 'hrAttendanceManage', 'canBeApprover', 'officeFixTechIT', 'officeFixTechMechanical', 'trainingManage'];
// KHÔNG còn gộp admin vào danh sách gợi ý (11/2026, theo yêu cầu người dùng — admin xuất hiện trong mọi
// ô "Người duyệt/Người xác nhận" gợi ý dù CHƯA được cấp đúng quyền cụ thể, gây hiểu lầm). Áp dụng ĐỒNG
// BỘ cho CẢ 13 cờ ở trên — riêng `canBeApprover` còn là quyền duyệt THẬT (không chỉ hiển thị, xem
// lib/positionApprovers.js/lib/createValidation.js/public/js/module-ngansach.js/core.js
// resolvePositionApproverUsernamesClient() — đã bỏ admin bypass ĐỒNG BỘ ở cả 4 nơi đó).
function computeModuleApproverUsernames(users) {
  const result = {};
  APPROVER_FLAG_KEYS.forEach(flag => {
    result[flag] = (users || []).filter(u => u.perms?.[flag]).map(u => u.username);
  });
  return result;
}

// perms/permOverrides/groupIds: ma trận quyền chi tiết + nhóm phân quyền của TỪNG người — trước đây
// GET /api/data trả nguyên các field này cho MỌI người đã đăng nhập (không riêng admin) kèm trong mỗi
// bản ghi "users", để lộ chính xác ai là admin, ai giữ approverAuthLevel yếu (PASSWORD/NONE, dễ nhắm
// tới khi giả mạo phê duyệt), và toàn bộ phạm vi xem/duyệt/sửa theo từng module+phòng ban của mọi nhân
// viên — bản đồ hoàn chỉnh cho kẻ tấn công social-engineering nhắm đúng tài khoản quyền cao nhất. Đã rà
// toàn bộ public/index.html trước khi vá: chỉ admin (quản lý mọi người) và chính người gọi (xem/sửa
// quyền của mình) thật sự cần 3 field này — 4 chỗ DUY NHẤT từng đọc perms của người KHÁC (approver-
// lookup dựng danh sách nhận email) đã chuyển sang đọc data.moduleApproverUsernames ở trên thay vì tự
// quét DB.users, nên ẩn 3 field này với người khác không làm hỏng tính năng nào.
function sanitizeUsersPermsForViewer(users, viewerUsername, isAdmin) {
  if (isAdmin || !Array.isArray(users)) return users;
  return users.map(u => {
    if (u.username === viewerUsername) return u;
    const { perms, permOverrides, groupIds, ...rest } = u;
    return rest;
  });
}

// permGroups: mảng ma trận quyền ĐẦY ĐỦ của TỪNG Nhóm Phân Quyền — trước đây GET /api/data trả nguyên
// mảng này cho MỌI người đã đăng nhập (không riêng admin), để lộ toàn bộ cấu trúc phân quyền của hệ
// thống (tên nhóm + từng cờ quyền/scope phòng ban/approverAuthLevel của mỗi nhóm) cho bất kỳ ai gọi
// thẳng GET /api/data — bản đồ hữu ích cho kẻ tấn công dò xem nhóm nào có quyền cao để nhắm social-
// engineering, dù groupIds (ai thuộc nhóm nào) đã được ẩn riêng ở sanitizeUsersPermsForViewer(). Đã rà
// toàn bộ public/js: DB.permGroups CHỈ được đọc trong 3 file "admin-permgroups"/"admin-submissiongroups"/
// "admin-userstaging" (cụm lazy-load chỉ admin mới mở tới), không có màn non-admin nào cần tới nội dung
// nhóm — ẩn hẳn (mảng rỗng) với người không phải admin là an toàn, không làm hỏng tính năng nào.
function sanitizePermGroupsForViewer(permGroups, isAdmin) {
  if (isAdmin) return permGroups;
  return [];
}

// Hồ sơ giới thiệu ứng viên (recruitmentReferrals) chứa thông tin cá nhân của người NGOÀI công ty (tên/
// SĐT/email/CV ứng viên) do nhân viên tự nguyện cung cấp để giới thiệu — khác trainingRegistrations/
// trainingClasses (công khai toàn công ty có chủ đích, xem đầu file), hồ sơ này CHỈ nên lộ cho chính
// người đã giới thiệu (xem lại hồ sơ của mình) và bộ phận tuyển dụng (canManageRecruitment) xử lý —
// tuyệt đối không để lộ thông tin liên hệ ứng viên cho toàn công ty.
// Ứng viên đã yêu cầu dừng (v33.53, lib/recruitReferral.js): không trả thông tin ứng viên nữa, kể cả cho Tuyển dụng; Tuyển dụng đối chiếu ở tab Yêu Cầu Của Ứng Viên.
const hideStoppedReferral = (r) => (r.stop && r.stop !== 'ERASED' ? { ...r, candidateName: 'Đã dừng theo yêu cầu ứng viên', candidatePhone: '', candidateEmail: '', candidateNote: '', statusNote: '', cvFileUrl: '', cvFileName: '', customData: {} } : r);
function filterRecruitmentReferralsForUser(referrals, user) {
  const all = canManageRecruitment(user); return (referrals || []).filter(r => all || r.referrerUsername === user.username).map(hideStoppedReferral);
}

// Khớp khối lọc trong renderPrEntryTable() (public/index.html, ~dòng 16904-16913): reportManage/
// reportAggregate/admin xem MỌI báo cáo; còn lại xem được báo cáo ĐÃ GỬI của TOÀN BỘ phòng ban mình
// (không riêng của mình) cộng với bản nháp CỦA CHÍNH MÌNH — trước đây GET /api/data trả nguyên mảng
// reportEntries của MỌI người ở MỌI phòng ban cho bất kỳ ai đã đăng nhập, kể cả bản NHÁP (nội dung
// đang soạn dở, chưa gửi) của người khác phòng ban khác.
function canViewReportEntry(user, entry, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.reportManage || user.perms?.reportAggregate) return true;
  if (entry.creator === user.username) return true;
  if (entry.dept === user.dept && entry.status !== 'DRAFT' && deptAutoViewOn(appData, 'report')) return true;
  return extraViewScopeAllows(user, appData, 'report', entry.creator);
}

function filterReportEntriesForUser(entries, user, appData) {
  return (entries || []).filter(e => canViewReportEntry(user, e, appData));
}

// Khớp canDownloadFile(user, moduleKey, dept, ownerUsername, published) ở public/js/core.js — dùng cho
// routes/download.js để chặn tải file ngoài phạm vi, không chỉ ẩn ở giao diện.
// Tham số `published` (10/2026, "6-module", tuỳ chọn — mọi lời gọi cũ bỏ qua tham số này vẫn đúng hành
// vi 100% vì undefined/false luôn rơi về nhánh scopeAllows() như trước): CHỈ module 'doc' thực sự có ý
// nghĩa (docDownloadPublished) — các moduleKey khác không có field tương ứng nên nhánh này luôn no-op
// (user.perms?.[`${moduleKey}DownloadPublished`] luôn undefined), không cần hardcode riêng 'doc' ở đây.
function canDownloadRecordFile(user, moduleKey, dept, ownerUsername, published) {
  if (!user) return false;
  if (ownerUsername && ownerUsername === user.username) return true;
  if (published && user.perms?.[`${moduleKey}DownloadPublished`]) return true;
  return scopeAllows(user, user.perms?.[`${moduleKey}Download`], dept);
}

// Khớp khối lọc trong renderContracts() (public/index.html): scopeAllows(dept, deptViewScopeConfig)
// HOẶC chính người tạo HOẶC đang là approver ở 1 trong 2 quy trình TÁCH RIÊNG trên cùng bản ghi hợp
// đồng (Phê Duyệt gốc + Quản Lý HĐ/Tài liệu ký) — dùng lại đúng 2 hàm resolve đã có ở
// lib/workflowEngine.js (resolveContractApprovalWorkflow/resolveContractManageWorkflow) để không lặp
// lại logic. appData ở đây chính là snapshot `data` đã đọc sẵn trong GET /api/data (đã có đủ các
// *DeptWorkflows cần dùng).
//
// LÀM GỌN (11/2026, "Việc D"): bỏ hẳn quyền phẳng cũ `contractView` — cùng khuôn canViewSubmission() ở
// trên, 2 lời gọi scopeAllows() dưới đây giờ truyền `null` (không còn `{all,depts}` để đọc), chỉ còn
// nhánh "cùng phòng tự động xem" + deptViewScopeConfig['contract'] (extraViewers/managerCanView).
// Xem chú thích ở canViewSubmissionWithoutForward() — cùng mục đích, tách riêng phần "quyền xem KHÔNG
// qua forward" cho sanitizeForwardThreadsForUser().
function canViewContractWithoutForward(user, contract, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (contract.creator === user.username) return true;
  // Quản lý (trực tiếp/gián tiếp) của người tạo — mục 3 kế hoạch 10/2026, cùng khuôn canViewDoc() ở trên.
  if (isManagerOf(user.username, contract.creator, appData?.users)) return true;
  if (scopeAllows(user, null, contract.dept, 'contract', appData, contract.creator)) return true;
  // Đơn vị tiếp nhận theo dõi & thanh toán (custodianDept) được XEM hợp đồng/phụ lục ngay từ lúc tạo
  // (không đợi approvalStatus === 'APPROVED') — khớp yêu cầu "đơn vị chọn có thể cùng xem hợp đồng và
  // phụ lục hợp đồng khi được phê duyệt", và nhất quán với cách người tạo (creator) ở trên cũng luôn
  // xem được ngay không điều kiện. custodianDept luôn có giá trị cụ thể (mặc định = dept khi không
  // chọn, xem createValidation.js), nên nhánh này là no-op vô hại khi 2 field trùng nhau.
  if (scopeAllows(user, null, contract.custodianDept || contract.dept, 'contract', appData, contract.creator)) return true;
  if (isApproverForApproversMap(resolveContractApprovalWorkflow(contract, appData).approvers, user.username)) return true;
  return isApproverForApproversMap(resolveContractManageWorkflow(contract, appData).approvers, user.username);
}
function canViewContract(user, contract, appData) {
  return canViewContractWithoutForward(user, contract, appData) || isForwardThreadParticipant(user, contract);
}

// LỖI ĐÃ VÁ (đợt audit v25.51→v25.63): isForwardThreadParticipant() chỉ cấp quyền XEM HỒ SƠ (comment
// gốc tại đó: "việc chỉ hiện ĐÚNG cạnh của mình là trách nhiệm của CLIENT") — nhưng KHÔNG có lớp lọc
// nào ở SERVER khiến người CHỈ xem được hồ sơ nhờ đang là participant của 1 cạnh forward (không phải
// admin/creator/approver/trong phạm vi xem phòng ban) nhận về NGUYÊN VẸN mảng forwardThreads[], kể cả
// các cạnh/nhánh KHÁC không liên quan (ý kiến/nội dung trao đổi riêng của người khác). Cùng khuôn
// sanitizeInternalPostCommentsForUser()/sanitizeReportPeriodsForUser(): CHỈ ẩn bớt khi quyền xem CHỈ
// ĐẾN TỪ forward (canViewWithoutForward === false) — người có quyền xem đầy đủ khác vẫn thấy nguyên
// mảng như cũ (không mất chức năng "xem toàn bộ nhánh" của approver/quản lý).
//
// Giữ lại: đúng cạnh user là forwardedBy/forwardedTo + TOÀN BỘ tổ tiên (đi ngược parentNodeId) để có
// đủ ngữ cảnh "vì sao được nhờ ý kiến" — KHÔNG kéo theo nhánh con của người khác (đệ quy forward tiếp)
// vì nhánh đó có forwardedBy khác user, tự động không khớp điều kiện giữ lại trừ khi chính user cũng
// là forwardedTo/forwardedBy của nhánh con đó.
function sanitizeForwardThreadsForUser(item, user, canViewWithoutForward) {
  if (!Array.isArray(item.forwardThreads) || !item.forwardThreads.length || canViewWithoutForward) return item;
  const byId = new Map(item.forwardThreads.map(n => [String(n.id), n]));
  const visibleIds = new Set();
  for (const n of item.forwardThreads) {
    if (n.forwardedBy !== user.username && n.forwardedTo !== user.username) continue;
    let cur = n;
    while (cur && !visibleIds.has(String(cur.id))) {
      visibleIds.add(String(cur.id));
      cur = cur.parentNodeId != null ? byId.get(String(cur.parentNodeId)) : null;
    }
  }
  const filtered = item.forwardThreads.filter(n => visibleIds.has(String(n.id)));
  if (filtered.length === item.forwardThreads.length) return item;
  return { ...item, forwardThreads: filtered };
}

function filterContractsForUser(contracts, user, appData) {
  return (contracts || [])
    .filter(c => canViewContract(user, c, appData))
    .map(c => sanitizeForwardThreadsForUser(c, user, canViewContractWithoutForward(user, c, appData)));
}

// Khớp khối lọc trong renderCarRegs() (public/index.html): scopeAllows(dept, deptViewScopeConfig) HOẶC
// chính người tạo HOẶC đang là approver theo carDeptWorkflows của phòng ban hồ sơ đó.
//
// LÀM GỌN (10/2026, "Việc D" mở rộng sang Đăng Ký Xe — theo yêu cầu người dùng "phòng ban nào chỉ được
// xem phòng ban đấy, như Văn Bản Trình/Hợp Đồng"): bỏ hẳn quyền phẳng cũ `carView` — cùng khuôn
// canViewSubmission()/canViewContract() ở trên, lời gọi scopeAllows() dưới đây giờ truyền `null` (không
// còn `{all,depts}` để đọc), chỉ còn nhánh "cùng phòng tự động xem" (deptAutoViewOn, mode mặc định DEPT)
// + deptViewScopeConfig['car'] (extraViewers/managerCanView, qua extraViewScopeAllows()) — xem
// loadCarRegsScoped() ở routes/data.js đã vá kèm.
function canViewCarReg(user, carReg, appData) {
  if (!user) return false;
  // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "POST /carRegs/:id/reassign thiếu check canViewCarReg"):
  // carDispatch ("Người Điều Hành Xe") đã được tài liệu hoá rõ (VERSION.md v23.82, "Fix 4" — xem
  // reassignCarDispatch()/cancelCarReg() ở lib/recordActions.js) là huỷ/đổi tài xế-xe được "BẤT KỲ
  // chuyến nào của ai", không giới hạn phòng ban — ngang hàng admin cho 2 hành động đó. NHƯNG trước
  // đây carDispatch KHÔNG nằm trong nhánh cấp quyền XEM ở đây (chỉ admin/carReportView được xem toàn
  // bộ), khiến WRITE vượt quá READ: 1 tài khoản chỉ có carDispatch (không có thêm carReportView) GỌI
  // THẲNG POST /carRegs/:id/reassign/cancel vẫn sửa được phiếu của phòng ban khác, dù GET /api/data đã
  // lọc mất chính phiếu đó khỏi màn hình của họ (không thấy để mở modal, phải biết trước id). Thêm
  // carDispatch vào đây — mirror ĐÚNG khuôn meetingApprove/meetingCancel đã có sẵn ở canViewMeeting()
  // ngay trên (cùng vai "quản lý tài nguyên chung toàn công ty") — để READ khớp đúng WRITE, không đổi
  // hành vi 2 action đó (vẫn "bất kỳ chuyến nào của ai" như đã quyết định).
  if (user.perms?.admin || user.perms?.carReportView || user.perms?.carDispatch) return true;
  if (carReg.creator === user.username) return true;
  // Lái xe được phân công (assignedDriverUsername) luôn xem được phiếu của mình dù khác phòng ban —
  // cần thấy để vào sub-tab "Lái Xe" xác nhận (xem confirmCarDriverAssignment()).
  if (carReg.assignedDriverUsername === user.username) return true;
  if (isParticipant(user, carReg)) return true; // người tham gia chuyến đi, dù khác phòng (v33.31)
  if (scopeAllows(user, null, carReg.dept, 'car', appData, carReg.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.carRegs.resolveWfConfig(carReg, appData).approvers, user.username);
}

function filterCarRegsForUser(carRegs, user, appData) {
  return (carRegs || []).filter(c => canViewCarReg(user, c, appData));
}

// Khớp khối lọc trong renderOfficeReqs() (public/index.html): scopeAllows(dept, deptViewScopeConfig)
// HOẶC chính người tạo HOẶC đang là approver theo đúng bộ *DeptWorkflows tương ứng subType (Mua Bán/
// Sửa Chữa/Đầu Tư — xem OFFICE_SUBTYPE_TO_DBKEY ở lib/workflowEngine.js, dùng lại qua resolveWfConfig).
//
// LÀM GỌN (10/2026, "Việc D" mở rộng sang Văn Phòng Mua/Sửa — theo yêu cầu người dùng "phòng ban nào chỉ
// được xem phòng ban đấy, như Văn Bản Trình/Hợp Đồng"): bỏ hẳn quyền phẳng cũ `officeView` — cùng khuôn
// canViewCarReg() ở trên, lời gọi scopeAllows() dưới đây giờ truyền `null`, chỉ còn nhánh "cùng phòng tự
// động xem" + deptViewScopeConfig['office'] (extraViewers/managerCanView) — xem loadOfficeReqsScoped()
// ở routes/data.js đã vá kèm.
function canViewOfficeReq(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (item.creator === user.username) return true;
  if (scopeAllows(user, null, item.dept, 'office', appData, item.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.officeReqs.resolveWfConfig(item, appData).approvers, user.username);
}

function filterOfficeReqsForUser(officeReqs, user, appData) {
  return (officeReqs || []).filter(o => canViewOfficeReq(user, o, appData));
}

// Khớp canViewItPriceApproval() (public/js/module-itsupport-price.js): admin/itPriceSupport (đội hỗ trợ
// giá, 10/2026 tách khỏi itManage) xem hết, người đề xuất xem đề xuất của mình, người duyệt xem hồ sơ
// nằm trong đúng luồng duyệt phòng ban của họ.
// Tách riêng "...WithoutForward" (11/2026, mirror canViewSubmissionWithoutForward()/canViewContractWithoutForward()
// ở trên) để filterItPriceApprovalsForUser() biết khi nào CHỈ được xem nhờ đang là participant của 1
// cạnh Chuyển Tiếp Xin Ý Kiến — cần ẩn bớt các cạnh khác (sanitizeForwardThreadsForUser()).
function canViewItPriceApprovalWithoutForward(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.itPriceSupport) return true;
  if (item.creator === user.username) return true;
  // Người có quyền itPriceEmergencyRejectApprove(Wholesale/Retail) đúng priceType nhưng KHÔNG phải
  // người duyệt phòng ban của đề xuất này vẫn cần xem được ĐÚNG hồ sơ đang có yêu cầu "Từ chối khẩn
  // cấp" chờ họ xét (hoặc đã tự mình quyết định trước đó, để tra cứu lại) — không mở rộng ra xem TOÀN
  // BỘ đề xuất giá, cùng nguyên tắc phạm vi hẹp đã áp dụng cho approvalApprover ở
  // canViewItSupportTicket() bên dưới.
  const emergencyPerm = item.priceType === 'WHOLESALE' ? user.perms?.itPriceEmergencyRejectApproveWholesale : user.perms?.itPriceEmergencyRejectApproveRetail;
  if (emergencyPerm && (item.emergencyRejectStatus === 'PENDING' || item.emergencyRejectDecidedBy === user.username)) {
    return true;
  }
  // 4-state model (10/2026): tương tự canViewItSupportTicket() — admin TỰ CHỌN mở rộng mode 'DEPT' nếu
  // muốn (mặc định vẫn CREATOR_ONLY, giữ đúng phạm vi hẹp cố ý từ trước — xem chú thích hàm). forceOwnDept
  // không áp dụng cho module này (đề xuất giá không có khái niệm "tạo hộ phòng ban khác" riêng, nhưng
  // item.dept luôn được gán = dept của creator lúc tạo, xem lib/createValidation.js).
  if (item.dept && item.dept === user.dept && deptAutoViewOn(appData, 'itPriceApproval', 'CREATOR_ONLY')) return true;
  if (extraViewScopeAllows(user, appData, 'itPriceApproval', item.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.itPriceApprovals.resolveWfConfig(item, appData).approvers, user.username);
}
// Chuyển Tiếp Xin Ý Kiến (forwardThreads[], 11/2026 — nhân rộng mô hình submissions/contracts sang
// itPriceApprovals theo yêu cầu người dùng): người chuyển tiếp/được chuyển tiếp ở BẤT KỲ cạnh nào được
// xem hồ sơ, cùng khuôn canViewSubmission()/canViewContract() ở trên.
function canViewItPriceApproval(user, item, appData) {
  return canViewItPriceApprovalWithoutForward(user, item, appData) || isForwardThreadParticipant(user, item);
}

function filterItPriceApprovalsForUser(items, user, appData) {
  return (items || [])
    .filter(p => canViewItPriceApproval(user, p, appData))
    .map(p => sanitizeForwardThreadsForUser(p, user, canViewItPriceApprovalWithoutForward(user, p, appData)));
}

// Khớp khối lọc trong renderVppRegistrations() (public/index.html): canManageVpp (admin/vppManage) xem
// hết, người tạo xem đăng ký của mình, người duyệt phòng ban (vppDeptWorkflows) xem hồ sơ nằm trong
// đúng luồng duyệt của họ. Trước đây vppRegistrations là collection DUY NHẤT trong nhóm dept-workflow
// (docs/submissions/contracts/carRegs/officeReqs/itPriceApprovals/budgetEntries...) KHÔNG có mặt ở GET
// /api/data lọc lại — cùng dạng lỗ hổng đã vá cho 9+ collection khác: bất kỳ ai gọi thẳng GET /api/data
// đều đọc được đăng ký/chi tiêu văn phòng phẩm (kể cả bản NHÁP) của MỌI phòng ban, trong khi giao diện
// "Báo Cáo Tổng Hợp" (Kỳ Đăng Ký) chỉ hiện đúng phạm vi cho người có vppManage.
function canViewVppRegistration(user, item, appData) {
  if (!user) return false;
  if (canManageVpp(user) || user.perms?.vppReportView) return true;
  if (item.creator === user.username) return true;
  // 4-state model (10/2026): cùng khuôn itPriceApproval/itTicket ở trên — admin TỰ CHỌN mode 'DEPT' nếu
  // muốn (mặc định CREATOR_ONLY, giữ đúng phạm vi hẹp cố ý từ trước: chỉ người tạo + approver đúng bước).
  if (item.dept && item.dept === user.dept && deptAutoViewOn(appData, 'vpp', 'CREATOR_ONLY')) return true;
  if (extraViewScopeAllows(user, appData, 'vpp', item.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.vppRegistrations.resolveWfConfig(item, appData).approvers, user.username);
}

function filterVppRegistrationsForUser(items, user, appData) {
  return (items || []).filter(p => canViewVppRegistration(user, p, appData));
}

// Ngân sách là hồ sơ của CẢ ĐƠN VỊ (không phải cá nhân) — mọi người CÙNG PHÒNG BAN xem được, kể cả bản
// đang NHÁP (khác canViewReportEntry — báo cáo cá nhân, NHÁP chỉ chính người tạo xem được). admin/
// budgetManage/budgetAggregate xem được mọi phòng ban (đúng khuôn "Quản lý"/"Tổng hợp" ở Báo Cáo Định
// Kỳ). Trưởng phòng đang là approver ở bước hiện tại cũng xem được dù khác phòng (hiếm nhưng có thể xảy
// ra nếu admin gán người duyệt không cùng phòng ban với hồ sơ).
// LỖI ĐÃ VÁ (mức Thấp, đợt rà soát v24.74→v24.81): hàm này chưa từng nối vào ma trận 4 trạng thái
// "🔒 Phạm Vi Xem Theo Phòng Ban" (deptViewScopeConfig['budget']) — trước đây so sánh dept thô, nên admin
// chọn mode CREATOR_ONLY hoặc cấu hình extraViewers/managerCanView cho module "budget" không có tác dụng
// gì với budgetEntries (Ngân Sách cũ, vẫn đang chạy song song budgetLines "Ngân Sách 2.0" đã đúng chuẩn
// này từ trước — xem canViewBudgetLine() dưới). Mirror đúng khuôn creator + deptAutoViewOn() +
// extraViewScopeAllows() của canViewBudgetLine()/canViewOperationOrder() — approver-ngoài-phòng (quy
// trình duyệt) vẫn giữ nguyên, không đổi.
function canViewBudgetEntry(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.budgetManage || user.perms?.budgetAggregate || user.perms?.budgetReportView) return true;
  if (item.creator === user.username) return true;
  if (item.dept === user.dept && deptAutoViewOn(appData, 'budget')) return true;
  if (extraViewScopeAllows(user, appData, 'budget', item.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.budgetEntries.resolveWfConfig(item, appData).approvers, user.username);
}

function filterBudgetEntriesForUser(entries, user, appData) {
  return (entries || []).filter(e => canViewBudgetEntry(user, e, appData));
}

// budgetLines (Ngân Sách 2.0, v23.0) — KHÔNG có approver theo phòng ban (không dùng workflowEngine.js,
// chỉ 1 cấp gác permission phẳng budgetCreate/budgetManage, xem lib/recordActions.js) nên đơn giản hơn
// canViewBudgetEntry() ở trên: admin/budgetManage/budgetAggregate xem HẾT, còn lại chỉ xem đúng dòng có
// Khối Phòng Ban (item.dept) trùng phòng ban của mình — kể cả dòng mình không phải người tạo (Ngân Sách
// là hồ sơ của ĐƠN VỊ, không phải cá nhân, cùng tinh thần budgetEntries).
function canViewBudgetLine(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.budgetManage || user.perms?.budgetAggregate || user.perms?.budgetReportView) return true;
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): thiếu nhánh "chính người tạo" mà
  // MỌI hàm canView* chị em khác đều có (canViewOfficeReq/canViewCarReg/canViewVppRegistration/...).
  // Ngân Sách 2.0 (budgetLines) đã CỐ Ý bỏ forceOwnDept so với budgetEntries cũ (xem
  // CREATE_MODULE_CONFIGS.budgetLines ở lib/createValidation.js — "Khối Phòng Ban là 1 LỰA CHỌN nghiệp
  // vụ tự do") nên bất kỳ ai có budgetCreate đều tạo được dòng với dept KHÁC phòng ban của chính mình —
  // hàm này vẫn mang giả định CŨ (dept luôn trùng người tạo) nên người tạo mất quyền xem lại chính dòng
  // mình vừa tạo ngay khi chọn Khối Phòng Ban khác phòng ban mình.
  if (item.createdBy === user.username) return true;
  if (item.dept === user.dept && deptAutoViewOn(appData, 'budget')) return true;
  return extraViewScopeAllows(user, appData, 'budget', item.createdBy);
}
function filterBudgetLinesForUser(items, user, appData) {
  // LỖI ĐÃ VÁ (4-state model 10/2026): trước đây KHÔNG truyền appData vào canViewBudgetLine() ở đây —
  // deptAutoViewOn() vẫn an toàn (coi như BẬT khi thiếu appData) nhưng extraViewScopeAllows() (lớp
  // "Chọn người xem"/"Quản lý toàn quyền xem" mới) sẽ LUÔN đọc thiếu users/config, không bao giờ có hiệu
  // lực cho đúng module này.
  return (items || []).filter(i => canViewBudgetLine(user, i, appData));
}

// budgetPeriods (module Ngân Sách CŨ — budgetEntries — vẫn GIỮ NGUYÊN, không xoá, để không mất lịch sử,
// xem chú thích ở sql/schema.sql) — "kỳ ngân sách" định nghĩa phạm vi/hạn chót, có cột Dept (phòng ban
// mở kỳ) nhưng KHÔNG có approvers riêng (không tra qua lib/workflowEngine.js) nên đơn giản hơn hẳn
// canViewBudgetEntry() — PHÁT HIỆN mức Cao (đợt audit chuyên sâu 9/2026, cụm Hệ Thống/Admin/Cấu Hình):
// routes/reports.js trước đây khai REPORT_QUERY_CONFIGS.budgetPeriods.filterFn = null (không qua BẤT KỲ
// hàm quyền nào) — mọi tài khoản ĐÃ ĐĂNG NHẬP gọi GET /api/reports/budgetPeriods đọc được TOÀN BỘ kỳ
// ngân sách của MỌI phòng ban. Dùng đúng logic quyền tương đương budgetEntries/budgetLines ở trên:
// admin/budgetManage/budgetAggregate xem hết, còn lại chỉ xem kỳ của ĐÚNG phòng ban mình.
function canViewBudgetPeriod(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.budgetManage || user.perms?.budgetAggregate || user.perms?.budgetReportView) return true;
  return item.dept === user.dept;
}
function filterBudgetPeriodsForUser(items, user) {
  return (items || []).filter(p => canViewBudgetPeriod(user, p));
}

// Vận Hành — 3 luồng độc lập, cùng khuôn canViewBudgetEntry() ở trên (hồ sơ của ĐƠN VỊ, cùng phòng ban
// xem được kể cả bản NHÁP, admin/approver-ngoài-phòng xem được) — KHÔNG có quyền "xem mọi phòng ban"
// riêng (không cần thiết cho module mới, giữ đơn giản).
function canViewOperationOrder(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.operationOrderReportView) return true;
  // LỖI ĐÃ VÁ (4-state model 10/2026, cùng lớp lỗi payment ở trên): thêm nhánh "chính người tạo" để
  // Option 1 "Chỉ người tạo xem" không vô tình chặn luôn người tạo đơn hàng.
  if (item.creator === user.username) return true;
  if (item.dept === user.dept && deptAutoViewOn(appData, 'operationOrder')) return true;
  if (extraViewScopeAllows(user, appData, 'operationOrder', item.creator)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.operationOrders.resolveWfConfig(item, appData).approvers, user.username);
}
function filterOperationOrdersForUser(items, user, appData) {
  return (items || []).filter(o => canViewOperationOrder(user, o, appData));
}
// hasOwnWorkItemInSource(): user được GÁN (assignedTo) hoặc CHỈ ĐỊNH nghiệm thu (acceptorUsername) trên
// ít nhất 1 công việc thuộc đúng hồ sơ này — cho phép họ xem được hồ sơ dù khác phòng ban/không phải
// approver, để còn vào được Thực hiện/Nghiệm thu thao tác đúng việc của mình (xem
// updateOperationWorkItemProgress/acceptOperationWorkItem ở lib/recordActions.js, đã chặn quyền thao
// tác xuống đúng người này). appData.operationWorkItems ở đây LUÔN là danh sách CHƯA lọc (routes/data.js
// đọc operationWorkItems ở dòng ~444, TRƯỚC khi lọc operationStoreOpenings/operationRepairs ở dòng
// ~498-499 — thứ tự này bắt buộc phải giữ nguyên).
function hasOwnWorkItemInSource(user, sourceType, sourceId, appData) {
  if (!user?.username) return false;
  // assignedTo giờ là MẢNG (Mục E, string[]|null — workItemAssignees() tự tương thích ngược với dữ
  // liệu CŨ còn ở dạng string đơn) — 1 việc có thể nhiều người phụ trách, chỉ cần khớp 1 trong số đó.
  return (appData?.operationWorkItems || []).some(w => w.sourceType === sourceType && w.sourceId === sourceId
    && (isWorkItemAssignee(w, user.username) || w.acceptorUsername === user.username
      // Trưởng phòng (đệ quy theo Cơ Cấu Tổ Chức) xem được hồ sơ có cấp dưới đang phụ trách/được chỉ
      // định nghiệm thu — CHỈ xem, các hàm thao tác (updateOperationWorkItemProgress/
      // acceptOperationWorkItem) không đổi, vẫn chỉ đúng người/toàn quyền mới bấm được.
      || workItemAssignees(w).some(u => isManagerOf(user.username, u, appData?.users))
      || isManagerOf(user.username, w.acceptorUsername, appData?.users)));
}
// Mục "Người Phụ Trách danh mục lớn" — user có tên trong assignedToUsernames của bất kỳ danh mục LỚN nào
// trong estimateItems[] của hồ sơ -> xem được cả hồ sơ (mirror đúng hasOwnWorkItemInSource() ngay trên,
// nhưng estimateItems nằm NGAY TRÊN item đang xét, không cần dò collection riêng như operationWorkItems).
function hasOwnEstimateCategoryInSource(user, item) {
  if (!user?.username) return false;
  return (item?.estimateItems || []).some(it => it.parentId == null && Array.isArray(it.assignedToUsernames) && it.assignedToUsernames.includes(user.username));
}
function canViewOperationStoreOpening(user, item, appData) {
  if (!user) return false;
  // Audit nghiệp vụ (đợt 4): canManageOperationRecord() (lib/recordActions.js, dùng cho MỌI thao tác
  // sửa/xoá/xác nhận hồ sơ này) coi admin/operationRecordManageAll NGANG HÀNG toàn quyền — nhưng ở đây
  // trước đây CHỈ check admin, khiến người chỉ có operationRecordManageAll (không phải admin) quản lý/sửa/
  // xoá được hồ sơ khác phòng ban qua gọi action thẳng nhưng GET /api/data lại không liệt kê hồ sơ đó cho
  // họ (quyền "mù" — có nhưng không thấy trên UI bình thường, phải biết trước id).
  // operationRecordViewAll (yêu cầu người dùng 9/2026): quyền CHỈ XEM (không sửa/xoá/quản lý) MỌI hồ sơ
  // Mở Mới/Sửa Chữa bất kể phòng ban — KHÁC operationRecordManageAll (toàn quyền, gồm cả sửa). Chỉ thêm ở
  // đây (view scope) + redactOperationEstimateItemsToOwnedScope() bên dưới, KHÔNG thêm vào
  // canManageOperationRecord()/canManageOperationRecordClient() để không vô tình cấp quyền sửa.
  if (user.perms?.admin || user.perms?.operationRecordManageAll || user.perms?.operationRecordViewAll || user.perms?.operationStoreReportView) return true;
  // LỖI ĐÃ VÁ (4-state model 10/2026, cùng lớp lỗi payment/operationOrder ở trên): thêm nhánh "chính
  // người tạo" để Option 1 "Chỉ người tạo xem" không vô tình chặn luôn người tạo đề xuất.
  if (item.creator === user.username) return true;
  if (item.dept === user.dept && deptAutoViewOn(appData, 'operationStoreOpening')) return true;
  if (hasOwnWorkItemInSource(user, 'OPERATION_STORE_OPENING', item.id, appData)) return true;
  if (extraViewScopeAllows(user, appData, 'operationStoreOpening', item.creator)) return true;
  // KHÔNG còn nhánh "đang là approver" nào (hồ sơ chính lẫn Dự toán) — chủ ứng dụng xác nhận Vận Hành >
  // Siêu Thị KHÔNG có bước phê duyệt nào cả, kể cả Dự toán (để trưởng phòng tự lập/lưu). MODULE_CONFIGS
  // operationStoreOpeningEstimate đã xoá khỏi lib/workflowEngine.js — không còn approver nào để mở rộng
  // quyền xem qua nhánh này nữa.
  return hasOwnEstimateCategoryInSource(user, item);
}
// PHÁT HIỆN (đợt rà soát theo kịch bản test chuyên sâu, VH-05): canViewOperationStoreOpening()/
// canViewOperationRepair() chỉ gác ở mức "được xem CẢ hồ sơ hay không" (boolean) — người CHỈ được xem
// qua đúng 1 nhánh "Người Phụ Trách danh mục lớn" (hasOwnEstimateCategoryInSource, KHÔNG phải admin/
// operationRecordManageAll/cùng phòng ban/đang có việc trong cây Thực hiện) trước đây vẫn nhận NGUYÊN
// VĂN estimateItems của MỌI danh mục lớn khác trong CÙNG hồ sơ qua GET /api/data — giao diện
// (renderOperationEstimateItemsTable()/openOperationEstimateModal() isOwnerScoped, public/js/
// module-vanhanh.js) đã tự ẩn bớt, nhưng ai gọi thẳng GET /api/data (devtools/HTTP client) vẫn đọc được
// nguyên chi phí/người phụ trách của danh mục KHÁC không liên quan tới mình. Thu hẹp lại estimateItems
// xuống ĐÚNG (các) danh mục lớn user phụ trách + con của nó — mirror CHÍNH XÁC logic ownedTopIds ở
// client, chỉ áp dụng khi hasOwnEstimateCategoryInSource là nhánh DUY NHẤT cho phép xem (nếu user còn có
// việc trong cây Thực hiện — hasOwnWorkItemInSource — vẫn giữ nguyên hành vi CŨ, đúng như client hiện
// tại cũng không thu hẹp cho trường hợp đó).
function redactOperationEstimateItemsToOwnedScope(user, sourceType, item, appData) {
  if (!user) return item;
  // operationRecordViewAll: xem đầy đủ (không redact) — cùng khuôn admin/operationRecordManageAll, xem
  // chú thích ở canViewOperationStoreOpening()/canViewOperationRepair() ngay trên.
  const moduleKey = sourceType === 'OPERATION_REPAIR' ? 'operationRepair' : 'operationStoreOpening';
  if (user.perms?.admin || user.perms?.operationRecordManageAll || user.perms?.operationRecordViewAll || user.perms?.operationStoreReportView
    || item.creator === user.username
    || (item.dept === user.dept && deptAutoViewOn(appData, moduleKey))
    || extraViewScopeAllows(user, appData, moduleKey, item.creator)) return item;
  if (hasOwnWorkItemInSource(user, sourceType, item.id, appData)) return item;
  if (!hasOwnEstimateCategoryInSource(user, item)) return item;
  const ownedTopIds = new Set((item.estimateItems || [])
    .filter(it => it.parentId == null && Array.isArray(it.assignedToUsernames) && it.assignedToUsernames.includes(user.username))
    .map(it => it.id));
  return {
    ...item,
    estimateItems: (item.estimateItems || []).filter(it => it.parentId == null ? ownedTopIds.has(it.id) : ownedTopIds.has(it.parentId))
  };
}
function filterOperationStoreOpeningsForUser(items, user, appData) {
  return (items || [])
    .filter(o => canViewOperationStoreOpening(user, o, appData))
    .map(o => redactOperationEstimateItemsToOwnedScope(user, 'OPERATION_STORE_OPENING', o, appData));
}
function canViewOperationRepair(user, item, appData) {
  if (!user) return false;
  // Audit nghiệp vụ (đợt 4) — cùng lý do đã thêm ở canViewOperationStoreOpening() ngay trên.
  // operationRecordViewAll — xem chú thích đầy đủ ở canViewOperationStoreOpening() ngay trên.
  if (user.perms?.admin || user.perms?.operationRecordManageAll || user.perms?.operationRecordViewAll || user.perms?.operationStoreReportView) return true;
  // LỖI ĐÃ VÁ (4-state model 10/2026) — cùng lý do ở canViewOperationStoreOpening() bên trên.
  if (item.creator === user.username) return true;
  if (item.dept === user.dept && deptAutoViewOn(appData, 'operationRepair')) return true;
  if (hasOwnWorkItemInSource(user, 'OPERATION_REPAIR', item.id, appData)) return true;
  if (extraViewScopeAllows(user, appData, 'operationRepair', item.creator)) return true;
  // Cùng lý do ở canViewOperationStoreOpening() bên trên — KHÔNG còn nhánh "đang là approver" nào (hồ sơ
  // chính lẫn Dự toán).
  return hasOwnEstimateCategoryInSource(user, item);
}
function filterOperationRepairsForUser(items, user, appData) {
  return (items || [])
    .filter(o => canViewOperationRepair(user, o, appData))
    .map(o => redactOperationEstimateItemsToOwnedScope(user, 'OPERATION_REPAIR', o, appData));
}
// Kiểm Soát Hàng Hóa (Vận Hành, Phase 1 MVP, 11/2026) — shelfLocations (danh mục quầy kệ)/shelfRecords
// (ghi nhận trên kệ) đều dept-scoped THEO ĐÚNG SIÊU THỊ (dept = tên siêu thị, forceOwnDept:true ở
// lib/createValidation.js nên record.dept luôn = user.dept lúc tạo, không tin client gửi lên). Mặc định
// chỉ xem được đúng siêu thị mình — shelfReportView {all, depts[]} (Quản lý vùng/Ban điều hành, 12/2026,
// NÂNG CẤP từ shelfReportViewAll boolean cũ) cho xem thêm: all=true → TẤT CẢ siêu thị, depts=[...] →
// ĐÚNG danh sách siêu thị được gán (ĐỘC LẬP với dept của chính người đó — 1 Quản lý vùng có thể không
// thuộc dept nào trong các siêu thị mình phụ trách), cho phép NHIỀU Quản lý vùng cùng lúc, mỗi người 1
// danh sách riêng không chồng lấn. TƯƠNG THÍCH NGƯỢC: user CHƯA được admin re-save qua UI mới (xem
// module-admin-permtree.js) vẫn còn field shelfReportViewAll cũ — resolveShelfReportViewScope() tự quy
// đổi, cùng tinh thần isApproverForOperationOrderReceipt() ở lib/recordActions.js.
function resolveShelfReportViewScope(user) {
  if (user.perms?.shelfReportView !== undefined) return user.perms.shelfReportView;
  if (user.perms?.shelfReportViewAll !== undefined) return { all: !!user.perms.shelfReportViewAll, depts: [] };
  return undefined;
}
// resolveShelfReportableDepts(user, allStores) — ĐÚNG hệt phạm vi canViewShelfScopedItem() bên dưới
// chấp nhận cho 1 siêu thị bất kỳ, nhưng trả về NGUYÊN danh sách thay vì kiểm từng item — dùng cho GET
// /system-inventory/report-all (routes/shelfStock.js, 11/2026, "bc tổng quan" khi xem "Tất cả siêu thị"
// ở tab "📑 Báo Cáo") để biết tra Tồn Kho Hệ Thống cho ĐÚNG những siêu thị nào, KHÔNG tin danh sách dept
// client gửi lên (tránh lộ dữ liệu siêu thị ngoài phạm vi được xem).
function resolveShelfReportableDepts(user, allStores) {
  const stores = allStores || [];
  if (user.perms?.admin || user.perms?.shelfAnyStoreAccess) return stores;
  const scope = resolveShelfReportViewScope(user);
  if (scope?.all) return stores;
  // Siêu thị của chính mình LUÔN xem được (người dùng chốt 23/12/2026), kể cả khi danh sách được gán để trống.
  if (Array.isArray(scope?.depts) && scope.depts.length) return stores.filter(d => d === user.dept || scope.depts.includes(d));
  return user.dept ? [user.dept] : [];
}
function canViewShelfScopedItem(user, item) {
  if (!user || !item) return false;
  if (user.perms?.admin) return true;
  // shelfAnyStoreAccess (11/2026, "🔑 Được Chọn Siêu Thị Bất Kỳ") — người này CHỌN bất kỳ siêu thị nào để
  // thao tác (xem getShelfEffectiveUser(), lib/shelfStockEdit.js) nên cũng cần XEM được dữ liệu MỌI siêu
  // thị (không chỉ đúng siêu thị đang chọn tạm — client tự lọc lại theo đúng siêu thị đang chọn ở
  // shelfItemsForOwnStore()/getEffectiveShelfDept(), module-vanhanh.js) — cùng mức rộng admin/
  // shelfReportView.all, tránh phải đồng bộ phạm vi XEM theo header override ở mỗi request riêng.
  if (user.perms?.shelfAnyStoreAccess) return true;
  const scope = resolveShelfReportViewScope(user);
  if (scope?.all) return true;
  if (Array.isArray(scope?.depts) && scope.depts.includes(item.dept)) return true;
  return item.dept === user.dept;
}
function canViewShelfLocation(user, item) { return canViewShelfScopedItem(user, item); }
function filterShelfLocationsForUser(items, user) {
  return (items || []).filter(o => canViewShelfLocation(user, o));
}
function canViewShelfRecord(user, item) { return canViewShelfScopedItem(user, item); }
function filterShelfRecordsForUser(items, user) {
  return (items || []).filter(o => canViewShelfRecord(user, o));
}
// shelfStockThresholds (bổ sung sau Phase 1 MVP, 11/2026) — mirror ĐÚNG shelfLocations/shelfRecords ở trên.
function canViewShelfStockThreshold(user, item) { return canViewShelfScopedItem(user, item); }
function filterShelfStockThresholdsForUser(items, user) {
  return (items || []).filter(o => canViewShelfStockThreshold(user, o));
}
// stocktakeSessions (📋 Kiểm Kê, Tab 1 "Kỳ Kiểm Kê", Phase 1 MVP, 11/2026) — PHÁT HIỆN lúc code Tab 1:
// collection này KHÔNG nằm trong danh sách chặn ở routes/data.js (chỉ employeeProfiles/laborContracts/...
// mới chặn hẳn), nên nếu không lọc ở đây, GET /api/data chung sẽ trả NGUYÊN mọi kỳ kiểm kê của MỌI siêu
// thị cho MỌI tài khoản đã đăng nhập (kể cả không có bất kỳ quyền kiemKe* nào) — rò rỉ tên kỳ/thời gian
// giữa các siêu thị, dù route /api/stocktake/sessions riêng (routes/stocktake.js) đã lọc đúng theo dept.
// Chưa có khái niệm "xem chéo nhiều siêu thị" (kiểu shelfReportView {all,depts}) cho Kiểm Kê ở Phase 1
// này — chỉ admin hoặc đúng siêu thị mình mới xem được, đơn giản hơn canViewShelfScopedItem() ở trên.
function canViewStocktakeSession(user, item) {
  if (!user || !item) return false;
  if (user.perms?.admin) return true;
  return item.dept === user.dept;
}
function filterStocktakeSessionsForUser(items, user) {
  return (items || []).filter(o => canViewStocktakeSession(user, o));
}
// stocktakeCounts (Tab 2/3/4 Gom Mã/Kiểm Đếm/Kiểm Soát, 12/2026) — CÙNG lý do/khuôn stocktakeSessions
// ngay trên. Lưu ý: phạm vi THẬT của Kiểm Kê là allowlist theo (user × siêu thị × quầy kệ), có thể vượt
// ra ngoài "đúng dept hồ sơ của mình" (VD Giám Sát Vùng được cấp quyền nhiều siêu thị khác dept gốc) —
// nhưng đó là phạm vi phục vụ bởi route RIÊNG /api/stocktake/counts (tự tra allowlist thật). Ở ĐÂY chỉ
// cần chặn ĐÚNG lớp "không lộ chéo siêu thị qua GET /api/data chung" (an toàn, không phải lớp phân quyền
// đầy đủ) — admin/đúng dept hồ sơ mới thấy qua kênh GET /api/data chung, giống mức bảo vệ tối thiểu đã
// áp dụng cho stocktakeSessions.
function canViewStocktakeCount(user, item) {
  if (!user || !item) return false;
  if (user.perms?.admin) return true;
  return item.dept === user.dept;
}
function filterStocktakeCountsForUser(items, user) {
  return (items || []).filter(o => canViewStocktakeCount(user, o));
}
// stocktakeShelfConfirmations (Tab 6 Xác Nhận, 12/2026) — CÙNG lý do/khuôn stocktakeCounts ngay trên.
function canViewStocktakeShelfConfirmation(user, item) {
  if (!user || !item) return false;
  if (user.perms?.admin) return true;
  return item.dept === user.dept;
}
function filterStocktakeShelfConfirmationsForUser(items, user) {
  return (items || []).filter(o => canViewStocktakeShelfConfirmation(user, o));
}
// stocktakeShelfKiemSoatConfirmations/stocktakeShelfGomMaConfirmations (Tab 6 Xác Nhận Kiểm Soát/Gom
// Mã, 12/2026) — LỖI ĐÃ VÁ (phát hiện ở đợt audit chuyên sâu 12/2026): 2 collection "song sinh" thêm
// SAU stocktakeShelfConfirmations (Kiểm Đếm) bị BỎ SÓT khỏi cả nơi lọc này lẫn
// MODULE_ACCESS_GATED_COLLECTIONS.kiemKe — để lộ chéo siêu thị (dept/shelfLocationId/
// confirmedBy/confirmedByName) cho MỌI tài khoản đã đăng nhập qua GET /api/data chung, kể cả không có
// quyền/bị tắt hẳn moduleAccess.kiemKe. Dùng lại ĐÚNG khuôn canViewStocktakeShelfConfirmation() ngay
// trên (cùng bản chất dữ liệu, chỉ khác tên collection).
function filterStocktakeShelfKiemSoatConfirmationsForUser(items, user) {
  return (items || []).filter(o => canViewStocktakeShelfConfirmation(user, o));
}
function filterStocktakeShelfGomMaConfirmationsForUser(items, user) {
  return (items || []).filter(o => canViewStocktakeShelfConfirmation(user, o));
}
// kiemKeShelfLocations (Tab 5, 12/2026) — danh mục quầy kệ RIÊNG của Kiểm Kê (tách khỏi shelfLocations
// dùng chung với Kiểm Soát Hàng Hóa). Hiện cho: admin; người có kiemKeUserAccessManage (Tab 8 cần thấy
// MỌI siêu thị để gán quyền chéo — VD Giám Sát Vùng); đúng dept hồ sơ của user; HOẶC user có allowlist
// Kiểm Kê (stocktakeUserAccess) bất kỳ tại dept đó (đã có thao tác thật ở siêu thị khác dept hồ sơ).
// 12/2026, MỞ RỘNG thêm 2 nhánh (theo yêu cầu người dùng: "gán quyền Khoá/Mở Khoá hoặc Xác Nhận siêu thị
// nào thì tự động xem được luôn, không cần gán thêm allowlist Tab 8 riêng"): người có phạm vi
// kiemKeShelfLockManage (Khoá/Mở Khoá Quầy Kệ, Tab 5 riêng) HOẶC kiemKeConfirmDo (Xác Nhận Toàn Bộ Đợt,
// Tab 6) đúng dept đó — cả 2 quyền này giờ VÔ NGHĨA trên giao diện nếu không kèm xem được quầy kệ của
// đúng siêu thị được gán. require() lib/stocktakeEngine.js tại chỗ (không require ở đầu file) để tránh
// phụ thuộc vòng nếu sau này stocktakeEngine.js cần dùng ngược lại module này.
function canViewKiemKeShelfLocation(user, item, data) {
  if (!user || !item) return false;
  if (user.perms?.admin || user.perms?.kiemKeUserAccessManage) return true;
  if (item.dept === user.dept) return true;
  const { canManageStocktakeShelfLock, canManageStocktakeShelfLockForDept, canConfirmStocktake, canConfirmStocktakeForDept } = require('./stocktakeEngine');
  if (canManageStocktakeShelfLock(user) && canManageStocktakeShelfLockForDept(user, item.dept)) return true;
  if (canConfirmStocktake(user) && canConfirmStocktakeForDept(user, item.dept)) return true;
  const access = Array.isArray(data?.stocktakeUserAccess) ? data.stocktakeUserAccess : [];
  return access.some(a => a.username === user.username && a.dept === item.dept && (a.canGomMa === true || a.canKiemDem === true || a.canKiemSoat === true));
}
function filterKiemKeShelfLocationsForUser(items, user, data) {
  return (items || []).filter(o => canViewKiemKeShelfLocation(user, o, data));
}
// stocktakeUserAccess (Tab 8 Cấu Hình Người Dùng, 12/2026) — đây là DỮ LIỆU CẤU HÌNH QUYỀN (ai được quét
// quầy kệ nào), không phải hồ sơ nghiệp vụ theo dept — lộ ra cho nhân viên quét hàng thường sẽ cho họ
// biết đồng nghiệp khác được cấp quyền gì (không nguy hiểm bằng dữ liệu cá nhân nhưng vẫn không nên lộ
// tràn lan). CHỈ admin/kiemKeUserAccessManage mới xem được qua GET /api/data chung — khớp ĐÚNG quyền
// quản lý màn Tab 8 thật (canManageStocktakeUserAccess(), routes/stocktake.js).
function canViewStocktakeUserAccess(user) {
  return !!(user?.perms?.admin || user?.perms?.kiemKeUserAccessManage);
}
function filterStocktakeUserAccessForUser(items, user) {
  return canViewStocktakeUserAccess(user) ? (items || []) : [];
}
// operationExecutionPeriods: mirror ĐÚNG phạm vi xem của hồ sơ NGUỒN (operationStoreOpenings/
// operationRepairs) — 1 kỳ chỉ nên lộ cho đúng người xem được hồ sơ mà kỳ đó thuộc về.
function canViewOperationExecutionPeriod(user, item, appData) {
  if (!user) return false;
  const sourceList = item.sourceType === 'OPERATION_REPAIR' ? appData?.operationRepairs : appData?.operationStoreOpenings;
  const sourceRecord = (sourceList || []).find(r => r.id === item.sourceId);
  if (!sourceRecord) return false;
  return item.sourceType === 'OPERATION_REPAIR'
    ? canViewOperationRepair(user, sourceRecord, appData)
    : canViewOperationStoreOpening(user, sourceRecord, appData);
}
function filterOperationExecutionPeriodsForUser(items, user, appData) {
  return (items || []).filter(p => canViewOperationExecutionPeriod(user, p, appData));
}

// operationWorkItems (cây công việc Thực hiện/Nghiệm thu của Vận Hành, xem lib/operationWorkItemStore.js)
// — LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Cao, cụm file upload): collection này KHÔNG có phạm vi
// xem độc lập, mà LỒNG theo hồ sơ NGUỒN (sourceType/sourceId trỏ về operationStoreOpenings/
// operationRepairs, xem gate tương ứng ở routes/data.js) — mirror ĐÚNG canViewOperationExecutionPeriod()
// ngay trên (cùng shape sourceType/sourceId). Trước đây findOwningRecord() (lib/fileAuthz.js) hoàn toàn
// vắng mặt collection này, khiến file đính kèm qua "Trường Bổ Sung" (Tải tệp/Tải nhiều tệp,
// OPERATION_WORK_ITEM) rơi vào FAIL-OPEN — lộ tên/mô tả/người phụ trách công việc nội bộ siêu thị khác
// phòng ban cho bất kỳ ai đã đăng nhập.
function canViewOperationWorkItem(user, item, appData) {
  if (!user) return false;
  const sourceList = item.sourceType === 'OPERATION_REPAIR' ? appData?.operationRepairs : appData?.operationStoreOpenings;
  const sourceRecord = (sourceList || []).find(r => r.id === item.sourceId);
  if (!sourceRecord) return false;
  return item.sourceType === 'OPERATION_REPAIR'
    ? canViewOperationRepair(user, sourceRecord, appData)
    : canViewOperationStoreOpening(user, sourceRecord, appData);
}

// Ticket helpdesk IT nội bộ có thể chứa thông tin tài khoản/sự cố cá nhân — chỉ đội Hỗ Trợ IT
// (itManage/admin) và chính người tạo được xem, KHÔNG mở rộng theo phòng ban (khớp canViewItTicket()
// ở public/index.html — phạm vi hẹp hơn hẳn các module dept-workflow khác ở trên). Ngoại lệ DUY NHẤT:
// người được IT chủ động chỉ định "có trách nhiệm" phê duyệt (escalateItTicket() ở lib/recordActions.js)
// cũng xem được ĐÚNG 1 ticket đó — không mở cả danh sách, cùng nguyên lý người duyệt phòng ban ở
// canViewItPriceApproval() trên, nhưng thu hẹp về đúng 1 bản ghi họ được hỏi ý kiến.
// 4-state model (10/2026, xác nhận qua AskUserQuestion — admin có thể TỰ CHỌN mở rộng nếu muốn, dù
// mặc định (key vắng mặt) vẫn giữ ĐÚNG phạm vi hẹp cố ý từ trước — defaultMode 'CREATOR_ONLY'): thêm
// nhánh mode 'DEPT' (cùng phòng ban người tạo ticket tự động xem) + extraViewers/managerCanView, tương
// tự 11 module gốc. forceOwnDept:true (lib/createValidation.js) nên item.dept luôn = dept của creator.
function canViewItSupportTicket(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.itManage || item.creator === user.username || item.approvalApprover === user.username) return true;
  if (item.dept && item.dept === user.dept && deptAutoViewOn(appData, 'itTicket', 'CREATOR_ONLY')) return true;
  return extraViewScopeAllows(user, appData, 'itTicket', item.creator);
}

function filterItSupportTicketsForUser(items, user, appData) {
  return (items || []).filter(t => canViewItSupportTicket(user, t, appData));
}

// Khớp khối lọc trong renderMeetings() (public/index.html): scopeAllows({}) HOẶC chính người tạo HOẶC
// người có vai trò "quản lý phòng họp" dùng chung toàn công ty (meetingApprove/meetingCancel — không
// theo phòng ban, luôn cần thấy mọi lịch để xử lý).
// Làm gọn phân quyền Phòng Họp (10/2026, yêu cầu người dùng — đã xác nhận): bỏ hẳn quyền meetingView
// {all,depts} riêng — scope truyền vào scopeAllows() giờ là {} (rỗng), chỉ còn 2 lớp vẫn hoạt động của
// hàm đó: (1) cùng phòng ban + deptAutoViewOn('meeting') (cấu hình RIÊNG ở "Phạm Vi Xem Theo Phòng Ban",
// deptViewScopeConfig — KHÔNG đụng gì ở đây, vẫn độc lập như trước), (2) extraViewScopeAllows (người
// xem thêm/quản lý trực tiếp). Quyền TẠO (meetingBook, lib/createValidation.js) và quyền XEM giờ tách
// bạch hoàn toàn — không còn bảng phòng ban nào gán kiểu "xem được phòng ban X" riêng cho Phòng Họp nữa.
// canViewMeeting() — 11/2026: đã bỏ nhánh approver theo meetingDeptWorkflows (theo yêu cầu người dùng
// "bỏ luôn quy trình phòng họp cho đỡ nhầm" — xem canDecideMeeting() ở lib/recordActions.js, đã bỏ cùng
// đợt) — CHỈ còn quyền phẳng meetingApprove (áp dụng chung toàn công ty) mới có thêm quyền xem ngoài
// phạm vi thường (sở hữu/cùng phòng ban/quản lý trực tiếp).
function canViewMeeting(user, meeting, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (meeting.creator === user.username) return true;
  if (isParticipant(user, meeting)) return true; // người được mời họp, dù khác phòng (v33.31)
  if (scopeAllows(user, {}, meeting.dept, 'meeting', appData, meeting.creator)) return true;
  return !!(user.perms?.meetingApprove || user.perms?.meetingCancel || user.perms?.meetingReportView);
}

function filterMeetingsForUser(meetings, user, appData) {
  return (meetings || []).filter(m => canViewMeeting(user, m, appData));
}

// Khớp isMeetingMinutesAttendee()/canViewMeetingMinutesRecord() (public/index.html): admin, quyền
// minutesView (xem toàn bộ), người tạo, hoặc có tên khớp (không phân biệt hoa/thường, đã trim) trong
// thành phần tham dự của chính biên bản đó — Biên Bản Họp KHÔNG có khái niệm phòng ban để scopeAllows.
// Dòng tham dự viên có hasAccount === 'YES' + username thì so khớp CHÍNH XÁC theo username, KHÔNG
// dùng tên hiển thị nữa: trước đây hàm này chỉ so tên (đã trim, không phân biệt hoa/thường) cho MỌI
// dòng, nên 2 nhân viên TRÙNG TÊN HIỂN THỊ (rất thường gặp ở công ty đông người — "Nguyễn Văn A") đều
// xem được biên bản họp chỉ mời 1 trong 2. Người lập biên bản đã chỉ đích danh tài khoản ở đúng những
// dòng này (xem applyAttendeeSystemUser()/resolveAttendeeAccountInput() ở public/index.html — ô tên
// biến thành dropdown chọn tài khoản khi bật "Có tài khoản"), nên username là danh tính chuẩn xác duy
// nhất, không có lý do gì phải suy đoán lại từ tên.
//
// Dòng KHÔNG có tài khoản (khách mời/đối tác bên ngoài, hasAccount !== 'YES' hoặc chưa gán username)
// vẫn so theo tên như cũ — đó là tất cả những gì biên bản biết về họ, đổi đi sẽ làm mất quyền xem của
// các biên bản cũ/tham dự viên nhập tay.
function isMeetingMinutesAttendeeServer(user, m) {
  const uname = (user.name || '').trim().toLowerCase();
  const uUsername = (user.username || '').trim();
  return (m.attendees || []).some(a => {
    const aUsername = (a.username || '').trim();
    if (a.hasAccount === 'YES' && aUsername) return !!uUsername && aUsername === uUsername;
    return !!uname && (a.name || '').trim().toLowerCase() === uname;
  });
}

function canViewMeetingMinutes(user, m) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (user.perms?.minutesView) return true;
  if (m.creator === user.username) return true;
  return isMeetingMinutesAttendeeServer(user, m);
}

function filterMeetingMinutesForUser(meetingMinutes, user) {
  return (meetingMinutes || []).filter(m => canViewMeetingMinutes(user, m));
}

// Khớp canViewTaskRecord() (public/index.html) — trước đây GET /api/data trả nguyên mảng data.tasks
// cho MỌI người đã đăng nhập (không qua bước lọc nào, khác 9 collection khác đã có filter...ForUser ở
// trên), dù canViewTaskRecord() chỉ dùng để ẨN Ở GIAO DIỆN: gọi thẳng API vẫn thấy được title/
// description (thường là "Ý kiến chỉ đạo" nội bộ sao chép từ Biên bản họp/Văn bản trình)/hạn hoàn
// thành/người liên quan của MỌI công việc công ty, kể cả không có quyền taskView và không liên quan.
// appData (tuỳ chọn) — chỉ cần khi muốn áp dụng nhánh "trưởng phòng xem việc nhân viên" (đọc
// appData.users để đi ngược cây Cơ Cấu Tổ Chức qua isManagerOf()); gọi thiếu appData vẫn hoạt động
// đúng như trước (bỏ qua nhánh này) — giữ tương thích ngược cho các chỗ gọi khác chưa cần.
// 4-state model (10/2026, xác nhận qua AskUserQuestion): Công Việc KHÔNG có khái niệm "người tạo" như
// 11 module kia — người BẮT BUỘC phải thấy là người ĐƯỢC GIAO việc (assignedTo), không phải người giao
// (assignedBy). Người dùng xác nhận coi "người tạo" = NGƯỜI GIAO VIỆC (assignedBy); lớp assignedTo/
// collaborators/manager-của-assignedTo ở trên LUÔN LÀ LỚP CỐ ĐỊNH, không đụng tới — deptViewScopeConfig
// CHỈ kiểm soát thêm việc NGƯỜI KHÁC không liên quan có thấy hay không: mode 'DEPT' = cùng phòng ban của
// NGƯỜI GIAO việc tự động xem (tính năng MỚI — Task trước đây hoàn toàn không có khái niệm phòng ban),
// extraViewers/managerCanView áp dụng theo assignedBy (managerCanView ở đây gần như no-op vì quản lý
// của assignedTo đã luôn thấy ở nhánh isManagerOf() trên, nhưng vẫn cộng thêm quản lý CỦA NGƯỜI GIAO
// việc cho đúng khuôn chung). defaultMode 'CREATOR_ONLY' (xem DEPT_VIEW_SCOPE_MODULES) — key vắng mặt
// giữ ĐÚNG hành vi gốc (không có lớp bystander nào), không âm thầm mở thêm quyền xem khi admin chưa cấu
// hình.
function canViewTaskRecord(user, t, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (user.perms?.taskView) return true;
  if (t.assignedTo === user.username || t.assignedBy === user.username || (t.collaborators || []).includes(user.username)) return true;
  if (isManagerOf(user.username, t.assignedTo, appData?.users)) return true;
  const assigner = (appData?.users || []).find(u => u.username === t.assignedBy);
  if (assigner?.dept && assigner.dept === user.dept && deptAutoViewOn(appData, 'task', 'CREATOR_ONLY')) return true;
  return extraViewScopeAllows(user, appData, 'task', t.assignedBy);
}

function filterTasksForUser(tasks, user, appData) {
  return (tasks || []).filter(t => canViewTaskRecord(user, t, appData));
}

// Đồng Phục: Hành Chính (uniformManage/admin) xem trọn vẹn mọi kỳ. Giám Đốc Siêu Thị (uniformStoreManage)
// chỉ được biết phần phân bổ CỦA SIÊU THỊ MÌNH trong 1 kỳ — không chỉ ẩn nguyên cả kỳ, mà lọc bớt
// allocations[] xuống còn ĐÚNG 1 phần tử của họ (các siêu thị khác trong cùng kỳ không liên quan gì tới
// họ, không cần thấy số lượng phân bổ của siêu thị khác). Kỳ không còn phần tử nào khớp thì ẩn hẳn.
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Trung bình): trước đây hàm này chỉ kiểm cờ quyền THÔ
// (uniformStoreManage → true ngay, không xét item), LỎNG HƠN HẲN filterUniformPeriodsForUser() ngay dưới
// (bộ lọc THẬT dùng ở GET /api/data) — bộ lọc đó với uniformStoreManage (không kèm uniformManage/
// uniformApprove) chỉ cho thấy kỳ approvalStatus APPROVED (hoặc chưa có field) VÀ có allocations khớp
// đúng dept của họ. Vì lib/fileAuthz.js dispatch file đính kèm "Trường Bổ Sung" của uniformPeriods qua
// ĐÚNG hàm này, 1 Giám Đốc Siêu Thị đoán/biết đúng URL file của 1 kỳ CHƯA duyệt hoặc chỉ có allocations
// của siêu thị KHÁC vẫn xem/tải được — dù kỳ đó không bao giờ hiện trong danh sách họ thấy qua GET
// /api/data. Nay soi ĐÚNG per-item, mirror 1:1 logic filterUniformPeriodsForUser().
function canViewUniformPeriod(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.uniformManage || user.perms?.uniformApprove) return true;
  if (!user.perms?.uniformStoreManage) return false;
  if (item?.approvalStatus && item.approvalStatus !== 'APPROVED') return false;
  return (item?.allocations || []).some(a => a.dept === user.dept);
}

// approvalStatus (Phase 2): kỳ CHƯA được duyệt (PENDING_APPROVAL) hoặc đã REJECTED thì Giám Đốc Siêu
// Thị không cần thấy allocations của kỳ đó nữa (chưa/không thể xác nhận được gì) — ẩn hẳn, khác
// uniformManage/admin vẫn thấy TOÀN BỘ kể cả đang chờ duyệt (họ là người tạo/theo dõi tiến độ duyệt).
// Kỳ tạo TRƯỚC Phase 2 (không có field approvalStatus) coi như đã được chấp nhận — vẫn hiện như cũ.
function filterUniformPeriodsForUser(items, user) {
  if (!user) return [];
  // uniformApprove: cùng lý do ở canViewUniformPeriod() ngay trên — người CHỈ duyệt (không tạo/quản lý
  // kỳ) vẫn cần thấy TOÀN BỘ kỳ (kể cả PENDING_APPROVAL, kể cả allocations của MỌI siêu thị) để duyệt
  // được, không bị cắt xén như Giám Đốc Siêu Thị (uniformStoreManage) ở nhánh dưới.
  if (user.perms?.admin || user.perms?.uniformManage || user.perms?.uniformApprove) return items || [];
  if (!user.perms?.uniformStoreManage) return [];
  return (items || [])
    .filter(p => !p.approvalStatus || p.approvalStatus === 'APPROVED')
    .map(p => ({ ...p, allocations: (p.allocations || []).filter(a => a.dept === user.dept) }))
    .filter(p => p.allocations.length > 0);
}

// uniformIssuances: Hành Chính xem hết (theo dõi SL thực tế đã cấp toàn công ty); Giám Đốc Siêu Thị chỉ
// xem đúng lịch sử cấp phát của siêu thị mình. THÊM (yêu cầu xác nhận đã nhận): BẤT KỲ nhân viên nào
// cũng xem được ĐÚNG các phiếu của CHÍNH MÌNH (employeeUsername === user.username), dù không có quyền
// uniformManage/uniformStoreManage — trước đây nhân viên thường không có lát cắt xem nào ở đây, không
// thể tự xác nhận đã nhận (xem tab "Đồng Phục Của Tôi" ở Hồ Sơ Cá Nhân, public/index.html #profileModal).
function canViewUniformIssuance(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  if (item.employeeUsername === user.username) return true;
  return !!(user.perms?.uniformStoreManage && item.dept === user.dept);
}

function filterUniformIssuancesForUser(items, user) {
  return (items || []).filter(t => canViewUniformIssuance(user, t));
}

// uniformStockAdjustments (Hỏng/Hủy/Thu hồi): cùng phạm vi xem như uniformIssuances.
// LỖI ĐÃ VÁ (12/2026, theo yêu cầu "Phiếu Thu Hồi Đồng Phục Từ Nhân Viên" + tab "Của Tôi" cho nhân
// viên tự xác nhận): trước đây THIẾU hẳn nhánh tự xem bản ghi CỦA CHÍNH MÌNH (khác hẳn
// canViewUniformIssuance() ngay trên đã có `item.employeeUsername === user.username`) — nhân viên bị
// thu hồi đồng phục (source='EMPLOYEE') không bao giờ thấy được chính bản ghi của mình qua
// GET /api/data/lazy/uniform nếu không có uniformManage/uniformStoreManage, nên không thể tự xác nhận
// đã trả (acknowledgeUniformStockAdjustment() vẫn hoạt động đúng nếu gọi thẳng qua id, nhưng client
// không bao giờ render được nút vì DB.uniformStockAdjustments rỗng với họ).
function canViewUniformStockAdjustment(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  if (item.source === 'EMPLOYEE' && item.employeeUsername === user.username) return true;
  return !!(user.perms?.uniformStoreManage && item.dept === user.dept);
}

function filterUniformStockAdjustmentsForUser(items, user) {
  return (items || []).filter(t => canViewUniformStockAdjustment(user, t));
}

// uniformTransfers (Phase 2 — điều chuyển kho giữa các siêu thị): uniformManage/uniformApprove/admin
// xem hết (theo dõi toàn bộ điều chuyển + hàng chờ duyệt); Giám Đốc Siêu Thị chỉ xem các yêu cầu LIÊN
// QUAN tới siêu thị mình (là nguồn HOẶC đích) — khác uniformIssuances/uniformStockAdjustments (chỉ 1
// dept) vì 1 điều chuyển luôn đụng tới ĐÚNG 2 siêu thị.
function canViewUniformTransfer(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.uniformManage || user.perms?.uniformApprove) return true;
  return !!(user.perms?.uniformStoreManage && (item.sourceDept === user.dept || item.targetDept === user.dept));
}

function filterUniformTransfersForUser(items, user) {
  return (items || []).filter(t => canViewUniformTransfer(user, t));
}

// ===== Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js) =====
// uniformStockIns (sổ nhập kho trung tâm): CHỈ Hành Chính (uniformManage/admin) xem được — siêu thị
// không cần biết chi tiết từng lần nhập kho (ngày, ghi chú, ai nhập), chỉ tương tác qua kết quả đối soát
// do Hành Chính tự xử lý (đúng thiết kế — xem lib/uniformCentralRegistration.js).
function canViewUniformStockIn(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformManage);
}
function filterUniformStockInsForUser(items, user) {
  return canViewUniformStockIn(user) ? (items || []) : [];
}

// uniformRegPeriods (kỳ đăng ký): KHÔNG có nội dung nhạy cảm (chỉ tên/ghi chú/danh mục/hạn đăng ký) —
// bất kỳ ai còn quyền vào module "Đồng Phục" (đã gác ở MODULE_ACCESS_GATED_COLLECTIONS.uniform/
// hasModuleAccessServer tại nơi gọi) đều cần thấy ĐẦY ĐỦ danh sách kỳ để biết mà đăng ký.
// v33.70: số thiếu, lý do chốt không phân bổ thêm và lịch sử sửa kỳ là việc nội bộ của Hành Chính, không gửi cho siêu thị.
function filterUniformRegPeriodsForUser(items, user) {
  if (!user) return [];
  if (user.perms?.admin || user.perms?.uniformManage) return items || [];
  return (items || []).map(({ noMore, editHistory, ...p }) => p);
}

// uniformRegistrations: Hành Chính (uniformManage/admin) xem toàn bộ (đối soát mọi siêu thị); người có
// uniformRegister/uniformStoreManage CHỈ xem đăng ký của đúng siêu thị mình.
function canViewUniformRegistration(user, item) {
  if (!user || !item) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  return !!(item.dept === user.dept && (user.perms?.uniformStoreManage || user.perms?.uniformRegister));
}
function filterUniformRegistrationsForUser(items, user) {
  return (items || []).filter(r => canViewUniformRegistration(user, r));
}

// onboardingProgress (Đào Tạo Tân Binh — "Phân Công"): trước đây KHÔNG có lớp lọc nào ở đây — lộ trọn
// vẹn qua GET /api/data cho BẤT KỲ ai đã đăng nhập, kể cả stage3Note (nhận xét đánh giá tự do của quản
// lý về nhân viên, dữ liệu riêng tư cùng bản chất với hrFeedback). 3 nhóm được xem: (1) trainingManage/
// admin — quản lý toàn bộ module; (2) chính nhân viên được phân công — xem tiến độ của mình; (3) quản
// lý CÙNG PHÒNG BAN/SIÊU THỊ với nhân viên đó (tái dùng ĐÚNG canEvaluateOnboardingStage3() ở
// lib/recordActions.js — so dept THẬT hiện tại của nhân viên, không snapshot, cùng lý do đã giải thích
// ở đó: nhân viên chuyển phòng ban giữa chừng thì quản lý MỚI xem/đánh giá được, không kẹt vào quản lý
// CŨ).
function canViewOnboardingProgress(user, item, appData) {
  if (!user) return false;
  // 11/2026: cùng ghi chú ở sanitizeTrainingTestsForUser() — quyền XEM giữ riêng admin.
  if (user?.perms?.admin || canManageTraining(user)) return true;
  if (item.employeeUsername === user.username) return true;
  const traineeUser = (appData?.users || []).find(u => u.username === item.employeeUsername);
  return canEvaluateOnboardingStage3(user, traineeUser);
}

function filterOnboardingProgressForUser(items, user, appData) {
  return (items || []).filter(p => canViewOnboardingProgress(user, p, appData));
}

// licenses (Hành Chính — Giấy Phép): quyền PHẲNG riêng module (không theo phòng ban) — admin/
// licenseApprove/licenseView xem hết, người tạo luôn xem được hồ sơ của chính mình (cùng nguyên tắc
// "chính chủ luôn xem được" áp dụng xuyên suốt hệ thống), không ai khác truy cập được.
function canViewLicense(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.licenseApprove || user.perms?.licenseView) return true;
  return item.creator === user.username;
}

function filterLicensesForUser(items, user) {
  return (items || []).filter(l => canViewLicense(user, l));
}

// hrFeedback (Nhân Sự — "HCRC Đồng Hành"): RIÊNG TƯ theo đúng nghĩa hẹp nhất trong toàn hệ thống —
// chỉ CHÍNH người hỏi và bộ phận Nhân Sự (nhanSuManage/admin) đọc được; KHÔNG có nhánh phòng ban nào
// (đồng nghiệp/trưởng phòng cùng đơn vị cũng không thấy). Đây là lý do câu hỏi HCRC Đồng Hành phải
// nằm ở collection riêng chứ không tái dùng internalPosts (bảng tin CÔNG KHAI).
// KHÔNG còn admin bypass (11/2026, mở rộng "Nhân Sự" — xem chú thích tại canManageHrFeedback()
// ở lib/recordActions.js).
function canViewHrFeedback(user, item) {
  if (!user) return false;
  if (user.perms?.nhanSuManage) return true;
  return item.creator === user.username;
}

function filterHrFeedbackForUser(items, user) {
  return (items || []).filter(q => canViewHrFeedback(user, q));
}

// hrProcesses (Nhân Sự > Onboarding/Offboarding v2 — checklist theo giai đoạn, xem
// lib/createValidation.js/lib/recordActions.js): phạm vi RỘNG HƠN canViewHrFeedback() ở trên vì quy
// trình có nhiều bên liên quan cùng theo dõi tiến độ (HR, IT, Tài chính, Quản lý trực tiếp, người được
// giao việc riêng) — không chỉ người tạo. hrViewAll (thay cho nhanSuManage cứng trước đây) xem TOÀN BỘ.
function canViewHrProcess(user, item) {
  if (!user) return false;
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): hrProcesses (Onboarding/Offboarding) trước đây hoàn
  // toàn không gác Khối 0 — khác các module con "quyền chi tiết riêng" (car/meeting/vpp/budget/orgChart)
  // hàm này CHƯA từng gọi hasModuleAccessServer(), nên tắt moduleAccess.hrLifecycle cho 1 tài khoản còn
  // giữ hrOnboardingManage/hrOffboardingManage vẫn đọc được toàn bộ dữ liệu nhạy cảm (SĐT/email/ngày
  // nghỉ việc/lý do...) qua GET /api/data.
  if (!hasModuleAccessServer(user, 'hrLifecycle')) return false;
  // hrViewAll KHÔNG còn admin bypass (11/2026, mở rộng "Nhân Sự" — xem canManageHrFeedback() ở
  // lib/recordActions.js).
  if (user.perms?.hrViewAll) return true;
  if (item.creator === user.username) return true;
  if (item.directManagerUsername && item.directManagerUsername === user.username) return true;
  if (item.processType === 'ONBOARDING' && user.perms?.hrOnboardingManage) return true;
  if (item.processType === 'OFFBOARDING' && user.perms?.hrOffboardingManage) return true;
  return (item.tasks || []).some(t => {
    if (t.assignedToUsername === user.username) return true;
    if (t.assignedToUsername) return false;
    if (t.department === 'IT') return !!user.perms?.itManage;
    if (t.department === 'FINANCE') return !!user.perms?.paymentManage;
    return false;
  });
}
function filterHrProcessesForUser(items, user) {
  return (items || []).filter(q => canViewHrProcess(user, q)).map(q => redactHrProcess(user, q));
}
// Người chỉ được giao việc trong quy trình (IT, kế toán, quản lý trực tiếp...) không cần biết lương, giấy tờ tuỳ thân, địa chỉ (v33.15).
// Quy đổi phép năm chưa nghỉ (tính ra được lương) chỉ gửi cho người làm lương, thanh toán.
const HR_PROCESS_PRIVATE = ['plannedBaseSalary', 'nationalId', 'nationalIdIssueDate', 'nationalIdIssuePlace', 'dateOfBirth', 'currentAddress', 'permanentAddress'];
function redactHrProcess(user, item) {
  const p = user?.perms || {};
  if (!item || p.hrViewAll || item.creator === user?.username || p[item.processType === 'OFFBOARDING' ? 'hrOffboardingManage' : 'hrOnboardingManage']) return item;
  const out = { ...item }; HR_PROCESS_PRIVATE.forEach(k => delete out[k]);
  if (!p.paymentManage && !p.hrPayrollManage && (item.tasks || []).some(t => t.leavePayoutInfo)) out.tasks = item.tasks.map(({ leavePayoutInfo, ...t }) => t);
  return out;
}

// careerPathConfirmations (Đào Tạo — mốc "Xác nhận hoàn thành cấp bậc" của Lộ Trình Thăng Tiến): trước
// đây KHÔNG được lọc lại ở server (chỉ ẩn ở client), để lộ toàn bộ mốc thăng tiến của MỌI nhân viên
// (username/dept/thời điểm xác nhận từng cấp) cho bất kỳ ai gọi thẳng GET /api/data — audit Đợt 5, Giai
// đoạn 4 (Thấp, vì bản thân dữ liệu không có điểm số/câu trả lời, chỉ là mốc tiến trình). Cùng khuôn
// canViewHrFeedback() ở trên: admin/trainingManage xem hết, còn lại chỉ chính chủ (username) xem được
// mốc của mình.
function canViewCareerPathConfirmation(user, item) {
  if (!user) return false;
  // 11/2026: cùng ghi chú ở sanitizeTrainingTestsForUser() — quyền XEM giữ riêng admin.
  if (user?.perms?.admin || canManageTraining(user)) return true;
  return item.username === user.username;
}

function filterCareerPathConfirmationsForUser(items, user) {
  return (items || []).filter(c => canViewCareerPathConfirmation(user, c));
}

// itServiceRenewals (Hỗ Trợ IT — Gia Hạn Dịch Vụ CNTT): quyền PHẲNG itServiceRenewalManage (10/2026 tách
// khỏi itManage), KHÔNG có nhánh "chính chủ luôn xem được" như licenses ở trên — đây là danh mục nội bộ
// đội IT dùng CHUNG cho cả đội (mọi mục do bất kỳ ai trong đội tạo đều phải thấy được bởi cả đội), không
// phải hồ sơ cá nhân từng người.
function canViewItServiceRenewal(user) {
  return !!(user?.perms?.admin || user?.perms?.itServiceRenewalManage);
}

function filterItServiceRenewalsForUser(items, user) {
  return canViewItServiceRenewal(user) ? (items || []) : [];
}

// paymentRequests (Tổng Hợp — Thanh Toán): hồ sơ TÀI CHÍNH (số tiền, các đợt thanh toán, đơn vị chịu
// trách nhiệm, tham chiếu hợp đồng/nhà cung cấp qua sourceCode) — trước đây là collection nhạy cảm DUY
// NHẤT còn lại KHÔNG được lọc lại ở GET /api/data (xem routes/data.js): bất kỳ ai đã đăng nhập gọi
// thẳng API đều đọc được TOÀN BỘ đề nghị thanh toán của MỌI phòng ban, dù giao diện (renderPaymentRequests()
// ở public/index.html) chỉ mở nút thao tác cho canManagePaymentRequestsClient(). Kế toán (paymentManage)
// /admin xem hết (họ duyệt & xác nhận thanh toán cho toàn công ty); còn lại chỉ thấy đề nghị của ĐÚNG
// phòng ban mình — cùng khuôn so sánh dept như canViewBudgetEntry() ở trên (hồ sơ của cả ĐƠN VỊ, không
// phải cá nhân, nên không có nhánh "chính người tạo"). dept của đề nghị luôn là đơn vị custodian/đơn vị
// đề xuất nguồn, xem startContractPayment()/startOfficePayment() ở lib/recordActions.js.
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026): paymentRequests là module DUY NHẤT trong toàn bộ engine
// dept-workflow (docs/submissions/carRegs/officeReqs/contracts/itPriceApprovals/budgetEntries/
// operationOrders) CHƯA từng có nhánh "đang là người duyệt theo quy trình" ở đây — trong khi
// paymentDeptWorkflows[dept] hoàn toàn có thể cấu hình 1 người duyệt KHÁC phòng ban với đề nghị (VD kế
// toán trung tâm duyệt hộ nhiều phòng ban khác — dept của đề nghị = phòng ban ĐỀ XUẤT/custodian, không
// phải phòng ban của người duyệt, xem startContractPayment()/startOfficePayment() ở lib/recordActions.js).
// Người chỉ được liệt kê tên ở bước duyệt (KHÔNG có cờ phẳng paymentManage) sẽ KHÔNG BAO GIỜ thấy được
// đề nghị cần duyệt — hồ sơ kẹt vĩnh viễn dù applyWorkflowAction()/canApproveStep() vẫn cho họ duyệt nếu
// gọi thẳng API. public/js/core.js (canAccessPaymentModule())/core-approvalhub.js đã sẵn sàng cho kịch
// bản "approver khác phòng ban không có paymentManage" từ trước — server giờ mới theo kịp.
function canViewPaymentRequest(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  // LỖI ĐÃ VÁ (đợt audit v25.51→v25.63): nhánh paymentManage KHÔNG re-check Mục 0
  // (paymentManageTab) như client đã làm (module-thanhtoan.js) — cùng lớp lỗ hổng đã vá cho
  // Công & Phép (canSeeHacManageAll). Admin tắt tab "Quản Lý Thanh Toán" cho 1 user nhưng còn
  // giữ flat-perm paymentManage thì user đó gọi thẳng GET /api/data vẫn đọc được TOÀN BỘ yêu
  // cầu thanh toán công ty dù menu đã ẩn.
  if (user.perms?.paymentManage && hasModuleAccessServer(user, 'paymentManageTab')) return true;
  // v33.40: người chỉ có quyền xác nhận đã chi phải thấy đề nghị đã duyệt của mọi phòng ban, vì người lập không tự xác nhận được.
  if (user.perms?.paymentConfirm && ['APPROVED', 'PAID'].includes(item.status) && hasModuleAccessServer(user, 'paymentApproveTab')) return true;
  // LỖI ĐÃ VÁ (4-state model 10/2026): Thanh Toán KHÔNG có nhánh "chính người tạo luôn xem" như MỌI
  // hàm canView* chị em khác (budget/office/car/contract/submission/meeting/report đều có) — người tạo
  // đề nghị mất quyền xem lại chính đề nghị mình vừa tạo ngay khi tắt dept-view (mode CREATOR_ONLY) cho
  // module này. Thêm nhánh này để Option 1 "Chỉ người tạo xem" hoạt động ĐÚNG NGHĨA cho mọi module.
  if (item.createdBy === user.username) return true;
  if (item.dept && item.dept === user.dept && deptAutoViewOn(appData, 'payment')) return true;
  // Quản lý (trực tiếp/gián tiếp) của người tạo đề nghị — mục 3 kế hoạch 10/2026, cùng khuôn
  // canViewDoc()/canViewContract() ở trên (item.createdBy — xem creatorField ở lib/createValidation.js).
  if (isManagerOf(user.username, item.createdBy, appData?.users)) return true;
  if (extraViewScopeAllows(user, appData, 'payment', item.createdBy)) return true;
  return isApproverForApproversMap(MODULE_CONFIGS.paymentRequests.resolveWfConfig(item, appData).approvers, user.username);
}

function filterPaymentRequestsForUser(items, user, appData) {
  return (items || []).filter(pr => canViewPaymentRequest(user, pr, appData));
}

// laborContracts (Nhân Sự > Hợp Đồng Lao Động, Đợt 2/4): PHÁT HIỆN khi làm Đợt 3 — collection này CHƯA
// TỪNG được lọc lại ở GET /api/data (cùng lớp lỗ hổng đã vá cho itServiceRenewals/paymentRequests ở
// trên), nghĩa là BẤT KỲ tài khoản đã đăng nhập nào (kể cả không có hrContractManage) gọi thẳng API đều
// đọc được TOÀN BỘ hợp đồng lao động của MỌI nhân viên (lương cơ bản, loại hợp đồng, ngày hết hạn...) dù
// giao diện chỉ mở module này cho hrContractManage/admin (canAccessHrContractModule() ở core.js).
//
// CẬP NHẬT 9/2026 (task #82, xác nhận trực tiếp với người dùng): thêm lại nhánh "chính chủ tự xem" —
// nhân viên xem được ĐÚNG hợp đồng của CHÍNH MÌNH (đối chiếu item.employeeUsername === user.username,
// cột đã tách sẵn ở dbo.LaborContracts — xem sql/schema.sql), hrContractManage/admin vẫn thấy TOÀN BỘ
// như cũ. Đảo NGƯỢC quyết định "KHÔNG làm tầng tự xem" ở Phần D tài liệu thiết kế gốc (Đợt 2/4) — người
// dùng xác nhận đây là chủ đích bảo mật mới, không phải sơ suất. item.employeeUsername có thể null với
// hợp đồng NGOÀI hệ thống (useExternalCode=true lúc tạo, xem lib/createValidation.js) — nhân viên đó
// KHÔNG có tài khoản trong hệ thống nên không có ai để "tự xem" cả, giữ nguyên chỉ hrContractManage/admin
// xem được (không có lỗ hổng, chỉ đơn thuần không áp dụng được nhánh tự xem).
// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Hợp Đồng Lao Động là dữ liệu nhạy cảm nhân sự — admin
// KHÔNG còn tự động xem được TOÀN BỘ chỉ vì có cờ `admin`, phải được cấp riêng hrContractManage (xem chú
// thích đầy đủ ở lib/employeeProfile.js::canManageProfiles()). Admin vẫn tự xem được hợp đồng CỦA CHÍNH
// MÌNH như mọi nhân viên khác qua nhánh employeeUsername === user.username bên dưới.
function canViewLaborContract(user, item) {
  if (user?.perms?.hrContractManage) return true;
  return !!(item?.employeeUsername && user?.username && item.employeeUsername === user.username && item.status !== 'DRAFT'); // bản Nháp của Nhân Sự, kể cả tệp, nhân viên chưa thấy (v33.27)
}
function filterLaborContractsForUser(items, user) {
  if (user?.perms?.hrContractManage) return items || [];
  // Nhân viên xem hợp đồng của mình: không có lịch hẹn chấm dứt, ghi chú, lịch sử nội bộ (cùng nguyên tắc với ownContractsView ở lib/laborContract.js).
  return (items || []).filter(it => canViewLaborContract(user, it)).map(({ endPlan, activation, ...it }) => ({ ...it, history: [], amendments: (it.amendments || []).filter(a => !a.cancelled).map(({ note, ...a }) => a) }));
}

// ===== Công & Phép (Nhân Sự, Đợt 3/4 — Phần E tài liệu thiết kế, xem lib/attendance.js) =====
// attendanceRecords/leaveBalances: dữ liệu cá nhân (giờ chấm công, số ngày phép còn lại) — chính chủ
// (qua employeeProfiles.username liên kết) + quản lý trực tiếp (isManagerOf) + hrAttendanceManage/admin.
// Tra theo bảng mã dựng một lần cho mỗi danh sách hồ sơ: lọc hàng nghìn đơn mà mỗi đơn quét cả danh sách thì rất chậm. Bảng chỉ giữ vị trí, luôn đọc
// hồ sơ đang nằm ở vị trí đó; số hồ sơ đổi thì dựng lại, không thấy hoặc mã đã khác thì quét lại như cũ.
const profileIndexes = new WeakMap();
function resolveEmployeeUsername(employeeCode, employeeProfiles) {
  if (!employeeProfiles?.length) return null;
  let ix = profileIndexes.get(employeeProfiles);
  if (!ix || ix.size !== employeeProfiles.length) { ix = { size: employeeProfiles.length, byCode: new Map() }; employeeProfiles.forEach((p, i) => { if (!ix.byCode.has(p.employeeCode)) ix.byCode.set(p.employeeCode, i); }); profileIndexes.set(employeeProfiles, ix); }
  let profile = employeeProfiles[ix.byCode.get(employeeCode)];
  if (profile?.employeeCode !== employeeCode) profile = employeeProfiles.find(p => p.employeeCode === employeeCode);
  return profile?.username || null;
}
// canSeeHacManageAll()/canSeeHacRosterSwapAll() — LỖI ĐÃ VÁ (10/2026, phát hiện qua rà soát phân
// quyền/module-visibility, "setHrAttendanceView() không tự validate quyền"): 4 hàm canView* Công&Phép
// dưới đây TRƯỚC ĐÂY chỉ check flat perm (hrAttendanceManage/hrShiftRosterManage/hrShiftSwapApprove),
// KHÔNG check checkbox Mục 0 tương ứng (hrAttendanceManageTab/hrAttendanceRosterTab) — nghĩa là tắt
// riêng sub-tab "Quản Lý"/"Phân Ca Siêu Thị" qua Mục 0 (menu client đã ẩn đúng, xem
// setHrAttendanceView() module-conghop.js) KHÔNG hề cản được GET /api/data vẫn trả về NGUYÊN VẸN dữ
// liệu chấm công/phép/lịch ca TOÀN CÔNG TY cho bất kỳ ai còn giữ flat perm — chỉ lớp lọc client (tab
// switcher) là chặn, không phải thật sự server-side. hasModuleAccessServer() định nghĩa Ở DƯỚI trong
// cùng file này (function declaration — hoisted, gọi được từ đây dù đứng trước lúc đọc code).
function canSeeHacManageAll(user) {
  return !!(user?.perms?.admin || (user?.perms?.hrAttendanceManage && hasModuleAccessServer(user, 'hrAttendanceManageTab')));
}
function canSeeHacRosterManageAll(user) {
  return !!(user?.perms?.hrShiftRosterManage && hasModuleAccessServer(user, 'hrAttendanceRosterTab'));
}
function canViewEmployeeAttendanceRecord(user, item, appData) {
  if (!user) return false;
  if (canSeeHacManageAll(user)) return true;
  const empUsername = resolveEmployeeUsername(item.employeeCode, appData?.employeeProfiles);
  if (!empUsername) return false;
  if (empUsername === user.username) return true;
  return isManagerOf(user.username, empUsername, appData?.users);
}
function filterAttendanceRecordsForUser(items, user, appData) {
  return (items || []).filter(r => canViewEmployeeAttendanceRecord(user, r, appData));
}
function canViewLeaveBalance(user, item, appData) {
  return canViewEmployeeAttendanceRecord(user, item, appData);
}
function filterLeaveBalancesForUser(items, user, appData) {
  return (items || []).filter(b => canViewLeaveBalance(user, b, appData));
}

// leaveRequests: chính chủ + người đang phải duyệt hoặc đã duyệt theo Quy Trình Duyệt + hrAttendanceManage/admin.
function canViewLeaveRequest(user, item, appData, ctx) {
  if (!user) return false;
  if (canSeeHacManageAll(user)) return true;
  const empUsername = resolveEmployeeUsername(item.employeeCode, appData?.employeeProfiles);
  if (!empUsername) return false;
  if (empUsername === user.username) return true;
  // Người duyệt theo Quy Trình Duyệt (lib/attendanceFlow.js), không cần quyền riêng.
  return require('./attendanceFlow').canSeeLeave(user, item, appData, ctx);
}
// Kèm tên nhân viên, đơn đang chờ ai và người xem có được duyệt không (lib/attendanceFlow.js viewLeave).
function filterLeaveRequestsForUser(items, user, appData) {
  const flow = require('./attendanceFlow'), ctx = flow.context(appData?.[flow.CONFIG_KEY], appData?.users);
  return (items || []).filter(r => canViewLeaveRequest(user, r, appData, ctx)).map(r => flow.viewLeave(r, user, appData, ctx));
}

// shiftRoster (Siêu Thị — lịch phân ca): Quản Lý Siêu Thị (hrShiftRosterManage) chỉ thấy ĐÚNG siêu thị
// mình (item.storeCode === user.dept — cùng khuôn uniformStoreManage ở trên), nhân viên tự xem lịch của
// mình, hrAttendanceManage/admin xem hết.
function canViewShiftRoster(user, item, appData) {
  if (!user) return false;
  if (canSeeHacManageAll(user)) return true;
  if (canSeeHacRosterManageAll(user) && item.storeCode === user.dept) return true;
  const empUsername = resolveEmployeeUsername(item.employeeCode, appData?.employeeProfiles);
  return !!(empUsername && empUsername === user.username);
}
function filterShiftRosterForUser(items, user, appData) {
  return (items || []).filter(r => canViewShiftRoster(user, r, appData));
}

// shiftSwapRequests: 2 bên liên quan (người xin đổi/người nhận ca) + quản lý theo Quy Trình Duyệt + hrAttendanceManage/admin.
function canViewShiftSwapRequest(user, item, appData, ctx) {
  if (!user) return false;
  if (canSeeHacManageAll(user)) return true;
  const requesterUsername = resolveEmployeeUsername(item.requesterEmployeeCode, appData?.employeeProfiles);
  const targetUsername = resolveEmployeeUsername(item.targetEmployeeCode, appData?.employeeProfiles);
  if (requesterUsername === user.username || targetUsername === user.username) return true;
  // Nhân Sự bị tắt mục Quản Lý, Cấu Hình vẫn là người duyệt đổi ca (swapApprovers) nên phải thấy yêu cầu đang chờ và yêu cầu mình đã xử lý.
  const flow = require('./attendanceFlow');
  if (flow.isHr(user) && flow.canOpenApprove(user) && (item.status === 'PENDING' || item.approverUsername === user.username)) return true;
  return isSwapManager(user, item, targetUsername, appData, ctx);
}
// Quản lý của người xin đổi theo Quy Trình Duyệt công phép, không cần quyền riêng (v33.15).
function isSwapManager(user, item, targetUsername, appData, ctx) {
  const flow = require('./attendanceFlow'), c = ctx || flow.context(appData?.[flow.CONFIG_KEY], appData?.users);
  return flow.canOpenApprove(user) && flow.swapManagers(c.users.find(u => u.username === item.creator), c, targetUsername).includes(user.username);
}
// Kèm người xem có duyệt được không, để màn hình chỉ hiện yêu cầu duyệt được.
function filterShiftSwapRequestsForUser(items, user, appData) {
  const flow = require('./attendanceFlow'), { assertShiftSwapApprover } = require('./attendance'), ctx = flow.context(appData?.[flow.CONFIG_KEY], appData?.users);
  return (items || []).filter(s => canViewShiftSwapRequest(user, s, appData, ctx)).map(s => {
    if (s.status !== 'PENDING') return s;
    const target = resolveEmployeeUsername(s.targetEmployeeCode, appData?.employeeProfiles), roster = (appData?.shiftRoster || []).find(r => r.id === s.requesterRosterId);
    let canDecide = true; try { assertShiftSwapApprover(user, roster || { storeCode: s.dept }, s.creator, target, isSwapManager(user, s, target, appData, ctx) ? [user.username] : []); } catch { canDecide = false; }
    const nameOf = (code) => { const n = resolveEmployeeUsername(code, appData?.employeeProfiles); return ctx.users.find(u => u.username === n)?.name || ''; };
    // Ca xin đổi: gửi kèm vì người duyệt có thể không được xem lịch phân ca.
    return { ...s, canDecide, ...(roster ? { rosterInfo: { workDate: roster.workDate, shiftTemplateId: roster.shiftTemplateId, storeCode: roster.storeCode } } : {}), requesterName: nameOf(s.requesterEmployeeCode), targetName: nameOf(s.targetEmployeeCode) };
  });
}

// ===== Lương (Nhân Sự > Lương, xem lib/payroll.js) — quyền PHẲNG canViewAllPayroll (hrPayrollManage/
// hrPayrollApprove/admin), KHÔNG có nhánh "chính chủ tự xem" ở đây — nhân viên tự xem lương của mình đi
// qua route RIÊNG /api/payroll/my-payslips (routes/payroll.js, IDOR-safe), KHÔNG BAO GIỜ qua GET
// /api/data chung. payslips ĐẶC BIỆT NHẠY CẢM (Mục 11 tài liệu gốc — "mức độ nghiêm ngặt cao nhất") nên
// ẩn HOÀN TOÀN khỏi GET /api/data với người không có 1 trong 2 quyền quản lý/duyệt lương, kể cả chính
// chủ (họ dùng route riêng ở trên, không phải route chung này).
// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Lương là dữ liệu nhạy cảm nhân sự — admin KHÔNG còn tự
// động xem được (kể cả qua GET /api/data) chỉ vì có cờ `admin`, phải được cấp riêng hrPayrollManage/
// hrPayrollApprove (xem chú thích đầy đủ ở lib/employeeProfile.js::canManageProfiles()).
// LỖI ĐÃ VÁ (đợt audit v25.51→v25.63): hàm này KHÔNG re-check Mục 0 (hrPayrollManageTab) —
// cùng lớp lỗ hổng đã vá cho Công & Phép (canSeeHacManageAll) — admin tắt tab "Quản Lý Kỳ
// Lương" cho 1 user nhưng còn giữ hrPayrollManage/hrPayrollApprove thì user đó gọi thẳng
// GET /api/data vẫn đọc được TOÀN BỘ phiếu lương/kỳ lương công ty dù menu đã ẩn.
// LỖI ĐÃ VÁ (rà soát chuyên sâu trước go-live, 11/2026): nhánh `user?.perms?.admin ||` còn SÓT LẠI từ
// trước đợt chính sách "3 dữ liệu nhạy cảm nhất" (10/2026) ở trên — chính sách đó đã bỏ admin bypass
// đúng ở lib/payroll.js::canViewAllPayroll() (route REST thao tác thật), nhưng hàm NÀY (gác route tải
// lười GET /api/data/lazy/payroll) chưa được cập nhật theo, khiến tài khoản CHỈ có cờ admin (không có
// hrPayrollManage/hrPayrollApprove) vẫn đọc được nguyên vẹn mọi phiếu lương/kỳ lương qua đường tải lười
// dù mọi nút thao tác thật đều đã bị chặn đúng — bỏ hẳn nhánh admin, mirror ĐÚNG canViewAllPayroll().
function canViewAllPayrollData(user) {
  return !!((user?.perms?.hrPayrollManage || user?.perms?.hrPayrollApprove) && hasModuleAccessServer(user, 'hrPayrollManageTab'));
}
function filterPayrollPeriodsForUser(items, user) {
  return canViewAllPayrollData(user) ? (items || []) : [];
}
function filterPayslipsForUser(items, user) {
  return canViewAllPayrollData(user) ? (items || []) : [];
}

// ===== Checklist Đánh Giá Siêu Thị (module TOP-LEVEL riêng, xem lib/checklist.js) — phân quyền PHẲNG,
// không theo phòng ban. checklistTemplates: admin (quản lý mẫu đã dời hẳn vào Cấu Hình Nghiệp Vụ, chỉ
// admin) hoặc xem báo cáo (checklistReportView/checklistAtvstpReportView) thấy MỌI trạng thái (kể cả
// DRAFT/ARCHIVED, cần để đối chiếu lịch sử); người khác CHỈ thấy template ACTIVE và đúng nhóm họ đủ
// điều kiện thực hiện theo templateType (STORE_SELF — checklistExecute, CONTROL_AUDIT — checklistAtvstpExecute)
// — không thấy template đang soạn (DRAFT) hay của loại khác.
function canViewChecklistTemplate(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  // 11/2026: checklistReportView/checklistAtvstpReportView giờ PHẲNG (không còn phạm vi theo mẫu) —
  // người xem báo cáo thấy MỌI mẫu đúng nhóm Thường/ATVSTP của mình.
  if (canViewChecklistReportForTemplate(user, item)) return true;
  if (item.status === 'ACTIVE') {
    // Theo đúng khuôn resolveStoreCodeForSubmission()/lib/checklist.js: thực hiện gác theo templateType
    // (STORE_SELF -> checklistExecute, CONTROL_AUDIT -> checklistAtvstpExecute cho MỌI mẫu Kiểm Soát,
    // KHÔNG riêng mẫu isAtvstp=true) — isAtvstp CHỈ là nhãn định tuyến BÁO CÁO (canViewChecklistReportForTemplate
    // ở trên), KHÔNG phải điều kiện thực hiện/xem riêng.
    if (item.templateType === 'CONTROL_AUDIT' && canExecuteChecklistAtvstp(user)) return true;
    if (item.templateType === 'STORE_SELF' && canExecuteChecklistGeneral(user)) return true;
  }
  // Không được thực hiện mẫu này (v33.28: nhân viên siêu thị chỉ xem kết quả), hoặc mẫu không còn ACTIVE
  // (đã bị thay bằng bản clone khác, xem lib/checklist.js activate()): vẫn
  // phải cho user xem nếu họ có 1 bài nộp (checklistSubmissions) tham chiếu đúng template này mà họ có
  // quyền xem bài đó — nếu không, người từng làm bài sẽ mất khả năng tra cứu lại câu hỏi/đáp án gốc
  // ngay khi có ai đó kích hoạt bản template mới thay thế.
  const submissions = (appData && appData.checklistSubmissions) || [];
  return submissions.some(s => s.templateId === item.id && canViewChecklistSubmission(user, s, appData));
}
function filterChecklistTemplatesForUser(items, user, appData) {
  return (items || []).filter(t => canViewChecklistTemplate(user, t, appData));
}
// checklistSubmissions: người quản lý/xem báo cáo thấy hết; còn lại thấy bài của CHÍNH MÌNH (mọi trạng
// thái, kể cả DRAFT đang làm dở) cộng bài đã NỘP (SUBMITTED, không phải DRAFT người khác đang làm dở)
// thực hiện tại ĐÚNG siêu thị của mình (Kết Quả & Phản Hồi — nhân viên siêu thị xem kết quả kiểm tra
// CONTROL_AUDIT làm tại siêu thị họ, dù người thực hiện là kiểm soát viên khác).
// 4-state model (10/2026): Checklist ĐÃ có sẵn nhánh "cùng siêu thị (phòng ban) tự động xem" cho bài
// không phải nháp (nhánh storeCode===user.dept bên dưới) từ trước khi có màn cấu hình này — defaultMode
// 'DEPT' (xem DEPT_VIEW_SCOPE_MODULES) giữ ĐÚNG hành vi gốc khi admin chưa cấu hình gì. Gác nhánh đó qua
// deptAutoViewOn() để admin có thể TẮT nếu muốn (chuyển CREATOR_ONLY), cộng thêm extraViewScopeAllows
// (Option 3/4).
function canViewChecklistSubmission(user, item, appData) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  const template = (appData?.checklistTemplates || []).find(t => t.id === item.templateId);
  if (canViewChecklistReportForTemplate(user, template)) return true;
  // Tự xem lại bài mình nộp, hoặc GĐ/NV siêu thị xem bài (đã nộp, không còn DRAFT) của chính siêu thị
  // mình — 2 nhánh này LUÔN đúng, KHÔNG phụ thuộc checklistReportView/checklistAtvstpReportView (yêu
  // cầu người dùng 11/2026: "đảm bảo nếu ko được chọn [quyền báo cáo] thì người đánh giá tự xem được
  // báo cáo của mình").
  if (item.submittedByUsername === user.username) return true;
  if (item.status !== 'DRAFT' && user.posType === 'STORE' && item.storeCode === user.dept && deptAutoViewOn(appData, 'checklist', 'DEPT')) return true;
  return extraViewScopeAllows(user, appData, 'checklist', item.submittedByUsername);
}
function filterChecklistSubmissionsForUser(items, user, appData) {
  return (items || []).filter(s => canViewChecklistSubmission(user, s, appData));
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): "xem chéo Báo Cáo" — người KHÔNG thuộc module Checklist
// (không có checklistReportView/checklistAtvstpReportView, không tự nộp bài nào) vẫn cần xem được TOÀN
// BỘ báo cáo Checklist qua màn "📊 Báo Cáo" tổng hợp (perms.reportViewAll hoặc reportExtraKeys chứa
// 'checklist', xem isReportKeyVisible() ở module-baocaoquantri.js) — KHÔNG cấp thêm quyền vào module
// Checklist thật (canAccessChecklistModule() không đổi, vẫn đòi đúng 1 trong 4 quyền checklist như cũ).
// CHỈ dùng riêng cho route GET /api/reports/checklistSubmissions (routes/reports.js) — KHÔNG áp dụng cho
// GET /api/data (routes/data.js vẫn gọi filterChecklistSubmissionsForUser() nguyên bản ở trên), nên
// quyền xem chéo này không rò rỉ sang bất kỳ màn nào khác ngoài Báo Cáo.
function filterChecklistSubmissionsForReportCrossView(items, user, appData) {
  if (!user) return [];
  if (user.perms?.admin) return items || [];
  if (user.perms?.reportViewAll || (user.reportExtraKeys || []).includes('checklist')) return items || [];
  // 11/2026: checklistReportView/checklistAtvstpReportView giờ PHẲNG (không còn phạm vi theo mẫu) —
  // người xem báo cáo (Thường hoặc ATVSTP) thấy đúng nhóm mẫu của mình khi xem chéo qua Báo Cáo tổng hợp.
  if (canViewChecklistReports(user)) {
    const templatesById = new Map((appData?.checklistTemplates || []).map(t => [t.id, t]));
    return (items || []).filter(s => canViewChecklistReportForTemplate(user, templatesById.get(s.templateId)));
  }
  return filterChecklistSubmissionsForUser(items, user, appData);
}

// Mua Hàng > BAS (v23.30, module TOP-LEVEL riêng — xem lib/vendorRebate.js) — RebateCalculations (số liệu
// ƯỚC TÍNH chiết khấu đã tính, không phải Sổ Cái chính thức). Đúng khuôn checklist ở trên: BẤT KỲ quyền
// nào trong 5 quyền module (quản lý/kích hoạt/đối chiếu/phê duyệt/xem báo cáo) đều xem được TOÀN BỘ (dữ
// liệu không chia theo phòng ban/NCC riêng cho từng người) — người NGOÀI module này chỉ xem được qua
// reportViewAll/reportExtraKeys, KHÔNG được cấp quyền vào module Mua Hàng thật (đúng nguyên tắc "xem chéo
// báo cáo không phân quyền vào module nghiệp vụ" người dùng đã chốt ở checklist).
function filterRebateCalculationsForReportView(items, user) {
  if (!user) return [];
  if (user.perms?.admin || canManageVendors(user) || canManageTerms(user) || canActivateTerm(user) || canViewRebateReport(user)) return items || [];
  if (user.perms?.reportViewAll || (user.reportExtraKeys || []).includes('muaHang')) return items || [];
  return [];
}

// PQ-01: "Khối 0" (user.perms.moduleAccess, xem BUSINESS_MODULES/hasModuleAccess() ở public/js/core.js)
// là gate cấp module TOÀN BỘ (admin có thể tắt hẳn 1 module cho 1 user cụ thể, độc lập với mọi quyền
// chi tiết khác) — trước đây CHỈ được thực thi ở CLIENT (ẩn tab/route điều hướng), không hề có gate
// tương ứng ở server. Với phần lớn module (Đồng Phục/Giấy Phép/Nhân Sự/Ngân Sách...) đây không phải lỗ
// hổng thật vì đã có quyền chi tiết riêng chặn đúng ở server rồi (moduleAccess chỉ dư thừa/thứ yếu) —
// nhưng 1 nhóm module "mở sẵn cho mọi nhân viên" (không có quyền chi tiết nào gác việc XEM, chỉ có gate
// AI ĐƯỢC TẠO/DUYỆT) thì tắt moduleAccess ở giao diện xong vẫn gọi thẳng GET /api/data là thấy nguyên
// dữ liệu. Chỉ mirror ĐÚNG các module này (không mirror toàn bộ 25 module — phần còn lại không cần vì
// đã có gate riêng, mirror thêm chỉ tạo thêm 1 nguồn có thể lệch dữ liệu về sau).
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Trung bình — cụm Truyền Thông Nội Bộ/Đào Tạo): gate
// "internal" trước đây CHỈ phủ internalPosts, bỏ sót 15 collection còn lại của CÙNG module đó (5 sub-tab
// của dropdown "📣 Truyền thông": Nhịp Sống HCRC/Đào Tạo/Tuyển Dụng/Góc Chia Sẻ/HCRC Đồng Hành — xem
// #truyenThongNavWrap ở public/index.html). Tắt moduleAccess.internal cho 1 tài khoản chỉ ẩn được tab ở
// giao diện, còn gọi thẳng GET /api/data vẫn thấy nguyên lớp học/kế hoạch đào tạo/lộ trình/tin tuyển
// dụng... Các collection có dữ liệu RIÊNG TƯ theo từng người (trainingRegistrations/
// trainingTestSubmissions/trainingDocumentProgress/recruitmentReferrals/hrFeedback/onboardingProgress/
// careerPathConfirmations) đã có bộ lọc quyền xem riêng ở routes/data.js — vẫn liệt kê ở đây vì gate
// module là lớp chặn ĐỘC LẬP (admin tắt hẳn module cho 1 người thì họ không được thấy gì của module đó,
// kể cả dữ liệu của chính họ), đúng đúng tinh thần của hrAttendance bên dưới.
const MODULE_ACCESS_GATED_COLLECTIONS = {
  doc: ['docs'], submission: ['submissions'], task: ['tasks'],
  internal: [
    'internalPosts',
    'recruitmentJobs', 'recruitmentReferrals',
    'trainingClasses', 'trainingRegistrations', 'trainingCourses', 'trainingDocuments',
    'trainingDocumentProgress', 'trainingTests', 'trainingTestSubmissions', 'trainingPlans',
    'careerPaths', 'careerPathConfirmations',
    'onboardingPaths', 'onboardingProgress',
    'hrFeedback'
  ],
  contract: ['contracts'],
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): itServiceRenewals (sub-tab thứ 3 "Gia Hạn Dịch
  // Vụ" cùng module Hỗ Trợ IT, xem FORM_GROUPS.itSupport ở public/js/core.js) trước đây BỊ BỎ SÓT khỏi
  // danh sách này — tắt moduleAccess.itSupport cho 1 tài khoản còn giữ itServiceRenewalManage vẫn
  // tạo/sửa/gia hạn được qua API trực tiếp, và vẫn thấy đầy đủ dữ liệu qua GET /api/data/lazy/itSupport.
  itSupport: ['itSupportTickets', 'itPriceApprovals', 'itServiceRenewals'],
  // Đợt test chuyên sâu 9/2026 (PQ, mục Phân Quyền): hrProfile KHÔNG có mặt ở GET /api/data chung
  // (employeeProfiles đi qua route riêng, xem routes/employeeProfile.js — không cần mirror ở đây).
  // hrAttendance thì CÓ 5 collection sau đi qua GET /api/data.../lazy chung (tự xem chấm công/phép
  // năm/đơn nghỉ phép/lịch phân ca/đổi ca CHÍNH MÌNH không cần quyền chi tiết nào khác) nên phải mirror
  // như 6 module gốc ở trên — trước đây tắt moduleAccess.hrAttendance cho 1 user KHÔNG cản được họ vẫn
  // thấy dữ liệu Công & Phép của chính mình qua GET /api/data.
  hrAttendance: ['attendanceRecords', 'leaveBalances', 'leaveRequests', 'shiftRoster', 'shiftSwapRequests'],
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Cao): 2 module con này (payrollPeriods/payslips/
  // laborContracts) đã có gate riêng đúng ở route CHUYÊN BIỆT (routes/payroll.js/routes/
  // employeeProfile.js gọi hasModuleAccessServer(user,'hrPayroll'/'hrContract') trước khi trả dữ liệu),
  // nhưng route DÙNG CHUNG `GET /api/data/lazy/:groupKey` (nhóm payroll/laborContract, xem
  // LAZY_DATA_GROUPS ở routes/data.js) lại KHÔNG đi qua MODULE_ACCESS_GATED_COLLECTIONS (2 key này
  // trước đây vắng mặt ở đây) — chỉ lọc bằng permission thuần (filterPayslipsForUser()/
  // filterLaborContractsForUser(), không kiểm moduleAccess) nên tài khoản bị admin tắt hẳn module
  // "Lương"/"Hợp Đồng Lao Động" nhưng còn giữ quyền hrPayrollManage/hrContractManage vẫn tải được toàn
  // bộ payslips/laborContracts mọi nhân viên qua route lazy — khác hẳn route riêng đã chặn đúng.
  hrPayroll: ['payrollPeriods', 'payslips'],
  hrContract: ['laborContracts'],
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Cao): vendors/rebateTerms/rebateCalculations (Mua Hàng >
  // BAS) bị loại khỏi vòng phát GET /api/data (đọc/ghi đều đi qua routes/purchasing.js riêng) nên trước
  // đây KHÔNG được liệt kê ở đây — nhưng routes/purchasing.js lại chỉ gác bằng 5 quyền chi tiết
  // (rebateTermManage/rebateTermActivate/rebateViewReport/rebateReconcile/rebateApprove), hoàn toàn độc
  // lập với `moduleAccess.muaHang`. Admin tắt module Mua Hàng cho 1 tài khoản (VD chuyển phòng ban) mà
  // quên gỡ luôn quyền chi tiết vẫn để lọt request gọi thẳng API đọc/ghi dữ liệu chiết khấu NCC. Liệt kê ở
  // đây để (a) COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js) tự gác đúng route TẠO MỚI vendors/
  // rebateTerms, và (b) routes/purchasing.js gọi thẳng hasModuleAccessServer(user,'muaHang') cho mọi route
  // còn lại (xem requireAnyPurchasingAccess()).
  muaHang: ['vendors', 'rebateTerms', 'rebateCalculations'],
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): module Vận Hành chưa từng có mặt ở đây — GET /api/data
  // (cả 2 vòng lặp) chỉ lọc operationOrders/operationStoreOpenings/operationRepairs bằng permission +
  // dept-scope thuần (filterOperation*ForUser()), không kiểm moduleAccess.vanHanh. Đồng thời hầu hết
  // route thao tác ở routes/records.js (update/submit/estimate/confirm-use, toàn bộ CRUD
  // operationWorkItems) cũng KHÔNG gọi hasModuleAccessServer(user,'vanHanh') — chỉ đúng 2 route
  // (receive-goods/cancel-receipt) có kiểm. Admin tắt module Vận Hành cho 1 tài khoản (VD chuyển phòng
  // ban) mà quên gỡ quyền chi tiết (operationOrderCreate/operationRecordManageAll...) vẫn để lọt gần như
  // toàn bộ nghiệp vụ Vận Hành qua API trực tiếp. Liệt kê operationOrders/operationStoreOpenings/
  // operationRepairs ở đây để (a) GET /api/data zero-out đúng, (b) COLLECTION_TO_MODULE_ACCESS_KEY
  // (routes/create.js) tự gác đúng route TẠO MỚI, (c) fileAuthz.js (gọi lại hasModuleAccessServer gián
  // tiếp qua các hàm canView* đã dùng entry này) — operationWorkItems không có phòng ban/module-access
  // riêng (luôn đi kèm 1 operationStoreOpenings/operationRepairs cha, đã lọc theo ID cha hiển thị ở
  // routes/data.js) nên không cần liệt kê thêm ở đây.
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): operationExecutionPeriods trước đây bị BỎ SÓT khỏi
  // danh sách này — tắt moduleAccess.vanHanh vẫn lộ dữ liệu "Kỳ Thực Hiện" qua GET /api/data VÀ vẫn
  // tạo/"Bắt Đầu" được Kỳ Thực Hiện qua API (route /operationExecutionPeriods/:id/start cũng đã thêm
  // check tương ứng, xem routes/records.js). Thêm vào đây để COLLECTION_TO_MODULE_ACCESS_KEY tự gác
  // route TẠO MỚI + GET /api/data zero-out đúng (đã dời thứ tự lọc operationWorkItems/
  // operationExecutionPeriods sang SAU vòng lặp Khối 0 ở routes/data.js để không dùng nhầm
  // operationStoreOpenings/operationRepairs snapshot CHƯA bị zero).
  // shelfLocations/shelfRecords (Kiểm Soát Hàng Hóa, Phase 1 MVP 11/2026) — thêm vào ĐÚNG key 'vanHanh'
  // (không phải key con 'vanHanhShelfTab', đó chỉ là checkbox Khối 0 ẩn/hiện sub-tab, KHÔNG có trong
  // MODULE_ACCESS_GATED_COLLECTIONS) để tắt moduleAccess.vanHanh zero-out đúng 2 collection này + tự gác
  // route TẠO MỚI qua COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js), cùng khuôn operationOrders...
  vanHanh: ['operationOrders', 'operationStoreOpenings', 'operationRepairs', 'operationExecutionPeriods', 'shelfLocations', 'shelfRecords', 'shelfStockThresholds'],
  // Kiểm Kê (📋, Phase 1 MVP, 11/2026) — PHÁT HIỆN qua audit chéo trước merge: stocktakeSessions đã lọc
  // đúng theo dept (filterStocktakeSessionsForUser(), KHÔNG lộ chéo siêu thị) nhưng THIẾU gate Khối 0 —
  // tắt moduleAccess.kiemKe cho 1 tài khoản (đã gỡ tab/menu) vẫn đọc được nguyên các kỳ kiểm kê CỦA ĐÚNG
  // SIÊU THỊ MÌNH qua GET /api/data chung nếu chưa gỡ hẳn quyền kiemKe* phẳng — cùng lớp lỗi "LỖI ĐÃ VÁ"
  // lặp lại nhiều lần trong file này (budget/car/meeting/vpp/payment/checklist...). Key RIÊNG 'kiemKe'
  // (không gộp vào 'vanHanh' ở trên) vì đây là BUSINESS_MODULES key riêng, phân quyền module tách biệt
  // hoàn toàn khỏi Vận Hành (xem core.js).
  kiemKe: ['stocktakeSessions', 'stocktakeCounts', 'stocktakeUserAccess', 'stocktakeShelfConfirmations',
    'stocktakeShelfKiemSoatConfirmations', 'stocktakeShelfGomMaConfirmations', 'kiemKeShelfLocations'],
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao): module "budget" hoàn toàn vắng mặt khỏi danh sách này
  // — canViewBudgetEntry()/canViewBudgetLine()/canViewBudgetPeriod() ở trên đều cho xem KHÔNG CẦN quyền
  // chi tiết nào (chỉ cần item.dept === user.dept, đúng khuôn "hồ sơ của CẢ ĐƠN VỊ" như hrAttendance/
  // itSupport/vanHang/muaHang ở trên), nên phải mirror y hệt: tắt moduleAccess.budget cho 1 tài khoản vẫn
  // đọc được budgetEntries (kể cả bản NHÁP)/budgetLines/budgetPeriods qua GET /api/data(/lazy) VÀ
  // GET /api/reports/* nếu còn quyền chi tiết (budgetManage/budgetCreate...). budgetTemplates KHÔNG liệt
  // kê ở đây — đó là catalog dùng chung thật sự (không có dept/deptScope), không cần gác theo module.
  budget: ['budgetEntries', 'budgetLines', 'budgetPeriods'],
  // LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Cao): "license" (Giấy Phép)
  // và "uniform" (Đồng Phục) — 2 module con của Hành Chính — HOÀN TOÀN vắng mặt khỏi danh sách này, dù
  // canViewLicense()/filterUniform*ForUser() ở trên đều KHÔNG tự kiểm moduleAccess (chỉ kiểm quyền chi
  // tiết + creator/siêu thị liên quan). Admin tắt moduleAccess.license/uniform cho 1 tài khoản (còn giữ
  // quyền chi tiết licenseView/uniformManage/...) vẫn đọc được TOÀN BỘ giấy phép/hồ sơ đồng phục công ty
  // qua GET /api/data(/reports) y hệt chưa từng bị khoá. Thêm vào đây để (a) GET /api/data zero-out đúng,
  // (b) COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js) tự gác đúng route TẠO MỚI — còn các route HÀNH
  // ĐỘNG (duyệt/từ chối/hủy/sửa nháp/cấp phát...) ở routes/records.js vẫn cần middleware router.use()
  // riêng (mirror khuôn router.use('/carRegs', ...)), xem chú thích tại đó.
  license: ['licenses'],
  // uniformStockIns/uniformRegPeriods/uniformRegistrations (12/2026, lib/uniformCentralRegistration.js —
  // quy trình "Đăng Ký & Phân Bổ" mới) — thêm NGAY vào đây từ đầu (không để lặp lại đúng lỗi "LỖI ĐÃ VÁ"
  // ở trên của chính module này) để GET /api/data(/lazy) zero-out đúng VÀ COLLECTION_TO_MODULE_ACCESS_KEY
  // (routes/create.js) tự gác đúng route tạo mới.
  uniform: ['uniformPeriods', 'uniformIssuances', 'uniformStockAdjustments', 'uniformTransfers', 'uniformStockIns', 'uniformRegPeriods', 'uniformRegistrations'],
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): "office" (Tổng Hợp — paymentRequests/officeReqs) đã có gate
  // Khối 0 đúng ở khâu TẠO MỚI (EXTRA_CREATE_MODULE_ACCESS_KEY, routes/create.js) VÀ khâu HÀNH ĐỘNG
  // (`router.use('/paymentRequests'|'/officeReqs', ...)` ở routes/records.js), nhưng canViewPaymentRequest()/
  // canViewOfficeReq() ở trên KHÔNG hề gọi hasModuleAccessServer() — nhánh "cùng phòng ban tự động xem"
  // (deptAutoViewOn/scopeAllows) cho qua KHÔNG cần quyền chi tiết nào, y hệt budget/license/uniform/
  // vanHang/muaHang/hrAttendance ở trên, nên phải mirror vào đây để GET /api/data(/reports) zero-out
  // đúng. Admin tắt moduleAccess.office cho 1 tài khoản (VD chuyển bộ phận) nhưng vẫn cùng dept với 1 số
  // đề nghị thanh toán/mua sắm-sửa chữa cũ thì gọi thẳng GET /api/data vẫn đọc được số tiền/đơn vị chịu
  // trách nhiệm/nhà cung cấp, dù UI đã ẩn hoàn toàn. paymentRequests/officeReqs giờ TỰ ĐỘNG có mặt ở
  // COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js, suy ra từ map này) — đã gỡ khỏi
  // EXTRA_CREATE_MODULE_ACCESS_KEY để không khai trùng, cùng khuôn operationOrders/hrProcesses trước đó.
  //
  // LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình): paymentRequests VẪN gác bằng key "office" ở đây dù
  // "payment" (Thanh Toán — public/js/core.js BUSINESS_MODULES, `{key:'payment', parent:'office'}`) đã
  // là module con RIÊNG từ 10/2026 (checkbox Mục 0 riêng, 3 tab con paymentCreateTab/paymentManageTab/
  // paymentApproveTab) — KHÔNG CÒN dùng chung checkbox "Tổng Hợp" với officeReqs (Mua Bán/Sửa Chữa) như
  // trước. hasModuleAccessServer() đã cascade ĐÚNG cha/con qua MODULE_ACCESS_PARENTS.payment='office'
  // (tắt office -> payment cũng tắt), nhưng gác NGƯỢC (chỉ check 'office', không check 'payment') thì
  // admin tắt RIÊNG moduleAccess.payment cho 1 tài khoản (giữ moduleAccess.office=true cho Mua Bán/Sửa
  // Chữa) vẫn đọc/tạo/duyệt được paymentRequests qua GET /api/data(/reports)/POST tạo mới/mọi route
  // HÀNH ĐỘNG ở routes/records.js — y hệt chưa từng bị tắt, dù UI đã ẩn hẳn Thanh Toán. Tách
  // paymentRequests ra khỏi "office" (chỉ còn officeReqs — ĐÚNG module Mua Bán/Sửa Chữa) sang khoá
  // "payment" RIÊNG — tự động kéo theo COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js)/report-gate
  // (routes/reports.js) đổi đúng theo map này; routes/records.js router.use('/paymentRequests', ...)
  // sửa riêng (không suy ra từ map này) — xem chú thích tại đó.
  office: ['officeReqs'],
  payment: ['paymentRequests'],
  // LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): checklistSubmissions — canViewChecklistSubmission() ở trên có
  // nhánh "chính người nộp" (submittedByUsername === user.username) VÀ nhánh "cùng siêu thị tự động xem"
  // (deptAutoViewOn) KHÔNG hề gọi hasModuleAccessServer() — admin tắt moduleAccess.checklist cho 1 tài
  // khoản (còn giữ checklistExecute) vẫn đọc được TOÀN BỘ bài Checklist của chính mình/siêu thị mình qua
  // GET /api/data/lazy/checklist (route HÀNH ĐỘNG ở routes/checklist.js đã gác đúng từ trước qua
  // requireChecklistModuleAccess(), chỉ riêng route ĐỌC dùng chung này bị bỏ sót). checklistTemplates
  // cũng thêm vào đây cho đồng bộ (tự động có mặt ở COLLECTION_TO_MODULE_ACCESS_KEY, routes/create.js —
  // đã gỡ khỏi EXTRA_CREATE_MODULE_ACCESS_KEY để không khai trùng, cùng khuôn office/operationOrders ở
  // trên). CHÚ Ý: routes/reports.js phải loại trừ RIÊNG checklistSubmissions khỏi gate suy ra từ map này
  // — xem chú thích filterChecklistSubmissionsForReportCrossView() ở dưới: "xem chéo Báo Cáo" (qua
  // reportViewAll/reportExtraKeys) CỐ Ý không phụ thuộc moduleAccess.checklist, chỉ GET /api/data(/lazy)
  // mới cần gate này.
  checklist: ['checklistTemplates', 'checklistSubmissions'],
  // LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): "car" (Đăng Ký Xe) đã có gate Khối 0 đúng ở khâu TẠO MỚI
  // (EXTRA_CREATE_MODULE_ACCESS_KEY, routes/create.js) VÀ khâu HÀNH ĐỘNG (`router.use('/carRegs', ...)`
  // ở routes/records.js), nhưng canViewCarReg() (ngay trên) KHÔNG hề gọi hasModuleAccessServer() —
  // nhánh "cùng phòng ban tự động xem" (scopeAllows mode DEPT) cho qua KHÔNG cần quyền chi tiết nào,
  // y hệt office/budget/license/uniform/checklist/vanHang/muaHang/hrAttendance ở trên, nên phải mirror
  // vào đây để GET /api/data(/reports) zero-out đúng. carRegs giờ TỰ ĐỘNG có mặt ở
  // COLLECTION_TO_MODULE_ACCESS_KEY (routes/create.js VÀ routes/reports.js) — đã gỡ khỏi
  // EXTRA_CREATE_MODULE_ACCESS_KEY để không khai trùng, cùng khuôn office/checklist/meeting ở trên.
  car: ['carRegs'],
  // LỖI ĐÃ VÁ (re-audit lần 5, mức TB): "vpp" (Văn Phòng Phẩm) — cùng lớp lỗi như "car" ngay trên, chỉ
  // riêng vppRegistrations (hồ sơ đăng ký con) bị lộ; vppPeriods (kỳ cha) CỐ Ý không thêm vào đây —
  // không có canView riêng, vốn mở đọc cho mọi người đã đăng nhập như 1 danh mục dùng chung (giống
  // meetingRooms), chỉ GHI mới cần Khối 0 (đã có ở EXTRA_CREATE_MODULE_ACCESS_KEY, routes/create.js).
  vpp: ['vppRegistrations'],
  // LỖI ĐÃ VÁ (re-audit lần 4, mức TB): "meeting" (Đặt Phòng Họp) và "periodicReport" (Báo Cáo Định Kỳ)
  // đã có gate Khối 0 đúng ở khâu TẠO MỚI (EXTRA_CREATE_MODULE_ACCESS_KEY, routes/create.js) VÀ khâu
  // HÀNH ĐỘNG (`router.use('/meetings'|'/reportPeriods'|'/reportEntries', ...)` ở routes/records.js),
  // nhưng canViewMeeting()/canViewReportEntry()/sanitizeReportPeriodsForUser() ở trên KHÔNG hề gọi
  // hasModuleAccessServer() — nhánh "cùng phòng ban tự động xem" (deptAutoViewOn/scopeAllows) cho qua
  // KHÔNG cần quyền chi tiết nào, y hệt office/budget/license/uniform/checklist/vanHang/muaHang/
  // hrAttendance ở trên, nên phải mirror vào đây để GET /api/data(/lazy/reports) zero-out đúng. Admin
  // tắt moduleAccess.meeting/periodicReport cho 1 tài khoản (VD chuyển bộ phận) nhưng vẫn cùng phòng
  // ban với 1 số lịch đặt phòng/báo cáo cũ thì gọi thẳng GET /api/data vẫn đọc được nội dung, dù UI đã
  // ẩn hoàn toàn. meetings/reportPeriods/reportEntries giờ TỰ ĐỘNG có mặt ở COLLECTION_TO_MODULE_ACCESS_KEY
  // (routes/create.js VÀ routes/reports.js, cả 2 tự suy ra từ map này) — đã gỡ khỏi
  // EXTRA_CREATE_MODULE_ACCESS_KEY để không khai trùng, cùng khuôn office/checklist ở trên.
  meeting: ['meetings'],
  periodicReport: ['reportPeriods', 'reportEntries'],
  // LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): "minutes" (Biên Bản Họp) — hoàn toàn chưa có Khối 0 ở BẤT KỲ
  // đâu (khác car/vpp/meeting ngay trên, vốn đã có gate ở khâu tạo mới/hành động, chỉ riêng GET
  // /api/data bị sót). canAccessMeetingMinutesModule() (public/js/core.js) đã dùng ĐÚNG
  // hasModuleAccess(user, 'minutes') để ẩn cả tab, nhưng canViewMeetingMinutes() (ngay trên, server) +
  // canViewMeetingMinutesRecord() (client) chỉ xét admin/minutesView/creator/tham dự viên — KHÔNG hề
  // gọi hasModuleAccessServer()/hasModuleAccess(). Admin tắt moduleAccess.minutes cho 1 tài khoản (VD
  // chuyển bộ phận) nhưng tài khoản đó vẫn là người lập/tham dự 1 số biên bản cũ thì gọi thẳng GET
  // /api/data vẫn đọc được toàn văn nội dung họp (kể cả chỉ đạo/thành phần tham dự), dù UI đã ẩn tab.
  // Thêm vào đây để zero-out đúng ở GET /api/data; đồng thời routes/records.js đã thêm
  // `router.use('/minutes', ...)` chặn TRƯỚC TIÊN cho create/edit/assign-tasks/delete (meetingMinutes
  // KHÔNG đi qua routes/create.js nên COLLECTION_TO_MODULE_ACCESS_KEY tự suy diễn từ map này KHÔNG áp
  // dụng được cho khâu tạo mới — phải gác tay riêng, khác car/vpp/meeting).
  minutes: ['meetingMinutes']
};
// hrProfile/hrAttendance/hrPayroll/hrContract/hrLifecycle đều là module con (parent: 'hr', xem
// BUSINESS_MODULES ở public/js/core.js) — client hasModuleAccess() khoá cả con khi cha tắt, hàm này
// TRƯỚC ĐÂY không mirror đúng quy tắc đó (chỉ so sánh đúng moduleKey được truyền vào), nên tắt riêng
// module cha "hr" sẽ không chặn được các route tự phục vụ của 5 module con này ở server dù client đã ẩn
// tab đúng.
// LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): comment CŨ ngay trên (nay đã xoá) từng nói "car/meeting/vpp/
// budget/orgChart đã có quyền chi tiết riêng chặn đúng ở server, không đi qua hasModuleAccessServer()"
// — ĐÚNG lúc viết (hàm hasModuleAccessServer() chưa tồn tại ở car/meeting/vpp...), nhưng SAI từ lâu:
// nhiều đợt vá sau đó đã wire cả car/meeting/vpp/license/uniform/budget/payment/orgChart qua ĐÚNG
// hasModuleAccessServer(user, '<module con>') (router.use('/carRegs'|'/meetings'|'/vppRegistrations'|
// '/vppPeriods'|'/licenses'|'/uniformPeriods'|...'), ở routes/records.js, GET /api/data qua
// MODULE_ACCESS_GATED_COLLECTIONS) — chỉ riêng việc cascade THEO CHA (hanhchinh/office/hr) thì CHƯA ai
// thêm vào map này. Admin tắt moduleAccess.hanhchinh (tắt cả cụm Hành Chính 1 lần, xem checkbox cấp
// "Mục 0") nhưng KHÔNG tắt riêng từng car/meeting/vpp/license/uniform thì server vẫn cho qua — trong
// khi client hasModuleAccess() đã khoá đúng cả 5 (đi theo chuỗi `parent`), gây lệch hành vi UI ẩn
// nhưng API vẫn thao tác được. Mirror ĐÚNG 3 cặp cha/con client đang có cho các module con đã
// enforce ở server: hanhchinh -> car/meeting/vpp/license/uniform, office -> budget/payment,
// hr -> orgChart. Không cần liệt kê đủ mọi cặp cha/con của BUSINESS_MODULES — chỉ các module con
// hiện đang được enforce qua hasModuleAccessServer() ở server mới cần có mặt tại đây.
const MODULE_ACCESS_PARENTS = {
  hrProfile: 'hr', hrAttendance: 'hr', hrPayroll: 'hr', hrContract: 'hr', hrLifecycle: 'hr',
  car: 'hanhchinh', meeting: 'hanhchinh', vpp: 'hanhchinh', license: 'hanhchinh', uniform: 'hanhchinh',
  budget: 'office', payment: 'office',
  orgChart: 'hr', hrAudit: 'hr', kpiReview: 'hr'
};
// Phần "Của Tôi" của nhân viên (v33.13) và tab Duyệt Đơn, chỉ hiện với người có tên trong Quy Trình Duyệt (v33.28): được vào module là có, không khoá riêng. Khớp SELF_TAB_OF_MODULE ở public/js/core.js.
const SELF_TAB_OF_MODULE = { hrAttendanceSelf: 'hrAttendance', hrPayrollSelf: 'hrPayroll', hrProfileMe: 'hrProfile', hrLifecycleMyTasks: 'hrLifecycle', hrAttendanceApproveTab: 'hrAttendance' };
function hasModuleAccessServer(user, moduleKey) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  const ma = user.perms?.moduleAccess, open = (k) => (user.moduleAccessClosed ? ma[k] === true : ma[k] !== false); // moduleAccessClosed (lib/permGroupMerge.js): module không ghi rõ, kể cả module thêm ở bản sau, là đóng
  if (!ma) return !user.moduleAccessClosed;
  moduleKey = SELF_TAB_OF_MODULE[moduleKey] || moduleKey;
  const parent = MODULE_ACCESS_PARENTS[moduleKey];
  if (parent && !open(parent)) return false;
  return open(moduleKey);
}

// hrFeedback dùng CHUNG 2 module: tab GỬI câu hỏi "HCRC Đồng Hành" (module 'internal', mở cho MỌI nhân
// viên) VÀ màn "🤝 Quản Lý & Phản Hồi Ý Kiến" (module 'hr' — canAccessHrModule() ở public/js/core.js đòi
// hasModuleAccess(user,'hr') + perms.nhanSuManage). MIRROR ĐÚNG canAccessHrModule() phía server (hàm đó
// chỉ tồn tại ở client, dùng thẳng DB toàn cục — không gọi được từ đây) để làm gate OR dùng CHUNG cho cả
// GET /api/data VÀ GET /api/reports/hrFeedback.
// PHÁT HIỆN mức Cao (đợt audit chuyên sâu 9/2026, cụm Hệ Thống/Admin/Cấu Hình, gộp thêm từ cụm Vận
// Hành): MODULE_ACCESS_GATED_COLLECTIONS.internal liệt kê hrFeedback (ĐÚNG cho khâu TẠO — hỏi câu hỏi
// vẫn phải qua module 'internal', xem routes/create.js) nhưng vòng lặp zero-out ở GET /api/data
// (routes/data.js) lại dùng CHUNG đúng 1 điều kiện đó để ẨN LUÔN dữ liệu XEM — tắt moduleAccess.internal
// cho 1 tài khoản Nhân Sự (có đủ moduleAccess.hr + nhanSuManage) làm chết hẳn màn "Quản Lý & Phản Hồi Ý
// Kiến" (badge luôn 0, không thấy câu hỏi nào, không có lỗi hiển thị nào báo cho admin biết). Hàm này
// KHÔNG thay hrFeedback ra khỏi MODULE_ACCESS_GATED_COLLECTIONS.internal (khâu TẠO giữ nguyên) — chỉ
// dùng để nới lỏng ĐÚNG bước zero-out lúc XEM ở routes/data.js/routes/reports.js.
function canAccessHrFeedbackModuleServer(user) {
  if (!user) return false;
  if (hasModuleAccessServer(user, 'internal')) return true;
  return hasModuleAccessServer(user, 'hr') && !!user.perms?.nhanSuManage;
}

// itPriceApprovals — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Cao): MODULE_ACCESS_GATED_COLLECTIONS.itSupport
// vẫn gán TOÀN BỘ collection (cả priceType RETAIL lẫn WHOLESALE) vào đúng 1 cổng "Khối 0" duy nhất
// (moduleAccess.itSupport) — nhưng nghiệp vụ tạo/duyệt Bán Lẻ đã chuyển hẳn sang module Mua Hàng
// (moduleAccess.muaHang) và Bán Buôn sang Vận Hành (moduleAccess.vanHanh) từ đợt tách Item2 (10/2026,
// xem module-muahang.js/module-itsupport-price.js) — 2 module hoàn toàn khác 'itSupport'. Người chỉ có
// moduleAccess.muaHang/vanHanh (không có itSupport, hợp lý vì họ không liên quan Hỗ Trợ IT/ticket) vẫn
// cần tạo/xem/duyệt được đúng nhánh giá của mình — mirror ĐÚNG khuôn canAccessHrFeedbackModuleServer()
// ở trên: OR thêm nhánh theo module MỚI, không thay 'itSupport' ra khỏi MODULE_ACCESS_GATED_COLLECTIONS
// (vẫn đúng cho các tài khoản Hỗ Trợ IT thuần, xem đủ cả 2 nhánh giá).
// `data` (tham số thứ 3, optional): appData/snapshot GET /api/data hiện có (chỉ cần đọc đúng key
// extraApprovalGroups_ITPRICE_RETAIL/WHOLESALE) — LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Cao):
// hàm này trước đây KHÔNG hề tính người CHỈ là thành viên "Nhóm Phê Duyệt Cuối" ITPRICE_RETAIL/WHOLESALE
// (isExtraApprovalLayerApprover(), routes/data.js) — loadItPriceApprovalsScoped() (routes/data.js) đã
// tải đúng dữ liệu cho họ qua nhánh đó, nhưng vòng lặp "Khối 0" gọi lại ĐÚNG hàm này để lọc/zero ngay
// sau đó lại xoá sạch nếu admin tắt 'itSupport'/'muaHang'/'vanHanh' cho đúng tài khoản "duyệt cấp cao"
// đó (hợp lý nghiệp vụ — họ không dùng module đó thường xuyên), làm hồ sơ kẹt vĩnh viễn nếu họ là
// approver DUY NHẤT của lớp đó — mirror ĐÚNG khuôn docs (isExtraApprovalLayerApprover 'DOC') đã vá cùng
// đợt. Tham số `data` optional (không phải mọi nơi gọi hàm này đều có appData sẵn) — bỏ qua nhánh này
// nếu không truyền, giữ nguyên hành vi cũ.
// `item` (tham số thứ 4, optional, 11/2026 — điều tra báo cáo người dùng "vị trí kiêm nhiệm hiện đúng
// tên ở debug panel/Xem Trước Quy Trình nhưng hồ sơ THẬT lại không duyệt được"): CÙNG LỚP LỖI với nhánh
// extraApprovalGroups ngay trên — người được gán làm approver qua "Cấu Hình Nâng Cao" (Chuyên Viên Kiêm
// Nhiệm, itPriceWholesaleStoreMixedApprovalRules + user.secondaryPositions, xem
// userHasMixedApprovalPosition()/resolveItPriceWholesaleStoreMixedApprovers() ở lib/workflowEngine.js)
// hoàn toàn không có lý do nghiệp vụ gì phải có moduleAccess.vanHanh/muaHang/itSupport hay nằm trong
// Nhóm Phê Duyệt Cuối — họ chỉ KIÊM NHIỆM đúng 1 vai trò duyệt giá, công việc chính ở phòng ban/module
// khác hẳn. Trước đây "Khối 0" (vòng lặp zero-out ở routes/data.js VÀ assertWorkflowModuleAccess() ở
// routes/workflow.js) chỉ biết tới 2 nhánh module access + extraApprovalGroups, hoàn toàn không biết tới
// nhánh "Cấu Hình Nâng Cao" này — xoá sạch hồ sơ khỏi GET /api/data của họ (không thấy hồ sơ, không thấy
// nút) VÀ chặn 403 nếu họ cố gọi thẳng API duyệt, dù filterItPriceApprovalsForUser()/canApproveStep() đã
// tính ĐÚNG họ là approver bước hiện tại. Tham số `item` optional + CHỈ xét khi có `data` kèm (cần
// appData đầy đủ để resolveWfConfig() tính lại approvers) — nơi gọi KHÔNG có sẵn item cụ thể (VD lúc TẠO
// mới, routes/create.js) bỏ qua nhánh này, giữ nguyên hành vi cũ.
function canAccessItPriceApprovalModuleServer(user, priceType, data, item) {
  if (!user) return false;
  if (hasModuleAccessServer(user, 'itSupport')) return true;
  if (priceType === 'WHOLESALE') {
    if (hasModuleAccessServer(user, 'vanHanh')) return true;
  } else if (hasModuleAccessServer(user, 'muaHang')) {
    return true;
  }
  if (!data || !user.username) return false;
  const groupsKey = priceType === 'WHOLESALE' ? 'extraApprovalGroups_ITPRICE_WHOLESALE' : 'extraApprovalGroups_ITPRICE_RETAIL';
  const groups = data[groupsKey];
  if (Array.isArray(groups) && groups.some(g => Array.isArray(g?.members) && g.members.includes(user.username))) return true;
  if (item && isApproverForApproversMap(MODULE_CONFIGS.itPriceApprovals.resolveWfConfig(item, data).approvers, user.username)) return true;
  return false;
}

module.exports = {
  isManagerOf, computeSubordinateUsernames, assertNoManagerCycle, hasOwnWorkItemInSource,
  resolveEmployeeUsername,
  DEPT_VIEW_SCOPE_MODULES, deptAutoViewOn, moduleViewConfig, extraViewScopeAllows,
  canViewDoc, canViewSubmission, filterDocsForUser, filterSubmissionsForUser,
  isForwardThreadParticipant,
  canViewInternalPost, filterInternalPostsForUser,
  canSeeReportCompilation, canSeeReportPdfCompilation, sanitizeReportPeriodsForUser,
  sanitizeTrainingTestsForUser, filterTrainingTestSubmissionsForUser, filterTrainingRegistrationsForUser,
  sanitizeTrainingClassesForUser,
  canViewTrainingTestQuestionImage, filterTrainingDocumentProgressForUser,
  computeModuleApproverUsernames, sanitizeUsersPermsForViewer, sanitizePermGroupsForViewer,
  hideStoppedReferral, filterRecruitmentReferralsForUser,
  canViewReportEntry, filterReportEntriesForUser,
  canViewContract, filterContractsForUser, canViewContractWithoutForward,
  canViewSubmissionWithoutForward, sanitizeForwardThreadsForUser,
  canViewCarReg, filterCarRegsForUser,
  canViewOfficeReq, filterOfficeReqsForUser,
  canViewMeeting, filterMeetingsForUser,
  canViewMeetingMinutes, filterMeetingMinutesForUser,
  canViewTaskRecord, filterTasksForUser,
  canViewItPriceApproval, filterItPriceApprovalsForUser,
  canManageVpp, canViewVppRegistration, filterVppRegistrationsForUser,
  canViewItSupportTicket, filterItSupportTicketsForUser,
  canViewUniformPeriod, filterUniformPeriodsForUser,
  canViewUniformIssuance, filterUniformIssuancesForUser,
  canViewUniformStockAdjustment, filterUniformStockAdjustmentsForUser,
  canViewUniformTransfer, filterUniformTransfersForUser,
  canViewUniformStockIn, filterUniformStockInsForUser,
  filterUniformRegPeriodsForUser,
  canViewUniformRegistration, filterUniformRegistrationsForUser,
  canViewBudgetEntry, filterBudgetEntriesForUser,
  canViewBudgetLine, filterBudgetLinesForUser,
  canViewBudgetPeriod, filterBudgetPeriodsForUser,
  canViewOperationOrder, filterOperationOrdersForUser,
  canViewOperationStoreOpening, filterOperationStoreOpeningsForUser,
  canViewOperationRepair, filterOperationRepairsForUser,
  canViewShelfLocation, filterShelfLocationsForUser, canViewShelfRecord, filterShelfRecordsForUser,
  resolveShelfReportViewScope, resolveShelfReportableDepts,
  canViewShelfStockThreshold, filterShelfStockThresholdsForUser,
  canViewStocktakeSession, filterStocktakeSessionsForUser,
  canViewStocktakeCount, filterStocktakeCountsForUser,
  canViewStocktakeShelfConfirmation, filterStocktakeShelfConfirmationsForUser,
  filterStocktakeShelfKiemSoatConfirmationsForUser, filterStocktakeShelfGomMaConfirmationsForUser,
  filterKiemKeShelfLocationsForUser,
  canViewStocktakeUserAccess, filterStocktakeUserAccessForUser,
  redactOperationEstimateItemsToOwnedScope,
  canViewOperationExecutionPeriod, filterOperationExecutionPeriodsForUser, canViewOperationWorkItem,
  canViewOnboardingProgress, filterOnboardingProgressForUser,
  canViewLicense, filterLicensesForUser,
  canViewHrFeedback, filterHrFeedbackForUser,
  canViewHrProcess, redactHrProcess, filterHrProcessesForUser,
  canViewCareerPathConfirmation, filterCareerPathConfirmationsForUser,
  // itServiceRenewals: 2 hàm này ĐÃ được định nghĩa ở trên nhưng trước đây BỊ BỎ SÓT khỏi khối export
  // này — hậu quả kép: (1) routes/data.js không lọc được collection này ở GET /api/data (lộ toàn bộ
  // danh mục Gia Hạn Dịch Vụ CNTT cho mọi người đã đăng nhập), (2) routes/download.js import
  // canViewItServiceRenewal nhận về `undefined` nên MỌI lượt tải file đều ném TypeError.
  canViewItServiceRenewal, filterItServiceRenewalsForUser,
  canViewPaymentRequest, filterPaymentRequestsForUser,
  canViewLaborContract, filterLaborContractsForUser,
  canViewEmployeeAttendanceRecord, filterAttendanceRecordsForUser,
  canViewLeaveBalance, filterLeaveBalancesForUser,
  canViewLeaveRequest, filterLeaveRequestsForUser,
  canViewShiftRoster, filterShiftRosterForUser,
  canViewShiftSwapRequest, filterShiftSwapRequestsForUser,
  canViewAllPayrollData, filterPayrollPeriodsForUser, filterPayslipsForUser,
  canViewChecklistTemplate, filterChecklistTemplatesForUser,
  canViewChecklistSubmission, filterChecklistSubmissionsForUser, filterChecklistSubmissionsForReportCrossView,
  filterRebateCalculationsForReportView,
  sanitizeInternalPostCommentsForUser,
  canDownloadRecordFile,
  hasModuleAccessServer, MODULE_ACCESS_GATED_COLLECTIONS, MODULE_ACCESS_PARENTS, canAccessHrFeedbackModuleServer,
  canAccessItPriceApprovalModuleServer
};
