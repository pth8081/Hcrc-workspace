// routes/employeeProfile.js — Hồ Sơ Nhân Sự (Phần C, đợt 1/4 module Nhân Sự — sau Cơ Cấu Tổ Chức/
// Onboarding-Offboarding đã build). Route RIÊNG (không qua GET /api/data chung) vì cần strip field nhạy
// cảm THEO TỪNG VAI TRÒ NGƯỜI XEM (xem lib/employeeProfile.js::getProfileForViewer()) — routes/data.js
// chỉ lọc theo ITEM (ẩn/hiện cả bản ghi), không strip field bên trong 1 bản ghi được phép xem.
const { requireHrPin } = require('../lib/hrPin');
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAppDataValue, getAllAppData, withLockedAppDataValue, setAppDataValueIfMissing } = require('../lib/appData');
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { verifyFileSignature } = require('../lib/fileSignature');
const employeeProfile = require('../lib/employeeProfile');
const { withDept } = require('../lib/hrMovement');
const rehire = require('../lib/rehire');
const { levelsOf, compare, assertSelfAssign, selfRule } = require('../lib/positionLevel');
const { notifyUsers } = require('../lib/notifications');
const employeeProfileImport = require('../lib/employeeProfileImport');
const { canManageContracts, ownContractsView } = require('../lib/laborContract');
const orgChart = require('../lib/orgChart');
const { assignPositionToProfile } = require('../lib/hrProfilePositionAssign');
const hrProfilePositionAssignImport = require('../lib/hrProfilePositionAssignImport');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { parseVNDateTime, cancelHrProcess } = require('../lib/recordActions');
const { insertSystemLog } = require('../lib/systemLogStore');
const { assertPayloadFileUrlsOwnedByUser } = require('../lib/uploadedFiles');
const { fixUploadedFilename } = require('../lib/uploadFilename');

// Hồ sơ chuyển sang "Đang làm việc" mà chưa có Chức Vụ chính thức thì gán bù theo quy trình Onboarding (v32.92). Trả về cảnh báo
// (nếu có) cho màn hình; lỗi ở bước này không được cản việc kích hoạt hồ sơ.
async function fillMissingPosition(profile, list, actor) {
  if (profile.positionKey || profile.dept || profile.jobTitle || !profile.processId) return null;
  try {
    const proc = (await getAllForCollection('hrProcesses')).find(p => p.id === profile.processId);
    return employeeProfile.fillMissingPositionFromOnboarding(profile, proc, await getAppDataValue('orgChartVersions'), list, actor.username, actor.name).warning;
  } catch (err) {
    console.error(`⚠️ Hồ sơ ${profile.employeeCode}: không gán bù được chức vụ —`, err.message);
    return 'Hồ sơ CHƯA được gán Chức Vụ chính thức do lỗi hệ thống, vui lòng gán tay ở "🏷️ Gán/Đổi Chức Vụ".';
  }
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026, "dữ liệu nhạy cảm nhân sự"): Hồ Sơ Nhân Sự trước đây không
// ghi gì vào "Nhật ký hệ thống" — cùng với việc bỏ nhánh admin ở lib/employeeProfile.js, thêm log SERVER-
// SIDE (không phụ thuộc client có gọi POST /api/log hay không) cho MỌI thao tác ghi (tạo/sửa/đổi trạng
// thái/gán chức vụ/liên kết tài khoản/tái tuyển) để admin đối chiếu ai đã xem/sửa gì. Fire-and-forget
// (không chặn response chính, lỗi ghi log không được phép làm hỏng thao tác chính đã thành công).
function logHrProfileAction(req, actionType, targetObject, description) {
  insertSystemLog({
    username: req.user.username, fullName: req.freshUser?.name || req.user.username, ipAddress: req.ip,
    module: 'HR', actionType, targetObject, description, status: 'SUCCESS'
  }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (Hồ Sơ Nhân Sự):', e.message));
}

const { pairsFor, adoptAccounts } = require('../lib/workIdentity');
const router = express.Router();

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): Khối 0 (moduleAccess.hrProfile)
// TRƯỚC ĐÂY chỉ được kiểm ở đúng 2 route tự phục vụ GET/PATCH /me — toàn bộ các route còn lại (danh
// sách, chi tiết theo mã/username, sửa, đổi trạng thái, liên kết tài khoản, gán chức vụ, tái tuyển,
// import/export...) không hề kiểm, nên tắt module "Hồ Sơ Nhân Sự" cho 1 tài khoản vẫn KHÔNG cản được họ
// gọi thẳng API nếu còn quyền dữ liệu (hrProfileManage/hrProfileEdit...) — đúng lớp lỗi đã vá cho khâu
// TẠO ở routes/create.js. Gác 1 điểm DUY NHẤT tại đây (mọi route của router này đều đi qua) thay vì rải
// rác từng route.
//
// NGOẠI LỆ /employee-directory: đây là picker "chọn nhân viên theo Hồ Sơ" dùng bởi module KHÁC (Hợp Đồng
// Lao Động — xem chú thích tại chính route đó), người chỉ có hrContractManage có thể đang bị tắt hẳn
// module hrProfile mà vẫn cần tra mã nhân viên hợp lệ; route đó tự gác quyền riêng và chỉ trả mã + tên
// (không field nhạy cảm nào).
// /linked-usernames (11/2026) — dùng bởi màn Sửa Người Dùng (module-admin-userstaging.js) để khoá ô
// "Vị Trí Kiêm Nhiệm" cho tài khoản ĐÃ liên kết hồ sơ Nhân Sự (nguồn nay là Hồ Sơ Nhân Sự, xem case
// 'secondaryPositions' ở applyProfileEdit()) — người quản lý Users có thể KHÔNG có bất kỳ quyền Hồ Sơ
// Nhân Sự nào nên cũng phải nằm ngoài gác module hrProfile, cùng lý do với /employee-directory.
// /secondary-position-options + /secondary-positions (11/2026, theo yêu cầu người dùng — "kiêm nhiệm
// khoá luôn ở màn Sửa Người Dùng, quy trình module khác bị vô hiệu vì không gán lại được"): admin cấu
// hình quy trình "Theo vị trí" ở module KHÁC (không phải Nhân Sự) cần tự gán Vị Trí Kiêm Nhiệm cho 1 tài
// khoản mà KHÔNG có/không nên cấp bất kỳ quyền Hồ Sơ Nhân Sự nào khác — cùng lý do exempt với
// /linked-usernames ở trên.
const HR_PROFILE_MODULE_EXEMPT_PATHS = new Set(['/employee-directory', '/linked-usernames', '/secondary-position-options', '/secondary-positions']);
function requireHrProfileModuleAccess(req, res, next) {
  if (HR_PROFILE_MODULE_EXEMPT_PATHS.has(req.path)) return next();
  if (!hasModuleAccessServer(req.freshUser, 'hrProfile')) {
    return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
  }
  next();
}
router.use(requireAuth, blockIfMustChangePassword, requireHrProfileModuleAccess);

// nowVN()/toLocaleString('vi-VN') sinh chuỗi "HH:mm:ss dd/MM/yyyy" — KHÔNG sort được bằng so sánh chuỗi
// (localeCompare/</>). 2 helper dưới đây dùng CHUNG cho GET .../history (gộp "Lịch Sử Nhân Sự") để vừa
// lấy đúng mốc thời gian thật (sort) vừa tách đúng phần "ngày" (hiển thị) từ các trường time dạng này
// (VD laborContracts[].history[].time, profile.profileEditHistory[].createdAt).
function vnTime(str) {
  const d = parseVNDateTime(str);
  return d ? d.getTime() : 0;
}
function vnDateOnly(str) {
  const d = parseVNDateTime(str);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : (str || '').slice(0, 10); // ngày theo giờ máy: đổi sang UTC sẽ lùi 1 ngày với việc làm trước 7 giờ sáng
}

