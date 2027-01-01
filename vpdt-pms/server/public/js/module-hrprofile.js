// module-hrprofile.js — Nhân Sự > Hồ Sơ Nhân Sự (Đợt 1/4 module Nhân Sự — Hồ Sơ → Hợp Đồng Lao Động →
// Công & Phép, xem lib/employeeProfile.js/routes/employeeProfile.js phía server). KHÁC hẳn các module
// khác trong app: dữ liệu KHÔNG nằm sẵn trong DB.* (không tự tải cùng GET /api/data chung) — luôn gọi
// route riêng /api/hr-profile/* (dedicated router, cùng khuôn module-orgchart.js) vì cần strip field
// nhạy cảm THEO TỪNG VAI TRÒ NGƯỜI XEM ngay tại server, không lọc ở client được.
//
// 2 view độc lập (setHrProfileView()):
//   ME     - "Hồ Sơ Của Tôi": tự xem/sửa hồ sơ CHÍNH MÌNH (GET/PATCH /api/hr-profile/me) — mở cho MỌI
//            người đã đăng nhập, xem canAccessHrProfileModule() (core.js). Server tự 404 nếu tài khoản
//            chưa liên kết hồ sơ nào (chưa qua Onboarding, hoặc HR chưa gọi linkAccount()).
//   MANAGE - "Quản Lý Hồ Sơ": HR/admin xem toàn bộ + sửa mọi trường + đổi trạng thái tay + liên kết tài
//            khoản — quyền thật là hrProfileManage (đã enforce server-side, ẩn nút ở client chỉ để gọn).
let activeHrProfileView = 'ME';
let _hrpfMyProfile = null; // cache hồ sơ /me đang xem (để applyProfileEdit tại chỗ khi lưu form)
let _hrpfMySelfVisibleFields = []; // cache tín hiệu field nhạy cảm được phép hiển thị ở "Hồ Sơ Của Tôi"
  // (GET/PATCH /api/hr-profile/me trả kèm, xem sanitizeSelfVisibleFields()/stripSelfHiddenFields() ở
  // lib/employeeProfile.js) — mặc định [] (opt-in, 9/2026, xem renderHrpfProfileForm() canSee()).
let _hrpfManageList = [];  // cache danh sách nhẹ (employeeCode/username/status/updatedAt) của GET /
let _hrpfManageDetailCode = null; // employeeCode đang mở trong #hrpfDetailModal
// (11/2026) hồ sơ ĐẦY ĐỦ vừa tải về khi mở #hrpfDetailModal — dùng để biết `onboardingQueueStatus` của
// hồ sơ đang mở (quyết định có hỏi "Kích hoạt ngay hay chỉ Lưu" ở saveHrpfManageProfile() hay không) mà
// KHÔNG phụ thuộc _hrpfManageList (actor chỉ có hrOnboardingProcessManage/hrOnboardingManage không gọi
// được GET /api/hr-profile chung nên danh sách đó rỗng với họ — xem chú thích ở saveHrpfManageProfile()).
let _hrpfManageDetailProfile = null;
let _hrpfManageDetailReadOnly = false; // true = đang mở #hrpfDetailModal ở chế độ "👁️ Xem" (chỉ đọc,
  // KHÔNG phải 1 tầng quyền mới — cùng quyền hrProfileManage như "✏️ Sửa", chỉ khác cách hiển thị)

const HRPF_GENDERS = ['Nam', 'Nữ', 'Khác'];
// Mirror ĐÚNG SENSITIVE_FIELD_LABELS (lib/employeeProfile.js) — dùng để render động
// renderHrpfProfileReadOnly() (xem "quản lý trực tiếp xem giới hạn" bên dưới) theo đúng field admin đã mở
// qua managerVisibleFields (server trả kèm, xem GET /by-code|/by-username), KHÔNG hardcode cứng 8 field
// như trước 9/2026 (lúc đó bỏ sót hẳn 7 field: nationalId/permanentAddress/currentAddress/bankAccountNo/
// bankName/socialInsuranceNo/taxCode/dependents/education dù admin có mở managerVisibleFields cũng không
// bao giờ hiện — xem lịch sử lỗi ở chú thích renderHrpfProfileReadOnly()).
const HRPF_SENSITIVE_FIELD_LABELS = {
  dateOfBirth: 'Ngày sinh', gender: 'Giới tính', personalEmail: 'Email cá nhân',
  emergencyContactName: 'Người liên hệ khẩn cấp', emergencyContactPhone: 'SĐT liên hệ khẩn cấp',
  emergencyContactRelationship: 'Quan hệ người liên hệ khẩn cấp',
  nationalId: 'CCCD/CMND', permanentAddress: 'Địa chỉ thường trú', currentAddress: 'Địa chỉ hiện tại',
  bankAccountNo: 'Số tài khoản ngân hàng', bankName: 'Tên ngân hàng', bankAccountHolderName: 'Tên chủ tài khoản ngân hàng', socialInsuranceNo: 'Số BHXH',
  taxCode: 'Mã số thuế', dependents: 'Người phụ thuộc', education: 'Học vấn'
};
const HRPF_STATUS_BADGES = {
  DRAFT: '<span class="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded text-[10px] font-bold">🕓 Chuẩn bị (chưa hoàn tất Onboarding)</span>',
  ACTIVE: '<span class="px-1.5 py-0.5 bg-green-100 text-green-800 rounded text-[10px] font-bold">✅ Đang làm việc</span>',
  ON_LEAVE: '<span class="px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-bold">🌙 Nghỉ dài hạn</span>',
  INACTIVE: '<span class="px-1.5 py-0.5 bg-gray-200 text-gray-500 rounded text-[10px] font-bold">🚪 Đã nghỉ việc</span>'
};

async function hrProfileApiCall(method, path, body) {
  const stamp = hrPinStamp();
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    throw new Error('Không thể kết nối tới máy chủ: ' + e.message);
  }
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw hrPinLockedError(res, json, stamp) || Object.assign(new Error(json.error || 'Có lỗi xảy ra'), { rehireCode: json.rehireCode });
  return json;
}

// Cross-ref tên/phòng ban/chức danh — employeeProfiles giờ TỰ LƯU chức vụ (profile.dept/jobTitle, chọn
// từ Cơ Cấu Tổ Chức, xem lib/employeeProfile.js::applyPositionAssignment()) nên LUÔN ưu tiên 2 trường
// này khi đã có; Phòng Ban rơi về suy từ DB.users (đã liên kết tài khoản)/DB.hrProcesses (snapshot
// Onboarding) cho hồ sơ CŨ chưa từng gán chức vụ qua cơ chế mới — họ tên vẫn luôn lấy từ DB.users/
// hrProcesses (hồ sơ không lưu fullName).
//
// LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng): Chức Danh KHÔNG được rơi về u.jobTitle (DB.users) như
// Phòng Ban — u.jobTitle là field RIÊNG ở màn "Quản Lý Người Dùng" chỉ phục vụ hiển thị tên trên CHÂN KÝ
// PHÊ DUYỆT (xem chú thích tại #jobTitleList, systemSection.html), KHÔNG phải nguồn chân lý cho "Chức
// Danh thật" của hồ sơ nhân sự (nguồn DUY NHẤT là Cơ Cấu Tổ Chức qua applyPositionAssignment()) — mượn
// tạm field này gây hiểu nhầm hồ sơ ĐÃ có chức danh chính thức dù chưa hề được gán vị trí nào. Hồ sơ chưa
// gán chức vụ qua Cơ Cấu Tổ Chức nay hiện trống ("—") thay vì mượn tạm field phê duyệt của tài khoản.
function hrpfIdentitySnapshot(profile) {
  // LỖI ĐÃ VÁ (12/2026, người dùng báo "ấn đồng bộ mà chức danh và tên nhân viên vẫn chưa đồng bộ sang
  // phần hồ sơ" — 1 số dòng ở "🕐 Hồ Sơ Onboarding" hiện trống hẳn cột Phòng Ban/Chức Danh dù quy trình
  // Onboarding gốc có đủ dữ liệu): nhánh `profile.username` (hồ sơ ĐÃ liên kết tài khoản — luôn đúng với
  // mọi hồ sơ "✅ Đã nhận việc") TRƯỚC ĐÂY chỉ fallback dept qua `u.dept` và KHÔNG fallback jobTitle đi
  // đâu cả — nếu tự gán Chức Vụ CHÍNH THỨC lúc tạo Onboarding thất bại ÂM THẦM (autoAssignOnboardingPosition(),
  // lib/employeeProfile.js — KHÔNG tìm được vị trí nào khớp đúng Phòng Ban/Chức Danh đã nhập trong Cơ Cấu Tổ
  // Chức, trả `assigned:false` không kèm cảnh báo nào) thì `profile.dept`/`profile.jobTitle` (vị trí CHÍNH
  // THỨC) ở lại rỗng VĨNH VIỄN, và tài khoản VPDT vừa tạo cho nhân viên mới thường CŨNG chưa có `dept` (IT
  // tạo tài khoản không nhất thiết điền Phòng Ban) — ra trống trơn dù quy trình Onboarding gốc (`proc.
  // employeeDept`/`employeeJobTitle`, nhập tay lúc tạo, LUÔN có giá trị) vẫn còn đó. Nay fallback CẢ 2 nhánh
  // xuống cùng 1 nguồn cuối — dữ liệu THÔ đã nhập lúc tạo Onboarding — khớp đúng nhánh thứ 2 (chưa liên kết
  // tài khoản) vốn đã làm đúng việc này từ trước.
  const proc = (DB.hrProcesses || []).find(p => p.id === profile.processId);
  if (profile.username) {
    const u = (DB.users || []).find(x => x.username === profile.username);
    if (u) return { fullName: personName(u.name, u.username, profile.employeeCode) || personName(proc?.fullName, profile.employeeCode) || personName(profile.fullName, profile.employeeCode) || u.name || '', dept: profile.dept || u.dept || proc?.employeeDept || '', jobTitle: profile.jobTitle || proc?.employeeJobTitle || '', email: u.email || '', phone: u.phone || '' };
  }
  const left = profile.leftIdentity; // tài khoản đã chuyển sang mã khác khi tái tuyển
  if (personName(left?.name, profile.employeeCode)) return { fullName: left.name, dept: profile.dept || left.dept || proc?.employeeDept || '', jobTitle: profile.jobTitle || left.jobTitle || proc?.employeeJobTitle || '', email: proc?.email || '', phone: proc?.phone || '' };
  if (proc) return { fullName: proc.fullName || profile.fullName || '', dept: profile.dept || proc.employeeDept || '', jobTitle: profile.jobTitle || proc.employeeJobTitle || '', email: proc.email || '', phone: proc.phone || '' };
  return { fullName: profile.fullName || '', dept: profile.dept || '', jobTitle: profile.jobTitle || '', email: '', phone: '' };
}

// hrpfFindAutoLinkableAccount() — Mirror CHÍNH XÁC lib/employeeProfile.js::findAutoLinkableAccount()
// (11/2026, theo yêu cầu người dùng: "mở rộng cho cả 2 trường hợp" — trước đây tự động liên kết CHỈ áp
// dụng lúc Nhập Excel, nay THÊM gợi ý ngay trên Chi Tiết hồ sơ ĐÃ CÓ sẵn chưa liên kết, xem renderHrpfProfileForm()
// chỗ render khối "Liên Kết Tài Khoản VPDT"). CHỈ gợi ý (pre-fill ô nhập) — KHÔNG tự lưu, HR vẫn phải tự
// bấm "🔗 Liên Kết Tài Khoản VPDT" để xác nhận, và server (POST .../link-account) tự validate lại từ đầu
// (Zero-Trust, không tin gợi ý phía client). Khớp CHÍNH XÁC username === Mã Nhân Viên + tài khoản đang
// hoạt động + CHƯA liên kết hồ sơ nào khác (_hrpfManageList đã có đủ field username của mọi hồ sơ, xem
// stripForList() phía server).
function hrpfFindAutoLinkableAccount(employeeCode) {
  const key = (v) => String(v || '').replace(/\s+/g, '').toLowerCase(), code = String(employeeCode || '').trim(); // không phân biệt chữ hoa, chữ thường
  if (!code) return null;
  const autoMatch = (DB.users || []).find(u => key(u.username) === key(code) && u.active !== false);
  if (!autoMatch) return null;
  const clashesWithOtherProfile = (_hrpfManageList || []).some(p => p.username === autoMatch.username && p.employeeCode !== code);
  if (clashesWithOtherProfile) return null;
  return autoMatch;
}

// 3 quyền chi tiết Tạo/Xem toàn bộ/Sửa (9/2026, xem lib/employeeProfile.js canCreateProfiles/
// canFullViewProfiles/canEditProfiles) — mirror ĐÚNG logic OR-chain phía server để ẩn/hiện nút đúng,
// KHÔNG phải tầng bảo vệ thật (server luôn enforce lại) chỉ để UI gọn/không gọi API thừa rồi bị 403.
// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Hồ Sơ Nhân Sự là dữ liệu nhạy cảm — admin KHÔNG còn tự
// động bypass 3 hàm dưới, phải có riêng đúng quyền hrProfileManage/hrProfileCreate/hrProfileEdit/
// hrProfileFullView (mirror đúng lib/employeeProfile.js — đã bỏ nhánh admin ở đó).
function hrpfCanCreate() { return !!(currentUser.perms?.hrProfileManage || currentUser.perms?.hrProfileCreate); }
function hrpfCanEdit() { return !!(currentUser.perms?.hrProfileManage || currentUser.perms?.hrProfileEdit); }
function hrpfCanFullView() { return !!(currentUser.perms?.hrProfileManage || currentUser.perms?.hrProfileFullView || currentUser.perms?.hrProfileEdit); }
// Ảnh 2 (9/2026, theo yêu cầu người dùng "dùng hrOnboardingManage cho tab mới") — tab "🕐 Hồ Sơ
// Onboarding" gác RIÊNG quyền quản lý Onboarding, TÁCH BIỆT hẳn khỏi 3 quyền Hồ Sơ Nhân Sự ở trên (1
// người có thể có quyền này mà KHÔNG có bất kỳ quyền nào phía trên, hoặc ngược lại).
// (11/2026, theo yêu cầu người dùng "tuyển dụng sửa hồ sơ Onboarding") — hrOnboardingProcessManage
// ("Toàn Quyền Thao Tác Quy Trình Onboarding") GIỜ CŨNG mở được tab này, mirror đúng
// classifyOnboardingQueueBypassActor() (lib/employeeProfile.js) + gate GET /onboarding-queue (routes/
// employeeProfile.js) — người CHỈ có quyền mới (không kèm hrOnboardingManage) vẫn cần thấy được tab để
// mở hồ sơ ra sửa.
function hrpfCanManageOnboarding() { return !!(currentUser.perms?.hrOnboardingManage || currentUser.perms?.hrOnboardingProcessManage); }

// hrpfCanViewReports() ĐÃ DỜI sang core.js (9/2026, cùng đợt dời "Báo Cáo" ra module con riêng
// "hrReport" — xem chú thích tại đó): finishLogin() cần gọi hàm này để hiện/ẩn nút điều hướng NGAY LÚC
// ĐĂNG NHẬP, trước khi module-hrprofile.js (lazy-load theo tab) từng được nạp.

function renderHrProfileModule() {
  // Mục 0 (10/2026): AND thêm checkbox hrProfileMe/ManageTab/OnboardingQueue.
  const hrpfCanMe = hasModuleAccess(currentUser, 'hrProfileMe');
  const hrpfCanManageTab = hasModuleAccess(currentUser, 'hrProfileManageTab') && (hrpfCanCreate() || hrpfCanFullView());
  const hrpfCanQueue = hasModuleAccess(currentUser, 'hrProfileOnboardingQueue') && hrpfCanManageOnboarding();
  document.getElementById('btnHrpfViewMe').classList.toggle('hidden', !hrpfCanMe);
  document.getElementById('btnHrpfViewManage').classList.toggle('hidden', !hrpfCanManageTab);
  document.getElementById('btnHrpfViewOnboardingQueue').classList.toggle('hidden', !hrpfCanQueue);
  const hrpfViewOrder = [['ME', hrpfCanMe], ['MANAGE', hrpfCanManageTab], ['ONBOARDING_QUEUE', hrpfCanQueue]];
  const curHrpfView = hrpfViewOrder.find(([v]) => v === activeHrProfileView);
  if (!curHrpfView || !curHrpfView[1]) {
    const fallback = hrpfViewOrder.find(([, ok]) => ok);
    activeHrProfileView = fallback ? fallback[0] : activeHrProfileView;
  }
  // "Xem Hồ Sơ Nhân Viên (Quản Lý Trực Tiếp)" — riêng cho quyền hrProfileView (KHÔNG có hrProfileManage,
  // vốn đã thấy đủ toàn bộ hồ sơ qua "Quản Lý Hồ Sơ" rồi, không cần khối này) — hrProfileView là tầng
  // "quản lý trực tiếp xem giới hạn" của getProfileForViewer() (lib/employeeProfile.js), không tự tra được
  // GET /api/hr-profile (403, chỉ HR/admin) nên cần lối tra cứu riêng theo username qua
  // /api/hr-profile/by-username/:username (xem viewHrpfSubordinateProfile()).
  document.getElementById('hrpfSubordinateSearchWrap').classList.toggle('hidden',
    !(currentUser.perms?.hrProfileView && !hrpfCanFullView()));
  // Nạp trước số lượng hàng đợi (badge trên tab) ngay khi mở module, không đợi bấm vào tab mới thấy.
  if (hrpfCanManageOnboarding()) loadHrpfOnboardingQueue();
  populateSystemUsersDatalist();
  if (hrpfCanCreate() || hrpfCanEdit()) populateHrpfPositionDatalist();
  setHrProfileView(activeHrProfileView);
}

