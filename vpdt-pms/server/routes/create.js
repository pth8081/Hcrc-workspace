// routes/create.js — Bước 2 (phương án C bảo mật): tạo hồ sơ mới đi qua đường có xác minh ở server
// (xem lib/createValidation.js), thay cho POST /api/data/:key chung — trước đây server tin nguyên
// dept/creator client tự gửi, chỉ dựa vào dropdown ĐÃ LỌC SẴN ở giao diện.
const express = require('express');
const router = express.Router();
const { getAllAppData, withLockedAppDataValue } = require('../lib/appData');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { CREATE_MODULE_CONFIGS, CreateError, validateAndPrepareCreate } = require('../lib/createValidation');
const { rememberAttendanceFile } = require('../lib/attendanceStore');
const { weekRange } = require('../lib/attendance');
const { queryRoster, rememberRosterFile } = require('../lib/rosterStore');
const { warnSelfEdit } = require('../lib/attendanceSelfEdit');
const { queryOvertime } = require('../lib/overtimeStore');
const { createForCollection, createForCollectionSerialized, getAllForCollection, withAppLock, getTrashItems } = require('../lib/recordStore');
const employeeProfile = require('../lib/employeeProfile');
const recordActions = require('../lib/recordActions');
const { createOnboardingProcessRecord } = require('../lib/hrProcessOnboardingCreate');
const { hasModuleAccessServer, MODULE_ACCESS_GATED_COLLECTIONS, canAccessItPriceApprovalModuleServer } = require('../lib/recordViewScope');
const { MODULE_CONFIGS: WORKFLOW_MODULE_CONFIGS, findMissingApproverStep } = require('../lib/workflowEngine');
const { HttpError } = require('../lib/httpErrors');
const { insertSystemLog } = require('../lib/systemLogStore');
const { notifyUsers } = require('../lib/notifications');
const { getShelfEffectiveUserFromReq } = require('../lib/shelfStockEdit');
// 3 moduleKey Kiểm Soát Hàng Hóa HỖ TRỢ quyền shelfAnyStoreAccess ("🔑 Được Chọn Siêu Thị Bất Kỳ", xem
// lib/shelfStockEdit.js getShelfEffectiveUser()) — route generic này dùng CHUNG cho ~45 module khác
// nhau, nên CHỈ tính effectiveUser (dept override) cho ĐÚNG 3 key này, KHÔNG đụng tới freshUser thật
// dùng cho mọi module khác (moduleAccessOk/assertPayloadFileUrlsOwnedByUser/log... vẫn luôn dùng
// freshUser THẬT, chỉ validateAndPrepareCreate() ở builderFn bên dưới nhận effectiveUser).
const SHELF_ANY_STORE_MODULE_KEYS = new Set(['shelfLocations', 'shelfRecords', 'shelfStockThresholds']);
// Nhãn hiển thị cho việc CHẶN TẠO MỚI khi quy trình duyệt áp dụng cho hồ sơ có bước THIẾU người duyệt
// hợp lệ (xem khối kiểm tra ở builderFn bên dưới) — CHỈ liệt kê module dept/tier-workflow tạo qua route
// này mà resolveWfConfig() trả đúng khuôn {steps, approvers} (docs/carRegs/officeReqs/vppRegistrations/
// itPriceApprovals/budgetEntries). operationOrders có khối riêng (thông điệp phân biệt STORE/HO), KHÔNG
// lặp lại ở đây. paymentRequests dùng khuôn tương tự nhưng KHÔNG tạo qua route này (đi qua
// submitPaymentRequest() ở lib/recordActions.js, route riêng POST /api/paymentRequests/:id/submit) —
// chặn cho module đó xem chú thích tại chỗ gọi submitPaymentRequest() ở routes/records.js.
//
// LỊCH SỬ (10/2026, theo yêu cầu người dùng "chặn gửi nếu chưa có người duyệt, báo đúng bước nào, loại
// trừ cả tài khoản disable/nghỉ việc"): TRƯỚC ĐÂY khối này chỉ CẢNH BÁO MỀM sau khi hồ sơ đã tạo xong
// (`warning` trả kèm response, hồ sơ vẫn vào PENDING — chỉ admin bypass duyệt được cho tới khi admin tự
// phát hiện cảnh báo/Nhật Ký Hệ Thống) — nay đổi hẳn sang CHẶN TẠO (throw CreateError TRƯỚC KHI ghi
// xuống DB, xem builderFn) + tự động tạo thông báo trong app gửi MỌI admin, theo đúng phương án đã xác
// nhận. findMissingApproverStep() (lib/workflowEngine.js) kiểm TOÀN BỘ các bước của quy trình (không chỉ
// bước 1) và LỌC bỏ approver đã bị khoá tài khoản/nghỉ việc — vá luôn lỗ hổng cũ (guard CŨ của
// paymentRequests dùng resolveWorkflowStepApprovers() không lọc active, xem chú thích ở hàm đó).
const NO_APPROVER_BLOCK_LABELS = {
  docs: 'Tài liệu', carRegs: 'Đăng ký xe', officeReqs: 'Đề xuất',
  vppRegistrations: 'Đăng ký VPP', itPriceApprovals: 'Đề xuất giá', budgetEntries: 'Bản ngân sách',
  // submissions/contracts (10/2026, mở rộng đủ 10/10 module qua workflowEngine.js tạo được qua route
  // này) — resolveWfConfig() của 2 module này tính approvers từ "Nhóm Phê Duyệt Trình/HĐ" (effectiveApprovers
  // snapshot lúc tạo, resolveSubmissionWorkflow()/resolveContractApprovalWorkflow() ở lib/workflowEngine.js)
  // — findMissingApproverStep() dùng ĐÚNG hàm đó nên vẫn khớp chính xác. "contracts" ở đây CHỈ gác quy
  // trình Phê Duyệt gốc (approvalStatus) — quy trình "Tài liệu ký" (contractsSignedFile, module ảo RIÊNG,
  // signedFileStatus) là 1 quy trình KHÁC trên CÙNG hồ sơ, KHÔNG tạo qua route này — xem chặn RIÊNG (cùng
  // hàm findMissingApproverStep) tại uploadContractSignedFile() (lib/recordActions.js, upload-signed) và
  // nhánh isSignedImport (lib/createValidation.js, nhập hợp đồng kèm sẵn tài liệu ký — LỖI ĐÃ VÁ 11/2026,
  // trước đây nhánh isSignedImport bỏ sót kiểm tra này).
  submissions: 'Văn Bản Trình', contracts: 'Hợp đồng'
};
// Gửi thông báo trong app cho mọi admin ĐANG hoạt động (active !== false) + ghi Nhật Ký Hệ Thống, rồi
// throw CreateError chặn hẳn việc tạo — dùng chung cho cả khối generic lẫn khối operationOrders riêng
// bên dưới. KHÔNG await notifyUsers() trong lock chính (chỉ await trong try/catch riêng) để 1 lỗi ghi
// thông báo (hiếm) không che mất lỗi CHÍNH (chưa có người duyệt) người dùng cần thấy.
async function blockCreateForMissingApprover({ req, freshUser, moduleKey, record, appData, label, message }) {
  const adminUsernames = (appData.users || []).filter(u => u?.perms?.admin && u.active !== false).map(u => u.username);
  if (adminUsernames.length) {
    try {
      await notifyUsers(adminUsernames, 'NO_APPROVER',
        `⚠️ Thiếu người duyệt: ${label}`,
        `${freshUser.name} vừa bị chặn gửi "${label}" vì thiếu cấu hình người duyệt hợp lệ. ${message}`,
        null);
    } catch (notifyErr) {
      console.error('notifyUsers (NO_APPROVER) lỗi:', notifyErr.message);
    }
  }
  await insertSystemLog({
    username: freshUser.username, fullName: freshUser.name, ipAddress: req.ip || '',
    module: moduleKey.toUpperCase(), actionType: 'CREATE_BLOCKED_NO_APPROVER',
    targetObject: record.code || String(record.id || ''),
    description: message, status: 'WARNING'
  });
  throw new CreateError(409, message);
}
// assertPayloadFileUrlsOwnedByUser() — vá lỗ hổng giả mạo quyền sở hữu file (rà soát bảo mật 9/2026,
// mức Cao): xem chú thích đầy đủ ở lib/uploadedFiles.js + sql/schema.sql (bảng UploadedFiles).
const { assertPayloadFileUrlsOwnedByUser } = require('../lib/uploadedFiles');
// pdf-lib/path/fs — CHỈ dùng để tính pageCount THẬT của tài liệu PDF trainingDocuments ngay khi tạo
// (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #7 cụm Truyền Thông Nội Bộ/Đào Tạo — "phải xem hết
// video/PDF mới được thi" trước đây tin hoàn toàn pageCount do NGƯỜI XEM tự khai lúc gửi tiến độ). Cùng
// thư viện routes/download.js/lib/reportPdfMerge.js đã dùng, không thêm dependency mới.
const { PDFDocument } = require('pdf-lib');
const path = require('path');
const fs = require('fs');
const { parseUploadsFileUrl } = require('../lib/fileAuthz');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

