// public/js/module-checklist.js — Module TOP-LEVEL "Checklist Đánh Giá Siêu Thị" (xem lib/checklist.js
// phía server cho toàn bộ thiết kế + lý do kiến trúc JSON-blob/phân quyền phẳng). File này KHÔNG đọc DB
// trực tiếp gì ngoài DB.checklistTemplates/DB.checklistSubmissions/DB.stores/currentUser (đã nạp sẵn qua
// GET /api/data, đã được lọc đúng phạm vi ở server — xem lib/recordViewScope.js).
//
// 11/2026 LÀM GỌN (yêu cầu người dùng): sub-tab "Cấu Hình" đã dời HẲN sang Hệ Thống > ⚙️ Cấu Hình Nghiệp
// Vụ > ✅ Cấu Hình Checklist (CHỈ admin — xem public/js/module-admin-checklistconfig.js). Module này giờ
// CHỈ còn 3 tab: Thực Hiện (checklistExecute cho "Checklist Thường"/STORE_SELF, checklistAtvstpExecute
// cho ATVSTP/CONTROL_AUDIT) / Kết Quả & Phản Hồi (nhân viên siêu thị) / Báo Cáo (checklistReportView +
// checklistAtvstpReportView, RIÊNG cho module này — KHÔNG liên quan module "Báo Cáo" tổng hợp).

let checklistActiveSubTab = 'EXECUTE';
// checklistBuilderQuestions/checklistBuilderEditingId/checklistBuilderKind/checklistBuilderCategories
// (state soạn mẫu) đã DỜI sang module-admin-checklistconfig.js cùng toàn bộ sub-tab Cấu Hình (11/2026).
let checklistActiveSubmission = null; // bản ghi checklistSubmissions đang mở để làm bài
let checklistActiveTemplateForSubmission = null;
let checklistReportFilteredRows = [];
// checklistReviewMode (11/2026, theo yêu cầu người dùng "trước khi ấn kết thúc thì có nút cho phép người
// thực hiện checklist review lại từ trên xuống dưới... và có thể sửa trong lúc review") — bật khi bấm
// "📋 Xem Lại Toàn Bộ Trước Khi Nộp", render LẠI ĐÚNG form làm bài hiện có (không tách màn riêng, không
// lặp code) nhưng thêm banner tóm tắt ở đầu + đổi bộ nút cuối trang, xem renderChecklistSubmissionForm()/
// renderChecklistDeductionSubmissionForm(). Luôn reset về false mỗi khi mở/đóng 1 bài làm khác.
let checklistReviewMode = false;

function setChecklistSubTab(tab) {
  checklistActiveSubTab = tab;
  ['EXECUTE', 'RESULT', 'REPORT'].forEach(t => {
    document.getElementById(`checklistSub${t.charAt(0) + t.slice(1).toLowerCase()}`).classList.toggle('hidden', t !== tab);
    const btn = document.getElementById(`btnChecklistSub${t.charAt(0) + t.slice(1).toLowerCase()}`);
    if (btn) {
      btn.classList.toggle('bg-rose-700', t === tab);
      btn.classList.toggle('text-white', t === tab);
      btn.classList.toggle('bg-gray-200', t !== tab);
      btn.classList.toggle('text-gray-700', t !== tab);
    }
  });
  if (tab === 'EXECUTE') renderChecklistExecuteTab();
  else if (tab === 'RESULT') renderChecklistResultTab();
  else if (tab === 'REPORT') renderChecklistReportTab();
}

// Ẩn/hiện 3 nút tab theo đúng quyền — gọi mỗi lần vào module (switchTab('checklist')) và sau khi
// finishLogin() đã có currentUser đầy đủ. 11/2026: bỏ hẳn tab "Cấu Hình" (dời sang Hệ Thống, CHỈ admin).
function updateChecklistSubTabVisibility() {
  const canReport = canViewChecklistReportsClient(currentUser) && hasModuleAccess(currentUser, 'checklistReport');
  const canExecute = (canExecuteChecklistGeneralClient(currentUser) || canExecuteChecklistAtvstpClient(currentUser)) && hasModuleAccess(currentUser, 'checklistExecute');
  // LỖI ĐÃ VÁ (12/2026, theo yêu cầu người dùng "người làm checklist có tự xem lại được checklist của
  // mình hay không"): trước đây CHỈ hiện tab cho `posType==='STORE'` (nhân viên gắn siêu thị) — người
  // thực hiện "Checklist An Toàn Thực Phẩm" (CONTROL_AUDIT, thường là nhân viên Kiểm Soát/HO, KHÔNG gắn
  // posType STORE) hay người thực hiện "Checklist Thường" theo phạm vi HO (checklistExecuteScope) KHÔNG
  // BAO GIỜ thấy tab này dù server đã luôn cho tự xem bài mình nộp (canViewChecklistSubmission(),
  // lib/recordViewScope.js). Nay OR thêm điều kiện "có quyền THỰC HIỆN checklist nào đó" — giữ nguyên
  // nhánh posType STORE cũ (GĐ/NV siêu thị vẫn xem được bài đồng nghiệp làm tại siêu thị mình, không chỉ
  // bài tự mình làm).
  const canSeeResult = (canExecuteChecklistGeneralClient(currentUser) || canExecuteChecklistAtvstpClient(currentUser) || (currentUser?.posType === 'STORE' && !!currentUser?.dept)) && hasModuleAccess(currentUser, 'checklistResult');
  document.getElementById('btnChecklistSubExecute').classList.toggle('hidden', !canExecute);
  document.getElementById('btnChecklistSubResult').classList.toggle('hidden', !canSeeResult);
  document.getElementById('btnChecklistSubReport').classList.toggle('hidden', !canReport);
  // Vào lần đầu — tự chọn tab đầu tiên người này thực sự thấy được, tránh dừng ở tab bị ẩn.
  const order = [['EXECUTE', canExecute], ['RESULT', canSeeResult], ['REPORT', canReport]];
  if (!order.some(([t]) => t === checklistActiveSubTab) || !order.find(([t]) => t === checklistActiveSubTab)?.[1]) {
    const first = order.find(([, allowed]) => allowed);
    if (first) setChecklistSubTab(first[0]);
  } else {
    setChecklistSubTab(checklistActiveSubTab);
  }
}
// hasExplicitChecklistExecuteClient()/hasExplicitChecklistAtvstpExecuteClient() — KHÁC
// canExecuteChecklistGeneralClient()/canExecuteChecklistAtvstpClient() (core.js): 2 hàm đó tự động coi
// admin có quyền (đúng cho việc ẩn/hiện CẢ tab "Thực Hiện" — admin luôn vào được để test mọi mẫu). 2 hàm
// này CHỈ tính quyền TƯỜNG MINH (bỏ qua bypass admin) — dùng riêng để quyết định hiện khối "thật" (dữ
// liệu/phạm vi thật của người dùng) hay dồn vào khối "🧪 Test" bên dưới (renderChecklistExecuteTab()) —
// theo đúng yêu cầu người dùng đã chốt từ 9/2026: "ai có quyền mới là thực hiện", admin không tự nhiên
// được tính là người có quyền thật chỉ vì có cờ admin.
function hasExplicitChecklistExecuteClient(user) {
  return !!user?.perms?.checklistExecute;
}
function hasExplicitChecklistAtvstpExecuteClient(user) {
  return !!user?.perms?.checklistAtvstpExecute;
}

// Gọi 1 route POST tuỳ ý của routes/checklist.js (KHÔNG theo khuôn /api/workflow/<module>/<id>/<action>
// của callWorkflowAction() — tên hàm chỉ mượn quy ước "gọi API, ném lỗi có message" cho gọn, không liên
// quan gì tới workflowEngine.js).
async function callWorkflowStyleAction(path, payload) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}) });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body;
}

function checklistApplySubmissionUpdate(item) {
  DB.checklistSubmissions = DB.checklistSubmissions || [];
  const idx = DB.checklistSubmissions.findIndex(s => s.id === item.id);
  if (idx >= 0) DB.checklistSubmissions[idx] = item; else DB.checklistSubmissions.unshift(item);
}

