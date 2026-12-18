// lib/workflowEngine.js — Bản sao phía SERVER của logic phê duyệt theo bước đang chạy ở JS trình
// duyệt (index.html). Trước đây "duyệt hồ sơ" chỉ là client tự tính toán rồi POST nguyên collection
// lên ghi đè — server không hề kiểm tra người gọi có đúng là approver ở đúng bước hay không, ai có
// phiên đăng nhập hợp lệ (bất kỳ nhân viên nào) cũng gọi thẳng API để tự duyệt hồ sơ của mình được.
// Đây là gốc chính của Bước 1 (phương án C): server tự xác minh lại đúng bước quy trình trước khi
// chấp nhận ghi.
//
// LƯU Ý BẢO TRÌ: các hàm normalizeApproversList/getStepApprovedUsernames/canApproveStep/
// isStepApprovalComplete PHẢI giữ giống hệt logic cùng tên trong index.html — sửa 1 bên phải sửa cả
// 2 bên, vì đây là 2 cài đặt độc lập (không import chung được do index.html chạy trong trình duyệt).

const crypto = require('crypto');

// ===== Sao y nguyên từ index.html (không phụ thuộc DOM, port thẳng được) =====
function normalizeApproversList(stepApprovers) {
  if (Array.isArray(stepApprovers)) return stepApprovers;
  if (stepApprovers) return [stepApprovers];
  return [];
}

function getStepApprovedUsernames(history, step) {
  return new Set((history || []).filter(h => h.step === step && h.action === 'APPROVED' && !h.invalidated).map(h => h.username));
}

function canApproveStep(user, stepApprovers, history, step) {
  if (!user) return false;
  // Quyết định của người dùng (11/2026): KHÔNG còn bypass cho perms.admin — admin chỉ được
  // duyệt nếu THẬT SỰ có trong approversList (được gán đúng bước). Trước đây có
  // `if (user.perms?.admin) return true;` ở đây — đã bỏ theo yêu cầu "không ở đúng vị trí
  // trong quy trình phê duyệt thì không được phê duyệt", áp dụng cho MỌI hồ sơ. Lối thoát
  // "người duyệt bị khoá tài khoản" đã không còn cần thiết: findMissingApproverStep() (dùng ở
  // routes/create.js) đã chặn TẠO MỚI hồ sơ nếu bất kỳ bước nào không còn ai active để duyệt;
  // trường hợp hiếm người duyệt nghỉ SAU khi hồ sơ đã PENDING thì xử lý bằng cách sửa approvers
  // ở cấu hình quy trình để thêm người thay thế, không dùng cờ admin chung nữa.
  const approversList = normalizeApproversList(stepApprovers);
  if (!approversList.includes(user.username)) return false;
  return !getStepApprovedUsernames(history, step).has(user.username);
}

// anyApprover (11/2026, theo yêu cầu người dùng: "cho phép một trong những người trong bước đấy phê
// duyệt là có thể qua... phải là động, tôi chọn thì nó mới thực hiện như vậy, còn không thì thôi") —
// tham số MỚI, mặc định falsy = giữ NGUYÊN hành vi "ĐỒNG PHÊ DUYỆT" cũ (mọi bước chưa ai bật tuỳ chọn
// này ở cấu hình quy trình không đổi gì). Khi true (admin đã bật "chỉ cần 1 người duyệt" cho ĐÚNG bước
// này ở màn Quy Trình & Phê Duyệt — coApprovalMode[step]==='ANY', xem flatWorkflowConfigToSteps() dưới),
// chỉ cần ÍT NHẤT 1 trong danh sách approversList đã duyệt là coi bước hoàn tất, dùng .some() thay
// .every(). PHẢI giữ giống hệt bản mirror client isStepApprovalComplete() ở public/js/core.js.
function isStepApprovalComplete(user, stepApprovers, history, step, anyApprover) {
  // Xem chú thích ở canApproveStep() — đã bỏ `if (user?.perms?.admin) return true;`.
  const approversList = normalizeApproversList(stepApprovers);
  if (approversList.length === 0) return true;
  const approved = getStepApprovedUsernames(history, step);
  return anyApprover ? approversList.some(u => approved.has(u)) : approversList.every(u => approved.has(u));
}

// Đăng Ký Xe không có hàm kiểm tra trùng lịch tương đương findMeetingConflict() (Phòng Họp) — biển số
// xe chỉ được Phòng Hành Chính GÁN lúc DUYỆT (extraFields.assignedPlate, không phải lúc tạo phiếu như
// phòng họp), nên kiểm tra trùng phải chạy ngay tại đây, ngay trước khi ghi assignedPlate. existingCar
// Regs do CALLER (routes/workflow.js) tự đọc collection carRegs truyền vào (chỉ carRegs cần).
function findCarPlateConflict(existingCarRegs, itemId, plate, startTime, endTime) {
  if (!plate) return null;
  const newStart = new Date(startTime).getTime();
  const newEnd = new Date(endTime).getTime();
  if (!Number.isFinite(newStart) || !Number.isFinite(newEnd)) return null;
  return (existingCarRegs || []).find(c => {
    if (c.id === itemId || c.assignedPlate !== plate) return false;
    if (c.status === 'REJECTED' || c.status === 'CANCELLED') return false;
    const cStart = new Date(c.startTime).getTime();
    const cEnd = new Date(c.endTime).getTime();
    // Bản ghi lỗi định dạng (NaN) coi là CÓ trùng (an toàn hơn: chặn gán trùng biển số cho tới khi bản
    // ghi lỗi được xử lý) thay vì bỏ qua như trước — khớp đúng lý luận findMeetingConflict() ở
    // lib/createValidation.js (trước đây 2 hàm xử lý bất đối xứng: Phòng Họp coi NaN là "có trùng" còn
    // Xe coi NaN là "không trùng" — audit Đợt 5, Giai đoạn 4. Chưa từng khai thác được vì mọi đường ghi
    // hiện tại đã validate ngày hợp lệ trước khi tới đây, nhưng đáng đồng bộ lại cho nhất quán/an toàn.
    if (!Number.isFinite(cStart) || !Number.isFinite(cEnd)) return true;
    return newStart < cEnd && cStart < newEnd;
  });
}

// LỖI THẬT phát hiện đợt rà soát chuyên sâu (10/2026): chỉ có findCarPlateConflict() (kiểm tra trùng
// BIỂN SỐ) — hoàn toàn KHÔNG kiểm tra trùng TÀI XẾ. Người Điều Hành Xe duyệt phiếu A (08:00-10:00, xe 1,
// gán tài xế "nva") rồi duyệt phiếu B (09:00-11:00, xe 2 KHÁC, cũng gán tài xế "nva") — 2 biển số khác
// nhau nên findCarPlateConflict() không phát hiện gì, cả 2 phiếu đều được duyệt bình thường (chỉ cần 2
// thao tác tuần tự qua UI, KHÔNG cần race condition) — 1 tài xế bị phân công lái 2 xe cùng lúc, chỉ lộ
// ra khi tài xế/người đăng ký phát hiện thủ công. Mirror y hệt findCarPlateConflict() (cùng quy ước bỏ
// qua REJECTED/CANCELLED, coi ngày lỗi định dạng là CÓ trùng), chỉ đổi field so khớp.
function findCarDriverConflict(existingCarRegs, itemId, driverUsername, startTime, endTime) {
  if (!driverUsername) return null;
  const newStart = new Date(startTime).getTime();
  const newEnd = new Date(endTime).getTime();
  if (!Number.isFinite(newStart) || !Number.isFinite(newEnd)) return null;
  return (existingCarRegs || []).find(c => {
    if (c.id === itemId || c.assignedDriverUsername !== driverUsername) return false;
    if (c.status === 'REJECTED' || c.status === 'CANCELLED') return false;
    const cStart = new Date(c.startTime).getTime();
    const cEnd = new Date(c.endTime).getTime();
    if (!Number.isFinite(cStart) || !Number.isFinite(cEnd)) return true;
    return newStart < cEnd && cStart < newEnd;
  });
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Trung bình): đối chiếu 2 field phân công xe do "Phần Dành
// Cho Phòng Hành Chính" gửi lên với ĐÚNG danh mục quản trị của chúng — assignedVehicleType phải là 1
// mục trong DB.carVehicleTypes (client chỉ có <select> đổ từ danh mục này, xem
// populateCarAssignedVehicleTypeSelect() ở public/js/core.js), assignedTaxiCompany phải nằm trong
// DB.carTaxiCompanies. Trước đây cả 2 được ghi nguyên chuỗi client gửi: tên lệch/bịa khiến logic "dọn
// field đối lập khi chuyển Taxi" (applyWorkflowAction()/reassignCarDispatch()) tra không ra mục danh
// mục nào và xử lý NHẦM sang nhánh xe đội nhà. Dùng CHUNG cho cả 2 đường ghi (duyệt + đổi tài xế-xe
// sau duyệt) nên đặt ở đây và export — ErrorClass truyền vào để mỗi bên ném đúng loại lỗi của mình
// (WorkflowError vs HttpError), vì 2 lớp lỗi này không dùng chung được.
// Giá trị RỖNG/không gửi = "không đổi field này" -> bỏ qua, không phải lỗi (giữ nguyên hành vi cũ của
// vòng lặp config.extraFields, vốn chỉ ghi khi giá trị truthy).
function assertValidCarAssignmentCatalogs(extraFields, carVehicleTypes, carTaxiCompanies, ErrorClass) {
  const vehicleType = String(extraFields?.assignedVehicleType || '').trim();
  if (vehicleType) {
    const list = Array.isArray(carVehicleTypes) ? carVehicleTypes : [];
    if (!list.some(t => t && t.name === vehicleType)) {
      throw new ErrorClass(400, `Loại xe cụ thể "${vehicleType}" không có trong danh mục — vui lòng chọn lại`);
    }
  }
  const taxiCompany = String(extraFields?.assignedTaxiCompany || '').trim();
  if (taxiCompany) {
    const list = Array.isArray(carTaxiCompanies) ? carTaxiCompanies : [];
    if (!list.includes(taxiCompany)) {
      throw new ErrorClass(400, `Hãng taxi "${taxiCompany}" không có trong danh mục — vui lòng chọn lại`);
    }
  }
}

// ===== Văn Bản Trình: quy trình theo loại + lớp phê duyệt bổ sung (khớp index.html) =====
const SUBMISSION_TYPES = [
  { key: 'CHU_TRUONG', label: 'Tờ trình xin chủ trương' },
  { key: 'KINH_PHI', label: 'Tờ trình duyệt kinh phí' },
  { key: 'NHAN_SU', label: 'Tờ trình nhân sự / bổ nhiệm' },
  { key: 'QUY_CHE', label: 'Tờ trình ban hành Quy chế / Quy định' },
  { key: 'KHAC', label: 'Tờ trình khác' }
];

function getSubmissionDeptWorkflowConfig(type, dept, appData) {
  const typeEntry = SUBMISSION_TYPES.find(t => t.label === type);
  const typeKey = typeEntry ? typeEntry.key : 'KHAC';
  const typeMap = appData.submissionTypeDeptWorkflows?.[typeKey];
  const fromType = typeMap ? typeMap[dept] : null;
  if (fromType) return fromType;
  return appData.submissionDeptWorkflows?.[dept] || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
}

function resolveSubmissionWorkflow(sub, appData) {
  if (sub.effectiveSteps && sub.effectiveApprovers) {
    return { steps: sub.effectiveSteps, approvers: sub.effectiveApprovers };
  }
  const baseConfig = getSubmissionDeptWorkflowConfig(sub.type, sub.dept, appData);
  const baseWf = (appData.workflows || []).find(w => w.id === baseConfig.workflowId) || { steps: [{ order: 1, name: 'Sếp duyệt' }] };
  const steps = baseWf.steps.map(s => ({ order: s.order, name: s.name }));
  const approvers = {};
  baseWf.steps.forEach(s => { approvers[s.order] = resolveStepApproverUsernames(baseConfig, s.order, appData.users); });
  return { steps, approvers };
}

// resolveStepApproverUsernames() (lib/positionApprovers.js) — ĐIỂM TRA CỨU DUY NHẤT cho approvers[stepOrder]
// của 1 bước, xử lý cả bước "Theo vị trí" (approverMode[stepOrder]==='POSITION', tính ĐỘNG từ
// approversByPosition[stepOrder] + DB.users hiện tại) lẫn bước PEOPLE thường (đọc thẳng
// approvers[stepOrder], hành vi CŨ 100%). Tách file riêng (không định nghĩa thẳng ở đây) vì
// lib/createValidation.js (2 module snapshot lúc tạo — Văn Bản Trình/Phê Duyệt HĐ) cũng cần gọi hàm
// NÀY, mà file này (workflowEngine.js) đã require('./createValidation') sẵn — require ngược lại sẽ tạo
// vòng lặp, xem chú thích đầu file lib/positionApprovers.js.
const { resolveStepApproverUsernames } = require('./positionApprovers');

// Quy đổi { workflowId, approvers } (Doc/CarReg/Office, tra cứu qua DB.workflows) sang cùng dạng
// { steps, approvers } phẳng mà Submission đã dùng sẵn — để phần xử lý chuyển bước dùng chung 1 mã.
// approvers[s.order] giờ tra qua resolveStepApproverUsernames() (KHÔNG đọc thẳng wfConfig.approvers[s.order]
// nữa) — đây là điểm TRUNG TÂM DUY NHẤT mọi module (trừ 2 module snapshot ở lib/createValidation.js) đi
// qua trước khi tới canApproveStep(), nên bước "Theo vị trí" tự động có hiệu lực ở TẤT CẢ các module gọi
// hàm này (docs/carRegs/officeReqs/vppRegistrations/contractsSignedFile/itPriceApprovals(RETAIL+WHOLESALE)/
// budgetEntries/operationOrders(STORE+HO)) mà KHÔNG cần sửa riêng từng module.
function flatWorkflowConfigToSteps(wfConfig, appData) {
  const wf = (appData.workflows || []).find(w => w.id === wfConfig?.workflowId) || { steps: [{ order: 1, name: 'Duyệt' }] };
  const approvers = {};
  wf.steps.forEach(s => { approvers[s.order] = resolveStepApproverUsernames(wfConfig, s.order, appData.users); });
  // anyApprover (11/2026, "cho phép 1 trong những người ở bước đấy duyệt là qua") — gắn thẳng vào MỖI
  // step object từ coApprovalMode[order] (cấu hình phòng ban, cùng cấp với approvers/approverMode/
  // approversByPosition — xem renderWorkflowTab() module-ngansach.js) để applyWorkflowAction() đọc thẳng
  // steps[currentStep-1]?.anyApprover khi gọi isStepApprovalComplete(), không cần truyền thêm map riêng
  // qua nhiều tầng gọi. MẶC ĐỊNH false/undefined khi admin CHƯA bật — giữ nguyên hành vi ĐỒNG PHÊ DUYỆT
  // cũ cho MỌI bước chưa từng cấu hình tuỳ chọn này.
  const steps = wf.steps.map(s => ({ ...s, anyApprover: wfConfig?.coApprovalMode?.[s.order] === 'ANY' }));
  return { steps, approvers };
}

// ===== Hỗ Trợ IT — Phê Duyệt Giá: cấu hình duyệt theo phòng ban × LOẠI GIÁ (RETAIL/WHOLESALE) =====
// itPriceDeptWorkflows đổi cấu trúc từ { [dept]: {workflowId,approvers} } (CŨ, phẳng — 1 cấu hình
// chung cho mọi loại giá) sang lồng thêm 1 cấp loại giá: { [dept]: { RETAIL: {...}, WHOLESALE: {...} } }
// (xem defaults.js). CHỈ dùng cho ĐÚNG module itPriceApprovals — resolveWfConfig() của các module khác
// trong MODULE_CONFIGS bên dưới KHÔNG đụng tới hàm này.
//
// Tương thích ngược BẮT BUỘC (2 tầng, xem thêm item.priceType ở createValidation.js): cấu hình phòng
// ban CŨ (phẳng, có workflowId trực tiếp, KHÔNG có nhánh RETAIL/WHOLESALE lồng bên trong) coi TOÀN BỘ
// là cấu hình cho RETAIL — đúng tinh thần "dữ liệu hiện tại chuyển hết vào Bán Lẻ". WHOLESALE của
// phòng ban đó coi như CHƯA cấu hình (trả null — flatWorkflowConfigToSteps() bên dưới tự rơi về mặc
// định {WF_1STEP, approvers rỗng} như mọi module khác chưa cấu hình gì, KHÔNG throw). Không cần script
// migrate dữ liệu DB — xử lý hoàn toàn bằng fallback đọc lúc runtime. PHẢI giữ giống hệt bản mirror
// client resolveItPriceDeptWorkflowConfigClient() ở public/index.html.
function resolveItPriceDeptWorkflowConfig(itPriceDeptWorkflows, dept, priceType) {
  const cfg = (itPriceDeptWorkflows || {})[dept];
  if (!cfg) return null;
  const type = priceType === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
  // Cấu trúc MỚI: có nhánh RETAIL và/hoặc WHOLESALE lồng bên trong (kể cả khi chỉ mới có 1 trong 2).
  if (cfg.RETAIL || cfg.WHOLESALE) return cfg[type] || null;
  // Cấu trúc CŨ (phẳng) — chỉ có ý nghĩa cho RETAIL.
  return type === 'RETAIL' ? cfg : null;
}

// Bán Buôn (WHOLESALE) — KHÔNG còn theo phòng ban, đổi sang theo 1 trong 4 mức Margin/Chiết Khấu cố
// định (đã chốt với người dùng: danh sách PHẲNG, không lồng nhau). Map phẳng đơn giản {tierKey:
// {workflowId, approvers}}, không cần fallback tương thích ngược (cấu hình hoàn toàn mới, không kế
// thừa dữ liệu cũ nào).
function resolveItPriceTierWorkflowConfig(itPriceTierWorkflows, priceTier) {
  return (itPriceTierWorkflows || {})[priceTier] || null;
}

// Đầu Tư (DAU_TU) đã bị xoá hoàn toàn khỏi module Tổng Hợp — xem lib/createValidation.js
// OFFICE_SUBTYPE_TO_PERM_FLAG (đã bỏ DAU_TU ở đó nên không còn tạo mới được nữa).
const OFFICE_SUBTYPE_TO_DBKEY = {
  MUA_BAN: 'officeBuyDeptWorkflows',
  SUA_CHUA: 'officeFixDeptWorkflows'
};
// Kỹ Thuật Xác Nhận — Sửa Chữa VP (11/2026): map loại kỹ thuật -> quyền phẳng tương ứng (cây phân
// quyền, mục 7 "Văn Phòng (Mua/Sửa)") — admin tick cho đúng user, danh sách chọn ở form tạo đề xuất
// (public/js/module-office.js) lọc theo đúng quyền này. Dùng chung ở lib/createValidation.js
// (extraValidate lúc tạo/sửa) để xác thực lại username được chọn thật sự có quyền tương ứng.
const OFFICE_FIX_TECH_TYPE_PERM = { IT: 'officeFixTechIT', MECHANICAL: 'officeFixTechMechanical' };

// ===== Vận Hành > Đơn Hàng — tách "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" (item.orderLocationType,
// STORE/HO) + đổi hẳn từ quy trình duyệt THEO PHÒNG BAN (operationOrderDeptWorkflows, đã bị xoá — xem
// lịch sử ở CHANGELOG/VERSION.md "Tách Đơn Hàng Siêu Thị/HO") sang quy trình duyệt THEO MỨC GIÁ TRỊ đơn
// hàng (tier), 2 quy trình HOÀN TOÀN ĐỘC LẬP nhau — cùng tinh thần resolveItPriceTierWorkflowConfig() ở
// trên (Hỗ Trợ IT > Bán Buôn) nhưng khác 1 điểm quan trọng: mức Margin/Chiết Khấu ở ITPRICE phải người
// đề xuất TỰ CHỌN (không suy ra được từ field nào khác), còn ở đây mức giá trị SUY RA ĐƯỢC trực tiếp từ
// chính số tiền đơn hàng — nên KHÔNG có field priceTier-tương-đương nào client tự chọn/gửi lên, tier
// luôn được SERVER TỰ TÍNH LẠI ngay tại đây mỗi lần cần tra quy trình (không lưu thành field riêng trên
// item — tính trực tiếp từ orderLocationType + amount/paymentTotalAmount ĐANG CÓ trên item, đảm bảo luôn
// khớp đúng dữ liệu hiện tại của hồ sơ, kể cả sau khi "Sửa & Gửi Lại" đổi lại amount).
//
// Biên giới mức — đợt 1 (Siêu Thị đổi lại theo yêu cầu người dùng "3 mức <=10tr/>10-100tr/>100tr", SAU
// khi đã tách STORE/HO + vá lỗ hổng paymentTotalAmount ở computeOperationOrderAmount() bên trên): mốc
// đúng bằng rơi vào mức THẤP HƠN (khớp chữ "≤" người dùng dùng), NGƯỢC với quy ước "<" cũ (mốc đúng bằng
// từng rơi vào mức CAO hơn) — dùng field maxInclusive (thay vì maxExclusive) + so sánh "<=" trong
// computeOperationOrderTier() bên dưới. Lúc đó CHỈ đổi cho STORE, HO tạm giữ nguyên quy ước "<"/
// maxExclusive cũ vì người dùng lúc đó chỉ nói "chỗ đặt hàng siêu thị".
//
// Đợt 2 (người dùng yêu cầu "kiểm tra module đặt hàng HO luôn"): audit lại HO theo ĐÚNG tinh thần vừa
// chốt ở STORE — hoá ra HO đang mắc CHÍNH XÁC cùng 1 lớp lỗi quy ước biên giới (mốc đúng bằng 100 triệu
// bị đẩy LÊN mức cao hơn GTE100M thay vì ở lại mức thấp hơn) — đây KHÔNG phải quyết định giá trị nghiệp
// vụ mới (giá trị mốc 100 triệu KHÔNG đổi, vẫn đúng 2 mức), chỉ là cùng 1 bug quy ước vừa xác nhận sai ở
// STORE, nay sửa HO theo ĐÚNG khuôn: đổi luôn maxExclusive/"<" -> maxInclusive/"<=" cho HO, khớp 100%
// STORE — từ nay CẢ 2 mảng dùng chung 1 quy ước biên giới (không còn khác nhau), computeOperationOrder-
// Tier() gộp lại dùng chung 1 nhánh thay vì xử lý riêng STORE/HO như trước. Tier key (LT10M/
// FROM10M_TO100M/GTE100M/LT100M) KHÔNG đổi (chỉ đổi biên giới rơi vào key nào) nên cấu hình approver cũ
// theo tier key (operationOrderStoreTierWorkflows/operationOrderHOTierWorkflows) vẫn khớp nguyên, KHÔNG
// cần di trú dữ liệu.
//   Siêu Thị (STORE): ≤ 10.000.000đ | > 10.000.000đ và ≤ 100.000.000đ | > 100.000.000đ (3 mức)
//   HO:               ≤ 100.000.000đ | > 100.000.000đ (2 mức)
const OPERATION_ORDER_STORE_TIERS = [
  { key: 'LT10M', label: '≤ 10 triệu', maxInclusive: 10000000 },
  { key: 'FROM10M_TO100M', label: '> 10 triệu - ≤ 100 triệu', maxInclusive: 100000000 },
  { key: 'GTE100M', label: '> 100 triệu', maxInclusive: Infinity }
];
const OPERATION_ORDER_HO_TIERS = [
  { key: 'LT100M', label: '≤ 100 triệu', maxInclusive: 100000000 },
  { key: 'GTE100M', label: '> 100 triệu', maxInclusive: Infinity }
];

