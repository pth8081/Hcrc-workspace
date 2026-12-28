// lib/checklist.js — Module "Checklist Đánh Giá Siêu Thị" (module TOP-LEVEL riêng, đã chốt với người
// dùng qua trao đổi thiết kế — KHÔNG nhét vào Vận Hành). Kiến trúc dữ liệu là JSON-blob 2 collection
// (checklistTemplates/checklistSubmissions, MIGRATED_COLLECTIONS — xem lib/recordStore.js), KHÔNG
// dùng bảng SQL quan hệ riêng như tài liệu thiết kế gốc đề xuất (tài liệu đó viết cho 1 kiến trúc khác
// hẳn hệ thống này — Employees/PositionAssignments/OrgNodes/WorkLocationCode không tồn tại ở đây).
//
// 2 loại checklist, cơ chế gán siêu thị HOÀN TOÀN khác nhau:
//   - STORE_SELF: nhân viên siêu thị tự đánh giá — storeCode LUÔN suy ra từ user.dept khi
//     user.posType === 'STORE' (TUYỆT ĐỐI không tin storeCode client tự gửi lên, xem resolveStoreCodeForSubmission()).
//     Người KHÔNG có siêu thị gắn sẵn (HO) vẫn thực hiện được nếu có quyền checklistExecute VÀ được gán
//     phạm vi checklistExecuteScope ({all,depts} — "depts" ở đây là mảng TÊN SIÊU THỊ cụ thể, PHẢI tự
//     chọn 1 siêu thị trong phạm vi đó, giống hẳn cơ chế CONTROL_AUDIT bên dưới — 11/2026, yêu cầu người
//     dùng "làm gọn lại phân quyền Checklist").
//   - CONTROL_AUDIT: nhân viên Kiểm soát đánh giá — PHẢI tự chọn storeCode. Từ 11/2026, nhánh này CHỈ
//     còn dùng cho mẫu ATVSTP (template.isAtvstp===true) — xem isAtvstpTemplate() — gác bởi quyền PHẲNG
//     checklistAtvstpExecute (KHÔNG còn phạm vi theo siêu thị riêng — "ai được chọn sẽ thực hiện TẤT CẢ
//     siêu thị", đã làm gọn, không cần {all,depts} như checklistAuditScope cũ).
//
// LÀM GỌN PHÂN QUYỀN (11/2026, yêu cầu người dùng — xem CLAUDE.md/VERSION.md v24.76): bỏ hẳn
// checklistTemplateManage (tạo/sửa/nhân bản/kích hoạt/xoá mẫu giờ CHỈ ADMIN, màn "🛠️ Cấu Hình Checklist"
// đã dời sang Hệ Thống → Cấu Hình Nghiệp Vụ — xem public/js/module-admin-checklistconfig.js), bỏ hẳn
// checklistAuditScope/checklistReportViewScope/checklistStoreSelfExecute(Scope) cũ, CHỈ còn ĐÚNG 4 quyền
// phẳng cho người dùng thường, chia theo "Checklist Thường" (mọi mẫu KHÔNG đánh dấu ATVSTP) và "ATVSTP"
// (template.isAtvstp===true — cờ ĐỘC LẬP do admin tự đánh dấu khi tạo/sửa mẫu Kiểm Soát trong màn Cấu
// Hình, KHÔNG suy tự động theo templateType/templateKind, xem assertTemplateCoreFields()):
//   - checklistExecute (boolean) + checklistExecuteScope ({all,depts} — depts = TÊN SIÊU THỊ): thực hiện
//     mẫu "Checklist Thường" (STORE_SELF). Mặc định (có checklistExecute + user.posType==='STORE' +
//     user.dept) CHỈ thực hiện được đúng siêu thị mình, KHÔNG cần chọn gì thêm. Người KHÔNG gắn siêu thị
//     (không phải posType STORE) PHẢI thêm checklistExecuteScope (all hoặc 1 danh sách siêu thị cụ thể)
//     mới thực hiện được, và phải tự CHỌN đúng 1 siêu thị trong phạm vi đó mỗi lần bắt đầu bài.
//   - checklistReportView (boolean, PHẲNG — không còn phạm vi theo mẫu): xem báo cáo "Checklist Thường"
//     (sub-tab "📋 Checklist Siêu Thị/Cửa Hàng") của TẤT CẢ siêu thị. KHÔNG cần quyền này để tự xem bài
//     mình đã nộp hoặc (nếu posType STORE) xem bài đã nộp (không phải DRAFT) của ĐÚNG siêu thị mình — 2
//     lớp xem đó LUÔN có sẵn độc lập (xem canViewChecklistSubmission(), lib/recordViewScope.js).
//   - checklistAtvstpExecute (boolean, PHẲNG): thực hiện mẫu ATVSTP (CONTROL_AUDIT, isAtvstp===true) cho
//     TẤT CẢ siêu thị — không cần/không có phạm vi theo siêu thị riêng.
//   - checklistAtvstpReportView (boolean, PHẲNG): xem Dashboard "🥗 Đánh Giá VSATTP" của TẤT CẢ siêu thị.
// "depts" trong checklistExecuteScope tiếp tục dùng ĐÚNG tên field đó (không đổi sang "stores") để
// mergeGroupsBasePerms()/mergeGroupsBasePermsServer() tự union đúng theo cơ chế field-name "depts" sẵn
// có — 2 hàm đó hardcode nhận diện theo TÊN field, không theo ý nghĩa.
'use strict';

const { HttpError } = require('./httpErrors');

const TEMPLATE_TYPES = new Set(['STORE_SELF', 'CONTROL_AUDIT']);
const TEMPLATE_STATUSES = new Set(['DRAFT', 'ACTIVE', 'ARCHIVED']);
const QUESTION_TYPES = new Set(['SINGLE_CHOICE', 'MULTIPLE_CHOICE']);
// v20.9 — chế độ chấm điểm cấp TEMPLATE (yêu cầu người dùng: "nếu checklist chỉ kiểm tra đạt hoặc chưa
// đạt thì ẩn chấm điểm đi"). SCORED (mặc định, khớp hành vi mọi template cũ trước v20.9 — field vắng mặt
// trên bản ghi cũ tự coi là SCORED, xem chỗ đọc `template.scoringMode` bên dưới) — chấm điểm/% như cũ.
// PASS_FAIL_ONLY — KHÔNG chấm điểm/%, kết quả Đạt/Không đạt suy từ việc mọi câu trả lời đã chọn có phải
// đáp án "Đạt" hay không (isPassing), độc lập hẳn con số. maxScore/scoreValue vẫn được LƯU (ép về 0 ở
// validateChecklistQuestions() bên dưới — server không tin nguyên payload dù client đã ẩn ô nhập) để giữ
// nguyên hình dạng dữ liệu, tránh phải viết 2 nhánh xử lý khác nhau ở nơi khác.
const SCORING_MODES = new Set(['SCORED', 'PASS_FAIL_ONLY']);
// v21.0 — 2 LOẠI MẪU checklist hoàn toàn khác cấu trúc dữ liệu/cách chấm (yêu cầu người dùng: gửi kèm
// file "Báo cáo Checklist VSATTP" làm mẫu thứ 2, tách riêng với mẫu Câu Hỏi & Đáp Án đang có, chọn loại
// NGAY LÚC TẠO — không đổi được sau khi tạo, xem assertTemplateCoreFields()):
//   - QA (mặc định — mọi template tạo trước v21.0 không có field này tự coi là QA) — mô hình ĐANG CÓ:
//     câu hỏi + nhiều lựa chọn, mỗi lựa chọn tự mang điểm riêng (validateChecklistQuestions() ở trên).
//   - DEDUCTION (mới) — mô hình "trừ điểm theo hạng mục" theo đúng file VSATTP người dùng gửi: cây phân
//     cấp Hạng mục lớn (có điểm tối đa) -> Hạng mục con (điểm tối đa RIÊNG, tuỳ chọn — không đặt thì dùng
//     chung trần của hạng mục lớn) -> nhiều dòng Tiêu chí vi phạm cụ thể (mỗi tiêu chí có "Điểm trừ/1 lần
//     vi phạm" CHỈ mang tính THAM KHẢO hiển thị cho người kiểm tra, không ép buộc — người kiểm tra tự
//     nhập số điểm trừ THỰC TẾ lúc làm bài, vì 1 tiêu chí có thể vi phạm nhiều lần/nhiều vị trí khác
//     nhau trong 1 lượt kiểm tra, xem sanitizeChecklistDeductions()/computeDeductionScoring() bên dưới).
//     KHÔNG có khái niệm "câu bắt buộc"/"ảnh minh chứng bắt buộc"/scoringMode (luôn tính điểm số, không
//     có chế độ chỉ Đạt/Chưa đạt — bản chất mô hình này là ĐO MỨC ĐỘ tuân thủ, không phải nhị phân) —
//     quyết định đã chốt với người dùng qua trao đổi thiết kế.
const TEMPLATE_KINDS = new Set(['QA', 'DEDUCTION']);

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