// ===================== Sub-tab: Thực Hiện =====================
// hasHomeStoreClient() — mirror ĐÚNG hasHomeStore() ở lib/checklist.js.
function hasHomeStoreClient(user) {
  return !!(user && user.posType === 'STORE' && user.dept);
}
// Bài VSATTP để nháp từ 2 ngày trở lên: hiện số ngày để người đánh giá thấy ngay (v33.36).
function checklistDraftAge(s) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s.startedAt || s.createdAt || ''); if (!m) return '';
  const now = new Date(), days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(+m[3], m[2] - 1, +m[1])) / 86400000);
  return days >= 2 ? `<b class="text-red-700">⏰ Để nháp ${days} ngày chưa nộp.</b> ` : '';
}
function renderChecklistExecuteTab() {
  const el = document.getElementById('checklistExecuteListWrap');
  const user = currentUser;
  const isAdmin = !!user?.perms?.admin;
  const activeTemplates = (DB.checklistTemplates || []).filter(t => t.status === 'ACTIVE');
  const storeSelfTemplatesAll = activeTemplates.filter(t => t.templateType === 'STORE_SELF');
  const auditTemplatesAll = activeTemplates.filter(t => t.templateType === 'CONTROL_AUDIT');

  // "✅ Checklist Thường" (STORE_SELF) — 11/2026 LÀM GỌN theo yêu cầu người dùng: mặc định CHỈ người
  // thuộc 1 siêu thị (hasHomeStoreClient) mới thực hiện/mặc định xem báo cáo đúng siêu thị mình, NHƯNG
  // vẫn phải được CẤP checklistExecute TƯỜNG MINH mới thực hiện được (không tự động theo posType). Người
  // KHÔNG thuộc siêu thị nào (HO) được cấp checklistExecute thì PHẢI chọn thêm đúng 1 siêu thị trong
  // phạm vi checklistExecuteScope (all hoặc danh sách) mới thực hiện được — khối MỚI bên dưới, đối xứng
  // khuôn "🔎 Kiểm Soát Siêu Thị" đã có.
  const hasRealExecute = hasExplicitChecklistExecuteClient(user);
  const showHomeStoreBox = hasRealExecute && hasHomeStoreClient(user) && storeSelfTemplatesAll.length;
  const executeScope = hasRealExecute && !hasHomeStoreClient(user) ? getChecklistExecuteScopeClient(user) : null;
  const executeScopeStores = executeScope ? (executeScope.all ? (DB.stores || []) : (executeScope.depts || [])) : [];
  const showHoScopeBox = !!(executeScope && executeScopeStores.length && storeSelfTemplatesAll.length);

  // "🔎 Kiểm Soát Siêu Thị" (CONTROL_AUDIT, VD checklist VSATTP) — PHẲNG (checklistAtvstpExecute), "ai
  // được chọn thì thực hiện TẤT CẢ siêu thị" (không còn phạm vi theo siêu thị riêng của checklistAuditScope
  // cũ) — khối "thật" CHỈ hiện cho user có quyền TƯỜNG MINH (không tự động bypass cho admin, theo đúng
  // yêu cầu người dùng đã chốt "ai có quyền mới là thực hiện" từ 9/2026).
  const hasRealAtvstpExecute = hasExplicitChecklistAtvstpExecuteClient(user);
  const auditTemplates = hasRealAtvstpExecute ? auditTemplatesAll : [];
  const auditStores = hasRealAtvstpExecute ? (DB.stores || []) : [];

  // Admin: tài khoản admin thường KHÔNG gắn Vị Trí Siêu Thị cụ thể và cũng thường KHÔNG được cấp 2 quyền
  // TƯỜNG MINH trên — gộp cả 2 loại mẫu (Checklist Thường + Kiểm Soát) vào CHUNG 1 khối Test bên dưới khi
  // không có khối "thật" nào khác đã hiện, cho phép admin chọn TÙY Ý 1 siêu thị để test mẫu (server đã
  // bypass mọi kiểm tra quyền cho admin ở resolveStoreCodeForSubmission() — không phát sinh rủi ro mới),
  // phục vụ nhu cầu kiểm tra mẫu vừa tạo/kích hoạt mà không cần tài khoản riêng có đúng quyền.
  const adminTestTemplates = [
    ...((isAdmin && !showHomeStoreBox && !showHoScopeBox) ? storeSelfTemplatesAll : []),
    ...((isAdmin && !hasRealAtvstpExecute) ? auditTemplatesAll : [])
  ];

  // LỖI ĐÃ VÁ (báo cáo người dùng 11/2026 — 2 ý):
  // (1) "siêu thị xem được checklist VSATTP của team kiểm soát riêng": nếu quyền checklistExecute/
  //     checklistAtvstpExecute của người đã bắt đầu 1 bài DRAFT bị admin RÚT LẠI sau đó, nút "Tiếp Tục"
  //     trước đây vẫn bấm được (và server vẫn cho lưu/nộp — xem assertCanContinueChecklistSubmission()
  //     ở routes/checklist.js, đã vá CÙNG đợt) — nay nút "Tiếp Tục" chỉ hiện khi CÒN đúng quyền loại
  //     checklist đó, tránh "treo" nút (bấm vào chỉ nhận lỗi 403) theo đúng quy tắc CLAUDE.md.
  // (2) "không có nút Huỷ nếu không làm tiếp": trước đây bài Nháp không muốn làm nữa (VD admin test xong
  //     bỏ dở, hoặc đúng trường hợp (1) không còn quyền tiếp tục) sẽ nằm MÃI trong danh sách, không có
  //     cách nào dọn — nay luôn hiện "❌ Huỷ" cho MỌI bài nháp của chính mình (không đòi quyền thực hiện,
  //     vì huỷ là dọn dẹp chứ không phải tiếp tục làm bài — xem route .../delete đã mở quyền tự huỷ bài
  //     của chính mình, trước đây CHỈ người quản lý mẫu huỷ được).
  const myDrafts = (DB.checklistSubmissions || []).filter(s => s.submittedByUsername === user.username && s.status === 'DRAFT');

  let html = '';
  if (myDrafts.length) {
    html += `<div class="bg-amber-50 p-3 rounded border border-amber-200 space-y-1">
      <h4 class="font-bold text-amber-800 text-xs">📝 Bài Đang Làm Dở</h4>
      ${myDrafts.map(s => {
        const canContinue = isAdmin || (s.templateType === 'STORE_SELF' ? hasRealExecute : hasRealAtvstpExecute);
        // Bài VSATTP (v33.20): đánh giá xong vẫn là nháp, bổ sung hoặc thay ảnh rồi mới nộp.
        const audit = (DB.checklistTemplates || []).find(t => t.id === s.templateId)?.templateKind === 'DEDUCTION', photos = (s.deductions || []).reduce((n, d) => n + (d.attachments || []).length, 0);
        if (audit) return `<div class="flex flex-wrap items-center justify-between text-xs gap-2 bg-white border border-amber-200 rounded p-2">
        <span><b>${escapeHtml(s.templateName)} — ${escapeHtml(s.storeCode)}</b>${canContinue ? '' : ' <span class="text-rose-500 italic">(đã mất quyền thực hiện)</span>'}<br><span class="text-[11px] text-gray-600">${checklistDraftAge(s)}${s.evaluatedAt ? `✅ Đã đánh giá xong lúc ${escapeHtml(s.evaluatedAt)}, đang để nháp, chưa tính vào báo cáo` : '✏️ Đang đánh giá'} · ${photos} ảnh</span></span>
        <span class="flex flex-wrap items-center gap-1">
          ${canContinue ? `<button type="button" data-op="resumeChecklistSubmission" data-arg0="${s.id}" class="px-2 py-1 bg-amber-600 text-white rounded text-[11px] font-bold hover:bg-amber-700">${s.evaluatedAt ? '🖼️ Bổ Sung Ảnh, Sửa' : 'Tiếp Tục'}</button>` : ''}
          ${canContinue && s.evaluatedAt ? `<button type="button" data-op="reviewChecklistSubmission" data-arg0="${s.id}" class="px-2 py-1 bg-indigo-600 text-white rounded text-[11px] font-bold hover:bg-indigo-700">📋 Xem Lại & Nộp</button>` : ''}
          <button type="button" data-op="cancelChecklistSubmission" data-arg0="${s.id}" class="px-2 py-1 bg-gray-200 text-gray-700 rounded text-[11px] font-bold hover:bg-gray-300">❌ Huỷ</button>
        </span>
      </div>`;
        return `<div class="flex items-center justify-between text-xs gap-2">
        <span>${escapeHtml(s.templateName)} — ${escapeHtml(s.storeCode)}${canContinue ? '' : ' <span class="text-rose-500 italic">(đã mất quyền thực hiện)</span>'}</span>
        <span class="flex items-center gap-1 shrink-0">
          ${canContinue ? `<button type="button" data-op="resumeChecklistSubmission" data-arg0="${s.id}" class="px-2 py-1 bg-amber-600 text-white rounded text-[11px] font-bold hover:bg-amber-700">Tiếp Tục</button>` : ''}
          <button type="button" data-op="cancelChecklistSubmission" data-arg0="${s.id}" class="px-2 py-1 bg-gray-200 text-gray-700 rounded text-[11px] font-bold hover:bg-gray-300">❌ Huỷ</button>
        </span>
      </div>`;
      }).join('')}
    </div>`;
  }
  if (showHomeStoreBox) {
    html += `<div class="bg-teal-50 p-3 rounded border border-teal-200 space-y-1">
      <h4 class="font-bold text-teal-800 text-xs">✅ Checklist Thường — Siêu Thị ${escapeHtml(user.dept)}</h4>
      ${storeSelfTemplatesAll.map(t => `<div class="flex items-center justify-between text-xs">
        <span>${escapeHtml(t.templateName)}</span>
        <button type="button" data-op="startChecklistSubmission" data-arg0="${t.id}" class="px-2 py-1 bg-teal-600 text-white rounded text-[11px] font-bold hover:bg-teal-700">Bắt Đầu</button>
      </div>`).join('')}
    </div>`;
  }
  if (showHoScopeBox) {
    html += `<div class="bg-teal-50 p-3 rounded border border-teal-200 space-y-2">
      <h4 class="font-bold text-teal-800 text-xs">✅ Checklist Thường — Chọn Siêu Thị</h4>
      <p class="text-[11px] text-teal-600">Bạn không gắn sẵn 1 siêu thị cụ thể — chọn đúng 1 siêu thị trong phạm vi được cấp để thực hiện.</p>
      <div class="flex items-center gap-2 flex-wrap">
        <select id="checklistExecuteScopeTemplateSelect" class="border p-1.5 rounded text-xs">${storeSelfTemplatesAll.map(t => `<option value="${t.id}">${escapeHtml(t.templateName)}</option>`).join('')}</select>
        <div class="relative">
          <input id="checklistExecuteScopeStoreSelect" data-sdd-list="checklistExecuteScopeStoreSelectDatalist" autocomplete="off" placeholder="Gõ để tìm siêu thị..." class="border p-1.5 rounded text-xs w-40">
          <div id="checklistExecuteScopeStoreSelectDatalist" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        </div>
        <button type="button" data-op="startChecklistExecuteScopeSubmission" class="px-3 py-1.5 bg-teal-600 text-white rounded text-xs font-bold hover:bg-teal-700">Bắt Đầu</button>
      </div>
    </div>`;
  }
  if (auditTemplates.length) {
    html += `<div class="bg-rose-50 p-3 rounded border border-rose-200 space-y-2">
      <h4 class="font-bold text-rose-800 text-xs">🔎 Kiểm Soát Siêu Thị</h4>
      <div class="flex items-center gap-2 flex-wrap">
        <select id="checklistAuditTemplateSelect" class="border p-1.5 rounded text-xs">${auditTemplates.map(t => `<option value="${t.id}">${escapeHtml(t.templateName)}</option>`).join('')}</select>
        <div class="relative">
          <input id="checklistAuditStoreSelect" data-sdd-list="checklistAuditStoreSelectDatalist" autocomplete="off" placeholder="Gõ để tìm siêu thị..." class="border p-1.5 rounded text-xs w-40">
          <div id="checklistAuditStoreSelectDatalist" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        </div>
        <button type="button" data-op="startChecklistAuditSubmission" class="px-3 py-1.5 bg-rose-600 text-white rounded text-xs font-bold hover:bg-rose-700">Bắt Đầu Đánh Giá</button>
      </div>
    </div>`;
  }
  if (adminTestTemplates.length) {
    html += `<div class="bg-indigo-50 p-3 rounded border border-indigo-200 space-y-2">
      <h4 class="font-bold text-indigo-800 text-xs">🧪 Test Checklist (Admin — chọn siêu thị bất kỳ)</h4>
      <p class="text-[11px] text-indigo-600">Tài khoản admin không gắn Vị Trí Siêu Thị/chưa được cấp quyền thật nên chọn tạm 1 siêu thị để test mẫu — không tính là dữ liệu thật của siêu thị đó.</p>
      <div class="flex items-center gap-2 flex-wrap">
        <select id="checklistAdminTestTemplateSelect" class="border p-1.5 rounded text-xs">${adminTestTemplates.map(t => `<option value="${t.id}">${t.templateType === 'CONTROL_AUDIT' ? '[Kiểm Soát] ' : '[Checklist Thường] '}${escapeHtml(t.templateName)}</option>`).join('')}</select>
        <div class="relative">
          <input id="checklistAdminTestStoreSelect" data-sdd-list="checklistAdminTestStoreSelectDatalist" autocomplete="off" placeholder="Gõ để tìm siêu thị..." class="border p-1.5 rounded text-xs w-40">
          <div id="checklistAdminTestStoreSelectDatalist" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        </div>
        <button type="button" data-op="startChecklistAdminTestSubmission" class="px-3 py-1.5 bg-indigo-600 text-white rounded text-xs font-bold hover:bg-indigo-700">Bắt Đầu Test</button>
      </div>
    </div>`;
  }
  if (!html) html = '<p class="text-xs text-gray-400 italic">Bạn chưa có checklist nào để thực hiện.</p>';
  el.innerHTML = html;
  if (showHoScopeBox) sddSetOptions('checklistExecuteScopeStoreSelectDatalist', executeScopeStores);
  if (auditTemplates.length) sddSetOptions('checklistAuditStoreSelectDatalist', auditStores);
  if (adminTestTemplates.length) sddSetOptions('checklistAdminTestStoreSelectDatalist', DB.stores || []);
  moduleRefreshLastUpdatedLabel('checklistExecuteLastUpdated', 'checklist');
}
// Nút "🔄 Làm Mới" (12/2026, báo cáo thật người dùng — mở app trên điện thoại rồi để chạy nền nhiều
// ngày, dữ liệu checklistSubmissions không tự cập nhật vì nhóm lazy "checklist" chỉ tải 1 lần mỗi phiên,
// xem LAZY_DATA_GROUPS.checklist ở routes/data.js) — dùng chung refreshModuleScreen() (core.js, ĐÃ
// TEST), đúng khuôn các màn Nghỉ Phép/Đồng Phục/Tuyển Dụng... CHỈ tải lại đúng dữ liệu/giao diện màn này.
async function refreshChecklistExecuteTab() {
  await refreshModuleScreen(document.getElementById('checklistExecuteRefreshBtn'), renderChecklistExecuteTab, { lazyGroup: 'checklist' });
}
function startChecklistAdminTestSubmission() {
  const templateId = Number(document.getElementById('checklistAdminTestTemplateSelect').value);
  const storeCode = document.getElementById('checklistAdminTestStoreSelect').value;
  startChecklistSubmission(templateId, storeCode);
}
function startChecklistAuditSubmission() {
  const templateId = Number(document.getElementById('checklistAuditTemplateSelect').value);
  const storeCode = document.getElementById('checklistAuditStoreSelect').value;
  startChecklistSubmission(templateId, storeCode);
}
// startChecklistExecuteScopeSubmission() — người KHÔNG có siêu thị gắn sẵn (HO) nhưng được cấp
// checklistExecute + checklistExecuteScope, tự chọn đúng 1 siêu thị trong phạm vi để thực hiện "Checklist
// Thường" (MỚI, 11/2026 — vá gap "HO user không bao giờ thực hiện được STORE_SELF" theo đúng yêu cầu
// người dùng, xem resolveStoreCodeForSubmission()/lib/checklist.js).
function startChecklistExecuteScopeSubmission() {
  const templateId = Number(document.getElementById('checklistExecuteScopeTemplateSelect').value);
  const storeCode = document.getElementById('checklistExecuteScopeStoreSelect').value;
  startChecklistSubmission(templateId, storeCode);
}
async function startChecklistSubmission(templateId, storeCode) {
  if (!await checklistLeaveActive()) return;
  try {
    const result = await callWorkflowStyleAction('/api/checklist/submissions/start', { templateId: Number(templateId), storeCode });
    checklistApplySubmissionUpdate(result.item);
    openChecklistSubmissionForm(result.item.id);
  } catch (err) { alert('⛔ ' + err.message); }
}
// Bài VSATTP: lấy bản mới nhất trước khi mở, vì có thể đã chấm tiếp ở máy khác. → true nếu mở được
async function resumeChecklistSubmission(submissionId) {
  const id = Number(submissionId), sub = (DB.checklistSubmissions || []).find(s => s.id === id);
  if (checklistActiveSubmission?.id === id && checklistIsAudit()) { document.getElementById('checklistSubmissionFormWrap').scrollIntoView({ behavior: 'smooth', block: 'start' }); return true; } // đang mở sẵn: giữ nguyên phần đang gõ
  if (!await checklistLeaveActive()) return false;
  if ((DB.checklistTemplates || []).find(t => t.id === sub?.templateId)?.templateKind !== 'DEDUCTION') { openChecklistSubmissionForm(id); return true; }
  try {
    const item = await fetchMyChecklist(id); checklistApplySubmissionUpdate(item);
    if (item.status !== 'DRAFT') { renderChecklistExecuteTab(); alert('Bài này đã được nộp ở máy khác, chỉ xem được ở tab Kết Quả & Phản Hồi.'); return false; }
  } catch (err) {
    if (err.status === 404) { DB.checklistSubmissions = DB.checklistSubmissions.filter(s => s.id !== id); renderChecklistExecuteTab(); }
    alert('⛔ ' + err.message); return false;
  }
  openChecklistSubmissionForm(id); return true;
}
async function fetchMyChecklist(id) {
  const res = await checklistInTime(fetch(`/api/checklist/submissions/${id}/mine`)); if (res.status === 401) handleSessionExpired();
  const d = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(new Error(d.error || 'Không tải được bài, vui lòng kiểm tra mạng rồi thử lại'), { status: res.status }); return d.item;
}
async function reviewChecklistSubmission(submissionId) { if (await resumeChecklistSubmission(submissionId) && checklistActiveSubmission?.id === Number(submissionId)) enterChecklistReviewMode(); }
// Huỷ bài Nháp của CHÍNH MÌNH — mới 11/2026 (xem chú thích ở myDrafts/renderChecklistExecuteTab()).
async function cancelChecklistSubmission(submissionId) {
  if (!confirm('Huỷ bài đang làm dở này? Không thể khôi phục lại.')) return;
  try {
    await callWorkflowStyleAction(`/api/checklist/submissions/${Number(submissionId)}/delete`, {});
    DB.checklistSubmissions = (DB.checklistSubmissions || []).filter(s => s.id !== Number(submissionId));
    if (checklistActiveSubmission?.id === Number(submissionId)) closeChecklistSubmissionForm();
    renderChecklistExecuteTab();
  } catch (err) { alert('⛔ ' + err.message); }
}
function openChecklistSubmissionForm(submissionId) {
  const sub = (DB.checklistSubmissions || []).find(s => s.id === Number(submissionId));
  if (!sub) return alert('⛔ Không tìm thấy bài làm');
  const template = (DB.checklistTemplates || []).find(t => t.id === sub.templateId);
  if (!template) return alert('⛔ Không tìm thấy checklist gốc của bài làm này');
  checklistActiveSubmission = sub;
  checklistActiveTemplateForSubmission = template;
  checklistReviewMode = false; checklistEdits = 0;
  renderChecklistSubmissionForm();
  document.getElementById('checklistSubmissionFormWrap').classList.remove('hidden');
  document.getElementById('checklistSubmissionFormWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeChecklistSubmissionForm() {
  document.getElementById('checklistSubmissionFormWrap').classList.add('hidden');
  document.getElementById('checklistSubmissionFormWrap').innerHTML = '';
  checklistActiveSubmission = null;
  checklistActiveTemplateForSubmission = null;
  checklistReviewMode = false;
}
// ----- VSATTP (mẫu trừ điểm): lưu nháp khi rời bài, đánh giá xong vẫn để nháp (v33.20) -----
const checklistIsAudit = () => checklistActiveTemplateForSubmission?.templateKind === 'DEDUCTION';
let checklistPhotoBusy = 0; // số lượt ảnh đang tải lên
function checklistPhotosPending() { if (checklistPhotoBusy) alert('⏳ Ảnh đang tải lên, vui lòng chờ xong rồi bấm lại.'); return checklistPhotoBusy > 0; }
let checklistEdits = 0; // số lần sửa điểm, chữ chưa lưu
let CHECKLIST_NET_MS = 25000; // mạng treo quá lâu thì coi là lỗi, mở lại màn hình cho người dùng bấm lại
const checklistInTime = (job) => { let t; return Promise.race([job, new Promise((_, no) => { t = setTimeout(() => no(new Error('Mạng quá chậm, chưa nhận được trả lời. Vui lòng thử lại')), CHECKLIST_NET_MS); })]).finally(() => clearTimeout(t)); };
const checklistSaveIds = new Set(); // các lượt lưu từ chính cửa sổ này
let checklistSaving = Promise.resolve(); // các lượt lưu xếp hàng, lượt sau dùng rev của lượt trước
// Gửi nội dung bài VSATTP (answers hoặc finalize). Bị báo bản cũ mà lượt lưu cuối trên máy chủ là của chính cửa sổ này (mạng yếu, mất phản hồi) thì lấy rev mới và gửi lại.
async function checklistSend(sub, path, extra) {
  const go = () => { const saveId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; checklistSaveIds.add(saveId); return checklistInTime(callWorkflowStyleAction(`/api/checklist/submissions/${sub.id}/${path}`, { deductions: sub.deductions || [], rev: sub.rev || 0, saveId, ...extra })); };
  try { return (await go()).item; } catch (err) {
    const now = await fetchMyChecklist(sub.id).catch(() => null);
    if (!now || !checklistSaveIds.has(now.saveId)) throw err;
    if (now.status !== 'DRAFT') { if (path === 'finalize') return now; throw err; } // đã nộp xong, chỉ mất phản hồi
    if ((now.rev || 0) === (sub.rev || 0)) throw err;
    sub.rev = now.rev; return (await go()).item;
  }
}
// Lưu nháp. Chữ gõ thêm trong lúc chờ vẫn giữ trên màn hình và còn tính là chưa lưu.
function checklistStoreDraft(extra) {
  const sub = checklistActiveSubmission, run = async () => {
    const at = checklistEdits, item = await checklistSend(sub, 'answers', extra);
    sub.rev = item.rev; if (item.evaluatedAt) sub.evaluatedAt = item.evaluatedAt; if (checklistActiveSubmission === sub) checklistEdits = Math.max(0, checklistEdits - at);
    return item;
  }, job = checklistSaving.then(run); checklistSaving = job.catch(() => {}); return job;
}
// Khoá ô nhập trong lúc lưu rồi đóng, để không gõ thêm phần sẽ bị mất.
async function checklistFrozen(fn) { const el = document.getElementById('checklistSubmissionFormWrap'); el.inert = true;
  const note = document.createElement('div'); note.id = 'checklistSavingNote'; note.setAttribute('role', 'status'); note.className = 'fixed bottom-4 right-4 z-50 bg-amber-500 text-white text-sm font-bold rounded shadow-lg px-4 py-2'; note.textContent = '⏳ Đang lưu…'; document.body.appendChild(note);
  try { return await fn(); } finally { el.inert = false; note.remove(); } }
// Rời bài VSATTP đang mở (đóng, mở bài khác): lưu phần chưa lưu. → false: ở lại bài.
async function checklistLeaveActive() {
  if (!checklistActiveSubmission || !checklistIsAudit()) return true;
  if (checklistPhotosPending()) return false;
  if (checklistEdits) try { await checklistFrozen(() => checklistStoreDraft()); } catch (err) { return confirm(`Chưa lưu được nháp: ${err.message}\nVẫn đóng bài? Phần vừa nhập có thể bị mất.`); }
  return true;
}
// Nút Đóng: bài VSATTP tự lưu nháp trước khi đóng.
async function leaveChecklistSubmissionForm() {
  if (!await checklistLeaveActive()) return;
  closeChecklistSubmissionForm(); renderChecklistExecuteTab();
}
async function completeChecklistEvaluation() {
  if (checklistPhotosPending()) return;
  try { await checklistFrozen(() => checklistStoreDraft({ done: true })); } catch (err) { return alert('⛔ ' + err.message); }
  closeChecklistSubmissionForm(); renderChecklistExecuteTab();
  document.getElementById('checklistExecuteListWrap')?.scrollIntoView({ block: 'start' });
  alert('✅ Đã lưu nháp, chưa nộp. Bạn mở lại ở "Bài Đang Làm Dở" để thêm hoặc thay ảnh, sửa điểm, rồi bấm Xem Lại & Nộp khi đã chắc chắn.');
}
// enterChecklistReviewMode()/exitChecklistReviewMode() — xem chú thích đầy đủ tại khai báo
// checklistReviewMode ở đầu file. Cuộn lên đầu form khi vào/thoát review để người dùng luôn bắt đầu xem
// "từ trên xuống dưới" đúng ý yêu cầu, không ở lại đúng vị trí đang cuộn dở của màn làm bài.
function enterChecklistReviewMode() {
  checklistReviewMode = true;
  renderChecklistSubmissionForm();
  document.getElementById('checklistSubmissionFormWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function exitChecklistReviewMode() {
  checklistReviewMode = false;
  renderChecklistSubmissionForm();
  document.getElementById('checklistSubmissionFormWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Mirror ĐÚNG computeVisibleQuestions() ở lib/checklist.js — chỉ để HIỂN THỊ đúng thứ tự/nhánh ngay lúc
// làm bài, server luôn tính lại đúng khi lưu nháp/nộp bài nên không cần lo sai lệch bảo mật ở đây.
function computeChecklistVisibleQuestionsClient(template, answers) {
  const selectedOptionIds = new Set();
  (answers || []).forEach(a => (a.optionIds || []).forEach(id => selectedOptionIds.add(id)));
  return (template.questions || [])
    .filter(q => q.showIfOptionId == null || selectedOptionIds.has(q.showIfOptionId))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}
function renderChecklistSubmissionForm() {
  const template = checklistActiveTemplateForSubmission;
  if (template.templateKind === 'DEDUCTION') return renderChecklistDeductionSubmissionForm();
  const sub = checklistActiveSubmission;
  const visibleQuestions = computeChecklistVisibleQuestionsClient(template, sub.answers);
  const answersByQ = new Map((sub.answers || []).map(a => [a.questionId, a]));
  // missingRequired (11/2026, cho banner review) — mirror ĐÚNG logic missingRequired ở
  // computeChecklistScoring()/assertReadyToFinalize() (lib/checklist.js): câu bắt buộc nhưng chưa chọn
  // đáp án nào — CHỈ để GỢI Ý trong lúc review (không chặn Nộp Bài, giữ đúng quyết định "không bắt buộc"
  // đã chốt 9/2026 ở trên).
  const missingRequired = visibleQuestions.filter(q => q.isRequired && !(answersByQ.get(q.id)?.optionIds || []).length);
  const el = document.getElementById('checklistSubmissionFormWrap');
  el.innerHTML = `
    <div class="flex items-center justify-between gap-2 flex-wrap border-b pb-2">
      <h3 class="font-bold text-gray-800 text-base">${escapeHtml(template.templateName)} — ${escapeHtml(sub.storeCode)}</h3>
      <button type="button" data-op="closeChecklistSubmissionForm" class="text-gray-500 text-xs font-bold hover:underline">Đóng</button>
    </div>
    ${renderChecklistReviewBanner({ total: visibleQuestions.length, missing: missingRequired.length })}
    ${visibleQuestions.map(q => {
      const ans = answersByQ.get(q.id) || { optionIds: [], note: '', deadline: '', attachments: [] };
      const anySelectedFailing = q.options.some(o => ans.optionIds.includes(o.id) && !o.isPassing);
      const noAnswerYet = !(ans.optionIds || []).length;
      const selectedFailingNoPhoto = anySelectedFailing && !(ans.attachments || []).length;
      // Trong lúc review, câu bắt buộc mà CHƯA trả lời được viền đỏ nổi bật hơn hẳn gợi ý ảnh (hổ phách)
      // — đúng ý "review từ trên xuống dưới" để không bỏ sót câu nào trước khi Nộp Bài.
      const missingHighlight = checklistReviewMode && q.isRequired && noAnswerYet;
      return `
      <div class="border rounded p-3 space-y-2 ${missingHighlight ? 'border-red-400 bg-red-50' : (selectedFailingNoPhoto ? 'border-amber-300 bg-amber-50' : '')}">
        <div class="font-semibold text-gray-800 text-sm">${escapeHtml(q.text)} ${q.isRequired ? '<span class="text-red-500">*</span>' : ''} ${missingHighlight ? '<span class="text-red-600 font-bold text-[11px]">— Chưa trả lời</span>' : ''}</div>
        <div class="space-y-1">
          ${q.options.map(o => `
            <label class="flex items-center gap-2 text-xs cursor-pointer">
              <input type="${q.type === 'SINGLE_CHOICE' ? 'radio' : 'checkbox'}" name="checklistQ_${q.id}" ${ans.optionIds.includes(o.id) ? 'checked' : ''}
                data-op-change="toggleChecklistAnswerOption" data-arg0="${q.id}" data-arg1="${o.id}" data-arg2="${q.type === 'MULTIPLE_CHOICE'}">
              ${escapeHtml(o.text)} ${o.isCriticalFail ? '<span class="text-red-600 font-bold">(Lỗi nghiêm trọng)</span>' : ''}
            </label>
          `).join('')}
        </div>
        <textarea placeholder="Kiến nghị (không bắt buộc)" data-op-input="updateChecklistAnswerNote" data-arg0="${q.id}" data-arg-value="1" rows="2" class="w-full border p-1.5 rounded text-[11px] resize-y">${escapeHtml(ans.note || '')}</textarea>
        ${anySelectedFailing ? `
        <label class="flex items-center gap-2 text-[11px] text-gray-600">Thời hạn hoàn thành xử lý (không bắt buộc):
          <input type="date" value="${escapeHtml(ans.deadline || '')}" data-op-input="updateChecklistAnswerDeadline" data-arg0="${q.id}" data-arg-value="1" class="border p-1 rounded text-[11px]">
        </label>` : ''}
        <!-- LỖI ĐÃ VÁ (yêu cầu người dùng 9/2026 — "bỏ bắt buộc up ảnh khi không đạt"): trước đây câu
        chữ "⚠️ Cần đính kèm..." + viền đỏ ngụ ý BẮT BUỘC (server cũng từng chặn cứng, xem
        assertReadyToFinalize() ở lib/checklist.js) — nay chỉ còn là gợi ý MỀM (viền/chữ màu hổ phách,
        không phải đỏ, và câu chữ nói rõ "không bắt buộc"), không cản việc bấm "Nộp Bài". -->
        ${selectedFailingNoPhoto ? '<p class="text-[11px] text-amber-700 font-semibold">💡 Nên đính kèm ảnh minh chứng cho câu trả lời bị đánh giá lỗi (không bắt buộc).</p>' : ''}
        <div class="flex items-center gap-2 flex-wrap">
          ${(ans.attachments || []).map(a => `
            <span class="inline-flex items-center gap-1 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5">
              <a href="${attachmentDownloadUrl(a.fileUrl, null, a.fileName)}" target="_blank" class="text-[11px] text-sky-600 hover:underline">📎 ${escapeHtml(a.fileName || 'ảnh')}</a>
              <button type="button" data-op="removeChecklistAnswerAttachment" data-arg0="${q.id}" data-arg1="${cspArgLiteral(a.fileUrl)}" title="Xoá ảnh này" class="text-red-500 hover:text-red-700 text-[11px] font-bold leading-none">✕</button>
            </span>`).join('')}
          ${renderChecklistPhotoInput(q.id)}
          ${(ans.attachments || []).length > 1 ? `<button type="button" data-op="removeAllChecklistAnswerAttachments" data-arg0="${q.id}" class="text-[11px] text-red-600 hover:underline font-semibold">🗑️ Xoá hết ảnh</button>` : ''}
          <span class="text-[11px] text-gray-400">(ảnh minh chứng — không bắt buộc${checklistReviewMode ? '; chụp ảnh mới hoặc chọn ảnh có sẵn trong máy' : '; mở camera chụp trực tiếp'})</span>
        </div>
      </div>`;
    }).join('')}
    ${renderChecklistSubmissionFooterButtons()}
  `;
}
// renderChecklistReviewBanner()/renderChecklistPhotoInput()/renderChecklistSubmissionFooterButtons()
// (11/2026, theo yêu cầu người dùng "trước khi ấn kết thúc thì có nút cho phép review lại từ trên xuống
// dưới... có thể sửa trong lúc review... ảnh chụp cũng cho phép chụp lại hoặc browse ảnh trong máy") —
// DÙNG CHUNG cho cả renderChecklistSubmissionForm() (QA) lẫn renderChecklistDeductionSubmissionForm()
// (DEDUCTION) ngay dưới, tránh lặp code 2 nơi.
// requiredInfo: {total, missing} cho mẫu QA (có khái niệm câu bắt buộc) — null cho mẫu DEDUCTION (chấm
// theo điểm trừ hạng mục, không có khái niệm "bắt buộc trả lời", chỉ hiện đoạn giới thiệu chung).
function renderChecklistReviewBanner(requiredInfo) {
  if (!checklistReviewMode) return '';
  return `
    <div class="bg-indigo-50 border border-indigo-300 rounded p-3 space-y-1">
      <div class="font-bold text-indigo-800 text-sm">📋 Đang xem lại toàn bộ trước khi Nộp Bài</div>
      <div class="text-[11px] text-indigo-700">Cuộn từ trên xuống dưới kiểm tra lại từng mục — vẫn sửa được đáp án/ghi chú/ảnh ngay tại đây. Xong thì bấm "✅ Xác Nhận Nộp Bài" ở cuối trang.</div>
      ${requiredInfo ? (requiredInfo.missing > 0
        ? `<div class="text-[11px] text-red-700 font-semibold">⚠️ Còn ${requiredInfo.missing}/${requiredInfo.total} câu bắt buộc chưa trả lời (viền đỏ bên dưới) — nên trả lời đủ trước khi nộp.</div>`
        : `<div class="text-[11px] text-emerald-700 font-semibold">✅ Đã trả lời đủ ${requiredInfo.total}/${requiredInfo.total} câu bắt buộc.</div>`) : ''}
    </div>`;
}
// Ô chọn ảnh minh chứng — LÚC LÀM BÀI (checklistReviewMode=false) giữ nguyên capture="environment" (mở
// thẳng camera, nhanh tay khi đang đi kiểm tra thực tế, quyết định cũ không đổi); LÚC REVIEW
// (checklistReviewMode=true) bỏ capture — trình duyệt/điện thoại tự hiện lựa chọn "Chụp ảnh"/"Thư viện
// ảnh" để người dùng CHỤP LẠI ảnh lỗi hoặc BROWSE ảnh có sẵn trong máy, đúng yêu cầu người dùng.
// Bài VSATTP không dùng ô này mà dùng renderChecklistAuditPhotos(): chọn được ảnh có sẵn, thay ảnh, nhiều ảnh một lần.
function renderChecklistPhotoInput(questionOrCriteriaId) {
  const captureAttr = checklistReviewMode ? '' : 'capture="environment"';
  return `<input type="file" accept="image/*" ${captureAttr} data-op-change="onChecklistAnswerPhotoChosen" data-arg0="${questionOrCriteriaId}" data-arg-el="1" class="text-[11px]">`;
}
function renderChecklistSubmissionFooterButtons() {
  if (checklistReviewMode) {
    return `
    <div class="flex justify-end gap-2 pt-2 border-t">
      <button type="button" data-op="exitChecklistReviewMode" class="bg-gray-200 text-gray-700 px-4 py-1.5 rounded text-xs font-bold hover:bg-gray-300">⬅️ Quay Lại Chỉnh Sửa</button>
      <button type="button" data-op="saveChecklistAnswersDraft" class="bg-gray-500 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-gray-600">💾 Lưu Nháp</button>
      <button type="button" data-op="finalizeChecklistSubmission" class="bg-rose-600 text-white px-5 py-2 rounded text-xs font-bold hover:bg-rose-700">✅ Xác Nhận Nộp Bài</button>
    </div>`;
  }
  // VSATTP: đánh giá xong để nháp; muốn nộp phải qua màn Xem Lại, tránh bấm nhầm Nộp Bài là khoá luôn (v33.20).
  if (checklistIsAudit()) return `
    <div class="flex flex-wrap justify-end gap-2 pt-2 border-t">
      <button type="button" data-op="saveChecklistAnswersDraft" class="bg-gray-500 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-gray-600">💾 Lưu Nháp</button>
      <button type="button" data-op="completeChecklistEvaluation" class="bg-emerald-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Đánh Giá Xong, Để Nháp</button>
      <button type="button" data-op="enterChecklistReviewMode" class="bg-indigo-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-indigo-700">📋 Xem Lại & Nộp</button>
    </div>`;
  return `
    <div class="flex justify-end gap-2 pt-2 border-t">
      <button type="button" data-op="saveChecklistAnswersDraft" class="bg-gray-500 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-gray-600">💾 Lưu Nháp</button>
      <button type="button" data-op="enterChecklistReviewMode" class="bg-indigo-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-indigo-700">📋 Xem Lại Toàn Bộ Trước Khi Nộp</button>
      <button type="button" data-op="finalizeChecklistSubmission" class="bg-rose-600 text-white px-5 py-2 rounded text-xs font-bold hover:bg-rose-700">✅ Nộp Bài</button>
    </div>`;
}
// ===================== Làm bài — LOẠI 2: DEDUCTION ("Trừ điểm theo hạng mục", v21.0) =====================
// Không có nhánh hiển thị (showIfOptionId) kiểu QA — hiện toàn bộ cây hạng mục/tiêu chí ngay từ đầu.
// Mỗi tiêu chí có 1 dòng nhập: điểm trừ thực tế, mô tả vi phạm, mức độ rủi ro (A/B/C, người kiểm tra tự
// chọn — KHÔNG tự tính theo ngưỡng như file Excel gốc), thời hạn hoàn thành, ghi chú, ảnh minh chứng
// (không bắt buộc, khác với QA yêu cầu ảnh khi trả lời bị đánh giá lỗi).

// computeDeductionScoringClient() — mirror THUẦN HIỂN THỊ của computeDeductionScoring() (lib/checklist.js)
// để hiện điểm chốt SỐNG ngay trong lúc làm bài/xem lại (12/2026, phản hồi bộ phận VSATTP "làm nổi bật
// lỗi trừ điểm, hiện điểm checklist chốt" ở phần xem lại) — KHÔNG tính lại điểm chính thức ở đây, server
// (POST .../finalize) luôn tự tính lại từ đầu khi Nộp Bài, giữ đúng nguyên tắc "server tự tính" cho mọi
// con số chính thức. Sửa 1 bên PHẢI soát lại bên kia nếu đổi công thức.
function computeDeductionScoringClient(template, deductions) {
  const deductionsByC = new Map((deductions || []).map(d => [d.criteriaId, d]));
  let totalScore = 0, maxPossibleScore = 0;
  for (const cat of (template.categories || [])) {
    maxPossibleScore += cat.maxDeduction;
    let categoryDeductionUsed = 0;
    for (const sub2 of (cat.subItems || [])) {
      const subDeducted = (sub2.criteria || []).reduce((sum, c) => sum + (deductionsByC.get(c.id)?.deductedPoints || 0), 0);
      categoryDeductionUsed += sub2.maxDeduction != null ? Math.min(subDeducted, sub2.maxDeduction) : subDeducted;
    }
    totalScore += Math.max(0, cat.maxDeduction - categoryDeductionUsed);
  }
  const scorePercent = maxPossibleScore > 0 ? (totalScore / maxPossibleScore) * 100 : null;
  const isPassed = template.passThreshold != null && scorePercent != null ? scorePercent >= template.passThreshold : null;
  return { totalScore, maxPossibleScore, scorePercent, isPassed };
}
// renderChecklistDeductionScoreBannerHTML() — khung điểm chốt SỐNG, hiện ngay trên đầu form (cả lúc làm
// bài lẫn lúc xem lại) để người kiểm tra biết ngay điểm hiện tại đang ở đâu, không cần đợi Nộp Bài mới
// biết. Màu theo isPassed khi template có cấu hình passThreshold, không có thì trung tính (xanh dương).
function renderChecklistDeductionScoreBannerHTML(scoring) {
  const toneClass = scoring.isPassed === true ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
    : scoring.isPassed === false ? 'bg-rose-50 border-rose-300 text-rose-800'
    : 'bg-sky-50 border-sky-300 text-sky-800';
  const pctText = scoring.scorePercent != null ? ` (${scoring.scorePercent.toFixed(1)}%)` : '';
  const passText = scoring.isPassed === true ? ' — ✅ Đạt' : scoring.isPassed === false ? ' — ❌ Không đạt' : '';
  return `
    <div id="checklistScoreBanner" class="${toneClass} border rounded p-2 text-sm font-bold flex items-center justify-between flex-wrap gap-1">
      <span>📊 Điểm hiện tại: ${scoring.totalScore}/${scoring.maxPossibleScore}${pctText}${passText}</span>
      <span class="text-[11px] font-normal opacity-80">Tự cập nhật khi bạn nhập điểm trừ — chỉ mang tính tham khảo, server tính lại khi Nộp Bài.</span>
    </div>`;
}
const checklistAuditRowClass = (on) => `${on ? 'bg-rose-50 border-rose-400' : 'bg-white border-gray-200'} border-2 rounded p-2 space-y-1.5`;
// Đổi điểm trừ: chỉ cập nhật khung điểm và huy hiệu. Vẽ lại cả bài thì nút vừa bấm ngay sau khi gõ điểm bị thay mất, bấm không ăn.
function drawChecklistDeduction(criteriaId, points) {
  document.getElementById('checklistScoreBanner').outerHTML = renderChecklistDeductionScoreBannerHTML(computeDeductionScoringClient(checklistActiveTemplateForSubmission, checklistActiveSubmission.deductions));
  const badge = document.getElementById(`checklistBadge_${criteriaId}`); document.getElementById(`checklistRow_${criteriaId}`).className = checklistAuditRowClass(points > 0); badge.textContent = `🔻 Đang trừ ${points} điểm`; badge.classList.toggle('hidden', !(points > 0));
}
function renderChecklistDeductionSubmissionForm() {
  const sub = checklistActiveSubmission, template = checklistActiveTemplateForSubmission;
  const deductionsByCriteria = new Map((sub.deductions || []).map(d => [d.criteriaId, d]));
  const scoring = computeDeductionScoringClient(template, sub.deductions);
  const el = document.getElementById('checklistSubmissionFormWrap');
  el.innerHTML = `
    <div class="flex items-center justify-between gap-2 flex-wrap border-b pb-2">
      <h3 class="font-bold text-gray-800 text-base">${escapeHtml(template.templateName)} — ${escapeHtml(sub.storeCode)}</h3>
      <button type="button" data-op="leaveChecklistSubmissionForm" class="text-gray-500 text-xs font-bold hover:underline">Lưu Nháp & Đóng</button>
    </div>
    ${renderChecklistReviewBanner(null)}
    ${renderChecklistDeductionScoreBannerHTML(scoring)}
    ${(template.categories || []).map(cat => `
      <div class="bg-rose-50 border border-rose-200 rounded p-3 space-y-2">
        <div class="font-bold text-gray-800 text-sm">${escapeHtml(cat.name)} <span class="text-rose-600 font-normal">(tối đa ${cat.maxDeduction} điểm)</span></div>
        ${cat.subItems.map(sub2 => `
          <div class="pl-3 border-l-2 border-rose-200 space-y-2">
            <div class="font-semibold text-gray-700 text-xs">${escapeHtml(sub2.name)} ${sub2.maxDeduction != null ? `<span class="text-gray-500 font-normal">(tối đa ${sub2.maxDeduction} điểm)</span>` : '<span class="text-gray-400 font-normal">(dùng chung trần hạng mục lớn)</span>'}</div>
            ${sub2.criteria.map(c => {
              const d = deductionsByCriteria.get(c.id) || { criteriaId: c.id, deductedPoints: 0, description: '', riskLevel: '', deadline: '', note: '', attachments: [] };
              // Làm nổi bật tiêu chí ĐANG bị trừ điểm (12/2026, phản hồi bộ phận VSATTP) — viền/nền đỏ +
              // huy hiệu "🔻 Đang trừ X điểm" ngay đầu dòng, để dò lại nhanh khi xem lại cả bài (không
              // phải đọc lại từng ô "Điểm trừ" một).
              const hasDeduction = (Number(d.deductedPoints) || 0) > 0;
              const rowClass = checklistAuditRowClass(hasDeduction);
              return `
              <div id="checklistRow_${c.id}" class="${rowClass}">
                <div class="flex items-start justify-between gap-2">
                  <div class="text-xs text-gray-800">${escapeHtml(c.description)}</div>
                  <span id="checklistBadge_${c.id}" class="shrink-0 bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded${hasDeduction ? '' : ' hidden'}">🔻 Đang trừ ${d.deductedPoints} điểm</span>
                </div>
                ${c.ruleText ? `<div class="text-[11px] text-gray-500 italic">${escapeHtml(c.ruleText)} — quy định ${c.perInstanceValue} điểm/lần</div>` : ''}
                <div class="flex items-center gap-2 flex-wrap">
                  <label class="text-[11px] text-gray-600">Điểm trừ:
                    <input type="number" min="0" value="${d.deductedPoints}" data-op-change="updateChecklistDeductionField" data-arg0="${c.id}" data-arg1="deductedPoints" data-arg-value="2" class="w-20 border p-1 rounded text-[11px]">
                  </label>
                  <label class="text-[11px] text-gray-600">Thời hạn hoàn thành (không bắt buộc):
                    <input type="date" value="${escapeHtml(d.deadline || '')}" data-op-input="updateChecklistDeductionField" data-arg0="${c.id}" data-arg1="deadline" data-arg-value="2" class="border p-1 rounded text-[11px]">
                  </label>
                </div>
                <textarea placeholder="Mô tả nội dung không phù hợp (nếu có)" data-op-input="updateChecklistDeductionField" data-arg0="${c.id}" data-arg1="description" data-arg-value="2" rows="2" class="w-full border p-1.5 rounded text-[11px] resize-y">${escapeHtml(d.description || '')}</textarea>
                <textarea placeholder="Kiến nghị (không bắt buộc)" data-op-input="updateChecklistDeductionField" data-arg0="${c.id}" data-arg1="note" data-arg-value="2" rows="2" class="w-full border p-1.5 rounded text-[11px] resize-y">${escapeHtml(d.note || '')}</textarea>
                <div id="checklistPhotos_${c.id}">${renderChecklistAuditPhotos(c.id, d.attachments)}</div>
              </div>`;
            }).join('')}
          </div>
        `).join('')}
      </div>
    `).join('')}
    ${renderChecklistSubmissionFooterButtons()}
  `;
}
// Ảnh của một tiêu chí VSATTP: xem, thay, xoá từng ảnh; thêm nhiều ảnh một lần. Chụp mới hoặc chọn ảnh có sẵn đều được.
const CHECKLIST_MAX_PHOTOS = 10; // khớp MAX_PHOTOS ở lib/checklist.js
function renderChecklistAuditPhotos(criteriaId, attachments, busy) {
  const list = attachments || [];
  return `<div class="flex flex-wrap items-start gap-2">
    ${list.map(a => `<div class="w-24 border rounded bg-white p-1 text-center">
      <button type="button" data-op="viewChecklistAttachmentPhoto" data-arg0="${cspArgLiteral(a.fileUrl)}" data-arg1="${cspArgLiteral(a.fileType || '')}" data-arg2="${cspArgLiteral(a.fileName || '')}" class="block w-full" title="Xem ảnh"><img src="${escapeHtml(a.fileUrl)}" alt="${escapeHtml(a.fileName || 'ảnh minh chứng')}" class="w-full h-20 object-cover rounded" loading="lazy"></button>
      <div class="flex items-center justify-between mt-1 text-[11px] font-bold">
        <label class="text-indigo-700 hover:underline cursor-pointer">🔄 Thay<input type="file" accept="image/*" class="hidden" ${busy ? 'disabled' : ''} data-op-change="replaceChecklistPhoto" data-arg0="${criteriaId}" data-arg1="${cspArgLiteral(a.fileUrl)}" data-arg-el="2"></label>
        <button type="button" data-op="removeChecklistAnswerAttachment" data-arg0="${criteriaId}" data-arg1="${cspArgLiteral(a.fileUrl)}" title="Xoá ảnh này" class="text-red-600 hover:underline" ${busy ? 'disabled' : ''}>✕ Xoá</button>
      </div></div>`).join('')}
    <div class="space-y-1">
      ${busy ? `<span class="inline-block text-[11px] font-bold text-amber-700" role="status">⏳ ${escapeHtml(busy)}</span>` : list.length < CHECKLIST_MAX_PHOTOS ? `<label class="inline-block border border-dashed border-indigo-400 text-indigo-700 rounded px-3 py-2 text-[11px] font-bold cursor-pointer hover:bg-indigo-50">➕ Thêm Ảnh<input type="file" accept="image/*" multiple class="hidden" data-op-change="addChecklistPhotos" data-arg0="${criteriaId}" data-arg-el="1"></label>` : ''}
      ${!busy && list.length > 1 ? `<button type="button" data-op="removeAllChecklistAnswerAttachments" data-arg0="${criteriaId}" class="block text-[11px] text-red-600 hover:underline font-semibold">🗑️ Xoá hết ảnh</button>` : ''}
      <span class="block text-[11px] text-gray-500">${list.length}/${CHECKLIST_MAX_PHOTOS} ảnh, không bắt buộc. Chụp mới hoặc chọn ảnh có sẵn.</span>
    </div></div>`;
}
// Chỉ vẽ lại ô ảnh của tiêu chí này, không động tới chữ đang gõ ở ô khác.
function drawChecklistPhotos(submissionId, criteriaId, busy) {
  const box = document.getElementById(`checklistPhotos_${criteriaId}`);
  if (box && checklistActiveSubmission?.id === submissionId) box.innerHTML = renderChecklistAuditPhotos(criteriaId, (checklistActiveSubmission.deductions || []).find(d => d.criteriaId === criteriaId)?.attachments, busy);
}
// Lấy đúng phần ảnh từ bản máy chủ trả về, giữ nguyên điểm và chữ đang nhập dở trên màn hình.
function mergeChecklistPhotos(item, rowId) {
  const audit = !!(item.deductions || []).length || !(item.answers || []).length, key = audit ? 'deductions' : 'answers', idKey = audit ? 'criteriaId' : 'questionId';
  const sub = checklistActiveSubmission?.id === item.id ? checklistActiveSubmission : (DB.checklistSubmissions || []).find(s => s.id === item.id), row = (item[key] || []).find(x => x[idKey] === rowId); if (!sub) return;
  const rows = [...(sub[key] || [])], at = rows.findIndex(x => x[idKey] === rowId), attachments = row?.attachments || [];
  if (at >= 0) rows[at] = { ...rows[at], attachments }; else if (row) rows.push({ ...row });
  sub[key] = rows; checklistApplySubmissionUpdate(sub);
}
async function sendChecklistPhotos(criteriaId, files, replaceUrl) {
  criteriaId = Number(criteriaId); const submissionId = checklistActiveSubmission.id, failed = []; checklistPhotoBusy++;
  try {
    drawChecklistPhotos(submissionId, criteriaId, 'Đang tải ảnh lên…');
    if (checklistEdits) await checklistStoreDraft(); // giữ luôn điểm và chữ đã nhập, phòng khi rớt mạng
    for (const [i, file] of files.entries()) {
      if (files.length > 1) drawChecklistPhotos(submissionId, criteriaId, `Đang tải ảnh ${i + 1}/${files.length}…`);
      try {
        const up = await uploadFileToServer(file, 'checklistAnswerPhoto');
        mergeChecklistPhotos((await callWorkflowStyleAction(`/api/checklist/submissions/${submissionId}/attachments`, { questionId: criteriaId, fileUrl: up.fileUrl, fileName: up.fileName || file.name, fileType: file.type, ...(replaceUrl ? { replaceUrl } : {}) })).item, criteriaId);
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
    // Mất phản hồi giữa chừng thì ảnh có thể đã vào: đọc lại để màn hình đúng với máy chủ, không bấm thêm thành ảnh trùng.
    if (failed.length) await fetchMyChecklist(submissionId).then(item => mergeChecklistPhotos(item, criteriaId)).catch(() => {});
  } catch (err) { failed.push(err.message); } finally { checklistPhotoBusy--; drawChecklistPhotos(submissionId, criteriaId); }
  if (failed.length) alert(`⛔ ${files.length > 1 ? `Có ${failed.length} ảnh chưa tải được:\n` : ''}${failed.join('\n')}`);
}
function addChecklistPhotos(criteriaId, inputEl) {
  const have = (checklistActiveSubmission.deductions || []).find(d => d.criteriaId === Number(criteriaId))?.attachments?.length || 0, files = [...(inputEl.files || [])], room = CHECKLIST_MAX_PHOTOS - have;
  if (!files.length) return;
  if (files.length > room) return alert(`⛔ Mỗi mục tối đa ${CHECKLIST_MAX_PHOTOS} ảnh, còn thêm được ${room} ảnh. Bạn vừa chọn ${files.length} ảnh.`);
  return sendChecklistPhotos(criteriaId, files);
}
function replaceChecklistPhoto(criteriaId, oldUrl, inputEl) { const file = inputEl.files?.[0]; if (file) return sendChecklistPhotos(criteriaId, [file], oldUrl); }
function updateChecklistDeductionField(criteriaId, field, value) {
  criteriaId = Number(criteriaId);
  if (value instanceof HTMLElement) value = value.value;
  if (field === 'deductedPoints') value = Number(value) || 0;
  const sub = checklistActiveSubmission;
  const deductions = [...(sub.deductions || [])];
  let idx = deductions.findIndex(d => d.criteriaId === criteriaId);
  if (idx < 0) { deductions.push({ criteriaId, deductedPoints: 0, description: '', riskLevel: '', deadline: '', note: '', attachments: [] }); idx = deductions.length - 1; }
  deductions[idx] = { ...deductions[idx], [field]: value };
  sub.deductions = deductions;
  checklistEdits++;
  if (field === 'deductedPoints') drawChecklistDeduction(criteriaId, value);
}

function toggleChecklistAnswerOption(questionId, optionId, isMulti) {
  questionId = Number(questionId); optionId = Number(optionId); isMulti = isMulti === 'true' || isMulti === true;
  const sub = checklistActiveSubmission;
  const answers = [...(sub.answers || [])];
  let idx = answers.findIndex(a => a.questionId === questionId);
  if (idx < 0) { answers.push({ questionId, optionIds: [], note: '', deadline: '', attachments: [] }); idx = answers.length - 1; }
  const a = { ...answers[idx] };
  if (isMulti) {
    a.optionIds = a.optionIds.includes(optionId) ? a.optionIds.filter(id => id !== optionId) : [...a.optionIds, optionId];
  } else {
    a.optionIds = [optionId];
  }
  answers[idx] = a;
  sub.answers = answers;
  renderChecklistSubmissionForm();
}
function updateChecklistAnswerNote(questionId, value) {
  questionId = Number(questionId);
  const sub = checklistActiveSubmission;
  const answers = [...(sub.answers || [])];
  const idx = answers.findIndex(a => a.questionId === questionId);
  if (idx < 0) { answers.push({ questionId, optionIds: [], note: value, deadline: '', attachments: [] }); }
  else answers[idx] = { ...answers[idx], note: value };
  sub.answers = answers;
}
// deadline (10/2026, yêu cầu người dùng) — "Thời hạn hoàn thành xử lý" cho câu trả lời Chưa đạt, chỉ
// hiện ô nhập khi câu đang chọn có ít nhất 1 lựa chọn !isPassing (xem renderChecklistSubmissionForm()) —
// mirror ĐÚNG updateChecklistAnswerNote() ở trên, chỉ khác field ghi.
function updateChecklistAnswerDeadline(questionId, value) {
  questionId = Number(questionId);
  const sub = checklistActiveSubmission;
  const answers = [...(sub.answers || [])];
  const idx = answers.findIndex(a => a.questionId === questionId);
  if (idx < 0) { answers.push({ questionId, optionIds: [], note: '', deadline: value, attachments: [] }); }
  else answers[idx] = { ...answers[idx], deadline: value };
  sub.answers = answers;
}
function checklistAnswersOrDeductionsPayload() {
  const sub = checklistActiveSubmission, template = checklistActiveTemplateForSubmission;
  return template.templateKind === 'DEDUCTION' ? { deductions: sub.deductions || [] } : { answers: sub.answers };
}
async function saveChecklistAnswersDraft() {
  try {
    if (checklistIsAudit()) { await checklistStoreDraft(); return alert('✅ Đã lưu nháp.'); }
    const result = await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/answers`, checklistAnswersOrDeductionsPayload());
    checklistApplySubmissionUpdate(result.item);
    checklistActiveSubmission = result.item;
    alert('✅ Đã lưu nháp.');
  } catch (err) { alert('⛔ ' + err.message); }
}
async function onChecklistAnswerPhotoChosen(questionOrCriteriaId, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  try {
    // Lưu nháp trước (route /attachments yêu cầu câu hỏi/tiêu chí đã có bản ghi trả lời/trừ điểm — xem
    // routes/checklist.js) — tránh lỗi nếu người dùng chọn ảnh ngay sau khi nhập mà chưa bấm Lưu Nháp.
    await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/answers`, checklistAnswersOrDeductionsPayload());
    const uploaded = await uploadFileToServer(file, 'checklistAnswerPhoto');
    const result = await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/attachments`, {
      questionId: Number(questionOrCriteriaId), fileUrl: uploaded.fileUrl, fileName: uploaded.fileName || file.name, fileType: file.type
    });
    checklistApplySubmissionUpdate(result.item);
    checklistActiveSubmission = result.item;
    renderChecklistSubmissionForm();
  } catch (err) { alert('⛔ ' + err.message); }
}
async function removeChecklistAnswerAttachment(questionOrCriteriaId, fileUrl) {
  try {
    const result = await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/attachments/remove`, {
      questionId: Number(questionOrCriteriaId), fileUrl
    });
    checklistPhotosChanged(result.item, questionOrCriteriaId);
  } catch (err) { alert('⛔ ' + err.message); }
}
// Bài VSATTP chỉ vẽ lại ô ảnh; checklist thường vẽ lại cả bài như trước.
function checklistPhotosChanged(item, rowId) { mergeChecklistPhotos(item, Number(rowId)); if (checklistIsAudit()) drawChecklistPhotos(item.id, Number(rowId)); else renderChecklistSubmissionForm(); }
async function removeAllChecklistAnswerAttachments(questionOrCriteriaId) {
  if (!confirm('Xoá hết ảnh minh chứng đã đính kèm cho mục này?')) return;
  try {
    const result = await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/attachments/remove`, {
      questionId: Number(questionOrCriteriaId), removeAll: true
    });
    checklistPhotosChanged(result.item, questionOrCriteriaId);
  } catch (err) { alert('⛔ ' + err.message); }
}
async function finalizeChecklistSubmission() {
  if (checklistPhotosPending()) return;
  if (!confirm('Bạn có đồng ý kết thúc đánh giá và nộp bài không?\nNộp rồi thì không sửa được nữa, kể cả ảnh. Chưa chắc chắn thì bấm Huỷ, bài vẫn ở chế độ nháp.')) {
    if (checklistIsAudit() && checklistEdits) await checklistStoreDraft().catch(err => alert(`⛔ Chưa lưu được nháp: ${err.message}`));
    return;
  }
  try {
    // LỖI THẬT vừa phát hiện: TRƯỚC ĐÂY gửi body RỖNG {} — nếu người dùng điền form rồi bấm thẳng "Nộp
    // Bài" mà CHƯA từng bấm "Lưu Nháp" lần nào, server chấm điểm trên sub.answers/sub.deductions RỖNG từ
    // lúc tạo bài (chưa hề lưu), báo nhầm "Còn N câu hỏi bắt buộc chưa trả lời" dù đã chọn đúng hết trên
    // màn hình. Gửi kèm answers/deductions hiện tại (cùng payload dùng cho saveChecklistAnswersDraft())
    // để server luôn chấm đúng trên dữ liệu MỚI NHẤT, không phụ thuộc người dùng có nhớ bấm Lưu Nháp
    // trước đó hay không.
    if (checklistIsAudit()) await checklistSaving;
    const item = checklistIsAudit() ? await checklistFrozen(() => checklistSend(checklistActiveSubmission, 'finalize')) : (await callWorkflowStyleAction(`/api/checklist/submissions/${checklistActiveSubmission.id}/finalize`, checklistAnswersOrDeductionsPayload())).item;
    checklistApplySubmissionUpdate(item);
    closeChecklistSubmissionForm();
    renderChecklistExecuteTab();
    alert('✅ Đã nộp bài.');
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===================== Sub-tab: Kết Quả & Phản Hồi (nhân viên siêu thị) =====================
function renderChecklistResultTab() {
  const el = document.getElementById('checklistResultListWrap');
  const user = currentUser;
  const rows = sortByCreatedAtDesc((DB.checklistSubmissions || []).filter(s => s.status !== 'DRAFT'
    && ((s.submittedByUsername === user.username) || (s.storeCode === user.dept && user.posType === 'STORE'))), 'submittedAt');
  moduleRefreshLastUpdatedLabel('checklistResultLastUpdated', 'checklist');
  if (!rows.length) { el.innerHTML = '<p class="text-xs text-gray-400 italic">Chưa có kết quả nào.</p>'; return; }
  el.innerHTML = rows.map(s => `
    <div class="bg-white border rounded p-3 space-y-1.5">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div class="font-bold text-gray-800 text-sm">${escapeHtml(s.templateName)} — ${escapeHtml(s.storeCode)}</div>
          <div class="text-[11px] text-gray-500">Nộp lúc ${escapeHtml(s.submittedAt || '')} bởi ${escapeHtml(s.submittedByName || '')}</div>
        </div>
        <div class="flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${s.hasCriticalFail ? 'bg-red-100 text-red-700' : s.isPassed === false ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}">
            ${s.scorePercent != null ? s.scorePercent.toFixed(1) + '% · ' : ''}${s.hasCriticalFail ? 'Lỗi nghiêm trọng' : (s.isPassed === false ? 'Không đạt' : (s.isPassed === true ? 'Đạt' : '—'))}
          </span>
          <button type="button" data-op="openChecklistSubmissionDetailView" data-arg0="${s.id}" class="px-2 py-0.5 rounded text-[11px] font-bold bg-sky-600 text-white hover:bg-sky-700">🔍 Xem chi tiết</button>
        </div>
      </div>
      ${(() => {
        const canRespond = hasAnyChecklistPermClient(user) && s.templateType === 'CONTROL_AUDIT' && s.storeCode === user.dept && user.posType === 'STORE';
        // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): route store-response ở server (routes/checklist.js)
        // KHÔNG hề chặn gửi lại (chỉ đòi status==='SUBMITTED') — nhưng client trước đây ẨN VĨNH VIỄN ô
        // nhập ngay khi đã có storeResponseText, khiến siêu thị không có cách nào sửa/nộp lại phản hồi
        // nếu gõ nhầm/muốn bổ sung, dù server thực ra cho phép.
        if (s.storeResponseText && !expandedChecklistResponseEdits.has(s.id)) {
          return `<div class="text-xs text-gray-600 bg-gray-50 rounded p-2 flex items-start justify-between gap-2">
              <span>💬 Phản hồi siêu thị: ${escapeHtml(s.storeResponseText)}</span>
              ${canRespond ? `<button type="button" data-op="toggleChecklistStoreResponseEdit" data-arg0="${s.id}" class="flex-shrink-0 text-teal-700 font-bold hover:underline">✏️ Sửa</button>` : ''}
            </div>`;
        }
        if (!canRespond) return '';
        return `<div class="flex items-center gap-2">
              <input id="checklistStoreResponseInput_${s.id}" placeholder="Nhập phản hồi/giải trình..." value="${escapeHtml(s.storeResponseText || '')}" class="flex-1 border p-1.5 rounded text-[11px]">
              <button type="button" data-op="submitChecklistStoreResponse" data-arg0="${s.id}" class="px-3 py-1.5 bg-teal-600 text-white rounded text-[11px] font-bold hover:bg-teal-700">${s.storeResponseText ? 'Nộp Lại' : 'Gửi Phản Hồi'}</button>
            </div>`;
      })()}
    </div>
  `).join('');
}
// Nút "🔄 Làm Mới" (12/2026) — xem chú thích đầy đủ ở refreshChecklistExecuteTab() phía trên, cùng
// lazyGroup "checklist" (nguyên nhân thật khiến 1 số siêu thị "không thấy kết quả gần đây" trên mobile).
async function refreshChecklistResultTab() {
  await refreshModuleScreen(document.getElementById('checklistResultRefreshBtn'), renderChecklistResultTab, { lazyGroup: 'checklist' });
}
const expandedChecklistResponseEdits = new Set();
function toggleChecklistStoreResponseEdit(submissionId) {
  expandedChecklistResponseEdits.add(submissionId);
  renderChecklistResultTab();
}
async function submitChecklistStoreResponse(submissionId) {
  const input = document.getElementById(`checklistStoreResponseInput_${submissionId}`);
  const responseText = input.value.trim();
  if (!responseText) return alert('⛔ Vui lòng nhập nội dung phản hồi');
  try {
    const result = await callWorkflowStyleAction(`/api/checklist/submissions/${submissionId}/store-response`, { responseText });
    checklistApplySubmissionUpdate(result.item);
    expandedChecklistResponseEdits.delete(submissionId);
    renderChecklistResultTab();
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===================== Xem chi tiết 1 bài đã nộp — CHỈ ĐỌC (12/2026, theo yêu cầu người dùng: "người làm
// checklist có tự xem lại được... thông tin họ đánh giá, hình ảnh họ đánh giá hay không") =====================
// Dùng chung 1 modal cho MỌI nơi bấm "🔍 Xem chi tiết" (tab Kết Quả & Phản Hồi của người thực hiện, bảng
// Báo Cáo của người có quyền checklistReportView/checklistAtvstpReportView) — an toàn gọi ở bất kỳ đâu vì
// MỌI bản ghi có mặt trong DB.checklistSubmissions đã được server lọc sẵn đúng phạm vi người xem
// (filterChecklistSubmissionsForUser()/lib/recordViewScope.js — "bài của ai thì người đó xem", quản lý có
// quyền báo cáo xem được TOÀN BỘ). KHÔNG dùng lại renderChecklistSubmissionForm()/
// renderChecklistDeductionSubmissionForm() (đó là FORM LÀM BÀI, chỉ mở được khi còn DRAFT, có input sửa
// được) — viết riêng bản CHỈ HIỂN THỊ, không có input/nút sửa/nút xoá ảnh nào.
function openChecklistSubmissionDetailView(submissionId) {
  const sub = (DB.checklistSubmissions || []).find(s => s.id === Number(submissionId));
  if (!sub) return alert('⛔ Không tìm thấy bài làm');
  const template = (DB.checklistTemplates || []).find(t => t.id === sub.templateId);
  if (!template) return alert('⛔ Không tìm thấy checklist gốc của bài làm này');
  document.getElementById('checklistSubmissionDetailTitle').textContent = `${template.templateName} — ${sub.storeCode}`;
  document.getElementById('checklistSubmissionDetailBody').innerHTML = renderChecklistSubmissionDetailBody(sub, template);
  document.getElementById('checklistSubmissionDetailModal').classList.remove('hidden');
}
function closeChecklistSubmissionDetailView() {
  document.getElementById('checklistSubmissionDetailModal').classList.add('hidden');
  document.getElementById('checklistSubmissionDetailBody').innerHTML = '';
}
function renderChecklistSubmissionDetailBody(sub, template) {
  const resultBadge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${sub.hasCriticalFail ? 'bg-red-100 text-red-700' : sub.isPassed === false ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}">
      ${sub.scorePercent != null ? sub.scorePercent.toFixed(1) + '% · ' : ''}${sub.hasCriticalFail ? 'Lỗi nghiêm trọng' : (sub.isPassed === false ? 'Không đạt' : (sub.isPassed === true ? 'Đạt' : '—'))}
    </span>`;
  const summary = `
    <div class="flex items-start justify-between gap-2 flex-wrap bg-gray-50 rounded p-2 text-xs">
      <div class="space-y-0.5">
        <div><b>Siêu thị:</b> ${escapeHtml(sub.storeCode)}</div>
        <div><b>Người làm:</b> ${escapeHtml(sub.submittedByName || '')}</div>
        <div><b>Nộp lúc:</b> ${escapeHtml(sub.submittedAt || '')}</div>
      </div>
      ${resultBadge}
    </div>`;
  const body = template.templateKind === 'DEDUCTION' ? renderChecklistSubmissionDetailDeductionBody(sub, template) : renderChecklistSubmissionDetailQaBody(sub, template);
  const storeResponse = sub.storeResponseText ? `<div class="text-xs text-gray-600 bg-sky-50 rounded p-2">💬 Phản hồi siêu thị: ${escapeHtml(sub.storeResponseText)}</div>` : '';
  return summary + '<div class="space-y-2">' + body + '</div>' + storeResponse;
}
function renderChecklistSubmissionDetailQaBody(sub, template) {
  const visibleQuestions = computeChecklistVisibleQuestionsClient(template, sub.answers);
  const answersByQ = new Map((sub.answers || []).map(a => [a.questionId, a]));
  return visibleQuestions.map(q => {
    const ans = answersByQ.get(q.id) || { optionIds: [], note: '', deadline: '', attachments: [] };
    const selectedTexts = (q.options || []).filter(o => (ans.optionIds || []).includes(o.id))
      .map(o => escapeHtml(o.text) + (o.isCriticalFail ? ' <span class="text-red-600 font-bold">(Lỗi nghiêm trọng)</span>' : ''));
    return `
    <div class="border rounded p-3 space-y-1.5">
      <div class="font-semibold text-gray-800 text-sm">${escapeHtml(q.text)} ${q.isRequired ? '<span class="text-red-500">*</span>' : ''}</div>
      <div class="text-xs text-gray-700">${selectedTexts.length ? '✅ ' + selectedTexts.join(', ') : '<span class="text-gray-400 italic">Chưa trả lời</span>'}</div>
      ${ans.note ? `<div class="text-[11px] text-gray-600 bg-gray-50 rounded p-1.5">💬 Kiến nghị: ${escapeHtml(ans.note)}</div>` : ''}
      ${ans.deadline ? `<div class="text-[11px] text-gray-600">⏰ Thời hạn xử lý: ${escapeHtml(formatDateVN(ans.deadline))}</div>` : ''}
      <div class="flex flex-wrap gap-2">${renderChecklistAttachmentThumbnails(ans.attachments)}</div>
    </div>`;
  }).join('');
}
function renderChecklistSubmissionDetailDeductionBody(sub, template) {
  const deductionsByCriteria = new Map((sub.deductions || []).map(d => [d.criteriaId, d]));
  return (template.categories || []).map(cat => `
    <div class="bg-rose-50 border border-rose-200 rounded p-3 space-y-2">
      <div class="font-bold text-gray-800 text-sm">${escapeHtml(cat.name)} <span class="text-rose-600 font-normal">(tối đa ${cat.maxDeduction} điểm)</span></div>
      ${(cat.subItems || []).map(sub2 => `
        <div class="pl-3 border-l-2 border-rose-200 space-y-2">
          <div class="font-semibold text-gray-700 text-xs">${escapeHtml(sub2.name)}</div>
          ${(sub2.criteria || []).map(c => {
            const d = deductionsByCriteria.get(c.id);
            return `
            <div class="bg-white border rounded p-2 space-y-1">
              <div class="text-xs text-gray-800">${escapeHtml(c.description)}</div>
              <div class="text-xs ${d && d.deductedPoints > 0 ? 'text-red-600 font-bold' : 'text-gray-400 italic'}">${d && d.deductedPoints > 0 ? `Trừ ${d.deductedPoints} điểm` : 'Không trừ điểm'}</div>
              ${d?.description ? `<div class="text-[11px] text-gray-600">📝 ${escapeHtml(d.description)}</div>` : ''}
              ${d?.note ? `<div class="text-[11px] text-gray-600 bg-gray-50 rounded p-1.5">💬 Kiến nghị: ${escapeHtml(d.note)}</div>` : ''}
              ${d?.deadline ? `<div class="text-[11px] text-gray-600">⏰ Thời hạn xử lý: ${escapeHtml(formatDateVN(d.deadline))}</div>` : ''}
              <div class="flex flex-wrap gap-2">${renderChecklistAttachmentThumbnails(d?.attachments)}</div>
            </div>`;
          }).join('')}
        </div>`).join('')}
    </div>`).join('');
}
// renderChecklistAttachmentThumbnails()/viewChecklistAttachmentPhoto() — ảnh minh chứng checklist LUÔN
// là ảnh (input chọn ảnh chỉ accept="image/*", xem renderChecklistPhotoInput()) nên luôn render được
// trực tiếp dạng <img>. Bấm vào mở khung "Protected View" DÙNG CHUNG toàn hệ thống (watermark, chặn tải
// về dễ dàng — xem openFileProtectedView()/module-tailieu.js) thay vì link tải thẳng như ở form làm bài
// (form làm bài cho tải vì đó là CHÍNH người đang làm bài, còn đây có thể là người khác xem lại).
// openFileProtectedView() thuộc cụm "formbuilder-nav" nạp lười — PHẢI qua ensureFnReady() trước khi gọi
// trực tiếp (không đi qua data-op) vì module-checklist.js không đảm bảo cụm đó đã nạp sẵn.
function renderChecklistAttachmentThumbnails(attachments) {
  if (!(attachments || []).length) return '<span class="text-[11px] text-gray-400 italic">Không có ảnh minh chứng.</span>';
  return attachments.map(a => `
    <button type="button" data-op="viewChecklistAttachmentPhoto" data-arg0="${cspArgLiteral(a.fileUrl)}" data-arg1="${cspArgLiteral(a.fileType || '')}" data-arg2="${cspArgLiteral(a.fileName || '')}" class="block" title="Xem ảnh">
      <img src="${escapeHtml(a.fileUrl)}" alt="${escapeHtml(a.fileName || 'ảnh minh chứng')}" class="w-20 h-20 object-cover rounded border hover:ring-2 hover:ring-sky-400" loading="lazy">
    </button>`).join('');
}
function viewChecklistAttachmentPhoto(fileUrl, fileType, fileName) {
  ensureFnReady('openFileProtectedView').then(() => {
    window.openFileProtectedView({ title: `📎 ${fileName || 'Ảnh minh chứng'}`, fileSrc: fileUrl, fileType, fileName });
  }).catch(err => alert('⛔ Không tải được bộ xem ảnh: ' + err.message));
}

// ===================== Sub-tab: Báo Cáo (checklistReportView, RIÊNG cho module này) =====================
// Từ 10/2026: chia 2 tab con "📋 Checklist Siêu Thị/Cửa Hàng" (nội dung cũ) / "🥗 Đánh Giá VSATTP"
// (Dashboard mới) — DÙNG CHUNG đúng 1 quyền checklistReportView (yêu cầu người dùng: "để 1 quyền view là
// xem được hết không cần tách"), không có cờ quyền riêng nào khác cho 2 khối này.
let checklistReportActiveSubTab = 'GENERAL';
// Tab con của 2 báo cáo — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.checklistReport = {
  barId: 'checklistReportPaneBar', rootId: 'checklistReportGeneralPanel', tab: () => checklistReportActiveSubTab,
  panes: { GENERAL: [['OVERVIEW', '📈 Tổng Quan'], ['MISSING', '⏳ Chưa Làm'], ['TOP', '🏆 Xếp Hạng'], ['LIST', '📋 Bài Đã Nộp'], ['EXPORT', '📥 Xuất Theo Mẫu Gốc']] }
};
PANE_GROUPS.checklistVsattp = {
  barId: 'checklistVsattpPaneBar', rootId: 'checklistReportVsattpPanel', tab: () => checklistReportActiveSubTab,
  panes: { VSATTP: [['OVERVIEW', '📈 Tổng Quan'], ['MISSING', '⏳ Chưa Làm'], ['TOP', '🏆 Xếp Hạng'], ['VIOLATION', '🚨 Tỷ Lệ Vi Phạm'], ['LIST', '📋 Bài Đã Nộp']] }
};
function setChecklistReportSubTab(tab) {
  // Mục 0 (10/2026): checkbox độc lập checklistReportGeneral/checklistReportVsattp (module-access, bật/
  // tắt cả tổ chức) — AND thêm đúng quyền THẬT của người này (11/2026 LÀM GỌN: checklistReportView/
  // checklistAtvstpReportView giờ TÁCH RIÊNG, không còn 1 cờ chung gác cả 2 sub-tab như trước).
  const canGeneral = hasModuleAccess(currentUser, 'checklistReportGeneral') && canViewChecklistReportsGeneralClient(currentUser);
  const canVsattp = hasModuleAccess(currentUser, 'checklistReportVsattp') && canViewChecklistReportsAtvstpClient(currentUser);
  // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
  // setItSupportSubTab() v24.77): 2 dòng ternary lồng nhau TRƯỚC ĐÂY có thể quay vòng về ĐÚNG tab vừa bị
  // khoá khi CẢ 2 checkbox checklistReportGeneral/checklistReportVsattp đều tắt (VD tab='GENERAL',
  // !canGeneral -> vì canVsattp cũng false nên nhánh else trả lại 'GENERAL' — y hệt giá trị vừa bị
  // chặn) — panel GENERAL (đã được render sẵn dữ liệu bởi renderChecklistReportTab() TRƯỚC khi gọi hàm
  // này) không bị ẩn đi vì `classList.toggle('hidden', tab !== 'GENERAL')` vẫn khớp. Đổi sang khuôn
  // tabOrder.find() dùng chung — trả `null` khi không còn sibling nào được phép.
  const checklistReportTabOrder = [['GENERAL', canGeneral], ['VSATTP', canVsattp]];
  const curChecklistReportTab = checklistReportTabOrder.find(([k]) => k === tab);
  if (!curChecklistReportTab || !curChecklistReportTab[1]) {
    const fallback = checklistReportTabOrder.find(([, ok]) => ok);
    tab = fallback ? fallback[0] : null;
  }
  checklistReportActiveSubTab = tab;
  document.getElementById('checklistReportGeneralPanel').classList.toggle('hidden', tab !== 'GENERAL');
  document.getElementById('checklistReportVsattpPanel').classList.toggle('hidden', tab !== 'VSATTP');
  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-rose-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnChecklistReportSubGeneral').className = (tab === 'GENERAL' ? activeCls : inactiveCls) + (canGeneral ? '' : ' hidden');
  document.getElementById('btnChecklistReportSubVsattp').className = (tab === 'VSATTP' ? activeCls : inactiveCls) + (canVsattp ? '' : ' hidden');
  if (tab === 'VSATTP') renderChecklistVsattpDashboard();
  renderPaneBar('checklistReport');
  renderPaneBar('checklistVsattp');
}
function renderChecklistReportTab() {
  const sel = document.getElementById('checklistReportTemplateFilter');
  sel.innerHTML = '<option value="">Tất cả</option>' + (DB.checklistTemplates || [])
    .map(t => `<option value="${t.id}">${escapeHtml(t.templateName)}</option>`).join('');
  // Siêu thị (v21.1, "Xuất Theo Mẫu Gốc") — gộp mọi siêu thị TỪNG có bài nộp (kể cả siêu thị không còn
  // trong DB.stores hiện tại) để không bỏ sót dữ liệu lịch sử, cộng thêm DB.stores cho đủ lựa chọn.
  const storeSel = document.getElementById('checklistReportStoreFilter');
  const storeSet = new Set([...(DB.stores || []), ...(DB.checklistSubmissions || []).map(s => s.storeCode)].filter(Boolean));
  storeSel.innerHTML = [...storeSet].sort().map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  const vsattpStoreSel = document.getElementById('checklistVsattpStoreFilter');
  vsattpStoreSel.innerHTML = [...storeSet].sort().map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  applyChecklistReportFilter();
  setChecklistReportSubTab(checklistReportActiveSubTab);
  moduleRefreshLastUpdatedLabel('checklistReportLastUpdated', 'checklist');
}
// Nút "🔄 Làm Mới" (12/2026) — xem chú thích đầy đủ ở refreshChecklistExecuteTab() phía trên. Vẽ lại
// TOÀN BỘ renderChecklistReportTab() (cả 2 panel GENERAL/VSATTP) dù nút chỉ hiện 1 lần, đặt NGOÀI cả 2
// panel ở checklistSection.html.
async function refreshChecklistReportTab() {
  await refreshModuleScreen(document.getElementById('checklistReportRefreshBtn'), renderChecklistReportTab, { lazyGroup: 'checklist' });
}
async function exportChecklistReportByOriginalTemplate() {
  const templateId = document.getElementById('checklistReportTemplateFilter').value;
  if (!templateId) return alert('⛔ Vui lòng chọn ĐÚNG 1 mẫu checklist cụ thể ở bộ lọc "Mẫu Checklist" phía trên trước khi xuất theo mẫu gốc (không hỗ trợ "Tất cả" vì mỗi loại mẫu có cách trình bày khác nhau).');
  const storeCodes = Array.from(document.getElementById('checklistReportStoreFilter').selectedOptions).map(o => o.value);
  const fromDate = document.getElementById('checklistReportFromDate').value;
  const toDate = document.getElementById('checklistReportToDate').value;
  try {
    const res = await fetch('/api/checklist/export-report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ templateId: Number(templateId), storeCodes: storeCodes.length ? storeCodes : null, fromDate: fromDate || null, toDate: toDate || null })
    });
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return alert('⛔ ' + (body.error || 'Không thể xuất file'));
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const t = (DB.checklistTemplates || []).find(x => x.id === Number(templateId));
    link.download = `bao-cao-${(t?.templateCode || 'checklist')}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (e) { alert('⛔ Không thể kết nối tới máy chủ: ' + e.message); }
}
// Nguồn SỰ THẬT client cho suy nhãn "Đạt"/"Không đạt" 1 câu trả lời QA — mirror ĐÚNG
// computeAnswerResultLabel() (lib/checklist.js, dùng khi export Excel) — sửa 1 bên PHẢI soát lại bên kia.
function computeChecklistAnswerResultLabel(question, answer) {
  if (!answer || !(answer.optionIds || []).length) return null;
  const selected = (question.options || []).filter(o => (answer.optionIds || []).includes(o.id));
  const passing = selected.length > 0 && selected.every(o => o.isPassing && !o.isCriticalFail);
  return passing ? 'Đạt' : 'Không đạt';
}
// Top ST/CH "nhiều Không đạt nhất"/"tỷ lệ Đạt cao nhất" — mirror ĐÚNG computeQaStoreStats()/
// computeQaTopLists() (lib/checklist.js). rows: submissions QA đã lọc sẵn (SUBMITTED, đúng bộ lọc trên
// màn hình) — mỗi bài tự tra đúng mẫu gốc qua templateId (gộp được NHIỀU mẫu QA khi bộ lọc để "Tất cả").
function computeChecklistQaStoreStats(rows) {
  const templatesById = new Map((DB.checklistTemplates || []).map(t => [t.id, t]));
  const byStore = new Map();
  rows.forEach(sub => {
    const template = templatesById.get(sub.templateId);
    if (!template || template.templateKind === 'DEDUCTION') return;
    const visible = computeChecklistVisibleQuestionsClient(template, sub.answers);
    const answersByQ = new Map((sub.answers || []).map(a => [a.questionId, a]));
    if (!byStore.has(sub.storeCode)) byStore.set(sub.storeCode, { passed: 0, failed: 0, total: 0 });
    const bucket = byStore.get(sub.storeCode);
    visible.forEach(q => {
      const result = computeChecklistAnswerResultLabel(q, answersByQ.get(q.id));
      if (result === null) return;
      bucket.total += 1;
      if (result === 'Đạt') bucket.passed += 1; else bucket.failed += 1;
    });
  });
  return byStore;
}
function computeChecklistQaTopLists(storeStats, limit) {
  const entries = [...storeStats.entries()].map(([storeCode, s]) => ({ storeCode, ...s, passRate: s.total > 0 ? (s.passed / s.total) * 100 : null }));
  const topIssues = entries.filter(e => e.failed > 0).sort((a, b) => b.failed - a.failed).slice(0, limit);
  const topHonor = entries.filter(e => e.passRate != null).sort((a, b) => b.passRate - a.passRate).slice(0, limit);
  return { topIssues, topHonor };
}
function renderChecklistTopList(elId, list, valueKey, valueSuffix) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!list.length) { el.innerHTML = '<p class="text-[11px] text-gray-400 italic">Không có dữ liệu.</p>'; return; }
  const maxVal = Math.max(...list.map(r => r[valueKey]));
  el.innerHTML = list.map(r => `
    <div class="flex items-center gap-2 text-[11px]">
      <span class="flex-1 truncate" title="${escapeHtml(r.storeCode)}">${escapeHtml(r.storeCode)}</span>
      <div class="w-24 h-2.5 bg-gray-100 rounded overflow-hidden"><div class="h-full bg-rose-500" data-style="width:${maxVal > 0 ? (r[valueKey] / maxVal * 100).toFixed(1) : 0}%"></div></div>
      <span class="font-mono font-bold w-14 text-right">${valueSuffix === '%' ? r[valueKey].toFixed(1) : r[valueKey]}${valueSuffix}</span>
    </div>`).join('');
  applyDataStyles(el);
}
// "Đạt Chung Theo Siêu Thị" (10/2026) — mirror ĐÚNG computeChecklistStoreOverallPass() (lib/checklist.js):
// siêu thị làm bao nhiêu mẫu STORE_SELF tuỳ ý trong kỳ, "Đạt" tính TRÊN SỐ MẪU ĐÃ HOÀN THÀNH (không phải
// tổng số mẫu đang ACTIVE) — sửa 1 bên PHẢI soát lại bên kia.
function computeChecklistStoreOverallPassClient(submissions) {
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
// Parse "YYYY-MM-DD" (giá trị <input type="date"> checklistReportFromDate/ToDate gửi lên) thành Date ở
// NỬA ĐÊM GIỜ ĐỊA PHƯƠNG — mirror ĐÚNG parseFilterDateLocal() (routes/checklist.js, server) — KHÔNG dùng
// thẳng new Date("YYYY-MM-DD") (LUÔN parse theo UTC theo đặc tả ECMA-262, lệch múi giờ máy chủ VN +7 so
// với parseChecklistSubmittedAtDate() bên dưới — hậu quả: lọc "từ ngày X đến ngày X" loại nhầm TOÀN BỘ
// bài nộp của chính ngày X, xem chú thích đầy đủ tại parseISODateOnly() ở lib/recordActions.js).
function parseChecklistFilterDateLocal(str) {
  if (!str) return null;
  const m = String(str).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}
// (11/2026) Tính "kết quả hiệu lực" cho 1 bài nộp phục vụ RIÊNG khối "Đạt Chung Theo Siêu Thị" — KHÔNG đổi
// `s.isPassed`/`s.scorePercent` gốc (vẫn hiển thị nguyên trạng ở bảng chi tiết/Top 5/thẻ số khác). Trả về
// bản sao của `s` với `isPassed` đã suy lại nếu gốc là null, hoặc `null` (loại khỏi "Đạt Chung" hẳn) nếu
// không có cách nào suy ra Đạt/Không đạt — xem chú thích đầy đủ tại nơi gọi (getChecklistStoreSelfQaRowsForPeriod()).
function resolveChecklistEffectiveVerdict(sub, templatesById) {
  if (sub.isPassed === true || sub.isPassed === false) return sub;
  const template = templatesById.get(sub.templateId);
  const threshold = template?.passThreshold;
  if (threshold == null) return null;
  const percent = sub.scorePercent != null ? sub.scorePercent
    : (sub.totalVisibleCount ? (sub.passedCount / sub.totalVisibleCount) * 100 : null);
  if (percent == null) return null;
  return Object.assign({}, sub, { isPassed: percent >= threshold });
}
// Lấy mọi bài nộp STORE_SELF/QA (khác DEDUCTION — Dashboard VSATTP tính riêng) trong đúng khoảng ngày
// fromDate/toDate — mirror khuôn getChecklistVsattpFilteredSubmissions() bên dưới, dùng
// parseChecklistSubmittedAtDate() (hàm ĐÃ đúng, khác applyChecklistReportFilter() phía dưới TỪNG lấy
// nhầm token giờ làm ngày — ĐÃ VÁ, xem chú thích đầy đủ tại parseChecklistSubmittedAtDate()).
// `templateId` (11/2026, theo phản hồi người dùng — báo cáo thật "Đạt Chung" hiện tỉ lệ thấp bất thường so
// với bảng chi tiết bên dưới): TRƯỚC ĐÂY hàm này CỐ Ý bỏ qua bộ lọc "Mẫu Checklist" phía trên, LUÔN
// gộp TẤT CẢ mẫu STORE_SELF của 1 siêu thị trong kỳ — gây hiểu nhầm khi người dùng đã chọn lọc rõ 1 mẫu cụ
// thể ở trên (bảng chi tiết bên dưới tôn trọng bộ lọc đó, điểm cao) nhưng "Đạt Chung" vẫn âm thầm gộp cả
// NHỮNG MẪU KHÁC không hiện trên màn hình (có thể đang Không Đạt) vào kết quả — khiến 2 khối trông như lệch
// nhau dù cả 2 đều tính đúng theo đúng tập dữ liệu CỦA RIÊNG NÓ. Từ nay: nếu người dùng ĐÃ chọn cụ thể 1 mẫu
// (`templateId` có giá trị) thì CHỈ tính trên mẫu đó (khớp đúng bảng chi tiết); chỉ gộp TẤT CẢ mẫu như cũ khi
// bộ lọc đang để "Tất cả" (`templateId` rỗng/null).
function getChecklistStoreSelfQaRowsForPeriod(fromDate, toDate, templateId) {
  const templatesById = new Map((DB.checklistTemplates || []).map(t => [t.id, t]));
  let rows = (DB.checklistSubmissions || []).filter(s => {
    if (s.status !== 'SUBMITTED') return false;
    const t = templatesById.get(s.templateId);
    return t && t.templateType === 'STORE_SELF' && t.templateKind !== 'DEDUCTION';
  });
  if (templateId) rows = rows.filter(s => s.templateId === Number(templateId));
  // SỬA 11/2026 (ĐỢT 2, báo cáo thật người dùng — "0.0%", "Chưa đạt" cho MỌI siêu thị dù bảng chi tiết
  // cùng màn hiện điểm 91-100%): các mẫu SCORED CHƯA cấu hình "Ngưỡng Đạt (%)" lúc bài được chấm luôn lưu
  // isPassed=scorePercent=null VĨNH VIỄN cho bài đó (xem computeChecklistScoring(), lib/checklist.js) —
  // "Đạt Chung" trước đây đọc thẳng s.isPassed nên coi MỌI bài null này là "Chưa đạt" (false), dù bảng chi
  // tiết (formatChecklistReportScoreCell/formatChecklistReportResultCell) chỉ hiện % suy từ
  // passedCount/totalVisibleCount để tham khảo, không khẳng định Đạt/Không đạt. Từ nay: tính lại 1 "kết quả
  // hiệu lực" theo đúng Ngưỡng Đạt (%) mẫu ĐANG cấu hình HIỆN TẠI (dù threshold được admin thêm SAU khi bài
  // đã nộp) — xem resolveChecklistEffectiveVerdict(). Bài nào vẫn không có cách nào suy ra Đạt/Không đạt
  // (mẫu chưa từng cấu hình ngưỡng) bị LOẠI KHỎI "Đạt Chung" hẳn (coi như mẫu không có khả năng chấm —
  // KHÔNG được tính là "đã hoàn thành nhưng Không đạt", tránh hạ oan tỉ lệ của siêu thị).
  rows = rows.map(s => resolveChecklistEffectiveVerdict(s, templatesById)).filter(Boolean);
  const from = fromDate ? parseChecklistFilterDateLocal(fromDate) : null;
  const to = toDate ? parseChecklistFilterDateLocal(toDate) : null;
  if (from || to) {
    rows = rows.filter(s => {
      const d = parseChecklistSubmittedAtDate(s.submittedAt);
      if (!d) return true;
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
  }
  return rows;
}
function renderChecklistStoreOverallPass(storeStats, templateId) {
  const el = document.getElementById('checklistReportStoreOverallWrap');
  if (!el) return;
  if (!storeStats.length) {
    el.innerHTML = '<p class="text-[11px] text-gray-400 italic">Chưa có siêu thị nào nộp checklist "Thường" trong khoảng ngày đang lọc.</p>';
    return;
  }
  const passCount = storeStats.filter(s => s.overallStatus === 'PASS').length;
  // (11/2026) Chú thích rõ phạm vi tính — tránh hiểu nhầm lệch với bảng chi tiết như báo cáo thật của người
  // dùng: khi ĐANG lọc 1 mẫu cụ thể, nói rõ CHỈ tính trên mẫu đó; khi "Tất cả", nói rõ đang GỘP mọi mẫu.
  const scopeNote = templateId
    ? 'tính trên ĐÚNG mẫu Checklist đang lọc ở trên (khớp bảng chi tiết bên dưới).'
    : 'gộp TẤT CẢ các mẫu Checklist "Thường" siêu thị đã nộp trong kỳ (đang để "Tất cả" ở bộ lọc Mẫu Checklist) — đạt 1 mẫu nhưng chưa đạt mẫu khác vẫn tính Chưa Đạt Chung.';
  el.innerHTML = `
    <p class="text-[11px] text-gray-500 mb-2"><span class="font-bold text-emerald-700">${passCount}/${storeStats.length}</span> siêu thị Đạt Chung — ${scopeNote}</p>
    <table class="w-full text-xs border-collapse">
      <thead><tr class="border-b text-left text-gray-500">
        <th class="p-1.5">Siêu Thị</th><th class="p-1.5 text-center">Đã Hoàn Thành</th><th class="p-1.5 text-center">Đạt</th><th class="p-1.5 text-center">Tỉ Lệ</th><th class="p-1.5 text-center">Đạt Chung</th>
      </tr></thead>
      <tbody>${storeStats.map(s => `<tr class="border-b">
        <td class="p-1.5">${escapeHtml(s.storeCode)}</td>
        <td class="p-1.5 text-center">${s.completedCount}</td>
        <td class="p-1.5 text-center">${s.passedCount}</td>
        <td class="p-1.5 text-center">${s.passRate != null ? s.passRate.toFixed(1) + '%' : '—'}</td>
        <td class="p-1.5 text-center">${s.overallStatus === 'PASS' ? '<span class="text-emerald-700 font-bold">✓ Đạt</span>' : '<span class="text-red-700 font-bold">✗ Chưa đạt</span>'}</td>
      </tr>`).join('')}</tbody>
    </table>`;
}
// "Đã làm/Chưa làm checklist theo ngày/tháng" — mirror ĐÚNG computeChecklistCoverage() (lib/checklist.js).
// allStoreCodes: TOÀN BỘ đơn vị đang hoạt động (DB.stores) — KHÔNG union thêm siêu thị lịch sử.
function computeChecklistCoverageClient(allStoreCodes, rows) {
  const doneSet = new Set(rows.map(s => s.storeCode));
  const doneCodes = allStoreCodes.filter(c => doneSet.has(c));
  const notDoneCodes = allStoreCodes.filter(c => !doneSet.has(c));
  const byDay = new Map(), byMonth = new Map();
  let dayOrder = [], monthOrder = [];
  rows.forEach(s => {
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
function renderChecklistCoverageBlock(prefix, coverage) {
  document.getElementById(`${prefix}DoneCount`).innerText = coverage.doneCodes.length;
  document.getElementById(`${prefix}NotDoneCount`).innerText = coverage.notDoneCodes.length;
  const listEl = document.getElementById(`${prefix}NotDoneList`);
  listEl.innerHTML = coverage.notDoneCodes.length
    ? coverage.notDoneCodes.map(c => `<span class="inline-block bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mr-1 mb-1">${escapeHtml(c)}</span>`).join('')
    : '<p class="italic text-gray-400">Tất cả đơn vị đang hoạt động đều đã làm checklist trong bộ lọc đang chọn.</p>';
  const renderPeriodTable = (elId, list, labelKey) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = list.length
      ? `<table class="w-full"><tbody>${list.map(r => `<tr class="border-b"><td class="py-0.5">${escapeHtml(r[labelKey])}</td><td class="py-0.5 text-right font-mono font-bold">${r.count}</td></tr>`).join('')}</tbody></table>`
      : '<p class="italic text-gray-400">Không có dữ liệu.</p>';
  };
  renderPeriodTable(`${prefix}ByDay`, coverage.byDay, 'date');
  renderPeriodTable(`${prefix}ByMonth`, coverage.byMonth, 'month');
}
function applyChecklistReportFilter() {
  const templateId = document.getElementById('checklistReportTemplateFilter').value;
  const fromDate = document.getElementById('checklistReportFromDate').value;
  const toDate = document.getElementById('checklistReportToDate').value;
  let rows = (DB.checklistSubmissions || []).filter(s => s.status === 'SUBMITTED');
  if (templateId) rows = rows.filter(s => s.templateId === Number(templateId));
  // LỖI ĐÃ VÁ (11/2026, người dùng báo lọc ngày không ra dữ liệu dù siêu thị đã nộp đúng ngày đó): bản cũ
  // lấy `submittedAt.split(' ')[0]` (submittedAt lưu dạng "HH:MM:SS D/M/YYYY" — token ĐẦU là GIỜ, không
  // phải ngày) rồi cố parse "HH:MM:SS" như "YYYY-MM-DD" -> luôn ra Invalid Date -> so sánh luôn false ->
  // MỌI bài nộp bị loại bất cứ khi nào có đặt bộ lọc ngày. Dùng đúng parseChecklistSubmittedAtDate() (lấy
  // đúng token ngày) + parseChecklistFilterDateLocal() (parse fromDate/toDate theo giờ địa phương, tránh
  // lệch múi giờ UTC — xem chú thích đầy đủ tại 2 hàm đó).
  const from = fromDate ? parseChecklistFilterDateLocal(fromDate) : null;
  const to = toDate ? parseChecklistFilterDateLocal(toDate) : null;
  if (from || to) {
    rows = rows.filter(s => {
      const d = parseChecklistSubmittedAtDate(s.submittedAt);
      if (!d) return true;
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
  }
  checklistReportFilteredRows = rows;

  // Top xếp hạng + Coverage (10/2026) — CHỈ áp dụng cho mẫu QA (mẫu DEDUCTION có Dashboard VSATTP riêng,
  // xem renderChecklistVsattpDashboard() bên dưới) — lọc lại từ `rows` (đã áp fromDate/toDate/templateId).
  const templatesById = new Map((DB.checklistTemplates || []).map(t => [t.id, t]));
  const qaRows = rows.filter(s => templatesById.get(s.templateId)?.templateKind !== 'DEDUCTION');
  const storeStats = computeChecklistQaStoreStats(qaRows);
  const { topIssues, topHonor } = computeChecklistQaTopLists(storeStats, 5);
  renderChecklistTopList('checklistReportTopIssues', topIssues, 'failed', ' câu');
  renderChecklistTopList('checklistReportTopHonor', topHonor, 'passRate', '%');
  const coverage = computeChecklistCoverageClient(DB.stores || [], qaRows);
  renderChecklistCoverageBlock('checklistReportCoverage', coverage);

  // "Đạt Chung Theo Siêu Thị" (10/2026, SỬA 11/2026 theo phản hồi người dùng — xem chú thích đầy đủ tại
  // getChecklistStoreSelfQaRowsForPeriod()): CỐ Ý KHÔNG dùng `qaRows` ở trên (đã bị lọc theo 1 mẫu nếu bộ
  // lọc "Mẫu Checklist" đang chọn cụ thể LẪN theo templateKind!=='DEDUCTION' chung) — tự lấy lại qua
  // getChecklistStoreSelfQaRowsForPeriod(), nhưng từ nay CÓ truyền `templateId` đang chọn: nếu người dùng
  // đã lọc đúng 1 mẫu cụ thể, "Đạt Chung" chỉ tính trên mẫu đó (khớp đúng bảng chi tiết bên dưới); để trống
  // ("Tất cả") thì vẫn gộp mọi mẫu STORE_SELF/QA của siêu thị trong kỳ như trước.
  const storeOverallRows = getChecklistStoreSelfQaRowsForPeriod(fromDate, toDate, templateId);
  renderChecklistStoreOverallPass(computeChecklistStoreOverallPassClient(storeOverallRows), templateId);

  const total = rows.length;
  const passed = rows.filter(r => r.isPassed === true).length;
  const criticalFail = rows.filter(r => r.hasCriticalFail).length;
  // "Điểm trung bình" chỉ tính trên các bài CÓ chấm điểm (scorePercent != null) — checklist PASS_FAIL_ONLY
  // (v20.9) không có % nên KHÔNG được tính là 0 vào trung bình (sẽ kéo lệch sai số liệu của các checklist
  // khác trong cùng bộ lọc "Tất cả"), và hiện "—" nếu KHÔNG có bài nào trong bộ lọc có chấm điểm.
  const scoredRows = rows.filter(r => r.scorePercent != null);
  const avgScoreLabel = scoredRows.length ? (scoredRows.reduce((sum, r) => sum + r.scorePercent, 0) / scoredRows.length).toFixed(1) + '%' : '—';
  document.getElementById('checklistReportStatsWrap').innerHTML = `
    <div class="bg-white border rounded p-3 text-center"><div class="text-2xl font-bold text-gray-800">${total}</div><div class="text-[11px] text-gray-500">Bài đã nộp</div></div>
    <div class="bg-white border rounded p-3 text-center"><div class="text-2xl font-bold text-emerald-600">${avgScoreLabel}</div><div class="text-[11px] text-gray-500">Điểm trung bình</div></div>
    <div class="bg-white border rounded p-3 text-center"><div class="text-2xl font-bold text-sky-600">${total ? ((passed / total) * 100).toFixed(1) : 0}%</div><div class="text-[11px] text-gray-500">Tỉ lệ Đạt</div></div>
    <div class="bg-white border rounded p-3 text-center"><div class="text-2xl font-bold text-red-600">${criticalFail}</div><div class="text-[11px] text-gray-500">Lỗi nghiêm trọng</div></div>
  `;
  const tableEl = document.getElementById('checklistReportTableWrap');
  if (!rows.length) { tableEl.innerHTML = '<p class="text-xs text-gray-400 italic">Không có dữ liệu phù hợp bộ lọc.</p>'; return; }
  tableEl.innerHTML = `<table class="w-full text-xs border-collapse">
    <thead><tr class="border-b text-left text-gray-500">
      <th class="p-1.5">Checklist</th><th class="p-1.5">Siêu Thị</th><th class="p-1.5">Người Làm</th><th class="p-1.5">Ngày Nộp</th><th class="p-1.5">Đã Trả Lời/Đạt</th><th class="p-1.5">Điểm</th><th class="p-1.5">Kết Quả</th><th class="p-1.5"></th>
    </tr></thead>
    <tbody>${rows.map(r => `<tr class="border-b">
      <td class="p-1.5">${escapeHtml(r.templateName)}</td><td class="p-1.5">${escapeHtml(r.storeCode)}</td><td class="p-1.5">${escapeHtml(r.submittedByName || '')}</td>
      <td class="p-1.5">${escapeHtml(r.submittedAt || '')}</td><td class="p-1.5">${formatChecklistAnswerBreakdown(r)}</td>
      <td class="p-1.5">${formatChecklistReportScoreCell(r)}</td>
      <td class="p-1.5">${formatChecklistReportResultCell(r)}</td>
      <td class="p-1.5"><button type="button" data-op="openChecklistSubmissionDetailView" data-arg0="${r.id}" class="px-2 py-0.5 rounded text-[11px] font-bold bg-sky-600 text-white hover:bg-sky-700 whitespace-nowrap">🔍 Chi tiết</button></td>
    </tr>`).join('')}</tbody>
  </table>`;
}
// "Đã trả lời X/Y câu, Z câu đạt" (11/2026 ĐỢT 2, theo yêu cầu người dùng "không có cột đã làm đánh giá
// hay gì?") — X=answeredCount (đã trả lời), Y=totalVisibleCount (tổng số câu hiển thị, câu không bắt
// buộc bị bỏ qua không tính), Z=passedCount (số câu được chọn đáp án Đạt). "—" cho bài nộp trước khi có
// field này (answeredCount null) hoặc mẫu DEDUCTION (không có khái niệm câu hỏi Đạt/Không đạt riêng lẻ).
function formatChecklistAnswerBreakdown(r) {
  if (r.answeredCount == null || r.totalVisibleCount == null) return '—';
  return `${r.answeredCount}/${r.totalVisibleCount} câu, ${r.passedCount} đạt`;
}
// Điểm/Kết Quả cho checklist PASS_FAIL_ONLY CHƯA cấu hình passThreshold (11/2026 ĐỢT 3, theo yêu cầu
// người dùng — xem computeChecklistScoring() ở lib/checklist.js: mẫu này CỐ Ý để scorePercent/isPassed
// = null khi admin chưa đặt ngưỡng, tránh hiện % bất ngờ). Người dùng muốn 2 cột này LUÔN có giá trị, suy
// trực tiếp từ passedCount/totalVisibleCount (đã tính sẵn cho mọi chế độ) khi scorePercent/isPassed gốc
// là null — KHÔNG đụng tới hiển thị khi 2 field gốc ĐÃ có giá trị thật (DEDUCTION hoặc SCORED/PASS_FAIL_
// ONLY đã cấu hình ngưỡng vẫn giữ nguyên hành vi cũ).
function formatChecklistReportScoreCell(r) {
  if (r.scorePercent != null) return r.scorePercent.toFixed(1) + '%';
  if (r.totalVisibleCount) return ((r.passedCount / r.totalVisibleCount) * 100).toFixed(1) + '%';
  return '—';
}
function formatChecklistReportResultCell(r) {
  if (r.hasCriticalFail) return '🔴 Lỗi nghiêm trọng';
  if (r.isPassed === false) return '🟡 Không đạt';
  if (r.isPassed === true) return '🟢 Đạt';
  if (r.totalVisibleCount) return `${r.passedCount}/${r.totalVisibleCount} câu`;
  return '—';
}
function exportChecklistReportExcel() {
  const columns = [
    { header: 'Checklist', key: 'templateName', width: 30 },
    { header: 'Siêu Thị', key: 'storeCode', width: 18 },
    { header: 'Người Làm', key: 'submittedByName', width: 22 },
    { header: 'Ngày Nộp', key: 'submittedAt', width: 20 },
    { header: 'Đã Trả Lời/Đạt', key: 'answerBreakdown', width: 18 },
    { header: 'Điểm (%)', key: 'scorePercent', width: 12 },
    { header: 'Lỗi Nghiêm Trọng', key: 'hasCriticalFailLabel', width: 16 },
    { header: 'Kết Quả', key: 'isPassedLabel', width: 12 }
  ];
  const rows = checklistReportFilteredRows.map(r => ({
    templateName: r.templateName, storeCode: r.storeCode, submittedByName: r.submittedByName,
    submittedAt: r.submittedAt, answerBreakdown: formatChecklistAnswerBreakdown(r),
    scorePercent: r.scorePercent != null ? Number(r.scorePercent.toFixed(1)) : '',
    hasCriticalFailLabel: r.hasCriticalFail ? 'Có' : 'Không', isPassedLabel: r.isPassed === true ? 'Đạt' : (r.isPassed === false ? 'Không đạt' : '')
  }));
  downloadXlsxFromServer('bao-cao-checklist.xlsx', 'Báo Cáo Checklist', columns, rows);
}

// ===================== Dashboard "🥗 Đánh Giá VSATTP" (10/2026, yêu cầu người dùng) =====================
// Client mirror THUẦN HIỂN THỊ cho lib/checklist.js::computeVsattpDashboardData() (server, dùng khi xuất
// Excel — nguồn sự thật) — sửa 1 bên PHẢI soát lại bên kia. Áp dụng cho MỌI mẫu templateKind==='DEDUCTION'
// (không hardcode riêng tên "VSATTP" — xác nhận người dùng 10/2026).
// parseSubmittedAtDate() — mirror ĐÚNG parseSubmittedAtDate() ở routes/checklist.js: submittedAt lưu
// dạng nowVN() = "HH:MM:SS D/M/YYYY" (new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) — NGÀY Ở TOKEN THỨ 2 (index 1
// sau split(' '), không phải token đầu/index 0 — token đầu là GIỜ. applyChecklistReportFilter() phía trên
// (file này) ĐÃ VÁ (11/2026) để dùng chung đúng hàm này thay vì tự lấy nhầm token đầu (giờ) làm ngày như
// trước — không còn 2 bản logic lệch nhau nữa.
function parseChecklistSubmittedAtDate(submittedAt) {
  const datePart = String(submittedAt || '').trim().split(' ')[1];
  if (!datePart) return null;
  const [d, m, y] = datePart.split('/').map(Number);
  if (!d || !m || !y) return null;
  return new Date(y, m - 1, d);
}
function getChecklistVsattpFilteredSubmissions(fromDate, toDate, storeCodes) {
  const deductionTemplateIds = new Set((DB.checklistTemplates || []).filter(t => t.templateKind === 'DEDUCTION').map(t => t.id));
  let rows = (DB.checklistSubmissions || []).filter(s => s.status === 'SUBMITTED' && deductionTemplateIds.has(s.templateId));
  const from = fromDate ? parseChecklistFilterDateLocal(fromDate) : null;
  const to = toDate ? parseChecklistFilterDateLocal(toDate) : null;
  if (from || to) {
    rows = rows.filter(s => {
      const d = parseChecklistSubmittedAtDate(s.submittedAt);
      if (!d) return true; // không parse được ngày -> không loại (an toàn, khớp hành vi applyChecklistReportFilter())
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
  }
  if (storeCodes && storeCodes.length) rows = rows.filter(s => storeCodes.includes(s.storeCode));
  return rows;
}
function computeChecklistVsattpStoreAverages(submissions) {
  const byStore = new Map();
  submissions.forEach(s => {
    if (s.scorePercent == null) return;
    if (!byStore.has(s.storeCode)) byStore.set(s.storeCode, []);
    byStore.get(s.storeCode).push(s.scorePercent);
  });
  const result = new Map();
  byStore.forEach((scores, storeCode) => result.set(storeCode, scores.reduce((a, b) => a + b, 0) / scores.length));
  return result;
}
function splitChecklistVsattpStoresByType(storeCodes) {
  const types = DB.storeTypes || {};
  const st = [], ch = [], unclassified = [];
  for (const code of storeCodes) {
    if (types[code] === 'ST') st.push(code);
    else if (types[code] === 'CH') ch.push(code);
    else unclassified.push(code);
  }
  return { st, ch, unclassified };
}
function computeChecklistVsattpTopList(avgMap, storeCodes, direction, limit) {
  const rows = storeCodes.map(code => ({ storeCode: code, avg: avgMap.get(code) })).filter(r => r.avg != null);
  rows.sort((a, b) => direction === 'high' ? b.avg - a.avg : a.avg - b.avg);
  return rows.slice(0, limit);
}
function computeChecklistVsattpViolationRates(submissions, storeCodesOfType) {
  const storeSet = new Set(storeCodesOfType);
  const templatesById = new Map((DB.checklistTemplates || []).map(t => [t.id, t]));
  const byCriteria = new Map();
  submissions.forEach(s => {
    if (!storeSet.has(s.storeCode)) return;
    const template = templatesById.get(s.templateId);
    if (!template) return;
    const labelById = new Map();
    (template.categories || []).forEach(cat => (cat.subItems || []).forEach(sub => (sub.criteria || []).forEach(c => {
      labelById.set(c.id, c.description);
    })));
    (s.deductions || []).forEach(d => {
      if (!(d.deductedPoints > 0)) return;
      const key = s.templateId + ':' + d.criteriaId;
      if (!byCriteria.has(key)) byCriteria.set(key, { label: labelById.get(d.criteriaId) || '(Tiêu chí đã bị xoá khỏi mẫu)', stores: new Set() });
      byCriteria.get(key).stores.add(s.storeCode);
    });
  });
  const denom = storeSet.size;
  const rows = [...byCriteria.values()].map(v => ({ label: v.label, count: v.stores.size, pct: denom > 0 ? (v.stores.size / denom * 100) : 0 }));
  rows.sort((a, b) => b.pct - a.pct);
  return { rows, denom };
}
// Top ST/CH theo SỐ LẦN VI PHẠM (10/2026) — mirror ĐÚNG vsattpViolationCountPerStore()/
// vsattpTopByViolationCount() (lib/checklist.js), SONG SONG Top điểm TB ở trên, KHÔNG thay thế.
function computeChecklistVsattpViolationCountPerStore(submissions, storeCodesOfType) {
  const storeSet = new Set(storeCodesOfType);
  const counts = new Map();
  submissions.forEach(s => {
    if (!storeSet.has(s.storeCode)) return;
    const n = (s.deductions || []).filter(d => d.deductedPoints > 0).length;
    if (n <= 0) return;
    counts.set(s.storeCode, (counts.get(s.storeCode) || 0) + n);
  });
  return counts;
}
function computeChecklistVsattpTopByViolationCount(countMap, storeCodes, limit) {
  const rows = storeCodes.map(code => ({ storeCode: code, count: countMap.get(code) || 0 })).filter(r => r.count > 0);
  rows.sort((a, b) => b.count - a.count);
  return rows.slice(0, limit);
}

function renderChecklistVsattpDashboard() {
  const fromDate = document.getElementById('checklistVsattpFromDate').value;
  const toDate = document.getElementById('checklistVsattpToDate').value;
  const selectedStores = Array.from(document.getElementById('checklistVsattpStoreFilter').selectedOptions).map(o => o.value);
  const subs = getChecklistVsattpFilteredSubmissions(fromDate, toDate, selectedStores);
  renderChecklistVsattpSubmissionsTable(subs);

  const avgMap = computeChecklistVsattpStoreAverages(subs);
  const { st, ch, unclassified } = splitChecklistVsattpStoresByType([...avgMap.keys()]);

  const warnEl = document.getElementById('checklistVsattpUnclassifiedWarn');
  if (unclassified.length) {
    warnEl.classList.remove('hidden');
    warnEl.innerText = `⚠️ ${unclassified.length} đơn vị chưa được phân loại Siêu Thị/Cửa Hàng (${unclassified.join(', ')}) — vào Hệ Thống → Quản Trị → Quản Lý Danh Mục → Danh Mục Siêu Thị để gán loại, nếu không sẽ KHÔNG được tính vào các biểu đồ tách Siêu Thị/Cửa Hàng bên dưới.`;
  } else {
    warnEl.classList.add('hidden');
  }

  const avgOf = (codes) => codes.length ? (codes.reduce((sum, c) => sum + avgMap.get(c), 0) / codes.length).toFixed(1) : '—';
  document.getElementById('checklistVsattpStatsWrap').innerHTML = `
    <div class="bg-emerald-50 p-3 rounded text-center"><div class="text-2xl font-bold text-emerald-700">${st.length}</div><div class="text-[11px] text-gray-500">Siêu Thị đã kiểm tra</div></div>
    <div class="bg-emerald-50 p-3 rounded text-center"><div class="text-2xl font-bold text-emerald-700">${ch.length}</div><div class="text-[11px] text-gray-500">Cửa Hàng đã kiểm tra</div></div>
    <div class="bg-sky-50 p-3 rounded text-center"><div class="text-2xl font-bold text-sky-700">${avgOf(st)}</div><div class="text-[11px] text-gray-500">Điểm TB Siêu Thị</div></div>
    <div class="bg-sky-50 p-3 rounded text-center"><div class="text-2xl font-bold text-sky-700">${avgOf(ch)}</div><div class="text-[11px] text-gray-500">Điểm TB Cửa Hàng</div></div>
  `;

  const renderTop = (elId, list) => {
    const el = document.getElementById(elId);
    if (!list.length) { el.innerHTML = '<p class="text-[11px] text-gray-400 italic">Không có dữ liệu.</p>'; return; }
    el.innerHTML = list.map(r => `
      <div class="flex items-center gap-2 text-[11px]">
        <span class="flex-1 truncate" title="${escapeHtml(r.storeCode)}">${escapeHtml(r.storeCode)}</span>
        <div class="w-24 h-2.5 bg-gray-100 rounded overflow-hidden"><div class="h-full bg-emerald-500" data-style="width:${Math.min(100, r.avg).toFixed(1)}%"></div></div>
        <span class="font-mono font-bold w-10 text-right">${r.avg.toFixed(1)}</span>
      </div>`).join('');
    applyDataStyles(el);
  };
  renderTop('checklistVsattpTopStHigh', computeChecklistVsattpTopList(avgMap, st, 'high', 5));
  renderTop('checklistVsattpTopStLow', computeChecklistVsattpTopList(avgMap, st, 'low', 5));
  renderTop('checklistVsattpTopChHigh', computeChecklistVsattpTopList(avgMap, ch, 'high', 5));
  renderTop('checklistVsattpTopChLow', computeChecklistVsattpTopList(avgMap, ch, 'low', 5));

  // Top theo SỐ LẦN VI PHẠM (10/2026) — SONG SONG Top điểm TB ở trên.
  const violCountSt = computeChecklistVsattpViolationCountPerStore(subs, st);
  const violCountCh = computeChecklistVsattpViolationCountPerStore(subs, ch);
  renderChecklistTopList('checklistVsattpTopStViolation', computeChecklistVsattpTopByViolationCount(violCountSt, st, 5), 'count', ' lần');
  renderChecklistTopList('checklistVsattpTopChViolation', computeChecklistVsattpTopByViolationCount(violCountCh, ch, 5), 'count', ' lần');

  // Dashboard "Đã làm/Chưa làm checklist theo ngày/tháng" (10/2026) — coverage tính trên TOÀN BỘ
  // DB.stores, KHÔNG lọc theo bộ lọc siêu thị đang chọn ở trên (cùng lý do panel GENERAL).
  const coverage = computeChecklistCoverageClient(DB.stores || [], subs);
  renderChecklistCoverageBlock('checklistVsattpCoverage', coverage);

  const renderViol = (elId, violResult) => {
    const el = document.getElementById(elId);
    if (!violResult.rows.length) { el.innerHTML = '<p class="text-[11px] text-gray-400 italic">Không có dữ liệu.</p>'; return; }
    el.innerHTML = violResult.rows.map(r => `
      <div class="grid grid-cols-[1fr_90px_50px] items-center gap-2 text-[11px] border-b py-1">
        <span title="${escapeHtml(r.label)}">${escapeHtml(r.label.length > 100 ? r.label.slice(0, 100) + '…' : r.label)}</span>
        <div class="h-2 bg-red-100 rounded overflow-hidden"><div class="h-full bg-red-500" data-style="width:${r.pct.toFixed(1)}%"></div></div>
        <span class="font-mono font-bold text-red-600 text-right">${r.pct.toFixed(1)}%</span>
      </div>`).join('');
    applyDataStyles(el);
  };
  renderViol('checklistVsattpViolSt', computeChecklistVsattpViolationRates(subs, st));
  renderViol('checklistVsattpViolCh', computeChecklistVsattpViolationRates(subs, ch));
}
// renderChecklistVsattpSubmissionsTable() (12/2026, theo yêu cầu người dùng "quản lý xem được hết các
// checklist VSATTP của nhân viên") — danh sách phẳng từng bài đã nộp KHỚP ĐÚNG bộ lọc đang chọn ở Dashboard
// này, kèm nút "🔍 Chi tiết" (dùng chung openChecklistSubmissionDetailView() với tab Kết Quả & Phản Hồi) —
// tái dùng ĐÚNG 3 hàm format đã có ở bảng phẳng panel GENERAL (formatChecklistAnswerBreakdown()/
// formatChecklistReportScoreCell()/formatChecklistReportResultCell(), định nghĩa phía trên) để không lệch
// cách hiển thị giữa 2 nơi.
function renderChecklistVsattpSubmissionsTable(subs) {
  const el = document.getElementById('checklistVsattpTableWrap');
  if (!el) return;
  if (!subs.length) { el.innerHTML = '<p class="text-xs text-gray-400 italic">Không có dữ liệu phù hợp bộ lọc.</p>'; return; }
  el.innerHTML = `<table class="w-full text-xs border-collapse">
    <thead><tr class="border-b text-left text-gray-500">
      <th class="p-1.5">Checklist</th><th class="p-1.5">Siêu Thị/Cửa Hàng</th><th class="p-1.5">Người Làm</th><th class="p-1.5">Ngày Nộp</th><th class="p-1.5">Điểm</th><th class="p-1.5">Kết Quả</th><th class="p-1.5"></th>
    </tr></thead>
    <tbody>${subs.map(r => `<tr class="border-b">
      <td class="p-1.5">${escapeHtml(r.templateName)}</td><td class="p-1.5">${escapeHtml(r.storeCode)}</td><td class="p-1.5">${escapeHtml(r.submittedByName || '')}</td>
      <td class="p-1.5">${escapeHtml(r.submittedAt || '')}</td>
      <td class="p-1.5">${formatChecklistReportScoreCell(r)}</td>
      <td class="p-1.5">${formatChecklistReportResultCell(r)}</td>
      <td class="p-1.5"><button type="button" data-op="openChecklistSubmissionDetailView" data-arg0="${r.id}" class="px-2 py-0.5 rounded text-[11px] font-bold bg-sky-600 text-white hover:bg-sky-700 whitespace-nowrap">🔍 Chi tiết</button></td>
    </tr>`).join('')}</tbody>
  </table>`;
}
function applyChecklistVsattpFilter() { renderChecklistVsattpDashboard(); }
async function exportChecklistVsattpExcel() {
  const fromDate = document.getElementById('checklistVsattpFromDate').value;
  const toDate = document.getElementById('checklistVsattpToDate').value;
  const storeCodes = Array.from(document.getElementById('checklistVsattpStoreFilter').selectedOptions).map(o => o.value);
  try {
    const res = await fetch('/api/checklist/vsattp-dashboard/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeCodes: storeCodes.length ? storeCodes : null, fromDate: fromDate || null, toDate: toDate || null })
    });
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return alert('⛔ ' + (body.error || 'Không thể xuất file'));
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bao-cao-danh-gia-vsattp.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  } catch (e) { alert('⛔ Không thể kết nối tới máy chủ: ' + e.message); }
}