// Số tiền dùng làm căn cứ xét mức: lấy MAX(amount, paymentTotalAmount) — amount là tổng Số lượng × Đơn
// giá các hạng mục, server LUÔN tự tính lại (createValidation.js, không tin số client gửi) nên đáng tin
// cậy; paymentTotalAmount (Tổng Giá Trị Thanh Toán, đọc được từ PDF phiếu đặt hàng NCC) là field NGƯỜI
// DÙNG TỰ GÕ trên form — hợp lệ khi nó CAO HƠN amount (VD gồm VAT/phụ phí chưa liệt kê ở hạng mục), NHƯNG
// không được phép THẤP HƠN amount rồi kéo mức duyệt xuống thấp (dùng field tự gõ né bớt lớp duyệt của 1
// đơn hàng có tổng hạng mục thật sự cao) — xem tests/test-operation-order-location-tiers.js phần
// "Tamper: paymentTotalAmount giả mạo THẤP...". Trước đây hàm này ưu tiên paymentTotalAmount tuyệt đối
// bất kể amount cao hơn bao nhiêu — đã sửa.
function computeOperationOrderAmount(item) {
  const amount = Number(item?.amount) || 0;
  const paymentTotal = Number(item?.paymentTotalAmount) || 0;
  return Math.max(amount, paymentTotal);
}
function computeOperationOrderTier(locationType, amount) {
  // Cả STORE lẫn HO nay dùng CHUNG 1 quy ước: maxInclusive + "<=" (mốc đúng bằng rơi vào mức HIỆN TẠI,
  // không đẩy lên mức sau) — xem chú thích "Đợt 2" ở khối OPERATION_ORDER_*_TIERS phía trên.
  // locationType lạ/thiếu mặc định coi như HO (khớp resolveOperationOrderWorkflow() bên dưới).
  const tiers = locationType === 'STORE' ? OPERATION_ORDER_STORE_TIERS : OPERATION_ORDER_HO_TIERS;
  const found = tiers.find(t => amount <= t.maxInclusive);
  return (found || tiers[tiers.length - 1]).key;
}
// item.orderLocationType: 'STORE'|'HO', bắt buộc từ lib/createValidation.js lúc tạo (client gửi đúng
// giá trị theo sub-tab "Đặt Hàng Tại Siêu Thị"/"Đặt Hàng Tại HO" đang mở, KHÔNG có dropdown chọn tay —
// cùng cơ chế priceType RETAIL/WHOLESALE của itPriceApprovals). Hồ sơ CŨ trước đợt tách này không có
// field -> coi như 'HO' (migrateOperationOrdersDefaultLocationType(), seedDefaults.js di trú 1 lần).
//
// ĐỢT "Quy Trình Hỗn Hợp" (10/2026, thay THẾ HẲN cơ chế "Duyệt Đơn Hàng Siêu Thị tự khớp đúng siêu thị"
// trước đó — filterOperationOrderStoreApprovers(), nay đã xoá): người dùng không muốn tiếp tục phụ thuộc
// đúng 1 chức danh hardcode kiểu "Giám Đốc siêu thị" cho Bước 1, và muốn tự cấu hình linh động người/chức
// danh duyệt cho TỪNG bước qua màn admin mới "⚙️ Quy Trình Hỗn Hợp" (appData.operationOrderStoreMixed-
// ApprovalRules, mỗi dòng: {step, mode:'JOBTITLE'|'PERSON', jobTitle|username, stores[]}). Từ đợt này:
// - SỐ BƯỚC (steps) của đơn STORE vẫn lấy nguyên từ màn CŨ (operationOrderStoreTierWorkflows theo tier
//   giá trị đơn hàng) — người dùng xác nhận rõ "giữ màn hình cũ vì điều kiện mức tiền đã đúng rồi".
// - NGƯỜI DUYỆT (approvers) của mỗi bước KHÔNG còn lấy từ operationOrderStoreTierWorkflows[...].approvers
//   nữa (field approvers/approverMode/approversByPosition trong tier config STORE giờ chỉ còn tác dụng
//   hiển thị tham khảo ở màn cũ nếu còn, hoàn toàn không được đọc ở đây) — thay vào đó tra từ
//   resolveOperationOrderStoreMixedApprovers() bên dưới, dựa 100% vào operationOrderStoreMixedApprovalRules.
// - Được liệt kê ở đây (theo tên NGƯỜI hoặc CHỨC DANH) là ĐỦ điều kiện duyệt — KHÔNG cần bật thêm gì ở
//   "Quyền Đặc Biệt" (canBeApprover, khác hẳn cơ chế "Theo vị trí" cũ ở lib/positionApprovers.js vẫn dùng
//   cho các module KHÁC — Văn Phòng Phẩm/Thanh Toán/Xe/Giá IT/Hợp Đồng, xem yêu cầu người dùng nguyên văn
//   "sẽ ko lọc ở mục 17 quyền đặc biết trong admin").
// HO KHÔNG áp dụng cơ chế này (giữ nguyên như cũ — thuần theo mức giá trị, không có khái niệm "siêu thị").
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp "Xem Trước Quy Trình..." nhiều bước "chưa có người
// duyệt" — CÙNG LỚP LỖI đã vá ở itPriceApprovals WHOLESALE, xem chú thích đầy đủ tại
// resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores()): tham số MỚI `storeJobTitleLabels` (mảng
// nhãn chức danh thuộc danh mục "Siêu Thị" — DB.storeJobTitles) — trước đây KHÔNG có cách phân biệt chức
// danh GẮN VỚI 1 siêu thị cụ thể (VD "Giám Đốc Siêu Thị" — dept THẬT là tên 1 siêu thị, nhánh
// `u.dept === storeDept` đúng) với chức danh CẤP CÔNG TY (VD "Phó Tổng Giám Đốc" — dept THẬT là tên 1
// phòng/ban HO, KHÔNG BAO GIỜ bằng storeDept của đơn) khi để "Siêu Thị Phụ Trách" = Mặc định — khiến chức
// danh cấp công ty KHÔNG BAO GIỜ khớp được người duyệt, đơn treo vĩnh viễn. Nay: jobTitle KHÔNG nằm trong
// storeJobTitleLabels -> khớp MỌI người giữ đúng chức danh đó, không đòi hỏi gì về dept/siêu thị. jobTitle
// THUỘC storeJobTitleLabels giữ NGUYÊN 100% hành vi cũ. Mirror ĐÚNG bản client
// resolveOperationOrderStoreMixedApprovalRuleUsernamesClient() (public/js/core.js), sửa 1 bên PHẢI sửa cả
// 2 bên.
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng — "Loan giữ chức danh kiêm nhiệm 'Thẩm định FMCG 2' nhưng không
// lên danh sách duyệt dù cấu hình đúng" ở QT Giá Bán Buôn, CÙNG LỚP LỖI ở Đặt Hàng Siêu Thị): thiết kế CŨ
// (xem test-mixed-approval-jobtitle-dept.js mục 3, nay đã cập nhật) lọc u.jobTitle === rule.jobTitle
// TRƯỚC, "Vị Trí Kiêm Nhiệm" (secondaryPositions) CHỈ được xét SAU đó để mở rộng PHÒNG BAN cho người ĐÃ
// khớp sẵn chức danh CHÍNH — 1 người giữ ĐÚNG chức danh rule yêu cầu nhưng HOÀN TOÀN dưới dạng kiêm nhiệm
// (chức danh chính là thứ khác hẳn, VD "Nhân Viên Mua Hàng" kiêm "Thẩm định FMCG 2") không bao giờ lọt
// qua được, dù đúng chức danh đúng phòng ban. Nay coi chức danh CHÍNH + từng mục Vị Trí Kiêm Nhiệm của 1
// người là các "vị trí" độc lập — khớp rule NẾU BẤT KỲ 1 vị trí nào có ĐÚNG jobTitle VÀ thoả điều kiện
// phòng ban của CHÍNH vị trí đó (cố ý KHÔNG trộn phòng ban giữa các vị trí khác nhau của cùng 1 người —
// tránh 1 kiêm nhiệm KHÁC chức danh vô tình "cho mượn" dept của nó cho vị trí đang xét). Dùng CHUNG cho cả
// operationOrders STORE lẫn itPriceWholesale (2 hàm resolve*RuleUsernames* đều gọi hàm này, chỉ khác cách
// tính `deptInScope`) — mirror ĐÚNG bản client userHasMixedApprovalPositionClient() (public/js/core.js),
// sửa 1 bên PHẢI sửa cả 2 bên.
// LỖI ĐÃ VÁ (xác nhận với người dùng, 11/2026 — cùng chú thích/lý do ở
// lib/positionApprovers.js::matchesPositionPair()): vị trí kiêm nhiệm ĐỒNG BỘ từ Hồ Sơ Nhân Sự
// (source: 'HR_PROFILE') cũng không được tính ở điểm tra cứu "Mixed Approval" (Đặt Hàng Siêu Thị/QT Giá
// Bán Buôn) này — chỉ còn vị trí kiêm nhiệm gán qua "Gán Nhanh" (ADMIN_QUICK_EDIT) hoặc dòng cũ không có
// field `source` mới được tính là 1 "vị trí" để khớp rule.
function userHasMixedApprovalPosition(u, rule, isStoreFlatJobTitle, deptInScope) {
  const positions = [{ jobTitle: u.jobTitle, dept: u.dept }, ...(u.secondaryPositions || []).filter(sp => sp && sp.source !== 'HR_PROFILE')];
  return positions.some(p => {
    if (p.jobTitle !== rule.jobTitle) return false;
    if (rule.jobTitleDept) return p.dept === rule.jobTitleDept;
    if (!isStoreFlatJobTitle) return true; // chức danh cấp công ty — khớp mọi người giữ chức danh, không phụ thuộc siêu thị
    return deptInScope(p.dept);
  });
}
function resolveOperationOrderStoreMixedApprovalRuleUsernames(rule, storeDept, users, storeJobTitleLabels) {
  const hasExplicitStores = !!(rule.stores && rule.stores.length);
  // Dòng KHÔNG khai "Siêu Thị Phụ Trách" (mặc định) áp dụng cho MỌI siêu thị; dòng CÓ khai (ngoại lệ) chỉ
  // áp dụng đúng những siêu thị liệt kê. Cả 2 loại có thể cùng khớp 1 (bước, siêu thị) — không loại trừ
  // nhau, HỢP (UNION) lại ở resolveOperationOrderStoreMixedApprovers() bên dưới (phương án B, đã chốt).
  if (hasExplicitStores && !rule.stores.includes(storeDept)) return [];
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Cao/Trung bình — phát hiện độc lập ở cả cụm Vận Hành lẫn
  // cụm Hệ Thống): trước đây KHÔNG lọc tài khoản đã bị khoá/nghỉ việc (u.active === false) ở CẢ 2 nhánh —
  // khác hẳn resolvePositionApprovers() (lib/positionApprovers.js, đã lọc `u.active !== false` từ đầu).
  // Hậu quả: 1 approver nghỉ việc vẫn nằm trong danh sách approvers[] của bước -> isStepApprovalComplete()
  // (đồng phê duyệt: TẤT CẢ phải duyệt) không bao giờ đủ điều kiện, bước treo VĨNH VIỄN (chỉ admin bypass
  // được). Lọc ngay tại đây (điểm tra cứu DUY NHẤT của cả 2 mode) — mirror đúng bản client
  // resolveOperationOrderStoreMixedApprovalRuleUsernamesClient() ở public/js/core.js, sửa 1 bên PHẢI sửa
  // cả 2 bên; màn cấu hình cũng cảnh báo rõ dòng không còn tác dụng (module-workflow.js).
  const isActiveUsername = (username) => (users || []).some(u => u && u.username === username && u.active !== false);
  if (rule.mode === 'PERSON') return (rule.username && isActiveUsername(rule.username)) ? [rule.username] : [];
  // mode 'JOBTITLE': dòng MẶC ĐỊNH (không khai siêu thị) tự khớp theo dept CHÍNH/"Vị Trí Kiêm Nhiệm" của
  // từng người giữ đúng chức danh với ĐÚNG siêu thị trên đơn — giữ nguyên đúng tiện lợi "GĐST tự khớp
  // đúng siêu thị mình", không cần liệt kê tay hàng chục siêu thị, đồng thời AN TOÀN (GĐST siêu thị A
  // không vô tình duyệt được đơn của siêu thị B). Dòng NGOẠI LỆ (có khai siêu thị, VD "Quản Lý Vùng" phụ
  // trách nhiều siêu thị không thuộc đúng 1 dept cố định nào) thì KHÔNG so dept — bản thân danh sách
  // "Siêu Thị Phụ Trách" của dòng đã là căn cứ duy nhất, không thể tự động khớp dept được.
  //
  // THÊM `jobTitleDept` (10/2026, theo yêu cầu người dùng, LỖI THẬT đã phát hiện: "Trưởng phòng HO thì có
  // nhiều Tp lắm" — chức danh HO trước đây chỉ khớp được kiểu "tất cả hoặc không ai", vì storeDept của
  // đơn KHÔNG BAO GIỜ trùng tên phòng ban HO của nhân viên (2 nhánh ở trên đều vô dụng với chức danh HO:
  // nhánh mặc định luôn rỗng, nhánh ngoại lệ thì khớp MỌI người giữ chức danh đó bất kể phòng ban). Khi
  // dòng gán cố định 1 cặp (chức danh, phòng ban) cụ thể từ danh mục "Vị Trí Tham Gia Quy Trình" (xem
  // mixedApprovalJobTitlePairs() ở module-workflow.js), khớp ĐÚNG người giữ chức danh đó ở ĐÚNG phòng ban
  // đã gán — HOÀN TOÀN ĐỘC LẬP với storeDept của đơn (phòng ban HO không liên quan gì tới siêu thị lập
  // đơn). Dòng cũ không có `jobTitleDept` (undefined) giữ NGUYÊN 2 nhánh hành vi gốc ở trên, không đổi gì.
  const isStoreFlatJobTitle = (storeJobTitleLabels || []).includes(rule.jobTitle);
  return (users || [])
    .filter(u => u && u.active !== false)
    .filter(u => userHasMixedApprovalPosition(u, rule, isStoreFlatJobTitle, (dept) => hasExplicitStores || dept === storeDept))
    .map(u => u.username);
}
// THÊM chiều "Mức" (10/2026, theo yêu cầu người dùng — Đặt Hàng Siêu Thị cần cấu hình người duyệt RIÊNG
// theo mức giá trị đơn hàng, cùng khuôn QT Giá Bán Buôn đã có — xem resolveItPriceWholesaleStoreMixedApprovers()
// ngay dưới): `tier` (param cuối) BẮT BUỘC khớp ĐÚNG `item`'s tier, NHƯNG dòng CŨ chưa gán `tier` (lưu từ
// trước đợt này) vẫn phải tiếp tục áp dụng cho CẢ 3 mức như hành vi gốc — không có migrate dữ liệu, chỉ
// coi `!r.tier` là "mọi mức" (wildcard), KHÔNG BAO GIỜ đổi hành vi của dòng đã cấu hình từ trước. Dòng MỚI
// thêm qua màn admin (module-workflow.js) luôn được gán `tier` tường minh theo đúng Mức đang xem.
function resolveOperationOrderStoreMixedApprovers(rules, storeDept, users, stepOrders, tier, storeJobTitleLabels) {
  const approvers = {};
  (stepOrders || []).forEach(stepOrder => {
    const usernames = new Set();
    (rules || []).filter(r => (!r.tier || r.tier === tier) && Number(r.step) === Number(stepOrder)).forEach(r => {
      resolveOperationOrderStoreMixedApprovalRuleUsernames(r, storeDept, users, storeJobTitleLabels).forEach(u => usernames.add(u));
    });
    approvers[stepOrder] = [...usernames];
  });
  return approvers;
}
// Hỗ Trợ IT > Phê Duyệt Giá — Bán Buôn, "🏪 QT Giá Bán Buôn (Siêu Thị)" (theo yêu cầu người dùng,
// 10/2026) — CÙNG KHUÔN resolveOperationOrderStoreMixedApprovers() ở trên, chỉ khác nguồn dữ liệu
// rules[] — xem chú thích đầy đủ ở defaults.js::itPriceWholesaleStoreMixedApprovalRules cho LÝ DO cần
// tách riêng khỏi itPriceTierWorkflows[...].approvers/approversByPosition cũ (khớp TOÀN CÔNG TY theo
// chức danh, không phân biệt đúng siêu thị của đề xuất). KHÁC operationOrders 1 điểm QUAN TRỌNG (11/2026,
// LỖI ĐÃ VÁ — xem resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores() ngay dưới): người tạo đề
// xuất có thể ở HO và 1 đề xuất có thể áp dụng NHIỀU siêu thị cùng lúc, nên KHÔNG tái dùng thẳng
// resolveOperationOrderStoreMixedApprovalRuleUsernames() (chỉ nhận đúng 1 storeDept = dept người tạo).
// CÙNG CHIỀU "Mức" với resolveOperationOrderStoreMixedApprovers() ở trên (đợt sau cũng đã thêm `tier`
// cho operationOrders STORE) — itPriceApprovals WHOLESALE có 4 MỨC cố định (MARGIN_LT5/MARGIN_GTE5/
// DISCOUNT_LTE5/DISCOUNT_GT5, itPriceTierWorkflows) thay vì 3 mức LT10M/FROM10M_TO100M/GTE100M của
// operationOrders, MỖI MỨC có quy trình/số bước/người duyệt RIÊNG. Nếu chỉ khớp theo số bước thì 1 rule
// "bước 1" sẽ áp dụng NHẦM cho CẢ 4 mức dù chúng có người duyệt bước 1 khác nhau hoàn toàn -> PHẢI khớp
// CẢ tier LẪN step (tham số priceTier, bắt buộc khớp đúng rule.tier === priceTier, trừ dòng wildcard
// `!r.tier`) — xem field `tier` trên mỗi rule ở defaults.js.
//
// "Ngành Hàng" (10/2026, theo yêu cầu người dùng, xem chú thích đầy đủ ở defaults.js::
// itPriceWholesaleStoreMixedApprovalRules) — CHIỀU LỌC ĐỘC LẬP THỨ 3 (cùng cấp với tier/step, KHÁC HẲN
// `stores`): rule.nganhHang RỖNG = áp dụng mọi ngành hàng; CÓ giá trị = chỉ áp dụng khi đề xuất có chọn
// GIAO với ít nhất 1 mã trong đó. KHÔNG sửa resolveOperationOrderStoreMixedApprovalRuleUsernames() dùng
// chung với operationOrders (người dùng chốt rõ "bước khoá theo siêu thị và phòng ban vẫn để nguyên") —
// bọc thêm 1 lớp kiểm tra nganhHang TRƯỚC khi gọi hàm chung đó, độc lập hoàn toàn với logic stores/dept.
function ruleMatchesItPriceWholesaleNganhHang(rule, itemNganhHang) {
  const declared = Array.isArray(rule.nganhHang) ? rule.nganhHang : [];
  if (!declared.length) return true; // "Mặc định" — áp dụng mọi ngành hàng
  const selected = Array.isArray(itemNganhHang) ? itemNganhHang : [];
  return declared.some(code => selected.includes(code));
}
// LỖI ĐÃ VÁ (11/2026, theo báo cáo người dùng — xem chú thích đầy đủ tại nơi gọi,
// MODULE_CONFIGS.itPriceApprovals.resolveWfConfig): resolveOperationOrderStoreMixedApprovalRuleUsernames()
// ở trên nhận ĐÚNG 1 `storeDept` vì operationOrders/STORE chỉ có 1 siêu thị duy nhất = CHÍNH dept của
// người tạo đơn (forceOwnDept, requester LUÔN là nhân viên của siêu thị đó). itPriceApprovals WHOLESALE
// KHÁC HẲN 2 điểm: (1) người tạo đề xuất có thể ở HO (dept khi đó KHÔNG phải tên 1 siêu thị nào), (2) 1 đề
// xuất có thể áp dụng cho NHIỀU siêu thị cùng lúc (storeScope.stores[]) — nên KHÔNG thể tái dùng thẳng hàm
// trên (chỉ nhận 1 storeDept). Hàm này nhân bản lại ĐÚNG logic so khớp (PERSON/JOBTITLE/jobTitleDept, lọc
// active) nhưng nhận 1 MẢNG siêu thị, trả về HỢP (UNION) người duyệt khớp BẤT KỲ siêu thị nào trong danh
// sách đã chọn trên đề xuất — mirror ĐÚNG bản client
// resolveItPriceWholesaleMixedApprovalRuleUsernamesForStoresClient() (public/js/core.js), sửa 1 bên PHẢI
// sửa cả 2 bên. KHÔNG sửa resolveOperationOrderStoreMixedApprovalRuleUsernames() dùng chung với
// operationOrders (vẫn đúng 1 siêu thị = dept, không đổi gì — người dùng chốt rõ ở đợt "Ngành Hàng":
// "bước khoá theo siêu thị và phòng ban vẫn để nguyên").
// LỖI ĐÃ VÁ (11/2026, báo cáo người dùng "cấu hình Phó Tổng Giám Đốc ở Bước 2 mà Xem Trước báo chưa có
// người duyệt"): tham số MỚI `storeJobTitleLabels` (mảng nhãn chức danh thuộc danh mục "Siêu Thị" —
// DB.storeJobTitles, VD "Giám Đốc Siêu Thị") — trước đây KHÔNG có cách phân biệt 2 loại "chức danh phẳng
// không ghép phòng ban" (rule.jobTitleDept rỗng) hoàn toàn khác bản chất nhau:
//   - Chức danh THUỘC 1 siêu thị (VD "Giám Đốc Siêu Thị" — dept THẬT của mỗi người giữ chức danh này
//     CHÍNH LÀ tên 1 siêu thị) -> nhánh so khớp storeList.includes(u.dept) là ĐÚNG, dùng để chọn đúng
//     GĐST của ĐÚNG (các) siêu thị trên đề xuất.
//   - Chức danh CẤP CÔNG TY (VD "Phó Tổng Giám Đốc" — dept THẬT là tên 1 phòng/ban HO như "Ban Giám
//     Đốc", KHÔNG BAO GIỜ là tên 1 siêu thị, vì vị trí này không thuộc riêng 1 siêu thị nào) -> áp cùng
//     điều kiện storeList.includes(u.dept) khiến "Siêu Thị Phụ Trách = Mặc định" (ý định: áp dụng mọi
//     siêu thị, không giới hạn) lại khiến dòng KHÔNG BAO GIỜ khớp được — PTGĐ/TGĐ không bao giờ là
//     approver dù cấu hình đúng, hồ sơ treo vĩnh viễn ở bước đó.
// Nay phân biệt rõ: jobTitle KHÔNG nằm trong storeJobTitleLabels (chức danh cấp công ty, không ghép
// phòng ban) -> khớp MỌI người đang giữ đúng chức danh đó trên toàn công ty, KHÔNG đòi hỏi gì về
// dept/siêu thị (gate storeList chỉ còn áp dụng cho rule.stores — xem đoạn `hasExplicitStores` phía
// trên, vẫn giữ nguyên). jobTitle THUỘC storeJobTitleLabels (chức danh Siêu Thị) -> giữ NGUYÊN 100% hành
// vi cũ (storeList.includes(u.dept)), KHÔNG đụng gì tới cơ chế GĐST đã vá ở v28.23. Mirror ĐÚNG bản
// client resolveItPriceWholesaleMixedApprovalRuleUsernamesForStoresClient() (public/js/core.js), sửa 1
// bên PHẢI sửa cả 2 bên.
function resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores(rule, stores, users, storeJobTitleLabels) {
  const storeList = Array.isArray(stores) ? stores : (stores ? [stores] : []);
  const hasExplicitStores = !!(rule.stores && rule.stores.length);
  // Dòng KHÔNG khai "Siêu Thị Phụ Trách" (mặc định) áp dụng cho MỌI siêu thị; dòng CÓ khai (ngoại lệ) chỉ
  // áp dụng khi GIAO ít nhất 1 siêu thị của rule với danh sách siêu thị đã chọn trên đề xuất.
  if (hasExplicitStores && !rule.stores.some(s => storeList.includes(s))) return [];
  const isActiveUsername = (username) => (users || []).some(u => u && u.username === username && u.active !== false);
  if (rule.mode === 'PERSON') return (rule.username && isActiveUsername(rule.username)) ? [rule.username] : [];
  const isStoreFlatJobTitle = (storeJobTitleLabels || []).includes(rule.jobTitle);
  // LỖI ĐÃ VÁ (11/2026) — xem chú thích đầy đủ ở userHasMixedApprovalPosition() phía trên: chức danh
  // KIÊM NHIỆM (secondaryPositions) giờ cũng được công nhận để khớp rule, không chỉ chức danh CHÍNH.
  return (users || [])
    .filter(u => u && u.active !== false)
    .filter(u => userHasMixedApprovalPosition(u, rule, isStoreFlatJobTitle, (dept) => hasExplicitStores || storeList.includes(dept)))
    .map(u => u.username);
}
function resolveItPriceWholesaleMixedApprovalRuleUsernames(rule, stores, itemNganhHang, users, storeJobTitleLabels) {
  if (!ruleMatchesItPriceWholesaleNganhHang(rule, itemNganhHang)) return [];
  return resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores(rule, stores, users, storeJobTitleLabels);
}
function resolveItPriceWholesaleStoreMixedApprovers(rules, priceTier, stores, itemNganhHang, users, stepOrders, storeJobTitleLabels) {
  const approvers = {};
  (stepOrders || []).forEach(stepOrder => {
    const usernames = new Set();
    (rules || []).filter(r => r.tier === priceTier && Number(r.step) === Number(stepOrder)).forEach(r => {
      resolveItPriceWholesaleMixedApprovalRuleUsernames(r, stores, itemNganhHang, users, storeJobTitleLabels).forEach(u => usernames.add(u));
    });
    approvers[stepOrder] = [...usernames];
  });
  return approvers;
}
function resolveOperationOrderWorkflow(item, appData) {
  const locationType = item.orderLocationType === 'STORE' ? 'STORE' : 'HO';
  const tierMap = locationType === 'STORE' ? appData.operationOrderStoreTierWorkflows : appData.operationOrderHOTierWorkflows;
  const tier = computeOperationOrderTier(locationType, computeOperationOrderAmount(item));
  const resolved = flatWorkflowConfigToSteps(tierMap?.[tier] || null, appData);
  if (locationType === 'STORE') {
    const stepOrders = resolved.steps.map(s => s.order);
    // storeJobTitleLabels (11/2026) — xem LỖI ĐÃ VÁ tại resolveOperationOrderStoreMixedApprovalRuleUsernames().
    const storeJobTitleLabels = (appData.storeJobTitles || []).map(j => j.label);
    const approvers = resolveOperationOrderStoreMixedApprovers(appData.operationOrderStoreMixedApprovalRules, item.dept, appData.users, stepOrders, tier, storeJobTitleLabels);
    return appendExtraApprovalLayers({ steps: resolved.steps, approvers }, item);
  }
  return appendExtraApprovalLayers(resolved, item);
}

