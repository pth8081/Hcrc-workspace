// ==========================================
// ĐỒNG PHỤC — module con Hành Chính: Hành Chính (uniformManage) tạo "kỳ cấp phát" phân bổ đồng phục
// xuống từng siêu thị; Giám Đốc Siêu Thị (uniformStoreManage) xác nhận đã nhận rồi cấp cho nhân viên.
// "Kho" KHÔNG lưu thành bảng riêng — luôn tính động từ allocations đã CONFIRMED trừ đi uniformIssuances
// (xem computeUniformStock() ở lib/recordActions.js, hàm computeUniformStockClient() dưới đây là bản
// mirror phía client để hiển thị tức thời không cần gọi lại server).
// ==========================================
// null (12/2026, LỖI ĐÃ VÁ do agent review độc lập phát hiện khi thêm 'MINE'): trước đây khởi tạo cứng
// = 'STOCK' — không phân biệt được "lần đầu mở module, chưa từng chọn tab" với "người dùng VỪA BẤM
// THẬT vào nút Kho Đồng Phục" (cả 2 đều truyền đúng chuỗi 'STOCK' vào setUniformSubTab()), khiến nhân
// viên thường (canSeePeriods/canSeeStore/canSeeRegistration đều false nhưng canSeeStock vẫn true) bấm
// nút "📊 Kho Đồng Phục" ở BẤT KỲ lúc nào cũng bị tự động đẩy ngược về 'MINE' — nút chết. Đổi sang
// sentinel `null` (= "chưa từng chọn gì") để setUniformSubTab() tự phân biệt đúng 2 trường hợp.
let activeUniformSubTab = null;
let uniformAllocBlocks = [];
let uniformIssueItems = [];
let uniformStoreEmployeesCache = [];

function canManageUniform(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformManage);
}
function canManageUniformStore(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformStoreManage);
}
// uniformRegister (12/2026, Quy Trình "Đăng Ký & Phân Bổ") — quyền MỚI, hẹp hơn uniformStoreManage: CHỈ
// cho nộp/sửa đăng ký của siêu thị mình, KHÔNG kèm năng lực xác nhận nhận/cấp phát nhân viên/báo hỏng-
// hủy/điều chuyển kho (vẫn cần đúng uniformStoreManage cho các việc đó). uniformStoreManage/admin TỰ
// ĐỘNG có luôn năng lực đăng ký — mirror ĐÚNG canRegisterUniform() ở lib/uniformCentralRegistration.js.
function canRegisterUniformClient(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformRegister || user?.perms?.uniformStoreManage);
}
// uniformApprove (Phase 2) — duyệt/từ chối kỳ cấp phát VÀ điều chuyển kho (DÙNG CHUNG 1 quyền, không
// tách riêng — xem lib/recordActions.js canApproveUniform()/canApproveUniformTransfer()).
// uniformManage được GỘP thêm năng lực này (khớp canApproveUniform() server) — người tạo kỳ tự duyệt
// được kỳ mình tạo, không cần cấp thêm quyền uniformApprove riêng.
function canApproveUniformClient(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformApprove || user?.perms?.uniformManage);
}

// "Xem Quy Trình" — dùng chung cho cả "Tạo Kỳ Cấp Phát" lẫn "Gửi Yêu Cầu Điều Chuyển" (cùng 1 tập
// người duyệt, xem canApproveUniformClient() ở trên/canApproveUniform() server) — Đồng Phục KHÔNG có
// dept-workflow nhiều bước, chỉ 1 cờ quyền phẳng toàn công ty, dùng openSimpleApproverPreviewModal().
function previewUniformApprovalWorkflow() {
  openSimpleApproverPreviewModal('🔍 Người Duyệt Đồng Phục', 'Áp dụng chung toàn công ty (kỳ cấp phát lẫn điều chuyển kho)',
    getFlatApproverUsernames(['uniformApprove', 'uniformManage']),
    'Chưa có ai được cấp quyền duyệt Đồng Phục — liên hệ Quản trị viên.');
}

function setUniformSubTab(subTab) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi tab con — xem setSystemSubTab().
  const canHc = canManageUniform(currentUser);
  const canStore = canManageUniformStore(currentUser);
  const canApprove = canApproveUniformClient(currentUser);
  // Phase 2: uniformApprove (không kèm uniformManage/uniformStoreManage) vẫn cần vào ĐƯỢC tab "Kỳ Cấp
  // Phát" (duyệt/từ chối kỳ) và "Xác Nhận/Cấp Phát" (duyệt/từ chối điều chuyển kho) — nếu không, người
  // chỉ giữ quyền duyệt sẽ không bao giờ tới được màn duyệt (2 nút bấm tab này trước đây CHỈ hiện cho
  // canHc/canStore, xem canAccessUniformModule() đã mở quyền vào MODULE nhưng chưa mở quyền vào TAB).
  // Mục 0 (10/2026): AND thêm checkbox uniformPeriods/uniformStore/uniformStock/uniformDashboard.
  const canSeePeriods = (canHc || canApprove) && hasModuleAccess(currentUser, 'uniformPeriods');
  const canSeeStore = (canStore || canApprove) && hasModuleAccess(currentUser, 'uniformStore');
  const canSeeStock = hasModuleAccess(currentUser, 'uniformStock');
  const canSeeDashboard = hasModuleAccess(currentUser, 'uniformDashboard');
  // REGISTRATION (12/2026) — gộp CẢ 5 khối vai trò (Kho Trung Tâm/Tạo Kỳ/Đăng Ký/Đối Soát/Nhận hàng)
  // trong CÙNG 1 subtab (giống khuôn "STORE" ở trên) — vào được tab nếu còn checkbox module "Đồng Phục —
  // Đăng Ký & Phân Bổ" VÀ có ÍT NHẤT 1 trong các quyền liên quan (canHc/canStore/canRegisterUniformClient).
  const canSeeRegistration = (canHc || canStore || canRegisterUniformClient(currentUser)) && hasModuleAccess(currentUser, 'uniformRegistration');
  // MINE (12/2026) — "👤 Đồng Phục Của Tôi": LUÔN hiện cho MỌI người đã vào được module (xem chú thích
  // canAccessUniformModule() ở core.js) — không cần quyền uniform* nào, không có moduleAccess riêng,
  // vì đây thuần là tự xem/tự xác nhận dữ liệu CỦA CHÍNH MÌNH (renderUniformMineTab() bên dưới tự lọc
  // employeeUsername === currentUser.username, không phụ thuộc gì vào dept/quyền).
  const canSeeMine = true;
  const uniformTabOrder = [['PERIODS', canSeePeriods], ['STORE', canSeeStore], ['REGISTRATION', canSeeRegistration], ['MINE', canSeeMine], ['STOCK', canSeeStock], ['DASHBOARD', canSeeDashboard]];
  // LỖI ĐÃ VÁ (12/2026, agent review độc lập phát hiện ngay trước khi merge): bản vá trước đó dùng
  // `if (subTab === 'STOCK' && ...) subTab = 'MINE'` để xử lý "lần đầu mở module" — NHƯNG nút bấm thật
  // "📊 Kho Đồng Phục" (btnUniformSubStock) cũng gọi `setUniformSubTab('STOCK')` với ĐÚNG CÙNG 1 chuỗi
  // 'STOCK', không có cách nào phân biệt "đây là giá trị mặc định chưa-từng-chọn" với "người dùng VỪA
  // BẤM THẬT vào tab Kho" — hậu quả: nhân viên thường (canSeePeriods/canSeeStore/canSeeRegistration đều
  // false, canSeeStock vẫn true) bấm nút "📊 Kho Đồng Phục" ở BẤT KỲ lúc nào cũng bị tự động đẩy ngược về
  // 'MINE' — thành NÚT CHẾT, không bao giờ mở được dù nút vẫn hiện bình thường. Vá ĐÚNG gốc: tách riêng
  // sentinel "chưa từng chọn" (`activeUniformSubTab` khởi tạo = `null`, không còn là chuỗi 'STOCK' thật)
  // khỏi chuỗi 'STOCK' CỤ THỂ — chỉ áp dụng quy tắc ưu tiên 'MINE' khi subTab đang là `null` (lần đầu),
  // còn hễ subTab đã là 1 chuỗi tên tab THẬT (dù 'STOCK' hay bất kỳ tab nào) thì tôn trọng nguyên văn,
  // không tự ý đổi hướng nữa.
  if (subTab == null) subTab = (!canSeePeriods && !canSeeStore && !canSeeRegistration) ? 'MINE' : 'STOCK';
  const curUniformTab = uniformTabOrder.find(([k]) => k === subTab);
  if (!curUniformTab || !curUniformTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
    // setItSupportSubTab() v24.77): trước đây `|| subTab` GIỮ NGUYÊN tab đang xin mở khi KHÔNG còn
    // sibling nào được phép (cả 4 checkbox uniformPeriods/uniformStore/uniformStock/uniformDashboard đều
    // bị tắt). Đổi về `null` — 4 nhánh render bên dưới đều so sánh trực tiếp với 1 giá trị cụ thể nên tự
    // động không khớp `null`, không cần thêm guard riêng.
    const fallback = uniformTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeUniformSubTab = subTab;

  document.getElementById('uniformSubPeriods').classList.toggle('hidden', subTab !== 'PERIODS');
  document.getElementById('uniformSubStore').classList.toggle('hidden', subTab !== 'STORE');
  document.getElementById('uniformSubRegistration').classList.toggle('hidden', subTab !== 'REGISTRATION');
  document.getElementById('uniformSubStock').classList.toggle('hidden', subTab !== 'STOCK');
  document.getElementById('uniformSubDashboard').classList.toggle('hidden', subTab !== 'DASHBOARD');
  document.getElementById('uniformSubMine').classList.toggle('hidden', subTab !== 'MINE');
  // "Danh Mục Đồng Phục" (12/2026) — DÙNG CHUNG giữa PERIODS và REGISTRATION (xem chú thích đầy đủ ở
  // uniformCatalogSharedWrap, uniformSection.html) — cùng điều kiện hiện y hệt trước đây (mọi người vào
  // được tab PERIODS đều thấy khối này, kể cả canApprove-only xem được danh sách dù không có nút sửa).
  document.getElementById('uniformCatalogSharedWrap').classList.toggle('hidden', subTab !== 'PERIODS' && subTab !== 'REGISTRATION');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-teal-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnUniformSubPeriods').className = (subTab === 'PERIODS' ? activeCls : inactiveCls) + (canSeePeriods ? '' : ' hidden');
  document.getElementById('btnUniformSubStore').className = (subTab === 'STORE' ? activeCls : inactiveCls) + (canSeeStore ? '' : ' hidden');
  document.getElementById('btnUniformSubRegistration').className = (subTab === 'REGISTRATION' ? activeCls : inactiveCls) + (canSeeRegistration ? '' : ' hidden');
  document.getElementById('btnUniformSubStock').className = (subTab === 'STOCK' ? activeCls : inactiveCls) + (canSeeStock ? '' : ' hidden');
  document.getElementById('btnUniformSubDashboard').className = (subTab === 'DASHBOARD' ? activeCls : inactiveCls) + (canSeeDashboard ? '' : ' hidden');
  document.getElementById('btnUniformSubMine').className = (subTab === 'MINE' ? activeCls : inactiveCls);

  if (subTab === 'PERIODS' || subTab === 'REGISTRATION') {
    // "Danh Mục Đồng Phục" (12/2026) DÙNG CHUNG — xem chú thích uniformCatalogSharedWrap ở trên.
    renderUniformCatalogList();
    // Tải Mẫu/Xuất/Nhập Excel Danh Mục Đồng Phục (#objectCatalogExcelTools_uniformCatalog, xem
    // OBJECT_CATALOG_EXCEL_CONFIG.uniformCatalog ở core.js) — ẩn/hiện theo quyền trong renderUniformCatalogList().
    initObjectCatalogExcelToolsAll();
  }
  if (subTab === 'PERIODS') {
    resetUniformPeriodForm(); renderUniformPeriodsList();
    // Form "Tạo Kỳ Cấp Phát" chỉ dành cho uniformManage/admin — approver-only vào tab này CHỈ để
    // duyệt/từ chối, không tạo kỳ mới được (server cũng chặn nếu cố gọi thẳng API). Thu gọn form (pattern
    // chuẩn mhVendorFormWrap, 10/2026): quyền canHc giờ gác NÚT "+ Tạo Kỳ Cấp Phát" — khối form chỉ bị
    // ÉP ẩn lại khi mất quyền (an toàn nếu đang mở dở), KHÔNG tự mở lại mỗi lần render như trước.
    document.getElementById('btnUniformPeriodNew')?.classList.toggle('hidden', !canHc);
    if (!canHc) document.getElementById('uniformCreatePeriodBlock')?.classList.add('hidden');
    renderDynamicInputsForModule('UNIFORM_PERIOD', 'dynamicFieldsContainer_UNIFORM_PERIOD');
  }
  if (subTab === 'STORE') {
    renderUniformPendingAllocations(); renderUniformIssueEmployeeOptions(); resetUniformIssueForm(); renderUniformIssuancesStoreFilterOptions(); renderUniformIssuancesTable();
    renderUniformHoldingsTable(); resetUniformAdjustForms(); renderUniformAdjustmentsTable();
    resetUniformTransferForm(); renderUniformTransferApprovalQueue(); renderUniformTransferCancelQueue(); renderUniformTransferReceiveQueue(); renderUniformTransfersTable();
    renderDynamicInputsForModule('UNIFORM_ISSUE', 'dynamicFieldsContainer_UNIFORM_ISSUE');
    renderDynamicInputsForModule('UNIFORM_TRANSFER', 'dynamicFieldsContainer_UNIFORM_TRANSFER');
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): "Trường Bổ Sung" cấu hình được cho 2 modKey
    // này ở màn admin 📋 Biểu Mẫu nhưng trước đây form thật không hề render/thu thập — dead config, admin
    // đánh dấu bắt buộc mà nhân viên không bao giờ thấy field đó. Mirror ĐÚNG khuôn UNIFORM_ISSUE/TRANSFER.
    renderDynamicInputsForModule('UNIFORM_ADJUST_STOCK', 'dynamicFieldsContainer_UNIFORM_ADJUST_STOCK');
    renderDynamicInputsForModule('UNIFORM_ADJUST_EMPLOYEE', 'dynamicFieldsContainer_UNIFORM_ADJUST_EMPLOYEE');
  }
  if (subTab === 'REGISTRATION') {
    document.getElementById('uniformStockInWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformRegPeriodWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformReconcileWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformRegisterWrap').classList.toggle('hidden', !canRegisterUniformClient(currentUser));
    document.getElementById('uniformReceiveWrap').classList.toggle('hidden', !canStore);
    if (canHc) {
      renderUniformStockInNameOptions(); closeUniformStockInForm(); renderUniformCentralStockTable();
      closeUniformRegPeriodForm(); renderUniformRegPeriodCatalogPicker(); renderUniformRegPeriodsList();
      renderUniformReconcilePeriodOptions();
    }
    if (canRegisterUniformClient(currentUser)) { renderUniformRegisterPeriodOptions(); renderUniformMyRegistrations(); }
    if (canStore) renderUniformReceiveQueue();
  }
  if (subTab === 'STOCK') { renderUniformStockStoreFilterOptions(); renderUniformStock(); }
  if (subTab === 'DASHBOARD') { renderUniformDashboard(); }
  if (subTab === 'MINE') { renderUniformMineTab(); }
}

// Mã SKU (Phase 2) — sinh 1 LẦN lúc Giám Đốc Siêu Thị xác nhận nhận LẦN ĐẦU 1 (mặt hàng,size), lưu
// trong DB.uniformCatalog[].codesBySize[size] (mirror backfillUniformSkuCodes() ở
// lib/recordActions.js) — TÁI SỬ DỤNG cho mọi siêu thị/kỳ khác xác nhận cùng (mặt hàng,size) sau đó.
// Trả về '' nếu chưa từng được xác nhận ở đâu cả (chưa sinh mã).
function uniformSkuFor(name, size) {
  const entry = (DB.uniformCatalog || []).find(c => c.name === name);
  return entry?.codesBySize?.[size || ''] || '';
}
// Định dạng hiển thị CHUẨN "loại — cỡ — mã" dùng chung mọi nơi liệt kê đồng phục (danh mục, dropdown
// cấp phát, bảng tồn kho, bảng đang giữ) — mã bỏ qua nếu chưa sinh (kỳ chưa từng được xác nhận).
function formatUniformLabel(name, size, code) {
  const parts = [name, size || '—'];
  if (code) parts.push(code);
  return parts.map(escapeHtml).join(' — ');
}

function uniformItemsSummary(items) {
  return (items || []).map(it => {
    const code = uniformSkuFor(it.name, it.size);
    return `${formatUniformLabel(it.name, it.size, code)}: ${it.qty}`;
  }).join(', ') || '—';
}

// ============ Danh Mục Đồng Phục (Quản Trị Viên / Hành Chính thêm/sửa/xoá — xem ADMIN_ONLY_KEYS +
// isCurrentlyAdminOrUniformManage() ở routes/data.js) ============
function renderUniformCatalogList() {
  const wrap = document.getElementById('uniformCatalogListWrap');
  const form = document.getElementById('uniformCatalogAdminForm');
  if (!wrap) return;
  const canEdit = !!currentUser.perms?.admin || canManageUniform(currentUser);
  // Thu gọn form (pattern chuẩn mhVendorFormWrap, 10/2026): quyền canEdit giờ gác NÚT "+ Thêm Mặt Hàng"
  // — form chỉ bị ÉP ẩn lại khi mất quyền (an toàn nếu đang mở dở), KHÔNG tự mở lại mỗi lần render như
  // trước (renderUniformCatalogList() gọi lại rất nhiều lần — sau mỗi lần thêm/sửa/xoá mặt hàng).
  if (form && !canEdit) form.classList.add('hidden');
  document.getElementById('btnUniformCatalogNew')?.classList.toggle('hidden', !canEdit);
  // Khối Excel (Tải Mẫu/Xuất/Nhập) cùng quyền với form Thêm/Sửa — gate ghi uniformCatalog ở
  // routes/data.js cũng chỉ admin/uniformManage.
  document.getElementById('objectCatalogExcelTools_uniformCatalog')?.classList.toggle('hidden', !canEdit);
  const catalog = DB.uniformCatalog || [];
  if (!catalog.length) {
    wrap.innerHTML = `<div class="text-xs text-gray-500 italic bg-white p-3 rounded border">Chưa có mặt hàng nào trong danh mục.</div>`;
    return;
  }
  wrap.innerHTML = catalog.map(c => `
    <div class="bg-white p-2.5 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div>
        <span class="font-bold text-slate-800 text-xs">${escapeHtml(c.name)}</span>
        <div class="text-[11px] text-gray-500 mt-0.5">
          ${(c.sizes || []).map(s => `<span class="inline-block mr-2">${escapeHtml(s)}${c.codesBySize?.[s] ? ` <span class="text-cyan-700 font-mono">(${escapeHtml(c.codesBySize[s])})</span>` : ' <span class="italic">(chưa có mã)</span>'}</span>`).join('') || 'Không có size'}
        </div>
        ${c.note ? `<div class="text-[11px] text-amber-700 italic mt-0.5">📝 ${escapeHtml(c.note)}</div>` : ''}
      </div>
      ${canEdit ? `<div class="whitespace-nowrap">
        <button type="button" data-op="editUniformCatalogItem" data-arg0="${c.id}" class="text-indigo-600 hover:text-indigo-800 text-xs font-bold mr-2">✏️ Sửa</button>
        <button type="button" data-op="deleteUniformCatalogItem" data-arg0="${c.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xóa</button>
      </div>` : ''}
    </div>
  `).join('');
  // Kỳ Đăng Ký (REGISTRATION, 12/2026) — "Danh Mục Đồng Phục" giờ DÙNG CHUNG với tab này (xem
  // uniformCatalogSharedWrap/uniformSection.html) nên mọi thay đổi catalog (thêm/sửa/xoá tay LẪN Nhập
  // Excel qua OBJECT_CATALOG_EXCEL_CONFIG.uniformCatalog, core.js) đều gọi lại renderUniformCatalogList()
  // này — refresh LUÔN khung chọn mặt hàng lúc tạo kỳ nếu đang mở, để mặt hàng mới hiện ra ngay, không
  // cần đóng/mở lại form "+ Tạo Kỳ Đăng Ký".
  if (document.getElementById('uniformRegPeriodCatalogPicker')) renderUniformRegPeriodCatalogPicker();
}

// editingUniformCatalogId — id mặt hàng đang SỬA qua form phía trên (10/2026, thêm nút "✏️ Sửa" — trước
// đây chỉ Xoá, gõ sai tên/size phải xoá tạo lại từ đầu, MẤT LUÔN Mã SKU đã sinh cho từng size vì
// deleteUniformCatalogItem() xoá hẳn cả object kèm codesBySize). null = đang ở chế độ THÊM MỚI (như cũ).
let editingUniformCatalogId = null;

// Thu gọn form Danh Mục Đồng Phục (pattern chuẩn mhVendorFormWrap/openMhVendorForm, module-muahang.js).
// openUniformCatalogForm() dùng cho nút "+ Thêm Mặt Hàng" — CHỦ Ý gọi lại cancelEditUniformCatalogItem()
// để luôn mở ra ở chế độ "+ Thêm" sạch, không giữ dở dang sửa từ lần trước.
function openUniformCatalogForm() {
  cancelEditUniformCatalogItem();
  document.getElementById('uniformCatalogAdminForm').classList.remove('hidden');
}
function closeUniformCatalogForm() {
  document.getElementById('uniformCatalogAdminForm').classList.add('hidden');
  cancelEditUniformCatalogItem();
}

function editUniformCatalogItem(id) {
  const item = (DB.uniformCatalog || []).find(c => c.id === id);
  if (!item) return;
  editingUniformCatalogId = id;
  document.getElementById('uniformCatalogName').value = item.name;
  document.getElementById('uniformCatalogSizes').value = (item.sizes || []).join(', ');
  document.getElementById('uniformCatalogNote').value = item.note || '';
  updateUniformCatalogFormSubmitUI();
  // Nút "✏️ Sửa" mở form lên luôn (form giờ ẨN mặc định, không tự mở theo quyền như trước) — KHÔNG gọi
  // openUniformCatalogForm() ở đây vì nó sẽ reset mất editingUniformCatalogId vừa gán phía trên.
  document.getElementById('uniformCatalogAdminForm').classList.remove('hidden');
}

function cancelEditUniformCatalogItem() {
  editingUniformCatalogId = null;
  document.getElementById('uniformCatalogName').value = '';
  document.getElementById('uniformCatalogSizes').value = '';
  document.getElementById('uniformCatalogNote').value = '';
  updateUniformCatalogFormSubmitUI();
}

function updateUniformCatalogFormSubmitUI() {
  const btn = document.getElementById('uniformCatalogSubmitBtn');
  if (btn) btn.textContent = editingUniformCatalogId != null ? '💾 Cập Nhật' : '+ Thêm';
  document.getElementById('uniformCatalogCancelEditBtn')?.classList.toggle('hidden', editingUniformCatalogId == null);
}

