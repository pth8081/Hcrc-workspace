// ==========================================
// VĂN PHÒNG PHẨM — kỳ đăng ký (vppPeriods) + đăng ký của nhân viên (vppRegistrations). 3 sub-tab:
// Đăng Ký (ai cũng vào được) / Kỳ Đăng Ký + Báo Cáo Tổng Hợp (chỉ vppManage/admin).
// ==========================================
function canManageVpp(user) {
  return !!(user?.perms?.admin || user?.perms?.vppManage);
}

// Tổng tiền của 1 đăng ký (dùng chung cho form đăng ký hiện tổng realtime + báo cáo Tổng Hợp Theo
// Phòng Ban) — items đã snapshot đúng đơn giá của danh mục kỳ tại thời điểm chọn, mặt hàng chưa có
// đơn giá (price=null) coi như 0đ, không làm hỏng tổng của các mặt hàng khác.
function vppCalcItemsTotal(items) {
  return (items || []).reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 0), 0);
}

// Số nhân sự đang hoạt động (chưa bị khoá) của 1 phòng ban — dùng làm giá trị GỢI Ý ban đầu cho bảng
// "Nhân sự theo phòng ban" lúc tạo kỳ, admin vẫn sửa tay lại được (xem renderVppDeptHeadcountTable()).
function vppActiveHeadcountForDept(dept) {
  return DB.users.filter(u => u.dept === dept && u.active !== false && !isUserVppExcluded(u)).length;
}

// Mirror CHÍNH XÁC resolveVppDeptBudget() ở lib/vppCatalog.js (server) — CHỈ dùng để HIỂN THỊ ở báo cáo
// "Tổng Hợp Theo Phòng Ban" (renderVppReports()), KHÔNG phải nơi chặn thật (chặn thật luôn tính lại ở
// server dưới khoá vpp_dept_budget:<periodId>:<dept>, xem submitVppRegistration()/routes/records.js).
function vppResolveDeptBudgetClient(period, dept) {
  const rateOverride = period?.deptBudgetRates?.[dept];
  const rate = (typeof rateOverride === 'number' && rateOverride > 0) ? rateOverride : (Number(period?.perPersonBudget) || 0);
  const headcount = Number(period?.deptHeadcounts?.[dept]) || 0;
  return { rate, headcount, totalBudget: rate * headcount };
}

// TỪ v22.8: mức/người riêng theo phòng ban đổi cách nhập — thay vì 1 dòng/1 ô "Mức/Người" trong bảng
// (cồng kềnh khi nhiều phòng ban, mỗi lần đổi phải sửa từng ô), admin chọn 1 trong 2 chế độ:
// - DEFAULT (mặc định): 1 mức chung áp dụng TOÀN CÔNG TY, y hệt hành vi trước v22.5.
// - GROUPS: định nghĩa nhiều "Nhóm mức riêng" (vppRateGroups), mỗi nhóm gồm 1 mức tiền + chọn NHIỀU
//   phòng ban áp dụng (renderMultiSelectDropdown() dùng chung, core.js) — phòng chưa vào nhóm nào dùng
//   mức mặc định. Lúc Lưu, collectVppDeptBudgetRates() vẫn "xoè" ra ĐÚNG khuôn dữ liệu cũ
//   {dept: rate} (period.deptBudgetRates) — server (resolveVppDeptBudget(), lib/vppCatalog.js) và mọi
//   nơi đọc lại period đã lưu (báo cáo, resolveVppDeptBudget ở client...) KHÔNG cần sửa gì cả.
let vppRateMode = 'DEFAULT';
let vppRateGroups = []; // { id, rate, depts: [] } — chỉ tồn tại trong lúc điền form "Tạo Kỳ Đăng Ký Mới"
let vppRateGroupNextId = 1;

// Màu riêng cho từng nhóm (viền/nền card + chip multi-select + màu chữ ở bảng xem trước) — lặp vòng nếu
// nhiều hơn 5 nhóm, chỉ để phân biệt trực quan, không mang ý nghĩa nghiệp vụ gì.
const VPP_RATE_GROUP_COLORS = [
  { border: 'border-indigo-200', bg: 'bg-indigo-50', title: 'text-indigo-800', chip: 'bg-indigo-100 text-indigo-700', hover: 'hover:bg-indigo-50', text: 'text-indigo-700' },
  { border: 'border-emerald-200', bg: 'bg-emerald-50', title: 'text-emerald-800', chip: 'bg-emerald-100 text-emerald-700', hover: 'hover:bg-emerald-50', text: 'text-emerald-700' },
  { border: 'border-amber-200', bg: 'bg-amber-50', title: 'text-amber-800', chip: 'bg-amber-100 text-amber-700', hover: 'hover:bg-amber-50', text: 'text-amber-700' },
  { border: 'border-sky-200', bg: 'bg-sky-50', title: 'text-sky-800', chip: 'bg-sky-100 text-sky-700', hover: 'hover:bg-sky-50', text: 'text-sky-700' },
  { border: 'border-rose-200', bg: 'bg-rose-50', title: 'text-rose-800', chip: 'bg-rose-100 text-rose-700', hover: 'hover:bg-rose-50', text: 'text-rose-700' }
];
function vppRateGroupColor(idx) { return VPP_RATE_GROUP_COLORS[idx % VPP_RATE_GROUP_COLORS.length]; }

function setVppRateMode(mode) {
  vppRateMode = mode;
  const activeCls = 'flex-1 py-2 bg-orange-600 text-white';
  const inactiveCls = 'flex-1 py-2 bg-gray-100 text-gray-600';
  document.getElementById('btnVppRateModeDefault').className = mode === 'DEFAULT' ? activeCls : inactiveCls;
  document.getElementById('btnVppRateModeGroups').className = mode === 'GROUPS' ? activeCls : inactiveCls;
  document.getElementById('vppRateGroupsWrap').classList.toggle('hidden', mode !== 'GROUPS');
  document.getElementById('vppDefaultRateLabel').textContent = mode === 'GROUPS'
    ? 'Mức mặc định (VNĐ) — áp dụng cho phòng ban CHƯA chọn ở nhóm nào bên dưới'
    : 'Mức/Người (VNĐ) — áp dụng cho TẤT CẢ phòng ban (tuỳ chọn, để trống = không giới hạn)';
  if (mode === 'GROUPS' && !vppRateGroups.length) addVppRateGroup();
  renderVppDeptHeadcountTable();
}

// Tập hợp phòng ban đã thuộc nhóm KHÁC (khác excludeId) — dùng để loại khỏi danh sách tìm-chọn của 1
// nhóm, đảm bảo "mỗi phòng ban chỉ thuộc ĐÚNG 1 nhóm" ngay từ lúc chọn (không cần validate sau).
function vppRateGroupAssignedDepts(excludeId) {
  const set = new Set();
  vppRateGroups.forEach(g => { if (g.id !== excludeId) g.depts.forEach(d => set.add(d)); });
  return set;
}

function addVppRateGroup() {
  vppRateGroups.push({ id: vppRateGroupNextId++, rate: 0, depts: [] });
  renderVppRateGroupsList();
}

function removeVppRateGroup(id) {
  vppRateGroups = vppRateGroups.filter(g => g.id !== Number(id));
  renderVppRateGroupsList();
  renderVppDeptHeadcountTable();
}

function onVppRateGroupRateInput(id, input) {
  const g = vppRateGroups.find(x => x.id === Number(id));
  if (g) g.rate = getMoneyValue(input);
  renderVppDeptHeadcountTable();
}

function renderVppRateGroupsList() {
  const wrap = document.getElementById('vppRateGroupsList');
  if (!wrap) return;
  wrap.innerHTML = vppRateGroups.map((g, idx) => {
    const c = vppRateGroupColor(idx);
    return `
      <div class="border-2 ${c.border} ${c.bg} rounded-lg p-3 space-y-2">
        <div class="flex justify-between items-center">
          <span class="font-bold ${c.title} text-xs">🏷️ Nhóm mức riêng #${idx + 1}</span>
          <button type="button" data-op="removeVppRateGroup" data-arg0="${g.id}" class="text-red-500 text-xs font-bold hover:underline">🗑️ Xoá nhóm</button>
        </div>
        <div>
          <label class="block text-[11px] font-semibold text-gray-600 mb-1">Mức/Người (VNĐ) cho nhóm này</label>
          <input type="text" inputmode="numeric" value="${g.rate > 0 ? g.rate.toLocaleString('vi-VN') : ''}" placeholder="VD: 150.000" data-op-input="onVppRateGroupRateInput" data-arg0="${g.id}" data-arg-el="1" class="w-full border p-2 rounded font-bold money-input bg-white">
        </div>
        <div>
          <label class="block text-[11px] font-semibold text-gray-600 mb-1">Áp dụng cho các phòng ban (chọn nhiều)</label>
          <div id="vppRateGroupDeptSelect_${g.id}"></div>
        </div>
      </div>
    `;
  }).join('');
  vppRateGroups.forEach((g, idx) => {
    const c = vppRateGroupColor(idx);
    const excluded = vppRateGroupAssignedDepts(g.id);
    const availableDepts = vppParticipatingDeptsList().filter(d => !excluded.has(d));
    renderMultiSelectDropdown(`vppRateGroupDeptSelect_${g.id}`, availableDepts, g.depts, {
      placeholder: 'Tìm phòng ban để thêm...', emptyText: 'Chưa chọn phòng ban nào.',
      chipClass: c.chip, hoverClass: c.hover,
      onChange: (values) => { g.depts = values; renderVppDeptHeadcountTable(); }
    });
  });
}

// Mức áp dụng thật sự cho 1 phòng ban theo chế độ đang chọn — trả kèm groupIdx (-1 = đang dùng mức mặc
// định, KHÔNG thuộc nhóm nào) để renderVppDeptHeadcountTable() tô màu đúng nhóm ở bảng xem trước.
function vppEffectiveDeptRate(dept) {
  const defaultRate = getMoneyValue(document.getElementById('vppNewPeriodBudget'));
  if (vppRateMode === 'GROUPS') {
    const idx = vppRateGroups.findIndex(g => g.depts.includes(dept));
    if (idx !== -1 && vppRateGroups[idx].rate > 0) return { rate: vppRateGroups[idx].rate, groupIdx: idx };
  }
  return { rate: defaultRate, groupIdx: -1 };
}

// "Phòng Ban Tham Gia VPP" (vppParticipatingDepts, 11/2026 — theo yêu cầu người dùng, báo cáo kèm ảnh
// chụp: bảng "Nhân sự theo phòng ban" lúc Tạo Kỳ Đăng Ký hiện TOÀN BỘ DB.depts, kể cả phòng không bao
// giờ phát sinh đăng ký VPP, gây rác khi Danh Mục Phòng Ban có nhiều mục). Rỗng (mặc định, CHƯA ai cấu
// hình ở "🧩 Nhóm Quyền Đặc Biệt") -> giữ NGUYÊN hành vi cũ 100%, trả về ĐỦ DB.depts (KHÔNG tự thêm siêu
// thị nào). Admin chọn 1 danh sách cụ thể -> CHỈ trả về đúng các mục đã chọn (lọc thêm bớt nếu mục đã bị
// xoá khỏi Danh Mục Phòng Ban/Siêu Thị, tránh hiện "ma"). Dùng CHUNG cho cả bảng chính
// (renderVppDeptHeadcountTable()) lẫn ô chọn phòng ban của "Nhóm mức riêng" (renderVppRateGroupsList())
// — nhất quán, admin không chọn nhầm 1 phòng/siêu thị KHÔNG tham gia VPP vào nhóm mức riêng.
//
// SỬA 11/2026 (ĐỢT 2, theo yêu cầu người dùng "cho phép lọc thêm cả siêu thị"): đối chiếu `chosen` với CẢ
// DB.depts LẪN DB.stores (trước đây chỉ DB.depts — 1 siêu thị đã chọn trước đó, nếu có, sẽ bị lọc mất coi
// như "ma" dù thực ra vẫn tồn tại trong Danh Mục Siêu Thị). Nhân sự Siêu Thị có `user.dept` = đúng mã/tên
// siêu thị họ thuộc về (cùng quy ước `storeCode === user.dept` dùng xuyên suốt hệ thống), nên 1 khi tên
// siêu thị xuất hiện trong danh sách trả về ở đây, renderVppDeptHeadcountTable()/vppActiveHeadcountForDept()
// tự động đối chiếu đúng nhân sự siêu thị đó mà KHÔNG cần sửa gì thêm.
function vppParticipatingDeptsList() {
  const chosen = DB.vppParticipatingDepts || [];
  if (!chosen.length) return DB.depts;
  const validSet = new Set([...DB.depts, ...(DB.stores || [])]);
  return chosen.filter(d => validSet.has(d));
}

// Dựng bảng "Nhân sự theo phòng ban" — gọi lại mỗi khi đổi chế độ/mức mặc định/nhóm (không còn ô Mức/
// Người sửa tay ngay trong bảng như trước v22.8 nên render lại toàn bộ không lo mất focus đang gõ dở ở
// CHỖ KHÁC — chỉ giữ lại đúng giá trị Số Nhân Sự đã sửa tay trước đó, không reset về gợi ý ban đầu).
//
// SỬA 12/2026 (tính năng "Sửa Kỳ" — xem openVppEditPeriodForm()): khi đang SỬA 1 kỳ đã lưu, nếu
// deptHeadcounts của kỳ đó có phòng/siêu thị KHÔNG còn trong "Phòng Ban Tham Gia VPP" hiện tại (admin bớt
// đi SAU khi kỳ này đã tạo) — vẫn PHẢI giữ dòng đó trong bảng, không được âm thầm làm rơi mất số nhân
// sự/ngân sách đã lưu của kỳ khi bấm "Lưu Thay Đổi" (nếu không, Object.keys() phía collectVppDeptHeadcounts()
// đơn giản sẽ không còn dòng đó -> server ghi đè mất). Giá trị ban đầu (lần render đầu của phiên sửa,
// prevHeadcounts rỗng) ưu tiên lấy từ SỐ ĐÃ LƯU của kỳ (editingPeriod.deptHeadcounts), KHÔNG tính lại từ
// số nhân sự ĐANG hoạt động như lúc tạo mới (headcount lúc tạo kỳ là snapshot admin đã chốt, có thể khác
// số tài khoản thật hiện tại).
function renderVppDeptHeadcountTable() {
  const tbody = document.getElementById('vppDeptHeadcountBody');
  if (!tbody) return;
  const prevHeadcounts = {};
  tbody.querySelectorAll('tr').forEach(tr => {
    const dept = tr.dataset.vppDept;
    const hc = tr.querySelector('.vpp-headcount-input')?.value;
    if (dept !== undefined) prevHeadcounts[dept] = hc;
  });
  const editingPeriod = vppEditingPeriodId ? DB.vppPeriods.find(x => x.id === vppEditingPeriodId) : null;
  const baseDepts = vppParticipatingDeptsList();
  const ghostDepts = editingPeriod ? Object.keys(editingPeriod.deptHeadcounts || {}).filter(d => !baseDepts.includes(d)) : [];
  tbody.innerHTML = [...baseDepts, ...ghostDepts].map(dept => {
    const headcount = dept in prevHeadcounts
      ? Math.max(0, Math.round(Number(prevHeadcounts[dept]) || 0))
      : (editingPeriod && editingPeriod.deptHeadcounts?.[dept] != null ? editingPeriod.deptHeadcounts[dept] : vppActiveHeadcountForDept(dept));
    const { rate, groupIdx } = vppEffectiveDeptRate(dept);
    const deptBudget = rate * headcount;
    const rateColorCls = groupIdx === -1 ? 'text-gray-500 font-normal' : `font-bold ${vppRateGroupColor(groupIdx).text}`;
    return `
      <tr data-vpp-dept="${escapeHtml(dept)}">
        <td class="border p-1.5">${escapeHtml(dept)}</td>
        <td class="border p-1"><input type="number" min="0" step="1" value="${headcount}" data-op-input="onVppHeadcountInput" data-arg-el="0" class="vpp-headcount-input w-24 border p-1 rounded text-xs text-center"></td>
        <td class="border p-1.5 text-right text-xs ${rateColorCls}">${rate > 0 ? rate.toLocaleString('vi-VN') : '—'}</td>
        <td class="border p-1.5 text-right font-semibold text-orange-700 vpp-dept-budget-cell">${rate > 0 ? deptBudget.toLocaleString('vi-VN') + ' đ' : '—'}</td>
      </tr>`;
  }).join('');
}

// Sửa tay 1 dòng "Số Nhân Sự" -> chỉ cập nhật đúng ô "Ngân Sách Phòng Ban" của dòng đó.
function onVppHeadcountInput(input) {
  const tr = input.closest('tr');
  const { rate } = vppEffectiveDeptRate(tr?.dataset.vppDept);
  const headcount = Math.max(0, Math.round(Number(input.value) || 0));
  const cell = tr?.querySelector('.vpp-dept-budget-cell');
  if (cell) cell.textContent = rate > 0 ? `${(rate * headcount).toLocaleString('vi-VN')} đ` : '—';
}