// ===== Hợp đồng — 2 quy trình TÁCH RIÊNG trên CÙNG 1 bản ghi contracts (khớp index.html) =====
// 1) "Phê Duyệt" (contracts): approvalStatus/currentStep/history — quy trình theo phòng ban + tối đa 4
//    lớp bổ sung tuỳ chọn (GD_PGD/PTGD/TRO_LY_THU_KY/TGD), snapshot effectiveSteps/effectiveApprovers
//    lúc tạo (khớp cơ chế Văn Bản Trình, xem buildEffectiveContractApprovalWorkflowServer ở
//    lib/createValidation.js), NHƯNG bỏ Đồng trình/Xin ý kiến/Phê duyệt đồng cấp và dùng nhóm phê duyệt
//    RIÊNG (contractApprovalGroups) — không dùng chung dữ liệu với Văn Bản Trình.
// 2) "Quản Lý HĐ" (Tài liệu ký, module key ảo "contractsSignedFile" — cùng dbKey 'contracts' nhưng field
//    riêng signedFileStatus/signedFileCurrentStep/signedFileHistory): quy trình ĐƠN GIẢN theo phòng ban
//    (giống Xe/Mua Bán/VPP — không snapshot, tra cấu hình admin MỚI NHẤT mỗi lần duyệt), độc lập hoàn
//    toàn với quy trình Phê Duyệt ở trên.
// getContractApprovalDeptWorkflowConfig() — mirror getSubmissionDeptWorkflowConfig() phía trên: dò
// contractTypeApprovalDeptWorkflows[contractType][dept] (11/2026, "làm giống Văn Bản Trình") trước, fallback
// contractApprovalDeptWorkflows[dept] cũ. contractTypes là chuỗi phẳng (không có key ổn định) nên dùng
// THẲNG contractType làm khoá tra, không cần dịch như submissionTypes. LƯU Ý BẢO TRÌ — phải khớp logic
// với buildEffectiveContractApprovalWorkflowServer() (lib/createValidation.js, 2 hàm snapshot/preview
// phải cho CÙNG kết quả với cùng input).
function getContractApprovalDeptWorkflowConfig(contractType, dept, appData) {
  const typeMap = appData.contractTypeApprovalDeptWorkflows || {};
  const fromType = contractType ? typeMap[contractType]?.[dept] : null;
  if (fromType) return fromType;
  return appData.contractApprovalDeptWorkflows?.[dept] || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
}

function resolveContractApprovalWorkflow(item, appData) {
  if (item.effectiveSteps && item.effectiveApprovers) {
    return { steps: item.effectiveSteps, approvers: item.effectiveApprovers };
  }
  const baseConfig = getContractApprovalDeptWorkflowConfig(item.type, item.dept, appData);
  return flatWorkflowConfigToSteps(baseConfig, appData);
}

function resolveContractManageWorkflow(item, appData) {
  return flatWorkflowConfigToSteps(appData.contractManageDeptWorkflows?.[item.dept], appData);
}

// ===== "Nhóm Phê Duyệt Cuối" (10/2026) — append các bước phê duyệt cuối TUỲ CHỌN vào SAU CÙNG quy
// trình gốc của 7 module (docs/carRegs/officeReqs/vppRegistrations/paymentRequests/itPriceApprovals/
// operationOrders) — xem defaults.js extraApprovalGroups/extraApprovalLevels + chú thích đầy đủ tại
// prepareExtraApprovalSelectionForCreate() ở lib/createValidation.js (hàm đó xác thực + đông cứng lựa
// chọn NGAY LÚC TẠO thành item.extraApprovalLayers — hàm này chỉ đọc lại field đã đông cứng đó, KHÔNG
// đọc appData.extraApprovalGroups/Levels nữa, vì AI phải duyệt (approvers) đã chốt từ lúc tạo, chỉ VỊ TRÍ
// bước (order) là tính lại mỗi lần cho khớp số bước GỐC hiện tại — số bước gốc của 7 module này vốn
// KHÔNG snapshot, có thể đổi nếu admin sửa quy trình phòng ban/mức sau khi hồ sơ đã tạo).
// resolved: {steps, approvers} đã resolve XONG quy trình gốc (dept/tier workflow) của 1 hồ sơ cụ thể.
// item: bản ghi hồ sơ (đọc item.extraApprovalLayers — mảng rỗng/không có = tính năng không áp dụng cho
// hồ sơ này, GIỮ NGUYÊN resolved, không đổi gì — hồ sơ tạo trước khi admin bật tính năng, hoặc quy trình
// chưa từng được cấu hình đủ groups+levels lúc tạo hồ sơ này).
// LƯU Ý BẢO TRÌ: mirror ĐÚNG bản client appendExtraApprovalLayersClient() ở public/js/core.js (dùng cho
// nút "🔍 Xem Quy Trình" preview) — sửa 1 bên PHẢI sửa cả 2 bên.
// Kỹ Thuật Xác Nhận (Sửa Chữa VP, 11/2026): chèn CỐ ĐỊNH 1 bước NGAY SAU bước 1 (bước đầu tiên của quy
// trình gốc theo phòng ban, thường là Trưởng Phòng) — CHỈ áp dụng khi subType === 'SUA_CHUA' VÀ hồ sơ
// đã có techAssignedTo (người đề xuất bắt buộc chọn lúc tạo, xem lib/createValidation.js). Hồ sơ
// SUA_CHUA cũ tạo TRƯỚC đợt tính năng này không có techAssignedTo -> trả nguyên `resolved`, không chèn
// gì (không cần migrate dữ liệu). Approvers của bước mới luôn ĐÚNG 1 người (techAssignedTo) —
// canApproveStep()/isApproverForApproversMap() (lib/recordViewScope.js) dùng CHUNG cơ chế generic với
// mọi bước khác, không cần sửa gì thêm ở đó (người này cũng tự động XEM được hồ sơ nhờ cơ chế đó).
// PHẢI chạy TRƯỚC appendExtraApprovalLayers() (nối thêm ở CUỐI) để thứ tự luôn là: [bước gốc 1, Kỹ
// Thuật Xác Nhận, các bước gốc còn lại, Nhóm Phê Duyệt Cuối]. LƯU Ý BẢO TRÌ: mirror ĐÚNG bản client
// insertOfficeFixTechStepClient() ở public/js/core.js (dùng cho badge tiến độ + modal xử lý) — sửa 1
// bên PHẢI sửa cả 2 bên.
function insertOfficeFixTechStep(resolved, item) {
  if (item?.subType !== 'SUA_CHUA' || !item?.techAssignedTo) return resolved;
  const oldSteps = resolved.steps || [];
  if (!oldSteps.length) return resolved;
  const oldApprovers = resolved.approvers || {};
  const steps = [{ ...oldSteps[0], order: 1 }];
  const approvers = { 1: oldApprovers[oldSteps[0].order] || [] };
  steps.push({ order: 2, name: '🔧 Xác Nhận Kỹ Thuật', isTechStep: true });
  approvers[2] = [item.techAssignedTo];
  for (let i = 1; i < oldSteps.length; i++) {
    const newOrder = i + 2;
    steps.push({ ...oldSteps[i], order: newOrder });
    approvers[newOrder] = oldApprovers[oldSteps[i].order] || [];
  }
  return { ...resolved, steps, approvers };
}

function appendExtraApprovalLayers(resolved, item) {
  const layers = item?.extraApprovalLayers;
  if (!Array.isArray(layers) || !layers.length) return resolved;
  const steps = (resolved.steps || []).map(s => ({ ...s }));
  const approvers = { ...(resolved.approvers || {}) };
  layers.forEach(layer => {
    const stepOrder = steps.length + 1;
    steps.push({ order: stepOrder, name: layer.label, layerKey: layer.layerKey, actionLabel: layer.actionLabel || null });
    approvers[stepOrder] = layer.approvers || [];
  });
  return { steps, approvers };
}