// ===================== Chức Vụ (chọn từ Cơ Cấu Tổ Chức) =====================
// Nạp 1 lần/phiên khi mở module (HR/admin) — mirror populateSystemUsersDatalist() (module-bienbanhop.js).
let _hrpfPositionOptions = [], _hrpfPositionSelf = null; // kèm cấp từng vị trí và quyền tự gán của mình (v33.24)
async function populateHrpfPositionDatalist() {
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/position-options');
    _hrpfPositionOptions = data.positions || []; _hrpfPositionSelf = data.self || null;
    sddSetOptions('hrpfPositionDatalist', (data.positions || []).map(p => ({ value: p.positionKey, label: `${p.label} (${p.positionKey})` })));
  } catch (err) {
    // Im lặng bỏ qua (VD chưa có bản Cơ Cấu Tổ Chức nào áp dụng) — ô Chức Vụ vẫn hiện, chỉ không gợi ý gì.
  }
}
// Cùng khuôn resolveHrpfLinkAccountInput()/resolveHrpfCreateUsernameInput() — trích positionKey (UUID)
// từ trong ngoặc đơn cuối chuỗi label đã chọn.
function resolveHrpfPositionKeyFromLabel(rawValue) {
  const m = (rawValue || '').match(/^(.*) \(([^()]+)\)$/);
  return m ? m[2].trim() : '';
}
function resolveHrpfCreatePositionInput(rawValue) {
  document.getElementById('hrpfCF_positionKey').value = resolveHrpfPositionKeyFromLabel(rawValue);
}
function resolveHrpfAssignPositionInput(rawValue) {
  document.getElementById('hrpfAssignPositionKey').value = resolveHrpfPositionKeyFromLabel(rawValue);
}
async function confirmHrpfAssignPosition() {
  if (!_hrpfManageDetailCode) return;
  const positionKey = document.getElementById('hrpfAssignPositionKey')?.value || '';
  if (!positionKey) return alert('⛔ Vui lòng gõ và chọn đúng 1 chức vụ từ gợi ý (Cơ Cấu Tổ Chức).');
  const effectiveDate = document.getElementById('hrpfAssignPositionDate')?.value || null;
  const note = document.getElementById('hrpfAssignPositionNote')?.value || null;
  // Quyết định đính kèm (tuỳ chọn) — cùng khuôn Quyết định của Hợp Đồng Lao Động
  // (submitHrContractAmendment(), module-hopdonglaodong.js), giúp tra soát lịch sử gán/đổi chức vụ có
  // văn bản quyết định đi kèm.
  let fileUrl = null, fileName = null;
  const fileInput = document.getElementById('hrpfAssignPositionFile');
  if (fileInput?.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'hrProfile');
      fileUrl = uploaded.fileUrl; fileName = uploaded.fileName || fileInput.files[0].name;
    } catch (err) {
      return alert('⛔ Tải tệp quyết định thất bại: ' + err.message);
    }
  }
  try {
    const data = await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(_hrpfManageDetailCode)}/set-position`, { positionKey, effectiveDate, note, fileUrl, fileName });
    alert('✅ Đã gán/đổi chức vụ. Lịch sử đã được ghi lại.');
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    loadHrpfHistory(_hrpfManageDetailCode);
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Lịch Sử Nhân Sự (xuyên suốt: chức vụ + hợp đồng lao động) =====================
// Cần CẢ hrProfileManage LẪN hrContractManage (hoặc admin) — xem chú thích quyền ở route GET .../history
// (routes/employeeProfile.js). Người chỉ có 1 trong 2 quyền sẽ nhận 403 — ẩn khối này thay vì hiện lỗi.
const HRPF_HISTORY_TYPE_ICON = {
  POSITION: '🏷️', CONTRACT: '📄', CONTRACT_AMENDMENT: '📋',
  PROFILE_CREATE: '🆕', PROFILE_EDIT: '✏️', REHIRE: '↩️'
};
// HRC_ALLOWANCE... nhãn mượn ĐÚNG nhãn tiếng Việt đã có ở module-hopdonglaodong.js (ALLOWANCE_FIELD_LABELS
// phía server, lib/laborContract.js) — khai lại CỤC BỘ ở đây (không import chéo module) vì chỉ cần hiển
// thị tĩnh, tránh phụ thuộc thứ tự nạp file giữa 2 module.
const HRPF_CONTRACT_ALLOWANCE_LABELS = {
  responsibilityAllowance: 'Phụ cấp trách nhiệm', concurrentAllowance: 'Phụ cấp kiêm nhiệm',
  hazardAllowance: 'Phụ cấp độc hại nặng nhọc', lunchAllowance: 'Phụ cấp ăn trưa',
  transportAllowance: 'Hỗ trợ đi lại', phoneAllowance: 'Hỗ trợ điện thoại', otherAllowance: 'Phụ cấp/Hỗ trợ khác'
};
// HRPF_CONTRACT_TYPE_LABELS ĐÃ GỘP vào laborContractTypeLabel() dùng chung (core.js) — xem chú thích
// đầy đủ ở module-hopdonglaodong.js (cùng đợt gộp danh mục "Loại HĐLĐ" tự cấu hình, 11/2026).
const HRPF_CONTRACT_STATUS_LABELS = {
  DRAFT: '📝 Nháp', ACTIVE: '✅ Đang hiệu lực', EXPIRED: '⌛ Hết hạn',
  TERMINATED: '⛔ Đã chấm dứt', SUPERSEDED: '🔄 Đã thay thế'
};
// renderHrpfContractBoxHtml() — khối Hợp Đồng Lao Động CHỈ XEM trên màn Hồ Sơ (xem contractBlock ở
// renderHrpfProfileForm() cho lý do/quyền). currentContract=null -> chưa có hợp đồng ACTIVE nào.
function renderHrpfContractBoxHtml(currentContract) {
  if (!currentContract) return '<p class="text-xs text-gray-400 italic">Chưa có hợp đồng lao động đang hiệu lực.</p>';
  const c = currentContract;
  const row = (label, val) => `<div><span class="text-gray-500">${escapeHtml(label)}:</span> <span class="font-semibold text-gray-800">${escapeHtml(val == null || val === '' ? '—' : String(val))}</span></div>`;
  const allowanceRows = Object.entries(HRPF_CONTRACT_ALLOWANCE_LABELS)
    .filter(([f]) => c[f] != null)
    .map(([f, label]) => row(label, formatMoneyDisplay ? formatMoneyDisplay(String(c[f])) : c[f]));
  return `<div class="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
    ${row('Mã hợp đồng', c.code)}
    ${row('Loại HĐLĐ', laborContractTypeLabel(c.contractType))}
    ${row('Trạng thái', HRPF_CONTRACT_STATUS_LABELS[c.status] || c.status)}
    ${row('Ngày bắt đầu', c.startDate)}
    ${row('Ngày kết thúc', c.endDate || 'Vô thời hạn')}
    ${row('Lương cơ bản', c.baseSalary != null ? (typeof formatMoneyDisplay === 'function' ? formatMoneyDisplay(String(c.baseSalary)) : c.baseSalary) : null)}
    ${allowanceRows.join('')}
  </div>`;
}
async function loadHrpfHistory(employeeCode) {
  const box = document.getElementById('hrpfHistoryBox');
  const contractBox = document.getElementById('hrpfContractBox');
  if (!box) return;
  if (!(currentUser.perms?.hrProfileManage && currentUser.perms?.hrContractManage)) {
    box.classList.add('hidden');
    if (contractBox) contractBox.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  if (contractBox) { contractBox.classList.remove('hidden'); contractBox.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>'; }
  try {
    const data = await hrProfileApiCall('GET', `/api/hr-profile/by-code/${encodeURIComponent(employeeCode)}/history`);
    const events = data.events || [];
    box.innerHTML = events.length ? events.map(e => `<div class="border-b border-gray-100 py-1.5 text-xs">
        <div class="flex items-center gap-1.5">
          <span>${HRPF_HISTORY_TYPE_ICON[e.type] || '•'}</span>
          <span class="font-semibold text-gray-700">${escapeHtml(e.title)}</span>
          <span class="text-gray-400 ml-auto whitespace-nowrap">${escapeHtml(e.date || '')}</span>
        </div>
        ${e.detail ? `<div class="text-gray-500 mt-0.5 ml-5">${escapeHtml(e.detail)}</div>` : ''}
        ${e.fileUrl ? `<div class="ml-5"><a href="${attachmentDownloadUrl(e.fileUrl, null, e.fileName)}" target="_blank" class="text-teal-600 underline">📎 ${escapeHtml(e.fileName || 'Quyết định')}</a></div>` : ''}
        <div class="text-gray-400 mt-0.5 ml-5">bởi ${escapeHtml(e.by || '')}</div>
      </div>`).join('') : '<p class="text-xs text-gray-400 italic">Chưa có sự kiện nào.</p>';
    if (contractBox) contractBox.innerHTML = renderHrpfContractBoxHtml(data.currentContract || null);
  } catch (err) {
    box.innerHTML = `<p class="text-xs text-red-500">⛔ ${escapeHtml(err.message)}</p>`;
    if (contractBox) contractBox.innerHTML = `<p class="text-xs text-red-500">⛔ ${escapeHtml(err.message)}</p>`;
  }
}
// gotoHrpfContractModule() — nút "↗️ Sửa ở Hợp Đồng Lao Động" trên khối CHỈ XEM (contractBlock ở trên) —
// chuyển tab + tự lọc sẵn đúng Mã NV, đóng modal Hồ Sơ đang mở để màn Hợp Đồng hiện ra ngay không bị che.
async function gotoHrpfContractModule(employeeCode) {
  closeHrpfDetailModal();
  await switchTab('hrContract');
  const filterInput = document.getElementById('hrcFilterEmployeeCode');
  if (filterInput) {
    filterInput.value = employeeCode;
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp): ô này có data-multi-paste-search — nếu
    // người dùng từng dán nhiều mã trước đó (xem bindMultiPasteSearchInputs() ở core.js), ô vẫn còn giữ
    // `_multiKeywords` (mảng mã CŨ) vì gán `.value` TRỰC TIẾP ở đây không bắn sự kiện 'input' thật (chỉ
    // sự kiện 'input' đó mới tự xoá `_multiKeywords`) — khiến renderHrContractTable() lọc nhầm theo DANH
    // SÁCH MÃ CŨ thay vì đúng 1 mã nhân viên vừa bấm "↗️ Sửa ở Hợp Đồng Lao Động".
    filterInput._multiKeywords = null;
    if (typeof renderHrContractTable === 'function') renderHrContractTable();
  }
}

// ===================== Xem Hồ Sơ Nhân Viên (Quản Lý Trực Tiếp — giới hạn) =====================
function resolveHrpfSubordinateInput(rawValue) {
  const m = (rawValue || '').match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('hrpfSubordinateUsername').value = m ? m[2].trim() : '';
}
async function viewHrpfSubordinateProfile() {
  const username = document.getElementById('hrpfSubordinateUsername')?.value || '';
  const resultBox = document.getElementById('hrpfSubordinateResult'), epoch = hrPin.epoch;
  if (!username) return alert('⛔ Vui lòng gõ và chọn đúng 1 nhân viên từ gợi ý.');
  try {
    const data = await hrProfileApiCall('GET', `/api/hr-profile/by-username/${encodeURIComponent(username)}`);
    if (epoch !== hrPin.epoch) return;
    resultBox.innerHTML = renderHrpfProfileReadOnly(data.profile, data.managerVisibleFields || []);
    resultBox.classList.remove('hidden');
  } catch (err) {
    if (err.code === 'HR_PIN' || epoch !== hrPin.epoch) return;
    resultBox.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
    resultBox.classList.remove('hidden');
  }
}
// Render CHỈ ĐỌC — dùng riêng cho "quản lý trực tiếp xem giới hạn" (KHÁC renderHrpfProfileForm() ở dưới,
// vốn luôn có input/nút Lưu cho chính chủ hoặc HR/admin) — profile ở đây LUÔN là bản đã bị strip field
// nhạy cảm (server trả về, xem getProfileForViewer()).
// managerVisibleFields: mảng field admin đã mở qua "🛠️ Trường Xem Của Quản Lý Trực Tiếp" (server trả kèm
// profile, xem GET /by-code|/by-username) — LỖI ĐÃ VÁ (9/2026): trước đây hàm này HARDCODE cứng chỉ 3
// field nhạy cảm (dateOfBirth/gender/personalEmail), NGÓ LƠ HOÀN TOÀN cấu hình admin đã chọn cho 12 field
// còn lại (nationalId/permanentAddress/currentAddress/bankAccountNo/bankName/socialInsuranceNo/taxCode/
// dependents/education/emergencyContact...) — nghĩa là tính năng cấu hình trường xem CHƯA TỪNG có tác
// dụng thật ở màn "quản lý trực tiếp xem giới hạn" dù server đã strip/trả đúng dữ liệu. Nay render ĐỘNG
// theo đúng managerVisibleFields nhận từ server, dùng chung HRPF_SENSITIVE_FIELD_LABELS + 2 renderer dòng
// CHỈ ĐỌC có sẵn (hrpfDependentRowReadOnlyHtml/hrpfEducationRowReadOnlyHtml) cho 2 field dạng mảng.
function renderHrpfProfileReadOnly(profile, managerVisibleFields) {
  const idn = hrpfIdentitySnapshot(profile);
  const visible = new Set(managerVisibleFields || []);
  const roField = (label, val) => `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">${label}</label>
    <p class="text-sm text-gray-800">${escapeHtml(val || '—')}</p></div>`;
  const SIMPLE_FIELDS = ['dateOfBirth', 'gender', 'personalEmail', 'emergencyContactName', 'emergencyContactPhone',
    'emergencyContactRelationship', 'nationalId', 'permanentAddress', 'currentAddress', 'bankAccountNo',
    'bankName', 'bankAccountHolderName', 'socialInsuranceNo', 'taxCode'];
  const simpleFieldsHtml = SIMPLE_FIELDS.filter(f => visible.has(f))
    .map(f => roField(HRPF_SENSITIVE_FIELD_LABELS[f], profile[f])).join('');
  const dependentsHtml = !visible.has('dependents') ? '' : `<div class="mt-3 pt-3 border-t">
    <label class="block text-[11px] font-semibold text-gray-500 mb-1">👨‍👩‍👧 Người phụ thuộc</label>
    <div class="space-y-1">${(profile.dependents || []).length ? (profile.dependents || []).map(hrpfDependentRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>'}</div>
  </div>`;
  const educationHtml = !visible.has('education') ? '' : `<div class="mt-3 pt-3 border-t">
    <label class="block text-[11px] font-semibold text-gray-500 mb-1">🎓 Học vấn</label>
    <div class="space-y-1">${(profile.education || []).length ? (profile.education || []).map(hrpfEducationRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>'}</div>
  </div>`;
  return `<p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mb-3">
      ℹ️ Xem với tư cách "quản lý trực tiếp" — chỉ hiển thị thông tin cơ bản + trường HR/Admin đã cấu hình
      mở ở "🛠️ Trường Xem Của Quản Lý Trực Tiếp".</p>
    <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
      ${roField('Mã Nhân Viên', profile.employeeCode)}
      ${roField('Họ và Tên', idn.fullName)}
      ${roField('Phòng Ban / Chức Danh', (idn.dept || '') + (idn.jobTitle ? ' — ' + idn.jobTitle : ''))}
      ${roField('Email công ty', idn.email)}
      ${roField('Số điện thoại', idn.phone)}
      <div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Trạng Thái</label>
        <p>${HRPF_STATUS_BADGES[profile.status] || profile.status}</p></div>
      ${simpleFieldsHtml}
    </div>${dependentsHtml}${educationHtml}`;
}

function setHrProfileView(view) {
  // Mục 0 (10/2026): tính lại ĐỘC LẬP giống renderHrProfileModule() — KHÔNG được gán className đè (mất
  // class "hidden" vừa toggle ở đó), xem cùng lỗi đã sửa ở setMeetingSubTab() (module-phonghop.js).
  const hrpfCanMe = hasModuleAccess(currentUser, 'hrProfileMe');
  const hrpfCanManageTab = hasModuleAccess(currentUser, 'hrProfileManageTab') && (hrpfCanCreate() || hrpfCanFullView());
  const hrpfCanQueue = hasModuleAccess(currentUser, 'hrProfileOnboardingQueue') && hrpfCanManageOnboarding();
  activeHrProfileView = view;
  document.getElementById('hrpfViewMe').classList.toggle('hidden', view !== 'ME');
  document.getElementById('hrpfViewManage').classList.toggle('hidden', view !== 'MANAGE');
  document.getElementById('hrpfViewOnboardingQueue').classList.toggle('hidden', view !== 'ONBOARDING_QUEUE');
  const activeCls = 'px-2.5 py-1.5 rounded text-xs font-bold bg-teal-700 text-white';
  const inactiveCls = 'px-2.5 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700 hover:bg-gray-300';
  document.getElementById('btnHrpfViewMe').className = (view === 'ME' ? activeCls : inactiveCls) + (hrpfCanMe ? '' : ' hidden');
  document.getElementById('btnHrpfViewManage').className = (view === 'MANAGE' ? activeCls : inactiveCls) + (hrpfCanManageTab ? '' : ' hidden');
  document.getElementById('btnHrpfViewOnboardingQueue').className = (view === 'ONBOARDING_QUEUE' ? activeCls : inactiveCls) + (hrpfCanQueue ? '' : ' hidden');
  if (view === 'ME') { renderPaneBar('hrpfMe'); loadHrpfMyProfile(); if (PANE_GROUPS.hrpfMe.showing() === 'CONTRACT') loadHrpfMyContracts(); return; }
  if (view === 'ONBOARDING_QUEUE') { loadHrpfOnboardingQueue(); return; }

  // MANAGE: nút Tạo/Nhập Excel cần hrProfileCreate; Xuất Excel + xem DANH SÁCH cần hrProfileFullView (hoặc
  // Edit/Manage/admin, xem hrpfCanFullView()) — người CHỈ có hrProfileCreate không gọi GET / được (403).
  document.getElementById('hrpfManageCreateBtn').classList.toggle('hidden', !hrpfCanCreate());
  document.getElementById('hrpfCompanyCodesBtn')?.classList.toggle('hidden', !hrpfCanEdit());
  document.getElementById('hrpfManageImportBtn').classList.toggle('hidden', !hrpfCanCreate());
  document.getElementById('hrpfManageExportBtn').classList.toggle('hidden', !hrpfCanFullView());
  // Gán Chức Vụ Hàng Loạt (10/2026) — cùng quyền "🏷️ Gán/Đổi Chức Vụ" tay ở Chi Tiết hồ sơ
  // (requireProfileEdit phía server, xem hrpfCanEdit()).
  document.getElementById('hrpfManagePositionAssignBtn').classList.toggle('hidden', !hrpfCanEdit());
  document.getElementById('hrpfLinkCheckBtn').classList.toggle('hidden', !hrpfCanEdit());
  document.getElementById('hrpfManagePositionAssignExportBtn').classList.toggle('hidden', !hrpfCanFullView());
  document.getElementById('hrpfManageFieldConfigBtn').classList.toggle('hidden', !currentUser.perms?.hrProfileManage);
  document.getElementById('hrpfSelfFieldConfigBtn').classList.toggle('hidden', !currentUser.perms?.hrProfileManage);
  document.getElementById('hrpfManageListWrap').classList.toggle('hidden', !hrpfCanFullView());
  document.getElementById('hrpfManageSearch').classList.toggle('hidden', !hrpfCanFullView());
  document.getElementById('hrpfMgFilterToggleWrap')?.classList.toggle('hidden', !hrpfCanFullView());
  document.getElementById('hrpfManageNoListMsg').classList.toggle('hidden', hrpfCanFullView());
  if (hrpfCanFullView()) {
    populateHrpfMgEmploymentTypeFilter();
    applyHrpfMgFilterPanelState();
    loadHrProfileManageList();
  }
}

// ===================== 🕐 Hồ Sơ Onboarding (Ảnh 2, 9/2026, theo yêu cầu người dùng; cập nhật 10/2026) =====================
// "Hàng đợi" hồ sơ nháp vừa đặt chỗ lúc tạo Onboarding — PENDING (chờ HR "Xác Nhận"), CANCELLED (đã
// "Hủy", coi như không tuyển) hoặc CONFIRMED (đã "Xác Nhận", coi như đã nhận việc) — CẢ 3 trạng thái đều
// GIỮ LẠI ở đây để phục vụ báo cáo đầy đủ (CONFIRMED đồng thời cũng tự hiện ở "Quản Lý Hồ Sơ", xem GET
// /api/hr-profile). Luôn hiện MỚI TẠO TRƯỚC (server đã sort sẵn theo createdAt giảm dần, xem GET
// /api/hr-profile/onboarding-queue). Gác riêng hrOnboardingManage — KHÔNG dùng
// hrProfileManage/hrProfileFullView.
let _hrpfOnboardingQueueList = [];
const HRPF_ONBOARDING_QUEUE_BADGES = {
  PENDING: '<span class="px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded text-[10px] font-bold">⏳ Chờ xác nhận</span>',
  CANCELLED: '<span class="px-1.5 py-0.5 bg-red-100 text-red-800 rounded text-[10px] font-bold">🚫 Đã hủy</span>',
  CONFIRMED: '<span class="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px] font-bold">✅ Đã nhận việc</span>'
};
async function loadHrpfOnboardingQueue() {
  if (!hrpfCanManageOnboarding()) return;
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/onboarding-queue');
    _hrpfOnboardingQueueList = data.profiles || [];
    renderHrpfOnboardingQueueList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
function renderHrpfOnboardingQueueList() {
  const pendingCount = _hrpfOnboardingQueueList.filter(p => p.onboardingQueueStatus === 'PENDING').length;
  const badge = document.getElementById('hrpfOnboardingQueueBadge');
  if (badge) {
    badge.textContent = String(pendingCount);
    badge.classList.toggle('hidden', pendingCount === 0);
  }
  const tbody = document.getElementById('hrpfOnboardingQueueTableBody');
  document.getElementById('hrpfOnboardingQueueEmpty').classList.toggle('hidden', _hrpfOnboardingQueueList.length > 0);
  tbody.innerHTML = sortByCreatedAtDesc(_hrpfOnboardingQueueList).map(p => {
    const idn = hrpfIdentitySnapshot(p);
    const isPending = p.onboardingQueueStatus === 'PENDING';
    const isConfirmed = p.onboardingQueueStatus === 'CONFIRMED';
    // actionCell (10/2026): 3 trạng thái riêng — PENDING còn 2 nút Hủy/Xác Nhận; CANCELLED/CONFIRMED đều
    // đã "chốt" (không còn nút hành động) nhưng CONFIRMED thêm 1 link mở thẳng hồ sơ đang nằm ở "Quản Lý
    // Hồ Sơ" (tiện HR vừa Xác Nhận xong muốn vào sửa tiếp ngay, không phải tự đi tìm lại).
    let actionCell;
    if (isPending) {
      actionCell = `<button type="button" data-op="hrpfCancelOnboardingQueue" data-arg0="${escapeHtml(p.employeeCode)}" class="px-2 py-1 rounded text-[11px] font-bold bg-red-600 text-white hover:bg-red-700">✖ Hủy</button>
        <button type="button" data-op="openHrpfDetailModal" data-arg0="${escapeHtml(p.employeeCode)}" data-arg1="false" class="px-2 py-1 rounded text-[11px] font-bold bg-teal-700 text-white hover:bg-teal-800">✅ Xác Nhận</button>`;
    } else if (isConfirmed) {
      actionCell = `<button type="button" data-op="openHrpfDetailModal" data-arg0="${escapeHtml(p.employeeCode)}" data-arg1="false" class="px-2 py-1 rounded text-[11px] font-bold bg-gray-500 text-white hover:bg-gray-600">👤 Xem Hồ Sơ</button>`;
    } else {
      actionCell = '<span class="text-[11px] text-gray-400 italic">Không tuyển — lưu để báo cáo</span>';
    }
    return `<tr class="border-t hover:bg-gray-50">
      <td class="p-2 font-mono">${escapeHtml(p.employeeCode)}</td>
      <td class="p-2">${escapeHtml(idn.fullName || '(chưa rõ)')}</td>
      <td class="p-2">${escapeHtml(idn.dept)}${idn.jobTitle ? ' — ' + escapeHtml(idn.jobTitle) : ''}</td>
      <td class="p-2 text-gray-500">${escapeHtml(p.createdAt || '')}</td>
      <td class="p-2">${HRPF_ONBOARDING_QUEUE_BADGES[p.onboardingQueueStatus] || p.onboardingQueueStatus}
        ${!isPending && !isConfirmed && p.onboardingQueueCancelReason ? `<div class="text-[11px] text-gray-500 mt-0.5">Lý do: ${escapeHtml(p.onboardingQueueCancelReason)}</div>` : ''}</td>
      <td class="p-2 space-x-1 whitespace-nowrap">${actionCell}</td>
    </tr>`;
  }).join('');
}
// exportHrpfOnboardingQueueExcel() (10/2026, theo yêu cầu người dùng — tab "🕐 Hồ Sơ Onboarding" CHỈ cần
// Xuất Excel, không cần Tải Mẫu/Nhập, khác hẳn "Quản Lý Hồ Sơ" đã có đủ 3 nút) — xuất ĐÚNG danh sách
// đang hiện trên màn (_hrpfOnboardingQueueList, đã nạp qua loadHrpfOnboardingQueue()). Dùng ĐÚNG route
// dùng chung POST /api/admin/export-xlsx qua downloadXlsxFromServer() (không viết route riêng, không
// đọc thêm gì từ CSDL — cùng khuôn exportBudgetLineExcel()/exportHrProcessExcel()).
function exportHrpfOnboardingQueueExcel() {
  if (!_hrpfOnboardingQueueList.length) return alert('Chưa có hồ sơ nào trong hàng đợi Onboarding để xuất.');
  const columns = [
    { header: 'Mã Nhân Viên', key: 'employeeCode', width: 16 }, { header: 'Họ Và Tên', key: 'fullName', width: 24 },
    { header: 'Phòng Ban', key: 'dept', width: 20 }, { header: 'Chức Danh', key: 'jobTitle', width: 20 },
    { header: 'Ngày Tạo', key: 'createdAt', width: 18 }, { header: 'Trạng Thái', key: 'statusLabel', width: 16 },
    { header: 'Lý Do Hủy', key: 'cancelReason', width: 26 }
  ];
  const STATUS_LABELS = { PENDING: 'Chờ xác nhận', CANCELLED: 'Đã hủy', CONFIRMED: 'Đã nhận việc' };
  const rows = _hrpfOnboardingQueueList.map(p => {
    const idn = hrpfIdentitySnapshot(p);
    return {
      employeeCode: p.employeeCode, fullName: idn.fullName || '', dept: idn.dept || '', jobTitle: idn.jobTitle || '',
      createdAt: p.createdAt || '', statusLabel: STATUS_LABELS[p.onboardingQueueStatus] || p.onboardingQueueStatus,
      cancelReason: p.onboardingQueueCancelReason || ''
    };
  });
  downloadXlsxFromServer('Ho_So_Onboarding.xlsx', 'Hồ Sơ Onboarding', columns, rows);
}
async function hrpfCancelOnboardingQueue(employeeCode) {
  const reason = prompt('Lý do không tuyển ứng viên này (hồ sơ sẽ ở lại đây với trạng thái "Đã hủy"):');
  if (reason == null) return;
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do hủy!');
  try {
    await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(employeeCode)}/onboarding-queue/cancel`, { reason: reason.trim() });
    alert('✅ Đã hủy — hồ sơ vẫn ở lại đây với trạng thái "Đã hủy" để phục vụ báo cáo sau này.');
    loadHrpfOnboardingQueue();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Hồ Sơ Của Tôi =====================
PANE_GROUPS.hrpfMe = {
  barId: 'hrpfMePaneBar', rootId: 'hrpfViewMe', tab: () => 'ME', panes: { ME: [['INFO', '👤 Thông Tin'], ['CONTRACT', '📄 Hợp Đồng Của Tôi']] },
  showing: () => (document.querySelector('#hrpfViewMe > [data-pane="CONTRACT"]').style.display === 'none' ? 'INFO' : 'CONTRACT'), onShow: { CONTRACT: () => loadHrpfMyContracts() }
};
// 📄 Hợp Đồng Của Tôi (v33.27): chỉ xem, máy chủ trả bản gọn (GET /api/hr-profile/my-contracts).
// Khoá mã PIN cá nhân (core-hrpin.js) cho cả khung Hồ Sơ Của Tôi: thông tin, hợp đồng, hồ sơ nhân viên dưới quyền.
let hrpfUnsavedMe = null; // bấm Lưu đúng lúc bị khoá: giữ lại, nhập mã xong thì gửi tiếp
function wipeHrpfMe() {
  hrpfUnsavedMe = null; _hrpfMyProfile = null; hrpfMyContractsSeq++;
  for (const id of ['hrpfMeContainer', 'hrpfMyContracts', 'hrpfSubordinateResult']) document.getElementById(id).innerHTML = '';
}
const ensureHrpfPin = () => ensureHrPin('hrpfViewMe', 'Hồ sơ của tôi', () => { loadHrpfMyProfile(); if (PANE_GROUPS.hrpfMe.showing() === 'CONTRACT') loadHrpfMyContracts(); }, wipeHrpfMe);
let hrpfMyContractsSeq = 0;
async function loadHrpfMyContracts() {
  if (!(await ensureHrpfPin())) return;
  const seq = ++hrpfMyContractsSeq, el = document.getElementById('hrpfMyContracts'); el.innerHTML = '<p class="text-gray-600">⏳ Đang tải...</p>';
  try { const { contracts } = await hrProfileApiCall('GET', '/api/hr-profile/my-contracts'); if (seq === hrpfMyContractsSeq) el.innerHTML = hrpfMyContractsHTML(contracts); } catch (err) { if (seq === hrpfMyContractsSeq) el.innerHTML = `<p class="text-red-700 font-semibold">⛔ ${escapeHtml(err.message)}</p>`; }
}
function hrpfMyContractsHTML(list) {
  if (!list.length) return '<p class="text-gray-700">Chưa có hợp đồng nào của bạn trên hệ thống. Cần thì hỏi Nhân Sự.</p>';
  const day = (d) => (d ? formatDateVN(d) : ''), chips = { ACTIVE: ['bg-green-100 text-green-800', 'Đang hiệu lực'], EXPIRED: ['bg-gray-200 text-gray-700', 'Hết hạn'], TERMINATED: ['bg-gray-200 text-gray-700', 'Đã chấm dứt'], SUPERSEDED: ['bg-gray-200 text-gray-700', 'Đã thay thế'] }, field = (l, v) => `<div><span class="text-gray-600">${l}:</span> <b>${v}</b></div>`;
  const file = (o, code) => (o.fileUrl ? `<a href="${attachmentDownloadUrl(o.fileUrl, null, o.fileName, code)}" target="_blank" class="text-teal-700 font-semibold underline break-all">📎 ${escapeHtml(o.fileName || 'Tải tệp')}</a>` : '');
  const card = (c) => `<section class="border rounded-lg p-3 space-y-2"><div class="flex flex-wrap items-center justify-between gap-2"><b class="font-mono">${escapeHtml(c.code || '')}</b><span class="${(chips[c.status] || chips.EXPIRED)[0]} rounded-full px-2.5 py-0.5 text-xs font-bold">${(chips[c.status] || ['', escapeHtml(c.status)])[1]}</span></div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1">${field('Loại hợp đồng', escapeHtml(c.typeLabel || laborContractTypeLabel(c.contractType)))}${field('Hiệu lực', `${day(c.startDate) || '(chưa rõ)'} đến ${day(c.status === 'TERMINATED' && c.terminationDate || c.endDate) || 'khi có thay đổi (vô thời hạn)'}`)}${c.status === 'ACTIVE' && currentUser.jobTitle ? field('Chức danh', escapeHtml(currentUser.jobTitle)) : ''}${field('Lương cơ bản', c.baseSalary != null ? `${formatMoneyDisplay(c.baseSalary)}đ` : '(chưa ghi)')}</div>${file(c, c.code) || '<span class="text-gray-600">Chưa có tệp hợp đồng.</span>'}
    ${c.amendments.length ? `<div><div class="font-bold mt-1 mb-1">Phụ lục, thay đổi</div>${c.amendments.slice().sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate))).map(a => `<div class="border-t py-1.5"><b>${escapeHtml(a.amendmentType || '')}</b>${a.oldValue || a.newValue ? `: ${escapeHtml(a.oldValue || '(trống)')} thành ${escapeHtml(a.newValue || '(trống)')}` : ''}<div class="text-gray-600">Hiệu lực ${day(a.effectiveDate)}</div>${file(a, c.code)}</div>`).join('')}</div>` : ''}</section>`;
  const now = list.filter(c => c.status === 'ACTIVE'), old = list.filter(c => c.status !== 'ACTIVE');
  return `${now.map(card).join('') || '<p class="text-gray-700">Hiện không có hợp đồng nào đang hiệu lực.</p>'}${old.length ? `<div class="space-y-2"><h4 class="font-bold">Hợp đồng trước đây</h4>${old.map(card).join('')}</div>` : ''}<p class="bg-blue-50 border border-blue-200 text-blue-900 rounded p-2">Chỉ xem. Thông tin sai thì báo Nhân Sự.</p>`;
}
async function loadHrpfMyProfile() {
  if (!(await ensureHrpfPin())) return;
  const unsaved = hrpfUnsavedMe; hrpfUnsavedMe = null;
  if (unsaved && Date.now() - unsaved.at < 5 * 60000) return saveHrpfMyProfile(unsaved.payload);
  if (unsaved) alert('⚠️ Phần sửa hồ sơ lúc trước chưa được lưu vì đã khoá quá lâu. Vui lòng nhập lại.');
  const epoch = hrPin.epoch, notFoundBox = document.getElementById('hrpfMeNotFound');
  const container = document.getElementById('hrpfMeContainer');
  notFoundBox.classList.add('hidden');
  container.classList.add('hidden');
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/me');
    if (epoch !== hrPin.epoch) return; // đã khoá trong lúc chờ
    _hrpfMyProfile = data.profile;
    _hrpfMySelfVisibleFields = data.selfVisibleFields || [];
    container.innerHTML = renderHrpfProfileForm(_hrpfMyProfile, { scope: 'ME', selfVisibleFields: _hrpfMySelfVisibleFields });
    container.classList.remove('hidden');
  } catch (err) {
    if (err.code === 'HR_PIN' || epoch !== hrPin.epoch) return;
    notFoundBox.textContent = '⛔ ' + err.message;
    notFoundBox.classList.remove('hidden');
  }
}