function requireProfileManage(req, res, next) {
  if (!employeeProfile.canManageProfiles(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền quản lý Hồ Sơ Nhân Sự' });
  next();
}
// 3 middleware CHI TIẾT (9/2026, theo yêu cầu người dùng) — xem chú thích đầy đủ ở
// canCreateProfiles()/canEditProfiles()/canFullViewProfiles() (lib/employeeProfile.js). requireProfileManage
// ở trên GIỮ NGUYÊN, dùng cho action "quản lý tổng quát" không rơi gọn vào đúng 1 trong 3 nhóm dưới (hiện
// chỉ còn GET .../history — cố ý CHẶT hơn, xem chú thích riêng tại đó).
function requireProfileCreate(req, res, next) {
  if (!employeeProfile.canCreateProfiles(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền tạo Hồ Sơ Nhân Sự' });
  next();
}
function requireProfileEdit(req, res, next) {
  if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền sửa Hồ Sơ Nhân Sự' });
  next();
}
function requireProfileFullView(req, res, next) {
  if (!employeeProfile.canFullViewProfiles(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền xem danh sách Hồ Sơ Nhân Sự' });
  next();
}
// search-inactive/rehire (Tái Tuyển, task đã làm trước) — dùng được bởi CẢ người chỉ có quyền Tạo LẪN
// người có quyền Sửa (2 nhóm khác nhau đều hợp lý cần tính năng này: người tạo hồ sơ mới cần tránh tạo
// trùng, người sửa hồ sơ cần xử lý tiếp 1 hồ sơ cũ).
function requireProfileCreateOrEdit(req, res, next) {
  if (!employeeProfile.canCreateProfiles(req.freshUser) && !employeeProfile.canEditProfiles(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền tạo hoặc sửa Hồ Sơ Nhân Sự' });
  }
  next();
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): laborContracts.employeeUsername là
// field DUY NHẤT quyết định "nhân viên tự xem được hợp đồng lao động của chính mình" (xem
// canViewLaborContract() ở lib/recordViewScope.js) nhưng TRƯỚC ĐÂY không hề được gán ở BẤT KỲ điểm tạo
// hợp đồng nào (luôn null theo defaultContract()) — tính năng tự xem chết hoàn toàn, mọi nhân viên luôn
// thấy danh sách hợp đồng rỗng. Nay gán tự động tại 3 điểm: (1) tạo tay qua
// lib/createValidation.js::laborContracts, (2) tạo tự động theo hook Onboarding (routes/records.js), và
// (3) ở ĐÂY — mỗi khi hồ sơ được liên kết/đổi tài khoản VPDT (hợp đồng có thể đã được tạo TRƯỚC khi IT
// kịp cấp tài khoản, đúng trình tự Onboarding chuẩn). Ghi có tác dụng phụ CHÉO COLLECTION
// (employeeProfiles -> laborContracts, 2 khoá khác nhau, không atomic với nhau) — cùng tinh thần
// syncEmployeeProfileOnHrCompletion() ở routes/records.js: lỗi ở bước phụ này KHÔNG được làm hỏng thao
// tác chính đã ghi xong, chỉ log lại để tra cứu.
// Dữ liệu để xét tái tuyển. list: hồ sơ đang đọc trong khoá.
async function rehireContext(list) {
  const [contracts, processes, users, codes, entities] = await Promise.all([getAllForCollection('laborContracts'), getAllForCollection('hrProcesses'), getAppDataValue('users'), getAppDataValue(rehire.CODES_KEY), getAppDataValue('legalEntities')]);
  return { list, contracts, processes, users, codes, entities };
}
// Kích hoạt hồ sơ Onboarding: lựa chọn tái tuyển bắt đầu có hiệu lực, theo ngày vào làm đang ghi trên quy trình. → tài khoản vừa chuyển từ mã cũ sang.
async function startRehire(profile, list, user) {
  if (!profile.pendingRehire) return null;
  return rehire.activate(list, profile, (await getAllForCollection('hrProcesses')).find(h => h.id === profile.processId)?.startDate, user, await getAppDataValue('users'));
}
// Hồ sơ đã nghỉ mà quy trình Onboarding của nó đã huỷ hoặc đã xong từ trước khi nghỉ: không còn gì để kích hoạt.
async function isDeadRehire(profile) {
  if (profile.status !== 'INACTIVE' || profile.pendingRehire) return false;
  const h = (await getAllForCollection('hrProcesses')).find(x => x.id === profile.processId); return !h || h.status !== 'IN_PROGRESS';
}

async function syncLaborContractsEmployeeUsername(employeeCode, username, routeLabel) {
  try {
    const contracts = (await getAllForCollection('laborContracts'))
      .filter(c => c.employeeCode === employeeCode && c.employeeUsername !== username);
    for (const c of contracts) {
      await withLockedRecordForCollection('laborContracts', c.id, (item) => { item.employeeUsername = username; return item; });
    }
    return contracts.length;
  } catch (err) {
    console.error(`${routeLabel}: lỗi đồng bộ employeeUsername xuống Hợp Đồng Lao Động:`, err.message);
    return 0;
  }
}

// Xác nhận username (nếu có) khớp ĐÚNG 1 tài khoản VPDT đang hoạt động — dùng chung cho tạo tay + import
// hàng loạt, cùng luật với POST /by-code/:employeeCode/link-account bên dưới.
function assertActiveAccountIfGiven(username, allUsers) {
  if (!username) return;
  const account = (allUsers || []).find(u => u.username === username && u.active !== false);
  if (!account) throw new HttpError(400, `Tài khoản VPDT "${username}" không tồn tại hoặc đã bị khoá`);
}

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const MAX_MB = parseInt(process.env.UPLOAD_MAX_MB || '20', 10);
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const ALLOWED_EXT = new Set(['.xlsx', '.xls']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ALLOWED_EXT.has(ext) ? ext : ''}`);
    }
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) return cb(new HttpError(400, `Chỉ chấp nhận file Excel (.xlsx/.xls), không hỗ trợ: ${ext || '(không rõ)'}`));
    cb(null, true);
  }
});

// LỖI ĐÃ VÁ (Ảnh 2, 9/2026): thiếu createdAt/dept/jobTitle/processId khiến renderHrProfileManageList()
// (module-hrprofile.js, hrpfIdentitySnapshot()) KHÔNG BAO GIỜ suy được tên/phòng ban qua nhánh hrProcesses
// như chú thích hàm đó mô tả — chỉ suy được khi hồ sơ ĐÃ liên kết username (đường DB.users). Với hồ sơ
// hàng đợi Onboarding (GET .../onboarding-queue bên dưới, luôn username=null vì chưa qua Onboarding) đây
// là đường DUY NHẤT có tên hiển thị — bổ sung để tính năng mới hoạt động, đồng thời khớp đúng ý định ban
// đầu của hrpfIdentitySnapshot() cho cả danh sách "Quản Lý Hồ Sơ" cũ.
function stripForList(profile) {
  return {
    employeeCode: profile.employeeCode, username: profile.username, status: profile.status,
    createdAt: profile.createdAt, updatedAt: profile.updatedAt,
    dept: profile.dept, jobTitle: profile.jobTitle, positionLabel: profile.positionLabel, fullName: profile.fullName || null,
    // jobGrade (10/2026, phục vụ "Xuất Excel" của Gán Chức Vụ Hàng Loạt — module-hrprofile.js) — KHÔNG
    // nhạy cảm (đã hiện sẵn ở Chi Tiết hồ sơ cho mọi vai trò xem được hồ sơ), bổ sung vào đây để màn
    // Quản Lý Hồ Sơ xuất được NGAY từ danh sách đã tải, không cần round-trip thêm.
    jobGrade: profile.jobGrade || null,
    processId: profile.processId, leftIdentity: profile.leftIdentity || null,
    onboardingQueueStatus: profile.onboardingQueueStatus || null,
    dependentsPending: !!profile.dependentsPending,
    onboardingQueueCancelReason: profile.onboardingQueueCancelReason || null,
    onboardingQueueCancelledAt: profile.onboardingQueueCancelledAt || null,
    // employmentType/nationalId/mốc Ngày Vào Làm Việc (12/2026, theo yêu cầu người dùng: thêm bộ lọc
    // "Hình Thức Làm Việc"/"Căn Cước Công Dân"/"Khoảng Ngày Vào Làm Việc" ở màn Quản Lý Hồ Sơ) — route
    // này vốn CHỦ Ý "danh sách nhẹ ... không lộ field nhạy cảm" (xem chú thích GET / bên dưới), nhưng 2
    // field mới KHÔNG mở rộng phạm vi NGƯỜI XEM được — chỉ người đã canFullViewProfiles() (xem được
    // DANH SÁCH này) mới thấy, và người đó VỐN ĐÃ xem được nationalId/employmentType của TỪNG hồ sơ qua
    // GET /by-code/:code (Chi Tiết) rồi — bổ sung ở đây chỉ giúp LỌC HÀNG LOẠT được trên dữ liệu họ vốn
    // đã có quyền xem, không phải field hoàn toàn mới lộ ra cho vai trò nào chưa từng thấy được.
    employmentType: profile.employmentType || null,
    nationalId: profile.nationalId || null,
    // 3 field để client tự resolve "Ngày Vào Làm Việc" đúng khuôn hrpfResolveTenureBaseDate()
    // (module-hrprofile.js: tenureBaseDate -> joinDateAtPredecessorUnit -> joinDateAtHcrc -> DB.users
    // fallback) — không tính sẵn ở server để tránh lệch logic resolve với màn Chi Tiết đang hiển thị.
    tenureBaseDate: profile.tenureBaseDate || null,
    joinDateAtPredecessorUnit: profile.joinDateAtPredecessorUnit || null,
    joinDateAtHcrc: profile.joinDateAtHcrc || null
  };
}

// GET /api/hr-profile/me — hồ sơ của chính người đang đăng nhập (luôn xem đủ — chính chủ — TRỪ field
// admin đã chủ động ẨN qua "Trường Xem Của Chính Mình", 9/2026 theo yêu cầu người dùng — xem GET/PUT
// .../self-field-config bên dưới; mặc định [] = KHÔNG trường nào hiện tới khi admin chủ động chọn, xem
// defaults.js::hrProfileSelfVisibleFields). Trả kèm selfVisibleFields để client biết field nào đang bị ẩn
// mà KHÔNG cần đoán qua việc field đó có mặt hay không trong `profile` (hồ sơ CŨ tạo trước khi có tính
// năng Người phụ thuộc/Học vấn cũng thiếu tự nhiên 2 key này — lẫn lộn 2 nguyên nhân sẽ sai, xem chú
// thích dài ở renderHrpfProfileForm()/module-hrprofile.js).
router.get('/me', requireHrPin, async (req, res) => {
  try {
    // Khối 0: employeeProfiles không qua GET /api/data chung (field nhạy cảm, xem đầu file) nên
    // hasModuleAccessServer() không tự mirror được — phải tự chặn ở đây. Đợt test chuyên sâu 9/2026
    // (PQ, mục Phân Quyền) phát hiện trước đây route này KHÔNG hề kiểm tra Khối 0 — tắt
    // moduleAccess.hrProfile cho 1 user vẫn không cản được họ gọi thẳng route này xem hồ sơ chính mình.
    if (!hasModuleAccessServer(req.freshUser, 'hrProfile')) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    const list = (await getAppDataValue('employeeProfiles')) || [];
    const profile = employeeProfile.findProfileByUsername(list, req.freshUser.username);
    if (!profile) return res.status(404).json({ error: 'Bạn chưa có Hồ Sơ Nhân Sự (có thể tài khoản chưa được liên kết với hồ sơ Onboarding)' });
    const selfVisibleFields = employeeProfile.sanitizeSelfVisibleFields(
      (await getAppDataValue('hrProfileSelfVisibleFields')) || []);
    res.json({ profile: employeeProfile.stripSelfHiddenFields(profile, selfVisibleFields), selfVisibleFields });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/me'); }
});

// GET /api/hr-profile/my-contracts — nhân viên xem hợp đồng của chính mình (v33.27), chỉ cần vào được Hồ Sơ Nhân Sự. Bản gọn: không có bản Nháp, ghi chú, lịch sử, lịch hẹn chấm dứt.
router.get('/my-contracts', requireHrPin, async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrProfile') || !hasModuleAccessServer(req.freshUser, 'hrProfileMe')) return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    const labels = new Map(((await getAppDataValue('laborContractTypes')) || []).map(t => [t.id, t.label]));
    res.json({ contracts: ownContractsView(await getAllForCollection('laborContracts'), req.freshUser.username).map(c => ({ ...c, typeLabel: labels.get(c.contractType) || '' })) });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/my-contracts'); }
});

// PATCH /api/hr-profile/me — tự sửa trường tự phục vụ (SELF_EDITABLE_FIELDS) — field đang bị ẩn
// (selfVisibleFields) cũng KHÔNG tự sửa được qua đường này (đối xứng đúng phần không xem được ở GET
// /me — phòng request tự soạn/DevTools sửa tay gửi kèm field đã bị ẩn khỏi UI).
router.patch('/me', requireHrPin, async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrProfile')) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    const selfVisibleFields = employeeProfile.sanitizeSelfVisibleFields(
      (await getAppDataValue('hrProfileSelfVisibleFields')) || []);
    const editableFields = employeeProfile.SELF_EDITABLE_FIELDS.filter(
      f => !employeeProfile.SENSITIVE_FIELDS.includes(f) || selfVisibleFields.includes(f));
    let updated, dependentsSent = false;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const profile = employeeProfile.findProfileByUsername(list, req.freshUser.username);
      if (!profile) throw new HttpError(404, 'Bạn chưa có Hồ Sơ Nhân Sự');
      const { dependents, ...body } = req.body || {};
      employeeProfile.applyProfileEdit(profile, body, editableFields, req.freshUser.username, req.freshUser.name);
      // Người phụ thuộc tự khai: chờ Nhân Sự xác nhận mới vào hồ sơ và bảng lương.
      dependentsSent = dependents !== undefined && editableFields.includes('dependents') && employeeProfile.submitDependents(profile, dependents, req.freshUser.username);
      updated = profile;
      return list;
    });
    if (dependentsSent) await notifyDependents((req.allUsers || (await getAppDataValue('users')) || []).filter(u => u.active !== false && u.username !== req.freshUser.username && employeeProfile.canEditProfiles(u)).map(u => u.username), 'Người phụ thuộc chờ xác nhận', `${req.freshUser.name || req.freshUser.username} (${updated.employeeCode}) vừa khai ${updated.dependentsPending.list.length} người phụ thuộc. Mở hồ sơ để xác nhận.`);
    res.json({ ok: true, dependentsSent, profile: employeeProfile.stripSelfHiddenFields(updated, selfVisibleFields), selfVisibleFields });
  } catch (err) { sendCatchError(res, err, 'PATCH /api/hr-profile/me'); }
});

const notifyDependents = (names, title, message) => notifyUsers(names, 'HR', title, message, '/hrProfile').catch(e => console.error('⛔ Người phụ thuộc: không gửi được thông báo —', e.message));
// Nhân Sự xác nhận hoặc từ chối người phụ thuộc nhân viên tự khai.
router.post('/by-code/:employeeCode/dependents-review', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ Nhân Sự có quyền sửa hồ sơ mới xác nhận được người phụ thuộc' });
    const approve = req.body?.approve === true; let updated;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const profile = employeeProfile.findProfile(list, req.params.employeeCode);
      if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      updated = employeeProfile.reviewDependents(profile, { approve, reason: req.body?.reason, submittedAt: req.body?.submittedAt }, req.freshUser.username, req.freshUser.name);
      return list;
    });
    logHrProfileAction(req, approve ? 'APPROVE_DEPENDENTS' : 'REJECT_DEPENDENTS', updated.employeeCode, `${approve ? 'Xác nhận' : 'Từ chối'} người phụ thuộc nhân viên tự khai [${updated.employeeCode}]`);
    if (updated.username) await notifyDependents([updated.username], approve ? 'Người phụ thuộc đã được xác nhận' : 'Người phụ thuộc bị từ chối', approve ? 'Thông tin đã vào hồ sơ của bạn.' : `Lý do: ${updated.dependentsRejected.reason}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/dependents-review`); }
});

// GET /api/hr-profile — danh sách nhẹ (HR/admin only) — dùng cho màn quản lý, không lộ field nhạy cảm.
router.get('/', async (req, res) => {
  try {
    if (!employeeProfile.canFullViewProfiles(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền xem danh sách Hồ Sơ Nhân Sự' });
    const list = (await getAppDataValue('employeeProfiles')) || [];
    // Ảnh 2 (9/2026): hồ sơ đang ở "hàng đợi" (PENDING chờ HR Xác Nhận, hoặc CANCELLED đã Hủy) KHÔNG hiện
    // ở đây — chỉ hiện ở tab riêng "🕐 Hồ Sơ Onboarding" (GET .../onboarding-queue bên dưới). Hồ sơ
    // CONFIRMED (10/2026 — đã "Xác Nhận", coi như "đã nhận việc", xem PATCH .../by-code/:code) LỌT QUA
    // filter này một cách tự nhiên (không phải PENDING/CANCELLED) nên tự hiện ở đây — đúng yêu cầu người
    // dùng "xác nhận thì chuyển vào quản lý hồ sơ" — ĐỒNG THỜI vẫn hiện ở tab hàng đợi Onboarding (không
    // loại trừ lẫn nhau, xem GET .../onboarding-queue) để phục vụ báo cáo đầy đủ tại đúng chỗ đó.
    // (11/2026, theo yêu cầu người dùng — "nhân sự có thể tự active ở danh sách quản lý hồ sơ mà không cần
    // vào quản lý hồ sơ onboarding"): HR thật (canEditProfiles() — hrProfileManage/hrProfileEdit) GIỜ CŨNG
    // thấy hồ sơ PENDING ngay tại đây (kèm badge rõ ràng ở client, xem renderHrProfileList()/
    // module-hrprofile.js) để có thể bấm "🚀 Kích Hoạt" (POST .../by-code/:code/activate-onboarding) mà
    // không bắt buộc phải mở đúng tab Onboarding. Người dùng KHÔNG có canEditProfiles() (vd actor chỉ có
    // hrOnboardingProcessManage/hrOnboardingManage) vẫn KHÔNG thấy gì thêm ở đây — giữ nguyên phạm vi cũ,
    // chỉ xem/sửa qua tab Onboarding như trước.
    const isRealHrEditor = employeeProfile.canEditProfiles(req.freshUser);
    const managed = list.filter(p => p.onboardingQueueStatus !== 'CANCELLED' && (p.onboardingQueueStatus !== 'PENDING' || isRealHrEditor));
    res.json({ profiles: managed.map(stripForList) });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile'); }
});

// GET /api/hr-profile/onboarding-queue — Ảnh 2 (9/2026, theo yêu cầu người dùng): "hàng đợi" hồ sơ nháp
// vừa đặt chỗ lúc tạo Onboarding (PENDING, chưa được HR mở ra "Xác Nhận"/cập nhật tiếp) + hồ sơ đã bị
// "Hủy" (CANCELLED, coi như KHÔNG tuyển ứng viên này — GIỮ LẠI, không xoá, để phục vụ báo cáo "không nhận
// việc" sau này) + hồ sơ đã "Xác Nhận" (CONFIRMED, 10/2026 theo yêu cầu người dùng — coi như "đã nhận
// việc", xem chú thích onboardingQueueStatus ở lib/employeeProfile.js::defaultProfile() — GIỮ LẠI ở đây
// CÙNG LÚC với việc đã lọt vào "Quản Lý Hồ Sơ" (GET / ở trên, filter != PENDING/CANCELLED nên CONFIRMED
// tự động qua), phục vụ báo cáo đầy đủ 3 trạng thái hàng đợi tại đúng 1 nơi). Luôn sắp xếp MỚI TẠO TRƯỚC
// (createdAt giảm dần, đúng yêu cầu người dùng). Gác RIÊNG hrOnboardingManage — KHÔNG dùng
// hrProfileManage/hrProfileFullView (đã xác nhận với người dùng: tab mới này tách biệt hẳn khỏi quyền Hồ
// Sơ Nhân Sự, dùng đúng quyền quản lý Onboarding đã có sẵn). (11/2026) hrOnboardingProcessManage GIỜ
// CŨNG mở được — người CHỈ có quyền mới (không kèm hrOnboardingManage) vẫn cần thấy hàng đợi để mở hồ sơ
// ra sửa (xem classifyOnboardingQueueBypassActor()/PATCH /by-code bên dưới), mirror đúng
// hrpfCanManageOnboarding() (module-hrprofile.js).
// Hồ sơ chưa liên kết tài khoản (v33.98): danh sách kèm lý do, và nút liên kết ngay những hồ sơ khớp chắc chắn (lib/profileLink.js).
router.get('/link-check', async (req, res) => {
  try { if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ Nhân Sự được xem danh sách này' }); const link = require('../lib/profileLink'); res.json(link.review(await link.load(), req.freshUser.username)); } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/link-check'); }
});
router.post('/link-check', async (req, res) => {
  try { if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ Nhân Sự được liên kết hồ sơ' }); res.json(await require('../lib/profileLink').run(req.freshUser)); } catch (err) { sendCatchError(res, err, 'POST /api/hr-profile/link-check'); }
});
router.get('/onboarding-queue', async (req, res) => {
  try {
    if (!req.freshUser?.perms?.hrOnboardingManage && !req.freshUser?.perms?.hrOnboardingProcessManage) {
      return res.status(403).json({ error: 'Bạn không có quyền quản lý Onboarding' });
    }
    const list = (await getAppDataValue('employeeProfiles')) || [];
    const queue = list
      .filter(p => p.onboardingQueueStatus === 'PENDING' || p.onboardingQueueStatus === 'CANCELLED' || p.onboardingQueueStatus === 'CONFIRMED')
      .map(stripForList)
      .sort((a, b) => vnTime(b.createdAt) - vnTime(a.createdAt));
    res.json({ profiles: queue });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/onboarding-queue'); }
});

// POST /api/hr-profile/by-code/:employeeCode/onboarding-queue/cancel — "Hủy" 1 hồ sơ đang ở hàng đợi
// Onboarding (nút ✖ Hủy, tab "🕐 Hồ Sơ Onboarding"): coi như KHÔNG tuyển ứng viên này — hồ sơ VẪN Ở LẠI
// (không xoá) với trạng thái Đã hủy, xem cancelOnboardingQueueProfile() (lib/employeeProfile.js). Cascade
// huỷ luôn quy trình hrProcesses ONBOARDING đang gắn (processId) nếu còn IN_PROGRESS — tái dùng
// cancelHrProcess() (lib/recordActions.js, CÙNG hàm nút "Hủy Quy Trình" ở Nghiệp Vụ Nâng Cao dùng) để chỉ
// có 1 nguồn xử lý huỷ quy trình DUY NHẤT. KHÔNG gọi cleanupDraftProfileOnOnboardingClosed()
// (routes/records.js) — hàm đó XOÁ HẲN hồ sơ DRAFT mồ côi, dành riêng cho nút "Hủy Quy Trình", cố ý GIỮ
// NGUYÊN không đổi (xem chú thích onboardingQueueStatus ở lib/employeeProfile.js::defaultProfile()).
router.post('/by-code/:employeeCode/onboarding-queue/cancel', async (req, res) => {
  try {
    if (!req.freshUser?.perms?.hrOnboardingManage) return res.status(403).json({ error: 'Bạn không có quyền quản lý Onboarding' });
    let updated, processId = null;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      processId = employeeProfile.findProfile(list, req.params.employeeCode)?.processId ?? null;
      updated = employeeProfile.cancelOnboardingQueueProfile(list, req.params.employeeCode, req.body?.reason, req.freshUser.username, req.freshUser.name);
      return list;
    });
    if (processId != null) {
      await withLockedRecordForCollection('hrProcesses', processId, (item) => {
        if (item.status === 'IN_PROGRESS') {
          cancelHrProcess(req.freshUser, item, { reason: `Không tuyển ứng viên (Hủy ở tab Hồ Sơ Onboarding) — ${updated.onboardingQueueCancelReason}` });
        }
        return item;
      });
    }
    logHrProfileAction(req, 'ONBOARDING_QUEUE_CANCEL', req.params.employeeCode, `Hủy hồ sơ Onboarding (không tuyển) [${req.params.employeeCode}] — Lý do: ${updated.onboardingQueueCancelReason}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/onboarding-queue/cancel`); }
});

// GET /api/hr-profile/employee-directory — danh sách CỰC nhẹ (chỉ employeeCode + tên hiển thị, KHÔNG
// có field nhạy cảm/username/status) — dùng cho picker "chọn nhân viên theo Hồ Sơ" ở module KHÁC (VD
// Hợp Đồng Lao Động, xem module-hopdonglaodong.js). Mở quyền RỘNG HƠN GET / (chỉ hrProfileManage) —
// thêm cả hrContractManage vì 2 quyền này có thể gán cho người KHÁC nhau, người chỉ quản lý Hợp Đồng
// Lao Động vẫn cần tra được mã nhân viên hợp lệ dù không có hrProfileManage. Loại "Đã nghỉ việc"
// (INACTIVE) — tạo hợp đồng lao động mới cho người đã nghỉ là vô lý.
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Thấp): danh sách quyền ở đây bỏ sót 2
// trong 3 quyền chi tiết ra đời sau (hrProfileFullView/hrProfileEdit — xem canFullViewProfiles()) dù cả
// 2 đều xem được TOÀN BỘ hồ sơ ở GET / với nhiều thông tin hơn hẳn route này — người được giao đúng 2
// quyền đó lại không dùng được picker chọn nhân viên, phải xin thêm hrProfileManage (quyền rộng hơn
// nhiều) chỉ để gõ chọn 1 mã nhân viên.
// MỞ RỘNG quyền (12/2026, theo yêu cầu người dùng: thêm bộ lọc "Tình Trạng Hợp Đồng"/"Hình Thức Làm
// Việc" cho màn Onboarding/Offboarding) — thêm 4 quyền quản lý Onboarding/Offboarding (module-hrlifecycle.js
// đọc danh bạ này để tra cứu employmentType/latestContractStatus theo employeeCode/username, vì
// hrProcesses KHÔNG tự lưu 2 field đó — xem chú thích employmentType/latestContractStatus ngay dưới).
// CÙNG tinh thần mở rộng đã có ở trên (hrProfileFullView/hrProfileEdit/hrContractManage) — mỗi lần có
// module KHÁC cần tra cứu nhẹ, chỉ thêm ĐÚNG quyền của module đó, không mở rộng tràn lan.
// trainingManage/trainingInstruct (12/2026, theo yêu cầu người dùng: thêm cột "Mã Nhân Viên" vào Excel
// "Kết Quả Đào Tạo" — xem exportTrainingResultsExcel(), module-internalcomms-daotao.js — tra employeeCode
// theo username (r.creator) để bên Đào Tạo biết đúng nhân viên nào đạt điểm bao nhiêu).
function canReadEmployeeDirectory(user) {
  return !!(employeeProfile.canFullViewProfiles(user) || canManageContracts(user)
    || user?.perms?.hrOnboardingProcessManage || user?.perms?.hrOnboardingManage
    || user?.perms?.hrOffboardingProcessManage || user?.perms?.hrOffboardingManage
    || user?.perms?.trainingManage || user?.perms?.trainingInstruct);
}
// Công & Phép (12/2026, v32.82): người quản lý chấm công/duyệt nghỉ phép tìm theo Họ Tên nên cần tra tên theo mã.
// CHỈ trả mã + họ tên, không kèm các field khác của danh bạ. Cùng điều kiện mở 2 tab đó ở lib/recordViewScope.js.
function canReadEmployeeNames(user) {
  return !!user?.perms?.hrAttendanceManage && hasModuleAccessServer(user, 'hrAttendance');
}
router.get('/employee-directory', async (req, res) => {
  try {
    const fullDirectory = canReadEmployeeDirectory(req.freshUser);
    if (!fullDirectory && !canReadEmployeeNames(req.freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền tra cứu danh sách nhân viên từ Hồ Sơ Nhân Sự' });
    }
    const appData = await getAllAppData();
    const list = (appData.employeeProfiles || []).filter(p => p.status !== 'INACTIVE');
    if (!fullDirectory) {
      // Bỏ ứng viên chưa nhận việc/đã huỷ tuyển (cùng luật giấu ở GET /): chưa phải nhân viên.
      const working = list.filter(p => !['PENDING', 'CANCELLED'].includes(p.onboardingQueueStatus));
      return res.json({ directory: working.map(p => ({
        employeeCode: p.employeeCode,
        fullName: employeeProfile.resolveProfileDisplayName(p, appData.users, appData.hrProcesses)
      })) });
    }
    // latestContractByEmployeeCode (12/2026) — hợp đồng MỚI TẠO GẦN NHẤT (id lớn nhất, đúng khuôn
    // getHrContractList()/module-hopdonglaodong.js sắp theo id giảm dần) của TỪNG mã nhân viên, dùng để
    // trả về `latestContractStatus` — KHÔNG phải "hợp đồng đang hiệu lực" (1 nhân viên có thể có nhiều
    // hợp đồng DRAFT/ACTIVE/EXPIRED/TERMINATED/SUPERSEDED theo thời gian, lấy đúng bản MỚI NHẤT phản ánh
    // đúng tình trạng hiện tại nhất, kể cả khi hợp đồng gần nhất chỉ mới là Nháp). laborContracts đã "tốt
    // nghiệp" sang bảng SQL riêng (KHÔNG còn nằm trong dbo.AppData/getAllAppData() — xem
    // sql/schema.sql::dbo.LaborContracts) — PHẢI đọc qua getAllForCollection(), không phải appData.*.
    const allContracts = await getAllForCollection('laborContracts');
    const latestContractByEmployeeCode = {};
    for (const c of allContracts) {
      if (!c.employeeCode) continue;
      const cur = latestContractByEmployeeCode[c.employeeCode];
      if (!cur || (c.id || 0) > (cur.id || 0)) latestContractByEmployeeCode[c.employeeCode] = c;
    }
    const directory = list.map(p => ({
      employeeCode: p.employeeCode,
      fullName: employeeProfile.resolveProfileDisplayName(p, appData.users, appData.hrProcesses),
      // username (11/2026, theo yêu cầu người dùng "dán nhiều Mã Nhân Viên để tự động thêm vào ô chọn
      // người" — xem bindPeopleMultiSelectBulkPaste(), core.js): CHỈ thêm field này, KHÔNG đổi gì field
      // cũ — 2 nơi tiêu thụ hiện có (module-conghop.js/module-hopdonglaodong.js) chỉ đọc employeeCode/
      // fullName nên không bị ảnh hưởng. null nếu hồ sơ chưa liên kết tài khoản VPDT nào.
      username: p.username || null,
      // dept/jobTitle (11/2026, theo yêu cầu người dùng — Nhân Sự muốn xem Chức Danh/Phòng Ban ngay ở
      // màn Hợp Đồng Lao Động, không chỉ Mã NV): KHÔNG phải field nhạy cảm, lấy đúng giá trị đã resolve
      // từ Cơ Cấu Tổ Chức (applyPositionAssignment()), không phải snapshot tĩnh lúc tạo hợp đồng.
      dept: p.dept || null,
      jobTitle: p.jobTitle || null,
      // joinDateAtHcrc (MỚI 11/2026, LỖI ĐÃ VÁ — báo cáo người dùng: hồ sơ ĐÃ CÓ "Ngày vào HCRC" nhưng
      // "Tìm Trong Onboarding/Hồ Sơ NS" ở form Người Dùng/Mã NV ↔ Tài Khoản vẫn báo "không tìm thấy") —
      // findEmployeeProfileStartDateCandidates() (module-admin-submissiongroups.js) TRƯỚC ĐÂY đọc thẳng
      // `DB.employeeProfiles` ở client, nhưng collection đó CHƯA TỪNG được nạp vào DB.* qua bất kỳ đường
      // nào (employeeProfiles bị chặn hẳn khỏi GET /api/data chung — dữ liệu nhạy cảm, xem CLAUDE.md) —
      // `DB.employeeProfiles` LUÔN rỗng trong thực tế dù chỉ test tự seed tay mới "thấy" hoạt động. Thêm
      // field THẬT DUY NHẤT cần (ngày vào làm — KHÔNG phải thông tin nhạy cảm, cùng mức với dept/jobTitle
      // ở trên) vào route đã có sẵn này để client gọi qua API thật thay vì đọc 1 mảng không tồn tại.
      joinDateAtHcrc: p.joinDateAtHcrc || null,
      // workEmail/contactPhone (MỚI 12/2026, theo yêu cầu người dùng "cho phép đồng bộ phần email và số
      // điện thoại từ nhân sự sang phân quyền") — CÙNG MỨC KHÔNG NHẠY CẢM với dept/jobTitle/joinDateAtHcrc
      // ở trên (KHÔNG nằm trong SENSITIVE_FIELDS, lib/employeeProfile.js — khác hẳn personalEmail/
      // emergencyContactPhone có trong danh sách đó). Dùng cho autoFillContactFromHrProfile() ở màn
      // Người Dùng & Phân Quyền (module-admin-submissiongroups.js), KHÔNG phải personalEmail (email cá
      // nhân) — workEmail là "Email công ty" đúng nghĩa tài khoản đăng nhập/nhận thông báo hệ thống.
      workEmail: p.workEmail || null,
      contactPhone: p.contactPhone || null,
      // employmentType/latestContractStatus (MỚI 12/2026, theo yêu cầu người dùng — bộ lọc "Hình Thức Làm
      // Việc"/"Tình Trạng Hợp Đồng" ở màn Onboarding/Offboarding, module-hrlifecycle.js) — CÙNG MỨC KHÔNG
      // NHẠY CẢM với dept/jobTitle ở trên (KHÔNG nằm trong SENSITIVE_FIELDS).
      employmentType: p.employmentType || null,
      latestContractStatus: latestContractByEmployeeCode[p.employeeCode]?.status || null
    }));
    res.json({ directory });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/employee-directory'); }
});

// GET /api/hr-profile/linked-usernames (11/2026) — danh sách CỰC nhẹ, CHỈ username (không field nhạy
// cảm/hồ sơ nào khác) của các tài khoản ĐÃ liên kết hồ sơ Nhân Sự — xem chú thích đầy đủ tại
// HR_PROFILE_MODULE_EXEMPT_PATHS. KHÔNG đòi bất kỳ quyền Hồ Sơ Nhân Sự nào (chỉ cần đăng nhập, xem
// router.use() ở đầu file) vì đây chỉ phục vụ UI-lock ở màn KHÁC (Quản Lý Người Dùng), không tiết lộ nội
// dung hồ sơ gì.
router.get('/linked-usernames', async (req, res) => {
  try {
    const list = (await getAppDataValue('employeeProfiles')) || [];
    const usernames = [...new Set(list.filter(p => p.username).map(p => p.username))];
    res.json({ usernames });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/linked-usernames'); }
});

// canManageSecondaryPositionsOnly() (11/2026) — dùng cho 2 route /secondary-position-options +
// /secondary-positions ngay dưới: ai ĐÃ có quyền sửa Hồ Sơ Nhân Sự (canEditProfiles) dùng được luôn,
// HOẶC ai có quyền RIÊNG hrSecondaryPositionManage (hẹp, chỉ đúng khối Vị Trí Kiêm Nhiệm) — xem chú
// thích đầy đủ tại checkbox "pHrSecondaryPositionManage" (systemSection.html).
function canManageSecondaryPositionsOnly(user) {
  return employeeProfile.canEditProfiles(user) || !!user?.perms?.hrSecondaryPositionManage;
}

// buildWorkflowParticipatingPositionPairs(appData) — mirror CHÍNH XÁC phía server của
// wfPositionPairPickerItems() (public/js/module-admin-specialperm.js, khối 17 "Vị Trí Tham Gia Quy
// Trình"): nguồn ƯU TIÊN là appData.workflowParticipatingPositions (danh mục cặp Chức Danh+Phòng Ban
// admin tự dựng, KHÔNG đòi hỏi phải có node thật trong Cơ Cấu Tổ Chức — cùng danh mục admin đã dùng để
// cấu hình bước duyệt "Theo vị trí"/Mixed Approval Rules); danh mục rỗng (chưa cấu hình gì) thì fallback
// về tích chéo DB.jobTitles×DB.depts + DB.storeJobTitles×DB.stores + từng Vị Trí Làm Việc tự thêm, ĐÚNG
// hành vi wfPositionPairCatalogItems() phía client. Sửa 1 bên PHẢI sửa cả 2 bên.
function buildWorkflowParticipatingPositionPairs(appData) {
  const catalog = Array.isArray(appData.workflowParticipatingPositions) ? appData.workflowParticipatingPositions : [];
  if (catalog.length) {
    return catalog.filter(p => p && p.jobTitle).map(p => ({ jobTitle: p.jobTitle, dept: p.dept || '' }));
  }
  const pairs = [];
  (appData.jobTitles || []).forEach(jt => {
    (appData.depts || []).forEach(d => pairs.push({ jobTitle: jt, dept: d }));
  });
  (appData.storeJobTitles || []).forEach(t => {
    if (!t || !t.label) return;
    (appData.stores || []).forEach(s => pairs.push({ jobTitle: t.label, dept: s }));
  });
  (appData.positionTypes || []).filter(t => t && !t.builtin).forEach(t => {
    (t.jobTitles || []).forEach(jt => {
      (t.locations || []).forEach(d => pairs.push({ jobTitle: jt, dept: d }));
    });
  });
  return pairs;
}
// GET /api/hr-profile/secondary-position-options?username=X (11/2026, theo yêu cầu người dùng — "vị trí
// kiêm nhiệm bị khoá ở màn Sửa Người Dùng từ khi chuyển sang Hồ Sơ Nhân Sự quản lý, quy trình module
// khác dùng 'Theo vị trí' bị vô hiệu vì không ai (ngoài HR) gán lại được"): trả về danh sách vị trí để
// chọn + Vị Trí Kiêm Nhiệm HIỆN TẠI của tài khoản.
//
// QUYẾT ĐỊNH THIẾT KẾ (xác nhận lại với người dùng, 11/2026 — "sửa ở đây không được update ngược lại Hồ
// Sơ Nhân Sự, để HR không thấy/không hoang mang"): route này đọc/ghi THẲNG `user.secondaryPositions[]`,
// KHÔNG đụng tới `employeeProfiles`/`profile.secondaryPositions` ở BẤT KỲ bước nào — vì vậy KHÔNG đòi hồ
// sơ Nhân Sự phải tồn tại/liên kết.
//
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng — "ô này chỉ tìm được vị trí CÓ THẬT trong Cơ Cấu Tổ Chức, trong
// khi ô 'Vị Trí Kiêm Nhiệm (tuỳ chọn)' ở TRÊN lại tìm được chức danh HO/Siêu Thị đã tạo ở phân quyền mà
// không cần có node — không nhất quán"): TRƯỚC ĐÂY `positions` chỉ lấy node POSITION thật trong Cơ Cấu Tổ
// Chức đang áp dụng, và `current` phải khớp lại với 1 node mới hiện ra được (cặp không khớp -> liệt kê
// riêng ở legacyUnresolved, không chọn lại được). Nhưng ô "Vị Trí Kiêm Nhiệm (tuỳ chọn)" (màn Sửa Người
// Dùng, TRƯỚC khi tài khoản liên kết hồ sơ HR) từ trước tới nay vẫn dùng wfPositionPairPickerItems() —
// nguồn RỘNG HƠN hẳn (DB.workflowParticipatingPositions, KHÔNG đòi hỏi node thật) — và khi lưu chỉ
// sanitize hình dạng (sanitizeSecondaryPositions(), routes/data.js), KHÔNG đối chiếu Cơ Cấu Tổ Chức. Nay
// đổi `positions` sang dùng ĐÚNG nguồn đó (buildWorkflowParticipatingPositionPairs() ở trên — mirror
// server-side của wfPositionPairPickerItems()), và `current` trả thẳng (jobTitle, dept) hiện có — KHÔNG
// còn khái niệm "khớp node"/legacyUnresolved nữa (vị trí kiêm nhiệm của Loan "Thẩm định ultrafresh" vẫn
// hiện chọn lại được dù node tương ứng đã không còn trong Cơ Cấu Tổ Chức hiện tại, ĐÚNG NHƯ ô trên).
router.get('/secondary-position-options', async (req, res) => {
  try {
    if (!canManageSecondaryPositionsOnly(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền gán Vị Trí Kiêm Nhiệm' });
    const username = String(req.query.username || '').trim();
    if (!username) return res.status(400).json({ error: 'Thiếu tài khoản cần xem' });
    const appData = await getAllAppData();
    const userRecord = (appData.users || []).find(u => u.username === username);
    if (!userRecord) return res.status(404).json({ error: 'Không tìm thấy tài khoản này' });
    const positions = buildWorkflowParticipatingPositionPairs(appData);
    const current = (userRecord.secondaryPositions || [])
      .filter(sp => sp && sp.jobTitle)
      .map(sp => ({ jobTitle: sp.jobTitle, dept: sp.dept || '' }));
    // Mở ô của chính mình: kèm quyền tự gán và cấp từng vị trí (v33.24).
    if (username !== req.freshUser.username) return res.json({ positions, current });
    const levels = levelsOf(appData), self = selfRule(req.freshUser, levels);
    res.json({ positions: positions.map(p => { const grade = levels.ofPair(p); return { ...p, grade, level: compare(levels, grade, self.mine) }; }), current, self });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/secondary-position-options'); }
});

// POST /api/hr-profile/secondary-positions — ghi Vị Trí Kiêm Nhiệm cho 1 tài khoản, GHI ĐÈ toàn bộ
// user.secondaryPositions[] bằng đúng danh sách (jobTitle, dept) gửi lên (đã chọn từ GET ở trên — luôn
// phản ánh TOÀN BỘ trạng thái hiện tại, nên "ghi đè toàn bộ" ở đây tương đương "lưu đúng những gì đang
// chọn trên màn", không làm mất gì actor không chủ động bỏ chọn).
//
// LỖI ĐÃ VÁ (11/2026, cùng đợt sửa GET ở trên — xem chú thích đầy đủ tại buildWorkflowParticipatingPositionPairs()):
// TRƯỚC ĐÂY bắt buộc mỗi dòng phải là 1 `positionKey` khớp 1 node POSITION THẬT trong Cơ Cấu Tổ Chức đang
// áp dụng — khác hẳn ô "Vị Trí Kiêm Nhiệm (tuỳ chọn)" ở màn Sửa Người Dùng (TRƯỚC khi tài khoản liên kết
// hồ sơ HR), vốn chỉ sanitize HÌNH DẠNG (sanitizeSecondaryPositions(), routes/data.js — jobTitle bắt
// buộc, dept tuỳ chọn, KHÔNG đối chiếu Cơ Cấu Tổ Chức/danh mục nào). Nay đổi sang ĐÚNG mức kiểm đó cho
// nhất quán — nhận thẳng {jobTitle, dept} từ client, không còn khái niệm positionKey/node ở route này.
//
// KHÔNG đụng tới `employeeProfiles`/`profile.secondaryPositions` (xác nhận với người dùng — sửa ở đây
// KHÔNG được "update ngược lại" Hồ Sơ Nhân Sự, để HR không thấy thay đổi họ không tự làm, tránh hoang
// mang). Đánh dấu `source: 'ADMIN_QUICK_EDIT'` trên mỗi dòng ghi — dấu này CHỈ dùng để 3 điểm đồng bộ 1
// chiều từ Hồ Sơ Nhân Sự xuống (PATCH /by-code, link-account, relink-account) biết đường GIỮ LẠI (không
// vô tình xoá) những dòng actor vừa gán ở đây khi HR lưu hồ sơ (dù chỉ sửa field khác, không đụng khối
// Kiêm Nhiệm) — matchesPositionPair()/resolvePositionApprovers() (lib/positionApprovers.js) chỉ so khớp
// theo (jobTitle, dept), hoàn toàn không đọc field `source` này nên không ảnh hưởng gì tới việc chấm
// "Theo vị trí" đang chạy.
router.post('/secondary-positions', async (req, res) => {
  try {
    if (!canManageSecondaryPositionsOnly(req.freshUser)) return res.status(403).json({ error: 'Bạn không có quyền gán Vị Trí Kiêm Nhiệm' });
    const username = String(req.body?.username || '').trim();
    if (!username) return res.status(400).json({ error: 'Thiếu tài khoản cần gán' });
    const items = Array.isArray(req.body?.secondaryPositions) ? req.body.secondaryPositions : [];
    // Vị trí kiêm nhiệm cho người giữ nó quyền duyệt theo chức danh: chỉ nhận vị trí trong danh mục; tự gán cho mình cần quyền riêng (lib/positionLevel.js).
    const appData = await getAllAppData(), pairKey = (p) => `${p.jobTitle}\u0000${p.dept || ''}`;
    const allowed = new Set([...buildWorkflowParticipatingPositionPairs(appData), ...((appData.users || []).find(u => u.username === username)?.secondaryPositions || []).filter(sp => sp?.jobTitle)].map(pairKey)); // vị trí đang giữ từ trước thì giữ được
    const seenKeys = new Set();
    const resolved = [];
    for (const item of items) {
      if (!item || typeof item.jobTitle !== 'string' || !item.jobTitle.trim()) {
        throw new HttpError(400, 'Thiếu Chức Danh cho 1 dòng Vị Trí Kiêm Nhiệm');
      }
      const jobTitle = item.jobTitle.trim().slice(0, 200);
      const dept = typeof item.dept === 'string' ? item.dept.trim().slice(0, 200) : '';
      const dedupeKey = `${jobTitle}\u0000${dept}`;
      if (seenKeys.has(dedupeKey)) throw new HttpError(400, 'Trùng lặp vị trí trong danh sách gửi lên');
      if (!allowed.has(dedupeKey)) throw new HttpError(400, `Vị trí "${jobTitle}${dept ? ` — ${dept}` : ''}" không có trong danh mục Vị Trí Tham Gia Quy Trình`);
      seenKeys.add(dedupeKey);
      if (resolved.length >= 20) throw new HttpError(400, 'Chỉ được chọn tối đa 20 vị trí kiêm nhiệm');
      resolved.push({ jobTitle, dept, source: 'ADMIN_QUICK_EDIT' });
    }
    let overNote = '';
    if (username === req.freshUser.username) {
      const held = new Set(((appData.users || []).find(u => u.username === username)?.secondaryPositions || []).filter(Boolean).map(pairKey)), levels = levelsOf(appData);
      overNote = assertSelfAssign(req.freshUser, resolved.filter(p => !held.has(pairKey(p))).map(p => ({ label: p.dept ? `${p.jobTitle}, ${p.dept}` : p.jobTitle, grade: levels.ofPair(p) })), levels);
    }
    let found = false;
    await withLockedAppDataValue('users', (list) => (list || []).map(u => {
      if (u.username !== username) return u;
      found = true;
      return { ...u, secondaryPositions: resolved };
    }));
    if (!found) return res.status(404).json({ error: 'Không tìm thấy tài khoản này' });
    insertSystemLog({
      username: req.user.username, fullName: req.freshUser?.name || req.user.username, ipAddress: req.ip,
      module: 'HR', actionType: 'UPDATE_SECONDARY_POSITIONS_NON_HR', targetObject: username,
      description: `${overNote ? `${overNote}. ` : ''}Sửa Vị Trí Kiêm Nhiệm của tài khoản [${username}] qua màn Phân Quyền (quyền hrSecondaryPositionManage — không cần quyền Hồ Sơ Nhân Sự đầy đủ, không update ngược lại Hồ Sơ Nhân Sự)`,
      status: 'SUCCESS'
    }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (Vị Trí Kiêm Nhiệm):', e.message));
    res.json({ ok: true, secondaryPositions: resolved });
  } catch (err) { sendCatchError(res, err, 'POST /api/hr-profile/secondary-positions'); }
});

// GET /api/hr-profile/position-options — danh sách phẳng mọi vị trí (node POSITION) của bản Cơ Cấu Tổ
// Chức ĐANG ÁP DỤNG — dùng cho ô tìm-kiếm-gõ-chọn "Chức Vụ" ở Hồ Sơ Nhân Sự (module-hrprofile.js). Chỉ
// người có quyền SỬA hồ sơ (requireProfileEdit = hrProfileManage HOẶC hrProfileEdit, xem
// canEditProfiles()) — TRÙNG ĐÚNG quyền được phép gán chức vụ ở POST .../set-position bên dưới. (Chú
// thích cũ ghi "HR/admin (canManageProfiles)" KHÔNG khớp code thật — sửa lại ở đợt rà soát chuyên sâu
// cụm Nhân Sự 10/2026, CHỈ sửa chú thích, không đổi logic.)
router.get('/position-options', requireProfileEdit, async (req, res) => {
  try {
    const orgChartVersions = (await getAppDataValue('orgChartVersions')) || [];
    const applied = orgChart.getAppliedVersion(orgChartVersions);
    if (!applied) return res.json({ positions: [] });
    const levels = levelsOf(await getAllAppData()), self = selfRule(req.freshUser, levels);
    // buildNodeDisplayNameWithDept() (không phải buildNodeDisplayName() — xem chú thích đầy đủ ở
    // lib/orgChart.js, CÙNG lý do áp dụng cho GET /kpi-flow): ô tìm-kiếm-gõ-chọn "Chức Vụ" ở Hồ Sơ Nhân
    // Sự là 1 danh sách PHẲNG toàn công ty, nhiều siêu thị/phòng ban có thể CÙNG 1 chức danh (VD "Giám
    // đốc Siêu thị") — cần tên phòng ban để phân biệt khi CHỌN đúng vị trí; jobTitle THẬT lưu vào Hồ Sơ
    // Nhân Sự sau khi chọn vẫn luôn sạch (applyPositionAssignment() ghi node.jobTitle, không phải label
    // này), nên không ảnh hưởng gì tới Chức Danh hiển thị trong hồ sơ.
    const positions = (applied.nodes || [])
      .filter(n => n.nodeType === 'POSITION')
      .map(n => { const grade = levels.ofKey(n.positionKey); return { positionKey: n.positionKey, label: orgChart.buildNodeDisplayNameWithDept(applied, n), grade, level: compare(levels, grade, self.mine) }; })
      .sort((a, b) => a.label.localeCompare(b.label, 'vi'));
    res.json({ positions, self });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/position-options'); }
});

// POST /api/hr-profile/by-code/:employeeCode/set-position — HR/admin gán/đổi chức vụ, LUÔN chọn từ 1
// node POSITION có thật trong bản Cơ Cấu Tổ Chức đang áp dụng (xem applyPositionAssignment()).
//
// ĐẢO NGƯỢC THIẾT KẾ CŨ (11/2026, báo cáo người dùng trực tiếp — xem chú thích đầy đủ ở đầu
// lib/hrProfilePositionAssign.js): TRƯỚC ĐÂY route này đồng bộ GHI ĐÈ dept/jobTitle/posType + tự tính
// lại perms (permGroup.jobTitles khớp) xuống tài khoản VPDT liên kết NGAY sau khi ghi hồ sơ. Người dùng
// báo cáo việc này âm thầm đổi chức danh/quyền của tài khoản đang được tự cấu hình riêng ở Phân Quyền
// (case "anh.dp" tự đổi thành "Trưởng Phòng Công Nghệ Thông Tin" chỉ vì HR gán chức vụ trong Hồ Sơ Nhân
// Sự) — yêu cầu RÕ RÀNG chặn TOÀN BỘ. Nay route này CHỈ còn ghi vào employeeProfiles (hồ sơ/lịch sử chức
// vụ) — KHÔNG đụng gì đến "users" (Phân Quyền) nữa. LƯU Ý VẬN HÀNH: vì posType không còn tự đồng bộ,
// module Công & Phép (lib/attendance.js, dựa vào posType tài khoản để chọn mô hình chấm công
// OFFICE_HOURS/SHIFT_BASED) và phê duyệt "Theo vị trí" sẽ KHÔNG còn tự bám theo Hồ Sơ Nhân Sự nữa — cần
// admin tự cập nhật tay ở Phân Quyền nếu muốn các module đó phản ánh đúng chức vụ mới.
router.post('/by-code/:employeeCode/set-position', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ HR/Admin mới gán chức vụ' });
    const positionKey = String(req.body?.positionKey || '').trim();
    if (!positionKey) return res.status(400).json({ error: 'Vui lòng chọn chức vụ từ Cơ Cấu Tổ Chức' });
    const effectiveDate = req.body?.effectiveDate ? String(req.body.effectiveDate).trim() : null;
    // assignPositionToProfile() (lib/hrProfilePositionAssign.js) — TÁCH DÙNG CHUNG với route nhập Excel
    // Gán Chức Vụ hàng loạt mới (POST /position-assign-apply bên dưới), hành vi giữ NGUYÊN 100%.
    const updated = await assignPositionToProfile(req.params.employeeCode, positionKey, req.freshUser, {
      effectiveDate, note: req.body?.note, fileUrl: req.body?.fileUrl, fileName: req.body?.fileName
    });
    logHrProfileAction(req, 'SET_POSITION', req.params.employeeCode, `Gán chức vụ cho hồ sơ [${req.params.employeeCode}]: ${updated.positionLabel || positionKey}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/set-position`); }
});

// GET /api/hr-profile/position-assign-template — mẫu Excel để Gán Chức Vụ hàng loạt.
router.get('/position-assign-template', requireProfileEdit, async (req, res) => {
  try {
    const wb = hrProfilePositionAssignImport.buildAssignTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Gan_Chuc_Vu.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/hr-profile/position-assign-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// POST /api/hr-profile/position-assign-parse-import — đọc file đã điền, trả về xem trước (KHÔNG lưu gì).
router.post('/position-assign-parse-import', uploadRateLimiter, requireProfileEdit, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/hr-profile/position-assign-parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);
    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) return res.status(400).json({ error: check.reason });
      const appData = await getAllAppData();
      const items = await hrProfilePositionAssignImport.parseAssignImportBuffer(buffer, appData, req.freshUser.username);
      res.json({ items, fileName: req.file.originalname });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/hr-profile/position-assign-parse-import');
    } finally {
      fs.unlink(req.file.path, () => {});
    }
  });
});

// POST /api/hr-profile/position-assign-apply — áp dụng hàng loạt Gán Chức Vụ đã HR xem trước. Mỗi dòng
// đi qua ĐÚNG assignPositionToProfile() (lib/hrProfilePositionAssign.js, DÙNG CHUNG với route gán tay
// đơn lẻ ở trên) — không viết lại business rule nào, Zero-Trust (không tin cờ positionKey đã khớp ở
// bước xem trước, applyPositionAssignment() tự validate lại positionKey có thật trong bản Cơ Cấu Tổ
// Chức đang áp dụng từ đầu). 1 dòng lỗi KHÔNG chặn các dòng còn lại — trả về updated[]/skipped[]. Chạy
// TUẦN TỰ (không Promise.all) — mỗi dòng tự khoá employeeProfiles rồi users, tránh N luồng tranh chấp
// khoá cùng lúc.
router.post('/position-assign-apply', requireProfileEdit, async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'Thiếu danh sách dòng cần gán' });
    if (items.length > hrProfilePositionAssignImport.MAX_ROWS_PER_IMPORT) {
      return res.status(400).json({ error: `Vượt quá ${hrProfilePositionAssignImport.MAX_ROWS_PER_IMPORT} dòng/lần — vui lòng chia nhỏ.` });
    }
    const updated = [];
    const skipped = [];
    for (const row of items) {
      const employeeCode = String(row?.employeeCode || '').trim();
      const positionKey = String(row?.positionKey || '').trim();
      if (!employeeCode) { skipped.push({ employeeCode: '(thiếu Mã NV)', reason: 'Thiếu Mã Nhân Viên' }); continue; }
      if (!positionKey) { skipped.push({ employeeCode, reason: 'Thiếu vị trí (chưa khớp được ở bước xem trước)' }); continue; }
      try {
        const profile = await assignPositionToProfile(employeeCode, positionKey, req.freshUser, {});
        updated.push(profile);
      } catch (rowErr) {
        skipped.push({ employeeCode, reason: rowErr.message || 'Lỗi không xác định' });
      }
    }
    if (updated.length) {
      logHrProfileAction(req, 'BULK_IMPORT', '', `Nhập Excel Gán Chức Vụ hàng loạt: gán ${updated.length}, bỏ qua ${skipped.length} hồ sơ`);
    }
    res.json({ ok: true, updated, skipped });
  } catch (err) { sendCatchError(res, err, 'POST /api/hr-profile/position-assign-apply'); }
});

// GET /api/hr-profile/by-code/:employeeCode/history — "Lịch Sử Nhân Sự" gộp xuyên suốt hồ sơ: chức vụ
// (profile.positionHistory[]) + tạo mới/chỉnh sửa hồ sơ (profile.profileEditHistory[], 9/2026) + tái
// tuyển (profile.rehireHistory[]) + toàn bộ hợp đồng lao động của nhân viên này (mã hợp đồng ký MỚI/kích
// hoạt/thay thế/chấm dứt từ laborContracts[].history[] + các dòng "Bổ Sung Phụ Lục" từ amendments[]) —
// xem yêu cầu "muốn có lịch sử này xuyên suốt hồ sơ nhân sự" đã xác nhận với người dùng. Quyền: CẦN CẢ
// hrProfileManage LẪN hrContractManage — cố ý CHẶT hơn từng route riêng lẻ ở trên, vì dữ
// liệu hợp đồng gộp vào đây có LƯƠNG (trường vốn chỉ admin/hrContractManage được đọc, xem
// canViewLaborContract() ở lib/recordViewScope.js) — không nới lỏng biên giới đó chỉ vì gộp chung 1 màn.
router.get('/by-code/:employeeCode/history', async (req, res) => {
  try {
    const canFull = employeeProfile.canManageProfiles(req.freshUser) && canManageContracts(req.freshUser);
    if (!canFull) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động để xem Lịch Sử Nhân Sự đầy đủ' });
    const list = (await getAppDataValue('employeeProfiles')) || [];
    const profile = employeeProfile.findProfile(list, req.params.employeeCode);
    if (!profile) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    const events = [];
    for (const h of (profile.positionHistory || [])) {
      events.push({
        type: 'POSITION', time: h.createdAt, date: h.effectiveDate,
        title: h.oldPositionLabel ? `Đổi chức vụ: "${h.oldPositionLabel}" → "${h.newPositionLabel}"` : `Bổ nhiệm chức vụ: "${h.newPositionLabel}"`,
        detail: h.note || null, by: h.changedByName || h.changedBy,
        fileUrl: h.fileUrl || null, fileName: h.fileName || null
      });
    }
    for (const h of (profile.profileEditHistory || [])) {
      events.push({
        type: h.type === 'CREATE' ? 'PROFILE_CREATE' : 'PROFILE_EDIT', time: h.createdAt, date: vnDateOnly(h.createdAt),
        title: h.type === 'CREATE' ? 'Tạo mới hồ sơ nhân sự' : `Chỉnh sửa hồ sơ: ${(h.changedFields || []).join(', ')}`,
        detail: null, by: h.byName || h.by
      });
    }
    for (const r of (profile.rehireLog || [])) events.push({ type: 'REHIRE', time: r.at, date: r.startDate, title: rehire.textOf(r), detail: null, by: r.byName || r.by });
    const logged = new Set((profile.rehireLog || []).map(r => r.id));
    for (const h of (profile.rehireHistory || [])) {
      if (logged.has(h.rehireId)) continue; // đã có dòng đầy đủ ở trên
      events.push({
        type: 'REHIRE', time: h.rehiredAt, date: h.newStartDate,
        title: `Tái tuyển — bắt đầu làm việc lại từ ${h.newStartDate}`,
        detail: null, by: h.rehiredByName || h.rehiredBy
      });
    }
    const contracts = (await getAllForCollection('laborContracts')).filter(c => c.employeeCode === profile.employeeCode);
    for (const c of contracts) {
      for (const h of (c.history || [])) {
        events.push({ type: 'CONTRACT', time: h.time, date: vnDateOnly(h.time), title: `Hợp đồng ${c.code}: ${h.detail || h.action}`, detail: null, by: h.byName || h.by });
      }
      for (const a of (c.amendments || [])) {
        events.push({
          type: 'CONTRACT_AMENDMENT', time: a.createdAt, date: a.effectiveDate,
          title: `Hợp đồng ${c.code} — Phụ lục: ${a.amendmentType}${a.cancelled ? ` (đã huỷ: ${a.cancelled.reason})` : ''}`,
          detail: [a.oldValue ? `Cũ: ${a.oldValue}` : null, a.newValue ? `Mới: ${a.newValue}` : null, a.note].filter(Boolean).join(' — ') || null,
          by: a.createdByName || a.createdBy,
          fileUrl: a.fileUrl || null, fileName: a.fileName || null
        });
      }
    }
    // Sắp mới nhất lên đầu — SO SÁNH THEO THỜI GIAN THỰC (parseVNDateTime), KHÔNG localeCompare() chuỗi
    // "HH:mm:ss d/M/yyyy" (định dạng nowVN() — so sánh chuỗi trực tiếp cho kết quả SAI, VD "9:00:00 5/1"
    // > "8:00:00 15/1" theo thứ tự chuỗi dù 15/1 diễn ra SAU 5/1).
    events.sort((x, y) => vnTime(y.time) - vnTime(x.time));
    // currentContract (10/2026, mẫu Excel 90 trường — khối Hợp Đồng Lao Động CHỈ XEM trên màn Hồ Sơ,
    // theo xác nhận người dùng "Chỉ XEM, sửa thì bấm sang Hợp Đồng Lao Động") — đọc LIVE hợp đồng ACTIVE
    // hiện tại, CÙNG gate quyền với toàn bộ route này (không mở route riêng) vì cũng là dữ liệu lương.
    const activeContract = contracts.find(c => c.status === 'ACTIVE') || null;
    const currentContract = activeContract ? {
      code: activeContract.code, contractType: activeContract.contractType, status: activeContract.status,
      startDate: activeContract.startDate, endDate: activeContract.endDate, baseSalary: activeContract.baseSalary,
      responsibilityAllowance: activeContract.responsibilityAllowance, concurrentAllowance: activeContract.concurrentAllowance,
      hazardAllowance: activeContract.hazardAllowance, lunchAllowance: activeContract.lunchAllowance,
      transportAllowance: activeContract.transportAllowance, phoneAllowance: activeContract.phoneAllowance,
      otherAllowance: activeContract.otherAllowance
    } : null;
    // Ghi log TRUY CẬP (không chỉ ghi/sửa) — Lịch Sử Nhân Sự gộp cả lương/hợp đồng, mức nhạy cảm cao
    // nhất theo comment ở trên, người dùng yêu cầu có log để đối chiếu ai đã xem.
    logHrProfileAction(req, 'VIEW_HISTORY', req.params.employeeCode, `Xem Lịch Sử Nhân Sự đầy đủ [${req.params.employeeCode}]`);
    res.json({ events, currentContract });
  } catch (err) { sendCatchError(res, err, `GET /api/hr-profile/by-code/${req.params.employeeCode}/history`); }
});

// GET/PUT /api/hr-profile/manager-field-config — cấu hình field nhạy cảm nào (subset SENSITIVE_FIELDS)
// được MỞ THÊM cho quản lý trực tiếp xem (9/2026, theo yêu cầu người dùng — "để tôi linh động cấu hình
// các trường thông tin nhân viên và quản lý trực tiếp được phép xem"). CHỈ hrProfileManage/admin cấu
// hình được (requireProfileManage — đây là cấu hình BẢO MẬT áp dụng CHUNG cho toàn bộ quản lý trực tiếp
// trong hệ thống, không rơi vào phạm vi 3 quyền chi tiết Tạo/Xem toàn bộ/Sửa 1 hồ sơ cụ thể).
router.get('/manager-field-config', requireProfileManage, async (req, res) => {
  try {
    const saved = (await getAppDataValue('hrProfileManagerVisibleFields')) || [];
    res.json({
      visibleFields: employeeProfile.sanitizeManagerVisibleFields(saved),
      availableFields: employeeProfile.SENSITIVE_FIELDS.map(f => ({ field: f, label: employeeProfile.SENSITIVE_FIELD_LABELS[f] || f }))
    });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/manager-field-config'); }
});
router.put('/manager-field-config', requireProfileManage, async (req, res) => {
  try {
    const visibleFields = employeeProfile.sanitizeManagerVisibleFields(req.body?.visibleFields);
    await withLockedAppDataValue('hrProfileManagerVisibleFields', () => visibleFields);
    res.json({ ok: true, visibleFields });
  } catch (err) { sendCatchError(res, err, 'PUT /api/hr-profile/manager-field-config'); }
});

// GET/PUT /api/hr-profile/self-field-config — cấu hình field nào (SENSITIVE_FIELDS, nay đã mở rộng lên
// 15 trường) nhân viên được phép TỰ XEM trên hồ sơ CHÍNH MÌNH ("Hồ Sơ Của Tôi", 9/2026 theo yêu cầu
// người dùng — đối xứng manager-field-config ở trên nhưng áp dụng cho chính chủ thay vì quản lý trực
// tiếp). CHỈ hrProfileManage/admin cấu hình được (requireProfileManage — cùng lý do manager-field-config:
// cấu hình bảo mật áp dụng CHUNG cho toàn bộ nhân viên trong hệ thống). Fallback [] khi chưa cấu hình —
// CÙNG NGUYÊN TẮC manager-field-config (mặc định ẩn hết tới khi admin chủ động chọn), xem chú thích
// defaults.js::hrProfileSelfVisibleFields.
router.get('/self-field-config', requireProfileManage, async (req, res) => {
  try {
    const saved = (await getAppDataValue('hrProfileSelfVisibleFields')) || [];
    res.json({
      visibleFields: employeeProfile.sanitizeSelfVisibleFields(saved),
      availableFields: employeeProfile.SENSITIVE_FIELDS.map(f => ({ field: f, label: employeeProfile.SENSITIVE_FIELD_LABELS[f] || f }))
    });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/self-field-config'); }
});
router.put('/self-field-config', requireProfileManage, async (req, res) => {
  try {
    const visibleFields = employeeProfile.sanitizeSelfVisibleFields(req.body?.visibleFields);
    await withLockedAppDataValue('hrProfileSelfVisibleFields', () => visibleFields);
    res.json({ ok: true, visibleFields });
  } catch (err) { sendCatchError(res, err, 'PUT /api/hr-profile/self-field-config'); }
});

// GET /api/hr-profile/reports — Báo Cáo Nhân Sự (9/2026, theo yêu cầu người dùng) — employeeProfiles/
// laborContracts bị chặn hẳn khỏi GET /api/reports chung (dữ liệu cực nhạy cảm, xem CLAUDE.md +
// routes/data.js) nên KHÔNG đi qua khuôn báo cáo module thường (module-baocaoquantri.js) — route riêng
// tại đây, tính THUẦN ở employeeProfile.computeHrReportSummary() (test được không cần HTTP). Quyền: CẦN
// CẢ hrProfileManage LẪN hrContractManage — CÙNG mức chặt như GET .../history (vẫn lộ số
// liệu lương qua mục tăng lương). rate-limit riêng (cùng khuôn routes/reports.js) — phòng truy vấn quá
// nhiều dội liên tục.
const hrReportsRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đang truy vấn báo cáo quá nhiều, vui lòng thử lại sau ít phút.' },
  keyGenerator: (req) => req.freshUser?.username || ipKeyGenerator(req.ip)
});
// Dữ liệu chung của các báo cáo dưới đây. Hồ sơ chưa gán vị trí được điền đơn vị theo tài khoản.
async function loadHrReportData(withContracts = true) {
  const [profiles, contracts, hrProcesses, users, storeTypes, stores] = await Promise.all([getAppDataValue('employeeProfiles'), withContracts ? getAllForCollection('laborContracts') : [], getAllForCollection('hrProcesses'), getAppDataValue('users'), getAppDataValue('storeTypes'), getAppDataValue('stores')]);
  return { profiles: withDept(profiles, users, hrProcesses), contracts, hrProcesses, storeTypes: storeTypes || {}, stores: stores || [] };
}
router.get('/reports', hrReportsRateLimiter, async (req, res) => {
  try {
    // hrReportView (10/2026, đợt "checkbox phân quyền Báo Cáo theo module/tab/sub-tab"): quyền CHỈ XEM
    // route này, KHÔNG kèm hrProfileManage/hrContractManage — bypass CỘNG THÊM song song combo AND hiện
    // có, KHÔNG làm YẾU đi combo đó (dữ liệu Nhân Sự vốn nhạy cảm hơn hẳn — nguyên tắc "phải được cấp
    // riêng qua tick tường minh" áp dụng cho toàn bộ module Nhân Sự).
    const canFull = (employeeProfile.canManageProfiles(req.freshUser) && canManageContracts(req.freshUser)) || !!req.freshUser?.perms?.hrReportView;
    if (!canFull) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const from = req.query?.from ? String(req.query.from).trim() : '';
    const to = req.query?.to ? String(req.query.to).trim() : '';
    const contractStatus = req.query?.contractStatus ? String(req.query.contractStatus).trim() : '';
    const { profiles, contracts, hrProcesses } = await loadHrReportData();
    const summary = employeeProfile.computeHrReportSummary(profiles, contracts, { from, to, contractStatus }, hrProcesses);
    logHrProfileAction(req, 'VIEW_REPORT', '', 'Xem Báo Cáo Nhân Sự');
    res.json(summary);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports'); }
});

// canViewHrReports() — RÚT GỌN dùng chung cho 6 route báo cáo mới dưới đây (dashboard/tuần/tháng/lương/
// điều động/phụ thuộc), CÙNG combo quyền y hệt GET /reports ở trên (hrProfileManage+hrContractManage
// HOẶC hrReportView) — không tạo lớp quyền mới, không nới lỏng hơn route /reports gốc.
function canViewHrReports(user) {
  return (employeeProfile.canManageProfiles(user) && canManageContracts(user)) || !!user?.perms?.hrReportView;
}

// GET /api/hr-profile/reports/dashboard — tổng quan brief (11/2026, theo yêu cầu người dùng "1 phần
// dạng dashboard... lấy thông tin brief, còn chi tiết thì xuất Excel"). KHÔNG lặp lại Báo Cáo Định Biên
// (đã có riêng ở Cơ Cấu Tổ Chức) — chỉ số liệu thuộc phạm vi Nhân Sự.
router.get('/reports/dashboard', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const { profiles, contracts, hrProcesses, storeTypes, stores } = await loadHrReportData();
    res.json(employeeProfile.computeHrDashboardSummary(profiles, contracts, hrProcesses, storeTypes, stores));
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/dashboard'); }
});

// GET /api/hr-profile/reports/monthly?month=YYYY-MM — đối chiếu mẫu Excel "Bao_cao_thang" (11/2026).
router.get('/reports/monthly', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const month = req.query?.month ? String(req.query.month).trim() : '';
    const { profiles, contracts, hrProcesses, storeTypes, stores } = await loadHrReportData();
    const result = employeeProfile.computeMonthlyHrReport(profiles, contracts, { month, storeTypes, stores, hrProcesses });
    logHrProfileAction(req, 'VIEW_REPORT', '', `Xem Báo Cáo Nhân Sự theo tháng (${month || 'tất cả'})`);
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/monthly'); }
});

// GET /api/hr-profile/reports/weekly?weekStart=&weekEnd=&yearStart= — đối chiếu mẫu Excel
// "Bao_cao_tuan" (11/2026). yearStart tuỳ chọn (mặc định 01/01 cùng năm weekStart, xem
// computeWeeklyHeadcountFlow()).
router.get('/reports/weekly', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const weekStart = req.query?.weekStart ? String(req.query.weekStart).trim() : '';
    const weekEnd = req.query?.weekEnd ? String(req.query.weekEnd).trim() : '';
    if (!weekStart || !weekEnd) return res.status(400).json({ error: 'Thiếu weekStart/weekEnd' });
    const yearStart = req.query?.yearStart ? String(req.query.yearStart).trim() : '';
    const { profiles, contracts, hrProcesses, storeTypes, stores } = await loadHrReportData();
    const result = employeeProfile.computeWeeklyHeadcountFlow(profiles, contracts, { weekStart, weekEnd, yearStart, storeTypes, stores, hrProcesses });
    logHrProfileAction(req, 'VIEW_REPORT', '', `Xem Báo Cáo Nhân Sự theo tuần (${weekStart} - ${weekEnd})`);
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/weekly'); }
});

// GET /api/hr-profile/reports/salary-history?from=&to= — đối chiếu mẫu Excel "DATA_DIEUCHINH_LUONG"
// (11/2026). Xem chú thích giới hạn dữ liệu ở computeSalaryAdjustmentHistory().
router.get('/reports/salary-history', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const from = req.query?.from ? String(req.query.from).trim() : '';
    const to = req.query?.to ? String(req.query.to).trim() : '';
    const { profiles, contracts } = await loadHrReportData();
    const result = employeeProfile.computeSalaryAdjustmentHistory(profiles, contracts, { from, to });
    logHrProfileAction(req, 'VIEW_REPORT', '', `Xem Lịch Sử Điều Chỉnh Lương (${from || '...'} - ${to || '...'})`);
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/salary-history'); }
});

// GET /api/hr-profile/reports/transfers?from=&to=&type= — đối chiếu mẫu Excel
// "DATA_DIEUCHUYEN&THU THACH" (11/2026).
router.get('/reports/transfers', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const from = req.query?.from ? String(req.query.from).trim() : '';
    const to = req.query?.to ? String(req.query.to).trim() : '';
    const type = req.query?.type ? String(req.query.type).trim() : '';
    const { profiles } = await loadHrReportData(false);
    const result = employeeProfile.computeTransfersReport(profiles, { from, to, type });
    logHrProfileAction(req, 'VIEW_REPORT', '', `Xem Báo Cáo Bổ Nhiệm/Điều Động (${from || '...'} - ${to || '...'})`);
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/transfers'); }
});

// GET /api/hr-profile/reports/dependents — đối chiếu mẫu Excel "DATA NGUOI PHU THUOC" (11/2026).
router.get('/reports/dependents', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const { profiles } = await loadHrReportData(false);
    const result = employeeProfile.computeDependentsReport(profiles);
    logHrProfileAction(req, 'VIEW_REPORT', '', 'Xem Báo Cáo Người Phụ Thuộc');
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/dependents'); }
});

// GET /api/hr-profile/reports/secondary-positions (11/2026, theo yêu cầu người dùng — "kiêm nhiệm chỉ
// có báo cáo kiêm nhiệm thôi, không tính vào headcount") — cùng khuôn /reports/dependents ở trên (snapshot
// hiện tại, không có khoảng ngày để lọc).
router.get('/reports/secondary-positions', hrReportsRateLimiter, async (req, res) => {
  try {
    if (!canViewHrReports(req.freshUser)) return res.status(403).json({ error: 'Cần đồng thời quyền Quản Lý Hồ Sơ Nhân Sự và Quản Lý Hợp Đồng Lao Động (hoặc quyền Xem Báo Cáo Nhân Sự) để xem Báo Cáo Nhân Sự' });
    const { profiles } = await loadHrReportData(false);
    const result = employeeProfile.computeSecondaryPositionsReport(profiles);
    logHrProfileAction(req, 'VIEW_REPORT', '', 'Xem Báo Cáo Kiêm Nhiệm');
    res.json(result);
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/reports/secondary-positions'); }
});

// GET /api/hr-profile/by-code/:employeeCode — HR/admin (đủ) hoặc quản lý trực tiếp (giới hạn, xem
// getProfileForViewer()). Không cho tra cứu tự do — trả 404 luôn nếu không đủ quyền (không phân biệt
// "hồ sơ không tồn tại" với "không có quyền xem" để tránh dò quét employeeCode).
router.get('/by-code/:employeeCode', requireHrPin, async (req, res) => {
  try {
    const appData = await getAllAppData();
    const list = appData.employeeProfiles || [];
    const profile = employeeProfile.findProfile(list, req.params.employeeCode);
    if (!profile) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    // LỖI ĐÃ VÁ (11/2026, rà soát theo yêu cầu người dùng) — truyền thêm hrProfileSelfVisibleFields để
    // getProfileForViewer() lọc ĐÚNG field nhạy cảm khi chính chủ tự gọi thẳng route này (trước đây trả
    // nguyên hồ sơ không lọc gì, bỏ qua hẳn cấu hình "Trường Xem Của Tôi" — xem chú thích đầy đủ tại
    // getProfileForViewer()/lib/employeeProfile.js).
    let viewable = employeeProfile.getProfileForViewer(profile, req.freshUser, appData.users || [], appData.hrProfileManagerVisibleFields, appData.hrProfileSelfVisibleFields);
    if (!viewable) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    const isSelf = !!(profile.username && req.freshUser.username === profile.username);
    const viewMode = employeeProfile.hasAdminProfileAccess(req.freshUser, profile) ? 'FULL' : (isSelf ? 'SELF' : 'LIMITED');
    // LỖI ĐÃ VÁ (11/2026, cùng đợt mở rộng hrOnboardingProcessManage sửa hồ sơ Onboarding): route này
    // trước đây trả NGUYÊN `profile` (getProfileForViewer() không tự lọc gì cho nhánh FULL) cho BẤT KỲ ai
    // qua được hasAdminProfileAccess() — kể cả actor CHỈ có hrOnboardingManage/hrOnboardingProcessManage
    // (không có quyền Hồ Sơ Nhân Sự thật), lộ qua ĐỌC cả field mà PATCH /by-code đã chặn SỬA từ trước
    // (kỷ luật, bổ nhiệm, CCCD, BHXH, MST, ngân hàng, lịch sử sửa/tái tuyển — xem redactFieldsForOnboardingQueueActor()).
    // Dùng resolveOnboardingQueueBypassTier() (coi hrProfileFullView là "đã có quyền thật", ĐÚNG cho đường
    // ĐỌC — khác PATCH) để lọc lại đúng tầng BASE/PROCESS_MANAGER trước khi trả về.
    const onboardingReadBypassTier = employeeProfile.resolveOnboardingQueueBypassTier(req.freshUser, profile);
    if (onboardingReadBypassTier) {
      viewable = employeeProfile.redactFieldsForOnboardingQueueActor(viewable, onboardingReadBypassTier);
    }
    // wiredFields (10/2026, báo cáo rà soát mẫu Excel mới) — 8 cột đọc LIVE từ users/hrProcesses, xem
    // chú thích đầy đủ tại resolveWiredReadOnlyFields() (lib/employeeProfile.js). CHỈ-XEM, không qua
    // applyProfileEdit() — gộp thẳng vào response để client hiển thị cùng hồ sơ.
    // LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70) — filterWiredFieldsForViewer() áp lại ĐÚNG luật ẩn
    // managerVisibleFields cho 6/8 field nhạy cảm trong wiredFields (trước đây merge thẳng, luôn hiện
    // bất kể viewMode — xem chú thích đầy đủ tại lib/employeeProfile.js).
    const wiredFields = employeeProfile.filterWiredFieldsForViewer(
      employeeProfile.resolveWiredReadOnlyFields(profile, appData.users || [], appData.hrProcesses || [], appData.deptGroups),
      viewMode, appData.hrProfileManagerVisibleFields, appData.hrProfileSelfVisibleFields
    );
    const deptCode = employeeProfile.deptCodeOf(profile.dept || (viewMode === 'FULL' ? (appData.hrProcesses || []).find(p => p.id === profile.processId)?.employeeDept : ''), appData);
    const previousCodes = viewMode === 'FULL' && !onboardingReadBypassTier && profile.personKey ? rehire.historyOf(profile, await rehireContext(list)) : [];
    res.json({ previousCodes, profile: Object.assign({}, viewable, wiredFields, { deptCode }), viewMode, managerVisibleFields: employeeProfile.sanitizeManagerVisibleFields(appData.hrProfileManagerVisibleFields) });
  } catch (err) { sendCatchError(res, err, `GET /api/hr-profile/by-code/${req.params.employeeCode}`); }
});

// GET /api/hr-profile/by-username/:username — CÙNG mục đích/quyền như /by-code ở trên (getProfileForViewer()
// 3-tầng), chỉ khác điểm tra cứu: "quản lý trực tiếp" (hrProfileView, KHÔNG có hrProfileManage) không gọi
// được GET / (403, chỉ HR/admin) nên không có employeeCode trong tay — họ chỉ biết username của nhân viên
// (đã có sẵn từ DB.users, danh sách người mình quản lý). Tra theo username qua route riêng này thay vì bắt
// họ tự dò employeeCode. Cùng quy tắc 404 mơ hồ (không phân biệt "không tồn tại" với "không có quyền").
router.get('/by-username/:username', requireHrPin, async (req, res) => {
  try {
    const appData = await getAllAppData();
    const list = appData.employeeProfiles || [];
    const profile = employeeProfile.findProfileByUsername(list, req.params.username);
    if (!profile) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    // LỖI ĐÃ VÁ (11/2026) — xem chú thích đầy đủ ở route /by-code phía trên.
    let viewable = employeeProfile.getProfileForViewer(profile, req.freshUser, appData.users || [], appData.hrProfileManagerVisibleFields, appData.hrProfileSelfVisibleFields);
    if (!viewable) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    const isSelf = !!(profile.username && req.freshUser.username === profile.username);
    const viewMode = employeeProfile.hasAdminProfileAccess(req.freshUser, profile) ? 'FULL' : (isSelf ? 'SELF' : 'LIMITED');
    // LỖI ĐÃ VÁ (11/2026) — xem chú thích đầy đủ ở route /by-code phía trên.
    const onboardingReadBypassTier = employeeProfile.resolveOnboardingQueueBypassTier(req.freshUser, profile);
    if (onboardingReadBypassTier) {
      viewable = employeeProfile.redactFieldsForOnboardingQueueActor(viewable, onboardingReadBypassTier);
    }
    // LỖI ĐÃ VÁ (đợt rà soát v25.1→v25.70) — xem chú thích đầy đủ ở route /by-code phía trên.
    const wiredFields = employeeProfile.filterWiredFieldsForViewer(
      employeeProfile.resolveWiredReadOnlyFields(profile, appData.users || [], appData.hrProcesses || [], appData.deptGroups),
      viewMode, appData.hrProfileManagerVisibleFields, appData.hrProfileSelfVisibleFields
    );
    const deptCode = employeeProfile.deptCodeOf(profile.dept || (viewMode === 'FULL' ? (appData.hrProcesses || []).find(p => p.id === profile.processId)?.employeeDept : ''), appData);
    const previousCodes = viewMode === 'FULL' && !onboardingReadBypassTier && profile.personKey ? rehire.historyOf(profile, await rehireContext(list)) : [];
    res.json({ previousCodes, profile: Object.assign({}, viewable, wiredFields, { deptCode }), viewMode, managerVisibleFields: employeeProfile.sanitizeManagerVisibleFields(appData.hrProfileManagerVisibleFields) });
  } catch (err) { sendCatchError(res, err, `GET /api/hr-profile/by-username/${req.params.username}`); }
});

// PATCH /api/hr-profile/by-code/:employeeCode — HR/admin sửa TOÀN BỘ trường (kể cả HR_ONLY_EDITABLE_FIELDS).
router.patch('/by-code/:employeeCode', requireHrPin, async (req, res) => {
  try {
    // employmentTypes/workSchedules: đọc trước ĐỂ NGOÀI khối khoá (employeeProfiles là collection khác,
    // withLockedAppDataValue chỉ khoá đúng 1 collection truyền vào) — truyền vào applyProfileEdit() để
    // đối chiếu đúng danh mục THẬT admin đang cấu hình (màn Biểu Mẫu), không rơi về Set mặc định cứng.
    const catalogAppData = await getAllAppData();
    // orgChartAppliedVersion (11/2026, cho case 'secondaryPositions') — cùng cách set-position đọc bản
    // Cơ Cấu Tổ Chức đang áp dụng, đọc 1 LẦN ở đây (đỡ phải đọc lại bên trong khối khoá).
    const applied = orgChart.getAppliedVersion(catalogAppData.orgChartVersions || []);
    let overNote = '', updated, syncSecondaryPositions = null, syncAccountContact = null, isOnboardingQueueOnlyActor = false, onboardingQueueBypassTier = null, positionWarning = null, movedAccount = null;
    await withLockedAppDataValue('employeeProfiles', async (list) => {
      const profile = employeeProfile.findProfile(list, req.params.employeeCode);
      if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      // Ảnh 2 (9/2026, theo yêu cầu người dùng "dùng hrOnboardingManage cho tab mới"): người CHỈ có
      // hrOnboardingManage (không có bất kỳ quyền Hồ Sơ Nhân Sự nào) vẫn lưu được ĐÚNG hồ sơ đang ở hàng
      // đợi (PENDING) — đây chính là hành động "Xác Nhận" (mở hồ sơ, cập nhật tiếp thông tin ứng viên, lưu
      // lại). KHÔNG mở rộng thêm cho hồ sơ đã tốt nghiệp khỏi hàng đợi hay hồ sơ CANCELLED — người này vẫn
      // không sửa được hồ sơ ACTIVE/ON_LEAVE/INACTIVE thông thường nếu không có hrProfileManage/hrProfileEdit.
      // (11/2026, theo yêu cầu người dùng "tuyển dụng sửa được CCCD/BHXH/MST/tài khoản ngân hàng trước khi
      // active") — hrOnboardingProcessManage (quyền MỚI, "Toàn Quyền Thao Tác Quy Trình Onboarding") GIỜ
      // CŨNG đi qua đúng cánh cửa này, nhưng với allowed-list RỘNG hơn — xem
      // classifyOnboardingQueueBypassActor() (lib/employeeProfile.js) cho cách phân tầng BASE/
      // PROCESS_MANAGER. KHÔNG dùng resolveOnboardingQueueBypassTier() ở đây (biến thể đó coi
      // hrProfileFullView là "đã có quyền thật" — ĐÚNG cho đường ĐỌC, nhưng SAI cho đường SỬA này vì
      // hrProfileFullView KHÔNG cấp quyền sửa, chỉ canEditProfiles() mới đúng nghĩa "đã có quyền sửa thật").
      const hasFullEditAccess = employeeProfile.canEditProfiles(req.freshUser);
      onboardingQueueBypassTier = hasFullEditAccess ? null : employeeProfile.classifyOnboardingQueueBypassActor(req.freshUser, profile);
      if (!hasFullEditAccess && !onboardingQueueBypassTier) {
        throw new HttpError(403, 'Chỉ HR/Admin mới sửa được hồ sơ người khác');
      }
      isOnboardingQueueOnlyActor = !hasFullEditAccess;
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): đường sửa này đi vòng hoàn
      // toàn lớp chặn trùng CCCD/CMND vốn chỉ có ở lối TẠO (createManualProfile()) — xem
      // lib/employeeProfile.js::assertNationalIdNotDuplicated().
      // canViewFull=true: route này chỉ chạy tới đây khi đã qua gate canEditProfiles()/canEditViaOnboardingQueue
      // ở trên (không phải kẽ hở hrProfileCreate-only — xem chú thích đầy đủ tại assertNationalIdNotDuplicated()).
      if (req.body && 'nationalId' in req.body) {
        employeeProfile.assertNationalIdNotDuplicated(list, req.body.nationalId, profile.employeeCode, true);
      }
      // LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "hrOnboardingManage đọc/ghi hồ sơ INACTIVE qua đường
      // onboarding queue"): actor CHỈ có hrOnboardingManage (isOnboardingQueueOnlyActor=true, không có
      // bất kỳ quyền Hồ Sơ Nhân Sự thật nào) trước đây dùng CHUNG allowed-list đầy đủ như HR thật — ghi
      // đè được cả kỷ luật/bổ nhiệm/vị trí kiêm nhiệm/CCCD/BHXH/MST/ngân hàng của hồ sơ (kể cả hồ sơ TÁI
      // TUYỂN mang theo toàn bộ lịch sử cũ). Dùng allowed-list RIÊNG, hẹp hơn, cho actor này — xem
      // ONBOARDING_QUEUE_EDITABLE_FIELDS (lib/employeeProfile.js). (11/2026) Tầng PROCESS_MANAGER dùng
      // ONBOARDING_QUEUE_EDITABLE_FIELDS_PROCESS_MANAGER — rộng hơn (thêm CCCD/BHXH/MST/ngân hàng), vẫn
      // chặn kỷ luật/bổ nhiệm/vị trí kiêm nhiệm/lịch sử sửa/tái tuyển.
      const allowed = !isOnboardingQueueOnlyActor
        ? [...employeeProfile.SELF_EDITABLE_FIELDS, ...employeeProfile.HR_ONLY_EDITABLE_FIELDS]
        : onboardingQueueBypassTier === 'PROCESS_MANAGER'
          ? employeeProfile.ONBOARDING_QUEUE_EDITABLE_FIELDS_PROCESS_MANAGER
          : employeeProfile.ONBOARDING_QUEUE_EDITABLE_FIELDS;
      let droppedElsewhere = null; // hồ sơ của mình: kiêm nhiệm người khác đã gỡ ở màn Phân Quyền mà hồ sơ còn ghi, lưu lại hồ sơ không được đưa trở lại tài khoản
      // Tự thêm kiêm nhiệm cho chính mình cần quyền riêng; giữ hoặc gỡ dòng đang có thì không cần (lib/positionLevel.js).
      if (profile.username && profile.username === req.freshUser.username && allowed.includes('secondaryPositions') && Array.isArray(req.body?.secondaryPositions)) {
        const held = new Set((profile.secondaryPositions || []).map(p => p.positionKey)), levels = levelsOf({ ...catalogAppData, employeeProfiles: list }), pair = (p) => `${p.jobTitle}|${p.dept || ''}`, onAccount = new Set((req.freshUser.secondaryPositions || []).filter(Boolean).map(pair));
        droppedElsewhere = new Set((profile.secondaryPositions || []).filter(p => !onAccount.has(pair(p))).map(p => p.positionKey));
        overNote = assertSelfAssign(req.freshUser, req.body.secondaryPositions.filter(p => p?.positionKey && !held.has(String(p.positionKey).trim())).map(p => ({ label: (applied?.nodes || []).find(n => n.positionKey === p.positionKey)?.jobTitle || p.positionKey, grade: levels.ofKey(String(p.positionKey).trim()) })), levels);
      }
      employeeProfile.applyProfileEdit(profile, req.body, allowed, req.freshUser.username, req.freshUser.name, {
        employmentTypes: catalogAppData.employmentTypes, workSchedules: catalogAppData.workSchedules,
        // 4 catalog MỚI (10/2026, mẫu Excel 90 trường) — xem chú thích case 'legalEntity'/
        // 'specialLaborStatus'/'currentWorkStatusDetail'/'nationalIdIssuePlace' ở applyProfileEdit().
        legalEntities: catalogAppData.legalEntities, specialLaborStatuses: catalogAppData.specialLaborStatuses,
        currentWorkStatusDetails: catalogAppData.currentWorkStatusDetails, nationalIdIssuePlaces: catalogAppData.nationalIdIssuePlaces,
        // maritalStatuses (11/2026, đưa "Tình trạng hôn nhân" vào danh mục) — xem case 'maritalStatus'
        // ở applyProfileEdit().
        maritalStatuses: catalogAppData.maritalStatuses,
        orgChartAppliedVersion: applied
      });
      // secondaryPositions (11/2026) — đồng bộ sang user.secondaryPositions[] NẾU field này thực sự có
      // mặt trong payload (client gửi lên — tránh đồng bộ dư thừa mỗi lần Lưu Hồ Sơ dù không đụng tới
      // khối Kiêm Nhiệm) VÀ hồ sơ đã liên kết tài khoản VPDT — cùng khuôn đồng bộ dept/jobTitle ở
      // set-position bên dưới (2 lock TUẦN TỰ trên 2 collection khác nhau). "Vị Trí Kiêm Nhiệm" ở màn
      // Sửa Người Dùng từ nay là CHỈ ĐỌC cho tài khoản đã liên kết (xem GET /linked-usernames +
      // module-admin-userstaging.js::renderSecondaryPositionsWidget()).
      //
      // CHỈ GHI ĐÈ phần do CHÍNH HR quản lý (đánh dấu source:'HR_PROFILE'), GIỮ LẠI mọi dòng khác (gán
      // qua quyền riêng hrSecondaryPositionManage ở màn Phân Quyền, source:'ADMIN_QUICK_EDIT', hoặc dữ
      // liệu kiêm nhiệm CŨ gõ tay chưa từng gắn source) — xem chú thích đầy đủ tại POST
      // /secondary-positions. KHÔNG làm vậy thì MỌI lần HR lưu hồ sơ (dù chỉ sửa field khác, không đụng
      // khối Kiêm Nhiệm) sẽ ÂM THẦM xoá trắng những gì admin khác vừa gán ở màn Phân Quyền — bug thật đã
      // phát hiện khi người dùng hỏi lại "sửa ở đây có update ngược Hồ Sơ Nhân Sự không" (ngược lại,
      // CHIỀU NÀY vẫn giữ nguyên như cũ: HR sửa khối Kiêm Nhiệm ở Hồ Sơ Nhân Sự vẫn đồng bộ xuống NGAY).
      if (req.body && 'secondaryPositions' in req.body && profile.username) {
        syncSecondaryPositions = { username: profile.username, secondaryPositions: (profile.secondaryPositions || []).filter(sp => !droppedElsewhere?.has(sp.positionKey)).map(sp => ({ jobTitle: sp.jobTitle, dept: sp.dept || '', source: 'HR_PROFILE' })) };
      }
      // syncAccountContact (12/2026, phản hồi TRỰC TIẾP người dùng: "không đồng bộ từ VPDT mà tôi yêu cầu
      // đồng bộ 2 trường email và SĐT từ hồ sơ NS hoặc Onboarding sang [tài khoản VPDT]") — CHIỀU NGƯỢC
      // với syncSecondaryPositions ở trên nhưng CÙNG khuôn (chỉ đồng bộ khi field THỰC SỰ có mặt trong
      // payload — HR thật sự sửa field này ở đợt lưu này — và hồ sơ ĐÃ liên kết tài khoản). Trước đây màn
      // Hồ Sơ Nhân Sự hiển thị "Email công ty"/"Số điện thoại" ở đầu form bằng cách ĐỌC NGƯỢC từ
      // DB.users.email/phone (xem hrpfIdentitySnapshot(), module-hrprofile.js) — khiến 2 ô "Email liên hệ
      // công việc"/"Điện thoại liên hệ" (profile.workEmail/contactPhone, HR_ONLY_EDITABLE_FIELDS, đã sửa
      // được từ trước) trông như KHÔNG có tác dụng gì (sửa xong vẫn không thấy đổi ở đầu form) — người
      // dùng xác nhận muốn CHIỀU NGƯỢC LẠI: hồ sơ Nhân Sự (nơi HR thực sự sửa) là NGUỒN, tài khoản VPDT
      // chỉ là nơi NHẬN đồng bộ xuống — đầu form khi đó tự động đúng vì đọc LIVE từ DB.users đã được cập
      // nhật. CHỈ ghi đè khi giá trị MỚI khác rỗng (không xoá trắng email/SĐT đăng nhập hiện có chỉ vì HR
      // lỡ để trống 1 ô không liên quan trong cùng lượt lưu).
      const editBody = req.body || {};
      if (profile.username && ((('workEmail' in editBody) && profile.workEmail) || (('contactPhone' in editBody) && profile.contactPhone))) {
        syncAccountContact = {
          username: profile.username,
          email: (('workEmail' in editBody) && profile.workEmail) ? profile.workEmail : null,
          phone: (('contactPhone' in editBody) && profile.contactPhone) ? profile.contactPhone : null
        };
      }
      // "Xác Nhận" (Ảnh 2, 10/2026 — cập nhật theo yêu cầu người dùng): lưu thành công lúc đang PENDING =
      // coi như ứng viên ĐÃ NHẬN VIỆC — chuyển onboardingQueueStatus sang CONFIRMED (KHÔNG còn reset về
      // null như trước) để vẫn giữ lại ở tab "🕐 Hồ Sơ Onboarding" phục vụ báo cáo (cùng cách CANCELLED
      // được giữ lại khi "Hủy"), ĐỒNG THỜI ghi luôn profile.status = 'ACTIVE' ngay lúc này — không chờ
      // quy trình checklist Onboarding (hrProcesses) hoàn tất mới chuyển như applyProcessCompletion() vẫn
      // làm (hàm đó vẫn tự chạy sau, gán lại ACTIVE lần nữa — vô hại, idempotent). Hồ sơ vẫn graduate khỏi
      // hàng đợi PENDING/CANCELLED để hiện ở "Quản Lý Hồ Sơ" (xem GET / ở trên — CONFIRMED lọt qua filter).
      // (11/2026, theo yêu cầu người dùng — "khi sửa hiện lên có active hồ sơ không, nếu ấn không active
      // thì chỉ lưu hồ sơ, chờ đến khi active"): client GIỜ hỏi actor có muốn Kích Hoạt NGAY hay không mỗi
      // khi Lưu 1 hồ sơ đang PENDING (xem hrpfSaveProfile()/module-hrprofile.js) — gửi kèm
      // `activateOnboarding: false` nếu chọn "Chỉ Lưu". Mặc định (field vắng mặt, VD import/script/test cũ
      // CHƯA cập nhật) vẫn giữ NGUYÊN hành vi cũ = activate luôn, tương thích ngược hoàn toàn. Field này
      // KHÔNG nằm trong bất kỳ allowed-list nào ở trên nên applyProfileEdit() tự bỏ qua, không lưu nhầm
      // vào hồ sơ.
      if (profile.onboardingQueueStatus === 'PENDING' && await isDeadRehire(profile)) profile.onboardingQueueStatus = null;
      if (profile.onboardingQueueStatus === 'PENDING' && req.body?.activateOnboarding !== false) {
        profile.onboardingQueueStatus = 'CONFIRMED';
        movedAccount = await startRehire(profile, list, req.freshUser);
        profile.status = 'ACTIVE';
        positionWarning = await fillMissingPosition(profile, list, req.freshUser);
      }
      updated = profile;
      return list;
    });
    // Tài khoản đang chỉ có mã thì nhận họ tên vừa nhập, quy trình Offboarding đã lập cũng đổi theo (v33.98).
    if (req.body?.fullName && employeeProfile.canEditProfiles(req.freshUser)) await require('../lib/profileLink').fillNames(updated?.employeeCode || req.params.employeeCode).catch(err => console.error('⛔ Điền họ tên cho tài khoản:', err.message));
    if (syncSecondaryPositions) {
      await withLockedAppDataValue('users', (list) => (list || []).map(u =>
        u.username === syncSecondaryPositions.username
          ? { ...u, secondaryPositions: [...syncSecondaryPositions.secondaryPositions, ...(u.secondaryPositions || []).filter(sp => sp.source !== 'HR_PROFILE')] }
          : u
      ));
    }
    // syncAccountContact — xem chú thích đầy đủ tại nơi gán biến này ở trên.
    if (syncAccountContact) {
      await withLockedAppDataValue('users', (list) => (list || []).map(u =>
        u.username === syncAccountContact.username
          ? { ...u, ...(syncAccountContact.email ? { email: syncAccountContact.email } : {}), ...(syncAccountContact.phone ? { phone: syncAccountContact.phone } : {}) }
          : u
      ));
    }
    await rehire.syncContracts(req.params.employeeCode, movedAccount);
    logHrProfileAction(req, 'EDIT', req.params.employeeCode, `Sửa hồ sơ [${req.params.employeeCode}]${overNote ? `. ${overNote}` : ''}`);
    // LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — xem chú thích ở khối gán `allowed` phía trên): response trước
    // đây trả NGUYÊN object `profile` không lọc gì — actor chỉ có hrOnboardingManage đọc được cả field
    // chỉ HR thật mới được xem (kỷ luật, bổ nhiệm, CCCD, BHXH, MST, ngân hàng, lịch sử sửa/tái tuyển) dù
    // applyProfileEdit() ở trên đã không cho họ SỬA các field này — vẫn lộ qua READ. Lọc lại bằng
    // redactFieldsForOnboardingQueueActor() cho đúng actor này (HR thật vẫn nhận nguyên profile như cũ).
    const responseProfile = isOnboardingQueueOnlyActor
      ? employeeProfile.redactFieldsForOnboardingQueueActor(updated, onboardingQueueBypassTier)
      : updated;
    res.json({ ok: true, profile: responseProfile, positionWarning });
  } catch (err) { sendCatchError(res, err, `PATCH /api/hr-profile/by-code/${req.params.employeeCode}`); }
});

// POST /api/hr-profile/by-code/:employeeCode/activate-onboarding — (11/2026, theo yêu cầu người dùng)
// HR thật tự Kích Hoạt 1 hồ sơ đang PENDING (đã được tuyển dụng Lưu-nhưng-chưa-Kích-Hoạt, xem
// `activateOnboarding: false` ở PATCH .../by-code/:code phía trên) NGAY TẠI danh sách "Quản Lý Hồ Sơ"
// chính — không bắt buộc phải mở đúng tab "🕐 Hồ Sơ Onboarding". CỐ Ý KHÔNG tái dùng PATCH .../status
// (route đó `assertValidManualStatusTransition()` chặn CỨNG currentStatus === 'DRAFT', đúng mục đích gốc
// là ngăn HR lỡ tay set DRAFT/ACTIVE qua lại ngoài quy trình Onboarding/Offboarding — DRAFT→ACTIVE qua
// Onboarding luôn phải đi qua đúng 1 trong 2 cửa: PATCH .../by-code (Lưu+Kích Hoạt) hoặc route MỚI này).
// Gác ĐÚNG canEditProfiles() (HR thật — hrProfileManage/hrProfileEdit) — KHÔNG mở cho
// hrOnboardingProcessManage/hrOnboardingManage, vì mục đích tính năng là "nhân sự TỰ kích hoạt" (đối
// trọng với "tuyển dụng lưu-nhưng-chưa-active"), không phải thêm 1 đường kích hoạt nữa cho tuyển dụng.
router.post('/by-code/:employeeCode/activate-onboarding', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) {
      return res.status(403).json({ error: 'Chỉ HR/Admin mới kích hoạt được hồ sơ' });
    }
    let updated, positionWarning = null, movedAccount = null;
    await withLockedAppDataValue('employeeProfiles', async (list) => {
      const profile = employeeProfile.findProfile(list, req.params.employeeCode);
      if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      if (profile.onboardingQueueStatus !== 'PENDING' || await isDeadRehire(profile)) {
        throw new HttpError(400, 'Hồ sơ không ở trạng thái chờ kích hoạt (chỉ áp dụng cho hồ sơ Onboarding đang PENDING)');
      }
      profile.onboardingQueueStatus = 'CONFIRMED';
      movedAccount = await startRehire(profile, list, req.freshUser);
      profile.status = 'ACTIVE';
      positionWarning = await fillMissingPosition(profile, list, req.freshUser);
      profile.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      profile.updatedBy = req.freshUser.username;
      updated = profile;
      return list;
    });
    await rehire.syncContracts(req.params.employeeCode, movedAccount);
    logHrProfileAction(req, 'ACTIVATE_ONBOARDING', req.params.employeeCode, `Kích hoạt hồ sơ Onboarding [${req.params.employeeCode}] từ danh sách Quản Lý Hồ Sơ`);
    res.json({ ok: true, profile: updated, positionWarning });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/activate-onboarding`); }
});

// PATCH /api/hr-profile/by-code/:employeeCode/status — HR/admin đổi tay ACTIVE<->ON_LEAVE.
router.patch('/by-code/:employeeCode/status', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ HR/Admin mới đổi trạng thái hồ sơ' });
    let updated;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const profile = employeeProfile.findProfile(list, req.params.employeeCode);
      if (!profile) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      employeeProfile.assertValidManualStatusTransition(profile.status, req.body?.status);
      profile.status = req.body.status;
      // HR tự bấm tay LUÔN thắng cờ tự động (xem AUTO_ON_LEAVE_WORK_STATUS_DETAILS ở lib/employeeProfile.js)
      // — xoá cờ dù đổi sang chiều nào, để job autoRevertExpiredWorkStatusLeaves() không tự ý đổi lại
      // ACTIVE sau này (HR đã chủ động quyết định trạng thái này, không phải hệ thống tự đặt nữa).
      profile.workStatusAutoSetLeave = false;
      profile.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      profile.updatedBy = req.freshUser.username;
      updated = profile;
      return list;
    });
    logHrProfileAction(req, 'STATUS_CHANGE', req.params.employeeCode, `Đổi trạng thái hồ sơ [${req.params.employeeCode}] -> ${updated.status}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `PATCH /api/hr-profile/by-code/${req.params.employeeCode}/status`); }
});

// POST /api/hr-profile/by-code/:employeeCode/link-account — HR/admin liên kết hồ sơ (đang khoá theo
// employeeCode) với 1 tài khoản VPDT thật đã tồn tại (thường gọi ngay sau khi IT hoàn thành task "Tạo
// email công ty & tài khoản VPDT" ở quy trình Onboarding — xem đầu file lib/employeeProfile.js).
router.post('/by-code/:employeeCode/link-account', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ HR/Admin mới liên kết tài khoản VPDT' });
    const username = String(req.body?.username || '').trim();
    if (!username) return res.status(400).json({ error: 'Vui lòng chọn tài khoản VPDT cần liên kết' });
    const appData = await getAllAppData();
    const account = (appData.users || []).find(u => u.username === username && u.active !== false);
    if (!account) return res.status(400).json({ error: 'Không tìm thấy tài khoản VPDT này (hoặc đã bị khoá)' });
    let updated, overNote = '';
    await withLockedAppDataValue('employeeProfiles', (list) => {
      updated = employeeProfile.linkAccount(list, req.params.employeeCode, username, req.freshUser.username, appData.users);
      employeeProfile.assertOwnLinkKeepsPosition(updated, account, req.freshUser.username);
      if (username === req.freshUser.username) { const levels = levelsOf({ ...appData, employeeProfiles: list }), held = new Set((account.secondaryPositions || []).filter(Boolean).map(p => `${p.jobTitle}|${p.dept || ''}`)); overNote = assertSelfAssign(req.freshUser, (updated.secondaryPositions || []).filter(p => !held.has(`${p.jobTitle}|${p.dept || ''}`)).map(p => ({ label: p.jobTitle, grade: levels.ofKey(p.positionKey) })), levels); } // hồ sơ mang sẵn kiêm nhiệm
      return list;
    });
    // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): nếu hồ sơ đã được gán Chức Vụ TRƯỚC KHI liên kết tài
    // khoản (VD tạo hồ sơ tay, gán chức vụ ngay, chưa có tài khoản VPDT nên tick liên kết sau) — trước
    // đây linkAccount() chỉ set profile.username, không hề đẩy dept/jobTitle/posType đã có xuống tài
    // khoản vừa liên kết, khác hẳn set-position() ở trên (chỉ sync khi profile.username ĐÃ CÓ SẴN từ
    // trước, bỏ sót đúng chiều ngược lại này) — tài khoản giữ nguyên dept/jobTitle cũ (thường trống/sai)
    // cho tới khi HR vô tình gán lại chức vụ 1 lần nữa mới kích hoạt sync. Nay đồng bộ luôn ngay khi liên
    // kết nếu hồ sơ đã có positionKey.
    // secondaryPositions (11/2026) — CÙNG LỖI/CÁCH VÁ như positionKey ở trên: hồ sơ có thể đã được gán
    // vị trí kiêm nhiệm TRƯỚC KHI liên kết tài khoản (HR nhập kiêm nhiệm ngay lúc hồ sơ còn ở dạng
    // Onboarding/chưa có tài khoản) — đồng bộ luôn ngay khi liên kết, không chờ HR sửa lại khối Kiêm
    // Nhiệm 1 lần nữa mới kích hoạt. CHỈ ghi đè phần source:'HR_PROFILE', giữ lại mọi dòng khác (gán qua
    // quyền riêng hrSecondaryPositionManage/dữ liệu cũ) — xem chú thích đầy đủ tại PATCH /by-code phía
    // trên + POST /secondary-positions.
    // email/phone (12/2026) — hồ sơ có thể đã được HR nhập Email liên hệ công việc/Điện thoại liên hệ
    // (workEmail/contactPhone) TRƯỚC KHI liên kết tài khoản (VD ngay lúc còn ở hàng đợi Onboarding) — đồng
    // bộ luôn ngay khi liên kết, cùng lý do/khuôn với positionKey/secondaryPositions ở trên. Xem chú thích
    // đầy đủ tại syncAccountContact ở PATCH /by-code phía trên.
    if (updated.positionKey || (updated.secondaryPositions || []).length || updated.workEmail || updated.contactPhone) {
      await withLockedAppDataValue('users', (list) => (list || []).map(u =>
        u.username === username ? {
          ...u,
          ...(updated.positionKey ? { jobTitle: updated.jobTitle, dept: updated.dept, ...(updated.posType ? { posType: updated.posType } : {}) } : {}),
          ...((updated.secondaryPositions || []).length ? {
            secondaryPositions: [
              ...updated.secondaryPositions.map(sp => ({ jobTitle: sp.jobTitle, dept: sp.dept || '', source: 'HR_PROFILE' })),
              ...(u.secondaryPositions || []).filter(sp => sp.source !== 'HR_PROFILE')
            ]
          } : {}),
          ...(updated.workEmail ? { email: updated.workEmail } : {}),
          ...(updated.contactPhone ? { phone: updated.contactPhone } : {})
        } : u
      ));
    }
    await syncLaborContractsEmployeeUsername(updated.employeeCode, username, `POST /api/hr-profile/by-code/${req.params.employeeCode}/link-account`);
    await adoptAccounts(pairsFor(username, updated.employeeCode), req.freshUser);
    logHrProfileAction(req, 'LINK_ACCOUNT', req.params.employeeCode, `Liên kết hồ sơ [${req.params.employeeCode}] với tài khoản "${username}"${overNote ? `. ${overNote}` : ''}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/link-account`); }
});

// POST /api/hr-profile/by-code/:employeeCode/relink-account — LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4,
// 9/2026): linkAccount() ở trên chặn hẳn khi hồ sơ ĐÃ có username — không có đường nào đổi lại khi 1
// nhân viên tái tuyển (reactivateForRehire()) với 1 tài khoản VPDT MỚI (tài khoản cũ đã khoá/xoá khi
// nghỉ việc). Route RIÊNG này (không tái dùng link-account) cho phép ĐỔI tài khoản liên kết của hồ sơ
// ĐÃ có username sẵn — mirror đầy đủ luồng đồng bộ dept/jobTitle/posType xuống tài khoản mới như route
// link-account ở trên.
router.post('/by-code/:employeeCode/relink-account', async (req, res) => {
  try {
    if (!employeeProfile.canEditProfiles(req.freshUser)) return res.status(403).json({ error: 'Chỉ HR/Admin mới đổi tài khoản VPDT liên kết' });
    const username = String(req.body?.username || '').trim();
    if (!username) return res.status(400).json({ error: 'Vui lòng chọn tài khoản VPDT mới cần liên kết' });
    const appData = await getAllAppData();
    const account = (appData.users || []).find(u => u.username === username && u.active !== false);
    if (!account) return res.status(400).json({ error: 'Không tìm thấy tài khoản VPDT này (hoặc đã bị khoá)' });
    let updated, overNote = '';
    await withLockedAppDataValue('employeeProfiles', (list) => {
      updated = employeeProfile.relinkAccount(list, req.params.employeeCode, username, req.freshUser.username, req.freshUser.name);
      employeeProfile.assertOwnLinkKeepsPosition(updated, account, req.freshUser.username);
      if (username === req.freshUser.username) { const levels = levelsOf({ ...appData, employeeProfiles: list }), held = new Set((account.secondaryPositions || []).filter(Boolean).map(p => `${p.jobTitle}|${p.dept || ''}`)); overNote = assertSelfAssign(req.freshUser, (updated.secondaryPositions || []).filter(p => !held.has(`${p.jobTitle}|${p.dept || ''}`)).map(p => ({ label: p.jobTitle, grade: levels.ofKey(p.positionKey) })), levels); } // hồ sơ mang sẵn kiêm nhiệm
      return list;
    });
    // secondaryPositions (11/2026) — xem chú thích đầy đủ ở route link-account phía trên (chỉ ghi đè
    // phần source:'HR_PROFILE', giữ lại mọi dòng khác). email/phone (12/2026) — mirror ĐÚNG khuôn
    // link-account phía trên (xem chú thích đầy đủ tại syncAccountContact ở PATCH /by-code).
    if (updated.positionKey || (updated.secondaryPositions || []).length || updated.workEmail || updated.contactPhone) {
      await withLockedAppDataValue('users', (list) => (list || []).map(u =>
        u.username === username ? {
          ...u,
          ...(updated.positionKey ? { jobTitle: updated.jobTitle, dept: updated.dept, ...(updated.posType ? { posType: updated.posType } : {}) } : {}),
          ...((updated.secondaryPositions || []).length ? {
            secondaryPositions: [
              ...updated.secondaryPositions.map(sp => ({ jobTitle: sp.jobTitle, dept: sp.dept || '', source: 'HR_PROFILE' })),
              ...(u.secondaryPositions || []).filter(sp => sp.source !== 'HR_PROFILE')
            ]
          } : {}),
          ...(updated.workEmail ? { email: updated.workEmail } : {}),
          ...(updated.contactPhone ? { phone: updated.contactPhone } : {})
        } : u
      ));
    }
    await syncLaborContractsEmployeeUsername(updated.employeeCode, username, `POST /api/hr-profile/by-code/${req.params.employeeCode}/relink-account`);
    await adoptAccounts(pairsFor(username, updated.employeeCode), req.freshUser);
    logHrProfileAction(req, 'RELINK_ACCOUNT', req.params.employeeCode, `Đổi tài khoản liên kết hồ sơ [${req.params.employeeCode}] sang "${username}"${overNote ? `. ${overNote}` : ''}`);
    res.json({ ok: true, profile: updated });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/relink-account`); }
});