// ===================== Phân quyền (phẳng, làm gọn 11/2026) =====================
// canManageChecklistTemplates(): CHỈ ADMIN — tạo/sửa/nhân bản/kích hoạt/xoá mẫu checklist đã dời hẳn
// sang màn "🛠️ Cấu Hình Checklist" (Hệ Thống → Cấu Hình Nghiệp Vụ), không còn quyền riêng
// checklistTemplateManage cấp cho non-admin. Giữ TÊN HÀM cũ (không đổi tên) vì vẫn còn nhiều nơi gọi
// đúng ngữ nghĩa "ai được quản lý mẫu" (bypass xem mọi trạng thái template, v.v.) — chỉ đổi NỘI DUNG.
function canManageChecklistTemplates(user) {
  return !!user?.perms?.admin;
}
// isAtvstpTemplate(): cờ ĐỘC LẬP template.isAtvstp (admin tự đánh dấu khi tạo/sửa mẫu Kiểm Soát trong
// màn Cấu Hình — KHÔNG suy tự động theo templateType/templateKind, xem assertTemplateCoreFields()) —
// CHỈ có ý nghĩa với templateType CONTROL_AUDIT (STORE_SELF luôn là "Checklist Thường", ép isAtvstp về
// false ngay ở assertTemplateCoreFields() dù payload gửi gì).
function isAtvstpTemplate(t) {
  return !!(t && t.templateType === 'CONTROL_AUDIT' && t.isAtvstp === true);
}
// Quyền BÁO CÁO — PHẲNG, không còn phạm vi theo mẫu (checklistReportViewScope cũ đã bỏ, yêu cầu người
// dùng "làm gọn"): checklistReportView xem Dashboard/bảng "Checklist Thường" của MỌI siêu thị,
// checklistAtvstpReportView xem Dashboard "🥗 Đánh Giá VSATTP" của MỌI siêu thị — 2 quyền TÁCH RIÊNG,
// không còn 1 cờ chung `checklistReportView` gác cả 2 sub-tab như trước 11/2026.
function canViewChecklistReportsGeneral(user) {
  return !!(user?.perms?.admin || user?.perms?.checklistReportView);
}
// LEGACY FALLBACK (11/2026, đúng khuôn isApproverForOperationOrderReceipt()/lib/recordActions.js —
// field MỚI checklistAtvstpReportView chưa từng tồn tại trước đợt này, nên tài khoản CHƯA được admin mở
// lại form lưu qua UI mới sẽ luôn đọc undefined/false ở đây dù trước đó checklistReportView=true từng
// cho xem ĐỦ CẢ 2 loại báo cáo (không phân biệt Thường/VSATTP trước 10/2026, hoặc có scope nhưng để
// {all:true}/chưa từng lưu scope — xem comment lịch sử ở defaultNewUserPerms() phía client). Để KHÔNG
// âm thầm khoá quyền đang có ngay khi merge (trước khi admin kịp rà lại Ma Trận Phân Quyền), fallback
// đúng 1 lần: checklistReportView=true VÀ (chưa từng lưu checklistReportViewScope, HOẶC đã lưu nhưng để
// {all:true}) -> vẫn coi là có quyền ATVSTP report cũ. KHÔNG fallback khi scope cũ đã bị giới hạn tường
// minh (all:false có depts cụ thể) — trường hợp đó admin đã chủ động dùng UI mới, cần tự rà lại.
function canViewChecklistReportsAtvstp(user) {
  if (user?.perms?.admin) return true;
  if (user?.perms?.checklistAtvstpReportView) return true;
  const oldScope = user?.perms?.checklistReportViewScope;
  if (user?.perms?.checklistReportView && (!oldScope || oldScope.all)) return true;
  return false;
}
// canViewChecklistReports(): "có xem được tab Báo Cáo nói chung hay không" (OR của 2 quyền trên) — dùng
// để gác hiện/ẩn CẢ tab 📊 Báo Cáo; sub-tab GENERAL/VSATTP bên trong tự gác riêng theo đúng 1 trong 2
// hàm ở trên.
function canViewChecklistReports(user) {
  return canViewChecklistReportsGeneral(user) || canViewChecklistReportsAtvstp(user);
}
// canViewChecklistReportForTemplate(): quyền xem báo cáo của ĐÚNG 1 mẫu cụ thể — route theo đúng nhóm
// Thường/ATVSTP của mẫu đó (không còn phạm vi theo templateId như checklistReportViewScope cũ).
function canViewChecklistReportForTemplate(user, template) {
  if (user?.perms?.admin) return true;
  return isAtvstpTemplate(template) ? canViewChecklistReportsAtvstp(user) : canViewChecklistReportsGeneral(user);
}
// Quyền THỰC HIỆN "Checklist Thường" (STORE_SELF) — checklistExecute PHẢI được admin cấp tường minh
// (không tự động theo posType, giữ nguyên nguyên tắc đã chốt 9/2026). checklistExecuteScope {all,depts}
// (depts = TÊN SIÊU THỊ) CHỈ cần/được xét tới khi user KHÔNG có siêu thị gắn sẵn (không phải
// posType==='STORE' hoặc thiếu dept) — người CÓ siêu thị gắn sẵn luôn mặc định chỉ làm đúng siêu thị đó,
// không bị ảnh hưởng bởi field này (xem resolveStoreCodeForSubmission()).
function hasHomeStore(user) {
  return !!(user && user.posType === 'STORE' && user.dept);
}
// LEGACY FALLBACK (11/2026): field checklistExecute MỚI hoàn toàn thay thế checklistStoreSelfExecute cũ
// (cùng ngữ nghĩa — gác việc LÀM "Checklist Thường"/Tự Đánh Giá) — fallback khi field mới CHƯA từng
// được lưu (undefined) để không âm thầm khoá quyền của tài khoản chưa được admin mở lại form.
function canExecuteChecklistGeneral(user) {
  if (user?.perms?.admin) return true;
  if (user?.perms?.checklistExecute !== undefined) return !!user.perms.checklistExecute;
  return !!user?.perms?.checklistStoreSelfExecute;
}
function getChecklistExecuteScope(user) {
  return user?.perms?.checklistExecuteScope || { all: false, depts: [] };
}
// Quyền THỰC HIỆN ATVSTP (CONTROL_AUDIT, isAtvstpTemplate()===true) — PHẲNG, "ai được chọn thì thực
// hiện TẤT CẢ siêu thị" (đã bỏ hẳn phạm vi theo siêu thị riêng của checklistAuditScope cũ). LEGACY
// FALLBACK: field checklistAtvstpExecute MỚI chưa từng tồn tại trước đợt này — tài khoản CHƯA được admin
// mở lại form lưu qua UI mới thì suy từ checklistAuditScope cũ (có all HOẶC có ít nhất 1 siêu thị trong
// depts -> coi là có quyền, nay ÁP DỤNG CHO TẤT CẢ siêu thị theo đúng mô hình mới, không còn giữ scope).
function canExecuteChecklistAtvstp(user) {
  if (user?.perms?.admin) return true;
  if (user?.perms?.checklistAtvstpExecute) return true;
  const oldScope = user?.perms?.checklistAuditScope;
  return !!(oldScope?.all || (oldScope?.depts || []).length);
}
function hasAnyChecklistPerm(user) {
  return !!(user?.perms?.admin || canExecuteChecklistGeneral(user) || canExecuteChecklistAtvstp(user) || canViewChecklistReportsGeneral(user) || canViewChecklistReportsAtvstp(user));
}
// Nhân viên siêu thị không có quyền checklist nào vẫn vào được để xem kết quả của siêu thị mình, chỉ xem (v33.28).
function canAccessChecklistModule(user) {
  return !!user && (hasAnyChecklistPerm(user) || (user.posType === 'STORE' && !!user.dept));
}

