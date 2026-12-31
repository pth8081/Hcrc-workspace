// ===================== ĐÀO TẠO (module con "Truyền Thông Nội Bộ" > Đào tạo) =====================
// LMS: Lớp Học (tạo/danh sách/ghi nhận kết quả) + Đăng Ký Của Tôi + Kho Tài Liệu (theo loại) +
// Lộ Trình Thăng Tiến (danh sách lớp bắt buộc, chỉ "Xác nhận" được khi Đạt hết — xem
// confirmCareerPathForEmployee(), lib/recordActions.js) + Ngân Hàng Câu Hỏi.
// Đợt 3: internalTrainingCreate cũ tách thành trainingManage (TOÀN QUYỀN — tạo mới lớp/tài liệu/bài
// test/lộ trình, quản lý roster/kết quả BẤT KỲ lớp nào) + trainingInstruct (KHÔNG tạo lớp/quản lý lộ
// trình/ngân hàng câu hỏi được, chỉ quản lý roster/kết quả của ĐÚNG lớp mình được gán làm giảng viên —
// xem canManageTrainingClassLocal() ngay dưới, mirrors canManageTrainingClass() ở lib/recordActions.js).
// canManageTrainingLocal() dùng cho các hành động KHÔNG theo từng lớp (tạo mới lớp/tài liệu/bài
// test/lộ trình) — CHỈ trainingManage mới được, trainingInstruct KHÔNG đủ.
function canManageTrainingLocal(user) {
  return !!(user.perms?.admin || user.perms?.trainingManage);
}

// Quyền quản lý MỘT lớp học cụ thể (roster/kết quả/sửa nội dung/Bắt Đầu-Kết Thúc Lớp) — mirrors
// canManageTrainingClass() ở lib/recordActions.js Y HỆT (xem "LƯU Ý BẢO TRÌ" đầu file
// lib/createValidation.js: 2 cài đặt độc lập, client/server không import chung được).
function canManageTrainingClassLocal(user, cls) {
  if (user?.perms?.admin || user?.perms?.trainingManage) return true;
  return !!(user?.perms?.trainingInstruct && cls?.instructorUsername && cls.instructorUsername === user.username);
}

// Quyền QUYẾT ĐỊNH (duyệt huỷ, ghi kết quả, chấm bài, xác nhận, đánh giá, cấp chứng chỉ): đúng như máy chủ (lib/recordActions.js) — admin cũng phải có
// quyền Đào Tạo tương ứng, và không ai tự quyết định cho chính mình. Hai hàm ở trên có thêm admin, chỉ dùng cho việc xem, tạo mới và xoá (máy chủ cho admin làm).
const TRAINING_SELF_NOTE = '<span class="text-gray-500 italic text-xs">Cần người quản lý đào tạo khác thực hiện</span>';
const canDecideTraining = (username) => !!currentUser.perms?.trainingManage && username !== currentUser.username;
const canDecideTrainingClass = (cls, username) => username !== currentUser.username && !!(currentUser.perms?.trainingManage || (currentUser.perms?.trainingInstruct && cls?.instructorUsername && cls.instructorUsername === currentUser.username));

// Trạng thái buổi học hiển thị (Đợt 3) — KHÁC hẳn cls.status (còn mở/đóng ĐĂNG KÝ). ONLINE tính SỐNG
// theo giờ hệ thống ngay lúc gọi hàm (không lưu gì — cùng tinh thần pinExpiresAt/publishAt/"Sắp hết
// hạn" tuyển dụng đã có sẵn trong app), OFFLINE đọc thẳng field cls.sessionState đã lưu (chuyển tay qua
// nút Bắt Đầu Lớp/Kết Thúc Lớp — startOfflineTrainingClass()/endOfflineTrainingClass(),
// lib/recordActions.js). Trả về 1 trong 3 giá trị chung: 'SCHEDULED'|'ONGOING'|'ENDED'.
function getTrainingClassSessionState(cls) {
  if (cls.mode === 'OFFLINE') return cls.sessionState || 'SCHEDULED';
  const now = Date.now();
  const start = cls.startTime ? new Date(cls.startTime).getTime() : NaN;
  const end = cls.endTime ? new Date(cls.endTime).getTime() : NaN;
  if (Number.isFinite(start) && now < start) return 'SCHEDULED';
  if (Number.isFinite(end) && now > end) return 'ENDED';
  return 'ONGOING';
}
const TRAINING_SESSION_STATE_LABELS = { SCHEDULED: 'Sắp diễn ra', ONGOING: 'Đang diễn ra', ENDED: 'Đã kết thúc' };

// Trạng thái hiển thị của 1 đăng ký (Đợt 3) — LỚP PHỦ tính toán, KHÔNG đổi trainingRegistrations.result
// gốc (vẫn REGISTERED/PASSED/FAILED/CANCELLED làm nguồn sự thật duy nhất, xem baseline). "Chờ" = đăng ký
// còn REGISTERED và buổi học CHƯA bắt đầu; "Đang học" = REGISTERED và buổi học đã bắt đầu (đang diễn ra
// hoặc đã kết thúc) nhưng chưa có kết quả; "Hoàn thành" = đã có kết quả PASSED/FAILED (kèm sub-badge);
// "Đã hủy" = result CANCELLED, không đụng gì tới sessionState.
function getTrainingRegDisplayStatus(reg, cls) {
  if (reg.result === 'CANCELLED') return { key: 'CANCELLED', label: 'Đã hủy' };
  if (reg.result === 'PASSED' || reg.result === 'FAILED') {
    return { key: 'DONE', label: 'Hoàn thành', sub: reg.result === 'PASSED' ? 'Đạt' : 'Không đạt' };
  }
  const sessionState = cls ? getTrainingClassSessionState(cls) : 'SCHEDULED';
  return sessionState === 'SCHEDULED' ? { key: 'WAITING', label: 'Chờ' } : { key: 'STUDYING', label: 'Đang học' };
}

let activeTrainingLmsTab = 'CLASSES';
// Tab con trong các tab LMS dài — cơ chế dùng chung, xem PANE_GROUPS ở core.js. Người chỉ xem không thấy form
// nhập (class "hidden") nên các tab chỉ còn danh sách sẽ không hiện hàng tab con.
PANE_GROUPS.training = {
  barId: 'trainingPaneBar', rootId: 'internalTrainingLmsSection', tab: () => activeTrainingLmsTab,
  panes: {
    DASHBOARD: [['DASH_MONTH', '📅 Theo Kế Hoạch Tháng'], ['DASH_YEAR', '📈 Tổng Hợp Năm']],
    COURSES: [['COURSES_LIST', '🎓 Danh Sách'], ['COURSES_FORM', '➕ Tạo / Sửa Chương Trình']],
    PLANS: [['PLANS_LIST', '📋 Danh Sách'], ['PLANS_FORM', '➕ Lập Kế Hoạch / Nhập Excel'], ['PLANS_TRACK', '🎯 Theo Dõi Thực Hiện'], ['PLANS_REPORT', '📑 Báo Cáo Năm']],
    DOCS: [['DOCS_LIST', '📁 Danh Sách'], ['DOCS_FORM', '➕ Thêm / Sửa Tài Liệu']],
    PATHS: [['PATHS_LIST', '🪜 Danh Sách'], ['PATHS_FORM', '➕ Tạo / Sửa Lộ Trình']],
    ONBOARDING: [['OB_MINE', '🎒 Lộ Trình Của Tôi'], ['OB_PATHS', '🆕 Lộ Trình Mẫu'], ['OB_ASSIGN', '📋 Phân Công'], ['OB_STAGE3', '🧑‍🏫 Đánh Giá Giai Đoạn 3']],
    TESTS: [['TESTS_LIST', '🧪 Danh Sách'], ['TESTS_FORM', '➕ Tạo / Sửa Bài Test'], ['TESTS_GRADE', '📝 Chấm Nghị Luận']]
  },
  noRemember: ['COURSES_FORM', 'PLANS_FORM', 'DOCS_FORM', 'PATHS_FORM', 'TESTS_FORM'],
  pending: () => ({ TESTS_GRADE: pendingTrainingEssaySubmissions().length, OB_STAGE3: pendingOnboardingStage3().length })
};
function setTrainingLmsTab(tab) {
  // Mục 0 (10/2026): gác CỨNG theo checkbox "0. Quyền Truy Cập Module" riêng của từng tab LMS (xem
  // canAccessTrainingLmsTab(), core.js) — cùng khuôn resolveAccessibleInternalSubTab() ở setInternalSubTab().
  tab = resolveAccessibleTrainingLmsTab(currentUser, tab);
  activeTrainingLmsTab = tab;
  // Reset trang về 1 khi đổi tab con — mỗi tab có moduleKey phân trang riêng (trainingClasses/
  // trainingCourses/trainingPlans/trainingMyRegs/trainingDocuments/careerPaths/trainingTests), tránh
  // giữ lại trang sâu của tab trước.
  ['trainingClasses', 'trainingCourses', 'trainingPlans', 'trainingMyRegs', 'trainingDocuments', 'careerPaths', 'onboardingPaths', 'onboardingProgress', 'trainingTests'].forEach(resetListPage);
  const btnMap = { DASHBOARD: 'btnTrainingLmsDashboard', CLASSES: 'btnTrainingLmsClasses', COURSES: 'btnTrainingLmsCourses', PLANS: 'btnTrainingLmsPlans', MY_REGS: 'btnTrainingLmsMyRegs', DOCS: 'btnTrainingLmsDocs', PATHS: 'btnTrainingLmsPaths', ONBOARDING: 'btnTrainingLmsOnboarding', TESTS: 'btnTrainingLmsTests' };
  Object.entries(btnMap).forEach(([key, btnId]) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const cls = key === tab ? 'px-3 py-1 rounded text-xs font-bold bg-emerald-700 text-white' : 'px-3 py-1 rounded text-xs font-bold bg-gray-200 text-gray-700';
    btn.className = cls + (canAccessTrainingLmsTab(currentUser, key) ? '' : ' hidden');
  });
  document.getElementById('trainingLmsDashboardPanel').classList.toggle('hidden', tab !== 'DASHBOARD');
  document.getElementById('trainingLmsClassesPanel').classList.toggle('hidden', tab !== 'CLASSES');
  document.getElementById('trainingLmsCoursesPanel').classList.toggle('hidden', tab !== 'COURSES');
  document.getElementById('trainingLmsPlansPanel').classList.toggle('hidden', tab !== 'PLANS');
  document.getElementById('trainingLmsMyRegsPanel').classList.toggle('hidden', tab !== 'MY_REGS');
  document.getElementById('trainingLmsDocsPanel').classList.toggle('hidden', tab !== 'DOCS');
  document.getElementById('trainingLmsPathsPanel').classList.toggle('hidden', tab !== 'PATHS');
  document.getElementById('trainingLmsOnboardingPanel').classList.toggle('hidden', tab !== 'ONBOARDING');
  document.getElementById('trainingLmsTestsPanel').classList.toggle('hidden', tab !== 'TESTS');
  // Thu gọn form nhập (10/2026, nút "+ Tạo Lớp Mới"/"✕ Thu Gọn", pattern mẫu mhVendorFormWrap) —
  // #trainingClassForm giờ LUÔN bắt đầu ẨN mỗi khi đổi tab LMS (renderTrainingLms() ở dưới KHÔNG tự mở
  // lại nữa, chỉ còn đổi hiện/ẩn nút "+ Tạo Lớp Mới" theo canManage) — chỉ mở qua openTrainingClassForm().
  document.getElementById('trainingClassForm')?.classList.add('hidden');
  renderTrainingLms();
}

function populateTrainingCategorySelects() {
  const opts = (DB.trainingCategories || []).map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  ['tcCategory', 'tdCategory', 'tccCategory'].forEach(id => {
    const sel = document.getElementById(id);
    if (sel) sel.innerHTML = opts || `<option value="">-- Chưa có loại đào tạo, vào Quản Trị &gt; Quản Lý Danh Mục để thêm --</option>`;
  });
  const filterSel = document.getElementById('trainingDocFilterCategory');
  if (filterSel) filterSel.innerHTML = `<option value="">-- Tất cả loại đào tạo --</option>` + opts;
  const ttSel = document.getElementById('ttCategory');
  if (ttSel) ttSel.innerHTML = `<option value="">-- Không thuộc loại nào --</option>` + opts;
  // tpCategory (11/2026, theo yêu cầu người dùng) — tuỳ chọn lọc Chương Trình ở form Lập Kế Hoạch Đào
  // Tạo, cùng khuôn "-- Tất cả loại đào tạo --" như trainingDocFilterCategory/ttCategory ở trên (KHÔNG
  // bắt buộc chọn, khác hẳn tcCategory/tccCategory).
  const tpCategorySel = document.getElementById('tpCategory');
  if (tpCategorySel) tpCategorySel.innerHTML = `<option value="">-- Tất cả loại đào tạo --</option>` + opts;
}

// Chương Trình (trainingCourses, Đợt 4) — populate dropdown chọn chương trình (tuỳ chọn) ở form tạo
// lớp học (tcCourseId), form thêm tài liệu (tdCourseId) và form lập Kế Hoạch Đào Tạo (tpCourseId, Đợt 5);
// teCourseId (modal Sửa Lớp Học) populate riêng trong openEditTrainingClassModal() cùng khuôn
// teTestId/teDocumentIds (không qua hàm chung này vì cần set lại value đang có sẵn của lớp ngay sau khi
// populate).
function populateTrainingCourseSelects() {
  const opts = DB.trainingCourses.slice().sort((a, b) => b.id - a.id)
    .map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.category)})</option>`).join('');
  ['tcCourseId', 'tdCourseId', 'tpCourseId'].forEach(id => {
    const sel = document.getElementById(id);
    if (sel) sel.innerHTML = `<option value="">-- Không thuộc chương trình nào --</option>` + opts;
  });
  // Bộ lọc Dashboard (tpDashCourseId, Đợt 5) — giữ lại value đang chọn (không reset về "Tất cả" mỗi lần
  // render lại danh mục chương trình), khác dropdown trong form tạo (luôn reset vì mỗi lần mở form là 1
  // lượt lập kế hoạch mới).
  const dashSel = document.getElementById('tpDashCourseId');
  if (dashSel) {
    const prevValue = dashSel.value;
    dashSel.innerHTML = `<option value="">-- Tất cả chương trình --</option>` + opts;
    if (prevValue && DB.trainingCourses.some(c => String(c.id) === prevValue)) dashSel.value = prevValue;
  }
  // tpCourseId vừa được gán NGUYÊN danh sách (không lọc) ở vòng lặp trên — lọc lại ngay theo tpCategory
  // đang chọn (nếu có), xem filterTrainingPlanCourseOptions().
  filterTrainingPlanCourseOptions();
}

// filterTrainingPlanCourseOptions() (11/2026, theo yêu cầu người dùng "chọn Loại Đào Tạo chỉ hiện Chương
// Trình tương ứng") — lọc lại riêng tpCourseId (form Lập Kế Hoạch Đào Tạo) theo tpCategory đang chọn. Gọi
// SAU populateTrainingCourseSelects() (đã dựng option đầy đủ) hoặc qua data-op-change trên tpCategory lúc
// người dùng đổi lựa chọn. Để trống tpCategory = không lọc (hiện mọi chương trình, giữ đúng hành vi cũ).
function filterTrainingPlanCourseOptions() {
  const categorySel = document.getElementById('tpCategory');
  const courseSel = document.getElementById('tpCourseId');
  if (!courseSel) return;
  const category = categorySel ? categorySel.value : '';
  const prevValue = courseSel.value;
  const courses = DB.trainingCourses.slice().sort((a, b) => b.id - a.id)
    .filter(c => !category || c.category === category);
  const opts = courses.map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.category)})</option>`).join('');
  courseSel.innerHTML = `<option value="">-- Không thuộc chương trình nào --</option>` + opts;
  if (prevValue && courses.some(c => String(c.id) === prevValue)) courseSel.value = prevValue;
}

// Đơn Vị (targetDept, trainingPlans Đợt 5) — cùng khuôn rjDept/rjFilterDept (recruitmentJobs): gộp
// DB.depts + DB.stores chung 1 danh sách, không lọc theo scope tạo (lập kế hoạch CHO đơn vị nào là lựa
// chọn tự do của trainingManage, không phải "tạo hồ sơ thay mặt đơn vị khác").
// LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — rà soát <select> danh mục dài): tpTargetDept/
// tpDashTargetDept nâng cấp sang sddSetOptions() (ô tìm-kiếm-gõ-chọn), cùng khuôn rjDept/rjFilterDept
// (module-internalcomms-nhipsong.js/core.js) đã chuyển cùng đợt.
function populateTrainingPlanDeptSelects() {
  const deptOpts = [...DB.depts, ...DB.stores];
  const formSel = document.getElementById('tpTargetDept');
  if (formSel) {
    sddSetOptions('tpTargetDeptDatalist', deptOpts);
    if (formSel.value && !deptOpts.includes(formSel.value)) formSel.value = '';
  }
  const dashSel = document.getElementById('tpDashTargetDept');
  if (dashSel) {
    sddSetOptions('tpDashTargetDeptDatalist', deptOpts);
    if (dashSel.value && !deptOpts.includes(dashSel.value)) dashSel.value = '';
  }
}

// Danh sách checkbox tài liệu dùng chung cho tcDocumentIds/teDocumentIds (12/2026, theo yêu cầu người
// dùng — đổi <select multiple> (Ctrl/Cmd, khó chọn nhiều trên máy tính, không dùng được trên điện thoại)
// sang checkbox từng dòng, cùng khuôn đã dùng ở opStage1DocIds/opStage2DocIds (Lộ Trình Đào Tạo Tân
// Binh) — xem collectCheckboxListIds() bên dưới cho chiều đọc lại lúc submit.
function buildDocCheckboxListHTML(selectedIds) {
  const want = new Set((selectedIds || []).map(String));
  const docs = DB.trainingDocuments.slice().sort((a, b) => b.id - a.id);
  if (!docs.length) return `<p class="text-gray-400 italic px-1">-- Kho tài liệu đang trống --</p>`;
  return docs.map(d => `<label class="flex items-start gap-1.5 py-0.5 px-1 rounded hover:bg-gray-50 cursor-pointer"><input type="checkbox" value="${d.id}" class="mt-0.5" ${want.has(String(d.id)) ? 'checked' : ''}><span>${escapeHtml(d.category)} — ${escapeHtml(d.title)}</span></label>`).join('');
}
// Đọc danh sách id đã tích chọn trong 1 khối checkbox (tcDocumentIds/teDocumentIds/opStage1DocIds/
// opStage2DocIds...) — thay cho .selectedOptions của <select multiple> cũ.
function collectCheckboxListIds(containerIdOrEl) {
  const container = typeof containerIdOrEl === 'string' ? document.getElementById(containerIdOrEl) : containerIdOrEl;
  if (!container) return [];
  return [...container.querySelectorAll('input[type="checkbox"]:checked')].map(c => Number(c.value));
}

function populateTrainingClassMultiSelects() {
  const opts = DB.trainingClasses.slice().sort((a, b) => b.id - a.id)
    .map(c => `<option value="${c.id}">${escapeHtml(c.title)} (${escapeHtml(c.category)}) - ${escapeHtml(c.code || '')}</option>`).join('');
  // tcDocumentIds re-render MỖI LẦN renderTrainingLms() chạy (đổi tab/vào lại module) — giữ lại tích chọn
  // đang có (nếu người dùng đang gõ dở form Tạo Lớp Mới) bằng cách đọc checkbox đã tích TRƯỚC khi ghi đè,
  // mirror đúng cơ chế "prevSelected" đã có ở populateCpStageCourseSelectOptions() bên dưới — tránh mất
  // trắng lựa chọn mỗi khi hàm này được gọi lại (VD do thêm 1 tài liệu mới ở tab khác).
  const tcDoc = document.getElementById('tcDocumentIds');
  if (tcDoc) tcDoc.innerHTML = buildDocCheckboxListHTML(collectCheckboxListIds('tcDocumentIds'));
  const testOpts = DB.trainingTests.slice().sort((a, b) => b.id - a.id)
    .map(t => `<option value="${t.id}">${escapeHtml(t.title)} (${t.questions.length} câu)</option>`).join('');
  const tcTest = document.getElementById('tcTestId');
  if (tcTest) tcTest.innerHTML = `<option value="">-- Không gán bài test --</option>` + testOpts;
}

// ---------- LỘ TRÌNH THĂNG TIẾN (Đợt 7) — trình dựng "Cấp Bậc" lặp lại, mirror addStepRow()/
// reindexStepRows() của form Quy Trình (workflow) — mỗi hàng là 1 cấp bậc (tên + danh sách checkbox
// trainingCourses bắt buộc của ĐÚNG cấp đó, 12/2026 — đổi từ <select multiple>), thứ tự hàng trong DOM
// CHÍNH LÀ thứ tự cấp bậc gửi lên. ----------
function populateCpStageCourseSelectOptions(containerEl) {
  if (!containerEl) return;
  // Giữ lại tích chọn đang có TRƯỚC khi ghi đè — hàm này được gọi lại mỗi lần renderTrainingLms() chạy
  // (populateCareerPathStageBuilder()), các hàng cấp bậc đã xây dở KHÔNG được xoá nên phải bảo toàn lựa
  // chọn qua mỗi lần re-render (cùng khuôn "prevSelected" của <select multiple> cũ).
  const prevSelected = new Set(collectCheckboxListIds(containerEl));
  const courses = DB.trainingCourses.slice().sort((a, b) => b.id - a.id);
  containerEl.innerHTML = courses.length
    ? courses.map(c => `<label class="flex items-start gap-1.5 py-0.5 px-1 rounded hover:bg-gray-50 cursor-pointer"><input type="checkbox" value="${c.id}" class="mt-0.5" ${prevSelected.has(c.id) ? 'checked' : ''}><span>${escapeHtml(c.name)} (${escapeHtml(c.category)})</span></label>`).join('')
    : `<p class="text-gray-400 italic px-1">-- Chưa có chương trình đào tạo nào để chọn --</p>`;
}

function addCpStageRow(nameVal = '', courseIds = []) {
  const container = document.getElementById('cpStageBuilderContainer');
  if (!container) return;
  const count = container.children.length + 1;
  const div = document.createElement('div');
  div.className = 'cp-stage-row border rounded p-2 bg-gray-50 space-y-1';
  div.innerHTML = `
    <div class="flex items-center gap-2">
      <span class="font-bold text-xs w-16 cp-stage-label">Cấp ${count}:</span>
      <input placeholder="Tên cấp bậc (VD: Trưởng nhóm)" value="${escapeHtml(nameVal)}" class="border p-1 rounded text-xs flex-1 cp-stage-name-input" required>
      <button type="button" data-op="removeCpStageRow" data-arg-el="0" class="text-red-500 font-bold px-2 text-xs">✕ Xóa</button>
    </div>
    <div class="w-full border rounded bg-white h-28 overflow-y-auto p-1.5 space-y-0.5 text-xs cp-stage-course-select"></div>
  `;
  container.appendChild(div);
  const sel = div.querySelector('.cp-stage-course-select');
  populateCpStageCourseSelectOptions(sel);
  if (courseIds.length) {
    const want = new Set(courseIds.map(Number));
    sel.querySelectorAll('input[type="checkbox"]').forEach(cb => { if (want.has(Number(cb.value))) cb.checked = true; });
  }
}

function removeCpStageRow(el) { el.closest('.cp-stage-row').remove(); reindexCpStageRows(); }

function reindexCpStageRows() {
  const container = document.getElementById('cpStageBuilderContainer');
  if (!container) return;
  Array.from(container.children).forEach((row, idx) => {
    const lbl = row.querySelector('.cp-stage-label');
    if (lbl) lbl.innerText = `Cấp ${idx + 1}:`;
  });
}

// Gọi mỗi lần renderTrainingLms() — làm mới option chương trình trong các hàng cấp bậc ĐANG có (giữ lại
// lựa chọn đã chọn, cùng tinh thần populateTrainingCourseSelects() dashSel ở trên), và đảm bảo LUÔN có ít
// nhất 1 hàng sẵn để bắt đầu nhập (không xoá các hàng người dùng đang xây dở, khác populateTrainingClassMultiSelects()
// ở trên vốn ghi đè hẳn nội dung select mỗi lần — form Cấp Bậc là 1 danh sách hàng do người dùng tự xây,
// không phải 1 select đơn cần đồng bộ lại với DB mỗi lần render).
function populateCareerPathStageBuilder() {
  const container = document.getElementById('cpStageBuilderContainer');
  if (!container) return;
  container.querySelectorAll('.cp-stage-course-select').forEach(populateCpStageCourseSelectOptions);
  if (!container.children.length) addCpStageRow();
}

// resetCareerPathForm() — nút "↺ Làm Mới" VÀ luồng tạo lộ trình thành công ở dưới. Hành vi cần GIỐNG HỆT
// cancelEditCareerPath() (thoát Sửa dở dang nếu có + trắng form), cùng khuôn resetOnboardingPathForm().
function resetCareerPathForm() {
  editingCareerPathId = null;
  const form = document.getElementById('careerPathForm');
  if (form) form.reset();
  const container = document.getElementById('cpStageBuilderContainer');
  if (container) container.innerHTML = '';
  addCpStageRow();
  const submitBtn = document.getElementById('cpSubmitBtn');
  if (submitBtn) submitBtn.innerText = 'Tạo Lộ Trình';
  const cancelBtn = document.getElementById('cpCancelEditBtn');
  if (cancelBtn) cancelBtn.classList.add('hidden');
}

function renderTrainingLms() {
  // Đào Tạo Đợt 3 dùng chung <datalist id="systemUsersDatalist"> cho #tcInstructor/#tcInviteListPickInput
  // (form Tạo Lớp Mới) và #trRosterPickInput (modal Thêm Học Viên, mở từ bảng lớp học ở đây) — nhưng
  // trước đây KHÔNG có lệnh gọi populateSystemUsersDatalist() nào trên đường vào module này, chỉ được
  // populate "ăn theo" nếu người dùng tình cờ mở Biên Bản Họp/modal Mẫu/sửa lớp học TRƯỚC đó trong cùng
  // phiên. Phiên mới mở thẳng Đào Tạo -> datalist rỗng -> các ô trên "không gõ tìm được" (báo lỗi thật,
  // xem HUONG_DAN_DEPLOY_UBUNTU.md không liên quan). Gọi ngay đầu renderTrainingLms() (chạy mỗi lần vào
  // module + mỗi lần đổi sub-tab, xem setTrainingLmsTab()) để đảm bảo luôn có dữ liệu trước khi các ô
  // trên có thể hiện ra.
  populateSystemUsersDatalist();
  populateTrainingCategorySelects();
  populateTrainingClassMultiSelects();
  populateTrainingCourseSelects();
  populateTrainingPlanDeptSelects();
  // tpMonthNum/tpMonthYear (form Lập Kế Hoạch) + tpDashMonthNum/tpDashMonthYear (filter Theo Dõi Thực
  // Hiện) — xem populateMonthYearSelectPair() (tự guard không nạp lại nếu đã có option).
  populateMonthYearSelectPair('tpMonthNum', 'tpMonthYear');
  populateMonthYearSelectPair('tpDashMonthNum', 'tpDashMonthYear');
  // Trường bổ sung (Biểu Mẫu) của 7 form Đào Tạo/Đào Tạo Tân Binh — vẽ lại mỗi lần renderTrainingLms()
  // chạy (vào module + mỗi lần đổi sub-tab), cùng khuôn DOC/SUBMISSION ở core.js.
  renderDynamicInputsForModule('TRAINING_CLASS', 'dynamicFieldsContainer_TRAINING_CLASS');
  renderDynamicInputsForModule('TRAINING_TEST', 'dynamicFieldsContainer_TRAINING_TEST');
  renderDynamicInputsForModule('TRAINING_COURSE', 'dynamicFieldsContainer_TRAINING_COURSE');
  renderDynamicInputsForModule('TRAINING_PLAN', 'dynamicFieldsContainer_TRAINING_PLAN');
  renderDynamicInputsForModule('TRAINING_DOC', 'dynamicFieldsContainer_TRAINING_DOC');
  renderDynamicInputsForModule('CAREER_PATH', 'dynamicFieldsContainer_CAREER_PATH');
  renderDynamicInputsForModule('ONBOARDING_PATH', 'dynamicFieldsContainer_ONBOARDING_PATH');
  onTrainingClassModeChange(); // đồng bộ lại ẩn/hiện Giảng Viên+Địa Điểm theo đúng #tcMode hiện tại (mặc định Online)
  const canManage = canManageTrainingLocal(currentUser);
  // Dashboard (thẻ tổng hợp + bảng "Top Điểm Cao Nhất"): trước đây hiện cho MỌI người vào được module,
  // khác mọi khối quản lý còn lại trên màn hình này (đều gác canManage) — cả 2 nguồn dữ liệu thẻ tổng
  // hợp dùng (trainingRegistrations) lẫn bảng xếp hạng (trainingTestSubmissions) giờ đã bị lọc quyền ở
  // server (chỉ trainingManage/giảng viên đúng lớp/chính chủ mới thấy đủ, xem
  // lib/recordViewScope.js) — nhân viên thường sẽ chỉ thấy đúng 1 dòng của mình, số liệu tổng hợp sai
  // lệch/gây hiểu nhầm nếu vẫn hiện tab này cho họ. Gác lại đúng canManage cho nhất quán.
  document.getElementById('btnTrainingLmsDashboard').classList.toggle('hidden', !canManage);
  // Không gọi setTrainingLmsTab() ở đây (sẽ đệ quy vô hạn — chính hàm đó gọi lại renderTrainingLms() ở
  // cuối) — chỉ cần ẩn nút+panel, tab mặc định khi mở module (activeTrainingLmsTab = 'CLASSES') đã
  // không phải DASHBOARD nên trường hợp còn kẹt ở tab này chỉ xảy ra nếu quyền bị thu hồi NGAY khi đang
  // mở đúng tab đó (hiếm), không đáng để thêm phức tạp xử lý.
  if (!canManage && activeTrainingLmsTab === 'DASHBOARD') activeTrainingLmsTab = 'CLASSES';
  // Thu gọn form nhập (10/2026): KHÔNG tự mở lại #trainingClassForm ở đây nữa (setTrainingLmsTab() đã
  // ẩn sẵn mỗi khi đổi tab) — chỉ nút "+ Tạo Lớp Mới" đổi theo canManage, đúng gộp điều kiện cũ từng áp
  // trực tiếp lên chính form.
  document.getElementById('btnTrainingClassNew').classList.toggle('hidden', !canManage);
  document.getElementById('trainingClassNoPermNote').classList.toggle('hidden', canManage);
  // Chương Trình (Đợt 4) — catalog quản lý CHỈ trainingManage (kể cả giảng viên đã có trainingInstruct
  // cũng không tạo/xoá được, chỉ ĐỌC danh sách khi tạo/sửa lớp mình phụ trách — xem ghi chú
  // createValidation.js).
  document.getElementById('trainingCourseForm').classList.toggle('hidden', !canManage);
  document.getElementById('trainingCourseNoPermNote').classList.toggle('hidden', canManage);
  // Kế Hoạch Đào Tạo (Đợt 5) — cùng gác quyền CHỈ trainingManage như Chương Trình ở trên.
  document.getElementById('trainingPlanForm').classList.toggle('hidden', !canManage);
  document.getElementById('trainingPlanNoPermNote').classList.toggle('hidden', canManage);
  document.getElementById('trainingPlanImportSection').classList.toggle('hidden', !canManage);
  document.getElementById('trainingDocForm').classList.toggle('hidden', !canManage);
  document.getElementById('trainingDocNoPermNote').classList.toggle('hidden', canManage);
  document.getElementById('careerPathForm').classList.toggle('hidden', !canManage);
  document.getElementById('careerPathNoPermNote').classList.toggle('hidden', canManage);
  populateCareerPathStageBuilder();
  document.getElementById('trainingTestForm').classList.toggle('hidden', !canManage);
  document.getElementById('trainingTestNoPermNote').classList.toggle('hidden', canManage);
  document.getElementById('trainingTestImportSection').classList.toggle('hidden', !canManage);
  // Đào Tạo Tân Binh (Đợt 6) — Khối 1/2 (quản lý danh mục Lộ Trình + Phân Công) CHỈ trainingManage/admin
  // như mọi catalog khác ở trên; Khối 3 (Lộ Trình Của Tôi)/Khối 4 (Đánh Giá GĐ3) có điều kiện hiện riêng,
  // không đi theo canManage — xem renderOnboardingLms().
  document.getElementById('onboardingPathForm').classList.toggle('hidden', !canManage);
  document.getElementById('onboardingPathNoPermNote').classList.toggle('hidden', canManage);
  document.getElementById('onboardingAssignForm').classList.toggle('hidden', !canManage);
  document.getElementById('onboardingAssignNoPermNote').classList.toggle('hidden', canManage);
  renderTrainingInviteListStagedList();

  if (activeTrainingLmsTab === 'DASHBOARD') renderTrainingDashboard();
  else if (activeTrainingLmsTab === 'CLASSES') renderTrainingClasses();
  else if (activeTrainingLmsTab === 'COURSES') renderTrainingCourses();
  else if (activeTrainingLmsTab === 'PLANS') { renderTrainingPlans(); renderTrainingPlanDashboard(); populateTrainingReportYearSelect(); renderTrainingHoursNotice(); }
  else if (activeTrainingLmsTab === 'MY_REGS') renderTrainingMyRegs();
  else if (activeTrainingLmsTab === 'DOCS') renderTrainingDocuments();
  else if (activeTrainingLmsTab === 'PATHS') renderCareerPaths();
  else if (activeTrainingLmsTab === 'ONBOARDING') renderOnboardingLms();
  else if (activeTrainingLmsTab === 'TESTS') { renderTrainingTests(); renderTrainingEssayGradingQueue(); }
  renderPaneBar('training');
}

// ---------- LỚP HỌC ----------
// Online: giáo trình trong tcDocumentIds là bắt buộc đọc trước khi học. Offline: chỉ là tài liệu tham
// khảo để giảng viên tự mở khi lên lớp (họ có thể mở file bên ngoài nếu không dùng) — đổi nhãn cho đúng
// kỳ vọng, KHÔNG đổi field/hành vi lưu (vẫn cùng 1 documentIds).
function onTrainingClassModeChange() {
  const mode = document.getElementById('tcMode').value;
  document.getElementById('tcDocumentIdsLabel').innerText = mode === 'OFFLINE'
    ? 'Giáo Trình Tham Khảo Cho Giảng Viên (không bắt buộc học viên đọc trước, chọn từ Kho Tài Liệu)'
    : 'Giáo Trình Đọc Bắt Buộc (chọn từ Kho Tài Liệu)';
  // Lớp Online không cần giảng viên đứng lớp/phòng học vật lý — ẩn 2 ô này khi chọn Online, xoá luôn
  // giá trị đang gõ dở (nếu người dùng vừa nhập rồi mới đổi qua Online) để không gửi lên nhầm dữ liệu
  // không còn ý nghĩa. Chuyển lại Offline thì hiện lại, để trống cho tự nhập lại (không cố nhớ giá trị cũ).
  const isOnline = mode === 'ONLINE';
  document.getElementById('tcInstructorFieldWrap').classList.toggle('hidden', isOnline);
  document.getElementById('tcLocationFieldWrap').classList.toggle('hidden', isOnline);
  document.getElementById('tcActualHoursWrap').classList.toggle('hidden', !isOnline);
  if (isOnline) {
    document.getElementById('tcInstructor').value = '';
    document.getElementById('tcInstructorUsername').value = '';
    document.getElementById('tcLocation').value = '';
  }
}

// Autofill tiện lợi khi chọn Bài Test lúc tạo/sửa lớp — người quản lý thường không nhớ nổi từng bài
// test yêu cầu bao nhiêu điểm, nên lấy passScore GỢI Ý đã lập ở Ngân Hàng Câu Hỏi (trainingTests.passScore)
// điền sẵn vào ô Điểm Đạt Yêu Cầu của LỚP. Đây chỉ là default UI — KHÔNG phải nguồn quyết định (server
// vẫn luôn đọc/validate cls.passScore của chính lớp, xem createValidation.js). Chỉ điền khi ô đang TRỐNG,
// để không âm thầm ghi đè giá trị người dùng đã tự nhập/lớp đã có sẵn (vd đang sửa lớp cũ).
function applyTrainingClassTestDefaultPassScore(testSelectId, passScoreInputId) {
  const testSelect = document.getElementById(testSelectId);
  const passScoreInput = document.getElementById(passScoreInputId);
  if (!testSelect || !passScoreInput) return;
  if (passScoreInput.value !== '') return;
  const testId = testSelect.value === '' ? null : Number(testSelect.value);
  if (testId == null) return;
  const test = DB.trainingTests.find(t => t.id === testId);
  if (test && test.passScore != null) passScoreInput.value = test.passScore;
}

// Giảng viên (Đợt 3) — cùng khuôn resolveCarAssignedDriverInput() ở trên: khớp đúng định dạng
// "Tên — Phòng (tài_khoản)" của <datalist id="systemUsersDatalist">, gõ tự do không khớp -> để trống,
// submit sẽ bị chặn nếu ô còn text nhưng chưa resolve được (server cũng tự xác thực lại, xem
// createValidation.js resolveTrainingInstructorUsername()).
function resolveTrainingInstructorInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('tcInstructorUsername').value = m ? m[2].trim() : '';
}

// Danh Sách Được Mời (tuỳ chọn, Đợt 3) — cùng khuôn trainingRosterStaged (picker thêm học viên), nhưng
// đây chỉ GHI vào field inviteList của lớp lúc tạo/sửa, KHÔNG tự đăng ký/enroll ai cả.
let tcInviteListStaged = []; // [{ username, name, dept }]
function renderTrainingInviteListStagedList() {
  const wrap = document.getElementById('tcInviteListStagedList');
  if (!wrap) return;
  if (!tcInviteListStaged.length) {
    wrap.innerHTML = `<span class="text-gray-400 italic text-xs">Chưa mời ai — để trống thì mọi người đều tự đăng ký được.</span>`;
    return;
  }
  wrap.innerHTML = tcInviteListStaged.map(p => `
    <span class="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-full pl-2 pr-1 py-0.5 text-xs">
      ${escapeHtml(p.name)}${p.dept ? ` <span class="text-indigo-500">(${escapeHtml(p.dept)})</span>` : ''}
      <button type="button" data-op="removeTrainingInviteListStaged" data-arg0="${escapeHtml(p.username)}" class="text-indigo-500 hover:text-red-600 font-bold leading-none px-1">&times;</button>
    </span>`).join('');
}
function addTrainingInviteListPick() {
  const input = document.getElementById('tcInviteListPickInput');
  const raw = input.value.trim();
  if (!raw) return;
  const m = raw.match(/^(.*) — .*\(([^()]+)\)$/);
  const user = m ? DB.users.find(u => u.username === m[2].trim()) : DB.users.find(u => u.username === raw);
  if (!user) return alert('Không tìm thấy tài khoản này trong danh sách gợi ý — vui lòng chọn đúng từ dropdown.');
  if (!tcInviteListStaged.some(p => p.username === user.username)) {
    tcInviteListStaged.push({ username: user.username, name: user.name, dept: user.dept });
  }
  renderTrainingInviteListStagedList();
  input.value = '';
  input.focus();
}
function removeTrainingInviteListStaged(username) {
  tcInviteListStaged = tcInviteListStaged.filter(p => p.username !== username);
  renderTrainingInviteListStagedList();
}

async function submitTrainingClass(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền tạo lớp học!');
  const instructorText = document.getElementById('tcInstructor').value.trim();
  const instructorUsername = document.getElementById('tcInstructorUsername').value;
  if (instructorText && !instructorUsername) {
    return alert('Vui lòng chọn đúng giảng viên từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm), hoặc để trống nếu chưa gán!');
  }
  const documentIds = collectCheckboxListIds('tcDocumentIds');
  let customData;
  try {
    customData = await collectDynamicFieldsData('TRAINING_CLASS');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    code: `LOP-${Date.now()}`,
    category: document.getElementById('tcCategory').value,
    title: document.getElementById('tcTitle').value.trim(),
    instructor: instructorText,
    instructorUsername,
    startTime: document.getElementById('tcStart').value,
    endTime: document.getElementById('tcEnd').value,
    location: document.getElementById('tcLocation').value.trim(),
    mode: document.getElementById('tcMode').value,
    registerDeadline: document.getElementById('tcDeadline').value,
    capacity: document.getElementById('tcCapacity').value,
    passScore: document.getElementById('tcPassScore').value,
    testId: document.getElementById('tcTestId').value,
    testSecondsPerQuestion: document.getElementById('tcTestSecondsPerQuestion').value,
    documentIds,
    description: document.getElementById('tcDescription').value.trim(),
    inviteList: tcInviteListStaged.map(p => p.username),
    courseId: document.getElementById('tcCourseId').value,
    participantGroup: document.getElementById('tcParticipantGroup').value.trim(),
    customData
  };
  if (payload.mode === 'ONLINE') payload.actualHours = document.getElementById('tcActualHours').value.trim();
  if (!payload.category) return alert('Vui lòng chọn Loại Đào Tạo (thêm ở Quản Trị &gt; Quản Lý Danh Mục nếu chưa có)!');
  // Lớp có gán Bài Test thì bắt buộc nhập Điểm Đạt (server tự xác minh lại y hệt ở
  // createValidation.js trainingClasses.extraValidate — đây chỉ là chặn sớm cho trải nghiệm mượt).
  if (payload.testId) {
    const ps = Number(payload.passScore);
    if (payload.passScore === '' || !Number.isFinite(ps) || ps <= 0 || ps > 100) {
      return alert('⛔ Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)!');
    }
  }
  if (!(payload.mode === 'ONLINE' ? checkTrainingHoursInput('tcActualHours') : confirmTrainingClassDurationIfAbnormal(payload.startTime, payload.endTime))) return;
  let newClass;
  try {
    const result = await callCreateAction('trainingClasses', payload);
    newClass = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.trainingClasses.unshift(newClass);
  logSystemAction('INTERNAL', 'CREATE_TRAINING_CLASS', `Tạo lớp học đào tạo [${newClass.code} - ${newClass.title}]`, 'SUCCESS', newClass.code);
  alert('✅ Đã tạo lớp học thành công!');
  resetTrainingClassForm();
  closeTrainingClassForm(); // Thu gọn form nhập (10/2026) — cùng khuôn closeMhVendorForm() sau khi lưu.
  renderTrainingLms();
}

// Thu gọn form nhập (10/2026, nút "+ Tạo Lớp Mới"/"✕ Thu Gọn", pattern mẫu mhVendorFormWrap/
// module-muahang.js) — #trainingClassForm giờ bắt đầu ẨN mỗi khi đổi tab LMS (setTrainingLmsTab()), chỉ
// mở lại qua openTrainingClassForm() này (Sửa lớp học đi qua MODAL riêng — openEditTrainingClassModal(),
// không dùng chung form này nên không có rủi ro lẫn dữ liệu Sửa dở như #internalPostForm).
function openTrainingClassForm() {
  document.getElementById('trainingClassForm').classList.remove('hidden');
  document.getElementById('trainingClassForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeTrainingClassForm() {
  document.getElementById('trainingClassForm').classList.add('hidden');
}

// resetTrainingClassForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1=
// "resetTrainingClassForm", xem core.js) VÀ luồng tạo lớp thành công ở trên (factor ra đây tránh 2 nơi
// lệch nhau, cùng tinh thần resetMeetingMinutesForm()/module-bienbanhop.js). Ngoài form.reset() còn phải
// trắng: ô ẩn tcInstructorUsername (form.reset() không đụng input hidden theo giá trị JS gán), danh sách
// Được Mời đang xây dở (tcInviteListStaged) + phần Nhập Từ Excel đang xem trước dở
// (tcInviteFilePreviewItems, cùng khuôn dọn dẹp openEditTrainingClass() làm cho form Sửa "te*"), và
// đồng bộ lại ẩn/hiện Giảng Viên/Địa Điểm theo đúng #tcMode mặc định (Online) sau khi reset.
function resetTrainingClassForm() {
  const formEl = document.getElementById('trainingClassForm');
  if (formEl) formEl.reset();
  // tcDocumentIds (12/2026, đổi sang checkbox) — form.reset() KHÔNG đáng tin cậy cho checkbox được tạo
  // động qua innerHTML (trạng thái "mặc định" để reset() dựa vào phụ thuộc lúc checkbox được dựng lại
  // gần nhất, không phải lúc trang tải) — bỏ tick tường minh cho chắc chắn sạch mỗi lần Làm Mới/tạo xong.
  document.getElementById('tcDocumentIds')?.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
  document.getElementById('tcInstructorUsername').value = '';
  tcInviteListStaged = [];
  renderTrainingInviteListStagedList();
  tcInviteFilePreviewItems = [];
  document.getElementById('tcInviteFileInput').value = '';
  document.getElementById('tcInviteFileStatus').innerText = '';
  document.getElementById('tcInviteFilePreviewWrap').classList.add('hidden');
  document.getElementById('tcInviteFileAddBtn').classList.add('hidden');
  onTrainingClassModeChange();
}

// Dashboard tổng quan Đào Tạo (sub-tab DASHBOARD) — tính trực tiếp từ DB.trainingClasses/
// trainingRegistrations/trainingTestSubmissions đã tải sẵn, đúng quy ước "live-compute, không cache"
// dùng xuyên suốt module này (cùng khuôn computeTrainingPlanDashboard()). Không có chiều bấm-để-lọc
// (khác các dashboard phê duyệt khác) vì đây là thống kê tổng quan, không phải hàng chờ xử lý.
// LỌC THEO KHOẢNG NĂM (10/2026, theo yêu cầu BP Đào Tạo — chia Dashboard thành "Theo Kế Hoạch Tháng" +
// "Tổng Hợp Năm"; mở rộng sang KHOẢNG năm 11/2026, theo yêu cầu người dùng "từ năm đến năm để báo cáo
// chính xác hơn"): `yearFrom`/`yearTo` tuỳ chọn, lọc classes theo NĂM của cls.startTime nằm trong
// [yearFrom, yearTo] (mọi lớp đều có startTime, xem ghi chú createValidation.js) — không truyền cả 2 =
// giữ nguyên hành vi CŨ (toàn bộ thời gian). `yearFrom === yearTo` = lọc đúng 1 năm như hành vi gốc.
function computeTrainingDashboard(yearFrom, yearTo) {
  const inRange = (y) => (!yearFrom || y >= yearFrom) && (!yearTo || y <= yearTo);
  let classes = DB.trainingClasses || [];
  if (yearFrom || yearTo) classes = classes.filter(c => c.startTime && inRange(new Date(c.startTime).getFullYear()));
  const classIds = new Set(classes.map(c => c.id));
  let regs = (DB.trainingRegistrations || []).filter(r => r.result !== 'CANCELLED');
  if (yearFrom || yearTo) regs = regs.filter(r => classIds.has(r.classId));
  const ongoingClasses = classes.filter(c => getTrainingClassSessionState(c) === 'ONGOING').length;
  const endedClasses = classes.filter(c => getTrainingClassSessionState(c) === 'ENDED').length;
  const completedPeople = new Set(regs.filter(r => r.result === 'PASSED').map(r => r.creator)).size;
  let topScores = (DB.trainingTestSubmissions || []).slice();
  if (yearFrom || yearTo) topScores = topScores.filter(s => classIds.has(s.classId));
  topScores = topScores.sort((a, b) => (b.percentage || 0) - (a.percentage || 0)).slice(0, 10);
  return {
    totalClasses: classes.length,
    totalRegistrations: regs.length,
    ongoingClasses,
    endedClasses,
    completedPeople,
    topScores
  };
}

// Danh sách năm để chọn ở ô "tdYear" — mọi năm có ít nhất 1 trainingClasses.startTime, cộng năm hiện tại
// (luôn có mặt dù chưa có lớp nào, để chọn được ngay cả khi mới triển khai module).
function trainingDashboardYearOptions() {
  const years = new Set([new Date().getFullYear()]);
  (DB.trainingClasses || []).forEach(c => { if (c.startTime) years.add(new Date(c.startTime).getFullYear()); });
  return [...years].sort((a, b) => b - a);
}

function renderTrainingDashboard() {
  // tdYearFrom/tdYearTo (11/2026, theo yêu cầu người dùng — đổi từ chọn ĐÚNG 1 năm sang chọn 1 KHOẢNG
  // năm): populate CẢ 2 ô cùng danh sách năm, mặc định CẢ 2 = năm hiện tại ở lần vẽ đầu (giữ đúng hành
  // vi "xem 1 năm" cũ cho tới khi người dùng chủ động đổi).
  const yearOptsHtml = trainingDashboardYearOptions().map(y => `<option value="${y}">${y}</option>`).join('');
  const yearFromSel = document.getElementById('tdYearFrom');
  const yearToSel = document.getElementById('tdYearTo');
  const curYear = new Date().getFullYear();
  if (yearFromSel && !yearFromSel.options.length) { yearFromSel.innerHTML = yearOptsHtml; yearFromSel.value = String(curYear); }
  if (yearToSel && !yearToSel.options.length) { yearToSel.innerHTML = yearOptsHtml; yearToSel.value = String(curYear); }
  // tdPlanMonthFrom/tdPlanMonthTo: mặc định CẢ 2 = tháng hiện tại (first-of-month) ở lần vẽ đầu — giữ
  // đúng hành vi "xem 1 tháng" cũ cho tới khi người dùng chủ động đổi.
  const curMonthFirstDay = `${new Date().toISOString().slice(0, 7)}-01`;
  const monthFromInput = document.getElementById('tdPlanMonthFrom');
  const monthToInput = document.getElementById('tdPlanMonthTo');
  if (monthFromInput && !monthFromInput.value) monthFromInput.value = curMonthFirstDay;
  if (monthToInput && !monthToInput.value) monthToInput.value = curMonthFirstDay;

  let yearFrom = Number(yearFromSel?.value) || curYear;
  let yearTo = Number(yearToSel?.value) || curYear;
  if (yearFrom > yearTo) { const t = yearFrom; yearFrom = yearTo; yearTo = t; } // đảo ngược vô tình -> tự sửa lại thứ tự, không báo lỗi
  const stats = computeTrainingDashboard(yearFrom, yearTo);
  const cardsEl = document.getElementById('trainingDashboardCards');
  if (cardsEl) {
    cardsEl.innerHTML = `
      <div class="grid grid-cols-2 md:grid-cols-3 gap-3">
        <div class="bg-white border border-emerald-200 rounded p-3 text-center">
          <div class="text-xs text-gray-600">Tổng Số Lớp Học</div>
          <div class="font-bold text-lg text-emerald-800">${stats.totalClasses.toLocaleString('vi-VN')}</div>
        </div>
        <div class="bg-white border border-sky-200 rounded p-3 text-center">
          <div class="text-xs text-gray-600">Số Lượt Đăng Ký</div>
          <div class="font-bold text-lg text-sky-800">${stats.totalRegistrations.toLocaleString('vi-VN')}</div>
        </div>
        <div class="bg-white border border-amber-200 rounded p-3 text-center">
          <div class="text-xs text-gray-600">Lớp Đang Học</div>
          <div class="font-bold text-lg text-amber-800">${stats.ongoingClasses.toLocaleString('vi-VN')}</div>
        </div>
        <div class="bg-white border border-gray-300 rounded p-3 text-center">
          <div class="text-xs text-gray-600">Lớp Đã Kết Thúc</div>
          <div class="font-bold text-lg text-gray-700">${stats.endedClasses.toLocaleString('vi-VN')}</div>
        </div>
        <div class="bg-white border border-violet-200 rounded p-3 text-center">
          <div class="text-xs text-gray-600">Người Đã Hoàn Thành</div>
          <div class="font-bold text-lg text-violet-800">${stats.completedPeople.toLocaleString('vi-VN')}</div>
        </div>
      </div>
    `;
  }

  const topBody = document.getElementById('trainingTopScoresBody');
  if (topBody) {
    if (!stats.topScores.length) {
      const yearRangeLabel = yearFrom === yearTo ? `năm ${yearFrom}` : `từ năm ${yearFrom} đến năm ${yearTo}`;
      topBody.innerHTML = `<tr><td colspan="5" class="text-center p-6 text-gray-500 italic">Chưa có bài làm test nào trong ${yearRangeLabel}.</td></tr>`;
    } else {
      topBody.innerHTML = stats.topScores.map((s, idx) => `
        <tr class="hover:bg-gray-50 border-b">
          <td class="border p-2 font-bold text-center">${idx + 1}</td>
          <td class="border p-2">${escapeHtml(s.name || s.username || '')}<br><span class="text-xs text-gray-500">${escapeHtml(s.dept || '')}</span></td>
          <td class="border p-2">${escapeHtml(s.testTitle || '')}</td>
          <td class="border p-2">${escapeHtml(s.className || '')}</td>
          <td class="border p-2 font-bold text-emerald-700">${Math.round(s.percentage || 0)}%</td>
        </tr>
      `).join('');
    }
  }
  renderTrainingDashboardMonthSection();
}

// Khối "📅 Theo Kế Hoạch Tháng" của Dashboard (10/2026, theo yêu cầu BP Đào Tạo) — tái dùng NGUYÊN
// computeTrainingPlanDashboard() đã có (cùng hàm dùng cho khối "Theo Dõi Thực Hiện" ở tab Kế Hoạch Đào
// Tạo). Lọc theo KHOẢNG tháng #tdPlanMonthFrom/#tdPlanMonthTo (11/2026, theo yêu cầu người dùng "từ
// tháng đến tháng để báo cáo chính xác hơn" — trước đây chỉ lọc đúng 1 tháng) — không tính lại gì khác.
function renderTrainingDashboardMonthSection() {
  const cardsEl = document.getElementById('trainingDashboardMonthCards');
  if (!cardsEl) return;
  const curMonth = new Date().toISOString().slice(0, 7);
  const monthFrom = readMonthFromDateInput('tdPlanMonthFrom') || curMonth;
  const monthTo = readMonthFromDateInput('tdPlanMonthTo') || curMonth;
  const data = computeTrainingPlanDashboard(monthFrom > monthTo ? { monthFrom: monthTo, monthTo: monthFrom } : { monthFrom, monthTo });
  const fmtHours = (h) => (Math.round(h * 100) / 100).toLocaleString('vi-VN');
  cardsEl.innerHTML = `
    <div class="grid grid-cols-2 md:grid-cols-3 gap-3 text-center">
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">Số Lớp (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${data.totalActualClasses}/${data.totalPlannedClasses}</div></div>
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">CBNV Được Đào Tạo (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${data.totalActualTrainees}/${data.totalPlannedTrainees}</div></div>
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">Giờ Đào Tạo (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${fmtHours(data.totalActualHours)}/${fmtHours(data.totalPlannedHours)}</div></div>
      <div class="bg-white border border-violet-200 rounded p-3"><div class="text-xs text-gray-600">Tỷ Lệ Hoàn Thành</div><div class="font-bold text-lg text-violet-800">${data.pct == null ? '—' : data.pct + '%'}</div></div>
      <div class="bg-white border border-gray-200 rounded p-3"><div class="text-xs text-gray-600">Số Kế Hoạch Trong Khoảng</div><div class="font-bold text-lg text-gray-700">${data.plans.length}</div></div>
    </div>
  `;
}

function renderTrainingClasses() {
  renderTrainingCancelRequestsQueue();
  const tbody = document.getElementById('trainingClassesTableBody');
  if (!tbody) return;
  const list = DB.trainingClasses.slice().sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_trainingClasses').innerHTML = buildPaginationBoxHTML('trainingClasses', 'renderTrainingClasses');
  const pageItems = paginateList('trainingClasses', list, 'renderTrainingClasses', 'lớp học');

  if (!pageItems.length) { tbody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-gray-400 italic">Chưa có lớp học nào.</td></tr>`; return; }
  const todayStr = new Date().toISOString().slice(0, 10);
  tbody.innerHTML = pageItems.map(c => {
    const regs = DB.trainingRegistrations.filter(r => r.classId === c.id && r.result !== 'CANCELLED');
    const myReg = regs.find(r => r.creator === currentUser.username);
    const isFull = c.capacity > 0 && regs.length >= c.capacity;
    const isPastDeadline = !!(c.registerDeadline && todayStr > c.registerDeadline);
    // Đợt 3: canManageTrainingClassLocal() thay hẳn kiểu so "c.creator === currentUser.username" cũ —
    // trainingManage quản lý được MỌI lớp, trainingInstruct chỉ đúng lớp mình được gán làm giảng viên.
    const canManageThis = canManageTrainingClassLocal(currentUser, c), canChangeThis = canDecideTrainingClass(c); // xem kết quả | thao tác trên lớp (đúng quyền máy chủ)
    const inviteList = Array.isArray(c.inviteList) ? c.inviteList : [];
    const isInvited = !inviteList.length || inviteList.includes(currentUser.username) || currentUser.perms?.admin;
    let actionHTML;
    if (myReg) {
      const disp = getTrainingRegDisplayStatus(myReg, c);
      const cls = disp.key === 'DONE' ? (myReg.result === 'PASSED' ? 'text-emerald-600' : 'text-red-600') : disp.key === 'CANCELLED' ? 'text-gray-400' : 'text-indigo-600';
      // LỖI ĐÃ VÁ (phản ánh người dùng 10/2026): trước đây dòng này CHỈ hiện badge trạng thái tĩnh, không
      // có đường nào cho học viên bấm vào tham gia lớp/làm bài test ngay từ Danh Sách Lớp Học — phải tự
      // mò sang tab "📝 Đăng Ký Của Tôi" mới thấy nút "Vào Lớp Học". Dùng lại ĐÚNG modal
      // openTrainingJoinClassModal() (renderTrainingJoinClassModalBody() ở dưới, cùng file) thay vì phải
      // chuyển tab — nhãn đổi "Xem Lại..." khi đã có kết quả, khớp hệt renderTrainingMyRegs().
      const doneReg = myReg.result !== 'REGISTERED';
      const joinLabel = c.mode === 'OFFLINE' ? (doneReg ? '📍 Xem Lại Buổi Học' : '📍 Vào Lớp Học') : (doneReg ? '📚 Xem Lại Tài Liệu' : '📚 Vào Lớp Học');
      actionHTML = `<span class="text-xs font-bold ${cls}">📌 ${escapeHtml(disp.label)}${disp.sub ? ` (${escapeHtml(disp.sub)})` : ''}</span><br>
        <button data-op="openTrainingJoinClassModal" data-arg0="${myReg.id}" class="bg-sky-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-sky-700 mt-1">${joinLabel}</button>${retakeTrainingBtn(c, myReg)}`;
    } else if (myTrainingRemoval(c.id)) {
      actionHTML = `<span class="text-xs text-gray-700">Bạn đã được đưa ra khỏi lớp này. Lý do: ${escapeHtml(myTrainingRemoval(c.id).reason)}</span>`;
    } else if (!isInvited) {
      actionHTML = `<span class="text-xs text-gray-400 italic">Lớp này giới hạn theo danh sách mời.</span>`;
    } else if (getTrainingClassSessionState(c) === 'ENDED') {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #2): đồng bộ với gate server mới thêm ở
      // trainingRegistrations.extraValidate — lớp đã kết thúc (buổi học OFFLINE đã Kết Thúc Lớp, hoặc
      // ONLINE đã qua endTime) thì không cho đăng ký nữa dù còn OPEN/còn chỗ.
      actionHTML = `<span class="text-xs text-gray-400">Lớp học đã kết thúc</span>`;
    } else if (c.status !== 'OPEN' || isFull || isPastDeadline) {
      actionHTML = `<span class="text-xs text-gray-400">${c.status !== 'OPEN' ? 'Đã đóng' : isFull ? 'Đã đủ số lượng' : 'Hết hạn đăng ký'}</span>`;
    } else {
      actionHTML = `<button data-op="registerForTrainingClass" data-arg0="${c.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700">Đăng Ký</button>`;
    }
    const qrHTML = (canChangeThis && c.mode === 'OFFLINE' && c.testId != null)
      ? `<button data-op="openTrainingClassQrModal" data-arg0="${c.id}" class="bg-purple-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-purple-700 ml-1">📱 Mã QR</button>` : '';
    // Bắt Đầu Lớp/Kết Thúc Lớp (Đợt 3) — chỉ lớp OFFLINE, vòng đời SCHEDULED -> ONGOING -> ENDED.
    let sessionBtnHTML = '';
    if (canChangeThis && c.mode === 'OFFLINE') {
      if (c.sessionState === 'ONGOING') {
        sessionBtnHTML = `<button data-op="endOfflineTrainingClassAction" data-arg0="${c.id}" class="bg-rose-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-rose-700 ml-1">⏹️ Kết Thúc Lớp</button>`;
      } else if (!c.sessionState || c.sessionState === 'SCHEDULED') {
        sessionBtnHTML = `<button data-op="startOfflineTrainingClassAction" data-arg0="${c.id}" class="bg-amber-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-amber-700 ml-1">▶️ Bắt Đầu Lớp</button>`;
      }
    }
    const editHTML = canChangeThis
      ? `<button data-op="openEditTrainingClassModal" data-arg0="${c.id}" class="bg-gray-500 text-white px-2 py-1 rounded text-xs font-bold hover:bg-gray-600 ml-1">✏️ Sửa</button>` : '';
    // Đóng/Mở lại ĐĂNG KÝ (9/2026) — đổi c.status OPEN <-> CLOSED, KHÁC hẳn 2 nút Bắt Đầu/Kết Thúc Lớp ở
    // trên (vòng đời BUỔI HỌC của lớp OFFLINE). Trước đây status không có đường đổi nào nên lớp luôn mở
    // đăng ký tới khi hết hạn/đủ sĩ số.
    const closeRegHTML = canChangeThis
      ? (c.status === 'CLOSED'
        ? `<button data-op="reopenTrainingClassRegistrationAction" data-arg0="${c.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700 ml-1">🔓 Mở Lại Đăng Ký</button>`
        : `<button data-op="closeTrainingClassRegistrationAction" data-arg0="${c.id}" class="bg-slate-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-slate-700 ml-1">🔒 Đóng Đăng Ký</button>`)
      : '';
    const manageHTML = canManageThis ? `<button data-op="openTrainingResultsModal" data-arg0="${c.id}" class="bg-indigo-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-indigo-700 ml-1">👥 Kết Quả (${regs.length})</button>${canChangeThis ? `<button data-op="openTrainingRosterModal" data-arg0="${c.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-teal-700 ml-1">➕ Thêm Học Viên</button>` : ''}${qrHTML}${sessionBtnHTML}${closeRegHTML}${editHTML}` : '';
    // Xoá CHỈ trainingManage/admin (KHÔNG mở cho trainingInstruct dù họ quản lý được lớp này qua
    // canManageTrainingClassLocal() ở trên — xoá là hành động nặng hơn sửa, giữ đúng phạm vi "quyền quản
    // lý đào tạo" như yêu cầu người dùng, mirror ĐÚNG assertCanDeleteTraining() ở routes/records.js).
    const delHTML = canManageTrainingLocal(currentUser) ? `<button data-op="deleteTrainingClass" data-arg0="${c.id}" class="text-red-500 font-bold hover:underline text-xs ml-2">Xóa</button>` : '';
    const sessionState = getTrainingClassSessionState(c);
    const sessionBadgeCls = sessionState === 'ONGOING' ? 'bg-emerald-100 text-emerald-700' : sessionState === 'ENDED' ? 'bg-gray-200 text-gray-600' : 'bg-amber-100 text-amber-700';
    // Chương Trình (courseId, Đợt 4, tuỳ chọn) — CHỈ hiển thị bổ sung, KHÔNG thay thế c.title (tên hiển
    // thị riêng của lần chạy lớp này, xem ghi chú createValidation.js).
    const course = c.courseId != null ? DB.trainingCourses.find(x => x.id === c.courseId) : null;
    return `
      <tr class="hover:bg-gray-50">
        <td class="border p-2"><div class="font-bold text-base text-emerald-800 leading-snug">${escapeHtml(c.title)}</div><div class="text-xs text-gray-600 mb-1">Mã lớp: ${escapeHtml(c.code || '')}</div><span class="text-xs px-1.5 py-0.5 rounded ${c.mode === 'OFFLINE' ? 'bg-orange-100 text-orange-700' : 'bg-sky-100 text-sky-700'}">${c.mode === 'OFFLINE' ? '🏫 Offline' : '💻 Online'}</span> <span class="text-xs px-1.5 py-0.5 rounded ${sessionBadgeCls}">${TRAINING_SESSION_STATE_LABELS[sessionState]}</span>${c.testId ? ' <span class="text-xs px-1.5 py-0.5 rounded bg-purple-100 text-purple-700">🧪 Có bài test</span>' : ''}${inviteList.length ? ' <span class="text-xs px-1.5 py-0.5 rounded bg-fuchsia-100 text-fuchsia-700">✉️ Có danh sách mời</span>' : ''}${c.instructor ? `<br><span class="text-gray-400">GV: ${escapeHtml(c.instructor)}</span>` : ''}${course ? `<br><span class="text-gray-400">Chương trình: ${escapeHtml(course.name)}</span>` : ''}</td>
        <td class="border p-2">${escapeHtml(c.category)}</td>
        <td class="border p-2">${escapeHtml((c.startTime || '').replace('T', ' '))}${c.location ? `<br><span class="text-gray-400">${escapeHtml(c.location)}</span>` : ''}</td>
        <td class="border p-2">${regs.length}${c.capacity ? '/' + c.capacity : ''}</td>
        <td class="border p-2 text-center"><div class="flex flex-wrap items-center justify-start gap-1">${actionHTML}${manageHTML}${delHTML}</div></td>
      </tr>`;
  }).join('');
}

async function startOfflineTrainingClassAction(classId) {
  let updated;
  try {
    const res = await callRecordAction('trainingClasses', classId, 'start-session', {});
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingClasses.findIndex(x => x.id === classId);
  if (idx !== -1) DB.trainingClasses[idx] = updated;
  logSystemAction('INTERNAL', 'START_TRAINING_CLASS_SESSION', `Bắt đầu buổi học [${updated.code}]`, 'SUCCESS', updated.code);
  renderTrainingClasses();
}
async function endOfflineTrainingClassAction(classId) {
  let updated;
  try {
    const res = await callRecordAction('trainingClasses', classId, 'end-session', {});
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingClasses.findIndex(x => x.id === classId);
  if (idx !== -1) DB.trainingClasses[idx] = updated;
  logSystemAction('INTERNAL', 'END_TRAINING_CLASS_SESSION', `Kết thúc buổi học [${updated.code}]`, 'SUCCESS', updated.code);
  renderTrainingClasses();
}

// Đóng/Mở lại ĐĂNG KÝ 1 lớp học (9/2026) — cùng khuôn 2 hàm session ngay trên, chỉ khác route + log.
async function closeTrainingClassRegistrationAction(classId) {
  if (!confirm('Đóng đăng ký lớp học này?\n\nHọc viên sẽ KHÔNG tự đăng ký thêm được nữa (Nhân Sự/giảng viên vẫn thêm học viên tay được nếu cần). Có thể mở lại sau.')) return;
  let updated;
  try {
    const res = await callRecordAction('trainingClasses', classId, 'close-registration', {});
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingClasses.findIndex(x => x.id === classId);
  if (idx !== -1) DB.trainingClasses[idx] = updated;
  logSystemAction('INTERNAL', 'CLOSE_TRAINING_CLASS_REGISTRATION', `Đóng đăng ký lớp học [${updated.code}]`, 'SUCCESS', updated.code);
  renderTrainingClasses();
}
async function reopenTrainingClassRegistrationAction(classId) {
  let updated;
  try {
    const res = await callRecordAction('trainingClasses', classId, 'reopen-registration', {});
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingClasses.findIndex(x => x.id === classId);
  if (idx !== -1) DB.trainingClasses[idx] = updated;
  logSystemAction('INTERNAL', 'REOPEN_TRAINING_CLASS_REGISTRATION', `Mở lại đăng ký lớp học [${updated.code}]`, 'SUCCESS', updated.code);
  renderTrainingClasses();
}

// ---------- SỬA LỚP HỌC (Đợt 3) ----------
function resolveTrainingEditInstructorInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('teInstructorUsername').value = m ? m[2].trim() : '';
}

let teInviteListStaged = []; // [{ username, name, dept }]
function renderTrainingEditInviteListStagedList() {
  const wrap = document.getElementById('teInviteListStagedList');
  if (!wrap) return;
  if (!teInviteListStaged.length) {
    wrap.innerHTML = `<span class="text-gray-400 italic text-xs">Chưa mời ai — để trống thì mọi người đều tự đăng ký được.</span>`;
    return;
  }
  wrap.innerHTML = teInviteListStaged.map(p => `
    <span class="inline-flex items-center gap-1 bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-full pl-2 pr-1 py-0.5 text-xs">
      ${escapeHtml(p.name)}${p.dept ? ` <span class="text-indigo-500">(${escapeHtml(p.dept)})</span>` : ''}
      <button type="button" data-op="removeTrainingEditInviteListStaged" data-arg0="${escapeHtml(p.username)}" class="text-indigo-500 hover:text-red-600 font-bold leading-none px-1">&times;</button>
    </span>`).join('');
}
function addTrainingEditInviteListPick() {
  const input = document.getElementById('teInviteListPickInput');
  const raw = input.value.trim();
  if (!raw) return;
  const m = raw.match(/^(.*) — .*\(([^()]+)\)$/);
  const user = m ? DB.users.find(u => u.username === m[2].trim()) : DB.users.find(u => u.username === raw);
  if (!user) return alert('Không tìm thấy tài khoản này trong danh sách gợi ý — vui lòng chọn đúng từ dropdown.');
  if (!teInviteListStaged.some(p => p.username === user.username)) {
    teInviteListStaged.push({ username: user.username, name: user.name, dept: user.dept });
  }
  renderTrainingEditInviteListStagedList();
  input.value = '';
  input.focus();
}
function removeTrainingEditInviteListStaged(username) {
  teInviteListStaged = teInviteListStaged.filter(p => p.username !== username);
  renderTrainingEditInviteListStagedList();
}

// Import Từ Excel + Xuất Excel cho "Danh Sách Được Mời" (cả form Tạo tc*/Sửa te*) — tái dùng NGUYÊN 2
// route đã có sẵn cho modal "Thêm Học Viên" (/api/training/roster-template + /api/training/parse-roster,
// xem routes/trainingRoster.js): file mẫu chỉ có cột "Tài Khoản Đăng Nhập" chung, không có gì riêng cho
// khái niệm "học viên" cả nên dùng lại được thẳng, không cần route mới. Dùng 1 cặp hàm parameterized theo
// prefix ('tc'|'te') thay vì chép đôi như các hàm addTrainingInviteListPick/addTrainingEditInviteListPick
// ở trên (giữ đúng khuôn cũ vì đã có sẵn trước đợt này) — vì khối import/export không có state riêng gắn
// theo prefix (chỉ đọc/ghi đúng đúng mảng staged theo prefix), tách hàm chung an toàn hơn chép nguyên khối.
let tcInviteFilePreviewItems = [];
let teInviteFilePreviewItems = [];

async function onTrainingInviteFileChange(event, prefix) {
  const file = event.target.files[0];
  const statusEl = document.getElementById(`${prefix}InviteFileStatus`);
  const previewWrap = document.getElementById(`${prefix}InviteFilePreviewWrap`);
  const previewBody = document.getElementById(`${prefix}InviteFilePreviewBody`);
  const addBtn = document.getElementById(`${prefix}InviteFileAddBtn`);
  previewWrap.classList.add('hidden');
  addBtn.classList.add('hidden');
  if (prefix === 'tc') tcInviteFilePreviewItems = []; else teInviteFilePreviewItems = [];
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/training/parse-roster', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (prefix === 'tc') tcInviteFilePreviewItems = data.items; else teInviteFilePreviewItems = data.items;
    const foundCount = data.items.filter(it => it.found).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${foundCount}/${data.items.length} tài khoản hợp lệ.`;
    previewBody.innerHTML = data.items.map(it => `<tr>
      <td class="p-1">${escapeHtml(it.username)}</td>
      <td class="p-1">${escapeHtml(it.name || '')}</td>
      <td class="p-1">${it.found ? (it.active === false ? '<span class="text-amber-600">⚠️ Tài khoản đã khoá</span>' : '<span class="text-emerald-600">✅ Hợp lệ</span>') : '<span class="text-red-600">⛔ Không tìm thấy</span>'}</td>
    </tr>`).join('');
    previewWrap.classList.remove('hidden');
    if (foundCount > 0) addBtn.classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

function addTrainingInviteFileFound(prefix) {
  const items = prefix === 'tc' ? tcInviteFilePreviewItems : teInviteFilePreviewItems;
  const staged = prefix === 'tc' ? tcInviteListStaged : teInviteListStaged;
  items.filter(it => it.found && it.active !== false).forEach(it => {
    if (!staged.some(p => p.username === it.username)) staged.push({ username: it.username, name: it.name || it.username, dept: it.dept || '' });
  });
  if (prefix === 'tc') renderTrainingInviteListStagedList(); else renderTrainingEditInviteListStagedList();
  document.getElementById(`${prefix}InviteFileInput`).value = '';
  document.getElementById(`${prefix}InviteFilePreviewWrap`).classList.add('hidden');
  document.getElementById(`${prefix}InviteFileAddBtn`).classList.add('hidden');
  document.getElementById(`${prefix}InviteFileStatus`).innerText = '';
}

// Xuất Excel — tái dùng downloadXlsxFromServer()/POST /api/admin/export-xlsx đã có sẵn (không phân
// biệt module gọi, chỉ nhận {fileName, sheetName, columns, rows} rồi trả file .xlsx), dữ liệu lấy thẳng
// từ danh sách tạm đang có trên form — không cần route riêng nào cho việc xuất này.
function exportTrainingInviteList(prefix) {
  const staged = prefix === 'tc' ? tcInviteListStaged : teInviteListStaged;
  if (!staged.length) return alert('Danh sách được mời đang trống — chưa có gì để xuất.');
  const columns = [
    { header: 'Tài Khoản Đăng Nhập', key: 'username', width: 20 },
    { header: 'Họ Tên', key: 'name', width: 26 },
    { header: 'Phòng Ban', key: 'dept', width: 22 }
  ];
  downloadXlsxFromServer('DanhSachDuocMoi.xlsx', 'Danh Sách Được Mời', columns, staged);
}

function openEditTrainingClassModal(classId) {
  const c = DB.trainingClasses.find(x => x.id === classId);
  if (!c) return;
  if (!canManageTrainingClassLocal(currentUser, c)) return alert('⛔ Bạn không có quyền sửa lớp học này!');

  document.getElementById('teClassId').value = c.id;
  const catOpts = (DB.trainingCategories || []).map(cat => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('');
  document.getElementById('teCategory').innerHTML = catOpts;
  document.getElementById('teCategory').value = c.category || '';
  document.getElementById('teTitle').value = c.title || '';
  // Kiểu Lớp Học đã CỐ ĐỊNH từ lúc tạo (không có ô đổi ở đây, xem chú thích đầu modal) — chỉ cần ẩn/hiện
  // theo đúng c.mode hiện có, không cần onchange nào cả (khác form Tạo Mới có #tcMode sống).
  const teIsOnline = c.mode === 'ONLINE';
  document.getElementById('teInstructorFieldWrap').classList.toggle('hidden', teIsOnline);
  document.getElementById('teLocationFieldWrap').classList.toggle('hidden', teIsOnline);
  document.getElementById('teActualHoursWrap').classList.toggle('hidden', !isOnlineTrainingClass(c));
  document.getElementById('teActualHours').value = fmtTrainingHoursInput(c.actualHours);
  populateSystemUsersDatalist();
  const instructorUser = c.instructorUsername ? DB.users.find(u => u.username === c.instructorUsername) : null;
  document.getElementById('teInstructor').value = instructorUser
    ? `${instructorUser.name} — ${instructorUser.dept || 'Chưa rõ phòng'} (${instructorUser.username})`
    : (c.instructor || '');
  document.getElementById('teInstructorUsername').value = c.instructorUsername || '';
  document.getElementById('teStart').value = c.startTime || '';
  document.getElementById('teEnd').value = c.endTime || '';
  document.getElementById('teLocation').value = c.location || '';
  document.getElementById('teDeadline').value = c.registerDeadline || '';
  document.getElementById('teCapacity').value = c.capacity || '';
  document.getElementById('tePassScore').value = c.passScore != null ? c.passScore : '';
  const testOpts = DB.trainingTests.slice().sort((a, b) => b.id - a.id)
    .map(t => `<option value="${t.id}">${escapeHtml(t.title)} (${t.questions.length} câu)</option>`).join('');
  document.getElementById('teTestId').innerHTML = `<option value="">-- Không gán bài test --</option>` + testOpts;
  document.getElementById('teTestId').value = c.testId != null ? String(c.testId) : '';
  document.getElementById('teTestSecondsPerQuestion').value = c.testSecondsPerQuestion || 120;
  const courseOpts = DB.trainingCourses.slice().sort((a, b) => b.id - a.id)
    .map(co => `<option value="${co.id}">${escapeHtml(co.name)} (${escapeHtml(co.category)})</option>`).join('');
  document.getElementById('teCourseId').innerHTML = `<option value="">-- Không thuộc chương trình nào --</option>` + courseOpts;
  document.getElementById('teCourseId').value = c.courseId != null ? String(c.courseId) : '';
  document.getElementById('teParticipantGroup').value = c.participantGroup || '';
  document.getElementById('teDocumentIds').innerHTML = buildDocCheckboxListHTML(c.documentIds || []);
  document.getElementById('teDescription').value = c.description || '';
  teInviteListStaged = (Array.isArray(c.inviteList) ? c.inviteList : []).map(username => {
    const u = DB.users.find(x => x.username === username);
    return { username, name: u ? u.name : username, dept: u ? u.dept : '' };
  });
  teInviteListBase = teInviteListStaged.map(p => p.username);
  renderTrainingEditInviteListStagedList();
  teInviteFilePreviewItems = [];
  document.getElementById('teInviteFileInput').value = '';
  document.getElementById('teInviteFileStatus').innerText = '';
  document.getElementById('teInviteFilePreviewWrap').classList.add('hidden');
  document.getElementById('teInviteFileAddBtn').classList.add('hidden');
  document.getElementById('trainingEditClassModal').classList.remove('hidden');
}
function closeEditTrainingClassModal() {
  document.getElementById('trainingEditClassModal').classList.add('hidden');
}

let teInviteListBase = []; // danh sách mời lúc mở form sửa
async function submitEditTrainingClass(e) {
  e.preventDefault();
  const classId = Number(document.getElementById('teClassId').value);
  const instructorText = document.getElementById('teInstructor').value.trim();
  const instructorUsername = document.getElementById('teInstructorUsername').value;
  if (instructorText && !instructorUsername) {
    return alert('Vui lòng chọn đúng giảng viên từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm), hoặc để trống nếu chưa gán!');
  }
  const documentIds = collectCheckboxListIds('teDocumentIds');
  const payload = {
    category: document.getElementById('teCategory').value,
    title: document.getElementById('teTitle').value.trim(),
    instructor: instructorText,
    instructorUsername,
    startTime: document.getElementById('teStart').value,
    endTime: document.getElementById('teEnd').value,
    location: document.getElementById('teLocation').value.trim(),
    registerDeadline: document.getElementById('teDeadline').value,
    capacity: document.getElementById('teCapacity').value,
    passScore: document.getElementById('tePassScore').value,
    testId: document.getElementById('teTestId').value,
    testSecondsPerQuestion: document.getElementById('teTestSecondsPerQuestion').value,
    documentIds,
    description: document.getElementById('teDescription').value.trim(),
    // Chỉ gửi danh sách mời khi có sửa, để không ghi đè danh sách người khác vừa khoá.
    ...(teInviteListStaged.map(p => p.username).sort().join('\n') !== [...teInviteListBase].sort().join('\n') && { inviteList: teInviteListStaged.map(p => p.username), inviteListBase: teInviteListBase }),
    courseId: document.getElementById('teCourseId').value,
    participantGroup: document.getElementById('teParticipantGroup').value.trim()
  };
  const isOnline = isOnlineTrainingClass(DB.trainingClasses.find(x => x.id === classId) || {});
  if (isOnline) payload.actualHours = document.getElementById('teActualHours').value.trim();
  if (payload.testId) {
    const ps = Number(payload.passScore);
    if (payload.passScore === '' || !Number.isFinite(ps) || ps <= 0 || ps > 100) {
      return alert('⛔ Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)!');
    }
  }
  if (!(isOnline ? checkTrainingHoursInput('teActualHours') : confirmTrainingClassDurationIfAbnormal(payload.startTime, payload.endTime))) return;
  let updated;
  try {
    const result = await callRecordAction('trainingClasses', classId, 'edit', payload);
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingClasses.findIndex(x => x.id === classId);
  if (idx !== -1) DB.trainingClasses[idx] = updated;
  logSystemAction('INTERNAL', 'EDIT_TRAINING_CLASS', `Sửa lớp học [${updated.code} - ${updated.title}]`, 'SUCCESS', updated.code);
  alert('✅ Đã lưu thay đổi lớp học!');
  closeEditTrainingClassModal();
  renderTrainingLms();
}

async function registerForTrainingClass(classId) {
  const cls = DB.trainingClasses.find(c => c.id === classId);
  if (!cls) return;
  let newReg;
  try {
    const result = await callCreateAction('trainingRegistrations', {
      code: `DK-LOP-${classId}-${currentUser.username}-${Date.now()}`,
      classId, registeredAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    });
    newReg = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.trainingRegistrations.unshift(newReg);
  logSystemAction('INTERNAL', 'REGISTER_TRAINING_CLASS', `Đăng ký lớp học [${cls.code} - ${cls.title}]`, 'SUCCESS', cls.code);
  alert(`✅ Đã đăng ký lớp học thành công!${newReg.result === 'FAILED' ? '\n\nBạn đã thi trượt bài test của lớp này trước đó nên kết quả Chưa hoàn thành được giữ nguyên.' : ''}`);
  renderTrainingClasses();
  renderTrainingMyRegs();
}

function deleteTrainingClass(id) {
  if (!confirm('Xóa lớp học này? Lịch sử đăng ký/kết quả liên quan vẫn được giữ lại.')) return;
  callRecordAction('trainingClasses', id, 'delete', {}).then(() => {
    DB.trainingClasses = DB.trainingClasses.filter(c => c.id !== id);
    logSystemAction('INTERNAL', 'DELETE_TRAINING_CLASS', `Xóa lớp học [id ${id}]`, 'SUCCESS');
    renderTrainingClasses();
    populateTrainingClassMultiSelects();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- CHƯƠNG TRÌNH (trainingCourses, Đợt 4) ----------
// Catalog dùng chung, quản lý (tạo/xoá) CHỈ trainingManage (xem canManageTrainingLocal() +
// createValidation.js) — trainingClasses/trainingDocuments chỉ ĐỌC danh sách này qua
// populateTrainingCourseSelects() khi tạo/sửa của riêng chúng.
async function submitTrainingCourse(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền tạo chương trình đào tạo!');
  const category = document.getElementById('tccCategory').value;
  if (!category) return alert('Vui lòng chọn Loại Đào Tạo (thêm ở Quản Trị &gt; Quản Lý Danh Mục nếu chưa có)!');
  const isEdit = editingTrainingCourseId != null;
  const editingCourse = isEdit ? DB.trainingCourses.find(c => c.id === editingTrainingCourseId) : null;
  // Thumbnail (10/2026) — cùng khuôn banner Tuyển Dụng (submitRecruitmentJob(), moduleKey 'internalImage').
  // Đang sửa mà không chọn ảnh mới -> giữ nguyên thumbnail cũ (KHÔNG xoá).
  const thumbnailFile = document.getElementById('tccThumbnailFile').files[0];
  let thumbnailUrl = editingCourse ? (editingCourse.thumbnailUrl || '') : '';
  let thumbnailFileName = editingCourse ? (editingCourse.thumbnailFileName || '') : '';
  if (thumbnailFile) {
    try {
      const uploaded = await uploadFileToServer(thumbnailFile, 'internalImage');
      thumbnailUrl = uploaded.fileUrl;
      thumbnailFileName = uploaded.fileName;
    } catch (err) {
      return alert(`⛔ Tải ảnh minh hoạ thất bại: ${err.message}`);
    }
  }
  let customData;
  try {
    customData = await collectDynamicFieldsData('TRAINING_COURSE');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    name: document.getElementById('tccName').value.trim(),
    category,
    description: document.getElementById('tccDescription').value.trim(),
    thumbnailUrl, thumbnailFileName,
    customData
  };
  if (!isEdit) payload.code = `CT-${Date.now()}`; // code chỉ sinh lúc TẠO, giữ nguyên khi sửa.
  let savedCourse;
  try {
    if (isEdit) {
      const result = await callRecordAction('trainingCourses', editingTrainingCourseId, 'edit', payload);
      savedCourse = result.item;
    } else {
      const result = await callCreateAction('trainingCourses', payload);
      savedCourse = result.item;
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingCourses.findIndex(c => c.id === savedCourse.id);
  if (idx !== -1) DB.trainingCourses[idx] = savedCourse; else DB.trainingCourses.unshift(savedCourse);
  logSystemAction('INTERNAL', isEdit ? 'EDIT_TRAINING_COURSE' : 'CREATE_TRAINING_COURSE', `${isEdit ? 'Sửa' : 'Tạo'} chương trình đào tạo [${savedCourse.name}]`, 'SUCCESS', savedCourse.code);
  alert(isEdit ? '✅ Đã cập nhật chương trình thành công!' : '✅ Đã tạo chương trình thành công!');
  editingTrainingCourseId = null;
  resetTrainingCourseForm();
  renderTrainingLms();
  setPane('training', 'COURSES_LIST');
}
// resetTrainingCourseForm() — nút "↺ Làm Mới" + luồng tạo/sửa chương trình thành công ở trên. Cũng huỷ
// dở dang chế độ SỬA nếu đang mở (10/2026 — bấm "Làm Mới" khi đang sửa dở coi như huỷ sửa, quay về form
// trắng chế độ Thêm Mới, đúng kỳ vọng người dùng khi bấm nút này).
function resetTrainingCourseForm() {
  editingTrainingCourseId = null;
  const formEl = document.getElementById('trainingCourseForm');
  if (formEl) formEl.reset();
  clearSingleFileInput('tccThumbnailFile', 'tccThumbnailFileChip');
  updateTrainingCourseFormSubmitUI();
}

// Dạng thẻ (10/2026, theo yêu cầu người dùng "bổ sung thumbnail cho các chương trình") — thay bảng cũ,
// cùng khuôn renderRecruitmentJobs() (module-internalcomms-nhipsong.js): ảnh vuông object-contain +
// placeholder khi không có thumbnail, tên/loại/mô tả + nút Sửa/Xoá.
function renderTrainingCourses() {
  const container = document.getElementById('trainingCoursesContainer');
  if (!container) return;
  const list = DB.trainingCourses.slice().sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_trainingCourses').innerHTML = buildPaginationBoxHTML('trainingCourses', 'renderTrainingCourses');
  const pageItems = paginateList('trainingCourses', list, 'renderTrainingCourses', 'chương trình');

  if (!pageItems.length) { container.innerHTML = `<p class="col-span-full text-center p-4 text-gray-400 italic">Chưa có chương trình nào.</p>`; return; }
  const canManage = canManageTrainingLocal(currentUser);
  container.innerHTML = pageItems.map(c => {
    const thumbHTML = c.thumbnailUrl
      ? `<img src="${escapeHtml(c.thumbnailUrl)}" alt="${escapeHtml(c.name || '')}" loading="lazy" class="w-full h-full object-contain">`
      : `<div class="w-full h-full flex items-center justify-center text-3xl text-gray-300">🎓</div>`;
    // "Xem Tài Liệu" (10/2026, theo yêu cầu BP Đào Tạo) — đếm trainingDocuments.courseId trùng NGAY ở
    // đây để quyết định hiện/ẩn nút (ẩn khi chương trình chưa gắn tài liệu nào, tránh mở modal rỗng vô ích).
    const docCount = DB.trainingDocuments.filter(d => d.courseId === c.id).length;
    return `
    <div class="bg-white border rounded-lg shadow-sm overflow-hidden flex flex-col" data-course-id="${c.id}">
      <div class="w-full h-32 bg-gray-50 border-b flex items-center justify-center flex-shrink-0">${thumbHTML}</div>
      <div class="p-3 flex flex-col gap-1 flex-1">
        <h4 class="font-bold text-gray-800">${escapeHtml(c.name)}</h4>
        <p class="text-xs text-gray-500">${escapeHtml(c.category)}</p>
        ${c.description ? `<p class="text-xs text-gray-600 mt-1">${escapeHtml(c.description)}</p>` : ''}
        <div class="mt-auto pt-2 flex justify-end gap-2">
          ${docCount ? `<button data-op="openTrainingCourseDocsModal" data-arg0="${c.id}" class="text-emerald-700 font-bold hover:underline text-xs">📄 Xem Tài Liệu (${docCount})</button>` : ''}
          ${canManage ? `<button data-op="editTrainingCourse" data-arg0="${c.id}" class="text-indigo-600 font-bold hover:underline text-xs">Sửa</button>` : ''}
          ${canManage ? `<button data-op="deleteTrainingCourse" data-arg0="${c.id}" class="text-red-500 font-bold hover:underline text-xs">Xóa</button>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

// Modal "Xem Tài Liệu" của 1 Chương Trình (10/2026, theo yêu cầu BP Đào Tạo — thay cho auto-link từ Kế
// Hoạch Đào Tạo đã bỏ: BP Đào Tạo giờ gán tay trainingDocuments.courseId khi thêm tài liệu, rồi xem lại
// nhanh ở đây thay vì phải sang hẳn tab Kho Tài Liệu và tự lọc). Chỉ ĐỌC — không có action Sửa/Xoá ở
// modal này (đã có đủ ở tab Kho Tài Liệu), cùng khuôn modal trainingJoinClassModal (đọc-only phần giáo trình).
function openTrainingCourseDocsModal(courseId) {
  const course = DB.trainingCourses.find(c => c.id === courseId);
  if (!course) return;
  document.getElementById('trainingCourseDocsTitle').innerText = `📄 Tài Liệu — ${course.name}`;
  const docs = DB.trainingDocuments.filter(d => d.courseId === courseId).sort((a, b) => b.id - a.id);
  const body = document.getElementById('trainingCourseDocsBody');
  body.innerHTML = docs.length ? docs.map(d => {
    const mandatoryBadge = d.mandatory ? ' <span class="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold align-middle">⚠️ Bắt buộc</span>' : '';
    let actionHTML;
    if (d.docType === 'VIDEO' || isPdfTrainingDoc(d)) {
      actionHTML = trainingDocOpenLinkHTML(d);
    } else if (d.docType === 'IMAGE') {
      actionHTML = `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(d.fileUrl)}" class="w-16 h-16 object-cover rounded border" alt="${escapeHtml(d.title)}"></a>`;
    } else {
      actionHTML = `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener" class="bg-indigo-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-indigo-700 text-center">⬇️ Tải</a>`;
    }
    return `
    <div class="flex justify-between items-start gap-2 border rounded p-2">
      <div class="min-w-0">
        <div class="font-bold text-gray-800 text-sm">${escapeHtml(d.title)}${mandatoryBadge}</div>
        <div class="text-xs text-gray-500">${escapeHtml(d.category)}</div>
        ${d.description ? `<div class="text-xs text-gray-600 mt-1">${escapeHtml(d.description)}</div>` : ''}
      </div>
      <div class="flex-shrink-0">${actionHTML}</div>
    </div>`;
  }).join('') : `<p class="text-center text-gray-400 italic p-4">Chương trình này chưa gắn tài liệu nào.</p>`;
  document.getElementById('trainingCourseDocsModal').classList.remove('hidden');
}
function closeTrainingCourseDocsModal() {
  document.getElementById('trainingCourseDocsModal').classList.add('hidden');
}

// editingTrainingCourseId — id chương trình đang SỬA qua form phía trên (10/2026, thêm nút "✏️ Sửa" —
// trước đây chỉ Xoá, gõ sai tên/loại đào tạo phải xoá tạo lại từ đầu, MẤT liên kết với mọi
// trainingClasses/trainingDocuments/trainingPlans đã gắn courseId đó vì xoá-tạo-lại luôn đổi id mới).
// null = đang ở chế độ THÊM MỚI (như cũ).
let editingTrainingCourseId = null;
function editTrainingCourse(id) {
  const c = DB.trainingCourses.find(x => x.id === id);
  if (!c) return;
  editingTrainingCourseId = id;
  document.getElementById('tccName').value = c.name;
  document.getElementById('tccCategory').value = c.category;
  document.getElementById('tccDescription').value = c.description || '';
  clearSingleFileInput('tccThumbnailFile', 'tccThumbnailFileChip');
  updateTrainingCourseFormSubmitUI();
  setPane('training', 'COURSES_FORM');
}
function cancelEditTrainingCourse() {
  resetTrainingCourseForm();
  setPane('training', 'COURSES_LIST');
}
function updateTrainingCourseFormSubmitUI() {
  const isEdit = editingTrainingCourseId != null;
  const btn = document.getElementById('tccSubmitBtn');
  if (btn) btn.textContent = isEdit ? '💾 Cập Nhật' : 'Tạo Chương Trình';
  document.getElementById('tccCancelEditBtn')?.classList.toggle('hidden', !isEdit);
  const title = document.getElementById('trainingCourseFormTitle');
  if (title) title.textContent = isEdit ? '✏️ Sửa Chương Trình' : '➕ Tạo Chương Trình Mới';
}

function deleteTrainingCourse(id) {
  if (!confirm('Xóa chương trình này? Lớp học/tài liệu đã gắn chương trình này vẫn được giữ lại (chỉ mất dòng hiển thị "Chương trình:").')) return;
  callRecordAction('trainingCourses', id, 'delete', {}).then(() => {
    DB.trainingCourses = DB.trainingCourses.filter(c => c.id !== id);
    logSystemAction('INTERNAL', 'DELETE_TRAINING_COURSE', `Xóa chương trình đào tạo [id ${id}]`, 'SUCCESS');
    renderTrainingCourses();
    populateTrainingCourseSelects();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- KẾ HOẠCH ĐÀO TẠO (trainingPlans, Đợt 5) ----------
// readMonthFromDateInput()/setDateInputFromMonth() — dùng cho tdPlanMonthFrom/tdPlanMonthTo (Dashboard
// chính, tab 📊) vốn dùng type="date" (KHÔNG phải type="month" — input "chỉ chọn tháng" của trình duyệt
// hiển thị lỗi dạng gạch ngang trên nhiều trình duyệt/thiết bị, trong khi type="date" đáng tin cậy hơn
// nhiều). Ngày chọn chỉ để nhập cho dễ — ý nghĩa nghiệp vụ "theo tháng" (lưu trữ/lọc/báo cáo/mẫu Excel)
// giữ NGUYÊN 100%, luôn quy về đúng "YYYY-MM" (bỏ phần ngày) trước khi lưu/lọc.
function readMonthFromDateInput(id) {
  const v = document.getElementById(id)?.value || '';
  return v ? v.slice(0, 7) : '';
}
function setDateInputFromMonth(id, month) {
  const el = document.getElementById(id);
  if (el) el.value = month ? `${month}-01` : '';
}

// populateMonthYearSelectPair()/readMonthFromSelectPair()/setSelectPairFromMonth() (11/2026, theo yêu cầu
// người dùng — quay lại đúng "tháng/năm" ở tpMonth/tpDashMonth thay vì ô ngày đầy đủ như trên, nhưng
// KHÔNG quay lại type="month" native vốn đã xác nhận hiển thị lỗi dạng gạch ngang trên nhiều trình
// duyệt/thiết bị ở đợt trước) — cặp <select> Tháng(1-12)/Năm tự dựng, đáng tin cậy trên mọi trình duyệt
// (cùng tinh thần "không dùng cơ chế native không đáng tin cậy" như sdd*/datalist ở CLAUDE.md).
// allowEmpty=true: thêm "-- Tháng --" cho phép để trống (dùng cho tpDashMonth, bộ lọc "để trống = tất
// cả"); false: không có lựa chọn trống (dùng cho tpMonth, form Lập Kế Hoạch — bắt buộc chọn tháng).
function populateMonthYearSelectPair(numId, yearId) {
  const numSel = document.getElementById(numId);
  const yearSel = document.getElementById(yearId);
  if (numSel && !numSel.querySelector('option[value="1"]')) {
    for (let m = 1; m <= 12; m++) numSel.insertAdjacentHTML('beforeend', `<option value="${m}">Tháng ${m}</option>`);
  }
  if (yearSel && !yearSel.options.length) {
    const curYear = new Date().getFullYear();
    for (let y = curYear + 1; y >= curYear - 5; y--) yearSel.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
  }
}
function readMonthFromSelectPair(numId, yearId) {
  const m = document.getElementById(numId)?.value || '';
  const y = document.getElementById(yearId)?.value || '';
  if (!m || !y) return '';
  return `${y}-${String(m).padStart(2, '0')}`;
}
function setSelectPairFromMonth(numId, yearId, month) {
  const numSel = document.getElementById(numId);
  const yearSel = document.getElementById(yearId);
  if (!month) {
    if (numSel) numSel.value = '';
    if (yearSel) yearSel.value = '';
    return;
  }
  const [y, m] = month.split('-');
  if (numSel) numSel.value = String(Number(m));
  if (yearSel) {
    // Năm của bản ghi cũ có thể nằm ngoài khoảng mặc định (curYear-5..curYear+1) — tự thêm option nếu
    // thiếu, không âm thầm rơi về rỗng/sai năm khi mở Sửa 1 kế hoạch quá cũ/quá xa tương lai.
    if (!yearSel.querySelector(`option[value="${y}"]`)) yearSel.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
    yearSel.value = y;
  }
}
// Quản lý (lập/sửa) CHỈ trainingManage (cùng gác quyền như Chương Trình ở trên) — XOÁ chỉ Admin (cùng
// khuôn "xóa = quyền tối cao" của mọi collection Đào Tạo khác, xem deleteTrainingCourse() ở trên).
let editingTrainingPlanId = null;
async function submitTrainingPlan(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền lập kế hoạch đào tạo!');
  const month = readMonthFromSelectPair('tpMonthNum', 'tpMonthYear');
  if (!month) return alert('Vui lòng chọn Tháng!');
  let customData;
  try {
    customData = await collectDynamicFieldsData('TRAINING_PLAN');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    month,
    category: document.getElementById('tpCategory').value || '',
    courseId: document.getElementById('tpCourseId').value || null,
    targetDept: document.getElementById('tpTargetDept').value || '',
    audience: document.getElementById('tpAudience').value.trim(),
    plannedClasses: document.getElementById('tpPlannedClasses').value,
    plannedTrainees: document.getElementById('tpPlannedTrainees').value,
    plannedHours: document.getElementById('tpPlannedHours').value,
    // Ghi Nhận Thực Tế (10/2026) — xem chú thích đầy đủ tại khối "📝 Ghi Nhận Thực Tế" ở internalSection.html.
    instructor: document.getElementById('tpInstructor').value,
    jobTitle: document.getElementById('tpJobTitle').value,
    actualTrainingDateFrom: document.getElementById('tpActualTrainingDateFrom').value,
    actualTrainingDateTo: document.getElementById('tpActualTrainingDateTo').value,
    actualDuration: document.getElementById('tpActualDuration').value,
    actualParticipants: document.getElementById('tpActualParticipants').value,
    instructorRating: document.getElementById('tpInstructorRating').value,
    customData
  };
  if (payload.actualParticipants) {
    const liveStats = getTrainingPlanActualStats({
      month: payload.month, courseId: payload.courseId ? Number(payload.courseId) : null, targetDept: payload.targetDept
    });
    if (!confirmActualParticipantsIfAbnormal(payload.actualParticipants, payload.plannedTrainees, liveStats.actualTrainees)) return;
  }
  let saved;
  try {
    if (editingTrainingPlanId) {
      const result = await callRecordAction('trainingPlans', editingTrainingPlanId, 'edit', payload);
      saved = result.item;
    } else {
      const result = await callCreateAction('trainingPlans', payload);
      saved = result.item;
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingPlans.findIndex(p => p.id === saved.id);
  if (idx !== -1) DB.trainingPlans[idx] = saved; else DB.trainingPlans.unshift(saved);
  const wasEditing = !!editingTrainingPlanId;
  logSystemAction('INTERNAL', wasEditing ? 'EDIT_TRAINING_PLAN' : 'CREATE_TRAINING_PLAN', `${wasEditing ? 'Sửa' : 'Lập'} kế hoạch đào tạo tháng [${saved.month}]`, 'SUCCESS', String(saved.id));
  alert(wasEditing ? '✅ Đã cập nhật kế hoạch đào tạo!' : '✅ Đã lập kế hoạch đào tạo thành công!');
  cancelEditTrainingPlan();
  renderTrainingLms();
  setPane('training', 'PLANS_LIST');
}
// Thoát Sửa (nếu có) + trắng form — cũng là nút "↺ Làm Mới".
function resetTrainingPlanForm() {
  editingTrainingPlanId = null;
  document.getElementById('tpCancelEditBtn').classList.add('hidden');
  document.getElementById('tpSubmitBtn').innerText = 'Lập Kế Hoạch';
  document.getElementById('trainingPlanFormTitle').innerText = '➕ Lập Kế Hoạch Đào Tạo Mới';
  document.getElementById('trainingPlanForm').reset();
  // form.reset() không tự bắn sự kiện change trên tpCategory -> tpCourseId cần lọc lại thủ công (về
  // trạng thái "không lọc" vì tpCategory vừa reset về rỗng).
  filterTrainingPlanCourseOptions();
}
function cancelEditTrainingPlan() {
  resetTrainingPlanForm();
  setPane('training', 'PLANS_LIST');
}
function openEditTrainingPlan(id) {
  const plan = DB.trainingPlans.find(p => p.id === id);
  if (!plan) return;
  editingTrainingPlanId = id;
  setSelectPairFromMonth('tpMonthNum', 'tpMonthYear', plan.month);
  // tpCategory PHẢI set + lọc lại tpCourseId TRƯỚC khi set value đã lưu — lọc SAU khi set value có thể
  // làm mất lựa chọn đã lưu (nếu chương trình đó không khớp category hiện chọn).
  document.getElementById('tpCategory').value = plan.category || '';
  filterTrainingPlanCourseOptions();
  document.getElementById('tpCourseId').value = plan.courseId != null ? String(plan.courseId) : '';
  document.getElementById('tpTargetDept').value = plan.targetDept || '';
  document.getElementById('tpAudience').value = plan.audience || '';
  document.getElementById('tpPlannedClasses').value = plan.plannedClasses || 0;
  document.getElementById('tpPlannedTrainees').value = plan.plannedTrainees || 0;
  document.getElementById('tpPlannedHours').value = plan.plannedHours || 0;
  document.getElementById('tpInstructor').value = plan.instructor || '';
  document.getElementById('tpJobTitle').value = plan.jobTitle || '';
  // Fallback hiển thị dữ liệu CŨ (actualTrainingDate, 1 ngày không giờ) vào ô "Từ" nếu kế hoạch này chưa
  // từng được lưu theo khuôn mới (actualTrainingDateFrom/To) — không làm mất hiển thị dữ liệu lịch sử.
  document.getElementById('tpActualTrainingDateFrom').value = plan.actualTrainingDateFrom
    || (plan.actualTrainingDate ? `${plan.actualTrainingDate}T00:00` : '');
  document.getElementById('tpActualTrainingDateTo').value = plan.actualTrainingDateTo || '';
  document.getElementById('tpActualDuration').value = plan.actualDuration || '';
  document.getElementById('tpActualParticipants').value = plan.actualParticipants || '';
  document.getElementById('tpInstructorRating').value = plan.instructorRating ?? '';
  document.getElementById('tpCancelEditBtn').classList.remove('hidden');
  document.getElementById('tpSubmitBtn').innerText = 'Lưu Thay Đổi';
  document.getElementById('trainingPlanFormTitle').innerText = `✏️ Sửa Kế Hoạch — Tháng ${plan.month}`;
  setPane('training', 'PLANS_FORM');
  document.getElementById('trainingPlanForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function deleteTrainingPlanAction(id) {
  if (!confirm('Xóa kế hoạch đào tạo này?')) return;
  callRecordAction('trainingPlans', id, 'delete', {}).then(() => {
    DB.trainingPlans = DB.trainingPlans.filter(p => p.id !== id);
    logSystemAction('INTERNAL', 'DELETE_TRAINING_PLAN', `Xóa kế hoạch đào tạo [id ${id}]`, 'SUCCESS');
    renderTrainingLms();
  }).catch(err => alert(`⛔ ${err.message}`));
}

function renderTrainingPlans() {
  const tbody = document.getElementById('trainingPlansTableBody');
  if (!tbody) return;
  const list = DB.trainingPlans.slice().sort((a, b) => String(b.month || '').localeCompare(String(a.month || '')) || b.id - a.id);

  document.getElementById('paginationContainer_trainingPlans').innerHTML = buildPaginationBoxHTML('trainingPlans', 'renderTrainingPlans');
  const pageItems = paginateList('trainingPlans', list, 'renderTrainingPlans', 'kế hoạch');

  if (!pageItems.length) { tbody.innerHTML = `<tr><td colspan="9" class="text-center p-4 text-gray-400 italic">Chưa có kế hoạch đào tạo nào.</td></tr>`; return; }
  const canManage = canManageTrainingLocal(currentUser);
  tbody.innerHTML = pageItems.map(p => {
    const course = p.courseId != null ? DB.trainingCourses.find(c => c.id === p.courseId) : null;
    const pct = getTrainingPlanCompletionPct(p);
    const overdue = isTrainingPlanOverdue(p);
    return `
    <tr class="hover:bg-gray-50">
      <td class="border p-2 font-bold text-gray-800">${escapeHtml(p.month)}${overdue ? ' <span class="text-red-600 text-[10px] font-bold">⚠️ Quá hạn</span>' : ''}</td>
      <td class="border p-2">${course ? escapeHtml(course.name) : '<span class="text-gray-400 italic">—</span>'}</td>
      <td class="border p-2">${p.instructor ? escapeHtml(p.instructor) : '<span class="text-gray-400 italic">—</span>'}${p.targetDept ? `<br><span class="text-xs text-gray-400">${escapeHtml(p.targetDept)}</span>` : ''}</td>
      <td class="border p-2">${escapeHtml(p.audience || '')}</td>
      <td class="border p-2 text-center">${p.plannedClasses || 0}</td>
      <td class="border p-2 text-center">${p.plannedTrainees || 0}</td>
      <td class="border p-2 text-center">${p.plannedHours || 0}</td>
      <td class="border p-2 text-center">${pct == null ? '<span class="text-gray-400 italic">—</span>' : `${pct}%`}</td>
      <td class="border p-2 text-center space-x-2">
        ${canDecideTraining() ? `<button data-op="openEditTrainingPlan" data-arg0="${p.id}" class="text-blue-600 font-bold hover:underline text-xs">Sửa</button>` : ''}
        ${currentUser.perms?.admin ? `<button data-op="deleteTrainingPlanAction" data-arg0="${p.id}" class="text-red-500 font-bold hover:underline text-xs">Xóa</button>` : ''}
      </td>
    </tr>`;
  }).join('');
}

// ---------- Kế Hoạch Đào Tạo: đối chiếu KẾ HOẠCH với số THẬT (Đợt 5) ----------
// Số thực tế KHÔNG lưu ở đâu cả — tính SỐNG từ DB.trainingClasses/DB.trainingRegistrations mỗi lần xem,
// cùng tinh thần "không lưu cái tính được" đã áp dụng cho sessionState/pinExpiresAt... trong app. "Đơn
// vị" của kế hoạch (targetDept) đối chiếu với trainingRegistrations.dept (dept của NGƯỜI ĐĂNG KÝ, tự
// động gán đúng phòng ban thật của họ lúc đăng ký — forceOwnDept, xem createValidation.js) — CỐ TÌNH
// KHÔNG đối chiếu với trainingClasses.dept (chỉ là phòng ban của người TẠO lớp, không phải "đơn vị lớp
// học phục vụ", xem baseline/ghi chú đầu module).
function trainingPlanMonthRange(month) {
  const parts = String(month || '').split('-').map(Number);
  const y = parts[0], m = parts[1];
  if (!y || !m) return { start: NaN, end: NaN };
  return { start: new Date(y, m - 1, 1).getTime(), end: new Date(y, m, 1).getTime() };
}
// v33.77: lớp Online mở nhiều ngày nên lấy Giờ Học Thực Tế đã khai, chưa khai thì 0. Lớp Offline lấy giờ kết thúc trừ giờ bắt đầu.
const isOnlineTrainingClass = (cls) => cls.mode !== 'OFFLINE';
const fmtTrainingHoursInput = (h) => (h ? String(h).replace('.', ',') : '');
function parseTrainingHours(raw) {
  const text = String(raw ?? '').trim().replace(',', '.'), n = /^\d{1,4}(\.\d+)?$/.test(text) ? Math.round(Number(text) * 100) / 100 : NaN;
  return n > 0 && n <= 500 ? n : null;
}
function checkTrainingHoursInput(id) {
  const el = document.getElementById(id), h = parseTrainingHours(el.value);
  if (h == null) { el.focus(); alert('⛔ Vui lòng nhập Giờ Học Thực Tế, là số lớn hơn 0 và không quá 500. Ví dụ 1,5 là 1 giờ 30 phút.'); return false; }
  return h <= TRAINING_CLASS_DURATION_WARN_HOURS || confirm(`Giờ Học Thực Tế đang là ${fmtTrainingHoursInput(h)} giờ. Bạn có chắc đúng không?`);
}
const trainingClassesMissingHours = () => (DB.trainingClasses || []).filter(c => isOnlineTrainingClass(c) && !(c.actualHours > 0));
// Dòng nhắc ở hai màn báo cáo; chỉ người Quản lý đào tạo có nút khai.
function renderTrainingHoursNotice() {
  const n = trainingClassesMissingHours().length, btn = canManageTrainingLocal(currentUser) ? `<button type="button" data-op="openTrainingHoursModal" class="${n ? 'bg-blue-700 text-white hover:bg-blue-800' : 'border border-gray-400 bg-white text-gray-800'} px-3 py-1.5 rounded font-bold">Khai giờ học</button>` : '';
  const html = n || btn ? `<div class="border ${n ? 'border-amber-400 bg-amber-50' : 'border-gray-300 bg-white'} rounded p-3 flex justify-between items-center gap-3 flex-wrap text-sm text-gray-800"><div>${n ? `<b>${n} lớp online chưa khai giờ học thực tế</b><div>Lớp chưa khai được tính 0 giờ trong báo cáo.</div>` : 'Các lớp online đều đã khai giờ học thực tế.'}</div>${btn}</div>` : '';
  document.querySelectorAll('[data-training-hours-notice]').forEach(el => { el.innerHTML = html; });
}
let trainingHoursEdits = null; // id lớp → chữ đang gõ, giữ lại khi tìm hoặc lọc
function openTrainingHoursModal() {
  if (!canManageTrainingLocal(currentUser)) return;
  trainingHoursEdits = new Map();
  document.getElementById('trainingHoursFind').value = ''; document.getElementById('trainingHoursMsg').textContent = '';
  document.getElementById('trainingHoursOnlyMissing').checked = trainingClassesMissingHours().length > 0;
  drawTrainingHoursRows(); document.getElementById('trainingHoursModal').classList.remove('hidden'); document.getElementById('trainingHoursBox').focus();
}
function closeTrainingHoursModal() {
  if (document.getElementById('trainingHoursBox').inert || (changedTrainingHours().length && !confirm('Số giờ vừa nhập chưa lưu. Đóng và bỏ các số này?'))) return;
  hideTrainingHoursModal();
}
function hideTrainingHoursModal() {
  trainingHoursEdits = null; document.getElementById('trainingHoursModal').classList.add('hidden');
  [...document.querySelectorAll('[data-op="openTrainingHoursModal"]')].find(b => b.offsetParent)?.focus();
}
document.addEventListener('keydown', (e) => { const m = document.getElementById('trainingHoursModal'); if (e.key === 'Escape' && m && !m.classList.contains('hidden')) closeTrainingHoursModal(); });
function changedTrainingHours() {
  return [...(trainingHoursEdits || [])].filter(([id, v]) => v.trim() !== fmtTrainingHoursInput(DB.trainingClasses.find(c => c.id === id)?.actualHours));
}
function noteTrainingHours(id, value) { trainingHoursEdits.set(id, value); document.getElementById('trainingHoursMsg').textContent = ''; }
function drawTrainingHoursRows() {
  const find = stripVnDiacritics(document.getElementById('trainingHoursFind').value.trim().toLowerCase()), missing = new Set(trainingClassesMissingHours().map(c => c.id)), only = document.getElementById('trainingHoursOnlyMissing').checked;
  const day = (t) => (t ? t.slice(0, 10).split('-').reverse().join('/') : 'Không đặt'), td = 'border p-2';
  const list = DB.trainingClasses.filter(c => isOnlineTrainingClass(c) && (!only || missing.has(c.id)) && stripVnDiacritics(`${c.title || ''} ${c.code || ''}`.toLowerCase()).includes(find)).sort((a, b) => String(b.startTime || '').localeCompare(String(a.startTime || '')));
  document.getElementById('trainingHoursMissingLabel').textContent = `Chỉ hiện lớp chưa khai (${missing.size})`;
  document.getElementById('trainingHoursRows').innerHTML = list.map(c => `<tr><td class="${td}"><b>${escapeHtml(c.title || '')}</b><div class="text-xs text-gray-600">Mã lớp: ${escapeHtml(c.code || '')}</div><div class="sm:hidden text-xs text-gray-600">Mở: ${day(c.startTime)}<br>Đóng: ${day(c.endTime)}</div></td><td class="${td} hidden sm:table-cell">${day(c.startTime)}</td><td class="${td} hidden sm:table-cell">${day(c.endTime)}</td><td class="${td}"><input value="${escapeHtml(trainingHoursEdits.get(c.id) ?? fmtTrainingHoursInput(c.actualHours))}" data-op-input="noteTrainingHours" data-arg0="${c.id}" data-arg-value="1" inputmode="decimal" maxlength="8" autocomplete="off" placeholder="Nhập số giờ" aria-label="Giờ học thực tế: ${escapeHtml(c.title || '')}" class="w-28 border p-1.5 rounded ${missing.has(c.id) ? 'border-amber-500 bg-amber-50' : ''}"></td></tr>`).join('') || `<tr><td colspan="4" class="border p-3 text-center text-gray-600">Không có lớp online nào phù hợp.</td></tr>`;
}
async function saveTrainingHours() {
  const box = document.getElementById('trainingHoursBox'), msg = document.getElementById('trainingHoursMsg'), changed = changedTrainingHours(); msg.textContent = '';
  if (!changed.length) { msg.textContent = 'Chưa có số giờ nào thay đổi.'; return; }
  const bad = changed.find(([, v]) => parseTrainingHours(v) == null);
  if (bad) { msg.textContent = `${DB.trainingClasses.find(c => c.id === bad[0])?.title}: nhập số lớn hơn 0 và không quá 500, ví dụ 1,5.`; return; }
  const big = changed.filter(([, v]) => parseTrainingHours(v) > TRAINING_CLASS_DURATION_WARN_HOURS).length;
  if (big && !confirm(`Có ${big} lớp khai trên ${TRAINING_CLASS_DURATION_WARN_HOURS} giờ. Bạn có chắc đúng không?`)) return;
  box.inert = true;
  try {
    const r = await callRecordAction('trainingClasses', 'all', 'actual-hours', { items: changed.map(([id, v]) => ({ id, actualHours: parseTrainingHours(v) })) });
    r.items.forEach(x => { const c = DB.trainingClasses.find(y => y.id === x.id); if (c) c.actualHours = x.actualHours; });
    logSystemAction('INTERNAL', 'EDIT_TRAINING_CLASS', `Khai giờ học thực tế cho ${r.items.length} lớp online`, 'SUCCESS');
    renderTrainingLms(); const left = changed.length - r.items.length;
    if (left) { drawTrainingHoursRows(); msg.textContent = `Đã lưu ${r.items.length} lớp, còn ${left} lớp chưa lưu được. Bấm Lưu để thử lại; vẫn không được thì lớp có thể đã bị xoá.`; return; }
    hideTrainingHoursModal(); alert(`✅ Đã lưu giờ học thực tế cho ${r.items.length} lớp.`);
  } catch (err) { msg.textContent = `Chưa lưu được: ${err.message}`; } finally { box.inert = false; }
}
function trainingClassDurationHours(cls) {
  if (isOnlineTrainingClass(cls)) return cls.actualHours > 0 ? cls.actualHours : 0;
  if (!cls.startTime || !cls.endTime) return 0;
  const ms = new Date(cls.endTime).getTime() - new Date(cls.startTime).getTime();
  return ms > 0 ? ms / 3600000 : 0;
}
// Lớp học THẬT tính vào 1 kế hoạch — cùng THÁNG bắt đầu; nếu kế hoạch có gắn Chương Trình thì lớp cũng
// phải cùng courseId, không gắn thì tính MỌI lớp phát sinh trong tháng đó (không lọc theo đơn vị ở bước
// này — trainingClasses không có khái niệm "đơn vị lớp phục vụ", lọc theo đơn vị chỉ áp dụng ở bước đăng
// ký bên dưới).
// Tên giảng viên trên kế hoạch là chữ tự do, có thể ghi nhiều người cách nhau bằng dấu phẩy, chấm phẩy, gạch chéo hoặc xuống dòng.
const trainingNameKey = (v) => String(v || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
function trainingPlanTaughtBy(plan, cls) {
  const names = String(plan.instructor || '').split(/[,;\/&\n]+/).map(trainingNameKey).filter(Boolean);
  return !names.length || names.includes(trainingNameKey(cls.instructor)) || trainingNameKey(plan.instructor) === trainingNameKey(cls.instructor);
}
// v33.24: kế hoạch không gắn Chương Trình mà có ghi giảng viên thì chỉ tính lớp của đúng giảng viên đó.
function getClassesForTrainingPlan(plan) {
  const { start, end } = trainingPlanMonthRange(plan.month);
  if (!Number.isFinite(start)) return [];
  return DB.trainingClasses.filter(c => {
    if (!c.startTime) return false;
    const t = new Date(c.startTime).getTime();
    if (!(t >= start && t < end)) return false;
    if (plan.courseId != null ? c.courseId !== plan.courseId : !trainingPlanTaughtBy(plan, c)) return false;
    return true;
  });
}
function getTrainingPlanActualStats(plan) {
  const classes = getClassesForTrainingPlan(plan);
  const classIds = new Set(classes.map(c => c.id));
  let regs = DB.trainingRegistrations.filter(r => classIds.has(r.classId) && r.result !== 'CANCELLED');
  if (plan.targetDept) regs = regs.filter(r => r.dept === plan.targetDept);
  const actualClasses = classes.length;
  const actualTrainees = new Set(regs.map(r => r.creator)).size; // distinct học viên, không đếm theo dòng đăng ký
  const actualHours = classes.reduce((sum, c) => sum + trainingClassDurationHours(c), 0);
  return { classes, regs, actualClasses, actualTrainees, actualHours };
}

// Cảnh báo KHÔNG CHẶN CỨNG (11/2026, theo phản ánh người dùng xem báo cáo "Theo Dõi Kế Hoạch Đào Tạo"
// thấy "Giờ TT" 1 dòng ra tới 483 giờ) — "Giờ TT" ở báo cáo tính SỐNG bằng tổng trainingClassDurationHours()
// của mọi lớp trong tháng/chương trình đó (xem getTrainingPlanActualStats() ở trên), nên 1 lớp nhập nhầm
// Kết Thúc (chọn nhầm tháng/ngày) sẽ âm thầm kéo lệch cả báo cáo rất lớn mà không ai hay. 1 lớp trong hệ
// thống luôn là 1 buổi/1 đợt liên tục (đào tạo nhiều ngày thực tế sẽ tách thành nhiều lớp riêng từng
// ngày) nên vượt hẳn 24 giờ gần như luôn là do nhập sai, không phải khoá học dài thật — nhưng vẫn CHO
// LƯU nếu người dùng xác nhận đúng ý (VD lớp online kéo dài qua đêm thật), chỉ hỏi lại cho chắc.
const TRAINING_CLASS_DURATION_WARN_HOURS = 24;
function confirmTrainingClassDurationIfAbnormal(startTime, endTime) {
  if (!startTime || !endTime) return true;
  const hours = trainingClassDurationHours({ mode: 'OFFLINE', startTime, endTime });
  if (hours <= TRAINING_CLASS_DURATION_WARN_HOURS) return true;
  return confirm(`⚠️ Khoảng thời gian Bắt Đầu → Kết Thúc đang tính ra ${hours.toFixed(1)} giờ — bất thường cho 1 lớp học (thường do chọn nhầm ngày/tháng ở ô Kết Thúc). Số giờ này sẽ cộng vào cột "Giờ TT" ở báo cáo Theo Dõi Kế Hoạch Đào Tạo.\n\nBạn có CHẮC CHẮN đã nhập đúng Bắt Đầu/Kết Thúc không?\n\nBấm OK để vẫn lưu, Hủy để sửa lại.`);
}
// LỖI ĐÃ VÁ (12/2026, theo yêu cầu người dùng — báo cáo thật phát hiện 1 lớp "Đào tạo Tân binh" ra tới
// 483 giờ TT, hỏi "giờ thực tế lấy ở đâu ra") — confirmTrainingClassDurationIfAbnormal() ở trên CHỈ cảnh
// báo LÚC NHẬP (lớp tạo/sửa TRƯỚC khi có cảnh báo này, hoặc người dùng lỡ bấm OK bỏ qua, vẫn nằm im
// trong CSDL và âm thầm kéo lệch báo cáo mà không ai biết). Quét TOÀN BỘ DB.trainingClasses (KHÔNG lệ
// thuộc bộ lọc đang xem ở Dashboard — lỗi nhập liệu loại này có thể nằm ở BẤT KỲ lớp nào, không chỉ lớp
// đang lọc) để liệt kê sẵn mọi lớp vượt ngưỡng, giúp BP Đào Tạo tự rà soát + sửa tận gốc 1 lần, không phải
// dò tay từng lớp trong "🏫 Danh Sách Lớp Học".
function computeAbnormalTrainingClasses() {
  return (DB.trainingClasses || []).filter(c => !isOnlineTrainingClass(c))
    .map(c => ({ cls: c, hours: trainingClassDurationHours(c) }))
    .filter(x => x.hours > TRAINING_CLASS_DURATION_WARN_HOURS)
    .sort((a, b) => b.hours - a.hours);
}

// Cảnh báo KHÔNG CHẶN CỨNG khi "SL Tham Gia Thực Tế" (actualParticipants, 1 trong 6 field "Ghi Nhận Thực
// Tế" điền tay — KHÔNG đối chiếu/thay thế Học Viên TT tính sống, xem chú thích ở createValidation.js) nhập
// vào lệch quá xa so với "Học Viên KH" đã đặt lúc lập kế hoạch — thường do gõ nhầm số (thiếu/thừa 1 chữ
// số, VD "5" thay vì "54"). Neo theo plannedTrainees (con số người lập kế hoạch CHỦ ĐÍCH đặt ra) làm
// tham chiếu chính, KHÔNG neo theo liveActualTrainees (số đăng ký qua hệ thống) — vì số đăng ký qua hệ
// thống rất hay gần 0 với đào tạo có người tham gia không đăng ký qua app (xem getTrainingPlanActualStats()),
// nếu lấy làm mốc dưới sẽ gần như không bao giờ cảnh báo được (mốc dưới ≈ 0 thì số nào nhập cũng "qua").
// Chỉ dùng plannedTrainees khi >0; nếu kế hoạch không đặt số học viên nào thì không có gì để đối chiếu,
// bỏ qua cảnh báo (không chặn, không áp dụng mù quáng khi thiếu dữ liệu tham chiếu).
const TRAINING_PLAN_PARTICIPANTS_WARN_RATIO = 3;
function confirmActualParticipantsIfAbnormal(actualParticipants, plannedTrainees, liveActualTrainees) {
  const n = Number(actualParticipants);
  if (!Number.isFinite(n) || n <= 0) return true;
  const planned = Number(plannedTrainees) || 0;
  if (!planned) return true;
  const tooHigh = n > planned * TRAINING_PLAN_PARTICIPANTS_WARN_RATIO;
  const tooLow = n < planned / TRAINING_PLAN_PARTICIPANTS_WARN_RATIO;
  if (!tooHigh && !tooLow) return true;
  return confirm(`⚠️ "SL Tham Gia Thực Tế" đang nhập là ${n}, chênh lệch khá xa so với "Học Viên KH" (${planned}) đã đặt lúc lập kế hoạch (Học Viên TT đăng ký qua hệ thống hiện là ${liveActualTrainees}). Bạn kiểm tra lại số liệu cho chắc trước khi lưu nhé?\n\nBấm OK để vẫn lưu, Hủy để sửa lại.`);
}
// % hoàn thành = trung bình 3 chiều (số lớp/số học viên/giờ), mỗi chiều chặn trần 100% (vượt kế hoạch ở
// 1 chiều không kéo % chung lên bất thường) — null nếu kế hoạch không đặt số nào cả (không có gì đối chiếu).
function getTrainingPlanCompletionPct(plan) {
  const stats = getTrainingPlanActualStats(plan);
  const ratios = [];
  if (plan.plannedClasses > 0) ratios.push(Math.min(stats.actualClasses / plan.plannedClasses, 1));
  if (plan.plannedTrainees > 0) ratios.push(Math.min(stats.actualTrainees / plan.plannedTrainees, 1));
  if (plan.plannedHours > 0) ratios.push(Math.min(stats.actualHours / plan.plannedHours, 1));
  if (!ratios.length) return null;
  return Math.round((ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100);
}
// "Quá hạn/chưa thực hiện" — tính SỐNG theo giờ hệ thống: tháng kế hoạch đã trôi qua HẲN (đã sang tháng
// sau) và số thật còn thiếu so với kế hoạch (lớp hoặc học viên).
function isTrainingPlanOverdue(plan) {
  const { end } = trainingPlanMonthRange(plan.month);
  if (!Number.isFinite(end) || Date.now() < end) return false;
  const stats = getTrainingPlanActualStats(plan);
  return stats.actualClasses < (plan.plannedClasses || 0) || stats.actualTrainees < (plan.plannedTrainees || 0);
}

// Tổng hợp Dashboard theo bộ lọc (tháng/chương trình/đơn vị/đối tượng) — dùng CHUNG cho cả khối "Theo
// Dõi Thực Hiện" (drill vào đúng 1 tháng) LẪN "Dashboard" tổng quan (để trống tháng = mọi tháng đã lập kế
// hoạch), vì cả 2 chỉ khác nhau ở phạm vi lọc, không khác cách tính.
function computeTrainingPlanDashboard(filters) {
  let plans = DB.trainingPlans.slice();
  if (filters.month) plans = plans.filter(p => p.month === filters.month);
  // monthFrom/monthTo (11/2026, theo yêu cầu người dùng "cho phép từ tháng đến tháng để báo cáo chính
  // xác hơn" — dùng cho khối "📅 Theo Kế Hoạch Tháng" ở Dashboard, renderTrainingDashboardMonthSection())
  // — so sánh chuỗi "YYYY-MM" ĐÚNG theo thứ tự thời gian (định dạng cố định, so sánh chuỗi = so sánh
  // ngày). Độc lập với `filters.month` (khớp CHÍNH XÁC 1 tháng, dùng ở khối "Theo Dõi Thực Hiện") — 2
  // nơi gọi dùng 1 trong 2 kiểu lọc, không dùng chung 1 lúc.
  if (filters.monthFrom) plans = plans.filter(p => p.month >= filters.monthFrom);
  if (filters.monthTo) plans = plans.filter(p => p.month <= filters.monthTo);
  if (filters.courseId) plans = plans.filter(p => p.courseId === filters.courseId);
  if (filters.targetDept) plans = plans.filter(p => p.targetDept === filters.targetDept);
  const audienceNeedle = (filters.audience || '').trim().toLowerCase();
  if (audienceNeedle) plans = plans.filter(p => (p.audience || '').toLowerCase().includes(audienceNeedle));

  // Nhiều kế hoạch cùng khớp một lớp thì lớp đó chỉ đếm một lần trong mỗi dòng cộng.
  let totalPlannedClasses = 0, totalPlannedTrainees = 0, totalPlannedHours = 0;
  const allClasses = new Set(), hoursOf = (set) => [...set].reduce((s, c) => s + trainingClassDurationHours(c), 0);
  const distinctTrainees = new Set();
  const overdue = [];
  const byMonth = new Map(), byInstructor = new Map(), byCourse = new Map();
  const bump = (map, key, plan, stats) => {
    const row = map.get(key) || { key, plannedClasses: 0, plannedTrainees: 0, plannedHours: 0, classSet: new Set(), traineeSet: new Set() };
    row.plannedClasses += plan.plannedClasses || 0;
    row.plannedTrainees += plan.plannedTrainees || 0;
    row.plannedHours += plan.plannedHours || 0;
    stats.classes.forEach(c => row.classSet.add(c));
    stats.regs.forEach(r => row.traineeSet.add(r.creator));
    map.set(key, row);
  };
  // Theo Giảng Viên / Chức Danh / Đơn Vị (10/2026, theo yêu cầu BP Đào Tạo — thay cho "Theo Đơn Vị" cũ) —
  // khoá nhóm = giảng viên+chức danh+đơn vị (3 field điền tay ở "Ghi Nhận Thực Tế"), cộng dồn thêm 2 chỉ
  // số KHÔNG tính sống được (actualParticipants/instructorRating do BP Đào Tạo điền tay, không có trong
  // getTrainingPlanActualStats()): participantsSum cộng dồn bình thường, ratingSum/ratingCount để tính
  // điểm trung bình (bỏ qua dòng chưa chấm điểm — instructorRating null, xem normalizeTrainingPlanFields()).
  const bumpInstructor = (plan, stats) => {
    const instructor = plan.instructor || '(Chưa gán giảng viên)';
    const key = `${instructor}||${plan.jobTitle || ''}||${plan.targetDept || ''}`;
    const row = byInstructor.get(key) || {
      key, instructor, jobTitle: plan.jobTitle || '', targetDept: plan.targetDept || '',
      plannedClasses: 0, plannedTrainees: 0, plannedHours: 0, classSet: new Set(),
      traineeSet: new Set(), participantsSum: 0, ratingSum: 0, ratingCount: 0
    };
    row.plannedClasses += plan.plannedClasses || 0;
    row.plannedTrainees += plan.plannedTrainees || 0;
    row.plannedHours += plan.plannedHours || 0;
    stats.classes.forEach(c => row.classSet.add(c));
    stats.regs.forEach(r => row.traineeSet.add(r.creator));
    row.participantsSum += plan.actualParticipants || 0;
    if (plan.instructorRating != null) { row.ratingSum += plan.instructorRating; row.ratingCount++; }
    byInstructor.set(key, row);
  };

  plans.forEach(plan => {
    const stats = getTrainingPlanActualStats(plan);
    totalPlannedClasses += plan.plannedClasses || 0;
    totalPlannedTrainees += plan.plannedTrainees || 0;
    totalPlannedHours += plan.plannedHours || 0;
    stats.classes.forEach(c => allClasses.add(c));
    stats.regs.forEach(r => distinctTrainees.add(r.creator));
    if (isTrainingPlanOverdue(plan)) overdue.push({ plan, stats });

    bump(byMonth, plan.month, plan, stats);
    bumpInstructor(plan, stats);
    const course = plan.courseId != null ? DB.trainingCourses.find(c => c.id === plan.courseId) : null;
    bump(byCourse, course ? course.name : '(Không gắn chương trình)', plan, stats);
  });

  const finalizeRows = (map) => [...map.values()]
    .map(r => ({ ...r, actualTrainees: r.traineeSet.size, actualClasses: r.classSet.size, actualHours: hoursOf(r.classSet) }))
    .sort((a, b) => String(a.key).localeCompare(String(b.key)));
  const finalizeInstructorRows = () => [...byInstructor.values()]
    .map(r => ({ ...r, actualTrainees: r.traineeSet.size, actualClasses: r.classSet.size, actualHours: hoursOf(r.classSet), avgRating: r.ratingCount ? Math.round((r.ratingSum / r.ratingCount) * 10) / 10 : null }))
    .sort((a, b) => a.instructor.localeCompare(b.instructor));

  const totalActualClasses = allClasses.size, totalActualHours = hoursOf(allClasses);
  const ratios = [];
  if (totalPlannedClasses > 0) ratios.push(Math.min(totalActualClasses / totalPlannedClasses, 1));
  if (totalPlannedTrainees > 0) ratios.push(Math.min(distinctTrainees.size / totalPlannedTrainees, 1));
  if (totalPlannedHours > 0) ratios.push(Math.min(totalActualHours / totalPlannedHours, 1));
  const pct = ratios.length ? Math.round((ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100) : null;

  return {
    plans, totalPlannedClasses, totalPlannedTrainees, totalPlannedHours,
    totalActualClasses, totalActualTrainees: distinctTrainees.size, totalActualHours,
    pct, overdue,
    byMonth: finalizeRows(byMonth), byInstructor: finalizeInstructorRows(), byCourse: finalizeRows(byCourse)
  };
}

let currentTrainingPlanDashboardData = null;
function renderTrainingPlanDashboard() {
  const wrap = document.getElementById('tpDashResultWrap');
  if (!wrap) return;
  const filters = {
    month: readMonthFromSelectPair('tpDashMonthNum', 'tpDashMonthYear'),
    courseId: Number(document.getElementById('tpDashCourseId')?.value) || null,
    targetDept: document.getElementById('tpDashTargetDept')?.value || '',
    audience: document.getElementById('tpDashAudience')?.value || ''
  };
  const data = computeTrainingPlanDashboard(filters);
  currentTrainingPlanDashboardData = data;

  const fmtHours = (h) => (Math.round(h * 100) / 100).toLocaleString('vi-VN');
  const breakdownTable = (title, rows, keyLabel) => `
    <div class="mt-3">
      <h4 class="font-bold text-xs text-gray-700 mb-1">${escapeHtml(title)}</h4>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs bg-white">
          <thead><tr class="bg-gray-100 text-left">
            <th class="border p-1.5">${escapeHtml(keyLabel)}</th>
            <th class="border p-1.5 text-center">Số Lớp (TT/KH)</th>
            <th class="border p-1.5 text-center">Học Viên (TT/KH)</th>
            <th class="border p-1.5 text-center">Giờ (TT/KH)</th>
          </tr></thead>
          <tbody>${rows.length ? rows.map(r => `
            <tr>
              <td class="border p-1.5">${escapeHtml(String(r.key))}</td>
              <td class="border p-1.5 text-center">${r.actualClasses}/${r.plannedClasses}</td>
              <td class="border p-1.5 text-center">${r.actualTrainees}/${r.plannedTrainees}</td>
              <td class="border p-1.5 text-center">${fmtHours(r.actualHours)}/${fmtHours(r.plannedHours)}</td>
            </tr>`).join('') : `<tr><td colspan="4" class="text-center p-2 text-gray-400 italic">Không có dữ liệu.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;

  // Theo Giảng Viên / Chức Danh / Đơn Vị (10/2026, thay cho "Theo Đơn Vị" cũ, theo yêu cầu BP Đào Tạo) —
  // 2 cột cuối (SL Tham Gia TT/Điểm Đánh Giá GV) đến từ "Ghi Nhận Thực Tế" điền tay, KHÔNG tính sống như
  // các cột TT/KH khác, nên hiện riêng thay vì gộp chung khuôn breakdownTable() ở trên.
  const instructorTable = `
    <div class="mt-3">
      <h4 class="font-bold text-xs text-gray-700 mb-1">Theo Giảng Viên / Chức Danh / Đơn Vị</h4>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs bg-white">
          <thead><tr class="bg-gray-100 text-left">
            <th class="border p-1.5">Giảng Viên</th>
            <th class="border p-1.5">Chức Danh</th>
            <th class="border p-1.5">Đơn Vị/Phòng Ban</th>
            <th class="border p-1.5 text-center">Số Lớp (TT/KH)</th>
            <th class="border p-1.5 text-center">Học Viên (TT/KH)</th>
            <th class="border p-1.5 text-center">Giờ (TT/KH)</th>
            <th class="border p-1.5 text-center">SL Tham Gia TT</th>
            <th class="border p-1.5 text-center">Điểm Đánh Giá GV</th>
          </tr></thead>
          <tbody>${data.byInstructor.length ? data.byInstructor.map(r => `
            <tr>
              <td class="border p-1.5">${escapeHtml(r.instructor)}</td>
              <td class="border p-1.5">${r.jobTitle ? escapeHtml(r.jobTitle) : '<span class="text-gray-400 italic">—</span>'}</td>
              <td class="border p-1.5">${r.targetDept ? escapeHtml(r.targetDept) : '<span class="text-gray-400 italic">—</span>'}</td>
              <td class="border p-1.5 text-center">${r.actualClasses}/${r.plannedClasses}</td>
              <td class="border p-1.5 text-center">${r.actualTrainees}/${r.plannedTrainees}</td>
              <td class="border p-1.5 text-center">${fmtHours(r.actualHours)}/${fmtHours(r.plannedHours)}</td>
              <td class="border p-1.5 text-center">${r.participantsSum || '<span class="text-gray-400 italic">—</span>'}</td>
              <td class="border p-1.5 text-center">${r.avgRating == null ? '<span class="text-gray-400 italic">—</span>' : r.avgRating}</td>
            </tr>`).join('') : `<tr><td colspan="8" class="text-center p-2 text-gray-400 italic">Không có dữ liệu.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;

  // ⚠️ Lớp Học Có Thời Lượng Bất Thường (12/2026) — xem chú thích đầy đủ tại computeAbnormalTrainingClasses().
  const abnormalClasses = computeAbnormalTrainingClasses();
  const abnormalSection = abnormalClasses.length ? `
    <div class="mt-3">
      <h4 class="font-bold text-xs text-red-700 mb-1">⚠️ Lớp Học Có Thời Lượng Bất Thường (&gt; ${TRAINING_CLASS_DURATION_WARN_HOURS} giờ) — nên rà soát lại Thời Gian Kết Thúc</h4>
      <p class="text-[11px] text-gray-500 mb-1">Các lớp dưới đây đang cộng số giờ rất lớn vào cột "Giờ TT" ở báo cáo trên, thường do chọn nhầm ngày/tháng ở ô Kết Thúc lúc tạo/sửa lớp. Bấm "✏️ Sửa" để chỉnh lại Thời Gian Kết Thúc cho đúng.</p>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs bg-white">
          <thead><tr class="bg-red-50 text-left">
            <th class="border p-1.5">Tên Lớp</th>
            <th class="border p-1.5">Giảng Viên</th>
            <th class="border p-1.5">Bắt Đầu</th>
            <th class="border p-1.5">Kết Thúc</th>
            <th class="border p-1.5 text-center">Số Giờ Tính Ra</th>
            <th class="border p-1.5 text-center">Thao Tác</th>
          </tr></thead>
          <tbody>${abnormalClasses.map(({ cls, hours }) => `
            <tr>
              <td class="border p-1.5"><b>${escapeHtml(cls.title || '')}</b><div class="text-xs text-gray-600">Mã lớp: ${escapeHtml(cls.code || '')}</div></td>
              <td class="border p-1.5">${cls.instructor ? escapeHtml(cls.instructor) : '<span class="text-gray-400 italic">—</span>'}</td>
              <td class="border p-1.5">${escapeHtml((cls.startTime || '').replace('T', ' '))}</td>
              <td class="border p-1.5">${escapeHtml((cls.endTime || '').replace('T', ' '))}</td>
              <td class="border p-1.5 text-center font-bold text-red-700">${fmtHours(hours)}</td>
              <td class="border p-1.5 text-center"><button type="button" data-op="openEditTrainingClassModal" data-arg0="${cls.id}" class="bg-gray-500 text-white px-2 py-1 rounded text-xs font-bold hover:bg-gray-600">✏️ Sửa</button></td>
            </tr>`).join('')}</tbody>
        </table>
      </div>
    </div>` : '';

  const overdueRows = data.overdue.map(({ plan, stats }) => {
    const course = plan.courseId != null ? DB.trainingCourses.find(c => c.id === plan.courseId) : null;
    return `<tr>
      <td class="border p-1.5">${escapeHtml(plan.month)}</td>
      <td class="border p-1.5">${course ? escapeHtml(course.name) : '<span class="text-gray-400 italic">—</span>'}</td>
      <td class="border p-1.5">${escapeHtml(plan.targetDept || '')}</td>
      <td class="border p-1.5 text-center">${stats.actualClasses}/${plan.plannedClasses || 0}</td>
      <td class="border p-1.5 text-center">${stats.actualTrainees}/${plan.plannedTrainees || 0}</td>
    </tr>`;
  }).join('');

  wrap.innerHTML = `
    <div class="grid grid-cols-2 md:grid-cols-3 gap-3 text-center">
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">Số Lớp (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${data.totalActualClasses}/${data.totalPlannedClasses}</div></div>
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">CBNV Được Đào Tạo (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${data.totalActualTrainees}/${data.totalPlannedTrainees}</div></div>
      <div class="bg-white border border-emerald-200 rounded p-3"><div class="text-xs text-gray-600">Giờ Đào Tạo (Thực Tế/Kế Hoạch)</div><div class="font-bold text-lg text-emerald-800">${fmtHours(data.totalActualHours)}/${fmtHours(data.totalPlannedHours)}</div></div>
      <div class="bg-white border border-violet-200 rounded p-3"><div class="text-xs text-gray-600">Tỷ Lệ Hoàn Thành</div><div class="font-bold text-lg text-violet-800">${data.pct == null ? '—' : data.pct + '%'}</div></div>
      <div class="bg-white border border-amber-200 rounded p-3"><div class="text-xs text-gray-600">Kế Hoạch Quá Hạn/Chưa Thực Hiện</div><div class="font-bold text-lg text-amber-700">${data.overdue.length}</div></div>
      <div class="bg-white border border-gray-200 rounded p-3"><div class="text-xs text-gray-600">Số Kế Hoạch Đang Xem</div><div class="font-bold text-lg text-gray-700">${data.plans.length}</div></div>
    </div>
    ${breakdownTable('Theo Tháng', data.byMonth, 'Tháng')}
    ${instructorTable}
    ${breakdownTable('Theo Chương Trình', data.byCourse, 'Chương Trình')}
    ${abnormalSection}
    <div class="mt-3">
      <h4 class="font-bold text-xs text-gray-700 mb-1">⚠️ Quá Hạn / Chưa Thực Hiện</h4>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs bg-white">
          <thead><tr class="bg-amber-50 text-left"><th class="border p-1.5">Tháng</th><th class="border p-1.5">Chương Trình</th><th class="border p-1.5">Đơn Vị</th><th class="border p-1.5 text-center">Số Lớp (TT/KH)</th><th class="border p-1.5 text-center">Học Viên (TT/KH)</th></tr></thead>
          <tbody>${overdueRows || `<tr><td colspan="5" class="text-center p-2 text-gray-400 italic">Không có kế hoạch nào quá hạn.</td></tr>`}</tbody>
        </table>
      </div>
    </div>
    <div class="flex justify-end pt-2">
      <button data-op="exportTrainingPlanDashboardExcel" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">📊 Xuất Excel</button>
    </div>
  `;
}
function exportTrainingPlanDashboardExcel() {
  const data = currentTrainingPlanDashboardData;
  if (!data) return;
  const columns = [
    { header: 'Tháng', key: 'month', width: 12 },
    { header: 'Chương Trình', key: 'course', width: 28 },
    { header: 'Giảng Viên Đào Tạo', key: 'instructor', width: 20 },
    { header: 'Chức Danh', key: 'jobTitle', width: 18 },
    { header: 'Đơn Vị', key: 'dept', width: 20 },
    { header: 'Đối Tượng', key: 'audience', width: 20 },
    { header: 'Số Lớp KH', key: 'plannedClasses', width: 12 },
    { header: 'Số Lớp TT', key: 'actualClasses', width: 12 },
    { header: 'Học Viên KH', key: 'plannedTrainees', width: 12 },
    { header: 'Học Viên TT', key: 'actualTrainees', width: 12 },
    { header: 'Giờ KH', key: 'plannedHours', width: 10 },
    { header: 'Giờ TT', key: 'actualHours', width: 10 },
    { header: '% Hoàn Thành', key: 'pct', width: 12 },
    { header: 'Từ Ngày Giờ Tổ Chức', key: 'actualTrainingDateFrom', width: 18 },
    { header: 'Đến Ngày Giờ Tổ Chức', key: 'actualTrainingDateTo', width: 18 },
    { header: 'Thời Gian Đào Tạo', key: 'actualDuration', width: 16 },
    { header: 'SL Tham Gia Thực Tế', key: 'actualParticipants', width: 14 },
    { header: 'Điểm Đánh Giá GV', key: 'instructorRating', width: 14 }
  ];
  const rows = data.plans.map(plan => {
    const course = plan.courseId != null ? DB.trainingCourses.find(c => c.id === plan.courseId) : null;
    const stats = getTrainingPlanActualStats(plan);
    return {
      month: plan.month, course: course ? course.name : '', instructor: plan.instructor || '', jobTitle: plan.jobTitle || '',
      dept: plan.targetDept || '', audience: plan.audience || '',
      plannedClasses: plan.plannedClasses || 0, actualClasses: stats.actualClasses,
      plannedTrainees: plan.plannedTrainees || 0, actualTrainees: stats.actualTrainees,
      plannedHours: plan.plannedHours || 0, actualHours: Math.round(stats.actualHours * 100) / 100,
      pct: getTrainingPlanCompletionPct(plan) ?? '',
      // Fallback cho kế hoạch cũ chưa từng lưu theo khuôn mới — xem openEditTrainingPlan().
      actualTrainingDateFrom: plan.actualTrainingDateFrom || plan.actualTrainingDate || '',
      actualTrainingDateTo: plan.actualTrainingDateTo || '', actualDuration: plan.actualDuration || '',
      actualParticipants: plan.actualParticipants || '', instructorRating: plan.instructorRating ?? ''
    };
  });
  downloadXlsxFromServer('theo_doi_ke_hoach_dao_tao.xlsx', 'Theo Dõi Kế Hoạch Đào Tạo', columns, rows);
}

// ---------- Báo Cáo Đào Tạo Tổng Hợp (5 sheet, theo mẫu Excel BP Đào Tạo đang dùng thủ công, 11/2026)
// ----------
// Khác hẳn exportTrainingPlanDashboardExcel() ở trên (1 sheet, nguồn trainingPlans — kế hoạch + "Ghi Nhận
// Thực Tế" nhập tay): đây là báo cáo MỚI, RIÊNG, nguồn CHÍNH là trainingClasses/trainingRegistrations
// (dữ liệu LMS thật, chi tiết từng lớp/học viên) + trainingPlans (chỉ dùng cho 2 việc: "Số lớp dự kiến
// theo kế hoạch" ở sheet tổng hợp, và toàn bộ sheet Giảng Viên Nội Bộ — xem phân tích gap đã thống nhất
// với người dùng). KHÔNG đụng/thay thế gì ở hàm cũ.
//
// 4 quyết định đã chốt với người dùng (11/2026):
// 1. "Đối tượng tham gia đào tạo" → field MỚI trainingClasses.participantGroup (xem createValidation.js).
// 2. "Số lượng học viên dự kiến" (từng lớp) → dùng TẠM trainingClasses.capacity.
// 3. "Hình thức đánh giá sau Đào tạo" → tên trainingTests.title của bài test gắn lớp (nếu có).
// 4. Sheet "Báo cáo Tân Binh" → đổi đơn vị báo cáo từ "theo tuần/lớp" (mẫu gốc) sang "theo NGƯỜI/giai
//    đoạn" (map đúng onboardingPaths/onboardingProgress đã có sẵn 3 giai đoạn GĐ1/GĐ2/GĐ3) — mẫu gốc tổ
//    chức theo tuần/lớp là 1 khái niệm trainingClasses CHƯA mô hình hoá (gap lớn, người dùng chọn map
//    sang cơ chế theo người đã có thay vì xây mới).
//
// "Lớp Tân Binh" (loại khỏi 2 biến thể "không tính Tân Binh" ở sheet Báo cáo tổng hợp) nhận diện qua
// trainingClasses.category chứa "tân binh" (không phân biệt hoa/thường) — khớp đúng cách BP Đào Tạo đặt
// Loại Đào Tạo cho các lớp hội nhập CBNV mới (xem danh mục trainingCategories), không có cách nhận diện
// nào chuẩn hơn qua trainingCourses (courseId là tuỳ chọn, nhiều lớp Tân Binh không gắn Chương Trình).
function isTanBinhTrainingClass(cls) {
  return String(cls.category || '').trim().toLowerCase().includes('tân binh');
}
function trainingReportTestTitleForClass(cls) {
  if (cls.testId == null) return '';
  const test = DB.trainingTests.find(t => t.id === cls.testId);
  return test ? test.title : '';
}
// Tỉ lệ tính trên tổng số người, không lấy trung bình các tỉ lệ (lớp 1 người và lớp 50 người không ngang nhau).
const trainingRate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 1000 : '');
function trainingRatesOf(rows) {
  const sum = (list, k) => list.reduce((s, r) => s + r[k], 0), sized = rows.filter(r => r.expected), rest = sized.filter(r => !r.isTanBinh);
  return {
    avgParticipationRate: trainingRate(sum(sized, 'participated'), sum(sized, 'expected')),
    avgParticipationRateExTanBinh: trainingRate(sum(rest, 'participated'), sum(rest, 'expected')),
    avgPassRate: trainingRate(sum(rows, 'passed'), sum(rows, 'participated'))
  };
}
function computeTrainingReportFull(year) {
  const classes = DB.trainingClasses.filter(c => c.startTime && new Date(c.startTime).getFullYear() === year);

  // ---- Sheet 1: Data chi tiết (1 dòng / lớp) ----
  const detail = classes.map(c => {
    const regs = DB.trainingRegistrations.filter(r => r.classId === c.id && r.result !== 'CANCELLED');
    const participated = regs.length;
    const passed = regs.filter(r => r.result === 'PASSED').length;
    const expected = c.capacity || 0;
    const start = new Date(c.startTime);
    return {
      className: c.title,
      startTime: c.startTime, endTime: c.endTime,
      trainingDay: start.getDate(), trainingMonth: start.getMonth() + 1,
      durationHours: Math.round(trainingClassDurationHours(c) * 100) / 100,
      participantGroup: c.participantGroup || '', instructor: c.instructor || '',
      expected, participated, passed,
      participationRate: expected ? Math.round((participated / expected) * 1000) / 1000 : '',
      passRate: participated ? Math.round((passed / participated) * 1000) / 1000 : '',
      evaluationMethod: trainingReportTestTitleForClass(c),
      isTanBinh: isTanBinhTrainingClass(c)
    };
  }).sort((a, b) => new Date(a.startTime) - new Date(b.startTime));

  // ---- Sheet 2: Báo cáo (gộp theo Tên lớp + Tháng) ----
  const byClassMonth = new Map();
  detail.forEach(r => {
    const key = `${r.className}||${r.trainingMonth}`;
    const row = byClassMonth.get(key) || {
      className: r.className, month: r.trainingMonth, participantGroup: r.participantGroup,
      classCount: 0, hoursSum: 0, days: [], expectedSum: 0, participatedSum: 0, passedSum: 0
    };
    row.classCount++;
    row.hoursSum += r.durationHours;
    row.passedSum += r.passed;
    row.days.push(r.trainingDay);
    row.expectedSum += r.expected;
    row.participatedSum += r.participated;
    byClassMonth.set(key, row);
  });
  const summary = [...byClassMonth.values()].sort((a, b) => a.month - b.month || a.className.localeCompare(b.className))
    .map(r => ({
      className: r.className, classCount: r.classCount, hoursPerClass: Math.round((r.hoursSum / r.classCount) * 100) / 100, // trung bình một lớp
      totalHours: Math.round(r.hoursSum * 100) / 100,
      organizedDays: r.days.sort((a, b) => a - b).join(','), month: r.month, participantGroup: r.participantGroup,
      expected: r.expectedSum, participated: r.participatedSum,
      passRate: trainingRate(r.passedSum, r.participatedSum)
    }));

  // ---- Sheet 4: Báo cáo tổng hợp (12 tháng + dòng Tổng năm) ----
  const plansOfYear = DB.trainingPlans.filter(p => p.month && p.month.startsWith(String(year)));
  const monthRows = [];
  for (let m = 1; m <= 12; m++) {
    const monthDetail = detail.filter(r => r.trainingMonth === m);
    const monthDetailExTanBinh = monthDetail.filter(r => !r.isTanBinh);
    const plannedClasses = plansOfYear.filter(p => Number(p.month.split('-')[1]) === m)
      .reduce((s, p) => s + (p.plannedClasses || 0), 0);
    const sum = (arr, f) => arr.reduce((s, r) => s + f(r), 0);
    monthRows.push({
      month: m,
      plannedClasses,
      totalClasses: monthDetail.length,
      totalHours: Math.round(sum(monthDetail, r => r.durationHours) * 100) / 100,
      expectedExTanBinh: sum(monthDetailExTanBinh, r => r.expected),
      expected: sum(monthDetail, r => r.expected),
      participatedExTanBinh: sum(monthDetailExTanBinh, r => r.participated),
      participated: sum(monthDetail, r => r.participated),
      passedExTanBinh: sum(monthDetailExTanBinh, r => r.passed),
      passed: sum(monthDetail, r => r.passed),
      ...trainingRatesOf(monthDetail),
      completionRate: plannedClasses ? Math.round((monthDetail.length / plannedClasses) * 1000) / 1000 : ''
    });
  }
  const yearTotal = {
    month: `Năm ${year}`,
    plannedClasses: sumField(monthRows, 'plannedClasses'), totalClasses: sumField(monthRows, 'totalClasses'),
    totalHours: Math.round(sumField(monthRows, 'totalHours') * 100) / 100,
    expectedExTanBinh: sumField(monthRows, 'expectedExTanBinh'), expected: sumField(monthRows, 'expected'),
    participatedExTanBinh: sumField(monthRows, 'participatedExTanBinh'), participated: sumField(monthRows, 'participated'),
    passedExTanBinh: sumField(monthRows, 'passedExTanBinh'), passed: sumField(monthRows, 'passed'),
    ...trainingRatesOf(detail),
    completionRate: trainingRate(sumField(monthRows.filter(r => r.plannedClasses), 'totalClasses'), sumField(monthRows, 'plannedClasses')) // chỉ các tháng có kế hoạch
  };

  // ---- Sheet 3: Báo cáo Tân Binh (theo NGƯỜI/giai đoạn — quyết định #4) ----
  const tanBinhRows = DB.onboardingProgress.filter(p => p.startDate && new Date(p.startDate).getFullYear() === year)
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate))
    .map(p => ({
      employeeName: p.employeeName, pathName: p.pathName, startDate: p.startDate,
      // 'FAILED' (12/2026, chỉ GĐ1 có gán "Lớp Học Tham Chiếu" — xem confirmOnboardingStage() ở
      // lib/recordActions.js) phải bắt riêng, không để rơi vào nhánh "⏳ Chưa xác nhận" (sai sự thật —
      // ĐÃ được đánh giá, chỉ là Không Hoàn Thành) — mirror đúng khuôn 3-nhánh stage3 ngay dưới.
      stage1: p.stage1Result === 'CONFIRMED' ? `✅ Đã xác nhận (${p.stage1ConfirmedAt || ''})`
        : p.stage1Result === 'FAILED' ? `❌ Không hoàn thành (${p.stage1ConfirmedAt || ''})` : '⏳ Chưa xác nhận',
      stage2: p.stage2Result === 'CONFIRMED' ? `✅ Đã xác nhận (${p.stage2ConfirmedAt || ''})` : '⏳ Chưa xác nhận',
      stage3: p.stage3Evaluation === 'PASSED' ? `✅ Đạt (${p.stage3EvaluatedAt || ''})`
        : p.stage3Evaluation === 'FAILED' ? `❌ Không đạt (${p.stage3EvaluatedAt || ''})` : '⏳ Chưa đánh giá',
      certificate: p.certificateIssued ? `✅ Đã cấp (${p.certificateIssuedAt || ''})` : ''
    }));
  const tanBinhSummary = {
    total: tanBinhRows.length,
    stage1Done: DB.onboardingProgress.filter(p => p.startDate && new Date(p.startDate).getFullYear() === year && p.stage1Result === 'CONFIRMED').length,
    stage2Done: DB.onboardingProgress.filter(p => p.startDate && new Date(p.startDate).getFullYear() === year && p.stage2Result === 'CONFIRMED').length,
    stage3Done: DB.onboardingProgress.filter(p => p.startDate && new Date(p.startDate).getFullYear() === year && p.stage3Evaluation === 'PASSED').length
  };

  // ---- Sheet 5: Báo cáo Giảng viên nội bộ (nguồn trainingPlans — gần như có sẵn, đóng gói lại layout) ----
  const byInstructorMonth = new Map();
  plansOfYear.forEach(plan => {
    if (!plan.instructor) return;
    const key = `${plan.instructor}||${plan.month}`;
    const stats = getTrainingPlanActualStats(plan);
    const row = byInstructorMonth.get(key) || {
      instructor: plan.instructor, month: Number(plan.month.split('-')[1]),
      classes: new Set(), days: new Set(), ratingSum: 0, ratingCount: 0, participants: 0
    };
    stats.classes.forEach(c => row.classes.add(c));
    if (plan.actualTrainingDateFrom) row.days.add(new Date(plan.actualTrainingDateFrom).getDate());
    if (plan.instructorRating != null) { row.ratingSum += plan.instructorRating; row.ratingCount++; }
    row.participants += plan.actualParticipants || 0;
    byInstructorMonth.set(key, row);
  });
  const instructorRows = [...byInstructorMonth.values()].sort((a, b) => a.instructor.localeCompare(b.instructor) || a.month - b.month)
    .map(r => ({
      instructor: r.instructor, hours: Math.round([...r.classes].reduce((s, c) => s + trainingClassDurationHours(c), 0) * 100) / 100, month: r.month,
      days: [...r.days].sort((a, b) => a - b).join(','),
      rating: r.ratingCount ? Math.round((r.ratingSum / r.ratingCount) * 100) / 100 : '',
      participants: r.participants
    }));

  return { year, detail, summary, monthRows, yearTotal, tanBinhRows, tanBinhSummary, instructorRows };
}
function sumField(rows, key) { return rows.reduce((s, r) => s + (Number(r[key]) || 0), 0); }

// Dựng lại #trYearSelect mỗi lần vào tab PLANS (cùng danh sách năm như Dashboard tdYear ở trên) — giữ
// nguyên lựa chọn hiện tại của người dùng nếu năm đó vẫn còn trong danh sách (tránh nhảy về mặc định mỗi
// lần render lại do gõ ô lọc khác trong cùng panel).
function populateTrainingReportYearSelect() {
  const sel = document.getElementById('trYearSelect');
  if (!sel) return;
  const prev = sel.value;
  const years = trainingDashboardYearOptions();
  sel.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  sel.value = years.includes(Number(prev)) ? prev : String(new Date().getFullYear());
}
function exportTrainingReportFullExcel() {
  const yearInput = document.getElementById('trYearSelect');
  const year = Number(yearInput?.value) || new Date().getFullYear();
  const data = computeTrainingReportFull(year);

  const detailSheet = {
    sheetName: 'Data chi tiết',
    columns: [
      { header: 'Tên Lớp', key: 'className', width: 24 }, { header: 'Bắt Đầu', key: 'startTime', width: 18 },
      { header: 'Kết Thúc', key: 'endTime', width: 18 }, { header: 'Ngày Tổ Chức', key: 'trainingDay', width: 12 },
      { header: 'Tháng', key: 'trainingMonth', width: 8 }, { header: 'Thời Lượng (giờ)', key: 'durationHours', width: 14 },
      { header: 'Đối Tượng Tham Gia', key: 'participantGroup', width: 20 }, { header: 'Giảng Viên', key: 'instructor', width: 20 },
      { header: 'SL Dự Kiến', key: 'expected', width: 12 }, { header: 'SL Tham Gia', key: 'participated', width: 12 },
      { header: 'SL Đạt', key: 'passed', width: 10 }, { header: 'Tỉ Lệ Tham Gia', key: 'participationRate', width: 14 },
      { header: 'Tỉ Lệ Đạt', key: 'passRate', width: 12 }, { header: 'Hình Thức Đánh Giá', key: 'evaluationMethod', width: 28 }
    ],
    rows: data.detail
  };
  const summarySheet = {
    sheetName: 'Báo cáo',
    columns: [
      { header: 'Tên Lớp', key: 'className', width: 24 }, { header: 'Số Lớp', key: 'classCount', width: 10 },
      { header: 'Thời Lượng TB (giờ/lớp)', key: 'hoursPerClass', width: 14 }, { header: 'Tổng Số Giờ', key: 'totalHours', width: 12 },
      { header: 'Ngày Tổ Chức', key: 'organizedDays', width: 18 }, { header: 'Tháng', key: 'month', width: 8 },
      { header: 'Đối Tượng', key: 'participantGroup', width: 20 }, { header: 'SL Dự Kiến', key: 'expected', width: 12 },
      { header: 'SL Tham Gia', key: 'participated', width: 12 }, { header: 'Tỉ Lệ Đạt', key: 'passRate', width: 12 }
    ],
    rows: data.summary
  };
  const monthColumns = [
    { header: 'Tháng', key: 'month', width: 10 }, { header: 'Số Lớp Dự Kiến Theo Kế Hoạch', key: 'plannedClasses', width: 16 },
    { header: 'Tổng Số Lớp Thực Hiện', key: 'totalClasses', width: 16 }, { header: 'Tổng Số Giờ Đào Tạo', key: 'totalHours', width: 14 },
    { header: 'SL Dự Kiến (không tính Tân Binh)', key: 'expectedExTanBinh', width: 18 }, { header: 'SL Dự Kiến', key: 'expected', width: 12 },
    { header: 'SL Tham Gia (không tính Tân Binh)', key: 'participatedExTanBinh', width: 18 }, { header: 'SL Tham Gia', key: 'participated', width: 12 },
    { header: 'SL Đạt (không tính Tân Binh)', key: 'passedExTanBinh', width: 18 }, { header: 'SL Đạt', key: 'passed', width: 10 },
    { header: 'Tỉ Lệ Tham Gia', key: 'avgParticipationRate', width: 14 }, { header: 'Tỉ Lệ Tham Gia (không tính Tân Binh)', key: 'avgParticipationRateExTanBinh', width: 18 },
    { header: 'Tỉ Lệ Đạt', key: 'avgPassRate', width: 12 }, { header: 'Tỉ Lệ Hoàn Thành Mục Tiêu', key: 'completionRate', width: 16 }
  ];
  const monthTotalSheet = { sheetName: 'Báo cáo tổng hợp', columns: monthColumns, rows: [...data.monthRows, data.yearTotal] };
  const tanBinhSheet = {
    sheetName: 'Báo cáo Tân binh',
    columns: [
      { header: 'Nhân Viên', key: 'employeeName', width: 22 }, { header: 'Lộ Trình', key: 'pathName', width: 24 },
      { header: 'Ngày Vào Làm', key: 'startDate', width: 16 }, { header: 'Giai Đoạn 1', key: 'stage1', width: 26 },
      { header: 'Giai Đoạn 2', key: 'stage2', width: 26 }, { header: 'Giai Đoạn 3', key: 'stage3', width: 26 },
      { header: 'Chứng Chỉ', key: 'certificate', width: 24 }
    ],
    rows: [...data.tanBinhRows,
      { employeeName: '', pathName: '', startDate: '', stage1: `Tổng: ${data.tanBinhSummary.total}`, stage2: `Đã GĐ1: ${data.tanBinhSummary.stage1Done}`, stage3: `Đã GĐ2: ${data.tanBinhSummary.stage2Done}`, certificate: `Hoàn thành GĐ3: ${data.tanBinhSummary.stage3Done}` }]
  };
  const instructorSheet = {
    sheetName: 'Báo cáo Giảng viên nội bộ',
    columns: [
      { header: 'Giảng Viên', key: 'instructor', width: 22 }, { header: 'Thời Lượng Đào Tạo (giờ)', key: 'hours', width: 16 },
      { header: 'Tháng', key: 'month', width: 8 }, { header: 'Ngày Đào Tạo', key: 'days', width: 18 },
      { header: 'Điểm Đánh Giá', key: 'rating', width: 12 }, { header: 'Số Lượng Học Viên', key: 'participants', width: 14 }
    ],
    rows: data.instructorRows
  };

  downloadMultiSheetXlsxFromServer(`bao_cao_dao_tao_${data.year}.xlsx`, [detailSheet, summarySheet, tanBinhSheet, monthTotalSheet, instructorSheet]);
}

// ---------- Nhập Kế Hoạch Từ Excel (theo tháng) ----------
// Cùng khuôn onTrainingRosterFileChange()/confirmTrainingRosterAdd() (roster) — parse-preview NGAY khi
// chọn file (server đối chiếu tên Chương Trình với DB.trainingCourses thật), rồi CONFIRM ở bước sau mới
// thật sự tạo — mỗi dòng đi qua ĐÚNG POST /api/create/trainingPlans (được kiểm tra lại đầy đủ), KHÔNG tin
// nguyên dữ liệu xem trước để ghi thẳng hàng loạt.
let trainingPlanImportPreviewItems = [];
async function onTrainingPlanImportFileChange(event) {
  const file = event.target.files[0];
  trainingPlanImportPreviewItems = [];
  document.getElementById('tpImportPreviewWrap').classList.add('hidden');
  document.getElementById('tpImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('tpImportStatus');
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/training/parse-plan-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // duplicateInFile/duplicateExisting (lib/importDedup.js, gắn sẵn ở server — route NÀY đọc được đúng
    // trainingPlans đã có nên tự tính được cả 2 cờ thật, KHÔNG cần client tự so thêm như Danh Mục Đầu
    // Tư/Danh Sách Công Việc Vận Hành). Mặc định BỎ CHỌN checkbox "Nhập dòng này" cho dòng nghi trùng
    // (an toàn hơn), người dùng tự tick lại nếu vẫn muốn thêm — mirror ĐÚNG khuôn Budget Lines.
    data.items.forEach((it, idx) => { it._idx = idx; it.include = it.monthValid && !it.duplicateInFile && !it.duplicateExisting; });
    trainingPlanImportPreviewItems = data.items;
    const validCount = data.items.filter(it => it.monthValid).length;
    const dupCount = data.items.filter(it => it.duplicateInFile || it.duplicateExisting).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${validCount}/${data.items.length} dòng hợp lệ`
      + (dupCount ? `, ${dupCount} dòng NGHI TRÙNG (đã bỏ chọn sẵn, tick lại nếu vẫn muốn thêm).` : '.');
    document.getElementById('tpImportPreviewBody').innerHTML = data.items.map((it) => {
      const dupNote = it.duplicateInFile ? '⚠️ Trùng dòng khác trong file này'
        : (it.duplicateExisting ? '⚠️ Trùng kế hoạch đã có (cùng Tháng/Chương trình/Đơn vị)' : '');
      return `<tr class="${dupNote ? 'bg-amber-50' : ''}">
      <td class="p-1">${it.monthValid
        ? `<input type="checkbox" data-op-change="toggleTrainingPlanImportRow" data-arg0="${it._idx}" ${it.include ? 'checked' : ''}>`
        : '<span class="text-red-600">⛔</span>'}</td>
      <td class="p-1">${escapeHtml(it.month)}</td>
      <td class="p-1">${escapeHtml(it.courseName || '')}${it.courseName ? (it.courseMatched ? ' <span class="text-emerald-600">✅ khớp</span>' : ' <span class="text-sky-600">ℹ️ Chưa có trong danh mục — vẫn nhập được</span>') : ''}</td>
      <td class="p-1">${escapeHtml(it.targetDept || '')}</td>
      <td class="p-1">${escapeHtml(it.audience || '')}</td>
      <td class="p-1 text-center">${it.plannedClasses}</td>
      <td class="p-1 text-center">${it.plannedTrainees}</td>
      <td class="p-1 text-center">${it.plannedHours}</td>
      <td class="p-1">${it.monthValid ? '<span class="text-emerald-600">✅ Hợp lệ</span>' : '<span class="text-red-600">⛔ Tháng không hợp lệ</span>'}${dupNote ? ` <span class="text-amber-700">${dupNote}</span>` : ''}</td>
    </tr>`;
    }).join('');
    document.getElementById('tpImportPreviewWrap').classList.remove('hidden');
    if (validCount > 0) {
      document.getElementById('tpImportConfirmBtn').classList.remove('hidden');
    }
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

// Tick/bỏ tick 1 dòng xem trước trước khi xác nhận nhập (VD dòng bị đánh dấu nghi trùng, người dùng vẫn
// muốn thêm) — chỉ đổi cờ include, không render lại toàn bộ bảng, cùng khuôn toggleBudgetLineImportRow().
function toggleTrainingPlanImportRow(idxStr) {
  const idx = Number(idxStr);
  const it = trainingPlanImportPreviewItems.find(x => x._idx === idx);
  if (it) it.include = !it.include;
}

async function confirmTrainingPlanImport() {
  const validItems = trainingPlanImportPreviewItems.filter(it => it.monthValid && it.include);
  if (!validItems.length) return alert('Chưa chọn dòng nào để nhập.');

  // Tuỳ chọn "Tự động thêm vào danh mục Chương Trình Đào Tạo nếu tên chưa có" ĐÃ BỊ BỎ (10/2026, theo
  // yêu cầu BP Đào Tạo — Chương Trình giờ do BP Đào Tạo tạo/gán THỦ CÔNG, xem renderTrainingCourses()).
  // Dòng nào gõ tên Chương Trình không khớp danh mục có sẵn (courseMatched=false) thì courseId giữ
  // nguyên null từ lúc xem trước — không còn tự tạo trainingCourses mới nữa.
  let successCount = 0;
  const failed = [];
  for (const it of validItems) {
    try {
      const result = await callCreateAction('trainingPlans', {
        month: it.month, courseId: it.courseId, targetDept: it.targetDept, audience: it.audience,
        plannedClasses: it.plannedClasses, plannedTrainees: it.plannedTrainees, plannedHours: it.plannedHours
      });
      DB.trainingPlans.unshift(result.item);
      successCount++;
    } catch (err) {
      failed.push({ month: it.month, error: err.message });
    }
  }
  logSystemAction('INTERNAL', 'IMPORT_TRAINING_PLAN', `Nhập ${successCount} dòng kế hoạch đào tạo từ Excel`, 'SUCCESS');
  let msg = `✅ Đã nhập ${successCount}/${validItems.length} dòng kế hoạch.`;
  if (failed.length) {
    msg += `\n\n⛔ ${failed.length} dòng lỗi:\n` + failed.map(f => `- Tháng ${f.month}: ${f.error}`).join('\n');
  }
  alert(msg);
  document.getElementById('tpImportFileInput').value = '';
  document.getElementById('tpImportPreviewWrap').classList.add('hidden');
  document.getElementById('tpImportConfirmBtn').classList.add('hidden');
  document.getElementById('tpImportStatus').innerText = '';
  trainingPlanImportPreviewItems = [];
  renderTrainingLms();
  setPane('training', 'PLANS_LIST');
}

function openTrainingClassQrModal(classId) {
  const cls = DB.trainingClasses.find(c => c.id === classId);
  if (!cls) return;
  document.getElementById('trainingClassQrSubtitle').innerText = cls.title;
  document.getElementById('trainingClassQrImg').src = `/api/training/class-qr/${classId}`;
  document.getElementById('trainingClassQrModal').classList.remove('hidden');
}
function closeTrainingClassQrModal() { document.getElementById('trainingClassQrModal').classList.add('hidden'); }

// ---------- KẾT QUẢ HỌC VIÊN (modal) ----------
let trainingResultsModalClassId = null;
function openTrainingResultsModal(classId) {
  trainingResultsModalClassId = classId;
  const cls = DB.trainingClasses.find(c => c.id === classId);
  if (!cls) return;
  document.getElementById('trainingResultsModalTitle').innerText = `👥 Kết quả — ${cls.title}`;
  renderTrainingResultsModalBody();
  document.getElementById('trainingResultsModal').classList.remove('hidden');
}
function closeTrainingResultsModal() { document.getElementById('trainingResultsModal').classList.add('hidden'); }

function renderTrainingResultsModalBody() {
  const regs = DB.trainingRegistrations.filter(r => r.classId === trainingResultsModalClassId && r.result !== 'CANCELLED');
  const cls = DB.trainingClasses.find(c => c.id === trainingResultsModalClassId);
  const body = document.getElementById('trainingResultsModalBody');
  document.getElementById('trainingResultsSummary').innerHTML = trainingResultsSummaryHTML(regs);
  if (!regs.length) { body.innerHTML = `<tr><td colspan="6" class="text-center p-4 text-gray-400 italic">Chưa có ai đăng ký.</td></tr>`; return; }
  // Đợt 8 — lớp ĐÃ gán bài test không còn ô chấm tay nữa (server chặn hẳn set-result khi cls.testId !=
  // null, xem setTrainingRegistrationResult() ở lib/recordActions.js) — kết quả CHỈ đến từ học viên tự
  // làm bài (openTakeTestModal()/ttTakeSubmit()), hiển thị lại đúng trạng thái đã ghi nhận thay vì ô chọn.
  const hasTest = cls && cls.testId != null;
  body.innerHTML = regs.map(r => {
    const disp = getTrainingRegDisplayStatus(r, cls);
    // LỖI ĐÃ VÁ (10/2026, phản ánh người dùng): cột "Kết Quả" trước đây in cứng "🧪 Tự động qua bài
    // test" cho MỌI học viên của lớp có gán bài test, kể cả học viên CHƯA làm bài (result vẫn
    // REGISTERED) — nhìn như thể ai cũng tự động "qua" dù chưa thi. Nay đọc đúng r.result: còn đang
    // học thì nói rõ "chưa có kết quả", đã có PASSED/FAILED thì hiện rõ Hoàn thành/Chưa hoàn thành (đến
    // từ ttTakeSubmit() khi học viên tự làm bài — không phải tự động pass). Đợt sau (10/2026, phản ánh
    // người dùng): đổi nhãn "Đạt"/"Không đạt" thành "Hoàn thành"/"Chưa hoàn thành" cho đúng chữ người
    // dùng muốn thấy ở cột này — KHÔNG đụng field r.result gốc (vẫn PASSED/FAILED) hay sub-badge "Đạt"/
    // "Không đạt" ở cột Trạng Thái (getTrainingRegDisplayStatus(), khái niệm khác — Trạng Thái nói về
    // tiến trình Chờ/Đang học/Hoàn thành, còn cột này nói riêng về việc thi đạt hay chưa).
    const resultCell = hasTest
      ? (r.result === 'PASSED'
          ? `<span class="text-xs font-bold text-emerald-700">✅ Hoàn thành</span>`
          : r.result === 'FAILED'
            ? `<span class="text-xs font-bold text-red-600">❌ Chưa hoàn thành</span>`
            : `<span class="text-xs italic text-gray-400">🧪 Chưa làm bài test (tự động chấm khi nộp bài)</span>`) + (trainingAttemptsText(r.classId, r.creator) ? `<div class="text-xs text-gray-700 mt-1">${escapeHtml(trainingAttemptsText(r.classId, r.creator)).replace(/\n/g, '<br>')}</div>` : '') + trainingTimeFlagHTML(r, cls)
      : `<select id="trResult_${r.id}" class="border rounded p-1">
          <option value="REGISTERED" ${r.result === 'REGISTERED' ? 'selected' : ''}>Đang học</option>
          <option value="PASSED" ${r.result === 'PASSED' ? 'selected' : ''}>✅ Hoàn thành</option>
          <option value="FAILED" ${r.result === 'FAILED' ? 'selected' : ''}>❌ Chưa hoàn thành</option>
        </select>`;
    const scoreCell = hasTest
      ? `${r.score != null ? escapeHtml(String(r.score)) + '%' : ''}`
      : `<input id="trScore_${r.id}" type="number" min="0" max="100" value="${r.score != null ? r.score : ''}" class="w-16 border rounded p-1">`;
    const actionCell = hasTest ? '' : !canDecideTrainingClass(DB.trainingClasses.find(c => c.id === r.classId), r.creator) ? (r.creator === currentUser.username ? TRAINING_SELF_NOTE : '') : `<button data-op="saveTrainingResult" data-arg0="${r.id}" class="bg-emerald-600 text-white px-2 py-1 rounded font-bold hover:bg-emerald-700">Lưu</button>`;
    // Đợt 9 — hiện yêu cầu huỷ đang chờ NGAY trong bảng này (KHÔNG cần mở riêng đâu khác) — chỉ
    // trainingManage/admin thấy nút Duyệt/Từ chối, trainingInstruct (nếu cũng quản lý được lớp này qua
    // canManageTrainingClassLocal()) chỉ thấy dòng chữ trạng thái, đúng quyết định "chỉ trainingManage/
    // admin duyệt" (xem approveCancelTrainingRegistration()/rejectCancelTrainingRegistration()).
    const canApproveCancel = canDecideTraining(r.creator);
    const cancelReqHTML = r.pendingCancellation
      ? (canApproveCancel
          ? `<div class="mt-1 bg-amber-50 border border-amber-200 rounded p-1.5 text-left">
               <div class="text-amber-700 font-bold text-xs">⏳ Yêu cầu huỷ${r.pendingCancellation.reason ? `: ${escapeHtml(r.pendingCancellation.reason)}` : ''}</div>
               <div class="flex gap-1 mt-1">
                 <button data-op="approveCancelTrainingRegAction" data-arg0="${r.id}" class="bg-emerald-600 text-white px-2 py-0.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Duyệt Huỷ</button>
                 <button data-op="rejectCancelTrainingRegAction" data-arg0="${r.id}" class="bg-gray-400 text-white px-2 py-0.5 rounded text-xs font-bold hover:bg-gray-500">Từ Chối</button>
                 ${infoAskBtn('trainingRegistrations', r)}
               </div>${infoRequestHTML('trainingRegistrations', r)}
             </div>`
          : `<div class="mt-1 text-amber-600 text-xs italic">⏳ Đang chờ duyệt huỷ</div>`)
      : '';
    return `
    <tr>
      <td class="border p-2">${escapeHtml(r.creatorName)}<br><span class="text-gray-400">${escapeHtml(r.dept)}</span></td>
      <td class="border p-2">${escapeHtml(r.registeredAt || '')}</td>
      <td class="border p-2"><span class="text-xs font-semibold">${escapeHtml(disp.label)}${disp.sub ? ` (${escapeHtml(disp.sub)})` : ''}</span></td>
      <td class="border p-2">${resultCell}</td>
      <td class="border p-2">${scoreCell}</td>
      <td class="border p-2 text-center">${actionCell}${cancelReqHTML}${trainingRemoveCellHTML(r)}</td>
    </tr>`;
  }).join('');
}

// Số người và tỷ lệ hoàn thành của lớp (v33.75). Người đã huỷ hoặc bị loại không tính.
function trainingCompletion(regs) {
  const total = regs.length, done = regs.filter(r => r.result === 'PASSED').length, failed = regs.filter(r => r.result === 'FAILED').length;
  return { total, done, failed, studying: total - done - failed, percent: total ? Math.floor(done / total * 100) : 0 }; // làm tròn xuống: chưa đủ người thì không hiện 100%
}
function trainingResultsSummaryHTML(regs) {
  const c = trainingCompletion(regs); if (!c.total) return '';
  const tile = (label, value, cls = 'text-gray-900') => `<div class="border border-gray-200 rounded-lg p-3"><div class="text-xs text-gray-600">${label}</div><div class="text-xl font-bold ${cls}">${value}</div></div>`;
  return `<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">${tile('Đã đăng ký', c.total)}${tile('Hoàn thành', `${c.done}/${c.total} người`, 'text-emerald-700')}${tile('Tỷ lệ hoàn thành', `${c.percent}%`, 'text-emerald-700')}${tile('Đang học', `${c.studying}${c.failed ? `<span class="block text-xs font-semibold text-red-700">${c.failed} người chưa đạt</span>` : ''}`)}</div>
    <svg class="mt-2 mb-3 w-full" height="8" role="img" aria-label="Hoàn thành ${c.percent}%"><rect width="100%" height="8" rx="4" fill="#e5e7eb"/><rect width="${c.percent}%" height="8" rx="4" fill="#059669"/></svg>`;
}
// Chỉ người quản lý đào tạo loại được học viên; không tự loại mình, không loại người đã hoàn thành.
function trainingRemoveCellHTML(r) {
  if (!canDecideTraining(r.creator)) return '';
  return r.result === 'PASSED' ? '<div class="text-xs text-gray-600 mt-1">Đã hoàn thành</div>'
    : `<div class="mt-1"><button type="button" data-op="askRemoveTrainingReg" data-arg0="${r.id}" class="border border-red-300 text-red-700 bg-white hover:bg-red-50 px-2 py-1 rounded font-bold whitespace-nowrap">Loại Khỏi Lớp</button></div>`;
}
function askRemoveTrainingReg(regId) {
  const r = DB.trainingRegistrations.find(x => x.id === regId), cls = r && DB.trainingClasses.find(c => c.id === r.classId); if (!r) return;
  showConfirmModal({
    title: 'Loại Học Viên Khỏi Lớp',
    bodyHTML: `<div class="space-y-3 text-sm"><p>Loại <b>${escapeHtml(r.creatorName || r.creator)}</b>${r.dept ? ` (${escapeHtml(r.dept)})` : ''} khỏi lớp <b>${escapeHtml(cls?.title || r.className || '')}</b>?</p>
      <label class="block font-semibold">Lý do *<input id="trRemoveReason" maxlength="500" value="Đăng ký nhầm lớp" class="mt-1 w-full border border-gray-400 rounded px-2 py-1.5 font-normal"></label>
      <label class="flex gap-2 items-start"><input id="trRemoveBlock" type="checkbox" checked class="mt-1"><span>Không cho đăng ký lại lớp này</span></label>
      <p class="text-gray-700">Học viên nhận thông báo kèm lý do. Lịch sử vẫn được lưu.${r.result === 'FAILED' ? ' Kết quả Chưa hoàn thành của học viên sẽ không còn tính vào lớp.' : ''}</p></div>`,
    confirmLabel: 'Loại Khỏi Lớp',
    onConfirm: () => removeTrainingReg(regId, document.getElementById('trRemoveReason')?.value || '', !!document.getElementById('trRemoveBlock')?.checked)
  });
}
async function removeTrainingReg(regId, reason, block) {
  if (!reason.trim()) return alert('⛔ Vui lòng nhập lý do.');
  let out;
  try { out = await callRecordAction('trainingRegistrations', regId, 'remove', { reason, block }); } catch (err) { return alert(`⛔ ${err.message}`); }
  const i = DB.trainingRegistrations.findIndex(x => x.id === regId); if (i !== -1) DB.trainingRegistrations[i] = out.item;
  if (out.cls) replaceTrainingClass(out.cls);
  logSystemAction('INTERNAL', 'REMOVE_TRAINING_REG', `Loại ${out.item.creatorName} khỏi lớp [${out.item.classCode}]: ${out.item.removed.reason}`, 'SUCCESS', out.item.classCode);
  renderTrainingResultsModalBody(); renderTrainingCancelRequestsQueue(); renderTrainingClasses(); renderCareerPaths();
}
function replaceTrainingClass(cls) { const i = DB.trainingClasses.findIndex(c => c.id === cls.id); if (i !== -1) DB.trainingClasses[i] = cls; }
// Mình bị loại khỏi lớp và không được tự đăng ký lại: xét lần đăng ký gần nhất, khớp isBlockedFromTrainingClass() ở máy chủ.
function myTrainingRemoval(classId) {
  const last = DB.trainingRegistrations.filter(r => r.classId === classId && r.creator === currentUser.username).reduce((a, b) => (!a || b.id > a.id ? b : a), null);
  return last?.result === 'CANCELLED' && last.removed?.block ? last.removed : null;
}

// Bài nộp quá giờ, hoặc không ghi được giờ bắt đầu (v33.24): người quản lý lớp quyết định có công nhận kết quả không.
function trainingTimeFlagHTML(r, cls) {
  const f = r.timeFlag; if (!f) return '';
  const min = (s) => (s / 60).toLocaleString('vi-VN', { maximumFractionDigits: 1 }), what = f.kind === 'OVER' ? `Quá giờ: làm ${min(f.elapsedSeconds)} phút, cho phép ${min(f.limitSeconds)} phút` : 'Không ghi được giờ bắt đầu làm bài';
  const review = f.review ? `<div class="text-gray-600">${f.review.accept ? '✅ Đã công nhận' : '⛔ Không công nhận'}: ${escapeHtml(f.review.byName)}${f.review.reason ? `, ${escapeHtml(f.review.reason)}` : ''}</div>`
    : r.result === 'PASSED' && canDecideTrainingClass(cls, r.creator) ? `<div class="flex gap-1 mt-1"><button data-op="reviewTrainingTime" data-arg0="${r.id}" data-arg1="accept" class="bg-emerald-600 text-white px-2 py-0.5 rounded font-bold">✅ Công Nhận</button><button data-op="reviewTrainingTime" data-arg0="${r.id}" data-arg1="reject" class="bg-red-600 text-white px-2 py-0.5 rounded font-bold">⛔ Không Công Nhận</button></div>` : '';
  return `<div class="mt-1 text-xs bg-amber-50 border border-amber-200 rounded p-1"><span class="font-bold text-amber-700">⏱️ ${what}</span>${review}</div>`;
}
async function reviewTrainingTime(regId, action) {
  const accept = action === 'accept', reason = accept ? '' : prompt('Lý do không công nhận kết quả:');
  if (accept ? !confirm('Công nhận kết quả bài thi này?') : reason == null) return;
  if (!accept && !reason.trim()) return alert('⛔ Vui lòng nhập lý do.');
  try {
    const { item } = await callRecordAction('trainingRegistrations', regId, 'review-time', { accept, reason });
    const idx = DB.trainingRegistrations.findIndex(x => x.id === item.id); if (idx !== -1) DB.trainingRegistrations[idx] = item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  renderTrainingResultsModalBody(); renderTrainingClasses(); renderCareerPaths();
}

async function saveTrainingResult(regId) {
  const result = document.getElementById(`trResult_${regId}`).value;
  if (result === 'REGISTERED') return alert('Vui lòng chọn Hoàn thành hoặc Chưa hoàn thành để lưu kết quả.');
  const scoreRaw = document.getElementById(`trScore_${regId}`).value;
  let updated;
  try {
    const res = await callRecordAction('trainingRegistrations', regId, 'set-result', { result, score: scoreRaw === '' ? null : Number(scoreRaw) });
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingRegistrations.findIndex(x => x.id === regId);
  if (idx !== -1) DB.trainingRegistrations[idx] = updated;
  logSystemAction('INTERNAL', 'SET_TRAINING_RESULT', `Ghi nhận kết quả [${updated.classCode}] cho ${updated.creatorName}: ${result === 'PASSED' ? 'Đạt' : 'Không đạt'}`, 'SUCCESS', updated.classCode);
  renderTrainingResultsModalBody();
  renderTrainingClasses();
  renderCareerPaths();
}

// Đợt 9 — Duyệt/Từ chối yêu cầu huỷ đăng ký lớp học (CHỈ trainingManage/admin, xem
// approveCancelTrainingRegistration()/rejectCancelTrainingRegistration(), lib/recordActions.js). Gọi
// được từ 2 nơi: bảng Kết Quả của TỪNG lớp (renderTrainingResultsModalBody()) và hộp tổng hợp mọi yêu
// cầu đang chờ ở đầu tab Lớp Học (renderTrainingCancelRequestsQueue()) — nên refresh cả 2 nơi sau khi
// xong, bất kể request đến từ đâu (an toàn, không tồn tại thì DOM query trả về null, không lỗi gì).
function approveCancelTrainingRegAction(regId) {
  const reg = (DB.trainingRegistrations || []).find(r => r.id === regId);
  if (!reg) return;
  showConfirmModal({
    title: 'Xác Nhận Phê Duyệt',
    bodyHTML: `Bạn có chắc chắn muốn <b>duyệt yêu cầu huỷ đăng ký</b> lớp "${escapeHtml(reg.className || reg.classCode || '')}" của <b>${escapeHtml(reg.creatorName || '')}</b> không? Học viên sẽ bị huỷ khỏi lớp học.`,
    confirmLabel: 'Duyệt',
    onConfirm: () => approveCancelTrainingRegActionConfirmed(regId)
  });
}
async function approveCancelTrainingRegActionConfirmed(regId) {
  if (!(await approvalAuthReady())) return;
  let updated;
  try {
    const res = await callRecordAction('trainingRegistrations', regId, 'approve-cancel', {});
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingRegistrations.findIndex(x => x.id === regId);
  if (idx !== -1) DB.trainingRegistrations[idx] = updated;
  logSystemAction('INTERNAL', 'APPROVE_CANCEL_TRAINING_REG', `Duyệt huỷ đăng ký lớp học [${updated.classCode}] của ${updated.creatorName}`, 'SUCCESS', updated.classCode);
  renderTrainingResultsModalBody();
  renderTrainingCancelRequestsQueue();
  renderTrainingClasses();
}
async function rejectCancelTrainingRegAction(regId) {
  const reason = (prompt('Lý do từ chối yêu cầu huỷ (học viên vẫn giữ nguyên đăng ký):') || '').trim();
  if (!reason) return;
  let updated;
  try {
    const res = await callRecordAction('trainingRegistrations', regId, 'reject-cancel', { reason });
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingRegistrations.findIndex(x => x.id === regId);
  if (idx !== -1) DB.trainingRegistrations[idx] = updated;
  logSystemAction('INTERNAL', 'REJECT_CANCEL_TRAINING_REG', `Từ chối huỷ đăng ký lớp học [${updated.classCode}] của ${updated.creatorName}`, 'SUCCESS', updated.classCode);
  renderTrainingResultsModalBody();
  renderTrainingCancelRequestsQueue();
}

// Hộp tổng hợp mọi yêu cầu huỷ đang chờ, gộp từ TẤT CẢ các lớp (không cần mở từng modal Kết Quả để
// tìm) — chỉ trainingManage/admin thấy, ẩn hẳn khi không có yêu cầu nào đang chờ. Gọi từ
// renderTrainingClasses() nên luôn cùng nhịp với tab Lớp Học.
function renderTrainingCancelRequestsQueue() {
  const wrap = document.getElementById('trainingCancelRequestsWrap');
  const container = document.getElementById('trainingCancelRequestsContainer');
  if (!wrap || !container) return;
  if (!currentUser.perms?.trainingManage) { wrap.classList.add('hidden'); container.innerHTML = ''; moduleRefreshLastUpdatedLabel('trainingCancelLastUpdated', 'internalHub'); return; }
  const pending = DB.trainingRegistrations.filter(r => r.pendingCancellation);
  wrap.classList.toggle('hidden', !pending.length);
  if (!pending.length) { container.innerHTML = ''; moduleRefreshLastUpdatedLabel('trainingCancelLastUpdated', 'internalHub'); return; }
  container.innerHTML = pending.map(r => `
    <div class="bg-amber-50 border border-amber-200 rounded p-2 flex justify-between items-center gap-2 text-xs">
      <div>
        <b>${escapeHtml(r.creatorName)}</b> (${escapeHtml(r.dept || '')}) muốn huỷ lớp <b>${escapeHtml(r.className || '')}</b>${r.pendingCancellation.reason ? ` — Lý do: ${escapeHtml(r.pendingCancellation.reason)}` : ''}
        <div class="text-gray-400">Gửi lúc ${escapeHtml(r.pendingCancellation.requestedAt || '')}</div>${infoRequestHTML('trainingRegistrations', r)}
      </div>
      <div class="flex gap-1 flex-shrink-0">
        ${!canDecideTraining(r.creator) ? TRAINING_SELF_NOTE : `${infoAskBtn('trainingRegistrations', r)}
        <button data-op="approveCancelTrainingRegAction" data-arg0="${r.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700">✅ Duyệt Huỷ</button>
        <button data-op="rejectCancelTrainingRegAction" data-arg0="${r.id}" class="bg-gray-400 text-white px-2 py-1 rounded text-xs font-bold hover:bg-gray-500">Từ Chối</button>`}
      </div>
    </div>`).join('');
  moduleRefreshLastUpdatedLabel('trainingCancelLastUpdated', 'internalHub');
}

// "🔄 Làm Mới" TAY cho Hàng Chờ Huỷ Đăng Ký Lớp — mirror ĐÚNG refreshApprovalHubManually()
// (core-approvalhub.js)/refreshVpp() (module-vpp.js): dùng refreshModuleScreen() dùng chung của core.js,
// PHẢI truyền opts.lazyGroup: 'internalHub' vì trainingRegistrations thuộc nhóm lazy này (LAZY_DATA_GROUPS,
// routes/data.js) — refreshModuleScreen() tự xoá cache + ép tải lại đúng nhóm qua GET /api/data/lazy/internalHub.
async function refreshTrainingCancelRequestsQueue() {
  await refreshModuleScreen(document.getElementById('trainingCancelRefreshBtn'), renderTrainingCancelRequestsQueue, { lazyGroup: 'internalHub' });
  moduleRefreshLastUpdatedLabel('trainingCancelLastUpdated', 'internalHub');
}

// Xuất Excel kết quả đào tạo (Đợt 4) — cùng cơ chế chung downloadXlsxFromServer() (POST /api/admin/export-xlsx)
// đã dùng cho các màn xuất Excel khác trong app (vd exportBudgetSummaryExcel()), KHÔNG có route riêng.
// Chỉ những ai đã mở được modal Kết Quả (canManageTrainingClassLocal() — trainingManage hoặc đúng
// giảng viên được gán, xem renderTrainingClasses()) mới thấy được nút này, vì nó nằm trong modal đó.
// employeeCodeByUsername (12/2026, theo yêu cầu người dùng: "thêm phần mã nhân viên nhé, thì để cho bên
// đào tạo họ biết nhân viên nào đạt điểm bao nhiêu") — tra qua GET /api/hr-profile/employee-directory
// (route DÙNG CHUNG đã có sẵn cho các màn khác — module-hopdonglaodong.js/module-conghop.js — KHÔNG tạo
// route riêng). trainingRegistrations KHÔNG tự lưu employeeCode (chỉ có r.creator=username snapshot lúc
// đăng ký, xem lib/createValidation.js), nên phải tra NGOÀI theo username, khớp đúng khuôn mỗi module
// khác đã làm với route này (tự fetch riêng, không chia sẻ cache global — xem
// loadHrcEmployeeDirectory()/module-hopdonglaodong.js). Route gác quyền canReadEmployeeDirectory()
// (routes/employeeProfile.js) — ĐÃ THÊM trainingManage/trainingInstruct vào danh sách quyền được đọc
// (cùng tinh thần "mỗi module mới chỉ thêm ĐÚNG quyền của module đó" đã ghi ở route). Lỗi/không có quyền
// -> coi như rỗng, CHỈ để trống cột Mã Nhân Viên, KHÔNG chặn xuất Excel (các cột khác vẫn đủ như cũ).
async function loadTrainingResultsEmployeeCodeMap() {
  const map = new Map();
  try {
    const res = await fetch('/api/hr-profile/employee-directory');
    if (res.status === 401) { handleSessionExpired(); return map; }
    if (res.ok) {
      const data = await res.json();
      (data.directory || []).forEach(p => { if (p.username && p.employeeCode) map.set(p.username, p.employeeCode); });
    }
  } catch (e) { /* để trống cột Mã Nhân Viên nếu lỗi mạng/thiếu quyền — không chặn xuất Excel */ }
  return map;
}

async function exportTrainingResultsExcel() {
  const cls = DB.trainingClasses.find(c => c.id === trainingResultsModalClassId);
  if (!cls) return;
  const regs = DB.trainingRegistrations.filter(r => r.classId === trainingResultsModalClassId && r.result !== 'CANCELLED');
  const employeeCodeByUsername = await loadTrainingResultsEmployeeCodeMap();
  const rows = regs.map(r => {
    const disp = getTrainingRegDisplayStatus(r, cls);
    return {
      maNV: employeeCodeByUsername.get(r.creator) || '',
      hocVien: r.creatorName || '',
      phongBan: r.dept || '',
      trangThai: disp.label + (disp.sub ? ` (${disp.sub})` : '') + (r.timeFlag ? (r.timeFlag.kind === 'OVER' ? ' - Quá giờ' : ' - Không rõ giờ bắt đầu') + (r.timeFlag.review ? (r.timeFlag.review.accept ? ', đã công nhận' : ', không công nhận') : '') : ''),
      diem: r.score != null ? r.score : '',
      soLan: trainingAttemptNo((DB.trainingTestSubmissions || []).find(s => s.classId === r.classId && s.username === r.creator)) || '',
      cacLan: trainingAttemptsText(r.classId, r.creator).replace(/\n/g, '; '),
      dangKyLuc: r.registeredAt || '',
      coKetQuaLuc: r.resultAt || ''
    };
  });
  const c = trainingCompletion(regs);
  if (c.total) rows.push({}, { hocVien: 'Đã đăng ký', phongBan: c.total }, { hocVien: 'Hoàn thành', phongBan: `${c.done}/${c.total} người` }, { hocVien: 'Tỷ lệ hoàn thành', phongBan: `${c.percent}%` });
  await downloadXlsxFromServer(
    `KetQuaDaoTao_${cls.code || cls.id}.xlsx`,
    'Kết Quả Đào Tạo',
    [
      { header: 'Mã Nhân Viên', key: 'maNV', width: 14 },
      { header: 'Tên Học Viên', key: 'hocVien', width: 24 },
      { header: 'Phòng Ban', key: 'phongBan', width: 20 },
      { header: 'Trạng Thái', key: 'trangThai', width: 20 },
      { header: 'Điểm', key: 'diem', width: 10 },
      { header: 'Thời Gian Đăng Ký', key: 'dangKyLuc', width: 20 },
      { header: 'Thời Gian Có Kết Quả', key: 'coKetQuaLuc', width: 20 },
      { header: 'Số Lần Làm Bài', key: 'soLan', width: 14 },
      { header: 'Điểm Từng Lần', key: 'cacLan', width: 50 }
    ],
    rows
  );
}

// ---------- Thêm hàng loạt học viên vào lớp (Cách 1: tìm-chọn dropdown, Cách 2: mẫu Excel) ----------
let trainingRosterModalClassId = null;
let trainingRosterStaged = []; // [{ username, name, dept }] — danh sách tạm, chưa gửi lên server
let trainingRosterFilePreviewItems = []; // kết quả gần nhất từ /api/training/parse-roster

function openTrainingRosterModal(classId) {
  trainingRosterModalClassId = classId;
  const cls = DB.trainingClasses.find(c => c.id === classId);
  if (!cls) return;
  trainingRosterStaged = [];
  trainingRosterFilePreviewItems = [];
  document.getElementById('trainingRosterModalTitle').innerText = `➕ Thêm học viên — ${cls.title}`;
  document.getElementById('trRosterPickInput').value = '';
  document.getElementById('trRosterFileInput').value = '';
  document.getElementById('trRosterFileStatus').innerText = '';
  document.getElementById('trRosterFilePreviewWrap').classList.add('hidden');
  document.getElementById('trRosterFileAddBtn').classList.add('hidden');
  renderTrainingRosterStagedList();
  renderTrainingRosterSuggestions();
  const box = document.getElementById('trRosterRestrict'), locked = !!cls.inviteList?.length;
  box.checked = locked; box.disabled = locked;
  document.getElementById('trRosterRestrictNote').innerText = locked
    ? `Lớp đang giới hạn theo danh sách ${cls.inviteList.length} người. Người vừa thêm được đưa vào danh sách. Muốn mở lại cho mọi người thì bấm Sửa lớp và bỏ hết danh sách mời.`
    : 'Người đã ở trong lớp và người vừa thêm được đưa vào danh sách. Người khác tự đăng ký sẽ bị chặn. Chỉ muốn giới hạn lớp thì tích ô này rồi bấm xác nhận, không cần chọn thêm ai.';
  document.getElementById('trainingRosterModal').classList.remove('hidden');
}

// ---------- Gợi ý học viên CHƯA hoàn thành khoá học (theo Chương Trình/courseId) ----------
// Yêu cầu người dùng (9/2026): "tổ chức lớp học lại sẽ gợi ý các học viên chưa hoàn thành để add vào
// lớp" — khớp theo KHOÁ HỌC (courseId), không phải theo đúng tên/nội dung lớp (1 khoá học có thể mở
// nhiều lớp khác nhau qua các đợt). "Chưa hoàn thành" = có ít nhất 1 lần KHÔNG ĐẠT (FAILED) ở 1 lớp
// khác CÙNG courseId, và CHƯA TỪNG đạt (PASSED) ở bất kỳ lớp nào khác cùng courseId (ai đã có 1 lần
// PASSED thì coi như đã xong khoá học đó, dù trước đó có thể từng trượt 1 lớp khác). Đăng ký CANCELLED
// không tính (không phải kết quả thật). Chỉ dựa vào DB.trainingRegistrations đã tải sẵn theo đúng
// phạm vi xem của người dùng hiện tại (filterTrainingRegistrationsForUser() ở server — trainingManage/
// admin thấy toàn bộ nên gợi ý đầy đủ; trainingInstruct chỉ thấy đúng lớp mình quản lý nên gợi ý có thể
// thiếu học viên của lớp giảng viên khác — chấp nhận được vì CHỈ trainingManage/admin tạo được lớp mới,
// xem canManageTraining() ở lib/recordActions.js).
function computeTrainingRosterSuggestions(cls) {
  if (!cls?.courseId) return [];
  const otherClassIds = new Set((DB.trainingClasses || [])
    .filter(c => c.courseId === cls.courseId && c.id !== cls.id)
    .map(c => c.id));
  if (!otherClassIds.size) return [];

  const byUser = new Map(); // username -> { hasPassed, hasFailed, name, dept }
  (DB.trainingRegistrations || []).forEach(r => {
    if (!otherClassIds.has(r.classId) || r.result === 'CANCELLED') return;
    const entry = byUser.get(r.creator) || { hasPassed: false, hasFailed: false, name: r.creatorName, dept: r.dept };
    if (r.result === 'PASSED') entry.hasPassed = true;
    if (r.result === 'FAILED') entry.hasFailed = true;
    byUser.set(r.creator, entry);
  });

  const currentlyActive = new Set((DB.trainingRegistrations || [])
    .filter(r => r.classId === cls.id && r.result !== 'CANCELLED')
    .map(r => r.creator));
  const alreadyStaged = new Set(trainingRosterStaged.map(p => p.username));

  const out = [];
  byUser.forEach((entry, username) => {
    if (entry.hasPassed || !entry.hasFailed) return; // đã ĐẠT rồi, hoặc chưa từng trượt lần nào -> không gợi ý
    if (currentlyActive.has(username) || alreadyStaged.has(username)) return;
    const u = (DB.users || []).find(x => x.username === username);
    if (!u || u.active === false) return; // tài khoản không còn/đã khoá -> không gợi ý (cùng luật picker chung)
    out.push({ username, name: u.name || entry.name || username, dept: u.dept || entry.dept || '' });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

function renderTrainingRosterSuggestions() {
  const wrap = document.getElementById('trRosterSuggestWrap');
  if (!wrap) return;
  const cls = DB.trainingClasses.find(c => c.id === trainingRosterModalClassId);
  const suggestions = computeTrainingRosterSuggestions(cls);
  if (!suggestions.length) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  document.getElementById('trRosterSuggestCount').innerText = suggestions.length;
  document.getElementById('trRosterSuggestList').innerHTML = suggestions.map(p => `
    <span class="inline-flex items-center gap-1 bg-white border border-amber-300 text-amber-800 rounded-full pl-2 pr-1 py-0.5 text-xs">
      ${escapeHtml(p.name)}${p.dept ? ` <span class="text-amber-500">(${escapeHtml(p.dept)})</span>` : ''}
      <button type="button" data-op="addTrainingRosterSuggestion" data-arg0="${escapeHtml(p.username)}" class="text-amber-600 hover:text-emerald-700 font-bold leading-none px-1" title="Thêm vào danh sách tạm">+</button>
    </span>`).join('');
}

function addTrainingRosterSuggestion(username) {
  const cls = DB.trainingClasses.find(c => c.id === trainingRosterModalClassId);
  const suggestion = computeTrainingRosterSuggestions(cls).find(p => p.username === username);
  if (!suggestion) return;
  stageTrainingRosterUser(suggestion.username, suggestion.name, suggestion.dept);
  renderTrainingRosterStagedList();
}

function addAllTrainingRosterSuggestions() {
  const cls = DB.trainingClasses.find(c => c.id === trainingRosterModalClassId);
  computeTrainingRosterSuggestions(cls).forEach(p => stageTrainingRosterUser(p.username, p.name, p.dept));
  renderTrainingRosterStagedList();
}

function closeTrainingRosterModal() {
  document.getElementById('trainingRosterModal').classList.add('hidden');
}

// Thêm 1 người vào danh sách tạm — dùng chung cho cả 2 cách (tìm-chọn / từ file), chặn trùng username.
function stageTrainingRosterUser(username, name, dept) {
  if (!username || trainingRosterStaged.some(p => p.username === username)) return;
  trainingRosterStaged.push({ username, name: name || username, dept: dept || '' });
}

function renderTrainingRosterStagedList() {
  document.getElementById('trRosterStagedCount').innerText = trainingRosterStaged.length;
  const wrap = document.getElementById('trRosterStagedList');
  if (!trainingRosterStaged.length) {
    wrap.innerHTML = `<span class="text-gray-400 italic text-xs">Chưa chọn học viên nào.</span>`;
  } else {
    wrap.innerHTML = trainingRosterStaged.map(p => `
      <span class="inline-flex items-center gap-1 bg-teal-50 border border-teal-200 text-teal-800 rounded-full pl-2 pr-1 py-0.5 text-xs">
        ${escapeHtml(p.name)}${p.dept ? ` <span class="text-teal-500">(${escapeHtml(p.dept)})</span>` : ''}
        <button type="button" data-op="removeTrainingRosterStaged" data-arg0="${escapeHtml(p.username)}" class="text-teal-500 hover:text-red-600 font-bold leading-none px-1">&times;</button>
      </span>`).join('');
  }
  renderTrainingRosterSuggestions();
}

function removeTrainingRosterStaged(username) {
  trainingRosterStaged = trainingRosterStaged.filter(p => p.username !== username);
  renderTrainingRosterStagedList();
}

// Cách 1: gõ vào ô tìm kiếm rồi bấm Thêm/Enter — value khớp đúng định dạng datalist chung
// "Họ tên — Phòng ban (username)" (xem populateSystemUsersDatalist()).
function addTrainingRosterPick() {
  const input = document.getElementById('trRosterPickInput');
  const raw = input.value.trim();
  if (!raw) return;
  const m = raw.match(/^(.*) — .*\(([^()]+)\)$/);
  const user = m ? DB.users.find(u => u.username === m[2].trim()) : DB.users.find(u => u.username === raw);
  if (!user) return alert('Không tìm thấy tài khoản này trong danh sách gợi ý — vui lòng chọn đúng từ dropdown.');
  stageTrainingRosterUser(user.username, user.name, user.dept);
  renderTrainingRosterStagedList();
  input.value = '';
  input.focus();
}

// Cách 2: upload file mẫu đã điền — đọc + đối chiếu ngay với danh sách tài khoản hệ thống (server tự
// làm việc này ở /api/training/parse-roster), hiển thị xem trước ai hợp lệ/ai không tìm thấy.
async function onTrainingRosterFileChange(event) {
  const file = event.target.files[0];
  trainingRosterFilePreviewItems = [];
  document.getElementById('trRosterFilePreviewWrap').classList.add('hidden');
  document.getElementById('trRosterFileAddBtn').classList.add('hidden');
  const statusEl = document.getElementById('trRosterFileStatus');
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/training/parse-roster', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    trainingRosterFilePreviewItems = data.items;
    const foundCount = data.items.filter(it => it.found).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${foundCount}/${data.items.length} tài khoản hợp lệ.`;
    document.getElementById('trRosterFilePreviewBody').innerHTML = data.items.map(it => `<tr>
      <td class="p-1">${escapeHtml(it.username)}</td>
      <td class="p-1">${escapeHtml(it.name || '')}</td>
      <td class="p-1">${it.found ? (it.active === false ? '<span class="text-amber-600">⚠️ Tài khoản đã khoá</span>' : '<span class="text-emerald-600">✅ Hợp lệ</span>') : '<span class="text-red-600">⛔ Không tìm thấy</span>'}</td>
    </tr>`).join('');
    document.getElementById('trRosterFilePreviewWrap').classList.remove('hidden');
    if (foundCount > 0) { document.getElementById('trRosterFileAddBtn').classList.remove('hidden'); document.getElementById('trRosterRestrict').checked = true; } // lớp có danh sách up lên thì mặc định chỉ người trong danh sách được đăng ký
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

function addTrainingRosterFileFound() {
  trainingRosterFilePreviewItems.filter(it => it.found && it.active !== false)
    .forEach(it => stageTrainingRosterUser(it.username, it.name, it.dept));
  renderTrainingRosterStagedList();
}

const TRAINING_ROSTER_SKIP_REASON_LABELS = {
  NOT_FOUND: 'Không tìm thấy tài khoản / tài khoản đã khoá',
  ALREADY_REGISTERED: 'Đã đăng ký lớp này rồi',
  CAPACITY_FULL: 'Lớp đã đủ số lượng',
  REMOVED: 'Quản lý đào tạo đã đưa ra khỏi lớp, chỉ quản lý đào tạo thêm lại được'
};

async function confirmTrainingRosterAdd() {
  const box = document.getElementById('trRosterRestrict'), restrict = box.checked && !box.disabled;
  if (!trainingRosterStaged.length && trainingRosterFilePreviewItems.some(it => it.found && it.active !== false)) return alert('Danh sách trong file chưa được thêm. Vui lòng bấm "Thêm những người hợp lệ vào danh sách" trước khi xác nhận.');
  if (!trainingRosterStaged.length && !restrict) return alert('Vui lòng chọn ít nhất 1 học viên trước khi xác nhận.');
  const classId = trainingRosterModalClassId;
  const cls = DB.trainingClasses.find(c => c.id === classId);
  let result;
  try {
    result = await callRecordAction('trainingClasses', classId, 'bulk-register', { usernames: trainingRosterStaged.map(p => p.username), restrict });
  } catch (err) { return alert(`⛔ ${err.message}`); }

  (result.added || []).forEach(reg => DB.trainingRegistrations.unshift(reg));
  if (result.cls) replaceTrainingClass(result.cls);
  logSystemAction('INTERNAL', 'BULK_REGISTER_TRAINING_CLASS', `Thêm ${result.added.length} học viên vào lớp [${cls ? cls.code : classId}]`, 'SUCCESS', cls ? cls.code : '');

  let msg = trainingRosterStaged.length ? `✅ Đã thêm ${result.added.length}/${trainingRosterStaged.length} học viên vào lớp.` : '';
  const failed = (result.added || []).filter(r => r.result === 'FAILED').length;
  if (failed) msg += `\n\n${failed} người đã thi trượt bài test của lớp này trước đó nên vẫn giữ kết quả Chưa hoàn thành.`;
  if (restrict && result.cls) msg += `${msg ? '\n' : ''}🔒 Lớp chỉ nhận đăng ký của ${result.cls.inviteList.length} người trong danh sách.`;
  if (result.skipped && result.skipped.length) {
    msg += `\n\n⛔ ${result.skipped.length} người bị bỏ qua:\n` +
      result.skipped.map(s => `- ${s.name || s.username}: ${TRAINING_ROSTER_SKIP_REASON_LABELS[s.reason] || s.reason}`).join('\n');
  }
  alert(msg);
  closeTrainingRosterModal();
  renderTrainingClasses();
}

// ---------- NGÂN HÀNG CÂU HỎI (bài test tạo độc lập, gán vào lớp khi Tạo Lớp Học Mới) ----------
// Đợt 10 — 4 loại câu hỏi: SINGLE (1 đáp án đúng)/MULTI (nhiều đáp án đúng, options[].text) — KHÔNG đổi
// gì; ESSAY (nghị luận — không có options, chỉ points, chấm tay sau khi nộp — xem "📝 Chấm Nghị Luận" bên
// dưới); IMAGE_DRAG_DROP (kéo thả hình — options[].imageUrl BẮT BUỘC, text chỉ còn là chú thích tuỳ
// chọn, ngữ nghĩa chấm điểm giống MULTI). tbQuestions options LUÔN có sẵn field imageUrl (rỗng nếu
// không dùng) để 1 khuôn dữ liệu chung dùng được cho cả 4 loại, không cần đổi field theo type.
let tbQuestions = []; // [{ text, type, points, imageUrl, options: [{text, correct, imageUrl}] }]

function tbAddQuestion() {
  tbQuestions.push({ text: '', type: 'SINGLE', points: 1, imageUrl: '', options: [{ text: '', correct: false, imageUrl: '' }, { text: '', correct: false, imageUrl: '' }] });
  renderTestBuilderQuestions();
}
function tbRemoveQuestion(qi) { tbQuestions.splice(qi, 1); renderTestBuilderQuestions(); }
function tbAddOption(qi) { tbQuestions[qi].options.push({ text: '', correct: false, imageUrl: '' }); renderTestBuilderQuestions(); }
function tbRemoveOption(qi, oi) { tbQuestions[qi].options.splice(oi, 1); renderTestBuilderQuestions(); }
function tbUpdateQuestionField(qi, field, value) { tbQuestions[qi][field] = value; renderTestBuilderQuestions(); }
// 3 hàm dưới đây KHÔNG gọi renderTestBuilderQuestions() (khác tbUpdateQuestionField() ở trên) — cố ý,
// vì đây là input text đang gõ dở: re-render lại toàn bộ danh sách câu hỏi mỗi ký tự sẽ làm mất focus/vị
// trí con trỏ đang gõ (khác 'type'/checkbox chỉ đổi khi bấm 1 lần, re-render không ảnh hưởng UX).
function tbSetQuestionText(qi, value) { tbQuestions[qi].text = value; }
function tbSetQuestionPoints(qi, value) { tbQuestions[qi].points = Number(value) || 1; }
function tbSetOptionText(qi, oi, value) { tbQuestions[qi].options[oi].text = value; }
// Loại "1 đáp án đúng" mô phỏng hành vi radio (chọn 1 thì bỏ chọn các đáp án khác) dù dùng chung ô
// checkbox cho cả 2 loại câu hỏi — đơn giản hoá UI, không cần đổi input type qua lại khi đổi loại câu hỏi.
function tbToggleCorrect(qi, oi, checkboxEl) {
  const q = tbQuestions[qi];
  if (q.type === 'SINGLE') q.options.forEach((o, idx) => { o.correct = idx === oi; });
  else q.options[oi].correct = checkboxEl.checked;
  renderTestBuilderQuestions();
}

// Ảnh minh hoạ câu hỏi (tuỳ chọn) — dùng ĐÚNG uploadFileToServer() chung của cả hệ thống (moduleKey
// 'trainingTestImage' để admin scope riêng được ở Quản Lý Tệp File, xem UPLOAD_MODULE_LIST ở
// module-tailieu.js), KHÔNG có route riêng nào khác. Server (createValidation.js trainingTests.
// extraValidate) tự xác minh lại imageUrl trả về đúng khuôn "/uploads/..." trước khi lưu, nên upload
// thất bại/imageUrl bị can thiệp phía client cũng không tạo được câu hỏi với ảnh không hợp lệ.
async function tbQuestionImageFileChange(qi, inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  const statusId = `tbQImgStatus_${qi}`;
  const statusEl = document.getElementById(statusId);
  if (statusEl) statusEl.innerText = '⏳ Đang tải ảnh lên...';
  try {
    const uploaded = await uploadFileToServer(file, 'trainingTestImage');
    tbQuestions[qi].imageUrl = uploaded.fileUrl;
  } catch (err) {
    alert(`⛔ Tải ảnh câu hỏi thất bại: ${err.message}`);
  }
  inputEl.value = '';
  renderTestBuilderQuestions();
}
function tbRemoveQuestionImage(qi) {
  tbQuestions[qi].imageUrl = '';
  renderTestBuilderQuestions();
}

// Ảnh TỪNG ĐÁP ÁN (chỉ dùng cho loại IMAGE_DRAG_DROP, Đợt 10) — cùng khuôn tbQuestionImageFileChange()
// ở trên (uploadFileToServer() + moduleKey 'trainingTestImage', server tự xác minh lại imageUrl trước
// khi lưu), khác ở chỗ ảnh gắn vào ĐÚNG 1 đáp án (tbQuestions[qi].options[oi].imageUrl) thay vì cả câu.
async function tbOptionImageFileChange(qi, oi, inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  const statusEl = document.getElementById(`tbOptImgStatus_${qi}_${oi}`);
  if (statusEl) statusEl.innerText = '⏳ Đang tải...';
  try {
    const uploaded = await uploadFileToServer(file, 'trainingTestImage');
    tbQuestions[qi].options[oi].imageUrl = uploaded.fileUrl;
  } catch (err) {
    alert(`⛔ Tải ảnh đáp án thất bại: ${err.message}`);
  }
  inputEl.value = '';
  renderTestBuilderQuestions();
}
function tbRemoveOptionImage(qi, oi) {
  tbQuestions[qi].options[oi].imageUrl = '';
  renderTestBuilderQuestions();
}

// Khối HTML phần "đáp án" của 1 câu hỏi — tách riêng theo type vì ESSAY không có đáp án nào để hiển thị,
// IMAGE_DRAG_DROP cần ô tải ảnh PER OPTION thay vì chỉ ô nhập text (SINGLE/MULTI giữ NGUYÊN VẸN UI cũ).
function tbRenderQuestionOptionsHTML(q, qi) {
  if (q.type === 'ESSAY') {
    return `<p class="text-gray-400 italic text-xs">✍️ Câu hỏi Nghị Luận — không có đáp án lựa chọn, người làm bài tự viết câu trả lời. Trainer chấm điểm tay sau khi nộp bài (mục "📝 Cần Chấm Nghị Luận" bên dưới) — điểm tối đa của câu là ô "Điểm" ở trên.</p>`;
  }
  if (q.type === 'IMAGE_DRAG_DROP') {
    return `
      <p class="text-gray-400 italic text-xs mb-1">🖼️ Kéo Thả Hình — mỗi đáp án BẮT BUỘC 1 ảnh riêng, chọn (các) ảnh đúng bằng ô tick bên trái.</p>
      ${q.options.map((o, oi) => `
        <div class="flex items-center gap-2">
          <input type="checkbox" ${o.correct ? 'checked' : ''} data-op-change="tbToggleCorrect" data-arg0="${qi}" data-arg1="${oi}" data-arg-el="2" title="Đáp án đúng">
          ${o.imageUrl
            ? `<img src="${escapeHtml(o.imageUrl)}" class="h-12 w-12 object-cover rounded border bg-white" alt="Ảnh đáp án">
               <button type="button" data-op="tbRemoveOptionImage" data-arg0="${qi}" data-arg1="${oi}" class="text-red-500 text-xs hover:underline">Xoá Ảnh</button>`
            : `<input type="file" accept=".jpg,.jpeg,.png,.webp" data-op-change="tbOptionImageFileChange" data-arg0="${qi}" data-arg1="${oi}" data-arg-el="2" class="text-xs">
               <span id="tbOptImgStatus_${qi}_${oi}" class="text-[11px] text-gray-400 italic">Ảnh (bắt buộc)</span>`}
          <input value="${escapeHtml(o.text)}" data-op-input="tbSetOptionText" data-arg0="${qi}" data-arg1="${oi}" data-arg-value="2" placeholder="Chú thích (tuỳ chọn)" class="flex-1 min-w-[100px] border p-1 rounded text-xs">
          <button type="button" data-op="tbRemoveOption" data-arg0="${qi}" data-arg1="${oi}" class="text-red-400 text-xs hover:underline">&times;</button>
        </div>`).join('')}
      <button type="button" data-op="tbAddOption" data-arg0="${qi}" class="text-indigo-600 text-xs font-bold hover:underline">+ Thêm Đáp Án (Ảnh)</button>`;
  }
  // SINGLE/MULTI — GIỮ NGUYÊN VẸN UI gốc (không đổi 1 dòng nào so với trước Đợt 10).
  return `
    ${q.options.map((o, oi) => `
      <div class="flex items-center gap-2">
        <input type="checkbox" ${o.correct ? 'checked' : ''} data-op-change="tbToggleCorrect" data-arg0="${qi}" data-arg1="${oi}" data-arg-el="2" title="Đáp án đúng">
        <input value="${escapeHtml(o.text)}" data-op-input="tbSetOptionText" data-arg0="${qi}" data-arg1="${oi}" data-arg-value="2" placeholder="Đáp án ${oi + 1}" class="flex-1 border p-1 rounded text-xs">
        <button type="button" data-op="tbRemoveOption" data-arg0="${qi}" data-arg1="${oi}" class="text-red-400 text-xs hover:underline">&times;</button>
      </div>`).join('')}
    <button type="button" data-op="tbAddOption" data-arg0="${qi}" class="text-indigo-600 text-xs font-bold hover:underline">+ Thêm Đáp Án</button>`;
}

function renderTestBuilderQuestions() {
  const wrap = document.getElementById('tbQuestionsContainer');
  if (!wrap) return;
  if (!tbQuestions.length) {
    wrap.innerHTML = `<p class="text-gray-400 italic text-xs">Chưa có câu hỏi nào — bấm "+ Thêm Câu Hỏi" bên dưới.</p>`;
    return;
  }
  wrap.innerHTML = tbQuestions.map((q, qi) => `
    <div class="border rounded p-3 space-y-2 bg-gray-50">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-bold text-gray-500">#${qi + 1}</span>
        <input value="${escapeHtml(q.text)}" data-op-input="tbSetQuestionText" data-arg0="${qi}" data-arg-value="1" placeholder="Nội dung câu hỏi..." class="flex-1 min-w-[200px] border p-1.5 rounded text-xs">
        <select data-op-change="tbUpdateQuestionField" data-arg0="${qi}" data-arg1="type" data-arg-value="2" class="border p-1.5 rounded text-xs bg-white">
          <option value="SINGLE" ${q.type === 'SINGLE' ? 'selected' : ''}>1 đáp án đúng</option>
          <option value="MULTI" ${q.type === 'MULTI' ? 'selected' : ''}>Nhiều đáp án đúng</option>
          <option value="ESSAY" ${q.type === 'ESSAY' ? 'selected' : ''}>Nghị Luận (tự viết)</option>
          <option value="IMAGE_DRAG_DROP" ${q.type === 'IMAGE_DRAG_DROP' ? 'selected' : ''}>Kéo Thả Hình</option>
        </select>
        <input type="number" min="1" value="${q.points}" data-op-input="tbSetQuestionPoints" data-arg0="${qi}" data-arg-value="1" title="Điểm câu này" class="w-16 border p-1.5 rounded text-xs">
        <button type="button" data-op="tbRemoveQuestion" data-arg0="${qi}" class="text-red-500 font-bold text-xs hover:underline">Xoá Câu</button>
      </div>
      <div class="pl-4">
        ${q.imageUrl
          ? `<div class="flex items-center gap-2 mb-1">
               <img src="${escapeHtml(q.imageUrl)}" class="max-h-24 max-w-[160px] object-contain rounded border bg-white" alt="Ảnh minh hoạ câu hỏi">
               <button type="button" data-op="tbRemoveQuestionImage" data-arg0="${qi}" class="text-red-500 text-xs font-bold hover:underline">Xoá Ảnh</button>
             </div>`
          : `<div class="flex items-center gap-2 mb-1">
               <input type="file" accept=".jpg,.jpeg,.png,.webp" data-op-change="tbQuestionImageFileChange" data-arg0="${qi}" data-arg-el="1" class="text-xs">
               <span id="tbQImgStatus_${qi}" class="text-[11px] text-gray-400 italic">Ảnh minh hoạ (tuỳ chọn)</span>
             </div>`}
      </div>
      <div class="space-y-1 pl-4">
        ${tbRenderQuestionOptionsHTML(q, qi)}
      </div>
    </div>`).join('');
}

async function submitTrainingTest(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền tạo bài test!');
  const title = document.getElementById('ttTitle').value.trim();
  if (!title) return alert('Vui lòng nhập tên bài test!');
  if (!tbQuestions.length) return alert('Vui lòng thêm ít nhất 1 câu hỏi!');
  // Đợt 10 — validate theo ĐÚNG type: ESSAY không có đáp án nào để kiểm; IMAGE_DRAG_DROP đếm đáp án theo
  // "đã có ảnh" thay vì "đã có text" (text chỉ là chú thích tuỳ chọn); SINGLE/MULTI GIỮ NGUYÊN VẸN.
  for (let i = 0; i < tbQuestions.length; i++) {
    const q = tbQuestions[i];
    if (!q.text.trim()) return alert(`Câu hỏi số ${i + 1} thiếu nội dung!`);
    if (q.type === 'ESSAY') continue;
    if (q.type === 'IMAGE_DRAG_DROP') {
      const filledImg = q.options.filter(o => o.imageUrl);
      if (filledImg.length < 2) return alert(`Câu hỏi số ${i + 1} cần ít nhất 2 đáp án (ảnh)!`);
      if (!filledImg.some(o => o.correct)) return alert(`Câu hỏi số ${i + 1} chưa chọn đáp án đúng!`);
      continue;
    }
    const filled = q.options.filter(o => o.text.trim());
    if (filled.length < 2) return alert(`Câu hỏi số ${i + 1} cần ít nhất 2 đáp án!`);
    if (!filled.some(o => o.correct)) return alert(`Câu hỏi số ${i + 1} chưa chọn đáp án đúng!`);
  }
  let customData;
  try {
    customData = await collectDynamicFieldsData('TRAINING_TEST');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    title,
    category: document.getElementById('ttCategory').value,
    passScore: document.getElementById('ttPassScore').value,
    timeLimitMinutes: document.getElementById('ttTimeLimitMinutes').value,
    customData,
    questions: tbQuestions.map(q => {
      if (q.type === 'ESSAY') {
        return { text: q.text.trim(), type: q.type, points: q.points, imageUrl: q.imageUrl || '', options: [], correctOptionIds: [] };
      }
      const filled = q.type === 'IMAGE_DRAG_DROP' ? q.options.filter(o => o.imageUrl) : q.options.filter(o => o.text.trim());
      return {
        text: q.text.trim(), type: q.type, points: q.points, imageUrl: q.imageUrl || '',
        options: filled.map(o => q.type === 'IMAGE_DRAG_DROP' ? { text: o.text.trim(), imageUrl: o.imageUrl } : { text: o.text.trim() }),
        correctOptionIds: filled.map((o, idx) => o.correct ? idx + 1 : null).filter(x => x != null)
      };
    })
  };
  const isEdit = editingTrainingTestId != null;
  let savedTest;
  try {
    if (isEdit) {
      const result = await callRecordAction('trainingTests', editingTrainingTestId, 'edit', payload);
      savedTest = result.item;
    } else {
      const result = await callCreateAction('trainingTests', payload);
      savedTest = result.item;
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingTests.findIndex(t => t.id === savedTest.id);
  if (idx !== -1) DB.trainingTests[idx] = savedTest; else DB.trainingTests.unshift(savedTest);
  logSystemAction('INTERNAL', isEdit ? 'EDIT_TRAINING_TEST' : 'CREATE_TRAINING_TEST', `${isEdit ? 'Sửa' : 'Tạo'} bài test đào tạo [${savedTest.title}]`, 'SUCCESS');
  alert(isEdit ? '✅ Đã cập nhật bài test thành công!' : '✅ Đã tạo bài test thành công!');
  resetTrainingTestForm();
  renderTrainingTests();
  setPane('training', 'TESTS_LIST');
  populateTrainingClassMultiSelects();
}

// editingTrainingTestId — id bài test đang SỬA qua Test Builder phía trên (10/2026, thêm nút "✏️ Sửa" —
// trước đây chỉ Xoá, sửa 1 câu hỏi/đáp án sai phải xoá tạo lại TOÀN BỘ bài test từ đầu, mất luôn liên kết
// trainingClasses.testId đang trỏ vào bài test đó). null = chế độ TẠO MỚI (như cũ).
let editingTrainingTestId = null;
function editTrainingTest(id) {
  const t = DB.trainingTests.find(x => x.id === id);
  if (!t) return;
  editingTrainingTestId = id;
  document.getElementById('ttTitle').value = t.title;
  document.getElementById('ttCategory').value = t.category || '';
  document.getElementById('ttPassScore').value = t.passScore != null ? t.passScore : '';
  document.getElementById('ttTimeLimitMinutes').value = t.timeLimitMinutes > 0 ? t.timeLimitMinutes : '';
  // Đảo NGƯỢC đúng khuôn dữ liệu server (options[].id + correctOptionIds[]) về khuôn Test Builder
  // (options[].correct boolean) — xem tbQuestions ở trên cho hình dạng đích.
  tbQuestions = (t.questions || []).map(q => ({
    text: q.text, type: q.type, points: q.points, imageUrl: q.imageUrl || '',
    options: (q.options || []).map(o => ({ text: o.text || '', imageUrl: o.imageUrl || '', correct: (q.correctOptionIds || []).includes(o.id) }))
  }));
  renderTestBuilderQuestions();
  updateTrainingTestFormSubmitUI();
  setPane('training', 'TESTS_FORM');
}
function cancelEditTrainingTest() {
  resetTrainingTestForm();
  setPane('training', 'TESTS_LIST');
}
function updateTrainingTestFormSubmitUI() {
  const isEdit = editingTrainingTestId != null;
  const btn = document.getElementById('ttSubmitBtn');
  if (btn) btn.textContent = isEdit ? '💾 Cập Nhật' : 'Tạo Bài Test';
  document.getElementById('ttCancelEditBtn')?.classList.toggle('hidden', !isEdit);
  const title = document.getElementById('trainingTestFormTitle');
  if (title) title.textContent = isEdit ? '✏️ Sửa Bài Test' : '➕ Tạo Bài Test Mới';
}

// resetTrainingTestForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1=
// "resetTrainingTestForm", xem core.js) VÀ luồng tạo bài test thành công ở trên. Trắng danh sách câu hỏi
// đang xây dở (tbQuestions — mảng JS, KHÔNG phải control trong <form> nên form.reset() không đụng tới)
// TRƯỚC khi form.reset(), vì renderTestBuilderQuestions() xoá sạch các input/select ĐỘNG của từng câu hỏi
// khỏi DOM — gọi form.reset() sau khi các control động đó đã bị gỡ tránh mọi rắc rối thứ tự. Trạng thái
// "trắng" của form này đúng là 0 câu hỏi (danh sách rỗng, hiện dòng "Chưa có câu hỏi nào") — KHÔNG phải 1
// câu hỏi mặc định — y hệt trạng thái ban đầu khi mới vào tab (tbQuestions chỉ có phần tử khi người dùng tự
// bấm "+ Thêm Câu Hỏi", xem tbAddQuestion()). Không có ô tải tệp cấp-form nào ở đây (ảnh minh hoạ câu hỏi/
// đáp án tải lên NGAY khi chọn qua tbQuestionImageFileChange()/tbOptionImageFileChange(), lưu thẳng URL
// vào tbQuestions[].imageUrl — khác hẳn cơ chế input file cấp-form onSingleFileChosen()/onMultiFileChosen()
// dùng cho các form khác, nên KHÔNG áp khuôn chip đó vào đây được — xoá câu hỏi khỏi tbQuestions ở trên đã
// tự dọn sạch mọi ảnh đã gắn của câu hỏi đó).
function resetTrainingTestForm() {
  editingTrainingTestId = null;
  tbQuestions = [];
  renderTestBuilderQuestions();
  const formEl = document.getElementById('trainingTestForm');
  if (formEl) formEl.reset();
  updateTrainingTestFormSubmitUI();
}

function renderTrainingTests() {
  const container = document.getElementById('trainingTestsContainer');
  if (!container) return;
  const list = DB.trainingTests.slice().sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_trainingTests').innerHTML = buildPaginationBoxHTML('trainingTests', 'renderTrainingTests');
  const pageItems = paginateList('trainingTests', list, 'renderTrainingTests', 'bài test');

  if (!pageItems.length) { container.innerHTML = `<p class="text-gray-400 italic text-xs col-span-2">Chưa có bài test nào.</p>`; return; }
  const canManage = canManageTrainingLocal(currentUser);
  container.innerHTML = pageItems.map(t => {
    const totalPoints = t.questions.reduce((s, q) => s + q.points, 0);
    const editHTML = canManage ? `<button data-op="editTrainingTest" data-arg0="${t.id}" class="text-indigo-600 font-bold hover:underline text-xs ml-2">Sửa</button>` : '';
    const delHTML = canManageTrainingLocal(currentUser) ? `<button data-op="deleteTrainingTest" data-arg0="${t.id}" class="text-red-500 font-bold hover:underline text-xs ml-2">Xóa</button>` : '';
    // Xuất Excel (mirror khuôn cột của template Nhập Từ Excel — xem exportTrainingTestQuestionsExcel())
    // — CHỈ trainingManage/admin (đáp án đúng chỉ họ thấy, xem sanitizeTrainingTestsForUser() server).
    const exportHTML = canManage ? `<button data-op="exportTrainingTestQuestionsExcel" data-arg0="${t.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700 ml-2">📤 Xuất Excel</button>` : '';
    // Đợt 10 — nhắc trainingManage/giảng viên biết trước bài test này CẦN chấm tay (khác hẳn mọi bài test
    // trước đây, luôn có kết quả ngay khi nộp) — chỉ hiển thị, KHÔNG đổi gì hành vi tạo/chấm.
    const hasEssay = (t.questions || []).some(q => q.type === 'ESSAY');
    const essayBadgeHTML = hasEssay ? `<div class="text-amber-600 font-semibold mt-0.5">📝 Có câu Nghị Luận — cần chấm tay sau khi học viên nộp bài</div>` : '';
    return `<div class="border rounded p-3 bg-white text-xs">
      <div class="flex justify-between items-start gap-2">
        <div>
          <div class="font-bold text-gray-800">${escapeHtml(t.title)}</div>
          <div class="text-gray-500 mt-0.5">${t.questions.length} câu hỏi · ${totalPoints} điểm${t.category ? ' · ' + escapeHtml(t.category) : ''}${t.passScore != null ? ` · Gợi ý đạt ${t.passScore}%` : ''}</div>
          ${essayBadgeHTML}
        </div>
        <div class="flex-shrink-0 text-right">${exportHTML}${editHTML}${delHTML}</div>
      </div>
    </div>`;
  }).join('');
}

// ---------- Ngân Hàng Câu Hỏi: NHẬP/XUẤT Excel (mirror khuôn Kế Hoạch Đào Tạo — xem
// onTrainingPlanImportFileChange()/confirmTrainingPlanImport() ở trên) ----------
// Bước 1: (tuỳ chọn) tải TRƯỚC các ảnh minh hoạ câu hỏi sẽ dùng, qua ĐÚNG uploadFileToServer() +
// moduleKey 'trainingTestImage' như khi thêm ảnh tay ở Test Builder — lưu lại {fileName gốc, fileUrl
// thật} để bước 3 đối chiếu với cột "Ảnh" của file Excel theo TÊN TỆP GỐC (không phân biệt hoa/thường).
let ttImportImagesStaged = []; // [{fileName, fileUrl}]
async function onTrainingTestImportImageFileChange(event) {
  const files = [...(event.target.files || [])];
  if (!files.length) return;
  const statusEl = document.getElementById('ttImportImageStatus');
  statusEl.innerText = `⏳ Đang tải ${files.length} ảnh lên...`;
  let okCount = 0;
  for (const file of files) {
    try {
      const uploaded = await uploadFileToServer(file, 'trainingTestImage');
      ttImportImagesStaged.push({ fileName: file.name, fileUrl: uploaded.fileUrl });
      okCount++;
    } catch (err) {
      alert(`⛔ Tải ảnh "${file.name}" thất bại: ${err.message}`);
    }
  }
  statusEl.innerText = `✅ Đã tải ${okCount}/${files.length} ảnh — dùng ĐÚNG tên tệp gốc bên dưới trong cột "Ảnh" của file Excel.`;
  event.target.value = '';
  renderTrainingTestImportImagesStagedList();
}
function renderTrainingTestImportImagesStagedList() {
  const wrap = document.getElementById('ttImportImagesStagedList');
  if (!wrap) return;
  if (!ttImportImagesStaged.length) { wrap.innerHTML = `<span class="text-gray-400 italic text-xs">Chưa tải ảnh nào.</span>`; return; }
  wrap.innerHTML = ttImportImagesStaged.map((img, idx) => `
    <span class="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-full pl-2 pr-1 py-0.5 text-xs">
      ${escapeHtml(img.fileName)}
      <button type="button" data-op="removeTrainingTestImportImageStaged" data-arg0="${idx}" class="text-emerald-600 hover:text-red-600 font-bold leading-none px-1">&times;</button>
    </span>`).join('');
}
function removeTrainingTestImportImageStaged(idx) {
  ttImportImagesStaged.splice(idx, 1);
  renderTrainingTestImportImagesStagedList();
}

// So trùng Nội Dung Câu Hỏi với tbQuestions[] đang soạn dở — cùng công thức chuẩn hoá với
// normalizeDedupKey() (lib/importDedup.js) nhưng viết lại tại client vì trình duyệt không import được
// module phía server; route parse-test-questions không biết đang sửa bài test nào nên chỉ tự đánh dấu
// duplicateInFile (2 dòng trùng NGAY TRONG file), duplicateExisting phải tự tính ở đây.
function ttNormalizeQuestionText(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Bước 3: tải file Excel/CSV đã điền — server (routes/trainingTestImport.js) chỉ đọc/tách THÔ, không xác
// minh cột "Ảnh" (client tự đối chiếu ở confirmTrainingTestImport() bên dưới).
let ttImportPreviewItems = [];
async function onTrainingTestImportFileChange(event) {
  const file = event.target.files[0];
  ttImportPreviewItems = [];
  document.getElementById('ttImportPreviewWrap').classList.add('hidden');
  document.getElementById('ttImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('ttImportStatus');
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/training/parse-test-questions', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // duplicateExisting: so với DANH SÁCH CÂU HỎI ĐANG SOẠN DỞ (tbQuestions) — server không biết đang
    // sửa bài test nào nên chỉ gắn được duplicateInFile (lib/trainingTestImport.js).
    const existingTexts = new Set(tbQuestions.map(q => ttNormalizeQuestionText(q.text)));
    data.items.forEach((it, idx) => {
      it._idx = idx;
      if (!it.duplicateExisting) it.duplicateExisting = existingTexts.has(ttNormalizeQuestionText(it.text));
      // Mặc định BỎ CHỌN checkbox "Nhập câu này" cho câu nghi trùng (an toàn hơn), người dùng tự tick
      // lại nếu vẫn muốn thêm — mirror ĐÚNG khuôn Budget Lines (không có khái niệm "ghi đè" ở đây, mỗi
      // câu hỏi là 1 phần tử độc lập trong danh sách đang soạn, không phải bản ghi đã lưu).
      it.include = it.valid && !it.duplicateInFile && !it.duplicateExisting;
    });
    ttImportPreviewItems = data.items;
    const validCount = data.items.filter(it => it.valid).length;
    const dupCount = data.items.filter(it => it.duplicateInFile || it.duplicateExisting).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${validCount}/${data.items.length} câu hỏi hợp lệ`
      + (dupCount ? `, ${dupCount} câu NGHI TRÙNG (đã bỏ chọn sẵn, tick lại nếu vẫn muốn thêm).` : '.');
    document.getElementById('ttImportPreviewBody').innerHTML = data.items.map((it) => {
      const imgMatch = resolveTrainingTestImportImageRef(it.imageRef);
      const imgStatusHTML = !it.imageRef ? '' : (imgMatch ? ' <span class="text-emerald-600">✅ đã có ảnh</span>' : ' <span class="text-amber-600">⚠️ không khớp ảnh nào đã tải</span>');
      const dupNote = it.duplicateInFile ? '⚠️ Trùng câu khác trong file này'
        : (it.duplicateExisting ? '⚠️ Trùng câu hỏi đã có trong danh sách đang soạn' : '');
      return `<tr class="${dupNote ? 'bg-amber-50' : ''}">
        <td class="p-1 text-center">${it.valid
          ? `<input type="checkbox" data-op-change="toggleTrainingTestImportRow" data-arg0="${it._idx}" ${it.include ? 'checked' : ''}>`
          : '<span class="text-red-600">⛔</span>'}</td>
        <td class="p-1">${escapeHtml(it.text)}</td>
        <td class="p-1">${it.type === 'MULTI' ? 'Nhiều đáp án' : '1 đáp án'}</td>
        <td class="p-1 text-center">${it.points}</td>
        <td class="p-1">${it.options.length} đáp án${it.imageRef ? `<br><span class="text-gray-400">Ảnh: ${escapeHtml(it.imageRef)}${imgStatusHTML}</span>` : ''}</td>
        <td class="p-1 text-red-600">${escapeHtml([...(it.errors || []), dupNote].filter(Boolean).join('; '))}</td>
      </tr>`;
    }).join('');
    document.getElementById('ttImportPreviewWrap').classList.remove('hidden');
    if (validCount > 0) document.getElementById('ttImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}
// Tick/bỏ tick 1 câu hỏi xem trước trước khi nạp (VD câu bị đánh dấu nghi trùng, người dùng vẫn muốn
// thêm) — chỉ đổi cờ include, không render lại toàn bộ bảng, cùng khuôn toggleBudgetLineImportRow().
function toggleTrainingTestImportRow(idxStr) {
  const idx = Number(idxStr);
  const it = ttImportPreviewItems.find(x => x._idx === idx);
  if (it) it.include = !it.include;
}

// Khớp ĐÚNG khuôn "/uploads/<tên-file>" mà routes/upload.js sinh ra (mirror UPLOADED_FILE_URL_RE ở
// lib/createValidation.js — 2 cài đặt độc lập, client/server không import chung được, xem "LƯU Ý BẢO
// TRÌ" đầu file đó) — dùng để nhận diện cột "Ảnh" đang chứa 1 đường dẫn THẬT (VD dán lại từ file do
// exportTrainingTestQuestionsExcel() xuất ra) thay vì 1 tên tệp cần đối chiếu với ảnh vừa tải ở bước 1.
const UPLOADED_FILE_URL_RE_CLIENT = /^\/uploads\/[A-Za-z0-9._-]+$/;
function resolveTrainingTestImportImageRef(imageRef) {
  const ref = String(imageRef || '').trim();
  if (!ref) return '';
  if (UPLOADED_FILE_URL_RE_CLIENT.test(ref)) return ref; // đã là 1 đường dẫn hệ thống thật
  const needle = ref.toLowerCase();
  const found = ttImportImagesStaged.find(img => img.fileName.toLowerCase() === needle);
  return found ? found.fileUrl : '';
}

// Nạp các câu hỏi HỢP LỆ và ĐƯỢC TICK CHỌN vào danh sách đang soạn dở (tbQuestions) — KHÔNG tự tạo bài
// test, người dùng vẫn bấm "Tạo Bài Test" như bình thường sau đó (server xác minh lại toàn bộ, cùng
// khuôn mọi field khác của form này).
function confirmTrainingTestImport() {
  const validItems = ttImportPreviewItems.filter(it => it.valid && it.include);
  if (!validItems.length) return alert('Chưa có câu hỏi nào được chọn để nạp.');
  validItems.forEach(it => {
    tbQuestions.push({
      text: it.text, type: it.type, points: it.points,
      imageUrl: resolveTrainingTestImportImageRef(it.imageRef),
      options: it.options.map((text, idx) => ({ text, correct: it.correctIndexes.includes(idx + 1) }))
    });
  });
  logSystemAction('INTERNAL', 'IMPORT_TRAINING_TEST_QUESTIONS', `Nhập ${validItems.length} câu hỏi từ Excel vào bài test đang soạn`, 'SUCCESS');
  alert(`✅ Đã nạp ${validItems.length} câu hỏi vào danh sách — kiểm tra lại rồi bấm "Tạo Bài Test" để lưu.`);
  document.getElementById('ttImportFileInput').value = '';
  document.getElementById('ttImportPreviewWrap').classList.add('hidden');
  document.getElementById('ttImportConfirmBtn').classList.add('hidden');
  document.getElementById('ttImportStatus').innerText = '';
  ttImportPreviewItems = [];
  renderTestBuilderQuestions();
}

// Xuất Excel — dùng ĐÚNG khuôn cột với template Nhập Từ Excel (cột "Ảnh" xuất ra fileUrl THẬT của hệ
// thống, dán ngược lại được đúng vào 1 lượt nhập khác mà không cần tải ảnh lại — xem
// resolveTrainingTestImportImageRef() nhận diện "/uploads/..." ở trên) — tái dùng downloadXlsxFromServer()
// chung, không cần route riêng.
function exportTrainingTestQuestionsExcel(testId) {
  const test = DB.trainingTests.find(t => t.id === testId);
  if (!test) return;
  const rows = (test.questions || []).map(q => ({
    text: q.text,
    type: q.type === 'MULTI' ? 'Nhiều đáp án đúng' : '1 đáp án đúng',
    points: q.points,
    options: (q.options || []).map(o => o.text).join('; '),
    correct: (q.options || []).map((o, idx) => (q.correctOptionIds || []).includes(o.id) ? idx + 1 : null).filter(x => x != null).join(';'),
    image: q.imageUrl || ''
  }));
  downloadXlsxFromServer(`CauHoi_${test.title.replace(/[^\w\d]+/g, '_')}.xlsx`, 'Câu Hỏi', [
    { header: 'Nội Dung Câu Hỏi', key: 'text', width: 40 },
    { header: 'Loại (1 đáp án đúng / Nhiều đáp án đúng)', key: 'type', width: 24 },
    { header: 'Điểm', key: 'points', width: 8 },
    { header: 'Các Đáp Án (cách nhau bằng ;)', key: 'options', width: 45 },
    { header: 'Đáp Án Đúng (số thứ tự, cách nhau bằng ;)', key: 'correct', width: 24 },
    { header: 'Ảnh (đường dẫn /uploads/... hoặc tên tệp đã tải ở bước 2)', key: 'image', width: 32 }
  ], rows);
}

function deleteTrainingTest(id) {
  if (!confirm('Xóa bài test này? Các lớp học đang gán bài test này sẽ không còn dùng để nộp bài được nữa.')) return;
  callRecordAction('trainingTests', id, 'delete', {}).then(() => {
    DB.trainingTests = DB.trainingTests.filter(t => t.id !== id);
    logSystemAction('INTERNAL', 'DELETE_TRAINING_TEST', `Xóa bài test [id ${id}]`, 'SUCCESS');
    renderTrainingTests();
    populateTrainingClassMultiSelects();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- 📝 CHẤM NGHỊ LUẬN (Đợt 10) ----------
// Danh sách bài làm đang gradingStatus 'PENDING_ESSAY_GRADING' (câu hỏi ESSAY chưa được chấm tay, xem
// gradeTrainingTestSubmission()/gradeTrainingTestEssayAnswers(), lib/recordActions.js) mà NGƯỜI DÙNG
// HIỆN TẠI có quyền chấm — dùng ĐÚNG canManageTrainingClassLocal() (không phải canManageTrainingLocal()
// hẹp hơn) để giảng viên (trainingInstruct) được gán riêng cho lớp đó cũng thấy/chấm được bài của lớp
// mình, CÙNG quyền với setTrainingRegistrationResult()/bulkRegisterTrainingClass() ở server — KHÔNG hẹp
// hơn/khác quyền với server (gradeTrainingTestEssayAnswers() gác đúng bằng canManageTrainingClass()).
// DB.trainingTestSubmissions đã được server lọc sẵn theo filterTrainingTestSubmissionsForUser() (chỉ
// trả về bài của lớp mình quản lý/chính mình/trainingManage-admin) nên KHÔNG lộ bài của lớp người khác dù
// client có lỡ tính sai canManageTrainingClassLocal() ở đây.
function pendingTrainingEssaySubmissions() {
  return (DB.trainingTestSubmissions || []).filter(s => {
    if (s.gradingStatus !== 'PENDING_ESSAY_GRADING') return false;
    const cls = DB.trainingClasses.find(c => c.id === s.classId);
    return canDecideTrainingClass(cls, s.username);
  }).sort((a, b) => a.id - b.id);
}
function renderTrainingEssayGradingQueue() {
  const section = document.getElementById('trainingEssayGradingSection');
  const container = document.getElementById('trainingEssayGradingContainer');
  if (!section || !container) return;
  const canSeeSection = !!(currentUser.perms?.trainingManage || currentUser.perms?.trainingInstruct);
  section.classList.toggle('hidden', !canSeeSection);
  if (!canSeeSection) { container.innerHTML = ''; moduleRefreshLastUpdatedLabel('trainingEssayLastUpdated', 'internalHub'); return; }
  renderPaneBar('training');
  const pending = pendingTrainingEssaySubmissions();
  if (!pending.length) {
    container.innerHTML = `<p class="text-gray-400 italic text-xs">Không có bài nào đang chờ chấm nghị luận.</p>`;
    moduleRefreshLastUpdatedLabel('trainingEssayLastUpdated', 'internalHub');
    return;
  }
  container.innerHTML = pending.map(s => {
    const essayCount = (s.answers || []).filter(a => a.essayText !== undefined).length;
    return `<div class="border border-amber-300 rounded p-2 bg-amber-50 flex flex-wrap justify-between items-center gap-2 text-xs">
      <div>
        <div class="font-bold text-gray-800">${escapeHtml(s.name)} — ${escapeHtml(s.testTitle)}</div>
        <div class="text-gray-500">Lớp: ${escapeHtml(s.className)} · Nộp lúc ${escapeHtml(s.submittedAt)} · ${essayCount} câu nghị luận cần chấm</div>
      </div>
      <button type="button" data-op="openGradeEssayModal" data-arg0="${s.id}" class="bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded font-bold flex-shrink-0">📝 Chấm Bài</button>
    </div>`;
  }).join('');
  moduleRefreshLastUpdatedLabel('trainingEssayLastUpdated', 'internalHub');
}

// "🔄 Làm Mới" TAY cho Hàng Chờ Chấm Bài Tự Luận — mirror ĐÚNG refreshApprovalHubManually()
// (core-approvalhub.js)/refreshVpp() (module-vpp.js): dùng refreshModuleScreen() dùng chung của core.js,
// PHẢI truyền opts.lazyGroup: 'internalHub' vì trainingTestSubmissions thuộc nhóm lazy này
// (LAZY_DATA_GROUPS, routes/data.js).
async function refreshTrainingEssayGradingQueue() {
  await refreshModuleScreen(document.getElementById('trainingEssayRefreshBtn'), renderTrainingEssayGradingQueue, { lazyGroup: 'internalHub' });
  moduleRefreshLastUpdatedLabel('trainingEssayLastUpdated', 'internalHub');
}

let geSubmissionId = null;
function openGradeEssayModal(subId) {
  const sub = DB.trainingTestSubmissions.find(s => s.id === subId);
  if (!sub) return alert('Không tìm thấy bài làm này.');
  const test = DB.trainingTests.find(t => t.id === sub.testId);
  if (!test) return alert('Không tìm thấy bài test tương ứng.');
  geSubmissionId = subId;
  const essayQuestions = (test.questions || []).filter(q => q.type === 'ESSAY');
  document.getElementById('geModalTitle').innerText = `📝 Chấm Nghị Luận — ${sub.name}`;
  document.getElementById('geModalSubtitle').innerText = `${test.title} · Lớp ${sub.className}`;
  document.getElementById('geQuestionsContainer').innerHTML = essayQuestions.map(q => {
    const ans = (sub.answers || []).find(a => a.questionId === q.id) || {};
    return `<div class="border rounded p-2 space-y-1 bg-gray-50">
      <div class="font-semibold text-gray-800 text-xs">${escapeHtml(q.text)} <span class="text-gray-400 font-normal">(tối đa ${q.points} điểm)</span></div>
      <div class="bg-white border rounded p-2 text-xs whitespace-pre-wrap">${escapeHtml(ans.essayText || '') || '<span class="text-gray-400 italic">(không trả lời)</span>'}</div>
      <div class="flex items-center gap-2">
        <label class="text-xs font-semibold text-gray-600">Điểm chấm:</label>
        <input type="number" min="0" max="${q.points}" step="0.5" id="geScore_${q.id}" value="${ans.essayPointsAwarded != null ? ans.essayPointsAwarded : ''}" class="w-20 border p-1 rounded text-xs">
        <span class="text-gray-400 text-xs">/ ${q.points}</span>
      </div>
    </div>`;
  }).join('');
  document.getElementById('gradeEssayModal').classList.remove('hidden');
}
function closeGradeEssayModal() {
  document.getElementById('gradeEssayModal').classList.add('hidden');
  geSubmissionId = null;
}
async function submitGradeEssay() {
  const sub = DB.trainingTestSubmissions.find(s => s.id === geSubmissionId);
  if (!sub) return;
  const test = DB.trainingTests.find(t => t.id === sub.testId);
  const essayQuestions = (test?.questions || []).filter(q => q.type === 'ESSAY');
  const essayGrades = [];
  for (const q of essayQuestions) {
    const el = document.getElementById(`geScore_${q.id}`);
    const val = Number(el?.value);
    if (!el || el.value === '' || !Number.isFinite(val) || val < 0 || val > q.points) {
      return alert(`Vui lòng nhập điểm hợp lệ (0-${q.points}) cho câu "${q.text}"`);
    }
    essayGrades.push({ questionId: q.id, pointsAwarded: val });
  }
  let result;
  try {
    // action chứa "/" — callRecordAction() build thẳng /api/records/trainingClasses/:classId/${action},
    // khớp ĐÚNG route POST .../submissions/:submissionId/grade-essay (routes/records.js).
    result = await callRecordAction('trainingClasses', sub.classId, `submissions/${sub.id}/grade-essay`, { essayGrades });
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const subIdx = DB.trainingTestSubmissions.findIndex(s => s.id === result.submission.id);
  if (subIdx !== -1) DB.trainingTestSubmissions[subIdx] = result.submission;
  const regIdx = DB.trainingRegistrations.findIndex(r => r.id === result.registration.id);
  if (regIdx !== -1) DB.trainingRegistrations[regIdx] = result.registration;
  logSystemAction('INTERNAL', 'GRADE_TRAINING_TEST_ESSAY', `Chấm nghị luận bài làm [${sub.name} — ${sub.testTitle}]`, 'SUCCESS');
  alert(`✅ Đã chấm xong!\n\nĐiểm cuối: ${result.submission.score}/${result.submission.totalPoints} (${result.submission.percentage}%)\nKết quả: ${result.submission.passed ? 'ĐẠT' : 'KHÔNG ĐẠT'}`);
  closeGradeEssayModal();
  renderTrainingEssayGradingQueue();
  renderTrainingMyRegs();
}

// ---------- ĐĂNG KÝ CỦA TÔI ----------
function renderTrainingMyRegs() {
  const tbody = document.getElementById('trainingMyRegsTableBody');
  if (!tbody) return;
  const mine = DB.trainingRegistrations.filter(r => r.creator === currentUser.username && r.result !== 'CANCELLED').sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_trainingMyRegs').innerHTML = buildPaginationBoxHTML('trainingMyRegs', 'renderTrainingMyRegs');
  const pageItems = paginateList('trainingMyRegs', mine, 'renderTrainingMyRegs', 'đăng ký');

  if (!pageItems.length) { tbody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-gray-400 italic">Bạn chưa đăng ký lớp học nào.</td></tr>`; return; }
  tbody.innerHTML = pageItems.map(r => {
    const cls = DB.trainingClasses.find(c => c.id === r.classId);
    // Đợt 10 — bài test có câu hỏi Nghị Luận (ESSAY) khiến reg.result CÒN Ở "REGISTERED" ngay cả SAU KHI
    // đã nộp bài (xem gradeTrainingTestSubmission()/routes/records.js submit-test — CHỈ ghi kết quả ngay
    // khi gradingStatus 'COMPLETE') — mySubmission/pendingEssay ở đây là lớp phủ hiển thị RIÊNG cho đúng
    // tình huống này, KHÔNG đụng gì tới getTrainingRegDisplayStatus()/testHTML gốc khi không rơi vào đây.
    const mySubmission = cls ? (DB.trainingTestSubmissions || []).find(s => s.classId === cls.id && s.username === currentUser.username) : null;
    fixTrainingResult(r, mySubmission);
    const pendingEssay = !!(mySubmission && mySubmission.gradingStatus === 'PENDING_ESSAY_GRADING' && r.result === 'REGISTERED');
    // Đợt 3: badge dùng lớp phủ Chờ/Đang học/Hoàn thành (getTrainingRegDisplayStatus()) thay cho suy
    // trực tiếp từ result — KHÔNG đổi ý nghĩa result gốc, chỉ đổi CÁCH HIỂN THỊ (xem baseline).
    const disp = pendingEssay ? { key: 'PENDING_ESSAY', label: 'Chờ chấm nghị luận' } : getTrainingRegDisplayStatus(r, cls);
    const badgeCls = pendingEssay ? 'text-amber-600' : (disp.key === 'DONE' ? (r.result === 'PASSED' ? 'text-emerald-600' : 'text-red-600') : 'text-indigo-600');
    const badgeIcon = pendingEssay ? '⏳' : (disp.key === 'DONE' ? (r.result === 'PASSED' ? '✅' : '❌') : disp.key === 'WAITING' ? '⏳' : '📌');
    const badge = `<span class="${badgeCls} font-bold">${badgeIcon} ${escapeHtml(disp.label)}${disp.sub ? ` (${escapeHtml(disp.sub)})` : ''}${disp.key === 'DONE' && r.score != null ? ` — ${r.score} điểm` : ''}${trainingAttemptNo(mySubmission) > 1 ? ` (lần ${trainingAttemptNo(mySubmission)})` : ''}</span>`;
    // Đợt 9 — yêu cầu huỷ giờ phải chờ trainingManage/admin duyệt (xem cancelTrainingRegistration(),
    // lib/recordActions.js) — học viên chỉ gửi được 1 yêu cầu, không huỷ lại được lần 2 khi đang chờ.
    const cancelHTML = r.pendingCancellation
      ? `<span class="text-xs text-amber-600 font-bold">⏳ Đang chờ duyệt huỷ</span>${infoRequestHTML('trainingRegistrations', r)}${infoAnswerBtn('trainingRegistrations', r)}`
      : r.result === 'REGISTERED' ? `<button data-op="cancelTrainingRegistrationAction" data-arg0="${r.id}" class="text-red-500 font-bold hover:underline text-xs">Huỷ Đăng Ký</button>${r.cancelRejected ? `<div class="text-[11px] text-red-600">Yêu cầu huỷ bị từ chối: ${escapeHtml(r.cancelRejected.reason)}</div>` : ''}` : '';
    // Đợt 9.1 — "Vào Lớp Học" giờ LUÔN hiện cho MỌI đăng ký còn REGISTERED, cả ONLINE lẫn OFFLINE (trước
    // đây chỉ hiện cho ONLINE có gán giáo trình bắt buộc — học viên lớp OFFLINE hoặc ONLINE không giáo
    // trình không có chỗ nào để bấm vào, chỉ thấy 1 dòng chữ khoá). Nội dung modal khác nhau theo
    // cls.mode (xem renderTrainingJoinClassModalBody()): ONLINE hiện danh sách tài liệu bắt buộc (nếu
    // có) để đánh dấu đã xem; OFFLINE hiện thông tin buổi học (địa điểm/thời gian/giảng viên/trạng thái)
    // + hướng dẫn quét mã QR khi buổi học đã kết thúc. Bài test gác đúng như routes/records.js
    // submit-test: ONLINE chỉ cần xem hết giáo trình bắt buộc (nếu có) là thi được NGAY, KHÔNG còn phụ
    // thuộc giờ kết thúc lớp (cls.endTime) — bỏ từ 10/2026 theo phản ánh người dùng (học xong rồi vẫn
    // phải chờ tới đúng giờ lịch mới thi được, dù không liên quan gì tới việc đã học xong hay chưa).
    // OFFLINE vẫn cần giảng viên bấm "Kết Thúc Lớp" (không đổi).
    // LỖI ĐÃ VÁ (10/2026, phản ánh người dùng) — nút "Vào Lớp Học" trước đây CHỈ hiện khi r.result còn
    // REGISTERED: ngay khi có kết quả (PASSED/FAILED, "Hoàn thành"), học viên MẤT HẲN đường vào xem lại
    // tài liệu/video đã học (dù tiến độ xem vẫn còn nguyên trong viewedDocumentIds/trainingDocumentProgress
    // — chỉ là không còn chỗ bấm vào). Tách riêng: nút VÀO XEM (đổi nhãn "Xem Lại Tài Liệu"/"Xem Lại Buổi
    // Học" khi đã có kết quả) hiện cho MỌI reg (trừ CANCELLED, vốn đã bị lọc khỏi bảng này từ đầu hàm) —
    // chỉ các dòng LIÊN QUAN TỚI BÀI TEST (thông báo chờ/khoá, nút "Vào Làm Bài Test") mới còn giới hạn
    // r.result === 'REGISTERED' (đã có kết quả thì không còn gì để thi lại). renderTrainingJoinClassModalBody()
    // vốn đã không đụng gì tới result/viewedDocumentIds (chỉ hiển thị, "Đánh dấu đã xem" tự ẩn khi
    // isViewed=true) nên mở lại modal này cho reg đã Hoàn thành chỉ để XEM, không làm đổi trạng thái gì.
    let testHTML = '';
    if (cls) {
      const done = r.result !== 'REGISTERED';
      if (mySubmission && !done) {
        // Đợt 10 — đã nộp bài rồi (bài test có câu Nghị Luận) nhưng reg.result CHƯA chuyển PASSED/FAILED
        // (chờ chấm tay, xem pendingEssay ở trên) — KHÔNG được hiện lại nút "Vào Làm Bài Test" (server dù
        // sao cũng chặn nộp lần 2, nhưng để nút đó hiện ra là gây hiểu lầm đã có thể làm lại).
        testHTML += `<div class="text-xs text-amber-600 mt-1">⏳ Đã nộp bài — ${pendingEssay ? 'kết quả sẽ có sau khi giảng viên chấm xong phần nghị luận' : 'đang cập nhật kết quả'}</div>`;
      } else if (cls.mode === 'OFFLINE') {
        testHTML += `<button data-op="openTrainingJoinClassModal" data-arg0="${r.id}" class="bg-sky-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-sky-700 mt-1 mr-1">📍 ${done ? 'Xem Lại Buổi Học' : 'Vào Lớp Học'}</button>`;
        if (!done && cls.testId != null) {
          testHTML += getTrainingClassSessionState(cls) === 'ENDED'
            ? `<div class="text-xs text-gray-400 mt-1">🧪 Quét mã QR tại lớp để làm bài</div>`
            : `<div class="text-xs text-gray-400 mt-1">🔒 Chờ giảng viên bấm "Kết Thúc Lớp" để mở bài test</div>`;
        }
      } else {
        const requiredDocIds = Array.isArray(cls.documentIds) ? cls.documentIds : [];
        const viewedIds = Array.isArray(r.viewedDocumentIds) ? r.viewedDocumentIds : [];
        const viewedCount = requiredDocIds.filter(id => viewedIds.includes(id)).length;
        const allViewed = !requiredDocIds.length || viewedCount === requiredDocIds.length;
        testHTML += `<button data-op="openTrainingJoinClassModal" data-arg0="${r.id}" class="bg-sky-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-sky-700 mt-1 mr-1">📚 ${done ? 'Xem Lại Tài Liệu' : 'Vào Lớp Học'}${requiredDocIds.length ? ` (${viewedCount}/${requiredDocIds.length})` : ''}</button>`;
        if (!done && cls.testId != null) {
          if (!allViewed) {
            testHTML += `<div class="text-xs text-amber-600 mt-1">📖 Cần xem hết tài liệu giáo trình trước khi thi</div>`;
          } else {
            testHTML += `<button data-op="askTakeTest" data-arg0="${cls.id}" class="bg-purple-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-purple-700 mt-1">📝 Vào Làm Bài Test</button>`;
          }
        }
      }
    }
    return `
      <tr class="hover:bg-gray-50">
        <td class="border p-2"><div class="font-bold text-base text-emerald-800 leading-snug">${escapeHtml(r.className || '')}</div><div class="text-xs text-gray-600">Mã lớp: ${escapeHtml(r.classCode || '')}</div>${canRetakeTraining(cls, r) ? `<div class="sm:hidden">${retakeTrainingBtn(cls, r)}</div>` : ''}</td>
        <td class="border p-2">${escapeHtml(r.category || '')}</td>
        <td class="border p-2">${escapeHtml(r.registeredAt || '')}</td>
        <td class="border p-2">${badge}</td>
        <td class="border p-2 text-center">${cancelHTML}${canRetakeTraining(cls, r) ? `<div class="hidden sm:block">${retakeTrainingBtn(cls, r)}</div>` : ''}${testHTML}</td>
      </tr>`;
  }).join('');
}

// Đợt 9 — huỷ không còn có hiệu lực ngay: học viên (không phải admin) chỉ gửi được 1 yêu cầu, chờ
// trainingManage/admin duyệt (xem cancelTrainingRegistration()/approveCancelTrainingRegistration(),
// lib/recordActions.js) — server tự phân biệt admin (huỷ ngay) hay không (tạo yêu cầu chờ), thông báo
// cho đúng theo kết quả trả về thay vì giả định trước.
function cancelTrainingRegistrationAction(regId) {
  if (!confirm('Gửi yêu cầu huỷ đăng ký lớp học này? Cần Nhân Sự phụ trách đào tạo duyệt trước khi có hiệu lực (trừ khi bạn là Admin).')) return;
  const reason = (prompt('Lý do huỷ (không bắt buộc):') || '').trim();
  callRecordAction('trainingRegistrations', regId, 'cancel', { reason }).then(result => {
    const updated = result.item;
    const idx = DB.trainingRegistrations.findIndex(x => x.id === regId);
    if (idx !== -1) DB.trainingRegistrations[idx] = updated;
    logSystemAction('INTERNAL', 'CANCEL_TRAINING_REG', `${updated.result === 'CANCELLED' ? 'Huỷ' : 'Gửi yêu cầu huỷ'} đăng ký lớp học [id ${regId}]`, 'SUCCESS');
    alert(updated.result === 'CANCELLED' ? '✅ Đã huỷ đăng ký thành công!' : '✅ Đã gửi yêu cầu huỷ, chờ Nhân Sự phụ trách đào tạo duyệt.');
    // Email "Cần phê duyệt" (đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình — trước đây CHƯA
    // có email nào cho sự kiện này) — CHỈ gửi khi thật sự còn pendingCancellation (nhánh admin huỷ NGAY,
    // không tạo yêu cầu chờ, không cần báo ai — xem cancelTrainingRegistration(), lib/recordActions.js).
    if (updated.pendingCancellation) {
      const cls = (DB.trainingClasses || []).find(c => c.id === updated.classId);
      const cancelApprovers = getFlatApproverUsernames(['trainingManage']);
      if (cancelApprovers.length) {
        notifyUsersByEmail('TRAINING', 'NOTIFY_APPROVAL_NEEDED', String(updated.id), cancelApprovers,
          `[VPDT] Yêu cầu huỷ đăng ký lớp học của ${currentUser.name} cần bạn phê duyệt`,
          buildApprovalNeededEmailBody({
            ticketType: 'Đào Tạo - Huỷ Đăng Ký', ticketNumber: String(updated.id),
            summary: `${cls?.title || '(lớp đã xoá)'}${reason ? ' — Lý do: ' + reason : ''}`,
            creatorName: currentUser.name, creatorDept: currentUser.dept, createdAt: updated.pendingCancellation.requestedAt,
            stepName: 'Duyệt huỷ đăng ký'
          }));
      }
    }
    renderTrainingMyRegs();
    renderTrainingClasses();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- VÀO LỚP HỌC (Đợt 9 — ONLINE, đánh dấu đã xem từng tài liệu giáo trình bắt buộc) ----------
let trainingJoinClassRegId = null;
function openTrainingJoinClassModal(regId) {
  trainingJoinClassRegId = regId;
  renderTrainingJoinClassModalBody();
  document.getElementById('trainingJoinClassModal').classList.remove('hidden');
}
function closeTrainingJoinClassModal() {
  document.getElementById('trainingJoinClassModal').classList.add('hidden');
}
// Cùng cách hiển thị theo docType (VIDEO nhúng Youtube/IMAGE thumbnail/DOCUMENT link tải) với
// renderTrainingDocuments() ở Kho Tài Liệu — dùng chung cho cả 2 nhánh ONLINE/OFFLINE của
// renderTrainingJoinClassModalBody() bên dưới.
function trainingDocOpenLinkHTML(d) {
  // VIDEO/PDF (mục "video/PDF phải xem hết mới tính hoàn thành") — mở qua trình xem CÓ THEO DÕI TIẾN ĐỘ
  // (viewTrainingVideoDoc()/viewTrainingPdfDoc(), tự động ghi lại + báo server) thay vì nhúng iframe
  // Youtube trực tiếp/mở file thô ở tab mới như trước — 2 nhánh này đều KHÔNG có link mở tab mới nữa
  // (bắt buộc đi qua trình xem để theo dõi được), khác IMAGE/DOCUMENT không phải PDF vẫn giữ nguyên hành
  // vi cũ (không có tín hiệu khách quan để theo dõi).
  if (d.docType === 'VIDEO') {
    return extractYoutubeVideoId(d.videoUrl)
      ? `<button type="button" data-op="viewTrainingVideoDoc" data-arg0="${d.id}" class="bg-red-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-red-700">▶️ Xem Video</button>`
      : `<span class="text-xs text-gray-400 italic">Link video không hợp lệ</span>`;
  }
  if (isPdfTrainingDoc(d)) {
    return `<button type="button" data-op="viewTrainingPdfDoc" data-arg0="${d.id}" class="bg-indigo-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-indigo-700">👁️ Xem Tài Liệu</button>`;
  }
  if (d.docType === 'IMAGE') {
    return `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(d.fileUrl)}" class="w-full max-h-40 object-contain rounded border" alt="${escapeHtml(d.title)}"></a>`;
  }
  return `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener" class="text-indigo-600 underline text-xs">⬇️ Mở tài liệu</a>`;
}

// Đợt 9.1 — modal "Vào Lớp Học" giờ dùng chung cho CẢ ONLINE lẫn OFFLINE (trước đây chỉ ONLINE có
// giáo trình bắt buộc mới có màn này). ONLINE: liệt kê giáo trình bắt buộc (nếu có) kèm nút đánh dấu đã
// xem — bắt buộc xem hết mới mở được bài test (gác ở routes/records.js submit-test). OFFLINE: hiện
// thông tin buổi học (địa điểm/thời gian/giảng viên/trạng thái) + tài liệu tham khảo (nếu có, KHÔNG bắt
// buộc đánh dấu đã xem vì gác OFFLINE là sessionState, không phải xem tài liệu) + hướng dẫn quét mã QR.
function renderTrainingJoinClassModalBody() {
  const reg = DB.trainingRegistrations.find(r => r.id === trainingJoinClassRegId);
  const cls = reg && DB.trainingClasses.find(c => c.id === reg.classId);
  const container = document.getElementById('trainingJoinClassBody');
  if (!reg || !cls) { container.innerHTML = ''; return; }
  document.getElementById('trainingJoinClassTitle').innerText = `${cls.mode === 'OFFLINE' ? '📍' : '📚'} Vào Lớp Học — ${cls.title}`;
  const docIds = Array.isArray(cls.documentIds) ? cls.documentIds : [];

  if (cls.mode === 'OFFLINE') {
    const sessionState = getTrainingClassSessionState(cls);
    const sessionBadgeCls = sessionState === 'ONGOING' ? 'bg-emerald-100 text-emerald-700' : sessionState === 'ENDED' ? 'bg-gray-200 text-gray-600' : 'bg-amber-100 text-amber-700';
    const infoHTML = `
      <div class="bg-white border rounded p-3 space-y-1 text-sm">
        <div>📍 <b>Địa điểm:</b> ${escapeHtml(cls.location || 'Chưa cập nhật')}</div>
        <div>🕒 <b>Thời gian:</b> ${escapeHtml((cls.startTime || '').replace('T', ' '))}${cls.endTime ? ` ➔ ${escapeHtml(cls.endTime.replace('T', ' '))}` : ''}</div>
        ${cls.instructor ? `<div>👤 <b>Giảng viên:</b> ${escapeHtml(cls.instructor)}</div>` : ''}
        <div><b>Trạng thái buổi học:</b> <span class="text-xs px-2 py-0.5 rounded ${sessionBadgeCls}">${TRAINING_SESSION_STATE_LABELS[sessionState]}</span></div>
      </div>`;
    const docsHTML = docIds.length
      ? `<div class="space-y-2">
          <div class="text-xs font-bold text-gray-500">📎 Tài liệu tham khảo</div>
          ${docIds.map(docId => {
            const d = DB.trainingDocuments.find(x => x.id === docId);
            if (!d) return '';
            return `<div class="bg-white border rounded p-3 space-y-2"><div class="font-bold text-sm text-gray-800">${escapeHtml(d.title)}</div>${trainingDocOpenLinkHTML(d)}</div>`;
          }).join('')}
        </div>`
      : '';
    const guideHTML = cls.testId == null
      ? ''
      : sessionState === 'ENDED'
        ? `<div class="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded p-2">🧪 Buổi học đã kết thúc — quét mã QR do giảng viên chiếu tại lớp để vào làm bài test.</div>`
        : `<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">🔒 Buổi học chưa kết thúc — giảng viên bấm "Kết Thúc Lớp" xong mới mở được bài test.</div>`;
    container.innerHTML = `<div class="space-y-3">${infoHTML}${docsHTML}${guideHTML}</div>`;
    return;
  }

  // ONLINE
  if (!docIds.length) { container.innerHTML = `<div class="text-gray-400 italic text-sm">Lớp học này không có giáo trình bắt buộc.</div>`; return; }
  const viewedIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
  container.innerHTML = docIds.map(docId => {
    const d = DB.trainingDocuments.find(x => x.id === docId);
    if (!d) return '';
    const isViewed = viewedIds.includes(docId);
    // VIDEO/PDF (tín hiệu khách quan thật — xem isAutoTrackedTrainingDoc()) giờ tự động đánh dấu "đã
    // xem" khi server nhận đủ tiến độ hoàn thành (POST trainingDocuments/:id/track-progress, xem
    // trackTrainingDocumentProgress()) — KHÔNG còn nút bấm tay cho 2 loại này (mất tác dụng "phải thật sự
    // xem hết" nếu vẫn có nút bấm tắt). IMAGE/tài liệu không phải PDF vẫn giữ nguyên cú click thủ công.
    const autoTracked = isAutoTrackedTrainingDoc(d);
    let statusHTML;
    if (isViewed) {
      statusHTML = '';
    } else if (autoTracked) {
      // LỖI ĐÃ VÁ (10/2026, phản ánh người dùng "xem xong video/PDF vẫn không thấy Đã xem" — không phân
      // biệt gì theo quyền admin/user thường, cùng 1 ngưỡng cho mọi người): trước đây chỉ hiện gợi ý mơ
      // hồ "sẽ tự động đánh dấu khi xem đủ ~95%", không có số liệu thật nên không ai tự biết đang thiếu
      // bao nhiêu (VD durationSeconds nhập tay sai lúc thêm video khiến xem hết 100% thật vẫn không đủ
      // 95% của con số sai, hoặc đóng trình xem PDF quá nhanh khiến vài trang cuối chưa kịp gửi tiến độ
      // debounce ~1.2s). Đọc DB.trainingDocumentProgress (đã tải cùng lúc viewTrainingVideoDoc()/
      // viewTrainingPdfDoc() ghi tiến độ) để hiện đúng số liệu THẬT đã ghi nhận, thay cho câu mơ hồ.
      const progress = (DB.trainingDocumentProgress || []).find(p => p.docId === docId && p.username === currentUser.username);
      if (d.docType === 'VIDEO') {
        const furthest = Math.floor(progress?.furthestSeconds || 0);
        const duration = Math.floor(progress?.durationSeconds || d.durationSeconds || 0);
        const pct = duration > 0 ? Math.floor((furthest / duration) * 100) : 0;
        statusHTML = duration > 0
          ? `<div class="text-[11px] text-gray-400 italic">📊 Đã xem ${furthest}/${duration} giây (~${pct}%) — cần đạt ≥95% mới tự động đánh dấu đã xem.</div>`
          : `<div class="text-[11px] text-gray-400 italic">📊 Sẽ tự động đánh dấu đã xem khi bạn xem đủ ~95% thời lượng video.</div>`;
      } else {
        const viewedCount = Array.isArray(progress?.viewedPages) ? new Set(progress.viewedPages).size : 0;
        const pageCount = Number(progress?.pageCount || d.pageCount || 0);
        const pct = pageCount > 0 ? Math.floor((viewedCount / pageCount) * 100) : 0;
        statusHTML = pageCount > 0
          ? `<div class="text-[11px] text-gray-400 italic">📊 Đã xem ${viewedCount}/${pageCount} trang (~${pct}%) — cần đạt ≥95% mới tự động đánh dấu đã xem.</div>`
          : `<div class="text-[11px] text-gray-400 italic">📊 Sẽ tự động đánh dấu đã xem khi bạn cuộn xem hết mọi trang tài liệu.</div>`;
      }
    } else {
      statusHTML = `<button data-op="markTrainingDocumentViewedAction" data-arg0="${docId}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700">Đánh dấu đã xem</button>`;
    }
    return `
      <div class="bg-white border rounded p-3 space-y-2">
        <div class="flex justify-between items-start gap-2">
          <div class="font-bold text-sm text-gray-800">${escapeHtml(d.title)}</div>
          ${isViewed ? `<span class="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold flex-shrink-0">✅ Đã xem</span>` : ''}
        </div>
        ${trainingDocOpenLinkHTML(d)}
        ${statusHTML}
      </div>`;
  }).join('');
}
async function markTrainingDocumentViewedAction(documentId) {
  const regId = trainingJoinClassRegId;
  let updated;
  try {
    const res = await callRecordAction('trainingRegistrations', regId, 'mark-document-viewed', { documentId });
    updated = res.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingRegistrations.findIndex(x => x.id === regId);
  if (idx !== -1) DB.trainingRegistrations[idx] = updated;
  renderTrainingJoinClassModalBody();
  renderTrainingMyRegs();
}

// ---------- LÀM BÀI TEST (đếm ngược theo từng câu, không cho quay lại câu trước) ----------
let ttTakeClassId = null;
let ttTakeAttempt = 1; // đang làm lần thứ mấy
let ttTakeQuestions = [];
let ttTakeAnswers = {}; // questionId -> [selectedOptionIds]
let ttTakeIndex = 0;
let ttTakeSecondsPerQuestion = 120;
let ttTakeSecondsLeft = 0;
let ttTakeTimerHandle = null;
// Đồng hồ đếm ngược TỔNG CẢ BÀI (11/2026, theo yêu cầu người dùng "set thời gian làm bài, vào bài sẽ tự
// đếm ngược") — CỘNG THÊM, tách biệt hoàn toàn khỏi đồng hồ theo-từng-câu ở trên (ttTakeSecondsPerQuestion,
// cấu hình ở Lớp Học, giữ nguyên 100%). Chỉ chạy khi test.timeLimitMinutes > 0, xem openTakeTestModal().
let ttTakeOverallSecondsLeft = 0;
let ttTakeOverallTimerHandle = null;
// 2 hàm THUẦN tách riêng khỏi setInterval thật — test được trực tiếp (xem
// tests/test-training-test-overall-timer.js), cùng tinh thần clampYoutubePlaybackRate()/
// computeYoutubeSeekSnapback() ở phần Video Đào Tạo.
function computeOverallTimerTick(secondsLeft) {
  return Math.max(0, secondsLeft - 1);
}
function isOverallTimeUp(secondsLeft) {
  return secondsLeft <= 0;
}

// Đảo câu hỏi + đáp án (Đợt 4) — trả về 1 BẢN SAO đã xáo trộn thứ tự phần tử (Fisher-Yates), KHÔNG bao
// giờ sửa mảng gốc truyền vào (test.questions/q.options vẫn nguyên vẹn thứ tự lưu ở DB.trainingTests).
function shuffleArrayCopy(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Làm lại bài test (v33.88): không đạt thì làm lại được đến khi đạt.
const trainingAttemptNo = (s) => (s ? s.attempt || (s.attempts || []).length + 1 : 0);
const myTrainingSubmission = (classId) => (DB.trainingTestSubmissions || []).find(s => s.classId === classId && s.username === currentUser.username);
function canRetakeTraining(cls, reg) { const s = cls && myTrainingSubmission(cls.id); return !!(s && cls.testId != null && reg?.result === 'FAILED' && s.gradingStatus !== 'PENDING_ESSAY_GRADING'); }
const retakeTrainingBtn = (cls, reg) => (canRetakeTraining(cls, reg) ? `<button data-op="askTakeTest" data-arg0="${cls.id}" class="bg-purple-700 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-purple-800 mt-1 whitespace-nowrap">📝 Làm Lại Bài Test</button>` : '');
// Bài đã chấm mà đăng ký chưa có kết quả đó (mất kết nối giữa chừng): nhờ máy chủ ghi bù, mỗi bài hỏi một lần.
const trainingFixAsked = new Set();
function fixTrainingResult(reg, sub) {
  const no = trainingAttemptNo(sub), key = `${sub?.id}:${no}`;
  if (!sub || reg.gradedManually || !['REGISTERED', 'FAILED'].includes(reg.result) || sub.gradingStatus === 'PENDING_ESSAY_GRADING' || (reg.result === 'REGISTERED' ? 0 : reg.resultAttempt ?? 1) >= no || trainingFixAsked.has(key)) return;
  trainingFixAsked.add(key); callRecordAction('trainingClasses', reg.classId, 'start-test', { fixOnly: true }).then(({ item }) => { const i = DB.trainingRegistrations.findIndex(r => r.id === item?.id); if (i !== -1) { DB.trainingRegistrations[i] = item; renderTrainingMyRegs(); } }).catch(err => console.warn('Chưa ghi bù được kết quả bài test:', err.message));
}
// Điểm từng lần, cho người quản lý lớp và học viên. Trống khi mới làm một lần.
function trainingAttemptsText(classId, username) {
  const s = (DB.trainingTestSubmissions || []).find(x => x.classId === classId && x.username === username); if (!s?.attempts?.length) return '';
  return [...s.attempts, { no: trainingAttemptNo(s), percentage: s.percentage, submittedAt: s.submittedAt }].map(a => `Lần ${a.no}: ${a.percentage == null ? 'chờ chấm' : `${a.percentage} điểm`} (${a.submittedAt})`).join('\n');
}
// Bước hỏi đúng người trước khi mở bài (v33.83): mọi đường mở bài đều qua đây, bấm "Đúng là tôi" mới gọi openTakeTestModal() và tính giờ.
let ttAsk = null; // { classId, username, fromLink: mở từ mã QR hoặc đường dẫn, back: nơi đang bấm }
function askTakeTest(classId, fromLink = false) {
  const cls = DB.trainingClasses.find(c => c.id === Number(classId)), test = cls && DB.trainingTests.find(t => t.id === cls.testId), u = currentUser;
  if (!test?.questions?.length) return openTakeTestModal(Number(classId)); // chưa gán bài hoặc bài trống: hàm đó tự báo lý do
  // Báo ngay thay vì để làm hết bài rồi mới bị từ chối lúc nộp.
  const last = myTrainingSubmission(cls.id), mine = (DB.trainingRegistrations || []).find(r => r.classId === cls.id && r.creator === u.username && r.result !== 'CANCELLED');
  if (last && mine && !canRetakeTraining(cls, mine)) return alert(mine.result === 'PASSED' ? `Bạn đã đạt bài test của lớp "${cls.title}" nên không cần làm lại.` : `Bạn đã nộp bài test của lớp "${cls.title}", đang chờ kết quả.`);
  if (!(DB.trainingRegistrations || []).some(r => r.classId === cls.id && r.creator === u.username && r.result !== 'CANCELLED')) return alert(`${u.name || u.username} chưa đăng ký lớp "${cls.title}" nên chưa làm bài test được. Nếu vừa được thêm vào lớp, vui lòng tải lại trang.`);
  const ask = ttAsk = { classId: cls.id, username: u.username, fromLink: fromLink === true, back: document.activeElement }, row = (label, value) => (value ? `<div class="flex gap-2"><span class="w-28 shrink-0 text-gray-600">${label}</span><b>${escapeHtml(String(value))}</b></div>` : '');
  const draw = (code) => { document.getElementById('ttAskInfo').innerHTML = row('Mã NV', code) + row('Tài khoản', code && code.toLowerCase() === u.username.toLowerCase() ? '' : u.username) + row('Phòng ban', u.dept) + row('Lớp học', cls.title) + row('Bài test', `${test.title} (${test.questions.length} câu${test.timeLimitMinutes > 0 ? `, ${test.timeLimitMinutes} phút` : ''})`) + row('Lần làm', last ? `Lần ${trainingAttemptNo(last) + 1} (lần trước ${last.percentage} điểm, không đạt)` : ''); };
  document.getElementById('ttAskTitle').textContent = `Bạn có phải ${u.name || u.username} không?`; draw('');
  closeTrainingJoinClassModal(); // học xong thì cửa sổ Vào Lớp Học còn mở, che mất hộp này
  const box = document.getElementById('ttAskBox'); box.onkeydown = onTakeTestAskKey; document.getElementById('trainingTestAskModal').classList.remove('hidden'); box.focus({ preventScroll: true }); // không đặt vào nút: đang bấm phím cách dừng video thì không lỡ tay bắt đầu bài
  fetch('/api/records/trainingClasses/all/my-code').then(r => (r.ok ? r.json() : null)).then(d => { if (d?.employeeCode && ttAsk === ask) draw(d.employeeCode); }).catch(() => {}); // không lấy được mã thì vẫn còn tên và tài khoản
}
function onTakeTestAskKey(e) {
  if (e.key === 'Escape') { e.stopPropagation(); return closeTakeTestAsk(); }
  if (e.key !== 'Tab') return;
  const l = [...e.currentTarget.querySelectorAll('button')], at = l.indexOf(document.activeElement), next = at < 0 ? (e.shiftKey ? l.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + l.length) % l.length;
  e.preventDefault(); l[next].focus(); // giữ phím Tab trong hộp
}
function closeTakeTestAsk() { const back = ttAsk?.back; ttAsk = null; document.getElementById('trainingTestAskModal').classList.add('hidden'); if (back?.isConnected && back.offsetParent) back.focus({ preventScroll: true }); }
function confirmTakeTest() { const ask = ttAsk; closeTakeTestAsk(); if (ask && ask.username === currentUser?.username) openTakeTestModal(ask.classId); }
function leaveTakeTest() {
  const ask = ttAsk; closeTakeTestAsk();
  if (ask?.fromLink) history.replaceState(null, '', `${location.pathname}?takeTest=${ask.classId}`); // đăng nhập đúng người xong thì vào thẳng lớp này, khỏi quét lại mã QR
  logout();
}

// Dòng đầu bài: đang làm bài với tên ai (v33.82). Bài ghi cho tài khoản đang đăng nhập nên phải thấy trước khi làm.
function showTakeTestPerson(employeeCode) {
  const u = currentUser, same = employeeCode && employeeCode.toLowerCase() === u.username.toLowerCase(), who = [employeeCode ? `mã NV <b>${escapeHtml(employeeCode)}</b>` : '', same ? '' : `tài khoản <b>${escapeHtml(u.username)}</b>`, escapeHtml(u.dept || '')].filter(Boolean).join(', ');
  document.getElementById('ttTakePerson').innerHTML = `Bạn đang làm bài với tên <b>${escapeHtml(u.name || u.username)}</b>, ${who}. Không phải bạn thì bấm <b>Thoát</b>.`;
}
function openTakeTestModal(classId) {
  const cls = DB.trainingClasses.find(c => c.id === classId);
  if (!cls || cls.testId == null) return alert('Lớp học này chưa được gán bài test.');
  const test = DB.trainingTests.find(t => t.id === cls.testId);
  if (!test || !Array.isArray(test.questions) || !test.questions.length) return alert('Không tìm thấy nội dung bài test.');
  // Báo server mốc BẮT ĐẦU làm bài (POST .../start-test, server chỉ ghi LẦN ĐẦU) để lúc nộp còn đối
  // chiếu được thời gian làm thật — đồng hồ đếm ngược bên dưới thuần client, tự nó không chứng minh
  // được gì (xem evaluateTrainingTestTiming() ở lib/recordActions.js). CỐ Ý không await: hàm này vẫn
  // phải là hàm ĐỒNG BỘ (mở đề ra ngay, không bắt học viên chờ 1 lượt mạng) và lỗi ở đây KHÔNG được
  // chặn người đang làm bài — mất dấu thời gian còn hơn chặn oan.
  const who = currentUser?.username; showTakeTestPerson('');
  callRecordAction('trainingClasses', classId, 'start-test', {})
    .then(started => {
      if (started.employeeCode && ttTakeClassId === classId && currentUser?.username === who) showTakeTestPerson(started.employeeCode);
      const rIdx = DB.trainingRegistrations.findIndex(r => r.id === started.item?.id);
      if (rIdx !== -1) DB.trainingRegistrations[rIdx] = started.item;
      if (started.item?.result === 'PASSED' && ttTakeClassId === classId && currentUser?.username === who) { closeTakeTestNow(); renderTrainingMyRegs(); alert('✅ Bạn đã đạt bài test này nên không cần làm lại.'); }
    })
    .catch(err => console.warn('Không ghi được mốc bắt đầu bài test:', err.message));
  clearInterval(ttTakeTimerHandle);
  ttTakeClassId = classId; ttTakeAttempt = trainingAttemptNo(myTrainingSubmission(classId)) + 1;
  // Đảo cả thứ tự câu hỏi lẫn thứ tự đáp án trong từng câu — mỗi lượt mở modal (kể cả làm lại) xáo trộn
  // lại từ đầu, dùng ĐÚNG bản sao (test.questions ở DB.trainingTests không bị đụng tới). Vẫn giữ nguyên
  // id thật của câu hỏi/đáp án nên bài nộp (ttTakeSubmit() gửi theo q.id/o.id) và chấm điểm
  // (gradeTrainingTestSubmission(), so sánh theo id dạng tập hợp, không theo thứ tự) hoàn toàn không bị
  // ảnh hưởng.
  ttTakeQuestions = shuffleArrayCopy(test.questions).map(q => Object.assign({}, q, { options: shuffleArrayCopy(q.options) }));
  ttTakeAnswers = {};
  ttTakeIndex = 0;
  ttTakeSecondsPerQuestion = cls.testSecondsPerQuestion > 0 ? cls.testSecondsPerQuestion : 120;
  document.getElementById('ttTakeModalTitle').innerText = `🧪 ${test.title}`;
  document.getElementById('ttTakeModalSubtitle').innerText = `Lớp: ${cls.title}`;
  document.getElementById('trainingTakeTestModal').classList.remove('hidden');

  // Đồng hồ TỔNG (tuỳ chọn, xem chú thích ttTakeOverallSecondsLeft ở trên) — chỉ khởi động khi bài test
  // có đặt timeLimitMinutes > 0, ẩn hẳn khối hiển thị + KHÔNG chạy interval nào nếu không đặt (hành vi
  // y hệt trước đây cho mọi bài test chưa cấu hình field mới này).
  clearInterval(ttTakeOverallTimerHandle);
  ttTakeOverallTimerHandle = null; // clearInterval() không tự đưa biến về null — phải gán tay, không để
  // sót "handle ma" từ lượt mở modal TRƯỚC còn sống trong biến (test-training-test-timelimit.js bắt được).
  const overallWrap = document.getElementById('ttTakeOverallTimerWrap');
  if (test.timeLimitMinutes > 0) {
    ttTakeOverallSecondsLeft = test.timeLimitMinutes * 60;
    overallWrap.classList.remove('hidden');
    ttTakeUpdateOverallTimerDisplay();
    ttTakeOverallTimerHandle = setInterval(() => {
      ttTakeOverallSecondsLeft = computeOverallTimerTick(ttTakeOverallSecondsLeft);
      ttTakeUpdateOverallTimerDisplay();
      if (isOverallTimeUp(ttTakeOverallSecondsLeft)) {
        clearInterval(ttTakeOverallTimerHandle);
        ttTakeOverallTimerHandle = null;
        clearInterval(ttTakeTimerHandle);
        ttTakeSubmit();
      }
    }, 1000);
  } else {
    overallWrap.classList.add('hidden');
  }

  ttTakeRenderQuestion();
}

function ttTakeUpdateOverallTimerDisplay() {
  const secs = Math.max(0, ttTakeOverallSecondsLeft);
  const h = Math.floor(secs / 3600);
  const m = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
  const s = String(secs % 60).padStart(2, '0');
  const el = document.getElementById('ttTakeOverallTimer');
  if (el) el.innerText = h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

// Đóng bài đang mở, không hỏi.
function closeTakeTestNow() { clearInterval(ttTakeTimerHandle); clearInterval(ttTakeOverallTimerHandle); document.getElementById('trainingTakeTestModal').classList.add('hidden'); }
function ttTakeExit() {
  if (!confirm('Thoát khỏi bài test? Câu trả lời chưa nộp sẽ không được lưu — bạn có thể vào làm lại từ đầu.')) return;
  clearInterval(ttTakeTimerHandle);
  clearInterval(ttTakeOverallTimerHandle);
  ttTakeOverallTimerHandle = null;
  document.getElementById('trainingTakeTestModal').classList.add('hidden');
}

function ttTakeRenderQuestion() {
  const q = ttTakeQuestions[ttTakeIndex];
  const total = ttTakeQuestions.length;
  // Đợt 10 — gợi ý "có thể chọn nhiều đáp án" áp dụng CẢ cho IMAGE_DRAG_DROP (ngữ nghĩa chấm điểm giống
  // MULTI, xem gradeTrainingTestSubmission()), ESSAY không có gợi ý này (không có đáp án lựa chọn nào).
  const multiHint = (q.type === 'MULTI' || q.type === 'IMAGE_DRAG_DROP') ? ' — có thể chọn nhiều đáp án'
    : q.type === 'ESSAY' ? ' — câu hỏi nghị luận, tự viết câu trả lời' : '';
  document.getElementById('ttTakeQuestionCounter').innerText = `Câu ${ttTakeIndex + 1} / ${total}${multiHint}`;
  document.getElementById('ttTakeQuestionText').innerText = q.text;
  // Ảnh minh hoạ câu hỏi (tuỳ chọn) — không đổi layout của câu hỏi không có ảnh (wrap ẩn hẳn, không
  // chiếm chỗ) khi q.imageUrl rỗng.
  const imgWrap = document.getElementById('ttTakeQuestionImageWrap');
  if (imgWrap) {
    if (q.imageUrl) {
      imgWrap.innerHTML = `<img src="${escapeHtml(q.imageUrl)}" class="max-w-full max-h-64 object-contain rounded border mx-auto" alt="Ảnh minh hoạ câu hỏi">`;
      imgWrap.classList.remove('hidden');
    } else {
      imgWrap.innerHTML = '';
      imgWrap.classList.add('hidden');
    }
  }
  document.getElementById('ttTakeProgressBar').style.width = `${Math.round((ttTakeIndex / total) * 100)}%`;

  if (q.type === 'ESSAY') {
    ttTakeRenderEssayAnswer(q);
  } else if (q.type === 'IMAGE_DRAG_DROP') {
    ttTakeRenderImageDragDropAnswer(q);
  } else {
    const selected = ttTakeAnswers[q.id] || [];
    const inputType = q.type === 'MULTI' ? 'checkbox' : 'radio';
    document.getElementById('ttTakeOptionsContainer').innerHTML = q.options.map(o => `
      <label class="flex items-center gap-2 border rounded p-2 hover:bg-gray-50 cursor-pointer">
        <input type="${inputType}" name="ttTakeOpt" value="${o.id}" ${selected.includes(o.id) ? 'checked' : ''} data-op-change="ttTakeToggleOptionFromCheckbox" data-arg0="${o.id}" data-arg-el="1">
        <span class="text-sm">${escapeHtml(o.text)}</span>
      </label>`).join('');
  }
  document.getElementById('ttTakeNextBtn').innerText = ttTakeIndex === total - 1 ? '✅ Nộp Bài' : 'Câu Tiếp Theo →';

  ttTakeSecondsLeft = ttTakeSecondsPerQuestion;
  ttTakeUpdateTimerDisplay();
  clearInterval(ttTakeTimerHandle);
  ttTakeTimerHandle = setInterval(() => {
    ttTakeSecondsLeft--;
    ttTakeUpdateTimerDisplay();
    if (ttTakeSecondsLeft <= 0) { clearInterval(ttTakeTimerHandle); ttTakeGoNext(); }
  }, 1000);
}

function ttTakeUpdateTimerDisplay() {
  const secs = Math.max(0, ttTakeSecondsLeft);
  const m = String(Math.floor(secs / 60)).padStart(2, '0');
  const s = String(secs % 60).padStart(2, '0');
  const el = document.getElementById('ttTakeTimer');
  el.innerText = `${m}:${s}`;
  el.className = 'text-2xl font-bold tabular-nums ' + (secs <= 10 ? 'text-red-600' : 'text-indigo-600');
}

function ttTakeSelectOption(optId, checked) {
  const q = ttTakeQuestions[ttTakeIndex];
  const cur = ttTakeAnswers[q.id] || [];
  ttTakeAnswers[q.id] = q.type === 'MULTI' ? (checked ? [...new Set([...cur, optId])] : cur.filter(id => id !== optId)) : [optId];
}
// CSP: onchange checkbox chỉ truyền được phần tử qua data-arg-el (không có slot "this.checked" —
// xem cspReadArgSlot), nên tách riêng wrapper đọc .checked từ phần tử rồi mới gọi hàm lõi ở trên
// (hàm lõi giữ nguyên chữ ký cũ nhận thẳng boolean — tests gọi trực tiếp hàm lõi này).
function ttTakeToggleOptionFromCheckbox(optId, checkboxEl) {
  ttTakeSelectOption(optId, checkboxEl.checked);
}

// ---------- ESSAY (nghị luận, Đợt 10) — textarea tự viết, KHÔNG có đáp án lựa chọn ----------
// ttTakeAnswers[q.id] cho loại này là { essayText } (khác mảng [optionId] của mọi loại khác) — thống
// nhất ở CHỖ ttTakeSubmit() phân biệt theo q.type khi gom payload gửi lên (xem hàm đó).
function ttTakeRenderEssayAnswer(q) {
  const val = (ttTakeAnswers[q.id] && ttTakeAnswers[q.id].essayText) || '';
  document.getElementById('ttTakeOptionsContainer').innerHTML = `
    <textarea rows="7" placeholder="Nhập câu trả lời của bạn..." data-op-input="ttTakeSetEssayText" data-arg-value="0" class="w-full border rounded p-2 text-sm">${escapeHtml(val)}</textarea>`;
}
function ttTakeSetEssayText(value) {
  const q = ttTakeQuestions[ttTakeIndex];
  ttTakeAnswers[q.id] = { essayText: value };
}

// ---------- IMAGE_DRAG_DROP (kéo thả hình, Đợt 10) ----------
// Dùng HTML5 Drag-and-Drop API thuần (mirror module-baocaodinhky-trinhchieu.js — draggable=true +
// dragstart/dragover/dragleave/drop, KHÔNG thư viện ngoài) NHƯNG BẮT BUỘC có đường BẤM/CHẠM tương đương
// (native DnD KHÔNG hoạt động trên trình duyệt di động — học viên có thể làm bài bằng điện thoại) — cả 2
// đường (kéo-thả VÀ bấm chọn) đều gọi CHUNG 1 hàm lõi (ttTakeToggleImageDragOption()), cùng ghi vào
// ttTakeAnswers[q.id] (mảng optionId, ĐÚNG khuôn selectedOptionIds như MULTI/SINGLE) — server chấm điểm
// (gradeTrainingTestSubmission()) không cần biết/quan tâm câu trả lời đến từ đường nào.
function ttTakeRenderImageDragDropAnswer(q) {
  const container = document.getElementById('ttTakeOptionsContainer');
  const selected = new Set(ttTakeAnswers[q.id] || []);
  container.innerHTML = `
    <p class="text-[11px] text-gray-400 mb-2">🖐️ Kéo ảnh đáp án đúng vào khung bên dưới — hoặc chỉ cần BẤM vào ảnh để chọn/bỏ chọn (dùng được cả trên điện thoại).</p>
    <div id="ttTakeDragPool" class="grid grid-cols-3 gap-2 mb-3"></div>
    <div id="ttTakeDragDropZone" class="border-2 border-dashed border-indigo-300 rounded p-3 min-h-[70px] bg-indigo-50">
      <p class="text-[11px] font-semibold text-indigo-700 mb-1">Đáp án đã chọn:</p>
      <div id="ttTakeDragSelectedTray" class="flex flex-wrap gap-2"></div>
    </div>`;
  const pool = document.getElementById('ttTakeDragPool');
  const dropZone = document.getElementById('ttTakeDragDropZone');

  q.options.forEach(o => {
    const card = document.createElement('div');
    card.className = 'border rounded p-1 text-center bg-white cursor-pointer select-none' + (selected.has(o.id) ? ' ring-2 ring-emerald-500' : ' hover:ring-2 hover:ring-indigo-300');
    card.draggable = true;
    const img = document.createElement('img');
    img.src = o.imageUrl;
    img.alt = o.text || 'Đáp án';
    img.className = 'max-h-20 max-w-full object-contain mx-auto pointer-events-none';
    card.appendChild(img);
    if (o.text) {
      const cap = document.createElement('div');
      cap.className = 'text-[10px] text-gray-500 mt-0.5';
      cap.textContent = o.text;
      card.appendChild(cap);
    }
    card.addEventListener('click', () => ttTakeToggleImageDragOption(o.id));
    card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(o.id)); });
    pool.appendChild(card);
  });

  dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('bg-indigo-100'); });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('bg-indigo-100'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('bg-indigo-100');
    const optId = Number(e.dataTransfer.getData('text/plain'));
    if (Number.isFinite(optId)) ttTakeToggleImageDragOption(optId, true /* add-only — kéo-thả LẠI 1 ảnh đã chọn không bỏ chọn nó */);
  });

  const tray = document.getElementById('ttTakeDragSelectedTray');
  const chosen = q.options.filter(o => selected.has(o.id));
  if (!chosen.length) {
    tray.innerHTML = `<span class="text-[11px] text-gray-400 italic">Chưa chọn đáp án nào</span>`;
  } else {
    tray.innerHTML = '';
    chosen.forEach(o => {
      const chip = document.createElement('span');
      chip.className = 'inline-flex items-center gap-1 bg-emerald-50 border border-emerald-300 rounded-full pl-1 pr-2 py-0.5 text-[11px] cursor-pointer';
      chip.title = 'Bấm để bỏ chọn';
      const img = document.createElement('img');
      img.src = o.imageUrl;
      img.className = 'h-6 w-6 object-cover rounded-full';
      chip.appendChild(img);
      chip.appendChild(document.createTextNode(o.text || `Đáp án ${o.id}`));
      chip.addEventListener('click', () => ttTakeToggleImageDragOption(o.id));
      tray.appendChild(chip);
    });
  }
}
// addOnly=true (kéo-thả vào khung) chỉ THÊM vào lựa chọn, không bỏ chọn — bấm (click) trên ảnh (addOnly
// mặc định undefined) mới toggle qua-lại, khớp đúng tinh thần "kéo vào = chọn, bấm lại (trên thẻ đã chọn
// trong khay) = bỏ chọn" thay vì kéo nhầm 2 lần lại tự bỏ chọn mất đáp án vừa chọn.
function ttTakeToggleImageDragOption(optId, addOnly) {
  const q = ttTakeQuestions[ttTakeIndex];
  const cur = new Set(ttTakeAnswers[q.id] || []);
  if (addOnly) cur.add(optId);
  else if (cur.has(optId)) cur.delete(optId);
  else cur.add(optId);
  ttTakeAnswers[q.id] = [...cur];
  ttTakeRenderImageDragDropAnswer(q);
}

async function ttTakeGoNext() {
  clearInterval(ttTakeTimerHandle);
  if (ttTakeIndex < ttTakeQuestions.length - 1) {
    ttTakeIndex++;
    ttTakeRenderQuestion();
  } else {
    await ttTakeSubmit();
  }
}

// Thông báo sau khi nộp bài: ghi rõ bài thuộc về ai, theo bản ghi máy chủ vừa lưu (v33.79).
function ttTakeSubmittedText(sub, employeeCode) {
  const same = employeeCode && employeeCode.toLowerCase() === sub.username.toLowerCase(), ids = `${employeeCode ? `\nMã NV: ${employeeCode}` : ''}${same ? '' : `\nTài khoản: ${sub.username}`}`;
  const who = `Nhân viên: ${sub.name || sub.username}${ids}\nPhòng ban/Siêu thị: ${sub.dept || '(chưa có)'}\nLớp học: ${sub.className}\nNộp lúc: ${sub.submittedAt}`;
  // Đợt 10 — bài có câu Nghị Luận chưa chấm: Đạt/Không Đạt CHƯA CÓ, không được báo như đã có kết quả.
  const result = sub.gradingStatus === 'PENDING_ESSAY_GRADING'
    ? '⏳ Đang chờ chấm câu nghị luận — kết quả Đạt/Không Đạt sẽ có sau khi giảng viên chấm xong phần này.'
    : `Điểm: ${sub.score}/${sub.totalPoints} (${sub.percentage}%)\nKết quả: ${sub.passed ? 'ĐẠT' : 'KHÔNG ĐẠT'}${sub.passed ? '' : '\n\nBạn có thể làm lại đến khi đạt: vào Đăng Ký Của Tôi, bấm Làm Lại Bài Test.'}`;
  return `✅ Đã nộp bài!\n\n${who}\n\n${result}`;
}
async function ttTakeSubmit() {
  // Đợt 10 — ESSAY gửi { questionId, essayText } thay vì { questionId, selectedOptionIds } (server phân
  // biệt theo ĐÚNG q.type đã lưu của test, xem gradeTrainingTestSubmission()/lib/recordActions.js).
  const answers = ttTakeQuestions.map(q => q.type === 'ESSAY'
    ? { questionId: q.id, essayText: (ttTakeAnswers[q.id] && ttTakeAnswers[q.id].essayText) || '' }
    : { questionId: q.id, selectedOptionIds: ttTakeAnswers[q.id] || [] });
  let result;
  try {
    result = await callRecordAction('trainingClasses', ttTakeClassId, 'submit-test', { answers, attempt: ttTakeAttempt });
  } catch (err) {
    document.getElementById('trainingTakeTestModal').classList.add('hidden');
    return alert(`⛔ ${err.message}`);
  }
  document.getElementById('trainingTakeTestModal').classList.add('hidden');
  const idx = DB.trainingRegistrations.findIndex(r => r.id === result.registration.id);
  if (idx !== -1) DB.trainingRegistrations[idx] = result.registration;
  else DB.trainingRegistrations.unshift(result.registration);
  logSystemAction('INTERNAL', 'SUBMIT_TRAINING_TEST', `Nộp bài test lớp [${result.registration.classCode}]`, 'SUCCESS', result.registration.classCode);
  const sub = result.submission;
  DB.trainingTestSubmissions = DB.trainingTestSubmissions || [];
  const subIdx = DB.trainingTestSubmissions.findIndex(s => s.id === sub.id);
  if (subIdx !== -1) DB.trainingTestSubmissions[subIdx] = sub; else DB.trainingTestSubmissions.push(sub);
  alert(ttTakeSubmittedText(sub, result.employeeCode));
  renderTrainingMyRegs();
  renderTrainingClasses();
}

// ---------- KHO TÀI LIỆU ----------
// Loại tài liệu (docType, Đợt 4) — toggle ô Tệp/Video theo lựa chọn, đổi luôn accept/nhãn ô Tệp cho
// IMAGE (chỉ ảnh) khác DOCUMENT (pdf/docx/xlsx như cũ).
function onTrainingDocTypeChange() {
  const type = document.getElementById('tdDocType').value;
  const fileField = document.getElementById('tdFileField');
  const videoField = document.getElementById('tdVideoField');
  const videoDurationField = document.getElementById('tdVideoDurationField');
  const fileInput = document.getElementById('tdFile');
  const videoInput = document.getElementById('tdVideoUrl');
  const videoDurationInput = document.getElementById('tdVideoDuration');
  const fileLabel = document.getElementById('tdFileLabel');
  if (type === 'VIDEO') {
    fileField.classList.add('hidden'); videoField.classList.remove('hidden'); videoDurationField.classList.remove('hidden');
    fileInput.required = false; videoInput.required = true; videoDurationInput.required = true;
  } else {
    videoDurationField.classList.add('hidden'); videoDurationInput.required = false;
    fileField.classList.remove('hidden'); videoField.classList.add('hidden');
    fileInput.required = true; videoInput.required = false;
    fileInput.accept = type === 'IMAGE' ? '.jpg,.jpeg,.png,.webp' : '.pdf,.docx,.xlsx';
    fileLabel.innerText = type === 'IMAGE' ? 'Ảnh Tài Liệu' : 'Tệp Tài Liệu';
  }
}

async function submitTrainingDocument(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền thêm tài liệu vào kho!');
  const category = document.getElementById('tdCategory').value;
  if (!category) return alert('Vui lòng chọn Loại Đào Tạo (thêm ở Quản Trị &gt; Quản Lý Danh Mục nếu chưa có)!');
  const docType = document.getElementById('tdDocType').value;
  let customData;
  try {
    customData = await collectDynamicFieldsData('TRAINING_DOC');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const isEdit = editingTrainingDocumentId != null;
  const payload = {
    category,
    title: document.getElementById('tdTitle').value.trim(),
    description: document.getElementById('tdDescription').value.trim(),
    mandatory: document.getElementById('tdMandatory').checked,
    courseId: document.getElementById('tdCourseId').value,
    customData
  };
  if (!isEdit) { payload.code = `TL-DT-${Date.now()}`; payload.docType = docType; payload.createdAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); }
  if (docType === 'VIDEO') {
    // VIDEO (Đợt 4) — nhúng Youtube qua link thay vì tải file, không gọi /api/upload. Link+thời lượng
    // VẪN sửa được khi Sửa (khác fileUrl/docType, xem editTrainingDocument() ở lib/recordActions.js).
    const videoUrl = document.getElementById('tdVideoUrl').value.trim();
    if (!videoUrl) return alert('Vui lòng nhập link video Youtube!');
    payload.videoUrl = videoUrl;
    // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, #7) — thời lượng THẬT do người quản lý đào tạo nhập
    // tay (không phải máy đo), lưu server làm mẫu số chuẩn cho track-progress, xem createValidation.js.
    const durationSeconds = Number(document.getElementById('tdVideoDuration').value);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return alert('Vui lòng nhập thời lượng video (giây) hợp lệ!');
    payload.durationSeconds = Math.floor(durationSeconds);
  } else if (!isEdit || tdReplacingFile) {
    // Tệp (DOCUMENT/IMAGE) CHỈ tải lên lúc TẠO MỚI hoặc khi đang "🔄 Thay Thế Tệp" (12/2026, tdReplacingFile
    // === true — xem confirmReplaceTrainingDocumentFile()) — Sửa thường (không thay thế) ô Tệp vẫn ẩn hẳn
    // (xem editTrainingDocument()), fileUrl/fileName/fileType giữ nguyên, KHÔNG gửi lại trong payload edit.
    const file = document.getElementById('tdFile').files[0];
    if (!file) return alert(docType === 'IMAGE' ? 'Vui lòng chọn ảnh cần tải lên!' : 'Vui lòng chọn tệp tài liệu!');
    if (isEdit) payload.replaceFile = true;
    let uploaded;
    // moduleKey 'internalImage' khi docType==='IMAGE' (LỖI ĐÃ VÁ — trước đây dùng chung 'internal' với
    // tệp văn bản, xem chú thích ở submitRecruitmentJob()/MODULE_DEFAULT_ALLOWED_EXT.internalImage).
    try {
      uploaded = await uploadFileToServer(file, docType === 'IMAGE' ? 'internalImage' : 'internal');
    } catch (err) { return alert(`⛔ Tải tệp thất bại: ${err.message}`); }
    payload.fileUrl = uploaded.fileUrl; payload.fileName = uploaded.fileName; payload.fileType = uploaded.fileType;
    // Thumbnail DOCUMENT (10/2026, "Kho Tài Liệu Đào Tạo cần có bổ sung Thumbnail hiển thị minh họa") —
    // tái dùng NGUYÊN generateDocThumbnail() đã có sẵn ở module-tailieu.js (vẽ trang 1 PDF ra <canvas>
    // bằng PDF.js, nén PNG) — hàm toàn cục, cùng trang KHÔNG qua <script type="module"> nên gọi thẳng
    // được, không cần ensureFnReady() (module-tailieu.js luôn nạp TRƯỚC module-internalcomms-daotao.js,
    // xem MODULE_LOAD_GROUPS ở core.js: "internalcomms-daotao" phụ thuộc "formbuilder-nav"). Best-effort
    // — PDF hỏng/không vẽ được thì để trống, rơi về icon loại tệp (docThumbHTML()); IMAGE dùng thẳng
    // fileUrl gốc làm thumbnail nên không cần sinh gì thêm ở đây.
    if (docType === 'DOCUMENT') {
      try {
        const thumbFile = await generateDocThumbnail(file);
        if (thumbFile) {
          const uploadedThumb = await uploadFileToServer(thumbFile, 'internalImage');
          payload.thumbnailUrl = uploadedThumb.fileUrl;
          payload.thumbnailFileName = uploadedThumb.fileName;
        }
      } catch (err) { /* best-effort, không chặn tải lên tài liệu */ }
    }
  }
  let savedDoc;
  try {
    if (isEdit) {
      const result = await callRecordAction('trainingDocuments', editingTrainingDocumentId, 'edit', payload);
      savedDoc = result.item;
    } else {
      const result = await callCreateAction('trainingDocuments', payload);
      savedDoc = result.item;
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.trainingDocuments.findIndex(d => d.id === savedDoc.id);
  if (idx !== -1) DB.trainingDocuments[idx] = savedDoc; else DB.trainingDocuments.unshift(savedDoc);
  logSystemAction('INTERNAL', isEdit ? 'EDIT_TRAINING_DOC' : 'CREATE_TRAINING_DOC', `${isEdit ? 'Sửa' : 'Thêm'} tài liệu đào tạo [${savedDoc.title}]`, 'SUCCESS', savedDoc.code);
  alert(isEdit ? '✅ Đã cập nhật tài liệu thành công!' : '✅ Đã thêm tài liệu vào kho thành công!');
  resetTrainingDocForm();
  renderTrainingLms();
  setPane('training', 'DOCS_LIST');
}
// resetTrainingDocForm() — nút "↺ Làm Mới" + luồng thêm/sửa tài liệu thành công ở trên. Cũng huỷ dở dang
// chế độ SỬA nếu đang mở (10/2026) + mở khoá lại #tdDocType (bị khoá khi Sửa) + ẩn lại ghi chú "không
// đổi được tệp". onTrainingDocTypeChange() đồng bộ lại ẩn/hiện+required của ô Tệp/Video theo ĐÚNG
// #tdDocType sau khi form.reset() đưa select này về lại lựa chọn mặc định (DOCUMENT); clearSingleFileInput()
// xoá chip "📎 tên file" đang hiện (nếu có, form.reset() không tự bắn 'change' nên chip cũ không tự xoá —
// xem core.js).
function resetTrainingDocForm() {
  editingTrainingDocumentId = null;
  tdReplacingFile = false;
  const formEl = document.getElementById('trainingDocForm');
  if (formEl) formEl.reset();
  document.getElementById('tdDocType').disabled = false;
  document.getElementById('tdFileLockedNote')?.classList.add('hidden');
  onTrainingDocTypeChange();
  clearSingleFileInput('tdFile', 'tdFileChip');
  updateTrainingDocFormSubmitUI();
}

// Youtube embed URL (Đợt 4) — chấp nhận cả 2 dạng phổ biến (youtube.com/watch?v=... và youtu.be/...),
// trả về null nếu không tách được video id (client vẫn có link gốc để mở tab mới, xem renderTrainingDocuments()).
function trainingYoutubeEmbedUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    let videoId = null;
    if (u.hostname.replace(/^www\./, '') === 'youtu.be') {
      videoId = u.pathname.slice(1);
    } else if (u.hostname.replace(/^www\./, '').endsWith('youtube.com')) {
      videoId = u.searchParams.get('v');
      if (!videoId && u.pathname.startsWith('/embed/')) videoId = u.pathname.split('/embed/')[1];
    }
    return videoId ? `https://www.youtube.com/embed/${videoId}` : null;
  } catch (e) { return null; }
}

// Tách riêng videoId thô (không phải embed URL) — dùng cho YT.Player({ videoId }), xem
// viewTrainingVideoDoc() bên dưới. Cùng luật tách với trainingYoutubeEmbedUrl() ở trên (2 dạng phổ biến
// youtube.com/watch?v=... và youtu.be/...) nhưng KHÔNG dựng lại thành URL embed.
function extractYoutubeVideoId(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.replace(/^www\./, '') === 'youtu.be') return u.pathname.slice(1) || null;
    if (u.hostname.replace(/^www\./, '').endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      if (u.pathname.startsWith('/embed/')) return u.pathname.split('/embed/')[1] || null;
    }
    return null;
  } catch (e) { return null; }
}

// PDF (docType DOCUMENT + đuôi tệp .pdf) — CHỈ 2 loại tài liệu này (video/PDF) có tín hiệu khách quan để
// theo dõi tiến độ THẬT (xem computeTrainingDocumentProgressUpdate(), lib/recordActions.js) — IMAGE/tài
// liệu văn phòng khác (.docx/.xlsx) vẫn dùng cú click thủ công "Đánh dấu đã xem" như trước (quyết định
// nghiệp vụ, không có tín hiệu khách quan tốt hơn để đòi hỏi).
function isPdfTrainingDoc(d) {
  return d.docType === 'DOCUMENT' && /\.pdf$/i.test(d.fileName || '');
}
function isAutoTrackedTrainingDoc(d) {
  return d.docType === 'VIDEO' || isPdfTrainingDoc(d);
}

// ---------- Video 0.5x-1.5x + chặn tua vượt điểm đã xem xa nhất (Youtube IFrame Player API) ----------
// LƯU Ý GIỚI HẠN đã trao đổi với người dùng: đây là "phát hiện rồi sửa lại" (best-effort phía client),
// KHÔNG PHẢI khoá cứng tuyệt đối — giao diện gốc của trình phát Youtube (menu chuột phải trên iframe)
// không thể bị trang nhúng gỡ bỏ tuỳ chọn bằng JS, người rành kỹ thuật vẫn có đường lách (VD devtools đổi
// tốc độ trực tiếp qua postMessage giả). Mục tiêu ở đây là NGĂN CẢN đường dùng thông thường (menu "tốc độ
// phát"/kéo thanh tua), không phải chống lại người cố tình phá.

// 3 hàm THUẦN dưới đây tách riêng khỏi mọi event handler/YT.Player thật — test được trực tiếp không cần
// dựng 1 iframe Youtube thật nào (xem tests/test-training-video-pdf-progress.js).
function clampYoutubePlaybackRate(rate) {
  if (!Number.isFinite(rate)) return 1;
  if (rate < 0.5) return 0.5;
  if (rate > 1.5) return 1.5;
  return rate;
}
// Trả về vị trí (giây) cần seekTo() để "kéo lùi" nếu currentTime vượt quá điểm đã xem xa nhất + biên
// dung sai (mặc định 3 giây — chừa chỗ cho buffering/tua nhẹ TRONG phạm vi đã xem, tránh dương tính giả),
// hoặc null nếu KHÔNG cần snap-back (đang xem trong phạm vi hợp lệ, kể cả tua NGƯỢC về trước — luôn cho
// phép xem lại nội dung cũ).
function computeYoutubeSeekSnapback(currentTime, furthestWatched, toleranceSeconds = 3) {
  return currentTime > furthestWatched + toleranceSeconds ? furthestWatched : null;
}
function computeYoutubeFurthestWatched(currentTime, furthestWatched) {
  return Math.max(Number(currentTime) || 0, Number(furthestWatched) || 0);
}

// buildTrainingVideoErrorMessage() (12/2026, theo yêu cầu người dùng — báo cáo thật kèm ảnh chụp "Lỗi
// 153 — Lỗi cấu hình trình phát video" hiện ngay BÊN TRONG khung nhúng Youtube, không được hệ thống bắt
// lại để hiện thông báo tiếng Việt + lối thoát rõ ràng): mã lỗi CHUẨN của Youtube IFrame API (sự kiện
// onError) chỉ có 2/5/100/101/150 (xem https://developers.google.com/youtube/iframe_api_reference#onError)
// — 2 (tham số không hợp lệ), 5 (lỗi trình phát HTML5), 100 (video không tồn tại/đã xoá/riêng tư),
// 101/150 (chủ video đã TẮT nhúng cho trang khác). "Lỗi 153" trong ảnh KHÔNG nằm trong danh sách này —
// đây là màn hình lỗi NỘI BỘ của chính Youtube (không đi qua sự kiện onError của parent), thường do trình
// duyệt/thiết bị chặn Youtube truy cập cookie/bộ nhớ cần thiết để khởi tạo (VD Safari "Prevent Cross-Site
// Tracking", trình duyệt nội bộ 1 số app) — KHÔNG PHẢI lỗi dữ liệu/cấu hình phía hệ thống này, và KHÔNG
// BAO GIỜ gọi được onError (script bên trong iframe không chạy được) — xem showTrainingVideoEmbedFallback()/
// viewTrainingVideoDoc() cho cơ chế "watchdog" hết giờ chờ onReady để bắt ĐÚNG cả trường hợp này.
function buildTrainingVideoErrorMessage(errorCode) {
  const KNOWN = {
    2: 'Video không hợp lệ (ID hoặc tham số không đúng).',
    5: 'Lỗi trình phát HTML5 của Youtube.',
    100: 'Video không tồn tại, đã bị xoá, hoặc đang ở chế độ riêng tư.',
    101: 'Chủ video đã tắt tính năng xem trên trang khác (nhúng) cho video này.',
    150: 'Chủ video đã tắt tính năng xem trên trang khác (nhúng) cho video này.'
  };
  return KNOWN[errorCode]
    || 'Trình phát video không khởi tạo được — có thể do trình duyệt/thiết bị đang chặn Youtube nhúng (VD Safari bật "Prevent Cross-Site Tracking").';
}

let ytApiLoadPromise = null;
// Tải script bootstrap https://www.youtube.com/iframe_api (định nghĩa window.YT) — CSP (lib/securityHeaders.js)
// đã mở scriptSrc cho domain này riêng cho mục đích này. Cache theo Promise (gọi lại nhiều lần trong 1
// phiên không tải lại), giữ nguyên callback onYouTubeIframeAPIReady cũ nếu trang đã tự gán trước đó.
function loadYoutubeIframeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiLoadPromise) return ytApiLoadPromise;
  ytApiLoadPromise = new Promise((resolve, reject) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === 'function') prevCallback();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.onerror = () => { ytApiLoadPromise = null; reject(new Error('Không tải được script Youtube IFrame API — kiểm tra kết nối mạng.')); };
    document.head.appendChild(tag);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytApiLoadPromise = null; reject(new Error('Quá thời gian chờ tải Youtube IFrame API.')); } }, 15000);
  });
  return ytApiLoadPromise;
}

let ytPlayerState = null; // { docId, player, pollHandle, furthestWatched, duration, lastFlushAt }
// ytReadyWatchdogHandle (12/2026, cùng đợt buildTrainingVideoErrorMessage() ở trên): "Lỗi 153" THẬT gặp
// trên production KHÔNG đi qua sự kiện onError (script trong iframe không chạy được để gọi ngược lại) —
// chỉ có thể phát hiện bằng cách CHỜ sự kiện onReady trong 1 khoảng thời gian hợp lý, hết giờ mà chưa
// "sẵn sàng" thì coi như trình phát KHÔNG khởi tạo được, tự hiện fallback thay vì để màn hình mãi mãi là
// khung lỗi tiếng Anh của chính Youtube (hoặc tệ hơn, 1 khung trống không giải thích gì).
let ytReadyWatchdogHandle = null;
function showTrainingVideoEmbedFallback(videoUrl, message) {
  const mount = document.getElementById('trainingVideoPlayerMount');
  if (!mount) return;
  mount.innerHTML = `<div class="p-6 text-center text-sm flex flex-col items-center gap-3">
    <div class="text-red-400">⛔ ${escapeHtml(message)}</div>
    <a href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener" class="inline-block px-4 py-2 bg-red-600 text-white rounded font-bold hover:bg-red-700">▶️ Mở video trên Youtube</a>
  </div>`;
}
function closeTrainingVideoModal() {
  if (ytReadyWatchdogHandle) { clearTimeout(ytReadyWatchdogHandle); ytReadyWatchdogHandle = null; }
  if (ytPlayerState) {
    clearInterval(ytPlayerState.pollHandle);
    flushYtProgress(true);
    try { ytPlayerState.player.destroy(); } catch (e) { /* ignore */ }
    ytPlayerState = null;
  }
  document.getElementById('trainingVideoModal').classList.add('hidden');
  document.getElementById('trainingVideoPlayerMount').innerHTML = '';
}
function flushYtProgress() {
  if (!ytPlayerState) return;
  ytPlayerState.lastFlushAt = Date.now();
  trackTrainingDocumentProgress(ytPlayerState.docId, {
    kind: 'VIDEO',
    furthestSeconds: Math.floor(ytPlayerState.furthestWatched),
    durationSeconds: Math.floor(ytPlayerState.duration)
  });
}
function startYtPolling() {
  if (!ytPlayerState || ytPlayerState.pollHandle) return;
  ytPlayerState.pollHandle = setInterval(() => {
    if (!ytPlayerState || !ytPlayerState.player || typeof ytPlayerState.player.getCurrentTime !== 'function') return;
    const current = ytPlayerState.player.getCurrentTime();
    const duration = ytPlayerState.player.getDuration();
    if (duration > 0) ytPlayerState.duration = duration;
    const snapTo = computeYoutubeSeekSnapback(current, ytPlayerState.furthestWatched);
    if (snapTo != null) { ytPlayerState.player.seekTo(snapTo, true); return; }
    ytPlayerState.furthestWatched = computeYoutubeFurthestWatched(current, ytPlayerState.furthestWatched);
    if (Date.now() - (ytPlayerState.lastFlushAt || 0) > 8000) flushYtProgress();
  }, 1500);
}
function stopYtPolling() {
  if (ytPlayerState?.pollHandle) { clearInterval(ytPlayerState.pollHandle); ytPlayerState.pollHandle = null; }
  if (ytPlayerState) flushYtProgress();
}

async function viewTrainingVideoDoc(docId) {
  const d = DB.trainingDocuments.find(x => x.id === docId);
  if (!d) return;
  const videoId = extractYoutubeVideoId(d.videoUrl);
  if (!videoId) return alert('Không đọc được video này — link Youtube không hợp lệ.');
  document.getElementById('trainingVideoModalTitle').innerText = `🎬 ${d.title}`;
  const mount = document.getElementById('trainingVideoPlayerMount');
  mount.innerHTML = '<div class="p-6 text-center text-gray-300 text-sm">⏳ Đang tải trình phát video...</div>';
  document.getElementById('trainingVideoModal').classList.remove('hidden');
  try {
    await loadYoutubeIframeApi();
  } catch (err) {
    mount.innerHTML = `<div class="p-6 text-center text-red-400 text-sm">⛔ ${escapeHtml(err.message)}</div>`;
    return;
  }
  mount.innerHTML = '';
  const existing = (DB.trainingDocumentProgress || []).find(p => p.docId === docId && p.username === currentUser.username);
  ytPlayerState = {
    docId, player: null, pollHandle: null,
    furthestWatched: existing?.furthestSeconds || 0,
    duration: existing?.durationSeconds || 0,
    lastFlushAt: 0
  };
  if (ytReadyWatchdogHandle) clearTimeout(ytReadyWatchdogHandle);
  // Watchdog 8 giây (12/2026, xem chú thích ytReadyWatchdogHandle ở trên) — nếu onReady chưa kịp gọi,
  // coi như trình phát không khởi tạo được (VD đúng "Lỗi 153" người dùng báo cáo), tự hiện fallback thay
  // vì để màn hình mãi mãi là khung lỗi/trống của chính Youtube không ai giải thích gì.
  ytReadyWatchdogHandle = setTimeout(() => {
    ytReadyWatchdogHandle = null;
    showTrainingVideoEmbedFallback(d.videoUrl, buildTrainingVideoErrorMessage(null));
  }, 8000);
  ytPlayerState.player = new YT.Player('trainingVideoPlayerMount', {
    videoId,
    width: '100%', height: '100%',
    // origin (12/2026, khuyến nghị chính thức của Youtube IFrame API — có thể giảm bớt 1 số trường hợp
    // lỗi do sai lệch cấu hình origin, dù KHÔNG khắc phục được hết mọi nguyên nhân, VD trình duyệt chặn
    // cookie bên thứ 3 cho youtube.com): đặt khớp đúng origin thật của trang đang chạy.
    playerVars: { modestbranding: 1, rel: 0, origin: window.location.origin },
    events: {
      onReady: () => { if (ytReadyWatchdogHandle) { clearTimeout(ytReadyWatchdogHandle); ytReadyWatchdogHandle = null; } },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.PLAYING) startYtPolling();
        else stopYtPolling();
        if (e.data === YT.PlayerState.ENDED) flushYtProgress();
      },
      onPlaybackRateChange: (e) => {
        const clamped = clampYoutubePlaybackRate(e.data);
        if (clamped !== e.data && ytPlayerState?.player) ytPlayerState.player.setPlaybackRate(clamped);
      },
      onError: (e) => {
        if (ytReadyWatchdogHandle) { clearTimeout(ytReadyWatchdogHandle); ytReadyWatchdogHandle = null; }
        stopYtPolling();
        showTrainingVideoEmbedFallback(d.videoUrl, buildTrainingVideoErrorMessage(e.data));
      }
    }
  });
}

// ---------- PDF phải xem hết mọi trang mới tính hoàn thành (renderPdfProtected() + IntersectionObserver) ----------
function viewTrainingPdfDoc(docId) {
  const d = DB.trainingDocuments.find(x => x.id === docId);
  if (!d) return;
  const existing = (DB.trainingDocumentProgress || []).find(p => p.docId === docId && p.username === currentUser.username);
  const initialViewedPages = Array.isArray(existing?.viewedPages) ? existing.viewedPages : [];
  let pendingPages = new Set(initialViewedPages);
  let flushTimer = null;
  openFileProtectedView({
    title: `📄 ${d.title}`,
    sub: escapeHtml(d.category || ''),
    fileSrc: d.fileUrl, fileType: d.fileType, fileName: d.fileName,
    pdfProgress: {
      initialViewedPages,
      // Debounce ~1.2s — gộp nhiều trang cuộn qua nhanh liên tiếp thành 1 lượt gửi server, không gọi
      // API mỗi trang.
      onPageViewed: (pageNum, totalPages) => {
        pendingPages.add(pageNum);
        clearTimeout(flushTimer);
        flushTimer = setTimeout(() => {
          trackTrainingDocumentProgress(docId, { kind: 'PDF', viewedPages: [...pendingPages], pageCount: totalPages });
        }, 1200);
      }
    }
  });
}

// ---------- Gửi tiến độ lên server (dùng chung cho cả video lẫn PDF) ----------
// Cập nhật DB.trainingDocumentProgress + DB.trainingRegistrations (nếu server tự động đánh dấu "đã xem"
// do vừa đạt hoàn thành lần đầu, xem POST trainingDocuments/:id/track-progress ở routes/records.js) rồi
// làm mới lại các màn đang mở có thể bị ảnh hưởng (modal "Vào Lớp Học"/Đăng Ký Của Tôi) — im lặng bỏ qua
// lỗi mạng (KHÔNG alert() làm phiền người đang xem video/đọc tài liệu chỉ vì 1 lượt báo cáo tiến độ lỗi,
// lượt kế tiếp sẽ tự thử lại).
async function trackTrainingDocumentProgress(docId, payload) {
  let result;
  try {
    result = await callRecordAction('trainingDocuments', docId, 'track-progress', payload);
  } catch (err) {
    console.warn('Không ghi được tiến độ xem tài liệu đào tạo:', err.message);
    return;
  }
  const idx = DB.trainingDocumentProgress.findIndex(p => p.id === result.progress.id);
  if (idx !== -1) DB.trainingDocumentProgress[idx] = result.progress; else DB.trainingDocumentProgress.push(result.progress);
  (result.updatedRegistrations || []).forEach(reg => {
    const ridx = DB.trainingRegistrations.findIndex(r => r.id === reg.id);
    if (ridx !== -1) DB.trainingRegistrations[ridx] = reg; else DB.trainingRegistrations.push(reg);
  });
  if (result.updatedRegistrations && result.updatedRegistrations.length) {
    if (document.getElementById('trainingJoinClassModal') && !document.getElementById('trainingJoinClassModal').classList.contains('hidden')) {
      renderTrainingJoinClassModalBody();
    }
    if (activeTrainingLmsTab === 'MY_REGS') renderTrainingMyRegs();
    // updatedRegistrations CHỈ khác rỗng đúng lượt server xác nhận vừa đạt "hoàn thành lần đầu"
    // (completedNow, xem routes/records.js) — tức học viên VỪA xem đủ ngưỡng (95% video/hết mọi trang
    // PDF) cho 1 tài liệu bắt buộc. Nhân tiện kiểm luôn: nếu nhờ đó lớp đã đủ TOÀN BỘ tài liệu bắt buộc
    // + có bài test + đã tới giờ mở, tự mở luôn modal làm bài thay vì bắt học viên tự tìm nút.
    maybeAutoOpenTrainingTestAfterDocsCompleted(result.updatedRegistrations);
  }
}

// autoOpenedTestForClassIds — chặn KHÔNG tự mở lặp lại modal bài test cho CÙNG 1 lớp trong CÙNG 1 phiên
// (VD học viên tự đóng modal lại, rồi xem nốt 1 tài liệu khác cũng vừa hoàn thành) — chỉ giữ trong bộ
// nhớ phiên hiện tại (KHÔNG lưu DB/localStorage, tải lại trang thì reset), vì đây thuần là gợi ý UX,
// không phải khoá nghiệp vụ (nghiệp vụ vẫn khoá đúng ở nút "📝 Vào Làm Bài Test" sẵn có + toàn bộ luồng
// chấm điểm ở server, xem renderTrainingMyRegs()/applyAutoGradedTestResult()).
const autoOpenedTestForClassIds = new Set();

// Sau khi 1+ đăng ký (lớp ONLINE) vừa được server tự đánh dấu "đã xem" 1 tài liệu bắt buộc (completedNow,
// xem trackTrainingDocumentProgress() ở trên) — kiểm từng lớp liên quan: nếu đã xem HẾT toàn bộ tài liệu
// bắt buộc (cls.documentIds so với reg.viewedDocumentIds MỚI NHẤT vừa cập nhật) VÀ lớp có gán bài test
// (cls.testId) VÀ học viên CHƯA có bài nộp nào (mySubmission) VÀ CHƯA từng tự mở lớp này trong phiên này
// — tự động gọi askTakeTest() thay vì bắt học viên tự bấm nút. Chỉ tự mở TỐI ĐA 1 bài/lượt gọi
// (đóng gói cho hiếm khi 1 tài liệu dùng chung nhiều lớp cùng hoàn thành 1 lúc, tránh dồn nhiều modal).
// KHÔNG còn điều kiện cls.endTime (bỏ từ 10/2026, xem routes/records.js submit-test) — học xong là mở
// ngay, không cần đợi tới giờ kết thúc lịch của lớp.
function maybeAutoOpenTrainingTestAfterDocsCompleted(updatedRegistrations) {
  for (const reg of updatedRegistrations || []) {
    if (reg.result !== 'REGISTERED') continue; // đã có kết quả (PASSED/FAILED) rồi thì thôi, không có gì để làm bài nữa
    const cls = DB.trainingClasses.find(c => c.id === reg.classId);
    if (!cls || cls.mode !== 'ONLINE' || cls.testId == null) continue;
    if (autoOpenedTestForClassIds.has(cls.id)) continue;
    const requiredDocIds = Array.isArray(cls.documentIds) ? cls.documentIds : [];
    const viewedIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
    const allViewed = !requiredDocIds.length || requiredDocIds.every(id => viewedIds.includes(id));
    if (!allViewed) continue;
    const mySubmission = (DB.trainingTestSubmissions || []).find(s => s.classId === cls.id && s.username === currentUser.username);
    if (mySubmission) continue;
    autoOpenedTestForClassIds.add(cls.id);
    // Đang xem video/đọc PDF trong modal riêng — đóng lại trước khi mở modal bài test đè lên cho gọn,
    // thay vì để 2 modal chồng nhau.
    if (document.getElementById('trainingVideoModal') && !document.getElementById('trainingVideoModal').classList.contains('hidden')) {
      closeTrainingVideoModal();
    }
    if (document.getElementById('viewDocModal') && !document.getElementById('viewDocModal').classList.contains('hidden') && typeof closeViewDocModal === 'function') {
      closeViewDocModal();
    }
    askTakeTest(cls.id);
    break;
  }
}

function onTrainingDocFilterCategoryChange() { resetListPage('trainingDocuments'); renderTrainingDocuments(); }

function renderTrainingDocuments() {
  const container = document.getElementById('trainingDocumentsContainer');
  if (!container) return;
  const filterCat = document.getElementById('trainingDocFilterCategory')?.value || '';
  const list = DB.trainingDocuments.filter(d => !filterCat || d.category === filterCat).sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_trainingDocuments').innerHTML = buildPaginationBoxHTML('trainingDocuments', 'renderTrainingDocuments');
  const pageItems = paginateList('trainingDocuments', list, 'renderTrainingDocuments', 'tài liệu');

  if (!pageItems.length) { container.innerHTML = `<div class="col-span-2 text-center p-6 text-gray-400 italic bg-white rounded border">Kho tài liệu đang trống.</div>`; return; }
  container.innerHTML = pageItems.map(d => {
    // Chương Trình (courseId, Đợt 4, tuỳ chọn) — hiển thị bổ sung bên cạnh "Loại Đào Tạo" (category)
    // đã có từ trước, không thay thế.
    const course = d.courseId != null ? DB.trainingCourses.find(c => c.id === d.courseId) : null;
    const mandatoryBadge = d.mandatory ? ' <span class="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold align-middle">⚠️ Bắt buộc</span>' : '';
    // docType (Đợt 4): DOCUMENT giữ nguyên link tải cũ; IMAGE hiện thumbnail thay vì link tải (fileUrl
    // vẫn là 1 file thật đã tải lên, chỉ khác cách hiển thị). VIDEO/PDF (mục "video/PDF phải xem hết mới
    // tính hoàn thành") giờ mở qua trình xem CÓ THEO DÕI TIẾN ĐỘ (viewTrainingVideoDoc()/
    // viewTrainingPdfDoc()) thay vì nhúng iframe/mở tab mới trực tiếp — dùng CHUNG với
    // trainingDocOpenLinkHTML() (modal "Vào Lớp Học") để 2 nơi không lệch nhau.
    let actionHTML;
    if (d.docType === 'VIDEO' || isPdfTrainingDoc(d)) {
      actionHTML = trainingDocOpenLinkHTML(d);
    } else if (d.docType === 'IMAGE') {
      actionHTML = `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(d.fileUrl)}" class="w-24 h-24 object-cover rounded border" alt="${escapeHtml(d.title)}"></a>`;
    } else {
      actionHTML = `<a href="${escapeHtml(d.fileUrl)}" target="_blank" rel="noopener" class="bg-indigo-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-indigo-700 text-center">⬇️ Tải</a>`;
    }
    // Thumbnail minh hoạ (10/2026) — tái dùng NGUYÊN docThumbHTML() (module-tailieu.js, cùng khuôn Kho
    // Tài Liệu chung): ưu tiên d.thumbnailUrl (ảnh trang đầu PDF tự vẽ lúc tải DOCUMENT lên, hoặc ảnh
    // img.youtube.com tự tính cho VIDEO — cả 2 đều đã có sẵn trong record), IMAGE rơi về thẳng fileUrl
    // gốc, còn lại (DOCX/XLSX không có thumbnail hoặc vẽ thất bại) hiện icon theo loại tệp.
    return `
    <div class="bg-white rounded border p-3 flex justify-between items-start gap-2">
      <div class="flex gap-2 min-w-0">
        ${docThumbHTML(d)}
        <div class="min-w-0">
          <div class="font-bold text-gray-800 text-sm">${escapeHtml(d.title)}${mandatoryBadge}</div>
          <div class="text-xs text-gray-500">${escapeHtml(d.category)} — ${escapeHtml(d.uploaderName || '')}${course ? ` — Chương trình: ${escapeHtml(course.name)}` : ''}</div>
          ${d.description ? `<div class="text-xs text-gray-600 mt-1">${escapeHtml(d.description)}</div>` : ''}
        </div>
      </div>
      <div class="flex flex-col gap-1 flex-shrink-0 items-end">
        ${actionHTML}
        ${canManageTrainingLocal(currentUser) ? `<button data-op="editTrainingDocument" data-arg0="${d.id}" class="text-indigo-600 font-bold hover:underline text-xs">Sửa</button>` : ''}
        ${canManageTrainingLocal(currentUser) ? `<button data-op="deleteTrainingDocument" data-arg0="${d.id}" class="text-red-500 font-bold hover:underline text-xs">Xóa</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

// editingTrainingDocumentId — id tài liệu đang SỬA qua form phía trên (10/2026, thêm nút "✏️ Sửa" —
// trước đây chỉ Xoá, gõ sai tên/loại đào tạo phải xoá tạo lại từ đầu, MẤT liên kết trainingDocumentProgress
// của người đã xem trước đó, vì xoá-tạo-lại luôn đổi id mới). CHỈ sửa được METADATA (tên/loại đào tạo/
// mô tả/Bắt Buộc/Chương Trình + link+thời lượng nếu VIDEO) — xem editTrainingDocument() ở
// lib/recordActions.js cho lý do CỐ Ý không cho đổi docType/tệp/video đã tải. null = chế độ THÊM MỚI.
let editingTrainingDocumentId = null;
// tdReplacingFile — cờ "đang Thay Thế Tệp" (12/2026, nút "🔄 Thay Thế Tệp" ở #tdFileLockedNote, theo
// phản ánh TRỰC TIẾP người dùng — Tuyển Dụng/Đào Tạo TTNB "muốn sửa 1 tài liệu, up tài liệu khác lên").
// false (mặc định mỗi lần mở Sửa) = ô Tệp vẫn khoá như cũ; true = người dùng ĐÃ xác nhận cảnh báo xoá
// tiến độ (confirmReplaceTrainingDocumentFile()) và đang chọn tệp MỚI — submitTrainingDocument() đọc cờ
// này để quyết định có tải tệp mới + gửi payload.replaceFile=true hay không.
let tdReplacingFile = false;
function editTrainingDocument(id) {
  const d = DB.trainingDocuments.find(x => x.id === id);
  if (!d) return;
  editingTrainingDocumentId = id;
  tdReplacingFile = false;
  document.getElementById('tdCategory').value = d.category;
  document.getElementById('tdTitle').value = d.title;
  document.getElementById('tdDescription').value = d.description || '';
  document.getElementById('tdMandatory').checked = !!d.mandatory;
  document.getElementById('tdCourseId').value = d.courseId != null ? String(d.courseId) : '';
  const typeSelect = document.getElementById('tdDocType');
  typeSelect.value = d.docType || 'DOCUMENT';
  typeSelect.disabled = true; // KHÔNG cho đổi loại tài liệu khi sửa
  onTrainingDocTypeChange();
  const isFileType = (d.docType || 'DOCUMENT') !== 'VIDEO';
  document.getElementById('tdFileField').classList.toggle('hidden', isFileType);
  document.getElementById('tdFile').required = false;
  clearSingleFileInput('tdFile', 'tdFileChip');
  document.getElementById('tdFileLockedNote').classList.toggle('hidden', !isFileType);
  if (d.docType === 'VIDEO') {
    document.getElementById('tdVideoUrl').value = d.videoUrl || '';
    document.getElementById('tdVideoDuration').value = d.durationSeconds || '';
  }
  updateTrainingDocFormSubmitUI();
  setPane('training', 'DOCS_FORM');
}
// confirmReplaceTrainingDocumentFile() — nút "🔄 Thay Thế Tệp" ở #tdFileLockedNote, CHỈ hiện khi đang
// Sửa 1 tài liệu DOCUMENT/IMAGE (VIDEO tự do sửa link ở trên, không qua đường này). Cảnh báo RÕ hậu quả
// KHÔNG THỂ HOÀN TÁC (xoá sạch tiến độ "Đã hoàn thành"/xem dở của MỌI người cho tài liệu này — xem
// editTrainingDocument(), lib/recordActions.js) trước khi mở lại ô chọn tệp, tránh đổi nhầm tệp lúc chỉ
// định sửa tên/mô tả.
function confirmReplaceTrainingDocumentFile() {
  if (editingTrainingDocumentId == null) return;
  if (!confirm('⚠️ Thay thế tệp sẽ XOÁ SẠCH tiến độ "Đã hoàn thành"/đang xem dở của TẤT CẢ mọi người cho tài liệu này (không thể hoàn tác). Ai cần xem lại sẽ phải xem từ đầu tệp mới.\n\nBạn có chắc chắn muốn thay thế tệp?')) return;
  tdReplacingFile = true;
  document.getElementById('tdFileField').classList.remove('hidden');
  document.getElementById('tdFileLockedNote').classList.add('hidden');
  document.getElementById('tdFile').required = true;
  clearSingleFileInput('tdFile', 'tdFileChip');
}
function cancelEditTrainingDocument() {
  resetTrainingDocForm();
  setPane('training', 'DOCS_LIST');
}
function updateTrainingDocFormSubmitUI() {
  const isEdit = editingTrainingDocumentId != null;
  const btn = document.getElementById('tdSubmitBtn');
  if (btn) btn.textContent = isEdit ? '💾 Cập Nhật' : 'Thêm Vào Kho';
  document.getElementById('tdCancelEditBtn')?.classList.toggle('hidden', !isEdit);
  const title = document.getElementById('trainingDocFormTitle');
  if (title) title.textContent = isEdit ? '✏️ Sửa Tài Liệu' : '➕ Thêm Tài Liệu Vào Kho';
}

function deleteTrainingDocument(id) {
  if (!confirm('Xóa tài liệu này khỏi kho?')) return;
  callRecordAction('trainingDocuments', id, 'delete', {}).then(() => {
    DB.trainingDocuments = DB.trainingDocuments.filter(d => d.id !== id);
    logSystemAction('INTERNAL', 'DELETE_TRAINING_DOC', `Xóa tài liệu đào tạo [id ${id}]`, 'SUCCESS');
    renderTrainingDocuments();
    populateTrainingClassMultiSelects();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- LỘ TRÌNH THĂNG TIẾN (Đợt 7 — nhiều CẤP BẬC tuần tự) ----------
let editingCareerPathId = null;
async function submitCareerPath(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền tạo lộ trình thăng tiến!');
  const stageRows = [...document.querySelectorAll('#cpStageBuilderContainer .cp-stage-row')];
  if (!stageRows.length) return alert('Vui lòng thêm ít nhất 1 cấp bậc cho lộ trình!');
  const stages = [];
  for (const row of stageRows) {
    const name = row.querySelector('.cp-stage-name-input').value.trim();
    const requiredCourseIds = collectCheckboxListIds(row.querySelector('.cp-stage-course-select'));
    if (!name) return alert('Vui lòng nhập tên cho tất cả các cấp bậc!');
    if (!requiredCourseIds.length) return alert(`Cấp bậc "${name}" cần chọn ít nhất 1 chương trình bắt buộc!`);
    stages.push({ name, requiredCourseIds });
  }
  let customData;
  try {
    customData = await collectDynamicFieldsData('CAREER_PATH');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    name: document.getElementById('cpName').value.trim(),
    targetTitle: document.getElementById('cpTargetTitle').value.trim(),
    stages,
    description: document.getElementById('cpDescription').value.trim(),
    customData
  };
  try {
    if (editingCareerPathId) {
      const result = await callRecordAction('careerPaths', editingCareerPathId, 'edit', payload);
      const idx = DB.careerPaths.findIndex(p => p.id === editingCareerPathId);
      if (idx !== -1) DB.careerPaths[idx] = result.item;
      logSystemAction('INTERNAL', 'EDIT_CAREER_PATH', `Sửa lộ trình thăng tiến [${result.item.name}]`, 'SUCCESS');
      alert('✅ Đã cập nhật lộ trình thăng tiến!');
      cancelEditCareerPath();
    } else {
      payload.code = `LT-${Date.now()}`;
      const result = await callCreateAction('careerPaths', payload);
      DB.careerPaths.unshift(result.item);
      logSystemAction('INTERNAL', 'CREATE_CAREER_PATH', `Tạo lộ trình thăng tiến [${result.item.name}] (${result.item.stages.length} cấp bậc)`, 'SUCCESS', result.item.code);
      alert('✅ Đã tạo lộ trình thăng tiến thành công!');
      resetCareerPathForm();
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  renderCareerPaths();
  setPane('training', 'PATHS_LIST');
}

function openEditCareerPath(id) {
  const path = DB.careerPaths.find(p => p.id === id);
  if (!path) return;
  editingCareerPathId = id;
  document.getElementById('cpName').value = path.name;
  document.getElementById('cpTargetTitle').value = path.targetTitle || '';
  document.getElementById('cpDescription').value = path.description || '';
  const container = document.getElementById('cpStageBuilderContainer');
  container.innerHTML = '';
  (Array.isArray(path.stages) ? path.stages : []).forEach(s => addCpStageRow(s.name, s.requiredCourseIds || []));
  if (!container.children.length) addCpStageRow();
  document.getElementById('cpSubmitBtn').innerText = 'Lưu Thay Đổi';
  document.getElementById('cpCancelEditBtn').classList.remove('hidden');
  setPane('training', 'PATHS_FORM');
  document.getElementById('careerPathForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function cancelEditCareerPath() {
  editingCareerPathId = null;
  resetCareerPathForm();
  document.getElementById('cpSubmitBtn').innerText = 'Tạo Lộ Trình';
  document.getElementById('cpCancelEditBtn').classList.add('hidden');
  setPane('training', 'PATHS_LIST');
}

// Trạng thái TỪNG cấp bậc của 1 người (username) trên 1 lộ trình — tính SỐNG từ
// DB.trainingRegistrations/DB.trainingClasses/DB.careerPathConfirmations (không cần gọi API riêng, dùng
// CHUNG cho cả khối "Tiến độ của bạn" (renderCareerPaths, currentUser) lẫn khối tra cứu nhân viên khác
// của quản lý (renderCpEmployeeStageLookup) — mirrors ĐÚNG luật gác tuần tự phía server
// (confirmCareerPathForEmployee(), lib/recordActions.js): 1 cấp chỉ "unlocked" khi TẤT CẢ cấp trước đã
// được xác nhận, hoàn thành % chỉ là GỢI Ý hiển thị, KHÔNG tự mở khoá nút xác nhận (server mới là nơi
// chốt điều kiện, xem confirmCareerPathAction()).
function computeCareerPathStageStatuses(path, username) {
  const stages = Array.isArray(path.stages) ? path.stages : [];
  const myConfirmations = DB.careerPathConfirmations.filter(c => c.pathId === path.id && c.username === username);
  let unlocked = true;
  return stages.map((stage, idx) => {
    const confirmed = myConfirmations.some(c => c.stageIndex === idx);
    const requiredCourseIds = Array.isArray(stage.requiredCourseIds) ? stage.requiredCourseIds : [];
    // Đợt 8 — chỉ tính Đạt khi lớp CÓ gán bài test (c.testId != null, mirror ĐÚNG server xem
    // confirmCareerPathForEmployee()) — lớp không có test vẫn có thể bị chấm tay "Đạt" nhưng KHÔNG được
    // tính vào điều kiện xác nhận cấp bậc, bắt buộc phải thi thật.
    const done = requiredCourseIds.filter(courseId => DB.trainingRegistrations.some(r =>
      r.creator === username && r.result === 'PASSED' &&
      DB.trainingClasses.some(c => c.id === r.classId && c.courseId === courseId && c.testId != null))).length;
    const status = { index: idx, name: stage.name, total: requiredCourseIds.length, done, confirmed, unlocked };
    if (!confirmed) unlocked = false; // mọi cấp SAU cấp chưa xác nhận này đều bị khoá
    return status;
  });
}

// Hiển thị tuần tự từng cấp cho 1 người xem tiến độ CỦA CHÍNH HỌ (✅ Đã xác nhận / 🔓 Đang thực hiện +
// gợi ý Đủ điều kiện / 🔒 Chưa mở) — khoá tuần tự hiển thị RÕ ở UI, không chỉ gác ngầm ở server.
function renderCareerPathStagesHTML(path, username) {
  const statuses = computeCareerPathStageStatuses(path, username);
  return statuses.map(s => {
    const stageLabel = `Cấp ${s.index + 1}: ${escapeHtml(s.name)}`;
    if (s.confirmed) return `<div class="text-emerald-700">✅ ${stageLabel} — Đã xác nhận</div>`;
    if (!s.unlocked) return `<div class="text-gray-400">🔒 ${stageLabel} — Chưa mở, cần hoàn thành Cấp ${s.index} trước</div>`;
    const suggest = s.total > 0 && s.done >= s.total
      ? ` <span class="text-emerald-600 font-semibold">✅ Đủ điều kiện — chờ xác nhận Cấp ${s.index + 1}</span>`
      : '';
    return `<div class="text-gray-700">🔓 ${stageLabel} — Đang thực hiện — ${s.done}/${s.total} chương trình đã hoàn thành${suggest}</div>`;
  }).join('');
}

// Cấp bậc HIỆN TẠI của 1 nhân viên trên 1 lộ trình (cấp đầu tiên CHƯA được xác nhận — luôn "unlocked"
// đúng theo luật tuần tự, vì mọi cấp trước nó đều đã confirmed) — dùng cho khối tra cứu của quản lý
// (renderCpEmployeeStageLookup): null nghĩa là đã xác nhận xong TOÀN BỘ lộ trình.
function findCareerPathCurrentStage(path, username) {
  return computeCareerPathStageStatuses(path, username).find(s => !s.confirmed) || null;
}

function renderCareerPaths() {
  const container = document.getElementById('careerPathsContainer');
  if (!container) return;
  const list = DB.careerPaths.slice().sort((a, b) => b.id - a.id);

  document.getElementById('paginationContainer_careerPaths').innerHTML = buildPaginationBoxHTML('careerPaths', 'renderCareerPaths');
  const pageItems = paginateList('careerPaths', list, 'renderCareerPaths', 'lộ trình');

  if (!pageItems.length) { container.innerHTML = `<div class="text-center p-6 text-gray-400 italic bg-white rounded border">Chưa có lộ trình thăng tiến nào.</div>`; moduleRefreshLastUpdatedLabel('careerPathsLastUpdated', 'internalHub'); return; }
  const canManage = canManageTrainingLocal(currentUser);
  container.innerHTML = pageItems.map(p => {
    const stages = Array.isArray(p.stages) ? p.stages : [];
    const stagesSummaryHTML = stages.map((s, idx) => {
      const courseNames = (s.requiredCourseIds || []).map(id => {
        const c = DB.trainingCourses.find(x => x.id === id);
        return c ? escapeHtml(c.name) : `<span class="text-gray-400 italic">(chương trình đã xoá)</span>`;
      });
      return `<div><b>Cấp ${idx + 1}: ${escapeHtml(s.name)}</b> — ${courseNames.join(', ')}</div>`;
    }).join('');
    const myStatusHTML = renderCareerPathStagesHTML(p, currentUser.username);
    const manageHTML = canManage ? `
      <div class="mt-2 pt-2 border-t space-y-2">
        <div class="flex gap-2 items-center flex-wrap">
          <input id="cpConfirmUsername_${p.id}" placeholder="Nhập username nhân viên cần xác nhận..." class="border rounded p-1 text-xs flex-1 min-w-[160px]" data-op-input="renderCpEmployeeStageLookup" data-arg0="${p.id}">
          ${canDecideTraining() ? `<button data-op="openEditCareerPath" data-arg0="${p.id}" class="text-blue-600 font-bold hover:underline text-xs">✏️ Sửa</button>` : ''}
          <button data-op="deleteCareerPath" data-arg0="${p.id}" class="text-red-500 font-bold hover:underline text-xs">Xóa Lộ Trình</button>
        </div>
        <div id="cpEmployeeStageBox_${p.id}"></div>
      </div>` : '';
    return `
      <div class="bg-white rounded border p-3">
        <div class="font-bold text-emerald-800">${escapeHtml(p.name)}${p.targetTitle ? ` <span class="text-xs text-gray-500 font-normal">(mục tiêu: ${escapeHtml(p.targetTitle)})</span>` : ''}</div>
        ${p.description ? `<div class="text-xs text-gray-600 mt-1">${escapeHtml(p.description)}</div>` : ''}
        <div class="text-xs text-gray-500 mt-2 space-y-0.5">${stagesSummaryHTML}</div>
        <div class="text-xs mt-2 space-y-0.5 border-t pt-2"><b>Tiến độ của bạn:</b>${myStatusHTML}</div>
        ${manageHTML}
      </div>`;
  }).join('');
  moduleRefreshLastUpdatedLabel('careerPathsLastUpdated', 'internalHub');
}

// "🔄 Làm Mới" TAY cho Lộ Trình Công Danh — mirror ĐÚNG refreshApprovalHubManually()
// (core-approvalhub.js)/refreshVpp() (module-vpp.js): dùng refreshModuleScreen() dùng chung của core.js,
// PHẢI truyền opts.lazyGroup: 'internalHub' vì careerPaths/careerPathConfirmations thuộc nhóm lazy này
// (LAZY_DATA_GROUPS, routes/data.js).
async function refreshCareerPaths() {
  await refreshModuleScreen(document.getElementById('careerPathsRefreshBtn'), renderCareerPaths, { lazyGroup: 'internalHub' });
  moduleRefreshLastUpdatedLabel('careerPathsLastUpdated', 'internalHub');
}

// Khối tra cứu của quản lý (Đợt 7) — gõ username xong hiện NGAY cấp bậc hiện tại của đúng người đó kèm
// gợi ý % hoàn thành + 1 nút "Xác Nhận" DUY NHẤT scoped đúng cấp đó (không còn nút xác nhận chung cho cả
// lộ trình như trước) — badge % chỉ là GỢI Ý hiển thị, nút xác nhận LUÔN bấm được bất kể %, server mới
// là nơi chốt điều kiện (xem confirmCareerPathAction()/lib/recordActions.js).
function renderCpEmployeeStageLookup(pathId) {
  const path = DB.careerPaths.find(p => p.id === pathId);
  const box = document.getElementById(`cpEmployeeStageBox_${pathId}`);
  const usernameInput = document.getElementById(`cpConfirmUsername_${pathId}`);
  if (!path || !box || !usernameInput) return;
  const username = usernameInput.value.trim();
  if (!username) { box.innerHTML = ''; return; }
  const employee = DB.users.find(u => u.username === username);
  if (!employee) { box.innerHTML = `<div class="text-red-500 italic">Không tìm thấy nhân viên "${escapeHtml(username)}"</div>`; return; }
  const stage = findCareerPathCurrentStage(path, username);
  // "Thu hồi xác nhận" (9/2026) — chỉ cho mốc CAO NHẤT đã xác nhận của đúng người/đúng lộ trình này
  // (mirror luật gác tuần tự ngược ở server, xem assertCanRevokeCareerPathConfirmation()). Trước đây
  // bấm nhầm người/nhầm cấp là không có đường lùi nào.
  const confirmedStatuses = computeCareerPathStageStatuses(path, username).filter(s => s.confirmed);
  const lastConfirmed = confirmedStatuses.length ? confirmedStatuses[confirmedStatuses.length - 1] : null;
  const lastConfirmedRecord = lastConfirmed
    ? DB.careerPathConfirmations.find(c => c.pathId === path.id && c.username === username && c.stageIndex === lastConfirmed.index)
    : null;
  const revokeHTML = lastConfirmedRecord && currentUser.perms?.trainingManage
    ? `<button data-op="revokeCareerPathConfirmationAction" data-arg0="${lastConfirmedRecord.id}" data-arg1="${pathId}" class="bg-amber-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-amber-700 whitespace-nowrap">↩️ Thu Hồi Xác Nhận Cấp ${lastConfirmed.index + 1}</button>`
    : '';
  if (!stage) {
    box.innerHTML = `
      <div class="bg-emerald-50 border border-emerald-200 rounded p-2 flex items-center gap-2 flex-wrap">
        <div class="flex-1 min-w-[160px] text-emerald-700 font-bold">✅ ${escapeHtml(employee.name)} đã được xác nhận hoàn thành toàn bộ lộ trình này.</div>
        ${revokeHTML}
      </div>`;
    return;
  }
  const suggest = stage.total > 0 && stage.done >= stage.total
    ? `<span class="text-emerald-600 font-bold ml-1">✅ Đủ điều kiện — chờ xác nhận</span>`
    : `<span class="text-gray-600 ml-1">${stage.done}/${stage.total} chương trình đã hoàn thành</span>`;
  box.innerHTML = `
    <div class="bg-emerald-50 border border-emerald-200 rounded p-2 flex items-center gap-2 flex-wrap">
      <div class="flex-1 min-w-[160px]">${escapeHtml(employee.name)} — Cấp ${stage.index + 1}: ${escapeHtml(stage.name)}${suggest}</div>
      ${revokeHTML}
      ${!canDecideTraining(username) ? (username === currentUser.username ? TRAINING_SELF_NOTE : '') : `<button data-op="confirmCareerPathAction" data-arg0="${pathId}" data-arg1="${stage.index}" class="bg-emerald-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-emerald-700 whitespace-nowrap">Xác Nhận Cấp ${stage.index + 1}</button>`}
    </div>`;
}

// Thu hồi 1 mốc xác nhận lộ trình thăng tiến đã bấm nhầm (9/2026) — bản ghi vào Thùng Rác ở server, ở
// client chỉ cần gỡ khỏi DB.careerPathConfirmations rồi vẽ lại đúng khối tra cứu của lộ trình đó.
async function revokeCareerPathConfirmationAction(confirmationId, pathId) {
  if (!confirm('Thu hồi mốc xác nhận này?\n\nNhân viên sẽ quay lại trạng thái CHƯA được xác nhận cấp bậc đó (có thể xác nhận lại sau).')) return;
  try {
    await callRecordAction('careerPathConfirmations', confirmationId, 'revoke', {});
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.careerPathConfirmations = DB.careerPathConfirmations.filter(c => c.id !== confirmationId);
  logSystemAction('INTERNAL', 'REVOKE_CAREER_PATH_CONFIRM', `Thu hồi mốc xác nhận lộ trình thăng tiến [id ${confirmationId}]`, 'SUCCESS');
  alert('✅ Đã thu hồi mốc xác nhận!');
  renderCareerPaths();
  renderCpEmployeeStageLookup(pathId);
}

async function confirmCareerPathAction(pathId, stageIndex) {
  const usernameInput = document.getElementById(`cpConfirmUsername_${pathId}`);
  const username = (usernameInput?.value || '').trim();
  if (!username) return alert('Vui lòng nhập username nhân viên cần xác nhận!');
  let confirmation;
  try {
    const result = await callRecordAction('careerPaths', pathId, 'confirm', { username, stageIndex });
    confirmation = result.confirmation;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.careerPathConfirmations.unshift(confirmation);
  logSystemAction('INTERNAL', 'CONFIRM_CAREER_PATH', `Xác nhận nhân viên [${username}] hoàn thành Cấp ${stageIndex + 1} của lộ trình [id ${pathId}]`, 'SUCCESS');
  alert(`✅ Đã xác nhận ${confirmation.name} hoàn thành Cấp ${stageIndex + 1}: ${confirmation.stageName}!`);
  renderCareerPaths();
}

function deleteCareerPath(id) {
  if (!confirm('Xóa lộ trình thăng tiến này?')) return;
  callRecordAction('careerPaths', id, 'delete', {}).then(() => {
    DB.careerPaths = DB.careerPaths.filter(p => p.id !== id);
    logSystemAction('INTERNAL', 'DELETE_CAREER_PATH', `Xóa lộ trình thăng tiến [id ${id}]`, 'SUCCESS');
    renderCareerPaths();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// ---------- ĐÀO TẠO TÂN BINH (Đợt 6) ----------
// Hạn Giai đoạn 1 (Ngày 1-7)/2 (Ngày 8-21)/3 (mốc Ngày 59, không phải khoảng) tính SỐNG từ
// progress.startDate (đã snapshot lúc phân công — KHÔNG đọc lại user.startDate) mỗi lần render, cùng
// tinh thần "không lưu cái tính được" của sessionState/"Sắp hết hạn" tuyển dụng đã có sẵn trong app.
const ONBOARDING_STAGE1_DAYS = 7, ONBOARDING_STAGE2_DAYS = 21, ONBOARDING_STAGE3_DAYS = 59;
const ONBOARDING_DUE_SOON_DAYS = 2; // còn <= 2 ngày tới hạn -> "Sắp đến hạn"

function onboardingAddDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d;
}
function onboardingMilestoneStatus(deadline, isDone) {
  if (isDone) return { key: 'DONE', label: 'Hoàn thành' };
  const daysLeft = (deadline.getTime() - Date.now()) / 86400000;
  if (daysLeft < 0) return { key: 'OVERDUE', label: 'Quá hạn' };
  if (daysLeft <= ONBOARDING_DUE_SOON_DAYS) return { key: 'DUE_SOON', label: 'Sắp đến hạn' };
  return { key: 'NOT_DUE', label: 'Chưa đến hạn' };
}
// Trả về null nếu progress không có startDate hợp lệ (hồ sơ lẽ ra không thể tồn tại — server đã chặn
// tạo mới khi nhân viên chưa có startDate — nhưng vẫn phòng vệ ở đây cho chắc).
function computeOnboardingMilestones(progress) {
  if (!progress?.startDate) return null;
  const stage1Deadline = onboardingAddDays(progress.startDate, ONBOARDING_STAGE1_DAYS);
  const stage2Deadline = onboardingAddDays(progress.startDate, ONBOARDING_STAGE2_DAYS);
  const stage3Deadline = onboardingAddDays(progress.startDate, ONBOARDING_STAGE3_DAYS);
  return {
    stage1: { deadline: stage1Deadline, status: onboardingMilestoneStatus(stage1Deadline, progress.stage1Result != null) },
    stage2: { deadline: stage2Deadline, status: onboardingMilestoneStatus(stage2Deadline, progress.stage2Result != null) },
    stage3: { deadline: stage3Deadline, status: onboardingMilestoneStatus(stage3Deadline, progress.stage3Evaluation != null) }
  };
}
const ONBOARDING_STATUS_BADGE_CLASS = { OVERDUE: 'bg-red-100 text-red-700', DUE_SOON: 'bg-amber-100 text-amber-700', NOT_DUE: 'bg-gray-100 text-gray-600' };
// Badge hiển thị cho 1 giai đoạn (1/2/3) — nếu đã có kết quả thì ưu tiên hiện Đạt/Không đạt (màu rõ ràng
// hơn hẳn nhãn "Hoàn thành" trung tính), chưa có kết quả thì hiện nhãn hạn tính sống ở trên.
function onboardingStageBadgeHTML(stageNum, progress, milestones) {
  const resultField = stageNum === 3 ? 'stage3Evaluation' : `stage${stageNum}Result`;
  const result = progress[resultField];
  const m = milestones ? milestones[`stage${stageNum}`] : null;
  let resultHTML;
  // Giai đoạn 1/2 chỉ còn 2 trạng thái: chưa/đã được Nhân Sự CONFIRMED (nội dung nhập tay, không còn
  // gắn Chương Trình/bài thi nào — xem chú thích đầu internalSection.html). Giai đoạn 3 giữ nguyên
  // Đạt/Không đạt (đánh giá tự do, không đổi).
  if (stageNum !== 3 && result === 'CONFIRMED') resultHTML = `<span class="text-emerald-700 font-bold">✅ Đã xác nhận</span>`;
  // GĐ1 có gán "Lớp Học Tham Chiếu" (12/2026) có thêm trạng thái 'FAILED' (xem confirmOnboardingStage()
  // ở lib/recordActions.js) — PHẢI bắt riêng TRƯỚC nhánh fallback dưới, nếu không onboardingMilestoneStatus()
  // coi `stage1Result != null` là "đã xong" và hiện nhầm nhãn trung tính "Hoàn thành" cho 1 kết quả
  // THỰC RA là Không Hoàn Thành — gây hiểu lầm nghiêm trọng (badge nói "Hoàn thành" trong khi đúng ra
  // phải đỏ "Không hoàn thành").
  else if (stageNum !== 3 && result === 'FAILED') resultHTML = `<span class="text-red-600 font-bold">❌ Không hoàn thành</span>`;
  else if (stageNum === 3 && result === 'PASSED') resultHTML = `<span class="text-emerald-700 font-bold">✅ Đạt</span>`;
  else if (stageNum === 3 && result === 'FAILED') resultHTML = `<span class="text-red-600 font-bold">❌ Không đạt</span>`;
  else {
    const cls = m ? (ONBOARDING_STATUS_BADGE_CLASS[m.status.key] || 'bg-gray-100 text-gray-600') : 'bg-gray-100 text-gray-600';
    resultHTML = `<span class="text-[11px] px-1.5 py-0.5 rounded font-bold ${cls}">${m ? m.status.label : ''}</span>`;
  }
  const dateLabel = m ? m.deadline.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  return `<div>${resultHTML}</div><div class="text-[10px] text-gray-400">Hạn: ${dateLabel}</div>`;
}

// ---- Quản Lý Danh Mục Lộ Trình (Khối 1) ----
let editingOnboardingPathId = null;

function populateOnboardingPathSelects() {
  const pathOpts = DB.onboardingPaths.slice().sort((a, b) => b.id - a.id)
    .map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  const oaSel = document.getElementById('oaPathId'); if (oaSel) oaSel.innerHTML = pathOpts || `<option value="" disabled>-- Chưa có lộ trình nào, tạo ở khối trên --</option>`;
  // Tài Liệu Đào Tạo đính kèm GĐ1/GĐ2 (tuỳ chọn, 10/2026) — trainingDocuments KHÔNG bị Nhập Kế Hoạch
  // Đào Tạo từ Excel đẩy thêm dòng rác nào (chỉ trainingCourses mới bị, xem lịch sử ở đầu
  // internalSection.html), nên an toàn để dùng lại làm ô chọn tuỳ chọn ở đây.
  // Đổi từ <select multiple> (Ctrl+click, khó chọn nhiều) sang danh sách checkbox (12/2026, theo yêu
  // cầu người dùng) — mỗi tài liệu 1 dòng, 1 ô tích chọn riêng, không cần giữ phím Ctrl. KHÔNG cần
  // data-op-change gì cả — chỉ đọc input:checked lúc submit (collectOnboardingPathDocIds()), tương tự
  // cách <select> cũ chỉ đọc .selectedOptions lúc submit, không cần onchange nào.
  const docCheckboxesHTML = DB.trainingDocuments.slice().sort((a, b) => b.id - a.id)
    .map(d => `<label class="flex items-start gap-1.5 py-0.5 px-1 rounded hover:bg-gray-50 cursor-pointer"><input type="checkbox" value="${d.id}" class="mt-0.5"><span>${escapeHtml(d.category)} — ${escapeHtml(d.title)}</span></label>`).join('');
  const docCheckboxesEmptyHTML = `<p class="text-gray-400 italic px-1">-- Kho tài liệu đang trống --</p>`;
  const s1Doc = document.getElementById('opStage1DocIds'); if (s1Doc) s1Doc.innerHTML = docCheckboxesHTML || docCheckboxesEmptyHTML;
  const s2Doc = document.getElementById('opStage2DocIds'); if (s2Doc) s2Doc.innerHTML = docCheckboxesHTML || docCheckboxesEmptyHTML;
  // Lớp Học Tham Chiếu GĐ1 (tuỳ chọn, 10/2026) — trỏ vào 1 trainingClasses CÓ THẬT (không phải
  // trainingCourses — xem chú thích đầy đủ ở internalSection.html, tránh lặp lại lỗi "ngập lựa chọn
  // Nhập từ Excel" vừa vá).
  const classOpts = DB.trainingClasses.slice().sort((a, b) => b.id - a.id)
    .map(c => `<option value="${c.id}">${escapeHtml(c.title)} - ${escapeHtml(c.code || '')}</option>`).join('');
  const linkedClassSel = document.getElementById('opLinkedClassId');
  if (linkedClassSel) linkedClassSel.innerHTML = `<option value="">-- Không tham chiếu lớp học nào --</option>` + classOpts;
}

// Đọc danh sách docId đã tích chọn trong 1 khối checkbox (opStage1DocIds/opStage2DocIds) — thay cho
// .selectedOptions của <select multiple> cũ (xem populateOnboardingPathSelects() ở trên).
function collectOnboardingPathDocIds(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return [];
  return [...container.querySelectorAll('input[type="checkbox"]:checked')].map(c => Number(c.value));
}

async function submitOnboardingPath(e) {
  e.preventDefault();
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền quản lý lộ trình đào tạo tân binh!');
  let customData;
  try {
    customData = await collectDynamicFieldsData('ONBOARDING_PATH');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    name: document.getElementById('opName').value.trim(),
    stage1Criteria: document.getElementById('opStage1Criteria').value.trim(),
    stage2Criteria: document.getElementById('opStage2Criteria').value.trim(),
    stage3Criteria: document.getElementById('opStage3Criteria').value.trim(),
    stage1DocIds: collectOnboardingPathDocIds('opStage1DocIds'),
    stage2DocIds: collectOnboardingPathDocIds('opStage2DocIds'),
    linkedClassId: document.getElementById('opLinkedClassId').value,
    customData
  };
  try {
    if (editingOnboardingPathId) {
      const result = await callRecordAction('onboardingPaths', editingOnboardingPathId, 'edit', payload);
      const idx = DB.onboardingPaths.findIndex(p => p.id === editingOnboardingPathId);
      if (idx !== -1) DB.onboardingPaths[idx] = result.item;
      logSystemAction('INTERNAL', 'EDIT_ONBOARDING_PATH', `Sửa lộ trình đào tạo tân binh [${result.item.name}]`, 'SUCCESS');
      alert('✅ Đã cập nhật lộ trình đào tạo tân binh!');
      cancelEditOnboardingPath();
    } else {
      const result = await callCreateAction('onboardingPaths', payload);
      DB.onboardingPaths.unshift(result.item);
      logSystemAction('INTERNAL', 'CREATE_ONBOARDING_PATH', `Tạo lộ trình đào tạo tân binh [${result.item.name}]`, 'SUCCESS');
      alert('✅ Đã tạo lộ trình đào tạo tân binh thành công!');
      resetOnboardingPathForm();
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  renderOnboardingLms();
}

function openEditOnboardingPath(id) {
  const path = DB.onboardingPaths.find(p => p.id === id);
  if (!path) return;
  editingOnboardingPathId = id;
  populateOnboardingPathSelects();
  document.getElementById('opName').value = path.name;
  document.getElementById('opStage1Criteria').value = path.stage1Criteria || '';
  document.getElementById('opStage2Criteria').value = path.stage2Criteria || '';
  document.getElementById('opStage3Criteria').value = path.stage3Criteria || '';
  const stage1DocIds = new Set(path.stage1DocIds || []);
  const stage2DocIds = new Set(path.stage2DocIds || []);
  document.querySelectorAll('#opStage1DocIds input[type="checkbox"]').forEach(c => { c.checked = stage1DocIds.has(Number(c.value)); });
  document.querySelectorAll('#opStage2DocIds input[type="checkbox"]').forEach(c => { c.checked = stage2DocIds.has(Number(c.value)); });
  document.getElementById('opLinkedClassId').value = path.linkedClassId != null ? String(path.linkedClassId) : '';
  document.getElementById('opSubmitBtn').innerText = 'Lưu Thay Đổi';
  document.getElementById('opCancelEditBtn').classList.remove('hidden');
  setPane('training', 'OB_PATHS');
  document.getElementById('onboardingPathForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function cancelEditOnboardingPath() {
  editingOnboardingPathId = null;
  document.getElementById('onboardingPathForm').reset();
  document.getElementById('opSubmitBtn').innerText = 'Tạo Lộ Trình';
  document.getElementById('opCancelEditBtn').classList.add('hidden');
}
// resetOnboardingPathForm() — nút "↺ Làm Mới" (data-op="confirmAndResetForm" data-arg1=
// "resetOnboardingPathForm", xem core.js) VÀ luồng tạo lộ trình thành công ở trên. Hành vi cần có GIỐNG HỆT
// cancelEditOnboardingPath() ở trên (thoát Sửa dở dang nếu có + trắng form) — gọi lại thẳng hàm đó, cùng
// khuôn resetMeetingMinutesForm()/module-bienbanhop.js. Không có ô tải tệp nào ở form này.
function resetOnboardingPathForm() {
  cancelEditOnboardingPath();
}
function deleteOnboardingPath(id) {
  if (!confirm('Xóa lộ trình đào tạo tân binh này? Các phân công đã có cho nhân viên vẫn giữ nguyên dữ liệu (không bị xoá theo).')) return;
  callRecordAction('onboardingPaths', id, 'delete', {}).then(() => {
    DB.onboardingPaths = DB.onboardingPaths.filter(p => p.id !== id);
    logSystemAction('INTERNAL', 'DELETE_ONBOARDING_PATH', `Xóa lộ trình đào tạo tân binh [id ${id}]`, 'SUCCESS');
    renderOnboardingLms();
  }).catch(err => alert(`⛔ ${err.message}`));
}

function renderOnboardingPathsTable() {
  const list = DB.onboardingPaths.slice().sort((a, b) => b.id - a.id);
  document.getElementById('paginationContainer_onboardingPaths').innerHTML = buildPaginationBoxHTML('onboardingPaths', 'renderOnboardingPathsTable');
  const pageItems = paginateList('onboardingPaths', list, 'renderOnboardingPathsTable', 'lộ trình');
  const tbody = document.getElementById('onboardingPathsTableBody');
  if (!tbody) return;
  if (!pageItems.length) { tbody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-gray-400 italic">Chưa có lộ trình đào tạo tân binh nào.</td></tr>`; return; }
  const canManage = canManageTrainingLocal(currentUser);
  // Đợt sau (10/2026, theo yêu cầu người dùng): kèm đếm số Tài Liệu Đào Tạo đính kèm (docIds) ngay dưới
  // nội dung GĐ1/GĐ2 nếu có — thuần hiển thị tham khảo cho Nhân Sự biết lộ trình này đã gắn tài liệu gì.
  const criteriaCellHTML = (text, docIds) => {
    const base = text
      ? `<div class="max-w-xs truncate" title="${escapeHtml(text)}">${escapeHtml(text)}</div>`
      : `<span class="text-gray-400 italic">(chưa nhập)</span>`;
    const docCount = Array.isArray(docIds) ? docIds.length : 0;
    return base + (docCount ? `<div class="text-[11px] text-indigo-600 mt-0.5">📎 ${docCount} tài liệu đính kèm</div>` : '');
  };
  tbody.innerHTML = pageItems.map(p => {
    const actions = canManage ? `
      ${canDecideTraining() ? `<button data-op="openEditOnboardingPath" data-arg0="${p.id}" class="text-blue-600 font-bold hover:underline mr-2">Sửa</button>` : ''}
      <button data-op="deleteOnboardingPath" data-arg0="${p.id}" class="text-red-500 font-bold hover:underline">Xóa</button>` : '';
    const linkedClass = p.linkedClassId != null ? DB.trainingClasses.find(c => c.id === p.linkedClassId) : null;
    return `<tr class="hover:bg-gray-50">
      <td class="border p-2 font-bold">${escapeHtml(p.name)}${linkedClass ? `<div class="text-[11px] text-gray-400 font-normal mt-0.5">🔗 Tham chiếu: ${escapeHtml(linkedClass.code || '')} - ${escapeHtml(linkedClass.title)}</div>` : ''}</td>
      <td class="border p-2">${criteriaCellHTML(p.stage1Criteria, p.stage1DocIds)}</td>
      <td class="border p-2">${criteriaCellHTML(p.stage2Criteria, p.stage2DocIds)}</td>
      <td class="border p-2 max-w-xs truncate" title="${escapeHtml(p.stage3Criteria || '')}">${escapeHtml(p.stage3Criteria || '(chưa nhập)')}</td>
      <td class="border p-2 text-center whitespace-nowrap">${actions}</td>
    </tr>`;
  }).join('');
}

// Ô "Xác Nhận" Giai đoạn 1/2 trong bảng Phân Công (Khối 2, chỉ Nhân Sự canManage nhìn thấy) — Giai đoạn
// 1/2 giờ là nội dung NHẬP TAY (không còn gắn Chương Trình/kết quả thi ở Lớp Học, xem chú thích ở đầu
// internalSection.html), nên không còn gì để tự tính % — chỉ còn 1 nút Xác Nhận thuần tuý Nhân Sự tự
// quyết định, rỗng nếu giai đoạn đã CONFIRMED hoặc đang bị khoá tuần tự (Giai đoạn 2 cần Giai đoạn 1
// xong trước).
// GĐ1 của lộ trình có gán "Lớp Học Tham Chiếu" (linkedClassId, 12/2026, theo yêu cầu người dùng "phải
// có đánh giá hoàn thành hoặc không hoàn thành") — đổi nút "Xác Nhận" 1 chiều cũ sang 2 nút đánh giá
// Hoàn Thành/Không Hoàn Thành (vẫn Nhân Sự bấm, KHÔNG đổi sang quyền onboardingEvaluate/giám đốc siêu
// thị — xem confirmOnboardingStage() ở lib/recordActions.js). Lộ trình KHÔNG gán lớp (linkedClassId
// null) giữ NGUYÊN 1 nút "Xác Nhận" như cũ, không đổi gì.
function onboardingStageConfirmCellHTML(p, path, stageNum, canManage) {
  if (!canManage) return '';
  if (p[`stage${stageNum}Result`] === 'CONFIRMED') return '';
  if (stageNum === 2 && p.stage1Result !== 'CONFIRMED') return '';
  if (!canDecideTraining(p.employeeUsername)) return p.employeeUsername === currentUser.username ? `<div class="mt-1">${TRAINING_SELF_NOTE}</div>` : '';
  if (stageNum === 1 && path?.linkedClassId != null) {
    const failedNote = p.stage1Result === 'FAILED' ? `<div class="text-red-600 font-bold text-[10px]">❌ Không Hoàn Thành — có thể đánh giá lại</div>` : '';
    return `<div class="mt-1 space-y-1">${failedNote}<div class="flex gap-1">
      <button data-op="confirmOnboardingStageAction" data-arg0="${p.id}" data-arg1="${stageNum}" data-arg2="PASSED" class="bg-emerald-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-emerald-700">✅ Hoàn Thành</button>
      <button data-op="confirmOnboardingStageAction" data-arg0="${p.id}" data-arg1="${stageNum}" data-arg2="FAILED" class="bg-red-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-red-700">❌ Không Hoàn Thành</button>
    </div></div>`;
  }
  return `<div class="mt-1"><button data-op="confirmOnboardingStageAction" data-arg0="${p.id}" data-arg1="${stageNum}" class="bg-emerald-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-emerald-700">Xác Nhận GĐ${stageNum}</button></div>`;
}

// Đợt sau (10/2026, theo yêu cầu người dùng "Giai đoạn 1 sẽ link kết quả từ lớp Tân binh sang") — CHỈ
// hiển thị THAM KHẢO kết quả thi thật của nhân viên này ở ĐÚNG lớp học path.linkedClassId (nếu lộ
// trình có gán, xem opLinkedClassId ở form trên) — KHÔNG tự động xác nhận hộ, KHÔNG chặn/bắt buộc Nhân
// Sự phải theo kết quả này, Nhân Sự vẫn tự do bấm "Xác Nhận GĐ1" độc lập như trước. Trỏ vào 1
// trainingClasses CÓ THẬT (không phải danh mục trainingCourses) nên không lặp lại lỗi "ngập lựa chọn
// Nhập từ Excel" đã vá — chỉ áp dụng Giai đoạn 1 theo đúng yêu cầu (Giai đoạn 2 không có khái niệm này).
function onboardingLinkedClassResultHintHTML(p, path) {
  if (!path?.linkedClassId) return '';
  const cls = DB.trainingClasses.find(c => c.id === path.linkedClassId);
  if (!cls) return '';
  const reg = DB.trainingRegistrations.find(r => r.classId === cls.id && r.creator === p.employeeUsername && r.result !== 'CANCELLED');
  if (!reg) return `<div class="text-[10px] text-gray-400 italic mt-1">Chưa đăng ký lớp "${escapeHtml(cls.title)}"</div>`;
  const disp = getTrainingRegDisplayStatus(reg, cls);
  const cls2 = disp.key === 'DONE' ? (reg.result === 'PASSED' ? 'text-emerald-600' : 'text-red-600') : 'text-indigo-600';
  // Hiện kèm điểm số bài thi thật (12/2026, theo yêu cầu người dùng) — mirror ĐÚNG khuôn hiển thị điểm
  // đã có sẵn ở renderTrainingClasses() (` — ${r.score} điểm`, xem dòng ~3190) để Nhân Sự tham khảo điểm
  // CỤ THỂ (không chỉ Đạt/Không đạt) trước khi bấm Hoàn Thành/Không Hoàn Thành GĐ1. Điểm này đến từ CHÍNH
  // bài thi của lớp học (đã có SẴN từ lúc chấm bài/tự động chấm — xem setTrainingRegistrationResult()/
  // applyAutoGradedTestResult() ở lib/recordActions.js), KHÔNG do Nhân Sự tự nhập/tự tính ở đây.
  const scoreSuffix = disp.key === 'DONE' && reg.score != null ? ` — ${reg.score} điểm` : '';
  return `<div class="text-[10px] ${cls2} font-bold mt-1">🧪 ${escapeHtml(cls.title)}: ${escapeHtml(disp.label)}${disp.sub ? ` (${escapeHtml(disp.sub)})` : ''}${scoreSuffix}</div>`;
}

// ---- Phân Công (Khối 2) ----
let onboardingEmployeesCache = [];
function populateOnboardingEmployeesDatalist() {
  onboardingEmployeesCache = (DB.users || []).filter(u => u.active !== false);
  sddSetOptions('onboardingEmployeesDatalist', onboardingEmployeesCache.map(u => `${u.name} (${u.username})`));
}
// Cùng khuôn resolveUniformEmployeeInput() (đã có sẵn cho Đồng Phục) — khớp text "Tên (tài_khoản)" đang
// gõ với đúng 1 tài khoản còn hiệu lực -> ghi username vào ô ẩn.
function resolveOnboardingEmployeeInput() {
  const raw = document.getElementById('oaEmployeeInput').value;
  const m = raw.match(/\(([^()]+)\)\s*$/);
  const username = m ? m[1].trim() : '';
  const found = onboardingEmployeesCache.some(u => u.username === username);
  document.getElementById('oaEmployeeUsername').value = found ? username : '';
}

async function submitOnboardingAssignment() {
  if (!canManageTrainingLocal(currentUser)) return alert('⛔ Bạn không có quyền phân công lộ trình đào tạo tân binh!');
  const employeeUsername = document.getElementById('oaEmployeeUsername').value;
  if (!employeeUsername) return alert('Vui lòng gõ và chọn đúng 1 nhân viên từ danh sách gợi ý!');
  const pathId = Number(document.getElementById('oaPathId').value);
  if (!pathId) return alert('Vui lòng chọn lộ trình đào tạo tân binh!');
  let newProgress;
  try {
    const result = await callCreateAction('onboardingProgress', { employeeUsername, pathId });
    newProgress = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.onboardingProgress.unshift(newProgress);
  logSystemAction('INTERNAL', 'ASSIGN_ONBOARDING', `Phân công lộ trình tân binh [${newProgress.pathName}] cho [${newProgress.employeeUsername}]`, 'SUCCESS');
  alert(`✅ Đã phân công lộ trình "${newProgress.pathName}" cho ${newProgress.employeeName}!`);
  document.getElementById('oaEmployeeInput').value = '';
  document.getElementById('oaEmployeeUsername').value = '';
  renderOnboardingLms();
}

function deleteOnboardingProgress(id) {
  if (!confirm('Xóa dòng phân công đào tạo tân binh này?')) return;
  callRecordAction('onboardingProgress', id, 'delete', {}).then(() => {
    DB.onboardingProgress = DB.onboardingProgress.filter(p => p.id !== id);
    logSystemAction('INTERNAL', 'DELETE_ONBOARDING_PROGRESS', `Xóa phân công đào tạo tân binh [id ${id}]`, 'SUCCESS');
    renderOnboardingLms();
  }).catch(err => alert(`⛔ ${err.message}`));
}

// Nhân Sự xác nhận hoàn thành Giai đoạn 1/2 (Đợt 8) — server chốt lại điều kiện (đủ chương trình bắt
// buộc đã Đạt qua lớp có bài test + gác tuần tự Giai đoạn 2 cần Giai đoạn 1), client chỉ gọi action.
// evaluation (12/2026, tuỳ chọn — chỉ gửi kèm khi bấm 1 trong 2 nút Hoàn Thành/Không Hoàn Thành của GĐ1
// có gán "Lớp Học Tham Chiếu", xem onboardingStageConfirmCellHTML() ở trên) — undefined cho mọi trường
// hợp khác (giữ nguyên hành vi "Xác Nhận" 1 chiều cũ, xem confirmOnboardingStage() ở lib/recordActions.js).
async function confirmOnboardingStageAction(progressId, stage, evaluation) {
  const confirmMsg = evaluation === 'FAILED'
    ? `Xác nhận nhân viên KHÔNG HOÀN THÀNH Giai đoạn ${stage}?`
    : evaluation === 'PASSED'
    ? `Xác nhận nhân viên ĐÃ HOÀN THÀNH Giai đoạn ${stage}?`
    : `Xác nhận nhân viên đã hoàn thành Giai đoạn ${stage}?`;
  if (!confirm(confirmMsg)) return;
  let updated;
  try {
    const payload = evaluation ? { stage, evaluation } : { stage };
    const result = await callRecordAction('onboardingProgress', progressId, 'confirm-stage', payload);
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.onboardingProgress.findIndex(p => p.id === progressId);
  if (idx !== -1) DB.onboardingProgress[idx] = updated;
  const logNote = evaluation === 'FAILED' ? 'KHÔNG hoàn thành' : 'hoàn thành';
  logSystemAction('INTERNAL', 'CONFIRM_ONBOARDING_STAGE', `Đánh giá ${logNote} Giai đoạn ${stage} đào tạo tân binh [${updated.employeeUsername}]`, 'SUCCESS');
  alert(evaluation === 'FAILED' ? `✅ Đã ghi nhận KHÔNG hoàn thành Giai đoạn ${stage}.` : `✅ Đã xác nhận hoàn thành Giai đoạn ${stage}!`);
  renderOnboardingLms();
}

function renderOnboardingProgressTable() {
  const list = DB.onboardingProgress.slice().sort((a, b) => b.id - a.id);
  document.getElementById('paginationContainer_onboardingProgress').innerHTML = buildPaginationBoxHTML('onboardingProgress', 'renderOnboardingProgressTable');
  const pageItems = paginateList('onboardingProgress', list, 'renderOnboardingProgressTable', 'phân công');
  const tbody = document.getElementById('onboardingProgressTableBody');
  if (!tbody) return;
  if (!pageItems.length) { tbody.innerHTML = `<tr><td colspan="8" class="text-center p-4 text-gray-400 italic">Chưa có nhân viên nào được phân công.</td></tr>`; return; }
  const canManage = canManageTrainingLocal(currentUser);
  tbody.innerHTML = pageItems.map(p => {
    const path = DB.onboardingPaths.find(x => x.id === p.pathId);
    const m = computeOnboardingMilestones(p);
    const canIssue = p.stage1Result === 'CONFIRMED' && p.stage2Result === 'CONFIRMED' && p.stage3Evaluation === 'PASSED';
    let certCell;
    if (p.certificateIssued) certCell = `<button data-op="downloadOnboardingCertificatePdf" data-arg0="${p.id}" class="text-indigo-600 font-bold hover:underline">⬇️ Tải Lại</button>`;
    else if (canIssue && !canDecideTraining(p.employeeUsername)) certCell = p.employeeUsername === currentUser.username ? TRAINING_SELF_NOTE : '<span class="text-gray-500 italic">Chờ cấp chứng chỉ</span>';
    else if (canIssue) certCell = `<button data-op="issueOnboardingCertificateAction" data-arg0="${p.id}" class="bg-emerald-600 text-white px-2 py-1 rounded font-bold hover:bg-emerald-700">🎓 Cấp Chứng Chỉ</button>`;
    else certCell = `<span class="text-gray-400 italic">Chưa đủ điều kiện</span>`;
    return `<tr class="hover:bg-gray-50">
      <td class="border p-2">${escapeHtml(p.employeeName)}<div class="text-gray-400">(${escapeHtml(p.employeeUsername)})</div></td>
      <td class="border p-2">${escapeHtml(p.pathName)}</td>
      <td class="border p-2">${p.startDate ? escapeHtml(new Date(p.startDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })) : ''}</td>
      <td class="border p-2 text-center">${onboardingStageBadgeHTML(1, p, m)}${canManage ? onboardingLinkedClassResultHintHTML(p, path) : ''}${onboardingStageConfirmCellHTML(p, path, 1, canManage)}</td>
      <td class="border p-2 text-center">${onboardingStageBadgeHTML(2, p, m)}${onboardingStageConfirmCellHTML(p, path, 2, canManage)}</td>
      <td class="border p-2 text-center">${onboardingStageBadgeHTML(3, p, m)}</td>
      <td class="border p-2 text-center">${certCell}</td>
      <td class="border p-2 text-center">${currentUser.perms?.admin ? `<button data-op="deleteOnboardingProgress" data-arg0="${p.id}" class="text-red-500 font-bold hover:underline">Xóa</button>` : ''}</td>
    </tr>`;
  }).join('');
}

// ---- Lộ Trình Tân Binh Của Tôi (Khối 3) ----

// LỖI ĐÃ VÁ (10/2026) — trước đây hiển thị danh sách Chương Trình Học bắt buộc kèm dấu Đạt/chưa Đạt dựa
// theo kết quả thi ở Lớp Học (xem lịch sử ở chú thích đầu internalSection.html). Giai đoạn 1/2 giờ là
// nội dung NHẬP TAY thuần tuý (path.stage1Criteria/stage2Criteria), không còn gắn Chương Trình/Lớp Học
// nào — chỉ còn hiển thị ĐÚNG nội dung đó, Nhân Sự tự theo dõi thực tế rồi xác nhận. Đợt sau (10/2026,
// theo yêu cầu người dùng): có thể kèm thêm 1-nhiều Tài Liệu Đào Tạo đính kèm (docIds, trainingDocuments
// — KHÁC hẳn trainingCourses từng gây lỗi "ngập lựa chọn Nhập từ Excel" ở trên) — thuần tham khảo, dùng
// lại ĐÚNG trainingDocOpenLinkHTML() (Xem Tài Liệu/Xem Video, cùng theo dõi tiến độ như Kho Tài Liệu).
function onboardingStageCriteriaHTML(criteria, docIds) {
  const criteriaHTML = criteria
    ? `<div class="text-xs text-gray-700 whitespace-pre-line">${escapeHtml(criteria)}</div>`
    : '<div class="text-xs text-gray-400 italic">Chưa nhập nội dung.</div>';
  const docs = (Array.isArray(docIds) ? docIds : []).map(id => DB.trainingDocuments.find(d => d.id === id)).filter(Boolean);
  if (!docs.length) return criteriaHTML;
  const docsHTML = `<div class="flex flex-wrap gap-1 mt-2">${docs.map(d => `
    <div class="border rounded p-1.5 bg-gray-50">
      <div class="text-[11px] font-semibold text-gray-700">${escapeHtml(d.title)}</div>
      ${trainingDocOpenLinkHTML(d)}
    </div>`).join('')}</div>`;
  return criteriaHTML + docsHTML;
}

function renderMyOnboardingCardHTML(p) {
  const path = DB.onboardingPaths.find(x => x.id === p.pathId);
  const m = computeOnboardingMilestones(p);
  const stage1Content = onboardingStageCriteriaHTML(path?.stage1Criteria, path?.stage1DocIds);
  const stage2Content = onboardingStageCriteriaHTML(path?.stage2Criteria, path?.stage2DocIds);
  const stageHint = `<div class="text-xs text-gray-500 italic">Hoàn thành nội dung trên trong thực tế — Nhân Sự sẽ xác nhận khi đã đủ.</div>`;

  // 'FAILED' (12/2026, chỉ xảy ra với GĐ1 có gán "Lớp Học Tham Chiếu" — xem confirmOnboardingStage() ở
  // lib/recordActions.js) PHẢI bắt riêng, nếu không rơi vào stageHint khiến nhân viên tưởng NHẦM là
  // "chưa được đánh giá" trong khi thực ra ĐÃ bị đánh giá Không Hoàn Thành.
  const stage1Note = p.stage1Result === 'CONFIRMED'
    ? `<div class="text-xs text-emerald-700 font-bold">✅ Đã được Nhân Sự xác nhận hoàn thành</div>`
    : p.stage1Result === 'FAILED'
    ? `<div class="text-xs text-red-600 font-bold">❌ Nhân Sự đánh giá CHƯA hoàn thành — sẽ được đánh giá lại sau</div>`
    : stageHint;
  const stage2Locked = p.stage1Result !== 'CONFIRMED';
  const stage2Note = p.stage2Result === 'CONFIRMED'
    ? `<div class="text-xs text-emerald-700 font-bold">✅ Đã được Nhân Sự xác nhận hoàn thành</div>`
    : stage2Locked
      ? `<div class="text-xs text-gray-400 italic">🔒 Cần hoàn thành Giai đoạn 1 trước</div>`
      : stageHint;

  const stage3HTML = p.stage3Evaluation != null
    ? `<div class="${p.stage3Evaluation === 'PASSED' ? 'text-emerald-700' : 'text-red-600'} font-bold text-xs">${p.stage3Evaluation === 'PASSED' ? '✅ Đạt' : '❌ Không đạt'} — đánh giá bởi ${escapeHtml(p.stage3EvaluatedByName || '')}</div>${p.stage3Note ? `<div class="text-xs text-gray-600 italic mt-1">"${escapeHtml(p.stage3Note)}"</div>` : ''}`
    : `<div class="text-xs text-gray-500 italic">Chờ quản lý trực tiếp đánh giá.</div>`;

  const overdueWarning = (m && (m.stage1.status.key === 'OVERDUE' || m.stage2.status.key === 'OVERDUE'))
    ? `<div class="bg-red-100 border border-red-300 text-red-700 text-xs font-bold rounded p-2">⚠️ Bạn đang trễ hạn 1 hoặc nhiều giai đoạn — vui lòng hoàn thành sớm nhất có thể!</div>` : '';

  const certHTML = p.certificateIssued
    ? `<button data-op="downloadOnboardingCertificatePdf" data-arg0="${p.id}" class="bg-amber-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-600 flex-shrink-0">🏆 Tải Chứng Chỉ Hoàn Thành</button>`
    : '';

  return `<div class="bg-white rounded border p-3 space-y-3">
    <div class="flex justify-between items-start flex-wrap gap-2">
      <div>
        <div class="font-bold text-indigo-900">${escapeHtml(p.pathName)}</div>
        <div class="text-xs text-gray-500">Ngày vào làm: ${p.startDate ? escapeHtml(new Date(p.startDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })) : ''}</div>
      </div>
      ${certHTML}
    </div>
    ${overdueWarning}
    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div class="border rounded p-2 space-y-2">
        <div class="font-bold text-xs text-gray-700 flex justify-between items-center">Giai Đoạn 1 (Ngày 1-7) ${onboardingStageBadgeHTML(1, p, m)}</div>
        ${stage1Content}
        <div>${stage1Note}</div>
      </div>
      <div class="border rounded p-2 space-y-2">
        <div class="font-bold text-xs text-gray-700 flex justify-between items-center">Giai Đoạn 2 (Ngày 8-21) ${onboardingStageBadgeHTML(2, p, m)}</div>
        ${stage2Content}
        <div>${stage2Note}</div>
      </div>
      <div class="border rounded p-2 space-y-2">
        <div class="font-bold text-xs text-gray-700 flex justify-between items-center">Giai Đoạn 3 (đến Ngày 59) ${onboardingStageBadgeHTML(3, p, m)}</div>
        <div class="text-xs text-gray-600">${escapeHtml(path?.stage3Criteria || '')}</div>
        ${stage3HTML}
      </div>
    </div>
  </div>`;
}

function renderMyOnboarding() {
  const mine = DB.onboardingProgress.filter(p => p.employeeUsername === currentUser.username);
  const section = document.getElementById('myOnboardingSection');
  section.classList.toggle('hidden', mine.length === 0);
  if (!mine.length) return;
  document.getElementById('myOnboardingContainer').innerHTML = mine.map(renderMyOnboardingCardHTML).join('');
}

// ---- Đánh Giá Giai Đoạn 3 (Khối 4) ----
// Mirror ĐÚNG idiom uniformStoreManage/item.dept (lib/recordViewScope.js) — chỉ dùng để LỌC hiển thị ở
// client, chốt chặn thật sự vẫn ở server (evaluateOnboardingStage3(), lib/recordActions.js).
function canEvaluateOnboardingStage3Local(user, traineeUser) {
  return !!(user?.perms?.onboardingEvaluate && traineeUser && traineeUser.dept === user.dept && traineeUser.username !== user.username);
}

function pendingOnboardingStage3() {
  return (DB.onboardingProgress || []).filter(p => {
    if (p.stage3Evaluation != null) return false;
    if (p.stage1Result !== 'CONFIRMED' || p.stage2Result !== 'CONFIRMED') return false;
    const traineeUser = DB.users.find(u => u.username === p.employeeUsername);
    return canEvaluateOnboardingStage3Local(currentUser, traineeUser);
  });
}
function renderOnboardingStage3Queue() {
  const canSeeSection = !!currentUser.perms?.onboardingEvaluate;
  const section = document.getElementById('onboardingStage3Section');
  section.classList.toggle('hidden', !canSeeSection);
  if (!canSeeSection) { document.getElementById('onboardingStage3QueueContainer').innerHTML = ''; moduleRefreshLastUpdatedLabel('onboardingStage3LastUpdated', 'internalHub'); return; }
  renderPaneBar('training');
  const queue = pendingOnboardingStage3();
  // Danh sách "đánh giá LẠI" (9/2026) — hồ sơ đã bị chấm Không Đạt trước đây: trước khi có
  // reevaluateOnboardingStage3() (lib/recordActions.js) đây là ngõ cụt vĩnh viễn (không cấp được chứng
  // chỉ, cũng không đánh giá lại được). Chỉ hiện khi CHƯA cấp chứng chỉ, cùng phạm vi quyền với hàng chờ
  // đánh giá lần đầu ở trên.
  const failedQueue = DB.onboardingProgress.filter(p => {
    if (p.stage3Evaluation !== 'FAILED' || p.certificateIssued) return false;
    const traineeUser = DB.users.find(u => u.username === p.employeeUsername);
    return canEvaluateOnboardingStage3Local(currentUser, traineeUser);
  });
  const container = document.getElementById('onboardingStage3QueueContainer');
  if (!queue.length && !failedQueue.length) { container.innerHTML = `<div class="text-xs text-gray-500 italic bg-white rounded border p-3">Không có nhân viên nào đang chờ bạn đánh giá Giai đoạn 3.</div>`; moduleRefreshLastUpdatedLabel('onboardingStage3LastUpdated', 'internalHub'); return; }
  const failedHTML = failedQueue.map(p => {
    const path = DB.onboardingPaths.find(x => x.id === p.pathId);
    return `<div class="bg-white rounded border border-red-200 p-3 space-y-2">
      <div class="font-bold text-gray-800">${escapeHtml(p.employeeName)} <span class="text-gray-400 font-normal">(${escapeHtml(p.employeeUsername)})</span> — ${escapeHtml(p.pathName)} <span class="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700">❌ Đã đánh giá Không Đạt</span></div>
      <div class="text-xs text-gray-600"><b>Tiêu chí đánh giá:</b> ${escapeHtml(path?.stage3Criteria || '(chưa nhập)')}</div>
      ${p.stage3Note ? `<div class="text-xs text-gray-600 italic">Nhận xét lần trước: "${escapeHtml(p.stage3Note)}"</div>` : ''}
      <textarea id="os3ReNote_${p.id}" placeholder="Lý do/nhận xét cho lần đánh giá lại (bắt buộc)..." class="w-full border p-1.5 rounded text-xs h-16"></textarea>
      <div class="flex gap-2">
        <button data-op="submitOnboardingStage3Reevaluation" data-arg0="${p.id}" data-arg1="PASSED" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">🔄 Đánh Giá Lại: Đạt</button>
        <button data-op="submitOnboardingStage3Reevaluation" data-arg0="${p.id}" data-arg1="FAILED" class="bg-red-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-600">🔄 Đánh Giá Lại: Không Đạt</button>
      </div>
    </div>`;
  }).join('');
  container.innerHTML = queue.map(p => {
    const path = DB.onboardingPaths.find(x => x.id === p.pathId);
    return `<div class="bg-white rounded border p-3 space-y-2">
      <div class="font-bold text-gray-800">${escapeHtml(p.employeeName)} <span class="text-gray-400 font-normal">(${escapeHtml(p.employeeUsername)})</span> — ${escapeHtml(p.pathName)}</div>
      <div class="text-xs text-gray-600"><b>Tiêu chí đánh giá:</b> ${escapeHtml(path?.stage3Criteria || '(chưa nhập)')}</div>
      <textarea id="os3Note_${p.id}" placeholder="Ghi chú đánh giá (tuỳ chọn)..." class="w-full border p-1.5 rounded text-xs h-16"></textarea>
      <div class="flex gap-2">
        <button data-op="submitOnboardingStage3Evaluation" data-arg0="${p.id}" data-arg1="PASSED" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Đạt</button>
        <button data-op="submitOnboardingStage3Evaluation" data-arg0="${p.id}" data-arg1="FAILED" class="bg-red-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-600">❌ Không Đạt</button>
      </div>
    </div>`;
  }).join('') + failedHTML;
  moduleRefreshLastUpdatedLabel('onboardingStage3LastUpdated', 'internalHub');
}

// "🔄 Làm Mới" TAY cho Hàng Chờ Giai Đoạn 3 (Onboarding LMS) — mirror ĐÚNG refreshApprovalHubManually()
// (core-approvalhub.js)/refreshVpp() (module-vpp.js): dùng refreshModuleScreen() dùng chung của core.js,
// PHẢI truyền opts.lazyGroup: 'internalHub' vì onboardingProgress/onboardingPaths thuộc nhóm lazy này
// (LAZY_DATA_GROUPS, routes/data.js).
async function refreshOnboardingStage3Queue() {
  await refreshModuleScreen(document.getElementById('onboardingStage3RefreshBtn'), renderOnboardingStage3Queue, { lazyGroup: 'internalHub' });
  moduleRefreshLastUpdatedLabel('onboardingStage3LastUpdated', 'internalHub');
}

async function submitOnboardingStage3Evaluation(progressId, evaluation) {
  const note = document.getElementById(`os3Note_${progressId}`)?.value.trim() || '';
  if (!confirm(`Xác nhận đánh giá Giai đoạn 3: ${evaluation === 'PASSED' ? 'ĐẠT' : 'KHÔNG ĐẠT'}?`)) return;
  let updated;
  try {
    const result = await callRecordAction('onboardingProgress', progressId, 'evaluate-stage3', { evaluation, note });
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.onboardingProgress.findIndex(p => p.id === progressId);
  if (idx !== -1) DB.onboardingProgress[idx] = updated;
  logSystemAction('INTERNAL', 'EVALUATE_ONBOARDING_STAGE3', `Đánh giá Giai đoạn 3 đào tạo tân binh [${updated.employeeUsername}]: ${evaluation}`, 'SUCCESS');
  alert('✅ Đã ghi nhận đánh giá Giai đoạn 3!');
  renderOnboardingLms();
}

// Đánh giá LẠI 1 Giai đoạn 3 đã "Không đạt" (9/2026) — cùng khuôn hàm ngay trên, khác route + bắt buộc
// nhập lý do (server cũng chặn lại nếu để trống, xem reevaluateOnboardingStage3()).
async function submitOnboardingStage3Reevaluation(progressId, evaluation) {
  const note = document.getElementById(`os3ReNote_${progressId}`)?.value.trim() || '';
  if (!note) return alert('⛔ Vui lòng nhập lý do/nhận xét cho lần đánh giá lại.');
  if (!confirm(`Đánh giá LẠI Giai đoạn 3 cho nhân viên này: ${evaluation === 'PASSED' ? 'ĐẠT' : 'KHÔNG ĐẠT'}?\n\nKết quả cũ sẽ được lưu lại trong lịch sử đánh giá.`)) return;
  let updated;
  try {
    const result = await callRecordAction('onboardingProgress', progressId, 'reevaluate-stage3', { evaluation, note });
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.onboardingProgress.findIndex(p => p.id === progressId);
  if (idx !== -1) DB.onboardingProgress[idx] = updated;
  logSystemAction('INTERNAL', 'REEVALUATE_ONBOARDING_STAGE3', `Đánh giá lại Giai đoạn 3 đào tạo tân binh [${updated.employeeUsername}]: ${evaluation}`, 'SUCCESS');
  alert('✅ Đã ghi nhận kết quả đánh giá lại Giai đoạn 3!');
  renderOnboardingLms();
}

// ---- Cấp/Tải Chứng Chỉ Hoàn Thành ----
async function issueOnboardingCertificateAction(progressId) {
  if (!confirm('Cấp Chứng Chỉ Hoàn Thành Đào Tạo Tân Binh cho nhân viên này? (KHÔNG thể huỷ sau khi cấp)')) return;
  let updated;
  try {
    const result = await callRecordAction('onboardingProgress', progressId, 'issue-certificate', {});
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.onboardingProgress.findIndex(p => p.id === progressId);
  if (idx !== -1) DB.onboardingProgress[idx] = updated;
  logSystemAction('INTERNAL', 'ISSUE_ONBOARDING_CERT', `Cấp chứng chỉ hoàn thành đào tạo tân binh [${updated.employeeUsername}]`, 'SUCCESS');
  renderOnboardingLms();
  await downloadOnboardingCertificatePdf(progressId);
}

// PDF Chứng Chỉ Hoàn Thành — CÙNG kỹ thuật html2canvas+jsPDF với exportBudgetSummaryPdf() (xem baseline:
// đây là cơ chế PDF THẬT duy nhất của hệ thống, khác các "phiếu" HTML thuần dùng để in/tải ở module
// khác). Dựng lại HOÀN TOÀN từ dữ liệu progress hiện có mỗi lần bấm tải — KHÔNG lưu file PDF ở đâu cả,
// nên "Tải Lại" sau này luôn ra đúng 1 file giống hệt (chỉ phụ thuộc progress/path — 2 dữ liệu này không
// đổi sau khi đã cấp chứng chỉ vì issueOnboardingCertificate() chỉ cho cấp 1 lần).
const ONBOARDING_CERT_PAGE_W = 794;  // A4 @ 96dpi (px)
const ONBOARDING_CERT_PAGE_H = 1123;
async function downloadOnboardingCertificatePdf(progressId) {
  const p = DB.onboardingProgress.find(x => x.id === progressId);
  if (!p || !p.certificateIssued) return alert('⛔ Chứng chỉ chưa được cấp cho hồ sơ này.');
  try {
    await Promise.all([
      loadVendorScript('/vendor/html2canvas/html2canvas.min.js'),
      loadVendorScript('/vendor/jspdf/jspdf.umd.min.js')
    ]);
    const issuedDate = p.certificateIssuedAt ? new Date(p.certificateIssuedAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : new Date().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const stage = document.createElement('div');
    stage.style.cssText = `position:fixed;left:-10000px;top:0;width:${ONBOARDING_CERT_PAGE_W}px;height:${ONBOARDING_CERT_PAGE_H}px;background:#fff;color:#111;box-sizing:border-box;font-family:Arial,'Segoe UI',sans-serif;padding:70px 60px;text-align:center;border:10px double #92400e;`;
    stage.innerHTML = `
      <div data-style="font-size:14px;letter-spacing:3px;color:#6b7280;">HCRC WORKSPACE</div>
      <div data-style="font-size:26px;font-weight:bold;color:#92400e;margin-top:50px;">CHỨNG NHẬN HOÀN THÀNH ĐÀO TẠO TÂN BINH</div>
      <div data-style="font-size:14px;color:#374151;margin-top:50px;">Chứng nhận nhân viên</div>
      <div data-style="font-size:24px;font-weight:bold;color:#111827;margin-top:12px;">${escapeHtml(p.employeeName)}</div>
      <div data-style="font-size:13px;color:#6b7280;margin-top:4px;">(${escapeHtml(p.employeeUsername)})</div>
      <div data-style="font-size:14px;color:#374151;margin-top:30px;">đã hoàn thành lộ trình đào tạo tân binh</div>
      <div data-style="font-size:20px;font-weight:bold;color:#111827;margin-top:10px;">${escapeHtml(p.pathName)}</div>
      <div data-style="font-size:13px;color:#6b7280;margin-top:60px;">Ngày cấp: ${issuedDate}</div>
    `;
    applyDataStyles(stage);
    document.body.appendChild(stage);
    const canvas = await window.html2canvas(stage, { backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false });
    stage.remove();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'px', format: [ONBOARDING_CERT_PAGE_W, ONBOARDING_CERT_PAGE_H], compress: true });
    doc.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, ONBOARDING_CERT_PAGE_W, ONBOARDING_CERT_PAGE_H);
    const safeName = (p.employeeName || 'NhanVien').replace(/[\\/:*?"<>|]+/g, '_');
    doc.save(`ChungChiTanBinh_${safeName}.pdf`);
  } catch (err) {
    alert('⛔ Không tạo được PDF: ' + err.message);
  }
}


function renderOnboardingLms() {
  populateOnboardingPathSelects();
  populateOnboardingEmployeesDatalist();
  renderOnboardingPathsTable();
  renderOnboardingProgressTable();
  renderMyOnboarding();
  renderOnboardingStage3Queue();
}