// Đọc lại bảng "Nhân sự theo phòng ban" thành {dept: headcount} để gửi lên server lúc Tạo Kỳ Đăng Ký.
function collectVppDeptHeadcounts() {
  const out = {};
  document.querySelectorAll('#vppDeptHeadcountBody tr').forEach(tr => {
    const dept = tr.dataset.vppDept;
    const hcInput = tr.querySelector('.vpp-headcount-input');
    if (!dept || !hcInput) return;
    const n = Math.max(0, Math.round(Number(hcInput.value) || 0));
    if (n > 0) out[dept] = n;
  });
  return out;
}

// "Xoè" vppRateGroups (chế độ GROUPS) thành {dept: mức/người RIÊNG} — ĐÚNG khuôn dữ liệu cũ
// (period.deptBudgetRates) mà server (resolveVppDeptBudget(), lib/vppCatalog.js) đã đọc từ trước v22.8,
// không cần sửa gì phía server. Chế độ DEFAULT trả về {} (rỗng) — mọi phòng dùng thẳng
// period.perPersonBudget, khớp hành vi trước v22.5.
function collectVppDeptBudgetRates() {
  const out = {};
  if (vppRateMode === 'GROUPS') {
    vppRateGroups.forEach(g => {
      if (g.rate > 0) g.depts.forEach(dept => { out[dept] = g.rate; });
    });
  }
  return out;
}

// Kỳ coi là ĐANG MỞ nếu status=OPEN VÀ (không đặt ngày kết thúc HOẶC chưa qua ngày kết thúc) — khớp
// đúng điều kiện server kiểm tra ở lib/createValidation.js CREATE_MODULE_CONFIGS.vppRegistrations.
function vppPeriodIsOpen(p) {
  if (p.status !== 'OPEN') return false;
  if (!p.endDate) return true;
  return vppTodayStr() <= p.endDate;
}
// Ngày hôm nay theo giờ máy người dùng (toISOString() lấy giờ UTC, lệch một ngày trước 07:00 sáng).
function vppTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function vppPeriodNotStarted(p) { return !!p.startDate && vppTodayStr() < p.startDate; }

// Tab con của "📊 Báo Cáo" — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.vppReport = {
  barId: 'vppReportPaneBar', rootId: 'vppSubReports', tab: () => activeVppSubTab,
  panes: { REPORTS: [['DEPT', '🏢 Theo Phòng Ban'], ['ITEM', '📦 Theo Mặt Hàng']] }
};
// Form Kỳ đang mở hoặc đang cất bản nhập dở ở tab con "Tạo Kỳ Mới": không vẽ lại các trường bổ sung, tránh mất chữ đã gõ.
function vppPeriodFormInUse() {
  return isFormTabShown('vppNewPeriodFormWrap') || !!FORM_PANES.vppPeriod?.drafts?.FORM;
}
function setVppSubTab(subTab) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi tab con — xem setSystemSubTab().
  // "📊 Báo Cáo" giờ TÁCH RIÊNG khỏi "🗓️ Kỳ" (10/2026, đợt "checkbox phân quyền Báo Cáo theo module/tab/
  // sub-tab") — canSeeReports cộng thêm vppReportView (quyền CHỈ XEM báo cáo, KHÔNG kèm cấu hình Kỳ)
  // song song canManageVpp(), KHÔNG sửa hàm đó (dùng chung cho hành động quản lý/cấu hình thật ở nơi
  // khác) — xem canViewVppRegistration() ở lib/recordViewScope.js cho phần bypass dữ liệu tương ứng.
  // Mục 0 (10/2026): AND thêm checkbox vppRegister/vppPeriods/vppReports.
  const canRegister = hasModuleAccess(currentUser, 'vppRegister');
  const canPeriods = hasModuleAccess(currentUser, 'vppPeriods') && canManageVpp(currentUser);
  const canSeeReports = hasModuleAccess(currentUser, 'vppReports') && (canManageVpp(currentUser) || !!currentUser?.perms?.vppReportView);
  const vppTabOrder = [['REGISTER', canRegister], ['PERIODS', canPeriods], ['REPORTS', canSeeReports]];
  const curVppTab = vppTabOrder.find(([k]) => k === subTab);
  if (!curVppTab || !curVppTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
    // setItSupportSubTab() v24.77): trước đây `|| subTab` GIỮ NGUYÊN tab đang xin mở khi KHÔNG còn
    // sibling nào được phép (cả 3 checkbox vppRegister/vppPeriods/vppReports đều bị tắt). Đổi về `null`
    // — 3 nhánh render bên dưới đều so sánh trực tiếp với 1 giá trị cụ thể nên tự động không khớp `null`.
    const fallback = vppTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeVppSubTab = subTab;

  document.getElementById('vppSubRegister').classList.toggle('hidden', subTab !== 'REGISTER');
  document.getElementById('vppSubPeriods').classList.toggle('hidden', subTab !== 'PERIODS');
  document.getElementById('vppSubReports').classList.toggle('hidden', subTab !== 'REPORTS');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-orange-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  // Gộp tô màu active/inactive + ẩn/hiện theo quyền trong ĐÚNG 1 lần gán className (KHÔNG tách riêng
  // classList.toggle('hidden',...) rồi gán className đè lên sau — sẽ xoá mất class "hidden" vừa toggle,
  // cùng lỗi đã bắt được ở setMeetingSubTab(), module-phonghop.js).
  document.getElementById('btnVppSubRegister').className = (subTab === 'REGISTER' ? activeCls : inactiveCls) + (canRegister ? '' : ' hidden');
  document.getElementById('btnVppSubPeriods').className = (subTab === 'PERIODS' ? activeCls : inactiveCls) + (canPeriods ? '' : ' hidden');
  document.getElementById('btnVppSubReports').className = (subTab === 'REPORTS' ? activeCls : inactiveCls) + (canSeeReports ? '' : ' hidden');

  if (subTab === 'REGISTER') { renderVppRegPeriodOptions(); renderVppRegistrations(); renderExtraApprovalMount('VPP', 'extraApprovalMount_VPP'); }
  if (subTab === 'PERIODS') { renderVppPeriods(); renderVppDeptHeadcountTable(); if (!vppPeriodFormInUse()) renderDynamicInputsForModule('VPP', 'dynamicFieldsContainer_VPP'); refreshVppEligibleCounts(); }
  if (subTab === 'REPORTS') { renderVppReportPeriodOptions(); renderVppReports(); renderPaneBar('vppReport'); }
}

// ============ ĐĂNG KÝ (mọi nhân viên) ============
// vppRegSelectedDept() (12/2026, "đăng ký hộ phòng ban khác") — đọc đúng phòng đang chọn trên form,
// dùng ở MỌI nơi cần biết "đang đăng ký cho phòng nào" (budget status, tìm nháp, gửi payload lúc Lưu).
// Dropdown #vppRegDeptSelect chỉ hiện khi renderVppRegDeptOptions() thấy >1 phòng khả dụng — ẩn thì
// luôn coi là phòng của chính mình (hành vi gốc, không đổi).
function vppRegSelectedDept() {
  const wrap = document.getElementById('vppRegDeptPickWrap');
  const sel = document.getElementById('vppRegDeptSelect');
  return (wrap && !wrap.classList.contains('hidden') && sel?.value) ? sel.value : currentUser.dept;
}
// renderVppRegDeptOptions() — nạp danh sách phòng khả dụng (vppRegisterableDepts()) vào dropdown, chỉ
// HIỆN dropdown khi có >1 lựa chọn (có quyền đăng ký hộ thật sự) — mặc định chọn sẵn phòng của chính
// mình, giữ nguyên lựa chọn cũ nếu đã chọn trước đó (gọi lại khi đổi kỳ không nên tự reset về phòng mình).
function renderVppRegDeptOptions() {
  const wrap = document.getElementById('vppRegDeptPickWrap');
  const sel = document.getElementById('vppRegDeptSelect');
  const depts = vppRegisterableDepts(currentUser);
  const showPicker = depts.length > 1;
  wrap.classList.toggle('hidden', !showPicker);
  if (!showPicker) { sel.innerHTML = ''; return; }
  const prevValue = sel.value;
  sel.innerHTML = depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}${d === currentUser.dept ? ' (phòng của tôi)' : ''}</option>`).join('');
  sel.value = depts.includes(prevValue) ? prevValue : currentUser.dept;
}
function onVppRegDeptChange() {
  onVppRegPeriodChange();
}
function renderVppRegPeriodOptions() {
  const sel = document.getElementById('vppRegPeriodSelect');
  const noPerm = !canRegisterVpp(currentUser);
  document.getElementById('vppRegNoPermNote').classList.toggle('hidden', !noPerm);
  const excluded = !noPerm && isUserVppExcluded(currentUser);
  document.getElementById('vppRegExcludedNote').classList.toggle('hidden', !excluded);
  sel.disabled = noPerm || excluded;
  if (noPerm || excluded) {
    sel.innerHTML = '';
    document.getElementById('vppRegDeptPickWrap').classList.add('hidden');
    document.getElementById('vppRegNoPeriodNote').classList.add('hidden');
    document.getElementById('vppRegItemsWrap').classList.add('hidden');
    document.getElementById('vppRegAlreadySentNote').classList.add('hidden');
    vppFormDraftId = null;
    return;
  }
  renderVppRegDeptOptions();
  const openPeriods = DB.vppPeriods.filter(p => vppPeriodIsOpen(p) && !vppPeriodNotStarted(p));
  const upcoming = DB.vppPeriods.filter(p => vppPeriodIsOpen(p) && vppPeriodNotStarted(p));
  const upcomingEl = document.getElementById('vppRegUpcomingNote');
  upcomingEl.classList.toggle('hidden', !upcoming.length);
  upcomingEl.textContent = upcoming.length ? `📅 Sắp mở: ${upcoming.map(p => `${p.name} (từ ${formatDateVN(p.startDate)})`).join('; ')}.` : '';
  sel.innerHTML = `<option value="">-- Chọn kỳ đăng ký --</option>` +
    openPeriods.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${p.endDate ? ` (hạn ${escapeHtml(formatDateVN(p.endDate))})` : ''}</option>`).join('');
  document.getElementById('vppRegNoPeriodNote').classList.toggle('hidden', openPeriods.length > 0);
  document.getElementById('vppRegItemsWrap').classList.add('hidden');
  document.getElementById('vppRegAlreadySentNote').classList.add('hidden');
  vppFormDraftId = null;
  sel.value = '';
}