// Cấu hình từng module — CHỈ những gì khác nhau: khoá collection AppData và cách tra ra {steps,
// approvers} của 1 hồ sơ cụ thể. Phần logic chuyển bước/duyệt/từ chối dùng chung applyWorkflowAction().
// statusField/currentStepField/historyField mặc định 'status'/'currentStep'/'history' — chỉ hợp đồng
// cần khai riêng (approvalStatus cho luồng gốc, "contractsSignedFile" ảo cho luồng Tài liệu ký, vì cả 2
// đều nằm trên CÙNG 1 bản ghi contracts nên không thể dùng chung tên field currentStep/history).
const MODULE_CONFIGS = {
  // "Bổ Sung" (REQUEST_CHANGES) — mở rộng cho ĐỦ các module dùng chung engine này (đợt yêu cầu nghiệp
  // vụ "mọi module có quy trình phê duyệt đều cần nút bổ sung", xem lib/recordActions.js
  // editDocDraft()/editCarRegDraft()/editOfficeReqDraft()/editSubmissionDraft() — cùng khuôn
  // updateVppRegistrationDraft()/updateBudgetEntryDraft() đã có sẵn ở trên): người duyệt bước hiện tại
  // trả hồ sơ về NHÁP (status/currentStep reset, xem applyWorkflowAction() REQUEST_CHANGES ở dưới),
  // người tạo SỬA LẠI TOÀN BỘ nội dung (kể cả tệp đính kèm, nếu có) rồi "Gửi Lại" từ bước 1 — không
  // phải REQUEST_INFO (giữ nguyên PENDING, chỉ đính kèm 1 ghi chú, xem itPriceApprovals bên dưới — MODULE
  // NÀY GIỮ NGUYÊN, không đổi gì).
  docs: {
    dbKey: 'docs',
    resolveWfConfig: (item, appData) => appendExtraApprovalLayers(flatWorkflowConfigToSteps(appData.deptWorkflows?.[item.dept], appData), item),
    supportsRequestChanges: true,
    // docAllowSelfApprove (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "công ty không nhiều người,
    // trưởng phòng tạo và duyệt luôn", xem chú thích đầy đủ ở assertNotSelfDecidingWorkflowItem() phía
    // dưới + itPriceApprovals/operationOrders — 2 module đã có cơ chế này từ trước, đây là đợt mở rộng
    // sang 7 module còn lại DÙNG CHUNG engine này): gỡ CHẶN "người tạo/trình không được tự duyệt/tự từ
    // chối/tự yêu cầu bổ sung hồ sơ của chính mình" cho ĐÚNG người được admin tick quyền này. KHÔNG tự
    // cấp quyền duyệt: canApproveStep() vẫn phải qua trước đó (người này phải thật sự nằm trong danh
    // sách approver bước hiện tại theo đúng cấu hình quy trình phòng ban).
    allowSelfDeciding: (item, user) => !!user?.perms?.docAllowSelfApprove
  },
  submissions: {
    dbKey: 'submissions',
    resolveWfConfig: (item, appData) => resolveSubmissionWorkflow(item, appData),
    // Trước đây có thêm supportsRequestInfo (kênh ghi 1 ghi chú, KHÔNG đổi status/currentStep) song
    // song với supportsRequestChanges — đã gỡ theo yêu cầu người dùng: Văn Bản Trình chỉ còn giữ ĐÚNG 1
    // nút "Yêu Cầu Bổ Sung" (REQUEST_CHANGES, đưa về NHÁP để người trình sửa lại toàn bộ nội dung + tệp
    // rồi gửi lại từ bước 1, xem editSubmissionDraft() ở lib/recordActions.js). itPriceApprovals bên
    // dưới vẫn giữ nguyên supportsRequestInfo, không đụng tới.
    supportsRequestChanges: true,
    // submissionAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docs.allowSelfDeciding ngay trên.
    allowSelfDeciding: (item, user) => !!user?.perms?.submissionAllowSelfApprove
  },
  carRegs: {
    dbKey: 'carRegs',
    resolveWfConfig: (item, appData) => appendExtraApprovalLayers(flatWorkflowConfigToSteps(appData.carDeptWorkflows?.[item.dept], appData), item),
    // assignedDriver KHÔNG còn nằm trong danh sách này — lái xe giờ bắt buộc là 1 tài khoản hệ thống có
    // thật (xem xử lý riêng ở applyWorkflowAction() bên dưới), server tự tra display name từ user thay
    // vì tin bất kỳ text nào client gửi kèm.
    extraFields: ['assignedVehicleType', 'assignedPlate', 'assignedTaxiCompany'],
    supportsRequestChanges: true,
    // carAllowSelfApprove (11/2026, ĐÚNG module người dùng phản ánh qua ảnh chụp lỗi "Bạn không thể tự
    // xử lý... hồ sơ do chính mình tạo hoặc trình" — trưởng phòng tự đăng ký xe VÀ tự duyệt luôn cho
    // phòng mình) — xem chú thích đầy đủ ở docs.allowSelfDeciding ngay trên.
    allowSelfDeciding: (item, user) => !!user?.perms?.carAllowSelfApprove
  },
  officeReqs: {
    dbKey: 'officeReqs',
    resolveWfConfig: (item, appData) => {
      const mapKey = OFFICE_SUBTYPE_TO_DBKEY[item.subType] || 'officeBuyDeptWorkflows';
      const base = flatWorkflowConfigToSteps(appData[mapKey]?.[item.dept], appData);
      return appendExtraApprovalLayers(insertOfficeFixTechStep(base, item), item);
    },
    supportsRequestChanges: true,
    // officeAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docs.allowSelfDeciding ngay trên. Dùng
    // CHUNG cho cả 2 phân hệ Mua Bán/Sửa Chữa (không tách theo subType — khác itPriceApprovals/
    // operationOrders vốn tách vì 2 bộ phận khác nhau phụ trách, Văn Phòng không có đặc thù đó).
    allowSelfDeciding: (item, user) => !!user?.perms?.officeAllowSelfApprove
  },
  vppRegistrations: {
    dbKey: 'vppRegistrations',
    resolveWfConfig: (item, appData) => appendExtraApprovalLayers(flatWorkflowConfigToSteps(appData.vppDeptWorkflows?.[item.dept], appData), item),
    supportsRequestChanges: true,
    // vppAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docs.allowSelfDeciding ngay trên.
    allowSelfDeciding: (item, user) => !!user?.perms?.vppAllowSelfApprove
  },
  contracts: {
    dbKey: 'contracts',
    statusField: 'approvalStatus',
    resolveWfConfig: (item, appData) => resolveContractApprovalWorkflow(item, appData),
    // editContract() (lib/recordActions.js) ĐÃ sẵn sàng cho nhánh này từ trước (tự đưa DRAFT/REJECTED/
    // NEEDS_SUPPLEMENT về PENDING/bước 1 khi người tạo sửa xong) — chỉ còn thiếu đúng 1 hành động
    // REQUEST_CHANGES để người duyệt chủ động trả hồ sơ về trạng thái này (khác hẳn Từ chối hẳn/REJECTED).
    supportsRequestChanges: true,
    // Mục 2 kế hoạch 10/2026: "Bị từ chối" và "Bổ sung" trước đây biến mất khỏi Tab Phê Duyệt/Dashboard
    // vì "Bổ sung" dùng CHUNG trạng thái DRAFT với 1 bản nháp mới chưa từng gửi — không phân biệt được.
    // requestChangesStatus (mặc định 'DRAFT' cho MỌI module khác, xem applyWorkflowAction() bên dưới)
    // CHỈ contracts đổi thành trạng thái riêng NEEDS_SUPPLEMENT để client lọc/hiển thị đúng.
    requestChangesStatus: 'NEEDS_SUPPLEMENT',
    // contractAllowSelfApprove (11/2026) — xem chú thích đầy đủ ở docs.allowSelfDeciding ngay trên. Dùng
    // CHUNG cho CẢ 2 moduleKey "contracts" (duyệt hồ sơ hợp đồng gốc) lẫn "contractsSignedFile" (duyệt
    // Tài liệu ký, xem entry ngay dưới) — cùng 1 quyền, không tách riêng (khác itPriceApprovals/
    // operationOrders vốn tách vì 2 bộ phận NGHIỆP VỤ khác nhau phụ trách Bán Buôn/Bán Lẻ hay Siêu Thị/
    // HO; ở đây hợp đồng gốc và tài liệu ký thường cùng 1 nhóm nghiệp vụ xử lý).
    allowSelfDeciding: (item, user) => !!user?.perms?.contractAllowSelfApprove
  },
  contractsSignedFile: {
    dbKey: 'contracts',
    statusField: 'signedFileStatus',
    currentStepField: 'signedFileCurrentStep',
    historyField: 'signedFileHistory',
    resolveWfConfig: (item, appData) => resolveContractManageWorkflow(item, appData),
    // uploadContractSignedFile() (lib/recordActions.js) ĐÃ tự đưa signedFileStatus về PENDING/bước 1 mỗi
    // lần tải lại tệp — chỉ còn thiếu hành động REQUEST_CHANGES để người duyệt chủ động trả về NHÁP
    // (khác Từ chối hẳn) trước khi người phụ trách tải lại Tài liệu ký.
    supportsRequestChanges: true,
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): assertNotSelfDecidingWorkflowItem()
    // mặc định chặn theo creatorField của dbKey ('contracts' -> 'creator') — tức người TẠO HỢP ĐỒNG GỐC.
    // Nhưng "Tài liệu ký" là 1 quy trình RIÊNG (custodianDept có thể KHÁC hẳn phòng ban tạo hợp đồng,
    // xem createValidation.js) — người thực sự "trình" 1 lượt duyệt của quy trình NÀY là người vừa TẢI
    // TÀI LIỆU KÝ LÊN (contract.signedUploadedBy, ghi ở uploadContractSignedFile()), không phải người tạo
    // hợp đồng gốc. Trước đây chỉ chặn đúng creator -> người tải tài liệu ký lên (thường 1 nhân sự phòng
    // custodianDept khác) vẫn tự duyệt được tài liệu do chính mình vừa tải, nếu họ cũng nằm trong danh
    // sách approver phòng ban đó. extraSelfDecidingField bổ sung field THỨ 2 cần chặn (CÙNG VỚI creator,
    // không thay thế) — xem assertNotSelfDecidingWorkflowItem() bên dưới.
    extraSelfDecidingField: 'signedUploadedBy',
    // allowSelfDeciding đọc theo ĐÚNG moduleKey đang xử lý ('contractsSignedFile' ở luồng này, không
    // phải 'contracts') — phải khai lại ở đây, KHÔNG tự kế thừa từ entry 'contracts' phía trên. Dùng
    // chung quyền contractAllowSelfApprove (xem chú thích đầy đủ ở entry 'contracts').
    allowSelfDeciding: (item, user) => !!user?.perms?.contractAllowSelfApprove
  },
  // "Phê Duyệt Giá" (Hỗ Trợ IT) — duyệt giá bán mặt hàng siêu thị theo phòng ban, cùng khuôn docs/
  // carRegs/officeReqs ở trên (không snapshot, tra cấu hình admin MỚI NHẤT mỗi lần duyệt). Bước "IT áp
  // giá + xác nhận hoàn thành" sau khi APPROVED KHÔNG đi qua engine này — xem applyPriceApproval() ở
  // lib/recordActions.js, route riêng POST /api/records/itPriceApprovals/:id/apply.
  itPriceApprovals: {
    dbKey: 'itPriceApprovals',
    // item.priceType: fallback 'RETAIL' cho hồ sơ CŨ chưa có field này (mục 1 kế hoạch) — khớp
    // resolveItPriceDeptWorkflowConfig() ở trên đọc đúng nhánh RETAIL/WHOLESALE (hoặc cấu hình phẳng cũ).
    // WHOLESALE (mục B kế hoạch mới): bỏ hẳn quy trình theo phòng ban, tra theo item.priceTier (1 trong
    // 4 mức Margin/Chiết Khấu cố định) qua resolveItPriceTierWorkflowConfig() — RETAIL GIỮ NGUYÊN hành
    // vi cũ 100% (nhánh này giờ chỉ còn chạy khi priceType chắc chắn là RETAIL).
    resolveWfConfig: (item, appData) => {
      if ((item.priceType || 'RETAIL') === 'WHOLESALE') {
        // LỖI ĐÃ VÁ (theo yêu cầu người dùng, 10/2026): NGƯỜI DUYỆT trước đây vẫn đọc thẳng
        // approvers/approversByPosition của itPriceTierWorkflows[...] — "Theo vị trí" chọn 1 chức danh
        // KHÔNG kèm phòng ban (VD "Giám Đốc siêu thị") khớp TẤT CẢ người giữ chức danh đó TRÊN TOÀN CÔNG
        // TY, không phân biệt đúng siêu thị của đề xuất (GĐST siêu thị B vẫn thấy/phải duyệt đề xuất của
        // siêu thị A, vì bước là ĐỒNG DUYỆT — isStepApprovalComplete() yêu cầu TẤT CẢ người trong danh
        // sách). Nay mirror ĐÚNG cơ chế đã chạy ổn định của operationOrders/STORE
        // (resolveOperationOrderWorkflow() ở trên): SỐ BƯỚC vẫn lấy nguyên từ itPriceTierWorkflows (màn
        // "Quy Trình & Phê Duyệt" không đổi), nhưng NGƯỜI DUYỆT tra hoàn toàn từ
        // itPriceWholesaleStoreMixedApprovalRules (màn "🏪 QT Giá Bán Buôn (Siêu Thị)" mới).
        // approvers/approversByPosition cũ trên itPriceTierWorkflows giờ CHỈ còn tác dụng hiển thị tham
        // khảo ở màn cũ, không còn đọc ở đây nữa (đúng tinh thần đã áp dụng cho operationOrders/STORE).
        //
        // LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp "Xem Trước Quy Trình..." bước 1 "chưa có
        // người duyệt"): trước đây dùng `item.dept` (= phòng ban của NGƯỜI TẠO đề xuất, forceOwnDept — xem
        // lib/createValidation.js) làm "siêu thị" để so khớp GĐST — SAI, vì người tạo đề xuất Bán Buôn có
        // thể ở HO (phòng ban KHÔNG phải tên 1 siêu thị nào), còn siêu thị thật sự cần GĐST duyệt là danh
        // sách đã chọn ở ô "🏬 Siêu Thị Đề Xuất" trên form (`item.storeScope.stores[]`, có thể NHIỀU siêu
        // thị cùng lúc — khác hẳn operationOrders/STORE chỉ có đúng 1 siêu thị = chính dept người tạo).
        // Đổi sang dùng `item.storeScope?.stores` (mảng) + resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores()
        // (khớp UNION — bất kỳ siêu thị nào trong danh sách đã chọn).
        const resolved = flatWorkflowConfigToSteps(
          resolveItPriceTierWorkflowConfig(appData.itPriceTierWorkflows, item.priceTier), appData
        );
        const stepOrders = resolved.steps.map(s => s.order);
        // storeJobTitleLabels (11/2026) — xem LỖI ĐÃ VÁ tại resolveItPriceWholesaleMixedApprovalRuleUsernamesForStores().
        const storeJobTitleLabels = (appData.storeJobTitles || []).map(j => j.label);
        const approvers = resolveItPriceWholesaleStoreMixedApprovers(appData.itPriceWholesaleStoreMixedApprovalRules, item.priceTier, item.storeScope?.stores, item.nganhHang, appData.users, stepOrders, storeJobTitleLabels);
        return appendExtraApprovalLayers({ steps: resolved.steps, approvers }, item);
      }
      return appendExtraApprovalLayers(flatWorkflowConfigToSteps(
        resolveItPriceDeptWorkflowConfig(appData.itPriceDeptWorkflows, item.dept, 'RETAIL'), appData
      ), item);
    },
    // Người duyệt phòng ban ở bước hiện tại có thể yêu cầu bổ sung (vd file có dòng giá bất thường) mà
    // KHÔNG từ chối hẳn — ghi vào item.infoRequests dùng CHUNG với yêu cầu bổ sung của đội Hỗ Trợ IT sau
    // khi đã APPROVED (xem requestPriceInfoFromIt() ở lib/recordActions.js, và extraValidate của
    // itPriceApprovals ở lib/createValidation.js để biết lý do dùng chung 1 mảng).
    supportsRequestInfo: true,
    // Còn ít nhất 1 yêu cầu bổ sung CHƯA được người đề xuất phản hồi (chưa tải tệp bổ sung) -> chặn
    // Duyệt/Từ chối ở ĐÚNG bước đang chờ đó, để người duyệt luôn thấy đủ tệp mới nhất + bảng so sánh
    // trước khi quyết định (đúng yêu cầu nghiệp vụ: không phê duyệt trong lúc còn yêu cầu bổ sung treo).
    blockApproveIf: (item) => ((item.infoRequests || []).some(r => !r.response))
      ? 'Đề xuất đang có yêu cầu bổ sung chưa được người đề xuất phản hồi (tải tệp bổ sung), chưa thể duyệt/từ chối.'
      : null,
    // itPriceAllowSelfApproveWholesale/Retail (11/2026, theo yêu cầu người dùng — xem chú thích đầy đủ ở
    // assertNotSelfDecidingWorkflowItem() phía trên): gỡ chặn tự duyệt cho ĐÚNG người được admin tick
    // quyền này — TÁCH RIÊNG theo item.priceType (ĐỔI QUYẾT ĐỊNH 11/2026: ban đầu gộp chung 1 quyền, sau
    // đó người dùng yêu cầu tách lại vì Bán Buôn/Bán Lẻ do 2 bộ phận khác nhau thực hiện — khớp đúng
    // khuôn itPriceProposeCreateWholesale/Retail + itPriceEmergencyRejectApproveWholesale/Retail đã tách
    // sẵn từ trước). Không tự cấp quyền duyệt: canApproveStep() vẫn phải qua trước đó (người này phải
    // thật sự nằm trong danh sách approver bước hiện tại).
    allowSelfDeciding: (item, user) => (item.priceType === 'WHOLESALE')
      ? !!user?.perms?.itPriceAllowSelfApproveWholesale
      : !!user?.perms?.itPriceAllowSelfApproveRetail
  },
  // Ngân Sách — Trưởng phòng duyệt bản ngân sách của phòng ban mình theo appData.budgetDeptWorkflows
  // (cùng khuôn docs/carRegs/officeReqs/itPriceApprovals ở trên). supportsRequestChanges (không phải
  // supportsRequestInfo) vì "nút bổ sung" cần đưa hẳn hồ sơ về NHÁP để người lập SỬA LẠI trực tiếp các
  // dòng ngân sách rồi gửi lại từ đầu (đúng khuôn vppRegistrations — nội dung cần sửa là số liệu cụ thể,
  // không chỉ đính kèm thêm giấy tờ như itPriceApprovals).
  budgetEntries: {
    dbKey: 'budgetEntries',
    resolveWfConfig: (item, appData) => flatWorkflowConfigToSteps(appData.budgetDeptWorkflows?.[item.dept], appData),
    supportsRequestChanges: true,
    // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: applyWorkflowAction() (Duyệt/Từ chối) trước đây KHÔNG kiểm
    // tra kỳ ngân sách đã đóng sổ hay chưa — khác hẳn updateBudgetEntryDraft()/submitBudgetEntry() (đều
    // gọi isBudgetPeriodClosed() ở lib/recordActions.js) — Trưởng phòng vẫn duyệt/từ chối được 1 bản NGÂN
    // SÁCH PENDING dù kỳ đã đóng sổ (hết hạn hoặc admin đóng thủ công), làm sai lệch số liệu đã chốt sau
    // khi báo cáo tổng hợp đã phát hành. Require trễ (bên trong hàm) tránh vòng lặp require giữa
    // workflowEngine.js và recordActions.js (đã có ở nơi khác trong file này, xem chú thích MODULE_CONFIGS).
    blockApproveIf: (item, appData) => {
      const { isBudgetPeriodClosed } = require('./recordActions');
      const period = (appData?.budgetPeriods || []).find(p => p.id === item.periodId);
      return period && isBudgetPeriodClosed(period)
        ? 'Kỳ ngân sách này đã kết thúc, không thể duyệt/từ chối nữa'
        : null;
    }
    // (11/2026) KHÔNG thêm allowSelfDeciding ở đây: budgetEntries đã bị thay thế hoàn toàn bởi budgetLines
    // ("Ngân Sách 2.0") từ v23.0 — không còn màn nào ở UI tạo/duyệt được qua collection này nữa (chỉ là
    // dữ liệu lịch sử, xem chú thích ở public/js/module-ngansach.js đầu file). Người dùng xác nhận bỏ
    // module này khỏi đợt "cho phép tự duyệt 11/2026" vì thêm checkbox sẽ không có tác dụng thấy được.
    // Module Ngân Sách 2.0 (budgetLines) THẬT đang dùng có cơ chế chặn tự duyệt RIÊNG
    // (assertNotSelfDecidingBudgetLine(), lib/recordActions.js) — thuộc nhóm module sẽ xét sau, không
    // phải đợt này.
  },
  // Vận Hành > Đơn Hàng — ĐỔI HẲN từ quy trình duyệt theo phòng ban (operationOrderDeptWorkflows, đã bị
  // xoá khỏi AppData/admin UI) sang quy trình duyệt theo MỨC GIÁ TRỊ đơn hàng, TÁCH RIÊNG hoàn toàn cho
  // "Đặt Hàng Tại Siêu Thị" (STORE, 3 mức) và "Đặt Hàng Tại HO" (HO, 2 mức) — xem
  // resolveOperationOrderWorkflow()/OPERATION_ORDER_STORE_TIERS/OPERATION_ORDER_HO_TIERS ở trên. Mức tự
  // tính lại NGAY TẠI ĐÂY mỗi lần cần (không tin/không lưu giá trị nào client tự gửi).
  // operationStoreOpenings/operationRepairs ĐÃ BỊ XOÁ khỏi đây (Mục H, 60c473b — bỏ hẳn phê duyệt cho 2
  // luồng "Siêu Thị": status đi thẳng APPROVED ngay lúc tạo ở lib/createValidation.js, không bao giờ vào
  // PENDING nữa nên applyWorkflowAction()/route generic /api/workflow/<module>/:id/:action cho 2 module
  // này chỉ còn ném lỗi 409 "không ở trạng thái chờ xử lý" — dọn hẳn cấu hình thay vì để lại 1 route
  // chết). Bản ghi CŨ (trước Mục H) còn kẹt PENDING/DRAFT được migrateStuckOperationApprovalStatuses()
  // (seedDefaults.js) tự chuyển sang APPROVED mỗi lúc khởi động. dept-workflow map
  // operationStoreOpenDeptWorkflows/operationRepairDeptWorkflows ĐÃ XOÁ HẲN khỏi defaults.js/VALID_KEYS
  // (yêu cầu người dùng, đợt sau — trước đó vẫn giữ trong AppData cho màn cấu hình cũ xem lại, nhưng màn
  // đó ("QT QLDA - Mở Mới/Sửa Chữa Siêu Thị" ở tab "Quy Trình & Phê Duyệt") cũng đã bị gỡ luôn, xem
  // WF_MODULE_CONFIG ở module-workflow.js) — canViewOperationStoreOpening()/canViewOperationRepair()
  // (lib/recordViewScope.js) đã bỏ nhánh "đang là approver" tương ứng, chỉ còn dept/hasOwnWorkItemInSource/
  // approver của Danh mục đầu tư (vẫn giữ nguyên object bên dưới).
  //
  // Giai đoạn "Dự toán" (Danh Mục Đầu Tư) của 2 luồng "Siêu Thị" CŨNG ĐÃ BỊ XOÁ khỏi đây — chủ ứng dụng
  // xác nhận: KHÔNG có bước phê duyệt nào ở Vận Hành > Siêu Thị cả (kể cả Dự Toán), để người quản lý
  // (trưởng phòng) tự lập/lưu, không cần ai duyệt. submitOperationEstimate() (lib/recordActions.js) đã
  // tự lưu thẳng estimateStatus = 'APPROVED' (không qua PENDING) từ trước, xoá 2 module ẢO
  // operationStoreOpeningEstimate/operationRepairEstimate ở đây là dọn nốt cấu hình đã thành giàn giáo
  // chết (route generic /api/workflow/<module>/:id/:action cho 2 module này vốn đã luôn ném lỗi 409, giờ
  // trả lỗi "module không hợp lệ" thay vì 409 — cùng tinh thần dọn ở trên). 2 map
  // operationStoreOpenEstimateDeptWorkflows/operationRepairEstimateDeptWorkflows cũng đã xoá khỏi
  // defaults.js/routes/data.js ADMIN_ONLY_KEYS — không còn màn admin nào cấu hình được nữa.
  operationOrders: {
    dbKey: 'operationOrders',
    // appendExtraApprovalLayers() đã gọi BÊN TRONG resolveOperationOrderWorkflow() (cả nhánh STORE lẫn
    // HO) — không gọi lại ở đây, tránh append 2 lần.
    resolveWfConfig: (item, appData) => resolveOperationOrderWorkflow(item, appData),
    supportsRequestChanges: true,
    // operationOrderAllowSelfApproveStore/HO (11/2026, theo yêu cầu người dùng — xem chú thích đầy đủ ở
    // assertNotSelfDecidingWorkflowItem() phía trên): gỡ chặn tự duyệt cho ĐÚNG người được admin tick
    // quyền này — TÁCH RIÊNG theo item.orderLocationType (ĐỔI QUYẾT ĐỊNH 11/2026: ban đầu gộp 1 quyền,
    // người dùng yêu cầu tách tiếp theo đúng tinh thần đã tách Giá Buôn/Lẻ — "4 mục này độc lập mà" —
    // Đặt Hàng ST/Đặt Hàng HO/Giá Buôn/Giá Lẻ đều là 4 quyền tách riêng từ nay). Không tự cấp quyền
    // duyệt: canApproveStep() vẫn phải qua trước đó (người này phải thật sự nằm trong danh sách approver
    // đúng mức giá trị hiện tại).
    allowSelfDeciding: (item, user) => (item.orderLocationType === 'STORE')
      ? !!user?.perms?.operationOrderAllowSelfApproveStore
      : !!user?.perms?.operationOrderAllowSelfApproveHO
  },
  // Thanh Toán — "Chuyển Xác Nhận Thanh Toán" (PENDING -> APPROVED, đề nghị chung cho CẢ Hợp đồng/Mua
  // Bán/Sửa Chữa/thủ công, xem lib/recordActions.js submitPaymentRequest()) giờ đi qua quy trình duyệt
  // THEO BƯỚC/PHÒNG BAN (paymentDeptWorkflows, không snapshot — tra cấu hình admin MỚI NHẤT mỗi lần
  // duyệt, cùng khuôn contractsSignedFile/Xe/Mua Bán/VPP ở trên), thay cho quyền phẳng
  // canManagePaymentRequests() (admin||paymentManage) trước đây. Chỉ Duyệt (APPROVE) đi qua engine này —
  // KHÔNG wire REJECT (disallowReject: true, xem applyWorkflowAction() bên dưới): paymentRequests không
  // có khái niệm REJECTED, chỉ có NEED_INFO (giữ nguyên NGOÀI engine này — requestPaymentInfo() ở
  // lib/recordActions.js, KHÔNG đổi) — quyết định đã chốt với người dùng.
  paymentRequests: {
    dbKey: 'paymentRequests',
    resolveWfConfig: (item, appData) => appendExtraApprovalLayers(flatWorkflowConfigToSteps(appData.paymentDeptWorkflows?.[item.dept], appData), item),
    disallowReject: true,
    // NGOẠI LỆ đã CHỐT với người dùng từ trước (xác nhận qua bộ test tests/test-payment.js, kịch bản
    // 10/18 — "ketoan1 (approver bước 1 dept 'Phòng Kế Toán') duyệt được đề nghị thủ công của chính
    // mình"): đề nghị thanh toán "thủ công" (sourceModule='MANUAL', không gắn nguồn nào từ module khác)
    // do CHÍNH kế toán phòng ban tự lập rồi tự xác nhận là nghiệp vụ BÌNH THƯỜNG (khác các module còn
    // lại — luôn có 1 NGƯỜI KHÁC đứng ra đề xuất, phê duyệt cần độc lập với người đó) — KHÔNG áp dụng
    // assertNotSelfDecidingWorkflowItem() (mục Cao, rà soát bảo mật trước golive 9/2026) cho module này,
    // để không phá vỡ luồng nghiệp vụ đã có từ trước.
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): allowSelfDeciding TRƯỚC ĐÂY
    // là cờ PHẲNG áp dụng cho TOÀN BỘ module bất kể sourceModule — nới lỏng oan sang CẢ đề nghị phát sinh
    // từ Hợp Đồng/Mua Bán/Sửa Chữa (sourceModule='CONTRACT'/'MUA_BAN'/'SUA_CHUA', xem
    // startContractPayment()/startOfficePayment() ở lib/recordActions.js) — những đề nghị đó VẪN CẦN tách
    // biệt người đề xuất/duyệt như mọi module khác, KHÔNG nằm trong ngoại lệ đã chốt. Đổi allowSelfDeciding
    // thành HÀM (item) => boolean thay vì cờ tĩnh — assertNotSelfDecidingWorkflowItem() bên dưới gọi ĐÚNG
    // hàm này với item cụ thể, chỉ true khi sourceModule THẬT SỰ là 'MANUAL'.
    allowSelfDeciding: (item) => (item.sourceModule || 'MANUAL') === 'MANUAL'
  }
};

