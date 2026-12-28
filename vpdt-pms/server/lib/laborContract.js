// lib/laborContract.js — Hợp Đồng Lao Động (Labor Contract), Phần D tài liệu thiết kế tổng thể module
// Nhân Sự — Đợt 2/4 (Hồ Sơ [đã xong] → Hợp Đồng Lao Động → Công & Phép → vá lại Phần A/B).
//
// KIẾN TRÚC (đã xác nhận với người dùng, xem thêm ghi chú đầu lib/employeeProfile.js cho tinh thần
// chung "chuyển từ bảng SQL chuẩn hoá sang JSON-blob của app này"):
//   1. dbo.Records (KHÔNG phải AppData array thuần như employeeProfiles) — mỗi hợp đồng 1 bản ghi khoá
//      optimistic riêng (xem MIGRATED_COLLECTIONS ở lib/recordStore.js), vì cron cảnh báo hết hạn
//      (jobs/laborContractExpiryReminder.js) ghi notifiedThresholds đồng thời HR có thể sửa tay — tách
//      khoá theo từng bản ghi tránh nghẽn khoá 1 mảng lớn dùng chung (khác employeeProfiles vốn ít ghi
//      đồng thời hơn nhiều).
//   2. KHÔNG có bước phê duyệt nội bộ nào (khác hẳn module "Hợp Đồng" — dbKey 'contracts' — vốn là hợp
//      đồng mua bán/nhà cung cấp có luồng duyệt theo phòng ban) — HR (hrContractManage) toàn quyền CRUD
//      trực tiếp, đúng tinh thần tài liệu gốc Phần D (không hề nhắc bước duyệt nào cho Hợp Đồng Lao Động).
//   3. Vòng đời tự động hoá qua 3 mốc trong checklist Onboarding (xem defaults.js hrTaskTemplates + hook
//      ở routes/records.js::syncLaborContractOnHrTaskEvent()):
//      - templateId=1 "Gửi thư mời nhận việc & hợp đồng lao động" (PRE_BOARDING) hoàn thành -> tạo bản
//        nháp hợp đồng THỬ VIỆC (status DRAFT) — xem buildProbationDraftPayload().
//      - templateId=7 "Đón tiếp, ký hợp đồng chính thức" (FIRST_DAY) hoàn thành -> kích hoạt hợp đồng
//        thử việc (DRAFT -> ACTIVE) — xem applyActivateProbation().
//      - templateId=15 "Ra quyết định: ký chính thức/gia hạn/chấm dứt" (PROBATION_REVIEW) hoàn thành,
//        kèm body.decision — xem applyPostProbationDecision(). CHỈ hỗ trợ 2 quyết định thực tế
//        SIGN_OFFICIAL/TERMINATE (bỏ "gia hạn thử việc" — không phải luồng phổ biến theo Bộ luật Lao
//        động VN, thử việc không được gia hạn/lặp lại; việc tiếp tục gia hạn HỢP ĐỒNG CHÍNH THỨC sau
//        này là 1 thao tác tay riêng của HR, kích hoạt bởi cảnh báo cron sắp hết hạn — xem mục 4 dưới).
//   4. Cron cảnh báo hết hạn hợp đồng (Phần D.2 — "nghiệp vụ quan trọng nhất") ĐƯA VÀO đợt này luôn, xem
//      jobs/laborContractExpiryReminder.js (nhân bản khuôn jobs/licenseExpiryReminder.js).
//   5. Phần J tài liệu gốc: "thời hạn thử việc chính xác theo từng loại vị trí CẦN HR/pháp chế xác
//      nhận lại" — GIỮ NGUYÊN cách hiện tại (targetEndDate ước tính 60 ngày cố định ở
//      lib/createValidation.js hrProcesses.extraValidate, xem dòng ~2493) làm mốc HIỂN THỊ tham khảo
//      cho endDate của hợp đồng thử việc — KHÔNG thêm ràng buộc cứng theo loại vị trí ở đợt này.
const { randomUUID } = require('crypto');
const { HttpError } = require('./httpErrors');
const { assertUploadedFileUrl } = require('./createValidation');
const { localDateStr } = require('./attendance');

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): xem chú thích đầy đủ tại todayISO() ở
// lib/employeeProfile.js — cùng lỗi giờ UTC thay vì giờ local, ảnh hưởng terminationDate/startDate mặc
// định khi HR không tự nhập ngày (đóng hợp đồng, kích hoạt hợp đồng chính thức, hoàn tất Offboarding).
function todayISO() {
  return localDateStr(new Date());
}

const CONTRACT_TYPES = new Set(['PROBATION', 'FIXED_TERM', 'INDEFINITE']);
const STATUSES = new Set(['DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED', 'SUPERSEDED']);
// SIGN_OFFICIAL: thử việc đạt yêu cầu -> ký hợp đồng chính thức (FIXED_TERM/INDEFINITE tuỳ số lần gia
// hạn trước đó). TERMINATE: không tiếp tục sử dụng lao động sau thử việc.
const POST_PROBATION_DECISIONS = new Set(['SIGN_OFFICIAL', 'TERMINATE']);

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Hợp Đồng Lao Động là 1 trong 3 dữ liệu nhạy cảm nhân sự
// (cùng Hồ Sơ Nhân Sự/Lương) admin KHÔNG còn tự động quản lý được — xem chú thích đầy đủ ở
// lib/employeeProfile.js::canManageProfiles().
function canManageContracts(user) {
  return !!user?.perms?.hrContractManage;
}

// LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "laborContracts: HR Contract Manager tự sửa/kích hoạt/chấm dứt
// HĐLĐ của chính mình"): 7 route hành động (edit/apply-import/apply-create-import 'overwrite'/activate/
// add-amendment/status/delete, routes/records.js) trước đây CHỈ gọi canManageContracts() (quyền phẳng)
// — không có khái niệm "không tự xử lý hồ sơ của chính mình" như mọi module nhạy cảm khác trong hệ
// thống (Đào tạo, Tuyển dụng, Lộ trình thăng tiến, Onboarding đều đã có assertNotSelfXxx() tương ứng).
// 1 người có hrContractManage có hợp đồng của chính mình trong hệ thống (employeeUsername khớp —
// field DUY NHẤT quyết định "tự xem được", đã vá ở re-audit cụm Nhân Sự 10/2026, xem
// lib/createValidation.js) có thể tự tăng lương/phụ cấp, tự đổi loại hợp đồng, tự kích hoạt hợp đồng
// nháp có lợi, tự thêm phụ lục tăng lương, hoặc tự đổi trạng thái — không ai khác xác nhận. Chặn TUYỆT
// ĐỐI (không có ngoại lệ admin — đúng khuôn assertNotSelfDecidingRecruitmentReferral()), chỉ áp dụng khi
// employeeUsername đã được gán (hợp đồng "ngoài hệ thống"/chưa liên kết tài khoản luôn null, không ai
// tự xem được nên không có rủi ro này).
function assertNotSelfDecidingLaborContract(user, item) {
  if (item?.employeeUsername && user?.username && item.employeeUsername === user.username) {
    throw new HttpError(403, 'Bạn không thể tự sửa/kích hoạt/thay đổi hợp đồng lao động của chính mình');
  }
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp) — xem chú thích đầy đủ tại
// lib/employeeProfile.js::findProfile(): employeeCode không bắt buộc chữ hoa/thường khi HR gõ tay, nên
// 2 hàm tra cứu theo employeeCode dưới đây cũng phải so khớp KHÔNG phân biệt hoa/thường như findProfile()
// (KHÔNG đổi giá trị employeeCode gốc đã lưu, chỉ đổi cách SO SÁNH).
function normalizeEmployeeCodeForMatch(code) { return String(code || '').trim().toLowerCase(); }
function findContractsByEmployeeCode(list, employeeCode) {
  const code = normalizeEmployeeCodeForMatch(employeeCode);
  return (list || []).filter(c => normalizeEmployeeCodeForMatch(c.employeeCode) === code);
}