// Bỏ dấu tiếng Việt để so khớp tìm kiếm không phân biệt hoa-thường/dấu — cùng cách xử lý "đ/Đ" độc lập
// (không phải d + dấu) như phía server (xem lib/vppCatalog.js normalizeHeader()).
function vppStripAccents(s) {
  return String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Tìm hồ sơ đăng ký (khác REJECTED/CANCELLED — coi như kết thúc, cho đăng ký lại từ đầu) của CHÍNH
// người dùng hiện tại ở 1 kỳ — quyết định form ở trên hiển thị tạo mới trống, sửa tiếp NHÁP đã lưu,
// hay chỉ xem (đã Gửi/đã duyệt, không sửa qua form này được nữa).
// dept (12/2026, "đăng ký hộ phòng ban khác") — nay THÊM điều kiện khớp đúng dept đang chọn trên form:
// 1 người có quyền vppRegisterOtherDept có thể có NHIỀU hồ sơ trong CÙNG 1 kỳ (mỗi hồ sơ 1 phòng khác
// nhau — xem duplicate-check theo (periodId, creator, dept) ở lib/createValidation.js), nên không còn
// tìm đúng "DUY NHẤT 1 hồ sơ của mình ở kỳ này" nữa mà phải tìm đúng hồ sơ CỦA PHÒNG đang chọn. Người
// KHÔNG có quyền này luôn chỉ có 1 dept khả dụng (phòng mình) nên hành vi không đổi.
function findOwnVppRegForPeriod(periodId, dept) {
  return DB.vppRegistrations.find(r => r.periodId === periodId && r.creator === currentUser.username && r.dept === dept && !['REJECTED', 'CANCELLED'].includes(r.status));
}

// vppDeptBudgetStatus: cache trạng thái quỹ ngân sách CỦA PHÒNG BAN currentUser cho kỳ đang mở form
// (GET /api/vpp/dept-budget-status/:periodId — {rate, headcount, totalBudget, used, remaining}, `used`
// đã cộng dồn các đăng ký KHÁC cùng phòng đang PENDING/APPROVED, KHÔNG gồm chính bản nháp đang sửa) —
// nạp 1 LẦN mỗi khi mở/đổi kỳ (refreshVppDeptBudgetStatus() trong onVppRegPeriodChange() bên dưới), rồi
// updateVppRegTotalDisplay() đọc lại số đã cache này mỗi lần gõ số lượng (KHÔNG gọi lại API mỗi lần gõ).
// null = kỳ này chưa đặt ngân sách cho phòng (totalBudget=0) hoặc chưa tải xong/lỗi mạng.
let vppDeptBudgetStatus = null;

// dept (12/2026, tuỳ chọn — "đăng ký hộ phòng ban khác") — không truyền/đúng phòng mình thì hành vi y
// hệt cũ; khác phòng mình thì server tự gác qua quyền vppRegisterOtherDept (xem GET /dept-budget-status,
// routes/vppCatalog.js), 403 nếu không có quyền.
async function fetchVppDeptBudgetStatus(periodId, dept) {
  try {
    const qs = dept ? `?dept=${encodeURIComponent(dept)}` : '';
    const res = await fetch(`/api/vpp/dept-budget-status/${periodId}${qs}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function refreshVppDeptBudgetStatus(periodId, dept) {
  vppDeptBudgetStatus = periodId ? await fetchVppDeptBudgetStatus(periodId, dept) : null;
  updateVppRegTotalDisplay();
}

async function onVppRegPeriodChange() {
  const periodId = Number(document.getElementById('vppRegPeriodSelect').value);
  const wrap = document.getElementById('vppRegItemsWrap');
  const noteEl = document.getElementById('vppRegAlreadySentNote');
  vppFormDraftId = null;
  vppDeptBudgetStatus = null;
  if (!periodId) { wrap.classList.add('hidden'); noteEl.classList.add('hidden'); return; }
  const period = DB.vppPeriods.find(p => p.id === periodId);
  if (!period) { wrap.classList.add('hidden'); noteEl.classList.add('hidden'); return; }

  const selectedDept = vppRegSelectedDept();
  const existing = findOwnVppRegForPeriod(periodId, selectedDept);
  if (existing && existing.status !== 'DRAFT') {
    wrap.classList.add('hidden');
    noteEl.innerHTML = existing.status === 'APPROVED'
      ? '✅ Bạn đã đăng ký ở kỳ này và đã được phê duyệt — xem chi tiết trong danh sách bên dưới.'
      : '⏳ Bạn đã gửi đăng ký ở kỳ này, đang chờ phê duyệt — xem chi tiết trong danh sách bên dưới. Nếu cần sửa lại nội dung, hãy chờ người duyệt bấm "Yêu cầu bổ sung" để đưa hồ sơ về nháp.';
    noteEl.classList.remove('hidden');
    return;
  }
  noteEl.classList.add('hidden');

  vppFormDraftId = existing ? existing.id : null; // existing (nếu có) chắc chắn đang DRAFT ở nhánh này
  const savedQtyByName = new Map((existing?.items || []).map(it => [it.name, it.qty]));
  // savedNoteByName (12/2026, yêu cầu người dùng kèm ảnh chụp: "đảm bảo người đăng ký vpp phải ghi được
  // vào đây khi đk vpp giống cột số lượng"): Ghi Chú giờ là Ô NHẬP TỰ DO của NGƯỜI ĐĂNG KÝ (không còn chỉ
  // hiển thị tĩnh ghi chú của danh mục do admin khai) — ưu tiên note đã lưu ở NHÁP đang sửa tiếp (nếu có,
  // giữ đúng nội dung người đăng ký đã gõ trước đó), KHÔNG CÓ thì mới rơi về ghi chú mặc định của danh mục
  // (it.note, nếu admin có khai lúc upload) làm giá trị khởi điểm — người đăng ký vẫn sửa/xoá được tự do.
  const savedNoteByName = new Map((existing?.items || []).map(it => [it.name, it.note || '']));
  // "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình):
  // dựng lại mount MỖI LẦN đổi kỳ (mount trước đây chỉ dựng 1 lần lúc vào tab, giữ nguyên trạng thái cũ
  // khi đổi qua kỳ khác) rồi tô sẵn ĐÚNG lựa chọn đã đông cứng của nháp đang sửa (nếu có) — tránh hiện
  // trắng/mặc định đánh lừa người dùng khi mở lại nháp đã chọn từ trước.
  renderExtraApprovalMount('VPP', 'extraApprovalMount_VPP');
  if (existing) prefillExtraApprovalMountFromItem('VPP', existing);

  document.getElementById('vppRegItemsTableBody').innerHTML = period.catalogItems.map((it, idx) => `
    <tr data-vpp-item-name="${escapeHtml(vppStripAccents(it.name))}">
      <td class="border p-2 text-gray-500">${escapeHtml(it.code || '')}</td>
      <td class="border p-2">${escapeHtml(it.name)}</td>
      <td class="border p-2 text-gray-500">${escapeHtml(it.origin || '')}</td>
      <td class="border p-2 text-gray-500">${escapeHtml(it.unit || '')}</td>
      <td class="border p-2 text-gray-500">${escapeHtml(it.spec || '')}</td>
      <td class="border p-2 text-right text-gray-500">${it.price != null ? Number(it.price).toLocaleString('vi-VN') : '<span class="text-amber-700 text-[11px]">Chưa có giá</span>'}</td>
      <td class="border p-1"><input type="number" min="0" step="1" id="vppItemQty_${idx}" value="${savedQtyByName.get(it.name) || ''}" data-op-input="updateVppRegTotalDisplay" class="w-full border p-1 rounded text-xs" placeholder="0"></td>
      <td class="border p-1"><input type="text" maxlength="300" id="vppItemNote_${idx}" value="${escapeHtml(savedNoteByName.has(it.name) ? savedNoteByName.get(it.name) : (it.note || ''))}" class="w-full border p-1 rounded text-xs" placeholder="Ghi chú (nếu có)"></td>
    </tr>
  `).join('');
  document.getElementById('vppRegItemSearch').value = '';
  document.getElementById('vppRegItemsNoMatch').classList.add('hidden');
  wrap.classList.remove('hidden');
  updateVppRegTotalDisplay();
  refreshVppDeptBudgetStatus(periodId, selectedDept); // async, tự cập nhật lại hiển thị khi tải xong (xem hàm ở trên)

  const submitBtn = document.getElementById('btnVppRegSubmitDraft');
  submitBtn.classList.toggle('hidden', !vppFormDraftId);
  submitBtn.onclick = () => submitVppRegDraftAction(vppFormDraftId, true);
}

// Lọc bảng chọn mặt hàng theo tên — chỉ ẩn/hiện dòng (KHÔNG re-render), giữ nguyên các ô Số lượng đã
// gõ dở, tránh mất dữ liệu khi người dùng vừa tìm kiếm vừa nhập số lượng xen kẽ.
function filterVppRegItemsTable() {
  const kw = vppStripAccents(document.getElementById('vppRegItemSearch').value.trim());
  const rows = [...document.querySelectorAll('#vppRegItemsTableBody tr')];
  let visibleCount = 0;
  rows.forEach(row => {
    const match = !kw || (row.dataset.vppItemName || '').includes(kw);
    row.classList.toggle('hidden', !match);
    if (match) visibleCount++;
  });
  document.getElementById('vppRegItemsNoMatch').classList.toggle('hidden', visibleCount > 0 || rows.length === 0);
}

// resetVppRegForm() — nút "↺ Làm Mới" của bảng chọn mặt hàng & số lượng. KHÔNG phải <form> thật (chỉ là
// 1 bảng cố định theo danh mục của kỳ, không có "thêm dòng" động như Mua Sắm/Sửa Chữa office) nên không
// gọi .reset() được — mỗi <input type=number> số lượng đã có value="..." (thuộc tính HTML thật, không
// chỉ property) đúng bằng số lượng đã lưu nháp (nếu có) tại thời điểm renderItemsTable(), nên gán lại
// input.value = input.defaultValue cho MỌI ô là đủ "quay về trạng thái mặc định" y hệt ý nghĩa
// form.reset() gốc — tự động lùi về ĐÚNG số lượng bản nháp đã lưu (nếu đang sửa tiếp nháp cũ) hoặc về 0
// (nếu đang chọn mới hoàn toàn), không xoá mất bản nháp đã lưu trên server.
function resetVppRegForm() {
  const wrap = document.getElementById('vppRegItemsWrap');
  if (!wrap) return;
  // input[type="number"] (Số Lượng) lẫn input[type="text"] (Ghi Chú, 12/2026 — giờ cũng là ô nhập tự do
  // của người đăng ký) đều quay về ĐÚNG giá trị mặc định lúc render (defaultValue phản ánh nháp đã lưu
  // hoặc ghi chú mặc định của danh mục — xem onVppRegPeriodChange()).
  wrap.querySelectorAll('#vppRegItemsTableBody input').forEach(inp => { inp.value = inp.defaultValue || ''; });
  document.getElementById('vppRegItemSearch').value = '';
  filterVppRegItemsTable();
  updateVppRegTotalDisplay();
}

function collectVppRegFormItems(period) {
  return period.catalogItems
    .map((it, idx) => ({
      name: it.name,
      qty: Number(document.getElementById(`vppItemQty_${idx}`)?.value) || 0,
      // note (12/2026): LẤY TỪ Ô NGƯỜI ĐĂNG KÝ GÕ (vppItemNote_${idx}), không còn lấy cố định từ danh
      // mục — xem validateRegistrationItems() (lib/vppCatalog.js) nhận đúng giá trị này, không override.
      note: (document.getElementById(`vppItemNote_${idx}`)?.value || '').trim()
    }))
    .filter(it => it.qty > 0);
}

// Hiện tổng tiền đang chọn realtime mỗi khi đổi số lượng — so với "Ngân sách / người" của kỳ (nếu
// kỳ có đặt ngân sách). CHỈ hiển thị cảnh báo ở đây, việc CHẶN thật sự nằm ở lúc bấm "Gửi phê duyệt"
// (xem submitVppRegDraftAction()) — cho phép lưu Nháp thoải mái trong lúc còn đang cân nhắc.
// TỪ v22.5: so với "Ngân sách phòng ban CÒN LẠI" (vppDeptBudgetStatus.remaining, đã trừ các đăng ký
// KHÁC cùng phòng đang chờ duyệt/đã duyệt — xem refreshVppDeptBudgetStatus()) thay vì mức trần riêng
// từng người như trước — không giới hạn số tiền của 1 người, chỉ cảnh báo khi phần CÒN LẠI của quỹ
// phòng không đủ cho lựa chọn hiện tại.
function updateVppRegTotalDisplay() {
  const periodId = Number(document.getElementById('vppRegPeriodSelect').value);
  const period = DB.vppPeriods.find(p => p.id === periodId);
  const wrap = document.getElementById('vppRegTotalWrap');
  if (!period || !wrap) return;
  const items = period.catalogItems
    .map((it, idx) => ({ price: it.price, qty: Number(document.getElementById(`vppItemQty_${idx}`)?.value) || 0 }))
    .filter(it => it.qty > 0);
  const total = vppCalcItemsTotal(items);
  const status = vppDeptBudgetStatus;
  const hasBudget = !!(status && status.totalBudget > 0);
  const overBudget = hasBudget && total > status.remaining;
  const noPrice = hasBudget ? items.filter(it => it.price == null).length : 0;
  wrap.innerHTML = `Tổng tiền đã chọn: <span class="${overBudget ? 'text-red-600' : 'text-gray-800'}">${total.toLocaleString('vi-VN')} đ</span>` +
    (hasBudget ? ` / Ngân sách phòng ban còn lại: ${status.remaining.toLocaleString('vi-VN')} đ (trên tổng ${status.totalBudget.toLocaleString('vi-VN')} đ)` : '') +
    (overBudget ? ' <span class="text-red-600">⚠️ Vượt ngân sách còn lại của phòng ban — vui lòng giảm bớt số lượng trước khi gửi phê duyệt.</span>' : '') +
    (noPrice ? ` <span class="text-amber-700">⚠️ ${noPrice} mặt hàng chưa có đơn giá, chưa tính vào tổng. Phòng có mức ngân sách nên cần có đủ đơn giá mới gửi phê duyệt được.</span>` : '');
}

// "Kết Thúc Chọn (Lưu Nháp)" — tạo hồ sơ NHÁP mới (lần đầu chọn) hoặc cập nhật lại NHÁP đã có (sửa
// tiếp), tuỳ vppFormDraftId. Chưa vào quy trình duyệt — phải bấm "Gửi phê duyệt" riêng mới chuyển bước.
async function saveVppRegDraft() {
  const periodId = Number(document.getElementById('vppRegPeriodSelect').value);
  if (!periodId) return alert('Vui lòng chọn kỳ đăng ký!');
  const period = DB.vppPeriods.find(p => p.id === periodId);
  if (!period) return alert('Không tìm thấy kỳ đăng ký!');

  const items = collectVppRegFormItems(period);
  if (!items.length) return alert('Vui lòng nhập số lượng cho ít nhất 1 mặt hàng!');

  // "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung
  // bình): nhánh CẬP NHẬT nháp trước đây chỉ gửi {items}, bỏ sót hoàn toàn lựa chọn Cấp/Nhóm phê duyệt
  // cuối — người dùng đổi lựa chọn ở nháp đã có rồi bấm Lưu vẫn bị ÂM THẦM bỏ qua. Gộp chung điều kiện
  // gửi kèm với nhánh TẠO MỚI ngay dưới (chỉ gửi khi mount thật sự có lựa chọn — module chưa cấu hình
  // đủ vẫn giữ nguyên payload cũ 100%).
  const extraApproval = readSelectedExtraApprovalLayers('VPP');
  const extraApprovalFields = extraApproval.approvalLevel !== null ? {
    approvalLevel: extraApproval.approvalLevel,
    selectedExtraApprovalLayerKeys: extraApproval.selectedLayerKeys,
    selectedExtraApprovalLayerMembers: extraApproval.selectedLayerMembers
  } : {};

  let savedReg;
  try {
    if (vppFormDraftId) {
      const result = await callRecordAction('vppRegistrations', vppFormDraftId, 'update', { items, ...extraApprovalFields });
      savedReg = result.item;
    } else {
      const payload = {
        code: `DK-VPP-${period.code || period.id}-${currentUser.username}-${Date.now()}`,
        // dept (12/2026, "đăng ký hộ phòng ban khác") — mặc định phòng của chính mình, CHỈ đổi được nếu
        // có quyền vppRegisterOtherDept (dropdown #vppRegDeptSelect mới hiện khi đó, xem vppRegSelectedDept()).
        // Server vẫn tự gác lại qua scopeAllows() (lib/createValidation.js) — không có cách lách qua payload thô.
        dept: vppRegSelectedDept(),
        periodId, items, createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
        ...extraApprovalFields
      };
      const result = await callCreateAction('vppRegistrations', payload);
      savedReg = result.item;
    }
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const idx = DB.vppRegistrations.findIndex(r => r.id === savedReg.id);
  if (idx !== -1) DB.vppRegistrations[idx] = savedReg; else DB.vppRegistrations.unshift(savedReg);
  vppFormDraftId = savedReg.id;
  logSystemAction('VPP', 'SAVE_VPP_REG_DRAFT', `Lưu nháp đăng ký Văn phòng phẩm kỳ [${period.name}]: ${items.length} mặt hàng`, 'SUCCESS', savedReg.code);
  alert('✅ Đã lưu nháp — bạn có thể sửa tiếp hoặc bấm "Gửi phê duyệt" khi đã chọn xong.');
  renderVppRegistrations();

  const submitBtn = document.getElementById('btnVppRegSubmitDraft');
  submitBtn.classList.remove('hidden');
  submitBtn.onclick = () => submitVppRegDraftAction(vppFormDraftId, true);
}

// "Gửi phê duyệt": NHÁP -> CHỜ DUYỆT. fromForm=true khi bấm từ form đăng ký (ẩn form đi sau khi gửi xong);
// false khi bấm trực tiếp từ dropdown thao tác ở danh sách (không đụng tới form).
async function submitVppRegDraftAction(regId, fromForm) {
  if (!regId) return;
  const r = DB.vppRegistrations.find(x => x.id === regId);
  if (!r) return;
  // Chặn Gửi khi vượt NGÂN SÁCH CÒN LẠI CỦA PHÒNG BAN (không còn theo từng người, xem
  // updateVppRegTotalDisplay()) — luôn TẢI LẠI số liệu mới nhất ngay trước khi gửi (không dùng cache cũ
  // từ lúc mở form, tránh báo sai nếu người khác cùng phòng vừa gửi thêm trong lúc này) để phản hồi
  // tức thì; server vẫn tự kiểm tra lại dưới khoá (submitVppRegistration() ở lib/recordActions.js +
  // withAppLock ở routes/records.js) nên không tin riêng bước này.
  const period = DB.vppPeriods.find(p => p.id === r.periodId);
  if (period) {
    // r.dept (12/2026) — PHÒNG CỦA HỒ SƠ, không phải phòng người đang bấm Gửi (có thể khác nhau nếu đăng
    // ký hộ) — truyền đúng dept này để server trả về đúng ngân sách CỦA PHÒNG HỒ SƠ.
    const status = await fetchVppDeptBudgetStatus(period.id, r.dept);
    const total = vppCalcItemsTotal(r.items);
    if (status && status.totalBudget > 0 && total > status.remaining) {
      return alert(
        `⛔ Ngân sách phòng "${r.dept}" không đủ — đã giữ chỗ ${status.used.toLocaleString('vi-VN')} đ / tổng ${status.totalBudget.toLocaleString('vi-VN')} đ ` +
        `(đăng ký đang chờ duyệt + đã duyệt khác của phòng), còn lại ${status.remaining.toLocaleString('vi-VN')} đ — đăng ký này (${total.toLocaleString('vi-VN')} đ) sẽ vượt quá. ` +
        `Vui lòng sửa nháp và giảm bớt số lượng trước khi gửi.`
      );
    }
  }
  showConfirmModal({
    title: '📤 Xác Nhận Gửi Phê Duyệt',
    bodyHTML: `<p>Gửi đăng ký Văn phòng phẩm kỳ <b>${escapeHtml(r.periodName)}</b> (${r.items.length} mặt hàng) để bắt đầu quy trình phê duyệt? Sau khi gửi sẽ không tự sửa được nữa.</p>`,
    confirmLabel: 'Gửi phê duyệt',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('vppRegistrations', regId, 'submit', {});
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const updatedReg = result.item;
      const idx = DB.vppRegistrations.findIndex(x => x.id === regId);
      if (idx !== -1) DB.vppRegistrations[idx] = updatedReg;

      logSystemAction('VPP', 'SUBMIT_VPP_REG', `Gửi duyệt đăng ký Văn phòng phẩm [${updatedReg.code}]`, 'SUCCESS', updatedReg.code);
      alert('✅ Đã gửi đăng ký, đang chờ phê duyệt!');
      if (fromForm) { document.getElementById('vppRegItemsWrap').classList.add('hidden'); vppFormDraftId = null; onVppRegPeriodChange(); }
      renderVppRegistrations();

      const wfConfig = DB.vppDeptWorkflows[updatedReg.dept] || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
      const approvers = resolveEffectiveStepApprovers(wfConfig, 1);
      if (approvers.length) {
        notifyUsersByEmail('VPP', 'NOTIFY_APPROVAL_NEEDED', updatedReg.code, approvers,
          `[VPDT] Đăng ký Văn phòng phẩm ${updatedReg.code} cần bạn phê duyệt`,
          buildApprovalNeededEmailBody({
            ticketType: 'Văn Phòng Phẩm', ticketNumber: updatedReg.code, summary: `Kỳ ${updatedReg.periodName}`,
            creatorName: updatedReg.creatorName, creatorDept: updatedReg.dept, createdAt: updatedReg.createdAt,
            stepName: 'Bước 1'
          }));
      }
    }
  });
}

// Xem trước quy trình duyệt đăng ký Văn phòng phẩm. Form đăng ký KHÔNG có ô chọn phòng ban nào (VPP
// forceOwnDept: true ở lib/createValidation.js — luôn là phòng của chính người đăng ký), nên khoá tra
// cứu lấy thẳng từ currentUser.dept thay vì đọc DOM.
function previewVppWorkflow() {
  const dept = currentUser?.dept;
  if (!dept) return alert('Tài khoản của bạn chưa được gán phòng ban nên chưa xác định được quy trình phê duyệt!');
  // "Nhóm Phê Duyệt Cuối" (10/2026) — nối thêm các bước đã chọn trên form (nếu có) vào bản xem trước.
  const wfConfig = appendExtraApprovalLayersForPreview(DB.vppDeptWorkflows[dept], 'VPP');
  openGenericWorkflowPreviewModal(
    '🔍 Xem Trước Quy Trình Phê Duyệt Văn Phòng Phẩm',
    `Phòng ban: ${dept}`,
    wfConfig,
    `Phòng ban "${dept}" chưa được cấu hình quy trình phê duyệt Văn phòng phẩm.`
  );
}

// Giai đoạn 3b "HCRC Workspace Refresh" (11/2026): badge trạng thái đổi sang .badge-* DÙNG CHUNG.
// DRAFT ở đây là "Nháp" (chưa gửi duyệt, khác hẳn nghĩa "cần bổ sung sau khi bị trả về" ở Tài liệu/Văn
// Bản Trình/Đăng Ký Xe) -> badge-neutral, không phải warning.
// vppRegLastRequestChangesComment: hồ sơ đang ở DRAFT có thể là (a) nháp CHƯA TỪNG gửi lần nào, hoặc
// (b) bị người duyệt trả về qua "🔄 Yêu Cầu Bổ Sung" (REQUEST_CHANGES, workflowEngine.js luôn reset
// status về 'DRAFT' + step về 0) — phân biệt 2 trường hợp bằng cách xem hành động CUỐI trong history:
// nếu là REQUEST_CHANGES thì đây chắc chắn là (b) (DRAFT không có hành động nào khác xảy ra SAU đó),
// trả về đúng comment người duyệt đã nhập để hiện cho người đăng ký biết lý do mà KHÔNG cần mở modal.
// LỖI ĐÃ VÁ (12/2026, người dùng phản ánh kèm ảnh chụp: "người đăng ký không có nút xem chi tiết để biết
// lý do gửi bổ sung là gì... chỉ có phần thông tin như email") — trước đây isOwnDraft chỉ có "✏️ Sửa
// Nháp" + "Gửi phê duyệt", KHÔNG có cách nào xem lại lý do/lịch sử xử lý trên giao diện, người đăng ký
// phải lục lại email cũ (dễ thất lạc/khó tra khi đã xử lý nhiều hồ sơ).
function vppRegLastRequestChangesComment(r) {
  const hist = r.history || [];
  const last = hist[hist.length - 1];
  return (r.status === 'DRAFT' && last && last.action === 'REQUEST_CHANGES') ? (last.comment || '') : null;
}

function vppRegStatusBadge(r) {
  if (r.status === 'DRAFT') {
    return vppRegLastRequestChangesComment(r) !== null
      ? `<span class="badge-warning">✏️ Cần bổ sung — chờ sửa lại</span>`
      : `<span class="badge-neutral">📝 Nháp</span>`;
  }
  // "bước đã làm/tổng bước" (11/2026, yêu cầu người dùng) — xem chú thích tại
  // getWorkflowStepProgress()/workflowStepProgressText() (core.js).
  const stepRatioText = workflowStepProgressText(resolveVppWorkflowConfigForItemClient(r), r.currentStep, r.status);
  if (r.status === 'APPROVED') return `<span class="badge-success">✅ Đã phê duyệt${stepRatioText ? ` (${stepRatioText})` : ''}</span>`;
  if (r.status === 'REJECTED') return `<span class="badge-danger">❌ Từ chối${stepRatioText ? ` (bước ${stepRatioText})` : ''}</span>`;
  if (r.status === 'CANCELLED') return `<span class="badge-danger">🚫 Đã hủy</span>`;
  return `<span class="badge-info">⏳ Bước ${stepRatioText}</span>`;
}

function onVppFilterChange() {
  resetListPage('vppReg');
  renderVppRegistrations();
}

function filterVppByCard(status) {
  applyDashboardCardFilter({ filterStatusVpp: status }, 'vppReg', renderVppRegistrations);
}

function renderVppRegistrations() {
  const tbody = document.getElementById('vppRegTableBody');
  if (!tbody) return;

  const canManage = canManageVpp(currentUser);
  const statusFilter = document.getElementById('filterStatusVpp')?.value || '';
  const scopedVppRegs = DB.vppRegistrations.filter(r =>
    canManage || r.creator === currentUser.username || isApproverForDeptWorkflow(resolveVppWorkflowConfigForItemClient(r), currentUser.username));

  const vppDashCards = [
    { key: '', label: 'Tổng Đăng Ký', count: scopedVppRegs.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedVppRegs.filter(r => r.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedVppRegs.filter(r => r.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Từ Chối', count: scopedVppRegs.filter(r => r.status === 'REJECTED').length, colorClass: 'border-l-red-500' },
    { key: 'CANCELLED', label: 'Đã Hủy', count: scopedVppRegs.filter(r => r.status === 'CANCELLED').length, colorClass: 'border-l-slate-500' }
  ];
  const dashEl = document.getElementById('vppDashboardCards');
  if (dashEl) dashEl.innerHTML = buildDashboardCardsHTML(vppDashCards, statusFilter, 'filterVppByCard');

  const visible = scopedVppRegs.filter(r => !statusFilter || r.status === statusFilter);

  document.getElementById('paginationContainer_vppReg').innerHTML = buildPaginationBoxHTML('vppReg', 'renderVppRegistrations');
  const page = paginateList('vppReg', sortByCreatedAtDesc(visible), 'renderVppRegistrations', 'đăng ký');

  if (page.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center p-6 text-gray-500 italic">Chưa có đăng ký nào.</td></tr>`;
    moduleRefreshLastUpdatedLabel('vppLastUpdated');
    return;
  }

  tbody.innerHTML = page.map(r => {
    const wfConfig = resolveVppWorkflowConfigForItemClient(r);
    const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, r.currentStep);
    const canApprove = (r.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, r.history, r.currentStep);
    const isOwnDraft = r.status === 'DRAFT' && r.creator === currentUser.username;

    let primaryBtnHTML;
    const secondaryOptions = [];
    if (isOwnDraft) {
      primaryBtnHTML = `<button data-op="editVppRegDraft" data-arg0="${r.id}" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">✏️ Sửa Nháp</button>`;
      secondaryOptions.push({ value: 'submit', label: 'Gửi phê duyệt' });
      // "👁️ Xem Chi Tiết / Lịch Sử" — mở LẠI modal xử lý (openVppRegModal, canApprove=false vì status
      // không PENDING -> tự rơi vào nhánh chỉ-xem) để người đăng ký coi được TOÀN BỘ lịch sử xử lý, kể cả
      // khi đã bị trả về bổ sung NHIỀU LẦN (không chỉ lần gần nhất đã hiện sẵn ở dòng Ghi Chú dưới đây).
      secondaryOptions.push({ value: 'viewDetail', label: '👁️ Xem Chi Tiết / Lịch Sử' });
    } else {
      primaryBtnHTML = canApprove
        ? `<button data-op="openVppRegModal" data-arg0="${r.id}" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">✍️ Xử lý / Duyệt</button>`
        : `<button data-op="openVppRegModal" data-arg0="${r.id}" class="px-2.5 py-1 bg-gray-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Xem chi tiết</button>`;
    }
    // "Hủy đăng ký" — chỉ khi ĐANG chờ duyệt bước 1 (chưa ai duyệt gì), người tạo hoặc admin — mirror
    // canCancelOfficeReq() ở module-office.js/lib/recordActions.js.
    if (r.status === 'PENDING' && (r.currentStep || 1) <= 1 && (currentUser.perms?.admin || r.creator === currentUser.username)) {
      secondaryOptions.push({ value: 'cancelReg', label: '🚫 Hủy Đăng Ký' });
    }
    if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
    // "🖨️ Xem/Tải Phiếu Phê Duyệt" — chỉ hiện sau khi đăng ký đã phê duyệt hoàn tất
    // (isVppRegistrationPostApproval) và đúng người được xem (người đăng ký, người duyệt hoặc admin —
    // canAccessVppRegistrationApprovalSlip()), mirror đúng khuôn operationOrders (module-vanhanh.js).
    if (isVppRegistrationPostApproval(r) && canAccessVppRegistrationApprovalSlip(currentUser, r)) {
      secondaryOptions.push({ value: 'viewSlip', label: '👁️ Xem Phiếu' });
      secondaryOptions.push({ value: 'downloadSlip', label: '⬇️ Tải Phiếu' });
    }
    // Hiện NGAY lý do yêu cầu bổ sung ngay dưới badge trạng thái — không bắt người đăng ký phải bấm vào
    // đâu mới thấy (đúng phản hồi người dùng: "chưa tiện cho người dùng... phải xem được cái phần lý do
    // là yêu cầu bổ sung là gì" ngay trên danh sách, nút "Xem Chi Tiết/Lịch Sử" ở trên chỉ dành cho ai
    // cần coi lại TOÀN BỘ lịch sử nhiều vòng bổ sung, không phải cách DUY NHẤT để biết lý do).
    const requestChangesComment = vppRegLastRequestChangesComment(r);
    const requestChangesNoteHTML = requestChangesComment
      ? `<div class="text-xs text-amber-700 mt-1 italic">📝 Lý do: "${escapeHtml(requestChangesComment)}"</div>`
      : '';
    return `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2">${escapeHtml(r.periodName || '')}</td>
        <td class="border p-2">${escapeHtml(r.creatorName)}<br><span class="text-xs text-gray-500">${escapeHtml(r.dept)}</span></td>
        <td class="border p-2 text-center">${r.items.length}</td>
        <td class="border p-2">${vppRegStatusBadge(r)}${requestChangesNoteHTML}</td>
        <td class="border p-2 text-center space-x-1">${buildActionCell(r.id, primaryBtnHTML, secondaryOptions, 'runVppRegAction')}</td>
      </tr>
    `;
  }).join('');
  moduleRefreshLastUpdatedLabel('vppLastUpdated');
}

// "🔄 Làm Mới" TAY cho màn VPP — mirror refreshApprovalHubManually() (core-approvalhub.js): dùng
// refreshModuleScreen() dùng chung của core.js, KHÔNG truyền opts.lazyGroup vì vppRegistrations nằm
// trong payload chính GET /api/data (không thuộc LAZY_DATA_GROUPS).
async function refreshVpp() {
  await refreshModuleScreen(document.getElementById('vppRefreshBtn'), renderVppRegistrations);
  moduleRefreshLastUpdatedLabel('vppLastUpdated');
}

// "Sửa Nháp" ở danh sách -> chọn đúng kỳ (VÀ đúng phòng, 12/2026) trong form phía trên rồi nạp lại nội
// dung NHÁP để sửa tiếp (dùng chung onVppRegPeriodChange() — form tự nhận ra đây là NHÁP của chính mình
// qua findOwnVppRegForPeriod()). PHẢI gán #vppRegDeptSelect TRƯỚC khi gọi onVppRegPeriodChange() —
// vppRegSelectedDept() đọc đúng giá trị đang chọn trên dropdown, sai thứ tự sẽ không tìm ra đúng nháp
// nếu người này có >1 nháp ở CÙNG kỳ cho các phòng KHÁC nhau.
function editVppRegDraft(id) {
  const r = DB.vppRegistrations.find(x => x.id === id);
  if (!r) return;
  const sel = document.getElementById('vppRegPeriodSelect');
  sel.value = String(r.periodId);
  if (sel.value !== String(r.periodId)) {
    const p = DB.vppPeriods.find(x => x.id === r.periodId);
    return alert(p && vppPeriodNotStarted(p) ? `📅 Kỳ "${p.name}" bắt đầu từ ${formatDateVN(p.startDate)}, tới ngày đó mới sửa và gửi được.` : '⛔ Kỳ đăng ký này đã kết thúc, không sửa nháp được nữa.');
  }
  const deptSel = document.getElementById('vppRegDeptSelect');
  if (deptSel && [...deptSel.options].some(o => o.value === r.dept)) deptSel.value = r.dept;
  onVppRegPeriodChange();
  document.getElementById('vppRegItemsWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function runVppRegAction(id, action) {
  switch (action) {
    case 'submit': submitVppRegDraftAction(id, false); break;
    case 'cancelReg': openCancelVppRegModal(id); break;
    case 'delete': deleteVppRegAction(id); break;
    case 'viewSlip': viewVppRegistrationApprovalSlip(id); break;
    case 'downloadSlip': downloadVppRegistrationApprovalSlip(id); break;
    case 'viewDetail': openVppRegModal(id); break;
  }
}

// "Hủy đăng ký" (PENDING bước 1) — mirror ĐÚNG openCancelOfficeReqModal() ở module-office.js. reason
// KHÔNG bắt buộc, cùng khuôn Đăng Ký Xe/Phòng Họp/Văn Phòng.
function openCancelVppRegModal(id) {
  const r = DB.vppRegistrations.find(x => x.id === id);
  if (!r) return;
  const reason = prompt('Lý do hủy đăng ký (không bắt buộc):', '');
  if (reason === null) return;
  showConfirmModal({
    title: '🚫 Xác Nhận Hủy Đăng Ký',
    bodyHTML: `<p>Hủy đăng ký Văn phòng phẩm <b>${escapeHtml(r.code)}</b> (${escapeHtml(r.periodName || '')})?</p>${reason.trim() ? `<p class="mt-2 italic text-gray-600">Lý do: "${escapeHtml(reason.trim())}"</p>` : ''}<p class="mt-2 text-red-600 font-semibold">Đăng ký đã hủy không thể phục hồi lại.</p>`,
    confirmLabel: 'Hủy Đăng Ký',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('vppRegistrations', id, 'cancel', { reason: reason.trim() });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.vppRegistrations.findIndex(x => x.id === id);
      if (idx !== -1) DB.vppRegistrations[idx] = result.item;
      logSystemAction('VPP', 'CANCEL_VPP_REG', `Hủy đăng ký Văn phòng phẩm [${result.item.code}]`, 'SUCCESS', result.item.code);
      alert('✅ Đã hủy đăng ký!');
      renderVppRegistrations();
      refreshApprovalSurfaces();
    }
  });
}

function deleteVppRegAction(id) {
  const r = DB.vppRegistrations.find(x => x.id === id);
  if (!r) return;
  deleteRecordAdminOnly('vppRegistrations', id, `đăng ký Văn phòng phẩm ${r.code}`, () => {
    DB.vppRegistrations = DB.vppRegistrations.filter(x => x.id !== id);
    logSystemAction('VPP', 'DELETE_VPP_REG', `Xóa đăng ký Văn phòng phẩm [${r.code}]`, 'SUCCESS', r.code);
    renderVppRegistrations();
  });
}

function openVppRegModal(regId) {
  currentProcessingVppRegId = regId;
  const r = DB.vppRegistrations.find(item => item.id === regId);
  if (!r) return;

  const wfConfig = resolveVppWorkflowConfigForItemClient(r);
  const wf = { steps: wfConfig.steps || [{ name: 'Sếp duyệt' }] };

  document.getElementById('vppRegModalTitle').innerText = `🖇️ Xử Lý Đăng Ký Văn Phòng Phẩm: ${r.code}`;
  document.getElementById('vppRegModalSub').innerText = `Kỳ: ${r.periodName} | Phòng ban: ${r.dept} | Người đăng ký: ${r.creatorName}`;

  const itemsTotal = r.items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 0), 0);
  document.getElementById('vppRegModalItems').innerHTML = `
    <div class="overflow-x-auto">
      <table class="w-full border-collapse border text-xs bg-white">
        <thead><tr class="bg-gray-100 text-left">
          <th class="border p-1">Mã hàng</th><th class="border p-1">Mặt hàng</th><th class="border p-1">Đơn vị</th>
          <th class="border p-1 text-center">Số lượng</th><th class="border p-1 text-right">Đơn giá</th><th class="border p-1 text-right">Thành tiền</th><th class="border p-1">Ghi chú</th>
        </tr></thead>
        <tbody>
          ${r.items.map(it => `<tr>
            <td class="border p-1 text-gray-500">${escapeHtml(it.code || '')}</td>
            <td class="border p-1">${escapeHtml(it.name)}</td>
            <td class="border p-1">${escapeHtml(it.unit)}</td>
            <td class="border p-1 text-center">${it.qty}</td>
            <td class="border p-1 text-right">${it.price != null ? Number(it.price).toLocaleString('vi-VN') : '<span class="text-amber-700">Chưa có giá</span>'}</td>
            <td class="border p-1 text-right">${it.price != null ? (it.price * it.qty).toLocaleString('vi-VN') : ''}</td>
            <td class="border p-1 text-gray-500">${escapeHtml(it.note || '')}</td>
          </tr>`).join('')}
        </tbody>
        ${itemsTotal ? `<tfoot><tr class="font-bold bg-gray-50"><td class="border p-1" colspan="5">Tổng cộng</td><td class="border p-1 text-right">${itemsTotal.toLocaleString('vi-VN')}</td><td class="border p-1"></td></tr></tfoot>` : ''}
      </table>
    </div>
  `;
  document.getElementById('txtVppRegComment').value = '';

  const historyHTML = (r.history || []).map(h => `
    <div class="bg-white p-2 rounded border text-xs space-y-1">
      <div class="flex justify-between font-bold text-gray-700">
        <span>${escapeHtml(h.approver)} (${escapeHtml(h.username)})</span>
        <span class="text-gray-400 font-normal">${escapeHtml(h.time)}</span>
      </div>
      <div class="text-gray-600">Hành động: <span class="font-bold text-blue-600">${escapeHtml(h.action)}</span> — Bước ${h.step}${h.stepName ? ` (${escapeHtml(h.stepName)})` : ''}</div>
      ${h.comment ? `<div class="text-gray-800 bg-amber-50 p-1.5 rounded border italic">"${escapeHtml(h.comment)}"</div>` : ''}
    </div>
  `).join('');
  // Quy trình phê duyệt đầy đủ (10/2026, yêu cầu người dùng: "muốn xem ai đã phê duyệt và ai chưa phê
  // duyệt") — bổ sung CHO (không thay thế) historyHTML phía trên.
  const wfStepsStatusHTML = buildWorkflowStepsStatusHTML(wfConfig, r.history, r.currentStep, r.status);
  document.getElementById('vppRegModalHistory').innerHTML = wfStepsStatusHTML + (historyHTML || '<div class="text-gray-400 italic">Chưa có lịch sử xử lý.</div>');

  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, r.currentStep);
  const canApprove = (r.status === 'PENDING') && canApproveStep(currentUser, currentStepApprovers, r.history, r.currentStep);
  const actionBtns = document.getElementById('vppRegModalActionBtns');
  if (canApprove) {
    const stepActionLabel = resolveStepActionLabel(wf, r.currentStep);
    actionBtns.innerHTML = `
      <button data-op="confirmProcessVppReg" data-arg0="REJECT" class="bg-red-600 text-white px-4 py-1.5 rounded font-bold hover:bg-red-700 text-xs">❌ Từ Chối</button>
      <button data-op="confirmProcessVppReg" data-arg0="REQUEST_CHANGES" class="bg-amber-500 text-white px-4 py-1.5 rounded font-bold hover:bg-amber-600 text-xs">🔄 Yêu Cầu Bổ Sung</button>
      <button data-op="confirmProcessVppReg" data-arg0="APPROVE" class="bg-green-600 text-white px-5 py-1.5 rounded font-bold hover:bg-green-700 text-xs">✅ ${escapeHtml(stepActionLabel)} & Chuyển Bước</button>
    `;
  } else {
    actionBtns.innerHTML = `<span class="text-gray-500 italic text-xs">Bạn chỉ có quyền xem thông tin đăng ký này.</span>`;
  }

  // "🖨️ Xem/Tải Phiếu Phê Duyệt" trong modal chi tiết — THÊM VÀO (không thay thế) khối actionBtns ở
  // trên, ở cả 2 nhánh canApprove/view-only, CHỈ hiện sau khi đã phê duyệt hoàn tất và đúng người xem.
  if (isVppRegistrationPostApproval(r) && canAccessVppRegistrationApprovalSlip(currentUser, r)) {
    actionBtns.innerHTML += `
      <div class="w-full flex justify-end gap-2 mt-2 pt-2 border-t">
        <button data-op="viewVppRegistrationApprovalSlip" data-arg0="${r.id}" class="bg-sky-600 text-white px-3 py-1.5 rounded font-bold hover:bg-sky-700 text-xs">👁️ Xem Phiếu Phê Duyệt</button>
        <button data-op="downloadVppRegistrationApprovalSlip" data-arg0="${r.id}" class="bg-sky-100 text-sky-800 border border-sky-600 px-3 py-1.5 rounded font-bold hover:bg-sky-200 text-xs">⬇️ Tải Phiếu Phê Duyệt</button>
      </div>
    `;
  }

  document.getElementById('vppRegModal').classList.remove('hidden');
}