async function saveUniformCatalogItem() {
  const name = document.getElementById('uniformCatalogName').value.trim();
  const sizesRaw = document.getElementById('uniformCatalogSizes').value.trim();
  const note = (document.getElementById('uniformCatalogNote')?.value || '').trim().slice(0, 200);
  if (!name) return alert('Vui lòng nhập tên đồng phục!');
  const sizes = sizesRaw.split(',').map(s => s.trim()).filter(Boolean);
  if (!sizes.length) return alert('Vui lòng nhập ít nhất 1 size (cách nhau bằng dấu phẩy)!');
  const isEdit = editingUniformCatalogId != null;
  const prevCatalog = (DB.uniformCatalog || []).map(c => ({ ...c, sizes: [...(c.sizes || [])], codesBySize: { ...(c.codesBySize || {}) } }));
  // Trùng tên: chặn khi trùng với mặt hàng KHÁC — riêng đang sửa thì tên GIỮ NGUYÊN của chính nó không
  // tính là trùng (mới cho phép chỉ sửa lại size mà không phải đổi tên khác đi).
  if ((DB.uniformCatalog || []).some(c => c.name === name && c.id !== editingUniformCatalogId)) {
    return alert('Mặt hàng này đã có trong danh mục!');
  }
  if (isEdit) {
    const item = (DB.uniformCatalog || []).find(c => c.id === editingUniformCatalogId);
    if (!item) {
      alert('⚠️ Mặt hàng đang sửa không còn tồn tại (có thể vừa bị xoá) — huỷ sửa, vui lòng thêm lại nếu cần.');
      editingUniformCatalogId = null;
      document.getElementById('uniformCatalogName').value = '';
      document.getElementById('uniformCatalogSizes').value = '';
      document.getElementById('uniformCatalogNote').value = '';
      updateUniformCatalogFormSubmitUI();
      renderUniformCatalogList();
      return;
    }
    // Giữ lại Mã SKU (codesBySize) của những size VẪN CÒN sau khi sửa — chỉ size bị BỎ khỏi danh sách
    // mới mất mã đi kèm (mã đó không còn gắn với size nào của mặt hàng nữa nên không có gì để giữ).
    const keptCodes = {};
    for (const s of sizes) if (item.codesBySize?.[s]) keptCodes[s] = item.codesBySize[s];
    item.name = name;
    item.sizes = sizes;
    item.codesBySize = keptCodes;
    item.note = note;
    DB.uniformCatalog = [...DB.uniformCatalog];
    // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả, prevCatalog đã chụp sẵn ở trên.
    const saved = await syncStorage('uniformCatalog', { baseline: prevCatalog });
    if (!saved) { DB.uniformCatalog = prevCatalog; renderUniformCatalogList(); return; }
    logSystemAction('UNIFORM', 'UPDATE_UNIFORM_CATALOG', `Cập nhật mặt hàng Danh Mục Đồng Phục [${name}]`, 'SUCCESS', name);
    editingUniformCatalogId = null;
  } else {
    const nextId = (Math.max(0, ...(DB.uniformCatalog || []).map(c => c.id)) || 0) + 1;
    DB.uniformCatalog = [...(DB.uniformCatalog || []), { id: nextId, name, sizes, codesBySize: {}, note }];
    const saved = await syncStorage('uniformCatalog', { baseline: prevCatalog });
    if (!saved) { DB.uniformCatalog = prevCatalog; renderUniformCatalogList(); return; }
    logSystemAction('UNIFORM', 'ADD_UNIFORM_CATALOG', `Thêm mặt hàng vào Danh Mục Đồng Phục [${name}]`, 'SUCCESS', name);
  }
  document.getElementById('uniformCatalogName').value = '';
  document.getElementById('uniformCatalogSizes').value = '';
  document.getElementById('uniformCatalogNote').value = '';
  updateUniformCatalogFormSubmitUI();
  renderUniformCatalogList();
}

async function deleteUniformCatalogItem(id) {
  const item = (DB.uniformCatalog || []).find(c => c.id === id);
  if (!item) return;
  if (!confirm(`Xóa mặt hàng "${item.name}" khỏi Danh Mục Đồng Phục? Các kỳ cấp phát đã tạo trước đó vẫn giữ nguyên dữ liệu, chỉ không còn chọn được mặt hàng này cho kỳ mới.`)) return;
  const prevCatalog = (DB.uniformCatalog || []).map(c => ({ ...c, sizes: [...(c.sizes || [])], codesBySize: { ...(c.codesBySize || {}) } }));
  DB.uniformCatalog = (DB.uniformCatalog || []).filter(c => c.id !== id);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('uniformCatalog', { baseline: prevCatalog });
  if (!saved) { DB.uniformCatalog = prevCatalog; renderUniformCatalogList(); return; }
  logSystemAction('UNIFORM', 'DELETE_UNIFORM_CATALOG', `Xóa mặt hàng khỏi Danh Mục Đồng Phục [${item.name}]`, 'SUCCESS', item.name);
  renderUniformCatalogList();
}

// ============ Kỳ Cấp Phát (Hành Chính — uniformManage) ============
function resetUniformPeriodForm() {
  document.getElementById('uniformPeriodName').value = '';
  document.getElementById('uniformPeriodNote').value = '';
  uniformAllocBlocks = [];
  renderUniformAllocationBlocks();
}

// Thu gọn form "Tạo Kỳ Cấp Phát" (pattern chuẩn mhVendorFormWrap/openMhVendorForm, module-muahang.js).
// openUniformCreatePeriodForm() CHỦ Ý gọi lại resetUniformPeriodForm() để khối phân bổ theo siêu thị
// LUÔN sạch mỗi lần mở lại, không giữ dở dang của lần mở trước.
function openUniformCreatePeriodForm() {
  resetUniformPeriodForm();
  document.getElementById('uniformCreatePeriodBlock').classList.remove('hidden');
}
function closeUniformCreatePeriodForm() {
  document.getElementById('uniformCreatePeriodBlock').classList.add('hidden');
}

function addUniformAllocationBlock() {
  uniformAllocBlocks.push({ dept: '', items: [{ name: '', size: '', qty: 0 }] });
  renderUniformAllocationBlocks();
}

function removeUniformAllocationBlock(idx) {
  uniformAllocBlocks.splice(idx, 1);
  renderUniformAllocationBlocks();
}

function updateUniformAllocDept(idx, value) {
  if (!uniformAllocBlocks[idx]) return;
  uniformAllocBlocks[idx].dept = value;
}

// Ô nhập-tìm-kiếm siêu thị (thay dropdown vì DB.stores có thể rất dài) — chỉ chấp nhận đúng 1 tên siêu
// thị có thật trong DB.stores (gõ tự do không khớp -> để trống, validation lúc Tạo Kỳ Cấp Phát sẽ bắt).
function resolveUniformAllocDeptInput(blockIdx, rawValue) {
  const match = (DB.stores || []).find(s => s === rawValue.trim());
  updateUniformAllocDept(blockIdx, match || '');
  renderUniformAllocationBlocks();
}

function addUniformAllocItemRow(blockIdx) {
  if (!uniformAllocBlocks[blockIdx]) return;
  uniformAllocBlocks[blockIdx].items.push({ name: '', size: '', qty: 0 });
  renderUniformAllocationBlocks();
}

function removeUniformAllocItemRow(blockIdx, itemIdx) {
  if (!uniformAllocBlocks[blockIdx]) return;
  uniformAllocBlocks[blockIdx].items.splice(itemIdx, 1);
  renderUniformAllocationBlocks();
}

function updateUniformAllocItemField(blockIdx, itemIdx, field, value) {
  const item = uniformAllocBlocks[blockIdx]?.items?.[itemIdx];
  if (!item) return;
  item[field] = field === 'qty' ? (parseFloat(value) || 0) : value;
  // Đổi mặt hàng thì size cũ (thuộc mặt hàng khác trong Danh Mục Đồng Phục) không còn hợp lệ nữa — reset
  // rồi render lại để dropdown Size chỉ hiện đúng size của mặt hàng vừa chọn.
  if (field === 'name') {
    item.size = '';
    renderUniformAllocationBlocks();
  }
}