// Hợp đồng đang ACTIVE của 1 nhân viên — dùng cho cron cảnh báo hết hạn + tra cứu khi Offboarding hoàn
// tất. Mỗi thời điểm chỉ nên có ĐÚNG 1 hợp đồng ACTIVE cho 1 employeeCode (hợp đồng trước bị đóng
// SUPERSEDED/TERMINATED ngay khi hợp đồng kế tiếp phát sinh — xem applyPostProbationDecision()).
function findActiveContractByEmployeeCode(list, employeeCode) {
  const code = normalizeEmployeeCodeForMatch(employeeCode);
  if (!code) return null;
  return (list || []).find(c => normalizeEmployeeCodeForMatch(c.employeeCode) === code && c.status === 'ACTIVE') || null;
}

// Bản ghi MỚI NHẤT (id lớn nhất) thuộc về 1 quy trình Onboarding — dùng để tìm đúng hợp đồng thử việc
// vừa tạo/kích hoạt ở các hook templateId=1/7/15 (tất cả đều còn đang trong CÙNG 1 hrProcessItem.id).
function findLatestContractForProcess(list, hrProcessId) {
  const family = (list || []).filter(c => c.hrProcessId === hrProcessId);
  if (!family.length) return null;
  return family.reduce((a, b) => (b.id > a.id ? b : a));
}