function closeVppRegModal() {
  document.getElementById('vppRegModal').classList.add('hidden');
  currentProcessingVppRegId = null;
}

// isVppRegistrationPostApproval: KHÁC operationOrders/carRegs — vppRegistrations KHÔNG có trạng thái
// nào sau 'APPROVED' (không qua bước "Nhập Hàng" riêng), xem đủ enum ở vppRegStatusBadge() ngay trên
// (DRAFT/PENDING ngầm định/APPROVED/REJECTED/CANCELLED) — chỉ 'APPROVED' là trạng thái phê duyệt
// hoàn tất duy nhất.
function isVppRegistrationPostApproval(r) {
  return r.status === 'APPROVED';
}

// canAccessVppRegistrationApprovalSlip: mirror ĐÚNG canAccessCarApprovalSlip()/
// canAccessOperationOrderApprovalSlip() (core.js/module-vanhanh.js) — admin, người đăng ký, hoặc người
// có vai trò duyệt tại bất kỳ bước nào của quy trình (đã/đang duyệt theo đúng phòng ban của hồ sơ này).
function canAccessVppRegistrationApprovalSlip(user, r) {
  if (!user || !r) return false;
  if (user.perms?.admin) return true;
  if (r.creator === user.username) return true;
  return isApproverForDeptWorkflow(resolveVppWorkflowConfigForItemClient(r), user.username);
}