// Đảo ngược MODULE_ACCESS_GATED_COLLECTIONS (moduleKey -> [collection,...]) thành collection -> moduleKey
// để tra cứu 1 chiều tại đây — PQ-01 (đợt test chuyên sâu 9/2026) phát hiện Khối 0 (moduleAccess) TRƯỚC
// ĐÂY chỉ được mirror ở GET /api/data (routes/data.js), CHƯA hề chặn ở khâu TẠO MỚI: tắt moduleAccess.doc/
// contract/itSupport... cho 1 user xong họ vẫn POST /api/create/docs|contracts|itSupportTickets... tạo
// hồ sơ bình thường (chỉ không thấy lại được sau đó qua GET /api/data) — vi phạm đúng nguyên tắc "Khối 0
// chặn trước tiên, quyền chi tiết vô nghĩa khi thiếu Khối 0". Chặn ở ĐÚNG 1 điểm chung (route handler
// này, nơi MỌI module qua CREATE_MODULE_CONFIGS đều đi qua) thay vì rải rác từng extraValidate.
const COLLECTION_TO_MODULE_ACCESS_KEY = Object.entries(MODULE_ACCESS_GATED_COLLECTIONS).reduce(
  (acc, [moduleKey, collections]) => {
    collections.forEach((c) => { acc[c] = moduleKey; });
    return acc;
  }, {}
);
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Cao): 6 module con (car/meeting/vpp/budget/orgChart/
// hrLifecycle) TRƯỚC ĐÂY được coi là "đã có quyền chi tiết riêng chặn đúng ở server rồi, không cần Khối
// 0" (xem chú thích tại MODULE_ACCESS_GATED_COLLECTIONS, lib/recordViewScope.js) — đúng cho các route
// HÀNH ĐỘNG (đã tự bổ sung `router.use('/budgetLines', ...)`/`router.use('/carRegs', ...)` ở
// routes/records.js), nhưng route TẠO MỚI dùng CHUNG handler ở đây lại chưa từng được áp lại: tắt
// moduleAccess.budget/car/meeting/vpp cho 1 tài khoản (còn giữ quyền chi tiết) vẫn tạo được hồ sơ mới
// qua route này. Dùng map RIÊNG (không gộp vào MODULE_ACCESS_GATED_COLLECTIONS) để KHÔNG ảnh hưởng vòng
// zero-out của GET /api/data (routes/data.js) — các collection này vốn đã có quyền chi tiết lọc đúng ở
// đó, chỉ thiếu đúng 1 lớp Khối 0 ở khâu TẠO. (operationOrders/operationStoreOpenings/operationRepairs
// đã dời sang MODULE_ACCESS_GATED_COLLECTIONS.vanHanh thật — xem lib/recordViewScope.js — nên tự động có
// mặt ở COLLECTION_TO_MODULE_ACCESS_KEY phía trên, không cần liệt kê lại ở đây nữa.)
// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): hrProcesses (Onboarding/Offboarding) là module con thứ
// 6 được nêu ở comment trên nhưng trước đây bị bỏ sót khỏi map này — tắt moduleAccess.hrLifecycle cho 1
// tài khoản (còn giữ hrOnboardingManage/hrOffboardingManage) vẫn POST /api/create/hrProcesses tạo mới
// quy trình Onboarding/Offboarding cho bất kỳ nhân viên nào qua API trực tiếp.
// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao): paymentRequests/officeReqs KHÔNG có mặt ở
// COLLECTION_TO_MODULE_ACCESS_KEY (module "office"/"Tổng Hợp" chưa từng được thêm vào
// MODULE_ACCESS_GATED_COLLECTIONS — 2 collection này chỉ gác đúng Khối 0 ở tầng HÀNH ĐỘNG qua
// `router.use('/paymentRequests'|'/officeReqs', ...)` ở routes/records.js) nên tắt moduleAccess.office
// cho 1 tài khoản (còn giữ paymentManage/officeReqManage) vẫn TẠO MỚI được đề nghị thanh toán/mua sắm
// thủ công qua route CHUNG này — dù mọi thao tác SỬA/GỬI/DUYỆT sau đó đã bị chặn đúng.
// budgetTemplates: cùng module "budget" như budgetLines/budgetEntries/budgetPeriods (nay đã tự động có
// mặt ở COLLECTION_TO_MODULE_ACCESS_KEY qua MODULE_ACCESS_GATED_COLLECTIONS.budget, xem lib/recordViewScope.js)
// nhưng budgetTemplates CỐ Ý không nằm trong danh sách đó (catalog dùng chung, không lọc theo phòng ban)
// — vẫn cần Khối 0 riêng ở khâu TẠO nên liệt kê ở đây.
// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026): 4 collection sau CŨNG rơi đúng vào lớp lỗi
// đã ghi chú ở trên (Khối 0 chỉ chặn tầng HÀNH ĐỘNG ở routes/records.js, chưa chặn tầng TẠO MỚI ở route
// chung này) — tắt moduleAccess.periodicReport/vpp/checklist cho 1 tài khoản (còn giữ quyền chi tiết
// reportManage/reportEntryCreate/vppManage/checklistManage) vẫn TẠO MỚI được qua route này.
// - reportPeriods/reportEntries: mọi route HÀNH ĐỘNG (merge/publish/close/sửa) đã gác đúng 'periodicReport'
//   qua router.use('/reportPeriods'|'/reportEntries', ...) ở routes/records.js — chỉ bước TẠO bị bỏ sót.
// - vppPeriods: vppRegistrations (hồ sơ đăng ký con) đã gác đúng cả tạo+hành động từ trước; vppPeriods
//   (kỳ đăng ký cha) lại bị bỏ sót hoàn toàn (xem thêm router.use('/vppPeriods', ...) mới thêm ở
//   routes/records.js cho route /close).
// LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): paymentRequests/officeReqs đã dời sang
// MODULE_ACCESS_GATED_COLLECTIONS.office thật (lib/recordViewScope.js — để GET /api/data(/reports) cũng
// zero-out đúng, không chỉ riêng route TẠO MỚI này) nên tự động có mặt ở COLLECTION_TO_MODULE_ACCESS_KEY
// phía trên, không cần liệt kê lại ở đây nữa — cùng khuôn operationOrders/hrProcesses trước đó.
// checklistTemplates (module riêng, routes/checklist.js) CŨNG đã dời sang MODULE_ACCESS_GATED_COLLECTIONS.checklist
// thật (cùng đợt vá checklistSubmissions ở GET /api/data/lazy/checklist) — gỡ khỏi map này, không khai trùng.
// LỖI ĐÃ VÁ (re-audit lần 4, mức TB): meetings/reportPeriods/reportEntries đã dời sang
// MODULE_ACCESS_GATED_COLLECTIONS.meeting/periodicReport thật (lib/recordViewScope.js — để GET /api/data(/reports)
// cũng zero-out đúng, không chỉ riêng route TẠO MỚI này) nên tự động có mặt ở COLLECTION_TO_MODULE_ACCESS_KEY
// phía trên, không cần liệt kê lại ở đây nữa — cùng khuôn office/checklist trước đó.
// LỖI ĐÃ VÁ (re-audit lần 5, mức Cao/TB): carRegs/vppRegistrations đã dời sang
// MODULE_ACCESS_GATED_COLLECTIONS.car/vpp thật (lib/recordViewScope.js) nên tự động có mặt ở
// COLLECTION_TO_MODULE_ACCESS_KEY phía trên — gỡ khỏi map này, không khai trùng.
const EXTRA_CREATE_MODULE_ACCESS_KEY = {
  budgetTemplates: 'budget', hrProcesses: 'hrLifecycle',
  vppPeriods: 'vpp'
};

router.use(requireAuth, blockIfMustChangePassword);

// Danh mục "Các Loại Giấy Phép" (appData.licenseTypes) TỰ HỌC giá trị mới người dùng vừa gõ khi tải
// giấy phép — trước đây do CLIENT làm (uploadLicense() ở public/index.html: push vào DB.licenseTypes
// rồi syncStorage('licenseTypes') = POST /api/data/licenseTypes ghi đè NGUYÊN mảng). Từ khi
// "licenseTypes" vào ADMIN_ONLY_KEYS (routes/data.js — danh mục này thuộc tab Quản Lý Danh Mục chỉ
// admin thấy, trước đây bất kỳ ai đã đăng nhập cũng ghi đè/xoá trắng được), đường đó đóng với người
// dùng thường, nên bước tự học chuyển hẳn về SERVER ở đây.
//
// Khác biệt cốt lõi so với đường cũ: CHỈ THÊM (append) đúng 1 giá trị đã được extraValidate của
// licenses làm sạch (trim + cắt 300 ký tự) vào cuối danh mục — KHÔNG bao giờ sửa/xoá phần tử đang có,
// nên không dựng lại được lỗ hổng "ghi đè/xoá trắng cả danh mục" mà bản vá vừa đóng. Chỉ chạy khi
// giấy phép đã tạo THÀNH CÔNG (người gọi chắc chắn có quyền licenseCreate/admin).
const LICENSE_TYPES_MAX = 500; // trần an toàn: danh mục là nguồn GỢI Ý, không để phình vô hạn.

async function learnLicenseType(rawType) {
  const licenseType = String(rawType || '').trim();
  if (!licenseType) return;
  try {
    await withLockedAppDataValue('licenseTypes', (current) => {
      const list = Array.isArray(current) ? current : [];
      if (list.includes(licenseType) || list.length >= LICENSE_TYPES_MAX) return list;
      return [...list, licenseType];
    });
  } catch (err) {
    // Không bao giờ để việc cập nhật danh mục GỢI Ý làm hỏng lượt tạo giấy phép đã thành công —
    // bản ghi giấy phép mới là thứ người dùng thật sự cần, danh mục chỉ là tiện ích nhập liệu.
    console.error('Không thể bổ sung loại giấy phép vào danh mục licenseTypes:', err.message);
  }
}

// Đợt audit "form-fields-6" — cùng khuôn learnLicenseType() ở trên, áp dụng cho "Loại Dịch Vụ" của
// Hỗ Trợ IT > Gia Hạn Dịch Vụ CNTT (appData.itRenewalCategories, TRƯỚC ĐÂY free-text + gợi ý cố định
// IT_RENEWAL_CATEGORY_SUGGESTIONS ở client, giờ danh mục admin-editable + tự học server-side).
const IT_RENEWAL_CATEGORIES_MAX = 500; // trần an toàn, cùng lý do LICENSE_TYPES_MAX ở trên.

async function learnItRenewalCategory(rawCategory) {
  const category = String(rawCategory || '').trim();
  if (!category) return;
  try {
    await withLockedAppDataValue('itRenewalCategories', (current) => {
      const list = Array.isArray(current) ? current : [];
      if (list.includes(category) || list.length >= IT_RENEWAL_CATEGORIES_MAX) return list;
      return [...list, category];
    });
  } catch (err) {
    // Không bao giờ để việc cập nhật danh mục GỢI Ý làm hỏng lượt tạo dịch vụ đã thành công — cùng lý
    // do learnLicenseType() ở trên.
    console.error('Không thể bổ sung loại dịch vụ vào danh mục itRenewalCategories:', err.message);
  }
}

const dropUnusedConsents = async (req) => { if (req.newConsents) await require('../lib/recruitService').dropReferralConsents(req.newConsents).catch(e => console.error('⛔ [Tuyển dụng] Chưa dọn được nhật ký đồng ý không còn dùng:', e.message)); };

// POST /api/create/:module  (module: submissions|contracts|meetings|carRegs|officeReqs|docs)
router.post('/:module', async (req, res) => {
  const { module: moduleKey } = req.params;
  if (!CREATE_MODULE_CONFIGS[moduleKey]) {
    return res.status(400).json({ error: `Module không hợp lệ: ${moduleKey}` });
  }

  try {
    // requireAuth đã tự tra cứu bản ghi user hiện tại từ DB (kể cả trạng thái active) và gắn sẵn vào
    // req.freshUser — không cần tự đọc lại DB thêm 1 lần nữa cho cùng mục đích.
    const freshUser = req.freshUser;
    const effectiveUser = SHELF_ANY_STORE_MODULE_KEYS.has(moduleKey)
      ? await getShelfEffectiveUserFromReq(req)
      : freshUser;

    // Khối 0: chặn TẠO MỚI nếu module này đang bị tắt moduleAccess cho user — xem chú thích
    // COLLECTION_TO_MODULE_ACCESS_KEY ở đầu file.
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Cao): itPriceApprovals vẫn tra CỨNG theo
    // 'itSupport' bất kể priceType — người chỉ có moduleAccess.muaHang (Bán Lẻ)/vanHanh (Bán Buôn), đúng
    // thiết kế MỚI sau đợt tách Item2, bị chặn tạo mới dù đủ quyền chi tiết itPriceProposeCreateRetail/
    // Wholesale. Mirror ĐÚNG khuôn canAccessHrFeedbackModuleServer() — xem canAccessItPriceApprovalModuleServer()
    // (lib/recordViewScope.js).
    // Đọc kèm toàn bộ AppData (quy trình phòng ban, nhóm phê duyệt trình...) — chỉ module submissions
    // dùng tới (dựng lại quy trình hiệu lực server-side, xem lib/createValidation.js), các module khác
    // bỏ qua tham số này. Đọc SỚM hơn (trước moduleAccessOk, khác thứ tự cũ) vì itPriceApprovals giờ cần
    // appData để tính nhánh Nhóm Phê Duyệt Cuối ITPRICE_RETAIL/WHOLESALE ngay dưới đây (đợt rà soát
    // chuyên sâu 9/2026, mức Cao — xem canAccessItPriceApprovalModuleServer()).
    const appData = await getAllAppData();
    const moduleAccessKey = COLLECTION_TO_MODULE_ACCESS_KEY[moduleKey] || EXTRA_CREATE_MODULE_ACCESS_KEY[moduleKey];
    const moduleAccessOk = moduleKey === 'itPriceApprovals'
      ? canAccessItPriceApprovalModuleServer(freshUser, req.body?.priceType, appData)
      : (!moduleAccessKey || hasModuleAccessServer(freshUser, moduleAccessKey));
    if (!moduleAccessOk) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    // hrProcesses/ONBOARDING — tách riêng (lib/hrProcessOnboardingCreate.js, DÙNG CHUNG với route Nhập
    // Excel Tạo Mới hàng loạt "Theo Quy Trình" mới, xem POST /hrProcesses/apply-create-import ở
    // routes/records.js): sinh/đặt chỗ Mã Nhân Viên + tạo hrProcesses + hook copy field sang
    // employeeProfiles DRAFT đều nằm trong hàm đó (copy nguyên vẹn từ khối inline cũ từng ở đây, xem
    // lịch sử git nếu cần đối chiếu), KHÔNG đi qua đường chung bên dưới nữa. OFFBOARDING vẫn đi qua
    // đường chung như cũ (không có pre-reservation/hook riêng nào), không đổi gì.
    if (moduleKey === 'hrProcesses' && String(req.body?.processType || '').trim() === 'ONBOARDING') {
      try {
        const { candidateRef, ...body } = req.body;
        if (!candidateRef) return res.json({ ok: true, item: await createOnboardingProcessRecord(body, freshUser, appData) });
        // Tạo từ hồ sơ ứng viên (v33.75): người tạo phải xem được ứng viên.
        if (!recordActions.canManageRecruitment(freshUser) || !hasModuleAccessServer(freshUser, 'internalRecruitmentManage')) throw new CreateError(403, 'Bạn không có quyền quản lý ứng viên nên không liên kết được với hồ sơ ứng viên. Bấm Bỏ liên kết rồi tạo lại.');
        const record = await require('../lib/recruitOnboarding').withCandidate(candidateRef, (candidate) => createOnboardingProcessRecord(body, freshUser, appData, candidate));
        return res.json({ ok: true, item: record });
      } catch (err) {
        if (err instanceof CreateError || err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.rehireCode ? { rehireCode: err.rehireCode } : {}) });
        console.error('POST /api/create/hrProcesses (ONBOARDING) lỗi:', err.stack || err.message);
        return res.status(500).json({ error: 'Không thể tạo hồ sơ' });
      }
    }
    // vppRegistrations cần tra cứu chéo sang collection vppPeriods (kỳ đăng ký còn mở/danh mục mặt
    // hàng hợp lệ) — vppPeriods đã chuyển sang dbo.Records (không còn trong AppData) nên gộp thêm vào
    // đây, CALLER đọc sẵn rồi truyền vào (khớp đúng nguyên tắc appData ở lib/createValidation.js — file
    // đó không tự đọc DB/collection khác).
    if (moduleKey === 'vppRegistrations') appData.vppPeriods = await getAllForCollection('vppPeriods');
    // uniformRegistrations cần tra cứu chéo sang collection uniformRegPeriods (kỳ đăng ký còn mở/danh
    // mục mặt hàng hợp lệ của kỳ) — cùng lý do vppRegistrations ở trên. uniformCatalog ĐÃ có sẵn trong
    // AppData chung (không cần đọc thêm). Xem lib/uniformCentralRegistration.js + lib/createValidation.js
    // CREATE_MODULE_CONFIGS.uniformRegistrations.
    if (moduleKey === 'uniformRegistrations') appData.uniformRegPeriods = await getAllForCollection('uniformRegPeriods');
    // reportEntries cần tra cứu chéo sang collection reportPeriods (kỳ báo cáo còn mở/phạm vi phòng
    // ban/hạn chót) — cùng lý do vppRegistrations ở trên, reportPeriods cũng đã ở dbo.Records.
    if (moduleKey === 'reportEntries') appData.reportPeriods = await getAllForCollection('reportPeriods');
    // trainingRegistrations cần tra cứu chéo sang collection trainingClasses (lớp còn mở/còn chỗ/hạn
    // đăng ký, snapshot tên+mã lớp) — cùng lý do vppRegistrations/reportEntries ở trên. onboardingPaths
    // (12/2026) cần thêm để autoAssignOnboardingProgressForClassRegistration() (lib/recordActions.js,
    // gọi SAU khi tạo xong ở dưới) biết lớp vừa đăng ký có đang được 1+ Lộ Trình Tân Binh nào gán làm
    // "Lớp Học Tham Chiếu GĐ1" hay không.
    if (moduleKey === 'trainingRegistrations') {
      appData.trainingClasses = await getAllForCollection('trainingClasses');
      appData.onboardingPaths = await getAllForCollection('onboardingPaths');
    }
    // trainingClasses cần tra cứu chéo sang collection trainingTests (kiểm tra testId client gửi lên
    // khi gán bài test có phải bài test có thật hay không) — cùng lý do trainingRegistrations ở trên.
    // Đợt 4: cũng cần trainingCourses (kiểm tra courseId, tuỳ chọn, có phải chương trình có thật không).
    if (moduleKey === 'trainingClasses') {
      appData.trainingTests = await getAllForCollection('trainingTests');
      appData.trainingCourses = await getAllForCollection('trainingCourses');
    }
    // trainingDocuments (Đợt 4) cần tra cứu chéo sang collection trainingCourses (kiểm tra courseId,
    // tuỳ chọn, có phải chương trình có thật không) — cùng lý do trainingClasses ở trên.
    if (moduleKey === 'trainingDocuments') appData.trainingCourses = await getAllForCollection('trainingCourses');
    // trainingPlans (Đợt 5) cần tra cứu chéo sang collection trainingCourses (kiểm tra courseId, tuỳ
    // chọn, có phải chương trình có thật không) — cùng lý do trainingClasses/trainingDocuments ở trên.
    // depts/stores (kiểm tra targetDept) đã có sẵn trong appData (2 key AppData thường, không cần đọc thêm).
    if (moduleKey === 'trainingPlans') appData.trainingCourses = await getAllForCollection('trainingCourses');
    // careerPaths (Đợt 7) cần tra cứu chéo sang collection trainingCourses (mỗi cấp bậc — stages[].
    // requiredCourseIds — phải trỏ vào chương trình có thật) — cùng lý do trainingClasses/
    // trainingDocuments/trainingPlans ở trên.
    if (moduleKey === 'careerPaths') appData.trainingCourses = await getAllForCollection('trainingCourses');
    // onboardingProgress (Đợt 6) cần tra cứu chéo sang onboardingPaths (pathId có phải lộ trình có thật
    // không, snapshot tên) — appData.users đã có sẵn trong AppData chung (không cần đọc thêm, khác
    // trainingCourses/trainingTests vẫn ở dbo.Records riêng).
    if (moduleKey === 'onboardingProgress') appData.onboardingPaths = await getAllForCollection('onboardingPaths');
    // recruitmentReferrals cần tra cứu chéo sang collection recruitmentJobs (tin còn OPEN/snapshot
    // jobTitle) — cùng lý do trainingRegistrations ở trên.
    if (moduleKey === 'recruitmentReferrals') { appData.recruitmentJobs = await getAllForCollection('recruitmentJobs'); appData.recruitPolicy = await require('../lib/recruitService').referralPolicy(); appData.recruitConsent = req.body?.consent; }
    // budgetEntries cần tra cứu chéo sang budgetPeriods (kỳ còn mở/phạm vi phòng ban/hạn chót/mẫu đã
    // chọn) + budgetTemplates (đọc field mẫu để validate các dòng ngân sách) — cùng lý do reportEntries
    // ở trên. budgetPeriods cần tra cứu chéo sang budgetTemplates (kiểm tra templateId có thật) — cùng
    // lý do reportPeriods ở trên.
    if (moduleKey === 'budgetEntries') {
      appData.budgetPeriods = await getAllForCollection('budgetPeriods');
      appData.budgetTemplates = await getAllForCollection('budgetTemplates');
    }
    if (moduleKey === 'budgetPeriods') appData.budgetTemplates = await getAllForCollection('budgetTemplates');
    // operationExecutionPeriods (Vận Hành > Siêu Thị > Thực hiện) cần tra cứu chéo sang hồ sơ nguồn
    // (operationStoreOpenings/operationRepairs — dự toán đã duyệt xong chưa) — cùng lý do các nhánh trên.
    if (moduleKey === 'operationExecutionPeriods') {
      appData.operationStoreOpenings = await getAllForCollection('operationStoreOpenings');
      appData.operationRepairs = await getAllForCollection('operationRepairs');
    }
    // Công & Phép (Đợt 3/4 module Nhân Sự, xem lib/attendance.js): attendanceRecords/leaveRequests cần
    // tra cứu chéo hrProcesses (dự phòng suy WorkModel khi hồ sơ CHƯA liên kết tài khoản, xem
    // resolveWorkModelForEmployeeCode()); leaveRequests còn cần leaveBalances (kiểm tra đủ ngày phép còn
    // lại); shiftSwapRequests cần shiftRoster (đúng ca xin đổi có phải của người nộp đơn không) — 3
    // collection này KHÔNG có trong appData mặc định vì đều là dbo.Records (MIGRATED_COLLECTIONS) chứ
    // không phải AppData thường, cùng lý do các nhánh cross-lookup khác ở trên.
    if (moduleKey === 'attendanceRecords' || moduleKey === 'leaveRequests') {
      appData.hrProcesses = await getAllForCollection('hrProcesses');
    }
    // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): attendanceRecords.extraValidate
    // (tạo công tay) cần payrollPeriods để chặn tạo công cho ngày rơi vào kỳ lương đã Chốt/Công bố (cùng
    // kiểm tra đã có ở API máy chấm công vật lý — xem findLockedPayrollPeriodForDate() ở lib/payroll.js).
    if (moduleKey === 'attendanceRecords') appData.payrollPeriods = await getAllForCollection('payrollPeriods');
    // Công & Phép: tài khoản chưa liên kết hồ sơ vẫn nộp đơn được (lib/workIdentity.js).
    if (['leaveRequests', 'leaveBalances', 'attendanceRecords', 'shiftRoster', 'shiftSwapRequests'].includes(moduleKey)) appData.employeeProfiles = require('../lib/workIdentity').withAccounts(appData.employeeProfiles, appData.users);
    if (moduleKey === 'leaveRequests') {
      appData.leaveBalances = await getAllForCollection('leaveBalances');
      // Ca của chính người nộp: nửa ngày là mấy giờ, thứ 7/chủ nhật có phải đi làm không.
      const own = (appData.employeeProfiles || []).find(p => p.username === req.freshUser.username), d = [req.body?.fromDate, req.body?.toDate || req.body?.fromDate].map(x => String(x || ''));
      appData.shiftRoster = own && d.every(x => /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x))) ? await queryRoster({ employeeCodes: [own.employeeCode], ...weekRange(d[0], d[1], 2) }) : []; // rộng thêm 2 tuần mỗi bên để biết đơn nghỉ khác có liền nhau không
    }
    // Ngày công ghi tay "Tăng ca": không được trùng ngày đã chốt đơn làm thêm (trả tiền hai lần).
    if (moduleKey === 'attendanceRecords' && req.body?.recordTypeInput === 'OVERTIME') appData.settledOvertime = await queryOvertime({ employeeCodes: [String(req.body.employeeCode || '').trim()], statuses: ['SETTLED'], allowMissing: true });
    if (moduleKey === 'shiftSwapRequests') appData.shiftRoster = await queryRoster({ ids: [req.body?.requesterRosterId] });
    // rebateTerms (Mua Hàng > BAS): cần danh sách NCC để kiểm vendorId có thật + còn ACTIVE không (xem
    // rebateTerms.extraValidate ở lib/createValidation.js) — vendors là dbo.Records, cùng lý do các
    // nhánh cross-lookup ở trên.
    if (moduleKey === 'rebateTerms') appData.vendors = await getAllForCollection('vendors');

    const config = CREATE_MODULE_CONFIGS[moduleKey];
    // Đọc Thùng Rác của ĐÚNG collection này trước khi tạo — validateAndPrepareCreate() dùng để chặn
    // "code" trùng với 1 hồ sơ đã bị xoá trước đó (xem chú thích tham số trashedItems ở hàm đó). Đọc ở
    // đây (ngoài lock chính) vì đây chỉ là lớp phòng vệ bổ sung cho 1 kịch bản hiếm (cố ý dùng lại code
    // cũ sau khi xoá) — không phải điều kiện đua chính mà createForCollection(Serialized) đã khoá chặt
    // cho trường hợp phổ biến (2 người tạo cùng code cùng lúc trong collection ĐANG SỐNG).
    const trashedItems = await getTrashItems(config.dbKey);
    // async — chờ được assertPayloadFileUrlsOwnedByUser() (kiểm DB) SAU khi validateAndPrepareCreate()
    // (đồng bộ) dựng xong payload cuối cùng, TRƯỚC KHI trả về cho createForCollection(Serialized) ghi
    // xuống DB — record giả mạo bị chặn ở đây không bao giờ được ghi. createForCollection()/
    // createForCollectionSerialized() (lib/recordStore.js) đều đã `await builderFn(...)` sẵn, an toàn
    // với builderFn async.
    const builderFn = async (list) => {
      // Quỹ nghỉ bù đọc TRONG khoá nộp đơn (cùng khoá với mở lại đơn làm thêm) để không dùng số cũ.
      if (moduleKey === 'leaveRequests' && [req.body?.typeId, req.body?.leaveType].includes('COMP')) {
        const own = (appData.employeeProfiles || []).find(p => p.username === req.freshUser.username);
        appData.leaveBalances = await getAllForCollection('leaveBalances'); // giờ nghỉ bù còn tồn từ trước (compOpening)
        appData.overtimeCredits = own ? await queryOvertime({ employeeCodes: [own.employeeCode], settlement: 'COMP' }) : [];
      }
      const record = validateAndPrepareCreate(moduleKey, req.body, effectiveUser, list, appData, trashedItems);
      if (moduleKey === 'leaveRequests' && record.source === 'EXPLAIN') { // kỳ lương đã chốt, đã duyệt thì sau này không duyệt được (routes/records.js), chặn từ lúc gửi
        const periods = await getAllForCollection('payrollPeriods'), { findLockedPayrollPeriodInRange } = require('../lib/payroll'), hit = findLockedPayrollPeriodInRange(periods, record.fromDate, record.toDate) || (require('../lib/attendance').leaveAffectsPay(record) && findLockedPayrollPeriodInRange(periods, record.fromDate, record.toDate, new Set(['APPROVED'])));
        if (hit) throw new CreateError(409, `Kỳ lương "${hit.periodName}" đã ${hit.status === 'APPROVED' ? 'được duyệt' : 'chốt'} nên không gửi được phần nghỉ này. Vui lòng liên hệ Nhân Sự`);
      }
      if (moduleKey === 'leaveRequests') { // có bước không còn ai duyệt thì chặn gửi
        const flow = require('../lib/attendanceFlow'), gap = require('../lib/flowApproverGap'), ctx = flow.context(appData[flow.CONFIG_KEY], appData.users);
        gap.assertReady(ctx.ix.byName.get(freshUser.username), ctx, 'đơn nghỉ', (m) => new CreateError(409, m), { managers: record.approval.step1 !== false, hr: record.approval.step2 !== false, long: record.approval.long === true, resigned: gap.resignedOf(appData.employeeProfiles) });
      }
      await assertPayloadFileUrlsOwnedByUser(record, freshUser);
      if (moduleKey === 'recruitmentReferrals' && appData.recruitPolicy) Object.assign(record, await require('../lib/recruitService').addReferralConsent(record, appData.recruitPolicy, freshUser, { ip: req.ip, ua: req.get('user-agent') || '' })), (req.newConsents ||= []).push(record.consentCode);
      if (moduleKey === 'attendanceRecords') await rememberAttendanceFile(record);
      if (moduleKey === 'shiftRoster') await rememberRosterFile(record);
      // Chặn TẠO MỚI nếu BẤT KỲ bước nào (không chỉ bước 1) của quy trình duyệt áp dụng cho hồ sơ này
      // KHÔNG có ít nhất 1 người duyệt HỢP LỆ (đã loại tài khoản bị khoá/nghỉ việc) — xem
      // NO_APPROVER_BLOCK_LABELS/blockCreateForMissingApprover() ở đầu file cho lịch sử/lý do đổi từ
      // cảnh báo mềm sang chặn cứng. Operation Orders có khối riêng bên dưới (thông điệp STORE/HO khác
      // nhau) nên loại trừ ở đây để không chạy 2 lần.
      if (NO_APPROVER_BLOCK_LABELS[moduleKey]) {
        const wfConfig = WORKFLOW_MODULE_CONFIGS[moduleKey];
        const missing = wfConfig ? findMissingApproverStep(moduleKey, record, appData) : null;
        if (missing) {
          const label = NO_APPROVER_BLOCK_LABELS[moduleKey];
          const stepLabel = `Bước ${missing.order} (${missing.name})`;
          const message = `Không thể gửi "${label}" vì ${stepLabel} của quy trình duyệt chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại). Vui lòng liên hệ Quản Trị Viên cấu hình lại quy trình duyệt trước khi gửi.`;
          await blockCreateForMissingApprover({ req, freshUser, moduleKey, record, appData, label, message });
        }
      }
      // operationOrders — khối RIÊNG (thông điệp phân biệt Đặt Hàng Tại Siêu Thị/HO, khớp đúng tinh thần
      // 2 bản vá lịch sử ở trên) nhưng CÙNG hành vi: chặn cứng + thông báo admin thay vì chỉ cảnh báo mềm
      // sau khi đã tạo xong.
      if (moduleKey === 'operationOrders') {
        const missing = findMissingApproverStep('operationOrders', record, appData);
        if (missing) {
          const stepLabel = `Bước ${missing.order} (${missing.name})`;
          const message = record.orderLocationType === 'STORE'
            ? `Không thể gửi đơn hàng "${record.title}" vì chưa có người duyệt nào khớp đúng siêu thị "${record.dept}" ở ${stepLabel} của mức giá trị hiện tại (hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại). Vui lòng liên hệ Quản Trị Viên cấu hình lại Người Duyệt trước khi gửi.`
            : `Không thể gửi đơn hàng "${record.title}" vì ${stepLabel} của mức giá trị hiện tại (Đặt Hàng Tại HO) chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại). Vui lòng liên hệ Quản Trị Viên cấu hình lại Người Duyệt trước khi gửi.`;
          await blockCreateForMissingApprover({ req, freshUser, moduleKey: 'operationOrders', record, appData, label: 'Đơn hàng Vận Hành', message });
        }
      }
      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #7 cụm Truyền Thông Nội Bộ/Đào Tạo):
      // pageCount THẬT của tài liệu PDF (mẫu số "phải xem hết mọi trang mới được thi") tính lại ở SERVER
      // ngay từ chính tệp vừa tải lên (đọc bằng pdf-lib), KHÔNG tin payload.pageCount người xem tự khai
      // mỗi lần gửi tiến độ nữa (xem POST trainingDocuments/:id/track-progress ở routes/records.js — đọc
      // lại đúng field này từ bản ghi thay vì payload của người xem). trainingDocuments.extraValidate
      // (lib/createValidation.js) đã đặt payload.pageCount=null cho MỌI docType — chỉ tính lại ở đây khi
      // là PDF THẬT sự (docType DOCUMENT + đuôi .pdf, cùng điều kiện isPdfTrainingDoc() ở client). Thất
      // bại đọc/parse file (hiếm — file lỗi) thì để pageCount=null (an toàn: track-progress không bao
      // giờ tự động hoàn thành khi chưa biết tổng số trang thật).
      //
      // LỖI THẬT đã vá (10/2026, người dùng báo "cuộn hết PDF không thấy báo hoàn thành"): PDFDocument.
      // load() MẶC ĐỊNH ném EncryptedPDFError cho MỌI file có cờ /Encrypt trong PDF, KỂ CẢ file chỉ giới
      // hạn quyền in/sửa (không cần mật khẩu để MỞ XEM — rất phổ biến với file xuất từ Word "Hạn chế
      // chỉnh sửa"/scan-OCR/đặt bảo mật qua Adobe). Gặp file này nhánh catch() nuốt lỗi, pageCount giữ
      // null VĨNH VIỄN cho đúng file đó — isTrainingPdfProgressComplete() (lib/recordActions.js) luôn trả
      // về false khi pageCount<=0, nên KHÔNG BAO GIỜ báo hoàn thành dù xem hết 100% trang thật. Trong khi
      // đó PDF.js (khung xem phía người đọc, window.renderPdfProtected ở core.js) vẫn mở/hiển thị các
      // file này bình thường (không đòi mật khẩu để xem) — người xem cuộn hết cả file, không hề biết
      // server đang "tịt" ở bước đếm trang. `ignoreEncryption: true` chỉ bỏ qua việc kiểm tra cờ mã hoá
      // để ĐỌC CẤU TRÚC (đếm số trang) — không giải mã/ghi/đổi nội dung file gì cả, an toàn cho đúng mục
      // đích thuần đếm trang ở đây.
      if (moduleKey === 'trainingDocuments' && record.docType === 'DOCUMENT' && /\.pdf$/i.test(record.fileName || '')) {
        try {
          const fname = parseUploadsFileUrl(record.fileUrl);
          if (fname) {
            const bytes = fs.readFileSync(path.join(UPLOAD_DIR, fname));
            const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
            record.pageCount = pdfDoc.getPageCount();
          }
        } catch (err) {
          console.warn(`[trainingDocuments] Không đọc được số trang PDF thật (pageCount giữ null): ${err.message}`);
        }
      }
      return record;
    };
    // docs (version mới)/contracts (phụ lục mới): khoá theo ID GỐC của cả "họ" — cùng khoá mà
    // routes/records.js dùng khi XOÁ family này (doc_family:<rootDocId>/contract_family:<rootContractId>)
    // — trước đây tạo version/phụ lục mới chỉ tự kiểm tra root còn tồn tại tại thời điểm đọc mà không
    // khoá gì, có thể đan xen với 1 lượt xoá root đang chạy song song: root bị xoá xong đúng lúc version
    // mới vừa ghi xong với rootDocId trỏ vào id đã không còn tồn tại — mồ côi vĩnh viễn, không xoá/sửa
    // tiếp được (xem đầu file lib/recordActions.js hoặc báo cáo audit). Việc khoá đảm bảo 1 trong 2 phía
    // luôn chờ phía kia hoàn tất trước khi đọc lại trạng thái mới nhất.
    // licenses (phiên bản mới): CÙNG cơ chế/cùng lý do — licenses cũng có versioning theo rootLicenseId
    // (xem licenses.extraValidate ở lib/createValidation.js) nhưng TRƯỚC ĐÂY bị bỏ sót khỏi danh sách
    // này, nên tạo phiên bản mới có thể đan xen với 1 lượt xoá cả họ đang chạy song song -> phiên bản
    // mồ côi (đợt audit chuyên sâu cụm "…/Giấy Phép", mức Trung bình).
    const familyLockKey = moduleKey === 'docs' && req.body?.rootDocId != null ? `doc_family:${req.body.rootDocId}`
      : moduleKey === 'contracts' && req.body?.rootContractId != null ? `contract_family:${req.body.rootContractId}`
      : moduleKey === 'licenses' && req.body?.rootLicenseId != null ? `license_family:${req.body.rootLicenseId}`
      : null;
    // meetings: điều kiện trùng lặp là khoảng thời gian chồng lấn (không diễn đạt được bằng UNIQUE
    // INDEX như Code) — dùng đường khoá nghiêm túc theo phòng họp thay vì createForCollection() thường
    // (xem lib/createValidation.js CREATE_MODULE_CONFIGS.meetings.getLockKey +
    // lib/recordStore.js createForCollectionSerialized).
    // hrProcesses/ONBOARDING: xử lý riêng đã tách sang createOnboardingProcessRecord() (xem nhánh early-
    // return ngay sau khối kiểm tra moduleAccessOk ở trên) — nhánh này KHÔNG BAO GIỜ chạy tới đây nữa cho
    // ONBOARDING (đã return sớm). OFFBOARDING (processType khác) vẫn đi tiếp đường chung bên dưới như cũ.
    const save = async () => (config.getLockKey
      ? await createForCollectionSerialized(config.dbKey, config.getLockKey(req.body, freshUser), builderFn, { where: config.getExistingWhere?.(req.body) })
      : familyLockKey
      ? await withAppLock(familyLockKey, () => createForCollection(config.dbKey, builderFn))
      : await createForCollection(config.dbKey, builderFn));
    // Phần nghỉ chọn trong giải trình công cho ngày đã qua: kiểm từng ngày của bảng công trong khoá ngày công.
    const explained = moduleKey === 'leaveRequests' && req.body?.fromExplain === true && String(req.body.fromDate || '') < require('../lib/attendance').localDateStr(new Date());
    const record = explained ? await require('./attendanceBoard').withLeaveDays(req, req.body, save) : await save();
    if (req.newConsents?.length > 1) await dropUnusedConsents(req); // trùng số thì hồ sơ được dựng lại, lần ghi trước còn thừa một dòng đồng ý
    if (moduleKey === 'attendanceRecords') await rememberAttendanceFile(record); // Id có thể bị cấp lại khi trùng
    if (moduleKey === 'attendanceRecords' && (appData.employeeProfiles || []).some(p => p.employeeCode === record.employeeCode && p.username === freshUser.username)) await warnSelfEdit(req, req.allUsers, record.workDate, 'bổ sung công tay');
    if (moduleKey === 'shiftRoster') await rememberRosterFile(record);

    // Tự học loại giấy phép mới vào danh mục gợi ý — xem learnLicenseType() ở đầu file.
    if (moduleKey === 'licenses') await learnLicenseType(record.licenseType);
    // Tự học "Loại Dịch Vụ" mới vào danh mục gợi ý — xem learnItRenewalCategory() ở đầu file.
    if (moduleKey === 'itServiceRenewals') await learnItRenewalCategory(record.category);
    // Tự động "Phân Công" Lộ Trình Tân Binh (12/2026) — xem chú thích đầy đủ ở
    // autoAssignOnboardingProgressForClassRegistration() (lib/recordActions.js). BEST-EFFORT, không bao
    // giờ ném lỗi — record (đăng ký lớp) đã ghi xong DB ở trên rồi, không để bước phụ này làm hỏng response.
    if (moduleKey === 'trainingRegistrations') {
      try {
        const cls = (appData.trainingClasses || []).find(c => c.id === record.classId);
        await recordActions.autoAssignOnboardingProgressForClassRegistration(cls, record.creator, appData);
      } catch (err) {
        // Phòng vệ KÉP (agent review độc lập khuyến nghị, 12/2026) — autoAssignOnboardingProgressForClassRegistration()
        // tự nuốt lỗi của riêng nó rồi, nhưng bọc thêm 1 lớp ở ĐÚNG điểm gọi để không phụ thuộc HOÀN TOÀN
        // vào việc callee không bao giờ throw mãi mãi — record (đăng ký lớp) đã ghi xong DB ở trên rồi,
        // tuyệt đối không để lỗi ở bước tự động PHỤ này làm hỏng response thành công của việc chính.
        console.error('[trainingRegistrations] autoAssignOnboardingProgressForClassRegistration lỗi (đã nuốt, không ảnh hưởng đăng ký):', err.message);
      }
    }
    // (hook copy field Onboarding -> employeeProfiles DRAFT đã dời sang createOnboardingProcessRecord(),
    // xem lib/hrProcessOnboardingCreate.js — nhánh ONBOARDING không còn chạy tới đây nữa, OFFBOARDING
    // chưa từng cần hook này.)

    // Kiểm tra "chưa có người duyệt" (operationOrders + 6 module dept/tier-workflow khác) giờ CHẶN CỨNG
    // ngay trong builderFn ở trên (TRƯỚC khi ghi xuống DB — xem NO_APPROVER_BLOCK_LABELS/
    // blockCreateForMissingApprover() đầu file), không còn là cảnh báo mềm sau khi đã tạo xong như trước
    // (10/2026, theo yêu cầu người dùng). record ở đây LUÔN đã qua được lớp chặn đó nếu module thuộc diện
    // kiểm tra, nên không cần làm gì thêm ở đây nữa.

    if (moduleKey === 'leaveRequests') { // kèm đơn đang chờ ai; báo người duyệt (lỗi thông báo không làm hỏng việc nộp đơn)
      const view = require('../lib/attendanceFlow').viewLeave(record, freshUser, appData), day = (d) => d.split('-').reverse().join('/');
      await require('../lib/notifications').notifyUsers(view.waitingUsernames, 'LEAVE', `Đơn nghỉ của ${freshUser.name || freshUser.username} cần bạn duyệt`, `${day(record.fromDate)} – ${day(record.toDate)}`, '/hrAttendance')
        .catch(e => console.error('⛔ Nghỉ Phép: không gửi được thông báo —', e.message));
      return res.json({ ok: true, item: view });
    }
    if (moduleKey === 'leaveBalances' && (appData.employeeProfiles || []).some(p => p.employeeCode === record.employeeCode && p.username === freshUser.username)) await require('../lib/attendanceSelfEdit').warnSelfEdit(req, req.allUsers, String(record.year), 'tạo quỹ phép của mình');
    if (moduleKey === 'shiftSwapRequests') {
      const flow = require('../lib/attendanceFlow'), ctx = flow.context(appData[flow.CONFIG_KEY], appData.users), roster = (appData.shiftRoster || []).find(r => r.id === record.requesterRosterId);
      const to = flow.swapApprovers(ctx.users.find(u => u.username === freshUser.username) || freshUser, (appData.employeeProfiles || []).find(p => p.employeeCode === record.targetEmployeeCode)?.username, ctx);
      await require('../lib/notifications').notifyUsers(to, 'LEAVE', `Yêu cầu đổi ca của ${freshUser.name || freshUser.username} cần bạn duyệt`, roster ? `Ca ngày ${roster.workDate.split('-').reverse().join('/')}` : '', '/hrAttendance').catch(e => console.error('⛔ Đổi Ca: không gửi được thông báo —', e.message));
      return res.json({ ok: true, item: { ...record, waitingUsernames: to } });
    }
    // Kỳ đồng phục đã phân bổ một phần mà có siêu thị đăng ký thêm thì báo Hành Chính (v33.66).
    if (moduleKey === 'uniformRegistrations') {
      try {
        const uniformReg = require('../lib/uniformCentralRegistration'), note = uniformReg.lateRegistrationNotice(appData.uniformRegPeriods.find(p => p.id === record.periodId), (await getAllForCollection('uniformRegistrations')).filter(r => r.periodId === record.periodId), record.dept, appData.users, record);
        if (note) await notifyUsers(note.to, 'UNIFORM', note.title, note.message, '/uniformReconcile');
      } catch (e) { console.error('⛔ Đồng phục: không gửi được thông báo đăng ký thêm —', e.message); }
    }
    res.json({ ok: true, item: record });
  } catch (err) {
    await dropUnusedConsents(req);
    await require('../lib/flowApproverGap').onError(req, err);
    if (err instanceof CreateError) return res.status(err.status).json({ error: err.message });
    // In đủ err.stack (trước đây chỉ err.message) — lỗi không mong đợi (không phải CreateError/HttpError)
    // rơi vào đây nghĩa là 1 exception THẬT (TypeError/lỗi SQL...), chỉ có .message thường không đủ để
    // tìm ra dòng code gây lỗi, nhất là khi không tái hiện được cục bộ (dữ liệu/trạng thái DB thật khác
    // môi trường test) — xem log PM2 ngay sau khi gặp "Không thể tạo hồ sơ" để tra tiếp.
    console.error(`POST /api/create/${moduleKey} lỗi:`, err.stack || err.message);
    res.status(500).json({ error: 'Không thể tạo hồ sơ' });
  }
});

module.exports = router;