// Giữ tên "WorkflowError" (export riêng, dùng ở routes/workflow.js + stub test) nhưng dùng chung 1
// class lỗi HTTP với lib/createValidation.js — xem lib/httpErrors.js.
const { HttpError: WorkflowError } = require('./httpErrors');
// Chỉ lấy DUY NHẤT hàm kiểm khuôn URL tệp tải lên (hàm thuần, không đọc DB) — 1 nguồn sự thật chung
// với lib/createValidation.js/lib/recordActions.js, tránh chép lại regex ở đây (xem
// PROPOSE_FILE_REPLACEMENT bên dưới). Lưu ý: đây KHÔNG mâu thuẫn với "LƯU Ý BẢO TRÌ" ở đầu file — ghi
// chú đó nói về việc không import chung được với public/index.html (trình duyệt), không phải giữa 2
// module server với nhau; không có phụ thuộc vòng vì createValidation.js không require file này.
const { assertUploadedFileUrl, CREATE_MODULE_CONFIGS } = require('./createValidation');

const nowVN = () => new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

// "Ký điện tử cơ bản" (12/2026, yêu cầu người dùng "làm cho tất cả các module có phê duyệt... không cần
// phải mã pin, không cần phải vân tay nếu mà người ta không chọn"): mỗi lượt APPROVE qua applyWorkflowAction()
// (DÙNG CHUNG cho mọi module trong MODULE_CONFIGS — xem danh sách ở const đó) giờ gắn thêm 1 "mã xác
// thực" (SHA-256) vào ĐÚNG entry lịch sử của lượt duyệt đó — chụp lại nội dung hồ sơ (TRỪ field lịch sử,
// vì field đó tự lớn dần theo từng lượt duyệt, không phải "nội dung" bị duyệt) + bước + người duyệt +
// thời gian NGAY TẠI THỜI ĐIỂM duyệt. Đây là bằng chứng LƯU TRỮ một lần (ghi xong không đổi), KHÔNG phải
// cơ chế tự động so sánh/cảnh báo "đã bị sửa" — nhiều module cho phép sửa 1 số field SAU khi đã duyệt
// theo đúng nghiệp vụ hợp lệ (VD đổi tài xế/xe ở carRegs qua reassignCarDispatch() — lib/recordActions.js),
// nên so khớp sống dễ báo "giả cảnh báo" sai cho đúng các trường hợp hợp lệ đó. Vì vậy CỐ Ý không xây
// route/so sánh lại — chỉ lưu bằng chứng tĩnh, tra cứu thủ công khi cần (kiểm toán/tranh chấp), đúng tinh
// thần đã thống nhất với người dùng qua bản demo (xem demo-phieu-phe-duyet-hopdong.html).
// KHÔNG yêu cầu xác thực lại (mã PIN/vân tay/OTP) — người duyệt chỉ cần bấm Duyệt như hiện tại, danh
// tính lấy từ CHÍNH phiên đăng nhập đang thực hiện hành động (`user`, đã qua requireAuth ở tầng route).
function computeApprovalContentHash(item, historyField, step, username, time) {
  const snapshot = {};
  Object.keys(item).sort().forEach(key => {
    if (key === historyField) return;
    snapshot[key] = item[key];
  });
  const canonical = JSON.stringify(snapshot);
  return crypto.createHash('sha256').update(`${canonical}|${step}|${username}|${time}`).digest('hex');
}

// ===== Validate cấu trúc *DeptWorkflows/*TierWorkflows khi lưu qua POST /api/data/:key =====
// PHÁT HIỆN mức Thấp/Trung Bình (đợt rà soát chuyên sâu lần 2 trước go-live, Agent-4): route generic
// routes/data.js POST /:key trước đây chỉ gate QUYỀN (ADMIN_ONLY_KEYS) cho các map cấu hình quy trình
// theo phòng ban/mức, KHÔNG validate CẤU TRÚC — resolveStepApproverUsernames() (lib/positionApprovers.js)
// và flatWorkflowConfigToSteps()/resolveXxxWorkflow() ở file này đủ "defensive" (optional chaining +
// `|| {}`/`|| []`) nên KHÔNG crash server nếu lưu sai cấu trúc (VD mảng thay vì object, hoặc 1 phần tử
// không phải object) — nhưng ÂM THẦM biến mọi approver của phòng ban/mức đó thành RỖNG, hồ sơ PENDING
// không ai duyệt được (trừ Admin) mà không có cảnh báo nào, rất khó phát hiện nguyên nhân sau đó. Chặn
// NGAY ở route (400 rõ ràng) thay vì để lưu "thành công" rồi hỏng âm thầm.
//
// DEPT_OR_TIER_WORKFLOW_MAP_KEYS: toàn bộ map {[dept hoặc tier]: cfg} — tổng hợp từ DEPT_WORKFLOW_MAP_KEYS
// (lib/catalogRename.js, 13 key dept-keyed) + 3 map tier-keyed cùng khuôn (itPriceTierWorkflows/
// operationOrderStoreTierWorkflows/operationOrderHOTierWorkflows). KHÔNG gồm các map/mảng khác khuôn đã
// tự validate riêng (submissionApprovalGroups/contractApprovalGroups/extraApprovalGroups_*... — mảng rule,
// xem assertApprovalGroupsSingleApproverCaps() ở lib/createValidation.js) hay chỉ validate theo tên chứ
// không theo cấu trúc dept-keyed (operationOrderStoreMixedApprovalRules/itPriceWholesaleStoreMixedApprovalRules
// — mảng rule, deptViewScopeConfig/quickApplyConfigs — khuôn khác hẳn). CHỈ validate CẤU TRÚC (object hay
// không), KHÔNG validate sâu xuống approvers/approverMode/approversByPosition — cấu trúc BÊN TRONG mỗi
// cfg khác nhau tuỳ module (itPriceDeptWorkflows còn lồng thêm RETAIL/WHOLESALE) nên cố định luật sâu hơn
// dễ chặn nhầm cấu hình hợp lệ của 1 module nào đó.
const DEPT_OR_TIER_WORKFLOW_MAP_KEYS = new Set([
  'deptWorkflows', 'submissionDeptWorkflows', 'contractApprovalDeptWorkflows', 'contractManageDeptWorkflows',
  'carDeptWorkflows', 'officeBuyDeptWorkflows', 'officeFixDeptWorkflows', 'vppDeptWorkflows',
  'itPriceDeptWorkflows', 'budgetDeptWorkflows', 'budgetApprovedDeptWorkflows', 'paymentDeptWorkflows',
  'meetingDeptWorkflows', 'itPriceTierWorkflows', 'operationOrderStoreTierWorkflows', 'operationOrderHOTierWorkflows'
]);
// submissionTypeDeptWorkflows/contractTypeApprovalDeptWorkflows: LỒNG SÂU HƠN 1 CẤP ({loại: {dept: cfg}},
// xem NESTED_DEPT_WORKFLOW_MAP_KEYS ở lib/catalogRename.js) — validate riêng cả 2 cấp bên dưới, không
// dùng chung Set ở trên. contractTypeApprovalDeptWorkflows (11/2026, "làm giống Văn Bản Trình" theo yêu
// cầu người dùng) thêm vào đây cùng khuôn, chỉ khác khoá "loại" là chuỗi contractTypes thô thay vì key ổn
// định — không ảnh hưởng gì tới validate CẤU TRÚC (chỉ kiểm object lồng 2 cấp, không quan tâm khoá là gì).
const NESTED_DEPT_WORKFLOW_MAP_KEYS = new Set(['submissionTypeDeptWorkflows', 'contractTypeApprovalDeptWorkflows']);

function isPlainWorkflowMapObject(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

// LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): 3 key sau KHÔNG nằm trong DEPT_OR_TIER_WORKFLOW_MAP_KEYS (khuôn
// object {dept/tier: cfg}) — chúng là MẢNG, nên chưa từng được assertDeptOrTierWorkflowMapShape() ở
// trên bao phủ, dù comment tại đó đã nêu tên nhưng chỉ dừng ở "biết tồn tại", không có validate thật:
//   - 'workflows' (DB.workflows, "🔄 Quy Trình & Phê Duyệt" — khuôn [{id,name,steps:[{order,name}]}]):
//     resolveSubmissionWorkflow()/resolveContractManageWorkflow() (và nhiều chỗ khác — xem
//     lib/createValidation.js) đọc `(appData.workflows || []).find(w => w.id === ...)`. `|| []` chỉ che
//     được falsy — lưu "workflows" thành 1 OBJECT (hoặc string/number) thay vì mảng vẫn là giá trị
//     truthy, `.find is not a function` throw ngay, crash 500 ở MỌI route tạo/duyệt hồ sơ Văn Bản
//     Trình/Hợp Đồng... cho tới khi admin sửa lại đúng.
//   - operationOrderStoreMixedApprovalRules/itPriceWholesaleStoreMixedApprovalRules ("⚙️ Quy Trình Hỗn
//     Hợp"/"🏪 QT Giá Bán Buôn (Siêu Thị)" — khuôn mảng rule [{step,tier?,...}]):
//     resolveOperationOrderStoreMixedApprovers()/resolveItPriceWholesaleStoreMixedApprovers() đọc
//     `(rules || []).filter(...)` — cùng lỗ hổng `|| []` ở trên (object truthy -> `.filter is not a
//     function`), VÀ nếu là mảng nhưng có phần tử null/không phải object thì `r.tier`/`r.step` bên
//     trong `.filter()`/`.forEach()` cũng throw ("Cannot read properties of null").
// CHỈ validate CẤU TRÚC (mảng, mỗi phần tử là object) — KHÔNG validate sâu xuống từng field bên trong
// (id/name/steps/step/tier/...), cùng triết lý DEPT_OR_TIER_WORKFLOW_MAP_KEYS ở trên (tránh chặn nhầm
// cấu hình hợp lệ nếu sau này thêm field mới).
// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình — "Thiếu validate cấu trúc 5 key cấu hình Công&Phép/
// Checklist"): 4 key sau CÙNG LỚP LỖI với 'workflows'/2 mixed-approval-rules ở trên (route generic
// POST /api/data/:key chỉ gate QUYỀN qua NON_ADMIN_GATED_KEYS/ADMIN_ONLY_KEYS, KHÔNG validate cấu trúc)
// nhưng BỊ BỎ SÓT khỏi PLAIN_OBJECT_ARRAY_KEYS lúc đó (chỉ xét đúng 3 key gốc phát hiện ở re-audit lần
// 4):
//   - shiftTemplates/publicHolidays (Công & Phép, lib/attendance.js): đọc qua `(appData?.X || [])` rồi
//     `.find()`/`.some()` ngay sau (isHolidayDate()/applyClockPunch()) — `|| []` chỉ che được falsy, lưu
//     thành OBJECT vẫn là giá trị truthy, `.find/.some is not a function` throw ngay khi có BẤT KỲ chấm
//     công/tính ngày nghỉ nào, đến khi admin sửa lại đúng.
//   - attendanceClockApiKeys (Công & Phép, routes/attendanceClockPunch.js::findMatchingApiKey()): CÙNG
//     lỗ hổng `(await getAppDataValue(...)) || []` rồi `.filter()` — NGHIÊM TRỌNG HƠN vì route này KHÔNG
//     qua requireAuth (máy chấm công vật lý tự xác thực bằng API key riêng), lưu sai cấu trúc 1 lần là
//     CHẶN ĐỨNG mọi lượt chấm công vật lý của TOÀN CÔNG TY tới khi admin sửa lại.
//   - hrTaskTemplates ("Checklist" chuẩn Onboarding/Offboarding, Nhân Sự — lib/createValidation.js
//     tạo hrProcesses): `(appData?.hrTaskTemplates || []).filter(...)` — lưu sai cấu trúc chặn đứng
//     MỌI lượt tạo quy trình Onboarding/Offboarding mới công ty (crash 500 ngay tại POST /api/create/hrProcesses).
// Thêm cả 4 vào PLAIN_OBJECT_ARRAY_KEYS (cùng khuôn mảng-object với 3 key gốc) — route generic tự động
// chặn sớm (400) nếu lưu sai cấu trúc, không cần sửa gì thêm ở routes/data.js.
// deptGroups ("Khối/Ban", 10/2026, {id,name,depts:[]}[]): LỖI ĐÃ VÁ (re-audit lần 5, mức TB —
// "vppExcludedJobTitles/deptGroups thiếu validate -> crash giữa lượt rename"). CÙNG LỚP LỖI với
// workflows/2 mixed-approval-rules đã vá ở trên: lưu sai cấu trúc (không phải mảng, hoặc phần tử không
// phải object) qua POST /api/data/deptGroups trước đây không bị chặn gì — bản lưu sai đó nằm im cho
// tới khi 1 ADMIN KHÁC đổi tên 1 phòng ban BẤT KỲ (POST /api/admin/renameCatalogEntry, catalogKey
// 'depts') và cascadeDeptRename() chạy tới đoạn `(list || []).map(g => ...)` (lib/catalogRename.js) —
// nếu `list` không phải mảng, `.map()` throw NGAY GIỮA LƯỢT đổi tên đó (đã lưu xong mảng `depts` +
// `deptAbbrs`/`deptCodeMap`, cascade các collection SAU deptGroups trong cùng hàm chưa kịp chạy) —
// request đổi tên phòng ban trả 500 dù hoàn toàn không liên quan tới ai đã lưu sai deptGroups trước đó.
// sensitiveKeywords (mảng {term, category}, Truyền Thông Nội Bộ — xem defaults.js): LỖI ĐÃ VÁ (re-audit
// lần 6, mức TB — "sensitiveKeywords thiếu validate cấu trúc"). CÙNG LỚP LỖI với các key ở trên: route
// generic POST /api/data/:key chỉ gate QUYỀN (ADMIN_SENSITIVE_KEYS, routes/data.js) KHÔNG validate cấu
// trúc. scanCommentForSensitiveContent() (lib/recordActions.js) đọc `for (const kw of sensitiveKeywords
// || [])` — `|| []` chỉ che được falsy, lưu thành OBJECT (không phải mảng) vẫn là giá trị truthy khiến
// `for...of` throw "is not iterable" NGAY khi có BẤT KỲ bình luận Truyền Thông Nội Bộ nào được đăng (500
// toàn bộ người dùng), tới khi admin sửa lại đúng cấu trúc.
const PLAIN_OBJECT_ARRAY_KEYS = new Set([
  'workflows', 'operationOrderStoreMixedApprovalRules', 'itPriceWholesaleStoreMixedApprovalRules',
  'shiftTemplates', 'publicHolidays', 'attendanceClockApiKeys', 'hrTaskTemplates', 'deptGroups',
  'sensitiveKeywords',
  // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình — {id,label,isSystemDefault,order}[],
  // xem defaults.js) — cùng lớp lỗi với các key ở trên: nhiều nơi đọc `(appData?.laborContractTypes ||
  // []).map/find(...)` (client lẫn lib/createValidation.js) sẽ throw nếu lưu sai thành object/giá trị
  // khác.
  'laborContractTypes'
]);
function assertPlainObjectArrayShape(key, value) {
  if (!PLAIN_OBJECT_ARRAY_KEYS.has(key)) return;
  if (!Array.isArray(value)) {
    throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là 1 mảng (danh sách)`);
  }
  value.forEach((item, idx) => {
    if (!isPlainWorkflowMapObject(item)) {
      throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phần tử thứ ${idx + 1} phải là object`);
    }
  });
}

// vppExcludedJobTitles (mảng CHUỖI PHẲNG, không phải mảng object — KHÔNG dùng chung
// PLAIN_OBJECT_ARRAY_KEYS ở trên vì phần tử là string, không phải object): LỖI ĐÃ VÁ (re-audit lần 5,
// mức TB, CÙNG rủi ro deptGroups ở trên nhưng khuôn dữ liệu khác). cascadeJobTitleRename()
// (lib/catalogRename.js) chạy `(list || []).map(jt => ...)` khi đổi tên 1 chức danh HO (POST
// /api/admin/renameCatalogEntry, catalogKey 'jobTitles') — nếu vppExcludedJobTitles trước đó bị lưu
// sai cấu trúc (không phải mảng) qua POST /api/data/vppExcludedJobTitles, `.map()` throw NGAY GIỮA
// LƯỢT đổi tên chức danh đó (mảng jobTitles + cascade users/employeeProfiles đã chạy trước, cascade
// SAU vppExcludedJobTitles trong cùng hàm chưa kịp chạy) — chỉ cần Array.isArray (phần tử KHÔNG ép
// phải là string, cùng triết lý "chỉ chặn ở mức đủ để .map()/.includes() không crash", không validate
// sâu từng phần tử).
// vppParticipatingDepts (11/2026, "Phòng Ban Tham Gia VPP" — mảng chuỗi phẳng cùng khuôn
// vppExcludedJobTitles ngay trên, xem defaults.js) — cùng lý do cần validate: cascadeStoreRename()
// (lib/catalogRename.js) chạy `.map()` trên key này mỗi khi đổi tên Phòng Ban/Siêu Thị.
const PLAIN_ARRAY_KEYS = new Set(['vppExcludedJobTitles', 'vppParticipatingDepts']);
function assertPlainArrayShape(key, value) {
  if (!PLAIN_ARRAY_KEYS.has(key)) return;
  if (!Array.isArray(value)) {
    throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là 1 mảng (danh sách)`);
  }
}

// attendanceHoConfig (Công & Phép) — khuôn KHÁC HẲN (1 OBJECT cấu hình DUY NHẤT, không phải mảng) nên
// không dùng chung PLAIN_OBJECT_ARRAY_KEYS ở trên — lưu nhầm thành mảng/chuỗi/số KHÔNG throw ngay (đọc
// property trên mảng/chuỗi chỉ trả undefined, không crash) nhưng ÂM THẦM hỏng toàn bộ cấu hình giờ hành
// chính (startTime/endTime/lateGraceMinutes đều về mặc định ẩn, không cảnh báo) — cùng triết lý "chặn
// sớm 400 thay vì hỏng âm thầm" như các key khác ở trên.
// payrollRateConfig (Lương — lib/payroll.js): LỖI ĐÃ VÁ (re-audit lần 6, mức TB — "payrollRateConfig
// thiếu validate"). CÙNG khuôn OBJECT DUY NHẤT như attendanceHoConfig ở trên (bị bỏ sót), nhưng còn cần
// thêm 1 lớp validate RIÊNG cho field con `taxBrackets`: computeTaxFromBrackets() đọc
// `for (const b of (brackets || []))` — `|| []` chỉ che được falsy, lưu `taxBrackets` thành OBJECT (vẫn
// truthy) khiến `for...of` throw "is not iterable" NGAY khi tính lương (POST
// /periods/:id/calculate) — chặn đứng việc tính lương TOÀN CÔNG TY tới khi admin sửa lại. Chỉ ép
// Array.isArray (không validate sâu từng bậc thuế, cùng triết lý các key khác trong file này) và CHỈ áp
// dụng khi payload thật sự CÓ gửi `taxBrackets` (admin có thể sửa riêng từng field, không bắt buộc gửi
// đủ toàn bộ object mỗi lần).
const PLAIN_OBJECT_KEYS = new Set(['attendanceHoConfig', 'payrollRateConfig']);
function assertPlainObjectShape(key, value) {
  if (!PLAIN_OBJECT_KEYS.has(key)) return;
  if (!isPlainWorkflowMapObject(value)) {
    throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là 1 object cấu hình`);
  }
  if (key === 'payrollRateConfig' && value.taxBrackets !== undefined && !Array.isArray(value.taxBrackets)) {
    throw new WorkflowError(400, `Dữ liệu "${key}.taxBrackets" không hợp lệ — phải là 1 mảng (danh sách bậc thuế)`);
  }
}