// Mã hợp đồng tự sinh — KHÔNG trùng với generateContractCode()/contractTypeAbbrs của module "Hợp Đồng"
// (mua bán/nhà cung cấp) ở public/js/module-hopdong.js, đây là hàm RIÊNG, độc lập hoàn toàn.
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây tính seq = SỐ LƯỢNG hợp đồng hiện có + 1 —
// nếu 1 hợp đồng GIỮA dãy của nhân viên đó từng bị xoá (chỉ Admin xoá được, nhưng vẫn có thể xảy ra),
// "số lượng còn lại" tụt xuống trong khi mã lớn nhất TỪNG DÙNG không đổi, khiến hợp đồng mới sinh ra
// TRÙNG mã 1 hợp đồng còn tồn tại (VD nhân viên có HDLD-NV001-1/2/3, xoá #2 -> length=2 -> seq mới=3,
// trùng thẳng HDLD-NV001-3 đang có). Nay tính seq từ HẬU TỐ LỚN NHẤT từng dùng (mirror đúng
// computeNextEmployeeCodeSeq() ở lib/employeeProfile.js), rồi nhảy tiếp nếu vẫn trùng (phòng hờ dữ liệu
// cũ có mã không theo đúng tuần tự).
function generateContractCode(list, employeeCode) {
  const family = findContractsByEmployeeCode(list, employeeCode);
  const codeRe = /-(\d+)$/;
  let maxSeq = 0;
  for (const c of family) {
    const m = codeRe.exec(String(c?.code || ''));
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const existingCodes = new Set(family.map(c => c.code));
  let seq = maxSeq + 1;
  let code = `HDLD-${employeeCode}-${seq}`;
  while (existingCodes.has(code)) {
    seq++;
    code = `HDLD-${employeeCode}-${seq}`;
  }
  return code;
}

// ALLOWANCE_FIELDS (GĐ1, 10/2026 — đối chiếu cột "THÔNG TIN THU NHẬP THEO THỎA THUẬN" ở file Excel quản
// lý thủ công của Nhân Sự, theo yêu cầu người dùng) — TÁCH RIÊNG từng khoản phụ cấp thay vì gộp chung
// vào 1 con số baseSalary như trước — mỗi khoản 1 field số riêng, CÙNG khuôn validate/sửa như baseSalary
// (xem applyManualEdit() bên dưới), KHÔNG tính tổng/lưu "Tổng thu nhập" thành field riêng (tính khi hiển
// thị ở client, tránh 1 nguồn dữ liệu dư thừa có thể lệch nếu quên cập nhật lại sau khi sửa 1 khoản).
const ALLOWANCE_FIELDS = [
  'responsibilityAllowance', 'concurrentAllowance', 'hazardAllowance',
  'lunchAllowance', 'transportAllowance', 'phoneAllowance', 'otherAllowance'
];
const ALLOWANCE_FIELD_LABELS = {
  responsibilityAllowance: 'Phụ cấp trách nhiệm', concurrentAllowance: 'Phụ cấp kiêm nhiệm',
  hazardAllowance: 'Phụ cấp độc hại nặng nhọc', lunchAllowance: 'Phụ cấp ăn trưa',
  transportAllowance: 'Hỗ trợ đi lại', phoneAllowance: 'Hỗ trợ điện thoại', otherAllowance: 'Phụ cấp/Hỗ trợ khác'
};

// 4 field thu nhập MỚI (10/2026, báo cáo rà soát mẫu Excel mới — 4/8 cột "thực sự thiếu field" liên
// quan Hợp Đồng Lao Động, người dùng xác nhận "Khoản khác" (BI) là 1 khoản thu nhập RIÊNG, không trùng
// Thưởng HQCV) — CÙNG khuôn số (validate không âm) như baseSalary/ALLOWANCE_FIELDS, tính VÀO "Tổng thu
// nhập" lúc xuất Excel (lib/employeeProfileImport.js) nhưng KHÔNG gộp chung với 7 khoản phụ cấp đã có
// (nhóm "THÔNG TIN THU NHẬP THEO THỎA THUẬN" ở trên) vì khác hẳn ý nghĩa nghiệp vụ.
const INCOME_FIELDS = ['socialInsuranceSalary', 'productivityBonus', 'otherIncome'];
const INCOME_FIELD_LABELS = {
  socialInsuranceSalary: 'Mức lương đóng BHXH', productivityBonus: 'Thưởng HQCV/Lương Năng suất',
  otherIncome: 'Khoản khác'
};
// probationSalaryRate — "Tỷ lệ hưởng lương trong thời gian thử việc/Tập nghề" (mẫu Excel chỉ cho 2 lựa
// chọn: 85%/100%) — lưu dạng số (85 hoặc 100), chỉ áp dụng ý nghĩa khi contractType='PROBATION' nhưng
// không ép cứng ở field (hợp đồng nào cũng có thể gõ, HR tự biết field nào liên quan loại nào).
const PROBATION_SALARY_RATES = new Set([85, 100]);

// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng thật — Audit Nhân Sự báo "ACTIVE nhưng chưa có hợp đồng" cho
// nhiều hồ sơ dù hệ thống ĐÃ từng tự tạo hợp đồng thử việc lúc hoàn thành Onboarding, log pm2 thật xác
// nhận: "Cannot insert the value NULL into column 'Id', table 'VPDT_DMS.dbo.LaborContracts'; column
// does not allow nulls"): defaultContract() TRƯỚC ĐÂY không tự gán "id" — 2 nơi gọi tạo hợp đồng TỰ ĐỘNG
// (buildProbationDraftPayload() lúc hoàn thành task "Gửi thư mời nhận việc", và nextContractPayload ở
// applyPostProbationDecision() lúc qua thử việc) đều KHÔNG tự truyền id riêng, nên record.id luôn
// undefined -> insertDedicatedRecord() (lib/recordStore.js) ghi NULL vào cột Id (NOT NULL, không có
// default/identity) -> INSERT lỗi, hợp đồng KHÔNG được lưu dù hồ sơ vẫn chuyển ACTIVE bình thường (lỗi
// bị bắt + chỉ log, không chặn luồng chính — xem syncLaborContractOnHrTaskEvent(), routes/records.js).
// KHÁC hẳn đường tạo tay/Nhập Excel (routes/create.js::validateAndPrepareCreate(), luôn tự gán
// id:Date.now() trước khi gọi createForCollectionSerialized()) — nên chỉ ảnh hưởng ĐÚNG 2 nhánh tự động
// này. Gán id mặc định NGAY TẠI ĐÂY (factory dùng chung CẢ 2 nhánh) thay vì sửa riêng từng nơi gọi, cùng
// công thức Date.now()+random đã dùng khi insertDedicatedRecord() tự retry lúc đụng Id (collision cực
// hiếm vẫn được xử lý ở đó như cũ, không đổi gì thêm).
function defaultContract(overrides) {
  return Object.assign({
    id: Date.now() + Math.floor(Math.random() * 1000),
    code: null, employeeCode: null, employeeUsername: null, hrProcessId: null,
    contractType: 'PROBATION', renewalIndex: 0,
    startDate: null, endDate: null, baseSalary: null,
    responsibilityAllowance: null, concurrentAllowance: null, hazardAllowance: null,
    lunchAllowance: null, transportAllowance: null, phoneAllowance: null, otherAllowance: null,
    socialInsuranceSalary: null, productivityBonus: null, otherIncome: null, probationSalaryRate: null,
    status: 'DRAFT',
    terminationDate: null, terminationReason: null,
    fileUrl: null, fileName: null,
    amendments: [], notifiedThresholds: [],
    history: [],
    creator: 'system', creatorName: 'Hệ Thống (Tự Động)', dept: null,
    createdAt: nowVN(), updatedAt: nowVN(), updatedBy: 'system'
  }, overrides || {});
}

// templateId=1 "Gửi thư mời nhận việc & hợp đồng lao động" hoàn thành -> tạo bản nháp hợp đồng thử
// việc. Idempotent: nếu quy trình này đã có hợp đồng nào rồi (VD hoàn thành lại task do sửa sai) thì
// KHÔNG tạo trùng — trả về null để caller biết không cần insert gì.
// employeeUsername (tham số MỚI — đợt rà soát chuyên sâu cụm Nhân Sự 10/2026, mức Cao): tài khoản VPDT
// đã liên kết với hồ sơ của employeeCode này, do CALLER tra sẵn từ employeeProfiles rồi truyền vào (file
// này không tự đọc DB) — field DUY NHẤT quyết định "nhân viên tự xem được hợp đồng của chính mình"
// (canViewLaborContract(), lib/recordViewScope.js) nhưng TRƯỚC ĐÂY không điểm tạo nào gán cả. Thường là
// null ở mốc này (PRE_BOARDING — IT chưa cấp tài khoản), được gán bù ngay khi HR liên kết tài khoản
// (syncLaborContractsEmployeeUsername() ở routes/employeeProfile.js).
function buildProbationDraftPayload(hrProcessItem, existingList, employeeUsername) {
  if (findLatestContractForProcess(existingList, hrProcessItem.id)) return null;
  return defaultContract({
    code: generateContractCode(existingList, hrProcessItem.employeeCode),
    employeeCode: hrProcessItem.employeeCode,
    employeeUsername: employeeUsername || null,
    hrProcessId: hrProcessItem.id,
    contractType: 'PROBATION', renewalIndex: 0,
    startDate: hrProcessItem.startDate || null,
    endDate: hrProcessItem.targetEndDate || null,
    dept: hrProcessItem.employeeDept || null,
    status: 'DRAFT',
    history: [{
      action: 'CREATED', by: 'system', byName: 'Hệ Thống (Tự Động)', time: nowVN(),
      detail: 'Tự tạo bản nháp hợp đồng thử việc khi hoàn thành việc "Gửi thư mời nhận việc & hợp đồng lao động"'
    }]
  });
}

// templateId=7 "Đón tiếp, ký hợp đồng chính thức" (FIRST_DAY) hoàn thành -> kích hoạt hợp đồng thử
// việc DRAFT -> ACTIVE. Mutate tại chỗ (caller đã khoá đúng bản ghi qua withLockedRecordForCollection).
function applyActivateProbation(contract, hrProcessItem) {
  if (!contract || contract.status !== 'DRAFT') return contract; // không tồn tại hoặc đã kích hoạt rồi (idempotent)
  contract.status = 'ACTIVE';
  if (hrProcessItem.startDate) contract.startDate = hrProcessItem.startDate;
  contract.history.push({
    action: 'ACTIVATED', by: 'system', byName: 'Hệ Thống (Tự Động)', time: nowVN(),
    detail: 'Tự kích hoạt khi hoàn thành việc "Đón tiếp, ký hợp đồng chính thức"'
  });
  contract.updatedAt = nowVN(); contract.updatedBy = 'system';
  return contract;
}

// Loại + số lần gia hạn của hợp đồng KẾ TIẾP sau 1 hợp đồng PROBATION đạt yêu cầu — theo đúng vòng đời
// Phần D.1: PROBATION qua -> FIXED_TERM (lần 1); tối đa 2 lần gia hạn FIXED_TERM liên tiếp, lần thứ 3
// trở đi BẮT BUỘC chuyển INDEFINITE (vô thời hạn). Hàm này CHỈ dùng cho nhánh tự động ngay sau thử việc
// (renewalIndex luôn 0 -> 1 ở đây) — các lần gia hạn FIXED_TERM tiếp theo (renewalIndex 1->2, 2->3...)
// là thao tác TAY của HR ở màn Hợp Đồng Lao Động (kích hoạt bởi cảnh báo cron sắp hết hạn), không qua
// hàm này.
function nextContractTypeAfterProbation() {
  return { contractType: 'FIXED_TERM', renewalIndex: 1 };
}

// HR gia hạn/đổi loại hợp đồng TAY (không qua hook Onboarding) — dùng CHUNG logic renewalIndex cho cả
// 2 nhánh (tự động sau thử việc lẫn gia hạn tay sau này), để 1 nơi duy nhất áp luật "quá 2 lần gia hạn
// FIXED_TERM phải chuyển INDEFINITE".
function nextContractTypeAndRenewal(prevType, prevRenewalIndex) {
  if (prevType === 'PROBATION') return nextContractTypeAfterProbation();
  const idx = (Number(prevRenewalIndex) || 0) + 1;
  return idx > 2 ? { contractType: 'INDEFINITE', renewalIndex: idx } : { contractType: 'FIXED_TERM', renewalIndex: idx };
}

// templateId=15 "Ra quyết định: ký chính thức/gia hạn/chấm dứt" hoàn thành, kèm body.decision.
// Trả về { closedContract, nextContractPayload } — closedContract là contract đã mutate tại chỗ (đóng
// lại), nextContractPayload là bản ghi MỚI cần insert (null nếu TERMINATE, không tạo hợp đồng kế tiếp).
// Trước khi ghi quyết định sau thử việc: hợp đồng phải ở đúng trạng thái, nếu không quyết định ghi xong mà hợp đồng không đổi (v33.24).
// Hợp đồng mà quyết định sau thử việc tác động: của quy trình này, hoặc hợp đồng Thử Việc tạo tay (không gắn quy trình) đang hiệu lực của cùng mã.
function findProbationToDecide(contracts, process) {
  const own = findLatestContractForProcess(contracts, process.id); if (own?.status === 'ACTIVE') return own;
  const code = normalizeEmployeeCodeForMatch(process.employeeCode);
  return (contracts || []).find(c => code && !c.hrProcessId && c.contractType === 'PROBATION' && c.status === 'ACTIVE' && normalizeEmployeeCodeForMatch(c.employeeCode) === code) || own;
}
function assertCanDecideProbation(contracts, process, decision) {
  const own = findProbationToDecide(contracts, process);
  if (own?.status === 'ACTIVE') return;
  const other = findActiveContractByEmployeeCode(contracts, process.employeeCode);
  if (other && decision === 'TERMINATE') throw new HttpError(409, `Nhân viên này đang có hợp đồng [${other.code || other.id}] hiệu lực, không phải hợp đồng thử việc. Cho nghỉ thì tạo Offboarding`);
  if (other) return; // đã ký chính thức bằng tay từ trước
  if (own?.status === 'DRAFT') throw new HttpError(409, decision === 'TERMINATE' ? 'Hợp đồng thử việc còn ở dạng Nháp. Người đã đi làm thì dùng nút "Chấm Dứt Thử Việc", người chưa đi làm thì dùng nút Huỷ quy trình' : 'Hợp đồng thử việc còn ở dạng Nháp. Vào Hợp Đồng Lao Động kích hoạt hợp đồng rồi mới ra quyết định');
  if (decision !== 'TERMINATE') throw new HttpError(409, 'Nhân viên này không có hợp đồng thử việc đang hiệu lực. Vào Hợp Đồng Lao Động tạo và kích hoạt hợp đồng rồi mới ra quyết định');
}
// Huỷ hoặc xoá Onboarding của người đã đi làm sẽ đóng hợp đồng mà hồ sơ vẫn "Đang làm": hướng sang nút đúng. Đang hẹn ngày nghỉ thì dọn quy trình được.
function assertCanDropOnboarding(contracts, process, profiles) {
  if (process.processType !== 'ONBOARDING') return;
  const code = normalizeEmployeeCodeForMatch(process.employeeCode), profile = (profiles || []).find(p => normalizeEmployeeCodeForMatch(p.employeeCode) === code);
  if (!profile || !['ACTIVE', 'ON_LEAVE'].includes(profile.status)) return;
  const live = (contracts || []).find(c => c.hrProcessId === process.id && ['DRAFT', 'ACTIVE'].includes(c.status) && c.endPlan?.state !== 'WAIT_END'); if (!live) return;
  throw new HttpError(409, `Nhân viên này đã đi làm và hợp đồng [${live.code || live.id}] còn hiệu lực. ${live.contractType === 'PROBATION' ? 'Nếu cho nghỉ thì dùng "Chấm Dứt Thử Việc"' : 'Nếu cho nghỉ thì tạo Offboarding hoặc đóng hợp đồng'}. Nếu vẫn làm việc thì hoàn thành nốt checklist`);
}
function applyPostProbationDecision(contract, decision, existingList, actorUsername) {
  if (!contract) throw new HttpError(404, 'Không tìm thấy hợp đồng thử việc đang hiệu lực của quy trình này');
  if (contract.status !== 'ACTIVE') throw new HttpError(409, 'Hợp đồng thử việc không ở trạng thái đang hiệu lực (có thể đã được xử lý quyết định trước đó)');
  if (!POST_PROBATION_DECISIONS.has(decision)) {
    throw new HttpError(400, 'Quyết định không hợp lệ — chỉ nhận "Ký hợp đồng chính thức" hoặc "Chấm dứt sau thử việc"');
  }
  const nowStr = nowVN();
  if (decision === 'TERMINATE') {
    contract.status = 'TERMINATED';
    contract.terminationDate = todayISO();
    contract.terminationReason = 'Không đạt yêu cầu thử việc — chấm dứt theo quyết định Nhân Sự tại bước Đánh Giá Thử Việc';
    contract.history.push({ action: 'TERMINATED', by: actorUsername || 'system', byName: actorUsername || 'Hệ Thống', time: nowStr, detail: 'Chấm dứt sau thử việc' });
    contract.updatedAt = nowStr; contract.updatedBy = actorUsername || 'system';
    return { closedContract: contract, nextContractPayload: null };
  }
  // SIGN_OFFICIAL
  contract.status = 'SUPERSEDED'; if (contract.endPlan?.state === 'WAIT_END') contract.endPlan = { ...contract.endPlan, state: 'CANCELLED', note: 'Đã có hợp đồng mới thay thế' };
  contract.history.push({ action: 'SUPERSEDED', by: actorUsername || 'system', byName: actorUsername || 'Hệ Thống', time: nowStr, detail: 'Thử việc đạt yêu cầu — chuyển sang hợp đồng chính thức' });
  contract.updatedAt = nowStr; contract.updatedBy = actorUsername || 'system';
  const { contractType, renewalIndex } = nextContractTypeAfterProbation();
  const nextContractPayload = defaultContract({
    code: generateContractCode(existingList, contract.employeeCode),
    employeeCode: contract.employeeCode,
    // Kế thừa đúng tài khoản đã liên kết của hợp đồng vừa đóng — xem buildProbationDraftPayload().
    employeeUsername: contract.employeeUsername || null,
    hrProcessId: contract.hrProcessId,
    contractType, renewalIndex,
    startDate: todayISO(), endDate: null, // HR điền cụ thể sau ở màn Hợp Đồng Lao Động (đã xác nhận với người dùng)
    dept: contract.dept,
    status: 'DRAFT',
    creator: actorUsername || 'system', creatorName: actorUsername || 'Hệ Thống (Tự Động)',
    history: [{
      action: 'CREATED', by: actorUsername || 'system', byName: actorUsername || 'Hệ Thống', time: nowStr,
      detail: 'Tự tạo bản nháp hợp đồng chính thức khi Nhân Sự quyết định "Ký hợp đồng chính thức" — cần điền lương/ngày hết hạn cụ thể rồi kích hoạt'
    }]
  });
  return { closedContract: contract, nextContractPayload };
}

// "✏️ Chấm Dứt Thử Việc" (MỚI 11/2026, theo yêu cầu TRỰC TIẾP người dùng, xác nhận qua AskUserQuestion —
// "Đồng ý" cho phương án 1 nút gộp, đặt ở CẢ 2 nơi: Quy Trình Onboarding VÀ Hợp Đồng Lao Động) — dùng ĐƯỢC
// BẤT KỲ LÚC NÀO trong thời gian thử việc (KHÁC applyPostProbationDecision() ở trên, CHỈ chạy đúng lúc
// hoàn thành task templateId=15 "Ra quyết định" ở cuối kỳ thử việc) — phủ 2 lỗ hổng đã xác nhận với người
// dùng: (1) nhân viên "nghỉ ngang" giữa thử việc (chưa tới ngày Đánh Giá Thử Việc), (2) HR muốn chấm dứt
// SỚM không đợi tới hạn review. Route gọi hàm này (routes/records.js POST /laborContracts/:id/
// terminate-probation) chịu trách nhiệm cascade huỷ quy trình Onboarding liên kết (nếu còn IN_PROGRESS)
// + chuyển hồ sơ Hồ Sơ Nhân Sự sang "Đã nghỉ" NGAY (xem employeeProfile.terminateProbationProfile()) —
// hàm NÀY chỉ đóng ĐÚNG hợp đồng, không động tới 2 collection khác (đúng nguyên tắc tách bạch của file
// này, cùng khuôn applyPostProbationDecision()/applyOffboardingTermination() ở trên/dưới).
function terminateProbationContract(contract, reason, actorUsername) {
  if (!contract) throw new HttpError(404, 'Không tìm thấy hợp đồng thử việc');
  if (contract.contractType !== 'PROBATION') throw new HttpError(400, '"Chấm Dứt Thử Việc" chỉ áp dụng cho hợp đồng Thử Việc');
  if (!['DRAFT', 'ACTIVE'].includes(contract.status)) {
    throw new HttpError(409, 'Hợp đồng thử việc không còn ở trạng thái Nháp/Đang hiệu lực (có thể đã được xử lý trước đó)');
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) throw new HttpError(400, 'Vui lòng nhập lý do chấm dứt thử việc');
  const nowStr = nowVN();
  contract.status = 'TERMINATED';
  contract.terminationDate = todayISO();
  contract.terminationReason = trimmedReason.slice(0, 500);
  contract.history.push({ action: 'TERMINATED', by: actorUsername || 'system', byName: actorUsername || 'Hệ Thống', time: nowStr, detail: `Chấm dứt thử việc — Lý do: ${contract.terminationReason}` });
  contract.updatedAt = nowStr; contract.updatedBy = actorUsername || 'system';
  return contract;
}

// OFFBOARDING hoàn tất (COMPLETED) -> đóng hợp đồng đang ACTIVE của nhân viên này lại (nếu có).
function applyOffboardingTermination(contract, hrProcessItem) {
  if (!contract || contract.status !== 'ACTIVE') return contract; // không có hợp đồng active hoặc đã xử lý rồi
  contract.status = 'TERMINATED';
  contract.terminationDate = hrProcessItem.lastWorkingDate || todayISO();
  contract.terminationReason = 'Chấm dứt theo quy trình Offboarding';
  if (contract.endPlan?.state === 'WAIT_END') contract.endPlan = { ...contract.endPlan, state: 'CANCELLED', note: 'Đã nghỉ theo quy trình Offboarding' };
  contract.history.push({
    action: 'TERMINATED', by: 'system', byName: 'Hệ Thống (Tự Động)', time: nowVN(),
    detail: 'Tự đóng hợp đồng khi quy trình Offboarding hoàn tất'
  });
  contract.updatedAt = nowVN(); contract.updatedBy = 'system';
  return contract;
}

// PHÁT HIỆN mức Cao (re-audit lần 3): templateId=1 ("Gửi thư mời nhận việc & hợp đồng lao động") tự tạo
// 1 hợp đồng DRAFT ngay lúc hoàn thành (buildProbationDraftPayload() ở trên), templateId=7 kích hoạt
// DRAFT -> ACTIVE — nhưng huỷ quy trình Onboarding (cancelHrProcess(), lib/recordActions.js) SAU 1 trong
// 2 mốc đó KHÔNG hề đóng/xoá hợp đồng đã tự sinh, để lại "mồ côi" ở DRAFT hoặc ACTIVE. Nếu employeeCode
// của ứng viên bị huỷ sau đó được TÁI SỬ DỤNG cho người mới (tạo onboarding mới trùng mã, sau khi hồ sơ
// DRAFT cũ đã bị dọn — xem cleanupDraftProfileOnOnboardingClosed() ở routes/records.js),
// findActiveContractByEmployeeCode() (dùng cho payroll, lib/payroll.js) sẽ nhận NHẦM hợp đồng ACTIVE
// "mồ côi" của NGƯỜI CŨ làm hợp đồng của người MỚI — tính lương sai đối tượng. Gọi khi huỷ/xoá quy trình
// Onboarding (routes/records.js), cho MỌI hợp đồng tra theo đúng hrProcessId (không theo employeeCode
// — tránh đóng nhầm hợp đồng của 1 lần Onboarding KHÁC cùng employeeCode nếu có, dù hiếm) còn ở DRAFT/
// ACTIVE. Khác applyOffboardingTermination() (chỉ xử lý ACTIVE, vì Offboarding luôn xảy ra SAU khi hợp
// đồng đã ACTIVE): ở đây DRAFT cũng cần đóng vì Onboarding có thể bị huỷ TRƯỚC khi hợp đồng vừa tạo kịp
// kích hoạt (templateId=7 chưa hoàn thành).
function applyOnboardingCancelTermination(contract, hrProcessItem) {
  if (!contract || (contract.status !== 'DRAFT' && contract.status !== 'ACTIVE')) return contract;
  contract.status = 'TERMINATED';
  contract.terminationDate = todayISO();
  contract.terminationReason = 'Quy trình Onboarding liên kết đã bị huỷ/xoá — tự đóng hợp đồng tự sinh để tránh "mồ côi"';
  contract.history.push({
    action: 'TERMINATED', by: 'system', byName: 'Hệ Thống (Tự Động)', time: nowVN(),
    detail: `Tự đóng khi quy trình Onboarding #${hrProcessItem.id} liên kết bị huỷ/xoá`
  });
  contract.updatedAt = nowVN(); contract.updatedBy = 'system';
  return contract;
}

// Trường HR sửa tay được (tạo mới thủ công/sửa hợp đồng đã có) — KHÔNG gồm code/employeeCode/
// hrProcessId/status/renewalIndex/history/amendments/notifiedThresholds (đổi qua các hàm riêng ở trên/
// dưới, không cho ghi đè tự do qua đây).
const MANUAL_EDITABLE_FIELDS = ['contractType', 'startDate', 'endDate', 'baseSalary', ...ALLOWANCE_FIELDS, ...INCOME_FIELDS, 'probationSalaryRate', 'fileUrl', 'fileName', 'dept'];

// Nhãn hiển thị cho từng field sửa tay — dùng để ghi dòng lịch sử "MANUAL_EDIT" bên dưới (VD HR tăng
// lương trực tiếp trên hợp đồng đang hiệu lực thay vì tạo hẳn hợp đồng mới/thêm phụ lục — trước đây
// hành động này KHÔNG để lại dấu vết gì trong history[], khiến "lịch sử tăng lương" biến mất hoàn toàn
// nếu HR chọn sửa thẳng — xem yêu cầu "Lịch Sử Nhân Sự xuyên suốt" đã xác nhận với người dùng).
const MANUAL_EDIT_FIELD_LABELS = {
  contractType: 'Loại hợp đồng', startDate: 'Ngày hiệu lực', endDate: 'Ngày hết hạn',
  baseSalary: 'Lương cơ bản', ...ALLOWANCE_FIELD_LABELS, ...INCOME_FIELD_LABELS,
  probationSalaryRate: 'Tỷ lệ hưởng lương thử việc',
  fileUrl: 'Tệp hợp đồng', fileName: 'Tên tệp', dept: 'Phòng ban'
};
// extraValidTypeIds (11/2026, danh mục "Loại HĐLĐ" tự cấu hình — xem defaults.js::laborContractTypes):
// optional — mảng/Set id các loại hợp đồng admin đã tự thêm (ngoài 3 mã hệ thống PROBATION/FIXED_TERM/
// INDEFINITE luôn được chấp nhận). Để mặc định (không truyền) giữ ĐÚNG hành vi cũ (chỉ 3 mã hệ thống) —
// không phá vỡ các lệnh gọi/test hiện có đang gọi applyManualEdit() với đúng 4 tham số.
function applyManualEdit(contract, payload, actorUsername, actorName, extraValidTypeIds) {
  const body = payload || {};
  const changes = [];
  const extraIds = extraValidTypeIds ? new Set(extraValidTypeIds) : null;
  for (const field of MANUAL_EDITABLE_FIELDS) {
    if (!(field in body)) continue;
    const val = body[field];
    let newVal;
    switch (field) {
      case 'contractType':
        if (!CONTRACT_TYPES.has(val) && !(extraIds && extraIds.has(val))) throw new HttpError(400, 'Loại hợp đồng không hợp lệ');
        newVal = val;
        break;
      case 'baseSalary':
      case 'responsibilityAllowance': case 'concurrentAllowance': case 'hazardAllowance':
      case 'lunchAllowance': case 'transportAllowance': case 'phoneAllowance': case 'otherAllowance':
      case 'socialInsuranceSalary': case 'productivityBonus': case 'otherIncome': {
        const n = val === '' || val === null || val === undefined ? null : Number(val);
        if (n !== null && (!Number.isFinite(n) || n < 0)) throw new HttpError(400, `${MANUAL_EDIT_FIELD_LABELS[field]} không hợp lệ`);
        newVal = n;
        break;
      }
      case 'probationSalaryRate': {
        const n = val === '' || val === null || val === undefined ? null : Number(val);
        if (n !== null && !PROBATION_SALARY_RATES.has(n)) throw new HttpError(400, 'Tỷ lệ hưởng lương thử việc chỉ nhận 85 hoặc 100 (%)');
        newVal = n;
        break;
      }
      case 'startDate': case 'endDate':
        if (val != null && val !== '' && isNaN(new Date(val).getTime())) throw new HttpError(400, 'Ngày không hợp lệ');
        newVal = val || null;
        break;
      case 'fileUrl':
        // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao): field này trước đây rơi vào nhánh
        // "default" bên dưới — chỉ trim/cắt độ dài, KHÔNG hề xác minh đúng khuôn "/uploads/<tên-file>"
        // (mở lại nguy cơ scheme javascript:/URL ngoài hệ thống mà assertUploadedFileUrl() đã chặn ở
        // MỌI field file khác trong hệ thống) — và cũng không có gì xác minh CHÍNH CHỦ đã tải file lên
        // (xem bước gọi assertPayloadFileUrlsOwnedByUser() ở routes/records.js ngay sau applyManualEdit()).
        newVal = val == null || val === '' ? null : String(val).trim().slice(0, 300);
        assertUploadedFileUrl(newVal, 'Tệp hợp đồng');
        break;
      default:
        newVal = val == null ? null : String(val).trim().slice(0, 300);
    }
    if (contract[field] !== newVal) changes.push({ field, oldValue: contract[field], newValue: newVal });
    contract[field] = newVal;
  }
  if (contract.startDate && contract.endDate && contract.contractType !== 'INDEFINITE' && contract.startDate > contract.endDate) {
    throw new HttpError(400, 'Ngày hiệu lực phải trước ngày hết hạn');
  }
  if (changes.length) {
    const detail = changes.map(c => `${MANUAL_EDIT_FIELD_LABELS[c.field] || c.field}: "${c.oldValue ?? '(trống)'}" → "${c.newValue ?? '(trống)'}"`).join('; ');
    contract.history.push({ action: 'MANUAL_EDIT', by: actorUsername, byName: actorName || actorUsername, time: nowVN(), detail });
  }
  contract.updatedAt = nowVN(); contract.updatedBy = actorUsername;
}

// HR kích hoạt tay 1 hợp đồng DRAFT (dùng cho hợp đồng chính thức tự tạo ở applyPostProbationDecision()
// sau khi HR đã điền đủ lương/ngày hết hạn, hoặc hợp đồng tạo thủ công hoàn toàn) — đóng hợp đồng ACTIVE
// cũ (nếu có, khác bản ghi này) thành SUPERSEDED để đảm bảo bất biến "chỉ 1 hợp đồng ACTIVE/nhân viên".
function assertReadyToActivate(contract) {
  if (contract.status !== 'DRAFT') throw new HttpError(409, 'Chỉ kích hoạt được hợp đồng đang ở trạng thái Nháp');
  if (!contract.startDate) throw new HttpError(400, 'Vui lòng nhập Ngày hiệu lực trước khi kích hoạt');
  if (contract.contractType !== 'INDEFINITE' && !contract.endDate) {
    throw new HttpError(400, 'Vui lòng nhập Ngày hết hạn trước khi kích hoạt (chỉ hợp đồng Vô thời hạn mới bỏ trống được)');
  }
}
function applyActivateManual(contract, actorUsername) {
  assertReadyToActivate(contract);
  contract.status = 'ACTIVE';
  contract.history.push({ action: 'ACTIVATED', by: actorUsername, byName: actorUsername, time: nowVN(), detail: 'Kích hoạt hợp đồng' });
  contract.updatedAt = nowVN(); contract.updatedBy = actorUsername;
  return contract;
}

// ----- Gỡ kích hoạt nhầm (v33.27): đưa về đúng tình trạng ngay trước khi kích hoạt -----
// contract.activation = { supersededId } ghi lúc kích hoạt. Hợp đồng kích hoạt trước v33.27 chưa có thì tìm theo lịch sử "Tự đóng do hợp đồng <mã> được kích hoạt".
const closedBy = (code) => `Tự đóng do hợp đồng ${code} được kích hoạt`;
function supersededByActivation(contract, list) {
  const others = (list || []).filter(c => c.id !== contract.id && c.status === 'SUPERSEDED' && String(c.employeeCode).toLowerCase() === String(contract.employeeCode).toLowerCase());
  return contract.activation ? others.find(c => c.id === contract.activation.supersededId) || null : others.find(c => (c.history || []).filter(h => h?.action === 'SUPERSEDED').at(-1)?.detail === closedBy(contract.code)) || null;
}
// Kỳ lương đã gửi duyệt trở đi mà phiếu lương tính theo hợp đồng này thì không gỡ, để số lương đã duyệt không mất căn cứ.
function assertCanRevertActivation(contract, payslips, periods) {
  if (contract.status !== 'ACTIVE') throw new HttpError(409, 'Chỉ gỡ được hợp đồng đang hiệu lực');
  if (['WAIT_END', 'ENDING', 'WAIT_LOCK'].includes(contract.endPlan?.state)) throw new HttpError(409, 'Hợp đồng đang hẹn chấm dứt. Hãy bỏ lịch chấm dứt trước rồi gỡ');
  const used = new Set((payslips || []).filter(p => p.contractId === contract.id).map(p => p.periodId)), period = (periods || []).find(p => used.has(p.id) && p.status !== 'DRAFT');
  if (period) throw new HttpError(409, `Kỳ lương tháng ${period.periodMonth}/${period.periodYear} ${period.status === 'PENDING_APPROVAL' ? 'đang chờ duyệt' : 'đã duyệt'} có dùng hợp đồng này. Hãy mở lại kỳ lương trước, hoặc dùng Đóng Hợp Đồng`);
}
function revertReason(raw) { const reason = String(raw || '').trim().slice(0, 300); if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do gỡ'); return reason; }
function applyRevertActivation(contract, reason, user) {
  contract.status = 'DRAFT'; delete contract.activation; contract.notifiedThresholds = [];
  contract.history = [...(contract.history || []), { action: 'ACTIVATION_REVERTED', by: user.username, byName: user.name || user.username, time: nowVN(), detail: `Gỡ kích hoạt nhầm, trở về Nháp: ${reason}` }];
  contract.updatedAt = nowVN(); contract.updatedBy = user.username; return contract;
}
function applyRestoreSuperseded(contract, code, user) {
  if (contract.status !== 'SUPERSEDED') throw new HttpError(409, 'Hợp đồng trước đó vừa thay đổi, vui lòng Làm Mới rồi thử lại');
  contract.status = 'ACTIVE';
  contract.history = [...(contract.history || []), { action: 'RESTORED', by: user.username, byName: user.name || user.username, time: nowVN(), detail: `Hiệu lực trở lại do gỡ kích hoạt nhầm hợp đồng ${code}` }];
  contract.updatedAt = nowVN(); contract.updatedBy = user.username; return contract;
}

// Hợp đồng của chính nhân viên, chỉ những gì được xem (v33.27).
function ownContractsView(list, username) {
  const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k] ?? null]));
  return (list || []).filter(c => username && c.employeeUsername === username && c.status !== 'DRAFT').sort((a, b) => (b.status === 'ACTIVE') - (a.status === 'ACTIVE') || String(b.startDate || '').localeCompare(String(a.startDate || '')) || b.id - a.id)
    .map(c => ({ ...pick(c, ['id', 'code', 'contractType', 'status', 'startDate', 'endDate', 'terminationDate', 'baseSalary', 'fileUrl', 'fileName']), amendments: (c.amendments || []).filter(a => !a.cancelled).map(a => pick(a, ['id', 'amendmentType', 'effectiveDate', 'applyDate', 'oldValue', 'newValue', 'fileUrl', 'fileName'])) }));
}

