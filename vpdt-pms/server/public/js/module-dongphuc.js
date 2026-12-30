// ==========================================
// ĐỒNG PHỤC — module con Hành Chính: siêu thị đăng ký theo kỳ, Hành Chính (uniformManage) đối soát kho
// trung tâm và cấp phát; Giám Đốc Siêu Thị (uniformStoreManage) xác nhận đã nhận rồi cấp cho nhân viên.
// "Kho" KHÔNG lưu thành bảng riêng — luôn tính động từ allocations đã CONFIRMED trừ đi uniformIssuances
// (xem computeUniformStock() ở lib/recordActions.js, hàm computeUniformStockClient() dưới đây là bản
// mirror phía client để hiển thị tức thời không cần gọi lại server).
// ==========================================
// null (12/2026, LỖI ĐÃ VÁ do agent review độc lập phát hiện khi thêm 'MINE'): trước đây khởi tạo cứng
// = 'STOCK' — không phân biệt được "lần đầu mở module, chưa từng chọn tab" với "người dùng VỪA BẤM
// THẬT vào nút Kho Đồng Phục" (cả 2 đều truyền đúng chuỗi 'STOCK' vào setUniformSubTab()), khiến nhân
// viên thường (canSeeStore/canSeeRegistration đều false nhưng canSeeStock vẫn true) bấm
// nút "📊 Kho Đồng Phục" ở BẤT KỲ lúc nào cũng bị tự động đẩy ngược về 'MINE' — nút chết. Đổi sang
// sentinel `null` (= "chưa từng chọn gì") để setUniformSubTab() tự phân biệt đúng 2 trường hợp.
let activeUniformSubTab = null;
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
// uniformApprove — duyệt/từ chối điều chuyển kho (xem canApproveUniformTransfer() ở lib/recordActions.js).
// uniformManage được GỘP thêm năng lực này (khớp canApproveUniform() server).
function canApproveUniformClient(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformApprove || user?.perms?.uniformManage);
}

// "Xem Quy Trình" của "Gửi Yêu Cầu Điều Chuyển" (tập người duyệt: xem canApproveUniformClient() ở trên/canApproveUniform() server) — Đồng Phục KHÔNG có
// dept-workflow nhiều bước, chỉ 1 cờ quyền phẳng toàn công ty, dùng openSimpleApproverPreviewModal().
function previewUniformApprovalWorkflow() {
  openSimpleApproverPreviewModal('🔍 Người Duyệt Đồng Phục', 'Áp dụng chung toàn công ty (điều chuyển kho)',
    getFlatApproverUsernames(['uniformApprove', 'uniformManage']),
    'Chưa có ai được cấp quyền duyệt Đồng Phục — liên hệ Quản trị viên.');
}

// Tab con của 2 tab dài — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.uniform = {
  barId: 'uniformPaneBar', rootId: 'uniformSection', tab: () => activeUniformSubTab,
  panes: {
    REGISTRATION: [['OVERVIEW', '📈 Tổng Quan'], ['STOCKIN', '🏬 Kho Trung Tâm'], ['STOCKLOG', '🧾 Lịch Sử Nhập Kho'], ['PERIOD', '🗓️ Kỳ Đăng Ký'], ['REGISTER', '📝 Đăng Ký'],
      ['RECONCILE', '⚖️ Đối Soát & Phân Bổ'], ['REGLOG', '📜 Lịch Sử Phân Bổ'], ['RECEIVE', '📦 Xác Nhận Nhận Hàng'], ['CATALOG', '📋 Danh Mục']],
    STORE: [['ISSUED', '📋 Lịch Sử Cấp Phát'], ['HOLDING', '🧍 Đang Giữ'], ['RETURNED', '↩️ Hỏng / Thu Hồi'], ['TRANSFER', '🔁 Điều Chuyển']],
    MINE: [['MINE_GOT', '👕 Đã Nhận'], ['MINE_BACK', '↩️ Bị Thu Hồi'], ['MINE_LOST', '🗑️ Hỏng / Hủy / Mất']]
  },
  onShow: { OVERVIEW: () => renderUniformDashboard(), REGLOG: () => renderUniformRegLog() },
  pending: () => {
    const regs = DB.uniformRegistrations || [], periods = DB.uniformRegPeriods || [], transfers = DB.uniformTransfers || [];
    const isMine = r => r.dept === currentUser.dept, toAck = r => r.employeeUsername === currentUser.username && r.ackStatus !== 'ACKNOWLEDGED', back = (DB.uniformStockAdjustments || []).filter(x => x.source === 'EMPLOYEE' && toAck(x));
    return {
      MINE_GOT: (DB.uniformIssuances || []).filter(toAck).length, MINE_BACK: back.filter(x => x.outcome === 'TON').length, MINE_LOST: back.filter(x => x.outcome !== 'TON').length, // phiếu chờ chính nhân viên xác nhận
      REGISTER: !(DB.stores || []).includes(currentUser.dept) ? 0 : periods.filter(p => !isUniformRegPeriodClosedClient(p) && !regs.some(r => r.periodId === p.id && isMine(r))).length,
      RECONCILE: periods.filter(p => regs.some(r => r.periodId === p.id && r.status === 'SUBMITTED')).length,
      RECEIVE: regs.filter(r => isMine(r) && isUniformRegistrationAwaitingStock(r)).length,
      TRANSFER: transfers.filter(t => (t.status === 'PENDING_APPROVAL' && t.requestedBy !== currentUser.username && canApproveUniformClient(currentUser))
        || (t.status === 'APPROVED' && canManageUniformStore(currentUser) && canConfirmUniformTransferReceiptClient(currentUser, t))).length
    };
  }
};