function assertDeptOrTierWorkflowMapShape(key, value) {
  if (DEPT_OR_TIER_WORKFLOW_MAP_KEYS.has(key)) {
    if (!isPlainWorkflowMapObject(value)) {
      throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là object {tên phòng ban/mức: cấu hình}`);
    }
    for (const [subKey, cfg] of Object.entries(value)) {
      if (!isPlainWorkflowMapObject(cfg)) {
        throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — cấu hình của "${subKey}" phải là object`);
      }
    }
  } else if (NESTED_DEPT_WORKFLOW_MAP_KEYS.has(key)) {
    if (!isPlainWorkflowMapObject(value)) {
      throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là object {loại: {phòng ban: cấu hình}}`);
    }
    for (const [typeKey, deptMap] of Object.entries(value)) {
      if (!isPlainWorkflowMapObject(deptMap)) {
        throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — cấu hình của loại "${typeKey}" phải là object {phòng ban: cấu hình}`);
      }
      for (const [dept, cfg] of Object.entries(deptMap)) {
        if (!isPlainWorkflowMapObject(cfg)) {
          throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — cấu hình của loại "${typeKey}" / phòng ban "${dept}" phải là object`);
        }
      }
    }
  }
}

// LỖI ĐÃ VÁ (re-audit lần 6, mức Cao — "formTemplates thiếu validate cấu trúc"): `formTemplates`
// ("📋 Biểu Mẫu", admin tự thêm/sửa trường tuỳ biến bắt buộc/không bắt buộc cho từng module) được ghi
// qua CHUNG route generic `POST /api/data/:key` như mọi key admin khác — trước bản vá này KHÔNG có mặt
// trong bất kỳ Set validate cấu trúc nào ở trên (không phải object {dept: cfg} như
// DEPT_OR_TIER_WORKFLOW_MAP_KEYS, không phải mảng phẳng như PLAIN_OBJECT_ARRAY_KEYS/PLAIN_ARRAY_KEYS,
// không phải 1 object cấu hình đơn như PLAIN_OBJECT_KEYS — khuôn của nó là "map 2 TẦNG" riêng: object
// {modKey: [{label,type,required,...}, ...]}). `validateRequiredCustomData()` (lib/createValidation.js,
// ~35 điểm gọi — gần như MỌI module tạo hồ sơ có "Trường Bổ Sung") đọc
// `const fields = (formTemplates || {})[modKey] || []; ... fields.map(f => f.label)`. `|| {}`/`|| []`
// chỉ che được formTemplates/formTemplates[modKey] RỖNG (undefined/null) — nếu admin (hoặc 1 request tự
// soạn) lưu `formTemplates[modKey]` thành OBJECT/chuỗi/số (giá trị TRUTHY, không rơi về `|| []`) thì
// `.map()`/`.forEach()` throw NGAY ("is not a function") — CRASH 500 ngay tại `POST /api/create/<module>`
// của MỌI module có modKey đó, cho tới khi admin sửa lại đúng cấu trúc. Nếu `formTemplates[modKey]` là
// mảng nhưng có phần tử `null` (hoặc không phải object), `f.label`/`f.type`/`f.required`/`data[f.label]`
// bên trong `.map()`/`forEach()` cũng throw ("Cannot read properties of null"). CHỈ validate CẤU TRÚC
// (object 2 tầng, phần tử trong mảng phải là object) — KHÔNG validate sâu xuống field `label`/`type`/
// `required`/`options` bên trong mỗi field-def, cùng triết lý các Set validate khác ở trên.
//
// LỖI ĐÃ VÁ (10/2026, người dùng báo "Lỗi lưu dữ liệu formTemplates... danh sách trường của module
// __core__SUBMISSION phải là 1 mảng" khi sửa "Loại Tờ Trình" ở 📋 Biểu Mẫu → "✏️ Đang Sửa Trường Mặc
// Định"): bản vá trên COI formTemplates CHỈ có 1 khuôn duy nhất (mọi modKey -> mảng field-def) — nhưng
// `DB.formTemplates` ở client (xem chú thích tại getCoreFieldOverrides()/setUnifiedFieldOrder(),
// public/js/core.js) thực ra có 3 khuôn khoá CẤP 1 khác nhau, CHỈ 1 trong 3 là mảng:
//   - tabKey thường (VD "SUBMISSION", "CAR", "DOC"...) -> MẢNG field-def (khuôn gốc assert ở trên).
//   - `__core__`+coreKey (VD "__core__SUBMISSION") -> OBJECT {fieldId: {label, required}} — override
//     nhãn/bắt buộc của TRƯỜNG MẶC ĐỊNH (updateCoreFieldOverride()) — KHÔNG BAO GIỜ là mảng.
//   - `__order__`+tabKey (VD "__order__SUBMISSION") -> MẢNG chuỗi id (thứ tự hiển thị trường,
//     setUnifiedFieldOrder()) — là mảng, nhưng PHẦN TỬ là chuỗi id chứ KHÔNG phải object field-def.
// Trước bản vá này, assert cũ bắt CẢ 3 khuôn phải "mảng các object" giống hệt tabKey thường — nên MỌI
// lượt sửa "Trường Mặc Định" (ghi `__core__`+coreKey, 1 object) bị chặn 400 ngay từ server dù UI đã áp
// dụng override tạm trên trình duyệt (khiến F5 lại mất, đúng phản ánh của người dùng). Nay rẽ nhánh theo
// tiền tố khoá CẤP 1 — mỗi nhánh validate ĐÚNG khuôn thật của nó, không áp 1 khuôn chung cho cả 3 nữa.
function assertFormTemplatesShape(key, value) {
  if (key !== 'formTemplates') return;
  if (!isPlainWorkflowMapObject(value)) {
    throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phải là object {tên module: danh sách trường}`);
  }
  for (const [modKey, fields] of Object.entries(value)) {
    if (modKey.startsWith('__core__')) {
      // Override trường mặc định — object {fieldId: {label, required}}, KHÔNG phải mảng.
      if (!isPlainWorkflowMapObject(fields)) {
        throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — override trường mặc định của "${modKey}" phải là object {mã trường: {label, required}}`);
      }
      for (const [fieldId, override] of Object.entries(fields)) {
        if (!isPlainWorkflowMapObject(override)) {
          throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — override trường "${fieldId}" của "${modKey}" phải là object`);
        }
      }
      continue;
    }
    if (modKey.startsWith('__order__')) {
      // Thứ tự hiển thị trường — mảng chuỗi id, KHÔNG phải mảng object field-def.
      if (!Array.isArray(fields)) {
        throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — thứ tự trường của "${modKey}" phải là 1 mảng`);
      }
      fields.forEach((id, idx) => {
        if (typeof id !== 'string') {
          throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — phần tử thứ ${idx + 1} trong thứ tự trường của "${modKey}" phải là chuỗi (mã trường)`);
        }
      });
      continue;
    }
    if (!Array.isArray(fields)) {
      throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — danh sách trường của module "${modKey}" phải là 1 mảng`);
    }
    fields.forEach((f, idx) => {
      if (!isPlainWorkflowMapObject(f)) {
        throw new WorkflowError(400, `Dữ liệu "${key}" không hợp lệ — trường thứ ${idx + 1} của module "${modKey}" phải là object`);
      }
    });
  }
}

// Chặn TỰ DUYỆT/TỰ XỬ LÝ hồ sơ do chính mình tạo — vá lỗ hổng mức Cao phát hiện ở đợt rà soát bảo mật
// trước golive (9/2026): canApproveStep() (đầu file) chỉ kiểm "có tên trong danh sách approver bước
// hiện tại + chưa từng duyệt bước này" — KHÔNG loại trừ chính người tạo/trình hồ sơ, nên 1 trưởng phòng
// vừa tạo vừa là approver DUY NHẤT bước 1 của phòng mình (khá phổ biến ở phòng nhỏ) tự duyệt được luôn,
// không ai kiểm soát độc lập — ảnh hưởng MỌI module đi qua applyWorkflowAction() (docs/submissions/
// carRegs/officeReqs/contracts/contractsSignedFile/itPriceApprovals/budgetEntries/operationOrders/
// paymentRequests). Module budgetLines (Ngân Sách 2.0, KHÔNG dùng engine này) đã có cơ chế riêng
// tương tự từ trước (assertNotSelfDecidingBudgetLine(), lib/recordActions.js) — hàm này mirror ĐÚNG
// tinh thần đó cho cụm module còn lại, TÁCH RIÊNG khỏi canApproveStep() (không đổi chữ ký hàm đó — nó
// được dùng ở ~10 file public/js/*.js CHỈ để ẩn/hiện nút, đổi chữ ký sẽ đụng quá rộng, rủi ro hồi quy
// cao ngay trước golive) để CHỈ chặn ở ĐÚNG 1 điểm gác thật (applyWorkflowAction(), nơi hành động THẬT
// SỰ ghi xuống DB) — client vẫn hiện nút Duyệt bình thường cho tới khi bấm mới bị chặn 403 kèm thông
// điệp rõ ràng, chấp nhận được vì đây là tình huống hiếm (tự tạo + tự là approver duy nhất).
//
// Dùng LẠI creatorField đã có sẵn trong CREATE_MODULE_CONFIGS (lib/createValidation.js — mỗi module
// khai đúng 1 lần khi TẠO hồ sơ, xem `record[config.creatorField] = user.username;`) thay vì tự khai
// lại field tên gì cho từng module ở ĐÂY — 1 nguồn sự thật duy nhất, tự động đúng nếu sau này có module
// mới thêm vào MODULE_CONFIGS. "contractsSignedFile" (module ẢO, dbKey='contracts') tự động tra đúng
// sang creatorField của "contracts" qua dbKey, không cần khai riêng.
//
// ĐỔI QUYẾT ĐỊNH (11/2026, theo yêu cầu TRỰC TIẾP của người dùng — "Chặn admin tự duyệt ở TẤT CẢ
// module", không có ngoại lệ): trước đây Admin KHÔNG bị chặn ở đây (giữ đặc quyền vượt mọi cấu hình
// approver, nhất quán với canApproveStep()/isStepApprovalComplete() ở trên) — nay BỎ hẳn nhánh bypass đó
// để khớp đúng assertNotSelfDecidingBudgetLine() (lib/recordActions.js, vốn đã chặn CẢ admin từ trước,
// giờ là khuôn CHUẨN áp dụng lại cho cả cụm module dùng engine này: docs/submissions/carRegs/officeReqs/
// contracts/contractsSignedFile/itPriceApprovals/budgetEntries/operationOrders/paymentRequests). Admin
// vẫn GIỮ NGUYÊN mọi đặc quyền khác (vượt cấu hình approver theo phòng ban, xem canApproveStep() đầu
// file) — CHỈ riêng "tự duyệt hồ sơ CHÍNH MÌNH tạo/trình" là bị chặn như mọi tài khoản khác.
//
// MODULE_CONFIGS[moduleKey].allowSelfDeciding — ngoại lệ cho module đã có SẴN nghiệp vụ hợp lệ tự tạo +
// tự xử lý (hiện chỉ paymentRequests — xem chú thích ngay tại entry đó ở MODULE_CONFIGS phía trên). Phát
// hiện ĐÚNG lúc chạy full regression sau khi thêm hàm này lần đầu: tests/test-payment.js đã có sẵn 2 kịch
// bản (10/18) xác nhận đây là hành vi ĐÃ CHỐT, không phải lỗ hổng — không phải MỌI module dùng chung
// engine này đều cần cùng 1 luật tự duyệt. Có thể là boolean (áp dụng CẢ item) hoặc hàm (item) => boolean
// (áp dụng CÓ ĐIỀU KIỆN theo từng bản ghi — xem paymentRequests: chỉ đúng sourceModule==='MANUAL', LỖI ĐÃ
// VÁ đợt rà soát 9/2026: trước đây là boolean tĩnh nên nới lỏng oan sang CẢ đề nghị phát sinh từ Hợp
// Đồng/Mua Bán/Sửa Chữa, vốn KHÔNG nằm trong phạm vi ngoại lệ đã chốt với người dùng).
//
// MODULE_CONFIGS[moduleKey].extraSelfDecidingField — field THỨ 2 (ngoài creatorField suy từ dbKey) cần
// chặn tự xử lý, cho module mà "người tạo bản ghi gốc" KHÁC "người trình lượt duyệt này" (hiện chỉ
// contractsSignedFile — signedUploadedBy, xem chú thích tại entry đó).
//
// allowSelfDeciding(item, user) (11/2026, theo yêu cầu TRỰC TIẾP của người dùng, sau khi đã cảnh báo rõ
// rủi ro + người dùng xác nhận CHỈ mở cho đúng 2 module operationOrders/itPriceApprovals — KHÔNG mở cho
// các module "rủi ro cao" khác như payslips/hồ sơ kỷ luật/hợp đồng lao động/ngân sách...): tham số
// `user` MỚI THÊM (trước đây hàm chỉ nhận `item`) để cho phép quyết định theo QUYỀN của người đang
// duyệt (operationOrderAllowSelfApprove/itPriceAllowSelfApprove), không chỉ theo dữ liệu tĩnh của bản
// ghi như paymentRequests (sourceModule==='MANUAL'). Hàm cũ chỉ đọc `item` vẫn hoạt động bình thường
// (tham số thứ 2 bị bỏ qua nếu hàm không khai báo nhận nó).
function assertNotSelfDecidingWorkflowItem(moduleKey, item, user) {
  const allowSelfDeciding = MODULE_CONFIGS[moduleKey]?.allowSelfDeciding;
  const allowed = typeof allowSelfDeciding === 'function' ? allowSelfDeciding(item, user) : !!allowSelfDeciding;
  if (allowed) return;
  const dbKey = MODULE_CONFIGS[moduleKey]?.dbKey || moduleKey;
  const creatorField = CREATE_MODULE_CONFIGS[dbKey]?.creatorField;
  const extraField = MODULE_CONFIGS[moduleKey]?.extraSelfDecidingField;
  const blockedUsernames = [
    creatorField ? item[creatorField] : null,
    extraField ? item[extraField] : null
  ].filter(Boolean);
  if (blockedUsernames.includes(user.username)) {
    throw new WorkflowError(403, 'Bạn không thể tự xử lý (duyệt/từ chối/yêu cầu bổ sung) hồ sơ do chính mình tạo hoặc trình');
  }
}

// Thực hiện HÀNH ĐỘNG (APPROVE/REJECT) trên 1 hồ sơ — mọi kiểm tra quyền đều dựa vào approver list
// đã resolve từ đúng cấu hình quy trình của module đó, KHÔNG tin bất kỳ trường status/currentStep
// nào client có thể tự gửi kèm — server tự tính toán lại toàn bộ dựa trên state hiện có + hành động.
function applyWorkflowAction({ moduleKey, item, action, user, comment, extraFields, appData, existingCollection, users }) {
  const config = MODULE_CONFIGS[moduleKey];
  if (!config) throw new WorkflowError(400, `Module không hợp lệ: ${moduleKey}`);
  if (!item) throw new WorkflowError(404, 'Không tìm thấy hồ sơ');
  // Tên field trạng thái/bước hiện tại/lịch sử — mặc định 'status'/'currentStep'/'history', chỉ hợp
  // đồng khai riêng vì 1 bản ghi contracts mang 2 quy trình độc lập (xem MODULE_CONFIGS ở trên).
  const statusField = config.statusField || 'status';
  const currentStepField = config.currentStepField || 'currentStep';
  const historyField = config.historyField || 'history';
  if (item[statusField] !== 'PENDING') throw new WorkflowError(409, 'Hồ sơ không còn ở trạng thái chờ xử lý (có thể đã được xử lý ở nơi khác)');

  // Hook tuỳ chọn theo module (itPriceApprovals: yêu cầu bổ sung treo; budgetEntries: kỳ đã đóng sổ) —
  // chặn MỌI hành động THAY ĐỔI TRẠNG THÁI hồ sơ (Duyệt/Từ chối/Yêu cầu bổ sung) khi hồ sơ đang có điều
  // kiện riêng chưa thoả. Không đụng tới module khác.
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): trước đây CHỈ gate cho
  // APPROVE/REJECT — REQUEST_CHANGES (và REQUEST_INFO, nếu module nào sau này bật cả 2) đi thẳng qua mà
  // KHÔNG kiểm tra blockApproveIf. Với budgetEntries cụ thể: người duyệt vẫn "Yêu Cầu Bổ Sung" được 1 bản
  // ghi PENDING của kỳ ngân sách ĐÃ ĐÓNG SỔ dù Duyệt/Từ Chối bị chặn đúng lý do đó — đưa hồ sơ về NHÁP rồi
  // kẹt vĩnh viễn (updateBudgetEntryDraft()/submitBudgetEntry() cũng chặn sửa/gửi lại khi kỳ đã đóng, xem
  // lib/recordActions.js), không còn đường quay lại PENDING/APPROVED.
  if (config.blockApproveIf && ['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'REQUEST_INFO'].includes(action)) {
    const blockedReason = config.blockApproveIf(item, appData);
    if (blockedReason) throw new WorkflowError(409, blockedReason);
  }

  const { steps, approvers } = config.resolveWfConfig(item, appData);
  const currentStep = item[currentStepField];
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Trung bình — "approver PEOPLE-mode bị khoá tài khoản
  // vẫn nằm trong approvers[] -> bước duyệt treo vĩnh viễn"): approvers[currentStep] (PEOPLE mode, tra
  // qua resolveStepApproverUsernames()/lib/positionApprovers.js) trước đây KHÔNG lọc user đã bị khoá tài
  // khoản (active === false) — isStepApprovalComplete() (đồng phê duyệt: TẤT CẢ username trong danh sách
  // phải đã duyệt) không bao giờ đủ điều kiện nếu 1 trong số đó bị khoá, chặn các approver ĐANG HOẠT
  // ĐỘNG khác hoàn tất bước dù đã duyệt đủ phần của mình. (11/2026: trước đây admin có 1 "lối thoát"
  // riêng ở canApproveStep()/isStepApprovalComplete() cho đúng trường hợp này — đã BỎ theo quyết định
  // của người dùng, không còn ngoại lệ nào cho cờ admin. Nếu TẤT CẢ approver của 1 bước đều bị khoá,
  // hồ sơ bị kẹt thật — xử lý bằng cách sửa approvers ở cấu hình quy trình để thêm người thay thế, chứ
  // không dùng admin bypass nữa. Lưu ý: findMissingApproverStep()/routes/create.js đã chặn TẠO MỚI hồ
  // sơ nếu có bước nào không còn ai active để duyệt, nên tình huống này chỉ xảy ra khi người duyệt mới
  // bị khoá SAU KHI hồ sơ đã PENDING ở đúng bước đó.)
  //
  // CỐ Ý lọc CHỈ Ở ĐÂY (điểm canApproveStep()/isStepApprovalComplete() dùng để GÁC hành động THẬT),
  // KHÔNG sửa thẳng resolveStepApproverUsernames() (lib/positionApprovers.js, "ĐIỂM TRA CỨU DUY NHẤT")
  // — hàm đó còn được dùng bởi những nơi CỐ Ý cần thấy DANH SÁCH THÔ (kể cả người đã khoá), ví dụ công
  // cụ cảnh báo admin trước khi khoá 1 tài khoản (findPendingApprovalsForUsername(), public/js/core-
  // approvalhub.js) — mục đích CHÍNH của công cụ đó là PHÁT HIỆN đúng tình huống "người này đang là
  // approver của hồ sơ PENDING nào" để admin biết mà xử lý, kể cả khi người đó đã bị khoá; lọc ngay tại
  // nguồn sẽ khiến công cụ đó không còn thấy được các hồ sơ đang mắc kẹt. `users` (tham số hàm này) LUÔN
  // là toàn bộ danh sách người dùng mới nhất (req.allUsers, gán bởi requireAuth — xem lib/auth.js), nên
  // an toàn để lọc thẳng tại đây mà không cần lo dữ liệu users thiếu/không đầy đủ như 1 số nơi gọi
  // resolveStepApproverUsernames() khác (VD test fixture/appData snapshot cũ) — coi username KHÔNG tìm
  // thấy record nào là "chưa rõ, vẫn giữ" (an toàn hơn, khớp tinh thần "chỉ chặn khi có bằng chứng rõ
  // ràng" đã dùng cho assertPayloadFileUrlsOwnedByUser()).
  const rawCurrentStepApprovers = approvers?.[currentStep] || [];
  const activeUserByUsername = new Map((users || []).filter(u => u && u.username).map(u => [u.username, u]));
  // LỖI ĐÃ VÁ (đợt audit v25.51→v25.63): bước "🔧 Xác Nhận Kỹ Thuật" (isTechStep, officeReqs/SUA_CHUA)
  // dùng approvers singleton [item.techAssignedTo] được chốt NGAY LÚC TẠO/SỬA hồ sơ — nếu admin thu
  // hồi quyền officeFixTechIT/Mechanical của người đó SAU KHI hồ sơ đã ở bước này (đổi vai trò, chuyển
  // phòng...) thì vòng lọc active ở trên không phát hiện được (tài khoản vẫn active=true). Thêm 1 lớp
  // lọc riêng CHỈ cho đúng bước này: người không còn giữ đúng quyền kỹ thuật thì không còn là approver
  // hợp lệ của bước, cùng tinh thần "coi username không tìm thấy record là an toàn, chỉ chặn khi có
  // bằng chứng rõ ràng" đã áp dụng cho bộ lọc active ở trên.
  const isTechStepNow = moduleKey === 'officeReqs' && steps[currentStep - 1]?.isTechStep;
  const techPermKey = isTechStepNow ? OFFICE_FIX_TECH_TYPE_PERM[item.techType] : null;
  const currentStepApprovers = rawCurrentStepApprovers.filter(username => {
    const u = activeUserByUsername.get(username);
    if (!u) return true;
    if (u.active === false) return false;
    if (techPermKey && !u.perms?.[techPermKey]) return false;
    return true;
  });
  const stepName = steps[currentStep - 1]?.name || `Bước ${currentStep}`;

  if (!item[historyField]) item[historyField] = [];

  // Nhóm được admin cấp cờ allowFileReplacementProposal (chỉ Văn Bản Trình — xem
  // appData.submissionApprovalGroups ở defaults.js) có thể đề xuất
  // THAY THẾ TOÀN BỘ tệp tờ trình thay vì chỉ ghi bình luận bổ sung (PROPOSE_FILE_REPLACEMENT bên
  // dưới) — trong lúc đề xuất đó CHƯA được người trình xác nhận (RESOLVE_FILE_PROPOSAL), hồ sơ vẫn
  // PENDING nhưng "treo" — chặn mọi hành động Duyệt/Từ chối/Yêu cầu bổ sung/đề xuất mới khác để tránh
  // 2 luồng xử lý cùng lúc trên 1 nội dung chưa chốt.
  if (item.pendingFileProposal && ['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'PROPOSE_FILE_REPLACEMENT'].includes(action)) {
    throw new WorkflowError(409, 'Tờ trình đang chờ người trình xác nhận đề xuất thay thế nội dung, chưa thể xử lý.');
  }

  // CANCEL_FILE_PROPOSAL — LỐI THOÁT cho hồ sơ bị KHOÁ CỨNG bởi 1 đề xuất thay thế tệp treo mãi (LỖI ĐÃ
  // VÁ, đợt audit chuyên sâu cụm "Văn Bản Trình/..."): khối chặn ngay phía trên khoá mọi hành động xử lý
  // khi có pendingFileProposal, mà đường GỠ duy nhất (RESOLVE_FILE_PROPOSAL bên dưới) lại CHỈ mở cho
  // ĐÚNG item.creator — người trình nghỉ việc/bị khoá tài khoản/đi vắng dài ngày là tờ trình kẹt vĩnh
  // viễn, admin cũng không gỡ được (nhánh 403 đó KHÔNG có ngoại lệ admin như mọi nhánh khác trong file).
  // Cho phép admin HOẶC chính người đã đề xuất (proposedBy — tự rút lại đề xuất của mình) huỷ đề xuất:
  // hồ sơ trở về đúng trạng thái TRƯỚC khi có đề xuất (vẫn PENDING ở bước cũ, KHÔNG đụng currentStep/
  // lịch sử duyệt — khác hẳn RESOLVE_FILE_PROPOSAL vốn là 1 quyết định nghiệp vụ thật của người trình).
  if (action === 'CANCEL_FILE_PROPOSAL') {
    if (moduleKey !== 'submissions') throw new WorkflowError(400, 'Chỉ áp dụng cho Văn Bản Trình');
    const proposal = item.pendingFileProposal;
    if (!proposal) throw new WorkflowError(409, 'Tờ trình này không có đề xuất thay thế nào đang chờ xác nhận');
    if (!user?.perms?.admin && proposal.proposedBy !== user.username) {
      throw new WorkflowError(403, 'Chỉ Quản Trị Viên hoặc chính người đã đề xuất mới được huỷ đề xuất thay thế tờ trình này');
    }
    item[historyField].push({
      step: proposal.step, approver: user.name, username: user.username, action: 'FILE_PROPOSAL_CANCELLED',
      comment: comment || '', time: nowVN(), fileName: proposal.fileName, fileUrl: proposal.fileUrl
    });
    item.pendingFileProposal = null;
    return { item, transition: { type: 'CANCEL_FILE_PROPOSAL' } };
  }

  if (action === 'REQUEST_INFO') {
    if (!config.supportsRequestInfo) throw new WorkflowError(400, 'Module này không hỗ trợ yêu cầu bổ sung');
    if (!comment) throw new WorkflowError(400, 'Vui lòng nhập nội dung cần bổ sung');
    if (!canApproveStep(user, currentStepApprovers, item[historyField], currentStep)) {
      throw new WorkflowError(403, 'Bạn không có quyền yêu cầu bổ sung ở bước hiện tại, hoặc đã xử lý bước này rồi');
    }
    assertNotSelfDecidingWorkflowItem(moduleKey, item, user);
    if (!item.infoRequests) item.infoRequests = [];
    const reqEntry = {
      id: Date.now(), step: currentStep,
      requestedBy: user.username, requestedByName: user.name,
      reason: comment, requestedAt: nowVN(),
      response: null, respondedAt: null,
      byRole: 'approver' // đến từ người duyệt bước hiện tại — phân biệt với 'it' (xem itPriceApprovals)
    };
    item.infoRequests.push(reqEntry);
    item[historyField].push({ step: currentStep, approver: user.name, username: user.username, action: 'REQUEST_INFO', comment, time: reqEntry.requestedAt });
    return { item, transition: { type: 'REQUEST_INFO' } };
  }

  // Khác REQUEST_INFO (chỉ ghi thêm 1 dòng phản hồi, giữ nguyên PENDING — dùng cho Văn bản trình):
  // REQUEST_CHANGES đưa hẳn hồ sơ về NHÁP để người tạo SỬA LẠI nội dung rồi gửi lại từ đầu — hợp lý hơn
  // cho Văn phòng phẩm vì nội dung cần sửa là số lượng/mặt hàng cụ thể, không chỉ bổ sung giấy tờ.
  if (action === 'REQUEST_CHANGES') {
    if (!config.supportsRequestChanges) throw new WorkflowError(400, 'Module này không hỗ trợ yêu cầu bổ sung/chỉnh sửa');
    if (!comment) throw new WorkflowError(400, 'Vui lòng nhập lý do yêu cầu bổ sung/chỉnh sửa');
    if (!canApproveStep(user, currentStepApprovers, item[historyField], currentStep)) {
      throw new WorkflowError(403, 'Bạn không có quyền yêu cầu bổ sung ở bước hiện tại, hoặc đã xử lý bước này rồi');
    }
    assertNotSelfDecidingWorkflowItem(moduleKey, item, user);
    // Hồ sơ quay lại NHÁP để sửa & GỬI LẠI TỪ ĐẦU (currentStep về 0) — mọi lượt "APPROVED" đã ghi ở
    // vòng nộp TRƯỚC không còn giá trị cho vòng MỚI (nội dung đã đổi), nhưng vẫn giữ nguyên trong lịch
    // sử để tra cứu — đánh dấu invalidated để getStepApprovedUsernames() không tính nhầm là "đã duyệt
    // bước này rồi": trước đây không đánh dấu gì, khiến người duyệt DUY NHẤT của 1 bước từng duyệt ở
    // vòng cũ bị chặn "đã xử lý bước này rồi" khi thử duyệt lại nội dung đã sửa, kẹt hồ sơ vĩnh viễn.
    item[historyField].forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
    item[historyField].push({ step: currentStep, approver: user.name, username: user.username, action: 'REQUEST_CHANGES', comment, time: nowVN() });
    // requestChangesStatus: mặc định 'DRAFT' (mọi module khác) — chỉ contracts đổi riêng thành
    // NEEDS_SUPPLEMENT (xem chú thích ở MODULE_CONFIGS.contracts) để phân biệt với nháp mới chưa gửi.
    item[statusField] = config.requestChangesStatus || 'DRAFT';
    item[currentStepField] = 0;
    // carRegs RIÊNG: "Phần Dành Cho Phòng Hành Chính" (xe/biển số/lái xe) chỉ được gán trong lúc DUYỆT
    // (xem extraFields ở applyWorkflowAction bên dưới). Đưa phiếu về NHÁP mà GIỮ NGUYÊN phần phân công
    // này để lại 2 hậu quả thật:
    //   1. findCarPlateConflict() (ở đầu file) bỏ qua phiếu REJECTED/CANCELLED nhưng KHÔNG bỏ qua DRAFT,
    //      nên chiếc xe vẫn bị coi là "đã bận" đúng khung giờ cũ của 1 phiếu đang chờ người tạo sửa lại
    //      (có thể sửa luôn cả giờ đi) — phiếu khác xin đúng xe/khung giờ đó bị chặn oan cho tới khi
    //      phiếu nháp này được gửi lại và duyệt xong, hoặc mãi mãi nếu người tạo bỏ luôn;
    //   2. phần phân công cũ (biển số + lái xe + đã xác nhận chuyến) vẫn hiển thị trên phiếu NHÁP như
    //      thể đã được duyệt, trong khi vòng duyệt đã bị huỷ và người điều hành xe sẽ phân công lại từ
    //      đầu ở vòng sau.
    // Trả về đúng trạng thái "chưa phân công" của 1 phiếu mới tạo (createValidation.js không hề gán các
    // field này) — dùng '' cho các field text để findCarPlateConflict() không bao giờ khớp nhầm.
    if (moduleKey === 'carRegs') {
      item.assignedPlate = '';
      item.assignedVehicleType = '';
      item.assignedTaxiCompany = '';
      item.assignedDriverUsername = '';
      item.assignedDriver = '';
      item.driverConfirmed = false;
      item.driverConfirmedAt = null;
    }
    return { item, transition: { type: 'REQUEST_CHANGES' } };
  }

  // PROPOSE_FILE_REPLACEMENT — chỉ Văn Bản Trình, chỉ người duyệt ở ĐÚNG bước của 1 nhóm được admin bật
  // cờ "Cho phép đề xuất thay thế file" (allowFileReplacementProposal, xem defaults.js
  // submissionApprovalGroups — đợt "Nhóm Phê Duyệt Trình tự cấu hình" 10/2026, TRƯỚC ĐÂY hardcode cố
  // định riêng cho khoá "TRO_LY_THU_KY"/"Bộ Phận Trợ Lý/Thư Ký", nay là CỜ admin gán được cho nhóm bất
  // kỳ — mặc định chỉ bật cho nhóm đó để giữ nguyên hành vi cũ): thay vì đưa thẳng về NHÁP như
  // REQUEST_CHANGES, đề xuất 1 tệp thay thế hoàn toàn nội dung tờ trình cũ và CHỜ người trình xác nhận
  // (RESOLVE_FILE_PROPOSAL bên dưới) — hồ sơ vẫn PENDING ở bước hiện tại, KHÔNG đổi status/currentStep
  // ngay (khác REQUEST_CHANGES) — đúng yêu cầu nghiệp vụ: nút "Yêu Cầu Bổ Sung" ở nhóm được cấp cờ này
  // có thêm lựa chọn thay vì luôn là REQUEST_CHANGES.
  if (action === 'PROPOSE_FILE_REPLACEMENT') {
    if (moduleKey !== 'submissions') throw new WorkflowError(400, 'Chỉ áp dụng cho Văn Bản Trình');
    const layerKey = steps[currentStep - 1]?.layerKey;
    const layerGroup = (appData?.submissionApprovalGroups || []).find(g => g.id === layerKey);
    // v15.8 — mở rộng thêm cho ĐÚNG bước phê duyệt CUỐI CÙNG của quy trình (currentStep === steps.length),
    // bất kể nhóm nào (TGD/PTGD/GD_PGD tuỳ mức "Cấp Phê Duyệt Cuối Cùng" người trình chọn) — TRƯỚC ĐÂY
    // chỉ đúng nhóm được cấp cờ mới có lựa chọn này, nhưng nhóm đó KHÔNG PHẢI LÚC NÀO cũng là bước cuối
    // (với mức "Tổng giám đốc phê duyệt", nhóm "Bộ Phận Trợ Lý/Thư Ký" mặc định luôn đứng NGAY TRƯỚC
    // bước TGD — bước cuối thật sự vẫn là TGD). Giữ NGUYÊN 100% hành vi cũ, chỉ THÊM điều kiện OR cho
    // bước cuối cùng.
    const isFinalStep = currentStep === steps.length;
    if (!layerGroup?.allowFileReplacementProposal && !isFinalStep) {
      throw new WorkflowError(403, 'Chỉ bước được cấp quyền "Đề xuất thay thế file" hoặc bước phê duyệt cuối cùng mới có thể đề xuất thay thế tệp tờ trình');
    }
    if (!canApproveStep(user, currentStepApprovers, item[historyField], currentStep)) {
      throw new WorkflowError(403, 'Bạn không có quyền xử lý ở bước hiện tại, hoặc đã xử lý bước này rồi');
    }
    assertNotSelfDecidingWorkflowItem(moduleKey, item, user);
    const { fileUrl, fileName, fileType } = extraFields || {};
    if (!fileUrl || !fileName) throw new WorkflowError(400, 'Thiếu tệp thay thế tờ trình');
    // Tệp thay thế đi thẳng vào item.fileUrl khi người trình đồng ý (RESOLVE_FILE_PROPOSAL bên dưới),
    // nên phải qua ĐÚNG lớp kiểm khuôn như mọi đường ghi fileUrl khác — xem assertUploadedFileUrl()
    // ở lib/createValidation.js (dùng lại nguyên hàm đó, không chép lại regex).
    assertUploadedFileUrl(fileUrl, 'Tệp thay thế tờ trình');
    item.pendingFileProposal = {
      fileUrl, fileName, fileType: fileType || '',
      note: comment || '',
      proposedBy: user.username, proposedByName: user.name,
      proposedAt: nowVN(), step: currentStep
    };
    // fileName/fileUrl ghi CẢ vào dòng lịch sử (không chỉ pendingFileProposal — trường này sẽ bị xoá
    // ngay khi người trình xác nhận xong) để tra cứu lại sau này vẫn biết ĐÚNG tệp nào đã được đề xuất
    // tại mốc này, khớp quy ước "field phụ ghi kèm dòng lịch sử" đã dùng cho CarReg (assignedDriver/
    // assignedPlate) ở applyWorkflowAction() bên dưới.
    item[historyField].push({ step: currentStep, approver: user.name, username: user.username, action: 'PROPOSE_FILE_REPLACEMENT', comment: comment || '', time: nowVN(), fileName, fileUrl });
    return { item, transition: { type: 'PROPOSE_FILE_REPLACEMENT' } };
  }

  // RESOLVE_FILE_PROPOSAL — người trình (item.creator) xác nhận đề xuất thay thế tệp ở trên: Đồng ý
  // (bắt buộc nêu lý do) -> áp tệp mới, GỬI LẠI TỪ BƯỚC 1 (giữ PENDING, không cần qua NHÁP vì người
  // trình không tự sửa gì thêm); Không đồng ý -> xử lý giống hệt REQUEST_CHANGES thường (về NHÁP để
  // người trình tự tải tệp thay thế khác qua openBosungEditModal() hiện có).
  if (action === 'RESOLVE_FILE_PROPOSAL') {
    if (moduleKey !== 'submissions') throw new WorkflowError(400, 'Chỉ áp dụng cho Văn Bản Trình');
    if (item.creator !== user.username) throw new WorkflowError(403, 'Chỉ người trình mới được xác nhận đề xuất thay thế tờ trình này');
    const proposal = item.pendingFileProposal;
    if (!proposal) throw new WorkflowError(409, 'Tờ trình này không có đề xuất thay thế nào đang chờ xác nhận');
    const agree = !!(extraFields || {}).agree;
    item[historyField].forEach(h => { if (h.action === 'APPROVED') h.invalidated = true; });
    if (agree) {
      if (!comment) throw new WorkflowError(400, 'Vui lòng nhập lý do đồng ý thay thế tờ trình');
      item.fileUrl = proposal.fileUrl;
      item.fileName = proposal.fileName;
      item.fileType = proposal.fileType || '';
      item[historyField].push({ step: proposal.step, approver: user.name, username: user.username, action: 'FILE_PROPOSAL_ACCEPTED', comment, time: nowVN(), fileName: proposal.fileName, fileUrl: proposal.fileUrl });
      item[statusField] = 'PENDING';
      item[currentStepField] = 1;
      // LỖI ĐÃ VÁ (re-audit lần 10, mục 13/14, mức Thấp — "opinionResponses không được invalidate nhất
      // quán ở submitSubmissionDraft/RESOLVE_FILE_PROPOSAL"): tệp tờ trình vừa được THAY THẾ HẲN
      // (item.fileUrl mới) + gửi lại từ bước 1 — ý kiến đã góp trước đó (opinionResponses) là cho nội
      // dung tệp CŨ, không còn phản ánh đúng tệp MỚI. Cùng tinh thần editSubmissionDraft()
      // (lib/recordActions.js) đã dọn khi nội dung đổi, chỉ áp dụng ở nhánh "Đồng ý" (agree) vì nhánh
      // "Không đồng ý" bên dưới KHÔNG đổi file/không gửi lại ngay (về DRAFT, chưa có vòng duyệt mới).
      item.opinionResponses = [];
    } else {
      item[historyField].push({ step: proposal.step, approver: user.name, username: user.username, action: 'FILE_PROPOSAL_DECLINED', comment: comment || '', time: nowVN(), fileName: proposal.fileName, fileUrl: proposal.fileUrl });
      item[statusField] = 'DRAFT';
      item[currentStepField] = 0;
    }
    item.pendingFileProposal = null;
    return { item, transition: { type: 'RESOLVE_FILE_PROPOSAL', agree } };
  }

  if (action !== 'APPROVE' && action !== 'REJECT') throw new WorkflowError(400, `Hành động không hợp lệ: ${action}`);
  // paymentRequests (và bất kỳ module ẢO nào sau này khai disallowReject) — CHỈ hỗ trợ Duyệt, không có
  // khái niệm Từ chối hẳn qua engine này (xem chú thích ở MODULE_CONFIGS.paymentRequests phía trên).
  if (action === 'REJECT' && config.disallowReject) {
    throw new WorkflowError(400, 'Module này không hỗ trợ từ chối qua bước duyệt này');
  }
  if (action === 'REJECT' && !comment) throw new WorkflowError(400, 'Vui lòng nhập lý do từ chối');
  if (!canApproveStep(user, currentStepApprovers, item[historyField], currentStep)) {
    throw new WorkflowError(403, 'Bạn không có quyền xử lý ở bước hiện tại, hoặc đã xử lý bước này rồi');
  }
  assertNotSelfDecidingWorkflowItem(moduleKey, item, user);

  // Field phụ theo module (vd. CarReg: assignedDriver/assignedVehicleType/assignedPlate) — ghi cả
  // vào hồ sơ lẫn snapshot trong dòng lịch sử (khớp hiển thị "🚘 Phân công" theo từng bước ở client).
  // CarReg riêng: "Phần Dành Cho Phòng Hành Chính" (assignedDriverUsername/assignedVehicleType/
  // assignedPlate) CHỈ được ghi khi người duyệt là admin hoặc có perms.carDispatch ("Người Điều Hành
  // Xe") — người khác trong luồng duyệt vẫn Duyệt/Từ chối bình thường (canApproveStep ở trên đã cho
  // qua), nhưng KHÔNG được đụng tới 3 field này. Client đã tự ẩn mục này với người không có carDispatch
  // (xem openCarProcessModal() ở index.html) — chặn lại ở đây để không tin client tự gửi kèm dù giao
  // diện đã ẩn (vd DevTools sửa request tay): coi input carRegs.extraFields NHƯ KHÔNG CÓ, không lỗi cả
  // lượt duyệt (người này vẫn cần duyệt được bước của mình dù không có quyền điều hành xe).
  const isCarDispatcher = !!(user.perms?.admin || user.perms?.carDispatch);
  if (moduleKey === 'carRegs' && !isCarDispatcher) extraFields = undefined;

  const extraSnapshot = {};
  if (config.extraFields) {
    // Trim biển số ngay tại nguồn (đồng bộ với routes/workflow.js/reassignCarDispatch() — xem chú thích ở
    // đó) trước khi dùng cho kiểm tra trùng LẪN lưu vào item.assignedPlate qua vòng lặp config.extraFields
    // bên dưới, để không lệch giá trị đã trim dùng để khoá race với giá trị thật sự được lưu.
    if (moduleKey === 'carRegs' && extraFields && typeof extraFields.assignedPlate === 'string') {
      extraFields.assignedPlate = extraFields.assignedPlate.trim();
    }
    const newPlate = extraFields?.assignedPlate;
    if (moduleKey === 'carRegs' && newPlate && newPlate !== item.assignedPlate) {
      const conflict = findCarPlateConflict(existingCollection, item.id, newPlate, item.startTime, item.endTime);
      if (conflict) {
        // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Lỗi 409 trùng biển số/tài xế lộ mã phiếu xe phòng ban
        // khác"): KHÔNG nêu conflict.code trong thông báo — cùng lớp lỗi/cùng khuôn findMeetingConflict()
        // đã vá ở lib/createValidation.js (re-audit lần 4). Người đang duyệt/phân công phiếu NÀY có thể
        // hoàn toàn không có quyền xem phiếu đăng ký xe phòng ban KHÁC (canViewCarReg() ở
        // lib/recordViewScope.js gác riêng theo phòng ban/người tạo), nhưng check trùng biển số này đọc
        // TOÀN BỘ existingCollection không lọc quyền (đúng — phải biết mọi phiếu đang dùng biển số đó để
        // chặn trùng thật). Nêu mã phiếu cụ thể sẽ lộ sự tồn tại + mã hồ sơ của 1 phiếu xe phòng ban
        // khác cho người không có quyền xem nó.
        throw new WorkflowError(409, `Biển số "${newPlate}" đã được gán cho 1 chuyến khác trùng khung giờ này`);
      }
    }
    // Lái xe PHẢI là 1 tài khoản hệ thống có thật (không cho gõ tên tự do nữa) — để đúng tài khoản đó
    // vào được sub-tab "Lái Xe" tự xác nhận chuyến của mình (xem confirmCarDriverAssignment() ở
    // lib/recordActions.js). Server tự tra display name từ user thay vì tin bất kỳ tên nào client gửi
    // kèm, tránh lệch giữa assignedDriverUsername (dùng để so quyền xác nhận) và assignedDriver (chỉ
    // hiển thị) — 2 trường trước đây độc lập nhau khi assignedDriver còn là ô text tự do.
    if (moduleKey === 'carRegs' && extraFields?.assignedDriverUsername) {
      const driverUser = (users || []).find(u => u.username === extraFields.assignedDriverUsername && u.active !== false);
      if (!driverUser) throw new WorkflowError(400, 'Không tìm thấy tài khoản lái xe này (hoặc đã bị khoá)');
      if (driverUser.username !== item.assignedDriverUsername) {
        const driverConflict = findCarDriverConflict(existingCollection, item.id, driverUser.username, item.startTime, item.endTime);
        if (driverConflict) {
          // LỖI ĐÃ VÁ (re-audit lần 5, mức TB) — cùng lý do bỏ conflict.code ở findCarPlateConflict() ngay trên.
          throw new WorkflowError(409, `Tài xế "${driverUser.name}" đã được phân công cho 1 chuyến khác trùng khung giờ này`);
        }
      }
      item.assignedDriverUsername = driverUser.username;
      item.assignedDriver = driverUser.name;
      extraSnapshot.assignedDriverUsername = driverUser.username;
      extraSnapshot.assignedDriver = driverUser.name;
      // Đổi sang lái xe khác -> hủy xác nhận cũ (nếu phiếu này trước đó đã được lái xe khác xác nhận) vì
      // trách nhiệm chuyến đi đã chuyển sang người khác, không thể giữ "đã xác nhận" hộ người cũ.
      if (item.driverConfirmed) {
        item.driverConfirmed = false;
        item.driverConfirmedAt = null;
      }
    }
    // Đổi "Loại xe cụ thể" sang Taxi/không-Taxi -> dọn field "đối lập" (BKS cố định vs Hãng Taxi) để
    // không để sót dữ liệu cũ (VD đổi từ "Xe 5 chỗ" -> "Xe Taxi" mà vẫn còn assignedPlate cũ treo lại,
    // dễ gây hiểu nhầm/khoá nhầm biển số cũ ở findCarPlateConflict() cho phiếu khác). Đặt TRƯỚC vòng lặp
    // extraFields bên dưới để field vừa chọn (nếu client có gửi kèm) vẫn được set lại đúng ngay sau đó.
    // Mục 3 (yêu cầu nghiệp vụ 9/2026): chuyển sang Taxi thì xe không còn thuộc đội xe công ty nữa —
    // XOÁ LUÔN tài xế đã gán (trước đây chỉ dọn biển số, để sót tài xế cũ treo lại dù xe giờ là taxi
    // ngoài — mirror ĐÚNG lỗ hổng vừa vá ở reassignCarDispatch()/lib/recordActions.js).
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Trung bình): 2 field assignedVehicleType/
    // assignedTaxiCompany trước đây chỉ đi qua vòng lặp config.extraFields phía dưới (ghi NGUYÊN chuỗi
    // client gửi, không đối chiếu danh mục nào) — 1 request tự soạn gán được "Loại xe cụ thể" bịa/lệch
    // tên (VD "Xe Taxi " thừa dấu cách) khiến matchedType tra ra undefined: nhánh dọn field Taxi bên
    // dưới hiểu nhầm là xe đội nhà -> xoá mất assignedTaxiCompany, giữ nguyên biển số/tài xế cho 1 phiếu
    // đang mang tên loại xe không có thật; "Hãng Taxi" bịa thì hiển thị/in phiếu ra tên hãng không tồn
    // tại. Đối chiếu CẢ 2 với danh mục ngay tại đây (mirror đúng khuôn validate room theo
    // DB.meetingRooms ở lib/createValidation.js) — cùng kiểm tra này được lặp lại ở
    // reassignCarDispatch() (lib/recordActions.js) cho nhánh "Đổi tài xế-xe" sau duyệt.
    if (moduleKey === 'carRegs') {
      assertValidCarAssignmentCatalogs(extraFields, appData?.carVehicleTypes, appData?.carTaxiCompanies, WorkflowError);
    }
    if (moduleKey === 'carRegs' && extraFields?.assignedVehicleType && extraFields.assignedVehicleType !== item.assignedVehicleType) {
      const vehicleTypeList = Array.isArray(appData?.carVehicleTypes) ? appData.carVehicleTypes : [];
      const matchedType = vehicleTypeList.find(t => t.name === extraFields.assignedVehicleType);
      if (matchedType?.isTaxi) {
        item.assignedPlate = '';
        if (item.assignedDriverUsername || item.assignedDriver) {
          item.assignedDriverUsername = '';
          item.assignedDriver = '';
          extraSnapshot.assignedDriverUsername = '';
          extraSnapshot.assignedDriver = '';
          if (item.driverConfirmed) {
            item.driverConfirmed = false;
            item.driverConfirmedAt = null;
          }
        }
      } else {
        item.assignedTaxiCompany = '';
      }
    }
    for (const f of config.extraFields) {
      if (extraFields && extraFields[f]) {
        item[f] = extraFields[f];
        extraSnapshot[f] = extraFields[f];
      }
    }
  }

  // Kỹ Thuật Xác Nhận (officeReqs/SUA_CHUA, 11/2026) — bước isTechStep (xem insertOfficeFixTechStep() ở
  // trên) bắt buộc điền ĐỦ form đánh giá kỹ thuật TRƯỚC khi Duyệt (REJECT vẫn dùng nhánh "Từ chối"
  // thường ở dưới, chỉ cần lý do như mọi bước khác — không có khái niệm "đánh giá" riêng cho từ chối).
  // KHÔNG dùng chung vòng lặp config.extraFields ở trên (officeReqs không khai config.extraFields):
  // vòng lặp đó chỉ COPY giá trị truthy, không đủ để BẮT BUỘC có mặt (techEstimatedCost = 0 vẫn là giá
  // trị hợp lệ dù falsy) và không validate enum/kiểu dữ liệu.
  if (moduleKey === 'officeReqs' && action === 'APPROVE' && steps[currentStep - 1]?.isTechStep) {
    const condition = String(extraFields?.techCondition || '').trim();
    const proposedPlan = String(extraFields?.techProposedPlan || '').trim();
    const severityLevel = extraFields?.techSeverityLevel;
    const estimatedCost = Number(extraFields?.techEstimatedCost);
    if (!condition) throw new WorkflowError(400, 'Vui lòng nhập Hiện Trạng / Kết Quả Kiểm Tra');
    if (!['LOW', 'MEDIUM', 'HIGH'].includes(severityLevel)) throw new WorkflowError(400, 'Vui lòng chọn Mức Độ Hư Hỏng');
    if (!proposedPlan) throw new WorkflowError(400, 'Vui lòng nhập Phương Án Đề Xuất');
    if (!Number.isFinite(estimatedCost) || estimatedCost < 0) throw new WorkflowError(400, 'Chi Phí Dự Kiến Sau Khảo Sát không hợp lệ');
    const photos = Array.isArray(extraFields?.techAssessmentFileUrls) ? extraFields.techAssessmentFileUrls : [];
    photos.forEach((u, idx) => assertUploadedFileUrl(u, `Ảnh/tài liệu hiện trường kỹ thuật #${idx + 1}`));
    item.techCondition = condition;
    item.techSeverityLevel = severityLevel;
    item.techProposedPlan = proposedPlan;
    item.techEstimatedCost = estimatedCost;
    item.techAssessmentFileUrls = photos;
    extraSnapshot.techCondition = condition;
    extraSnapshot.techSeverityLevel = severityLevel;
    extraSnapshot.techProposedPlan = proposedPlan;
    extraSnapshot.techEstimatedCost = estimatedCost;
  }

  if (action === 'REJECT') {
    item[statusField] = 'REJECTED';
    item[historyField].push({
      step: currentStep, stepName, approver: user.name, username: user.username,
      action: 'REJECTED', comment, time: nowVN(), ...extraSnapshot
    });
    return { item, transition: { type: 'REJECTED' } };
  }

  // APPROVE
  // Quyết định của người dùng (11/2026): đã bỏ bypass admin ở canApproveStep()/isStepApprovalComplete()
  // (đầu file) — admin chỉ ký được khi THẬT SỰ có tên trong approvers[bước]. Vì vậy cờ adminOverride
  // (trước đây gắn vào history khi admin "ghi đè" bước nhiều người ký chưa ký đủ) không còn ý nghĩa:
  // nếu admin có tên hợp lệ ở bước, lượt ký của admin giống hệt lượt ký của bất kỳ approver khác (có
  // thể là PARTIAL_APPROVE bình thường nếu còn người đồng duyệt chưa ký) — không có gì để "override"
  // nữa, nên không gắn cờ riêng cho admin (nhất quán với người dùng thường, vốn không bao giờ có cờ
  // này).
  const approvalTime = nowVN();
  const approvalHash = computeApprovalContentHash(item, historyField, currentStep, user.username, approvalTime);
  item[historyField].push({
    step: currentStep, stepName, approver: user.name, username: user.username,
    action: 'APPROVED', comment, time: approvalTime, hash: approvalHash, ...extraSnapshot
  });

  // steps[currentStep-1]?.anyApprover — gắn sẵn từ flatWorkflowConfigToSteps() (Phase 1: docs/carRegs/
  // officeReqs/vppRegistrations/contractsSignedFile/itPriceApprovals RETAIL/budgetEntries/paymentRequests
  // — xem WF_MODULE_CONFIG.supportsAnyApprover ở module-workflow.js cho danh sách module ĐÃ hỗ trợ tuỳ
  // chọn này qua UI). Module khác (submissions/contracts gốc — snapshot effectiveSteps,
  // operationOrders/itPriceApprovals WHOLESALE — mixed-approval rule riêng) hiện CHƯA gắn field này vào
  // steps -> luôn undefined -> isStepApprovalComplete() tự rơi về ĐÚNG hành vi ĐỒNG PHÊ DUYỆT cũ, không
  // đổi gì cho các module đó.
  if (!isStepApprovalComplete(user, currentStepApprovers, item[historyField], currentStep, steps[currentStep - 1]?.anyApprover)) {
    return { item, transition: { type: 'PARTIAL_APPROVE', stepApprovers: currentStepApprovers } };
  }

  if (currentStep < steps.length) {
    item[currentStepField] = currentStep + 1;
    item[statusField] = 'PENDING';
    const nextApprovers = approvers?.[item[currentStepField]] || [];
    return {
      item,
      transition: {
        type: 'ADVANCED', stepApprovers: currentStepApprovers,
        nextStep: item[currentStepField], nextStepName: steps[item[currentStepField] - 1]?.name || '',
        nextApprovers
      }
    };
  }

  item[statusField] = 'APPROVED';
  // officeReqs (Mua Bán/Sửa Chữa/Đầu Tư, sub-module "Tổng Hợp") duyệt xong bước cuối -> mặc định
  // "Chưa thanh toán", khớp đúng paymentStatus gán ở lib/createValidation.js cho hợp đồng — cùng 1 mô
  // hình thanh toán, chỉ officeReqs mới cần field này (docs/submissions/carRegs không có luồng thanh
  // toán, không gán để tránh field thừa; hợp đồng đã tự gán paymentStatus lúc TẠO hồ sơ, xem
  // lib/createValidation.js, không cần gán lại ở đây cho cả 2 module key contracts/contractsSignedFile).
  if (moduleKey === 'officeReqs') item.paymentStatus = 'CHUA_THANH_TOAN';
  // itPriceApprovals: chụp lại ĐÚNG tệp giá đang là mới nhất tại thời điểm duyệt xong bước cuối —
  // KHÔNG thể suy ra "tệp đã duyệt" bằng cách lấy phần tử cuối của item.files[] về sau, vì IT vẫn có thể
  // tiếp tục yêu cầu bổ sung SAU KHI đã duyệt (trước lúc áp giá thật, xem requestPriceInfoFromIt() ở
  // lib/recordActions.js) khiến files[] phình thêm — phải chốt id ngay tại đây mới chính xác tuyệt đối.
  if (moduleKey === 'itPriceApprovals' && Array.isArray(item.files) && item.files.length) {
    item.approvedFileId = item.files[item.files.length - 1].id;
  }
  // operationOrders (đợt "Báo Cáo + Nhập Hàng") — TỪNG tự động sang thêm 1 giai đoạn "Chờ nhập hàng"
  // (AWAITING_RECEIPT) sau khi duyệt xong bước cuối, chờ người phụ trách xác nhận NHẬP HÀNG (RECEIVED)
  // hoặc HỦY NHẬP (RECEIPT_CANCELLED) qua route riêng POST /api/records/operationOrders/:id/receive-goods
  // |cancel-receipt (routes/records.js + lib/recordActions.js receiveOperationOrderGoods()/
  // cancelOperationOrderReceipt()). Hồ sơ CŨ đã ở APPROVED trước đợt đó từng được di trú 1 lần sang
  // AWAITING_RECEIPT bởi migrateApprovedOperationOrdersToAwaitingReceipt() (seedDefaults.js, giữ nguyên,
  // không đụng vào — chỉ là script migrate 1 lần cho dữ liệu cũ thời điểm đó).
  // TẠM VÔ HIỆU HOÁ (theo yêu cầu người dùng, đợt tiếp nối "Phiếu Phê Duyệt" operationOrders): người dùng
  // muốn quy trình dừng hẳn ở "Đã phê duyệt", không tự chuyển "Chờ nhập hàng" nữa — 2 nút Nhập Hàng/Hủy
  // Nhập cũng đã ẩn khỏi UI (sub-tab "🧾 Duyệt Nhập/Hủy Đơn Hàng" ẩn ở module-vanhanh.js). Đây là tạm dừng
  // tính năng, KHÔNG xoá hẳn — người dùng nói rõ "nếu cần tôi sẽ báo sau" — nên chỉ bỏ đúng 1 dòng gán
  // status bên dưới, giữ nguyên code route/hàm receive-goods/cancel-receipt + toàn bộ phần hiển thị dữ
  // liệu LỊCH SỬ (badge/báo cáo) của 3 trạng thái AWAITING_RECEIPT/RECEIVED/RECEIPT_CANCELLED, để bật lại
  // dễ dàng chỉ bằng cách thêm lại dòng `item.status = 'AWAITING_RECEIPT';` nếu sau này được yêu cầu.
  // approvedAt (ISO, khác history[].time dạng vi-VN không tiện sort/group) vẫn giữ — dùng để nhóm "Giá trị
  // đã duyệt theo tháng" ở tab Báo Cáo (module-vanhanh.js renderOperationOrderReport()), không liên quan
  // gì tới luồng nhập/hủy hàng đã tạm tắt.
  if (moduleKey === 'operationOrders') {
    item.approvedAt = new Date().toISOString();
  }
  // paymentRequests — giữ lại đúng 3 field approvedBy/approvedByName/approvedAt mà approvePaymentRequest()
  // (quyền phẳng CŨ, đã bị xoá khỏi lib/recordActions.js) từng gán, vì client vẫn đọc lại chúng ở "Đã xử
  // lý" của Hộp Thư Duyệt Tổng Hợp (core-approvalhub.js: pr.approvedBy === user.username). Trong chuỗi
  // nhiều bước, đây là người duyệt bước CUỐI (người hoàn tất toàn bộ chuỗi) — cùng ý nghĩa "người duyệt
  // xong" như các module 1 bước khác.
  if (moduleKey === 'paymentRequests') {
    item.approvedBy = user.username;
    item.approvedByName = user.name;
    item.approvedAt = nowVN();
  }
  return { item, transition: { type: 'COMPLETED' } };
}

