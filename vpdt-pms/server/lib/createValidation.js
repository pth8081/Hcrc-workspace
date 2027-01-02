// lib/createValidation.js — Bước 2 (phương án C bảo mật): server tự xác minh quyền TẠO hồ sơ mới
// theo đúng phạm vi phòng ban của người gọi, và tự gán người tạo từ phiên đăng nhập — trước đây
// (kể cả sau Bước 0/1) việc tạo mới vẫn đi qua POST /api/data/:key chung: client tự chọn dept trong
// dropdown đã được LỌC SẴN ở giao diện (getScopedDepts()), nhưng server chưa từng xác minh lại — 1
// request tự soạn (bỏ qua UI) vẫn có thể tạo hồ sơ cho phòng ban bất kỳ, và tự xưng "creator" là bất
// kỳ ai. Field "code" cũng chỉ được kiểm tra trùng lặp ở client (race nếu 2 người tạo cùng lúc).
//
// LƯU Ý BẢO TRÌ: scopeAllows() PHẢI giữ giống hệt hàm cùng tên trong index.html (2 cài đặt độc lập,
// xem lib/workflowEngine.js để biết lý do không import chung được).
const { isOnlineClass, parseActualHours } = require('./trainingHours');
const { HttpError: CreateError } = require('./httpErrors');
// CODE_SEQ_SUFFIX_RE/computeNextSeqForPrefix() — dùng lại ĐÚNG helper "tự sinh mã mới khi trùng"
// (server tự retry) mà insertRecord() (lib/recordStore.js) dùng, để validateAndPrepareCreate() bên dưới
// KHÔNG còn ném lỗi 409 ngay khi phát hiện trùng payload.code (đây mới là điểm chặn ĐẦU TIÊN gặp phải —
// TRƯỚC CẢ khi tới insertRecord(), nên phải tự sửa ở đây thì retry mới thực sự có tác dụng cho các
// module tạo qua routes/create.js). Không có vòng require ngược: recordStore.js không require file này.
const { CODE_SEQ_SUFFIX_RE, computeNextSeqForPrefix } = require('./recordStore');
// recordCodeGen — SINH LẠI mã hồ sơ ở SERVER cho docs/submissions/contracts/licenses (xem `generateCode`
// ở CREATE_MODULE_CONFIGS bên dưới + chú thích đầy đủ ở lib/recordCodeGen.js). File đó thuần hàm, không
// require ngược file này nên không có vòng phụ thuộc.
const recordCodeGen = require('./recordCodeGen');
// vppCatalog.js là tiện ích THUẦN (không đọc DB, giống httpErrors.js) — an toàn require thẳng ở đây.
const { validateRegistrationItems: validateVppRegItems, vppPeriodNotStarted, missingPriceError } = require('./vppCatalog');
const { pastStartError } = require('./bookingTime');
const { sanitizePriceFileItems, sanitizeColumnLabels } = require('./priceFileParser');
// resolveStepApproverUsernames() — điểm tra cứu DUY NHẤT cho approvers[stepOrder] của 1 bước (xử lý cả
// bước "Theo vị trí"/POSITION mode) — dùng ở buildEffectiveSubmissionWorkflowServer()/
// buildEffectiveContractApprovalWorkflowServer() bên dưới (2 module SNAPSHOT effectiveApprovers ngay
// lúc TẠO hồ sơ, nên phải resolve POSITION mode NGAY TẠI ĐÂY — không có cơ hội tra lại động sau này như
// các module khác đi qua lib/workflowEngine.js flatWorkflowConfigToSteps()). File thuần, không phụ
// thuộc gì khác — an toàn require thẳng, xem chú thích đầu file lib/positionApprovers.js để biết lý do
// KHÔNG require thẳng lib/workflowEngine.js ở đây (vòng lặp require).
const { resolveStepApproverUsernames } = require('./positionApprovers');
// lib/checklist.js — module "Checklist Đánh Giá Siêu Thị" (file thuần, không đọc DB, an toàn require
// thẳng giống vppCatalog.js/priceFileParser.js ở trên) — validateChecklistQuestions()/
// assertTemplateCoreFields() dùng ở extraValidate bên dưới, phần còn lại (scoring/store-resolution)
// dùng ở routes/checklist.js.
const { canManageChecklistTemplates, validateChecklistQuestions, validateChecklistCategories, assertTemplateCoreFields } = require('./checklist');
const { canManageVendors, canManageTerms, validateVendorPayload, defaultVendor, validateRebateTermPayload, checkDuplicateTermCode, defaultRebateTerm } = require('./vendorRebate');
// normalizeDedupKey: dùng CHUNG công thức khoá so trùng với các route nhập Excel/CSV (lib/importDedup.js)
// — xem trainingPlanDedupKey() bên dưới (Kế Hoạch Đào Tạo nhập tay).
const { normalizeDedupKey } = require('./importDedup');
const { cleanParticipants } = require('./eventInvite');

function scopeAllows(user, scope, dept) {
  if (!user) return false;
  if (user.perms?.admin) return true;
  if (scope?.all) return true;
  if (dept && user.dept === dept) return true;
  return !!(dept && Array.isArray(scope?.depts) && scope.depts.includes(dept));
}

// Sao y findMeetingConflict() trong index.html — chặn 2 lịch trùng phòng/khung giờ được tạo đồng
// thời (client chỉ kiểm tra lúc gõ form, không có gì ngăn 2 request cùng lúc đều "thấy" phòng trống).
function findMeetingConflict(meetings, room, startTime, endTime) {
  const newStart = new Date(startTime).getTime();
  const newEnd = new Date(endTime).getTime();
  return (meetings || []).find(m => {
    if (m.status === 'CANCELLED') return false;
    if (m.room !== room) return false;
    const mStart = new Date(m.startTime).getTime();
    const mEnd = new Date(m.endTime).getTime();
    // Giờ NaN (bản ghi cũ lỗi định dạng) so sánh với bất kỳ số nào cũng ra false — coi là "không
    // trùng" là KHÔNG AN TOÀN (chính là lỗ hổng đã phát hiện). Coi bản ghi lỗi định dạng là CÓ trùng
    // (an toàn hơn: chặn tạo mới cho tới khi bản ghi lỗi được xử lý) thay vì bỏ qua như trước.
    if (!Number.isFinite(mStart) || !Number.isFinite(mEnd)) return true;
    return newStart < mEnd && mStart < newEnd;
  });
}

// Đầu Tư (DAU_TU) đã bị xoá hoàn toàn khỏi module Tổng Hợp (tách thành luồng "Phê Duyệt Đơn Hàng" độc
// lập ở module Vận Hành) — bỏ khỏi map này khiến subType='DAU_TU' tự bị chặn ngay tại dòng
// "if (!flag) throw..." bên dưới, không cần thêm điều kiện chặn riêng nào khác.
const OFFICE_SUBTYPE_TO_PERM_FLAG = { MUA_BAN: 'officeBuy', SUA_CHUA: 'officeFix' };

// URL tệp/ảnh do CHÍNH hệ thống này sinh ra luôn có dạng "/uploads/<timestamp>-<16 hex>.<ext>" (xem
// routes/upload.js — tên file do server tự đặt, không chứa ký tự nào người dùng nhập). Các field URL
// "tuỳ chọn, client tự upload trước rồi gửi lại URL" (internalPosts.attachment.fileUrl,
// recruitmentJobs.bannerUrl, recruitmentReferrals.cvFileUrl) TRƯỚC ĐÂY được lưu NGUYÊN VĂN giá trị
// client gửi, rồi render ra `<a href="${escapeHtml(fileUrl)}">` / `<img src="${escapeHtml(url)}">` ở
// public/index.html. escapeHtml() chỉ vô hiệu hoá < > & " ' — KHÔNG hề vô hiệu hoá scheme
// "javascript:" (scheme này không cần bất kỳ ký tự nào trong số đó), nên 1 request tự soạn gửi
// fileUrl:"javascript:..." tạo ra 1 liên kết BẤM ĐƯỢC chạy JS trong phiên đã đăng nhập của người xem
// (stored XSS). Nguy hiểm nhất đúng với người kiểm duyệt bài Truyền Thông Nội Bộ và bộ phận tuyển
// dụng — họ chính là những người BẮT BUỘC phải mở các tệp này để xét duyệt. Chặn ở SERVER (không chỉ
// ẩn/lọc ở giao diện) bằng cách chỉ chấp nhận đúng khuôn URL mà endpoint tải lên của app sinh ra.
//
// ĐỢT 2 (rà soát 8/2026) — mở rộng cho MỌI field URL tệp còn lại của docs/submissions/contracts/
// carRegs/officeReqs/itPriceApprovals (cả TẠO lẫn SỬA, xem lib/recordActions.js). Ngoài stored XSS ở
// trên, việc lưu fileUrl nguyên văn còn phá đúng lớp phân quyền theo TỪNG HỒ SƠ mà lib/fileAuthz.js
// (PR #193) vừa dựng: findOwningRecord() tra ngược "/uploads/<tên-file>" -> hồ sơ bằng cách so KHỚP
// CHUỖI fileUrl, nên ai cũng có thể tạo/sửa 1 hồ sơ của CHÍNH MÌNH rồi tự gán fileUrl = đường dẫn tệp
// của hồ sơ phòng ban khác (đoán/nghe lỏm được) — hồ sơ giả trở thành "hồ sơ sở hữu" tệp đó và mở
// toang quyền xem/tải theo quyền của chính kẻ tấn công. Khuôn URL không ngăn được việc TRỎ tới tệp có
// thật của người khác, nhưng đây là điều kiện cần để 2 lớp còn lại (quyền theo hồ sơ + quyền theo
// module) làm việc đúng, và chặn hẳn nhánh javascript:/http:// ngoài hệ thống.
const UPLOADED_FILE_URL_RE = /^\/uploads\/[A-Za-z0-9._-]+$/;
// Tên tệp do routes/upload.js sinh ra chỉ ~30 ký tự; 500 là mức trần rộng rãi vẫn đủ chặn payload
// khổng lồ nhồi vào cột dữ liệu (regex ở trên không giới hạn độ dài phần tên tệp).
const UPLOADED_FILE_URL_MAX_LEN = 500;

// TỪ CHỐI hẳn (không âm thầm xoá field) để client trung thực thấy được lỗi thay vì mất tệp không rõ lý
// do. Giá trị rỗng/null/undefined vẫn hợp lệ — phần lớn field gọi hàm này là TUỲ CHỌN ở tầng này (nơi
// nào BẮT BUỘC phải có tệp thì đã có kiểm tra "thiếu tệp" riêng ngay trước đó, VD cvFileUrl trong
// recruitmentReferrals.extraValidate hay fileUrl trong editDocDraft()).
function assertUploadedFileUrl(value, fieldLabel) {
  if (value === undefined || value === null || value === '') return;
  const str = String(value);
  if (str.length > UPLOADED_FILE_URL_MAX_LEN || !UPLOADED_FILE_URL_RE.test(str)) {
    throw new CreateError(400, `${fieldLabel} không hợp lệ — chỉ chấp nhận tệp đã tải lên hệ thống`);
  }
}

// Danh sách tệp đính kèm dạng mảng ({fileUrl,...}[]) — submissions.extraFiles và itPriceApprovals.files
// dùng chung đúng 1 luật với field đơn ở trên. Bỏ qua phần tử không phải object (mảng lỗi định dạng đã
// bị các nhánh gọi tự chuẩn hoá riêng).
function assertUploadedFileUrlList(list, fieldLabel) {
  if (!Array.isArray(list)) return;
  list.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    assertUploadedFileUrl(entry.fileUrl, `${fieldLabel} #${idx + 1}`);
  });
}

// trainingDocuments.videoUrl (docType === 'VIDEO') — CÙNG lỗ hổng stored XSS scheme "javascript:" với
// assertUploadedFileUrl() ở trên, nhưng trước đây kiểm tra bằng /youtube\.com|youtu\.be/i, tức là chỉ
// dò CHUỖI CON ở bất kỳ đâu trong giá trị, không hề kiểm tra scheme/tên miền. Vì vậy
// "javascript:alert(document.cookie)//youtube.com" LỌT qua: phía hiển thị (trainingYoutubeEmbedUrl()
// ở public/index.html) không tách được videoId từ chuỗi này nên rơi về nhánh dự phòng
// `<a href="${escapeHtml(d.videoUrl)}">` — escapeHtml() KHÔNG vô hiệu hoá scheme "javascript:", thành
// 1 liên kết bấm được chạy JS trong phiên của mọi người xem kho tài liệu đào tạo.
//
// Kiểm tra chặt: PHẢI phân giải được thành URL thật, scheme ĐÚNG BẰNG "https:" (không nhận http:,
// javascript:, data:, vbscript:...), và hostname ĐÚNG BẰNG 1 trong 4 tên miền Youtube hợp lệ (so
// khớp toàn phần, không phải "kết thúc bằng" — chặn luôn "youtube.com.kevin.evil.tld").
const YOUTUBE_HOSTNAMES = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);

function isValidYoutubeUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch (e) {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  return YOUTUBE_HOSTNAMES.has(parsed.hostname.toLowerCase());
}

// Tách videoId từ 1 videoUrl ĐÃ qua isValidYoutubeUrl() (scheme/hostname đã chắc chắn hợp lệ ở trên) —
// dùng để tự sinh thumbnailUrl phía SERVER cho trainingDocuments.docType === 'VIDEO' (10/2026, "Kho Tài
// Liệu Đào Tạo cần có bổ sung Thumbnail hiển thị minh họa") thay vì tin thumbnailUrl client tự gửi kèm
// (ảnh img.youtube.com/vi/<id>/... không cần tải lên, suy ra thẳng từ videoId nên không có gì để giả
// mạo nếu TỰ TÍNH ở đây — mirror đúng luật tách videoId ở extractYoutubeVideoId(), module-internalcomms-daotao.js).
function extractYoutubeVideoIdForThumbnail(videoUrl) {
  try {
    const u = new URL(videoUrl);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1) || null;
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      if (u.pathname.startsWith('/embed/')) return u.pathname.split('/embed/')[1] || null;
    }
    return null;
  } catch (e) { return null; }
}

// Khớp đúng SUBMISSION_APPROVAL_LAYERS trong index.html — xem "LƯU Ý BẢO TRÌ" ở đầu file, 2 cài đặt
// độc lập vì client (trình duyệt) không import chung được với server (Node).
// "Loại Tờ Trình" giờ là dữ liệu (appData.submissionTypes, admin tự thêm/bớt ở màn Biểu Mẫu) thay vì
// hằng số gõ cứng — SUBMISSION_TYPES_FALLBACK chỉ dùng khi appData chưa có key này (dữ liệu cũ trước
// khi có tính năng, hoặc seed lỗi), khớp đúng giá trị seed mặc định trong defaults.js.
const SUBMISSION_TYPES_FALLBACK = [
  { key: 'CHU_TRUONG', label: 'Tờ trình xin chủ trương' },
  { key: 'KINH_PHI', label: 'Tờ trình duyệt kinh phí' },
  { key: 'NHAN_SU', label: 'Tờ trình nhân sự / bổ nhiệm' },
  { key: 'QUY_CHE', label: 'Tờ trình ban hành Quy chế / Quy định' },
  { key: 'KHAC', label: 'Tờ trình khác' }
];

// "Nhóm Phê Duyệt Trình"/"Cấp Phê Duyệt Cuối Cùng" (đợt "Nhóm Phê Duyệt Trình/HĐ tự cấu hình", 10/2026):
// ĐỔI HẲN từ 2 hằng số cố định (SUBMISSION_APPROVAL_LAYERS/SUBMISSION_APPROVAL_LEVEL_RULES kiểu cũ,
// trùng lặp y hệt ở public/js/core.js — LƯU Ý BẢO TRÌ cũ đã XOÁ) sang ĐỌC THẲNG dữ liệu admin tự cấu
// hình trong appData.submissionApprovalGroups (mảng {id,label,order,blocking,singleApprover,
// allowFileReplacementProposal,members}) + appData.submissionApprovalLevels (mảng {id,label,order,
// visibleGroupIds,lockedGroupIds}) — xem defaults.js cho shape đầy đủ + lý do đổi. Admin đổi tên/thêm/
// xoá nhóm hoặc cấp tự do ở màn "Quản Lý Nhóm Phê Duyệt Trình" (mục 11), KHÔNG cần sửa code — hàm dưới
// đây là điểm DUY NHẤT thật sự áp luật này lúc tạo hồ sơ (không tin approvalLevel/selectedApprovalLayers
// client gửi lên).
// ——— Chuẩn hoá + XÁC MINH 4 field nội dung cốt lõi của tờ trình (type/priority/title/content) ———
// LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Văn Bản Trình/…", mức Cao + Thấp):
//  - `type` (Loại Tờ Trình) TRƯỚC ĐÂY không hề được xác minh ở server. buildEffectiveSubmissionWorkflowServer()
//    dưới đây tra `submissionTypes.find(t => t.label === type)` và im lặng rơi về typeKey='KHAC' khi
//    không khớp — 1 request tự soạn gửi label lệch (VD thừa/thiếu 1 khoảng trắng so với nhãn thật) vẫn
//    tạo được tờ trình HIỂN THỊ đúng tên loại "Tờ trình duyệt kinh phí" trên phiếu, nhưng đi theo quy
//    trình của 'KHAC' (thường ÍT BƯỚC DUYỆT HƠN hẳn loại thật). Nay bắt buộc khớp ĐÚNG 1 label.
//  - `priority` (Độ Khẩn) cũng không đối chiếu appData.submissionPriorities và không giới hạn độ dài.
//  - `title`/`content` không có .slice() như các module khác (so licenses.extraValidate) — gửi chuỗi
//    khổng lồ làm phình bản ghi/phá bố cục danh sách.
// Dùng CHUNG cho cả TẠO (submissions.extraValidate) lẫn SỬA NHÁP (editSubmissionDraft(), lib/recordActions.js)
// để 2 luồng không lệch luật nhau. Bỏ trống priority (field không bắt buộc) -> giữ nguyên hành vi cũ.
const SUBMISSION_TITLE_MAX = 300;
const SUBMISSION_CONTENT_MAX = 20000;
// opts.validateType / opts.validatePriority (mặc định true — nhánh TẠO): nhánh SỬA NHÁP truyền false khi
// người dùng KHÔNG gửi lại field đó, để 1 hồ sơ cũ mang giá trị không còn trong danh mục (admin đã
// xoá/đổi tên Loại Tờ Trình sau khi hồ sơ được tạo) KHÔNG bị chặn cứng mỗi lần sửa — đúng cùng loại
// deadlock đã vá cho approvalLevel ở editSubmissionDraft(). Giá trị người dùng THẬT SỰ gửi lên thì luôn
// bị xác minh, nên lỗ hổng "gửi type lệch label để đi ít bước duyệt hơn" vẫn đóng ở cả 2 luồng.
function normalizeSubmissionCoreFields(payload, appData, opts) {
  const { validateType = true, validatePriority = true } = opts || {};
  const types = (appData?.submissionTypes && appData.submissionTypes.length) ? appData.submissionTypes : SUBMISSION_TYPES_FALLBACK;
  const rawType = String(payload.type || '').trim();
  if (validateType && !types.some(t => t.label === rawType)) {
    throw new CreateError(400, `Loại tờ trình không hợp lệ: ${rawType || '(để trống)'}`);
  }
  payload.type = rawType;

  const priorities = appData?.submissionPriorities || [];
  const rawPriority = payload.priority === undefined || payload.priority === null ? '' : String(payload.priority).trim();
  if (validatePriority && rawPriority && priorities.length && !priorities.some(p => p.key === rawPriority)) {
    throw new CreateError(400, `Độ khẩn không hợp lệ: ${rawPriority}`);
  }
  payload.priority = rawPriority.slice(0, 100);

  if (payload.title !== undefined) payload.title = String(payload.title || '').trim().slice(0, SUBMISSION_TITLE_MAX);
  if (payload.content !== undefined) payload.content = String(payload.content || '').slice(0, SUBMISSION_CONTENT_MAX);
}

function resolveApprovalLevelRule(levels, levelId, groups) {
  const level = (levels || []).find(l => l.id === levelId);
  if (!level) return null;
  const allGroupIds = (groups || []).map(g => g.id);
  return {
    visible: Array.isArray(level.visibleGroupIds) ? level.visibleGroupIds : allGroupIds,
    locked: Array.isArray(level.lockedGroupIds) ? level.lockedGroupIds : []
  };
}

// Tự dựng lại TOÀN BỘ quy trình hiệu lực (steps/approvers) của 1 tờ trình mới từ dữ liệu ĐÃ XÁC MINH
// trong DB (quy trình phòng ban theo loại + thành viên nhóm phê duyệt do admin gán) — KHÔNG dùng
// effectiveSteps/effectiveApprovers client tự gửi lên (trước đây tin nguyên client, ai đó tự soạn
// request có thể nhét bất kỳ ai làm "người duyệt"). selectedLayerMembers[groupId] là danh sách người
// người trình chọn cho nhóm đó — bắt buộc phải là TẬP CON của đúng nhóm trong
// appData.submissionApprovalGroups, không thì từ chối tạo. approvalLevel bắt buộc phải khớp 1 id trong
// appData.submissionApprovalLevels, và selectedLayerKeys phải khớp đúng luật visible/locked của cấp đó
// — request tự soạn tick nhóm ngoài phạm vi cho phép, hoặc bỏ bớt 1 nhóm bắt buộc, đều bị từ chối ở
// đây. Khớp đúng buildEffectiveSubmissionWorkflow() + getSubmissionDeptWorkflowConfig() ở core.js.
function buildEffectiveSubmissionWorkflowServer(type, dept, selectedLayerKeys, selectedLayerMembers, appData, approvalLevel) {
  const groups = (appData.submissionApprovalGroups || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const levels = appData.submissionApprovalLevels || [];
  const rule = resolveApprovalLevelRule(levels, approvalLevel, groups);
  if (!rule) {
    throw new CreateError(400, `Cấp phê duyệt cuối cùng không hợp lệ: ${approvalLevel}`);
  }
  const layerKeysInput = Array.isArray(selectedLayerKeys) ? [...new Set(selectedLayerKeys)] : [];
  const outOfScope = layerKeysInput.filter(k => !rule.visible.includes(k));
  if (outOfScope.length) {
    throw new CreateError(403, `Nhóm phê duyệt không thuộc phạm vi cấp "${approvalLevel}": ${outOfScope.join(', ')}`);
  }
  const missingLocked = rule.locked.filter(k => !layerKeysInput.includes(k));
  if (missingLocked.length) {
    throw new CreateError(400, `Thiếu nhóm phê duyệt bắt buộc theo cấp "${approvalLevel}": ${missingLocked.join(', ')}`);
  }
  const submissionTypes = (appData.submissionTypes && appData.submissionTypes.length) ? appData.submissionTypes : SUBMISSION_TYPES_FALLBACK;
  const typeEntry = submissionTypes.find(t => t.label === type);
  const typeKey = typeEntry ? typeEntry.key : 'KHAC';
  const typeMap = appData.submissionTypeDeptWorkflows || {};
  const deptMap = appData.submissionDeptWorkflows || {};
  const baseConfig = typeMap[typeKey]?.[dept] || deptMap[dept] || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const workflows = appData.workflows || [];
  const baseWf = workflows.find(w => w.id === baseConfig.workflowId) || { steps: [{ order: 1, name: 'Sếp duyệt' }] };

  const steps = baseWf.steps.map(s => ({ order: s.order, name: s.name, actionLabel: s.actionLabel || null }));
  const approvers = {};
  // resolveStepApproverUsernames() thay vì đọc thẳng baseConfig.approvers[s.order] — resolve bước
  // "Theo vị trí" (POSITION mode) NGAY LÚC DỰNG SNAPSHOT này (effectiveApprovers sẽ đông cứng usernames
  // cụ thể từ đây trở đi, không tra lại động sau này được nữa — khớp đúng cách snapshot vốn hoạt động
  // với PEOPLE mode, xem lib/positionApprovers.js).
  baseWf.steps.forEach(s => { approvers[s.order] = resolveStepApproverUsernames(baseConfig, s.order, appData.users); });

  // Sắp lại ĐÚNG thứ tự chuẩn (theo field `order` admin cấu hình, KHÔNG tin thứ tự mảng client gửi) —
  // request tự soạn có thể đảo thứ tự (vd TGĐ trước Đồng trình/Đồng cấp), khiến TGĐ duyệt trước, ngược
  // thứ bậc quy định.
  const canonicalOrder = groups.map(g => g.id);
  const layerKeys = [...layerKeysInput].sort((a, b) => canonicalOrder.indexOf(a) - canonicalOrder.indexOf(b));
  const opinionRequestees = [];

  layerKeys.forEach(layerKey => {
    const layer = groups.find(g => g.id === layerKey);
    if (!layer) throw new CreateError(400, `Nhóm không hợp lệ: ${layerKey}`);

    const groupMembers = layer.members || [];
    const isLocked = rule.locked.includes(layerKey);
    let chosen;
    if (isLocked) {
      // Nhóm bắt buộc theo cấp phê duyệt (vd. TGD, Trợ Lý/Thư Ký ở cấp TGD) — người trình KHÔNG được tự
      // chọn nếu nhóm chỉ có 1 người (dùng thẳng người đó, không cần "chọn"); nếu nhóm có NHIỀU người
      // (vd 2 Phó Giám Đốc) thì bắt buộc phải chọn ĐÚNG 1 người cụ thể trong nhóm đó — không phải cả
      // nhóm cùng duyệt như trước (yêu cầu người dùng: "người phê duyệt cuối cùng ... chọn tiếp người
      // phê duyệt" — số ít, không phải nhiều người cùng ký 1 bước).
      if (groupMembers.length === 0) {
        throw new CreateError(400, `Chưa gán thành viên nào cho nhóm bắt buộc "${layer.label}"`);
      }
      if (groupMembers.length === 1) {
        chosen = [...groupMembers];
      } else {
        chosen = Array.isArray(selectedLayerMembers?.[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
        if (chosen.length !== 1) {
          throw new CreateError(400, `Vai trò bắt buộc "${layer.label}" đang có ${groupMembers.length} người được cấu hình — vui lòng chọn ĐÚNG 1 người phê duyệt cụ thể`);
        }
        const invalid = chosen.filter(u => !groupMembers.includes(u));
        if (invalid.length) {
          throw new CreateError(403, `Người được chọn cho nhóm "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
        }
      }
    } else {
      chosen = Array.isArray(selectedLayerMembers?.[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
      if (chosen.length === 0) {
        throw new CreateError(400, `Chưa chọn người cho nhóm "${layer.label}"`);
      }
      const invalid = chosen.filter(u => !groupMembers.includes(u));
      if (invalid.length) {
        throw new CreateError(403, `Người được chọn cho nhóm "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
      }
    }

    if (layer.blocking) {
      const stepOrder = steps.length + 1;
      // layerKey: khớp đúng core.js buildEffectiveSubmissionWorkflow() — dùng ở client để hiện cảnh báo
      // "còn người chưa cho ý kiến" cho các bước nằm sau nhóm không-chặn (VD "Xin ý kiến").
      steps.push({ order: stepOrder, name: layer.label, layerKey: layer.id, actionLabel: layer.actionLabel || null });
      approvers[stepOrder] = chosen;
    } else {
      // Nhóm blocking:false (VD "Xin ý kiến"): KHÔNG trở thành bước duyệt — chỉ ghi nhận danh sách
      // người được xin ý kiến, để lại comment tham khảo qua opinionResponses, không ảnh hưởng tới
      // effectiveSteps/effectiveApprovers và không có hành động Duyệt/Từ chối.
      opinionRequestees.push(...chosen);
    }
  });

  return { steps, approvers, layerKeys, opinionRequestees: [...new Set(opinionRequestees)] };
}

// Quy trình Phê Duyệt HĐ — CHẠY ĐỘNG giống Văn Bản Trình (quy trình gốc theo phòng ban + lớp bổ sung
// tuỳ chọn theo "Cấp Phê Duyệt Cuối Cùng") nhưng TÁCH RIÊNG hoàn toàn: KHÔNG có nhóm không-chặn kiểu
// "Xin ý kiến" (mọi nhóm đều là 1 bước duyệt), và dùng nhóm phê duyệt RIÊNG
// (appData.contractApprovalGroups/contractApprovalLevels, KHÔNG dùng chung
// submissionApprovalGroups/Levels của Văn Bản Trình — xem defaults.js). Quy trình "Quản Lý HĐ" (Tài
// liệu ký) đơn giản hơn — theo phòng ban như Xe/Mua Bán/VPP, không có lớp tuỳ chọn, không snapshot lúc
// tạo (xem lib/workflowEngine.js resolveContractManageWorkflow).
//
// Tự dựng lại quy trình Phê Duyệt HĐ hiệu lực (steps/approvers) cho 1 hợp đồng/phụ lục mới — cùng
// khuôn xác minh với buildEffectiveSubmissionWorkflowServer() ở trên (approvalLevel hợp lệ ->
// selectedLayerKeys đúng luật visible/locked -> mỗi nhóm chọn phải là tập con của thành viên đã gán
// trong appData.contractApprovalGroups) nhưng KHÔNG có nhánh "Xin ý kiến" (mọi nhóm đều chặn quy trình,
// không có opinionRequestees).
// contractType (tham số 1, 11/2026, "làm giống Văn Bản Trình" theo yêu cầu người dùng — tách quy trình
// Phê Duyệt HĐ/Phụ lục mới theo "Loại Pháp Lý"): cùng khuôn `type` ở buildEffectiveSubmissionWorkflowServer()
// phía trên, NHƯNG contractTypes là mảng CHUỖI PHẲNG (không có {key,label} ổn định như submissionTypes)
// nên dùng THẲNG giá trị này làm khoá tra contractTypeApprovalDeptWorkflows, không cần dịch qua typeKey.
// Rỗng/không khớp loại nào đã cấu hình riêng -> fallback contractApprovalDeptWorkflows cũ (dept-only),
// giữ ĐÚNG hành vi trước khi có tính năng này. LƯU Ý BẢO TRÌ — phải khớp logic với
// resolveContractApprovalWorkflow() (lib/workflowEngine.js).
function buildEffectiveContractApprovalWorkflowServer(contractType, dept, selectedLayerKeys, selectedLayerMembers, appData, approvalLevel) {
  const groups = (appData.contractApprovalGroups || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const levels = appData.contractApprovalLevels || [];
  const rule = resolveApprovalLevelRule(levels, approvalLevel, groups);
  if (!rule) {
    throw new CreateError(400, `Cấp phê duyệt cuối cùng không hợp lệ: ${approvalLevel}`);
  }
  const layerKeysInput = Array.isArray(selectedLayerKeys) ? [...new Set(selectedLayerKeys)] : [];
  const outOfScope = layerKeysInput.filter(k => !rule.visible.includes(k));
  if (outOfScope.length) {
    throw new CreateError(403, `Nhóm phê duyệt không thuộc phạm vi cấp "${approvalLevel}": ${outOfScope.join(', ')}`);
  }
  const missingLocked = rule.locked.filter(k => !layerKeysInput.includes(k));
  if (missingLocked.length) {
    throw new CreateError(400, `Thiếu nhóm phê duyệt bắt buộc theo cấp "${approvalLevel}": ${missingLocked.join(', ')}`);
  }

  const typeMap = appData.contractTypeApprovalDeptWorkflows || {};
  const deptMap = appData.contractApprovalDeptWorkflows || {};
  const baseConfig = (contractType && typeMap[contractType]?.[dept]) || deptMap[dept] || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const workflows = appData.workflows || [];
  const baseWf = workflows.find(w => w.id === baseConfig.workflowId) || { steps: [{ order: 1, name: 'Sếp duyệt' }] };

  const steps = baseWf.steps.map(s => ({ order: s.order, name: s.name, actionLabel: s.actionLabel || null }));
  const approvers = {};
  // resolveStepApproverUsernames() — cùng lý do buildEffectiveSubmissionWorkflowServer() ở trên (resolve
  // POSITION mode ngay lúc dựng snapshot, effectiveApprovers đông cứng từ đây).
  baseWf.steps.forEach(s => { approvers[s.order] = resolveStepApproverUsernames(baseConfig, s.order, appData.users); });

  // Sắp lại đúng thứ tự chuẩn (theo field `order` admin cấu hình) thay vì tin thứ tự mảng client gửi.
  const canonicalOrder = groups.map(g => g.id);
  const layerKeys = [...layerKeysInput].sort((a, b) => canonicalOrder.indexOf(a) - canonicalOrder.indexOf(b));

  layerKeys.forEach(layerKey => {
    const layer = groups.find(g => g.id === layerKey);
    if (!layer) throw new CreateError(400, `Nhóm không hợp lệ: ${layerKey}`);

    const groupMembers = layer.members || [];
    const isLocked = rule.locked.includes(layerKey);
    let chosen;
    if (isLocked) {
      // Cùng luật với buildEffectiveSubmissionWorkflowServer() ở trên (LƯU Ý BẢO TRÌ — 2 hàm phải khớp
      // logic): nhóm chỉ 1 người -> dùng thẳng, không cần chọn; nhóm nhiều người -> bắt buộc chọn ĐÚNG
      // 1 người cụ thể (không phải cả nhóm cùng duyệt như trước v22.x).
      if (groupMembers.length === 0) {
        throw new CreateError(400, `Chưa gán thành viên nào cho lớp bắt buộc "${layer.label}"`);
      }
      if (groupMembers.length === 1) {
        chosen = [...groupMembers];
      } else {
        chosen = Array.isArray(selectedLayerMembers?.[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
        if (chosen.length !== 1) {
          throw new CreateError(400, `Vai trò bắt buộc "${layer.label}" đang có ${groupMembers.length} người được cấu hình — vui lòng chọn ĐÚNG 1 người phê duyệt cụ thể`);
        }
        const invalid = chosen.filter(u => !groupMembers.includes(u));
        if (invalid.length) {
          throw new CreateError(403, `Người được chọn cho lớp "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
        }
      }
    } else {
      chosen = Array.isArray(selectedLayerMembers?.[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
      if (chosen.length === 0) {
        throw new CreateError(400, `Chưa chọn người cho lớp "${layer.label}"`);
      }
      const invalid = chosen.filter(u => !groupMembers.includes(u));
      if (invalid.length) {
        throw new CreateError(403, `Người được chọn cho lớp "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
      }
    }

    const stepOrder = steps.length + 1;
    steps.push({ order: stepOrder, name: layer.label, layerKey: layer.id, actionLabel: layer.actionLabel || null });
    approvers[stepOrder] = chosen;
  });

  return { steps, approvers, layerKeys };
}

// "Nhóm Phê Duyệt Cuối" (10/2026) — cơ chế TÁCH RIÊNG hoàn toàn khỏi Hợp Đồng/Văn Bản Trình (xem
// defaults.js extraApprovalGroups/extraApprovalLevels), áp dụng cho 10 quy trình KHÁC ở "Quy Trình & Phê
// Duyệt" (WF_MODULE_CONFIG trừ SUBMISSION/CONTRACT_APPROVAL/CONTRACT_MANAGE). KHÁC Hợp Đồng/Văn Bản
// Trình 1 điểm KIẾN TRÚC quan trọng: 7 collection dùng tính năng này (docs/carRegs/officeReqs/
// vppRegistrations/paymentRequests/itPriceApprovals/operationOrders) KHÔNG snapshot effectiveSteps/
// effectiveApprovers — MODULE_CONFIGS.<key>.resolveWfConfig() (lib/workflowEngine.js) tự tính lại
// steps/approvers MỚI NHẤT mỗi lần có hành động duyệt (đọc thẳng appData.*DeptWorkflows/*TierWorkflows
// hiện tại), khác hẳn contracts/submissions (có field effectiveSteps/effectiveApprovers đông cứng lúc
// tạo). Vì vậy hàm dưới đây KHÔNG tự dựng lại steps/approvers đầy đủ — chỉ làm ĐÚNG 1 việc: xác thực lựa
// chọn (approvalLevel + selectedExtraApprovalLayerKeys/Members) client gửi lúc TẠO hồ sơ theo đúng luật
// (giống hệt buildEffectiveContractApprovalWorkflowServer() ở trên: cấp hợp lệ -> lớp đúng phạm vi
// visible/locked -> mỗi lớp chọn phải là tập con thành viên đã gán), rồi trả về phần "đã đông cứng" DUY
// NHẤT của cơ chế này — danh sách lớp đã chọn kèm ĐÚNG người phê duyệt cụ thể (`approvers`) của từng lớp
// (ổn định vĩnh viễn từ lúc tạo, không đổi theo sau dù admin có sửa members của nhóm — cùng lý do ổn định
// "ai phải duyệt hồ sơ này" như effectiveApprovers của Hợp Đồng/Văn Bản Trình) — KHÔNG đông cứng `order`
// (vị trí bước sẽ tính lại mỗi lần, xem appendExtraApprovalLayers() ở lib/workflowEngine.js, vì số bước
// GỐC của hồ sơ vẫn có thể đổi sau nếu admin sửa quy trình phòng ban/mức, đúng tinh thần "luôn đọc cấu
// hình admin mới nhất" của 7 module này). Field trả về ({extraApprovalLevel, extraApprovalLayers}) được
// gắn thẳng vào payload ngay tại extraValidate() của mỗi module (lib/createValidation.js CREATE_MODULE_CONFIGS),
// null nếu moduleKey chưa được cấu hình đủ groups+levels (tính năng CHƯA BẬT cho quy trình đó — an toàn
// tuyệt đối, bỏ qua HOÀN TOÀN mọi field client gửi, không đổi hành vi tạo hồ sơ).
function prepareExtraApprovalSelectionForCreate(moduleKey, payload, appData) {
  const groups = (appData[`extraApprovalGroups_${moduleKey}`] || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const levels = appData[`extraApprovalLevels_${moduleKey}`] || [];
  if (!groups.length || !levels.length) return null;

  const approvalLevel = payload.approvalLevel;
  const rule = resolveApprovalLevelRule(levels, approvalLevel, groups);
  if (!rule) {
    throw new CreateError(400, `Cấp phê duyệt cuối cùng không hợp lệ: ${approvalLevel}`);
  }
  const layerKeysInput = Array.isArray(payload.selectedExtraApprovalLayerKeys) ? [...new Set(payload.selectedExtraApprovalLayerKeys)] : [];
  const outOfScope = layerKeysInput.filter(k => !rule.visible.includes(k));
  if (outOfScope.length) {
    throw new CreateError(403, `Nhóm phê duyệt không thuộc phạm vi cấp "${approvalLevel}": ${outOfScope.join(', ')}`);
  }
  const missingLocked = rule.locked.filter(k => !layerKeysInput.includes(k));
  if (missingLocked.length) {
    throw new CreateError(400, `Thiếu nhóm phê duyệt bắt buộc theo cấp "${approvalLevel}": ${missingLocked.join(', ')}`);
  }
  const canonicalOrder = groups.map(g => g.id);
  const layerKeys = [...layerKeysInput].sort((a, b) => canonicalOrder.indexOf(a) - canonicalOrder.indexOf(b));
  const selectedLayerMembers = payload.selectedExtraApprovalLayerMembers || {};

  const extraApprovalLayers = layerKeys.map(layerKey => {
    const layer = groups.find(g => g.id === layerKey);
    if (!layer) throw new CreateError(400, `Nhóm không hợp lệ: ${layerKey}`);
    const groupMembers = layer.members || [];
    const isLocked = rule.locked.includes(layerKey);
    let chosen;
    if (isLocked) {
      if (groupMembers.length === 0) {
        throw new CreateError(400, `Chưa gán thành viên nào cho nhóm bắt buộc "${layer.label}"`);
      }
      if (groupMembers.length === 1) {
        chosen = [...groupMembers];
      } else {
        chosen = Array.isArray(selectedLayerMembers[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
        if (chosen.length !== 1) {
          throw new CreateError(400, `Vai trò bắt buộc "${layer.label}" đang có ${groupMembers.length} người được cấu hình — vui lòng chọn ĐÚNG 1 người phê duyệt cụ thể`);
        }
        const invalid = chosen.filter(u => !groupMembers.includes(u));
        if (invalid.length) {
          throw new CreateError(403, `Người được chọn cho nhóm "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
        }
      }
    } else {
      chosen = Array.isArray(selectedLayerMembers[layerKey]) ? [...new Set(selectedLayerMembers[layerKey])] : [];
      if (chosen.length === 0) {
        throw new CreateError(400, `Chưa chọn người cho nhóm "${layer.label}"`);
      }
      const invalid = chosen.filter(u => !groupMembers.includes(u));
      if (invalid.length) {
        throw new CreateError(403, `Người được chọn cho nhóm "${layer.label}" không thuộc nhóm được admin gán: ${invalid.join(', ')}`);
      }
    }
    return { layerKey: layer.id, label: layer.label, actionLabel: layer.actionLabel || null, approvers: chosen };
  });

  return { extraApprovalLevel: approvalLevel, extraApprovalLayers };
}

// validateItPriceCoreFields() — toàn bộ phần kiểm tra/chuẩn hoá các trường của 1 đề xuất "Phê Duyệt
// Giá" (itPriceApprovals) KHÔNG PHỤ THUỘC việc đây là lúc TẠO MỚI hay SỬA LẠI khi phản hồi "Yêu Cầu Bổ
// Sung" (11/2026, theo yêu cầu người dùng: "khi mà yêu cầu bổ sung thì cho phép sửa lại TẤT CẢ thông
// tin... cả giá bán lẻ và bán buôn" — người đề xuất phải sửa được NGUYÊN VẸN như lúc tạo, không chỉ tải
// thêm 1 tệp). Trích XUẤT ĐÚNG NGUYÊN VĂN logic đã có ở itPriceApprovals.extraValidate() (không đổi 1
// quy tắc nào) để dùng CHUNG cho cả 2 nơi gọi — tránh lặp logic 2 chỗ dễ lệch nhau:
//   - itPriceApprovals.extraValidate() (dưới đây, nhánh TẠO MỚI) — priceType suy ra từ payload+quyền đề
//     xuất, requireFile luôn true (phải có đúng 1 tệp bảng giá mới tạo được).
//   - submitPriceSupplementFile() (lib/recordActions.js, nhánh SỬA KHI PHẢN HỒI Yêu Cầu Bổ Sung) —
//     priceType LUÔN khoá cứng theo item.priceType có sẵn (KHÔNG cho đổi Bán Lẻ<->Bán Buôn giữa chừng,
//     đây là 2 quy trình phê duyệt khác hẳn nhau), requireFile=false (được giữ nguyên tệp bảng giá cũ,
//     không bắt buộc tải lại mới mỗi lần phản hồi).
// LƯU Ý BẢO TRÌ: hàm này là NGUỒN DUY NHẤT cho 2 nơi gọi — sửa 1 quy tắc ở đây tự áp dụng cho CẢ tạo mới
// lẫn sửa khi phản hồi, không cần (và không nên) sửa lặp lại ở nơi khác.
// Trả về 1 object các field ĐÃ chuẩn hoá/kiểm hợp lệ (không mutate payload) — nơi gọi tự quyết định gán
// vào đâu (payload lúc tạo, hoặc thẳng vào item lúc sửa). `priceType` do NƠI GỌI xác định/khoá sẵn.
function validateItPriceCoreFields(payload, appData, priceType, { requireFile = true, fileLabel = 'Tệp bảng giá' } = {}) {
  const out = {};
  // Bán Buôn: bỏ quy trình theo phòng ban, chuyển sang theo 1 trong 4 mức Margin/Chiết Khấu cố định
  // (đã chốt với người dùng — danh sách PHẲNG, không lồng nhau). RETAIL không dùng field này — không
  // tin giá trị lạ client cố tình gửi kèm (null hoá để resolveWfConfig() không đọc nhầm).
  const PRICE_TIER_VALUES = new Set(['MARGIN_LT5', 'MARGIN_GTE5', 'DISCOUNT_LTE5', 'DISCOUNT_GT5']);
  if (priceType === 'WHOLESALE') {
    if (!PRICE_TIER_VALUES.has(payload.priceTier)) {
      throw new CreateError(400, 'Vui lòng chọn đúng Mức Margin/Chiết Khấu áp dụng cho đề xuất Bán Buôn');
    }
    // "Đơn Vị Áp Dụng Giá Bán Buôn" — tên đơn vị/khách hàng mà mức giá này áp dụng CHO, KHÁC
    // payload.dept (đơn vị NỘI BỘ tạo đề xuất) — nhập tay tự do (không có danh mục hệ thống cho đối
    // tác/khách hàng ngoài), bắt buộc cho Bán Buôn, không áp dụng cho Bán Lẻ (xem nhánh else bên
    // dưới). Chặn sớm ở client nhưng đây mới là chốt chặn thật.
    const wholesaleApplyUnit = String(payload.wholesaleApplyUnit || '').trim();
    if (!wholesaleApplyUnit) {
      throw new CreateError(400, 'Vui lòng nhập Đơn Vị Áp Dụng Giá Bán Buôn');
    }
    out.priceTier = payload.priceTier;
    out.wholesaleApplyUnit = wholesaleApplyUnit.slice(0, 300);
    out.priceZone = null;
  } else {
    out.priceTier = null;
    out.wholesaleApplyUnit = null;
    // "Vùng Giá Áp Dụng" — CHỈ áp dụng cho Bán Lẻ (đối xứng wholesaleApplyUnit ở nhánh WHOLESALE
    // trên), chọn từ danh mục hệ thống appData.priceZones (KHÔNG nhập tay tự do như
    // wholesaleApplyUnit — đối tác/khách hàng ngoài không có danh mục cố định, nhưng vùng giá là
    // khái niệm NỘI BỘ công ty tự định nghĩa nên dùng danh mục để tránh gõ sai/không nhất quán).
    // KHÔNG bắt buộc (theo yêu cầu người dùng, đợt 9/2026) — cho phép bỏ trống hoàn toàn, nhưng nếu
    // CÓ chọn thì vẫn đối chiếu với danh mục hệ thống, không tin nguyên văn giá trị client gửi.
    const validZones = new Set(appData?.priceZones || []);
    const priceZone = String(payload.priceZone || '').trim();
    if (priceZone && !validZones.has(priceZone)) {
      throw new CreateError(400, 'Vui lòng chọn đúng Vùng Giá Áp Dụng (từ danh mục hệ thống)');
    }
    out.priceZone = priceZone || null;
  }

  // Tài liệu bổ sung liên quan — mirror ĐÚNG khuôn submissions.extraFiles: chỉ kiểm khuôn URL rồi giữ
  // nguyên danh sách, hoàn toàn TUỲ CHỌN (mảng rỗng hợp lệ). Trần 20 tệp phòng payload khổng lồ.
  assertUploadedFileUrlList(payload.extraFiles, 'Tài liệu bổ sung liên quan');
  out.extraFiles = Array.isArray(payload.extraFiles) ? payload.extraFiles.slice(0, 20) : [];

  // Đề xuất nộp bằng cách tải lên 1 tệp Excel bảng giá (nhiều dòng/mặt hàng cùng lúc) — client gọi
  // POST /api/it-price/parse-file trước để server đọc + trả về items có cấu trúc, rồi echo lại NGUYÊN
  // VĂN vào đây (payload.files[0]), sanitizePriceFileItems()/sanitizeColumnLabels() chặn payload giả
  // mạo/kiểu dữ liệu lạ trước khi ghi vào DB. requireFile=false (nhánh sửa khi phản hồi Yêu Cầu Bổ
  // Sung) cho phép KHÔNG gửi kèm tệp mới — giữ nguyên tệp bảng giá đã có, out.file để `undefined`, nơi
  // gọi (submitPriceSupplementFile()) tự biết không cần thêm tệp mới vào item.files.
  // Nhánh TẠO gửi payload.files[0] (khớp payload.files[] lưu trên item); nhánh SỬA khi phản hồi Yêu
  // Cầu Bổ Sung (submitPriceSupplementFile(), lib/recordActions.js) gửi payload.file (số ít, giữ
  // NGUYÊN khuôn cũ của nhánh đó để không phải đổi lại mọi test/call site hiện có) — chấp nhận CẢ 2
  // khuôn ở đây, nơi gọi tự biết khuôn nào mình gửi.
  const file = payload.file || (payload.files && payload.files[0]);
  if (!file || !file.fileUrl) {
    if (requireFile) throw new CreateError(400, 'Vui lòng tải lên tệp bảng giá (.xlsx) cần duyệt');
  } else {
    // TRƯỚC ĐÂY chỉ cắt còn 300 ký tự — không hề kiểm khuôn, nên "javascript:..." hay đường dẫn tệp
    // của hồ sơ phòng ban khác vẫn lưu được nguyên vẹn. Xem assertUploadedFileUrl().
    assertUploadedFileUrl(file.fileUrl, fileLabel);
    out.file = {
      fileUrl: String(file.fileUrl),
      fileName: (String(file.fileName || '').trim() || 'bang-gia.xlsx').slice(0, 200),
      items: sanitizePriceFileItems(file.items),
      columnLabels: sanitizeColumnLabels(file.columnLabels)
    };
  }

  // Mẫu Giá (tuỳ chọn, payload.masterListId) — người đề xuất tự chọn ĐÚNG mẫu áp dụng cho bảng giá của
  // mình (không suy luận tự động theo phòng ban, vì thực tế có thể có nhiều mẫu khác nhau — xem
  // defaults.js). Mẫu Giá giờ CHỈ còn là khuôn cột (columns[], không còn dữ liệu giá thật) — dùng để dò/
  // hiển thị đúng tên cột lúc nộp (xem routes/priceFile.js), KHÔNG còn dùng để đối chiếu giá trị/tự
  // động bỏ qua duyệt phòng ban nữa.
  // Mẫu Giá tách riêng theo priceType (10/2026) — mẫu KHÔNG gắn priceType (tạo trước khi tách kênh) vẫn
  // coi là hợp lệ cho CẢ 2 kênh (mirror đúng bộ lọc client). "Bắt buộc chọn mẫu" chỉ tính trên các mẫu
  // THUỘC ĐÚNG kênh đang nộp — nếu kênh này chưa có mẫu nào (dù kênh kia đã có) thì KHÔNG được ép chọn
  // 1 mẫu của kênh khác.
  const masterLists = appData?.itPriceMasterLists || [];
  const masterListsForChannel = masterLists.filter(m => !m.priceType || m.priceType === priceType);
  const masterListId = payload.masterListId ? Number(payload.masterListId) : null;
  const masterList = masterListId ? masterListsForChannel.find(m => m.id === masterListId) : null;
  // Đã có ít nhất 1 Mẫu Giá của ĐÚNG kênh này thì BẮT BUỘC phải chọn đúng 1 mẫu (không còn tuỳ chọn
  // "Không đối chiếu") — tự soạn request bỏ qua field này, trỏ tới id không tồn tại, hoặc trỏ tới mẫu
  // của KÊNH KHÁC đều bị chặn ngay tại đây, không để lọt vào state máy tiếp theo.
  if (masterListsForChannel.length > 0 && !masterList) {
    throw new CreateError(400, 'Vui lòng chọn đúng Mẫu Giá Phê Duyệt trước khi gửi đề xuất');
  }
  out.masterListId = masterList ? masterList.id : null;
  out.masterListName = masterList ? masterList.name : null;

  out.reason = (payload.reason || '').trim();

  // "Siêu thị áp dụng/đề xuất"/"Ngày áp dụng"/"Ngày hết hiệu lực" — CHỈ mang tính thông tin cho đội Hỗ
  // Trợ IT biết phạm vi/thời hạn áp giá (không giới hạn ai xem được đề xuất, không có xử lý tự động nào
  // theo ngày hết hiệu lực — IT tự theo dõi thủ công). Bán Buôn KHÔNG có khái niệm "Toàn bộ" — luôn ép
  // 'OTHER' + bắt buộc chọn ít nhất 1 siêu thị/cửa hàng ("Siêu Thị Đề Xuất"), KHÔNG tin giá trị mode
  // client tự gửi.
  const storeScopeMode = (priceType === 'WHOLESALE' || payload.storeScope?.mode === 'OTHER') ? 'OTHER' : 'ALL';
  let storeScopeStores = [];
  if (storeScopeMode === 'OTHER') {
    const validStores = new Set(appData?.stores || []);
    storeScopeStores = Array.isArray(payload.storeScope?.stores)
      ? [...new Set(payload.storeScope.stores.map(s => String(s || '').trim()).filter(Boolean))].filter(s => validStores.has(s)).slice(0, 200)
      : [];
    if (!storeScopeStores.length) {
      throw new CreateError(400, priceType === 'WHOLESALE'
        ? 'Vui lòng chọn ít nhất 1 siêu thị/cửa hàng hợp lệ đề xuất'
        : 'Vui lòng chọn ít nhất 1 siêu thị/cửa hàng hợp lệ áp dụng (hoặc chọn lại "Toàn bộ siêu thị, cửa hàng")');
    }
  }
  out.storeScope = { mode: storeScopeMode, stores: storeScopeStores };

  // "🏷️ Ngành Hàng Áp Dụng" — CHỈ áp dụng Bán Buôn, cùng vị trí/cùng mức bắt buộc với storeScope ở trên
  // nhưng HOÀN TOÀN ĐỘC LẬP (không liên quan gì tới siêu thị đề xuất) — xem chú thích đầy đủ ở
  // defaults.js::nganhHangCatalog.
  let nganhHang = [];
  if (priceType === 'WHOLESALE') {
    const validCodes = new Set((appData?.nganhHangCatalog || []).map(n => String(n?.code || '')));
    nganhHang = Array.isArray(payload.nganhHang)
      ? [...new Set(payload.nganhHang.map(c => String(c || '').trim()).filter(Boolean))].filter(c => validCodes.has(c)).slice(0, 50)
      : [];
    if (!nganhHang.length) {
      throw new CreateError(400, 'Vui lòng chọn ít nhất 1 ngành hàng áp dụng hợp lệ');
    }
  }
  out.nganhHang = nganhHang;

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const effectiveDate = String(payload.effectiveDate || '').trim();
  if (!DATE_RE.test(effectiveDate)) throw new CreateError(400, 'Vui lòng chọn Ngày Áp Dụng hợp lệ');
  out.effectiveDate = effectiveDate;

  const expiryMode = payload.expiryMode === 'OTHER' ? 'OTHER' : 'PERMANENT';
  let expiryDate = null;
  if (expiryMode === 'OTHER') {
    expiryDate = String(payload.expiryDate || '').trim();
    if (!DATE_RE.test(expiryDate)) throw new CreateError(400, 'Vui lòng chọn Ngày Hết Hiệu Lực hợp lệ (hoặc chọn lại "Vĩnh viễn")');
    if (expiryDate < effectiveDate) throw new CreateError(400, 'Ngày Hết Hiệu Lực phải từ Ngày Áp Dụng trở đi');
  }
  out.expiryMode = expiryMode;
  out.expiryDate = expiryDate;

  return out;
}

// Ép "chỉ 1 người" cho BẤT KỲ nhóm nào admin đánh dấu `singleApprover:true` (đợt "Nhóm Phê Duyệt Trình
// tự cấu hình", 10/2026 — TRƯỚC ĐÂY hardcode CỐ ĐỊNH riêng cho khoá "TGD"/Tổng Giám Đốc, nay là CỜ
// admin tự gán được cho nhóm bất kỳ, xem defaults.js) khi lưu Nhóm Phê Duyệt Trình (mục 11, key
// "submissionApprovalGroups") hoặc Nhóm Phê Duyệt HĐ (mục 14, key "contractApprovalGroups") — nhóm
// KHÔNG bật cờ này (mặc định) vẫn cho phép nhiều người cùng giữ 1 vai trò (rồi người trình/tạo hợp đồng
// chọn đúng 1 người cụ thể lúc tạo hồ sơ, xem buildEffectiveSubmissionWorkflowServer()/
// buildEffectiveContractApprovalWorkflowServer() ở trên). Gọi từ routes/data.js's POST /api/data/:key
// ngay TRƯỚC khi ghi xuống CSDL (client cũng tự chặn ở UI — xem module-admin-submissiongroups.js —
// nhưng đây mới là chốt chặn THẬT SỰ, phòng request tự soạn bỏ qua UI). value PHẢI là mảng (shape mới,
// xem defaults.js) — value không phải mảng (shape cũ còn sót/request giả mạo) bị từ chối thẳng, không
// âm thầm bỏ qua kiểm tra.
function assertApprovalGroupsSingleApproverCaps(value, keyLabel) {
  if (!Array.isArray(value)) {
    throw new CreateError(400, `Dữ liệu ${keyLabel} không hợp lệ — phải là danh sách nhóm (mảng)`);
  }
  for (const g of value) {
    if (g && g.singleApprover && Array.isArray(g.members) && g.members.length > 1) {
      throw new CreateError(400, `Vai trò "${g.label || g.id}" (${keyLabel}) chỉ được gán tối đa 1 người — đang cố lưu ${g.members.length} người`);
    }
  }
}

// "Việc C" (11/2026) — CHỐT CHẶN THẬT cho yêu cầu bảo mật cốt lõi đã chốt với người dùng ("vẫn phải phân
// quyền người phê duyệt thì mới được duyệt", xem lib/positionApprovers.js) áp dụng cho THÀNH VIÊN NHÓM
// PHÊ DUYỆT (submissionApprovalGroups/contractApprovalGroups/extraApprovalGroups_<moduleKey> — "Nhóm Phê
// Duyệt Trình/HĐ" VÀ "Nhóm Phê Duyệt Cuối", 10+ module dùng CHUNG màn admin
// renderApprovalGroupsTable() ở module-admin-submissiongroups.js). PEOPLE mode (nhóm là danh sách
// username TĨNH, khác POSITION mode ở lib/positionApprovers.js vốn LUÔN tính lại động) KHÔNG re-check
// canBeApprover tại thời điểm duyệt — hành vi CŨ, giữ nguyên, ngoài phạm vi đợt này (xem chú thích đầy đủ
// ở lib/positionApprovers.js) — nên nếu không chặn NGAY LÚC LƯU, 1 admin có thể gán BẤT KỲ ai (kể cả
// chưa từng được cấp quyền "Người duyệt"/canBeApprover) làm thành viên nhóm, biến họ thành approver hợp
// lệ dù chưa từng được cấp quyền đó — client (module-admin-submissiongroups.js) đã tự lọc ứng viên theo
// canBeApprover ở UI (cùng khuôn getApproverCandidateUsers() đã có), nhưng đây mới là chốt chặn THẬT,
// phòng request tự soạn bỏ qua UI.
// GRANDFATHER (bắt buộc, không phá cấu hình cũ đang chạy production): username ĐÃ có mặt trong CHÍNH
// nhóm đó ở bản lưu TRƯỚC (oldValue, đọc qua getAppDataValue() ngay trước khi ghi đè — xem routes/data.js)
// vẫn được GIỮ NGUYÊN dù hiện KHÔNG còn canBeApprover (có thể đã bị thu hồi sau) — chỉ chặn THÊM MỚI
// người chưa từng có quyền vào 1 nhóm, không hồi tố xoá người cũ (cùng tinh thần "thành viên đã gán từ
// trước không bị ảnh hưởng" của getApproverCandidateUsers()/renderPeopleMultiSelect() phía client).
// oldValue: giá trị TRƯỚC đó của ĐÚNG key đang lưu (mảng nhóm, hoặc null/rỗng nếu lần đầu) — so khớp
// theo g.id (đổi tên nhóm không ảnh hưởng, xoá/tạo lại nhóm mới cùng id cũ vẫn grandfather đúng members
// cũ của id đó). users: DB.users đầy đủ (đọc qua getAppDataValue('users') ở routes/data.js).
function assertApprovalGroupsMembersCanBeApprover(value, oldValue, users, keyLabel) {
  if (!Array.isArray(value)) return; // shape đã bị assertApprovalGroupsSingleApproverCaps() chặn riêng
  const usersByUsername = new Map((users || []).map(u => [u.username, u]));
  const oldMembersByGroupId = new Map(
    (Array.isArray(oldValue) ? oldValue : []).map(g => [g.id, new Set(Array.isArray(g?.members) ? g.members : [])])
  );
  for (const g of value) {
    if (!g || !Array.isArray(g.members)) continue;
    const grandfathered = oldMembersByGroupId.get(g.id) || new Set();
    for (const username of g.members) {
      if (grandfathered.has(username)) continue;
      const u = usersByUsername.get(username);
      // canBeApprover KHÔNG còn admin bypass (11/2026, theo yêu cầu người dùng — cùng chú thích ở
      // lib/positionApprovers.js::resolvePositionApprovers()).
      const eligible = !!(u && u.perms?.canBeApprover);
      if (!eligible) {
        throw new CreateError(400, `Vai trò "${g.label || g.id}" (${keyLabel}) — "${username}" chưa có quyền "Người duyệt" (canBeApprover), không thể thêm làm thành viên mới.`);
      }
    }
  }
}

// positionTypes ("Vị Trí Làm Việc", 10/2026): LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "positionTypes ghi
// qua /api/data né check 'đang dùng'"). DELETE /api/admin/position-types/:key (routes/positionTypes.js)
// CHẶN CỨNG xoá 1 Vị Trí Làm Việc nếu (a) là 1 trong 2 giá trị builtin (HO/Siêu Thị — luôn phải có ít
// nhất 2 giá trị gốc) hoặc (b) đang có tài khoản gán posType đó (users.posType === key) — xem chú thích
// đầy đủ ở route DELETE đó. NHƯNG 'positionTypes' cũng nằm trong ADMIN_ONLY_KEYS (routes/data.js), tức
// POST /api/data/positionTypes nhận NGUYÊN mảng thay thế mà KHÔNG soát chiếu gì với "users" trước khi
// ghi đè — gọi thẳng route generic này với 1 mảng đã loại bỏ 1 entry (dù builtin hay đang có người
// dùng) là xoá được ngay, né hoàn toàn 2 lớp chặn ở route riêng. Gọi từ routes/data.js's POST
// /api/data/:key NGAY TRƯỚC khi ghi đè — oldValue/users đọc lại qua getAppDataValue() (cùng khuôn
// oldGroupsValue ở assertApprovalGroupsMembersCanBeApprover() trên) để so khớp theo `key` ổn định, tìm
// entry BỊ LOẠI BỎ giữa 2 lượt lưu, áp đúng 2 điều kiện chặn y hệt route DELETE.
function assertPositionTypesSafeToSave(value, oldValue, users) {
  if (!Array.isArray(value)) return; // shape đã bị assertPlainObjectArrayShape() chặn riêng (nếu đăng ký)
  const newKeys = new Set(value.filter(t => t && typeof t.key === 'string').map(t => t.key));
  const removed = (Array.isArray(oldValue) ? oldValue : []).filter(t => t && typeof t.key === 'string' && !newKeys.has(t.key));
  if (!removed.length) return;
  const BUILTIN_POSITION_TYPE_KEYS = new Set(['HO', 'STORE']);
  for (const t of removed) {
    if (BUILTIN_POSITION_TYPE_KEYS.has(t.key)) {
      throw new CreateError(400, 'Không thể xoá Vị Trí Làm Việc mặc định (HO/Siêu Thị)');
    }
    const inUseCount = (users || []).filter(u => u.posType === t.key).length;
    if (inUseCount > 0) {
      throw new CreateError(400, `Không thể xoá: đang có ${inUseCount} tài khoản gán Vị Trí Làm Việc "${t.label || t.key}" — đổi Vị Trí của họ trước khi xoá.`);
    }
  }
}

// shiftTemplates ("Ca Làm Việc", Công & Phép — danh mục JSON-blob, KHÔNG phải collection riêng + delete
// route, ghi thẳng qua POST /api/data/shiftTemplates): LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp —
// "shiftTemplates không kiểm tham chiếu từ shiftRoster"). applyClockPunch() (lib/attendance.js, mô hình
// SHIFT_BASED) đọc `(appData?.shiftTemplates || []).find(t => t.id === roster.shiftTemplateId)` để tính
// isLate/isEarlyLeave — xoá 1 ca khỏi danh mục này dù còn dòng shiftRoster đang tham chiếu (lịch phân ca
// tương lai hoặc hiện tại, status !== 'CANCELLED') KHÔNG làm crash gì (template undefined, các điều kiện
// if (template) đơn giản bị skip) nhưng ÂM THẦM mất khả năng xác định đi muộn/về sớm cho mọi lượt chấm
// công rơi vào ca đó — admin không có cách nào biết đã xoá nhầm, lỗi chỉ lộ ra khi xem lại chấm công.
// CÙNG khuôn assertPositionTypesSafeToSave() ở trên: đối chiếu mảng CŨ/MỚI theo `id` ổn định để tìm
// entry BỊ LOẠI BỎ, chặn cứng (400) nếu còn ÍT NHẤT 1 dòng shiftRoster CHƯA HUỶ tham chiếu tới id đó —
// không validate gì thêm với các entry chỉ SỬA field (không đổi id), vì isLate/isEarlyLeave của các
// lượt chấm công TƯƠNG LAI vẫn tính lại đúng theo giá trị MỚI, không có gì bị mất.
function assertShiftTemplatesSafeToSave(value, oldValue, shiftRoster) {
  if (!Array.isArray(value)) return; // shape đã bị assertPlainObjectArrayShape() chặn riêng
  const newIds = new Set(value.filter(t => t && t.id != null).map(t => t.id));
  const removed = (Array.isArray(oldValue) ? oldValue : []).filter(t => t && t.id != null && !newIds.has(t.id));
  if (!removed.length) return;
  for (const t of removed) {
    // shiftRoster: số dòng đang dùng theo mẫu ca (lib/rosterStore.js countRosterByTemplate()).
    const inUseCount = (shiftRoster || []).find(r => r.shiftTemplateId === Number(t.id))?.count || 0;
    if (inUseCount > 0) {
      throw new CreateError(400, `Không thể xoá: đang có ${inUseCount} lịch phân ca tham chiếu Ca Làm Việc "${t.shiftName || t.shiftCode || t.id}" — đổi ca cho các dòng đó trước khi xoá.`);
    }
  }
}

// SIMPLE_ARRAY_CATALOG_KEYS_AT_RISK_OF_BLIND_OVERWRITE (11/2026, "người dùng báo F5 mất dữ liệu danh
// mục Hình Thức Làm Việc/Thời Gian Làm Việc, lo sợ danh mục khác cũng bị" — rà soát chuyên sâu sau khi
// vá xong lỗi hiển thị F5): đây là mảng chuỗi phẳng, quản lý qua Hệ Thống → Quản Lý Danh Mục (widget
// Thêm/Sửa/Xoá AN TOÀN — saveGenericSimpleCatalogEntry()/deleteGenericSimpleCatalogEntry() ở
// module-admin.js, CHỈ nối thêm/lọc bớt ĐÚNG 1 phần tử mỗi lần, không bao giờ tự ý gửi mảng rỗng).
// NHƯNG 5 trong số 15 key này (employmentTypes/workSchedules/nationalIdIssuePlaces/educationDegrees/
// relationshipTypes) CÒN 1 ĐƯỜNG GHI THỨ 2 song song chưa gỡ bỏ: màn Biểu Mẫu cũ (CORE_FIELD_MANIFEST
// optionsKey, editCoreField()/saveCoreFieldOptionsList() ở core.js) — editor này đọc TOÀN BỘ danh sách
// hiện có vào 1 ô nhập text (phân tách dấu phẩy) rồi GHI ĐÈ THẲNG mảng khi lưu, KHÔNG có bước đối chiếu
// "phần tử nào bị bớt". Nếu admin mở đúng lúc trình duyệt đang hiện 1 bản DB.<key> TẠM THỜI rỗng (VD do
// lỗi hiển thị F5 đã vá — xem loadFreshDataInBackground()/activeTopTabName ở core.js) rồi bấm Lưu (có
// thể chỉ định sửa field KHÁC như nhãn/bắt buộc, không để ý ô Options đang trống), toàn bộ danh mục bị
// XOÁ TRẮNG VĨNH VIỄN trên server mà không có cảnh báo gì — ĐÚNG NGUYÊN NHÂN THẬT gây mất dữ liệu người
// dùng báo cáo (không phải do bản vá F5 ở trên, bản vá đó chỉ ngăn HIỂN THỊ sai, không ngăn được đường
// ghi đè mù này). Áp dụng CHUNG cho 19 key (15 key GENERIC_SIMPLE_CATALOGS + 4 key rà soát mở rộng
// licenseTypes/trainingCategories/cats/contractTypes — không chỉ riêng mấy key có đường ghi thứ 2 đã
// xác nhận — phòng xa cho mọi lỗi/đường ghi khác trong tương lai, cùng tinh thần "chặn hẳn rẻ hơn debug
// lại sau khi mất dữ liệu thật") — PHẢI giữ đúng khớp danh sách GENERIC_SIMPLE_CATALOGS ở module-admin.js,
// thêm 1 key mới vào đó thì cũng thêm vào đây luôn.
const SIMPLE_ARRAY_CATALOG_KEYS_AT_RISK_OF_BLIND_OVERWRITE = new Map([
  ['jobGrades', 'Cấp Bậc'], ['resignationReasons', 'Lý Do Nghỉ Việc'], ['disciplinaryTypes', 'Loại Kỷ Luật'],
  ['legalEntities', 'Đơn Vị (Pháp Nhân)'], ['specialLaborStatuses', 'Đối Tượng Lao Động Đặc Biệt'],
  ['currentWorkStatusDetails', 'Tình Trạng Làm Việc Hiện Tại'], ['nationalIdIssuePlaces', 'Nơi Cấp CCCD/CMND'],
  ['educationDegrees', 'Bằng Cấp'], ['relationshipTypes', 'Quan Hệ'], ['nationalities', 'Quốc Tịch'],
  ['contractAmendmentTypes', 'Loại Thay Đổi Hợp Đồng'], ['contractTerminationReasons', 'Lý Do Chấm Dứt Hợp Đồng'],
  ['maritalStatuses', 'Tình Trạng Hôn Nhân'], ['employmentTypes', 'Hình Thức Làm Việc'], ['workSchedules', 'Thời Gian Làm Việc'],
  // 4 key THÊM (rà soát mở rộng theo yêu cầu người dùng "rà soát xem danh mục khác có lỗi tương tự
  // không" — KHÔNG thuộc GENERIC_SIMPLE_CATALOGS/module-admin.js, mỗi key có panel Thêm/Sửa/Xoá RIÊNG
  // của chính module đó, nhưng CÙNG hình dạng mảng chuỗi phẳng + CÙNG lỗ hổng Biểu Mẫu ghi đè mù):
  // licenseTypes (saveLicenseType()/deleteLicenseType() ở module-tailieu.js), trainingCategories
  // (saveTrainingCategory()/deleteTrainingCategory() ở module-admin.js), cats (saveCat()/deleteCat() ở
  // module-admin.js) — cả 3 đã tắt hẳn lối sửa song song ở Biểu Mẫu (optionsManagedByCatalog: true, xem
  // core.js). contractTypes KHÁC 3 key trên: Biểu Mẫu vẫn là lối DUY NHẤT để Thêm/Bớt (không có nút
  // Thêm/Xóa riêng, chỉ "✏️ Sửa" đổi tên qua renameContractType() — xem chú thích tại
  // updateContractTypeAbbr() ở module-admin.js) nên KHÔNG tắt được ở client, nhưng vẫn cùng nguy cơ ghi
  // đè mù xoá trắng nên vẫn cần chặn ở đây.
  ['licenseTypes', 'Các Loại Giấy Phép'], ['trainingCategories', 'Loại Đào Tạo'],
  ['cats', 'Phân Loại Tài Liệu']
]);

// contractTypes KHÔNG có nút Xoá riêng ở Hệ Thống → Quản Lý Danh Mục (xem chú thích tại
// updateContractTypeAbbr() ở module-admin.js — Biểu Mẫu vẫn là lối DUY NHẤT để Thêm/Bớt, chỉ "✏️ Sửa"
// đổi tên có route cascade riêng) — tách riêng khỏi Map ở trên để thông báo lỗi không trỏ sai tới 1 nút
// không tồn tại, nhưng vẫn áp dụng CÙNG lớp chặn vì cùng nguy cơ ghi đè mù xoá trắng.
const SIMPLE_ARRAY_CATALOG_KEYS_FORM_ONLY_NO_DELETE_BUTTON = new Map([
  ['contractTypes', 'Loại Pháp Lý HĐ']
]);

// Chặn CỨNG (400) khi 1 lượt ghi POST /api/data/:key định GHI ĐÈ 1 danh mục mảng chuỗi phẳng đang có ít
// nhất 1 giá trị xuống còn RỖNG HOÀN TOÀN — xem chú thích đầy đủ ở khai báo
// SIMPLE_ARRAY_CATALOG_KEYS_AT_RISK_OF_BLIND_OVERWRITE ngay trên. Chỉ chặn trường hợp "mất SẠCH" (rỗng
// hẳn) — bớt vài giá trị (rename/xoá có chủ đích qua đúng widget Xoá) vẫn đi qua bình thường, không bị
// ảnh hưởng gì (chỉ cần oldValue có ít nhất 1 phần tử, không phân biệt bớt bao nhiêu).
function assertSimpleArrayCatalogNotBlindlyEmptied(key, value, oldValue) {
  const label = SIMPLE_ARRAY_CATALOG_KEYS_AT_RISK_OF_BLIND_OVERWRITE.get(key)
    || SIMPLE_ARRAY_CATALOG_KEYS_FORM_ONLY_NO_DELETE_BUTTON.get(key);
  if (!label) return; // không thuộc danh sách này — không áp dụng
  if (!Array.isArray(value) || value.length > 0) return; // vẫn còn giá trị, hoặc không phải mảng (shape đã bị chặn riêng)
  if (!Array.isArray(oldValue) || oldValue.length === 0) return; // trước đó vốn đã rỗng — không có gì để "mất"
  const howToFix = SIMPLE_ARRAY_CATALOG_KEYS_FORM_ONLY_NO_DELETE_BUTTON.has(key)
    ? 'nếu thật sự muốn bớt giá trị, sửa lại đúng danh sách ở màn Biểu Mẫu (giữ ít nhất 1 giá trị) thay vì xoá trắng hết'
    : 'nếu thật sự muốn xoá từng giá trị, dùng nút "Xoá" ở đúng dòng đó trong Hệ Thống → Quản Lý Danh Mục thay vì ghi đè cả danh sách';
  throw new CreateError(400, `Không thể lưu: thao tác này sẽ xoá TRẮNG toàn bộ ${oldValue.length} giá trị đang có trong danh mục "${label}" — ${howToFix}.`);
}

// laborContractTypes ("Loại HĐLĐ", 11/2026 — danh mục dùng CHUNG cho hrProcesses.plannedContractType
// (Onboarding, "dự kiến") VÀ laborContracts.contractType (hợp đồng thật), xem defaults.js): chặn CỨNG 2
// trường hợp nguy hiểm, theo đúng khuyến nghị rà soát (dữ liệu lương/pháp lý — rủi ro cao hơn hẳn 1 danh
// mục catalog thường, nên KHÔNG chỉ cảnh báo số lượng như nganhHangCatalog mà chặn hẳn):
//  1) Xoá/đổi id 1 trong 3 mã HỆ THỐNG (PROBATION/FIXED_TERM/INDEFINITE) — lib/laborContract.js dùng
//     CHÍNH các mã này (literal) để tính tiến trình thử việc -> chính thức, áp giới hạn pháp luật "tối đa
//     2 lần gia hạn Xác Định Thời Hạn" (lib/createValidation.js dòng ~4242), và lib/payroll.js dùng để
//     giảm lương thử việc/bỏ qua cảnh báo hết hạn hợp đồng Vô Thời Hạn — mất 1 trong 3 mã này làm hỏng cả
//     3 nơi đó ngay lập tức cho MỌI hợp đồng đang có.
//  2) Xoá 1 loại TUỲ BIẾN (admin tự thêm) đang được hrProcesses/laborContracts THẬT tham chiếu — khác
//     shiftTemplates (chỉ loại trừ bản ghi CANCELLED) vì ở đây KHÔNG có trạng thái "đã huỷ" tương đương
//     để loại trừ an toàn, nên đếm MỌI bản ghi bất kể trạng thái.
// Đổi LABEL (không đổi id) không cần validate gì thêm — không cascade, vì mọi nơi lưu `id` bất biến.
function assertLaborContractTypesSafeToSave(value, oldValue, hrProcesses, laborContracts) {
  if (!Array.isArray(value)) return; // shape đã bị assertPlainObjectArrayShape() chặn riêng (nếu đăng ký)
  const newIds = new Set(value.filter(t => t && t.id != null).map(t => t.id));
  const SYSTEM_IDS = ['PROBATION', 'FIXED_TERM', 'INDEFINITE'];
  for (const sysId of SYSTEM_IDS) {
    if (!newIds.has(sysId)) throw new CreateError(400, `Không thể xoá loại hợp đồng mặc định hệ thống (mã "${sysId}") — đây là 3 loại pháp luật quy định, chỉ đổi được nhãn hiển thị.`);
  }
  const removed = (Array.isArray(oldValue) ? oldValue : []).filter(t => t && t.id != null && !newIds.has(t.id));
  if (!removed.length) return;
  for (const t of removed) {
    const hrCount = (hrProcesses || []).filter(p => p.plannedContractType === t.id).length;
    const contractCount = (laborContracts || []).filter(c => c.contractType === t.id).length;
    const total = hrCount + contractCount;
    if (total > 0) {
      throw new CreateError(400, `Không thể xoá "${t.label || t.id}": đang có ${contractCount} hợp đồng lao động + ${hrCount} hồ sơ Onboarding (dự kiến) tham chiếu loại này.`);
    }
  }
}

// assertShelfThresholdDigestScheduleSafeToSave() — validate cấu trúc cấu hình chu kỳ gửi báo cáo tổng
// hợp Ngưỡng Tồn (Kiểm Soát Hàng Hóa, thiết kế lại 11/2026) trước khi ghi qua POST /api/data/
// shelfThresholdDigestSchedule — chặn admin (hoặc request tự soạn bỏ qua UI) lưu 1 cấu hình sai hình
// dạng khiến jobs/shelfStockThresholdAlert.js::shouldSendDigestNow() crash mỗi giờ. Chỉ validate field
// admin thực sự sửa qua form (frequency/hour/dayOfWeek/dayOfMonth) — "lastSentPeriodKey" là bookkeeping
// nội bộ của job, không phải input, nên bỏ qua không validate (string hoặc null đều hợp lệ).
// assertDigestScheduleSafeToSave(value, label) — lõi dùng chung cho CẢ 2 cấu hình lịch gửi báo cáo
// định kỳ của Kiểm Soát Hàng Hóa (Ngưỡng Tồn + Đối Chiếu, 11/2026 — xem assertShelfReconDigestScheduleSafeToSave
// ngay dưới) — cùng 1 hình dạng {frequency,hour,dayOfWeek,dayOfMonth,lastSentPeriodKey}, chỉ khác tên
// hiển thị trong thông báo lỗi.
function assertDigestScheduleSafeToSave(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CreateError(400, `Cấu hình lịch gửi báo cáo ${label} không hợp lệ`);
  }
  const { frequency, hour, dayOfWeek, dayOfMonth } = value;
  if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(frequency)) {
    throw new CreateError(400, 'Chu kỳ gửi không hợp lệ (phải là Hàng ngày/Hàng tuần/Hàng tháng)');
  }
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new CreateError(400, 'Giờ gửi không hợp lệ (phải từ 0 đến 23)');
  }
  if (frequency === 'WEEKLY' && (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6)) {
    throw new CreateError(400, 'Thứ gửi không hợp lệ');
  }
  if (frequency === 'MONTHLY' && (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28)) {
    throw new CreateError(400, 'Ngày trong tháng không hợp lệ (phải từ 1 đến 28)');
  }
}
function assertShelfThresholdDigestScheduleSafeToSave(value) { assertDigestScheduleSafeToSave(value, 'Ngưỡng Tồn'); }
// assertShelfReconDigestScheduleSafeToSave() — cấu hình lịch gửi báo cáo tổng hợp "📊 Đối Chiếu" (Kiểm
// Soát Hàng Hóa, 11/2026, theo yêu cầu người dùng "đối chiếu cũng sẽ đặt lịch gửi email") — TÁCH RIÊNG
// khỏi shelfThresholdDigestSchedule (lưu key AppData riêng, lastSentPeriodKey riêng) vì người dùng xác
// nhận muốn tần suất độc lập cho 2 báo cáo. Xem jobs/shelfStockReconDigestAlert.js.
function assertShelfReconDigestScheduleSafeToSave(value) { assertDigestScheduleSafeToSave(value, 'Đối Chiếu'); }

// Đối chiếu lại "required" của trường tuỳ biến (renderDynamicInputsForModule()/collectDynamicFieldsData()
// ở index.html) — trước đây ràng buộc này CHỈ có hiệu lực qua constraint-validation của trình duyệt
// (thuộc tính HTML "required" trên input), không nơi nào ở server đọc lại DB.formTemplates để xác
// nhận payload.customData thật sự đủ field bắt buộc hay không. collectDynamicFieldsData() khoá theo
// f.label (nhãn hiển thị, KHÔNG phải f.id) nên đối chiếu ở đây cũng phải theo đúng field "label".
// PHÁT HIỆN NGHIÊM TRỌNG ở đợt audit chuyên sâu lần 2: hàm này trước đây CHỈ kiểm "required", không hề
// đối chiếu KEY của customData với danh sách field thật sự cấu hình cho modKey — nghĩa là payload có
// thể nhét THÊM bất kỳ key tuỳ ý nào (VD customData.abc = {fileUrl: "<url file của người khác>"}), và
// key lạ đó vẫn được lưu nguyên vào bản ghi. lib/fileAuthz.js::customDataHasFileUrl() quét MỌI key
// trong customData (không riêng key hợp lệ), nên bản ghi giả này "nhận vơ" được quyền sở hữu file người
// khác — chiếm được quyền xem/tải qua findOwningRecord(). Vá bằng 2 lớp:
//  1) Xoá thẳng (không lưu) mọi key không khớp field.label nào đã cấu hình cho modKey — chặn hẳn việc
//     nhét key tuỳ ý (khai thác dễ nhất, không cần biết field thật của module).
//  2) Với field kiểu 'file'/'multifile' còn lại, xác nhận đúng dạng "/uploads/..." bằng
//     assertUploadedFileUrl()/assertUploadedFileUrlList() (đã dùng cho các field cố định khác) — vẫn
//     KHÔNG xác minh được chủ sở hữu thật của URL (cần một sổ ghi nhận riêng ở /api/upload để làm triệt
//     để hơn — xem thêm bản vá ưu tiên field cố định ở findOwningRecord()), nhưng chặn được dạng
//     "javascript:"/URL ngoài hệ thống lọt qua field file.
function validateRequiredCustomData(customData, formTemplates, modKey) {
  const fields = (formTemplates || {})[modKey] || [];
  const data = customData || {};
  const allowedLabels = new Set(fields.map(f => f.label));
  for (const key of Object.keys(data)) {
    if (!allowedLabels.has(key)) delete data[key];
  }
  for (const f of fields) {
    const value = data[f.label];
    if (f.type === 'file') {
      assertUploadedFileUrl(value && typeof value === 'object' ? value.fileUrl : value, f.label);
    } else if (f.type === 'multifile') {
      assertUploadedFileUrlList(value, f.label);
    }
    if (!f.required) continue;
    const missing = value === undefined || value === null || value === '' ||
      (Array.isArray(value) && value.length === 0);
    if (missing) {
      throw new CreateError(400, `Vui lòng nhập đầy đủ trường bắt buộc: "${f.label}"`);
    }
  }
}

// Nhân Sự > Onboarding/Offboarding (v2) — thứ tự giai đoạn chuẩn theo mục 3.4 tài liệu thiết kế gốc.
// Dùng ở CẢ createValidation.js (gán stage ban đầu khi tạo) LẪN recordActions.js
// (computeHrProcessProgress() — tính lại stage/status sau mỗi lần task đổi trạng thái) — export ở cuối
// file để recordActions.js require lại, KHÔNG định nghĩa trùng 2 nơi (khác iOS_TICKET_STATUS_BADGES ở
// client, nơi trùng lặp có lý do load-order riêng).
const HR_ONBOARDING_STAGES = ['PRE_BOARDING', 'FIRST_DAY', 'TRAINING', 'PROBATION_REVIEW'];
const HR_OFFBOARDING_STAGES = ['NOTICE', 'HANDOVER', 'ASSET_REVOKE', 'SETTLEMENT', 'EXIT_INTERVIEW'];
// Nhãn TRÁCH NHIỆM cố định cho từng việc trong checklist (mục 3.2 "Department" của HR_TaskTemplate) —
// KHÔNG phải phòng ban thật trong DB.depts, xem canActOnHrTask() ở lib/recordActions.js.
const HR_TASK_DEPARTMENTS = ['HR', 'IT', 'ADMIN', 'FINANCE', 'MANAGER'];

// Quyền ĐĂNG bài internalPosts theo TỪNG type — tách hàm riêng (trước đây là biến `allowed` nội tuyến
// ngay trong internalPosts.extraValidate) để dùng lại được ở editInternalPost() (lib/recordActions.js,
// xem export cuối file) — LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #13 cụm Truyền Thông
// Nội Bộ/Đào Tạo): trước đây SỬA bài NEWS/TRAINING/REWARD (nhánh không-nháp) gán thẳng status='APPROVED'
// mà không gọi lại luật quyền này — 1 người từng có quyền lúc TẠO (VD trainingManage) nhưng bị THU HỒI
// quyền đó sau đó vẫn tự publish lại được bài NHÁP/NEED_INFO cũ của mình (SỬA + gửi lại) như chưa từng
// bị thu hồi quyền, vì editInternalPost() chỉ kiểm tác giả/trạng thái, không kiểm lại loại bài. SHARE
// luôn true (ai cũng đăng được, chỉ cần qua duyệt PENDING) — khớp canCreateInternalPost() ở client.
// DỌN DẸP (đợt rà soát chuyên sâu lần 2 trước go-live, Đợt 5, mức Thấp): nhánh `type === 'REWARD'` đã
// XOÁ — `internalRewardCreate` đã đổi tên thành `internalRecruitmentCreate` từ lâu (tự động migrate qua
// normalizeUserPermissions(), xem recruitmentJobs ở CREATE_MODULE_CONFIGS phía dưới), không ai còn giữ
// được quyền đó nữa; đồng thời client cũng KHÔNG còn nút tạo bài loại REWARD (đã thay bằng module Tuyển
// Dụng, chỉ còn vài bài CŨ hiển thị lại — xem module-internalcomms-nhipsong.js). Nhánh này vốn đã dead
// (luôn false với mọi user thường), xoá không đổi hành vi (admin vẫn qua được nhờ nhánh `perms.admin`).
function canCreateInternalPostType(user, type) {
  return !!(
    user.perms?.admin ||
    type === 'SHARE' ||
    (type === 'NEWS' && user.perms?.internalNewsCreate) ||
    (type === 'TRAINING' && user.perms?.trainingManage)
  );
}

// ===== Nhịp Sống HCRC/Góc Chia Sẻ — nội dung định dạng (Bold + danh sách) + nhiều ảnh/ảnh đại diện/video =====
// (9/2026) Dùng CHUNG cho đường TẠO (internalPosts.extraValidate bên dưới) lẫn đường SỬA (editInternalPost()
// ở lib/recordActions.js) để 2 đường không lệch luật nhau.
//
// content: bài MỚI soạn bằng khung contenteditable (chỉ 2 nút Bold + Danh sách, KHÔNG thư viện ngoài) nên
// `content` là HTML do chính người dùng tạo, hiển thị cho TOÀN CÔNG TY — SERVER PHẢI tự sanitize (không tin
// client) bằng allowlist cực hẹp khớp đúng bộ nút tối giản: CHỈ <b>,<strong>,<i>,<em>,<ul>,<ol>,<li>,<br>,<p>,
// bỏ MỌI thuộc tính (không href/src/style/on*). <div> (Chrome/Edge sinh ra khi nhấn Enter trong
// contenteditable) đổi thành <p> để không mất xuống dòng. Client vẫn lọc thêm 1 lớp DOMPurify trước khi gán
// innerHTML (phòng thủ song song, KHÔNG thay thế lớp này).
// contentFormat: 'html' CHỈ đánh dấu bài mới — bài CŨ (không có field/khác 'html') giữ NGUYÊN là văn bản
// thuần (client hiển thị escapeHtml()+pre-wrap như trước), KHÔNG chạy qua sanitizer (vốn đã an toàn nhờ
// escape lúc hiển thị) để không làm đổi/mất ký tự "<"/">" của dữ liệu lịch sử.
const sanitizeHtmlLib = require('sanitize-html');
const INTERNAL_POST_CONTENT_MAX_LEN = 20000;
const INTERNAL_POST_ALLOWED_TAGS = ['b', 'strong', 'i', 'em', 'ul', 'ol', 'li', 'br', 'p'];
const INTERNAL_POST_MAX_IMAGES = 8;
const INTERNAL_POST_MAX_VIDEOS = 2;
const INTERNAL_POST_IMAGE_URL_EXT_RE = /\.(jpe?g|png|webp)$/i;
const INTERNAL_POST_VIDEO_URL_EXT_RE = /\.(mp4|webm)$/i;

// LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao): chặn "ảnh-only" cho NEWS/SHARE (Việc E, v24.79)
// trước đây so `payload.attachment.fileType` — chuỗi DO CLIENT TỰ KHAI khi gửi payload tạo/sửa bài, hoàn
// toàn KHÔNG được đối chiếu lại với nội dung file thật (khác `fileType` trả về từ chính POST /api/upload,
// vốn cũng chỉ là Content-Type do client khai trong multipart, không phải kết quả verifyFileSignature()).
// Một request tự soạn upload 1 file .pdf THẬT (hợp lệ, verifyFileSignature() xác nhận đúng magic bytes,
// routes/upload.js) rồi khai `attachment.fileType: "image/jpeg"` trỏ vào đúng fileUrl .pdf đó vẫn lọt qua
// — chặn hình thức, không phải chặn thật. Đuôi file THẬT trong `fileUrl` mới là tín hiệu đáng tin: multer
// (routes/upload.js, `safeExt`) chỉ gán đúng đuôi khi đuôi đó nằm trong allowlist VÀ verifyFileSignature()
// xác nhận khớp chữ ký nhị phân ngay sau đó (xoá file nếu sai) — không thể có file tồn tại trên đĩa với
// đuôi ảnh mà nội dung không phải ảnh. Dùng lại ĐÚNG `INTERNAL_POST_IMAGE_URL_EXT_RE` (đã dùng để validate
// `images[]` ở `normalizeInternalPostFileList()` ngay dưới) thay vì tin `fileType` — khớp đúng mô hình tin
// cậy đã áp dụng nhất quán cho toàn bộ field file khác của chính module này.
function isInternalPostImageAttachmentUrl(fileUrl) {
  return INTERNAL_POST_IMAGE_URL_EXT_RE.test(String(fileUrl || ''));
}

function sanitizeInternalPostHtml(html) {
  return sanitizeHtmlLib(String(html || ''), {
    allowedTags: INTERNAL_POST_ALLOWED_TAGS,
    allowedAttributes: {},
    allowedSchemes: [],
    allowProtocolRelative: false,
    transformTags: { div: 'p' },
    disallowedTagsMode: 'discard',
    // Nội dung bên trong các thẻ này bị bỏ HẲN (không giữ lại dạng chữ) — mặc định của sanitize-html chỉ có
    // script/style/textarea/option; thêm vài thẻ nhúng thường gặp khi dán từ nguồn ngoài.
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'template', 'title', 'head', 'svg', 'math']
  }).trim();
}

// Chữ thuần của 1 đoạn HTML đã sanitize — chỉ dùng để kiểm tra "nội dung rỗng" (VD chỉ có <p><br></p>).
function internalPostHtmlToPlainText(html) {
  return sanitizeHtmlLib(String(html || ''), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;|&#160;| /g, ' ').trim();
}

// target = payload (TẠO) hoặc bản ghi post đã gộp field sửa (SỬA). Chuẩn hoá tại chỗ content/contentFormat.
function normalizeInternalPostContent(target) {
  if (target.contentFormat === 'html') {
    const clean = sanitizeInternalPostHtml(target.content);
    if (!internalPostHtmlToPlainText(clean)) throw new CreateError(400, 'Vui lòng nhập nội dung bài viết');
    if (clean.length > INTERNAL_POST_CONTENT_MAX_LEN) {
      throw new CreateError(400, `Nội dung bài viết quá dài (tối đa ${INTERNAL_POST_CONTENT_MAX_LEN} ký tự kể cả định dạng)`);
    }
    target.content = clean;
  } else {
    // Bài văn bản thuần (bài cũ / client cũ) — giữ nguyên luật cũ: trim + cắt 20.000 ký tự.
    delete target.contentFormat;
    const content = String(target.content || '').trim();
    if (!content) throw new CreateError(400, 'Vui lòng nhập nội dung bài viết');
    target.content = content.slice(0, INTERNAL_POST_CONTENT_MAX_LEN);
  }
}

const MEETING_MINUTES_CONTENT_MAX_LEN = 20000;
const MEETING_MINUTES_CONTENT_ALLOWED_TAGS = ['b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'br', 'p'];

// Khung soạn "Nội Dung Trao Đổi / Kết Luận" (Lập Biên Bản Họp, 11/2026 — theo yêu cầu người dùng "muốn có
// chức năng chỉnh sửa format như Word") — TÁI DÙNG đúng cơ chế đã có cho Nhịp Sống HCRC
// (sanitizeInternalPostHtml() ở trên), chỉ khác allowlist thêm thẻ <u> (gạch chân — có trong bộ nút Biên
// Bản nhưng Nhịp Sống không có) và độ dài tối đa riêng. target = payload (TẠO) hoặc bản ghi đã gộp field
// sửa (SỬA). Chuẩn hoá tại chỗ content — CHỈ áp luật mới khi contentFormat==='html' (khung soạn mới);
// caller nào KHÔNG gửi cờ này (biên bản cũ hiển thị lại là văn bản thuần, hoặc 1 request tự soạn ngoài UI)
// giữ NGUYÊN hành vi cũ — field này trước đây KHÔNG có ràng buộc "bắt buộc" nào ở server (chỉ có `required`
// phía client), không thêm ràng buộc mới ngoài đúng phạm vi khung soạn định dạng mới.
function normalizeMeetingMinutesContent(target) {
  if (target.contentFormat !== 'html') return;
  const clean = sanitizeHtmlLib(String(target.content || ''), {
    allowedTags: MEETING_MINUTES_CONTENT_ALLOWED_TAGS,
    allowedAttributes: {},
    allowedSchemes: [],
    allowProtocolRelative: false,
    transformTags: { div: 'p' },
    disallowedTagsMode: 'discard',
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'template', 'title', 'head', 'svg', 'math']
  }).trim();
  if (!internalPostHtmlToPlainText(clean)) throw new CreateError(400, 'Vui lòng nhập nội dung trao đổi / kết luận');
  if (clean.length > MEETING_MINUTES_CONTENT_MAX_LEN) {
    throw new CreateError(400, `Nội dung quá dài (tối đa ${MEETING_MINUTES_CONTENT_MAX_LEN} ký tự kể cả định dạng)`);
  }
  target.content = clean;
}

// Danh sách tệp ảnh/video của bài — mỗi phần tử PHẢI đúng dạng {fileUrl:string, fileName:string}, fileUrl là
// tệp đã tải lên hệ thống (assertUploadedFileUrl, chặn "javascript:"/URL ngoài) VÀ đúng nhóm đuôi (ảnh chỉ
// .jpg/.jpeg/.png/.webp, video chỉ .mp4/.webm — tên tệp lưu trên đĩa do routes/upload.js sinh giữ nguyên đuôi
// thật đã qua kiểm tra chữ ký). Vượt trần số lượng -> TỪ CHỐI (không âm thầm cắt bớt).
//
// Video nhúng YouTube (9/2026 — server ít dung lượng lưu trữ, cho dán link YouTube SONG SONG với tải tệp):
// CHỈ bật khi gọi với opts.allowYoutube (danh sách videos[]; images[] KHÔNG bao giờ nhận YouTube). Khi bật,
// mỗi phần tử có 2 dạng:
//   - {type:'upload', fileUrl, fileName}  — tệp đã tải lên, validate y như trước.
//   - {type:'youtube', youtubeUrl}        — CHỈ khi type === 'youtube' TƯỜNG MINH; youtubeUrl PHẢI qua
//     isValidYoutubeUrl() (https: + đúng 4 tên miền YouTube), KHÔNG yêu cầu/không giữ fileUrl.
// TƯƠNG THÍCH NGƯỢC: phần tử KHÔNG có type (bản ghi cũ) hoặc type khác 'youtube' -> LUÔN coi là 'upload'
// (bắt buộc fileUrl hợp lệ như cũ) — tuyệt đối không đảo ngược thành mặc định youtube. Trần `max` tính GỘP
// cả 2 dạng (INTERNAL_POST_MAX_VIDEOS = 2 cho tổng upload + youtube).
const INTERNAL_POST_YOUTUBE_URL_MAX_LEN = 500;
function normalizeInternalPostFileList(raw, max, label, extRe, opts) {
  const allowYoutube = !!(opts && opts.allowYoutube);
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new CreateError(400, `${label} không hợp lệ`);
  if (raw.length > max) throw new CreateError(400, `Mỗi bài chỉ được tối đa ${max} ${label.toLowerCase()}`);
  const seen = new Set();
  const out = [];
  raw.forEach((it, idx) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) {
      throw new CreateError(400, `${label} #${idx + 1} không hợp lệ`);
    }
    if (allowYoutube && it.type === 'youtube') {
      const url = typeof it.youtubeUrl === 'string' ? it.youtubeUrl.trim() : '';
      if (!url || url.length > INTERNAL_POST_YOUTUBE_URL_MAX_LEN || !isValidYoutubeUrl(url)) {
        throw new CreateError(400, `${label} #${idx + 1}: link YouTube không hợp lệ (phải là link https:// thuộc youtube.com hoặc youtu.be)`);
      }
      const key = 'yt:' + url;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ type: 'youtube', youtubeUrl: url });
      return;
    }
    if (typeof it.fileUrl !== 'string' || !it.fileUrl || typeof it.fileName !== 'string') {
      throw new CreateError(400, `${label} #${idx + 1} không hợp lệ`);
    }
    assertUploadedFileUrl(it.fileUrl, `${label} #${idx + 1}`);
    if (!extRe.test(it.fileUrl)) throw new CreateError(400, `${label} #${idx + 1} sai định dạng cho phép`);
    if (seen.has(it.fileUrl)) return;
    seen.add(it.fileUrl);
    const item = { fileUrl: it.fileUrl, fileName: it.fileName.trim().slice(0, 200) };
    out.push(allowYoutube ? Object.assign({ type: 'upload' }, item) : item);
  });
  return out;
}

// images[] (tối đa 8) + coverImage (ảnh đại diện RIÊNG — mặc định images[0] nếu tác giả không chọn; nếu có
// chọn thì PHẢI là 1 trong images[] của chính bài) + videos[] (tối đa 2) — 3 field MỚI, TÁCH BIỆT hẳn khỏi
// `attachment` cũ (không gộp/ghi đè attachment — giữ nguyên cho tương thích ngược bài cũ, xem chú thích BUG
// "ảnh chọn được nhưng ko đăng bài được" ở submitInternalPost(), client).
function normalizeInternalPostMedia(target) {
  target.images = normalizeInternalPostFileList(target.images, INTERNAL_POST_MAX_IMAGES, 'Ảnh', INTERNAL_POST_IMAGE_URL_EXT_RE);
  target.videos = normalizeInternalPostFileList(target.videos, INTERNAL_POST_MAX_VIDEOS, 'Video', INTERNAL_POST_VIDEO_URL_EXT_RE, { allowYoutube: true });
  const rawCover = target.coverImage;
  if (rawCover === undefined || rawCover === null || rawCover === '') {
    target.coverImage = target.images[0] || null;
    return;
  }
  if (typeof rawCover !== 'object' || Array.isArray(rawCover) || typeof rawCover.fileUrl !== 'string') {
    throw new CreateError(400, 'Ảnh đại diện không hợp lệ');
  }
  const match = target.images.find(img => img.fileUrl === rawCover.fileUrl);
  if (!match) throw new CreateError(400, 'Ảnh đại diện phải là 1 trong các ảnh của bài viết');
  target.coverImage = match;
}

// Mỗi module: khoá collection AppData, cách lấy phạm vi phòng ban được phép tạo ({all,depts}), tên
// field ghi người tạo, và kiểm tra bổ sung riêng (nếu có) — phần logic chung (xác minh dept, chặn mã
// trùng, gán người tạo) nằm ở validateAndPrepareCreate() bên dưới, dùng chung cho mọi module.
const CREATE_MODULE_CONFIGS = {
  submissions: {
    dbKey: 'submissions',
    // Làm gọn phân quyền Văn Bản Trình (10/2026, "6-module", đã xác nhận): bỏ hẳn submissionCreate
    // {all,depts} (admin chọn phòng ban tạo hộ) — giờ submissionCreate là 1 quyền PHẲNG (boolean) DUY
    // NHẤT, luôn tự khoá đúng phòng ban của chính người trình (forceOwnDept: true, cùng khuôn
    // meetingBook/lib/createValidation.js). getScope() trả rỗng để scopeAllows() dùng đúng nhánh
    // "cùng phòng là được" có sẵn (dept === user.dept) — quyền TẠO thật sự được gác ở extraValidate()
    // bên dưới (forceOwnDept + getScope rỗng khiến scopeAllows() LUÔN qua, không còn ý nghĩa gác quyền).
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Mã tờ trình = HCRC-<mã phòng>-VBT-<số 3 chữ số>, SINH LẠI Ở SERVER (không tin client) — xem
    // lib/recordCodeGen.js. dept đã được validateAndPrepareCreate() xác minh scope ngay trước đó.
    // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "generateCode dùng payload.dept thô chưa ép"): module này
    // có forceOwnDept: true (record.dept CUỐI CÙNG luôn = user.dept, ép ở finalDept — xem
    // validateAndPrepareCreate(), bước SAU generateCode) nhưng generateCode lại chạy TRƯỚC đó và đọc
    // payload.dept THÔ (client gửi, chưa ép) — 1 request tự gửi payload.dept khác phòng ban thật của
    // mình (dù không ảnh hưởng tới record.dept cuối cùng, forceOwnDept vẫn ép đúng) khiến MÃ sinh ra
    // mang viết tắt phòng ban SAI (của payload.dept) dù record THẬT lại thuộc phòng ban khác (user.dept)
    // — nhiễu số thứ tự (computeNextSeqForPrefix) của phòng ban bị "mượn tên" + mã tra cứu gây nhầm lẫn
    // hồ sơ thuộc phòng ban nào. Dùng ĐÚNG user.dept (mirror licenses.generateCode đã làm đúng).
    generateCode: (payload, collection, user, appData) =>
      recordCodeGen.generateHcrcCode(collection, appData, user.dept, 'VBT'),
    // Ghi đè effectiveSteps/effectiveApprovers/selectedApprovalLayers/selectedLayerMembers bằng bản
    // server tự dựng lại + xác minh (xem buildEffectiveSubmissionWorkflowServer) — payload là cùng 1
    // object được validateAndPrepareCreate() dùng để tạo record ngay sau đó, nên sửa tại chỗ ở đây là đủ.
    // appData (workflows/submissionDeptWorkflows/submissionTypeDeptWorkflows/submissionApprovalGroups)
    // do CALLER đọc sẵn từ DB rồi truyền vào (xem validateAndPrepareCreate) — file này không tự đọc DB,
    // để routes/create.js thật VÀ stub test (dùng data in-memory) đều gọi chung được hàm này.
    extraValidate: (payload, collection, user, appData) => {
      // getScope()/forceOwnDept ở trên chỉ còn xác nhận ĐÚNG phòng ban — quyền TẠO thật sự (có được
      // trình hay không) phải gác RIÊNG ở đây (cùng khuôn meetingBook/vppRegistrations.extraValidate).
      if (!user.perms?.admin && !user.perms?.submissionCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo tờ trình');
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'SUBMISSION');
      // "Ngày Mong Muốn Phê Duyệt" (11/2026, tuỳ chọn) — người trình tự đặt mốc MONG MUỐN hồ sơ được
      // duyệt xong; khi có đặt, lib/approvalOverdue.js::computeApprovalOverdueStatus() đếm cảnh báo Quá
      // Hạn Xử Lý theo ĐÚNG mốc này (suốt vòng đời hồ sơ) thay vì mốc step-start-time mặc định. Không
      // bắt buộc — để trống thì cảnh báo vẫn hoạt động y hệt trước đây.
      if (payload.desiredApprovalDate) {
        if (Number.isNaN(new Date(payload.desiredApprovalDate).getTime())) {
          throw new CreateError(400, 'Ngày mong muốn phê duyệt không hợp lệ');
        }
      } else {
        payload.desiredApprovalDate = null;
      }
      // Tệp tờ trình + Tài Liệu Bổ Sung Theo Tờ Trình (#subFile/#subExtraFiles ở index.html) —
      // xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.fileUrl, 'Tệp tờ trình');
      assertUploadedFileUrlList(payload.extraFiles, 'Tài liệu bổ sung theo tờ trình');
      // type/priority/title/content — xem normalizeSubmissionCoreFields() ở đầu file. PHẢI chạy TRƯỚC
      // buildEffectiveSubmissionWorkflowServer() vì hàm đó tra quy trình theo ĐÚNG payload.type.
      normalizeSubmissionCoreFields(payload, appData || {});
      // LỖI ĐÃ VÁ (re-audit lần 6, mức Cao — "Dept-spoofing trong snapshot quy trình duyệt lúc tạo
      // submissions/contracts"): forceOwnDept: true nên dept THẬT lưu vào record luôn là `user.dept`
      // (finalDept, tính ở validateAndPrepareCreate() SAU extraValidate) — nhưng payload.dept ở ĐÂY vẫn
      // là giá trị THÔ client gửi, CHƯA bị ép. Dùng payload.dept để resolve effectiveSteps/
      // effectiveApprovers (snapshot GHI THẲNG vào record, không bao giờ tính lại) nghĩa là 1 tài khoản
      // Phòng B tự soạn `dept: "Phòng A"` sẽ snapshot ĐÚNG người duyệt của Phòng A vào hồ sơ, dù hồ sơ
      // lưu xong vẫn mang dept thật (Phòng B) — nếu người gửi (hoặc đồng phạm) nằm trong quy trình duyệt
      // Phòng A, họ tự duyệt được hồ sơ của chính mình, vượt hẳn quy trình duyệt thật của Phòng B. Dùng
      // user.dept (giá trị xác thực, không thể giả mạo) — mirror đúng meetings.extraValidate ở dưới.
      const effectiveWf = buildEffectiveSubmissionWorkflowServer(
        payload.type, user.dept, payload.selectedApprovalLayers, payload.selectedLayerMembers, appData || {}, payload.approvalLevel
      );
      payload.selectedApprovalLayers = effectiveWf.layerKeys;
      payload.selectedLayerMembers = payload.selectedLayerMembers || {};
      payload.effectiveSteps = effectiveWf.steps;
      payload.effectiveApprovers = effectiveWf.approvers;
      // "Xin ý kiến" (blocking:false) — KHÔNG phải bước duyệt, ghi đè riêng để không tin danh sách
      // client tự gửi (cùng lý do với effectiveSteps/effectiveApprovers ở trên).
      payload.opinionRequestees = effectiveWf.opinionRequestees;
      payload.opinionResponses = [];
      // status/currentStep/history PHẢI gán cứng ở server (khớp doSubmitSubmissionReq() ở index.html,
      // dùng đúng thông tin XÁC THỰC của người gọi thay vì tin currentUser.name/username client tự
      // gửi) — trước đây module này không đụng tới 3 field trạng thái này, 1 request tự soạn (bỏ qua
      // UI) có thể tự đặt sẵn status:"APPROVED" cùng history giả để bỏ qua toàn bộ quy trình duyệt.
      payload.status = 'PENDING';
      payload.currentStep = 1;
      payload.history = [{
        step: 0,
        approver: user.name,
        username: user.username,
        action: 'CREATED',
        comment: 'Khởi tạo và trình duyệt tờ trình mới',
        time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];
    }
  },
  contracts: {
    dbKey: 'contracts',
    // Làm gọn phân quyền Hợp Đồng (10/2026, "6-module", đã xác nhận): bỏ hẳn contractCreate {all,depts}
    // — giờ là 1 quyền phẳng (boolean) DUY NHẤT, luôn tự khoá đúng phòng ban của chính người tạo
    // (forceOwnDept: true, cùng khuôn meetingBook/submissionCreate). getScope() trả rỗng để
    // scopeAllows() dùng đúng nhánh "cùng phòng là được" có sẵn — quyền TẠO thật sự gác ở
    // extraValidate() bên dưới. custodianDept ("Đơn vị tiếp nhận theo dõi & thanh toán") KHÔNG bị ảnh
    // hưởng — vẫn chọn tự do BẤT KỲ phòng ban nào (xem khối custodianDept bên dưới), vì đó là "giao việc
    // cho đơn vị khác", không phải "tạo hồ sơ thay mặt đơn vị khác". canManageContractPayment()
    // (lib/recordActions.js) đã cập nhật để đọc đúng quyền phẳng mới này + custodianDept.
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: null, // Hợp đồng KHÔNG có field creatorName (khớp index.html)
    // Mã hợp đồng GỐC = HCRC-<mã phòng>-<viết tắt Loại Pháp Lý>-<số 3 chữ số>; mã PHỤ LỤC = <mã gốc>-
    // PLHD<số 2 chữ số> (đánh số riêng theo từng hợp đồng gốc) — SINH LẠI Ở SERVER, xem
    // lib/recordCodeGen.js. Phụ lục kế thừa `type` của hợp đồng gốc (extraValidate ép lại ngay sau đó)
    // nên mã gốc đã mang đúng viết tắt loại rồi, không cần tính lại ở đây. Hợp đồng gốc chưa tồn tại ->
    // trả null, để extraValidate ném đúng lỗi "Hợp đồng gốc không tồn tại" như cũ.
    // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "generateCode dùng payload.dept thô chưa ép"): cùng lỗi
    // như submissions ở trên — module này có forceOwnDept: true nhưng nhánh hợp đồng GỐC đọc
    // payload.dept THÔ (chưa ép) để sinh mã, mang viết tắt phòng ban SAI nếu khác user.dept thật.
    generateCode: (payload, collection, user, appData) => {
      if (payload.isAddendum) {
        const root = (collection || []).find(c => c.id === payload.rootContractId && !c.isAddendum);
        return root ? recordCodeGen.generateAddendumCode(collection, root) : null;
      }
      return recordCodeGen.generateContractCode(collection, appData, user.dept, payload.type);
    },
    // 2 luồng tạo hồ sơ hợp đồng/phụ lục (status GÁN Ở SERVER theo ĐÚNG luồng, không tin approvalStatus
    // client gửi — khớp internalPosts SHARE ở trên):
    // 1) isSignedImport=true ("Nhập Hợp Đồng/Phụ Lục Đã Ký" — tab Quản Lý HĐ, index.html
    //    onContractOpModeChange() mode IMPORT_CONTRACT/IMPORT_ADDENDUM): hồ sơ ĐÃ CÓ chữ ký thật ký
    //    ngoài hệ thống, nhập tay để lưu — luôn APPROVED ngay, KHÔNG qua hàng chờ Phê Duyệt, không có
    //    Đợt Thanh Toán riêng (tệp đính kèm CHÍNH LÀ tài liệu đã ký, gán luôn vào signedFileUrl).
    // 2) isSignedImport=false (mặc định — "Tạo Mới"/"Bổ Sung Phụ Lục" ở tab Phê Duyệt): CẢ 2 đều LUÔN
    //    vào hàng chờ PENDING và đi qua ĐÚNG quy trình Phê Duyệt HĐ đã cấu hình (xem
    //    buildEffectiveContractApprovalWorkflowServer ở trên) — KHÔNG còn tự duyệt ngay dù người tạo có
    //    quyền admin/contractApprove (trước đây có short-circuit này, gây đúng lỗi "chưa phê duyệt xong
    //    đã bị chuyển sang Quản Lý HĐ" mà nghiệp vụ yêu cầu sửa). CẢ 2 đều khai được Đợt Thanh Toán.
    // Phụ lục (isAddendum=true, áp dụng cho CẢ 2 luồng trên) chỉ gắn được vào 1 hợp đồng GỐC ĐÃ APPROVED
    // (xem index.html generateAddendumCode()/onContractAddendumTargetChange()).
    extraValidate: (payload, collection, user, appData) => {
      // getScope()/forceOwnDept ở trên chỉ còn xác nhận ĐÚNG phòng ban — quyền TẠO thật sự (có được tạo
      // hồ sơ hợp đồng hay không, cả 2 luồng Phê Duyệt lẫn Nhập Đã Ký) phải gác RIÊNG ở đây (cùng khuôn
      // meetingBook/submissionCreate.extraValidate). isSignedImport còn đòi thêm contractImportSigned
      // riêng (xem khối bên dưới) — 2 quyền ĐỘC LẬP, không quyền nào thay thế được quyền kia.
      if (!user.perms?.admin && !user.perms?.contractCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo hồ sơ hợp đồng');
      }
      const isSignedImport = !!payload.isSignedImport;
      delete payload.isSignedImport; // chỉ là cờ tạm quyết định nhánh xử lý bên dưới, không lưu vào hồ sơ


      // Tệp hợp đồng + Tài liệu ký — kiểm TRƯỚC nhánh isSignedImport bên dưới (nhánh đó gán
      // signedFileUrl = fileUrl nên phải chắc chắn cả 2 đều hợp lệ trước khi sao chép), xem
      // assertUploadedFileUrl().
      assertUploadedFileUrl(payload.fileUrl, 'Tệp hợp đồng');
      assertUploadedFileUrl(payload.signedFileUrl, 'Tài liệu ký');

      // "Ngày Mong Muốn Phê Duyệt" (11/2026, tuỳ chọn) — xem chú thích đầy đủ ở submissions.extraValidate
      // phía trên (cùng cơ chế, dùng chung lib/approvalOverdue.js). Vô hại với nhánh isSignedImport (hồ
      // sơ APPROVED ngay, không bao giờ hiện cảnh báo Quá Hạn Xử Lý vì hàm đó chỉ xét status PENDING).
      if (payload.desiredApprovalDate) {
        if (Number.isNaN(new Date(payload.desiredApprovalDate).getTime())) {
          throw new CreateError(400, 'Ngày mong muốn phê duyệt không hợp lệ');
        }
      } else {
        payload.desiredApprovalDate = null;
      }

      // Trường bổ sung (Biểu Mẫu) — 2 tab CONTRACT_APPROVAL/CONTRACT_MANAGE chung coreKey 'CONTRACT'
      // nhưng RIÊNG danh sách trường bổ sung (xem FORM_TABS ở index.html), khớp đúng modKey client
      // dùng khi gọi collectDynamicFieldsData() theo isSignedImport.
      validateRequiredCustomData(payload.customData, appData?.formTemplates, isSignedImport ? 'CONTRACT_MANAGE' : 'CONTRACT_APPROVAL');

      // Khớp đúng 2 kiểm tra editContract() (lib/recordActions.js) đã có cho nhánh SỬA — trước đây
      // nhánh TẠO MỚI (áp dụng cho cả hợp đồng gốc lẫn phụ lục, cả 2 luồng isSignedImport) không có
      // ràng buộc nào, cho phép tạo hợp đồng "0 đồng"/âm hoặc hết hạn trước khi có hiệu lực đi hết cả
      // quy trình phê duyệt.
      if (payload.startDate && payload.endDate && payload.startDate > payload.endDate) {
        throw new CreateError(400, 'Ngày hiệu lực phải trước ngày hết hạn');
      }
      if (!(Number(payload.amount) > 0)) {
        throw new CreateError(400, 'Giá trị hợp đồng phải lớn hơn 0');
      }

      // custodianDept ("Đơn vị tiếp nhận theo dõi & thanh toán") — chốt NGAY LÚC TẠO, áp dụng CẢ 2
      // luồng (Phê Duyệt lẫn Nhập Đã Ký) vì canManageContractPayment()/canViewContract() (tương ứng ở
      // lib/recordActions.js/lib/recordViewScope.js) đọc field này bất kể hồ sơ tạo qua luồng nào.
      // Không chọn -> mặc định CHÍNH đơn vị tạo (user.dept — module này forceOwnDept: true, record.dept
      // CUỐI CÙNG luôn = user.dept) theo dõi & thanh toán, khớp đúng yêu cầu nghiệp vụ "không chọn đơn
      // vị thì mặc định đơn vị mình sẽ theo dõi và thanh toán" — không bao giờ để trống, tránh phải xử
      // lý null rải rác ở mọi nơi đọc lại field này sau này.
      // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — cùng gốc với "generateCode dùng payload.dept thô chưa
      // ép"): trước đây mặc định/so sánh dùng payload.dept (THÔ, client gửi, KHÔNG phải record.dept
      // thật = user.dept) — 1 request tự gửi payload.dept khác phòng ban mình rồi để trống
      // custodianDept sẽ bị gán NHẦM theo payload.dept giả đó (không qua catalog-check, vì nhánh if
      // dưới chỉ validate khi custodianDept !== payload.dept — tự nó cũng so với giá trị giả). Dùng
      // ĐÚNG user.dept cho cả mặc định lẫn so sánh.
      payload.custodianDept = (payload.custodianDept && String(payload.custodianDept).trim()) || user.dept;
      // Trước đây KHÔNG validate custodianDept khi người tạo CHỦ ĐỘNG chọn 1 đơn vị KHÁC user.dept —
      // chỉ là rủi ro nhập liệu (client tự do gõ/gửi thẳng), không leo thang quyền, nhưng đáng chặn cho
      // sạch dữ liệu. CHỈ validate khi khác user.dept — trường hợp mặc định (không chọn, giữ nguyên
      // user.dept) không cần qua danh mục (đã là phòng ban THẬT của chính người tạo). Cùng khuôn
      // validDepts ở recruitmentJobs.hiringDept/trainingClasses.targetDept trong file này — audit Đợt
      // 5, Giai đoạn 4.
      if (payload.custodianDept !== user.dept) {
        const validCustodianDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
        if (!validCustodianDepts.has(payload.custodianDept)) {
          throw new CreateError(400, `Đơn vị tiếp nhận theo dõi & thanh toán không hợp lệ: ${payload.custodianDept}`);
        }
      }

      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "'type' không đối chiếu danh mục"): mã hợp
      // đồng GỐC (generateCode ở trên -> generateContractCode()/lib/recordCodeGen.js) suy trực tiếp viết
      // tắt từ CHÍNH payload.type này (qua getContractTypeAbbr(), tự rơi về deriveAbbr() nếu type không
      // khớp cấu hình admin — KHÔNG throw), nên trước đây 1 hợp đồng GỐC có thể mang 'type' bịa/không
      // tồn tại trong danh mục (appData.contractTypes) mà vẫn tạo được, sinh ra mã tra cứu sai loại pháp
      // lý. Chỉ áp dụng cho hợp đồng GỐC — phụ lục kế thừa type của root (payload.type = root.type, ngay
      // dưới đây) nên luôn hợp lệ sẵn.
      if (!payload.isAddendum) {
        const validContractTypes = new Set(appData?.contractTypes || []);
        if (validContractTypes.size && !validContractTypes.has(payload.type)) {
          throw new CreateError(400, `Loại pháp lý hợp đồng không hợp lệ: ${payload.type}`);
        }
      }

      if (payload.isAddendum) {
        const root = (collection || []).find(c => c.id === payload.rootContractId && !c.isAddendum);
        if (!root) throw new CreateError(400, 'Hợp đồng gốc không tồn tại');
        if (root.approvalStatus !== 'APPROVED') throw new CreateError(409, 'Chỉ được bổ sung phụ lục cho hợp đồng đã được phê duyệt');
        // LỖI ĐÃ VÁ (re-audit lần 5, mức Thấp — "Tạo Phụ Lục Hợp Đồng không kiểm quyền trên hợp đồng
        // gốc"): CÙNG LỚP LỖI với "Tạo phiên bản Tài Liệu mới không kiểm quyền trên bản gốc" (re-audit
        // lần 5, mức TB, xem docs.extraValidate ở trên — v27.0) — trước đây so `payload.dept` (CLIENT tự
        // gửi, KHÔNG đáng tin) với `root.dept`, trong khi giá trị THỰC SỰ được lưu vào bản ghi lại là
        // `user.dept` (forceOwnDept: true, xem validateAndPrepareCreate() — `finalDept` luôn = user.dept,
        // không đụng gì tới payload.dept). 1 tài khoản Phòng B chỉ cần tự soạn request với
        // `dept: "Phòng A"` (khớp root.dept) là qua được chốt chặn này dù chưa từng thuộc Phòng A — bản
        // ghi lưu xong vẫn mang dept THẬT (Phòng B) của họ, tạo ra 1 phụ lục lệch phòng ban với hợp đồng
        // gốc mà chốt chặn tưởng như đã kiểm đúng lại không hề cản được. So với `user.dept` (giá trị xác
        // thực, không thể giả mạo) mới đúng ý nghĩa "chỉ đúng phòng ban của hợp đồng gốc mới được bổ
        // sung phụ lục".
        if (user.dept !== root.dept) throw new CreateError(400, 'Phòng ban của phụ lục phải khớp với hợp đồng gốc');
        payload.type = root.type;
        // Đơn vị theo dõi & thanh toán của phụ lục PHẢI khớp hợp đồng gốc — cùng 1 hồ sơ hợp đồng chỉ
        // nên có 1 đơn vị custodian xuyên suốt (gốc + mọi phụ lục), tránh phụ lục "trôi" sang custodian
        // khác khiến ai đang theo dõi hợp đồng gốc mất quyền thấy/thao tác phụ lục phát sinh của chính nó.
        if (payload.custodianDept !== root.custodianDept) {
          throw new CreateError(400, 'Đơn vị tiếp nhận theo dõi & thanh toán của phụ lục phải khớp với hợp đồng gốc');
        }
      }

      // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "…/Hợp Đồng", mức Trung bình): nhánh isSignedImport tạo hồ
      // sơ APPROVED NGAY (bỏ qua TOÀN BỘ quy trình Phê Duyệt HĐ) nhưng cờ này do CLIENT gửi và chỉ được
      // gác bằng CHÍNH quyền contractCreate dùng cho hồ sơ thường — nghĩa là BẤT KỲ ai tạo được hợp đồng
      // cũng tạo được luôn hợp đồng "đã ký" không cần ai duyệt. Việc nhập lại hợp đồng ký sẵn ngoài đời
      // là nghiệp vụ THẬT (HR/kế toán) nên KHÔNG chặn hẳn, mà tách thành 1 quyền riêng
      // `contractImportSigned` (cùng khuôn các quyền phẳng khác: licenseCreate/licenseApprove...) — admin
      // cấp riêng cho đúng người được phép. Client cũng đã ẩn hẳn form này khi thiếu quyền (xem
      // setContractSubTab() ở public/js/module-hopdong.js) — đây là điểm gác THẬT.
      if (isSignedImport && !user.perms?.admin && !user.perms?.contractImportSigned) {
        throw new CreateError(403, 'Bạn không có quyền "Nhập Hợp Đồng/Phụ Lục Đã Ký" (hồ sơ nhập theo cách này được duyệt ngay, không qua quy trình Phê Duyệt) — vui lòng liên hệ Quản Trị Viên');
      }

      if (isSignedImport) {
        payload.approvalStatus = 'APPROVED';
        payload.paymentInstallments = [];
        payload.signedFileUrl = payload.fileUrl || null;
        // LỖI ĐÃ VÁ (10/2026, theo yêu cầu người dùng: "muốn có một bước kiểm soát hợp đồng đã ký — vì
        // nếu nhân viên tải một hợp đồng không đúng lên mà không có TP kiểm soát thì gửi thanh toán luôn
        // sao được?"): trước đây nhánh này tự APPROVED Tài liệu ký NGAY LÚC NHẬP, cho phép "Chuyển Sang
        // Thanh Toán" (startContractPayment(), chặn theo signedFileStatus === 'APPROVED') ngay lập tức mà
        // KHÔNG ai kiểm soát — nhân viên tải nhầm file vẫn gửi thanh toán được bình thường. Hồ sơ hợp
        // đồng (approvalStatus) vẫn APPROVED NGAY như cũ (đúng mục đích số hoá hợp đồng giấy đã ký sẵn
        // ngoài hệ thống — không cần duyệt lại "có nên ký hợp đồng này không"), nhưng Tài liệu ký giờ
        // PHẢI qua ĐÚNG quy trình duyệt Tài Liệu Ký (contractManageDeptWorkflows[dept]) như mọi lần
        // upload thường — set PENDING + currentStep/history/uploadedBy y hệt uploadContractSignedFile()
        // (lib/recordActions.js) thay vì tự APPROVED. startContractPayment() đã sẵn chặn cứng
        // signedFileStatus !== 'APPROVED' nên tự động được bảo vệ, không cần sửa gì thêm ở đó.
        if (payload.signedFileUrl) {
          // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng, rà soát "quy trình phê duyệt thiếu/khoá người
          // duyệt"): nhánh này đưa thẳng signedFileStatus về PENDING giống uploadContractSignedFile()
          // (lib/recordActions.js) nhưng TRƯỚC ĐÂY không hề kiểm tra phòng ban này đã có người duyệt
          // "Tài liệu ký" hợp lệ hay chưa — hồ sơ "nhập kèm tài liệu ký" vẫn tạo được dù sẽ không ai duyệt
          // được. Chặn NGAY TẠI ĐÂY, cùng hàm findMissingApproverStep('contractsSignedFile', ...) đã
          // dùng ở uploadContractSignedFile() — 2 đường tạo ra PENDING của CÙNG quy trình này giờ đều
          // được bảo vệ như nhau.
          // LỖI ĐÃ VÁ (re-audit lần 7, mức TB — "contracts.extraValidate isSignedImport dùng payload.dept
          // thô cho findMissingApproverStep"): sót lại từ bản vá v27.29 (chỉ sửa 4 vị trí khác cùng lỗi
          // dept-spoofing trong hàm này). contracts có forceOwnDept: true nên dept THẬT của record CUỐI
          // CÙNG luôn là user.dept (finalDept, tính SAU extraValidate ở validateAndPrepareCreate()) —
          // nhưng tại ĐÂY payload.dept vẫn là giá trị THÔ client gửi. resolveContractManageWorkflow()
          // (lib/workflowEngine.js) đọc `item.dept` để tra contractManageDeptWorkflows — truyền payload
          // thẳng (dept giả) cho phép 1 request tự gửi payload.dept = "phòng có approver hợp lệ" để vượt
          // chốt chặn này, trong khi record thật sau khi lưu lại mang dept = user.dept (phòng KHÔNG có
          // approver hợp lệ) — tạo ra đúng hồ sơ signedFileStatus=PENDING mồ côi mà chốt chặn này được
          // thêm vào để ngăn. Dùng user.dept (mirror đúng cách v27.29 đã sửa 4 vị trí khác).
          const { findMissingApproverStep } = require('./workflowEngine'); // require trễ — tránh vòng lặp
          const missing = findMissingApproverStep('contractsSignedFile', { ...payload, dept: user.dept }, appData);
          if (missing) {
            const message = `Phòng ban "${user.dept}" — Bước ${missing.order} (${missing.name}) của quy trình duyệt Tài liệu ký chưa có người duyệt hợp lệ (chưa cấu hình, hoặc người được chọn đã bị khoá tài khoản/nghỉ việc/không còn tồn tại) — nhập kèm tài liệu ký lúc này sẽ không ai duyệt được. Vui lòng liên hệ Quản Trị Viên cấu hình tại Hệ Thống > Quy Trình Duyệt trước khi nhập, hoặc để trống Tài liệu ký và tải lên sau.`;
            const { notifyAdminsNoApprover } = require('./recordActions'); // require trễ — tránh vòng lặp
            notifyAdminsNoApprover(appData, 'Tài liệu ký Hợp Đồng', user, message);
            throw new CreateError(409, message);
          }
          payload.signedFileStatus = 'PENDING';
          payload.signedFileCurrentStep = 1;
          payload.signedFileHistory = [];
          payload.signedFileName = payload.fileName || null;
          payload.signedFileType = payload.fileType || null;
          payload.signedCustomData = payload.customData || {};
          payload.signedUploadedBy = user.username;
          payload.signedUploadedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        } else {
          payload.signedFileStatus = null;
        }
      } else {
        // paymentInstallments áp dụng cho CẢ hợp đồng gốc lẫn phụ lục — phụ lục có thể phát sinh thanh
        // toán riêng (VD bổ sung khối lượng/giá trị), khi đó "Xác nhận đề nghị thanh toán" sẽ hiện đúng
        // 2 dòng tách biệt (mã hợp đồng gốc + mã phụ lục), theo dõi/xác nhận độc lập nhau (xem
        // startContractPayment() ở lib/recordActions.js — sourceId/sourceCode luôn theo ĐÚNG bản ghi
        // đang chuyển sang thanh toán, gốc hay phụ lục không khác gì nhau).
        const rawInstallments = Array.isArray(payload.paymentInstallments) ? payload.paymentInstallments : [];
        payload.paymentInstallments = rawInstallments.map(it => ({
          description: (it?.description || '').trim(), amount: Number(it?.amount) || 0, dueDate: it?.dueDate || ''
        }));
        // Khớp buildPaymentInstallments()/confirmPaymentInstallment() ở lib/recordActions.js — khai
        // đủ hết các đợt (confirmed=true) là hệ thống coi hợp đồng "Đã thanh toán" toàn bộ, nên tổng
        // các đợt khai lúc tạo PHẢI khớp đúng giá trị hợp đồng, không thì có thể xác nhận "đã thanh
        // toán xong" dù mới thu một phần nhỏ.
        if (payload.paymentInstallments.length) {
          // Trước đây chỉ kiểm tra TỔNG khớp giá trị hợp đồng — cho phép khai 1 đợt "khống" giá trị
          // lớn và 1 đợt bù âm để tổng vẫn khớp, phá vỡ đúng mục đích của kiểm tra tổng (kế toán xác
          // nhận riêng từng đợt, không xét dấu). Mỗi đợt phải dương thì tổng khớp mới thật sự có ý nghĩa.
          if (payload.paymentInstallments.some(it => !(it.amount > 0))) {
            throw new CreateError(400, 'Mỗi đợt thanh toán phải có số tiền lớn hơn 0');
          }
          const sum = payload.paymentInstallments.reduce((s, it) => s + it.amount, 0);
          const total = Number(payload.amount) || 0;
          if (Math.abs(sum - total) > 1) {
            throw new CreateError(400, `Tổng các đợt thanh toán (${sum.toLocaleString('vi-VN')}) phải khớp với giá trị hợp đồng (${total.toLocaleString('vi-VN')})`);
          }
        }
        // LỖI ĐÃ VÁ (re-audit lần 6, mức Cao — "Dept-spoofing trong snapshot quy trình duyệt lúc tạo
        // submissions/contracts"): cùng gốc với bản vá dept-spoofing ở nhánh addendum phía trên (v27.6)
        // nhưng ở ĐÂY còn nghiêm trọng hơn — không chỉ sai mã/dept hiển thị mà SNAPSHOT THẲNG
        // effectiveSteps/effectiveApprovers (người duyệt THẬT, GHI CỨNG vào record, không bao giờ tính
        // lại) theo payload.dept (client gửi, CHƯA bị ép — chỉ ép thành user.dept ở finalDept, bước CUỐI
        // của validateAndPrepareCreate()). 1 tài khoản Phòng B tự soạn `dept: "Phòng A"` sẽ snapshot
        // ĐÚNG người duyệt của Phòng A vào hồ sơ — hồ sơ lưu xong vẫn mang dept thật (Phòng B) nhưng
        // effectiveApprovers lại là người Phòng A; nếu người gửi (hoặc đồng phạm) nằm trong quy trình
        // duyệt Phòng A, họ tự duyệt được hồ sơ của chính mình — vượt hẳn quy trình duyệt thật của
        // Phòng B. Dùng user.dept (giá trị xác thực) — áp dụng cho CẢ hợp đồng gốc lẫn phụ lục (nhánh
        // isAddendum đã ép payload.type=root.type nhưng KHÔNG đụng payload.dept, nên vẫn đi qua đúng
        // đoạn code này).
        const effectiveWf = buildEffectiveContractApprovalWorkflowServer(
          payload.type, user.dept, payload.selectedApprovalLayers, payload.selectedLayerMembers, appData || {}, payload.approvalLevel
        );
        payload.approvalStatus = 'PENDING';
        payload.currentStep = 1;
        payload.history = [];
        payload.selectedApprovalLayers = effectiveWf.layerKeys;
        payload.selectedLayerMembers = payload.selectedLayerMembers || {};
        payload.effectiveSteps = effectiveWf.steps;
        payload.effectiveApprovers = effectiveWf.approvers;
      }
      // paymentStatus áp dụng cho CẢ hợp đồng gốc lẫn phụ lục (mỗi bản ghi theo dõi thanh toán độc lập
      // của chính nó). LỖI ĐÃ VÁ (phản hồi người dùng thật kèm ảnh chụp màn hình, 10/2026 — "lập thanh
      // toán mặc định đổi trạng thái đã hoàn thành"): trước đây hồ sơ "📥 Nhập Hợp Đồng Đã Ký" (isSignedImport,
      // nhập tay hồ sơ đã ký sẵn NGOÀI hệ thống) bị gán cứng paymentStatus = DA_THANH_TOAN NGAY LÚC NHẬP,
      // đánh đồng "đã ký" với "đã thanh toán" — khiến người dùng nhập xong 1 hợp đồng (chưa hề đụng tới
      // "🧾 Lập Thanh Toán") đã thấy cột Thanh Toán hiện sẵn "Đã thanh toán", và nếu bấm "🧾 Lập Thanh Toán"
      // tiếp (hợp đồng Định kỳ vẫn cho phép mở chu kỳ mới dù đang DA_THANH_TOAN) thì nhãn đó vẫn còn
      // nguyên — nhìn như vừa Lập Thanh Toán là tự động "hoàn thành" ngay, dù luồng NHÁP->PENDING->
      // APPROVED->PAID của BẢN THÂN đề nghị thanh toán (paymentRequests.status) vẫn đúng 100% (đã xác minh
      // lại bằng Playwright chạy thật). Nay LUÔN bắt đầu ở CHUA_THANH_TOAN bất kể nhập tay hay tạo mới đi
      // duyệt — muốn đánh dấu đã thanh toán phải đi đúng luồng 🧾 Lập Thanh Toán -> duyệt -> Xác Nhận như
      // hợp đồng thường, không còn suy đoán hộ từ việc hồ sơ là "đã ký sẵn" nữa.
      payload.paymentStatus = 'CHUA_THANH_TOAN';
      // Loại Thanh Toán — "Thanh toán 1 lần" (mặc định, tương thích ngược 100% với hồ sơ cũ chưa từng có
      // field này) hoặc "Thanh toán định kỳ" (cho phép "Lập Thanh Toán" LẶP LẠI mỗi khi 1 chu kỳ hoàn tất
      // — xem startContractPayment()/confirmPaymentInstallment() ở lib/recordActions.js). Gán cứng ở
      // server (không tin giá trị lạ client gửi) — bất kỳ giá trị nào khác 'PERIODIC' đều coi là ONE_TIME.
      payload.paymentType = payload.paymentType === 'PERIODIC' ? 'PERIODIC' : 'ONE_TIME';
    }
  },
  meetings: {
    dbKey: 'meetings',
    // Làm gọn phân quyền Phòng Họp (10/2026, yêu cầu người dùng — đã xác nhận, xem lib ghi chú tại
    // defaultNewUserPerms()): bỏ bảng chọn phòng ban (meetingBookScope {all,depts}) + quyền meetingView
    // riêng, gộp lại thành 1 công tắc phẳng DUY NHẤT `meetingBook` — tự khoá đúng phòng ban của người
    // đăng ký (forceOwnDept: true, giống khuôn vppRegistrations/itSupportTickets...), KHÔNG cho admin
    // cấu hình "đăng ký hộ phòng ban khác" nữa. getScope trả về {} vì scopeAllows() luôn tự cho qua khi
    // dept === user.dept (nhánh "cùng phòng là được", xem scopeAllows() đầu file) — quyền THẬT nằm ở
    // nhánh kiểm tra user.perms?.meetingBook ngay trong extraValidate bên dưới (CÙNG khuôn
    // vppRegistrations.extraValidate kiểm tra vppManage).
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Trùng phòng/khung giờ là kiểm tra khoảng thời gian CHỒNG LẤN — không diễn đạt được bằng 1 UNIQUE
    // INDEX như trùng "Code" ở các module khác, nên chỉ kiểm tra ở tầng ứng dụng (findMeetingConflict)
    // không đủ chặn 2 request tạo lịch trùng phòng CÙNG LÚC (race thật). getLockKey báo cho
    // routes/create.js biết cần khoá nghiêm túc theo PHÒNG HỌP (sp_getapplock, xem
    // lib/recordStore.js createForCollectionSerialized) trong suốt lúc đọc-kiểm tra-ghi, thay vì
    // createForCollection() thường (chỉ có DB unique index chặn trùng Code, không chặn được kiểu
    // trùng lặp này).
    getLockKey: (payload) => `meeting_room:${payload.room}`,
    // Trước đây "giờ bắt đầu < giờ kết thúc" chỉ được kiểm tra ở trình duyệt — request tự soạn gửi giờ
    // sai định dạng hoặc kết thúc trước bắt đầu vẫn qua được, và tệ hơn: new Date(...).getTime() trả về
    // NaN cho giờ sai định dạng, mọi phép so sánh với NaN đều false nên findMeetingConflict() (dưới)
    // kết luận "không trùng" cho MỌI trường hợp giờ lỗi định dạng — vượt qua luôn cơ chế khoá-theo-phòng.
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.meetingBook) {
        throw new CreateError(403, 'Bạn không có quyền đăng ký phòng họp');
      }
      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng, rà soát "quy trình phê duyệt thiếu/khoá người
      // duyệt"): meetings KHÔNG đi qua findMissingApproverStep() (dùng quyền PHẲNG meetingApprove, xem
      // canDecideMeeting()/lib/recordActions.js) nên trước đây KHÔNG hề có lớp chặn nào — nếu chưa từng
      // có ai được cấp meetingApprove, lịch họp vẫn đăng ký "thành công" rồi treo PENDING vĩnh viễn,
      // không ai duyệt được. forceOwnDept: true nên dùng ĐÚNG user.dept (không phải payload.dept — chưa
      // chắc client gửi, màn đăng ký không có ô chọn phòng ban). Tham số dept chỉ còn giữ cho khớp chữ ký
      // hàm (11/2026 đã bỏ nhánh meetingDeptWorkflows theo phòng ban — meetingApprove áp dụng chung toàn
      // công ty, không phân biệt phòng ban nữa).
      const { hasAnyValidMeetingApprover, notifyAdminsNoApprover } = require('./recordActions'); // require trễ — tránh vòng lặp
      if (!hasAnyValidMeetingApprover(user.dept, appData)) {
        const message = `Chưa có ai được cấp quyền duyệt lịch họp (meetingApprove) — không thể gửi đăng ký. Vui lòng liên hệ Quản Trị Viên cấu hình trước khi đăng ký.`;
        notifyAdminsNoApprover(appData, 'Lịch Phòng Họp', user, message);
        throw new CreateError(409, message);
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'MEETING_ROOM');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): payload.room trước đây KHÔNG được đối chiếu với
      // danh mục DB.meetingRooms — client chỉ có 1 <select> chọn từ danh mục, nhưng 1 request tự soạn có
      // thể gửi bất kỳ chuỗi nào làm "phòng". findMeetingConflict() (dưới) so trùng theo ĐÚNG chuỗi
      // room, nên 1 phòng bịa không bao giờ trùng lịch với phòng thật nào — hồ sơ vẫn tạo được, hiện
      // trong danh sách/báo cáo với tên phòng không có thật, gây nhiễu dữ liệu và né được cơ chế khoá
      // trùng-khung-giờ của phòng thật (đổi payload.room khác đi mỗi lần coi như không giới hạn).
      const validRoomNames = (appData?.meetingRooms || []).map((r) => r.name);
      if (!validRoomNames.includes(payload.room)) {
        throw new CreateError(400, `Phòng họp "${payload.room}" không có trong danh mục — vui lòng chọn lại`);
      }
      const newStart = new Date(payload.startTime).getTime();
      const newEnd = new Date(payload.endTime).getTime();
      if (!Number.isFinite(newStart) || !Number.isFinite(newEnd)) {
        throw new CreateError(400, 'Thời gian bắt đầu/kết thúc không hợp lệ');
      }
      if (newStart >= newEnd) {
        throw new CreateError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
      }
      const pastError = pastStartError(payload.startTime, 'Giờ bắt đầu cuộc họp');
      if (pastError) throw new CreateError(400, pastError);
      // Số người tham dự — trước đây chỉ client tự làm tròn về 1 khi rỗng/lỗi (parseInt(...)||1,
      // module-phonghop.js), server nhận nguyên giá trị không kiểm gì — 1 request tự soạn gửi được số 0/
      // âm/thập phân/chuỗi không phải số. Chưa có tính năng giới hạn sức chứa phòng nào đọc field này
      // (chỉ hiển thị), nên đây thuần là chặn dữ liệu vô lý, không phải lỗ hổng bỏ qua kiểm tra nghiệp vụ
      // thật — rà soát bảo mật trước golive (9/2026, mức Thấp).
      const attendees = Number(payload.attendees);
      payload.attendees = Number.isFinite(attendees) && attendees >= 1 ? Math.floor(attendees) : 1;
      const conflict = findMeetingConflict(collection, payload.room, payload.startTime, payload.endTime);
      if (conflict) {
        // LỖI ĐÃ VÁ (re-audit lần 4, mức TB): KHÔNG nêu conflict.code trong thông báo — người gửi request
        // này có thể hoàn toàn không có quyền xem lịch họp đó (canViewMeeting() ở lib/recordViewScope.js
        // gác riêng theo phòng ban/người tạo/tham dự), nhưng check trùng phòng này đọc TOÀN BỘ collection
        // không lọc quyền (đúng — phải biết lịch của MỌI phòng ban để chặn trùng thật). Nêu mã lịch cụ thể
        // sẽ lộ sự tồn tại + mã hồ sơ của 1 cuộc họp phòng ban khác cho người không có quyền xem nó.
        throw new CreateError(409, `Phòng "${payload.room}" đã có lịch trùng khung giờ này`);
      }
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 10/2026, mức Cao): meetings là module DUY NHẤT trong
      // CREATE_MODULE_CONFIGS KHÔNG gán cứng trạng thái ở server (carRegs/officeReqs/docs/submissions/
      // vppRegistrations... đều có) — validateAndPrepareCreate() trải NGUYÊN payload client vào bản ghi,
      // nên 1 request tự soạn của bất kỳ ai có meetingBookScope chỉ cần gửi kèm
      // {status:'APPROVED', approvedBy:'tgd', approvedByName:'Tổng Giám Đốc'} là có ngay 1 lịch họp
      // "đã được duyệt" bởi người mình tự khai, bỏ qua hoàn toàn quyền meetingApprove
      // (routes/meetingActions.js). 3 field approvedBy/approvedByName/approvedAt CHỈ được ghi ở đúng
      // nhánh duyệt thật (routes/meetingActions.js, lấy từ phiên đăng nhập) — xoá hẳn khỏi payload lúc
      // tạo, cùng khuôn "status/currentStep/history gán cứng" ở carRegs ngay dưới.
      payload.participants = cleanParticipants(payload.participants, appData?.users, user.username);
      delete payload.invite; // chỉ jobs/eventInviteMail.js được ghi
      payload.status = 'PENDING';
      delete payload.approvedBy;
      delete payload.approvedByName;
      delete payload.approvedAt;
    }
  },
  carRegs: {
    dbKey: 'carRegs',
    // Làm gọn phân quyền Đăng Ký Xe (10/2026, "6-module", đã xác nhận): bỏ hẳn carCreate {all,depts} —
    // giờ là 1 quyền phẳng (boolean) DUY NHẤT, luôn tự khoá đúng phòng ban của chính người tạo
    // (forceOwnDept: true, cùng khuôn meetingBook/submissionCreate/contractCreate). getScope() trả rỗng
    // để scopeAllows() dùng đúng nhánh "cùng phòng là được" có sẵn — quyền TẠO thật sự gác ở
    // extraValidate() bên dưới. carDispatch (Người Điều Hành Xe)/carReportView (Xem Báo Cáo) là 2 quyền
    // phẳng RIÊNG, ĐỘC LẬP, không bị ảnh hưởng.
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Khớp đúng lỗ hổng đã vá cho meetings ở trên (findMeetingConflict + NaN) — carRegs cũng có
    // startTime/endTime (xem index.html #carStartTime/#carEndTime) nhưng trước đây CHƯA từng được kiểm
    // tra lại ở server: request tự soạn gửi giờ kết thúc trước giờ bắt đầu (hoặc sai định dạng) vẫn tạo
    // được phiếu đăng ký xe, và biển số gán sau đó ở bước duyệt (findCarPlateConflict()) dùng chính
    // startTime/endTime này để so trùng khung giờ — new Date(...).getTime() trả NaN cho giờ sai định
    // dạng khiến MỌI so sánh thời gian đều false, "chưa từng trùng" với bất kỳ phiếu nào khác.
    extraValidate: (payload, collection, user, appData) => {
      // getScope()/forceOwnDept ở trên chỉ còn xác nhận ĐÚNG phòng ban — quyền TẠO thật sự (có được tạo
      // phiếu đăng ký xe hay không) phải gác RIÊNG ở đây (cùng khuôn meetingBook/submissionCreate/
      // contractCreate.extraValidate).
      if (!user.perms?.admin && !user.perms?.carCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo đăng ký xe');
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'CAR');
      // Phiếu đăng ký xe có field fileUrl trong mô hình dữ liệu (lib/fileAuthz.js tra ngược
      // carRegs theo fileUrl) — xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm phiếu đăng ký xe');
      const newStart = new Date(payload.startTime).getTime();
      const newEnd = new Date(payload.endTime).getTime();
      if (!Number.isFinite(newStart) || !Number.isFinite(newEnd)) {
        throw new CreateError(400, 'Thời gian bắt đầu/kết thúc không hợp lệ');
      }
      if (newStart >= newEnd) {
        throw new CreateError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
      }
      const pastError = pastStartError(payload.startTime, 'Giờ xuất phát');
      if (pastError) throw new CreateError(400, pastError);
      // Input client (#carKm) không có "min", parseFloat(...)||0 vẫn chấp nhận số âm bình thường —
      // server chưa từng kiểm tra lại, số km âm khi duyệt sẽ cộng dồn làm sai lệch "Tổng số km" ở
      // Dashboard (không có cách nào phát hiện qua giao diện thường).
      if (payload.km !== undefined && Number(payload.km) < 0) {
        throw new CreateError(400, 'Số KM dự kiến không được là số âm');
      }
      // "Số Lượng Người Đi" (SL, yêu cầu nghiệp vụ 11/2026 "Ghép Xe Chung") — số đếm THẬT, bắt buộc, khác
      // field passengers (text tự do, không đáng tin cho mục đích so sánh/tính toán — xem chú thích tại
      // #carPassengerCount ở carSection.html). Người Điều Hành Xe cần số này để quyết định ghép 2 chuyến
      // ít người vào chung 1 xe (combineCarTrips() ở lib/recordActions.js) — không tạo được phiếu thiếu
      // số này, không cho điền tay số âm/0/không phải số.
      const passengerCount = Number(payload.passengerCount);
      if (!Number.isInteger(passengerCount) || passengerCount < 1) {
        throw new CreateError(400, 'Vui lòng nhập Số Lượng Người Đi (số nguyên ≥ 1)');
      }
      payload.passengerCount = passengerCount;
      // Lộ trình nhiều điểm (Điểm xuất phát + N điểm tiếp theo) thay cho 1 ô text tự do trước đây — vẫn
      // tính lại payload.destination (nối các điểm bằng " → ") để KHÔNG phải sửa mọi chỗ đang đọc thẳng
      // c.destination để hiển thị (bảng danh sách, phiếu in, email thông báo...).
      const points = (Array.isArray(payload.routePoints) ? payload.routePoints : [])
        .map(p => String(p || '').trim()).filter(Boolean);
      if (points.length < 2) {
        throw new CreateError(400, 'Vui lòng nhập ít nhất Điểm xuất phát và 1 điểm đến');
      }
      payload.routePoints = points;
      payload.destination = points.join(' → ');
      // status/currentStep/history PHẢI gán cứng ở server (cùng khuôn docs/submissions/itPriceApprovals/
      // contracts ở trên) — trước đây module này KHÔNG đụng tới 3 field trạng thái này dù client vẫn gửi
      // kèm (xem confirmCreateCarReg() ở index.html), nên 1 request tự soạn (bỏ qua UI) có thể tự đặt
      // sẵn status:"APPROVED" cùng history giả để bỏ qua TOÀN BỘ quy trình duyệt xe của phòng ban.
      payload.participants = cleanParticipants(payload.participants, appData?.users, user.username);
      delete payload.invite;
      payload.status = 'PENDING';
      payload.currentStep = 1;
      payload.history = [];
      // "Nhóm Phê Duyệt Cuối" (10/2026) — xem chú thích đầy đủ ở docs.extraValidate() phía trên.
      const extraApproval = prepareExtraApprovalSelectionForCreate('CAR', payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  officeReqs: {
    dbKey: 'officeReqs',
    // Làm gọn phân quyền Văn Phòng (10/2026, "6-module", đã xác nhận — RÀ SOÁT KỸ vì ảnh hưởng trực
    // tiếp đến quyền thanh toán): bỏ hẳn officeCreate {all,depts} — giờ là 1 quyền phẳng (boolean) DUY
    // NHẤT, luôn tự khoá đúng phòng ban của chính người tạo (forceOwnDept: true, cùng khuôn
    // meetingBook/submissionCreate/contractCreate/carCreate). getScope() trả rỗng để scopeAllows() dùng
    // đúng nhánh "cùng phòng là được" có sẵn — quyền TẠO thật sự gác ở extraValidate() bên dưới, CỘNG
    // THÊM (không thay thế) officeBuy/officeFix theo đúng subType như trước. canManageOfficePayment()
    // (lib/recordActions.js) đã cập nhật để đọc đúng quyền phẳng mới này — officeReqs KHÔNG có khái
    // niệm custodianDept (khác Hợp Đồng), nên chỉ cần kiểm officeCreate + cùng phòng ban (item.dept).
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      // getScope()/forceOwnDept ở trên chỉ còn xác nhận ĐÚNG phòng ban — quyền TẠO thật sự (có được tạo
      // đề xuất văn phòng hay không) phải gác RIÊNG ở đây (cùng khuôn meetingBook/submissionCreate/
      // contractCreate/carCreate.extraValidate), CỘNG THÊM đúng cờ theo subType (officeBuy/officeFix)
      // như hành vi cũ — 2 lớp kiểm ĐỘC LẬP, không lớp nào thay thế được lớp kia.
      if (!user.perms?.admin && !user.perms?.officeCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo đề xuất văn phòng');
      }
      const flag = OFFICE_SUBTYPE_TO_PERM_FLAG[payload.subType];
      if (!flag) throw new CreateError(400, `Loại đề xuất văn phòng không hợp lệ: ${payload.subType}`);
      if (!user.perms?.admin && !user.perms?.[flag]) {
        throw new CreateError(403, 'Bạn không có quyền tạo đề xuất văn phòng loại này');
      }
      // Kỹ Thuật Xác Nhận (11/2026, CHỈ Sửa Chữa VP): ngay lúc TẠO, người đề xuất BẮT BUỘC chọn loại kỹ
      // thuật (IT/Máy Móc-Thiết Bị) + ĐÚNG 1 người đã được admin cấp quyền tương ứng (officeFixTechIT/
      // officeFixTechMechanical, cây phân quyền mục 7) — hồ sơ sẽ tự chèn thêm 1 bước duyệt bắt buộc
      // NGAY SAU bước 1 cho đúng người này (xem insertOfficeFixTechStep() ở lib/workflowEngine.js).
      // Server tự tra lại username/quyền tương ứng, KHÔNG tin tên hiển thị client gửi kèm (mirror đúng
      // khuôn lái xe carRegs). KHÔNG import hằng số từ workflowEngine.js ở đây — workflowEngine.js đã
      // require('./createValidation') (xem đầu file), require ngược lại sẽ tạo vòng lặp.
      if (payload.subType === 'SUA_CHUA') {
        const techType = payload.techType;
        if (techType !== 'IT' && techType !== 'MECHANICAL') {
          throw new CreateError(400, 'Vui lòng chọn Loại Kỹ Thuật Xác Nhận (IT hoặc Máy Móc/Thiết Bị)');
        }
        const permKey = techType === 'IT' ? 'officeFixTechIT' : 'officeFixTechMechanical';
        const assignedUsername = String(payload.techAssignedTo || '').trim();
        if (!assignedUsername) throw new CreateError(400, 'Vui lòng chọn Người Xác Nhận Kỹ Thuật');
        const assignedUser = (appData?.users || []).find(u => u && u.username === assignedUsername && u.active !== false);
        if (!assignedUser || !assignedUser.perms?.[permKey]) {
          throw new CreateError(400, 'Người Xác Nhận Kỹ Thuật không hợp lệ (chưa được cấp đúng quyền, hoặc tài khoản đã khoá)');
        }
        if (assignedUser.username === user.username) {
          throw new CreateError(400, 'Không thể tự chọn chính mình làm Người Xác Nhận Kỹ Thuật');
        }
        // LỖI ĐÃ VÁ (đợt audit v25.51→v25.63, mức Trung bình): trước đây không chặn chọn CHÍNH
        // Trưởng Phòng (approver bước 1 của phòng ban này) làm Người Xác Nhận Kỹ Thuật — người đó
        // duyệt bước 1 rồi tự duyệt luôn bước 2 (Kỹ Thuật Xác Nhận) của CHÍNH hồ sơ mình vừa duyệt,
        // mất hẳn ý nghĩa "đánh giá kỹ thuật độc lập". Dùng resolveStepApproverUsernames() (lib/
        // positionApprovers.js, ĐIỂM TRA CỨU DÙNG CHUNG an toàn với cả POSITION/flat mode) để lấy
        // đúng danh sách approver bước 1 của phòng ban hồ sơ, mirror cách workflowEngine.js tính.
        // LỖI ĐÃ VÁ (re-audit lần 8, mức TB — "dùng payload.dept thô cho check Kỹ Thuật Xác Nhận độc
        // lập"): officeReqs có forceOwnDept: true nên dept THẬT lưu vào bản ghi CUỐI CÙNG luôn là
        // `user.dept` (xem validateAndPrepareCreate() — extraValidate() chạy TRƯỚC khi finalDept được
        // chốt, payload.dept lúc này VẪN còn là giá trị thô client tự gửi, chưa bị ép). Dùng
        // `payload.dept` (có thể là 1 chuỗi bịa/phòng ban khác) để tra `officeFixDeptWorkflows` khiến
        // check tự trúng SAI phòng ban — 1 request tự soạn gửi `dept` khác đi (VD phòng chưa cấu hình
        // workflow, hoặc phòng không có Trưởng Phòng này) sẽ luôn qua được bước chặn này dù người được
        // chọn làm Kỹ Thuật Xác Nhận THẬT RA chính là Trưởng Phòng duyệt bước 1 của phòng ban THẬT
        // (user.dept) — mất tác dụng "đánh giá kỹ thuật độc lập". Dùng đúng `user.dept`, cùng khuôn
        // contracts.extraValidate đã vá (re-audit lần 7, mục #173).
        const step1Approvers = resolveStepApproverUsernames(
          appData?.officeFixDeptWorkflows?.[user.dept], 1, appData?.users);
        if (step1Approvers.includes(assignedUser.username)) {
          throw new CreateError(400, 'Người Xác Nhận Kỹ Thuật không được là Trưởng Phòng duyệt bước 1 của phòng ban này (đánh giá kỹ thuật cần độc lập)');
        }
        payload.techType = techType;
        payload.techAssignedTo = assignedUser.username;
        payload.techAssignedToName = assignedUser.name;
      } else {
        delete payload.techType;
        delete payload.techAssignedTo;
        delete payload.techAssignedToName;
      }
      // Trường bổ sung (Biểu Mẫu) — cả 2 sub-tab còn lại (MUA_BAN/SUA_CHUA) chung coreKey 'OFFICE' nhưng
      // RIÊNG danh sách trường bổ sung theo đúng subType, khớp modKey client dùng khi gọi
      // collectDynamicFieldsData(activeOfficeSubTab) (xem FORM_TABS ở index.html).
      validateRequiredCustomData(payload.customData, appData?.formTemplates, payload.subType);
      // Tệp đề xuất + Tài liệu ký (uploadOfficeSignedFile() ở lib/recordActions.js ghi vào cùng bản
      // ghi này, lib/fileAuthz.js tra ngược officeReqs theo CẢ 2 field) — xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm đề xuất');
      assertUploadedFileUrl(payload.signedFileUrl, 'Tài liệu ký');
      // Tệp Đính Kèm Đề Xuất (11/2026) — TUỲ CHỌN, multi-file, mirror ĐÚNG submissions.extraFiles ở trên
      // (cùng assertUploadedFileUrlList() + giới hạn 20 tệp/hồ sơ).
      assertUploadedFileUrlList(payload.extraFiles, 'Tệp đính kèm đề xuất');
      payload.extraFiles = Array.isArray(payload.extraFiles) ? payload.extraFiles.slice(0, 20) : [];
      // "Mua Sắm" tự tính amount = tổng (Số lượng × Đơn giá) của từng hạng mục ở CLIENT (xem
      // recalcOfficeItemsTotal() ở index.html) rồi gửi kèm cả amount lẫn items — trước đây server tin
      // nguyên payload.amount, không tính lại từ items: request tự soạn gửi items thật (số nhỏ) kèm
      // amount khống (số lớn hơn nhiều, hoặc âm) vẫn được lưu y nguyên. Tính lại từ items ở đây (không
      // tin số amount client gửi) khi có items; luôn chặn amount âm cho cả 2 nhánh (Mua Sắm/Sửa Chữa-
      // Đầu Tư, nhánh sau nhập tay 1 ô số nên parseFloat vẫn cho ra số âm bình thường).
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình-Cao): cơ chế "tính lại amount
      // từ items, không tin số client gửi" ngay dưới đây trước đây CHỈ áp dụng khi payload.items là mảng
      // KHÔNG RỖNG — không có nhánh nào bắt buộc subType==='MUA_BAN' phải có items, khác hẳn operationOrders
      // (module rất giống, cùng đợt vá) đã bắt buộc validItems.length>0 ở trên. Gửi thẳng items:[] (hoặc
      // bỏ hẳn field) kèm subType 'MUA_BAN' vẫn lọt qua nhánh else, tin nguyên payload.amount client gửi —
      // y hệt lỗ hổng "tin amount client gửi" mà chính đoạn code này tuyên bố đã vá. Bắt buộc >=1 hạng mục
      // hợp lệ cho ĐÚNG subType 'MUA_BAN' (Sửa Chữa/Đầu Tư không có bảng hạng mục, giữ nguyên nhánh else).
      if (payload.subType === 'MUA_BAN' && (!Array.isArray(payload.items) || !payload.items.length)) {
        throw new CreateError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ');
      }
      if (Array.isArray(payload.items) && payload.items.length) {
        payload.items = payload.items.map(it => {
          const qty = Number(it?.qty) || 0;
          const unitPrice = Number(it?.unitPrice) || 0;
          // Trước đây chỉ chặn TỔNG amount âm — cho phép 1 dòng "khống" âm bù cho 1 dòng dương để tổng
          // vẫn dương qua được kiểm tra, trong khi hạng mục hiển thị "Thành Tiền" âm vẫn hiện nguyên
          // trên phiếu duyệt (không có ý nghĩa nghiệp vụ nào — không phải chiết khấu, không có trường
          // đánh dấu riêng). Chặn ngay từng dòng thay vì chỉ chặn tổng.
          if (qty < 0 || unitPrice < 0) {
            throw new CreateError(400, `Hạng mục "${it?.name || ''}": Số lượng/Đơn giá không được là số âm`);
          }
          return { ...it, qty, unitPrice, amount: qty * unitPrice };
        });
        payload.amount = payload.items.reduce((sum, it) => sum + it.amount, 0);
      } else {
        payload.amount = Number(payload.amount) || 0;
      }
      if (payload.amount < 0) {
        throw new CreateError(400, 'Dự toán/Tổng chi phí không được là số âm');
      }
      // status/currentStep/history PHẢI gán cứng ở server — cùng lỗ hổng vừa vá cho carRegs ở trên
      // (client vẫn gửi kèm 3 field này trong confirmCreateOfficeReq(), nhưng server chưa từng xác minh
      // lại): request tự soạn đặt sẵn status:"APPROVED" + history giả bỏ qua được toàn bộ quy trình duyệt
      // Mua Bán/Sửa Chữa của phòng ban.
      payload.status = 'PENDING';
      payload.currentStep = 1;
      payload.history = [];
      // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng field split payload.subType (MUA_BAN ->
      // OFFICE_BUY, SUA_CHUA -> OFFICE_FIX, xem OFFICE_SUBTYPE_TO_PERM_FLAG ở trên) — mỗi subType có bộ
      // nhóm/cấp ĐỘC LẬP hoàn toàn (khác nhau). Xem chú thích đầy đủ ở docs.extraValidate() phía trên.
      const extraApprovalModuleKey = payload.subType === 'SUA_CHUA' ? 'OFFICE_FIX' : 'OFFICE_BUY';
      const extraApproval = prepareExtraApprovalSelectionForCreate(extraApprovalModuleKey, payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  // ===== VẬN HÀNH — 3 luồng ĐỘC LẬP (khác officeReqs: không dùng chung 1 collection theo subType, mỗi
  // luồng có quyền tạo riêng + dept-workflow riêng, xem lib/workflowEngine.js). Cùng khuôn budgetEntries:
  // forceOwnDept + getScope rỗng (không có khái niệm "tạo hộ phòng ban khác" — KHÁC vppRegistrations đã
  // thêm khái niệm này ở trên, 12/2026).
  operationOrders: {
    dbKey: 'operationOrders',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026): trước đây collection này KHÔNG có getLockKey nên đi qua
    // createForCollection() thường (không khoá gì) — 2 request tạo đơn hàng gần như đồng thời, CÙNG
    // orderLocationType + CÙNG poNumber (VD đọc trùng 1 phiếu PDF NCC gửi 2 lần, hoặc double-click) đều
    // đọc được collection "chưa có đơn nào trùng số" TRƯỚC khi cái nào kịp ghi, cả 2 đều qua được check
    // dupe bên dưới rồi cùng tạo — vi phạm bất biến "1 poNumber/orderLocationType chỉ ứng với 1 đơn đang
    // hiệu lực". Khoá theo đúng cặp trường mà check dupe bên dưới dùng để so khớp; đơn không có poNumber
    // (field tùy chọn, không phải phiếu NCC nào cũng đọc được) thì không có gì cần chống trùng — dùng
    // khoá riêng biệt mỗi lần gọi (không tranh chấp với ai) để vẫn đi qua chung 1 đường ghi
    // createForCollectionSerialized thay vì phải rẽ thêm 1 nhánh ghi khác nhau chỉ vì 1 field tùy chọn.
    getLockKey: (payload) => {
      const poNumber = String(payload?.poNumber || '').trim();
      const orderLocationType = payload?.orderLocationType === 'STORE' ? 'STORE' : 'HO';
      return poNumber
        ? `operation_order_po:${orderLocationType}:${poNumber}`
        : `operation_order_po:none:${Date.now()}:${Math.random()}`;
    },
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.operationOrderCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo đơn hàng');
      }
      const title = String(payload.title || '').trim();
      if (!title) throw new CreateError(400, 'Vui lòng nhập tiêu đề đơn hàng');
      payload.title = title;
      // orderLocationType (STORE/HO) — bắt buộc, client tự gắn đúng giá trị theo sub-tab "Đặt Hàng Tại
      // Siêu Thị"/"Đặt Hàng Tại HO" đang mở lúc gửi (KHÔNG có dropdown chọn tay, cùng cơ chế priceType ở
      // itPriceApprovals bên dưới), không tin nguyên văn giá trị lạ nào khác client gửi kèm. Quyết định
      // đúng quy trình duyệt nào áp dụng (2 quy trình TÁCH RIÊNG hoàn toàn theo mức giá trị, xem
      // resolveOperationOrderWorkflow() ở lib/workflowEngine.js) — KHÔNG có field "mức giá trị" nào client
      // tự chọn/gửi kèm vì mức suy ra được thẳng từ amount, server tự tính lại mỗi lần cần tra quy trình.
      const orderLocationType = payload.orderLocationType === 'STORE' ? 'STORE' : (payload.orderLocationType === 'HO' ? 'HO' : null);
      if (!orderLocationType) throw new CreateError(400, 'Vui lòng chọn đúng nơi đặt hàng (Siêu Thị/HO)');
      payload.orderLocationType = orderLocationType;
      payload.supplier = String(payload.supplier || '').trim();
      payload.note = String(payload.note || '').trim();
      assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm đơn hàng');
      // Tự tính lại amount = tổng (Số lượng × Đơn giá) từng hạng mục — không tin số client gửi (cùng lý
      // do đã vá cho officeReqs.items ở trên).
      const items = Array.isArray(payload.items) ? payload.items : [];
      const validItems = items.map(it => {
        const name = String(it?.name || '').trim();
        const qty = Number(it?.qty) || 0;
        const unitPrice = Number(it?.unitPrice) || 0;
        if (qty < 0 || unitPrice < 0) throw new CreateError(400, `Hạng mục "${name}": Số lượng/Đơn giá không được là số âm`);
        // productCode/barcode/qtyReceived: MỚI (đợt "Đọc PDF Đơn Hàng tự động điền form") — 3 field TÙY
        // CHỌN đọc từ phiếu đặt hàng nhà cung cấp (Mã hàng/Mã vạch/Thực nhận), KHÔNG bắt buộc và KHÔNG
        // ảnh hưởng gì tới validItems.filter bên dưới hay payload.amount (vẫn tính từ qty/unitPrice như
        // cũ) — hồ sơ tạo tay từ trước (không có 3 field này) đọc lại vẫn ra undefined/null, mọi nơi
        // hiển thị tự xử lý '' thay vì crash. qtyReceived giữ nguyên null nếu chưa nhập (khác 0 thật —
        // "chưa nhận" khác "nhận 0 cái"), qty âm cũng chặn cùng lý do qty/unitPrice ở trên.
        const qtyReceivedRaw = it?.qtyReceived;
        const hasQtyReceived = qtyReceivedRaw !== undefined && qtyReceivedRaw !== null && qtyReceivedRaw !== '';
        const qtyReceived = hasQtyReceived ? Math.max(0, Number(qtyReceivedRaw) || 0) : null;
        return {
          name, unit: String(it?.unit || '').trim(), qty, unitPrice, amount: qty * unitPrice, note: String(it?.note || '').trim(),
          productCode: String(it?.productCode || '').trim(), barcode: String(it?.barcode || '').trim(), qtyReceived
        };
      }).filter((it) => it.name && it.qty > 0);
      if (!validItems.length) throw new CreateError(400, 'Vui lòng nhập ít nhất 1 hạng mục hợp lệ (Tên hàng + Số lượng > 0)');
      payload.items = validItems;
      payload.amount = validItems.reduce((sum, it) => sum + it.amount, 0);
      // ===== Đợt "Đọc PDF Đơn Hàng tự động điền form" — các field MỚI đọc từ phiếu đặt hàng NCC (mẫu
      // 120HT_PO.pdf, xem parsePoTextToFields() ở module-vanhanh.js) — TẤT CẢ tùy chọn (optional), hồ sơ
      // tạo tay/hồ sơ cũ trước đợt này KHÔNG có các field này vẫn hợp lệ y hệt trước (không field nào ở
      // đây bắt buộc, không field nào cũ bị đổi hành vi). Chuỗi trim về rỗng, số ép về 0 nếu không hợp
      // lệ/không nhập — KHÔNG throw lỗi cho bất kỳ field nào trong nhóm này (khác hẳn title/items ở trên).
      payload.poNumber = String(payload.poNumber || '').trim();
      payload.ordererName = String(payload.ordererName || '').trim();
      payload.stationCode = String(payload.stationCode || '').trim();
      payload.supplierCode = String(payload.supplierCode || '').trim();
      payload.supplierTaxCode = String(payload.supplierTaxCode || '').trim();
      payload.receivingLocationCode = String(payload.receivingLocationCode || '').trim();
      payload.receivingLocationName = String(payload.receivingLocationName || '').trim();
      payload.deliveryAddress = String(payload.deliveryAddress || '').trim();
      payload.discountAmount = Math.max(0, Number(payload.discountAmount) || 0);
      payload.vatAmount = Math.max(0, Number(payload.vatAmount) || 0);
      payload.afterDiscountAmount = Math.max(0, Number(payload.afterDiscountAmount) || 0);
      payload.paymentTotalAmount = Math.max(0, Number(payload.paymentTotalAmount) || 0);
      // orderDate/deliveryDate: datetime-local/date thô từ input HTML — không throw lỗi nếu sai định
      // dạng (field tự điền từ PDF, người dùng có thể xoá tay), chỉ âm thầm bỏ qua (khác hẳn
      // expectedOpenDate ở operationStoreOpenings — module đó throw lỗi vì field đó người dùng TỰ gõ tay
      // là chính, còn field này chủ yếu do parser điền, sai định dạng không nên chặn cả đơn hàng).
      if (payload.orderDate) {
        const d = new Date(payload.orderDate);
        payload.orderDate = Number.isNaN(d.getTime()) ? '' : d.toISOString();
      } else payload.orderDate = '';
      if (payload.deliveryDate) {
        const d = new Date(payload.deliveryDate);
        payload.deliveryDate = Number.isNaN(d.getTime()) ? '' : d.toISOString();
      } else payload.deliveryDate = '';
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Thấp): 2 field trên trước đây hoàn toàn độc lập,
      // không hề đối chiếu nhau — gõ nhầm Ngày Giao TRƯỚC Ngày Đặt (hoặc parser PDF đọc nhầm năm) vẫn
      // lưu bình thường, đi thẳng vào báo cáo/phiếu nhập hàng. So sánh theo NGÀY (cắt 10 ký tự đầu của
      // chuỗi ISO), KHÔNG theo mốc giờ: #voOrderDate là datetime-local (có giờ) còn #voDeliveryDate là
      // date (00:00) nên giao HÀNG TRONG NGÀY sẽ luôn "nhỏ hơn" nếu so nguyên mốc thời gian — chỉ chặn
      // khác ngày thật sự. Chỉ kiểm khi CẢ 2 field đọc được hợp lệ (giữ nguyên tinh thần "không chặn cả
      // đơn hàng vì 1 field tuỳ chọn sai định dạng" ở khối trên).
      if (payload.orderDate && payload.deliveryDate && payload.deliveryDate.slice(0, 10) < payload.orderDate.slice(0, 10)) {
        throw new CreateError(400, 'Ngày Giao không được trước Ngày Đặt — vui lòng kiểm tra lại 2 ngày này trên phiếu đặt hàng');
      }
      // Chặn trùng Số Đơn NCC (poNumber) — TÁCH RIÊNG theo orderLocationType (1 STORE + 1 HO cùng số vẫn
      // hợp lệ, vì 2 quy trình duyệt hoàn toàn độc lập theo mức giá trị riêng — xem
      // resolveOperationOrderWorkflow() ở lib/workflowEngine.js). Bỏ qua khi poNumber rỗng (field tùy
      // chọn, không phải đơn nào cũng đọc được từ PDF NCC). Loại trừ đơn đã REJECTED/RECEIPT_CANCELLED
      // (2 trạng thái "không tính" — xem operationStatusBadge() ở module-vanhanh.js): đơn cũ đã huỷ/bị từ
      // chối không còn giữ chỗ số đơn NCC đó nữa, đặt lại đúng số cũ ở đơn MỚI vẫn hợp lệ.
      if (payload.poNumber) {
        const dupe = (collection || []).some(o =>
          o.orderLocationType === payload.orderLocationType &&
          o.poNumber === payload.poNumber &&
          o.status !== 'REJECTED' && o.status !== 'RECEIPT_CANCELLED'
        );
        if (dupe) {
          throw new CreateError(409, `Số đơn NCC "${payload.poNumber}" đã tồn tại trong đơn hàng khác (cùng loại Siêu Thị/HO)`);
        }
      }
      payload.status = 'PENDING';
      payload.currentStep = 1;
      payload.history = [];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'OPERATION_ORDER');
      // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng orderLocationType (STORE ->
      // OPERATION_ORDER_STORE, HO -> OPERATION_ORDER_HO, mỗi bên 1 bộ nhóm/cấp độc lập). Xem chú thích
      // đầy đủ ở docs.extraValidate() phía trên.
      const extraApprovalModuleKey = orderLocationType === 'STORE' ? 'OPERATION_ORDER_STORE' : 'OPERATION_ORDER_HO';
      const extraApproval = prepareExtraApprovalSelectionForCreate(extraApprovalModuleKey, payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  operationStoreOpenings: {
    dbKey: 'operationStoreOpenings',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.operationStoreOpenCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo đề xuất mở mới siêu thị');
      }
      const storeName = String(payload.storeName || '').trim();
      if (!storeName) throw new CreateError(400, 'Vui lòng nhập tên siêu thị dự kiến');
      payload.storeName = storeName;
      const address = String(payload.address || '').trim();
      if (!address) throw new CreateError(400, 'Vui lòng nhập địa điểm dự kiến');
      payload.address = address;
      payload.area = Math.max(0, Number(payload.area) || 0);
      // "Ngân Sách Phê Duyệt" (đợt sửa theo phản hồi người dùng sau Vận Hành > Siêu Thị vòng đời mới) —
      // field DUY NHẤT còn lại cho ngân sách của hồ sơ (đợt gỡ bỏ hẳn field cũ "Chi Phí Phê Duyệt"
      // estimatedBudget — 2 field từng trùng lặp gây nhầm lẫn, xem lịch sử ở git log). Bắt buộc nhập vì
      // đây chính là con số Danh Mục Đầu Tư dùng để tính "còn lại" — để trống/0 vô nghĩa cho mục đích
      // này. Hồ sơ CŨ trước bản vá này KHÔNG có field — đọc lại sẽ là undefined/null, các nơi hiển thị
      // (renderOperationEstimateList()...) tự xử lý hiện "(chưa nhập)" thay vì 0/NaN.
      if (payload.approvedBudget === undefined || payload.approvedBudget === null || payload.approvedBudget === '') {
        throw new CreateError(400, 'Vui lòng nhập Ngân sách phê duyệt (dùng để tính Ngân sách còn lại ở Danh mục đầu tư)');
      }
      const approvedBudget = Number(payload.approvedBudget);
      if (!Number.isFinite(approvedBudget) || approvedBudget < 0) {
        throw new CreateError(400, 'Ngân sách phê duyệt không hợp lệ (phải là số không âm)');
      }
      payload.approvedBudget = approvedBudget;
      // Người Phụ Trách: ô chọn tài khoản hệ thống thật (pattern "sdd*") — payload.personInCharge giờ
      // là USERNAME, personInChargeName là tên hiển thị snapshot lúc tạo (không derive lúc render, cùng
      // triết lý assignedToName). Tương thích ngược: hồ sơ CŨ có personInCharge = tên tự do, xem
      // CLAUDE.md ghi chú "mọi nơi hiển thị dùng personInChargeName || personInCharge".
      const personInChargeUser = resolveOperationPersonInChargeUsername(payload.personInCharge, appData?.users);
      payload.personInCharge = personInChargeUser ? personInChargeUser.username : null;
      payload.personInChargeName = personInChargeUser ? personInChargeUser.name : null;
      payload.note = String(payload.note || '').trim();
      if (payload.expectedOpenDate) {
        const d = new Date(payload.expectedOpenDate);
        if (Number.isNaN(d.getTime())) throw new CreateError(400, 'Ngày dự kiến khai trương không hợp lệ');
        // Audit nghiệp vụ (đợt 4): trước đây chỉ kiểm tra ĐỊNH DẠNG, không đối chiếu với ngày hiện tại —
        // chọn được ngày dự kiến khai trương trong QUÁ KHỨ. Field này CHỈ set 1 LẦN lúc TẠO hồ sơ (không
        // có route/action nào sửa lại sau khi tạo — hồ sơ vào thẳng APPROVED ngay, xem payload.status ngay
        // dưới), nên so với "hôm nay" tại đây an toàn, không chặn nhầm việc sửa hồ sơ đã có ngày khai
        // trương thuộc quá khứ hợp lệ (không có đường sửa nào cả). So sánh CHỈ theo ngày (bỏ giờ/phút) để
        // không chặn nhầm chọn ĐÚNG hôm nay do lệch múi giờ trình duyệt/server.
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const chosenDay = new Date(d); chosenDay.setHours(0, 0, 0, 0);
        if (chosenDay.getTime() < today.getTime()) {
          throw new CreateError(400, 'Ngày dự kiến khai trương không được chọn trong quá khứ');
        }
        payload.expectedOpenDate = d.toISOString();
      } else {
        payload.expectedOpenDate = '';
      }
      assertUploadedFileUrl(payload.fileUrl, 'Tài liệu đính kèm');
      // Mục H (bỏ phê duyệt module Vận Hành > Siêu Thị): người lập hồ sơ tự xử lý hết, không còn ai
      // khác cần bấm Duyệt — hồ sơ vào thẳng APPROVED ngay lúc tạo (khác operationOrders "Phê Duyệt Đơn
      // Hàng", vẫn giữ nguyên PENDING/quy trình duyệt cũ, KHÔNG đụng tới). status/currentStep/history
      // GIỮ NGUYÊN field kỹ thuật (không đổi data model) để mọi nơi đọc lại (badge/filter/dashboard) tự
      // hoạt động đúng mà không cần sửa thêm — chỉ khác giá trị khởi tạo.
      payload.status = 'APPROVED';
      payload.currentStep = 0;
      payload.history = [{ step: 0, approver: 'Hệ thống (tự động)', username: 'system', action: 'AUTO_APPROVED', comment: 'Không yêu cầu phê duyệt — hồ sơ tự động hoàn tất ngay khi tạo', time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) }];
      // Giai đoạn "Danh mục đầu tư" (trước đây gọi "Dự toán") — ĐÃ BỎ HẲN phê duyệt luôn (module ảo
      // operationStoreOpeningEstimate/operationRepairEstimate đã xoá khỏi lib/workflowEngine.js), lập
      // xong là estimateStatus đi thẳng DRAFT -> APPROVED (xem submitOperationEstimate(), lib/recordActions.js).
      // Field FLAT có tiền tố estimate* vẫn giữ nguyên (chỉ còn vai trò field trạng thái đơn thuần, không
      // còn giàn giáo phê duyệt nào đọc tới), cùng kỹ thuật signedFileStatus* của contracts.
      payload.estimateStatus = 'DRAFT';
      payload.estimateCurrentStep = 0;
      payload.estimateHistory = [];
      payload.estimateItems = [];
      payload.estimateTotalAmount = 0;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'OPERATION_STORE_OPEN');
    }
  },
  operationRepairs: {
    dbKey: 'operationRepairs',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.operationRepairCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo đề xuất sửa chữa siêu thị');
      }
      const storeName = String(payload.storeName || '').trim();
      if (!storeName) throw new CreateError(400, 'Vui lòng nhập tên/địa điểm siêu thị cần sửa chữa');
      payload.storeName = storeName;
      const title = String(payload.title || '').trim();
      if (!title) throw new CreateError(400, 'Vui lòng nhập nội dung sửa chữa');
      payload.title = title;
      payload.description = String(payload.description || '').trim();
      payload.supplier = String(payload.supplier || '').trim();
      // "Ngân Sách Phê Duyệt" — cùng field mới/lý do đã thêm ở operationStoreOpenings ngay trên (đợt gỡ
      // bỏ hẳn field cũ "Chi Phí Phê Duyệt" amount, cùng đợt với estimatedBudget ở operationStoreOpenings).
      if (payload.approvedBudget === undefined || payload.approvedBudget === null || payload.approvedBudget === '') {
        throw new CreateError(400, 'Vui lòng nhập Ngân sách phê duyệt (dùng để tính Ngân sách còn lại ở Danh mục đầu tư)');
      }
      const approvedBudget = Number(payload.approvedBudget);
      if (!Number.isFinite(approvedBudget) || approvedBudget < 0) {
        throw new CreateError(400, 'Ngân sách phê duyệt không hợp lệ (phải là số không âm)');
      }
      payload.approvedBudget = approvedBudget;
      // Người Phụ Trách — field MỚI hoàn toàn cho operationRepairs (trước đây chưa từng có), cùng ô
      // chọn tài khoản hệ thống thật vừa thêm cho operationStoreOpenings ở trên.
      const personInChargeUser = resolveOperationPersonInChargeUsername(payload.personInCharge, appData?.users);
      payload.personInCharge = personInChargeUser ? personInChargeUser.username : null;
      payload.personInChargeName = personInChargeUser ? personInChargeUser.name : null;
      assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm');
      // attachments[] (A1, 11/2026, yêu cầu QA "upload được nhiều file đính kèm") — client đã tự tải
      // từng tệp lên /api/upload NGAY khi chọn (xem onVrFileAttachmentChange(), module-vanhanh.js) rồi
      // mới gửi mảng kết quả vào đây, nên CHỈ cần validate hình dạng/giới hạn, không tải lại.
      // assertUploadedFileUrlList() đã chặn URL không phải /uploads/ĐÚNG mẫu; cap cứng 10 tệp (chống
      // phình dữ liệu nếu client cố tình gửi payload tay, cùng giới hạn sanitizeOperationEstimateAttachments()
      // ở lib/recordActions.js) + chuẩn hoá field text (fileName/fileType/uploadedByName).
      assertUploadedFileUrlList(payload.attachments, 'Tệp đính kèm');
      payload.attachments = (Array.isArray(payload.attachments) ? payload.attachments : [])
        .filter((a) => a && typeof a.fileUrl === 'string')
        .slice(0, 10)
        .map((a) => ({
          fileUrl: a.fileUrl,
          fileName: String(a.fileName || '').trim().slice(0, 255) || 'Tệp đính kèm',
          fileType: String(a.fileType || '').trim().slice(0, 100),
          uploadedByName: String(a.uploadedByName || user?.name || '').trim().slice(0, 200),
          uploadedAt: a.uploadedAt || new Date().toISOString()
        }));
      // Mục H — cùng lý do/kỹ thuật đã thêm ở operationStoreOpenings ngay trên.
      payload.status = 'APPROVED';
      payload.currentStep = 0;
      payload.history = [{ step: 0, approver: 'Hệ thống (tự động)', username: 'system', action: 'AUTO_APPROVED', comment: 'Không yêu cầu phê duyệt — hồ sơ tự động hoàn tất ngay khi tạo', time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) }];
      // Giai đoạn "Danh mục đầu tư" — cùng lý do/kỹ thuật đã thêm ở operationStoreOpenings ngay trên.
      payload.estimateStatus = 'DRAFT';
      payload.estimateCurrentStep = 0;
      payload.estimateHistory = [];
      payload.estimateItems = [];
      payload.estimateTotalAmount = 0;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'OPERATION_REPAIR');
    }
  },
  // Kiểm Soát Hàng Hóa (Vận Hành, Phase 1 MVP, 11/2026) — shelfLocations: danh mục quầy kệ CỦA ĐÚNG
  // siêu thị người tạo (forceOwnDept:true, record.dept luôn = user.dept, không tin dept client gửi —
  // chặn store-spoofing cùng khuôn operationStoreOpenings/operationRepairs ở trên). Mã quầy kệ chỉ cần
  // DUY NHẤT trong CÙNG siêu thị (không phải toàn hệ thống như operationOrders.code) — CỐ Ý nhận field
  // thô từ client là `shelfCode` (KHÔNG phải `code`) để tránh rơi vào khối dup-check TOÀN CỤC của
  // validateAndPrepareCreate() (chạy TRƯỚC extraValidate, chỉ kiểm `payload.code`) — payload.code chỉ
  // được GÁN ở cuối extraValidate này (sau khi tự kiểm trùng đúng phạm vi dept), nên không bao giờ bị
  // khối global đó chặn nhầm 2 siêu thị khác nhau dùng cùng 1 mã quầy kệ.
  shelfLocations: {
    dbKey: 'shelfLocations',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user) => {
      if (!user.perms?.admin && !user.perms?.shelfLocationManage) {
        throw new CreateError(403, 'Bạn không có quyền quản lý Danh Mục Quầy Kệ');
      }
      const code = String(payload.shelfCode || '').trim();
      if (!code) throw new CreateError(400, 'Vui lòng nhập Mã Quầy Kệ');
      const name = String(payload.name || '').trim();
      if (!name) throw new CreateError(400, 'Vui lòng nhập Tên Quầy Kệ');
      payload.name = name;
      payload.category = String(payload.category || '').trim();
      // Trùng mã CHỈ chặn trong CÙNG siêu thị (user.dept, vì forceOwnDept ép record.dept = user.dept) —
      // 2 siêu thị khác nhau được dùng lại cùng mã quầy kệ, không cần unique toàn hệ thống.
      const isDup = (collection || []).some(it => it.dept === user.dept && it.code === code);
      if (isDup) throw new CreateError(409, `Mã quầy kệ "${code}" đã tồn tại ở siêu thị của bạn`);
      payload.code = code;
      delete payload.shelfCode;
      payload.active = payload.active !== false;
    }
  },
  // shelfRecords: ghi nhận số lượng + hạn sử dụng thực tế trên 1 quầy kệ — CHỈ được chọn shelfLocationId
  // từ danh mục ĐÃ khai báo (shelfLocations) CỦA ĐÚNG siêu thị mình (không ghi tay tên quầy mới ở đây),
  // để báo cáo "Tiến độ kiểm hằng ngày" sau này đếm đúng trên tổng số quầy cố định. forceOwnDept:true
  // mirror shelfLocations — chặn store-spoofing.
  shelfRecords: {
    dbKey: 'shelfRecords',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.shelfRecordCreate) {
        throw new CreateError(403, 'Bạn không có quyền ghi nhận trên kệ');
      }
      // clientRecordId (11/2026, Phần E offline-first) — ID duy nhất SINH Ở CLIENT (crypto.randomUUID())
      // lúc lưu tạm vào IndexedDB khi mất mạng, gửi kèm payload khi đồng bộ lại để chống TẠO TRÙNG nếu
      // request trước đó đã thành công nhưng response bị rớt (client không biết, tự thử gửi lại). CHỈ
      // dùng để dedupe — KHÔNG phải khoá chính (`id` vẫn do server tự tăng như mọi module khác qua
      // insertRecord(), xem lib/recordStore.js — không đụng pipeline tạo mới dùng chung cho ~45 module).
      // Dup-check CHỈ trong CÙNG dept (forceOwnDept đã ép record.dept = user.dept) — không có rủi ro dò
      // trùng ID qua siêu thị khác. Trả 409 với message cố định 'DUPLICATE_OFFLINE_SYNC' để client phân
      // biệt được với lỗi thật (xem trySyncPendingShelfRecords() ở module-vanhanh.js — nhận đúng message
      // này thì coi là ĐÃ ĐỒNG BỘ THÀNH CÔNG từ trước, xoá khỏi hàng đợi, KHÔNG báo lỗi cho người dùng).
      const clientRecordId = payload.clientRecordId ? String(payload.clientRecordId).trim().slice(0, 100) : '';
      if (clientRecordId) {
        const isDupClientId = (collection || []).some(it => it.dept === user.dept && it.clientRecordId === clientRecordId);
        if (isDupClientId) throw new CreateError(409, 'DUPLICATE_OFFLINE_SYNC');
      }
      payload.clientRecordId = clientRecordId;
      const shelfLocationId = Number(payload.shelfLocationId);
      const shelfLocation = (appData?.shelfLocations || []).find(s => s.id === shelfLocationId);
      // Chặn tham chiếu quầy kệ của SIÊU THỊ KHÁC (client có thể gửi shelfLocationId bất kỳ) — chỉ nhận
      // quầy kệ ĐANG DÙNG (active !== false) thuộc ĐÚNG dept của người tạo (= user.dept, forceOwnDept).
      if (!shelfLocation || shelfLocation.dept !== user.dept || shelfLocation.active === false) {
        throw new CreateError(400, 'Quầy kệ không hợp lệ hoặc không thuộc siêu thị của bạn');
      }
      payload.shelfLocationId = shelfLocationId;
      payload.shelfLocationCode = shelfLocation.code;
      payload.shelfLocationName = shelfLocation.name;
      const productName = String(payload.productName || '').trim();
      if (!productName) throw new CreateError(400, 'Vui lòng nhập Tên Sản Phẩm');
      payload.productName = productName;
      const quantity = Number(payload.quantity);
      if (!Number.isFinite(quantity) || quantity < 0) {
        throw new CreateError(400, 'Số lượng không hợp lệ (phải là số không âm)');
      }
      payload.quantity = quantity;
      if (payload.expiryDate) {
        const d = new Date(payload.expiryDate);
        if (Number.isNaN(d.getTime())) throw new CreateError(400, 'Hạn sử dụng không hợp lệ');
        payload.expiryDate = d.toISOString();
      } else {
        payload.expiryDate = '';
      }
      payload.note = String(payload.note || '').trim();
      // maHang/maVach (bổ sung sau Phase 1 MVP, 11/2026 — Đối Chiếu Tồn Kho Hệ Thống, mở rộng lại khi API
      // đối tác bổ sung field maVach ở bản 1.3): CẢ 2 optional, KHÔNG ràng buộc field nào bắt buộc field
      // kia, và KHÔNG giới hạn chỉ gán được qua picker "🔎 Chọn Từ Tồn Kho Hệ Thống" nữa — nhân viên có
      // thể tự gõ tay maHang (biết mã nội bộ từ nhãn kệ...) ngay cả khi camera quét mã vạch mờ/không khớp
      // được, đây chính là đường dự phòng theo yêu cầu người dùng. Đối Chiếu chỉ cần maHang có giá trị
      // (bất kể gõ tay/picker/camera tự khớp), xem renderShelfReconciliationTable() (module-vanhanh.js).
      payload.maHang = String(payload.maHang || '').trim().slice(0, 20);
      payload.maVach = String(payload.maVach || '').trim().slice(0, 20);
    }
  },
  // shelfStockThresholds (Kiểm Soát Hàng Hóa, bổ sung sau Phase 1 MVP, 11/2026; THIẾT KẾ LẠI 11/2026
  // theo loạt câu hỏi người dùng về Ngưỡng Tồn — xem jobs/legacyShelfStockThresholdMigration.js cho dữ
  // liệu cũ) — ngưỡng tồn tối thiểu tính TRÊN SỐ LIỆU shelfRecords đã ghi nhận HÔM NAY (KHÔNG cần API
  // tồn kho đối tác — xem jobs/shelfStockThresholdAlert.js). forceOwnDept:true mirror shelfLocations/
  // shelfRecords — chặn store-spoofing. Quyết định (xác nhận với người dùng): DÙNG LẠI quyền
  // `shelfLocationManage` (không tách quyền riêng cho Ngưỡng Tồn) — cùng vai trò Cửa hàng trưởng/Tổ
  // trưởng quản lý cả Quầy Kệ lẫn Ngưỡng Tồn của siêu thị mình là hợp lý, tránh phân mảnh quyền không
  // cần thiết ở MVP này.
  //
  // BỎ HẲN scope ('CATEGORY'|'SKU' ép chọn 1) + scopeValue (1 ô dùng chung mơ hồ) + recipientEmails
  // (free-text không kiểm soát được — người dùng phản ánh "cửa hàng trưởng tự add email linh tinh").
  // Thay bằng 3 trường nhận diện ĐỘC LẬP, đều tuỳ chọn (ít nhất 1 trường phải có — "nhập 1 là đủ, nhập
  // nhiều thì check nhiều điều kiện", nguyên văn người dùng):
  //   - maHang (Mã Hàng nội bộ) + maVach (Mã Vạch) — ĐÚNG TÊN FIELD đã dùng ở shelfRecords (xem khối
  //     shelfRecords ở trên) để khớp trực tiếp không cần lớp ánh xạ tên — có 1 trong 2 (hoặc cả 2) là
  //     ngưỡng mức SKU.
  //   - category (Ngành Hàng) — "siêu thị họ sẽ không quan tâm đến ngành hàng đâu" (thường để trống),
  //     nhưng nếu điền thì vẫn tính thêm 1 điều kiện cảnh báo mức Ngành Hàng (CỘNG THÊM, không thay
  //     thế — xem jobs/shelfStockThresholdAlert.js: 1 ngưỡng có thể bắn ra 2 cảnh báo độc lập/lượt chạy
  //     nếu điền cả mã SKU lẫn ngành hàng và CẢ 2 đều dưới ngưỡng).
  // recipientEmails thay bằng extraRecipientUsernames[] (Tầng 4 "tự thêm thêm", CHỈ chọn được nhân viên
  // THẬT đang thuộc ĐÚNG siêu thị của người tạo — chặn hẳn khả năng gõ email ngoài hệ thống). 3 tầng còn
  // lại (Cửa hàng trưởng theo quyền shelfLocationManage/Quản lý vùng theo shelfReportView.depts/Toàn hệ
  // thống theo shelfReportView.all) KHÔNG lưu gì ở bản ghi này — tính ĐỘNG lúc gửi cảnh báo (xem
  // jobs/shelfStockThresholdAlert.js resolveThresholdRecipients()), giống hệt cách approvers "Theo vị
  // trí" của workflowEngine tính động, không "đông cứng" lúc tạo.
  shelfStockThresholds: {
    dbKey: 'shelfStockThresholds',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.shelfLocationManage) {
        throw new CreateError(403, 'Bạn không có quyền quản lý Ngưỡng Tồn Kiểm Soát Hàng Hóa');
      }
      const maHang = String(payload.maHang || '').trim().slice(0, 20);
      const maVach = String(payload.maVach || '').trim().slice(0, 20);
      const category = String(payload.category || '').trim().slice(0, 100);
      if (!maHang && !maVach && !category) {
        throw new CreateError(400, 'Vui lòng nhập ít nhất 1 trong 3: Mã Hàng (nội bộ), Mã Vạch, hoặc Ngành Hàng');
      }
      const minQuantity = Number(payload.minQuantity);
      if (!Number.isFinite(minQuantity) || minQuantity < 0) {
        throw new CreateError(400, 'Ngưỡng tối thiểu không hợp lệ (phải là số không âm)');
      }
      // Tầng 4 "tự thêm thêm" — CHỈ chấp nhận username của user ACTIVE đang thuộc ĐÚNG siêu thị người
      // tạo (user.dept, server tự tra qua appData.users — KHÔNG tin dept client gửi kèm) — chặn đúng lỗ
      // hổng người dùng chỉ ra: cửa hàng trưởng không thể tự gõ/chọn email ngoài hệ thống hay của siêu
      // thị khác. Admin tạo hộ (dept khác user.dept, item.dept đã forceOwnDept thành user.dept ở trên)
      // vẫn đối chiếu đúng theo user.dept (siêu thị của NGƯỜI TẠO, khớp forceOwnDept).
      const rawUsernames = Array.isArray(payload.extraRecipientUsernames) ? payload.extraRecipientUsernames : [];
      const wantedUsernames = [...new Set(rawUsernames.map(u => String(u || '').trim()).filter(Boolean))];
      const allUsers = Array.isArray(appData?.users) ? appData.users : [];
      const invalidUsername = wantedUsernames.find(un => {
        const u = allUsers.find(x => x.username === un);
        return !u || u.active === false || u.dept !== user.dept;
      });
      if (invalidUsername) {
        throw new CreateError(400, `Người nhận "${invalidUsername}" không hợp lệ (phải là nhân viên đang hoạt động của đúng siêu thị bạn)`);
      }
      const extraRecipientUsernames = wantedUsernames;
      // Trùng phạm vi áp dụng CHỈ chặn trong CÙNG siêu thị (so khớp CẢ 3 trường cùng lúc, không phân
      // biệt hoa/thường cho maVach/category — maHang giữ nguyên dạng vì có thể có ký tự ý nghĩa) — 2 siêu
      // thị khác nhau được đặt ngưỡng độc lập cho cùng 1 SKU/ngành hàng.
      const isDup = (collection || []).some(it => it.dept === user.dept && it.active !== false
        && String(it.maHang || '').trim() === maHang
        && String(it.maVach || '').trim().toLowerCase() === maVach.toLowerCase()
        && String(it.category || '').trim().toLowerCase() === category.toLowerCase());
      if (isDup) throw new CreateError(409, `Đã có ngưỡng tồn đang áp dụng cho đúng tổ hợp Mã Hàng/Mã Vạch/Ngành Hàng này ở siêu thị của bạn`);
      payload.maHang = maHang;
      payload.maVach = maVach;
      payload.category = category;
      payload.minQuantity = minQuantity;
      payload.extraRecipientUsernames = extraRecipientUsernames;
      payload.active = payload.active !== false;
      delete payload.scope;
      delete payload.scopeValue;
      delete payload.recipientEmails;
    }
  },
  // Vận Hành > "Siêu Thị" > "Thực hiện" — "Kỳ Thực Hiện": mỗi hồ sơ Mở mới/Sửa chữa có DANH SÁCH kỳ
  // RIÊNG (không dùng chung toàn hệ thống như vppPeriods/budgetPeriods), để tách bạch nhiều đợt thi công
  // theo thời gian trên cùng 1 hồ sơ. 2 trạng thái: CHUA_BAT_DAU (mặc định lúc tạo) -> DANG_THUC_HIEN
  // (qua startOperationExecutionPeriod() ở lib/recordActions.js) — công việc GỐC chỉ tạo được khi chọn
  // đúng kỳ đang DANG_THUC_HIEN (xem createOperationWorkItem() ở lib/recordActions.js, cùng nguyên tắc
  // "không tin dữ liệu client" như budgetEntries.periodId ở trên).
  operationExecutionPeriods: {
    dbKey: 'operationExecutionPeriods',
    forceOwnDept: true, // dept chỉ hiển thị "ai tạo kỳ" (phòng ban Vận Hành), không phải phạm vi xem
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      const sourceType = payload.sourceType === 'OPERATION_REPAIR' ? 'OPERATION_REPAIR' : 'OPERATION_STORE_OPENING';
      const sourceId = Number(payload.sourceId);
      const sourceList = sourceType === 'OPERATION_REPAIR' ? appData?.operationRepairs : appData?.operationStoreOpenings;
      const sourceRecord = (sourceList || []).find(r => r.id === sourceId);
      if (!sourceRecord) throw new CreateError(404, 'Không tìm thấy hồ sơ Mở mới/Sửa chữa tương ứng');
      // Quyền tạo Kỳ Thực Hiện — nay đi theo luật "toàn quyền quản lý hồ sơ" DUY NHẤT (xem
      // canManageOperationRecord() ngay trên), thay cho quyền operationExecutionManage riêng (đã RÚT
      // GỌN, không còn admin gán được nữa).
      if (!canManageOperationRecord(user, sourceRecord, sourceType)) {
        throw new CreateError(403, 'Bạn không có quyền tạo Kỳ Thực Hiện cho hồ sơ này');
      }
      if (sourceRecord.status === 'CANCELLED') throw new CreateError(409, 'Hồ sơ đã hủy, không thể tạo Kỳ Thực Hiện');
      if (sourceRecord.estimateStatus !== 'APPROVED') {
        throw new CreateError(409, 'Dự toán của hồ sơ này chưa duyệt xong, chưa thể tạo Kỳ Thực Hiện');
      }
      const name = String(payload.name || '').trim();
      if (!name) throw new CreateError(400, 'Thiếu tên Kỳ Thực Hiện');
      payload.name = name.slice(0, 200);
      payload.sourceType = sourceType;
      payload.sourceId = sourceId;
      payload.status = 'CHUA_BAT_DAU';
      payload.startedBy = null; payload.startedByName = null; payload.startedAt = null;
    }
  },
  // LÀM GỌN (10/2026, "6-module", đã xác nhận): bỏ hẳn cặp field cũ uploadAll(bool)+uploadDepts(mảng)
  // (trước đây cho phép admin cấp quyền "tải lên hộ phòng ban khác", quy đổi qua scopeAllows() như
  // {all,depts} object) — giờ CHỈ còn đúng 1 cờ phẳng uploadAll (TÊN GIỮ NGUYÊN, chỉ đổi Ý NGHĨA: trước
  // là "tải lên được MỌI phòng ban", nay là "được tải lên tài liệu", luôn tự khoá đúng phòng ban của
  // chính người tải — forceOwnDept, cùng khuôn meetingBook/submissionCreate/contractCreate/carCreate/
  // officeCreate đã làm ở 5 module trước). getScope() trả rỗng để scopeAllows() LUÔN qua phần "cùng
  // phòng ban" (dept lúc tạo = user.dept do forceOwnDept ép), quyền TẠO thật sự (có được tải lên hay
  // không) kiểm RIÊNG bằng check tường minh uploadAll ngay đầu extraValidate bên dưới — không còn ý
  // nghĩa "module HỞ NHẤT" (dropdown chọn phòng ban tuỳ ý) như chú thích cũ mô tả nữa.
  docs: {
    dbKey: 'docs',
    getScope: () => ({}),
    forceOwnDept: true,
    creatorField: 'uploader', creatorNameField: 'uploaderName',
    // Mã tài liệu GỐC = <viết tắt Phân loại>-<viết tắt Phòng ban>-<số 3 chữ số>, SINH LẠI Ở SERVER —
    // xem lib/recordCodeGen.js. PHIÊN BẢN mới (rootDocId != null) trả null: mã suy từ bản gốc
    // (<displayCode>-V<n>) đã được extraValidate bên dưới tự tính từ trước, không đụng tới.
    // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "generateCode dùng payload.dept thô chưa ép"): cùng lỗi
    // như submissions/contracts — module này có forceOwnDept: true nhưng nhánh tài liệu GỐC đọc
    // payload.dept THÔ (chưa ép) để sinh mã, mang viết tắt phòng ban SAI nếu khác user.dept thật.
    generateCode: (payload, collection, user, appData) =>
      payload.rootDocId != null ? null : recordCodeGen.generateDocCode(collection, appData, payload.cat, user.dept),
    // Khớp uploadDoc()/getDocFamily()/getDocFamilyLatest() ở index.html — nhánh "Cập nhật" (rootDocId
    // khác null) để CLIENT tự tính cat/displayCode/versionNumber/code rồi gửi nguyên payload lên, server
    // TRƯỚC ĐÂY (module docs không có extraValidate nào) không xác minh lại gì cả: 1 request tự soạn có
    // thể tự xưng rootDocId của tài liệu bất kỳ (kể cả phòng ban khác), tự đặt versionNumber tuỳ ý (đâm
    // ra 2 version trùng số hoặc "nhảy cóc"), hoặc bổ sung version cho tài liệu gốc CHƯA duyệt xong.
    extraValidate: (payload, collection, user, appData, trashedItems) => {
      if (!user.perms?.admin && !user.perms?.uploadAll) {
        throw new CreateError(403, 'Bạn không có quyền tải lên tài liệu');
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'DOC');
      // Tệp tài liệu (#docFile ở index.html) — xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.fileUrl, 'Tệp tài liệu');
      // Thumbnail (10/2026, theo yêu cầu người dùng "Mục kho tài liệu cần hiển thị thumbnail minh hoạ") —
      // ảnh trang đầu THẬT do CLIENT tự vẽ từ PDF.js lúc tải lên rồi upload như 1 ảnh bình thường (xem
      // generateDocThumbnail() ở module-tailieu.js), tuỳ chọn — tài liệu không phải PDF hoặc trình duyệt
      // không vẽ được thì để trống, client tự rơi về icon theo loại tệp (getFileKind()).
      payload.thumbnailUrl = payload.thumbnailUrl ? String(payload.thumbnailUrl).trim() : '';
      assertUploadedFileUrl(payload.thumbnailUrl, 'Ảnh minh hoạ tài liệu');
      if (payload.rootDocId != null) {
        const rootId = Number(payload.rootDocId);
        const root = (collection || []).find(d => d.id === rootId && d.rootDocId == null);
        if (!root) throw new CreateError(400, 'Tài liệu gốc không tồn tại');
        const family = (collection || []).filter(d => d.id === rootId || d.rootDocId === rootId)
          .sort((a, b) => (a.versionNumber || 1) - (b.versionNumber || 1));
        const latest = family[family.length - 1];
        // Chỉ chặn khi version mới nhất đang xử lý dở (PENDING: chờ duyệt, DRAFT: chờ sửa & trình lại) —
        // REJECTED là kết quả CUỐI của lượt đó nên KHÔNG chặn, nếu không tài liệu bị từ chối sẽ vĩnh viễn
        // không thể cập nhật được nữa (khớp isDocFamilyLatestBlocking() ở index.html).
        if (!latest || latest.status === 'PENDING' || latest.status === 'DRAFT') {
          throw new CreateError(409, 'Không thể cập nhật khi phiên bản mới nhất của tài liệu này đang chờ xử lý (chờ duyệt hoặc chờ sửa & trình lại)');
        }
        // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Tạo phiên bản Tài Liệu mới không kiểm quyền trên bản
        // gốc"): trước đây so `payload.dept` (CLIENT tự gửi, KHÔNG đáng tin — xem chú thích "Khớp
        // uploadDoc()..." ở trên: client tự tính cả payload rồi gửi nguyên) với `root.dept`, trong khi
        // giá trị THỰC SỰ được lưu vào bản ghi lại là `user.dept` (forceOwnDept: true, xem
        // validateAndPrepareCreate() — `finalDept` luôn = user.dept, không đụng gì tới payload.dept).
        // Nghĩa là 1 tài khoản Phòng B chỉ cần tự soạn request với `dept: "Phòng A"` (khớp root.dept)
        // là qua được chốt chặn này dù chưa từng thuộc Phòng A — bản ghi lưu xong vẫn mang dept THẬT
        // (Phòng B) của họ, tạo ra 1 "phiên bản" lệch phòng ban với bản gốc mà không ai phát hiện qua
        // chốt chặn tưởng như đã kiểm đúng. So với `user.dept` (giá trị xác thực, không thể giả mạo)
        // mới đúng ý nghĩa "chỉ đúng phòng ban của tài liệu gốc mới được tạo phiên bản mới".
        if (user.dept !== root.dept) {
          throw new CreateError(400, 'Phòng ban của phiên bản mới phải khớp với tài liệu gốc');
        }
        // cat/displayCode/versionNumber/code PHẢI tự tính lại ở server, không tin giá trị client gửi.
        payload.cat = root.cat;
        payload.rootDocId = rootId;
        payload.displayCode = root.displayCode || root.code;
        payload.versionNumber = (latest.versionNumber || family.length) + 1;
        payload.code = `${payload.displayCode}-V${payload.versionNumber}`;
        if ((collection || []).some(d => d.code === payload.code)) {
          throw new CreateError(409, `Mã "${payload.code}" đã tồn tại`);
        }
        // Quét thêm Thùng Rác (trashedItems do routes/create.js đọc trước rồi truyền vào — xem chú
        // thích tham số trashedItems của validateAndPrepareCreate() ở trên): version code tính tự
        // động ở đây cũng phải tránh trùng với version đã bị xoá trước đó của CHÍNH tài liệu gốc này.
        if ((trashedItems || []).some(t => t.code === payload.code)) {
          throw new CreateError(409, `Mã "${payload.code}" đã từng được dùng cho 1 phiên bản đã xoá — vui lòng thử lại`);
        }
      } else {
        // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "'cat' không đối chiếu danh mục"): mã hồ
        // sơ GỐC (generateCode ở trên -> generateDocCode()/lib/recordCodeGen.js) suy trực tiếp viết tắt
        // từ CHÍNH payload.cat này (qua getDocCatAbbr(), tự rơi về deriveAbbr() nếu cat không khớp cấu
        // hình admin — KHÔNG throw), nên trước đây 1 tài liệu GỐC có thể mang 'cat' bịa/không tồn tại
        // trong danh mục (appData.cats) mà vẫn tạo được, sinh ra mã tra cứu sai phân loại. Chỉ áp dụng
        // cho bản GỐC — phiên bản mới kế thừa cat của root (payload.cat = root.cat, nhánh trên) nên luôn
        // hợp lệ sẵn.
        const validCats = new Set(appData?.cats || []);
        if (validCats.size && !validCats.has(payload.cat)) {
          throw new CreateError(400, `Phân loại tài liệu không hợp lệ: ${payload.cat}`);
        }
        payload.versionNumber = 1;
        payload.rootDocId = null;
        // displayCode của bản GỐC LUÔN = chính code của nó (khớp uploadDoc() ở module-tailieu.js) —
        // trước đây tin nguyên giá trị client gửi; nay code do server sinh (generateCode ở trên) nên
        // displayCode cũng phải bám theo, không thì 2 field lệch nhau.
        payload.displayCode = payload.code;
      }
      // status/currentStep/history PHẢI gán cứng ở server (khớp uploadDoc() ở index.html, dùng đúng
      // thông tin XÁC THỰC của người gọi thay vì tin currentUser.name/username client tự gửi) — trước
      // đây module này không đụng tới 3 field trạng thái này, 1 request tự soạn (bỏ qua UI) có thể tự
      // đặt sẵn status:"APPROVED" cùng history giả để bỏ qua toàn bộ quy trình duyệt.
      payload.status = 'PENDING';
      payload.currentStep = 1;
      // "Phát Hành" (10/2026, "6-module", đã xác nhận): field published LUÔN bắt đầu false — kể cả bản
      // GỐC lẫn PHIÊN BẢN mới (payload.rootDocId != null, nhánh phía trên) — không kế thừa published từ
      // bản trước đó. Chỉ chuyển true qua action riêng publishDoc() (lib/recordActions.js, cần docPublish
      // + status APPROVED), ÁP DỤNG THEO TỪNG BẢN GHI VERSION (không tự lan sang version khác, kể cả
      // version mới hơn của cùng họ tài liệu) — xem canViewDoc()/canDownloadRecordFile() đã thêm nhánh
      // "published && docViewPublished/docDownloadPublished" riêng, độc lập hẳn với mọi lớp quyền cũ.
      payload.published = false;
      payload.history = [{
        step: 0,
        stepName: 'Tải lên & Trình ký',
        approver: user.name,
        username: user.username,
        action: 'UPLOADED',
        time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];
      // "Nhóm Phê Duyệt Cuối" (10/2026) — xác thực + đông cứng lựa chọn (nếu quy trình DOC đã được admin
      // cấu hình đủ groups+levels ở extraApprovalGroups_DOC/extraApprovalLevels_DOC) — trả null (không
      // gắn field gì) nếu chưa cấu hình, giữ nguyên hành vi cũ 100%. Xem appendExtraApprovalLayers() ở
      // lib/workflowEngine.js (MODULE_CONFIGS.docs.resolveWfConfig) — nơi append các bước này vào cuối
      // quy trình phòng ban mỗi lần cần tra steps/approvers (docs KHÔNG snapshot effectiveSteps).
      const extraApproval = prepareExtraApprovalSelectionForCreate('DOC', payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  // Tin nội bộ (Bước 2b): KHÔNG có khái niệm phòng ban để chọn — dept trong hồ sơ chỉ là thông tin
  // hiển thị (phòng ban của người đăng), không phải phạm vi được cấp. forceOwnDept ép dept = phòng ban
  // thật của người đăng (bỏ qua giá trị client gửi) nên scopeAllows() luôn đi qua nhánh "own dept" —
  // quyền thật sự nằm ở extraValidate theo type (NEWS/TRAINING/REWARD cần cờ riêng, SHARE ai cũng được,
  // khớp canCreateInternalPost() ở index.html). Trước Bước 2b, type/dept/author đều do client tự gửi.
  internalPosts: {
    dbKey: 'internalPosts',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'author', creatorNameField: 'authorName',
    // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #14 cụm Truyền Thông Nội Bộ/Đào Tạo):
    // trước đây code = `${PREFIX}-${Date.now()}` tính HOÀN TOÀN Ở CLIENT (INTERNAL_TYPE_PREFIX, core.js)
    // — 1 request tự soạn gửi thẳng code tuỳ ý, không theo đúng khuôn PREFIX-theo-TYPE (VD gắn code "TN-"
    // (Tin Tức) cho 1 bài REWARD). SINH LẠI ở đây — PHẢI GIỮ KHỚP 100% với INTERNAL_TYPE_PREFIX ở
    // public/js/core.js (mirror đúng nguyên tắc lib/recordCodeGen.js đã áp cho docs/submissions/
    // contracts/licenses). Dạng PREFIX-<timestamp> vẫn khớp CODE_SEQ_SUFFIX_RE nên cơ chế tự thử lại khi
    // trùng (validateAndPrepareCreate() ở trên) vẫn hoạt động bình thường nếu hiếm khi đụng độ.
    generateCode: (payload) => {
      const prefix = { NEWS: 'TN', TRAINING: 'DT', REWARD: 'KT', SHARE: 'CS' }[payload.type] || 'BD';
      return `${prefix}-${Date.now()}`;
    },
    extraValidate: (payload, collection, user, appData) => {
      const type = payload.type;
      if (!canCreateInternalPostType(user, type)) throw new CreateError(403, 'Bạn không có quyền đăng bài ở phân hệ này');

      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #9 cụm Truyền Thông Nội Bộ/Đào Tạo):
      // title/content trước đây KHÔNG được validate gì ở server (chỉ bắt buộc ở client qua thuộc tính
      // `required` của form, bỏ qua được bằng 1 request tự soạn) — bài trống/toàn khoảng trắng vẫn tạo
      // được. content cũng không có trần độ dài như comment (đã cắt 5000 ký tự, xem
      // addInternalPostComment() ở lib/recordActions.js) — cắt cùng mức ở đây cho nhất quán.
      const title = String(payload.title || '').trim();
      if (!title) throw new CreateError(400, 'Vui lòng nhập tiêu đề bài viết');
      payload.title = title.slice(0, 300);
      // content (+ contentFormat 'html' của bài mới, sanitize allowlist ở server) và images/coverImage/videos
      // (9/2026) — xem normalizeInternalPostContent()/normalizeInternalPostMedia() ở đầu file.
      normalizeInternalPostContent(payload);
      normalizeInternalPostMedia(payload);
      // Góc Chia Sẻ (SHARE, 10/2026 theo yêu cầu người dùng: "góc chia sẻ hông cho phép up file video có
      // thể nhúng link youtube") — CHỈ cho nhúng link YouTube, KHÔNG cho tải file video lên server (khác
      // Nhịp Sống HCRC/NEWS vẫn cho cả 2 cách). Client đã ẩn nút "Tải video lên" cho tab này (module-
      // internalcomms-nhipsong.js setInternalSubTab()) — chặn LẠI ở đây (không chỉ ẩn UI) vì 1 request tự
      // soạn gửi thẳng {type:'upload',...} vẫn né được nếu chỉ chặn phía client. Đường TẠO luôn là bài
      // MỚI (không có video cũ nào cần giữ lại) nên chặn thẳng, không cần "chỉ chặn video MỚI thêm vào"
      // như đường SỬA (editInternalPost(), lib/recordActions.js — xem chú thích riêng ở đó về lý do khác
      // nhau: bài SHARE cũ lỡ có video tải lên từ TRƯỚC đợt siết này vẫn phải sửa được các trường khác).
      if (type === 'SHARE' && payload.videos.some(v => v.type !== 'youtube')) {
        throw new CreateError(400, 'Góc Chia Sẻ chỉ cho phép nhúng link YouTube, không cho tải file video lên.');
      }

      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Cao — cụm Truyền Thông Nội Bộ): 4 field "tương tác"
      // dưới đây trước đây đi thẳng từ payload client vào bản ghi (validateAndPrepareCreate() spread
      // NGUYÊN payload ở cuối file), nên 1 request tự soạn gửi kèm
      // comments:[{username:'giamdoc', content:'...'}] lúc TẠO là dựng được nguyên 1 luồng bình luận
      // GIẢ MẠO lãnh đạo/lượt thích khống ngay trên bảng tin công khai. Đường SỬA đã an toàn từ trước
      // (editInternalPost() whitelist field, lib/recordActions.js) — đây là lỗ hổng RIÊNG của đường TẠO.
      // Mọi field này chỉ được ghi qua đúng action riêng của chúng ở lib/recordActions.js
      // (addInternalPostComment()/toggleInternalPostLike()/markInternalPostRead()).
      payload.comments = [];
      payload.likes = [];
      payload.readBy = [user.username]; // tác giả tính là đã đọc bài của chính mình (khớp client cũ)
      payload.createdAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); // mốc tạo chốt Ở SERVER, không tin client

      // Tệp đính kèm (tuỳ chọn) — chặn scheme "javascript:" trước khi lưu, xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.attachment?.fileUrl, 'Tệp đính kèm');
      // LỖI ĐÃ VÁ (11/2026, "Việc E" theo yêu cầu người dùng): Nhịp Sống HCRC/Góc Chia Sẻ chỉ còn đính
      // kèm ẢNH qua gallery (images[]/coverImage, normalizeInternalPostMedia() ở trên) — ô "Tệp Đính Kèm"
      // (tài liệu pdf/docx/xlsx) đã bỏ khỏi form. Chặn LẠI ở đây (không chỉ ẩn UI) vì 1 request tự soạn
      // gửi thẳng `attachment` không phải ảnh vẫn né được nếu chỉ chặn phía client — cùng nguyên tắc đã
      // áp cho SHARE/video ngay phía trên. Đường TẠO luôn là bài MỚI nên chặn thẳng; đường SỬA
      // (editInternalPost(), lib/recordActions.js) có chú thích riêng để KHÔNG xoá đính kèm tài liệu cũ
      // của bài có từ trước đợt siết này.
      if ((type === 'NEWS' || type === 'SHARE') && payload.attachment && !isInternalPostImageAttachmentUrl(payload.attachment.fileUrl)) {
        throw new CreateError(400, 'Nhịp Sống HCRC/Góc Chia Sẻ chỉ cho phép đính kèm ảnh, không cho tải tệp tài liệu lên.');
      }

      // Trường bổ sung (Biểu Mẫu > Truyền Thông Nội Bộ - Nhịp Sống HCRC/Góc Chia Sẻ, tách riêng 10/2026)
      // — chỉ NEWS/SHARE còn hiện #dynamicFieldsContainer_INTERNAL_POST ở client (xem
      // CORE_FIELD_MANIFEST.INTERNAL_POST_NEWS/INTERNAL_POST_SHARE). modKey PHẢI khớp đúng modKey client
      // dùng để thu thập (collectDynamicFieldsData() ở module-internalcomms-nhipsong.js).
      if (type === 'NEWS' || type === 'SHARE') {
        validateRequiredCustomData(payload.customData, appData?.formTemplates, type === 'SHARE' ? 'INTERNAL_POST_SHARE' : 'INTERNAL_POST_NEWS');
      }

      // postCategory ("chuyên đề") — chỉ NEWS (Nhịp Sống HCRC) và SHARE (Góc Chia Sẻ) có, dùng CHUNG
      // tên field nhưng khác danh sách giá trị hợp lệ theo type (appData.internalNewsCategories vs
      // appData.internalShareCategories) — xem defaults.js. 2 type còn lại (TRAINING/REWARD) không có
      // khái niệm chuyên đề nên luôn xoá field này khỏi payload.
      if (type === 'NEWS' || type === 'SHARE') {
        const catList = type === 'NEWS' ? (appData.internalNewsCategories || []) : (appData.internalShareCategories || []);
        const catKey = (payload.postCategory || '').trim();
        if (!catKey || !catList.some(c => c.key === catKey)) {
          throw new CreateError(400, 'Vui lòng chọn chuyên đề hợp lệ cho bài viết');
        }
        payload.postCategory = catKey;
      } else {
        delete payload.postCategory;
      }

      // Lưu Nháp (Đợt 1 Nhịp Sống HCRC/Góc Chia Sẻ) — tác giả vẫn cần đúng quyền đăng bài theo type ở
      // trên, chỉ khác ở chỗ KHÔNG đưa vào hàng chờ duyệt/công khai ngay. submitInternalPostDraft() ở
      // lib/recordActions.js sẽ chuyển DRAFT -> PENDING/APPROVED sau, dùng lại đúng luật gán status bên
      // dưới (không lặp lại logic ở 2 chỗ).
      const isDraft = payload.draft === true;
      delete payload.draft;
      for (const k of ['approvedBy', 'approvedByName', 'approvedAt', 'rejectedBy', 'rejectedByName', 'rejectedAt', 'rejectReason', 'hiddenBy', 'hiddenAt', 'infoRequestComment']) delete payload[k];

      // Lịch đăng bài (Nhịp Sống HCRC) — publishAt để trống = đăng ngay, có giá trị = "Chờ đăng" cho tới
      // khi tới giờ (tính live ở canViewInternalPost/render, KHÔNG cron — giống pinExpiresAt bên dưới).
      // Chỉ NEWS mới đặt lịch được (SHARE/TRAINING/REWARD giữ nguyên hành vi đăng ngay khi duyệt xong).
      const publishAtRaw = payload.publishAt;
      if (type === 'NEWS' && publishAtRaw) {
        const ts = new Date(publishAtRaw).getTime();
        if (!Number.isFinite(ts)) throw new CreateError(400, 'Thời gian đăng bài không hợp lệ');
        payload.publishAt = new Date(ts).toISOString();
      } else {
        payload.publishAt = null;
      }

      if (isDraft) {
        payload.status = 'DRAFT';
      } else {
        // Góc Chia Sẻ (SHARE) cần người có quyền internalPostApprove/admin duyệt trước khi công khai —
        // status GÁN Ở SERVER (không tin giá trị client tự gửi). Người đăng đã có quyền duyệt thì không
        // cần tự duyệt lại bài của chính mình. 3 type còn lại không qua bước duyệt (đã gác quyền đăng ở
        // trên) nên luôn APPROVED.
        payload.status = (type === 'SHARE' && !user.perms?.admin && !user.perms?.internalPostApprove)
          ? 'PENDING' : 'APPROVED';
      }

      // Ghim lên trang chủ (Đợt E) — chỉ Tin tức/Đào tạo/Khen thưởng (Góc chia sẻ còn phải qua duyệt
      // mới công khai nên không ghim được), chỉ người có quyền internalPostApprove/admin. pinExpiresAt
      // TÍNH Ở SERVER từ số ngày client chọn (payload.pinDurationDays) — không tin thẳng timestamp
      // client tự gửi để tránh ghim vĩnh viễn/quá hạn cho phép.
      const PIN_DURATION_DAYS_ALLOWED = [3, 7, 14, 30];
      const pinDurationDaysRaw = payload.pinDurationDays;
      delete payload.pinDurationDays;
      const wantsPin = pinDurationDaysRaw !== undefined && pinDurationDaysRaw !== null && pinDurationDaysRaw !== '';
      if (wantsPin) {
        if (type === 'SHARE') throw new CreateError(400, 'Không thể ghim bài Góc Chia Sẻ lên trang chủ');
        if (!user.perms?.admin && !user.perms?.internalPostApprove) throw new CreateError(403, 'Bạn không có quyền ghim bài lên trang chủ');
        const days = Number(pinDurationDaysRaw);
        if (!PIN_DURATION_DAYS_ALLOWED.includes(days)) throw new CreateError(400, 'Thời hạn ghim không hợp lệ');
        payload.pinned = true;
        payload.pinExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
        payload.pinnedBy = user.username;
      } else {
        payload.pinned = false;
        payload.pinExpiresAt = null;
        payload.pinnedBy = null;
      }
    }
  },
  // Đề nghị thanh toán TẠO THỦ CÔNG (module "Tổng Hợp" > "Thanh toán" > "Tạo đề nghị thủ công") —
  // không có dept-scope (kế toán tạo được cho bất kỳ phòng ban nào), chỉ cần quyền paymentManage.
  // Đề nghị tự sinh từ Hợp đồng/Mua Bán/Sửa Chữa/Đầu Tư (sourceModule khác 'MANUAL') KHÔNG đi qua
  // route này — chúng được tạo trực tiếp ở routes/records.js khi bấm "Chuyển Sang Thanh Toán" (xem
  // lib/recordActions.js startContractPayment()/startOfficePayment()).
  paymentRequests: {
    dbKey: 'paymentRequests',
    getScope: () => ({ all: true, depts: [] }),
    creatorField: 'createdBy', creatorNameField: 'createdByName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.paymentManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo đề nghị thanh toán');
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'PAYMENT');
      // Đề nghị tạo thủ công (không có nguồn Hợp đồng/Mua Bán/Sửa Chữa để suy ra tên) — thiếu tiêu đề
      // để lại 1 hồ sơ trống trong danh sách chờ duyệt, khó nhận diện.
      payload.title = String(payload.title || '').trim();
      if (!payload.title) throw new CreateError(400, 'Vui lòng nhập tiêu đề đề nghị thanh toán');
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "dept chỉ được đối chiếu danh mục lúc SỬA,
      // KHÔNG lúc TẠO"): 'dept' quyết định TOÀN BỘ quy trình duyệt (paymentDeptWorkflows, tra ĐỘNG mỗi
      // lượt duyệt — xem MODULE_CONFIGS.paymentRequests ở lib/workflowEngine.js). getScope trả {all:true}
      // nên scopeAllows() luôn qua với BẤT KỲ chuỗi dept nào — trước đây chỉ editPaymentRequest() (sửa,
      // xem lib/recordActions.js) đối chiếu danh mục thật, nhánh TẠO ở đây thì không, cho phép 1 đề nghị
      // mang dept bịa/không tồn tại lọt qua toàn bộ engine duyệt phòng ban (không khớp cấu hình nào ->
      // rơi vào workflow mặc định). Đối chiếu ngay tại đây, khớp đúng luật editPaymentRequest() đã có.
      payload.dept = String(payload.dept || '').trim();
      if (!payload.dept) throw new CreateError(400, 'Vui lòng chọn Phòng Ban');
      const validDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
      if (validDepts.size && !validDepts.has(payload.dept)) {
        throw new CreateError(400, `Phòng ban không hợp lệ: ${payload.dept}`);
      }
      payload.sourceModule = 'MANUAL';
      payload.sourceId = null;
      payload.sourceCode = null;
      // Tạo thủ công KHÔNG có khái niệm paymentType (không gắn nguồn Hợp đồng) -> sourcePaymentType luôn
      // null, đi theo chế độ xác nhận TỪNG ĐỢT như mọi nguồn không phải ONE_TIME (xem
      // confirmPaymentInstallment()/confirmPaymentRequestLumpSum() ở lib/recordActions.js).
      payload.sourcePaymentType = null;
      // LUÔN tạo NHÁP — TRƯỚC ĐÂY đề nghị tạo thủ công đi thẳng PENDING (không có khái niệm NHÁP), giờ
      // đổi THỐNG NHẤT với mọi nguồn khác (Hợp đồng/Mua Bán/Sửa Chữa): phải đính kèm "Hồ Sơ Đề Nghị Thanh
      // Toán" (multi-file, xem requestFiles bên dưới) rồi mới "Chuyển Xác Nhận Thanh Toán" được — currentStep/
      // history chỉ khởi tạo THẬT lúc submitPaymentRequest() (DRAFT -> PENDING), khớp đúng đề nghị có nguồn.
      payload.status = 'DRAFT';
      payload.currentStep = 0;
      payload.history = [];
      const installments = Array.isArray(payload.installments) ? payload.installments : [];
      if (!installments.length) throw new CreateError(400, 'Cần ít nhất 1 đợt thanh toán');
      // Số tiền từng đợt CHƯA bắt buộc > 0 ngay lúc tạo NHÁP (chỉ bắt buộc lúc "Chuyển Xác Nhận Thanh
      // Toán", xem submitPaymentRequest() ở lib/recordActions.js) — khớp đúng luật NHÁP của đề nghị có
      // nguồn Hợp đồng/Mua Bán/Sửa Chữa (editPaymentRequest() nhánh NHÁP).
      // files — "Hồ Sơ Đề Nghị Thanh Toán" RIÊNG theo TỪNG đợt (multi-file, BỔ SUNG cạnh requestFiles dùng
      // CHUNG cho cả đề nghị bên dưới) — TUỲ CHỌN, mirror đúng buildPaymentInstallments() ở lib/recordActions.js
      // để 2 đường tạo đề nghị thanh toán (có nguồn/thủ công) không lệch luật nhau.
      payload.installments = installments.map(it => {
        const rawAmount = it?.amount;
        const n = (rawAmount === '' || rawAmount === null || rawAmount === undefined) ? NaN : Number(rawAmount);
        const itFiles = Array.isArray(it?.files) ? it.files.slice(0, 20) : [];
        assertUploadedFileUrlList(itFiles, 'Hồ sơ đề nghị thanh toán theo đợt');
        return {
          description: (it?.description || '').trim(), amount: Number.isFinite(n) ? n : null, dueDate: it?.dueDate || '',
          files: itFiles.filter(f => f && typeof f === 'object' && f.fileUrl && f.fileName)
            .map(f => ({ fileUrl: String(f.fileUrl), fileName: String(f.fileName).slice(0, 200), fileType: f.fileType ? String(f.fileType).slice(0, 100) : null })),
          confirmed: false, confirmedAt: null, confirmedBy: null, confirmFileUrl: null, confirmFileName: null, confirmFileType: null
        };
      });
      payload.amount = payload.installments.reduce((sum, it) => sum + (it.amount || 0), 0);
      // "Hồ Sơ Đề Nghị Thanh Toán" (multi-file) — TUỲ CHỌN hoàn toàn (đính kèm tham khảo nếu muốn, có thể
      // thêm sau qua sửa NHÁP ở "🗂️ Quản Lý Thanh Toán") — 10/2026, theo đúng yêu cầu người dùng "giữ
      // logic cũ": KHÔNG còn bắt buộc ở bước "Chuyển Xác Nhận Thanh Toán" nữa (xem submitPaymentRequest()
      // ở lib/recordActions.js) — tệp CHỨNG TỪ bắt buộc đúng ở bước xác nhận CUỐI (confirmPaymentInstallment()/
      // confirmPaymentRequestLumpSum()).
      const requestFiles = Array.isArray(payload.requestFiles) ? payload.requestFiles.slice(0, 20) : [];
      assertUploadedFileUrlList(requestFiles, 'Hồ sơ đề nghị thanh toán');
      payload.requestFiles = requestFiles
        .filter(f => f && typeof f === 'object' && f.fileUrl && f.fileName)
        .map(f => ({ fileUrl: String(f.fileUrl), fileName: String(f.fileName).slice(0, 200), fileType: f.fileType ? String(f.fileType).slice(0, 100) : null }));
      // "Nhóm Phê Duyệt Cuối" (10/2026) — xác thực + đông cứng NGAY LÚC TẠO NHÁP (paymentRequests không
      // có "extraValidate" riêng nào chạy lại lúc submitPaymentRequest() DRAFT->PENDING — đơn giản hơn
      // xác thực lại lần 2 ở đó, đánh đổi: nếu admin đổi cấu hình nhóm trong lúc hồ sơ còn NHÁP, lựa chọn
      // đã đông cứng từ lúc tạo vẫn giữ nguyên, không tự cập nhật theo — chấp nhận được vì NHÁP thường
      // chuyển sang PENDING ngay). Xem chú thích đầy đủ ở docs.extraValidate() phía trên.
      const extraApproval = prepareExtraApprovalSelectionForCreate('PAYMENT', payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  // Văn phòng phẩm — "kỳ đăng ký": KHÔNG có khái niệm phòng ban để chọn (dùng chung toàn công ty),
  // dept trong hồ sơ chỉ để hiển thị "ai tạo kỳ này" — giống internalPosts, forceOwnDept + getScope
  // rỗng nên scopeAllows() luôn qua, quyền thật nằm ở extraValidate (chỉ vppManage/admin).
  vppPeriods: {
    dbKey: 'vppPeriods',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.vppManage) {
        throw new CreateError(403, 'Chỉ người có quyền quản lý Văn phòng phẩm mới được tạo kỳ đăng ký');
      }
      if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên kỳ đăng ký');
      const items = Array.isArray(payload.catalogItems) ? payload.catalogItems : [];
      const cleaned = items
        .map(it => ({
          code: String(it?.code || '').trim(),
          name: String(it?.name || '').trim(),
          unit: String(it?.unit || '').trim(),
          origin: String(it?.origin || '').trim(),
          spec: String(it?.spec || '').trim(),
          price: (it?.price === null || it?.price === undefined || it?.price === '') ? null
            : (Number.isFinite(Number(it.price)) ? Number(it.price) : null),
          note: String(it?.note || '').trim()
        }))
        .filter(it => it.name);
      if (!cleaned.length) throw new CreateError(400, 'Danh mục mặt hàng trống — vui lòng tải lên file danh mục hợp lệ');
      const priceError = missingPriceError(cleaned);
      if (priceError) throw new CreateError(400, priceError);
      payload.catalogItems = cleaned;
      if (payload.startDate && payload.endDate && payload.endDate < payload.startDate) {
        throw new CreateError(400, 'Ngày kết thúc phải sau ngày bắt đầu');
      }
      // Ngân sách/người (VNĐ, tuỳ chọn — null/0 = không giới hạn): TỪ v22.5 đây là mức MẶC ĐỊNH, áp
      // dụng cho phòng ban nào KHÔNG có mức riêng ở deptBudgetRates bên dưới — không còn là mức trần
      // chung áp CỨNG cho mọi phòng. deptHeadcounts là số nhân sự từng phòng ban CHỐT (snapshot) tại
      // thời điểm tạo kỳ — admin có thể sửa tay khác số tài khoản đang hoạt động thật (VD người nghỉ
      // dài hạn, nhân viên mới chưa có tài khoản). deptBudgetRates: {dept: mức/người RIÊNG của phòng đó
      // — VD phòng A 100.000đ/người, phòng B 150.000đ/người}, chỉ cần khai những phòng có mức KHÁC mức
      // mặc định (xem resolveVppDeptBudget() ở lib/vppCatalog.js). Ngân sách phòng ban = mức/người ×
      // deptHeadcounts, dùng để CHẶN THẬT lúc "Gửi phê duyệt" (chặn theo TỔNG quỹ phòng, không còn
      // chặn riêng từng người — xem submitVppRegistration() ở lib/recordActions.js + khoá
      // vpp_dept_budget:<periodId>:<dept> ở routes/records.js chống race condition tranh nhau 1 quỹ
      // chung — đã đổi thiết kế cũ theo yêu cầu người dùng, KHÔNG còn chặn theo từng cá nhân nữa).
      const perPersonBudgetRaw = payload.perPersonBudget;
      payload.perPersonBudget = (perPersonBudgetRaw === null || perPersonBudgetRaw === undefined || perPersonBudgetRaw === '')
        ? null : Math.max(0, Number(perPersonBudgetRaw) || 0);
      const headcountsRaw = (payload.deptHeadcounts && typeof payload.deptHeadcounts === 'object') ? payload.deptHeadcounts : {};
      const cleanedHeadcounts = {};
      Object.keys(headcountsRaw).forEach(dept => {
        const n = Math.max(0, Math.round(Number(headcountsRaw[dept]) || 0));
        if (dept && n > 0) cleanedHeadcounts[dept] = n;
      });
      payload.deptHeadcounts = cleanedHeadcounts;
      const ratesRaw = (payload.deptBudgetRates && typeof payload.deptBudgetRates === 'object') ? payload.deptBudgetRates : {};
      const cleanedRates = {};
      Object.keys(ratesRaw).forEach(dept => {
        const n = Math.max(0, Number(ratesRaw[dept]) || 0);
        if (dept && n > 0) cleanedRates[dept] = n;
      });
      payload.deptBudgetRates = cleanedRates;
      payload.status = 'OPEN';
      payload.closedAt = null;
      payload.closedBy = null;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'VPP');
    }
  },
  // Văn phòng phẩm — đăng ký của từng nhân viên cho 1 kỳ. Cũng forceOwnDept (dept = phòng ban thật của
  // người đăng ký, dùng để tra cứu quy trình duyệt theo phòng qua vppDeptWorkflows) — AI đã đăng nhập
  // đều đăng ký được (không cần cờ quyền riêng, giống internalPosts loại SHARE), quyền thật sự nằm ở
  // kiểm tra kỳ còn mở + chưa đăng ký trùng bên dưới. Phải tra cứu SANG collection vppPeriods — CALLER
  // (routes/create.js) đọc sẵn và gộp vào appData.vppPeriods TRƯỚC khi gọi (giống cách submissions dùng
  // appData.submissionDeptWorkflows) — file này KHÔNG tự đọc DB/collection khác, giữ đúng nguyên tắc cũ
  // (xem đầu file) để stub test vẫn tái dùng được y nguyên, không cần async.
  //
  // "Kết thúc chọn" (nút ở giao diện) LUÔN tạo hồ sơ ở trạng thái NHÁP — CHƯA vào quy trình duyệt (bấm
  // "Gửi" riêng mới chuyển NHÁP -> CHỜ DUYỆT, xem routes/records.js POST .../submit). NHÁP còn sửa được
  // (routes/records.js POST .../update, tái dùng đúng logic làm sạch mặt hàng ở dưới qua vppCatalog.js).
  // vppRegisterOtherDept {all, depts[]} (12/2026, theo yêu cầu người dùng: "tôi muốn đăng ký hộ phòng ban
  // khác thì tôi xử lý ntn") — CHUYỂN forceOwnDept: true -> false để payload.dept (client gửi, mặc định =
  // phòng mình nếu không có quyền này, xem module-vpp.js) được dùng làm dept CUỐI CÙNG. scopeAllows() ở
  // dưới vẫn LUÔN cho qua đúng phòng ban CỦA CHÍNH NGƯỜI ĐĂNG KÝ (nhánh `dept && user.dept === dept` —
  // không đổi hành vi cũ cho ai chưa được cấp quyền mới), chỉ CHO THÊM phòng khác nếu
  // user.perms.vppRegisterOtherDept có {all:true} hoặc dept nằm trong {depts:[...]} — admin tích chọn
  // qua multi-select ở Cây Phân Quyền (systemSection.html khối 12, renderVppRegisterOtherDeptScopeCheckboxes()
  // ở module-admin.js). Không có quyền này thì payload.dept khác user.dept sẽ bị scopeAllows() chặn 403
  // ("Bạn không có quyền tạo hồ sơ cho phòng ban này") — không có cách lách qua payload thô.
  vppRegistrations: {
    dbKey: 'vppRegistrations',
    forceOwnDept: false,
    getScope: (user) => user.perms?.vppRegisterOtherDept || {},
    creatorField: 'creator', creatorNameField: 'creatorName',
    // "1 hồ sơ/người/kỳ" (kiểm tra "duplicate" ở extraValidate bên dưới) là điều kiện trùng lặp GIỮA
    // NHIỀU bản ghi — không diễn đạt được bằng UNIQUE INDEX (Collection, Code) đơn giản như trùng mã,
    // giống hệt lý do meetings cần getLockKey ở trên: createForCollection() thường chỉ có unique index
    // đó chặn race, không chặn được 2 request tạo đăng ký CÙNG LÚC cho CÙNG 1 người ở CÙNG 1 kỳ (cả hai
    // đọc collection lúc "chưa ai đăng ký" trước khi request nào kịp ghi). Khoá theo cặp kỳ+người tạo.
    getLockKey: (payload, user) => `vpp_registration:${payload.periodId}:${user.username}`,
    extraValidate: (payload, collection, user, appData) => {
      // Người ĐĂNG KÝ được uỷ quyền theo phòng ban (xem checkbox "Người đăng ký" khối 12 cây phân
      // quyền) — trước đây module mở sẵn cho MỌI người đã đăng nhập, giờ chỉ người được uỷ quyền (hoặc
      // admin) mới đăng ký được, khớp yêu cầu "người đăng ký chịu trách nhiệm đăng ký cho phòng".
      if (!user.perms?.admin && !user.perms?.vppRegisterCreate) {
        throw new CreateError(403, 'Bạn không có quyền đăng ký Văn Phòng Phẩm — liên hệ người được uỷ quyền đăng ký của phòng mình');
      }
      // payload.dept đã được dùng để gác quyền ở validateAndPrepareCreate() (scopeAllows(), trước khi tới
      // đây) — chỉ trim lại cho SẠCH trước khi lưu vào record cuối cùng, KHÔNG đổi giá trị so với lúc gác
      // quyền (client luôn gửi đúng nguyên 1 trong các chuỗi phòng ban thật, không có khoảng trắng thừa).
      payload.dept = String(payload.dept || '').trim();
      const periodId = Number(payload.periodId);
      if (!Number.isFinite(periodId)) throw new CreateError(400, 'Thiếu kỳ đăng ký');
      const periods = appData?.vppPeriods || [];
      const period = periods.find(p => p.id === periodId);
      if (!period) throw new CreateError(404, 'Không tìm thấy kỳ đăng ký');
      // LỖI ĐÃ VÁ (re-audit lần 7, mức Thấp — "vppRegistrations hạn đăng ký so sánh UTC"): trước đây
      // so `new Date().toISOString().slice(0, 10)` — LUÔN lấy ngày theo giờ UTC. Trên máy chủ chạy giờ
      // VN (UTC+7), trong khung 00:00-06:59 sáng giờ VN, ngày UTC vẫn còn là NGÀY HÔM TRƯỚC — nếu
      // period.endDate rơi đúng vào ngày hôm trước đó, vẫn đăng ký được dù hạn (giờ VN) đã qua. CÙNG LỚP
      // LỖI đã vá cho trainingRegistrations/recruitmentReferrals/registerInternalPostTraining — dùng
      // đúng localDateStr(new Date()) (lib/attendance.js, đọc giờ LOCAL của máy chủ).
      const todayStr = require('./attendance').localDateStr(new Date());
      const pastEndDate = !!(period.endDate && todayStr > period.endDate);
      if (period.status !== 'OPEN' || pastEndDate) {
        throw new CreateError(409, 'Kỳ đăng ký này đã kết thúc, không thể đăng ký thêm');
      }
      if (vppPeriodNotStarted(period)) throw new CreateError(409, `Kỳ đăng ký này bắt đầu từ ${period.startDate.split('-').reverse().join('/')}, chưa đăng ký được`);
      // Chặn thật (không chỉ ẩn form ở client) — chức danh HIỆN TẠI của user nằm trong danh sách "Nhóm
      // Không Cấp Văn Phòng Phẩm" (vppExcludedJobTitles, khối 17 cây phân quyền, mảng chuỗi phẳng) thì
      // không đăng ký được, bất kể phòng ban. vppExcludedJobTitles là key AppData thường (không migrate
      // sang dbo.Records) nên đã có sẵn nguyên trong appData, không cần cross-load thêm gì. TRƯỚC ĐÂY
      // đây là 2 điều kiện lồng nhau (vppExcludeGroups[] + user.vppExcludeGroupIds[]) — xem
      // migrateVppExcludedJobTitles() ở seedDefaults.js cho lịch sử di trú.
      const excludedJobTitles = appData?.vppExcludedJobTitles || [];
      const isExcluded = !!user.jobTitle && excludedJobTitles.includes(user.jobTitle);
      if (isExcluded) throw new CreateError(403, 'Bạn không thuộc diện được đăng ký Văn phòng phẩm');
      // 1 hồ sơ/người/PHÒNG BAN/kỳ (12/2026, nới từ "1 hồ sơ/người/kỳ" — theo yêu cầu người dùng "đăng ký
      // hộ phòng ban khác": người được cấp vppRegisterOtherDept cho NHIỀU phòng cần tạo được NHIỀU hồ sơ
      // trong CÙNG 1 kỳ, mỗi hồ sơ cho đúng 1 phòng khác nhau — chặn theo (periodId, creator) KHÔNG kèm
      // dept như trước sẽ chỉ cho họ đăng ký được ĐÚNG 1 trong số các phòng được uỷ quyền, vô hiệu hoá
      // chính mục đích cấp quyền nhiều phòng). Người KHÔNG có quyền này vẫn hành xử Y HỆT cũ (dept luôn =
      // phòng mình, không đổi được nên vẫn chỉ 1 hồ sơ/kỳ trên thực tế). Vẫn kể cả đang NHÁP (sửa nháp
      // phải đi qua route .../update, không tạo hồ sơ thứ 2 cho CÙNG phòng). Từ chối (REJECTED)
      // và đã hủy (CANCELLED, v33.43) là trạng thái kết thúc hẳn nên cho phép đăng ký lại từ đầu.
      const duplicate = (collection || []).some(r =>
        r.periodId === periodId && r.creator === user.username && r.dept === payload.dept && !['REJECTED', 'CANCELLED'].includes(r.status));
      if (duplicate) throw new CreateError(409, 'Bạn đã có đăng ký cho phòng ban này ở kỳ này rồi (chỉ 1 đăng ký/người/phòng ban/kỳ) — vui lòng sửa hồ sơ nháp hiện có');

      payload.items = validateVppRegItems(payload.items, period.catalogItems);
      payload.periodCode = period.code;
      payload.periodName = period.name;
      payload.status = 'DRAFT';
      payload.currentStep = 0;
      payload.history = [];
      // "Nhóm Phê Duyệt Cuối" (10/2026) — đông cứng NGAY LÚC TẠO NHÁP (cùng đánh đổi đã nêu ở
      // paymentRequests.extraValidate() phía trên — submitVppRegistration() DRAFT->PENDING không xác
      // thực lại lựa chọn này). Xem chú thích đầy đủ ở docs.extraValidate() phía trên.
      const extraApproval = prepareExtraApprovalSelectionForCreate('VPP', payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình): vppRegistrations là collection DUY NHẤT
      // có formTemplates-eligible modKey nhưng KHÔNG BAO GIỜ gọi validateRequiredCustomData() — payload
      // spread nguyên vào bản ghi (dòng `const record = { ...payload, ... }` ở validateAndPrepareCreate())
      // không hề lọc/whitelist customData như mọi module khác. Dùng modKey RIÊNG 'VPP_REGISTRATION' (khác
      // 'VPP' — đó là form Tạo Kỳ Đăng Ký của vppPeriods, không phải form đăng ký này) — an toàn ngay cả
      // khi chưa admin nào cấu hình field nào cho modKey này (fields rỗng -> customData bị xoá sạch,
      // đúng ý whitelist "không cho phép key lạ" thay vì tin nguyên client gửi).
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'VPP_REGISTRATION');
    }
  },
  // ===== BÁO CÁO ĐỊNH KỲ (module con "Điều Hành", thường dùng cho báo cáo tuần) =====
  // Mô hình 2 tầng giống hệt VPP (kỳ + hồ sơ từng người) ở trên: reportPeriods = "kỳ báo cáo" (tên +
  // hạn chót nộp + phòng ban áp dụng), reportEntries = báo cáo NHÁP/Gửi của TỪNG nhân viên cho 1 kỳ.
  // Khác VPP: (1) reportPeriods có deptScope (phòng ban nào phải nộp — VPP dùng chung toàn công ty,
  // không cần), (2) không có "Yêu cầu bổ sung" (đã chốt bỏ qua) — SUBMITTED là chốt hẳn, nhân viên
  // không sửa lại được nữa. reportEntries dùng forceOwnDept + getScope rỗng giống hệt vppRegistrations
  // (KHÔNG gắn quyền scope riêng — với forceOwnDept, scopeAllows() LUÔN cho qua hành động trên đúng
  // phòng ban của chính người dùng bất kể scope, nên 1 quyền scope ở đây sẽ là quyền "chết", không bao
  // giờ thực sự chặn được gì — xem lib/workflowEngine.js/index.html scopeAllows()). Quyền thật sự nằm
  // ở kiểm tra "phòng ban của bạn có thuộc phạm vi kỳ" bên dưới.
  // Khâu Tổng hợp (Merge)/Chỉnh sửa/Phát hành xử lý ở lib/recordActions.js + routes/records.js (không
  // đi qua đường "tạo mới" này) — xem closeReportPeriod/mergeReportPeriod/... ở đó.
  reportPeriods: {
    dbKey: 'reportPeriods',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.reportManage) {
        throw new CreateError(403, 'Chỉ người có quyền quản lý Báo Cáo Định Kỳ mới được tạo kỳ báo cáo');
      }
      if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên kỳ báo cáo');
      if (!payload.endTime) throw new CreateError(400, 'Thiếu hạn chót nộp báo cáo');
      if (new Date(payload.endTime).getTime() <= Date.now()) {
        throw new CreateError(400, 'Hạn chót nộp báo cáo phải ở trong tương lai');
      }
      const deptScope = payload.deptScope || {};
      const cleanedDepts = Array.isArray(deptScope.depts) ? deptScope.depts.filter(d => typeof d === 'string' && d.trim()) : [];
      if (!deptScope.all && !cleanedDepts.length) {
        throw new CreateError(400, 'Vui lòng chọn ít nhất 1 phòng ban áp dụng, hoặc chọn "Tất cả phòng ban"');
      }
      payload.deptScope = { all: !!deptScope.all, depts: deptScope.all ? [] : cleanedDepts };
      payload.status = 'OPEN';
      payload.closedAt = null;
      payload.closedBy = null;
      payload.compilation = null;
      // taskCompilation: bản "Tổng Hợp Theo Công Việc" (đối chiếu) — TÁCH RIÊNG khỏi compilation ở trên
      // (bản tổng hợp CHÍNH THỨC từ báo cáo người dùng nộp) để 2 bên không đè lên nhau, xem
      // mergeReportPeriodByTasks() ở lib/recordActions.js.
      payload.taskCompilation = null;
      // pdfCompilation: bản tổng hợp ghép file PDF THẬT (song song compilation ở trên, vốn ghép từ
      // parsedSlides .pptx) — dành cho reportEntries.entryType==='PDF', xem mergeReportPeriodPdf()/
      // publishReportPeriodPdf() ở lib/recordActions.js.
      payload.pdfCompilation = null;
      delete payload.extensions; delete payload.notifiedDeadlineThresholds;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'REPORT_PERIOD');
    }
  },
  reportEntries: {
    dbKey: 'reportEntries',
    forceOwnDept: true,
    // getScope() KHÔNG dùng {all,depts} như các module khác — forceOwnDept:true khiến scopeAllows()
    // LUÔN cho qua khi dept === user.dept (không cần xét scope permission), nên 1 permission dạng
    // scope gắn ở đây sẽ vĩnh viễn "chết" (đã phát hiện + gỡ bỏ hẳn 1 quyền dạng này trước đó). Cổng
    // "ai được nộp báo cáo" giờ dùng cờ boolean THẬT — reportEntryCreate — kiểm tra ngay trong
    // extraValidate bên dưới (không đặt ở getScope vì getScope chỉ nhận (dept) làm input, không có
    // chỗ chặn "không ai được tạo cả" một cách rõ ràng).
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Race y hệt lý do vppRegistrations/meetings/trainingRegistrations/budgetEntries cần getLockKey ở
    // trên: kiểm tra "duplicate" bên dưới chỉ đọc `collection` trong bộ nhớ tại lúc validate — 2 request
    // nộp báo cáo CÙNG LÚC của CÙNG 1 người cho CÙNG 1 kỳ đều có thể đọc thấy "chưa có báo cáo nào" rồi
    // cùng tạo thành công, phá vỡ luật "1 báo cáo/kỳ/người". Khoá theo đúng cặp (kỳ, người nộp).
    getLockKey: (payload, user) => `report_entry:${payload.periodId}:${user.username}`,
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.reportEntryCreate) {
        throw new CreateError(403, 'Bạn không có quyền nộp Báo Cáo Định Kỳ');
      }
      const periodId = Number(payload.periodId);
      if (!Number.isFinite(periodId)) throw new CreateError(400, 'Thiếu kỳ báo cáo');
      const periods = appData?.reportPeriods || [];
      const period = periods.find(p => p.id === periodId);
      if (!period) throw new CreateError(404, 'Không tìm thấy kỳ báo cáo');
      const scope = period.deptScope || {};
      const deptAllowed = !!scope.all || (Array.isArray(scope.depts) && scope.depts.includes(user.dept));
      if (!deptAllowed) throw new CreateError(403, 'Phòng ban của bạn không thuộc phạm vi kỳ báo cáo này');
      const pastDeadline = !!(period.endTime && Date.now() > new Date(period.endTime).getTime());
      if (period.status !== 'OPEN' || pastDeadline) {
        throw new CreateError(409, 'Kỳ báo cáo này đã kết thúc, không thể nộp báo cáo nữa');
      }
      if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tiêu đề báo cáo');
      const duplicate = (collection || []).some(r => r.periodId === periodId && r.creator === user.username);
      if (duplicate) throw new CreateError(409, 'Bạn đã có báo cáo ở kỳ này rồi — vui lòng sửa báo cáo nháp hiện có');
      normalizeReportEntryPayload(payload);
      payload.periodName = period.name;
      payload.periodEndTime = period.endTime;
      payload.status = 'DRAFT';
      for (const k of ['submittedAt', 'returned', 'returnHistory', 'resubmittedMs']) delete payload[k];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'REPORT_ENTRY');
    }
  },
  // ===== HỖ TRỢ IT — 2 sub-module tách biệt hoàn toàn, không chung dữ liệu =====
  // 1) "Phê Duyệt Giá" (itPriceApprovals): duyệt giá bán MẶT HÀNG TẠI SIÊU THỊ — KHÔNG phải phê duyệt
  //    mua sắm/chi phí (khác hẳn Đề Xuất Văn Phòng/Hợp Đồng, không sinh đề nghị Thanh Toán). Quy trình
  //    duyệt theo phòng ban dùng lại NGUYÊN engine chung ở lib/workflowEngine.js (giống docs/carRegs/
  //    officeReqs — xem itPriceDeptWorkflows). Sau khi APPROVED, người có quyền itPriceSupport (tách
  //    riêng khỏi itManage 10/2026) tự áp giá vào hệ thống bán hàng NGOÀI app này rồi bấm xác nhận hoàn
  //    thành ngay tại đây (field applied) —
  //    KHÔNG phải 1 bước duyệt thêm, chỉ là đánh dấu đã thực hiện xong (xem applyPriceApproval() ở
  //    lib/recordActions.js).
  itPriceApprovals: {
    dbKey: 'itPriceApprovals',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      // priceType (RETAIL/WHOLESALE) — bắt buộc, client tự gắn đúng giá trị theo sub-tab "Bán Lẻ"/"Bán
      // Buôn" đang mở lúc gửi (KHÔNG có dropdown chọn tay, xem submitItPriceApproval() ở index.html),
      // không tin nguyên văn giá trị lạ nào khác client gửi kèm. Dùng để lọc đúng sub-tab hiển thị VÀ để
      // resolveWfConfig() (lib/workflowEngine.js) tra đúng nhánh approver theo cặp (dept, priceType).
      const priceType = payload.priceType === 'WHOLESALE' ? 'WHOLESALE' : (payload.priceType === 'RETAIL' ? 'RETAIL' : null);
      if (!priceType) throw new CreateError(400, 'Vui lòng chọn đúng loại giá (Bán Lẻ/Bán Buôn)');
      // Quyền đề xuất tách riêng theo priceType (itPriceProposeCreateWholesale/Retail, 10/2026) — ai chỉ
      // phụ trách 1 loại thì chỉ đề xuất được đúng loại đó.
      const canProposeThisType = priceType === 'WHOLESALE' ? user.perms?.itPriceProposeCreateWholesale : user.perms?.itPriceProposeCreateRetail;
      if (!user.perms?.admin && !canProposeThisType) {
        throw new CreateError(403, 'Bạn không có quyền đề xuất duyệt giá loại này');
      }
      payload.priceType = priceType;

      // Mọi field còn lại (mức áp dụng/vùng giá/tệp bảng giá/tài liệu bổ sung/Mẫu Giá/lý do/siêu thị-
      // ngành hàng áp dụng/ngày áp dụng-hết hiệu lực) — DÙNG CHUNG đúng 1 hàm với nhánh "sửa lại TOÀN BỘ
      // thông tin khi phản hồi Yêu Cầu Bổ Sung" (submitPriceSupplementFile() ở lib/recordActions.js,
      // 11/2026, theo yêu cầu người dùng "cho phép sửa lại tất cả thông tin... cả giá bán lẻ và bán
      // buôn") — xem validateItPriceCoreFields() ngay trên MODULE_CONFIGS để tránh lặp logic 2 nơi dễ
      // lệch nhau (đúng tinh thần CLAUDE.md "LƯU Ý BẢO TRÌ — 2 hàm phải khớp logic").
      const fields = validateItPriceCoreFields(payload, appData, priceType);
      const { file, ...restFields } = fields;
      Object.assign(payload, restFields);
      // requireFile mặc định true (nhánh TẠO MỚI) nên `file` luôn có — gắn thêm đúng 3 field metadata
      // (id/uploadedBy*) mà validateItPriceCoreFields() không tự gắn (dùng chung cho cả nhánh sửa, nơi
      // metadata khác — xem submitPriceSupplementFile()).
      payload.files = [{
        id: Date.now(), ...file,
        uploadedBy: user.username, uploadedByName: user.name,
        uploadedAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];

      // "Lịch sử Yêu Cầu Bổ Sung" — có thể đến từ người duyệt phòng ban (trong lúc PENDING, qua hành
      // động REQUEST_INFO chung của lib/workflowEngine.js) HOẶC từ đội Hỗ Trợ IT (sau khi đã APPROVED,
      // trước khi áp giá — xem requestPriceInfoFromIt() ở lib/recordActions.js). Cả 2 nguồn dùng CHUNG
      // 1 mảng này để có đúng 1 chỗ kiểm tra "còn yêu cầu bổ sung chưa xử lý" (xem blockApproveIf ở
      // lib/workflowEngine.js và applyPriceApproval()/submitPriceSupplementFile() ở lib/recordActions.js).
      payload.infoRequests = [];
      // Kết quả chống giả mạo — request tự soạn không thể tự xưng đã áp giá xong ngay lúc tạo.
      payload.applied = false;
      payload.appliedBy = null;
      payload.appliedByName = null;
      payload.appliedAt = null;
      // Khoá "Tôi đang xử lý" — người trong đội Hỗ Trợ IT nhận việc áp giá, xem claimPriceApply()/
      // applyPriceApproval() ở lib/recordActions.js.
      payload.applyClaimedBy = null;
      payload.applyClaimedByName = null;
      payload.applyClaimedAt = null;

      // status/currentStep/history PHẢI gán cứng ở server (khớp docs/carRegs/officeReqs) — đây là 3
      // field mà lib/workflowEngine.js đọc để xác định hồ sơ đang ở bước nào/ai được duyệt tiếp; thiếu
      // bước này thì applyWorkflowAction() sẽ chặn ngay ("Hồ sơ không còn ở trạng thái chờ xử lý") vì
      // item.status không phải 'PENDING'. autoApproved giữ lại = false (field cũ, chỉ còn ý nghĩa với
      // hồ sơ lịch sử tạo trước khi bỏ tính năng đối chiếu tự động — xem itPriceStatusBadge() ở index.html).
      payload.status = 'PENDING';
      payload.currentStep = 1;
      payload.autoApproved = false;
      payload.history = [];
      // Đợt 9/2026 (tách Biểu Mẫu Bán Lẻ/Bán Buôn theo phản hồi người dùng): "Trường Bổ Sung" giờ lưu
      // RIÊNG theo modKey 'IT_PRICE_RETAIL'/'IT_PRICE_WHOLESALE' (khớp đúng FORM_TABS.key mới ở core.js),
      // không còn dùng chung 'IT_PRICE' — xem renderDynamicInputsForModule()/collectDynamicFieldsData()
      // ở module-itsupport-price.js.
      validateRequiredCustomData(payload.customData, appData?.formTemplates, priceType === 'WHOLESALE' ? 'IT_PRICE_WHOLESALE' : 'IT_PRICE_RETAIL');
      // "Nhóm Phê Duyệt Cuối" (10/2026) — moduleKey khớp đúng priceType (RETAIL -> ITPRICE_RETAIL,
      // WHOLESALE -> ITPRICE_WHOLESALE, mỗi bên 1 bộ nhóm/cấp độc lập). Xem chú thích đầy đủ ở
      // docs.extraValidate() phía trên.
      const extraApprovalModuleKey = priceType === 'WHOLESALE' ? 'ITPRICE_WHOLESALE' : 'ITPRICE_RETAIL';
      const extraApproval = prepareExtraApprovalSelectionForCreate(extraApprovalModuleKey, payload, appData);
      if (extraApproval) {
        payload.extraApprovalLevel = extraApproval.extraApprovalLevel;
        payload.extraApprovalLayers = extraApproval.extraApprovalLayers;
      }
    }
  },
  // 2) "Hỗ Trợ Yêu Cầu" (itSupportTickets): ticket helpdesk IT nội bộ — MỞ CHO TOÀN BỘ NHÂN VIÊN, không
  //    cần quyền riêng để tạo (giống Góc Chia Sẻ) vì bất kỳ ai cũng có thể gặp sự cố IT cần hỗ trợ; chỉ
  //    người có itManage/admin mới nhận xử lý/cập nhật trạng thái (xem claimItTicket()/
  //    updateItTicketStatus() ở lib/recordActions.js). State machine đơn giản TODO→DOING→DONE, có thể
  //    CANCELLED bất kỳ lúc nào trước khi DONE.
  itSupportTickets: {
    dbKey: 'itSupportTickets',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, existingCollection, user, appData) => {
      if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tiêu đề yêu cầu');
      payload.title = String(payload.title).trim();
      if (!payload.description || !String(payload.description).trim()) throw new CreateError(400, 'Thiếu mô tả sự cố/yêu cầu');
      payload.description = String(payload.description).trim();
      // Danh Mục — nguồn hợp lệ giờ đọc từ appData.itTicketCategories (CORE_FIELD_MANIFEST.IT_TICKET,
      // optionsKey, admin tự thêm/bớt/đổi nhãn ở màn Biểu Mẫu), cùng khuôn postCategory/internalNewsCategories
      // ở trên — KHÔNG còn Set cố định 5 giá trị, nhưng vẫn fallback về danh sách gốc nếu appData chưa
      // có (dữ liệu cũ trước khi seed defaults.js chạy).
      const categoryList = (appData?.itTicketCategories && appData.itTicketCategories.length)
        ? appData.itTicketCategories
        : [{ key: 'HARDWARE' }, { key: 'SOFTWARE' }, { key: 'NETWORK' }, { key: 'ACCOUNT' }, { key: 'OTHER' }];
      payload.category = categoryList.some(c => c.key === payload.category) ? payload.category : 'OTHER';
      // Trạng thái/người xử lý luôn khởi tạo rỗng ở server — request tự soạn không thể tự xưng đã có
      // người nhận xử lý hay đã hoàn thành ngay lúc tạo.
      payload.status = 'TODO';
      payload.assignee = null;
      payload.assigneeName = null;
      payload.resolutionNote = '';
      payload.comments = [];
      // Leo thang phê duyệt (tuỳ chọn, IT tự kích hoạt lúc đang xử lý — xem escalateItTicket() ở
      // lib/recordActions.js): null lúc tạo, request tự soạn không thể tự xưng đã có người duyệt.
      payload.approvalStatus = null;
      payload.approvalApprover = null;
      payload.approvalApproverName = null;
      payload.approvalReason = '';
      payload.approvalComment = '';
      // Liên kết sang quy trình Nhân Sự và dấu vết xin duyệt do máy chủ ghi, không nhận từ người tạo (v33.45).
      for (const k of ['sourceType', 'sourceId', 'sourceTaskId', 'escalatedBy', 'escalatedByName', 'escalatedAt', 'approvalReminderSent']) delete payload[k];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'IT_TICKET');
    }
  },
  // ===== NHÂN SỰ ("HCRC Đồng Hành" — hỏi & đáp chế độ/quy định công ty) =====
  // hrFeedback: câu hỏi nhân viên gửi bộ phận Nhân Sự — MỞ CHO TOÀN BỘ NHÂN VIÊN, không cần quyền
  // riêng để gửi (đúng khuôn itSupportTickets ở trên: ai cũng có thể có thắc mắc về chế độ/quy định);
  // chỉ người có nhanSuManage/admin mới trả lời được (xem respondToHrFeedback() ở lib/recordActions.js).
  // Mô hình 1 hỏi – 1 đáp, kết thúc: PENDING -> ANSWERED, không trao đổi qua lại nhiều lượt.
  // KHÁC internalPosts (bảng tin CÔNG KHAI có duyệt bài/kiểm duyệt bình luận): câu hỏi ở đây RIÊNG TƯ,
  // chỉ chính người hỏi + Nhân Sự đọc được (xem canViewHrFeedback() ở lib/recordViewScope.js).
  hrFeedback: {
    dbKey: 'hrFeedback',
    forceOwnDept: true, // không có khái niệm chọn phòng ban (luôn là phòng ban của chính người hỏi)
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, existingCollection, user, appData) => {
      if (!payload.question || !String(payload.question).trim()) throw new CreateError(400, 'Vui lòng nhập nội dung câu hỏi');
      payload.question = String(payload.question).trim().slice(0, 5000);
      // Danh Mục — nguồn hợp lệ giờ đọc từ appData.hrFeedbackCategories (CORE_FIELD_MANIFEST.HR_FEEDBACK,
      // optionsKey, admin tự thêm/bớt/đổi nhãn ở màn Biểu Mẫu — đợt audit "form-fields-6" supersede quyết
      // định trước đây "gắn trực tiếp phân loại nội bộ, không phải danh sách tự do"), cùng khuôn
      // itSupportTickets.extraValidate ở trên — KHÔNG còn Set cố định 4 giá trị, nhưng vẫn fallback về
      // đúng 4 giá trị gốc nếu appData chưa có (dữ liệu cũ trước khi seed defaults.js chạy).
      const categoryList = (appData?.hrFeedbackCategories && appData.hrFeedbackCategories.length)
        ? appData.hrFeedbackCategories
        : [{ key: 'BENEFITS' }, { key: 'POLICY' }, { key: 'SALARY' }, { key: 'OTHER' }];
      payload.category = categoryList.some(c => c.key === payload.category) ? payload.category : 'OTHER';
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'HR_FEEDBACK');
      // Thời điểm gửi do SERVER gán (không tin client) — khác itSupportTickets ở trên vốn nhận
      // createdAt từ payload; đây là bản ghi 2 phía (nhân viên hỏi/Nhân Sự đáp) nên mốc thời gian
      // phải là mốc server ghi nhận thật.
      payload.createdAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      // Trạng thái/phản hồi/cờ chưa đọc LUÔN khởi tạo rỗng ở server — request tự soạn không thể tự
      // xưng đã được Nhân Sự trả lời ngay lúc tạo, cũng không thể tự bật cờ chưa đọc của chính mình.
      payload.status = 'PENDING';
      payload.response = '';
      payload.respondedBy = null;
      payload.respondedByName = null;
      payload.respondedAt = null;
      payload.employeeUnread = false;
    }
  },
  // ===== ĐÀO TẠO (module con "Truyền Thông Nội Bộ" > Đào tạo) =====
  // Đợt 3: cờ trainingManage (đổi tên từ internalTrainingCreate cũ, tự động migrate — xem
  // public/index.html migrateLegacyPerms()) gác cả 4 việc TẠO MỚI: tải tài liệu vào kho, tạo lớp học,
  // tạo bài test, tạo lộ trình thăng tiến (+ xác nhận nhân viên hoàn thành lộ trình, routes/records.js).
  // trainingInstruct (quyền MỚI, hẹp hơn) KHÔNG tạo mới được gì ở đây — chỉ quản lý roster/kết quả của
  // ĐÚNG lớp học họ được gán làm giảng viên (xem canManageTrainingClass(), lib/recordActions.js).
  trainingDocuments: {
    dbKey: 'trainingDocuments',
    forceOwnDept: true, // không có khái niệm phòng ban để chọn (kho dùng chung toàn công ty)
    getScope: () => ({}),
    creatorField: 'uploaderUsername', creatorNameField: 'uploaderName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tải lên tài liệu đào tạo');
      }
      if (!payload.category || !String(payload.category).trim()) throw new CreateError(400, 'Thiếu loại đào tạo');
      if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tên tài liệu');
      payload.category = String(payload.category).trim();
      payload.title = String(payload.title).trim();
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'TRAINING_DOC');

      // Đợt 4: Loại tài liệu — DOCUMENT (mặc định, giữ NGUYÊN hành vi cũ: bắt buộc fileUrl từ tải file
      // .pdf/.docx/.xlsx), VIDEO (MỚI — nhúng Youtube qua videoUrl thay vì tải file, kiểm tra chặt
      // scheme + tên miền qua isValidYoutubeUrl(), xem chú thích ở đầu file), IMAGE (MỚI — vẫn dùng đúng cơ chế tải file như
      // DOCUMENT, accept ảnh phía client, server không cần phân biệt thêm vì fileUrl đã là 1 file có
      // thật, chỉ khác cách hiển thị ở client — thumbnail thay vì link tải).
      const docType = (payload.docType === 'VIDEO' || payload.docType === 'IMAGE') ? payload.docType : 'DOCUMENT';
      payload.docType = docType;
      if (docType === 'VIDEO') {
        const videoUrl = String(payload.videoUrl || '').trim();
        if (!videoUrl) throw new CreateError(400, 'Vui lòng nhập link video Youtube');
        if (!isValidYoutubeUrl(videoUrl)) {
          throw new CreateError(400, 'Link video phải là link Youtube hợp lệ (bắt đầu bằng https:// và thuộc youtube.com hoặc youtu.be)');
        }
        payload.videoUrl = videoUrl;
        payload.fileUrl = null; payload.fileName = ''; payload.fileType = '';
        // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #7 cụm Truyền Thông Nội Bộ/Đào Tạo):
        // trước đây "Bắt Buộc Hoàn Thành" video hoàn toàn tin durationSeconds do NGƯỜI XEM tự khai mỗi
        // lần gửi tiến độ (POST .../track-progress) — request giả {furthestSeconds:1, durationSeconds:1}
        // hoàn tất ngay. Từ nay thời lượng THẬT phải do trainingManage/admin (người đã qua kiểm tra
        // quyền ở trên, KHÔNG phải người xem thường) nhập tay LÚC THÊM tài liệu, lưu cố định ở đây làm
        // mẫu số CHUẨN — track-progress (routes/records.js) đọc lại đúng field này từ bản ghi
        // trainingDocuments, không còn tin payload.durationSeconds của người xem nữa.
        const durationSeconds = Number(payload.durationSeconds);
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
          throw new CreateError(400, 'Vui lòng nhập thời lượng video (giây) hợp lệ');
        }
        payload.durationSeconds = Math.floor(durationSeconds);
        payload.pageCount = null;
        // Thumbnail VIDEO (10/2026) — TỰ SINH từ videoId (ảnh img.youtube.com có sẵn do Youtube cung
        // cấp cho MỌI video công khai, không cần tải lên) — không tin bất kỳ thumbnailUrl nào client gửi
        // kèm cho nhánh VIDEO, luôn ghi đè bằng giá trị tự tính ở đây.
        const videoId = extractYoutubeVideoIdForThumbnail(videoUrl);
        payload.thumbnailUrl = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : '';
        payload.thumbnailFileName = '';
      } else {
        if (!payload.fileUrl) {
          throw new CreateError(400, docType === 'IMAGE' ? 'Vui lòng chọn ảnh cần tải lên' : 'Vui lòng chọn tệp tài liệu cần tải lên');
        }
        // Cùng lỗ hổng stored-XSS scheme "javascript:" đã vá ở các module khác (fileUrl chưa từng được
        // xác minh chỉ trỏ về /uploads/... đã tải lên thật) — trainingManage tự soạn payload gọi thẳng
        // route tạo có thể gài fileUrl bất kỳ, hiển thị lại thành link/nút tải ở màn Tài Liệu đào tạo.
        assertUploadedFileUrl(payload.fileUrl, 'Tệp tài liệu đào tạo');
        payload.videoUrl = '';
        payload.durationSeconds = null;
        // pageCount THẬT (chỉ áp dụng PDF) được tính lại ở SERVER từ chính tệp vừa tải lên (đọc bằng
        // pdf-lib ngay sau validateAndPrepareCreate(), xem routes/create.js builderFn) — để null ở đây,
        // KHÔNG tin payload.pageCount client tự gửi kèm (cùng lý do durationSeconds ở nhánh VIDEO).
        payload.pageCount = null;
        // Thumbnail DOCUMENT/IMAGE (10/2026) — DOCUMENT: ảnh trang đầu PDF do client tự vẽ (PDF.js) rồi
        // tải lên như 1 ảnh thật (generateDocThumbnail(), tái dùng nguyên hàm đã có ở module-tailieu.js,
        // cùng khuôn Kho Tài Liệu chung) — optional (PDF hỏng/Word/Excel không vẽ trước được thì để
        // trống, rơi về icon loại tệp ở client, xem docThumbHTML()); PHẢI qua assertUploadedFileUrl() nếu
        // có vì đây LÀ 1 đường tải file thật, không tự tính như nhánh VIDEO ở trên. IMAGE: client dùng
        // THẲNG fileUrl gốc làm thumbnail (không tải thêm ảnh riêng) nên luôn để trống ở đây.
        if (docType === 'IMAGE') {
          payload.thumbnailUrl = ''; payload.thumbnailFileName = '';
        } else {
          payload.thumbnailUrl = payload.thumbnailUrl ? String(payload.thumbnailUrl).trim() : '';
          if (payload.thumbnailUrl) assertUploadedFileUrl(payload.thumbnailUrl, 'Ảnh minh hoạ tài liệu');
          payload.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).trim() : '';
        }
      }

      // Bắt Buộc Hoàn Thành (mandatory, Đợt 4) — CHỈ là cờ hiển thị (badge) ở phase này, KHÔNG có logic
      // chặn/theo dõi hoàn thành nào đi kèm (nằm ngoài phạm vi đợt này, xem ghi chú PR).
      payload.mandatory = payload.mandatory === true || payload.mandatory === 'true';

      // Chương Trình (courseId, Đợt 4, tuỳ chọn) — gắn tài liệu vào 1 trainingCourses có thật nếu có
      // chọn (appData.trainingCourses do CALLER đọc sẵn, xem routes/create.js); để trống vẫn hợp lệ,
      // tài liệu cũ trước tính năng này không có field này vẫn hiển thị/hoạt động bình thường.
      const courseId = (payload.courseId === '' || payload.courseId == null) ? null : Number(payload.courseId);
      if (courseId != null) {
        const courses = appData?.trainingCourses || [];
        if (!Number.isFinite(courseId) || !courses.some(c => c.id === courseId)) {
          throw new CreateError(400, 'Chương trình được chọn không hợp lệ');
        }
      }
      payload.courseId = courseId;
    }
  },
  trainingClasses: {
    dbKey: 'trainingClasses',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      // Đợt 3: TẠO lớp mới luôn cần trainingManage (kể cả giảng viên đã có trainingInstruct từ trước
      // cũng không tự tạo lớp được — họ chỉ quản lý lớp đã được gán làm giảng viên, xem baseline).
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo lớp học');
      }
      if (!payload.category || !String(payload.category).trim()) throw new CreateError(400, 'Thiếu loại đào tạo');
      if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tên lớp học');
      if (!payload.startTime) throw new CreateError(400, 'Thiếu thời gian bắt đầu lớp học');
      if (payload.endTime && payload.startTime && payload.endTime < payload.startTime) {
        throw new CreateError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
      }
      payload.category = String(payload.category).trim();
      payload.title = String(payload.title).trim();
      // Đối Tượng Tham Gia (tuỳ chọn, vd "CBNV mới") — phục vụ Báo Cáo Đào Tạo tổng hợp theo mẫu Excel,
      // KHÔNG ảnh hưởng gì tới quyền đăng ký/inviteList (đây chỉ là field mô tả, không phải điều kiện lọc).
      payload.participantGroup = payload.participantGroup ? String(payload.participantGroup).trim().slice(0, 200) : '';
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'TRAINING_CLASS');
      payload.capacity = Number(payload.capacity) > 0 ? Math.floor(Number(payload.capacity)) : 0;
      payload.documentIds = Array.isArray(payload.documentIds) ? payload.documentIds.map(Number).filter(Number.isFinite) : [];
      // Kiểu lớp: ONLINE (mặc định, theo giáo trình đọc bắt buộc) hay OFFLINE (giáo trình chỉ là tài
      // liệu tham khảo giảng viên tự mở khi lên lớp, học viên không bắt buộc phải đọc trước).
      payload.mode = payload.mode === 'OFFLINE' ? 'OFFLINE' : 'ONLINE';
      // Chương Trình (courseId, Đợt 4, tuỳ chọn) — gắn lớp vào 1 trainingCourses có thật nếu có chọn
      // (appData.trainingCourses do CALLER đọc sẵn, xem routes/create.js). Hoàn toàn KHÔNG thay thế
      // "title" (title vẫn là tên hiển thị riêng của LẦN CHẠY LỚP này, xem ghi chú đầu module) — để
      // trống vẫn hợp lệ, lớp cũ trước tính năng này không có field này vẫn hoạt động bình thường.
      const courseId = (payload.courseId === '' || payload.courseId == null) ? null : Number(payload.courseId);
      if (courseId != null) {
        const courses = appData?.trainingCourses || [];
        if (!Number.isFinite(courseId) || !courses.some(c => c.id === courseId)) {
          throw new CreateError(400, 'Chương trình được chọn không hợp lệ');
        }
      }
      payload.courseId = courseId;
      // Gán bài test (tuỳ chọn, chọn từ Ngân Hàng Câu Hỏi) — testId phải khớp 1 bài test có thật tại
      // thời điểm tạo lớp (appData.trainingTests do routes/create.js đọc kèm, xem lib/recordStore.js).
      const testId = payload.testId === '' || payload.testId == null ? null : Number(payload.testId);
      if (testId != null) {
        const tests = appData?.trainingTests || [];
        if (!Number.isFinite(testId) || !tests.some(t => t.id === testId)) {
          throw new CreateError(400, 'Bài test được chọn không hợp lệ');
        }
      }
      payload.testId = testId;
      // Điểm Đạt (%) — NGUỒN DUY NHẤT xác định ngưỡng đạt/không đạt khi chấm tự động (xem
      // gradeTrainingTestSubmission() ở lib/recordActions.js), lập ngay lúc TẠO LỚP. Ngân Hàng Câu Hỏi
      // (trainingTests) có 1 field passScore riêng nhưng CHỈ mang tính gợi ý autofill cho ô này ở client
      // (xem applyTrainingClassTestDefaultPassScore()) — không được server đọc lại lúc chấm điểm, vì 1
      // bài test có thể tái dùng cho nhiều lớp với ngưỡng đạt khác nhau. Lớp có gán bài test thì bắt buộc
      // phải có Điểm Đạt hợp lệ (1-100) ở CHÍNH lớp — không cho tạo/sửa lớp với test mà bỏ trống, tránh
      // rơi vào mặc định ngầm không ai biết.
      if (payload.testId != null) {
        const passScore = Number(payload.passScore);
        if (!Number.isFinite(passScore) || passScore <= 0 || passScore > 100) {
          throw new CreateError(400, 'Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)');
        }
        payload.passScore = passScore;
      } else {
        payload.passScore = null;
      }
      // Số giây/câu khi làm bài test — mặc định 120s/câu, người tạo lớp được đổi lúc tạo lớp (xem yêu
      // cầu nghiệp vụ: đếm ngược mỗi câu, mặc định 2 phút).
      const secPerQ = Number(payload.testSecondsPerQuestion);
      payload.testSecondsPerQuestion = Number.isFinite(secPerQ) && secPerQ >= 10 ? Math.floor(secPerQ) : 120;
      payload.status = 'OPEN';

      // Giảng viên (Đợt 3) — instructor (tên hiển thị, chỉ để tương thích ngược với dữ liệu nhập tay
      // trước đây) + instructorUsername (tài khoản hệ thống thật, dùng để so quyền trainingInstruct
      // theo TỪNG lớp — xem canManageTrainingClass() ở lib/recordActions.js). Cùng khuôn
      // carAssignedDriverUsername (lib/workflowEngine.js): server tự tra lại tên hiển thị từ
      // appData.users thay vì tin nguyên "instructor" client tự gửi kèm, tránh lệch 2 trường. Để trống
      // (không gán giảng viên) là hợp lệ — lớp đó chỉ trainingManage quản lý được.
      const instructorUser = resolveTrainingInstructorUsername(payload.instructorUsername, appData?.users);
      payload.instructorUsername = instructorUser ? instructorUser.username : null;
      payload.instructor = instructorUser ? instructorUser.name : (payload.instructor ? String(payload.instructor).trim() : '');

      // Danh Sách Được Mời (tuỳ chọn, Đợt 3) — rỗng/không set = KHÔNG giới hạn, mở tự do cho mọi người
      // tự đăng ký (mặc định giữ nguyên hành vi mọi lớp đã có từ trước tính năng này) — xem enforce ở
      // trainingRegistrations.extraValidate bên dưới. Bulk-add của HR (bulkRegisterTrainingClass()) HOÀN
      // TOÀN không bị ảnh hưởng bởi danh sách này (là 1 quyền ghi đè riêng, xem baseline).
      payload.inviteList = normalizeInviteList(payload.inviteList);

      // Vòng đời trạng thái buổi học (Đợt 3) — KHÁC hẳn "status" ở trên (status = còn mở/đóng ĐĂNG KÝ,
      // sessionState = buổi học đã bắt đầu/kết thúc chưa, 2 khái niệm trực giao, không đụng vào nhau).
      // ONLINE tính sống theo giờ hệ thống ngay lúc hiển thị (không lưu — xem
      // getTrainingClassSessionState() ở index.html, cùng tinh thần pinExpiresAt/publishAt có sẵn) nên
      // để null ở đây. OFFLINE cần chuyển tay qua nút Bắt Đầu Lớp/Kết Thúc Lớp (xem
      // startOfflineTrainingClass()/endOfflineTrainingClass() ở lib/recordActions.js) nên khởi tạo
      // SCHEDULED.
      payload.sessionState = payload.mode === 'OFFLINE' ? 'SCHEDULED' : null;
      try { payload.actualHours = isOnlineClass(payload) ? parseActualHours(payload.actualHours) : null; } catch (err) { throw new CreateError(400, err.message); }
    }
  },
  // Ngân Hàng Câu Hỏi — bài test tạo ĐỘC LẬP với lớp học (tạo trước, gán vào lớp sau qua
  // trainingClasses.testId ở trên), 1 bài test có thể dùng lại cho nhiều lớp khác nhau. Chấm điểm tự
  // động (xem gradeTrainingTestSubmission(), lib/recordActions.js) nên đáp án đúng PHẢI được chốt lại ở
  // server tại đây, không tin nguyên payload câu hỏi/đáp án đúng client tự gửi ngoài nội dung text.
  trainingTests: {
    dbKey: 'trainingTests',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo bài test');
      }
      normalizeTrainingTestFields(payload, appData);
    }
  },
  // Checklist Đánh Giá Siêu Thị (module TOP-LEVEL riêng, xem lib/checklist.js đầu file cho toàn bộ thiết
  // kế) — CHỈ dùng đường CREATE này để TẠO MỚI 1 template DRAFT (mirror khuôn trainingTests: câu hỏi +
  // lựa chọn nhúng thẳng trong bản ghi, không phải bảng quan hệ riêng). SỬA template (khi còn DRAFT)/
  // nhân bản/kích hoạt/xoá đi qua routes/checklist.js riêng (cần đọc lại bản ghi cũ để enforce trạng
  // thái vòng đời, không hợp với đường tạo-mới 1 chiều ở đây).
  checklistTemplates: {
    dbKey: 'checklistTemplates',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (re-audit lần 4, mức Trung Bình): trước đây collection này KHÔNG có getLockKey nên đi
    // qua createForCollection() thường (không khoá) — 2 request tạo template MỚI gần như đồng thời,
    // CÙNG templateCode (VD double-click, hoặc 2 admin cùng soạn 1 mã trước khi kịp thấy mã kia vừa
    // dùng) đều đọc "chưa có mã này" trước khi cái nào kịp ghi (check dupe ở extraValidate dưới đây),
    // cả 2 đều qua được rồi cùng tạo — vi phạm bất biến "1 templateCode chỉ 1 mẫu đang tồn tại" mà check
    // dupe đó định bảo vệ. Khoá theo đúng templateCode (cùng khuôn operationOrders.getLockKey ở trên) —
    // tính từ payload RAW (chưa qua extraValidate chuẩn hoá), templateCode rỗng/thiếu (sẽ bị extraValidate
    // từ chối 400 ngay sau) thì không có gì cần chống trùng, dùng khoá riêng biệt mỗi lần gọi.
    getLockKey: (payload) => {
      const templateCode = String(payload?.templateCode || '').trim();
      return templateCode
        ? `checklist_template_code:${templateCode}`
        : `checklist_template_code:none:${Date.now()}:${Math.random()}`;
    },
    extraValidate: (payload, collection, user) => {
      if (!canManageChecklistTemplates(user)) {
        throw new CreateError(403, 'Bạn không có quyền tạo Checklist Đánh Giá Siêu Thị');
      }
      const core = assertTemplateCoreFields(payload);
      // v21.0 — 2 loại mẫu, chọn NGAY LÚC TẠO (bất biến sau đó, xem core.templateKind ở
      // assertTemplateCoreFields()): QA (câu hỏi & đáp án, đang có) / DEDUCTION (trừ điểm theo hạng mục,
      // theo file VSATTP người dùng gửi) — chỉ 1 trong 2 field questions/categories được gán, field còn
      // lại để trống (JSON-blob, không cần schema chung).
      Object.assign(payload, core);
      // Chặn trùng mã cho mẫu MỚI TẠO (khác Nhân Bản — routes/checklist.js /clone CỐ TÌNH tạo dòng mới
      // cùng templateCode với dòng nguồn để giữ chung "gia đình phiên bản", KHÔNG đi qua route này nên
      // không bị chặn ở đây). UNIQUE INDEX thật (sql/schema.sql) từ v23.5 chỉ còn lọc theo Status='ACTIVE'
      // (để Nhân Bản hoạt động được) — nên khi tạo mẫu HOÀN TOÀN MỚI vẫn cần tự kiểm tra trùng mã với MỌI
      // trạng thái ở đây, nếu không 2 mẫu không liên quan có thể vô tình trùng mã ở trạng thái Nháp.
      if ((collection || []).some(t => t.templateCode === core.templateCode)) {
        throw new CreateError(409, `Mã checklist "${core.templateCode}" đã tồn tại`);
      }
      if (core.templateKind === 'DEDUCTION') {
        payload.categories = validateChecklistCategories(payload.categories);
      } else {
        payload.questions = validateChecklistQuestions(payload.questions, core.scoringMode);
      }
      payload.status = 'DRAFT';
      payload.version = 1;
      payload.clonedFromTemplateId = null;
      payload.activatedAt = null;
    }
  },
  // Mua Hàng > BAS (v23.30, xem lib/vendorRebate.js đầu file cho toàn bộ thiết kế) — vendors/rebateTerms
  // PHẲNG (không theo phòng ban, cùng khuôn checklistTemplates ở trên: forceOwnDept + getScope rỗng chỉ
  // để thoả mãn khung chung, "dept" không mang ý nghĩa phạm vi xem gì cả). Sửa/kích hoạt/nhân bản/lưu
  // trữ/đồng bộ DSmart/tính toán đều đi qua routes/purchasing.js riêng (cần đọc lại bản ghi cũ để enforce
  // vòng đời, không hợp với đường tạo-mới 1 chiều ở đây).
  vendors: {
    dbKey: 'vendors',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'createdBy',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình): route TẠO MỚI trước đây KHÔNG có
    // getLockKey nên đi qua createForCollection() thường (không khoá) — sql/schema.sql chỉ có UNIQUE
    // INDEX cho VendorCode, KHÔNG có cho TaxCode (field optional). 2 request tạo NCC MỚI khác nhau nhưng
    // trùng TaxCode gần như đồng thời đều đọc "chưa NCC nào có MST này" trước khi cái nào kịp ghi -> cả 2
    // đều tạo thành công, vi phạm bất biến "1 MST = 1 doanh nghiệp thật". Dùng ĐÚNG khoá tên
    // 'vendors_write' đã áp dụng cho route Sửa (routes/purchasing.js) — cùng 1 khoá dùng chung cho cả
    // Tạo lẫn Sửa mới thực sự chặn được race giữa 2 đường.
    getLockKey: () => 'vendors_write',
    extraValidate: (payload, collection, user) => {
      if (!canManageVendors(user)) throw new CreateError(403, 'Bạn không có quyền quản lý Nhà Cung Cấp');
      const err = validateVendorPayload(payload, collection, null);
      if (err) throw new CreateError(err.includes('đã tồn tại') ? 409 : 400, err);
      const seeded = defaultVendor(payload.vendorCode);
      Object.assign(payload, seeded, {
        vendorCode: String(payload.vendorCode).trim(),
        vendorName: String(payload.vendorName).trim(),
        taxCode: payload.taxCode ? String(payload.taxCode).trim().slice(0, 20) : '',
        contactOwnerUsername: payload.contactOwnerUsername || null,
        status: 'ACTIVE'
      });
      delete payload.id; // id thật do validateAndPrepareCreate() gán ở bước sau, tránh đè nhầm giá trị defaultVendor() tự sinh tạm
    }
  },
  rebateTerms: {
    dbKey: 'rebateTerms',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'createdBy',
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình — phát hiện #5): TRƯỚC ĐÂY KHÔNG có
    // getLockKey nên đi qua createForCollection() thường (không khoá gì) — 2 request tạo điều khoản gần
    // như đồng thời, CÙNG vendorId + CÙNG termCode, đều đọc được collection "chưa có mã nào trùng" TRƯỚC
    // khi cái nào kịp ghi, cả 2 đều qua được checkDuplicateTermCode() bên dưới rồi cùng tạo — 2 bản DRAFT
    // trùng mã cùng NCC. Khoá theo đúng cặp trường mà checkDuplicateTermCode() dùng để so khớp (cùng khuôn
    // operationOrders.getLockKey theo poNumber/labor_contract_code theo employeeCode ở trên).
    getLockKey: (payload) => `rebate_term_code:${Number(payload?.vendorId) || 0}:${String(payload?.termCode || '').trim()}`,
    extraValidate: (payload, collection, user, appData) => {
      if (!canManageTerms(user)) throw new CreateError(403, 'Bạn không có quyền tạo Điều Khoản Chiết Khấu');
      const vendorId = Number(payload.vendorId);
      if (!Number.isFinite(vendorId)) throw new CreateError(400, 'Thiếu NCC cho điều khoản này');
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình): trước đây chỉ kiểm vendorId là SỐ —
      // không hề đối chiếu NCC đó có thật/còn hoạt động không. Điều khoản trỏ tới 1 vendorId không tồn
      // tại (client cũ/stale, hoặc gọi API tay) tạo được bình thường rồi mới vỡ muộn ở
      // POST /terms/:id/calculate ("Không tìm thấy NCC của điều khoản này", 404) sau khi đã kích hoạt;
      // trỏ tới NCC đã NGỪNG HOẠT ĐỘNG (status INACTIVE, xem POST /vendors/:id/deactivate) thì vẫn
      // tính rebate bình thường cho 1 NCC đã ngừng giao dịch. appData.vendors do routes/create.js đọc
      // sẵn (vendors là dbo.Records, không nằm trong AppData mặc định — cùng khuôn budgetPeriods/
      // operationStoreOpenings ở đó).
      const vendor = (appData?.vendors || []).find(v => Number(v.id) === vendorId);
      if (!vendor) throw new CreateError(400, 'NCC của điều khoản này không tồn tại (có thể vừa bị xoá) — vui lòng chọn lại Nhà Cung Cấp');
      if (vendor.status !== 'ACTIVE') {
        throw new CreateError(400, `NCC "${vendor.vendorName || vendor.vendorCode}" đang Ngừng hoạt động — không tạo được Điều Khoản Chiết Khấu mới cho NCC này`);
      }
      const err = validateRebateTermPayload(payload);
      if (err) throw new CreateError(400, err);
      const dupErr = checkDuplicateTermCode(String(payload.termCode).trim(), vendorId, collection, null);
      if (dupErr) throw new CreateError(409, dupErr);
      const seeded = defaultRebateTerm(vendorId);
      Object.assign(payload, seeded, {
        vendorId,
        termCode: String(payload.termCode).trim(),
        termName: String(payload.termName).trim(),
        termType: payload.termType, calcBasis: payload.calcBasis, tierMode: payload.tierMode, periodType: payload.periodType,
        effectiveFrom: payload.effectiveFrom, effectiveTo: payload.effectiveTo || null,
        isRetroactive: !!payload.isRetroactive,
        tiers: payload.tiers, scopes: payload.scopes,
        // Field mở rộng 10/2026 (xem lib/vendorRebate.js) — ĐỌC từ payload gốc TRƯỚC khi bị seeded đè về
        // mặc định (seeded ở trên LUÔN mang giá trị mặc định includedInBas=true/amountMode=PERCENT_TIERED/...),
        // không override thì client KHÔNG BAO GIỜ tạo được điều khoản FIXED_LUMP_SUM ngay từ đầu.
        includedInBas: payload.includedInBas !== false,
        amountMode: payload.amountMode || 'PERCENT_TIERED',
        fixedAmount: payload.fixedAmount != null ? Number(payload.fixedAmount) : 0,
        allocationMode: payload.allocationMode || 'NONE',
        allocationEntities: Array.isArray(payload.allocationEntities) ? payload.allocationEntities : [],
        allocationTargetEntity: payload.allocationTargetEntity || null,
        status: 'DRAFT', version: 1, clonedFromTermId: null, history: []
      });
      delete payload.id;
    }
  },
  // Chương Trình (trainingCourses, Đợt 4) — catalog "Chương Trình" TÁI SỬ DỤNG được cho nhiều LỚP HỌC
  // khác nhau (trainingClasses.courseId, tuỳ chọn — xem extraValidate ở trên) và TÀI LIỆU
  // (trainingDocuments.courseId, tuỳ chọn — xem extraValidate ở trên), tách biệt với "title" của từng
  // lớp cụ thể (title vẫn là tên hiển thị riêng của LẦN CHẠY lớp đó, KHÔNG bị thay thế). Quản lý (tạo/
  // xoá) CHỈ trainingManage — đây là danh mục hệ thống dùng chung (systemwide catalog config), khác
  // trainingClasses/trainingTests (cũng trainingManage-only để TẠO nhưng trainingInstruct quản lý được
  // roster/kết quả SAU khi tạo): trainingInstruct KHÔNG có lý do quản lý catalog này, chỉ cần ĐỌC danh
  // sách khi tạo/sửa đúng lớp mình được gán (không gác gì thêm ở đây vì đọc dữ liệu qua GET /api/data
  // chung, không qua route tạo/xoá này).
  trainingCourses: {
    dbKey: 'trainingCourses',
    forceOwnDept: true, // không có khái niệm phòng ban riêng (danh mục dùng chung toàn công ty, giống trainingDocuments/trainingClasses)
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo chương trình đào tạo');
      }
      normalizeTrainingCourseFields(payload, appData);
    }
  },
  // Kế Hoạch Đào Tạo (trainingPlans, Đợt 5) — hồ sơ "Tháng X dự kiến mở bao nhiêu lớp/học viên/giờ" do
  // trainingManage lập TRƯỚC, đối chiếu với trainingClasses/trainingRegistrations THẬT phát sinh trong
  // đúng tháng đó (tính SỐNG ở client, xem index.html renderTrainingPlanDashboard() — KHÔNG lưu số thực
  // tế vào đây) để ra % hoàn thành. Đây là danh mục dùng chung toàn công ty do HR/Đào Tạo lập kế hoạch,
  // KHÔNG phải hồ sơ "thay mặt phòng ban mình tạo" — forceOwnDept:true chỉ để field "dept" (ai LẬP kế
  // hoạch) có giá trị hợp lệ theo đúng cơ chế chung (validateAndPrepareCreate() LUÔN ép dept = user.dept
  // khi forceOwnDept, xem cuối file), giống hệt trainingCourses/trainingClasses ở trên — KHÔNG liên quan
  // gì tới "targetDept" (đơn vị mà kế hoạch này NHẮM TỚI, người lập tự chọn) bên dưới. Cố tình đặt tên
  // "targetDept" thay vì tái dùng "dept" cho ý nghĩa này — dùng lại "dept" sẽ bị validateAndPrepareCreate()
  // ghi đè mất giá trị người lập chọn, ép về phòng ban CỦA NGƯỜI LẬP KẾ HOẠCH thay vì đơn vị họ chọn nhắm
  // tới (cùng cái bẫy đã gặp ở recruitmentJobs.hiringDept — xem giải thích đầy đủ ở đó).
  trainingPlans: {
    dbKey: 'trainingPlans',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (re-audit lần 4, mức Trung Bình): trước đây collection này KHÔNG có getLockKey nên đi
    // qua createForCollection() thường (không khoá) — 2 request tạo kế hoạch MỚI gần như đồng thời,
    // CÙNG Tháng+Chương Trình+Đơn Vị (đúng khoá dupKey mà extraValidate dưới đây dùng để chặn 409) đều
    // đọc "chưa có dòng nào trùng" trước khi cái nào kịp ghi, cả 2 đều qua được rồi cùng tạo — vi phạm
    // đúng bất biến "chặn HẲN trùng" mà check 409 đó định bảo vệ (khác đường Excel vốn chỉ CẢNH BÁO, có
    // thể cố ý giữ trùng). Dùng LẠI nguyên hàm trainingPlanDedupKey() đã có (không viết lại công thức) —
    // cùng khuôn operationOrders.getLockKey ở trên: không có dupKey (courseId thiếu, sẽ bị extraValidate
    // từ chối 400 nếu field này bắt buộc, hoặc hợp lệ bỏ qua dedup nếu không) thì dùng khoá riêng biệt
    // mỗi lần gọi, không tranh chấp với ai.
    getLockKey: (payload) => {
      const dupKey = trainingPlanDedupKey(payload);
      return dupKey
        ? `training_plan_dedup:${dupKey}`
        : `training_plan_dedup:none:${Date.now()}:${Math.random()}`;
    },
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền lập kế hoạch đào tạo');
      }
      normalizeTrainingPlanFields(payload, appData);
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Thấp — cụm Đào Tạo): đường NHẬP TAY trước đây hoàn
      // toàn không so trùng, trong khi đường nhập từ Excel/CSV đã cảnh báo trùng theo đúng khoá
      // Tháng+Chương Trình+Đơn Vị từ lâu (xem planItemDedupKey(), lib/trainingPlanImport.js) — 2 đường
      // vào CÙNG 1 collection lệch luật nhau, dashboard % hoàn thành đếm trùng số kế hoạch. Dùng CHUNG
      // đúng công thức khoá đó (normalizeDedupKey — cắt khoảng trắng/hạ chữ thường) nhưng so theo
      // courseId (nhập tay luôn CHỌN chương trình từ danh mục, không gõ tên tự do) và CHẶN HẲN 409 thay
      // vì chỉ cảnh báo: 1 lượt tạo tay là hành động chủ động từng dòng, không phải nhập khối hàng trăm
      // dòng cần xem trước rồi tự quyết như đường Excel.
      const dupKey = trainingPlanDedupKey(payload);
      if (dupKey && (collection || []).some(p => trainingPlanDedupKey(p) === dupKey)) {
        throw new CreateError(409, 'Đã có dòng kế hoạch đào tạo cho đúng Tháng + Chương Trình + Đơn Vị này rồi — vui lòng sửa dòng đã có thay vì tạo trùng.');
      }
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'TRAINING_PLAN');
    }
  },
  // Đào Tạo Tân Binh — "Lộ Trình" (onboardingPaths) là 1 catalog TÁI SỬ DỤNG được cho nhiều nhân viên mới
  // khác nhau (tạo 1 lần, gán lại nhiều lần qua onboardingProgress.pathId bên dưới) — KHÔNG phải hồ sơ
  // theo từng nhân viên.
  // LỖI ĐÃ VÁ (10/2026): Giai đoạn 1/2 trước đây (Đợt 8) mỗi giai đoạn chọn 1+ CHƯƠNG TRÌNH HỌC bắt buộc
  // (stage1RequiredCourseIds/stage2RequiredCourseIds — trỏ vào trainingCourses, giống hệt
  // careerPaths.stages[].requiredCourseIds) nhưng danh mục Chương Trình bị "Nhập Kế Hoạch Đào Tạo từ
  // Excel" tự đẩy thêm rất nhiều lựa chọn không liên quan (category 'Nhập từ Excel') vào ô chọn. Đã bỏ
  // hẳn tham chiếu courseId — cả Giai đoạn 1/2/3 giờ đều là NỘI DUNG NHẬP TAY (stage1Criteria/
  // stage2Criteria/stage3Criteria), Nhân Sự/quản lý trực tiếp tự theo dõi thực tế rồi xác nhận/đánh giá
  // cảm quan, không còn gắn với trainingClasses/trainingRegistrations/trainingCourses nào nữa. Quản lý
  // (tạo/sửa/xoá) CHỈ trainingManage — cùng tinh thần "danh mục dùng chung toàn công ty" như
  // trainingCourses/trainingPlans.
  onboardingPaths: {
    dbKey: 'onboardingPaths',
    forceOwnDept: true, // không có khái niệm phòng ban riêng (danh mục dùng chung toàn công ty)
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo lộ trình đào tạo tân binh');
      }
      normalizeOnboardingPathFields(payload, appData);
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'ONBOARDING_PATH');
    }
  },
  // "Phân Công" (onboardingProgress) — 1 dòng = 1 nhân viên ĐƯỢC GÁN 1 onboardingPaths cụ thể, theo dõi
  // tiến độ 3 giai đoạn. startDate CHỤP LẠI (snapshot) từ hồ sơ user NGAY LÚC PHÂN CÔNG — cố tình KHÔNG
  // đọc sống lại user.startDate mỗi lần tính hạn (khác kiểu "tính sống" của trainingPlans actual ở
  // trên): nếu admin sửa lại startDate trên hồ sơ nhân viên sau khi đã phân công (vd sửa lỗi nhập liệu
  // của người KHÁC), 1 onboardingProgress đang chạy dở không bị dịch chuyển hạn 1/2/3 theo, tránh xáo
  // trộn 1 lộ trình đang được nhân viên/quản lý theo dõi giữa chừng. Phân công (tạo dòng) CHỈ
  // trainingManage — nhân viên/quản lý Giai đoạn 3 không tự tạo được, chỉ tương tác qua các action riêng
  // (confirmOnboardingStage/evaluateOnboardingStage3/issueOnboardingCertificate, lib/recordActions.js).
  onboardingProgress: {
    dbKey: 'onboardingProgress',
    forceOwnDept: true, // không có khái niệm phòng ban riêng ở CHÍNH hồ sơ phân công này (dept của NGƯỜI PHÂN CÔNG, chỉ metadata)
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    getLockKey: (payload, user) => `onboarding_progress:${payload?.employeeUsername}:${payload?.pathId}`,
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền phân công lộ trình đào tạo tân binh');
      }
      const employeeUsername = String(payload.employeeUsername || '').trim();
      if (!employeeUsername) throw new CreateError(400, 'Thiếu nhân viên cần phân công');
      const employee = (appData?.users || []).find(u => u.username === employeeUsername);
      if (!employee) throw new CreateError(404, 'Không tìm thấy tài khoản nhân viên này');
      // Tiền đề bắt buộc — không tính được hạn Giai đoạn 1/2/3 nếu thiếu mốc ngày vào làm (xem baseline:
      // startDate không tồn tại trên hồ sơ user trước Đợt 6, thêm mới ở form Quản Lý Người Dùng).
      if (!employee.startDate) {
        throw new CreateError(400, `Nhân viên "${employee.name}" chưa có Ngày Vào Làm Việc — vui lòng cập nhật hồ sơ nhân viên này ở Quản Lý Người Dùng trước khi phân công lộ trình đào tạo tân binh`);
      }
      const pathId = Number(payload.pathId);
      const path = Number.isFinite(pathId) ? (appData?.onboardingPaths || []).find(p => p.id === pathId) : null;
      if (!path) throw new CreateError(400, 'Lộ trình đào tạo tân binh được chọn không hợp lệ');
      // 1 nhân viên chỉ được phân công 1 lần cho ĐÚNG 1 lộ trình — cho phép nhiều LỘ TRÌNH KHÁC NHAU
      // cùng lúc (không chặn), cố tình dễ dãi đúng như baseline yêu cầu ("permissive, not a hard business
      // rule to over-engineer"). Race 2 request phân công cùng cặp (employeeUsername, pathId) cùng lúc
      // được chặn thêm ở tầng CSDL bằng getLockKey ở trên.
      const dup = (collection || []).some(p => p.employeeUsername === employeeUsername && p.pathId === pathId);
      if (dup) throw new CreateError(409, `Nhân viên "${employee.name}" đã được phân công lộ trình "${path.name}" từ trước rồi`);
      payload.employeeUsername = employeeUsername;
      payload.employeeName = employee.name;
      payload.pathId = pathId;
      payload.pathName = path.name;
      payload.startDate = employee.startDate; // snapshot — xem giải thích ở comment đầu config này
      payload.stage1Result = null; payload.stage1ConfirmedBy = null; payload.stage1ConfirmedByName = null; payload.stage1ConfirmedAt = null;
      payload.stage2Result = null; payload.stage2ConfirmedBy = null; payload.stage2ConfirmedByName = null; payload.stage2ConfirmedAt = null;
      payload.stage3Evaluation = null; payload.stage3EvaluatedBy = null; payload.stage3EvaluatedByName = null; payload.stage3EvaluatedAt = null; payload.stage3Note = '';
      payload.certificateIssued = false; payload.certificateIssuedAt = null; payload.certificateIssuedBy = null;
    }
  },
  // Đăng ký lớp học — khớp đúng khuôn vppRegistrations (khoá theo cặp lớp+người để chặn race 2 request
  // đăng ký cùng lúc), chỉ khác: cho phép đăng ký lại sau khi tự HUỶ (result='CANCELLED', không phải chỉ
  // REJECTED) — huỷ ở đây do chính người đăng ký chủ động (không qua quy trình duyệt nào).
  trainingRegistrations: {
    dbKey: 'trainingRegistrations',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Khoá theo LỚP (không phải lớp+người) — tuần tự hoá TOÀN BỘ lượt đăng ký cùng 1 lớp, không chỉ
    // chặn 1 người tự gửi trùng. Trước đây khoá theo cặp lớp+người: 2 người KHÁC NHAU cùng bấm đăng ký
    // vào chỗ trống cuối cùng gần như đồng thời đều đọc activeRegs.length < capacity trước khi bên nào
    // kịp ghi, cả 2 đều tạo thành công, lớp vượt sĩ số. CÙNG namespace khoá này còn được
    // POST /trainingClasses/:id/bulk-register (routes/records.js, HR thêm học viên hàng loạt) dùng lại
    // NGUYÊN VĂN từ 9/2026 — 2 route trước đây khoá theo 2 tên khác nhau (`training_class_roster:<id>`),
    // khiến đúng race trên vẫn xảy ra được giữa "1 học viên tự đăng ký" và "HR bấm Thêm Học Viên hàng
    // loạt" chạy gần như đồng thời — đổi về dùng chung khoá này để loại trừ lẫn nhau thật sự.
    getLockKey: (payload) => `training_registration:${payload.classId}`,
    extraValidate: (payload, collection, user, appData) => {
      const classId = Number(payload.classId);
      if (!Number.isFinite(classId)) throw new CreateError(400, 'Thiếu lớp học');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #10): classId ĐÃ ép kiểu ở trên chỉ dùng
      // để TRA lớp, payload.classId gốc (có thể là chuỗi) chưa từng được gán lại — cùng khuôn
      // payload.jobId = jobId (recruitmentReferrals)/payload.pathId = pathId (onboardingProgress) đã áp
      // dụng ở các extraValidate khác.
      payload.classId = classId;
      const classes = appData?.trainingClasses || [];
      const cls = classes.find(c => c.id === classId);
      if (!cls) throw new CreateError(404, 'Không tìm thấy lớp học');
      if (cls.status !== 'OPEN') throw new CreateError(409, 'Lớp học này đã đóng đăng ký');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #2 cụm Truyền Thông Nội Bộ/Đào Tạo):
      // trước đây chỉ kiểm status OPEN + sĩ số + danh sách mời — không so với vòng đời BUỔI HỌC, nên đăng
      // ký được vào lớp ĐÃ kết thúc rồi thi ngay mà không cần dự học. Mirror ĐÚNG cách tính
      // getTrainingClassSessionState() ở module-internalcomms-daotao.js: OFFLINE đọc thẳng
      // cls.sessionState (chuyển tay qua nút Kết Thúc Lớp), ONLINE tính sống theo cls.endTime.
      const classEnded = cls.mode === 'OFFLINE'
        ? cls.sessionState === 'ENDED'
        : !!(cls.endTime && new Date() > new Date(cls.endTime));
      if (classEnded) throw new CreateError(409, 'Lớp học này đã kết thúc, không thể đăng ký');
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): `new Date().toISOString().slice(0,10)` trả về
      // NGÀY THEO GIỜ UTC — trong khung 00:00-06:59 sáng giờ VN, so sánh sai khiến vẫn đăng ký được dù đã
      // thật sự quá registerDeadline (giờ local). Mirror ĐÚNG bulkRegisterTrainingClass() (lib/recordActions.js).
      const todayStr = require('./attendance').localDateStr(new Date());
      if (cls.registerDeadline && todayStr > cls.registerDeadline) {
        throw new CreateError(409, 'Đã hết hạn đăng ký lớp học này');
      }
      const activeRegs = (collection || []).filter(r => r.classId === classId && r.result !== 'CANCELLED');
      if (cls.capacity > 0 && activeRegs.length >= cls.capacity) {
        throw new CreateError(409, 'Lớp học đã đủ số lượng đăng ký');
      }
      if (activeRegs.some(r => r.creator === user.username)) {
        throw new CreateError(409, 'Bạn đã đăng ký lớp học này rồi');
      }
      // Danh Sách Được Mời (Đợt 3) — rỗng/không set = mở cho mọi người (mặc định, giữ hành vi cũ);
      // có danh sách -> CHỈ người trong đó được tự đăng ký. KHÔNG áp dụng cho admin/trainingManage tự
      // đăng ký hộ ai (trường hợp hiếm) và hoàn toàn không đụng tới bulkRegisterTrainingClass() (nhân sự
      // luôn ghi đè trực tiếp được, xem lib/recordActions.js).
      const inviteList = Array.isArray(cls.inviteList) ? cls.inviteList : [];
      if (inviteList.length && !inviteList.includes(user.username) && !user.perms?.admin) {
        throw new CreateError(403, 'Lớp học này giới hạn theo danh sách mời — bạn không có trong danh sách');
      }
      if (require('./recordActions').isBlockedFromTrainingClass(collection, classId, user.username)) {
        throw new CreateError(403, 'Quản lý đào tạo đã đưa bạn ra khỏi lớp này. Vui lòng liên hệ bộ phận Đào tạo nếu cần học lại.');
      }
      delete payload.removed;
      const kept = require('./recordActions').keptFailedResult(collection, cls, user.username);
      // Chốt lại theo đúng dữ liệu lớp học tại thời điểm đăng ký (snapshot) — không tin tên/mã lớp
      // client tự gửi.
      payload.className = cls.title;
      payload.classCode = cls.code;
      payload.category = cls.category;
      payload.classCreator = cls.creator;
      payload.result = 'REGISTERED';
      payload.score = null;
      payload.resultNote = '';
      payload.resultBy = null;
      payload.resultByName = null;
      payload.resultAt = null;
      // Đợt 9 — yêu cầu huỷ (do chính học viên gửi) phải chờ trainingManage/admin duyệt trước khi có
      // hiệu lực (xem cancelTrainingRegistration()/approveCancelTrainingRegistration(),
      // lib/recordActions.js); tài liệu giáo trình bắt buộc (cls.documentIds, chỉ áp dụng lớp ONLINE) học
      // viên tự đánh dấu đã xem từng cái qua markTrainingDocumentViewed() — bắt buộc xem hết mới được thi.
      payload.pendingCancellation = null;
      payload.viewedDocumentIds = [];
      // LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Trung bình — cụm Đào Tạo): testStartedAt/
      // testStartedAtVN (mốc bắt đầu làm bài, xem startTrainingTestAttempt() ở lib/recordActions.js) đi
      // thẳng từ payload client vào bản ghi lúc ĐĂNG KÝ, nên chỉ cần gửi kèm 1 mốc quá khứ/tương lai là
      // vô hiệu hoá hẳn việc đối chiếu thời gian làm bài (evaluateTrainingTestTiming()): startTrainingTestAttempt()
      // CỐ Ý chỉ ghi mốc LẦN ĐẦU nên mốc giả do client tự cấy sẽ không bao giờ bị ghi đè nữa. 2 field này
      // chỉ được đặt DUY NHẤT ở server, đúng lúc học viên bấm "Bắt đầu làm bài"
      // (POST /api/records/trainingClasses/:id/start-test).
      payload.testStartedAt = null;
      payload.testStartedAtVN = null;
      Object.assign(payload, kept);
    }
  },
  // Lộ trình thăng tiến (Đợt 7) — GỒM NHIỀU CẤP BẬC TUẦN TỰ (payload.stages, thứ tự trong mảng CHÍNH LÀ
  // thứ tự cấp bậc, index 0 = cấp đầu tiên), mỗi cấp có 1 danh sách CHƯƠNG TRÌNH (trainingCourses,
  // requiredCourseIds) bắt buộc phải PASSED hết mới đủ điều kiện "Xác nhận" cấp đó (xem
  // confirmCareerPathForEmployee(), lib/recordActions.js — có thêm gác tuần tự: chỉ xác nhận được cấp N
  // khi cấp N-1 đã được xác nhận). ĐÃ ĐỔI từ requiredClassIds phẳng (trỏ thẳng vào 1 LẦN CHẠY lớp cụ
  // thể) sang requiredCourseIds theo TỪNG CẤP (trỏ vào chương trình tái sử dụng được, giống
  // trainingClasses/trainingDocuments/trainingPlans — Đạt BẤT KỲ lớp nào thuộc chương trình đó là tính,
  // xem confirmCareerPathForEmployee()) — thay đổi phá vỡ khả năng tương thích có chủ đích, KHÔNG có bản
  // ghi thật nào cần di trú (collection này chưa từng phát hành cho người dùng thật).
  careerPaths: {
    dbKey: 'careerPaths',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.trainingManage) {
        throw new CreateError(403, 'Bạn không có quyền tạo lộ trình thăng tiến');
      }
      normalizeCareerPathFields(payload, appData);
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'CAREER_PATH');
    }
  },
  // Tuyển Dụng — thay thế mục "Khen Thưởng" cũ (chỉ là 1 loại bài đăng đơn giản trong internalPosts,
  // không đủ để mô hình hoá tin tuyển dụng + hồ sơ ứng viên). Dùng cờ quyền internalRecruitmentCreate
  // (đổi tên từ internalRewardCreate cũ, tự động migrate — xem public/index.html normalizeUserPermissions)
  // riêng cho việc ĐĂNG tin — GIỚI THIỆU ứng viên (recruitmentReferrals bên dưới) thì bất kỳ ai đã đăng
  // nhập đều làm được, không cần quyền riêng, đúng tinh thần "giới thiệu nội bộ".
  recruitmentJobs: {
    dbKey: 'recruitmentJobs',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.internalRecruitmentCreate) {
        throw new CreateError(403, 'Bạn không có quyền đăng tin tuyển dụng');
      }
      normalizeRecruitmentJobFields(payload, appData);
      payload.status = 'OPEN';
      payload.filledBy = null;
      payload.filledByName = null;
      payload.filledAt = null;
      // Đẩy ưu tiên (9/2026) — CHỈ đổi qua route /pin|/unpin riêng (pinRecruitmentJob()/unpinRecruitmentJob()
      // ở lib/recordActions.js), không tin giá trị client tự gửi kèm lúc TẠO.
      payload.pinned = false;
      payload.pinnedBy = null;
      payload.pinnedAt = null;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'RECRUITMENT_JOB');
    }
  },
  // Hồ sơ giới thiệu ứng viên — snapshot jobTitle từ tin tuyển dụng tại thời điểm giới thiệu (không tin
  // client tự gửi, cùng khuôn trainingRegistrations snapshot className/classCode ở trên) — chỉ nhận giới
  // thiệu vào tin còn OPEN. Người giới thiệu (creatorField) LUÔN là chính người đang đăng nhập, không
  // cho nhập tay ai khác — khớp yêu cầu nghiệp vụ "để lại thông tin người giới thiệu" (dùng để đối chiếu
  // thưởng giới thiệu về sau nếu công ty có chính sách này), tránh mạo danh giới thiệu hộ người khác.
  recruitmentReferrals: {
    dbKey: 'recruitmentReferrals',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'referrerUsername', creatorNameField: 'referrerName',
    // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #8 cụm Truyền Thông Nội Bộ/Đào Tạo): khoá
    // theo ĐÚNG jobId (không phải theo cặp job+người, vì mỗi người khác nhau CÓ THỂ vô tình giới thiệu
    // trùng 1 ứng viên cho cùng vị trí) — chặn race 2 request giới thiệu gần như đồng thời cùng 1 ứng
    // viên cho cùng job đều đọc collection TRƯỚC khi bên nào kịp ghi, cả 2 đều lọt qua kiểm trùng bên
    // dưới. Cùng khuôn training_registration:<classId> ở trainingRegistrations phía trên.
    getLockKey: (payload) => `recruitment_referral:${payload.jobId}`,
    extraValidate: (payload, collection, user, appData) => {
      const jobId = Number(payload.jobId);
      if (!Number.isFinite(jobId)) throw new CreateError(400, 'Thiếu tin tuyển dụng');
      const jobs = appData?.recruitmentJobs || [];
      const job = jobs.find(j => j.id === jobId);
      if (!job) throw new CreateError(404, 'Không tìm thấy tin tuyển dụng');
      if (job.status !== 'OPEN') throw new CreateError(409, 'Tin tuyển dụng này đã đóng, không nhận thêm giới thiệu');
      // Tin có ghi "Hạn nộp" hiển thị cho nhân viên (public/index.html) nhưng trước đây không có gì tự
      // đóng tin theo hạn đó — quá hạn tin vẫn OPEN, giới thiệu vẫn được nhận dù hiển thị "đã hết hạn".
      // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "recruitmentReferrals deadline so sánh UTC"):
      // `new Date().toISOString().slice(0,10)` trả về NGÀY THEO GIỜ UTC — trong khung 00:00-06:59 sáng
      // giờ VN, so sánh sai khiến vẫn giới thiệu được dù đã thật sự quá deadline (giờ local). Mirror
      // ĐÚNG bulkRegisterTrainingClass()/trainingRegistrations.extraValidate ở trên.
      const todayStr = require('./attendance').localDateStr(new Date());
      if (job.deadline && todayStr > job.deadline) {
        throw new CreateError(409, 'Tin tuyển dụng này đã hết hạn giới thiệu');
      }

      const candidateName = String(payload.candidateName || '').trim();
      const candidatePhone = String(payload.candidatePhone || '').trim();
      if (!candidateName) throw new CreateError(400, 'Thiếu tên ứng viên');
      if (!candidatePhone) throw new CreateError(400, 'Thiếu số điện thoại ứng viên');
      if (candidatePhone.length > 100 || /[<>]/.test(candidatePhone)) throw new CreateError(400, 'Số điện thoại ứng viên không hợp lệ');
      if (!payload.cvFileUrl) throw new CreateError(400, 'Vui lòng tải lên CV của ứng viên');
      // CV là tệp mà bộ phận tuyển dụng BẮT BUỘC phải bấm mở để xét — cùng lỗ hổng scheme "javascript:"
      // như attachment/bannerUrl ở trên, xem assertUploadedFileUrl().
      assertUploadedFileUrl(payload.cvFileUrl, 'Tệp CV ứng viên');

      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #8): trước đây không chống trùng, không
      // trần số lượng — cùng 1 ứng viên (trùng SĐT hoặc email, chuẩn hoá trim/lowercase trước khi so, để
      // không lọt qua chỉ vì gõ khác hoa-thường/khoảng trắng) bị giới thiệu nhiều lần cho ĐÚNG 1 vị trí
      // (kể cả bởi những người giới thiệu KHÁC NHAU) làm loãng hàng chờ xét của bộ phận tuyển dụng, có
      // thể còn liên quan tới chính sách thưởng giới thiệu (ai giới thiệu trước mới tính). Chỉ so trong
      // CÙNG jobId — 1 ứng viên vẫn được giới thiệu cho NHIỀU vị trí khác nhau bình thường.
      const normalizedPhone = candidatePhone.replace(/\s+/g, '');
      const normalizedEmail = payload.candidateEmail ? String(payload.candidateEmail).trim().toLowerCase() : '';
      const dup = (collection || []).find(r => {
        if (r.jobId !== jobId) return false;
        if (normalizedPhone && String(r.candidatePhone || '').replace(/\s+/g, '') === normalizedPhone) return true;
        if (normalizedEmail && String(r.candidateEmail || '').trim().toLowerCase() === normalizedEmail) return true;
        return false;
      });
      if (dup) throw new CreateError(409, `Ứng viên "${candidateName}" đã được giới thiệu cho vị trí này rồi (trùng số điện thoại hoặc email)`);

      // Văn bản bảo vệ dữ liệu cá nhân đang áp dụng (v33.52): người giới thiệu phải đọc và đồng ý; ghi nhật ký ở routes/create.js.
      const consent = appData?.recruitConsent || payload.consent, policy = appData?.recruitPolicy; delete payload.consent; delete payload.consentCode; delete payload.referralCode;
      if (policy && consent?.agree !== true) throw new CreateError(400, 'Bạn cần đọc và đồng ý với nội dung bảo vệ dữ liệu cá nhân trước khi gửi');
      if (policy && Number(consent.policyNo) !== policy.no) throw new CreateError(409, 'Nội dung bảo vệ dữ liệu cá nhân vừa được cập nhật. Vui lòng gửi lại để đọc bản mới.');

      payload.jobId = jobId;
      payload.jobTitle = job.title;
      payload.candidateName = candidateName;
      payload.candidatePhone = candidatePhone;
      payload.candidateEmail = payload.candidateEmail ? String(payload.candidateEmail).trim() : '';
      payload.candidateNote = payload.candidateNote ? String(payload.candidateNote).trim() : '';
      payload.status = 'NEW';
      payload.statusNote = '';
      payload.statusBy = null;
      payload.statusByName = null;
      payload.statusAt = null;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'RECRUITMENT_REFERRAL');
    }
  },
  // ===== ĐỒNG PHỤC (module con của Hành Chính) =====
  // "Kỳ Cấp Phát Đồng Phục" (tab cũ, tạo kỳ thủ công + duyệt cấp kỳ + Giám Đốc Siêu Thị tự xác nhận
  // từng phần phân bổ) đã XOÁ HẲN (12/2026, theo yêu cầu người dùng) — entry CREATE_MODULE_CONFIGS
  // "uniformPeriods" không còn nữa, không ai tạo mới được kỳ kiểu này qua app. Dữ liệu uniformPeriods CŨ
  // vẫn còn nguyên trong CSDL. Quy trình "📝 Đăng Ký & Phân Bổ" ngay dưới đây đã thay thế hoàn toàn.
  // ===== ĐỒNG PHỤC — Quy Trình Đăng Ký & Phân Bổ (12/2026, lib/uniformCentralRegistration.js) =====
  // Kho trung tâm: 1 dòng nhập kho = 1 (mặt hàng, size, số lượng) — cộng dồn, KHÔNG sửa được sau khi tạo
  // (chỉ Admin xoá được, xem routes/records.js uniformStockIns/:id/delete). require TRỄ (không require ở
  // đầu file) để tránh vòng lặp require: lib/uniformCentralRegistration.js cũng require ngược lại
  // sanitizeUniformItems() ở CHÍNH file này.
  uniformStockIns: {
    dbKey: 'uniformStockIns',
    forceOwnDept: true, // dept chỉ để hiển thị "phòng ban người nhập" (Hành Chính), KHÔNG dùng để lọc/
    // scope — kho trung tâm là sổ DÙNG CHUNG toàn công ty, không thuộc riêng siêu thị/phòng ban nào
    // (mirror ĐÚNG uniformPeriods/uniformRegPeriods ở trên, cùng lý do).
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      const uniformReg = require('./uniformCentralRegistration');
      if (!uniformReg.canManageUniform(user)) throw new CreateError(403, 'Bạn không có quyền nhập kho trung tâm đồng phục');
      const name = String(payload.name || '').trim();
      const size = String(payload.size || '').trim();
      const qty = Math.floor(Number(payload.qty));
      if (!name) throw new CreateError(400, 'Thiếu tên mặt hàng');
      if (!Number.isFinite(qty) || qty <= 0) throw new CreateError(400, 'Số lượng phải lớn hơn 0');
      const catEntry = (appData?.uniformCatalog || []).find(c => c.name === name);
      if (!catEntry) throw new CreateError(400, `Mặt hàng "${name}" không có trong Danh Mục Đồng Phục`);
      if (!size || !(catEntry.sizes || []).includes(size)) throw new CreateError(400, `Size "${size || '(trống)'}" không hợp lệ cho "${name}"`);
      payload.name = name.slice(0, 200);
      payload.size = size.slice(0, 30);
      payload.qty = qty;
      payload.note = (payload.note || '').trim().slice(0, 500);
    }
  },
  // Kỳ đăng ký: Hành Chính chọn trước danh mục (mặt hàng+size, KHÔNG số lượng) từ Danh Mục Đồng Phục cho
  // phép siêu thị tự đăng ký trong thời hạn — mirror ĐÚNG mô hình vppPeriods (kỳ + hồ sơ từng đơn vị) ở
  // trên, khác VPP ở chỗ ràng buộc là TỒN KHO TRUNG TÂM chứ không phải ngân sách/người.
  uniformRegPeriods: {
    dbKey: 'uniformRegPeriods',
    forceOwnDept: true, // dept chỉ để hiển thị "phòng ban người tạo kỳ" (Hành Chính), không phải phạm vi
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      const uniformReg = require('./uniformCentralRegistration');
      if (!uniformReg.canManageUniform(user)) throw new CreateError(403, 'Bạn không có quyền tạo kỳ đăng ký đồng phục');
      if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên kỳ đăng ký');
      payload.name = String(payload.name).trim().slice(0, 200);
      payload.note = (payload.note || '').trim().slice(0, 1000);
      const catalogItems = uniformReg.sanitizeRegPeriodCatalogItems(payload.catalogItems, appData?.uniformCatalog);
      if (!catalogItems.length) throw new CreateError(400, 'Vui lòng chọn ít nhất 1 mặt hàng — size từ Danh Mục Đồng Phục cho kỳ này');
      payload.catalogItems = catalogItems;
      // regDeadline: ngày yyyy-mm-dd (so theo ngày LOCAL máy chủ, xem isUniformRegPeriodClosed()) — tuỳ
      // chọn, để trống thì chỉ đóng được bằng tay (uniformRegPeriods/:id/close).
      payload.regDeadline = payload.regDeadline ? String(payload.regDeadline).trim().slice(0, 10) : '';
      payload.regStatus = 'OPEN';
      payload.closedBy = null; payload.closedByName = null; payload.closedAt = null;
      payload.allocatedBy = null; payload.allocatedByName = null; payload.allocatedAt = null;
      delete payload.noMore; delete payload.editHistory; payload.allowExtra = payload.allowExtra === true;
    }
  },
  // Đăng ký của TỪNG siêu thị cho 1 kỳ — 1 đăng ký/siêu thị/kỳ, trừ phiếu đăng ký thêm (v33.74) (chặn trùng ở extraValidate, khoá theo
  // getLockKey để 2 request gần như đồng thời không cùng tạo trùng, mirror vppRegistrations). Sửa lại
  // (re-submit) khi còn SUBMITTED đi qua route PATCH riêng (uniformRegistrations/:id/update), KHÔNG tạo
  // bản ghi thứ 2 — xem routes/records.js.
  uniformRegistrations: {
    dbKey: 'uniformRegistrations',
    forceOwnDept: true, // dept LUÔN = siêu thị thật của người đăng ký — không cho đăng ký hộ siêu thị khác
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    getLockKey: (payload, user) => `uniform_registration:${payload.periodId}:${user.dept}`,
    extraValidate: (payload, collection, user, appData) => {
      const uniformReg = require('./uniformCentralRegistration');
      if (!uniformReg.canRegisterUniform(user)) {
        throw new CreateError(403, 'Bạn không có quyền đăng ký đồng phục — liên hệ Quản Trị Viên nếu cần cấp quyền');
      }
      const periodId = Number(payload.periodId);
      if (!Number.isFinite(periodId)) throw new CreateError(400, 'Thiếu kỳ đăng ký');
      const period = (appData?.uniformRegPeriods || []).find(p => p.id === periodId);
      if (!period) throw new CreateError(404, 'Không tìm thấy kỳ đăng ký');
      if (uniformReg.isUniformRegPeriodClosed(period)) {
        throw new CreateError(409, 'Kỳ đăng ký này đã đóng, không thể đăng ký thêm');
      }
      let extra; // đã có đăng ký thì chỉ được gửi thêm khi kỳ cho đăng ký thêm và phiếu trước đã phân bổ (v33.74)
      try { extra = uniformReg.extraRegistrationOf(period, collection, user.dept, payload.extraReason); } catch (err) { throw err.status ? new CreateError(err.status, err.message) : err; }
      const items = uniformReg.sanitizeRegistrationItems(payload.items, appData?.uniformCatalog, period);
      // Số nhận, hàng thiếu hỏng, cấp phát chỉ do máy chủ ghi ở các bước sau: gửi kèm lúc đăng ký thì bỏ.
      Object.keys(payload).filter(k => /^(received|discrepanc|allocated|supplementOf$|round$|extra)/.test(k)).forEach(k => delete payload[k]);
      if (extra) Object.assign(payload, extra);
      payload.items = items;
      payload.adjustedItems = items.map(it => ({ ...it })); // mặc định = số đăng ký gốc, Hành Chính điều chỉnh sau
      payload.periodName = period.name;
      payload.status = 'SUBMITTED';
      payload.allocatedBy = null; payload.allocatedByName = null; payload.allocatedAt = null;
      payload.receivedBy = null; payload.receivedByName = null; payload.receivedAt = null;
    }
  },
  // ===== NGÂN SÁCH (module con "Tổng Hợp") =====
  // Mỗi mẫu ngân sách là 1 danh sách CỘT ĐẦY ĐỦ, admin tự chọn/sắp xếp từ đầu — không phải kiểu "chỉ
  // thêm cột bổ sung vào cột cũ ẩn sẵn" như trước. Tên Hạng Mục/Số Tiền/Loại NS bắt buộc có mặt ở mọi
  // mẫu (đảm bảo Tổng Hợp Ngân Sách luôn cộng dồn được theo amount/budgetType dù đơn vị dùng mẫu khác
  // nhau); Mô Tả Chi Tiết tuỳ chọn; ngoài ra thêm bao nhiêu cột tuỳ biến cũng được — xem
  // sanitizeBudgetCustomFields()/BUDGET_CORE_FIELD_DEFS bên dưới.
  budgetTemplates: {
    dbKey: 'budgetTemplates',
    forceOwnDept: true, // không có khái niệm phòng ban (dùng chung toàn công ty)
    getScope: () => ({ all: true }),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.budgetManage) {
        throw new CreateError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được tạo mẫu ngân sách');
      }
      if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên mẫu ngân sách');
      payload.name = String(payload.name).trim().slice(0, 150);
      payload.fields = sanitizeBudgetCustomFields(payload.fields);
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'BUDGET_TEMPLATE');
    }
  },
  budgetPeriods: {
    dbKey: 'budgetPeriods',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.budgetManage) {
        throw new CreateError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được tạo kỳ ngân sách');
      }
      if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên kỳ ngân sách');
      payload.name = String(payload.name).trim().slice(0, 200);
      if (!payload.endTime) throw new CreateError(400, 'Thiếu hạn chót lập ngân sách');
      if (new Date(payload.endTime).getTime() <= Date.now()) {
        throw new CreateError(400, 'Hạn chót lập ngân sách phải ở trong tương lai');
      }
      const deptScope = payload.deptScope || {};
      const cleanedDepts = Array.isArray(deptScope.depts) ? deptScope.depts.filter(d => typeof d === 'string' && d.trim()) : [];
      if (!deptScope.all && !cleanedDepts.length) {
        throw new CreateError(400, 'Vui lòng chọn ít nhất 1 phòng ban áp dụng, hoặc chọn "Tất cả phòng ban"');
      }
      payload.deptScope = { all: !!deptScope.all, depts: deptScope.all ? [] : cleanedDepts };
      // Mẫu ngân sách là TUỲ CHỌN (khác reportPeriods.slideTemplateId bắt buộc) — không chọn thì mọi
      // dòng ngân sách của kỳ chỉ dùng 5 cột lõi mặc định.
      const templates = appData?.budgetTemplates || [];
      const templateId = payload.templateId ? Number(payload.templateId) : null;
      if (templateId !== null && (!Number.isFinite(templateId) || !templates.some(t => t.id === templateId))) {
        throw new CreateError(400, 'Mẫu ngân sách đã chọn không tồn tại');
      }
      payload.templateId = templateId;
      payload.status = 'OPEN';
      payload.closeHistory = [];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'BUDGET_PERIOD');
    }
  },
  budgetEntries: {
    dbKey: 'budgetEntries',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // "1 bản ngân sách/PHÒNG BAN/kỳ/LOẠI" (kiểm tra "duplicate" ở extraValidate bên dưới) là điều kiện
    // trùng lặp GIỮA NHIỀU bản ghi — không diễn đạt được bằng UNIQUE INDEX (Collection, Code) như trùng
    // mã, giống hệt lý do vppRegistrations/meetings/trainingRegistrations cần getLockKey ở trên: quét
    // trong bộ nhớ ở extraValidate KHÔNG chặn được 2 request tạo ngân sách CÙNG LÚC cho CÙNG 1 phòng ban
    // ở CÙNG 1 kỳ + CÙNG 1 loại (cả hai đọc collection lúc "chưa có bản nào" trước khi request nào kịp
    // ghi) -> 2 bản ngân sách trùng phòng/kỳ/loại, cả hai cùng đi tiếp vào quy trình duyệt. Khoá theo bộ
    // ba kỳ+phòng ban+entryKind (KHÔNG theo người tạo — nhiều người cùng phòng đều có quyền budgetCreate,
    // xem chú thích ở updateBudgetEntryDraft() trong lib/recordActions.js), khớp đúng bộ cột mà duplicate
    // check dùng — entryKind trong khoá để 1 phòng ban lập được CẢ bản "Ngân Sách Phê Duyệt" (PLAN) LẪN
    // bản "Ngân Sách Thực Hiện" (ACTUAL) trong cùng 1 kỳ mà không đụng khoá của nhau.
    getLockKey: (payload, user) => `budget_entry:${payload.entryKind === 'ACTUAL' ? 'ACTUAL' : 'PLAN'}:${payload.periodId}:${user.dept}`,
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.budgetCreate) {
        throw new CreateError(403, 'Bạn không có quyền lập ngân sách');
      }
      // entryKind phân biệt 2 luồng dữ liệu độc lập trên CÙNG 1 collection (tái dùng nguyên state machine
      // DRAFT/PENDING/APPROVED/REJECTED + workflowEngine.js duyệt theo phòng ban cho cả 2, xem
      // lib/recordActions.js/lib/workflowEngine.js) — 'PLAN' = "Ngân Sách Phê Duyệt" (đơn vị lập ngân
      // sách trình duyệt), 'ACTUAL' = "Ngân Sách Thực Hiện" (đơn vị ghi nhận chi tiêu thực tế, cũng trình
      // duyệt Trưởng phòng để đảm bảo số liệu đối chiếu ở Tổng Hợp đáng tin). Tab "Tổng Hợp" chỉ cộng dồn
      // bản APPROVED của từng loại — xem renderBudgetSummaryResult() ở public/index.html.
      const entryKind = payload.entryKind === 'ACTUAL' ? 'ACTUAL' : 'PLAN';
      payload.entryKind = entryKind;
      const periodId = Number(payload.periodId);
      if (!Number.isFinite(periodId)) throw new CreateError(400, 'Thiếu kỳ ngân sách');
      const periods = appData?.budgetPeriods || [];
      const period = periods.find(p => p.id === periodId);
      if (!period) throw new CreateError(404, 'Không tìm thấy kỳ ngân sách');
      const scope = period.deptScope || {};
      const deptAllowed = !!scope.all || (Array.isArray(scope.depts) && scope.depts.includes(user.dept));
      if (!deptAllowed) throw new CreateError(403, 'Phòng ban của bạn không thuộc phạm vi kỳ ngân sách này');
      const pastDeadline = !!(period.endTime && Date.now() > new Date(period.endTime).getTime());
      if (period.status !== 'OPEN' || pastDeadline) {
        throw new CreateError(409, 'Kỳ ngân sách này đã kết thúc, không thể lập ngân sách nữa');
      }
      // Mỗi phòng ban CHỈ 1 bản ngân sách / kỳ / loại (khoá theo PHÒNG BAN chứ không theo người tạo —
      // nhiều người cùng phòng có quyền budgetCreate cùng sửa chung 1 bản nháp của đơn vị, xem
      // updateBudgetEntryDraft() ở lib/recordActions.js).
      const duplicate = (collection || []).some(r => r.periodId === periodId && r.dept === user.dept && (r.entryKind === 'ACTUAL' ? 'ACTUAL' : 'PLAN') === entryKind);
      if (duplicate) {
        throw new CreateError(409, entryKind === 'ACTUAL'
          ? 'Phòng ban bạn đã có ngân sách thực hiện ở kỳ này rồi — vui lòng sửa bản nháp hiện có'
          : 'Phòng ban bạn đã có ngân sách phê duyệt ở kỳ này rồi — vui lòng sửa bản nháp hiện có');
      }
      const templates = appData?.budgetTemplates || [];
      const customFields = getBudgetTemplateCustomFields(period.templateId, templates);
      payload.lines = sanitizeBudgetLines(payload.lines, customFields);
      payload.periodName = period.name;
      payload.periodEndTime = period.endTime;
      // status/currentStep/history gán cứng ở server — dòng ngân sách bắt đầu ở NHÁP, người lập tự Gửi
      // (submitBudgetEntry ở lib/recordActions.js) mới chuyển PENDING để lib/workflowEngine.js xử lý
      // bước duyệt Trưởng phòng theo appData.budgetDeptWorkflows[dept] (giống itPriceApprovals) — dùng
      // CHUNG 1 cấu hình duyệt theo phòng ban cho cả 2 entryKind.
      payload.status = 'DRAFT';
      payload.currentStep = 1;
      payload.history = [];
    }
  },
  // budgetLines (v23.0, "Ngân Sách 2.0" — thay thế budgetEntries ở trên cho MỌI màn nhập liệu mới, xem
  // chú thích đầy đủ ở sql/schema.sql/lib/recordStore.js). 1 collection DUY NHẤT dùng CHUNG cho cả 2
  // giai đoạn tạo tay được (payload.stage): 'PROPOSED' (Đề Xuất, ai có budgetCreate/budgetManage/admin
  // đều tạo được) và 'APPROVED' (Phê Duyệt nhập trực tiếp, CHỈ budgetManage/admin) — giai đoạn 'USED'
  // KHÔNG tạo qua đây (chỉ tự sinh khi duyệt 1 dòng Phê Duyệt, xem approveBudgetLine() ở lib/recordActions.js).
  // forceOwnDept: false + getScope trả {all:true} — "Khối Phòng Ban" (Dept) là 1 LỰA CHỌN nghiệp vụ tự
  // do (đúng tinh thần tài liệu gốc: company/org_unit là field THAM CHIẾU, không phải điều kiện phân
  // quyền) chứ không phải "chỉ tạo được cho phòng ban của chính mình" như budgetEntries — quyền TẠO được
  // gác hoàn toàn bằng permission check trong extraValidate bên dưới, không qua scopeAllows().
  budgetLines: {
    dbKey: 'budgetLines',
    forceOwnDept: false,
    getScope: () => ({ all: true }),
    creatorField: 'createdBy', creatorNameField: 'createdByName',
    extraValidate: (payload, collection, user, appData) => {
      const canManage = !!(user.perms?.admin || user.perms?.budgetManage);
      if (!canManage && !user.perms?.budgetCreate) throw new CreateError(403, 'Bạn không có quyền lập ngân sách');

      const stage = payload.stage === 'APPROVED' ? 'APPROVED' : 'PROPOSED';
      if (stage === 'APPROVED' && !canManage) {
        throw new CreateError(403, 'Chỉ người có quyền quản lý Ngân Sách mới được nhập trực tiếp dòng Phê Duyệt');
      }
      payload.stage = stage;

      // "Vị trí" — sentinel cố định 'HO' (Trụ sở chính) hoặc đúng 1 tên trong Danh Mục Siêu Thị
      // (appData.stores). "Khối Phòng Ban" (dept) PHỤ THUỘC Vị trí — cùng cơ chế uPosType/uDept/uStore đã
      // dùng ở màn Người Dùng (xem onUserPosTypeChange(), module-admin-submissiongroups.js): Vị trí=HO thì
      // dept = 1 tên trong Danh Mục Phòng do người dùng chọn; Vị trí=Siêu Thị thì dept TỰ ĐỘNG = đúng tên
      // Siêu Thị đó (server tự gán, KHÔNG tin giá trị client gửi — Zero-Trust, khớp tinh thần khoá field
      // khi kế thừa dữ liệu đã áp dụng cho cả module) — vừa khớp UI đã ẩn ô Khối Phòng Ban khi chọn Siêu
      // Thị, vừa giữ nguyên cơ chế phân quyền addBudgetLineChild() (lib/recordActions.js) vốn so sánh
      // parent.dept === user.dept, mà user.dept của nhân viên siêu thị vốn đã lưu = tên siêu thị (đúng
      // khuôn readUserFormState() ở module-admin-submissiongroups.js).
      const location = String(payload.location || '').trim();
      if (location !== 'HO' && !(appData?.stores || []).includes(location)) {
        throw new CreateError(400, 'Vị trí không hợp lệ');
      }
      payload.location = location;

      let dept;
      if (location === 'HO') {
        dept = String(payload.dept || '').trim();
        if (!dept || !(appData?.depts || []).includes(dept)) throw new CreateError(400, 'Khối Phòng Ban không hợp lệ');
      } else {
        dept = location;
      }
      payload.dept = dept;

      normalizeBudgetLineCoreFields(payload);

      payload.status = 'SUBMITTED';
      payload.parentId = null;
      payload.sourceLineId = null;
      payload.usageStatus = null;
      payload.reallocationReason = '';
      payload.purchaseMonth = null;
      payload.decidedBy = null;
      payload.decidedByName = null;
      payload.decidedAt = null;
      payload.createdAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    }
  },
  // "Giấy Phép" (Hành Chính) — quản lý giấy phép kinh doanh/con của công ty theo địa điểm, có versioning
  // giống hệt "Tài Liệu" (docs) NHƯNG duyệt bằng 2 quyền PHẲNG (licenseCreate/licenseApprove), KHÔNG đi
  // qua engine duyệt theo phòng ban (lib/workflowEngine.js) — đúng yêu cầu nghiệp vụ "phân quyền ngay
  // trong module, không dùng quy trình phòng ban, phòng ban khác không truy cập được". forceOwnDept +
  // getScope rỗng (cùng khuôn internalPosts/itPriceApprovals ở trên) để field "dept" chỉ mang tính
  // hiển thị (phòng ban của người tạo), quyền thật nằm ở extraValidate.
  licenses: {
    dbKey: 'licenses',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // Mã giấy phép GỐC = HCRC-<mã phòng người tạo>-GP-<số 3 chữ số>, SINH LẠI Ở SERVER (forceOwnDept ->
    // luôn theo user.dept, khớp generateHcrcCode(DB.licenses, getDeptAbbr(currentUser.dept), 'GP') ở
    // module-tailieu.js). PHIÊN BẢN mới (rootLicenseId != null) trả null — mã suy từ bản gốc, xem
    // extraValidate bên dưới.
    generateCode: (payload, collection, user, appData) =>
      payload.rootLicenseId != null ? null : recordCodeGen.generateHcrcCode(collection, appData, user.dept, 'GP'),
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.licenseCreate) {
        throw new CreateError(403, 'Bạn không có quyền tạo/tải lên giấy phép');
      }
      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng, rà soát "quy trình phê duyệt thiếu/khoá người
      // duyệt"): licenses duyệt bằng quyền PHẲNG licenseApprove, KHÔNG đi qua findMissingApproverStep()
      // (xem canApproveLicense() ở lib/recordActions.js) — trước đây KHÔNG có lớp chặn nào, nếu chưa
      // từng có ai được cấp licenseApprove, giấy phép vẫn tải lên "thành công" rồi treo PENDING vĩnh
      // viễn, không ai duyệt được. Áp dụng cho CẢ bản gốc lẫn phiên bản mới (rootLicenseId != null).
      const { hasAnyValidLicenseApprover, notifyAdminsNoApprover } = require('./recordActions'); // require trễ — tránh vòng lặp
      if (!hasAnyValidLicenseApprover(appData)) {
        const message = 'Chưa có ai được cấp quyền duyệt giấy phép (licenseApprove) — không thể tải lên. Vui lòng liên hệ Quản Trị Viên cấu hình trước khi tải lên.';
        notifyAdminsNoApprover(appData, 'Giấy Phép', user, message);
        throw new CreateError(409, message);
      }
      const requiredStringFields = [
        ['companyName', 'Tên công ty chủ quản'], ['locationName', 'Tên địa điểm'],
        ['licenseType', 'Loại giấy phép'], ['licenseNumber', 'Số giấy phép'],
        ['issuingAuthority', 'Cơ quan cấp phép']
      ];
      for (const [field, label] of requiredStringFields) {
        if (!payload[field] || !String(payload[field]).trim()) throw new CreateError(400, `Vui lòng nhập ${label}`);
        payload[field] = String(payload[field]).trim().slice(0, 300);
      }
      if (!['ACTIVE', 'CLOSED'].includes(payload.operatingStatus)) {
        throw new CreateError(400, 'Tình trạng hoạt động không hợp lệ');
      }
      if (!payload.issueDate) throw new CreateError(400, 'Vui lòng nhập Ngày cấp');
      if (!payload.expiryDate) throw new CreateError(400, 'Vui lòng nhập Ngày hết hạn');
      if (new Date(payload.expiryDate).getTime() < new Date(payload.issueDate).getTime()) {
        throw new CreateError(400, 'Ngày hết hạn phải sau Ngày cấp');
      }
      if (!payload.fileUrl) throw new CreateError(400, 'Vui lòng tải lên tệp giấy phép');
      // Cùng lỗ hổng stored-XSS scheme "javascript:" đã vá ở các module khác — fileUrl chưa từng được
      // xác minh chỉ trỏ về /uploads/... đã tải lên thật.
      assertUploadedFileUrl(payload.fileUrl, 'Tệp giấy phép');

      // Version — nhân bản đúng cơ chế docs.extraValidate ở trên: rootLicenseId null = bản gốc, khác
      // null = version mới cộng thêm vào 1 giấy phép đã có, chặn khi bản mới nhất còn PENDING (chờ
      // duyệt) — REJECTED không chặn (là kết quả cuối, không phải đang xử lý dở).
      if (payload.rootLicenseId != null) {
        const rootId = Number(payload.rootLicenseId);
        const root = (collection || []).find(l => l.id === rootId && l.rootLicenseId == null);
        if (!root) throw new CreateError(400, 'Giấy phép gốc không tồn tại');
        // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Cao — "ai có licenseCreate cũng tạo được phiên
        // bản mới cho giấy phép của NGƯỜI KHÁC"): trước đây nhánh này chỉ kiểm "bản gốc tồn tại" + "bản
        // mới nhất không PENDING", KHÔNG kiểm creator/quyền — client (populateLicenseUpdateTargets() ở
        // public/js/module-tailieu.js) chặn đúng bằng root.creator === currentUser.username, nhưng server
        // (forceOwnDept + getScope rỗng khiến scopeAllows() luôn qua) lại không hề kiểm lại. Hậu quả:
        // phiên bản giả trở thành "bản mới nhất" của family, chi phối badge hiệu lực + tắt hẳn email
        // nhắc hết hạn của cả family + chủ sở hữu thật không cập nhật được giấy phép của mình. Khớp
        // ĐÚNG luật client đã có: chỉ root.creator hoặc admin mới được tạo phiên bản mới.
        if (!user.perms?.admin && root.creator !== user.username) {
          throw new CreateError(403, 'Chỉ người tạo giấy phép gốc (hoặc admin) mới được cập nhật phiên bản mới');
        }
        const family = (collection || []).filter(l => l.id === rootId || l.rootLicenseId === rootId)
          .sort((a, b) => (a.versionNumber || 1) - (b.versionNumber || 1));
        const latest = family[family.length - 1];
        if (!latest || latest.status === 'PENDING') {
          throw new CreateError(409, 'Không thể cập nhật khi phiên bản mới nhất của giấy phép này đang chờ duyệt');
        }
        payload.rootLicenseId = rootId;
        payload.displayCode = root.displayCode || root.code;
        payload.versionNumber = (latest.versionNumber || family.length) + 1;
        payload.code = `${payload.displayCode}-V${payload.versionNumber}`;
        if ((collection || []).some(l => l.code === payload.code)) {
          throw new CreateError(409, `Mã "${payload.code}" đã tồn tại`);
        }
      } else {
        payload.versionNumber = 1;
        payload.rootLicenseId = null;
        payload.displayCode = payload.code;
      }

      // status/lifecycleStatus/history/notifiedThresholds PHẢI gán cứng ở server, không tin client.
      payload.status = 'PENDING';
      payload.lifecycleStatus = null;
      payload.notifiedThresholds = [];
      payload.history = [{
        action: 'UPLOADED', by: user.username, byName: user.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'LICENSE');
    }
  },
  // "Gia Hạn Dịch Vụ CNTT" (module con của Hỗ Trợ IT, itServiceRenewalManage — 10/2026 tách khỏi itManage
  // thành quyền riêng) — danh mục dịch vụ/hợp đồng CNTT cần theo dõi ngày hết hạn để gia hạn (phần mềm/
  // bản quyền, đường truyền Internet, tên miền, chứng chỉ SSL...) — công cụ NỘI BỘ đội IT tự quản lý cho
  // chính mình, KHÔNG qua bước duyệt nào (khác Giấy Phép ở trên vốn là hồ sơ pháp lý cần người khác
  // duyệt) — tạo xong hiệu lực ngay, sửa/gia hạn/xoá qua route riêng (xem lib/recordActions.js +
  // routes/records.js). forceOwnDept + getScope rỗng (cùng khuôn licenses/internalPosts ở trên) vì field
  // "dept" chỉ mang tính hiển thị, quyền thật là itServiceRenewalManage phẳng, không theo phòng ban.
  // KHÔNG bắt buộc "code" (khác mọi module khác) — đây là danh mục nội bộ nhỏ, không cần mã tra cứu
  // chính thức, chỉ cần tên dịch vụ là đủ nhận diện.
  itServiceRenewals: {
    dbKey: 'itServiceRenewals',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.itServiceRenewalManage) {
        throw new CreateError(403, 'Bạn không có quyền quản lý danh mục gia hạn dịch vụ CNTT');
      }
      const requiredStringFields = [['name', 'Tên dịch vụ'], ['category', 'Loại dịch vụ']];
      for (const [field, label] of requiredStringFields) {
        if (!payload[field] || !String(payload[field]).trim()) throw new CreateError(400, `Vui lòng nhập ${label}`);
        payload[field] = String(payload[field]).trim().slice(0, 200);
      }
      payload.vendor = String(payload.vendor || '').trim().slice(0, 200);
      payload.responsible = String(payload.responsible || '').trim().slice(0, 200);
      payload.note = String(payload.note || '').trim().slice(0, 1000);
      payload.fileUrl = payload.fileUrl ? String(payload.fileUrl).trim().slice(0, 300) : null;
      // Cùng lỗ hổng stored-XSS scheme "javascript:" đã vá ở trainingDocuments/licenses — chỉ cắt độ
      // dài (slice) chưa từng xác minh fileUrl chỉ trỏ về /uploads/... đã tải lên thật.
      assertUploadedFileUrl(payload.fileUrl, 'Tệp đính kèm gia hạn dịch vụ');
      payload.fileName = payload.fileUrl ? String(payload.fileName || '').trim().slice(0, 200) : null;

      const cost = (payload.cost === '' || payload.cost === null || payload.cost === undefined) ? null : Number(payload.cost);
      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) throw new CreateError(400, 'Chi phí gia hạn không hợp lệ');
      payload.cost = cost;

      if (!payload.expiryDate) throw new CreateError(400, 'Vui lòng nhập Ngày hết hạn');
      payload.startDate = payload.startDate || null;
      if (payload.startDate && new Date(payload.expiryDate).getTime() < new Date(payload.startDate).getTime()) {
        throw new CreateError(400, 'Ngày hết hạn phải sau Ngày bắt đầu');
      }

      // notifiedThresholds/history PHẢI gán cứng ở server — jobs/itServiceRenewalReminder.js đọc
      // notifiedThresholds để không gửi email nhắc trùng lặp cho cùng 1 mốc ngày (khớp đúng khuôn
      // licenses/contracts ở trên).
      payload.notifiedThresholds = [];
      payload.history = [{
        action: 'CREATED', by: user.username, byName: user.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'IT_RENEWAL');
    }
  },
  // ===== NHÂN SỰ > Onboarding / Offboarding (v2 — checklist theo giai đoạn, thay hẳn cho mô hình "1
  // yêu cầu = 1 ticket IT" cũ ở trên) =====
  // Thiết kế theo tài liệu "Module Nhân Sự: Onboarding & Offboarding" người dùng cung cấp, chuyển từ mô
  // hình bảng SQL riêng (HR_Process/HR_TaskTemplate/HR_ProcessTask/HR_ProcessAttachment/HR_ProcessLog)
  // sang ĐÚNG khuôn JSON-blob hiện có của hệ thống (1 collection `hrProcesses`, mỗi bản ghi TỰ CHỨA
  // mảng tasks[]/attachments[]/history[] thay vì 4 bảng riêng nối bằng khoá ngoại — không cần
  // sql/schema.sql mới). Mô hình Position/PositionAssignment "seat-based" trong tài liệu gốc thuộc 1 hệ
  // thống KPI/DWH-BRGMART KHÁC, không tồn tại ở đây — "vị trí" ở hệ thống này tái dùng ĐÚNG bộ 3 trường
  // cascading HO/STORE (posType/dept-hoặc-store/jobTitle) đã dùng cho form Người Dùng.
  //
  // 1 quy trình (ONBOARDING/OFFBOARDING) khi TẠO sẽ tự sinh sẵn tasks[] từ danh mục checklist chuẩn
  // DB.hrTaskTemplates (đang IsActive, đúng processType, xem tính DueDate ở dưới) — ĐÚNG tinh thần mục
  // 4.1 tài liệu gốc, chỉ khác là snapshot NGAY VÀO record thay vì bảng con riêng. Tiến độ/giai đoạn
  // hiện tại được TÍNH LẠI tự động sau mỗi lần task đổi trạng thái (xem computeHrProcessProgress() ở
  // lib/recordActions.js) — KHÔNG có action "chuyển giai đoạn" thủ công riêng như mục 4 tài liệu gốc,
  // giảm 1 nguồn lỗi (giai đoạn luôn phản ánh đúng tiến độ task thật, không thể lệch tay).
  //
  // "Department" của từng task (HR/IT/ADMIN/FINANCE/MANAGER) là NHÃN TRÁCH NHIỆM cố định theo tài liệu
  // gốc — KHÔNG phải phòng ban thật trong DB.depts — ai được thao tác task theo từng nhãn xem
  // canActOnHrTask() (lib/recordActions.js): HR/ADMIN -> hrOnboardingManage|hrOffboardingManage (theo
  // đúng processType), IT -> itManage, FINANCE -> paymentManage, MANAGER -> đúng người được chọn làm
  // "Quản lý trực tiếp" (directManagerUsername) lúc tạo quy trình — hoặc bất kỳ ai được GIAO RIÊNG qua
  // assignedToUsername (ưu tiên cao nhất, ghi đè nhãn phòng ban).
  //
  // Tích hợp Hỗ Trợ IT (giữ lại tinh thần "cầu nối THUẦN TUÝ" của bản v1 ở trên — KHÔNG bao giờ tự động
  // tạo/khoá DB.users) chuyển từ "1 yêu cầu = 1 ticket" sang "1 task IT = 1 ticket tuỳ chọn": xem
  // createItTicketForHrTask()/applyItTicketCompletionToHrProcessTask() ở lib/recordActions.js.
  hrProcesses: {
    dbKey: 'hrProcesses',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // PHÁT HIỆN mức Thấp (re-audit lần 5, #143): CHỈ OFFBOARDING đi qua đường chung này (ONBOARDING tách
    // riêng sang createOnboardingProcessRecord() — đã tự khoá riêng, xem routes/create.js), nên khoá
    // theo employeeUsername là ĐỦ ở đây — createForCollectionSerialized() (lib/recordStore.js) giữ khoá
    // NÀY xong mới đọc existingCollection (tham số `collection` ở extraValidate ngay dưới) nên check
    // trùng quy trình IN_PROGRESS ở đó luôn thấy đúng dữ liệu mới nhất, chặn được cả race thật (2 request
    // OFFBOARDING gần như đồng thời cho CÙNG 1 nhân viên).
    getLockKey: (payload) => `hr_process_offboarding:${String(payload?.employeeUsername || '').trim()}`,
    extraValidate: (payload, collection, user, appData) => {
      const processType = String(payload.processType || '').trim();
      if (!['ONBOARDING', 'OFFBOARDING'].includes(processType)) throw new CreateError(400, 'Loại quy trình không hợp lệ');
      payload.processType = processType;
      delete payload.rehire; delete payload.candidate; delete payload.candidateRef; // liên kết ứng viên chỉ do máy chủ ghi (v33.75)
      // LỖI ĐÃ VÁ (11/2026, rà soát bảo mật chuyên sâu): nhánh `!user.perms?.admin &&` ở đây còn SÓT lại
      // từ đợt bỏ admin bypass nhóm Nhân Sự — canCreateHrProcess() (lib/recordActions.js) đã được vá
      // đúng (không còn admin bypass) và dùng ở luồng Nhập Excel hàng loạt (routes/hrProcessImport.js,
      // routes/records.js), nhưng luồng tạo tay đơn lẻ POST /api/create/hrProcesses đi qua extraValidate
      // này lại tự kiểm tra riêng, không gọi canCreateHrProcess() nên bị bỏ sót. Gọi lại ĐÚNG 1 hàm dùng
      // chung (require trễ — tránh vòng lặp, recordActions.js require createValidation.js ở đầu file).
      const { canCreateHrProcess } = require('./recordActions');
      if (!canCreateHrProcess(user, processType)) {
        throw new CreateError(403, `Bạn không có quyền tạo quy trình ${processType === 'ONBOARDING' ? 'Onboarding' : 'Offboarding'}`);
      }

      let anchorDate;
      if (processType === 'ONBOARDING') {
        if (!payload.employeeCode || !String(payload.employeeCode).trim()) throw new CreateError(400, 'Vui lòng nhập Mã Nhân Viên');
        payload.employeeCode = String(payload.employeeCode).trim().slice(0, 50);
        if (!payload.fullName || !String(payload.fullName).trim()) throw new CreateError(400, 'Vui lòng nhập Họ và Tên');
        payload.fullName = String(payload.fullName).trim().slice(0, 200);

        // posType/dept/jobTitle của NHÂN VIÊN MỚI — posType (HO/Siêu Thị) chỉ còn là gợi ý hiển thị phía
        // client (dropdown nào nên hiện trước), KHÔNG còn quyết định tra theo danh mục nào nữa. TỪ
        // 11/2026 (theo yêu cầu người dùng "Phòng Ban/Chức Danh phải lấy từ Cơ Cấu Tổ Chức, không lấy từ
        // danh mục Phân Quyền"): THAY catalog-only check (DB.depts/DB.stores/DB.jobTitles/
        // DB.storeJobTitles — chỉ xác nhận TÊN có trong danh mục, KHÔNG xác nhận có Vị Trí THẬT nào khớp)
        // bằng xác nhận khớp ĐÚNG 1 node POSITION có thật trong Cơ Cấu Tổ Chức bản APPLIED — tái dùng
        // NGUYÊN orgChart.findPositionNodeForUser() (đã dùng cho "Gán Chức Vụ hàng loạt",
        // lib/hrProfilePositionAssignImport.js — không viết lại logic khớp mới).
        if (!['HO', 'STORE'].includes(payload.employeePosType)) throw new CreateError(400, 'Vui lòng chọn Vị Trí (HO/Siêu Thị) hợp lệ');
        const employeeDept = String(payload.employeeDept || '').trim();
        if (!employeeDept) throw new CreateError(400, payload.employeePosType === 'STORE' ? 'Vui lòng chọn Siêu Thị' : 'Vui lòng chọn Phòng Ban');
        payload.employeeDept = employeeDept;

        const employeeJobTitle = String(payload.employeeJobTitle || '').trim();
        if (!employeeJobTitle) throw new CreateError(400, 'Vui lòng chọn Chức Danh');
        payload.employeeJobTitle = employeeJobTitle;

        // require trễ (không để ở đầu file) — orgChart.js require ngược lib/recordViewScope.js, mà
        // recordViewScope.js lại require thẳng lib/recordActions.js, mà recordActions.js lại require
        // thẳng CHÍNH FILE NÀY (createValidation.js) ở đầu file nó: để orgChart ở đầu file NÀY tạo
        // vòng lặp 3 tầng khiến HR_ONBOARDING_STAGES/HR_OFFBOARDING_STAGES (và nhiều export khác định
        // nghĩa SAU dòng require đó) đều thành undefined bên lib/recordActions.js (phát hiện thật khi
        // chạy test, xem lỗi "Cannot read properties of undefined (reading 'length')" ở
        // computeHrProcessProgress()).
        const orgChart = require('./orgChart');
        const appliedOrgChartVersion = orgChart.getAppliedVersion(appData?.orgChartVersions || []);
        const matchedPositionNode = appliedOrgChartVersion
          ? orgChart.findPositionNodeForUser(appliedOrgChartVersion, { dept: employeeDept, jobTitle: employeeJobTitle })
          : null;
        if (!matchedPositionNode) {
          const hint = appliedOrgChartVersion ? orgChart.diagnosePositionMismatch(appliedOrgChartVersion, { dept: employeeDept, jobTitle: employeeJobTitle }) : null;
          throw new CreateError(400, hint ? hint.message : `Không tìm thấy Vị Trí "${employeeJobTitle}" tại "${employeeDept}" trong Cơ Cấu Tổ Chức — vui lòng liên hệ bộ phận C&B (Nhân Sự) để bổ sung vị trí này trước khi tạo hồ sơ.`);
        }

        Object.assign(payload, orgChart.spellAsNode(appliedOrgChartVersion, matchedPositionNode, { employeeDept, employeeJobTitle })); // viết đúng chữ như ở Cơ Cấu Tổ Chức

        // Email — để trống hợp lệ NẾU đợi IT cấp mới (mặc định), NHƯNG bắt buộc với nhân viên Siêu Thị
        // (đúng yêu cầu nghiệp vụ đã xác nhận trước đây: "đối với nhân viên siêu thị thì phải nhập email").
        const email = String(payload.email || '').trim();
        if (!email && payload.employeePosType === 'STORE') {
          throw new CreateError(400, 'Nhân viên Siêu Thị bắt buộc phải nhập Email (không được để IT tự cấp)');
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CreateError(400, 'Email không đúng định dạng');
        payload.email = email.slice(0, 200);

        if (!payload.phone || !String(payload.phone).trim()) throw new CreateError(400, 'Vui lòng nhập Số Điện Thoại');
        payload.phone = String(payload.phone).trim().slice(0, 30);
        if (!require('./hrProcessDates').isDay(payload.startDate)) throw new CreateError(400, 'Vui lòng nhập Ngày Vào Làm Việc hợp lệ');
        payload.startDate = String(payload.startDate).trim();
        anchorDate = payload.startDate;
        // Ước tính ngày kết thúc thử việc mặc định (tối đa 60 ngày theo Bộ luật Lao động cho vị trí
        // chuyên môn — xem mục 10 tài liệu gốc: CẦN HR/pháp chế rà soát lại theo từng loại vị trí, đây
        // chỉ là mốc HIỂN THỊ tham khảo, không phải ràng buộc cứng).
        payload.targetEndDate = new Date(new Date(anchorDate).getTime() + require('./hrProcessDates').PROBATION_DAYS * 86400000).toISOString().slice(0, 10);
        payload.lastWorkingDate = null;
        payload.employeeUsername = null;
        payload.isManagerialPosition = false;
        payload.successorUsername = null; payload.successorName = null;

        // currentAddress/nationalId (10/2026, theo yêu cầu người dùng — form Onboarding trước đây KHÔNG
        // thu thập được 2 field này, chỉ điền được SAU KHI hồ sơ tạo xong ở Hồ Sơ Nhân Sự). Cả 2 field
        // KHÔNG bắt buộc (có thể bổ sung sau) — chỉ trim/giới hạn độ dài (cùng khuôn field chung mặc định
        // của applyProfileEdit(), lib/employeeProfile.js — slice 300 ký tự), rồi ghi thẳng vào hồ sơ nháp
        // employeeProfiles ngay sau khi hrProcesses tạo xong (xem hook "moduleKey === 'hrProcesses' &&
        // record.processType === 'ONBOARDING'" ở routes/create.js). Chặn trùng CCCD/CMND với hồ sơ KHÁC
        // (assertNationalIdNotDuplicated(), cùng luật đã áp cho mọi đường ghi CCCD khác — tạo tay/import
        // Excel/sửa hồ sơ) NGAY TẠI ĐÂY, TRƯỚC KHI hrProcesses được tạo, để tránh trạng thái nửa vời (quy
        // trình đã tạo xong nhưng field không ghi được vào hồ sơ do trùng CCCD).
        payload.currentAddress = payload.currentAddress ? String(payload.currentAddress).trim().slice(0, 300) : '';
        payload.nationalId = payload.nationalId ? String(payload.nationalId).trim().slice(0, 300) : '';
        if (payload.nationalId) {
          // PHÁT HIỆN mức Thấp (re-audit lần 5, #145 "Tạo Onboarding lộ mã NV đã nghỉ việc qua CCCD"):
          // assertNationalIdNotDuplicated() gọi KHÔNG truyền canViewFull (mặc định falsy) — nhưng hàm đó
          // CHỦ Ý luôn lộ employeeCode + "ĐÃ NGHỈ VIỆC" cho hồ sơ INACTIVE trùng CCCD BẤT KỂ canViewFull
          // (xem chú thích tại hàm đó, lib/employeeProfile.js), vì 2 nơi gọi GỐC (createManualProfile()/
          // applyProfileEdit()) đều đã được ROUTE gác đúng tier hrProfileCreate/hrProfileEdit/
          // hrProfileManage — tier NÀY cũng đủ quyền tra "Kiểm Tra Nhân Sự Cũ" (GET /api/hr-profile/
          // search-inactive, requireProfileCreateOrEdit), nên lộ thêm employeeCode qua lỗi 409 ở đó
          // không phải lỗ hổng mới. Lối tạo Onboarding này lại gác bằng 1 tier HOÀN TOÀN KHÁC
          // (canCreateHrProcess() — hrOnboardingManage/hrOnboardingProcessManage, KHÔNG đòi hrProfileCreate/
          // hrProfileEdit/hrProfileManage) — 1 actor CHỈ có hrOnboardingManage có thể dò CCCD bất kỳ qua
          // form tạo Onboarding để biết employeeCode + tình trạng nghỉ việc của 1 nhân viên CŨ dù không
          // có quyền xem/tra cứu hồ sơ nhân sự. Chỉ cho thấy chi tiết khi actor THẬT SỰ cũng thuộc tier
          // đó (mirror đúng requireProfileCreateOrEdit) — ngược lại rơi về thông báo gọn, không lộ
          // employeeCode/trạng thái, bất kể hồ sơ trùng ACTIVE hay INACTIVE.
          const { assertNationalIdNotDuplicated, canCreateProfiles, canEditProfiles } = require('./employeeProfile');
          const canSeeProfileDetail = canCreateProfiles(user) || canEditProfiles(user);
          if (canSeeProfileDetail) {
            assertNationalIdNotDuplicated(appData?.employeeProfiles, payload.nationalId, payload.employeeCode, true);
          } else {
            const own = (appData?.employeeProfiles || []).find(p => p.employeeCode === payload.employeeCode), dup = (appData?.employeeProfiles || []).find(p => p.nationalId === payload.nationalId && p.employeeCode !== payload.employeeCode && !require('./rehire').samePerson(p, own));
            if (dup) throw new CreateError(409, `CCCD/CMND "${payload.nationalId}" đã tồn tại trong hệ thống — vui lòng liên hệ bộ phận Nhân Sự có quyền xem hồ sơ để xác minh trước khi tạo mới.`);
          }
        }

        // Đối chiếu file Excel "Trường Thông Tin Tạo Mã" (10/2026, theo yêu cầu người dùng) — bổ sung các
        // cột Excel CÒN THIẾU ở form Onboarding, cùng khuôn currentAddress/nationalId ở trên (đều TUỲ
        // CHỌN, ghi thẳng vào hồ sơ nháp employeeProfiles ngay sau khi hrProcesses tạo xong — xem hook ở
        // routes/create.js). require() trễ (dynamic) để tránh vòng lặp require: employeeProfile.js/
        // laborContract.js đều require('./createValidation') ở TOP LEVEL của chính chúng (assertUploadedFileUrl).
        const { GENDERS } = require('./employeeProfile');
        payload.gender = payload.gender ? String(payload.gender).trim() : '';
        if (payload.gender && !GENDERS.has(payload.gender)) throw new CreateError(400, 'Giới tính không hợp lệ');
        if (payload.dateOfBirth && Number.isNaN(new Date(payload.dateOfBirth).getTime())) throw new CreateError(400, 'Ngày sinh không hợp lệ');
        payload.dateOfBirth = payload.dateOfBirth ? String(payload.dateOfBirth).trim() : '';
        payload.permanentAddress = payload.permanentAddress ? String(payload.permanentAddress).trim().slice(0, 300) : '';
        if (payload.nationalIdIssueDate && Number.isNaN(new Date(payload.nationalIdIssueDate).getTime())) throw new CreateError(400, 'Ngày cấp CCCD/CMND không hợp lệ');
        payload.nationalIdIssueDate = payload.nationalIdIssueDate ? String(payload.nationalIdIssueDate).trim() : '';
        payload.nationalIdIssuePlace = payload.nationalIdIssuePlace ? String(payload.nationalIdIssuePlace).trim().slice(0, 200) : '';
        // employmentType/workSchedule (10/2026, theo yêu cầu người dùng "để sau này tôi có thể sửa, thêm
        // thông tin") — đối chiếu appData.employmentTypes/appData.workSchedules (admin tự sửa qua màn
        // Biểu Mẫu, defaults.js), KHÔNG còn Set cố định trong code — cùng khuôn validContractTypes ở
        // extraValidate 'contracts' phía trên (.size && !has -> rỗng thì không chặn, tránh khoá cứng lúc
        // admin lỡ xoá trắng danh mục).
        payload.employmentType = payload.employmentType ? String(payload.employmentType).trim() : '';
        const validEmploymentTypes = new Set(appData?.employmentTypes || []);
        if (payload.employmentType && validEmploymentTypes.size && !validEmploymentTypes.has(payload.employmentType)) {
          throw new CreateError(400, 'Hình thức làm việc không hợp lệ');
        }
        payload.workSchedule = payload.workSchedule ? String(payload.workSchedule).trim() : '';
        const validWorkSchedules = new Set(appData?.workSchedules || []);
        if (payload.workSchedule && validWorkSchedules.size && !validWorkSchedules.has(payload.workSchedule)) {
          throw new CreateError(400, 'Thời gian làm việc không hợp lệ');
        }
        // Học vấn (Trình độ/Trường/Chuyên ngành) — 3 ô đơn ở form Onboarding, khớp field degree/school/
        // major của employeeProfiles.education[] (lib/employeeProfile.js) — chỉ tạo 1 dòng học vấn ĐẦU
        // TIÊN nếu có nhập ít nhất 1 trong 3 ô, HR bổ sung thêm bằng cấp khác (nếu có) sau ở Hồ Sơ Nhân Sự.
        const eduDegree = payload.eduDegree ? String(payload.eduDegree).trim().slice(0, 100) : '';
        const eduSchool = payload.eduSchool ? String(payload.eduSchool).trim().slice(0, 200) : '';
        const eduMajor = payload.eduMajor ? String(payload.eduMajor).trim().slice(0, 200) : '';
        // assertValidEducation() (lib/employeeProfile.js) bắt buộc CẢ Bằng cấp lẫn Trường mới coi là 1
        // dòng học vấn hợp lệ — chặn NGAY TẠI ĐÂY (trước khi hrProcesses được tạo) nếu chỉ nhập Chuyên
        // ngành đơn lẻ, để không rơi vào trạng thái nửa vời (quy trình đã tạo xong nhưng dòng học vấn ghi
        // vào hồ sơ thất bại — xem hook ở routes/create.js).
        if ((eduDegree || eduSchool || eduMajor) && (!eduDegree || !eduSchool)) {
          throw new CreateError(400, 'Đã nhập Học vấn: vui lòng nhập đủ cả Trình độ và Trường (Chuyên ngành có thể để trống)');
        }
        payload.educationEntry = (eduDegree && eduSchool) ? { degree: eduDegree, school: eduSchool, major: eduMajor || null } : null;
        delete payload.eduDegree; delete payload.eduSchool; delete payload.eduMajor;

        // Loại HĐLĐ/Thời gian/Thu nhập DỰ KIẾN (10/2026, theo yêu cầu người dùng) — CHỈ lưu tham khảo
        // NGAY TRÊN bản ghi hrProcesses này (KHÔNG tự tạo/đổi gì ở collection laborContracts thật — HR vẫn
        // phải vào Hợp Đồng Lao Động tạo hợp đồng THẬT như quy trình hiện có, dữ liệu ở đây chỉ để HR có
        // sẵn tham khảo khi tạo hợp đồng, tránh phải hỏi lại ứng viên) — xem chú thích đầy đủ ở
        // lib/laborContract.js (CONTRACT_TYPES/ALLOWANCE_FIELDS, TÁI DÙNG nguyên khuôn field/nhãn đã có,
        // không phát minh field thu nhập mới để tránh 2 khái niệm khác nhau cho cùng 1 khoản tiền).
        const { CONTRACT_TYPES, ALLOWANCE_FIELDS } = require('./laborContract');
        // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình — xem defaults.js) — chấp nhận
        // CẢ 3 mã hệ thống (CONTRACT_TYPES) LẪN loại tuỳ biến admin tự thêm (id trong danh mục), không
        // chỉ 3 mã cố định như trước. Danh mục LUÔN chứa sẵn 3 mã hệ thống (defaults.js seed sẵn) nên
        // rơi về đúng hành vi cũ khi appData.laborContractTypes rỗng/chưa tải (phòng thủ).
        const validPlannedContractTypeIds = new Set((appData?.laborContractTypes || []).map(t => t.id));
        payload.plannedContractType = payload.plannedContractType ? String(payload.plannedContractType).trim() : '';
        if (payload.plannedContractType && !CONTRACT_TYPES.has(payload.plannedContractType) && !validPlannedContractTypeIds.has(payload.plannedContractType)) {
          throw new CreateError(400, 'Loại HĐLĐ dự kiến không hợp lệ');
        }
        if (payload.plannedContractEndDate && Number.isNaN(new Date(payload.plannedContractEndDate).getTime())) throw new CreateError(400, 'Ngày kết thúc HĐ dự kiến không hợp lệ');
        payload.plannedContractEndDate = (payload.plannedContractType && payload.plannedContractType !== 'INDEFINITE' && payload.plannedContractEndDate)
          ? String(payload.plannedContractEndDate).trim() : '';
        const toPlannedMoney = (v) => {
          if (v == null || v === '') return null;
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0) throw new CreateError(400, 'Số tiền thu nhập dự kiến không hợp lệ (phải là số >= 0)');
          return n;
        };
        payload.plannedBaseSalary = toPlannedMoney(payload.plannedBaseSalary);
        const rawPlannedAllowances = payload.plannedAllowances || {};
        payload.plannedAllowances = {};
        for (const f of ALLOWANCE_FIELDS) { payload.plannedAllowances[f] = toPlannedMoney(rawPlannedAllowances[f]); }
      } else {
        // OFFBOARDING — nhân viên đã có thật trong DB.users, snapshot NGAY LÚC TẠO (không đọc sống lại
        // sau) — đúng khuôn periodName/periodEndTime của budgetEntries hay dept/jobTitle snapshot của
        // uniformIssuances.
        const employeeUsername = String(payload.employeeUsername || '').trim();
        if (!employeeUsername) throw new CreateError(400, 'Vui lòng chọn nhân viên (Mã nhân viên/Tên đăng nhập)');
        const employee = (appData?.users || []).find(u => u.username === employeeUsername && u.active !== false);
        if (!employee) throw new CreateError(400, 'Không tìm thấy tài khoản nhân viên này (hoặc đã bị khoá)');
        // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "hrProcesses OFFBOARDING: tự tạo + tự xử lý quy trình nghỉ
        // việc của chính mình"): trước đây employeeUsername được chọn tự do, không chặn === chính người
        // gọi API — người có hrOffboardingManage tự tạo quy trình Offboarding cho chính mình rồi (do
        // canManageHrProcess()/canActOnHrTask() cho creator toàn quyền) tự hoàn thành/bỏ qua task, tự chỉ
        // định người kế nhiệm, tự huỷ quy trình — không ai xác nhận độc lập. Chặn NGAY TỪ LÚC TẠO, cùng
        // chặn ở canManageHrProcess()/canActOnHrTask() (lib/recordActions.js) cho mọi đường khác.
        if (employee.username === user.username) {
          throw new CreateError(403, 'Không thể tự tạo quy trình Offboarding cho chính mình');
        }
        payload.employeeUsername = employee.username;
        { const { personName, resolveProfileDisplayName } = require('./employeeProfile'), own = (appData?.employeeProfiles || []).find(p => p.username === employee.username); payload.fullName = personName(employee.name, employee.username, own?.employeeCode) || (own && resolveProfileDisplayName(own, appData.users, collection)) || employee.name || ''; } // tài khoản họ tên chỉ là mã thì lấy tên ở hồ sơ
        payload.employeeDept = employee.dept || '';
        payload.employeeJobTitle = employee.jobTitle || '';
        payload.email = employee.email || '';
        payload.employeePosType = null; payload.employeeCode = null;

        // PHÁT HIỆN mức Thấp (re-audit lần 5, #143 "Offboarding không chặn tạo trùng quy trình"): KHÔNG
        // hề kiểm tra nhân viên này đã có 1 quy trình Offboarding khác ĐANG CHẠY (IN_PROGRESS) hay chưa
        // trước khi tạo thêm — 2 người Nhân Sự (hoặc 1 người bấm 2 lần) đều tạo được quy trình Offboarding
        // CHO CÙNG 1 NHÂN VIÊN, sinh 2 bộ tasks[]/ticket IT trùng lặp hoàn toàn, rối loạn tiến độ xử lý
        // (không rõ quy trình nào là "chính thức"). Khác hẳn ONBOARDING — đã có cơ chế riêng chống trùng
        // CCCD NGAY TỪ GỐC (createOnboardingProcessRecord(), lib/hrProcessOnboardingCreate.js, tách khỏi
        // đường chung này — xem routes/create.js). Chỉ chặn quy trình CÒN IN_PROGRESS (không chặn quy
        // trình COMPLETED/CANCELLED trước đó — nhân viên có thể được tuyển lại rồi nghỉ việc lần sau, mỗi
        // lần là 1 quy trình riêng biệt hợp lệ). Dùng `collection` (existingCollection — CHÍNH hrProcesses,
        // tham số thứ 2 của extraValidate) chứ KHÔNG dùng appData: collection được createForCollectionSerialized()
        // (lib/recordStore.js, qua getLockKey ngay trên) đọc TƯƠI SAU KHI đã giữ khoá theo employeeUsername
        // — bắt buộc để chặn ĐÚNG race thật (2 request gần như đồng thời), đọc qua appData (snapshot TRƯỚC
        // khi vào khoá) sẽ không thấy được bản ghi vừa được request khác ghi xong ngay trước đó.
        const dupOffboarding = (collection || []).find(p =>
          p.processType === 'OFFBOARDING' && p.employeeUsername === employee.username && p.status === 'IN_PROGRESS');
        if (dupOffboarding) {
          throw new CreateError(409, `Nhân viên này đã có 1 quy trình Offboarding đang thực hiện (quy trình #${dupOffboarding.id}) — vui lòng xử lý/huỷ quy trình cũ trước khi tạo mới`);
        }
        const { leaverCode } = require('./hrMovement'), ownCode = (appData?.employeeProfiles || []).find(p => p.username === employee.username)?.employeeCode;
        const planned = (collection || []).find(p => p.processType === 'OFFBOARDING' && ['WAIT_END', 'ENDING', 'WAIT_LOCK'].includes(p.endPlan?.state) && (leaverCode(p) && ownCode ? leaverCode(p) === ownCode : p.employeeUsername === employee.username));
        if (planned) throw new CreateError(409, `Nhân viên này đã có lịch nghỉ việc ngày ${String(planned.endPlan.lastDay).split('-').reverse().join('/')} (quy trình #${planned.id}). ${planned.endPlan.state === 'WAIT_END' ? 'Muốn đổi thì bấm "Rút lịch nghỉ" ở quy trình đó trước' : 'Quy trình đó đang được xử lý nốt, sang ngày hôm sau hãy tạo mới'}`);

        const lastWorkingDate = String(payload.lastWorkingDate || '').trim();
        if (!require('./hrProcessDates').isDay(lastWorkingDate)) {
          throw new CreateError(400, 'Vui lòng nhập Ngày nghỉ việc hợp lệ');
        }
        payload.lastWorkingDate = lastWorkingDate;
        anchorDate = lastWorkingDate;
        payload.targetEndDate = lastWorkingDate;
        payload.startDate = null;
        payload.isManagerialPosition = payload.isManagerialPosition === true;
        payload.successorUsername = null; payload.successorName = null; // chọn người kế nhiệm ở bước Bàn giao, không phải lúc tạo
      }

      // Quản lý trực tiếp (tuỳ chọn cả 2 loại) — chủ nhân của các task nhãn "MANAGER" (xem canActOnHrTask()
      // ở lib/recordActions.js). Không bắt buộc: nếu để trống, task MANAGER chỉ hrOnboardingManage/
      // hrOffboardingManage/hrOnboardingProcessManage/hrOffboardingProcessManage mới thao tác được
      // (hrViewAll KHÔNG còn bypass — xem chú thích LỖI ĐÃ VÁ tại canActOnHrTask()).
      const directManagerUsername = String(payload.directManagerUsername || '').trim();
      if (directManagerUsername) {
        const mgr = (appData?.users || []).find(u => u.username === directManagerUsername && u.active !== false);
        if (!mgr) throw new CreateError(400, 'Không tìm thấy tài khoản Quản lý trực tiếp này (hoặc đã bị khoá)');
        payload.directManagerUsername = mgr.username;
        payload.directManagerName = mgr.name || '';
      } else {
        payload.directManagerUsername = null; payload.directManagerName = null;
      }

      payload.note = payload.note ? String(payload.note).trim().slice(0, 1000) : '';
      payload.reason = payload.reason ? String(payload.reason).trim().slice(0, 1000) : '';
      // resignationReason (10/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "LIST_LYDO_NGHIVIEC")
      // — TÁCH khỏi "reason" (ghi chú tự do) ở trên: field RIÊNG cho lý do nghỉ việc dạng gợi ý từ danh
      // mục DB.resignationReasons (Quản Lý Danh Mục) để báo cáo thống kê được theo đúng nhóm lý do. Chuỗi
      // tự do (không ép phải khớp đúng 1 giá trị trong danh mục — cùng mức ràng buộc "mềm" như jobTitle).
      // Chỉ OFFBOARDING mới có field này (không áp dụng ONBOARDING).
      payload.resignationReason = processType === 'OFFBOARDING' && payload.resignationReason
        ? String(payload.resignationReason).trim().slice(0, 200) : null;

      // Tự sinh tasks[] từ danh mục checklist chuẩn ĐANG BẬT (IsActive) đúng processType — mục 4.1 tài
      // liệu gốc: DueDate = DATEADD(DAY, DueDaysOffset, AnchorDate). Danh mục RỖNG (admin lỡ tắt hết)
      // vẫn cho tạo quy trình (tasks=[]) thay vì chặn cứng — quy trình sẽ tự COMPLETED ngay vì không có
      // task bắt buộc nào còn dở (xem computeHrProcessProgress()).
      const templates = (appData?.hrTaskTemplates || [])
        .filter(t => t && t.processType === processType && t.isActive !== false)
        .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      // taskAssignments (11/2026, theo yêu cầu người dùng: "nếu không gán ai thì không ai được nhận
      // email và yêu cầu phải gán người mới chạy tiếp") — field TUỲ CHỌN {templateId: username}, do form
      // Tạo tay MỚI gửi kèm (showHrCreateForm()/renderHrpCreateTaskAssignments(), module-hrlifecycle.js).
      // CHỈ validate/enforce khi field này THỰC SỰ có mặt trong payload (object, kể cả {}) — caller nào
      // KHÔNG gửi field này (Nhập Excel hàng loạt "Theo Quy Trình", xem lib/hrProcessCreateImport.js/
      // lib/hrProcessOnboardingCreate.js — chưa có UI chọn Phụ Trách theo dòng) giữ NGUYÊN hành vi cũ
      // (tasks[] sinh ra chưa gán ai, HR gán sau trong modal Chi Tiết) — KHÔNG hồi tố/chặn luồng Excel
      // sẵn có. Khi CÓ gửi: mọi task BẮT BUỘC (isRequired, đang hiện trên form Tạo) phải có đúng 1 username
      // hợp lệ (active) trong map này, thiếu bất kỳ cái nào -> chặn tạo NGAY (400) — kèm cờ
      // requireTaskAssignment=true trên bản ghi để completeHrTask() (lib/recordActions.js) gate tiếp lúc
      // "✓ Hoàn thành" sau này. Quy trình CŨ (tạo trước khi có field này) không có cờ -> không bị hồi tố.
      const hasTaskAssignments = payload.taskAssignments && typeof payload.taskAssignments === 'object' && !Array.isArray(payload.taskAssignments);
      // OFFBOARDING (12/2026, theo yêu cầu người dùng: "có những nhân sự có thể phải ra về ngay trong
      // ngày... bỏ hết dấu sao để nhập bất cứ công việc gì cũng có thể exit được") — KHÔNG còn chặn cứng
      // thiếu người phụ trách như ONBOARDING (nhánh ONBOARDING GIỮ NGUYÊN 100%, không đổi gì). Vẫn validate
      // username NẾU CÓ gõ (chặn gán nhầm tài khoản không tồn tại/đã khoá) — chỉ bỏ yêu cầu "phải gán ĐỦ"
      // trước khi tạo được quy trình.
      if (hasTaskAssignments) {
        const missingRequired = [];
        for (const t of templates) {
          if (t.isRequired === false) continue;
          const username = String(payload.taskAssignments[t.id] || '').trim();
          if (!username) { missingRequired.push(t.taskName); continue; }
          const assignee = (appData?.users || []).find(u => u.username === username && u.active !== false);
          if (!assignee) throw new CreateError(400, `Người phụ trách đã chọn cho việc "${t.taskName}" không hợp lệ (tài khoản không tồn tại hoặc đã bị khoá)`);
        }
        if (missingRequired.length && processType !== 'OFFBOARDING') {
          throw new CreateError(400, `Vui lòng gán Phụ Trách cho các việc bắt buộc: ${missingRequired.join(', ')}`);
        }
      }
      // requireTaskAssignment=false cho OFFBOARDING — không bật gate "✓ Hoàn thành" chặn thiếu người phụ
      // trách sau này ở completeHrTask() (lib/recordActions.js), nhất quán với việc không còn bắt buộc
      // gán đủ lúc tạo (nếu vẫn bật gate đó mà lúc tạo không ép đủ, task sẽ kẹt mãi không hoàn thành được).
      payload.requireTaskAssignment = hasTaskAssignments && processType !== 'OFFBOARDING';
      const anchorTime = new Date(anchorDate).getTime();
      payload.taskAnchorDate = anchorDate; // ngày gốc của hạn các việc, để sửa ngày thì dời đúng (lib/hrProcessDates.js)
      payload.tasks = templates.map((t, idx) => {
        const assignedUsername = hasTaskAssignments ? String(payload.taskAssignments[t.id] || '').trim() : '';
        const assignedUser = assignedUsername ? (appData?.users || []).find(u => u.username === assignedUsername) : null;
        return {
          taskId: idx + 1,
          templateId: t.id,
          taskName: String(t.taskName || '').slice(0, 200),
          department: t.department,
          stage: t.stage,
          isRequired: t.isRequired !== false,
          dueDate: new Date(anchorTime + (Number(t.dueDaysOffset) || 0) * 86400000).toISOString().slice(0, 10),
          status: 'PENDING',
          assignedToUsername: assignedUser ? assignedUser.username : null,
          assignedToName: assignedUser ? (assignedUser.name || assignedUser.username) : null,
          note: '', completedBy: null, completedByName: null, completedAt: null,
          linkedTicketId: null
        };
      });
      delete payload.taskAssignments;

      const stages = processType === 'ONBOARDING' ? HR_ONBOARDING_STAGES : HR_OFFBOARDING_STAGES;
      payload.stage = stages[0];
      payload.status = 'IN_PROGRESS';
      payload.cancelReason = '';
      payload.actualEndDate = null;
      payload.attachments = [];
      payload.history = [{
        action: 'CREATED', detail: `Tạo quy trình ${processType === 'ONBOARDING' ? 'Onboarding' : 'Offboarding'} (${payload.tasks.length} việc cần làm)`,
        actionBy: user.username, actionByName: user.name, actionAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      }];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, processType === 'ONBOARDING' ? 'HR_ONBOARDING' : 'HR_OFFBOARDING');
    }
  },
  // ===== NHÂN SỰ > Hợp Đồng Lao Động (Đợt 2/4 module Nhân Sự, Phần D tài liệu thiết kế gốc) =====
  // Đa số bản ghi collection này được HỆ THỐNG tự tạo qua các hook Onboarding/Offboarding (xem
  // lib/laborContract.js + routes/records.js::syncLaborContractOnHrTaskEvent()), KHÔNG đi qua đường tạo
  // chung này. Entry dưới đây chỉ phục vụ HR tạo TAY 1 hợp đồng (trường hợp ngoại lệ: nhân viên cũ chưa
  // có dữ liệu trong hệ thống, hợp đồng phát sinh ngoài luồng Onboarding chuẩn...) — KHÔNG có bước phê
  // duyệt nào (khác hẳn module "Hợp Đồng" mua bán/nhà cung cấp ở dbKey 'contracts' phía trên — đã xác
  // nhận với người dùng đây là 2 khái niệm hoàn toàn tách biệt, không dùng chung bất kỳ hạ tầng nào).
  laborContracts: {
    dbKey: 'laborContracts',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Trung bình): generateContractCode() (lib/laborContract.js)
    // sinh mã kiểu "HDLD-<employeeCode>-<đếm số hợp đồng đã có của người đó>+1" — thuần đếm SNAPSHOT
    // collection đọc lúc gọi, không có UNIQUE INDEX/retry nào đứng sau (khác hẳn generateEmployeeCode()
    // ở employeeProfile.js đã có retry, hay generateOperationOrderCode()... vốn được bọc khoá). 2 request
    // tạo tay hợp đồng gần như đồng thời CHO CÙNG 1 employeeCode (HR double-click, hoặc 2 người cùng thao
    // tác 1 nhân viên) đều đếm được CÙNG số lượng hợp đồng hiện có, cùng sinh ra CÙNG 1 mã "HDLD-...-N" —
    // 2 hợp đồng trùng mã. getLockKey theo employeeCode -> route tạo tự chuyển sang
    // createForCollectionSerialized() (routes/create.js), khoá NGHIÊM TÚC toàn bộ đọc-sinh mã-ghi, cùng
    // khuôn operationOrders.getLockKey/meetings.getLockKey ở trên. Hồ sơ tự sinh qua hook Onboarding/
    // Offboarding (lib/laborContract.js, không đi qua đường tạo chung này) không cần sửa gì thêm — luôn
    // chạy TRONG withLockedRecordForCollection('hrProcesses', ...) của caller nên vốn đã tuần tự.
    getLockKey: (payload) => `labor_contract_code:${String(payload?.employeeCode || '').trim()}`,
    extraValidate: (payload, collection, user, appData) => {
      const { canManageContracts, CONTRACT_TYPES, generateContractCode, ALLOWANCE_FIELDS, ALLOWANCE_FIELD_LABELS, INCOME_FIELDS, INCOME_FIELD_LABELS, PROBATION_SALARY_RATES } = require('./laborContract');
      const { findProfile } = require('./employeeProfile');
      if (!canManageContracts(user)) throw new CreateError(403, 'Bạn không có quyền tạo/quản lý hợp đồng lao động');
      if (!payload.employeeCode || !String(payload.employeeCode).trim()) throw new CreateError(400, 'Vui lòng nhập Mã Nhân Viên');
      payload.employeeCode = String(payload.employeeCode).trim().slice(0, 50);
      // Mặc định (useExternalCode !== true): bắt buộc employeeCode phải tồn tại thật trong Hồ Sơ Nhân Sự
      // (đã chọn qua picker "GET /api/hr-profile/employee-directory" ở client) — chặn gõ nhầm mã. Tick
      // "Không lấy từ hồ sơ" ở form thì bỏ qua bước này (nhân viên cũ/cộng tác viên chưa có hồ sơ trong
      // hệ thống, xem chú thích useExternalCode ở module-hopdonglaodong.js). Field này chỉ điều khiển
      // validate, KHÔNG lưu vào bản ghi.
      const useExternalCode = payload.useExternalCode === true || payload.useExternalCode === 'true';
      const linkedProfile = findProfile(appData?.employeeProfiles, payload.employeeCode);
      if (!useExternalCode && !linkedProfile) {
        throw new CreateError(400, 'Mã Nhân Viên không có trong Hồ Sơ Nhân Sự — tick "Không lấy từ hồ sơ (nhập mã ngoài hệ thống)" nếu muốn nhập mã không có trong hệ thống');
      }
      delete payload.useExternalCode;
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): employeeUsername là field DUY
      // NHẤT quyết định "nhân viên tự xem được hợp đồng của chính mình" (canViewLaborContract() ở
      // lib/recordViewScope.js) nhưng TRƯỚC ĐÂY không điểm tạo nào gán cả (luôn null theo
      // defaultContract()) — tính năng tự xem chết hoàn toàn từ lúc ra đời. Tra thẳng từ Hồ Sơ Nhân Sự
      // theo employeeCode (KHÔNG nhận từ client — tránh gán bừa để xem hợp đồng người khác). Hợp đồng
      // "ngoài hệ thống" (useExternalCode) không có hồ sơ -> giữ null, đúng thiết kế (người đó không có
      // tài khoản nào để tự xem). Hồ sơ chưa liên kết tài khoản tại thời điểm tạo cũng ra null — được
      // gán bù ngay khi HR liên kết/đổi tài khoản, xem syncLaborContractsEmployeeUsername() ở
      // routes/employeeProfile.js.
      payload.employeeUsername = linkedProfile?.username || null;
      // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình) — xem chú thích đầy đủ ở
      // hrProcesses.extraValidate ngay trên (field plannedContractType, CÙNG danh mục dùng chung).
      const validContractTypeIds = new Set((appData?.laborContractTypes || []).map(t => t.id));
      if (!CONTRACT_TYPES.has(payload.contractType) && !validContractTypeIds.has(payload.contractType)) {
        throw new CreateError(400, 'Vui lòng chọn Loại hợp đồng hợp lệ');
      }
      if (!payload.startDate || Number.isNaN(new Date(payload.startDate).getTime())) throw new CreateError(400, 'Vui lòng nhập Ngày hiệu lực hợp lệ');
      payload.startDate = String(payload.startDate).trim();
      if (payload.contractType === 'INDEFINITE') {
        payload.endDate = null;
      } else {
        if (!payload.endDate || Number.isNaN(new Date(payload.endDate).getTime())) throw new CreateError(400, 'Vui lòng nhập Ngày hết hạn hợp lệ (chỉ hợp đồng Vô thời hạn mới bỏ trống được)');
        payload.endDate = String(payload.endDate).trim();
        if (payload.startDate > payload.endDate) throw new CreateError(400, 'Ngày hiệu lực phải trước ngày hết hạn');
      }
      const salary = payload.baseSalary === '' || payload.baseSalary == null ? null : Number(payload.baseSalary);
      if (salary !== null && (!Number.isFinite(salary) || salary < 0)) throw new CreateError(400, 'Lương cơ bản không hợp lệ');
      payload.baseSalary = salary;
      // ALLOWANCE_FIELDS (GĐ1, 10/2026 — đối chiếu Excel quản lý thủ công Nhân Sự) — CÙNG khuôn validate
      // như baseSalary ở trên, THÔNG TIN THAM KHẢO (KHÔNG đọc bởi lib/payroll.js, xem chú thích
      // ALLOWANCE_FIELDS ở lib/laborContract.js).
      for (const f of ALLOWANCE_FIELDS) {
        const n = payload[f] === '' || payload[f] == null ? null : Number(payload[f]);
        if (n !== null && (!Number.isFinite(n) || n < 0)) throw new CreateError(400, `${ALLOWANCE_FIELD_LABELS[f]} không hợp lệ`);
        payload[f] = n;
      }
      // INCOME_FIELDS + probationSalaryRate (báo cáo rà soát mẫu Excel mới, 10/2026) — CÙNG khuôn
      // validate như ALLOWANCE_FIELDS ở trên (xem lib/laborContract.js::INCOME_FIELDS).
      for (const f of INCOME_FIELDS) {
        const n = payload[f] === '' || payload[f] == null ? null : Number(payload[f]);
        if (n !== null && (!Number.isFinite(n) || n < 0)) throw new CreateError(400, `${INCOME_FIELD_LABELS[f]} không hợp lệ`);
        payload[f] = n;
      }
      {
        const n = payload.probationSalaryRate === '' || payload.probationSalaryRate == null ? null : Number(payload.probationSalaryRate);
        if (n !== null && !PROBATION_SALARY_RATES.has(n)) throw new CreateError(400, 'Tỷ lệ hưởng lương thử việc chỉ nhận 85 hoặc 100 (%)');
        payload.probationSalaryRate = n;
      }
      payload.dept = payload.dept ? String(payload.dept).trim().slice(0, 100) : null;
      for (const k of ['salaryChanges', 'amendments']) delete payload[k]; // chỉ thêm qua phụ lục
      payload.hrProcessId = null; // tạo tay ngoài luồng Onboarding -> không gắn với quy trình nào
      payload.renewalIndex = payload.contractType === 'PROBATION' ? 0 : (Number(payload.renewalIndex) || 1);
      // PHÁT HIỆN (đợt rà soát theo kịch bản test chuyên sâu): Luật Lao Động chỉ cho phép TỐI ĐA 2 lần
      // gia hạn Xác Định Thời Hạn liên tiếp — từ lần gia hạn thứ 3 BẮT BUỘC phải là Vô Thời Hạn.
      // nextContractTypeAndRenewal() (lib/laborContract.js) đã có sẵn đúng công thức này (idx > 2 ->
      // INDEFINITE) nhưng CHỈ mới áp dụng cho luồng TỰ ĐỘNG sau thử việc (applyPostProbationDecision()) —
      // luồng TẠO TAY này (HR tự nhập, ngoài luồng Onboarding) trước đây nhận renewalIndex thẳng từ
      // client, không có gì chặn nếu HR (hoặc 1 request tự soạn bỏ qua UI) vẫn chọn contractType=
      // FIXED_TERM với renewalIndex=3 trở lên — sai luật, và tài liệu nghiệp vụ ghi rõ hệ thống phải
      // BẮT BUỘC chặn, không tự âm thầm đổi thành Vô Thời Hạn (giữ đúng ý người dùng, chỉ báo lỗi để HR
      // tự chọn lại).
      if (payload.contractType === 'FIXED_TERM' && payload.renewalIndex >= 3) {
        throw new CreateError(400, 'Hợp đồng Xác định thời hạn chỉ được gia hạn tối đa 2 lần — từ lần gia hạn thứ 3 bắt buộc phải chọn loại "Vô thời hạn"');
      }
      payload.code = generateContractCode(collection || [], payload.employeeCode);
      payload.status = 'DRAFT';
      payload.terminationDate = null; payload.terminationReason = null;
      payload.fileUrl = payload.fileUrl ? String(payload.fileUrl).trim().slice(0, 300) : null;
      if (payload.fileUrl) assertUploadedFileUrl(payload.fileUrl, 'Tệp hợp đồng');
      payload.fileName = payload.fileUrl ? String(payload.fileName || '').trim().slice(0, 200) : null;
      payload.amendments = [];
      payload.notifiedThresholds = [];
      payload.history = [{
        action: 'CREATED', by: user.username, byName: user.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
        detail: 'Tạo tay bởi Nhân Sự (ngoài luồng Onboarding tự động)'
      }];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'LABOR_CONTRACT');
    }
  },
  // ===== NHÂN SỰ > Công & Phép (Đợt 3/4 module Nhân Sự, Phần E tài liệu thiết kế gốc) =====
  // Xem lib/attendance.js đầu file cho toàn bộ các điều chỉnh so với tài liệu gốc.
  //
  // attendanceRecords: đa số bản ghi HỆ THỐNG tự tạo/cập nhật qua POST /api/attendance/clock-punch
  // (routes/attendanceClockPunch.js, máy chấm công vật lý) hoặc qua duyệt đơn nghỉ phép (routes/records.js
  // syncLeaveApprovalToAttendance()) — KHÔNG đi qua đường tạo chung này. Entry dưới đây chỉ phục vụ HR bổ
  // sung TAY 1 bản ghi công thiếu (máy chấm công lỗi/nhân viên quên quẹt thẻ).
  attendanceRecords: {
    dbKey: 'attendanceRecords',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): cùng dạng race điều kiện với leaveRequests ở trên —
    // 2 request bổ sung công tay gần như đồng thời cho CÙNG nhân viên + CÙNG ngày có thể cùng pass kiểm
    // tra trùng bản ghi ở extraValidate() (đọc trên snapshot không khoá) rồi cùng tạo 2 bản ghi công cho
    // 1 ngày. Khoá theo employeeCode+workDate (đã có sẵn nguyên văn trong payload, không cần suy ra).
    getExistingWhere: (payload) => ({ EmployeeCode: String(payload.employeeCode || '').trim() }),
    getLockKey: (payload) => `attendanceRecords:${String(payload.employeeCode || '').trim()}:${String(payload.workDate || '').trim()}`,
    extraValidate: (payload, collection, user, appData) => {
      const attendance = require('./attendance');
      if (!user.perms?.admin && !user.perms?.hrAttendanceManage) throw new CreateError(403, 'Bạn không có quyền bổ sung bản ghi công tay');
      try { attendance.assertMayEditOwn(user, String(payload.employeeCode || '').trim(), appData?.employeeProfiles); } catch (err) { throw new CreateError(err.status || 403, err.message); }
      const employeeCode = String(payload.employeeCode || '').trim();
      if (!employeeCode) throw new CreateError(400, 'Vui lòng nhập Mã Nhân Viên');
      const workDate = String(payload.workDate || '').trim();
      let info = attendance.resolveWorkModelForEmployeeCode(employeeCode, appData);
      // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: resolveWorkModelForEmployeeCode() chặn HẲN hồ sơ INACTIVE
      // (đúng ý, xem lib/attendance.js) — nhưng vì vậy HR không còn bổ sung được công tay cho MỘT NGÀY
      // TRƯỚC KHI nghỉ việc (VD nhân viên quên quẹt thẻ ngày cuối, phát hiện sau khi Offboarding đã hoàn
      // tất) dù ngày đó hoàn toàn hợp lệ (nhân viên còn đang làm việc). Nhánh dự phòng CHỈ áp dụng khi
      // workDate <= lastWorkingDate của quy trình Offboarding đã hoàn tất — ngày SAU khi nghỉ vẫn bị chặn
      // như cũ (đúng ý lỗ hổng gốc: máy chấm công/tạo công tay không được ghi nhận công cho người đã nghỉ).
      if (!info) {
        const profile = (appData.employeeProfiles || []).find(p => p.employeeCode === employeeCode);
        const offboarding = attendance.findCompletedOffboardingForProfile(profile, appData.hrProcesses);
        if (offboarding && workDate && workDate <= offboarding.lastWorkingDate) {
          info = { workModel: offboarding.employeePosType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS', dept: offboarding.employeeDept || null };
        }
      }
      if (!info) throw new CreateError(400, 'Không xác định được mô hình chấm công của nhân viên này (hồ sơ chưa liên kết tài khoản/chưa có quy trình Onboarding gốc)');
      if ((collection || []).some(r => r.employeeCode === employeeCode && r.workDate === payload.workDate)) {
        throw new CreateError(409, 'Ngày này đã có bản ghi công cho nhân viên — vui lòng sửa bản ghi hiện có thay vì tạo mới');
      }
      if (payload.recordTypeInput === 'OVERTIME') attendance.assertNoSettledOvertime(appData?.settledOvertime, employeeCode, workDate);
      const base = attendance.defaultAttendanceRecord(employeeCode, String(payload.workDate || '').trim(), info.workModel);
      if (Number.isNaN(new Date(base.workDate).getTime())) throw new CreateError(400, 'Ngày làm việc không hợp lệ');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): tạo công tay TRƯỚC ĐÂY không
      // hề kiểm kỳ lương đã Chốt/Công bố — HR vẫn bổ sung được công cho ngày đã tính lương xong, khác hẳn
      // API máy chấm công vật lý đã kiểm đúng việc này (xem findLockedPayrollPeriodForDate() ở
      // lib/payroll.js, dùng chung — appData.payrollPeriods do routes/create.js đọc sẵn truyền vào).
      const { findLockedPayrollPeriodForDate } = require('./payroll');
      const lockedPeriod = findLockedPayrollPeriodForDate(appData?.payrollPeriods, base.workDate);
      if (lockedPeriod) {
        throw new CreateError(409, `Ngày ${base.workDate} thuộc kỳ lương "${lockedPeriod.periodName}" đã ${lockedPeriod.status === 'PUBLISHED' ? 'CÔNG BỐ' : 'CHỐT'} — không thể bổ sung công tay cho kỳ đã khoá (liên hệ Kế Toán nếu cần mở lại kỳ lương)`);
      }
      Object.assign(payload, base);
      payload.leavePay = attendance.manualLeavePay(payload.recordTypeInput, appData); payload.leaveLabel = undefined;
      const patch = attendance.assertValidManualAttendanceEdit({ recordType: payload.recordTypeInput, checkInTime: payload.checkInTimeInput, checkOutTime: payload.checkOutTimeInput, note: payload.noteInput });
      Object.assign(payload, patch);
      // Nhập tay: lượt đồng bộ máy chấm công sau không ghi đè.
      if (payload.checkInTime || payload.checkOutTime) payload.manualTimes = true;
      if (payload.recordType !== 'WORK') payload.manualType = true;
      if (payload.checkInTime && payload.checkOutTime && payload.checkInTime !== payload.checkOutTime) {
        payload.hoursWorked = Math.round(((new Date(payload.checkOutTime) - new Date(payload.checkInTime)) / 3600000) * 100) / 100;
      }
      ['dayCredit', 'dayCreditDept', 'segments', 'explain', 'absence', 'emptied', 'clockIn', 'clockOut', 'clockPunches'].forEach(k => delete payload[k]); // do máy chủ tính, không nhận từ trình duyệt
      delete payload.recordTypeInput; delete payload.checkInTimeInput; delete payload.checkOutTimeInput; delete payload.noteInput;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'HAC_MANUAL_ATTENDANCE');
    }
  },
  // leaveBalances: HỆ THỐNG tự tạo (pro-rated) lúc HR_Process (ONBOARDING) Stage=COMPLETED (xem
  // routes/records.js syncLeaveBalanceOnOnboardingCompletion()). Entry dưới đây chỉ phục vụ HR tạo/sửa
  // TAY (nhân viên cũ chưa có dữ liệu, điều chỉnh số ngày phép theo quyết định riêng của công ty).
  leaveBalances: {
    dbKey: 'leaveBalances',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): cùng dạng race điều kiện — 2 request tạo bảng phép
    // năm gần như đồng thời cho CÙNG nhân viên+năm có thể cùng pass kiểm tra trùng ở extraValidate() rồi
    // cùng tạo 2 bản ghi (Số dùng bị reset về 0 lần 2, mất dữ liệu đã dùng của bản ghi trước).
    getLockKey: (payload) => `leave_balance:${String(payload.employeeCode || '').trim()}:${Number(payload.year)}`,
    extraValidate: (payload, collection, user, appData) => {
      if (!user.perms?.admin && !user.perms?.hrAttendanceManage) throw new CreateError(403, 'Bạn không có quyền tạo/sửa phép năm');
      const employeeCode = String(payload.employeeCode || '').trim();
      try { require('./attendance').assertMayEditOwn(user, employeeCode, appData?.employeeProfiles, 'phép'); } catch (e) { throw new CreateError(403, e.message); }
      if (!employeeCode) throw new CreateError(400, 'Vui lòng nhập Mã Nhân Viên');
      const year = Number(payload.year);
      if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new CreateError(400, 'Năm không hợp lệ');
      if ((collection || []).some(b => b.employeeCode === employeeCode && b.year === year)) {
        throw new CreateError(409, `Nhân viên này đã có bảng phép năm ${year} — vui lòng sửa bản ghi hiện có`);
      }
      const totalDays = Number(payload.totalDays);
      if (!Number.isFinite(totalDays) || totalDays < 0 || totalDays > 60) throw new CreateError(400, 'Tổng số ngày phép không hợp lệ');
      payload.employeeCode = employeeCode; payload.year = year; payload.totalDays = totalDays; payload.usedDays = 0;
      ['extraDays', 'carryDays', 'priorUsed', 'compOpening', 'otCredits', 'changes'].forEach(k => delete payload[k]); // chỉ sửa qua /api/annual-leave
      payload.baseDays = require('./annualLeave').resolvePolicy(appData?.leavePolicy).baseDays;
    }
  },
  // leaveRequests: nhân viên tự nộp đơn xin nghỉ phép cho CHÍNH MÌNH (employeeCode suy ra từ tài khoản
  // đăng nhập qua employeeProfiles.username, KHÔNG cho tự chọn employeeCode khác — tránh nộp hộ người
  // khác qua sửa payload thô). forceOwnDept + getScope rỗng (không có khái niệm phòng ban ở đây).
  leaveRequests: {
    dbKey: 'leaveRequests',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): trước đây KHÔNG có getLockKey nên đi qua
    // createForCollection() không khoá — kiểm tra trùng lịch + đủ quỹ phép trong extraValidate() đọc
    // trên 1 snapshot không khoá, 2 request tạo đơn gần như đồng thời cho CÙNG nhân viên có thể cùng
    // pass kiểm tra rồi cùng tạo 2 đơn PENDING trùng khoảng ngày — khi cả 2 được duyệt, quỹ phép năm bị
    // trừ 2 LẦN cho cùng 1 lần nghỉ thực tế. Khoá theo user.username (employeeCode chỉ suy ra ĐƯỢC BÊN
    // TRONG extraValidate qua profile, chưa có sẵn ở payload lúc gọi getLockKey) — 1 tài khoản chỉ nộp
    // đơn cho chính mình (forceOwnDept ở trên) nên khoá theo username là đủ tuần tự hoá đúng người.
    getLockKey: (payload, user) => `leave_request:${user.username}`,
    extraValidate: (payload, collection, user, appData) => {
      const attendance = require('./attendance');
      const { findProfileByUsername } = require('./employeeProfile');
      const profile = findProfileByUsername(appData.employeeProfiles, user.username);
      if (!profile || profile.status !== 'ACTIVE') throw new CreateError(400, 'Không tìm thấy hồ sơ nhân sự đang hoạt động liên kết với tài khoản của bạn — vui lòng liên hệ HR');
      const info = attendance.resolveWorkModelForEmployeeCode(profile.employeeCode, appData);
      if (!info) throw new CreateError(400, 'Không xác định được mô hình chấm công áp dụng cho bạn — vui lòng liên hệ HR');
      const valid = attendance.assertValidLeaveRequest(payload, appData, info), today = attendance.localDateStr(new Date()), late = require('./attendanceBoard').backdateError(valid.fromDate, today, payload.fromExplain === true, appData?.attendanceHoConfig);
      if (late) throw new CreateError(400, late);
      if (valid.leaveType === 'ANNUAL') {
        const year = new Date(valid.fromDate).getFullYear();
        const balance = (appData.leaveBalances || []).find(b => b.employeeCode === profile.employeeCode && b.year === year);
        // Đơn VẮT QUA NĂM trừ toàn bộ vào quỹ của năm Từ Ngày: bị chặn thì gợi ý tách đơn theo từng năm.
        const endYear = new Date(valid.toDate).getFullYear();
        const guidance = endYear !== year ? ` — đơn này VẮT QUA NĂM DƯƠNG LỊCH (${year} → ${endYear}), vui lòng tách thành 2 đơn: 1 đơn tới hết 31/12/${year}, 1 đơn từ 01/01/${endYear}, để mỗi đơn trừ đúng vào quỹ phép của năm tương ứng` : '';
        if (!balance) throw new CreateError(400, `Bạn chưa có quỹ phép năm ${year}, vui lòng liên hệ Nhân Sự${guidance}`);
        // Đã sang năm mới và phép năm cũ đã chuyển: đơn lùi về năm cũ sẽ dùng phần phép đó hai lần.
        if (new Date().getFullYear() > year && (appData.leaveBalances || []).some(b => b.employeeCode === profile.employeeCode && b.year === year + 1 && b.carryDays > 0)) throw new CreateError(400, `Phép năm ${year} còn lại đã chuyển sang năm ${year + 1}, không nộp đơn phép năm cho ngày nghỉ của năm ${year} được nữa. Vui lòng liên hệ Nhân Sự`);
        // Đơn đang chờ duyệt cũng tạm trừ: nộp là giữ chỗ, bị từ chối hoặc huỷ thì tự trả lại (usedDays chỉ tăng lúc duyệt).
        const annualLeave = require('./annualLeave');
        try { valid.availableAtSubmit = annualLeave.assertCanRequest(balance, collection, valid, { policy: annualLeave.resolvePolicy(appData.leavePolicy), publicHolidays: appData.publicHolidays, today: attendance.localDateStr(new Date()) }); } catch (err) { throw new CreateError(err.status || 500, `${err.message}${guidance}`); }
      }
      // Xét cả đơn đã duyệt: nộp lại đúng ngày đã duyệt sẽ trừ phép hai lần.
      try { attendance.assertNoLeaveOverlap(collection, profile.employeeCode, valid); } catch (err) { throw new CreateError(err.status || 409, err.message); }
      payload.employeeCode = profile.employeeCode;
      payload.leaveType = valid.leaveType; payload.fromDate = valid.fromDate; payload.toDate = valid.toDate;
      payload.saturdayDays = valid.saturdayDays?.length ? valid.saturdayDays : null;
      // Số công thứ 7 quyết định tiền lương: luôn do máy chủ tính, bỏ giá trị trình duyệt gửi lên.
      payload.saturdayCredits = valid.saturdayDays?.length ? valid.saturdayCredits : null;
      payload.saturdayDept = valid.saturdayDays?.length ? valid.saturdayDept : null;
      payload.typeId = valid.typeId; payload.typeLabel = valid.typeLabel; payload.pay = valid.pay; payload.unit = valid.unit; payload.half = valid.half; payload.holidayDays = valid.holidayDays?.length ? valid.holidayDays : null; // ai trả lương luôn theo danh mục, không nhận từ trình duyệt
      payload.offDays = valid.offDays?.length ? valid.offDays : null; payload.startMin = valid.startMin ?? null; payload.endMin = valid.endMin ?? null;
      if (valid.unit !== 'DAY') payload.hours = valid.hours;
      // Loại có hạn mức (kết hôn, tang...): cho người duyệt biết trong năm đã đăng ký bao nhiêu ngày cùng loại.
      const sameType = (collection || []).filter(l => l.employeeCode === profile.employeeCode && l.typeId === valid.typeId && ['PENDING', 'APPROVED'].includes(l.status) && l.fromDate.slice(0, 4) === valid.fromDate.slice(0, 4)).reduce((sum, l) => sum + (Number(l.daysCount) || 0), 0);
      payload.sameTypeDays = valid.leaveType === 'PERSONAL' && sameType ? sameType : null;
      payload.files = require('./leaveFiles').cleanFiles(payload.files);
      // Đơn sinh từ giải trình công (v33.91): chỉ đánh dấu nguồn, kiểm và duyệt như đơn thường. Ngày chưa tới thì không phải giải trình.
      payload.source = payload.fromExplain === true && valid.fromDate < today ? 'EXPLAIN' : null; delete payload.fromExplain;
      payload.daysCount = valid.daysCount; payload.reason = valid.reason; payload.workModel = info.workModel;
      payload.availableAtSubmit = valid.availableAtSubmit ?? null; // phép được đăng ký ngay trước khi nộp, cho báo cáo
      const flow = require('./attendanceFlow');
      const ctx = flow.context(appData?.[flow.CONFIG_KEY], appData?.users);
      payload.approval = flow.newApproval('LEAVE', ctx.config, valid.daysCount, attendance.leaveRunDays(valid, (collection || []).filter(l => l.employeeCode === profile.employeeCode), appData, info)); // luôn do máy chủ ghi
      if (!flow.waiting(user, payload.approval, ctx).usernames.length) throw Object.assign(new CreateError(409, 'Chưa có ai duyệt được phiếu của bạn. Quản trị viên đã được báo để khai người duyệt ở Công & Phép → Cấu Hình → Quy Trình Duyệt'), { noApprover: 'đơn nghỉ' });
      // Các trường máy chủ tự tính hoặc chỉ để hiển thị: không nhận từ trình duyệt.
      for (const k of [...(valid.unit === 'DAY' ? ['hours'] : []), 'note', 'cancelledAt', 'effects', 'tracked', 'keptDays', 'dayReview', 'employeeName', 'employeeDept', 'myAction', 'waitingFor', 'waitingStep', 'waitingHr', 'waitingUsernames']) delete payload[k];
      delete payload.compHours;
      if (valid.compHours) { // nghỉ bù: quỹ phải còn đủ vào ngày nghỉ, tính cả các đơn đang chờ duyệt
        const ot = require('./overtime');
        const debits = ot.debitsOf((collection || []).filter(r => r.employeeCode === profile.employeeCode), appData.publicHolidays), credits = ot.creditsOf(appData.overtimeCredits || [], ot.openingOf(appData.leaveBalances, profile.employeeCode)), day = attendance.localDateStr(new Date());
        const now = ot.compBalance(credits, debits, day), after = ot.compBalance(credits, [...debits, { id: Infinity, day: valid.fromDate, until: valid.toDate, hours: valid.compHours, days: ot.leaveDays(valid) }], day);
        if (after.shortfall > now.shortfall) throw new CreateError(400, `Quỹ nghỉ bù không đủ cho đơn này: cần ${valid.compHours} giờ, còn ${now.left} giờ${now.nextExpiry ? ` (hết hạn gần nhất ${now.nextExpiry.split('-').reverse().join('/')})` : ''}`);
        payload.compHours = valid.compHours;
      }
      payload.startTime = valid.startTime || null; payload.endTime = valid.endTime || null;
      payload.status = 'PENDING';
      payload.approverUsername = null; payload.approverName = null; payload.decidedAt = null; payload.rejectReason = null;
      payload.affectedRosterIds = [];
      if (payload.source !== 'EXPLAIN') validateRequiredCustomData(payload.customData, appData?.formTemplates, 'HAC_LEAVE_REQUEST'); // giải trình công không có các ô thêm của form Đăng Ký Nghỉ
    }
  },
  // shiftRoster: Quản Lý Siêu Thị/HR lập lịch phân ca cho nhân viên mô hình SHIFT_BASED — KHÔNG có bước
  // phê duyệt (thao tác quản lý trực tiếp, giống lịch làm việc nội bộ).
  shiftRoster: {
    dbKey: 'shiftRoster',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'createdBy', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình): trước đây KHÔNG có getLockKey nên đi qua
    // createForCollection() thường (không khoá) — assertNoRosterConflict() kiểm tra trên 1 snapshot đọc
    // TRƯỚC khi ghi, 2 request phân ca gần như đồng thời cho CÙNG 1 nhân viên/ngày (double-click, hoặc 2
    // quản lý cùng thao tác) đều đọc "chưa trùng lịch" trước khi cái nào kịp ghi -> cả 2 cùng tạo thành
    // công -> double-booking thật (1 nhân viên bị gán 2 ca cùng ngày). Cùng khuôn meetings/vppRegistrations
    // đã có ở trên.
    getExistingWhere: (payload) => ({ EmployeeCode: String(payload?.employeeCode || '').trim() }),
    getLockKey: (payload) => `shift_roster:${String(payload?.employeeCode || '').trim()}:${String(payload?.workDate || '').trim()}`,
    extraValidate: (payload, collection, user, appData) => {
      const attendance = require('./attendance');
      if (!user.perms?.admin && !user.perms?.hrShiftRosterManage && !user.perms?.hrAttendanceManage) {
        throw new CreateError(403, 'Bạn không có quyền lập lịch phân ca');
      }
      const valid = attendance.assertValidRosterAssignment(payload);
      // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "shiftRoster tạo mới thiếu chặn đúng siêu thị
      // (store-spoofing)"): storeCode trước đây nhận THÔ từ payload, không đối chiếu với user.dept khi
      // actor CHỈ có hrShiftRosterManage — khác hẳn canViewShiftRoster() (lib/recordViewScope.js,
      // canSeeHacRosterManageAll() yêu cầu item.storeCode === user.dept) và route POST
      // /shiftRoster/:id/cancel (routes/records.js) đã đúng `hrShiftRosterManage && item.storeCode ===
      // freshUser.dept`. 1 Quản Lý Siêu Thị A (chỉ hrShiftRosterManage) có thể tạo dòng phân ca "ma" cho
      // Siêu Thị B (storeCode tuỳ ý) — Siêu Thị B không tạo lại được lịch THẬT cho đúng nhân viên/ngày đó
      // (assertNoRosterConflict() chặn nhầm) + dòng storeCode sai còn ảnh hưởng quyền duyệt đổi ca
      // (assertShiftSwapApprover() dùng roster.storeCode). Admin/hrAttendanceManage vẫn được chọn
      // storeCode bất kỳ (quản lý toàn công ty), chỉ hrShiftRosterManage đơn thuần bị ép đúng siêu thị
      // của chính mình — mirror đúng quy mô quyền ở canSeeHacRosterManageAll()/route cancel.
      if (!user.perms?.admin && !user.perms?.hrAttendanceManage && valid.storeCode !== user.dept) {
        throw new CreateError(403, 'Bạn chỉ được lập lịch phân ca cho đúng siêu thị của mình');
      }
      // Ô Siêu Thị cho gõ tay: gõ sai tên thì ca nằm ở một siêu thị không tồn tại.
      if (Array.isArray(appData?.stores) && !appData.stores.includes(valid.storeCode)) throw new CreateError(400, 'Siêu thị không có trong danh mục, vui lòng chọn trong danh sách');
      if (Array.isArray(appData?.shiftTemplates)) require('./shiftScope').assertShiftForStore(appData.shiftTemplates, valid.storeCode, valid.shiftTemplateId);
      attendance.assertNoRosterConflict(collection, valid.employeeCode, valid.workDate, null);
      Object.assign(payload, valid, { status: 'SCHEDULED' });
      delete payload.creatorName;
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'HAC_ROSTER');
    }
  },
  // shiftSwapRequests: nhân viên SHIFT_BASED xin đổi ca của chính mình cho người khác — đổi 1 CHIỀU
  // (xem lib/attendance.js mục 4 đầu file).
  shiftSwapRequests: {
    dbKey: 'shiftSwapRequests',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (re-audit lần 6, mức Thấp — "shiftSwapRequests tạo mới thiếu getLockKey"): trước đây
    // collection này KHÔNG có getLockKey (đi qua createForCollection() thường, không khoá gì) VÀ
    // extraValidate cũng không hề kiểm đã có đơn PENDING khác cho ĐÚNG dòng roster đó — 2 request xin
    // đổi ca cho CÙNG 1 ca gần như đồng thời (hoặc tuần tự, nhấn nút 2 lần) đều tạo được, để lại rác
    // nhiều đơn PENDING trùng cho cùng 1 ca (giảm nhẹ vì applyApproveShiftSwap() tự chặn gán 2 lần ở
    // bước duyệt, nhưng Hộp Thư Phê Duyệt của người duyệt bị rác nhiều đơn thừa, dễ gây nhầm lẫn/duyệt
    // sai đơn). Thêm getLockKey theo requesterRosterId (mirror payroll_period ở trên) + check PENDING
    // đã tồn tại ngay trong extraValidate (sau khi khoá đã giữ, đọc `collection` fresh).
    getLockKey: (payload) => `shift_swap_roster:${Number(payload?.requesterRosterId) || 0}`,
    extraValidate: (payload, collection, user, appData) => {
      const attendance = require('./attendance');
      const { findProfileByUsername, findProfile } = require('./employeeProfile');
      const profile = findProfileByUsername(appData.employeeProfiles, user.username);
      if (!profile || profile.status !== 'ACTIVE') throw new CreateError(400, 'Không tìm thấy hồ sơ nhân sự đang hoạt động liên kết với tài khoản của bạn');
      const built = attendance.defaultShiftSwapRequest(payload, profile.employeeCode);
      const roster = (appData.shiftRoster || []).find(r => r.id === built.requesterRosterId);
      if (!roster || roster.employeeCode !== profile.employeeCode) throw new CreateError(404, 'Không tìm thấy ca làm việc của bạn cần đổi');
      if (roster.status === 'CANCELLED') throw new CreateError(400, 'Ca làm việc này đã bị huỷ, không thể xin đổi');
      if ((collection || []).some(r => r.requesterRosterId === built.requesterRosterId && r.status === 'PENDING')) {
        throw new CreateError(409, 'Ca làm việc này đã có 1 đơn xin đổi ca đang chờ duyệt — vui lòng chờ xử lý xong đơn đó trước khi nộp đơn mới');
      }
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Cao): targetEmployeeCode TRƯỚC ĐÂY không hề được đối
      // chiếu với employeeProfiles — gõ nhầm mã (không tồn tại) hoặc chọn đúng mã 1 người ĐÃ NGHỈ VIỆC
      // vẫn tạo được đơn, và khi duyệt applyApproveShiftSwap() gán thẳng ca cho mã đó, khiến 1 ca trực
      // "biến mất" (không ai thực sự đứng ca). Bắt buộc targetEmployeeCode phải trỏ đúng 1 hồ sơ ACTIVE.
      const targetProfile = findProfile(appData.employeeProfiles, built.targetEmployeeCode);
      if (!targetProfile || targetProfile.status !== 'ACTIVE') {
        throw new CreateError(400, `Không tìm thấy nhân viên đang hoạt động với mã "${built.targetEmployeeCode}" — vui lòng chọn lại người nhận ca`);
      }
      const flow = require('./attendanceFlow'), ctx = flow.context(appData?.[flow.CONFIG_KEY], appData?.users);
      if (!flow.swapApprovers(ctx.users.find(u => u.username === user.username) || user, targetProfile.username, ctx).length) throw Object.assign(new CreateError(409, 'Chưa có ai duyệt được yêu cầu đổi ca của bạn. Quản trị viên đã được báo để khai người duyệt ở Công & Phép → Cấu Hình → Quy Trình Duyệt'), { noApprover: 'yêu cầu đổi ca' });
      Object.assign(payload, built);
      for (const k of ['canDecide', 'requesterName', 'targetName', 'waitingUsernames', 'infoRequests', 'eSigns']) delete payload[k];
      validateRequiredCustomData(payload.customData, appData?.formTemplates, 'HAC_SWAP_REQUEST');
    }
  },
  // ===== NHÂN SỰ > Lương (Module Lương — điểm hội tụ dữ liệu, xem lib/payroll.js đầu file cho toàn bộ
  // điều chỉnh so với tài liệu gốc) =====
  // payrollPeriods: chỉ tạo "vỏ" kỳ lương ở đây (tên/tháng/năm) — payslips sinh ra qua action riêng
  // "Tính Lương Tự Động" (POST /api/payroll/periods/:id/calculate, xem routes/payroll.js), KHÔNG qua
  // đường tạo chung này (không có khái niệm "tạo tay 1 payslip từ đầu").
  payrollPeriods: {
    dbKey: 'payrollPeriods',
    forceOwnDept: true,
    getScope: () => ({}),
    creatorField: 'creator', creatorNameField: 'creatorName',
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Thấp): trước đây collection này KHÔNG có
    // getLockKey nên đi qua createForCollection() thường (không khoá gì) — 2 request tạo cùng
    // kỳ lương (cùng periodMonth/periodYear) gần như đồng thời đều đọc `collection` TRƯỚC khi
    // request kia kịp ghi, `assertValidNewPeriod()` không thấy trùng ở CẢ 2 request, cả 2 đều
    // chui lọt qua rồi cùng ghi — request thứ 2 chạm ràng buộc UNIQUE thật ở CSDL (nếu có) và
    // nhận lỗi SQL thô/500 chung chung thay vì thông báo rõ ràng "Đã tồn tại kỳ lương...". Thêm
    // getLockKey theo đúng khuôn meetings/vppRegistrations/trainingRegistrations ở trên: request
    // thứ 2 phải đợi request thứ 1 ghi xong committed data mới được đọc lại `collection` (đã có
    // kỳ lương mới) rồi mới chạy assertValidNewPeriod(), nên sẽ thấy trùng và bị chặn đúng nghĩa.
    getLockKey: (payload) => `payroll_period:${Number(payload?.periodMonth) || 0}:${Number(payload?.periodYear) || 0}`,
    extraValidate: (payload, collection, user) => {
      const payroll = require('./payroll');
      if (!payroll.canManagePayroll(user)) throw new CreateError(403, 'Bạn không có quyền tạo kỳ lương');
      const valid = payroll.assertValidNewPeriod(payload, collection);
      for (const k of Object.keys(payload)) if (!['periodMonth', 'periodYear', 'periodName', 'id', 'creator', 'creatorName', 'createdAt'].includes(k)) delete payload[k]; // không nhận trường lạ từ trình duyệt (VD số công nhập sẵn)
      Object.assign(payload, payroll.defaultPeriod(valid, user.username, user.name), valid.periodMonth <= 12 ? { payByWork: true } : {}); // v34.02: tính theo Tổng Công, Nhân Sự xác nhận công trước (lib/payrollWork.js)
    }
  }
};

// Làm sạch danh sách mặt hàng đồng phục (loại/size/số lượng) do client gửi — dùng chung cho đăng ký của
// Quy Trình "Đăng Ký & Phân Bổ" (uniformRegistrations.items, lib/uniformCentralRegistration.js) lẫn cấp
// phát cho nhân viên (uniformIssuances.items, xem buildUniformIssuance() ở lib/recordActions.js) để luôn
// cùng 1 cấu trúc {name, size, qty}. `catalog` (DB.uniformCatalog, dạng [{id, name, sizes:[string]}]) CHỈ
// truyền vào ở nơi cần chặn theo đúng Danh Mục Đồng Phục — bỏ qua (undefined) thì giữ nguyên hành vi cũ,
// vì buildUniformIssuance() đã có lớp chặn riêng qua tồn kho thực tế của siêu thị (không thể cấp món
// chưa từng được phân bổ/xác nhận, xem computeUniformStock()).
function sanitizeUniformItems(rawItems, catalog) {
  const items = Array.isArray(rawItems) ? rawItems : [];
  const catalogMap = Array.isArray(catalog) ? new Map(catalog.map(c => [c.name, c])) : null;
  const cleaned = [];
  for (const it of items) {
    const name = String(it?.name || '').trim();
    const qty = Number(it?.qty);
    if (!name || !Number.isFinite(qty) || qty <= 0) continue;
    const size = String(it?.size || '').trim().slice(0, 30);
    if (catalogMap) {
      const catEntry = catalogMap.get(name);
      if (!catEntry) throw new CreateError(400, `Mặt hàng "${name}" không có trong Danh Mục Đồng Phục`);
      if (!size || !(catEntry.sizes || []).includes(size)) {
        throw new CreateError(400, `Size "${size || '(trống)'}" không hợp lệ cho "${name}"`);
      }
    }
    cleaned.push({ name: name.slice(0, 200), size, qty: Math.floor(qty) });
    if (cleaned.length >= 200) break;
  }
  if (!cleaned.length) throw new CreateError(400, 'Danh mục đồng phục trống hoặc không có dòng hợp lệ (thiếu tên hoặc số lượng)');
  return cleaned;
}

// ===== NGÂN SÁCH — helper chuẩn hoá mẫu (budgetTemplates.fields) + dòng ngân sách (budgetEntries.lines) =====
const BUDGET_TYPE_OPTIONS = ['OPEX', 'CAPEX'];
const BUDGET_FIELD_TYPES = new Set(['text', 'number', 'money', 'select', 'date']);

// 4 cột LÕI — LUÔN hiện diện tường minh trong danh sách field của MỌI mẫu (kể cả mẫu tạo trước khi có
// tính năng này, tự vá lúc đọc — xem sanitizeBudgetCustomFields()) thay vì ẩn đi rồi chỉ cho "thêm cột
// bổ sung" như trước. Admin chọn được thứ tự hiển thị + xoá/thêm cho MỌI cột, TRỪ "Tên Hạng Mục"/"Số
// Tiền"/"Loại NS" (removable:false) — 3 cột này bắt buộc có mặt ở mọi dòng vì bản thân dữ liệu 1 dòng
// ngân sách (budgetEntries.lines[]) vẫn lưu name/amount/budgetType ở property CỐ ĐỊNH riêng (không đổi
// cấu trúc lưu trữ để không phải viết script di trú dữ liệu cũ) — xem sanitizeBudgetLines() bên dưới.
// type/options/required/removable của 4 cột này LUÔN lấy từ định nghĩa gốc ở đây, KHÔNG tin dữ liệu
// client gửi lên cho các thuộc tính đó (chỉ label được phép đổi).
const BUDGET_CORE_FIELD_DEFS = {
  name: { coreKey: 'name', label: 'Tên Hạng Mục', type: 'text', required: true, removable: false },
  description: { coreKey: 'description', label: 'Mô Tả Chi Tiết', type: 'text', required: false, removable: true },
  amount: { coreKey: 'amount', label: 'Số Tiền', type: 'money', required: true, removable: false },
  budgetType: { coreKey: 'budgetType', label: 'Loại NS', type: 'select', options: BUDGET_TYPE_OPTIONS, required: true, removable: false }
};
const BUDGET_CORE_ORDER_DEFAULT = ['name', 'description', 'amount', 'budgetType'];

function defaultBudgetFields() {
  return BUDGET_CORE_ORDER_DEFAULT.map(k => ({ id: k, ...BUDGET_CORE_FIELD_DEFS[k] }));
}

// Chuẩn hoá TOÀN BỘ danh sách cột của 1 mẫu ngân sách — bao gồm cả 4 cột lõi (nếu client có gửi kèm,
// cùng khuôn formTemplates cho phần cột tuỳ biến: id/label/type/options/required) THAY VÌ chỉ nhận
// riêng cột bổ sung như trước. Tự vá cho 2 trường hợp dữ liệu cũ/thiếu:
// 1) Mẫu tạo TRƯỚC khi có tính năng này (fields hoàn toàn không có coreKey nào) — coi là "mẫu cũ", chèn
//    đủ 4 cột lõi mặc định (kể cả Mô Tả Chi Tiết) lên đầu, giữ ĐÚNG hành vi hiển thị cũ thay vì coi như
//    admin đã chủ động bỏ cột nào.
// 2) Mẫu đã ở dạng mới (có ít nhất 1 coreKey) nhưng thiếu 1 trong 3 cột KHÔNG được phép xoá (name/
//    amount/budgetType, có thể do lỗi client) — chèn bù đúng 3 cột đó, KHÔNG đụng tới Mô Tả Chi Tiết vì
//    admin có quyền chủ động bỏ cột này.
function sanitizeBudgetCustomFields(rawFields) {
  const rawList = Array.isArray(rawFields) ? rawFields : [];
  const isLegacyAllCustom = rawList.length > 0 && !rawList.some(f => typeof f?.coreKey === 'string' && BUDGET_CORE_FIELD_DEFS[f.coreKey]);

  const out = [];
  const seenCore = new Set();
  const seenCustomIds = new Set();
  for (const raw of rawList) {
    const coreKey = typeof raw?.coreKey === 'string' && BUDGET_CORE_FIELD_DEFS[raw.coreKey] ? raw.coreKey : null;
    if (coreKey) {
      if (seenCore.has(coreKey)) continue; // bỏ trùng, phòng client gửi lặp
      seenCore.add(coreKey);
      const def = BUDGET_CORE_FIELD_DEFS[coreKey];
      const label = String(raw?.label || '').trim().slice(0, 100) || def.label;
      out.push({ id: coreKey, coreKey, label, type: def.type, ...(def.options ? { options: def.options } : {}), required: def.required, removable: def.removable });
      continue;
    }
    const label = String(raw?.label || '').trim().slice(0, 100);
    if (!label) continue;
    const type = BUDGET_FIELD_TYPES.has(raw?.type) ? raw.type : 'text';
    const options = type === 'select'
      ? (Array.isArray(raw?.options) ? raw.options.map(o => String(o || '').trim()).filter(Boolean).slice(0, 50) : [])
      : [];
    // Giữ NGUYÊN id đã có thay vì sinh mới mỗi lần — hàm này chạy lại ở CẢ lúc đọc (xem
    // getBudgetTemplateCustomFields(), gọi lại mỗi GET /api/data lẫn mỗi lần validate dòng ngân sách
    // gửi lên), nếu luôn sinh id mới thì id lúc client hiển thị/nhập dữ liệu (budgetEntries.lines[].extra)
    // sẽ KHÁC id lúc server validate lại, làm mất trắng dữ liệu cột tuỳ biến đã nhập mà không báo lỗi gì
    // (extra[idMới] luôn undefined vì client chỉ gửi extra[idCũ]). Chỉ sinh id mới khi cột thực sự chưa
    // có id hợp lệ (lần đầu thêm cột) hoặc bị trùng id với 1 cột khác trong cùng mẫu.
    let id = typeof raw?.id === 'string' && raw.id.trim() && !BUDGET_CORE_FIELD_DEFS[raw.id.trim()] ? raw.id.trim() : null;
    if (!id || seenCustomIds.has(id)) id = 'f' + (Date.now() + out.length + Math.floor(Math.random() * 1000));
    seenCustomIds.add(id);
    out.push({ id, label, type, options, required: !!raw?.required, removable: true });
    if (out.length >= 34) break; // 4 cột lõi + tối đa 30 cột tuỳ biến
  }

  if (isLegacyAllCustom) return [...defaultBudgetFields(), ...out];
  const missingMandatory = BUDGET_CORE_ORDER_DEFAULT
    .filter(k => !BUDGET_CORE_FIELD_DEFS[k].removable && !seenCore.has(k))
    .map(k => ({ id: k, ...BUDGET_CORE_FIELD_DEFS[k] }));
  return [...missingMandatory, ...out];
}

// Trả về TOÀN BỘ danh sách cột (lõi + tuỳ biến, đúng thứ tự đã lưu) của mẫu đang chọn ở kỳ — không chọn
// mẫu thì dùng 4 cột lõi mặc định. Luôn chạy lại sanitizeBudgetCustomFields() ngay cả khi đọc (không chỉ
// lúc lưu) để tự vá những mẫu đã tồn tại từ TRƯỚC khi có tính năng "cột lõi tường minh" này — tránh phải
// viết script di trú dữ liệu, mẫu cũ tự nâng cấp ngay lần đọc kế tiếp.
function getBudgetTemplateCustomFields(templateId, templates) {
  if (!templateId) return defaultBudgetFields();
  const tpl = (templates || []).find(t => t.id === templateId);
  if (!tpl) return defaultBudgetFields();
  return sanitizeBudgetCustomFields(tpl.fields);
}

// 1 dòng ngân sách = name/description/amount/budgetType (cộng STT tự tính theo thứ tự dòng khi hiển thị
// — không lưu riêng, tránh lệch khi thêm/xoá/sắp lại dòng) + `extra` theo đúng CỘT TUỲ BIẾN (không phải
// cột lõi) của mẫu đã chọn ở kỳ. `fields` truyền vào là danh sách ĐẦY ĐỦ (lõi + tuỳ biến) từ
// getBudgetTemplateCustomFields() — chỉ lọc lấy phần không có coreKey để duyệt qua extra, phần lõi luôn
// validate cứng bên dưới bất kể mẫu có liệt kê hay không (đảm bảo Tổng Hợp Ngân Sách luôn cộng dồn được
// theo amount/budgetType dù đơn vị dùng mẫu khác nhau).
function sanitizeBudgetLines(rawLines, fields) {
  const lines = Array.isArray(rawLines) ? rawLines : [];
  if (!lines.length) throw new CreateError(400, 'Vui lòng nhập ít nhất 1 dòng ngân sách');
  if (lines.length > 500) throw new CreateError(400, 'Quá nhiều dòng ngân sách (tối đa 500 dòng/bản)');
  const customFields = (fields || []).filter(f => !f.coreKey);
  const out = [];
  for (const raw of lines) {
    const name = String(raw?.name || '').trim();
    if (!name) throw new CreateError(400, 'Mỗi dòng ngân sách phải có Tên hạng mục');
    const amount = Number(raw?.amount);
    if (!Number.isFinite(amount) || amount < 0) throw new CreateError(400, `Số tiền không hợp lệ ở dòng "${name}"`);
    const budgetType = BUDGET_TYPE_OPTIONS.includes(raw?.budgetType) ? raw.budgetType : null;
    if (!budgetType) throw new CreateError(400, `Vui lòng chọn Loại ngân sách (OPEX/CAPEX) ở dòng "${name}"`);
    const extra = {};
    for (const f of customFields) {
      let v = raw?.extra ? raw.extra[f.id] : undefined;
      if (f.type === 'number' || f.type === 'money') {
        v = (v === '' || v === null || v === undefined) ? null : Number(v);
        if (f.required && (v === null || Number.isNaN(v))) throw new CreateError(400, `Thiếu giá trị bắt buộc "${f.label}" ở dòng "${name}"`);
        if (v !== null && Number.isNaN(v)) throw new CreateError(400, `Giá trị không hợp lệ cho "${f.label}" ở dòng "${name}"`);
      } else if (f.type === 'select') {
        v = String(v || '').trim();
        if (v && f.options.length && !f.options.includes(v)) throw new CreateError(400, `Giá trị không hợp lệ cho "${f.label}" ở dòng "${name}"`);
        if (f.required && !v) throw new CreateError(400, `Thiếu giá trị bắt buộc "${f.label}" ở dòng "${name}"`);
      } else {
        v = String(v || '').trim().slice(0, 2000);
        if (f.required && !v) throw new CreateError(400, `Thiếu giá trị bắt buộc "${f.label}" ở dòng "${name}"`);
      }
      extra[f.id] = v;
    }
    out.push({
      id: 'l' + (Date.now() + out.length) + Math.floor(Math.random() * 1000),
      name: name.slice(0, 200),
      description: String(raw?.description || '').trim().slice(0, 2000),
      amount, budgetType, extra
    });
  }
  return out;
}

// Chuẩn hoá + kiểm tra tối thiểu nội dung báo cáo — CHỈ nhận tệp PDF (đã tự ghép nhiều file thành 1 blob
// DUY NHẤT ngay trên trình duyệt bằng pdf-lib rồi mới tải lên). Đã BỎ HẲN hình thức nộp PowerPoint
// (.pptx) theo yêu cầu người dùng — parsePptxToSlideContents()/parsedSlides không còn đường tạo mới nào
// nữa (chỉ còn đọc lại cho báo cáo CŨ đã nộp bằng .pptx trước khi tính năng này bị gỡ, xem
// PPTX_SLIDE ở lib/recordActions.js mergeReportPeriod() — KHÔNG xoá dữ liệu cũ, chỉ khoá đường tạo mới).
// Dùng chung cho cả tạo mới (extraValidate ở trên) lẫn sửa nháp (updateReportEntryDraft ở
// lib/recordActions.js) để 2 luồng luôn validate giống hệt nhau. assertUploadedFileUrl() định nghĩa ở
// đầu file này.
function normalizeReportEntryPayload(payload) {
  payload.entryType = 'PDF';
  payload.fileName = String(payload.fileName || '').trim();
  payload.fileType = String(payload.fileType || '');
  if (!payload.fileUrl) throw new CreateError(400, 'Vui lòng chọn tệp báo cáo PDF (đã gộp) cần tải lên');
  assertUploadedFileUrl(payload.fileUrl, 'Tệp báo cáo PDF');
  payload.parsedSlides = [];
}

// payload: dữ liệu hồ sơ client gửi lên (mọi field nghiệp vụ giữ nguyên) — chỉ id/creator/creatorName
// bị SERVER ghi đè bằng giá trị xác thực từ phiên đăng nhập, không tin bất kỳ giá trị nào client tự
// gửi cho các field này. appData (tuỳ chọn): snapshot toàn bộ AppData do CALLER đọc sẵn (getAllAppData())
// — chỉ module submissions cần dùng (dựng lại quy trình hiệu lực), các module khác bỏ qua tham số này.
// trashedItems (đợt rà soát audit vòng 3, mặc định [] — KHÔNG đổi hành vi cho mọi lời gọi cũ chưa
// biết tham số này, kể cả toàn bộ tests/test-*.js đang gọi hàm này trực tiếp/đồng bộ): dup-check
// "code" TRƯỚC ĐÂY chỉ so khớp với collection ĐANG SỐNG — code của 1 hồ sơ đã xoá (nằm trong
// dbo.TrashBin, index UNIQUE ở dbo.Records không với tới) coi như "còn trống", 1 hồ sơ HOÀN TOÀN
// không liên quan tạo sau đó có thể vô tình trùng đúng code cũ, khiến lịch sử/tham chiếu chéo (những
// chỗ hiển thị lại code thay vì tra theo id) đọc nhầm sang hồ sơ mới. Cố ý KHÔNG tự đọc Thùng Rác ở
// đây (sẽ phải đổi cả hàm này lẫn extraValidate của docs thành async — đụng tới rất nhiều nơi trong
// tests/*.js đang gọi hàm này ĐỒNG BỘ, kỳ vọng throw/return ngay) — CALLER (routes/create.js) tự đọc
// bất đồng bộ rồi TRUYỀN VÀO đây, hàm vẫn giữ nguyên chữ ký đồng bộ.
function validateAndPrepareCreate(moduleKey, payload, user, existingCollection, appData, trashedItems) {
  const config = CREATE_MODULE_CONFIGS[moduleKey];
  if (!config) throw new CreateError(400, `Module không hợp lệ: ${moduleKey}`);
  if (!payload || typeof payload !== 'object') throw new CreateError(400, 'Thiếu dữ liệu hồ sơ');
  // Chỉ người duyệt mới sinh ra các trường này; người tạo gửi kèm thì bỏ, tránh giả lời người duyệt.
  for (const k of ['infoRequests', 'pendingExtension', 'pendingCancellation', 'cancelRejected', 'eSigns']) delete payload[k];
  // v33.40: các trường kiểm soát chỉ máy chủ được ghi.
  if (moduleKey === 'budgetLines' || moduleKey === 'paymentRequests') {
    for (const k of ['editHistory', 'proposedBy', 'proposedByName', 'promotedFromProposalId', 'promotedToApprovedId', 'paymentLimit', 'overLimitReason']) delete payload[k];
  }

  const dept = config.forceOwnDept ? user.dept : payload.dept;
  if (!dept) throw new CreateError(400, 'Thiếu phòng ban');
  if (!scopeAllows(user, config.getScope(user), dept)) {
    throw new CreateError(403, 'Bạn không có quyền tạo hồ sơ cho phòng ban này');
  }

  // SINH LẠI mã ở SERVER cho các module có `generateCode` (docs/submissions/contracts/licenses — xem
  // lib/recordCodeGen.js): BỎ QUA hẳn giá trị `code` client gửi thay vì chỉ dup-check như trước. Phải
  // chạy TRƯỚC khối dup-check ngay dưới đây để mã server vừa dựng cũng đi qua đúng cơ chế tự tăng số
  // khi trùng (kể cả trùng với hồ sơ đã nằm trong Thùng Rác). Trả về null/'' = "module này tự lo mã ở
  // extraValidate" (VD phiên bản mới của docs/licenses, mã suy từ bản gốc) -> giữ nguyên hành vi cũ.
  if (config.generateCode) {
    const generated = config.generateCode(payload, existingCollection, user, appData);
    if (generated) payload.code = generated;
  }

  if (payload.code) {
    const isDup = (code) => (existingCollection || []).some(item => item.code === code)
      || (trashedItems || []).some(t => t.code === code);
    if (isDup(payload.code)) {
      // Trùng mã (kể cả trùng mã của 1 hồ sơ đã xoá) — TRƯỚC ĐÂY ném lỗi 409 ngay, bắt người dùng tự bấm
      // lại. Mã được TÍNH Ở CLIENT trước khi gửi (generateHcrcCode()/generateDocCode()/... —
      // module-tailieu.js) nên đây là điểm chặn ĐẦU TIÊN gặp trùng mã (TRƯỚC CẢ khi tới insertRecord() ở
      // lib/recordStore.js, nơi có UNIQUE INDEX chặn race THẬT SỰ) — client stale hoặc 2 người tạo gần
      // như đồng thời đều rơi vào đây trước. Tự thử sinh mã MỚI (cùng thuật toán "lấy số lớn nhất từng
      // có +1" với insertRecord(), tính NGAY từ existingCollection/trashedItems đã có sẵn trong tay,
      // không cần đọc DB thêm lần nào — dữ liệu này vốn đã được CALLER đọc mới nhất ngay trước khi gọi
      // hàm này) — hết đường tự sửa (không có chữ số cuối để tăng) mới ném lỗi như cũ.
      const m = CODE_SEQ_SUFFIX_RE.exec(String(payload.code));
      if (!m) throw new CreateError(409, `Mã "${payload.code}" đã tồn tại`);
      const [, prefix, digitsStr] = m;
      // "Số lớn nhất từng có +1" tính trên CẢ live lẫn đã xoá -> luôn > mọi số đã từng thấy cho ĐÚNG
      // prefix này, nên chuỗi pad ra chắc chắn khác mọi code hiện có cùng prefix (padStart không CẮT bớt
      // chữ số, chỉ không thêm nếu số mới đã đủ/dài hơn độ rộng gốc) — không cần vòng lặp thử lại ở đây.
      // Trường hợp cực hiếm còn sót (race thật giữa lúc tính và lúc ghi) do insertRecord() (lib/recordStore.js)
      // tự lo tiếp, đọc lại real-time từ DB.
      const combined = [...(existingCollection || []), ...(trashedItems || [])];
      const nextSeq = computeNextSeqForPrefix(combined, prefix);
      payload.code = prefix + String(nextSeq).padStart(digitsStr.length, '0');
    }
  }

  if (config.extraValidate) config.extraValidate(payload, existingCollection, user, appData, trashedItems);

  // Đọc lại dept SAU KHI extraValidate chạy (không dùng biến "dept" đã chốt ở trên nữa) — cho phép
  // extraValidate tự CHUẨN HOÁ/GHI ĐÈ payload.dept theo luật riêng của module (VD budgetLines: dept phụ
  // thuộc Vị trí, server tự gán = tên Siêu Thị khi Vị trí != HO, xem budgetLines.extraValidate) mà vẫn
  // được ghi nhận đúng vào bản ghi cuối cùng — trước đây "dept" chốt TRƯỚC extraValidate nên mọi thay
  // đổi payload.dept bên trong extraValidate bị record={...payload, dept} ở dưới ghi đè mất, vô tác dụng.
  const finalDept = config.forceOwnDept ? user.dept : payload.dept;
  // createdAt (10/2026, theo yêu cầu người dùng "thêm thời gian tạo") — ĐIỂM GÁN DUY NHẤT cho TOÀN BỘ
  // ~45 module đi qua validateAndPrepareCreate() (submissions/contracts/meetings/carRegs/officeReqs/
  // licenses/itPriceApprovals/...), tránh phải sửa tay từng extraValidate(). Hồ sơ TẠO TRƯỚC bản vá này
  // không có field này (hiện trống ở cột "Thời gian tạo" tương ứng, không suy diễn ngược được) — chỉ áp
  // dụng cho hồ sơ mới từ đây trở đi. KHÔNG tin `payload.createdAt` client có thể tự gửi kèm — luôn ghi
  // đè bằng giờ server ngay tại đây (gán SAU `...payload` nên luôn thắng).
  const record = { ...payload, id: Date.now(), dept: finalDept, createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) };
  record[config.creatorField] = user.username;
  if (config.creatorNameField) record[config.creatorNameField] = user.name;
  return record;
}

// Giảng viên lớp học (Đợt 3) — resolve username client gửi lên thành 1 tài khoản hệ thống THẬT (đang
// active), cùng khuôn workflowEngine.js xử lý carAssignedDriverUsername. Dùng chung cho CẢ tạo lớp
// (trainingClasses.extraValidate ở trên) LẪN sửa lớp (editTrainingClass(), lib/recordActions.js) nên
// đặt ở đây (file đã có tiền lệ export scopeAllows cho recordActions.js require lại). Trả về null nếu
// input rỗng (không gán giảng viên — hợp lệ), throw nếu có nhập nhưng không khớp tài khoản nào.
function resolveTrainingInstructorUsername(rawUsername, users) {
  const username = String(rawUsername || '').trim();
  if (!username) return null;
  const found = (users || []).find(u => u.username === username && u.active !== false);
  if (!found) throw new CreateError(400, 'Không tìm thấy tài khoản giảng viên này (hoặc đã bị khoá)');
  return found;
}

// "Người Phụ Trách" (Vận Hành > Siêu Thị — operationStoreOpenings/operationRepairs, đợt đổi ô gõ tên tự
// do -> ô chọn tài khoản hệ thống thật, xem CLAUDE.md "sdd*") — cùng khuôn
// resolveTrainingInstructorUsername() ở trên nhưng KHÔNG tái dùng thẳng hàm đó vì thông điệp lỗi sai
// ngữ cảnh (giảng viên vs người phụ trách). Trả null nếu rỗng (field vẫn không bắt buộc), throw 400 nếu
// có nhập nhưng không khớp tài khoản active nào.
function resolveOperationPersonInChargeUsername(rawUsername, users) {
  const username = String(rawUsername || '').trim();
  if (!username) return null;
  const found = (users || []).find(u => u.username === username && u.active !== false);
  if (!found) throw new CreateError(400, 'Không tìm thấy tài khoản người phụ trách này (hoặc đã bị khoá)');
  return found;
}

// Vận Hành > 🏬 Siêu Thị — helper DUY NHẤT dùng CHUNG cho MỌI thao tác "quản lý toàn diện" 1 hồ sơ
// operationStoreOpenings/operationRepairs (tạo/sửa/xoá đầu mục công việc lớn/con, Danh mục đầu tư, Kỳ
// Thực Hiện, Xác Nhận Đưa Vào Sử Dụng...) — thay thế 4 quyền TÁCH RIÊNG trước đây (operationEstimateCreate/
// operationExecutionManage/operationAcceptanceManage/operationUseConfirm, nay đã RÚT GỌN, không còn là
// checkbox admin gán được nữa) cùng nhánh "personInCharge cũng sửa được" (đã RÚT GỌN, xem
// lib/recordActions.js editOperationWorkItem()). Luật MỚI, nguyên văn yêu cầu người dùng đã xác nhận:
// "Chỉ người quản lý dự án, người tạo hồ sơ mới được phép tạo, sửa đầu mục công việc lớn, đầu mục công
// việc con... chỉ cần quyền quản lý mở mới, quản lý sửa chữa, ai có 2 quyền này thì toàn quyền xử lý
// trên hồ sơ do mình thực hiện tạo mở mới hoặc sửa chữa, còn những người khác chỉ có quyền thực hiện
// thao tác. Thêm 1 quyền quản lý hồ sơ siêu thị sẽ có quyền cập nhật tất cả thông tin kể cả không phải
// hồ sơ do mình tạo ra":
//   - admin: LUÔN toàn quyền (bất biến chung toàn hệ thống).
//   - operationRecordManageAll: toàn quyền trên MỌI hồ sơ operationStoreOpenings/operationRepairs, bất
//     kể ai là người tạo — quyền MỚI hoàn toàn, đáp ứng đúng câu cuối yêu cầu trên.
//   - operationStoreOpenCreate/operationRepairCreate (đúng theo sourceType của hồ sơ): 2 quyền CŨ được
//     GIỮ TÊN nhưng MỞ RỘNG ý nghĩa — không còn chỉ là "quyền tạo mới hồ sơ" mà là "quyền quản lý toàn
//     diện hồ sơ do CHÍNH mình tạo" (sourceRecord.creator === user.username) — người có quyền nhưng
//     KHÔNG PHẢI creator của hồ sơ đang xét thì KHÔNG được toàn quyền trên hồ sơ đó.
//   - Không thoả điều kiện nào ở trên -> false. Người thực hiện (assignedTo[])/người nghiệm thu chỉ định
//     (acceptorUsername) VẪN thao tác được ĐÚNG việc của mình — đó là 1 nhánh RIÊNG, KHÔNG đi qua helper
//     này (xem updateOperationWorkItemProgress()/acceptOperationWorkItem() ở lib/recordActions.js).
// sourceType: 'OPERATION_STORE_OPENING' | 'OPERATION_REPAIR' — LUÔN truyền TƯỜNG MINH từ caller (route
// luôn đã biết rõ đang xử lý collection nào) — KHÔNG suy luận ngược từ sourceRecord (2 collection không
// có field nào phân biệt đáng tin cậy) và KHÔNG gắn field tạm lên sourceRecord để tự suy luận (rủi ro rò
// rỉ field nội bộ vào bản ghi lúc lưu qua withLockedRecordForCollection() — object trả về từ mutatorFn ở
// đó được ghi THẲNG xuống DB).
function canManageOperationRecord(user, sourceRecord, sourceType) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.operationRecordManageAll) return true;
  if (!sourceRecord || !user.username || sourceRecord.creator !== user.username) return false;
  const flag = sourceType === 'OPERATION_REPAIR' ? 'operationRepairCreate' : 'operationStoreOpenCreate';
  return !!user.perms?.[flag];
}

// Danh Sách Được Mời (inviteList, Đợt 3) — chỉ chuẩn hoá thành mảng username duy nhất, không bắt buộc
// từng username phải là tài khoản có thật (nhập sai chỉ khiến người đó không tự đăng ký được, không
// gây lỗi dữ liệu gì) — dùng chung cho tạo lớp lẫn sửa lớp giống resolveTrainingInstructorUsername ở trên.
function normalizeInviteList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    const username = String(raw || '').trim();
    if (!username || seen.has(username)) continue;
    seen.add(username);
    out.push(username);
    if (out.length >= INVITE_LIST_MAX) break;
  }
  return out;
}
const INVITE_LIST_MAX = 5000;

// Chuẩn hoá + kiểm tra các field của 1 dòng Kế Hoạch Đào Tạo (trainingPlans, Đợt 5) — dùng CHUNG cho cả
// TẠO (extraValidate ở trên) LẪN SỬA (editTrainingPlan(), lib/recordActions.js), cùng lý do tách riêng
// như resolveTrainingInstructorUsername/normalizeInviteList ở trên (2 route khác nhau cùng cần đúng 1
// luật chuẩn hoá, không lặp lại logic). Ném lỗi ngay khi field không hợp lệ (tháng sai định dạng,
// courseId không khớp chương trình có thật, targetDept không khớp danh mục phòng ban/siêu thị) — số
// lượng (plannedClasses/plannedTrainees/plannedHours) KHÔNG chặn cứng (âm/chữ/để trống đều rơi về 0)
// vì đây chỉ là số KẾ HOẠCH, sai lệch không gây hỏng dữ liệu liên kết như courseId/targetDept.
// normalizeTrainingCourseFields() — TÁCH RIÊNG từ MODULE_CONFIGS.trainingCourses.extraValidate (10/2026,
// thêm nút "✏️ Sửa" cho Chương Trình — trước đây chỉ có Xoá, gõ sai tên/loại đào tạo phải xoá tạo lại từ
// đầu, MẤT liên kết với mọi trainingClasses/trainingDocuments/trainingPlans đã gắn courseId đó) để dùng
// lại được cho cả CREATE (ở trên) lẫn EDIT (editTrainingCourse(), lib/recordActions.js) — cùng khuôn
// normalizeTrainingPlanFields() ngay bên dưới.
function normalizeTrainingCourseFields(payload, appData) {
  if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên chương trình');
  if (!payload.category || !String(payload.category).trim()) throw new CreateError(400, 'Thiếu loại đào tạo');
  payload.name = String(payload.name).trim();
  payload.category = String(payload.category).trim();
  payload.description = payload.description ? String(payload.description).trim() : '';
  // Thumbnail (10/2026, theo yêu cầu người dùng "bổ sung thumbnail cho các chương trình") — cùng khuôn
  // recruitmentJobs.bannerUrl (normalizeRecruitmentJobFields() ở trên): tuỳ chọn, xác minh URL upload
  // thật qua assertUploadedFileUrl() (chặn scheme javascript:/URL ngoài hệ thống bị gán thẳng qua payload
  // tự soạn) trước khi hiển thị lại thành <img src="...">.
  payload.thumbnailUrl = payload.thumbnailUrl ? String(payload.thumbnailUrl).trim() : '';
  assertUploadedFileUrl(payload.thumbnailUrl, 'Ảnh minh hoạ chương trình');
  payload.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).trim() : '';
  validateRequiredCustomData(payload.customData, appData?.formTemplates, 'TRAINING_COURSE');
}

// normalizeTrainingTestFields() — TÁCH RIÊNG từ MODULE_CONFIGS.trainingTests.extraValidate (10/2026, thêm
// nút "✏️ Sửa" cho Bài Test — trước đây chỉ có Xoá, sửa 1 câu hỏi/đáp án sai phải xoá tạo lại TOÀN BỘ bài
// test từ đầu, mất luôn liên kết trainingClasses.testId đang trỏ vào bài test đó) để dùng lại được cho cả
// CREATE (ở trên) lẫn EDIT (editTrainingTest(), lib/recordActions.js) — GIỮ NGUYÊN VẸN toàn bộ logic gốc,
// không đổi 1 dòng nào, chỉ tách ra khỏi extraValidate() thành hàm riêng.
function normalizeTrainingTestFields(payload, appData) {
  if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tên bài test');
  validateRequiredCustomData(payload.customData, appData?.formTemplates, 'TRAINING_TEST');
  const rawQuestions = Array.isArray(payload.questions) ? payload.questions : [];
  if (!rawQuestions.length) throw new CreateError(400, 'Bài test cần ít nhất 1 câu hỏi');
  if (rawQuestions.length > 100) throw new CreateError(400, 'Bài test tối đa 100 câu hỏi');
  // 4 loại câu hỏi (Đợt 10 — "Nghị Luận"/"Kéo Thả Hình"): SINGLE (1 đáp án đúng)/MULTI (nhiều đáp án
  // đúng) GIỮ NGUYÊN VẸN logic gốc bên dưới, không đổi gì. ESSAY (nghị luận, tự viết, chấm tay — xem
  // gradeTrainingTestEssayAnswers()/gradingStatus ở lib/recordActions.js) và IMAGE_DRAG_DROP (kéo thả
  // hình, mỗi đáp án là 1 ẢNH thay vì chỉ text, chấm tự động y hệt MULTI) là 2 NHÁNH RIÊNG, tách hẳn
  // khỏi nhánh SINGLE/MULTI để không ảnh hưởng hành vi cũ.
  const questions = rawQuestions.map((q, i) => {
    const text = String(q?.text || '').trim();
    if (!text) throw new CreateError(400, `Câu hỏi số ${i + 1} thiếu nội dung`);
    const type = ['MULTI', 'ESSAY', 'IMAGE_DRAG_DROP'].includes(q?.type) ? q.type : 'SINGLE';
    const points = Number(q?.points) > 0 ? Number(q.points) : 1;
    // imageUrl (tuỳ chọn, ảnh minh hoạ câu hỏi — VD hình sơ đồ/biểu mẫu cần nhận diện) — CÙNG lỗ hổng
    // stored-XSS scheme "javascript:" như mọi field URL tệp khác trong file này nếu KHÔNG xác minh:
    // trainingManage tự soạn payload gọi thẳng route tạo có thể gài imageUrl bất kỳ, hiển thị lại
    // thành <img src="..."> ở màn Test Builder/lúc học viên làm bài (ttTakeRenderQuestion(), client).
    // assertUploadedFileUrl() chỉ chấp nhận đúng khuôn "/uploads/<tên-file>" do routes/upload.js sinh
    // ra, KHÔNG chấp nhận URL ngoài hệ thống hay scheme javascript:/data: — mirror y hệt cách mọi
    // field file khác (fileUrl của trainingDocuments, licenses...) đã được vá ở đầu file này.
    const imageUrl = q?.imageUrl ? String(q.imageUrl).trim() : '';
    assertUploadedFileUrl(imageUrl, `Ảnh câu hỏi số ${i + 1}`);

    // ESSAY (nghị luận) — người trả lời tự viết câu trả lời (essayText, lưu ở trainingTestSubmissions
    // lúc nộp, KHÔNG lưu ở đây), không có "đáp án đúng" máy chấm được nên KHÔNG có options/
    // correctOptionIds — bỏ qua HẲN 2 ràng buộc "≥2 đáp án"/"phải chọn đáp án đúng" của nhánh dưới.
    if (type === 'ESSAY') {
      return { id: i + 1, text, type, options: [], correctOptionIds: [], points, imageUrl };
    }

    // IMAGE_DRAG_DROP (kéo thả hình) — mỗi đáp án BẮT BUỘC có ảnh riêng (options[].imageUrl, khác hẳn
    // imageUrl ở trên chỉ là ảnh minh hoạ ĐỀ BÀI), text chỉ còn là chú thích tuỳ chọn. Ngữ nghĩa chấm
    // điểm giống HỆT MULTI (khớp CHÍNH XÁC tập hợp, cho phép 1+ đáp án đúng) —
    // gradeTrainingTestSubmission() không cần đổi gì cho loại này (chỉ so id, không quan tâm option là
    // text hay ảnh).
    if (type === 'IMAGE_DRAG_DROP') {
      const optionsRaw = Array.isArray(q?.options) ? q.options : [];
      const dragOptions = optionsRaw
        .map(o => ({ text: String(o?.text || '').trim(), imageUrl: String(o?.imageUrl || '').trim() }))
        .filter(o => o.imageUrl);
      if (dragOptions.length < 2) throw new CreateError(400, `Câu hỏi số ${i + 1} cần ít nhất 2 đáp án (ảnh)`);
      if (dragOptions.length > 10) throw new CreateError(400, `Câu hỏi số ${i + 1} tối đa 10 đáp án`);
      dragOptions.forEach((o, oi) => assertUploadedFileUrl(o.imageUrl, `Ảnh đáp án số ${oi + 1} của câu hỏi số ${i + 1}`));
      const options = dragOptions.map((o, oi) => ({ id: oi + 1, text: o.text, imageUrl: o.imageUrl }));
      const correctOptionIds = Array.isArray(q?.correctOptionIds)
        ? [...new Set(q.correctOptionIds.map(Number))].filter(id => options.some(o => o.id === id))
        : [];
      if (!correctOptionIds.length) throw new CreateError(400, `Câu hỏi số ${i + 1} chưa chọn đáp án đúng`);
      return { id: i + 1, text, type, options, correctOptionIds, points, imageUrl };
    }

    // SINGLE/MULTI — GIỮ NGUYÊN VẸN logic gốc (không đổi 1 dòng nào so với trước Đợt 10).
    const optionTexts = Array.isArray(q?.options) ? q.options.map(o => String(o?.text ?? o ?? '').trim()).filter(Boolean) : [];
    if (optionTexts.length < 2) throw new CreateError(400, `Câu hỏi số ${i + 1} cần ít nhất 2 đáp án`);
    if (optionTexts.length > 10) throw new CreateError(400, `Câu hỏi số ${i + 1} tối đa 10 đáp án`);
    const options = optionTexts.map((t, oi) => ({ id: oi + 1, text: t }));
    const correctOptionIds = Array.isArray(q?.correctOptionIds)
      ? [...new Set(q.correctOptionIds.map(Number))].filter(id => options.some(o => o.id === id))
      : [];
    if (!correctOptionIds.length) throw new CreateError(400, `Câu hỏi số ${i + 1} chưa chọn đáp án đúng`);
    if (type === 'SINGLE' && correctOptionIds.length > 1) {
      throw new CreateError(400, `Câu hỏi số ${i + 1} là loại 1 đáp án đúng nhưng lại chọn nhiều hơn 1`);
    }
    return { id: i + 1, text, type, options, correctOptionIds, points, imageUrl };
  });
  payload.title = String(payload.title).trim();
  payload.category = payload.category ? String(payload.category).trim() : '';
  payload.questions = questions;
  // passScore ở đây CHỈ là gợi ý (autofill) cho ô Điểm Đạt Yêu Cầu khi chọn bài test lúc tạo/sửa
  // lớp học (xem applyTrainingClassTestDefaultPassScore() ở client) — KHÔNG được đọc khi chấm điểm,
  // trainingClasses.passScore vẫn là nguồn quyết định DUY NHẤT (xem gradeTrainingTestSubmission()).
  const suggestedPassScore = Number(payload.passScore);
  payload.passScore = Number.isFinite(suggestedPassScore) && suggestedPassScore > 0 && suggestedPassScore <= 100
    ? suggestedPassScore : null;

  // timeLimitMinutes (11/2026, theo yêu cầu người dùng — "set thời gian làm bài, vào bài sẽ tự đếm
  // ngược") — giới hạn TỔNG thời gian làm cả bài, CỘNG THÊM (không thay thế) cơ chế đếm-ngược-theo-câu
  // đã có sẵn ở cấp Lớp Học (trainingClasses.testSecondsPerQuestion, không đụng tới ở đây). 0 = không
  // giới hạn (mặc định, giữ nguyên hành vi cũ cho mọi bài test chưa từng đặt field này). Đồng hồ tổng này
  // CÙNG MỨC TIN CẬY client-only như đồng hồ theo-câu đã có từ trước — không có cơ chế xác thực phía
  // server nào khác ngoài mốc "start-test" đã có (evaluateTrainingTestTiming()).
  const timeLimitMinutes = Number(payload.timeLimitMinutes);
  payload.timeLimitMinutes = Number.isFinite(timeLimitMinutes) && timeLimitMinutes > 0 ? Math.floor(timeLimitMinutes) : 0;
}

// So sánh cấu trúc CHẤM ĐIỂM (không phải nội dung chữ) giữa bộ câu hỏi CŨ (đã lưu, đã có ≥1 bài nộp
// trainingTestSubmissions dựa vào) và bộ câu hỏi MỚI (vừa sửa) của 1 Bài Test — dùng ở
// editTrainingTest() (lib/recordActions.js) khi routes/records.js POST /trainingTests/:id/edit phát
// hiện bài test đã có bài nộp (10/2026, theo yêu cầu người dùng: "vẫn cho sửa dù đã có bài nộp, miễn là
// không đổi cấu trúc chấm điểm" — trước đây chặn cứng 409 MỌI lần sửa nếu đã có bài nộp, kể cả chỉ sửa
// lỗi chính tả).
//
// CHO PHÉP (không chặn): sửa nội dung chữ câu hỏi (text), nội dung chữ từng đáp án (options[].text),
// ảnh minh hoạ (imageUrl của câu hỏi lẫn options[].imageUrl ở loại IMAGE_DRAG_DROP) — các thay đổi này
// KHÔNG ảnh hưởng tới cách tính điểm (gradeTrainingTestSubmission() chỉ so id/points/correctOptionIds).
// CHẶN (409): đổi số lượng câu hỏi (thêm/bớt), hoặc với BẤT KỲ câu nào — đổi type/points/số lượng đáp
// án (options.length)/tập hợp đáp án đúng (correctOptionIds) — mọi thay đổi này làm sai lệch điểm ĐÃ
// CHẤM của các bài nộp cũ (score được server tính CỐ ĐỊNH lúc nộp bài, không tự tính lại khi sửa bài
// test sau đó, xem applyAutoGradedTestResult()).
//
// LƯU Ý: cả oldQuestions lẫn newQuestions truyền vào đây đều đã qua normalizeTrainingTestFields() (id
// của câu hỏi/đáp án luôn gán lại TUẦN TỰ theo đúng thứ tự trong mảng, xem hàm đó) — nên so theo INDEX
// (vị trí trong mảng) là ĐÚNG và ĐỦ, không cần so theo id (id chỉ là số thứ tự, đổi thứ tự đáp án tức là
// đổi luôn id — cũng đã bị chặn qua so sánh correctOptionIds theo vị trí ở dưới).
function assertTrainingTestGradingStructureUnchanged(oldQuestions, newQuestions) {
  const oldQs = Array.isArray(oldQuestions) ? oldQuestions : [];
  const newQs = Array.isArray(newQuestions) ? newQuestions : [];
  const CONFLICT = 'không thể sửa vì bài test này đã có bài nộp — thay đổi này sẽ làm sai lệch điểm đã chấm của các bài nộp cũ. Chỉ có thể sửa nội dung chữ câu hỏi/đáp án hoặc ảnh minh hoạ.';
  if (oldQs.length !== newQs.length) {
    throw new CreateError(409, `Không thể đổi số lượng câu hỏi (từ ${oldQs.length} thành ${newQs.length}) — ${CONFLICT}`);
  }
  for (let i = 0; i < oldQs.length; i++) {
    const oq = oldQs[i] || {};
    const nq = newQs[i] || {};
    const label = `Câu hỏi số ${i + 1}`;
    if (oq.type !== nq.type) throw new CreateError(409, `${label} đã đổi loại câu hỏi — ${CONFLICT}`);
    if (Number(oq.points) !== Number(nq.points)) throw new CreateError(409, `${label} đã đổi điểm số — ${CONFLICT}`);
    const oldOptCount = Array.isArray(oq.options) ? oq.options.length : 0;
    const newOptCount = Array.isArray(nq.options) ? nq.options.length : 0;
    if (oldOptCount !== newOptCount) throw new CreateError(409, `${label} đã đổi số lượng đáp án — ${CONFLICT}`);
    const oldCorrect = (Array.isArray(oq.correctOptionIds) ? oq.correctOptionIds : []).map(Number).sort((a, b) => a - b);
    const newCorrect = (Array.isArray(nq.correctOptionIds) ? nq.correctOptionIds : []).map(Number).sort((a, b) => a - b);
    const sameCorrect = oldCorrect.length === newCorrect.length && oldCorrect.every((id, idx) => id === newCorrect[idx]);
    if (!sameCorrect) throw new CreateError(409, `${label} đã đổi đáp án đúng — ${CONFLICT}`);
  }
}

function normalizeTrainingPlanFields(payload, appData) {
  const month = String(payload.month || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new CreateError(400, 'Tháng kế hoạch không hợp lệ (định dạng YYYY-MM, vd 2026-09)');
  }
  payload.month = month;

  const courseId = (payload.courseId === '' || payload.courseId == null) ? null : Number(payload.courseId);
  if (courseId != null) {
    const courses = appData?.trainingCourses || [];
    if (!Number.isFinite(courseId) || !courses.some(c => c.id === courseId)) {
      throw new CreateError(400, 'Chương trình được chọn không hợp lệ');
    }
  }
  payload.courseId = courseId;

  // category (11/2026, theo yêu cầu người dùng — "Loại Đào Tạo" ở form Lập Kế Hoạch, lọc riêng Chương
  // Trình hiển thị phía client, xem filterTrainingPlanCourseOptions() ở module-internalcomms-daotao.js):
  // tuỳ chọn, nếu có PHẢI khớp 1 phần tử trong appData.trainingCategories. CỐ Ý KHÔNG ép category phải
  // khớp với category của courseId đã chọn — 2 field độc lập, category chỉ là tiện ích lọc UI, không phải
  // ràng buộc toàn vẹn dữ liệu.
  const category = payload.category ? String(payload.category).trim() : '';
  if (category && !(appData?.trainingCategories || []).includes(category)) {
    throw new CreateError(400, `Loại đào tạo không hợp lệ: ${category}`);
  }
  payload.category = category;

  // targetDept: nhập TỰ DO, KHÔNG còn bắt buộc khớp đúng Danh Mục Phòng Ban/Siêu Thị (11/2026, theo yêu
  // cầu người dùng — ô "Đơn Vị (tuỳ chọn)" vốn đã là ô gõ-tự-do trên giao diện (tpTargetDept, searchable
  // picker chỉ GỢI Ý, không ép chọn), nhưng server trước đây vẫn chặn cứng nếu gõ khác đúng 1 tên có sẵn
  // trong danh mục, báo "Đơn vị không hợp lệ" — mâu thuẫn với giao diện cho gõ tự do. Đánh đổi đã người
  // dùng xác nhận: thống kê "thực tế" (getTrainingPlanActualStats(), đối chiếu targetDept với
  // trainingRegistrations.dept của người đăng ký — luôn là tên THẬT trong danh mục) sẽ không tự khớp
  // được cho các dòng dùng tên KHÔNG đúng y hệt danh mục; dòng dùng đúng tên trong danh mục vẫn khớp bình
  // thường như cũ. Giữ nguyên trim + giới hạn độ dài (cùng khuôn `audience` ngay dưới) để tránh dữ liệu
  // rác quá dài, không giới hạn nội dung.
  payload.targetDept = payload.targetDept ? String(payload.targetDept).trim().slice(0, 200) : '';

  payload.audience = payload.audience ? String(payload.audience).trim().slice(0, 300) : '';

  const toNonNegInt = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
  const toNonNegNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  payload.plannedClasses = toNonNegInt(payload.plannedClasses);
  payload.plannedTrainees = toNonNegInt(payload.plannedTrainees);
  payload.plannedHours = toNonNegNum(payload.plannedHours);

  // Ghi Nhận Thực Tế (10/2026, theo yêu cầu BP Đào Tạo) — 6 field điền TAY sau khi đã tổ chức đào tạo,
  // thuần ghi chú bổ sung, KHÔNG đối chiếu/thay thế actualClasses/actualTrainees/actualHours (vẫn tính
  // SỐNG từ trainingClasses/trainingRegistrations như cũ, xem getTrainingPlanActualStats() ở
  // module-internalcomms-daotao.js). instructorRating để null (không phải 0) khi bỏ trống — phân biệt
  // "chưa chấm điểm" với "chấm 0 điểm" khi tính điểm trung bình ở breakdown Theo Giảng Viên.
  payload.instructor = payload.instructor ? String(payload.instructor).trim().slice(0, 200) : '';
  payload.jobTitle = payload.jobTitle ? String(payload.jobTitle).trim().slice(0, 150) : '';
  // actualTrainingDateFrom/actualTrainingDateTo (11/2026, theo yêu cầu người dùng — khoảng Từ-Đến CÓ GIỜ,
  // thay cho actualTrainingDate cũ chỉ 1 ngày không giờ) — THUẦN ghi chú bổ sung như actualDuration cạnh
  // đó, không validate format chặt (client gửi "YYYY-MM-DDTHH:mm" từ input datetime-local, nhưng đây chỉ
  // là ghi chú hiển thị, không dùng để tính toán gì). Bản ghi CŨ (actualTrainingDate) KHÔNG bị đụng tới ở
  // đây — field đó không còn trong TRAINING_PLAN_EDITABLE_FIELDS (lib/recordActions.js) nên tự nhiên giữ
  // nguyên trên các bản ghi cũ, client tự fallback hiển thị (xem openEditTrainingPlan()).
  payload.actualTrainingDateFrom = payload.actualTrainingDateFrom ? String(payload.actualTrainingDateFrom).trim().slice(0, 20) : '';
  payload.actualTrainingDateTo = payload.actualTrainingDateTo ? String(payload.actualTrainingDateTo).trim().slice(0, 20) : '';
  payload.actualDuration = payload.actualDuration ? String(payload.actualDuration).trim().slice(0, 100) : '';
  payload.actualParticipants = toNonNegInt(payload.actualParticipants);
  if (payload.instructorRating === '' || payload.instructorRating == null) {
    payload.instructorRating = null;
  } else {
    const rating = Number(payload.instructorRating);
    payload.instructorRating = Number.isFinite(rating) ? Math.max(0, Math.min(10, Math.round(rating * 10) / 10)) : null;
  }
}

// Khoá so trùng 1 dòng Kế Hoạch Đào Tạo = Tháng + Chương Trình + Đơn Vị — CÙNG ý nghĩa nghiệp vụ với
// planItemDedupKey() ở lib/trainingPlanImport.js (đường nhập Excel/CSV), chỉ khác ở chỗ so theo courseId
// thay vì tên chương trình dạng chữ (nhập tay luôn chọn từ danh mục nên có id chính xác, không cần khớp
// mờ theo tên). Trả null khi thiếu dữ liệu để so (không có courseId) -> KHÔNG đánh dấu trùng, đúng tinh
// thần "thiếu dữ liệu thì bỏ qua" của existingPlanKeys() bên đường Excel.
function trainingPlanDedupKey(plan) {
  if (!plan || plan.courseId == null) return null;
  return normalizeDedupKey(plan.month, `#${plan.courseId}`, plan.targetDept);
}

// Chuẩn hoá + kiểm tra các field NỘI DUNG (tiêu đề/mô tả/yêu cầu/địa điểm/liên hệ/đơn vị/banner) của
// 1 tin Tuyển Dụng (recruitmentJobs) — dùng CHUNG cho cả TẠO (extraValidate ở trên) LẪN SỬA
// (editRecruitmentJob(), lib/recordActions.js, thêm 10/2026 — trước đây tin đã đăng KHÔNG sửa được nội
// dung, gõ sai phải xoá đăng lại, mất hết lượt giới thiệu ứng viên đã có ở recruitmentReferrals vì
// xoá-tạo-lại đổi id mới) — CỐ Ý KHÔNG đụng tới status/filledBy/filledByName/filledAt (trạng thái quy
// trình, chỉ set lúc TẠO/qua confirmRecruitmentJobFilled(), không phải field nội dung được sửa tay).
function normalizeRecruitmentJobFields(payload, appData) {
  if (!payload.title || !String(payload.title).trim()) throw new CreateError(400, 'Thiếu tên vị trí tuyển dụng');
  if (!payload.description || !String(payload.description).trim()) throw new CreateError(400, 'Thiếu mô tả công việc');
  if (!payload.contactInfo || !String(payload.contactInfo).trim()) throw new CreateError(400, 'Thiếu thông tin liên hệ');
  payload.title = String(payload.title).trim();
  payload.description = String(payload.description).trim();
  payload.requirements = payload.requirements ? String(payload.requirements).trim() : '';
  payload.location = payload.location ? String(payload.location).trim() : '';
  payload.contactInfo = String(payload.contactInfo).trim();
  payload.slots = Number(payload.slots) > 0 ? Math.floor(Number(payload.slots)) : 0;
  payload.deadline = payload.deadline || '';
  payload.month = payload.month ? String(payload.month).trim() : '';
  const hiringDept = payload.hiringDept ? String(payload.hiringDept).trim() : '';
  if (hiringDept) {
    const validDepts = new Set([...(appData?.depts || []), ...(appData?.stores || [])]);
    if (!validDepts.has(hiringDept)) throw new CreateError(400, `Đơn vị/Siêu thị không hợp lệ: ${hiringDept}`);
  }
  payload.hiringDept = hiringDept;
  payload.bannerUrl = payload.bannerUrl ? String(payload.bannerUrl).trim() : '';
  assertUploadedFileUrl(payload.bannerUrl, 'Ảnh banner tin tuyển dụng');
  payload.bannerFileName = payload.bannerFileName ? String(payload.bannerFileName).trim() : '';
  // Thu Nhập (9/2026) — văn bản tự do (VD "8-10 triệu", "Thoả thuận"), tuỳ chọn, trần 200 ký tự.
  payload.income = payload.income ? String(payload.income).trim().slice(0, 200) : '';
  // Thời Gian Làm Việc (10/2026, theo yêu cầu người dùng) — cùng khuôn income: văn bản tự do (VD
  // "Toàn thời gian", "Bán thời gian, ca sáng"), tuỳ chọn, trần 200 ký tự.
  payload.workTime = payload.workTime ? String(payload.workTime).trim().slice(0, 200) : '';
}

// Chuẩn hoá + kiểm tra các field của 1 Lộ Trình Thăng Tiến (careerPaths) — dùng CHUNG cho cả TẠO
// (extraValidate ở trên) LẪN SỬA (editCareerPath(), lib/recordActions.js, thêm 10/2026 — trước đây
// màn này CHỈ có Xoá, gõ sai tên/cấp bậc/chương trình bắt buộc phải xoá tạo lại từ đầu, mất luôn xác
// nhận tiến độ nhân viên đã có ở careerPathConfirmations vì xoá-tạo-lại luôn đổi id mới), cùng lý do
// tách riêng như normalizeOnboardingPathFields ngay dưới.
function normalizeCareerPathFields(payload, appData) {
  if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên lộ trình thăng tiến');
  payload.name = String(payload.name).trim();
  const courses = appData?.trainingCourses || [];
  const rawStages = Array.isArray(payload.stages) ? payload.stages : [];
  if (!rawStages.length) throw new CreateError(400, 'Vui lòng thêm ít nhất 1 cấp bậc cho lộ trình thăng tiến');
  payload.stages = rawStages.map((s, i) => {
    const name = String(s?.name || '').trim();
    if (!name) throw new CreateError(400, `Cấp bậc thứ ${i + 1} thiếu tên`);
    const requiredCourseIds = Array.isArray(s?.requiredCourseIds)
      ? [...new Set(s.requiredCourseIds.map(Number))].filter(Number.isFinite) : [];
    if (!requiredCourseIds.length) throw new CreateError(400, `Cấp bậc "${name}" cần chọn ít nhất 1 chương trình bắt buộc`);
    const invalid = requiredCourseIds.filter(id => !courses.some(c => c.id === id));
    if (invalid.length) throw new CreateError(400, `Cấp bậc "${name}" có chương trình được chọn không hợp lệ`);
    return { name, requiredCourseIds };
  });
  delete payload.requiredClassIds; // field cũ đã bỏ hẳn, không giữ tương thích ngược
}

// Chuẩn hoá + kiểm tra các field của 1 Lộ Trình Đào Tạo Tân Binh (onboardingPaths) — dùng CHUNG cho cả
// TẠO (extraValidate ở trên) LẪN SỬA (editOnboardingPath(), lib/recordActions.js), cùng lý do tách riêng
// như normalizeTrainingPlanFields ở trên.
// LỖI ĐÃ VÁ (10/2026, phản ánh người dùng): Giai đoạn 1/2 trước đây bắt buộc chọn "Chương Trình"
// (trainingCourses — dùng CHUNG với Kế Hoạch Đào Tạo/Lớp Học/Lộ Trình Thăng Tiến), nhưng danh mục
// Chương Trình bị "Nhập Kế Hoạch Đào Tạo từ Excel" tự đẩy thêm rất nhiều dòng (category "Nhập từ
// Excel") vào, khiến ô chọn của Lộ Trình Tân Binh ngập tràn lựa chọn không liên quan. Đã bỏ hẳn tham
// chiếu courseId — Giai đoạn 1/2 giờ là NỘI DUNG NHẬP TAY (stage1Criteria/stage2Criteria, cùng khuôn
// stage3Criteria vốn đã luôn là nhập tay), không còn gắn gì với danh mục Chương Trình nữa.
//
// Đợt sau (10/2026, theo yêu cầu người dùng): thêm LẠI 2 tham chiếu TUỲ CHỌN hoàn toàn khác bản chất với
// courseId đã bỏ ở trên, không lặp lại lỗi cũ:
// - stage1DocIds/stage2DocIds: trỏ vào trainingDocuments (Kho Tài Liệu Đào Tạo) — collection này KHÔNG
//   có đường nhập Excel hàng loạt nào (chỉ "Nhập Kế Hoạch Đào Tạo từ Excel" đẩy rác vào trainingCourses,
//   xem lịch sử ở trên), nên an toàn để tham chiếu. Thuần ĐÍNH KÈM tham khảo — không ảnh hưởng gì tới
//   điều kiện "Xác Nhận" GĐ1/GĐ2 (vẫn Nhân Sự tự quyết định thủ công như cũ).
// - linkedClassId: trỏ vào 1 trainingClasses CÓ THẬT (không phải danh mục trainingCourses) — CHỈ dùng để
//   hiển thị THAM KHẢO kết quả thi thật của nhân viên ở lớp đó cho Giai đoạn 1
//   (onboardingLinkedClassResultHintHTML(), module-internalcomms-daotao.js), KHÔNG tự động tính "Đạt",
//   KHÔNG bắt buộc chọn, KHÔNG ràng buộc điều kiện Xác Nhận.
function normalizeOnboardingPathFields(payload, appData) {
  if (!payload.name || !String(payload.name).trim()) throw new CreateError(400, 'Thiếu tên lộ trình đào tạo tân binh');
  payload.name = String(payload.name).trim();

  const toCriteria = (raw, label) => {
    const text = raw ? String(raw).trim().slice(0, 3000) : '';
    if (!text) throw new CreateError(400, `Vui lòng nhập nội dung bắt buộc cho ${label}`);
    return text;
  };
  payload.stage1Criteria = toCriteria(payload.stage1Criteria, 'Giai đoạn 1');
  payload.stage2Criteria = toCriteria(payload.stage2Criteria, 'Giai đoạn 2');

  payload.stage3Criteria = payload.stage3Criteria ? String(payload.stage3Criteria).trim().slice(0, 3000) : '';

  const docs = appData?.trainingDocuments || [];
  const toDocIds = (raw) => {
    const ids = Array.isArray(raw) ? [...new Set(raw.map(Number))].filter(Number.isFinite) : [];
    return ids.filter(id => docs.some(d => d.id === id));
  };
  payload.stage1DocIds = toDocIds(payload.stage1DocIds);
  payload.stage2DocIds = toDocIds(payload.stage2DocIds);

  const classes = appData?.trainingClasses || [];
  const linkedClassId = (payload.linkedClassId === '' || payload.linkedClassId == null) ? null : Number(payload.linkedClassId);
  payload.linkedClassId = (linkedClassId != null && classes.some(c => c.id === linkedClassId)) ? linkedClassId : null;

  delete payload.stage1RequiredCourseIds; delete payload.stage2RequiredCourseIds;
  delete payload.stage1DocumentIds; delete payload.test1Id; delete payload.test2Id;
  delete payload.stage2DocumentIds;
}

// budgetLines (Ngân Sách 2.0) — "Danh Mục" (item_category, phân loại THEO ĐỐI TƯỢNG CHI, tách biệt hẳn
// budgetType/OPEX-CAPEX vốn là phân loại kế toán) — đúng 4 giá trị theo tài liệu gốc, KHÔNG cấu hình
// được thêm/bớt qua admin (khác budgetTemplates cũ đã bỏ hẳn ở thiết kế mới).
const BUDGET_LINE_ITEM_CATEGORIES = ['SOFTWARE', 'HARDWARE', 'SERVICE', 'SYSTEM'];

// Chuẩn hoá + kiểm tra các field "lõi" (số liệu + phân loại) của 1 dòng budgetLines — DÙNG CHUNG cho
// tạo mới (extraValidate budgetLines ở trên, cả 2 stage PROPOSED/APPROVED) LẪN thêm/sửa mục con Sử
// Dụng (addBudgetLineChild()/updateBudgetLineChild(), lib/recordActions.js) — quantity/unitPrice/
// vatPercent/totalAmount/budgetType/itemCategory/budgetYear/budgetMonth luôn cùng 1 luật bất kể giai
// đoạn nào. LƯU Ý: content/description/itemCategory trả về từ đây là giá trị NGƯỜI DÙNG vừa nhập — ở
// nhánh mục con Sử Dụng (content/description/itemCategory phải KHOÁ CỨNG theo dòng cha), caller phải tự
// ghi đè lại 3 field đó SAU KHI gọi hàm này, không được tin nguyên trạng trả về.
function normalizeBudgetLineCoreFields(payload) {
  const content = String(payload.content || '').trim();
  if (!content) throw new CreateError(400, 'Thiếu nội dung');
  payload.content = content.slice(0, 300);
  payload.description = String(payload.description || '').trim().slice(0, 1000);

  const quantity = Number(payload.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new CreateError(400, 'Số lượng không hợp lệ');
  payload.quantity = quantity;

  const unitPrice = Number(payload.unitPrice);
  if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new CreateError(400, 'Đơn giá không hợp lệ');
  payload.unitPrice = unitPrice;

  const vatPercent = (payload.vatPercent === '' || payload.vatPercent == null) ? 0 : Number(payload.vatPercent);
  if (!Number.isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) throw new CreateError(400, 'VAT không hợp lệ');
  payload.vatPercent = vatPercent;
  payload.totalAmount = Math.round(quantity * unitPrice * (1 + vatPercent / 100));

  if (!['OPEX', 'CAPEX'].includes(payload.budgetType)) throw new CreateError(400, 'Loại ngân sách không hợp lệ');
  if (!BUDGET_LINE_ITEM_CATEGORIES.includes(payload.itemCategory)) throw new CreateError(400, 'Danh mục không hợp lệ');

  const budgetYear = Number(payload.budgetYear);
  const budgetMonth = Number(payload.budgetMonth);
  if (!Number.isFinite(budgetYear) || budgetYear < 2000 || budgetYear > 2100) throw new CreateError(400, 'Năm ngân sách không hợp lệ');
  if (!Number.isFinite(budgetMonth) || budgetMonth < 1 || budgetMonth > 12) throw new CreateError(400, 'Tháng ngân sách không hợp lệ');
  payload.budgetYear = budgetYear;
  payload.budgetMonth = budgetMonth;

  payload.note = String(payload.note || '').trim().slice(0, 500);
}

module.exports = {
  CREATE_MODULE_CONFIGS, CreateError, validateAndPrepareCreate, scopeAllows, findMeetingConflict,
  validateRequiredCustomData,
  // Export cho lib/recordActions.js editInternalPost() — sửa bài cũng nhận lại attachment từ client nên
  // phải kiểm tra ĐÚNG luật như lúc tạo, nếu không lỗ hổng scheme "javascript:" chỉ bị vá 1 nửa.
  UPLOADED_FILE_URL_RE, UPLOADED_FILE_URL_MAX_LEN, assertUploadedFileUrl, assertUploadedFileUrlList,
  // Export cho lib/recordActions.js editInternalPost() — kiểm lại quyền đăng theo TỪNG type khi sửa bài
  // chuyển sang APPROVED, xem giải thích ở phát hiện #13 ngay phía trên hàm này.
  canCreateInternalPostType,
  // Export cho editInternalPost() (lib/recordActions.js) + test — nội dung HTML (sanitize) + ảnh/video bài viết.
  normalizeInternalPostContent, normalizeInternalPostMedia, sanitizeInternalPostHtml, normalizeMeetingMinutesContent,
  // Export cho editInternalPost() (lib/recordActions.js) — chặn ảnh-only NEWS/SHARE dựa vào ĐUÔI FILE
  // THẬT trong fileUrl (đã qua verifyFileSignature() lúc upload), không tin fileType client tự khai —
  // xem chú thích đầy đủ ở định nghĩa hàm, "Việc E" (v24.79) + rà soát v24.74→v24.81 (11/2026, mức Cao).
  isInternalPostImageAttachmentUrl,
  INTERNAL_POST_MAX_IMAGES, INTERNAL_POST_MAX_VIDEOS, INTERNAL_POST_CONTENT_MAX_LEN,
  OFFICE_SUBTYPE_TO_PERM_FLAG, normalizeReportEntryPayload,
  buildEffectiveContractApprovalWorkflowServer,
  // Export thêm cho lib/recordActions.js editSubmissionDraft() (nút "Bổ Sung" -> sửa lại + gửi lại tờ
  // trình) — cần dựng lại effectiveSteps/effectiveApprovers giống hệt lúc TẠO khi người trình đổi loại/
  // phòng ban/lớp phê duyệt bổ sung trong lúc sửa. CONTRACT_APPROVAL_LAYERS/LEVELS/RULES +
  // SUBMISSION_APPROVAL_LEVELS hardcode cũ đã bỏ hẳn (đợt "Nhóm Phê Duyệt Trình tự cấu hình" 10/2026) —
  // danh sách nhóm/cấp giờ nằm trong AppData (submissionApprovalGroups/Levels,
  // contractApprovalGroups/Levels), không còn hằng số nào để export nữa. resolveApprovalLevelRule cũng
  // export sẵn phòng khi module khác cần tra lại luật visible/locked của 1 cấp mà không muốn tự dựng cả
  // effective workflow.
  buildEffectiveSubmissionWorkflowServer, resolveApprovalLevelRule,
  // Export cho tích hợp "Nhóm Phê Duyệt Cuối" (10/2026) ở extraValidate() của 7 collection (docs/carRegs/
  // officeReqs/vppRegistrations/paymentRequests/itPriceApprovals/operationOrders) — xem defaults.js
  // extraApprovalGroups/extraApprovalLevels + appendExtraApprovalLayers() ở lib/workflowEngine.js.
  prepareExtraApprovalSelectionForCreate,
  // Export cho submitPriceSupplementFile() (lib/recordActions.js) — nhánh "sửa lại TOÀN BỘ thông tin
  // khi phản hồi Yêu Cầu Bổ Sung" (11/2026) dùng CHUNG đúng 1 hàm với itPriceApprovals.extraValidate()
  // ở trên, xem chú thích đầy đủ tại định nghĩa hàm.
  validateItPriceCoreFields,
  // Export cho editSubmissionDraft() (lib/recordActions.js) — nhánh SỬA NHÁP phải áp ĐÚNG luật
  // type/priority/title/content như nhánh TẠO, xem normalizeSubmissionCoreFields() ở đầu file.
  normalizeSubmissionCoreFields, SUBMISSION_TITLE_MAX, SUBMISSION_CONTENT_MAX,
  // Export cho routes/data.js POST /api/data/:key — chặn TGĐ >1 người khi admin lưu mục 11/14.
  assertApprovalGroupsSingleApproverCaps,
  // Export cho routes/data.js POST /api/data/:key — "Việc C" (11/2026): chặn thêm MỚI thành viên nhóm
  // phê duyệt chưa có quyền canBeApprover (grandfather thành viên cũ, xem chú thích đầy đủ ở hàm).
  assertApprovalGroupsMembersCanBeApprover,
  // Export cho routes/data.js POST /api/data/:key — chặn xoá builtin/đang-dùng của positionTypes qua
  // route generic (re-audit lần 5, mức TB).
  assertPositionTypesSafeToSave, assertShiftTemplatesSafeToSave,
  // Export cho routes/data.js POST /api/data/:key — chặn xoá mã hệ thống/loại đang dùng của
  // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình).
  assertLaborContractTypesSafeToSave,
  // Export cho routes/data.js POST /api/data/:key — chặn ghi cấu hình chu kỳ gửi báo cáo Ngưỡng Tồn sai
  // hình dạng (Kiểm Soát Hàng Hóa, thiết kế lại 11/2026).
  assertShelfThresholdDigestScheduleSafeToSave,
  // Export cho routes/data.js POST /api/data/:key — chặn ghi cấu hình chu kỳ gửi báo cáo Đối Chiếu sai
  // hình dạng (Kiểm Soát Hàng Hóa, 11/2026).
  assertShelfReconDigestScheduleSafeToSave,
  // Export cho routes/data.js POST /api/data/:key — chặn ghi đè 1 danh mục mảng chuỗi phẳng đang có dữ
  // liệu xuống còn rỗng hoàn toàn (11/2026, nguyên nhân thật gây mất dữ liệu employmentTypes/workSchedules).
  assertSimpleArrayCatalogNotBlindlyEmptied,
  sanitizeUniformItems,
  BUDGET_TYPE_OPTIONS, BUDGET_FIELD_TYPES, sanitizeBudgetLines, getBudgetTemplateCustomFields, sanitizeBudgetCustomFields,
  resolveTrainingInstructorUsername, normalizeInviteList, INVITE_LIST_MAX,
  resolveOperationPersonInChargeUsername,
  canManageOperationRecord,
  normalizeTrainingCourseFields,
  normalizeTrainingTestFields,
  assertTrainingTestGradingStructureUnchanged,
  normalizeTrainingPlanFields,
  normalizeOnboardingPathFields,
  normalizeCareerPathFields,
  normalizeRecruitmentJobFields,
  isValidYoutubeUrl,
  // Export cho lib/recordActions.js editTrainingDocument() — tính lại thumbnailUrl khi admin sửa sang 1
  // videoUrl khác, cùng cách tự sinh (không tin client) với lúc tạo (trainingDocuments.extraValidate ở trên).
  extractYoutubeVideoIdForThumbnail,
  HR_ONBOARDING_STAGES, HR_OFFBOARDING_STAGES, HR_TASK_DEPARTMENTS,
  BUDGET_LINE_ITEM_CATEGORIES, normalizeBudgetLineCoreFields
};