// ===================== Validate Template (tạo mới/sửa khi còn DRAFT) =====================
// Mirror ĐÚNG khuôn createValidation.js::trainingTests (câu hỏi + lựa chọn nhúng thẳng trong template,
// không phải bảng quan hệ riêng) — chỉ khác: mỗi lựa chọn có thêm scoreValue/isPassing/isCriticalFail
// (thay vì correctOptionIds), và mỗi câu hỏi có thêm showIfOptionId (điều kiện hiển thị phân nhánh).
// scoringMode ('SCORED'/'PASS_FAIL_ONLY', xem SCORING_MODES) — PASS_FAIL_ONLY ép cứng maxScore/scoreValue
// về 0 ở SERVER (bỏ qua hoàn toàn con số client gửi lên, kể cả khi ai đó bỏ qua UI gọi thẳng route) —
// chỉ isPassing/isCriticalFail còn ý nghĩa trong chế độ này.
function validateChecklistQuestions(rawQuestions, scoringMode) {
  const passFailOnly = scoringMode === 'PASS_FAIL_ONLY';
  const list = Array.isArray(rawQuestions) ? rawQuestions : [];
  if (!list.length) throw new HttpError(400, 'Checklist cần ít nhất 1 câu hỏi');
  if (list.length > 200) throw new HttpError(400, 'Checklist tối đa 200 câu hỏi');

  // optionId ĐÁNH SỐ TOÀN CỤC xuyên suốt cả checklist (KHÔNG reset về 1 ở mỗi câu hỏi) — mirror đúng
  // "OptionId INT IDENTITY" của tài liệu thiết kế gốc (khoá tăng dần toàn bảng, không lặp lại giữa các
  // câu hỏi khác nhau). Bắt buộc phải làm vậy vì showIfOptionId chỉ mang 1 số nguyên — nếu optionId
  // reset về 1 ở mỗi câu hỏi (như đánh số cục bộ trainingTests.correctOptionIds), 1 con số duy nhất sẽ
  // KHÔNG xác định được rõ ràng "lựa chọn nào của câu hỏi nào" (câu 1 lựa chọn 1 và câu 5 lựa chọn 1 sẽ
  // cùng mang optionId=1) — showIfOptionId sẽ trỏ mơ hồ, có thể vô tình khớp SAI câu hỏi.
  let nextOptionId = 1;
  const questions = list.map((q, i) => {
    const text = String(q?.text || '').trim();
    if (!text) throw new HttpError(400, `Câu hỏi số ${i + 1} thiếu nội dung`);
    const type = QUESTION_TYPES.has(q?.type) ? q.type : 'SINGLE_CHOICE';
    // maxScore — cho phép SỐ ÂM (yêu cầu người dùng: "trừ điểm mỗi câu chưa đáp ứng yêu cầu vàng") ở cấp
    // LỰA CHỌN (scoreValue bên dưới, xem computeChecklistScoring() chặn sàn tổng điểm ở 0 khi cộng dồn)
    // — maxScore CẤP CÂU HỎI vẫn giữ nguyên >=0 (đây là "trần điểm tối đa" của câu, không phải điểm trừ).
    const maxScore = passFailOnly ? 0 : (Number(q?.maxScore) >= 0 ? Number(q.maxScore) : 0);
    const isRequired = q?.isRequired !== false;
    const note = q?.note ? String(q.note).trim().slice(0, 500) : '';
    // category (v21.1) — nhãn NHÓM/HẠNG MỤC tuỳ chọn, THUẦN hiển thị/xuất báo cáo (không ảnh hưởng chấm
    // điểm/hiển thị phân nhánh gì) — cho phép "Xuất Báo Cáo" (lib/checklistReportExport.js) in đúng dòng
    // tiêu đề nhóm + tính % Đạt riêng từng nhóm ở sheet "form thống kê", khớp mẫu Excel người dùng gửi.
    // Để trống = câu hỏi đứng ĐỘC LẬP (không thuộc nhóm nào) — mọi mẫu tạo trước v21.1 không có field này
    // tự hiểu là để trống, không đổi hành vi export (chỉ đơn giản không có dòng tiêu đề nhóm nào cả).
    const category = q?.category ? String(q.category).trim().slice(0, 200) : '';

    const rawOptions = Array.isArray(q?.options) ? q.options : [];
    if (rawOptions.length < 2) throw new HttpError(400, `Câu hỏi số ${i + 1} cần ít nhất 2 lựa chọn`);
    if (rawOptions.length > 10) throw new HttpError(400, `Câu hỏi số ${i + 1} tối đa 10 lựa chọn`);
    const options = rawOptions.map((o, oi) => {
      const oText = String(o?.text || '').trim();
      if (!oText) throw new HttpError(400, `Lựa chọn số ${oi + 1} của câu hỏi số ${i + 1} thiếu nội dung`);
      return {
        id: nextOptionId++,
        text: oText,
        // scoreValue — CHO PHÉP ÂM (VD "-20" cho đáp án "Không đạt" của câu "yêu cầu vàng") để trừ điểm
        // tổng — KHÔNG có ràng buộc >=0 như maxScore, đây chính là cơ chế "trừ điểm" người dùng yêu cầu,
        // không cần field/cờ riêng nào khác (xem trao đổi thiết kế đã chốt).
        scoreValue: passFailOnly ? 0 : (Number.isFinite(Number(o?.scoreValue)) ? Number(o.scoreValue) : 0),
        isPassing: o?.isPassing !== false,
        isCriticalFail: o?.isCriticalFail === true,
        displayOrder: oi + 1
      };
    });
    if (!options.some(o => o.isPassing)) {
      throw new HttpError(400, `Câu hỏi số ${i + 1} cần ít nhất 1 lựa chọn "Đạt"`);
    }
    return {
      id: i + 1, text, type, displayOrder: i + 1,
      showIfOptionId: null, // gán ở lượt duyệt thứ 2 bên dưới (cần biết hết optionId của MỌI câu trước đã)
      isRequired, maxScore, note, category, options
    };
  });

  // Lượt 2 — validate + gán showIfOptionId: client gửi optionId THẬT của câu hỏi ĐỨNG TRƯỚC (client tự
  // biết vì vừa hiển thị optionId đó trong lúc soạn — xem renderChecklistQuestionBuilder()) — PHẢI
  // thuộc 1 câu hỏi có displayOrder NHỎ HƠN câu đang xét (chặn vòng lặp/tự tham chiếu, Mục 5.3 tài liệu
  // gốc). "Câu trước" xác định bằng optionId < id của câu bắt đầu chứa showIfOptionId đó, vì optionId
  // đánh số tăng dần đúng theo thứ tự câu hỏi ở lượt 1 phía trên.
  list.forEach((q, i) => {
    const raw = q?.showIfOptionId;
    if (raw === undefined || raw === null || raw === '') return;
    const targetOptionId = Number(raw);
    const ownerQuestionIdx = questions.findIndex(qq => qq.options.some(o => o.id === targetOptionId));
    if (ownerQuestionIdx < 0 || ownerQuestionIdx >= i) {
      throw new HttpError(400, `Câu hỏi số ${i + 1}: điều kiện hiển thị phải trỏ tới 1 lựa chọn của câu hỏi đứng TRƯỚC nó`);
    }
    questions[i].showIfOptionId = targetOptionId;
  });

  return questions;
}

// ===================== Validate Template — LOẠI 2: DEDUCTION ("Trừ điểm theo hạng mục", v21.0)
// =====================
// Cây 3 cấp: Hạng mục lớn (categories) -> Hạng mục con (subItems) -> Tiêu chí vi phạm (criteria). Chỉ
// criteria có "id" (đánh số TOÀN CỤC xuyên suốt cả template, cùng lý do optionId ở validateChecklistQuestions()
// — submission cần 1 con số ổn định để tham chiếu "đợt trừ điểm này ứng với tiêu chí nào", không phụ
// thuộc vị trí trong mảng lồng nhau) — category/subItem chỉ cần id CỤC BỘ (1-based trong phạm vi cha),
// không ai tham chiếu ngược tới chúng nên không cần đánh số toàn cục.
function validateChecklistCategories(rawCategories) {
  const list = Array.isArray(rawCategories) ? rawCategories : [];
  if (!list.length) throw new HttpError(400, 'Checklist cần ít nhất 1 hạng mục đánh giá');
  if (list.length > 50) throw new HttpError(400, 'Checklist tối đa 50 hạng mục đánh giá');

  let nextCriteriaId = 1;
  const categories = list.map((cat, ci) => {
    const name = String(cat?.name || '').trim();
    if (!name) throw new HttpError(400, `Hạng mục số ${ci + 1} thiếu tên`);
    const maxDeduction = Number(cat?.maxDeduction) >= 0 ? Number(cat.maxDeduction) : 0;

    const rawSubItems = Array.isArray(cat?.subItems) ? cat.subItems : [];
    if (!rawSubItems.length) throw new HttpError(400, `Hạng mục "${name}" cần ít nhất 1 hạng mục con`);
    if (rawSubItems.length > 30) throw new HttpError(400, `Hạng mục "${name}" tối đa 30 hạng mục con`);
    const subItems = rawSubItems.map((sub, si) => {
      const subName = String(sub?.name || '').trim();
      if (!subName) throw new HttpError(400, `Hạng mục con số ${si + 1} của "${name}" thiếu tên`);
      // maxDeduction hạng mục con — TUỲ CHỌN (null = dùng chung trần của hạng mục lớn, quyết định đã chốt
      // với người dùng để khớp đúng file gốc: 1 số hạng mục con để trống, dùng chung trần cha).
      const subMaxRaw = sub?.maxDeduction;
      const maxDeductionOwn = (subMaxRaw === '' || subMaxRaw === null || subMaxRaw === undefined)
        ? null : (Number(subMaxRaw) >= 0 ? Number(subMaxRaw) : 0);

      const rawCriteria = Array.isArray(sub?.criteria) ? sub.criteria : [];
      if (!rawCriteria.length) throw new HttpError(400, `Hạng mục con "${subName}" cần ít nhất 1 tiêu chí đánh giá`);
      if (rawCriteria.length > 50) throw new HttpError(400, `Hạng mục con "${subName}" tối đa 50 tiêu chí`);
      const criteria = rawCriteria.map((c, cri) => {
        const description = String(c?.description || '').trim();
        if (!description) throw new HttpError(400, `Tiêu chí số ${cri + 1} của "${subName}" thiếu mô tả`);
        return {
          id: nextCriteriaId++,
          description: description.slice(0, 1000),
          // ruleText — mô tả quy tắc trừ điểm (VD "Cho 1 mã SP không phù hợp"), THUẦN THÔNG TIN cho người
          // kiểm tra đọc, KHÔNG được server dùng để tính toán gì (xem lý do perInstanceValue bên dưới).
          ruleText: c?.ruleText ? String(c.ruleText).trim().slice(0, 300) : '',
          // perInstanceValue — điểm trừ THAM KHẢO cho 1 lần vi phạm (VD 2đ/mã SP không phù hợp), CHỈ hiển
          // thị gợi ý cho người kiểm tra lúc làm bài — KHÔNG ép buộc/tính tự động, vì 1 tiêu chí có thể vi
          // phạm ở NHIỀU vị trí/mã SP khác nhau trong 1 lượt kiểm tra (VD "3 mã SP không phù hợp" = người
          // kiểm tra tự nhân perInstanceValue × 3 rồi nhập THẲNG tổng điểm trừ thực tế, xem
          // sanitizeChecklistDeductions()) — khớp đúng cách file Excel gốc vận hành.
          perInstanceValue: Number.isFinite(Number(c?.perInstanceValue)) && Number(c.perInstanceValue) >= 0 ? Number(c.perInstanceValue) : 0,
          displayOrder: cri + 1
        };
      });
      return { id: si + 1, name: subName, maxDeduction: maxDeductionOwn, criteria, displayOrder: si + 1 };
    });
    return { id: ci + 1, name, maxDeduction, subItems, displayOrder: ci + 1 };
  });
  return categories;
}