// Danh sách người duyệt THẬT đã resolve của ĐÚNG 1 bước, theo cùng cấu hình mà applyWorkflowAction()
// dùng (config.resolveWfConfig của module đó) — dùng để kiểm TRƯỚC "bước này có ai duyệt được không"
// mà không phải thực hiện hành động nào. Hiện dùng ở submitPaymentRequest() (lib/recordActions.js) để
// chặn gửi đề nghị vào ngõ cụt khi paymentDeptWorkflows của phòng ban chưa được admin cấu hình.
function resolveWorkflowStepApprovers(moduleKey, item, appData, step) {
  const config = MODULE_CONFIGS[moduleKey];
  if (!config) return [];
  const { approvers } = config.resolveWfConfig(item, appData || {});
  return approvers?.[step] || [];
}

// Kiểm TOÀN BỘ các bước của 1 quy trình (không chỉ bước đang xét) xem có bước nào KHÔNG có ít nhất 1
// approver HỢP LỆ hay không — dùng để CHẶN gửi/tạo mới TRƯỚC khi hồ sơ rơi vào ngõ cụt PENDING vô thời
// hạn ở BẤT KỲ bước nào (không đợi duyệt xong bước trước mới phát hiện bước sau trống). "Hợp lệ" nghĩa
// là username có trong danh sách approvers[bước] (resolveWfConfig() của module đó, giống hệt
// applyWorkflowAction() dùng), tài khoản đó CÒN TỒN TẠI, VÀ chưa bị khoá tài khoản/nghỉ việc (active !==
// false) — LỖI ĐÃ VÁ ở đây: resolveWorkflowStepApprovers() ở trên (dùng cho guard CŨ của paymentRequests)
// không hề lọc active, nên 1 approver PEOPLE-mode chọn tay rồi bị khoá tài khoản sau đó vẫn coi là "đã
// cấu hình" dù thực tế không ai duyệt được (applyWorkflowAction() MỚI là nơi lọc active thật, xem chú
// thích "LỖI ĐÃ VÁ" ở applyWorkflowAction() phía trên — hàm này mirror đúng cách lọc đó để kiểm TRƯỚC,
// không đợi tới lúc duyệt mới phát hiện).
//
// LỖI ĐÃ VÁ LẦN 2 (11/2026, theo yêu cầu người dùng): trước đây `!u || u.active !== false` coi 1 username
// KHÔNG CÒN TỒN TẠI trong appData.users (tài khoản đã bị XOÁ HẲN, khác hẳn chỉ khoá/active:false) là
// "hợp lệ" (nhánh `!u` cho qua) — không nhất quán với applyWorkflowAction() (isActiveUsername() ở trên,
// line ~305, dùng `.some(u => u.username === username && u.active !== false)` — tự động false nếu không
// tìm thấy user nào khớp, tức tài khoản bị xoá ĐÃ được xử lý đúng ở tầng xử lý duyệt thật, chỉ riêng hàm
// kiểm TRƯỚC này bị sót). Nay bắt buộc phải TÌM THẤY user VÀ active !== false mới tính là hợp lệ — tài
// khoản bị xoá hẳn giờ bị chặn giống hệt tài khoản bị khoá, nhất quán với applyWorkflowAction().
//
// Trả về {order, name} của bước ĐẦU TIÊN thiếu, hoặc null nếu mọi bước đều ổn — KHÔNG throw, để caller tự
// quyết định thông điệp/hành vi theo đúng module (xem routes/create.js, lib/recordActions.js::submitPaymentRequest()).
function findMissingApproverStep(moduleKey, item, appData) {
  const config = MODULE_CONFIGS[moduleKey];
  if (!config) return null;
  const { steps, approvers } = config.resolveWfConfig(item, appData || {});
  const activeByUsername = new Map((appData?.users || []).filter(u => u && u.username).map(u => [u.username, u]));
  for (const step of (steps || [])) {
    const raw = approvers?.[step.order] || [];
    const valid = raw.filter(username => {
      const u = activeByUsername.get(username);
      return !!u && u.active !== false;
    });
    if (!valid.length) return { order: step.order, name: step.name || `Bước ${step.order}` };
  }
  return null;
}