function renderUniformAllocationBlocks() {
  const wrap = document.getElementById('uniformAllocBlocksWrap');
  if (!wrap) return;
  const chosenDepts = uniformAllocBlocks.map(b => b.dept).filter(Boolean);
  wrap.innerHTML = uniformAllocBlocks.map((block, bIdx) => `
    <div class="bg-white p-3 rounded border space-y-2">
      <div class="flex items-center justify-between gap-2">
        <input value="${escapeHtml(block.dept)}" data-sdd-list="uniformAllocStoreDatalist_${bIdx}" autocomplete="off" data-op-change="resolveUniformAllocDeptInput" data-arg0="${bIdx}" data-arg-value="1" placeholder="Gõ tên siêu thị để tìm..." class="border p-1.5 rounded text-xs bg-white flex-1">
        <div id="uniformAllocStoreDatalist_${bIdx}" class="hidden sdd-dropdown" data-sdd-dropdown></div>
        <button type="button" data-op="removeUniformAllocationBlock" data-arg0="${bIdx}" class="text-red-600 hover:text-red-800 text-xs font-bold whitespace-nowrap">✕ Bỏ siêu thị này</button>
      </div>
      <table class="w-full text-xs border-collapse">
        <thead><tr class="bg-gray-100 text-left">
          <th class="border p-1">Tên Đồng Phục</th>
          <th class="border p-1 w-24">Size</th>
          <th class="border p-1 w-24">Số Lượng</th>
          <th class="border p-1 w-10"></th>
        </tr></thead>
        <tbody>
          ${block.items.map((it, iIdx) => {
            const catEntry = (DB.uniformCatalog || []).find(c => c.name === it.name);
            const sizes = catEntry ? (catEntry.sizes || []) : [];
            return `
            <tr>
              <td class="border p-1">
                <select data-op-change="updateUniformAllocItemField" data-arg0="${bIdx}" data-arg1="${iIdx}" data-arg2="name" data-arg-value="3" class="w-full border-0 p-1 text-xs bg-white">
                  <option value="">-- Chọn mặt hàng --</option>
                  ${(DB.uniformCatalog || []).map(c => `<option value="${escapeHtml(c.name)}" ${c.name === it.name ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select>
              </td>
              <td class="border p-1">
                <select data-op-change="updateUniformAllocItemField" data-arg0="${bIdx}" data-arg1="${iIdx}" data-arg2="size" data-arg-value="3" class="w-full border-0 p-1 text-xs bg-white" ${sizes.length ? '' : 'disabled'}>
                  <option value="">-- Size --</option>
                  ${sizes.map(s => `<option value="${escapeHtml(s)}" ${s === it.size ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                </select>
              </td>
              <td class="border p-1"><input type="number" min="0" value="${it.qty}" data-op-input="updateUniformAllocItemField" data-arg0="${bIdx}" data-arg1="${iIdx}" data-arg2="qty" data-arg-value="3" class="w-full border-0 p-1 text-xs"></td>
              <td class="border p-1 text-center"><button type="button" data-op="removeUniformAllocItemRow" data-arg0="${bIdx}" data-arg1="${iIdx}" class="text-red-500 hover:text-red-700">✕</button></td>
            </tr>
          `; }).join('')}
        </tbody>
      </table>
      <button type="button" data-op="addUniformAllocItemRow" data-arg0="${bIdx}" class="text-teal-700 text-xs font-bold hover:underline">+ Thêm dòng mặt hàng</button>
    </div>
  `).join('');
  uniformAllocBlocks.forEach((block, bIdx) => {
    sddSetOptions(`uniformAllocStoreDatalist_${bIdx}`, DB.stores.filter(d => d === block.dept || !chosenDepts.includes(d)));
  });
}

async function submitUniformPeriod() {
  const name = document.getElementById('uniformPeriodName').value.trim();
  if (!name) return alert('Vui lòng nhập tên kỳ cấp phát!');
  if (!uniformAllocBlocks.length) return alert('Vui lòng thêm ít nhất 1 siêu thị để phân bổ!');

  const allocations = [];
  for (const block of uniformAllocBlocks) {
    if (!block.dept) return alert('Vui lòng chọn siêu thị cho tất cả các dòng phân bổ đã thêm!');
    const items = block.items.filter(it => (it.name || '').trim() && it.qty > 0);
    if (!items.length) return alert(`Vui lòng nhập ít nhất 1 mặt hàng hợp lệ (có tên + số lượng > 0) cho siêu thị "${block.dept}"!`);
    allocations.push({ dept: block.dept, items });
  }
  const depts = allocations.map(a => a.dept);
  if (new Set(depts).size !== depts.length) return alert('Mỗi siêu thị chỉ được xuất hiện 1 lần trong 1 kỳ cấp phát!');

  let customData;
  try {
    customData = await collectDynamicFieldsData('UNIFORM_PERIOD');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    name,
    note: document.getElementById('uniformPeriodNote').value.trim(),
    allocations,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    customData
  };

  let newPeriod;
  try {
    const result = await callCreateAction('uniformPeriods', payload);
    newPeriod = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.uniformPeriods.unshift(newPeriod);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_PERIOD', `Tạo kỳ cấp phát đồng phục [${newPeriod.name}]`, 'SUCCESS', newPeriod.name);
  // Email "Cần phê duyệt" (đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình — trước đây CHƯA
  // có email nào cho sự kiện này) — kỳ cấp phát LUÔN tạo ra ở approvalStatus PENDING_APPROVAL (xem
  // extraValidate() uniformPeriods, lib/createValidation.js), gửi đúng những người có uniformApprove/
  // uniformManage (canApproveUniformClient() — quyền phẳng toàn công ty, không theo phòng ban/siêu thị).
  const periodApprovers = getFlatApproverUsernames(['uniformApprove', 'uniformManage']);
  if (periodApprovers.length) {
    notifyUsersByEmail('UNIFORM', 'NOTIFY_APPROVAL_NEEDED', newPeriod.name, periodApprovers,
      `[VPDT] Kỳ cấp phát đồng phục "${newPeriod.name}" cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: 'Đồng Phục - Kỳ Cấp Phát', ticketNumber: newPeriod.name,
        summary: `Phân bổ cho ${newPeriod.allocations.length} siêu thị`,
        creatorName: currentUser.name, creatorDept: currentUser.dept, createdAt: newPeriod.createdAt,
        stepName: 'Duyệt kỳ cấp phát'
      }));
  }
  alert('✅ Đã tạo kỳ cấp phát đồng phục!');
  resetUniformPeriodForm();
  closeUniformCreatePeriodForm();
  renderUniformPeriodsList();
}

function uniformAllocStatusBadge(status) {
  if (status === 'CONFIRMED') return `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">✅ Đã xác nhận</span>`;
  return `<span class="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-bold text-[11px]">⏳ Chờ xác nhận</span>`;
}

// Cổng duyệt Ở CẤP KỲ (Phase 2) — mirror uniformAllocStatusBadge() ở trên nhưng cho field approvalStatus
// của CẢ KỲ (không phải per-allocation). Kỳ tạo trước Phase 2 (approvalStatus rỗng) coi như đã duyệt.
function uniformPeriodApprovalBadge(period) {
  const status = period.approvalStatus;
  if (!status || status === 'APPROVED') return `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">✔️ Đã duyệt</span>`;
  if (status === 'REJECTED') return `<span class="px-2 py-0.5 bg-red-100 text-red-800 rounded font-bold text-[11px]">⛔ Đã từ chối</span>`;
  return `<span class="px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded font-bold text-[11px]">⏳ Chờ duyệt</span>`;
}

function filterUniformPeriodByCard(status) {
  applyDashboardCardFilter({ filterStatusUniformPeriod: status }, null, renderUniformPeriodsList);
}

function renderUniformPeriodsList() {
  const wrap = document.getElementById('uniformPeriodsListWrap');
  if (!wrap) return;
  const statusFilter = document.getElementById('filterStatusUniformPeriod')?.value || '';
  const uniformPeriodDashCards = [
    { key: '', label: 'Tổng Kỳ Cấp Phát', count: DB.uniformPeriods.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING_APPROVAL', label: 'Đang Chờ Duyệt', count: DB.uniformPeriods.filter(p => p.approvalStatus === 'PENDING_APPROVAL').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đã Duyệt', count: DB.uniformPeriods.filter(p => !p.approvalStatus || p.approvalStatus === 'APPROVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Từ Chối', count: DB.uniformPeriods.filter(p => p.approvalStatus === 'REJECTED').length, colorClass: 'border-l-red-500' }
  ];
  const dashEl = document.getElementById('uniformPeriodDashboardCards');
  if (dashEl) dashEl.innerHTML = buildDashboardCardsHTML(uniformPeriodDashCards, statusFilter, 'filterUniformPeriodByCard');

  const filteredPeriods = DB.uniformPeriods.filter(p => !statusFilter || (statusFilter === 'APPROVED' ? (!p.approvalStatus || p.approvalStatus === 'APPROVED') : p.approvalStatus === statusFilter));
  if (!filteredPeriods.length) {
    wrap.innerHTML = `<div class="text-center p-6 text-gray-500 italic bg-white rounded border">Chưa có kỳ cấp phát nào.</div>`;
    return;
  }
  const canApprove = canApproveUniformClient(currentUser);
  wrap.innerHTML = sortByCreatedAtDesc(filteredPeriods).map(p => `
    <div class="bg-white rounded border overflow-hidden">
      <div class="flex items-center justify-between gap-2 p-3 bg-gray-50 border-b flex-wrap">
        <div>
          <div class="font-bold text-teal-800 text-sm">${escapeHtml(p.name)}</div>
          <div class="mt-0.5">${uniformPeriodApprovalBadge(p)}</div>
          <div class="text-[11px] text-gray-500 mt-0.5">Tạo bởi ${escapeHtml(p.creatorName || p.creator || '')} lúc ${escapeHtml(p.createdAt || '')}${p.note ? ` — ${escapeHtml(p.note)}` : ''}</div>
          ${p.approvalStatus === 'REJECTED' && p.rejectReason ? `<div class="text-[11px] text-red-600 mt-0.5">Lý do từ chối: ${escapeHtml(p.rejectReason)}</div>` : ''}
          ${p.approvalStatus === 'APPROVED' ? `<div class="text-[11px] text-green-700 mt-0.5">Duyệt bởi ${escapeHtml(p.approvedByName || '')} lúc ${escapeHtml(p.approvedAt || '')}</div>` : ''}
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          ${(canApprove && p.approvalStatus === 'PENDING_APPROVAL') ? `
            <button type="button" data-op="approveUniformPeriodAction" data-arg0="${p.id}" class="bg-emerald-600 text-white px-3 py-1 rounded text-xs font-bold hover:bg-emerald-700">✔️ Duyệt</button>
            <button type="button" data-op="rejectUniformPeriodAction" data-arg0="${p.id}" class="bg-red-600 text-white px-3 py-1 rounded text-xs font-bold hover:bg-red-700">✕ Từ Chối</button>
          ` : ''}
          ${canManageUniform(currentUser) ? `<button type="button" data-op="openEditUniformPeriod" data-arg0="${p.id}" class="bg-blue-100 hover:bg-blue-200 text-blue-700 px-3 py-1 rounded text-xs font-bold">✏️ Sửa</button>` : ''}
          ${currentUser.perms?.admin ? `<button type="button" data-op="deleteUniformPeriodAction" data-arg0="${p.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xóa</button>` : ''}
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead><tr class="bg-gray-100 text-left">
            <th class="border p-2">Siêu Thị</th>
            <th class="border p-2">Mặt Hàng Phân Bổ</th>
            <th class="border p-2">Trạng Thái</th>
            <th class="border p-2">Người Xác Nhận</th>
          </tr></thead>
          <tbody>
            ${(p.allocations || []).map(a => `
              <tr>
                <td class="border p-2 font-semibold">${escapeHtml(a.dept)}</td>
                <td class="border p-2">${uniformItemsSummary(a.items)}</td>
                <td class="border p-2">${uniformAllocStatusBadge(a.status)}</td>
                <td class="border p-2 text-[11px]">${a.status === 'CONFIRMED' ? `${escapeHtml(a.confirmedByName || '')} — ${escapeHtml(a.confirmedAt || '')}` : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `).join('');
}

function approveUniformPeriodAction(periodId) {
  showConfirmModal({
    title: 'Duyệt Kỳ Cấp Phát',
    bodyHTML: 'Duyệt kỳ cấp phát này? Sau khi duyệt, Giám Đốc các Siêu Thị liên quan mới bắt đầu xác nhận được phần phân bổ của mình.',
    confirmLabel: 'Duyệt',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('uniformPeriods', periodId, 'approve', {});
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformPeriods.findIndex(x => x.id === periodId);
      if (idx !== -1) DB.uniformPeriods[idx] = result.item;
      logSystemAction('UNIFORM', 'APPROVE_UNIFORM_PERIOD', `Duyệt kỳ cấp phát đồng phục [${result.item.name}]`, 'SUCCESS', result.item.name);
      showApprovalToast('✅ Đã duyệt kỳ cấp phát!');
      renderUniformPeriodsList();
    }
  });
}

function rejectUniformPeriodAction(periodId) {
  showConfirmModal({
    title: 'Từ Chối Kỳ Cấp Phát',
    bodyHTML: `
      <div class="space-y-2">
        <div class="text-xs text-gray-600">Từ chối là QUYẾT ĐỊNH CUỐI CÙNG — kỳ này sẽ không bao giờ xác nhận được nữa sau khi từ chối.</div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Lý Do</label>
          <textarea id="uniformPeriodRejectReason" rows="2" class="w-full border p-1.5 rounded text-xs" placeholder="Không bắt buộc..."></textarea>
        </div>
      </div>
    `,
    confirmLabel: 'Từ Chối',
    onConfirm: async () => {
      const reason = document.getElementById('uniformPeriodRejectReason').value.trim();
      let result;
      try {
        result = await callRecordAction('uniformPeriods', periodId, 'reject', { reason });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformPeriods.findIndex(x => x.id === periodId);
      if (idx !== -1) DB.uniformPeriods[idx] = result.item;
      logSystemAction('UNIFORM', 'REJECT_UNIFORM_PERIOD', `Từ chối kỳ cấp phát đồng phục [${result.item.name}]`, 'SUCCESS', result.item.name);
      alert('✅ Đã từ chối kỳ cấp phát!');
      renderUniformPeriodsList();
    }
  });
}

// Sửa tên/ghi chú 1 kỳ cấp phát đã tạo — CỐ Ý CHỈ cho sửa 2 field mô tả này qua modal nhỏ dùng
// showConfirmModal() có sẵn (không dựng lại toàn bộ form phân bổ phức tạp), KHÔNG đụng allocations[]
// (xem editUniformPeriod() ở lib/recordActions.js — lý do không cho sửa phân bổ sau khi tạo).
function openEditUniformPeriod(id) {
  const p = DB.uniformPeriods.find(x => x.id === id);
  if (!p) return;
  showConfirmModal({
    title: 'Sửa Kỳ Cấp Phát',
    bodyHTML: `
      <div class="space-y-2">
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Tên Kỳ Cấp Phát</label>
          <input id="uniformPeriodEditName" value="${escapeHtml(p.name)}" class="w-full border p-1.5 rounded text-xs">
        </div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Ghi Chú</label>
          <input id="uniformPeriodEditNote" value="${escapeHtml(p.note || '')}" class="w-full border p-1.5 rounded text-xs">
        </div>
      </div>
    `,
    confirmLabel: 'Lưu Thay Đổi',
    onConfirm: async () => {
      const name = document.getElementById('uniformPeriodEditName').value.trim();
      const note = document.getElementById('uniformPeriodEditNote').value.trim();
      if (!name) return alert('Vui lòng nhập tên kỳ cấp phát!');
      let result;
      try {
        result = await callRecordAction('uniformPeriods', id, 'edit', { name, note });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformPeriods.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformPeriods[idx] = result.item;
      logSystemAction('UNIFORM', 'EDIT_UNIFORM_PERIOD', `Sửa kỳ cấp phát đồng phục [${result.item.name}]`, 'SUCCESS', result.item.name);
      alert('✅ Đã cập nhật kỳ cấp phát!');
      renderUniformPeriodsList();
    }
  });
}

function deleteUniformPeriodAction(id) {
  const p = DB.uniformPeriods.find(x => x.id === id);
  if (!p) return;
  deleteRecordAdminOnly('uniformPeriods', id, `kỳ cấp phát đồng phục ${p.name}`, () => {
    DB.uniformPeriods = DB.uniformPeriods.filter(x => x.id !== id);
    logSystemAction('UNIFORM', 'DELETE_UNIFORM_PERIOD', `Xóa kỳ cấp phát đồng phục [${p.name}]`, 'SUCCESS', p.name);
    renderUniformPeriodsList();
    renderUniformStock();
  });
}

// ============ Xác Nhận / Cấp Phát (Giám Đốc Siêu Thị — uniformStoreManage) ============
function renderUniformPendingAllocations() {
  const wrap = document.getElementById('uniformPendingAllocList');
  const noNote = document.getElementById('uniformNoPendingAllocNote');
  if (!wrap) return;
  const pending = [];
  for (const p of DB.uniformPeriods) {
    // Cổng duyệt Ở CẤP KỲ (Phase 2) — kỳ chưa/không được duyệt thì KHÔNG hiện ra để xác nhận, kể cả
    // với admin/uniformManage (server đã lọc cho uniformStoreManage thuần, đây là phòng thủ thêm cho
    // trường hợp 1 tài khoản vừa admin/uniformManage vừa đang đứng vai trò Giám Đốc Siêu Thị của mình).
    if (p.approvalStatus && p.approvalStatus !== 'APPROVED') continue;
    for (const a of (p.allocations || [])) {
      if (a.dept === currentUser.dept && a.status === 'PENDING_CONFIRM') pending.push({ period: p, alloc: a });
    }
  }
  noNote.classList.toggle('hidden', pending.length > 0);
  wrap.innerHTML = pending.map(({ period, alloc }) => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div>
        <div class="font-bold text-amber-900 text-xs">${escapeHtml(period.name)}</div>
        <div class="text-[11px] text-gray-600">${uniformItemsSummary(alloc.items)}</div>
      </div>
      <button type="button" data-op="confirmUniformAllocationAction" data-arg0="${period.id}" data-arg1="${alloc.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-700">✅ Xác Nhận Đã Nhận</button>
    </div>
  `).join('');
}

function confirmUniformAllocationAction(periodId, allocationId) {
  showConfirmModal({
    title: 'Xác Nhận Nhận Đồng Phục',
    bodyHTML: 'Bạn xác nhận siêu thị đã nhận đủ số lượng đồng phục này từ Hành Chính? Sau khi xác nhận, số lượng sẽ được tính vào tồn kho để cấp cho nhân viên.',
    confirmLabel: 'Xác Nhận',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('uniformPeriods', periodId, 'confirm-allocation', { allocationId });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformPeriods.findIndex(x => x.id === periodId);
      if (idx !== -1) DB.uniformPeriods[idx] = result.item;
      // Phase 2: server có thể trả kèm uniformCatalog đã cập nhật (SKU vừa sinh/tái sử dụng cho phần
      // vừa xác nhận) — cập nhật ngay để hiện mã mới mà không cần tải lại trang, xem routes/records.js.
      if (result.uniformCatalog) DB.uniformCatalog = result.uniformCatalog;
      logSystemAction('UNIFORM', 'CONFIRM_UNIFORM_ALLOC', `Xác nhận nhận đồng phục kỳ [${result.item.name}]`, 'SUCCESS', result.item.name);
      renderUniformPendingAllocations();
      renderUniformStock();
    }
  });
}

// Danh sách nhân viên siêu thị mình dùng chung cho 2 ô nhập-tìm-kiếm nhân viên (Cấp Phát + Thu Hồi) —
// thay dropdown vì 1 siêu thị có thể có rất nhiều nhân viên. Option hiển thị "Tên (tài_khoản)" để gõ
// tìm được theo cả tên lẫn tài khoản (resolveUniformEmployeeInput() khớp lại nguyên cụm này).
function renderUniformIssueEmployeeOptions() {
  const employees = (DB.users || []).filter(u => u.dept === currentUser.dept && u.posType !== 'HO' && u.active !== false);
  sddSetOptions('uniformStoreEmployeesDatalist', employees.map(u => `${u.name} (${u.username})`));
  uniformStoreEmployeesCache = employees;
}

// Khớp text đang gõ trong ô #inputId (định dạng "Tên (tài_khoản)") với đúng 1 nhân viên còn hiệu lực
// của siêu thị mình -> ghi username vào input ẩn #hiddenId; không khớp (gõ tự do/chưa chọn xong) thì để
// trống, validation lúc submit sẽ bắt lỗi "chưa chọn nhân viên".
function resolveUniformEmployeeInput(inputId, hiddenId) {
  const raw = document.getElementById(inputId).value;
  const m = raw.match(/\(([^()]+)\)\s*$/);
  const username = m ? m[1].trim() : '';
  const found = (uniformStoreEmployeesCache || []).some(u => u.username === username);
  document.getElementById(hiddenId).value = found ? username : '';
}

// Wrapper cho ô "Nhân Viên" ở khối Thu Hồi Từ Nhân Viên — oninput gốc gọi 2 hàm liền
// (resolveUniformEmployeeInput rồi renderUniformAdjEmpItemOptions để nạp lại dropdown mặt hàng theo
// đúng nhân viên vừa gõ) nhưng data-op-seq chỉ được xử lý ở sự kiện click, không có ở input, nên gộp
// thành 1 hàm để dùng với data-op-input.
function resolveUniformAdjEmpEmployeeInputAndRefresh(inputId, hiddenId) {
  resolveUniformEmployeeInput(inputId, hiddenId);
  renderUniformAdjEmpItemOptions();
}

function resetUniformIssueForm() {
  document.getElementById('uniformIssueEmployee').value = '';
  document.getElementById('uniformIssueEmployeeUsername').value = '';
  document.getElementById('uniformIssueCode').value = '';
  document.getElementById('uniformIssueNote').value = '';
  uniformIssueItems = [{ name: '', size: '', qty: 0 }];
  renderUniformIssueItems();
}

// Thu gọn form "Cấp Đồng Phục Cho Nhân Viên" (pattern chuẩn mhVendorFormWrap/openMhVendorForm,
// module-muahang.js) — wrap MỚI (form này trước đây không có id riêng). openUniformIssueForm() CHỦ Ý gọi
// lại resetUniformIssueForm() để bảng mặt hàng động LUÔN sạch mỗi lần mở lại.
function openUniformIssueForm() {
  resetUniformIssueForm();
  document.getElementById('uniformIssueFormWrap').classList.remove('hidden');
}
function closeUniformIssueForm() {
  document.getElementById('uniformIssueFormWrap').classList.add('hidden');
}

function addUniformIssueItemRow() {
  uniformIssueItems.push({ name: '', size: '', qty: 0 });
  renderUniformIssueItems();
}

function removeUniformIssueItemRow(idx) {
  uniformIssueItems.splice(idx, 1);
  renderUniformIssueItems();
}

function updateUniformIssueItemField(idx, field, value) {
  if (!uniformIssueItems[idx]) return;
  uniformIssueItems[idx][field] = field === 'qty' ? (parseFloat(value) || 0) : value;
}

// Chọn mặt hàng CHỌN được 1 dòng "tên|||size" duy nhất từ ĐÚNG những gì siêu thị đang có tồn kho > 0
// (đã được Hành Chính phân bổ VÀ Giám Đốc Siêu Thị xác nhận) — không còn 2 ô tên/size gõ tự do như
// trước (dễ gõ sai lệch với đúng dữ liệu đã phân bổ, xem computeUniformStockClient()).
function updateUniformIssueItemNameSize(idx, value) {
  if (!uniformIssueItems[idx]) return;
  const sep = value.indexOf('|||');
  uniformIssueItems[idx].name = sep === -1 ? '' : value.slice(0, sep);
  uniformIssueItems[idx].size = sep === -1 ? '' : value.slice(sep + 3);
}

function renderUniformIssueItems() {
  const wrap = document.getElementById('uniformIssueItemsWrap');
  if (!wrap) return;
  const stock = computeUniformStockClient(currentUser.dept);
  const options = Array.from(stock.values()).filter(r => r.stock > 0).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  wrap.innerHTML = `
    <table class="w-full text-xs border-collapse bg-white">
      <thead><tr class="bg-gray-100 text-left">
        <th class="border p-1">Đồng Phục — Size (còn tồn kho)</th>
        <th class="border p-1 w-24">Số Lượng</th>
        <th class="border p-1 w-10"></th>
      </tr></thead>
      <tbody>
        ${uniformIssueItems.map((it, idx) => {
          const currentKey = `${it.name}|||${it.size || ''}`;
          return `
          <tr>
            <td class="border p-1">
              <select data-op-change="updateUniformIssueItemNameSize" data-arg0="${idx}" data-arg-value="1" class="w-full border-0 p-1 text-xs bg-white">
                <option value="">-- Chọn mặt hàng --</option>
                ${options.map(o => {
                  const key = `${o.name}|||${o.size}`;
                  const code = uniformSkuFor(o.name, o.size);
                  return `<option value="${escapeHtml(key)}" ${key === currentKey ? 'selected' : ''}>${formatUniformLabel(o.name, o.size, code)} (còn ${o.stock})</option>`;
                }).join('')}
              </select>
            </td>
            <td class="border p-1"><input type="number" min="0" value="${it.qty}" data-op-input="updateUniformIssueItemField" data-arg0="${idx}" data-arg1="qty" data-arg-value="2" class="w-full border-0 p-1 text-xs"></td>
            <td class="border p-1 text-center"><button type="button" data-op="removeUniformIssueItemRow" data-arg0="${idx}" class="text-red-500 hover:text-red-700">✕</button></td>
          </tr>
        `; }).join('')}
      </tbody>
    </table>
    ${!options.length ? `<p class="text-xs text-gray-500 italic mt-1">Siêu thị chưa có tồn kho đồng phục nào (chưa xác nhận nhận, hoặc đã cấp/hỏng/hủy/mất hết).</p>` : ''}
  `;
}

async function callCreateUniformIssuance(payload) {
  const res = await fetch('/api/records/uniformIssuances/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  if (res.status === 401) {
    handleSessionExpired();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body; // { ok, item }
}

async function submitUniformIssuance() {
  const employeeUsername = document.getElementById('uniformIssueEmployeeUsername').value;
  if (!employeeUsername) return alert('Vui lòng chọn nhân viên nhận đồng phục!');
  const items = uniformIssueItems.filter(it => (it.name || '').trim() && it.qty > 0);
  if (!items.length) return alert('Vui lòng nhập ít nhất 1 mặt hàng hợp lệ (có tên + số lượng > 0)!');

  let customData;
  try {
    customData = await collectDynamicFieldsData('UNIFORM_ISSUE');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    code: document.getElementById('uniformIssueCode').value.trim(),
    employeeUsername,
    items,
    note: document.getElementById('uniformIssueNote').value.trim(),
    customData
  };

  let newIssuance;
  try {
    const result = await callCreateUniformIssuance(payload);
    newIssuance = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.uniformIssuances.unshift(newIssuance);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_ISSUANCE', `Cấp đồng phục cho nhân viên [${newIssuance.employeeName}]`, 'SUCCESS', newIssuance.code || '');
  alert('✅ Đã cấp đồng phục cho nhân viên!');
  resetUniformIssueForm();
  closeUniformIssueForm();
  renderUniformIssuancesTable();
  // Cấp phát xong -> nhân viên vừa nhận phải hiện NGAY trong bảng "Đang Giữ" và dropdown "Đồng Phục —
  // Size" của "Báo Hỏng/Hủy (Từ Kho)" phải cập nhật lại đúng tồn kho còn lại (trước đây thiếu 2 dòng
  // này, phải chuyển tab qua lại mới thấy đúng dữ liệu).
  renderUniformHoldingsTable();
  renderUniformAdjStockItemOptions();
  renderUniformStock();
}

// Badge trạng thái xác nhận đã nhận (yêu cầu mới) — dùng chung cho bảng lịch sử VÀ bảng đang giữ.
function uniformAckBadgeHTML(item) {
  return item.ackStatus === 'ACKNOWLEDGED'
    ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 whitespace-nowrap">✅ Đã xác nhận</span>`
    : `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 whitespace-nowrap">⏳ Chờ xác nhận</span>`;
}

// renderUniformIssuancesStoreFilterOptions() — CÙNG khuôn renderUniformStockStoreFilterOptions() ngay
// trong file này (tab "📦 Kho") — ô lọc CHỈ hiện cho canManageUniform() (server đã cho uniformManage xem
// TOÀN BỘ uniformIssuances mọi siêu thị, xem canViewUniformIssuance()/lib/recordViewScope.js — trước đây
// renderUniformIssuancesTable() bên dưới lại tự hard-code chỉ lọc đúng dept của người đang đăng nhập,
// bỏ phí dữ liệu server đã gửi đủ).
function renderUniformIssuancesStoreFilterOptions() {
  const wrap = document.getElementById('uniformIssuancesStoreFilterWrap');
  const datalist = document.getElementById('uniformIssuancesStoresFilterDatalist');
  if (!wrap || !datalist) return;
  if (!canManageUniform(currentUser)) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  const depts = [...new Set((DB.uniformIssuances || []).map(x => x.dept).filter(Boolean))].sort();
  sddSetOptions('uniformIssuancesStoresFilterDatalist', depts);
}
function renderUniformIssuancesTable() {
  const tbody = document.getElementById('uniformIssuancesTableBody');
  if (!tbody) return;
  const canHc = canManageUniform(currentUser);
  // canHc: mặc định gộp TẤT CẢ siêu thị (theo yêu cầu người dùng), gõ vào ô lọc để thu hẹp còn 1 siêu
  // thị — khớp substring không phân biệt hoa/thường, cùng cách "📦 Kho" đang làm. KHÔNG có quyền này
  // (chỉ uniformStoreManage/tự xem phiếu của mình) thì GIỮ NGUYÊN hành vi cũ: chỉ đúng siêu thị mình.
  const filterVal = (document.getElementById('uniformIssuancesStoreFilter')?.value || '').trim().toLowerCase();
  const rows = canHc
    ? (DB.uniformIssuances || []).filter(x => !filterVal || String(x.dept || '').toLowerCase().includes(filterVal))
    : DB.uniformIssuances.filter(x => x.dept === currentUser.dept);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Chưa có phiếu cấp phát nào.</td></tr>`;
    return;
  }
  tbody.innerHTML = sortByCreatedAtDesc(rows).map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-semibold">${escapeHtml(r.dept || '')}</td>
      <td class="border p-2">${escapeHtml(r.code || '—')}</td>
      <td class="border p-2">${escapeHtml(r.employeeName || '')}</td>
      <td class="border p-2">${uniformItemsSummary(r.items)}</td>
      <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
      <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="border p-2 text-center">
        ${uniformAckBadgeHTML(r)}
        ${(currentUser.username === r.employeeUsername && r.ackStatus !== 'ACKNOWLEDGED')
          ? `<button type="button" data-op="acknowledgeUniformIssuanceAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-teal-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-teal-700">✅ Xác nhận đã nhận</button>`
          : uniformAckOnBehalfButtonHTML(r)}
        <button type="button" data-op="viewUniformIssuanceSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
      </td>
    </tr>
  `).join('');
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): nhân viên nghỉ việc/khoá tài khoản TRƯỚC KHI kịp bấm
// "Xác nhận đã nhận" thì phiếu treo vĩnh viễn ở PENDING_ACK — server (acknowledgeUniformIssuance(),
// lib/recordActions.js) đã cho phép canManageUniformStore xác nhận HỘ khi nhân viên đó active:false;
// nút này chỉ hiện đúng lúc đó (còn hoạt động thì vẫn phải tự nhân viên bấm, không đổi hành vi cũ).
function uniformAckOnBehalfButtonHTML(r) {
  if (r.ackStatus === 'ACKNOWLEDGED' || !canManageUniformStore(currentUser)) return '';
  const employee = (DB.users || []).find(u => u.username === r.employeeUsername);
  if (!employee || employee.active !== false) return '';
  return `<button type="button" data-op="acknowledgeUniformIssuanceAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-gray-500 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-gray-600">✅ Xác nhận hộ (đã nghỉ việc)</button>`;
}

// "Đồng Phục Của Tôi" (Hồ Sơ Cá Nhân, #pfUniformSection, xem core.js setProfileSubTab('UNIFORM')) —
// LUÔN dùng được cho MỌI tài khoản (không cần uniformManage/uniformStoreManage): liệt kê chính DB.
// uniformIssuances của mình (server đã tự lọc đúng phạm vi này ở canViewUniformIssuance(), xem
// lib/recordViewScope.js) kèm badge + nút xác nhận cho TỪNG phiếu.
function renderMyUniformIssuancesTable() {
  const wrap = document.getElementById('pfUniformListWrap');
  if (!wrap) return;
  const rows = (DB.uniformIssuances || []).filter(r => r.employeeUsername === currentUser.username)
    .sort((a, b) => (b.id || 0) - (a.id || 0));
  if (!rows.length) {
    wrap.innerHTML = '<p class="text-center text-gray-500 italic p-4">Bạn chưa được cấp phát đồng phục nào.</p>';
    return;
  }
  wrap.innerHTML = rows.map(r => `
    <div class="border rounded p-2 bg-gray-50">
      <div class="flex justify-between items-start gap-2">
        <div>
          <div class="font-bold text-gray-800">${escapeHtml(r.code || `Phiếu #${r.id}`)}</div>
          <div class="text-[11px] text-gray-500">${escapeHtml(r.createdAt || '')} — Cấp bởi ${escapeHtml(r.creatorName || '')}</div>
        </div>
        ${uniformAckBadgeHTML(r)}
      </div>
      <div class="mt-1 text-[11px] text-gray-700">${uniformItemsSummary(r.items)}</div>
      ${r.ackStatus === 'ACKNOWLEDGED'
        ? `<div class="text-[10px] text-emerald-700 mt-1">Đã xác nhận lúc ${escapeHtml(r.ackAt || '')}</div>`
        : `<button type="button" data-op="acknowledgeUniformIssuanceAction" data-arg0="${r.id}" class="mt-2 bg-teal-600 text-white px-3 py-1 rounded text-[11px] font-bold hover:bg-teal-700">✅ Xác nhận đã nhận</button>`}
      <button type="button" data-op="viewUniformIssuanceSlip" data-arg0="${r.id}" class="mt-2 ml-2 text-teal-700 hover:underline text-[11px] font-bold">🖨️ Phiếu</button>
    </div>
  `).join('');
}

// "↩️ Đồng Phục Tôi Bị Thu Hồi" (Hồ Sơ Cá Nhân, #pfUniformSection, 12/2026 theo yêu cầu người dùng
// "triển khai thêm vào Hồ Sơ Cá Nhân luôn phần Thu Hồi") — mirror CHÍNH XÁC
// renderMyUniformIssuancesTable() ngay trên, chỉ đổi nguồn dữ liệu sang DB.uniformStockAdjustments
// (source='EMPLOYEE', server đã tự lọc đúng phạm vi ở canViewUniformStockAdjustment() vừa vá — xem
// lib/recordViewScope.js) + đổi nút/nhãn cho đúng chiều "trả lại" thay vì "nhận".
function renderMyUniformRecallsTable() {
  const wrap = document.getElementById('pfUniformRecallListWrap');
  if (!wrap) return;
  const rows = (DB.uniformStockAdjustments || []).filter(r => r.source === 'EMPLOYEE' && r.employeeUsername === currentUser.username)
    .sort((a, b) => (b.id || 0) - (a.id || 0));
  if (!rows.length) {
    wrap.innerHTML = '<p class="text-center text-gray-500 italic p-4">Bạn chưa từng bị thu hồi đồng phục nào.</p>';
    return;
  }
  wrap.innerHTML = rows.map(r => `
    <div class="border rounded p-2 bg-gray-50">
      <div class="flex justify-between items-start gap-2">
        <div>
          <div class="font-bold text-gray-800">${escapeHtml(r.itemName)}${r.size ? ` (${escapeHtml(r.size)})` : ''} × ${r.qty}</div>
          <div class="text-[11px] text-gray-500">${escapeHtml(r.createdAt || '')} — Thu hồi bởi ${escapeHtml(r.creatorName || '')}</div>
        </div>
        ${uniformAckBadgeHTML(r)}
      </div>
      <div class="mt-1 text-[11px] text-gray-700">${uniformAdjOutcomeLabel(r.outcome)} — ${escapeHtml(r.reason || '')}</div>
      ${r.ackStatus === 'ACKNOWLEDGED'
        ? `<div class="text-[10px] text-emerald-700 mt-1">Đã xác nhận lúc ${escapeHtml(r.ackAt || '')}</div>`
        : `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="mt-2 bg-orange-600 text-white px-3 py-1 rounded text-[11px] font-bold hover:bg-orange-700">✅ Xác nhận đã trả</button>`}
      <button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="mt-2 ml-2 text-teal-700 hover:underline text-[11px] font-bold">🖨️ Phiếu</button>
    </div>
  `).join('');
}

async function callAcknowledgeUniformIssuance(id) {
  const res = await fetch(`/api/records/uniformIssuances/${id}/acknowledge`, { method: 'POST' });
  if (res.status === 401) {
    handleSessionExpired();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body; // { ok, item }
}

// Nhân viên tự xác nhận đã nhận đúng phiếu của mình — dùng chung cho cả 3 nơi hiện nút (bảng "Lịch sử
// cấp phát", bảng "Đang giữ" gộp, và tab "Đồng Phục Của Tôi" ở Hồ Sơ Cá Nhân, xem core.js).
async function acknowledgeUniformIssuanceAction(id) {
  if (!confirm('Xác nhận đã nhận đầy đủ đồng phục theo phiếu này?')) return;
  let updated;
  try {
    const result = await callAcknowledgeUniformIssuance(id);
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.uniformIssuances.findIndex(x => x.id === updated.id);
  if (idx >= 0) DB.uniformIssuances[idx] = updated; else DB.uniformIssuances.push(updated);
  logSystemAction('UNIFORM', 'ACK_UNIFORM_ISSUANCE', `Xác nhận đã nhận đồng phục [${updated.code || updated.id}]`, 'SUCCESS', updated.code || '');
  alert('✅ Đã xác nhận nhận đồng phục!');
  renderUniformIssuancesTable();
  renderUniformHoldingsTable();
  if (typeof renderMyUniformIssuancesTable === 'function') renderMyUniformIssuancesTable();
  // "👤 Đồng Phục Của Tôi" (12/2026, tab MỚI trong module Đồng Phục — khác #pfUniformSection ở Hồ Sơ Cá
  // Nhân ngay trên, 2 nơi RIÊNG hiện cùng dữ liệu) — PHẢI tự refresh ở đây, không có cách nào khác biết
  // vừa ack xong để tự cập nhật nếu nhân viên đang mở đúng tab này lúc bấm xác nhận.
  if (typeof renderUniformMineTab === 'function') renderUniformMineTab();
}

// ============ Đồng Phục Nhân Viên Đang Giữ (thao tác nhanh Thu Hồi/Báo Hỏng/Báo Mất theo từng dòng) ====
// Mirror computeAllEmployeeUniformHoldings() ở lib/recordActions.js — hệ thống chỉ track tổng số 1
// (nhân viên × mặt hàng × size) đang giữ, KHÔNG track "phiếu nào cấp phần nào chưa bị thu hồi" — nên
// gộp theo đúng 3 chiều này (không theo từng phiếu cấp riêng lẻ) là đúng khớp cách dữ liệu được tính.
// issuanceIds (mới, yêu cầu xác nhận đã nhận): đi kèm mỗi dòng gộp là DANH SÁCH id các phiếu
// uniformIssuances gốc đã đóng góp vào dòng này — dùng để tính badge ack tổng hợp + gộp xác nhận hàng
// loạt (acknowledgeUniformHoldingRow() bên dưới). KHÔNG ảnh hưởng cách tính `held` (vẫn nguyên như cũ).
function computeAllEmployeeUniformHoldingsClient(storeDept) {
  const held = new Map();
  const keyOf = (empUsername, name, size) => `${empUsername}|||${name}|||${size || ''}`;
  const bump = (empUsername, empName, name, size, delta) => {
    const key = keyOf(empUsername, name, size);
    if (!held.has(key)) held.set(key, { employeeUsername: empUsername, employeeName: empName, name, size: size || '', held: 0, issuanceIds: [] });
    held.get(key).held += delta;
  };
  for (const issuance of DB.uniformIssuances) {
    if (issuance.dept !== storeDept) continue;
    for (const it of (issuance.items || [])) {
      bump(issuance.employeeUsername, issuance.employeeName, it.name, it.size, it.qty);
      held.get(keyOf(issuance.employeeUsername, it.name, it.size)).issuanceIds.push(issuance.id);
    }
  }
  for (const adj of (DB.uniformStockAdjustments || [])) {
    if (adj.dept !== storeDept || adj.source !== 'EMPLOYEE') continue;
    bump(adj.employeeUsername, adj.employeeName, adj.itemName, adj.size, -adj.qty);
  }
  return Array.from(held.values()).filter(r => r.held > 0).sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'vi'));
}

// Badge ack tổng hợp cho 1 dòng gộp "Đang giữ" — liệt kê "còn N phiếu chưa xác nhận" nếu gộp từ nhiều
// phiếu gốc có ackStatus khác nhau, hoặc "✅ Đã xác nhận" nếu TẤT CẢ phiếu góp vào dòng này đã ack.
function uniformHoldingAckSummary(issuanceIds) {
  const uniqueIds = Array.from(new Set(issuanceIds || []));
  const issuances = uniqueIds.map(id => DB.uniformIssuances.find(x => x.id === id)).filter(Boolean);
  const pending = issuances.filter(x => x.ackStatus !== 'ACKNOWLEDGED');
  if (!issuances.length) return { html: '', pendingIds: [] };
  if (!pending.length) {
    return { html: `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 whitespace-nowrap">✅ Đã xác nhận</span>`, pendingIds: [] };
  }
  const label = pending.length === issuances.length
    ? '⏳ Chờ xác nhận'
    : `⏳ Còn ${pending.length}/${issuances.length} phiếu chưa xác nhận`;
  return { html: `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 whitespace-nowrap">${label}</span>`, pendingIds: pending.map(x => x.id) };
}

let uniformHoldingsCache = [];
function renderUniformHoldingsTable() {
  const tbody = document.getElementById('uniformHoldingsTableBody');
  if (!tbody) return;
  uniformHoldingsCache = computeAllEmployeeUniformHoldingsClient(currentUser.dept);
  if (!uniformHoldingsCache.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center p-6 text-gray-500 italic">Không có nhân viên nào đang giữ đồng phục.</td></tr>`;
    return;
  }
  tbody.innerHTML = uniformHoldingsCache.map((h, idx) => {
    const ack = uniformHoldingAckSummary(h.issuanceIds);
    const showAckBtn = currentUser.username === h.employeeUsername && ack.pendingIds.length > 0;
    return `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2">${escapeHtml(h.employeeName)}</td>
      <td class="border p-2">${escapeHtml(h.name)}</td>
      <td class="border p-2">${escapeHtml(h.size || '—')}${uniformSkuFor(h.name, h.size) ? ` <span class="text-[10px] text-cyan-700 font-mono">(${escapeHtml(uniformSkuFor(h.name, h.size))})</span>` : ''}</td>
      <td class="border p-2 text-right font-bold">${h.held.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-center">
        ${ack.html}
        ${showAckBtn ? `<button type="button" data-op="acknowledgeUniformHoldingRow" data-arg0="${idx}" class="block mx-auto mt-1 bg-teal-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-teal-700">✅ Xác nhận đã nhận</button>` : ''}
      </td>
      <td class="border p-2 text-center space-x-1 whitespace-nowrap">
        <button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="TON" class="bg-emerald-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-emerald-700">↩️ Thu Hồi</button>
        <button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="HONG" class="bg-rose-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-rose-700">🔴 Báo Hỏng</button>
        <button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="MAT" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">❓ Báo Mất</button>
      </td>
    </tr>
  `; }).join('');
}

// Xác nhận GỘP toàn bộ các phiếu gốc còn PENDING_ACK đóng góp vào 1 dòng "Đang giữ" (gọi tuần tự từng
// phiếu — số phiếu mỗi dòng luôn rất nhỏ trong thực tế, không cần bó gói API riêng).
async function acknowledgeUniformHoldingRow(idx) {
  const h = uniformHoldingsCache[idx];
  if (!h) return;
  const ack = uniformHoldingAckSummary(h.issuanceIds);
  if (!ack.pendingIds.length) return;
  if (!confirm(`Xác nhận đã nhận đầy đủ ${ack.pendingIds.length} phiếu "${h.name}"${h.size ? ` (size ${h.size})` : ''}?`)) return;
  for (const id of ack.pendingIds) {
    try {
      const result = await callAcknowledgeUniformIssuance(id);
      const i2 = DB.uniformIssuances.findIndex(x => x.id === result.item.id);
      if (i2 >= 0) DB.uniformIssuances[i2] = result.item;
    } catch (err) {
      alert(`⛔ ${err.message}`);
      break;
    }
  }
  logSystemAction('UNIFORM', 'ACK_UNIFORM_ISSUANCE', `Xác nhận đã nhận gộp [${h.name}]`, 'SUCCESS', h.name);
  renderUniformHoldingsTable();
  renderUniformIssuancesTable();
  if (typeof renderMyUniformIssuancesTable === 'function') renderMyUniformIssuancesTable();
  if (typeof renderUniformMineTab === 'function') renderUniformMineTab();
}

function openUniformHoldingActionModal(idx, outcome) {
  const h = uniformHoldingsCache[idx];
  if (!h) return;
  const outcomeLabel = { TON: 'Thu Hồi (Về Tồn Kho)', HONG: 'Báo Hỏng', MAT: 'Báo Mất' }[outcome];
  showConfirmModal({
    title: `${outcomeLabel} — ${h.employeeName}`,
    bodyHTML: `
      <div class="space-y-3">
        <div class="text-xs text-gray-600">${escapeHtml(h.name)}${h.size ? ` (size ${escapeHtml(h.size)})` : ''} — đang giữ <b>${h.held}</b>.</div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Số Lượng <span class="text-red-500">*</span></label>
          <input id="uniformHoldingActionQty" type="number" min="1" max="${h.held}" value="${h.held}" class="w-full border p-1.5 rounded text-xs">
        </div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Lý Do <span class="text-red-500">*</span></label>
          <textarea id="uniformHoldingActionReason" rows="2" class="w-full border p-1.5 rounded text-xs" placeholder="Bắt buộc nhập lý do..."></textarea>
        </div>
      </div>
    `,
    confirmLabel: outcomeLabel,
    onConfirm: async () => {
      const qty = parseFloat(document.getElementById('uniformHoldingActionQty').value);
      const reason = document.getElementById('uniformHoldingActionReason').value.trim();
      if (!qty || qty <= 0) return alert('Vui lòng nhập số lượng hợp lệ (> 0)!');
      if (!reason) return alert('Vui lòng nhập lý do (bắt buộc)!');
      let newAdj;
      try {
        const result = await callCreateUniformStockAdjustment({
          source: 'EMPLOYEE', outcome, employeeUsername: h.employeeUsername, itemName: h.name, size: h.size, qty, reason
        });
        newAdj = result.item;
      } catch (err) { return alert(`⛔ ${err.message}`); }
      DB.uniformStockAdjustments.unshift(newAdj);
      logSystemAction('UNIFORM', 'CREATE_UNIFORM_STOCK_ADJUSTMENT', `${outcomeLabel} [${newAdj.itemName}] của ${h.employeeName}`, 'SUCCESS', newAdj.itemName);
      alert('✅ Đã ghi nhận thao tác!');
      renderUniformHoldingsTable();
      renderUniformAdjustmentsTable();
      renderUniformAdjStockItemOptions();
      renderUniformStock();
    }
  });
}

// ============ Hỏng / Hủy / Thu Hồi (Giám Đốc Siêu Thị — uniformStoreManage) ============
// Dropdown "Đồng Phục — Size" cho "Báo Hỏng/Hủy (Từ Kho)" — giới hạn CHÍNH XÁC những gì siêu thị đang
// có tồn kho > 0 (đã được Hành Chính phân bổ VÀ Giám Đốc Siêu Thị xác nhận), cùng khuôn dữ liệu
// (computeUniformStockClient()) + cùng định dạng nhãn (formatUniformLabel()) với dropdown "Cấp Đồng
// Phục Cho Nhân Viên" ở renderUniformIssueItems() — KHÔNG còn 2 ô tên/size gõ tự do (không đối chiếu
// được với Danh Mục Đồng Phục, dễ gõ sai lệch với đúng dữ liệu đã phân bổ).
function renderUniformAdjStockItemOptions() {
  const sel = document.getElementById('uniformAdjStockItemSize');
  if (!sel) return;
  const prevValue = sel.value;
  const stock = computeUniformStockClient(currentUser.dept);
  const options = Array.from(stock.values()).filter(r => r.stock > 0).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  sel.innerHTML = '<option value="">-- Chọn mặt hàng --</option>' +
    options.map(o => {
      const key = `${o.name}|||${o.size}`;
      const code = uniformSkuFor(o.name, o.size);
      return `<option value="${escapeHtml(key)}">${formatUniformLabel(o.name, o.size, code)} (còn ${o.stock})</option>`;
    }).join('');
  if (options.some(o => `${o.name}|||${o.size}` === prevValue)) sel.value = prevValue;
}

function resetUniformAdjustForms() {
  renderUniformAdjStockItemOptions();
  document.getElementById('uniformAdjStockQty').value = '';
  document.getElementById('uniformAdjStockReason').value = '';
  const stockOutcomeDefault = document.querySelector('input[name="uniformAdjStockOutcome"][value="HONG"]');
  if (stockOutcomeDefault) stockOutcomeDefault.checked = true;

  document.getElementById('uniformAdjEmpEmployee').value = '';
  document.getElementById('uniformAdjEmpEmployeeUsername').value = '';
  renderUniformAdjEmpItemOptions();
  document.getElementById('uniformAdjEmpQty').value = '';
  document.getElementById('uniformAdjEmpReason').value = '';
  const empOutcomeDefault = document.querySelector('input[name="uniformAdjEmpOutcome"][value="TON"]');
  if (empOutcomeDefault) empOutcomeDefault.checked = true;
}

// Thu gọn 2 form "Báo Hỏng/Hủy (Từ Kho)" + "Thu Hồi Từ Nhân Viên" (pattern chuẩn mhVendorFormWrap/
// openMhVendorForm, module-muahang.js) — 2 wrap MỚI (2 form này trước đây không có id riêng). CHỦ Ý gọi
// lại resetUniformAdjustForms() (dùng chung cho cả 2 — vô hại khi chỉ mở 1 trong 2) để dropdown mặt hàng/
// nhân viên LUÔN tính lại đúng tồn kho/đang giữ mới nhất mỗi lần mở lại, không giữ dở dang lần trước.
function openUniformAdjStockForm() {
  resetUniformAdjustForms();
  document.getElementById('uniformAdjStockFormWrap').classList.remove('hidden');
}
function closeUniformAdjStockForm() {
  document.getElementById('uniformAdjStockFormWrap').classList.add('hidden');
}
function openUniformAdjEmpForm() {
  resetUniformAdjustForms();
  document.getElementById('uniformAdjEmpFormWrap').classList.remove('hidden');
}
function closeUniformAdjEmpForm() {
  document.getElementById('uniformAdjEmpFormWrap').classList.add('hidden');
}

// Chọn nhân viên xong mới hiện dropdown mặt hàng — giới hạn CHÍNH XÁC những gì nhân viên đó đang giữ
// (computeAllEmployeeUniformHoldingsClient()), không còn 2 ô tên/size gõ tự do như trước.
function renderUniformAdjEmpItemOptions() {
  const sel = document.getElementById('uniformAdjEmpItemSize');
  const hint = document.getElementById('uniformAdjEmpHeldHint');
  if (!sel) return;
  const employeeUsername = document.getElementById('uniformAdjEmpEmployeeUsername').value;
  if (!employeeUsername) {
    sel.innerHTML = '<option value="">-- Chọn nhân viên trước --</option>';
    if (hint) hint.textContent = '';
    return;
  }
  const holdings = computeAllEmployeeUniformHoldingsClient(currentUser.dept).filter(h => h.employeeUsername === employeeUsername);
  if (!holdings.length) {
    sel.innerHTML = '<option value="">-- Nhân viên này không đang giữ mặt hàng nào --</option>';
    if (hint) hint.textContent = '';
    return;
  }
  sel.innerHTML = '<option value="">-- Chọn mặt hàng --</option>' +
    holdings.map(h => `<option value="${escapeHtml(h.name)}|||${escapeHtml(h.size)}" data-held="${h.held}">${escapeHtml(h.name)}${h.size ? ` - ${escapeHtml(h.size)}` : ''} (đang giữ ${h.held})</option>`).join('');
  onUniformAdjEmpItemSizeChange();
}

function onUniformAdjEmpItemSizeChange() {
  const sel = document.getElementById('uniformAdjEmpItemSize');
  const hint = document.getElementById('uniformAdjEmpHeldHint');
  const opt = sel?.selectedOptions?.[0];
  const held = opt ? Number(opt.dataset.held || 0) : 0;
  if (hint) hint.textContent = (opt && opt.value) ? `(đang giữ ${held})` : '';
  const qtyInput = document.getElementById('uniformAdjEmpQty');
  if (qtyInput) qtyInput.max = held || '';
}

async function callCreateUniformStockAdjustment(payload) {
  const res = await fetch('/api/records/uniformStockAdjustments/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  if (res.status === 401) {
    handleSessionExpired();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body; // { ok, item }
}

async function submitUniformStockAdjustment(source) {
  const prefix = source === 'EMPLOYEE' ? 'uniformAdjEmp' : 'uniformAdjStock';
  // Cả 2 nguồn giờ ĐỀU chọn "Mặt Hàng — Size" từ dropdown (không còn gõ tự do) — cùng khuôn giá trị
  // "tên|||size" với dropdown "Cấp Đồng Phục Cho Nhân Viên", đồng nhất tên gọi/cách chọn xuyên suốt
  // module Đồng Phục.
  const combo = document.getElementById(`${prefix}ItemSize`).value;
  const sep = combo.indexOf('|||');
  const itemName = sep === -1 ? '' : combo.slice(0, sep);
  const size = sep === -1 ? '' : combo.slice(sep + 3);
  const qty = parseFloat(document.getElementById(`${prefix}Qty`).value);
  const reason = document.getElementById(`${prefix}Reason`).value.trim();
  const outcome = document.querySelector(`input[name="${prefix}Outcome"]:checked`)?.value || '';

  if (!itemName) return alert('Vui lòng chọn đồng phục — size!');
  if (!qty || qty <= 0) return alert('Vui lòng nhập số lượng hợp lệ (> 0)!');
  if (!reason) return alert('Vui lòng nhập lý do (bắt buộc)!');

  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): thu thập "Trường Bổ Sung" đã cấu hình cho đúng
  // modKey của nguồn (STOCK/EMPLOYEE) — trước đây không hề gọi collectDynamicFieldsData(), field admin
  // cấu hình bắt buộc không bao giờ được thu thập dù nhân viên đã nhập (vì chưa từng hiện ra để nhập).
  const modKey = source === 'EMPLOYEE' ? 'UNIFORM_ADJUST_EMPLOYEE' : 'UNIFORM_ADJUST_STOCK';
  let customData;
  try {
    customData = await collectDynamicFieldsData(modKey);
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const payload = { source, outcome, itemName, size, qty, reason, customData };
  if (source === 'EMPLOYEE') {
    const employeeUsername = document.getElementById('uniformAdjEmpEmployeeUsername').value;
    if (!employeeUsername) return alert('Vui lòng chọn nhân viên!');
    payload.employeeUsername = employeeUsername;
  }

  let newAdj;
  try {
    const result = await callCreateUniformStockAdjustment(payload);
    newAdj = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.uniformStockAdjustments.unshift(newAdj);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_STOCK_ADJUSTMENT', `${source === 'EMPLOYEE' ? 'Thu hồi từ nhân viên' : 'Báo hỏng/hủy từ kho'} [${newAdj.itemName}]`, 'SUCCESS', newAdj.itemName);
  alert('✅ Đã ghi nhận thao tác!');
  resetUniformAdjustForms();
  if (source === 'EMPLOYEE') closeUniformAdjEmpForm(); else closeUniformAdjStockForm();
  renderUniformAdjustmentsTable();
  // Thao tác EMPLOYEE đổi số đang giữ của nhân viên -> phải làm mới lại bảng "Đang Giữ" ngay (trước đây
  // thiếu dòng này khiến bảng hiện "Không có nhân viên nào đang giữ đồng phục" dù dữ liệu đã đổi, phải
  // đợi chuyển tab qua lại mới thấy đúng).
  renderUniformHoldingsTable();
  renderUniformStock();
}

function uniformAdjOutcomeLabel(outcome) {
  if (outcome === 'HONG') return '🔴 Hỏng';
  if (outcome === 'HUY') return '⚫ Hủy';
  if (outcome === 'MAT') return '❓ Mất';
  return '🟢 Về tồn kho';
}

function renderUniformAdjustmentsTable() {
  const tbody = document.getElementById('uniformAdjustmentsTableBody');
  if (!tbody) return;
  const rows = DB.uniformStockAdjustments.filter(x => x.dept === currentUser.dept);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center p-6 text-gray-500 italic">Chưa có thao tác nào.</td></tr>`;
    return;
  }
  tbody.innerHTML = sortByCreatedAtDesc(rows).map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
      <td class="border p-2">${r.source === 'EMPLOYEE' ? 'Thu hồi từ NV' : 'Từ kho'}</td>
      <td class="border p-2">${escapeHtml(r.itemName)}${r.size ? ` (${escapeHtml(r.size)})` : ''}</td>
      <td class="border p-2 text-right">${r.qty.toLocaleString('vi-VN')}</td>
      <td class="border p-2">${uniformAdjOutcomeLabel(r.outcome)}</td>
      <td class="border p-2">${escapeHtml(r.employeeName || '—')}</td>
      <td class="border p-2">${escapeHtml(r.reason || '')}</td>
      <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="border p-2 text-center">${r.source === 'EMPLOYEE' ? uniformAdjAckCellHTML(r) : '—'}</td>
    </tr>
  `).join('');
}
// uniformAdjAckCellHTML(adj) — ô "Xác Nhận Đã Trả" cho đúng 1 dòng Thu Hồi Từ Nhân Viên (source=EMPLOYEE)
// trong bảng Lịch Sử Hỏng/Hủy/Thu Hồi — mirror Y HỆT cách bảng "Lịch Sử Cấp Phát Cho Nhân Viên" render
// cột "Xác Nhận Đã Nhận" (uniformAckBadgeHTML() dùng chung, nút tự xác nhận/xác nhận hộ + link Phiếu).
function uniformAdjAckCellHTML(r) {
  return `
    ${uniformAckBadgeHTML(r)}
    ${(currentUser.username === r.employeeUsername && r.ackStatus !== 'ACKNOWLEDGED')
      ? `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-orange-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-orange-700">✅ Xác nhận đã trả</button>`
      : uniformAdjAckOnBehalfButtonHTML(r)}
    <button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
  `;
}
// uniformAdjAckOnBehalfButtonHTML(r) — mirror uniformAckOnBehalfButtonHTML() (dành cho uniformIssuances)
// nhưng áp dụng cho uniformStockAdjustments: Giám Đốc Siêu Thị xác nhận HỘ khi nhân viên bị thu hồi đã
// nghỉ việc (active:false) — quyền xác thực lại hoàn toàn ở server (acknowledgeUniformStockAdjustment()).
function uniformAdjAckOnBehalfButtonHTML(r) {
  if (r.ackStatus === 'ACKNOWLEDGED' || !canManageUniformStore(currentUser)) return '';
  const employee = (DB.users || []).find(u => u.username === r.employeeUsername);
  if (!employee || employee.active !== false) return '';
  return `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-gray-500 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-gray-600">✅ Xác nhận hộ (đã nghỉ việc)</button>`;
}
async function callAcknowledgeUniformStockAdjustment(id) {
  const res = await fetch(`/api/records/uniformStockAdjustments/${id}/acknowledge`, { method: 'POST' });
  if (res.status === 401) {
    handleSessionExpired();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body; // { ok, item }
}
async function acknowledgeUniformStockAdjustmentAction(id) {
  if (!confirm('Xác nhận bạn đã trả lại đầy đủ đúng số lượng này?')) return;
  let updated;
  try {
    const result = await callAcknowledgeUniformStockAdjustment(id);
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.uniformStockAdjustments.findIndex(x => x.id === updated.id);
  if (idx >= 0) DB.uniformStockAdjustments[idx] = updated; else DB.uniformStockAdjustments.push(updated);
  logSystemAction('UNIFORM', 'ACK_UNIFORM_RECALL', `Xác nhận đã trả đồng phục [${updated.itemName}]`, 'SUCCESS', String(updated.id));
  alert('✅ Đã xác nhận đã trả đồng phục!');
  renderUniformAdjustmentsTable();
  if (typeof renderUniformMineTab === 'function') renderUniformMineTab();
  if (typeof renderMyUniformRecallsTable === 'function') renderMyUniformRecallsTable();
}

// ============ Kho Đồng Phục (xem — computed, không lưu bảng riêng) ============
// Mirror computeUniformStock() ở lib/recordActions.js — chỉ tính từ allocations đã CONFIRMED trừ đi
// uniformIssuances (đã trừ phần thu hồi) và trừ luôn hỏng/hủy, để hiển thị tức thời phía client mà
// không cần gọi thêm API riêng cho tồn kho.
// Mirror computeUniformStock() ở lib/recordActions.js (Phase 2 — có thêm transferOut/transferIn từ
// DB.uniformTransfers ĐÃ APPROVED, xem giải thích công thức ở đó).
function computeUniformStockClient(storeDept) {
  const stock = new Map();
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const bump = (name, size, field, qty) => {
    const key = keyOf(name, size);
    if (!stock.has(key)) stock.set(key, { name, size: size || '', allocated: 0, issued: 0, recalled: 0, hong: 0, huy: 0, mat: 0, transferOut: 0, transferIn: 0 });
    stock.get(key)[field] += qty;
  };
  for (const period of DB.uniformPeriods) {
    for (const alloc of (period.allocations || [])) {
      if (alloc.dept !== storeDept || alloc.status !== 'CONFIRMED') continue;
      for (const it of (alloc.items || [])) bump(it.name, it.size, 'allocated', it.qty);
    }
  }
  for (const issuance of DB.uniformIssuances) {
    if (issuance.dept !== storeDept) continue;
    for (const it of (issuance.items || [])) bump(it.name, it.size, 'issued', it.qty);
  }
  for (const adj of (DB.uniformStockAdjustments || [])) {
    if (adj.dept !== storeDept) continue;
    if (adj.source === 'EMPLOYEE') bump(adj.itemName, adj.size, 'recalled', adj.qty);
    if (adj.outcome === 'HONG') bump(adj.itemName, adj.size, 'hong', adj.qty);
    if (adj.outcome === 'HUY') bump(adj.itemName, adj.size, 'huy', adj.qty);
    if (adj.outcome === 'MAT') bump(adj.itemName, adj.size, 'mat', adj.qty);
  }
  for (const t of (DB.uniformTransfers || [])) {
    // Mô hình "hàng đang vận chuyển" — xem giải thích đầy đủ ở computeUniformStock() bản server.
    if (t.status !== 'APPROVED' && t.status !== 'RECEIVED') continue;
    if (t.sourceDept === storeDept) bump(t.itemName, t.size, 'transferOut', t.qty);
    if (t.targetDept === storeDept && t.status === 'RECEIVED') bump(t.itemName, t.size, 'transferIn', t.qty);
  }
  for (const row of stock.values()) row.stock = row.allocated - (row.issued - row.recalled) - row.hong - row.huy - row.mat - row.transferOut + row.transferIn;
  return stock;
}

// Mirror computeUniformStockBreakdown() ở lib/recordActions.js — tách "tồn kho" thành "mới" (chưa từng
// cấp cho ai) / "đã sử dụng" (đã cấp rồi được thu hồi TỐT về kho, outcome TON) để hiển thị ở Kho/Tổng
// Quan, đồng thời PHẢN ÁNH chính sách "ưu tiên xài hàng đã sử dụng trước" (xem giải thích đầy đủ ở bản
// server). newStock + usedStock LUÔN = row.stock của computeUniformStockClient() ở trên.
function computeUniformStockBreakdownClient(storeDept) {
  const pools = new Map();
  const events = [];
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const getPool = (name, size) => {
    const key = keyOf(name, size);
    if (!pools.has(key)) pools.set(key, { name, size: size || '', newStock: 0, usedStock: 0 });
    return pools.get(key);
  };
  const timeOf = (str) => { const d = parseVNDateTime(str); return d ? d.getTime() : 0; };

  for (const period of (DB.uniformPeriods || [])) {
    for (const alloc of (period.allocations || [])) {
      if (alloc.dept !== storeDept || alloc.status !== 'CONFIRMED') continue;
      // Dùng alloc.id (Date.now() lúc TẠO kỳ, mili-giây) thay vì parse alloc.confirmedAt (nowVN(), chỉ
      // chính xác tới GIÂY) — xem giải thích đầy đủ ở bản server computeUniformStockBreakdown().
      const t = alloc.id;
      for (const it of (alloc.items || [])) events.push({ t, type: 'ALLOC', name: it.name, size: it.size, qty: it.qty });
    }
  }
  for (const issuance of (DB.uniformIssuances || [])) {
    if (issuance.dept !== storeDept) continue;
    const t = issuance.id;
    for (const it of (issuance.items || [])) events.push({ t, type: 'ISSUE', name: it.name, size: it.size, qty: it.qty });
  }
  for (const adj of (DB.uniformStockAdjustments || [])) {
    if (adj.dept !== storeDept) continue;
    const t = adj.id;
    if (adj.source === 'EMPLOYEE' && adj.outcome === 'TON') {
      events.push({ t, type: 'RETURN_GOOD', name: adj.itemName, size: adj.size, qty: adj.qty });
    } else if (adj.source === 'STOCK') {
      events.push({ t, type: 'STOCK_LOSS', name: adj.itemName, size: adj.size, qty: adj.qty });
    }
  }
  for (const tr of (DB.uniformTransfers || [])) {
    if (tr.status !== 'APPROVED' && tr.status !== 'RECEIVED') continue;
    if (tr.sourceDept === storeDept) events.push({ t: timeOf(tr.approvedAt), type: 'TRANSFER_OUT', name: tr.itemName, size: tr.size, qty: tr.qty });
    if (tr.targetDept === storeDept && tr.status === 'RECEIVED') events.push({ t: timeOf(tr.receivedAt), type: 'TRANSFER_IN', name: tr.itemName, size: tr.size, qty: tr.qty });
  }

  events.sort((a, b) => a.t - b.t);
  for (const ev of events) {
    const pool = getPool(ev.name, ev.size);
    if (ev.type === 'ALLOC' || ev.type === 'TRANSFER_IN') {
      pool.newStock += ev.qty;
    } else if (ev.type === 'TRANSFER_OUT') {
      pool.newStock -= ev.qty;
    } else if (ev.type === 'RETURN_GOOD') {
      pool.usedStock += ev.qty;
    } else if (ev.type === 'ISSUE') {
      const fromUsed = Math.min(ev.qty, pool.usedStock);
      pool.usedStock -= fromUsed;
      pool.newStock -= (ev.qty - fromUsed);
    } else if (ev.type === 'STOCK_LOSS') {
      const fromNew = Math.min(ev.qty, pool.newStock);
      pool.newStock -= fromNew;
      pool.usedStock -= (ev.qty - fromNew);
    }
  }
  return pools;
}

// ============ Chi Tiết Theo Kỳ (Phase 2) — mirror UX expand/collapse "Chi Tiết Tài Liệu" của module
// Tài Liệu: bấm 1 dòng tồn kho để xem SL Đã Nhận đến từ (những) kỳ cấp phát nào — tính HOÀN TOÀN phía
// trình duyệt từ DB.uniformPeriods đã tải sẵn, KHÔNG gọi thêm API nào. Chỉ gộp allocations ĐÃ CONFIRMED
// (đúng khớp "allocated" trong computeUniformStockClient() ở trên).
const uniformStockExpandedKeys = new Set();
function uniformStockRowKey(dept, name, size) { return `${dept}|||${name}|||${size || ''}`; }
function uniformPeriodBreakdownFor(dept, name, size) {
  const rows = [];
  for (const period of DB.uniformPeriods) {
    for (const alloc of (period.allocations || [])) {
      if (alloc.dept !== dept || alloc.status !== 'CONFIRMED') continue;
      for (const it of (alloc.items || [])) {
        if (it.name === name && (it.size || '') === (size || '')) {
          rows.push({ periodName: period.name, qty: it.qty, confirmedAt: alloc.confirmedAt, confirmedByName: alloc.confirmedByName });
        }
      }
    }
  }
  return rows;
}
function toggleUniformStockDetail(dept, name, size) {
  const key = uniformStockRowKey(dept, name, size);
  if (uniformStockExpandedKeys.has(key)) uniformStockExpandedKeys.delete(key);
  else uniformStockExpandedKeys.add(key);
  renderUniformStock();
}

function renderUniformStockStoreFilterOptions() {
  const wrap = document.getElementById('uniformStockStoreFilterWrap');
  const datalist = document.getElementById('uniformStoresFilterDatalist');
  if (!wrap || !datalist) return;
  if (!canManageUniform(currentUser)) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  const depts = [...new Set((DB.uniformPeriods || []).flatMap(p => (p.allocations || []).map(a => a.dept)))].sort();
  sddSetOptions('uniformStoresFilterDatalist', depts);
}

// Ô lọc siêu thị là ô nhập-tìm-kiếm (thay dropdown vì danh sách siêu thị có thể rất dài) — khớp
// SUBSTRING không phân biệt hoa/thường, không cần gõ đúng tuyệt đối như dropdown trước đây.
function renderUniformStock() {
  const tbody = document.getElementById('uniformStockTableBody');
  if (!tbody) return;
  const canHc = canManageUniform(currentUser);
  const filterVal = (document.getElementById('uniformStockStoreFilter')?.value || '').trim().toLowerCase();
  const allStoreDepts = [...new Set((DB.uniformPeriods || []).flatMap(p => (p.allocations || []).map(a => a.dept)))].sort();
  const targetDepts = canHc ? (filterVal ? allStoreDepts.filter(d => d.toLowerCase().includes(filterVal)) : allStoreDepts) : [currentUser.dept];

  const rows = [];
  for (const dept of targetDepts) {
    const stock = computeUniformStockClient(dept);
    const breakdown = computeUniformStockBreakdownClient(dept);
    for (const row of stock.values()) {
      const pool = breakdown.get(`${row.name}|||${row.size || ''}`);
      rows.push({ dept, ...row, newStock: pool ? pool.newStock : 0, usedStock: pool ? pool.usedStock : 0 });
    }
  }
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="11" class="text-center p-6 text-gray-500 italic">Chưa có dữ liệu tồn kho.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(r => {
    const key = uniformStockRowKey(r.dept, r.name, r.size);
    const expanded = uniformStockExpandedKeys.has(key);
    const code = uniformSkuFor(r.name, r.size);
    const periodBreakdown = expanded ? uniformPeriodBreakdownFor(r.dept, r.name, r.size) : [];
    const netTransfer = r.transferIn - r.transferOut;
    return `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-semibold">${escapeHtml(r.dept)}</td>
      <td class="border p-2">
        <button type="button" data-op="toggleUniformStockDetail" data-arg0="${escapeHtml(r.dept)}" data-arg1="${escapeHtml(r.name)}" data-arg2="${escapeHtml(r.size || '')}" class="text-teal-700 hover:underline font-semibold">${expanded ? '▾' : '▸'} ${escapeHtml(r.name)}</button>
        ${code ? `<span class="block text-[10px] text-cyan-700 font-mono">${escapeHtml(code)}</span>` : ''}
      </td>
      <td class="border p-2">${escapeHtml(r.size || '—')}</td>
      <td class="border p-2 text-right">${r.allocated.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right">${r.issued.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right ${r.hong > 0 ? 'text-rose-600 font-bold' : ''}">${r.hong.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right ${r.huy > 0 ? 'text-gray-600 font-bold' : ''}">${r.huy.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right ${r.mat > 0 ? 'text-orange-600 font-bold' : ''}">${r.mat.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right text-emerald-700">${r.newStock.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right text-amber-700">${r.usedStock.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-right font-bold ${r.stock <= 0 ? 'text-red-600' : 'text-green-700'}">${r.stock.toLocaleString('vi-VN')}${netTransfer !== 0 ? `<span class="block text-[10px] font-normal text-cyan-700">${netTransfer > 0 ? '+' : ''}${netTransfer} điều chuyển</span>` : ''}</td>
    </tr>
    ${expanded ? `
    <tr class="bg-teal-50/40">
      <td class="border p-2" colspan="11">
        <div class="text-[11px] text-gray-700">
          <div class="font-bold text-teal-800 mb-1">📋 Chi tiết theo kỳ cấp phát (đã xác nhận):</div>
          ${periodBreakdown.length ? `
            <table class="w-full border-collapse text-[11px]">
              <thead><tr class="text-left text-gray-500"><th class="p-1">Kỳ Cấp Phát</th><th class="p-1 text-right">SL</th><th class="p-1">Xác Nhận Bởi</th><th class="p-1">Lúc</th></tr></thead>
              <tbody>
                ${periodBreakdown.map(b => `<tr><td class="p-1">${escapeHtml(b.periodName)}</td><td class="p-1 text-right">${b.qty}</td><td class="p-1">${escapeHtml(b.confirmedByName || '')}</td><td class="p-1">${escapeHtml(b.confirmedAt || '')}</td></tr>`).join('')}
              </tbody>
            </table>
          ` : `<div class="italic text-gray-500">Không có dữ liệu.</div>`}
        </div>
      </td>
    </tr>
    ` : ''}
    `;
  }).join('');
}

// ============ Điều Chuyển Kho Giữa Các Siêu Thị (uniformTransfers, Phase 2) ============
// Yêu cầu: uniformStoreManage (nguồn = siêu thị mình). Duyệt/Từ chối: uniformApprove/admin (DÙNG CHUNG
// quyền duyệt kỳ cấp phát — canApproveUniformClient() ở trên). Lịch sử: lọc theo canViewUniformTransferClient()
// (mirror lib/recordViewScope.js canViewUniformTransfer() — server đã lọc DB.uniformTransfers trước khi
// gửi về, hàm này chỉ để phòng thủ thêm + tái dùng cho phần đếm/hiển thị phía client).
function canViewUniformTransferClient(user, item) {
  if (!user) return false;
  if (user.perms?.admin || user.perms?.uniformManage || user.perms?.uniformApprove) return true;
  return !!(user.perms?.uniformStoreManage && (item.sourceDept === user.dept || item.targetDept === user.dept));
}
// Mirror canConfirmUniformTransferReceipt() ở lib/recordActions.js — Giám Đốc Siêu Thị ĐÍCH.
function canConfirmUniformTransferReceiptClient(user, item) {
  return !!(canManageUniformStore(user) && item && user.dept === item.targetDept);
}

function resetUniformTransferForm() {
  const formWrap = document.getElementById('uniformTransferRequestForm');
  if (!formWrap) return;
  const canRequest = canManageUniformStore(currentUser);
  // Thu gọn form (pattern chuẩn mhVendorFormWrap, 10/2026): quyền canRequest giờ gác NÚT "+ Gửi Yêu Cầu
  // Điều Chuyển" — form chỉ bị ÉP ẩn lại khi mất quyền (an toàn nếu đang mở dở), KHÔNG tự mở lại mỗi lần
  // STORE subtab được mở như trước (hàm này được gọi lại MỖI LẦN mở subtab, xem setUniformSubTab()).
  document.getElementById('btnUniformTransferNew')?.classList.toggle('hidden', !canRequest);
  if (!canRequest) { formWrap.classList.add('hidden'); return; }

  const targetDatalist = document.getElementById('uniformTransferTargetDeptDatalist');
  if (targetDatalist) {
    sddSetOptions('uniformTransferTargetDeptDatalist', (DB.stores || []).filter(s => s !== currentUser.dept));
  }
  document.getElementById('uniformTransferTargetDept').value = '';

  const stock = computeUniformStockClient(currentUser.dept);
  const options = Array.from(stock.values()).filter(r => r.stock > 0).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  const sel = document.getElementById('uniformTransferItemSize');
  if (sel) {
    sel.innerHTML = '<option value="">-- Chọn mặt hàng --</option>' +
      options.map(o => {
        const code = uniformSkuFor(o.name, o.size);
        return `<option value="${escapeHtml(o.name)}|||${escapeHtml(o.size)}">${formatUniformLabel(o.name, o.size, code)} (còn ${o.stock})</option>`;
      }).join('');
  }
  document.getElementById('uniformTransferQty').value = '';
  document.getElementById('uniformTransferReason').value = '';

  const approveWrap = document.getElementById('uniformTransferApprovalWrap');
  if (approveWrap) approveWrap.classList.toggle('hidden', !canApproveUniformClient(currentUser));
  const receiveWrap = document.getElementById('uniformTransferReceiveWrap');
  if (receiveWrap) receiveWrap.classList.toggle('hidden', !canManageUniformStore(currentUser));
}

// Thu gọn form (pattern chuẩn mhVendorFormWrap/openMhVendorForm, module-muahang.js). openUniformTransferForm()
// CHỦ Ý gọi lại resetUniformTransferForm() để dropdown mặt hàng/tồn kho LUÔN tính lại mới nhất mỗi lần mở lại.
function openUniformTransferForm() {
  resetUniformTransferForm();
  document.getElementById('uniformTransferRequestForm').classList.remove('hidden');
}
function closeUniformTransferForm() {
  document.getElementById('uniformTransferRequestForm').classList.add('hidden');
}

async function callCreateUniformTransfer(payload) {
  const res = await fetch('/api/records/uniformTransfers/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  if (res.status === 401) {
    handleSessionExpired();
    throw new Error('Phiên đăng nhập đã hết hạn');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return body; // { ok, item }
}

async function submitUniformTransfer() {
  const targetDept = document.getElementById('uniformTransferTargetDept').value.trim();
  const combo = document.getElementById('uniformTransferItemSize').value;
  const sep = combo.indexOf('|||');
  const itemName = sep === -1 ? '' : combo.slice(0, sep);
  const size = sep === -1 ? '' : combo.slice(sep + 3);
  const qty = parseFloat(document.getElementById('uniformTransferQty').value);
  const reason = document.getElementById('uniformTransferReason').value.trim();

  if (!targetDept || !(DB.stores || []).includes(targetDept)) return alert('Vui lòng chọn đúng 1 siêu thị nhận có trong Danh Mục Siêu Thị!');
  if (!itemName) return alert('Vui lòng chọn mặt hàng cần điều chuyển!');
  if (!qty || qty <= 0) return alert('Vui lòng nhập số lượng hợp lệ (> 0)!');
  if (!reason) return alert('Vui lòng nhập lý do điều chuyển!');

  let customData;
  try {
    customData = await collectDynamicFieldsData('UNIFORM_TRANSFER');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  let newTransfer;
  try {
    const result = await callCreateUniformTransfer({ targetDept, itemName, size, qty, reason, customData });
    newTransfer = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.uniformTransfers.unshift(newTransfer);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_TRANSFER', `Yêu cầu điều chuyển [${newTransfer.itemName}] từ ${newTransfer.sourceDept} sang ${newTransfer.targetDept}`, 'SUCCESS', newTransfer.itemName);
  // Email "Cần phê duyệt" (đợt rà soát chuyên sâu lần 2 trước go-live, mức Trung Bình — cùng lý do kỳ
  // cấp phát ở trên) — buildUniformTransfer() (lib/recordActions.js) LUÔN tạo ở status PENDING_APPROVAL.
  const transferApprovers = getFlatApproverUsernames(['uniformApprove', 'uniformManage']);
  if (transferApprovers.length) {
    notifyUsersByEmail('UNIFORM', 'NOTIFY_APPROVAL_NEEDED', String(newTransfer.id), transferApprovers,
      `[VPDT] Yêu cầu điều chuyển đồng phục cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: 'Đồng Phục - Điều Chuyển Kho', ticketNumber: String(newTransfer.id),
        summary: `${newTransfer.itemName}${newTransfer.size ? ` (size ${newTransfer.size})` : ''} x${newTransfer.qty}: ${newTransfer.sourceDept} → ${newTransfer.targetDept}`,
        creatorName: currentUser.name, creatorDept: newTransfer.sourceDept, createdAt: newTransfer.requestedAt,
        stepName: 'Duyệt điều chuyển kho'
      }));
  }
  alert('✅ Đã gửi yêu cầu điều chuyển kho, chờ duyệt!');
  resetUniformTransferForm();
  closeUniformTransferForm();
  renderUniformTransfersTable();
}

function uniformTransferStatusBadge(status) {
  if (status === 'RECEIVED') return `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">✔️ Đã nhận hàng</span>`;
  if (status === 'APPROVED') return `<span class="px-2 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-[11px]">🚚 Đang vận chuyển</span>`;
  if (status === 'REJECTED') return `<span class="px-2 py-0.5 bg-red-100 text-red-800 rounded font-bold text-[11px]">⛔ Đã từ chối</span>`;
  if (status === 'CANCELLED') return `<span class="px-2 py-0.5 bg-slate-200 text-slate-700 rounded font-bold text-[11px]">🚫 Đã hủy</span>`;
  return `<span class="px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded font-bold text-[11px]">⏳ Chờ duyệt</span>`;
}

function renderUniformTransferApprovalQueue() {
  const wrap = document.getElementById('uniformTransferApprovalList');
  const noNote = document.getElementById('uniformTransferNoPendingNote');
  const box = document.getElementById('uniformTransferApprovalWrap');
  if (!wrap || !box) return;
  const canApprove = canApproveUniformClient(currentUser);
  box.classList.toggle('hidden', !canApprove);
  if (!canApprove) return;
  const pending = (DB.uniformTransfers || []).filter(t => t.status === 'PENDING_APPROVAL');
  noNote.classList.toggle('hidden', pending.length > 0);
  wrap.innerHTML = pending.map(t => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div class="text-xs">
        <div class="font-bold text-cyan-900">${escapeHtml(t.sourceDept)} → ${escapeHtml(t.targetDept)}</div>
        <div class="text-gray-600">${formatUniformLabel(t.itemName, t.size, uniformSkuFor(t.itemName, t.size))}: ${t.qty} — ${escapeHtml(t.reason)}</div>
        <div class="text-[11px] text-gray-400">Yêu cầu bởi ${escapeHtml(t.requestedByName || '')} lúc ${escapeHtml(t.requestedAt || '')}</div>
      </div>
      <div class="flex gap-2">
        <button type="button" data-op="approveUniformTransferAction" data-arg0="${t.id}" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✔️ Duyệt</button>
        <button type="button" data-op="rejectUniformTransferAction" data-arg0="${t.id}" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">✕ Từ Chối</button>
      </div>
    </div>
  `).join('');
  moduleRefreshLastUpdatedLabel('uniTransferApprovalLastUpdated', 'uniform');
}

// Nút "🔄 Làm Mới" riêng cho màn "Hàng Chờ Duyệt Điều Chuyển" (11/2026) — dùng chung
// refreshModuleScreen()/moduleRefreshLastUpdatedLabel() (core.js, ĐÃ TEST) với lazyGroup 'uniform' (xem
// LAZY_DATA_GROUPS.uniform, routes/data.js — uniformTransfers thuộc nhóm này). CHỈ vẽ lại đúng màn này.
async function refreshUniformTransferApprovalQueue() {
  await refreshModuleScreen(document.getElementById('uniTransferApprovalRefreshBtn'), renderUniformTransferApprovalQueue, { lazyGroup: 'uniform' });
  moduleRefreshLastUpdatedLabel('uniTransferApprovalLastUpdated', 'uniform');
}

function approveUniformTransferAction(id) {
  showConfirmModal({
    title: 'Duyệt Điều Chuyển Kho',
    bodyHTML: 'Duyệt yêu cầu điều chuyển này? Tồn kho siêu thị NGUỒN sẽ giảm ngay lập tức (hàng coi như đã xuất kho, đang vận chuyển). Tồn kho siêu thị ĐÍCH chỉ tăng SAU KHI Giám Đốc Siêu Thị đích tự xác nhận đã nhận hàng.',
    confirmLabel: 'Duyệt',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('uniformTransfers', id, 'approve', {});
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformTransfers.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformTransfers[idx] = result.item;
      logSystemAction('UNIFORM', 'APPROVE_UNIFORM_TRANSFER', `Duyệt điều chuyển [${result.item.itemName}] ${result.item.sourceDept} → ${result.item.targetDept}`, 'SUCCESS', result.item.itemName);
      showApprovalToast('✅ Đã duyệt điều chuyển kho! Hàng đang vận chuyển, chờ siêu thị đích xác nhận đã nhận.');
      renderUniformTransferApprovalQueue();
      renderUniformTransferCancelQueue();
      renderUniformTransferReceiveQueue();
      renderUniformTransfersTable();
      renderUniformStock();
      renderUniformIssueItems();
    }
  });
}

// "Hủy Điều Chuyển" — LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): CÙNG quyền với Chờ Duyệt ở trên
// (canApproveUniformClient) — cho phép hủy khi ĐANG "vận chuyển" (APPROVED) nhưng CHƯA được siêu thị
// đích xác nhận nhận, xem canCancelUniformTransfer()/cancelUniformTransfer() ở lib/recordActions.js.
function renderUniformTransferCancelQueue() {
  const wrap = document.getElementById('uniformTransferCancelList');
  const noNote = document.getElementById('uniformTransferNoCancelNote');
  const box = document.getElementById('uniformTransferCancelWrap');
  if (!wrap || !box) return;
  const canCancel = canApproveUniformClient(currentUser);
  box.classList.toggle('hidden', !canCancel);
  if (!canCancel) return;
  const inTransit = (DB.uniformTransfers || []).filter(t => t.status === 'APPROVED');
  noNote.classList.toggle('hidden', inTransit.length > 0);
  wrap.innerHTML = inTransit.map(t => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div class="text-xs">
        <div class="font-bold text-slate-700">${escapeHtml(t.sourceDept)} → ${escapeHtml(t.targetDept)}</div>
        <div class="text-gray-600">${formatUniformLabel(t.itemName, t.size, uniformSkuFor(t.itemName, t.size))}: ${t.qty} — ${escapeHtml(t.reason)}</div>
        <div class="text-[11px] text-gray-400">Đã duyệt bởi ${escapeHtml(t.approvedByName || '')} lúc ${escapeHtml(t.approvedAt || '')}</div>
      </div>
      <div class="flex gap-2">
        <button type="button" data-op="cancelUniformTransferAction" data-arg0="${t.id}" class="bg-slate-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-slate-700">🚫 Hủy Điều Chuyển</button>
      </div>
    </div>
  `).join('');
  moduleRefreshLastUpdatedLabel('uniTransferCancelLastUpdated', 'uniform');
}

// Nút "🔄 Làm Mới" riêng cho màn "Hàng Chờ Hủy Điều Chuyển" (11/2026) — cùng cơ chế như trên.
async function refreshUniformTransferCancelQueue() {
  await refreshModuleScreen(document.getElementById('uniTransferCancelRefreshBtn'), renderUniformTransferCancelQueue, { lazyGroup: 'uniform' });
  moduleRefreshLastUpdatedLabel('uniTransferCancelLastUpdated', 'uniform');
}

function cancelUniformTransferAction(id) {
  showConfirmModal({
    title: 'Hủy Điều Chuyển Kho',
    bodyHTML: `
      <div class="space-y-2">
        <div class="text-xs text-gray-600">Hủy lô hàng đang vận chuyển này? Tồn kho siêu thị NGUỒN sẽ được "nhả lại" ngay (coi như chưa từng xuất kho). Chỉ hủy được khi siêu thị đích CHƯA xác nhận đã nhận.</div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Lý Do</label>
          <textarea id="uniformTransferCancelReason" rows="2" class="w-full border p-1.5 rounded text-xs" placeholder="Không bắt buộc..."></textarea>
        </div>
      </div>
    `,
    confirmLabel: 'Hủy Điều Chuyển',
    onConfirm: async () => {
      const reason = document.getElementById('uniformTransferCancelReason').value.trim();
      let result;
      try {
        result = await callRecordAction('uniformTransfers', id, 'cancel', { reason });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformTransfers.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformTransfers[idx] = result.item;
      logSystemAction('UNIFORM', 'CANCEL_UNIFORM_TRANSFER', `Hủy điều chuyển [${result.item.itemName}] ${result.item.sourceDept} → ${result.item.targetDept}`, 'SUCCESS', result.item.itemName);
      alert('✅ Đã hủy điều chuyển kho! Tồn kho siêu thị nguồn đã được nhả lại.');
      renderUniformTransferCancelQueue();
      renderUniformTransferReceiveQueue();
      renderUniformTransfersTable();
      renderUniformStock();
      renderUniformIssueItems();
    }
  });
}

// Giám Đốc Siêu Thị ĐÍCH xác nhận đã nhận hàng — mô hình "hàng đang vận chuyển" (xem
// receiveUniformTransfer() ở lib/recordActions.js): CHỈ đúng lúc bấm nút này kho đích mới thật sự tăng.
function renderUniformTransferReceiveQueue() {
  const wrap = document.getElementById('uniformTransferReceiveList');
  const noNote = document.getElementById('uniformTransferNoReceiveNote');
  const box = document.getElementById('uniformTransferReceiveWrap');
  if (!wrap || !box) return;
  const canManage = canManageUniformStore(currentUser);
  box.classList.toggle('hidden', !canManage);
  if (!canManage) return;
  const pending = (DB.uniformTransfers || []).filter(t => t.status === 'APPROVED' && canConfirmUniformTransferReceiptClient(currentUser, t));
  noNote.classList.toggle('hidden', pending.length > 0);
  wrap.innerHTML = pending.map(t => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div class="text-xs">
        <div class="font-bold text-orange-900">${escapeHtml(t.sourceDept)} → ${escapeHtml(t.targetDept)}</div>
        <div class="text-gray-600">${formatUniformLabel(t.itemName, t.size, uniformSkuFor(t.itemName, t.size))}: ${t.qty} — ${escapeHtml(t.reason)}</div>
        <div class="text-[11px] text-gray-400">Đã duyệt bởi ${escapeHtml(t.approvedByName || '')} lúc ${escapeHtml(t.approvedAt || '')}</div>
      </div>
      <div class="flex gap-2">
        <button type="button" data-op="receiveUniformTransferAction" data-arg0="${t.id}" class="bg-orange-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-orange-700">📦 Xác Nhận Đã Nhận</button>
      </div>
    </div>
  `).join('');
  moduleRefreshLastUpdatedLabel('uniTransferReceiveLastUpdated', 'uniform');
}

// Nút "🔄 Làm Mới" riêng cho màn "Hàng Chờ Xác Nhận Đã Nhận" (11/2026) — cùng cơ chế như trên.
async function refreshUniformTransferReceiveQueue() {
  await refreshModuleScreen(document.getElementById('uniTransferReceiveRefreshBtn'), renderUniformTransferReceiveQueue, { lazyGroup: 'uniform' });
  moduleRefreshLastUpdatedLabel('uniTransferReceiveLastUpdated', 'uniform');
}

function receiveUniformTransferAction(id) {
  showConfirmModal({
    title: 'Xác Nhận Đã Nhận Hàng Điều Chuyển',
    bodyHTML: 'Xác nhận siêu thị bạn ĐÃ NHẬN ĐỦ lô hàng này? Tồn kho siêu thị bạn sẽ tăng NGAY sau khi xác nhận.',
    confirmLabel: 'Xác Nhận Đã Nhận',
    onConfirm: async () => {
      let result;
      try {
        result = await callRecordAction('uniformTransfers', id, 'receive', {});
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformTransfers.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformTransfers[idx] = result.item;
      logSystemAction('UNIFORM', 'RECEIVE_UNIFORM_TRANSFER', `Xác nhận đã nhận điều chuyển [${result.item.itemName}] ${result.item.sourceDept} → ${result.item.targetDept}`, 'SUCCESS', result.item.itemName);
      alert('✅ Đã xác nhận nhận hàng, tồn kho siêu thị bạn đã cập nhật!');
      renderUniformTransferCancelQueue();
      renderUniformTransferReceiveQueue();
      renderUniformTransfersTable();
      renderUniformStock();
      renderUniformIssueItems();
    }
  });
}

function rejectUniformTransferAction(id) {
  showConfirmModal({
    title: 'Từ Chối Điều Chuyển Kho',
    bodyHTML: `
      <div class="space-y-2">
        <div class="text-xs text-gray-600">Từ chối là QUYẾT ĐỊNH CUỐI CÙNG cho yêu cầu này.</div>
        <div>
          <label class="block font-semibold text-gray-600 mb-1 text-xs">Lý Do</label>
          <textarea id="uniformTransferRejectReason" rows="2" class="w-full border p-1.5 rounded text-xs" placeholder="Không bắt buộc..."></textarea>
        </div>
      </div>
    `,
    confirmLabel: 'Từ Chối',
    onConfirm: async () => {
      const reason = document.getElementById('uniformTransferRejectReason').value.trim();
      let result;
      try {
        result = await callRecordAction('uniformTransfers', id, 'reject', { reason });
      } catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformTransfers.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformTransfers[idx] = result.item;
      logSystemAction('UNIFORM', 'REJECT_UNIFORM_TRANSFER', `Từ chối điều chuyển [${result.item.itemName}] ${result.item.sourceDept} → ${result.item.targetDept}`, 'SUCCESS', result.item.itemName);
      alert('✅ Đã từ chối điều chuyển kho!');
      renderUniformTransferApprovalQueue();
      renderUniformTransfersTable();
    }
  });
}

function filterUniformTransferByCard(status) {
  applyDashboardCardFilter({ filterStatusUniformTransfer: status }, null, renderUniformTransfersTable);
}

function renderUniformTransfersTable() {
  const tbody = document.getElementById('uniformTransfersTableBody');
  if (!tbody) return;
  const statusFilter = document.getElementById('filterStatusUniformTransfer')?.value || '';
  const scopedTransfers = (DB.uniformTransfers || []).filter(t => canViewUniformTransferClient(currentUser, t));

  const uniformTransferDashCards = [
    { key: '', label: 'Tổng Yêu Cầu', count: scopedTransfers.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING_APPROVAL', label: 'Đang Chờ Duyệt', count: scopedTransfers.filter(t => t.status === 'PENDING_APPROVAL').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đang Vận Chuyển', count: scopedTransfers.filter(t => t.status === 'APPROVED').length, colorClass: 'border-l-orange-500' },
    { key: 'RECEIVED', label: 'Đã Nhận Hàng', count: scopedTransfers.filter(t => t.status === 'RECEIVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Từ Chối', count: scopedTransfers.filter(t => t.status === 'REJECTED').length, colorClass: 'border-l-red-500' },
    { key: 'CANCELLED', label: 'Đã Hủy', count: scopedTransfers.filter(t => t.status === 'CANCELLED').length, colorClass: 'border-l-slate-500' }
  ];
  const dashEl = document.getElementById('uniformTransferDashboardCards');
  if (dashEl) dashEl.innerHTML = buildDashboardCardsHTML(uniformTransferDashCards, statusFilter, 'filterUniformTransferByCard');

  const rows = scopedTransfers.filter(t => !statusFilter || t.status === statusFilter);
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center p-6 text-gray-500 italic">Chưa có yêu cầu điều chuyển nào.</td></tr>`;
    return;
  }
  tbody.innerHTML = sortByCreatedAtDesc(rows, 'requestedAt').map(t => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2">${escapeHtml(t.requestedAt || '')}</td>
      <td class="border p-2">${escapeHtml(t.sourceDept)}</td>
      <td class="border p-2">${escapeHtml(t.targetDept)}</td>
      <td class="border p-2">${formatUniformLabel(t.itemName, t.size, uniformSkuFor(t.itemName, t.size))}</td>
      <td class="border p-2 text-right">${t.qty.toLocaleString('vi-VN')}</td>
      <td class="border p-2">${uniformTransferStatusBadge(t.status)}${t.status === 'REJECTED' && t.rejectReason ? `<div class="text-[10px] text-red-600">${escapeHtml(t.rejectReason)}</div>` : ''}</td>
      <td class="border p-2">${escapeHtml(t.requestedByName || '')}</td>
      <td class="border p-2">${t.approvedByName ? `${escapeHtml(t.approvedByName)} — ${escapeHtml(t.approvedAt || '')}` : '—'}</td>
      <td class="border p-2">${t.receivedByName ? `${escapeHtml(t.receivedByName)} — ${escapeHtml(t.receivedAt || '')}` : '—'}</td>
    </tr>
  `).join('');
}

// ============ Tổng Quan (Dashboard, Phase 2) ============
// uniformManage/admin xem TẤT CẢ siêu thị gộp lại + bảng theo từng siêu thị; uniformStoreManage CHỈ
// xem đúng siêu thị mình (cùng quy ước scoping theo dept của mọi nơi khác trong module — không phát
// minh cơ chế mới). Tái sử dụng NGUYÊN VẸN computeUniformStockClient() — không có công thức tính mới.
function renderUniformDashboard() {
  const canHc = canManageUniform(currentUser);
  const allStoreDepts = [...new Set((DB.uniformPeriods || []).flatMap(p => (p.allocations || []).map(a => a.dept)))].sort();
  const targetDepts = canHc ? allStoreDepts : [currentUser.dept];

  let totalStock = 0, totalIssued = 0, totalDamaged = 0, totalLost = 0;
  const byItem = new Map(); // name -> { stock, issued }
  const bySize = new Map(); // size -> { stock, issued }
  const byStore = new Map(); // dept -> { stock, issued, damaged, lost, newStock, usedStock }

  for (const dept of targetDepts) {
    const stock = computeUniformStockClient(dept);
    const breakdown = computeUniformStockBreakdownClient(dept);
    let storeStock = 0, storeIssued = 0, storeDamaged = 0, storeLost = 0, storeNew = 0, storeUsed = 0;
    for (const row of stock.values()) {
      totalStock += row.stock; totalIssued += row.issued; totalDamaged += (row.hong + row.huy); totalLost += row.mat;
      storeStock += row.stock; storeIssued += row.issued; storeDamaged += (row.hong + row.huy); storeLost += row.mat;
      const pool = breakdown.get(`${row.name}|||${row.size || ''}`);
      storeNew += pool ? pool.newStock : 0;
      storeUsed += pool ? pool.usedStock : 0;

      if (!byItem.has(row.name)) byItem.set(row.name, { stock: 0, issued: 0 });
      byItem.get(row.name).stock += row.stock;
      byItem.get(row.name).issued += row.issued;

      const sizeKey = row.size || '(không size)';
      if (!bySize.has(sizeKey)) bySize.set(sizeKey, { stock: 0, issued: 0 });
      bySize.get(sizeKey).stock += row.stock;
      bySize.get(sizeKey).issued += row.issued;
    }
    byStore.set(dept, { stock: storeStock, issued: storeIssued, damaged: storeDamaged, lost: storeLost, newStock: storeNew, usedStock: storeUsed });
  }

  document.getElementById('uniformDashStatStock').textContent = totalStock.toLocaleString('vi-VN');
  document.getElementById('uniformDashStatIssued').textContent = totalIssued.toLocaleString('vi-VN');
  document.getElementById('uniformDashStatDamaged').textContent = totalDamaged.toLocaleString('vi-VN');
  document.getElementById('uniformDashStatLost').textContent = totalLost.toLocaleString('vi-VN');

  const itemBody = document.getElementById('uniformDashByItemBody');
  const itemRows = [...byItem.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  itemBody.innerHTML = itemRows.length ? itemRows.map(([name, v]) => `
    <tr><td class="border p-1.5">${escapeHtml(name)}</td><td class="border p-1.5 text-right">${v.stock.toLocaleString('vi-VN')}</td><td class="border p-1.5 text-right">${v.issued.toLocaleString('vi-VN')}</td></tr>
  `).join('') : `<tr><td colspan="3" class="text-center p-3 text-gray-500 italic">Chưa có dữ liệu.</td></tr>`;

  const sizeBody = document.getElementById('uniformDashBySizeBody');
  const sizeRows = [...bySize.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  sizeBody.innerHTML = sizeRows.length ? sizeRows.map(([size, v]) => `
    <tr><td class="border p-1.5">${escapeHtml(size)}</td><td class="border p-1.5 text-right">${v.stock.toLocaleString('vi-VN')}</td><td class="border p-1.5 text-right">${v.issued.toLocaleString('vi-VN')}</td></tr>
  `).join('') : `<tr><td colspan="3" class="text-center p-3 text-gray-500 italic">Chưa có dữ liệu.</td></tr>`;

  const storeWrap = document.getElementById('uniformDashByStoreWrap');
  storeWrap.classList.toggle('hidden', !canHc);
  if (canHc) {
    const storeBody = document.getElementById('uniformDashByStoreBody');
    const storeRows = [...byStore.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
    storeBody.innerHTML = storeRows.length ? storeRows.map(([dept, v]) => `
      <tr>
        <td class="border p-1.5 font-semibold">${escapeHtml(dept)}</td>
        <td class="border p-1.5 text-right text-emerald-700">${v.newStock.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5 text-right text-amber-700">${v.usedStock.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5 text-right font-semibold">${v.stock.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5 text-right">${v.issued.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5 text-right">${v.damaged.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5 text-right">${v.lost.toLocaleString('vi-VN')}</td>
      </tr>
    `).join('') : `<tr><td colspan="7" class="text-center p-3 text-gray-500 italic">Chưa có dữ liệu.</td></tr>`;
    uniformDashByStoreCache = storeRows;
  }
}

// Xuất Excel bảng "Theo Siêu Thị" ở Tổng Quan — cùng cơ chế chung downloadXlsxFromServer() đã dùng cho
// mọi màn xuất Excel khác trong app (vd exportTrainingResultsExcel()), KHÔNG có route riêng. Dùng lại
// cache đã tính sẵn lúc renderUniformDashboard() thay vì tính lại (bảng chỉ hiện cho canManageUniform
// nên cache luôn khớp đúng những gì đang hiển thị trên màn hình khi bấm nút).
let uniformDashByStoreCache = [];
async function exportUniformDashByStoreExcel() {
  if (!uniformDashByStoreCache.length) return alert('Chưa có dữ liệu để xuất.');
  const rows = uniformDashByStoreCache.map(([dept, v]) => ({
    sieuThi: dept, moi: v.newStock, daSuDung: v.usedStock, tongTonKho: v.stock, daCap: v.issued, hongHuy: v.damaged, mat: v.lost
  }));
  await downloadXlsxFromServer(
    `DongPhuc_TheoSieuThi_${nowVN().split(' ')[1].replace(/\//g, '-')}.xlsx`,
    'Đồng Phục Theo Siêu Thị',
    [
      { header: 'Siêu Thị', key: 'sieuThi', width: 24 },
      { header: 'Mới', key: 'moi', width: 12 },
      { header: 'Đã Sử Dụng', key: 'daSuDung', width: 14 },
      { header: 'Tổng Tồn Kho', key: 'tongTonKho', width: 14 },
      { header: 'Đã Cấp', key: 'daCap', width: 12 },
      { header: 'Hỏng/Hủy', key: 'hongHuy', width: 12 },
      { header: 'Mất', key: 'mat', width: 10 }
    ],
    rows
  );
}

// ============ "👤 Đồng Phục Của Tôi" (12/2026, theo yêu cầu người dùng) ============
// Subtab MỚI, LUÔN hiện cho MỌI người đã vào được module (xem canAccessUniformModule()/core.js +
// canSeeMine ở setUniformSubTab()) — trước đây nhân viên THƯỜNG (không giữ uniformManage/
// uniformStoreManage/uniformApprove/uniformRegister) không bao giờ vào được module Đồng Phục nên không
// tự xác nhận "đã nhận"/"đã trả" được, phải nhờ Giám Đốc Siêu Thị bấm hộ (chỉ cho phép khi đã NGHỈ VIỆC)
// — bất tiện cho người còn đang làm việc. Gộp 2 danh sách CỦA CHÍNH người đang đăng nhập (lọc
// employeeUsername === currentUser.username, không phụ thuộc dept/quyền gì khác):
//   1) "👕 Đồng Phục Tôi Đã Nhận" — DB.uniformIssuances, nút "✅ Xác nhận đã nhận" (nếu đang PENDING_ACK).
//   2) "↩️ Đồng Phục Tôi Bị Thu Hồi" — DB.uniformStockAdjustments (source='EMPLOYEE'), nút
//      "✅ Xác nhận đã trả" (nếu đang PENDING_ACK) — mirror acknowledgeUniformStockAdjustmentAction().
// Mỗi dòng đều có "🖨️ Phiếu" để xem/in ngay, không cần qua Giám Đốc Siêu Thị.
function renderUniformMineTab() {
  const issuedBody = document.getElementById('uniformMineIssuedTableBody');
  const recalledBody = document.getElementById('uniformMineRecalledTableBody');
  if (!issuedBody || !recalledBody) return;

  const myIssuances = sortByCreatedAtDesc((DB.uniformIssuances || []).filter(x => x.employeeUsername === currentUser.username));
  issuedBody.innerHTML = myIssuances.length
    ? myIssuances.map(r => `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2">${escapeHtml(r.dept || '')}</td>
        <td class="border p-2">${uniformItemsSummary(r.items)}</td>
        <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
        <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
        <td class="border p-2 text-center">
          ${uniformAckBadgeHTML(r)}
          ${r.ackStatus !== 'ACKNOWLEDGED' ? `<button type="button" data-op="acknowledgeUniformIssuanceAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-teal-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-teal-700">✅ Xác nhận đã nhận</button>` : ''}
          <button type="button" data-op="viewUniformIssuanceSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
        </td>
      </tr>
    `).join('')
    : `<tr><td colspan="5" class="text-center p-6 text-gray-500 italic">Bạn chưa từng được cấp đồng phục nào.</td></tr>`;

  const myRecalls = sortByCreatedAtDesc((DB.uniformStockAdjustments || []).filter(x => x.source === 'EMPLOYEE' && x.employeeUsername === currentUser.username));
  recalledBody.innerHTML = myRecalls.length
    ? myRecalls.map(r => `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2">${escapeHtml(r.dept || '')}</td>
        <td class="border p-2">${escapeHtml(r.itemName)}${r.size ? ` (${escapeHtml(r.size)})` : ''} × ${r.qty}</td>
        <td class="border p-2">${uniformAdjOutcomeLabel(r.outcome)}</td>
        <td class="border p-2">${escapeHtml(r.reason || '')}</td>
        <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
        <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
        <td class="border p-2 text-center">
          ${uniformAckBadgeHTML(r)}
          ${r.ackStatus !== 'ACKNOWLEDGED' ? `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-orange-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-orange-700">✅ Xác nhận đã trả</button>` : ''}
          <button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
        </td>
      </tr>
    `).join('')
    : `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Bạn chưa từng bị thu hồi đồng phục nào.</td></tr>`;
}


// ============================================================
// Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js) — kho trung tâm + kỳ đăng
// ký kiểu VPP (siêu thị tự đăng ký) + đối soát tự động điều chỉnh khi thiếu hàng + phân bổ/xác nhận nhận
// + phiếu in. HOÀN TOÀN TÁCH BIỆT với "📦 Kỳ Cấp Phát"/"✅ Xác Nhận / Cấp Phát" ở trên (không đổi gì các
// màn đó) — điểm nối DUY NHẤT: xác nhận nhận hàng ở đây tự PUSH 1 allocation CONFIRMED vào 1 bản ghi
// DB.uniformPeriods "ẩn danh" (source:'REGISTRATION') để computeUniformStockClient() (KHÔNG sửa) tự cộng
// đúng vào "📊 Kho Đồng Phục" — xem chú thích đầu lib/uniformCentralRegistration.js.
// ============================================================

function computeUniformCentralStockClient() {
  const map = new Map();
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const getRow = (name, size) => {
    const key = keyOf(name, size);
    if (!map.has(key)) map.set(key, { name, size: size || '', stockedIn: 0, allocated: 0 });
    return map.get(key);
  };
  for (const s of (DB.uniformStockIns || [])) { const row = getRow(s.name, s.size); row.stockedIn += s.qty; }
  for (const r of (DB.uniformRegistrations || [])) {
    if (r.status !== 'ALLOCATED' && r.status !== 'RECEIVED') continue;
    for (const it of (r.adjustedItems || [])) { const row = getRow(it.name, it.size); row.allocated += it.qty; }
  }
  for (const row of map.values()) row.available = row.stockedIn - row.allocated;
  return map;
}

// "Đã đóng" — mirror ĐÚNG isUniformRegPeriodClosed() server (lib/uniformCentralRegistration.js), dùng
// new Date().toISOString().slice(0,10) cùng quy ước hiển thị/so sánh phía client ở mọi kỳ khác trong hệ
// thống (VD module-vpp.js) — CHỈ là gợi ý UI, server luôn so lại bằng ngày LOCAL máy chủ (localDateStr())
// là nguồn sự thật cuối cùng, lệch múi giờ ở đây chỉ ảnh hưởng hiển thị, không ảnh hưởng chặn thật.
function isUniformRegPeriodClosedClient(period) {
  if (!period) return false;
  if (period.regStatus === 'CLOSED') return true;
  if (!period.regDeadline) return false;
  const todayStr = new Date().toISOString().slice(0, 10);
  return todayStr > period.regDeadline;
}

function uniformRegStatusBadge(status) {
  if (status === 'RECEIVED') return `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">✅ Đã nhận</span>`;
  if (status === 'ALLOCATED') return `<span class="px-2 py-0.5 bg-orange-100 text-orange-800 rounded font-bold text-[11px]">📦 Chờ xác nhận nhận</span>`;
  return `<span class="px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded font-bold text-[11px]">⏳ Chờ cấp phát</span>`;
}

// ============ A) Kho Trung Tâm (Hành Chính — uniformManage) ============
function renderUniformStockInNameOptions() {
  const sel = document.getElementById('uniformStockInName');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Chọn mặt hàng --</option>' +
    (DB.uniformCatalog || []).map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');
  renderUniformStockInSizeOptions();
}
function renderUniformStockInSizeOptions() {
  const nameSel = document.getElementById('uniformStockInName');
  const sizeSel = document.getElementById('uniformStockInSize');
  if (!nameSel || !sizeSel) return;
  const entry = (DB.uniformCatalog || []).find(c => c.name === nameSel.value);
  const sizes = entry ? (entry.sizes || []) : [];
  sizeSel.innerHTML = '<option value="">-- Size --</option>' + sizes.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
}
function openUniformStockInForm() {
  document.getElementById('uniformStockInQty').value = '';
  document.getElementById('uniformStockInNote').value = '';
  renderUniformStockInNameOptions();
  document.getElementById('uniformStockInFormWrap').classList.remove('hidden');
}
function closeUniformStockInForm() {
  document.getElementById('uniformStockInFormWrap')?.classList.add('hidden');
}
async function submitUniformStockIn() {
  const name = document.getElementById('uniformStockInName').value;
  const size = document.getElementById('uniformStockInSize').value;
  const qty = parseFloat(document.getElementById('uniformStockInQty').value);
  const note = document.getElementById('uniformStockInNote').value.trim();
  if (!name) return alert('Vui lòng chọn mặt hàng!');
  if (!size) return alert('Vui lòng chọn size!');
  if (!qty || qty <= 0) return alert('Vui lòng nhập số lượng hợp lệ (> 0)!');
  let newStockIn;
  try {
    const result = await callCreateAction('uniformStockIns', { name, size, qty, note });
    newStockIn = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.uniformStockIns.unshift(newStockIn);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_STOCK_IN', `Nhập kho trung tâm [${newStockIn.name} - ${newStockIn.size}]: ${newStockIn.qty}`, 'SUCCESS', newStockIn.name);
  alert('✅ Đã ghi nhận nhập kho!');
  closeUniformStockInForm();
  renderUniformCentralStockTable();
}
function renderUniformCentralStockTable() {
  const tbody = document.getElementById('uniformCentralStockTableBody');
  const historyBody = document.getElementById('uniformStockInHistoryBody');
  if (!tbody) return;
  const stock = computeUniformCentralStockClient();
  const rows = Array.from(stock.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  tbody.innerHTML = rows.length ? rows.map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-1.5">${escapeHtml(r.name)}</td>
      <td class="border p-1.5">${escapeHtml(r.size || '—')}</td>
      <td class="border p-1.5 text-right">${r.stockedIn.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right">${r.allocated.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right font-bold ${r.available <= 0 ? 'text-red-600' : 'text-green-700'}">${r.available.toLocaleString('vi-VN')}</td>
    </tr>
  `).join('') : `<tr><td colspan="5" class="text-center p-4 text-gray-500 italic">Chưa nhập kho trung tâm mặt hàng nào.</td></tr>`;
  if (historyBody) {
    const histRows = sortByCreatedAtDesc(DB.uniformStockIns || []);
    historyBody.innerHTML = histRows.length ? histRows.map(s => `
      <tr>
        <td class="border p-1.5">${escapeHtml(s.createdAt || '')}</td>
        <td class="border p-1.5">${escapeHtml(s.name)}</td>
        <td class="border p-1.5">${escapeHtml(s.size || '—')}</td>
        <td class="border p-1.5 text-right">${s.qty.toLocaleString('vi-VN')}</td>
        <td class="border p-1.5">${escapeHtml(s.note || '')}</td>
        <td class="border p-1.5">${escapeHtml(s.creatorName || '')}</td>
        <td class="border p-1.5 text-center">${currentUser.perms?.admin ? `<button type="button" data-op="deleteUniformStockInAction" data-arg0="${s.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️</button>` : ''}</td>
      </tr>
    `).join('') : `<tr><td colspan="7" class="text-center p-3 text-gray-500 italic">Chưa có lịch sử nhập kho.</td></tr>`;
  }
}
function deleteUniformStockInAction(id) {
  const s = (DB.uniformStockIns || []).find(x => x.id === id);
  if (!s) return;
  deleteRecordAdminOnly('uniformStockIns', id, `dòng nhập kho ${s.name} (${s.size})`, () => {
    DB.uniformStockIns = DB.uniformStockIns.filter(x => x.id !== id);
    renderUniformCentralStockTable();
  });
}

// ============ B) Tạo Kỳ Đăng Ký (Hành Chính — uniformManage) ============
let uniformRegPeriodCatalogSelection = new Set(); // "name|||size" đã chọn trong form đang mở

function renderUniformRegPeriodCatalogPicker() {
  const wrap = document.getElementById('uniformRegPeriodCatalogPicker');
  if (!wrap) return;
  const rows = [];
  for (const c of (DB.uniformCatalog || [])) {
    for (const s of (c.sizes || [])) rows.push({ key: `${c.name}|||${s}`, name: c.name, size: s, note: c.note || '' });
  }
  // "Chưa có mặt hàng..." (12/2026): KHÔNG còn trỏ về tab "Kỳ Cấp Phát" cũ nữa (đang được ẩn dần theo
  // yêu cầu người dùng) — Danh Mục Đồng Phục giờ DÙNG CHUNG, hiện NGAY phía trên khối "Kỳ Đăng Ký" này
  // (uniformCatalogSharedWrap), bấm "+ Thêm Mặt Hàng" hoặc "Nhập Excel" ở đó là đủ.
  wrap.innerHTML = rows.length ? rows.map(r => `
    <label class="flex items-center gap-1.5 bg-white px-2 py-1 rounded border cursor-pointer" title="${escapeHtml(r.note)}">
      <input type="checkbox" data-op-change="toggleUniformRegPeriodCatalogItem" data-arg0="${escapeHtml(r.key)}" ${uniformRegPeriodCatalogSelection.has(r.key) ? 'checked' : ''}>
      <span>${escapeHtml(r.name)} — ${escapeHtml(r.size)}${r.note ? ' <span class="text-amber-600">📝</span>' : ''}</span>
    </label>
  `).join('') : `<div class="col-span-full text-gray-500 italic">Chưa có mặt hàng nào trong Danh Mục Đồng Phục — bấm "+ Thêm Mặt Hàng" hoặc "Nhập Excel" ở khối "📋 Danh Mục Đồng Phục" phía trên để thêm trước.</div>`;
}
function toggleUniformRegPeriodCatalogItem(key) {
  if (uniformRegPeriodCatalogSelection.has(key)) uniformRegPeriodCatalogSelection.delete(key);
  else uniformRegPeriodCatalogSelection.add(key);
}
function openUniformRegPeriodForm() {
  document.getElementById('uniformRegPeriodName').value = '';
  document.getElementById('uniformRegPeriodDeadline').value = '';
  document.getElementById('uniformRegPeriodNote').value = '';
  uniformRegPeriodCatalogSelection = new Set();
  renderUniformRegPeriodCatalogPicker();
  document.getElementById('uniformRegPeriodFormWrap').classList.remove('hidden');
}
function closeUniformRegPeriodForm() {
  document.getElementById('uniformRegPeriodFormWrap')?.classList.add('hidden');
}
async function submitUniformRegPeriod() {
  const name = document.getElementById('uniformRegPeriodName').value.trim();
  if (!name) return alert('Vui lòng nhập tên kỳ đăng ký!');
  if (!uniformRegPeriodCatalogSelection.size) return alert('Vui lòng chọn ít nhất 1 mặt hàng — size cho kỳ này!');
  const catalogItems = Array.from(uniformRegPeriodCatalogSelection).map(key => {
    const sep = key.indexOf('|||');
    return { name: key.slice(0, sep), size: key.slice(sep + 3) };
  });
  const payload = {
    name,
    note: document.getElementById('uniformRegPeriodNote').value.trim(),
    regDeadline: document.getElementById('uniformRegPeriodDeadline').value || '',
    catalogItems
  };
  let newPeriod;
  try {
    const result = await callCreateAction('uniformRegPeriods', payload);
    newPeriod = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  DB.uniformRegPeriods.unshift(newPeriod);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_REG_PERIOD', `Tạo kỳ đăng ký đồng phục [${newPeriod.name}]`, 'SUCCESS', newPeriod.name);
  alert('✅ Đã mở kỳ đăng ký đồng phục!');
  closeUniformRegPeriodForm();
  renderUniformRegPeriodsList();
  renderUniformRegisterPeriodOptions();
}
function uniformRegPeriodStatusBadge(period) {
  return isUniformRegPeriodClosedClient(period)
    ? `<span class="px-2 py-0.5 bg-slate-200 text-slate-700 rounded font-bold text-[11px]">🔒 Đã đóng</span>`
    : `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">🟢 Đang mở${period.regDeadline ? ` (hạn ${escapeHtml(formatDateVN(period.regDeadline))})` : ''}</span>`;
}
function renderUniformRegPeriodsList() {
  const wrap = document.getElementById('uniformRegPeriodsListWrap');
  if (!wrap) return;
  const periods = sortByCreatedAtDesc(DB.uniformRegPeriods || []);
  if (!periods.length) {
    wrap.innerHTML = `<div class="text-center p-4 text-gray-500 italic bg-white rounded border">Chưa có kỳ đăng ký nào.</div>`;
    return;
  }
  wrap.innerHTML = periods.map(p => {
    const regsOfPeriod = (DB.uniformRegistrations || []).filter(r => r.periodId === p.id);
    const submittedCount = regsOfPeriod.filter(r => r.status === 'SUBMITTED').length;
    const closedNow = isUniformRegPeriodClosedClient(p);
    return `
    <div class="bg-white p-3 rounded border">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div class="font-bold text-teal-800 text-sm">${escapeHtml(p.name)}</div>
          <div class="mt-0.5">${uniformRegPeriodStatusBadge(p)}</div>
          <div class="text-[11px] text-gray-500 mt-0.5">${regsOfPeriod.length} siêu thị đã đăng ký${p.note ? ` — ${escapeHtml(p.note)}` : ''}</div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          ${!closedNow ? `<button type="button" data-op="closeUniformRegPeriodAction" data-arg0="${p.id}" class="bg-slate-600 text-white px-3 py-1 rounded text-xs font-bold hover:bg-slate-700">🔒 Đóng Sớm</button>` : ''}
          ${closedNow && submittedCount > 0 ? `<span class="text-xs text-indigo-700 font-semibold">⚖️ Chọn kỳ này ở "Đối Soát & Điều Chỉnh" để xử lý ${submittedCount} đăng ký</span>` : ''}
          ${currentUser.perms?.admin ? `<button type="button" data-op="deleteUniformRegPeriodAction" data-arg0="${p.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xóa</button>` : ''}
        </div>
      </div>
    </div>
  `; }).join('');
}
function closeUniformRegPeriodAction(id) {
  showConfirmModal({
    title: 'Đóng Kỳ Đăng Ký Sớm',
    bodyHTML: 'Đóng kỳ đăng ký này ngay? Siêu thị sẽ không đăng ký/sửa đăng ký được nữa, và Hành Chính có thể bắt đầu đối soát.',
    confirmLabel: 'Đóng Kỳ',
    onConfirm: async () => {
      let result;
      try { result = await callRecordAction('uniformRegPeriods', id, 'close', {}); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformRegPeriods.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformRegPeriods[idx] = result.item;
      alert('✅ Đã đóng kỳ đăng ký!');
      renderUniformRegPeriodsList();
      renderUniformRegisterPeriodOptions();
      renderUniformReconcilePeriodOptions();
    }
  });
}
function deleteUniformRegPeriodAction(id) {
  const p = (DB.uniformRegPeriods || []).find(x => x.id === id);
  if (!p) return;
  deleteRecordAdminOnly('uniformRegPeriods', id, `kỳ đăng ký ${p.name}`, () => {
    DB.uniformRegPeriods = DB.uniformRegPeriods.filter(x => x.id !== id);
    renderUniformRegPeriodsList();
    renderUniformRegisterPeriodOptions();
    renderUniformReconcilePeriodOptions();
  });
}

// ============ C) Siêu Thị Đăng Ký (uniformRegister / uniformStoreManage) ============
let uniformRegisterDraft = {}; // "name|||size" -> qty, đang soạn cho kỳ hiện chọn

function renderUniformRegisterPeriodOptions() {
  const sel = document.getElementById('uniformRegisterPeriodSelect');
  if (!sel) return;
  const prev = sel.value;
  const openPeriods = (DB.uniformRegPeriods || []).filter(p => !isUniformRegPeriodClosedClient(p));
  sel.innerHTML = '<option value="">-- Chọn kỳ --</option>' +
    openPeriods.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${p.regDeadline ? ` (hạn ${escapeHtml(formatDateVN(p.regDeadline))})` : ''}</option>`).join('');
  if (openPeriods.some(p => String(p.id) === prev)) sel.value = prev;
  renderUniformRegisterForm();
}
function renderUniformRegisterForm() {
  const body = document.getElementById('uniformRegisterFormBody');
  const sel = document.getElementById('uniformRegisterPeriodSelect');
  if (!body || !sel) return;
  const periodId = Number(sel.value);
  if (!periodId) { body.innerHTML = ''; return; }
  const period = (DB.uniformRegPeriods || []).find(p => p.id === periodId);
  if (!period) { body.innerHTML = ''; return; }
  const existing = (DB.uniformRegistrations || []).find(r => r.periodId === periodId && r.dept === currentUser.dept);
  if (existing && existing.status !== 'SUBMITTED') {
    body.innerHTML = `<div class="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3 rounded">Siêu thị bạn đã được xác nhận cấp phát/nhận hàng cho kỳ này — không sửa lại đăng ký được nữa. <button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${existing.id}" class="underline font-bold">🖨️ Xem Phiếu</button></div>`;
    return;
  }
  const isEdit = !!existing;
  uniformRegisterDraft = {};
  for (const it of (period.catalogItems || [])) uniformRegisterDraft[`${it.name}|||${it.size}`] = 0;
  if (existing) for (const it of (existing.items || [])) uniformRegisterDraft[`${it.name}|||${it.size}`] = it.qty;
  body.innerHTML = `
    <table class="w-full border-collapse text-xs bg-white">
      <thead><tr class="bg-gray-100 text-left"><th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5">Size</th><th class="border p-1.5 w-28">Số Lượng</th></tr></thead>
      <tbody>
        ${(period.catalogItems || []).map(it => {
          const key = `${it.name}|||${it.size}`;
          return `<tr><td class="border p-1.5">${escapeHtml(it.name)}</td><td class="border p-1.5">${escapeHtml(it.size)}</td>
            <td class="border p-1.5"><input type="number" min="0" value="${uniformRegisterDraft[key] || 0}" data-op-input="updateUniformRegisterQty" data-arg0="${escapeHtml(key)}" data-arg-value="1" class="w-full border p-1 text-xs"></td></tr>`;
        }).join('')}
      </tbody>
    </table>
    <button type="button" data-op="submitUniformRegistration" data-arg0="${periodId}" class="mt-2 bg-emerald-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">${isEdit ? '💾 Cập Nhật Đăng Ký' : '✅ Gửi Đăng Ký'}</button>
  `;
}
function updateUniformRegisterQty(key, value) {
  uniformRegisterDraft[key] = Math.max(0, Math.floor(Number(value) || 0));
}
async function submitUniformRegistration(periodId) {
  const items = Object.entries(uniformRegisterDraft).filter(([, qty]) => qty > 0).map(([key, qty]) => {
    const sep = key.indexOf('|||');
    return { name: key.slice(0, sep), size: key.slice(sep + 3), qty };
  });
  if (!items.length) return alert('Vui lòng nhập số lượng ít nhất 1 mặt hàng!');
  const existing = (DB.uniformRegistrations || []).find(r => r.periodId === periodId && r.dept === currentUser.dept);
  let result;
  try {
    if (existing && existing.status === 'SUBMITTED') {
      result = await callRecordAction('uniformRegistrations', existing.id, 'update', { items });
    } else {
      result = await callCreateAction('uniformRegistrations', { periodId, items });
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.uniformRegistrations.findIndex(x => x.id === result.item.id);
  if (idx >= 0) DB.uniformRegistrations[idx] = result.item; else DB.uniformRegistrations.push(result.item);
  logSystemAction('UNIFORM', 'SUBMIT_UNIFORM_REGISTRATION', `Đăng ký đồng phục kỳ [${result.item.periodName}]`, 'SUCCESS', result.item.periodName);
  alert('✅ Đã gửi đăng ký đồng phục!');
  renderUniformRegisterForm();
  renderUniformMyRegistrations();
}
function renderUniformMyRegistrations() {
  const tbody = document.getElementById('uniformMyRegistrationsBody');
  if (!tbody) return;
  const rows = sortByCreatedAtDesc((DB.uniformRegistrations || []).filter(r => r.dept === currentUser.dept));
  tbody.innerHTML = rows.length ? rows.map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-1.5">${escapeHtml(r.periodName || '')}</td>
      <td class="border p-1.5">${uniformItemsSummary(r.items)}</td>
      <td class="border p-1.5">${uniformRegStatusBadge(r.status)}</td>
      <td class="border p-1.5 text-center"><button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline text-xs font-bold">🖨️ Phiếu</button></td>
    </tr>
  `).join('') : `<tr><td colspan="4" class="text-center p-4 text-gray-500 italic">Chưa có đăng ký nào.</td></tr>`;
}

// ============ D) Đối Soát & Điều Chỉnh (Hành Chính — uniformManage) ============
// Thuật toán chia công bằng khi tổng đăng ký (đã điều chỉnh) vượt tồn kho trung tâm còn lại cho 1 dòng
// (mặt hàng,size): ưu tiên chia đều TỐI THIỂU cho MỌI siêu thị đang đăng ký dòng này (floor), phần dư
// chia tiếp theo thứ tự ƯU TIÊN SIÊU THỊ ĐĂNG KÝ NHIỀU HƠN trước (giữ đúng yêu cầu "siêu thị đăng ký
// nhiều sẽ ưu tiên" NHƯNG "đảm bảo các siêu thị đều có sản phẩm" khi kho còn đủ tối thiểu 1 đơn vị/siêu
// thị). Nếu kho CÒN ÍT HƠN số siêu thị đang đăng ký dòng này, chỉ đủ cho ĐÚNG N siêu thị LỚN NHẤT mỗi nơi
// 1 đơn vị, các siêu thị còn lại nhận 0 cho dòng này.
function uniformFairAllocate(requests, available) {
  const entries = Object.entries(requests).filter(([, q]) => q > 0);
  const n = entries.length;
  if (!n || available <= 0) return Object.fromEntries(entries.map(([s]) => [s, 0]));
  if (available >= n) {
    const floor = Math.floor(available / n);
    const result = {};
    let used = 0;
    for (const [s, q] of entries) { result[s] = Math.min(floor, q); used += result[s]; }
    let leftover = available - used;
    const needMore = entries.filter(([s, q]) => result[s] < q).sort((a, b) => b[1] - a[1]);
    for (const [s, q] of needMore) {
      if (leftover <= 0) break;
      const extra = Math.min(leftover, q - result[s]);
      result[s] += extra; leftover -= extra;
    }
    return result;
  }
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  const result = {};
  for (const [s] of entries) result[s] = 0;
  for (let i = 0; i < available; i++) result[sorted[i][0]] = 1;
  return result;
}

let uniformReconcileDraft = {}; // { __periodId, [dept]: [{name,size,qty}] } — bản điều chỉnh ĐANG SOẠN
let uniformReconcileOriginal = {}; // { [dept]: { "name|||size": qtyGốc } } — chặn không cho tăng vượt gốc
// uniformReconcileSelectedDepts (12/2026, theo yêu cầu "phân bổ từng siêu thị hoặc toàn siêu thị, siêu
// thị thiếu hàng để đợt sau") — Set tên siêu thị ĐANG ĐƯỢC CHỌN để xác nhận cấp phát lượt này; mặc định
// TẤT CẢ siêu thị của kỳ đều được chọn sẵn (giữ nguyên trải nghiệm cũ "xác nhận hết 1 lượt" làm mặc
// định) — bỏ tick siêu thị nào thì siêu thị đó giữ nguyên SUBMITTED, tự hiện lại ở đợt đối soát sau.
let uniformReconcileSelectedDepts = new Set();

function renderUniformReconcilePeriodOptions() {
  const sel = document.getElementById('uniformReconcilePeriodSelect');
  if (!sel) return;
  const prev = sel.value;
  const candidates = (DB.uniformRegPeriods || []).filter(p =>
    isUniformRegPeriodClosedClient(p) && (DB.uniformRegistrations || []).some(r => r.periodId === p.id && r.status === 'SUBMITTED'));
  sel.innerHTML = '<option value="">-- Chọn kỳ --</option>' +
    candidates.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  if (candidates.some(p => String(p.id) === prev)) sel.value = prev;
  renderUniformReconcile();
}
function renderUniformReconcile() {
  const body = document.getElementById('uniformReconcileBody');
  const sel = document.getElementById('uniformReconcilePeriodSelect');
  if (!body || !sel) return;
  const periodId = Number(sel.value);
  if (!periodId) { body.innerHTML = ''; uniformReconcileDraft = {}; return; }
  const period = (DB.uniformRegPeriods || []).find(p => p.id === periodId);
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === periodId && r.status === 'SUBMITTED');
  if (!period || !regs.length) {
    body.innerHTML = `<div class="text-gray-500 italic text-xs bg-white p-3 rounded border">Không còn đăng ký nào đang chờ xác nhận cấp phát cho kỳ này.</div>`;
    uniformReconcileDraft = {};
    return;
  }
  if (uniformReconcileDraft.__periodId !== periodId) {
    uniformReconcileDraft = { __periodId: periodId };
    uniformReconcileOriginal = {};
    uniformReconcileSelectedDepts = new Set(regs.map(r => r.dept)); // mặc định chọn hết (giữ UX cũ)
    for (const r of regs) {
      uniformReconcileDraft[r.dept] = (r.adjustedItems || []).map(it => ({ ...it }));
      uniformReconcileOriginal[r.dept] = {};
      for (const it of (r.items || [])) uniformReconcileOriginal[r.dept][`${it.name}|||${it.size}`] = it.qty;
    }
  } else {
    // Kỳ không đổi nhưng danh sách siêu thị còn SUBMITTED có thể đã thu hẹp (sau 1 đợt xác nhận trước
    // đó) — bỏ các dept không còn trong `regs` khỏi tập đã chọn, tránh gửi tên siêu thị "ma" lên server.
    for (const d of [...uniformReconcileSelectedDepts]) if (!regs.some(r => r.dept === d)) uniformReconcileSelectedDepts.delete(d);
  }
  const central = computeUniformCentralStockClient();
  const lines = period.catalogItems || [];
  const depts = regs.map(r => r.dept);
  const rowsHtml = lines.map(line => {
    const key = `${line.name}|||${line.size}`;
    const available = Math.max(0, central.get(key)?.available ?? 0);
    let total = 0;
    const cells = depts.map(dept => {
      const draftItems = uniformReconcileDraft[dept] || [];
      const found = draftItems.find(it => it.name === line.name && it.size === line.size);
      const qty = found ? found.qty : 0;
      total += qty;
      const orig = uniformReconcileOriginal[dept]?.[key] || 0;
      return `<td class="border p-1">
        <input type="number" min="0" max="${orig}" value="${qty}" data-op-input="updateUniformReconcileQty" data-arg0="${escapeHtml(dept)}" data-arg1="${escapeHtml(key)}" data-arg-value="2" class="w-16 border p-1 text-xs">
        ${orig !== qty ? `<div class="text-[10px] text-amber-600">gốc: ${orig}</div>` : ''}
      </td>`;
    }).join('');
    const short = total > available;
    return `<tr class="${short ? 'bg-amber-50' : ''}">
      <td class="border p-1.5">${escapeHtml(line.name)}</td>
      <td class="border p-1.5">${escapeHtml(line.size)}</td>
      ${cells}
      <td class="border p-1.5 text-right font-bold">${total}</td>
      <td class="border p-1.5 text-right">${available}</td>
      <td class="border p-1.5 text-center">${short ? `<span class="text-amber-700 font-bold text-[11px]">⚠️ Thiếu ${total - available}</span>` : `<span class="text-green-700 text-[11px]">✓ Đủ</span>`}</td>
    </tr>`;
  }).join('');
  const selectedCount = depts.filter(d => uniformReconcileSelectedDepts.has(d)).length;
  const confirmLabel = selectedCount === depts.length
    ? '✅ Xác Nhận Cấp Phát (Tất Cả Siêu Thị)'
    : `✅ Xác Nhận Cấp Phát (${selectedCount}/${depts.length} siêu thị đã chọn)`;
  body.innerHTML = `
    <div class="flex items-center gap-2 flex-wrap bg-white p-3 rounded border">
      <button type="button" data-op="checkUniformReconcileWarehouse" class="bg-amber-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-700">🔍 Kiểm Tra Kho</button>
      <button type="button" data-op="autoUniformReconcileAdjust" class="bg-teal-700 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-teal-800">⚖️ Tự Động Điều Chỉnh</button>
      <button type="button" data-op="resetUniformReconcileAdjust" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300">↺ Khôi Phục Số Đăng Ký Gốc</button>
    </div>
    <div id="uniformReconcileCheckResult"></div>
    <!-- Chọn siêu thị xác nhận cấp phát lượt này (12/2026, theo yêu cầu "phân bổ từng siêu thị hoặc
         toàn siêu thị, siêu thị thiếu hàng để đợt sau") — mặc định chọn hết, bỏ tick siêu thị nào thì
         siêu thị đó giữ nguyên SUBMITTED, không bị xác nhận cấp phát lượt này. -->
    <div class="bg-white p-3 rounded border flex items-center gap-2 flex-wrap text-xs">
      <span class="font-semibold text-gray-600">Siêu thị xác nhận lượt này:</span>
      <button type="button" data-op="selectAllUniformReconcileDepts" class="text-teal-700 hover:underline font-bold">☑️ Chọn Tất Cả</button>
      <button type="button" data-op="deselectAllUniformReconcileDepts" class="text-gray-600 hover:underline font-bold">⬜ Bỏ Chọn Tất Cả</button>
    </div>
    <div class="overflow-x-auto bg-white rounded border">
      <table class="w-full border-collapse text-xs">
        <thead><tr class="bg-gray-100 text-left">
          <th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5">Size</th>
          ${depts.map(d => `<th class="border p-1.5"><label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" ${uniformReconcileSelectedDepts.has(d) ? 'checked' : ''} data-op-change="toggleUniformReconcileDeptSelect" data-arg0="${escapeHtml(d)}"> ${escapeHtml(d)}</label></th>`).join('')}
          <th class="border p-1.5 text-right">Tổng</th><th class="border p-1.5 text-right">Kho Còn</th><th class="border p-1.5">Trạng Thái</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="bg-white p-3 rounded border">
      <button type="button" data-op="confirmUniformReconcileAllocation" data-arg0="${periodId}" ${selectedCount ? '' : 'disabled'} class="bg-emerald-600 text-white px-4 py-2 rounded text-sm font-bold hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed">${confirmLabel}</button>
      ${selectedCount ? '' : '<div class="text-[11px] text-gray-500 mt-1">Chọn ít nhất 1 siêu thị để xác nhận cấp phát.</div>'}
    </div>
  `;
}
function toggleUniformReconcileDeptSelect(dept) {
  if (uniformReconcileSelectedDepts.has(dept)) uniformReconcileSelectedDepts.delete(dept);
  else uniformReconcileSelectedDepts.add(dept);
  renderUniformReconcile();
}
function selectAllUniformReconcileDepts() {
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === uniformReconcileDraft.__periodId && r.status === 'SUBMITTED');
  uniformReconcileSelectedDepts = new Set(regs.map(r => r.dept));
  renderUniformReconcile();
}
function deselectAllUniformReconcileDepts() {
  uniformReconcileSelectedDepts = new Set();
  renderUniformReconcile();
}
function updateUniformReconcileQty(dept, key, value) {
  const sep = key.indexOf('|||');
  const name = key.slice(0, sep), size = key.slice(sep + 3);
  const orig = uniformReconcileOriginal[dept]?.[key] || 0;
  let qty = Math.max(0, Math.floor(Number(value) || 0));
  if (qty > orig) qty = orig; // không cho tăng vượt số đăng ký gốc (server cũng tự chặn)
  const items = uniformReconcileDraft[dept] || (uniformReconcileDraft[dept] = []);
  const found = items.find(it => it.name === name && it.size === size);
  if (found) found.qty = qty; else items.push({ name, size, qty });
  renderUniformReconcile();
}
function checkUniformReconcileWarehouse() {
  const periodId = uniformReconcileDraft.__periodId;
  const period = (DB.uniformRegPeriods || []).find(p => p.id === periodId);
  if (!period) return;
  const central = computeUniformCentralStockClient();
  const shortages = [];
  for (const line of (period.catalogItems || [])) {
    const key = `${line.name}|||${line.size}`;
    const available = Math.max(0, central.get(key)?.available ?? 0);
    let total = 0;
    for (const dept of Object.keys(uniformReconcileDraft)) {
      if (dept === '__periodId') continue;
      const found = (uniformReconcileDraft[dept] || []).find(it => it.name === line.name && it.size === line.size);
      if (found) total += found.qty;
    }
    if (total > available) shortages.push({ name: line.name, size: line.size, demand: total, available });
  }
  const box = document.getElementById('uniformReconcileCheckResult');
  if (!box) return;
  box.innerHTML = shortages.length
    ? `<div class="bg-amber-50 border border-amber-300 text-amber-800 text-xs p-2 rounded mt-2">⚠️ ${shortages.length} dòng còn thiếu hàng: ${shortages.map(s => `"${escapeHtml(s.name)}" (${escapeHtml(s.size)}): cần ${s.demand}, còn ${s.available}`).join('; ')}</div>`
    : `<div class="bg-green-50 border border-green-300 text-green-800 text-xs p-2 rounded mt-2">✅ Mọi mặt hàng đều đủ tồn kho so với tổng đăng ký — có thể Xác Nhận Cấp Phát ngay.</div>`;
}
function autoUniformReconcileAdjust() {
  const periodId = uniformReconcileDraft.__periodId;
  const period = (DB.uniformRegPeriods || []).find(p => p.id === periodId);
  if (!period) return;
  const central = computeUniformCentralStockClient();
  for (const line of (period.catalogItems || [])) {
    const key = `${line.name}|||${line.size}`;
    const available = Math.max(0, central.get(key)?.available ?? 0);
    const requests = {};
    for (const dept of Object.keys(uniformReconcileDraft)) {
      if (dept === '__periodId') continue;
      const found = (uniformReconcileDraft[dept] || []).find(it => it.name === line.name && it.size === line.size);
      requests[dept] = found ? found.qty : 0;
    }
    const total = Object.values(requests).reduce((a, b) => a + b, 0);
    if (total <= available) continue;
    const fair = uniformFairAllocate(requests, available);
    for (const dept of Object.keys(fair)) {
      const items = uniformReconcileDraft[dept] || (uniformReconcileDraft[dept] = []);
      const found = items.find(it => it.name === line.name && it.size === line.size);
      if (found) found.qty = fair[dept]; else items.push({ name: line.name, size: line.size, qty: fair[dept] });
    }
  }
  renderUniformReconcile();
  checkUniformReconcileWarehouse();
}
function resetUniformReconcileAdjust() {
  const periodId = uniformReconcileDraft.__periodId;
  if (!periodId) return;
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === periodId && r.status === 'SUBMITTED');
  uniformReconcileDraft = { __periodId: periodId };
  for (const r of regs) uniformReconcileDraft[r.dept] = (r.items || []).map(it => ({ ...it }));
  renderUniformReconcile();
  const box = document.getElementById('uniformReconcileCheckResult');
  if (box) box.innerHTML = '';
}
async function confirmUniformReconcileAllocation(periodId) {
  // Lưu điều chỉnh đang soạn (kể cả khi chỉ sửa tay, chưa bấm Tự Động Điều Chỉnh) TRƯỚC khi xác nhận, để
  // server xác nhận ĐÚNG số đang hiện trên màn hình.
  const adjustments = {};
  for (const dept of Object.keys(uniformReconcileDraft)) {
    if (dept === '__periodId') continue;
    adjustments[dept] = uniformReconcileDraft[dept];
  }
  try {
    await callRecordAction('uniformRegPeriods', periodId, 'save-adjustments', { adjustments });
  } catch (err) { return alert(`⛔ Lỗi khi lưu điều chỉnh: ${err.message}`); }
  const allDepts = Object.keys(adjustments);
  const selectedDepts = allDepts.filter(d => uniformReconcileSelectedDepts.has(d));
  if (!selectedDepts.length) return alert('⛔ Vui lòng chọn ít nhất 1 siêu thị để xác nhận cấp phát.');
  const isPartial = selectedDepts.length < allDepts.length;
  showConfirmModal({
    title: 'Xác Nhận Cấp Phát',
    bodyHTML: isPartial
      ? `Xác nhận cấp phát theo đúng số lượng đang hiển thị cho <b>${selectedDepts.length}/${allDepts.length} siêu thị đã chọn</b>? Tồn kho trung tâm sẽ bị trừ ngay cho các siêu thị này, siêu thị sẽ thấy phần của mình để xác nhận nhận hàng. ${allDepts.length - selectedDepts.length} siêu thị chưa chọn vẫn giữ nguyên "Chờ đối soát" để xác nhận cấp phát ở đợt sau.`
      : 'Xác nhận cấp phát theo đúng số lượng đang hiển thị cho TẤT CẢ siêu thị của kỳ này? Tồn kho trung tâm sẽ bị trừ ngay, các siêu thị sẽ thấy phần của mình để xác nhận nhận hàng.',
    confirmLabel: 'Xác Nhận Cấp Phát',
    onConfirm: async () => {
      let result;
      try { result = await callRecordAction('uniformRegPeriods', periodId, 'confirm-allocation', { depts: selectedDepts }); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const pIdx = DB.uniformRegPeriods.findIndex(x => x.id === periodId);
      if (pIdx !== -1) DB.uniformRegPeriods[pIdx] = result.period;
      for (const reg of (result.registrations || [])) {
        const rIdx = DB.uniformRegistrations.findIndex(x => x.id === reg.id);
        if (rIdx >= 0) DB.uniformRegistrations[rIdx] = reg;
      }
      logSystemAction('UNIFORM', 'CONFIRM_UNIFORM_REG_ALLOCATION', `Xác nhận cấp phát kỳ đăng ký [${result.period.name}] (${selectedDepts.length}/${allDepts.length} siêu thị)`, 'SUCCESS', result.period.name);
      alert(isPartial ? '✅ Đã xác nhận cấp phát cho các siêu thị đã chọn! Siêu thị chưa chọn sẽ xác nhận ở đợt sau.' : '✅ Đã xác nhận cấp phát! Các siêu thị có thể xác nhận nhận hàng.');
      uniformReconcileDraft = {};
      uniformReconcileSelectedDepts = new Set();
      renderUniformReconcilePeriodOptions();
    }
  });
}

// ============ E) Phân Bổ Của Siêu Thị Tôi — Xác Nhận Nhận (uniformStoreManage) ============
function renderUniformReceiveQueue() {
  const wrap = document.getElementById('uniformReceiveListWrap');
  const noNote = document.getElementById('uniformNoReceivePendingNote');
  if (!wrap) return;
  const rows = (DB.uniformRegistrations || []).filter(r => r.dept === currentUser.dept && (r.status === 'ALLOCATED' || r.status === 'RECEIVED'));
  if (noNote) noNote.classList.toggle('hidden', rows.length > 0);
  wrap.innerHTML = sortByCreatedAtDesc(rows).map(r => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div>
        <div class="font-bold text-amber-900 text-xs">${escapeHtml(r.periodName || '')}</div>
        <div class="text-[11px] text-gray-600">${uniformItemsSummary(r.adjustedItems)}</div>
        <div class="mt-0.5">${uniformRegStatusBadge(r.status)}</div>
      </div>
      <div class="flex items-center gap-2">
        ${r.status === 'ALLOCATED' ? `<button type="button" data-op="receiveUniformRegistrationAction" data-arg0="${r.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-700">✅ Xác Nhận Đã Nhận</button>` : ''}
        <button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline text-xs font-bold">🖨️ Phiếu</button>
      </div>
    </div>
  `).join('');
}
function receiveUniformRegistrationAction(id) {
  showConfirmModal({
    title: 'Xác Nhận Nhận Đồng Phục',
    bodyHTML: 'Xác nhận siêu thị bạn đã nhận đủ số lượng đồng phục theo đợt phân bổ này? Sau khi xác nhận, số lượng sẽ được tính vào tồn kho siêu thị để cấp cho nhân viên.',
    confirmLabel: 'Xác Nhận',
    onConfirm: async () => {
      let result;
      try { result = await callRecordAction('uniformRegistrations', id, 'receive', {}); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const idx = DB.uniformRegistrations.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformRegistrations[idx] = result.item;
      if (result.shadowPeriod) {
        const pIdx = DB.uniformPeriods.findIndex(x => x.id === result.shadowPeriod.id);
        if (pIdx >= 0) DB.uniformPeriods[pIdx] = result.shadowPeriod; else DB.uniformPeriods.push(result.shadowPeriod);
      }
      logSystemAction('UNIFORM', 'RECEIVE_UNIFORM_REGISTRATION', `Xác nhận nhận đồng phục kỳ [${result.item.periodName}]`, 'SUCCESS', result.item.periodName);
      alert('✅ Đã xác nhận nhận hàng! Tồn kho siêu thị bạn đã cập nhật.');
      renderUniformReceiveQueue();
      renderUniformMyRegistrations();
      renderUniformStock();
      renderUniformIssueItems();
    }
  });
}

// ============ F) Phiếu In — Đăng Ký/Cấp Phát/Nhận Hàng (dùng khung .approval-slip dùng chung) ============
function buildUniformRegistrationSlipHTML(registration) {
  const stageHTML = (label, done, who, when) => `
    <div class="as-sign-col">
      <span class="as-sign-role">${escapeHtml(label)}</span>
      ${done ? `<span class="as-sign-stamp">ĐÃ XỬ LÝ</span><div class="as-sign-name">${escapeHtml(who || '')}</div><div class="as-sign-time">${escapeHtml(when || '')}</div>` : `<div class="as-sign-time text-gray-400">⏳ Chưa tới bước này</div>`}
    </div>
  `;
  const signatureColumnsHTML = [
    stageHTML('② Hành Chính Xác Nhận Cấp Phát', registration.status !== 'SUBMITTED', registration.allocatedByName, registration.allocatedAt),
    stageHTML('③ Siêu Thị Xác Nhận Nhận', registration.status === 'RECEIVED', registration.receivedByName, registration.receivedAt)
  ].join('');
  const statusLabel = registration.status === 'RECEIVED' ? 'Đã nhận hàng' : (registration.status === 'ALLOCATED' ? 'Đã xác nhận cấp phát, chờ siêu thị nhận' : 'Chờ xác nhận cấp phát');
  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Kỳ đăng ký:</td><td>${escapeHtml(registration.periodName || '')}</td></tr>
      <tr><td class="as-label">Siêu thị:</td><td>${escapeHtml(registration.dept)}</td></tr>
      <tr><td class="as-label">Trạng thái:</td><td>${escapeHtml(statusLabel)}</td></tr>
    </table>
    <div class="as-section-title">① Số Lượng Siêu Thị Đăng Ký — Đã Cấp Phát</div>
    <table class="as-items-table">
      <thead><tr><th>Mặt hàng</th><th>Size</th><th>SL Đăng Ký</th><th>SL Cấp Phát</th></tr></thead>
      <tbody>
        ${(registration.items || []).map(it => {
          const adj = (registration.adjustedItems || []).find(a => a.name === it.name && a.size === it.size);
          return `<tr><td>${escapeHtml(it.name)}</td><td class="as-items-center">${escapeHtml(it.size)}</td><td class="as-items-center">${it.qty}</td><td class="as-items-center">${adj ? adj.qty : '—'}</td></tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
  return buildApprovalSlipShellHTML({
    formCode: 'Đồng Phục — Đăng Ký & Phân Bổ',
    title: 'Phiếu Đăng Ký — Cấp Phát — Nhận Đồng Phục',
    approvedNote: registration.status === 'RECEIVED' ? '✅ Đã hoàn tất — siêu thị đã xác nhận nhận hàng' : (registration.status === 'ALLOCATED' ? '📦 Đã cấp phát, chờ siêu thị xác nhận nhận' : '⏳ Đang chờ Hành Chính xác nhận cấp phát'),
    bodyHTML,
    requesterRoleLabel: '① Siêu Thị Đăng Ký',
    requesterName: registration.creatorName,
    requesterUsername: registration.creator,
    requesterTime: `Đăng ký lúc: ${escapeHtml(registration.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập trên Hệ thống Văn phòng điện tử (VPĐT), theo dõi đủ 3 mốc: Đăng ký — Xác nhận cấp phát — Xác nhận nhận hàng.'
  });
}
function canAccessUniformRegistrationSlip(user, r) {
  if (!r) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  return r.dept === user.dept;
}
function viewUniformRegistrationSlip(id) {
  const r = (DB.uniformRegistrations || []).find(x => x.id === id);
  if (!r) return;
  if (!canAccessUniformRegistrationSlip(currentUser, r)) return alert('⛔ Bạn không có quyền xem phiếu này.');
  document.getElementById('viewModalTitle').innerText = `📝 Phiếu Đăng Ký — ${r.periodName || ''}`;
  document.getElementById('viewModalSub').innerText = `Siêu thị: ${r.dept}`;
  document.getElementById('viewModalFooterInfo').innerText = `Trạng thái: ${r.status}`;
  document.getElementById('viewModalContent').innerHTML = buildUniformRegistrationSlipHTML(r);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

// Phiếu Cấp Phát Cho Nhân Viên (uniformIssuances — yêu cầu nghiệp vụ: "cũng tự động tạo ra phiếu để sau
// này có thể in ra lưu") — dùng chung khung .approval-slip, KHÔNG đổi gì logic cấp phát/xác nhận đã có.
function buildUniformIssuanceSlipHTML(issuance) {
  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Siêu thị:</td><td>${escapeHtml(issuance.dept || '')}</td></tr>
      <tr><td class="as-label">Nhân viên nhận:</td><td>${escapeHtml(issuance.employeeName || '')}</td></tr>
      <tr><td class="as-label">Mã phiếu:</td><td>${escapeHtml(issuance.code || `#${issuance.id}`)}</td></tr>
      ${issuance.note ? `<tr><td class="as-label">Ghi chú:</td><td>${escapeHtml(issuance.note)}</td></tr>` : ''}
    </table>
    <div class="as-section-title">Mặt Hàng Cấp Phát</div>
    <table class="as-items-table">
      <thead><tr><th>Mặt hàng</th><th>Size</th><th>Số lượng</th></tr></thead>
      <tbody>${(issuance.items || []).map(it => `<tr><td>${escapeHtml(it.name)}</td><td class="as-items-center">${escapeHtml(it.size || '—')}</td><td class="as-items-center">${it.qty}</td></tr>`).join('')}</tbody>
    </table>
  `;
  const signatureColumnsHTML = `
    <div class="as-sign-col">
      <span class="as-sign-role">Nhân Viên Nhận</span>
      ${issuance.ackStatus === 'ACKNOWLEDGED' ? `<span class="as-sign-stamp">ĐÃ XÁC NHẬN</span><div class="as-sign-name">${escapeHtml(issuance.employeeName || '')}</div><div class="as-sign-time">${escapeHtml(issuance.ackAt || '')}</div>` : `<div class="as-sign-time text-gray-400">⏳ Chưa xác nhận</div>`}
    </div>
  `;
  return buildApprovalSlipShellHTML({
    formCode: 'Đồng Phục — Cấp Phát Nhân Viên',
    title: 'Phiếu Cấp Phát Đồng Phục Cho Nhân Viên',
    approvedNote: issuance.ackStatus === 'ACKNOWLEDGED' ? '✅ Nhân viên đã xác nhận đã nhận' : '⏳ Đang chờ nhân viên xác nhận',
    bodyHTML,
    requesterRoleLabel: 'Người Cấp Phát',
    requesterName: issuance.creatorName,
    requesterUsername: issuance.creator,
    requesterTime: `Cấp phát lúc: ${escapeHtml(issuance.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập trên Hệ thống Văn phòng điện tử (VPĐT) — lưu lại khi cần đối chiếu sau này.'
  });
}
function canAccessUniformIssuanceSlip(user, issuance) {
  if (!issuance) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  if (issuance.employeeUsername === user.username) return true;
  return !!(user.perms?.uniformStoreManage && issuance.dept === user.dept);
}
function viewUniformIssuanceSlip(id) {
  const issuance = (DB.uniformIssuances || []).find(x => x.id === id);
  if (!issuance) return;
  if (!canAccessUniformIssuanceSlip(currentUser, issuance)) return alert('⛔ Bạn không có quyền xem phiếu này.');
  document.getElementById('viewModalTitle').innerText = `👤 Phiếu Cấp Phát — ${issuance.employeeName || ''}`;
  document.getElementById('viewModalSub').innerText = `Siêu thị: ${issuance.dept || ''}`;
  document.getElementById('viewModalFooterInfo').innerText = issuance.ackStatus === 'ACKNOWLEDGED' ? 'Đã xác nhận' : 'Chờ xác nhận';
  document.getElementById('viewModalContent').innerHTML = buildUniformIssuanceSlipHTML(issuance);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

// Phiếu Thu Hồi Đồng Phục Từ Nhân Viên (12/2026, theo yêu cầu người dùng "làm thêm Phiếu Thu Hồi Đồng
// Phục Từ Nhân Viên") — CHỈ áp dụng bản ghi uniformStockAdjustments source='EMPLOYEE' (thu hồi từ 1
// người cụ thể); source='STOCK' (báo Hỏng/Hủy thẳng từ kho) không liên quan nhân viên nào nên KHÔNG có
// phiếu này — mirror ĐÚNG khuôn buildUniformIssuanceSlipHTML() ngay trên.
function buildUniformStockAdjustmentSlipHTML(adj) {
  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Siêu thị:</td><td>${escapeHtml(adj.dept || '')}</td></tr>
      <tr><td class="as-label">Nhân viên bị thu hồi:</td><td>${escapeHtml(adj.employeeName || '')}</td></tr>
      <tr><td class="as-label">Kết quả:</td><td>${uniformAdjOutcomeLabel(adj.outcome)}</td></tr>
      <tr><td class="as-label">Lý do:</td><td>${escapeHtml(adj.reason || '')}</td></tr>
    </table>
    <div class="as-section-title">Mặt Hàng Thu Hồi</div>
    <table class="as-items-table">
      <thead><tr><th>Mặt hàng</th><th>Size</th><th>Số lượng</th></tr></thead>
      <tbody><tr><td>${escapeHtml(adj.itemName)}</td><td class="as-items-center">${escapeHtml(adj.size || '—')}</td><td class="as-items-center">${adj.qty}</td></tr></tbody>
    </table>
  `;
  const signatureColumnsHTML = `
    <div class="as-sign-col">
      <span class="as-sign-role">Nhân Viên Trả Lại</span>
      ${adj.ackStatus === 'ACKNOWLEDGED' ? `<span class="as-sign-stamp">ĐÃ XÁC NHẬN</span><div class="as-sign-name">${escapeHtml(adj.employeeName || '')}</div><div class="as-sign-time">${escapeHtml(adj.ackAt || '')}</div>` : `<div class="as-sign-time text-gray-400">⏳ Chưa xác nhận</div>`}
    </div>
  `;
  return buildApprovalSlipShellHTML({
    formCode: 'Đồng Phục — Thu Hồi Từ Nhân Viên',
    title: 'Phiếu Thu Hồi Đồng Phục Từ Nhân Viên',
    approvedNote: adj.ackStatus === 'ACKNOWLEDGED' ? '✅ Nhân viên đã xác nhận đã trả' : '⏳ Đang chờ nhân viên xác nhận',
    bodyHTML,
    requesterRoleLabel: 'Người Thực Hiện Thu Hồi',
    requesterName: adj.creatorName,
    requesterUsername: adj.creator,
    requesterTime: `Thu hồi lúc: ${escapeHtml(adj.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập trên Hệ thống Văn phòng điện tử (VPĐT) — lưu lại khi cần đối chiếu sau này.'
  });
}
function canAccessUniformStockAdjustmentSlip(user, adj) {
  if (!adj || adj.source !== 'EMPLOYEE') return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  if (adj.employeeUsername === user.username) return true;
  return !!(user.perms?.uniformStoreManage && adj.dept === user.dept);
}
function viewUniformStockAdjustmentSlip(id) {
  const adj = (DB.uniformStockAdjustments || []).find(x => x.id === id);
  if (!adj) return;
  if (!canAccessUniformStockAdjustmentSlip(currentUser, adj)) return alert('⛔ Bạn không có quyền xem phiếu này.');
  document.getElementById('viewModalTitle').innerText = `↩️ Phiếu Thu Hồi — ${adj.employeeName || ''}`;
  document.getElementById('viewModalSub').innerText = `Siêu thị: ${adj.dept || ''}`;
  document.getElementById('viewModalFooterInfo').innerText = adj.ackStatus === 'ACKNOWLEDGED' ? 'Đã xác nhận' : 'Chờ xác nhận';
  document.getElementById('viewModalContent').innerHTML = buildUniformStockAdjustmentSlipHTML(adj);
  document.getElementById('viewDocModal').classList.remove('hidden');
}