// POST /api/hr-profile — HR/admin tạo tay 1 hồ sơ MỚI (nhân viên cũ đã đang làm việc, chưa từng qua
// Onboarding nên chưa có hồ sơ) — xem lib/employeeProfile.js::createManualProfile(). payload.positionKey
// (tuỳ chọn) — chức vụ BAN ĐẦU chọn ngay từ Cơ Cấu Tổ Chức lúc tạo, áp dụng NGAY trong cùng giao dịch
// (chính là lần đầu tiên của positionHistory[], không cần thao tác riêng "gán chức vụ" ngay sau đó).
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): route này trước đây chỉ gác
// requireProfileCreate (hrProfileCreate) nhưng khi có positionKey + username đã liên kết, tự đồng bộ GHI
// ĐÈ users.jobTitle/dept/posType của TÀI KHOẢN NGƯỜI KHÁC (:616-620 cũ) — đường tương đương POST
// .../set-position lại đòi đúng canEditProfiles(). Nay: đòi thêm canEditProfiles() trước khi cho phép
// applyPositionAssignment() ghi đè users.*, để tài khoản chỉ có hrProfileCreate (không có hrProfileEdit)
// vẫn tạo được hồ sơ mới nhưng KHÔNG tự gán chức vụ/ghi đè tài khoản người khác ngay lúc tạo — phải nhờ
// người có quyền Sửa gán chức vụ ở bước riêng ngay sau đó (POST .../set-position).
router.post('/', requireProfileCreate, async (req, res) => {
  try {
    const username = req.body?.username ? String(req.body.username).trim() : null;
    const positionKey = req.body?.positionKey ? String(req.body.positionKey).trim() : null;
    if (positionKey && !employeeProfile.canEditProfiles(req.freshUser)) {
      return res.status(403).json({ error: 'Bạn có quyền tạo hồ sơ nhưng không có quyền gán chức vụ (cần quyền "Sửa Hồ Sơ Nhân Sự") — vui lòng tạo hồ sơ trước không chọn chức vụ, rồi nhờ HR/Admin gán chức vụ ở bước riêng' });
    }
    const appData = await getAllAppData();
    assertActiveAccountIfGiven(username, appData.users || []);
    const applied = positionKey ? orgChart.getAppliedVersion((await getAppDataValue('orgChartVersions')) || []) : null;
    let created;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      created = employeeProfile.createManualProfile(list, req.body, req.freshUser.username, req.freshUser.name, {
        employmentTypes: appData.employmentTypes, workSchedules: appData.workSchedules,
        legalEntities: appData.legalEntities, specialLaborStatuses: appData.specialLaborStatuses,
        currentWorkStatusDetails: appData.currentWorkStatusDetails, nationalIdIssuePlaces: appData.nationalIdIssuePlaces,
        maritalStatuses: appData.maritalStatuses,
        users: appData.users,
        // canViewFull (LỖI ĐÃ VÁ, đợt re-audit lần 3) — actor chỉ có canCreateProfiles() (hrProfileCreate,
        // route này KHÔNG đòi quyền xem) không được nhận NGUYÊN VĂN employeeCode/trạng thái của người
        // khác qua lỗi 409 trùng CCCD — xem assertNationalIdNotDuplicated() ở lib/employeeProfile.js.
        canViewFull: employeeProfile.canFullViewProfiles(req.freshUser) || employeeProfile.canEditProfiles(req.freshUser)
      });
      // KHÔNG còn đồng bộ jobTitle/dept/posType xuống "users" ở đây nữa (11/2026, cùng quyết định "chặn
      // TOÀN BỘ" ở assignPositionToProfile(), lib/hrProfilePositionAssign.js — đọc chú thích đầy đủ ở
      // đầu file đó). applyPositionAssignment() chỉ còn ghi vào employeeProfiles.
      if (positionKey) {
        employeeProfile.assertNotOwnPosition(created, req.freshUser.username);
        employeeProfile.applyPositionAssignment(created, applied, positionKey, null, req.freshUser.username, req.freshUser.name, null);
      }
      return list;
    });
    if (created.username) await adoptAccounts(pairsFor(created.username, created.employeeCode), req.freshUser);
    logHrProfileAction(req, 'CREATE', created.employeeCode, `Tạo mới hồ sơ nhân sự [${created.employeeCode}]`);
    res.json({ ok: true, profile: created });
  } catch (err) { sendCatchError(res, err, 'POST /api/hr-profile'); }
});