function assertTemplateCoreFields(payload) {
  const templateCode = String(payload?.templateCode || '').trim();
  const templateName = String(payload?.templateName || '').trim();
  if (!templateCode) throw new HttpError(400, 'Thiếu mã checklist (templateCode)');
  if (!templateName) throw new HttpError(400, 'Thiếu tên checklist');
  if (!TEMPLATE_TYPES.has(payload?.templateType)) throw new HttpError(400, 'Loại checklist không hợp lệ (STORE_SELF/CONTROL_AUDIT)');
  // templateKind — mặc định QA nếu payload không gửi/gửi giá trị lạ (khớp hành vi mọi template tạo trước
  // v21.0, vốn không có field này) — BẤT BIẾN sau khi tạo (route /templates/:id/edit tự đối chiếu lại
  // với bản ghi gốc, xem routes/checklist.js — không cho đổi loại mẫu giữa chừng).
  const templateKind = TEMPLATE_KINDS.has(payload?.templateKind) ? payload.templateKind : 'QA';
  // scoringMode — CHỈ áp dụng cho templateKind QA (DEDUCTION luôn tính điểm số, không có khái niệm "chỉ
  // Đạt/Chưa đạt" — bản chất là đo MỨC ĐỘ tuân thủ, xem chú thích TEMPLATE_KINDS) — ép về null cho
  // DEDUCTION để không lưu field vô nghĩa. Mặc định SCORED nếu payload không gửi/gửi giá trị lạ (khớp
  // hành vi mọi template tạo trước v20.9).
  // 11/2026 ĐỢT 2 (theo yêu cầu người dùng — xem computeChecklistScoring()): PASS_FAIL_ONLY KHÔNG còn bị
  // ép cứng passThreshold về null nữa (trước đây coi "ngưỡng đạt theo %" là vô nghĩa khi không chấm điểm
  // — nay cho phép đặt ngưỡng dựa trên TỈ LỆ SỐ CÂU ĐẠT, không phải điểm số, nên vẫn hợp lệ). Để trống
  // vẫn giữ nguyên hành vi gốc "sai 1 câu là thua cả bài" (xem computeChecklistScoring()), không đổi gì
  // cho các mẫu CHƯA đặt ngưỡng.
  const scoringMode = templateKind === 'DEDUCTION' ? null : (SCORING_MODES.has(payload?.scoringMode) ? payload.scoringMode : 'SCORED');
  // passThreshold hợp lệ cho CẢ 3 trường hợp (SCORED/PASS_FAIL_ONLY/DEDUCTION) — DEDUCTION vẫn dùng
  // passThreshold riêng ở computeDeductionScoring() (không bị ảnh hưởng bởi thay đổi PASS_FAIL_ONLY trên).
  const passThreshold = payload?.passThreshold === null || payload?.passThreshold === undefined || payload?.passThreshold === ''
    ? null : Number(payload.passThreshold);
  if (passThreshold !== null && (!Number.isFinite(passThreshold) || passThreshold < 0 || passThreshold > 100)) {
    throw new HttpError(400, 'Ngưỡng điểm đạt (%) không hợp lệ');
  }
  // isAtvstp (11/2026, làm gọn phân quyền) — cờ ĐỘC LẬP, admin tự đánh dấu "Đây là mẫu ATVSTP" khi tạo/
  // sửa mẫu Kiểm Soát trong màn Cấu Hình, quyết định quyền thực hiện/báo cáo đi theo nhóm nào (xem
  // isAtvstpTemplate() đầu file) — CHỈ có ý nghĩa với templateType CONTROL_AUDIT; STORE_SELF ("Checklist
  // Thường", theo đúng mô hình "siêu thị tự làm") luôn ép về false dù payload gửi gì, không cho lẫn 2
  // mô hình thực hiện khác nhau (home-store mặc định vs. chọn siêu thị tường minh toàn công ty).
  const isAtvstp = payload?.templateType === 'CONTROL_AUDIT' && payload?.isAtvstp === true;
  return { templateCode: templateCode.slice(0, 50), templateName: templateName.slice(0, 200), templateType: payload.templateType, templateKind, scoringMode, passThreshold, isAtvstp };
}

// ===================== Mục 7.1 tài liệu gốc — điểm bảo mật cốt lõi =====================
// Xác định storeCode khi BẮT ĐẦU 1 submission — logic PHẢI nằm ở server, không tin bất kỳ giá trị nào
// client tự gửi cho STORE_SELF (mới đúng tinh thần "TUYỆT ĐỐI không dùng requestedStoreCode từ client"
// của tài liệu gốc).
//
// validStoreCodes: mảng TÊN siêu thị thật lấy từ DB.stores (Danh Mục Siêu Thị, xem lib/appData.js
// getAppDataValueCached('stores') ở nơi gọi) — LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức
// Trung bình): TRƯỚC ĐÂY hàm này không đối chiếu storeCode với danh mục thật ở BẤT KỲ nhánh nào (kể cả
// nhánh scope.all/admin — canAuditStore() chỉ kiểm tra PHẠM VI quyền, không kiểm tra CHUỖI đó có tồn tại
// trong danh mục hay không), nên 1 request tự soạn với `checklistAuditScope: {all:true}` (hoặc tài khoản
// admin) gửi BẤT KỲ chuỗi nào làm storeCode vẫn tạo được submission — hồ sơ mang tên siêu thị không có
// thật, gây nhiễu báo cáo/thống kê. Đối chiếu THẬT ở MỌI nhánh (kể cả admin/scope.all) trước khi trả về.
function resolveStoreCodeForSubmission(template, user, requestedStoreCode, validStoreCodes) {
  const knownStores = new Set(Array.isArray(validStoreCodes) ? validStoreCodes : []);
  const assertKnownStore = (code) => {
    if (!knownStores.has(code)) {
      throw new HttpError(400, `Siêu thị "${code}" không có trong Danh Mục Siêu Thị — vui lòng chọn lại`);
    }
  };
  if (template.templateType === 'STORE_SELF') {
    // Admin: cho phép TỰ CHỌN siêu thị để test mẫu Tự Đánh Giá (tài khoản admin thường không gắn Vị Trí
    // Siêu Thị cụ thể nào) — vẫn giữ NGUYÊN bất biến bảo mật cho người dùng thường bên dưới (storeCode
    // LUÔN suy từ user.dept khi có sẵn, KHÔNG tin client). Admin vốn đã bỏ qua mọi kiểm tra quyền khác
    // trong toàn hệ thống nên nới ở đây không phát sinh rủi ro mới — nhưng vẫn phải là 1 siêu thị CÓ
    // THẬT trong danh mục (không phải bất kỳ chuỗi nào).
    if (user?.perms?.admin) {
      const adminStoreCode = String(requestedStoreCode || '').trim();
      if (adminStoreCode) { assertKnownStore(adminStoreCode); return adminStoreCode; }
      if (hasHomeStore(user)) return user.dept;
      throw new HttpError(400, 'Vui lòng chọn siêu thị để test (tài khoản admin không gắn Vị Trí Siêu Thị cụ thể)');
    }
    if (!canExecuteChecklistGeneral(user)) {
      throw new HttpError(403, 'Bạn chưa được cấp quyền "Thực Hiện Checklist" — liên hệ admin để được cấp quyền.');
    }
    // Có siêu thị gắn sẵn (GĐST/CHT...) — LUÔN mặc định đúng siêu thị đó, không đọc requestedStoreCode
    // (bất biến bảo mật cốt lõi, giữ nguyên hành vi gốc).
    if (hasHomeStore(user)) return user.dept;
    // KHÔNG có siêu thị gắn sẵn (HO) — 11/2026, yêu cầu người dùng: phải PHẢI thêm được cấp
    // checklistExecuteScope (all hoặc 1 danh sách siêu thị cụ thể) VÀ tự chọn đúng 1 siêu thị trong
    // phạm vi đó mỗi lần bắt đầu bài, giống hẳn cơ chế CONTROL_AUDIT bên dưới.
    const scope = getChecklistExecuteScope(user);
    if (!scope.all && !(scope.depts || []).length) {
      throw new HttpError(403, 'Bạn chưa gắn Vị Trí Siêu Thị nào — liên hệ admin để được cấp thêm phạm vi "Thực Hiện Checklist" theo siêu thị cụ thể hoặc "Tất cả".');
    }
    const storeCode = String(requestedStoreCode || '').trim();
    if (!storeCode) throw new HttpError(400, 'Vui lòng chọn siêu thị cần thực hiện checklist');
    if (!scope.all && !(scope.depts || []).includes(storeCode)) {
      throw new HttpError(403, 'Bạn không có phạm vi Thực Hiện Checklist cho siêu thị này');
    }
    assertKnownStore(storeCode);
    return storeCode;
  }
  // CONTROL_AUDIT — từ 11/2026 CHỈ còn dùng cho mẫu ATVSTP (xem isAtvstpTemplate() đầu file), gác bởi
  // quyền PHẲNG checklistAtvstpExecute, KHÔNG còn phạm vi theo siêu thị riêng ("ai được chọn thì thực
  // hiện TẤT CẢ siêu thị" — đã làm gọn, bỏ hẳn checklistAuditScope/canAuditStore cũ).
  if (!user?.perms?.admin && !canExecuteChecklistAtvstp(user)) {
    throw new HttpError(403, 'Bạn chưa được cấp quyền "Thực Hiện ATVSTP" — liên hệ admin để được cấp quyền.');
  }
  const storeCode = String(requestedStoreCode || '').trim();
  if (!storeCode) throw new HttpError(400, 'Vui lòng chọn siêu thị cần đánh giá');
  assertKnownStore(storeCode);
  return storeCode;
}

// ===================== Câu trả lời (lưu nháp) =====================
// Chuẩn hoá answers[] gửi lên khi lưu nháp — KHÔNG chấm điểm ở đây (chỉ finalize mới chấm, xem Mục 6).
// attachments[] KHÔNG nhận trực tiếp ở đây (route riêng /attachments ghi thêm để không phải gửi lại
// toàn bộ ảnh mỗi lần lưu nháp câu trả lời) — giữ nguyên attachments cũ nếu answers gửi lên không kèm.
function sanitizeChecklistAnswers(rawAnswers, template, existingAnswers) {
  const existingByQ = new Map((existingAnswers || []).map(a => [a.questionId, a]));
  const list = Array.isArray(rawAnswers) ? rawAnswers : [];
  const validQuestionIds = new Set((template.questions || []).map(q => q.id));
  return list
    .filter(a => a && validQuestionIds.has(Number(a.questionId)))
    .map(a => {
      const questionId = Number(a.questionId);
      const question = (template.questions || []).find(q => q.id === questionId);
      const validOptionIds = new Set((question?.options || []).map(o => o.id));
      const optionIds = Array.isArray(a.optionIds) ? [...new Set(a.optionIds.map(Number))].filter(id => validOptionIds.has(id)) : [];
      if (question?.type === 'SINGLE_CHOICE' && optionIds.length > 1) optionIds.length = 1;
      return {
        questionId,
        optionIds,
        note: a.note ? String(a.note).trim().slice(0, 500) : '',
        // deadline (10/2026, yêu cầu người dùng — đợt "xuất Excel Checklist ST/CH giống báo cáo qua web
        // cũ"): "Thời hạn hoàn thành xử lý" cho câu trả lời Chưa đạt — mirror ĐÚNG field cùng tên đã có
        // sẵn ở sanitizeChecklistDeductions() (mẫu DEDUCTION) ngay dưới, cùng giới hạn độ dài. Client chỉ
        // hiện ô nhập này khi câu trả lời đang chọn là phương án KHÔNG isPassing (xem
        // renderChecklistAnswerRow(), module-checklist.js) — nhưng ở ĐÂY không ép buộc/xoá theo điều kiện
        // đó, để không phá dữ liệu cũ/đơn giản hoá logic (giữ nguyên giá trị y hệt DEDUCTION).
        deadline: a.deadline ? String(a.deadline).trim().slice(0, 20) : '',
        attachments: existingByQ.get(questionId)?.attachments || []
      };
    });
}