function buildVppRegistrationApprovalSlipHTML(r) {
  const wfConfig = resolveVppWorkflowConfigForItemClient(r) || {};
  const wf = { steps: wfConfig.steps || [{ order: 1, name: 'Sếp duyệt' }] };
  const signatureColumnsHTML = wf.steps.map(step => buildApprovalSignatureColumnHTML(step, r.history)).join('');

  const itemsTotal = (r.items || []).reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.qty) || 0), 0);
  const itemsRows = (r.items || []).map((it, idx) => `
    <tr>
      <td class="as-items-center">${idx + 1}</td>
      <td>${escapeHtml(it.name)}</td>
      <td class="as-items-center">${escapeHtml(it.code || '')}</td>
      <td class="as-items-center">${escapeHtml(it.unit || '')}</td>
      <td class="as-items-right">${it.qty}</td>
      <td class="as-items-right">${it.price != null ? Number(it.price).toLocaleString('vi-VN') : ''}</td>
      <td class="as-items-right">${it.price != null ? (it.price * it.qty).toLocaleString('vi-VN') : ''}</td>
      <td>${escapeHtml(it.note || '')}</td>
    </tr>`).join('');

  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Kỳ đăng ký:</td><td>${escapeHtml(r.periodName || '')}</td></tr>
      <tr><td class="as-label">Phòng ban:</td><td>${escapeHtml(r.dept || '')}</td></tr>
      ${itemsTotal ? `<tr><td class="as-label">Tổng giá trị:</td><td>${itemsTotal.toLocaleString('vi-VN')} VNĐ</td></tr>` : ''}
    </table>
    <div class="as-section-title">Danh Sách Mặt Hàng Đăng Ký</div>
    <table class="as-items-table">
      <thead><tr><th>STT</th><th>Mặt hàng</th><th>Mã hàng</th><th>ĐVT</th><th>SL</th><th>Đơn giá</th><th>Thành tiền</th><th>Ghi chú</th></tr></thead>
      <tbody>${itemsRows}</tbody>
    </table>
  `;

  return buildApprovalSlipShellHTML({
    formCode: r.code,
    title: 'Phiếu Phê Duyệt Đăng Ký Văn Phòng Phẩm',
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã phiếu: ${escapeHtml(r.code)}`,
    bodyHTML,
    requesterRoleLabel: 'Người đăng ký',
    requesterName: r.creatorName,
    requesterUsername: r.creator,
    requesterTime: `Tạo lúc: ${escapeHtml(r.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — không cần chữ ký tay/con dấu bản cứng. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

function viewVppRegistrationApprovalSlip(id) {
  const r = DB.vppRegistrations.find(item => item.id === id);
  if (!r) return;
  if (!isVppRegistrationPostApproval(r)) return alert('Chỉ xem được Phiếu Phê Duyệt sau khi đăng ký đã được phê duyệt hoàn tất.');
  if (!canAccessVppRegistrationApprovalSlip(currentUser, r)) return alert('⛔ Bạn không có quyền xem Phiếu Phê Duyệt của đăng ký này (chỉ người đăng ký, người duyệt hoặc admin).');

  document.getElementById('viewModalTitle').innerText = `🖨️ Phiếu Phê Duyệt Đăng Ký Văn Phòng Phẩm (${r.code})`;
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${r.dept} | Người đăng ký: ${r.creatorName}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildVppRegistrationApprovalSlipHTML(r);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function downloadVppRegistrationApprovalSlip(id) {
  const r = DB.vppRegistrations.find(item => item.id === id);
  if (!r) return;
  if (!isVppRegistrationPostApproval(r)) return alert('Chỉ tải được Phiếu Phê Duyệt sau khi đăng ký đã được phê duyệt hoàn tất.');
  if (!canAccessVppRegistrationApprovalSlip(currentUser, r)) return alert('⛔ Bạn không có quyền tải Phiếu Phê Duyệt của đăng ký này (chỉ người đăng ký, người duyệt hoặc admin).');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt VPP - ${escapeHtml(r.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildVppRegistrationApprovalSlipHTML(r)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyet_VPP_${r.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

function confirmProcessVppReg(actionType) {
  const comment = document.getElementById('txtVppRegComment').value.trim();
  if (actionType === 'REJECT' && !comment) return alert('Vui lòng nhập lý do từ chối!');
  if (actionType === 'REQUEST_CHANGES' && !comment) return alert('Vui lòng nhập lý do cần bổ sung/chỉnh sửa!');
  const r = DB.vppRegistrations.find(item => item.id === currentProcessingVppRegId);
  const wfConfigForLabel = r ? resolveVppWorkflowConfigForItemClient(r) : {};
  const wfForLabel = { steps: wfConfigForLabel.steps || [] };
  const approveLabel = r ? resolveStepActionLabel(wfForLabel, r.currentStep) : 'Phê Duyệt';
  const titleMap = { APPROVE: `✅ Xác Nhận ${approveLabel}`, REJECT: '❌ Xác Nhận Từ Chối', REQUEST_CHANGES: '🔄 Xác Nhận Yêu Cầu Bổ Sung' };
  const labelMap = { APPROVE: approveLabel, REJECT: 'Từ Chối', REQUEST_CHANGES: 'Yêu Cầu Bổ Sung' };
  // escapeHtml(approveLabel) — actionLabel admin tự gõ, bodyHTML gán qua .innerHTML (showConfirmModal()).
  const actionTextMap = { APPROVE: escapeHtml(approveLabel.toLowerCase()), REJECT: 'từ chối', REQUEST_CHANGES: 'yêu cầu bổ sung/chỉnh sửa (đưa hồ sơ về nháp để người đăng ký sửa lại)' };
  showConfirmModal({
    title: titleMap[actionType],
    bodyHTML: `<p>Bạn có chắc chắn muốn <b>${actionTextMap[actionType]}</b> đăng ký này?</p>${comment ? `<p class="mt-2 italic text-gray-600">Ghi chú: "${escapeHtml(comment)}"</p>` : ''}`,
    confirmLabel: labelMap[actionType],
    // Xác thực lại (mật khẩu/OTP/PIN) trước khi Duyệt — chỉ áp cho APPROVE, khớp đúng phạm vi
    // withApprovalAuth() (không phải Từ chối/Yêu cầu bổ sung). Mở rộng ra VPP cùng đợt với Tài
    // Liệu/Hợp Đồng ở trên (trước đây chỉ 3/7 module dùng chung engine phê duyệt được bảo vệ).
    onConfirm: () => actionType === 'APPROVE' ? withApprovalAuth(() => processVppReg(actionType)) : processVppReg(actionType)
  });
}

async function processVppReg(actionType) {
  if (!currentProcessingVppRegId) return;
  const r = DB.vppRegistrations.find(item => item.id === currentProcessingVppRegId);
  if (!r) return;
  const comment = document.getElementById('txtVppRegComment').value.trim();
  const actionUrlMap = { APPROVE: 'approve', REJECT: 'reject', REQUEST_CHANGES: 'request-changes' };

  let result;
  try {
    result = await callWorkflowAction('vppRegistrations', r.id, actionUrlMap[actionType], { comment });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updatedReg = result.item;
  const idx = DB.vppRegistrations.findIndex(item => item.id === r.id);
  if (idx !== -1) DB.vppRegistrations[idx] = updatedReg;

  let msg = '✅ Đã cập nhật trạng thái đăng ký!';
  const transition = result.transition;
  if (transition.type === 'REQUEST_CHANGES') {
    notifyUsersByEmail('VPP', 'NOTIFY_REQUEST_CHANGES', updatedReg.code, [updatedReg.creator],
      `[VPDT] Đăng ký Văn phòng phẩm ${updatedReg.code} cần bổ sung/chỉnh sửa`,
      `Đăng ký Văn phòng phẩm của bạn cần được sửa lại. Vui lòng vào mục Văn Phòng Phẩm để sửa và gửi lại.`,
      comment);
    msg = '✅ Đã yêu cầu bổ sung — hồ sơ đã chuyển về NHÁP để người đăng ký sửa lại!';
  } else if (transition.type === 'REJECTED') {
    notifyUsersByEmail('VPP', 'NOTIFY_REJECTED', updatedReg.code, [updatedReg.creator],
      `[VPDT] Đăng ký Văn phòng phẩm ${updatedReg.code} bị từ chối`,
      `Đăng ký Văn phòng phẩm của bạn đã bị từ chối.`,
      comment);
    msg = '✅ Đã từ chối đăng ký!';
  } else if (transition.type === 'ADVANCED') {
    msg = getStepAdvanceMessage(transition.stepApprovers);
    if (transition.nextApprovers.length) {
      notifyUsersByEmail('VPP', 'NOTIFY_APPROVAL_NEEDED', updatedReg.code, transition.nextApprovers,
        `[VPDT] Đăng ký Văn phòng phẩm ${updatedReg.code} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: 'Văn Phòng Phẩm', ticketNumber: updatedReg.code, summary: `Kỳ ${updatedReg.periodName}`,
          creatorName: updatedReg.creatorName, creatorDept: updatedReg.dept, createdAt: updatedReg.createdAt,
          stepName: transition.nextStepName, previousStepNote: comment
        }));
    }
  } else if (transition.type === 'COMPLETED') {
    msg = '✅ Phê duyệt đăng ký Văn phòng phẩm thành công!';
    notifyUsersByEmail('VPP', 'NOTIFY_APPROVED', updatedReg.code, [updatedReg.creator],
      `[VPDT] Đăng ký Văn phòng phẩm ${updatedReg.code} đã được phê duyệt`,
      `Đăng ký Văn phòng phẩm của bạn đã được phê duyệt hoàn tất.`,
      comment);
  } else if (transition.type === 'PARTIAL_APPROVE') {
    msg = '✅ Đã ghi nhận phê duyệt của bạn — đang chờ các đồng phê duyệt còn lại ở bước này.';
  }

  logSystemAction('VPP', `PROCESS_${actionType}`, `Xử lý đăng ký Văn phòng phẩm [${updatedReg.code}]: ${actionType}`, 'SUCCESS', updatedReg.code);
  showApprovalToast(msg);
  closeVppRegModal();
  renderVppRegistrations();
  refreshApprovalSurfaces();
}

// ============ KỲ ĐĂNG KÝ (quản lý — chỉ vppManage/admin) ============
let vppPendingCatalog = null; // { items, fileUrl, fileName } — kết quả đọc file gần nhất, chờ bấm "Lưu"
// vppEditingPeriodId (12/2026, tính năng "Sửa Kỳ" — theo yêu cầu người dùng kèm ảnh chụp màn "Kỳ Đăng
// Ký": "nếu đang mở thì cho phép sửa lại kỳ") — null = form đang ở chế độ TẠO MỚI; có giá trị = đang SỬA
// đúng kỳ này, tái dùng NGUYÊN form "Tạo Kỳ Đăng Ký Mới" (saveVppPeriod() tự rẽ nhánh create/update theo
// biến này) thay vì dựng form riêng — tránh lặp lại toàn bộ UI phức tạp (2 chế độ ngân sách + upload Excel).
let vppEditingPeriodId = null;
let vppDynValuesAtOpen = {}; // giá trị các trường bổ sung lúc mở Sửa Kỳ { nhãn: JSON }, để biết trường nào đã đổi

// Thu gọn form "Tạo Kỳ Đăng Ký Mới" (pattern chuẩn mhVendorFormWrap/openMhVendorForm, module-muahang.js).
// openVppNewPeriodForm() CHỦ Ý gọi lại resetVppNewPeriodForm() (hàm khởi tạo ĐẦY ĐỦ, đã dùng chung cho
// nút "↺ Làm Mới" VÀ sau khi tạo kỳ thành công từ trước — xem chú thích tại hàm đó) để form LUÔN ở trạng
// thái sạch mỗi lần mở lại, không giữ dữ liệu/preview Excel/nhóm mức riêng của lần mở trước.
function openVppNewPeriodForm() {
  vppEditingPeriodId = null;
  resetVppNewPeriodForm();
  document.getElementById('vppNewPeriodFormTitle').innerText = '➕ Tạo Kỳ Đăng Ký Mới';
  document.getElementById('btnVppPeriodSave').innerText = 'Tạo Kỳ Đăng Ký';
  document.getElementById('vppNewPeriodFormWrap').classList.remove('hidden');
}
function closeVppNewPeriodForm() {
  document.getElementById('vppNewPeriodFormWrap').classList.add('hidden');
}