async function saveHrpfMyProfile(unsaved) {
  const again = unsaved && typeof unsaved === 'object', payload = again ? unsaved : collectHrpfProfileFormValues('ME'), epoch = hrPin.epoch, who = currentUser.username;
  try {
    const data = await hrProfileApiCall('PATCH', '/api/hr-profile/me', payload);
    if (currentUser?.username !== who) return;
    const said = data.dependentsSent ? '✅ Đã lưu. Danh sách người phụ thuộc đã gửi Nhân Sự xác nhận.' : '✅ Đã lưu Hồ Sơ Nhân Sự của bạn.';
    if (epoch !== hrPin.epoch) return alert(said); // khoá trong lúc chờ: báo đã lưu, không vẽ lại hồ sơ
    _hrpfMyProfile = data.profile;
    _hrpfMySelfVisibleFields = data.selfVisibleFields || [];
    alert(said);
    document.getElementById('hrpfMeContainer').innerHTML = renderHrpfProfileForm(_hrpfMyProfile, { scope: 'ME', selfVisibleFields: _hrpfMySelfVisibleFields });
  } catch (err) {
    if (err.code === 'HR_PIN') { if (currentUser?.username === who) hrpfUnsavedMe = { payload, at: Date.now() }; return; }
    if (currentUser?.username !== who) return;
    alert('⛔ ' + err.message);
    if (again && epoch === hrPin.epoch) { await loadHrpfMyProfile(); }
  }
}