function setUniformSubTab(subTab) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi tab con — xem setSystemSubTab().
  const canHc = canManageUniform(currentUser);
  const canStore = canManageUniformStore(currentUser);
  const canApprove = canApproveUniformClient(currentUser);
  // Phase 2: uniformApprove (không kèm uniformManage/uniformStoreManage) vẫn cần vào ĐƯỢC tab "Xác
  // Nhận/Cấp Phát" (duyệt/từ chối điều chuyển kho) — nếu không, người chỉ giữ quyền duyệt sẽ không bao
  // giờ tới được màn duyệt (nút bấm tab này trước đây CHỈ hiện cho canHc/canStore, xem
  // canAccessUniformModule() đã mở quyền vào MODULE nhưng chưa mở quyền vào TAB).
  // Mục 0 (10/2026): AND thêm checkbox uniformStore/uniformStock/uniformDashboard. (Tab "Kỳ Cấp Phát" —
  // checkbox uniformPeriods — đã GỠ HẲN, 12/2026, theo yêu cầu người dùng xoá hẳn tab đó.)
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
  // Tổng Quan nằm ở đầu tab "Đăng Ký & Phân Bổ"; nút tab riêng chỉ còn cho người không vào được tab đó.
  const canSeeDashboardTab = canSeeDashboard && !canSeeRegistration;
  if (subTab === 'DASHBOARD' && canSeeDashboard && canSeeRegistration) subTab = 'REGISTRATION';
  const uniformTabOrder = [['REGISTRATION', canSeeRegistration], ['STORE', canSeeStore], ['MINE', canSeeMine], ['STOCK', canSeeStock], ['DASHBOARD', canSeeDashboardTab]];
  // LỖI ĐÃ VÁ (12/2026, agent review độc lập phát hiện ngay trước khi merge): bản vá trước đó dùng
  // `if (subTab === 'STOCK' && ...) subTab = 'MINE'` để xử lý "lần đầu mở module" — NHƯNG nút bấm thật
  // "📊 Kho Đồng Phục" (btnUniformSubStock) cũng gọi `setUniformSubTab('STOCK')` với ĐÚNG CÙNG 1 chuỗi
  // 'STOCK', không có cách nào phân biệt "đây là giá trị mặc định chưa-từng-chọn" với "người dùng VỪA
  // BẤM THẬT vào tab Kho" — hậu quả: nhân viên thường (canSeeStore/canSeeRegistration đều false, canSeeStock
  // vẫn true) bấm nút "📊 Kho Đồng Phục" ở BẤT KỲ lúc nào cũng bị tự động đẩy ngược về
  // 'MINE' — thành NÚT CHẾT, không bao giờ mở được dù nút vẫn hiện bình thường. Vá ĐÚNG gốc: tách riêng
  // sentinel "chưa từng chọn" (`activeUniformSubTab` khởi tạo = `null`, không còn là chuỗi 'STOCK' thật)
  // khỏi chuỗi 'STOCK' CỤ THỂ — chỉ áp dụng quy tắc ưu tiên 'MINE' khi subTab đang là `null` (lần đầu),
  // còn hễ subTab đã là 1 chuỗi tên tab THẬT (dù 'STOCK' hay bất kỳ tab nào) thì tôn trọng nguyên văn,
  // không tự ý đổi hướng nữa.
  if (subTab == null) subTab = canSeeRegistration ? 'REGISTRATION' : (canSeeStore ? 'STOCK' : 'MINE');
  const curUniformTab = uniformTabOrder.find(([k]) => k === subTab);
  if (!curUniformTab || !curUniformTab[1]) {
    // LỖI ĐÃ VÁ (rà soát v24.74→v24.81, 11/2026, mức Cao — cùng lớp "stuck-fallback" đã vá ở
    // setItSupportSubTab() v24.77): trước đây `|| subTab` GIỮ NGUYÊN tab đang xin mở khi KHÔNG còn
    // sibling nào được phép (các checkbox uniformStore/uniformStock/uniformDashboard đều bị tắt). Đổi về
    // `null` — các nhánh render bên dưới đều so sánh trực tiếp với 1 giá trị cụ thể nên tự động không
    // khớp `null`, không cần thêm guard riêng.
    const fallback = uniformTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeUniformSubTab = subTab;
  const showDashboard = subTab === 'DASHBOARD' || (subTab === 'REGISTRATION' && canSeeDashboard);

  document.getElementById('uniformSubStore').classList.toggle('hidden', subTab !== 'STORE');
  document.getElementById('uniformSubRegistration').classList.toggle('hidden', subTab !== 'REGISTRATION');
  document.getElementById('uniformSubStock').classList.toggle('hidden', subTab !== 'STOCK');
  document.getElementById('uniformSubDashboard').classList.toggle('hidden', !showDashboard);
  document.getElementById('uniformSubMine').classList.toggle('hidden', subTab !== 'MINE');
  // "Danh Mục Đồng Phục" (12/2026) — chỉ còn dùng ở REGISTRATION (tab "Kỳ Cấp Phát" cũ đã GỠ, xem chú
  // thích đầy đủ ở uniformCatalogSharedWrap, uniformSection.html).
  document.getElementById('uniformCatalogSharedWrap').classList.toggle('hidden', subTab !== 'REGISTRATION');

  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-teal-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnUniformSubStore').className = (subTab === 'STORE' ? activeCls : inactiveCls) + (canSeeStore ? '' : ' hidden');
  document.getElementById('btnUniformSubRegistration').className = (subTab === 'REGISTRATION' ? activeCls : inactiveCls) + (canSeeRegistration ? '' : ' hidden');
  document.getElementById('btnUniformSubStock').className = (subTab === 'STOCK' ? activeCls : inactiveCls) + (canSeeStock ? '' : ' hidden');
  document.getElementById('btnUniformSubDashboard').className = (subTab === 'DASHBOARD' ? activeCls : inactiveCls) + (canSeeDashboardTab ? '' : ' hidden');
  document.getElementById('btnUniformSubMine').className = (subTab === 'MINE' ? activeCls : inactiveCls);

  if (subTab === 'REGISTRATION') {
    // "Danh Mục Đồng Phục" (12/2026) — xem chú thích uniformCatalogSharedWrap ở trên.
    renderUniformCatalogList();
    // Tải Mẫu/Xuất/Nhập Excel Danh Mục Đồng Phục (#objectCatalogExcelTools_uniformCatalog, xem
    // OBJECT_CATALOG_EXCEL_CONFIG.uniformCatalog ở core.js) — ẩn/hiện theo quyền trong renderUniformCatalogList().
    initObjectCatalogExcelToolsAll();
  }
  if (subTab === 'STORE') {
    document.getElementById('uniformStoreActions').classList.toggle('hidden', !canStore); // quản lý đồng phục, người duyệt: chỉ xem
    renderUniformIssueEmployeeOptions(); resetUniformIssueForm(); renderUniformIssuancesStoreFilterOptions(); renderUniformIssuancesTable();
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
    document.getElementById('uniformStockLogWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformReconcileWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformRegLogWrap').classList.toggle('hidden', !canHc);
    document.getElementById('uniformSeeAllRegs').classList.toggle('hidden', !canHc); document.getElementById('uniformSeeAllGets').classList.toggle('hidden', !canHc);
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
  if (showDashboard) renderUniformDashboard();
  if (subTab === 'MINE') { renderUniformMineTab(); }
  renderPaneBar('uniform');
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
  document.getElementById('uniformCatalogCount').textContent = `(${catalog.length} mặt hàng)`;
  if (!catalog.length) {
    wrap.innerHTML = `<div class="text-xs text-gray-500 italic bg-white p-3 rounded border">Chưa có mặt hàng nào trong danh mục.</div>`;
    return;
  }
  wrap.innerHTML = `<div class="bg-white rounded border divide-y">${catalog.map(c => `
    <div class="px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
      <div>
        <span class="font-bold text-slate-800 text-xs mr-2">${escapeHtml(c.name)}</span>
        ${(c.sizes || []).map(s => `<span class="inline-block mr-1 px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 text-[11px]">${escapeHtml(s)}${c.codesBySize?.[s] ? ` <span class="text-cyan-700 font-mono">${escapeHtml(c.codesBySize[s])}</span>` : ''}</span>`).join('') || '<span class="text-[11px] text-gray-500">Không có size</span>'}
        ${c.note ? `<div class="text-[11px] text-amber-700 italic mt-0.5">📝 ${escapeHtml(c.note)}</div>` : ''}
      </div>
      ${canEdit ? `<div class="whitespace-nowrap">
        <button type="button" data-op="editUniformCatalogItem" data-arg0="${c.id}" class="text-indigo-600 hover:text-indigo-800 text-xs font-bold mr-2">✏️ Sửa</button>
        <button type="button" data-op="deleteUniformCatalogItem" data-arg0="${c.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xóa</button>
      </div>` : ''}
    </div>
  `).join('')}</div>`;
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
  // Khối danh mục thu gọn sẵn nên phải mở ra thì mới thấy form.
  if (document.getElementById('uniformCatalogCardBody').classList.contains('hidden')) toggleCollapsibleCard('uniformCatalogCardBody', 'btnUniformCatalogCollapse');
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
  if (!confirm(`Xóa mặt hàng "${item.name}" khỏi Danh Mục Đồng Phục? Các kỳ đăng ký đã tạo trước đó vẫn giữ nguyên dữ liệu, chỉ không còn chọn được mặt hàng này cho kỳ mới.`)) return;
  const prevCatalog = (DB.uniformCatalog || []).map(c => ({ ...c, sizes: [...(c.sizes || [])], codesBySize: { ...(c.codesBySize || {}) } }));
  DB.uniformCatalog = (DB.uniformCatalog || []).filter(c => c.id !== id);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('uniformCatalog', { baseline: prevCatalog });
  if (!saved) { DB.uniformCatalog = prevCatalog; renderUniformCatalogList(); return; }
  logSystemAction('UNIFORM', 'DELETE_UNIFORM_CATALOG', `Xóa mặt hàng khỏi Danh Mục Đồng Phục [${item.name}]`, 'SUCCESS', item.name);
  renderUniformCatalogList();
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

function resetUniformIssueForm() {
  document.getElementById('uniformIssueEmployee').value = '';
  document.getElementById('uniformIssueEmployeeUsername').value = '';
  document.getElementById('uniformIssueNote').value = '';
  uniformIssueItems = [{ name: '', size: '', qty: 0 }];
  renderUniformIssueItems();
}

// Thu gọn form "Cấp Đồng Phục Cho Nhân Viên" (pattern chuẩn mhVendorFormWrap/openMhVendorForm,
// module-muahang.js) — wrap MỚI (form này trước đây không có id riêng). openUniformIssueForm() CHỦ Ý gọi
// lại resetUniformIssueForm() để bảng mặt hàng động LUÔN sạch mỗi lần mở lại.
function openUniformIssueForm() {
  closeUniformStoreForms();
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
  alert(`✅ Đã cấp đồng phục cho nhân viên!\nMã phiếu: ${newIssuance.code || ''}`);
  resetUniformIssueForm();
  closeUniformIssueForm();
  renderUniformIssuancesTable();
  // Cấp phát xong -> nhân viên vừa nhận phải hiện NGAY trong bảng "Đang Giữ" và dropdown "Đồng Phục —
  // Size" của "Báo Hỏng/Hủy (Từ Kho)" phải cập nhật lại đúng tồn kho còn lại (trước đây thiếu 2 dòng
  // này, phải chuyển tab qua lại mới thấy đúng dữ liệu).
  renderUniformHoldingsTable();
  renderUniformAdjStockItemOptions();
  renderUniformStock();
  viewUniformIssuanceSlip(newIssuance.id);
}

// Badge trạng thái xác nhận đã nhận (yêu cầu mới) — dùng chung cho bảng lịch sử VÀ bảng đang giữ.
function uniformAckBadgeHTML(item) {
  return item.ackStatus === 'ACKNOWLEDGED'
    ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 whitespace-nowrap">${item.selfConfirmed ? '✅ Giám đốc xác nhận' : '✅ Đã xác nhận'}</span>`
    : `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 whitespace-nowrap">⏳ Chờ xác nhận</span>`;
}

// renderUniformIssuancesStoreFilterOptions() — CÙNG khuôn renderUniformStockStoreFilterOptions() ngay
// trong file này (tab "📦 Kho") — ô lọc CHỈ hiện cho canManageUniform() (server đã cho uniformManage xem
// TOÀN BỘ uniformIssuances mọi siêu thị, xem canViewUniformIssuance()/lib/recordViewScope.js — trước đây
// renderUniformIssuancesTable() bên dưới lại tự hard-code chỉ lọc đúng dept của người đang đăng nhập,
// bỏ phí dữ liệu server đã gửi đủ).
// Danh sách + khớp siêu thị dùng chung cho Tổng Quan và Lịch Sử Cấp Phát. Gõ đúng tên thì chỉ lấy siêu thị đó
// ("Số 1" không kéo theo "Số 10"); gõ dở thì lấy mọi siêu thị khớp.
function uniformStoreOptions() {
  return [...new Set([...(DB.stores || []), ...uniformStockDepts()])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'));
}
// Mọi siêu thị từng có đồng phục, kể cả nơi chỉ nhận qua điều chuyển — dùng khi cộng "tất cả siêu thị".
function uniformStockDepts() {
  return [...new Set([
    ...(DB.uniformPeriods || []).flatMap(p => (p.allocations || []).map(a => a.dept)),
    ...(DB.uniformIssuances || []).map(x => x.dept),
    ...(DB.uniformTransfers || []).flatMap(t => t.status === 'RECEIVED' ? [t.sourceDept, t.targetDept] : [])
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
}
function uniformMatchStores(query, options) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return options;
  const exact = options.filter(d => d.toLowerCase() === q);
  if (exact.length) return exact;
  const plain = (s) => stripVnDiacritics(s).toLowerCase(); // gõ không dấu cũng khớp, như danh sách gợi ý
  return options.filter(d => plain(d).includes(plain(q)));
}
// Tồn kho của siêu thị đang chọn ở ô lọc Lịch Sử Cấp Phát (Hành Chính).
function renderUniformIssuancesStoreStock() {
  const box = document.getElementById('uniformIssuancesStoreStock');
  if (!box) return;
  const q = (document.getElementById('uniformIssuancesStoreFilter')?.value || '').trim();
  box.classList.toggle('hidden', !q || !canManageUniform(currentUser));
  if (box.classList.contains('hidden')) { box.innerHTML = ''; return; }
  const depts = uniformMatchStores(q, uniformStoreOptions());
  if (depts.length !== 1) {
    box.innerHTML = `<p class="text-xs text-gray-600">${depts.length ? `Có ${depts.length} siêu thị khớp. Chọn đúng 1 siêu thị để xem tồn kho.` : 'Không có siêu thị nào khớp.'}</p>`;
    return;
  }
  const rows = [...computeUniformStockClient(depts[0]).values()].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  const n = (v) => v.toLocaleString('vi-VN');
  const sum = (f) => rows.reduce((t, r) => t + f(r), 0);
  box.innerHTML = `<p class="text-sm font-bold text-gray-800">📊 Tồn kho ${escapeHtml(depts[0])}: <span class="text-emerald-700">${n(sum(r => r.stock))}</span></p>` + (rows.length ? `
    <div class="overflow-x-auto"><table class="w-full border-collapse text-xs">
      <thead><tr class="bg-gray-100 text-left"><th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5">Size</th><th class="border p-1.5 text-right">Đã Nhận</th><th class="border p-1.5 text-right">Đã Cấp</th><th class="border p-1.5 text-right">Hỏng/Hủy/Mất</th><th class="border p-1.5 text-right">Tồn Kho</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td class="border p-1.5">${escapeHtml(r.name)}</td><td class="border p-1.5">${escapeHtml(r.size || '—')}</td><td class="border p-1.5 text-right">${n(r.allocated)}</td><td class="border p-1.5 text-right">${n(r.issued)}</td><td class="border p-1.5 text-right">${n(r.hong + r.huy + r.mat)}</td><td class="border p-1.5 text-right font-bold ${r.stock <= 0 ? 'text-red-600' : 'text-green-700'}">${n(r.stock)}</td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="text-xs text-gray-600">Siêu thị này chưa nhận đồng phục nào.</p>');
}
function renderUniformIssuancesStoreFilterOptions() {
  const wrap = document.getElementById('uniformIssuancesStoreFilterWrap');
  const datalist = document.getElementById('uniformIssuancesStoresFilterDatalist');
  if (!wrap || !datalist) return;
  if (!canManageUniform(currentUser)) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  sddSetOptions('uniformIssuancesStoresFilterDatalist', uniformStoreOptions());
}
function renderUniformIssuancesTable() {
  const tbody = document.getElementById('uniformIssuancesTableBody');
  if (!tbody) return;
  renderUniformIssuancesStoreStock();
  const canHc = canManageUniform(currentUser);
  // canHc: mặc định gộp TẤT CẢ siêu thị (theo yêu cầu người dùng), gõ vào ô lọc để thu hẹp còn 1 siêu
  // thị (cách khớp: uniformMatchStores()). KHÔNG có quyền này
  // (chỉ uniformStoreManage/tự xem phiếu của mình) thì GIỮ NGUYÊN hành vi cũ: chỉ đúng siêu thị mình.
  const filterVal = (document.getElementById('uniformIssuancesStoreFilter')?.value || '').trim();
  const matched = new Set(uniformMatchStores(filterVal, uniformStoreOptions()));
  const rows = canHc
    ? (DB.uniformIssuances || []).filter(x => (!filterVal || matched.has(x.dept)) && uniformAckMatch('uniformIssueAck', x))
    : DB.uniformIssuances.filter(x => x.dept === currentUser.dept && uniformAckMatch('uniformIssueAck', x));
  document.getElementById('uniformIssuedPage').innerHTML = buildPaginationBoxHTML('uniformIssued', 'renderUniformIssuancesTable');
  const shown = paginateList('uniformIssued', sortByCreatedAtDesc(rows), 'renderUniformIssuancesTable', 'phiếu');
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">${filterVal || document.getElementById('uniformIssueAck')?.value ? 'Không có phiếu nào khớp bộ lọc.' : 'Chưa có phiếu cấp phát nào.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = shown.map(r => `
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
  if (!currentUser.perms?.admin && r.dept !== currentUser.dept) return ''; // siêu thị khác: máy chủ chỉ cho giám đốc của siêu thị đó xác nhận hộ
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
    wrap.innerHTML = '<p class="text-center text-gray-500 italic p-4">Bạn chưa có đồng phục nào bị thu hồi, hỏng, hủy hoặc mất.</p>';
    return;
  }
  wrap.innerHTML = rows.map(r => `
    <div class="border rounded p-2 bg-gray-50">
      <div class="flex justify-between items-start gap-2">
        <div>
          <div class="font-bold text-gray-800">${uniformAdjItemsHTML(r)}</div>
          ${r.code ? `<div class="text-[11px] font-mono text-gray-600 break-all">${escapeHtml(r.code)}</div>` : ''}
          <div class="text-[11px] text-gray-500">${escapeHtml(r.createdAt || '')} — Thu hồi bởi ${escapeHtml(r.creatorName || '')}</div>
        </div>
        ${uniformAckBadgeHTML(r)}
      </div>
      <div class="mt-1 text-[11px] text-gray-700">${uniformAdjOutcomeLabel(r.outcome)} — ${escapeHtml(r.reason || '')}</div>
      ${r.ackStatus === 'ACKNOWLEDGED'
        ? `<div class="text-[10px] text-emerald-700 mt-1">Đã xác nhận lúc ${escapeHtml(r.ackAt || '')}</div>`
        : `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="mt-2 bg-orange-600 text-white px-3 py-1 rounded text-[11px] font-bold hover:bg-orange-700">✅ ${r.outcome === 'TON' ? 'Xác nhận đã trả' : 'Xác nhận'}</button>`}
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
// depts: Set các siêu thị cần xem, null = tất cả. Cùng một người ở hai siêu thị thì tách hai dòng.
function computeAllEmployeeUniformHoldingsClient(depts) {
  const held = new Map();
  const keyOf = (dept, empUsername, name, size) => `${dept}|||${empUsername}|||${name}|||${size || ''}`;
  const bump = (dept, empUsername, empName, name, size, delta) => {
    const key = keyOf(dept, empUsername, name, size);
    if (!held.has(key)) held.set(key, { dept, employeeUsername: empUsername, employeeName: empName, name, size: size || '', held: 0, issuanceIds: [] });
    held.get(key).held += delta;
  };
  for (const issuance of DB.uniformIssuances) {
    if (depts && !depts.has(issuance.dept)) continue;
    for (const it of (issuance.items || [])) {
      bump(issuance.dept, issuance.employeeUsername, issuance.employeeName, it.name, it.size, it.qty);
      held.get(keyOf(issuance.dept, issuance.employeeUsername, it.name, it.size)).issuanceIds.push(issuance.id);
    }
  }
  for (const adj of (DB.uniformStockAdjustments || [])) {
    if ((depts && !depts.has(adj.dept)) || adj.source !== 'EMPLOYEE') continue;
    for (const it of uniformAdjItems(adj)) bump(adj.dept, adj.employeeUsername, adj.employeeName, it.name, it.size, -it.qty);
  }
  return Array.from(held.values()).filter(r => r.held > 0).sort((a, b) => String(a.dept || '').localeCompare(b.dept || '', 'vi') || String(a.employeeName || '').localeCompare(b.employeeName || '', 'vi'));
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
  uniformHoldingsCache = computeAllEmployeeUniformHoldingsClient(uniformPaneDepts('uniformHoldStore'));
  document.getElementById('uniformHoldPage').innerHTML = buildPaginationBoxHTML('uniformHold', 'renderUniformHoldingsTable');
  const shown = paginateList('uniformHold', uniformHoldingsCache, 'renderUniformHoldingsTable', 'dòng');
  if (!uniformHoldingsCache.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Không có nhân viên nào đang giữ đồng phục.</td></tr>`;
    return;
  }
  tbody.innerHTML = shown.map(h => {
    const idx = uniformHoldingsCache.indexOf(h), mine = h.dept === currentUser.dept && canManageUniformStore(currentUser);
    const ack = uniformHoldingAckSummary(h.issuanceIds);
    const showAckBtn = currentUser.username === h.employeeUsername && ack.pendingIds.length > 0;
    return `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-semibold">${escapeHtml(h.dept || '')}</td>
      <td class="border p-2">${escapeHtml(h.employeeName)}</td>
      <td class="border p-2">${escapeHtml(h.name)}</td>
      <td class="border p-2">${escapeHtml(h.size || '—')}${uniformSkuFor(h.name, h.size) ? ` <span class="text-[10px] text-cyan-700 font-mono">(${escapeHtml(uniformSkuFor(h.name, h.size))})</span>` : ''}</td>
      <td class="border p-2 text-right font-bold">${h.held.toLocaleString('vi-VN')}</td>
      <td class="border p-2 text-center">
        ${ack.html}
        ${showAckBtn ? `<button type="button" data-op="acknowledgeUniformHoldingRow" data-arg0="${idx}" class="block mx-auto mt-1 bg-teal-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-teal-700">✅ Xác nhận đã nhận</button>` : ''}
      </td>
      <td class="border p-2 text-center space-x-1 whitespace-nowrap">
        ${!mine ? '<span class="text-gray-600">Chỉ xem</span>' : `<button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="TON" class="bg-emerald-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-emerald-700">↩️ Thu Hồi</button>
        <button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="HONG" class="bg-rose-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-rose-700">🔴 Báo Hỏng</button>
        <button type="button" data-op="openUniformHoldingActionModal" data-arg0="${idx}" data-arg1="MAT" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">❓ Báo Mất</button>`}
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

// 3 nút nhanh ở bảng "Đang Giữ": mở form thu hồi/báo hỏng, điền sẵn nhân viên + phiếu cấp cũ nhất còn món đó.
function openUniformHoldingActionModal(idx, outcome) {
  const h = uniformHoldingsCache[idx];
  if (!h) return;
  if (outcome === 'TON') openUniformAdjEmpForm(); else openUniformAdjStockForm();
  if (outcome !== 'TON') document.querySelector(`input[name="uniformAdjEmpOutcome"][value="${outcome}"]`).checked = true;
  document.getElementById('uniformAdjEmpEmployee').value = `${h.employeeName} (${h.employeeUsername})`;
  onUniformAdjEmpEmployeeInput();
  const slip = computeUniformSlipHoldingsClient(currentUser.dept, h.employeeUsername)
    .find(s => s.items.some(it => it.name === h.name && it.size === h.size && it.held > 0));
  if (slip) {
    uniformAdjEmpIssuanceId = slip.issuance.id;
    uniformAdjEmpQty = { [`${h.name}|||${h.size}`]: slip.items.find(it => it.name === h.name && it.size === h.size).held };
    renderUniformAdjEmpSlips();
  }
  document.getElementById('uniformAdjEmpFormWrap').scrollIntoView({ block: 'center' });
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
  renderUniformAdjEmpEmployeeOptions();
  onUniformAdjEmpEmployeeInput();
  document.getElementById('uniformAdjEmpReason').value = '';
  document.querySelector('input[name="uniformAdjEmpOutcome"][value="TON"]').checked = true;
}

// 3 form thao tác kho (Cấp / Thu Hồi / Báo Hỏng) chỉ mở 1 cái một lúc. Mỗi lần mở đều tính lại từ đầu.
function closeUniformStoreForms() {
  ['uniformIssueFormWrap', 'uniformDamageSourceWrap', 'uniformAdjEmpFormWrap', 'uniformAdjStockFormWrap']
    .forEach(id => document.getElementById(id).classList.add('hidden'));
}
function openUniformAdjEmpForm() {
  closeUniformStoreForms();
  resetUniformAdjustForms();
  showUniformAdjEmpForm(false);
}
function closeUniformAdjEmpForm() { closeUniformStoreForms(); }
// "+ Báo Hỏng / Hủy": mặc định theo phiếu nhân viên đang giữ, đổi được sang hàng còn trong kho.
function openUniformAdjStockForm() {
  closeUniformStoreForms();
  resetUniformAdjustForms();
  setUniformDamageSource('EMPLOYEE');
}
function closeUniformAdjStockForm() { closeUniformStoreForms(); }
function setUniformDamageSource(source) {
  const fromStock = source === 'STOCK';
  document.getElementById('uniformDamageSourceWrap').classList.remove('hidden');
  const cls = on => `px-3 py-1.5 rounded text-xs font-bold ${on ? 'bg-rose-600 text-white' : 'bg-gray-200 text-gray-700'}`;
  document.getElementById('btnUniformDamageEmployee').className = cls(!fromStock);
  document.getElementById('btnUniformDamageStock').className = cls(fromStock);
  document.getElementById('uniformAdjStockFormWrap').classList.toggle('hidden', !fromStock);
  if (fromStock) document.getElementById('uniformAdjEmpFormWrap').classList.add('hidden');
  else showUniformAdjEmpForm(true);
}
// Form theo phiếu dùng chung cho Thu Hồi (đồ còn tốt, về kho) và Báo Hỏng / Hủy / Mất.
function showUniformAdjEmpForm(isDamage) {
  const wrap = document.getElementById('uniformAdjEmpFormWrap');
  wrap.className = `p-4 rounded border space-y-3 ${isDamage ? 'bg-rose-50 border-rose-200' : 'bg-orange-50 border-orange-200'}`;
  document.getElementById('uniformAdjEmpTitle').textContent = isDamage ? '🗑️ Báo Hỏng / Hủy / Mất (Nhân Viên Đang Giữ)' : '↩️ Thu Hồi Từ Nhân Viên';
  document.getElementById('uniformAdjEmpIntro').textContent = isDamage
    ? 'Chọn phiếu đã cấp có món bị hỏng, hủy hoặc mất. Các món này không nhập lại kho.'
    : 'Chọn phiếu đã cấp để thu hồi đồ còn tốt, nhập lại kho. Đồ hỏng hoặc mất thì dùng "Báo Hỏng / Hủy".';
  document.getElementById('uniformAdjEmpOutcomeWrap').classList.toggle('hidden', !isDamage);
  const checked = document.querySelector('input[name="uniformAdjEmpOutcome"]:checked')?.value;
  if (isDamage !== (checked !== 'TON')) document.querySelector(`input[name="uniformAdjEmpOutcome"][value="${isDamage ? 'HONG' : 'TON'}"]`).checked = true;
  const btn = document.getElementById('btnUniformAdjEmpSubmit');
  btn.textContent = isDamage ? 'Báo Hỏng / Hủy' : 'Thu Hồi';
  btn.className = `text-white px-5 py-2 rounded text-xs font-bold ${isDamage ? 'bg-rose-600 hover:bg-rose-700' : 'bg-orange-600 hover:bg-orange-700'}`;
  renderUniformAdjEmpSelf();
}

// Ô "Giám đốc tự xác nhận": thu hồi thì luôn có; báo hỏng, hủy, mất chỉ khi tài khoản nhân viên đã khoá (máy chủ kiểm lại). Đã khoá thì tích sẵn.
function renderUniformAdjEmpSelf() {
  const username = document.getElementById('uniformAdjEmpEmployeeUsername').value, u = (DB.users || []).find(x => x.username === username), gone = !!username && (!u || u.active === false), recall = document.querySelector('input[name="uniformAdjEmpOutcome"]:checked')?.value === 'TON', show = !!username && (recall || gone);
  document.getElementById('uniformAdjEmpSelfWrap').classList.toggle('hidden', !show); document.getElementById('uniformAdjEmpSelf').checked = show && u?.active === false; // không thấy tài khoản trong danh sách thì không tự tích
  document.getElementById('uniformAdjEmpSelfNote').textContent = u?.active === false ? 'Tài khoản nhân viên này đã khoá nên đã tích sẵn.' : 'Dùng khi nhân viên nghỉ việc, không vào xác nhận được. Phiếu ghi tên người xác nhận, nhân viên nhận thông báo.';
}
// 1 phiếu thu hồi/báo hỏng có thể gồm nhiều món (items); bản ghi cũ chỉ có 1 món ở itemName/size/qty.
function uniformAdjItems(adj) {
  return Array.isArray(adj.items) && adj.items.length ? adj.items : [{ name: adj.itemName, size: adj.size || '', qty: adj.qty }];
}
function uniformAdjItemsHTML(adj) {
  return uniformAdjItems(adj).map(it => `${escapeHtml(it.name)}${it.size ? ` (${escapeHtml(it.size)})` : ''} × ${it.qty}`).join('<br>');
}

// Mirror computeSlipHoldings() ở lib/uniformSlip.js (giải thích đầy đủ ở đó) — số còn giữ theo TỪNG phiếu cấp.
function computeUniformSlipHoldingsClient(storeDept, employeeUsername) {
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const slips = (DB.uniformIssuances || []).filter(x => x.dept === storeDept && x.employeeUsername === employeeUsername)
    .sort((a, b) => a.id - b.id)
    .map(issuance => {
      const items = new Map();
      for (const it of (issuance.items || [])) {
        const key = keyOf(it.name, it.size);
        if (!items.has(key)) items.set(key, { name: it.name, size: it.size || '', issued: 0, returned: 0, held: 0 });
        items.get(key).issued += it.qty; items.get(key).held += it.qty;
      }
      return { issuance, items };
    });
  const byId = new Map(slips.map(s => [s.issuance.id, s]));
  const take = (slip, key, qty) => {
    const row = slip.items.get(key);
    const n = row ? Math.min(row.held, qty) : 0;
    if (n > 0) { row.held -= n; row.returned += n; }
    return qty - n;
  };
  const mine = (DB.uniformStockAdjustments || []).filter(a => a.dept === storeDept && a.source === 'EMPLOYEE' && a.employeeUsername === employeeUsername);
  mine.filter(a => !byId.has(a.issuanceId)).sort((a, b) => a.id - b.id).forEach(adj => uniformAdjItems(adj).forEach(it => {
    let left = it.qty;
    for (const slip of slips) { if (left <= 0) break; left = take(slip, keyOf(it.name, it.size), left); }
  }));
  mine.filter(a => byId.has(a.issuanceId)).forEach(adj => uniformAdjItems(adj).forEach(it => {
    const key = keyOf(it.name, it.size);
    let left = take(byId.get(adj.issuanceId), key, it.qty);
    for (const slip of slips) { if (left <= 0) break; left = take(slip, key, left); }
  }));
  return slips.map(s => ({ issuance: s.issuance, items: [...s.items.values()] }));
}

let uniformAdjEmpIssuanceId = null;
let uniformAdjEmpQty = {}; // "tên|||size" -> số lượng, chỉ của phiếu đang chọn

// Gợi ý: mọi người từng được siêu thị này cấp đồ (kể cả đã nghỉ/chuyển siêu thị) + nhân viên đang làm ở đây.
let uniformAdjEmpPeople = new Map(); // username -> tên
function renderUniformAdjEmpEmployeeOptions() {
  uniformAdjEmpPeople = new Map();
  const users = new Map((DB.users || []).map(u => [u.username, u]));
  (DB.uniformIssuances || []).filter(x => x.dept === currentUser.dept)
    .forEach(x => uniformAdjEmpPeople.set(x.employeeUsername, users.get(x.employeeUsername)?.name || x.employeeName || x.employeeUsername));
  users.forEach(u => { if (u.dept === currentUser.dept && u.posType !== 'HO' && u.active !== false) uniformAdjEmpPeople.set(u.username, u.name); });
  sddSetOptions('uniformAdjEmpEmployeesDatalist', [...uniformAdjEmpPeople].map(([username, name]) => `${name} (${username})`)
    .sort((a, b) => a.localeCompare(b, 'vi')));
}
// Nhận cả dòng gợi ý "Tên (tài khoản)" lẫn gõ thẳng đúng tên đăng nhập.
function onUniformAdjEmpEmployeeInput() {
  const raw = document.getElementById('uniformAdjEmpEmployee').value.trim();
  const typed = (raw.match(/\(([^()]+)\)$/)?.[1] || raw).trim().toLowerCase();
  const username = [...uniformAdjEmpPeople.keys()].find(u => String(u).toLowerCase() === typed) || '';
  document.getElementById('uniformAdjEmpEmployeeUsername').value = username;
  uniformAdjEmpQty = {};
  const open = username ? computeUniformSlipHoldingsClient(currentUser.dept, username).filter(s => s.items.some(it => it.held > 0)) : [];
  uniformAdjEmpIssuanceId = open.length === 1 ? open[0].issuance.id : null;
  renderUniformAdjEmpSelf();
  renderUniformAdjEmpSlips();
}
function selectUniformAdjEmpSlip(id) {
  if (uniformAdjEmpIssuanceId === id) return;
  uniformAdjEmpIssuanceId = id;
  uniformAdjEmpQty = {};
  renderUniformAdjEmpSlips();
}
function updateUniformAdjEmpQty(key, value) { uniformAdjEmpQty[key] = Number(value) || 0; }
function fillUniformAdjEmpQty() {
  const slip = computeUniformSlipHoldingsClient(currentUser.dept, document.getElementById('uniformAdjEmpEmployeeUsername').value)
    .find(s => s.issuance.id === uniformAdjEmpIssuanceId);
  if (!slip) return;
  slip.items.forEach(it => { if (it.held > 0) uniformAdjEmpQty[`${it.name}|||${it.size}`] = it.held; });
  renderUniformAdjEmpSlips();
}
function renderUniformAdjEmpSlips() {
  const wrap = document.getElementById('uniformAdjEmpSlipsWrap');
  if (!wrap) return;
  const username = document.getElementById('uniformAdjEmpEmployeeUsername').value;
  if (!username) { wrap.innerHTML = '<p class="text-xs text-gray-500 italic">Chọn nhân viên để xem các phiếu đã cấp.</p>'; return; }
  const open = computeUniformSlipHoldingsClient(currentUser.dept, username).filter(s => s.items.some(it => it.held > 0)).reverse();
  if (!open.length) { wrap.innerHTML = '<p class="text-xs text-gray-600 bg-white border rounded p-3">Nhân viên này không còn giữ đồng phục nào do siêu thị bạn cấp.</p>'; return; }
  wrap.innerHTML = `<div class="text-xs font-semibold text-gray-600">Phiếu đã cấp cho ${escapeHtml(uniformAdjEmpPeople.get(username) || username)} còn đồ chưa trả (${open.length})</div>` + open.map(({ issuance, items }) => {
    const selected = issuance.id === uniformAdjEmpIssuanceId;
    return `
    <div class="bg-white rounded border ${selected ? 'border-teal-700' : ''} p-3 space-y-2">
      <label class="flex items-center gap-2 text-xs cursor-pointer flex-wrap">
        <input type="radio" name="uniformAdjEmpSlip" ${selected ? 'checked' : ''} data-op-change="selectUniformAdjEmpSlip" data-arg0="${issuance.id}">
        <b class="font-mono break-all">${escapeHtml(issuance.code || `#${issuance.id}`)}</b>
        <span class="text-gray-500">Cấp ngày ${escapeHtml(issuance.createdAt || '')}</span>
      </label>
      <div class="overflow-x-auto"><table class="w-full text-xs border-collapse">
        <thead><tr class="bg-gray-100 text-left">
          <th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5 text-right">Đã Cấp</th><th class="border p-1.5 text-right">Đã Trả / Hỏng</th><th class="border p-1.5 text-right">Còn Giữ</th>
          ${selected ? '<th class="border p-1.5 w-24">Số Lượng</th>' : ''}
        </tr></thead>
        <tbody>${items.map(it => {
          const key = `${it.name}|||${it.size}`;
          return `<tr>
            <td class="border p-1.5">${formatUniformLabel(it.name, it.size, uniformSkuFor(it.name, it.size))}</td>
            <td class="border p-1.5 text-right">${it.issued}</td><td class="border p-1.5 text-right">${it.returned}</td><td class="border p-1.5 text-right font-bold">${it.held}</td>
            ${selected ? `<td class="border p-1">${it.held > 0 ? `<input type="number" min="0" max="${it.held}" value="${uniformAdjEmpQty[key] || ''}" placeholder="0" data-op-input="updateUniformAdjEmpQty" data-arg0="${escapeHtml(key)}" data-arg-value="1" class="w-full border p-1 rounded text-xs">` : ''}</td>` : ''}
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      ${selected ? '<button type="button" data-op="fillUniformAdjEmpQty" class="text-teal-700 hover:underline text-xs font-bold">Điền hết số còn giữ</button>' : ''}
    </div>`;
  }).join('');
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
  const outcome = document.querySelector(`input[name="${prefix}Outcome"]:checked`)?.value || '';
  const reason = document.getElementById(`${prefix}Reason`).value.trim();
  const payload = { source, outcome, reason };
  if (source === 'EMPLOYEE') {
    if (!document.getElementById('uniformAdjEmpEmployeeUsername').value) return alert('Vui lòng chọn nhân viên!');
    if (!uniformAdjEmpIssuanceId) return alert('Vui lòng chọn phiếu đã cấp!');
    payload.issuanceId = uniformAdjEmpIssuanceId;
    payload.items = Object.entries(uniformAdjEmpQty).filter(([, qty]) => qty !== 0).map(([key, qty]) => {
      const sep = key.indexOf('|||');
      return { name: key.slice(0, sep), size: key.slice(sep + 3), qty };
    });
    if (!payload.items.length) return alert('Vui lòng nhập số lượng cho ít nhất 1 mặt hàng!');
    payload.selfConfirm = !document.getElementById('uniformAdjEmpSelfWrap').classList.contains('hidden') && document.getElementById('uniformAdjEmpSelf').checked;
  } else {
    const combo = document.getElementById('uniformAdjStockItemSize').value;
    const sep = combo.indexOf('|||');
    if (sep === -1) return alert('Vui lòng chọn đồng phục — size!');
    payload.itemName = combo.slice(0, sep);
    payload.size = combo.slice(sep + 3);
    payload.qty = parseFloat(document.getElementById('uniformAdjStockQty').value);
    if (!payload.qty || payload.qty <= 0) return alert('Vui lòng nhập số lượng hợp lệ (> 0)!');
  }
  if (!reason) return alert('Vui lòng nhập lý do (bắt buộc)!');

  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): thu thập "Trường Bổ Sung" đã cấu hình cho đúng
  // modKey của nguồn (STOCK/EMPLOYEE) — trước đây không hề gọi collectDynamicFieldsData(), field admin
  // cấu hình bắt buộc không bao giờ được thu thập dù nhân viên đã nhập (vì chưa từng hiện ra để nhập).
  const modKey = source === 'EMPLOYEE' ? 'UNIFORM_ADJUST_EMPLOYEE' : 'UNIFORM_ADJUST_STOCK';
  try {
    payload.customData = await collectDynamicFieldsData(modKey);
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  let newAdj;
  try {
    const result = await callCreateUniformStockAdjustment(payload);
    newAdj = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.uniformStockAdjustments.unshift(newAdj);
  logSystemAction('UNIFORM', 'CREATE_UNIFORM_STOCK_ADJUSTMENT', `${outcome === 'TON' ? 'Thu hồi từ nhân viên' : 'Báo hỏng/hủy/mất'} [${newAdj.itemName}]${newAdj.selfConfirmed ? ', giám đốc tự xác nhận' : ''}`, 'SUCCESS', newAdj.code || newAdj.itemName);
  alert(`✅ Đã ghi nhận thao tác!\nMã phiếu: ${newAdj.code || ''}`);
  resetUniformAdjustForms();
  closeUniformStoreForms();
  renderUniformAdjustmentsTable();
  // Thao tác EMPLOYEE đổi số đang giữ của nhân viên -> phải làm mới lại bảng "Đang Giữ" ngay (trước đây
  // thiếu dòng này khiến bảng hiện "Không có nhân viên nào đang giữ đồng phục" dù dữ liệu đã đổi, phải
  // đợi chuyển tab qua lại mới thấy đúng).
  renderUniformHoldingsTable();
  renderUniformStock();
  viewUniformStockAdjustmentSlip(newAdj.id);
}

function uniformAdjOutcomeLabel(outcome) {
  if (outcome === 'HONG') return '🔴 Hỏng';
  if (outcome === 'HUY') return '⚫ Hủy';
  if (outcome === 'MAT') return '❓ Mất';
  return '🟢 Về tồn kho';
}

function renderUniformAdjustmentsTable() {
  renderUniformIssuancesStoreStock();
  const tbody = document.getElementById('uniformAdjustmentsTableBody');
  if (!tbody) return;
  const depts = uniformPaneDepts('uniformAdjStore'), ackSel = document.getElementById('uniformAdjAck')?.value;
  const rows = (DB.uniformStockAdjustments || []).filter(x => (!depts || depts.has(x.dept)) && (!ackSel || (x.source === 'EMPLOYEE' && uniformAckMatch('uniformAdjAck', x))));
  document.getElementById('uniformAdjPage').innerHTML = buildPaginationBoxHTML('uniformAdj', 'renderUniformAdjustmentsTable');
  const shown = paginateList('uniformAdj', sortByCreatedAtDesc(rows), 'renderUniformAdjustmentsTable', 'phiếu');
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="11" class="text-center p-6 text-gray-600">${ackSel || document.getElementById('uniformAdjStore')?.value ? 'Không có phiếu nào khớp bộ lọc.' : 'Chưa có thao tác nào.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = shown.map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-semibold">${escapeHtml(r.dept || '')}</td>
      <td class="border p-2 font-mono text-[11px] break-all">${escapeHtml(r.code || '—')}</td>
      <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
      <td class="border p-2">${r.source === 'EMPLOYEE' ? 'Từ nhân viên' : 'Từ kho'}</td>
      <td class="border p-2">${uniformAdjItemsHTML(r)}</td>
      <td class="border p-2 text-right">${r.qty.toLocaleString('vi-VN')}</td>
      <td class="border p-2">${uniformAdjOutcomeLabel(r.outcome)}</td>
      <td class="border p-2">${escapeHtml(r.employeeName || '—')}</td>
      <td class="border p-2">${escapeHtml(r.reason || '')}</td>
      <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
      <td class="border p-2 text-center">${r.source === 'EMPLOYEE' ? uniformAdjAckCellHTML(r) : `<button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>`}</td>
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
      ? `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-orange-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-orange-700">✅ ${r.outcome === 'TON' ? 'Xác nhận đã trả' : 'Xác nhận'}</button>`
      : uniformAdjAckOnBehalfButtonHTML(r)}
    <button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
  `;
}
// uniformAdjAckOnBehalfButtonHTML(r) — mirror uniformAckOnBehalfButtonHTML() (dành cho uniformIssuances)
// nhưng áp dụng cho uniformStockAdjustments: Giám Đốc Siêu Thị xác nhận HỘ khi nhân viên bị thu hồi đã
// nghỉ việc (active:false) — quyền xác thực lại hoàn toàn ở server (acknowledgeUniformStockAdjustment()).
function uniformAdjAckOnBehalfButtonHTML(r) {
  if (!currentUser.perms?.admin && r.dept !== currentUser.dept) return ''; // siêu thị khác: máy chủ chỉ cho giám đốc của siêu thị đó xác nhận hộ
  if (r.ackStatus === 'ACKNOWLEDGED' || !canManageUniformStore(currentUser)) return '';
  const emp = (DB.users || []).find(u => u.username === r.employeeUsername), off = emp ? emp.active === false : !!DB.users?.length; // tài khoản đã xoá hẳn cũng coi như đã nghỉ, đúng như máy chủ
  if (!off && r.outcome !== 'TON') return ''; // v33.73: đồ còn tốt thì giám đốc xác nhận thay được luôn; hỏng, hủy, mất vẫn chờ nhân viên
  return `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-gray-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-gray-700">✅ ${off ? 'Xác nhận hộ (đã nghỉ việc)' : 'Giám đốc xác nhận'}</button>`;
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
  const adj = (DB.uniformStockAdjustments || []).find(x => x.id === Number(id)), forOther = adj && adj.employeeUsername !== currentUser.username;
  if (!confirm(forOther && adj.outcome !== 'TON' ? `Xác nhận thay ${adj.employeeName} phiếu báo hỏng, hủy, mất này?\nPhiếu sẽ xong ngay và ghi tên bạn.` : forOther ? `Xác nhận đã nhận lại đủ đồ của ${adj.employeeName}?\nPhiếu sẽ xong ngay, ghi tên bạn, không chờ nhân viên xác nhận.` : 'Xác nhận đúng mặt hàng và số lượng trên phiếu này?')) return;
  let updated;
  try {
    const result = await callAcknowledgeUniformStockAdjustment(id);
    updated = result.item;
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.uniformStockAdjustments.findIndex(x => x.id === updated.id);
  if (idx >= 0) DB.uniformStockAdjustments[idx] = updated; else DB.uniformStockAdjustments.push(updated);
  logSystemAction('UNIFORM', 'ACK_UNIFORM_RECALL', `Xác nhận đã trả đồng phục [${updated.itemName}]${forOther ? `, giám đốc xác nhận thay ${updated.employeeName}` : ''}`, 'SUCCESS', String(updated.id));
  alert('✅ Đã xác nhận!');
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
    const lossField = { HONG: 'hong', HUY: 'huy', MAT: 'mat' }[adj.outcome];
    for (const it of uniformAdjItems(adj)) {
      if (adj.source === 'EMPLOYEE') bump(it.name, it.size, 'recalled', it.qty);
      if (lossField) bump(it.name, it.size, lossField, it.qty);
    }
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
      for (const it of uniformAdjItems(adj)) events.push({ t, type: 'RETURN_GOOD', name: it.name, size: it.size, qty: it.qty });
    } else if (adj.source === 'STOCK') {
      for (const it of uniformAdjItems(adj)) events.push({ t, type: 'STOCK_LOSS', name: it.name, size: it.size, qty: it.qty });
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
  sddSetOptions('uniformStoresFilterDatalist', uniformStoreOptions());
}

// Ô lọc siêu thị là ô nhập-tìm-kiếm (thay dropdown vì danh sách siêu thị có thể rất dài) — khớp
// SUBSTRING không phân biệt hoa/thường, không cần gõ đúng tuyệt đối như dropdown trước đây.
// Ngày trong tên file xuất, dạng 30-12-2026.
const uniformFileDate = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`; };
// Các dòng tồn kho đang hiện theo ô lọc: bảng trên màn hình và file Excel dùng chung nên luôn khớp nhau.
function uniformStockRows() {
  const targetDepts = canManageUniform(currentUser) ? uniformMatchStores(document.getElementById('uniformStockStoreFilter')?.value, uniformStockDepts()) : [currentUser.dept];
  const rows = [];
  for (const dept of targetDepts) {
    const stock = computeUniformStockClient(dept);
    const breakdown = computeUniformStockBreakdownClient(dept);
    for (const row of stock.values()) {
      const pool = breakdown.get(`${row.name}|||${row.size || ''}`);
      rows.push({ dept, ...row, newStock: pool ? pool.newStock : 0, usedStock: pool ? pool.usedStock : 0 });
    }
  }
  return rows;
}
// Xuất báo cáo tồn kho (v33.64) theo đúng siêu thị đang lọc. Ba trang: từng siêu thị, tổng theo mặt hàng, chi tiết các lần nhận.
// Có đủ Thu Hồi và Điều Chuyển để cộng trừ ra đúng Tồn Kho: Đã Nhận − Đã Cấp + Thu Hồi − Hỏng − Hủy − Mất + Chuyển Đến − Chuyển Đi.
async function exportUniformStockExcel() {
  const rows = uniformStockRows(); if (!rows.length) return alert('Chưa có dữ liệu tồn kho để xuất.');
  const nums = [['allocated', 'Đã Nhận (Xác Nhận)', 19], ['issued', 'Đã Cấp NV', 12], ['recalled', 'Thu Hồi Từ NV', 15], ['hong', 'Hỏng', 9], ['huy', 'Hủy', 9], ['mat', 'Mất', 9], ['transferIn', 'Điều Chuyển Đến', 17], ['transferOut', 'Điều Chuyển Đi', 16], ['newStock', 'Mới', 10], ['usedStock', 'Đã Sử Dụng', 13], ['stock', 'Tồn Kho', 11]];
  const cols = nums.map(([key, header, width]) => ({ key, header, width })), item = [{ key: 'code', header: 'Mã Hàng', width: 26 }, { key: 'name', header: 'Mặt Hàng', width: 34 }, { key: 'size', header: 'Size', width: 9 }], sum = (list, first) => ({ ...first, ...Object.fromEntries(nums.map(([k]) => [k, list.reduce((s, r) => s + r[k], 0)])) });
  const list = rows.map(r => ({ ...r, code: uniformSkuFor(r.name, r.size) || '' })), byItem = new Map(); list.forEach(r => { const k = `${r.name}|||${r.size}`; byItem.set(k, [...(byItem.get(k) || []), r]); });
  const items = [...byItem.values()].map(l => sum(l, { code: l[0].code, name: l[0].name, size: l[0].size, stores: l.length })).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi') || String(a.size || '').localeCompare(String(b.size || ''), 'vi', { numeric: true }));
  const sheets = uniformPackSheets([
    { sheetName: 'Tồn Kho Theo Siêu Thị', columns: [{ key: 'dept', header: 'Siêu Thị', width: 32 }, ...item, ...cols], rows: [...list, sum(list, { dept: 'TỔNG CỘNG' })] },
    { sheetName: 'Tổng Theo Mặt Hàng', columns: [...item, { key: 'stores', header: 'Số Siêu Thị', width: 13 }, ...cols], rows: [...items, sum(items, { code: 'TỔNG CỘNG' })] },
    { sheetName: 'Chi Tiết Đã Nhận', columns: [{ key: 'dept', header: 'Siêu Thị', width: 32 }, ...item, { key: 'periodName', header: 'Kỳ', width: 34 }, { key: 'qty', header: 'Số Lượng', width: 11 }, { key: 'confirmedByName', header: 'Người Xác Nhận', width: 24 }, { key: 'confirmedAt', header: 'Lúc', width: 21 }], rows: list.flatMap(r => uniformPeriodBreakdownFor(r.dept, r.name, r.size).map(b => ({ dept: r.dept, code: r.code, name: r.name, size: r.size, ...b }))) }
  ]);
  // Máy chủ nhận tối đa 5 MB mỗi lần: quá lớn thì bỏ trang chi tiết và báo rõ, hai trang số liệu vẫn ra đủ.
  if (new Blob([JSON.stringify(sheets)]).size > 4.8 * 1024 * 1024) { sheets.pop(); alert('Dữ liệu quá lớn nên file chỉ có hai trang tồn kho, không kèm trang Chi Tiết Đã Nhận. Muốn có trang này, hãy lọc theo từng siêu thị rồi xuất.'); }
  await downloadMultiSheetXlsxFromServer(`DongPhuc_TonKho_${uniformFileDate()}.xlsx`, sheets);
}
// Gói gửi đi chỉ giữ giá trị thuộc các cột của trang, tên trường rút ngắn.
function uniformPackSheets(sheets) {
  return sheets.map(s => ({ sheetName: s.sheetName, columns: s.columns.map((c, i) => ({ ...c, key: `c${i}` })), rows: s.rows.map(r => Object.fromEntries(s.columns.map((c, i) => [`c${i}`, r[c.key]]).filter(([, v]) => v !== undefined && v !== ''))) }));
}

function renderUniformStock() {
  const tbody = document.getElementById('uniformStockTableBody');
  if (!tbody) return;
  const rows = uniformStockRows();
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
          <div class="font-bold text-teal-800 mb-1">📋 Chi tiết theo kỳ (đã xác nhận nhận):</div>
          ${periodBreakdown.length ? `
            <table class="w-full border-collapse text-[11px]">
              <thead><tr class="text-left text-gray-500"><th class="p-1">Kỳ</th><th class="p-1 text-right">SL</th><th class="p-1">Xác Nhận Bởi</th><th class="p-1">Lúc</th></tr></thead>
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
        <div class="text-[11px] text-gray-400">Yêu cầu bởi ${escapeHtml(t.requestedByName || '')} lúc ${escapeHtml(t.requestedAt || '')}</div>${infoRequestHTML('uniformTransfers', t)}
      </div>
      <div class="flex gap-2">
        ${infoAskBtn('uniformTransfers', t)}
        <button type="button" data-op="approveUniformTransferAction" data-arg0="${t.id}" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Duyệt</button>
        <button type="button" data-op="rejectUniformTransferAction" data-arg0="${t.id}" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">✕ Từ Chối</button>
      </div>
    </div>
  `).join('');
  moduleRefreshLastUpdatedLabel('uniTransferApprovalLastUpdated', 'uniform');
  renderPaneBar('uniform');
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
      if (!(await approvalAuthReady())) return;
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
  renderPaneBar('uniform');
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
          <textarea id="uniformTransferRejectReason" rows="2" class="w-full border p-1.5 rounded text-xs" placeholder="Bắt buộc..."></textarea>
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
  renderUniformIssuancesStoreStock();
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
      <td class="border p-2">${uniformTransferStatusBadge(t.status)}${t.status === 'REJECTED' && t.rejectReason ? `<div class="text-[10px] text-red-600">${escapeHtml(t.rejectReason)}</div>` : ''}${infoRequestHTML('uniformTransfers', t)}${infoAnswerBtn('uniformTransfers', t)}</td>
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
// Tiến độ 1 kỳ đăng ký theo siêu thị (Hành Chính). SUBMITTED = chờ phân bổ; ALLOCATED = đã phân bổ, chờ siêu
// thị xác nhận; RECEIVED = đã phân bổ và siêu thị đã xác nhận nhận.
let uniformRegDashOpenKey = null; // ô đang mở danh sách siêu thị
function computeUniformRegProgress(periodId) { // periodId null = chưa có kỳ nào: mọi ô bằng 0
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === periodId);
  const depts = (...st) => [...new Set(regs.filter(r => !st.length || st.includes(r.status)).map(r => r.dept))].sort((a, b) => a.localeCompare(b, 'vi')); // một siêu thị có thể có thêm phiếu phân bổ tiếp
  const registered = new Set(regs.map(r => r.dept));
  return [
    { key: 'REGISTERED', label: 'Đã đăng ký', cls: 'text-indigo-700', depts: depts() },
    { key: 'NOT_REGISTERED', label: 'Chưa đăng ký', cls: 'text-gray-600', depts: periodId == null ? [] : (DB.stores || []).filter(s => !registered.has(s)) },
    { key: 'WAIT_ALLOC', label: 'Chờ phân bổ', cls: 'text-amber-700', depts: depts('SUBMITTED') },
    { key: 'ALLOCATED', label: 'Đã phân bổ', cls: 'text-sky-700', depts: depts('ALLOCATED', 'RECEIVED') },
    { key: 'WAIT_CONFIRM', label: 'Chờ siêu thị xác nhận', cls: 'text-orange-700', depts: depts('ALLOCATED') },
    { key: 'CONFIRMED', label: 'Siêu thị đã xác nhận', cls: 'text-emerald-700', depts: depts('RECEIVED').filter(d => !regs.some(r => r.dept === d && r.status !== 'RECEIVED')) }
  ];
}
function renderUniformRegProgress() {
  const wrap = document.getElementById('uniformRegProgressWrap');
  if (!wrap) return;
  const canHc = canManageUniform(currentUser);
  wrap.classList.toggle('hidden', !canHc);
  if (!canHc) return;
  const sel = document.getElementById('uniformRegProgressPeriod');
  const periods = sortByCreatedAtDesc(DB.uniformRegPeriods || []);
  const prev = sel.value;
  sel.innerHTML = periods.length
    ? periods.map(p => `<option value="${p.id}">${escapeHtml(p.name)}${isUniformRegPeriodClosedClient(p) ? ' (đã đóng)' : ' (đang mở)'}</option>`).join('')
    : '<option value="">Chưa có kỳ đăng ký</option>';
  if (periods.some(p => String(p.id) === prev)) sel.value = prev;
  // 6 ô luôn hiện, kể cả khi chưa có kỳ nào.
  const cards = computeUniformRegProgress(periods.length ? Number(sel.value) : null);
  document.getElementById('uniformRegProgressHint').textContent = periods.length
    ? 'Bấm vào từng ô để xem tên siêu thị' : 'Chưa có kỳ nào. Bấm "+ Tạo Kỳ Đăng Ký" ở tab con Kỳ Đăng Ký để bắt đầu.';
  document.getElementById('uniformRegProgressCards').innerHTML = cards.map(c => {
    const isOpen = uniformRegDashOpenKey === c.key;
    return `<button type="button" data-op="toggleUniformRegProgressCard" data-arg0="${c.key}" aria-expanded="${isOpen}" class="text-left px-3 py-2 rounded border ${isOpen ? 'bg-teal-50 border-teal-700' : 'bg-white hover:bg-gray-50'}">
      <span class="block text-xs text-gray-600">${c.label}</span>
      <span class="block text-2xl font-bold ${c.cls}">${c.depts.length}</span>
    </button>`;
  }).join('');
  const open = cards.find(c => c.key === uniformRegDashOpenKey);
  const list = document.getElementById('uniformRegProgressList');
  list.classList.toggle('hidden', !open);
  list.innerHTML = open ? `<b>${open.label}:</b> ${open.depts.length ? open.depts.map(escapeHtml).join(', ') : 'không có siêu thị nào'}` : '';
  renderUniformStoreBoard();
}
function toggleUniformRegProgressCard(key) {
  uniformRegDashOpenKey = uniformRegDashOpenKey === key ? null : key; resetListPage('uniformStoreBoard');
  renderUniformRegProgress();
}
// Gọi sau mỗi thao tác làm đổi đăng ký/tồn kho, vì Tổng Quan nằm cùng màn.
function refreshUniformDashboardIfVisible() {
  const el = document.getElementById('uniformSubDashboard');
  if (el && !el.classList.contains('hidden')) renderUniformDashboard();
}

// Siêu thị đang xem ở phần tồn kho của Tổng Quan. Trả { depts, label }.
function uniformDashStoreScope() {
  const wrap = document.getElementById('uniformDashStoreFilterWrap');
  const canHc = canManageUniform(currentUser);
  wrap?.classList.toggle('hidden', !canHc);
  if (!canHc) return { depts: [currentUser.dept], label: currentUser.dept || '' };
  const options = uniformStoreOptions();
  sddSetOptions('uniformDashStoreFilterDatalist', options);
  const q = (document.getElementById('uniformDashStoreFilter')?.value || '').trim();
  if (!q) return { depts: uniformStockDepts(), label: 'cộng tất cả siêu thị' };
  const depts = uniformMatchStores(q, options);
  return { depts, label: depts.length === 1 ? depts[0] : (depts.length ? `cộng ${depts.length} siêu thị khớp` : 'không có siêu thị nào khớp') };
}

function renderUniformDashboard() {
  renderUniformRegProgress();
  const canHc = canManageUniform(currentUser);
  const { depts: targetDepts, label: scopeLabel } = uniformDashStoreScope();
  document.getElementById('uniformDashScopeLabel').textContent = scopeLabel;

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
    `DongPhuc_TheoSieuThi_${uniformFileDate()}.xlsx`,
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
        <td class="border p-2">${uniformItemsSummary(r.items)}${r.code ? `<div class="text-[10px] font-mono text-gray-500 break-all">${escapeHtml(r.code)}</div>` : ''}</td>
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

  // Thu hồi (đồ còn tốt, về kho) tách riêng khỏi hỏng/hủy/mất để nhân viên không hiểu nhầm.
  const rowHTML = (r, withOutcome) => `
      <tr class="hover:bg-gray-50 border-b">
        <td class="border p-2">${escapeHtml(r.dept || '')}</td>
        <td class="border p-2">${uniformAdjItemsHTML(r)}${r.code ? `<div class="text-[10px] font-mono text-gray-500 break-all">${escapeHtml(r.code)}</div>` : ''}</td>
        ${withOutcome ? `<td class="border p-2">${uniformAdjOutcomeLabel(r.outcome)}</td>` : ''}
        <td class="border p-2">${escapeHtml(r.reason || '')}</td>
        <td class="border p-2">${escapeHtml(r.createdAt || '')}</td>
        <td class="border p-2">${escapeHtml(r.creatorName || '')}</td>
        <td class="border p-2 text-center">
          ${uniformAckBadgeHTML(r)}
          ${r.ackStatus !== 'ACKNOWLEDGED' ? `<button type="button" data-op="acknowledgeUniformStockAdjustmentAction" data-arg0="${r.id}" class="block mx-auto mt-1 bg-orange-600 text-white px-2 py-0.5 rounded text-[10px] font-bold hover:bg-orange-700">✅ ${r.outcome === 'TON' ? 'Xác nhận đã trả' : 'Xác nhận'}</button>` : ''}
          <button type="button" data-op="viewUniformStockAdjustmentSlip" data-arg0="${r.id}" class="block mx-auto mt-1 text-teal-700 hover:underline text-[10px] font-bold">🖨️ Phiếu</button>
        </td>
      </tr>
    `;
  const myAdjustments = sortByCreatedAtDesc((DB.uniformStockAdjustments || []).filter(x => x.source === 'EMPLOYEE' && x.employeeUsername === currentUser.username));
  const recalled = myAdjustments.filter(x => x.outcome === 'TON'), damaged = myAdjustments.filter(x => x.outcome !== 'TON');
  recalledBody.innerHTML = recalled.map(r => rowHTML(r, false)).join('')
    || '<tr><td colspan="6" class="text-center p-6 text-gray-500 italic">Bạn chưa từng bị thu hồi đồng phục nào.</td></tr>';
  document.getElementById('uniformMineDamagedTableBody').innerHTML = damaged.map(r => rowHTML(r, true)).join('')
    || '<tr><td colspan="7" class="text-center p-6 text-gray-500 italic">Bạn không có đồng phục nào bị báo hỏng, hủy hoặc mất.</td></tr>';
  if (activeUniformSubTab === 'MINE') renderPaneBar('uniform');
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
    if (!map.has(key)) map.set(key, { name, size: size || '', stockedIn: 0, lost: 0, allocated: 0, returned: 0 });
    return map.get(key);
  };
  for (const s of (DB.uniformStockIns || [])) { const row = getRow(s.name, s.size); if (s.qty < 0) row.lost -= s.qty; else row.stockedIn += s.qty; }
  for (const r of (DB.uniformRegistrations || [])) {
    if (r.status !== 'ALLOCATED' && r.status !== 'RECEIVED') continue;
    for (const it of (r.adjustedItems || [])) { const row = getRow(it.name, it.size); row.allocated += it.qty; }
    for (const d of (r.discrepancies || [])) if (d.returned) getRow(d.name, d.size).returned += d.returned;
  }
  for (const row of map.values()) row.available = row.stockedIn - row.lost - row.allocated + row.returned;
  return map;
}

// "Đã đóng" — mirror ĐÚNG isUniformRegPeriodClosed() server (lib/uniformCentralRegistration.js), dùng
// new Date().toISOString().slice(0,10) cùng quy ước hiển thị/so sánh phía client ở mọi kỳ khác trong hệ
// thống (VD module-vpp.js) — CHỈ là gợi ý UI, server luôn so lại bằng ngày LOCAL máy chủ (localDateStr())
// là nguồn sự thật cuối cùng, lệch múi giờ ở đây chỉ ảnh hưởng hiển thị, không ảnh hưởng chặn thật.
const uniformToday = (add = 0) => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }; // ngày theo giờ máy, không theo UTC
function isUniformRegPeriodClosedClient(period) {
  if (!period) return false;
  if (period.regStatus === 'CLOSED') return true;
  if (!period.regDeadline) return false;
  return uniformToday() > period.regDeadline;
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
// ---- Nhập kho bằng file (routes/uniformStockInImport.js): đọc file -> xem trước -> xác nhận mới ghi ----
let uniformStockInImport = null; // { importId, items, errors, skipped, saving }
function setUniformStockInImportStatus(text) {
  document.getElementById('uniformStockInImportStatus').innerText = text;
}
function downloadUniformStockInTemplate() {
  return downloadFileFromServerGet('/api/uniform-stock-in/template', 'Mau_Nhap_Kho_Dong_Phuc.xlsx');
}
function triggerUniformStockInImport() {
  document.getElementById('uniformStockInImportFile').click();
}
async function onUniformStockInImportFileChange(event) {
  const file = event.target.files[0];
  event.target.value = ''; // cho phép chọn lại đúng file đó
  if (!file || uniformStockInImport?.saving) return;
  uniformStockInImport = null;
  renderUniformStockInImportPreview();
  setUniformStockInImportStatus('⏳ Đang đọc file...');
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/uniform-stock-in/parse', { method: 'POST', body: formData });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setUniformStockInImportStatus(`⛔ ${data.error || 'Không đọc được file'}`);
    const importId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    uniformStockInImport = { importId, items: data.items || [], errors: data.errors || [], skipped: data.skipped || 0 };
    setUniformStockInImportStatus(`📄 "${file.name}": ${uniformStockInImport.items.length} dòng nhập được, ${uniformStockInImport.errors.length} lỗi, ${uniformStockInImport.skipped} dòng không có số lượng (bỏ qua).`);
    renderUniformStockInImportPreview();
  } catch (e) {
    setUniformStockInImportStatus(`⛔ Không thể kết nối tới máy chủ: ${e.message}`);
  }
}
function renderUniformStockInImportPreview() {
  const wrap = document.getElementById('uniformStockInImportPreview');
  const st = uniformStockInImport;
  wrap.classList.toggle('hidden', !st);
  if (!st) { wrap.innerHTML = ''; return; }
  const stock = computeUniformCentralStockClient();
  const total = st.items.reduce((sum, it) => sum + it.qty, 0);
  const errorsHtml = st.errors.length ? `<div class="border border-red-200 bg-red-50 text-red-700 rounded p-2 max-h-32 overflow-y-auto">
      <b>${st.errors.length} lỗi, các dòng này sẽ không được nhập:</b>
      <ul class="list-disc pl-4">${st.errors.map(e => `<li>Dòng ${Number(e.row) || '?'}: ${escapeHtml(e.message)}</li>`).join('')}</ul></div>` : '';
  const rows = st.items.map(it => {
    const now = stock.get(`${it.name}|||${it.size}`)?.available || 0;
    return `<tr><td class="border p-1.5">${escapeHtml(it.name)}</td><td class="border p-1.5">${escapeHtml(it.size)}</td>
      <td class="border p-1.5 text-right">${now.toLocaleString('vi-VN')}</td><td class="border p-1.5 text-right font-bold text-emerald-700">+${it.qty.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right">${(now + it.qty).toLocaleString('vi-VN')}</td><td class="border p-1.5">${escapeHtml(it.note)}</td></tr>`;
  }).join('');
  wrap.innerHTML = `${errorsHtml}${st.items.length ? `<div class="max-h-64 overflow-auto"><table class="w-full border-collapse text-xs">
      <thead><tr class="bg-gray-100 text-left"><th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5">Size</th><th class="border p-1.5 text-right">Đang Còn</th><th class="border p-1.5 text-right">Nhập Thêm</th><th class="border p-1.5 text-right">Sau Khi Nhập</th><th class="border p-1.5">Ghi Chú</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      <p class="text-gray-600">Số lượng sẽ được cộng thêm vào kho.</p>` : '<p class="text-gray-600">Không có dòng nào để nhập.</p>'}
    <div class="flex gap-2">
      ${st.items.length ? `<button type="button" data-op="confirmUniformStockInImport" ${st.saving ? 'disabled' : ''} class="bg-emerald-600 text-white px-4 py-1.5 rounded font-bold hover:bg-emerald-700 disabled:opacity-50">${st.saving ? '⏳ Đang nhập...' : `✅ Nhập ${st.items.length} dòng (tổng ${total.toLocaleString('vi-VN')})`}</button>` : ''}
      <button type="button" data-op="cancelUniformStockInImport" ${st.saving ? 'disabled' : ''} class="bg-gray-200 text-gray-700 px-4 py-1.5 rounded font-bold hover:bg-gray-300 disabled:opacity-50">Huỷ</button>
    </div>`;
}
function cancelUniformStockInImport() {
  if (uniformStockInImport?.saving) return;
  uniformStockInImport = null;
  setUniformStockInImportStatus('');
  renderUniformStockInImportPreview();
}
async function confirmUniformStockInImport() {
  const st = uniformStockInImport;
  if (!st || st.saving || !st.items.length) return;
  st.saving = true;
  renderUniformStockInImportPreview();
  let saved = null;
  try {
    const res = await fetch('/api/uniform-stock-in/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ importId: st.importId, items: st.items })
    });
    if (res.status === 401) return handleSessionExpired();
    const data = await res.json().catch(() => ({}));
    if (res.ok) saved = data.items || [];
    else setUniformStockInImportStatus(`⛔ ${data.error || 'Không nhập được kho'}`);
  } catch (e) {
    setUniformStockInImportStatus(`⛔ Không thể kết nối tới máy chủ: ${e.message}. Bấm Nhập lại, hệ thống không cộng trùng.`);
  } finally {
    st.saving = false;
    if (!saved) renderUniformStockInImportPreview();
  }
  if (!saved) return;
  const known = new Set((DB.uniformStockIns || []).map(s => s.id));
  DB.uniformStockIns = [...saved.filter(s => !known.has(s.id)), ...(DB.uniformStockIns || [])];
  const total = saved.reduce((sum, s) => sum + s.qty, 0);
  logSystemAction('UNIFORM', 'IMPORT_UNIFORM_STOCK_IN', `Nhập kho trung tâm bằng file: ${saved.length} dòng, tổng ${total}`, 'SUCCESS', st.importId);
  uniformStockInImport = null;
  renderUniformStockInImportPreview();
  setUniformStockInImportStatus(`✅ Đã nhập ${saved.length} dòng, tổng ${total.toLocaleString('vi-VN')} sản phẩm.`);
  renderUniformCentralStockTable();
}
async function exportUniformCentralStockExcel() {
  const stock = Array.from(computeUniformCentralStockClient().values())
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi') || String(a.size || '').localeCompare(String(b.size || ''), 'vi'));
  if (!stock.length) return alert('Kho trung tâm chưa có dữ liệu để xuất.');
  await downloadMultiSheetXlsxFromServer(`DongPhuc_KhoTrungTam_${uniformFileDate()}.xlsx`, [
    { sheetName: 'Tồn Kho', columns: [
      { key: 'name', header: 'Mặt Hàng' }, { key: 'size', header: 'Size' }, { key: 'stockedIn', header: 'Đã Nhập' },
      { key: 'lost', header: 'Hao Hụt' }, { key: 'allocated', header: 'Đã Cam Kết Cấp' }, { key: 'returned', header: 'Siêu Thị Trả Về' }, { key: 'available', header: 'Còn Lại' }], rows: stock },
    { sheetName: 'Lịch Sử Nhập, Hao Hụt', columns: [
      { key: 'createdAt', header: 'Lúc' }, { key: 'name', header: 'Mặt Hàng' }, { key: 'size', header: 'Size' },
      { key: 'qty', header: 'Số Lượng' }, { key: 'note', header: 'Ghi Chú' }, { key: 'creatorName', header: 'Người Nhập' }],
    rows: sortByCreatedAtDesc(DB.uniformStockIns || []).map(s => ({ createdAt: s.createdAt, name: s.name, size: s.size, qty: s.qty, note: uniformStockInNote(s), creatorName: s.creatorName })) }
  ]);
}
// Dòng số âm là hao hụt, ghi kèm lý do (v33.44).
function uniformStockInNote(s) { return [s.qty < 0 ? `Hao hụt: ${s.reason || ''}` : '', s.note].filter(Boolean).join('. '); }
// Hộp thoại xác nhận đóng trước khi gọi máy chủ: bị từ chối thì mở lại, giữ nguyên các ô đã nhập.
function reopenUniformDialog(open, message) {
  const typed = [...document.querySelectorAll('#genericConfirmBody input, #genericConfirmBody select')].map(e => [e.id, e.value]);
  alert(`⛔ ${message}`); open();
  typed.forEach(([id, v]) => { const e = document.getElementById(id); if (e) e.value = v; });
}
function openUniformCentralLoss() {
  const rows = [...computeUniformCentralStockClient().values()].filter(r => r.available > 0).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  if (!rows.length) return alert('Kho trung tâm không còn hàng để ghi hao hụt.');
  const cls = 'w-full border p-2 rounded text-sm bg-white', label = t => `<label class="block text-xs font-semibold text-gray-600 mb-1">${t}</label>`;
  showConfirmModal({
    title: 'Ghi Hao Hụt Kho Trung Tâm', confirmLabel: 'Ghi Hao Hụt',
    bodyHTML: `<div class="space-y-3 text-left">
      <div>${label('Mặt hàng')}<select id="uniformLossItem" class="${cls}">${rows.map((r, i) => `<option value="${i}">${escapeHtml(r.name)}${r.size ? `, size ${escapeHtml(r.size)}` : ''} (còn ${r.available.toLocaleString('vi-VN')})</option>`).join('')}</select></div>
      <div class="grid grid-cols-2 gap-3"><div>${label('Số lượng')}<input id="uniformLossQty" type="number" min="1" step="1" class="${cls}"></div>
      <div>${label('Lý do')}<select id="uniformLossReason" class="${cls}">${['Hỏng', 'Mất', 'Lệch kiểm kê', 'Khác'].map(x => `<option>${x}</option>`).join('')}</select></div></div>
      <div>${label('Ghi chú')}<input id="uniformLossNote" maxlength="500" class="${cls}"></div></div>`,
    onConfirm: async () => {
      const val = id => document.getElementById(id).value, row = rows[Number(val('uniformLossItem'))];
      try {
        const { item } = await callRecordAction('uniformStockIns', 'loss', '', { name: row.name, size: row.size, qty: Number(val('uniformLossQty')), reason: val('uniformLossReason'), note: val('uniformLossNote') });
        DB.uniformStockIns.unshift(item);
        logSystemAction('UNIFORM', 'UNIFORM_CENTRAL_LOSS', `Ghi hao hụt kho trung tâm [${item.name} - ${item.size}]: ${-item.qty} (${item.reason})`, 'SUCCESS', item.name);
        renderUniformCentralStockTable(); alert('✅ Đã ghi hao hụt.');
      } catch (err) { reopenUniformDialog(openUniformCentralLoss, err.message); }
    }
  });
}
// ---- Hàng thiếu, hỏng siêu thị báo lúc nhận (v33.44) ----
const uniformItemTitle = d => `${escapeHtml(d.name)}${d.size ? `, size ${escapeHtml(d.size)}` : ''}`;
const uniformDiscrepancyText = d => `${uniformItemTitle(d)}: ${[d.missing ? `thiếu ${d.missing}` : '', d.damaged ? `hỏng ${d.damaged}` : ''].filter(Boolean).join(', ')}`;
function uniformDiscrepancyHTML(r) {
  if (!r.discrepancies?.length) return '';
  const done = r.discrepancyStatus === 'RESOLVED';
  return `<div class="mt-1 text-[11px] rounded border px-2 py-1 ${done ? 'bg-gray-50 border-gray-200 text-gray-700' : 'bg-amber-50 border-amber-200 text-amber-900'}">
    <b>${done ? 'Hàng thiếu, hỏng đã xử lý' : '⚠️ Hàng thiếu, hỏng chờ Hành Chính xử lý'}</b>: ${r.discrepancies.map(d => `${uniformDiscrepancyText(d)}${done ? ` (trả kho ${d.returned}, hao hụt ${d.writtenOff})` : ''}`).join('; ')}.
    Ghi chú: ${escapeHtml(r.discrepancyNote || '')}${done && r.discrepancyResolveNote ? `. Xử lý: ${escapeHtml(r.discrepancyResolveNote)}` : ''}</div>`;
}
function renderUniformDiscrepancies() {
  const box = document.getElementById('uniformDiscrepancyWrap'); if (!box) return;
  const open = (DB.uniformRegistrations || []).filter(r => r.discrepancyStatus === 'OPEN');
  box.classList.toggle('hidden', !open.length);
  box.innerHTML = open.length ? `<div class="font-bold text-amber-900 text-sm">⚠️ Hàng thiếu, hỏng chờ xử lý (${open.length})</div>${open.map(r => `<div class="bg-white border rounded p-2 flex flex-wrap items-center justify-between gap-2 text-xs">
    <div><b>${escapeHtml(r.dept)}</b>, ${escapeHtml(r.periodName || '')}<div>${r.discrepancies.map(uniformDiscrepancyText).join('; ')}</div><div class="text-gray-600">Ghi chú: ${escapeHtml(r.discrepancyNote || '')} (${escapeHtml(r.receivedByName || '')}, ${escapeHtml(r.receivedAt || '')})</div></div>
    <button type="button" data-op="openUniformResolveDiscrepancy" data-arg0="${r.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded font-bold hover:bg-amber-700">Xử Lý</button></div>`).join('')}` : '';
}
function openUniformResolveDiscrepancy(id) {
  const r = (DB.uniformRegistrations || []).find(x => x.id === Number(id)); if (!r) return;
  showConfirmModal({
    title: `Xử Lý Hàng Thiếu, Hỏng: ${r.dept}`, confirmLabel: 'Xác Nhận',
    bodyHTML: `<div class="space-y-3 text-left text-sm"><p>Nhập số trả về kho trung tâm (còn dùng được). Phần còn lại ghi là hao hụt.</p>
      <table class="w-full border-collapse text-xs"><thead><tr class="bg-gray-100"><th class="border p-1.5 text-left">Mặt hàng</th><th class="border p-1.5">Thiếu</th><th class="border p-1.5">Hỏng</th><th class="border p-1.5">Trả về kho</th></tr></thead><tbody>
      ${r.discrepancies.map((d, i) => `<tr><td class="border p-1.5">${uniformItemTitle(d)}</td><td class="border p-1.5 text-center">${d.missing}</td><td class="border p-1.5 text-center">${d.damaged}</td><td class="border p-1.5"><input id="uniformReturn_${i}" type="number" min="0" max="${d.missing + d.damaged}" step="1" value="0" class="w-20 border p-1 rounded"></td></tr>`).join('')}</tbody></table>
      <input id="uniformResolveNote" maxlength="500" placeholder="Ghi chú xử lý (nếu có)" class="w-full border p-2 rounded text-sm"></div>`,
    onConfirm: async () => {
      const items = r.discrepancies.map((d, i) => ({ name: d.name, size: d.size, returned: Number(document.getElementById(`uniformReturn_${i}`).value || 0) }));
      try {
        const { item } = await callRecordAction('uniformRegistrations', r.id, 'resolve-discrepancy', { items, note: document.getElementById('uniformResolveNote').value });
        const at = DB.uniformRegistrations.findIndex(x => x.id === r.id); if (at !== -1) DB.uniformRegistrations[at] = item;
        logSystemAction('UNIFORM', 'RESOLVE_UNIFORM_DISCREPANCY', `Xử lý hàng thiếu, hỏng của ${item.dept} kỳ [${item.periodName}]`, 'SUCCESS', item.periodName);
        renderUniformCentralStockTable(); alert('✅ Đã xử lý.');
      } catch (err) { reopenUniformDialog(() => openUniformResolveDiscrepancy(id), err.message); }
    }
  });
}
function renderUniformCentralStockTable() {
  renderUniformDiscrepancies();
  const tbody = document.getElementById('uniformCentralStockTableBody');
  if (!tbody) return;
  const stock = computeUniformCentralStockClient();
  const rows = Array.from(stock.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi'));
  tbody.innerHTML = rows.length ? rows.map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-1.5">${escapeHtml(r.name)}</td>
      <td class="border p-1.5">${escapeHtml(r.size || '—')}</td>
      <td class="border p-1.5 text-right">${r.stockedIn.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right">${r.lost.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right">${r.allocated.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right">${r.returned.toLocaleString('vi-VN')}</td>
      <td class="border p-1.5 text-right font-bold ${r.available <= 0 ? 'text-red-600' : 'text-green-700'}">${r.available.toLocaleString('vi-VN')}</td>
    </tr>
  `).join('') : `<tr><td colspan="7" class="text-center p-4 text-gray-500 italic">Chưa nhập kho trung tâm mặt hàng nào.</td></tr>`;
  renderUniformStockLog();

}
// ===== Lịch sử nhập kho trung tâm (v33.67) =====
// Một lần nhập = một file (cùng importId) hoặc một lần bấm Nhập Kho; ghi hao hụt cũng là một lần, số âm. Trả các lần đang khớp bộ lọc, mới nhất trước.
let uniformLogOpen = null; // lần nhập đang mở chi tiết
function uniformStockLogRows() {
  const val = (id) => document.getElementById(id)?.value || '', from = val('uniformLogFrom'), to = val('uniformLogTo'), kind = val('uniformLogKind'), words = listFindNorm(val('uniformLogQ')).split(/\s+/).filter(Boolean), day = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''), by = new Map();
  for (const s of sortByCreatedAtDesc(DB.uniformStockIns || [])) {
    const at = parseVNDateTime(s.createdAt) || new Date(s.createdAt || NaN), d = day(Number.isNaN(+at) ? null : at); if ((from && (!d || d < from)) || (to && (!d || d > to)) || (kind && (kind === 'LOSS') !== s.qty < 0)) continue;
    if (!words.every(w => listFindNorm(`${s.name} ${s.size || ''} ${s.creatorName || ''} ${uniformStockInNote(s)}`).includes(w))) continue;
    const key = s.importId ? `f${s.importId}` : `i${s.id}`; if (!by.has(key)) by.set(key, { key, at: s.createdAt, who: s.creatorName || s.creator || '', way: s.qty < 0 ? 'Hao hụt' : s.importId ? 'Nhập bằng file' : 'Nhập tay', items: [] }); by.get(key).items.push(s);
  }
  const size = new Map(); (DB.uniformStockIns || []).forEach(s => { if (s.importId) size.set(`f${s.importId}`, (size.get(`f${s.importId}`) || 0) + 1); });
  return [...by.values()].map(b => ({ ...b, all: size.get(b.key) || b.items.length, items: b.items.sort((x, y) => x.name.localeCompare(y.name, 'vi') || String(x.size || '').localeCompare(String(y.size || ''), 'vi', { numeric: true })), qty: b.items.reduce((t, x) => t + x.qty, 0) }));
}
function filterUniformStockLog() { resetListPage('uniformStockLog'); renderUniformStockLog(); }
function toggleUniformStockLog(key) { uniformLogOpen = uniformLogOpen === key ? null : key; renderUniformStockLog(); }
function renderUniformStockLog() {
  const box = document.getElementById('uniformStockLogBody'); if (!box) return;
  const list = uniformStockLogRows(), lines = list.flatMap(b => b.items), num = (n) => n.toLocaleString('vi-VN'), sum = (f) => lines.filter(f).reduce((t, x) => t + Math.abs(x.qty), 0), admin = currentUser.perms?.admin, td = 'border p-1.5';
  box.innerHTML = `<p class="text-xs text-gray-700" role="status"><b>${list.filter(b => b.way !== 'Hao hụt').length}</b> lần nhập, tổng <b>${num(sum(x => x.qty > 0))}</b> sản phẩm. Hao hụt <b>${num(sum(x => x.qty < 0))}</b>.</p><div id="uniformStockLogTable" class="overflow-x-auto"></div>` + buildPaginationBoxHTML('uniformStockLog', 'renderUniformStockLog');
  const page = paginateList('uniformStockLog', list, 'renderUniformStockLog', 'lần');
  document.getElementById('uniformStockLogTable').innerHTML = `<table class="w-full border-collapse text-xs bg-white"><thead><tr class="bg-gray-100 text-left">${['Lúc', 'Cách Nhập', 'Người Nhập', 'Mặt Hàng', 'Tổng Số Lượng', 'Ghi Chú'].map((t, i) => `<th class="${td} ${i === 4 ? 'text-right' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${page.map(b => {
    const open = uniformLogOpen === b.key, one = b.items.length === 1 ? b.items[0] : null, notes = [...new Set(b.items.map(uniformStockInNote).filter(Boolean))];
    return `<tr class="${open ? 'bg-teal-50' : ''}"><td class="${td} whitespace-nowrap">${escapeHtml(b.at || '')}</td><td class="${td}">${b.way}</td><td class="${td}">${escapeHtml(b.who)}</td><td class="${td}"><button type="button" data-op="toggleUniformStockLog" data-arg0="${escapeHtml(b.key)}" aria-expanded="${open}" class="text-teal-800 font-semibold text-left hover:underline">${open ? '▾' : '▸'} ${one ? escapeHtml(`${one.name} size ${one.size || '—'}`) : `${b.items.length} mặt hàng, size`}</button>${b.items.length < b.all ? `<div class="text-amber-800">Đang lọc: ${b.items.length}/${b.all} dòng của lần này</div>` : ''}</td><td class="${td} text-right font-bold ${b.qty < 0 ? 'text-red-700' : 'text-emerald-800'}">${b.qty > 0 ? '+' : ''}${num(b.qty)}</td><td class="${td}">${escapeHtml(notes.slice(0, 2).join('; '))}${notes.length > 2 ? '…' : ''}</td></tr>`
      + (open ? `<tr class="bg-teal-50"><td colspan="6" class="${td}"><table class="w-full border-collapse bg-white"><thead><tr class="text-left">${['Mặt Hàng', 'Size', 'Số Lượng', 'Ghi Chú', ...(admin ? [''] : [])].map(t => `<th class="${td}">${t}</th>`).join('')}</tr></thead><tbody>${b.items.map(s => `<tr><td class="${td}">${escapeHtml(s.name)}</td><td class="${td}">${escapeHtml(s.size || '—')}</td><td class="${td}">${num(s.qty)}</td><td class="${td}">${escapeHtml(uniformStockInNote(s))}</td>${admin ? `<td class="${td} text-center"><button type="button" data-op="deleteUniformStockInAction" data-arg0="${s.id}" aria-label="Xoá dòng ${escapeHtml(`${s.name} size ${s.size || ''}`)}" class="text-red-600 hover:text-red-800 font-bold">🗑️</button></td>` : ''}</tr>`).join('')}</tbody></table></td></tr>` : '');
  }).join('') || `<tr><td colspan="6" class="text-center p-4 text-gray-600">${(DB.uniformStockIns || []).length ? 'Không có lần nhập nào khớp bộ lọc.' : 'Chưa có lần nhập kho nào.'}</td></tr>`}</tbody></table>`;
}
// Ba trang theo đúng bộ lọc: từng lần nhập, từng dòng, tổng theo mặt hàng.
async function exportUniformStockLog() {
  const list = uniformStockLogRows(); if (!list.length) return alert('Không có lần nhập nào để xuất.');
  const lines = list.flatMap(b => b.items.map(s => ({ at: b.at, way: b.way, who: b.who, name: s.name, size: s.size, qty: s.qty, note: uniformStockInNote(s) }))), total = new Map();
  for (const x of lines) { const k = `${x.name}|||${x.size || ''}`, t = total.get(k) || { name: x.name, size: x.size, times: 0, in: 0, lost: 0 }; if (x.qty > 0) { t.times++; t.in += x.qty; } else t.lost -= x.qty; total.set(k, t); }
  const c = (header, key, width) => ({ header, key, width });
  await downloadMultiSheetXlsxFromServer(`DongPhuc_LichSuNhapKho_${uniformFileDate()}.xlsx`, uniformPackSheets([
    { sheetName: 'Các Lần Nhập', columns: [c('Lúc', 'at', 21), c('Cách Nhập', 'way', 16), c('Người Nhập', 'who', 26), c('Số Dòng', 'n', 10), c('Số Dòng Cả Lần', 'all', 15), c('Tổng Số Lượng', 'qty', 15)], rows: list.map(b => ({ ...b, n: b.items.length })) },
    { sheetName: 'Chi Tiết', columns: [c('Lúc', 'at', 21), c('Cách Nhập', 'way', 16), c('Người Nhập', 'who', 26), c('Mặt Hàng', 'name', 34), c('Size', 'size', 9), c('Số Lượng', 'qty', 11), c('Ghi Chú', 'note', 40)], rows: lines },
    { sheetName: 'Tổng Theo Mặt Hàng', columns: [c('Mặt Hàng', 'name', 34), c('Size', 'size', 9), c('Số Lần Nhập', 'times', 13), c('Đã Nhập', 'in', 11), c('Hao Hụt', 'lost', 11)], rows: [...total.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi') || String(a.size || '').localeCompare(String(b.size || ''), 'vi', { numeric: true })) }
  ]));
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
  `).join('') : `<div class="col-span-full text-gray-500 italic">Chưa có mặt hàng nào trong Danh Mục Đồng Phục — bấm "+ Thêm Mặt Hàng" hoặc "Nhập Excel" ở tab con "📋 Danh Mục" phía trên để thêm trước.</div>`;
}
function toggleUniformRegPeriodCatalogItem(key) {
  if (uniformRegPeriodCatalogSelection.has(key)) uniformRegPeriodCatalogSelection.delete(key);
  else uniformRegPeriodCatalogSelection.add(key);
}
let uniformRegPeriodEditId = null; // đang sửa kỳ nào; null là tạo mới
function editUniformRegPeriodAction(id) { openUniformRegPeriodForm(id); document.getElementById('uniformRegPeriodFormWrap').scrollIntoView({ block: 'nearest' }); }
function openUniformRegPeriodForm(id) {
  const p = (DB.uniformRegPeriods || []).find(x => x.id === Number(id)) || null; uniformRegPeriodEditId = p ? p.id : null;
  document.getElementById('uniformRegPeriodName').value = p?.name || '';
  document.getElementById('uniformRegPeriodDeadline').value = p?.regDeadline || '';
  document.getElementById('uniformRegPeriodNote').value = p?.note || ''; document.getElementById('uniformRegPeriodExtra').checked = !!p?.allowExtra;
  document.getElementById('btnUniformRegPeriodSubmit').textContent = p ? '💾 Lưu Thay Đổi' : '🚀 Mở Kỳ Đăng Ký';
  uniformRegPeriodCatalogSelection = new Set((p?.catalogItems || []).map(it => `${it.name}|||${it.size}`));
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
    allowExtra: document.getElementById('uniformRegPeriodExtra').checked,
    catalogItems
  };
  if (uniformRegPeriodEditId) {
    const editId = uniformRegPeriodEditId; let d;
    try { d = await callRecordAction('uniformRegPeriods', editId, 'update', payload); } catch (err) { return alert(`⛔ ${err.message}`); }
    putUniformRegPeriod(d.item, d.registrations);
    logSystemAction('UNIFORM', 'EDIT_UNIFORM_REG_PERIOD', `Sửa kỳ đăng ký đồng phục [${d.item.name}]`, 'SUCCESS', d.item.name);
    alert('✅ Đã lưu kỳ đăng ký!'); return closeUniformRegPeriodForm();
  }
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
  refreshUniformDashboardIfVisible();
  const progressSel = document.getElementById('uniformRegProgressPeriod');
  if (progressSel) { progressSel.value = String(newPeriod.id); renderUniformRegProgress(); }
}
// Cập nhật kỳ và các phiếu vừa đổi rồi vẽ lại mọi chỗ dùng tới.
function putUniformRegPeriod(period, regs = []) {
  const at = DB.uniformRegPeriods.findIndex(x => x.id === period?.id); if (at !== -1) DB.uniformRegPeriods[at] = period;
  for (const r of regs) { const i = DB.uniformRegistrations.findIndex(x => x.id === r.id); if (i >= 0) DB.uniformRegistrations[i] = r; else DB.uniformRegistrations.push(r); }
  renderUniformRegPeriodsList(); renderUniformRegisterPeriodOptions(); renderUniformReconcilePeriodOptions();
}
function reopenUniformRegPeriodAction(id) {
  const p = DB.uniformRegPeriods.find(x => x.id === id); if (!p) return;
  const s = uniformAllocState(p), list = (l) => (l.length ? l.map(escapeHtml).join(', ') : 'không có');
  showConfirmModal({
    title: 'Mở Lại Kỳ Đăng Ký',
    bodyHTML: `<div class="text-left space-y-2 text-sm"><p>Mở lại kỳ <b>${escapeHtml(p.name)}</b> để siêu thị chưa đăng ký đăng ký tiếp.</p>
      <p>Đã phân bổ (${s.done.length}): ${list(s.done)}</p><p>Chưa đăng ký (${s.none.length}): ${list(s.none)}</p>
      <label class="block font-semibold">Hạn đăng ký mới (để trống thì mở tới khi đóng tay)<input type="date" id="uniformReopenDeadline" value="${uniformToday(7)}" min="${uniformToday()}" class="w-full border p-2 rounded mt-1 font-normal"></label>
      <div class="border border-teal-300 bg-teal-50 rounded p-3"><label class="flex gap-2 items-start font-semibold"><input type="checkbox" id="uniformReopenExtra" class="w-4 h-4 mt-0.5"><span>Cho siêu thị đã phân bổ đăng ký thêm mặt hàng</span></label><p class="text-gray-700 mt-1 ml-6">Đăng ký thêm là phiếu riêng (đợt 2, 3...). Phiếu cũ và số đã cấp giữ nguyên.</p>${p.allowExtra ? '<p class="text-amber-900 font-semibold mt-1 ml-6">Lần mở trước kỳ này cho đăng ký thêm. Không tích lại thì mục này tắt.</p>' : ''}</div></div>`,
    confirmLabel: 'Mở Lại Kỳ',
    onConfirm: async () => {
      let d; try { d = await callRecordAction('uniformRegPeriods', id, 'reopen', { newDeadline: document.getElementById('uniformReopenDeadline')?.value || '', allowExtra: !!document.getElementById('uniformReopenExtra')?.checked }); } catch (err) { return alert(`⛔ ${err.message}`); }
      putUniformRegPeriod(d.item); logSystemAction('UNIFORM', 'REOPEN_UNIFORM_REG_PERIOD', `Mở lại kỳ đăng ký đồng phục [${p.name}]`, 'SUCCESS', p.name); alert('✅ Đã mở lại kỳ đăng ký!');
    }
  });
}
function uniformRegPeriodStatusBadge(period) {
  return isUniformRegPeriodClosedClient(period)
    ? `<span class="px-2 py-0.5 bg-slate-200 text-slate-700 rounded font-bold text-[11px]">🔒 Đã đóng</span>`
    : `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-[11px]">🟢 Đang mở${period.regDeadline ? ` (hạn ${escapeHtml(formatDateVN(period.regDeadline))})` : ''}</span>`;
}
function renderUniformRegPeriodsList() {
  renderUniformRegLog();
  const wrap = document.getElementById('uniformRegPeriodsListWrap');
  if (!wrap) return;
  const periods = sortByCreatedAtDesc(DB.uniformRegPeriods || []);
  if (!periods.length) {
    wrap.innerHTML = `<div class="text-center p-4 text-gray-500 italic bg-white rounded border">Chưa có kỳ đăng ký nào.</div>`;
    return;
  }
  wrap.innerHTML = periods.map(p => {
    const regsOfPeriod = (DB.uniformRegistrations || []).filter(r => r.periodId === p.id);
    const submittedCount = regsOfPeriod.filter(r => r.status === 'SUBMITTED').length, state = uniformAllocState(p);
    const closedNow = isUniformRegPeriodClosedClient(p);
    return `
    <div class="bg-white p-3 rounded border">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <div class="font-bold text-teal-800 text-sm">${escapeHtml(p.name)}</div>
          <div class="mt-0.5">${uniformRegPeriodStatusBadge(p)}</div>
          <div class="text-[11px] text-gray-600 mt-0.5">${regsOfPeriod.length ? `<button type="button" data-op="goUniformRegLog" data-arg0="${p.id}" class="text-teal-800 font-semibold underline">${new Set(regsOfPeriod.map(r => r.dept)).size} siêu thị đã đăng ký</button>` : '0 siêu thị đã đăng ký'}${state.done.length ? `, ${state.done.length} đã phân bổ` : ''}${state.short.length ? `, ${state.short.length} còn thiếu hàng` : ''}${p.note ? ` — ${escapeHtml(p.note)}` : ''}</div>${!closedNow && p.allowExtra ? '<div class="text-[11px] text-teal-800 font-semibold mt-0.5">Siêu thị đã phân bổ được đăng ký thêm</div>' : ''}
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          ${!closedNow ? `<button type="button" data-op="closeUniformRegPeriodAction" data-arg0="${p.id}" class="bg-slate-600 text-white px-3 py-1 rounded text-xs font-bold hover:bg-slate-700">🔒 Đóng Sớm</button><button type="button" data-op="editUniformRegPeriodAction" data-arg0="${p.id}" class="border px-3 py-1 rounded text-xs font-bold hover:bg-gray-50">✏️ Sửa</button>` : `<button type="button" data-op="reopenUniformRegPeriodAction" data-arg0="${p.id}" class="bg-teal-700 text-white px-3 py-1 rounded text-xs font-bold hover:bg-teal-800">🔓 Mở Lại Kỳ</button>`}
          ${submittedCount || state.short.length ? `<button type="button" data-op="goUniformReconcile" data-arg0="${p.id}" class="bg-indigo-700 text-white px-3 py-1 rounded text-xs font-bold hover:bg-indigo-800">⚖️ Phân Bổ${submittedCount ? ` (${submittedCount} chờ)` : ' Tiếp'}</button>` : ''}
          ${currentUser.perms?.admin ? `<button type="button" data-op="deleteUniformRegPeriodAction" data-arg0="${p.id}" class="text-red-600 hover:text-red-800 text-xs font-bold">🗑️ Xóa</button>` : ''}
        </div>
      </div>
    </div>
  `; }).join('');
}
function closeUniformRegPeriodAction(id) {
  showConfirmModal({
    title: 'Đóng Kỳ Đăng Ký Sớm',
    bodyHTML: 'Đóng kỳ đăng ký này ngay? Siêu thị sẽ không đăng ký, sửa đăng ký được nữa. Cần nhận thêm đăng ký thì mở lại kỳ.',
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
  renderPaneBar('uniform');
}
function renderUniformRegisterForm() {
  const body = document.getElementById('uniformRegisterFormBody');
  const sel = document.getElementById('uniformRegisterPeriodSelect');
  if (!body || !sel) return;
  const periodId = Number(sel.value);
  if (!periodId) { body.innerHTML = ''; return; }
  const period = (DB.uniformRegPeriods || []).find(p => p.id === periodId);
  if (!period) { body.innerHTML = ''; return; }
  const { existing, last, extra } = uniformMyRegOf(period);
  if (last && !existing && !extra) {
    body.innerHTML = `<div class="bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3 rounded">Siêu thị bạn đã được xác nhận cấp phát/nhận hàng cho kỳ này — không sửa lại đăng ký được nữa. <button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${last.id}" class="underline font-bold">🖨️ Xem Phiếu</button></div>`;
    return;
  }
  const isEdit = !!existing;
  uniformRegisterDraft = {};
  for (const it of (period.catalogItems || [])) uniformRegisterDraft[`${it.name}|||${it.size}`] = 0;
  if (existing) for (const it of (existing.items || [])) uniformRegisterDraft[`${it.name}|||${it.size}`] = it.qty;
  // Đăng ký thêm (v33.74): cho thấy số đã đăng ký và đã cấp ở các phiếu trước của kỳ này.
  const past = extra ? (DB.uniformRegistrations || []).filter(r => r.periodId === periodId && r.dept === currentUser.dept && r.status !== 'SUBMITTED') : [], sumOf = (l, it) => l.filter(x => x.name === it.name && (x.size || '') === (it.size || '')).reduce((t, x) => t + x.qty, 0);
  const pastCells = (it) => (extra ? [sumOf(past.filter(r => !r.supplementOf).flatMap(r => r.items || []), it), sumOf(past.flatMap(r => r.adjustedItems || []), it)].map(n => `<td class="border p-1.5 text-right">${n || '—'}</td>`).join('') : '');
  body.innerHTML = `
    ${extra ? `<div class="bg-teal-50 border border-teal-300 text-teal-900 text-xs p-3 rounded mb-2"><b>Siêu thị đã được phân bổ trong kỳ này.</b> Kỳ cho đăng ký thêm: chỉ nhập phần cần thêm ngoài số đã đăng ký, hệ thống gửi thành phiếu đợt ${extra}. Phiếu cũ giữ nguyên, phần còn thiếu của phiếu cũ do Hành Chính phân bổ tiếp. <button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${last.id}" class="underline font-bold">🖨️ Xem Phiếu Trước</button></div>` : ''}
    <table class="w-full border-collapse text-xs bg-white">
      <thead><tr class="bg-gray-100 text-left"><th class="border p-1.5">Mặt Hàng</th><th class="border p-1.5">Size</th>${extra ? '<th class="border p-1.5 text-right">Đã Đăng Ký</th><th class="border p-1.5 text-right">Đã Cấp</th>' : ''}<th class="border p-1.5 w-32">${extra ? 'Đăng Ký Thêm' : 'Số Lượng'}</th></tr></thead>
      <tbody>
        ${(period.catalogItems || []).map(it => {
          const key = `${it.name}|||${it.size}`;
          return `<tr><td class="border p-1.5">${escapeHtml(it.name)}</td><td class="border p-1.5">${escapeHtml(it.size)}</td>${pastCells(it)}
            <td class="border p-1.5"><input type="number" min="0" value="${uniformRegisterDraft[key] || 0}" data-op-input="updateUniformRegisterQty" data-arg0="${escapeHtml(key)}" data-arg-value="1" class="w-full border p-1 text-xs"></td></tr>`;
        }).join('')}
      </tbody>
    </table>
    ${extra ? `<label class="block text-xs font-semibold mt-2">Lý do đăng ký thêm *<input type="text" id="uniformExtraReason" maxlength="500" value="${escapeHtml(existing?.extraReason || '')}" class="w-full border p-1.5 rounded mt-1 font-normal"></label>` : ''}
    <button type="button" data-op="submitUniformRegistration" data-arg0="${periodId}" class="mt-2 bg-emerald-600 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">${isEdit ? '💾 Cập Nhật Đăng Ký' : extra ? `✅ Gửi Đăng Ký Thêm (đợt ${extra})` : '✅ Gửi Đăng Ký'}</button>
  `;
}
// Phiếu của siêu thị tôi trong kỳ: existing = đang chờ phân bổ (sửa được), last = phiếu gần nhất, extra = số đợt nếu đang ở lượt đăng ký thêm.
function uniformMyRegOf(period) {
  const own = (DB.uniformRegistrations || []).filter(r => r.periodId === period.id && r.dept === currentUser.dept && !r.supplementOf).sort((a, b) => (a.extraRound || 1) - (b.extraRound || 1)), existing = own.find(r => r.status === 'SUBMITTED'), done = own.filter(r => r.status !== 'SUBMITTED');
  return { existing, last: done.at(-1), extra: existing ? existing.extraRound || 0 : done.length && period.allowExtra ? (done.at(-1).extraRound || 1) + 1 : 0 };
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
  const { existing, extra } = uniformMyRegOf(DB.uniformRegPeriods.find(p => p.id === periodId)), more = extra ? { extraReason: document.getElementById('uniformExtraReason').value.trim() } : {};
  if (extra && !more.extraReason) return alert('Vui lòng nhập lý do đăng ký thêm!');
  let result;
  try {
    if (existing) {
      result = await callRecordAction('uniformRegistrations', existing.id, 'update', { items, ...more });
    } else {
      result = await callCreateAction('uniformRegistrations', { periodId, items, ...more });
    }
  } catch (err) { return alert(`⛔ ${err.message}`); }
  const idx = DB.uniformRegistrations.findIndex(x => x.id === result.item.id);
  if (idx >= 0) DB.uniformRegistrations[idx] = result.item; else DB.uniformRegistrations.push(result.item);
  logSystemAction('UNIFORM', 'SUBMIT_UNIFORM_REGISTRATION', `Đăng ký ${extra ? `thêm đợt ${extra} ` : ''}đồng phục kỳ [${result.item.periodName}]`, 'SUCCESS', result.item.periodName);
  alert(extra ? `✅ Đã gửi đăng ký thêm đợt ${extra}!` : '✅ Đã gửi đăng ký đồng phục!');
  renderUniformRegisterForm();
  renderUniformMyRegistrations();
  refreshUniformDashboardIfVisible();
}
function renderUniformMyRegistrations() {
  const tbody = document.getElementById('uniformMyRegistrationsBody');
  if (!tbody) return;
  const rows = sortByCreatedAtDesc((DB.uniformRegistrations || []).filter(r => r.dept === currentUser.dept));
  tbody.innerHTML = rows.length ? rows.map(r => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-1.5">${escapeHtml(uniformRegTitle(r))}</td>
      <td class="border p-1.5">${uniformItemsSummary(r.supplementOf ? r.adjustedItems : r.items)}</td>
      <td class="border p-1.5">${uniformRegStatusBadge(r.status)}</td>
      <td class="border p-1.5 text-center"><button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline text-xs font-bold">🖨️ Phiếu</button></td>
    </tr>
  `).join('') : `<tr><td colspan="4" class="text-center p-4 text-gray-500 italic">Chưa có đăng ký nào.</td></tr>`;
  renderPaneBar('uniform');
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
let uniformReconcileNewDepts = new Set(); // siêu thị đăng ký sau khi Hành Chính đã mở kỳ này: chỉ gắn nhãn Mới, không tự chọn

function renderUniformReconcilePeriodOptions() {
  const sel = document.getElementById('uniformReconcilePeriodSelect');
  if (!sel) return;
  const prev = sel.value;
  // Mọi kỳ có siêu thị đăng ký đều chọn được, đang mở hay đã đóng (v33.66).
  const candidates = sortByCreatedAtDesc((DB.uniformRegPeriods || []).filter(p => (DB.uniformRegistrations || []).some(r => r.periodId === p.id)));
  sel.innerHTML = `<option value="">${candidates.length ? '-- Chọn kỳ --' : 'Chưa có kỳ nào có siêu thị đăng ký'}</option>` +
    candidates.map(p => { const s = uniformAllocState(p), note = [isUniformRegPeriodClosedClient(p) ? 'đã đóng' : 'đang mở', s.wait.length ? `${s.wait.length} chờ phân bổ` : '', s.short.length ? `${s.short.length} còn thiếu` : ''].filter(Boolean).join(', '); return `<option value="${p.id}">${escapeHtml(p.name)} (${note})</option>`; }).join('');
  if (candidates.some(p => String(p.id) === prev)) sel.value = prev;
  renderUniformReconcile();
  refreshUniformDashboardIfVisible();
  renderPaneBar('uniform');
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
    body.innerHTML = (period ? uniformAllocStatusHTML(period) : '') + `<div class="text-gray-600 text-xs bg-white p-3 rounded border mt-3">Không còn đăng ký nào đang chờ xác nhận cấp phát cho kỳ này.</div>` + (period ? uniformMoreHTML(period) : '');
    uniformReconcileDraft = {};
    return;
  }
  const firstOpen = uniformReconcileDraft.__periodId !== periodId;
  if (firstOpen) {
    uniformReconcileNewDepts = new Set();
    uniformReconcileDraft = { __periodId: periodId };
    uniformReconcileOriginal = {};
    uniformReconcileSelectedDepts = new Set(); // siêu thị mới nạp bên dưới đều được chọn sẵn
  } else {
    for (const d of Object.keys(uniformReconcileDraft)) if (d !== '__periodId' && !regs.some(r => r.dept === d)) { delete uniformReconcileDraft[d]; delete uniformReconcileOriginal[d]; }
    // Kỳ không đổi nhưng danh sách siêu thị còn SUBMITTED có thể đã thu hẹp (sau 1 đợt xác nhận trước
    // đó) — bỏ các dept không còn trong `regs` khỏi tập đã chọn, tránh gửi tên siêu thị "ma" lên server.
    for (const d of [...uniformReconcileSelectedDepts]) if (!regs.some(r => r.dept === d)) uniformReconcileSelectedDepts.delete(d);
  }
  // Kỳ còn mở: siêu thị đăng ký thêm hoặc sửa đăng ký thì nạp số mới, siêu thị khác giữ số đang chỉnh.
  for (const r of regs) {
    const now = {}; for (const it of (r.items || [])) { const k = `${it.name}|||${it.size}`; now[k] = (now[k] || 0) + it.qty; } // dữ liệu cũ có thể có hai dòng trùng, cộng dồn như máy chủ
    if (JSON.stringify(uniformReconcileOriginal[r.dept]) === JSON.stringify(now)) continue;
    if (!uniformReconcileOriginal[r.dept]) (firstOpen ? uniformReconcileSelectedDepts : uniformReconcileNewDepts).add(r.dept);
    const mine = []; for (const it of (r.adjustedItems || [])) { const x = mine.find(y => y.name === it.name && y.size === it.size); if (x) x.qty += it.qty; else mine.push({ ...it }); }
    uniformReconcileOriginal[r.dept] = now; uniformReconcileDraft[r.dept] = mine;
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
      if (uniformReconcileSelectedDepts.has(dept)) total += qty; // chỉ cộng siêu thị được chọn lượt này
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
  body.innerHTML = uniformAllocStatusHTML(period) + `
    <h4 class="font-bold text-sm text-gray-800 mt-4">Siêu thị chờ phân bổ (${regs.length})</h4>
    <div class="flex items-center gap-2 flex-wrap bg-white p-3 rounded border">
      <button type="button" data-op="checkUniformReconcileWarehouse" class="bg-amber-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-700">🔍 Kiểm Tra Kho</button>
      <button type="button" data-op="autoUniformReconcileAdjust" class="bg-teal-700 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-teal-800">⚖️ Tự Động Điều Chỉnh</button>
      <button type="button" data-op="resetUniformReconcileAdjust" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300">↺ Khôi Phục Số Đăng Ký Gốc</button>
    </div>
    <div id="uniformReconcileCheckResult"></div>
    ${regs.some(r => r.extraRound) ? `<ul class="bg-white p-3 rounded border text-xs space-y-1">${regs.filter(r => r.extraRound).map(r => `<li><b>${escapeHtml(r.dept)}</b> đăng ký thêm đợt ${r.extraRound}. Lý do: ${escapeHtml(r.extraReason || '')}</li>`).join('')}</ul>` : ''}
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
          ${depts.map(d => `<th class="border p-1.5"><label class="flex items-center gap-1 cursor-pointer"><input type="checkbox" ${uniformReconcileSelectedDepts.has(d) ? 'checked' : ''} data-op-change="toggleUniformReconcileDeptSelect" data-arg0="${escapeHtml(d)}"> ${escapeHtml(d)}${uniformExtraTag(periodId, d)}${uniformReconcileNewDepts.has(d) ? ' <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">Mới</span>' : ''}</label></th>`).join('')}
          <th class="border p-1.5 text-right">Tổng Đã Chọn</th><th class="border p-1.5 text-right">Kho Còn</th><th class="border p-1.5">Trạng Thái</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="bg-white p-3 rounded border">
      <button type="button" data-op="confirmUniformReconcileAllocation" data-arg0="${periodId}" ${selectedCount ? '' : 'disabled'} class="bg-emerald-600 text-white px-4 py-2 rounded text-sm font-bold hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed">${confirmLabel}</button>
      ${selectedCount ? '' : '<div class="text-[11px] text-gray-500 mt-1">Chọn ít nhất 1 siêu thị để xác nhận cấp phát.</div>'}
    </div>
  ` + uniformMoreHTML(period);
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
  // Vẽ lại bảng thì ô đang gõ bị thay bằng ô mới: đưa con trỏ về cuối ô đó để gõ tiếp được.
  const el = [...document.querySelectorAll('#uniformReconcileBody input[data-op-input="updateUniformReconcileQty"]')].find(x => x.dataset.arg0 === dept && x.dataset.arg1 === key);
  if (el) { el.focus({ preventScroll: true }); el.type = 'text'; el.setSelectionRange(el.value.length, el.value.length); el.type = 'number'; }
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
      if (dept === '__periodId' || !uniformReconcileSelectedDepts.has(dept)) continue;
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
      if (dept === '__periodId' || !uniformReconcileSelectedDepts.has(dept)) continue;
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
    await callRecordAction('uniformRegPeriods', periodId, 'save-adjustments', { adjustments, seen: uniformReconcileOriginal });
  } catch (err) { return alert(`⛔ Lỗi khi lưu điều chỉnh: ${err.message}`); }
  const allDepts = Object.keys(adjustments);
  const selectedDepts = allDepts.filter(d => uniformReconcileSelectedDepts.has(d));
  if (!selectedDepts.length) return alert('⛔ Vui lòng chọn ít nhất 1 siêu thị để xác nhận cấp phát.');
  const isPartial = selectedDepts.length < allDepts.length, before = uniformAllocState(DB.uniformRegPeriods.find(p => p.id === periodId) || {}), seen = Object.fromEntries(selectedDepts.map(d => [d, uniformReconcileOriginal[d]]));
  showConfirmModal({
    title: 'Xác Nhận Cấp Phát',
    bodyHTML: (isPartial
      ? `Xác nhận cấp phát theo đúng số lượng đang hiển thị cho <b>${selectedDepts.length}/${allDepts.length} siêu thị đã chọn</b>? Tồn kho trung tâm sẽ bị trừ ngay cho các siêu thị này, siêu thị sẽ thấy phần của mình để xác nhận nhận hàng. ${allDepts.length - selectedDepts.length} siêu thị chưa chọn vẫn giữ nguyên "Chờ đối soát" để xác nhận cấp phát ở đợt sau.`
      : 'Xác nhận cấp phát theo đúng số lượng đang hiển thị cho TẤT CẢ siêu thị của kỳ này? Tồn kho trung tâm sẽ bị trừ ngay, các siêu thị sẽ thấy phần của mình để xác nhận nhận hàng.')
      + `<p class="mt-2">Phân bổ lượt này: <b>${selectedDepts.map(escapeHtml).join(', ')}</b>.</p>`
      + (before.done.length ? `<p class="mt-2">Đã phân bổ trước đó: ${before.done.map(escapeHtml).join(', ')}.</p>` : ''),
    confirmLabel: 'Xác Nhận Cấp Phát',
    onConfirm: async () => {
      let result;
      try { result = await callRecordAction('uniformRegPeriods', periodId, 'confirm-allocation', { depts: selectedDepts, adjustments, seen }); }
      catch (err) { return alert(`⛔ ${err.message}`); }
      const pIdx = DB.uniformRegPeriods.findIndex(x => x.id === periodId);
      if (pIdx !== -1) DB.uniformRegPeriods[pIdx] = result.period;
      for (const reg of (result.registrations || [])) {
        const rIdx = DB.uniformRegistrations.findIndex(x => x.id === reg.id);
        if (rIdx >= 0) DB.uniformRegistrations[rIdx] = reg;
      }
      logSystemAction('UNIFORM', 'CONFIRM_UNIFORM_REG_ALLOCATION', `Xác nhận cấp phát kỳ đăng ký [${result.period.name}] (${selectedDepts.length}/${allDepts.length} siêu thị)`, 'SUCCESS', result.period.name);
      alert(isPartial ? '✅ Đã xác nhận cấp phát cho các siêu thị đã chọn! Siêu thị chưa chọn sẽ xác nhận ở đợt sau.' : '✅ Đã xác nhận cấp phát! Các siêu thị có thể xác nhận nhận hàng.');
      // Siêu thị còn lại giữ số đang chỉnh và chưa được chọn: lượt sau do Hành Chính tự chọn.
      uniformReconcileSelectedDepts = new Set();
      renderUniformCentralStockTable();
      renderUniformRegPeriodsList();
      renderUniformReconcilePeriodOptions();
    }
  });
}

// ===== Tình hình phân bổ và phân bổ tiếp cho siêu thị còn thiếu (v33.66) =====
const uniformRegTitle = (r) => `${r.periodName || ''}${r.supplementOf ? ` — phân bổ tiếp đợt ${r.round}` : r.extraRound ? ` — đăng ký thêm đợt ${r.extraRound}` : ''}`;
// Khớp openShortfall() ở lib/uniformCentralRegistration.js: số đăng ký gốc trừ số đã cấp, phiếu đã nhận xong thì tính số nhận tốt, trừ phần đã chốt không cấp thêm.
function uniformShortfall(periodId) {
  const waived = new Map(((DB.uniformRegPeriods || []).find(p => p.id === periodId)?.noMore?.lines || []).map(x => [uniformMoreKey(x), x.qty]));
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === periodId), key = (it) => `${it.name}|||${it.size || ''}`, out = [];
  const add = (m, items) => { for (const it of items || []) m.set(key(it), (m.get(key(it)) || 0) + it.qty); return m; };
  const allotted = regs.filter(r => r.status !== 'SUBMITTED');
  for (const dept of new Set(allotted.filter(r => !r.supplementOf).map(r => r.dept))) {
    const all = allotted.filter(r => r.dept === dept), given = new Map(); all.forEach(r => add(given, r.status === 'RECEIVED' && r.discrepancyStatus !== 'OPEN' ? (r.receivedItems || r.adjustedItems) : r.adjustedItems));
    for (const [k, qty] of add(new Map(), all.filter(r => !r.supplementOf).flatMap(r => r.items || []))) { const done = given.get(k) || 0, at = k.indexOf('|||'); if (qty > done) out.push({ dept, name: k.slice(0, at), size: k.slice(at + 3), registered: qty, given: done, missing: qty - done }); }
  }
  return out.map(x => ({ ...x, missing: x.missing - (waived.get(uniformMoreKey(x)) || 0) })).filter(x => x.missing > 0).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.name.localeCompare(b.name, 'vi') || a.size.localeCompare(b.size, 'vi', { numeric: true }));
}
function uniformAllocState(period) {
  const regs = (DB.uniformRegistrations || []).filter(r => r.periodId === period.id), uniq = (l) => [...new Set(l)].sort((a, b) => a.localeCompare(b, 'vi')), all = new Set(regs.map(r => r.dept));
  const short = uniq(uniformShortfall(period.id).map(x => x.dept)), done = uniq(regs.filter(r => r.status !== 'SUBMITTED').map(r => r.dept));
  const stopped = uniq((period.noMore?.lines || []).map(x => x.dept)).filter(d => done.includes(d) && !short.includes(d));
  return { done, short, stopped, full: done.filter(d => !short.includes(d) && !stopped.includes(d)), wait: uniq(regs.filter(r => r.status === 'SUBMITTED').map(r => r.dept)), none: uniq((DB.stores || []).filter(s => !all.has(s))) };
}
// Nhãn cho phiếu đăng ký thêm đang chờ phân bổ của một siêu thị.
function uniformExtraTag(periodId, dept) { const n = (DB.uniformRegistrations || []).find(r => r.periodId === periodId && r.dept === dept && r.status === 'SUBMITTED')?.extraRound; return n ? ` (đăng ký thêm đợt ${n})` : ''; }
function uniformAllocStatusHTML(period) {
  const s = uniformAllocState(period), open = !isUniformRegPeriodClosedClient(period), row = (label, cls, l) => `<li class="flex flex-wrap gap-x-2 py-1.5 border-t"><b class="${cls} w-44 shrink-0">${label} (${l.length})</b><span class="min-w-0 flex-1">${l.length ? l.map(escapeHtml).join(', ') : 'không có'}</span></li>`;
  return `<section class="bg-white rounded border p-3 text-xs"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><div class="flex flex-wrap items-center gap-2"><h4 class="font-bold text-sm text-gray-800">Tình hình phân bổ</h4>${uniformRegPeriodStatusBadge(period)}</div><button type="button" data-op="refreshUniformReconcile" data-arg-el="0" class="border px-3 py-1 rounded font-bold hover:bg-gray-50">🔄 Làm Mới</button></div>
    <ul>${row('Đã phân bổ đủ', 'text-emerald-800', s.full)}${row('Đã phân bổ, còn thiếu', 'text-red-700', s.short)}${s.stopped.length ? row('Không phân bổ thêm', 'text-gray-700', s.stopped) : ''}${row('Chờ phân bổ', 'text-amber-800', s.wait.map(d => `${d}${uniformExtraTag(period.id, d)}`))}${row('Chưa đăng ký', 'text-gray-700', s.none)}</ul>
    ${s.done.length && (s.wait.length || s.short.length) ? `<p class="mt-2 rounded border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 font-semibold">Kỳ này đã phân bổ cho ${s.done.length} siêu thị. ${s.wait.length ? `Còn ${s.wait.length} siêu thị chờ phân bổ. ` : ''}${s.short.length ? `Còn ${s.short.length} siêu thị chưa đủ hàng. ` : ''}Chọn siêu thị bên dưới nếu muốn phân bổ tiếp.</p>` : ''}
    ${period.noMore?.lines?.length ? `<div class="mt-2 rounded border bg-gray-50 px-3 py-2 text-gray-700"><div class="flex flex-wrap items-center justify-between gap-2"><b>Đã chốt không phân bổ thêm</b><button type="button" data-op="openUniformNoMore" data-arg0="${period.id}" data-arg1="resume" class="border px-3 py-1 rounded font-bold bg-white hover:bg-gray-50">Cho Phân Bổ Lại</button></div><ul class="mt-1 list-disc pl-5">${[...new Map(period.noMore.lines.map(x => [x.dept, x])).values()].map(x => `<li><b>${escapeHtml(x.dept)}</b>: ${escapeHtml(x.byName || '')}, ${escapeHtml(x.at || '')}${x.note ? `. Lý do: ${escapeHtml(x.note)}` : ''}${s.short.includes(x.dept) ? '. Sau đó thiếu thêm hàng, phần thiếu thêm ở bảng bên dưới' : ''}</li>`).join('')}</ul></div>` : ''}
    ${open ? '<p class="mt-2 text-gray-600">Kỳ đang mở: siêu thị khác vẫn đăng ký được và sẽ hiện ở mục Chờ phân bổ.</p>' : ''}</section>`;
}
async function refreshUniformReconcile(btn) { await refreshModuleScreen(btn, () => { renderUniformCentralStockTable(); renderUniformRegPeriodsList(); renderUniformReconcilePeriodOptions(); }, { lazyGroup: 'uniform' }); }
async function goUniformReconcile(id) { setPane('uniform', 'RECONCILE'); const sel = document.getElementById('uniformReconcilePeriodSelect'); renderUniformReconcilePeriodOptions(); sel.value = String(id); renderUniformReconcile(); }
let uniformMoreDraft = {}; // "siêu thị|||mặt hàng|||size" -> số cấp thêm đang gõ
const uniformMoreKey = (x) => `${x.dept}|||${x.name}|||${x.size}`, uniformMoreQty = (periodId, x) => (uniformMoreDraft.__periodId === periodId ? Math.min(uniformMoreDraft[uniformMoreKey(x)] || 0, x.missing) : 0);
function uniformMoreHTML(period) {
  const rows = uniformShortfall(period.id); if (!rows.length) return '';
  const central = computeUniformCentralStockClient(), left = (x) => Math.max(0, central.get(`${x.name}|||${x.size}`)?.available ?? 0);
  return `<section class="mt-4 space-y-2"><h4 class="font-bold text-sm text-gray-800">Phân bổ tiếp cho siêu thị còn thiếu</h4><p class="text-xs text-gray-600">Nhập số cấp thêm ở dòng muốn phân bổ tiếp, để 0 thì bỏ qua. Mỗi siêu thị có một phiếu riêng để xác nhận nhận hàng.</p>
    <div class="overflow-x-auto bg-white rounded border"><table class="w-full border-collapse text-xs"><thead><tr class="bg-gray-100 text-left">${['Siêu Thị', 'Mặt Hàng', 'Size', 'Đăng Ký', 'Đã Cấp', 'Còn Thiếu', 'Kho Còn', 'Cấp Thêm'].map((t, i) => `<th class="border p-1.5 ${i > 2 ? 'text-right' : ''}">${t}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(x => `<tr><td class="border p-1.5 font-semibold">${escapeHtml(x.dept)}</td><td class="border p-1.5">${escapeHtml(x.name)}</td><td class="border p-1.5">${escapeHtml(x.size)}</td><td class="border p-1.5 text-right">${x.registered}</td><td class="border p-1.5 text-right">${x.given}</td><td class="border p-1.5 text-right font-bold text-red-700">${x.missing}</td><td class="border p-1.5 text-right">${left(x)}</td><td class="border p-1 text-right"><input type="number" min="0" max="${x.missing}" value="${uniformMoreQty(period.id, x)}" data-op-input="setUniformMoreQty" data-arg0="${escapeHtml(uniformMoreKey(x))}" data-arg-value="1" aria-label="Cấp thêm ${escapeHtml(`${x.name} size ${x.size} cho ${x.dept}`)}" class="uniform-more w-20 border p-1 text-right"></td></tr>`).join('')}</tbody></table></div>
    <div class="flex flex-wrap gap-2"><button type="button" data-op="fillUniformMore" class="border px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-50">Điền Theo Kho Còn</button><button type="button" data-op="confirmUniformMore" data-arg0="${period.id}" class="bg-emerald-700 text-white px-4 py-1.5 rounded text-xs font-bold hover:bg-emerald-800">✅ Phân Bổ Tiếp</button><button type="button" data-op="openUniformNoMore" data-arg0="${period.id}" class="border border-red-300 text-red-800 px-4 py-1.5 rounded text-xs font-bold hover:bg-red-50">Không Phân Bổ Thêm</button></div></section>`;
}
// Chốt không phân bổ thêm cho siêu thị còn thiếu (v33.70), hoặc cho phân bổ lại. Chọn từng siêu thị, mặc định chọn hết.
function openUniformNoMore(periodId, mode) {
  const p = DB.uniformRegPeriods.find(x => x.id === periodId); if (!p) return;
  const resume = mode === 'resume', rows = resume ? p.noMore?.lines || [] : uniformShortfall(periodId), depts = [...new Set(rows.map(x => x.dept))], qty = (x) => x.missing ?? x.qty; if (!depts.length) return;
  showConfirmModal({
    title: resume ? 'Cho Phân Bổ Lại' : 'Không Phân Bổ Thêm', confirmLabel: resume ? 'Cho Phân Bổ Lại' : 'Không Phân Bổ Thêm',
    bodyHTML: `<div class="text-left text-sm space-y-3"><p>${resume ? 'Các siêu thị được chọn sẽ hiện lại ở phần Phân bổ tiếp.' : 'Các siêu thị được chọn sẽ không còn báo thiếu hàng ở kỳ này. Số đã đăng ký và đã cấp giữ nguyên, khi cần vẫn cho phân bổ lại được.'}</p>
      <div class="max-h-60 overflow-y-auto border rounded p-2 space-y-2">${depts.map(d => `<label class="flex items-start gap-2"><input type="checkbox" class="uniform-no-more w-4 h-4 mt-0.5" value="${escapeHtml(d)}" checked><span><b>${escapeHtml(d)}</b>: thiếu ${rows.filter(x => x.dept === d).map(x => `${escapeHtml(x.name)}${x.size ? ` size ${escapeHtml(x.size)}` : ''} × ${qty(x)}`).join(', ')}</span></label>`).join('')}</div>
      ${resume ? '' : '<label class="block font-semibold">Lý do (không bắt buộc)<input id="uniformNoMoreNote" maxlength="500" class="w-full border p-2 rounded mt-1 font-normal"></label>'}</div>`,
    onConfirm: async () => {
      const picked = [...document.querySelectorAll('.uniform-no-more:checked')].map(x => x.value); if (!picked.length) return alert('Vui lòng chọn ít nhất một siêu thị.');
      let d; try { d = await callRecordAction('uniformRegPeriods', periodId, 'no-more', { depts: picked, resume, note: document.getElementById('uniformNoMoreNote')?.value || '' }); } catch (err) { return alert(`⛔ ${err.message}`); }
      uniformMoreDraft = {}; putUniformRegPeriod(d.item);
      logSystemAction('UNIFORM', resume ? 'UNIFORM_RESUME_MORE' : 'UNIFORM_NO_MORE', `${resume ? 'Cho phân bổ lại' : 'Không phân bổ thêm'} kỳ [${p.name}]: ${picked.join(', ')}`, 'SUCCESS', p.name); alert(resume ? `✅ Đã cho phân bổ lại ${picked.length} siêu thị.` : `✅ Đã chốt không phân bổ thêm cho ${picked.length} siêu thị.`);
    }
  });
}
function setUniformMoreQty(key, v) { const id = Number(document.getElementById('uniformReconcilePeriodSelect').value); if (uniformMoreDraft.__periodId !== id) uniformMoreDraft = { __periodId: id }; const max = uniformShortfall(id).find(x => uniformMoreKey(x) === key)?.missing || 0, want = Math.max(0, Math.floor(Number(v) || 0)); uniformMoreDraft[key] = Math.min(want, max); if (want > max) { const el = document.activeElement; if (el?.dataset?.arg0 === key) el.value = max; } } // số trên ô luôn là số sẽ gửi
// Chia số kho còn cho các siêu thị còn thiếu, cùng cách chia với Tự Động Điều Chỉnh.
function fillUniformMore() {
  const id = Number(document.getElementById('uniformReconcilePeriodSelect').value), rows = uniformShortfall(id), central = computeUniformCentralStockClient(); uniformMoreDraft = { __periodId: id };
  for (const k of new Set(rows.map(x => `${x.name}|||${x.size}`))) { const same = rows.filter(x => `${x.name}|||${x.size}` === k), fair = uniformFairAllocate(Object.fromEntries(same.map(x => [x.dept, x.missing])), Math.max(0, central.get(k)?.available ?? 0)); same.forEach(x => { uniformMoreDraft[uniformMoreKey(x)] = fair[x.dept] || 0; }); }
  renderUniformReconcile(); if (!Object.entries(uniformMoreDraft).some(([k, v]) => k !== '__periodId' && v)) alert('Kho trung tâm không còn mặt hàng nào đang thiếu. Vui lòng nhập thêm kho trước.');
}
function confirmUniformMore(periodId) {
  const items = uniformShortfall(periodId).map(x => ({ dept: x.dept, name: x.name, size: x.size, qty: uniformMoreDraft.__periodId === periodId ? (uniformMoreDraft[uniformMoreKey(x)] || 0) : 0 })).filter(x => x.qty > 0);
  if (!items.length) return alert('Vui lòng nhập số cấp thêm cho ít nhất một mặt hàng.');
  const depts = [...new Set(items.map(x => x.dept))];
  showConfirmModal({
    title: 'Phân Bổ Tiếp', confirmLabel: 'Phân Bổ Tiếp',
    bodyHTML: `<div class="text-left text-sm space-y-2"><p>Cấp thêm cho <b>${depts.length} siêu thị</b>. Kho trung tâm bị trừ ngay, siêu thị nhận một phiếu mới để xác nhận nhận hàng.</p><ul class="list-disc pl-5">${depts.map(d => `<li><b>${escapeHtml(d)}</b>: ${items.filter(x => x.dept === d).map(x => `${escapeHtml(x.name)} size ${escapeHtml(x.size)} × ${x.qty}`).join(', ')}</li>`).join('')}</ul></div>`,
    onConfirm: async () => {
      let d; try { d = await callRecordAction('uniformRegPeriods', periodId, 'allocate-more', { items }); } catch (err) { return alert(`⛔ ${err.message}`); }
      uniformMoreDraft = {}; const p = DB.uniformRegPeriods.find(x => x.id === periodId); putUniformRegPeriod(p, d.registrations); renderUniformCentralStockTable();
      logSystemAction('UNIFORM', 'UNIFORM_ALLOCATE_MORE', `Phân bổ tiếp kỳ đăng ký [${p.name}] cho ${depts.length} siêu thị`, 'SUCCESS', p.name); alert(`✅ Đã phân bổ tiếp cho ${depts.length} siêu thị!`);
    }
  });
}

// ============ E) Phân Bổ Của Siêu Thị Tôi — Xác Nhận Nhận (uniformStoreManage) ============
// ALLOCATED, hoặc đã RECEIVED nhưng hàng chưa vào kho (lỗi CSDL giữa chừng) — mirror isReceivedButNotStocked
// ở routes/records.js.
function isUniformRegistrationAwaitingStock(r) {
  return r.status === 'ALLOCATED' || (r.status === 'RECEIVED'
    && !(DB.uniformPeriods || []).some(p => p.source === 'REGISTRATION' && p.regPeriodId === r.periodId
      && (p.allocations || []).some(a => (r.supplementOf || r.extraRound ? a.regId === r.id : a.dept === r.dept && !a.regId))));
}
function renderUniformReceiveQueue() {
  const wrap = document.getElementById('uniformReceiveListWrap');
  const noNote = document.getElementById('uniformNoReceivePendingNote');
  if (!wrap) return;
  const rows = (DB.uniformRegistrations || []).filter(r => r.dept === currentUser.dept && (r.status === 'ALLOCATED' || r.status === 'RECEIVED'));
  if (noNote) noNote.classList.toggle('hidden', rows.length > 0);
  wrap.innerHTML = sortByCreatedAtDesc(rows).map(r => `
    <div class="bg-white p-3 rounded border flex items-center justify-between gap-2 flex-wrap">
      <div>
        <div class="font-bold text-amber-900 text-xs">${escapeHtml(uniformRegTitle(r))}</div>
        <div class="text-[11px] text-gray-600">${uniformItemsSummary(r.adjustedItems)}</div>
        <div class="mt-0.5">${uniformRegStatusBadge(r.status)}</div>
        ${uniformDiscrepancyHTML(r)}
      </div>
      <div class="flex items-center gap-2">
        ${isUniformRegistrationAwaitingStock(r) ? `<button type="button" data-op="receiveUniformRegistrationAction" data-arg0="${r.id}" class="bg-amber-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-700">✅ Xác Nhận Đã Nhận</button>` : ''}
        <button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline text-xs font-bold">🖨️ Phiếu</button>
      </div>
    </div>
  `).join('');
  renderPaneBar('uniform');
}
function receiveUniformRegistrationAction(id) {
  const reg = (DB.uniformRegistrations || []).find(x => x.id === Number(id)); if (!reg) return;
  id = reg.id;
  const merged = new Map(); // hai dòng trùng mặt hàng và size thì hiện một dòng, khớp mergeSameItems() ở máy chủ
  for (const it of reg.adjustedItems || []) { const k = `${it.name}|||${it.size || ''}`; if (merged.has(k)) merged.get(k).qty += it.qty; else merged.set(k, { ...it }); }
  const items = reg.status === 'ALLOCATED' ? [...merged.values()] : []; // đã khai số nhận rồi (lần trước lỗi giữa chừng) thì chỉ ghi nốt vào kho
  showConfirmModal({
    title: 'Xác Nhận Nhận Đồng Phục',
    bodyHTML: `<div class="space-y-3 text-left text-sm"><p>Kiểm đếm rồi nhập số nhận tốt và số hỏng. Phần còn lại hệ thống ghi là thiếu. Chỉ số nhận tốt được cộng vào tồn kho siêu thị.</p>
      ${items.length ? `<table class="w-full border-collapse text-xs"><thead><tr class="bg-gray-100"><th class="border p-1.5 text-left">Mặt hàng</th><th class="border p-1.5">Số cấp</th><th class="border p-1.5">Nhận tốt</th><th class="border p-1.5">Hỏng</th></tr></thead><tbody>
      ${items.map((it, i) => `<tr><td class="border p-1.5">${uniformItemTitle(it)}</td><td class="border p-1.5 text-center">${it.qty}</td><td class="border p-1.5"><input id="uniformGood_${i}" type="number" min="0" max="${it.qty}" step="1" value="${it.qty}" class="w-20 border p-1 rounded"></td><td class="border p-1.5"><input id="uniformBad_${i}" type="number" min="0" max="${it.qty}" step="1" value="0" class="w-20 border p-1 rounded"></td></tr>`).join('')}</tbody></table>
      <input id="uniformReceiveNote" maxlength="500" placeholder="Ghi chú (bắt buộc nếu thiếu hoặc hỏng)" class="w-full border p-2 rounded text-sm">` : ''}</div>`,
    confirmLabel: 'Xác Nhận',
    onConfirm: async () => {
      let result;
      const payload = items.length ? {
        items: items.map((it, i) => ({ name: it.name, size: it.size, received: Number(document.getElementById(`uniformGood_${i}`).value || 0), damaged: Number(document.getElementById(`uniformBad_${i}`).value || 0) })),
        note: document.getElementById('uniformReceiveNote').value
      } : {};
      try { result = await callRecordAction('uniformRegistrations', id, 'receive', payload); }
      catch (err) { return reopenUniformDialog(() => receiveUniformRegistrationAction(id), err.message); }
      const idx = DB.uniformRegistrations.findIndex(x => x.id === id);
      if (idx !== -1) DB.uniformRegistrations[idx] = result.item;
      if (result.shadowPeriod) {
        const pIdx = DB.uniformPeriods.findIndex(x => x.id === result.shadowPeriod.id);
        if (pIdx >= 0) DB.uniformPeriods[pIdx] = result.shadowPeriod; else DB.uniformPeriods.push(result.shadowPeriod);
      }
      // uniformCatalog (12/2026) — server có thể trả kèm catalog đã cập nhật (SKU vừa sinh/tái sử dụng
      // cho phần vừa xác nhận) — cập nhật ngay để hiện mã mới mà không cần tải lại trang.
      if (result.uniformCatalog) DB.uniformCatalog = result.uniformCatalog;
      logSystemAction('UNIFORM', 'RECEIVE_UNIFORM_REGISTRATION', `Xác nhận nhận đồng phục kỳ [${result.item.periodName}]`, 'SUCCESS', result.item.periodName);
      alert(result.item.discrepancyStatus === 'OPEN' ? '✅ Đã xác nhận nhận hàng. Số thiếu, hỏng đã gửi Hành Chính xử lý.' : '✅ Đã xác nhận nhận hàng! Tồn kho siêu thị bạn đã cập nhật.');
      renderUniformReceiveQueue();
      renderUniformMyRegistrations();
      refreshUniformDashboardIfVisible();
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
      <tr><td class="as-label">Kỳ đăng ký:</td><td>${escapeHtml(uniformRegTitle(registration))}</td></tr>
      <tr><td class="as-label">Siêu thị:</td><td>${escapeHtml(registration.dept)}</td></tr>
      <tr><td class="as-label">Trạng thái:</td><td>${escapeHtml(statusLabel)}</td></tr>
      ${registration.extraRound ? `<tr><td class="as-label">Lý do đăng ký thêm:</td><td>${escapeHtml(registration.extraReason || '')}</td></tr>` : ''}
    </table>
    <div class="as-section-title">${registration.supplementOf ? '① Số Còn Thiếu Của Các Đợt Trước — Cấp Đợt Này' : '① Số Lượng Siêu Thị Đăng Ký — Đã Cấp Phát'}</div>
    <table class="as-items-table">
      <thead><tr><th>Mặt hàng</th><th>Size</th><th>${registration.supplementOf ? 'SL Còn Thiếu' : 'SL Đăng Ký'}</th><th>SL Cấp Phát</th></tr></thead>
      <tbody>
        ${(registration.items || []).map(it => {
          const adj = (registration.adjustedItems || []).find(a => a.name === it.name && a.size === it.size);
          return `<tr><td>${escapeHtml(it.name)}</td><td class="as-items-center">${escapeHtml(it.size)}</td><td class="as-items-center">${it.qty}</td><td class="as-items-center">${adj ? adj.qty : '—'}</td></tr>`;
        }).join('')}
      </tbody>
    </table>
    ${registration.discrepancies?.length ? `<div class="as-section-title">② Hàng Thiếu, Hỏng Lúc Nhận</div><table class="as-items-table"><thead><tr><th>Mặt hàng</th><th>Thiếu</th><th>Hỏng</th><th>Trả về kho</th><th>Hao hụt</th></tr></thead><tbody>${registration.discrepancies.map(d => `<tr><td>${uniformItemTitle(d)}</td>${[d.missing, d.damaged, d.returned ?? 'Chờ xử lý', d.writtenOff ?? 'Chờ xử lý'].map(x => `<td class="as-items-center">${x}</td>`).join('')}</tr>`).join('')}</tbody></table><p>Ghi chú: ${escapeHtml(registration.discrepancyNote || '')}</p>` : ''}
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
// người cụ thể). Từ v32.65 dùng chung cho phiếu báo hỏng/hủy/mất và cả hàng trong kho (source='STOCK',
// không có chữ ký nhân viên) — mirror ĐÚNG khuôn buildUniformIssuanceSlipHTML() ngay trên.
function uniformAdjSlipTitle(adj) {
  if (adj.source !== 'EMPLOYEE') return 'Phiếu Báo Hỏng / Hủy Đồng Phục Trong Kho';
  return adj.outcome === 'TON' ? 'Phiếu Thu Hồi Đồng Phục Từ Nhân Viên' : 'Phiếu Báo Hỏng / Hủy / Mất Đồng Phục';
}
function buildUniformStockAdjustmentSlipHTML(adj) {
  const fromEmployee = adj.source === 'EMPLOYEE';
  const isRecall = fromEmployee && adj.outcome === 'TON';
  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Siêu thị:</td><td>${escapeHtml(adj.dept || '')}</td></tr>
      <tr><td class="as-label">Mã phiếu:</td><td>${escapeHtml(adj.code || `#${adj.id}`)}</td></tr>
      ${adj.issuanceCode ? `<tr><td class="as-label">Theo phiếu cấp phát:</td><td>${escapeHtml(adj.issuanceCode)}</td></tr>` : ''}
      ${fromEmployee ? `<tr><td class="as-label">${isRecall ? 'Nhân viên bị thu hồi' : 'Nhân viên giữ đồ'}:</td><td>${escapeHtml(adj.employeeName || '')} (${escapeHtml(adj.employeeUsername || '')})</td></tr>` : ''}
      <tr><td class="as-label">Kết quả:</td><td>${uniformAdjOutcomeLabel(adj.outcome)}</td></tr>
      <tr><td class="as-label">Lý do:</td><td>${escapeHtml(adj.reason || '')}</td></tr>
    </table>
    <div class="as-section-title">${isRecall ? 'Mặt Hàng Thu Hồi' : 'Mặt Hàng Hỏng / Hủy / Mất'}</div>
    <table class="as-items-table">
      <thead><tr><th>Mặt hàng</th><th>Size</th><th>Số lượng</th></tr></thead>
      <tbody>${uniformAdjItems(adj).map(it => `<tr><td>${escapeHtml(it.name)}</td><td class="as-items-center">${escapeHtml(it.size || '—')}</td><td class="as-items-center">${it.qty}</td></tr>`).join('')}</tbody>
    </table>
  `;
  const signatureColumnsHTML = !fromEmployee ? '' : `
    <div class="as-sign-col">
      <span class="as-sign-role">${adj.selfConfirmed ? 'Giám Đốc Xác Nhận Thay' : isRecall ? 'Nhân Viên Trả Lại' : 'Nhân Viên Giữ Đồ'}</span>
      ${adj.ackStatus === 'ACKNOWLEDGED' ? `<span class="as-sign-stamp">ĐÃ XÁC NHẬN</span><div class="as-sign-name">${escapeHtml(adj.selfConfirmed ? adj.ackByName : adj.employeeName || '')}</div><div class="as-sign-time">${escapeHtml(adj.ackAt || '')}</div>` : `<div class="as-sign-time text-gray-400">⏳ Chưa xác nhận</div>`}
    </div>
  `;
  return buildApprovalSlipShellHTML({
    formCode: isRecall ? 'Đồng Phục — Thu Hồi Từ Nhân Viên' : 'Đồng Phục — Báo Hỏng / Hủy',
    title: uniformAdjSlipTitle(adj),
    approvedNote: !fromEmployee ? '✅ Đã ghi nhận, đã trừ kho' : adj.selfConfirmed ? '✅ Giám đốc siêu thị xác nhận, không qua nhân viên' : adj.ackStatus === 'ACKNOWLEDGED' ? `✅ Nhân viên đã xác nhận${isRecall ? ' đã trả' : ''}` : '⏳ Đang chờ nhân viên xác nhận',
    bodyHTML,
    requesterRoleLabel: isRecall ? 'Người Thực Hiện Thu Hồi' : 'Người Báo Hỏng / Hủy',
    requesterName: adj.creatorName,
    requesterUsername: adj.creator,
    requesterTime: `${isRecall ? 'Thu hồi' : 'Ghi nhận'} lúc: ${escapeHtml(adj.createdAt || '')}`,
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập trên Hệ thống Văn phòng điện tử (VPĐT) — lưu lại khi cần đối chiếu sau này.'
  });
}
function canAccessUniformStockAdjustmentSlip(user, adj) {
  if (!adj) return false;
  if (user.perms?.admin || user.perms?.uniformManage) return true;
  if (adj.source === 'EMPLOYEE' && adj.employeeUsername === user.username) return true;
  return !!(user.perms?.uniformStoreManage && adj.dept === user.dept);
}
function viewUniformStockAdjustmentSlip(id) {
  const adj = (DB.uniformStockAdjustments || []).find(x => x.id === id);
  if (!adj) return;
  if (!canAccessUniformStockAdjustmentSlip(currentUser, adj)) return alert('⛔ Bạn không có quyền xem phiếu này.');
  document.getElementById('viewModalTitle').innerText = `🖨️ ${uniformAdjSlipTitle(adj)}${adj.employeeName ? ` — ${adj.employeeName}` : ''}`;
  document.getElementById('viewModalSub').innerText = `Siêu thị: ${adj.dept || ''}`;
  document.getElementById('viewModalFooterInfo').innerText = adj.source !== 'EMPLOYEE' ? '' : adj.ackStatus === 'ACKNOWLEDGED' ? 'Đã xác nhận' : 'Chờ xác nhận';
  document.getElementById('viewModalContent').innerHTML = buildUniformStockAdjustmentSlipHTML(adj);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

// ============ Lịch Sử Phân Bổ + tình hình từng siêu thị (v33.69, Hành Chính xem mọi siêu thị) ============
let uniformRegLogOpen = null;
const uniformSumQty = (items) => (items || []).reduce((t, x) => t + (x.qty || 0), 0);
// Nhận đủ thì máy chủ không lưu receivedItems, nên lấy số đã cấp.
const uniformGotItems = (r) => (r.status !== 'RECEIVED' ? null : r.receivedItems || r.adjustedItems || []);
function uniformRegLogRows() {
  const val = (id) => (document.getElementById(id)?.value || '').trim(), period = val('uniformRegLogPeriod'), st = val('uniformRegLogStatus'), from = val('uniformRegLogFrom'), to = val('uniformRegLogTo'), q = val('uniformRegLogStore'), all = DB.uniformRegistrations || [];
  const depts = q ? new Set(uniformMatchStores(q, [...new Set(all.map(r => r.dept))])) : null;
  const day = (s) => { const d = parseVNDateTime(s) || new Date(s || NaN), p = (n) => String(n).padStart(2, '0'); return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  return sortByCreatedAtDesc(all.filter(r => {
    if ((period && String(r.periodId) !== period) || (depts && !depts.has(r.dept)) || (st && (st === 'ISSUE' ? !r.discrepancies?.length : r.status !== st))) return false;
    const d = from || to ? day(r.createdAt) : ''; return !((from && (!d || d < from)) || (to && (!d || d > to)));
  }));
}
// Một dòng cho mỗi mặt hàng, size: đăng ký, cấp, nhận tốt, hỏng, thiếu. Gộp dòng trùng.
function uniformRegLogItems(r) {
  const m = new Map(), get = (x) => { const k = `${x.name}|||${x.size || ''}`; if (!m.has(k)) m.set(k, { name: x.name, size: x.size || '', reg: 0, given: null, got: null, damaged: 0, missing: 0 }); return m.get(k); }, got = uniformGotItems(r);
  (r.items || []).forEach(x => { get(x).reg += x.qty; });
  if (r.status !== 'SUBMITTED') { (r.adjustedItems || []).forEach(x => { const g = get(x); g.given = (g.given || 0) + x.qty; }); m.forEach(g => { g.given ??= 0; }); }
  if (got) { got.forEach(x => { const g = get(x); g.got = (g.got || 0) + x.qty; }); m.forEach(g => { g.got ??= 0; }); (r.discrepancies || []).forEach(d => { const g = get(d); g.damaged += d.damaged || 0; g.missing += d.missing || 0; }); }
  return [...m.values()];
}
function filterUniformRegLog() { resetListPage('uniformRegLog'); renderUniformRegLog(); }
function toggleUniformRegLog(id) { uniformRegLogOpen = String(uniformRegLogOpen) === String(id) ? null : id; renderUniformRegLog(); }
function clearUniformRegLog() { ['Period', 'Store', 'Status', 'From', 'To'].forEach(k => { document.getElementById(`uniformRegLog${k}`).value = ''; }); filterUniformRegLog(); }
function renderUniformRegLog() {
  const box = document.getElementById('uniformRegLogBody'); if (!box || !canManageUniform(currentUser)) return;
  const all = DB.uniformRegistrations || [], sel = document.getElementById('uniformRegLogPeriod'), prev = sel.value, names = new Map();
  sortByCreatedAtDesc(DB.uniformRegPeriods || []).forEach(p => names.set(p.id, p.name)); all.forEach(r => { if (!names.has(r.periodId)) names.set(r.periodId, `${r.periodName || ''} (kỳ đã xoá)`); });
  sel.innerHTML = '<option value="">Tất cả kỳ</option>' + [...names].map(([id, n]) => `<option value="${id}">${escapeHtml(n)}</option>`).join(''); if (names.has(Number(prev))) sel.value = prev;
  sddSetOptions('uniformRegLogStoreList', [...new Set(all.map(r => r.dept))].sort((a, b) => a.localeCompare(b, 'vi')));
  const list = uniformRegLogRows(), num = (n) => (n == null ? '—' : n.toLocaleString('vi-VN')), td = 'border p-1.5', who = (n, at) => (at ? `${escapeHtml(n || '')}<div class="text-gray-600">${escapeHtml(at)}</div>` : '<span class="text-gray-500">—</span>');
  const sum = (f) => list.reduce((t, r) => t + (f(r) || 0), 0), noMore = new Set((DB.uniformRegPeriods || []).flatMap(p => (p.noMore?.lines || []).map(x => `${p.id}|${x.dept}`))), stopped = (r) => noMore.has(`${r.periodId}|${r.dept}`);
  box.innerHTML = `<p class="text-xs text-gray-700" role="status"><b>${list.length}</b> phiếu của <b>${new Set(list.map(r => r.dept)).size}</b> siêu thị. Đăng ký <b>${num(sum(r => (r.supplementOf ? 0 : uniformSumQty(r.items))))}</b>, đã cấp <b>${num(sum(r => (r.status === 'SUBMITTED' ? 0 : uniformSumQty(r.adjustedItems))))}</b>, siêu thị nhận tốt <b>${num(sum(r => uniformSumQty(uniformGotItems(r))))}</b>.</p><div id="uniformRegLogTable" class="overflow-x-auto"></div>` + buildPaginationBoxHTML('uniformRegLog', 'renderUniformRegLog');
  const page = paginateList('uniformRegLog', list, 'renderUniformRegLog', 'phiếu');
  document.getElementById('uniformRegLogTable').innerHTML = `<table class="w-full border-collapse text-xs bg-white"><thead><tr class="bg-gray-100 text-left">${['Kỳ Đăng Ký', 'Siêu Thị', 'Đăng Ký', 'Phân Bổ', 'Siêu Thị Xác Nhận', 'SL Đăng Ký', 'SL Cấp', 'SL Nhận Tốt', 'Trạng Thái', 'Phiếu'].map((t, i) => `<th class="${td} ${i > 4 && i < 8 ? 'text-right' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${page.map(r => {
    const open = String(uniformRegLogOpen) === String(r.id), got = uniformGotItems(r);
    return `<tr class="${open ? 'bg-teal-50' : ''}"><td class="${td}"><button type="button" data-op="toggleUniformRegLog" data-arg0="${r.id}" aria-expanded="${open}" class="text-teal-800 font-semibold text-left hover:underline">${open ? '▾' : '▸'} ${escapeHtml(uniformRegTitle(r))}</button></td><td class="${td} font-semibold">${escapeHtml(r.dept)}</td><td class="${td}">${r.supplementOf ? '<span class="text-gray-600">Phiếu cấp bổ sung</span>' : who(r.creatorName, r.createdAt)}</td><td class="${td}">${who(r.allocatedByName, r.allocatedAt)}</td><td class="${td}">${who(r.receivedByName, r.receivedAt)}</td><td class="${td} text-right">${r.supplementOf ? '—' : num(uniformSumQty(r.items))}</td><td class="${td} text-right">${r.status === 'SUBMITTED' ? '—' : num(uniformSumQty(r.adjustedItems))}</td><td class="${td} text-right">${got ? num(uniformSumQty(got)) : '—'}</td><td class="${td}">${uniformRegStatusBadge(r.status)}${r.discrepancies?.length ? `<div class="mt-1 text-amber-900 font-semibold">${r.discrepancyStatus === 'RESOLVED' ? 'Thiếu, hỏng đã xử lý' : '⚠️ Có hàng thiếu, hỏng'}</div>` : ''}${!r.supplementOf && stopped(r) ? '<div class="mt-1 text-gray-700">Không phân bổ thêm</div>' : ''}</td><td class="${td} text-center"><button type="button" data-op="viewUniformRegistrationSlip" data-arg0="${r.id}" class="text-teal-700 hover:underline font-bold">🖨️ Phiếu</button></td></tr>`
      + (open ? `<tr class="bg-teal-50"><td colspan="10" class="${td}"><table class="w-full border-collapse bg-white"><thead><tr class="text-left">${['Mặt Hàng', 'Size', r.supplementOf ? 'Còn Thiếu' : 'Đăng Ký', 'Đã Cấp', 'Nhận Tốt', 'Hỏng', 'Thiếu'].map((t, i) => `<th class="${td} ${i > 1 ? 'text-right' : ''}">${t}</th>`).join('')}</tr></thead><tbody>${uniformRegLogItems(r).map(x => `<tr><td class="${td}">${escapeHtml(x.name)}</td><td class="${td}">${escapeHtml(x.size || '—')}</td><td class="${td} text-right">${num(x.reg)}</td><td class="${td} text-right ${x.given != null && x.given < x.reg ? 'text-red-700 font-bold' : ''}">${num(x.given)}</td><td class="${td} text-right">${num(x.got)}</td><td class="${td} text-right">${num(x.damaged)}</td><td class="${td} text-right">${num(x.missing)}</td></tr>`).join('')}</tbody></table>${r.extraRound ? `<p class="mt-2"><b>Lý do đăng ký thêm:</b> ${escapeHtml(r.extraReason || '')}</p>` : ''}${uniformDiscrepancyHTML(r)}</td></tr>` : '');
  }).join('') || `<tr><td colspan="10" class="text-center p-4 text-gray-600">${all.length ? 'Không có phiếu nào khớp bộ lọc.' : 'Chưa có siêu thị nào đăng ký.'}</td></tr>`}</tbody></table>`;
}
async function exportUniformRegLog() {
  const list = uniformRegLogRows(); if (!list.length) return alert('Không có phiếu nào để xuất.');
  const c = (header, key, width) => ({ header, key, width }), label = { SUBMITTED: 'Chờ phân bổ', ALLOCATED: 'Chờ siêu thị xác nhận nhận', RECEIVED: 'Đã nhận' }, base = (r) => ({ ky: uniformRegTitle(r), st: r.dept, tt: label[r.status] || r.status });
  await downloadMultiSheetXlsxFromServer(`DongPhuc_LichSuPhanBo_${uniformFileDate()}.xlsx`, uniformPackSheets([
    { sheetName: 'Các Phiếu', columns: [c('Kỳ Đăng Ký', 'ky', 40), c('Siêu Thị', 'st', 28), c('Trạng Thái', 'tt', 26), c('Người Đăng Ký', 'n1', 24), c('Lúc Đăng Ký', 't1', 21), c('Người Phân Bổ', 'n2', 24), c('Lúc Phân Bổ', 't2', 21), c('Người Nhận', 'n3', 24), c('Lúc Nhận', 't3', 21), c('SL Đăng Ký', 'q1', 12), c('SL Cấp', 'q2', 10), c('SL Nhận Tốt', 'q3', 12)],
      rows: list.map(r => ({ ...base(r), n1: r.supplementOf ? 'Phiếu cấp bổ sung' : r.creatorName || '', t1: r.supplementOf ? '' : r.createdAt || '', n2: r.allocatedByName || '', t2: r.allocatedAt || '', n3: r.receivedByName || '', t3: r.receivedAt || '', q1: r.supplementOf ? '' : uniformSumQty(r.items), q2: r.status === 'SUBMITTED' ? '' : uniformSumQty(r.adjustedItems), q3: uniformGotItems(r) ? uniformSumQty(uniformGotItems(r)) : '' })) },
    { sheetName: 'Chi Tiết', columns: [c('Kỳ Đăng Ký', 'ky', 40), c('Siêu Thị', 'st', 28), c('Trạng Thái', 'tt', 26), c('Mặt Hàng', 'name', 34), c('Size', 'size', 9), c('Đăng Ký', 'reg', 10), c('Còn Thiếu Đợt Trước', 'short', 19), c('Đã Cấp', 'given', 10), c('Nhận Tốt', 'got', 10), c('Hỏng', 'damaged', 8), c('Thiếu', 'missing', 8)],
      rows: list.flatMap(r => uniformRegLogItems(r).map(x => ({ ...base(r), ...x, reg: r.supplementOf ? '' : x.reg, short: r.supplementOf ? x.reg : '', given: x.given ?? '', got: x.got ?? '' }))) }
  ]));
}
// Mở lịch sử với bộ lọc sẵn: từ Kỳ Đăng Ký (theo kỳ) hoặc Tổng Quan (theo siêu thị).
function goUniformRegLog(periodId, dept) {
  if (!canManageUniform(currentUser)) return;
  setPane('uniform', 'REGLOG'); clearUniformRegLog();
  document.getElementById('uniformRegLogPeriod').value = periodId ? String(periodId) : ''; document.getElementById('uniformRegLogStore').value = dept || ''; filterUniformRegLog();
}
// Mở tab Xác Nhận / Cấp Phát của một siêu thị: ISSUED, HOLDING hoặc RETURNED; onlyWait = chỉ phiếu chờ nhân viên xác nhận.
function goUniformStorePane(pane, dept, onlyWait) {
  document.getElementById({ ISSUED: 'uniformIssuancesStoreFilter', HOLDING: 'uniformHoldStore', RETURNED: 'uniformAdjStore' }[pane]).value = dept || '';
  const ack = document.getElementById({ ISSUED: 'uniformIssueAck', RETURNED: 'uniformAdjAck' }[pane]); if (ack) ack.value = onlyWait ? 'WAIT' : '';
  resetListPage({ ISSUED: 'uniformIssued', HOLDING: 'uniformHold' }[pane] || 'uniformAdj'); setUniformSubTab('STORE'); setPane('uniform', pane);
}
// Tổng Quan: một dòng cho mỗi siêu thị, theo kỳ đang chọn. Bấm ô tiến độ phía trên thì chỉ còn siêu thị trong ô đó.
let uniformStoreBoardDepts = [];
function filterUniformStoreBoard() { resetListPage('uniformStoreBoard'); renderUniformStoreBoard(); }
function uniformStoreBoardRow(dept, periodId) {
  const regs = (DB.uniformRegistrations || []).filter(r => r.dept === dept && r.periodId === periodId), given = regs.filter(r => r.status !== 'SUBMITTED'), got = given.filter(r => r.status === 'RECEIVED');
  const wait = (l) => l.filter(x => x.ackStatus !== 'ACKNOWLEDGED').length, issued = (DB.uniformIssuances || []).filter(x => x.dept === dept), back = (DB.uniformStockAdjustments || []).filter(x => x.dept === dept && x.source === 'EMPLOYEE');
  return { dept, reg: regs.length ? uniformSumQty(regs.filter(r => !r.supplementOf).flatMap(r => r.items || [])) : null, given: given.length ? uniformSumQty(given.flatMap(r => r.adjustedItems || [])) : null, got: got.length ? uniformSumQty(got.flatMap(uniformGotItems)) : null, waitGet: given.length - got.length,
    stock: [...computeUniformStockClient(dept).values()].reduce((t, x) => t + x.stock, 0), issued: issued.length, waitIssue: wait(issued), back: back.length, waitBack: wait(back) };
}
function renderUniformStoreBoard() {
  const box = document.getElementById('uniformStoreBoardBody'); if (!box || !canManageUniform(currentUser)) return;
  const periodId = Number(document.getElementById('uniformRegProgressPeriod').value) || null, q = (document.getElementById('uniformStoreBoardQ')?.value || '').trim(), card = computeUniformRegProgress(periodId).find(c => c.key === uniformRegDashOpenKey), base = card ? card.depts : [...new Set([...uniformStoreOptions(), ...(DB.uniformRegistrations || []).filter(r => r.periodId === periodId).map(r => r.dept)])].sort((a, b) => a.localeCompare(b, 'vi')); // kể cả nơi đã đổi tên, gỡ khỏi danh mục
  uniformStoreBoardDepts = q ? uniformMatchStores(q, base) : base;
  const toStore = hasModuleAccess(currentUser, 'uniformStore'), num = (n) => (n == null ? '—' : n.toLocaleString('vi-VN')), td = 'border p-1.5';
  const link = (n, pane, dept, wait, cls) => (n && toStore ? `<button type="button" data-op="goUniformStorePane" data-arg0="${pane}" data-arg1="${escapeHtml(dept)}"${wait ? ' data-arg2="1"' : ''} class="${cls || 'text-teal-800'} font-semibold underline">${num(n)}</button>` : num(n));
  document.getElementById('uniformStoreBoardTable').innerHTML = '';
  document.getElementById('uniformStoreBoardPage').innerHTML = buildPaginationBoxHTML('uniformStoreBoard', 'renderUniformStoreBoard');
  const rows = paginateList('uniformStoreBoard', uniformStoreBoardDepts, 'renderUniformStoreBoard', 'siêu thị').map(d => uniformStoreBoardRow(d, periodId));
  document.getElementById('uniformStoreBoardTable').innerHTML = `<table class="w-full border-collapse text-xs bg-white"><thead><tr class="bg-gray-100 text-left"><th rowspan="2" class="${td}">Siêu Thị</th><th colspan="3" class="${td} text-center">Kỳ đang chọn (số lượng)</th><th rowspan="2" class="${td} text-right">Tồn Kho</th><th colspan="2" class="${td} text-center">Cấp cho nhân viên (phiếu)</th><th colspan="2" class="${td} text-center">Thu hồi, hỏng, mất (phiếu)</th></tr><tr class="bg-gray-100 text-right">${['Đăng Ký', 'Đã Phân Bổ', 'Đã Nhận', 'Đã Cấp', 'Chờ Xác Nhận', 'Đã Lập', 'Chờ Xác Nhận'].map(t => `<th class="${td}">${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td class="${td} font-semibold">${r.reg == null ? escapeHtml(r.dept) : `<button type="button" data-op="goUniformRegLog" data-arg0="${periodId}" data-arg1="${escapeHtml(r.dept)}" class="text-teal-800 font-semibold text-left underline">${escapeHtml(r.dept)}</button>`}</td><td class="${td} text-right">${r.reg == null ? '<span class="text-gray-600">Chưa đăng ký</span>' : num(r.reg)}</td><td class="${td} text-right">${r.reg != null && r.given == null ? '<span class="text-amber-800 font-semibold">Chờ</span>' : num(r.given)}</td><td class="${td} text-right">${num(r.got)}${r.waitGet ? '<div class="text-amber-800 font-semibold">Chờ xác nhận</div>' : ''}</td><td class="${td} text-right">${num(r.stock)}</td><td class="${td} text-right">${link(r.issued, 'ISSUED', r.dept)}</td><td class="${td} text-right">${link(r.waitIssue, 'ISSUED', r.dept, true, 'text-amber-800')}</td><td class="${td} text-right">${link(r.back, 'RETURNED', r.dept)}</td><td class="${td} text-right">${link(r.waitBack, 'RETURNED', r.dept, true, 'text-amber-800')}</td></tr>`).join('') || `<tr><td colspan="9" class="text-center p-4 text-gray-600">Không có siêu thị nào khớp.</td></tr>`}</tbody></table>`;
}
async function exportUniformStoreBoard() {
  if (!uniformStoreBoardDepts.length) return alert('Không có siêu thị nào để xuất.');
  const sel = document.getElementById('uniformRegProgressPeriod'), periodId = Number(sel.value) || null, c = (header, key, width) => ({ header, key, width });
  await downloadXlsxFromServer(`DongPhuc_TinhHinhSieuThi_${uniformFileDate()}.xlsx`, 'Tình Hình Siêu Thị', [c('Kỳ Đăng Ký', 'ky', 40), c('Siêu Thị', 'dept', 28), c('SL Đăng Ký', 'reg', 12), c('SL Đã Phân Bổ', 'given', 14), c('SL Đã Nhận', 'got', 12), c('Phiếu Chờ Siêu Thị Nhận', 'waitGet', 22), c('Tồn Kho', 'stock', 10), c('Phiếu Cấp Nhân Viên', 'issued', 19), c('Cấp: Chờ Xác Nhận', 'waitIssue', 18), c('Phiếu Thu Hồi, Hỏng, Mất', 'back', 23), c('Thu Hồi: Chờ Xác Nhận', 'waitBack', 21)],
    uniformStoreBoardDepts.map(d => { const r = uniformStoreBoardRow(d, periodId); return { ...r, ky: periodId ? (DB.uniformRegPeriods || []).find(p => p.id === periodId)?.name || '' : '', reg: r.reg ?? '', given: r.given ?? '', got: r.got ?? '' }; }));
}
// Ô lọc siêu thị ở Đang Giữ, Hỏng / Thu Hồi: Hành Chính để trống là xem mọi siêu thị; người khác chỉ siêu thị mình.
function uniformPaneDepts(inputId) {
  const canHc = canManageUniform(currentUser); document.getElementById(`${inputId}Wrap`)?.classList.toggle('hidden', !canHc);
  if (!canHc) return new Set([currentUser.dept]);
  sddSetOptions(`${inputId}List`, uniformStoreOptions());
  const q = (document.getElementById(inputId)?.value || '').trim(); return q ? new Set(uniformMatchStores(q, uniformStoreOptions())) : null;
}
const uniformAckMatch = (id, r) => { const v = document.getElementById(id)?.value || ''; return !v || (v === 'WAIT') === (r.ackStatus !== 'ACKNOWLEDGED'); };
function filterUniformIssuances() { resetListPage('uniformIssued'); renderUniformIssuancesTable(); }
function filterUniformHoldings() { resetListPage('uniformHold'); renderUniformHoldingsTable(); }
function filterUniformAdjustments() { resetListPage('uniformAdj'); renderUniformAdjustmentsTable(); }