// openVppEditPeriodForm() (12/2026, theo yêu cầu người dùng) — CHỈ sửa được khi kỳ ĐANG MỞ (đã chặn thật
// ở server qua updateVppPeriod(), đây chỉ chặn sớm ở UI cho gọn). Nạp lại NGUYÊN dữ liệu đã lưu của kỳ
// vào ĐÚNG form "Tạo Kỳ Đăng Ký Mới" (loadVppPeriodIntoForm()) rồi đổi tiêu đề/nhãn nút cho rõ đang SỬA.
function openVppEditPeriodForm(id) {
  const p = DB.vppPeriods.find(x => x.id === id);
  if (!p) return;
  if (!vppPeriodIsOpen(p)) return alert('⛔ Kỳ đăng ký này đã kết thúc — không thể sửa, chỉ có thể "Mở Lại Kỳ" ở mục "Khác ▾" (nếu còn người chưa đăng ký).');
  if (!confirmReplaceFormDraft('vppPeriod')) return;
  vppEditingPeriodId = id;
  loadVppPeriodIntoForm(p);
  document.getElementById('vppNewPeriodFormTitle').innerText = `✏️ Sửa Kỳ Đăng Ký: ${p.name}`;
  document.getElementById('btnVppPeriodSave').innerText = '💾 Lưu Thay Đổi';
  document.getElementById('vppNewPeriodFormWrap').classList.remove('hidden');
}

// loadVppPeriodIntoForm() — nạp dữ liệu 1 kỳ ĐÃ LƯU vào form dùng chung, dùng cho CẢ lúc mở "Sửa Kỳ" lẫn
// lúc bấm "↺ Làm Mới" trong khi đang sửa (xem resetVppNewPeriodForm() — "Làm Mới" lúc sửa nghĩa là hoàn
// tác về đúng dữ liệu đã lưu, KHÔNG xoá trắng như lúc tạo mới). Danh mục mặt hàng KHÔNG bắt tải lại — chỉ
// hiện thông tin danh mục HIỆN CÓ, admin chỉ cần tải file MỚI nếu thật sự muốn THAY THẾ (xem saveVppPeriod()).
// "Nhóm mức riêng" suy ngược từ deptBudgetRates đã lưu (gộp các phòng/siêu thị có CÙNG mức vào 1 nhóm) —
// Số Nhân Sự từng dòng tự nạp đúng qua renderVppDeptHeadcountTable() (gọi gián tiếp bởi setVppRateMode()
// ngay dưới) nhờ vppEditingPeriodId đã được gán TRƯỚC khi hàm này chạy, không cần set tay lại ở đây.
function loadVppPeriodIntoForm(p) {
  document.getElementById('vppNewPeriodName').value = p.name || '';
  document.getElementById('vppNewPeriodStart').value = p.startDate || '';
  document.getElementById('vppNewPeriodEnd').value = p.endDate || '';
  document.getElementById('vppNewPeriodBudget').value = p.perPersonBudget != null ? Number(p.perPersonBudget).toLocaleString('vi-VN') : '';
  vppPendingCatalog = null;
  document.getElementById('vppCatalogPreviewWrap').classList.add('hidden');
  clearSingleFileInput('vppCatalogFileInput', 'vppCatalogFileChip');
  document.getElementById('vppCatalogStatus').innerText = '';
  document.getElementById('vppCatalogMissingPriceWarning').classList.add('hidden'); // dọn cảnh báo giá của file CŨ (nếu có) — đang mở lại kỳ, chưa chọn file mới nào
  const catInfo = document.getElementById('vppCatalogCurrentInfo');
  if (catInfo) {
    catInfo.classList.remove('hidden');
    catInfo.innerText = `📋 Danh mục hiện tại: ${(p.catalogItems || []).length} mặt hàng${p.catalogFileName ? ` (file "${p.catalogFileName}")` : ''} — chỉ cần tải file MỚI ở trên nếu muốn THAY THẾ, để trống thì giữ nguyên danh mục hiện tại.`;
  }
  renderDynamicInputsForModule('VPP', 'dynamicFieldsContainer_VPP');
  prefillDynamicFieldsData('dynamicFieldsContainer_VPP', p.customData);
  vppDynValuesAtOpen = {};
  document.querySelectorAll('#dynamicFieldsContainer_VPP [data-dyn-id]').forEach(el => {
    const type = el.dataset.dynType;
    if (type !== 'file' && type !== 'multifile') vppDynValuesAtOpen[el.dataset.dynLabel] = JSON.stringify(type === 'multiselect' ? [...el.selectedOptions].map(o => o.value) : el.value);
  });
  // Xoá trắng bảng nhân sự, nếu không renderVppDeptHeadcountTable() giữ số của form trước thay cho số ĐÃ LƯU của kỳ này,
  // bấm Lưu là ghi đè sai ngân sách từng phòng.
  document.getElementById('vppDeptHeadcountBody').innerHTML = '';
  vppRateGroups = [];
  vppRateGroupNextId = 1;
  const rates = p.deptBudgetRates || {};
  const rateKeys = Object.keys(rates);
  if (rateKeys.length) {
    const byRate = new Map();
    rateKeys.forEach(dept => {
      const r = rates[dept];
      if (!byRate.has(r)) byRate.set(r, []);
      byRate.get(r).push(dept);
    });
    byRate.forEach((depts, rate) => { vppRateGroups.push({ id: vppRateGroupNextId++, rate, depts }); });
    setVppRateMode('GROUPS');
  } else {
    setVppRateMode('DEFAULT');
  }
  renderVppRateGroupsList(); // setVppRateMode() chỉ vẽ khi chưa có nhóm nào: không gọi thì khung nhóm trống hoặc còn nhóm của kỳ trước
}

async function onVppCatalogFileChange(event) {
  // Input này đã có data-op-change nghiệp vụ riêng (đọc/xem trước danh mục) từ trước khi có mẫu chip
  // "📎 tên file [✕]" dùng chung (xem onSingleFileChosen()/core.js) — 1 input CHỈ nhận 1 data-op-change
  // duy nhất nên gọi trực tiếp ngay đây thay vì gắn thêm ở HTML, khớp cách xử lý itPriceFileInput (xem
  // module-itsupport-price.js onItPriceFileChange()).
  onSingleFileChosen(event.target, 'vppCatalogFileChip');
  const file = event.target.files[0];
  vppPendingCatalog = null;
  document.getElementById('vppCatalogPreviewWrap').classList.add('hidden');
  const statusEl = document.getElementById('vppCatalogStatus');
  if (!file) { statusEl.innerText = ''; return; }

  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/vpp/parse-catalog', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    vppPendingCatalog = data;
    statusEl.innerText = `✅ Đọc thành công ${data.items.length} mặt hàng từ file "${data.fileName}".`;
    document.getElementById('vppCatalogPreviewCount').innerText = data.items.length;
    document.getElementById('vppCatalogPreviewBody').innerHTML = data.items.map(it => `<tr>
      <td class="border p-1 text-gray-500">${escapeHtml(it.code || '')}</td>
      <td class="border p-1">${escapeHtml(it.name)}</td>
      <td class="border p-1 text-gray-500">${escapeHtml(it.origin || '')}</td>
      <td class="border p-1 text-gray-500">${escapeHtml(it.unit || '')}</td>
      <td class="border p-1 text-gray-500">${escapeHtml(it.spec || '')}</td>
      <td class="border p-1 text-right text-gray-500">${it.price != null ? Number(it.price).toLocaleString('vi-VN') : ''}</td>
      <td class="border p-1 text-gray-500">${escapeHtml(it.note || '')}</td>
    </tr>`).join('');
    document.getElementById('vppCatalogPreviewWrap').classList.remove('hidden');
    renderVppCatalogMissingPriceWarning(data.items);
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    clearSingleFileInput('vppCatalogFileInput', 'vppCatalogFileChip'); // dọn luôn chip — tệp vừa chọn bị xoá value, chip cũ hiện sai nếu không xoá theo (khớp lý do clearSingleFileInput() cần gọi tường minh, xem core.js).
  }
}

// renderVppCatalogMissingPriceWarning() (12/2026, theo bug thật "Biển tên cài mặt cười" mất giá sau khi
// sửa kỳ + thêm mặt hàng mới — xem chú thích BUG THẬT ở detectColumnMap(), lib/vppCatalog.js): hiện
// CẢNH BÁO RÕ liệt kê từng mặt hàng đọc được từ file nhưng KHÔNG có giá (price null/undefined), để admin
// phát hiện NGAY lúc xem trước — không chỉ lộ ra thầm lặng ở cột "Đơn giá" trống trong bảng xem trước
// (dễ bị lướt qua, đặc biệt file nhiều mặt hàng). saveVppPeriod() gọi lại đúng logic này (tính lại từ
// vppPendingCatalog.items) để CHẶN lưu bằng 1 hộp thoại xác nhận nếu còn mặt hàng thiếu giá, không chỉ
// hiện cảnh báo suông rồi admin có thể bỏ qua không để ý.
function vppCatalogMissingPriceItems(items) {
  return (items || []).filter(it => it.price === null || it.price === undefined);
}
function renderVppCatalogMissingPriceWarning(items) {
  const warnEl = document.getElementById('vppCatalogMissingPriceWarning');
  if (!warnEl) return;
  const missing = vppCatalogMissingPriceItems(items);
  if (!missing.length) { warnEl.classList.add('hidden'); warnEl.innerText = ''; return; }
  const names = missing.slice(0, 8).map(it => it.name).join(', ');
  const more = missing.length > 8 ? ` và ${missing.length - 8} mặt hàng khác` : '';
  warnEl.innerText = `⛔ ${missing.length} mặt hàng KHÔNG đọc được giá (để trống): ${names}${more}. Kiểm tra lại cột "Đơn Giá" trong file (có thể để trống nhầm, hoặc file có cột đặt tên gây nhầm lẫn) — nên tải "File Mẫu" ở trên và điền đúng theo mẫu.`;
  warnEl.classList.remove('hidden');
}

// saveVppPeriod() (12/2026, trước đây tên createVppPeriod() — đổi tên + rẽ nhánh theo vppEditingPeriodId
// để tái dùng NGUYÊN 1 form cho CẢ tạo mới lẫn sửa, theo yêu cầu người dùng "cho phép sửa lại kỳ nếu
// kỳ chưa đóng"). Khác biệt DUY NHẤT giữa 2 nhánh: (1) file danh mục BẮT BUỘC lúc tạo mới, TUỲ CHỌN lúc
// sửa (không chọn file mới = giữ nguyên danh mục hiện có — server tự hiểu catalogItems vắng mặt trong
// payload nghĩa là "không đổi", xem updateVppPeriod() lib/recordActions.js); (2) gọi callCreateAction()
// (tạo mới) hay callRecordAction(..., 'update', ...) (sửa, chỉ cho phép khi kỳ ĐANG MỞ — chặn thật ở
// server). Đều dùng chung 1 payload nền tảng.
async function saveVppPeriod() {
  // Chụp lại ngay từ đầu: trong lúc chờ tải tệp người dùng có thể mở Sửa kỳ khác, đọc biến toàn cục sau đó sẽ ghi nhầm kỳ.
  const editingId = vppEditingPeriodId;
  const isEditing = !!editingId;
  const dynBefore = vppDynValuesAtOpen;
  const name = document.getElementById('vppNewPeriodName').value.trim();
  const startDate = document.getElementById('vppNewPeriodStart').value;
  const endDate = document.getElementById('vppNewPeriodEnd').value;
  if (!name) return alert('Vui lòng nhập tên kỳ đăng ký!');
  if (!isEditing && !vppPendingCatalog) return alert('Vui lòng tải lên file danh mục mặt hàng!');
  if (startDate && endDate && endDate < startDate) return alert('Ngày kết thúc phải sau ngày bắt đầu!');
  // CHẶN lưu nếu file vừa tải lên còn mặt hàng thiếu giá — không chỉ hiện cảnh báo suông, admin PHẢI bấm
  // xác nhận đã biết mới lưu tiếp được (xem renderVppCatalogMissingPriceWarning() ngay trên).
  if (vppPendingCatalog) {
    const missing = vppCatalogMissingPriceItems(vppPendingCatalog.items);
    if (missing.length) {
      const names = missing.slice(0, 10).map(it => it.name).join('\n- ');
      const more = missing.length > 10 ? `\n... và ${missing.length - 10} mặt hàng khác` : '';
      const ok = confirm(`⛔ Có ${missing.length} mặt hàng KHÔNG đọc được giá từ file vừa tải lên:\n- ${names}${more}\n\nNhững mặt hàng này sẽ lưu với giá TRỐNG. Bạn có chắc muốn tiếp tục? (Khuyến nghị: Hủy, kiểm tra lại file theo đúng "File Mẫu" rồi tải lên lại)`);
      if (!ok) return;
    }
  }

  const budgetInput = document.getElementById('vppNewPeriodBudget');
  const perPersonBudget = budgetInput.value.trim() ? getMoneyValue(budgetInput) : null;
  const payload = {
    name, startDate: startDate || '', endDate: endDate || '',
    perPersonBudget, deptHeadcounts: collectVppDeptHeadcounts(), deptBudgetRates: collectVppDeptBudgetRates()
  };
  if (vppPendingCatalog) {
    payload.catalogItems = vppPendingCatalog.items;
    payload.catalogFileUrl = vppPendingCatalog.fileUrl;
    payload.catalogFileName = vppPendingCatalog.fileName;
  }

  if (isEditing) {
    let updated;
    try {
      // Chỉ gửi trường bổ sung người dùng thật sự đổi: giá trị cũ không hiện được trên form (lựa chọn đã bị bỏ, trường đổi
      // kiểu, tệp đang có) phải được giữ nguyên, không gửi đè bằng ô trống.
      const now = await collectDynamicFieldsData('VPP');
      payload.customData = Object.fromEntries(Object.entries(now).filter(([k, v]) => !(k in dynBefore) || JSON.stringify(v) !== dynBefore[k]));
      const result = await callRecordAction('vppPeriods', editingId, 'update', payload);
      updated = result.item;
    } catch (err) {
      return alert(`⛔ ${err.message}`);
    }
    const idx = DB.vppPeriods.findIndex(x => x.id === editingId);
    if (idx !== -1) DB.vppPeriods[idx] = updated;
    logSystemAction('VPP', 'UPDATE_VPP_PERIOD', `Sửa kỳ đăng ký Văn phòng phẩm [${updated.name}]`, 'SUCCESS', updated.code);
    alert('✅ Đã lưu thay đổi kỳ đăng ký!');
  } else {
    let customData;
    try {
      customData = await collectDynamicFieldsData('VPP');
    } catch (err) {
      return alert(`⛔ ${err.message}`);
    }
    payload.code = `VPP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Date.now().toString().slice(-5)}`;
    payload.createdAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    payload.customData = customData;
    let newPeriod;
    try {
      const result = await callCreateAction('vppPeriods', payload);
      newPeriod = result.item;
    } catch (err) {
      return alert(`⛔ ${err.message}`);
    }
    DB.vppPeriods.unshift(newPeriod);
    logSystemAction('VPP', 'CREATE_VPP_PERIOD', `Tạo kỳ đăng ký Văn phòng phẩm [${newPeriod.name}]`, 'SUCCESS', newPeriod.code);
    alert('✅ Đã tạo kỳ đăng ký mới!');
  }

  if (vppEditingPeriodId === editingId) { // không đóng form của kỳ khác vừa được mở trong lúc chờ lưu
    vppEditingPeriodId = null;
    resetVppNewPeriodForm();
    closeVppNewPeriodForm();
  }
  renderVppPeriods();
}

// resetVppNewPeriodForm() — nút "↺ Làm Mới" (khớp mẫu resetXxxForm dùng chung) VÀ tái dùng lại cho đúng
// phần dọn form sau khi tạo/sửa kỳ thành công ở trên (KHÔNG duplicate).
//
// SỬA 12/2026 (tính năng "Sửa Kỳ"): nếu đang SỬA 1 kỳ có sẵn (vppEditingPeriodId), "Làm Mới" nghĩa là
// HOÀN TÁC về đúng dữ liệu đã lưu của kỳ đó (gọi lại loadVppPeriodIntoForm()), KHÔNG xoá trắng như lúc
// tạo mới — tránh nhầm lẫn "Làm Mới" xoá mất thông tin kỳ đang sửa dở. Không phải <form> thật (cùng lý do
// resetVppRegForm() ở trên — không có .reset() để gọi) nên set tay từng ô, GIỮ NGUYÊN mặc định
// "100.000" của Ngân sách/người lúc TẠO MỚI (khớp value="100.000" gõ cứng sẵn trong HTML — không phải rỗng).
function resetVppNewPeriodForm() {
  if (vppEditingPeriodId) {
    const p = DB.vppPeriods.find(x => x.id === vppEditingPeriodId);
    if (p) { loadVppPeriodIntoForm(p); return; }
  }
  renderDynamicInputsForModule('VPP', 'dynamicFieldsContainer_VPP');
  document.getElementById('vppNewPeriodName').value = '';
  document.getElementById('vppNewPeriodStart').value = '';
  document.getElementById('vppNewPeriodEnd').value = '';
  document.getElementById('vppNewPeriodBudget').value = '100.000'; // mặc định ban đầu 100.000đ/người, admin vẫn sửa được ở lượt tạo kỳ tiếp theo
  document.getElementById('vppCatalogPreviewWrap').classList.add('hidden');
  document.getElementById('vppCatalogStatus').innerText = '';
  document.getElementById('vppCatalogMissingPriceWarning').classList.add('hidden'); // dọn cảnh báo giá của lượt tạo/sửa TRƯỚC, tránh hiện nhầm cho form trắng mới
  const catInfo = document.getElementById('vppCatalogCurrentInfo');
  if (catInfo) catInfo.classList.add('hidden');
  vppPendingCatalog = null;
  clearSingleFileInput('vppCatalogFileInput', 'vppCatalogFileChip');
  vppRateGroups = [];
  // PHÁT HIỆN ở đợt audit chuyên sâu lần 3: renderVppDeptHeadcountTable() CỐ TÌNH đọc lại giá trị "Số
  // Nhân Sự" đang có sẵn trong DOM (prevHeadcounts) để giữ nguyên chỉnh sửa tay khi đổi chế độ mức/nhóm
  // (setVppRateMode/addVppRateGroup/removeVppRateGroup) — nhưng "Làm Mới" gọi lại ĐÚNG hàm này nên cũng
  // vô tình giữ luôn số đã sửa tay thay vì tính lại từ nhân sự thật đang hoạt động. Xoá trắng bảng trước
  // để renderVppDeptHeadcountTable() không tìm thấy dòng cũ nào, buộc tính lại từ vppActiveHeadcountForDept().
  const headcountBody = document.getElementById('vppDeptHeadcountBody');
  if (headcountBody) headcountBody.innerHTML = '';
  setVppRateMode('DEFAULT'); // tự gọi lại renderVppDeptHeadcountTable()
}