// ===================== Quản Lý Hồ Sơ (HR/admin) =====================
async function loadHrProfileManageList() {
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile');
    _hrpfManageList = data.profiles || [];
    renderHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// hrpfMgFilterPanel (MỚI, 12/2026, theo yêu cầu người dùng: "phần hồ sơ nhân sự... thêm phần tìm kiếm
// theo hình thức làm việc... căn cước công dân... khoảng ngày vào làm việc") — panel RIÊNG cho 3 trường
// mới, tách khỏi ô tìm-kiếm-theo-từ-khoá #hrpfManageSearch đã có sẵn (1 ô đơn lẻ, được miễn nút thu gọn
// riêng theo đúng ngoại lệ CLAUDE.md) — mặc định THU GỌN, bấm nút để mở ra, cùng khuôn
// shelfRecordRecentFilterPanel (module-vanhanh.js).
let _hrpfMgFilterCollapsed = true;
function applyHrpfMgFilterPanelState() {
  const panel = document.getElementById('hrpfMgFilterPanel');
  const btn = document.getElementById('btnToggleHrpfMgFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _hrpfMgFilterCollapsed);
  if (btn) btn.textContent = _hrpfMgFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleHrpfMgFilterPanel() {
  _hrpfMgFilterCollapsed = !_hrpfMgFilterCollapsed;
  applyHrpfMgFilterPanelState();
}
// hrpfMgResolveJoinDate() — ĐÚNG khuôn hrpfResolveTenureBaseDate() (định nghĩa dưới xa trong file, cho
// màn Chi Tiết) nhưng nhận thẳng 1 dòng _hrpfManageList (field tên giống hệt profile đầy đủ, đã bổ sung
// ở stripForList() — routes/employeeProfile.js) thay vì gọi lại hàm đó (tránh phụ thuộc thứ tự khai báo
// function trong file, dù hoisting JS vẫn cho phép gọi trước — viết tách riêng cho rõ ràng "đây là bản
// cho DANH SÁCH NHẸ, không phải hồ sơ đầy đủ").
function hrpfMgResolveJoinDate(row) {
  if (row.tenureBaseDate) return row.tenureBaseDate;
  if (row.joinDateAtPredecessorUnit) return row.joinDateAtPredecessorUnit;
  if (row.joinDateAtHcrc) return row.joinDateAtHcrc;
  const u = row.username ? (DB.users || []).find(x => x.username === row.username) : null;
  return u?.startDate || null;
}
function populateHrpfMgEmploymentTypeFilter() {
  const sel = document.getElementById('hrpfMgFilterEmploymentType');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">-- Tất cả --</option>' +
    (DB.employmentTypes || []).map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  sel.value = cur;
}
function renderHrProfileManageList() {
  const kwInputEl = document.getElementById('hrpfManageSearch');
  const kw = (kwInputEl?.value || '').trim();
  const employmentTypeFilter = document.getElementById('hrpfMgFilterEmploymentType')?.value || '';
  const nationalIdFilter = (document.getElementById('hrpfMgFilterNationalId')?.value || '').trim();
  const joinFrom = document.getElementById('hrpfMgFilterJoinFrom')?.value || '';
  const joinTo = document.getElementById('hrpfMgFilterJoinTo')?.value || '';
  // "Lọc hồ sơ thiếu Chức Danh/Phòng Ban" (12/2026) — xem chú thích đầy đủ tại khối checkbox tương ứng
  // ở hrProfileSection.html. Gộp OR: tick cả 2 thì hiện hồ sơ thiếu BẤT KỲ mục nào trong 2.
  const missingJobTitle = !!document.getElementById('hrpfMgFilterMissingJobTitle')?.checked;
  const missingDept = !!document.getElementById('hrpfMgFilterMissingDept')?.checked;
  const anyMissingFilterActive = missingJobTitle || missingDept;
  const rows = _hrpfManageList.filter(p => {
    const idn = hrpfIdentitySnapshot(p);
    if (kw) {
      if (!matchesAnyKeyword([p.employeeCode, p.username, idn.fullName, idn.dept, idn.jobTitle], kwInputEl?._multiKeywords, kw)) return false;
    }
    if (employmentTypeFilter && p.employmentType !== employmentTypeFilter) return false;
    if (nationalIdFilter && !String(p.nationalId || '').toLowerCase().includes(nationalIdFilter.toLowerCase())) return false;
    if (joinFrom || joinTo) {
      const joinDate = hrpfMgResolveJoinDate(p);
      if (!joinDate) return false;
      if (joinFrom && joinDate < joinFrom) return false;
      if (joinTo && joinDate > joinTo) return false;
    }
    if (anyMissingFilterActive) {
      const matchesMissing = (missingJobTitle && !String(idn.jobTitle || '').trim()) || (missingDept && !String(idn.dept || '').trim());
      if (!matchesMissing) return false;
    }
    return true;
  });
  const tbody = document.getElementById('hrpfManageTableBody');
  document.getElementById('hrpfManageEmpty').classList.toggle('hidden', rows.length > 0);
  tbody.innerHTML = sortByCreatedAtDesc(rows).map(p => {
    const idn = hrpfIdentitySnapshot(p);
    // Badge "thiếu thông tin" — CHỈ hiện đúng mục đang được tick lọc (không làm ồn bảng khi không ai lọc
    // gì cả), cùng khuôn missingBadges ở renderUsers() (module-admin-userstaging.js).
    const missingBadgesHtml = [
      missingJobTitle && !String(idn.jobTitle || '').trim() ? '💼 Thiếu Chức Danh' : null,
      missingDept && !String(idn.dept || '').trim() ? '🏢 Thiếu Phòng Ban' : null
    ].filter(Boolean).map(b => `<span class="ml-1 inline-block bg-rose-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">⚠️ ${escapeHtml(b)}</span>`).join('');
    return `<tr class="border-t hover:bg-gray-50">
      <td class="p-2 font-mono">${escapeHtml(p.employeeCode)}</td>
      <td class="p-2">${escapeHtml(idn.fullName || '(chưa rõ)')}${missingBadgesHtml}${p.dependentsPending ? '<span class="ml-1 inline-block bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded align-middle">👨‍👩‍👧 Chờ xác nhận người phụ thuộc</span>' : ''}</td>
      <td class="p-2">${escapeHtml(idn.dept)}${idn.jobTitle ? ' — ' + escapeHtml(idn.jobTitle) : ''}</td>
      <td class="p-2">${p.username ? '<span class="font-mono">' + escapeHtml(p.username) + '</span>' : '<span class="text-gray-400 italic">Chưa liên kết</span>'}</td>
      <td class="p-2">${HRPF_STATUS_BADGES[p.status] || p.status}</td>
      <td class="p-2 text-gray-500">${escapeHtml(p.updatedAt || '')}</td>
      <td class="p-2 space-x-1 whitespace-nowrap">
        <button type="button" data-op="openHrpfDetailModal" data-arg0="${escapeHtml(p.employeeCode)}" data-arg1="true" class="px-2 py-1 rounded text-[11px] font-bold bg-gray-500 text-white hover:bg-gray-600">👁️ Xem</button>
        ${hrpfCanEdit() ? `<button type="button" data-op="openHrpfDetailModal" data-arg0="${escapeHtml(p.employeeCode)}" data-arg1="false" class="px-2 py-1 rounded text-[11px] font-bold bg-teal-700 text-white hover:bg-teal-800">✏️ Sửa</button>` : ''}
        ${hrpfCanEdit() && p.onboardingQueueStatus === 'PENDING' ? `<button type="button" data-op="activateHrpfOnboardingProfile" data-arg0="${escapeHtml(p.employeeCode)}" class="px-2 py-1 rounded text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-700">🚀 Kích Hoạt</button>` : ''}
        ${!!currentUser.perms?.hrProfileManage && p.status === 'DRAFT' && p.processId == null && !p.username ? `<button type="button" data-op="deleteHrpfOrphanDraftProfile" data-arg0="${escapeHtml(p.employeeCode)}" class="px-2 py-1 rounded text-[11px] font-bold bg-rose-600 text-white hover:bg-rose-700" title="Hồ sơ Nháp đã mồ côi (không còn gắn quy trình/tài khoản nào) — có thể xoá hẳn">🗑️ Xoá</button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

let _hrpfPreviousCodes = { code: '', list: [] };
// Các mã trước đây của người này và lần tái tuyển gần nhất (v33.86).
function hrpfRehireBlock(profile) {
  const list = _hrpfPreviousCodes.code === profile.employeeCode ? _hrpfPreviousCodes.list : [], r = profile.pendingRehire || profile.rehire, e = escapeHtml, d = (x) => (x ? formatDateVN(x) : 'chưa rõ'); if (!list.length && !r && !profile.movedTo) return '';
  return `<div class="rounded-lg border border-teal-700 bg-teal-50 p-3 my-3 text-sm text-gray-900" id="hrpfRehireBlock">${profile.movedTo ? `<div>Người này nay làm việc với mã <button type="button" data-op="openHrpfDetailModal" data-arg0="${e(profile.movedTo)}" data-arg1="true" class="font-bold text-teal-800 underline">${e(profile.movedTo)}</button></div>` : ''}${r ? `<div><b>${profile.pendingRehire ? 'Đang chờ tái tuyển' : 'Tái tuyển'}</b>: vào làm lại ${d(r.startDate)}${r.legalEntity ? `, ${e(r.legalEntity)}` : ''}, ${r.tenure === 'CONTINUE' ? 'tính tiếp thâm niên' : 'tính lại thâm niên'} từ ${d(profile.pendingRehire ? r.tenureBaseDate : profile.tenureBaseDate || r.tenureBaseDate)}</div>` : ''}${list.map(x => `<div>Mã nhân viên trước đây: <button type="button" data-op="openHrpfDetailModal" data-arg0="${e(x.code)}" data-arg1="true" class="font-bold text-teal-800 underline">${e(x.code)}</button>${x.company ? `, ${e(x.company)}` : ''}, từ ${d(x.from)} đến ${d(x.to)}</div>`).join('')}</div>`;
}
async function openHrpfDetailModal(employeeCode, readOnlyArg) {
  // employeeCode là chuỗi HR tự gõ tự do (xem lib/employeeProfile.js đầu file) — ÉP KIỂU String() ngay
  // đây vì cspCoerceArg() (core.js) tự chuyển data-arg toàn số thành kiểu Number (VD mã "1001"), nếu
  // không mọi so sánh === với p.employeeCode (chuỗi thật) ở các hàm dưới sẽ SAI dù nhìn qua tưởng đúng.
  employeeCode = String(employeeCode);
  _hrpfManageDetailCode = employeeCode;
  _hrpfShowRelinkInput = false;
  // readOnlyArg đến từ data-arg1="true"/"false" (chuỗi, KHÔNG phải boolean thật — cspCoerceArg() chỉ tự
  // ép kiểu Number cho chuỗi toàn số, giữ nguyên "true"/"false" dạng string) — so cả 2 dạng để không lặp
  // lại đúng lớp lỗi setAllPermTreeNodes() từng gặp (so sánh === true với 1 string luôn false).
  _hrpfManageDetailReadOnly = (readOnlyArg === true || readOnlyArg === 'true');
  try {
    const data = await hrProfileApiCall('GET', `/api/hr-profile/by-code/${encodeURIComponent(employeeCode)}`);
    _hrpfManageDetailProfile = data.profile; _hrpfPreviousCodes = { code: data.profile.employeeCode, list: data.previousCodes || [] };
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    document.getElementById('hrpfDetailModalTitle').textContent = _hrpfManageDetailReadOnly ? '👁️ Hồ Sơ Nhân Sự (chỉ xem)' : '✏️ Hồ Sơ Nhân Sự (đang sửa)';
    document.getElementById('hrpfDetailModal').classList.remove('hidden');
    loadHrpfHistory(employeeCode);
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
function closeHrpfDetailModal() {
  document.getElementById('hrpfDetailModal').classList.add('hidden');
  _hrpfManageDetailReadOnly = false;
  _hrpfManageDetailCode = null;
  _hrpfManageDetailProfile = null;
}

async function saveHrpfManageProfile() {
  if (!_hrpfManageDetailCode) return;
  const payload = collectHrpfProfileFormValues('MANAGE');
  // (11/2026, theo yêu cầu người dùng — "khi sửa hiện lên có active hồ sơ không, nếu ấn không active thì
  // chỉ lưu hồ sơ, chờ đến khi active, nhân sự có thể tự active ở danh sách quản lý hồ sơ"): hồ sơ đang
  // PENDING (chưa qua "Xác Nhận" Onboarding) — Lưu thành công TỪ TRƯỚC TỚI NAY luôn tự Kích Hoạt (chuyển
  // CONFIRMED+ACTIVE) ngay trong cùng request (xem routes/employeeProfile.js PATCH /by-code). Giờ hỏi rõ
  // actor muốn Kích Hoạt NGAY hay CHỈ LƯU (giữ PENDING, sửa tiếp được sau, HR tự Kích Hoạt sau ở danh sách
  // Quản Lý Hồ Sơ — xem activateHrpfOnboardingProfile()) — dùng confirm() nhị phân, cùng khuôn
  // toggleHrpfManualStatus() ngay phía trên đang dùng cho 1 quyết định nhị phân tương tự trong chính file
  // này. Hồ sơ KHÔNG PENDING thì không hỏi gì, lưu bình thường như cũ.
  if (_hrpfManageDetailProfile && _hrpfManageDetailProfile.onboardingQueueStatus === 'PENDING') {
    const activateNow = confirm(
      'Hồ sơ này đang ở trạng thái CHỜ KÍCH HOẠT (Onboarding).\n\n' +
      'Nhấn OK để LƯU & KÍCH HOẠT NGAY — hồ sơ chuyển sang Quản Lý Hồ Sơ chính thức, SẼ KHÔNG sửa tiếp được qua đây nữa (chỉ Nhân Sự có quyền Hồ Sơ Nhân Sự mới sửa tiếp được).\n\n' +
      'Nhấn Hủy để CHỈ LƯU (chưa Kích Hoạt) — hồ sơ vẫn ở hàng đợi, sửa tiếp được sau, chờ Nhân Sự tự Kích Hoạt khi sẵn sàng.'
    );
    payload.activateOnboarding = activateNow;
  }
  try {
    const data = await hrProfileApiCall('PATCH', `/api/hr-profile/by-code/${encodeURIComponent(_hrpfManageDetailCode)}`, payload);
    alert('✅ Đã lưu Hồ Sơ Nhân Sự.' + (data?.positionWarning ? `\n⚠️ ${data.positionWarning}` : ''));
    _hrpfManageDetailProfile = data.profile;
    if (payload.fullName) { const u = (DB.users || []).find(x => x.username === data.profile?.username); if (u && !personName(u.name, u.username, data.profile.employeeCode)) u.name = payload.fullName; }
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    // Ảnh 2: lưu thành công có thể chính là hành động "Xác Nhận" (hồ sơ vừa tốt nghiệp khỏi hàng đợi
    // Onboarding) — chỉ gọi ĐÚNG list mà actor thật sự có quyền gọi (người CHỈ có hrOnboardingManage KHÔNG
    // gọi được GET /api/hr-profile chung, 403), tránh alert lỗi giả sau 1 lượt lưu vừa thành công.
    if (hrpfCanFullView()) loadHrProfileManageList();
    if (hrpfCanManageOnboarding()) loadHrpfOnboardingQueue();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// activateHrpfOnboardingProfile() — (11/2026, theo yêu cầu người dùng) nút "🚀 Kích Hoạt" ở danh sách
// Quản Lý Hồ Sơ chính, CHỈ hiện cho HR thật (hrpfCanEdit(), mirror đúng canEditProfiles() server) — kích
// hoạt NGAY 1 hồ sơ PENDING (đã Lưu-nhưng-chưa-Kích-Hoạt) mà KHÔNG cần mở đúng tab "🕐 Hồ Sơ Onboarding".
async function activateHrpfOnboardingProfile(employeeCode) {
  employeeCode = String(employeeCode);
  if (!confirm('Kích hoạt (Active) hồ sơ nhân viên này? Sau khi Kích Hoạt, hồ sơ chuyển hẳn sang Quản Lý Hồ Sơ chính thức.')) return;
  try {
    const data = await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(employeeCode)}/activate-onboarding`, {});
    alert('✅ Đã kích hoạt hồ sơ!' + (data?.positionWarning ? `\n⚠️ ${data.positionWarning}` : ''));
    loadHrProfileManageList();
    if (hrpfCanManageOnboarding()) loadHrpfOnboardingQueue();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// deleteHrpfOrphanDraftProfile() — "🗑️ Xoá" ở danh sách Quản Lý Hồ Sơ (12/2026, theo yêu cầu người dùng
// — hồ sơ Nháp "mồ côi" còn sót lại sau khi đổi Mã Nhân Viên nhiều lần để xử lý sự cố trùng mã, hiện
// "(chưa rõ)" + Phòng Ban trống, trước đây không có cách nào xoá). Server tự kiểm tra lại đủ 3 điều kiện
// an toàn (còn DRAFT, không gắn processId, chưa liên kết tài khoản) — nút chỉ hiện khi client ĐÃ thấy đủ
// 3 điều kiện đó (xem renderHrProfileManageList()), nhưng vẫn luôn để server tự xác nhận lại (Zero-Trust).
async function deleteHrpfOrphanDraftProfile(employeeCode) {
  employeeCode = String(employeeCode);
  if (!confirm(`Xoá hẳn hồ sơ Nháp mồ côi [${employeeCode}]? Hồ sơ này không còn gắn quy trình Onboarding/tài khoản nào — xoá xong KHÔNG hoàn tác được.`)) return;
  try {
    await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(employeeCode)}/delete-orphan`, {});
    alert('✅ Đã xoá hồ sơ Nháp mồ côi.');
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

async function toggleHrpfManualStatus() {
  if (!_hrpfManageDetailCode) return;
  const row = _hrpfManageList.find(p => p.employeeCode === _hrpfManageDetailCode);
  if (!row) return;
  const next = row.status === 'ON_LEAVE' ? 'ACTIVE' : 'ON_LEAVE';
  if (!confirm(next === 'ON_LEAVE' ? 'Chuyển hồ sơ này sang "Nghỉ dài hạn"?' : 'Chuyển hồ sơ này về "Đang làm việc"?')) return;
  try {
    const data = await hrProfileApiCall('PATCH', `/api/hr-profile/by-code/${encodeURIComponent(_hrpfManageDetailCode)}/status`, { status: next });
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// "Liên Kết Tài Khoản VPDT" — dùng chung #systemUsersDatalist (đã nạp sẵn ở populateSystemUsersDatalist(),
// module-bienbanhop.js) đúng khuôn nhiều nơi khác trong app, KHÔNG dựng datalist riêng.
function resolveHrpfLinkAccountInput(rawValue) {
  const m = (rawValue || '').match(/^(.*) — .*\(([^()]+)\)$/);
  const username = m ? m[2].trim() : '';
  document.getElementById('hrpfLinkAccountUsername').value = username;
}
async function confirmHrpfLinkAccount() {
  if (!_hrpfManageDetailCode) return;
  const username = document.getElementById('hrpfLinkAccountUsername')?.value || '';
  if (!username) return alert('⛔ Vui lòng gõ và chọn đúng 1 tài khoản VPDT từ gợi ý.');
  try {
    const data = await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(_hrpfManageDetailCode)}/link-account`, { username });
    alert('✅ Đã liên kết tài khoản VPDT với hồ sơ này.');
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): hồ sơ ĐÃ liên kết tài khoản trước đây không có cách nào
// đổi lại — cần khi nhân viên tái tuyển (mục "🔍 Kiểm Tra Nhân Sự Cũ" bên dưới) với 1 tài khoản VPDT
// MỚI (tài khoản cũ đã khoá/xoá khi nghỉ việc). Nút "🔁 Đổi tài khoản liên kết" mở ẩn ô nhập (thu gọn
// mặc định để không làm rối giao diện — phần lớn hồ sơ không cần thao tác này).
let _hrpfShowRelinkInput = false;
function toggleHrpfRelinkAccountInput() {
  _hrpfShowRelinkInput = !_hrpfShowRelinkInput;
  const row = _hrpfManageList.find(p => p.employeeCode === _hrpfManageDetailCode);
  if (row) document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(row, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
}
function resolveHrpfRelinkAccountInput(rawValue) {
  const m = (rawValue || '').match(/^(.*) — .*\(([^()]+)\)$/);
  const username = m ? m[2].trim() : '';
  document.getElementById('hrpfRelinkAccountUsername').value = username;
}
async function confirmHrpfRelinkAccount() {
  if (!_hrpfManageDetailCode) return;
  const username = document.getElementById('hrpfRelinkAccountUsername')?.value || '';
  if (!username) return alert('⛔ Vui lòng gõ và chọn đúng 1 tài khoản VPDT từ gợi ý.');
  if (!confirm(`Đổi tài khoản liên kết của hồ sơ này sang "${username}"? Tài khoản cũ sẽ KHÔNG còn xem/sửa được hồ sơ này nữa.`)) return;
  try {
    const data = await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(_hrpfManageDetailCode)}/relink-account`, { username });
    alert('✅ Đã đổi tài khoản liên kết.');
    _hrpfShowRelinkInput = false;
    document.getElementById('hrpfDetailBody').innerHTML = renderHrpfProfileForm(data.profile, { scope: 'MANAGE', readOnly: _hrpfManageDetailReadOnly });
    hrpfPopulateDisciplinaryTypeDatalists();
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Tạo Hồ Sơ Nhân Sự Mới (thủ công, cho nhân viên CŨ chưa qua Onboarding) =====================
function openHrpfCreateModal() {
  document.getElementById('hrpfCreateModal').querySelectorAll('input, select').forEach(el => { el.value = ''; });
  closeHrpfRehirePanel();
  document.getElementById('hrpfCreateModal').classList.remove('hidden');
}
function closeHrpfCreateModal() {
  document.getElementById('hrpfCreateModal').classList.add('hidden');
}

// ===================== "🔍 Kiểm Tra Nhân Sự Cũ" — Tái Tuyển (9/2026, theo yêu cầu người dùng) =====================
// Tìm hồ sơ ĐÃ NGHỈ VIỆC theo CCCD/Ngày sinh trước khi tạo hồ sơ mới, tránh 1 người bị tạo trùng 2 hồ sơ.
// Xác nhận xong -> gọi thẳng POST .../rehire (không đi qua createManualProfile/submitHrpfCreateProfile ở
// trên, vì đây là kích hoạt lại hồ sơ CÓ SẴN, không phải tạo mới — xem reactivateForRehire() ở server).
let _hrpfRehireCandidates = [];
function toggleHrpfRehirePanel() {
  const panel = document.getElementById('hrpfRehirePanel');
  if (!panel) return;
  panel.classList.toggle('hidden');
}
function closeHrpfRehirePanel() {
  document.getElementById('hrpfRehirePanel')?.classList.add('hidden');
  document.getElementById('hrpfRehireResultsWrap')?.classList.add('hidden');
  _hrpfRehireCandidates = [];
}
async function searchHrpfInactiveForRehire() {
  const nationalId = (document.getElementById('hrpfRehireNationalId')?.value || '').trim();
  const dateOfBirth = document.getElementById('hrpfRehireDateOfBirth')?.value || '';
  if (!nationalId && !dateOfBirth) return alert('⛔ Vui lòng nhập Số CCCD/CMND hoặc Ngày sinh để tìm.');
  const qs = new URLSearchParams();
  if (nationalId) qs.set('nationalId', nationalId);
  if (dateOfBirth) qs.set('dateOfBirth', dateOfBirth);
  try {
    const data = await hrProfileApiCall('GET', `/api/hr-profile/search-inactive?${qs.toString()}`);
    _hrpfRehireCandidates = data.results || [];
    renderHrpfRehireResults();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}
function renderHrpfRehireResults() {
  const wrap = document.getElementById('hrpfRehireResultsWrap');
  if (!wrap) return;
  wrap.innerHTML = _hrpfRehireCandidates.length
    ? _hrpfRehireCandidates.map(p => `
        <div class="border rounded p-2 flex items-start justify-between gap-2 bg-white">
          <div>
            <div class="font-bold text-sm">${escapeHtml(p.fullName || '(chưa rõ tên)')} <span class="text-gray-400 font-normal">— ${escapeHtml(p.employeeCode)}</span></div>
            <div class="text-[11px] text-gray-500">${escapeHtml(p.positionLabel || p.jobTitle || '')}${p.dept ? ' · ' + escapeHtml(p.dept) : ''}</div>
            <div class="text-[11px] text-red-600 mt-0.5">🚪 Đã nghỉ việc — cập nhật lần cuối ${escapeHtml(p.updatedAt || '')}</div>
          </div>
          <button type="button" data-op="startHrpfRehire" data-arg0="${escapeHtml(p.employeeCode)}" class="px-2 py-1.5 rounded text-[11px] font-bold bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap">↩️ Tái sử dụng hồ sơ</button>
        </div>
      `).join('')
    : '<p class="text-xs text-gray-400 italic p-2">Không tìm thấy hồ sơ đã nghỉ việc nào khớp — có thể tạo hồ sơ mới bình thường bên dưới.</p>';
  wrap.classList.remove('hidden');
}
function startHrpfRehire(employeeCode) {
  hrpfRehire(String(employeeCode), document.getElementById('hrpfRehireNationalId').value.trim(), document.getElementById('hrpfRehireDateOfBirth').value);
}
// Hai câu hỏi bắt buộc nằm ở hộp thoại chung (module-taituyen.js); chọn xong thì tái tuyển ngay.
function hrpfRehire(code, nationalId, dateOfBirth, intro) {
  return openRehire({ code, nationalId, dateOfBirth, intro, onDone: async (c) => {
    const { accountNote, profile } = await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(code)}/rehire`, { newStartDate: c.startDate, company: c.company, legalEntity: c.legalEntity, tenure: c.tenure });
    closeRehire(); closeHrpfCreateModal(); loadHrProfileManageList();
    alert(`✅ Đã tái tuyển ${code}${profile.employeeCode !== code ? `, mã mới ${profile.employeeCode}` : ''}.${accountNote ? `\n\n${accountNote}` : ''}\n\nNhớ lập hợp đồng lao động mới với ngày hiệu lực ${formatDateVN(c.startDate)}.`);
  } });
}
// Cùng khuôn resolveHrpfLinkAccountInput() ở trên — dùng chung #systemUsersDatalist.
function resolveHrpfCreateUsernameInput(rawValue) {
  const m = (rawValue || '').match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('hrpfCF_username').value = m ? m[2].trim() : '';
}
async function submitHrpfCreateProfile() {
  const val = (id) => document.getElementById(id)?.value || null;
  // Mã Nhân Viên (9/2026, theo yêu cầu người dùng): TUỲ CHỌN từ nay — để trống thì server tự sinh
  // (tiền tố "BL" + số tuần tự, xem employeeProfile.generateEmployeeCode() ở lib/employeeProfile.js),
  // gõ tay vẫn được (hồ sơ nhân viên đã có mã theo hệ thống cũ) — không còn chặn ở client nữa.
  const employeeCode = (val('hrpfCF_employeeCode') || '').trim() || null;
  const payload = {
    employeeCode, fullName: (val('hrpfCF_fullName') || '').trim() || null, username: val('hrpfCF_username'), positionKey: val('hrpfCF_positionKey'),
    dateOfBirth: val('hrpfCF_dateOfBirth'), gender: val('hrpfCF_gender'),
    nationalId: val('hrpfCF_nationalId'), permanentAddress: val('hrpfCF_permanentAddress'),
    nationalIdIssueDate: val('hrpfCF_nationalIdIssueDate'), nationalIdIssuePlace: val('hrpfCF_nationalIdIssuePlace'),
    employmentType: val('hrpfCF_employmentType'), workSchedule: val('hrpfCF_workSchedule'),
    currentAddress: val('hrpfCF_currentAddress'), personalEmail: val('hrpfCF_personalEmail'),
    emergencyContactName: val('hrpfCF_emergencyContactName'), emergencyContactPhone: val('hrpfCF_emergencyContactPhone'),
    emergencyContactRelationship: val('hrpfCF_emergencyContactRelationship'),
    bankAccountNo: val('hrpfCF_bankAccountNo'), bankName: val('hrpfCF_bankName'),
    bankAccountHolderName: val('hrpfCF_bankAccountHolderName'),
    socialInsuranceNo: val('hrpfCF_socialInsuranceNo'), taxCode: val('hrpfCF_taxCode')
  };
  try {
    await hrProfileApiCall('POST', '/api/hr-profile', payload);
    alert('✅ Đã tạo Hồ Sơ Nhân Sự mới.');
    closeHrpfCreateModal();
    loadHrProfileManageList();
  } catch (err) {
    if (err.rehireCode) return hrpfRehire(err.rehireCode, payload.nationalId, payload.dateOfBirth, true);
    alert('⛔ ' + err.message);
  }
}

// ===================== Hồ sơ chưa liên kết tài khoản (v33.98) =====================
let hrpfLink = null;
async function openHrpfLinkCheck() { hrpfLink = { busy: true }; drawHrpfLink(); document.getElementById('hrpfLinkModal').classList.remove('hidden'); const st = hrpfLink; try { Object.assign(st, await hrProfileApiCall('GET', '/api/hr-profile/link-check')); } catch (err) { st.error = err.message; } st.busy = false; if (hrpfLink === st) drawHrpfLink(); }
function closeHrpfLinkCheck() { hrpfLink = null; document.getElementById('hrpfLinkModal').classList.add('hidden'); }
function drawHrpfLink() {
  const d = hrpfLink, row = (x, why, act) => `<tr class="border-b align-top"><td class="p-2 font-bold">${escapeHtml(x.code)}</td><td class="p-2">${escapeHtml(x.name || '(chưa có tên)')}</td><td class="p-2">${escapeHtml(x.username || '')}</td><td class="p-2">${why}</td><td class="p-2 text-right">${act}</td></tr>`, n = d.link?.length || 0, btn = document.getElementById('hrpfLinkRun');
  btn.classList.toggle('hidden', !n || d.busy); btn.textContent = `🔗 Liên Kết ${n} Hồ Sơ Khớp`;
  document.getElementById('hrpfLinkBody').innerHTML = d.busy ? '<p class="p-4 text-center text-gray-600">⏳ Đang kiểm tra...</p>' : d.error ? `<p class="text-red-700 font-bold">⛔ ${escapeHtml(d.error)}</p>` : `${d.done ? `<p class="mb-2 rounded border border-green-200 bg-green-50 p-2 font-bold text-green-800">✅ Đã liên kết ${d.done} hồ sơ${d.named ? `, điền họ tên cho ${d.named} tài khoản` : ''}.</p>` : ''}<p class="mb-2 text-gray-700">Hệ thống mỗi ngày tự liên kết hồ sơ có mã trùng tên đăng nhập. Những dòng dưới đây cần người kiểm tra. ${d.noAccount > 0 ? `Ngoài ra có ${d.noAccount} hồ sơ chưa có tài khoản nào.` : ''}</p>
    <div class="overflow-x-auto"><table class="w-full text-left"><thead><tr class="bg-gray-50 border-b">${['Mã NV', 'Họ Tên', 'Tài Khoản', 'Tình Trạng', ''].map(t => `<th class="p-2">${t}</th>`).join('')}</tr></thead><tbody>${d.link.map(x => row(x, '<span class="text-green-700 font-bold">Khớp, sẽ tự liên kết</span>', '')).join('') + d.hold.map(x => row(x, escapeHtml(x.why), `<button type="button" data-op="openHrpfFromLink" data-arg0="'${escapeHtml(x.code)}'" class="px-2 py-1 rounded font-bold bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap">Mở Hồ Sơ</button>`)).join('') || '<tr><td colspan="5" class="p-4 text-center text-gray-600">Không có hồ sơ nào cần xử lý.</td></tr>'}</tbody></table></div>`;
}
// personName(): core.js
function openHrpfFromLink(code) { closeHrpfLinkCheck(); return openHrpfDetailModal(String(code), false); }
async function runHrpfLink() {
  const st = hrpfLink; if (!st || st.busy || !confirm(`Liên kết ${st.link.length} hồ sơ với tài khoản có tên đăng nhập trùng mã nhân viên?`)) return; st.busy = true; drawHrpfLink();
  try { const d = await hrProfileApiCall('POST', '/api/hr-profile/link-check', {}); Object.assign(st, { link: [], hold: d.hold, noAccount: d.noAccount, done: d.linked.length, named: d.named }); loadHrProfileManageList(); } catch (err) { st.error = err.message; } st.busy = false; if (hrpfLink === st) drawHrpfLink();
}

// ===================== Nhập Hồ Sơ Nhân Sự Từ Excel (hàng loạt) =====================
let hrpfImportPreviewItems = [];
function openHrpfImportModal() {
  hrpfImportPreviewItems = [];
  document.getElementById('hrpfImportFileInput').value = '';
  document.getElementById('hrpfImportStatus').innerText = '';
  document.getElementById('hrpfImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrpfImportConfirmBtn').classList.add('hidden');
  document.getElementById('hrpfImportModal').classList.remove('hidden');
}
function closeHrpfImportModal() {
  document.getElementById('hrpfImportModal').classList.add('hidden');
}

// ===================== Cấu hình trường xem của quản lý trực tiếp (9/2026) =====================
async function openHrpfManagerFieldConfigModal() {
  const listEl = document.getElementById('hrpfFieldConfigList');
  listEl.innerHTML = '<p class="text-xs text-gray-400">Đang tải...</p>';
  document.getElementById('hrpfFieldConfigModal').classList.remove('hidden');
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/manager-field-config');
    const visible = new Set(data.visibleFields || []);
    listEl.innerHTML = (data.availableFields || []).map(f => `
      <label class="flex items-center gap-2 text-sm cursor-pointer">
        <input type="checkbox" class="hrpf-field-config-cb" value="${escapeHtml(f.field)}" ${visible.has(f.field) ? 'checked' : ''}>
        ${escapeHtml(f.label)}
      </label>`).join('');
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
  }
}
function closeHrpfFieldConfigModal() {
  document.getElementById('hrpfFieldConfigModal').classList.add('hidden');
}
async function saveHrpfFieldConfig() {
  const visibleFields = Array.from(document.querySelectorAll('.hrpf-field-config-cb:checked')).map(cb => cb.value);
  try {
    await hrProfileApiCall('PUT', '/api/hr-profile/manager-field-config', { visibleFields });
    alert('✅ Đã lưu cấu hình trường xem của quản lý trực tiếp.');
    closeHrpfFieldConfigModal();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Cấu hình trường xem của chính mình — "Hồ Sơ Của Tôi" (9/2026) =====================
// Mirror ĐÚNG trio openHrpfManagerFieldConfigModal/closeHrpfFieldConfigModal/saveHrpfFieldConfig ở trên,
// trỏ sang route /self-field-config riêng (xem routes/employeeProfile.js) — theo yêu cầu người dùng: chính
// chủ tự xem hồ sơ mình CŨNG bị giới hạn opt-in y hệt "quản lý trực tiếp", CHỈ HR/admin (hrProfileManage)
// mới cấu hình được (nút/modal này KHÔNG dành cho người dùng thường tự mở rộng quyền xem của chính họ).
async function openHrpfSelfFieldConfigModal() {
  loadHrPinIdleConfig();
  const listEl = document.getElementById('hrpfSelfFieldConfigList');
  listEl.innerHTML = '<p class="text-xs text-gray-400">Đang tải...</p>';
  document.getElementById('hrpfSelfFieldConfigModal').classList.remove('hidden');
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/self-field-config');
    const visible = new Set(data.visibleFields || []);
    listEl.innerHTML = (data.availableFields || []).map(f => `
      <label class="flex items-center gap-2 text-sm cursor-pointer">
        <input type="checkbox" class="hrpf-self-field-config-cb" value="${escapeHtml(f.field)}" ${visible.has(f.field) ? 'checked' : ''}>
        ${escapeHtml(f.label)}
      </label>`).join('');
  } catch (err) {
    listEl.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
  }
}
function closeHrpfSelfFieldConfigModal() {
  document.getElementById('hrpfSelfFieldConfigModal').classList.add('hidden');
}
async function saveHrpfSelfFieldConfig() {
  const visibleFields = Array.from(document.querySelectorAll('.hrpf-self-field-config-cb:checked')).map(cb => cb.value);
  try {
    await hrProfileApiCall('PUT', '/api/hr-profile/self-field-config', { visibleFields });
    alert('✅ Đã lưu cấu hình trường xem của "Hồ Sơ Của Tôi".');
    closeHrpfSelfFieldConfigModal();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Báo Cáo Nhân Sự (9/2026) =====================
// Nhãn trạng thái HĐLĐ — KHÔNG dùng thẳng HRC_STATUS_LABELS (module-hopdonglaodong.js): 2 module thuộc 2
// group nạp lười RIÊNG BIỆT (xem MODULE_LOAD_GROUPS ở core.js, "hrprofile" không phụ thuộc
// "hopdonglaodong") — vào thẳng tab Hồ Sơ Nhân Sự mà chưa từng mở tab Hợp Đồng Lao Động trong phiên thì
// biến đó CHƯA TỒN TẠI (ReferenceError), nên khai 1 bản riêng nhỏ gọn tại đây thay vì phụ thuộc chéo.
const HRPF_REPORT_CONTRACT_STATUS_LABELS = {
  DRAFT: '📝 Nháp', ACTIVE: '✅ Đang hiệu lực', EXPIRED: '⌛ Hết hạn',
  TERMINATED: '⛔ Đã chấm dứt', SUPERSEDED: '🔄 Đã thay thế'
};
const HRPF_REPORT_CARDS = [
  { key: 'joiners', icon: '🆕', label: 'Nhân sự vào làm' },
  { key: 'leavers', icon: '🚪', label: 'Nhân sự nghỉ việc' },
  { key: 'newContracts', icon: '📄', label: 'Hợp đồng ký trong kỳ (gồm gia hạn)' },
  { key: 'renewedContracts', icon: '🔄', label: 'Hợp đồng gia hạn' },
  { key: 'expiringSoon', icon: '⚠️', label: 'HĐ sắp hết hạn (≤30 ngày)' },
  { key: 'overdueContracts', icon: '⏰', label: 'HĐ quá hạn chưa xử lý' },
  { key: 'salaryIncreases', icon: '💰', label: 'Tăng lương đã áp dụng' },
  { key: 'otherAmendments', icon: '📋', label: 'Thay đổi HĐLĐ khác' },
  { key: 'positionChanges', icon: '🏷️', label: 'Thăng chức / đổi chức danh' }
];
// Nhân Sự > Báo Cáo (9/2026, top-level module con riêng — dời từ view lồng trong Hồ Sơ Nhân Sự, xem
// chú thích entry 'hrReport' ở BUSINESS_MODULES/core.js). switchTab() đã tự chặn 403 trước khi gọi hàm
// này (xem hrpfCanViewReports() ở core.js) — chỉ còn việc nạp báo cáo.
// 11/2026: mở rộng thành 6 sub-tab (Tổng Quan/Tuần/Tháng/Lương/Điều Động/Phụ Thuộc, xem
// hrReportSection.html) — luôn mở lại đúng "📊 Tổng Quan" mỗi lần vào module (KHÔNG nhớ tab đã chọn lần
// trước, cùng quy ước setContractSubTab()/setSystemSubTab() không áp dụng ở đây vì đây không phải cấu
// hình quyền theo module con, chỉ là cách trình bày báo cáo).
let hrpfReportSubTab = 'OVERVIEW';
function renderHrReportModule() {
  setHrpfReportSubTab('OVERVIEW');
}

const HRPF_REPORT_SUBTABS = ['OVERVIEW', 'WEEKLY', 'MONTHLY', 'SALARY', 'TRANSFERS', 'DEPENDENTS', 'SECONDARY_POSITIONS'];
const HRPF_REPORT_SUBTAB_BTN_IDS = {
  OVERVIEW: 'btnHrpfReportSubOverview', WEEKLY: 'btnHrpfReportSubWeekly', MONTHLY: 'btnHrpfReportSubMonthly',
  SALARY: 'btnHrpfReportSubSalary', TRANSFERS: 'btnHrpfReportSubTransfers', DEPENDENTS: 'btnHrpfReportSubDependents',
  SECONDARY_POSITIONS: 'btnHrpfReportSubSecondaryPositions'
};
function setHrpfReportSubTab(tab) {
  if (!HRPF_REPORT_SUBTABS.includes(tab)) tab = 'OVERVIEW';
  hrpfReportSubTab = tab;
  const activeCls = 'px-3 py-1 rounded text-xs font-bold bg-teal-700 text-white';
  const inactiveCls = 'px-3 py-1 rounded text-xs font-bold bg-gray-200 text-gray-700';
  HRPF_REPORT_SUBTABS.forEach(t => {
    const btn = document.getElementById(HRPF_REPORT_SUBTAB_BTN_IDS[t]);
    if (btn) btn.className = t === tab ? activeCls : inactiveCls;
    const panel = document.getElementById(`hrpfReportSub${t}`);
    if (panel) panel.classList.toggle('hidden', t !== tab);
  });
  if (tab === 'OVERVIEW') { loadHrpfDashboardSummary(); loadHrpfReports(); }
  else if (tab === 'WEEKLY') loadHrpfWeeklyReport();
  else if (tab === 'MONTHLY') loadHrpfMonthlyReport();
  else if (tab === 'SALARY') loadHrpfSalaryHistory();
  else if (tab === 'TRANSFERS') loadHrpfTransfersReport();
  else if (tab === 'DEPENDENTS') loadHrpfDependentsReport();
  else if (tab === 'SECONDARY_POSITIONS') loadHrpfSecondaryPositionsReport();
}

// ===== 📊 Tổng Quan — dashboard brief (11/2026) =====
async function loadHrpfDashboardSummary() {
  const body = document.getElementById('hrpfDashboardBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await hrProfileApiCall('GET', '/api/hr-profile/reports/dashboard');
    const card = (icon, value, label, cls) => `<div class="bg-white border rounded-lg p-3 text-center">
      <div class="text-2xl">${icon}</div>
      <div class="text-2xl font-bold ${cls || 'text-teal-700'}">${value}</div>
      <div class="text-[11px] text-gray-500">${label}</div>
    </div>`;
    body.innerHTML = `<div class="grid grid-cols-2 md:grid-cols-4 gap-2">
      ${card('👥', data.totalActive, 'Tổng nhân sự đang làm việc')}
      ${card('🏢', data.byClassification?.HO ?? 0, 'Khối Văn Phòng (HO)')}
      ${card('🏬', data.byClassification?.STCH ?? 0, 'Siêu Thị/Cửa Hàng')}
      ${card('📦', data.byClassification?.WH ?? 0, 'Kho')}
      ${data.byClassification?.NONE ? card('❓', data.byClassification.NONE, 'Chưa có đơn vị', 'text-amber-700') : ''}
      ${card('🌴', data.onLeave, 'Đang nghỉ (thai sản/ốm...)')}
      ${card('🧪', data.onProbation, 'Đang thử việc (trong số đang làm)')}
      ${card('🆕', data.onboardingInProgress, 'Đang chuẩn bị gia nhập')}
      ${card('🚪', data.offboardingInProgress, 'Đang bàn giao nghỉ việc')}
      ${card('⚠️', data.expiringSoonCount, 'HĐLĐ sắp hết hạn (≤30 ngày)', 'text-amber-700')}
      ${card('⏰', data.overdueContractCount, 'HĐLĐ quá hạn chưa xử lý', data.overdueContractCount ? 'text-red-700' : '')}
      ${card('🔀', data.transfersInProbation, 'Đang trong thời gian thử thách')}
    </div>
    <p class="text-[11px] text-gray-400 mt-1.5">ℹ️ Xem định biên nhân sự chi tiết (so với thực tế từng vị trí) tại Nhân Sự → Cơ Cấu Tổ Chức → Báo Cáo Định Biên.</p>`;
  } catch (err) {
    body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
  }
}

// ===== Helper dùng chung: bảng HTML + nút Xuất Excel cho 5 báo cáo con (11/2026) =====
function hrpfSimpleTable(columns, rows, emptyMsg) {
  if (!rows.length) return `<p class="text-xs text-gray-400 italic">${emptyMsg || 'Không có dữ liệu.'}</p>`;
  return `<div class="bg-white border rounded-lg overflow-x-auto"><table class="w-full text-xs">
    <thead><tr class="bg-gray-50 border-b">${columns.map(c => `<th class="p-1.5 text-left font-semibold">${escapeHtml(c.header)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr class="border-b border-gray-100">${columns.map(c => `<td class="p-1.5">${escapeHtml(c.render ? c.render(r) : String(r[c.key] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}
function hrpfMondayOfWeek(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function hrpfSundayOfWeek(mondayStr) {
  const date = new Date(mondayStr);
  date.setDate(date.getDate() + 6);
  return date.toISOString().slice(0, 10);
}

const HRPF_BLOCKS = { HO: 'Văn Phòng', STCH: 'Siêu Thị/Cửa Hàng', WH: 'Kho', NONE: 'Chưa rõ' };
// Dòng cộng theo khối, đặt dưới bảng đơn vị.
const hrpfBlockRows = (data) => Object.entries(data.byClassification || {}).filter(([, v]) => Object.values(v).some(Boolean)).map(([b, v]) => ({ dept: `Cộng ${HRPF_BLOCKS[b]}`, classification: '', ...v }));
// Người thiếu ngày vào hoặc ngày nghỉ: chưa được tính vào số trên bảng, Nhân Sự bổ sung ngày là số tự đúng.
const HRPF_MISSING = { JOIN: 'Thiếu ngày vào làm', LEAVE: 'Thiếu ngày nghỉ việc' };
function hrpfMissingBox(list) {
  if (!list?.length) return '';
  const working = list.filter(m => m.status !== 'INACTIVE' && m.kind === 'JOIN').length;
  return `<details class="mt-2 bg-amber-50 border border-amber-200 rounded-lg p-2 text-xs"><summary class="cursor-pointer font-semibold text-amber-800">⚠️ ${list.length} dòng thiếu ngày${working ? `, trong đó ${working} người đang làm việc` : ''}, chưa tính đủ vào báo cáo này</summary>
    <p class="text-gray-600 mt-1">Bổ sung "Ngày vào HCRC" trên hồ sơ, hoặc ngày bắt đầu và ngày chấm dứt trên hợp đồng.</p>
    <div class="mt-1 max-h-48 overflow-y-auto">${list.map(m => `<div class="border-b border-amber-100 py-1">${escapeHtml(m.employeeCode)} — ${escapeHtml(m.dept || '(chưa có đơn vị)')} — ${HRPF_MISSING[m.kind]}</div>`).join('')}</div></details>`;
}
const hrpfMissingSheet = (list) => ({ sheetName: 'Thiếu Ngày', columns: [{ header: 'Mã NV', key: 'employeeCode' }, { header: 'Phòng Ban', key: 'dept', width: 30 }, { header: 'Cần bổ sung', key: 'text', width: 26 }], rows: (list || []).map(m => ({ ...m, text: HRPF_MISSING[m.kind] })) });

// ===== 📅 Theo Tuần (11/2026, đối chiếu mẫu Excel "Bao_cao_tuan") =====
const HRPF_WEEKLY_COLUMNS = [
  { header: 'Phòng Ban/Siêu Thị', key: 'dept' },
  { header: 'Khối', key: 'classification', render: r => HRPF_BLOCKS[r.classification] || '' },
  { header: 'Đầu tuần', key: 'startOfWeek' }, { header: 'Tăng', key: 'increased' }, { header: 'Giảm', key: 'decreased' },
  { header: 'Cuối tuần', key: 'endOfWeek' }, { header: 'Luỹ kế tăng (từ đầu năm)', key: 'cumulativeIncreased' },
  { header: 'Luỹ kế giảm (từ đầu năm)', key: 'cumulativeDecreased' }
];
async function fetchHrpfWeeklyReport() {
  const startEl = document.getElementById('hrpfWeeklyStart');
  const endEl = document.getElementById('hrpfWeeklyEnd');
  if (!startEl.value) { startEl.value = hrpfMondayOfWeek(new Date()); endEl.value = hrpfSundayOfWeek(startEl.value); }
  if (!endEl.value) endEl.value = hrpfSundayOfWeek(startEl.value);
  const qs = new URLSearchParams({ weekStart: startEl.value, weekEnd: endEl.value });
  return hrProfileApiCall('GET', `/api/hr-profile/reports/weekly?${qs.toString()}`);
}
async function loadHrpfWeeklyReport() {
  const body = document.getElementById('hrpfWeeklyBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfWeeklyReport();
    const rowsWithTotal = [...data.rows, ...hrpfBlockRows(data), { dept: 'TỔNG CỘNG', classification: '', ...data.totals }];
    body.innerHTML = hrpfSimpleTable(HRPF_WEEKLY_COLUMNS, rowsWithTotal) + hrpfMissingBox(data.missingDates);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfWeeklyReport() {
  try {
    const data = await fetchHrpfWeeklyReport();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    const cols = HRPF_WEEKLY_COLUMNS.map(c => ({ header: c.header, key: c.key }));
    const rows = data.rows.map(r => ({ ...r, classification: HRPF_BLOCKS[r.classification] || '' }));
    downloadMultiSheetXlsxFromServer(`Bao_Cao_Nhan_Su_Theo_Tuan_${data.weekStart}_${data.weekEnd}.xlsx`, [{ sheetName: 'Theo Tuần', columns: cols, rows: [...rows, ...hrpfBlockRows(data), { dept: 'TỔNG CỘNG', ...data.totals }] }, hrpfMissingSheet(data.missingDates)]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== 📆 Theo Tháng (11/2026, đối chiếu mẫu Excel "Bao_cao_thang") =====
const HRPF_MONTHLY_COLUMNS = [
  { header: 'Phòng Ban/Siêu Thị', key: 'dept' },
  { header: 'Khối', key: 'classification', render: r => HRPF_BLOCKS[r.classification] || '' },
  { header: 'Số vào làm', key: 'newHires' }, { header: 'Trong đó vào lại', key: 'rejoins' }, { header: 'Số ký tiếp/gia hạn', key: 'renewals' }
];
async function fetchHrpfMonthlyReport() {
  const monthEl = document.getElementById('hrpfMonthlyMonth');
  if (!monthEl.value) { const d = new Date(); monthEl.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  const qs = new URLSearchParams({ month: monthEl.value });
  return hrProfileApiCall('GET', `/api/hr-profile/reports/monthly?${qs.toString()}`);
}
async function loadHrpfMonthlyReport() {
  const body = document.getElementById('hrpfMonthlyBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfMonthlyReport();
    const rowsWithTotal = [...data.rows, ...hrpfBlockRows(data), { dept: 'TỔNG CỘNG', classification: '', ...data.totals }];
    body.innerHTML = hrpfSimpleTable(HRPF_MONTHLY_COLUMNS, rowsWithTotal) + hrpfMissingBox(data.missingDates);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfMonthlyReport() {
  try {
    const data = await fetchHrpfMonthlyReport();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    const cols = HRPF_MONTHLY_COLUMNS.map(c => ({ header: c.header, key: c.key }));
    const rows = data.rows.map(r => ({ ...r, classification: HRPF_BLOCKS[r.classification] || '' }));
    downloadMultiSheetXlsxFromServer(`Bao_Cao_Nhan_Su_Theo_Thang_${data.month}.xlsx`, [{ sheetName: 'Theo Tháng', columns: cols, rows: [...rows, ...hrpfBlockRows(data), { dept: 'TỔNG CỘNG', ...data.totals }] }, hrpfMissingSheet(data.missingDates)]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== 💰 Điều Chỉnh Lương (11/2026, đối chiếu mẫu Excel "DATA_DIEUCHINH_LUONG") =====
const HRPF_SALARY_COLUMNS = [
  { header: 'Mã NV', key: 'employeeCode' }, { header: 'Phòng Ban', key: 'dept' }, { header: 'Mã HĐLĐ', key: 'contractCode' },
  { header: 'Loại thay đổi', key: 'amendmentType' }, { header: 'Giá trị cũ', key: 'oldValue' }, { header: 'Giá trị mới', key: 'newValue' },
  { header: 'Ngày áp dụng', key: 'applyDate' }, { header: 'Ngày hiệu lực', key: 'effectiveDate' }, { header: 'Ghi chú', key: 'note' }
];
async function fetchHrpfSalaryHistory() {
  const qs = new URLSearchParams();
  const from = document.getElementById('hrpfSalaryFrom').value; if (from) qs.set('from', from);
  const to = document.getElementById('hrpfSalaryTo').value; if (to) qs.set('to', to);
  return hrProfileApiCall('GET', `/api/hr-profile/reports/salary-history?${qs.toString()}`);
}
async function loadHrpfSalaryHistory() {
  const body = document.getElementById('hrpfSalaryBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfSalaryHistory();
    body.innerHTML = hrpfSimpleTable(HRPF_SALARY_COLUMNS, data.rows);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfSalaryHistory() {
  try {
    const data = await fetchHrpfSalaryHistory();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    downloadXlsxFromServer('Lich_Su_Dieu_Chinh_Luong.xlsx', 'Điều Chỉnh Lương', HRPF_SALARY_COLUMNS.map(c => ({ header: c.header, key: c.key })), data.rows);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== 🔀 Bổ Nhiệm/Điều Động (11/2026, đối chiếu mẫu Excel "DATA_DIEUCHUYEN&THU THACH") =====
const HRPF_TRANSFERS_COLUMNS = [
  { header: 'Mã NV', key: 'employeeCode' }, { header: 'Phòng Ban', key: 'dept' }, { header: 'Loại thao tác', key: 'typeLabel' },
  { header: 'Đơn vị cũ', key: 'oldUnit' }, { header: 'Đơn vị mới', key: 'newUnit' },
  { header: 'Điều chuyển từ', key: 'transferFromDate' }, { header: 'Điều chuyển đến', key: 'transferToDate' },
  { header: 'Thử thách từ', key: 'probationFromDate' }, { header: 'Thử thách đến', key: 'probationToDate' },
  { header: 'Trạng thái', key: 'statusLabel' }, { header: 'Ghi chú', key: 'note' }
];
async function fetchHrpfTransfersReport() {
  const qs = new URLSearchParams();
  const from = document.getElementById('hrpfTransferFrom').value; if (from) qs.set('from', from);
  const to = document.getElementById('hrpfTransferTo').value; if (to) qs.set('to', to);
  const type = document.getElementById('hrpfTransferType').value; if (type) qs.set('type', type);
  return hrProfileApiCall('GET', `/api/hr-profile/reports/transfers?${qs.toString()}`);
}
async function loadHrpfTransfersReport() {
  const body = document.getElementById('hrpfTransfersBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfTransfersReport();
    body.innerHTML = hrpfSimpleTable(HRPF_TRANSFERS_COLUMNS, data.rows);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfTransfersReport() {
  try {
    const data = await fetchHrpfTransfersReport();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    downloadXlsxFromServer('Bao_Cao_Bo_Nhiem_Dieu_Dong.xlsx', 'Bổ Nhiệm-Điều Động', HRPF_TRANSFERS_COLUMNS.map(c => ({ header: c.header, key: c.key })), data.rows);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== 👨‍👩‍👧 Người Phụ Thuộc (11/2026, đối chiếu mẫu Excel "DATA NGUOI PHU THUOC") =====
const HRPF_DEPENDENTS_COLUMNS = [
  { header: 'Mã NV', key: 'employeeCode' }, { header: 'Phòng Ban', key: 'dept' }, { header: 'MST người nộp thuế', key: 'taxpayerTaxCode' },
  { header: 'Họ tên người phụ thuộc', key: 'fullName' }, { header: 'Ngày sinh', key: 'dateOfBirth' }, { header: 'MST người phụ thuộc', key: 'taxCode' },
  { header: 'Quốc tịch', key: 'nationality' }, { header: 'CMND/Hộ chiếu', key: 'idNumber' }, { header: 'Quan hệ', key: 'relationship' },
  { header: 'Giảm trừ từ tháng', key: 'deductionFromMonth' }, { header: 'Giảm trừ đến tháng', key: 'deductionToMonth' },
  { header: 'Tháng cắt giảm trừ', key: 'deductionCutMonth' }, { header: 'Số tiền giảm trừ', key: 'deductionAmount' }, { header: 'Tháng kê khai', key: 'declarationMonth' }, { header: 'Nguồn', key: 'source' }
];
async function fetchHrpfDependentsReport() {
  return hrProfileApiCall('GET', '/api/hr-profile/reports/dependents');
}
async function loadHrpfDependentsReport() {
  const body = document.getElementById('hrpfDependentsBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfDependentsReport();
    body.innerHTML = hrpfSimpleTable(HRPF_DEPENDENTS_COLUMNS, data.rows);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfDependentsReport() {
  try {
    const data = await fetchHrpfDependentsReport();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    downloadXlsxFromServer('Nguoi_Phu_Thuoc.xlsx', 'Người Phụ Thuộc', HRPF_DEPENDENTS_COLUMNS.map(c => ({ header: c.header, key: c.key })), data.rows);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== 🏷️ Kiêm Nhiệm (11/2026, theo yêu cầu người dùng) — cùng khuôn Người Phụ Thuộc ngay trên =====
const HRPF_SECONDARY_POSITIONS_COLUMNS = [
  { header: 'Mã NV', key: 'employeeCode' }, { header: 'Phòng Ban (chính)', key: 'dept' }, { header: 'Chức Danh (chính)', key: 'jobTitle' },
  { header: 'Vị Trí Kiêm Nhiệm', key: 'secondaryPositionLabel' }, { header: 'Chức Danh Kiêm Nhiệm', key: 'secondaryJobTitle' }, { header: 'Phòng Ban Kiêm Nhiệm', key: 'secondaryDept' },
  { header: 'Ghi chú', key: 'note' }, { header: 'Người gán', key: 'decidedByName' }, { header: 'Ngày gán', key: 'createdAt' }
];
async function fetchHrpfSecondaryPositionsReport() {
  return hrProfileApiCall('GET', '/api/hr-profile/reports/secondary-positions');
}
async function loadHrpfSecondaryPositionsReport() {
  const body = document.getElementById('hrpfSecondaryPositionsBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  try {
    const data = await fetchHrpfSecondaryPositionsReport();
    body.innerHTML = hrpfSimpleTable(HRPF_SECONDARY_POSITIONS_COLUMNS, data.rows);
  } catch (err) { body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function exportHrpfSecondaryPositionsReport() {
  try {
    const data = await fetchHrpfSecondaryPositionsReport();
    if (!data.rows.length) return alert('Chưa có dữ liệu để xuất.');
    downloadXlsxFromServer('Kiem_Nhiem.xlsx', 'Kiêm Nhiệm', HRPF_SECONDARY_POSITIONS_COLUMNS.map(c => ({ header: c.header, key: c.key })), data.rows);
  } catch (err) { alert('⛔ ' + err.message); }
}

// Tab con của "📊 Tổng Quan" — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.hrpfReport = {
  barId: 'hrpfReportPaneBar', rootId: 'hrpfReportSubOVERVIEW', tab: () => hrpfReportSubTab,
  panes: { OVERVIEW: [['OVERVIEW', '📈 Số Liệu Chung'], ['STAFF', '🔀 Biến Động Nhân Sự'], ['CONTRACT', '📝 Hợp Đồng']] }
};
async function loadHrpfReports() {
  const body = document.getElementById('hrpfReportBody');
  body.innerHTML = '<p class="text-xs text-gray-400 italic">⏳ Đang tải...</p>';
  const from = document.getElementById('hrpfReportFrom').value || '';
  const to = document.getElementById('hrpfReportTo').value || '';
  const contractStatus = document.getElementById('hrpfReportContractStatus').value || '';
  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  if (contractStatus) qs.set('contractStatus', contractStatus);
  try {
    const data = await hrProfileApiCall('GET', `/api/hr-profile/reports?${qs.toString()}`);
    body.innerHTML = renderHrpfReportBody(data);
  } catch (err) {
    body.innerHTML = `<p class="text-xs text-red-600">⛔ ${escapeHtml(err.message)}</p>`;
  }
  renderPaneBar('hrpfReport');
}
function renderHrpfReportBody(data) {
  const cardsHtml = HRPF_REPORT_CARDS.map(c => `
    <div class="bg-white border rounded-lg p-3 text-center">
      <div class="text-2xl">${c.icon}</div>
      <div class="text-2xl font-bold text-teal-700">${data.counts?.[c.key] ?? 0}</div>
      <div class="text-[11px] text-gray-500">${c.label}</div>
    </div>`).join('');

  const listSection = (title, items, renderRow) => `
    <div class="bg-white border rounded-lg p-3">
      <div class="font-semibold text-sm mb-1.5">${title} (${items.length})</div>
      ${items.length ? `<div class="space-y-1 max-h-48 overflow-y-auto text-xs">${items.map(renderRow).join('')}</div>` : '<p class="text-xs text-gray-400 italic">Không có dữ liệu.</p>'}
    </div>`;

  return `
    <div data-pane="OVERVIEW" class="grid grid-cols-2 md:grid-cols-4 gap-2">${cardsHtml}</div>
    <div data-pane="STAFF">${hrpfMissingBox(data.missingDates)}</div>
    <div data-pane="STAFF" class="grid grid-cols-1 md:grid-cols-2 gap-3">
      ${listSection('🆕 Nhân sự vào làm', data.joiners || [], j => `<div class="border-b py-1">${escapeHtml(j.employeeCode)} — ${escapeHtml(formatDateVN(j.date || ''))}${j.again ? ' <b class="text-teal-700">(vào lại)</b>' : ''}</div>`)}
      ${listSection('🚪 Nhân sự nghỉ việc', data.leavers || [], j => `<div class="border-b py-1">${escapeHtml(j.employeeCode)} — ${escapeHtml(formatDateVN(j.date || ''))}</div>`)}
      ${listSection('💰 Tăng lương đã áp dụng', data.salaryIncreases || [], a => `<div class="border-b py-1">${escapeHtml(a.employeeCode)} (${escapeHtml(a.code)}): ${escapeHtml(a.oldValue || '')} → ${escapeHtml(a.newValue || '')} — ${escapeHtml(formatDateVN(a.date || ''))}</div>`)}
      ${data.salaryOthers?.length ? listSection('💱 Phụ lục lương khác, không tính vào tăng lương', data.salaryOthers, a => `<div class="border-b py-1">${escapeHtml(a.employeeCode)} (${escapeHtml(a.code)}): ${escapeHtml(a.oldValue || '')} → ${escapeHtml(a.newValue || '')} — ${escapeHtml(formatDateVN(a.date || ''))} — ${escapeHtml(a.note)}</div>`) : ''}
      ${listSection('🏷️ Thăng chức / đổi chức danh', data.positionChanges || [], p => `<div class="border-b py-1">${escapeHtml(p.employeeCode)}: ${p.isNewAppointment ? 'Bổ nhiệm mới' : escapeHtml(p.oldPositionLabel || '') + ' → '}${escapeHtml(p.newPositionLabel || '')} — ${escapeHtml(formatDateVN(p.date || ''))}</div>`)}
    </div>
    <div data-pane="CONTRACT" class="grid grid-cols-1 md:grid-cols-2 gap-3">
      ${listSection('⚠️ Hợp đồng sắp hết hạn', data.expiringSoon || [], c => `<div class="border-b py-1">${escapeHtml(c.employeeCode)} (${escapeHtml(c.code)}) — hết hạn ${escapeHtml(formatDateVN(c.endDate || ''))}</div>`)}
      ${listSection('⏰ Hợp đồng quá hạn chưa xử lý', data.overdueContracts || [], c => `<div class="border-b py-1 text-red-700">${escapeHtml(c.employeeCode)} (${escapeHtml(c.code)}) — hết hạn ${escapeHtml(formatDateVN(c.endDate || ''))}</div>`)}
      ${listSection('🔄 Hợp đồng gia hạn', data.renewedContracts || [], c => `<div class="border-b py-1">${escapeHtml(c.employeeCode)} (${escapeHtml(c.code)}, lần ${c.renewalIndex}) — ${escapeHtml(formatDateVN(c.date || ''))}</div>`)}
    </div>
    <div data-pane="CONTRACT">
    ${listSection('📋 Danh sách hợp đồng theo tình trạng đã lọc', data.contractsByStatus || [],
      c => `<div class="border-b py-1">${escapeHtml(c.employeeCode)} (${escapeHtml(c.code)}) — ${escapeHtml(HRPF_REPORT_CONTRACT_STATUS_LABELS[c.status] || c.status)} — ${escapeHtml(formatDateVN(c.startDate || ''))} → ${escapeHtml(formatDateVN(c.endDate || 'Vô thời hạn'))}</div>`)}
    </div>
  `;
}
async function onHrpfImportFileChange(event) {
  const file = event.target.files[0];
  hrpfImportPreviewItems = [];
  document.getElementById('hrpfImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrpfImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('hrpfImportStatus');
  if (!file) { statusEl.innerText = ''; return; }
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/hr-profile/parse-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // action (đợt 10/2026, chống trùng lặp): 'add' (mặc định cho dòng không trùng gì) | 'skip' (mặc định
    // cho dòng trùng — an toàn hơn, HR tự đổi nếu vẫn muốn) | 'overwrite' (chỉ hiện được cho dòng
    // duplicateExisting — ghi đè hồ sơ đã có, xem updateProfileFromImport() ở lib/employeeProfile.js).
    // LỖI ĐÃ VÁ (theo yêu cầu người dùng, 10/2026): duplicateInFile (2 dòng CÙNG Mã Nhân Viên ngay trong
    // 1 file đang nhập) TRƯỚC ĐÂY vẫn cho tick "Vẫn thêm" để tạo mới — HR lỡ tick cả 2 dòng sẽ tạo 2 hồ
    // sơ cùng mã (dòng 2 bị server chặn "đã có hồ sơ" NHƯNG lỗi đó khó hiểu, không rõ do trùng trong
    // file). Nay CHẶN HẲN action='add' cho dòng duplicateInFile — chỉ còn 'skip', không có lựa chọn khác.
    data.items.forEach((it, idx) => {
      it._idx = idx;
      it.action = it.valid ? ((it.duplicateExisting || it.duplicateInFile) ? 'skip' : 'add') : 'skip';
    });
    hrpfImportPreviewItems = data.items;
    const validCount = data.items.filter(it => it.valid).length;
    const dupCount = data.items.filter(it => it.duplicateExisting || it.duplicateInFile).length;
    const autoLinkedCount = data.items.filter(it => it.autoLinkedUsername).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${validCount}/${data.items.length} dòng hợp lệ`
      + (dupCount ? `, ${dupCount} dòng NGHI TRÙNG (đã chọn "Bỏ qua" sẵn, tự đổi nếu muốn ghi đè).` : '.')
      + (autoLinkedCount ? ` 🔗 ${autoLinkedCount} dòng tự động liên kết tài khoản VPDT (trùng Mã Nhân Viên).` : '');
    document.getElementById('hrpfImportPreviewBody').innerHTML = data.items.map((it) => {
      let actionCell;
      if (!it.valid) {
        actionCell = `<span class="text-red-600">⛔ ${escapeHtml(it.errors.join('; '))}</span>`;
      } else if (it.duplicateExisting) {
        actionCell = `<select data-op-change="onHrpfImportRowActionChange" data-arg0="${it._idx}" data-arg-value="1" class="border rounded text-xs p-0.5">
          <option value="skip" selected>Bỏ qua</option>
          <option value="overwrite">Ghi đè thông tin</option>
        </select> <span class="text-amber-700">⚠️ Đã có hồ sơ</span>`;
      } else if (it.duplicateInFile) {
        actionCell = '<span class="text-gray-500 italic">Bỏ qua (trùng mã trong file)</span>';
      } else {
        actionCell = '<span class="text-emerald-600">✅ Sẽ thêm mới</span>';
      }
      // autoLinkedUsername (10/2026, theo yêu cầu người dùng — di trú dữ liệu cũ: Mã Nhân Viên trùng
      // Tài Khoản VPDT đã có sẵn) — cột "Tài Khoản VPDT" bỏ trống trong Excel nhưng hệ thống tự khớp
      // được 1 tài khoản đang hoạt động trùng ĐÚNG Mã Nhân Viên, kèm ghi chú rõ để HR biết đây là TỰ
      // ĐỘNG (không phải do chính Excel ghi) — xem rowToPreviewItem() ở lib/employeeProfileImport.js.
      const usernameCell = it.autoLinkedUsername
        ? `${escapeHtml(it.username || '')} <span class="text-sky-600 text-[10px]" title="Tự động liên kết do trùng Mã Nhân Viên">🔗 tự động</span>`
        : escapeHtml(it.username || '');
      return `<tr class="${it.duplicateExisting || it.duplicateInFile ? 'bg-amber-50' : ''}">
      <td class="p-1 font-mono">${escapeHtml(it.employeeCode)}</td>
      <td class="p-1">${usernameCell}</td>
      <td class="p-1">${escapeHtml(formatDateVN(it.dateOfBirth || ''))}</td>
      <td class="p-1">${escapeHtml(it.gender || '')}</td>
      <td class="p-1">${actionCell}</td>
    </tr>`;
    }).join('');
    document.getElementById('hrpfImportPreviewWrap').classList.remove('hidden');
    if (validCount > 0) document.getElementById('hrpfImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}
function onHrpfImportRowActionChange(idxStr, value) {
  const it = hrpfImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.action = value === 'overwrite' ? 'overwrite' : 'skip';
}

async function confirmHrpfImport() {
  const submitItems = hrpfImportPreviewItems.filter(it => it.valid && (it.action === 'add' || it.action === 'overwrite'));
  if (!submitItems.length) return alert('Chưa chọn dòng nào để nhập.');
  try {
    const data = await hrProfileApiCall('POST', '/api/hr-profile/bulk-import', { items: submitItems });
    let msg = `✅ Đã thêm mới ${data.created.length} + ghi đè ${data.updated.length}/${submitItems.length} hồ sơ.`;
    // LỖI ĐÃ VÁ (11/2026): bỏ thông báo "Đã tự động Gán Chức Vụ" — route bulk-import không còn tự động
    // gán chức vụ/đồng bộ phân quyền cho hồ sơ vừa liên kết tài khoản nữa (xem chú thích đầy đủ ở
    // routes/employeeProfile.js POST /bulk-import). Cần gán chức vụ hàng loạt thì dùng đúng tính năng
    // "Gán Chức Vụ Hàng Loạt" (chủ đích, HR tự bấm).
    if (data.skipped.length) {
      msg += `\n\n⛔ ${data.skipped.length} dòng bị bỏ qua:\n` + data.skipped.map(s => `- ${s.employeeCode}: ${s.reason}`).join('\n');
    }
    alert(msg);
    closeHrpfImportModal();
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===================== Gán Chức Vụ Hàng Loạt (10/2026) =====================
// Mỗi dòng gọi lại ĐÚNG POST /api/hr-profile/position-assign-apply -> assignPositionToProfile()
// (lib/hrProfilePositionAssign.js, DÙNG CHUNG với "🏷️ Gán/Đổi Chức Vụ" tay ở Chi Tiết hồ sơ). Cùng
// khuôn modal Nhập Excel Hồ Sơ Nhân Sự ở trên: chọn file -> xem trước -> xác nhận.
let hrpfPositionAssignImportPreviewItems = [];

function openHrpfPositionAssignImportModal() {
  hrpfPositionAssignImportPreviewItems = [];
  document.getElementById('hrpfPositionAssignImportFileInput').value = '';
  document.getElementById('hrpfPositionAssignImportStatus').innerText = '';
  document.getElementById('hrpfPositionAssignImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrpfPositionAssignImportConfirmBtn').classList.add('hidden');
  document.getElementById('hrpfPositionAssignImportModal').classList.remove('hidden');
}
function closeHrpfPositionAssignImportModal() {
  document.getElementById('hrpfPositionAssignImportModal').classList.add('hidden');
}

async function onHrpfPositionAssignImportFileChange(event) {
  const file = event.target.files[0];
  hrpfPositionAssignImportPreviewItems = [];
  document.getElementById('hrpfPositionAssignImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrpfPositionAssignImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('hrpfPositionAssignImportStatus');
  if (!file) { statusEl.innerText = ''; return; }
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/hr-profile/position-assign-parse-import', { method: 'POST', body: formData });
    if (res.status === 401) { handleSessionExpired(); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    data.items.forEach((it, idx) => {
      it._idx = idx;
      it.action = (it.valid && !it.duplicateInFile) ? 'add' : 'skip';
    });
    hrpfPositionAssignImportPreviewItems = data.items;
    const addableCount = data.items.filter(it => it.valid && !it.duplicateInFile).length;
    const dupCount = data.items.filter(it => it.duplicateInFile).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${data.items.length} dòng, ${addableCount} dòng sẵn sàng gán`
      + (dupCount ? `, ${dupCount} dòng TRÙNG MÃ NHÂN VIÊN trong file (đã bỏ chọn sẵn, tự tick lại nếu vẫn muốn áp dụng).` : '.');
    document.getElementById('hrpfPositionAssignImportPreviewBody').innerHTML = data.items.map((it) => {
      let statusCell;
      if (!it.valid) {
        statusCell = `<span class="text-red-600">⛔ ${escapeHtml(it.errors.join('; '))}</span>`;
      } else {
        statusCell = `<label class="text-xs"><input type="checkbox" data-op-change="onHrpfPositionAssignImportRowToggle" data-arg0="${it._idx}" ${it.action === 'add' ? 'checked' : ''}> Gán chức vụ: ${escapeHtml(it.positionLabel)}</label>`
          + (it.duplicateInFile ? ' <span class="text-amber-700">⚠️ Trùng mã trong file</span>' : '');
      }
      return `<tr class="${!it.valid || it.duplicateInFile ? 'bg-amber-50' : ''}">
        <td class="p-1 font-mono">${escapeHtml(it.employeeCode)}</td>
        <td class="p-1">${escapeHtml(it.dept || '')}</td>
        <td class="p-1">${escapeHtml(it.jobTitle || '')}</td>
        <td class="p-1">${statusCell}</td>
      </tr>`;
    }).join('');
    document.getElementById('hrpfPositionAssignImportPreviewWrap').classList.remove('hidden');
    if (addableCount > 0) document.getElementById('hrpfPositionAssignImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

function onHrpfPositionAssignImportRowToggle(idxStr) {
  const it = hrpfPositionAssignImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.action = (it.action === 'add') ? 'skip' : 'add';
}

async function confirmHrpfPositionAssignImport() {
  const submitItems = hrpfPositionAssignImportPreviewItems.filter(it => it.valid && it.action === 'add');
  if (!submitItems.length) return alert('Chưa chọn dòng nào để gán.');
  try {
    const res = await fetch('/api/hr-profile/position-assign-apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: submitItems.map(it => ({ employeeCode: it.employeeCode, positionKey: it.positionKey })) })
    });
    if (res.status === 401) { handleSessionExpired(); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (HTTP ${res.status})`);
    let msg = `✅ Đã gán chức vụ ${data.updated.length}/${submitItems.length} hồ sơ.`;
    if (data.skipped.length) {
      msg += `\n\n⛔ ${data.skipped.length} dòng bị bỏ qua:\n` + data.skipped.map(s => `- ${s.employeeCode}: ${s.reason}`).join('\n');
    }
    alert(msg);
    closeHrpfPositionAssignImportModal();
    loadHrProfileManageList();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// exportHrpfPositionAssignExcel() (10/2026, theo yêu cầu người dùng) — xuất TRẠNG THÁI Gán Chức Vụ hiện
// tại của toàn bộ hồ sơ đang hiện ở "Quản Lý Hồ Sơ" (_hrpfManageList đã tải sẵn, KHÔNG gọi thêm API nào
// — cùng khuôn exportHrProcessExcel() ở module-hrlifecycle.js: client tự dựng columns/rows rồi gọi route
// dùng chung POST /api/admin/export-xlsx). Dùng để đối chiếu/kiểm tra nhanh "ai đã gán xong, ai còn
// thiếu" sau mỗi đợt Nhập Excel Gán Chức Vụ hàng loạt, KHÔNG thay thế "📊 Xuất Excel" đầy đủ field cá
// nhân của Hồ Sơ Nhân Sự (chỉ 7 cột liên quan trực tiếp chức vụ). Quản Lý Trực Tiếp tự tra qua DB.users
// (username -> managerUsername -> tên) — _hrpfManageList không mang field này (stripForList() không đưa
// managerUsername vào danh sách rút gọn, chỉ có ở Chi Tiết hồ sơ).
function exportHrpfPositionAssignExcel() {
  if (!_hrpfManageList.length) return alert('Chưa có hồ sơ nào để xuất.');
  const columns = [
    { header: 'Mã Nhân Viên', key: 'employeeCode', width: 16 }, { header: 'Họ Và Tên', key: 'fullName', width: 24 },
    { header: 'Phòng Ban/Siêu Thị', key: 'dept', width: 24 }, { header: 'Chức Danh', key: 'jobTitle', width: 22 },
    { header: 'Cấp Bậc', key: 'jobGrade', width: 12 }, { header: 'Vị Trí (Cơ Cấu Tổ Chức)', key: 'positionLabel', width: 28 },
    { header: 'Quản Lý Trực Tiếp', key: 'managerName', width: 22 }, { header: 'Trạng Thái Gán', key: 'assignStatus', width: 14 },
    { header: 'Cập Nhật Lần Cuối', key: 'updatedAt', width: 20 }
  ];
  const data = _hrpfManageList.map(p => {
    const idn = hrpfIdentitySnapshot(p);
    const account = p.username ? (DB.users || []).find(u => u.username === p.username) : null;
    const mgr = account?.managerUsername ? (DB.users || []).find(u => u.username === account.managerUsername) : null;
    return {
      employeeCode: p.employeeCode, fullName: idn.fullName || '', dept: p.dept || '', jobTitle: p.jobTitle || '',
      jobGrade: p.jobGrade || '', positionLabel: p.positionLabel || '', managerName: mgr?.name || '',
      assignStatus: p.positionLabel ? 'Đã gán' : 'Chưa gán', updatedAt: p.updatedAt || ''
    };
  });
  downloadXlsxFromServer('Gan_Chuc_Vu.xlsx', 'Gán Chức Vụ', columns, data);
}

// ===================== Render form dùng chung (ME / MANAGE) =====================
// scope 'ME': chính chủ tự sửa — chỉ SELF_EDITABLE_FIELDS (xem lib/employeeProfile.js), không đổi được
// nationalId/socialInsuranceNo/taxCode/status/username.
// scope 'MANAGE': HR/admin — sửa thêm được HR_ONLY_EDITABLE_FIELDS + đổi trạng thái tay + liên kết TK.
// Mốc tính thâm niên (CẬP NHẬT 10/2026, theo yêu cầu người dùng): ưu tiên THEO THỨ TỰ —
//   1. profile.tenureBaseDate — HR tự ghi đè tay 1 mốc cụ thể khi cần (trường hợp đặc biệt không khớp
//      2 nhánh dưới), xem field mới ở lib/employeeProfile.js (mẫu Excel 90 trường).
//   2. profile.joinDateAtPredecessorUnit — "Ngày vào đơn vị cũ CÙNG TẬP ĐOÀN": nhân viên chuyển nội bộ
//      từ 1 đơn vị khác trong Tập Đoàn sang HCRC thì thâm niên tính từ mốc NÀY (không phải ngày vào
//      HCRC) — đúng yêu cầu "tính năm thâm niên từ ngày vào tập đoàn".
//   3. profile.joinDateAtHcrc — trường hợp vào thẳng HCRC (KHÔNG qua đơn vị khác trong Tập Đoàn) —
//      "tính như bình thường là tính từ ngày onboarding vào HCRC".
//   4. u.startDate (DB.users, "Ngày Vào Làm Việc") — fallback cho hồ sơ CŨ chưa có joinDateAtHcrc (trước
//      đợt 90 trường) để không đổi hành vi hiển thị thâm niên của dữ liệu đã có.
// Chỉ hiển thị tham khảo, không phải field tự tính/lưu riêng.
function hrpfResolveTenureBaseDate(profile) {
  if (profile.tenureBaseDate) return profile.tenureBaseDate;
  if (profile.joinDateAtPredecessorUnit) return profile.joinDateAtPredecessorUnit;
  if (profile.joinDateAtHcrc) return profile.joinDateAtHcrc;
  const u = profile.username ? (DB.users || []).find(x => x.username === profile.username) : null;
  return u?.startDate || null;
}
function hrpfTenureDisplay(profile) {
  const base = hrpfResolveTenureBaseDate(profile);
  const start = base ? new Date(base) : null;
  if (!start || Number.isNaN(start.getTime())) return '—';
  const years = (Date.now() - start.getTime()) / (365.25 * 86400000);
  if (years < 0) return '—';
  return `${Math.round(years * 10) / 10} năm`;
}

// Người phụ thuộc nhân viên tự khai: chờ Nhân Sự xác nhận mới tính giảm trừ thuế.
function hrpfDependentsNote(profile, scope) {
  const p = profile.dependentsPending, r = profile.dependentsRejected, box = (cls, html) => `<div class="text-xs rounded border p-2 mb-1 ${cls}">${html}</div>`;
  if (scope === 'ME') {
    if (p) return box('bg-amber-50 border-amber-200', `⏳ Bản khai gửi lúc ${escapeHtml(p.at)} đang chờ Nhân Sự xác nhận. Chưa tính vào thuế.`);
    return (r ? box('bg-red-50 border-red-200', `⛔ ${escapeHtml(r.byName)} đã từ chối bản khai trước. Lý do: ${escapeHtml(r.reason)}`) : '') + box('bg-gray-50 border-gray-200 text-gray-600', 'Thêm hoặc sửa người phụ thuộc cần Nhân Sự xác nhận rồi mới tính vào thuế.');
  }
  if (!p) return '';
  const can = hrpfCanEdit() && profile.username !== currentUser?.username;
  return box('bg-amber-50 border-amber-200', `<div class="font-semibold mb-1">⏳ Nhân viên tự khai lúc ${escapeHtml(p.at)}, chờ xác nhận (${p.list.length} người). Danh sách này sẽ thay danh sách đang có:</div>
    <div class="space-y-1">${p.list.length ? p.list.map(hrpfDependentRowReadOnlyHtml).join('') : '<p class="italic">Xoá hết người phụ thuộc.</p>'}</div>
    ${can ? `<div class="mt-2 flex gap-2"><button type="button" data-op="reviewHrpfDependents" data-arg0="approve" class="px-2 py-1 rounded text-[11px] font-bold bg-teal-700 text-white hover:bg-teal-800">✅ Xác Nhận</button><button type="button" data-op="reviewHrpfDependents" data-arg0="reject" class="px-2 py-1 rounded text-[11px] font-bold bg-red-600 text-white hover:bg-red-700">⛔ Từ Chối</button></div>` : '<p class="mt-1 text-gray-600">Cần người có quyền Sửa Hồ Sơ Nhân Sự, không phải chính người khai, xác nhận.</p>'}`);
}
async function reviewHrpfDependents(action) {
  const profile = _hrpfManageDetailProfile, approve = action === 'approve'; let reason = '';
  if (!profile?.dependentsPending) return;
  if (approve ? !confirm('Xác nhận danh sách người phụ thuộc này? Bảng lương sẽ tính giảm trừ theo danh sách mới.') : (reason = prompt('Lý do từ chối:')) == null) return;
  if (!approve && !reason.trim()) return alert('⛔ Vui lòng nhập lý do từ chối.');
  try {
    await hrProfileApiCall('POST', `/api/hr-profile/by-code/${encodeURIComponent(profile.employeeCode)}/dependents-review`, { approve, reason, submittedAt: profile.dependentsPending.submittedAt });
    alert(approve ? '✅ Đã xác nhận.' : '✅ Đã từ chối và báo cho nhân viên.');
    await openHrpfDetailModal(profile.employeeCode, _hrpfManageDetailReadOnly); loadHrProfileManageList();
  } catch (err) { alert('⛔ ' + err.message); }
}
function renderHrpfProfileForm(profile, { scope, readOnly, selfVisibleFields } = {}) {
  const idn = hrpfIdentitySnapshot(profile);
  // readOnly: chế độ "👁️ Xem" ở "Quản Lý Hồ Sơ" (KHÁC hẳn scope — scope vẫn là 'MANAGE', chỉ đổi cách
  // hiển thị: mọi input/select/date-picker đổi thành chữ tĩnh, ẩn hết các nút mutate (đổi trạng thái/
  // liên kết tài khoản/lưu/+thêm dòng/xoá dòng người phụ thuộc-học vấn) — KHÔNG phải 1 tầng quyền mới,
  // vẫn cùng quyền hrProfileManage như "✏️ Sửa" (server route GET/PATCH không phân biệt 2 chế độ này).
  const isReadOnly = !!readOnly;
  const editableHrOnly = scope === 'MANAGE' && !isReadOnly;
  // scope MANAGE (HR/admin xem/sửa đầy đủ qua "Quản Lý Hồ Sơ") LUÔN thấy toàn bộ 15 field nhạy cảm —
  // cấu hình "Trường Xem Của Tôi" (hrProfileSelfVisibleFields) KHÔNG áp dụng cho vai trò này, chỉ áp dụng
  // cho scope ME (chính chủ tự xem, xem GET/PATCH /api/hr-profile/me trả về `selfVisibleFields` cùng
  // profile ĐÃ strip sẵn — client chỉ cần biết field nào ĐƯỢC PHÉP hiển thị để không hiện input/label rỗng
  // cho field còn lại, KHÔNG dùng `'field' in profile` để suy đoán như trước 9/2026 — xem lỗi đã vá ở
  // dependentsBlock/educationBlock bên dưới, đúng lỗi tương tự nhưng nay áp dụng cho MỌI field nhạy cảm).
  // Mặc định [] (chưa cấu hình gì) — CHƯA field nào hiển thị, kể cả field "vốn luôn thấy" trước đây
  // (CCCD/BHXH/MST/ngân hàng...) theo đúng yêu cầu người dùng: "quyền được xem chỉ được xem khi tôi chọn
  // trường ở đây".
  const selfVisible = new Set(selfVisibleFields || []);
  const canSee = (field) => scope !== 'ME' || selfVisible.has(field);
  const roField = (label, val) => `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">${label}</label>
    <p class="text-sm text-gray-800">${escapeHtml(val || '—')}</p></div>`;
  const dateInput = (id, val) => `<input type="date" id="${id}" value="${escapeHtml((val || '').slice(0, 10))}" class="w-full border p-1.5 rounded text-sm">`;
  const textInput = (id, val, ph) => `<input id="${id}" value="${escapeHtml(val || '')}" placeholder="${ph || ''}" class="w-full border p-1.5 rounded text-sm">`;
  const dateField = (label, id, val) => isReadOnly ? roField(label, (val || '').slice(0, 10))
    : `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">${label}</label>${dateInput(id, val)}</div>`;
  const textField = (label, id, val) => isReadOnly ? roField(label, val)
    : `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">${label}</label>${textInput(id, val)}</div>`;
  // selectField (11/2026, rà soát "trường có nút select nhưng đang để nhập tay") — cùng khuôn textField
  // ở trên nhưng dựng <select> từ 1 danh mục DB.<catalogKey> (ép chọn đúng giá trị có sẵn, không gõ tự
  // do) — dùng cho Quan Hệ/Quốc Tịch (relationshipTypes/nationalities).
  const selectField = (label, id, val, catalogArr, emptyLabel) => isReadOnly ? roField(label, val)
    : `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">${label}</label>
        <select id="${id}" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">${emptyLabel || '-- Chọn --'}</option>
          ${(catalogArr || []).map(t => `<option value="${escapeHtml(t)}" ${val === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select></div>`;

  const identityBlock = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3 pb-3 border-b">
    ${roField('Mã Nhân Viên', profile.employeeCode)}
    ${editableHrOnly && !personName((DB.users || []).find(u => u.username === profile.username)?.name, profile.username, profile.employeeCode) && !personName((DB.hrProcesses || []).find(p => p.id === profile.processId)?.fullName, profile.employeeCode) ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5" for="hrpfF_fullName">Họ và Tên</label>${textInput('hrpfF_fullName', profile.fullName)}</div>` : roField('Họ và Tên', idn.fullName)}
    ${roField('Phòng Ban / Chức Danh', (idn.dept || '') + (idn.jobTitle ? ' — ' + idn.jobTitle : ''))}
    ${roField('Email công ty', idn.email)}
    ${roField('Số điện thoại', idn.phone)}
    <div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Trạng Thái</label>
      <p>${HRPF_STATUS_BADGES[profile.status] || profile.status}</p></div>
  </div>`;

  // Cấp bậc/Thâm niên/Vị trí kiêm nhiệm/hành chính (GĐ1, 10/2026 — đối chiếu Excel quản lý thủ công Nhân
  // Sự) — KHÔNG thuộc SENSITIVE_FIELDS nên luôn hiển thị (không qua canSee()), chỉ HR/admin (editableHrOnly)
  // sửa được deskLocation/retirementDate/socialInsuranceAtThisUnit. jobGrade LUÔN chỉ đọc (snapshot theo
  // Cơ Cấu Tổ Chức).
  // secondaryPositionsText (11/2026, LỖI ĐÃ VÁ theo yêu cầu người dùng "kiêm nhiệm nhập từ Nhân Sự") —
  // TRƯỚC ĐÂY đọc từ DB.users.secondaryPositions (chỉ hiện đúng khi hồ sơ ĐÃ liên kết tài khoản VPDT, và
  // DB.users không hề là nguồn dữ liệu CHÍNH THỨC — admin có thể tự gõ tay ở màn Sửa Người Dùng, không
  // liên quan gì tới Cơ Cấu Tổ Chức). Nay đọc THẲNG profile.secondaryPositions (nguồn chính thức mới, xem
  // case 'secondaryPositions' ở applyProfileEdit()) — hiện đúng dù hồ sơ CHƯA liên kết tài khoản nào.
  const secondaryPositionsText = (profile.secondaryPositions || [])
    .map(sp => sp.positionLabel || sp.jobTitle || '').filter(Boolean).join('; ');
  const siauValue = profile.socialInsuranceAtThisUnit;
  // employmentType/workSchedule (GĐ2, 10/2026 — đối chiếu file Excel "Trường Thông Tin Tạo Mã") — CÙNG
  // nhóm dữ liệu hành chính như deskLocation/retirementDate/socialInsuranceAtThisUnit (không thuộc
  // SENSITIVE_FIELDS). Danh sách lựa chọn đọc TRỰC TIẾP DB.employmentTypes/DB.workSchedules (admin tự
  // thêm/bớt qua màn Biểu Mẫu, KHÔNG còn mảng cố định gõ tay ở đây — xem CORE_FIELD_MANIFEST.HR_PROFILE).
  const adminInfoBlock = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3 pb-3 border-b">
    ${roField('Cấp bậc', profile.jobGrade)}
    ${roField('Thâm niên', hrpfTenureDisplay(profile))}
    ${roField('Kiêm nhiệm chức danh', secondaryPositionsText)}
    ${editableHrOnly
      ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Vị trí bàn làm việc</label>${textInput('hrpfF_deskLocation', profile.deskLocation)}</div>`
      : roField('Vị trí bàn làm việc', profile.deskLocation)}
    ${editableHrOnly ? dateField('Ngày nghỉ hưu (dự kiến)', 'hrpfF_retirementDate', profile.retirementDate) : roField('Ngày nghỉ hưu (dự kiến)', (profile.retirementDate || '').slice(0, 10))}
    ${editableHrOnly
      ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">BHXH tại đơn vị này</label>
        <select id="hrpfF_socialInsuranceAtThisUnit" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="" ${siauValue == null ? 'selected' : ''}>-- Chưa rõ --</option>
          <option value="1" ${siauValue === true ? 'selected' : ''}>Có</option>
          <option value="0" ${siauValue === false ? 'selected' : ''}>Không</option>
        </select></div>`
      : roField('BHXH tại đơn vị này', siauValue == null ? '' : (siauValue ? 'Có' : 'Không'))}
    ${editableHrOnly
      ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Hình thức làm việc</label>
        <select id="hrpfF_employmentType" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Chưa rõ --</option>
          ${(DB.employmentTypes || []).map(t => `<option value="${escapeHtml(t)}" ${profile.employmentType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select></div>`
      : roField('Hình thức làm việc', profile.employmentType)}
    ${editableHrOnly
      ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Thời gian làm việc</label>
        <select id="hrpfF_workSchedule" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Chưa rõ --</option>
          ${(DB.workSchedules || []).map(t => `<option value="${escapeHtml(t)}" ${profile.workSchedule === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select></div>`
      : roField('Thời gian làm việc', profile.workSchedule)}
  </div>`;

  // 11 field HÀNH CHÍNH MỚI, KHÔNG nhạy cảm (10/2026, mẫu Excel 90 trường "Template_Quan_ly_ho_so_nhan_su")
  // — cùng nhóm/cơ chế hiển thị như adminInfoBlock ở trên (luôn hiện, chỉ HR sửa qua editableHrOnly).
  const legalEntityValue = profile.legalEntity;
  const adminInfoBlock2 = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3 pb-3 border-b">
    ${editableHrOnly
      ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Đơn vị (pháp nhân)</label>
        <select id="hrpfF_legalEntity" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Chưa rõ --</option>
          ${(DB.legalEntities || []).map(t => `<option value="${escapeHtml(t)}" ${legalEntityValue === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select></div>`
      : roField('Đơn vị (pháp nhân)', legalEntityValue)}
    ${editableHrOnly ? textField('Email liên hệ công việc', 'hrpfF_workEmail', profile.workEmail) : roField('Email liên hệ công việc', profile.workEmail)}
    ${editableHrOnly ? textField('Kiêm nhiệm chức danh (ghi chú)', 'hrpfF_concurrentJobTitle', profile.concurrentJobTitle) : roField('Kiêm nhiệm chức danh (ghi chú)', profile.concurrentJobTitle)}
    ${editableHrOnly ? textField('Đơn vị điều chuyển nội bộ gần nhất', 'hrpfF_lastInternalTransferUnit', profile.lastInternalTransferUnit) : roField('Đơn vị điều chuyển nội bộ gần nhất', profile.lastInternalTransferUnit)}
    ${editableHrOnly ? textField('Lý do điều chuyển nội bộ', 'hrpfF_lastInternalTransferReason', profile.lastInternalTransferReason) : roField('Lý do điều chuyển nội bộ', profile.lastInternalTransferReason)}
    ${editableHrOnly ? dateField('Ngày vào đơn vị cũ cùng Tập Đoàn', 'hrpfF_joinDateAtPredecessorUnit', profile.joinDateAtPredecessorUnit) : roField('Ngày vào đơn vị cũ cùng Tập Đoàn', (profile.joinDateAtPredecessorUnit || '').slice(0, 10))}
    ${editableHrOnly ? dateField('Ngày vào HCRC', 'hrpfF_joinDateAtHcrc', profile.joinDateAtHcrc) : roField('Ngày vào HCRC', (profile.joinDateAtHcrc || '').slice(0, 10))}
    ${editableHrOnly ? dateField('Ngày tính thâm niên', 'hrpfF_tenureBaseDate', profile.tenureBaseDate) : roField('Ngày tính thâm niên', (profile.tenureBaseDate || '').slice(0, 10))}
    ${editableHrOnly ? dateField('Ngày nhận đơn/thông tin nghỉ', 'hrpfF_resignationNoticeDate', profile.resignationNoticeDate) : roField('Ngày nhận đơn/thông tin nghỉ', (profile.resignationNoticeDate || '').slice(0, 10))}
    ${editableHrOnly ? dateField('Ngày dự kiến chấm dứt HĐLĐ', 'hrpfF_resignationExpectedDate', profile.resignationExpectedDate) : roField('Ngày dự kiến chấm dứt HĐLĐ', (profile.resignationExpectedDate || '').slice(0, 10))}
  </div>
  <div class="pb-3 border-b">
    <label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Quá trình công tác</label>
    ${editableHrOnly
      ? `<textarea id="hrpfF_careerHistoryNote" rows="2" class="w-full border p-1.5 rounded text-sm">${escapeHtml(profile.careerHistoryNote || '')}</textarea>`
      : `<p class="text-sm text-gray-800 whitespace-pre-wrap">${escapeHtml(profile.careerHistoryNote || '—')}</p>`}
  </div>`;

  // adminInfoBlock3 (10/2026, báo cáo rà soát mẫu Excel mới) — 8 cột ĐỌC LIVE từ users/hrProcesses, gộp
  // sẵn vào `profile` ở response server (xem resolveWiredReadOnlyFields(), lib/employeeProfile.js) —
  // TOÀN BỘ CHỈ-XEM ở đây (trừ contactPhone, field THẬT trên employeeProfiles, sửa như field hành chính
  // khác), không qua applyProfileEdit() vì không thuộc employeeProfiles. Mã/Họ Tên QLTT + QL cấp trên lấy
  // từ Cơ Cấu Tổ Chức (users.managerUsername), tự cập nhật nếu đổi quản lý — không cần HR tự gõ lại.
  const managerChainText = [profile.managerUsername, profile.managerName].filter(Boolean).join(' — ');
  const managerManagerChainText = [profile.managerManagerUsername, profile.managerManagerName].filter(Boolean).join(' — ');
  const adminInfoBlock3 = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3 pb-3 border-b">
    ${editableHrOnly ? textField('Điện thoại liên hệ', 'hrpfF_contactPhone', profile.contactPhone) : roField('Điện thoại liên hệ', profile.contactPhone)}
    ${roField('Mã bộ phận', profile.deptCode)}
    ${roField('Khối/Ban', profile.khoiBan)}
    ${roField('Mã/Họ Tên QLTT', managerChainText)}
    ${roField('Mã/Họ Tên QL cấp trên', managerManagerChainText)}
    ${roField('Lý do nghỉ việc/chuyển việc', profile.resignationReason)}
    ${roField('Ngày nghỉ việc thực tế', (profile.actualEndDate || profile.lastWorkingDate || '').slice(0, 10))}
  </div>${editableHrOnly ? `<div class="text-[11px] text-gray-600 pb-3 border-b"><b>Các ô chỉ xem ở trên sửa ở đâu:</b> Mã bộ phận lấy ở Cơ Cấu Tổ Chức (sửa phòng ban, ô Mã Bộ Phận; để trống thì tự đặt theo viết tắt của tên). Khối/Ban và quản lý trực tiếp lấy từ tài khoản, sửa ở Hệ Thống → Người Dùng${profile.username ? '' : ' (<b class="text-amber-700">hồ sơ này chưa liên kết tài khoản nên đang trống</b>)'}. Lý do và ngày nghỉ việc lấy từ quy trình Offboarding.</div>` : ''}`;

  const manageActionsBlock = (scope !== 'MANAGE' || isReadOnly) ? '' : `<div class="flex flex-wrap items-center gap-2 pb-3 border-b">
    <button type="button" data-op="toggleHrpfManualStatus" class="px-2.5 py-1.5 rounded text-xs font-bold bg-amber-600 text-white hover:bg-amber-700">
      ${profile.status === 'ON_LEAVE' ? '↩️ Chuyển về Đang làm việc' : '🌙 Chuyển sang Nghỉ dài hạn'}
    </button>
    ${profile.username ? `<div class="flex items-center gap-1">
      ${!_hrpfShowRelinkInput
        ? `<button type="button" data-op="toggleHrpfRelinkAccountInput" class="px-2.5 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700 hover:bg-gray-300">🔁 Đổi tài khoản liên kết</button>`
        : `<input id="hrpfRelinkAccountInput" data-sdd-list="systemUsersDatalist" autocomplete="off" data-op-input="resolveHrpfRelinkAccountInput" data-arg-value="0" placeholder="Gõ tên/tài khoản VPDT mới..." class="border p-1.5 rounded text-xs w-64">
      <input type="hidden" id="hrpfRelinkAccountUsername">
      <button type="button" data-op="confirmHrpfRelinkAccount" class="px-2.5 py-1.5 rounded text-xs font-bold bg-blue-600 text-white hover:bg-blue-700">🔁 Xác Nhận Đổi</button>
      <button type="button" data-op="toggleHrpfRelinkAccountInput" class="px-2 py-1.5 rounded text-xs font-bold bg-gray-100 text-gray-600 hover:bg-gray-200">Huỷ</button>`}
    </div>` : (() => {
      // Gợi ý tự động liên kết (11/2026, mở rộng tự động liên kết sang hồ sơ ĐÃ CÓ sẵn chưa liên kết —
      // xem hrpfFindAutoLinkableAccount() ở trên) — CHỈ pre-fill sẵn ô nhập, KHÔNG tự lưu gì, HR vẫn phải
      // tự bấm "🔗 Liên Kết Tài Khoản VPDT" để xác nhận (server Zero-Trust tự validate lại từ đầu).
      const autoMatch = hrpfFindAutoLinkableAccount(profile.employeeCode);
      const autoLabel = autoMatch ? `${autoMatch.name} — ${autoMatch.dept || 'Chưa rõ phòng'} (${autoMatch.username})` : '';
      return `<div class="flex flex-col gap-1">
      ${autoMatch ? `<div class="text-[11px] text-indigo-700 font-semibold">🔗 Gợi ý tự động khớp Mã NV "${escapeHtml(profile.employeeCode)}" — bấm "Liên Kết" để xác nhận</div>` : ''}
      <div class="flex items-center gap-1">
        <input id="hrpfLinkAccountInput" data-sdd-list="systemUsersDatalist" autocomplete="off" data-op-input="resolveHrpfLinkAccountInput" data-arg-value="0" placeholder="Gõ tên/tài khoản VPDT để liên kết..." value="${escapeHtml(autoLabel)}" class="border p-1.5 rounded text-xs w-64">
        <input type="hidden" id="hrpfLinkAccountUsername" value="${escapeHtml(autoMatch?.username || '')}">
        <button type="button" data-op="confirmHrpfLinkAccount" class="px-2.5 py-1.5 rounded text-xs font-bold bg-blue-600 text-white hover:bg-blue-700">🔗 Liên Kết Tài Khoản VPDT</button>
      </div>
    </div>`;
    })()}
  </div>`;

  // Gán/Đổi Chức Vụ — LUÔN chọn từ Cơ Cấu Tổ Chức (không gõ tự do), mỗi lần đổi tự ghi vào
  // positionHistory[] (xem applyPositionAssignment() ở lib/employeeProfile.js). Chỉ HR/admin (scope
  // MANAGE, không phải readOnly) — mirror khối "Liên Kết Tài Khoản" ở trên.
  // Hồ sơ của chính mình: khoá, máy chủ cũng chặn (employeeProfile.assertNotOwnPosition).
  const positionAssignBlock = (scope !== 'MANAGE' || isReadOnly) ? '' : profile.username && profile.username === currentUser?.username ? `<div class="pb-3 border-b" id="hrpfOwnPositionLocked">
    <div class="text-[11px] font-semibold text-gray-500 mb-1">🏷️ Chức Vụ hiện tại: <span class="font-normal text-gray-700">${escapeHtml(profile.positionLabel || '(chưa gán)')}</span></div>
    <p class="bg-amber-50 border border-amber-200 text-amber-900 rounded p-2 text-xs">🔒 Bạn không tự đổi Chức Vụ của chính mình được. Nhờ người khác trong Nhân Sự đổi giúp.</p>
  </div>` : `<div class="pb-3 border-b">
    <label class="block text-[11px] font-semibold text-gray-500 mb-1">🏷️ Chức Vụ hiện tại: <span class="font-normal text-gray-700">${escapeHtml(profile.positionLabel || '(chưa gán)')}</span></label>
    <div class="flex flex-wrap items-center gap-1">
      <input id="hrpfAssignPositionInput" data-sdd-list="hrpfPositionDatalist" autocomplete="off" data-op-input="resolveHrpfAssignPositionInput" data-arg-value="0" placeholder="Gõ tên chức vụ mới..." class="border p-1.5 rounded text-xs w-56">
      <input type="hidden" id="hrpfAssignPositionKey">
      <input type="date" id="hrpfAssignPositionDate" class="border p-1.5 rounded text-xs" title="Ngày hiệu lực (mặc định hôm nay)">
      <input id="hrpfAssignPositionNote" placeholder="Ghi chú (VD số QĐ bổ nhiệm)" class="border p-1.5 rounded text-xs flex-1 min-w-[10rem]">
      <input type="file" id="hrpfAssignPositionFile" accept=".pdf,.docx,.jpg,.jpeg,.png" title="Quyết định đính kèm (tuỳ chọn)" class="border p-1 bg-white rounded text-[11px]">
      <button type="button" data-op="confirmHrpfAssignPosition" class="px-2.5 py-1.5 rounded text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700">🏷️ Gán/Đổi Chức Vụ</button>
    </div>
  </div>`;

  // Khối Hợp Đồng Lao Động (CHỈ XEM, 10/2026 — theo xác nhận người dùng "Chỉ XEM, sửa thì bấm sang Hợp
  // Đồng Lao Động") — nạp bất đồng bộ CÙNG lúc với Lịch Sử Nhân Sự (loadHrpfHistory() đọc thêm
  // `currentContract` từ CHÍNH route GET .../history, không gọi route riêng) — cùng 1 điều kiện quyền
  // (hrProfileManage + hrContractManage) vì đây cũng là dữ liệu lương/hợp đồng nhạy cảm. Đây là nguồn
  // DUY NHẤT hiển thị ~17 cột lương/phụ cấp/loại HĐ trên màn Hồ Sơ — KHÔNG lưu trùng vào employeeProfiles
  // (đọc LIVE từ laborContracts mỗi lần mở, tự động khớp đúng hợp đồng đang hiệu lực, không có rủi ro 2
  // nguồn dữ liệu lệch nhau như đã phân tích với người dùng).
  const contractBlock = scope !== 'MANAGE' ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">📄 Hợp Đồng Lao Động hiện tại (chỉ xem)</label>
      <button type="button" data-op="gotoHrpfContractModule" data-arg0="${escapeHtml(profile.employeeCode)}" class="text-[11px] text-teal-600 font-bold hover:underline">↗️ Sửa ở Hợp Đồng Lao Động</button>
    </div>
    <div id="hrpfContractBox" class="hidden max-h-64 overflow-y-auto border rounded p-2 bg-gray-50"></div>
  </div>`;

  // Lịch Sử Nhân Sự — nạp bất đồng bộ qua loadHrpfHistory() (gọi từ openHrpfDetailModal()), chỉ hiện
  // (kể cả chế độ chỉ xem) khi người xem có ĐỦ CẢ hrProfileManage LẪN hrContractManage/admin — xem chú
  // thích quyền ở route GET .../history (routes/employeeProfile.js).
  const historyBlock = scope !== 'MANAGE' ? '' : `<div class="mt-3 pt-3 border-t">
    <label class="block text-[11px] font-semibold text-gray-500 mb-1">📜 Lịch Sử Nhân Sự (chức vụ + hợp đồng lao động)</label>
    <div id="hrpfHistoryBox" class="hidden max-h-64 overflow-y-auto border rounded p-2 bg-gray-50"></div>
  </div>`;

  const personalBlock = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3">
    ${canSee('dateOfBirth') ? dateField('Ngày sinh', 'hrpfF_dateOfBirth', profile.dateOfBirth) : ''}
    ${canSee('gender') ? (isReadOnly ? roField('Giới tính', profile.gender) : `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Giới tính</label>
      <select id="hrpfF_gender" class="w-full border p-1.5 rounded text-sm bg-white">
        <option value="">-- Chọn --</option>
        ${HRPF_GENDERS.map(g => `<option value="${g}" ${profile.gender === g ? 'selected' : ''}>${g}</option>`).join('')}
      </select></div>`) : ''}
    ${canSee('permanentAddress') ? textField('Địa chỉ thường trú', 'hrpfF_permanentAddress', profile.permanentAddress) : ''}
    ${canSee('currentAddress') ? textField('Địa chỉ hiện tại', 'hrpfF_currentAddress', profile.currentAddress) : ''}
    ${canSee('personalEmail') ? textField('Email cá nhân', 'hrpfF_personalEmail', profile.personalEmail) : ''}
    ${canSee('emergencyContactName') ? textField('Người liên hệ khẩn cấp', 'hrpfF_emergencyContactName', profile.emergencyContactName) : ''}
    ${canSee('emergencyContactPhone') ? textField('SĐT liên hệ khẩn cấp', 'hrpfF_emergencyContactPhone', profile.emergencyContactPhone) : ''}
    ${canSee('emergencyContactRelationship') ? selectField('Quan hệ', 'hrpfF_emergencyContactRelationship', profile.emergencyContactRelationship, DB.relationshipTypes) : ''}
    ${canSee('bankAccountNo') ? textField('Số tài khoản ngân hàng', 'hrpfF_bankAccountNo', profile.bankAccountNo) : ''}
    ${canSee('bankName') ? textField('Ngân hàng', 'hrpfF_bankName', profile.bankName) : ''}
    ${canSee('bankAccountHolderName') ? textField('Tên chủ tài khoản ngân hàng', 'hrpfF_bankAccountHolderName', profile.bankAccountHolderName) : ''}
    ${canSee('nationality') ? selectField('Quốc tịch', 'hrpfF_nationality', profile.nationality, DB.nationalities) : ''}
    ${canSee('maritalStatus') ? selectField('Tình trạng hôn nhân', 'hrpfF_maritalStatus', profile.maritalStatus, DB.maritalStatuses) : ''}
  </div>`;

  const hrOnlyFieldsHtml = [
    // nationalId (11/2026, theo yêu cầu người dùng — "giới hạn cccd là 12 số, thừa thiếu đều báo nhập
    // lại") — maxlength="12" + inputmode="numeric" chỉ là gợi ý nhập liệu (gõ tay trên điện thoại hiện
    // bàn phím số, không cho gõ dư quá 12 ký tự); CHẶN THẬT vẫn ở server (case 'nationalId' trong
    // applyProfileEdit(), lib/employeeProfile.js — ĐÚNG 12 số, không hơn không kém) vì client có thể bị
    // bỏ qua (dán giá trị, DevTools...).
    canSee('nationalId') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Số CCCD/CMND</label>${editableHrOnly ? `<input id="hrpfF_nationalId" value="${escapeHtml(profile.nationalId || '')}" maxlength="12" inputmode="numeric" placeholder="Đúng 12 số" class="w-full border p-1.5 rounded text-sm">` : roField('', profile.nationalId)}</div>` : '',
    canSee('socialInsuranceNo') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Số Sổ BHXH</label>${editableHrOnly ? textInput('hrpfF_socialInsuranceNo', profile.socialInsuranceNo) : roField('', profile.socialInsuranceNo)}</div>` : '',
    canSee('taxCode') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Mã số thuế TNCN</label>${editableHrOnly ? textInput('hrpfF_taxCode', profile.taxCode) : roField('', profile.taxCode)}</div>` : '',
    canSee('nationalIdIssueDate') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Ngày cấp CCCD/CMND</label>${editableHrOnly ? dateInput('hrpfF_nationalIdIssueDate', profile.nationalIdIssueDate) : roField('', (profile.nationalIdIssueDate || '').slice(0, 10))}</div>` : '',
    // nationalIdIssuePlace (10/2026, mẫu Excel 90 trường) — CHUYỂN từ ô gõ tự do sang <select> đối chiếu
    // DB.nationalIdIssuePlaces, khớp đúng case 'nationalIdIssuePlace' (enum) đã đổi ở applyProfileEdit().
    canSee('nationalIdIssuePlace') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Nơi cấp CCCD/CMND</label>${editableHrOnly
      ? `<select id="hrpfF_nationalIdIssuePlace" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Chưa rõ --</option>
          ${(DB.nationalIdIssuePlaces || []).map(t => `<option value="${escapeHtml(t)}" ${profile.nationalIdIssuePlace === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select>`
      : roField('', profile.nationalIdIssuePlace)}</div>` : '',
    // 6 field NHẠY CẢM MỚI (10/2026, mẫu Excel 90 trường "Template_Quan_ly_ho_so_nhan_su") — cùng khuôn
    // canSee()/editableHrOnly như nationalId/socialInsuranceNo ở trên (chỉ HR sửa, mặc định ẨN khỏi chính
    // chủ/quản lý trực tiếp tới khi admin chủ động mở — xem SENSITIVE_FIELDS ở lib/employeeProfile.js).
    canSee('emergencyContactAddress') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Địa chỉ người liên hệ khẩn cấp</label>${editableHrOnly ? textInput('hrpfF_emergencyContactAddress', profile.emergencyContactAddress) : roField('', profile.emergencyContactAddress)}</div>` : '',
    canSee('specialLaborStatus') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Đối tượng lao động đặc biệt</label>${editableHrOnly
      ? `<select id="hrpfF_specialLaborStatus" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Không --</option>
          ${(DB.specialLaborStatuses || []).map(t => `<option value="${escapeHtml(t)}" ${profile.specialLaborStatus === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select>`
      : roField('', profile.specialLaborStatus)}</div>` : '',
    canSee('currentWorkStatusDetail') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Tình trạng làm việc hiện tại (chi tiết)</label>${editableHrOnly
      ? `<select id="hrpfF_currentWorkStatusDetail" class="w-full border p-1.5 rounded text-sm bg-white">
          <option value="">-- Không --</option>
          ${(DB.currentWorkStatusDetails || []).map(t => `<option value="${escapeHtml(t)}" ${profile.currentWorkStatusDetail === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select>`
      : roField('', profile.currentWorkStatusDetail)}</div>` : '',
    canSee('currentWorkStatusFrom') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Từ ngày (tình trạng làm việc)</label>${editableHrOnly ? dateInput('hrpfF_currentWorkStatusFrom', profile.currentWorkStatusFrom) : roField('', (profile.currentWorkStatusFrom || '').slice(0, 10))}</div>` : '',
    canSee('currentWorkStatusTo') ? `<div><label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Đến ngày (tình trạng làm việc)</label>${editableHrOnly ? dateInput('hrpfF_currentWorkStatusTo', profile.currentWorkStatusTo) : roField('', (profile.currentWorkStatusTo || '').slice(0, 10))}</div>` : ''
  ].filter(Boolean).join('');
  // hrNote (10/2026, mẫu Excel 90 trường) — textarea riêng (2000 ký tự), tách khỏi grid 3 cột như
  // careerHistoryNote ở adminInfoBlock2 (ghi chú dài, không hợp hiển thị ô nhỏ 1/3 hàng).
  const hrNoteBlock = !canSee('hrNote') ? '' : `<div class="mt-3 pt-3 border-t">
    <label class="block text-[11px] font-semibold text-gray-500 mb-0.5">Ghi chú nhân sự</label>
    ${editableHrOnly
      ? `<textarea id="hrpfF_hrNote" rows="2" class="w-full border p-1.5 rounded text-sm">${escapeHtml(profile.hrNote || '')}</textarea>`
      : `<p class="text-sm text-gray-800 whitespace-pre-wrap">${escapeHtml(profile.hrNote || '—')}</p>`}
  </div>`;
  const hrOnlyBlock = !hrOnlyFieldsHtml ? '' : `<div class="grid grid-cols-2 md:grid-cols-3 gap-3 mt-3 pt-3 border-t">${hrOnlyFieldsHtml}</div>`;

  // scope MANAGE: LUÔN hiện (HR/admin xem/sửa đầy đủ, không phụ thuộc cấu hình trường xem). scope ME:
  // chỉ hiện khi admin đã mở field 'dependents'/'education' ở "🛠️ Trường Xem Của Tôi" — dùng ĐÚNG tín
  // hiệu canSee() tường minh nhận từ server (selfVisibleFields), KHÔNG suy đoán qua key có/thiếu trong
  // object profile nữa (lỗi ĐÃ VÁ trước đây ở đây khi còn dùng `'nationalId' in profile`/`'dependents' in
  // profile` làm tín hiệu — hồ sơ cũ tạo trước khi 2 field này ra đời thiếu key này một cách TỰ NHIÊN,
  // không liên quan gì tới quyền xem, khiến khối "+ Thêm dòng" biến mất nhầm cho người CÓ đủ quyền).
  // Nhân viên đang có bản khai chờ xác nhận thì sửa tiếp trên bản đó. Nhân Sự không tự sửa người phụ thuộc của chính mình ở màn Quản Lý.
  const shownDependents = scope === 'ME' && profile.dependentsPending ? profile.dependentsPending.list : profile.dependents, ownInManage = scope === 'MANAGE' && !!profile.username && profile.username === currentUser?.username;
  const dependentsBlock = !canSee('dependents') ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">👨‍👩‍👧 Người phụ thuộc</label>
      ${isReadOnly || ownInManage ? '' : '<button type="button" data-op="addHrpfDependentRow" class="text-[11px] font-bold text-teal-700 hover:underline">+ Thêm dòng</button>'}
    </div>
    ${hrpfDependentsNote(profile, scope)}
    <div ${ownInManage ? '' : 'id="hrpfDependentsRows" '}class="space-y-1">${isReadOnly || ownInManage
      ? ((profile.dependents || []).length ? (profile.dependents || []).map(hrpfDependentRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>')
      : (shownDependents || []).map(hrpfDependentRowHtml).join('')}</div>
  </div>`;

  const educationBlock = !canSee('education') ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">🎓 Học vấn</label>
      ${isReadOnly ? '' : '<button type="button" data-op="addHrpfEducationRow" class="text-[11px] font-bold text-teal-700 hover:underline">+ Thêm dòng</button>'}
    </div>
    <div id="hrpfEducationRows" class="space-y-1">${isReadOnly
      ? ((profile.education || []).length ? (profile.education || []).map(hrpfEducationRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>')
      : (profile.education || []).map(hrpfEducationRowHtml).join('')}</div>
  </div>`;

  // Kỷ luật (10/2026, theo yêu cầu người dùng, đối chiếu mục "Số kỷ luật" ở mẫu Excel Bao_cao_thang) —
  // v33.24: hồ sơ của chính mình thì Kỷ luật, Bổ nhiệm/Điều động chỉ xem và không gửi lên (máy chủ cấm tự ghi, trước đây chặn luôn cả lần lưu).
  // CHỈ scope MANAGE (HR/admin), KHÔNG BAO GIỜ hiện ở scope ME — gợi ý Loại kỷ luật từ DB.disciplinaryTypes.
  const disciplinaryBlock = scope !== 'MANAGE' ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">⚠️ Kỷ luật</label>
      ${isReadOnly || ownInManage ? '' : '<button type="button" data-op="addHrpfDisciplinaryRow" class="text-[11px] font-bold text-teal-700 hover:underline">+ Thêm dòng</button>'}
    </div>
    <div ${ownInManage ? '' : 'id="hrpfDisciplinaryRows" '}class="space-y-1">${isReadOnly || ownInManage
      ? ((profile.disciplinaryActions || []).length ? (profile.disciplinaryActions || []).map(hrpfDisciplinaryRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>')
      : (profile.disciplinaryActions || []).map(hrpfDisciplinaryRowHtml).join('')}</div>
  </div>`;

  // Bổ nhiệm/Điều động (11/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "DATA_DIEUCHUYEN&THU
  // THACH") — cùng khuôn disciplinaryBlock ngay trên (CHỈ scope MANAGE, không bao giờ hiện ở scope ME).
  const transfersBlock = scope !== 'MANAGE' ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">🔀 Bổ nhiệm/Điều động</label>
      ${isReadOnly || ownInManage ? '' : '<button type="button" data-op="addHrpfTransferRow" class="text-[11px] font-bold text-teal-700 hover:underline">+ Thêm dòng</button>'}
    </div>
    <div ${ownInManage ? '' : 'id="hrpfTransferRows" '}class="space-y-1">${isReadOnly || ownInManage
      ? ((profile.transfers || []).length ? (profile.transfers || []).map(hrpfTransferRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>')
      : (profile.transfers || []).map(hrpfTransferRowHtml).join('')}</div>
  </div>`;

  // Vị Trí Kiêm Nhiệm (11/2026, theo yêu cầu người dùng — "kiêm nhiệm nhập từ Nhân Sự, link sang Quản
  // Lý Người Dùng cho phần phê duyệt, vì phải xuất phát từ nhân sự") — cùng khuôn transfersBlock ngay
  // trên (CHỈ scope MANAGE), nhưng picker LUÔN chọn từ node POSITION thật trong Cơ Cấu Tổ Chức đang áp
  // dụng (dùng CHUNG #hrpfPositionDatalist với "🏷️ Gán/Đổi Chức Vụ", xem populateHrpfPositionDatalist()).
  // Cho phép NHIỀU dòng (kiêm nhiệm nhiều vị trí, kể cả phòng ban khác) — KHÔNG tính vào headcountQuota
  // của node, CHỈ phục vụ Báo Cáo Kiêm Nhiệm (Nhân Sự → Báo Cáo → 🔀 Kiêm Nhiệm) + tự động đồng bộ 1
  // CHIỀU sang user.secondaryPositions[] khi hồ sơ đã liên kết tài khoản (xem PATCH /by-code,
  // routes/employeeProfile.js) — ô "Vị Trí Kiêm Nhiệm" ở màn Sửa Người Dùng từ nay KHOÁ (chỉ đọc) cho
  // tài khoản đã liên kết, không còn tự nhập tay song song gây lệch 2 nguồn.
  const secondaryPositionsBlock = scope !== 'MANAGE' ? '' : `<div class="mt-3 pt-3 border-t">
    <div class="flex items-center justify-between mb-1">
      <label class="block text-[11px] font-semibold text-gray-500">🏷️ Vị Trí Kiêm Nhiệm</label>
      ${isReadOnly || (ownInManage && !currentUser.perms?.hrSecondarySelfAssign) ? '' : '<button type="button" data-op="addHrpfSecondaryPositionRow" class="text-[11px] font-bold text-teal-700 hover:underline">+ Thêm vị trí</button>'}
    </div>
    ${ownInManage && !isReadOnly ? secondarySelfNoteHTML({ allowed: !!currentUser.perms?.hrSecondarySelfAssign, above: !!currentUser.perms?.hrSecondarySelfAssignAbove, mine: _hrpfPositionSelf?.mine }) : ''}
    <div id="hrpfSecondaryPositionRows" class="space-y-1">${isReadOnly
      ? ((profile.secondaryPositions || []).length ? (profile.secondaryPositions || []).map(hrpfSecondaryPositionRowReadOnlyHtml).join('') : '<p class="text-xs text-gray-400 italic">Không có.</p>')
      : (profile.secondaryPositions || []).map(hrpfSecondaryPositionRowHtml).join('')}</div>
  </div>`;

  const saveBtn = isReadOnly ? '' : (scope === 'ME'
    ? `<button type="button" data-op="saveHrpfMyProfile" class="px-3 py-1.5 rounded text-xs font-bold bg-teal-700 text-white hover:bg-teal-800">💾 Lưu Hồ Sơ</button>`
    : `<button type="button" data-op="saveHrpfManageProfile" class="px-3 py-1.5 rounded text-xs font-bold bg-teal-700 text-white hover:bg-teal-800">💾 Lưu Hồ Sơ</button>`);

  // 9/2026: cấu hình "🛠️ Trường Xem Của Tôi" (hrProfileSelfVisibleFields) — mặc định CHƯA field nhạy cảm
  // nào hiển thị (opt-in, cùng nguyên tắc quản lý trực tiếp) — chỉ hiện ghi chú này ở scope ME.
  const selfHiddenNote = scope !== 'ME' ? '' : `<p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mb-3">
    ℹ️ Các trường thông tin cá nhân/nhạy cảm (ngày sinh, giới tính, địa chỉ, liên hệ khẩn cấp, CCCD, ngân
    hàng, BHXH, MST, người phụ thuộc, học vấn...) chỉ hiển thị khi HR/Admin đã cấu hình mở ở
    "🛠️ Trường Xem Của Tôi". Liên hệ HR nếu bạn cần xem/bổ sung trường chưa hiển thị.</p>`;

  return `${selfHiddenNote}${identityBlock}${scope === 'MANAGE' ? hrpfRehireBlock(profile) : ''}${adminInfoBlock}${adminInfoBlock2}${adminInfoBlock3}${manageActionsBlock}${positionAssignBlock}<div class="pt-3">${personalBlock}${hrOnlyBlock}${hrNoteBlock}${dependentsBlock}${educationBlock}${disciplinaryBlock}${transfersBlock}${secondaryPositionsBlock}</div>
    <div class="pt-3 mt-1 flex justify-end">${saveBtn}</div>${contractBlock}${historyBlock}`;
}

// HRPF_TRANSFER_TYPE_LABELS/HRPF_TRANSFER_STATUS_LABELS (11/2026) — mirror thuần client của
// TRANSFER_TYPE_LABELS/TRANSFER_STATUS_LABELS ở lib/employeeProfile.js (server là nguồn validate thật,
// đây chỉ phục vụ hiển thị/chọn trên form — cùng khuôn HRC_STATUS_LABELS ở module-hopdonglaodong.js).
const HRPF_TRANSFER_TYPE_LABELS = {
  APPOINTMENT: 'Bổ nhiệm', DISMISSAL: 'Miễn nhiệm', TRANSFER: 'Điều động',
  TRANSFER_DISMISSAL: 'Điều động & Miễn nhiệm', TRANSFER_APPOINTMENT: 'Điều động & Bổ nhiệm'
};
const HRPF_TRANSFER_STATUS_LABELS = { IN_PROBATION: 'Đang thử thách', CONFIRMED: 'Đã xác nhận', CANCELLED: 'Đã huỷ' };
function hrpfTransferRowHtml(item) {
  const it = item || {};
  return `<div class="border rounded p-2 space-y-1 hrpf-transfer-row" data-id="${escapeHtml(it.id || '')}">
    <div class="grid grid-cols-3 gap-1 items-center">
      <select class="border p-1 rounded text-xs bg-white hrpf-trf-type">
        ${Object.entries(HRPF_TRANSFER_TYPE_LABELS).map(([k, label]) => `<option value="${k}" ${it.type === k ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
      </select>
      <select class="border p-1 rounded text-xs bg-white hrpf-trf-status">
        <option value="">-- Trạng thái (tự suy ra nếu bỏ trống) --</option>
        ${Object.entries(HRPF_TRANSFER_STATUS_LABELS).map(([k, label]) => `<option value="${k}" ${it.status === k ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
      </select>
      <div class="flex justify-end">
        <button type="button" data-op="removeHrpfRow" data-arg0="transfer" data-arg-el="1" class="text-red-500 hover:text-red-700 text-xs">✕ Xoá dòng</button>
      </div>
    </div>
    <div class="grid grid-cols-2 gap-1 items-center">
      <input value="${escapeHtml(it.oldUnit || '')}" placeholder="Đơn vị cũ" class="border p-1 rounded text-xs hrpf-trf-oldunit">
      <input value="${escapeHtml(it.newUnit || '')}" placeholder="Đơn vị mới" class="border p-1 rounded text-xs hrpf-trf-newunit">
    </div>
    <div class="grid grid-cols-2 gap-1 items-center">
      <div>
        <label class="block text-[10px] text-gray-400">Thời gian điều chuyển — Từ ngày</label>
        <input type="date" value="${escapeHtml((it.transferFromDate || '').slice(0, 10))}" class="border p-1 rounded text-xs w-full hrpf-trf-fromdate">
      </div>
      <div>
        <label class="block text-[10px] text-gray-400">Đến ngày (nếu có)</label>
        <input type="date" value="${escapeHtml((it.transferToDate || '').slice(0, 10))}" class="border p-1 rounded text-xs w-full hrpf-trf-todate">
      </div>
    </div>
    <div class="grid grid-cols-2 gap-1 items-center">
      <div>
        <label class="block text-[10px] text-gray-400">Thời gian thử thách — Từ ngày</label>
        <input type="date" value="${escapeHtml((it.probationFromDate || '').slice(0, 10))}" class="border p-1 rounded text-xs w-full hrpf-trf-probfrom">
      </div>
      <div>
        <label class="block text-[10px] text-gray-400">Đến ngày</label>
        <input type="date" value="${escapeHtml((it.probationToDate || '').slice(0, 10))}" class="border p-1 rounded text-xs w-full hrpf-trf-probto">
      </div>
    </div>
    <input value="${escapeHtml(it.note || '')}" placeholder="Ghi chú" class="border p-1 rounded text-xs w-full hrpf-trf-note">
  </div>`;
}
function hrpfTransferRowReadOnlyHtml(item) {
  const it = item || {};
  return `<div class="text-xs py-0.5 border-b border-gray-100">
    <div class="grid grid-cols-3 gap-1">
      <span class="font-semibold">${escapeHtml(HRPF_TRANSFER_TYPE_LABELS[it.type] || it.type || '—')}</span>
      <span>${escapeHtml(it.oldUnit || '—')} → ${escapeHtml(it.newUnit || '—')}</span>
      <span>${escapeHtml(HRPF_TRANSFER_STATUS_LABELS[it.status] || it.status || '—')}</span>
    </div>
    <div class="grid grid-cols-2 gap-1 text-gray-400">
      <span>Điều chuyển: ${escapeHtml((it.transferFromDate || '').slice(0, 10) || '—')} → ${escapeHtml((it.transferToDate || '').slice(0, 10) || '—')}</span>
      <span>Thử thách: ${escapeHtml((it.probationFromDate || '').slice(0, 10) || '—')} → ${escapeHtml((it.probationToDate || '').slice(0, 10) || '—')}</span>
    </div>
    ${it.note ? `<div class="text-gray-500">${escapeHtml(it.note)}</div>` : ''}
  </div>`;
}
function addHrpfTransferRow() {
  document.getElementById('hrpfTransferRows').insertAdjacentHTML('beforeend', hrpfTransferRowHtml(null));
}

// Vị Trí Kiêm Nhiệm (11/2026) — picker dùng CHUNG #hrpfPositionDatalist với "🏷️ Gán/Đổi Chức Vụ" (đã
// nạp sẵn 1 lần/phiên qua populateHrpfPositionDatalist(), xem đầu file) — mỗi dòng có 1 ô tìm-kiếm-gõ-
// chọn RIÊNG (1 div[data-sdd-dropdown] dùng chung được NHIỀU input, xem chú thích sddSetOptions() ở
// core.js) + 1 ô ẩn giữ positionKey đã resolve, cùng khuôn resolveHrpfAssignPositionInput() ở trên
// nhưng ghi vào ĐÚNG hàng đang sửa (qua closest(), không ghi nhầm hàng khác).
function hrpfSecondaryPositionRowHtml(item) {
  const it = item || {};
  const displayValue = it.positionLabel ? `${it.positionLabel} (${it.positionKey})` : '';
  return `<div class="border rounded p-1.5 space-y-1 hrpf-secondaryPosition-row" data-id="${escapeHtml(it.id || '')}">
    <div class="flex gap-1 items-center">
      <input value="${escapeHtml(displayValue)}" data-sdd-list="hrpfPositionDatalist" autocomplete="off" data-op-change="resolveHrpfSecondaryPositionInput" data-arg-el="0" placeholder="Gõ để tìm vị trí (Cơ Cấu Tổ Chức)..." class="border p-1 rounded text-xs flex-1 hrpf-secpos-search">
      <button type="button" data-op="removeHrpfRow" data-arg0="secondaryPosition" data-arg-el="1" class="text-red-500 hover:text-red-700 text-xs shrink-0">✕</button>
    </div>
    <input type="hidden" class="hrpf-secpos-key" value="${escapeHtml(it.positionKey || '')}">
    <input value="${escapeHtml(it.note || '')}" placeholder="Ghi chú (tuỳ chọn)" class="border p-1 rounded text-xs w-full hrpf-secpos-note">
  </div>`;
}
function hrpfSecondaryPositionRowReadOnlyHtml(item) {
  const it = item || {};
  return `<div class="text-xs py-0.5 border-b border-gray-100">
    <span class="font-semibold">${escapeHtml(it.positionLabel || it.jobTitle || '—')}</span>
    ${it.note ? `<div class="text-gray-500">${escapeHtml(it.note)}</div>` : ''}
  </div>`;
}
// Hồ sơ của chính mình: ghi cấp của vị trí vừa chọn. Máy chủ kiểm lại khi lưu.
function hrpfSecondaryLevelNote(row, positionKey) {
  row.querySelector('.hrpf-secpos-level')?.remove();
  const p = _hrpfPositionOptions.find(x => x.positionKey === positionKey);
  if (!p || !_hrpfPositionSelf || _hrpfManageDetailProfile?.username !== currentUser?.username) return;
  const ok = p.level === 'OK' || _hrpfPositionSelf.above, text = `Cấp ${p.grade || 'chưa khai'}: ${p.level === 'OK' ? 'ngang cấp hoặc thấp hơn cấp của bạn' : `${p.level === 'HIGHER' ? 'cao hơn cấp của bạn' : 'không so được với cấp của bạn'}${ok ? ', bạn có quyền Vượt Cấp' : ', cần quyền Tự Gán Kiêm Nhiệm Vượt Cấp'}`}`;
  row.insertAdjacentHTML('beforeend', `<p class="hrpf-secpos-level text-[11px] font-semibold ${ok ? 'text-emerald-700' : 'text-red-600'}">${ok ? '✅' : '🔒'} ${escapeHtml(text)}</p>`);
}
function addHrpfSecondaryPositionRow() {
  document.getElementById('hrpfSecondaryPositionRows').insertAdjacentHTML('beforeend', hrpfSecondaryPositionRowHtml(null));
}
function resolveHrpfSecondaryPositionInput(inputEl) {
  const positionKey = resolveHrpfPositionKeyFromLabel(inputEl.value);
  const row = inputEl.closest('.hrpf-secondaryPosition-row');
  if (row) { row.querySelector('.hrpf-secpos-key').value = positionKey; hrpfSecondaryLevelNote(row, positionKey); }
}

function hrpfDependentRowHtml(d) {
  const dd = d || {};
  // relationship/nationality (11/2026, rà soát "trường có nút select nhưng đang để nhập tay") — đổi
  // sang <select> nguồn DB.relationshipTypes/DB.nationalities, cùng khuôn hrpf-edu-degree ở
  // hrpfEducationRowHtml() ngay dưới — GIỮ giá trị cũ dù không còn trong danh mục (dữ liệu lịch sử),
  // tránh âm thầm mất dữ liệu đã lưu.
  const relOptions = Array.from(new Set([...(DB.relationshipTypes || []), ...(dd.relationship ? [dd.relationship] : [])]));
  const natOptions = Array.from(new Set([...(DB.nationalities || []), ...(dd.nationality ? [dd.nationality] : [])]));
  // 7 field MỚI (10/2026, đối chiếu mẫu Excel "DATA NGUOI PHU THUOC" — tờ khai giảm trừ gia cảnh thuế
  // TNCN) — thêm thành 2 hàng con bên dưới hàng gốc (Họ tên/Quan hệ/Ngày sinh/MST), cùng 1 khối bo viền
  // cho mỗi người phụ thuộc thay vì 1 hàng grid-4 phẳng như trước (quá chật để thêm cột).
  return `<div class="border rounded p-2 space-y-1 hrpf-dependent-row" data-id="${escapeHtml(dd.id || '')}">
    <div class="grid grid-cols-4 gap-1 items-center">
      <input value="${escapeHtml(dd.fullName || '')}" placeholder="Họ tên" class="border p-1 rounded text-xs hrpf-dep-name">
      <select class="border p-1 rounded text-xs bg-white hrpf-dep-rel">
        <option value="">-- Quan hệ --</option>
        ${relOptions.map(r => `<option value="${escapeHtml(r)}" ${dd.relationship === r ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('')}
      </select>
      <input type="date" value="${escapeHtml((dd.dateOfBirth || '').slice(0, 10))}" class="border p-1 rounded text-xs hrpf-dep-dob">
      <div class="flex items-center gap-1">
        <input value="${escapeHtml(dd.taxCode || '')}" placeholder="MST người phụ thuộc" class="border p-1 rounded text-xs flex-1 hrpf-dep-tax">
        <button type="button" data-op="removeHrpfRow" data-arg0="dependent" data-arg-el="1" class="text-red-500 hover:text-red-700 text-xs">✕</button>
      </div>
    </div>
    <div class="grid grid-cols-4 gap-1 items-center">
      <select class="border p-1 rounded text-xs bg-white hrpf-dep-nationality">
        <option value="">-- Quốc tịch --</option>
        ${natOptions.map(n => `<option value="${escapeHtml(n)}" ${dd.nationality === n ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
      </select>
      <input value="${escapeHtml(dd.idNumber || '')}" placeholder="Số CMND/Hộ chiếu" class="border p-1 rounded text-xs hrpf-dep-idnumber">
      <input type="month" value="${escapeHtml(dd.deductionFromMonth || '')}" title="Thời gian tính giảm trừ — Từ tháng" class="border p-1 rounded text-xs hrpf-dep-fromMonth">
      <input type="month" value="${escapeHtml(dd.deductionToMonth || '')}" title="Thời gian tính giảm trừ — Đến tháng" class="border p-1 rounded text-xs hrpf-dep-toMonth">
    </div>
    <div class="grid grid-cols-3 gap-1 items-center">
      <input type="month" value="${escapeHtml(dd.deductionCutMonth || '')}" title="Tháng cắt giảm trừ" class="border p-1 rounded text-xs hrpf-dep-cutMonth">
      <input type="number" min="0" value="${dd.deductionAmount ?? ''}" placeholder="Số tiền giảm trừ" class="border p-1 rounded text-xs hrpf-dep-amount">
      <input type="month" value="${escapeHtml(dd.declarationMonth || '')}" title="Tháng kê khai" class="border p-1 rounded text-xs hrpf-dep-declMonth">
    </div>
  </div>`;
}
function hrpfEducationRowHtml(e) {
  const ee = e || {};
  // degree (10/2026, báo cáo rà soát mẫu Excel mới — câu trả lời người dùng "cho drop list tùy chọn và
  // đưa vào danh mục") — đổi từ ô gõ tự do sang <select> nguồn DB.educationDegrees (Danh Mục Bằng Cấp,
  // Quản Lý Danh Mục), cùng khuôn nationalIdIssuePlace/legalEntity. Vẫn giữ giá trị cũ dù không còn nằm
  // trong danh mục (dữ liệu lịch sử/đã xoá khỏi danh mục) để không âm thầm mất dữ liệu đã lưu.
  const degreeOptions = Array.from(new Set([...(DB.educationDegrees || []), ...(ee.degree ? [ee.degree] : [])]));
  return `<div class="grid grid-cols-4 gap-1 items-center hrpf-education-row" data-id="${escapeHtml(ee.id || '')}">
    <select class="border p-1 rounded text-xs bg-white hrpf-edu-degree">
      <option value="">-- Bằng cấp --</option>
      ${degreeOptions.map(d => `<option value="${escapeHtml(d)}" ${ee.degree === d ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('')}
    </select>
    <input value="${escapeHtml(ee.major || '')}" placeholder="Chuyên ngành" class="border p-1 rounded text-xs hrpf-edu-major">
    <input value="${escapeHtml(ee.school || '')}" placeholder="Trường" class="border p-1 rounded text-xs hrpf-edu-school">
    <div class="flex items-center gap-1">
      <input type="number" value="${ee.graduationYear || ''}" placeholder="Năm TN" class="border p-1 rounded text-xs w-20 hrpf-edu-year">
      <button type="button" data-op="removeHrpfRow" data-arg0="education" data-arg-el="1" class="text-red-500 hover:text-red-700 text-xs">✕</button>
    </div>
  </div>`;
}
// 2 hàm dưới đây — bản CHỈ ĐỌC của 2 hàm trên (chế độ "👁️ Xem" ở Quản Lý Hồ Sơ), hiện đúng 4 cột dữ liệu
// dạng chữ tĩnh, không có input/nút xoá dòng nào.
function hrpfDependentRowReadOnlyHtml(d) {
  const dd = d || {};
  return `<div class="text-xs py-0.5 border-b border-gray-100">
    <div class="grid grid-cols-4 gap-1">
      <span>${escapeHtml(dd.fullName || '—')}</span>
      <span>${escapeHtml(dd.relationship || '—')}</span>
      <span>${escapeHtml((dd.dateOfBirth || '').slice(0, 10) || '—')}</span>
      <span>${escapeHtml(dd.taxCode || '—')}</span>
    </div>
    <div class="grid grid-cols-4 gap-1 text-gray-400">
      <span>${escapeHtml(dd.nationality || '—')}</span>
      <span>${escapeHtml(dd.idNumber || '—')}</span>
      <span>${escapeHtml(dd.deductionFromMonth || '—')} → ${escapeHtml(dd.deductionToMonth || '—')}</span>
      <span>Cắt: ${escapeHtml(dd.deductionCutMonth || '—')} · ${dd.deductionAmount ? Number(dd.deductionAmount).toLocaleString('vi-VN') : '—'} · KK: ${escapeHtml(dd.declarationMonth || '—')}</span>
    </div>
  </div>`;
}
function hrpfEducationRowReadOnlyHtml(e) {
  const ee = e || {};
  return `<div class="grid grid-cols-4 gap-1 text-xs py-0.5 border-b border-gray-100">
    <span>${escapeHtml(ee.degree || '—')}</span>
    <span>${escapeHtml(ee.major || '—')}</span>
    <span>${escapeHtml(ee.school || '—')}</span>
    <span>${escapeHtml(ee.graduationYear ? String(ee.graduationYear) : '—')}</span>
  </div>`;
}
// Kỷ luật (10/2026) — "Loại kỷ luật" gợi ý từ DB.disciplinaryTypes (sdd, danh mục MỞ, không ép buộc).
function hrpfDisciplinaryRowHtml(item) {
  const it = item || {};
  const dlId = `hrpfDiscTypeDl_${it.id || Math.random().toString(36).slice(2)}`;
  return `<div class="border rounded p-2 space-y-1 hrpf-disciplinaryAction-row" data-id="${escapeHtml(it.id || '')}">
    <div class="grid grid-cols-4 gap-1 items-center">
      <input type="date" value="${escapeHtml((it.date || '').slice(0, 10))}" class="border p-1 rounded text-xs hrpf-disc-date">
      <input value="${escapeHtml(it.type || '')}" data-sdd-list="${dlId}" autocomplete="off" placeholder="Loại kỷ luật" class="border p-1 rounded text-xs hrpf-disc-type">
      <input value="${escapeHtml(it.note || '')}" placeholder="Ghi chú" class="border p-1 rounded text-xs col-span-2 hrpf-disc-note">
    </div>
    <div id="${dlId}" class="hidden sdd-dropdown" data-sdd-dropdown></div>
    <div class="flex justify-end">
      <button type="button" data-op="removeHrpfRow" data-arg0="disciplinaryAction" data-arg-el="1" class="text-red-500 hover:text-red-700 text-xs">✕ Xoá dòng</button>
    </div>
  </div>`;
}
function hrpfDisciplinaryRowReadOnlyHtml(item) {
  const it = item || {};
  return `<div class="grid grid-cols-4 gap-1 text-xs py-0.5 border-b border-gray-100">
    <span>${escapeHtml((it.date || '').slice(0, 10) || '—')}</span>
    <span>${escapeHtml(it.type || '—')}</span>
    <span class="col-span-2 text-gray-500">${escapeHtml(it.note || '—')}</span>
  </div>`;
}
function addHrpfDependentRow() {
  document.getElementById('hrpfDependentsRows').insertAdjacentHTML('beforeend', hrpfDependentRowHtml(null));
}
function addHrpfEducationRow() {
  document.getElementById('hrpfEducationRows').insertAdjacentHTML('beforeend', hrpfEducationRowHtml(null));
}
function addHrpfDisciplinaryRow() {
  document.getElementById('hrpfDisciplinaryRows').insertAdjacentHTML('beforeend', hrpfDisciplinaryRowHtml(null));
  hrpfPopulateDisciplinaryTypeDatalists();
}
// Nạp gợi ý DB.disciplinaryTypes cho MỌI dropdown "Loại kỷ luật" đang có trên form (dòng cũ lúc render +
// dòng mới vừa thêm) — mỗi dòng có 1 dropdown riêng (id random) nên phải lặp qua data-sdd-dropdown.
function hrpfPopulateDisciplinaryTypeDatalists() {
  const items = (DB.disciplinaryTypes || []).map(t => ({ label: t, value: t }));
  document.querySelectorAll('.hrpf-disciplinaryAction-row [data-sdd-dropdown]').forEach(dd => sddSetOptions(dd.id, items));
}
function removeHrpfRow(kind, btnEl) {
  btnEl.closest(`.hrpf-${kind}-row`)?.remove();
}

// Đọc lại toàn bộ field đang hiện trên form (KHÔNG phân biệt ME/MANAGE khi ĐỌC — server tự chặn field
// nào KHÔNG nằm trong allowedFields tương ứng, xem applyProfileEdit()/SELF_EDITABLE_FIELDS/
// HR_ONLY_EDITABLE_FIELDS ở lib/employeeProfile.js, nên gửi dư field HR-only khi scope=ME vô hại).
function collectHrpfProfileFormValues(scope) {
  const val = (id) => document.getElementById(id)?.value ?? undefined;
  // 9/2026: MỖI field dưới đây giờ có thể bị ẨN KHỎI DOM (scope ME, field chưa được mở ở "🛠️ Trường Xem
  // Của Tôi", xem renderHrpfProfileForm()/canSee()) — PHẢI bọc `document.getElementById(id)` trước khi gán
  // vào payload, nếu không applyProfileEdit() (lib/employeeProfile.js, xét `field in body` chứ không xét
  // giá trị) sẽ hiểu nhầm là "người dùng chủ động xoá trắng" và GHI ĐÈ mất giá trị đã lưu trước đó ngay cả
  // khi field chỉ đang bị ẩn tạm thời, không phải bị xoá — cùng lỗi/cách vá đã áp dụng cho nationalId/
  // socialInsuranceNo/taxCode bên dưới từ trước.
  const payload = {};
  if (document.getElementById('hrpfF_dateOfBirth')) payload.dateOfBirth = val('hrpfF_dateOfBirth') || null;
  if (document.getElementById('hrpfF_gender')) payload.gender = val('hrpfF_gender') || null;
  if (document.getElementById('hrpfF_permanentAddress')) payload.permanentAddress = val('hrpfF_permanentAddress') || null;
  if (document.getElementById('hrpfF_currentAddress')) payload.currentAddress = val('hrpfF_currentAddress') || null;
  if (document.getElementById('hrpfF_personalEmail')) payload.personalEmail = val('hrpfF_personalEmail') || null;
  if (document.getElementById('hrpfF_emergencyContactName')) payload.emergencyContactName = val('hrpfF_emergencyContactName') || null;
  if (document.getElementById('hrpfF_emergencyContactPhone')) payload.emergencyContactPhone = val('hrpfF_emergencyContactPhone') || null;
  if (document.getElementById('hrpfF_emergencyContactRelationship')) payload.emergencyContactRelationship = val('hrpfF_emergencyContactRelationship') || null;
  if (document.getElementById('hrpfF_bankAccountNo')) payload.bankAccountNo = val('hrpfF_bankAccountNo') || null;
  if (document.getElementById('hrpfF_bankName')) payload.bankName = val('hrpfF_bankName') || null;
  if (document.getElementById('hrpfF_bankAccountHolderName')) payload.bankAccountHolderName = val('hrpfF_bankAccountHolderName') || null;
  if (document.getElementById('hrpfF_nationality')) payload.nationality = val('hrpfF_nationality') || null;
  if (document.getElementById('hrpfF_maritalStatus')) payload.maritalStatus = val('hrpfF_maritalStatus') || null;
  if (document.getElementById('hrpfDependentsRows')) {
    payload.dependents = Array.from(document.querySelectorAll('.hrpf-dependent-row')).map(row => ({
      id: row.dataset.id || undefined,
      fullName: row.querySelector('.hrpf-dep-name').value.trim(),
      relationship: row.querySelector('.hrpf-dep-rel').value.trim(),
      dateOfBirth: row.querySelector('.hrpf-dep-dob').value || null,
      taxCode: row.querySelector('.hrpf-dep-tax').value.trim() || null,
      nationality: row.querySelector('.hrpf-dep-nationality').value.trim() || null,
      idNumber: row.querySelector('.hrpf-dep-idnumber').value.trim() || null,
      deductionFromMonth: row.querySelector('.hrpf-dep-fromMonth').value || null,
      deductionToMonth: row.querySelector('.hrpf-dep-toMonth').value || null,
      deductionCutMonth: row.querySelector('.hrpf-dep-cutMonth').value || null,
      deductionAmount: row.querySelector('.hrpf-dep-amount').value || null,
      declarationMonth: row.querySelector('.hrpf-dep-declMonth').value || null
    })).filter(d => d.fullName || d.relationship);
  }
  if (document.getElementById('hrpfEducationRows')) {
    payload.education = Array.from(document.querySelectorAll('.hrpf-education-row')).map(row => ({
      id: row.dataset.id || undefined,
      degree: row.querySelector('.hrpf-edu-degree').value.trim(),
      major: row.querySelector('.hrpf-edu-major').value.trim() || null,
      school: row.querySelector('.hrpf-edu-school').value.trim(),
      graduationYear: row.querySelector('.hrpf-edu-year').value || null
    })).filter(e => e.degree || e.school);
  }
  if (scope === 'MANAGE') {
    if (document.getElementById('hrpfDisciplinaryRows')) {
      payload.disciplinaryActions = Array.from(document.querySelectorAll('.hrpf-disciplinaryAction-row')).map(row => ({
        id: row.dataset.id || undefined,
        date: row.querySelector('.hrpf-disc-date').value || null,
        type: row.querySelector('.hrpf-disc-type').value.trim(),
        note: row.querySelector('.hrpf-disc-note').value.trim() || null
      })).filter(it => it.date || it.type);
    }
    if (document.getElementById('hrpfTransferRows')) {
      payload.transfers = Array.from(document.querySelectorAll('.hrpf-transfer-row')).map(row => ({
        id: row.dataset.id || undefined,
        type: row.querySelector('.hrpf-trf-type').value,
        status: row.querySelector('.hrpf-trf-status').value || undefined,
        oldUnit: row.querySelector('.hrpf-trf-oldunit').value.trim() || null,
        newUnit: row.querySelector('.hrpf-trf-newunit').value.trim() || null,
        transferFromDate: row.querySelector('.hrpf-trf-fromdate').value || null,
        transferToDate: row.querySelector('.hrpf-trf-todate').value || null,
        probationFromDate: row.querySelector('.hrpf-trf-probfrom').value || null,
        probationToDate: row.querySelector('.hrpf-trf-probto').value || null,
        note: row.querySelector('.hrpf-trf-note').value.trim() || null
      })).filter(it => it.transferFromDate);
    }
    if (document.getElementById('hrpfSecondaryPositionRows')) {
      payload.secondaryPositions = Array.from(document.querySelectorAll('.hrpf-secondaryPosition-row')).map(row => ({
        id: row.dataset.id || undefined,
        positionKey: row.querySelector('.hrpf-secpos-key').value || '',
        note: row.querySelector('.hrpf-secpos-note').value.trim() || null
      })).filter(it => it.positionKey);
    }
    if (document.getElementById('hrpfF_fullName')) payload.fullName = (val('hrpfF_fullName') || '').trim() || null;
    if (document.getElementById('hrpfF_nationalId')) payload.nationalId = val('hrpfF_nationalId') || null;
    if (document.getElementById('hrpfF_socialInsuranceNo')) payload.socialInsuranceNo = val('hrpfF_socialInsuranceNo') || null;
    if (document.getElementById('hrpfF_taxCode')) payload.taxCode = val('hrpfF_taxCode') || null;
    if (document.getElementById('hrpfF_nationalIdIssueDate')) payload.nationalIdIssueDate = val('hrpfF_nationalIdIssueDate') || null;
    if (document.getElementById('hrpfF_nationalIdIssuePlace')) payload.nationalIdIssuePlace = val('hrpfF_nationalIdIssuePlace') || null;
    if (document.getElementById('hrpfF_deskLocation')) payload.deskLocation = val('hrpfF_deskLocation') || null;
    if (document.getElementById('hrpfF_retirementDate')) payload.retirementDate = val('hrpfF_retirementDate') || null;
    if (document.getElementById('hrpfF_employmentType')) payload.employmentType = val('hrpfF_employmentType') || null;
    if (document.getElementById('hrpfF_workSchedule')) payload.workSchedule = val('hrpfF_workSchedule') || null;
    if (document.getElementById('hrpfF_socialInsuranceAtThisUnit')) {
      const raw = val('hrpfF_socialInsuranceAtThisUnit');
      payload.socialInsuranceAtThisUnit = raw === '' ? null : raw === '1';
    }
    // 17 field MỚI (10/2026, mẫu Excel 90 trường "Template_Quan_ly_ho_so_nhan_su") — cùng khuôn
    // if-exists-by-id như các field HR-only ở trên (chỉ gửi field thực sự có mặt trên form đang hiện,
    // tránh gửi null đè field người xem không thấy do canSee()/selfVisibleFields).
    if (document.getElementById('hrpfF_emergencyContactAddress')) payload.emergencyContactAddress = val('hrpfF_emergencyContactAddress') || null;
    if (document.getElementById('hrpfF_legalEntity')) payload.legalEntity = val('hrpfF_legalEntity') || null;
    if (document.getElementById('hrpfF_workEmail')) payload.workEmail = val('hrpfF_workEmail') || null;
    if (document.getElementById('hrpfF_specialLaborStatus')) payload.specialLaborStatus = val('hrpfF_specialLaborStatus') || null;
    if (document.getElementById('hrpfF_currentWorkStatusDetail')) payload.currentWorkStatusDetail = val('hrpfF_currentWorkStatusDetail') || null;
    if (document.getElementById('hrpfF_currentWorkStatusFrom')) payload.currentWorkStatusFrom = val('hrpfF_currentWorkStatusFrom') || null;
    if (document.getElementById('hrpfF_currentWorkStatusTo')) payload.currentWorkStatusTo = val('hrpfF_currentWorkStatusTo') || null;
    if (document.getElementById('hrpfF_lastInternalTransferUnit')) payload.lastInternalTransferUnit = val('hrpfF_lastInternalTransferUnit') || null;
    if (document.getElementById('hrpfF_lastInternalTransferReason')) payload.lastInternalTransferReason = val('hrpfF_lastInternalTransferReason') || null;
    if (document.getElementById('hrpfF_joinDateAtPredecessorUnit')) payload.joinDateAtPredecessorUnit = val('hrpfF_joinDateAtPredecessorUnit') || null;
    if (document.getElementById('hrpfF_joinDateAtHcrc')) payload.joinDateAtHcrc = val('hrpfF_joinDateAtHcrc') || null;
    if (document.getElementById('hrpfF_concurrentJobTitle')) payload.concurrentJobTitle = val('hrpfF_concurrentJobTitle') || null;
    if (document.getElementById('hrpfF_resignationNoticeDate')) payload.resignationNoticeDate = val('hrpfF_resignationNoticeDate') || null;
    if (document.getElementById('hrpfF_resignationExpectedDate')) payload.resignationExpectedDate = val('hrpfF_resignationExpectedDate') || null;
    if (document.getElementById('hrpfF_tenureBaseDate')) payload.tenureBaseDate = val('hrpfF_tenureBaseDate') || null;
    if (document.getElementById('hrpfF_careerHistoryNote')) payload.careerHistoryNote = val('hrpfF_careerHistoryNote') || null;
    if (document.getElementById('hrpfF_hrNote')) payload.hrNote = val('hrpfF_hrNote') || null;
    // contactPhone (10/2026, báo cáo rà soát mẫu Excel mới) — xem adminInfoBlock3.
    if (document.getElementById('hrpfF_contactPhone')) payload.contactPhone = val('hrpfF_contactPhone') || null;
  }
  return payload;
}