// ===================== Điểm trừ (lưu nháp) — LOẠI 2: DEDUCTION (v21.0) =====================
// Chuẩn hoá deductions[] gửi lên khi lưu nháp — KHÔNG chấm điểm ở đây (chỉ finalize mới chấm, mirror
// đúng sanitizeChecklistAnswers() ở trên). attachments[] KHÔNG bắt buộc (khác QA — mẫu VSATTP gốc không
// có cột ảnh minh chứng, quyết định đã chốt: ảnh ở đây là TUỲ CHỌN).
function sanitizeChecklistDeductions(rawDeductions, template, existingDeductions) {
  const existingByC = new Map((existingDeductions || []).map(d => [d.criteriaId, d]));
  const list = Array.isArray(rawDeductions) ? rawDeductions : [];
  const validCriteria = new Map();
  (template.categories || []).forEach(cat => (cat.subItems || []).forEach(sub => (sub.criteria || []).forEach(c => validCriteria.set(c.id, cat))));
  const rows = list
    .filter(d => d && validCriteria.has(Number(d.criteriaId)))
    .map(d => {
      const criteriaId = Number(d.criteriaId);
      const cat = validCriteria.get(criteriaId);
      // Không cho trừ nhiều hơn trần của CẢ hạng mục lớn từ 1 dòng duy nhất — chặn nhập liệu vô lý (VD gõ
      // nhầm thừa số 0), KHÔNG phải luật nghiệp vụ thật (trần thật áp dụng lúc CỘNG DỒN, xem
      // computeDeductionScoring() bên dưới).
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): `cat.maxDeduction || rawPoints` coi maxDeduction=0
      // là "chưa đặt trần" (rơi về rawPoints, KHÔNG chặn gì) — nhưng validateChecklistCategories() (đầu
      // file, dòng ~229) LUÔN gán cat.maxDeduction thành 1 số >= 0 THẬT (0 khi admin cố ý để trần bằng 0
      // — "hạng mục này không được trừ điểm gì" — chứ không phải "chưa nhập"), nên 0 là giá trị hợp lệ
      // cần CHẶN THẬT (rawPoints bị ép về 0), không phải bị bỏ qua. cat.maxDeduction luôn hữu hạn (đảm
      // bảo bởi validateChecklistCategories) nên so trực tiếp, không cần fallback nữa.
      const rawPoints = Number(d.deductedPoints);
      const deductedPoints = Number.isFinite(rawPoints) && rawPoints > 0 ? Math.min(rawPoints, cat.maxDeduction) : 0;
      return {
        criteriaId,
        deductedPoints,
        description: d.description ? String(d.description).trim().slice(0, 1000) : '',
        riskLevel: ['A', 'B', 'C'].includes(d.riskLevel) ? d.riskLevel : null,
        deadline: d.deadline ? String(d.deadline).trim().slice(0, 20) : '',
        note: d.note ? String(d.note).trim().slice(0, 500) : '',
        attachments: existingByC.get(criteriaId)?.attachments || []
      };
    });
  // v33.20: dòng đã có ảnh mà bản gửi lên không có (ảnh vừa thêm từ máy khác) thì giữ lại, không làm mất ảnh.
  const sent = new Set(rows.map(r => r.criteriaId));
  return [...rows, ...(existingDeductions || []).filter(d => (d.attachments || []).length && validCriteria.has(d.criteriaId) && !sent.has(d.criteriaId))];
}
const hasCriteria = (template, id) => (template.categories || []).some(cat => (cat.subItems || []).some(s => (s.criteria || []).some(c => c.id === id)));
// Thêm ảnh, hoặc thay đúng ảnh replaceUrl (giữ vị trí). v33.20.
const MAX_PHOTOS = 10;
function putChecklistPhoto(list, photo, replaceUrl) {
  const photos = [...(list || [])];
  if (replaceUrl) {
    const at = photos.findIndex(a => a.fileUrl === replaceUrl);
    if (at < 0) throw new HttpError(409, 'Ảnh cần thay không còn, vui lòng mở lại bài rồi thử lại');
    photos[at] = photo; return photos;
  }
  if (photos.length >= MAX_PHOTOS) throw new HttpError(400, `Mỗi mục tối đa ${MAX_PHOTOS} ảnh. Hãy thay hoặc xoá bớt ảnh cũ`);
  return [...photos, photo];
}