module.exports = {
  MODULE_CONFIGS,
  OFFICE_FIX_TECH_TYPE_PERM,
  OFFICE_SUBTYPE_TO_DBKEY,
  // SUBMISSION_TYPES/OPERATION_ORDER_*_TIERS (11/2026, audit "Lỗ Hổng Phê Duyệt") — export THÊM (không
  // đổi gì ở trên) để lib/workflowApproverAudit.js tổng hợp tổ hợp cần quét (loại Văn Bản Trình/mức giá
  // trị Đặt Hàng) mà KHÔNG phải tự chép lại 1 bản riêng dễ lệch dữ liệu khi sau này sửa ở đây.
  SUBMISSION_TYPES,
  OPERATION_ORDER_STORE_TIERS,
  OPERATION_ORDER_HO_TIERS,
  // DEPT_OR_TIER_WORKFLOW_MAP_KEYS/NESTED_DEPT_WORKFLOW_MAP_KEYS (11/2026, "Audit Người Dùng" —
  // canBeApprover dư thừa) — export THÊM để lib/userAccountAudit.js liệt kê đúng mọi map cấu hình duyệt
  // cần quét usernames/position-pair, không tự chép lại 1 bản riêng dễ lệch khi sau này thêm module.
  DEPT_OR_TIER_WORKFLOW_MAP_KEYS,
  NESTED_DEPT_WORKFLOW_MAP_KEYS,
  resolveWorkflowStepApprovers,
  findMissingApproverStep,
  WorkflowError,
  applyWorkflowAction,
  assertNotSelfDecidingWorkflowItem,
  canApproveStep,
  isStepApprovalComplete,
  resolveStepApproverUsernames,
  flatWorkflowConfigToSteps,
  resolveSubmissionWorkflow,
  resolveContractApprovalWorkflow,
  resolveContractManageWorkflow,
  resolveItPriceDeptWorkflowConfig,
  resolveItPriceTierWorkflowConfig,
  resolveOperationOrderWorkflow,
  resolveOperationOrderStoreMixedApprovers,
  resolveItPriceWholesaleStoreMixedApprovers,
  // Export cho tests + reuse ở nơi khác nếu cần đọc lại đúng luật "Nhóm Phê Duyệt Cuối" append vào cuối
  // quy trình gốc (xem defaults.js extraApprovalGroups/extraApprovalLevels).
  appendExtraApprovalLayers,
  findCarPlateConflict,
  findCarDriverConflict,
  assertValidCarAssignmentCatalogs,
  computeOperationOrderAmount,
  computeOperationOrderTier,
  OPERATION_ORDER_STORE_TIERS,
  OPERATION_ORDER_HO_TIERS,
  assertDeptOrTierWorkflowMapShape,
  assertPlainObjectArrayShape,
  assertPlainObjectShape,
  assertPlainArrayShape,
  assertFormTemplatesShape
};