// GET /api/hr-profile/search-inactive?nationalId=...&dateOfBirth=... — "Kiểm Tra Nhân Sự Cũ" (9/2026,
// theo yêu cầu người dùng): tìm hồ sơ ĐÃ NGHỈ VIỆC theo CCCD/Ngày sinh trước khi HR tạo hồ sơ/Onboarding
// mới, để phát hiện đúng trường hợp TÁI TUYỂN thay vì tạo trùng 1 người thành 2 hồ sơ khác nhau. Trả về
// field TỐI THIỂU đủ để HR nhận diện đúng người (không phải toàn bộ hồ sơ nhạy cảm) — cùng mức thông tin
// với GET /employee-directory ở trên.
router.get('/search-inactive', requireProfileCreateOrEdit, async (req, res) => {
  try {
    const nationalId = req.query?.nationalId ? String(req.query.nationalId).trim() : '';
    const dateOfBirth = req.query?.dateOfBirth ? String(req.query.dateOfBirth).trim() : '';
    if (!nationalId && !dateOfBirth) return res.json({ results: [] });
    const appData = await getAllAppData();
    const matches = employeeProfile.searchInactiveProfilesForRehire(appData.employeeProfiles || [], nationalId, dateOfBirth);
    // resolveProfileDisplayName() cần cả hrProcesses để suy tên khi hồ sơ CHƯA liên kết username — nhưng
    // hồ sơ INACTIVE (đường DUY NHẤT tới trạng thái này là Offboarding hoàn tất, luôn tra theo
    // employeeUsername — xem applyProcessCompletion()) LUÔN đã có username từ trước, nên chỉ cần tra
    // users là đủ, không cần đọc thêm hrProcesses (bảng SQL riêng, tránh 1 round-trip không cần thiết).
    const results = matches.slice(0, 20).map(p => ({
      employeeCode: p.employeeCode,
      fullName: employeeProfile.resolveProfileDisplayName(p, appData.users || [], []),
      dept: p.dept, jobTitle: p.jobTitle, positionLabel: p.positionLabel,
      dateOfBirth: p.dateOfBirth, updatedAt: p.updatedAt
    }));
    res.json({ results });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/search-inactive'); }
});

// GET /api/hr-profile/released-codes — "♻️ Mã Đã Giải Phóng (có thể dùng lại)" ở form Tạo Onboarding
// (12/2026, theo yêu cầu người dùng — "khi nhập OB bạn cho gợi ý các mã đã không nhận việc và có thể tái
// sử dụng nhé, như vậy sẽ tốt hơn cho người dùng"): gợi ý SẴN danh sách Mã Nhân Viên đã giải phóng hợp lệ
// (quy trình Onboarding CŨ bị Huỷ trước khi hoàn tất — xem createOnboardingProcessRecord()/
// lib/hrProcessOnboardingCreate.js cho điều kiện cho phép cấp lại), thay vì bắt HR phải tự nhớ/gõ tay
// chính xác mã cũ. CHỈ liệt kê mã THẬT SỰ còn trống (chưa có hồ sơ employeeProfiles nào — nếu đã có
// người khác dùng lại rồi thì KHÔNG còn free nữa, loại khỏi danh sách để tránh gợi ý nhầm 1 mã đã bị
// người khác lấy mất ngay sau khi HR mở form). Cùng quyền với "🔍 Kiểm Tra Nhân Sự Cũ"
// (requireProfileCreateOrEdit) — 2 tính năng cùng nằm trong form Tạo Onboarding.
//
// SỬA LẠI (12/2026, theo yêu cầu TRỰC TIẾP người dùng, BÁO CÁO THẬT PRODUCTION — "Mã Đã Giải Phóng" hiện
// TRỐNG dù rõ có nhiều quy trình ONBOARDING đã Huỷ từ lâu và mã hiện không còn ai giữ, VD BL3900/BL3898):
// ĐIỀU KIỆN CŨ đòi hỏi cờ `employeeCodeReleased===true` — cờ này chỉ được ghi bởi
// cleanupDraftProfileOnOnboardingClosed() (routes/records.js) KỂ TỪ KHI cờ đó được thêm vào code, nên
// mọi quy trình Huỷ TRƯỚC thời điểm deploy đó (dữ liệu lịch sử) vĩnh viễn thiếu cờ dù mã THẬT SỰ đã
// trống từ lâu. Tính TRỰC TIẾP/SỐNG thay vì dựa cờ tĩnh: `processType==='ONBOARDING' && status===
// 'CANCELLED'` (bằng chứng mã này từng tồn tại hợp lệ) + `!stillTaken` (đối chiếu SỐNG với
// employeeProfiles hiện tại — mã có thật sự đang trống hay không) — khớp ĐÚNG điều kiện cho phép thật ở
// createOnboardingProcessRecord() (xem sửa cùng đợt), không lệch pha "gợi ý được nhưng gõ tay vẫn bị
// chặn" hoặc ngược lại.
//
// SỬA TIẾP (cùng ngày, theo script chẩn đoán thật trên production — 11/11 mã bị chặn, TẤT CẢ đều do còn
// 1 hồ sơ employeeProfiles DRAFT, chưa liên kết tài khoản, `onboardingQueueStatus==='CANCELLED'`): đây là
// hồ sơ "mẩu ghi chú báo cáo" do Huỷ qua nút "✖ Hủy" ở tab "🕐 Hồ Sơ Onboarding" (route .../onboarding-
// queue/cancel) — route đó CỐ Ý giữ nguyên hồ sơ Nháp để báo cáo, không phải 1 nhân viên thật. KHÔNG nên
// coi là "đang giữ mã" — loại khỏi `stillTaken` qua CẢ 3 điều kiện an toàn (DRAFT + chưa liên kết tài
// khoản + đã đánh dấu Huỷ ở đúng hàng đợi) y hệt createOnboardingProcessRecord().
router.get('/released-codes', requireProfileCreateOrEdit, async (req, res) => {
  try {
    const [hrProcesses, employeeProfiles] = await Promise.all([
      getAllForCollection('hrProcesses'), getAppDataValue('employeeProfiles')
    ]);
    // Dùng chung employeeProfile.isCancelledQueuePlaceholder() thay vì khai báo trùng lặp (12/2026, cùng
    // đợt vá syncDraftProfileOnOnboardingEdited()/routes/records.js bị bỏ sót khái niệm này).
    const stillTaken = new Set((employeeProfiles || []).filter(p => !employeeProfile.isCancelledQueuePlaceholder(p)).map(p => p.employeeCode));
    const candidates = (hrProcesses || [])
      .filter(p => p.processType === 'ONBOARDING' && p.status === 'CANCELLED' && !stillTaken.has(p.employeeCode));
    // LỖI ĐÃ VÁ (phát hiện bởi agent review độc lập, 12/2026): 1 Mã Nhân Viên có thể được giải phóng NHIỀU
    // LẦN (quy trình #1 Huỷ -> giải phóng -> cấp lại cho ứng viên khác ở quy trình #2 -> ứng viên đó CŨNG
    // không nhận việc -> quy trình #2 lại bị Huỷ -> giải phóng LẦN NỮA) — trước đây liệt kê THẲNG mọi quy
    // trình khớp điều kiện mà KHÔNG dedupe theo employeeCode, hiện TRÙNG mã 2 lần trong gợi ý (kèm thông
    // tin ứng viên cũ KHÁC NHAU), gây nhiễu cho HR dù chọn mã nào cũng điền đúng employeeCode. Dedupe —
    // mỗi mã chỉ giữ ĐÚNG 1 dòng, ưu tiên quy trình gần đây nhất (id lớn nhất — hrProcesses.id tự tăng
    // dần theo thời gian tạo, xem createForCollection()/lib/recordStore.js).
    const latestByCode = new Map();
    for (const p of candidates) {
      const prev = latestByCode.get(p.employeeCode);
      if (!prev || p.id > prev.id) latestByCode.set(p.employeeCode, p);
    }
    const results = [...latestByCode.values()]
      .map(p => ({
        employeeCode: p.employeeCode, formerCandidateName: p.fullName || '',
        dept: p.employeeDept || '', jobTitle: p.employeeJobTitle || '', cancelReason: p.cancelReason || '',
        cancelledAt: (p.history || []).slice().reverse().find(h => h.action === 'CANCELLED')?.actionAt || null
      }))
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
    res.json({ results });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/released-codes'); }
});

// Tái tuyển (v33.86, lib/rehire.js): bắt buộc chọn công ty cũ hay công ty khác, và tính tiếp hay tính lại thâm niên.
router.get('/rehire-options', async (req, res) => {
  try {
    const hr = employeeProfile.canCreateProfiles(req.freshUser) || employeeProfile.canEditProfiles(req.freshUser), onb = req.freshUser.perms?.hrOnboardingManage || req.freshUser.perms?.hrOnboardingProcessManage;
    if (!hr && !onb) throw new HttpError(403, 'Bạn không có quyền tái tuyển nhân sự');
    const list = (await getAppDataValue('employeeProfiles')) || [], profile = employeeProfile.findProfile(list, String(req.query?.code || ''));
    const nid = employeeProfile.normalizeNationalIdForMatch(req.query?.nationalId), dob = String(req.query?.dateOfBirth || '').trim();
    // Phải biết đúng số giấy tờ hoặc ngày sinh, như "Kiểm Tra Nhân Sự Cũ": không dò được hồ sơ người đã nghỉ bằng cách thử mã.
    const known = profile && ((nid && employeeProfile.normalizeNationalIdForMatch(profile.nationalId) === nid) || (dob && profile.dateOfBirth === dob && (hr || !profile.nationalId))); // chỉ có quyền Onboarding: phải đúng số giấy tờ
    if (!known || profile.status !== 'INACTIVE' || rehire.isMoved(list, profile)) throw new HttpError(404, 'Không tìm thấy hồ sơ đã nghỉ việc khớp với CCCD/CMND hoặc Ngày sinh này');
    const users = (await getAppDataValue('users')) || [], ctx = await rehireContext(list), account = users.find(u => u.username && u.username === profile.username);
    res.json({ ...rehire.optionsOf(profile, ctx), fullName: employeeProfile.resolveProfileDisplayName(profile, users, ctx.processes), dept: profile.dept || '', jobTitle: profile.jobTitle || '', nationalId: profile.nationalId || '', dateOfBirth: profile.dateOfBirth || '', account: account ? { username: account.username, locked: account.active === false } : null, canSetCodes: employeeProfile.canEditProfiles(req.freshUser) });
  } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/rehire-options'); }
});
// Chữ đầu mã nhân viên của từng công ty.
async function companyCodesView() {
  const [entities, codes, list] = await Promise.all(['legalEntities', rehire.CODES_KEY, 'employeeProfiles'].map(k => getAppDataValue(k))), ctx = await rehireContext(list || []), used = rehire.usedCodes(ctx.list, ctx.processes), names = rehire.namesOf(ctx.users);
  return (entities || []).map(name => { const prefix = codes?.[name] || '', next = prefix ? rehire.nextCode(prefix, used, names) : { code: '', max: '' }; return { name, prefix, max: next.max, next: next.code, count: prefix ? (list || []).filter(p => rehire.prefixOf(p.employeeCode) === prefix).length : 0 }; });
}
router.get('/company-codes', requireProfileCreateOrEdit, async (req, res) => {
  try { res.json({ companies: await companyCodesView(), canEdit: employeeProfile.canEditProfiles(req.freshUser) }); } catch (err) { sendCatchError(res, err, 'GET /api/hr-profile/company-codes'); }
});
router.put('/company-codes', requireProfileEdit, async (req, res) => {
  try {
    const entities = (await getAppDataValue('legalEntities')) || [], next = rehire.cleanCodes(req.body?.codes, entities);
    await setAppDataValueIfMissing(rehire.CODES_KEY, {}); await withLockedAppDataValue(rehire.CODES_KEY, () => next);
    logHrProfileAction(req, 'COMPANY_CODES', rehire.CODES_KEY, `Khai chữ đầu mã nhân viên: ${entities.map(n => `${n} = ${next[n] || '(chưa khai)'}`).join('; ')}`);
    res.json({ ok: true, companies: await companyCodesView() });
  } catch (err) { sendCatchError(res, err, 'PUT /api/hr-profile/company-codes'); }
});
// Tái tuyển ngay tại Hồ Sơ Nhân Sự. Body: { newStartDate, company: 'OLD'|'OTHER', legalEntity, tenure: 'CONTINUE'|'RESET' }.
router.post('/by-code/:employeeCode/rehire', requireProfileCreateOrEdit, async (req, res) => {
  try {
    const { newStartDate, company, legalEntity, tenure } = req.body || {}, me = req.freshUser; let updated, record, moved = null;
    await require('../lib/employmentEnd').stampLeaverOf(employeeProfile.findProfile((await getAppDataValue('employeeProfiles')) || [], req.params.employeeCode), await getAllForCollection('hrProcesses'));
    await withLockedAppDataValue('employeeProfiles', async (list) => {
      const from = employeeProfile.findProfile(list, req.params.employeeCode); if (!from) throw new HttpError(404, 'Không tìm thấy hồ sơ nhân sự');
      if (rehire.isMoved(list, from)) throw new HttpError(409, `Người này đã chuyển sang mã ${from.movedTo}. Vui lòng tái tuyển từ hồ sơ đó`);
      const ctx = await rehireContext(list), plan = rehire.planRehire(from, { company, legalEntity, tenure }, String(newStartDate || '').trim(), ctx);
      let target = plan.target;
      if (target) { employeeProfile.reactivateForRehire(list, plan.code, plan.record.startDate, me.username, me.name); target.rehireHistory.at(-1).rehireId = plan.record.id; }
      else { target = employeeProfile.createDraftProfileForOnboarding(plan.code, me.username, me.name); rehire.carryOver(from, target); target.status = 'ACTIVE'; list.push(target); }
      target.pendingRehire = null; if (target !== from) rehire.link(from, target);
      record = rehire.apply(target, plan.record, me); moved = rehire.settle(list, target, me, ctx.users); updated = target;
      return list;
    });
    await rehire.syncContracts(updated.employeeCode, moved);
    logHrProfileAction(req, 'REHIRE', updated.employeeCode, rehire.textOf(record));
    // Tài khoản đã khoá lúc nghỉ không tự mở: việc mở và cấp quyền lại là của Quản Trị.
    const account = ((await getAppDataValue('users')) || []).find(u => u.username && u.username === updated.username);
    const notes = [!updated.username ? 'Hồ sơ chưa liên kết tài khoản.' : !account ? `Tài khoản [${updated.username}] không còn, cần cấp tài khoản mới rồi liên kết lại.` : account.active === false ? `Tài khoản [${updated.username}] đang khoá. Nhờ Quản Trị mở lại và kiểm tra quyền.` : '', updated.employeeCode !== record.fromCode ? 'Hồ sơ mã mới chưa có chức vụ và hợp đồng: vui lòng gán chức vụ và lập hợp đồng.' : ''];
    res.json({ ok: true, profile: updated, accountNote: notes.filter(Boolean).join(' ') || null });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/rehire`); }
});

// POST /by-code/:employeeCode/delete-orphan — "🗑️ Xoá Hồ Sơ Nháp Mồ Côi" (12/2026, theo yêu cầu người
// dùng, ngay sau đợt vá trùng Mã Nhân Viên Onboarding Hiếu/Phương): mỗi lần "✏️ Sửa Quy Trình" đổi Mã
// Nhân Viên của 1 quy trình Onboarding (routes/records.js::syncDraftProfileOnOnboardingEdited(), nhánh
// (a)), hồ sơ Nháp ở Mã CŨ cố ý KHÔNG bị xoá (chỉ gỡ processId/onboardingQueueStatus) — giữ lại để tra
// soát nếu cần. Qua nhiều lần đổi mã thử-sai (VD xử lý sự cố trùng mã), những hồ sơ "mồ côi" này tích tụ
// trong "Quản Lý Hồ Sơ" với tên "(chưa rõ)" + Phòng Ban trống, gây rối mắt mà không ai xoá được (trước
// đây KHÔNG CÓ route xoá employeeProfiles nào cả). Chỉ cho phép xoá hồ sơ THẬT SỰ vô hại — CẢ 3 điều
// kiện: còn DRAFT (chưa từng Xác Nhận/Kích Hoạt), KHÔNG còn gắn processId nào (không phải đang chờ 1 quy
// trình Onboarding nào xử lý), và CHƯA liên kết tài khoản VPDT nào — hồ sơ thật sự "không ai cần tới"
// nữa, xoá đi không mất dữ liệu có ý nghĩa gì. Khác Huỷ quy trình Onboarding (xoá hồ sơ TỰ ĐỘNG theo
// đúng quy trình đang đóng) — đây là dọn tay 1 hồ sơ đã mồ côi SẴN, không gắn với quy trình nào đang xử lý.
router.post('/by-code/:employeeCode/delete-orphan', requireProfileManage, async (req, res) => {
  try {
    let removed = false;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const arr = Array.isArray(list) ? list : [];
      const idx = arr.findIndex(p => p.employeeCode === req.params.employeeCode);
      if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const profile = arr[idx];
      if (profile.status !== 'DRAFT') {
        throw new HttpError(409, 'Chỉ xoá được hồ sơ còn ở trạng thái Nháp (chưa Xác Nhận/Kích Hoạt) — hồ sơ này đã qua giai đoạn Nháp, không thể xoá tại đây.');
      }
      if (profile.processId != null) {
        throw new HttpError(409, 'Hồ sơ này đang gắn với 1 quy trình Onboarding — không thể xoá (nếu quy trình đó không còn cần nữa, vào Huỷ quy trình trước).');
      }
      if (profile.username) {
        throw new HttpError(409, 'Hồ sơ này đã liên kết tài khoản VPDT — không thể xoá tại đây.');
      }
      removed = true;
      return [...arr.slice(0, idx), ...arr.slice(idx + 1)];
    });
    logHrProfileAction(req, 'DELETE_ORPHAN_DRAFT_PROFILE', req.params.employeeCode, `Xoá hồ sơ Nháp mồ côi [${req.params.employeeCode}] (không còn gắn quy trình/tài khoản nào)`);
    res.json({ ok: true, removed });
  } catch (err) { sendCatchError(res, err, `POST /api/hr-profile/by-code/${req.params.employeeCode}/delete-orphan`); }
});

// GET /api/hr-profile/import-template — mẫu Excel để HR điền hàng loạt hồ sơ nhân viên cũ.
router.get('/import-template', requireProfileCreate, async (req, res) => {
  try {
    const wb = await employeeProfileImport.buildImportTemplateWorkbook();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Mau_Ho_So_Nhan_Su.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/hr-profile/import-template lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tạo file mẫu' });
  }
});

// POST /api/hr-profile/parse-import — đọc file đã điền, trả về xem trước kèm cờ hợp lệ từng dòng (đối
// chiếu trùng Mã NV/Tài khoản với dữ liệu THẬT ngay lúc này) — HR xác nhận nhập thật ở POST /bulk-import.
router.post('/parse-import', uploadRateLimiter, requireProfileCreate, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `Tệp vượt quá dung lượng cho phép (${MAX_MB}MB)` });
      return res.status(400).json({ error: err.message });
    }
    if (err) return sendCatchError(res, err, 'POST /api/hr-profile/parse-import');
    if (!req.file) return res.status(400).json({ error: 'Thiếu tệp Hồ Sơ Nhân Sự cần tải lên' });
    req.file.originalname = fixUploadedFilename(req.file.originalname);
    try {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const buffer = fs.readFileSync(req.file.path);
      const check = await verifyFileSignature(buffer, ext);
      if (!check.ok) return res.status(400).json({ error: check.reason });
      const appData = await getAllAppData();
      const items = await employeeProfileImport.parseImportExcelBuffer(buffer, appData.employeeProfiles || [], appData.users || []);
      res.json({ items, fileName: req.file.originalname });
    } catch (parseErr) {
      sendCatchError(res, parseErr, 'POST /api/hr-profile/parse-import');
    } finally {
      fs.unlink(req.file.path, () => {});
    }
  });
});

// POST /api/hr-profile/bulk-import — HR xác nhận nhập thật (1 giao dịch khoá DUY NHẤT, atomic — không
// tạo từng hồ sơ 1 request riêng như N lần gọi POST / để tránh nửa chừng lỗi giữa chừng để lại dữ liệu
// vênh). Body: { items: [{employeeCode, username, action, ...}] } — LUÔN kiểm tra lại từ đầu bên trong
// transaction (không tin cờ "valid"/"duplicateExisting" của bước xem trước, dữ liệu có thể đã đổi từ lúc
// đó). row.action (đợt 10/2026, chống trùng lặp): 'overwrite' -> ghi đè hồ sơ đã có (chỉ các field import
// thu thập được, xem updateProfileFromImport()); còn lại (kể cả thiếu/rỗng) -> tạo hồ sơ MỚI như trước.
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): route này trước đây chỉ gác
// requireProfileCreate (hrProfileCreate) nhưng nhánh row.action==='overwrite' gọi thẳng
// updateProfileFromImport() -> applyProfileEdit() với ĐỦ SELF_EDITABLE_FIELDS + HR_ONLY_EDITABLE_FIELDS
// (CCCD/BHXH/MST/tài khoản ngân hàng...) của 1 hồ sơ ĐÃ CÓ SẴN — tức 1 tài khoản chỉ có quyền "Tạo" (không
// có quyền "Sửa") vẫn ghi đè được dữ liệu nhạy cảm của bất kỳ hồ sơ nào qua đường Excel, đi vòng hoàn toàn
// lớp quyền hrProfileEdit mà PATCH .../by-code/:code (route sửa tương đương) đã gác đúng
// (employeeProfile.canEditProfiles(), xem requireProfileEdit ở trên). Nay: chỉ cho phép action='overwrite'
// khi actor có canEditProfiles() thật sự — thiếu quyền thì BỎ QUA dòng đó (đưa vào results.skipped kèm lý
// do rõ ràng) thay vì âm thầm ghi đè hoặc chặn đứng cả lô (các dòng 'create' khác trong cùng file vẫn hợp
// lệ với quyền hrProfileCreate). Đồng thời route này trước đây KHÔNG ghi Nhật Ký Hệ Thống (khác các route
// ghi khác của module) — nay ghi 1 dòng tổng hợp sau khi xử lý xong (không ghi từng dòng để tránh spam log
// với file 500 dòng).
router.post('/bulk-import', requireProfileCreate, async (req, res) => {
  try {
    const rows = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!rows.length) return res.status(400).json({ error: 'Không có hồ sơ nào để nhập' });
    if (rows.length > employeeProfileImport.MAX_ROWS_PER_IMPORT) return res.status(400).json({ error: `Tối đa ${employeeProfileImport.MAX_ROWS_PER_IMPORT} hồ sơ/lần nhập` });
    const appData = await getAllAppData();
    for (const row of rows) assertActiveAccountIfGiven(row?.username ? String(row.username).trim() : null, appData.users || []);

    const canOverwrite = employeeProfile.canEditProfiles(req.freshUser);
    const results = { created: [], updated: [], skipped: [] };
    const adopt = []; // dữ liệu công, phép, KPI nhập trước khi có hồ sơ
    await withLockedAppDataValue('employeeProfiles', (list) => {
      for (const row of rows) {
        try {
          if (row?.action === 'overwrite') {
            if (!canOverwrite) {
              results.skipped.push({
                employeeCode: row?.employeeCode || '(thiếu Mã NV)',
                reason: 'Không có quyền "Sửa Hồ Sơ Nhân Sự" (hrProfileEdit) để ghi đè hồ sơ đã có — chỉ được tạo hồ sơ mới'
              });
              continue;
            }
            const updated = employeeProfile.updateProfileFromImport(list, row.employeeCode, row, req.freshUser.username, req.freshUser.name, {
              employmentTypes: appData.employmentTypes, workSchedules: appData.workSchedules,
              legalEntities: appData.legalEntities, specialLaborStatuses: appData.specialLaborStatuses,
              currentWorkStatusDetails: appData.currentWorkStatusDetails, nationalIdIssuePlaces: appData.nationalIdIssuePlaces,
              maritalStatuses: appData.maritalStatuses
            });
            results.updated.push(updated.employeeCode);
          } else {
            const created = employeeProfile.createManualProfile(list, row, req.freshUser.username, req.freshUser.name, {
              employmentTypes: appData.employmentTypes, workSchedules: appData.workSchedules,
              legalEntities: appData.legalEntities, specialLaborStatuses: appData.specialLaborStatuses,
              currentWorkStatusDetails: appData.currentWorkStatusDetails, nationalIdIssuePlaces: appData.nationalIdIssuePlaces,
              maritalStatuses: appData.maritalStatuses,
              users: appData.users,
              // canViewFull — cùng lý do route POST / phía trên (xem chú thích tại đó).
              canViewFull: employeeProfile.canFullViewProfiles(req.freshUser) || canOverwrite
            });
            results.created.push(created.employeeCode);
            if (created.username) adopt.push(...pairsFor(created.username, created.employeeCode));
          }
        } catch (rowErr) {
          results.skipped.push({ employeeCode: row?.employeeCode || '(thiếu Mã NV)', reason: rowErr.message });
        }
      }
      return list;
    });
    // LỖI ĐÃ VÁ (11/2026, báo cáo người dùng: "nhân sự up hồ sơ nhân sự, nó update lại tất cả cái phần
    // user trong phần quyền của tôi, chuyển hết sang chức danh khác — 2 việc này không liên quan đến
    // nhau"): TRƯỚC ĐÂY ở đây có bước "tự động Gán Chức Vụ cho hồ sơ vừa liên kết tài khoản" — bất kỳ hồ
    // sơ MỚI nào trong file Excel vừa liên kết 1 tài khoản VPDT đã có sẵn Phòng Ban/Chức Danh khớp đúng 1
    // vị trí thật trong Cơ Cấu Tổ Chức sẽ bị TỰ ĐỘNG gán chức vụ đó (gọi assignPositionToProfile()) —
    // hàm này KHÔNG chỉ ghi dept/jobTitle xuống users mà còn gọi recomputeEffectivePerms() tính lại TOÀN
    // BỘ groupIds/perms theo "Phân quyền theo chức danh" (xem lib/hrProfilePositionAssign.js). Với 1 lần
    // Nhập Excel hàng loạt (có thể hàng trăm dòng), bất kỳ dòng nào được hệ thống xem là "tạo hồ sơ mới"
    // (VD lệch định dạng Mã NV khiến không nhận ra là hồ sơ đã có) và tự liên kết được tài khoản đều kéo
    // theo ghi đè LẶNG LẼ cả chức danh LẪN phân quyền của tài khoản đó — một thao tác Nhập Excel Hồ Sơ
    // Nhân Sự (nghiệp vụ Nhân Sự) không nên có khả năng tự ý đổi Phân Quyền của người dùng mà không ai
    // chủ động làm ở màn Phân Quyền. Bỏ hẳn bước tự động này — Nhập Excel giờ CHỈ tạo/ghi đè đúng hồ sơ
    // Nhân Sự như trước, KHÔNG còn đụng tới users/chức vụ/phân quyền. Gán chức vụ (và đồng bộ phân quyền
    // đi kèm) vẫn làm được bình thường qua "Gán Chức Vụ"/"Gán Chức Vụ Hàng Loạt" — 2 thao tác CHỦ ĐÍCH,
    // HR tự bấm khi thật sự muốn đổi chức vụ, không còn là tác dụng phụ ẩn của việc nhập hồ sơ.
    await adoptAccounts(adopt, req.freshUser);
    if (results.created.length || results.updated.length) {
      logHrProfileAction(req, 'BULK_IMPORT', '', `Nhập Excel Hồ Sơ Nhân Sự: tạo mới ${results.created.length}, ghi đè ${results.updated.length}, bỏ qua ${results.skipped.length} hồ sơ`);
    }
    res.json({ ok: true, ...results });
  } catch (err) { sendCatchError(res, err, 'POST /api/hr-profile/bulk-import'); }
});

// GET /api/hr-profile/export-xlsx — HR/admin xuất toàn bộ danh sách hồ sơ hiện có ra Excel.
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): đây là route lộ NHIỀU dữ liệu
// nhạy cảm nhất trong cả module (CCCD/số BHXH/mã số thuế/tài khoản ngân hàng của TOÀN BỘ nhân viên, 1
// file duy nhất mang đi được) nhưng lại là route DUY NHẤT không ghi Nhật Ký Hệ Thống và không có
// rate-limit — khác hẳn GET .../history và GET .../reports (2 route "xem" khác đều đã có cả 2). Không
// có dấu vết nào để đối chiếu "ai đã tải toàn bộ hồ sơ nhân sự lúc nào", và 1 tài khoản bị chiếm quyền
// có thể tải liên tục không giới hạn. Nay: ghi log TRUY CẬP (cùng khuôn VIEW_HISTORY/VIEW_REPORT) +
// rate-limit riêng, siết CHẶT HƠN báo cáo (xuất cả kho dữ liệu nặng, không ai cần xuất 20 lần/5 phút).
const hrExportRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đang xuất file Hồ Sơ Nhân Sự quá nhiều lần, vui lòng thử lại sau ít phút.' },
  keyGenerator: (req) => req.freshUser?.username || ipKeyGenerator(req.ip)
});
router.get('/export-xlsx', hrExportRateLimiter, requireProfileFullView, async (req, res) => {
  try {
    const appData = await getAllAppData();
    // LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): requireProfileFullView() ở trên (hrProfileManage/
    // hrProfileFullView/hrProfileEdit) KHÔNG đòi hrContractManage — buildExportWorkbook() trước đây
    // LUÔN kèm cột Lương/phụ cấp/lịch sử điều chỉnh hợp đồng (nguồn từ laborContracts, trường vốn chỉ
    // admin/hrContractManage được đọc, xem canViewLaborContract() ở lib/recordViewScope.js và chú thích
    // đầy đủ tại khai báo includeContractData ở lib/employeeProfileImport.js) bất kể người xuất có
    // hrContractManage hay không — cùng lớp lỗ hổng đã chặn đúng ở GET .../history và GET .../reports
    // (đòi CẢ hrProfileManage LẪN hrContractManage). Truyền đúng cờ canManageContracts() để ẩn 2 nhóm
    // cột đó nếu thiếu quyền, KHÔNG chặn hẳn cả route (vẫn xuất đầy đủ dữ liệu Hồ Sơ Nhân Sự thuần).
    const canIncludeContractData = canManageContracts(req.freshUser);
    const deptCodes = {}; for (const d of [...(appData.users || []).map(u => u.dept), ...(appData.employeeProfiles || []).map(p => p.dept), ...(appData.hrProcesses || []).map(p => p.employeeDept)]) if (d && !(d in deptCodes)) deptCodes[d] = employeeProfile.deptCodeOf(d, appData);
    const wb = await employeeProfileImport.buildExportWorkbook(appData.employeeProfiles || [], appData.users || [], appData.hrProcesses || [], appData.laborContracts || [], deptCodes, canIncludeContractData, appData.deptGroups);
    logHrProfileAction(req, 'EXPORT_XLSX', '', `Xuất Excel toàn bộ Hồ Sơ Nhân Sự (${(appData.employeeProfiles || []).length} hồ sơ, gồm CCCD/BHXH/MST/tài khoản ngân hàng${canIncludeContractData ? '/Lương' : ''})`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Ho_So_Nhan_Su.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('GET /api/hr-profile/export-xlsx lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xuất file' });
  }
});

module.exports = router;