function assertValidAmendment(payload) {
  if (!payload?.amendmentType || !String(payload.amendmentType).trim()) throw new HttpError(400, 'Vui lòng nhập Loại thay đổi');
  if (!payload?.effectiveDate || isNaN(new Date(payload.effectiveDate).getTime())) throw new HttpError(400, 'Vui lòng nhập Ngày hiệu lực thay đổi hợp lệ');
  // applyDate ("Ngày áp dụng") — TUỲ CHỌN, KHÁC effectiveDate ("Ngày hiệu lực": thời điểm thay đổi THẬT
  // SỰ có hiệu lực) — VD quyết định tăng lương ký/áp dụng 1 ngày nhưng hiệu lực từ đầu tháng sau, 2 mốc
  // thời gian riêng theo yêu cầu người dùng (9/2026). Chỉ validate khi CÓ gửi kèm (không bắt buộc).
  if (payload?.applyDate && isNaN(new Date(payload.applyDate).getTime())) throw new HttpError(400, 'Ngày áp dụng không hợp lệ');
}
// fileUrl/fileName ("Quyết định" đính kèm) — bổ sung theo yêu cầu người dùng: mỗi thay đổi lương/chức
// vụ giữa kỳ hợp đồng (addAmendment(), KHÁC applyManualEdit() chỉ dùng lúc còn DRAFT trước khi kích
// hoạt — xem chú thích hàm đó, cố ý KHÔNG thêm file ở đó vì chưa phải thay đổi chính thức) nên có văn
// bản quyết định gắn kèm để tra soát lịch sử sau này, cùng khuôn "Quyết định" ở
// lib/employeeProfile.js::applyPositionAssignment(). TUỲ CHỌN (không bắt buộc — nhiều loại thay đổi nhỏ
// có thể không cần quyết định riêng).
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): hàm này TRƯỚC ĐÂY không hề
// kiểm trạng thái hợp đồng — thêm được phụ lục (VD "Tăng lương") vào hợp đồng còn DRAFT (chưa ký/chưa
// kích hoạt), đã TERMINATED (chấm dứt), EXPIRED (hết hạn) hay SUPERSEDED (đã bị hợp đồng sau thay thế).
// Phụ lục là văn bản sửa đổi 1 hợp đồng ĐANG CÓ HIỆU LỰC — gắn vào hợp đồng không hiệu lực là sai
// nghiệp vụ, mà vẫn được computeHrReportSummary() (lib/employeeProfile.js) tính thẳng vào mục "tăng
// lương" của Báo Cáo Nhân Sự nên còn làm sai cả số liệu báo cáo. Hợp đồng còn DRAFT muốn sửa lương/ngày
// thì dùng applyManualEdit() (đúng công cụ cho giai đoạn đó, xem chú thích ở trên).
// ----- Phụ lục đổi lương cơ bản (v33.16) -----
// contract.salaryChanges: [{ id (của phụ lục), effectiveDate, from, to, by, byName, at, appliedAt }]. Áp cho CẢ THÁNG có ngày hiệu lực, không chia theo ngày.
// contract.baseSalary luôn là mức đang dùng; phụ lục của tháng sau thì chờ, jobs/laborContractSalaryChange.js đổi khi sang tháng đó.
const monthEndOf = (day) => { const [y, m] = day.split('-').map(Number); return localDateStr(new Date(y, m, 0)); };
// Lương cơ bản dùng cho kỳ kết thúc ngày periodEnd: bỏ các lần đổi hiệu lực sau kỳ, tính cả lần đổi trong kỳ chưa kịp áp.
function salaryForPeriod(contract, periodEnd) {
  const list = [...(contract?.salaryChanges || [])].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)), later = list.find(c => c.appliedAt && c.effectiveDate > periodEnd), waiting = list.filter(c => !c.appliedAt && c.effectiveDate <= periodEnd).at(-1);
  return Number(later ? later.from : waiting ? waiting.to : contract?.baseSalary);
}
// Đổi baseSalary cho các phụ lục đã tới tháng hiệu lực. → các lần vừa áp.
function applyDueSalaryChanges(contract, today = todayISO()) {
  const due = (contract.salaryChanges || []).filter(c => !c.appliedAt && c.effectiveDate <= monthEndOf(today)).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  for (const c of due) {
    c.from = contract.baseSalary ?? c.from; contract.baseSalary = c.to; c.appliedAt = nowVN();
    contract.history = [...(contract.history || []), { action: 'SALARY_CHANGED', by: c.by, byName: c.byName, time: c.appliedAt, detail: `Lương cơ bản theo phụ lục: ${Number(c.from || 0).toLocaleString('vi-VN')}đ thành ${Number(c.to).toLocaleString('vi-VN')}đ, hiệu lực ${c.effectiveDate.split('-').reverse().join('/')}` }];
    contract.updatedAt = c.appliedAt;
  }
  return due;
}
// Huỷ phụ lục đổi lương chưa tới tháng áp dụng (nhập nhầm). Phụ lục vẫn còn trong danh sách, ghi rõ đã huỷ.
function cancelSalaryChange(contract, changeId, rawReason, actorUsername, actorName) {
  const reason = String(rawReason || '').trim().slice(0, 300), change = (contract.salaryChanges || []).find(c => c.id === changeId);
  if (!change) throw new HttpError(404, 'Không tìm thấy lần đổi lương này, vui lòng Làm Mới');
  if (change.appliedAt) throw new HttpError(409, 'Mức lương này đã áp dụng, không huỷ được. Nhập sai thì sửa ở Sửa Thông Tin Hợp Đồng');
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do huỷ');
  const by = actorName || actorUsername, day = change.effectiveDate.split('-').reverse().join('/');
  contract.salaryChanges = contract.salaryChanges.filter(c => c !== change);
  contract.amendments = (contract.amendments || []).map(a => (a.id === changeId ? { ...a, cancelled: { by: actorUsername, byName: by, at: nowVN(), reason } } : a));
  contract.history.push({ action: 'SALARY_CHANGE_CANCELLED', by: actorUsername, byName: by, time: nowVN(), detail: `Huỷ phụ lục đổi lương hiệu lực ${day}: ${reason}` });
  contract.updatedAt = nowVN(); contract.updatedBy = actorUsername;
  return change;
}
// Màn hình hoặc file Excel mở từ trước khi lương đổi theo phụ lục: không để mức cũ ghi đè. baseSalaryWas: mức lúc mở màn hình.
// Không có baseSalaryWas (file Excel, hoặc trang chưa tải lại từ bản cũ): chặn khi số gửi lên đúng bằng mức trước phụ lục gần nhất.
function guardStaleSalary(contract, body) {
  if (!body || !('baseSalary' in body)) return body;
  const { baseSalaryWas, ...rest } = body, num = (v) => (v === '' || v === null || v === undefined ? null : Number(v)), now = num(contract.baseSalary), sent = num(rest.baseSalary), vn = (n) => (n === null ? 'trống' : `${n.toLocaleString('vi-VN')}đ`);
  if (!('baseSalaryWas' in body)) {
    const last = [...(contract.salaryChanges || [])].filter(c => c.appliedAt).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)).at(-1);
    if (last && sent !== now && sent === num(last.from)) throw new HttpError(409, `Lương cơ bản gửi lên (${vn(sent)}) là mức trước phụ lục hiệu lực ${last.effectiveDate.split('-').reverse().join('/')}, đang áp dụng ${vn(now)}. Tải lại trang, hoặc tải lại file rồi nhập`);
    return rest;
  }
  if (num(baseSalaryWas) === now) return rest;
  if (sent !== num(baseSalaryWas)) throw new HttpError(409, `Lương cơ bản vừa đổi thành ${vn(now)} từ lúc bạn mở hợp đồng này. Vui lòng mở lại rồi sửa`);
  const { baseSalary, ...others } = rest; return others; // không đụng ô lương: giữ mức mới
}
function readNewSalary(contract, payload) {
  if (payload.newBaseSalary === undefined || payload.newBaseSalary === null || payload.newBaseSalary === '') return null;
  const to = Number(payload.newBaseSalary), day = String(payload.effectiveDate).slice(0, 10);
  if (!Number.isFinite(to) || to <= 0 || to > 1e10) throw new HttpError(400, 'Lương cơ bản mới không hợp lệ');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, 'Ngày hiệu lực không hợp lệ');
  if (contract.startDate && day < contract.startDate) throw new HttpError(400, 'Ngày hiệu lực của mức lương mới không được trước ngày hiệu lực hợp đồng');
  const list = contract.salaryChanges || [], newest = list.map(c => c.effectiveDate).sort().at(-1);
  if (newest && day <= newest) throw new HttpError(409, `Đã có phụ lục đổi lương hiệu lực ${newest.split('-').reverse().join('/')}. Phụ lục mới phải có ngày hiệu lực sau ngày đó. ${list.some(c => !c.appliedAt && c.effectiveDate === newest) ? 'Phụ lục đó chưa áp dụng: nhập sai thì bấm Huỷ ở Lịch Sử Lương Cơ Bản rồi thêm lại' : 'Nhập sai mức đang áp dụng thì sửa ở Sửa Thông Tin Hợp Đồng'}`);
  const from = salaryForPeriod(contract, monthEndOf(day)) || 0;
  if (from === to) throw new HttpError(400, 'Lương cơ bản mới bằng mức đang áp dụng');
  return { from, to, day };
}
function addAmendment(contract, payload, actorUsername, actorName) {
  if (contract.status !== 'ACTIVE') {
    throw new HttpError(409, contract.status === 'DRAFT'
      ? 'Hợp đồng còn ở trạng thái Nháp — sửa trực tiếp nội dung hợp đồng (Cập nhật) rồi kích hoạt, chỉ hợp đồng ĐANG HIỆU LỰC mới bổ sung phụ lục được'
      : 'Chỉ bổ sung phụ lục được cho hợp đồng ĐANG HIỆU LỰC (hợp đồng đã chấm dứt/hết hạn/bị thay thế không sửa đổi được nữa)');
  }
  assertValidAmendment(payload);
  const salary = readNewSalary(contract, payload), money = (n) => `${Number(n).toLocaleString('vi-VN')}đ`;
  const { assertUploadedFileUrl } = require('./createValidation'); // require trễ — tránh vòng lặp require
  assertUploadedFileUrl(payload.fileUrl, 'Tệp quyết định');
  const amendment = {
    id: randomUUID(),
    amendmentType: String(payload.amendmentType).trim().slice(0, 100),
    effectiveDate: String(payload.effectiveDate).trim(),
    applyDate: payload.applyDate ? String(payload.applyDate).trim().slice(0, 10) : null,
    oldValue: salary ? money(salary.from) : payload.oldValue ? String(payload.oldValue).trim().slice(0, 300) : null,
    newValue: salary ? money(salary.to) : payload.newValue ? String(payload.newValue).trim().slice(0, 300) : null,
    note: payload.note ? String(payload.note).trim().slice(0, 500) : null,
    fileUrl: payload.fileUrl ? String(payload.fileUrl).trim().slice(0, 500) : null,
    fileName: payload.fileUrl ? String(payload.fileName || '').trim().slice(0, 200) : null,
    createdAt: nowVN(), createdBy: actorUsername, createdByName: actorName || actorUsername
  };
  if (salary) amendment.salaryChange = true;
  contract.amendments = [...(contract.amendments || []), amendment];
  contract.history.push({ action: 'AMENDMENT_ADDED', by: actorUsername, byName: actorName || actorUsername, time: nowVN(), detail: `Bổ sung thay đổi: ${amendment.amendmentType}` });
  if (salary) {
    contract.salaryChanges = [...(contract.salaryChanges || []), { id: amendment.id, effectiveDate: salary.day, from: salary.from, to: salary.to, by: actorUsername, byName: actorName || actorUsername, at: nowVN(), appliedAt: null }];
    applyDueSalaryChanges(contract);
  }
  contract.updatedAt = nowVN(); contract.updatedBy = actorUsername;
  return amendment;
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Thấp): "Ngày chấm dứt" gửi kèm khi HR đóng
// tay 1 hợp đồng (POST /api/records/laborContracts/:id/status) trước đây KHÔNG được validate gì cả. Luật
// áp dụng ở đây: phải là ngày hợp lệ, KHÔNG trước Ngày hiệu lực hợp đồng, và không ở tương lai quá xa
// (tối đa 1 năm tới — chấm dứt có báo trước xa nhất theo Bộ luật Lao động cũng chỉ 45-120 ngày, xa hơn
// chắc chắn là gõ nhầm năm). Bỏ trống vẫn hợp lệ (caller tự mặc định = hôm nay).
const TERMINATION_MAX_FUTURE_DAYS = 365;
function assertValidTerminationDate(rawDate, contractStartDate) {
  const value = String(rawDate || '').trim();
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new HttpError(400, 'Ngày chấm dứt không hợp lệ');
  if (contractStartDate && value < String(contractStartDate)) {
    throw new HttpError(400, `Ngày chấm dứt (${value}) không được trước Ngày hiệu lực hợp đồng (${contractStartDate})`);
  }
  const maxDate = localDateStr(new Date(Date.now() + TERMINATION_MAX_FUTURE_DAYS * 86400000));
  if (value > maxDate) {
    throw new HttpError(400, `Ngày chấm dứt quá xa trong tương lai (tối đa tới ${maxDate}) — vui lòng kiểm tra lại`);
  }
  return value;
}