// ===================== Mục 5.2/6 tài liệu gốc — câu hỏi đang HIỂN THỊ (điều kiện phân nhánh) =====================
function computeVisibleQuestions(template, answers) {
  const selectedOptionIds = new Set();
  (answers || []).forEach(a => (a.optionIds || []).forEach(id => selectedOptionIds.add(id)));
  return (template.questions || [])
    .filter(q => q.showIfOptionId == null || selectedOptionIds.has(q.showIfOptionId))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

// null = câu hỏi CHƯA được trả lời (VD câu dùng làm "tiêu đề nhóm" không bắt buộc, cố tình bỏ trống).
// Nguồn SỰ THẬT DUY NHẤT cho việc suy nhãn "Đạt"/"Không đạt" của 1 câu trả lời QA — dùng chung bởi
// lib/checklistReportExport.js (sheet Chi tiết/Chi Tiết Gộp/Recap) VÀ computeQaStoreStats() ngay dưới
// (Top ranking Checklist ST/CH, đợt "xuất Excel giống báo cáo qua web cũ" 10/2026).
function computeAnswerResultLabel(question, answer) {
  if (!answer || !(answer.optionIds || []).length) return null;
  const selected = (question.options || []).filter(o => (answer.optionIds || []).includes(o.id));
  const passing = selected.length > 0 && selected.every(o => o.isPassing && !o.isCriticalFail);
  return passing ? 'Đạt' : 'Không đạt';
}

// Top ST/CH theo 2 tiêu chí SONG SONG (yêu cầu người dùng 10/2026, mirror tinh thần Top 5 điểm TB của
// Dashboard VSATTP nhưng đếm theo SỐ CÂU thay vì % điểm, vì mẫu QA không có điểm cho mọi checklist —
// PASS_FAIL_ONLY không có scorePercent): "nhiều Không đạt nhất" (cảnh báo) + "tỷ lệ Đạt cao nhất" (vinh
// danh). submissions PHẢI đã lọc sẵn (status SUBMITTED, đúng siêu thị/khoảng ngày) trước khi truyền vào
// — mirror khuôn computeVsattpDashboardData() (không tự lọc lại ở đây). getTemplateForSub(sub) — TÁCH
// tham số này ra khỏi 1 template CỐ ĐỊNH (mirror addDeductionStoreSheet(), lib/checklistReportExport.js)
// để dùng chung được cho export-report (LUÔN đúng 1 mẫu, route bắt buộc chọn) LẪN tab Báo Cáo Checklist
// ST/CH trên màn hình (bộ lọc "Mẫu Checklist" có thể để "Tất cả" — gộp NHIỀU mẫu QA khác nhau cùng lúc,
// mỗi bài tự tra đúng mẫu gốc của nó qua submission.templateId).
function computeQaStoreStats(submissions, getTemplateForSub) {
  const byStore = new Map(); // storeCode -> {passed, failed, total}
  (submissions || []).forEach(sub => {
    const template = getTemplateForSub(sub);
    if (!template) return; // mẫu gốc đã bị xoá — bỏ qua bài này, không có cây câu hỏi để đối chiếu.
    const visible = computeVisibleQuestions(template, sub.answers);
    const answersByQ = new Map((sub.answers || []).map(a => [a.questionId, a]));
    if (!byStore.has(sub.storeCode)) byStore.set(sub.storeCode, { passed: 0, failed: 0, total: 0 });
    const bucket = byStore.get(sub.storeCode);
    visible.forEach(q => {
      const result = computeAnswerResultLabel(q, answersByQ.get(q.id));
      if (result === null) return; // chưa trả lời -> không tính (không phải câu hỏi thật)
      bucket.total += 1;
      if (result === 'Đạt') bucket.passed += 1; else bucket.failed += 1;
    });
  });
  return byStore;
}
function computeQaTopLists(storeStats, limit) {
  const entries = [...storeStats.entries()].map(([storeCode, s]) => ({
    storeCode, ...s, passRate: s.total > 0 ? (s.passed / s.total) * 100 : null
  }));
  const topIssues = entries.filter(e => e.failed > 0).sort((a, b) => b.failed - a.failed).slice(0, limit);
  const topHonor = entries.filter(e => e.passRate != null).sort((a, b) => b.passRate - a.passRate).slice(0, limit);
  return { topIssues, topHonor };
}

// ===================== "Đạt Chung Theo Siêu Thị" (10/2026, yêu cầu người dùng) =====================
// Trước đây siêu thị phải hoàn thành TẤT CẢ mẫu STORE_SELF đang ACTIVE mới coi là "đã làm đủ" — người
// dùng yêu cầu đổi: siêu thị làm BAO NHIÊU mẫu tuỳ ý trong kỳ (không bắt buộc hết), "Đạt" tính TRÊN SỐ
// MẪU ĐÃ HOÀN THÀNH đó (mẫu số = số mẫu đã nộp bài, KHÔNG phải tổng số mẫu đang có/đang ACTIVE). Mẫu
// CHƯA làm trong kỳ không bị trừ gì — đơn giản không nằm trong mẫu số (xác nhận rõ với người dùng: "chưa
// đạt chỉ tính khi CHƯA kết thúc bài [của mẫu đó], kết thúc bao nhiêu thì tính trên 100% của chính số đó").
// submissions: ĐÃ lọc sẵn status SUBMITTED + templateType STORE_SELF + templateKind khác DEDUCTION
// (Dashboard VSATTP tính riêng ở computeVsattpDashboardData()) + đúng khoảng ngày muốn xét — CỐ Ý KHÔNG
// lọc theo 1 mẫu cụ thể (khác với `rows`/`qaRows` ở applyChecklistReportFilter(), module-checklist.js) vì
// mục đích là gộp NHIỀU mẫu khác nhau của CÙNG 1 siêu thị lại để tính 1 trạng thái chung.
// Nếu 1 mẫu có NHIỀU bài nộp trong cùng kỳ (VD làm lại sau khi sửa lỗi), LẤY BÀI NỘP SAU CÙNG làm đại
// diện — giả định mảng truyền vào giữ nguyên thứ tự nộp bài tăng dần (đúng thứ tự lưu trữ hiện có của
// DB.checklistSubmissions, không tự sort lại ở đây để tránh phải parse lại ngày giờ một lần nữa).
function computeChecklistStoreOverallPass(submissions) {
  const byStoreTemplate = new Map(); // storeCode -> Map(templateId -> bài nộp SAU CÙNG trong kỳ)
  (submissions || []).forEach(sub => {
    if (!byStoreTemplate.has(sub.storeCode)) byStoreTemplate.set(sub.storeCode, new Map());
    byStoreTemplate.get(sub.storeCode).set(sub.templateId, sub);
  });
  const result = [];
  byStoreTemplate.forEach((byTemplate, storeCode) => {
    const reps = [...byTemplate.values()];
    const completedCount = reps.length;
    const passedCount = reps.filter(s => s.isPassed === true).length;
    result.push({
      storeCode, completedCount, passedCount,
      passRate: completedCount > 0 ? (passedCount / completedCount) * 100 : null,
      overallStatus: completedCount === 0 ? 'NO_DATA' : (passedCount === completedCount ? 'PASS' : 'FAIL')
    });
  });
  return result.sort((a, b) => a.storeCode.localeCompare(b.storeCode));
}

// ===================== Đối chiếu "đã làm/chưa làm checklist theo ngày/tháng" (10/2026, yêu cầu người
// dùng — dùng chung cho CẢ tab Báo Cáo Checklist ST/CH LẪN Dashboard VSATTP) =====================
// submittedAt lưu dạng nowVN() = "HH:MM:SS D/M/YYYY" — NGÀY ở TOKEN THỨ 2 sau split(' '), không phải
// token đầu (giờ). Hàm RIÊNG ở đây (không tái dùng parseSubmittedAtDate() ở routes/checklist.js) vì hàm
// đó nằm ở tầng route, không export cho lib dùng lại — cùng logic parse, khác vị trí khai báo.
function parseChecklistSubmittedAtDate(submittedAt) {
  const datePart = String(submittedAt || '').trim().split(' ')[1];
  if (!datePart) return null;
  const [d, m, y] = datePart.split('/').map(Number);
  if (!d || !m || !y) return null;
  return new Date(y, m - 1, d);
}
// allStoreCodes: TOÀN BỘ đơn vị đang hoạt động trong Danh Mục hệ thống (AppData 'stores', xác nhận người
// dùng — KHÔNG union thêm siêu thị lịch sử đã ngừng hoạt động như renderChecklistReportTab() làm cho bộ
// lọc, vì mục đích ở đây là "đơn vị nào CÒN HOẠT ĐỘNG mà chưa nộp bài", không phải liệt kê lịch sử).
// submissions: đã lọc sẵn (status SUBMITTED, đúng phạm vi template/khoảng ngày muốn xét coverage).
function computeChecklistCoverage(allStoreCodes, submissions) {
  const doneSet = new Set((submissions || []).map(s => s.storeCode));
  const doneCodes = (allStoreCodes || []).filter(c => doneSet.has(c));
  const notDoneCodes = (allStoreCodes || []).filter(c => !doneSet.has(c));
  const byDay = new Map(); // 'D/M/YYYY' -> Set<storeCode>
  const byMonth = new Map(); // 'M/YYYY' -> Set<storeCode>
  let dayOrder = [], monthOrder = [];
  (submissions || []).forEach(s => {
    const d = parseChecklistSubmittedAtDate(s.submittedAt);
    if (!d) return;
    const dayKey = `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
    const monthKey = `${d.getMonth() + 1}/${d.getFullYear()}`;
    if (!byDay.has(dayKey)) { byDay.set(dayKey, new Set()); dayOrder.push([dayKey, d]); }
    byDay.get(dayKey).add(s.storeCode);
    if (!byMonth.has(monthKey)) { byMonth.set(monthKey, new Set()); monthOrder.push([monthKey, new Date(d.getFullYear(), d.getMonth(), 1)]); }
    byMonth.get(monthKey).add(s.storeCode);
  });
  dayOrder.sort((a, b) => a[1] - b[1]);
  monthOrder.sort((a, b) => a[1] - b[1]);
  return {
    doneCodes, notDoneCodes,
    byDay: dayOrder.map(([date]) => ({ date, count: byDay.get(date).size })),
    byMonth: monthOrder.map(([month]) => ({ month, count: byMonth.get(month).size }))
  };
}

// ===================== Mục 6 tài liệu gốc — chấm điểm khi Finalize =====================
// Trả về { totalScore, maxPossibleScore, scorePercent, hasCriticalFail, isPassed, missingRequired,
// answersNeedingPhoto } — route gọi hàm này rồi TỰ quyết định throw lỗi (giữ hàm thuần, dễ test).
function computeChecklistScoring(template, answers) {
  // Template CŨ (trước v20.9) không có field scoringMode -> mặc định SCORED (tương thích ngược).
  const scoringMode = SCORING_MODES.has(template?.scoringMode) ? template.scoringMode : 'SCORED';
  const visibleQuestions = computeVisibleQuestions(template, answers);
  const visibleIds = new Set(visibleQuestions.map(q => q.id));
  const answersByQ = new Map((answers || []).map(a => [a.questionId, a]));

  const missingRequired = visibleQuestions.filter(q => q.isRequired && !(answersByQ.get(q.id)?.optionIds || []).length);

  let totalScore = 0, maxPossibleScore = 0, hasCriticalFail = false, hasFailingAnswer = false;
  // answeredCount/passedCount (11/2026, theo yêu cầu người dùng "tính số lượng câu đạt/tổng câu trả lời,
  // ko tính sai 1 câu báo không đạt") — đếm theo CÂU HỎI (không phải lựa chọn), tính cho MỌI chế độ chấm
  // điểm như nhau (không chỉ PASS_FAIL_ONLY) để dùng chung cho cột báo cáo "Đã trả lời X/Y câu, Z câu đạt".
  let answeredCount = 0, passedCount = 0;
  const answersNeedingPhoto = [];
  for (const q of visibleQuestions) {
    maxPossibleScore += q.maxScore;
    const ans = answersByQ.get(q.id);
    if (!ans) continue;
    const selectedOptions = q.options.filter(o => (ans.optionIds || []).includes(o.id));
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Trung bình): câu MULTIPLE_CHOICE cộng dồn
    // scoreValue của TẤT CẢ lựa chọn đã chọn — trước đây không hề bị chặn trần q.maxScore của CHÍNH câu
    // đó (chỉ có sàn 0 ở CUỐI hàm cho TOÀN BỘ bài, xem `totalScore = Math.max(0, totalScore)` bên dưới),
    // nên 1 câu có nhiều lựa chọn cùng mang điểm dương (VD 3 lựa chọn value=10, maxScore=10) chọn hết cả
    // 3 sẽ cộng ra 30 dù bản thân câu đó chỉ đáng tối đa 10 -> scorePercent có thể vượt hẳn 100% (SINGLE_
    // CHOICE không bị lỗi này vì sanitizeChecklistAnswers() ở trên đã ép optionIds.length=1). Chặn trần
    // NGAY TẠI ĐÂY (Math.min theo đúng q.maxScore của câu, không đụng tới sàn 0 patchĐã có) để không câu
    // nào vượt quá điểm tối đa của chính nó, dù vẫn cho phép sàn ÂM đi qua (1 số lựa chọn scoreValue âm
    // dùng để trừ điểm "yêu cầu vàng" — chỉ chặn TRẦN, không chặn sàn ở đây).
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): trước đây chỉ MULTIPLE_CHOICE bị chặn trần
    // q.maxScore ở dòng dưới — SINGLE_CHOICE (dù optionIds.length=1) vẫn có thể vượt trần nếu người
    // tạo mẫu lỡ nhập scoreValue của 1 lựa chọn lớn hơn maxScore của câu (không có validate nào chặn
    // ở validateChecklistQuestions() khi lưu template). Áp Math.min() cho MỌI loại câu để nhất quán.
    const rawQuestionScore = selectedOptions.reduce((sum, o) => sum + o.scoreValue, 0);
    totalScore += Math.min(rawQuestionScore, q.maxScore);
    // CL-09 (đợt test chuyên sâu 9/2026): isPassing/isCriticalFail là 2 cờ ĐỘC LẬP trên 1 lựa chọn,
    // không có ràng buộc nào ở validateChecklistQuestions() bắt "Lỗi nghiêm trọng" phải kèm "Không đạt"
    // — người tạo mẫu lỡ để cả 2 cờ cùng true (builder mặc định isPassing:true khi thêm lựa chọn mới,
    // xem module-checklist.js) khiến TRƯỚC ĐÂY yêu cầu ảnh chỉ xét !o.isPassing, bỏ lọt đúng trường hợp
    // Lỗi nghiêm trọng nhưng vẫn mang cờ isPassing:true — "Kết Thúc & Nộp" thành công mà không cần ảnh dù
    // đã chọn Lỗi nghiêm trọng. Xét CẢ 2 cờ: cần ảnh nếu KHÔNG đạt HOẶC là lỗi nghiêm trọng.
    const anyFailing = selectedOptions.some(o => !o.isPassing || o.isCriticalFail);
    if (anyFailing) hasFailingAnswer = true;
    if (selectedOptions.some(o => o.isCriticalFail)) hasCriticalFail = true;
    if (anyFailing && !(ans.attachments || []).length) answersNeedingPhoto.push(q.id);
    answeredCount++;
    if (!anyFailing) passedCount++;
  }
  // Câu KHÔNG còn hiển thị (do đổi ý ở câu điều kiện) vẫn giữ lại trong answers[] (audit trail, Mục
  // 5.3) nhưng KHÔNG tính vào điểm — đã tự động loại vì vòng lặp trên chỉ chạy qua visibleQuestions.

  // PASS_FAIL_ONLY (v20.9) — mặc định KHÔNG có khái niệm điểm/% (kể cả để lưu ngầm), "Đạt" suy TRỰC TIẾP
  // từ việc mọi câu trả lời đã chọn đều là đáp án "Đạt" (không phụ thuộc con số nào) — độc lập hẳn với
  // nhánh SCORED bên dưới, đúng yêu cầu gốc "ẩn chấm điểm đi" (không chỉ ẩn ở UI mà server cũng không
  // tính ra). GIỮ NGUYÊN hành vi này khi template CHƯA đặt passThreshold (tương thích ngược 100% các mẫu
  // đã tạo trước đây, không có mẫu nào bị đổi hành vi ngầm).
  //
  // 11/2026 ĐỢT 2 (theo yêu cầu người dùng, kèm ảnh demo "Checklist hàng ngày ĐST/CHT" — làm 5 câu đạt 4
  // câu vẫn bị tính Không đạt cả bài): "tính số lượng câu đạt/tổng câu trả lời, ko tính sai 1 câu báo
  // không đạt" — CHO PHÉP PASS_FAIL_ONLY cũng đặt được passThreshold (gỡ bỏ việc ép cứng về null ở
  // assertTemplateCoreFields()) — khi admin ĐÃ đặt 1 ngưỡng cụ thể cho mẫu, "Đạt" đổi sang tính theo TỈ LỆ
  // số câu Đạt / số câu ĐÃ TRẢ LỜI (không phải trên tổng số câu hiển thị — câu không bắt buộc bị bỏ qua
  // không bị trừ điểm oan) so với ngưỡng đó, THAY VÌ "sai 1 câu là thua cả bài" như trước. "Lỗi nghiêm
  // trọng" vẫn LUÔN phủ quyết tuyệt đối (isPassed=false ngay) bất kể tỉ lệ, giống hệt nhánh SCORED.
  if (scoringMode === 'PASS_FAIL_ONLY') {
    const ratioPercent = answeredCount > 0 ? (passedCount / answeredCount) * 100 : null;
    const hasThreshold = template?.passThreshold != null;
    const isPassed = hasCriticalFail ? false
      : (hasThreshold && ratioPercent != null ? ratioPercent >= template.passThreshold : !hasFailingAnswer);
    // scorePercent CHỈ lưu khi admin thật sự bật ngưỡng (hasThreshold) — mẫu nào chưa cấu hình gì vẫn ẩn
    // hẳn con số này như hành vi gốc, không bất ngờ xuất hiện % mà admin không yêu cầu.
    const scorePercent = hasThreshold ? ratioPercent : null;
    return {
      totalScore: null, maxPossibleScore: null, scorePercent, hasCriticalFail, isPassed, missingRequired,
      answersNeedingPhoto, visibleIds: [...visibleIds], answeredCount, passedCount, totalVisibleCount: visibleQuestions.length
    };
  }

  // SCORED — yêu cầu người dùng: cho phép trừ điểm (scoreValue âm, xem validateChecklistQuestions()) khi
  // 1 câu "yêu cầu vàng" không đạt, nhưng CHẶN SÀN tổng điểm/% ở 0 (không hiển thị số âm) — quyết định đã
  // chốt qua trao đổi thiết kế, KHÔNG lộ ra 1 checklist bị trừ "quá tay" xuống âm sâu gây khó đọc báo cáo.
  totalScore = Math.max(0, totalScore);
  const scorePercent = maxPossibleScore > 0 ? Math.max(0, (totalScore / maxPossibleScore) * 100) : null;
  const isPassed = hasCriticalFail ? false
    : (template.passThreshold != null && scorePercent != null ? scorePercent >= template.passThreshold : null);

  return {
    totalScore, maxPossibleScore, scorePercent, hasCriticalFail, isPassed, missingRequired,
    answersNeedingPhoto, visibleIds: [...visibleIds], answeredCount, passedCount, totalVisibleCount: visibleQuestions.length
  };
}

// ===================== Chấm điểm khi Finalize — LOẠI 2: DEDUCTION (v21.0) =====================
// Điểm hạng mục lớn = max(0, trần hạng mục lớn − TỔNG điểm trừ đã dùng của mọi hạng mục con của nó) —
// mirror ĐÚNG công thức Excel gốc (VD "=IF(SUM(G14:G17)>10,0,D14-SUM(G14:G17))"), áp dụng Ở CẤP HẠNG MỤC
// LỚN (không phải cộng dồn "điểm còn lại" tính riêng của TỪNG hạng mục con — xem LỖI ĐÃ VÁ bên dưới).
// Điểm trừ đã dùng của 1 hạng mục con:
//   - CÓ đặt trần riêng (sub.maxDeduction != null): min(tổng điểm trừ các tiêu chí của nó, trần riêng đó)
//     — hạng mục con này KHÔNG thể "ăn lẹm" quá trần riêng vào phần chung của hạng mục lớn.
//   - KHÔNG đặt trần riêng (null): TOÀN BỘ tổng điểm trừ các tiêu chí của nó, KHÔNG quy đổi/quy tròn qua
//     bất kỳ trần nào riêng — khớp cách file gốc để trống cột "Điểm trừ tối đa" ở 1 số hạng mục con (VD
//     "1.2 Hạn sử dụng": dùng CHUNG trần của hạng mục lớn với các hạng mục con khác cũng để trống, không
//     phải mỗi hạng mục con được cấp NGUYÊN VẸN 1 bản sao trần của hạng mục lớn).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Cao — "NUỐT TRỌN điểm trừ"): code CŨ tính điểm
// CÒN LẠI riêng cho TỪNG hạng mục con (`effectiveMax − subDeducted`, hạng mục con không có trần riêng
// dùng effectiveMax = TRỌN VẸN trần hạng mục lớn) rồi CỘNG DỒN các điểm còn lại đó, cuối cùng mới
// Math.min ở cấp hạng mục lớn. Hậu quả: 1 hạng mục con KHÔNG bị trừ điểm vẫn đóng góp NGUYÊN VẸN trần
// hạng mục lớn vào tổng, "nuốt trọn" phần điểm trừ đã nhập ở (các) hạng mục con khác — VD trần lớn 10, 2
// hạng mục con không trần riêng, 1 hạng mục con bị trừ 10 (còn lại 0) + hạng mục con kia không bị trừ gì
// (còn lại 10) → tổng cộng dồn = 10 → Math.min(10,10) = 10 = 100%, dù đã trừ tối đa. Sửa: cộng dồn TRỰC
// TIẾP điểm TRỪ đã dùng (không phải điểm còn lại) của mọi hạng mục con trong CÙNG 1 hạng mục lớn trước,
// rồi mới trừ 1 LẦN DUY NHẤT ra khỏi trần hạng mục lớn — không hạng mục con nào còn "chiếm giữ" riêng 1
// phần trần độc lập của hạng mục lớn nữa.
function computeDeductionScoring(template, deductions) {
  const deductionsByC = new Map((deductions || []).map(d => [d.criteriaId, d]));
  let totalScore = 0, maxPossibleScore = 0;
  // byCategory (12/2026, báo cáo VSATTP "Siêu thị"/"Cửa hàng" — xem addVsattpSummarySheet() ở
  // lib/checklistReportExport.js): điểm ĐẠT ĐƯỢC của TỪNG hạng mục lớn (không chỉ tổng toàn mẫu) —
  // dùng ĐÚNG công thức Math.max(0, cat.maxDeduction - categoryDeductionUsed) y hệt vòng lặp tính
  // totalScore bên dưới, KHÔNG tính lại riêng ở lib/checklistReportExport.js để tránh lệch công thức
  // giữa 2 nơi khi sau này có ai sửa 1 bên mà quên bên kia.
  const byCategory = [];
  for (const cat of (template.categories || [])) {
    maxPossibleScore += cat.maxDeduction;
    let categoryDeductionUsed = 0;
    for (const sub of (cat.subItems || [])) {
      const subDeducted = (sub.criteria || []).reduce((sum, c) => sum + (deductionsByC.get(c.id)?.deductedPoints || 0), 0);
      categoryDeductionUsed += sub.maxDeduction != null ? Math.min(subDeducted, sub.maxDeduction) : subDeducted;
    }
    const catScore = Math.max(0, cat.maxDeduction - categoryDeductionUsed);
    totalScore += catScore;
    byCategory.push({ name: cat.name, score: catScore, maxDeduction: cat.maxDeduction });
  }
  const scorePercent = maxPossibleScore > 0 ? (totalScore / maxPossibleScore) * 100 : null;
  const isPassed = template.passThreshold != null && scorePercent != null ? scorePercent >= template.passThreshold : null;

  return {
    totalScore, maxPossibleScore, scorePercent, hasCriticalFail: false, isPassed,
    missingRequired: [], answersNeedingPhoto: [], byCategory
  };
}

// LỖI ĐÃ VÁ (yêu cầu người dùng 9/2026 — "Check list siêu thị bỏ bắt buộc up ảnh khi không đạt"): trước
// đây answersNeedingPhoto (câu trả lời Không đạt/Lỗi nghiêm trọng chưa đính ảnh) CHẶN CỨNG việc nộp bài
// (400) — nay chỉ còn là gợi ý MỀM (client vẫn tô đỏ + nhắc "nên đính kèm ảnh", xem renderChecklistSubmissionForm()
// ở module-checklist.js), không cản người thực hiện nộp bài nếu vì lý do gì đó không chụp được ảnh ngay
// lúc đó. Vẫn giữ nguyên answersNeedingPhoto trong kết quả trả về (computeChecklistScoring()) để không
// phá vỡ chỗ khác đang đọc field này, chỉ bỏ đúng đoạn throw ở đây.
function assertReadyToFinalize(scoring) {
  if (scoring.missingRequired.length) {
    throw new HttpError(400, `Còn ${scoring.missingRequired.length} câu hỏi bắt buộc chưa trả lời`);
  }
}

// ===================== Dashboard "Báo Cáo Đánh Giá VSATTP" (10/2026, yêu cầu người dùng) =====================
// Áp dụng cho MỌI mẫu templateKind==='DEDUCTION' (không hardcode riêng tên "VSATTP" — mẫu Trừ Điểm mới
// tạo sau này tự động có Dashboard, đúng xác nhận người dùng). Dùng CHUNG bởi:
//   - routes/checklist.js (POST /vsattp-dashboard/export) — nguồn SỰ THẬT, server luôn tự tính lại từ
//     DB.checklistSubmissions/DB.checklistTemplates/DB.stores.storeTypes, KHÔNG tin số liệu client gửi
//     lên (đây là báo cáo, không phải ghi dữ liệu, nhưng vẫn giữ nguyên tắc "server tự tính" cho MỌI xuất
//     file — tránh 1 request tự soạn xuất ra file với số liệu giả mạo).
//   - module-checklist.js (renderChecklistVsattpDashboard(), client mirror THUẦN HIỂN THỊ cho tab web —
//     sửa 1 bên PHẢI soát lại bên kia, cùng khuôn hasChecklistAuditScope()/hasChecklistAuditScopeClient()).
function isDeductionTemplate(t) { return !!(t && t.templateKind === 'DEDUCTION'); }

// Điểm TB/siêu thị = trung bình scorePercent (0-100) của mọi bài SUBMITTED trong kỳ — dùng % thay vì
// totalScore thô để cộng dồn ĐÚNG dù sau này có nhiều mẫu DEDUCTION khác nhau tổng điểm khác 100.
function computeVsattpStoreAverages(submissions) {
  const byStore = new Map();
  submissions.forEach((s) => {
    if (s.scorePercent == null) return;
    if (!byStore.has(s.storeCode)) byStore.set(s.storeCode, []);
    byStore.get(s.storeCode).push(s.scorePercent);
  });
  const result = new Map();
  byStore.forEach((scores, storeCode) => result.set(storeCode, scores.reduce((a, b) => a + b, 0) / scores.length));
  return result;
}

// storeTypes: map { [tên]: 'ST'|'CH' } (AppData key 'storeTypes', xem defaults.js) — tên KHÔNG có trong
// map rơi vào unclassified, KHÔNG tính vào Top 5/tỷ lệ vi phạm tách ST/CH.
function vsattpSplitStoresByType(storeCodes, storeTypes) {
  const st = [], ch = [], unclassified = [];
  for (const code of storeCodes) {
    const type = (storeTypes || {})[code];
    if (type === 'ST') st.push(code);
    else if (type === 'CH') ch.push(code);
    else unclassified.push(code);
  }
  return { st, ch, unclassified };
}

function vsattpTopList(avgMap, storeCodes, direction, limit) {
  const rows = storeCodes.map((code) => ({ storeCode: code, avg: avgMap.get(code) })).filter((r) => r.avg != null);
  rows.sort((a, b) => (direction === 'high' ? b.avg - a.avg : a.avg - b.avg));
  return rows.slice(0, limit);
}

// Tỷ lệ vi phạm theo TỪNG tiêu chí — mẫu số là số đơn vị (ST hoặc CH) PHÂN BIỆT đã có ít nhất 1 bài nộp
// trong kỳ (không phải tổng số trong Danh Mục), khớp đúng cách file Excel gốc tính ("Tổng số ST"/"Cửa
// hàng: N" ở đầu sheet). Key gộp theo `${templateId}:${criteriaId}` — an toàn khi Dashboard gộp NHIỀU
// mẫu DEDUCTION khác nhau cùng lúc (id tiêu chí chỉ duy nhất TRONG 1 mẫu, không phải toàn hệ thống).
function vsattpViolationRates(submissions, storeCodesOfType, templatesById) {
  const storeSet = new Set(storeCodesOfType);
  const byCriteria = new Map();
  submissions.forEach((s) => {
    if (!storeSet.has(s.storeCode)) return;
    const template = templatesById.get(s.templateId);
    if (!template) return;
    const labelById = new Map();
    (template.categories || []).forEach((cat) => (cat.subItems || []).forEach((sub) => (sub.criteria || []).forEach((c) => {
      labelById.set(c.id, c.description);
    })));
    (s.deductions || []).forEach((d) => {
      if (!(d.deductedPoints > 0)) return;
      const key = `${s.templateId}:${d.criteriaId}`;
      if (!byCriteria.has(key)) byCriteria.set(key, { label: labelById.get(d.criteriaId) || '(Tiêu chí đã bị xoá khỏi mẫu)', stores: new Set() });
      byCriteria.get(key).stores.add(s.storeCode);
    });
  });
  const denom = storeSet.size;
  const rows = [...byCriteria.values()].map((v) => ({ label: v.label, count: v.stores.size, pct: denom > 0 ? (v.stores.size / denom) * 100 : 0 }));
  rows.sort((a, b) => b.pct - a.pct);
  return { rows, denom };
}

// Top ST/CH theo SỐ LẦN VI PHẠM (10/2026, yêu cầu người dùng — SONG SONG topStHigh/topStLow theo điểm TB
// đã có sẵn ở trên, KHÔNG thay thế): tổng số tiêu chí bị trừ điểm (deductedPoints>0) cộng dồn qua MỌI
// bài nộp trong kỳ của đơn vị đó — khác Top điểm TB thấp (tính theo % điểm, 1 lỗi nặng có thể kéo điểm
// xuống thấp dù chỉ 1 lần vi phạm), ở đây đếm theo TẦN SUẤT vi phạm để lộ ra đơn vị lặp lại nhiều lỗi.
function vsattpViolationCountPerStore(submissions, storeCodesOfType) {
  const storeSet = new Set(storeCodesOfType);
  const counts = new Map();
  submissions.forEach((s) => {
    if (!storeSet.has(s.storeCode)) return;
    const n = (s.deductions || []).filter((d) => d.deductedPoints > 0).length;
    if (n <= 0) return;
    counts.set(s.storeCode, (counts.get(s.storeCode) || 0) + n);
  });
  return counts;
}
function vsattpTopByViolationCount(countMap, storeCodes, limit) {
  const rows = storeCodes.map((code) => ({ storeCode: code, count: countMap.get(code) || 0 })).filter((r) => r.count > 0);
  rows.sort((a, b) => b.count - a.count);
  return rows.slice(0, limit);
}

// Hàm tổng hợp DUY NHẤT — trả về đúng hình dạng Dashboard cần (Top 5 x4 + tỷ lệ vi phạm x2 + danh sách
// mã ST/CH/chưa phân loại). submissions ĐÃ được lọc sẵn (status SUBMITTED, templateKind DEDUCTION,
// đúng khoảng ngày/siêu thị đã chọn) TRƯỚC KHI gọi hàm này — xem getVsattpFilteredSubmissions() (mirror
// ở cả routes/checklist.js lẫn module-checklist.js, khuôn 2 nơi giống hệt resolveStoreCodeForSubmission()).
function computeVsattpDashboardData(submissions, templates, storeTypes) {
  const templatesById = new Map((templates || []).map((t) => [t.id, t]));
  const avgMap = computeVsattpStoreAverages(submissions);
  const { st, ch, unclassified } = vsattpSplitStoresByType([...avgMap.keys()], storeTypes);
  // topStViolation/topChViolation (10/2026): SONG SONG topStHigh/topStLow theo điểm TB — đếm theo TẦN
  // SUẤT vi phạm (số tiêu chí bị trừ điểm cộng dồn), không thay thế Top điểm TB đã có.
  const violCountSt = vsattpViolationCountPerStore(submissions, st);
  const violCountCh = vsattpViolationCountPerStore(submissions, ch);
  return {
    topStHigh: vsattpTopList(avgMap, st, 'high', 5), topStLow: vsattpTopList(avgMap, st, 'low', 5),
    topChHigh: vsattpTopList(avgMap, ch, 'high', 5), topChLow: vsattpTopList(avgMap, ch, 'low', 5),
    topStViolation: vsattpTopByViolationCount(violCountSt, st, 5), topChViolation: vsattpTopByViolationCount(violCountCh, ch, 5),
    violSt: vsattpViolationRates(submissions, st, templatesById), violCh: vsattpViolationRates(submissions, ch, templatesById),
    stCodes: st, chCodes: ch, unclassifiedCodes: unclassified, avgMap
  };
}

module.exports = {
  TEMPLATE_TYPES, TEMPLATE_STATUSES, QUESTION_TYPES, SCORING_MODES, TEMPLATE_KINDS,
  canManageChecklistTemplates, canAccessChecklistModule, hasAnyChecklistPerm, isAtvstpTemplate,
  canViewChecklistReports, canViewChecklistReportsGeneral, canViewChecklistReportsAtvstp,
  canViewChecklistReportForTemplate,
  hasHomeStore, canExecuteChecklistGeneral, getChecklistExecuteScope, canExecuteChecklistAtvstp,
  validateChecklistQuestions, validateChecklistCategories, assertTemplateCoreFields,
  resolveStoreCodeForSubmission, sanitizeChecklistAnswers, sanitizeChecklistDeductions, putChecklistPhoto, hasCriteria, computeVisibleQuestions,
  computeChecklistScoring, computeDeductionScoring, assertReadyToFinalize,
  isDeductionTemplate, computeVsattpDashboardData,
  // 10/2026 (đợt "xuất Excel Checklist ST/CH giống báo cáo qua web cũ" + Dashboard đã làm/chưa làm):
  computeAnswerResultLabel, computeQaStoreStats, computeQaTopLists,
  parseChecklistSubmittedAtDate, computeChecklistCoverage,
  vsattpViolationCountPerStore, vsattpTopByViolationCount,
  // 10/2026 ("Đạt Chung Theo Siêu Thị" — siêu thị làm bao nhiêu mẫu tuỳ ý, Đạt tính trên số đã hoàn thành):
  computeChecklistStoreOverallPass,
  nowVN
};