function vppPeriodStatusBadge(p) {
  if (!vppPeriodIsOpen(p)) return `<span class="badge-neutral">🔒 Đã kết thúc</span>`;
  return `<span class="badge-success">🟢 Đang mở</span>`;
}

// vppEligibleCountsCache — {periodId: số người đủ điều kiện nhưng CHƯA đăng ký}, nạp từ
// GET /api/vpp/eligible-counts (chỉ nạp được khi canManageVpp, cùng khuôn vppDeptBudgetStatus ở trên).
//
// LỖI ĐÃ VÁ (12/2026, phát hiện qua agent review độc lập TRƯỚC KHI merge tính năng "Mở Lại Kỳ" — đúng quy
// trình CLAUDE.md mới): bản đầu tiên tự tính con số này ở CLIENT bằng cách đọc thẳng DB.users[].perms —
// nhưng GET /api/data (sanitizeUsersPermsForViewer(), lib/recordViewScope.js) XOÁ field `perms` của MỌI
// user KHÁC chính người xem, với bất kỳ ai KHÔNG có quyền `admin` — một người quản lý VPP chỉ có
// `vppManage` (không có `admin`, ĐÚNG đối tượng chính tính năng này nhắm tới) sẽ luôn tính ra 0 (vì
// canRegisterVpp() đọc u.perms?.vppRegisterCreate, mà perms đã bị xoá), khiến "🔓 Mở Lại Kỳ" không bao
// giờ hiện ra được cho đúng người cần dùng, CHỈ admin mới thấy — sai hẳn yêu cầu "vppManage hoặc admin".
// Sửa bằng cách chuyển hẳn việc tính sang server (route riêng, dùng danh sách users CHƯA bị sanitize),
// client chỉ cache lại CON SỐ trả về, không tự suy luận từ dữ liệu có thể đã bị ẩn bớt.
let vppEligibleCountsCache = {};
async function refreshVppEligibleCounts() {
  if (!canManageVpp(currentUser)) return;
  try {
    const res = await fetch('/api/vpp/eligible-counts');
    if (res.ok) vppEligibleCountsCache = (await res.json()).counts || {};
  } catch (e) { /* im lặng — số liệu phụ trợ hiển thị, không chặn render chính nếu mạng lỗi */ }
  renderVppPeriods();
}

function renderVppPeriods() {
  const tbody = document.getElementById('vppPeriodsTableBody');
  if (!tbody) return;
  if (!DB.vppPeriods.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center p-6 text-gray-500 italic">Chưa có kỳ đăng ký nào.</td></tr>`;
    return;
  }
  const canManage = canManageVpp(currentUser);
  tbody.innerHTML = sortByCreatedAtDesc(DB.vppPeriods).map(p => {
    const regCount = DB.vppRegistrations.filter(r => r.periodId === p.id).length;
    const isOpen = vppPeriodIsOpen(p);
    const secondaryOptions = [];
    if (isOpen) secondaryOptions.push({ value: 'close', label: '🔒 Kết Thúc Kỳ' });
    if (!isOpen && canManage) {
      const eligibleCount = vppEligibleCountsCache[p.id];
      if (eligibleCount > 0) secondaryOptions.push({ value: 'reopen', label: `🔓 Mở Lại Kỳ (còn ${eligibleCount} người chưa ĐK)` });
    }
    if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
    let primaryBtnHTML = `<button data-op="downloadVppCatalogExport" data-arg0="${p.id}" class="px-2.5 py-1 bg-orange-600 text-white rounded text-xs hover:opacity-90 font-bold" title="Xuất danh mục mặt hàng của kỳ này ra Excel (để dùng lại làm cơ sở cho kỳ sau)">📤 Xuất Excel</button>`;
    if (isOpen && canManage) {
      primaryBtnHTML = `<button data-op="openVppEditPeriodForm" data-arg0="${p.id}" class="px-2.5 py-1 bg-blue-600 text-white rounded text-xs hover:opacity-90 font-bold mr-1" title="Sửa lại thông tin kỳ đăng ký này">✏️ Sửa Kỳ</button>` + primaryBtnHTML;
    }
    return `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2 font-bold text-orange-800">${escapeHtml(p.name)}</td>
        <td class="border p-2 text-xs">${p.startDate ? escapeHtml(formatDateVN(p.startDate)) : '(không giới hạn)'} ➔ ${p.endDate ? escapeHtml(formatDateVN(p.endDate)) : '(không giới hạn)'}</td>
        <td class="border p-2 text-center">${p.catalogItems.length}</td>
        <td class="border p-2 text-center">${regCount}</td>
        <td class="border p-2">${vppPeriodStatusBadge(p)}</td>
        <td class="border p-2 text-center space-x-1">${buildActionCell(p.id, primaryBtnHTML, secondaryOptions, 'runVppPeriodAction')}</td>
      </tr>
    `;
  }).join('');
}

function runVppPeriodAction(id, action) {
  switch (action) {
    case 'close': closeVppPeriodAction(id); break;
    case 'reopen': reopenVppPeriodAction(id); break;
    case 'delete': deleteVppPeriodAction(id); break;
  }
}

// Xuất lại danh mục mặt hàng đã chốt của 1 kỳ đăng ký ra Excel (cùng cột file mẫu "⬇️ Tải Mẫu Excel" ở
// trên) — để bộ phận hành chính lấy lại làm cơ sở cho kỳ sau, hoặc đối chiếu file gốc đã nộp. Cùng cách
// điều hướng bằng thẻ <a> tạm như downloadVppExport() bên dưới (kèm cookie phiên đăng nhập hiện có).
function downloadVppCatalogExport(periodId) {
  const a = document.createElement('a');
  a.href = `/api/vpp/export/catalog/${periodId}`;
  a.click();
}

function closeVppPeriodAction(id) {
  const p = DB.vppPeriods.find(x => x.id === id);
  if (!p) return;
  showConfirmModal({
    title: 'Kết Thúc Kỳ Đăng Ký',
    bodyHTML: `Bạn có chắc chắn muốn kết thúc kỳ <b>${escapeHtml(p.name)}</b>? Sau khi kết thúc, không ai đăng ký thêm được nữa.`,
    confirmLabel: 'Kết Thúc Kỳ',
    onConfirm: async () => {
      try {
        const result = await callRecordAction('vppPeriods', id, 'close', {});
        const idx = DB.vppPeriods.findIndex(x => x.id === id);
        if (idx !== -1) DB.vppPeriods[idx] = result.item;
      } catch (err) { return alert(`⛔ ${err.message}`); }
      logSystemAction('VPP', 'CLOSE_VPP_PERIOD', `Kết thúc kỳ đăng ký Văn phòng phẩm [${p.name}]`, 'SUCCESS', p.code);
      renderVppPeriods();
      refreshVppEligibleCounts(); // kỳ vừa đóng cần số liệu "còn ai chưa ĐK" MỚI (trước đó đang mở, chưa có số)
    }
  });
}

// Mở Lại Kỳ (sau khi đã Kết Thúc) — CHỈ áp dụng khi còn người đủ điều kiện đăng ký nhưng chưa đăng ký
// (ví dụ bị sót), theo đúng yêu cầu người dùng. Số liệu hiển thị ở đây đọc từ vppEligibleCountsCache (xem
// chú thích tại khai báo biến đó) — CHỈ để tham khảo/cảnh báo, server (reopenVppPeriod() ở
// lib/recordActions.js) luôn tự tính lại bằng danh sách users THẬT và chặn cứng nếu không còn ai đủ điều
// kiện, không tin suông vào số đã cache phía client (có thể đã lệch nếu vừa có người đăng ký thêm).
function reopenVppPeriodAction(id) {
  const p = DB.vppPeriods.find(x => x.id === id);
  if (!p) return;
  const eligibleCount = vppEligibleCountsCache[id] || 0;
  if (!eligibleCount) return alert('⛔ Không còn ai đủ điều kiện mà chưa đăng ký trong kỳ này — không cần mở lại.');
  const todayStr = new Date().toISOString().slice(0, 10);
  showConfirmModal({
    title: 'Mở Lại Kỳ Đăng Ký',
    bodyHTML: `Kỳ <b>${escapeHtml(p.name)}</b> đã kết thúc, hiện còn <b>${eligibleCount} người</b> đủ điều kiện nhưng chưa đăng ký. Mở lại kỳ để những người này đăng ký bổ sung — chọn hạn đăng ký mới:
      <div class="mt-3 text-left">
        <label class="block text-xs font-semibold text-gray-600 mb-1">📅 Hạn đăng ký mới:</label>
        <input type="date" id="vppReopenEndDateInput" class="w-full border p-2 rounded text-xs" value="${escapeHtml(todayStr)}" min="${escapeHtml(todayStr)}">
      </div>`,
    confirmLabel: 'Mở Lại Kỳ',
    onConfirm: async () => {
      const newEndDate = document.getElementById('vppReopenEndDateInput')?.value;
      if (!newEndDate) return alert('⛔ Vui lòng chọn hạn đăng ký mới.');
      try {
        const result = await callRecordAction('vppPeriods', id, 'reopen', { newEndDate });
        const idx = DB.vppPeriods.findIndex(x => x.id === id);
        if (idx !== -1) DB.vppPeriods[idx] = result.item;
      } catch (err) { return alert(`⛔ ${err.message}`); }
      logSystemAction('VPP', 'REOPEN_VPP_PERIOD', `Mở lại kỳ đăng ký Văn phòng phẩm [${p.name}]`, 'SUCCESS', p.code);
      renderVppPeriods();
    }
  });
}

function deleteVppPeriodAction(id) {
  const p = DB.vppPeriods.find(x => x.id === id);
  if (!p) return;
  deleteRecordAdminOnly('vppPeriods', id, `kỳ đăng ký Văn phòng phẩm ${p.name}`, () => {
    DB.vppPeriods = DB.vppPeriods.filter(x => x.id !== id);
    logSystemAction('VPP', 'DELETE_VPP_PERIOD', `Xóa kỳ đăng ký Văn phòng phẩm [${p.name}]`, 'SUCCESS', p.code);
    renderVppPeriods();
  });
}

// ============ BÁO CÁO TỔNG HỢP (quản lý — chỉ vppManage/admin) ============
// Tải file Excel sinh trực tiếp từ DB hiện tại (xem routes/vppCatalog.js + lib/vppExport.js) — điều
// hướng bằng thẻ <a> tạm (kèm cookie phiên đăng nhập hiện có, không cần fetch+blob thủ công).
function downloadVppExport(kind) {
  const periodId = Number(document.getElementById('vppReportPeriodSelect').value);
  if (!periodId) return alert('Vui lòng chọn kỳ đăng ký để tải báo cáo!');
  const a = document.createElement('a');
  a.href = `/api/vpp/export/${kind}/${periodId}`;
  a.click();
}

function renderVppReportPeriodOptions() {
  const sel = document.getElementById('vppReportPeriodSelect');
  const prevValue = sel.value;
  sel.innerHTML = DB.vppPeriods.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  if (prevValue && DB.vppPeriods.some(p => String(p.id) === prevValue)) sel.value = prevValue;
}

function renderVppReports() {
  const periodId = Number(document.getElementById('vppReportPeriodSelect').value);
  const byDeptBody = document.getElementById('vppReportByDeptBody');
  const byItemBody = document.getElementById('vppReportByItemBody');
  if (!periodId) {
    byDeptBody.innerHTML = `<tr><td colspan="8" class="text-center p-4 text-gray-500 italic">Chưa có kỳ đăng ký nào để xem báo cáo.</td></tr>`;
    byItemBody.innerHTML = '';
    return;
  }
  const period = DB.vppPeriods.find(p => p.id === periodId);
  const regs = DB.vppRegistrations.filter(r => r.periodId === periodId);

  // Tổng hợp theo phòng ban — cùng kiểu reducer với computeApprovalStats() (Báo cáo quản trị).
  // TỪ v22.5: "Ngân Sách Phòng Ban" đọc mức/người RIÊNG của từng phòng (period.deptBudgetRates[dept],
  // rơi về period.perPersonBudget mặc định nếu phòng không có mức riêng — xem vppResolveDeptBudgetClient()
  // ngay dưới, mirror ĐÚNG resolveVppDeptBudget() server). "Đã Duyệt" (tiền) vẫn CHỈ tính đăng ký ĐÃ
  // DUYỆT (khớp file xuất Excel ở lib/vppExport.js — chỉ hồ sơ đã duyệt mới coi là chi tiêu THẬT). "Còn
  // Lại" giờ trừ luôn cả đăng ký ĐANG CHỜ DUYỆT (không chỉ đã duyệt) — khớp ĐÚNG số admin sẽ thấy khi hệ
  // thống CHẶN THẬT lúc nhân viên bấm "Gửi phê duyệt" (xem submitVppRegistration() ở lib/recordActions.js
  // — chặn theo tổng quỹ CẢ PHÒNG, gồm cả phần đang giữ chỗ chờ duyệt, không còn giới hạn theo từng người).
  const byDept = {};
  // Hồ sơ gửi từ lúc danh mục chưa có giá: tính theo giá hiện có, khớp cách máy chủ chặn ngân sách (fillMissingPrices()).
  const priceByName = new Map((period.catalogItems || []).map(c => [c.name, c.price]));
  const moneyOf = r => vppCalcItemsTotal(r.items.map(it => (it.price == null ? { ...it, price: priceByName.get(it.name) } : it)));
  regs.filter(r => r.status !== 'CANCELLED').forEach(r => {
    if (!byDept[r.dept]) byDept[r.dept] = { total: 0, pending: 0, approved: 0, rejected: 0, approvedMoney: 0, heldMoney: 0 };
    const s = byDept[r.dept];
    s.total++;
    if (r.status === 'PENDING') { s.pending++; s.heldMoney += moneyOf(r); }
    else if (r.status === 'APPROVED') { s.approved++; s.approvedMoney += vppCalcItemsTotal(r.items); s.heldMoney += moneyOf(r); }
    else if (r.status === 'REJECTED') s.rejected++;
  });
  const deptRows = Object.entries(byDept);
  byDeptBody.innerHTML = deptRows.length
    ? deptRows.map(([dept, s]) => {
        const { totalBudget } = vppResolveDeptBudgetClient(period, dept);
        const deptBudget = totalBudget > 0 ? totalBudget : null;
        const remain = deptBudget != null ? deptBudget - s.heldMoney : null;
        return `
        <tr>
          <td class="border p-2 font-semibold">${escapeHtml(dept)}</td>
          <td class="border p-2 text-center">${s.total}</td>
          <td class="border p-2 text-center text-indigo-700">${s.pending}</td>
          <td class="border p-2 text-center text-green-700">${s.approved}</td>
          <td class="border p-2 text-center text-red-700">${s.rejected}</td>
          <td class="border p-2 text-right">${deptBudget != null ? deptBudget.toLocaleString('vi-VN') + ' đ' : '—'}</td>
          <td class="border p-2 text-right">${s.approvedMoney.toLocaleString('vi-VN')} đ</td>
          <td class="border p-2 text-right font-semibold ${remain != null && remain < 0 ? 'text-red-700' : ''}">${remain != null ? remain.toLocaleString('vi-VN') + ' đ' : '—'}</td>
        </tr>
      `;
      }).join('')
    : `<tr><td colspan="8" class="text-center p-4 text-gray-500 italic">Chưa có đăng ký nào ở kỳ này.</td></tr>`;

  // Tổng hợp theo mặt hàng — gộp trùng tên (đã đảm bảo tên khớp chính xác vì chọn từ danh mục có sẵn),
  // cộng dồn số lượng từ TẤT CẢ đăng ký (chờ duyệt + đã duyệt), không tính bản bị từ chối hoặc đã hủy.
  const byItem = {};
  regs.filter(r => !['REJECTED', 'CANCELLED'].includes(r.status)).forEach(r => {
    r.items.forEach(it => {
      if (!byItem[it.name]) byItem[it.name] = { unit: it.unit, qty: 0 };
      byItem[it.name].qty += it.qty;
    });
  });
  const itemRows = Object.entries(byItem).sort((a, b) => b[1].qty - a[1].qty);
  byItemBody.innerHTML = itemRows.length
    ? itemRows.map(([name, s]) => `
        <tr>
          <td class="border p-2">${escapeHtml(name)}</td>
          <td class="border p-2 text-gray-500">${escapeHtml(s.unit)}</td>
          <td class="border p-2 text-center font-bold">${s.qty}</td>
        </tr>
      `).join('')
    : `<tr><td colspan="3" class="text-center p-4 text-gray-500 italic">Chưa có mặt hàng nào được đăng ký.</td></tr>`;
}