function assertValidManualStatusTransition(currentStatus, nextStatus) {
  if (!STATUSES.has(nextStatus)) throw new HttpError(400, 'Trạng thái không hợp lệ');
  if (!['TERMINATED', 'EXPIRED'].includes(nextStatus)) {
    throw new HttpError(400, 'Chỉ chuyển tay được sang "Đã chấm dứt"/"Hết hạn" — các trạng thái khác do hệ thống tự đặt theo quy trình');
  }
  if (currentStatus !== 'ACTIVE') throw new HttpError(409, 'Chỉ đóng được hợp đồng đang hiệu lực (ACTIVE)');
}

module.exports = {
  CONTRACT_TYPES, STATUSES, POST_PROBATION_DECISIONS, MANUAL_EDITABLE_FIELDS, ALLOWANCE_FIELDS, ALLOWANCE_FIELD_LABELS,
  INCOME_FIELDS, INCOME_FIELD_LABELS, PROBATION_SALARY_RATES,
  canManageContracts, assertNotSelfDecidingLaborContract, findContractsByEmployeeCode, findActiveContractByEmployeeCode, findLatestContractForProcess, assertCanDecideProbation, findProbationToDecide, assertCanDropOnboarding,
  generateContractCode, defaultContract,
  buildProbationDraftPayload, applyActivateProbation, applyPostProbationDecision, applyOffboardingTermination,
  applyOnboardingCancelTermination, terminateProbationContract,
  applyManualEdit, applyActivateManual, closedBy, supersededByActivation, assertCanRevertActivation, revertReason, applyRevertActivation, applyRestoreSuperseded, ownContractsView, addAmendment, cancelSalaryChange, guardStaleSalary, salaryForPeriod, applyDueSalaryChanges, monthEndOf, assertValidManualStatusTransition, assertValidTerminationDate
};