// ===== Xuất Excel "Theo Dõi Đăng Ký – Đặt Hàng – Cấp Phát" (10/2026, theo mẫu người dùng cung cấp) =====
// Khác 2 file "Tổng Hợp"/"Tổng Quát Theo Phòng Ban" đã có (lib/vppExport.js, chỉ tính đăng ký ĐÃ DUYỆT,
// sinh ở SERVER) — báo cáo này dựng HOÀN TOÀN Ở CLIENT từ DB.vppRegistrations/DB.vppPeriods đã tải sẵn,
// gồm MỌI trạng thái (không riêng đã duyệt) để phản ánh đúng tên file gốc "Theo Dõi Đăng Ký", rồi gọi
// downloadMultiSheetXlsxFromServer() (core.js, POST /api/admin/export-xlsx sẵn có) — KHÔNG có route
// mới, không đụng gì tới lib/vppExport.js hay luồng ghi hiện có.
const VPP_TRACKING_EXPORT_STATUS_LABELS = { PENDING: 'Đang Chờ Duyệt', APPROVED: 'Đã Duyệt', REJECTED: 'Từ Chối', CANCELLED: 'Đã Hủy' };

// Sheet "Danh_muc_dinh_muc" — mirror ĐÚNG công thức byDept đang tính trong renderVppReports() ở trên
// (Chi phí = tiền đã duyệt, Định mức/kỳ = Ngân Sách Phòng Ban theo mức/người riêng của phòng), tách
// thành hàm thuần để Xuất Excel và màn hình luôn khớp số nhau tuyệt đối.
function buildVppReportByDeptExportRows(period) {
  const regs = DB.vppRegistrations.filter(r => r.periodId === period.id);
  const byDept = {};
  regs.forEach(r => {
    if (!byDept[r.dept]) byDept[r.dept] = { approvedMoney: 0 };
    if (r.status === 'APPROVED') byDept[r.dept].approvedMoney += vppCalcItemsTotal(r.items);
  });
  return Object.entries(byDept).map(([dept, s]) => {
    const { totalBudget } = vppResolveDeptBudgetClient(period, dept);
    const deptBudget = totalBudget > 0 ? totalBudget : null;
    const ratio = deptBudget != null ? `${Math.round((s.approvedMoney / deptBudget) * 1000) / 10}%` : '';
    return { period: period.name, dept, cost: s.approvedMoney, quota: deptBudget ?? '', ratio };
  });
}

// Sheet "Dang_ky_cap_phat" — 1 dòng = 1 mặt hàng của 1 đăng ký (MỌI trạng thái). 6 cột thuộc quy trình
// Đặt Hàng/Cấp Phát (Ý kiến điều chỉnh/Ngày điều chỉnh/SL điều chỉnh/SL đặt hàng/Đơn giá áp dụng/Ngày
// cấp phát) và "Định mức được duyệt" (theo TỪNG MẶT HÀNG — hệ thống hiện chỉ có định mức TIỀN theo
// phòng ban/kỳ, không có định mức số lượng theo từng mặt hàng) ĐỂ TRỐNG — người dùng đã xác nhận xuất
// trước, Hành Chính tự điền tay các cột này sau khi tải file (10/2026, xem CLAUDE.md mục "Tính năng Báo
// Cáo/Xuất Excel mới").
function buildVppReportTrackingExportRows(period) {
  // LỖI ĐÃ VÁ (10/2026, cùng đợt): localeCompare trên chuỗi "hh:mm:ss dd/mm/yyyy" so GIỜ trước NGÀY, sai
  // thứ tự — parse đúng bằng parseVNDateTime() (mirror sortByCreatedAtDesc() ở core.js).
  const regs = DB.vppRegistrations.filter(r => r.periodId === period.id)
    .slice().sort((a, b) => {
      const ta = a.createdAt ? ((parseVNDateTime(a.createdAt) || new Date(a.createdAt)).getTime() || 0) : 0;
      const tb = b.createdAt ? ((parseVNDateTime(b.createdAt) || new Date(b.createdAt)).getTime() || 0) : 0;
      return ta - tb;
    });
  const rows = [];
  regs.forEach(r => {
    const lastNote = (r.history || []).slice(-1)[0]?.comment || '';
    (r.items || []).forEach(it => {
      rows.push({
        period: period.name, createdAt: r.createdAt || '', code: r.code || '', dept: r.dept || '',
        creator: r.creatorName || '', itemName: it.name || '', itemCode: it.code || '', unit: it.unit || '',
        approvedQuota: '', qtyRegistered: it.qty ?? '', priceEstimate: it.price ?? '',
        totalEstimate: it.price != null ? (Number(it.price) || 0) * (Number(it.qty) || 0) : '',
        adjustNote: '', adjustDate: '', adjustQty: '', orderQty: '', appliedPrice: '', finalTotal: '', allocatedAt: '',
        status: VPP_TRACKING_EXPORT_STATUS_LABELS[r.status] || r.status || '', note: lastNote
      });
    });
  });
  return rows;
}

async function downloadVppRegistrationTrackingExcel() {
  const periodId = Number(document.getElementById('vppReportPeriodSelect')?.value);
  const period = DB.vppPeriods.find(p => p.id === periodId);
  if (!period) return alert('Vui lòng chọn kỳ đăng ký để tải báo cáo!');
  const sheets = [
    {
      sheetName: 'Danh_muc_dinh_muc',
      columns: [
        { key: 'period', header: 'Kỳ đăng ký' }, { key: 'dept', header: 'Phòng ban' },
        { key: 'cost', header: 'Chi phí' }, { key: 'quota', header: 'Định mức/kỳ' },
        { key: 'ratio', header: 'Tỷ lệ sử dụng định mức' }
      ],
      rows: buildVppReportByDeptExportRows(period)
    },
    {
      sheetName: 'Dang_ky_cap_phat',
      columns: [
        { key: 'period', header: 'Kỳ đăng ký' }, { key: 'createdAt', header: 'Ngày đăng ký' },
        { key: 'code', header: 'Mã yêu cầu/phiếu' }, { key: 'dept', header: 'Phòng ban' },
        { key: 'creator', header: 'Người đăng ký' }, { key: 'itemName', header: 'Tên văn phòng phẩm' },
        { key: 'itemCode', header: 'Mã hàng' }, { key: 'unit', header: 'ĐVT' },
        { key: 'approvedQuota', header: 'Định mức được duyệt' }, { key: 'qtyRegistered', header: 'SL đăng ký' },
        { key: 'priceEstimate', header: 'Đơn giá tạm tính (VNĐ)' }, { key: 'totalEstimate', header: 'Thành tiền tạm tính(VNĐ)' },
        { key: 'adjustNote', header: 'Ý kiến/yêu cầu điều chỉnh' }, { key: 'adjustDate', header: 'Ngày điều chỉnh' },
        { key: 'adjustQty', header: 'SL điều chỉnh' }, { key: 'orderQty', header: 'SL đặt hàng' },
        { key: 'appliedPrice', header: 'Đơn giá áp dụng (VNĐ)' }, { key: 'finalTotal', header: 'Thành tiền (VNĐ)' },
        { key: 'allocatedAt', header: 'Ngày cấp phát' }, { key: 'status', header: 'Trạng thái quy trình' },
        { key: 'note', header: 'Ghi chú' }
      ],
      rows: buildVppReportTrackingExportRows(period)
    }
  ];
  if (!sheets[1].rows.length) return alert('Kỳ đăng ký này chưa có đăng ký nào để xuất!');
  await downloadMultiSheetXlsxFromServer(`Bao_Cao_VPP_${period.name.replace(/[^\p{L}\p{N}]+/gu, '_')}.xlsx`, sheets);
}

// Dựng HTML "Phiếu Phê Duyệt Đề Xuất Văn Phòng" — dùng lại khung chung buildApprovalSlipShellHTML()
// giống hệt pattern đã áp dụng cho Đăng Ký Xe và Văn Bản Trình.
function buildOfficeApprovalSlipHTML(o) {
  const wfConfig = resolveOfficeWorkflowConfigForItemClient(o);
  const wf = { steps: wfConfig.steps || [{ order: 1, name: 'Duyệt' }] };
  const signatureColumnsHTML = wf.steps.map(step => buildApprovalSignatureColumnHTML(step, o.history)).join('');

  let extraFieldsHTML = '';
  if (o.customData && Object.keys(o.customData).length > 0) {
    const rows = Object.keys(o.customData).map(k => `<tr><td class="as-label">${escapeHtml(k)}:</td><td>${escapeHtml(o.customData[k])}</td></tr>`).join('');
    extraFieldsHTML = `<div class="as-section-title">Thông Tin Bổ Sung</div><table class="as-field-table">${rows}</table>`;
  }

  // Phân hệ Mua Sắm dùng bảng nhiều hạng mục theo đúng bố cục Mẫu BM-TS01 (Phiếu Đề Nghị Mua Sắm
  // Tài Sản/Cung Cấp Trang Thiết Bị) do người dùng cung cấp — Sửa Chữa/Đầu Tư giữ nguyên 1 dòng vì
  // chưa có mẫu giấy riêng.
  const isMuaSam = Array.isArray(o.items);

  const itemsTableHTML = isMuaSam ? `
    <table class="as-items-table">
      <thead>
        <tr>
          <th>STT</th><th>Tên Tài Sản</th><th>Model</th><th>ĐVT</th><th>Số Lượng</th>
          <th>Đơn Giá</th><th>Thành Tiền</th><th>Ghi Chú</th>
        </tr>
      </thead>
      <tbody>
        ${o.items.map((it, idx) => `
          <tr>
            <td class="as-items-center">${idx + 1}</td>
            <td>${escapeHtml(it.name)}</td>
            <td>${escapeHtml(it.model || '')}</td>
            <td class="as-items-center">${escapeHtml(it.unit || '')}</td>
            <td class="as-items-right">${it.qty}</td>
            <td class="as-items-right">${(it.unitPrice || 0).toLocaleString('vi-VN')}</td>
            <td class="as-items-right">${(it.amount || 0).toLocaleString('vi-VN')}</td>
            <td>${escapeHtml(it.note || '')}</td>
          </tr>
        `).join('')}
        <tr>
          <td colspan="6" class="as-items-right" data-style="font-weight:bold;">Tổng Cộng (chưa VAT):</td>
          <td class="as-items-right" data-style="font-weight:bold;">${(o.amount || 0).toLocaleString('vi-VN')}</td>
          <td></td>
        </tr>
      </tbody>
    </table>
  ` : '';

  const bodyHTML = isMuaSam ? `
    <table class="as-field-table">
      <tr><td class="as-label">Ngày đề nghị:</td><td>${escapeHtml(o.createdAt || '')}</td></tr>
      <tr><td class="as-label">Họ tên người đề nghị:</td><td>${escapeHtml(o.creatorName || '')}</td></tr>
      <tr><td class="as-label">Phòng ban / đơn vị:</td><td>${escapeHtml(o.dept || '')}</td></tr>
      <tr><td class="as-label">Mục đích mua sắm / cung cấp tài sản:</td><td>${escapeHtml(o.reason || '')}</td></tr>
      <tr><td class="as-label">Thời gian cần sử dụng:</td><td>${escapeHtml(o.usageTime || '')}</td></tr>
    </table>
    <div class="as-section-title">Danh Sách Hạng Mục Đề Nghị Mua Sắm</div>
    ${itemsTableHTML}
    ${extraFieldsHTML}
  ` : `
    <table class="as-field-table">
      <tr><td class="as-label">Ngày tạo:</td><td>${escapeHtml(o.createdAt || '')}</td></tr>
      <tr><td class="as-label">Người tạo:</td><td>${escapeHtml(o.creatorName || '')}</td></tr>
      <tr><td class="as-label">Phòng ban:</td><td>${escapeHtml(o.dept || '')}</td></tr>
      <tr><td class="as-label">Phân hệ:</td><td>${escapeHtml(o.subType || '')}</td></tr>
      <tr><td class="as-label">Tên đề xuất:</td><td>${escapeHtml(o.title || '')}</td></tr>
      <tr><td class="as-label">Số lượng:</td><td>${escapeHtml(o.qty || '')}</td></tr>
      <tr><td class="as-label">Giá trị dự kiến:</td><td>${(o.amount || 0).toLocaleString('vi-VN')} VNĐ</td></tr>
      <tr><td class="as-label">Nhà cung cấp:</td><td>${escapeHtml(o.supplier || 'N/A')}</td></tr>
      <tr><td class="as-label">Lý do / Diễn giải:</td><td>${escapeHtml(o.reason || '')}</td></tr>
    </table>
    ${extraFieldsHTML}
  `;

  return buildApprovalSlipShellHTML({
    formCode: isMuaSam ? 'Mẫu: BM-TS01' : 'Đề Xuất Văn Phòng',
    title: isMuaSam ? 'Phiếu Đề Nghị Mua Sắm Tài Sản / Cung Cấp Trang Thiết Bị' : 'Phiếu Phê Duyệt Đề Xuất Văn Phòng',
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã: ${escapeHtml(o.code)}`,
    bodyHTML,
    requesterRoleLabel: 'Người đề nghị',
    requesterName: o.creatorName,
    requesterUsername: o.creator,
    requesterTime: `Đề nghị lúc: ${escapeHtml(o.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — không cần chữ ký tay/con dấu bản cứng. Chữ ký các cấp theo đúng quy trình phê duyệt đã cấu hình cho phòng ban. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

function viewOfficeApprovalSlip(officeId) {
  const o = DB.officeReqs.find(x => x.id === officeId);
  if (!o) return;
  if (o.status !== 'APPROVED') return alert('Chỉ xem được Phiếu Phê Duyệt sau khi đề xuất đã được phê duyệt hoàn tất.');

  document.getElementById('viewModalTitle').innerText = `🏢 Phiếu Phê Duyệt Đề Xuất Văn Phòng (${o.code})`;
  document.getElementById('viewModalSub').innerText = `Phân hệ: ${o.subType} | Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildOfficeApprovalSlipHTML(o);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

// Xem "Tài liệu ký" (bản cứng đã ký thật, tải lên qua submitSignedUpload() để mở nút Thanh Toán) — cùng
// mô hình viewContractSignedFile(), dùng chung openFileProtectedView() nên tự động có watermark.
function viewOfficeSignedFile(officeId) {
  const o = DB.officeReqs.find(x => x.id === officeId);
  if (!o || !o.signedFileUrl) return;
  openFileProtectedView({
    title: `📎 Tài Liệu Ký — ${o.title} (${o.code})`,
    sub: `Phân hệ: ${o.subType} | Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`,
    footerInfo: 'Bản đã ký chính thức, dùng để đối chiếu khi thanh toán.',
    docCode: o.code,
    fileSrc: o.signedFileUrl, fileType: o.signedFileType, fileName: o.signedFileName
  });
}

// Tệp Đính Kèm Đề Xuất (o.extraFiles[], TUỲ CHỌN lúc tạo) — mirror ĐÚNG viewSubmissionExtraFile()
// (module-vanbantrinh.js), gọi từ khối render ở openOfficeProcessModal() (module-office.js).
function viewOfficeExtraFile(officeId, idx) {
  const o = DB.officeReqs.find(x => x.id === officeId);
  if (!o) return;
  const ef = (o.extraFiles || [])[idx];
  if (!ef || !ef.fileUrl) return;
  openFileProtectedView({
    title: `📎 ${ef.fileName || o.title} (${o.code})`,
    sub: `Phân hệ: ${o.subType} | Phòng ban: ${o.dept} | Người tạo: ${o.creatorName}`,
    footerInfo: `Tệp đính kèm đề xuất: ${o.title}`,
    docCode: o.code,
    fileSrc: ef.fileUrl, fileType: ef.fileType, fileName: ef.fileName
  });
}

function downloadOfficeApprovalSlip(officeId) {
  const o = DB.officeReqs.find(x => x.id === officeId);
  if (!o) return;
  if (o.status !== 'APPROVED') return alert('Chỉ tải được Phiếu Phê Duyệt sau khi đề xuất đã được phê duyệt hoàn tất.');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt Đề Xuất Văn Phòng - ${escapeHtml(o.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildOfficeApprovalSlipHTML(o)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyet_${o.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

